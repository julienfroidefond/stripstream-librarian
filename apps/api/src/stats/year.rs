use std::collections::BTreeMap;

use axum::{
    extract::{Path, Query, State},
    Json,
};
use chrono::{DateTime, Datelike, NaiveDate, NaiveTime, Utc};
use sqlx::Row;
use uuid::Uuid;

use crate::{error::ApiError, state::AppState};

use super::types::*;

const TOP_SERIES_LIMIT: i64 = 8;
const TOP_GENRES_LIMIT: i64 = 5;
const TOP_AUTHORS_LIMIT: i64 = 5;
const MIN_YEAR: i32 = 1900;
const MAX_YEAR: i32 = 9999;
const MONTHS_IN_YEAR: usize = 12;

fn year_start(year: i32) -> Result<DateTime<Utc>, ApiError> {
    NaiveDate::from_ymd_opt(year, 1, 1)
        .map(|date| date.and_time(NaiveTime::MIN).and_utc())
        .ok_or_else(|| {
            ApiError::bad_request(format!("year must be between {MIN_YEAR} and {MAX_YEAR}"))
        })
}

fn year_end(year: i32) -> Result<DateTime<Utc>, ApiError> {
    NaiveDate::from_ymd_opt(year, 12, 31)
        .map(|date| date.and_time(NaiveTime::MIN).and_utc() + chrono::Duration::days(1))
        .ok_or_else(|| {
            ApiError::bad_request(format!("year must be between {MIN_YEAR} and {MAX_YEAR}"))
        })
}

/// Reading recap of one user for a UTC calendar year (admin).
///
/// The year defaults to the current UTC year. Every month is always returned
/// (zero-filled), and `available_years` drives the year picker in the UI.
#[utoipa::path(
    get,
    path = "/admin/reading-overview/{user_id}/year",
    tag = "stats",
    params(
        ("user_id" = String, Path, description = "User UUID"),
        ReadingOverviewYearQuery,
    ),
    responses(
        (status = 200, body = UserReadingYear),
        (status = 400, description = "Bad request"),
        (status = 401, description = "Unauthorized"),
    ),
    security(("Bearer" = []))
)]
pub async fn get_reading_overview_year(
    State(state): State<AppState>,
    Path(user_id): Path<Uuid>,
    Query(query): Query<ReadingOverviewYearQuery>,
) -> Result<Json<UserReadingYear>, ApiError> {
    let current_year = Utc::now().year();
    let year = query.year.unwrap_or(current_year);
    if !(MIN_YEAR..=MAX_YEAR).contains(&year) {
        return Err(ApiError::bad_request(format!(
            "year must be between {MIN_YEAR} and {MAX_YEAR}"
        )));
    }
    let start = year_start(year)?;
    let end = year_end(year)?;

    let totals = sqlx::query(
        r#"
        WITH reads AS (
            SELECT
                b.page_count,
                (brp.last_read_at AT TIME ZONE 'UTC')::date AS day,
                b.series_id
            FROM book_reading_progress brp
            JOIN books b ON b.id = brp.book_id
            WHERE brp.user_id = $1
              AND brp.status = 'read'
              AND brp.last_read_at >= $2
              AND brp.last_read_at < $3
        ),
        days AS (
            SELECT DISTINCT day FROM reads WHERE day IS NOT NULL
        ),
        islands AS (
            SELECT day, day - (ROW_NUMBER() OVER (ORDER BY day))::int AS grp
            FROM days
        ),
        streaks AS (
            SELECT COUNT(*) AS len FROM islands GROUP BY grp
        )
        SELECT
            (SELECT COUNT(*) FROM reads)::bigint AS books_read,
            (SELECT COALESCE(SUM(COALESCE(page_count, 0)), 0)::bigint FROM reads) AS pages_read,
            (SELECT COUNT(*) FROM days)::bigint AS active_days,
            (SELECT COALESCE(MAX(len), 0)::bigint FROM streaks) AS best_streak,
            (SELECT COUNT(DISTINCT series_id) FROM reads WHERE series_id IS NOT NULL)::bigint AS series_read
        "#,
    )
    .bind(user_id)
    .bind(start)
    .bind(end)
    .fetch_one(&state.pool)
    .await?;

    let monthly_rows = sqlx::query_as::<_, UserReadingYearMonth>(
        r#"
        SELECT
            EXTRACT(MONTH FROM brp.last_read_at AT TIME ZONE 'UTC')::int AS month,
            COUNT(*) AS books_read,
            COALESCE(SUM(COALESCE(b.page_count, 0)), 0)::bigint AS pages_read
        FROM book_reading_progress brp
        JOIN books b ON b.id = brp.book_id
        WHERE brp.user_id = $1
          AND brp.status = 'read'
          AND brp.last_read_at >= $2
          AND brp.last_read_at < $3
        GROUP BY 1
        ORDER BY 1
        "#,
    )
    .bind(user_id)
    .bind(start)
    .bind(end)
    .fetch_all(&state.pool)
    .await?;

    let by_month: BTreeMap<i32, UserReadingYearMonth> = monthly_rows
        .into_iter()
        .map(|row| (row.month, row))
        .collect();
    let monthly = (1..=MONTHS_IN_YEAR as i32)
        .map(|month| {
            by_month
                .get(&month)
                .cloned()
                .unwrap_or(UserReadingYearMonth {
                    month,
                    books_read: 0,
                    pages_read: 0,
                })
        })
        .collect();

    let top_series = sqlx::query_as::<_, UserReadingYearSeries>(
        r#"
        WITH year_reads AS (
            SELECT b.series_id, b.page_count
            FROM book_reading_progress brp
            JOIN books b ON b.id = brp.book_id
            WHERE brp.user_id = $1
              AND brp.status = 'read'
              AND b.series_id IS NOT NULL
              AND brp.last_read_at >= $2
              AND brp.last_read_at < $3
        ),
        ranked AS (
            SELECT
                yr.series_id,
                s.name AS series_name,
                COUNT(*) AS books_read,
                COALESCE(SUM(COALESCE(yr.page_count, 0)), 0)::bigint AS pages_read,
                sur.rating AS user_rating
            FROM year_reads yr
            JOIN series s ON s.id = yr.series_id
            LEFT JOIN series_user_ratings sur
                ON sur.series_id = yr.series_id AND sur.user_id = $1
            GROUP BY yr.series_id, s.name, sur.rating
        )
        SELECT
            r.series_id::text AS series_id,
            r.series_name,
            (
                SELECT bv.id::text
                FROM books bv
                WHERE bv.series_id = r.series_id
                ORDER BY
                    CASE WHEN bv.volume_type = 'regular' THEN 0 ELSE 1 END,
                    bv.volume NULLS LAST,
                    bv.title
                LIMIT 1
            ) AS cover_book_id,
            r.books_read,
            r.pages_read,
            r.user_rating
        FROM ranked r
        ORDER BY
            r.user_rating DESC NULLS LAST,
            r.books_read DESC,
            r.pages_read DESC,
            r.series_name ASC
        LIMIT $4
        "#,
    )
    .bind(user_id)
    .bind(start)
    .bind(end)
    .bind(TOP_SERIES_LIMIT)
    .fetch_all(&state.pool)
    .await?;

    let favorite_series = top_series
        .iter()
        .find(|series| series.user_rating.is_some())
        .map(|series| series.series_name.clone());

    let top_genres = sqlx::query_as::<_, UserReadingYearGenre>(
        r#"
        SELECT
            g.genre,
            COUNT(*) AS books_read,
            COUNT(DISTINCT b.series_id) AS series_count
        FROM book_reading_progress brp
        JOIN books b ON b.id = brp.book_id
        JOIN series s ON s.id = b.series_id
        CROSS JOIN LATERAL (
            SELECT DISTINCT btrim(entry) AS genre
            FROM unnest(s.genres) AS entry
            WHERE btrim(entry) <> ''
        ) g
        WHERE brp.user_id = $1
          AND brp.status = 'read'
          AND brp.last_read_at >= $2
          AND brp.last_read_at < $3
        GROUP BY g.genre
        ORDER BY books_read DESC, series_count DESC, g.genre ASC
        LIMIT $4
        "#,
    )
    .bind(user_id)
    .bind(start)
    .bind(end)
    .bind(TOP_GENRES_LIMIT)
    .fetch_all(&state.pool)
    .await?;

    let top_authors = sqlx::query_as::<_, UserReadingYearAuthor>(
        r#"
        SELECT
            a.author,
            COUNT(*) AS books_read,
            COUNT(DISTINCT b.series_id) AS series_count
        FROM book_reading_progress brp
        JOIN books b ON b.id = brp.book_id
        LEFT JOIN series s ON s.id = b.series_id
        CROSS JOIN LATERAL (
            SELECT DISTINCT btrim(source.author) AS author
            FROM unnest(
                CASE
                    WHEN s.id IS NOT NULL AND cardinality(s.authors) > 0 THEN s.authors
                    WHEN cardinality(b.authors) > 0 THEN b.authors
                    WHEN b.author IS NOT NULL AND btrim(b.author) <> '' THEN ARRAY[b.author]
                    ELSE ARRAY[]::text[]
                END
            ) AS source(author)
            WHERE btrim(source.author) <> ''
        ) a
        WHERE brp.user_id = $1
          AND brp.status = 'read'
          AND brp.last_read_at >= $2
          AND brp.last_read_at < $3
        GROUP BY a.author
        ORDER BY books_read DESC, series_count DESC, a.author ASC
        LIMIT $4
        "#,
    )
    .bind(user_id)
    .bind(start)
    .bind(end)
    .bind(TOP_AUTHORS_LIMIT)
    .fetch_all(&state.pool)
    .await?;

    let series_completed: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)
        FROM (
            SELECT
                s.id,
                MAX(brp.last_read_at) FILTER (
                    WHERE brp.status = 'read'
                      AND (
                          b.volume_type <> 'hs'
                          OR NOT EXISTS (
                              SELECT 1 FROM books bh
                              WHERE bh.series_id = s.id AND bh.volume_type <> 'hs'
                          )
                      )
                ) AS completed_at
            FROM series s
            JOIN books b ON b.series_id = s.id
            LEFT JOIN book_reading_progress brp
                ON brp.book_id = b.id AND brp.user_id = $1
            GROUP BY s.id
            HAVING COUNT(*) FILTER (WHERE brp.status = 'reading') = 0
               AND (
                   (
                       COUNT(*) FILTER (WHERE b.volume_type <> 'hs') > 0
                       AND COUNT(*) FILTER (WHERE b.volume_type <> 'hs' AND brp.status = 'read')
                           = COUNT(*) FILTER (WHERE b.volume_type <> 'hs')
                   )
                   OR (
                       COUNT(*) FILTER (WHERE b.volume_type <> 'hs') = 0
                       AND COUNT(*) FILTER (WHERE brp.status = 'read') = COUNT(*)
                   )
               )
        ) done
        WHERE done.completed_at >= $2
          AND done.completed_at < $3
        "#,
    )
    .bind(user_id)
    .bind(start)
    .bind(end)
    .fetch_one(&state.pool)
    .await?;

    let mut years: Vec<i32> = sqlx::query_scalar(
        r#"
        SELECT DISTINCT EXTRACT(YEAR FROM last_read_at AT TIME ZONE 'UTC')::int AS year
        FROM book_reading_progress
        WHERE user_id = $1
          AND status = 'read'
          AND last_read_at IS NOT NULL
        ORDER BY year DESC
        "#,
    )
    .bind(user_id)
    .fetch_all(&state.pool)
    .await?;
    for guaranteed in [current_year, year] {
        if !years.contains(&guaranteed) {
            years.push(guaranteed);
        }
    }
    years.sort_unstable_by(|a, b| b.cmp(a));
    years.dedup();

    Ok(Json(UserReadingYear {
        year,
        available_years: years,
        books_read: totals.get("books_read"),
        pages_read: totals.get("pages_read"),
        active_days: totals.get("active_days"),
        best_streak: totals.get("best_streak"),
        series_read: totals.get("series_read"),
        series_completed,
        favorite_series,
        monthly,
        top_series,
        top_genres,
        top_authors,
    }))
}
