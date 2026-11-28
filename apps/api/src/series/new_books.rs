use axum::extract::{Extension, Query, State};
use axum::Json;
use serde::Deserialize;
use utoipa::ToSchema;

use crate::auth::AuthUser;
use crate::books::files::current_book_file_join;
use crate::books::BookItem;
use crate::error::ApiError;
use crate::state::AppState;

#[derive(Deserialize, ToSchema)]
pub struct NewBooksQuery {
    #[schema(value_type = Option<i64>, example = 20)]
    pub limit: Option<i64>,
}

/// List the next unread tome of series the reader has already completed a tome of.
///
/// This is the home "new in your series" row: one book per series, the next one
/// to read (lowest unread volume), and the series are ordered by the creation
/// date of that tome (`books.created_at DESC`). Books already read or in
/// progress are excluded (the latter belong to the continue-reading hero), as
/// are series the reader shelved or hid through genre restrictions.
#[utoipa::path(
    get,
    path = "/books/new-in-series",
    tag = "series",
    params(
        ("limit" = Option<i64>, Query, description = "Max items to return (default 20, max 50)"),
    ),
    responses(
        (status = 200, body = Vec<BookItem>),
        (status = 401, description = "Unauthorized"),
    ),
    security(("Bearer" = []))
)]
pub async fn new_books_in_read_series(
    State(state): State<AppState>,
    user: Option<Extension<AuthUser>>,
    Query(query): Query<NewBooksQuery>,
) -> Result<Json<Vec<BookItem>>, ApiError> {
    let Some(user_id) = user.map(|u| u.0.user_id) else {
        // Without a reader there is no completed tome → nothing to surface
        return Ok(Json(vec![]));
    };
    let limit = query.limit.unwrap_or(20).clamp(1, 50);

    let sql = format!(
        r#"
        -- Start from the reader's completed tomes (small set) instead of scanning all series
        WITH user_progress AS (
            SELECT book_id, status, current_page, last_read_at
            FROM book_reading_progress
            WHERE user_id = $2
        ),
        read_series AS (
            SELECT DISTINCT b.series_id
            FROM user_progress up
            JOIN books b ON b.id = up.book_id
            WHERE up.status = 'read' AND b.series_id IS NOT NULL
        ),
        candidates AS (
            SELECT
                b.id, b.library_id, b.kind, b.format, b.title, b.author, b.authors,
                s.name AS series, b.series_id, b.volume, b.volume_type,
                b.language, b.page_count, b.thumbnail_path, b.updated_at,
                b.summary, b.isbn, b.publish_date, bf.size_bytes, b.created_at,
                COALESCE(up.status, 'unread') AS reading_status,
                up.current_page AS reading_current_page,
                up.last_read_at AS reading_last_read_at,
                ROW_NUMBER() OVER (
                    PARTITION BY b.series_id
                    ORDER BY b.volume NULLS LAST, b.title, b.created_at, b.id
                ) AS rn
            FROM read_series rs
            JOIN books b ON b.series_id = rs.series_id
            JOIN series s ON s.id = b.series_id
            {current_file}
            LEFT JOIN user_progress up ON up.book_id = b.id
            WHERE COALESCE(up.status, 'unread') = 'unread'
              -- Specials never become the next tome, unless the series has nothing else.
              AND (
                  b.volume_type <> 'hs'
                  OR NOT EXISTS (
                      SELECT 1 FROM books bx
                      WHERE bx.series_id = b.series_id AND bx.volume_type <> 'hs'
                  )
              )
              AND NOT EXISTS (
                  SELECT 1 FROM user_genre_restrictions ugr
                  WHERE ugr.user_id = $2 AND ugr.genre = ANY(s.genres)
              )
              AND NOT EXISTS (
                  SELECT 1 FROM series_user_shelves sus
                  WHERE sus.user_id = $2 AND sus.series_id = s.id
              )
        )
        SELECT id, library_id, kind, format, title, author, authors, series, series_id, volume, volume_type,
               language, page_count, thumbnail_path, updated_at, summary, isbn, publish_date, size_bytes,
               reading_status, reading_current_page, reading_last_read_at
        FROM candidates
        WHERE rn = 1
        ORDER BY created_at DESC, id
        LIMIT $1
        "#,
        current_file = current_book_file_join!("size_bytes"),
    );

    let rows = sqlx::query(sqlx::AssertSqlSafe(sql.as_str()))
        .bind(limit)
        .bind(user_id)
        .fetch_all(&state.pool)
        .await?;

    Ok(Json(rows.iter().map(BookItem::from_row).collect()))
}

#[cfg(test)]
mod tests {
    use super::*;

    use axum::extract::{Query, State};
    use axum::Extension;
    use chrono::{DateTime, Utc};
    use sqlx::PgPool;
    use uuid::Uuid;

    use crate::state::test_state;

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
            "INSERT INTO series (id, library_id, name) \
             VALUES (gen_random_uuid(), $1, $2) RETURNING id",
        )
        .bind(library_id)
        .bind(name)
        .fetch_one(pool)
        .await
        .unwrap()
    }

    async fn create_book(
        pool: &PgPool,
        library_id: Uuid,
        series_id: Uuid,
        title: &str,
        volume: i32,
        created_at: DateTime<Utc>,
    ) -> Uuid {
        sqlx::query_scalar(
            "INSERT INTO books \
                 (id, library_id, kind, title, series_id, volume, volume_type, authors, page_count, created_at) \
             VALUES (gen_random_uuid(), $1, 'comic', $2, $3, $4, 'regular', '{}', 10, $5) RETURNING id",
        )
        .bind(library_id)
        .bind(title)
        .bind(series_id)
        .bind(volume)
        .bind(created_at)
        .fetch_one(pool)
        .await
        .unwrap()
    }

    async fn create_user(pool: &PgPool, name: &str) -> Uuid {
        sqlx::query_scalar(
            "INSERT INTO users (id, username) VALUES (gen_random_uuid(), $1) RETURNING id",
        )
        .bind(name)
        .fetch_one(pool)
        .await
        .unwrap()
    }

    async fn set_status(pool: &PgPool, user_id: Uuid, book_id: Uuid, status: &str) {
        sqlx::query(
            "INSERT INTO book_reading_progress (book_id, user_id, status, current_page, last_read_at) \
             VALUES ($1, $2, $3, 0, NOW()) \
             ON CONFLICT (book_id, user_id) DO UPDATE SET status = EXCLUDED.status",
        )
        .bind(book_id)
        .bind(user_id)
        .bind(status)
        .execute(pool)
        .await
        .unwrap();
    }

    fn at(day: u32) -> DateTime<Utc> {
        DateTime::parse_from_rfc3339(&format!("2026-01-{day:02}T10:00:00Z"))
            .unwrap()
            .with_timezone(&Utc)
    }

    #[sqlx::test(migrations = "../../infra/migrations")]
    async fn returns_the_next_unread_tome_of_each_read_series_by_creation(pool: PgPool) {
        let state = test_state(pool.clone());
        let library = create_library(&pool, "main").await;
        let older_series = create_series(&pool, library, "Older series").await;
        let newer_series = create_series(&pool, library, "Newer series").await;
        let other_series = create_series(&pool, library, "Other series").await;
        let user = create_user(&pool, "reader").await;

        let older_read = create_book(&pool, library, older_series, "Older 1", 1, at(1)).await;
        let older_next = create_book(&pool, library, older_series, "Older 2", 2, at(2)).await;
        create_book(&pool, library, older_series, "Older 3", 3, at(3)).await;

        let newer_read = create_book(&pool, library, newer_series, "Newer 1", 1, at(4)).await;
        let newer_next = create_book(&pool, library, newer_series, "Newer 2", 2, at(5)).await;
        create_book(&pool, library, newer_series, "Newer 3", 3, at(6)).await;
        let in_progress = create_book(&pool, library, newer_series, "Newer 4", 4, at(7)).await;

        let other = create_book(&pool, library, other_series, "Other 1", 1, at(8)).await;

        set_status(&pool, user, older_read, "read").await;
        set_status(&pool, user, newer_read, "read").await;
        set_status(&pool, user, in_progress, "reading").await;

        let Json(books) = new_books_in_read_series(
            State(state),
            Some(Extension(AuthUser { user_id: user })),
            Query(NewBooksQuery { limit: None }),
        )
        .await
        .unwrap();

        // One tome per series: the lowest unread volume, not every unread tome.
        let ids: Vec<Uuid> = books.iter().map(|book| book.id).collect();
        assert_eq!(ids, vec![newer_next, older_next]);
        assert!(ids.iter().all(|id| *id != older_read
            && *id != newer_read
            && *id != in_progress
            && *id != other));
        assert_eq!(books[0].reading_status, "unread");
    }

    #[sqlx::test(migrations = "../../infra/migrations")]
    async fn skips_specials_when_a_regular_tome_is_available(pool: PgPool) {
        let state = test_state(pool.clone());
        let library = create_library(&pool, "main").await;
        let series = create_series(&pool, library, "With specials").await;
        let user = create_user(&pool, "reader").await;

        let read = create_book(&pool, library, series, "Vol 1", 1, at(1)).await;
        let next = create_book(&pool, library, series, "Vol 5", 5, at(2)).await;
        let special = create_book(&pool, library, series, "Bonus", 2, at(3)).await;
        sqlx::query("UPDATE books SET volume_type = 'hs' WHERE id = $1")
            .bind(special)
            .execute(&pool)
            .await
            .unwrap();
        set_status(&pool, user, read, "read").await;

        let Json(books) = new_books_in_read_series(
            State(state),
            Some(Extension(AuthUser { user_id: user })),
            Query(NewBooksQuery { limit: None }),
        )
        .await
        .unwrap();

        let ids: Vec<Uuid> = books.iter().map(|book| book.id).collect();
        assert_eq!(ids, vec![next]);
    }

    #[sqlx::test(migrations = "../../infra/migrations")]
    async fn series_membership_requires_a_completed_tome(pool: PgPool) {
        let state = test_state(pool.clone());
        let library = create_library(&pool, "main").await;
        let series = create_series(&pool, library, "Started only").await;
        let user = create_user(&pool, "reader").await;

        let started = create_book(&pool, library, series, "Vol 1", 1, at(1)).await;
        let next = create_book(&pool, library, series, "Vol 2", 2, at(2)).await;
        set_status(&pool, user, started, "reading").await;

        let Json(books) = new_books_in_read_series(
            State(state),
            Some(Extension(AuthUser { user_id: user })),
            Query(NewBooksQuery { limit: None }),
        )
        .await
        .unwrap();

        assert!(books.is_empty(), "only a started tome must not qualify");
        assert!(!books.iter().any(|book| book.id == next));
    }

    #[sqlx::test(migrations = "../../infra/migrations")]
    async fn hides_shelved_series_and_genre_restrictions(pool: PgPool) {
        let state = test_state(pool.clone());
        let library = create_library(&pool, "main").await;
        let shelved = create_series(&pool, library, "Shelved").await;
        let restricted = create_series(&pool, library, "Restricted").await;
        let visible = create_series(&pool, library, "Visible").await;
        let user = create_user(&pool, "reader").await;

        let shelved_read = create_book(&pool, library, shelved, "S1", 1, at(1)).await;
        let shelved_new = create_book(&pool, library, shelved, "S2", 2, at(2)).await;
        let restricted_read = create_book(&pool, library, restricted, "R1", 1, at(1)).await;
        let restricted_new = create_book(&pool, library, restricted, "R2", 2, at(2)).await;
        let visible_read = create_book(&pool, library, visible, "V1", 1, at(1)).await;
        let visible_new = create_book(&pool, library, visible, "V2", 2, at(2)).await;

        sqlx::query("UPDATE series SET genres = ARRAY['Horror'] WHERE id = $1")
            .bind(restricted)
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO series_user_shelves (user_id, series_id) VALUES ($1, $2)")
            .bind(user)
            .bind(shelved)
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO user_genre_restrictions (user_id, genre) VALUES ($1, 'Horror')")
            .bind(user)
            .execute(&pool)
            .await
            .unwrap();

        for book in [shelved_read, restricted_read, visible_read] {
            set_status(&pool, user, book, "read").await;
        }

        let Json(books) = new_books_in_read_series(
            State(state),
            Some(Extension(AuthUser { user_id: user })),
            Query(NewBooksQuery { limit: None }),
        )
        .await
        .unwrap();

        let ids: Vec<Uuid> = books.iter().map(|book| book.id).collect();
        assert_eq!(ids, vec![visible_new]);
        assert!(!ids.contains(&shelved_new));
        assert!(!ids.contains(&restricted_new));
    }

    #[sqlx::test(migrations = "../../infra/migrations")]
    async fn honours_limit_and_returns_empty_without_a_reader(pool: PgPool) {
        let state = test_state(pool.clone());
        let library = create_library(&pool, "main").await;
        let series = create_series(&pool, library, "S").await;
        let newest_series = create_series(&pool, library, "T").await;
        let user = create_user(&pool, "reader").await;

        let read = create_book(&pool, library, series, "Vol 1", 1, at(1)).await;
        create_book(&pool, library, series, "Vol 2", 2, at(2)).await;
        create_book(&pool, library, series, "Vol 3", 3, at(3)).await;
        let newest_series_read = create_book(&pool, library, newest_series, "T1", 1, at(4)).await;
        let newest_next = create_book(&pool, library, newest_series, "T2", 2, at(5)).await;
        set_status(&pool, user, read, "read").await;
        set_status(&pool, user, newest_series_read, "read").await;

        let Json(limited) = new_books_in_read_series(
            State(state.clone()),
            Some(Extension(AuthUser { user_id: user })),
            Query(NewBooksQuery { limit: Some(1) }),
        )
        .await
        .unwrap();
        let ids: Vec<Uuid> = limited.iter().map(|book| book.id).collect();
        assert_eq!(ids, vec![newest_next]);

        let Json(anonymous) =
            new_books_in_read_series(State(state), None, Query(NewBooksQuery { limit: None }))
                .await
                .unwrap();
        assert!(anonymous.is_empty());
    }
}
