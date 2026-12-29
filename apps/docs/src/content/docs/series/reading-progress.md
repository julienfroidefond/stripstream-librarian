---
title: Progression de lecture
description: Suivre et mettre à jour la progression de lecture par livre et par série
---

La progression de lecture est suivie par livre, par utilisateur. Chaque livre peut avoir l'un des trois états suivants :

| État | Description |
|------|-------------|
| **Non lu** | État par défaut |
| **En cours** | Vous avez commencé ce livre — la page courante est mémorisée |
| **Lu** | Vous avez terminé ce livre |

---

## Marquer des livres depuis le backoffice

### Sur la page d'une série

La liste des livres affiche le statut de chaque tome. Pour modifier le statut d'un livre, utilisez le **menu contextuel** (icône ⋯) à côté du livre — les options disponibles dépendent du statut actuel.

### Marquer toute la série comme lue

Sur la page d'une série, le bouton **Marquer tout comme lu** passe tous les livres de la série en "lu" en une seule action.

---

## Statut global d'une série

Le statut d'une série est calculé automatiquement depuis les statuts de ses livres :

- **Lu** — tous les tomes sont lus
- **Non lu** — aucun tome n'est lu ou en cours
- **En cours** — au moins un tome est lu ou en cours, mais pas tous

Les **hors-séries** (`volume_type = 'hs'`) sont ignorés : une série dont tous les tomes réguliers sont lus est considérée comme **lue**, même si des hors-séries restent non lus. Les one-shots et les intégrales comptent comme des tomes. Une série composée uniquement de hors-séries retombe sur le total de ses livres, pour conserver un compteur et rester visible.

Ce statut est affiché sur les cartes de séries, dans les filtres et dans les graphiques du dashboard.

Les compteurs `book_count` et `books_read_count` exposés par les endpoints de liste et de détail des séries suivent la même règle : les hors-séries sont exclus, avec repli sur tous les livres pour une série 100 % hors-séries.

---

## Progression et remplacement de fichiers

La progression de lecture d'un livre est conservée même lorsque le fichier change sur le disque :

- **Nouveau téléchargement d'un tome** — la progression est reprise sur le fichier remplaçant (voir [Téléchargements](/downloads/overview/)).
- **Conversion de format** (ex. CBR → CBZ) — la progression suit la conversion.
- **Renommage de la série** — la progression est rattachée au livre par **numéro de tome**, même si le nom de la série a changé.

---

## Multi-utilisateurs

Si plusieurs utilisateurs sont configurés, un sélecteur de lecteur est disponible sur la page d'une série et sur le dashboard. Chaque utilisateur a sa propre progression — les modifications pour un utilisateur n'affectent pas les autres.

## Mettre une série de côté

Une série en cours de lecture peut être **mise de côté** depuis le lecteur. Elle disparaît alors du carrousel « Reprendre la lecture » et de la rangée « Séries en cours » de l'accueil, sans perdre la progression de lecture : aucun statut de livre n'est modifié.

La reprise est **manuelle** (bouton « Reprendre la série »). Ouvrir un tome d'une série mise de côté ne la reprend pas automatiquement : il faut utiliser « Reprendre la série ». Dans la page « Mes séries en cours » du lecteur, les séries de côté restent visibles et sont marquées « En pause » ; le filtre « En pause » permet de les retrouver et le bouton « Reprendre la série » les reprend.

Cet état est propre à chaque lecteur : mettre une série de côté ne la masque que pour l'utilisateur qui a fait l'action.

Dans le backoffice, l'action est également disponible dans le menu **Plus d'actions** d'une série (cartes) et **Plus** (fiche série) lorsqu'un lecteur est sélectionné. Le libellé devient « Reprendre la série » si la série est déjà de côté.

:::note[Détails techniques]
L'état est stocké dans la table `series_user_shelves` (`user_id`, `series_id`, `created_at`). Les endpoints `GET`, `PUT` et `DELETE /series/{series_id}/shelf` permettent de lire, mettre de côté et reprendre une série. Les réponses des endpoints `/series` (liste, favoris, détails) exposent un champ `shelved_at` : `null` si la série n'est pas mise de côté pour l'utilisateur courant, sinon la date de mise de côté. Les listes `/series` et `/libraries/{library_id}/series` acceptent aussi un paramètre `shelved` (`true` pour ne garder que les séries de côté, `false` pour les autres).
:::

## Nouveautés dans les séries commencées

L'accueil du lecteur affiche une rangée **Nouveautés dans vos séries** : pour chaque série où vous
avez terminé au moins un tome, un seul livre est proposé, le **prochain tome à lire** (le plus
petit tome non lu). Les séries sont triées par ordre de création de ce tome, du plus récent au plus
ancien. Les tomes en cours restent dans « Reprendre la lecture », et un tome déjà lu n'est jamais
proposé. Les séries mises de côté et les genres masqués pour le lecteur sont exclus.

Cette rangée est additive : elle ne modifie ni le carrousel de reprise de lecture ni l'ordre des
séries en cours.

:::note[Détails techniques]
`GET /books/new-in-series` (scope `read`) porte cette lecture. Sa limite est de 20 par défaut,
50 au maximum. Sans utilisateur authentifié, la réponse est une liste vide. La série est éligible
dès qu'un de ses livres a le statut `read` pour l'utilisateur courant ; un seul livre `unread` par
série est renvoyé (le plus petit tome, en ignorant les numéros spéciaux tant qu'un tome régulier
reste à lire).
:::

## Vue admin de progression

La page **Progression** (menu principal) affiche une vue transversale par utilisateur :

- **choix du lecteur** en haut de page, avec son nombre de livres lus et en cours
- **Mon année** : un bouton qui ouvre une présentation plein écran animée de l'année choisie (année en cours par défaut, sélecteur pour les années précédentes). Les diapositives — introduites et quittées par un effet de projection — défilent au clavier (flèches, Échap pour fermer) ou avec les boutons Précédent / Suivant : chiffres clés (livres lus, pages, jours actifs, meilleure série de jours consécutifs, séries terminées), graphique des douze mois, affiches des séries les plus appréciées (notées en premier, avec la note et un badge « Coup de cœur » pour la mieux notée), genres et auteurs les plus lus, puis un écran de conclusion. Chaque diapositive s'ouvre sur une phrase personnelle adressée au lecteur et nourrie de ses chiffres (livres, pages, mois phare, coup de cœur, goûts)
- **En ce moment** : les dernières lectures en cours, avec le tome, la page et la date de lecture
- **séries** commencées ou terminées, filtrables par **En cours**, **À jour** ou **Toutes**, avec une recherche par nom (sans tenir compte des accents) et un tri par **Récents** (ordre par défaut) ou par **Note** (décroissante, séries non notées en dernier). Les hors-séries non lus n'empêchent pas une série d'être « À jour »
- **un segment par tome** : lu, en cours (rempli selon la page atteinte) ou non lu. Au-delà de 30 tomes, une barre unique les remplace
- vue dépliable par série : en cliquant une série, les tomes s'affichent avec couverture et état de lecture. Au-delà de 16 tomes, seuls ceux autour du tome en cours apparaissent, avec un bouton pour tous les afficher
- onglet **Historique** : les 30 derniers tomes lus, regroupés par période puis par série

Le récapitulatif **Mon année** est alimenté par l'API admin `GET /admin/reading-overview/{user_id}/year?year=AAAA` (année calendaire UTC, année en cours par défaut ; réponse `404` pour un lecteur inconnu, `400` hors 1900–9999). Les livres comptés sont ceux au statut `read` dont la dernière lecture tombe dans l'année ; une série est considérée terminée dans l'année quand tous ses tomes requis sont lus et que le dernier l'a été cette année-là.

Le menu **Plus d'options** (icône ⋯) permet :

- de basculer entre **liste** et **grille de couvertures** (le choix est mémorisé dans le navigateur)
- d'**exporter en Markdown** : télécharge un digest `stripstream-<utilisateur>.md` pensé pour un agent IA, avec les séries notées triées par note (les goûts du lecteur), les livres en cours, les séries en cours et les lectures récentes

Ces données sont rendues côté serveur : le contenu est présent dès le premier affichage, et un squelette de chargement accompagne la navigation vers la page.

Cette vue est en lecture seule : elle sert à inspecter rapidement la progression de tous les utilisateurs depuis l'administration.

En mode admin, la page d'une série affiche également, en lecture seule, la progression de chaque lecteur (`lus / total`, avec les tomes en cours) ainsi que ses notes éventuelles. Les statuts de lecture propres à un utilisateur (badges « non lu / en cours / lu », filtres de statut) sont masqués tant qu'aucun lecteur n'est sélectionné.

---

## Compte admin et progression de lecture

Le compte administrateur **ne peut pas enregistrer de progression de lecture** directement. C'est un choix de conception : l'admin n'a pas d'identité de lecteur propre.

Pour suivre votre lecture depuis le backoffice, sélectionnez un utilisateur dans le **sélecteur de lecteur** (en haut à droite de l'interface). Les boutons *Marquer comme lu* n'apparaissent que lorsqu'un utilisateur est sélectionné.

### Depuis l'API

Les tokens de scope **admin** ne peuvent pas non plus enregistrer la progression. Pour qu'une application externe (KOReader, Panels…) puisse suivre la lecture :

1. Créez un utilisateur lecteur dans **Paramètres → onglet Jetons**
2. Créez un token **read** associé à cet utilisateur
3. Utilisez ce token dans votre application — la progression sera enregistrée pour cet utilisateur

---

## Synchronisation avec des applications externes

Votre progression peut être synchronisée avec d'autres services :

- **AniList** : synchronisation bidirectionnelle (envoi et réception)
- **Komga** : import uniquement (Komga → Stripstream)

Ces synchronisations se configurent dans **Paramètres → onglet Statut de lecture**.

Voir [AniList](/integrations/anilist/) et [Komga](/integrations/komga/) pour le détail.

:::note[Détails techniques]
Les états de lecture sont stockés par triplet `(book_id, user_id, status)` avec `last_read_at` mis à jour à chaque changement. La page courante est mémorisée pour l'état `reading`.

Les réponses des endpoints `/series` (liste, favoris, série en cours, détails) exposent aussi un `last_read_at` par série : la date de la dernière activité de lecture (`read` ou `reading`) de l'utilisateur courant sur l'un des tomes. Un tome repassé en `unread` n'est pas pris en compte. `last_read_at` vaut `null` sans utilisateur authentifié ou si aucun tome n'a été lu.

Quand une application externe (ex. KOReader, Panels) ouvre un livre via l'API, elle peut mettre à jour le statut et la page courante en temps réel.
:::
