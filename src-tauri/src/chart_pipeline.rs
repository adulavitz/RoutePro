// src-tauri/src/chart_pipeline.rs
// The in-app pipeline flush: what an operator runs when a conversion is stuck, a download failed
// half-way, or the staged trees have grown without bound.
//
// Scope is the whole contract.  Two managed trees under the charts directory are the only targets:
//
//   <charts>/.staging/convert-*                    conversion scratch (a runner's own teardown, or a
//                                                  crash's leftovers)
//   <charts>/sources/<adapter>/<cell>/<revision>/  an acquired source bundle, named by its
//                                                  `chart_bundles` row
//
// Everything else is left exactly as it is: an installed `chart-*.pmtiles`, its inventory row and
// the converted inbox (`converted/<key>.{pmtiles,json}` — the receipt the installer verifies) are
// never candidates.  Every candidate is validated by a guard before any removal, and a target the
// guard refuses is reported as an error rather than deleted.
//
// In-flight jobs are cancelled through the existing teardown: `ChartJobs::cancel_all` flips the
// same cancel flag a Cancel press flips, so each runner terminates its own converter tree and
// sweeps its own staging.  This module never kills a process itself.

use std::collections::HashSet;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::Duration;

use serde::Serialize;

use crate::chart_catalog::ChartInstallOutcome;
use crate::chart_convert::ChartConversionOutcome;
use crate::chart_download::ChartJobs;
use crate::chart_inventory::{self, BundleRow};
use crate::chart_source::safe_component;
use crate::db::Db;
use crate::file_ops::safe_relative_path;

/// Copies in flight (the same folder `chart_store.rs` and `db.rs` sweep at start-up).
const STAGING_DIR: &str = ".staging";
/// Acquired source bundles (`<charts>/sources/<adapter>/<cell>/<revision>/`).
const SOURCES_DIR: &str = "sources";
/// The only staging entries the flush claims: a conversion runner's scratch folder.
const CONVERT_PREFIX: &str = "convert-";
/// An installed archive — a name the flush never deletes.
const ARCHIVE_PREFIX: &str = "chart-";
const ARCHIVE_SUFFIX: &str = ".pmtiles";
/// How long a cancelled runner gets to run its own teardown before the sweep starts.  The runner
/// polls its cancel flag every 100 ms (`chart_convert::CANCEL_POLL`); anything it still holds open
/// after that fails to remove and is reported per item rather than silently skipped.
const TEARDOWN_SETTLE: Duration = Duration::from_millis(400);

/// The three flush scopes — the vocabulary the command and the UI share.
pub const FLUSH_QUEUE_AND_STAGING: &str = "queue_and_staging";
pub const FLUSH_SOURCE_BUNDLES: &str = "source_bundles";
pub const FLUSH_FULL_RESET: &str = "full_reset";
/// Every accepted scope value, in the order a refusal names them.
pub const FLUSH_SCOPES: [&str; 3] = [
    FLUSH_QUEUE_AND_STAGING,
    FLUSH_SOURCE_BUNDLES,
    FLUSH_FULL_RESET,
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FlushScope {
    /// Cancel every in-flight job, then sweep `.staging/convert-*`.
    QueueAndStaging,
    /// Purge the source bundles `entry_ids` names — and nothing else.
    SourceBundles,
    /// Cancel, sweep every conversion staging folder, then purge every source bundle under
    /// `sources/`.  Guarded: it needs `confirm`.
    FullReset,
}

impl FlushScope {
    /// Parses one wire scope value, refusing anything outside the vocabulary with the list of what
    /// is accepted (never a silent default — a typo must not become a wipe).
    pub fn parse(value: &str) -> Result<Self, String> {
        match value.trim() {
            FLUSH_QUEUE_AND_STAGING => Ok(Self::QueueAndStaging),
            FLUSH_SOURCE_BUNDLES => Ok(Self::SourceBundles),
            FLUSH_FULL_RESET => Ok(Self::FullReset),
            other => Err(format!(
                "flush scope \"{other}\" is not recognised (expected one of {})",
                FLUSH_SCOPES.join(", ")
            )),
        }
    }

    /// The wire value for this scope.
    pub fn key(self) -> &'static str {
        match self {
            Self::QueueAndStaging => FLUSH_QUEUE_AND_STAGING,
            Self::SourceBundles => FLUSH_SOURCE_BUNDLES,
            Self::FullReset => FLUSH_FULL_RESET,
        }
    }
}

/// One pipeline flush's measured outcome (mirrored in `src/types.ts`).
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ChartPipelineFlush {
    pub scope: String,
    /// In-flight jobs whose cancel flag was flipped (each runner ran its own teardown).
    pub cancelled_jobs: usize,
    pub removed_dirs: usize,
    pub removed_files: usize,
    pub bytes_reclaimed: u64,
    /// Installed archives measured on disk and left exactly as they were — never a deletion target.
    pub skipped_installed: usize,
    /// Per-item reasons something could not be removed.  Empty means everything asked for went.
    pub errors: Vec<String>,
}

/// Refuses a request the flush must not run: an unconfirmed `full_reset`, or a bundle purge that
/// names no entry (a scoped purge with no scope is a wipe by another name).
pub fn validate_flush_request(
    scope: FlushScope,
    entry_ids: &[String],
    confirm: bool,
) -> Result<(), String> {
    match scope {
        FlushScope::FullReset if !confirm => Err(format!(
            "the full pipeline reset removes every source bundle and conversion scratch — \
             pass confirm = true to run it"
        )),
        FlushScope::SourceBundles if entry_ids.iter().all(|id| id.trim().is_empty()) => Err(
            "a source-bundle purge must name at least one entry id".to_string(),
        ),
        _ => Ok(()),
    }
}

/// Lexically proves `candidate` sits strictly inside `base`: every shared component matches, the
/// candidate is deeper, and every component below `base` is a plain name (no `..`, no root, no
/// drive prefix).  The one refusal in front of every removal.
pub fn ensure_strictly_under(base: &Path, candidate: &Path) -> Result<(), String> {
    let base_parts: Vec<Component<'_>> = base.components().collect();
    let candidate_parts: Vec<Component<'_>> = candidate.components().collect();
    if candidate_parts.len() <= base_parts.len() || candidate_parts[..base_parts.len()] != base_parts[..]
    {
        return Err(format!(
            "refusing to remove {} — it is not inside {}",
            candidate.display(),
            base.display()
        ));
    }
    for part in &candidate_parts[base_parts.len()..] {
        if !matches!(part, Component::Normal(_)) {
            return Err(format!(
                "refusing to remove {} — it does not stay inside {}",
                candidate.display(),
                base.display()
            ));
        }
    }
    Ok(())
}

/// Whether a file name is an installed chart archive — a name the flush never deletes.
fn is_installed_archive_name(name: &str) -> bool {
    name.starts_with(ARCHIVE_PREFIX) && name.ends_with(ARCHIVE_SUFFIX)
}

/// The only conversion scratch the flush may touch: `<charts>/.staging/convert-*`.  A name outside
/// that prefix, a path separator, a relative segment or an installed archive name is refused.
pub fn guarded_staging_dir(charts_root: &Path, name: &str) -> Result<PathBuf, String> {
    let safe = safe_component(name)?;
    if is_installed_archive_name(&safe) {
        return Err(format!(
            "refusing to remove {name} — an installed chart archive is never a flush target"
        ));
    }
    if !safe.starts_with(CONVERT_PREFIX) {
        return Err(format!(
            "refusing to remove {name} — the flush only sweeps {CONVERT_PREFIX}* conversion scratch"
        ));
    }
    let staging = charts_root.join(STAGING_DIR);
    let path = staging.join(&safe);
    ensure_strictly_under(&staging, &path)?;
    Ok(path)
}

/// The only source payload the flush may touch: the `<charts>/sources/<adapter>/<cell>/<revision>/`
/// folder a `chart_bundles` row names.  The stored relative path must be exactly those four safe
/// components plus the bundle file, so `sources`, `sources/noaa` and a whole cell folder can never
/// be a target, and an installed archive name is refused outright.
pub fn guarded_bundle_dir(charts_root: &Path, bundle_rel_path: &str) -> Result<PathBuf, String> {
    let relative = safe_relative_path(bundle_rel_path)?;
    let mut parts: Vec<String> = Vec::new();
    for part in relative.components() {
        match part {
            Component::Normal(name) => parts.push(name.to_string_lossy().into_owned()),
            other => {
                return Err(format!(
                    "refusing to purge {bundle_rel_path} — it contains a {other:?} component"
                ))
            }
        }
    }
    if parts.len() != 5 || parts[0] != SOURCES_DIR {
        return Err(format!(
            "refusing to purge {bundle_rel_path} — a source bundle path is \
             {SOURCES_DIR}/<adapter>/<cell>/<revision>/<file>"
        ));
    }
    for part in &parts {
        safe_component(part)?;
    }
    if is_installed_archive_name(&parts[4]) {
        return Err(format!(
            "refusing to purge {bundle_rel_path} — an installed chart archive is never a flush target"
        ));
    }
    let sources = charts_root.join(SOURCES_DIR);
    let dir = charts_root
        .join(&relative)
        .parent()
        .map(Path::to_path_buf)
        .ok_or_else(|| format!("refusing to purge {bundle_rel_path} — it names no folder"))?;
    ensure_strictly_under(&sources, &dir)?;
    Ok(dir)
}

/// What one flush removed so far, plus the per-item reasons anything could not be removed.
#[derive(Default)]
struct FlushTally {
    removed_dirs: usize,
    removed_files: usize,
    bytes_reclaimed: u64,
    errors: Vec<String>,
}

impl FlushTally {
    fn error(&mut self, message: String) {
        log::warn!("chart: pipeline flush — {message}");
        self.errors.push(message);
    }
}

/// Removes one validated tree, counting every folder and file that went and collecting a reason for
/// anything that did not (`false` when something survived, so a caller keeps the row that still
/// describes it).  Links are never followed: a symbolic link is reported, not removed.
fn remove_tree(path: &Path, tally: &mut FlushTally) -> bool {
    let meta = match fs::symlink_metadata(path) {
        Ok(meta) => meta,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return true,
        Err(err) => {
            tally.error(format!("{} could not be inspected ({err})", path.display()));
            return false;
        }
    };
    if meta.file_type().is_symlink() {
        tally.error(format!("refusing to remove the link {}", path.display()));
        return false;
    }
    if meta.is_file() {
        return match fs::remove_file(path) {
            Ok(()) => {
                tally.removed_files += 1;
                tally.bytes_reclaimed += meta.len();
                true
            }
            Err(err) => {
                tally.error(format!("the file {} could not be removed ({err})", path.display()));
                false
            }
        };
    }
    if !meta.is_dir() {
        tally.error(format!(
            "refusing to remove the special file {}",
            path.display()
        ));
        return false;
    }
    let entries = match fs::read_dir(path) {
        Ok(entries) => entries,
        Err(err) => {
            tally.error(format!("the folder {} could not be read ({err})", path.display()));
            return false;
        }
    };
    let mut clean = true;
    for entry in entries {
        match entry {
            Ok(entry) => {
                if !remove_tree(&entry.path(), tally) {
                    clean = false;
                }
            }
            Err(err) => {
                tally.error(format!(
                    "an entry in {} could not be read ({err})",
                    path.display()
                ));
                clean = false;
            }
        }
    }
    if !clean {
        return false;
    }
    match fs::remove_dir(path) {
        Ok(()) => {
            tally.removed_dirs += 1;
            true
        }
        Err(err) => {
            tally.error(format!("the folder {} could not be removed ({err})", path.display()));
            false
        }
    }
}

/// The child directories of `parent` as `(name, path)`, sorted so a flush is deterministic.  A
/// symbolic link is reported as a link rather than descended into.
fn child_dirs(parent: &Path, tally: &mut FlushTally) -> Vec<(String, PathBuf)> {
    let entries = match fs::read_dir(parent) {
        Ok(entries) => entries,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Vec::new(),
        Err(err) => {
            tally.error(format!("the folder {} could not be read ({err})", parent.display()));
            return Vec::new();
        }
    };
    let mut found: Vec<(String, PathBuf)> = Vec::new();
    for entry in entries {
        let entry = match entry {
            Ok(entry) => entry,
            Err(err) => {
                tally.error(format!(
                    "an entry in {} could not be read ({err})",
                    parent.display()
                ));
                continue;
            }
        };
        let name = entry.file_name().to_string_lossy().into_owned();
        match entry.file_type() {
            Ok(file_type) if file_type.is_symlink() => tally.error(format!(
                "refusing to descend into the link {}",
                entry.path().display()
            )),
            Ok(file_type) if file_type.is_dir() => found.push((name, entry.path())),
            Ok(_) => {}
            Err(err) => tally.error(format!(
                "the entry {} could not be inspected ({err})",
                entry.path().display()
            )),
        }
    }
    found.sort_by(|left, right| left.0.cmp(&right.0));
    found
}

/// Sweeps every `<charts>/.staging/convert-*` folder.  A download partial (`noaa-*.part`) or any
/// other staging entry is not conversion scratch and is left where it is.
fn sweep_conversion_staging(charts_root: &Path, tally: &mut FlushTally) {
    let staging = charts_root.join(STAGING_DIR);
    for (name, _path) in child_dirs(&staging, tally) {
        if !name.starts_with(CONVERT_PREFIX) {
            continue;
        }
        let target = match guarded_staging_dir(charts_root, &name) {
            Ok(target) => target,
            Err(reason) => {
                tally.error(reason);
                continue;
            }
        };
        if remove_tree(&target, tally) {
            log::info!("chart: pipeline flush removed the conversion scratch {name}");
        }
    }
}

/// Removes one bundle folder named by a `chart_bundles` row and then its record.  The folder goes
/// first: a partial removal leaves the row standing so the operator can retry, and a row is never
/// dropped while its folder still holds files.
fn purge_bundle(
    charts_root: &Path,
    db: &Db,
    entry_id: &str,
    bundle: &BundleRow,
    tally: &mut FlushTally,
) -> bool {
    let dir = match guarded_bundle_dir(charts_root, &bundle.bundle_rel_path) {
        Ok(dir) => dir,
        Err(reason) => {
            tally.error(format!("{entry_id}: {reason}"));
            return false;
        }
    };
    if !remove_tree(&dir, tally) {
        return false;
    }
    match chart_inventory::delete_bundle(db, entry_id) {
        Ok(_) => {
            log::info!("chart: pipeline flush purged the source bundle of {entry_id}");
            true
        }
        Err(reason) => {
            tally.error(format!(
                "the bundle record for {entry_id} could not be removed ({reason})"
            ));
            false
        }
    }
}

/// Every `<charts>/sources/<adapter>/<cell>/<revision>/` folder still on disk.  The full reset runs
/// this after the row-driven purge, so a bundle a crashed download left behind — or one no catalog
/// row names any more — is reclaimed too, still only under `sources/`.
fn sweep_source_tree(charts_root: &Path, skip: &HashSet<PathBuf>, tally: &mut FlushTally) {
    let sources = charts_root.join(SOURCES_DIR);
    for (adapter, adapter_dir) in child_dirs(&sources, tally) {
        if let Err(reason) = safe_component(&adapter) {
            tally.error(format!("{SOURCES_DIR}/{adapter}: {reason}"));
            continue;
        }
        for (cell, cell_dir) in child_dirs(&adapter_dir, tally) {
            if let Err(reason) = safe_component(&cell) {
                tally.error(format!("{SOURCES_DIR}/{adapter}/{cell}: {reason}"));
                continue;
            }
            for (revision, revision_dir) in child_dirs(&cell_dir, tally) {
                if skip.contains(&revision_dir) {
                    continue;
                }
                if let Err(reason) = safe_component(&revision) {
                    tally.error(format!("{SOURCES_DIR}/{adapter}/{cell}/{revision}: {reason}"));
                    continue;
                }
                if let Err(reason) = ensure_strictly_under(&sources, &revision_dir) {
                    tally.error(reason);
                    continue;
                }
                if remove_tree(&revision_dir, tally) {
                    log::info!(
                        "chart: pipeline flush removed the source bundle \
                         {SOURCES_DIR}/{adapter}/{cell}/{revision}"
                    );
                }
            }
        }
    }
}

/// Installed archives measured on disk — the number the flush leaves exactly as it found them.
fn installed_archives_present(charts_root: &Path, db: &Db) -> Result<usize, String> {
    let rows = chart_inventory::list_archives(db)?;
    Ok(rows
        .iter()
        .filter(|row| charts_root.join(&row.file_name).is_file())
        .count())
}

/// Runs one pipeline flush: validates the request, cancels every in-flight job through the existing
/// teardown, gives the runners a moment to finish it, then sweeps what the scope names — nothing
/// outside `<charts>/.staging/convert-*` and `<charts>/sources/**` is ever a target, and installed
/// `chart-*.pmtiles` files, their inventory rows and the converted inbox (with its receipts) are
/// left exactly as they are.
pub fn flush_pipeline(
    charts_root: &Path,
    db: &Db,
    jobs: &ChartJobs,
    scope: FlushScope,
    entry_ids: &[String],
    confirm: bool,
) -> Result<ChartPipelineFlush, String> {
    validate_flush_request(scope, entry_ids, confirm)?;
    let cancelled = jobs.cancel_all();
    if !cancelled.is_empty() {
        log::warn!(
            "chart: pipeline flush cancelling {} active job(s): {}",
            cancelled.len(),
            cancelled.join(", ")
        );
        std::thread::sleep(TEARDOWN_SETTLE);
    }
    let mut tally = FlushTally::default();
    match scope {
        FlushScope::QueueAndStaging => sweep_conversion_staging(charts_root, &mut tally),
        FlushScope::SourceBundles => {
            let mut named: Vec<String> = Vec::new();
            for entry_id in entry_ids {
                let trimmed = entry_id.trim();
                if !trimmed.is_empty() && !named.iter().any(|seen| seen == trimmed) {
                    named.push(trimmed.to_string());
                }
            }
            for entry_id in &named {
                if let Some(bundle) = chart_inventory::read_bundle(db, entry_id)? {
                    purge_bundle(charts_root, db, entry_id, &bundle, &mut tally);
                }
            }
        }
        FlushScope::FullReset => {
            sweep_conversion_staging(charts_root, &mut tally);
            let bundles = chart_inventory::list_bundles(db)?;
            let mut kept: HashSet<PathBuf> = HashSet::new();
            for bundle in &bundles {
                if !purge_bundle(charts_root, db, &bundle.entry_id, bundle, &mut tally) {
                    if let Ok(dir) = guarded_bundle_dir(charts_root, &bundle.bundle_rel_path) {
                        kept.insert(dir);
                    }
                }
            }
            sweep_source_tree(charts_root, &kept, &mut tally);
        }
    }
    let skipped_installed = installed_archives_present(charts_root, db)?;
    let outcome = ChartPipelineFlush {
        scope: scope.key().to_string(),
        cancelled_jobs: cancelled.len(),
        removed_dirs: tally.removed_dirs,
        removed_files: tally.removed_files,
        bytes_reclaimed: tally.bytes_reclaimed,
        skipped_installed,
        errors: tally.errors,
    };
    log::info!(
        "chart: pipeline flush {} — {} job(s) cancelled, {} folder(s) / {} file(s) removed, \
         {} byte(s) reclaimed, {} installed archive(s) left in place, {} error(s)",
        outcome.scope,
        outcome.cancelled_jobs,
        outcome.removed_dirs,
        outcome.removed_files,
        outcome.bytes_reclaimed,
        outcome.skipped_installed,
        outcome.errors.len()
    );
    Ok(outcome)
}

/* ------------------------------------------------------ purge eligibility -- */
/* A finished run's purge candidates: the entries whose source bundle may be removed without
   touching a converted or installed chart.  Computed here, once, and carried on the outcome so the
   UI never keeps a second copy of the rule. */

fn push_unique(ids: &mut Vec<String>, entry_id: &str) {
    let trimmed = entry_id.trim();
    if !trimmed.is_empty() && !ids.iter().any(|seen| seen == trimmed) {
        ids.push(trimmed.to_string());
    }
}

/// Entry ids a completed conversion run leaves purge-eligible: failed, timed out or cancelled —
/// never one that converted (a verified receipt is kept) and never one that installed.
pub fn purge_eligible(outcome: &ChartConversionOutcome) -> Vec<String> {
    let mut ids: Vec<String> = Vec::new();
    for failure in outcome
        .failed
        .iter()
        .chain(outcome.timed_out.iter())
        .chain(outcome.cancelled.iter())
    {
        push_unique(&mut ids, &failure.entry_id);
    }
    ids
}

/// The same rule for a download/install run: failed, skipped or cancelled — never `installed` and
/// never `pending_conversion` (those still need their source bundle to convert).
pub fn purge_eligible_install(outcome: &ChartInstallOutcome) -> Vec<String> {
    let mut ids: Vec<String> = Vec::new();
    for entry_id in outcome
        .failed
        .iter()
        .map(|item| &item.entry_id)
        .chain(outcome.skipped.iter().map(|item| &item.entry_id))
        .chain(outcome.cancelled.iter().map(|item| &item.entry_id))
    {
        push_unique(&mut ids, entry_id);
    }
    ids
}

/* --------------------------------------------------------- update bisect -- */
/* After a watchdog timeout, re-run the base `.000` alone (updates ignored) and then each update
   prefix `.001`, `.002` … to tell a bad update from an unconvertible base cell.  Pure state
   machine here; the probe itself is the caller's (the command runs the converter per step). */

/// Upper bound on the update files one bisect probes: a NOAA cell ships 0–3 updates, so eight prefix
/// probes already decide "bad update" versus "unconvertible base".
pub const MAX_BISECT_STEPS: usize = 8;

/// The durable verdict keys a finished bisect can leave (`chart_conversion_failures.state`).
pub const BISECT_STATE_UNCONVERTIBLE_BASE: &str = "unconvertible-base";
pub const BISECT_STATE_BAD_UPDATE: &str = "bad-update";
pub const BISECT_STATE_TRANSIENT: &str = "transient";
pub const BISECT_STATE_INCONCLUSIVE: &str = "inconclusive";
/// A live conversion hit the watchdog (quiet/no-growth or the hard ceiling): the cell is parked in
/// the Plan B holding pen instead of being retried by the next batch.
pub const BISECT_STATE_WATCHDOG_TIMEOUT: &str = "watchdog-timeout";

/// What one bisect probe produced.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum BisectOutcome {
    Converted,
    TimedOut(String),
    Failed(String),
}

/// Where an update bisect stands.  The probe set is a **prefix**: `.000` alone, then
/// `.000 + .001`, then `.000 + .001 + .002` — an S-57 update only applies on top of the updates
/// before it, so a prefix is the only meaningful subset.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum BisectState {
    /// The base `.000` alone, with the driver told to ignore updates, is the first probe.
    BaseProbe { total: usize },
    /// The base plus `updates[..good]` converted; the next probe adds `updates[good]`.
    Prefix { good: usize, total: usize },
    /// Probe `updates[bad]` (with every earlier update) is the first that did not convert.
    BadUpdate {
        last_good: usize,
        bad: usize,
        timed_out: bool,
        reason: String,
    },
    /// The base alone hung or failed: the cell itself cannot be converted.
    UnconvertibleBase { timed_out: bool, reason: String },
    /// The base alone converted but the full set timed out and there are no updates to bisect.
    Transient { reason: String },
    /// More update files than the bisect probes.
    TooManyUpdates { count: usize },
    /// Every prefix converted (anomalous after a timeout — recorded, never hidden).
    Complete { good: usize },
}

impl BisectState {
    /// A terminal state ends the bisect; a probe state asks for one more probe.
    pub fn is_terminal(&self) -> bool {
        !matches!(self, Self::BaseProbe { .. } | Self::Prefix { .. })
    }
}

/// The probe plan: the base alone, then each update prefix, capped at `max_steps` updates.
pub fn bisect_plan(updates: &[String], max_steps: usize) -> Vec<Vec<String>> {
    let capped = updates.len().min(max_steps);
    let mut plan: Vec<Vec<String>> = Vec::with_capacity(capped + 1);
    plan.push(Vec::new());
    for count in 1..=capped {
        plan.push(updates[..count].to_vec());
    }
    plan
}

/// One probe's outcome folded into the bisect state.  A terminal state is returned unchanged, so
/// folding an extra outcome can never restart a finished bisect.
pub fn bisect_advance(state: BisectState, outcome: BisectOutcome) -> BisectState {
    match (state, outcome) {
        (BisectState::BaseProbe { total: 0 }, BisectOutcome::Converted) => BisectState::Transient {
            reason: "the full set timed out but the base .000 alone converted and there are no \
                     update files to bisect — a transient or environmental hang"
                .to_string(),
        },
        (BisectState::BaseProbe { total }, BisectOutcome::Converted) => {
            BisectState::Prefix { good: 0, total }
        }
        (BisectState::BaseProbe { .. }, BisectOutcome::TimedOut(reason)) => {
            BisectState::UnconvertibleBase {
                timed_out: true,
                reason,
            }
        }
        (BisectState::BaseProbe { .. }, BisectOutcome::Failed(reason)) => {
            BisectState::UnconvertibleBase {
                timed_out: false,
                reason,
            }
        }
        (BisectState::Prefix { good, total }, BisectOutcome::Converted) => {
            let next = good + 1;
            if next >= total {
                BisectState::Complete { good: next }
            } else {
                BisectState::Prefix { good: next, total }
            }
        }
        (BisectState::Prefix { good, .. }, BisectOutcome::TimedOut(reason)) => {
            BisectState::BadUpdate {
                last_good: good,
                bad: good,
                timed_out: true,
                reason,
            }
        }
        (BisectState::Prefix { good, .. }, BisectOutcome::Failed(reason)) => {
            BisectState::BadUpdate {
                last_good: good,
                bad: good,
                timed_out: false,
                reason,
            }
        }
        (terminal, _) => terminal,
    }
}

/// Drives one bisect: `probe` runs the converter for one update prefix (an empty slice is the
/// base-only probe) and answers what happened.  The first terminal state wins.
pub fn run_bisect<P>(updates: &[String], max_steps: usize, mut probe: P) -> BisectState
where
    P: FnMut(&[String]) -> BisectOutcome,
{
    if updates.len() > max_steps {
        return BisectState::TooManyUpdates {
            count: updates.len(),
        };
    }
    let plan = bisect_plan(updates, max_steps);
    let mut state = BisectState::BaseProbe {
        total: updates.len(),
    };
    for step in plan {
        if state.is_terminal() {
            break;
        }
        state = bisect_advance(state, probe(&step));
    }
    state
}

/// What a finished bisect (or a live watchdog timeout) leaves as a durable verdict — stored keyed
/// by `(entry_id, revision)`.  `holding_pen` is the Plan B flag: a held cell is skipped by the
/// pipeline planner until an operator releases it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ConversionFailureVerdict {
    pub state: &'static str,
    pub bad_update: String,
    pub last_good: String,
    pub reason: String,
    pub timed_out: bool,
    pub holding_pen: bool,
}

/// The verdict a terminal bisect state leaves, naming the actual update files; `None` while the
/// bisect is still running.  A hanging base alone parks the cell in the Plan B holding pen; a bad
/// update, a transient hang or an inconclusive bisect does not (the cell is still convertible).
pub fn bisect_verdict(state: &BisectState, updates: &[String]) -> Option<ConversionFailureVerdict> {
    match state {
        BisectState::UnconvertibleBase { timed_out, reason } => {
            Some(ConversionFailureVerdict {
                state: BISECT_STATE_UNCONVERTIBLE_BASE,
                bad_update: String::new(),
                last_good: String::new(),
                reason: reason.clone(),
                timed_out: *timed_out,
                holding_pen: true,
            })
        }
        BisectState::BadUpdate {
            last_good,
            bad,
            timed_out,
            reason,
        } => Some(ConversionFailureVerdict {
            state: BISECT_STATE_BAD_UPDATE,
            bad_update: updates.get(*bad).cloned().unwrap_or_default(),
            last_good: if *last_good == 0 {
                String::new()
            } else {
                updates.get(last_good - 1).cloned().unwrap_or_default()
            },
            reason: reason.clone(),
            timed_out: *timed_out,
            holding_pen: false,
        }),
        BisectState::Transient { reason } => Some(ConversionFailureVerdict {
            state: BISECT_STATE_TRANSIENT,
            bad_update: String::new(),
            last_good: String::new(),
            reason: reason.clone(),
            timed_out: true,
            holding_pen: false,
        }),
        BisectState::TooManyUpdates { count } => Some(ConversionFailureVerdict {
            state: BISECT_STATE_INCONCLUSIVE,
            bad_update: String::new(),
            last_good: String::new(),
            reason: format!(
                "{count} update files is more than the {MAX_BISECT_STEPS} the bisect probes"
            ),
            timed_out: true,
            holding_pen: false,
        }),
        BisectState::Complete { good } => Some(ConversionFailureVerdict {
            state: BISECT_STATE_INCONCLUSIVE,
            bad_update: String::new(),
            last_good: updates.get(good.saturating_sub(1)).cloned().unwrap_or_default(),
            reason: format!(
                "all {good} update prefix(es) converted after a timed-out full run — the hang did not reproduce"
            ),
            timed_out: false,
            holding_pen: false,
        }),
        BisectState::BaseProbe { .. } | BisectState::Prefix { .. } => None,
    }
}

/// The verdict a live watchdog timeout leaves: the cell goes straight into the Plan B holding pen,
/// because the converter could not finish it inside its budget and a batch must not retry it
/// silently on every run.
pub fn watchdog_verdict(reason: &str) -> ConversionFailureVerdict {
    ConversionFailureVerdict {
        state: BISECT_STATE_WATCHDOG_TIMEOUT,
        bad_update: String::new(),
        last_good: String::new(),
        reason: reason.to_string(),
        timed_out: true,
        holding_pen: true,
    }
}

/// Whether `name` is an S-57 update file of `cell` (`<CELL>.NNN`, `.000` excluded).
fn is_update_file_name(cell: &str, name: &str) -> bool {
    if !name.is_ascii() || name.len() != cell.len() + 4 {
        return false;
    }
    let (stem, suffix) = name.split_at(cell.len());
    if !stem.eq_ignore_ascii_case(cell) {
        return false;
    }
    let Some(digits) = suffix.strip_prefix('.') else {
        return false;
    };
    digits.len() == 3 && digits.chars().all(|ch| ch.is_ascii_digit()) && digits != "000"
}

/// The `.NNN` update files beside a cell's base file, sorted by their numeric suffix.
pub fn list_update_files(cell_dir: &Path, cell: &str) -> Result<Vec<String>, String> {
    let cell_component = safe_component(cell)?;
    let entries = fs::read_dir(cell_dir).map_err(|err| {
        format!(
            "the bundle folder {} could not be read ({err})",
            cell_dir.display()
        )
    })?;
    let mut updates: Vec<String> = Vec::new();
    for entry in entries {
        let entry = match entry {
            Ok(entry) => entry,
            Err(err) => {
                log::warn!(
                    "chart: an entry in {} could not be read ({err})",
                    cell_dir.display()
                );
                continue;
            }
        };
        let is_file = match entry.file_type() {
            Ok(kind) => kind.is_file(),
            Err(err) => {
                log::warn!(
                    "chart: {} could not be inspected ({err})",
                    entry.path().display()
                );
                false
            }
        };
        if !is_file {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if is_update_file_name(&cell_component, &name) {
            updates.push(name);
        }
    }
    let offset = cell_component.len() + 1;
    updates.sort_by(|left, right| left[offset..].cmp(&right[offset..]));
    Ok(updates)
}

/// Removes one bisect probe folder.  A missing folder is expected (the runner sweeps its own
/// scratch); anything else is recorded rather than swallowed.
pub(crate) fn discard_probe_dir(path: &Path) {
    match fs::remove_dir_all(path) {
        Ok(()) => {}
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
        Err(err) => log::warn!(
            "chart: the bisect probe folder {} could not be removed ({err})",
            path.display()
        ),
    }
}

fn copy_probe_file(source: &Path, dest: &Path) -> Result<(), String> {
    fs::copy(source, dest).map(|_| ()).map_err(|err| {
        format!(
            "{} could not be copied into the bisect probe ({err})",
            source.display()
        )
    })
}

/// Copies the base `.000` and exactly the named update files into an isolated probe bundle
/// `<dest>/ENC_ROOT/<cell>/`.  Only the named files are copied — never a directory copy — so
/// nothing else from the source bundle (other cells, `CATALOG.031`, updates that were not asked
/// for) can reach the probe.
pub fn stage_bisect_bundle(
    source_cell_dir: &Path,
    cell: &str,
    updates: &[String],
    dest_bundle: &Path,
) -> Result<PathBuf, String> {
    let cell_component = safe_component(cell)?;
    let base_name = format!("{cell_component}.000");
    let dest_dir = dest_bundle.join("ENC_ROOT").join(&cell_component);
    fs::create_dir_all(&dest_dir).map_err(|err| {
        format!(
            "the bisect probe bundle {} could not be created ({err})",
            dest_dir.display()
        )
    })?;
    let base = source_cell_dir.join(&base_name);
    if !base.is_file() {
        return Err(format!(
            "the bundle has no {base_name} — download the bundle again"
        ));
    }
    copy_probe_file(&base, &dest_dir.join(&base_name))?;
    for update in updates {
        let name = update.trim();
        if !is_update_file_name(&cell_component, name) {
            return Err(format!(
                "\"{name}\" is not a {cell_component}.NNN update file of this cell"
            ));
        }
        let source = source_cell_dir.join(name);
        if !source.is_file() {
            return Err(format!("the bundle has no update file {name}"));
        }
        copy_probe_file(&source, &dest_dir.join(name))?;
    }
    Ok(dest_bundle.to_path_buf())
}

/// One entry's finished bisect, as the command answers (mirrored in `src/types.ts`).
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ChartBisectResult {
    pub entry_id: String,
    pub title: String,
    /// `unconvertible-base` | `bad-update` | `transient` | `inconclusive`.
    pub state: String,
    pub bad_update: String,
    pub last_good: String,
    pub reason: String,
    pub timed_out: bool,
    /// Whether the recorded verdict parks the cell in the Plan B holding pen.
    pub holding_pen: bool,
    /// How many converter probes this bisect spent.
    pub probes: usize,
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    use crate::chart::ChartBounds;
    use crate::chart_inventory::ArchiveRow;

    struct Scratch(PathBuf);

    impl Scratch {
        fn new(label: &str) -> Self {
            let unique = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|elapsed| elapsed.as_nanos())
                .unwrap_or(0);
            let path = std::env::temp_dir().join(format!("tmt-pipeline-{label}-{unique}"));
            fs::create_dir_all(&path).expect("scratch directory");
            Self(path)
        }

        fn charts(&self) -> PathBuf {
            self.0.join("charts")
        }

        fn db(&self) -> Db {
            let data = self.0.join("data");
            fs::create_dir_all(&data).expect("data dir");
            Db::open(&data).expect("db")
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn write_file(path: &Path, bytes: usize) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).expect("fixture parent");
        }
        fs::write(path, vec![b'x'; bytes]).expect("fixture file");
    }

    fn bundle_row(entry_id: &str, rel_path: &str) -> BundleRow {
        BundleRow {
            entry_id: entry_id.to_string(),
            source_id: "noaa-enc".to_string(),
            revision: "6.0".to_string(),
            bundle_sha256: "0".repeat(64),
            bundle_bytes: 100,
            bundle_rel_path: rel_path.to_string(),
            downloaded_epoch_secs: 1,
        }
    }

    fn installed_archive_row(file_name: &str) -> ArchiveRow {
        ArchiveRow {
            archive_id: "archive-installed".to_string(),
            kind: crate::chart_manifest::DEFAULT_KIND.to_string(),
            file_name: file_name.to_string(),
            title: "Installed chart".to_string(),
            catalog_entry_id: "noaa-enc:US5AAAAA".to_string(),
            catalog_issued_epoch_secs: 0,
            installed_epoch_secs: 1,
            bytes: 40,
            payload_sha256: String::new(),
            min_zoom: 8,
            max_zoom: 14,
            bounds: ChartBounds {
                min_longitude: -93.0,
                min_latitude: 29.0,
                max_longitude: -92.0,
                max_latitude: 30.0,
            },
            is_active: true,
            source_revision: "6.0".to_string(),
            band: "harbour".to_string(),
        }
    }

    #[test]
    fn queue_and_staging_flush_cancels_active_jobs_and_sweeps_only_convert_scratch() {
        let scratch = Scratch::new("staging");
        let charts = scratch.charts();
        write_file(&charts.join(".staging").join("convert-job-a-0").join("out.pmtiles"), 12);
        write_file(&charts.join(".staging").join("convert-job-a-1").join("out.json"), 5);
        write_file(&charts.join(".staging").join("noaa-job-a-0.part"), 7);
        write_file(&charts.join("chart-installed.pmtiles"), 32);

        let db = scratch.db();
        let jobs = ChartJobs::new();
        let flag = jobs.begin("conv-live").expect("job registered");

        let outcome = flush_pipeline(&charts, &db, &jobs, FlushScope::QueueAndStaging, &[], false)
            .expect("flush runs");

        assert_eq!(outcome.scope, FLUSH_QUEUE_AND_STAGING);
        assert_eq!(
            outcome.cancelled_jobs, 1,
            "the in-flight job is cancelled through ChartJobs"
        );
        assert!(
            flag.is_cancelled(),
            "the runner sees the same cancel flag a Cancel press flips"
        );
        assert_eq!(outcome.removed_dirs, 2, "both conversion scratch folders went");
        assert_eq!(outcome.removed_files, 2, "one staged file per folder");
        assert_eq!(outcome.bytes_reclaimed, 17, "measured, not assumed");
        assert_eq!(outcome.skipped_installed, 0, "no inventory row exists here");
        assert!(outcome.errors.is_empty(), "{:?}", outcome.errors);
        assert!(!charts.join(".staging").join("convert-job-a-0").exists());
        assert!(!charts.join(".staging").join("convert-job-a-1").exists());
        assert!(
            charts.join(".staging").join("noaa-job-a-0.part").is_file(),
            "a download partial is not conversion scratch"
        );
        assert!(
            charts.join("chart-installed.pmtiles").is_file(),
            "an installed archive is never a target"
        );
    }

    #[test]
    fn source_bundle_purge_is_scoped_to_the_named_entries_and_keeps_installed_charts() {
        let scratch = Scratch::new("bundle");
        let charts = scratch.charts();
        write_file(
            &charts
                .join("sources")
                .join("noaa")
                .join("US5AAAAA")
                .join("6.0")
                .join("bundle.zip"),
            100,
        );
        write_file(
            &charts
                .join("sources")
                .join("noaa")
                .join("US5BBBBB")
                .join("7.0")
                .join("bundle.zip"),
            200,
        );
        write_file(&charts.join("chart-installed.pmtiles"), 40);
        let receipt = charts
            .join("converted")
            .join("noaa-enc_US5AAAAA_12345678.json");
        write_file(&receipt, 24);

        let db = scratch.db();
        chart_inventory::upsert_bundle(
            &db,
            &bundle_row(
                "noaa-enc:US5AAAAA",
                "sources/noaa/US5AAAAA/6.0/bundle.zip",
            ),
        )
        .expect("bundle row");
        chart_inventory::upsert_bundle(
            &db,
            &bundle_row(
                "noaa-enc:US5BBBBB",
                "sources/noaa/US5BBBBB/7.0/bundle.zip",
            ),
        )
        .expect("bundle row");
        chart_inventory::seed_archive(&db, &installed_archive_row("chart-installed.pmtiles"))
            .expect("archive row");

        let jobs = ChartJobs::new();
        let outcome = flush_pipeline(
            &charts,
            &db,
            &jobs,
            FlushScope::SourceBundles,
            &["noaa-enc:US5AAAAA".to_string()],
            false,
        )
        .expect("flush runs");

        assert_eq!(outcome.scope, FLUSH_SOURCE_BUNDLES);
        assert_eq!(outcome.cancelled_jobs, 0);
        assert_eq!(outcome.removed_dirs, 1, "only the named bundle folder went");
        assert_eq!(outcome.removed_files, 1);
        assert_eq!(outcome.bytes_reclaimed, 100);
        assert_eq!(
            outcome.skipped_installed, 1,
            "the installed archive is measured and left in place"
        );
        assert!(outcome.errors.is_empty(), "{:?}", outcome.errors);

        assert!(!charts
            .join("sources")
            .join("noaa")
            .join("US5AAAAA")
            .join("6.0")
            .exists());
        assert!(
            charts
                .join("sources")
                .join("noaa")
                .join("US5BBBBB")
                .join("7.0")
                .join("bundle.zip")
                .is_file(),
            "another entry's bundle is untouched"
        );
        assert!(
            chart_inventory::read_bundle(&db, "noaa-enc:US5AAAAA")
                .expect("read")
                .is_none(),
            "the purged bundle's record is gone"
        );
        assert!(
            chart_inventory::read_bundle(&db, "noaa-enc:US5BBBBB")
                .expect("read")
                .is_some(),
            "the other entry's record stands"
        );
        assert!(
            charts.join("chart-installed.pmtiles").is_file(),
            "an installed archive is never deleted"
        );
        assert!(receipt.is_file(), "the converted receipt is never deleted");
    }

    #[test]
    fn path_guards_refuse_escapes_other_trees_and_installed_targets() {
        let scratch = Scratch::new("guards");
        let charts = scratch.charts();

        assert!(guarded_staging_dir(&charts, "convert-job-a-0").is_ok());
        for refused in [
            "../chart-installed.pmtiles",
            "chart-installed.pmtiles",
            "..",
            "a/b",
            "noaa-job-a-0.part",
            "C:\\Windows\\convert-x",
        ] {
            assert!(
                guarded_staging_dir(&charts, refused).is_err(),
                "staging guard must refuse {refused}"
            );
        }

        let accepted = guarded_bundle_dir(&charts, "sources/noaa/US5HOUCH/6.0/bundle.zip")
            .expect("a well-formed bundle path is accepted");
        assert!(
            accepted.ends_with(Path::new("sources/noaa/US5HOUCH/6.0")),
            "{}",
            accepted.display()
        );
        for refused in [
            "../chart-installed.pmtiles",
            "chart-installed.pmtiles",
            "converted/noaa-enc_US5HOUCH_12345678.pmtiles",
            "sources/noaa/US5HOUCH/bundle.zip",
            "sources/noaa/bundle.zip",
            "sources/bundle.zip",
            "sources/noaa/US5HOUCH/6.0/../7.0/bundle.zip",
            "sources\\noaa\\US5HOUCH\\6.0\\bundle.zip",
            "C:/Windows/system32/bundle.zip",
            "/etc/sources/noaa/US5HOUCH/6.0/bundle.zip",
            "sources/noaa/US5%2FHOUCH/6.0/bundle.zip",
        ] {
            assert!(
                guarded_bundle_dir(&charts, refused).is_err(),
                "bundle guard must refuse {refused}"
            );
        }

        let sources = charts.join("sources");
        assert!(
            ensure_strictly_under(&sources, &sources).is_err(),
            "the tree root itself is never a target"
        );
        assert!(
            ensure_strictly_under(&sources, &charts.join("chart-installed.pmtiles")).is_err(),
            "a sibling tree is never a target"
        );
        assert!(ensure_strictly_under(&sources, &sources.join("noaa")).is_ok());

        // A stored row that points outside the managed tree is refused by the flush, not followed.
        let db = scratch.db();
        write_file(&charts.join("chart-installed.pmtiles"), 9);
        chart_inventory::upsert_bundle(
            &db,
            &bundle_row("noaa-enc:ESCAPE", "../chart-installed.pmtiles"),
        )
        .expect("row");
        let jobs = ChartJobs::new();
        let outcome = flush_pipeline(
            &charts,
            &db,
            &jobs,
            FlushScope::SourceBundles,
            &["noaa-enc:ESCAPE".to_string()],
            false,
        )
        .expect("flush runs");

        assert_eq!(outcome.removed_files, 0, "a refused path deletes nothing");
        assert_eq!(outcome.bytes_reclaimed, 0);
        assert_eq!(outcome.errors.len(), 1, "{:?}", outcome.errors);
        assert!(
            outcome.errors[0].contains("noaa-enc:ESCAPE"),
            "the refusal names the entry: {:?}",
            outcome.errors
        );
        assert!(charts.join("chart-installed.pmtiles").is_file());
        assert!(
            chart_inventory::read_bundle(&db, "noaa-enc:ESCAPE")
                .expect("read")
                .is_some(),
            "the record stands while its folder could not be resolved"
        );
    }

    #[test]
    fn full_reset_is_guarded_and_preserves_every_installed_chart() {
        assert!(
            validate_flush_request(FlushScope::FullReset, &[], false).is_err(),
            "a full reset needs confirmation"
        );
        assert!(
            validate_flush_request(FlushScope::SourceBundles, &[], false).is_err(),
            "a scoped purge must name entries"
        );
        assert!(validate_flush_request(FlushScope::QueueAndStaging, &[], false).is_ok());
        assert!(FlushScope::parse("everything").is_err(), "an unknown scope is refused");
        for key in FLUSH_SCOPES {
            assert_eq!(FlushScope::parse(key).expect("scope parses").key(), key);
        }

        let scratch = Scratch::new("reset");
        let charts = scratch.charts();
        write_file(&charts.join("chart-installed.pmtiles"), 40);
        write_file(
            &charts
                .join("converted")
                .join("noaa-enc_US5AAAAA_12345678.pmtiles"),
            30,
        );
        write_file(
            &charts
                .join("converted")
                .join("noaa-enc_US5AAAAA_12345678.json"),
            20,
        );
        write_file(
            &charts.join(".staging").join("convert-job-a-0").join("out.pmtiles"),
            11,
        );
        write_file(
            &charts
                .join("sources")
                .join("noaa")
                .join("US5AAAAA")
                .join("6.0")
                .join("bundle.zip"),
            100,
        );
        write_file(
            &charts
                .join("sources")
                .join("noaa")
                .join("US5CCCCC")
                .join("9.0")
                .join("bundle.zip"),
            50,
        );

        let db = scratch.db();
        chart_inventory::upsert_bundle(
            &db,
            &bundle_row("noaa-enc:US5AAAAA", "sources/noaa/US5AAAAA/6.0/bundle.zip"),
        )
        .expect("row");
        chart_inventory::seed_archive(&db, &installed_archive_row("chart-installed.pmtiles"))
            .expect("archive row");

        let jobs = ChartJobs::new();
        assert!(
            flush_pipeline(&charts, &db, &jobs, FlushScope::FullReset, &[], false).is_err(),
            "the unconfirmed reset is refused before anything is touched"
        );
        assert!(charts.join("chart-installed.pmtiles").is_file());

        let outcome =
            flush_pipeline(&charts, &db, &jobs, FlushScope::FullReset, &[], true)
                .expect("the confirmed reset runs");

        assert_eq!(outcome.scope, FLUSH_FULL_RESET);
        assert_eq!(
            outcome.removed_dirs, 3,
            "one conversion scratch folder and two source bundles"
        );
        assert_eq!(outcome.removed_files, 3);
        assert_eq!(outcome.bytes_reclaimed, 161);
        assert_eq!(outcome.skipped_installed, 1);
        assert!(outcome.errors.is_empty(), "{:?}", outcome.errors);
        assert!(
            chart_inventory::list_bundles(&db).expect("bundles").is_empty(),
            "every source-bundle record is gone"
        );
        assert!(
            charts.join("chart-installed.pmtiles").is_file(),
            "the installed chart survives a full reset"
        );
        assert!(
            charts
                .join("converted")
                .join("noaa-enc_US5AAAAA_12345678.pmtiles")
                .is_file(),
            "the converted inbox survives a full reset"
        );
        assert!(
            charts
                .join("converted")
                .join("noaa-enc_US5AAAAA_12345678.json")
                .is_file(),
            "the conversion receipt survives a full reset"
        );
    }

    fn conversion_outcome(
        converted: &[&str],
        failed: &[&str],
        timed_out: &[&str],
        cancelled: &[&str],
    ) -> ChartConversionOutcome {
        let failure = |entry_id: &str| crate::chart_convert::ChartConversionFailure {
            entry_id: entry_id.to_string(),
            title: entry_id.to_string(),
            reason: "reason".to_string(),
        };
        ChartConversionOutcome {
            job_id: "conv-test".to_string(),
            converted: converted
                .iter()
                .map(|entry_id| crate::chart_convert::ChartConvertedEntry {
                    entry_id: entry_id.to_string(),
                    title: entry_id.to_string(),
                    verified: true,
                })
                .collect(),
            failed: failed.iter().map(|entry_id| failure(entry_id)).collect(),
            timed_out: timed_out.iter().map(|entry_id| failure(entry_id)).collect(),
            cancelled: cancelled.iter().map(|entry_id| failure(entry_id)).collect(),
            purge_eligible: Vec::new(),
        }
    }

    #[test]
    fn purge_eligible_unions_failed_timed_out_and_cancelled_and_excludes_converted() {
        let outcome = conversion_outcome(
            &["noaa-enc:INSTALLED"],
            &["noaa-enc:FAILEDA", "noaa-enc:FAILEDB"],
            &["noaa-enc:FAILEDA", "noaa-enc:HUNG"],
            &["noaa-enc:CANCELLED"],
        );
        assert_eq!(
            purge_eligible(&outcome),
            vec![
                "noaa-enc:FAILEDA".to_string(),
                "noaa-enc:FAILEDB".to_string(),
                "noaa-enc:HUNG".to_string(),
                "noaa-enc:CANCELLED".to_string(),
            ],
            "failed, timed out and cancelled union in order without duplicates, never converted"
        );
        let clean = conversion_outcome(&["noaa-enc:INSTALLED"], &[], &[], &[]);
        assert!(
            purge_eligible(&clean).is_empty(),
            "a fully converted run leaves nothing to purge"
        );
    }

    #[test]
    fn cancelled_and_timed_out_entries_are_purge_eligible_while_installed_charts_survive() {
        let scratch = Scratch::new("purge-eligible");
        let charts = scratch.charts();
        for cell in ["US5AAAAA", "US5CCCCC"] {
            write_file(
                &charts
                    .join("sources")
                    .join("noaa")
                    .join(cell)
                    .join("6.0")
                    .join("bundle.zip"),
                64,
            );
        }
        write_file(&charts.join("chart-installed.pmtiles"), 40);
        let receipt = charts
            .join("converted")
            .join("noaa-enc_US5AAAAA_12345678.json");
        write_file(&receipt, 24);
        let db = scratch.db();
        chart_inventory::upsert_bundle(
            &db,
            &bundle_row("noaa-enc:US5AAAAA", "sources/noaa/US5AAAAA/6.0/bundle.zip"),
        )
        .expect("bundle row");
        chart_inventory::upsert_bundle(
            &db,
            &bundle_row("noaa-enc:US5CCCCC", "sources/noaa/US5CCCCC/6.0/bundle.zip"),
        )
        .expect("bundle row");
        chart_inventory::seed_archive(&db, &installed_archive_row("chart-installed.pmtiles"))
            .expect("archive row");

        let outcome = conversion_outcome(
            &[],
            &[],
            &["noaa-enc:US5CCCCC"],
            &["noaa-enc:US5AAAAA"],
        );
        let ids = purge_eligible(&outcome);
        assert_eq!(ids.len(), 2, "a cancelled and a timed-out cell are both eligible");

        let jobs = ChartJobs::new();
        let flush = flush_pipeline(
            &charts,
            &db,
            &jobs,
            FlushScope::SourceBundles,
            &ids,
            false,
        )
        .expect("purge runs");

        assert_eq!(flush.removed_dirs, 2, "both purged bundles went");
        assert_eq!(flush.bytes_reclaimed, 128);
        assert_eq!(flush.skipped_installed, 1);
        assert!(flush.errors.is_empty(), "{:?}", flush.errors);
        assert!(chart_inventory::list_bundles(&db).expect("bundles").is_empty());
        assert!(charts.join("chart-installed.pmtiles").is_file());
        assert!(receipt.is_file(), "the converted receipt is untouched");
    }

    #[test]
    fn bisect_plan_is_the_base_plus_each_update_prefix_capped() {
        let updates: Vec<String> = ["US5HOUCH.001", "US5HOUCH.002", "US5HOUCH.003"]
            .iter()
            .map(|name| name.to_string())
            .collect();
        let plan = bisect_plan(&updates, MAX_BISECT_STEPS);
        assert_eq!(plan.len(), 4, "base alone plus one probe per update");
        assert!(plan[0].is_empty(), "the first probe is the base alone");
        assert_eq!(plan[1], vec!["US5HOUCH.001".to_string()]);
        assert_eq!(
            plan[2],
            vec!["US5HOUCH.001".to_string(), "US5HOUCH.002".to_string()]
        );
        assert_eq!(plan[3].len(), 3);
        let many: Vec<String> = (1..=12)
            .map(|index| format!("US5HOUCH.{index:03}"))
            .collect();
        let capped = bisect_plan(&many, MAX_BISECT_STEPS);
        assert_eq!(capped.len(), MAX_BISECT_STEPS + 1, "the cap truncates the plan");
        assert!(bisect_plan(&[], MAX_BISECT_STEPS) == vec![Vec::<String>::new()]);
    }

    #[test]
    fn bisect_transitions_pinpoint_a_bad_update_and_mark_a_hanging_base() {
        let reason = "no staging growth for 180s".to_string();
        assert_eq!(
            bisect_advance(
                BisectState::BaseProbe { total: 2 },
                BisectOutcome::TimedOut(reason.clone())
            ),
            BisectState::UnconvertibleBase {
                timed_out: true,
                reason: reason.clone()
            },
            "a base that hangs alone marks the cell unconvertible"
        );
        assert_eq!(
            bisect_advance(
                BisectState::BaseProbe { total: 2 },
                BisectOutcome::Failed("S-57 -> GeoPackage failed".to_string())
            ),
            BisectState::UnconvertibleBase {
                timed_out: false,
                reason: "S-57 -> GeoPackage failed".to_string()
            }
        );
        assert_eq!(
            bisect_advance(BisectState::BaseProbe { total: 2 }, BisectOutcome::Converted),
            BisectState::Prefix { good: 0, total: 2 },
            "a converted base starts the update prefixes"
        );
        assert_eq!(
            bisect_advance(
                BisectState::Prefix { good: 0, total: 2 },
                BisectOutcome::Converted
            ),
            BisectState::Prefix { good: 1, total: 2 }
        );
        assert_eq!(
            bisect_advance(
                BisectState::Prefix { good: 1, total: 2 },
                BisectOutcome::TimedOut(reason.clone())
            ),
            BisectState::BadUpdate {
                last_good: 1,
                bad: 1,
                timed_out: true,
                reason: reason.clone()
            },
            "the first prefix that does not convert is the culprit"
        );
        assert_eq!(
            bisect_advance(
                BisectState::Prefix { good: 1, total: 2 },
                BisectOutcome::Converted
            ),
            BisectState::Complete { good: 2 }
        );
        assert_eq!(
            bisect_advance(BisectState::BaseProbe { total: 0 }, BisectOutcome::Converted),
            BisectState::Transient {
                reason: "the full set timed out but the base .000 alone converted and there are no \
                         update files to bisect — a transient or environmental hang"
                    .to_string()
            },
            "a base that converts with no updates to bisect is a transient hang"
        );
        let terminal = BisectState::UnconvertibleBase {
            timed_out: true,
            reason: reason.clone(),
        };
        assert!(terminal.is_terminal());
        assert_eq!(
            bisect_advance(terminal.clone(), BisectOutcome::Converted),
            terminal,
            "a finished bisect never restarts"
        );
        assert!(!BisectState::Prefix { good: 0, total: 1 }.is_terminal());
        assert!(!BisectState::BaseProbe { total: 1 }.is_terminal());
    }

    #[test]
    fn bisect_runs_until_a_terminal_state_and_caps_the_probe_count() {
        let updates: Vec<String> = ["US5HOUCH.001", "US5HOUCH.002", "US5HOUCH.003"]
            .iter()
            .map(|name| name.to_string())
            .collect();
        let mut probed: Vec<Vec<String>> = Vec::new();
        let state = run_bisect(&updates, MAX_BISECT_STEPS, |prefix| {
            probed.push(prefix.to_vec());
            if prefix.len() <= 1 {
                BisectOutcome::Converted
            } else {
                BisectOutcome::TimedOut("no staging growth for 180s".to_string())
            }
        });
        assert_eq!(probed.len(), 3, "base, then .001, then .001+.002");
        assert!(probed[0].is_empty());
        assert!(probed[2].len() == 2);
        assert_eq!(
            state,
            BisectState::BadUpdate {
                last_good: 1,
                bad: 1,
                timed_out: true,
                reason: "no staging growth for 180s".to_string()
            }
        );
        let verdict = bisect_verdict(&state, &updates).expect("a terminal state leaves a verdict");
        assert_eq!(verdict.state, BISECT_STATE_BAD_UPDATE);
        assert_eq!(verdict.bad_update, "US5HOUCH.002");
        assert_eq!(verdict.last_good, "US5HOUCH.001");
        assert!(verdict.timed_out);
        assert!(
            !verdict.holding_pen,
            "a single bad update does not quarantine the cell"
        );

        // More updates than the cap: no probe is spent and the verdict says why.
        let many: Vec<String> = (1..=12)
            .map(|index| format!("US5HOUCH.{index:03}"))
            .collect();
        let mut calls = 0usize;
        let capped = run_bisect(&many, MAX_BISECT_STEPS, |_| {
            calls += 1;
            BisectOutcome::Converted
        });
        assert_eq!(calls, 0, "an over-cap bisect probes nothing");
        assert_eq!(capped, BisectState::TooManyUpdates { count: 12 });
        assert_eq!(
            bisect_verdict(&capped, &many).expect("verdict").state,
            BISECT_STATE_INCONCLUSIVE
        );
        assert!(
            bisect_verdict(&BisectState::BaseProbe { total: 1 }, &updates).is_none(),
            "a running bisect has no verdict yet"
        );
    }

    #[test]
    fn a_watchdog_timeout_or_a_hanging_base_parks_the_cell_in_the_plan_b_holding_pen() {
        let reason = "no meaningful staging growth for 180s".to_string();
        let timed_out = watchdog_verdict(&reason);
        assert_eq!(timed_out.state, BISECT_STATE_WATCHDOG_TIMEOUT);
        assert!(timed_out.holding_pen, "a watchdog timeout parks the cell");
        assert!(timed_out.timed_out);
        assert_eq!(timed_out.reason, reason);

        let updates = vec!["US5HOUCH.001".to_string()];
        let base = bisect_verdict(
            &BisectState::UnconvertibleBase {
                timed_out: true,
                reason: reason.clone(),
            },
            &updates,
        )
        .expect("verdict");
        assert_eq!(base.state, BISECT_STATE_UNCONVERTIBLE_BASE);
        assert!(base.holding_pen, "a base that hangs alone stays parked");
        assert!(base.timed_out);

        let bad = bisect_verdict(
            &BisectState::BadUpdate {
                last_good: 0,
                bad: 0,
                timed_out: true,
                reason: reason.clone(),
            },
            &updates,
        )
        .expect("verdict");
        assert!(!bad.holding_pen, "a bad update is convertible around, not quarantined");
        let transient = bisect_verdict(&BisectState::Transient { reason }, &updates).expect("verdict");
        assert!(!transient.holding_pen, "a transient hang is not quarantined");
        let too_many =
            bisect_verdict(&BisectState::TooManyUpdates { count: 12 }, &updates).expect("verdict");
        assert!(!too_many.holding_pen, "an inconclusive bisect is not quarantined");
    }

    #[test]
    fn stage_bisect_bundle_copies_only_the_named_files_into_the_probe() {
        let scratch = Scratch::new("bisect-stage");
        let source = scratch.0.join("bundle").join("ENC_ROOT").join("US5HOUCH");
        write_file(&source.join("US5HOUCH.000"), 100);
        write_file(&source.join("US5HOUCH.001"), 20);
        write_file(&source.join("US5HOUCH.002"), 30);
        write_file(&source.join("CATALOG.031"), 40);
        let probe = scratch.0.join("probe");

        let staged = stage_bisect_bundle(&source, "US5HOUCH", &["US5HOUCH.001".to_string()], &probe)
            .expect("base + one update staged");
        let cell_dir = staged.join("ENC_ROOT").join("US5HOUCH");
        assert!(cell_dir.join("US5HOUCH.000").is_file());
        assert!(cell_dir.join("US5HOUCH.001").is_file());
        assert!(
            !cell_dir.join("US5HOUCH.002").exists(),
            "an unnamed update must not reach the probe"
        );
        assert!(
            !cell_dir.join("CATALOG.031").exists(),
            "nothing else from the bundle is copied"
        );

        for refused in ["../US5HOUCH.001", "US5OTHER.001", "US5HOUCH.000", "US5HOUCH.01"] {
            assert!(
                stage_bisect_bundle(&source, "US5HOUCH", &[refused.to_string()], &scratch.0.join("probe2")).is_err(),
                "the probe must refuse {refused}"
            );
        }
        let listed = list_update_files(&source, "US5HOUCH").expect("updates listed");
        assert_eq!(
            listed,
            vec!["US5HOUCH.001".to_string(), "US5HOUCH.002".to_string()],
            "only .NNN updates are listed, never the base or CATALOG.031"
        );
    }
}
