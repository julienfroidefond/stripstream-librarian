---
title: Âges
description: Donner un âge minimum conseillé aux séries, à la main ou avec l'IA
---

La page **Données → Âges** sert à donner un **âge minimum conseillé** aux séries. Combiné à la [limite d'âge](/reference/users-tokens/#restriction-par-âge) d'un lecteur, il masque les séries trop âgées pour lui.

## Parcourir par âge

À gauche, **Sans âge** (vue par défaut), **Toutes les séries**, puis chaque âge avec son nombre de séries : **Tout public**, 6, 12, 16 et 18 ans et +. Les autres valeurs déjà utilisées dans votre collection y figurent aussi. À droite, les séries de la vue choisie, à filtrer par nom ou par bibliothèque.

## Donner un âge

- **Une série** : cliquez sur un âge de sa ligne. Un nouveau clic sur l'âge actuel le retire.
- **Plusieurs séries** : cochez-les, puis choisissez l'âge dans la barre en bas de l'écran.

La série reste en place jusqu'au prochain changement de vue, pour pouvoir corriger une erreur. Une série du genre **🔞 Mature** ne descend jamais sous 16 ans : l'âge choisi est relevé, et la page vous le signale ([détails](/series/genres/#le-tag--mature-impose-un-âge-minimum)).

## Suggestions de l'IA

**Suggérer par IA** évalue les 25 premières séries sans âge de la liste (relancez pour les suivantes), ou les séries cochées (25 au maximum). L'âge proposé apparaît en pointillés sur l'échelle, avec sa raison en quelques mots. Cliquez dessus pour l'accepter, choisissez un autre âge pour le corriger, ou **Ignorer**. **Accepter les N suggestions** les enregistre toutes. Rien n'est enregistré avant.

Une série que l'IA n'identifie pas avec confiance ne reçoit pas de proposition.

Cette page a son propre prompt, modifiable dans **Paramètres → IAG → Prompt des âges** : il juge le contenu (violence, sexe, langage, thèmes) en tenant compte des genres déjà choisis. La page [Genres](/series/genres/) continue de proposer un âge avec ses genres.

:::note[Détails techniques]
| Méthode | Endpoint | Description |
|---------|----------|-------------|
| `GET` | `/ages/browse` | Séries d'un âge exact (`min_age`), ou sans âge (`no_min_age=true`), avec le nombre de séries par âge |
| `POST` | `/ages/assign` | Même âge pour 1 à 500 séries : `{ "series_ids": [...], "min_age": 12 }` (`null` pour l'effacer) |
| `POST` | `/ages/ai-suggest` | Âge et raison pour 1 à 25 séries : `{ "series_ids": [...], "language": "fr" }`, sans rien enregistrer |

Ces endpoints demandent le scope `admin`. `GET /ages/browse` accepte aussi `library_id`, `q`, `page` et `limit` (100 par défaut, 500 max) ; `facets` ne dépend que de `library_id`. `POST /ages/assign` renvoie l'âge réellement enregistré pour chaque série. `PUT /series/{series_id}/min-age` reste disponible pour une seule série.
:::
