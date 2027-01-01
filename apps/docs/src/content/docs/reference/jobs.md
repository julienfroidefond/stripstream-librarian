---
title: Référence des tâches
description: Types de tâches disponibles et cycle de vie
---

## Lancer une tâche

![Page des tâches d'indexation — lanceur organisé par catégorie avec sélecteur de bibliothèque](/screenshots/jobs-launcher.png)

Depuis la page **Tâches**, sélectionnez une bibliothèque (ou Toutes) puis cliquez sur l'action souhaitée. Les tâches destructives sont signalées en rouge/orange et affichent un avertissement avant exécution.

## Types de tâches

### Indexation

| Libellé dans l'interface | Description |
|--------------------------|-------------|
| **Mise à jour** | Scan incrémental — ne revisite que les dossiers modifiés depuis le dernier scan |
| **Rescan complet** | Visite tous les dossiers sans cache — conserve toutes les données |
| **Reconstruction complète** ⚠️ | Supprime les livres et leurs fichiers de la bibliothèque puis rescanne — métadonnées de livres et progression de lecture perdues, séries et liens metadata conservés |

### Miniatures

| Libellé dans l'interface | Description |
|--------------------------|-------------|
| **Générer les miniatures** | Crée les miniatures manquantes uniquement |
| **Regénérer les miniatures** ⚠️ | Supprime et recrée toutes les miniatures |

### Métadonnées

| Libellé dans l'interface | Description |
|--------------------------|-------------|
| **Auto-match séries non liées** | Recherche et lie automatiquement les séries sans métadonnées approuvées |
| **Re-match métadonnées** | Re-matche avec le provider actuel ; les liens existants ne sont remplacés que si un nouveau match est trouvé |
| **Rafraîchir métadonnées** | Met à jour les séries liées (en cours de publication uniquement) |
| **Rafraîchir toutes les métadonnées** | Met à jour toutes les séries liées, y compris terminées |

### Téléchargements

| Libellé dans l'interface | Description |
|--------------------------|-------------|
| **Détection de téléchargements** | Cherche sur Prowlarr les releases pour les volumes manquants |
| **Recherche DDL** | Interroge les fournisseurs directs activés pour les volumes manquants (aucun téléchargement automatique) |

### Synchronisation lecture (AniList)

| Libellé dans l'interface | Description |
|--------------------------|-------------|
| **Pull AniList** | Importe la progression depuis AniList vers Stripstream |
| **Push AniList** | Envoie la progression locale vers AniList |

## Historique des tâches

![Historique des jobs — liste filtrée par type, statut et bibliothèque avec stats et actions](/screenshots/jobs-history.png)

L'historique liste toutes les tâches avec leur type, statut, statistiques (livres ajoutés/supprimés, liens créés…), durée et date. Filtres disponibles : type, statut, bibliothèque. Chaque tâche peut être consultée (rapport détaillé) ou relancée.

Les tâches terminées (réussies, partielles, échouées ou annulées) sont automatiquement purgées après **90 jours**, avec leurs événements et rapports associés. Les tâches en attente ou en cours ne sont jamais purgées.

## Cycle de vie

```
En attente → En cours → Terminée
                     → Partielle
                     → Échouée
                     → Annulée
```

Le statut **Partielle** signale une tâche qui a fait du travail utile mais dont une partie des unités a échoué
(indexeur Prowlarr en erreur, série non rafraîchie, source Telegram illisible…). Elle est terminale et n'est pas
un succès : le détail des erreurs reste visible dans le rapport et le résumé du job. Une tâche est **Échouée**
lorsque toutes les unités tentées ont échoué.

### Classement automatique : tentatives vs erreurs

Le statut final se déduit du nombre d'**unités tentées** et du nombre d'**erreurs**. Le nombre de résultats
trouvés n'entre jamais dans le calcul : ne rien trouver est un résultat normal.

| Tentatives | Erreurs | Statut |
|-----------|---------|--------|
| 0 | 0 | **Terminée** |
| 9 | 0 | **Terminée** |
| 9 | 1 | **Partielle** |
| 9 | 9 | **Échouée** |
| 81 | 0 | **Terminée** |
| 81 | 81 | **Échouée** |

Cas particuliers :

- **Recherche DDL** — une série interroge plusieurs fournisseurs : le statut compare les appels fournisseur
  tentés au nombre d'échecs. Le cas de production du 2026-11-02 (81 appels tentés, 81 erreurs, 0 fichier) est
  donc **Échouée**, tandis que 9 appels avec 1 erreur est **Partielle** même sans fichier trouvé.
- **Telegram incrémental** — seules les sources illisibles (résolution, authentification, lecture) comptent
  comme échecs. Une erreur d'écriture en base sur un message isolé, ou un channel vide, n'affecte pas le statut.
- **RSS Prowlarr** — une liste d'indexeurs inaccessible (réponse non-2xx ou JSON invalide) est un échec global,
  jamais un succès « vide ». Les indexeurs désactivés dans Prowlarr ne sont ni interrogés ni comptés
  comme des échecs, donc ils ne font pas basculer un polling en **Partielle**.

## Suivi de progression

- Progression en temps réel (percentage, fichier en cours, compteurs)
- Rapport final avec statistiques détaillées
- Journal des erreurs non fatales (le job continue malgré elles)
- Annulation possible pour les tâches en attente ou en cours

:::note[Détails techniques]
**Types internes** :

Indexation : `rebuild` (mise à jour), `rescan` (rescan complet), `full_rebuild` (reconstruction).

Miniatures : `thumbnail_rebuild` (manquantes), `thumbnail_regenerate` (toutes), `cbr_to_cbz` (conversion).

Métadonnées : `metadata_batch`, `metadata_batch_rematch`, `metadata_refresh`, `metadata_refresh_all`.

Téléchargements : `download_detection`, `prowlarr_rss`, `ddl_search`, `telegram_sync`, `telegram_sync_incremental`.

AniList : `reading_status_match`, `reading_status_push`, `rating_pull`.

**Statuts intermédiaires** : `extracting_pages`, `generating_thumbnails`.

**Champs de timing** : `started_at`, `finished_at`, `phase2_started_at`.

**Catalogue des types** : `GET /index/job-types` renvoie, pour chaque type, son propriétaire
(`api`, `indexer` ou `legacy`), sa catégorie, s'il peut être relancé et si une bibliothèque est
requise. L'interface s'appuie sur ce catalogue pour afficher le bouton **Relancer** et pour valider
la bibliothèque avant de recréer la tâche.

Les tâches `metadata_*`, `reading_status_match`, `reading_status_push` et `download_detection`
exigent la bibliothèque de la tâche d'origine. `prowlarr_rss` peut être relancé sans bibliothèque
(toutes bibliothèques). `rating_pull` est relançable. Les tâches `telegram_*`, `cbr_to_cbz` et le
type historique `torrent_import` ne sont pas relançables depuis l'historique.

**Nettoyage** : chaque service ne nettoie que les types qu'il possède. L'indexer traite ses tâches
actives et ses tâches en attente de plus de 30 minutes ; l'API marque ses tâches actives comme
échouées à son redémarrage. Une tâche appartenant à l'autre service n'est jamais modifiée.
:::
