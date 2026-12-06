//! Tests for `GET /series/{series_id}/metadata`.
//!
//! `book_author` / `book_language` fall back to a book of the series when the
//! series row carries neither. That fallback used to be an unordered
//! `LIMIT 1`, so the answer depended on the physical row order and could flip
//! after any `UPDATE books` (every `PATCH /series/{id}` rewrites them). The
//! fallback now reads the first tome: regular volumes first, then volume
//! number, title and id.

use axum::extract::{Path, State};
use uuid::Uuid;

use crate::series::ongoing::get_series_metadata_by_id;
use crate::state::test_state;

use super::{create_series, create_test_library};

#[allow(clippy::too_many_arguments)]
async fn create_book_metadata(
    pool: &sqlx::PgPool,
    lib_id: Uuid,
    series_id: Uuid,
    title: &str,
    volume: Option<i32>,
    volume_type: &str,
    author: Option<&str>,
    language: Option<&str>,
) -> Uuid {
    sqlx::query_scalar::<_, Uuid>(
        "INSERT INTO books (id, library_id, title, kind, format, series_id, volume, volume_type, author, language) \
         VALUES (gen_random_uuid(), $1, $2, 'comic', 'cbz', $3, $4, $5, $6, $7) RETURNING id",
    )
    .bind(lib_id)
    .bind(title)
    .bind(series_id)
    .bind(volume)
    .bind(volume_type)
    .bind(author)
    .bind(language)
    .fetch_one(pool)
    .await
    .unwrap()
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn metadata_book_author_comes_from_first_regular_tome(pool: sqlx::PgPool) {
    let lib_id = create_test_library(&pool, "metadata_first_tome").await;
    let series_id = create_series(&pool, lib_id, "Berserk").await;

    // A hors-série numbered 0 comes first in the `(series_id, volume)` index,
    // so an unordered `LIMIT 1` picks it instead of the first regular tome.
    create_book_metadata(
        &pool,
        lib_id,
        series_id,
        "Berserk HS",
        Some(0),
        "hs",
        Some("HS Author"),
        Some("en"),
    )
    .await;
    create_book_metadata(
        &pool,
        lib_id,
        series_id,
        "Berserk T2",
        Some(2),
        "regular",
        Some("T2 Author"),
        Some("en"),
    )
    .await;
    create_book_metadata(
        &pool,
        lib_id,
        series_id,
        "Berserk T1",
        Some(1),
        "regular",
        Some("T1 Author"),
        Some("ja"),
    )
    .await;

    let meta = get_series_metadata_by_id(State(test_state(pool.clone())), None, Path(series_id))
        .await
        .unwrap()
        .0;

    assert_eq!(meta.book_author.as_deref(), Some("T1 Author"));
    assert_eq!(meta.book_language.as_deref(), Some("ja"));
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn metadata_fallback_stays_stable_after_book_rewrite(pool: sqlx::PgPool) {
    let lib_id = create_test_library(&pool, "metadata_stable").await;
    let series_id = create_series(&pool, lib_id, "Berserk").await;

    create_book_metadata(
        &pool,
        lib_id,
        series_id,
        "Berserk HS",
        None,
        "hs",
        None,
        None,
    )
    .await;
    create_book_metadata(
        &pool,
        lib_id,
        series_id,
        "Berserk T1",
        Some(1),
        "regular",
        Some("T1 Author"),
        Some("ja"),
    )
    .await;

    let before = get_series_metadata_by_id(State(test_state(pool.clone())), None, Path(series_id))
        .await
        .unwrap()
        .0;

    // Same statement `PATCH /series/{series_id}` runs on every edit: it rewrites
    // every book row of the series.
    sqlx::query("UPDATE books SET author = author, language = language, updated_at = NOW() WHERE series_id = $1")
        .bind(series_id)
        .execute(&pool)
        .await
        .unwrap();

    let after = get_series_metadata_by_id(State(test_state(pool.clone())), None, Path(series_id))
        .await
        .unwrap()
        .0;

    assert_eq!(before.book_author, after.book_author);
    assert_eq!(before.book_language, after.book_language);
    assert_eq!(after.book_author.as_deref(), Some("T1 Author"));
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn metadata_prefers_series_level_book_author(pool: sqlx::PgPool) {
    let lib_id = create_test_library(&pool, "metadata_series_author").await;
    let series_id = create_series(&pool, lib_id, "Berserk").await;

    sqlx::query("UPDATE series SET book_author = $2, book_language = $3 WHERE id = $1")
        .bind(series_id)
        .bind("Series Author")
        .bind("fr")
        .execute(&pool)
        .await
        .unwrap();

    create_book_metadata(
        &pool,
        lib_id,
        series_id,
        "Berserk T1",
        Some(1),
        "regular",
        Some("Book Author"),
        Some("en"),
    )
    .await;

    let meta = get_series_metadata_by_id(State(test_state(pool.clone())), None, Path(series_id))
        .await
        .unwrap()
        .0;

    assert_eq!(meta.book_author.as_deref(), Some("Series Author"));
    assert_eq!(meta.book_language.as_deref(), Some("fr"));
}
