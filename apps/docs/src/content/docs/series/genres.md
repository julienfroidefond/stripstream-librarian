---
title: Gestion des genres
description: Taguer, renommer et filtrer les séries par genre
---

Les genres sont des tags libres attachés aux séries. Ils peuvent être issus des providers de métadonnées ou définis manuellement.

## Page Genres

![Page de gestion des genres — bibliothèque de genres et espace d'attribution](/screenshots/genres-management.png)

La page **Genres** du backoffice centralise toute la gestion :

- **Bibliothèque de genres** — chaque genre affiche une couverture représentative et son nombre de séries dans les bibliothèques sélectionnées. Cliquez dessus pour consulter les séries concernées.
- **Renommage et suppression** — ces actions se trouvent dans la modale du genre. Le renommage s'applique à toutes les séries ; la suppression retire uniquement ce genre des séries. Chaque action est indépendante : traiter un genre ne bloque pas les autres, ni les suggestions IA.
- **Espace d'attribution** — filtrez les séries par bibliothèque, genres inclus (une série doit les porter **tous**) ou exclus, ou affichez uniquement les séries sans genre. Les compteurs des genres ne dépendent que des bibliothèques sélectionnées. La liste est paginée : **Charger plus** affiche la suite, sans limite de 500 séries. Le filtre **Tous** rétablit toutes les séries du périmètre sélectionné. La recherche porte sur le nom de série, sans distinction de casse ni d'accents (par ex. `asterix` retrouve `Astérix`), et s'applique à l'ensemble du périmètre filtré — pas seulement aux séries affichées.
- **Sélection et affichage** — choisissez plusieurs séries dans la vue cartes ou tableau, puis affectez-leur un genre existant en une opération.

## Taguer des séries

### Assignation en masse

Depuis la page Genres, sélectionnez les séries à traiter — notamment via le filtre **Séries sans genre** — puis assignez-leur un genre en une opération.

### Assignation individuelle

Sur la page détail d'une série, les genres sont modifiables directement dans les métadonnées.

### Propositions par IAG

Dans **Paramètres → IAG**, configurez l'endpoint OpenAI-compatible, la clé API, le modèle et le prompt (OpenRouter est préconfiguré). Le bouton **Charger les modèles** liste les modèles compatibles Chat Completions du provider, sans empêcher la saisie manuelle d'un identifiant. Sélectionnez les séries à analyser puis lancez les propositions. L'IAG choisit uniquement parmi les genres déjà existants ; aucun nouveau genre ne peut être créé par cette fonctionnalité. Il propose aussi un **âge minimum conseillé** par série (échelle 0, 6, 12, 16, 18 ; 0 = tout public). Les suggestions sont regroupées dans une zone de révision par série : rien n'est appliqué automatiquement avant validation. Vous pouvez affecter chaque tag ou âge individuellement, enregistrer toutes les suggestions d'une série avec **Enregistrer**, ou tout appliquer en une fois avec **Tout enregistrer** au-dessus de la zone. Si une partie d'un lot échoue, seuls les tags et âges acceptés disparaissent : les suggestions rejetées restent affichées pour être réessayées et une seule erreur est signalée. Appliquer un âge suggéré passe par `PUT /series/{series_id}/min-age` et respecte le plancher du tag `🔞 Mature` (16 ans minimum).

Le prompt par défaut autorise les connaissances générales fiables pour les titres connus, même lorsque leurs métadonnées sont limitées. Les séries qui ne peuvent pas être identifiées avec confiance sont omises. Lors de la mise à jour, seul l’ancien prompt par défaut est remplacé ; les prompts personnalisés et les autres paramètres IAG sont conservés.

## Filtrer les séries par genre

Sur la page **Séries**, un filtre par genre est disponible. Les séries peuvent être filtrées par un ou plusieurs genres.

## Genres et synchronisation metadata

Les genres locaux sont la source de vérité : un rafraîchissement ne les écrase jamais. Lors de la synchronisation, un provider ne peut que les **initialiser** quand la série n'a encore aucun genre, et seul le provider principal est utilisé. Aucun verrou n'est nécessaire — le champ **genres** n'est pas verrouillable.

:::note[Détails techniques]
**API Genres** :

| Méthode | Endpoint | Description |
|---------|----------|-------------|
| `GET` | `/genres` | Liste tous les genres avec compteur de séries |
| `PATCH` | `/genres/{name}` | Renomme un genre sur toutes les séries |
| `DELETE` | `/genres/{name}` | Supprime un genre de toutes les séries |
| `POST` | `/genres/assign` | Assigne un genre à une liste de séries (bulk) |
| `GET` | `/genres/browse` | Séries filtrées (genres ET, exclusions, bibliothèques, sans genre, nom) paginées + facettes |
| `GET` | `/genres/untagged-series` | Séries sans aucun genre (max 500) |
| `POST` | `/genres/ai-suggest` | Propose des tags et un âge minimum pour 1 à 25 séries sans modifier les données |
| `PUT` | `/series/{series_id}/min-age` | Définit (ou efface) l'âge minimum conseillé d'une série (`{ "min_age": 12 }` ou `null`) |

`GET /genres/browse` accepte `genres`, `exclude` et `library_ids` répétables, `untagged=true`, `q`, `page` (1 000 000 max, 400 au-delà) et `limit` (100 par défaut, 500 max) ; il renvoie `{ items, total, page, limit, facets: { genres, untagged, total } }`, les facettes ne dépendant que de `library_ids`. `GET /genres` et `GET /genres/untagged-series` acceptent le paramètre `library_id` (UUID) pour filtrer à une bibliothèque donnée. `GET /genres/untagged-series`, `GET /series` et `GET /libraries/{library_id}/series` acceptent aussi `q` pour filtrer par nom de série (recherche partielle, insensible à la casse et aux accents).
:::

## Le tag `🔞 Mature` impose un âge minimum

`🔞 Mature` signale une œuvre à la violence, au sexe ou au nihilisme explicites. Une série qui porte ce tag ne peut pas annoncer un âge minimum inférieur à **16 ans** :

- assigner le tag (ou renommer un genre vers `🔞 Mature`) relève immédiatement l'âge à 16 ;
- retirer le tag libère le plancher, la valeur redevient libre ;
- 18 ans reste possible en édition manuelle, aucune valeur n'est abaissée sans le tag.

Le plancher s'applique aussi aux séries dont l'âge est vide : « mature, âge inconnu » est un contenu adulte, pas un contenu neutre. Le tag local prime sur l'audience d'un provider : BDTheque classe la plupart des mangas adultes en « Ados - Adultes » (12 ans), et un rafraîchissement ne peut pas redescendre la série sous 16.
