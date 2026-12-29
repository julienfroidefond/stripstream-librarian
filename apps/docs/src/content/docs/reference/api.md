---
title: API
description: Référence de l'API REST
---

## Documentation interactive

L'API expose une interface Swagger UI unique, avec deux spécifications OpenAPI sélectionnables dans un menu déroulant :

| Spécification | URL du JSON | Accès |
|---------------|-------------|-------|
| **Client API** | `/openapi.json` | Endpoints de lecture (lecture seule) |
| **Admin API** | `/admin/openapi.json` | Tous les endpoints |

L'interface est servie sur `/swagger-ui` (et `/docs` y redirige). Il n'existe pas d'URL `/admin/swagger-ui` : choisissez la spécification Admin dans le sélecteur en haut de la page.

## Endpoints publics (sans authentification)

- `GET /health` — État du service
- `GET /ready` — Disponibilité
- `GET /metrics` — Métriques Prometheus
- `GET /swagger-ui` — Documentation Swagger

## Endpoints de lecture (token read)

Ces endpoints forment l'API publique consommée par le [lecteur officiel](https://github.com/julienfroidefond/stripstream) et les applications tierces (KOReader, Panels…).

Accessibles avec un token de scope `read` :

- Bibliothèques, livres, séries, auteurs — listing et détail
- Pages de livres et miniatures
- Progression de lecture (lecture et mise à jour)
- Recherche (livres, séries et auteurs ; insensible à la casse et aux accents), statistiques
- Métadonnées : liens (`GET /metadata/links?series_id=...`), volumes manquants avec couvertures (`GET /metadata/missing/{link_id}`), liste des providers (`GET /metadata/providers`) et résumé des lacunes (`GET /metadata/gaps/summary`)

## Endpoints admin (token admin)

Accessibles avec un token de scope `admin` :

- CRUD bibliothèques et configuration
- Édition des métadonnées (livres et séries) et champs manquants par série (`GET /metadata/gaps/series?ids=...`)
- Suggestions de l'IA pour les champs manquants (`POST /metadata/ai-suggest/series`, `POST /metadata/ai-suggest/books`)
- Âges minimum : liste par âge, écriture groupée et suggestions de l'IA (`GET /ages/browse`, `POST /ages/assign`, `POST /ages/ai-suggest`)
- Conversion CBR, renommage
- Gestion des tâches (déclenchement, annulation, flux SSE)
- Gestion des tokens API
- Opérations metadata (recherche, match, approbation, rejet, batch, refresh)
- Catalogue des champs synchronisables et de leurs verrous (`GET /metadata/fields`)
- Intégrations externes (Prowlarr, qBittorrent, AllDebrid, Komga)
- Paramètres application et gestion du cache
- Diagnostic de santé : `GET /diagnostics` (versions, base de données, caches, miniatures, tâches, bibliothèques)
- Vue transversale de lecture et d'activité : `GET /admin/reading-overview` (l'historique `recently_read` y est limité à 30 entrées, avec `recently_read_total` et pagination via `GET /admin/reading-overview/{user_id}/history?page=&limit=`, défaut 30, max 100), récapitulatif annuel `GET /admin/reading-overview/{user_id}/year?year=` (année UTC en cours par défaut), `GET /admin/series/{series_id}/activity`

Les verrous de métadonnées (`locked_fields`) sont des booléens stricts, limités aux clés du catalogue. Un `PATCH` qui omet `locked_fields` réinitialise les verrous : envoyez l'objet complet pour les conserver.

## Authentification

Passez le token dans le header `Authorization` :

```bash
curl -H "Authorization: Bearer stl_abc_votre_token_complet" \
  http://localhost:7080/series
```

Les routes de l'API sont servies **à la racine** (`/series`, `/books`, `/libraries`…), sans préfixe `/api`. Le préfixe `/api` présent dans certaines URLs du backoffice est interne au Next.js et n'existe pas sur le service Rust.

:::note[Détails techniques]
**Bootstrap token** : token admin initial via la variable d'environnement `API_BOOTSTRAP_TOKEN`. Utilisé uniquement pour créer les premiers tokens API depuis l'interface.

**Tokens API** : format `stl_{prefix}_{secret}`, hash Argon2 en base de données. Deux scopes : `admin` (accès complet) et `read` (consultation, progression de lecture, favoris et notations personnelles). Un token `read` peut donc ajouter ou supprimer ses propres favoris et modifier ou supprimer ses propres notations.

**Rate limiting** : fenêtre glissante **par client** (clé = token `Authorization`), configurable via `rate_limit_per_second` (défaut 120 req/s). En cas de dépassement, la réponse est `429 Too Many Requests` avec un corps JSON `{"error":"rate limit exceeded"}` et un header `Retry-After: 1`.

**Statistiques** : les réponses de `GET /stats`, `GET /stats/overview` et `GET /stats/breakdown` sont mises en cache en mémoire pendant 20 s, par utilisateur (et par période pour `/stats`). Les compteurs peuvent donc accuser un léger retard après un import ou une analyse.

**Impersonation** : le header `X-As-User` n'est pris en compte que pour un token `admin` et doit référencer un utilisateur existant ; sinon la requête est rejetée avec `400 Bad Request`.

**Validation des paramètres** : `POST /settings/{key}` valide les clés sensibles avant écriture. Pour `limits`, chaque champ présent doit être un entier dans sa plage : strictement positif (`concurrent_renders`, `rate_limit_per_second`, `timeout_seconds`, …), plafonné pour les téléchargements (16 par file, 8 connexions Telegram, 16 connexions HTTP, 20 tentatives) et au moins 10 s pour `download_stall_timeout_seconds` ; le message d'erreur liste chaque champ refusé. Les nouvelles valeurs, y compris `concurrent_renders`, s'appliquent sans redémarrage ; pour `cache`, `memory_max_size_mb` doit être positif et `directory` un chemin absolu en dehors des dossiers protégés (racine, `/etc`, `/usr`, bibliothèques, thumbnails). Toute valeur invalide est rejetée avec `400 Bad Request`.

**Dual spec OpenAPI** : Client API (`/openapi.json`, scope read) et Admin API (`/admin/openapi.json`, tous scopes). La Client API inclut notamment les endpoints de progression, favoris et notations associés à l'utilisateur du token. Le déclenchement de scan (`POST /libraries/{id}/scan`) relève du scope `admin`.
:::
