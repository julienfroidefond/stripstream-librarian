---
title: Utilisateurs & Tokens
description: Gérer les utilisateurs et les tokens d'API
---

La gestion des utilisateurs et des tokens se fait dans **Paramètres → onglet Jetons**.

![Page utilisateurs et tokens API — liste des utilisateurs, création de token avec portée et utilisateur associé](/screenshots/users-tokens-page.png)

## Utilisateurs

Les utilisateurs servent à suivre la progression de lecture de façon indépendante. Chaque utilisateur a ses propres statuts de lecture (lu / en cours / non lu) sur chaque livre.

### Compte administrateur

Il existe toujours un compte admin défini lors de la configuration initiale. Ce compte n'est pas modifiable depuis l'interface et a toujours accès à toutes les fonctions.

### Créer un utilisateur lecteur

Dans **Paramètres → onglet Jetons** → section **Lecteurs**, entrez un nom d'utilisateur et validez. L'utilisateur est créé immédiatement.

Les utilisateurs lecteurs :
- Ont leur propre suivi de lecture (livres lus, en cours, non lus)
- Apparaissent dans les filtres de la page série et sur le dashboard
- Peuvent recevoir un ou plusieurs tokens API d'accès lecture
- Ne peuvent pas accéder aux fonctions d'administration

### Renommer un utilisateur

Cliquez directement sur le nom dans le tableau pour le modifier inline.

### Supprimer un utilisateur

Le bouton supprimer retire l'utilisateur et ses données de lecture. Cette action est irréversible.

### Restrictions par genre

Vous pouvez masquer certains genres pour un utilisateur spécifique. Les séries dont au moins un genre est bloqué n'apparaissent plus nulle part dans l'interface pour cet utilisateur (bibliothèque, recherche, recommandations, séries en cours, listes de lecture).

Cliquez sur **Gérer les restrictions** dans la colonne Actions d'un utilisateur :

![Modale de restriction de genres — liste des genres avec cases à cocher, les genres bloqués sont barrés en rouge](/screenshots/genre-restrictions-modal.png)

Cochez les genres à bloquer, puis **Enregistrer**. Par défaut, aucune restriction n'est active.

La restriction s'applique aussi en accès direct : les livres d'une série bloquée (détail, pages, miniature, téléchargement du fichier, progression de lecture) et les métadonnées de la série répondent `404` pour cet utilisateur, même avec un lien direct. Les tokens admin (sans impersonation) ne sont jamais restreints.

Renommer ou fusionner un genre depuis la page Genres reporte les restrictions sur le nouveau nom : un utilisateur qui bloquait l'ancien genre bloque le nouveau. Supprimer un genre conserve la restriction, qui s'appliquera à nouveau si le genre réapparaît.

### Restriction par âge

Chaque série peut porter un âge minimum recommandé (`Âge min`, de 0 = tout public à 100). Pour un utilisateur, vous pouvez définir un **âge maximum autorisé** : toutes les séries dont l'âge minimum recommandé est supérieur sont masquées, avec la même portée que les genres bloqués (bibliothèque, recherche, recommandations, séries en cours, listes de lecture, accès direct en `404`).

Cliquez sur **Limite d'âge** dans la colonne Actions d'un utilisateur, saisissez un âge entre 0 et 100, puis **Enregistrer**. Laissez le champ vide pour retirer la restriction (comportement par défaut).

Une série dont l'âge minimum n'est pas renseigné reste visible : seules les séries explicitement classées au-dessus de la limite sont masquées. Une série classée exactement à la limite reste visible.

---

## Tokens API

Les tokens permettent d'accéder à l'API sans passer par le backoffice. Ils sont utiles pour les applications tierces, l'automatisation, ou les lecteurs externes (ex. KOReader).

### Niveaux d'accès

| Scope | Accès |
|-------|-------|
| **read** | Lecture seule — bibliothèques, livres, séries, progression, pages |
| **admin** | Accès complet — toutes les opérations d'administration |

### Créer un token

Dans **Paramètres → onglet Jetons** → section **Tokens API** :
1. Donnez un nom descriptif (ex. `KOReader`, `Script backup`)
2. Choisissez le niveau d'accès (`read` ou `admin`)
3. Associez optionnellement un utilisateur lecteur — le token portera son contexte de lecture
4. Validez : **le token est affiché une seule fois**, copiez-le immédiatement

### Utiliser un token

```bash
curl -H "Authorization: Bearer stl_abc_votre_token_complet" \
  http://localhost:7080/series
```

L'API Rust est servie à la racine : pas de préfixe `/api` (voir [API](/reference/api/)).

### Révoquer vs supprimer

- **Révoquer** : invalide le token immédiatement mais le conserve dans l'historique
- **Supprimer** : retire définitivement un token révoqué

Un token actif ne peut être que révoqué, pas directement supprimé.

### Changer l'utilisateur associé

Le sélecteur dans la colonne **Utilisateur** du tableau permet de changer l'utilisateur associé à un token sans le révoquer.

---

## Multi-utilisateurs et lecture

Le modèle multi-utilisateurs est conçu pour les foyers ou groupes qui partagent une même instance mais veulent une progression de lecture séparée.

![Sélecteur d'utilisateur dans le backoffice — bascule entre Admin et les utilisateurs lecteurs](/screenshots/user-selector.png)

- Sur la page d'une série, un filtre par lecteur permet de voir les statuts de chaque utilisateur
- Sur le dashboard, les graphiques de lecture peuvent être filtrés par lecteur
- La synchronisation AniList et Komga est associée à un utilisateur spécifique

:::note[Détails techniques]
Le compte administrateur est défini par les variables d'environnement `ADMIN_USERNAME` et `ADMIN_PASSWORD`. Il a toujours le scope `admin`.

Format des tokens : `stl_{prefix}_{secret}`. Le `prefix` est visible dans la liste pour identifier le token sans exposer le secret. Le secret est stocké hashé en base (Argon2).
:::
