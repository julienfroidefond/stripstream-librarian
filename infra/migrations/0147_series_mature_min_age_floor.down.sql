-- =============================================================================
-- Migration 0147 (down): drop the mature age floor trigger
-- =============================================================================
--
-- The backfilled ages are deliberately not restored: reverting them would put
-- adult series back below the floor, and the ages themselves are still valid
-- recommendations.

DROP TRIGGER IF EXISTS series_mature_min_age_floor ON series;
DROP FUNCTION IF EXISTS series_mature_min_age_floor();
