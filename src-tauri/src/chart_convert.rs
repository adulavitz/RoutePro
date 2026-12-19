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
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::thread;
use std::time::Duration;

use serde::Serialize;

use crate::chart_acquire;
use crate::chart_download::CancelFlag;
use crate::chart_inventory::CatalogEntryRow;
use crate::chart_source::{converted_inbox, entry_key, safe_component};

/// Emitted for every conversion log line, phase, exit status and receipt verification result.
pub const CHART_CONVERSION_EVENT: &str = "chart:conversion-progress";
/// How often the runner checks the cancel flag while waiting on converter output.
const CANCEL_POLL: Duration = Duration::from_millis(100);

/// One job-scoped conversion event (mirrored in `src/types.ts`).
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ChartConversionProgress {
    pub job_id: String,
    pub entry_id: String,
    /// `starting` | `stdout` | `stderr` | `exit` | `receipt` | `done` | `failed` | `cancelled`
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
    }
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
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join(&relative));
    }
    if let Some(repo_root) = Path::new(env!("CARGO_MANIFEST_DIR")).parent() {
        candidates.push(repo_root.join(&relative));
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

fn clear_artifact(path: &Path) -> Result<(), String> {
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(format!(
            "could not clear the previous converted artifact {} ({err})",
            path.display()
        )),
    }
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
/// verifies the receipt + PMTiles against the requested entry and revision.  Old converted
/// artifacts are cleared first so verification can only pass on this run.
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
    if let Some(parent) = target.archive_path.parent() {
        if let Err(err) = fs::create_dir_all(parent) {
            let reason = format!(
                "the converted inbox {} could not be created ({err})",
                parent.display()
            );
            return emit_failure(&base, emit, reason, &scratch_dir);
        }
    }
    if let Err(reason) =
        clear_artifact(&target.archive_path).and_then(|()| clear_artifact(&target.receipt_path))
    {
        return emit_failure(&base, emit, reason, &scratch_dir);
    }
    let command = match build_conversion_command(target, &scratch_dir) {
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
    let stdout_reader = child.stdout.take().map(|pipe| {
        let tx = tx.clone();
        thread::spawn(move || {
            for line in BufReader::new(pipe).lines().map_while(Result::ok) {
                if tx.send(("stdout".to_string(), line)).is_err() {
                    break;
                }
            }
        })
    });
    let stderr_reader = child.stderr.take().map(|pipe| {
        let tx = tx.clone();
        thread::spawn(move || {
            for line in BufReader::new(pipe).lines().map_while(Result::ok) {
                if tx.send(("stderr".to_string(), line)).is_err() {
                    break;
                }
            }
        })
    });
    drop(tx);

    let mut exit_status = None;
    let mut cancelled = false;
    loop {
        if cancel.is_cancelled() {
            match child.kill() {
                Ok(()) => {}
                Err(err) => log::warn!("chart: the converter process could not be killed ({err})"),
            }
            let _ = child.wait();
            cancelled = true;
            break;
        }
        match rx.recv_timeout(CANCEL_POLL) {
            Ok((stream, line)) => {
                let mut event = base(if stream == "stderr" { "stderr" } else { "stdout" });
                event.stream = Some(stream);
                event.line = Some(line);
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
    if let Some(handle) = stdout_reader {
        let _ = handle.join();
    }
    if let Some(handle) = stderr_reader {
        let _ = handle.join();
    }
    if cancelled {
        emit(base("cancelled"));
        cleanup_scratch(&scratch_dir);
        return ConversionRunResult::Cancelled;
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
    match verify_converted(&target.charts_root, &target.entry) {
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

}
