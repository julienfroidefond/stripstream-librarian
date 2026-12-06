---
title: Lacunes de métadonnées
description: Repérer et corriger les métadonnées manquantes sur vos séries et vos livres
---

La page **Données → Métadonnées** liste tout ce qui manque dans votre bibliothèque : séries sans description, livres sans résumé, tomes sans ISBN, etc. Elle sert de tableau de bord pour savoir *où* concentrer vos efforts d'enrichissement, plutôt que de parcourir les séries une par une.

## Deux onglets

La page est divisée en deux onglets :

| Onglet | Portée | Champs surveillés |
|--------|--------|-------------------|
| **Séries** | Une ligne par série | Description, genres, auteurs, éditeurs, année de début, couverture, âge minimum, note communautaire |
| **Livres** | Une ligne par livre | Résumé, ISBN, couverture, auteur, date de publication, langue, numéro de volume |

Chaque onglet affiche un tableau avec une sélection de colonnes par défaut (nom, fournisseur de métadonnées, statut, année, genres, tomes, manquants, note pour les séries ; titre, série, tome, auteurs, langue, pages, format, résumé, ISBN pour les livres).

## Choisir les colonnes

Le bouton **Colonnes**, à droite du compteur de résultats, ouvre une modale listant **tous les champs disponibles** pour l'onglet courant. Cochez ou décochez les colonnes voulues, puis **Appliquer** : le tableau est relu immédiatement.

- Chaque onglet garde sa propre sélection, mémorisée dans un cookie du navigateur (`metadata_columns_series` / `metadata_columns_books`) : elle est conservée d'une visite à l'autre et d'un appareil à l'autre tant que le cookie existe.
- La colonne d'identité (**Nom** pour les séries, **Titre** pour les livres) ne peut pas être masquée.
- **Par défaut** rétablit la sélection d'origine ; **Tout afficher** coche toutes les colonnes.
- Colonnes optionnelles des séries : bibliothèque, âge minimum, tomes lus. Des livres : bibliothèque, type de tome, taille du fichier, date de publication, statut de lecture, date de mise à jour.

La modale est utilisable sur mobile : la liste passe en une colonne et défile dans le panneau. Avec de nombreuses colonnes, le tableau défile horizontalement.

## Filtrer par lacune

Au-dessus du tableau, une rangée de **puces** permet de filtrer sur une lacune précise. Chaque puce affiche le nombre d'éléments concernés :

- **Toutes** — aucun filtre, la liste complète
- **Sans description**, **Sans genre**, **Sans auteur**, **Sans éditeur**, **Sans année**, **Sans couverture**, **Sans âge minimum**, **Sans note communautaire** (onglet Séries)
- **Sans résumé**, **Sans ISBN**, **Sans couverture**, **Sans auteur**, **Sans date de publication**, **Sans langue**, **Sans numéro de volume** (onglet Livres)

Cliquer sur une puce filtre le tableau ; recliquer sur **Toutes** retire le filtre.

## Recherche et bibliothèque

Le formulaire de recherche permet de :

- **Rechercher** un titre, une série ou un auteur (recherche plein texte)
- **Restreindre à une bibliothèque** via le sélecteur

Les deux filtres se combinent avec la puce de lacune sélectionnée.

## Corriger une lacune

Chaque ligne du tableau renvoie vers la série ou le livre concerné. Depuis la page de détail, vous pouvez :

- **Lancer une recherche de métadonnées** et approuver un match (voir [Providers de métadonnées](/metadata/providers))
- **Éditer manuellement** les champs et les verrouiller (voir [Métadonnées des livres](/books/metadata))
- **Lancer un auto-match** pour lier automatiquement les séries non liées (voir [Auto-match & Refresh](/metadata/batch-refresh))

:::note[Détails techniques]
**Endpoint** : `GET /metadata/gaps/summary` (scope `read`), avec un paramètre optionnel `library_id`. Il renvoie 17 compteurs agrégés (9 pour les séries, 8 pour les livres).

**Filtres de liste** : les endpoints `GET /series`, `GET /libraries/{library_id}/series` et `GET /books` acceptent un paramètre `gap=` :

| Endpoint | Valeurs de `gap` |
|----------|------------------|
| `GET /series`, `GET /libraries/{library_id}/series` | `no_description`, `no_genre`, `no_authors`, `no_publishers`, `no_year`, `no_cover`, `no_min_age`, `no_community_score` |
| `GET /books` | `no_summary`, `no_isbn`, `no_cover`, `no_author`, `no_publish_date`, `no_language`, `no_volume` |

Le catalogue des séries valide la valeur : une valeur inconnue renvoie `400` avec la liste des
valeurs acceptées, au lieu d'ignorer le filtre. `GET /books` ignore encore une valeur inconnue. Les
compteurs du résumé utilisent **exactement les mêmes prédicats SQL** que les filtres de liste, donc
les puces et les tableaux filtrés ne peuvent jamais diverger.

**Définition des lacunes** :

- *Sans couverture* (série) : `cover_url` nul ou vide ; (livre) : `analysis_status = 'cover_pending'` (nombre de pages connu, miniature encore à générer). Les livres `discovered` et `failed` n'ont pas encore de miniature mais ne sont pas comptés comme une lacune de métadonnées.
- *Sans auteur* (livre) : ni `authors` (tableau non vide) ni `author` (chaîne non vide)
- *Sans numéro de volume* : `volume` nul
- *Sans âge minimum* (série) : `min_age` nul
- *Sans note communautaire* (série) : aucun lien fournisseur approuvé ne porte de note exploitable (`provider_rating` nul ou ≤ 0)
:::
