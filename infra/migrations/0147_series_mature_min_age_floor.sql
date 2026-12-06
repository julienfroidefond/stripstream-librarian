-- =============================================================================
-- Migration 0147: a mature series never advertises an age below the floor
-- =============================================================================
--
-- `🔞 Mature` marks explicit violence, sex or nihilism. Scraped providers
-- publish lower audiences: BDTheque labels Chainsaw Man "Ados - Adultes", which
-- the metadata sync parses as 12, so a reader capped at 12 sees it. The tag is
-- ours, the age is theirs, and the tag wins.
--
-- The floor is `stripstream_core::min_age::MATURE_MIN_AGE` (16). It is applied
-- on every write by the trigger below, so no path (metadata sync, genre
-- assignment, rename/merge, API edition, metadata clear) can reintroduce a
-- lower age; the API also clamps the value it writes so its response and sync
-- report stay truthful. Series without an age are raised too: "mature, age
-- unknown" is adult content, not a neutral one. 18 stays an explicit choice.
--
-- The backfill touches the series classified before the trigger existed.

UPDATE series
SET min_age = 16
WHERE '🔞 Mature' = ANY(genres)
  AND (min_age IS NULL OR min_age < 16);

CREATE OR REPLACE FUNCTION series_mature_min_age_floor() RETURNS trigger AS $$
BEGIN
    IF '🔞 Mature' = ANY(NEW.genres)
        AND (NEW.min_age IS NULL OR NEW.min_age < 16)
    THEN
        NEW.min_age := 16;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER series_mature_min_age_floor
BEFORE INSERT OR UPDATE OF genres, min_age ON series
FOR EACH ROW EXECUTE FUNCTION series_mature_min_age_floor();
