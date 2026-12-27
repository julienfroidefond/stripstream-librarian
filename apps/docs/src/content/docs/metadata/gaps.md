---
title: Lacunes de métadonnées
description: Repérer et corriger les métadonnées manquantes sur vos séries et vos livres
---

La page **Données → Métadonnées** liste les fiches incomplètes et permet de les compléter sur place, sans ouvrir chaque série ou chaque livre.

## Séries et livres

Deux onglets, **Séries** et **Livres**, avec pour chacun le nombre de fiches à compléter. À gauche, la liste des vues :

- **À compléter** (vue par défaut) : tout ce à quoi il manque au moins un champ que vous pouvez remplir vous-même ;
- **un champ précis**, avec le nombre de fiches concernées. Les champs que vous pouvez remplir viennent en premier, du plus souvent manquant au moins souvent ;
- **Toutes les séries** ou **Tous les livres**, sans filtre.

| Onglet | Compte dans « À compléter » | Vue à part |
|--------|-----------------------------|------------|
| **Séries** | Description, genres, auteurs, éditeur, année, âge minimum | Couverture, note du public |
| **Livres** | Résumé, ISBN, auteurs, date de publication, langue, numéro de tome | Couverture |

La couverture et la note du public ne se saisissent pas à la main : elles viennent d'un fournisseur (ou de l'analyse du fichier, pour la couverture d'un livre). Elles gardent leur vue, mais ne rendent pas une fiche « à compléter ».

La **recherche** (titre, série ou auteur) et le choix de la **bibliothèque** se combinent avec la vue choisie.

## Compléter une fiche

Chaque ligne indique la bibliothèque, le fournisseur lié et les champs manquants. Deux façons de la compléter :

- **À la main** : cliquez sur la ligne. Seuls les champs vides s'affichent. **Enregistrer** les ajoute sans toucher aux autres champs, ni aux [verrous](/books/metadata). Une fiche complétée quitte la liste.
- **Par un fournisseur** (séries) : **Rechercher** ouvre la recherche de métadonnées pour une série sans fournisseur ; **Actualiser** relit le fournisseur déjà lié. Voir [Providers de métadonnées](/metadata/providers).

**Ouvrir la fiche** mène à la page de détail pour le reste. Pour lier beaucoup de séries d'un coup, utilisez l'[auto-match](/metadata/batch-refresh).

## Vue tableau

**Vue tableau** affiche les mêmes résultats en colonnes, pour comparer les fiches. Le bouton **Colonnes** ouvre la liste de **tous les champs disponibles** de l'onglet :

- Chaque onglet garde sa propre sélection, mémorisée dans un cookie du navigateur (`metadata_columns_series` / `metadata_columns_books`).
- La colonne d'identité (**Nom** pour les séries, **Titre** pour les livres) ne peut pas être masquée.
- **Par défaut** rétablit la sélection d'origine ; **Tout afficher** coche toutes les colonnes.

:::note[Détails techniques]
**Endpoint** : `GET /metadata/gaps/summary` (scope `read`), avec un paramètre optionnel `library_id`. Il renvoie 19 compteurs agrégés (10 pour les séries, 9 pour les livres), dont `series_incomplete` et `books_incomplete`.

**Détail par série** : `GET /metadata/gaps/series?ids=<uuid>,<uuid>` (scope `admin`, 200 identifiants max) renvoie pour chaque série `gaps` (les valeurs de `gap` qui la concernent) et le lien fournisseur approuvé à actualiser (`link_id`, `link_provider` ; le principal d'abord).

**Filtres de liste** : les endpoints `GET /series`, `GET /libraries/{library_id}/series` et `GET /books` acceptent un paramètre `gap=` :

| Endpoint | Valeurs de `gap` |
|----------|------------------|
| `GET /series`, `GET /libraries/{library_id}/series` | `no_description`, `no_genre`, `no_authors`, `no_publishers`, `no_year`, `no_cover`, `no_min_age`, `no_community_score`, `incomplete` |
| `GET /books` | `no_summary`, `no_isbn`, `no_cover`, `no_author`, `no_publish_date`, `no_language`, `no_volume`, `incomplete` |

Le catalogue des séries valide la valeur : une valeur inconnue renvoie `400` avec la liste des
valeurs acceptées, au lieu d'ignorer le filtre. `GET /books` ignore encore une valeur inconnue. Les
compteurs du résumé utilisent **exactement les mêmes prédicats SQL** que les filtres de liste, donc
les compteurs et les listes filtrées ne peuvent jamais diverger.

**Définition des lacunes** :

- *À compléter* (`incomplete`) : au moins un champ manquant, hors couverture et note du public (série) ou hors couverture (livre)
- *Sans couverture* (série) : `cover_url` nul ou vide ; (livre) : `analysis_status = 'cover_pending'` (nombre de pages connu, miniature encore à générer). Les livres `discovered` et `failed` n'ont pas encore de miniature mais ne sont pas comptés comme une lacune de métadonnées.
- *Sans auteur* (livre) : ni `authors` (tableau non vide) ni `author` (chaîne non vide)
- *Sans numéro de volume* : `volume` nul
- *Sans âge minimum* (série) : `min_age` nul
- *Sans note du public* (série) : aucun lien fournisseur approuvé ne porte de note exploitable (`provider_rating` nul ou ≤ 0)
:::
