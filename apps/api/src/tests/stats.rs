//! Integration tests for the `stats` module.
//!
//! Handlers are called directly with the shared `test_state` helper, backed by
//! an ephemeral Postgres provisioned by `#[sqlx::test]`. This exercises the real
//! aggregation SQL (overview counters, per-period time series, per-user
//! scoping, reading overview JSON aggregation) without starting an HTTP
//! server.

use axum::{
    extract::{Extension, Path, Query, State},
    http::StatusCode,
    Json,
};
use chrono::{DateTime, Datelike, Duration, TimeZone, Utc};
use sqlx::PgPool;
use uuid::Uuid;

use super::*;
use crate::auth::AuthUser;
use crate::error::ApiError;
use crate::reading::progress::{update_reading_progress, UpdateReadingProgressRequest};
use crate::series::activity::get_series_user_activity;
use crate::state::test_state;

use crate::AppState;

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------
/// `unwrap_err` requires `T: Debug`, which the response DTOs do not implement.
#[allow(dead_code)]
fn expect_err<T>(result: Result<T, ApiError>) -> ApiError {
    match result {
        Ok(_) => panic!("expected an error result"),
        Err(err) => err,
    }
}

fn auth_user(user_id: Uuid) -> Option<Extension<AuthUser>> {
    Some(Extension(AuthUser { user_id }))
}

fn stats_query(period: Option<&str>) -> Query<StatsQuery> {
    Query(StatsQuery {
        period: period.map(str::to_string),
    })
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

async fn create_series(pool: &PgPool, library_id: Uuid, name: &str) -> Uuid {
    sqlx::query_scalar(
        "INSERT INTO series (id, library_id, name, genres) \
         VALUES (gen_random_uuid(), $1, $2, '{}') RETURNING id",
    )
    .bind(library_id)
    .bind(name)
    .fetch_one(pool)
    .await
    .unwrap()
}

async fn create_user(pool: &PgPool, username: &str) -> Uuid {
    sqlx::query_scalar("INSERT INTO users (username) VALUES ($1) RETURNING id")
        .bind(username)
        .fetch_one(pool)
        .await
        .unwrap()
}

#[allow(clippy::too_many_arguments)]
async fn create_book(
    pool: &PgPool,
    library_id: Uuid,
    series_id: Option<Uuid>,
    title: &str,
    kind: &str,
    authors: Vec<String>,
    author: Option<&str>,
    page_count: i32,
) -> Uuid {
    sqlx::query_scalar(
        "INSERT INTO books \
             (id, library_id, kind, title, series_id, volume, volume_type, authors, author, page_count) \
         VALUES (gen_random_uuid(), $1, $2, $3, $4, NULL, 'regular', $5, $6, $7) RETURNING id",
    )
    .bind(library_id)
    .bind(kind)
    .bind(title)
    .bind(series_id)
    .bind(authors)
    .bind(author)
    .bind(page_count)
    .fetch_one(pool)
    .await
    .unwrap()
}

async fn create_simple_book(
    pool: &PgPool,
    library_id: Uuid,
    series_id: Option<Uuid>,
    title: &str,
    page_count: i32,
) -> Uuid {
    create_book(
        pool,
        library_id,
        series_id,
        title,
        "comic",
        Vec::new(),
        None,
        page_count,
    )
    .await
}

async fn set_book_language(pool: &PgPool, book_id: Uuid, language: Option<&str>) {
    sqlx::query("UPDATE books SET language = $1 WHERE id = $2")
        .bind(language)
        .bind(book_id)
        .execute(pool)
        .await
        .unwrap();
}

async fn set_book_summary_isbn(
    pool: &PgPool,
    book_id: Uuid,
    summary: Option<&str>,
    isbn: Option<&str>,
) {
    sqlx::query("UPDATE books SET summary = $1, isbn = $2 WHERE id = $3")
        .bind(summary)
        .bind(isbn)
        .bind(book_id)
        .execute(pool)
        .await
        .unwrap();
}

async fn insert_file(
    pool: &PgPool,
    book_id: Uuid,
    format: &str,
    size_bytes: i64,
    updated_at: DateTime<Utc>,
) -> Uuid {
    let id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO book_files \
             (id, book_id, format, abs_path, size_bytes, mtime, fingerprint, parse_status, updated_at) \
         VALUES ($1, $2, $3, $4, $5, NOW(), $6, 'ok', $7)",
    )
    .bind(id)
    .bind(book_id)
    .bind(format)
    .bind(format!("/libraries/{}.{}", id, format))
    .bind(size_bytes)
    .bind(id.to_string())
    .bind(updated_at)
    .execute(pool)
    .await
    .unwrap();
    id
}

async fn set_progress(
    pool: &PgPool,
    book_id: Uuid,
    user_id: Uuid,
    status: &str,
    current_page: Option<i32>,
    last_read_at: Option<DateTime<Utc>>,
) {
    sqlx::query(
        "INSERT INTO book_reading_progress \
             (book_id, user_id, status, current_page, last_read_at, updated_at) \
         VALUES ($1, $2, $3, $4, $5, NOW()) \
         ON CONFLICT (book_id, user_id) DO UPDATE \
             SET status = EXCLUDED.status, \
                 current_page = EXCLUDED.current_page, \
                 last_read_at = EXCLUDED.last_read_at, \
                 updated_at = NOW()",
    )
    .bind(book_id)
    .bind(user_id)
    .bind(status)
    .bind(current_page)
    .bind(last_read_at)
    .execute(pool)
    .await
    .unwrap();
}

async fn create_link(
    pool: &PgPool,
    library_id: Uuid,
    series_id: Uuid,
    provider: &str,
    status: &str,
) {
    sqlx::query(
        "INSERT INTO external_metadata_links \
             (library_id, series_id, provider, external_id, status) \
         VALUES ($1, $2, $3, $4, $5)",
    )
    .bind(library_id)
    .bind(series_id)
    .bind(provider)
    .bind(format!("ext-{}", provider))
    .bind(status)
    .execute(pool)
    .await
    .unwrap();
}

async fn create_job(
    pool: &PgPool,
    library_id: Option<Uuid>,
    job_type: &str,
    status: &str,
    finished_at: Option<DateTime<Utc>>,
) {
    sqlx::query(
        "INSERT INTO index_jobs (id, library_id, type, status, started_at, finished_at) \
         VALUES (gen_random_uuid(), $1, $2, $3, NOW(), $4)",
    )
    .bind(library_id)
    .bind(job_type)
    .bind(status)
    .bind(finished_at)
    .execute(pool)
    .await
    .unwrap();
}

async fn create_torrent(
    pool: &PgPool,
    library_id: Uuid,
    series_name: &str,
    status: &str,
    expected_volumes: Vec<i32>,
    created_at: DateTime<Utc>,
) -> Uuid {
    sqlx::query_scalar(
        "INSERT INTO torrent_downloads \
             (id, library_id, series_name, expected_volumes, status, created_at) \
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5) RETURNING id",
    )
    .bind(library_id)
    .bind(series_name)
    .bind(expected_volumes)
    .bind(status)
    .bind(created_at)
    .fetch_one(pool)
    .await
    .unwrap()
}

async fn create_available(pool: &PgPool, library_id: Uuid, series_id: Uuid, missing_count: i32) {
    sqlx::query(
        "INSERT INTO available_downloads \
             (id, library_id, series_id, missing_count, available_releases, updated_at) \
         VALUES (gen_random_uuid(), $1, $2, $3, '[]'::jsonb, NOW())",
    )
    .bind(library_id)
    .bind(series_id)
    .bind(missing_count)
    .execute(pool)
    .await
    .unwrap();
}

// ---------------------------------------------------------------------------
// Projection helpers — the response DTOs do not implement PartialEq/Debug.
// ---------------------------------------------------------------------------

fn formats(items: &[FormatCount]) -> Vec<(String, i64)> {
    items.iter().map(|f| (f.format.clone(), f.count)).collect()
}

fn languages(items: &[LanguageCount]) -> Vec<(Option<String>, i64)> {
    items
        .iter()
        .map(|l| (l.language.clone(), l.count))
        .collect()
}

fn providers(items: &[ProviderCount]) -> Vec<(String, i64)> {
    items
        .iter()
        .map(|p| (p.provider.clone(), p.count))
        .collect()
}

fn job_totals(items: &[JobTimePoint]) -> (i64, i64, i64, i64, i64, i64, i64) {
    items.iter().fold((0, 0, 0, 0, 0, 0, 0), |acc, p| {
        (
            acc.0 + p.scan,
            acc.1 + p.rebuild,
            acc.2 + p.thumbnail,
            acc.3 + p.metadata,
            acc.4 + p.downloads,
            acc.5 + p.reading,
            acc.6 + p.conversion,
        )
    })
}

fn assert_overview_eq(a: &StatsOverview, b: &StatsOverview) {
    assert_eq!(a.total_books, b.total_books);
    assert_eq!(a.total_series, b.total_series);
    assert_eq!(a.total_libraries, b.total_libraries);
    assert_eq!(a.total_pages, b.total_pages);
    assert_eq!(a.total_size_bytes, b.total_size_bytes);
    assert_eq!(a.total_authors, b.total_authors);
}

// ---------------------------------------------------------------------------
// get_stats
// ---------------------------------------------------------------------------

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_stats_empty_db_returns_zeroed_counts(pool: PgPool) {
    let state = test_state(pool.clone());

    let Json(resp) = get_stats(State(state), stats_query(None), None)
        .await
        .unwrap();

    assert_eq!(resp.overview.total_books, 0);
    assert_eq!(resp.overview.total_series, 0);
    assert_eq!(resp.overview.total_libraries, 0);
    assert_eq!(resp.overview.total_pages, 0);
    assert_eq!(resp.overview.total_size_bytes, 0);
    assert_eq!(resp.overview.total_authors, 0);

    assert_eq!(resp.reading_status.unread, 0);
    assert_eq!(resp.reading_status.reading, 0);
    assert_eq!(resp.reading_status.read, 0);

    assert!(resp.currently_reading.is_empty());
    assert!(resp.recently_read.is_empty());
    assert!(resp.by_format.is_empty());
    assert!(resp.by_language.is_empty());
    assert!(resp.by_library.is_empty());
    assert!(resp.top_series.is_empty());

    assert_eq!(resp.metadata.total_series, 0);
    assert_eq!(resp.metadata.series_linked, 0);
    assert_eq!(resp.metadata.series_unlinked, 0);
    assert_eq!(resp.metadata.books_with_summary, 0);
    assert_eq!(resp.metadata.books_with_isbn, 0);
    assert!(resp.metadata.by_provider.is_empty());

    assert_eq!(resp.downloads.active_downloads, 0);
    assert_eq!(resp.downloads.total_downloads, 0);
    assert!(resp.downloads.recent_downloads.is_empty());

    // Time series are produced by generate_series even on an empty DB.
    assert!(!resp.additions_over_time.is_empty());
    assert!(resp.additions_over_time.iter().all(|p| p.books_added == 0));
    assert!(!resp.reading_over_time.is_empty());
    assert!(resp
        .reading_over_time
        .iter()
        .all(|p| p.books_read == 0 && p.pages_read == 0));
    assert!(!resp.jobs_over_time.is_empty());
    assert_eq!(job_totals(&resp.jobs_over_time), (0, 0, 0, 0, 0, 0, 0));

    // No users → no per-user series.
    assert!(resp.users_reading_over_time.is_empty());
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_stats_counts_books_series_libraries_pages_and_authors(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let s1 = create_series(&pool, library, "S1").await;
    let _s2_empty = create_series(&pool, library, "S2-empty").await;

    let _b1 = create_book(
        &pool,
        library,
        Some(s1),
        "B1",
        "comic",
        vec!["A".to_string(), "B".to_string()],
        None,
        100,
    )
    .await;
    let _b2 = create_book(
        &pool,
        library,
        Some(s1),
        "B2",
        "comic",
        vec!["A".to_string()],
        None,
        50,
    )
    .await;
    let _b3 = create_book(
        &pool,
        library,
        None,
        "B3",
        "comic",
        Vec::new(),
        Some("C"),
        10,
    )
    .await;

    let Json(resp) = get_stats(State(state), stats_query(None), None)
        .await
        .unwrap();

    assert_eq!(resp.overview.total_books, 3);
    // Empty series are not counted: only s1 is attached to books.
    assert_eq!(resp.overview.total_series, 1);
    assert_eq!(resp.overview.total_libraries, 1);
    assert_eq!(resp.overview.total_pages, 160);
    // "A" appears twice in arrays but counts once; scalar author "C" is merged.
    assert_eq!(resp.overview.total_authors, 3);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_stats_reading_status_and_reading_sections(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1").await;
    let user = create_user(&pool, "alice").await;

    let b1 = create_simple_book(&pool, library, Some(series), "B1", 120).await;
    let b2 = create_simple_book(&pool, library, Some(series), "B2", 42).await;
    let _b3 = create_simple_book(&pool, library, Some(series), "B3", 10).await;

    let now = Utc::now();
    set_progress(&pool, b1, user, "read", None, Some(now)).await;
    set_progress(&pool, b2, user, "reading", Some(5), None).await;

    let Json(resp) = get_stats(State(state), stats_query(None), auth_user(user))
        .await
        .unwrap();

    assert_eq!(resp.reading_status.unread, 1);
    assert_eq!(resp.reading_status.reading, 1);
    assert_eq!(resp.reading_status.read, 1);

    assert_eq!(resp.currently_reading.len(), 1);
    let current = &resp.currently_reading[0];
    assert_eq!(current.book_id, b2.to_string());
    assert_eq!(current.title, "B2");
    assert_eq!(current.series.as_deref(), Some("S1"));
    assert_eq!(current.current_page, 5);
    assert_eq!(current.page_count, 42);
    assert_eq!(current.username.as_deref(), Some("alice"));

    assert_eq!(resp.recently_read.len(), 1);
    let recent = &resp.recently_read[0];
    assert_eq!(recent.book_id, b1.to_string());
    assert_eq!(recent.title, "B1");
    assert_eq!(recent.username.as_deref(), Some("alice"));
    assert_eq!(recent.last_read_at.len(), 10);

    // The read book lands in the current week bucket.
    let books_read: i64 = resp.reading_over_time.iter().map(|p| p.books_read).sum();
    let pages_read: i64 = resp.reading_over_time.iter().map(|p| p.pages_read).sum();
    assert_eq!(books_read, 1);
    assert_eq!(pages_read, 120);

    // One user → one row per generated week bucket.
    assert!(!resp.users_reading_over_time.is_empty());
    assert!(resp
        .users_reading_over_time
        .iter()
        .all(|p| p.username == "alice"));
    let user_books: i64 = resp
        .users_reading_over_time
        .iter()
        .map(|p| p.books_read)
        .sum();
    assert_eq!(user_books, 1);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_stats_scopes_reading_to_authenticated_user(pool: PgPool) {
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1").await;
    let alice = create_user(&pool, "alice").await;
    let bob = create_user(&pool, "bob").await;

    let b1 = create_simple_book(&pool, library, Some(series), "B1", 30).await;
    let b2 = create_simple_book(&pool, library, Some(series), "B2", 40).await;

    set_progress(&pool, b1, alice, "reading", Some(3), None).await;
    set_progress(&pool, b2, bob, "reading", Some(4), None).await;

    let state = test_state(pool.clone());
    let Json(scoped) = get_stats(State(state.clone()), stats_query(None), auth_user(alice))
        .await
        .unwrap();

    assert_eq!(scoped.reading_status.reading, 1);
    assert_eq!(scoped.reading_status.unread, 1);
    assert_eq!(scoped.currently_reading.len(), 1);
    assert_eq!(scoped.currently_reading[0].book_id, b1.to_string());
    assert_eq!(
        scoped.currently_reading[0].username.as_deref(),
        Some("alice")
    );

    let Json(unscoped) = get_stats(State(state), stats_query(None), None)
        .await
        .unwrap();
    // Without a user context no progress row is joined, so nothing is counted
    // as read/reading — but the reading lists still span every user.
    assert_eq!(unscoped.reading_status.reading, 0);
    assert_eq!(unscoped.reading_status.unread, 2);
    assert_eq!(unscoped.currently_reading.len(), 2);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_stats_counts_each_book_once_across_users(pool: PgPool) {
    // Regression test for #214: the reading-progress join used to match every
    // user's rows when no user context was provided, multiplying COUNT(*)/SUM().
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1").await;
    let alice = create_user(&pool, "alice").await;
    let bob = create_user(&pool, "bob").await;

    let b1 = create_simple_book(&pool, library, Some(series), "B1", 100).await;
    let b2 = create_simple_book(&pool, library, Some(series), "B2", 200).await;
    let b3 = create_simple_book(&pool, library, Some(series), "B3", 300).await;

    // alice: b1 + b2; bob: b1 + b3 → 4 progress rows for 3 books, b1 shared.
    set_progress(&pool, b1, alice, "read", None, Some(Utc::now())).await;
    set_progress(&pool, b2, alice, "read", None, Some(Utc::now())).await;
    set_progress(&pool, b1, bob, "read", None, Some(Utc::now())).await;
    set_progress(&pool, b3, bob, "read", None, Some(Utc::now())).await;

    // No user context: every book is unread, nothing is multiplied.
    let Json(unscoped) = get_stats(State(state.clone()), stats_query(None), None)
        .await
        .unwrap();
    assert_eq!(unscoped.overview.total_books, 3);
    assert_eq!(unscoped.overview.total_pages, 600);
    assert_eq!(unscoped.reading_status.unread, 3);
    assert_eq!(unscoped.reading_status.reading, 0);
    assert_eq!(unscoped.reading_status.read, 0);

    assert_eq!(unscoped.by_library.len(), 1);
    assert_eq!(unscoped.by_library[0].book_count, 3);
    assert_eq!(unscoped.by_library[0].unread_count, 3);
    assert_eq!(unscoped.by_library[0].read_count, 0);

    assert_eq!(unscoped.top_series.len(), 1);
    assert_eq!(unscoped.top_series[0].book_count, 3);
    assert_eq!(unscoped.top_series[0].read_count, 0);
    assert_eq!(unscoped.top_series[0].total_pages, 600);

    // Scoped to alice: the shared book counts once.
    let Json(scoped) = get_stats(State(state.clone()), stats_query(None), auth_user(alice))
        .await
        .unwrap();
    assert_eq!(scoped.overview.total_books, 3);
    assert_eq!(scoped.overview.total_pages, 600);
    assert_eq!(scoped.reading_status.read, 2);
    assert_eq!(scoped.reading_status.reading, 0);
    assert_eq!(scoped.reading_status.unread, 1);
    assert_eq!(scoped.by_library[0].book_count, 3);
    assert_eq!(scoped.by_library[0].read_count, 2);
    assert_eq!(scoped.by_library[0].unread_count, 1);
    assert_eq!(scoped.top_series[0].book_count, 3);
    assert_eq!(scoped.top_series[0].read_count, 2);
    assert_eq!(scoped.top_series[0].total_pages, 600);

    // Scoped to bob: same shape, different books.
    let Json(bob_stats) = get_stats(State(state), stats_query(None), auth_user(bob))
        .await
        .unwrap();
    assert_eq!(bob_stats.reading_status.read, 2);
    assert_eq!(bob_stats.reading_status.unread, 1);
    assert_eq!(bob_stats.top_series[0].book_count, 3);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn stats_overview_and_breakdown_count_each_book_once_across_users(pool: PgPool) {
    // Same fixture as above, through the dashboard's dedicated endpoints.
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1").await;
    let alice = create_user(&pool, "alice").await;
    let bob = create_user(&pool, "bob").await;

    let b1 = create_simple_book(&pool, library, Some(series), "B1", 100).await;
    let b2 = create_simple_book(&pool, library, Some(series), "B2", 200).await;
    let b3 = create_simple_book(&pool, library, Some(series), "B3", 300).await;

    set_progress(&pool, b1, alice, "read", None, Some(Utc::now())).await;
    set_progress(&pool, b2, alice, "read", None, Some(Utc::now())).await;
    set_progress(&pool, b1, bob, "read", None, Some(Utc::now())).await;
    set_progress(&pool, b3, bob, "read", None, Some(Utc::now())).await;

    let Json(overview) = get_stats_overview(State(state.clone()), None)
        .await
        .unwrap();
    assert_eq!(overview.overview.total_books, 3);
    assert_eq!(overview.overview.total_pages, 600);
    assert_eq!(overview.reading_status.unread, 3);
    assert_eq!(overview.reading_status.read, 0);

    let Json(breakdown) = get_stats_breakdown(State(state.clone()), None)
        .await
        .unwrap();
    let library_total: i64 = breakdown.by_library.iter().map(|l| l.book_count).sum();
    assert_eq!(library_total, overview.overview.total_books);
    assert_eq!(breakdown.by_library[0].book_count, 3);
    assert_eq!(breakdown.by_library[0].unread_count, 3);
    assert_eq!(breakdown.by_library[0].read_count, 0);
    assert_eq!(breakdown.top_series[0].book_count, 3);
    assert_eq!(breakdown.top_series[0].read_count, 0);
    assert_eq!(breakdown.top_series[0].total_pages, 600);

    let Json(scoped) = get_stats_breakdown(State(state), auth_user(alice))
        .await
        .unwrap();
    assert_eq!(scoped.by_library[0].book_count, 3);
    assert_eq!(scoped.by_library[0].read_count, 2);
    assert_eq!(scoped.by_library[0].unread_count, 1);
    assert_eq!(scoped.top_series[0].book_count, 3);
    assert_eq!(scoped.top_series[0].read_count, 2);
    assert_eq!(scoped.top_series[0].total_pages, 600);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_stats_users_reading_over_time_is_not_scoped_to_user(pool: PgPool) {
    let library = create_library(&pool, "main").await;
    let alice = create_user(&pool, "alice").await;
    let bob = create_user(&pool, "bob").await;

    let b1 = create_simple_book(&pool, library, None, "B1", 10).await;
    let b2 = create_simple_book(&pool, library, None, "B2", 10).await;
    let now = Utc::now();
    set_progress(&pool, b1, alice, "read", None, Some(now)).await;
    set_progress(&pool, b2, bob, "read", None, Some(now)).await;

    let state = test_state(pool.clone());
    let Json(scoped) = get_stats(State(state), stats_query(None), auth_user(alice))
        .await
        .unwrap();

    assert_eq!(scoped.reading_status.read, 1);
    let own_read: i64 = scoped.reading_over_time.iter().map(|p| p.books_read).sum();
    assert_eq!(own_read, 1);

    let mut usernames: Vec<String> = scoped
        .users_reading_over_time
        .iter()
        .map(|p| p.username.clone())
        .collect();
    usernames.sort();
    usernames.dedup();
    assert_eq!(usernames, vec!["alice".to_string()]);
    let own_users_read: i64 = scoped
        .users_reading_over_time
        .iter()
        .map(|p| p.books_read)
        .sum();
    assert_eq!(own_users_read, 1);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_stats_by_format_uses_latest_file_then_kind_fallback(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;

    let b1 = create_simple_book(&pool, library, None, "B1", 10).await;
    let _b2 = create_simple_book(&pool, library, None, "B2", 10).await;
    let _b3 = create_simple_book(&pool, library, None, "B3", 10).await;

    let now = Utc::now();
    insert_file(&pool, b1, "cbz", 100, now - Duration::hours(2)).await;
    insert_file(&pool, b1, "cbr", 200, now).await;

    let Json(resp) = get_stats(State(state), stats_query(None), None)
        .await
        .unwrap();

    assert_eq!(
        formats(&resp.by_format),
        vec![("unknown".to_string(), 2), ("cbr".to_string(), 1)]
    );
    // Only the most recent file per book counts toward the total size.
    assert_eq!(resp.overview.total_size_bytes, 200);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_stats_by_language_includes_null_bucket(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;

    for (title, language) in [
        ("F1", Some("fr")),
        ("F2", Some("fr")),
        ("F3", Some("fr")),
        ("E1", Some("en")),
        ("E2", Some("en")),
        ("N1", None),
    ] {
        let id = create_simple_book(&pool, library, None, title, 10).await;
        set_book_language(&pool, id, language).await;
    }

    let Json(resp) = get_stats(State(state), stats_query(None), None)
        .await
        .unwrap();

    assert_eq!(
        languages(&resp.by_language),
        vec![
            (Some("fr".to_string()), 3),
            (Some("en".to_string()), 2),
            (None, 1),
        ]
    );
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_stats_by_library_counts_sizes_and_status(pool: PgPool) {
    let state = test_state(pool.clone());
    let lib_a = create_library(&pool, "A").await;
    let lib_b = create_library(&pool, "B").await;
    let user = create_user(&pool, "alice").await;

    let a1 = create_simple_book(&pool, lib_a, None, "A1", 10).await;
    let a2 = create_simple_book(&pool, lib_a, None, "A2", 10).await;
    let _b1 = create_simple_book(&pool, lib_b, None, "B1", 10).await;

    let now = Utc::now();
    insert_file(&pool, a1, "cbz", 10, now).await;
    insert_file(&pool, a2, "cbz", 20, now).await;
    set_progress(&pool, a1, user, "read", None, Some(now)).await;

    let Json(scoped) = get_stats(
        State(test_state(pool.clone())),
        stats_query(None),
        auth_user(user),
    )
    .await
    .unwrap();

    assert_eq!(scoped.by_library.len(), 2);
    let a = &scoped.by_library[0];
    assert_eq!(a.library_name, "A");
    assert_eq!(a.book_count, 2);
    assert_eq!(a.size_bytes, 30);
    assert_eq!(a.read_count, 1);
    assert_eq!(a.reading_count, 0);
    assert_eq!(a.unread_count, 1);

    let b = &scoped.by_library[1];
    assert_eq!(b.library_name, "B");
    assert_eq!(b.book_count, 1);
    assert_eq!(b.size_bytes, 0);
    assert_eq!(b.unread_count, 1);

    // Without a user context the same library totals hold, with no reading.
    let Json(unscoped) = get_stats(State(state), stats_query(None), None)
        .await
        .unwrap();
    let a = &unscoped.by_library[0];
    assert_eq!(a.book_count, 2);
    assert_eq!(a.size_bytes, 30);
    assert_eq!(a.read_count, 0);
    assert_eq!(a.unread_count, 2);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_stats_by_library_empty_library_has_zero_counters(pool: PgPool) {
    // The outer `LEFT JOIN books` yields one NULL row per empty library: that
    // must not be reported as a single unread book.
    let state = test_state(pool.clone());
    let _empty = create_library(&pool, "empty").await;
    let populated = create_library(&pool, "populated").await;
    create_simple_book(&pool, populated, None, "B1", 10).await;

    let Json(resp) = get_stats(State(state.clone()), stats_query(None), None)
        .await
        .unwrap();

    let empty_row = resp
        .by_library
        .iter()
        .find(|l| l.library_name == "empty")
        .unwrap();
    assert_eq!(empty_row.book_count, 0);
    assert_eq!(empty_row.read_count, 0);
    assert_eq!(empty_row.reading_count, 0);
    assert_eq!(empty_row.unread_count, 0);

    let Json(breakdown) = get_stats_breakdown(State(state), None).await.unwrap();
    let empty_row = breakdown
        .by_library
        .iter()
        .find(|l| l.library_name == "empty")
        .unwrap();
    assert_eq!(empty_row.book_count, 0);
    assert_eq!(empty_row.unread_count, 0);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_stats_top_series_orders_by_book_count(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let popular = create_series(&pool, library, "Popular").await;
    let lonely = create_series(&pool, library, "Lonely").await;
    let user = create_user(&pool, "alice").await;

    let p1 = create_simple_book(&pool, library, Some(popular), "P1", 10).await;
    let _p2 = create_simple_book(&pool, library, Some(popular), "P2", 20).await;
    let _p3 = create_simple_book(&pool, library, Some(popular), "P3", 30).await;
    let _l1 = create_simple_book(&pool, library, Some(lonely), "L1", 5).await;
    set_progress(&pool, p1, user, "read", None, Some(Utc::now())).await;

    let Json(resp) = get_stats(State(state), stats_query(None), auth_user(user))
        .await
        .unwrap();

    assert_eq!(resp.top_series.len(), 2);
    assert_eq!(resp.top_series[0].series, "Popular");
    assert_eq!(resp.top_series[0].book_count, 3);
    assert_eq!(resp.top_series[0].read_count, 1);
    assert_eq!(resp.top_series[0].total_pages, 60);
    assert_eq!(resp.top_series[1].series, "Lonely");
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_stats_metadata_tracks_links_summaries_and_providers(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let s1 = create_series(&pool, library, "S1").await;
    let s2 = create_series(&pool, library, "S2").await;

    let b1 = create_simple_book(&pool, library, Some(s1), "B1", 10).await;
    let _b2 = create_simple_book(&pool, library, Some(s2), "B2", 10).await;
    let _b3 = create_simple_book(&pool, library, None, "B3", 10).await;
    set_book_summary_isbn(&pool, b1, Some("summary"), Some("isbn-1")).await;

    create_link(&pool, library, s1, "comicvine", "approved").await;
    // Same series, second provider: distinct series per provider is still 1.
    create_link(&pool, library, s1, "bedetheque", "approved").await;
    // Pending links are ignored by linked counts and provider counts.
    create_link(&pool, library, s2, "comicvine", "pending").await;

    let Json(resp) = get_stats(State(state), stats_query(None), None)
        .await
        .unwrap();

    assert_eq!(resp.metadata.total_series, 2);
    assert_eq!(resp.metadata.series_linked, 1);
    assert_eq!(resp.metadata.series_unlinked, 1);
    assert_eq!(resp.metadata.books_with_summary, 1);
    assert_eq!(resp.metadata.books_with_isbn, 1);

    let mut by_provider = providers(&resp.metadata.by_provider);
    by_provider.sort();
    assert_eq!(
        by_provider,
        vec![("bedetheque".to_string(), 1), ("comicvine".to_string(), 1)]
    );
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_stats_period_shapes_and_rejects_invalid(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let _b1 = create_simple_book(&pool, library, None, "B1", 10).await;

    let Json(day) = get_stats(State(state.clone()), stats_query(Some("day")), None)
        .await
        .unwrap();
    assert_eq!(day.additions_over_time.len(), 7);
    assert!(day.additions_over_time.iter().all(|p| p.month.len() == 10));
    assert_eq!(day.additions_over_time.last().unwrap().books_added, 1);

    let Json(week) = get_stats(State(state.clone()), stats_query(Some("week")), None)
        .await
        .unwrap();
    assert!((8..=10).contains(&week.additions_over_time.len()));
    assert!(week.additions_over_time.iter().all(|p| p.month.len() == 10));
    assert_eq!(week.additions_over_time.last().unwrap().books_added, 1);

    let Json(month) = get_stats(State(state.clone()), stats_query(Some("month")), None)
        .await
        .unwrap();
    assert_eq!(month.additions_over_time.len(), 12);
    assert!(month.additions_over_time.iter().all(|p| p.month.len() == 7));
    assert_eq!(month.additions_over_time.last().unwrap().books_added, 1);

    let err = get_stats(State(state), stats_query(Some("yearly")), None)
        .await
        .err()
        .unwrap();
    assert_eq!(err.status, StatusCode::BAD_REQUEST);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_stats_jobs_over_time_categorizes_job_types(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let now = Utc::now();

    for job_type in [
        "scan",
        "rebuild",
        "full_rebuild",
        "rescan",
        "thumbnail_rebuild",
        "thumbnail_regenerate",
        "metadata_batch",
        "metadata_batch_rematch",
        "metadata_refresh",
        "metadata_refresh_all",
        "download_detection",
        "reading_status_match",
        "reading_status_push",
        "cbr_to_cbz",
    ] {
        create_job(&pool, Some(library), job_type, "success", Some(now)).await;
    }
    create_job(&pool, Some(library), "scan", "failed", Some(now)).await;
    create_job(&pool, Some(library), "prowlarr_rss", "success", Some(now)).await;

    create_job(&pool, Some(library), "scan", "running", Some(now)).await;
    create_job(&pool, Some(library), "scan", "success", None).await;

    let Json(resp) = get_stats(State(state), stats_query(Some("month")), None)
        .await
        .unwrap();

    assert_eq!(job_totals(&resp.jobs_over_time), (2, 3, 2, 4, 2, 2, 1));
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_stats_downloads_counts_and_recent_items(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let s1 = create_series(&pool, library, "S1").await;
    let s2 = create_series(&pool, library, "S2").await;

    let now = Utc::now();
    for (idx, status) in [
        "downloading",
        "importing",
        "imported",
        "error",
        "completed",
        "completed",
    ]
    .iter()
    .enumerate()
    {
        create_torrent(
            &pool,
            library,
            &format!("T{}", idx),
            status,
            vec![1, 2],
            now - Duration::minutes(idx as i64),
        )
        .await;
    }

    create_available(&pool, library, s1, 3).await;
    create_available(&pool, library, s2, 5).await;

    let Json(resp) = get_stats(State(state), stats_query(None), None)
        .await
        .unwrap();

    assert_eq!(resp.downloads.active_downloads, 2);
    assert_eq!(resp.downloads.imported_downloads, 1);
    assert_eq!(resp.downloads.error_downloads, 1);
    assert_eq!(resp.downloads.total_downloads, 6);
    assert_eq!(resp.downloads.available_series, 2);
    assert_eq!(resp.downloads.total_missing_volumes, 8);

    assert_eq!(resp.downloads.recent_downloads.len(), 5);
    assert_eq!(resp.downloads.recent_downloads[0].series_name, "T0");
    assert_eq!(resp.downloads.recent_downloads[0].status, "downloading");
    assert_eq!(
        resp.downloads.recent_downloads[0].expected_volumes,
        vec![1, 2]
    );
    assert_eq!(resp.downloads.recent_downloads[0].created_at.len(), 10);
}

// ---------------------------------------------------------------------------
// get_stats_overview
// ---------------------------------------------------------------------------

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_stats_overview_empty_db_returns_zeroed_subset(pool: PgPool) {
    let state = test_state(pool.clone());

    let Json(resp) = get_stats_overview(State(state), None).await.unwrap();

    assert_eq!(resp.overview.total_books, 0);
    assert_eq!(resp.overview.total_size_bytes, 0);
    assert_eq!(resp.reading_status.unread, 0);
    assert!(resp.by_format.is_empty());
    assert!(resp.by_language.is_empty());
    assert_eq!(resp.metadata.total_series, 0);
    assert!(resp.metadata.by_provider.is_empty());
    assert!(resp.currently_reading.is_empty());
    assert!(resp.recently_read.is_empty());
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_stats_overview_matches_stats_for_same_data(pool: PgPool) {
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1").await;
    let user = create_user(&pool, "alice").await;

    let b1 = create_simple_book(&pool, library, Some(series), "B1", 100).await;
    let b2 = create_simple_book(&pool, library, Some(series), "B2", 50).await;
    let now = Utc::now();
    insert_file(&pool, b1, "cbz", 1234, now).await;
    set_book_language(&pool, b2, Some("fr")).await;
    set_book_summary_isbn(&pool, b1, Some("sum"), None).await;
    create_link(&pool, library, series, "comicvine", "approved").await;
    set_progress(&pool, b1, user, "read", None, Some(now)).await;
    set_progress(&pool, b2, user, "reading", Some(7), None).await;

    let state = test_state(pool.clone());
    let Json(full) = get_stats(State(state.clone()), stats_query(None), None)
        .await
        .unwrap();
    let Json(overview) = get_stats_overview(State(state), None).await.unwrap();

    assert_overview_eq(&full.overview, &overview.overview);
    assert_eq!(full.reading_status.unread, overview.reading_status.unread);
    assert_eq!(full.reading_status.reading, overview.reading_status.reading);
    assert_eq!(full.reading_status.read, overview.reading_status.read);
    assert_eq!(formats(&full.by_format), formats(&overview.by_format));
    assert_eq!(
        languages(&full.by_language),
        languages(&overview.by_language)
    );
    assert_eq!(full.metadata.total_series, overview.metadata.total_series);
    assert_eq!(full.metadata.series_linked, overview.metadata.series_linked);
    assert_eq!(
        full.metadata.books_with_summary,
        overview.metadata.books_with_summary
    );
    assert_eq!(providers(&full.metadata.by_provider).len(), 1);
    assert_eq!(
        providers(&overview.metadata.by_provider),
        providers(&full.metadata.by_provider)
    );

    assert_eq!(
        full.currently_reading.len(),
        overview.currently_reading.len()
    );
    assert_eq!(
        full.currently_reading[0].book_id,
        overview.currently_reading[0].book_id
    );
    assert_eq!(full.recently_read.len(), overview.recently_read.len());
    assert_eq!(
        full.recently_read[0].book_id,
        overview.recently_read[0].book_id
    );
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_stats_overview_scopes_reading_sections_to_user(pool: PgPool) {
    let library = create_library(&pool, "main").await;
    let alice = create_user(&pool, "alice").await;
    let bob = create_user(&pool, "bob").await;

    let b1 = create_simple_book(&pool, library, None, "B1", 10).await;
    let b2 = create_simple_book(&pool, library, None, "B2", 10).await;
    set_progress(&pool, b1, alice, "read", None, Some(Utc::now())).await;
    set_progress(&pool, b2, bob, "read", None, Some(Utc::now())).await;

    let state = test_state(pool.clone());
    let Json(scoped) = get_stats_overview(State(state.clone()), auth_user(alice))
        .await
        .unwrap();
    assert_eq!(scoped.reading_status.read, 1);
    assert_eq!(scoped.reading_status.unread, 1);
    assert_eq!(scoped.recently_read.len(), 1);
    assert_eq!(scoped.recently_read[0].book_id, b1.to_string());

    let Json(unscoped) = get_stats_overview(State(state), auth_user(bob))
        .await
        .unwrap();
    assert_eq!(unscoped.reading_status.read, 1);
    assert_eq!(unscoped.recently_read[0].book_id, b2.to_string());
}

// ---------------------------------------------------------------------------
// get_stats_breakdown
// ---------------------------------------------------------------------------

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_stats_breakdown_empty_db(pool: PgPool) {
    let state = test_state(pool.clone());

    let Json(resp) = get_stats_breakdown(State(state), None).await.unwrap();

    assert!(resp.by_library.is_empty());
    assert!(resp.top_series.is_empty());
    assert_eq!(resp.downloads.total_downloads, 0);
    assert_eq!(resp.downloads.available_series, 0);
    assert!(resp.downloads.recent_downloads.is_empty());
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_stats_breakdown_returns_libraries_series_and_downloads(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1").await;

    let b1 = create_simple_book(&pool, library, Some(series), "B1", 10).await;
    let _b2 = create_simple_book(&pool, library, Some(series), "B2", 20).await;
    insert_file(&pool, b1, "cbz", 512, Utc::now()).await;
    create_torrent(&pool, library, "T1", "imported", vec![1], Utc::now()).await;
    create_available(&pool, library, series, 4).await;

    let Json(resp) = get_stats_breakdown(State(state), None).await.unwrap();

    assert_eq!(resp.by_library.len(), 1);
    assert_eq!(resp.by_library[0].library_name, "main");
    assert_eq!(resp.by_library[0].book_count, 2);
    assert_eq!(resp.by_library[0].size_bytes, 512);

    assert_eq!(resp.top_series.len(), 1);
    assert_eq!(resp.top_series[0].series, "S1");
    assert_eq!(resp.top_series[0].book_count, 2);

    assert_eq!(resp.downloads.imported_downloads, 1);
    assert_eq!(resp.downloads.total_downloads, 1);
    assert_eq!(resp.downloads.available_series, 1);
    assert_eq!(resp.downloads.total_missing_volumes, 4);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_stats_breakdown_scopes_library_and_series_counts_to_user(pool: PgPool) {
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1").await;
    let alice = create_user(&pool, "alice").await;
    let bob = create_user(&pool, "bob").await;

    let b1 = create_simple_book(&pool, library, Some(series), "B1", 10).await;
    let b2 = create_simple_book(&pool, library, Some(series), "B2", 10).await;
    set_progress(&pool, b1, alice, "read", None, Some(Utc::now())).await;
    set_progress(&pool, b2, bob, "read", None, Some(Utc::now())).await;

    let state = test_state(pool.clone());
    let Json(scoped) = get_stats_breakdown(State(state), auth_user(alice))
        .await
        .unwrap();

    assert_eq!(scoped.by_library[0].read_count, 1);
    assert_eq!(scoped.by_library[0].unread_count, 1);
    assert_eq!(scoped.top_series[0].read_count, 1);
    assert_eq!(scoped.top_series[0].book_count, 2);
}

// ---------------------------------------------------------------------------
// get_series_user_activity
// ---------------------------------------------------------------------------

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_series_user_activity_returns_all_readers_and_ratings(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1").await;
    let other_series = create_series(&pool, library, "S2").await;
    let alice = create_user(&pool, "alice").await;
    let bob = create_user(&pool, "bob").await;
    let carol = create_user(&pool, "carol").await;
    let dave = create_user(&pool, "dave").await;

    let b1 = create_simple_book(&pool, library, Some(series), "B1", 10).await;
    let b2 = create_simple_book(&pool, library, Some(series), "B2", 20).await;
    let other = create_simple_book(&pool, library, Some(other_series), "Other", 30).await;

    set_progress(&pool, b1, alice, "read", None, Some(Utc::now())).await;
    set_progress(&pool, b2, alice, "reading", Some(3), None).await;
    set_progress(&pool, b1, bob, "read", None, None).await;
    // Activity on another series must not leak into this series' activity.
    set_progress(&pool, other, dave, "read", None, Some(Utc::now())).await;

    sqlx::query("INSERT INTO series_user_ratings (user_id, series_id, rating) VALUES ($1, $2, $3)")
        .bind(alice)
        .bind(series)
        .bind(8i16)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO series_user_ratings (user_id, series_id, rating) VALUES ($1, $2, $3)")
        .bind(carol)
        .bind(series)
        .bind(6i16)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO series_user_ratings (user_id, series_id, rating) VALUES ($1, $2, $3)")
        .bind(dave)
        .bind(other_series)
        .bind(9i16)
        .execute(&pool)
        .await
        .unwrap();

    let Json(rows) = get_series_user_activity(State(state), Path(series))
        .await
        .unwrap();

    assert_eq!(rows.len(), 3);

    let alice_row = rows.iter().find(|r| r.user_id == alice).unwrap();
    assert_eq!(alice_row.username, "alice");
    assert_eq!(alice_row.books_read, 1);
    assert_eq!(alice_row.books_reading, 1);
    assert_eq!(alice_row.books_total, 2);
    assert_eq!(alice_row.rating, Some(8));
    assert!(alice_row.last_read_at.is_some());

    let bob_row = rows.iter().find(|r| r.user_id == bob).unwrap();
    assert_eq!(bob_row.books_read, 1);
    assert_eq!(bob_row.books_reading, 0);
    assert_eq!(bob_row.rating, None);

    let carol_row = rows.iter().find(|r| r.user_id == carol).unwrap();
    assert_eq!(carol_row.books_read, 0);
    assert_eq!(carol_row.books_reading, 0);
    assert_eq!(carol_row.rating, Some(6));

    assert!(rows.iter().all(|r| r.user_id != dave));
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_series_user_activity_ignores_unread_only_rows(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1").await;
    let reader = create_user(&pool, "reader").await;
    let opener = create_user(&pool, "opener").await;

    let b1 = create_simple_book(&pool, library, Some(series), "B1", 10).await;
    set_progress(&pool, b1, reader, "read", None, Some(Utc::now())).await;
    // Opening a book creates an `unread` row with a timestamp; that must not
    // make the user look like a reader of the series.
    set_progress(&pool, b1, opener, "unread", None, Some(Utc::now())).await;

    let Json(rows) = get_series_user_activity(State(state), Path(series))
        .await
        .unwrap();

    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].user_id, reader);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_series_user_activity_excludes_hs_by_series_rule(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1").await;
    let hs_reader = create_user(&pool, "hs_reader").await;
    let mixed = create_user(&pool, "mixed").await;

    let b1 = create_simple_book(&pool, library, Some(series), "B1", 10).await;
    let _b2 = create_simple_book(&pool, library, Some(series), "B2", 10).await;
    let hs = create_simple_book(&pool, library, Some(series), "HS", 10).await;
    sqlx::query("UPDATE books SET volume_type = 'hs' WHERE id = $1")
        .bind(hs)
        .execute(&pool)
        .await
        .unwrap();

    // Only read the hors-série: the series has regular books, so it does not count.
    set_progress(&pool, hs, hs_reader, "read", None, Some(Utc::now())).await;
    set_progress(&pool, hs, mixed, "read", None, Some(Utc::now())).await;
    set_progress(&pool, b1, mixed, "read", None, Some(Utc::now())).await;

    let Json(rows) = get_series_user_activity(State(state), Path(series))
        .await
        .unwrap();

    let hs_row = rows.iter().find(|r| r.user_id == hs_reader).unwrap();
    assert_eq!(hs_row.books_total, 2);
    assert_eq!(
        hs_row.books_read, 0,
        "HS must not count against regular total"
    );
    let mixed_row = rows.iter().find(|r| r.user_id == mixed).unwrap();
    assert_eq!(mixed_row.books_read, 1);
    assert_eq!(mixed_row.books_total, 2);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_series_user_activity_empty_without_readers_or_ratings(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1").await;
    let _ = create_user(&pool, "lurker").await;
    let _ = create_simple_book(&pool, library, Some(series), "B1", 10).await;

    let Json(rows) = get_series_user_activity(State(state), Path(series))
        .await
        .unwrap();

    assert!(rows.is_empty());
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_series_user_activity_unknown_series_returns_404(pool: PgPool) {
    let state = test_state(pool);

    let err = match get_series_user_activity(State(state), Path(Uuid::new_v4())).await {
        Ok(_) => panic!("expected a not-found error"),
        Err(err) => err,
    };

    assert_eq!(err.status, StatusCode::NOT_FOUND);
}

// ---------------------------------------------------------------------------
// get_reading_overview
// ---------------------------------------------------------------------------

fn find_series<'a>(
    items: &'a [UserReadingOverviewSeries],
    name: &str,
) -> &'a UserReadingOverviewSeries {
    items
        .iter()
        .find(|s| s.series_name == name)
        .unwrap_or_else(|| panic!("series {name} not found"))
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_reading_overview_empty_db_returns_no_users(pool: PgPool) {
    let state = test_state(pool);

    let Json(resp) = get_reading_overview(State(state)).await.unwrap();

    assert!(resp.is_empty());
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_reading_overview_aggregates_status_and_series_progress(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let s1 = create_series(&pool, library, "S1").await;
    let s2 = create_series(&pool, library, "S2").await;
    let alice = create_user(&pool, "alice").await;
    let bob = create_user(&pool, "bob").await;

    let b1 = create_simple_book(&pool, library, Some(s1), "B1", 10).await;
    let b2 = create_simple_book(&pool, library, Some(s1), "B2", 20).await;
    let b3 = create_simple_book(&pool, library, Some(s2), "B3", 30).await;
    let _b4 = create_simple_book(&pool, library, None, "B4", 40).await;

    let now = Utc::now();
    set_progress(
        &pool,
        b1,
        alice,
        "read",
        None,
        Some(now - Duration::hours(1)),
    )
    .await;
    set_progress(&pool, b2, alice, "reading", Some(3), None).await;
    set_progress(&pool, b3, bob, "read", None, Some(now - Duration::hours(2))).await;

    sqlx::query("INSERT INTO series_user_ratings (user_id, series_id, rating) VALUES ($1, $2, $3)")
        .bind(alice)
        .bind(s1)
        .bind(9i16)
        .execute(&pool)
        .await
        .unwrap();

    let Json(resp) = get_reading_overview(State(state)).await.unwrap();

    assert_eq!(resp.len(), 2);
    assert_eq!(resp[0].username, "alice");
    assert_eq!(resp[1].username, "bob");

    let a = &resp[0];
    assert_eq!(a.books_read, 1);
    assert_eq!(a.books_reading, 1);
    assert_eq!(a.series_in_progress, 1);
    assert!(a.last_read_at.is_some());
    assert_eq!(a.currently_reading.len(), 1);
    assert_eq!(a.currently_reading[0].book_id, b2.to_string());
    assert_eq!(a.currently_reading[0].current_page, 3);
    assert_eq!(a.recently_read.len(), 1);
    assert_eq!(a.recently_read[0].book_id, b1.to_string());

    // Only series the user has started (reading) or finished (read) are listed.
    assert_eq!(a.series_progress.len(), 1);
    let a_s1 = find_series(&a.series_progress, "S1");
    assert_eq!(a_s1.books_total, 2);
    assert_eq!(a_s1.books_read, 1);
    assert_eq!(a_s1.books_reading, 1);
    assert_eq!(a_s1.books_unread, 0);
    assert!(a_s1.series_id.is_some());
    assert_eq!(a_s1.first_book_id, Some(b1.to_string()));
    assert_eq!(a_s1.user_rating, Some(9));

    let b = &resp[1];
    assert_eq!(b.books_read, 1);
    assert_eq!(b.books_reading, 0);
    assert_eq!(b.series_in_progress, 0);
    assert!(b.currently_reading.is_empty());
    assert_eq!(b.recently_read.len(), 1);
    assert_eq!(b.recently_read[0].book_id, b3.to_string());

    assert_eq!(b.series_progress.len(), 1);
    let b_s2 = find_series(&b.series_progress, "S2");
    assert_eq!(b_s2.books_read, 1);
    assert_eq!(b_s2.books_unread, 0);
    assert_eq!(b_s2.user_rating, None);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_reading_overview_lists_every_volume_with_the_user_status(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1").await;
    let alice = create_user(&pool, "alice").await;
    let bob = create_user(&pool, "bob").await;

    // Inserted out of order: the volumes must come back in reading order.
    let v3 = create_simple_book(&pool, library, Some(series), "C", 30).await;
    let v1 = create_simple_book(&pool, library, Some(series), "A", 10).await;
    let v2 = create_simple_book(&pool, library, Some(series), "B", 20).await;
    let orphan = create_simple_book(&pool, library, None, "Orphan", 5).await;
    for (book, volume) in [(v1, 1), (v2, 2), (v3, 3)] {
        sqlx::query("UPDATE books SET volume = $2 WHERE id = $1")
            .bind(book)
            .bind(volume)
            .execute(&pool)
            .await
            .unwrap();
    }

    let now = Utc::now();
    set_progress(&pool, v1, alice, "read", None, Some(now)).await;
    set_progress(&pool, v2, alice, "reading", Some(7), Some(now)).await;
    set_progress(&pool, orphan, alice, "read", None, Some(now)).await;
    // Another reader's progress must not leak into Alice's volumes.
    set_progress(&pool, v3, bob, "read", None, Some(now)).await;

    let Json(resp) = get_reading_overview(State(state)).await.unwrap();
    let a = resp.iter().find(|u| u.username == "alice").unwrap();

    let volumes: Vec<_> = find_series(&a.series_progress, "S1")
        .volumes
        .iter()
        .map(|v| (v.volume, v.status.as_str(), v.current_page, v.page_count))
        .collect();
    assert_eq!(
        volumes,
        vec![
            (Some(1), "read", 0, 10),
            (Some(2), "reading", 7, 20),
            (Some(3), "unread", 0, 30),
        ]
    );
    assert_eq!(a.currently_reading[0].volume, Some(2));
    assert_eq!(a.currently_reading[0].volume_type, "regular");
    assert!(a.recently_read.iter().any(|b| b.volume == Some(1)));

    let unclassified = find_series(&a.series_progress, "Sans série");
    assert_eq!(unclassified.books_read, 1);
    assert!(unclassified.volumes.is_empty());
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_reading_overview_includes_users_without_progress(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let s1 = create_series(&pool, library, "S1").await;
    let _carol = create_user(&pool, "carol").await;
    create_simple_book(&pool, library, Some(s1), "B1", 10).await;

    let Json(resp) = get_reading_overview(State(state)).await.unwrap();

    assert_eq!(resp.len(), 1);
    let carol = &resp[0];
    assert_eq!(carol.username, "carol");
    assert_eq!(carol.books_read, 0);
    assert_eq!(carol.books_reading, 0);
    assert_eq!(carol.series_in_progress, 0);
    assert!(carol.last_read_at.is_none());
    assert!(carol.currently_reading.is_empty());
    assert!(carol.recently_read.is_empty());

    // No reading activity → no series listed.
    assert!(carol.series_progress.is_empty());
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_reading_overview_series_progress_is_per_user(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let s1 = create_series(&pool, library, "S1").await;
    let alice = create_user(&pool, "alice").await;
    let bob = create_user(&pool, "bob").await;

    let b1 = create_simple_book(&pool, library, Some(s1), "B1", 10).await;
    let b2 = create_simple_book(&pool, library, Some(s1), "B2", 20).await;

    set_progress(&pool, b1, alice, "read", None, None).await;
    set_progress(&pool, b2, alice, "reading", Some(5), None).await;
    set_progress(&pool, b1, bob, "reading", Some(2), None).await;

    for (user, rating) in [(alice, 10i16), (bob, 4i16)] {
        sqlx::query(
            "INSERT INTO series_user_ratings (user_id, series_id, rating) VALUES ($1, $2, $3)",
        )
        .bind(user)
        .bind(s1)
        .bind(rating)
        .execute(&pool)
        .await
        .unwrap();
    }

    let Json(resp) = get_reading_overview(State(state)).await.unwrap();

    let a = resp.iter().find(|u| u.username == "alice").unwrap();
    let a_s1 = find_series(&a.series_progress, "S1");
    assert_eq!(a_s1.books_total, 2);
    assert_eq!(a_s1.books_read, 1);
    assert_eq!(a_s1.books_reading, 1);
    assert_eq!(a_s1.books_unread, 0);
    assert_eq!(a_s1.user_rating, Some(10));

    let b = resp.iter().find(|u| u.username == "bob").unwrap();
    let b_s1 = find_series(&b.series_progress, "S1");
    assert_eq!(b_s1.books_total, 2);
    assert_eq!(b_s1.books_read, 0);
    assert_eq!(b_s1.books_reading, 1);
    assert_eq!(b_s1.books_unread, 1);
    assert_eq!(b_s1.user_rating, Some(4));
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_reading_overview_series_progress_filters_out_untouched_series(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let started = create_series(&pool, library, "Started").await;
    let finished = create_series(&pool, library, "Finished").await;
    let untouched = create_series(&pool, library, "Untouched").await;
    let alice = create_user(&pool, "alice").await;

    let started_book = create_simple_book(&pool, library, Some(started), "S1", 10).await;
    let finished_book = create_simple_book(&pool, library, Some(finished), "F1", 10).await;
    let _untouched_book = create_simple_book(&pool, library, Some(untouched), "U1", 10).await;

    set_progress(&pool, started_book, alice, "reading", Some(3), None).await;
    set_progress(&pool, finished_book, alice, "read", None, Some(Utc::now())).await;

    let Json(resp) = get_reading_overview(State(state)).await.unwrap();
    let alice = resp.iter().find(|u| u.username == "alice").unwrap();

    // Only the series the user has started or finished appear in the list.
    assert_eq!(alice.series_progress.len(), 2);
    assert!(alice
        .series_progress
        .iter()
        .any(|s| s.series_name == "Started"));
    assert!(alice
        .series_progress
        .iter()
        .any(|s| s.series_name == "Finished"));
    assert!(alice
        .series_progress
        .iter()
        .all(|s| s.series_name != "Untouched"));
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_reading_overview_ignores_unread_rows_for_series_progress(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1").await;
    let alice = create_user(&pool, "alice").await;

    let book = create_simple_book(&pool, library, Some(series), "B1", 10).await;
    // Opening a book creates an `unread` row with a timestamp; it must not
    // count as progress nor make the series appear in the overview.
    set_progress(&pool, book, alice, "unread", None, Some(Utc::now())).await;

    let Json(resp) = get_reading_overview(State(state)).await.unwrap();
    let alice = resp.iter().find(|u| u.username == "alice").unwrap();

    assert_eq!(alice.books_read, 0);
    assert_eq!(alice.books_reading, 0);
    assert!(alice.series_progress.is_empty());
}

// ---------------------------------------------------------------------------
// get_reading_overview_series_books
// ---------------------------------------------------------------------------

async fn series_books(
    state: AppState,
    user_id: Uuid,
    series_id: Option<Uuid>,
) -> Vec<UserReadingOverviewSeriesBook> {
    let Json(books) = get_reading_overview_series_books(
        State(state),
        Path(user_id),
        Query(ReadingOverviewSeriesBooksQuery { series_id }),
    )
    .await
    .unwrap();
    books
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_reading_overview_series_books_returns_per_user_status(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let s1 = create_series(&pool, library, "S1").await;
    let s2 = create_series(&pool, library, "S2").await;
    let alice = create_user(&pool, "alice").await;
    let bob = create_user(&pool, "bob").await;

    let b1 = create_simple_book(&pool, library, Some(s1), "B1", 10).await;
    let b2 = create_simple_book(&pool, library, Some(s1), "B2", 20).await;
    create_simple_book(&pool, library, Some(s2), "B3", 30).await;

    set_progress(&pool, b1, alice, "read", None, None).await;
    set_progress(&pool, b1, bob, "reading", Some(2), None).await;

    let alice_books = series_books(state.clone(), alice, Some(s1)).await;
    assert_eq!(alice_books.len(), 2);
    let a_b1 = alice_books
        .iter()
        .find(|bk| bk.book_id == b1.to_string())
        .unwrap();
    assert_eq!(a_b1.status, "read");

    let bob_books = series_books(state, bob, Some(s1)).await;
    let b_b1 = bob_books
        .iter()
        .find(|bk| bk.book_id == b1.to_string())
        .unwrap();
    assert_eq!(b_b1.status, "reading");
    assert_eq!(b_b1.current_page, 2);
    assert_eq!(b_b1.page_count, 10);
    let b_b2 = bob_books
        .iter()
        .find(|bk| bk.book_id == b2.to_string())
        .unwrap();
    assert_eq!(b_b2.status, "unread");
    assert_eq!(b_b2.current_page, 0);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_reading_overview_series_books_without_series_id_lists_orphans(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let s1 = create_series(&pool, library, "S1").await;
    let alice = create_user(&pool, "alice").await;

    create_simple_book(&pool, library, Some(s1), "B1", 10).await;
    let orphan = create_simple_book(&pool, library, None, "B2", 20).await;

    let books = series_books(state, alice, None).await;
    assert_eq!(books.len(), 1);
    assert_eq!(books[0].book_id, orphan.to_string());
    assert_eq!(books[0].status, "unread");
}

// ---------------------------------------------------------------------------
// get_reading_overview_history
// ---------------------------------------------------------------------------

async fn history_page(
    state: AppState,
    user_id: Uuid,
    page: Option<i64>,
    limit: Option<i64>,
) -> UserReadingOverviewHistoryPage {
    let Json(history) = get_reading_overview_history(
        State(state),
        Path(user_id),
        Query(ReadingOverviewHistoryQuery { page, limit }),
    )
    .await
    .unwrap();
    history
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_reading_overview_caps_history_and_exposes_total(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1").await;
    let alice = create_user(&pool, "alice").await;
    let bob = create_user(&pool, "bob").await;

    let now = Utc::now();
    let mut books = Vec::new();
    for i in 0..35 {
        let book = create_simple_book(&pool, library, Some(series), &format!("B{i}"), 10).await;
        // The two newest share a timestamp to exercise the id tie-breaker.
        let read_at = if i <= 1 {
            now
        } else {
            now - Duration::minutes(i as i64)
        };
        set_progress(&pool, book, alice, "read", None, Some(read_at)).await;
        books.push(book);
    }
    let undated = create_simple_book(&pool, library, Some(series), "Undated", 10).await;
    set_progress(&pool, undated, alice, "read", None, None).await;

    // Neither an in-progress row nor another reader's book belongs in the history.
    let reading = create_simple_book(&pool, library, Some(series), "Reading", 10).await;
    set_progress(&pool, reading, alice, "reading", Some(2), Some(now)).await;
    let unread = create_simple_book(&pool, library, Some(series), "Unread", 10).await;
    set_progress(&pool, unread, alice, "unread", None, Some(now)).await;
    let bob_book = create_simple_book(&pool, library, Some(series), "Bob", 10).await;
    set_progress(&pool, bob_book, bob, "read", None, Some(now)).await;

    let Json(resp) = get_reading_overview(State(state)).await.unwrap();
    let a = resp.iter().find(|u| u.username == "alice").unwrap();

    assert_eq!(a.books_read, 36);
    assert_eq!(a.recently_read_total, 36);
    assert_eq!(a.recently_read.len(), 30);

    let mut tie = [books[0], books[1]];
    tie.sort_by_key(|id| id.to_string());
    assert_eq!(a.recently_read[0].book_id, tie[0].to_string());
    assert_eq!(a.recently_read[1].book_id, tie[1].to_string());
    assert_eq!(a.recently_read[2].book_id, books[2].to_string());
    assert_eq!(a.recently_read[29].book_id, books[29].to_string());
    // The undated book sorts last and only appears beyond the first page.
    assert!(a
        .recently_read
        .iter()
        .all(|b| b.book_id != undated.to_string()));

    let b = resp.iter().find(|u| u.username == "bob").unwrap();
    assert_eq!(b.recently_read_total, 1);
    assert_eq!(b.recently_read.len(), 1);
    assert_eq!(b.recently_read[0].book_id, bob_book.to_string());
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_reading_overview_history_paginates_without_duplicates(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1").await;
    let alice = create_user(&pool, "alice").await;
    let bob = create_user(&pool, "bob").await;

    let now = Utc::now();
    let mut books = Vec::new();
    for i in 0..35 {
        let book = create_simple_book(&pool, library, Some(series), &format!("B{i}"), 10).await;
        set_progress(
            &pool,
            book,
            alice,
            "read",
            None,
            Some(now - Duration::minutes(i as i64)),
        )
        .await;
        books.push(book);
    }
    let undated = create_simple_book(&pool, library, Some(series), "Undated", 10).await;
    set_progress(&pool, undated, alice, "read", None, None).await;
    let reading = create_simple_book(&pool, library, Some(series), "Reading", 10).await;
    set_progress(&pool, reading, alice, "reading", Some(2), Some(now)).await;
    let bob_book = create_simple_book(&pool, library, Some(series), "Bob", 10).await;
    set_progress(&pool, bob_book, bob, "read", None, Some(now)).await;

    let first = history_page(state.clone(), alice, None, None).await;
    assert_eq!(first.page, 1);
    assert_eq!(first.limit, 30);
    assert_eq!(first.total, 36);
    assert_eq!(first.items.len(), 30);
    assert_eq!(first.items[0].book_id, books[0].to_string());
    assert_eq!(first.items[0].series.as_deref(), Some("S1"));
    assert_eq!(first.items[0].page_count, 10);
    assert_eq!(first.items[29].book_id, books[29].to_string());

    let second = history_page(state.clone(), alice, Some(2), None).await;
    assert_eq!(second.page, 2);
    assert_eq!(second.total, 36);
    assert_eq!(second.items.len(), 6);
    assert_eq!(second.items[0].book_id, books[30].to_string());
    assert_eq!(second.items[4].book_id, books[34].to_string());
    // NULL timestamps sort last.
    assert_eq!(second.items[5].book_id, undated.to_string());

    let first_ids: std::collections::HashSet<_> = first.items.iter().map(|i| &i.book_id).collect();
    assert!(second.items.iter().all(|i| !first_ids.contains(&i.book_id)));

    let third = history_page(state.clone(), alice, Some(3), None).await;
    assert_eq!(third.page, 3);
    assert_eq!(third.total, 36);
    assert!(third.items.is_empty());

    // Another reader only sees their own read history.
    let bob_history = history_page(state.clone(), bob, None, None).await;
    assert_eq!(bob_history.total, 1);
    assert_eq!(bob_history.items.len(), 1);
    assert_eq!(bob_history.items[0].book_id, bob_book.to_string());
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_reading_overview_history_clamps_paging_parameters(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let alice = create_user(&pool, "alice").await;

    let now = Utc::now();
    let mut books = Vec::new();
    for i in 0..36 {
        let book = create_simple_book(&pool, library, None, &format!("B{i}"), 10).await;
        set_progress(
            &pool,
            book,
            alice,
            "read",
            None,
            Some(now - Duration::minutes(i as i64)),
        )
        .await;
        books.push(book);
    }

    // A page below 1 falls back to the first page.
    let clamped_page = history_page(state.clone(), alice, Some(0), None).await;
    assert_eq!(clamped_page.page, 1);
    assert_eq!(clamped_page.items[0].book_id, books[0].to_string());

    let custom = history_page(state.clone(), alice, Some(2), Some(10)).await;
    assert_eq!(custom.page, 2);
    assert_eq!(custom.limit, 10);
    assert_eq!(custom.total, 36);
    assert_eq!(custom.items.len(), 10);
    assert_eq!(custom.items[0].book_id, books[10].to_string());

    let min_limit = history_page(state.clone(), alice, Some(1), Some(0)).await;
    assert_eq!(min_limit.limit, 1);
    assert_eq!(min_limit.items.len(), 1);

    let max_limit = history_page(state.clone(), alice, Some(1), Some(500)).await;
    assert_eq!(max_limit.limit, 100);
    assert_eq!(max_limit.items.len(), 36);

    let err = expect_err(
        get_reading_overview_history(
            State(state),
            Path(alice),
            Query(ReadingOverviewHistoryQuery {
                page: Some(1_000_001),
                limit: None,
            }),
        )
        .await,
    );
    assert_eq!(err.status, StatusCode::BAD_REQUEST);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_stats_reuses_cached_response_until_cleared(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    create_simple_book(&pool, library, None, "B1", 10).await;

    let Json(first) = get_stats(State(state.clone()), stats_query(None), None)
        .await
        .unwrap();
    assert_eq!(first.overview.total_books, 1);

    // A second identical request is served from the TTL cache even though the
    // database changed in between.
    create_simple_book(&pool, library, None, "B2", 10).await;
    let Json(cached) = get_stats(State(state.clone()), stats_query(None), None)
        .await
        .unwrap();
    assert_eq!(cached.overview.total_books, 1);

    // After an explicit invalidation the aggregate is recomputed.
    state.stats_cache.invalidate();
    let Json(refreshed) = get_stats(State(state), stats_query(None), None)
        .await
        .unwrap();
    assert_eq!(refreshed.overview.total_books, 2);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn reading_progress_update_invalidates_cached_overview(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let series = create_series(&pool, library, "S1").await;
    let user = create_user(&pool, "reader").await;
    let book = create_simple_book(&pool, library, Some(series), "B1", 20).await;

    // Prime the per-user overview cache before the progress write.
    let Json(before) = get_stats_overview(State(state.clone()), auth_user(user))
        .await
        .unwrap();
    assert_eq!(before.reading_status.reading, 0);
    assert!(before.currently_reading.is_empty());

    let Json(updated) = update_reading_progress(
        State(state.clone()),
        auth_user(user),
        Path(book),
        Json(UpdateReadingProgressRequest {
            status: "reading".to_string(),
            current_page: Some(3),
        }),
    )
    .await
    .unwrap();
    assert_eq!(updated.status, "reading");
    assert_eq!(updated.current_page, Some(3));

    let Json(after) = get_stats_overview(State(state), auth_user(user))
        .await
        .unwrap();
    assert_eq!(after.reading_status.reading, 1);
    assert_eq!(after.currently_reading.len(), 1);
    assert_eq!(after.currently_reading[0].book_id, book.to_string());
    assert_eq!(after.currently_reading[0].current_page, 3);
}

// ---------------------------------------------------------------------------
// get_reading_overview_year
// ---------------------------------------------------------------------------

fn utc(year: i32, month: u32, day: u32, hour: u32, minute: u32) -> DateTime<Utc> {
    Utc.with_ymd_and_hms(year, month, day, hour, minute, 0)
        .unwrap()
}

async fn fetch_year(state: &AppState, user_id: Uuid, year: Option<i32>) -> UserReadingYear {
    let Json(resp) = get_reading_overview_year(
        State(state.clone()),
        Path(user_id),
        Query(ReadingOverviewYearQuery { year }),
    )
    .await
    .unwrap();
    resp
}

async fn set_series_genres(pool: &PgPool, series_id: Uuid, genres: &[&str]) {
    let genres: Vec<String> = genres.iter().map(|g| g.to_string()).collect();
    sqlx::query("UPDATE series SET genres = $1 WHERE id = $2")
        .bind(genres)
        .bind(series_id)
        .execute(pool)
        .await
        .unwrap();
}

async fn set_series_authors(pool: &PgPool, series_id: Uuid, authors: &[&str]) {
    let authors: Vec<String> = authors.iter().map(|a| a.to_string()).collect();
    sqlx::query("UPDATE series SET authors = $1 WHERE id = $2")
        .bind(authors)
        .bind(series_id)
        .execute(pool)
        .await
        .unwrap();
}

async fn set_book_volume(pool: &PgPool, book_id: Uuid, volume: Option<i32>, volume_type: &str) {
    sqlx::query("UPDATE books SET volume = $1, volume_type = $2 WHERE id = $3")
        .bind(volume)
        .bind(volume_type)
        .bind(book_id)
        .execute(pool)
        .await
        .unwrap();
}

async fn set_rating(pool: &PgPool, user_id: Uuid, series_id: Uuid, rating: i16) {
    sqlx::query("INSERT INTO series_user_ratings (user_id, series_id, rating) VALUES ($1, $2, $3)")
        .bind(user_id)
        .bind(series_id)
        .bind(rating)
        .execute(pool)
        .await
        .unwrap();
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_reading_overview_year_empty_returns_zero_filled_months(pool: PgPool) {
    let state = test_state(pool.clone());
    let user = create_user(&pool, "reader").await;

    let resp = fetch_year(&state, user, None).await;

    let current_year = Utc::now().year();
    assert_eq!(resp.year, current_year);
    assert_eq!(resp.available_years, vec![current_year]);
    assert_eq!(resp.books_read, 0);
    assert_eq!(resp.pages_read, 0);
    assert_eq!(resp.active_days, 0);
    assert_eq!(resp.best_streak, 0);
    assert_eq!(resp.series_read, 0);
    assert_eq!(resp.series_completed, 0);
    assert_eq!(resp.favorite_series, None);
    assert_eq!(resp.monthly.len(), 12);
    for (index, month) in resp.monthly.iter().enumerate() {
        assert_eq!(month.month, index as i32 + 1);
        assert_eq!(month.books_read, 0);
        assert_eq!(month.pages_read, 0);
    }
    assert!(resp.top_series.is_empty());
    assert!(resp.top_genres.is_empty());
    assert!(resp.top_authors.is_empty());
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_reading_overview_year_scopes_reads_by_utc_year(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let s1 = create_series(&pool, library, "S1").await;
    let s2 = create_series(&pool, library, "S2").await;
    let alice = create_user(&pool, "alice").await;
    let bob = create_user(&pool, "bob").await;

    let b1 = create_simple_book(&pool, library, Some(s1), "B1", 100).await;
    let b2 = create_simple_book(&pool, library, Some(s1), "B2", 50).await;
    let b3 = create_simple_book(&pool, library, Some(s2), "B3", 30).await;
    let b4 = create_simple_book(&pool, library, Some(s2), "B4", 20).await;
    let b5 = create_simple_book(&pool, library, None, "B5", 40).await;
    let b6 = create_simple_book(&pool, library, Some(s1), "B6", 999).await;
    let b7 = create_simple_book(&pool, library, Some(s1), "B7", 20).await;
    let b8 = create_simple_book(&pool, library, Some(s2), "B8", 10).await;
    let bob_book = create_simple_book(&pool, library, Some(s1), "Bob", 500).await;

    set_progress(
        &pool,
        b1,
        alice,
        "read",
        Some(100),
        Some(utc(2024, 1, 1, 10, 0)),
    )
    .await;
    set_progress(
        &pool,
        b2,
        alice,
        "read",
        Some(50),
        Some(utc(2024, 1, 2, 10, 0)),
    )
    .await;
    set_progress(
        &pool,
        b3,
        alice,
        "read",
        Some(30),
        Some(utc(2024, 1, 3, 23, 30)),
    )
    .await;
    set_progress(
        &pool,
        b4,
        alice,
        "read",
        Some(20),
        Some(utc(2024, 1, 5, 8, 0)),
    )
    .await;
    set_progress(
        &pool,
        b5,
        alice,
        "read",
        Some(40),
        Some(utc(2024, 3, 10, 12, 0)),
    )
    .await;
    set_progress(
        &pool,
        b6,
        alice,
        "reading",
        Some(3),
        Some(utc(2024, 2, 1, 12, 0)),
    )
    .await;
    // 00:30 UTC on Jan 1st 2025 belongs to 2025.
    set_progress(
        &pool,
        b7,
        alice,
        "read",
        Some(20),
        Some(utc(2025, 1, 1, 0, 30)),
    )
    .await;
    // 23:59 UTC on Dec 31st 2024 belongs to 2024.
    set_progress(
        &pool,
        b8,
        alice,
        "read",
        Some(10),
        Some(utc(2024, 12, 31, 23, 59)),
    )
    .await;
    set_progress(
        &pool,
        bob_book,
        bob,
        "read",
        Some(500),
        Some(utc(2024, 6, 1, 12, 0)),
    )
    .await;

    let y2024 = fetch_year(&state, alice, Some(2024)).await;
    assert_eq!(y2024.year, 2024);
    assert_eq!(y2024.books_read, 6);
    assert_eq!(y2024.pages_read, 250);
    assert_eq!(y2024.active_days, 6);
    assert_eq!(y2024.best_streak, 3);
    assert_eq!(y2024.series_read, 2);
    assert_eq!(y2024.monthly[0].books_read, 4);
    assert_eq!(y2024.monthly[0].pages_read, 200);
    assert_eq!(y2024.monthly[1].books_read, 0);
    assert_eq!(y2024.monthly[2].books_read, 1);
    assert_eq!(y2024.monthly[2].pages_read, 40);
    assert_eq!(y2024.monthly[11].books_read, 1);
    assert_eq!(y2024.monthly[11].pages_read, 10);
    let current_year = Utc::now().year();
    for expected in [2025, 2024, current_year] {
        assert!(y2024.available_years.contains(&expected));
    }
    let mut sorted = y2024.available_years.clone();
    sorted.sort_unstable_by(|a, b| b.cmp(a));
    assert_eq!(y2024.available_years, sorted);
    assert_eq!(
        y2024
            .available_years
            .iter()
            .filter(|&&y| y == current_year)
            .count(),
        1
    );

    let y2025 = fetch_year(&state, alice, Some(2025)).await;
    assert_eq!(y2025.books_read, 1);
    assert_eq!(y2025.pages_read, 20);
    assert_eq!(y2025.active_days, 1);
    assert_eq!(y2025.best_streak, 1);
    assert_eq!(y2025.series_read, 1);
    assert_eq!(y2025.monthly[0].books_read, 1);
    assert_eq!(y2025.monthly[0].pages_read, 20);

    let empty = fetch_year(&state, alice, Some(2020)).await;
    assert_eq!(empty.books_read, 0);
    assert!(empty.available_years.contains(&2020));
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_reading_overview_year_ranks_top_series_and_favorite(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let user = create_user(&pool, "alice").await;

    let alpha = create_series(&pool, library, "Alpha").await;
    let beta = create_series(&pool, library, "Beta").await;
    let charlie = create_series(&pool, library, "Charlie").await;
    let delta = create_series(&pool, library, "Delta").await;
    let echo = create_series(&pool, library, "Echo").await;
    let extra: Vec<Uuid> = {
        let mut names = Vec::new();
        for index in 1..=5 {
            names.push(create_series(&pool, library, &format!("Extra {index}")).await);
        }
        names
    };

    // Alpha: rated 9/10, two volumes read; cover must be the lowest regular volume.
    let alpha_v2 = create_simple_book(&pool, library, Some(alpha), "Alpha 2", 100).await;
    let alpha_v1 = create_simple_book(&pool, library, Some(alpha), "Alpha 1", 100).await;
    let alpha_hs = create_simple_book(&pool, library, Some(alpha), "Alpha HS", 40).await;
    set_book_volume(&pool, alpha_v2, Some(2), "regular").await;
    set_book_volume(&pool, alpha_v1, Some(1), "regular").await;
    set_book_volume(&pool, alpha_hs, Some(0), "hs").await;
    set_rating(&pool, user, alpha, 9).await;

    let beta_v1 = create_simple_book(&pool, library, Some(beta), "Beta 1", 80).await;
    set_rating(&pool, user, beta, 9).await;

    let charlie_v1 = create_simple_book(&pool, library, Some(charlie), "Charlie 1", 60).await;
    set_rating(&pool, user, charlie, 6).await;

    // Delta is unrated but read three times: ratings still rank above volume count.
    let delta_books = [
        create_simple_book(&pool, library, Some(delta), "Delta 1", 10).await,
        create_simple_book(&pool, library, Some(delta), "Delta 2", 10).await,
        create_simple_book(&pool, library, Some(delta), "Delta 3", 10).await,
    ];

    // Echo has only an HS book, which is still its cover.
    let echo_hs = create_simple_book(&pool, library, Some(echo), "Echo HS", 20).await;
    set_book_volume(&pool, echo_hs, Some(1), "hs").await;

    for (index, &book) in [alpha_v2, alpha_v1, alpha_hs, beta_v1, charlie_v1]
        .iter()
        .chain(delta_books.iter())
        .chain(std::iter::once(&echo_hs))
        .enumerate()
    {
        set_progress(
            &pool,
            book,
            user,
            "read",
            Some(10),
            Some(utc(2024, 1, 1 + index as u32, 12, 0)),
        )
        .await;
    }
    for series in extra {
        let book = create_simple_book(&pool, library, Some(series), "Extra", 10).await;
        set_progress(
            &pool,
            book,
            user,
            "read",
            Some(10),
            Some(utc(2024, 2, 1, 12, 0)),
        )
        .await;
    }

    let resp = fetch_year(&state, user, Some(2024)).await;

    let names: Vec<&str> = resp
        .top_series
        .iter()
        .map(|s| s.series_name.as_str())
        .collect();
    assert_eq!(resp.top_series.len(), 8);
    assert_eq!(&names[..5], &["Alpha", "Beta", "Charlie", "Delta", "Echo"]);
    assert_eq!(resp.favorite_series.as_deref(), Some("Alpha"));

    let top_alpha = &resp.top_series[0];
    assert_eq!(top_alpha.series_id, alpha.to_string());
    assert_eq!(
        top_alpha.cover_book_id.as_deref(),
        Some(alpha_v1.to_string().as_str())
    );
    assert_eq!(top_alpha.books_read, 3);
    assert_eq!(top_alpha.pages_read, 240);
    assert_eq!(top_alpha.user_rating, Some(9));

    let top_delta = &resp.top_series[3];
    assert_eq!(top_delta.books_read, 3);
    assert_eq!(top_delta.user_rating, None);
    assert_eq!(
        top_delta.cover_book_id.as_deref(),
        Some(delta_books[0].to_string().as_str())
    );

    let top_echo = &resp.top_series[4];
    assert_eq!(
        top_echo.cover_book_id.as_deref(),
        Some(echo_hs.to_string().as_str())
    );
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_reading_overview_year_aggregates_genres_and_authors(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let user = create_user(&pool, "alice").await;

    let s1 = create_series(&pool, library, "S1").await;
    set_series_genres(&pool, s1, &["Action", "Aventure", "Action", " "]).await;
    set_series_authors(&pool, s1, &["Auteur A", "Auteur B"]).await;

    let s2 = create_series(&pool, library, "S2").await;
    set_series_genres(&pool, s2, &["Action"]).await;

    let s3 = create_series(&pool, library, "S3").await;
    set_series_genres(
        &pool,
        s3,
        &["Drame", "Fantastique", "Horreur", "Policier", "Romance"],
    )
    .await;

    let s1_b1 = create_book(
        &pool,
        library,
        Some(s1),
        "S1B1",
        "comic",
        vec!["Auteur C".into()],
        Some("Auteur C"),
        100,
    )
    .await;
    let s1_b2 = create_book(
        &pool,
        library,
        Some(s1),
        "S1B2",
        "comic",
        vec!["Auteur D".into()],
        Some("Auteur D"),
        100,
    )
    .await;
    let s2_b1 = create_book(
        &pool,
        library,
        Some(s2),
        "S2B1",
        "comic",
        vec!["Auteur C".into()],
        None,
        50,
    )
    .await;
    let s3_b1 = create_book(
        &pool,
        library,
        Some(s3),
        "S3B1",
        "comic",
        Vec::new(),
        Some("Auteur E"),
        30,
    )
    .await;
    let standalone = create_book(
        &pool,
        library,
        None,
        "Standalone",
        "comic",
        vec!["Auteur F".into()],
        Some("Auteur F"),
        20,
    )
    .await;

    for (index, book) in [s1_b1, s1_b2, s2_b1, s3_b1, standalone]
        .into_iter()
        .enumerate()
    {
        set_progress(
            &pool,
            book,
            user,
            "read",
            Some(10),
            Some(utc(2024, 1, 1 + index as u32, 12, 0)),
        )
        .await;
    }

    let resp = fetch_year(&state, user, Some(2024)).await;

    let genres: Vec<(&str, i64, i64)> = resp
        .top_genres
        .iter()
        .map(|g| (g.genre.as_str(), g.books_read, g.series_count))
        .collect();
    assert_eq!(
        genres,
        vec![
            ("Action", 3, 2),
            ("Aventure", 2, 1),
            ("Drame", 1, 1),
            ("Fantastique", 1, 1),
            ("Horreur", 1, 1),
        ]
    );

    let authors: Vec<(&str, i64, i64)> = resp
        .top_authors
        .iter()
        .map(|a| (a.author.as_str(), a.books_read, a.series_count))
        .collect();
    assert_eq!(
        authors,
        vec![
            ("Auteur A", 2, 1),
            ("Auteur B", 2, 1),
            ("Auteur C", 1, 1),
            ("Auteur E", 1, 1),
            ("Auteur F", 1, 0),
        ]
    );
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_reading_overview_year_counts_completed_series(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;
    let user = create_user(&pool, "alice").await;
    let other = create_user(&pool, "bob").await;

    // Complete: two regular volumes read in 2024.
    let s_complete = create_series(&pool, library, "Complete").await;
    let c1 = create_simple_book(&pool, library, Some(s_complete), "C1", 10).await;
    let c2 = create_simple_book(&pool, library, Some(s_complete), "C2", 10).await;
    set_progress(
        &pool,
        c1,
        user,
        "read",
        Some(10),
        Some(utc(2024, 1, 1, 12, 0)),
    )
    .await;
    set_progress(
        &pool,
        c2,
        user,
        "read",
        Some(10),
        Some(utc(2024, 2, 1, 12, 0)),
    )
    .await;

    // Complete despite an unread HS, since regular volumes are all read.
    let s_hs_ignored = create_series(&pool, library, "HsIgnored").await;
    let hi1 = create_simple_book(&pool, library, Some(s_hs_ignored), "HI1", 10).await;
    let hi_hs = create_simple_book(&pool, library, Some(s_hs_ignored), "HI HS", 10).await;
    set_book_volume(&pool, hi_hs, Some(1), "hs").await;
    set_progress(
        &pool,
        hi1,
        user,
        "read",
        Some(10),
        Some(utc(2024, 3, 1, 12, 0)),
    )
    .await;

    // Complete: only HS volumes, all read.
    let s_hs_only = create_series(&pool, library, "HsOnly").await;
    let ho1 = create_simple_book(&pool, library, Some(s_hs_only), "HO1", 10).await;
    let ho2 = create_simple_book(&pool, library, Some(s_hs_only), "HO2", 10).await;
    set_book_volume(&pool, ho1, Some(1), "hs").await;
    set_book_volume(&pool, ho2, Some(2), "hs").await;
    set_progress(
        &pool,
        ho1,
        user,
        "read",
        Some(10),
        Some(utc(2024, 4, 1, 12, 0)),
    )
    .await;
    set_progress(
        &pool,
        ho2,
        user,
        "read",
        Some(10),
        Some(utc(2024, 4, 2, 12, 0)),
    )
    .await;

    // Incomplete: one of two regular volumes read.
    let s_partial = create_series(&pool, library, "Partial").await;
    let p1 = create_simple_book(&pool, library, Some(s_partial), "P1", 10).await;
    let _p2 = create_simple_book(&pool, library, Some(s_partial), "P2", 10).await;
    set_progress(
        &pool,
        p1,
        user,
        "read",
        Some(10),
        Some(utc(2024, 5, 1, 12, 0)),
    )
    .await;

    // Incomplete: all non-HS volumes read, but an HS is still in progress.
    let s_reading = create_series(&pool, library, "Reading").await;
    let r1 = create_simple_book(&pool, library, Some(s_reading), "R1", 10).await;
    let r_hs = create_simple_book(&pool, library, Some(s_reading), "R HS", 10).await;
    set_book_volume(&pool, r_hs, Some(1), "hs").await;
    set_progress(
        &pool,
        r1,
        user,
        "read",
        Some(10),
        Some(utc(2024, 6, 1, 12, 0)),
    )
    .await;
    set_progress(
        &pool,
        r_hs,
        user,
        "reading",
        Some(2),
        Some(utc(2024, 6, 2, 12, 0)),
    )
    .await;

    // Completed in 2023, so it does not count for 2024.
    let s_2023 = create_series(&pool, library, "Old").await;
    let old = create_simple_book(&pool, library, Some(s_2023), "Old 1", 10).await;
    set_progress(
        &pool,
        old,
        user,
        "read",
        Some(10),
        Some(utc(2023, 12, 31, 23, 59)),
    )
    .await;

    // Completed by another user only.
    let s_other = create_series(&pool, library, "Other").await;
    let o1 = create_simple_book(&pool, library, Some(s_other), "O1", 10).await;
    set_progress(
        &pool,
        o1,
        other,
        "read",
        Some(10),
        Some(utc(2024, 7, 1, 12, 0)),
    )
    .await;

    let y2024 = fetch_year(&state, user, Some(2024)).await;
    assert_eq!(y2024.series_completed, 3);

    let y2023 = fetch_year(&state, user, Some(2023)).await;
    assert_eq!(y2023.series_completed, 1);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_reading_overview_year_validates_year(pool: PgPool) {
    let state = test_state(pool.clone());
    let user = create_user(&pool, "alice").await;

    let default = fetch_year(&state, user, None).await;
    assert_eq!(default.year, Utc::now().year());

    for year in [0, 1899, 10_000, -1] {
        let err = expect_err(
            get_reading_overview_year(
                State(state.clone()),
                Path(user),
                Query(ReadingOverviewYearQuery { year: Some(year) }),
            )
            .await,
        );
        assert_eq!(err.status, StatusCode::BAD_REQUEST);
    }

    let bounds = fetch_year(&state, user, Some(9999)).await;
    assert_eq!(bounds.year, 9999);
    assert!(bounds.available_years.contains(&9999));
}
