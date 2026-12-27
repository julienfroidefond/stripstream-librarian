//! Integration tests for browsing and setting minimum ages.

use axum::http::StatusCode;
use stripstream_core::min_age::MATURE_GENRE;

use super::*;
use crate::state::test_state;

async fn create_library(pool: &PgPool, name: &str) -> Uuid {
    sqlx::query_scalar(
        "INSERT INTO libraries (id, name, root_path) \
         VALUES (gen_random_uuid(), $1, $2) RETURNING id",
    )
    .bind(name)
    .bind(format!("/libraries/{name}-{}", Uuid::new_v4()))
    .fetch_one(pool)
    .await
    .unwrap()
}

async fn create_series(
    pool: &PgPool,
    library_id: Uuid,
    name: &str,
    min_age: Option<i32>,
    genres: &[&str],
) -> Uuid {
    sqlx::query_scalar(
        "INSERT INTO series (id, library_id, name, min_age, genres) \
         VALUES (gen_random_uuid(), $1, $2, $3, $4) RETURNING id",
    )
    .bind(library_id)
    .bind(name)
    .bind(min_age)
    .bind(genres.iter().map(|g| g.to_string()).collect::<Vec<_>>())
    .fetch_one(pool)
    .await
    .unwrap()
}

async fn browse(state: &AppState, query: AgeBrowseQuery) -> AgeBrowsePage {
    browse_ages(State(state.clone()), Query(query))
        .await
        .unwrap()
        .0
}

fn names(page: &AgeBrowsePage) -> Vec<&str> {
    page.items.iter().map(|item| item.name.as_str()).collect()
}

fn ages(page: &AgeBrowsePage) -> Vec<(i32, i64)> {
    let ages = page.facets.ages.iter();
    ages.map(|age| (age.min_age, age.series_count)).collect()
}

async fn assign(
    state: &AppState,
    series_ids: Vec<Uuid>,
    min_age: Option<i32>,
) -> Result<Vec<AssignedAge>, ApiError> {
    let body = AssignAgeRequest {
        series_ids,
        min_age,
    };
    assign_age(State(state.clone()), Json(body))
        .await
        .map(|Json(series)| series)
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn browse_filters_by_exact_age_and_counts_the_scope(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "manga").await;
    let other = create_library(&pool, "bd").await;
    create_series(&pool, library, "Yotsuba", Some(0), &[]).await;
    create_series(&pool, library, "Naruto", Some(12), &[]).await;
    create_series(&pool, library, "Élan", None, &[]).await;
    create_series(&pool, other, "Tintin", Some(0), &[]).await;

    let everything = browse(&state, AgeBrowseQuery::default()).await;
    assert_eq!(everything.total, 4);
    assert_eq!(ages(&everything), vec![(0, 2), (12, 1)]);
    assert_eq!(everything.facets.no_min_age, 1);
    assert_eq!(everything.facets.total, 4);

    // 0 is an age, not "no age".
    let all_ages = browse(
        &state,
        AgeBrowseQuery {
            min_age: Some(0),
            library_id: Some(library),
            ..Default::default()
        },
    )
    .await;
    assert_eq!(names(&all_ages), vec!["Yotsuba"]);
    assert_eq!(ages(&all_ages), vec![(0, 1), (12, 1)]);
    assert_eq!(all_ages.facets.total, 3);

    let unrated = browse(
        &state,
        AgeBrowseQuery {
            no_min_age: true,
            q: Some(" elan ".to_string()),
            ..Default::default()
        },
    )
    .await;
    assert_eq!(names(&unrated), vec!["Élan"]);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn browse_pages_keep_the_total(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "manga").await;
    for name in ["A", "B", "C"] {
        create_series(&pool, library, name, None, &[]).await;
    }
    let second = browse(
        &state,
        AgeBrowseQuery {
            page: Some(2),
            limit: Some(2),
            ..Default::default()
        },
    )
    .await;
    assert_eq!(names(&second), vec!["C"]);
    assert_eq!(second.total, 3);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn assign_reports_the_stored_age(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "manga").await;
    let plain = create_series(&pool, library, "Plain", Some(16), &[]).await;
    let mature = create_series(&pool, library, "Mature", None, &[MATURE_GENRE]).await;
    let untouched = create_series(&pool, library, "Untouched", Some(6), &[]).await;

    let stored = assign(&state, vec![plain, mature, Uuid::new_v4()], Some(12))
        .await
        .unwrap();
    let of = |stored: &[AssignedAge], id| {
        let found = stored.iter().find(|series| series.series_id == id);
        found.map(|series| series.min_age)
    };
    assert_eq!(stored.len(), 2, "unknown ids are omitted");
    assert_eq!(of(&stored, plain), Some(Some(12)));
    assert_eq!(of(&stored, mature), Some(Some(16)), "mature floor");

    let cleared = assign(&state, vec![plain], None).await.unwrap();
    assert_eq!(of(&cleared, plain), Some(None));

    let kept: Option<i32> = sqlx::query_scalar("SELECT min_age FROM series WHERE id = $1")
        .bind(untouched)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(kept, Some(6));
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn assign_rejects_invalid_requests(pool: PgPool) {
    let state = test_state(pool.clone());
    let one = || vec![Uuid::new_v4()];
    for (ids, age) in [
        (vec![], Some(12)),
        (vec![Uuid::new_v4(); MAX_ASSIGN_IDS + 1], Some(12)),
        (one(), Some(-1)),
        (one(), Some(101)),
    ] {
        let error = assign(&state, ids, age).await.err().unwrap();
        assert_eq!(error.status, StatusCode::BAD_REQUEST);
    }
}
