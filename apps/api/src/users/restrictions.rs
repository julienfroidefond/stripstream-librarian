use axum::{
    extract::{Path, State},
    Json,
};
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Row};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::{error::ApiError, state::AppState};

// ─── Access checks ──────────────────────────────────────────────────────────

/// Highest `series.min_age` the schema allows (see migration `0145`). A reader
/// without an `age_limit` therefore sees every classification.
pub(crate) const MAX_SERIES_MIN_AGE: i32 = 100;

/// SQL predicate hiding the series aliased `s` from the reader bound at
/// `user_param` (a `$n` placeholder): a series carrying one of the reader's
/// blocked genres, or classified above their `users.age_limit`, is hidden.
/// Callers append it to their `WHERE` with `AND`.
///
/// This is the single rule behind [`series_visible`], the catalogue listings,
/// search, recommendations and reading lists, so a series filtered out of a
/// listing is also a 404 on its detail and its books. A reader without an
/// `age_limit` keeps every series; a series without `min_age` is never hidden
/// by age.
pub(crate) fn visible_series_cond(user_param: &str) -> String {
    format!(
        "(({user_param})::uuid IS NULL OR (
            NOT EXISTS (
                SELECT 1 FROM user_genre_restrictions ugr
                WHERE ugr.user_id = {user_param} AND ugr.genre = ANY(s.genres)
            )
            AND (s.min_age IS NULL OR s.min_age <= COALESCE(
                (SELECT age_user.age_limit FROM users age_user WHERE age_user.id = {user_param}),
                {MAX_SERIES_MIN_AGE}
            ))
        ))"
    )
}

/// Whether `user_id` may see the series `series_id`: an unrestricted caller
/// (`None`: admin token without impersonation) sees everything, a reader never
/// sees a series carrying one of their blocked genres or above their age
/// limit. Same rule as [`visible_series_cond`]. A missing series is reported
/// as not visible.
pub(crate) async fn series_visible(
    pool: &PgPool,
    user_id: Option<Uuid>,
    series_id: Uuid,
) -> Result<bool, sqlx::Error> {
    let visible_cond = visible_series_cond("$2");
    sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        r#"
        SELECT EXISTS (
            SELECT 1 FROM series s
            WHERE s.id = $1
              AND {visible_cond}
        )
        "#
    )))
    .bind(series_id)
    .bind(user_id)
    .fetch_one(pool)
    .await
}

/// `404 series not found` unless [`series_visible`].
pub(crate) async fn ensure_series_visible(
    pool: &PgPool,
    user_id: Option<Uuid>,
    series_id: Uuid,
) -> Result<(), ApiError> {
    if series_visible(pool, user_id, series_id).await? {
        Ok(())
    } else {
        Err(ApiError::not_found("series not found"))
    }
}

/// `404 book not found` unless the book exists and its series (if any) is
/// visible to `user_id` (see [`series_visible`]). A book without series is
/// never restricted.
pub(crate) async fn ensure_book_visible(
    pool: &PgPool,
    user_id: Option<Uuid>,
    book_id: Uuid,
) -> Result<(), ApiError> {
    // No user (admin without impersonation): nothing can be restricted, and
    // every caller reports a missing book itself. Skipping the query keeps the
    // page/thumbnail hot path free of an extra round trip.
    let Some(user_id) = user_id else {
        return Ok(());
    };
    let visible_cond = visible_series_cond("$2");
    let visible: bool = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        r#"
        SELECT EXISTS (
            SELECT 1 FROM books b
            LEFT JOIN series s ON s.id = b.series_id
            WHERE b.id = $1
              AND {visible_cond}
        )
        "#
    )))
    .bind(book_id)
    .bind(user_id)
    .fetch_one(pool)
    .await?;
    if visible {
        Ok(())
    } else {
        Err(ApiError::not_found("book not found"))
    }
}

#[derive(Serialize, ToSchema)]
pub struct UserGenreRestrictionsResponse {
    pub blocked_genres: Vec<String>,
}

#[derive(Deserialize, ToSchema)]
pub struct AddGenreRestrictionRequest {
    pub genre: String,
}

#[derive(Deserialize, ToSchema)]
pub struct SetGenreRestrictionsRequest {
    pub blocked_genres: Vec<String>,
}

/// The reader's `age_limit`: the highest `series.min_age` they are shown, or
/// `null` when they have no age restriction.
#[derive(Serialize, ToSchema)]
pub struct UserAgeRestrictionResponse {
    pub age_limit: Option<i32>,
}

#[derive(Deserialize, ToSchema)]
pub struct SetAgeRestrictionRequest {
    pub age_limit: Option<i32>,
}

async fn ensure_user(pool: &PgPool, id: Uuid) -> Result<(), ApiError> {
    let exists = sqlx::query("SELECT 1 FROM users WHERE id = $1")
        .bind(id)
        .fetch_optional(pool)
        .await?;
    if exists.is_none() {
        return Err(ApiError::not_found("user not found"));
    }
    Ok(())
}

async fn blocked_genres(pool: &PgPool, id: Uuid) -> Result<Vec<String>, sqlx::Error> {
    let rows =
        sqlx::query("SELECT genre FROM user_genre_restrictions WHERE user_id = $1 ORDER BY genre")
            .bind(id)
            .fetch_all(pool)
            .await?;
    Ok(rows.into_iter().map(|r| r.get("genre")).collect())
}

/// Get blocked genres for a user
#[utoipa::path(
    get,
    path = "/admin/users/{id}/genre-restrictions",
    tag = "users",
    params(("id" = String, Path, description = "User UUID")),
    responses(
        (status = 200, body = UserGenreRestrictionsResponse),
        (status = 401, description = "Unauthorized"),
        (status = 403, description = "Forbidden - Admin scope required"),
        (status = 404, description = "User not found"),
    ),
    security(("Bearer" = []))
)]
pub async fn get_genre_restrictions(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<Json<UserGenreRestrictionsResponse>, ApiError> {
    ensure_user(&state.pool, id).await?;

    let blocked_genres = blocked_genres(&state.pool, id).await?;
    Ok(Json(UserGenreRestrictionsResponse { blocked_genres }))
}

/// Add a blocked genre for a user
#[utoipa::path(
    post,
    path = "/admin/users/{id}/genre-restrictions",
    tag = "users",
    params(("id" = String, Path, description = "User UUID")),
    request_body = AddGenreRestrictionRequest,
    responses(
        (status = 200, body = UserGenreRestrictionsResponse),
        (status = 401, description = "Unauthorized"),
        (status = 403, description = "Forbidden - Admin scope required"),
        (status = 404, description = "User not found"),
    ),
    security(("Bearer" = []))
)]
pub async fn add_genre_restriction(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Json(input): Json<AddGenreRestrictionRequest>,
) -> Result<Json<UserGenreRestrictionsResponse>, ApiError> {
    if input.genre.trim().is_empty() {
        return Err(ApiError::bad_request("genre is required"));
    }

    ensure_user(&state.pool, id).await?;

    sqlx::query(
        "INSERT INTO user_genre_restrictions (user_id, genre) VALUES ($1, $2) ON CONFLICT DO NOTHING",
    )
    .bind(id)
    .bind(input.genre.trim())
    .execute(&state.pool)
    .await?;

    let blocked_genres = blocked_genres(&state.pool, id).await?;
    Ok(Json(UserGenreRestrictionsResponse { blocked_genres }))
}

/// Remove a blocked genre for a user
#[utoipa::path(
    delete,
    path = "/admin/users/{id}/genre-restrictions/{genre}",
    tag = "users",
    params(
        ("id" = String, Path, description = "User UUID"),
        ("genre" = String, Path, description = "Genre to unblock"),
    ),
    responses(
        (status = 200, body = UserGenreRestrictionsResponse),
        (status = 401, description = "Unauthorized"),
        (status = 403, description = "Forbidden - Admin scope required"),
        (status = 404, description = "User not found"),
    ),
    security(("Bearer" = []))
)]
pub async fn remove_genre_restriction(
    State(state): State<AppState>,
    Path((id, genre)): Path<(Uuid, String)>,
) -> Result<Json<UserGenreRestrictionsResponse>, ApiError> {
    ensure_user(&state.pool, id).await?;

    sqlx::query("DELETE FROM user_genre_restrictions WHERE user_id = $1 AND genre = $2")
        .bind(id)
        .bind(&genre)
        .execute(&state.pool)
        .await?;

    let blocked_genres = blocked_genres(&state.pool, id).await?;
    Ok(Json(UserGenreRestrictionsResponse { blocked_genres }))
}

/// Replace all blocked genres for a user
#[utoipa::path(
    put,
    path = "/admin/users/{id}/genre-restrictions",
    tag = "users",
    params(("id" = String, Path, description = "User UUID")),
    request_body = SetGenreRestrictionsRequest,
    responses(
        (status = 200, body = UserGenreRestrictionsResponse),
        (status = 401, description = "Unauthorized"),
        (status = 403, description = "Forbidden - Admin scope required"),
        (status = 404, description = "User not found"),
    ),
    security(("Bearer" = []))
)]
pub async fn set_genre_restrictions(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Json(input): Json<SetGenreRestrictionsRequest>,
) -> Result<Json<UserGenreRestrictionsResponse>, ApiError> {
    ensure_user(&state.pool, id).await?;

    let mut tx = state.pool.begin().await?;

    sqlx::query("DELETE FROM user_genre_restrictions WHERE user_id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;

    let genres: Vec<String> = input
        .blocked_genres
        .into_iter()
        .map(|g| g.trim().to_string())
        .filter(|g| !g.is_empty())
        .collect();

    if !genres.is_empty() {
        sqlx::query(
            "INSERT INTO user_genre_restrictions (user_id, genre) SELECT $1, UNNEST($2::text[])",
        )
        .bind(id)
        .bind(&genres)
        .execute(&mut *tx)
        .await?;
    }

    tx.commit().await?;

    let blocked_genres = blocked_genres(&state.pool, id).await?;
    Ok(Json(UserGenreRestrictionsResponse { blocked_genres }))
}

/// Get a user's age restriction
#[utoipa::path(
    get,
    path = "/admin/users/{id}/age-restriction",
    tag = "users",
    params(("id" = String, Path, description = "User UUID")),
    responses(
        (status = 200, body = UserAgeRestrictionResponse),
        (status = 401, description = "Unauthorized"),
        (status = 403, description = "Forbidden - Admin scope required"),
        (status = 404, description = "User not found"),
    ),
    security(("Bearer" = []))
)]
pub async fn get_age_restriction(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<Json<UserAgeRestrictionResponse>, ApiError> {
    ensure_user(&state.pool, id).await?;

    let age_limit: Option<i32> = sqlx::query_scalar("SELECT age_limit FROM users WHERE id = $1")
        .bind(id)
        .fetch_one(&state.pool)
        .await?;

    Ok(Json(UserAgeRestrictionResponse { age_limit }))
}

/// Replace a user's age restriction (`null` removes it)
#[utoipa::path(
    put,
    path = "/admin/users/{id}/age-restriction",
    tag = "users",
    params(("id" = String, Path, description = "User UUID")),
    request_body = SetAgeRestrictionRequest,
    responses(
        (status = 200, body = UserAgeRestrictionResponse),
        (status = 400, description = "Invalid age limit"),
        (status = 401, description = "Unauthorized"),
        (status = 403, description = "Forbidden - Admin scope required"),
        (status = 404, description = "User not found"),
    ),
    security(("Bearer" = []))
)]
pub async fn set_age_restriction(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Json(input): Json<SetAgeRestrictionRequest>,
) -> Result<Json<UserAgeRestrictionResponse>, ApiError> {
    if let Some(age_limit) = input.age_limit {
        if !(0..=MAX_SERIES_MIN_AGE).contains(&age_limit) {
            return Err(ApiError::bad_request(format!(
                "age_limit must be between 0 and {MAX_SERIES_MIN_AGE}"
            )));
        }
    }

    let result = sqlx::query("UPDATE users SET age_limit = $1 WHERE id = $2")
        .bind(input.age_limit)
        .bind(id)
        .execute(&state.pool)
        .await?;

    if result.rows_affected() == 0 {
        return Err(ApiError::not_found("user not found"));
    }

    Ok(Json(UserAgeRestrictionResponse {
        age_limit: input.age_limit,
    }))
}

#[cfg(test)]
#[path = "tests/restrictions.rs"]
mod tests;
