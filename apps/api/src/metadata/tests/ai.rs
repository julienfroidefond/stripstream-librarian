//! Tests for the AI metadata suggestions, against a fake provider.

use axum::http::StatusCode;
use stripstream_core::min_age::MATURE_GENRE;

use super::*;
use crate::ai::testing::{answer_with, prompts};
use crate::state::test_state;

async fn create_library(pool: &PgPool) -> Uuid {
    sqlx::query_scalar(
        "INSERT INTO libraries (id, name, root_path) \
         VALUES (gen_random_uuid(), 'manga', '/manga') RETURNING id",
    )
    .fetch_one(pool)
    .await
    .unwrap()
}

/// A series with only a name and genres: everything else is missing.
async fn create_series(pool: &PgPool, library: Uuid, name: &str, genres: &[&str]) -> Uuid {
    sqlx::query_scalar(
        "INSERT INTO series (id, library_id, name, genres) \
         VALUES (gen_random_uuid(), $1, $2, $3) RETURNING id",
    )
    .bind(library)
    .bind(name)
    .bind(genres.iter().map(|g| g.to_string()).collect::<Vec<_>>())
    .fetch_one(pool)
    .await
    .unwrap()
}

fn body(ids: Vec<Uuid>) -> Json<SuggestMetadataRequest> {
    Json(SuggestMetadataRequest {
        ids,
        language: SuggestionLanguage::En,
    })
}

async fn series_suggestions(pool: &PgPool, ids: Vec<Uuid>) -> Vec<SeriesMetadataSuggestion> {
    suggest_series_metadata(State(test_state(pool.clone())), body(ids))
        .await
        .unwrap()
        .0
        .suggestions
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn series_get_values_for_their_empty_fields_only(pool: PgPool) {
    let library = create_library(&pool).await;
    let akira = create_series(&pool, library, "Akira", &["Science-fiction"]).await;
    let untagged = create_series(&pool, library, "Untagged", &[]).await;
    let server = answer_with(
        &pool,
        json!({ "suggestions": [
            {
                "id": akira,
                "genres": ["Drame"],
                "description": " Neo-Tokyo, 2019. ",
                "authors": ["Katsuhiro Otomo", "katsuhiro otomo", ""],
                "publishers": null,
                "start_year": "1982",
                "min_age": 16,
                "status": "Ended",
                "total_volumes": 6,
                "name": "Renamed"
            },
            { "id": untagged, "genres": ["science-FICTION", "Invented"], "start_year": 12, "status": "maybe" }
        ]}),
        json!({}),
    )
    .await;

    let suggestions = series_suggestions(&pool, vec![akira, untagged]).await;

    assert_eq!(
        suggestions,
        vec![
            SeriesMetadataSuggestion {
                id: akira,
                description: Some("Neo-Tokyo, 2019.".to_string()),
                authors: vec!["Katsuhiro Otomo".to_string()],
                start_year: Some(1982),
                min_age: Some(16),
                status: Some("ended".to_string()),
                total_volumes: Some(6),
                ..Default::default()
            },
            SeriesMetadataSuggestion {
                id: untagged,
                genres: vec!["Science-fiction".to_string()],
                ..Default::default()
            },
        ]
    );
    let sent = &prompts(&server).await[0];
    assert!(sent.contains("in English"));
    assert!(sent.contains("exact spelling: [\"Science-fiction\"]"));
    // The tagged series is not asked for its genres.
    assert!(sent.contains("\"missing\":[\"description\",\"authors\","));
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn a_suggested_age_respects_the_mature_floor(pool: PgPool) {
    let library = create_library(&pool).await;
    create_series(&pool, library, "Reference", &[MATURE_GENRE]).await;
    let series = create_series(&pool, library, "Berserk", &[]).await;
    answer_with(
        &pool,
        json!({ "suggestions": [{ "id": series, "genres": [MATURE_GENRE], "min_age": 12 }] }),
        json!({}),
    )
    .await;
    let suggestions = series_suggestions(&pool, vec![series]).await;
    assert_eq!(suggestions[0].min_age, Some(16));
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn a_complete_series_costs_no_request(pool: PgPool) {
    let library = create_library(&pool).await;
    let series = create_series(&pool, library, "Akira", &["Drame"]).await;
    sqlx::query(
        "UPDATE series SET description = 'd', authors = '{a}', publishers = '{p}', \
         start_year = 1982, min_age = 16, status = 'ended', total_volumes = 6 WHERE id = $1",
    )
    .bind(series)
    .execute(&pool)
    .await
    .unwrap();
    let server = answer_with(&pool, json!({}), json!({})).await;
    assert!(series_suggestions(&pool, vec![series]).await.is_empty());
    assert!(prompts(&server).await.is_empty());
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn books_never_get_an_isbn(pool: PgPool) {
    let library = create_library(&pool).await;
    let series = create_series(&pool, library, "Akira", &[]).await;
    let book: Uuid = sqlx::query_scalar(
        "INSERT INTO books (id, library_id, kind, title, series_id, author) \
         VALUES (gen_random_uuid(), $1, 'comic', 'Akira T02', $2, 'Otomo') RETURNING id",
    )
    .bind(library)
    .bind(series)
    .fetch_one(&pool)
    .await
    .unwrap();
    let server = answer_with(
        &pool,
        json!({ "suggestions": [{
            "id": book,
            "isbn": "978-2-7234-0000-0",
            "authors": ["Someone else"],
            "summary": "Tetsuo wakes up.",
            "publish_date": "1984-13",
            "language": "FR",
            "volume": 2
        }]}),
        json!({}),
    )
    .await;

    let Json(response) = suggest_book_metadata(State(test_state(pool.clone())), body(vec![book]))
        .await
        .unwrap();

    assert_eq!(
        response.suggestions,
        vec![BookMetadataSuggestion {
            id: book,
            summary: Some("Tetsuo wakes up.".to_string()),
            language: Some("fr".to_string()),
            volume: Some(2),
            ..Default::default()
        }]
    );
    let sent = &prompts(&server).await[0];
    assert!(sent.contains("\"missing\":[\"summary\",\"publish_date\",\"language\",\"volume\"]"));
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn rejects_bad_sizes_and_a_disabled_ai(pool: PgPool) {
    let state = test_state(pool.clone());
    for (ids, status) in [
        (vec![], StatusCode::BAD_REQUEST),
        (vec![Uuid::new_v4(); MAX_ITEMS + 1], StatusCode::BAD_REQUEST),
        (vec![Uuid::new_v4()], StatusCode::UNPROCESSABLE_ENTITY),
    ] {
        let series = suggest_series_metadata(State(state.clone()), body(ids.clone())).await;
        assert_eq!(series.unwrap_err().status, status);
        let books = suggest_book_metadata(State(state.clone()), body(ids)).await;
        assert_eq!(books.unwrap_err().status, status);
    }
}

#[test]
fn partial_dates_name_a_real_day() {
    for date in ["1984", "1984-02", "1984-02-29"] {
        assert!(is_partial_date(date), "{date}");
    }
    for date in ["", "84", "1984-13", "1983-02-29", "le 3 mai"] {
        assert!(!is_partial_date(date), "{date}");
    }
}
