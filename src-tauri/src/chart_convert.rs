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
/// Heartbeat cadence for the per-cell elapsed/idle/staging sample — the UI never polls.
const HEARTBEAT_INTERVAL: Duration = Duration::from_secs(1);
/// Env var for the **hard** per-cell ceiling in seconds (absent → the default, `0` → disabled).
pub const CONVERSION_TIMEOUT_ENV: &str = "TMT_CONVERT_TIMEOUT_SECS";
/// Env var for the **quiet / no-growth** bound in seconds (absent → the default, `0` → disabled).
pub const CONVERSION_QUIET_ENV: &str = "TMT_CONVERT_QUIET_SECS";
/// Default hard per-cell ceiling: 30 minutes.
pub const HARD_TIMEOUT_DEFAULT: Duration = Duration::from_secs(1800);
/// Default quiet bound: the staged bytes must keep growing at least every 3 minutes.
pub const QUIET_TIMEOUT_DEFAULT: Duration = Duration::from_secs(180);
/// Env var for the **meaningful-growth floor** in bytes per quiet window (`0` = any byte counts).
pub const CONVERSION_MIN_GROWTH_ENV: &str = "TMT_CONVERT_MIN_GROWTH_BYTES";
/// Default meaningful-growth floor: a cell must stage at least 1 MiB per quiet window, otherwise the
/// bytes are a trickle and the quiet clock keeps running (a 4 KiB page every few seconds must not
/// defeat the bound — the band-1 `ogr2ogr` swap hang writes a trickle forever).
pub const MIN_GROWTH_DEFAULT: u64 = 1024 * 1024;

/// One job-scoped conversion event (mirrored in `src/types.ts`).
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ChartConversionProgress {
    pub job_id: String,
    pub entry_id: String,
    /// `starting` | `stdout` | `stderr` | `heartbeat` | `stall` | `timeout` | `timed_out` |
    /// `exit` | `receipt` | `done` | `failed` | `cancelled`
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
    /// Measured bytes under this job's `.staging/convert-<job>-<index>/` folder (heartbeat / stall /
    /// timeout / timed_out).
    pub staging_bytes: Option<u64>,
    /// Milliseconds since those staged bytes last grew (same events) — the quiet bound's input.
    pub ms_since_growth: Option<u64>,
    /// Bytes staged since the last *counted* growth (the quiet bound's floor baseline).
    pub growth_bytes: Option<u64>,
    /// The bounds the runner is actually enforcing at that moment; `None` when a bound is disabled.
    pub quiet_timeout_secs: Option<u64>,
    pub hard_timeout_secs: Option<u64>,
    /// The meaningful-growth floor in bytes (`0` = any byte counts).
    pub min_growth_bytes: Option<u64>,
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
    /// Cells a watchdog bound ended (the child tree was terminated and its staging swept).
    pub timed_out: Vec<ChartConversionFailure>,
    pub cancelled: Vec<ChartConversionFailure>,
    /// Entry ids this run leaves purge-eligible: failed, timed out or cancelled — never converted.
    pub purge_eligible: Vec<String>,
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
    /// A watchdog bound ended the cell: the child tree was terminated and its staging swept.
    TimedOut { bound: TimeoutBound, reason: String },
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
        staging_bytes: None,
        ms_since_growth: None,
        growth_bytes: None,
        quiet_timeout_secs: None,
        hard_timeout_secs: None,
        min_growth_bytes: None,
    }
}

/// Parses one watchdog bound from its env value.
///
/// absent or empty → the default; `0` → disabled (`None`); a positive integer → that many seconds;
/// anything else → the default **and one warning** (a malformed value never silently moves a bound).
pub fn parse_timeout_override(raw: Option<&str>, default: Duration, label: &str) -> Option<Duration> {
    let Some(text) = raw else {
        return Some(default);
    };
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Some(default);
    }
    match trimmed.parse::<u64>() {
        Ok(0) => None,
        Ok(secs) => Some(Duration::from_secs(secs)),
        Err(_) => {
            log::warn!(
                "chart: {label}=\"{text}\" is not a non-negative integer — the {}s default stays in force",
                default.as_secs()
            );
            Some(default)
        }
    }
}

/// Parses the meaningful-growth floor: absent or empty → the default; `0` → any byte counts;
/// a positive integer → that many bytes; anything else → the default **and one warning**.
pub fn parse_min_growth_bytes(raw: Option<&str>, default: u64) -> u64 {
    let Some(text) = raw else {
        return default;
    };
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return default;
    }
    match trimmed.parse::<u64>() {
        Ok(bytes) => bytes,
        Err(_) => {
            log::warn!(
                "chart: {CONVERSION_MIN_GROWTH_ENV}=\"{text}\" is not a non-negative integer — the {} byte default stays in force",
                default
            );
            default
        }
    }
}

/// The per-cell watchdog budget: the 60 s quiet warning, the quiet/no-growth bound, the hard
/// ceiling and the meaningful-growth floor.  Every bound is a real gate; `None` disables a bound
/// and `min_growth: 0` makes any byte count as growth.  Injected through `ConversionOptions` so the
/// boundaries are unit-tested without touching process env.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct WatchdogBudget {
    pub stall_warn: Duration,
    pub quiet: Option<Duration>,
    pub hard: Option<Duration>,
    pub min_growth: u64,
}

impl WatchdogBudget {
    /// The shipped bounds without reading the environment.
    pub fn defaults() -> Self {
        Self {
            stall_warn: STALL_IDLE,
            quiet: Some(QUIET_TIMEOUT_DEFAULT),
            hard: Some(HARD_TIMEOUT_DEFAULT),
            min_growth: MIN_GROWTH_DEFAULT,
        }
    }

    /// The shipped bounds with environment overrides (`0` disables a bound / the floor).
    pub fn from_env() -> Self {
        let defaults = Self::defaults();
        Self {
            stall_warn: defaults.stall_warn,
            quiet: parse_timeout_override(
                std::env::var(CONVERSION_QUIET_ENV).ok().as_deref(),
                QUIET_TIMEOUT_DEFAULT,
                CONVERSION_QUIET_ENV,
            ),
            hard: parse_timeout_override(
                std::env::var(CONVERSION_TIMEOUT_ENV).ok().as_deref(),
                HARD_TIMEOUT_DEFAULT,
                CONVERSION_TIMEOUT_ENV,
            ),
            min_growth: parse_min_growth_bytes(
                std::env::var(CONVERSION_MIN_GROWTH_ENV).ok().as_deref(),
                MIN_GROWTH_DEFAULT,
            ),
        }
    }

    fn quiet_secs(&self) -> Option<u64> {
        self.quiet.map(|bound| bound.as_secs())
    }

    fn hard_secs(&self) -> Option<u64> {
        self.hard.map(|bound| bound.as_secs())
    }
}

/// What one runner invocation may vary: the watchdog budget, whether the S-57 driver is told to
/// ignore `.001..` update files beside the base cell, and whether a verified pair is published into
/// the converted inbox (the update bisect's probes never publish — a base-only probe must not
/// overwrite a converted archive with an edition-only one).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ConversionOptions {
    pub budget: WatchdogBudget,
    pub ignore_updates: bool,
    pub publish: bool,
}

impl ConversionOptions {
    /// The shipped defaults: bounded watchdog, updates applied, verified pair published.
    pub fn from_env() -> Self {
        Self {
            budget: WatchdogBudget::from_env(),
            ignore_updates: false,
            publish: true,
        }
    }
}

/// One watchdog poll's measured facts.  `ms_since_growth` is the failure signal: every converter
/// pass writes into the staging folder, so staged bytes that stop *meaningfully* growing mean the
/// cell is stuck whether or not it is still printing — and a trickle does not count (§ the floor).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct WatchdogSample {
    pub elapsed: Duration,
    pub idle: Duration,
    pub ms_since_growth: u64,
    pub staging_bytes: u64,
    pub growth_bytes: u64,
}

/// Which bound ended a cell — carried into the terminal reason and the outcome bucket.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TimeoutBound {
    Quiet,
    Hard,
}

impl TimeoutBound {
    pub fn key(self) -> &'static str {
        match self {
            Self::Quiet => "quiet",
            Self::Hard => "hard",
        }
    }
}

/// What one watchdog poll tick decided for the running converter.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum WatchdogAction {
    None,
    Stall,
    QuietTimeout,
    HardTimeout,
}

/// One poll tick's watchdog decision.  Precedence: the hard ceiling wins (an absolute bound is not
/// talked out of it by a chatty converter), then the quiet/no-growth bound, then one non-fatal
/// stall warning per quiet streak (a resume clears `stall_reported`).  Pure so the boundaries are
/// tested without spawning a converter.
fn watchdog_action(
    sample: WatchdogSample,
    stall_reported: bool,
    budget: &WatchdogBudget,
) -> WatchdogAction {
    if let Some(limit) = budget.hard {
        if sample.elapsed >= limit {
            return WatchdogAction::HardTimeout;
        }
    }
    if let Some(limit) = budget.quiet {
        if Duration::from_millis(sample.ms_since_growth) >= limit {
            return WatchdogAction::QuietTimeout;
        }
    }
    if sample.idle >= budget.stall_warn && !stall_reported {
        return WatchdogAction::Stall;
    }
    WatchdogAction::None
}

/// The per-cell watchdog state: when the cell started, when it last printed, and how far its
/// staging bytes have come since the last *counted* growth.  Split out of the process loop so the
/// timing rules are unit-tested without spawning a converter.
///
/// A one-byte trickle is not progress: growth only counts once it reaches the budget's `min_growth`
/// floor, so a cell whose staged output froze at a trickle (the band-1 `ogr2ogr` swap hang writes a
/// few KB a second forever) still trips the quiet bound.  A shrink — a pass replacing a staged file
/// — rebases the baseline without resetting the quiet clock, so it is neither growth nor a stall.
#[derive(Debug)]
struct WatchdogState {
    cell_started: Instant,
    last_output: Instant,
    /// The size the current growth window started from (the floor baseline).
    baseline_bytes: u64,
    /// The true size at the last sample — reported verbatim, never the baseline.
    measured_bytes: u64,
    last_growth: Instant,
    stall_reported: bool,
}

impl WatchdogState {
    fn new(now: Instant) -> Self {
        Self {
            cell_started: now,
            last_output: now,
            baseline_bytes: 0,
            measured_bytes: 0,
            last_growth: now,
            stall_reported: false,
        }
    }

    /// Records a staging-byte sample; `true` when the bytes grew by at least `min_growth` since the
    /// baseline (the quiet clock resets and the baseline moves).  `min_growth == 0` counts any
    /// strict increase.  A shrink rebases the baseline and never counts as growth.
    fn observe_bytes(&mut self, bytes: u64, now: Instant, min_growth: u64) -> bool {
        self.measured_bytes = bytes;
        if bytes < self.baseline_bytes {
            self.baseline_bytes = bytes;
            return false;
        }
        if bytes >= self.baseline_bytes.saturating_add(min_growth.max(1)) {
            self.baseline_bytes = bytes;
            self.last_growth = now;
            return true;
        }
        false
    }

    /// Records one converter output line (clears the stall flag for the next quiet streak).
    fn note_output(&mut self, now: Instant) {
        self.last_output = now;
        self.stall_reported = false;
    }

    fn sample(&self, now: Instant) -> WatchdogSample {
        WatchdogSample {
            elapsed: now.saturating_duration_since(self.cell_started),
            idle: now.saturating_duration_since(self.last_output),
            ms_since_growth: now
                .saturating_duration_since(self.last_growth)
                .as_millis() as u64,
            staging_bytes: self.measured_bytes,
            growth_bytes: self
                .measured_bytes
                .saturating_sub(self.baseline_bytes),
        }
    }
}

/// Total bytes under `root` (recursive, links never followed).  An entry that cannot be read is
/// recorded at debug and counted as zero — a size probe must never fail a conversion, and it must
/// not hide that it could not read either.
pub fn staging_size(root: &Path) -> u64 {
    let Ok(meta) = fs::symlink_metadata(root) else {
        return 0;
    };
    if meta.file_type().is_symlink() {
        return 0;
    }
    if meta.is_file() {
        return meta.len();
    }
    if !meta.is_dir() {
        return 0;
    }
    let entries = match fs::read_dir(root) {
        Ok(entries) => entries,
        Err(err) => {
            log::debug!(
                "chart: the staging folder {} could not be measured ({err})",
                root.display()
            );
            return 0;
        }
    };
    let mut total = 0u64;
    for entry in entries {
        match entry {
            Ok(entry) => total = total.saturating_add(staging_size(&entry.path())),
            Err(err) => log::debug!(
                "chart: a staging entry under {} could not be read ({err})",
                root.display()
            ),
        }
    }
    total
}

/// A runner event carrying the measured sample and the bounds actually in force
/// (heartbeat / stall / timeout / timed_out).
fn sample_event(
    base: &dyn Fn(&str) -> ChartConversionProgress,
    phase: &str,
    sample: &WatchdogSample,
    budget: &WatchdogBudget,
) -> ChartConversionProgress {
    let mut event = base(phase);
    event.elapsed_secs = Some(sample.elapsed.as_secs());
    event.idle_secs = Some(sample.idle.as_secs());
    event.staging_bytes = Some(sample.staging_bytes);
    event.ms_since_growth = Some(sample.ms_since_growth);
    event.growth_bytes = Some(sample.growth_bytes);
    event.quiet_timeout_secs = budget.quiet_secs();
    event.hard_timeout_secs = budget.hard_secs();
    event.min_growth_bytes = Some(budget.min_growth);
    event
}

/// `12 B` / `1.5 kB` / `42 MB` — the operator-readable size in a timeout reason (the same 1024
/// steps the front end's `formatBytes` uses).
fn format_bytes(bytes: u64) -> String {
    if bytes == 0 {
        return "0 B".to_string();
    }
    let units = ["B", "kB", "MB", "GB"];
    let mut value = bytes as f64;
    let mut unit = 0usize;
    while value >= 1024.0 && unit < units.len() - 1 {
        value /= 1024.0;
        unit += 1;
    }
    if unit == 0 {
        format!("{} {}", bytes, units[unit])
    } else if value < 10.0 {
        format!("{:.1} {}", value, units[unit])
    } else {
        format!("{:.0} {}", value, units[unit])
    }
}

/// The "no growth" clause: with a floor in force it names the measured trickle against the floor.
fn quiet_clause(sample: &WatchdogSample, budget: &WatchdogBudget) -> String {
    let seconds = sample.ms_since_growth / 1000;
    if budget.min_growth > 0 {
        format!(
            "no meaningful staging growth for {seconds}s (grew {} of {} since the last counted growth)",
            format_bytes(sample.growth_bytes),
            format_bytes(budget.min_growth),
        )
    } else {
        format!("no staging growth for {seconds}s")
    }
}

/// The sentence a timeout carries into the log and the terminal event.
fn timeout_reason(bound: TimeoutBound, sample: &WatchdogSample, budget: &WatchdogBudget) -> String {
    let growth = quiet_clause(sample, budget);
    match bound {
        TimeoutBound::Quiet => format!(
            "{growth} (quiet bound {}s, {} staged) — the converter tree was terminated and its staging swept",
            budget.quiet.map(|limit| limit.as_secs()).unwrap_or(0),
            format_bytes(sample.staging_bytes),
        ),
        TimeoutBound::Hard => format!(
            "the cell exceeded the {}s hard ceiling ({growth}, {} staged) — the converter tree was terminated and its staging swept",
            budget.hard.map(|limit| limit.as_secs()).unwrap_or(0),
            format_bytes(sample.staging_bytes),
        ),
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
/// The explicit argv passed to Node (the script path is argv[1]).  Every dynamic value is its own
/// argument — no shell, no interpolation.  `ignore_updates` appends `--ignore-updates` so the
/// converter passes `-oo UPDATES=IGNORE` and reads the `.000` alone (the bisect probe).
pub fn conversion_args(
    target: &ConversionTarget,
    script: &Path,
    scratch_dir: &Path,
    ignore_updates: bool,
) -> Vec<OsString> {
    let name = {
        let title = target.entry.title.trim();
        if title.is_empty() {
            target.cell.clone()
        } else {
            title.to_string()
        }
    };
    let mut args: Vec<OsString> = vec![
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
    ];
    if ignore_updates {
        args.push(OsString::from("--ignore-updates"));
    }
    args
}

/// The same target pointed at an isolated probe folder (the update bisect): the bundle it reads and
/// the inbox it would write both live inside the probe, so a probe can never reach the real
/// converted inbox even if a future edit turned publishing back on.
pub fn conversion_probe_target(target: &ConversionTarget, bundle_dir: &Path) -> ConversionTarget {
    let probe_inbox = bundle_dir.join("probe-inbox");
    ConversionTarget {
        bundle_dir: bundle_dir.to_path_buf(),
        archive_path: probe_inbox.join("probe.pmtiles"),
        receipt_path: probe_inbox.join("probe.json"),
        ..target.clone()
    }
}

/// Builds the Node command for one conversion target from an already-resolved script path.
pub fn build_conversion_command(
    target: &ConversionTarget,
    script: &Path,
    scratch_dir: &Path,
    ignore_updates: bool,
) -> ConversionCommand {
    ConversionCommand {
        program: resolve_node(),
        args: conversion_args(target, script, scratch_dir, ignore_updates),
    }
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
    verify_staged_pair(&target.entry, staged_archive, staged_receipt)?;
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

/// The checks a publish performs before anything in the converted inbox changes: the staged
/// receipt names this entry and revision, the staged archive exists and hashes to the stated value.
/// A probe run (`ConversionOptions::publish == false`) stops here and discards the scratch.
fn verify_staged_pair(
    entry: &CatalogEntryRow,
    staged_archive: &Path,
    staged_receipt: &Path,
) -> Result<(), String> {
    let receipt = chart_acquire::read_receipt(staged_receipt)?;
    chart_acquire::validate_receipt(&receipt, entry)?;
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
    Ok(())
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

/// Runs the converter for one target with the shipped watchdog budget, streams stdout/stderr
/// lines, enforces cancellation, then verifies the staged receipt + PMTiles and publishes them into
/// the converted inbox.  `run_conversion_with` is the injectable form (budget, update mode, script).
pub fn run_conversion(
    target: &ConversionTarget,
    job_id: &str,
    entry_index: usize,
    entry_count: usize,
    cancel: &CancelFlag,
    emit: &dyn Fn(ChartConversionProgress),
) -> ConversionRunResult {
    run_conversion_with(
        target,
        job_id,
        entry_index,
        entry_count,
        cancel,
        emit,
        ConversionOptions::from_env(),
        None,
    )
}

/// Runs the converter for one target: streams stdout/stderr lines, enforces cancellation and the
/// watchdog (a quiet/no-growth bound and a hard per-cell ceiling — either terminates the child tree
/// through `terminate_child`, sweeps this job's staging and answers `TimedOut`), then verifies the
/// staged receipt + PMTiles and publishes them into the converted inbox.  The inbox pair from any
/// previous run is untouched until this run has verified (Rule 11 §6: either both agree, or the
/// previous pair stands).  `options` injects the budget and the update mode; `script` overrides the
/// resolved converter path (tests).
pub fn run_conversion_with(
    target: &ConversionTarget,
    job_id: &str,
    entry_index: usize,
    entry_count: usize,
    cancel: &CancelFlag,
    emit: &dyn Fn(ChartConversionProgress),
    options: ConversionOptions,
    script: Option<&Path>,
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
    let resolved_script = match script {
        Some(path) => path.to_path_buf(),
        None => match resolve_conversion_script() {
            Ok(path) => path,
            Err(reason) => return emit_failure(&base, emit, reason, &scratch_dir),
        },
    };
    let command = build_conversion_command(
        &staged_target,
        &resolved_script,
        &scratch_dir,
        options.ignore_updates,
    );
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

    let budget = options.budget;
    let started = Instant::now();
    let mut watchdog = WatchdogState::new(started);
    let mut last_heartbeat = started;
    let mut exit_status = None;
    let mut cancelled = false;
    let mut timed_out: Option<(TimeoutBound, String)> = None;
    loop {
        if cancel.is_cancelled() {
            terminate_child(&mut child, job_id);
            cancelled = true;
            break;
        }
        let now = Instant::now();
        if now.saturating_duration_since(last_heartbeat) >= HEARTBEAT_INTERVAL {
            last_heartbeat = now;
            watchdog.observe_bytes(staging_size(&scratch_dir), now, budget.min_growth);
            emit(sample_event(&base, "heartbeat", &watchdog.sample(now), &budget));
        }
        let sample = watchdog.sample(now);
        let action = watchdog_action(sample, watchdog.stall_reported, &budget);
        match action {
            WatchdogAction::QuietTimeout | WatchdogAction::HardTimeout => {
                let bound = if action == WatchdogAction::HardTimeout {
                    TimeoutBound::Hard
                } else {
                    TimeoutBound::Quiet
                };
                let reason = timeout_reason(bound, &sample, &budget);
                let mut trigger = sample_event(&base, "timeout", &sample, &budget);
                trigger.line = Some(reason.clone());
                emit(trigger);
                log::warn!(
                    "chart: conversion job {job_id} ({entry_id}) timed out after {}s on the {} bound — {reason}",
                    sample.elapsed.as_secs(),
                    bound.key()
                );
                terminate_child(&mut child, job_id);
                timed_out = Some((bound, reason));
                break;
            }
            WatchdogAction::Stall => {
                watchdog.stall_reported = true;
                let mut event = sample_event(&base, "stall", &sample, &budget);
                event.line = Some(format!(
                    "no converter output for {}s; {}; {} staged — still running (Cancel stays available)",
                    sample.idle.as_secs(),
                    quiet_clause(&sample, &budget),
                    format_bytes(sample.staging_bytes),
                ));
                emit(event);
                log::warn!(
                    "chart: conversion job {job_id} ({entry_id}) has produced no output for {}s; {}; {} staged — still running",
                    sample.idle.as_secs(),
                    quiet_clause(&sample, &budget),
                    format_bytes(sample.staging_bytes)
                );
            }
            WatchdogAction::None => {}
        }
        match rx.recv_timeout(CANCEL_POLL) {
            Ok((stream, line)) => {
                let now = Instant::now();
                watchdog.note_output(now);
                let mut event = base(if stream == "stderr" { "stderr" } else { "stdout" });
                event.stream = Some(stream);
                event.line = Some(line);
                event.elapsed_secs = Some(watchdog.sample(now).elapsed.as_secs());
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
    if let Some((bound, reason)) = timed_out {
        // Do not join the readers: the killed child tree may still hold the pipes.  The trigger
        // event went out first; the terminal `timed_out` precedes the staging sweep, which is the
        // same teardown a cancel runs.
        drop(stdout_reader);
        drop(stderr_reader);
        let now = Instant::now();
        let sample = watchdog.sample(now);
        let mut terminal = sample_event(&base, "timed_out", &sample, &budget);
        terminal.line = Some(reason.clone());
        emit(terminal);
        cleanup_scratch(&scratch_dir);
        cleanup_job_staging(&target.charts_root, job_id);
        log::warn!(
            "chart: conversion job {job_id} ({entry_id}) timed out on the {} bound — converter child tree terminated and staging swept",
            bound.key()
        );
        return ConversionRunResult::TimedOut { bound, reason };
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
    // reports Failed (the published files stay; install re-validates them anyway).  A probe run
    // verifies the staged pair and stops — nothing reaches the converted inbox.
    let verified = if options.publish {
        publish_converted(target, &staged_archive, &staged_receipt)
            .and_then(|()| verify_converted(&target.charts_root, &target.entry))
            .map(|_| ())
    } else {
        verify_staged_pair(&target.entry, &staged_archive, &staged_receipt)
    };
    match verified {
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

    fn node_available() -> bool {
        Command::new(resolve_node())
            .arg("--version")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|status| status.success())
            .unwrap_or(false)
    }

    #[test]
    fn watchdog_bounds_fire_on_growth_and_hard_ceiling_only_at_their_boundaries() {
        let budget = WatchdogBudget::defaults();
        assert_eq!(
            budget,
            WatchdogBudget {
                stall_warn: STALL_IDLE,
                quiet: Some(QUIET_TIMEOUT_DEFAULT),
                hard: Some(HARD_TIMEOUT_DEFAULT),
                min_growth: MIN_GROWTH_DEFAULT,
            },
            "the shipped defaults are the bounds under test"
        );
        let sample = |elapsed: u64, idle: u64, no_growth: u64| WatchdogSample {
            elapsed: Duration::from_secs(elapsed),
            idle: Duration::from_secs(idle),
            ms_since_growth: no_growth * 1000,
            staging_bytes: 0,
            growth_bytes: 0,
        };
        assert_eq!(
            watchdog_action(sample(600, 600, 2), false, &budget),
            WatchdogAction::Stall,
            "a long silent pass that keeps growing a staging file is warned about, never killed"
        );
        assert_eq!(
            watchdog_action(sample(600, 600, 2), true, &budget),
            WatchdogAction::None,
            "the warning is reported once and the growing pass is left alone"
        );
        assert_eq!(
            watchdog_action(sample(10, 5, 180), false, &budget),
            WatchdogAction::QuietTimeout,
            "a chatty converter whose staged bytes stopped growing is stuck at the bound"
        );
        assert_eq!(
            watchdog_action(sample(10, 5, 179), false, &budget),
            WatchdogAction::None,
            "the quiet bound is not early"
        );
        assert_eq!(
            watchdog_action(sample(1800, 1, 1), false, &budget),
            WatchdogAction::HardTimeout,
            "the hard ceiling fires even while staged bytes keep growing"
        );
        assert_eq!(
            watchdog_action(sample(1799, 1, 1), false, &budget),
            WatchdogAction::None,
            "the hard ceiling is not early"
        );
        assert_eq!(
            watchdog_action(sample(1800, 5, 400), false, &budget),
            WatchdogAction::HardTimeout,
            "the absolute ceiling wins when both bounds are true on one tick"
        );
        assert_eq!(
            watchdog_action(sample(70, 59, 1), false, &budget),
            WatchdogAction::None,
            "before the idle threshold nothing is reported"
        );
        assert_eq!(
            watchdog_action(sample(70, 60, 1), false, &budget),
            WatchdogAction::Stall,
            "the idle threshold itself raises the stall warning"
        );
        assert_eq!(
            watchdog_action(sample(70, 120, 1), true, &budget),
            WatchdogAction::None,
            "a stall is reported once per quiet streak"
        );
        let open = WatchdogBudget {
            stall_warn: STALL_IDLE,
            quiet: None,
            hard: None,
            min_growth: MIN_GROWTH_DEFAULT,
        };
        assert_eq!(
            watchdog_action(sample(10_000, 5, 9_000), false, &open),
            WatchdogAction::None,
            "disabled bounds never fire"
        );
        let quiet_only = WatchdogBudget {
            stall_warn: STALL_IDLE,
            quiet: Some(Duration::from_secs(180)),
            hard: None,
            min_growth: MIN_GROWTH_DEFAULT,
        };
        assert_eq!(
            watchdog_action(sample(99_999, 1, 200), false, &quiet_only),
            WatchdogAction::QuietTimeout,
            "the quiet bound stands on its own when the ceiling is disabled"
        );
    }

    #[test]
    fn watchdog_bounds_parse_strictly_with_defaults_and_zero_disables() {
        let default = Duration::from_secs(180);
        assert_eq!(parse_timeout_override(None, default, "X"), Some(default));
        assert_eq!(parse_timeout_override(Some(""), default, "X"), Some(default));
        assert_eq!(parse_timeout_override(Some("  "), default, "X"), Some(default));
        assert_eq!(
            parse_timeout_override(Some("0"), default, "X"),
            None,
            "0 disables the bound"
        );
        assert_eq!(
            parse_timeout_override(Some(" 120 "), default, "X"),
            Some(Duration::from_secs(120))
        );
        assert_eq!(
            parse_timeout_override(Some("-5"), default, "X"),
            Some(default),
            "a malformed value keeps the default rather than disabling the bound"
        );
        assert_eq!(parse_timeout_override(Some("abc"), default, "X"), Some(default));
        assert_eq!(QUIET_TIMEOUT_DEFAULT, Duration::from_secs(180));
        assert_eq!(HARD_TIMEOUT_DEFAULT, Duration::from_secs(1800));
        assert_eq!(CONVERSION_QUIET_ENV, "TMT_CONVERT_QUIET_SECS");
        assert_eq!(CONVERSION_TIMEOUT_ENV, "TMT_CONVERT_TIMEOUT_SECS");
        assert_eq!(CONVERSION_MIN_GROWTH_ENV, "TMT_CONVERT_MIN_GROWTH_BYTES");
        assert_eq!(MIN_GROWTH_DEFAULT, 1024 * 1024);
        assert_eq!(
            parse_min_growth_bytes(None, MIN_GROWTH_DEFAULT),
            MIN_GROWTH_DEFAULT
        );
        assert_eq!(
            parse_min_growth_bytes(Some(""), MIN_GROWTH_DEFAULT),
            MIN_GROWTH_DEFAULT
        );
        assert_eq!(
            parse_min_growth_bytes(Some("0"), MIN_GROWTH_DEFAULT),
            0,
            "0 makes any byte count as growth"
        );
        assert_eq!(parse_min_growth_bytes(Some(" 2048 "), MIN_GROWTH_DEFAULT), 2048);
        assert_eq!(
            parse_min_growth_bytes(Some("abc"), MIN_GROWTH_DEFAULT),
            MIN_GROWTH_DEFAULT,
            "a malformed floor keeps the default"
        );
    }

    #[test]
    fn staging_growth_resets_the_quiet_clock_only_at_the_floor() {
        let t0 = Instant::now();
        let mut state = WatchdogState::new(t0);
        let floor = 1024u64;
        let later = t0 + Duration::from_secs(200);
        assert_eq!(
            state.sample(later).ms_since_growth,
            200_000,
            "no growth counts from process start"
        );
        // A trickle of bytes is not progress: the quiet clock keeps running (the US1GLBCF hang).
        assert!(!state.observe_bytes(512, later, floor), "512 B is a trickle");
        assert_eq!(
            state.sample(later).ms_since_growth,
            200_000,
            "a trickle never resets the quiet clock"
        );
        assert_eq!(
            state.sample(later).staging_bytes,
            512,
            "the true size is still reported"
        );
        assert_eq!(
            state.sample(later).growth_bytes,
            512,
            "and how far the trickle got toward the floor"
        );
        assert!(
            !state.observe_bytes(1023, later, floor),
            "one byte short of the floor is still a trickle"
        );
        // Reaching the floor is growth: the quiet clock resets and the baseline moves.
        assert!(state.observe_bytes(1024, later, floor));
        assert_eq!(state.sample(later).ms_since_growth, 0);
        assert_eq!(state.sample(later).growth_bytes, 0);
        assert!(
            !state.observe_bytes(1024, later, floor),
            "the same byte count is not growth"
        );
        assert_eq!(
            state.sample(later + Duration::from_secs(30)).ms_since_growth,
            30_000
        );
        // A shrink (a pass replacing a staged file) rebases the baseline without resetting the
        // clock: it is neither growth nor a stall.
        let after_shrink = later + Duration::from_secs(40);
        assert!(!state.observe_bytes(256, after_shrink, floor));
        assert_eq!(state.sample(after_shrink).staging_bytes, 256);
        assert_eq!(
            state.sample(after_shrink).ms_since_growth,
            40_000,
            "a shrink is not growth"
        );
        assert!(
            state.observe_bytes(256 + floor, after_shrink, floor),
            "growth from the rebased baseline counts"
        );
        assert_eq!(state.sample(after_shrink).ms_since_growth, 0);
        // A zero floor means any byte counts (the pre-floor semantics).
        assert!(state.observe_bytes(256 + floor + 1, after_shrink, 0));
        assert!(!state.observe_bytes(256 + floor + 1, after_shrink, 0));
        state.note_output(later);
        assert_eq!(state.sample(later).idle, Duration::ZERO);
        assert!(!state.stall_reported);
        state.stall_reported = true;
        state.note_output(later);
        assert!(!state.stall_reported, "output clears the stall flag for the next streak");
        assert_eq!(
            state.sample(later).elapsed,
            Duration::from_secs(200),
            "elapsed runs from process start"
        );
    }

    #[test]
    fn staging_size_walks_nested_scratch_files_and_ignores_links() {
        let root = temp_dir("staging-size");
        let stage = root.join("gpkg").join("stem");
        fs::create_dir_all(&stage).expect("stage folder");
        fs::write(stage.join("US5HOUCH.gpkg"), vec![0u8; 1024]).expect("gpkg");
        fs::write(root.join("out.pmtiles"), vec![0u8; 512]).expect("archive");
        assert_eq!(staging_size(&root), 1536, "nested staging files are summed");
        assert_eq!(
            staging_size(&root.join("missing")),
            0,
            "a missing folder measures zero"
        );
        assert_eq!(
            staging_size(&root.join("out.pmtiles")),
            512,
            "a single file measures its own length"
        );
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(root.join("out.pmtiles"), root.join("link.pmtiles"))
                .expect("symlink");
            assert_eq!(
                staging_size(&root),
                1536,
                "a symbolic link is never followed"
            );
        }
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn timeout_terminates_the_child_tree_sweeps_staging_and_reports_timed_out() {
        if !node_available() {
            eprintln!("skipping: node is not available to run the conversion fixture");
            return;
        }
        let root = temp_dir("timeout");
        let charts = root.join("charts");
        fs::create_dir_all(charts.join("converted")).expect("charts root");
        let fixture = root.join("hang-fixture.mjs");
        fs::write(
            &fixture,
            "import { mkdirSync, writeFileSync } from \"node:fs\";\n\
             import { join } from \"node:path\";\n\
             const argv = process.argv.slice(2);\n\
             const at = (flag) => argv[argv.indexOf(flag) + 1];\n\
             const scratch = at(\"--scratch\");\n\
             mkdirSync(join(scratch, \"gpkg\"), { recursive: true });\n\
             writeFileSync(join(scratch, \"gpkg\", \"probe.bin\"), Buffer.alloc(8));\n\
             console.log(\"[fixture] staged 8 bytes, now hanging\");\n\
             setInterval(() => {}, 1000);\n",
        )
        .expect("fixture script");
        let target = ConversionTarget {
            charts_root: charts.clone(),
            entry: entry(),
            cell: "US5HOUCH".to_string(),
            revision: "6.0".to_string(),
            bundle_dir: root.join("bundle"),
            archive_path: charts.join("converted").join("key.pmtiles"),
            receipt_path: charts.join("converted").join("key.json"),
        };
        let events: std::cell::RefCell<Vec<ChartConversionProgress>> =
            std::cell::RefCell::new(Vec::new());
        let collect = |event: ChartConversionProgress| events.borrow_mut().push(event);
        let cancel = CancelFlag::new();
        let budget = WatchdogBudget {
            stall_warn: STALL_IDLE,
            quiet: Some(Duration::from_secs(3)),
            hard: None,
            min_growth: MIN_GROWTH_DEFAULT,
        };
        let started = Instant::now();
        let result = run_conversion_with(
            &target,
            "conv-timeout",
            0,
            1,
            &cancel,
            &collect,
            ConversionOptions {
                budget,
                ignore_updates: false,
                publish: true,
            },
            Some(&fixture),
        );
        let elapsed = started.elapsed();
        assert!(
            elapsed < Duration::from_secs(30),
            "the child tree was terminated promptly ({elapsed:?})"
        );
        match &result {
            ConversionRunResult::TimedOut { bound, reason } => {
                assert_eq!(*bound, TimeoutBound::Quiet, "{reason}");
                assert!(reason.contains("no meaningful staging growth"), "{reason}");
                assert!(reason.contains("8 B of 1.0 MB"), "{reason}");
            }
            other => panic!("expected TimedOut, got {other:?}"),
        }
        let captured = events.borrow();
        let phases: Vec<&str> = captured.iter().map(|event| event.phase.as_str()).collect();
        let trigger = phases
            .iter()
            .position(|phase| *phase == "timeout")
            .expect("the timeout trigger was emitted");
        let terminal = phases
            .iter()
            .position(|phase| *phase == "timed_out")
            .expect("the terminal timed_out event was emitted");
        assert!(
            trigger < terminal,
            "the trigger precedes the terminal event: {phases:?}"
        );
        let last = captured.last().expect("events");
        assert_eq!(last.phase, "timed_out");
        assert_eq!(
            last.staging_bytes,
            Some(8),
            "the terminal event carries the measured staging bytes"
        );
        assert!(
            last.ms_since_growth.unwrap_or(0) >= 3_000,
            "ms_since_growth: {:?}",
            last.ms_since_growth
        );
        assert_eq!(last.quiet_timeout_secs, Some(3));
        assert_eq!(
            last.hard_timeout_secs, None,
            "a disabled bound is reported as none, never 0"
        );
        assert_eq!(
            last.growth_bytes,
            Some(8),
            "the 8-byte trickle is measured, and it never counted as growth"
        );
        assert_eq!(last.min_growth_bytes, Some(MIN_GROWTH_DEFAULT));
        assert!(
            !charts.join(".staging").join("convert-conv-timeout-0").exists(),
            "the staging folder was swept"
        );
        assert!(
            !target.archive_path.exists() && !target.receipt_path.exists(),
            "nothing reached the converted inbox"
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_probe_run_verifies_the_staged_pair_without_touching_the_converted_inbox() {
        let root = temp_dir("probe-verify");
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
        let scratch = charts.join(".staging").join("convert-probe-0");
        fs::create_dir_all(&scratch).expect("scratch");
        let staged_archive = scratch.join("out.pmtiles");
        let staged_receipt = scratch.join("out.json");
        write_converted_pair(&entry, &staged_archive, b"probe-archive", &staged_receipt);

        verify_staged_pair(&entry, &staged_archive, &staged_receipt)
            .expect("a valid staged pair verifies without publishing");
        assert!(
            !target.archive_path.exists() && !target.receipt_path.exists(),
            "a probe run publishes nothing into the converted inbox"
        );
        let probe = conversion_probe_target(&target, &root.join("probe"));
        assert!(
            probe.archive_path.starts_with(root.join("probe"))
                && probe.receipt_path.starts_with(root.join("probe")),
            "a probe target's output stays inside the probe folder"
        );
        assert_eq!(
            probe.archive_path, root.join("probe").join("probe-inbox").join("probe.pmtiles")
        );

        fs::remove_file(&staged_archive).expect("remove archive");
        let err = verify_staged_pair(&entry, &staged_archive, &staged_receipt)
            .expect_err("a missing staged archive is refused");
        assert!(err.contains("no archive"), "{err}");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn timed_out_events_carry_the_staging_and_bound_fields() {
        let base = |phase: &str| job_event("conv-a", Some("noaa-enc:US5HOUCH"), phase, 0, 1);
        let budget = WatchdogBudget::defaults();
        let sample = WatchdogSample {
            elapsed: Duration::from_secs(42),
            idle: Duration::from_secs(7),
            ms_since_growth: 200_500,
            staging_bytes: 4096,
            growth_bytes: 2048,
        };
        let event = sample_event(&base, "heartbeat", &sample, &budget);
        assert_eq!(event.phase, "heartbeat");
        assert_eq!(event.elapsed_secs, Some(42));
        assert_eq!(event.idle_secs, Some(7));
        assert_eq!(event.staging_bytes, Some(4096));
        assert_eq!(event.ms_since_growth, Some(200_500));
        assert_eq!(event.quiet_timeout_secs, Some(180));
        assert_eq!(event.hard_timeout_secs, Some(1800));
        assert_eq!(event.growth_bytes, Some(2048));
        assert_eq!(event.min_growth_bytes, Some(MIN_GROWTH_DEFAULT));
        let open = WatchdogBudget {
            stall_warn: STALL_IDLE,
            quiet: None,
            hard: None,
            min_growth: 0,
        };
        let bare = sample_event(&base, "heartbeat", &sample, &open);
        assert_eq!(
            bare.quiet_timeout_secs, None,
            "a disabled bound is reported as none, never 0"
        );
        assert_eq!(bare.hard_timeout_secs, None);
        assert_eq!(
            bare.min_growth_bytes,
            Some(0),
            "a zero floor is reported as 0 — any byte counts"
        );
        let line = base("stdout");
        assert_eq!(line.staging_bytes, None, "line events carry no sample");
        assert_eq!(line.ms_since_growth, None);
        let quiet = timeout_reason(TimeoutBound::Quiet, &sample, &budget);
        assert!(
            quiet.contains("200s") && quiet.contains("180s") && quiet.contains("4.0 kB"),
            "{quiet}"
        );
        let hard = timeout_reason(TimeoutBound::Hard, &sample, &budget);
        assert!(hard.contains("1800s"), "{hard}");
        let plain = timeout_reason(TimeoutBound::Quiet, &sample, &open);
        assert!(
            plain.contains("no staging growth for 200s") && !plain.contains("meaningful"),
            "with a zero floor the reason keeps the plain no-growth wording: {plain}"
        );
        assert_eq!(format_bytes(0), "0 B");
        assert_eq!(format_bytes(12), "12 B");
        assert_eq!(format_bytes(40 * 1024 * 1024), "40 MB");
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
            false,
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
        assert!(
            !text.contains(&"--ignore-updates".to_string()),
            "an ordinary conversion leaves the S-57 updates applied"
        );
        let probe: Vec<String> = conversion_args(
            &target,
            Path::new("scripts/chart-pipeline/convert-enc.mjs"),
            Path::new("scratch"),
            true,
        )
        .iter()
        .map(|value| value.to_string_lossy().into_owned())
        .collect();
        assert_eq!(
            probe.last().map(String::as_str),
            Some("--ignore-updates"),
            "the bisect probe tells the converter to ignore updates"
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
