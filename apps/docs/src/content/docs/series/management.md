---
title: Gestion des séries
description: Organisation et métadonnées des séries
---

![Page détail d'une série — couverture, métadonnées, progression de lecture et grille de livres](/screenshots/series-detail.png)

## Comment les séries sont créées

Les séries sont créées automatiquement pendant le scan, à partir de la structure de dossiers. Chaque dossier contenant des livres devient une série. Les livres sans dossier parent sont regroupés sous le nom "unclassified".

## Structure de dossiers recommandée

Voici un exemple complet couvrant tous les cas reconnus par le scanner :

```
Ma Bibliothèque/                         ← racine de la bibliothèque
│
├── Dragon Ball/
│   ├── Dragon Ball T01.cbz              → série "Dragon Ball", tome 1,    régulier
│   ├── Dragon Ball T02.cbz              → série "Dragon Ball", tome 2,    régulier
│   ├── Dragon Ball HS1.cbz              → série "Dragon Ball", HS 1,      hors-série
│   ├── Dragon Ball INT.cbz              → série "Dragon Ball", intégrale,  intégrale
│   ├── Hors-Série/                      ← sous-dossier spécial → remonte au parent
│   │   └── Dragon Ball HS2.cbz          → série "Dragon Ball", HS 2,      hors-série
│   └── Intégrales/                      ← sous-dossier spécial → remonte au parent
│       └── Dragon Ball INT 2.cbz        → série "Dragon Ball",            intégrale
│
├── Naruto/
│   ├── Naruto T01.cbz                   → série "Naruto", tome 1,         régulier
│   └── Specials/                        ← sous-dossier spécial → remonte au parent
│       └── Naruto Special.cbz           → série "Naruto",                 hors-série
│
├── Shonen/                              ← dossier de catégorie (ignoré)
│   └── One Piece/                       ← parent immédiat = nom de série
│       ├── One Piece T01.cbz            → série "One Piece", tome 1,      régulier
│       └── One Piece T02.cbz            → série "One Piece", tome 2,      régulier
│
├── Oneshots/                            ← dossier oneshot à la racine
│   ├── Blacksad.cbz                     → série "Blacksad",  1 livre,     oneshot
│   └── Persepolis.cbz                   → série "Persepolis", 1 livre,    oneshot
│
└── livre-isole.cbz                      → pas de série (fichier à la racine)
```

**Règles de détermination de la série** :

1. La série = **répertoire parent immédiat** du fichier.
2. Si ce parent est un sous-dossier spécial (HS, Hors-Série, Specials, Bonus, Extras, Intégrales, INT…), le scanner remonte d'un cran.
3. Si le fichier est dans un dossier `Oneshots` **directement à la racine**, chaque fichier devient sa propre série.
4. Un fichier posé directement à la racine n'a pas de série.

:::note
Un dossier `Oneshots` imbriqué à 2 niveaux ou plus (`Shonen/Oneshots/…`) n'est **pas** traité comme dossier oneshot — les fichiers seront rattachés à la série `"Oneshots"`.
:::

---

## Métadonnées d'une série

Sur la page détail d'une série, vous pouvez consulter et modifier :

- **Description** de la série
- **Auteurs** (scénariste, dessinateur…)
- **Éditeurs**
- **Année de début**
- **Âge minimum conseillé** (en années, 0 = tout public). Combiné à la **limite d'âge** d'un lecteur, il masque les séries trop âgées pour lui (voir [Utilisateurs et tokens](/reference/users-tokens/#restriction-par-âge)). Une série taguée **🔞 Mature** ne descend jamais sous **16 ans** : une valeur plus basse, ou une valeur vide, est enregistrée à 16. Le tag local prime sur l'audience annoncée par un site tiers (« Ados - Adultes » chez BDTheque, par exemple). 18 ans reste un choix explicite.
- **Statut** (en cours, terminée, en pause…)
- **Nombre total de tomes** (utilisé pour calculer les volumes manquants)
- **Genres**
- **Couverture**

## Verrouillage de champs

Les champs alimentés par les providers peuvent être verrouillés individuellement pour empêcher une synchronisation de métadonnées d'écraser vos modifications manuelles : description, auteurs, éditeurs, année de début, âge minimum conseillé, nombre total de tomes et statut. La couverture (`cover_url`) est verrouillable via l'API, mais n'a pas encore de cadenas dans le formulaire. Activez le **verrou** via l'icône cadenas à côté du champ concerné.

Les **genres** ne sont pas verrouillables : les genres locaux ne sont jamais écrasés par un rafraîchissement, le provider ne fait que les initialiser quand la série n'en a encore aucun.

---

## Fusionner des séries

![Modal de fusion — recherche de la série à absorber avec aperçu du nombre de livres et du provider](/screenshots/series-merge.png)

Si le scanner a créé deux séries distinctes pour ce qui est en réalité la même série (variation de nom, faute d'orthographe…), vous pouvez les fusionner :

- Ouvrez la page de la série cible
- Utilisez l'option **Fusionner avec…** pour chercher la série source à absorber
- Tous les livres de la série source sont transférés vers la série cible
- La série source est supprimée après fusion

La fusion transfère également les métadonnées, liens AniList et volumes disponibles au téléchargement. Les métadonnées de la série cible sont prioritaires en cas de conflit.

---

## Filtrer les séries

Sur la page **Séries**, plusieurs filtres sont disponibles :

**Par type de volume** — pour n'afficher que les séries contenant des tomes réguliers, des one-shots, des hors-séries ou des intégrales.

**Wishlist / bibliothèque** — les séries **sans livres** constituent votre wishlist (séries ajoutées depuis la découverte, pas encore téléchargées). Le filtre vous permet de basculer entre wishlist, séries possédées, ou tout afficher.

**Par âge** — n'affiche que les séries dont l'**âge minimum conseillé** ne dépasse pas la valeur choisie (« Tout public », « Jusqu'à 6 ans », « Jusqu'à 12 ans », « Jusqu'à 16 ans », « Jusqu'à 18 ans »). Les séries sans âge renseigné ne sont **jamais** retournées par ce filtre : utilisez le filtre de métadonnées manquantes (`gap=no_min_age`) pour les lister.

:::note[Détails techniques]
`GET /series` et `GET /libraries/{library_id}/series` sont le même lecteur : mêmes filtres (`q`,
`reading_status`, `series_status`, `has_missing`, `metadata_provider`, `gap`, `author`, `has_books`,
`no_books`, `shelved`, `genre`, `volume_type`, `rated_only`, `max_age`) et mêmes tris (`title` par
défaut, `latest`, `release_date`, `community_score`). `max_age` est un entier `0..100` (inclus) :
la requête teste `series.min_age <= max_age`, une série sans âge ne correspond jamais. Une valeur
inconnue de tri ou de filtre, ou un `max_age` hors bornes, renvoie `400` avec la liste des valeurs
acceptées.
:::

---

## Nettoyage automatique

Les séries qui n'ont plus aucun livre après un scan sont automatiquement supprimées — sauf si elles ont un lien de métadonnées (approuvé ou non) ou des volumes disponibles au téléchargement (c'est-à-dire les séries de votre wishlist).

:::note[Détails techniques]
**Champs de métadonnées** : `description`, `publishers`, `start_year`, `min_age`, `status` (`ongoing`, `ended`, `completed`, `on_hold`, `hiatus`), `total_volumes`, `authors`, `genres`, `cover_url`.

**Verrouillage** : stocké dans la colonne JSONB `locked_fields` sous forme de booléens stricts (ex: `{"description": true}`). Les valeurs héritées de type chaîne ou nombre sont normalisées par migration, et les clés inconnues sont supprimées : seuls les champs du [catalogue des champs synchronisables](/metadata/sync/#champs-verrouillables) sont conservés.

**Déduplication** : `series_identity::find_or_create` (crate `core`) vérifie `name` et `original_name` pour éviter les doublons (matching `norm_text()`, casse et accents ignorés) ; la même règle vaut pour le scanner, la création de série, le rattachement de métadonnées et l'édition du champ série d'un livre.

**Fusion** : transfère livres, metadata links, downloads disponibles, liens AniList. Conserve les metadata links de la cible en cas de conflit (même provider). Supprime la série source après fusion.

**Filtre wishlist** : paramètre API `no_books=true` (séries sans livres) / `has_books=true` (séries avec livres). Paramètre type : `volume_type=oneshot|regular|hs|integral`.

**Nettoyage** : séries supprimées si sans livres ET sans metadata links ET sans downloads disponibles.
:::
