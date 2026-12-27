//! AI suggestions of minimum ages, with a prompt of their own.
//!
//! `/genres/ai-suggest` also proposes an age next to its genres. This endpoint
//! only asks for the age: it sees the genres already chosen and explains each
//! proposal, so a person can judge it.

use std::collections::HashMap;

use axum::{extract::State, Json};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::Row;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::{
    ai::{suggestion_items, SuggestionLanguage},
    error::ApiError,
    state::AppState,
};

/// Mirrored by `DEFAULT_AI_AGE_PROMPT` in the backoffice settings.
const DEFAULT_AGE_PROMPT: &str = "Recommend the minimum reading age of each comic or manga series.\n\nJudge the content itself: violence and gore, sexual content and nudity, language, drugs, psychological darkness. Do not judge the difficulty of the text or the format. Rely on the metadata, and on reliable general knowledge for a recognizable title. A publisher or demographic label (shonen, seinen, young adult) is a hint, not an answer.\n\nmin_age must be one of:\n- 0: all ages, nothing that could upset a young child\n- 6: mild peril or cartoon fights\n- 12: repeated fights, some blood, romance, mild innuendo\n- 16: graphic violence, nudity, or heavy themes\n- 18: explicit sex or extreme violence\n\nWhen you hesitate between two values, choose the higher one. Use null when you cannot identify the series with confidence.\n\nreason: at most 12 words, in {{language}}, naming what sets the age.\n\nReturn only JSON in the form {\"suggestions\":[{\"series_id\":\"uuid\",\"min_age\":12,\"reason\":\"...\"}]}.\n\nSeries: {{series}}";

const MAX_SERIES: usize = 25;
const MAX_REASON_CHARS: usize = 160;

#[derive(Debug, Deserialize, ToSchema)]
pub struct SuggestAgesRequest {
    /// 1 to 25 series.
    #[schema(value_type = Vec<String>)]
    pub series_ids: Vec<Uuid>,
    /// Language of the reasons (default: French).
    #[serde(default)]
    pub language: SuggestionLanguage,
}

#[derive(Debug, Serialize, PartialEq, Eq, ToSchema)]
pub struct SuggestedAge {
    #[schema(value_type = String)]
    pub series_id: Uuid,
    /// Raised to the `🔞 Mature` floor when the series carries that genre.
    pub min_age: i32,
    pub reason: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SuggestAgesResponse {
    /// Series the AI could not rate are omitted.
    pub suggestions: Vec<SuggestedAge>,
}

/// Suggest a minimum age for up to 25 series. Nothing is saved.
#[utoipa::path(
    post,
    path = "/ages/ai-suggest",
    tag = "ages",
    request_body = SuggestAgesRequest,
    responses(
        (status = 200, body = SuggestAgesResponse),
        (status = 400, description = "No series, too many series, or the AI provider refused"),
        (status = 401, description = "Unauthorized"),
        (status = 403, description = "Forbidden - Admin scope required"),
        (status = 422, description = "AI suggestions are disabled or not configured"),
    ),
    security(("Bearer" = []))
)]
pub async fn suggest_ages(
    State(state): State<AppState>,
    Json(body): Json<SuggestAgesRequest>,
) -> Result<Json<SuggestAgesResponse>, ApiError> {
    if body.series_ids.is_empty() || body.series_ids.len() > MAX_SERIES {
        return Err(ApiError::bad_request(format!(
            "between 1 and {MAX_SERIES} series are required"
        )));
    }
    let setting = crate::ai::load_settings(&state.pool).await?;
    let config = crate::ai::provider_config(
        &setting,
        "enabled",
        "AI tagging is disabled",
        "AI tagging is not configured",
    )?;

    let rows = sqlx::query(
        "SELECT id, name, description, genres, authors, publishers, start_year \
         FROM series WHERE id = ANY($1) ORDER BY name, id",
    )
    .bind(&body.series_ids)
    .fetch_all(&state.pool)
    .await?;
    if rows.is_empty() {
        return Ok(Json(SuggestAgesResponse {
            suggestions: Vec::new(),
        }));
    }
    let genres: HashMap<Uuid, Vec<String>> = rows
        .iter()
        .map(|row| (row.get("id"), row.get("genres")))
        .collect();
    let input: Vec<Value> = rows
        .iter()
        .map(|row| {
            serde_json::json!({
                "series_id": row.get::<Uuid, _>("id"),
                "name": row.get::<String, _>("name"),
                "description": row.get::<Option<String>, _>("description"),
                "genres": row.get::<Vec<String>, _>("genres"),
                "authors": row.get::<Vec<String>, _>("authors"),
                "publishers": row.get::<Vec<String>, _>("publishers"),
                "start_year": row.get::<Option<i32>, _>("start_year"),
            })
        })
        .collect();

    let prompt = setting
        .get("age_prompt")
        .and_then(Value::as_str)
        .filter(|prompt| !prompt.trim().is_empty())
        .unwrap_or(DEFAULT_AGE_PROMPT)
        .replace("{{language}}", body.language.name())
        // Last: a description containing a placeholder must stay as written.
        .replace("{{series}}", &Value::from(input).to_string());
    let answer = crate::ai::complete_json(
        &config,
        "You recommend minimum reading ages. Follow the requested JSON schema exactly.",
        &prompt,
    )
    .await?;

    Ok(Json(SuggestAgesResponse {
        suggestions: build_suggestions(&answer, genres),
    }))
}

/// Usable proposals only: requested series, once each, with a plausible age.
fn build_suggestions(answer: &Value, mut genres: HashMap<Uuid, Vec<String>>) -> Vec<SuggestedAge> {
    suggestion_items(answer)
        .iter()
        .filter_map(|item| {
            let min_age = item.get("min_age")?.as_i64()?;
            let min_age = i32::try_from(min_age)
                .ok()
                .filter(|age| (0..=100).contains(age))?;
            let series_id = item.get("series_id")?.as_str()?.parse().ok()?;
            let series_genres = genres.remove(&series_id)?;
            Some(SuggestedAge {
                series_id,
                min_age: stripstream_core::min_age::enforce(&series_genres, Some(min_age))?,
                reason: item
                    .get("reason")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|reason| !reason.is_empty())
                    .map(|reason| reason.chars().take(MAX_REASON_CHARS).collect()),
            })
        })
        .collect()
}

#[cfg(test)]
#[path = "../tests/ages_ai.rs"]
mod tests;
