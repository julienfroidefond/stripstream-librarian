use axum::extract::{Path, Query, State};
use axum::Json;
use serde::{Deserialize, Serialize};
use sqlx::Row;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::{error::ApiError, series::SeriesItem, state::AppState};

pub mod browse;

pub use browse::browse_genres;

#[derive(Serialize, ToSchema)]
pub struct GenreDto {
    pub name: String,
    pub series_count: i64,
}

#[derive(Deserialize, ToSchema)]
pub struct ListGenresQuery {
    #[schema(value_type = Option<String>)]
    pub library_id: Option<Uuid>,
}

#[derive(Deserialize, ToSchema)]
pub struct RenameGenreRequest {
    pub new_name: String,
}

#[derive(Deserialize, ToSchema)]
pub struct AssignGenreRequest {
    pub genre: String,
    #[schema(value_type = Vec<String>)]
    pub series_ids: Vec<Uuid>,
}

/// List all genres with their series count, optionally filtered by library
#[utoipa::path(
    get,
    path = "/genres",
    tag = "genres",
    params(
        ("library_id" = Option<String>, Query, description = "Filter counts by library UUID"),
    ),
    responses(
        (status = 200, body = Vec<GenreDto>),
        (status = 401, description = "Unauthorized"),
    ),
    security(("Bearer" = []))
)]
pub async fn list_genres(
    State(state): State<AppState>,
    Query(query): Query<ListGenresQuery>,
) -> Result<Json<Vec<GenreDto>>, ApiError> {
    let rows = if let Some(lib_id) = query.library_id {
        sqlx::query(
            r#"
            SELECT g, COUNT(s.id)::bigint AS series_count
            FROM series s, unnest(s.genres) g
            WHERE s.library_id = $1
            GROUP BY g
            ORDER BY g
            "#,
        )
        .bind(lib_id)
        .fetch_all(&state.pool)
        .await?
    } else {
        sqlx::query(
            r#"
            SELECT g, COUNT(s.id)::bigint AS series_count
            FROM series s, unnest(s.genres) g
            GROUP BY g
            ORDER BY g
            "#,
        )
        .fetch_all(&state.pool)
        .await?
    };

    let genres = rows
        .into_iter()
        .map(|r| GenreDto {
            name: r.get("g"),
            series_count: r.get("series_count"),
        })
        .collect();

    Ok(Json(genres))
}

/// Rename a genre across all series
#[utoipa::path(
    patch,
    path = "/genres/{name}",
    tag = "genres",
    params(("name" = String, Path, description = "Genre name to rename")),
    request_body = RenameGenreRequest,
    responses(
        (status = 200, description = "Renamed"),
        (status = 400, description = "Invalid request"),
        (status = 401, description = "Unauthorized"),
    ),
    security(("Bearer" = []))
)]
pub async fn rename_genre(
    State(state): State<AppState>,
    Path(name): Path<String>,
    Json(body): Json<RenameGenreRequest>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let new_name = body.new_name.trim().to_string();
    if new_name.is_empty() {
        return Err(ApiError::bad_request("genre name cannot be empty"));
    }

    rename_genre_core(&state.pool, &name, &new_name).await?;

    Ok(Json(serde_json::json!({ "ok": true })))
}

/// Rename (or merge, when `new_name` already exists) a genre on every series
/// and carry the user genre restrictions along, atomically: a reader who had
/// blocked `name` keeps the same series blocked under `new_name`.
pub(crate) async fn rename_genre_core(
    pool: &sqlx::PgPool,
    name: &str,
    new_name: &str,
) -> Result<(), ApiError> {
    if name == new_name {
        return Ok(());
    }
    let mut tx = pool.begin().await?;

    sqlx::query(
        r#"
        UPDATE series
        SET genres = ARRAY(
                SELECT g
                FROM unnest(array_replace(genres, $1, $2)) WITH ORDINALITY AS t(g, ord)
                GROUP BY g
                ORDER BY MIN(ord)
            ),
            updated_at = NOW()
        WHERE $1 = ANY(genres)
        "#,
    )
    .bind(name)
    .bind(new_name)
    .execute(&mut *tx)
    .await?;

    // Move restrictions; a user who already blocks the target keeps one row.
    sqlx::query(
        r#"
        INSERT INTO user_genre_restrictions (user_id, genre)
        SELECT user_id, $2 FROM user_genre_restrictions WHERE genre = $1
        ON CONFLICT (user_id, genre) DO NOTHING
        "#,
    )
    .bind(name)
    .bind(new_name)
    .execute(&mut *tx)
    .await?;
    sqlx::query("DELETE FROM user_genre_restrictions WHERE genre = $1")
        .bind(name)
        .execute(&mut *tx)
        .await?;

    tx.commit().await?;
    Ok(())
}

/// Remove a genre from all series
#[utoipa::path(
    delete,
    path = "/genres/{name}",
    tag = "genres",
    params(("name" = String, Path, description = "Genre name to delete")),
    responses(
        (status = 200, description = "Deleted"),
        (status = 401, description = "Unauthorized"),
    ),
    security(("Bearer" = []))
)]
pub async fn delete_genre(
    State(state): State<AppState>,
    Path(name): Path<String>,
) -> Result<Json<serde_json::Value>, ApiError> {
    sqlx::query(
        "UPDATE series SET genres = array_remove(genres, $1), updated_at = NOW() WHERE $1 = ANY(genres)",
    )
    .bind(&name)
    .execute(&state.pool)
    .await?;

    Ok(Json(serde_json::json!({ "ok": true })))
}

/// Remove a genre from a list of series, leaving every other series untouched
#[utoipa::path(
    post,
    path = "/genres/unassign",
    tag = "genres",
    request_body = AssignGenreRequest,
    responses(
        (status = 200, description = "Unassigned"),
        (status = 400, description = "Invalid request"),
        (status = 401, description = "Unauthorized"),
    ),
    security(("Bearer" = []))
)]
pub async fn unassign_genre(
    State(state): State<AppState>,
    Json(body): Json<AssignGenreRequest>,
) -> Result<Json<serde_json::Value>, ApiError> {
    if body.genre.is_empty() {
        return Err(ApiError::bad_request("genre cannot be empty"));
    }
    if body.series_ids.is_empty() {
        return Err(ApiError::bad_request("series_ids cannot be empty"));
    }

    // The name is matched as stored (no trim), like `DELETE /genres/{name}`.
    sqlx::query(
        "UPDATE series SET genres = array_remove(genres, $1), updated_at = NOW() \
         WHERE id = ANY($2) AND $1 = ANY(genres)",
    )
    .bind(&body.genre)
    .bind(&body.series_ids)
    .execute(&state.pool)
    .await?;

    Ok(Json(serde_json::json!({ "ok": true })))
}

/// Assign a genre to a list of series (bulk)
#[utoipa::path(
    post,
    path = "/genres/assign",
    tag = "genres",
    request_body = AssignGenreRequest,
    responses(
        (status = 200, description = "Assigned"),
        (status = 400, description = "Invalid request"),
        (status = 401, description = "Unauthorized"),
    ),
    security(("Bearer" = []))
)]
pub async fn assign_genre(
    State(state): State<AppState>,
    Json(body): Json<AssignGenreRequest>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let genre = body.genre.trim().to_string();
    if genre.is_empty() {
        return Err(ApiError::bad_request("genre cannot be empty"));
    }
    if body.series_ids.is_empty() {
        return Err(ApiError::bad_request("series_ids cannot be empty"));
    }

    sqlx::query(
        r#"
        UPDATE series
        SET genres = CASE WHEN $1 = ANY(genres) THEN genres ELSE array_append(genres, $1) END,
            updated_at = NOW()
        WHERE id = ANY($2)
        "#,
    )
    .bind(&genre)
    .bind(&body.series_ids)
    .execute(&state.pool)
    .await?;

    Ok(Json(serde_json::json!({ "ok": true })))
}

#[derive(Deserialize, ToSchema)]
pub struct UntaggedSeriesQuery {
    #[schema(value_type = Option<String>)]
    pub library_id: Option<Uuid>,
    pub q: Option<String>,
}

/// List series without any genre (for bulk tagging)
#[utoipa::path(
    get,
    path = "/genres/untagged-series",
    tag = "genres",
    params(
        ("library_id" = Option<String>, Query, description = "Filter by library ID"),
        ("q" = Option<String>, Query, description = "Filter by series name (case- and accent-insensitive, partial match)"),
    ),
    responses(
        (status = 200, body = Vec<SeriesItem>),
        (status = 401, description = "Unauthorized"),
    ),
    security(("Bearer" = []))
)]
pub async fn untagged_series(
    State(state): State<AppState>,
    Query(query): Query<UntaggedSeriesQuery>,
) -> Result<Json<Vec<SeriesItem>>, ApiError> {
    let mut p: usize = 0;

    let lib_cond = if query.library_id.is_some() {
        p += 1;
        format!("AND s.library_id = ${p}")
    } else {
        "AND TRUE".to_string()
    };

    let q_cond = if query.q.is_some() {
        p += 1;
        format!("AND norm_text(s.name) LIKE norm_text(${p})")
    } else {
        String::new()
    };

    let sql = format!(
        r#"
        SELECT
            s.id AS series_id,
            s.name,
            s.library_id,
            s.status AS series_status,
            s.cover_url,
            CASE WHEN COUNT(b.id) FILTER (WHERE b.volume_type <> 'hs') > 0
                 THEN COUNT(b.id) FILTER (WHERE b.volume_type <> 'hs')
                 ELSE COUNT(b.id)
            END::bigint AS book_count,
            0::bigint AS books_read_count,
            NULL::bigint AS missing_count,
            NULL::text AS metadata_provider,
            NULL::integer AS anilist_id,
            NULL::text AS anilist_url,
            (SELECT b2.id FROM books b2 WHERE b2.series_id = s.id ORDER BY CASE WHEN b2.volume_type = 'regular' THEN 0 ELSE 1 END, b2.volume NULLS LAST LIMIT 1) AS first_book_id,
            (SELECT b2.updated_at FROM books b2 WHERE b2.series_id = s.id ORDER BY CASE WHEN b2.volume_type = 'regular' THEN 0 ELSE 1 END, b2.volume NULLS LAST LIMIT 1) AS first_book_updated_at,
            s.start_year,
            s.min_age,
            s.genres,
            s.authors,
            s.description
        FROM series s
        LEFT JOIN books b ON b.series_id = s.id
        WHERE cardinality(s.genres) = 0 {lib_cond} {q_cond}
        GROUP BY s.id
        ORDER BY LOWER(s.name)
        LIMIT 500
        "#
    );

    let q_pattern = query.q.as_deref().map(|q| format!("%{}%", q));

    let mut builder = sqlx::query(sqlx::AssertSqlSafe(sql.as_str()));
    if let Some(lib_id) = query.library_id {
        builder = builder.bind(lib_id);
    }
    if let Some(ref pattern) = q_pattern {
        builder = builder.bind(pattern);
    }
    let rows = builder.fetch_all(&state.pool).await?;

    use sqlx::Row as _;
    let items = rows
        .into_iter()
        .map(|r| crate::series::SeriesItem {
            series_id: r.get("series_id"),
            name: r.get("name"),
            library_id: r.get("library_id"),
            series_status: r.get("series_status"),
            cover_url: r.get("cover_url"),
            book_count: r.get("book_count"),
            books_read_count: r.get("books_read_count"),
            last_read_at: None,
            missing_count: r.get("missing_count"),
            metadata_provider: r.get("metadata_provider"),
            anilist_id: r.get("anilist_id"),
            anilist_url: r.get("anilist_url"),
            first_book_id: r.get("first_book_id"),
            first_book_updated_at: r.get("first_book_updated_at"),
            start_year: r.get("start_year"),
            min_age: r.get("min_age"),
            genres: r.get::<Vec<String>, _>("genres"),
            authors: r.get::<Vec<String>, _>("authors"),
            description: r.get("description"),
            user_rating: None,
            community_score: None,
            shelved_at: None,
        })
        .collect();

    Ok(Json(items))
}

#[cfg(test)]
#[path = "tests/genres.rs"]
mod tests;
