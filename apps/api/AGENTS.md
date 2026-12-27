# apps/api — REST API (axum)

Service HTTP sur le port **7080**. Voir `AGENTS.md` racine pour les conventions globales.

## Structure des fichiers

| Chemin | Rôle |
|--------|------|
| `main.rs` | Routes, initialisation `AppState`, Swagger UI (client + admin) |
| `state.rs` | `AppState` (pool, caches, métriques), `page_render_limit` (`RenderLimit`, redimensionnable à chaud) |
| `settings.rs`, `settings/limits.rs` | Endpoints `/settings`, `apply` (unique point de rechargement à chaud) ; `settings/limits.rs` réexporte le schéma typé `stripstream_core::limits` (ADR 0026) |
| `coverage.rs` | Adaptateurs DB de `stripstream_core::coverage::SeriesCoverage` : CTE canonique des manquants, chargement par lot/unité, volumes possédés par nom de série |
| `api_middleware.rs` | Middlewares `require_admin` / `require_read`, rate limiting lecture |
| `error.rs` | `ApiError` avec constructeurs `bad_request`, `not_found`, `internal`, etc. |
| `handlers.rs` | `/health`, `/ready`, `/version`, `/metrics` |
| `openapi.rs` | `ClientApiDoc` + `AdminApiDoc` (dual spec via utoipa) |
| `books/` | `mod.rs` (CRUD livres), `pages.rs` (handlers page + miniature à la volée), `renderer.rs` (`PageRenderer` : double cache, verrou, permis, timeout), `files.rs` (fichier courant d'un livre), `download.rs`, `thumbnails.rs` (jobs), `rename.rs` |
| `metadata/` | `gaps.rs` (lacunes), `ai.rs` (suggestions IA pour les champs vides, sans écriture), `shared_sync.rs`, `batch.rs`/`batch_sync.rs`, `refresh.rs`/`refresh_sync.rs`, `handlers.rs`, `config.rs`, `sync.rs` |
| `metadata_providers/` | `mod.rs` (trait + `available_providers` + résolveur), `run.rs` (politique d'exécution : erreurs typées, disjoncteur, ADR 0037), `scoring.rs` (score de correspondance + verdict d'auto-match), `google_books`, `open_library`, `comicvine`, `anilist`, `bdtheque`, `bdphile`, `senscritique` |
| `integrations/` | `anilist*`, `komga`, `telegram`, `discovery/` |
| `downloads/` | `prowlarr`, `qbittorrent`, `torrent_client` (port + adaptateur qBittorrent, ADR 0039), `torrent_import`, `torrent_ledger`, `import_pipeline`, `detection`, `missing`, `telegram_monitor`, `rss_poll` |
| `jobs/` | `index_jobs.rs` (suivi + SSE), `launcher.rs` (lancement des jobs in-process), `poller.rs`, `helpers.rs` |
| `reading/` | `progress.rs`, `status_match.rs`, `status_pull.rs`, `status_push.rs` |
| `series/` | `catalog/` (le seul modèle de lecture de `SeriesItem`, ADR 0030), `list`, `create`, `merge`, `update`, `archive`, `favorites`, `ratings`, `recommendations`, `related`, `ongoing`, `new_books`, `helpers` |
| `reading_lists/` | Listes de lecture |
| `users/` | `accounts.rs`, `auth.rs`, `tokens.rs`, `restrictions.rs` |
| `ages.rs`, `ages/ai.rs` | Page Âges : liste par âge, écriture groupée, suggestions IA avec leur propre prompt (`age_prompt`) |
| `libraries.rs`, `search.rs`, `settings.rs`, `stats.rs`, `authors.rs`, `genres.rs`, `responses.rs`, `ai_tagging.rs` | Endpoints transverses |
| `diagnostics/` | `mod.rs` (`GET /diagnostics` : agrégat versions, services, base, disques, caches, miniatures, jobs, intégrité, bibliothèques) + `database.rs`, `storage.rs`, `jobs.rs`, `integrity.rs`, `runtime.rs`, `probe.rs` (`GET /diagnostics/probe` : intégrations externes + fichiers manquants, **lancé à la demande**). Lecture seule, aucune donnée sensible ; dégrade en 200 avec `database.reachable = false` plutôt qu'en 500. |
| `tests/` | Tests unitaires + `#[sqlx::test]` (DB temporaire migrée) |

## Patterns clés

### Handler type
```rust
async fn my_handler(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<Json<MyDto>, ApiError> {
    // ...
}
```

### Erreurs API
```rust
// Constructeurs disponibles dans error.rs
ApiError::bad_request("message")
ApiError::not_found("resource not found")
ApiError::internal("unexpected error")
ApiError::unauthorized("missing token")
ApiError::forbidden("admin required")

// Conversion auto depuis sqlx::Error et std::io::Error
```

### Authentification
- **Bootstrap token** : comparaison directe (`API_BOOTSTRAP_TOKEN`), scope Admin
- **Tokens DB** : format `stl_<prefix>_<secret>`, hash argon2 en DB, scope `admin` ou `read` (`users/tokens.rs`)
- Middlewares dans `api_middleware.rs` : `require_admin` → routes admin ; `require_read` → routes lecture

### OpenAPI (utoipa)
```rust
#[utoipa::path(get, path = "/books/{id}", ...)]
async fn get_book(...) { }
// Ajouter le handler dans openapi.rs (ClientApiDoc / AdminApiDoc)
```
- Client : `/openapi.json` + UI `/swagger-ui` — Admin : `/admin/openapi.json` + UI `/admin/swagger-ui`

### Rendu et cache des pages (`books/renderer.rs`, ADR 0023)
- `PageRenderer::get(&PageSpec, Urgency)` est le seul chemin de rendu : cache mémoire → cache disque → verrou par clé → permis → timeout → `spawn_blocking`. `Urgency::Prefetch` ne rend jamais une page déjà en cache ou en cours de rendu. `PageRenderer::run` (permis + timeout + `spawn_blocking`) sert au travail non caché (miniature à la volée).
- Archives derrière le trait `PageSource` (`ArchivePages` en prod, `FakePages` en test) : ne pas appeler `parsers::extract_page` depuis un handler.
- **Cache mémoire** : LRU limité en octets (`cache.memory_max_size_mb`, 128 Mo par défaut), redimensionné à chaud
- **Cache disque** : `IMAGE_CACHE_DIR` (défaut `/tmp/stripstream-image-cache`), clé SHA256 (chemin, mtime, page, options)
- Concurrence limitée par `AppState.page_render_limit` (`RenderLimit` : sémaphore redimensionné à chaud par `limits.concurrent_renders`)
- `spawn_blocking` pour le rendu image (CPU-bound)

### Fichier courant d'un livre (`books/files.rs`)
- `current_book_file(pool, &library_root, book_id)` → `BookFile { db_path, local_path, format: BookFormat }` (404 sans fichier). Le format vient toujours de la base, jamais de l'extension.
- Requêtes ensemblistes : `concat!(…, current_book_file_join!("size_bytes"), …)` (alias `b` pour `books`, `bf` pour le fichier). Ne pas réécrire `ORDER BY updated_at DESC LIMIT 1` sur `book_files`.

### Catalogue des séries (`series/catalog/`, ADR 0030)
Toute surface qui renvoie un `SeriesItem` (`/series`, `/libraries/{id}/series`, `/favorites`,
`/series/ongoing`, `/series/{id}/details`) lit via `catalog::query(&PgPool, SeriesRequest)`. Le
handler traduit son DTO en `SeriesRequest` typé (`from_list_all`, `from_list_library`,
`for_one`, `for_favorites`, `for_ongoing`) et ne garde que la mise en forme de sa réponse. Une
`SeriesScope` porte ce qui distingue un lecteur : préambule CTE, corps de `series_counts`, ordre et
prédicat du comptage des manquants. Ne pas écrire une nouvelle requête qui projette `SeriesItem`
ailleurs : ajouter une portée ou un constructeur. Une valeur de filtre inconnue doit être un `400`
listant les valeurs acceptées, jamais un filtre silencieusement ignoré.

### Liste de livres (`BookItem::from_row`)
Toute surface qui renvoie un `BookItem` (`GET /books`, `GET /books/ongoing`,
`GET /books/new-in-series`) projette la ligne `books` via `BookItem::from_row`
(`books/mod.rs`). Ajouter un champ au DTO veut dire l'ajouter ici et dans **chaque** requête qui
projette ces colonnes ; ne pas recopier le mapping dans un handler.

`GET /books/new-in-series` (`series/new_books.rs`) est la rangée « nouveautés dans les séries
commencées » : les séries éligibles sont celles où l'utilisateur a au moins un tome `read`, et
seul leur prochain tome `unread` est renvoyé (le plus petit volume, numéros spéciaux ignorés tant
qu'un tome régulier reste à lire), les séries étant triées par `books.created_at DESC` de ce tome.
Les séries mises de côté (`series_user_shelves`) et les séries masquées par les restrictions du
lecteur (`users::restrictions::visible_series_cond`) sont exclues. Sans utilisateur, la réponse est
vide. Ne pas déplacer cette règle dans `/books` : ce sont deux lectures distinctes.

### Restrictions lecteur (`users/restrictions.rs`)
Un lecteur voit une série sauf si elle porte l'un de ses genres bloqués
(`user_genre_restrictions`) ou si son `series.min_age` dépasse son `users.age_limit`. Cette règle
unique est écrite une seule fois par `visible_series_cond(user_param)` (fragment SQL paramétré),
consommée par `series_visible` / `ensure_series_visible` / `ensure_book_visible` **et** par tous les
filtres de listing (catalogue, recherche, recommandations, séries en cours, nouveautés, listes de
lecture, `/books`). La constante `BOOKS_SEARCH_SQL` / `SERIES_SEARCH_SQL` (SQL `const`) est
synchronisée à la main : la tenir à jour avec le helper. `min_age` NULL et `age_limit` NULL ne
masquent jamais rien. Ne pas réécrire un `NOT EXISTS … user_genre_restrictions` inline : passer par
le helper, sinon une série masquée dans une liste resterait accessible en direct.

### Ingestion des releases (`downloads/ingest.rs`, ADR 0031)
Toute release écrite dans `available_downloads` passe par `store_releases` : liste noire,
`detected_at`, événement « trouvé », fusion `availability::merge_releases`. Les trois flux
(détection, RSS, DDL) gardent leur collecte ; leurs différences sont des données —
`StorePolicy::prowlarr_detection/prowlarr_rss/ddl_catalogue` (événement, entité, détail, politique
d'échec de fusion) et `Cleanup` (`Keep`, `DeleteEmpty`, `NormalizeThenDeleteEmpty`). Les bilans de
job passent par `new_releases_since`, `new_items_since` et `event_counts`. Ne pas réécrire
l'horodatage, l'événement ou la fusion dans un flux, et ne pas réimplémenter le comptage des
nouveaux : `merge_releases` conserve `detected_at`, c'est ce qui rend la requête fiable.

### Port du client de torrent (`downloads/torrent_client.rs`, ADR 0039)
`TorrentClient` est le port des opérations qBittorrent que consomment le poller et le nettoyage :
torrents d'un ensemble de hashes, torrents d'une catégorie, hash unique d'une catégorie,
suppression (avec ou sans fichiers), retrait d'une catégorie. `QbittorrentClient` en est le seul
adaptateur : URL de base, client HTTP et cookie `SID` y vivent, `connect(pool)` charge la
configuration puis se connecte. `TorrentInfo` normalise une entrée `torrents/info`, `state_kind()`
la classe en `TorrentState` (complété, pause, stall, échec, en cours) et `decide(info, row, now,
stall_timeout)` rend le verdict pur d'un poll (`Track`, `LeaveAlone`, `Stall`, `Fail`, `Complete`) —
aucune de ces règles ne se réécrit dans un flux. `poll_qbittorrent_downloads` connecte puis délègue
à `poll_with_client(pool, root, &dyn TorrentClient, now)` ; les tests injectent un
`FakeTorrentClient`. `cleanup_sources(pool, ReleaseTarget, Option<&dyn TorrentClient>)` réutilise
une connexion fournie ou se connecte lui-même, et garde les deux invariants : le torrent est
supprimé **avant** son dossier `sl-{id}`, et un torrent `qb_owned = FALSE` n'est jamais supprimé.
Ne pas écrire de nouvel appel `torrents/info` / `torrents/delete` ni de décodage ad hoc de la
réponse dans un flux. AllDebrid n'implémente pas le port (pas de hash qBittorrent, pas de catégorie, pas de
`qb_owned`) : il garde ses décisions dans `alldebrid.rs`.

### Réglage `limits` (ADR 0026)
`stripstream_core::limits` (réexporté par `settings/limits.rs`) est le seul schéma de `app_settings.limits`, partagé avec l'indexer : chaque champ y a un `Spec`
(défaut, min, max) et un type `NonZero*` dans `Limits`. `Limits::parse` valide à l'écriture
(`POST /settings/limits` → 400 listant chaque champ fautif) ; `Limits::load` / `from_stored` lit
la ligne (un entier stocké hors plage est borné, un champ illisible retombe sur son défaut). Ne pas relire le JSON `limits` à la
main ni re-clamper une valeur : dériver de `Limits` (`DownloadSettings::from(&limits)`,
`DynamicSettings::apply_limits`). Tout rechargement à chaud passe par `settings::apply(state, key)`,
y compris `concurrent_renders` (les rendus en cours ne sont jamais interrompus).

### Politique d'exécution des providers (`metadata_providers/run.rs`, ADR 0037)
Un adaptateur décrit *pourquoi* il n'a pas répondu avec `ProviderError::{RateLimited, Transient,
Fatal}` (`Display` rend le message nu, `http_status` classe `429`/`5xx` en `Transient`, une erreur
non classée est `Fatal`). Un `ProviderRun` (un par job) possède le disjoncteur : `call` n'exécute
pas la closure d'un provider déjà bloqué, `record` n'ouvre un bloc que sur `RateLimited`, et les
blocs sont indexés par id **canonique** (`senscritique`, jamais `senscritique_bd`) — canoniser le
nom avant tout `block_for`. Un bloc ne concerne que le provider fautif : le secondaire continue
d'être appelé quand le principal disjoncte. Ne jamais inspecter un message d'erreur ni un nom de
provider pour décider de sauter un appel : passer par `ProviderRun`. La capacité de matching est
une méthode de trait (`matching_policy()` → `MatchingPolicy::{Standard, HtmlScraper}`) consommée
par `shared_sync::match_books_with`, pas une branche dans les flux. Le résolveur est unique :
`resolve_provider` rejette un nom inconnu, `resolve_link_provider` applique l'unique repli
`FALLBACK_PROVIDER` (`google_books`) pour les liens hérités.

## Gotchas

- **Diagnostic / heartbeats** : l'API et l'indexeur écrivent `service_heartbeats` toutes les 30 s
  (`stripstream_core::heartbeat::spawn`, seuil hors-ligne 90 s). Déployer les deux services ensemble :
  sinon la carte Services signale un badge *Versions différentes*.
- **LIBRARIES_ROOT_PATH** : les `abs_path` en DB commencent par `/libraries/`. Passer par
  `AppState.library_root.resolve(&db_path)` puis `to_local()` avant tout accès fichier ; ne jamais
  concaténer `/libraries` à la main.
- **Rate limit lecture** : middleware `read_rate_limit` sur les routes read, fenêtre de 1s **par client** (clé = token `Authorization`), limite `rate_limit_per_second` (défaut 120). Dépassement → `429` JSON `{"error":"rate limit exceeded"}` + `Retry-After: 1`.
- **Métriques** : `/metrics` expose `requests_total`, `page_cache_hits`, `page_cache_misses` (atomics dans `AppState.metrics`).
- **Thumbnails** : la génération en masse est faite par l'indexer (phase 2), mais `GET
  /books/{id}/thumbnail` peut rendre et persister une miniature à la demande
  (`pages::render_book_cover` + `ThumbnailStore::publish`, mêmes format/dimensions/qualité/répertoire
  que l'indexer via `ThumbnailSettings::load`). Cette persistance ne promeut que `cover_pending` →
  `complete` ; elle n'écrase jamais `analyzing` ou `failed`. Le répertoire des miniatures (configuré
  et défaut) est protégé contre `cache.directory`.
- **Swagger** : accessible sur `/swagger-ui`, spec JSON sur `/openapi.json`.
- **Torrent import, mode replace** : quand `replace_existing = true`, ne PAS filtrer par
  `expected_volumes` — importer tous les fichiers du torrent.
- **Téléchargements torrent** : `torrent_downloads` est un ledger partagé par qBittorrent et
  AllDebrid. Toutes ses écritures passent par `downloads/torrent_ledger.rs` : `create` est le seul
  `INSERT` de production — une `Birth` (`Queued`, `Downloading`, `CompletedAdopted`) fixe
  `status`, `progress` et `qb_owned`, et `Ok(None)` signale la course perdue sur l'index AllDebrid
  (ADR 0038). `TorrentStatus` porte le vocabulaire des statuts et les transitions gardées
  (`mark_completed`, `begin_import`, `finish_import`, `fail`, `restart`) refusent un statut
  inattendu. Ne pas écrire `INSERT`/`UPDATE torrent_downloads` ailleurs ; la progression
  (`record_progress`, `arm_stall`) est un no-op sur une ligne qui n'est plus `downloading`.
  `TorrentBackend` nomme le client d'origine. Côté qBittorrent, le poll et son nettoyage passent
  par `downloads/torrent_client.rs` (ADR 0039).
- **Progression de transfert** : `downloads/progress.rs` possède le contrat des colonnes
  (`bytes`, `progress` 0..=1, `download_speed`, `eta`) et la règle de taille : la colonne
  `file_size` n'est jamais effacée (`None` comme `0` conservent la valeur stockée, seule une
  valeur positive la remplace). Chaque flux compose `TransferRate` +
  `TransferProgress::{from_bytes, from_reported}` avec un `ProgressSink` (`TorrentSink`,
  `DdlSink`, `TelegramSink`) ; `Reporter` porte le throttle et le calcul d'ETA, et son `flush`
  rend une frontière visible (début de transfert, fin de fichier) — le moteur ranged comme le
  transfert local AllDebrid passent par lui. Ne pas réécrire de throttle, de formule d'ETA ni
  d'`UPDATE` de progression dans un flux.
- **Compteurs d'import** : `ImportedFile.already_existed`
  (`downloads/torrent_import.rs`) distingue les fichiers réellement copiés de ceux déjà sur
  disque. Les compteurs et les notifications n'incluent que les vrais nouveaux fichiers.
- **Détection de torrent en double** : quand un torrent existant est trouvé par hash de magnet,
  vérifier que son `content_path` existe sur disque avant de lancer l'import. Les anciens
  répertoires `sl-*` sont nettoyés après l'import.
- **Disponibilités** : `stripstream_core::availability` possède la fusion
  (`merge_releases`), le prune (`prune_series` / `prune_library`) et la normalisation
  (`normalize_library`) des releases `available_downloads`. Le `missing_count` ne décrémente que
  des volumes distincts réellement retirés d'au moins une release — jamais du nombre de fichiers
  importés. Ne pas refiltrer le JSON dans les handlers.
- **Lancement de jobs in-process** : un handler qui crée un job exécuté par l'API le décrit par un
  `JobSpec` (type, conflits, notification d'échec, stats partielles) et passe par
  `jobs/launcher.rs` (`launch` pour une bibliothèque ou un job global, `launch_each` pour toutes).
  Ne pas réécrire `job_in_flight` + `INSERT index_jobs` + `tokio::spawn` + `fail_job` dans un
  handler ; renvoyer `JobLaunchResponse` (ADR 0019).
- **Identité de série** : `stripstream_core::series_identity` possède la clé normalisée
  (`norm_text`, casse + accents) et les lookups par nom brut (unitaire, batch, multi-bibliothèques).
  Pour rattacher un nom de torrent/détection/discovery à une série, passer par ce module ; ne pas
  écrire de nouveau `LOWER(name)` ni de nouveau join `norm_text` à la main. Pour trouver ou créer
  une série à partir d'un nom, `series_identity::find_or_create` (ADR 0022), jamais un
  `INSERT INTO series ... ON CONFLICT (library_id, name)`.
- **Liens de métadonnées** : `metadata/links.rs` est le seul écrivain de
  `external_metadata_links` (ADR 0017) : `propose`, `approve`, `approve_existing`,
  `set_primary`, `remove(Removal::…)`, `reassign`, `record_provider_snapshot`, `mark_synced`.
  Il garde l'invariant « un seul primaire approuvé par série » et applique une politique unique
  après retrait d'un lien approuvé (promotion, puis refusion des champs de série ou effacement).
  Ne pas écrire `INSERT`/`UPDATE`/`DELETE external_metadata_links` ailleurs.
- **Livres manquants** : `external_book_metadata` peut contenir plusieurs éditions pour un même
  `volume_number`. Les requêtes d'affichage utilisent `DISTINCT ON (volume_number)`.
