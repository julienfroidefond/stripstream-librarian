-- =============================================================================
-- Migration 0145: minimum age (audience) associated with a series
-- =============================================================================
--
-- A series can carry a recommended minimum age, in years (0 = all ages).
-- The value is editable from the backoffice / API and may be filled by the
-- metadata sync when a provider exposes an audience (see `metadata/sync.md`).
-- `archived_series` mirrors `series` so a restored series keeps its age.

ALTER TABLE series ADD COLUMN min_age INTEGER;
ALTER TABLE archived_series ADD COLUMN min_age INTEGER;

ALTER TABLE series
    ADD CONSTRAINT series_min_age_range
    CHECK (min_age IS NULL OR (min_age >= 0 AND min_age <= 100));
