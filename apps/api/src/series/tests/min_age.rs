//! Tests for `PUT /series/{series_id}/min-age`.

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use sqlx::PgPool;
use uuid::Uuid;

use stripstream_core::min_age::MATURE_GENRE;

use crate::error::ApiError;
use crate::series::min_age::{set_series_min_age, SetSeriesMinAgeRequest};
use crate::state::test_state;

fn expect_err<T>(result: Result<T, ApiError>) -> ApiError {
    match result {
        Ok(_) => panic!("expected an error result"),
        Err(err) => err,
    }
}

fn body(min_age: Option<i32>) -> Json<SetSeriesMinAgeRequest> {
    Json(SetSeriesMinAgeRequest { min_age })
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

async fn create_series(pool: &PgPool, library_id: Uuid, genres: &[&str]) -> Uuid {
    let genres: Vec<String> = genres.iter().map(|genre| genre.to_string()).collect();
    sqlx::query_scalar(
        "INSERT INTO series (id, library_id, name, genres) \
         VALUES (gen_random_uuid(), $1, 'S1', $2) RETURNING id",
    )
    .bind(library_id)
    .bind(genres)
    .fetch_one(pool)
    .await
    .unwrap()
}

async fn stored_min_age(pool: &PgPool, series_id: Uuid) -> Option<i32> {
    sqlx::query_scalar("SELECT min_age FROM series WHERE id = $1")
        .bind(series_id)
        .fetch_one(pool)
        .await
        .unwrap()
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn set_min_age_persists_and_returns_the_stored_value(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, &["⚔️ Action"]).await;

    let Json(res) = set_series_min_age(State(state.clone()), Path(series), body(Some(12)))
        .await
        .unwrap();
    assert_eq!(res.min_age, Some(12));
    assert_eq!(stored_min_age(&pool, series).await, Some(12));

    let Json(cleared) = set_series_min_age(State(state), Path(series), body(None))
        .await
        .unwrap();
    assert_eq!(cleared.min_age, None);
    assert_eq!(stored_min_age(&pool, series).await, None);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn set_min_age_applies_the_mature_floor(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, &[MATURE_GENRE]).await;

    let Json(res) = set_series_min_age(State(state.clone()), Path(series), body(Some(12)))
        .await
        .unwrap();
    assert_eq!(res.min_age, Some(16));
    assert_eq!(stored_min_age(&pool, series).await, Some(16));

    // Clearing a mature series cannot drop it below the floor either.
    let Json(cleared) = set_series_min_age(State(state), Path(series), body(None))
        .await
        .unwrap();
    assert_eq!(cleared.min_age, Some(16));
    assert_eq!(stored_min_age(&pool, series).await, Some(16));
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn set_min_age_rejects_out_of_range_values(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, &[]).await;

    for invalid in [-1, 101] {
        let err = expect_err(
            set_series_min_age(State(state.clone()), Path(series), body(Some(invalid))).await,
        );
        assert_eq!(err.status, StatusCode::BAD_REQUEST);
        assert_eq!(err.message, "min_age must be between 0 and 100");
    }
    assert_eq!(stored_min_age(&pool, series).await, None);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn set_min_age_unknown_series_is_not_found(pool: PgPool) {
    let state = test_state(pool);

    let err =
        expect_err(set_series_min_age(State(state), Path(Uuid::new_v4()), body(Some(12))).await);

    assert_eq!(err.status, StatusCode::NOT_FOUND);
    assert_eq!(err.message, "series not found");
}
