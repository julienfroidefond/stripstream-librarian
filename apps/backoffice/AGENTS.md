# apps/backoffice — Interface d'administration (Next.js)

App Next.js 16 avec React 19, Tailwind CSS v4, TypeScript. Port de dev : **7082** (`npm run dev`).

## Structure

```
app/
├── layout.tsx          # Layout global (nav sticky glassmorphism, ThemeProvider)
├── page.tsx            # Dashboard
├── books/              # Liste et détail des livres
├── libraries/          # Gestion bibliothèques
├── jobs/               # Monitoring jobs
├── diagnostics/        # Diagnostic / santé (API, base, caches, miniatures, jobs)
├── tokens/             # Tokens API
├── settings/           # Paramètres
├── components/         # Composants métier
│   ├── ui/             # Composants génériques (Button, Card, Badge, Icon, Input, ProgressBar, StatBox...)
│   ├── BookCard.tsx
│   ├── JobProgress.tsx
│   ├── JobsList.tsx
│   ├── LibraryForm.tsx
│   ├── FolderBrowser.tsx / FolderPicker.tsx
│   └── ...
└── globals.css         # Variables CSS, Tailwind base
lib/
├── api/                # Client API : types DTO + fetch vers l'API Rust, découpé par domaine
│   ├── index.ts        # Barrel (`@/lib/api`)
│   ├── client.ts       # `apiFetch` / `config` (serveur uniquement)
│   ├── browser/        # Transport + fonctions typées pour les Client Components
│   └── ...             # libraries, jobs, books, series, metadata, downloads, ...
├── server/             # Infra des route handlers : `api-handler.ts` (`withRoute`), `api-stream.ts` (SSE par polling)
├── auth/               # `session.ts` (JWT de session), `secret.ts` (SESSION_SECRET ≥ 32 car., partagé avec
│                       # `proxy.ts`, fail closed), `redirect.ts` (`from` post-login sûr), `activeUser.ts`
│                       # (lecteur sélectionné, cookie vidé au logout, à la suppression du lecteur et sur
│                       # 400 « X-As-User references an unknown user »)
├── cache/              # Tags et invalidation (`invalidateAfter`, ADR 0021)
├── i18n/               # Dictionnaires + contextes client/serveur
├── hooks/              # Hooks React génériques (useEventSource, useIsMounted, usePopin, useMarkRead)
├── ui/                 # Constantes d'UI : couleurs de graphes, motion, routes de navigation
├── utils/              # Helpers purs transverses : format, searchParams, search
├── pwa/                # Splash screens iOS (`splash.ts` + `splash-screens.json`)
└── <domaine>/          # Logique métier par domaine : acquisition, catalog, downloads, genres, jobs,
                        # libraries, metadata, readingLists, series, settings
```

Ne pas recréer de fichier à la racine de `lib/` : le ranger dans le domaine concerné, ou dans
`utils/` / `hooks/` / `ui/` s'il est transverse.

## Client API (lib/api/)

Tous les appels vers l'API Rust passent par `lib/api` (barrel `lib/api/index.ts`). Le module est
découpé par domaine (`client`, `libraries`, `jobs`, `books`, `series`, `metadata`, `downloads`…) ;
les types DTO vivent dans le fichier du domaine concerné :
- `LibraryDto`, `IndexJobDto`, `BookDto`, `TokenDto`, `FolderItem`

Ajouter les nouveaux endpoints et types dans le module du domaine concerné ; le barrel les
réexporte automatiquement.

`lib/server/api-handler.ts` expose `withRoute(handler, options)`, enveloppe standard des route handlers
`app/api/**` (extraction du message d'erreur, statut 500 par défaut, options `fallback` / `status` /
`statusFromError` / `onError`). L'utiliser pour tout nouveau handler.

## Client API navigateur (lib/api/browser/)

`lib/api/client.ts` (`apiFetch`, `config`) est réservé au serveur. Les Client Components passent
par `lib/api/browser/` : un adaptateur unique, `transport.ts`, possède les requêtes same-origin
vers les routes proxy Next (`/api/...`), donc la session et le forward vers l'API Rust restent
dans les route handlers.

- `browserFetch<T>` sérialise le corps JSON, pose les en-têtes, vérifie le statut et décode la
  réponse (`204`/corps vide → `undefined` ; un corps non vide qui n'est pas du JSON lève un
  `ApiError`, il n'est jamais avalé). Il lève un `ApiError` (`lib/api/errors.ts`, avec
  `status` et `detail`) sur une réponse non-2xx, en conservant l'enveloppe `{ error }`.
- Session expirée : si le proxy a redirigé l'appel vers `/login` (`response.redirected`) ou si une
  route `/api/` répond du HTML, le transport lève un `ApiError` 401 et navigue vers
  `/login?from=<page courante>` (`sessionExpiry.redirect`, seam de test).
- `browserFetchVoid`, `browserFetchText`, `browserFetchRaw` couvrent les réponses sans corps, le
  texte et les blobs ; `withQuery` encode les query strings (`%20`, tableaux répétés) ;
  `browserErrorMessage(error, fallback)` renvoie le détail upstream d'un `ApiError`, sinon le
  fallback fourni par l'appelant.
- Les fonctions typées vivent dans un module par domaine (`series.ts`, `downloads.ts`,
  `settings.ts`…) qui reflète `lib/api/<domaine>.ts`, et sont agrégées sous `browserApi` dans
  `lib/api/browser/index.ts`.

Les vues appellent `browserApi.<domaine>.<fonction>` ; ne pas refaire de `fetch("/api/...")`
direct ni importer une valeur runtime d'un module `lib/api` serveur (les imports de types
uniquement sont sûrs). Pour les erreurs visibles, utiliser `browserErrorMessage` avec un message
traduit ; les actions volontairement « best-effort » peuvent rester silencieuses.

## Readiness d'acquisition

`lib/acquisition/readiness.ts` centralise la décision « cette source est-elle utilisable ? »
(`downloads`, `prowlarr`, `qbittorrent`, `alldebrid`, `telegram`, `ddl`). Le module est pur ;
`lib/acquisition/readiness.server.ts` charge l'instantané (settings, statut Telegram, fournisseurs
DDL) et le mémoïse pour le rendu. Le layout expose la valeur via `AcquisitionReadinessProvider` et
les pages la passent aux toolbars : ne pas refetcher les settings pour décider d'afficher une
action d'acquisition.

## Détail de série (Series detail)

`app/(app)/series/[seriesId]/page.tsx` ne fait que de la composition : il lit les `searchParams`
et le cookie de vue, appelle `loadSeriesDetail`, `notFound()` sur un résultat `not-found`, puis
rend les sections du modèle. Tout le fan-out de fetch vit dans `lib/series/detail.ts` (serveur,
sans React ni JSX), qui renvoie `{ status: "ok", model }` ou `{ status: "not-found" }`.

La politique de dégradation est unique et vit dans ce module :

- **fatal** (indisponible ⇒ `not-found`) : la série elle-même et sa bibliothèque ;
- **non fatal** (valeur vide/défaut + nom de la section dans `model.degraded`) : la page de livres
  courante (grille vide, comme avant), métadonnées, liens de métadonnées, lien AniList,
  fournisseurs masqués, formats de renommage, séries similaires, listes de lecture, notes, activité
  des lecteurs, tomes possédés et rapport de tomes manquants.

La readiness d'acquisition garde son propre repli (`loadAcquisitionReadiness`) et n'apparaît donc
pas dans `degraded`. `SeriesActionsToolbar` reçoit un unique prop `model` (`SeriesActionsModel`,
dérivé du modèle de page) : toutes ses données viennent de là, jamais d'un fetch ou d'un calcul
dans la page.

## Page de paramètres (Settings page)

`app/(app)/settings/page.tsx` ne fait que de la composition : il appelle `loadSettingsPage`
(`lib/settings/page.ts`, serveur, sans React) et passe le `SettingsPageModel` à `SettingsPage`
via un unique prop `model`. Aucune section n'est fatale : une section en échec vaut `null`
(réglages, statistiques de cache/miniatures, versions) ou une liste vide (utilisateurs, mappings,
statuts, bibliothèques) et son nom est ajouté à `model.degraded` — jamais de valeur inventée ni de
`catch` local. `model.settings === null` passe le brouillon en lecture seule (voir ci-dessous) et
affiche un bandeau. Les versions viennent de `lib/api/versions.ts` ; l'indexer est joint via
`INDEXER_BASE_URL` (défaut `http://indexer:7081`).

## Jobs (descripteurs et flux live)

`lib/jobs/descriptors.ts` est le registre unique des types de jobs connus du backoffice.
Chaque entrée porte son libellé, sa description, sa catégorie, sa rejouabilité, son rapport
optionnel et son plan de cartes (progression, statistiques d'index, résultats). La liste des jobs
et la page de détail lisent leurs libellés, couleurs et cartes depuis `resolveJobTypeDescriptor`,
jamais via des prédicats `job.type === "..."` : le catalogue serveur (`GET /index/job-types`) reste
autoritaire pour `category` et `replayable`, le registre fournit la présentation de secours. Un
type inconnu retombe sur le type brut, la catégorie `other` et aucune carte de résultat.

Le module est pur (pas de React, pas d'appel API) pour rester importable par les Client
Components. Les fetchers de rapports sont dans `lib/jobs/serverReports.ts` : la page serveur les
injecte via `loaders` ; `JobResultCards` choisit la carte à partir de `descriptor.resultCard.kind`.

`lib/jobs/useJobStream.ts` est la seule porte des flux SSE jobs, construits sur `lib/hooks/useEventSource.ts`
(qui détient la reconnexion, le watchdog et la pause d'onglet). `useJobStream(id)` alimente la
progression d'un job et se ferme dès son statut terminal ; `useJobsStream` alimente la liste.
Aucun composant ne doit instancier `EventSource` directement.

## Brouillon de paramètres (Settings draft)

La page `/settings` édite plusieurs sections `app_settings` en parallèle. Le module
`lib/settings/draft.ts` porte l'état et la politique d'écriture, sans dépendance React :

- il garde la valeur courante et la dernière valeur acquittée par le serveur pour chaque clé ;
- `patch` fusionne les champs d'un objet, `set` remplace une section scalaire ;
- il calcule `dirty` par comparaison profonde, valide avant la requête et expose une erreur par clé ;
- il sérialise les écritures d'une même clé : une rafale de clics est coalescée sur la dernière
  valeur, sans réordonnancement ;
- il applique les éditions de façon optimiste et restaure la valeur acquittée en cas d'échec, sauf
  si une édition plus récente est arrivée entre-temps.
- en lecture seule (`readOnly`, quand les réglages stockés n'ont pas pu être lus), il ignore les
  éditions et `save` rend `readonly` sans écrire : des défauts n'écrasent jamais une config non lue.

`lib/settings/sections.ts` possède les valeurs par défaut et la validation de chaque section. Les
défauts sont fusionnés avec les valeurs stockées (les champs `null`/`undefined` retombent sur le
défaut), ce qui permet à une première sauvegarde d'envoyer une section complète et à une
sauvegarde sans modification d'être ignorée.

`app/(app)/settings/SettingsDraftProvider.tsx` expose le moteur via `useSettingsDraft`,
`useSettingsSection<T>(key)` (tranche `useSyncExternalStore` limitée à la clé),
`useSettingsSaving` et `useSettingsReadOnly` (`initial={null}` ⇒ lecture seule). Les écritures navigateur passent par `browserApi.settings.saveSection`, car
`apiFetch` est réservé au serveur ; les toasts de succès/erreur sont centralisés dans le provider.

Les cartes de formulaire lisent et écrivent leur section via `useSettingsSection`, jamais par un
`fetch` direct. Les ressources qui ne sont pas des sections de formulaire (mappings de statuts,
fournisseurs DDL, surveillance Telegram, tokens, archives, orphelins) gardent leurs endpoints
dédiés. Les tests de cartes utilisent `tests/unit/helpers/settingsDraft.tsx`
(`renderWithSettingsDraft`), qui monte le provider avec un writer contrôlable.

## Écritures de téléchargements (Download actions)

`lib/downloads/actions.ts` est la seule porte d'écriture des lignes d'acquisition (relancer,
démarrer, supprimer, masquer). Le module est pur, sans React :

- il porte le vocabulaire (`DownloadTarget` : `torrent`, `alldebrid`, `ddl`, `telegram`, plus
  `release` et `entries` pour la section « disponibilités ») et le routage par cible
  (`actionFor`) vers `browserApi` ;
- il expose la politique de confirmation comme donnée (`needsConfirmation`) ;
- il tient un état par ligne (`idle | pending(verb)`) : une rafale de clics sur une même ligne
  donne une seule requête, deux lignes distinctes partent en parallèle ;
- une seule politique d'échec : la ligne redevient `idle`, l'erreur remonte au toast et la liste
  **n'est pas** rafraîchie ; seul un succès déclenche le rafraîchissement. Exception : un `409`
  sur une suppression de release (`isStaleReleaseError`) signifie que la liste affichée est
  périmée (l'index ne désigne plus le titre envoyé en `title=`) : rien n'a été supprimé, un toast
  dédié s'affiche et la liste est rafraîchie. Pendant une suppression, toutes les releases de la
  même entrée sont désactivées (les index suivants se décalent).

`app/(app)/downloads/useDownloadActions.tsx` expose le store aux composants
(`DownloadActionsProvider`, `useDownloadActions`, `busy/state/run`) via `useSyncExternalStore`.
Les lignes (`DownloadRow`, `TelegramDownloadRow`, `DdlProviderDownloadRow`,
`AvailableDownloadsSection`) sont des adaptateurs de présentation : pas de booléen
`retrying`/`deleting` local, pas de confirmation locale, pas d'appel `browserApi` d'écriture
direct. `DownloadClientButton` garde son flux d'ajout manuel (ce n'est pas une action de ligne) et
`ProwlarrSearchModal` ne fait que chercher.

## Écritures des recherches (Search actions store)

`lib/downloads/searchActions.ts` est la seule porte d'écriture des lignes des deux fenêtres de
recherche d'acquisition — recherche live Telegram et recherche DDL
([ADR 0036](../../docs/adr/0036-search-write-store.md)). Le module est pur, sans React :

- un vocabulaire restreint (`SearchResultAction` : `telegram`/`ddl` × `start`/`dismiss`), une
  identité de ligne `searchKey(provider, external_id)` (`provider:external_id`) et un badge
  optimiste dérivé du verbe (`optimisticStatus`) ;
- **une seule table de routes** : le store résout chaque action via `actionFor` de
  `lib/downloads/actions.ts`, jamais une seconde table. `SearchActionContext` porte ce que la clé
  ne dit pas — `ddlStart` (le corps snatché) et `downloadId` (la ligne de téléchargement qu'un
  *dismiss* DDL retire) ;
- un overlay écrit **synchronement** à l'appel de `run` (`status(key)`), conservé après un succès
  jusqu'à ce qu'une lecture serveur le supersède ;
- une file par clé : une rafale sur une même ligne est sérialisée, deux lignes distinctes partent
  en parallèle ; `pending(key)` reste vrai jusqu'au règlement de toutes les écritures de la clé ;
- une seule politique d'échec : retour au dernier badge acquitté (ou suppression de l'overlay),
  erreur remontée à `onError`, jamais avalée ; un jeton par écriture empêche un échec ancien
  d'effacer un badge plus récent ;
- `clear(keys)` pour le poll DDL (ignore les clés en vol), `reset()` quand une nouvelle recherche
  remplace les lignes.

`app/components/useSearchActions.ts` expose `useTelegramSearchActions` et `useDdlSearchActions`
(`useSyncExternalStore`, un store par modale) et branche `onError` sur le toast via
`browserFailureMessage` (`lib/api/browser/transport.ts`, partagé avec la page Téléchargements).
Les modales (`TelegramSearchModal`, `DdlProviderSearchModal`) ne gardent aucun `Set` en vol, aucun
`prevStatus` ni `catch {}` : elles lisent `status = actions.status(key) ?? statutServeur` et
`isActing = actions.pending(key)`. Le poll DDL (3 s tant qu'une ligne est `queued`/`downloading`)
reste dans la modale et calcule `hasActive` sur le statut fusionné.

## Écritures des listes de lecture (Reading lists store)

`lib/readingLists/actions.ts` est la seule porte d'écriture des listes de lecture
([ADR 0027](../../docs/adr/0027-reading-lists-write-store.md)) : opérations `create`, `rename`,
`delete`, `add`, `remove`, `move`, `reorder`, `moveToList` ; écritures confirmées par le serveur
puis réconciliées via `detail()`/`list()` (jamais d'objet fabriqué) ; seul le reorder est
optimiste, avec rollback vers le dernier ordre acquitté ; un échec = toast, état serveur conservé,
pas de refresh. `app/components/ReadingListsProvider.tsx` expose `ReadingListsProvider` /
`useReadingLists` (store local hors provider). Les surfaces (`ReadingListsClient`,
`ReadingListDetailClient`, `AddToReadingListModal`, `AiReadingListsModal`) ne gardent aucune copie
des listes en `useState` et n'appellent jamais `browserApi.readingLists` pour écrire.

## Écritures des genres (Genre actions store)

`lib/genres/actions.ts` est la seule porte d'écriture de l'atelier de genres
([ADR 0035](../../docs/adr/0035-genres-write-store.md)) : renommer, supprimer, assigner un genre,
le retirer d'une série et appliquer un tag suggéré par l'IA. Le module est pur, sans React :

- le **sujet** d'une écriture est le nom du genre : deux genres différents partent en parallèle,
  deux écritures sur le même genre sont sérialisées, une écriture identique (ids de séries triés)
  est coalescée sur la requête en vol ;
- `runAll(writes, after?)` porte les lots de suggestions IA (une série ou toutes) : le sujet
  `batchSubject()` reste occupé jusqu'à la fin de l'après-écriture, chaque écriture garde son
  sujet, un seul `onError` remonte par lot et le bilan (`succeeded` / `failedWrites`) permet à
  `lib/genres/suggestions.ts` de ne retirer que les suggestions acceptées ;
- `busy(genre)` couvre l'écriture **et** la continuation d'après-écriture (`run(write, after)`),
  pas seulement la requête ;
- un échec se règle sur `false`, remonte à `onError` (toast) et n'exécute pas la continuation ;
  le store ne relit jamais la page.

`app/(app)/genres/useGenreActions.ts` expose `busy` / `run` / `runAll` à `GenresClient` via
`useSyncExternalStore`. L'après-écriture est `reconcile` de `useGenreBrowse.ts` : changement de vue
(`lib/genres/browse.ts`) et relecture `/genres/browse` (ADR 0028) en gardant les lignes visibles en
place. La lecture (vue, recherche, bibliothèque, « Charger plus ») vient de
`app/components/useBrowseList.ts`, partagé avec la page Âges, comme `SeriesBrowse.tsx` (titre de vue,
filtres, sélection). Aucun appel `browserApi.genres.rename/remove/assign/unassign` direct, aucun booléen `busy` global.

## Compléter les métadonnées

`/metadata` ouvre sur `gap=incomplete` (champs remplissables à la main ; `fillable` dans
`lib/metadata/gaps.ts`). Les PATCH série et livre remplacent **tous** les champs, verrous compris : une
édition partielle relit la fiche juste avant d'écrire et passe par `seriesFillBody` / `bookFillBody`
(`lib/metadata/fill.ts`), jamais par un corps construit depuis le DTO de liste.

Les suggestions IA (`lib/metadata/suggestions.ts`, `components/metadata/useSuggestions.ts`) sont des
brouillons du même formulaire : rien n'est écrit avant acceptation, et `seriesSuggestionFor` /
`bookSuggestionFor` écartent juste avant l'écriture les champs remplis entre-temps. Un champ absent de
`SERIES_FIELDS` / `BOOK_FIELDS` (ISBN, couverture, note du public) n'est jamais demandé à l'IA.

## Âges

`/ages` (`lib/ages/browse.ts`) écrit uniquement par `browserApi.ages.assign` : une requête par âge,
qui renvoie l'âge **réellement stocké** (plancher `🔞 Mature`), à afficher tel quel.
`DEFAULT_AI_AGE_PROMPT` (`lib/settings/sections.ts`) est la copie de `DEFAULT_AGE_PROMPT`
(`apps/api/src/ages/ai.rs`) : les modifier ensemble.

## Passer le DTO, pas ses champs

Un composant reçoit l'objet que la page possède déjà ([ADR 0029](../../docs/adr/0029-pass-dtos-not-fields.md)),
jamais une prop par champ : `<LibraryActions library={lib} providers={providers} />`,
`<EditSeriesForm model={model} />`. Une donnée commune à toutes les lignes (fournisseurs de
métadonnées) est chargée une fois par la page serveur. La traduction vers le formulaire vit dans
un module pur : `lib/series/editForm.ts` (`seriesEditDefaults`) et `lib/libraries/settings.ts`
(`diffLibrarySettings(before, form)` ⇒ `LibraryWrite[]`, une écriture par section modifiée ;
`applyLibraryWrites` les applique séquentiellement et s'arrête au premier échec). Après une
écriture : `router.refresh()`, jamais `window.location.reload()`.

## Filtres de catalogue

`lib/catalog/filters.ts` (pur) possède les tables d'options des selects de `LiveSearchForm`
(`seriesStatusLabels`/`seriesStatusOptions`, `readingStatusOptions`, `libraryOptions`,
`missingBooksOptions`, `metadataOptions`, `sortOptions(t, kind)`) et la règle
`hasActiveFilters(values, fields)`. Une page construit `filterValues` / `filterFields` une fois,
les passe au formulaire et choisit son message d'état vide avec la même règle que le bouton
« effacer » du formulaire ; pas de table `KNOWN_STATUSES` ni de `hasFilters` recopiés.

## Fraîcheur du cache (Cache invalidation)

`lib/cache/` est la seule porte du cache de données Next ([ADR 0021](../../docs/adr/0021-backoffice-cache-invalidation.md)) :

- `cacheTags` fabrique tous les tags lus par `lib/api` (`next: { tags: [cacheTags.series()] }`),
  jamais de littéral ;
- après une écriture, une route ou une server action appelle
  `invalidateAfter({ type: "series.updated", seriesId })` (union `DomainWrite`) ; le module décide
  des tags (expirés avec `{ expire: 0 }`) et des chemins à revalider.

Les lectures mises en cache des réglages (`cacheTags.settings()`), bibliothèques
(`libraries()`), lecteurs (`users()`) et fournisseurs DDL (`ddlProviders()`) sont expirées par
`settings.changed`, `library.*`, `users.changed` / `user.deleted` et `ddl.changed`.

`revalidateTag` / `revalidatePath` / `updateTag` hors de `lib/cache` sont refusés par ESLint et par
`tests/unit/lib/cache/guard.test.ts`. Une nouvelle écriture ajoute (ou réutilise) un événement et
sa ligne dans `tests/unit/lib/cache/invalidate.test.ts`. Les `router.refresh()` côté client restent
nécessaires après un appel à un route handler (qui ne rafraîchit pas le routeur du navigateur).

## Composants UI

Les composants génériques sont dans `app/components/ui/`. Utiliser ces composants plutôt que des éléments HTML bruts :

```tsx
import { Button, Card, Badge, Icon, Input, ProgressBar, StatBox } from "@/app/components/ui";
```

## Conventions

- **App Router** : toutes les pages sont des Server Components par défaut. Utiliser `"use client"` seulement pour l'interactivité.
- **Tailwind v4** : config dans `postcss.config.js`, tokens et variables CSS dans `globals.css` (`@theme`). Pas de `tailwind.config.js` (v4 ne le charge pas sans directive `@config`).
- **Thème** : `ThemeProvider` + `ThemeToggle` pour dark/light mode via `next-themes`.
- **Icônes** : composant `<Icon name="..." size="sm|md|lg" />` dans `ui/Icon.tsx` — pas de librairie externe.
- **Navigation** : routes typées dans `layout.tsx` (`"/" | "/books" | "/libraries" | "/jobs" | "/tokens" | "/settings" | "/diagnostics"`).

## Commandes

```bash
npm install
npm run dev    # http://localhost:7082
npm run build
npm run start  # Production sur http://localhost:7082
npm run lint   # ESLint (eslint.config.mjs, flat config next/core-web-vitals)
npx tsc --noEmit
```

Gestionnaire de paquets : **npm** uniquement (`package-lock.json` est suivi et utilisé par la
build Docker `npm ci`). Ne pas introduire `pnpm`/`yarn` (les lockfiles alternatifs sont ignorés
par git mais désynchronisent la CI).

## Tests unitaires (Vitest)

Tests unitaires et de composants dans `tests/unit/` (logique pure, hooks, composants UI extraits). Environnement `jsdom`, alias `@/` résolu via `vitest.config.mts`. Aucune stack requise.

```bash
npm run test:unit        # exécution unique
npm run test:unit:watch  # mode watch
npm run test:coverage    # rapport de couverture (text + html dans coverage/)
```

- `tests/setup.ts` mocke `next/link`, `next/image`, `next/navigation` et `@/lib/i18n/context` (`t` renvoie la clé) ; `@testing-library/jest-dom` est chargé globalement.
- Couvre :
  - logique/`lib` : `format`, `jobStatus`, `ratings`, `searchParams`, `session`, `volumeRanges`, `useEventSource`, `usePopin`, `useMarkRead`, `i18n` (dictionnaires sync + chargement async, parité fr/en, interpolation, `LocaleProvider`/`useTranslation`), `api` (`apiFetch`, `config`, `getBookCoverUrl` et tous les endpoints : librairies, jobs, tokens, livres, séries, métadonnées, reading status, downloads, komga, reading lists, archive, reading overview, telegram) ;
  - composants : `TagInput`, `Modal`, `DeleteConfirmButton`, `MarkReadButton`, `MarkBookReadButton`, `MarkSeriesReadButton`, `TestConnectionButton`, `SeriesResultRow`, `StatCard`, `SeriesGrid`, `MetadataReportCards`, `ReadingStatusReportCards`, `RatingStars`, `JobProgress`, `Pagination`, `ProgressBar`, `ActionsMenu`, `BookCard`, `LibraryForm`, `LibraryActions`, `EditBookForm`, `EditSeriesForm`, `JobRow`, `JobsList`, `ProwlarrCard`, `QBittorrentCard`, `TelegramCard`, `ThemeToggle`/`ThemeSelector`, plus les primitives `ui/` (`Badge`/`StatusBadge`/`JobTypeBadge`/`ProgressBadge`, `Card`/`GlassCard`/`SimpleCard`, `Tooltip`, `CoverFan`, `Button`/`IconButton`, `Input`/`Select`/`Textarea`/`SearchInput`, `Form`, `StatBox`, `Switch`, `ReportStatGrid`, `SettingsCard`/`SettingsField`, `Toast`, `Icon`) ;
  - settings : `AiTaggingCard`, `MetadataProvidersCard`, `StatusMappingsCard`, `RenameFormatCard`, `ArchivesTab`, `TokensTab` (server component + server actions), `AnilistTab`, `KomgaSyncCard`, `TelegramMonitorCard` ;
  - routes/app : `app/health`, `app/login` (formulaire), `app/theme-provider`, et l'ensemble des route handlers `app/api/**` (CRUD, SSE `streams.test.ts`, cas d'erreur data-driven `errors.test.ts`).
- Les tests de route handlers utilisent `// @vitest-environment node` et `tests/unit/app/api/helpers.ts` (`createApiMock()`, `jsonRequest()`, `routeCtx()` retournant `{ params: Promise<any> }`).
- Pour les composants à `fetch` global, stubber `vi.stubGlobal("fetch", fetchMock)` et router par `url`/`method` ; préférer `fireEvent.change`/`fireEvent.blur` pour les champs `{var}` ou number contrôlés.
- `lib/api/**` est couvert par `tests/unit/lib/api-*.test.ts` ; le transport navigateur par
  `tests/unit/lib/browserApi.test.ts`, `lib/server/api-handler.ts` par
  `tests/unit/lib/server/api-handler.test.ts`.
- Le test de `lib/i18n/context` appelle `vi.unmock("@/lib/i18n/context")` pour rétablir le vrai provider (le setup le mocke globalement).
- Les tests de `lib/auth/session.ts` utilisent `// @vitest-environment node` (`jose` compare les `Uint8Array` par realm, incompatible avec jsdom).
- Importer explicitement `describe`/`it`/`expect`/`vi` depuis `vitest` (pas de globals).
- La CI GitHub Actions (`.github/workflows/ci-web.yml` sur PR, `deploy.yml` avant le build
  d'image sur `main`) lance `npm ci`, `tsc --noEmit`, `npm run lint` et `npm run test:unit` sur
  tout changement `apps/backoffice/`.

## Tests E2E (Playwright)

Suite Playwright organisée par **domaines fonctionnels** dans `tests/e2e/` (la matrice
fonctionnalité → spec → lacunes est dans `tests/e2e/README.md`). Elle nécessite l'API (7080),
l'indexer et PostgreSQL (stack Docker), et lit `ADMIN_USERNAME`/`ADMIN_PASSWORD` ainsi que
`API_BOOTSTRAP_TOKEN` dans `.env.local`.

```bash
npm run test:e2e         # headless, réutilise le dev server sur 7082 s'il tourne
npm run test:e2e:headed  # avec navigateur visible
npm run test:e2e:ui      # mode UI Playwright
npx playwright test catalog/series.spec.ts -g "recherche"   # cibler un test
```

- Dossiers : `shell/`, `dashboard/`, `catalog/`, `metadata/`, `reading/`, `libraries/`,
  `acquisition/`, `operations/`, `admin/`.
- Parcours d'écriture et d'action : `catalog/` (books-write, series-write, authors-genres,
  series-merge, ratings, list-controls, card-actions, genres-actions, series-create,
  series-rename, series-related), `libraries/settings-write`, `metadata/` (search-approve,
  sync-write, lock-sync), `operations/` (jobs-write, jobs-actions, jobs-thumbnails,
  diagnostics, diagnostics-actions), `admin/` (connection-test, tokens, user-restrictions,
  archives-orphans, settings-actions, settings-providers), `reading/` (lists, lists-entrypoints,
  lists-restrictions, lists-autosort, progress-write, progress-admin),
  `acquisition/discovery-actions`, `dashboard/dashboard` et `dashboard/links`,
  `shell/edge-cases`.
- `auth.setup.ts` (projet `setup`) se connecte via `/api/auth/login`, crée/réutilise le lecteur
  `e2e-reader`, purge les ressources `e2e-*` d'une exécution interrompue, recrée les bibliothèques
  temporaires `e2e-metadata`, `e2e-books` et `e2e-jobs`, enregistre la session dans
  `tests/e2e/.auth/state.json` (ignoré par git) et ajoute le cookie `as_user_id`.
- `global-teardown.ts` supprime les bibliothèques `e2e-*` et purge leurs archives en fin de run.
- `support/api.ts` appelle directement l'API Rust avec `API_BOOTSTRAP_TOKEN` (feature flags,
  nettoyage listes/tokens/users, CRUD bibliothèques/séries, liens et métadonnées de série,
  jobs) ; `support/library.ts` seed une mini-bibliothèque de fixtures (`E2E_SEED_LIBRARY=1`) et
  attend l'indexation ;
  `support/metadata.ts` crée des séries éphémères avec auteurs/genres uniques dans
  `e2e-metadata` et fournit les racines dédiées `e2e-books` / `e2e-jobs` ; `support/books.ts`
  crée un livre ou une série multi-tomes scannée dans `e2e-books` ; `helpers.ts` expose
  `waitForHydration`, `openSeriesDetail`, `uniqueName`, `escapeRegExp`.
- Les tests sont autonomes et compatibles `fullyParallel` : noms uniques, fixtures jetables et
  nettoyage `finally`. Ne pas dépendre du premier élément d'une liste (il peut appartenir à un
  worker parallèle et disparaître) et ne pas modifier les réglages globaux (langue, feature flags).
- `test.skip(...)` uniquement pour une fonctionnalité désactivée (`downloads_enabled`,
  AllDebrid non configuré) ou une donnée absente (livres, jobs, bibliothèques) — jamais pour
  masquer une régression.
- L'UI est en anglais par défaut ; seuls les libellés de `/login` sont en français.
- La suite n'est **pas exécutée en CI** : elle se lance en local, sur la stack de dev, quand on
  en a besoin. Le rapport HTML est écrit dans `tests/e2e/.report/` (ignoré par git).

## Gotchas

- **Port 7082** : pas le port Next.js par défaut (3000). Défini dans `package.json` scripts (`-p 7082`).
- **API_BASE_URL** : en prod, configuré via env. En dev local, l'API doit tourner sur `http://localhost:7080`.
- **React 19 + Next.js 16** : utiliser les nouvelles APIs (actions serveur, `use()` hook) si disponibles.
- **Pas de gestion d'état global** : fetch direct depuis les Server Components, `useState`/`useEffect`
  dans les Client Components, et `browserApi` (jamais `fetch("/api/...")`) pour les appels navigateur.
  Seule exception : le brouillon de la page `/settings` (`SettingsDraftProvider`), qui est local à
  cette route.
- **Cache & images** : `staleTimes.dynamic = 30` ; les fetch API utilisent
  `{ next: { revalidate: N } }` (15 s pour les listes, 30-60 s pour les données stables). Les
  images utilisent `unoptimized: true` — servir des WebP pré-optimisés depuis `public/`.
- **Next.js 16 en production (standalone)** : `router.replace()` ne fonctionne pas. Utiliser
  `window.history.replaceState()` + `router.refresh()` (voir `LiveSearchForm.tsx`).

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
