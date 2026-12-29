---
title: Sources de découverte
description: Parcourir et découvrir de nouvelles séries
---

La page **Découverte** vous permet de parcourir des listes de séries populaires ou récentes depuis plusieurs sources, même sans les avoir dans votre bibliothèque.

## Onglets disponibles

| Onglet | Ce qu'il propose |
|--------|-----------------|
| **Nouveautés BD** | BD récentes triées par popularité (mois / année / tous les temps) |
| **Nouveautés Manga** | Mangas récents triés par popularité |
| **Meilleures BD** | BD les mieux notées |
| **Meilleurs Manga** | Mangas les mieux notés |
| **BDPhile — Mieux notés** | Albums les mieux notés sur BDPhile |
| **BDPhile — Populaires** | Albums populaires du moment sur BDPhile |
| **BDPhile — Buzz** | Albums en tendance sur BDPhile |
| **BDTheque — Immanquables** | Séries incontournables sur BDTheque |
| **BDTheque — Immanquables BD** | Incontournables BD sur BDTheque |
| **BDTheque — Immanquables Mangas** | Incontournables mangas sur BDTheque |
| **BDTheque — Immanquables Comics** | Incontournables comics sur BDTheque |
| **AniList** | Mangas en tendance sur AniList |
| **Prowlarr** | Releases récentes disponibles sur vos indexeurs |
| **Recommandations** | Séries de votre bibliothèque à découvrir selon vos lectures |

Les cartes affichent la note moyenne du provider lorsqu'elle est disponible, sur l'échelle de celui-ci : `/10` pour SensCritique, `/5` pour BDPhile et BDTheque, `/100` pour AniList.

## Ajouter à la bibliothèque

Sur chaque carte de découverte, un bouton **"+"** permet d'ajouter la série à votre bibliothèque en un clic. Voir [Ajouter à la bibliothèque](/discovery/add-to-library/) pour le détail.

Les séries que vous possédez déjà sont signalées comme telles.

## Masquer des suggestions

Vous pouvez masquer les séries qui ne vous intéressent pas pour qu'elles n'apparaissent plus dans les résultats. Un panel dédié vous permet de retrouver et réafficher les séries masquées.

## Recommandations personnalisées

L'onglet **Recommandations** propose des séries de votre bibliothèque que vous n'avez pas encore commencées, en fonction de vos dernières lectures. Voir [Séries liées & Recommandations](/series/related/) pour le détail.

:::note[Détails techniques]
**Sources** :
- Nouveautés / Meilleures : SensCritique `productsByRelease` (popularité ou note)
- BDPhile — Mieux notés / Populaires / Buzz : pages de classement BDPhile (`/guide/albums-les-mieux-notes/`, `/guide/albums-populaires-du-moment/`, `/buzz/`)
- BDTheque — Immanquables : pages `/immanquables` (général, BD, mangas, comics)
- AniList : trending manga
- Prowlarr : releases individuelles (titre, catégorie, indexer, seeders)

**Durées de cache** :
| Type de liste | Durée |
|---------------|-------|
| Nouveautés / Meilleures SensCritique | 24 heures |
| BDPhile / BDTheque (pages scrapées) | 24 heures |
| AniList | 10 ans (invalidation manuelle via bouton refresh) |
| Prowlarr | 7 jours |

**Filtrage** : les séries déjà possédées sont filtrées côté serveur. Les suggestions masquées sont filtrées par `(provider, external_id)` et persistent entre les sessions.

L'onglet Prowlarr affiche chaque release individuellement. Le filtre catégorie déclenche une requête Prowlarr ciblée avec `?indexer=X`.
:::
