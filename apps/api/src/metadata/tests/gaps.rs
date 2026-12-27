//! Integration tests for metadata-gap detection.
//!
//! Covers `get_gap_summary` plus the `gap=` filters on the series and books list
//! endpoints. Handlers are called directly against an ephemeral Postgres from
//! `#[sqlx::test]`, so the real aggregate / array SQL is exercised without an HTTP server.

use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::Json;
use sqlx::PgPool;
use uuid::Uuid;

use super::*;
use crate::books::{list_books, ListBooksQuery};
use crate::series::{list_all_series, ListAllSeriesQuery};
use crate::state::test_state;

use crate::AppState;

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------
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

/// A fully-populated series unless a field is overridden. Each `None` / empty
/// override maps to exactly one series gap.
struct SeriesSeed<'a> {
    name: &'a str,
    genres: &'a [&'a str],
    authors: &'a [&'a str],
    publishers: &'a [&'a str],
    description: Option<&'a str>,
    start_year: Option<i32>,
    cover_url: Option<&'a str>,
    min_age: Option<i32>,
    status: Option<&'a str>,
    total_volumes: Option<i32>,
}

impl Default for SeriesSeed<'_> {
    fn default() -> Self {
        Self {
            name: "Series",
            genres: &["Action"],
            authors: &["Author"],
            publishers: &["Publisher"],
            description: Some("Description"),
            start_year: Some(2000),
            cover_url: Some("/cover.webp"),
            min_age: Some(12),
            status: Some("ended"),
            total_volumes: Some(6),
        }
    }
}

async fn insert_series(pool: &PgPool, library_id: Uuid, seed: SeriesSeed<'_>) -> Uuid {
    let genres: Vec<String> = seed.genres.iter().map(|g| g.to_string()).collect();
    let authors: Vec<String> = seed.authors.iter().map(|a| a.to_string()).collect();
    let publishers: Vec<String> = seed.publishers.iter().map(|p| p.to_string()).collect();
    sqlx::query_scalar(
        "INSERT INTO series \
             (id, library_id, name, genres, authors, publishers, description, start_year, cover_url, min_age, \
              status, total_volumes) \
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id",
    )
    .bind(library_id)
    .bind(seed.name)
    .bind(genres)
    .bind(authors)
    .bind(publishers)
    .bind(seed.description)
    .bind(seed.start_year)
    .bind(seed.cover_url)
    .bind(seed.min_age)
    .bind(seed.status)
    .bind(seed.total_volumes)
    .fetch_one(pool)
    .await
    .unwrap()
}

/// A fully-populated book unless a field is overridden. Each `None` / empty
/// override maps to exactly one book gap.
struct BookSeed<'a> {
    title: &'a str,
    series_id: Option<Uuid>,
    volume: Option<i32>,
    summary: Option<&'a str>,
    isbn: Option<&'a str>,
    thumbnail_path: Option<&'a str>,
    authors: &'a [&'a str],
    author: Option<&'a str>,
    publish_date: Option<&'a str>,
    language: Option<&'a str>,
    /// Override the analysis state; defaults to `complete` with a thumbnail and
    /// `cover_pending` without one.
    analysis_status: Option<&'a str>,
}

impl Default for BookSeed<'_> {
    fn default() -> Self {
        Self {
            title: "Book",
            series_id: None,
            volume: None,
            summary: Some("Summary"),
            isbn: Some("978"),
            thumbnail_path: Some("/thumb.webp"),
            authors: &["Author"],
            author: Some("Author"),
            publish_date: Some("2020"),
            language: Some("fr"),
            analysis_status: None,
        }
    }
}

async fn insert_book(pool: &PgPool, library_id: Uuid, seed: BookSeed<'_>) -> Uuid {
    let authors: Vec<String> = seed.authors.iter().map(|a| a.to_string()).collect();
    let analysis_status = seed
        .analysis_status
        .unwrap_or(if seed.thumbnail_path.is_some() {
            "complete"
        } else {
            "cover_pending"
        });
    sqlx::query_scalar(
        "INSERT INTO books \
             (id, library_id, kind, title, series_id, volume, volume_type, \
              summary, isbn, thumbnail_path, authors, author, publish_date, language, analysis_status) \
         VALUES (gen_random_uuid(), $1, 'comic', $2, $3, $4, 'regular', \
                 $5, $6, $7, $8, $9, $10, $11, $12) \
         RETURNING id",
    )
    .bind(library_id)
    .bind(seed.title)
    .bind(seed.series_id)
    .bind(seed.volume)
    .bind(seed.summary)
    .bind(seed.isbn)
    .bind(seed.thumbnail_path)
    .bind(authors)
    .bind(seed.author)
    .bind(seed.publish_date)
    .bind(seed.language)
    .bind(analysis_status)
    .fetch_one(pool)
    .await
    .unwrap()
}

/// Insert an approved provider link for a series, optionally carrying a rating.
async fn insert_approved_link(
    pool: &PgPool,
    library_id: Uuid,
    series_id: Uuid,
    provider_rating: Option<f32>,
    provider_rating_scale: Option<f32>,
) -> Uuid {
    sqlx::query_scalar(
        "INSERT INTO external_metadata_links \
             (library_id, series_id, provider, external_id, status, provider_rating, provider_rating_scale) \
         VALUES ($1, $2, 'test', $3, 'approved', $4, $5) RETURNING id",
    )
    .bind(library_id)
    .bind(series_id)
    .bind(format!("ext:{}", Uuid::new_v4()))
    .bind(provider_rating)
    .bind(provider_rating_scale)
    .fetch_one(pool)
    .await
    .unwrap()
}

fn gap_query(library_id: Option<Uuid>) -> Query<GapSummaryQuery> {
    Query(GapSummaryQuery { library_id })
}

fn series_gap_query(library_id: Option<Uuid>, gap: &str) -> Query<ListAllSeriesQuery> {
    Query(ListAllSeriesQuery {
        q: None,
        library_id,
        reading_status: None,
        series_status: None,
        has_missing: None,
        metadata_provider: None,
        gap: Some(gap.to_string()),
        author: None,
        page: None,
        limit: None,
        has_books: None,
        no_books: None,
        shelved: None,
        sort: None,
        genre: None,
        volume_type: None,
        rated_only: None,
        max_age: None,
    })
}

fn books_gap_query(library_id: Option<Uuid>, gap: &str) -> Query<ListBooksQuery> {
    Query(ListBooksQuery {
        q: None,
        library_id,
        kind: None,
        format: None,
        series: None,
        reading_status: None,
        author: None,
        page: None,
        limit: None,
        sort: None,
        metadata_provider: None,
        gap: Some(gap.to_string()),
    })
}

async fn summary(state: &AppState, library_id: Option<Uuid>) -> GapSummary {
    let Json(summary) = get_gap_summary(State(state.clone()), gap_query(library_id))
        .await
        .unwrap();
    summary
}

async fn series_ids(state: &AppState, library_id: Uuid, gap: &str) -> Vec<Uuid> {
    let Json(page) = list_all_series(
        State(state.clone()),
        None,
        series_gap_query(Some(library_id), gap),
    )
    .await
    .unwrap();
    page.items.iter().map(|s| s.series_id).collect()
}

async fn book_ids(state: &AppState, library_id: Uuid, gap: &str) -> Vec<Uuid> {
    let Json(page) = list_books(
        State(state.clone()),
        books_gap_query(Some(library_id), gap),
        None,
    )
    .await
    .unwrap();
    page.items.iter().map(|b| b.id).collect()
}

fn sorted(mut ids: Vec<Uuid>) -> Vec<Uuid> {
    ids.sort();
    ids
}

// ---------------------------------------------------------------------------
// gap summary
// ---------------------------------------------------------------------------

#[sqlx::test(migrations = "../../infra/migrations")]
async fn gap_summary_counts_every_dimension(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;

    let complete = insert_series(&pool, library, SeriesSeed::default()).await;
    insert_series(
        &pool,
        library,
        SeriesSeed {
            name: "Empty",
            genres: &[],
            authors: &[],
            publishers: &[],
            description: None,
            start_year: None,
            cover_url: None,
            min_age: None,
            status: None,
            total_volumes: None,
        },
    )
    .await;

    insert_book(
        &pool,
        library,
        BookSeed {
            title: "Complete",
            series_id: Some(complete),
            volume: Some(1),
            ..BookSeed::default()
        },
    )
    .await;
    insert_book(
        &pool,
        library,
        BookSeed {
            title: "Empty",
            series_id: Some(complete),
            volume: Some(2),
            summary: None,
            isbn: Some(""),
            thumbnail_path: None,
            authors: &[],
            author: None,
            publish_date: None,
            language: None,
            analysis_status: Some("cover_pending"),
        },
    )
    .await;
    insert_book(
        &pool,
        library,
        BookSeed {
            title: "Partial",
            summary: None,
            isbn: None,
            ..BookSeed::default()
        },
    )
    .await;

    let summary = summary(&state, Some(library)).await;

    assert_eq!(summary.series_total, 2);
    assert_eq!(summary.series_incomplete, 1);
    assert_eq!(summary.series_no_description, 1);
    assert_eq!(summary.series_no_genre, 1);
    assert_eq!(summary.series_no_authors, 1);
    assert_eq!(summary.series_no_publishers, 1);
    assert_eq!(summary.series_no_year, 1);
    assert_eq!(summary.series_no_cover, 1);
    assert_eq!(summary.series_no_min_age, 1);
    assert_eq!(summary.series_no_status, 1);
    assert_eq!(summary.series_no_total_volumes, 1);
    assert_eq!(summary.series_no_community_score, 2);
    assert_eq!(summary.books_total, 3);
    assert_eq!(summary.books_incomplete, 2);
    assert_eq!(summary.books_no_summary, 2);
    assert_eq!(summary.books_no_isbn, 2);
    assert_eq!(summary.books_no_cover, 1);
    assert_eq!(summary.books_no_author, 1);
    assert_eq!(summary.books_no_publish_date, 1);
    assert_eq!(summary.books_no_language, 1);
    assert_eq!(summary.books_no_volume, 1);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn gap_summary_scopes_counts_to_library(pool: PgPool) {
    let state = test_state(pool.clone());
    let lib_one = create_library(&pool, "one").await;
    let lib_two = create_library(&pool, "two").await;

    insert_series(
        &pool,
        lib_one,
        SeriesSeed {
            name: "A",
            ..Default::default()
        },
    )
    .await;
    insert_series(
        &pool,
        lib_two,
        SeriesSeed {
            name: "B",
            ..Default::default()
        },
    )
    .await;
    insert_series(
        &pool,
        lib_two,
        SeriesSeed {
            name: "C",
            ..Default::default()
        },
    )
    .await;

    assert_eq!(summary(&state, Some(lib_one)).await.series_total, 1);
    assert_eq!(summary(&state, Some(lib_two)).await.series_total, 2);
    assert_eq!(summary(&state, None).await.series_total, 3);
}

// ---------------------------------------------------------------------------
// series gap filters
// ---------------------------------------------------------------------------

#[sqlx::test(migrations = "../../infra/migrations")]
async fn series_gap_filters_isolate_each_dimension(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "series-gaps").await;

    insert_series(&pool, library, SeriesSeed::default()).await;
    let no_description = insert_series(
        &pool,
        library,
        SeriesSeed {
            name: "NoDescription",
            description: None,
            ..Default::default()
        },
    )
    .await;
    let no_genre = insert_series(
        &pool,
        library,
        SeriesSeed {
            name: "NoGenre",
            genres: &[],
            ..Default::default()
        },
    )
    .await;
    let no_authors = insert_series(
        &pool,
        library,
        SeriesSeed {
            name: "NoAuthors",
            authors: &[],
            ..Default::default()
        },
    )
    .await;
    let no_publishers = insert_series(
        &pool,
        library,
        SeriesSeed {
            name: "NoPublishers",
            publishers: &[],
            ..Default::default()
        },
    )
    .await;
    let no_year = insert_series(
        &pool,
        library,
        SeriesSeed {
            name: "NoYear",
            start_year: None,
            ..Default::default()
        },
    )
    .await;
    let no_cover = insert_series(
        &pool,
        library,
        SeriesSeed {
            name: "NoCover",
            cover_url: None,
            ..Default::default()
        },
    )
    .await;
    let no_min_age = insert_series(
        &pool,
        library,
        SeriesSeed {
            name: "NoMinAge",
            min_age: None,
            ..Default::default()
        },
    )
    .await;
    let no_status = insert_series(
        &pool,
        library,
        SeriesSeed {
            name: "NoStatus",
            status: Some(""),
            ..Default::default()
        },
    )
    .await;
    let no_total_volumes = insert_series(
        &pool,
        library,
        SeriesSeed {
            name: "NoTotalVolumes",
            total_volumes: None,
            ..Default::default()
        },
    )
    .await;

    assert_eq!(
        series_ids(&state, library, "no_description").await,
        vec![no_description]
    );
    assert_eq!(
        series_ids(&state, library, "no_genre").await,
        vec![no_genre]
    );
    assert_eq!(
        series_ids(&state, library, "no_authors").await,
        vec![no_authors]
    );
    assert_eq!(
        series_ids(&state, library, "no_publishers").await,
        vec![no_publishers]
    );
    assert_eq!(series_ids(&state, library, "no_year").await, vec![no_year]);
    assert_eq!(
        series_ids(&state, library, "no_cover").await,
        vec![no_cover]
    );
    assert_eq!(
        series_ids(&state, library, "no_min_age").await,
        vec![no_min_age]
    );
    assert_eq!(
        series_ids(&state, library, "no_status").await,
        vec![no_status]
    );
    assert_eq!(
        series_ids(&state, library, "no_total_volumes").await,
        vec![no_total_volumes]
    );
    for unknown in ["not-a-gap", "unlinked"] {
        let error = list_all_series(
            State(state.clone()),
            None,
            series_gap_query(Some(library), unknown),
        )
        .await
        .err()
        .unwrap_or_else(|| panic!("gap '{unknown}' must be rejected"));

        assert_eq!(error.status, StatusCode::BAD_REQUEST);
    }
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn series_no_community_score_gap_matches_summary(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "community-score-gaps").await;

    let rated = insert_series(
        &pool,
        library,
        SeriesSeed {
            name: "Rated",
            ..Default::default()
        },
    )
    .await;
    let unrated = insert_series(
        &pool,
        library,
        SeriesSeed {
            name: "Unrated",
            ..Default::default()
        },
    )
    .await;
    let zero = insert_series(
        &pool,
        library,
        SeriesSeed {
            name: "ZeroRating",
            ..Default::default()
        },
    )
    .await;
    let no_link = insert_series(
        &pool,
        library,
        SeriesSeed {
            name: "NoLink",
            ..Default::default()
        },
    )
    .await;

    // A real rating, an approved link without rating, a zero rating (ignored by
    // the `provider_rating > 0` predicate), and no approved link at all.
    insert_approved_link(&pool, library, rated, Some(8.0), Some(10.0)).await;
    insert_approved_link(&pool, library, unrated, None, None).await;
    insert_approved_link(&pool, library, zero, Some(0.0), Some(10.0)).await;

    assert_eq!(
        sorted(series_ids(&state, library, "no_community_score").await),
        sorted(vec![unrated, zero, no_link]),
    );
    assert_eq!(
        summary(&state, Some(library))
            .await
            .series_no_community_score,
        3
    );
}

// ---------------------------------------------------------------------------
// books gap filters
// ---------------------------------------------------------------------------

#[sqlx::test(migrations = "../../infra/migrations")]
async fn books_gap_filters_isolate_each_dimension(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "books-gaps").await;
    let series = insert_series(&pool, library, SeriesSeed::default()).await;

    insert_book(
        &pool,
        library,
        BookSeed {
            title: "Complete",
            series_id: Some(series),
            volume: Some(1),
            ..Default::default()
        },
    )
    .await;
    let no_summary = insert_book(
        &pool,
        library,
        BookSeed {
            title: "NoSummary",
            series_id: Some(series),
            volume: Some(2),
            summary: None,
            ..Default::default()
        },
    )
    .await;
    let no_isbn = insert_book(
        &pool,
        library,
        BookSeed {
            title: "NoIsbn",
            series_id: Some(series),
            volume: Some(3),
            isbn: Some(""),
            ..Default::default()
        },
    )
    .await;
    let no_cover = insert_book(
        &pool,
        library,
        BookSeed {
            title: "NoCover",
            series_id: Some(series),
            volume: Some(4),
            thumbnail_path: None,
            ..Default::default()
        },
    )
    .await;
    let no_author = insert_book(
        &pool,
        library,
        BookSeed {
            title: "NoAuthor",
            series_id: Some(series),
            volume: Some(5),
            authors: &[],
            author: None,
            ..Default::default()
        },
    )
    .await;
    let no_publish_date = insert_book(
        &pool,
        library,
        BookSeed {
            title: "NoDate",
            series_id: Some(series),
            volume: Some(6),
            publish_date: None,
            ..Default::default()
        },
    )
    .await;
    let no_language = insert_book(
        &pool,
        library,
        BookSeed {
            title: "NoLanguage",
            series_id: Some(series),
            volume: Some(7),
            language: None,
            ..Default::default()
        },
    )
    .await;
    let no_volume = insert_book(
        &pool,
        library,
        BookSeed {
            title: "NoVolume",
            series_id: Some(series),
            volume: None,
            ..Default::default()
        },
    )
    .await;

    assert_eq!(
        sorted(book_ids(&state, library, "no_summary").await),
        sorted(vec![no_summary])
    );
    assert_eq!(
        sorted(book_ids(&state, library, "no_isbn").await),
        sorted(vec![no_isbn])
    );
    assert_eq!(
        sorted(book_ids(&state, library, "no_cover").await),
        sorted(vec![no_cover])
    );
    assert_eq!(
        sorted(book_ids(&state, library, "no_author").await),
        sorted(vec![no_author])
    );
    assert_eq!(
        sorted(book_ids(&state, library, "no_publish_date").await),
        sorted(vec![no_publish_date])
    );
    assert_eq!(
        sorted(book_ids(&state, library, "no_language").await),
        sorted(vec![no_language])
    );
    assert_eq!(
        sorted(book_ids(&state, library, "no_volume").await),
        sorted(vec![no_volume])
    );
    assert_eq!(book_ids(&state, library, "not-a-gap").await.len(), 8);
    assert_eq!(book_ids(&state, library, "missing_volumes").await.len(), 8);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn no_cover_only_returns_books_waiting_for_a_thumbnail(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;

    let cover_pending = insert_book(
        &pool,
        library,
        BookSeed {
            title: "Cover pending",
            thumbnail_path: None,
            ..Default::default()
        },
    )
    .await;
    let _failed = insert_book(
        &pool,
        library,
        BookSeed {
            title: "Failed",
            thumbnail_path: None,
            analysis_status: Some("failed"),
            ..Default::default()
        },
    )
    .await;
    let _discovered = insert_book(
        &pool,
        library,
        BookSeed {
            title: "Discovered",
            thumbnail_path: None,
            analysis_status: Some("discovered"),
            ..Default::default()
        },
    )
    .await;

    assert_eq!(
        sorted(book_ids(&state, library, "no_cover").await),
        sorted(vec![cover_pending])
    );
}

// ---------------------------------------------------------------------------
// books pagination
// ---------------------------------------------------------------------------

#[sqlx::test(migrations = "../../infra/migrations")]
async fn list_books_reports_total_beyond_last_page(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "main").await;

    for volume in 1..=3 {
        insert_book(
            &pool,
            library,
            BookSeed {
                title: "Book",
                series_id: None,
                volume: Some(volume),
                ..BookSeed::default()
            },
        )
        .await;
    }

    let query = |page: i64| {
        Query(ListBooksQuery {
            q: None,
            library_id: Some(library),
            kind: None,
            format: None,
            series: None,
            reading_status: None,
            author: None,
            page: Some(page),
            limit: Some(1),
            sort: None,
            metadata_provider: None,
            gap: None,
        })
    };

    // Normal page: the total comes from `COUNT(*) OVER()` in the data query.
    let Json(first) = list_books(State(state.clone()), query(1), None)
        .await
        .unwrap();
    assert_eq!(first.items.len(), 1);
    assert_eq!(first.total, 3);

    // Page past the end: no rows, but the fallback count must still report the
    // real total so pagination stays correct.
    let Json(empty) = list_books(State(state), query(10), None).await.unwrap();
    assert!(empty.items.is_empty());
    assert_eq!(empty.total, 3);
}

// ---------------------------------------------------------------------------
// incomplete filter
// ---------------------------------------------------------------------------

#[sqlx::test(migrations = "../../infra/migrations")]
async fn incomplete_series_ignores_the_cover_and_the_community_score(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "incomplete-series").await;

    // No community score anywhere, and no cover here: neither is hand-fillable.
    insert_series(
        &pool,
        library,
        SeriesSeed {
            name: "NoCover",
            cover_url: None,
            ..Default::default()
        },
    )
    .await;
    let seeds = [
        SeriesSeed {
            name: "NoDescription",
            description: Some(""),
            ..Default::default()
        },
        SeriesSeed {
            name: "NoGenre",
            genres: &[],
            ..Default::default()
        },
        SeriesSeed {
            name: "NoAuthors",
            authors: &[],
            ..Default::default()
        },
        SeriesSeed {
            name: "NoPublishers",
            publishers: &[],
            ..Default::default()
        },
        SeriesSeed {
            name: "NoYear",
            start_year: None,
            ..Default::default()
        },
        SeriesSeed {
            name: "NoMinAge",
            min_age: None,
            ..Default::default()
        },
        SeriesSeed {
            name: "NoStatus",
            status: None,
            ..Default::default()
        },
        SeriesSeed {
            name: "NoTotalVolumes",
            total_volumes: None,
            ..Default::default()
        },
    ];
    let mut expected = Vec::new();
    for seed in seeds {
        expected.push(insert_series(&pool, library, seed).await);
    }

    assert_eq!(
        sorted(series_ids(&state, library, "incomplete").await),
        sorted(expected)
    );
    assert_eq!(summary(&state, Some(library)).await.series_incomplete, 8);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn incomplete_books_ignore_the_cover(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "incomplete-books").await;
    let numbered = || BookSeed {
        volume: Some(1),
        ..Default::default()
    };

    insert_book(
        &pool,
        library,
        BookSeed {
            thumbnail_path: None,
            ..numbered()
        },
    )
    .await;
    // The legacy `author` column alone is enough to have an author.
    insert_book(
        &pool,
        library,
        BookSeed {
            authors: &[],
            ..numbered()
        },
    )
    .await;
    let seeds = [
        BookSeed {
            summary: None,
            ..numbered()
        },
        BookSeed {
            isbn: Some(""),
            ..numbered()
        },
        BookSeed {
            authors: &[],
            author: None,
            ..numbered()
        },
        BookSeed {
            publish_date: None,
            ..numbered()
        },
        BookSeed {
            language: None,
            ..numbered()
        },
        BookSeed::default(),
    ];
    let mut expected = Vec::new();
    for seed in seeds {
        expected.push(insert_book(&pool, library, seed).await);
    }

    assert_eq!(
        sorted(book_ids(&state, library, "incomplete").await),
        sorted(expected)
    );
    assert_eq!(summary(&state, Some(library)).await.books_incomplete, 6);
}

// ---------------------------------------------------------------------------
// per-series gaps
// ---------------------------------------------------------------------------

async fn series_gaps(state: &AppState, ids: String) -> Result<Vec<SeriesGaps>, ApiError> {
    get_series_gaps(State(state.clone()), Query(SeriesGapsQuery { ids }))
        .await
        .map(|Json(gaps)| gaps)
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn series_gaps_agree_with_the_list_filters(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "series-detail").await;
    let empty = insert_series(
        &pool,
        library,
        SeriesSeed {
            name: "Empty",
            genres: &[],
            authors: &[],
            publishers: &[],
            description: None,
            start_year: None,
            cover_url: None,
            min_age: None,
            status: None,
            total_volumes: None,
        },
    )
    .await;
    let complete = insert_series(&pool, library, SeriesSeed::default()).await;
    let link = insert_approved_link(&pool, library, complete, Some(8.0), Some(10.0)).await;

    let gaps = series_gaps(&state, format!("{empty},{complete},{}", Uuid::new_v4()))
        .await
        .unwrap();

    assert_eq!(gaps.len(), 2, "unknown ids are omitted");
    let of = |id: Uuid| gaps.iter().find(|g| g.series_id == id).unwrap();
    assert!(of(complete).gaps.is_empty());
    assert_eq!(of(complete).link_id, Some(link));
    assert_eq!(of(complete).link_provider.as_deref(), Some("test"));
    assert_eq!(of(empty).link_id, None);
    assert_eq!(of(empty).gaps.len(), 10);
    for gap in &of(empty).gaps {
        assert_eq!(series_ids(&state, library, gap).await, vec![empty], "{gap}");
    }
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn series_gaps_link_prefers_the_primary_provider(pool: PgPool) {
    let state = test_state(pool.clone());
    let library = create_library(&pool, "series-links").await;
    let series = insert_series(&pool, library, SeriesSeed::default()).await;
    let primary = insert_approved_link(&pool, library, series, None, None).await;
    sqlx::query(
        "UPDATE external_metadata_links SET is_primary = true, provider = 'main' WHERE id = $1",
    )
    .bind(primary)
    .execute(&pool)
    .await
    .unwrap();
    insert_approved_link(&pool, library, series, None, None).await;

    let gaps = series_gaps(&state, series.to_string()).await.unwrap();

    assert_eq!(gaps[0].link_id, Some(primary));
    assert_eq!(gaps[0].link_provider.as_deref(), Some("main"));
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn series_gaps_validate_the_ids(pool: PgPool) {
    let state = test_state(pool.clone());

    assert!(series_gaps(&state, String::new()).await.unwrap().is_empty());
    let too_many = vec![Uuid::new_v4().to_string(); MAX_DETAIL_IDS + 1].join(",");
    for ids in ["nope".to_string(), too_many] {
        let error = series_gaps(&state, ids).await.err().unwrap();
        assert_eq!(error.status, StatusCode::BAD_REQUEST);
    }
}
