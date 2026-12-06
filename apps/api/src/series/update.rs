use axum::extract::Extension;
use axum::{
    extract::{Path, State},
    Json,
};
use serde::{Deserialize, Serialize};
use sqlx::Row;
use utoipa::ToSchema;
use uuid::Uuid;

use super::helpers::resolve_library_id;
use crate::{auth::AuthUser, error::ApiError, state::AppState};

#[derive(Deserialize, ToSchema)]
pub struct UpdateSeriesRequest {
    pub new_name: String,
    /// Series-level authors list (stored in series)
    #[serde(default)]
    pub authors: Vec<String>,
    #[serde(default)]
    pub genres: Vec<String>,
    /// Per-book author propagation: absent = keep books unchanged, present = overwrite all books
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub author: Option<Option<String>>,
    /// Per-book language propagation: absent = keep books unchanged, present = overwrite all books
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub language: Option<Option<String>>,
    pub description: Option<String>,
    #[serde(default)]
    pub publishers: Vec<String>,
    pub start_year: Option<i32>,
    /// Recommended minimum age in years (0 = all ages), null to clear.
    ///
    /// A series tagged `🔞 Mature` never stores less than 16: a lower value (or
    /// null) is raised to the floor, see `stripstream_core::min_age`.
    pub min_age: Option<i32>,
    pub total_volumes: Option<i32>,
    /// Series status: "ongoing", "ended", "hiatus", "cancelled", or null
    pub status: Option<String>,
    /// Fields locked from external metadata sync
    #[serde(default)]
    pub locked_fields: Option<serde_json::Value>,
}

#[derive(Serialize, ToSchema)]
pub struct UpdateSeriesResponse {
    /// Number of books rewritten by the `author` / `language` propagation.
    /// `0` when the request did not ask for propagation: the series row is
    /// still updated, the books are left untouched.
    pub updated: u64,
}

/// Update metadata for all books in a series (deprecated: use PATCH /series/{series_id})
#[deprecated]
#[utoipa::path(
    patch,
    path = "/libraries/{library_id}/series/{series_id}",
    tag = "series (deprecated)",
    params(
        ("library_id" = String, Path, description = "Library UUID"),
        ("series_id" = String, Path, description = "Series UUID"),
    ),
    request_body = UpdateSeriesRequest,
    responses(
        (status = 200, body = UpdateSeriesResponse),
        (status = 400, description = "Invalid request"),
        (status = 401, description = "Unauthorized"),
        (status = 403, description = "Forbidden - Admin scope required"),
        (status = 404, description = "Series not found"),
    ),
    security(("Bearer" = []))
)]
pub async fn update_series(
    State(state): State<AppState>,
    Path((library_id, series_id)): Path<(Uuid, Uuid)>,
    Json(body): Json<UpdateSeriesRequest>,
) -> Result<Json<UpdateSeriesResponse>, ApiError> {
    let new_name = body.new_name.trim().to_string();
    if new_name.is_empty() {
        return Err(ApiError::bad_request("series name cannot be empty"));
    }

    if let Some(min_age) = body.min_age {
        if !(0..=100).contains(&min_age) {
            return Err(ApiError::bad_request("min_age must be between 0 and 100"));
        }
    }

    // Verify the series exists
    let old_row =
        sqlx::query("SELECT name, original_name FROM series WHERE id = $1 AND library_id = $2")
            .bind(series_id)
            .bind(library_id)
            .fetch_optional(&state.pool)
            .await?
            .ok_or_else(|| ApiError::not_found("series not found"))?;
    let old_name: String = old_row.get("name");

    // author/language: None = absent (keep books unchanged), Some(v) = apply to all books
    let apply_author = body.author.is_some();
    let author_value = body
        .author
        .flatten()
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let apply_language = body.language.is_some();
    let language_value = body
        .language
        .flatten()
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let description = body
        .description
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let publishers: Vec<String> = body
        .publishers
        .iter()
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty())
        .collect();
    let authors: Vec<String> = body
        .authors
        .iter()
        .map(|a| a.trim().to_string())
        .filter(|a| !a.is_empty())
        .collect();
    let genres: Vec<String> = body
        .genres
        .iter()
        .map(|g| g.trim().to_string())
        .filter(|g| !g.is_empty())
        .collect();
    // A mature series cannot advertise a lower age than its floor, whatever
    // the form sent (the storage-layer trigger enforces the same invariant for
    // the paths that do not go through this handler).
    let min_age = stripstream_core::min_age::enforce(&genres, body.min_age);
    let locked_fields = crate::metadata::sanitize_series_locks(body.locked_fields.as_ref());

    // 1. Update books: author/language only if opted-in. Without propagation
    // the statement must not run at all: it would rewrite every book row (and
    // bump `updated_at`), which reshuffles physical order for no reason.
    let result = sqlx::query(
        "UPDATE books \
         SET author = CASE WHEN $2 THEN $3 ELSE author END, \
             language = CASE WHEN $4 THEN $5 ELSE language END, \
             updated_at = NOW() \
         WHERE series_id = $1 \
           AND ($2 OR $4)",
    )
    .bind(series_id)
    .bind(apply_author)
    .bind(&author_value)
    .bind(apply_language)
    .bind(&language_value)
    .execute(&state.pool)
    .await?;

    // 2. Update the series row (name, metadata, original_name tracking)
    let is_rename = new_name != old_name;
    let original_name: Option<String> = if is_rename {
        // Use existing original_name if set (chained renames: A->B->C), otherwise use old name
        let existing_original: Option<String> = old_row.get("original_name");
        Some(existing_original.unwrap_or_else(|| old_name.clone()))
    } else {
        None
    };

    sqlx::query(
        r#"
        UPDATE series
        SET name = $2,
            authors = $3,
            description = $4,
            publishers = $5,
            start_year = $6,
            total_volumes = $7,
            status = $8,
            locked_fields = $9,
            book_author = CASE WHEN $10 THEN $11 ELSE book_author END,
            book_language = CASE WHEN $12 THEN $13 ELSE book_language END,
            original_name = COALESCE($14, original_name),
            genres = $15,
            min_age = $16,
            updated_at = NOW()
        WHERE id = $1
        "#,
    )
    .bind(series_id)
    .bind(&new_name)
    .bind(&authors)
    .bind(&description)
    .bind(&publishers)
    .bind(body.start_year)
    .bind(body.total_volumes)
    .bind(&body.status)
    .bind(&locked_fields)
    .bind(apply_author)
    .bind(&author_value)
    .bind(apply_language)
    .bind(&language_value)
    .bind(&original_name)
    .bind(&genres)
    .bind(min_age)
    .execute(&state.pool)
    .await?;

    Ok(Json(UpdateSeriesResponse {
        updated: result.rows_affected(),
    }))
}

/// Update a series by its UUID (resolves library_id internally)
#[utoipa::path(
    patch,
    path = "/series/{series_id}",
    tag = "series",
    params(
        ("series_id" = String, Path, description = "Series UUID"),
    ),
    request_body = UpdateSeriesRequest,
    responses(
        (status = 200, body = UpdateSeriesResponse),
        (status = 400, description = "Invalid request"),
        (status = 401, description = "Unauthorized"),
        (status = 404, description = "Series not found"),
    ),
    security(("Bearer" = []))
)]
#[allow(deprecated)]
pub async fn update_series_by_id(
    state: State<AppState>,
    _user: Option<Extension<AuthUser>>,
    Path(series_id): Path<Uuid>,
    body: Json<UpdateSeriesRequest>,
) -> Result<Json<UpdateSeriesResponse>, ApiError> {
    let library_id = resolve_library_id(&state.pool, series_id).await?;
    update_series(state, Path((library_id, series_id)), body).await
}

// ─── Deletion helpers ─────────────────────────────────────────────────────────

/// Snapshot a series into `archived_series` (idempotent upsert) and preserve its
/// AniList link before the `ON DELETE CASCADE` wipes `anilist_series_links`.
///
/// Used by manual deletion so series metadata can be restored if the files are
/// re-added to disk later.
pub(crate) async fn archive_series_row(
    conn: &mut sqlx::PgConnection,
    series_id: Uuid,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        r#"
        INSERT INTO archived_series (id, library_id, name, description, authors, publishers, genres,
                                     start_year, min_age, total_volumes, status, locked_fields, original_name,
                                     book_author, book_language, cover_url, created_at, updated_at)
        SELECT id, library_id, name, description, authors, publishers, genres,
               start_year, min_age, total_volumes, status, locked_fields, original_name,
               book_author, book_language, cover_url, created_at, updated_at
        FROM series WHERE id = $1
        ON CONFLICT (id) DO UPDATE SET
            name = EXCLUDED.name, description = EXCLUDED.description,
            authors = EXCLUDED.authors, publishers = EXCLUDED.publishers,
            genres = EXCLUDED.genres, start_year = EXCLUDED.start_year,
            min_age = EXCLUDED.min_age,
            total_volumes = EXCLUDED.total_volumes, status = EXCLUDED.status,
            locked_fields = EXCLUDED.locked_fields, cover_url = EXCLUDED.cover_url,
            updated_at = EXCLUDED.updated_at, archived_at = NOW()
        "#,
    )
    .bind(series_id)
    .execute(&mut *conn)
    .await?;

    // Preserve the AniList link before the CASCADE delete wipes anilist_series_links.
    sqlx::query(
        r#"
        UPDATE archived_series aseries
        SET anilist_id    = asl.anilist_id,
            anilist_title = asl.anilist_title,
            anilist_url   = asl.anilist_url
        FROM anilist_series_links asl
        WHERE asl.series_id = aseries.id
          AND aseries.id = $1
          AND asl.anilist_id IS NOT NULL
          AND aseries.anilist_id IS NULL
        "#,
    )
    .bind(series_id)
    .execute(&mut *conn)
    .await?;

    Ok(())
}

/// Archive and delete a series that no longer has any book, replicating the
/// scanner's orphan-series cleanup so deleting the last book does not require
/// queuing a library scan.
///
/// Discovery series (still linked to metadata or a wishlist download) are
/// preserved. Returns `true` when the series was actually removed.
pub(crate) async fn prune_series_if_empty(
    pool: &sqlx::PgPool,
    series_id: Uuid,
) -> Result<bool, sqlx::Error> {
    let mut tx = pool.begin().await?;

    // Lock the series row: inserting or moving a book into it takes a
    // `FOR KEY SHARE` lock on the referenced row, so no book can appear
    // between the emptiness check and the delete.
    let locked: Option<Uuid> = sqlx::query_scalar("SELECT id FROM series WHERE id = $1 FOR UPDATE")
        .bind(series_id)
        .fetch_optional(&mut *tx)
        .await?;
    if locked.is_none() {
        return Ok(false);
    }

    let prunable = sqlx::query_scalar::<_, bool>(
        "SELECT NOT EXISTS(SELECT 1 FROM books WHERE series_id = $1)
            AND NOT EXISTS(SELECT 1 FROM external_metadata_links WHERE series_id = $1)
            AND NOT EXISTS(SELECT 1 FROM available_downloads WHERE series_id = $1)",
    )
    .bind(series_id)
    .fetch_one(&mut *tx)
    .await?;
    if !prunable {
        return Ok(false);
    }

    archive_series_row(&mut tx, series_id).await?;

    let deleted = sqlx::query_scalar::<_, Uuid>(
        "DELETE FROM series WHERE id = $1 \
         AND NOT EXISTS (SELECT 1 FROM books WHERE series_id = $1) RETURNING id",
    )
    .bind(series_id)
    .fetch_optional(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(deleted.is_some())
}

/// Delete an entire series (deprecated: use DELETE /series/{series_id})
#[deprecated]
#[utoipa::path(
    delete,
    path = "/libraries/{library_id}/series/{series_id}",
    tag = "series (deprecated)",
    params(
        ("library_id" = String, Path, description = "Library UUID"),
        ("series_id" = String, Path, description = "Series UUID"),
    ),
    responses(
        (status = 200, description = "Series deleted"),
        (status = 404, description = "Series not found"),
        (status = 401, description = "Unauthorized"),
    ),
    security(("Bearer" = []))
)]
pub async fn delete_series(
    State(state): State<AppState>,
    _user: Option<Extension<AuthUser>>,
    Path((library_id, series_id)): Path<(Uuid, Uuid)>,
) -> Result<Json<crate::responses::DeletedResponse>, ApiError> {
    // Every DB write is atomic; files are only removed once the commit
    // succeeded, so a failed deletion never leaves rows pointing at lost files.
    let mut tx = state.pool.begin().await?;
    let cleanup =
        delete_series_core(&mut tx, &state.library_root, library_id, series_id, true).await?;
    tx.commit().await?;
    cleanup.run(&state.pool, library_id).await?;

    Ok(Json(crate::responses::DeletedResponse::new(library_id)))
}

/// Files left on disk by [`delete_series_core`], to remove after COMMIT.
#[derive(Debug, Default)]
pub(crate) struct SeriesFileCleanup {
    series_name: String,
    series_id: Uuid,
    /// Physical book files.
    files: Vec<String>,
    /// Thumbnail files.
    thumbnails: Vec<String>,
    /// Series directory derived from a real book path (never from the name).
    series_dir: Option<String>,
    /// A book path could not be resolved inside the library root.
    invalid_paths: bool,
}

impl SeriesFileCleanup {
    /// Remove the files of a committed series deletion. When a file cannot be
    /// removed (or a path was invalid) a scan is queued to reconcile the index
    /// with the disk — the only case where a series deletion needs a scan.
    pub(crate) async fn run(self, pool: &sqlx::PgPool, library_id: Uuid) -> Result<(), ApiError> {
        let Self {
            series_name,
            series_id,
            files,
            thumbnails,
            series_dir,
            invalid_paths,
        } = self;

        let deletion_failed = tokio::task::spawn_blocking(move || {
            let mut failed = invalid_paths;
            for physical in &files {
                match std::fs::remove_file(physical) {
                    Ok(()) => {}
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                    Err(e) => {
                        failed = true;
                        tracing::warn!("[SERIES] Failed to delete file {}: {}", physical, e);
                    }
                }
            }
            for thumb in &thumbnails {
                let _ = std::fs::remove_file(thumb);
            }
            if let Some(ref dir) = series_dir {
                if std::path::Path::new(dir).exists() {
                    // Non-recursive: shared folders like Oneshots/ are preserved
                    // when they still contain other books.
                    match std::fs::remove_dir(dir) {
                        Ok(()) => tracing::info!("[SERIES] Deleted series directory: {}", dir),
                        Err(e) if e.kind() == std::io::ErrorKind::DirectoryNotEmpty => {
                            tracing::info!("[SERIES] Directory not empty, keeping: {}", dir);
                        }
                        Err(e) => tracing::warn!(
                            "[SERIES] Failed to delete series directory {}: {}",
                            dir,
                            e
                        ),
                    }
                }
            }
            failed
        })
        .await
        .map_err(|e| ApiError::internal(format!("file cleanup task failed: {e}")))?;

        if deletion_failed {
            let scan_job_id = Uuid::new_v4();
            sqlx::query(
                "INSERT INTO index_jobs (id, library_id, type, status) VALUES ($1, $2, 'scan', 'pending')",
            )
            .bind(scan_job_id)
            .bind(library_id)
            .execute(pool)
            .await?;

            tracing::warn!(
                "[SERIES] Some files could not be deleted for series '{}' ({}), queued scan job {} to reconcile",
                series_name,
                series_id,
                scan_job_id
            );
        }
        Ok(())
    }
}

/// Deletes a series row and its books from the database (archiving them
/// first) and returns the files to remove once the caller has committed.
///
/// Callers run it inside a transaction and only call
/// [`SeriesFileCleanup::run`] after a successful COMMIT, so a failed deletion
/// never loses files. `delete_files` must be `false` for the orphan path: a
/// series without books has no directory of its own, and deriving one from the
/// library root plus the series name would let a crafted name escape the root.
///
/// Even when `delete_files` is `true`, nothing is planned when the series has
/// no book: there is nothing to delete, and the derived directory would be a
/// guess.
pub(crate) async fn delete_series_core(
    conn: &mut sqlx::PgConnection,
    library_root: &stripstream_core::paths::LibraryRoot,
    library_id: Uuid,
    series_id: Uuid,
    delete_files: bool,
) -> Result<SeriesFileCleanup, ApiError> {
    // Verify the series exists (and lock it for the rest of the transaction)
    let series_row =
        sqlx::query("SELECT name FROM series WHERE id = $1 AND library_id = $2 FOR UPDATE")
            .bind(series_id)
            .bind(library_id)
            .fetch_optional(&mut *conn)
            .await?
            .ok_or_else(|| ApiError::not_found("series not found"))?;
    let series_name: String = series_row.get("name");

    // Find all books in this series
    let book_rows = sqlx::query(
        "SELECT b.id, b.thumbnail_path, bf.abs_path \
         FROM books b \
         LEFT JOIN book_files bf ON bf.book_id = b.id \
         WHERE b.series_id = $1",
    )
    .bind(series_id)
    .fetch_all(&mut *conn)
    .await?;

    let mut cleanup = SeriesFileCleanup {
        series_name: series_name.clone(),
        series_id,
        ..Default::default()
    };

    // The orphan path has no books, hence no series directory: never derive one
    // from the library root plus the (torrent/provider supplied) series name.
    if delete_files && !book_rows.is_empty() {
        for row in &book_rows {
            let abs_path: Option<String> = row.get("abs_path");
            let thumbnail_path: Option<String> = row.get("thumbnail_path");

            if let Some(ref path) = abs_path {
                match library_root.resolve(path) {
                    Ok(resolved) => {
                        let physical = resolved.to_local().to_string();
                        // Collect the series directory from a real book path. Never
                        // guess it from the series name: `..` or `/` could escape.
                        if cleanup.series_dir.is_none() {
                            if let Some(parent) = std::path::Path::new(&physical).parent() {
                                cleanup.series_dir = Some(parent.to_string_lossy().into_owned());
                            }
                        }
                        cleanup.files.push(physical);
                    }
                    Err(err) => {
                        cleanup.invalid_paths = true;
                        tracing::warn!(
                            "[SERIES] Skipping file with invalid library path {}: {}",
                            path,
                            err
                        );
                    }
                }
            }

            if let Some(path) = thumbnail_path {
                cleanup.thumbnails.push(path);
            }
        }
    }

    // Archive series + books + reading progress before deletion so data can be restored
    // if the files are re-added to disk later.
    archive_series_row(&mut *conn, series_id).await?;

    sqlx::query(
        r#"
        INSERT INTO archived_books (id, library_id, series_id, series_name, kind, format, title,
                                    author, authors, volume, volume_type, language, page_count,
                                    thumbnail_path, locked_fields, summary, isbn, publish_date,
                                    created_at, updated_at)
        SELECT b.id, b.library_id, b.series_id, s.name, b.kind, b.format, b.title,
               b.author, b.authors, b.volume, b.volume_type, b.language, b.page_count,
               b.thumbnail_path, b.locked_fields, b.summary, b.isbn, b.publish_date,
               b.created_at, b.updated_at
        FROM books b
        LEFT JOIN series s ON s.id = b.series_id
        WHERE b.series_id = $1
        ON CONFLICT (id) DO UPDATE SET
            title = EXCLUDED.title, volume = EXCLUDED.volume, volume_type = EXCLUDED.volume_type,
            page_count = EXCLUDED.page_count, thumbnail_path = EXCLUDED.thumbnail_path,
            updated_at = EXCLUDED.updated_at, archived_at = NOW()
        "#,
    )
    .bind(series_id)
    .execute(&mut *conn)
    .await?;

    sqlx::query(
        r#"
        INSERT INTO archived_book_files (id, archived_book_id, format, abs_path, size_bytes, mtime, fingerprint, created_at)
        SELECT bf.id, bf.book_id, bf.format, bf.abs_path, bf.size_bytes, bf.mtime, bf.fingerprint, bf.created_at
        FROM book_files bf
        JOIN books b ON b.id = bf.book_id
        WHERE b.series_id = $1
        ON CONFLICT (id) DO UPDATE SET
            abs_path = EXCLUDED.abs_path, size_bytes = EXCLUDED.size_bytes,
            mtime = EXCLUDED.mtime, fingerprint = EXCLUDED.fingerprint
        "#,
    )
    .bind(series_id)
    .execute(&mut *conn)
    .await?;

    sqlx::query(
        r#"
        INSERT INTO archived_book_reading_progress (archived_book_id, user_id, status, current_page, last_read_at, updated_at)
        SELECT brp.book_id, brp.user_id, brp.status, brp.current_page, brp.last_read_at, brp.updated_at
        FROM book_reading_progress brp
        JOIN books b ON b.id = brp.book_id
        WHERE b.series_id = $1
        ON CONFLICT (archived_book_id, user_id) DO UPDATE SET
            status = EXCLUDED.status, current_page = EXCLUDED.current_page,
            last_read_at = EXCLUDED.last_read_at, updated_at = EXCLUDED.updated_at
        "#,
    )
    .bind(series_id)
    .execute(&mut *conn)
    .await?;

    // Delete all books from DB (cascades to book_files, reading_progress, etc.)
    let book_ids: Vec<Uuid> = book_rows.iter().map(|r| r.get("id")).collect();
    if !book_ids.is_empty() {
        sqlx::query("DELETE FROM books WHERE id = ANY($1)")
            .bind(&book_ids)
            .execute(&mut *conn)
            .await?;
    }

    // Delete the series row (cascades to external_metadata_links, anilist_series_links, available_downloads via FK)
    sqlx::query("DELETE FROM series WHERE id = $1")
        .bind(series_id)
        .execute(&mut *conn)
        .await?;

    tracing::info!(
        "[SERIES] Deleted series '{}' ({}) ({} books) from library {}",
        series_name,
        series_id,
        book_ids.len(),
        library_id
    );

    Ok(cleanup)
}

/// Delete a series by its UUID (resolves library_id internally)
#[utoipa::path(
    delete,
    path = "/series/{series_id}",
    tag = "series",
    params(
        ("series_id" = String, Path, description = "Series UUID"),
    ),
    responses(
        (status = 200, description = "Series deleted"),
        (status = 404, description = "Series not found"),
        (status = 401, description = "Unauthorized"),
    ),
    security(("Bearer" = []))
)]
#[allow(deprecated)]
pub async fn delete_series_by_id(
    state: State<AppState>,
    user: Option<Extension<AuthUser>>,
    Path(series_id): Path<Uuid>,
) -> Result<Json<crate::responses::DeletedResponse>, ApiError> {
    let library_id = resolve_library_id(&state.pool, series_id).await?;
    delete_series(state, user, Path((library_id, series_id))).await
}
