use axum::{
    extract::{Path, State},
    Json,
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::{error::ApiError, state::AppState};

#[derive(Deserialize, ToSchema)]
pub struct SetSeriesMinAgeRequest {
    /// Recommended minimum age in years (0 = all ages), null to clear.
    pub min_age: Option<i32>,
}

#[derive(Serialize, ToSchema)]
pub struct SeriesMinAgeResponse {
    /// Age actually stored (raised to the mature floor when applicable).
    pub min_age: Option<i32>,
}

/// Set (or clear) the recommended minimum age of a series without touching
/// its genres or other metadata.
///
/// The `🔞 Mature` floor (`stripstream_core::min_age`) is applied before the
/// write and mirrored by the storage trigger, so the response always reports
/// the stored value.
#[utoipa::path(
    put,
    path = "/series/{series_id}/min-age",
    tag = "series",
    params(("series_id" = String, Path, description = "Series UUID")),
    request_body = SetSeriesMinAgeRequest,
    responses(
        (status = 200, body = SeriesMinAgeResponse),
        (status = 400, description = "Invalid minimum age"),
        (status = 401, description = "Unauthorized"),
        (status = 404, description = "Series not found"),
    ),
    security(("Bearer" = []))
)]
pub async fn set_series_min_age(
    State(state): State<AppState>,
    Path(series_id): Path<Uuid>,
    Json(body): Json<SetSeriesMinAgeRequest>,
) -> Result<Json<SeriesMinAgeResponse>, ApiError> {
    if let Some(min_age) = body.min_age {
        if !(0..=100).contains(&min_age) {
            return Err(ApiError::bad_request("min_age must be between 0 and 100"));
        }
    }

    let genres: Option<Vec<String>> = sqlx::query_scalar("SELECT genres FROM series WHERE id = $1")
        .bind(series_id)
        .fetch_optional(&state.pool)
        .await?;
    let genres = genres.ok_or_else(|| ApiError::not_found("series not found"))?;

    let min_age = stripstream_core::min_age::enforce(&genres, body.min_age);
    let stored: Option<i32> = sqlx::query_scalar(
        "UPDATE series SET min_age = $2, updated_at = NOW() \
         WHERE id = $1 RETURNING min_age",
    )
    .bind(series_id)
    .bind(min_age)
    .fetch_one(&state.pool)
    .await?;

    Ok(Json(SeriesMinAgeResponse { min_age: stored }))
}
