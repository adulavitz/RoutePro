// src-tauri/src/chart_catalog_api.rs
// The IPC surface of the chart catalog: five commands and one shared event.
//
// Thin on purpose — every rule lives in `chart_manifest.rs` (validation), `chart_catalog.rs`
// (filtering + dry-run plan), `chart_acquire.rs` (source resolution + verification) and
// `chart_store.rs` (the transaction + rename).  What this module adds is the transport contract:
//
//   * **No path from the webview except the picked manifest.**  `import_chart_catalog` takes the
//     absolute path `pickFile` returned and re-validates it through `file_ops::absolute_path`;
//     every other command names records by `entry_id` / `archive_id`.
//
//   * **Heavy work runs off the responding thread.**  All five commands are `async` and do their
//     file/database work in `spawn_blocking`, so a catalog copy cannot stall a map pan.
//
//   * **`chart:changed` is emitted once per state change**, with the same composed status
//     `chart_api.rs` broadcasts — one record shape for every window.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

use tauri::{AppHandle, Emitter, State};

use crate::chart_api;
use crate::chart_backdrop::ChartBackdrop;
use crate::chart_catalog::{
    ChartCatalogFilter, ChartCatalogSummary, ChartCatalogView, ChartInstallOutcome, ChartInstallPlan,
};
use crate::chart_convert::{
    self, ChartConversionFailure, ChartConversionOutcome, ChartConversionProgress,
    ChartConvertedEntry, ConversionPlanItem,
};
use crate::chart_download::{ChartDownloadProgress, ChartJobs};
use crate::chart_store::{ChartStore, InstallJob};
use crate::{chart_api::CHART_EVENT, file_ops};

/// Emitted for every download/install progress sample and phase change.
pub const CHART_DOWNLOAD_EVENT: &str = "chart:download-progress";

/// The filtered catalog view.  `staleAfterDays` comes from the persisted preference; a caller
/// that omits it gets the default threshold (the same value `AppSettings::default()` carries).
#[tauri::command]
pub async fn get_chart_catalog(
    state: State<'_, Arc<ChartStore>>,
    filter: Option<ChartCatalogFilter>,
    stale_after_days: Option<i64>,
) -> Result<ChartCatalogView, String> {
    let store = Arc::clone(&state);
    let filter = filter.unwrap_or_default();
    let threshold = stale_after_days.unwrap_or(crate::settings::STALE_DAYS_DEFAULT);
    tauri::async_runtime::spawn_blocking(move || store.catalog_view(&filter, threshold))
        .await
        .map_err(|err| format!("the chart catalog task failed ({err})"))?
}

/// Imports (replaces) the catalog from a local manifest file picked by the operator.
#[tauri::command]
pub async fn import_chart_catalog(
    state: State<'_, Arc<ChartStore>>,
    path: String,
) -> Result<ChartCatalogSummary, String> {
    let manifest = file_ops::absolute_path(&path)?;
    let store = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || store.import_catalog(&manifest))
        .await
        .map_err(|err| format!("the catalog import task failed ({err})"))?
}

/// Refreshes one catalog source from its adapter feed (e.g. NOAA ENC) — explicit, one-shot.
#[tauri::command]
pub async fn refresh_chart_catalog_source(
    state: State<'_, Arc<ChartStore>>,
    source_id: String,
) -> Result<ChartCatalogSummary, String> {
    let store = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || store.refresh_catalog_source(&source_id))
        .await
        .map_err(|err| format!("the catalog refresh task failed ({err})"))?
}

/// The dry-run summary for a selection — writes nothing.
#[tauri::command]
pub async fn preview_chart_catalog_install(
    state: State<'_, Arc<ChartStore>>,
    entry_ids: Vec<String>,
) -> Result<ChartInstallPlan, String> {
    let store = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || store.plan_catalog_install(&entry_ids))
        .await
        .map_err(|err| format!("the catalog preview task failed ({err})"))?
}

/// Installs the selected catalog entries, emitting `chart:download-progress` events and honouring
/// `cancel_chart_install(job_id)`.  Broadcasts `chart:changed` when anything installed.
#[tauri::command]
pub async fn install_chart_catalog_entries(
    app: AppHandle,
    state: State<'_, Arc<ChartStore>>,
    backdrop: State<'_, Arc<ChartBackdrop>>,
    jobs: State<'_, Arc<ChartJobs>>,
    entry_ids: Vec<String>,
    job_id: String,
) -> Result<ChartInstallOutcome, String> {
    let store = Arc::clone(&state);
    let jobs_handle = Arc::clone(jobs.inner());
    let cancel = jobs_handle.begin(&job_id)?;
    let task_store = Arc::clone(&store);
    let task_job_id = job_id.clone();
    let task_app = app.clone();
    let task = tauri::async_runtime::spawn_blocking(move || {
        let emit = move |progress: ChartDownloadProgress| {
            if let Err(err) = task_app.emit(CHART_DOWNLOAD_EVENT, &progress) {
                log::warn!("chart: the download progress broadcast failed ({err})");
            }
        };
        let job = InstallJob {
            job_id: &task_job_id,
            cancel: &cancel,
            emit: &emit,
        };
        task_store.install_catalog_entries(&entry_ids, &job)
    })
    .await
    .map_err(|err| format!("the catalog install task failed ({err})"));
    jobs_handle.finish(&job_id);
    let outcome = task??;

    if !outcome.installed.is_empty() {
        let status = chart_api::composed_status(&store, backdrop.inner());
        if let Err(err) = app.emit(CHART_EVENT, &status) {
            log::warn!("chart: the chart:changed broadcast failed ({err})");
        }
    }
    Ok(outcome)
}

/// Requests cancellation of the running install job with this id; returns whether it was active.
#[tauri::command]
pub async fn cancel_chart_install(
    jobs: State<'_, Arc<ChartJobs>>,
    job_id: String,
) -> Result<bool, String> {
    jobs.cancel(&job_id)
}

/// Entry ids with a conversion job in flight, mapped to the job that owns them.  Two jobs must
/// never run the converter for the same entry at once: both would write the same converted-inbox
/// key and could publish one run's output beside the other's receipt.
fn active_conversions() -> &'static Mutex<HashMap<String, String>> {
    static ACTIVE: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    ACTIVE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// One conversion job's claim on its entry ids; dropping it releases every claim it holds.
#[derive(Debug)]
struct ConversionClaims {
    job_id: String,
    entry_ids: Vec<String>,
}

impl ConversionClaims {
    /// Claims every entry id for `job_id`, refusing the whole job when any entry is already held
    /// by a different job (no partial claim is left behind on refusal).
    fn acquire(job_id: &str, entry_ids: &[String]) -> Result<Self, String> {
        let mut active = active_conversions()
            .lock()
            .map_err(|_| "the chart conversion registry is unavailable".to_string())?;
        let mut claimed: Vec<String> = Vec::new();
        for entry_id in entry_ids {
            if claimed.contains(entry_id) {
                continue;
            }
            if let Some(owner) = active.get(entry_id) {
                if owner != job_id {
                    return Err(format!(
                        "a conversion for {entry_id} is already running in job {owner} — cancel it or wait for it to finish"
                    ));
                }
            }
            claimed.push(entry_id.clone());
        }
        for entry_id in &claimed {
            active.insert(entry_id.clone(), job_id.to_string());
        }
        Ok(Self {
            job_id: job_id.to_string(),
            entry_ids: claimed,
        })
    }
}

impl Drop for ConversionClaims {
    fn drop(&mut self) {
        if let Ok(mut active) = active_conversions().lock() {
            for entry_id in &self.entry_ids {
                if active.get(entry_id).map(String::as_str) == Some(self.job_id.as_str()) {
                    active.remove(entry_id);
                }
            }
        }
    }
}

/// Converts the selected downloaded NOAA ENC bundles through `scripts/chart-pipeline/convert-enc.mjs`
/// (explicit argv, no shell), emitting job-scoped stdout/stderr lines, exit status and receipt
/// verification results on `chart:conversion-progress`.  The job id is registered in the same
/// `ChartJobs` registry as downloads, so `cancel_chart_conversion` is job-scoped too, and each
/// entry id is claimed for the duration of the job so a second job cannot convert it concurrently.
#[tauri::command]
pub async fn convert_chart_bundles(
    app: AppHandle,
    state: State<'_, Arc<ChartStore>>,
    jobs: State<'_, Arc<ChartJobs>>,
    entry_ids: Vec<String>,
    job_id: String,
) -> Result<ChartConversionOutcome, String> {
    let jobs_handle = Arc::clone(jobs.inner());
    let cancel = jobs_handle.begin(&job_id)?;
    let claims = match ConversionClaims::acquire(&job_id, &entry_ids) {
        Ok(claims) => claims,
        Err(reason) => {
            jobs_handle.finish(&job_id);
            return Err(reason);
        }
    };
    let task_store = Arc::clone(&state);
    let task_job_id = job_id.clone();
    let task_app = app.clone();
    let task = tauri::async_runtime::spawn_blocking(move || {
        let emit = move |progress: ChartConversionProgress| {
            if let Err(err) =
                task_app.emit(chart_convert::CHART_CONVERSION_EVENT, &progress)
            {
                log::warn!("chart: the conversion progress broadcast failed ({err})");
            }
        };
        let plan = task_store.conversion_plan(&entry_ids)?;
        let entry_count = plan.len();
        let mut outcome = ChartConversionOutcome {
            job_id: task_job_id.clone(),
            converted: Vec::new(),
            failed: Vec::new(),
            cancelled: Vec::new(),
        };
        for (index, item) in plan.into_iter().enumerate() {
            match item {
                ConversionPlanItem::Blocked {
                    entry_id,
                    title,
                    reason,
                } => {
                    let mut event = chart_convert::job_event(
                        &task_job_id,
                        Some(&entry_id),
                        "failed",
                        index,
                        entry_count,
                    );
                    event.line = Some(reason.clone());
                    emit(event);
                    outcome.failed.push(ChartConversionFailure {
                        entry_id,
                        title,
                        reason,
                    });
                }
                ConversionPlanItem::Ready(target) => {
                    let entry_id = target.entry.entry_id.clone();
                    let title = target.entry.title.clone();
                    if cancel.is_cancelled() {
                        let mut event = chart_convert::job_event(
                            &task_job_id,
                            Some(&entry_id),
                            "cancelled",
                            index,
                            entry_count,
                        );
                        event.line = Some("cancelled by operator".to_string());
                        emit(event);
                        outcome.cancelled.push(ChartConversionFailure {
                            entry_id,
                            title,
                            reason: "cancelled by operator".to_string(),
                        });
                        continue;
                    }
                    match chart_convert::run_conversion(
                        &target,
                        &task_job_id,
                        index,
                        entry_count,
                        &cancel,
                        &emit,
                    ) {
                        chart_convert::ConversionRunResult::Converted => {
                            outcome.converted.push(ChartConvertedEntry {
                                entry_id,
                                title,
                                verified: true,
                            });
                        }
                        chart_convert::ConversionRunResult::Failed(reason) => {
                            outcome.failed.push(ChartConversionFailure {
                                entry_id,
                                title,
                                reason,
                            });
                        }
                        chart_convert::ConversionRunResult::Cancelled => {
                            outcome.cancelled.push(ChartConversionFailure {
                                entry_id,
                                title,
                                reason: "cancelled by operator".to_string(),
                            });
                        }
                    }
                }
            }
        }
        Ok::<ChartConversionOutcome, String>(outcome)
    })
    .await
    .map_err(|err| format!("the chart conversion task failed ({err})"));
    jobs_handle.finish(&job_id);
    drop(claims);
    task?
}

/// Requests cancellation of the running conversion job with this id.
#[tauri::command]
pub async fn cancel_chart_conversion(
    jobs: State<'_, Arc<ChartJobs>>,
    job_id: String,
) -> Result<bool, String> {
    jobs.cancel(&job_id)
}

/// Switches the active archive to an installed one by id — never a path.
#[tauri::command]
pub async fn activate_installed_chart(
    app: AppHandle,
    state: State<'_, Arc<ChartStore>>,
    backdrop: State<'_, Arc<ChartBackdrop>>,
    archive_id: String,
) -> Result<crate::chart::ChartArchiveInfo, String> {
    let store = Arc::clone(&state);
    let task_store = Arc::clone(&store);
    let info = tauri::async_runtime::spawn_blocking(move || task_store.activate_installed(&archive_id))
        .await
        .map_err(|err| format!("the chart activation task failed ({err})"))??;

    let status = chart_api::composed_status(&store, backdrop.inner());
    if let Err(err) = app.emit(CHART_EVENT, &status) {
        log::warn!("chart: the chart:changed broadcast failed ({err})");
    }
    Ok(info)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn conversion_refuses_a_second_job_for_an_entry_already_in_flight() {
        let entries = vec!["noaa-enc:TESTCLAIMA".to_string()];
        let first = ConversionClaims::acquire("conv-claim-a", &entries).expect("first claim");
        let err = ConversionClaims::acquire("conv-claim-b", &entries)
            .expect_err("a second job must be refused while the entry is in flight");
        assert!(err.contains("already running"), "{err}");
        assert!(err.contains("noaa-enc:TESTCLAIMA"), "{err}");

        // Another entry is independent of the claim.
        let other = vec!["noaa-enc:TESTCLAIMB".to_string()];
        let independent =
            ConversionClaims::acquire("conv-claim-c", &other).expect("unrelated entry allowed");
        assert!(ConversionClaims::acquire("conv-claim-c", &entries).is_err());

        // Releasing the first job frees the entry for a new job.
        drop(first);
        let second = ConversionClaims::acquire("conv-claim-b", &entries).expect("released");
        drop(second);
        drop(independent);
    }
}
