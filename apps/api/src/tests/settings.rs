//! Integration tests for the `settings` module.
//!
//! Handlers are called directly with the shared `test_state` helper, backed by
//! an ephemeral Postgres provisioned by `#[sqlx::test]`. Filesystem-backed handlers
//! (`clear_cache`, `get_cache_stats`, `get_thumbnail_stats`) run against real
//! `tempfile` directories.
//!
//! No production fix is included: every assertion locks current behaviour.

use std::sync::Arc;
use std::time::Instant;

use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use serde_json::{json, Value};
use sqlx::PgPool;
use tempfile::TempDir;
use uuid::Uuid;

use super::*;
use crate::state::test_state;
use crate::state::DiskCacheStatsSnapshot;

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------
fn expect_err<T>(result: Result<T, ApiError>) -> ApiError {
    match result {
        Ok(_) => panic!("expected an error result"),
        Err(err) => err,
    }
}

/// Validation uses the container-shaped root unless a test needs another one.
fn test_library_root() -> stripstream_core::paths::LibraryRoot {
    stripstream_core::paths::LibraryRoot::new(stripstream_core::paths::LIBRARIES_DB_ROOT)
}

/// Local wrappers keep the many validation tests focused on their input.
/// Same dispatch as `super::validate_setting`, with a fixed thumbnail directory.
fn validate_setting(key: &str, value: &Value) -> Result<(), ApiError> {
    match key {
        "limits" => super::validate_limits(value),
        "thumbnail" => super::validate_thumbnail(value, &test_library_root()),
        "cache" => super::validate_cache(
            value,
            &test_library_root(),
            std::path::Path::new("/srv/thumbs"),
        ),
        _ => Ok(()),
    }
}

/// Makes every read of the `thumbnail` row fail (a NULL `value` cannot be
/// decoded), to prove which handlers depend on it.
async fn break_thumbnail_setting(pool: &PgPool) {
    sqlx::query("ALTER TABLE app_settings ALTER COLUMN value DROP NOT NULL")
        .execute(pool)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO app_settings (key, value) VALUES ('thumbnail', NULL) \
         ON CONFLICT (key) DO UPDATE SET value = NULL",
    )
    .execute(pool)
    .await
    .unwrap();
    assert!(ThumbnailSettings::load(pool).await.is_err());
}

fn is_safe_cache_directory(path: &str) -> bool {
    super::is_safe_cache_directory(
        path,
        &test_library_root(),
        std::path::Path::new("/srv/thumbs"),
    )
}

fn key_path(key: &str) -> AxumPath<String> {
    AxumPath(key.to_string())
}

fn id_path(id: Uuid) -> AxumPath<Uuid> {
    AxumPath(id)
}

fn setting_body(value: Value) -> Json<UpdateSettingRequest> {
    Json(UpdateSettingRequest { value })
}

fn write_file(dir: &std::path::Path, name: &str, bytes: usize) {
    std::fs::write(dir.join(name), vec![0u8; bytes]).unwrap();
}

async fn get_setting_row(pool: &PgPool, key: &str) -> Value {
    sqlx::query_scalar("SELECT value FROM app_settings WHERE key = $1")
        .bind(key)
        .fetch_one(pool)
        .await
        .unwrap()
}

async fn count_status_mappings(pool: &PgPool, provider_status: &str) -> i64 {
    sqlx::query_scalar("SELECT COUNT(*) FROM status_mappings WHERE provider_status = $1")
        .bind(provider_status)
        .fetch_one(pool)
        .await
        .unwrap()
}

// ---------------------------------------------------------------------------
// get_settings / get_setting
// ---------------------------------------------------------------------------

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_settings_returns_seeded_keys_as_object(pool: PgPool) {
    let state = test_state(pool);

    let Json(value) = get_settings(State(state)).await.unwrap();

    let obj = value.as_object().unwrap();
    assert!(obj.contains_key("limits"));
    assert!(obj.contains_key("cache"));
    assert!(obj.contains_key("image_processing"));
    assert!(obj["limits"].is_object());
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_settings_includes_newly_written_key(pool: PgPool) {
    let state = test_state(pool.clone());

    let _ = update_setting(
        State(state.clone()),
        key_path("custom_flag"),
        setting_body(json!({ "on": true })),
    )
    .await
    .unwrap();

    let Json(value) = get_settings(State(state)).await.unwrap();
    assert_eq!(value["custom_flag"], json!({ "on": true }));
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_setting_returns_not_found_for_unknown_key(pool: PgPool) {
    let state = test_state(pool);

    let err = expect_err(get_setting(State(state), key_path("does-not-exist")).await);

    assert_eq!(err.status, StatusCode::NOT_FOUND);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_setting_returns_stored_value(pool: PgPool) {
    let state = test_state(pool.clone());

    let _ = update_setting(
        State(state.clone()),
        key_path("custom_list"),
        setting_body(json!([1, 2, 3])),
    )
    .await
    .unwrap();

    let Json(value) = get_setting(State(state), key_path("custom_list"))
        .await
        .unwrap();

    assert_eq!(value, json!([1, 2, 3]));
}

// ---------------------------------------------------------------------------
// update_setting
// ---------------------------------------------------------------------------

#[sqlx::test(migrations = "../../infra/migrations")]
async fn update_setting_inserts_and_persists_new_key(pool: PgPool) {
    let state = test_state(pool.clone());

    let Json(returned) = update_setting(
        State(state),
        key_path("custom_new"),
        setting_body(json!({ "a": 1 })),
    )
    .await
    .unwrap();

    assert_eq!(returned, json!({ "a": 1 }));
    assert_eq!(
        get_setting_row(&pool, "custom_new").await,
        json!({ "a": 1 })
    );

    let count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM app_settings WHERE key = 'custom_new'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(count, 1);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn update_setting_overwrites_and_bumps_updated_at(pool: PgPool) {
    let state = test_state(pool.clone());
    sqlx::query(
        "INSERT INTO app_settings (key, value, updated_at) \
         VALUES ('custom_ts', '{\"v\": 1}'::jsonb, '2000-01-01T00:00:00Z')",
    )
    .execute(&pool)
    .await
    .unwrap();

    let _ = update_setting(
        State(state),
        key_path("custom_ts"),
        setting_body(json!({ "v": 2 })),
    )
    .await
    .unwrap();

    assert_eq!(get_setting_row(&pool, "custom_ts").await, json!({ "v": 2 }));
    let updated_at: DateTime<Utc> =
        sqlx::query_scalar("SELECT updated_at FROM app_settings WHERE key = 'custom_ts'")
            .fetch_one(&pool)
            .await
            .unwrap();
    let old: DateTime<Utc> = "2000-01-01T00:00:00Z".parse().unwrap();
    assert!(updated_at > old);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn update_setting_limits_refreshes_runtime_settings(pool: PgPool) {
    let state = test_state(pool.clone());

    let _ = update_setting(
        State(state.clone()),
        key_path("limits"),
        setting_body(json!({ "rate_limit_per_second": 7, "timeout_seconds": 42 })),
    )
    .await
    .unwrap();

    let settings = state.settings.read().await;
    assert_eq!(settings.rate_limit_per_second, 7);
    assert_eq!(settings.timeout_seconds, 42);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn update_setting_limits_resizes_the_render_limit(pool: PgPool) {
    let state = test_state(pool.clone());
    assert_eq!(state.page_render_limit.limit(), 1);

    let _ = update_setting(
        State(state.clone()),
        key_path("limits"),
        setting_body(json!({ "concurrent_renders": 3 })),
    )
    .await
    .unwrap();

    // `concurrent_renders` used to be read once at startup only.
    assert_eq!(state.page_render_limit.limit(), 3);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn rejected_limits_are_neither_stored_nor_applied(pool: PgPool) {
    let state = test_state(pool.clone());

    let err = expect_err(
        update_setting(
            State(state.clone()),
            key_path("limits"),
            setting_body(json!({ "concurrent_renders": 0, "timeout_seconds": 42 })),
        )
        .await,
    );

    assert_eq!(err.status, StatusCode::BAD_REQUEST);
    assert_eq!(
        err.message,
        "limits.concurrent_renders must be greater than 0"
    );
    assert_eq!(state.page_render_limit.limit(), 1);
    assert_ne!(state.settings.read().await.timeout_seconds, 42);
}

/// `apply_limits` needs no database: a lazy pool is never connected.
#[tokio::test]
async fn apply_limits_reaches_every_runtime_consumer() {
    let pool = sqlx::postgres::PgPoolOptions::new()
        .connect_lazy("postgres://unused@localhost/unused")
        .unwrap();
    let state = test_state(pool);
    let limits = crate::settings::limits::Limits::parse(&json!({
        "concurrent_renders": 4,
        "rate_limit_per_second": 9,
        "timeout_seconds": 30,
        "concurrent_telegram_downloads": 5,
        "concurrent_ddl_provider_downloads": 3,
        "download_max_attempts": 7,
    }))
    .unwrap();

    apply_limits(&state, &limits).await;

    assert_eq!(state.page_render_limit.limit(), 4);
    {
        let settings = state.settings.read().await;
        assert_eq!(settings.rate_limit_per_second, 9);
        assert_eq!(settings.timeout_seconds, 30);
    }
    assert_eq!(state.telegram_downloads.limit(), 5);
    assert_eq!(state.ddl_provider_downloads.limit(), 3);
    let downloads = *state.download_settings.read().await;
    assert_eq!(downloads.max_attempts, 7);
    assert_eq!(downloads.telegram_concurrency, 5);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn update_setting_limits_applies_download_settings_without_restart(pool: PgPool) {
    let state = test_state(pool.clone());

    let _ = update_setting(
        State(state.clone()),
        key_path("limits"),
        setting_body(json!({
            "concurrent_telegram_downloads": 5,
            "concurrent_ddl_provider_downloads": 3,
        })),
    )
    .await
    .unwrap();

    // The running semaphores must pick the new values up immediately: saving
    // the Backoffice form used to require an API restart.
    assert_eq!(state.telegram_downloads.limit(), 5);
    assert_eq!(state.ddl_provider_downloads.limit(), 3);

    let settings = *state.download_settings.read().await;
    assert_eq!(settings.telegram_concurrency, 5);
    assert_eq!(settings.ddl_concurrency, 3);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn update_setting_image_processing_clamps_quality(pool: PgPool) {
    let state = test_state(pool.clone());

    let _ = update_setting(
        State(state.clone()),
        key_path("image_processing"),
        setting_body(json!({
            "format": "png",
            "quality": 150,
            "filter": "nearest",
            "max_width": 800
        })),
    )
    .await
    .unwrap();

    {
        let settings = state.settings.read().await;
        assert_eq!(settings.image_format, "png");
        assert_eq!(settings.image_quality, 100);
        assert_eq!(settings.image_filter, "nearest");
        assert_eq!(settings.image_max_width, 800);
    }

    let _ = update_setting(
        State(state.clone()),
        key_path("image_processing"),
        setting_body(json!({ "quality": 0 })),
    )
    .await
    .unwrap();

    assert_eq!(state.settings.read().await.image_quality, 1);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn update_setting_cache_updates_page_cache_and_resets_disk_snapshot(pool: PgPool) {
    let state = test_state(pool.clone());
    let dir = TempDir::new().unwrap();
    *state.disk_cache_stats.lock().await = Some(DiskCacheStatsSnapshot {
        directory: "/old".to_string(),
        total_size_bytes: 10,
        file_count: 1,
        collected_at: Instant::now(),
    });

    let _ = update_setting(
        State(state.clone()),
        key_path("cache"),
        setting_body(json!({
            "directory": dir.path().to_string_lossy(),
            "memory_max_size_mb": 4
        })),
    )
    .await
    .unwrap();

    assert_eq!(
        state.settings.read().await.cache_directory,
        dir.path().to_string_lossy().to_string()
    );
    assert_eq!(state.settings.read().await.page_cache_max_size_mb, 4);
    assert_eq!(
        state.page_cache.lock().await.max_size_bytes(),
        4 * 1024 * 1024
    );
    assert!(state.disk_cache_stats.lock().await.is_none());
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn update_setting_unrelated_key_leaves_runtime_settings_untouched(pool: PgPool) {
    let state = test_state(pool.clone());
    let before = {
        let s = state.settings.read().await;
        (
            s.rate_limit_per_second,
            s.image_format.clone(),
            s.cache_directory.clone(),
            s.page_cache_max_size_mb,
        )
    };

    let _ = update_setting(
        State(state.clone()),
        key_path("custom_noop"),
        setting_body(json!({ "x": 1 })),
    )
    .await
    .unwrap();

    let after = {
        let s = state.settings.read().await;
        (
            s.rate_limit_per_second,
            s.image_format.clone(),
            s.cache_directory.clone(),
            s.page_cache_max_size_mb,
        )
    };
    assert_eq!(before, after);
    assert_eq!(
        get_setting_row(&pool, "custom_noop").await,
        json!({ "x": 1 })
    );
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn update_setting_does_not_depend_on_thumbnail_settings_except_for_cache(pool: PgPool) {
    let state = test_state(pool.clone());
    break_thumbnail_setting(&pool).await;

    for (key, value) in [
        ("limits", json!({ "concurrent_renders": 3 })),
        ("image_processing", json!({ "quality": 70 })),
        ("custom_noop", json!({ "x": 1 })),
    ] {
        let saved = update_setting(State(state.clone()), key_path(key), setting_body(value)).await;
        assert!(saved.is_ok(), "{key} must save without the thumbnail row");
    }
    assert_eq!(state.page_render_limit.limit(), 3);

    // `cache` alone needs the thumbnail directory, and fails closed.
    let dir = TempDir::new().unwrap();
    let err = expect_err(
        update_setting(
            State(state),
            key_path("cache"),
            setting_body(json!({ "directory": dir.path().to_string_lossy() })),
        )
        .await,
    );
    assert_eq!(err.status, StatusCode::INTERNAL_SERVER_ERROR);
}

// ---------------------------------------------------------------------------
// clear_cache
// ---------------------------------------------------------------------------

#[sqlx::test(migrations = "../../infra/migrations")]
async fn clear_cache_survives_an_unreadable_thumbnail_setting(pool: PgPool) {
    let state = test_state(pool.clone());
    break_thumbnail_setting(&pool).await;
    let dir = TempDir::new().unwrap();
    write_file(dir.path(), "a.bin", 16);
    state.settings.write().await.cache_directory = dir.path().to_string_lossy().to_string();

    let Json(resp) = clear_cache(State(state)).await.unwrap();

    assert!(resp.success);
    assert!(!dir.path().exists());
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn clear_cache_missing_directory_reports_nothing_to_clear(pool: PgPool) {
    let state = test_state(pool);
    let missing = std::env::temp_dir().join(format!("stl-missing-{}", Uuid::new_v4()));
    state.settings.write().await.cache_directory = missing.to_string_lossy().to_string();
    state
        .page_cache
        .lock()
        .await
        .put("k".into(), Arc::from(vec![7u8; 32]));

    let Json(resp) = clear_cache(State(state.clone())).await.unwrap();

    assert!(resp.success);
    assert_eq!(
        resp.message,
        format!(
            "Cache directory '{}' does not exist, nothing to clear",
            missing.to_string_lossy()
        )
    );
    assert_eq!(state.page_cache.lock().await.len(), 0);
    assert!(state.disk_cache_stats.lock().await.is_none());
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn clear_cache_removes_directory_and_empties_memory_cache(pool: PgPool) {
    let state = test_state(pool);
    let dir = TempDir::new().unwrap();
    write_file(dir.path(), "a.bin", 128);
    state.settings.write().await.cache_directory = dir.path().to_string_lossy().to_string();
    state
        .page_cache
        .lock()
        .await
        .put("k".into(), Arc::from(vec![7u8; 32]));

    let Json(resp) = clear_cache(State(state.clone())).await.unwrap();

    assert!(resp.success);
    assert!(resp.message.contains("cleared successfully"));
    assert!(!dir.path().exists());
    assert_eq!(state.page_cache.lock().await.len(), 0);
    assert!(state.disk_cache_stats.lock().await.is_none());
}

// ---------------------------------------------------------------------------
// get_cache_stats
// ---------------------------------------------------------------------------

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_cache_stats_reports_disk_and_memory_usage(pool: PgPool) {
    let state = test_state(pool);
    let dir = TempDir::new().unwrap();
    write_file(dir.path(), "a.bin", 1024 * 1024);
    state.settings.write().await.cache_directory = dir.path().to_string_lossy().to_string();
    state
        .page_cache
        .lock()
        .await
        .put("k".into(), Arc::from(vec![9u8; 512]));

    let Json(stats) = get_cache_stats(State(state.clone())).await.unwrap();

    assert_eq!(stats.file_count, 1);
    assert!((stats.total_size_mb - 1.0).abs() < 1e-9);
    assert_eq!(stats.directory, dir.path().to_string_lossy().to_string());
    assert_eq!(stats.memory_page_count, 1);
    assert!((stats.memory_size_mb - 512.0 / 1024.0 / 1024.0).abs() < 1e-9);
    assert_eq!(stats.memory_max_size_mb, 1.0);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_cache_stats_reuses_cached_snapshot_within_ttl(pool: PgPool) {
    let state = test_state(pool);
    let dir = TempDir::new().unwrap();
    write_file(dir.path(), "a.bin", 10);
    state.settings.write().await.cache_directory = dir.path().to_string_lossy().to_string();

    let Json(first) = get_cache_stats(State(state.clone())).await.unwrap();
    assert_eq!(first.file_count, 1);

    write_file(dir.path(), "b.bin", 20);
    let Json(second) = get_cache_stats(State(state)).await.unwrap();
    assert_eq!(second.file_count, 1);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_cache_stats_missing_directory_returns_zero(pool: PgPool) {
    let state = test_state(pool);
    let missing = std::env::temp_dir().join(format!("stl-missing-{}", Uuid::new_v4()));
    state.settings.write().await.cache_directory = missing.to_string_lossy().to_string();

    let Json(stats) = get_cache_stats(State(state.clone())).await.unwrap();

    assert_eq!(stats.file_count, 0);
    assert_eq!(stats.total_size_mb, 0.0);
    assert_eq!(stats.directory, missing.to_string_lossy().to_string());
    assert!(state.disk_cache_stats.lock().await.is_some());
}

// ---------------------------------------------------------------------------
// get_thumbnail_stats
// ---------------------------------------------------------------------------

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_thumbnail_stats_uses_configured_directory(pool: PgPool) {
    let state = test_state(pool);
    let dir = TempDir::new().unwrap();
    write_file(dir.path(), "a.webp", 1024 * 1024);
    write_file(dir.path(), "b.webp", 1024 * 1024);
    let _ = update_setting(
        State(state.clone()),
        key_path("thumbnail"),
        setting_body(json!({ "directory": dir.path().to_string_lossy() })),
    )
    .await
    .unwrap();

    let Json(stats) = get_thumbnail_stats(State(state)).await.unwrap();

    assert_eq!(stats.file_count, 2);
    assert!((stats.total_size_mb - 2.0).abs() < 1e-9);
    assert_eq!(stats.directory, dir.path().to_string_lossy().to_string());
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_thumbnail_stats_missing_directory_returns_zero(pool: PgPool) {
    let state = test_state(pool);
    let missing = std::env::temp_dir().join(format!("stl-thumbs-{}", Uuid::new_v4()));
    let _ = update_setting(
        State(state.clone()),
        key_path("thumbnail"),
        setting_body(json!({ "directory": missing.to_string_lossy() })),
    )
    .await
    .unwrap();

    let Json(stats) = get_thumbnail_stats(State(state)).await.unwrap();

    assert_eq!(stats.file_count, 0);
    assert_eq!(stats.total_size_mb, 0.0);
    assert_eq!(stats.directory, missing.to_string_lossy().to_string());
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_thumbnail_stats_falls_back_when_setting_has_no_directory(pool: PgPool) {
    let state = test_state(pool);
    let _ = update_setting(
        State(state.clone()),
        key_path("thumbnail"),
        setting_body(json!({ "unrelated": true })),
    )
    .await
    .unwrap();

    let Json(stats) = get_thumbnail_stats(State(state)).await.unwrap();

    assert_eq!(stats.directory, "/data/thumbnails");
}

// ---------------------------------------------------------------------------
// status mappings
// ---------------------------------------------------------------------------

#[sqlx::test(migrations = "../../infra/migrations")]
async fn list_status_mappings_returns_seed_and_sorts_nulls_last(pool: PgPool) {
    let state = test_state(pool.clone());
    let finished: Uuid =
        sqlx::query_scalar("SELECT id FROM status_mappings WHERE provider_status = 'finished'")
            .fetch_one(&pool)
            .await
            .unwrap();
    let _ = delete_status_mapping(State(state.clone()), id_path(finished))
        .await
        .unwrap();

    let Json(rows) = list_status_mappings(State(state)).await.unwrap();

    assert!(rows.len() >= 11);
    let releasing = rows
        .iter()
        .find(|r| r.provider_status == "releasing")
        .unwrap();
    assert_eq!(releasing.mapped_status.as_deref(), Some("ongoing"));
    let last = rows.last().unwrap();
    assert_eq!(last.provider_status, "finished");
    assert!(last.mapped_status.is_none());
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn upsert_status_mapping_lowercases_and_is_idempotent(pool: PgPool) {
    let state = test_state(pool.clone());

    let Json(first) = upsert_status_mapping(
        State(state.clone()),
        Json(UpsertStatusMappingRequest {
            provider_status: "NewStatus".to_string(),
            mapped_status: "mapped-a".to_string(),
        }),
    )
    .await
    .unwrap();
    assert_eq!(first.provider_status, "newstatus");
    assert_eq!(first.mapped_status.as_deref(), Some("mapped-a"));
    assert_eq!(count_status_mappings(&pool, "newstatus").await, 1);

    let Json(second) = upsert_status_mapping(
        State(state),
        Json(UpsertStatusMappingRequest {
            provider_status: "NEWSTATUS".to_string(),
            mapped_status: "mapped-b".to_string(),
        }),
    )
    .await
    .unwrap();
    assert_eq!(second.id, first.id);
    assert_eq!(second.provider_status, "newstatus");
    assert_eq!(second.mapped_status.as_deref(), Some("mapped-b"));
    assert_eq!(count_status_mappings(&pool, "newstatus").await, 1);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn delete_status_mapping_unmaps_and_keeps_row(pool: PgPool) {
    let state = test_state(pool.clone());
    let id: Uuid =
        sqlx::query_scalar("SELECT id FROM status_mappings WHERE provider_status = 'cancelled'")
            .fetch_one(&pool)
            .await
            .unwrap();

    let Json(first) = delete_status_mapping(State(state.clone()), id_path(id))
        .await
        .unwrap();
    assert_eq!(first.provider_status, "cancelled");
    assert!(first.mapped_status.is_none());
    assert_eq!(count_status_mappings(&pool, "cancelled").await, 1);

    // LOCKED: deleting twice still returns 200 because the row is only unmapped.
    let Json(second) = delete_status_mapping(State(state), id_path(id))
        .await
        .unwrap();
    assert!(second.mapped_status.is_none());
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn delete_status_mapping_unknown_id_is_not_found(pool: PgPool) {
    let state = test_state(pool);

    let err = expect_err(delete_status_mapping(State(state), id_path(Uuid::new_v4())).await);

    assert_eq!(err.status, StatusCode::NOT_FOUND);
    assert_eq!(err.message, "status mapping not found");
}

// ---------------------------------------------------------------------------
// Setting validation
// ---------------------------------------------------------------------------

#[test]
fn validate_limits_rejects_zero_renders() {
    let err = expect_err(validate_setting(
        "limits",
        &json!({ "concurrent_renders": 0 }),
    ));
    assert_eq!(err.status, StatusCode::BAD_REQUEST);
}

#[test]
fn validate_limits_rejects_zero_rate_limit_and_timeout() {
    assert!(validate_setting("limits", &json!({ "rate_limit_per_second": 0 })).is_err());
    assert!(validate_setting("limits", &json!({ "timeout_seconds": 0 })).is_err());
    assert!(validate_setting("limits", &json!({ "concurrent_telegram_downloads": 0 })).is_err());
}

#[test]
fn validate_limits_accepts_positive_values() {
    assert!(validate_setting(
        "limits",
        &json!({ "concurrent_renders": 2, "rate_limit_per_second": 7, "timeout_seconds": 42 })
    )
    .is_ok());
}

#[test]
fn validate_limits_bounds_telegram_download_connections() {
    assert!(validate_setting("limits", &json!({ "telegram_download_connections": 0 })).is_err());

    let err = expect_err(validate_setting(
        "limits",
        &json!({ "telegram_download_connections": 9 }),
    ));
    assert_eq!(err.status, StatusCode::BAD_REQUEST);

    for value in [1, 4, 8] {
        assert!(
            validate_setting("limits", &json!({ "telegram_download_connections": value })).is_ok(),
            "expected {value} to be accepted"
        );
    }
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn download_settings_default_then_fallback_and_validate(pool: PgPool) {
    use crate::downloads::settings::DownloadSettings;
    use crate::settings::limits::{
        CONCURRENT_DDL_PROVIDER_DOWNLOADS, TELEGRAM_DOWNLOAD_CONNECTIONS,
    };

    let default_connections = TELEGRAM_DOWNLOAD_CONNECTIONS.default as usize;
    assert_eq!(
        DownloadSettings::load(&pool).await.telegram_connections,
        default_connections
    );

    // A stored value out of range (legacy row, manual edit) is clamped to the
    // nearest bound on read; only the write side rejects it.
    let max_connections = TELEGRAM_DOWNLOAD_CONNECTIONS.max as usize;
    let cases = [(6u64, 6usize), (0, 1), (99, max_connections)];
    for (stored, expected) in cases {
        sqlx::query("UPDATE app_settings SET value = $1 WHERE key = 'limits'")
            .bind(json!({ "telegram_download_connections": stored }))
            .execute(&pool)
            .await
            .unwrap();
        assert_eq!(
            DownloadSettings::load(&pool).await.telegram_connections,
            expected,
            "stored value {stored}"
        );
    }

    // The newly exposed keys are validated on write.
    for field in [
        "concurrent_ddl_provider_downloads",
        "concurrent_alldebrid_downloads",
        "ddl_download_connections",
        "download_max_attempts",
        "download_timeout_minutes",
        "alldebrid_stall_timeout_minutes",
    ] {
        assert!(
            validate_setting("limits", &json!({ field: 1 })).is_ok(),
            "{field} = 1 must be accepted"
        );
        assert!(
            validate_setting("limits", &json!({ field: 0 })).is_err(),
            "{field} = 0 must be rejected"
        );
    }
    // The stall timeout has a floor of 10 s, enforced on write as on read
    // (the Backoffice form already clamps to it).
    assert!(validate_setting("limits", &json!({ "download_stall_timeout_seconds": 9 })).is_err());
    assert!(validate_setting("limits", &json!({ "download_stall_timeout_seconds": 10 })).is_ok());
    assert_eq!(
        expect_err(validate_setting(
            "limits",
            &json!({ "concurrent_ddl_provider_downloads": CONCURRENT_DDL_PROVIDER_DOWNLOADS.max + 1 }),
        ))
        .status,
        StatusCode::BAD_REQUEST
    );
}

#[test]
fn validate_setting_leaves_unknown_keys_untouched() {
    assert!(validate_setting("custom_noop", &json!({ "x": 1 })).is_ok());
}

#[test]
fn validate_cache_rejects_system_and_root_directories() {
    for dir in ["/", "/etc", "/usr/bin", "relative/cache"] {
        let err = expect_err(validate_setting("cache", &json!({ "directory": dir })));
        assert_eq!(
            err.status,
            StatusCode::BAD_REQUEST,
            "expected {dir} to be rejected"
        );
    }
}

#[test]
fn validate_cache_accepts_a_temp_directory() {
    let dir = TempDir::new().unwrap();
    let dir = dir.path().to_string_lossy().to_string();

    assert!(validate_setting("cache", &json!({ "directory": dir })).is_ok());
}

#[test]
fn validate_cache_rejects_zero_memory_size() {
    assert!(validate_setting("cache", &json!({ "memory_max_size_mb": 0 })).is_err());
}

#[test]
fn is_safe_cache_directory_rejects_protected_roots() {
    assert!(!is_safe_cache_directory("/"));
    assert!(!is_safe_cache_directory("/etc"));
    assert!(!is_safe_cache_directory(""));
}

#[test]
fn is_safe_cache_directory_protects_the_thumbnail_store() {
    // The configured thumbnail directory (here `/srv/thumbs`) and the default one.
    assert!(!is_safe_cache_directory("/srv/thumbs"));
    assert!(!is_safe_cache_directory("/srv/thumbs/cache"));
    assert!(!is_safe_cache_directory("/data/thumbnails"));
    assert!(is_safe_cache_directory("/srv/cache"));
}

// ---------------------------------------------------------------------------
// thumbnail directory validation (CodeQL `rust/path-injection`)
// ---------------------------------------------------------------------------

#[test]
fn validate_thumbnail_rejects_relative_parent_and_system_directories() {
    for dir in [
        "thumbs",
        "",
        "/",
        "/etc",
        "/usr/bin",
        "/data/../etc",
        "/libraries/thumbs",
    ] {
        let err = expect_err(validate_setting("thumbnail", &json!({ "directory": dir })));
        assert_eq!(
            err.status,
            StatusCode::BAD_REQUEST,
            "expected {dir} to be rejected"
        );
    }
}

#[test]
fn validate_thumbnail_rejects_a_non_string_directory() {
    let err = expect_err(validate_setting("thumbnail", &json!({ "directory": 42 })));
    assert_eq!(err.status, StatusCode::BAD_REQUEST);
}

#[test]
fn validate_thumbnail_accepts_the_default_and_a_temp_directory() {
    assert!(validate_setting("thumbnail", &json!({ "directory": "/data/thumbnails" })).is_ok());

    let dir = TempDir::new().unwrap();
    let dir = dir.path().to_string_lossy().to_string();
    assert!(validate_setting("thumbnail", &json!({ "directory": dir })).is_ok());
}

#[test]
fn validate_thumbnail_accepts_a_value_without_a_directory() {
    assert!(validate_setting("thumbnail", &json!({ "width": 200 })).is_ok());
}

#[cfg(unix)]
#[test]
fn validate_thumbnail_rejects_a_symlinked_directory() {
    let root = TempDir::new().unwrap();
    let real = root.path().join("real");
    let link = root.path().join("thumbs");
    std::fs::create_dir(&real).unwrap();
    std::os::unix::fs::symlink(&real, &link).unwrap();

    let err = expect_err(validate_setting(
        "thumbnail",
        &json!({ "directory": link.to_string_lossy() }),
    ));

    assert_eq!(err.status, StatusCode::BAD_REQUEST);
}

#[test]
fn validate_thumbnail_rejects_a_regular_file() {
    let root = TempDir::new().unwrap();
    let file = root.path().join("thumbs");
    std::fs::write(&file, b"x").unwrap();

    let err = expect_err(validate_setting(
        "thumbnail",
        &json!({ "directory": file.to_string_lossy() }),
    ));

    assert_eq!(err.status, StatusCode::BAD_REQUEST);
}

// ---------------------------------------------------------------------------
// compute_dir_stats
// ---------------------------------------------------------------------------

#[test]
fn compute_dir_stats_counts_regular_files_recursively() {
    let dir = TempDir::new().unwrap();
    write_file(dir.path(), "a.bin", 100);
    let nested = dir.path().join("nested");
    std::fs::create_dir(&nested).unwrap();
    std::fs::write(nested.join("b.bin"), vec![0u8; 200]).unwrap();

    let (size, count) = compute_dir_stats(dir.path());

    assert_eq!(count, 2);
    assert_eq!(size, 300);
}

#[cfg(unix)]
#[test]
fn compute_dir_stats_skips_symlinked_files() {
    let dir = TempDir::new().unwrap();
    write_file(dir.path(), "real.bin", 64);
    std::os::unix::fs::symlink(dir.path().join("real.bin"), dir.path().join("link.bin")).unwrap();

    let (size, count) = compute_dir_stats(dir.path());

    assert_eq!(count, 1);
    assert_eq!(size, 64);
}

#[cfg(unix)]
#[test]
fn compute_dir_stats_skips_symlinked_directories() {
    let dir = TempDir::new().unwrap();
    let real = dir.path().join("real");
    std::fs::create_dir(&real).unwrap();
    std::fs::write(real.join("a.bin"), vec![0u8; 128]).unwrap();
    std::os::unix::fs::symlink(&real, dir.path().join("real-link")).unwrap();

    let (size, count) = compute_dir_stats(dir.path());

    assert_eq!(count, 1);
    assert_eq!(size, 128);
}

#[cfg(unix)]
#[test]
fn compute_dir_stats_terminates_on_self_referencing_symlink() {
    let dir = TempDir::new().unwrap();
    let looped = dir.path().join("looped");
    std::fs::create_dir(&looped).unwrap();
    std::fs::write(looped.join("a.bin"), vec![0u8; 32]).unwrap();
    std::os::unix::fs::symlink(&looped, looped.join("self")).unwrap();

    let (size, count) = compute_dir_stats(dir.path());

    assert_eq!(count, 1);
    assert_eq!(size, 32);
}

// ---------------------------------------------------------------------------
// Secret redaction (alldebrid.api_key)
// ---------------------------------------------------------------------------

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_settings_redacts_alldebrid_api_key(pool: PgPool) {
    let state = test_state(pool.clone());

    sqlx::query("UPDATE app_settings SET value = $1 WHERE key = 'alldebrid'")
        .bind(json!({ "api_key": "super-secret", "enabled": true }))
        .execute(&pool)
        .await
        .unwrap();

    let Json(value) = get_settings(State(state)).await.unwrap();

    assert_eq!(value["alldebrid"]["api_key"], REDACTED_SECRET);
    assert_eq!(value["alldebrid"]["enabled"], true);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_setting_redacts_alldebrid_api_key(pool: PgPool) {
    let state = test_state(pool.clone());

    sqlx::query("UPDATE app_settings SET value = $1 WHERE key = 'alldebrid'")
        .bind(json!({ "api_key": "super-secret", "enabled": false }))
        .execute(&pool)
        .await
        .unwrap();

    let Json(value) = get_setting(State(state), key_path("alldebrid"))
        .await
        .unwrap();

    assert_eq!(value["api_key"], REDACTED_SECRET);
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn get_settings_keeps_empty_alldebrid_api_key_visible(pool: PgPool) {
    let state = test_state(pool);

    let Json(value) = get_settings(State(state)).await.unwrap();

    // The migration seeds an empty key: nothing to hide yet.
    assert_eq!(value["alldebrid"]["api_key"], "");
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn update_setting_preserves_api_key_when_left_blank(pool: PgPool) {
    let state = test_state(pool.clone());

    sqlx::query("UPDATE app_settings SET value = $1 WHERE key = 'alldebrid'")
        .bind(json!({ "api_key": "stored-secret", "enabled": false }))
        .execute(&pool)
        .await
        .unwrap();

    let Json(returned) = update_setting(
        State(state),
        key_path("alldebrid"),
        setting_body(json!({ "api_key": "", "enabled": true })),
    )
    .await
    .unwrap();

    // The response is redacted...
    assert_eq!(returned["api_key"], REDACTED_SECRET);
    // ...but the stored secret is preserved and `enabled` still updated.
    assert_eq!(
        get_setting_row(&pool, "alldebrid").await,
        json!({ "api_key": "stored-secret", "enabled": true })
    );
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn update_setting_preserves_api_key_when_redacted_placeholder_is_sent(pool: PgPool) {
    let state = test_state(pool.clone());

    sqlx::query("UPDATE app_settings SET value = $1 WHERE key = 'alldebrid'")
        .bind(json!({ "api_key": "stored-secret", "enabled": true }))
        .execute(&pool)
        .await
        .unwrap();

    let _ = update_setting(
        State(state),
        key_path("alldebrid"),
        setting_body(json!({ "api_key": REDACTED_SECRET, "enabled": false })),
    )
    .await
    .unwrap();

    assert_eq!(
        get_setting_row(&pool, "alldebrid").await,
        json!({ "api_key": "stored-secret", "enabled": false })
    );
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn update_setting_stores_a_new_api_key_and_redacts_the_response(pool: PgPool) {
    let state = test_state(pool.clone());

    let Json(returned) = update_setting(
        State(state),
        key_path("alldebrid"),
        setting_body(json!({ "api_key": "brand-new", "enabled": true })),
    )
    .await
    .unwrap();

    assert_eq!(returned["api_key"], REDACTED_SECRET);
    assert_eq!(
        get_setting_row(&pool, "alldebrid").await["api_key"],
        json!("brand-new")
    );
}

#[sqlx::test(migrations = "../../infra/migrations")]
async fn update_setting_preserves_api_key_when_the_field_is_absent(pool: PgPool) {
    let state = test_state(pool.clone());

    sqlx::query("UPDATE app_settings SET value = $1 WHERE key = 'alldebrid'")
        .bind(json!({ "api_key": "stored-secret", "enabled": true }))
        .execute(&pool)
        .await
        .unwrap();

    // A partial update (no `api_key` at all) must not wipe the stored key.
    let Json(returned) = update_setting(
        State(state),
        key_path("alldebrid"),
        setting_body(json!({ "enabled": false })),
    )
    .await
    .unwrap();

    assert_eq!(returned["api_key"], REDACTED_SECRET);
    assert_eq!(
        get_setting_row(&pool, "alldebrid").await,
        json!({ "api_key": "stored-secret", "enabled": false })
    );
}

#[test]
fn redact_secrets_only_masks_non_empty_fields_of_known_keys() {
    let mut value = json!({ "api_key": "abc", "enabled": true });
    redact_secrets("alldebrid", &mut value);
    assert_eq!(value["api_key"], REDACTED_SECRET);
    assert_eq!(value["enabled"], true);

    // An empty secret stays empty so "not yet configured" remains visible.
    let mut empty = json!({ "api_key": "" });
    redact_secrets("alldebrid", &mut empty);
    assert_eq!(empty["api_key"], "");

    // An unknown key keeps its `api_key` field untouched.
    let mut other = json!({ "api_key": "keep" });
    redact_secrets("custom", &mut other);
    assert_eq!(other["api_key"], "keep");
}
