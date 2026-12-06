//! Minimum age implied by the genre taxonomy.
//!
//! `🔞 Mature` marks explicit violence, sex or nihilism. A series carrying it
//! must never advertise a lower recommended age than [`MATURE_MIN_AGE`],
//! whatever a third-party provider claims: BDTheque labels most adult manga
//! "Ados - Adultes", which the metadata sync parses as 12, so a reader capped at
//! 12 would otherwise see Chainsaw Man, Dead Tube or Goblin Slayer.
//!
//! A series without an age is raised too: "mature, age unknown" is adult
//! content, not a neutral one. Every other genre leaves the value untouched.
//!
//! The rule is enforced twice on purpose. This module clamps the values the API
//! computes, so the caller writes (and reports) the value it actually stored;
//! migration 0147 enforces the same floor on every write at the storage layer
//! (metadata sync, genre assignment, rename/merge) and backfills the rows
//! classified before it existed.

/// Genre marking explicit violence, sex or nihilism.
pub const MATURE_GENRE: &str = "🔞 Mature";

/// Lowest recommended age of a series tagged [`MATURE_GENRE`].
pub const MATURE_MIN_AGE: i32 = 16;

/// Lowest `min_age` a series may carry given its genres.
///
/// Genres are compared verbatim (emoji and accents are part of the name), the
/// same way the trigger compares them with `= ANY(genres)`.
pub fn floor(genres: &[String]) -> Option<i32> {
    genres
        .iter()
        .any(|genre| genre == MATURE_GENRE)
        .then_some(MATURE_MIN_AGE)
}

/// Raise `min_age` to the floor implied by `genres`.
///
/// `None` (unknown age) becomes the floor for a mature series; a genre without
/// a floor keeps the value as-is, `None` included.
pub fn enforce(genres: &[String], min_age: Option<i32>) -> Option<i32> {
    match floor(genres) {
        Some(floor) => Some(min_age.unwrap_or(floor).max(floor)),
        None => min_age,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn genres(values: &[&str]) -> Vec<String> {
        values.iter().map(|value| value.to_string()).collect()
    }

    #[test]
    fn floor_is_set_by_the_mature_genre_only() {
        assert_eq!(floor(&genres(&["⚔️ Action", MATURE_GENRE])), Some(16));
        assert_eq!(floor(&genres(&["⚔️ Action", "💀 Horreur"])), None);
        assert_eq!(floor(&[]), None);
        // The emoji and the leading space are part of the tag: "Mature" alone
        // is a provider genre, not our taxonomy, and carries no floor.
        assert_eq!(floor(&genres(&["Mature"])), None);
    }

    #[test]
    fn enforce_raises_an_age_below_the_floor() {
        let mature = genres(&[MATURE_GENRE]);
        assert_eq!(enforce(&mature, Some(12)), Some(16));
        assert_eq!(enforce(&mature, Some(0)), Some(16));
    }

    #[test]
    fn enforce_fills_an_unknown_age_for_a_mature_series() {
        assert_eq!(enforce(&genres(&[MATURE_GENRE]), None), Some(16));
    }

    #[test]
    fn enforce_keeps_an_age_above_the_floor() {
        let mature = genres(&[MATURE_GENRE]);
        assert_eq!(enforce(&mature, Some(16)), Some(16));
        assert_eq!(enforce(&mature, Some(18)), Some(18));
    }

    #[test]
    fn enforce_keeps_everything_else_untouched() {
        let neutral = genres(&["⭐ Jeunesse", "😄 Comédie"]);
        assert_eq!(enforce(&neutral, None), None);
        assert_eq!(enforce(&neutral, Some(0)), Some(0));
        assert_eq!(enforce(&neutral, Some(12)), Some(12));
    }
}
