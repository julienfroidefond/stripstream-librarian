//! Tests for lock sanitization on `PATCH /series/{series_id}`.
//!
//! The metadata policy only reads a fixed set of lock keys as strict booleans.
//! Any other key (locks left by older UI versions) must never be persisted.

use axum::extract::{Path, State};
use axum::Json;
use serde_json::json;
use uuid::Uuid;

use stripstream_core::min_age::MATURE_GENRE;

use crate::series::update::{update_series_by_id, UpdateSeriesRequest};
use crate::state::test_state;

async fn create_test_library(pool: &sqlx::PgPool, name: &str) -> Uuid {
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO libraries (id, name, root_path) VALUES ($1, $2, $3)")
        .bind(id)
        .bind(name)
        .bind(format!("/libraries/{name}"))
        .execute(pool)
        .await
        .unwrap();
    id
}

async fn create_test_series(pool: &sqlx::PgPool, library_id: Uuid, name: &str) -> Uuid {
    sqlx::query_scalar(
        "INSERT INTO series (id, library_id, name, created_at, updated_at) \
         VALUES (gen_random_uuid(), $1, $2, NOW(), NOW()) RETURNING id",
    )
    .bind(library_id)
    .bind(name)
    .fetch_one(pool)
    .await
    .unwrap()
}

fn request(locked_fields: Option<serde_json::Value>) -> UpdateSeriesRequest {
    UpdateSeriesRequest {
        new_name: "Berserk".to_string(),
        authors: vec![],
        genres: vec![],
        author: None,
        language: None,
        description: Some("A dark fantasy".to_string()),
        publishers: vec![],
        start_year: None,
        min_age: None,
        total_volumes: None,
        status: None,
        locked_fields,
    }
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn update_series_persists_min_age(pool: sqlx::PgPool) {
    let state = test_state(pool.clone());
    let library_id = create_test_library(&pool, "series_min_age").await;
    let series_id = create_test_series(&pool, library_id, "Berserk").await;

    let mut body = request(None);
    body.min_age = Some(16);
    let _ = update_series_by_id(State(state.clone()), None, Path(series_id), Json(body))
        .await
        .unwrap();

    let stored: Option<i32> = sqlx::query_scalar("SELECT min_age FROM series WHERE id = $1")
        .bind(series_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(stored, Some(16));

    // An explicit null clears the field (the backoffice sends the whole form).
    let mut cleared = request(None);
    cleared.min_age = None;
    let _ = update_series_by_id(State(state), None, Path(series_id), Json(cleared))
        .await
        .unwrap();

    let stored: Option<i32> = sqlx::query_scalar("SELECT min_age FROM series WHERE id = $1")
        .bind(series_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(stored, None);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn update_series_without_propagation_leaves_books_untouched(pool: sqlx::PgPool) {
    let state = test_state(pool.clone());
    let library_id = create_test_library(&pool, "series_no_propagation").await;
    let series_id = create_test_series(&pool, library_id, "Berserk").await;

    let mut book_ids = Vec::new();
    for (title, volume) in [("Berserk T1", 1), ("Berserk T2", 2)] {
        let id = sqlx::query_scalar::<_, Uuid>(
            "INSERT INTO books (id, library_id, title, kind, format, series_id, volume, volume_type, author, language, updated_at) \
             VALUES (gen_random_uuid(), $1, $2, 'comic', 'cbz', $3, $4, 'regular', 'Old Author', 'fr', NOW() - INTERVAL '1 day') \
             RETURNING id",
        )
        .bind(library_id)
        .bind(title)
        .bind(series_id)
        .bind(volume)
        .fetch_one(&pool)
        .await
        .unwrap();
        book_ids.push(id);
    }

    let before: Vec<(String, chrono::DateTime<chrono::Utc>)> =
        sqlx::query_as("SELECT author, updated_at FROM books WHERE series_id = $1 ORDER BY volume")
            .bind(series_id)
            .fetch_all(&pool)
            .await
            .unwrap();

    // No `author` / `language` in the body: the series metadata changes, the
    // books must not be rewritten (no `updated_at` bump, no reordering).
    let mut body = request(None);
    body.min_age = Some(16);
    let response = update_series_by_id(State(state), None, Path(series_id), Json(body))
        .await
        .unwrap()
        .0;

    assert_eq!(response.updated, 0, "no book was rewritten");

    let after: Vec<(String, chrono::DateTime<chrono::Utc>)> =
        sqlx::query_as("SELECT author, updated_at FROM books WHERE series_id = $1 ORDER BY volume")
            .bind(series_id)
            .fetch_all(&pool)
            .await
            .unwrap();

    assert_eq!(before, after, "books are left exactly as they were");

    let stored: Option<i32> = sqlx::query_scalar("SELECT min_age FROM series WHERE id = $1")
        .bind(series_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(stored, Some(16), "the series row is still updated");
    assert_eq!(book_ids.len(), 2);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn update_series_propagates_author_when_requested(pool: sqlx::PgPool) {
    let state = test_state(pool.clone());
    let library_id = create_test_library(&pool, "series_propagation").await;
    let series_id = create_test_series(&pool, library_id, "Berserk").await;

    let book_id = sqlx::query_scalar::<_, Uuid>(
        "INSERT INTO books (id, library_id, title, kind, format, series_id, volume, volume_type, author, language, updated_at) \
         VALUES (gen_random_uuid(), $1, 'Berserk T1', 'comic', 'cbz', $2, 1, 'regular', 'Old Author', 'fr', NOW() - INTERVAL '1 day') \
         RETURNING id",
    )
    .bind(library_id)
    .bind(series_id)
    .fetch_one(&pool)
    .await
    .unwrap();

    let mut body = request(None);
    body.author = Some(Some("Kentaro Miura".to_string()));
    let response = update_series_by_id(State(state), None, Path(series_id), Json(body))
        .await
        .unwrap()
        .0;

    assert_eq!(response.updated, 1);

    let (author, language): (String, String) =
        sqlx::query_as("SELECT author, language FROM books WHERE id = $1")
            .bind(book_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(author, "Kentaro Miura");
    assert_eq!(language, "fr", "the untouched column keeps its value");
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn update_series_sanitizes_locked_fields(pool: sqlx::PgPool) {
    let state = test_state(pool.clone());
    let library_id = create_test_library(&pool, "series_locks").await;
    let series_id = create_test_series(&pool, library_id, "Berserk").await;

    let locked_fields = json!({
        "description": true,
        "cover_url": true,
        "authors": "true",
        "publishers": 1,
        "genres": true,
        "title": true,
        "series": true,
        "status": false,
    });

    let _ = update_series_by_id(
        State(state),
        None,
        Path(series_id),
        Json(request(Some(locked_fields))),
    )
    .await
    .unwrap();

    let stored: serde_json::Value =
        sqlx::query_scalar("SELECT locked_fields FROM series WHERE id = $1")
            .bind(series_id)
            .fetch_one(&pool)
            .await
            .unwrap();

    assert_eq!(
        stored,
        json!({"description": true, "cover_url": true}),
        "unknown keys, non-booleans and false values are dropped before the write"
    );
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn update_series_without_locked_fields_clears_them(pool: sqlx::PgPool) {
    let state = test_state(pool.clone());
    let library_id = create_test_library(&pool, "series_locks_absent").await;
    let series_id = create_test_series(&pool, library_id, "Berserk").await;

    sqlx::query("UPDATE series SET locked_fields = $1 WHERE id = $2")
        .bind(json!({"description": true}))
        .bind(series_id)
        .execute(&pool)
        .await
        .unwrap();

    let _ = update_series_by_id(State(state), None, Path(series_id), Json(request(None)))
        .await
        .unwrap();

    let stored: serde_json::Value =
        sqlx::query_scalar("SELECT locked_fields FROM series WHERE id = $1")
            .bind(series_id)
            .fetch_one(&pool)
            .await
            .unwrap();

    assert_eq!(
        stored,
        json!({}),
        "the existing PATCH contract treats an absent locked_fields as an empty map"
    );
}

/// `PATCH` request carrying genres and an age, everything else as in
/// [`request`].
fn mature_request(genres: &[&str], min_age: Option<i32>) -> UpdateSeriesRequest {
    let mut body = request(None);
    body.genres = genres.iter().map(|genre| genre.to_string()).collect();
    body.min_age = min_age;
    body
}

async fn stored_min_age(pool: &sqlx::PgPool, series_id: Uuid) -> Option<i32> {
    sqlx::query_scalar("SELECT min_age FROM series WHERE id = $1")
        .bind(series_id)
        .fetch_one(pool)
        .await
        .unwrap()
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn update_series_raises_a_mature_age_to_the_floor(pool: sqlx::PgPool) {
    let state = test_state(pool.clone());
    let library_id = create_test_library(&pool, "series_mature_floor").await;
    let series_id = create_test_series(&pool, library_id, "Chainsaw Man").await;

    // BDTheque calls it "Ados - Adultes", which the sync parses as 12. The
    // mature tag outranks the provider label.
    let _ = update_series_by_id(
        State(state),
        None,
        Path(series_id),
        Json(mature_request(&[MATURE_GENRE], Some(12))),
    )
    .await
    .unwrap();

    assert_eq!(stored_min_age(&pool, series_id).await, Some(16));
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn update_series_never_clears_the_age_of_a_mature_series(pool: sqlx::PgPool) {
    let state = test_state(pool.clone());
    let library_id = create_test_library(&pool, "series_mature_clear").await;
    let series_id = create_test_series(&pool, library_id, "Chainsaw Man").await;

    let _ = update_series_by_id(
        State(state),
        None,
        Path(series_id),
        Json(mature_request(&[MATURE_GENRE], None)),
    )
    .await
    .unwrap();

    assert_eq!(
        stored_min_age(&pool, series_id).await,
        Some(16),
        "unknown age on a mature series means the floor, not 'visible to everyone'"
    );
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn update_series_keeps_an_explicit_adult_age(pool: sqlx::PgPool) {
    let state = test_state(pool.clone());
    let library_id = create_test_library(&pool, "series_mature_adult").await;
    let series_id = create_test_series(&pool, library_id, "Chainsaw Man").await;

    let _ = update_series_by_id(
        State(state),
        None,
        Path(series_id),
        Json(mature_request(&[MATURE_GENRE], Some(18))),
    )
    .await
    .unwrap();

    assert_eq!(stored_min_age(&pool, series_id).await, Some(18));
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn update_series_lowers_the_age_once_the_mature_tag_is_removed(pool: sqlx::PgPool) {
    let state = test_state(pool.clone());
    let library_id = create_test_library(&pool, "series_mature_removed").await;
    let series_id = create_test_series(&pool, library_id, "Chainsaw Man").await;

    sqlx::query("UPDATE series SET genres = ARRAY[$2], min_age = 16 WHERE id = $1")
        .bind(series_id)
        .bind(MATURE_GENRE)
        .execute(&pool)
        .await
        .unwrap();

    let _ = update_series_by_id(
        State(state),
        None,
        Path(series_id),
        Json(mature_request(&["😄 Comédie"], Some(12))),
    )
    .await
    .unwrap();

    assert_eq!(
        stored_min_age(&pool, series_id).await,
        Some(12),
        "the floor only exists while the tag is on the series"
    );
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn raw_writes_raise_the_age_of_a_mature_series(pool: sqlx::PgPool) {
    let library_id = create_test_library(&pool, "series_mature_trigger").await;

    // Insert path: an explicit age below the floor is raised.
    let series_id: Uuid = sqlx::query_scalar(
        "INSERT INTO series (id, library_id, name, genres, min_age, created_at, updated_at) \
         VALUES (gen_random_uuid(), $1, 'Chainsaw Man', ARRAY[$2], 12, NOW(), NOW()) RETURNING id",
    )
    .bind(library_id)
    .bind(MATURE_GENRE)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(stored_min_age(&pool, series_id).await, Some(16));

    // Update path: clearing the age keeps the floor (metadata sync, genre
    // assignment and rename all go through this trigger).
    sqlx::query("UPDATE series SET min_age = NULL WHERE id = $1")
        .bind(series_id)
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(stored_min_age(&pool, series_id).await, Some(16));

    sqlx::query("UPDATE series SET min_age = 6 WHERE id = $1")
        .bind(series_id)
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(stored_min_age(&pool, series_id).await, Some(16));

    // Removing the tag releases the floor.
    sqlx::query("UPDATE series SET genres = ARRAY['😄 Comédie'], min_age = 6 WHERE id = $1")
        .bind(series_id)
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(stored_min_age(&pool, series_id).await, Some(6));
}
