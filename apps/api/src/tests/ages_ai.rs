//! Tests for the AI minimum-age suggestions, against a fake provider.

use axum::http::StatusCode;
use serde_json::json;
use sqlx::PgPool;
use stripstream_core::min_age::MATURE_GENRE;

use super::*;
use crate::ai::testing::{answer_with, prompts};
use crate::state::test_state;

async fn create_series(pool: &PgPool, name: &str, genres: &[&str]) -> Uuid {
    let library: Uuid = sqlx::query_scalar(
        "INSERT INTO libraries (id, name, root_path) \
         VALUES (gen_random_uuid(), $1, $1) RETURNING id",
    )
    .bind(format!("library of {name}"))
    .fetch_one(pool)
    .await
    .unwrap();
    sqlx::query_scalar(
        "INSERT INTO series (id, library_id, name, genres, description) \
         VALUES (gen_random_uuid(), $1, $2, $3, 'About {{language}}') RETURNING id",
    )
    .bind(library)
    .bind(name)
    .bind(genres.iter().map(|g| g.to_string()).collect::<Vec<_>>())
    .fetch_one(pool)
    .await
    .unwrap()
}

async fn suggest(
    pool: &PgPool,
    series_ids: Vec<Uuid>,
    language: SuggestionLanguage,
) -> Result<Vec<SuggestedAge>, ApiError> {
    let body = SuggestAgesRequest {
        series_ids,
        language,
    };
    suggest_ages(State(test_state(pool.clone())), Json(body))
        .await
        .map(|Json(response)| response.suggestions)
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn keeps_usable_ages_and_saves_nothing(pool: PgPool) {
    let naruto = create_series(&pool, "Naruto", &["Action"]).await;
    let berserk = create_series(&pool, "Berserk", &[MATURE_GENRE]).await;
    let unknown = create_series(&pool, "Unknown", &[]).await;
    let server = answer_with(
        &pool,
        json!({ "suggestions": [
            { "series_id": naruto, "min_age": 12, "reason": " Combats répétés " },
            { "series_id": naruto, "min_age": 18 },
            { "series_id": berserk, "min_age": 12, "reason": "" },
            { "series_id": unknown, "min_age": null },
            { "series_id": Uuid::new_v4(), "min_age": 6 },
            { "series_id": "nope", "min_age": 6 }
        ]}),
        json!({}),
    )
    .await;

    let suggestions = suggest(&pool, vec![naruto, berserk, unknown], Default::default())
        .await
        .unwrap();

    assert_eq!(
        suggestions,
        vec![
            SuggestedAge {
                series_id: naruto,
                min_age: 12,
                reason: Some("Combats répétés".to_string()),
            },
            // The mature genre raises the proposal.
            SuggestedAge {
                series_id: berserk,
                min_age: 16,
                reason: None,
            },
        ]
    );
    let sent = prompts(&server).await;
    assert!(sent[0].contains("in French"));
    assert!(sent[0].contains("\"genres\":[\"Action\"]"));
    assert!(
        sent[0].contains("About {{language}}"),
        "series data is not a template"
    );
    let rated: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM series WHERE min_age = 12")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(rated, 0);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn uses_its_own_prompt_when_customised(pool: PgPool) {
    let series = create_series(&pool, "Naruto", &[]).await;
    let server = answer_with(
        &pool,
        json!({}),
        json!({ "age_prompt": "Ages in {{language}}: {{series}}", "prompt": "genres only" }),
    )
    .await;
    let suggestions = suggest(&pool, vec![series], SuggestionLanguage::En)
        .await
        .unwrap();
    assert!(suggestions.is_empty());
    assert!(prompts(&server).await[0].starts_with("Ages in English: [{"));
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn rejects_bad_sizes_and_a_disabled_ai(pool: PgPool) {
    for ids in [vec![], vec![Uuid::new_v4(); MAX_SERIES + 1]] {
        let error = suggest(&pool, ids, Default::default()).await.unwrap_err();
        assert_eq!(error.status, StatusCode::BAD_REQUEST);
    }
    let error = suggest(&pool, vec![Uuid::new_v4()], Default::default())
        .await
        .unwrap_err();
    assert_eq!(error.status, StatusCode::UNPROCESSABLE_ENTITY);
}
