mod breakdown;
mod cache;
mod get_stats;
mod overview;
mod period;
mod reading;
mod types;
mod year;

pub use breakdown::get_stats_breakdown;
pub use cache::StatsCache;
pub use get_stats::get_stats;
pub use overview::get_stats_overview;
pub use reading::{
    get_reading_overview, get_reading_overview_history, get_reading_overview_series_books,
};
pub use types::*;
pub use year::get_reading_overview_year;

// Re-export the `utoipa` path glue generated next to the handlers so the
// OpenAPI document can reference them through `crate::stats::…`.
pub use get_stats::__path_get_stats;
pub use reading::{
    __path_get_reading_overview, __path_get_reading_overview_history,
    __path_get_reading_overview_series_books,
};
pub use year::__path_get_reading_overview_year;

#[cfg(test)]
#[path = "tests/stats.rs"]
mod tests;
