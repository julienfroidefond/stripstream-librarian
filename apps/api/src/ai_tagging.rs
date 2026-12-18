use std::collections::{BTreeSet, HashMap};

use axum::{extract::State, Json};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::Row;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::{ai::ProviderModel, error::ApiError, state::AppState};

const DEFAULT_TAGGING_PROMPT: &str = "Suggest up to {{max_tags}} relevant genres and a recommended minimum age for each comic or manga series. Usually return only 1 to 3 genres; do not fill the limit when fewer genres fit.\n\nYou MUST choose tags only from this existing genre list, preserving the exact spelling and casing: {{genres}}. Never create or paraphrase a genre.\n\nUse the supplied metadata to disambiguate the series. For a recognizable, well-known title, you may use reliable general knowledge even when its metadata is sparse. Do not make uncertain associations: omit a series if you cannot identify it with confidence. Do not select a format, medium, age category, or generic label merely because the series is a comic (for example 'BD' or 'Books/Comics'). Select those labels only if they are genuinely relevant genres for the series.\n\nAlso propose min_age, the recommended minimum age in years from the intended audience and the explicitness of the work (violence, sex, mature themes). Use one of 0 (all ages), 6, 12, 16 or 18; a series you tag with the mature genre (🔞 Mature) must propose at least 16. Use null when you cannot determine it with confidence.\n\nReturn only JSON in the form {\"suggestions\":[{\"series_id\":\"uuid\",\"tags\":[\"existing genre\"],\"min_age\":12}]}.\n\nSeries: {{series}}";

#[derive(Debug, Deserialize, ToSchema)]
pub struct SuggestTagsRequest {
    #[schema(value_type = Vec<String>)]
    pub series_ids: Vec<Uuid>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SuggestedTags {
    #[schema(value_type = String)]
    pub series_id: Uuid,
    pub name: String,
    pub tags: Vec<String>,
    /// Suggested recommended minimum age in years (0 = all ages), raised to the
    /// `🔞 Mature` floor when the suggested tags include it.
    pub min_age: Option<i32>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SuggestTagsResponse {
    pub suggestions: Vec<SuggestedTags>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct TestConnectionRequest {
    pub base_url: String,
    pub api_key: String,
    pub model: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct TestConnectionResponse {
    pub ok: bool,
    pub message: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct ListModelsRequest {
    pub base_url: String,
    #[serde(default)]
    pub api_key: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ListModelsResponse {
    pub models: Vec<ProviderModel>,
}

pub async fn test_connection(
    Json(body): Json<TestConnectionRequest>,
) -> Result<Json<TestConnectionResponse>, ApiError> {
    let api_key = body.api_key.trim();
    if api_key.is_empty() {
        return Err(ApiError::bad_request("API key is required"));
    }
    let base_url = body.base_url.trim().trim_end_matches('/');
    if base_url.is_empty() {
        return Err(ApiError::bad_request("API URL is required"));
    }
    let models = crate::ai::fetch_provider_models(base_url, api_key).await?;
    let model_available = models.iter().any(|model| model.id == body.model.trim());
    let message = if model_available {
        format!(
            "Connection successful; model '{}' is available",
            body.model.trim()
        )
    } else {
        format!(
            "Connection successful; model '{}' was not found in the provider model list",
            body.model.trim()
        )
    };
    Ok(Json(TestConnectionResponse { ok: true, message }))
}

/// List the provider's models (filtered to Chat Completions-compatible models)
/// without persisting anything. The API key is optional so public catalogs
/// such as OpenCode Go work before the key is saved.
pub async fn list_models(
    Json(body): Json<ListModelsRequest>,
) -> Result<Json<ListModelsResponse>, ApiError> {
    let base_url = body.base_url.trim();
    if base_url.is_empty() {
        return Err(ApiError::bad_request("API URL is required"));
    }
    let models = crate::ai::fetch_provider_models(base_url, body.api_key.trim()).await?;
    Ok(Json(ListModelsResponse { models }))
}

pub async fn suggest_tags(
    State(state): State<AppState>,
    Json(body): Json<SuggestTagsRequest>,
) -> Result<Json<SuggestTagsResponse>, ApiError> {
    if body.series_ids.is_empty() {
        return Err(ApiError::bad_request("at least one series is required"));
    }
    if body.series_ids.len() > 25 {
        return Err(ApiError::bad_request(
            "at most 25 series can be analyzed at once",
        ));
    }

    let setting = crate::ai::load_settings(&state.pool).await?;
    let config = crate::ai::provider_config(
        &setting,
        "enabled",
        "AI tagging is disabled",
        "AI tagging is not configured",
    )?;
    let max_tags = setting
        .get("max_tags")
        .and_then(Value::as_u64)
        .unwrap_or(5)
        .clamp(1, 10);

    let rows = sqlx::query(
        "SELECT id, name, description, authors, publishers, start_year, total_volumes, status
         FROM series WHERE id = ANY($1)",
    )
    .bind(&body.series_ids)
    .fetch_all(&state.pool)
    .await?;

    let existing_genres: Vec<String> = sqlx::query_scalar(
        "SELECT DISTINCT genre FROM (SELECT unnest(genres) AS genre FROM series) genres
         WHERE genre IS NOT NULL AND btrim(genre) <> '' ORDER BY genre",
    )
    .fetch_all(&state.pool)
    .await?;
    if existing_genres.is_empty() {
        return Err(ApiError::unprocessable_entity(
            "no existing genres are available",
        ));
    }

    let input: Vec<Value> = rows
        .iter()
        .map(|row| {
            serde_json::json!({
                "series_id": row.get::<Uuid, _>("id"),
                "name": row.get::<String, _>("name"),
                "description": row.get::<Option<String>, _>("description"),
                "authors": row.get::<Vec<String>, _>("authors"),
                "publishers": row.get::<Vec<String>, _>("publishers"),
                "start_year": row.get::<Option<i32>, _>("start_year"),
                "total_volumes": row.get::<Option<i32>, _>("total_volumes"),
                "status": row.get::<Option<String>, _>("status"),
            })
        })
        .collect();

    let prompt_template = setting
        .get("prompt")
        .and_then(Value::as_str)
        .filter(|prompt| !prompt.trim().is_empty())
        .unwrap_or(DEFAULT_TAGGING_PROMPT);
    let prompt = prompt_template
        .replace("{{max_tags}}", &max_tags.to_string())
        .replace(
            "{{genres}}",
            &serde_json::to_string(&existing_genres)
                .map_err(|e| ApiError::internal(e.to_string()))?,
        )
        .replace(
            "{{series}}",
            &serde_json::to_string(&input).map_err(|e| ApiError::internal(e.to_string()))?,
        );

    let parsed = crate::ai::complete_json(
        &config,
        "You classify series genres. Follow the requested JSON schema exactly.",
        &prompt,
    )
    .await?;
    let by_id = parsed
        .get("suggestions")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let names: HashMap<Uuid, String> = rows
        .into_iter()
        .map(|row| (row.get("id"), row.get("name")))
        .collect();
    let canonical_genres: HashMap<String, String> = existing_genres
        .into_iter()
        .map(|genre| (genre.to_lowercase(), genre))
        .collect();
    let suggestions = build_suggestions(&by_id, &names, &canonical_genres, max_tags as usize);

    Ok(Json(SuggestTagsResponse { suggestions }))
}

fn parse_suggested_min_age(item: &Value) -> Option<i32> {
    item.get("min_age")
        .and_then(Value::as_i64)
        .and_then(|age| i32::try_from(age).ok())
        .filter(|age| (0..=100).contains(age))
}

fn build_suggestions(
    by_id: &[Value],
    names: &HashMap<Uuid, String>,
    canonical_genres: &HashMap<String, String>,
    max_tags: usize,
) -> Vec<SuggestedTags> {
    by_id
        .iter()
        .filter_map(|item| {
            let id = item.get("series_id")?.as_str()?.parse().ok()?;
            let name = names.get(&id)?.clone();
            let tags = item
                .get("tags")
                .and_then(Value::as_array)
                .map(|values| {
                    values
                        .iter()
                        .filter_map(Value::as_str)
                        .map(str::trim)
                        .filter_map(|tag| canonical_genres.get(&tag.to_lowercase()).cloned())
                        .collect::<BTreeSet<_>>()
                        .into_iter()
                        .take(max_tags)
                        .collect::<Vec<_>>()
                })
                .unwrap_or_default();
            let min_age = stripstream_core::min_age::enforce(&tags, parse_suggested_min_age(item));
            if tags.is_empty() && min_age.is_none() {
                return None;
            }
            Some(SuggestedTags {
                series_id: id,
                name,
                tags,
                min_age,
            })
        })
        .collect()
}

#[cfg(test)]
#[path = "tests/ai_tagging.rs"]
mod tests;
