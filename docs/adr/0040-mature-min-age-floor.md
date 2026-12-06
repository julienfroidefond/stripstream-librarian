# Un plancher d'âge pour les séries matures

`series.min_age` (migration 0145) est une valeur libre, remplie par la synchronisation de
métadonnées quand un provider expose une audience. Or ces audiences décrivent un lectorat
commercial, pas notre contenu : BDTheque classe la plupart des mangas adultes en
« Ados - Adultes », que `parse_min_age_label` lit comme 12 ans. Les genres locaux, eux, portent
un jugement sur l'œuvre : `🔞 Mature` signale une violence, un sexe ou un nihilisme explicites.
Les deux sources se contredisaient, et la plus basse gagnait : Chainsaw Man, `🔞 Mature` côté
taxonomie, était daté 12 ans côté provider, donc visible pour un lecteur limité à 12. Le constat
en production : 60 séries `🔞 Mature` sous 16 ans, 58 à 12 (« Ados - Adultes ») et 2 à 0
(« Tous publics »), toutes issues de BDTheque.

Une correction au cas par cas ne tient pas : le rafraîchissement suivant réécrit la valeur du
provider. La règle doit vivre dans le code.

## Décision

`stripstream_core::min_age` porte le plancher : `MATURE_GENRE` (`🔞 Mature`) et
`MATURE_MIN_AGE` (16), `floor(genres)` et `enforce(genres, min_age)`. `enforce` relève une valeur
trop basse et remplit une valeur vide : « mature, âge inconnu » est un contenu adulte, pas un
contenu neutre. Un genre sans plancher laisse la valeur intacte, `NULL` compris. 18 ans reste un
choix explicite : le plancher ne fait que monter.

L'invariant est appliqué deux fois, volontairement :

- `enforce` est appelé par les écrivains Rust (`PATCH /series/{id}`, `field_policy::apply_series`)
  pour qu'ils écrivent — et rapportent — la valeur réellement stockée. Dans le sync, le plancher
  se calcule sur les genres locaux de la série, ceux que la ligne conserve (`SeedTextArray`), ou
  sur le genre initial du provider quand la série n'en a aucun ;
- la migration 0147 ajoute le trigger `series_mature_min_age_floor` (`BEFORE INSERT OR UPDATE OF
  genres, min_age`), qui couvre les écrivains qui ne passent pas par ce module : assignation de
  genre, renommage/fusion de genre, purge des liens de métadonnées. Le trigger et le module
  partagent la même constante de plancher.

La même migration backfille les séries classées avant le trigger. Un verrou (`locked_fields`)
protège une valeur contre le provider ; il ne protège pas contre le plancher, qui n'est pas une
métadonnée externe.

## Conséquences

- Retirer `🔞 Mature` libère le plancher : la valeur redevient libre, y compris plus basse.
- Un lien de métadonnées supprimé remet `min_age` à `NULL` (politique de clear), puis le plancher
  le remet à 16 tant que la série garde le tag.
- Quand le provider propose une valeur déjà sous le plancher, `apply_series` écrit le plancher :
  le rapport de synchronisation ne mentionne donc aucun changement d'âge, puisque la ligne
  respectait déjà l'invariant.
- Le `down` de la migration ne restaure pas les âges backfillés : ils restent des
  recommandations valides, et les rétablir remettrait du contenu adulte sous le plancher.
- La règle est couverte par les tests unitaires du module, les tests sqlx de `PATCH`, de
  l'assignation/renommage de genre, du sync et des écritures SQL directes.
