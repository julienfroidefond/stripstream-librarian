-- =============================================================================
-- Migration 0146 (down): drop the per-reader age restriction
-- =============================================================================

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_age_limit_range;
ALTER TABLE users DROP COLUMN IF EXISTS age_limit;
