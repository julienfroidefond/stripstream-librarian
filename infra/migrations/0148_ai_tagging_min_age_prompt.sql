-- =============================================================================
-- Migration 0148: AI genre suggestions also propose a minimum age
-- =============================================================================
--
-- The stored prompt is authoritative: it overrides the built-in default. Only
-- replace it when it is still exactly one of the previous defaults (the one
-- written by migration 0112, and the later built-in default already in use),
-- so an administrator who customised the prompt keeps their version. The new
-- default asks the model for a `min_age` alongside the genre tags.

UPDATE app_settings
SET value = jsonb_set(
    value,
    '{prompt}',
    to_jsonb($prompt$Suggest up to {{max_tags}} relevant genres and a recommended minimum age for each comic or manga series. Usually return only 1 to 3 genres; do not fill the limit when fewer genres fit.

You MUST choose tags only from this existing genre list, preserving the exact spelling and casing: {{genres}}. Never create or paraphrase a genre.

Use the supplied metadata to disambiguate the series. For a recognizable, well-known title, you may use reliable general knowledge even when its metadata is sparse. Do not make uncertain associations: omit a series if you cannot identify it with confidence. Do not select a format, medium, age category, or generic label merely because the series is a comic (for example 'BD' or 'Books/Comics'). Select those labels only if they are genuinely relevant genres for the series.

Also propose min_age, the recommended minimum age in years from the intended audience and the explicitness of the work (violence, sex, mature themes). Use one of 0 (all ages), 6, 12, 16 or 18; a series you tag with the mature genre (🔞 Mature) must propose at least 16. Use null when you cannot determine it with confidence.

Return only JSON in the form {"suggestions":[{"series_id":"uuid","tags":["existing genre"],"min_age":12}]}.

Series: {{series}}$prompt$::text)
)
WHERE key = 'ai_tagging'
  AND value->>'prompt' IN (
    $prompt$Suggest up to {{max_tags}} relevant genres for each comic or manga series. Usually return only 1 to 3 genres; do not fill the limit when fewer genres fit.

You MUST choose tags only from this existing genre list, preserving the exact spelling and casing: {{genres}}. Never create or paraphrase a genre.

Use the supplied metadata to disambiguate the series. For a recognizable, well-known title, you may use reliable general knowledge even when its metadata is sparse. Do not make uncertain associations: omit a series if you cannot identify it with confidence. Do not select a format, medium, age category, or generic label merely because the series is a comic (for example BD or Books/Comics). Select those labels only if they are genuinely relevant genres for the series. Return only a JSON object with a suggestions array containing each series ID and its tags.

Series: {{series}}$prompt$,
    $prompt$Suggest up to {{max_tags}} relevant genres for each comic or manga series. Usually return only 1 to 3 genres; do not fill the limit when fewer genres fit.

You MUST choose tags only from this existing genre list, preserving the exact spelling and casing: {{genres}}. Never create or paraphrase a genre.

Use the supplied metadata to disambiguate the series. For a recognizable, well-known title, you may use reliable general knowledge even when its metadata is sparse. Do not make uncertain associations: omit a series if you cannot identify it with confidence. Do not select a format, medium, age category, or generic label merely because the series is a comic (for example 'BD' or 'Books/Comics'). Select those labels only if they are genuinely relevant genres for the series. Return only JSON in the form {"suggestions":[{"series_id":"uuid","tags":["existing genre"]}]}.

Series: {{series}}$prompt$
  );
