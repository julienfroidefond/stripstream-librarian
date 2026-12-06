-- =============================================================================
-- Migration 0146: per-reader age restriction
-- =============================================================================
--
-- A reader can cap the minimum age (`series.min_age`) they are shown. A series
-- whose recommended minimum age is above the limit is hidden from that reader's
-- tokens, exactly like a blocked genre. `NULL` means "no age restriction".
-- Series without `min_age` stay visible: only an explicit classification above
-- the limit hides a series.

ALTER TABLE users ADD COLUMN age_limit INTEGER;

ALTER TABLE users
    ADD CONSTRAINT users_age_limit_range
    CHECK (age_limit IS NULL OR (age_limit >= 0 AND age_limit <= 100));
