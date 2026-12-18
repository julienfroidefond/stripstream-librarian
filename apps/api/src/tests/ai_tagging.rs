//! Integration tests for the `ai_tagging` module.
//!
//! Handlers are called directly with the shared `test_state` helper, backed by
//! an ephemeral Postgres provisioned by `#[sqlx::test]`. Only the paths that do not
//! reach an external AI provider are exercised: request validation, the
//! `ai_tagging` setting gate, and the `test_connection` input validation.
//!
//! No production fix is included: every assertion locks current behaviour.

use std::collections::HashMap;

use axum::http::StatusCode;
use serde_json::{json, Value};
use sqlx::PgPool;
use uuid::Uuid;

use super::*;
use crate::state::test_state;

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------
#[allow(dead_code)]
fn expect_err<T>(result: Result<T, ApiError>) -> ApiError {
    match result {
        Ok(_) => panic!("expected an error result"),
        Err(err) => err,
    }
}

fn suggest_body(series_ids: Vec<Uuid>) -> Json<SuggestTagsRequest> {
    Json(SuggestTagsRequest { series_ids })
}

fn connection_body(base_url: &str, api_key: &str, model: &str) -> Json<TestConnectionRequest> {
    Json(TestConnectionRequest {
        base_url: base_url.to_string(),
        api_key: api_key.to_string(),
        model: model.to_string(),
    })
}

async fn set_ai_tagging_setting(pool: &PgPool, value: Value) {
    sqlx::query(
        "INSERT INTO app_settings (key, value) VALUES ('ai_tagging', $1) \
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
    )
    .bind(value)
    .execute(pool)
    .await
    .unwrap();
}

async fn create_library(pool: &PgPool, name: &str) -> Uuid {
    sqlx::query_scalar(
        "INSERT INTO libraries (id, name, root_path) \
         VALUES (gen_random_uuid(), $1, $2) RETURNING id",
    )
    .bind(name)
    .bind(format!("/libraries/{}-{}", name, Uuid::new_v4()))
    .fetch_one(pool)
    .await
    .unwrap()
}

async fn create_series(pool: &PgPool, library_id: Uuid, name: &str, genres: &[&str]) -> Uuid {
    let genres: Vec<String> = genres.iter().map(|g| g.to_string()).collect();
    sqlx::query_scalar(
        "INSERT INTO series (id, library_id, name, genres) \
         VALUES (gen_random_uuid(), $1, $2, $3) RETURNING id",
    )
    .bind(library_id)
    .bind(name)
    .bind(genres)
    .fetch_one(pool)
    .await
    .unwrap()
}

// ---------------------------------------------------------------------------
// suggest_tags — request validation
// ---------------------------------------------------------------------------

#[sqlx::test(migrations = "../../infra/migrations")]
async fn suggest_tags_rejects_empty_series_ids(pool: PgPool) {
    let state = test_state(pool);

    let err = expect_err(suggest_tags(State(state), suggest_body(vec![])).await);

    assert_eq!(err.status, StatusCode::BAD_REQUEST);
    assert_eq!(err.message, "at least one series is required");
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn suggest_tags_rejects_more_than_25_series(pool: PgPool) {
    let state = test_state(pool);
    let ids: Vec<Uuid> = (0..26).map(|_| Uuid::new_v4()).collect();

    let err = expect_err(suggest_tags(State(state), suggest_body(ids)).await);

    assert_eq!(err.status, StatusCode::BAD_REQUEST);
    assert_eq!(err.message, "at most 25 series can be analyzed at once");
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn migrations_store_the_default_prompt_with_min_age(pool: PgPool) {
    let prompt: Option<String> =
        sqlx::query_scalar("SELECT value->>'prompt' FROM app_settings WHERE key = 'ai_tagging'")
            .fetch_one(&pool)
            .await
            .unwrap();

    assert_eq!(prompt.as_deref(), Some(DEFAULT_TAGGING_PROMPT));
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn suggest_tags_accepts_exactly_25_series(pool: PgPool) {
    let state = test_state(pool);
    let ids: Vec<Uuid> = (0..25).map(|_| Uuid::new_v4()).collect();

    let err = expect_err(suggest_tags(State(state), suggest_body(ids)).await);

    assert_eq!(err.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(err.message, "AI tagging is disabled");
}

// ---------------------------------------------------------------------------
// suggest_tags — configuration gate
// ---------------------------------------------------------------------------

#[sqlx::test(migrations = "../../infra/migrations")]
async fn suggest_tags_disabled_when_setting_missing(pool: PgPool) {
    let state = test_state(pool);

    let err = expect_err(suggest_tags(State(state), suggest_body(vec![Uuid::new_v4()])).await);

    assert_eq!(err.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(err.message, "AI tagging is disabled");
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn suggest_tags_disabled_when_enabled_false(pool: PgPool) {
    let state = test_state(pool.clone());
    set_ai_tagging_setting(&pool, json!({ "enabled": false, "api_key": "sk-test" })).await;

    let err = expect_err(suggest_tags(State(state), suggest_body(vec![Uuid::new_v4()])).await);

    assert_eq!(err.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(err.message, "AI tagging is disabled");
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn suggest_tags_not_configured_when_api_key_missing(pool: PgPool) {
    let state = test_state(pool.clone());
    set_ai_tagging_setting(&pool, json!({ "enabled": true })).await;

    let err = expect_err(suggest_tags(State(state), suggest_body(vec![Uuid::new_v4()])).await);

    assert_eq!(err.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(err.message, "AI tagging is not configured");
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn suggest_tags_not_configured_when_api_key_blank(pool: PgPool) {
    let state = test_state(pool.clone());
    set_ai_tagging_setting(&pool, json!({ "enabled": true, "api_key": "   " })).await;

    let err = expect_err(suggest_tags(State(state), suggest_body(vec![Uuid::new_v4()])).await);

    assert_eq!(err.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(err.message, "AI tagging is not configured");
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn suggest_tags_requires_existing_genres(pool: PgPool) {
    let state = test_state(pool.clone());
    set_ai_tagging_setting(&pool, json!({ "enabled": true, "api_key": "sk-test" })).await;
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1", &[]).await;

    let err = expect_err(suggest_tags(State(state), suggest_body(vec![series])).await);

    assert_eq!(err.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(err.message, "no existing genres are available");
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn suggest_tags_ignores_blank_genres_when_checking_availability(pool: PgPool) {
    let state = test_state(pool.clone());
    set_ai_tagging_setting(&pool, json!({ "enabled": true, "api_key": "sk-test" })).await;
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1", &["   "]).await;

    let err = expect_err(suggest_tags(State(state), suggest_body(vec![series])).await);

    assert_eq!(err.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(err.message, "no existing genres are available");
}

// ---------------------------------------------------------------------------
// build_suggestions — pure parsing of AI output
// ---------------------------------------------------------------------------

fn suggestion_context() -> (Uuid, HashMap<Uuid, String>, HashMap<String, String>) {
    let id = Uuid::new_v4();
    let names = HashMap::from([(id, "S1".to_string())]);
    let genres = HashMap::from([
        ("⚔️ action".to_string(), "⚔️ Action".to_string()),
        ("🧙 fantasy".to_string(), "🧙 Fantasy".to_string()),
        (
            format!("{} mature", "🔞").to_lowercase(),
            "🔞 Mature".to_string(),
        ),
    ]);
    (id, names, genres)
}

#[test]
fn build_suggestions_canonicalises_tags_and_parses_min_age() {
    let (id, names, genres) = suggestion_context();
    let item = json!({
        "series_id": id,
        "tags": ["⚔️ action", "  🧙 FANTASY "],
        "min_age": 12,
    });

    let suggestions = build_suggestions(&[item], &names, &genres, 5);

    assert_eq!(suggestions.len(), 1);
    assert_eq!(suggestions[0].series_id, id);
    assert_eq!(suggestions[0].min_age, Some(12));
    assert!(suggestions[0].tags.contains(&"⚔️ Action".to_string()));
    assert!(suggestions[0].tags.contains(&"🧙 Fantasy".to_string()));
}

#[test]
fn build_suggestions_applies_the_mature_floor() {
    let (id, names, genres) = suggestion_context();
    let mature = "🔞 Mature";

    let too_low = build_suggestions(
        &[json!({ "series_id": id, "tags": [mature], "min_age": 12 })],
        &names,
        &genres,
        5,
    );
    assert_eq!(too_low[0].min_age, Some(16));

    let missing = build_suggestions(
        &[json!({ "series_id": id, "tags": [mature], "min_age": null })],
        &names,
        &genres,
        5,
    );
    assert_eq!(missing[0].min_age, Some(16));

    let explicit = build_suggestions(
        &[json!({ "series_id": id, "tags": [mature], "min_age": 18 })],
        &names,
        &genres,
        5,
    );
    assert_eq!(explicit[0].min_age, Some(18));
}

#[test]
fn build_suggestions_accepts_conventional_ages_and_ignores_invalid_ones() {
    let (id, names, genres) = suggestion_context();
    let items = vec![
        json!({ "series_id": id, "tags": ["⚔️ Action"], "min_age": 0 }),
        json!({ "series_id": id, "tags": ["⚔️ Action"], "min_age": 6 }),
        json!({ "series_id": id, "tags": ["⚔️ Action"], "min_age": 14 }),
        json!({ "series_id": id, "tags": ["⚔️ Action"], "min_age": 18 }),
        json!({ "series_id": id, "tags": ["⚔️ Action"], "min_age": 101 }),
        json!({ "series_id": id, "tags": ["⚔️ Action"], "min_age": -1 }),
        json!({ "series_id": id, "tags": ["⚔️ Action"], "min_age": "12" }),
    ];

    let ages: Vec<Option<i32>> = build_suggestions(&items, &names, &genres, 5)
        .into_iter()
        .map(|suggestion| suggestion.min_age)
        .collect();

    assert_eq!(
        ages,
        vec![Some(0), Some(6), Some(14), Some(18), None, None, None]
    );
}

#[test]
fn build_suggestions_keeps_age_only_suggestions_and_drops_empty_ones() {
    let (id, names, genres) = suggestion_context();
    let items = vec![
        json!({ "series_id": id, "tags": ["unknown"], "min_age": 6 }),
        json!({ "series_id": id, "tags": [], "min_age": 12 }),
        json!({ "series_id": id, "tags": ["unknown"], "min_age": null }),
    ];

    let suggestions = build_suggestions(&items, &names, &genres, 5);

    assert_eq!(suggestions.len(), 2);
    assert!(suggestions[0].tags.is_empty());
    assert_eq!(suggestions[0].min_age, Some(6));
    assert!(suggestions[1].tags.is_empty());
    assert_eq!(suggestions[1].min_age, Some(12));
}

// ---------------------------------------------------------------------------
// list_models — request validation
// ---------------------------------------------------------------------------

#[tokio::test]
async fn list_models_rejects_blank_base_url() {
    let err = expect_err(
        list_models(Json(ListModelsRequest {
            base_url: "   ".to_string(),
            api_key: String::new(),
        }))
        .await,
    );

    assert_eq!(err.status, StatusCode::BAD_REQUEST);
    assert_eq!(err.message, "API URL is required");
}

#[tokio::test]
async fn list_models_unreachable_provider_is_internal_error() {
    let err = expect_err(
        list_models(Json(ListModelsRequest {
            base_url: "http://127.0.0.1:1/v1".to_string(),
            api_key: String::new(),
        }))
        .await,
    );

    assert_eq!(err.status, StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(err.message, "upstream HTTP request failed");
}

// ---------------------------------------------------------------------------
// test_connection — input validation
// ---------------------------------------------------------------------------

#[sqlx::test(migrations = "../../infra/migrations")]
async fn test_connection_rejects_blank_api_key(pool: PgPool) {
    let _ = pool;

    let err =
        expect_err(test_connection(connection_body("https://example.com", "   ", "gpt-4")).await);

    assert_eq!(err.status, StatusCode::BAD_REQUEST);
    assert_eq!(err.message, "API key is required");
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn test_connection_rejects_blank_base_url(pool: PgPool) {
    let _ = pool;

    let err = expect_err(test_connection(connection_body("   ", "sk-test", "gpt-4")).await);

    assert_eq!(err.status, StatusCode::BAD_REQUEST);
    assert_eq!(err.message, "API URL is required");
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn test_connection_rejects_slash_only_base_url(pool: PgPool) {
    let _ = pool;

    let err = expect_err(test_connection(connection_body("///", "sk-test", "gpt-4")).await);

    assert_eq!(err.status, StatusCode::BAD_REQUEST);
    assert_eq!(err.message, "API URL is required");
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn test_connection_unreachable_provider_is_internal_error(pool: PgPool) {
    let _ = pool;

    let err = expect_err(
        test_connection(connection_body("http://127.0.0.1:1", "sk-test", "gpt-4")).await,
    );

    assert_eq!(err.status, StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(err.message, "upstream HTTP request failed");
}
