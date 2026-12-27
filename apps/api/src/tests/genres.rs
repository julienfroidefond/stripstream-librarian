//! Integration tests for the `genres` module.
//!
//! Handlers are called directly with the shared `test_state` helper, backed by
//! an ephemeral Postgres provisioned by `#[sqlx::test]`. This exercises the real
//! array SQL (`array_replace`, `array_remove`, `array_append`, `unnest`) and the
//! untagged-series listing without starting an HTTP server.
//!
//! No production fix is included: every assertion locks current behaviour.

use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use serde_json::{json, Value};
use sqlx::PgPool;
use uuid::Uuid;

use stripstream_core::min_age::MATURE_GENRE;

use super::*;
use crate::series::SeriesItem;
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

fn path(name: &str) -> Path<String> {
    Path(name.to_string())
}

fn list_query(library_id: Option<Uuid>) -> Query<ListGenresQuery> {
    Query(ListGenresQuery { library_id })
}

fn untagged_query(library_id: Option<Uuid>) -> Query<UntaggedSeriesQuery> {
    Query(UntaggedSeriesQuery {
        library_id,
        q: None,
    })
}

fn untagged_query_q(library_id: Option<Uuid>, q: &str) -> Query<UntaggedSeriesQuery> {
    Query(UntaggedSeriesQuery {
        library_id,
        q: Some(q.to_string()),
    })
}

fn rename_body(new_name: &str) -> Json<RenameGenreRequest> {
    Json(RenameGenreRequest {
        new_name: new_name.to_string(),
    })
}

fn assign_body(genre: &str, series_ids: Vec<Uuid>) -> Json<AssignGenreRequest> {
    Json(AssignGenreRequest {
        genre: genre.to_string(),
        series_ids,
    })
}

fn count_for(genres: &[GenreDto], name: &str) -> Option<i64> {
    genres
        .iter()
        .find(|g| g.name == name)
        .map(|g| g.series_count)
}

// ---------------------------------------------------------------------------
// Seed helpers
// ---------------------------------------------------------------------------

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

async fn genres_of(pool: &PgPool, series_id: Uuid) -> Vec<String> {
    sqlx::query_scalar("SELECT genres FROM series WHERE id = $1")
        .bind(series_id)
        .fetch_one(pool)
        .await
        .unwrap()
}

async fn set_series_updated_at(pool: &PgPool, series_id: Uuid, timestamp: &str) {
    sqlx::query("UPDATE series SET updated_at = $1::timestamptz WHERE id = $2")
        .bind(timestamp)
        .bind(series_id)
        .execute(pool)
        .await
        .unwrap();
}

async fn updated_at_of(pool: &PgPool, series_id: Uuid) -> DateTime<Utc> {
    sqlx::query_scalar("SELECT updated_at FROM series WHERE id = $1")
        .bind(series_id)
        .fetch_one(pool)
        .await
        .unwrap()
}

async fn min_age_of(pool: &PgPool, series_id: Uuid) -> Option<i32> {
    sqlx::query_scalar("SELECT min_age FROM series WHERE id = $1")
        .bind(series_id)
        .fetch_one(pool)
        .await
        .unwrap()
}

async fn set_min_age(pool: &PgPool, series_id: Uuid, min_age: Option<i32>) {
    sqlx::query("UPDATE series SET min_age = $2 WHERE id = $1")
        .bind(series_id)
        .bind(min_age)
        .execute(pool)
        .await
        .unwrap();
}

async fn create_book(
    pool: &PgPool,
    library_id: Uuid,
    series_id: Uuid,
    title: &str,
    volume: Option<i32>,
    volume_type: &str,
) -> Uuid {
    sqlx::query_scalar(
        "INSERT INTO books \
             (id, library_id, kind, title, series_id, volume, volume_type, authors, page_count) \
         VALUES (gen_random_uuid(), $1, 'comic', $2, $3, $4, $5, '{}', 10) RETURNING id",
    )
    .bind(library_id)
    .bind(title)
    .bind(series_id)
    .bind(volume)
    .bind(volume_type)
    .fetch_one(pool)
    .await
    .unwrap()
}

// ---------------------------------------------------------------------------
// list_genres
// ---------------------------------------------------------------------------

#[sqlx::test(migrations = "../../infra/migrations")]
async fn list_genres_empty_database_returns_empty(pool: PgPool) {
    let state = test_state(pool);

    let Json(genres) = list_genres(State(state), list_query(None)).await.unwrap();

    assert!(genres.is_empty());
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn list_genres_counts_series_per_genre(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    create_series(&pool, library, "S1", &["Action", "Drama"]).await;
    create_series(&pool, library, "S2", &["Action"]).await;

    let Json(genres) = list_genres(State(state), list_query(None)).await.unwrap();

    assert_eq!(count_for(&genres, "Action"), Some(2));
    assert_eq!(count_for(&genres, "Drama"), Some(1));
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn list_genres_orders_names_alphabetically(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    create_series(&pool, library, "S2", &["Gamma"]).await;
    create_series(&pool, library, "S1", &["Alpha"]).await;
    create_series(&pool, library, "S3", &["Beta"]).await;

    let Json(genres) = list_genres(State(state), list_query(None)).await.unwrap();

    let names: Vec<&str> = genres.iter().map(|g| g.name.as_str()).collect();
    assert_eq!(names, vec!["Alpha", "Beta", "Gamma"]);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn list_genres_filters_by_library(pool: PgPool) {
    let state = test_state(pool.clone());
    let first = create_library(&pool, "first").await;
    let second = create_library(&pool, "second").await;
    create_series(&pool, first, "S1", &["Action"]).await;
    create_series(&pool, second, "S2", &["Action", "Drama"]).await;

    let Json(genres) = list_genres(State(state), list_query(Some(first)))
        .await
        .unwrap();

    assert_eq!(count_for(&genres, "Action"), Some(1));
    assert_eq!(count_for(&genres, "Drama"), None);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn list_genres_unknown_library_returns_empty(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    create_series(&pool, library, "S1", &["Action"]).await;

    let Json(genres) = list_genres(State(state), list_query(Some(Uuid::new_v4())))
        .await
        .unwrap();

    assert!(genres.is_empty());
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn list_genres_counts_series_once_with_multiple_books(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1", &["Action"]).await;
    create_book(&pool, library, series, "v1", Some(1), "regular").await;
    create_book(&pool, library, series, "v2", Some(2), "regular").await;
    create_book(&pool, library, series, "v3", Some(3), "regular").await;

    let Json(genres) = list_genres(State(state), list_query(None)).await.unwrap();

    assert_eq!(count_for(&genres, "Action"), Some(1));
}

// ---------------------------------------------------------------------------
// rename_genre
// ---------------------------------------------------------------------------

#[sqlx::test(migrations = "../../infra/migrations")]
async fn rename_genre_replaces_across_all_series_and_bumps_updated_at(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let first = create_series(&pool, library, "S1", &["Action"]).await;
    let second = create_series(&pool, library, "S2", &["Action", "Drama"]).await;
    set_series_updated_at(&pool, first, "2000-01-01T00:00:00Z").await;
    set_series_updated_at(&pool, second, "2000-01-01T00:00:00Z").await;
    let old: DateTime<Utc> = "2000-01-01T00:00:00Z".parse().unwrap();

    let Json(res): Json<Value> =
        rename_genre(State(state), path("Action"), rename_body("Aventure"))
            .await
            .unwrap();

    assert_eq!(res, json!({ "ok": true }));
    assert_eq!(genres_of(&pool, first).await, vec!["Aventure"]);
    assert_eq!(genres_of(&pool, second).await, vec!["Aventure", "Drama"]);
    assert!(updated_at_of(&pool, first).await > old);
    assert!(updated_at_of(&pool, second).await > old);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn rename_genre_trims_new_name(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1", &["Action"]).await;

    let _ = rename_genre(State(state), path("Action"), rename_body("  Aventure  "))
        .await
        .unwrap();

    assert_eq!(genres_of(&pool, series).await, vec!["Aventure"]);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn rename_genre_rejects_blank_name(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1", &["Action"]).await;

    let err = expect_err(rename_genre(State(state), path("Action"), rename_body("   ")).await);

    assert_eq!(err.status, StatusCode::BAD_REQUEST);
    assert_eq!(err.message, "genre name cannot be empty");
    assert_eq!(genres_of(&pool, series).await, vec!["Action"]);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn rename_genre_leaves_other_series_untouched(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let targeted = create_series(&pool, library, "S1", &["Action"]).await;
    let other = create_series(&pool, library, "S2", &["Drama"]).await;

    let _ = rename_genre(State(state), path("Action"), rename_body("Aventure"))
        .await
        .unwrap();

    assert_eq!(genres_of(&pool, targeted).await, vec!["Aventure"]);
    assert_eq!(genres_of(&pool, other).await, vec!["Drama"]);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn rename_genre_unknown_is_noop(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1", &["Action"]).await;

    let Json(res): Json<Value> = rename_genre(State(state), path("Nope"), rename_body("Aventure"))
        .await
        .unwrap();

    assert_eq!(res, json!({ "ok": true }));
    assert_eq!(genres_of(&pool, series).await, vec!["Action"]);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn rename_genre_merge_deduplicates(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1", &["Action", "Aventure"]).await;

    let _ = rename_genre(State(state), path("Aventure"), rename_body("Action"))
        .await
        .unwrap();

    assert_eq!(genres_of(&pool, series).await, vec!["Action"]);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn rename_genre_is_case_sensitive(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1", &["Action"]).await;

    let _ = rename_genre(State(state), path("action"), rename_body("Aventure"))
        .await
        .unwrap();

    assert_eq!(genres_of(&pool, series).await, vec!["Action"]);
}

async fn create_user_blocking(pool: &PgPool, username: &str, genres: &[&str]) -> Uuid {
    let user: Uuid = sqlx::query_scalar("INSERT INTO users (username) VALUES ($1) RETURNING id")
        .bind(username)
        .fetch_one(pool)
        .await
        .unwrap();
    for g in genres {
        sqlx::query("INSERT INTO user_genre_restrictions (user_id, genre) VALUES ($1, $2)")
            .bind(user)
            .bind(g)
            .execute(pool)
            .await
            .unwrap();
    }
    user
}

async fn blocked_genres(pool: &PgPool, user: Uuid) -> Vec<String> {
    sqlx::query_scalar(
        "SELECT genre FROM user_genre_restrictions WHERE user_id = $1 ORDER BY genre",
    )
    .bind(user)
    .fetch_all(pool)
    .await
    .unwrap()
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn rename_genre_moves_user_restrictions(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    create_series(&pool, library, "S1", &["Mature"]).await;
    let reader = create_user_blocking(&pool, "reader", &["Mature", "Horror"]).await;

    let _ = rename_genre(State(state), path("Mature"), rename_body("Adult"))
        .await
        .unwrap();

    assert_eq!(blocked_genres(&pool, reader).await, vec!["Adult", "Horror"]);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn rename_genre_merge_keeps_single_restriction(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    create_series(&pool, library, "S1", &["Mature", "Adult"]).await;
    let both = create_user_blocking(&pool, "both", &["Mature", "Adult"]).await;
    let target_only = create_user_blocking(&pool, "target", &["Adult"]).await;

    let _ = rename_genre(State(state), path("Mature"), rename_body("Adult"))
        .await
        .unwrap();

    assert_eq!(blocked_genres(&pool, both).await, vec!["Adult"]);
    assert_eq!(blocked_genres(&pool, target_only).await, vec!["Adult"]);
}

// ---------------------------------------------------------------------------
// delete_genre
// ---------------------------------------------------------------------------

#[sqlx::test(migrations = "../../infra/migrations")]
async fn delete_genre_removes_from_all_series_and_bumps_updated_at(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let first = create_series(&pool, library, "S1", &["Action", "Drama"]).await;
    let second = create_series(&pool, library, "S2", &["Action"]).await;
    set_series_updated_at(&pool, first, "2000-01-01T00:00:00Z").await;
    set_series_updated_at(&pool, second, "2000-01-01T00:00:00Z").await;
    let old: DateTime<Utc> = "2000-01-01T00:00:00Z".parse().unwrap();

    let Json(res): Json<Value> = delete_genre(State(state), path("Action")).await.unwrap();

    assert_eq!(res, json!({ "ok": true }));
    assert_eq!(genres_of(&pool, first).await, vec!["Drama"]);
    assert!(genres_of(&pool, second).await.is_empty());
    assert!(updated_at_of(&pool, first).await > old);
    assert!(updated_at_of(&pool, second).await > old);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn delete_genre_unknown_is_noop(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1", &["Action"]).await;

    let Json(res): Json<Value> = delete_genre(State(state), path("Nope")).await.unwrap();

    assert_eq!(res, json!({ "ok": true }));
    assert_eq!(genres_of(&pool, series).await, vec!["Action"]);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn delete_genre_is_case_sensitive(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1", &["Action"]).await;

    let _ = delete_genre(State(state), path("action")).await.unwrap();

    assert_eq!(genres_of(&pool, series).await, vec!["Action"]);
}

// ---------------------------------------------------------------------------
// unassign_genre
// ---------------------------------------------------------------------------

#[sqlx::test(migrations = "../../infra/migrations")]
async fn unassign_genre_only_touches_targeted_series(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let targeted = create_series(&pool, library, "S1", &["Action", "Drama"]).await;
    let untagged = create_series(&pool, library, "S2", &["Drama"]).await;
    let other = create_series(&pool, library, "S3", &["Action"]).await;
    set_series_updated_at(&pool, targeted, "2000-01-01T00:00:00Z").await;
    set_series_updated_at(&pool, untagged, "2000-01-01T00:00:00Z").await;
    let old: DateTime<Utc> = "2000-01-01T00:00:00Z".parse().unwrap();

    let Json(res): Json<Value> = unassign_genre(
        State(state),
        assign_body("Action", vec![targeted, untagged, Uuid::new_v4()]),
    )
    .await
    .unwrap();

    assert_eq!(res, json!({ "ok": true }));
    assert_eq!(genres_of(&pool, targeted).await, vec!["Drama"]);
    assert_eq!(genres_of(&pool, untagged).await, vec!["Drama"]);
    assert_eq!(genres_of(&pool, other).await, vec!["Action"]);
    assert!(updated_at_of(&pool, targeted).await > old);
    assert_eq!(updated_at_of(&pool, untagged).await, old);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn unassign_genre_rejects_empty_input(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1", &["Action"]).await;

    for body in [assign_body("", vec![series]), assign_body("Action", vec![])] {
        let err = expect_err(unassign_genre(State(state.clone()), body).await);
        assert_eq!(err.status, StatusCode::BAD_REQUEST);
    }
    assert_eq!(genres_of(&pool, series).await, vec!["Action"]);
}

// ---------------------------------------------------------------------------
// assign_genre
// ---------------------------------------------------------------------------

#[sqlx::test(migrations = "../../infra/migrations")]
async fn assign_genre_appends_only_to_targeted_series(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let targeted = create_series(&pool, library, "S1", &[]).await;
    let other = create_series(&pool, library, "S2", &[]).await;

    let Json(res): Json<Value> = assign_genre(State(state), assign_body("Action", vec![targeted]))
        .await
        .unwrap();

    assert_eq!(res, json!({ "ok": true }));
    assert_eq!(genres_of(&pool, targeted).await, vec!["Action"]);
    assert!(genres_of(&pool, other).await.is_empty());
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn assign_genre_is_idempotent_and_trims(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1", &["Action"]).await;
    set_series_updated_at(&pool, series, "2000-01-01T00:00:00Z").await;
    let old: DateTime<Utc> = "2000-01-01T00:00:00Z".parse().unwrap();

    let _ = assign_genre(State(state), assign_body(" Action ", vec![series]))
        .await
        .unwrap();

    assert_eq!(genres_of(&pool, series).await, vec!["Action"]);
    assert!(updated_at_of(&pool, series).await > old);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn assign_genre_rejects_blank_genre(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1", &[]).await;

    let err = expect_err(assign_genre(State(state), assign_body("   ", vec![series])).await);

    assert_eq!(err.status, StatusCode::BAD_REQUEST);
    assert_eq!(err.message, "genre cannot be empty");
    assert!(genres_of(&pool, series).await.is_empty());
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn assign_genre_rejects_empty_series_ids(pool: PgPool) {
    let state = test_state(pool);

    let err = expect_err(assign_genre(State(state), assign_body("Action", vec![])).await);

    assert_eq!(err.status, StatusCode::BAD_REQUEST);
    assert_eq!(err.message, "series_ids cannot be empty");
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn assign_genre_unknown_series_is_noop(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1", &[]).await;

    let Json(res): Json<Value> = assign_genre(
        State(state),
        assign_body("Action", vec![series, Uuid::new_v4()]),
    )
    .await
    .unwrap();

    assert_eq!(res, json!({ "ok": true }));
    assert_eq!(genres_of(&pool, series).await, vec!["Action"]);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn assign_genre_mature_raises_the_min_age(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1", &[]).await;
    set_min_age(&pool, series, Some(12)).await;

    let _ = assign_genre(State(state), assign_body(MATURE_GENRE, vec![series]))
        .await
        .unwrap();

    assert_eq!(genres_of(&pool, series).await, vec![MATURE_GENRE]);
    assert_eq!(
        min_age_of(&pool, series).await,
        Some(16),
        "tagging a series mature raises its age to the floor"
    );
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn rename_genre_into_mature_raises_the_min_age(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1", &["Action"]).await;
    set_min_age(&pool, series, Some(6)).await;

    let _ = rename_genre(State(state), path("Action"), rename_body(MATURE_GENRE))
        .await
        .unwrap();

    assert_eq!(genres_of(&pool, series).await, vec![MATURE_GENRE]);
    assert_eq!(min_age_of(&pool, series).await, Some(16));
}

// ---------------------------------------------------------------------------
// untagged_series
// ---------------------------------------------------------------------------

#[sqlx::test(migrations = "../../infra/migrations")]
async fn untagged_series_returns_only_series_without_genres(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    create_series(&pool, library, "Tagged", &["Action"]).await;
    let untagged = create_series(&pool, library, "Untagged", &[]).await;

    let Json(items) = untagged_series(State(state), untagged_query(None))
        .await
        .unwrap();

    assert_eq!(items.len(), 1);
    assert_eq!(items[0].series_id, untagged);
    assert_eq!(items[0].name, "Untagged");
    assert!(items[0].genres.is_empty());
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn untagged_series_orders_by_lowercased_name(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    create_series(&pool, library, "beta", &[]).await;
    create_series(&pool, library, "Alpha", &[]).await;
    create_series(&pool, library, "gamma", &[]).await;

    let Json(items) = untagged_series(State(state), untagged_query(None))
        .await
        .unwrap();

    let names: Vec<&str> = items.iter().map(|i| i.name.as_str()).collect();
    assert_eq!(names, vec!["Alpha", "beta", "gamma"]);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn untagged_series_filters_by_library(pool: PgPool) {
    let state = test_state(pool.clone());
    let first = create_library(&pool, "first").await;
    let second = create_library(&pool, "second").await;
    let in_first = create_series(&pool, first, "A", &[]).await;
    create_series(&pool, second, "B", &[]).await;

    let Json(items) = untagged_series(State(state), untagged_query(Some(first)))
        .await
        .unwrap();

    assert_eq!(items.len(), 1);
    assert_eq!(items[0].series_id, in_first);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn untagged_series_counts_books_and_picks_first_regular_volume(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1", &[]).await;
    let integral = create_book(&pool, library, series, "Integral", None, "integral").await;
    let regular = create_book(&pool, library, series, "Vol 1", Some(1), "regular").await;

    let Json(items) = untagged_series(State(state), untagged_query(None))
        .await
        .unwrap();

    assert_eq!(items.len(), 1);
    assert_eq!(items[0].book_count, 2);
    assert_eq!(items[0].first_book_id, Some(regular));
    assert_ne!(items[0].first_book_id, Some(integral));
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn untagged_series_without_books_has_zero_count_and_no_first_book(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    create_series(&pool, library, "Empty", &[]).await;

    let Json(items) = untagged_series(State(state), untagged_query(None))
        .await
        .unwrap();

    assert_eq!(items.len(), 1);
    assert_eq!(items[0].book_count, 0);
    assert_eq!(items[0].first_book_id, None);
    assert_eq!(items[0].first_book_updated_at, None);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn untagged_series_returns_placeholder_fields(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    create_series(&pool, library, "S1", &[]).await;

    let Json(items) = untagged_series(State(state), untagged_query(None))
        .await
        .unwrap();

    let item: &SeriesItem = &items[0];
    assert_eq!(item.books_read_count, 0);
    assert_eq!(item.missing_count, None);
    assert_eq!(item.metadata_provider, None);
    assert_eq!(item.anilist_id, None);
    assert_eq!(item.anilist_url, None);
    assert_eq!(item.user_rating, None);
    assert_eq!(item.community_score, None);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn untagged_series_unknown_library_returns_empty(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    create_series(&pool, library, "S1", &[]).await;

    let Json(items) = untagged_series(State(state), untagged_query(Some(Uuid::new_v4())))
        .await
        .unwrap();

    assert!(items.is_empty());
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn untagged_series_q_is_accent_insensitive(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let matched = create_series(&pool, library, "Astérix", &[]).await;
    create_series(&pool, library, "Tintin", &[]).await;
    create_series(&pool, library, "Astérix le Gaulois", &["Action"]).await;

    let Json(items) = untagged_series(State(state), untagged_query_q(Some(library), "asterix"))
        .await
        .unwrap();

    assert_eq!(items.len(), 1);
    assert_eq!(items[0].series_id, matched);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn untagged_series_q_accepts_accented_query(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let matched = create_series(&pool, library, "Asterix", &[]).await;
    create_series(&pool, library, "Tintin", &[]).await;

    let Json(items) = untagged_series(State(state), untagged_query_q(Some(library), "astérix"))
        .await
        .unwrap();

    assert_eq!(items.len(), 1);
    assert_eq!(items[0].series_id, matched);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn untagged_series_q_respects_library_filter(pool: PgPool) {
    let state = test_state(pool.clone());
    let first = create_library(&pool, "first").await;
    let second = create_library(&pool, "second").await;
    let in_first = create_series(&pool, first, "Astérix", &[]).await;
    create_series(&pool, second, "Astérix", &[]).await;

    let Json(items) = untagged_series(State(state), untagged_query_q(Some(first), "asterix"))
        .await
        .unwrap();

    assert_eq!(items.len(), 1);
    assert_eq!(items[0].series_id, in_first);
}
