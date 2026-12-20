// src-tauri/src/chart_convert.rs
// Backend-driven S-57 bundle conversion: runs the existing chart pipeline
// (`scripts/chart-pipeline/convert-enc.mjs`) as a separate Node process with an explicit argv (never
// a shell), streams stdout/stderr lines as job-scoped events, and verifies the written receipt +
// PMTiles against the requested catalog entry and revision before reporting success.
//
// The converter itself is unchanged: it still reads the extracted NOAA bundle through GDAL and
// writes `<charts>/converted/<key>.pmtiles` + `<key>.json`.  This module only orchestrates it and
// never computes conversion arithmetic itself (Rule 12).

use std::ffi::OsString;
use std::fs;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::chart_acquire;
use crate::chart_download::CancelFlag;
use crate::chart_inventory::CatalogEntryRow;
use crate::chart_source::{converted_inbox, entry_key, safe_component};

/// Emitted for every conversion log line, phase, exit status and receipt verification result.
pub const CHART_CONVERSION_EVENT: &str = "chart:conversion-progress";
/// How often the runner checks the cancel flag while waiting on converter output.
const CANCEL_POLL: Duration = Duration::from_millis(100);
/// A converter that has produced no stdout/stderr for this long gets one non-fatal stall warning.
const STALL_IDLE: Duration = Duration::from_secs(60);
/// Heartbeat cadence for the per-cell elapsed/idle sample — the UI never polls.
const HEARTBEAT_INTERVAL: Duration = Duration::from_secs(1);
/// Env var for the optional per-cell safety timeout in seconds (unset/0 disables).
pub const CONVERSION_TIMEOUT_ENV: &str = "TMT_CONVERT_TIMEOUT_SECS";

/// One job-scoped conversion event (mirrored in `src/types.ts`).
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ChartConversionProgress {
    pub job_id: String,
    pub entry_id: String,
    /// `starting` | `stdout` | `stderr` | `heartbeat` | `stall` | `timeout` | `exit` | `receipt` |
    /// `done` | `failed` | `cancelled`
    pub phase: String,
    pub entry_index: usize,
    pub entry_count: usize,
    /// `stdout` or `stderr` for line events.
    pub stream: Option<String>,
    /// One raw output line (stdout/stderr) or a runner message.
    pub line: Option<String>,
    /// Process exit code for the `exit` event (None when signalled).
    pub exit_code: Option<i32>,
    /// Receipt + PMTiles verification result for the `receipt` event.
    pub receipt_ok: Option<bool>,
    pub receipt_reason: Option<String>,
    /// Seconds since this entry's converter process started (heartbeat / stall / timeout events).
    pub elapsed_secs: Option<u64>,
    /// Seconds since the last stdout/stderr line (heartbeat / stall events).
    pub idle_secs: Option<u64>,
}

/// One entry that converted and whose receipt + PMTiles were verified.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ChartConvertedEntry {
    pub entry_id: String,
    pub title: String,
    pub verified: bool,
}

/// One entry that could not be converted (or was cancelled).
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ChartConversionFailure {
    pub entry_id: String,
    pub title: String,
    pub reason: String,
}

/// The result of one conversion job.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ChartConversionOutcome {
    pub job_id: String,
    pub converted: Vec<ChartConvertedEntry>,
    pub failed: Vec<ChartConversionFailure>,
    pub cancelled: Vec<ChartConversionFailure>,
}

/// One ready conversion target: the downloaded bundle, the converter entry identity, and the
/// Rust-composed converted-inbox paths.
#[derive(Clone, Debug, PartialEq)]
pub struct ConversionTarget {
    pub charts_root: PathBuf,
    pub entry: CatalogEntryRow,
    pub cell: String,
    pub revision: String,
    pub bundle_dir: PathBuf,
    pub archive_path: PathBuf,
    pub receipt_path: PathBuf,
}

/// One selected entry's conversion plan item.
#[derive(Clone, Debug, PartialEq)]
pub enum ConversionPlanItem {
    Ready(ConversionTarget),
    Blocked {
        entry_id: String,
        title: String,
        reason: String,
    },
}

/// What one `run_conversion` invocation produced.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ConversionRunResult {
    Converted,
    Failed(String),
    Cancelled,
}

/// Builds a job-scoped event record (job id always carried so the UI can ignore other jobs).
pub fn job_event(
    job_id: &str,
    entry_id: Option<&str>,
    phase: &str,
    entry_index: usize,
    entry_count: usize,
) -> ChartConversionProgress {
    ChartConversionProgress {
        job_id: job_id.to_string(),
        entry_id: entry_id.unwrap_or("").to_string(),
        phase: phase.to_string(),
        entry_index,
        entry_count,
        stream: None,
        line: None,
        exit_code: None,
        receipt_ok: None,
        receipt_reason: None,
        elapsed_secs: None,
        idle_secs: None,
    }
}

/// Parses a `TMT_CONVERT_TIMEOUT_SECS` value: a positive integer enables the per-cell safety
/// timeout; `0`, empty or absent leaves it disabled.  Pure so the boundary is unit-tested.
pub fn parse_timeout_override(raw: Option<&str>) -> Option<Duration> {
    let trimmed = raw?.trim();
    if trimmed.is_empty() {
        return None;
    }
    match trimmed.parse::<u64>() {
        Ok(0) => None,
        Ok(secs) => Some(Duration::from_secs(secs)),
        Err(_) => None,
    }
}

/// The optional per-cell safety timeout — disabled by default, enabled only by a positive
/// `TMT_CONVERT_TIMEOUT_SECS`.  A malformed value is recorded and leaves the timeout off.
pub fn conversion_timeout() -> Option<Duration> {
    let raw = std::env::var(CONVERSION_TIMEOUT_ENV).ok()?;
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed == "0" {
        return None;
    }
    match trimmed.parse::<u64>() {
        Ok(secs) if secs > 0 => Some(Duration::from_secs(secs)),
        _ => {
            log::warn!(
                "chart: {CONVERSION_TIMEOUT_ENV}=\"{raw}\" is not a positive integer — the conversion safety timeout stays disabled"
            );
            None
        }
    }
}

/// What one watchdog poll tick decided for the running converter.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum WatchdogAction {
    None,
    Stall,
    Timeout,
}

/// One poll tick's watchdog decision: the safety timeout wins, then a single non-fatal stall
/// warning per idle streak (a resume clears `stall_reported`).  Pure so the boundaries are tested.
fn watchdog_action(
    elapsed: Duration,
    idle: Duration,
    stall_reported: bool,
    timeout: Option<Duration>,
) -> WatchdogAction {
    if let Some(limit) = timeout {
        if elapsed >= limit {
            return WatchdogAction::Timeout;
        }
    }
    if idle >= STALL_IDLE && !stall_reported {
        return WatchdogAction::Stall;
    }
    WatchdogAction::None
}

/// A runner event carrying the per-cell elapsed and idle seconds (heartbeat / stall / timeout).
fn timing_event(
    base: &dyn Fn(&str) -> ChartConversionProgress,
    phase: &str,
    elapsed: Duration,
    idle: Duration,
) -> ChartConversionProgress {
    let mut event = base(phase);
    event.elapsed_secs = Some(elapsed.as_secs());
    event.idle_secs = Some(idle.as_secs());
    event
}

/// Resolves the downloaded bundle and the converted-inbox paths for one NOAA ENC catalog entry.
///
/// Pure over the charts root + entry row; the bundle directory must already exist.
pub fn conversion_target(
    charts_root: &Path,
    entry: &CatalogEntryRow,
) -> Result<ConversionTarget, String> {
    if entry.source_kind != "noaa-enc" || entry.payload_form != "s57-enc-zip" {
        return Err(format!(
            "entry {} is not a NOAA ENC S-57 bundle (source \"{}\", payload form \"{}\")",
            entry.entry_id, entry.source_kind, entry.payload_form
        ));
    }
    let cell = entry
        .entry_id
        .strip_prefix("noaa-enc:")
        .ok_or_else(|| format!("entry {} is not a NOAA ENC cell id", entry.entry_id))?;
    let cell_component = safe_component(cell)?;
    let revision_label = if entry.source_revision.trim().is_empty() {
        "unversioned"
    } else {
        entry.source_revision.trim()
    };
    let revision_component = safe_component(revision_label)?;
    let bundle_dir = charts_root
        .join("sources")
        .join("noaa")
        .join(&cell_component)
        .join(&revision_component);
    if !bundle_dir.is_dir() {
        return Err(format!(
            "no downloaded S-57 bundle for {} at revision {revision_label} — download the bundle first",
            entry.entry_id
        ));
    }
    if !bundle_dir.join("ENC_ROOT").join(cell).is_dir() {
        return Err(format!(
            "the downloaded bundle for {} has no ENC_ROOT/{cell} folder — download it again",
            entry.entry_id
        ));
    }
    let key = entry_key(&entry.entry_id)?;
    let inbox = converted_inbox(charts_root);
    Ok(ConversionTarget {
        charts_root: charts_root.to_path_buf(),
        entry: entry.clone(),
        cell: cell.to_string(),
        revision: entry.source_revision.trim().to_string(),
        bundle_dir,
        archive_path: inbox.join(format!("{key}.pmtiles")),
        receipt_path: inbox.join(format!("{key}.json")),
    })
}

/// The Node executable to use (override with `TMT_NODE`; default `node` on PATH).
pub fn resolve_node() -> OsString {
    std::env::var_os("TMT_NODE")
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| OsString::from("node"))
}

/// Locates `scripts/chart-pipeline/convert-enc.mjs`: explicit override, repo cwd, the compile-time
/// repository root (dev), then the executable's own folder / resources (packaged side-by-side).
pub fn resolve_conversion_script() -> Result<PathBuf, String> {
    if let Some(override_path) = std::env::var_os("TMT_CONVERT_ENC_SCRIPT") {
        if !override_path.is_empty() {
            let path = PathBuf::from(override_path);
            if path.is_file() {
                return Ok(path);
            }
            return Err(format!(
                "TMT_CONVERT_ENC_SCRIPT points at {} which is not a file",
                path.display()
            ));
        }
    }
    let relative = Path::new("scripts")
        .join("chart-pipeline")
        .join("convert-enc.mjs");
    let mut candidates: Vec<PathBuf> = Vec::new();
    // Development may run from the repository or any cwd; a release build trusts only the
    // executable's own folder / resources, so an operator-controlled "Start in" directory can
    // never inject a converter script and no build-machine path is compiled into the binary.
    #[cfg(debug_assertions)]
    {
        if let Ok(cwd) = std::env::current_dir() {
            candidates.push(cwd.join(&relative));
        }
        if let Some(repo_root) = Path::new(env!("CARGO_MANIFEST_DIR")).parent() {
            candidates.push(repo_root.join(&relative));
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join(&relative));
            candidates.push(dir.join("resources").join(&relative));
        }
    }
    candidates
        .into_iter()
        .find(|path| path.is_file())
        .ok_or_else(|| {
            "the chart conversion script scripts/chart-pipeline/convert-enc.mjs was not found — \
             set TMT_CONVERT_ENC_SCRIPT to its path (the converter needs Node, GDAL and pmtiles)"
                .to_string()
        })
}

/// One conversion command: the program and its explicit argv (never a shell string).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ConversionCommand {
    pub program: OsString,
    pub args: Vec<OsString>,
}

/// The explicit argv passed to Node (the script path is argv[1]).  Every dynamic value is its own
/// argument — no shell, no interpolation.
pub fn conversion_args(
    target: &ConversionTarget,
    script: &Path,
    scratch_dir: &Path,
) -> Vec<OsString> {
    let name = {
        let title = target.entry.title.trim();
        if title.is_empty() {
            target.cell.clone()
        } else {
            title.to_string()
        }
    };
    vec![
        script.as_os_str().to_os_string(),
        OsString::from("--cells"),
        OsString::from(&target.cell),
        OsString::from("--bundle"),
        target.bundle_dir.as_os_str().to_os_string(),
        OsString::from("--out"),
        target.archive_path.as_os_str().to_os_string(),
        OsString::from("--name"),
        OsString::from(name),
        OsString::from("--entry-id"),
        OsString::from(&target.entry.entry_id),
        OsString::from("--revision"),
        OsString::from(&target.revision),
        OsString::from("--receipt-out"),
        target.receipt_path.as_os_str().to_os_string(),
        OsString::from("--scratch"),
        scratch_dir.as_os_str().to_os_string(),
    ]
}

/// Builds the Node command for one conversion target (script resolved and validated here).
pub fn build_conversion_command(
    target: &ConversionTarget,
    scratch_dir: &Path,
) -> Result<ConversionCommand, String> {
    let script = resolve_conversion_script()?;
    Ok(ConversionCommand {
        program: resolve_node(),
        args: conversion_args(target, &script, scratch_dir),
    })
}

/// Verifies the converted `.pmtiles` + receipt against the requested entry and revision.
pub fn verify_converted(charts_root: &Path, entry: &CatalogEntryRow) -> Result<PathBuf, String> {
    chart_acquire::resolve_converted_archive(charts_root, entry).map(|(path, _receipt)| path)
}

fn cleanup_scratch(path: &Path) {
    if path.as_os_str().is_empty() || !path.exists() {
        return;
    }
    match fs::remove_dir_all(path) {
        Ok(()) => log::debug!("chart: removed conversion scratch {}", path.display()),
        Err(err) => log::warn!(
            "chart: conversion scratch {} could not be removed ({err})",
            path.display()
        ),
    }
}

/// Sweeps every abandoned `.staging/convert-<job>-*` folder for one conversion job (cancel /
/// timeout teardown).  Only this job's prefix is touched — another running job's staging is left
/// alone — and every removal is recorded (Rule 8).
fn cleanup_job_staging(charts_root: &Path, job_id: &str) {
    let job_tag = match safe_component(job_id) {
        Ok(value) => value,
        Err(_) => return,
    };
    let prefix = format!("convert-{job_tag}-");
    let staging = charts_root.join(".staging");
    let entries = match fs::read_dir(&staging) {
        Ok(entries) => entries,
        Err(_) => return,
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if !name.starts_with(&prefix) {
            continue;
        }
        let path = entry.path();
        match fs::remove_dir_all(&path) {
            Ok(()) => log::debug!("chart: removed abandoned conversion staging {}", path.display()),
            Err(err) => log::warn!(
                "chart: abandoned conversion staging {} could not be removed ({err})",
                path.display()
            ),
        }
    }
}

/// Terminates a converter child and its process tree (a killed Node process can leave GDAL or
/// pmtiles grandchildren holding the pipes), then reaps it.  On Windows the tree is ended with
/// `taskkill /T` by explicit argv — never through a shell; elsewhere the child is killed directly.
fn terminate_child(child: &mut std::process::Child, job_id: &str) {
    let pid = child.id();
    #[cfg(windows)]
    {
        match Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
        {
            Ok(status) if status.success() => {}
            Ok(_) => log::debug!(
                "chart: taskkill reported the converter tree for job {job_id} (pid {pid}) already gone"
            ),
            Err(err) => log::warn!(
                "chart: the converter process tree for job {job_id} (pid {pid}) could not be terminated with taskkill ({err})"
            ),
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (pid, job_id);
    }
    match child.try_wait() {
        Ok(None) => {
            if let Err(err) = child.kill() {
                log::warn!("chart: the converter process could not be killed ({err})");
            }
        }
        Ok(Some(_)) => {}
        Err(err) => {
            log::warn!("chart: the converter process state could not be read before kill ({err})");
        }
    }
    if let Err(err) = child.wait() {
        log::warn!("chart: the converter process could not be reaped ({err})");
    }
}

/// The `.prev` sibling a previous converted file is moved to while a new one is published.
fn backup_path(path: &Path) -> PathBuf {
    let mut name = path.as_os_str().to_os_string();
    name.push(".prev");
    PathBuf::from(name)
}

/// Moves an existing converted file aside so a publish can be rolled back; `false` when absent.
/// A directory where a converted file belongs is refused rather than renamed away.
fn move_aside(path: &Path, backup: &Path) -> Result<bool, String> {
    if !path.exists() {
        return Ok(false);
    }
    if path.is_dir() {
        return Err(format!(
            "the converted inbox entry {} is a directory, not a file — refusing to publish over it",
            path.display()
        ));
    }
    fs::rename(path, backup).map_err(|err| {
        format!(
            "the previous converted file {} could not be moved aside to {} ({err})",
            path.display(),
            backup.display()
        )
    })?;
    Ok(true)
}

/// Puts a moved-aside previous file back; a failed restore is logged, never hidden.
fn restore_previous(backup: &Path, path: &Path, moved: bool) {
    if !moved {
        return;
    }
    if let Err(err) = fs::rename(backup, path) {
        log::warn!(
            "chart: the previous converted file {} could not be restored from {} ({err})",
            path.display(),
            backup.display()
        );
    }
}

/// Removes a superseded backup after a successful publish (best effort, logged).
fn discard_backup(backup: &Path) {
    if !backup.exists() {
        return;
    }
    if let Err(err) = fs::remove_file(backup) {
        log::warn!(
            "chart: the superseded converted file {} could not be removed ({err})",
            backup.display()
        );
    }
}

/// Renames the staged pair into the inbox with the previous pair backed up first.  A failure at
/// either rename withdraws whatever was just published and moves the previous files back, so the
/// inbox never holds a new archive beside an old receipt.
fn publish_pair(
    archive_path: &Path,
    receipt_path: &Path,
    staged_archive: &Path,
    staged_receipt: &Path,
) -> Result<(), String> {
    let archive_backup = backup_path(archive_path);
    let receipt_backup = backup_path(receipt_path);
    let moved_archive = move_aside(archive_path, &archive_backup)?;
    let moved_receipt = match move_aside(receipt_path, &receipt_backup) {
        Ok(moved) => moved,
        Err(reason) => {
            restore_previous(&archive_backup, archive_path, moved_archive);
            return Err(reason);
        }
    };
    if let Err(err) = fs::rename(staged_archive, archive_path) {
        let reason = format!(
            "the verified archive could not be published to {} ({err})",
            archive_path.display()
        );
        restore_previous(&archive_backup, archive_path, moved_archive);
        restore_previous(&receipt_backup, receipt_path, moved_receipt);
        return Err(reason);
    }
    if let Err(err) = fs::rename(staged_receipt, receipt_path) {
        let reason = format!(
            "the verified receipt could not be published to {} ({err})",
            receipt_path.display()
        );
        // The archive was already published — withdraw it before restoring the previous pair.
        if let Err(remove_err) = fs::remove_file(archive_path) {
            log::warn!(
                "chart: the unpublished archive {} could not be removed ({remove_err})",
                archive_path.display()
            );
        }
        restore_previous(&archive_backup, archive_path, moved_archive);
        restore_previous(&receipt_backup, receipt_path, moved_receipt);
        return Err(reason);
    }
    discard_backup(&archive_backup);
    discard_backup(&receipt_backup);
    Ok(())
}

/// Publishes one verified staged conversion into the converted inbox.
///
/// The staged receipt is validated against the catalog entry and the staged archive is re-hashed
/// before anything in the inbox changes.  The previous inbox pair (if any) is moved aside while
/// the verified pair is renamed in: if either rename fails, the published file is withdrawn and
/// the previous pair is restored, so the inbox holds either the new pair, the previous pair, or
/// nothing — never a new archive beside an old receipt.  All renames stay within the charts root.
pub fn publish_converted(
    target: &ConversionTarget,
    staged_archive: &Path,
    staged_receipt: &Path,
) -> Result<(), String> {
    let receipt = chart_acquire::read_receipt(staged_receipt)?;
    chart_acquire::validate_receipt(&receipt, &target.entry)?;
    if !staged_archive.is_file() {
        return Err(format!(
            "the converter wrote no archive at {} — the previous converted pair is unchanged",
            staged_archive.display()
        ));
    }
    chart_acquire::verify_payload(
        staged_archive,
        &receipt.archive_sha256,
        Some(receipt.archive_bytes),
    )?;
    if let Some(parent) = target.archive_path.parent() {
        fs::create_dir_all(parent).map_err(|err| {
            format!(
                "the converted inbox {} could not be created ({err})",
                parent.display()
            )
        })?;
    }
    publish_pair(
        &target.archive_path,
        &target.receipt_path,
        staged_archive,
        staged_receipt,
    )
}

/// Forwards one converter pipe to the event channel: one lossy UTF-8 line per sample, and a
/// recorded reason when the stream itself fails (a read error is never silently truncated).
fn spawn_stream_reader<R: Read + Send + 'static>(
    pipe: R,
    stream: &'static str,
    tx: mpsc::Sender<(String, String)>,
) -> thread::JoinHandle<()> {
    thread::spawn(move || {
        let mut reader = BufReader::new(pipe);
        let mut buffer: Vec<u8> = Vec::new();
        loop {
            buffer.clear();
            match reader.read_until(b'\n', &mut buffer) {
                Ok(0) => break,
                Ok(_) => {
                    let decoded = String::from_utf8_lossy(&buffer);
                    let line = decoded
                        .trim_end_matches(|ch| ch == '\r' || ch == '\n')
                        .to_string();
                    if tx.send((stream.to_string(), line)).is_err() {
                        break;
                    }
                }
                Err(err) => {
                    log::warn!("chart: the converter {stream} stream could not be read ({err})");
                    break;
                }
            }
        }
    })
}

fn emit_failure(
    base: &dyn Fn(&str) -> ChartConversionProgress,
    emit: &dyn Fn(ChartConversionProgress),
    reason: String,
    scratch: &Path,
) -> ConversionRunResult {
    let mut event = base("failed");
    event.line = Some(reason.clone());
    emit(event);
    cleanup_scratch(scratch);
    ConversionRunResult::Failed(reason)
}

/// Runs the converter for one target: streams stdout/stderr lines, enforces cancellation, then
/// verifies the staged receipt + PMTiles and publishes them into the converted inbox.  The inbox
/// pair from any previous run is untouched until this run has verified (Rule 11 §6: either both
/// agree, or the previous pair stands).
pub fn run_conversion(
    target: &ConversionTarget,
    job_id: &str,
    entry_index: usize,
    entry_count: usize,
    cancel: &CancelFlag,
    emit: &dyn Fn(ChartConversionProgress),
) -> ConversionRunResult {
    let entry_id = target.entry.entry_id.as_str();
    let base = |phase: &str| job_event(job_id, Some(entry_id), phase, entry_index, entry_count);
    emit(base("starting"));
    if cancel.is_cancelled() {
        emit(base("cancelled"));
        return ConversionRunResult::Cancelled;
    }
    let job_tag = match safe_component(job_id) {
        Ok(value) => value,
        Err(err) => return emit_failure(&base, emit, err, Path::new("")),
    };
    let scratch_dir = target
        .charts_root
        .join(".staging")
        .join(format!("convert-{job_tag}-{entry_index}"));
    cleanup_scratch(&scratch_dir);
    if let Err(err) = fs::create_dir_all(&scratch_dir) {
        let reason = format!(
            "the conversion staging folder {} could not be created ({err})",
            scratch_dir.display()
        );
        return emit_failure(&base, emit, reason, &scratch_dir);
    }
    // The converter writes into staging only; the inbox is touched after verification.
    let staged_archive = scratch_dir.join("out.pmtiles");
    let staged_receipt = scratch_dir.join("out.json");
    let mut staged_target = target.clone();
    staged_target.archive_path = staged_archive.clone();
    staged_target.receipt_path = staged_receipt.clone();
    let command = match build_conversion_command(&staged_target, &scratch_dir) {
        Ok(value) => value,
        Err(reason) => return emit_failure(&base, emit, reason, &scratch_dir),
    };
    let mut child = match Command::new(&command.program)
        .args(&command.args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
    {
        Ok(child) => child,
        Err(err) => {
            let reason = format!(
                "the converter could not be started ({err}) — install Node and make GDAL + the \
                 pmtiles CLI available via PATH or .tools"
            );
            return emit_failure(&base, emit, reason, &scratch_dir);
        }
    };
    let (tx, rx) = mpsc::channel::<(String, String)>();
    let stdout_reader = child
        .stdout
        .take()
        .map(|pipe| spawn_stream_reader(pipe, "stdout", tx.clone()));
    let stderr_reader = child
        .stderr
        .take()
        .map(|pipe| spawn_stream_reader(pipe, "stderr", tx.clone()));
    drop(tx);

    let cell_started = Instant::now();
    let mut last_output = Instant::now();
    let mut last_heartbeat = Instant::now();
    let mut stall_reported = false;
    let timeout = conversion_timeout();
    let mut exit_status = None;
    let mut cancelled = false;
    let mut timed_out: Option<String> = None;
    loop {
        if cancel.is_cancelled() {
            terminate_child(&mut child, job_id);
            cancelled = true;
            break;
        }
        let watchdog = watchdog_action(
            cell_started.elapsed(),
            last_output.elapsed(),
            stall_reported,
            timeout,
        );
        if watchdog == WatchdogAction::Timeout {
            let limit_secs = timeout.map(|limit| limit.as_secs()).unwrap_or_default();
            let reason = format!(
                "the converter exceeded the {limit_secs}s safety timeout for {entry_id} — the process was stopped and its staging folder removed"
            );
            let mut event = timing_event(
                &base,
                "timeout",
                cell_started.elapsed(),
                last_output.elapsed(),
            );
            event.line = Some(reason.clone());
            emit(event);
            log::warn!(
                "chart: conversion job {job_id} ({entry_id}) timed out after {}s — stopping the converter",
                cell_started.elapsed().as_secs()
            );
            terminate_child(&mut child, job_id);
            timed_out = Some(reason);
            break;
        }
        if watchdog == WatchdogAction::Stall {
            stall_reported = true;
            let idle_secs = last_output.elapsed().as_secs();
            let mut event = timing_event(
                &base,
                "stall",
                cell_started.elapsed(),
                last_output.elapsed(),
            );
            event.line = Some(format!(
                "no converter output for {idle_secs}s — still running (Cancel stays available)"
            ));
            emit(event);
            log::warn!(
                "chart: conversion job {job_id} ({entry_id}) has produced no output for {idle_secs}s — still running"
            );
        }
        if last_heartbeat.elapsed() >= HEARTBEAT_INTERVAL {
            last_heartbeat = Instant::now();
            let event = timing_event(
                &base,
                "heartbeat",
                cell_started.elapsed(),
                last_output.elapsed(),
            );
            emit(event);
        }
        match rx.recv_timeout(CANCEL_POLL) {
            Ok((stream, line)) => {
                last_output = Instant::now();
                stall_reported = false;
                let mut event = base(if stream == "stderr" { "stderr" } else { "stdout" });
                event.stream = Some(stream);
                event.line = Some(line);
                event.elapsed_secs = Some(cell_started.elapsed().as_secs());
                event.idle_secs = Some(0);
                emit(event);
            }
            Err(RecvTimeoutError::Timeout) => {
                if exit_status.is_none() {
                    match child.try_wait() {
                        Ok(Some(status)) => exit_status = Some(status),
                        Ok(None) => {}
                        Err(err) => {
                            let reason =
                                format!("the converter process could not be waited on ({err})");
                            return emit_failure(&base, emit, reason, &scratch_dir);
                        }
                    }
                }
            }
            Err(RecvTimeoutError::Disconnected) => break,
        }
    }
    if let Some(reason) = timed_out {
        // Do not join the readers: the killed child tree may still hold the pipes.  The failed
        // event is emitted first, then every staging folder this run created is swept.
        drop(stdout_reader);
        drop(stderr_reader);
        emit_failure(&base, emit, reason.clone(), &scratch_dir);
        cleanup_job_staging(&target.charts_root, job_id);
        return ConversionRunResult::Failed(reason);
    }
    if cancelled {
        // Do not join the readers: a killed converter may leave a grandchild (GDAL) holding the
        // pipe open, and cancellation must stay responsive.  Sweep every staging folder this run
        // created so a cancelled batch leaves no abandoned `.staging` scratch.
        drop(stdout_reader);
        drop(stderr_reader);
        log::warn!(
            "chart: conversion job {job_id} cancelled — converter child tree terminated and staging swept"
        );
        emit(base("cancelled"));
        cleanup_scratch(&scratch_dir);
        cleanup_job_staging(&target.charts_root, job_id);
        return ConversionRunResult::Cancelled;
    }
    for (stream, handle) in [("stdout", stdout_reader), ("stderr", stderr_reader)] {
        if let Some(handle) = handle {
            if handle.join().is_err() {
                log::warn!("chart: the converter {stream} reader thread ended abnormally");
            }
        }
    }
    let status = match exit_status {
        Some(status) => status,
        None => match child.wait() {
            Ok(status) => status,
            Err(err) => {
                let reason = format!("the converter exit status could not be read ({err})");
                return emit_failure(&base, emit, reason, &scratch_dir);
            }
        },
    };
    let code = status.code();
    let mut exit_event = base("exit");
    exit_event.exit_code = code;
    emit(exit_event);
    if !status.success() {
        let reason = match code {
            Some(value) => format!("the converter exited with code {value}"),
            None => "the converter was terminated by a signal".to_string(),
        };
        return emit_failure(&base, emit, reason, &scratch_dir);
    }
    let mut receipt_event = base("receipt");
    // The confirmation re-hash is fail-closed: if the published pair does not verify, the job
    // reports Failed (the published files stay; install re-validates them anyway).
    match publish_converted(target, &staged_archive, &staged_receipt)
        .and_then(|()| verify_converted(&target.charts_root, &target.entry))
    {
        Ok(_path) => {
            receipt_event.receipt_ok = Some(true);
            emit(receipt_event);
            emit(base("done"));
            cleanup_scratch(&scratch_dir);
            ConversionRunResult::Converted
        }
        Err(reason) => {
            receipt_event.receipt_ok = Some(false);
            receipt_event.receipt_reason = Some(reason.clone());
            emit(receipt_event);
            let mut failed = base("failed");
            failed.line = Some(reason.clone());
            failed.receipt_ok = Some(false);
            failed.receipt_reason = Some(reason.clone());
            emit(failed);
            cleanup_scratch(&scratch_dir);
            ConversionRunResult::Failed(reason)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chart_download::ChartJobs;

    fn temp_dir(label: &str) -> PathBuf {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|elapsed| elapsed.as_nanos())
            .unwrap_or(0);
        let path = std::env::temp_dir().join(format!("tmt-convert-{label}-{unique}"));
        fs::create_dir_all(&path).expect("temp dir");
        path
    }

    fn entry() -> CatalogEntryRow {
        CatalogEntryRow {
            source_id: "noaa-enc".to_string(),
            entry_id: "noaa-enc:US5HOUCH".to_string(),
            kind: "s57-pmtiles".to_string(),
            title: "Texas - Houston Ship Channel".to_string(),
            region: "17".to_string(),
            states: vec!["TX".to_string()],
            scale_band: "harbour".to_string(),
            bounds: crate::chart::ChartBounds {
                min_longitude: -95.2,
                min_latitude: 29.4,
                max_longitude: -94.6,
                max_latitude: 29.9,
            },
            min_zoom: 9,
            max_zoom: 15,
            bytes: Some(71062),
            sha256: String::new(),
            source_kind: "noaa-enc".to_string(),
            source_ref: "https://www.charts.noaa.gov/ENCs/US5HOUCH.zip".to_string(),
            source_revision: "6.0".to_string(),
            source_updated_epoch_secs: 0,
            source_status: "Active".to_string(),
            payload_form: "s57-enc-zip".to_string(),
            catalog_issued_epoch_secs: 1_700_000_000,
        }
    }

    #[test]
    fn conversion_events_and_cancellation_are_scoped_to_their_job_id() {
        let first = job_event("conv-a", Some("noaa-enc:US5HOUCH"), "stdout", 0, 1);
        let second = job_event("conv-b", Some("noaa-enc:US5HOUCH"), "stdout", 0, 1);
        assert_eq!(first.job_id, "conv-a");
        assert_eq!(second.job_id, "conv-b");
        assert_ne!(first, second, "events from different jobs cannot be confused");

        let jobs = ChartJobs::new();
        let flag_a = jobs.begin("conv-a").expect("job a");
        let flag_b = jobs.begin("conv-b").expect("job b");
        assert!(jobs.cancel("conv-a").expect("cancel a"));
        assert!(flag_a.is_cancelled());
        assert!(!flag_b.is_cancelled(), "cancelling a job leaves another job alone");
        jobs.finish("conv-a");
        jobs.finish("conv-b");
    }

    #[test]
    fn watchdog_reports_a_single_stall_and_an_optional_timeout() {
        let idle_high = STALL_IDLE + Duration::from_secs(5);
        assert_eq!(
            watchdog_action(
                Duration::from_secs(10),
                Duration::from_secs(59),
                false,
                None
            ),
            WatchdogAction::None,
            "before the idle threshold nothing is reported"
        );
        assert_eq!(
            watchdog_action(Duration::from_secs(10), STALL_IDLE, false, None),
            WatchdogAction::Stall,
            "the idle threshold itself raises the stall warning"
        );
        assert_eq!(
            watchdog_action(Duration::from_secs(10), idle_high, true, None),
            WatchdogAction::None,
            "a stall is reported once per idle streak"
        );
        assert_eq!(
            watchdog_action(
                Duration::from_secs(300),
                Duration::from_secs(1),
                false,
                Some(Duration::from_secs(300))
            ),
            WatchdogAction::Timeout,
            "the safety timeout wins over a stall"
        );
        assert_eq!(
            watchdog_action(
                Duration::from_secs(299),
                Duration::from_secs(1),
                false,
                Some(Duration::from_secs(300))
            ),
            WatchdogAction::None,
            "the timeout is not early"
        );
        assert_eq!(
            watchdog_action(Duration::from_secs(10_000), Duration::from_secs(1), false, None),
            WatchdogAction::None,
            "the safety timeout is disabled by default"
        );
    }

    #[test]
    fn safety_timeout_override_is_opt_in_and_parsed_strictly() {
        assert_eq!(parse_timeout_override(None), None);
        assert_eq!(parse_timeout_override(Some("")), None);
        assert_eq!(parse_timeout_override(Some("0")), None, "0 disables the timeout");
        assert_eq!(parse_timeout_override(Some("-5")), None);
        assert_eq!(parse_timeout_override(Some("abc")), None);
        assert_eq!(
            parse_timeout_override(Some(" 120 ")),
            Some(Duration::from_secs(120))
        );
    }

    #[test]
    fn progress_events_carry_optional_timing_fields() {
        let plain = job_event("conv-a", Some("noaa-enc:US5HOUCH"), "stdout", 0, 1);
        assert_eq!(plain.elapsed_secs, None);
        assert_eq!(plain.idle_secs, None);
        let base = |phase: &str| job_event("conv-a", Some("noaa-enc:US5HOUCH"), phase, 0, 1);
        let heartbeat = timing_event(
            &base,
            "heartbeat",
            Duration::from_secs(12),
            Duration::from_secs(3),
        );
        assert_eq!(heartbeat.phase, "heartbeat");
        assert_eq!(heartbeat.elapsed_secs, Some(12));
        assert_eq!(heartbeat.idle_secs, Some(3));
    }

    #[test]
    fn staging_sweep_removes_only_this_jobs_directories() {
        let root = temp_dir("staging-sweep");
        let staging = root.join(".staging");
        let mine_a = staging.join("convert-job-a-0");
        let mine_b = staging.join("convert-job-a-1");
        let other = staging.join("convert-job-b-0");
        for path in [&mine_a, &mine_b, &other] {
            fs::create_dir_all(path).expect("staging dir");
            fs::write(path.join("out.pmtiles"), b"partial").expect("partial file");
        }
        cleanup_job_staging(&root, "job-a");
        assert!(
            !mine_a.exists() && !mine_b.exists(),
            "this job's abandoned staging folders are swept"
        );
        assert!(other.exists(), "another job's staging is left alone");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn conversion_args_are_explicit_argv_values_without_shell_tokens() {
        let root = temp_dir("args");
        let target = ConversionTarget {
            charts_root: root.clone(),
            entry: entry(),
            cell: "US5HOUCH".to_string(),
            revision: "6.0".to_string(),
            bundle_dir: root.join("bundle"),
            archive_path: root.join("converted").join("key.pmtiles"),
            receipt_path: root.join("converted").join("key.json"),
        };
        let args = conversion_args(
            &target,
            Path::new("scripts/chart-pipeline/convert-enc.mjs"),
            Path::new("scratch"),
        );
        let text: Vec<String> = args
            .iter()
            .map(|value| value.to_string_lossy().into_owned())
            .collect();
        assert_eq!(text[0], "scripts/chart-pipeline/convert-enc.mjs");
        for expected in [
            "--cells",
            "US5HOUCH",
            "--bundle",
            "--out",
            "--name",
            "Texas - Houston Ship Channel",
            "--entry-id",
            "noaa-enc:US5HOUCH",
            "--revision",
            "6.0",
            "--receipt-out",
            "--scratch",
        ] {
            assert!(
                text.contains(&expected.to_string()),
                "missing argv value {expected}"
            );
        }
        for forbidden in ["cmd.exe", "powershell", "&&", "|"] {
            assert!(
                !text.iter().any(|value| value.contains(forbidden)),
                "argv must not contain shell token {forbidden}"
            );
        }
        assert!(
            !text.iter().any(|value| value.eq_ignore_ascii_case("/c")),
            "argv must not carry a cmd /c switch"
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn receipt_gate_requires_matching_entry_revision_and_archive_hash() {
        let root = temp_dir("receipt");
        let charts = root.join("charts");
        let inbox = charts.join("converted");
        fs::create_dir_all(&inbox).expect("inbox");
        let entry = entry();
        let key = entry_key(&entry.entry_id).expect("key");
        let archive = inbox.join(format!("{key}.pmtiles"));
        fs::write(&archive, b"archive-bytes").expect("archive");
        let sha = chart_acquire::sha256_file(&archive).expect("sha");
        let bytes = fs::metadata(&archive).expect("meta").len();
        let receipt = chart_acquire::ConversionReceipt {
            schema_version: 1,
            entry_id: entry.entry_id.clone(),
            cell: "US5HOUCH".to_string(),
            revision: "6.0".to_string(),
            archive_sha256: sha,
            archive_bytes: bytes,
            cells: vec!["US5HOUCH".to_string()],
            built_epoch_secs: 1,
        };
        fs::write(
            inbox.join(format!("{key}.json")),
            serde_json::to_string(&receipt).expect("json"),
        )
        .expect("receipt");
        verify_converted(&charts, &entry).expect("matching receipt + archive verify");

        let mut wrong_revision = entry.clone();
        wrong_revision.source_revision = "5.0".to_string();
        let err = verify_converted(&charts, &wrong_revision).expect_err("revision mismatch");
        assert!(err.contains("revision"), "{err}");

        let mut wrong_entry = entry.clone();
        wrong_entry.entry_id = "noaa-enc:US5OTHER".to_string();
        assert!(verify_converted(&charts, &wrong_entry).is_err());

        fs::write(&archive, b"archive-byteZ").expect("tamper");
        let err = verify_converted(&charts, &entry).expect_err("hash mismatch");
        assert!(err.contains("checksum does not match"), "{err}");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn conversion_target_requires_a_downloaded_noaa_bundle() {
        let root = temp_dir("target");
        let entry = entry();
        assert!(
            conversion_target(&root, &entry).is_err(),
            "a missing bundle is refused"
        );
        let bundle = root
            .join("sources")
            .join("noaa")
            .join("US5HOUCH")
            .join("6.0")
            .join("ENC_ROOT")
            .join("US5HOUCH");
        fs::create_dir_all(&bundle).expect("bundle dir");
        let target = conversion_target(&root, &entry).expect("target resolves");
        assert!(target.archive_path.starts_with(root.join("converted")));

        let mut local = entry.clone();
        local.source_kind = "local-file".to_string();
        local.payload_form = "pmtiles".to_string();
        assert!(conversion_target(&root, &local).is_err());
        let _ = fs::remove_dir_all(&root);
    }

    /// Writes an archive and its matching receipt for `entry` (the receipt hashes what was written).
    fn write_converted_pair(
        entry: &CatalogEntryRow,
        archive: &Path,
        archive_bytes: &[u8],
        receipt_path: &Path,
    ) {
        fs::write(archive, archive_bytes).expect("archive");
        let sha = chart_acquire::sha256_file(archive).expect("sha");
        let receipt = chart_acquire::ConversionReceipt {
            schema_version: 1,
            entry_id: entry.entry_id.clone(),
            cell: "US5HOUCH".to_string(),
            revision: entry.source_revision.clone(),
            archive_sha256: sha,
            archive_bytes: archive_bytes.len() as u64,
            cells: vec!["US5HOUCH".to_string()],
            built_epoch_secs: 1,
        };
        fs::write(receipt_path, serde_json::to_string(&receipt).expect("json")).expect("receipt");
    }

    #[test]
    fn failed_reconversion_keeps_previous_inbox_artifact() {
        let root = temp_dir("republish");
        let charts = root.join("charts");
        let inbox = charts.join("converted");
        fs::create_dir_all(&inbox).expect("inbox");
        let entry = entry();
        let key = entry_key(&entry.entry_id).expect("key");
        let target = ConversionTarget {
            charts_root: charts.clone(),
            entry: entry.clone(),
            cell: "US5HOUCH".to_string(),
            revision: entry.source_revision.clone(),
            bundle_dir: root.join("bundle"),
            archive_path: inbox.join(format!("{key}.pmtiles")),
            receipt_path: inbox.join(format!("{key}.json")),
        };
        write_converted_pair(
            &entry,
            &target.archive_path,
            b"previous-archive",
            &target.receipt_path,
        );
        verify_converted(&charts, &entry).expect("previous converted pair verifies");

        let staging = charts.join(".staging").join("convert-job-0");
        fs::create_dir_all(&staging).expect("staging");
        let staged_archive = staging.join("out.pmtiles");
        let staged_receipt = staging.join("out.json");
        fs::write(&staged_archive, b"new-archive-bytes").expect("staged archive");
        // A staged receipt naming a different entry must be refused before the inbox is touched.
        let mut wrong_entry = chart_acquire::read_receipt(&target.receipt_path).expect("receipt");
        wrong_entry.entry_id = "noaa-enc:US5OTHER".to_string();
        fs::write(
            &staged_receipt,
            serde_json::to_string(&wrong_entry).expect("json"),
        )
        .expect("staged receipt");
        let err = publish_converted(&target, &staged_archive, &staged_receipt)
            .expect_err("a mismatched staged receipt is refused");
        assert!(err.contains("entry"), "{err}");
        assert_eq!(
            fs::read(&target.archive_path).expect("previous archive"),
            b"previous-archive",
            "a failed re-conversion must not touch the previous inbox archive"
        );
        verify_converted(&charts, &entry).expect("previous pair still verifies");

        // A verified staged pair replaces the previous pair.
        write_converted_pair(
            &entry,
            &staged_archive,
            b"replacement-archive",
            &staged_receipt,
        );
        publish_converted(&target, &staged_archive, &staged_receipt).expect("publish replacement");
        assert_eq!(
            fs::read(&target.archive_path).expect("replacement archive"),
            b"replacement-archive"
        );
        verify_converted(&charts, &entry).expect("replacement pair verifies");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn publish_second_rename_failure_restores_previous_inbox_pair() {
        let root = temp_dir("rollback-receipt");
        let charts = root.join("charts");
        let inbox = charts.join("converted");
        fs::create_dir_all(&inbox).expect("inbox");
        let entry = entry();
        let key = entry_key(&entry.entry_id).expect("key");
        let archive_path = inbox.join(format!("{key}.pmtiles"));
        let receipt_path = inbox.join(format!("{key}.json"));
        write_converted_pair(&entry, &archive_path, b"previous-archive", &receipt_path);
        let previous_receipt = fs::read(&receipt_path).expect("previous receipt");

        let staging = charts.join(".staging").join("convert-job-rb");
        fs::create_dir_all(&staging).expect("staging");
        let staged_archive = staging.join("out.pmtiles");
        let staged_receipt = staging.join("out.json");
        write_converted_pair(
            &entry,
            &staged_archive,
            b"replacement-archive",
            &staged_receipt,
        );
        // The staged receipt vanishes before its rename: rename #1 publishes the archive, rename
        // #2 fails, and the previous pair must be withdrawn and restored intact.
        fs::remove_file(&staged_receipt).expect("remove staged receipt");
        let err = publish_pair(&archive_path, &receipt_path, &staged_archive, &staged_receipt)
            .expect_err("a missing staged receipt must fail the publish");
        assert!(err.contains("receipt"), "{err}");
        assert_eq!(
            fs::read(&archive_path).expect("archive"),
            b"previous-archive",
            "the previous archive is restored after the failed receipt rename"
        );
        assert_eq!(fs::read(&receipt_path).expect("receipt"), previous_receipt);
        assert!(
            !backup_path(&archive_path).exists() && !backup_path(&receipt_path).exists(),
            "the backups are consumed by the restore"
        );
        verify_converted(&charts, &entry).expect("the previous pair still verifies");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn publish_move_aside_failure_restores_previous_inbox_archive() {
        let root = temp_dir("rollback-aside");
        let charts = root.join("charts");
        let inbox = charts.join("converted");
        fs::create_dir_all(&inbox).expect("inbox");
        let entry = entry();
        let key = entry_key(&entry.entry_id).expect("key");
        let target = ConversionTarget {
            charts_root: charts.clone(),
            entry: entry.clone(),
            cell: "US5HOUCH".to_string(),
            revision: entry.source_revision.clone(),
            bundle_dir: root.join("bundle"),
            archive_path: inbox.join(format!("{key}.pmtiles")),
            receipt_path: inbox.join(format!("{key}.json")),
        };
        write_converted_pair(
            &entry,
            &target.archive_path,
            b"previous-archive",
            &target.receipt_path,
        );
        // A directory occupies the receipt's backup slot, so the receipt cannot be moved aside
        // after the archive already was — the archive must come back.
        fs::create_dir_all(backup_path(&target.receipt_path)).expect("blocking directory");
        let staging = charts.join(".staging").join("convert-job-dir");
        fs::create_dir_all(&staging).expect("staging");
        let staged_archive = staging.join("out.pmtiles");
        let staged_receipt = staging.join("out.json");
        write_converted_pair(
            &entry,
            &staged_archive,
            b"replacement-archive",
            &staged_receipt,
        );
        let err = publish_converted(&target, &staged_archive, &staged_receipt)
            .expect_err("the blocked backup slot fails the publish");
        assert!(err.contains("moved aside"), "{err}");
        assert_eq!(
            fs::read(&target.archive_path).expect("archive"),
            b"previous-archive",
            "the previous archive is restored after a partial move-aside"
        );
        verify_converted(&charts, &entry).expect("the previous pair still verifies");
        let _ = fs::remove_dir_all(&root);
    }

}
