-- =============================================================================
-- Migration 0145 (down): drop the series minimum age
-- =============================================================================

ALTER TABLE series DROP CONSTRAINT IF EXISTS series_min_age_range;
ALTER TABLE series DROP COLUMN IF EXISTS min_age;
ALTER TABLE archived_series DROP COLUMN IF EXISTS min_age;
