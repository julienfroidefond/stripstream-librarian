---
title: Gestion des genres
description: Taguer les séries, renommer ou supprimer un genre
---

Les genres sont des tags libres attachés aux séries. Ils peuvent être issus des providers de métadonnées ou définis manuellement.

## Page Genres

![Page Genres : liste des genres à gauche, séries sans genre et suggestions de l'IAG à droite](/screenshots/genres-management.png)

À gauche, **Sans genre** (vue par défaut), **Toutes les séries**, puis chaque genre avec son nombre de séries, du plus utilisé au moins utilisé. **Trouver un genre** réduit la liste. À droite, les séries de la vue choisie, à filtrer par nom (sans distinction de casse ni d'accents) ou par bibliothèque. La liste est paginée : **Charger plus** affiche la suite.

## Taguer des séries

- **Une série** : **+ Genre** sur sa ligne ajoute un genre existant ou en crée un ; la croix d'un genre le retire de cette série seulement. Une série taguée reste en place jusqu'au prochain changement de vue, pour pouvoir lui donner plusieurs genres.
- **Plusieurs séries** : cochez-les, puis ajoutez un genre depuis la barre en bas de l'écran.
- **Un genre entier** : choisissez-le à gauche, puis **Renommer** (sur toutes les séries ; vers un nom existant, les deux genres fusionnent) ou **Supprimer** (le genre est retiré de toutes les séries).

Chaque action est indépendante : traiter un genre ne bloque pas les autres. Les genres se modifient aussi depuis la page de détail d'une série.

### Propositions par IAG

Dans **Paramètres → IAG**, configurez l'endpoint OpenAI-compatible, la clé API, le modèle et le prompt (OpenRouter est préconfiguré). Le bouton **Charger les modèles** liste les modèles compatibles Chat Completions du provider, sans empêcher la saisie manuelle d'un identifiant. Sur la page Genres, **Suggérer par IA** analyse les 25 premières séries sans genre (relancez pour les suivantes) ou les séries cochées (25 au maximum). L'IAG choisit uniquement parmi les genres déjà existants ; aucun nouveau genre ne peut être créé par cette fonctionnalité. Il propose aussi un **âge minimum conseillé** par série (échelle 0, 6, 12, 16, 18 ; 0 = tout public) ; pour ne traiter que les âges, avec un prompt dédié, utilisez la page [Âges](/series/ages/). Les suggestions apparaissent en pointillés sur la ligne de chaque série : rien n'est appliqué avant validation. Acceptez-les une par une, ou toutes celles affichées avec **Accepter les N suggestions** ; **Ignorer** écarte celles d'une série. Si une partie d'un lot échoue, seuls les tags et âges acceptés disparaissent : les suggestions rejetées restent affichées pour être réessayées et une seule erreur est signalée. Appliquer un âge suggéré passe par `PUT /series/{series_id}/min-age` et respecte le plancher du tag `🔞 Mature` (16 ans minimum).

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
| `POST` | `/genres/unassign` | Retire un genre d'une liste de séries (`{ "genre": "Drame", "series_ids": [...] }`), sans toucher aux autres |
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
