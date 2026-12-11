use axum::{
    extract::{Path, State},
    Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Row};
use std::path::Path as FsPath;
use std::time::Duration;
use tracing::{info, trace, warn};
use uuid::Uuid;

use stripstream_core::availability::{self, PresentVolumes};
use stripstream_core::paths::normalize_lexically;
use stripstream_core::series_identity;

use super::alldebrid::{is_already_processing, load_alldebrid_client};
use super::progress::{ProgressSink, TorrentSink, TransferProgress};
use super::settings::DownloadSettings;
use super::target::queue_scan_job;
use super::torrent_client::{
    decide, missing_hashes, Decision, QbittorrentClient, TorrentClient, TorrentInfo, TorrentState,
    TrackedTorrent,
};
use super::torrent_ledger::{
    self, ImportOutcome, RestartScope, TorrentStatus, TorrentTransitionError,
};
use crate::{error::ApiError, metadata, metadata_providers, state::AppState};

// ─── Types ──────────────────────────────────────────────────────────────────

/// Called by qBittorrent on torrent completion.
/// Configure in qBittorrent: Tools → Options → Downloads → "Run external program on torrent completion":
///   curl -s -X POST http://api:7080/torrent-downloads/notify \
///        -H "Content-Type: application/json" \
///        -d "{\"hash\":\"%I\",\"name\":\"%N\",\"save_path\":\"%F\"}"
#[derive(Deserialize)]
pub struct TorrentNotifyRequest {
    pub hash: String,
    #[allow(dead_code)]
    pub name: String,
    /// %F from qBittorrent: path to content (folder for multi-file, file for single-file)
    pub save_path: String,
}

#[derive(Serialize)]
pub struct TorrentDownloadDto {
    pub id: String,
    pub library_id: String,
    pub series_id: Option<String>,
    pub series_name: String,
    pub expected_volumes: Vec<i32>,
    /// Download backend: `qbittorrent` or `alldebrid`.
    pub client: String,
    /// Backend-specific id (AllDebrid magnet id); `None` for qBittorrent.
    pub external_id: Option<String>,
    pub qb_hash: Option<String>,
    /// Torrent name reported by the download backend (AllDebrid fills it).
    pub name: Option<String>,
    pub content_path: Option<String>,
    /// Lifecycle status; see `downloads::torrent_ledger::TorrentStatus`.
    pub status: TorrentStatus,
    pub imported_files: Option<serde_json::Value>,
    pub error_message: Option<String>,
    pub progress: f32,
    pub file_size: Option<i64>,
    pub download_speed: i64,
    pub eta: i64,
    /// Peers seeding the torrent on the debrid service (`None` for qBittorrent).
    pub seeders: Option<i32>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(super) struct ImportedFile {
    /// Lowest volume of the file (`0` when it has none). Kept for the clients
    /// that read a single number; [`Self::volumes`] is the full list.
    pub(super) volume: i32,
    /// Every volume the file covers: one for a single tome, all of them for a
    /// multi-volume pack. Empty for a one-shot and for reports written before
    /// this field existed.
    #[serde(default)]
    pub(super) volumes: Vec<i32>,
    #[serde(default)]
    pub(super) source: String,
    #[serde(default)]
    pub(super) destination: String,
    #[serde(default)]
    pub(super) already_existed: bool,
}

impl ImportedFile {
    /// Build the report entry of a file covering `volumes` (empty for a
    /// one-shot).
    pub(super) fn new(
        volumes: &[i32],
        source: String,
        destination: String,
        already_existed: bool,
    ) -> Self {
        let mut volumes = volumes.to_vec();
        volumes.sort_unstable();
        volumes.dedup();
        Self {
            volume: volumes.first().copied().unwrap_or(0),
            volumes,
            source,
            destination,
            already_existed,
        }
    }

    /// The volumes this file accounts for. A report without `volumes` (a
    /// one-shot, or a row written before the field existed) falls back to the
    /// single `volume`.
    pub(super) fn covered_volumes(&self) -> Vec<i32> {
        if self.volumes.is_empty() {
            vec![self.volume]
        } else {
            self.volumes.clone()
        }
    }
}

#[derive(Serialize, Deserialize)]
pub(super) struct SkippedFile {
    pub(super) filename: String,
    pub(super) reason: String,
    pub(super) extracted_volumes: Vec<i32>,
}

/// Full result of a torrent import.
pub(super) struct ImportResult {
    pub(super) imported: Vec<ImportedFile>,
    pub(super) skipped: Vec<SkippedFile>,
    pub(super) total_source_files: usize,
}

// ─── Handlers ────────────────────────────────────────────────────────────────

/// Downloads root as seen by qBittorrent inside the container (`%F`).
const DOWNLOADS_CONTAINER_ROOT: &str = "/downloads";

/// Validate the content path reported by qBittorrent.
///
/// The webhook is unauthenticated, so the body must not be able to point the
/// import pipeline at an arbitrary filesystem location. Only paths inside the
/// downloads root are accepted; `..` segments are resolved lexically.
fn validate_torrent_content_path(raw: &str) -> Result<String, ApiError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(ApiError::bad_request("save_path is required"));
    }

    let path = FsPath::new(trimmed);
    if !path.is_absolute() {
        return Err(ApiError::bad_request("save_path must be an absolute path"));
    }

    let normalized = normalize_lexically(path);
    let root = FsPath::new(DOWNLOADS_CONTAINER_ROOT);
    if normalized.as_path() == root || !normalized.starts_with(root) {
        return Err(ApiError::forbidden(
            "save_path is outside the downloads directory",
        ));
    }

    Ok(trimmed.to_string())
}

/// Webhook called by qBittorrent when a torrent completes (no auth required).
pub async fn notify_torrent_done(
    State(state): State<AppState>,
    Json(body): Json<TorrentNotifyRequest>,
) -> Result<Json<crate::responses::OkResponse>, ApiError> {
    if body.hash.is_empty() {
        return Err(ApiError::bad_request("hash is required"));
    }

    let content_path = validate_torrent_content_path(&body.save_path)?;

    let row = sqlx::query(
        "SELECT id FROM torrent_downloads \
         WHERE qb_hash = $1 AND status = 'downloading' AND client = 'qbittorrent' LIMIT 1",
    )
    .bind(&body.hash)
    .fetch_optional(&state.pool)
    .await?;

    let Some(row) = row else {
        info!(
            "Torrent notification for unknown hash {}, ignoring",
            body.hash
        );
        return Ok(Json(crate::responses::OkResponse::new()));
    };

    let torrent_id: Uuid = row.get("id");

    match torrent_ledger::mark_completed(&state.pool, torrent_id, &content_path).await {
        Ok(()) => {}
        Err(TorrentTransitionError::Database(e)) => return Err(e.into()),
        Err(e) => {
            info!(
                "Torrent {} completion was already recorded: {}",
                body.hash, e
            );
            return Ok(Json(crate::responses::OkResponse::new()));
        }
    }

    info!(
        "Torrent {} completed, content at {}",
        body.hash, content_path
    );

    spawn_import(state.pool.clone(), state.library_root.clone(), torrent_id);

    Ok(Json(crate::responses::OkResponse::new()))
}

/// List recent torrent downloads (admin).
pub async fn list_torrent_downloads(
    State(state): State<AppState>,
) -> Result<Json<Vec<TorrentDownloadDto>>, ApiError> {
    let rows = sqlx::query(
        "SELECT td.id, td.library_id, td.series_name, td.expected_volumes, td.client, td.external_id, \
         td.qb_hash, td.name, td.content_path, td.status, td.imported_files, td.error_message, td.progress, td.file_size, \
         td.download_speed, td.eta, td.seeders, td.created_at, td.updated_at \
         FROM torrent_downloads td \
         ORDER BY td.created_at DESC LIMIT 100",
    )
    .fetch_all(&state.pool)
    .await?;

    let lookups: Vec<(Uuid, String)> = rows
        .iter()
        .map(|row| (row.get("library_id"), row.get("series_name")))
        .collect();
    let identities = series_identity::resolve_many(&state.pool, &lookups).await?;

    let dtos = rows
        .into_iter()
        .map(|row| {
            let id: Uuid = row.get("id");
            let library_id: Uuid = row.get("library_id");
            let series_name: String = row.get("series_name");
            let series_id = identities
                .get(&(library_id, series_name.clone()))
                .map(|identity| identity.id.to_string());
            let expected_volumes: Vec<i32> = row.get("expected_volumes");
            let created_at: DateTime<Utc> = row.get("created_at");
            let updated_at: DateTime<Utc> = row.get("updated_at");
            TorrentDownloadDto {
                id: id.to_string(),
                library_id: library_id.to_string(),
                series_id,
                series_name,
                expected_volumes,
                client: row.get("client"),
                external_id: row.get("external_id"),
                qb_hash: row.get("qb_hash"),
                name: row.get("name"),
                content_path: row.get("content_path"),
                status: {
                    let raw: String = row.get("status");
                    match TorrentStatus::try_from(raw.as_str()) {
                        Ok(status) => status,
                        Err(_) => {
                            warn!(
                                "Torrent download {id} has unknown status '{raw}', reporting as error"
                            );
                            TorrentStatus::Error
                        }
                    }
                },
                imported_files: row.get("imported_files"),
                error_message: row.get("error_message"),
                progress: row.get("progress"),
                file_size: row.get("file_size"),
                download_speed: row.get("download_speed"),
                eta: row.get("eta"),
                seeders: row.get("seeders"),
                created_at: created_at.to_rfc3339(),
                updated_at: updated_at.to_rfc3339(),
            }
        })
        .collect();

    Ok(Json(dtos))
}

/// Delete a torrent download entry. If the torrent is still downloading, also remove it from the
/// matching backend (qBittorrent or AllDebrid). A row whose import did not
/// finish (`partial`, `no_files_imported`, `error`) kept its sources for a
/// retry: deleting the row gives up on it, so those sources are removed too.
/// A qBittorrent torrent Stripstream did not add is never removed.
pub async fn delete_torrent_download(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<Json<crate::responses::OkResponse>, ApiError> {
    let row = sqlx::query(
        "SELECT client, external_id, qb_hash, status, qb_owned FROM torrent_downloads WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await?;

    let Some(row) = row else {
        return Err(ApiError::not_found("torrent download not found"));
    };

    let client: String = row.get("client");
    let external_id: Option<String> = row.get("external_id");
    let qb_hash: Option<String> = row.get("qb_hash");
    let qb_owned: bool = row.get("qb_owned");
    let status: String = row.get("status");
    let status = TorrentStatus::try_from(status.as_str()).ok();

    match status {
        // Cancel the transfer in its backend.
        Some(TorrentStatus::Downloading) => {
            if client == "alldebrid" {
                if let Some(ref magnet_id) = external_id {
                    match super::alldebrid::load_alldebrid_client(&state.pool).await {
                        Ok(alldebrid) => match alldebrid.delete_magnet(magnet_id).await {
                            Ok(()) => info!("Deleted magnet {magnet_id} from AllDebrid"),
                            Err(e) => {
                                warn!(
                                    "Failed to delete magnet {magnet_id} from AllDebrid: {}",
                                    e.message
                                )
                            }
                        },
                        Err(e) => {
                            warn!("AllDebrid not available to delete magnet: {}", e.message)
                        }
                    }
                }
            } else {
                cleanup_sources(
                    &state.pool,
                    ReleaseTarget {
                        torrent_id: id,
                        backend: &client,
                        qb_hash: qb_hash.as_deref(),
                        qb_owned,
                        log_prefix: "[DELETE]",
                    },
                    None,
                )
                .await;
            }
        }
        Some(TorrentStatus::Partial | TorrentStatus::NoFilesImported | TorrentStatus::Error) => {
            cleanup_sources(
                &state.pool,
                ReleaseTarget {
                    torrent_id: id,
                    backend: &client,
                    qb_hash: qb_hash.as_deref(),
                    qb_owned,
                    log_prefix: "[DELETE]",
                },
                None,
            )
            .await;
        }
        _ => {}
    }

    sqlx::query("DELETE FROM torrent_downloads WHERE id = $1")
        .bind(id)
        .execute(&state.pool)
        .await?;

    info!("Deleted torrent download {id}");
    Ok(Json(crate::responses::OkResponse::new()))
}

/// Retry a stuck import — re-launches the import directly.
///
/// The row is reserved (`importing`) before the task is spawned, so a second
/// click while the import runs gets `409` instead of a concurrent import. A
/// row without files to import is refused with `400` (or, for AllDebrid,
/// re-armed in the debrid service) rather than accepted and failed silently.
pub async fn retry_torrent_import(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<Json<crate::responses::OkResponse>, ApiError> {
    // Check the download exists and is in a retryable state
    let row = sqlx::query(
        "SELECT content_path, status, client, external_id FROM torrent_downloads WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| ApiError::not_found("torrent download not found"))?;

    let status: String = row.get("status");
    let status = TorrentStatus::try_from(status.as_str())
        .map_err(|_| ApiError::internal("unknown torrent download status"))?;
    if status == TorrentStatus::Importing {
        return Err(ApiError::conflict("an import is already running"));
    }
    if !status.is_retryable() {
        return Err(ApiError::bad_request("not in retryable state"));
    }

    let content_path: Option<String> = row.get("content_path");
    let client: String = row.get("client");
    let external_id: Option<String> = row.get("external_id");
    match retry_plan(content_path.as_deref(), &client, |path| {
        std::path::Path::new(path).exists()
    }) {
        RetryPlan::Import => {}
        RetryPlan::RestartAlldebrid => {
            let external_id = external_id
                .ok_or_else(|| ApiError::bad_request("AllDebrid magnet id is missing"))?;
            let alldebrid = load_alldebrid_client(&state.pool).await?;
            if let Err(e) = alldebrid.restart_magnet(&external_id).await {
                if !is_already_processing(&e.message) {
                    return Err(e);
                }
            }
            torrent_ledger::restart(&state.pool, id, RestartScope::Retryable)
                .await
                .map_err(retry_transition_error)?;
            return Ok(Json(crate::responses::OkResponse::new()));
        }
        RetryPlan::SourcesGone => {
            // Files already cleaned up — mark as error
            torrent_ledger::fail(
                &state.pool,
                id,
                "Source files no longer available (already cleaned up)",
            )
            .await
            .map_err(retry_transition_error)?;
            return Err(ApiError::bad_request("source files no longer available"));
        }
        RetryPlan::NothingToImport => {
            return Err(ApiError::bad_request(
                "the download never completed: there are no files to import",
            ));
        }
    }

    // Reserve the row now: of two concurrent retries only one gets past here.
    torrent_ledger::begin_import(&state.pool, id)
        .await
        .map_err(retry_transition_error)?;

    spawn_reserved_import(state.pool.clone(), state.library_root.clone(), id);

    info!("Retry import {id} launched");
    Ok(Json(crate::responses::OkResponse::new()))
}

/// A transition refused because the row moved meanwhile (another retry, an
/// import that just started) is a conflict for the caller.
fn retry_transition_error(err: TorrentTransitionError) -> ApiError {
    match err {
        TorrentTransitionError::NotAllowed { .. } => ApiError::conflict(err.to_string()),
        other => other.into(),
    }
}

/// What a retry does, from what is known about the row's files.
#[derive(Debug, PartialEq, Eq)]
pub(super) enum RetryPlan {
    /// The files are there: import them.
    Import,
    /// AllDebrid row without local files: ask the debrid service again.
    RestartAlldebrid,
    /// The files were imported/cleaned up already: nothing left to retry.
    SourcesGone,
    /// The transfer never completed (no content path): nothing to import.
    NothingToImport,
}

pub(super) fn retry_plan(
    content_path: Option<&str>,
    client: &str,
    exists: impl Fn(&str) -> bool,
) -> RetryPlan {
    match content_path {
        Some(path) if exists(path) => RetryPlan::Import,
        _ if should_restart_missing_alldebrid_source(client) => RetryPlan::RestartAlldebrid,
        Some(_) => RetryPlan::SourcesGone,
        None => RetryPlan::NothingToImport,
    }
}

fn should_restart_missing_alldebrid_source(client: &str) -> bool {
    client == "alldebrid"
}

// ─── Background poller ────────────────────────────────────────────────────────

/// A tracked torrent absent from a successful `torrents/info` answer is only
/// declared gone once its row is older than this: a torrent qBittorrent has
/// just accepted may not be listed yet.
const QB_MISSING_GRACE: chrono::Duration = chrono::Duration::minutes(2);

/// A `completed` row whose import has not started after this long is resumed
/// by the poller (the task spawned on completion died or never ran).
const STALE_COMPLETED_GRACE: chrono::Duration = chrono::Duration::minutes(2);

/// A `downloading` qBittorrent row as one poll loaded it.
///
/// The hash is resolved lazily: a `.torrent` upload is only matched through
/// its `sl-{id}` category once qBittorrent registered it, so the row is kept
/// with `hash: None` and completed in place by [`resolve_missing_hashes`].
struct PendingRow {
    id: Uuid,
    hash: Option<String>,
    created_at: DateTime<Utc>,
    qb_owned: bool,
    stall_started_at: Option<DateTime<Utc>>,
}

impl PendingRow {
    /// The row as a tracked torrent, once its hash is known.
    fn tracked(&self) -> Option<TrackedTorrent> {
        self.hash.as_ref().map(|hash| TrackedTorrent {
            id: self.id,
            hash: hash.clone(),
            created_at: self.created_at,
            qb_owned: self.qb_owned,
            stall_started_at: self.stall_started_at,
        })
    }
}

pub async fn run_torrent_poller(
    pool: PgPool,
    library_root: stripstream_core::paths::LibraryRoot,
    interval_seconds: u64,
) {
    // Imports interrupted by a restart were handed back to `completed` by
    // `recovery::reset_stale_downloads`, synchronously, before this task was
    // spawned: resetting `importing` rows here would race with imports the
    // HTTP server or the AllDebrid poller reserve meanwhile. Resume every
    // `completed` row right away; `begin_import` is atomic, so a row another
    // task reserved first is skipped.
    resume_stale_completed(&pool, &library_root, chrono::Duration::zero()).await;

    let idle_wait = Duration::from_secs(interval_seconds.max(5));
    let active_wait = Duration::from_secs(3);
    let error_wait = Duration::from_secs(10);
    loop {
        resume_stale_completed(&pool, &library_root, STALE_COMPLETED_GRACE).await;
        let wait = match poll_qbittorrent_downloads(&pool, &library_root).await {
            Ok(true) => active_wait,
            Ok(false) => idle_wait,
            Err(e) => {
                warn!("[TORRENT_POLLER] {:#}", e);
                // Check if there are active downloads — if so, retry faster
                let has_rows = sqlx::query_scalar::<_, i64>(
                    "SELECT COUNT(*) FROM torrent_downloads \
                     WHERE status = 'downloading' AND client = 'qbittorrent'",
                )
                .fetch_one(&pool)
                .await
                .unwrap_or(0);
                if has_rows > 0 {
                    error_wait
                } else {
                    idle_wait
                }
            }
        };
        tokio::time::sleep(wait).await;
    }
}

/// Start the import of every `completed` row (any client) that has waited at
/// least `grace`. The import reservation is atomic, so a row whose import was
/// started meanwhile is simply skipped by the spawned task.
async fn resume_stale_completed(
    pool: &PgPool,
    library_root: &stripstream_core::paths::LibraryRoot,
    grace: chrono::Duration,
) {
    let ids = match torrent_ledger::stale_completed(pool, grace).await {
        Ok(ids) => ids,
        Err(e) => {
            warn!("[TORRENT_POLLER] Failed to list completed downloads: {e}");
            return;
        }
    };
    for id in ids {
        match torrent_ledger::begin_import(pool, id).await {
            Ok(()) => {
                info!("[TORRENT_POLLER] Resuming the import of completed download {id}");
                spawn_reserved_import(pool.clone(), library_root.clone(), id);
            }
            Err(e) => trace!("[TORRENT_POLLER] Completed download {id} not resumed: {e}"),
        }
    }
}

/// Whether any qBittorrent download is in flight.
async fn has_pending_rows(pool: &PgPool) -> anyhow::Result<bool> {
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM torrent_downloads \
         WHERE status = 'downloading' AND client = 'qbittorrent')",
    )
    .fetch_one(pool)
    .await?;
    Ok(exists)
}

/// One poll of the qBittorrent downloads, against the configured qBittorrent.
///
/// Returns Ok(true) if there are active downloads, Ok(false) otherwise.
async fn poll_qbittorrent_downloads(
    pool: &PgPool,
    library_root: &stripstream_core::paths::LibraryRoot,
) -> anyhow::Result<bool> {
    // An idle poll must not need a configured qBittorrent.
    if !has_pending_rows(pool).await? {
        trace!("[TORRENT_POLLER] No active downloads to poll");
        return Ok(false);
    }

    let client = QbittorrentClient::connect(pool).await?;
    poll_with_client(pool, library_root, &client, Utc::now()).await
}

/// [`poll_qbittorrent_downloads`] against any [`TorrentClient`].
async fn poll_with_client(
    pool: &PgPool,
    library_root: &stripstream_core::paths::LibraryRoot,
    client: &dyn TorrentClient,
    now: DateTime<Utc>,
) -> anyhow::Result<bool> {
    let mut rows = load_pending_rows(pool).await?;
    if rows.is_empty() {
        trace!("[TORRENT_POLLER] No active downloads to poll");
        return Ok(false);
    }

    resolve_missing_hashes(pool, client, &mut rows, now).await;

    let tracked: Vec<TrackedTorrent> = rows.iter().filter_map(PendingRow::tracked).collect();
    if tracked.is_empty() {
        return Ok(true);
    }

    let hashes: Vec<String> = tracked.iter().map(|t| t.hash.clone()).collect();
    // Only a fully decoded, successful answer may prove that a torrent is gone.
    let infos = client.torrents_by_hash(&hashes).await?;

    let reported: Vec<&str> = infos.iter().map(|info| info.hash.as_str()).collect();
    for hash in missing_hashes(&hashes, &reported) {
        let Some(row) = tracked.iter().find(|t| t.hash == hash) else {
            continue;
        };
        if now - row.created_at < QB_MISSING_GRACE {
            continue;
        }
        warn!(
            "[TORRENT_POLLER] Torrent {} ({}) is no longer listed by qBittorrent",
            row.hash, row.id
        );
        let _ = torrent_ledger::fail(
            pool,
            row.id,
            "Torrent no longer present in qBittorrent (removed outside Stripstream)",
        )
        .await;
    }

    let mut settings: Option<DownloadSettings> = None;

    for info in &infos {
        info!(
            "[TORRENT_POLLER] Torrent {} state='{}' progress={:.2} name={:?}",
            info.hash, info.state, info.progress, info.name
        );

        let Some(row) = tracked
            .iter()
            .find(|t| t.hash.eq_ignore_ascii_case(&info.hash))
        else {
            continue;
        };
        let tid = row.id;

        // The stall timeout is a setting: only read it when a torrent stalled.
        let decision = if info.state_kind() == TorrentState::Stalled {
            decide(info, row, now, stall_timeout(pool, &mut settings).await)
        } else {
            decide(info, row, now, Duration::ZERO)
        };

        // qBittorrent reports its own fraction and ETA; the row stays at
        // zero transferred bytes so this poll never clears the stall marker.
        let snapshot = TransferProgress::from_reported(
            0,
            Some(info.total_size),
            info.progress as f32,
            info.speed,
            info.eta,
        );
        let sink = TorrentSink::new(pool.clone(), tid);

        match decision {
            Decision::Stall => {
                if let Err(e) = torrent_ledger::arm_stall(pool, tid, &sink.update(&snapshot)).await
                {
                    warn!("[TORRENT_POLLER] Failed to arm the stall marker for {tid}: {e}");
                }
                continue;
            }
            Decision::Fail(message) => {
                let _ = sink.report(&snapshot).await;
                fail_qb_torrent(pool, client, row, &message).await;
                continue;
            }
            Decision::Track | Decision::LeaveAlone => {
                let _ = sink.report(&snapshot).await;
                let _ = torrent_ledger::clear_stall(pool, tid).await;
                continue;
            }
            Decision::Complete => {
                let _ = sink.report(&snapshot).await;
            }
        }

        let Some(content_path) = completed_content_path(info) else {
            warn!(
                "[TORRENT_POLLER] Torrent {} completed but content_path unknown",
                info.hash
            );
            continue;
        };

        match torrent_ledger::mark_completed(pool, tid, &content_path).await {
            Ok(()) => {
                info!(
                    "[TORRENT_POLLER] Torrent {} completed, content at {}, starting import",
                    info.hash, content_path
                );
                spawn_import(pool.clone(), library_root.clone(), tid);
            }
            Err(TorrentTransitionError::Database(e)) => return Err(e.into()),
            Err(e) => info!(
                "[TORRENT_POLLER] Torrent {} completion was already recorded: {}",
                info.hash, e
            ),
        }
    }

    // Still active if any rows remain in 'downloading' status
    let still_active = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM torrent_downloads \
         WHERE status = 'downloading' AND client = 'qbittorrent'",
    )
    .fetch_one(pool)
    .await
    .unwrap_or(0);

    Ok(still_active > 0)
}

/// The `downloading` qBittorrent rows, with everything the poll needs.
async fn load_pending_rows(pool: &PgPool) -> anyhow::Result<Vec<PendingRow>> {
    let rows = sqlx::query(
        "SELECT id, qb_hash, created_at, qb_owned, stall_started_at FROM torrent_downloads \
         WHERE status = 'downloading' AND client = 'qbittorrent'",
    )
    .fetch_all(pool)
    .await?;
    Ok(rows
        .into_iter()
        .map(|row| PendingRow {
            id: row.get("id"),
            hash: row.get("qb_hash"),
            created_at: row.get("created_at"),
            qb_owned: row.get("qb_owned"),
            stall_started_at: row.get("stall_started_at"),
        })
        .collect())
}

/// Resolve the hash of the rows that do not have one yet through their unique
/// `sl-{id}` category, and fail those still unresolved after 5 minutes.
async fn resolve_missing_hashes(
    pool: &PgPool,
    client: &dyn TorrentClient,
    rows: &mut [PendingRow],
    now: DateTime<Utc>,
) {
    for row in rows.iter_mut().filter(|row| row.hash.is_none()) {
        if (now - row.created_at).num_minutes() > 5 {
            warn!(
                "[TORRENT_POLLER] Torrent {} has no qb_hash after 5 minutes, marking as error",
                row.id
            );
            let _ = torrent_ledger::fail(
                pool,
                row.id,
                "Torrent not found in qBittorrent after 5 minutes",
            )
            .await;
            continue;
        }

        let category = format!("sl-{}", row.id);
        if let Some(hash) = client.resolve_hash_by_category(&category).await {
            info!(
                "[TORRENT_POLLER] Late-resolved hash {hash} for torrent {} via category {category}",
                row.id
            );
            let _ = torrent_ledger::set_hash(pool, row.id, &hash).await;
            row.hash = Some(hash);
        }
    }
}

/// The configured stall timeout, read once per poll.
async fn stall_timeout(pool: &PgPool, settings: &mut Option<DownloadSettings>) -> Duration {
    let loaded = match *settings {
        Some(loaded) => loaded,
        None => {
            let loaded = DownloadSettings::load(pool).await;
            *settings = Some(loaded);
            loaded
        }
    };
    loaded.magnet_stall_timeout
}

/// Where a completed torrent's files live, verified on disk when possible.
fn completed_content_path(info: &TorrentInfo) -> Option<String> {
    // content_path is available since qBittorrent 4.3.2; fall back to save_path + name.
    // When a torrent's category is reassigned (duplicate detection), content_path may
    // point to the new category's save_path while files are still in the original location.
    // Try content_path first, then save_path + name, and verify the path exists.
    let candidates = [info.content_path.clone(), {
        let save = info
            .save_path
            .as_deref()
            .unwrap_or("")
            .trim_end_matches('/');
        let name = info.name.as_deref().unwrap_or("");
        if name.is_empty() {
            None
        } else {
            Some(format!("{save}/{name}"))
        }
    }];
    for candidate in candidates.into_iter().flatten() {
        if !candidate.is_empty() && std::path::Path::new(&candidate).exists() {
            return Some(candidate);
        }
    }
    // If none exist on disk, fall back to whatever qBittorrent reports (will error later)
    info.content_path.clone().filter(|p| !p.is_empty())
}

/// Fail a tracked torrent and, when Stripstream added it, remove it (and its
/// partial files) from qBittorrent. An adopted torrent belongs to the user and
/// stays untouched.
async fn fail_qb_torrent(
    pool: &PgPool,
    client: &dyn TorrentClient,
    row: &TrackedTorrent,
    message: &str,
) {
    warn!("[TORRENT_POLLER] Torrent {} failed: {}", row.hash, message);
    if torrent_ledger::fail(pool, row.id, message).await.is_err() {
        return;
    }
    if !row.qb_owned {
        info!(
            "[TORRENT_POLLER] Torrent {} was not added by Stripstream, leaving it in qBittorrent",
            row.hash
        );
        return;
    }
    match client.delete(&row.hash, true).await {
        Ok(()) => info!(
            "[TORRENT_POLLER] Removed failed torrent {} from qBittorrent",
            row.hash
        ),
        Err(e) => warn!(
            "[TORRENT_POLLER] Failed to remove torrent {} from qBittorrent: {e}",
            row.hash
        ),
    }
}

// ─── Import processing ────────────────────────────────────────────────────────

/// Reserve the row and run its import in a background task.
pub(super) fn spawn_import(
    pool: PgPool,
    library_root: stripstream_core::paths::LibraryRoot,
    torrent_id: Uuid,
) {
    tokio::spawn(async move {
        if let Err(e) = process_torrent_import(pool, &library_root, torrent_id).await {
            warn!("Torrent import {} failed: {:#}", torrent_id, e);
        }
    });
}

/// Run, in a background task, the import of a row the caller already
/// reserved with [`torrent_ledger::begin_import`].
fn spawn_reserved_import(
    pool: PgPool,
    library_root: stripstream_core::paths::LibraryRoot,
    torrent_id: Uuid,
) {
    tokio::spawn(async move {
        if let Err(e) = run_reserved_import(pool, &library_root, torrent_id).await {
            warn!("Torrent import {} failed: {:#}", torrent_id, e);
        }
    });
}

/// Reserve the row for an import, then run it.
///
/// Fails without touching anything when another import already holds the row.
pub(super) async fn process_torrent_import(
    pool: PgPool,
    library_root: &stripstream_core::paths::LibraryRoot,
    torrent_id: Uuid,
) -> anyhow::Result<()> {
    torrent_ledger::begin_import(&pool, torrent_id).await?;
    run_reserved_import(pool, library_root, torrent_id).await
}

/// Import a row that is `importing` and owned by the caller.
///
/// Whatever happens, the row leaves `importing`: an error outside the import
/// pipeline itself fails the row instead of leaving it reserved forever.
pub(super) async fn run_reserved_import(
    pool: PgPool,
    library_root: &stripstream_core::paths::LibraryRoot,
    torrent_id: Uuid,
) -> anyhow::Result<()> {
    let result = import_reserved(&pool, library_root, torrent_id).await;
    if let Err(e) = &result {
        let message = format!("Import aborted: {e:#}");
        if let Err(db) = torrent_ledger::abandon_import(&pool, torrent_id, &message).await {
            warn!("Torrent import {torrent_id}: failed to release the row: {db}");
        }
    }
    result
}

/// Every volume the import reports cover: the files of this run plus the ones
/// a previous run of the same row already imported (a retry only sees the
/// files the first run left behind).
fn merge_imported_files(
    previous: Vec<ImportedFile>,
    current: &[ImportedFile],
) -> Vec<ImportedFile> {
    let mut merged: Vec<ImportedFile> = previous
        .into_iter()
        .filter(|old| !current.iter().any(|new| new.destination == old.destination))
        .collect();
    merged.extend(current.iter().cloned());
    merged
}

/// The files a previous import of the row reported, if any.
fn previous_imported_files(report: Option<serde_json::Value>) -> Vec<ImportedFile> {
    report
        .and_then(|mut value| value.get_mut("imported").map(serde_json::Value::take))
        .and_then(|imported| serde_json::from_value(imported).ok())
        .unwrap_or_default()
}

/// Volumes covered by `files`, one entry per (file, volume).
pub(super) fn covered_volumes(files: &[ImportedFile]) -> Vec<i32> {
    files
        .iter()
        .flat_map(ImportedFile::covered_volumes)
        .collect()
}

async fn import_reserved(
    pool: &PgPool,
    library_root: &stripstream_core::paths::LibraryRoot,
    torrent_id: Uuid,
) -> anyhow::Result<()> {
    let row = sqlx::query(
        "SELECT td.library_id, td.series_name, td.expected_volumes, td.content_path, td.qb_hash, \
         td.client, td.replace_existing, td.qb_owned, td.imported_files, l.name AS library_name \
         FROM torrent_downloads td LEFT JOIN libraries l ON l.id = td.library_id WHERE td.id = $1",
    )
    .bind(torrent_id)
    .fetch_one(pool)
    .await?;

    let library_id: Uuid = row.get("library_id");
    let series_name: String = row.get("series_name");
    let library_name: Option<String> = row.get("library_name");
    let expected_volumes: Vec<i32> = row.get("expected_volumes");
    let content_path: Option<String> = row.get("content_path");
    let qb_hash: Option<String> = row.get("qb_hash");
    let client: String = row.get("client");
    let replace_existing: bool = row.get("replace_existing");
    let qb_owned: bool = row.get("qb_owned");
    let previous = previous_imported_files(row.get("imported_files"));
    let content_path =
        content_path.ok_or_else(|| anyhow::anyhow!("content_path not set on torrent_download"))?;

    match do_import(
        pool,
        library_root,
        library_id,
        &series_name,
        &expected_volumes,
        &content_path,
        replace_existing,
    )
    .await
    {
        Ok(result) => {
            let imported = &result.imported;
            let skipped = &result.skipped;

            // A retry only sees what the previous run left behind: the volumes
            // that run already imported still count toward the outcome.
            let all_imported = merge_imported_files(previous, imported);
            let outcome: ImportOutcome = torrent_ledger::import_outcome(
                &covered_volumes(&all_imported),
                &expected_volumes,
                replace_existing,
            );

            let json = serde_json::json!({
                "imported": all_imported,
                "skipped": skipped,
                "total_source_files": result.total_source_files,
            });
            torrent_ledger::finish_import(pool, torrent_id, outcome, &json).await?;

            // Queue a scan job so the indexer picks up the new files
            let scan_job_id = queue_scan_job(pool, library_id).await?;

            // Insert events for each imported file
            for imp in imported {
                let detail = serde_json::json!({
                    "source_filename": std::path::Path::new(&imp.source)
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or(""),
                    "volumes": imp.covered_volumes(),
                });
                let _ = sqlx::query(
                    "INSERT INTO index_job_events (job_id, event_type, level, entity_type, entity_name, detail) \
                     VALUES ($1, 'file_imported', 'info', 'book', $2, $3)",
                )
                .bind(scan_job_id)
                .bind(&imp.destination)
                .bind(detail)
                .execute(pool)
                .await;
            }

            // Insert events for each skipped file
            for skip in skipped {
                let detail = serde_json::json!({
                    "filename": skip.filename,
                    "reason": skip.reason,
                    "extracted_volumes": skip.extracted_volumes,
                });
                let _ = sqlx::query(
                    "INSERT INTO index_job_events (job_id, event_type, level, entity_type, entity_name, detail) \
                     VALUES ($1, 'file_skipped', 'warning', 'book', $2, $3)",
                )
                .bind(scan_job_id)
                .bind(&skip.filename)
                .bind(detail)
                .execute(pool)
                .await;
            }

            // Refresh metadata for this series if it has an approved metadata link
            let link_row = match series_identity::find_id(pool, library_id, &series_name).await? {
                Some(series_id) => {
                    sqlx::query(
                        "SELECT eml.id, eml.provider, eml.external_id FROM external_metadata_links eml \
                         WHERE eml.series_id = $1 AND eml.status = 'approved' \
                         ORDER BY eml.is_primary DESC, eml.approved_at ASC NULLS LAST, eml.id ASC LIMIT 1",
                    )
                    .bind(series_id)
                    .fetch_optional(pool)
                    .await?
                }
                None => None,
            };

            if let Some(link) = link_row {
                let link_id: Uuid = link.get("id");
                let provider: String = link.get("provider");
                let external_id: String = link.get("external_id");
                let pool2 = pool.clone();
                let sn = series_name.clone();
                tokio::spawn(async move {
                    let mut run = metadata_providers::ProviderRun::new();
                    let result = metadata::refresh_link(
                        &pool2,
                        link_id,
                        library_id,
                        &sn,
                        &provider,
                        &external_id,
                        &mut run,
                    )
                    .await;
                    if let Err(e) = result {
                        warn!("[IMPORT] Metadata refresh for '{}' failed: {}", sn, e);
                    } else {
                        info!("[IMPORT] Metadata refresh for '{}' done", sn);
                    }
                });
            }

            // Prune imported volumes from the availability releases. The module
            // derives the counter from the distinct volumes actually removed.
            prune_imported_volumes(pool, library_id, &series_name, imported).await;

            // Clean up the sources only once everything landed: a partial or
            // empty import keeps them so the retry button has files to work on.
            if should_clean_sources(outcome) {
                cleanup_sources(
                    pool,
                    ReleaseTarget {
                        torrent_id,
                        backend: &client,
                        qb_hash: qb_hash.as_deref(),
                        qb_owned,
                        log_prefix: "[IMPORT]",
                    },
                    None,
                )
                .await;
            } else {
                info!(
                    "[IMPORT] Torrent import {torrent_id} ended as {:?}: keeping its sources for a retry",
                    outcome
                );
            }

            let new_count = imported.iter().filter(|f| !f.already_existed).count();
            let existing_count = imported.iter().filter(|f| f.already_existed).count();
            let volumes: Vec<i32> = imported
                .iter()
                .filter(|f| !f.already_existed)
                .flat_map(ImportedFile::covered_volumes)
                .collect();
            notifications::notify(
                pool.clone(),
                notifications::NotificationEvent::TorrentImportCompleted {
                    library_name: library_name.clone(),
                    series_name: series_name.clone(),
                    imported_count: new_count,
                    volumes,
                },
            );

            if skipped.is_empty() {
                info!(
                    "Torrent import {} done: {} files imported ({} already existed), scan job {} queued",
                    torrent_id, new_count, existing_count, scan_job_id
                );
            } else {
                info!(
                    "Torrent import {} done: {} imported ({} already existed), {} skipped ({}), scan job {} queued",
                    torrent_id, new_count, existing_count, skipped.len(),
                    skipped.iter().map(|s| format!("{}: {}", s.filename, s.reason)).collect::<Vec<_>>().join(", "),
                    scan_job_id
                );
            }
        }
        Err(e) => {
            let msg = format!("{e:#}");
            warn!("Torrent import {} error: {}", torrent_id, msg);
            torrent_ledger::fail(pool, torrent_id, &msg).await?;

            notifications::notify(
                pool.clone(),
                notifications::NotificationEvent::TorrentImportFailed {
                    library_name: library_name.clone(),
                    series_name: series_name.clone(),
                    error: msg,
                },
            );
        }
    }

    Ok(())
}

/// Only a complete import consumes its sources: `partial` and
/// `no_files_imported` offer a retry, which needs them.
pub(super) fn should_clean_sources(outcome: ImportOutcome) -> bool {
    outcome == ImportOutcome::Imported
}

/// The staging directory of a download (`/downloads/sl-{id}`, remapped), when
/// it is a real directory strictly inside the downloads root.
fn staging_dir(torrent_id: Uuid) -> Option<std::path::PathBuf> {
    let category_dir = remap_downloads_path(&format!("/downloads/sl-{torrent_id}"));
    confined_staging_dir(std::path::Path::new(&category_dir))
}

/// Canonicalise `path` and keep it only when it is a real directory whose
/// parent is the canonical downloads root. Shared by the initial resolution
/// and the check right before `remove_dir_all`, so the delete target is always
/// confined (CodeQL `rust/path-injection`).
fn confined_staging_dir(path: &FsPath) -> Option<std::path::PathBuf> {
    let root = canonical_downloads_root()?;
    confined_under_root(path, &root)
}

/// Identity check right before the delete: a real (non symlink) directory
/// whose canonical name is exactly `sl-<torrent_id>`. `staging_dir` already
/// confined the path to the downloads root; this catches a directory replaced
/// by a symlink or renamed after resolution.
fn staging_target(path: &FsPath, torrent_id: Uuid) -> Option<std::path::PathBuf> {
    // Reject traversal components before touching the filesystem. This is the
    // guard `rust/path-injection` recognises, and it keeps the check
    // independent from canonicalisation.
    let raw = path.to_str()?;
    if raw.contains("..") {
        return None;
    }
    let metadata = std::fs::symlink_metadata(raw).ok()?;
    if metadata.file_type().is_symlink() || !metadata.is_dir() {
        return None;
    }
    let canonical = std::fs::canonicalize(raw).ok()?;
    let expected = format!("sl-{torrent_id}");
    (canonical.file_name() == Some(std::ffi::OsStr::new(&expected))).then_some(canonical)
}

/// [`confined_staging_dir`] against an explicit canonical root, so the rule is
/// testable without the `DOWNLOADS_PATH` environment variable.
fn confined_under_root(path: &FsPath, root: &FsPath) -> Option<std::path::PathBuf> {
    // Reject traversal components before touching the filesystem. This is the
    // guard `rust/path-injection` recognises, and it keeps the check
    // independent from canonicalisation.
    let raw = path.to_str()?;
    if raw.contains("..") {
        return None;
    }
    let metadata = std::fs::symlink_metadata(raw).ok()?;
    if metadata.file_type().is_symlink() || !metadata.is_dir() {
        return None;
    }
    let canonical = std::fs::canonicalize(raw).ok()?;
    (canonical.parent() == Some(root) && canonical.starts_with(root)).then_some(canonical)
}

/// The configured downloads root (`DOWNLOADS_PATH`, default `/downloads`),
/// canonicalised. `None` when it does not exist.
fn canonical_downloads_root() -> Option<std::path::PathBuf> {
    let root = remap_downloads_path("/downloads");
    let canonical = std::fs::canonicalize(&root).ok()?;
    canonical.is_dir().then_some(canonical)
}

/// What a download left behind, as the cleanup paths know it.
pub(super) struct ReleaseTarget<'a> {
    pub torrent_id: Uuid,
    /// The backend the row belongs to (`qbittorrent` or `alldebrid`).
    pub backend: &'a str,
    pub qb_hash: Option<&'a str>,
    pub qb_owned: bool,
    /// Log prefix of the calling flow (`[IMPORT]`, `[DELETE]`).
    pub log_prefix: &'a str,
}

/// Remove what a download left behind: its `sl-{id}` staging directory and,
/// for a torrent Stripstream added itself, the qBittorrent torrent (with its
/// files) and its category. AllDebrid magnets are deleted by their poller as
/// soon as the local copy is complete.
///
/// `client` lets a caller reuse an already logged-in qBittorrent; without one
/// the cleanup connects itself.
async fn cleanup_sources(
    pool: &PgPool,
    target: ReleaseTarget<'_>,
    client: Option<&dyn TorrentClient>,
) {
    release_sources(pool, staging_dir(target.torrent_id), target, client).await;
}

/// What qBittorrent leaves for the staging directory once the torrent was
/// dealt with.
#[derive(Debug, PartialEq, Eq)]
enum StagingVerdict {
    /// Nothing in qBittorrent writes there any more: the directory may go.
    Remove,
    /// The torrent could not be removed (or its state is unknown), or the
    /// directory holds the data of a torrent Stripstream does not own.
    Keep,
}

/// [`cleanup_sources`] with the staging directory resolved.
///
/// The torrent goes first: removing `sl-{id}` while qBittorrent still seeds
/// (or downloads) into it would leave a torrent pointing at missing files. The
/// directory is only removed once the torrent is gone — deleted by us, or no
/// longer known to qBittorrent — and never when it holds the data of a torrent
/// the user added (`qb_owned = FALSE`).
async fn release_sources(
    pool: &PgPool,
    staging: Option<std::path::PathBuf>,
    target: ReleaseTarget<'_>,
    client: Option<&dyn TorrentClient>,
) {
    let log_prefix = target.log_prefix;
    let verdict = if target.backend == "qbittorrent" {
        release_qb_torrent(pool, staging.as_deref(), &target, client).await
    } else {
        StagingVerdict::Remove
    };

    let Some(dir) = staging else {
        return;
    };
    if verdict == StagingVerdict::Keep {
        info!(
            "{log_prefix} Keeping category directory {} (torrent not removed)",
            dir.display()
        );
        return;
    }
    // Re-check right before the delete: the directory resolved earlier may
    // have been replaced by a symlink or renamed out of the staging name.
    let Some(dir) = staging_target(&dir, target.torrent_id) else {
        warn!(
            "{log_prefix} Refusing to clean up {}: no longer the staging directory of {tid}",
            dir.display(),
            tid = target.torrent_id
        );
        return;
    };
    match tokio::fs::remove_dir_all(&dir).await {
        Ok(()) => info!(
            "{log_prefix} Cleaned up category directory: {}",
            dir.display()
        ),
        Err(e) => warn!("{log_prefix} Failed to clean up {}: {}", dir.display(), e),
    }
}

/// Remove the qBittorrent side of a download and tell whether its staging
/// directory may follow. Any doubt (qBittorrent unreachable, delete refused)
/// keeps the directory.
async fn release_qb_torrent(
    pool: &PgPool,
    staging: Option<&FsPath>,
    target: &ReleaseTarget<'_>,
    client: Option<&dyn TorrentClient>,
) -> StagingVerdict {
    let log_prefix = target.log_prefix;
    let torrent_id = target.torrent_id;

    let connected: QbittorrentClient;
    let client = match client {
        Some(client) => client,
        None => match QbittorrentClient::connect(pool).await {
            Ok(new_client) => {
                connected = new_client;
                &connected
            }
            Err(e) => {
                warn!(
                    "{log_prefix} qBittorrent unavailable, cannot release torrent {torrent_id}: {e}"
                );
                return StagingVerdict::Keep;
            }
        },
    };

    let cat = format!("sl-{torrent_id}");
    // A hash never resolved may still be found under our unique category —
    // such a torrent is necessarily ours.
    let (hash, owned) = match target.qb_hash {
        Some(hash) => (Some(hash.to_string()), target.qb_owned),
        None => (client.resolve_hash_by_category(&cat).await, true),
    };

    let verdict = match hash {
        None => StagingVerdict::Remove,
        Some(hash) if owned => match client.delete(&hash, true).await {
            Ok(()) => {
                info!("{log_prefix} Removed torrent {hash} from qBittorrent");
                StagingVerdict::Remove
            }
            Err(e) => {
                warn!("{log_prefix} {e}");
                StagingVerdict::Keep
            }
        },
        Some(hash) => {
            info!(
                "{log_prefix} Torrent {hash} was not added by Stripstream, leaving it in qBittorrent"
            );
            adopted_staging_verdict(client, &hash, staging).await
        }
    };

    if verdict == StagingVerdict::Remove {
        client.remove_category(&cat).await;
    }
    verdict
}

/// Whether the staging directory may go while an adopted torrent stays in
/// qBittorrent: only when that torrent is gone, or stores nothing inside it.
async fn adopted_staging_verdict(
    client: &dyn TorrentClient,
    hash: &str,
    staging: Option<&FsPath>,
) -> StagingVerdict {
    let Some(staging) = staging else {
        return StagingVerdict::Remove;
    };
    let infos = match client.torrents_by_hash(&[hash.to_string()]).await {
        Ok(infos) => infos,
        Err(_) => return StagingVerdict::Keep,
    };
    let Some(info) = infos.iter().find(|i| i.hash.eq_ignore_ascii_case(hash)) else {
        return StagingVerdict::Remove;
    };
    let inside = [info.save_path.as_deref(), info.content_path.as_deref()]
        .into_iter()
        .flatten()
        .filter(|p| !p.is_empty())
        .any(|p| FsPath::new(&remap_downloads_path(p)).starts_with(staging));
    if inside {
        StagingVerdict::Keep
    } else {
        StagingVerdict::Remove
    }
}

/// Remove the volumes imported by a torrent from the series' availability
/// releases. Volumes are deduplicated and the counter only moves for volumes
/// that were actually present in a release match list.
pub(super) async fn prune_imported_volumes(
    pool: &PgPool,
    library_id: Uuid,
    series_name: &str,
    imported: &[ImportedFile],
) {
    let imported_volumes = covered_volumes(imported);
    if imported_volumes.is_empty() {
        return;
    }

    let series_id = series_identity::find_id(pool, library_id, series_name)
        .await
        .unwrap_or(None);

    if let Some(series_id) = series_id {
        let _ = availability::prune_series(
            pool,
            series_id,
            &PresentVolumes::from_volumes(imported_volumes),
        )
        .await;
    }
}

use super::import_pipeline::{do_import, remap_downloads_path};

// do_import, filesystem helpers, naming helpers, format dedup, and path remapping
// are now in super::import_pipeline

#[cfg(test)]
#[path = "tests/torrent_poller.rs"]
mod poller_tests;

#[cfg(test)]
mod content_path_tests {
    use super::*;
    use axum::http::StatusCode;

    #[sqlx::test(migrations = "../../infra/migrations")]
    async fn poller_ignores_legacy_import_setting(pool: PgPool) {
        let library_id = Uuid::new_v4();
        sqlx::query(
            "INSERT INTO libraries (id, name, root_path) VALUES ($1, 'test', '/libraries/test')",
        )
        .bind(library_id)
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query("INSERT INTO torrent_downloads (library_id, series_name, client, status) VALUES ($1, 'Test', 'qbittorrent', 'downloading')")
            .bind(library_id).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM app_settings WHERE key = 'qbittorrent'")
            .execute(&pool)
            .await
            .unwrap();
        for legacy in [None, Some(false)] {
            sqlx::query("DELETE FROM app_settings WHERE key = 'torrent_import'")
                .execute(&pool)
                .await
                .unwrap();
            if legacy.is_some() {
                sqlx::query("INSERT INTO app_settings (key, value) VALUES ('torrent_import', '{\"enabled\":false}')").execute(&pool).await.unwrap();
            }
            let err = poll_qbittorrent_downloads(
                &pool,
                &stripstream_core::paths::LibraryRoot::new(
                    stripstream_core::paths::LIBRARIES_DB_ROOT,
                ),
            )
            .await
            .unwrap_err();
            assert!(err.to_string().contains("qBittorrent config"));
        }
    }

    #[test]
    fn accepts_paths_inside_downloads_root() {
        assert!(validate_torrent_content_path("/downloads/sl-42/vol-1.cbz").is_ok());
    }

    #[test]
    fn rejects_paths_outside_downloads_root() {
        let err = validate_torrent_content_path("/libraries/secret.cbz").unwrap_err();
        assert_eq!(err.status, StatusCode::FORBIDDEN);
    }

    #[test]
    fn rejects_traversal_escaping_downloads_root() {
        let err = validate_torrent_content_path("/downloads/../libraries/x.cbz").unwrap_err();
        assert_eq!(err.status, StatusCode::FORBIDDEN);
    }

    #[test]
    fn rejects_downloads_root_itself() {
        assert!(validate_torrent_content_path("/downloads").is_err());
    }

    #[test]
    fn rejects_empty_and_relative_paths() {
        assert!(validate_torrent_content_path("").is_err());
        assert!(validate_torrent_content_path("relative/path").is_err());
    }

    #[test]
    fn restarts_alldebrid_when_cleaned_source_is_missing() {
        assert!(should_restart_missing_alldebrid_source("alldebrid"));
        assert!(!should_restart_missing_alldebrid_source("qbittorrent"));
    }
}

/// Confinement of the staging directory removed by [`release_sources`]
/// (CodeQL `rust/path-injection`), against an explicit canonical root.
#[cfg(test)]
mod staging_dir_tests {
    use super::*;

    fn temp_root() -> tempfile::TempDir {
        tempfile::tempdir().unwrap()
    }

    fn canonical(dir: &FsPath) -> std::path::PathBuf {
        std::fs::canonicalize(dir).unwrap()
    }

    #[test]
    fn accepts_a_real_directory_directly_under_the_root() {
        let root = temp_root();
        let root = canonical(root.path());
        let staging = root.join("sl-1234");
        std::fs::create_dir(&staging).unwrap();

        assert_eq!(confined_under_root(&staging, &root), Some(staging));
    }

    #[test]
    fn rejects_the_root_itself() {
        let root = temp_root();
        let root = canonical(root.path());

        assert_eq!(confined_under_root(&root, &root), None);
    }

    #[test]
    fn rejects_a_directory_outside_the_root() {
        let root = temp_root();
        let root = canonical(root.path());
        let elsewhere = temp_root().keep();
        let elsewhere = canonical(&elsewhere);

        assert_eq!(confined_under_root(&elsewhere, &root), None);
    }

    #[test]
    fn rejects_a_parent_dir_traversal() {
        let root = temp_root();
        let root = canonical(root.path());
        std::fs::create_dir(root.join("sl-1234")).unwrap();

        let traversal = root.join("sl-1234").join("..").join("..");
        assert_eq!(confined_under_root(&traversal, &root), None);
    }

    #[test]
    fn rejects_nested_directories() {
        let root = temp_root();
        let root = canonical(root.path());
        let nested = root.join("sl-1234").join("nested");
        std::fs::create_dir_all(&nested).unwrap();

        assert_eq!(confined_under_root(&nested, &root), None);
    }

    #[test]
    fn rejects_a_regular_file() {
        let root = temp_root();
        let root = canonical(root.path());
        let file = root.join("sl-1234");
        std::fs::write(&file, b"x").unwrap();

        assert_eq!(confined_under_root(&file, &root), None);
    }

    #[test]
    fn rejects_a_missing_directory() {
        let root = temp_root();
        let root = canonical(root.path());

        assert_eq!(confined_under_root(&root.join("sl-missing"), &root), None);
    }

    #[cfg(unix)]
    #[test]
    fn rejects_a_symlink_to_a_directory_outside_the_root() {
        let root = temp_root();
        let root = canonical(root.path());
        let outside = temp_root().keep();
        let outside = canonical(&outside);
        let link = root.join("sl-1234");
        std::os::unix::fs::symlink(&outside, &link).unwrap();

        assert_eq!(confined_under_root(&link, &root), None);
    }

    #[cfg(unix)]
    #[test]
    fn rejects_a_symlink_to_a_directory_inside_the_root() {
        let root = temp_root();
        let root = canonical(root.path());
        let real = root.join("sl-real");
        std::fs::create_dir(&real).unwrap();
        let link = root.join("sl-1234");
        std::os::unix::fs::symlink(&real, &link).unwrap();

        assert_eq!(confined_under_root(&link, &root), None);
    }

    #[test]
    fn staging_target_accepts_the_staging_directory_of_the_torrent() {
        let root = temp_root();
        let torrent_id = Uuid::new_v4();
        let staging = root.path().join(format!("sl-{torrent_id}"));
        std::fs::create_dir(&staging).unwrap();
        let staging = canonical(&staging);

        assert_eq!(staging_target(&staging, torrent_id), Some(staging));
    }

    #[test]
    fn staging_target_rejects_another_directory_name() {
        let root = temp_root();
        let torrent_id = Uuid::new_v4();
        let other = root.path().join(format!("sl-{}", Uuid::new_v4()));
        std::fs::create_dir(&other).unwrap();

        assert_eq!(staging_target(&other, torrent_id), None);
        assert_eq!(staging_target(root.path(), torrent_id), None);
    }

    #[test]
    fn staging_target_rejects_a_regular_file() {
        let root = temp_root();
        let torrent_id = Uuid::new_v4();
        let file = root.path().join(format!("sl-{torrent_id}"));
        std::fs::write(&file, b"x").unwrap();

        assert_eq!(staging_target(&file, torrent_id), None);
    }

    #[cfg(unix)]
    #[test]
    fn staging_target_rejects_a_symlink_named_like_the_staging_directory() {
        let root = temp_root();
        let torrent_id = Uuid::new_v4();
        let outside = temp_root().keep();
        let link = root.path().join(format!("sl-{torrent_id}"));
        std::os::unix::fs::symlink(&outside, &link).unwrap();

        assert_eq!(staging_target(&link, torrent_id), None);
    }
}
