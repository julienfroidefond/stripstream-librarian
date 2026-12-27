//! Browsing and setting the recommended minimum age of series.
//!
//! Powers the backoffice "Données → Âges" page: one list per age, what is left
//! to rate, and one bulk write. AI suggestions live in `ages::ai`.

use axum::{
    extract::{Query, State},
    Json,
};
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Row};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::{
    error::ApiError,
    genres::browse::{page_items, page_sql, DEFAULT_LIMIT, MAX_LIMIT, MAX_PAGE},
    series::SeriesItem,
    state::AppState,
};

pub mod ai;

/// Upper bound of `series_ids` on `POST /ages/assign`.
const MAX_ASSIGN_IDS: usize = 500;

#[derive(Debug, Default, Deserialize)]
pub struct AgeBrowseQuery {
    /// Exact minimum age (0 = all ages)
    pub min_age: Option<i32>,
    /// Only series without a minimum age
    #[serde(default)]
    pub no_min_age: bool,
    pub library_id: Option<Uuid>,
    /// Case- and accent-insensitive partial match on the series name
    pub q: Option<String>,
    pub page: Option<i64>,
    pub limit: Option<i64>,
}

#[derive(Serialize, ToSchema)]
pub struct AgeFacet {
    pub min_age: i32,
    pub series_count: i64,
}

/// Counts of the library scope, independent of the age and name filters.
#[derive(Serialize, ToSchema)]
pub struct AgeFacets {
    /// Ages in use, youngest first.
    pub ages: Vec<AgeFacet>,
    /// Series without a minimum age.
    pub no_min_age: i64,
    pub total: i64,
}

#[derive(Serialize, ToSchema)]
pub struct AgeBrowsePage {
    pub items: Vec<SeriesItem>,
    /// Series matching every filter (all pages).
    pub total: i64,
    pub page: i64,
    pub limit: i64,
    pub facets: AgeFacets,
}

/// Browse series by minimum age, with the count of each age
#[utoipa::path(
    get,
    path = "/ages/browse",
    tag = "ages",
    params(
        ("min_age" = Option<i32>, Query, description = "Exact minimum age (0 = all ages)"),
        ("no_min_age" = Option<bool>, Query, description = "Only series without a minimum age"),
        ("library_id" = Option<String>, Query, description = "Library scope for the items and the facets"),
        ("q" = Option<String>, Query, description = "Filter by series name (case- and accent-insensitive, partial match)"),
        ("page" = Option<i64>, Query, description = "Page number (1-indexed, default 1)"),
        ("limit" = Option<i64>, Query, description = "Items per page (max 500, default 100)"),
    ),
    responses(
        (status = 200, body = AgeBrowsePage),
        (status = 400, description = "Invalid query"),
        (status = 401, description = "Unauthorized"),
        (status = 403, description = "Forbidden - Admin scope required"),
    ),
    security(("Bearer" = []))
)]
pub async fn browse_ages(
    State(state): State<AppState>,
    Query(query): Query<AgeBrowseQuery>,
) -> Result<Json<AgeBrowsePage>, ApiError> {
    let page = query.page.unwrap_or(1).clamp(1, MAX_PAGE);
    let limit = query.limit.unwrap_or(DEFAULT_LIMIT).clamp(1, MAX_LIMIT);
    let ((items, total), facets) = tokio::try_join!(
        load_page(&state.pool, &query, page, limit),
        load_facets(&state.pool, query.library_id)
    )?;
    Ok(Json(AgeBrowsePage {
        items,
        total,
        page,
        limit,
        facets,
    }))
}

async fn load_page(
    pool: &PgPool,
    query: &AgeBrowseQuery,
    page: i64,
    limit: i64,
) -> Result<(Vec<SeriesItem>, i64), ApiError> {
    let sql = page_sql(
        r#"
        WHERE ($1::uuid IS NULL OR s.library_id = $1)
          AND ($2::int IS NULL OR s.min_age = $2)
          AND (NOT $3::bool OR s.min_age IS NULL)
          AND ($4::text IS NULL OR norm_text(s.name) LIKE norm_text($4))
        "#,
        "$5",
        "$6",
    );
    let q_pattern = query
        .q
        .as_deref()
        .map(str::trim)
        .filter(|q| !q.is_empty())
        .map(|q| format!("%{q}%"));
    let rows = sqlx::query(sqlx::AssertSqlSafe(sql.as_str()))
        .bind(query.library_id)
        .bind(query.min_age)
        .bind(query.no_min_age)
        .bind(q_pattern)
        .bind(limit)
        .bind((page - 1) * limit)
        .fetch_all(pool)
        .await?;
    Ok(page_items(&rows))
}

async fn load_facets(pool: &PgPool, library_id: Option<Uuid>) -> Result<AgeFacets, ApiError> {
    let rows = sqlx::query(
        "SELECT min_age, COUNT(*)::bigint AS series_count FROM series \
         WHERE ($1::uuid IS NULL OR library_id = $1) \
         GROUP BY min_age ORDER BY min_age",
    )
    .bind(library_id)
    .fetch_all(pool)
    .await?;

    let mut facets = AgeFacets {
        ages: Vec::new(),
        no_min_age: 0,
        total: 0,
    };
    for row in rows {
        let series_count: i64 = row.get("series_count");
        facets.total += series_count;
        match row.get("min_age") {
            Some(min_age) => facets.ages.push(AgeFacet {
                min_age,
                series_count,
            }),
            None => facets.no_min_age = series_count,
        }
    }
    Ok(facets)
}

#[derive(Deserialize, ToSchema)]
pub struct AssignAgeRequest {
    #[schema(value_type = Vec<String>)]
    pub series_ids: Vec<Uuid>,
    /// Recommended minimum age in years (0 = all ages), null to clear.
    pub min_age: Option<i32>,
}

#[derive(Serialize, ToSchema)]
pub struct AssignedAge {
    #[schema(value_type = String)]
    pub series_id: Uuid,
    /// Age actually stored (raised to the mature floor when applicable).
    pub min_age: Option<i32>,
}

/// Set (or clear) the minimum age of several series
///
/// Returns the stored values: the `🔞 Mature` floor is applied by the storage
/// trigger (migration 0147). Unknown ids are omitted.
#[utoipa::path(
    post,
    path = "/ages/assign",
    tag = "ages",
    request_body = AssignAgeRequest,
    responses(
        (status = 200, body = Vec<AssignedAge>),
        (status = 400, description = "Invalid age, no series or too many series"),
        (status = 401, description = "Unauthorized"),
        (status = 403, description = "Forbidden - Admin scope required"),
    ),
    security(("Bearer" = []))
)]
pub async fn assign_age(
    State(state): State<AppState>,
    Json(body): Json<AssignAgeRequest>,
) -> Result<Json<Vec<AssignedAge>>, ApiError> {
    if body.min_age.is_some_and(|age| !(0..=100).contains(&age)) {
        return Err(ApiError::bad_request("min_age must be between 0 and 100"));
    }
    if body.series_ids.is_empty() || body.series_ids.len() > MAX_ASSIGN_IDS {
        return Err(ApiError::bad_request(format!(
            "between 1 and {MAX_ASSIGN_IDS} series are required"
        )));
    }

    let rows = sqlx::query(
        "UPDATE series SET min_age = $2, updated_at = NOW() \
         WHERE id = ANY($1) RETURNING id, min_age",
    )
    .bind(&body.series_ids)
    .bind(body.min_age)
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(
        rows.iter()
            .map(|row| AssignedAge {
                series_id: row.get("id"),
                min_age: row.get("min_age"),
            })
            .collect(),
    ))
}

#[cfg(test)]
#[path = "tests/ages.rs"]
mod tests;
