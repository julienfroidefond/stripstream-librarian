use axum::{
    extract::{Extension, Query, State},
    Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::Row;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::{auth::AuthUser, error::ApiError, state::AppState};

#[derive(Deserialize, ToSchema)]
pub struct SearchQuery {
    #[schema(value_type = String, example = "batman")]
    pub q: String,
    #[schema(value_type = Option<String>)]
    pub library_id: Option<String>,
    /// Book kind filter: `ebook`, `comic` or `bd`.
    #[schema(value_type = Option<String>, example = "comic")]
    pub r#type: Option<String>,
    /// Alias of `type`.
    #[schema(value_type = Option<String>, example = "comic")]
    pub kind: Option<String>,
    #[schema(value_type = Option<usize>, example = 20)]
    pub limit: Option<usize>,
}

#[derive(Serialize, ToSchema)]
pub struct SeriesHit {
    #[schema(value_type = String)]
    pub series_id: Uuid,
    #[schema(value_type = String)]
    pub library_id: Uuid,
    pub name: String,
    pub book_count: i64,
    pub books_read_count: i64,
    #[schema(value_type = String)]
    pub first_book_id: Uuid,
    #[schema(value_type = Option<String>)]
    pub first_book_updated_at: Option<DateTime<Utc>>,
}

#[derive(Serialize, ToSchema)]
pub struct SearchResponse {
    pub hits: serde_json::Value,
    pub series_hits: Vec<SeriesHit>,
    pub estimated_total_hits: Option<u64>,
    pub processing_time_ms: Option<u64>,
}

/// Book search SQL, shared with the search tests so they cannot diverge.
///
/// Matching is done through `norm_text()` (`lower` + `unaccent`, defined in
/// migration `0115`) so a query without accents finds titles/series/authors that
/// have them — and vice-versa. Both sides are normalized (`norm_text(col) LIKE
/// norm_text($1)`), which is the pattern documented by migration `0116` and lets
/// the GIN trigram indexes on the normalized expressions back the lookup.
///
/// A top-level `OR` whose author branch uses `unnest(...)` cannot be
/// index-accelerated as a whole, so PostgreSQL falls back to a sequential scan
/// even though the title/author trigram indexes exist. The `candidate_ids` CTE
/// splits that `OR` into independent, index-backed branches (title trigram,
/// series name trigram, and the trigram indexes on the concatenated authors
/// text) and unions the matching ids. The outer query then re-applies the exact
/// per-element author predicate on the — now small — candidate set, so the
/// semantics are unchanged.
///
/// Ordering is by relevance: exact normalized title, then title substring, then
/// series/author-only matches; within a group, trigram similarity against the
/// normalized query ranks the closest titles first.
pub(crate) const BOOKS_SEARCH_SQL: &str = r#"
        WITH candidate_ids AS (
            SELECT b.id
            FROM books b
            WHERE norm_text(b.title) LIKE norm_text($1)
            UNION
            SELECT b.id
            FROM books b
            WHERE norm_text(authors_search_text(b.authors, b.author)) LIKE norm_text($1)
            UNION
            SELECT b.id
            FROM books b
            JOIN series s ON s.id = b.series_id
            WHERE norm_text(s.name) LIKE norm_text($1)
            UNION
            SELECT b.id
            FROM books b
            JOIN series s ON s.id = b.series_id
            WHERE norm_text(authors_search_text(s.authors, NULL::text)) LIKE norm_text($1)
        )
        SELECT b.id, b.library_id, b.kind, b.title,
            COALESCE(NULLIF(b.authors, '{}'), CASE WHEN b.author IS NOT NULL AND b.author != '' THEN ARRAY[b.author] ELSE ARRAY[]::text[] END) as authors,
            s.name AS series, b.volume, b.volume_type, b.language
        FROM candidate_ids m
        JOIN books b ON b.id = m.id
        LEFT JOIN series s ON s.id = b.series_id
        WHERE (
            norm_text(b.title) LIKE norm_text($1)
            OR norm_text(s.name) LIKE norm_text($1)
            OR EXISTS (SELECT 1 FROM unnest(
                COALESCE(NULLIF(b.authors, '{}'), CASE WHEN b.author IS NOT NULL AND b.author != '' THEN ARRAY[b.author] ELSE ARRAY[]::text[] END)
                || COALESCE(s.authors, ARRAY[]::text[])
            ) AS a WHERE norm_text(a) LIKE norm_text($1))
        )
        AND ($2::uuid IS NULL OR b.library_id = $2)
        AND ($3::text IS NULL OR b.kind = $3)
        -- Keep in sync with `users::restrictions::visible_series_cond` (const SQL).
        AND (($5::uuid IS NULL OR (
            NOT EXISTS (
                SELECT 1 FROM user_genre_restrictions ugr
                WHERE ugr.user_id = $5 AND ugr.genre = ANY(s.genres)
            )
            AND (s.min_age IS NULL OR s.min_age <= COALESCE(
                (SELECT age_user.age_limit FROM users age_user WHERE age_user.id = $5), 100
            ))
        )))
        ORDER BY
            CASE
                WHEN norm_text(b.title) = btrim(norm_text($1), '%') THEN 0
                WHEN norm_text(b.title) LIKE norm_text($1) THEN 1
                ELSE 2
            END,
            similarity(norm_text(b.title), btrim(norm_text($1), '%')) DESC,
            b.title ASC
        LIMIT $4
    "#;

/// Series search SQL, shared with the search tests so they cannot diverge.
///
/// Matching uses `norm_text()` on both sides (see `BOOKS_SEARCH_SQL` above), so
/// accent- and case-insensitive lookups hit `idx_series_norm_name_trgm`.
pub(crate) const SERIES_SEARCH_SQL: &str = r#"
        WITH matched_series AS (
            SELECT s.id AS series_id, s.library_id, s.name
            FROM series s
            WHERE norm_text(s.name) LIKE norm_text($1)
              AND ($2::uuid IS NULL OR s.library_id = $2)
              -- Keep in sync with `users::restrictions::visible_series_cond` (const SQL).
              AND (($5::uuid IS NULL OR (
                  NOT EXISTS (
                      SELECT 1 FROM user_genre_restrictions ugr
                      WHERE ugr.user_id = $5 AND ugr.genre = ANY(s.genres)
                  )
                  AND (s.min_age IS NULL OR s.min_age <= COALESCE(
                      (SELECT age_user.age_limit FROM users age_user WHERE age_user.id = $5), 100
                  ))
              )))
            ORDER BY s.name ASC
            LIMIT $4
        ),
        sorted_books AS (
            SELECT
                b.library_id,
                ms.series_id,
                ms.name,
                b.id,
                b.volume_type,
                b.updated_at,
                ROW_NUMBER() OVER (
                    PARTITION BY b.library_id, ms.series_id
                    ORDER BY
                        CASE WHEN b.volume_type = 'regular' THEN 0 ELSE 1 END,
                        REGEXP_REPLACE(LOWER(b.title), '[0-9]+', '', 'g'),
                        COALESCE((REGEXP_MATCH(LOWER(b.title), '\d+'))[1]::int, 0),
                        b.title ASC
                ) as rn
            FROM books b
            JOIN matched_series ms ON ms.series_id = b.series_id
        ),
        series_counts AS (
            SELECT
                sb.library_id,
                sb.series_id,
                sb.name,
                CASE WHEN COUNT(*) FILTER (WHERE sb.volume_type <> 'hs') > 0
                     THEN COUNT(*) FILTER (WHERE sb.volume_type <> 'hs')
                     ELSE COUNT(*)
                END as book_count,
                CASE WHEN COUNT(*) FILTER (WHERE sb.volume_type <> 'hs') > 0
                     THEN COUNT(*) FILTER (
                         WHERE sb.volume_type <> 'hs' AND EXISTS (
                             SELECT 1 FROM book_reading_progress brp
                             WHERE brp.book_id = sb.id AND brp.user_id = $5 AND brp.status = 'read'
                         )
                     )
                     ELSE COUNT(*) FILTER (WHERE EXISTS (
                         SELECT 1 FROM book_reading_progress brp
                         WHERE brp.book_id = sb.id AND brp.user_id = $5 AND brp.status = 'read'
                     ))
                END as books_read_count
            FROM sorted_books sb
            GROUP BY sb.library_id, sb.series_id, sb.name
        )
        SELECT sc.series_id, sc.library_id, sc.name, sc.book_count, sc.books_read_count, sb.id as first_book_id, sb.updated_at as first_book_updated_at
        FROM series_counts sc
        JOIN sorted_books sb ON sb.series_id = sc.series_id AND sb.rn = 1
        ORDER BY sc.name ASC
    "#;

/// Search books across all libraries
#[utoipa::path(
    get,
    path = "/search",
    tag = "search",
    params(
        ("q" = String, Query, description = "Search query (books and series; case- and accent-insensitive, trigram-backed)"),
        ("library_id" = Option<String>, Query, description = "Filter by library ID"),
        ("type" = Option<String>, Query, description = "Filter by book kind: ebook, comic or bd"),
        ("kind" = Option<String>, Query, description = "Filter by book kind (alias for type): ebook, comic or bd"),
        ("limit" = Option<usize>, Query, description = "Max results per type (max 100)"),
    ),
    responses(
        (status = 200, body = SearchResponse),
        (status = 401, description = "Unauthorized"),
    ),
    security(("Bearer" = []))
)]
pub async fn search_books(
    State(state): State<AppState>,
    user: Option<Extension<AuthUser>>,
    Query(query): Query<SearchQuery>,
) -> Result<Json<SearchResponse>, ApiError> {
    let user_id: Option<Uuid> = user.map(|u| u.0.user_id);
    if query.q.trim().is_empty() {
        return Err(ApiError::bad_request("q is required"));
    }

    let limit_val = query.limit.unwrap_or(20).clamp(1, 100) as i64;
    let q_pattern = format!("%{}%", query.q);
    let library_id_uuid: Option<Uuid> = query.library_id.as_deref().and_then(|s| s.parse().ok());
    let kind_filter: Option<&str> = query.r#type.as_deref().or(query.kind.as_deref());

    let start = std::time::Instant::now();

    let (books_rows, series_rows) = tokio::join!(
        sqlx::query(BOOKS_SEARCH_SQL)
            .bind(&q_pattern)
            .bind(library_id_uuid)
            .bind(kind_filter)
            .bind(limit_val)
            .bind(user_id)
            .fetch_all(&state.pool),
        sqlx::query(SERIES_SEARCH_SQL)
            .bind(&q_pattern)
            .bind(library_id_uuid)
            .bind(kind_filter) // unused in series query but keeps bind positions consistent
            .bind(limit_val)
            .bind(user_id)
            .fetch_all(&state.pool)
    );

    let elapsed_ms = start.elapsed().as_millis() as u64;

    // Build book hits as JSON array (same shape as before)
    let books_rows =
        books_rows.map_err(|e| ApiError::internal(format!("book search failed: {e}")))?;
    let hits: Vec<serde_json::Value> = books_rows
        .iter()
        .map(|row| {
            serde_json::json!({
                "id": row.get::<Uuid, _>("id").to_string(),
                "library_id": row.get::<Uuid, _>("library_id").to_string(),
                "kind": row.get::<String, _>("kind"),
                "title": row.get::<String, _>("title"),
                "authors": row.get::<Vec<String>, _>("authors"),
                "series": row.get::<Option<String>, _>("series"),
                "volume": row.get::<Option<i32>, _>("volume"),
                "volume_type": row.get::<String, _>("volume_type"),
                "language": row.get::<Option<String>, _>("language"),
            })
        })
        .collect();

    let estimated_total_hits = hits.len() as u64;

    // Series hits
    let series_hits: Vec<SeriesHit> = series_rows
        .unwrap_or_default()
        .iter()
        .map(|row| SeriesHit {
            series_id: row.get("series_id"),
            library_id: row.get("library_id"),
            name: row.get("name"),
            book_count: row.get("book_count"),
            books_read_count: row.get("books_read_count"),
            first_book_id: row.get("first_book_id"),
            first_book_updated_at: row.get("first_book_updated_at"),
        })
        .collect();

    Ok(Json(SearchResponse {
        hits: serde_json::Value::Array(hits),
        series_hits,
        estimated_total_hits: Some(estimated_total_hits),
        processing_time_ms: Some(elapsed_ms),
    }))
}

#[cfg(test)]
#[path = "tests/search.rs"]
mod tests;
