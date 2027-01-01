// src-tauri/src/chart_store.rs
// Where chart archives live, which one is active, the catalog import, and how an install happens
// without corrupting a read.
//
// No Tauri here (the commands are in `chart_api.rs` / `chart_catalog_api.rs`): everything below is
// testable against a temporary directory and a temporary database.
//
// Layout under `<app_local_data>/charts/`:
//
//   chart-<archive_id>.pmtiles        an installed, immutable archive (multi-install: never retired
//                                     by an activation; only an overwrite/replacement retires one)
//   .staging/                         copies in flight; swept at start-up by `db::sweep_staging`
//   .obsolete/                        superseded archives; swept at start-up the same way
//
// V004 (`chart_archives`) is the inventory and the single `is_active` flag — the exit for the
// sandbox's gate-scoped Rule 11 exception.  The legacy `active.json` pointer is read once, migrated
// into the inventory and never written again (it stays on disk as a backup).
//
// Five invariants the code below exists to hold:
//
//   * **Snapshots, not locks, across I/O.**  A tile read clones the `Arc` under a read lock and does
//     every byte of file work after the guard is gone, so an install can never block a pan and a
//     pan can never block an install.  The `Arc` keeps a retired archive's handle alive until its
//     last reader finishes.
//
//   * **A swap is a flag change, not a copy.**  Activating an installed archive flips `is_active`
//     in one transaction and swaps the in-memory snapshot; every other installed archive stays.
//
//   * **An install is all-or-nothing.**  The payload is staged, verified (size, SHA-256, then
//     `ChartArchive::open` on the staged copy), the row is written and the file is renamed inside
//     one transaction, and only then is the snapshot swapped.  A failure rolls the row back and
//     removes the staged copy; the previous active archive is untouched.
//
//   * **The copy is what is served.**  The freshly renamed file is opened again before it becomes
//     the active snapshot: what is served is what was verified.
//
//   * **A bounded reader cache.**  At most eight open `PmTilesReader` handles (the active chart,
//     the 2-tier MLT underlay and the same-band composited cells); activating a cached archive
//     reuses the open reader, capacity pressure evicts the least-recently-used handle, and an
//     overwrite/reload drops the stale handle before reopening.
//
//   * **Every branch is recorded** (Rule 8): a refusal, a retired file that could not be moved, a
//     missing installed file, a payload with no stated checksum — each is a log line with its reason.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock, RwLock, RwLockWriteGuard};
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::chart::{ChartArchive, ChartArchiveInfo, ChartBounds};
use crate::chart_acquire;
use crate::chart_band;
use crate::chart_catalog::{
    self, CatalogAvailability, ChartCatalogFilter, ChartCatalogSummary, ChartCatalogView,
    ChartInstallOutcome, ChartInstallPlan, ChartInstallRefusal, ChartInstallSkip,
    ChartInstalledEntry,
};
use crate::chart_convert;
use crate::chart_download::{
    build_progress, CancelFlag, ChartDownloadProgress, ProgressMetrics,
};
use crate::chart_inventory::{
    self, ArchiveRow, CatalogEntryRow, CatalogSourceRow,
};
use crate::chart_manifest;
use crate::chart_source::{adapter_for, converted_inbox, entry_key, AcquireContext};
use crate::chart_source_noaa;
use crate::db::{sweep_staging, Db};
use crate::settings::get_current_epoch_secs;

/// File stem prefix of the versioned archives.
const ARCHIVE_PREFIX: &str = "chart-";
const ARCHIVE_SUFFIX: &str = ".pmtiles";
/// The legacy pointer file — read once by the migration, never written again.
pub const ACTIVE_FILE_NAME: &str = "active.json";
/// Copies in flight.  `sweep_staging` is shared with the database module's importer, so the
/// directory name is a parameter there and a constant here.
pub(crate) const STAGING_DIR: &str = ".staging";
/// Superseded archives waiting to be removed.
const OBSOLETE_DIR: &str = ".obsolete";
/// A `.part` copy older than this is abandoned — an hour is far longer than any archive copy.
const STAGING_MAX_AGE: Duration = Duration::from_secs(60 * 60);

/// The legacy `active.json` record (V004 migration input only).  Epoch seconds (Rule 3).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct ActiveChart {
    pub archive_id: String,
    pub file_name: String,
    pub installed_epoch_secs: i64,
}

/// One installed chart archive's coverage — a row of the outline layer the map draws.
///
/// Derived from the inventory (V004), whose bounds came from each archive's own header at install.
/// Mirrored in `src/types.ts` (Rule 11).
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ChartCoverage {
    pub archive_id: String,
    pub title: String,
    /// The catalog/inventory discriminator — `s57-pmtiles` today (mirrors `KNOWN_KINDS`).
    pub kind: String,
    /// What the archive IS to the map — `"navigation"` | `"overlay"`, derived once in Rust from
    /// `kind` (`chart_manifest::chart_role_for`, never stored).  A navigation chart owns framing,
    /// zoom bounds, the scale lock and the viewport auto-switch; an overlay archive is drawn above
    /// it and never takes part in viewport control.  Guards key off this field only.
    pub role: String,
    /// The tier the archive stores its tiles as, read from its own header: `"mlt"` | `"mvt"`
    /// (a reserved type's content type), empty when the header could not be read.  The 2-tier
    /// MLT underlay selects a coarser MLT backdrop from these rows.
    pub tile_type: String,
    pub bounds: ChartBounds,
    /// The EFFECTIVE zoom floor: the archive's own floor, raised by the band policy when the
    /// archive stated none (`min_zoom == 0`).  An archive that declared a floor keeps it exactly,
    /// so every converted NOAA chart is unchanged (`chart_band::effective_min_zoom`).
    pub min_zoom: u8,
    /// The archive's own ceiling — the zoom it can actually serve.
    pub max_zoom: u8,
    /// The usage band the chart was installed as (`chart_band` vocabulary); empty when neither
    /// the inventory nor the active archive's metadata records one.
    pub band: String,
    /// `0` = coarsest … `5` = finest, from the band policy; `None` when no band is recorded.
    /// `pickChartForView` ranks by it before comparing extents.
    pub band_priority: Option<u8>,
    pub installed_epoch_secs: i64,
    /// 0 when the archive was installed without a catalog issue time — never a guessed date.
    pub catalog_issued_epoch_secs: i64,
    /// The catalog entry this archive was installed from; empty for a direct file install, which
    /// therefore never claims a catalog age or an update check.
    pub catalog_entry_id: String,
    /// Adapter revision identity recorded at install (`edtn.updn` for NOAA); empty when unrecorded.
    pub source_revision: String,
    pub is_active: bool,
}

/// What the front end asks for: which archive is active, or why none is.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ChartStatus {
    pub active: Option<ChartArchiveInfo>,
    /// Why there is no active archive — a sentence, never a silent `null` (Rule 8).
    pub reason: Option<String>,
    /// Absolute path of the charts directory, for the support surface.
    pub charts_directory: String,
    /// Versioned archives found on disk, measured at call time.
    pub archives_on_disk: usize,
    /// Every installed chart archive's extent — outlined on the map.
    pub coverage: Vec<ChartCoverage>,
    /// The kind recorded for the active archive, when one is active.
    pub active_kind: Option<String>,
    /// The role of the active archive (`chart_manifest::chart_role_for(active_kind)`): `"navigation"`
    /// for a chart, `None` when nothing is active.  Published beside `active_kind` — the kind stays
    /// the display text, the role is what the guards read.
    pub active_role: Option<String>,
    /// The app-owned low-zoom land backdrop, when it loaded (`chart_api` fills this in).
    pub backdrop: Option<ChartArchiveInfo>,
    /// Why the backdrop is unavailable, when it is.
    pub backdrop_reason: Option<String>,
}

/// Capacity of the open-reader LRU: the active chart, the 2-tier MLT underlay and the up to four
/// same-band composited cells (`MAX_COMPOSITED_CELLS` in `src/chartComposite.ts`) share one
/// reader each, so eight slots leave the active handle and one slab of headroom with no eviction
/// on a viewport that composites a full set.  Measured at ≈ +131 KB private commit per handle
/// (the Phase 1 spike budget), so the ceiling stays bounded.
pub const OPEN_READER_CAPACITY: usize = 8;

/// One cached open archive handle, keyed by its content-derived archive id.
struct OpenReader {
    archive_id: String,
    archive: Arc<ChartArchive>,
}

/// Bounded least-recently-used cache of open chart archives.
///
/// `entries[0]` is the least recently used; `get` and `insert` move the entry to the end, so the
/// eviction order is the access order.  An evicted handle closes with its last in-flight `Arc`
/// clone — a tile read already under way is never interrupted (snapshots, not locks).
struct OpenReaderLru {
    capacity: usize,
    entries: Vec<OpenReader>,
}

impl OpenReaderLru {
    fn new(capacity: usize) -> Self {
        Self {
            capacity: capacity.max(1),
            entries: Vec::new(),
        }
    }

    /// Returns the cached handle for `archive_id`, promoting it to most-recently-used on a hit.
    fn get(&mut self, archive_id: &str) -> Option<Arc<ChartArchive>> {
        let index = self
            .entries
            .iter()
            .position(|entry| entry.archive_id == archive_id)?;
        let entry = self.entries.remove(index);
        let archive = Arc::clone(&entry.archive);
        self.entries.push(entry);
        Some(archive)
    }

    /// Inserts (or replaces) a handle as most-recently-used; returns the evicted least-recently-used
    /// entry when the capacity is exceeded.
    fn insert(&mut self, archive: Arc<ChartArchive>) -> Option<OpenReader> {
        let archive_id = archive.info().archive_id.clone();
        self.entries.retain(|entry| entry.archive_id != archive_id);
        self.entries.push(OpenReader {
            archive_id,
            archive,
        });
        if self.entries.len() > self.capacity {
            return Some(self.entries.remove(0));
        }
        None
    }

    /// Drops the cached handle for `archive_id`; returns it when it was present.
    fn invalidate(&mut self, archive_id: &str) -> Option<Arc<ChartArchive>> {
        let index = self
            .entries
            .iter()
            .position(|entry| entry.archive_id == archive_id)?;
        Some(self.entries.remove(index).archive)
    }

    #[cfg(test)]
    fn len(&self) -> usize {
        self.entries.len()
    }

    #[cfg(test)]
    fn ids(&self) -> Vec<String> {
        self.entries
            .iter()
            .map(|entry| entry.archive_id.clone())
            .collect()
    }
}

/// What a tile lookup against an installed, non-active archive answered — the source of the
/// 2-tier MLT underlay (`chartMltBackdrop.ts`).
#[derive(Debug, PartialEq, Eq)]
pub enum InstalledLookup {
    /// Uncompressed tile bytes of an installed archive.
    Found(Vec<u8>),
    /// An installed archive with no tile here, or a zoom outside the archive's own range.
    Empty,
    /// No installed inventory row names this id — the caller decides (a retired/unknown id).
    NotInstalled,
}

/// The open-reader state under one lock: which archive is active and the bounded LRU of open
/// readers (the active archive is one of the cached entries).
struct ReaderState {
    active_id: Option<String>,
    readers: OpenReaderLru,
}

/// The store: one root directory, the shared database, one active archive + a bounded open-reader
/// LRU (capacity [`OPEN_READER_CAPACITY`]).
pub struct ChartStore {
    root: PathBuf,
    db: Arc<Db>,
    readers: RwLock<ReaderState>,
    /// A stale-archive tile request is expected exactly once per swap (a tile already in flight).
    stale_logged: AtomicBool,
    /// One line the first time an archive answers a tile over IPC — proof the protocol reached
    /// Rust.  Reset on every activation.
    tile_served_logged: AtomicBool,
    /// One line the first time any installed underlay archive answers a tile over IPC (once per
    /// session — a later underlay selection is not logged again).
    underlay_logged: AtomicBool,
    /// One install/activation/import at a time — a second concurrent request is refused with a
    /// reason instead of racing the first over the staging directory and the inventory.
    install_in_progress: AtomicBool,
    /// The last A3 (overlap-inheritance) answer per archive id, keyed by the neighbour id set it
    /// was computed from.  A datum lookup opens up to `MAX_DATUM_NEIGHBOURS` neighbouring archives
    /// and `status()` runs on every chart event, so the answer is remembered until the neighbour
    /// set changes (an install or a removal — archive ids are content-derived, so a replaced file
    /// is a different id and misses the memo on its own).
    datum_memo: Mutex<HashMap<String, (String, Option<InheritedDatum>)>>,
}

/// Drops the busy flag however the operation ends (success, refusal or panic).
struct InstallBusy<'a> {
    flag: &'a AtomicBool,
}

impl Drop for InstallBusy<'_> {
    fn drop(&mut self) {
        self.flag.store(false, Ordering::SeqCst);
    }
}

/// The outcome of one staged copy being committed to the inventory.
struct CommittedInstall {
    info: ChartArchiveInfo,
    activated: bool,
}

/// One verified specialty overlay copy waiting to be committed (row + rename in one transaction;
/// the row is never the active chart).
pub struct StagedSpecialty {
    /// The staged copy under `.staging/convert-specialty-<archive_id>/`.
    pub staged: PathBuf,
    /// Where the archive lands inside the charts root (`chart-<archive_id>.pmtiles`).
    pub final_path: PathBuf,
    pub file_name: String,
    /// The overlay kind (`boem-blocks` | `usace-survey`) — asserted overlay-only by the store.
    pub kind: String,
    /// The archive as `ChartArchive::open` read the staged copy back.
    pub info: ChartArchiveInfo,
    /// SHA-256 of the staged copy — the bytes that will be served.
    pub payload_sha256: String,
}

/// What one specialty overlay commit did.
pub struct CommittedSpecialty {
    pub info: ChartArchiveInfo,
    /// The identical archive was already installed — nothing was written.
    pub already_installed: bool,
    /// Archives of the same overlay kind superseded by this commit (their files are retired).
    pub replaced_archive_ids: Vec<String>,
}

/// One verified copy waiting to be committed (file renamed + row written in one transaction).
struct StagedInstall {
    /// Empty for a picker-installed file, the catalog entry id for a catalog install.
    entry_id: String,
    kind: String,
    /// The catalog entry's own title.  Preferred over the archive's embedded name: every
    /// pre-baked OpenWaters archive calls itself "chartplotter", which names no chart.
    title: String,
    /// The usage band the catalog offered the chart as (already normalised); empty when unknown.
    band: String,
    catalog_issued_epoch_secs: i64,
    staged: PathBuf,
    final_path: PathBuf,
    file_name: String,
    info: ChartArchiveInfo,
    payload_sha256: String,
    /// Adapter revision identity carried into the inventory row (`edtn.updn` for NOAA; empty otherwise).
    source_revision: String,
}

/// What one catalog entry produced: installed/overwritten, skipped, waiting for conversion, or
/// abandoned by a cancel.
enum EntryResult {
    Installed(ChartInstalledEntry),
    Skipped(ChartInstallSkip),
    Pending(ChartInstallRefusal),
    Cancelled(ChartInstallSkip),
}

fn cancelled_skip(entry: &CatalogEntryRow) -> ChartInstallSkip {
    ChartInstallSkip {
        entry_id: entry.entry_id.clone(),
        title: entry.title.clone(),
        archive_id: String::new(),
        reason: "cancelled by operator".to_string(),
    }
}

/// Removes a specialty staging folder once its staged copy was committed or discarded.  Best
/// effort: a leftover is swept at the next start, and a failure is recorded rather than swallowed.
pub(crate) fn discard_staging_dir(dir: &Path) {
    if !dir.exists() {
        return;
    }
    match fs::remove_dir_all(dir) {
        Ok(()) => log::debug!("chart: removed the specialty staging folder {}", dir.display()),
        Err(err) => log::warn!(
            "chart: the specialty staging folder {} could not be removed ({err})",
            dir.display()
        ),
    }
}

/// The title a chart is DISPLAYED with: the inventory row's title when it records one, else the
/// archive's own metadata name.  Every pre-baked OpenWaters archive calls itself `"chartplotter"`,
/// so the file's own name is not a usable label — the catalog title stored at install is.
fn display_title(row_title: &str, info: &ChartArchiveInfo) -> String {
    let trimmed = row_title.trim();
    if trimmed.is_empty() {
        info.title.clone()
    } else {
        trimmed.to_string()
    }
}

/* --------------------------------------------------------- finding the datum -- */

/// One overlapping archive that states its own datum — a candidate for A3 inheritance.
struct DatumCandidate {
    archive_id: String,
    sounding_datum: String,
    vertical_datum: String,
    band: String,
    cscl: u32,
}

/// The A3 outcome: the datum inherited from an overlapping chart, the archive ids it came from,
/// whether the neighbours disagreed, and — when they did — every other value with the ids that
/// state it.  Nothing is collapsed: the notice names both sides.
#[derive(Clone)]
struct InheritedDatum {
    sounding_datum: String,
    vertical_datum: String,
    sources: Vec<String>,
    conflict: bool,
    conflict_values: Vec<String>,
    conflict_sources: Vec<String>,
}

/// A datum value reduced to the key two charts are compared on: lower-case, parenthetical
/// abbreviations dropped, whitespace collapsed, punctuation trimmed.  `"Mean Low Gulf (MLG)"` and
/// `"Mean low gulf"` are the same datum; `"MLLW"` and `"Mean low gulf"` are not — a conflict is
/// never hidden behind a spelling difference, and never raised for one either.
fn datum_key(value: &str) -> String {
    let without_parens: String = {
        let mut out = String::with_capacity(value.len());
        let mut depth = 0usize;
        for ch in value.chars() {
            match ch {
                '(' => depth += 1,
                ')' => depth = depth.saturating_sub(1),
                _ if depth == 0 => out.push(ch),
                _ => {}
            }
        }
        out
    };
    without_parens
        .chars()
        .map(|ch| if ch.is_alphanumeric() { ch.to_ascii_lowercase() } else { ' ' })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Chooses the datum to inherit from overlapping installed charts: the same usage band first, then
/// the closest compilation scale (`coverage.cscl`), then the archive id so the answer is
/// deterministic.  A candidate that states no datum is ignored — it can neither be chosen nor
/// conflict.  The result also names the neighbours that disagree with the choice, so the notice,
/// the tooltip and the `chart-datum-unrecorded` wording can say so instead of presenting one of
/// several candidates as the only one.
fn choose_inherited_datum(
    target: &ChartArchiveInfo,
    candidates: &[DatumCandidate],
) -> Option<InheritedDatum> {
    let stated: Vec<&DatumCandidate> = candidates
        .iter()
        .filter(|candidate| {
            candidate.archive_id != target.archive_id
                && !candidate.sounding_datum.trim().is_empty()
        })
        .collect();
    if stated.is_empty() {
        return None;
    }
    let target_priority = crate::chart_band::priority_for(&target.band);
    let rank = |candidate: &DatumCandidate| -> (u8, u64, String) {
        let band_rank = match (
            target_priority,
            crate::chart_band::priority_for(&candidate.band),
        ) {
            (Some(mine), Some(theirs)) => u8::from(mine != theirs) + mine.abs_diff(theirs),
            _ => 9,
        };
        let scale_rank = match (target.cscl, candidate.cscl) {
            (0, _) | (_, 0) => u64::from(u32::MAX),
            (mine, theirs) => u64::from(mine.abs_diff(theirs)),
        };
        (band_rank, scale_rank, candidate.archive_id.clone())
    };
    let mut ordered = stated.clone();
    ordered.sort_by_key(|candidate| rank(candidate));
    let chosen = ordered[0];
    let chosen_key = datum_key(&chosen.sounding_datum);
    let mut conflict_values: Vec<String> = Vec::new();
    let mut conflict_sources: Vec<String> = Vec::new();
    let mut sources: Vec<String> = Vec::new();
    for candidate in &ordered {
        if datum_key(&candidate.sounding_datum) == chosen_key {
            if !sources.contains(&candidate.archive_id) {
                sources.push(candidate.archive_id.clone());
            }
            continue;
        }
        let value = candidate.sounding_datum.trim().to_string();
        if !conflict_values.contains(&value) {
            conflict_values.push(value);
        }
        if !conflict_sources.contains(&candidate.archive_id) {
            conflict_sources.push(candidate.archive_id.clone());
        }
    }
    Some(InheritedDatum {
        sounding_datum: chosen.sounding_datum.trim().to_string(),
        vertical_datum: chosen.vertical_datum.trim().to_string(),
        sources,
        conflict: !conflict_values.is_empty(),
        conflict_values,
        conflict_sources,
    })
}

/// The most overlapping neighbours A3 will open for one archive.  Bounded on purpose: the tier
/// reads neighbour archives, and `status()` is called often — the closest few by band are enough
/// to name a source and to catch a disagreement.
const MAX_DATUM_NEIGHBOURS: usize = 4;

/// The progress/cancel context for one install job — built by the command from the managed
/// `ChartJobs` registry and the app handle.
pub struct InstallJob<'a> {
    pub job_id: &'a str,
    pub cancel: &'a CancelFlag,
    pub emit: &'a dyn Fn(ChartDownloadProgress),
}

impl InstallJob<'_> {
    fn emit_phase(
        &self,
        entry_id: Option<&str>,
        phase: &str,
        index: usize,
        count: usize,
        bytes: u64,
        total: Option<u64>,
    ) {
        (self.emit)(build_progress(
            self.job_id,
            entry_id,
            phase,
            index,
            count,
            bytes,
            total,
            ProgressMetrics {
                bytes_remaining: total.map(|value| value.saturating_sub(bytes)),
                eta_seconds: None,
                bytes_per_second: None,
            },
        ));
    }
}

impl ChartStore {
    /// Opens the store over `root`, creating it, sweeping abandoned files, migrating a legacy
    /// pointer and loading the active archive from the inventory.
    pub fn open(root: PathBuf, db: Arc<Db>) -> Self {
        if let Err(err) = fs::create_dir_all(&root) {
            log::error!("chart: {} could not be created ({err})", root.display());
        }
        sweep_staging(&root, STAGING_DIR, "chart archive copy", STAGING_MAX_AGE);
        sweep_staging(&root, OBSOLETE_DIR, "retired chart archive", Duration::ZERO);

        let store = Self {
            root,
            db,
            readers: RwLock::new(ReaderState {
                active_id: None,
                readers: OpenReaderLru::new(OPEN_READER_CAPACITY),
            }),
            stale_logged: AtomicBool::new(false),
            tile_served_logged: AtomicBool::new(false),
            underlay_logged: AtomicBool::new(false),
            install_in_progress: AtomicBool::new(false),
            datum_memo: Mutex::new(HashMap::new()),
        };
        store.migrate_legacy_pointer();
        store.load_active();
        store.sweep_orphans();
        store
    }

    /// The charts directory.
    pub fn root(&self) -> &Path {
        &self.root
    }

    /// The shared database handle — the pipeline flush reads and deletes bundle rows through it.
    pub fn db(&self) -> &Db {
        &self.db
    }

    fn lock_readers(&self) -> RwLockWriteGuard<'_, ReaderState> {
        match self.readers.write() {
            Ok(guard) => guard,
            Err(err) => {
                log::error!("chart: the reader-cache lock was poisoned ({err})");
                err.into_inner()
            }
        }
    }

    /// Clones the active archive handle out of the reader cache (promoting it to
    /// most-recently-used) — the only thing done while holding the lock.
    pub fn snapshot(&self) -> Option<Arc<ChartArchive>> {
        let mut state = self.lock_readers();
        let active_id = state.active_id.clone()?;
        state.readers.get(&active_id)
    }

    /// The active archive's record with its sounding datum resolved across every tier — what the
    /// chart scan and the chart fingerprint read (they work from a snapshot, not from `status()`).
    pub fn resolved_snapshot(&self) -> Option<ChartArchiveInfo> {
        self.snapshot().map(|archive| {
            let resolved = self.resolved_info(archive.info());
            self.log_datum_trace(archive.as_ref(), &resolved);
            resolved
        })
    }

    /// Whether two archives' **declared bounds** intersect — the A3 overlap test.  The archive's own
    /// header bounds, never a guessed footprint.
    fn bounds_intersect(a: &ChartBounds, b: &ChartBounds) -> bool {
        a.min_longitude <= b.max_longitude
            && a.max_longitude >= b.min_longitude
            && a.min_latitude <= b.max_latitude
            && a.max_latitude >= b.min_latitude
    }

    /// The installed archives whose declared bounds intersect `target`'s — the A3 neighbour set,
    /// ordered closest-band first so the bounded candidate list is the nearest charts.  Rows only:
    /// nothing is opened here.
    fn overlapping_neighbours(&self, target: &ChartArchiveInfo) -> Vec<ArchiveRow> {
        let rows = match chart_inventory::list_archives(&self.db) {
            Ok(rows) => rows,
            Err(err) => {
                log::warn!("chart: the inventory could not be read for datum inheritance ({err})");
                return Vec::new();
            }
        };
        let target_priority = crate::chart_band::priority_for(&target.band);
        let mut overlapping: Vec<ArchiveRow> = rows
            .into_iter()
            .filter(|row| {
                row.archive_id != target.archive_id
                    && Self::bounds_intersect(&row.bounds, &target.bounds)
            })
            .collect();
        overlapping.sort_by_key(|row| {
            let band_rank = match (target_priority, crate::chart_band::priority_for(&row.band)) {
                (Some(mine), Some(theirs)) => u8::from(mine != theirs) + mine.abs_diff(theirs),
                _ => 9,
            };
            (band_rank, row.archive_id.clone())
        });
        overlapping
    }

    /// One diagnostic record per (archive, provenance): the tier that answered, the `M_SDAT` feature
    /// count from the centre-tile probe and how many installed archives overlap this chart — the
    /// three facts that tell "this cell states no datum" from "the `M_SDAT` match found nothing" and
    /// "no neighbour exists to infer from" (Rule 8: a `not recorded` that cannot be investigated is
    /// a dead end).  Logged at `INFO` once per process, so it cannot spam `status()`.
    fn log_datum_trace(&self, archive: &ChartArchive, resolved: &ChartArchiveInfo) {
        static SEEN: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
        let key = format!("{}~{}", resolved.archive_id, resolved.datum_provenance);
        let seen = SEEN.get_or_init(|| Mutex::new(HashSet::new()));
        let already = match seen.lock() {
            Ok(mut keys) => !keys.insert(key),
            // A poisoned guard must never cost the record — log it anyway.
            Err(_) => false,
        };
        if already {
            return;
        }
        let neighbours = self.overlapping_neighbours(resolved);
        let named: Vec<&str> = neighbours
            .iter()
            .take(MAX_DATUM_NEIGHBOURS)
            .map(|row| row.archive_id.as_str())
            .collect();
        log::info!(
            "chart: datum — {} provenance \"{}\", centre-tile M_SDAT features {}, {} overlapping installed neighbour(s){}",
            resolved.archive_id,
            resolved.datum_provenance,
            archive.probe_datum_hits(),
            neighbours.len(),
            if named.is_empty() {
                String::new()
            } else {
                format!(": {}", named.join(", "))
            }
        );
    }

    /// The memoised A3 answer for `archive_id` when it was computed from the same neighbour set.
    fn memoised_datum(&self, archive_id: &str, key: &str) -> Option<Option<InheritedDatum>> {
        let memo = match self.datum_memo.lock() {
            Ok(guard) => guard,
            Err(err) => {
                log::error!("chart: the datum memo was poisoned ({err})");
                err.into_inner()
            }
        };
        match memo.get(archive_id) {
            Some((cached_key, outcome)) if cached_key == key => Some(outcome.clone()),
            _ => None,
        }
    }

    /// Remembers one A3 answer.  Bounded by the archive count: one entry per archive id.
    fn memoise_datum(&self, archive_id: &str, key: String, outcome: Option<InheritedDatum>) {
        let mut memo = match self.datum_memo.lock() {
            Ok(guard) => guard,
            Err(err) => {
                log::error!("chart: the datum memo was poisoned ({err})");
                err.into_inner()
            }
        };
        memo.insert(archive_id.to_string(), (key, outcome));
    }

    /// The overlapping installed archives' own datums (A3).  Bounded to the closest
    /// `MAX_DATUM_NEIGHBOURS` by usage band before anything is opened, and only archives that state
    /// their own datum (metadata or their own tiles) are candidates — an inferred datum is never
    /// inherited from another inferred datum.  The answer is memoised per archive id and neighbour
    /// set (see `datum_memo`), because this is the one tier that reads other archives' files.
    fn inherited_datum(&self, target: &ChartArchiveInfo) -> Option<InheritedDatum> {
        let overlapping = self.overlapping_neighbours(target);
        if overlapping.is_empty() {
            return None;
        }
        let memo_key = overlapping
            .iter()
            .map(|row| row.archive_id.as_str())
            .collect::<Vec<_>>()
            .join(",");
        if let Some(hit) = self.memoised_datum(&target.archive_id, &memo_key) {
            return hit;
        }
        let mut candidates = Vec::new();
        for row in overlapping.iter().take(MAX_DATUM_NEIGHBOURS) {
            // Opened directly, NOT through the reader LRU: resolving a datum is a one-shot header +
            // centre-tile read and has no business promoting or evicting the handles that serve
            // tiles (an LRU assertion would see a promotion that no tile request made).
            let path = self.root.join(&row.file_name);
            if !path.is_file() {
                log::debug!(
                    "chart: installed archive {} ({}) is missing from the charts folder — not used for datum inheritance",
                    row.archive_id,
                    row.file_name
                );
                continue;
            }
            let archive = match ChartArchive::open(&path) {
                Ok(archive) => archive,
                Err(err) => {
                    log::warn!(
                        "chart: installed archive {} could not be opened for datum inheritance ({err})",
                        row.archive_id
                    );
                    continue;
                }
            };
            let info = archive.info();
            if !info.states_its_own_datum() || info.sounding_datum.trim().is_empty() {
                continue;
            }
            candidates.push(DatumCandidate {
                archive_id: info.archive_id.clone(),
                sounding_datum: info.sounding_datum.clone(),
                vertical_datum: info.vertical_datum.clone(),
                band: info.band.clone(),
                cscl: info.cscl,
            });
        }
        let outcome = choose_inherited_datum(target, &candidates);
        self.memoise_datum(&target.archive_id, memo_key, outcome.clone());
        outcome
    }

    /// Resolves one archive's sounding datum across the approved tiers — `archive` (metadata) →
    /// `tile` (its own `M_SDAT`) → `inferred` (an overlapping installed chart) → `manual` (the
    /// operator's V020 note) → `none`.  The first two are decided when the archive is opened; this
    /// adds the last two and writes the one sentence that explains the answer.
    ///
    /// The operator's note is deliberately **last**: it is a statement about a chart that says
    /// nothing itself, never an override of something the archive or a neighbour records.
    pub fn resolved_info(&self, info: &ChartArchiveInfo) -> ChartArchiveInfo {
        let mut resolved = info.clone();
        if resolved.datum_provenance.is_empty() {
            resolved.datum_provenance = crate::chart::DATUM_NONE.to_string();
        }
        if resolved.states_its_own_datum() {
            resolved.datum_conflict = false;
            resolved.datum_notice.clear();
            return resolved;
        }
        if let Some(inherited) = self.inherited_datum(&resolved) {
            let count = inherited.sources.len();
            let mut notice = format!(
                "Sounding datum \"{}\" is inferred from {} overlapping installed chart{} ({}) — this chart states none in its metadata or in its own tiles.",
                inherited.sounding_datum,
                count,
                if count == 1 { "" } else { "s" },
                inherited.sources.join(", ")
            );
            if inherited.conflict {
                notice.push_str(&format!(
                    " Overlapping charts disagree: {} ({}).",
                    inherited
                        .conflict_values
                        .iter()
                        .map(|value| format!("\"{value}\""))
                        .collect::<Vec<_>>()
                        .join(", "),
                    inherited.conflict_sources.join(", ")
                ));
            }
            resolved.sounding_datum = inherited.sounding_datum;
            resolved.vertical_datum = inherited.vertical_datum;
            resolved.datum_provenance = crate::chart::DATUM_INFERRED.to_string();
            resolved.datum_conflict = inherited.conflict;
            resolved.datum_notice = notice;
            return resolved;
        }
        let note = match chart_inventory::read_archive_note(&self.db, &resolved.archive_id) {
            Ok(note) => note,
            Err(err) => {
                log::warn!(
                    "chart: the operator datum note for {} could not be read ({err})",
                    resolved.archive_id
                );
                None
            }
        };
        if let Some(note) = note {
            let sounding = note.sounding_datum.trim().to_string();
            if !sounding.is_empty() {
                let mut notice = format!(
                    "Sounding datum \"{sounding}\" is operator-stated, not in the archive — this chart states none in its metadata or in its own tiles, and no overlapping chart states one either. Operator note saved {}.",
                    crate::voyage::format_utc(note.updated_epoch_secs)
                );
                let extra = note.note.trim();
                if !extra.is_empty() {
                    notice.push_str(&format!(" Note: {extra}"));
                }
                resolved.sounding_datum = sounding;
                resolved.vertical_datum = note.vertical_datum.trim().to_string();
                resolved.datum_provenance = crate::chart::DATUM_MANUAL.to_string();
                resolved.datum_conflict = false;
                resolved.datum_notice = notice;
                return resolved;
            }
        }
        resolved.datum_provenance = crate::chart::DATUM_NONE.to_string();
        resolved.datum_conflict = false;
        resolved.datum_notice.clear();
        resolved
    }

    fn publish_snapshot(&self, archive: Arc<ChartArchive>) {
        let archive_id = archive.info().archive_id.clone();
        let mut state = self.lock_readers();
        let evicted = state.readers.insert(archive);
        state.active_id = Some(archive_id);
        if let Some(evicted) = evicted {
            log::info!(
                "chart: evicted open reader {} from the {OPEN_READER_CAPACITY}-reader LRU",
                evicted.archive_id
            );
        }
    }

    /// Inserts a reader as most-recently-used without touching the active pointer, promoting the
    /// active handle first so an underlay read can never evict the foreground archive.
    fn cache_reader(&self, archive: Arc<ChartArchive>) {
        drop(self.snapshot());
        let mut state = self.lock_readers();
        let evicted = state.readers.insert(archive);
        if let Some(evicted) = evicted {
            log::info!(
                "chart: evicted open reader {} from the {OPEN_READER_CAPACITY}-reader LRU",
                evicted.archive_id
            );
        }
    }

    /// The open handle for one INSTALLED archive whose inventory row is already resolved — the
    /// 2-tier MLT underlay's own source.  A row whose file vanished answers `Ok(None)` (the caller
    /// answers `Empty`); an unopenable file is a recorded `Err` (Rule 8).  The reader is cached
    /// behind the active handle, so an underlay read never evicts the foreground archive.
    fn installed_archive(&self, row: &ArchiveRow) -> Result<Option<Arc<ChartArchive>>, String> {
        let archive_id = row.archive_id.as_str();
        let path = self.root.join(&row.file_name);
        if !path.is_file() {
            // `status()` already warns about an installed file missing from the charts folder; a
            // per-tile warn would repeat it for every request of the selection.
            log::debug!(
                "chart: installed archive {} ({}) is missing from the charts folder",
                row.archive_id,
                row.file_name
            );
            return Ok(None);
        }
        if let Some(cached) = self.cached_reader(archive_id, &path) {
            return Ok(Some(cached));
        }
        match ChartArchive::open(&path) {
            Ok(archive) => {
                let archive = Arc::new(archive);
                self.cache_reader(Arc::clone(&archive));
                Ok(Some(archive))
            }
            Err(err) => Err(format!("installed archive {archive_id} could not be opened ({err})")),
        }
    }

    /// One tile of an installed archive addressed by id (not the active one — the 2-tier MLT
    /// underlay's source).  The three outcomes are exact: no inventory row is `NotInstalled` (the
    /// caller's stale-swap answer), a row whose file vanished or a zoom outside the archive's own
    /// range is `Empty` (nothing to draw, never an error banner — `ChartArchive::tile` would
    /// refuse the zoom as `Err`), and otherwise the tile bytes, or `Empty` for a coordinate the
    /// archive does not hold.
    pub fn installed_tile(
        &self,
        archive_id: &str,
        z: u8,
        x: u32,
        y: u32,
    ) -> Result<InstalledLookup, String> {
        let Some(row) = chart_inventory::read_archive(&self.db, archive_id)? else {
            return Ok(InstalledLookup::NotInstalled);
        };
        let Some(archive) = self.installed_archive(&row)? else {
            return Ok(InstalledLookup::Empty);
        };
        let info = archive.info();
        if z < info.min_zoom || z > info.max_zoom {
            log::debug!(
                "chart: underlay archive {archive_id} z{z} is outside its range {}-{} — answering empty",
                info.min_zoom,
                info.max_zoom
            );
            return Ok(InstalledLookup::Empty);
        }
        match archive.tile(z, x, y)? {
            crate::chart::TileLookup::Found(bytes) => Ok(InstalledLookup::Found(bytes)),
            crate::chart::TileLookup::Missing => Ok(InstalledLookup::Empty),
        }
    }

    /// Records the first tile an installed underlay archive serves over IPC and returns `true` for
    /// it — one line per session, whichever underlay archive answers first.
    pub fn note_underlay_tile_served(
        &self,
        archive_id: &str,
        z: u8,
        x: u32,
        y: u32,
        bytes: usize,
    ) -> bool {
        let first = !self.underlay_logged.swap(true, Ordering::SeqCst);
        if first {
            log::info!(
                "chart: underlay archive {archive_id} served its first tile over IPC — z{z}/{x}/{y}, {bytes} byte(s)"
            );
        }
        first
    }

    /// The cached handle for `archive_id` when its file on disk still matches the recorded size; a
    /// vanished or resized file invalidates the stale handle so the caller reopens it.
    fn cached_reader(&self, archive_id: &str, path: &Path) -> Option<Arc<ChartArchive>> {
        let cached = self.lock_readers().readers.get(archive_id)?;
        match fs::metadata(path) {
            Ok(meta) if meta.len() == cached.info().bytes => Some(cached),
            _ => {
                self.invalidate_reader(archive_id, "the archive file changed or vanished on disk");
                None
            }
        }
    }

    /// Drops the cached handle for `archive_id` (and clears the active pointer when it named the
    /// invalidated reader) — used on overwrite/reload so no stale `PmTilesReader` survives.
    fn invalidate_reader(&self, archive_id: &str, reason: &str) {
        let mut state = self.lock_readers();
        let removed = state.readers.invalidate(archive_id).is_some();
        if state.active_id.as_deref() == Some(archive_id) {
            state.active_id = None;
        }
        drop(state);
        if removed {
            log::info!("chart: dropped cached reader {archive_id} ({reason})");
        }
    }

    fn begin_install(&self) -> Result<InstallBusy<'_>, String> {
        self.install_in_progress
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .map(|_| InstallBusy {
                flag: &self.install_in_progress,
            })
            .map_err(|_| "a chart operation is already in progress".to_string())
    }

    /// The status record: the active archive, the inventory-derived coverage, or the measured
    /// reason there is no active archive.
    pub fn status(&self) -> ChartStatus {
        let rows = match chart_inventory::list_archives(&self.db) {
            Ok(rows) => rows,
            Err(err) => {
                log::error!("chart: the chart inventory could not be read ({err})");
                Vec::new()
            }
        };
        // The inventory row is the display record: `title` is the catalog title stored at install
        // (a pre-baked archive calls itself "chartplotter"), so it wins over the file's own name.
        let active = self.snapshot().map(|archive| {
            let mut info = archive.info().clone();
            if let Some(row) = rows.iter().find(|row| row.archive_id == info.archive_id) {
                info.title = display_title(&row.title, &info);
            }
            // The datum is resolved last: the archive's own tiers ran when it was opened, and the
            // overrides (an overlapping chart, an operator note) need the inventory and the db.
            let resolved = self.resolved_info(&info);
            self.log_datum_trace(archive.as_ref(), &resolved);
            resolved
        });
        let active_kind = rows
            .iter()
            .find(|row| row.is_active)
            .map(|row| row.kind.clone());
        // The role is derived once from the active row's kind — the kind stays the display text.
        let active_role = active_kind
            .as_deref()
            .map(chart_manifest::chart_role_for)
            .map(str::to_string);
        let reason = if active.is_some() {
            None
        } else {
            Some(self.no_archive_reason())
        };
        let mut coverage = Vec::with_capacity(rows.len());
        for row in &rows {
            let path = self.root.join(&row.file_name);
            if !path.is_file() {
                log::warn!(
                    "chart: installed archive {} ({}) is missing from the charts folder",
                    row.archive_id,
                    row.file_name
                );
                continue;
            }
            // The tier the archive stores its tiles as, read from the archive's own header (never
            // from the catalog or the file name): the 2-tier MLT underlay picks its coarser
            // backdrop from these rows.  An unreadable header is named and leaves the tier empty —
            // the row stays listed, and no tier is guessed.
            let tile_type = match crate::chart::read_tile_type(&path) {
                Ok(tile_type) => tile_type,
                Err(err) => {
                    log::warn!(
                        "chart: the tile type of {} ({}) could not be read ({err})",
                        row.archive_id,
                        row.file_name
                    );
                    String::new()
                }
            };
            // The inventory's band is the durable copy (the catalog is replaced on every refresh).
            // A row installed before V009 has none: the active archive's own metadata band is the
            // only other honest source, and it costs nothing — the snapshot is already open.
            let band = if row.band.is_empty() {
                active
                    .as_ref()
                    .filter(|info| info.archive_id == row.archive_id)
                    .map(|info| info.band.clone())
                    .unwrap_or_default()
            } else {
                row.band.clone()
            };
            coverage.push(ChartCoverage {
                archive_id: row.archive_id.clone(),
                title: row.title.clone(),
                kind: row.kind.clone(),
                role: chart_manifest::chart_role_for(&row.kind).to_string(),
                tile_type,
                bounds: row.bounds.clone(),
                min_zoom: chart_band::effective_min_zoom(&band, row.min_zoom, row.max_zoom),
                max_zoom: row.max_zoom,
                band: band.clone(),
                band_priority: chart_band::priority_for(&band),
                installed_epoch_secs: row.installed_epoch_secs,
                catalog_issued_epoch_secs: row.catalog_issued_epoch_secs,
                catalog_entry_id: row.catalog_entry_id.clone(),
                source_revision: row.source_revision.clone(),
                is_active: row.is_active,
            });
        }
        ChartStatus {
            active,
            reason,
            charts_directory: self.root.display().to_string(),
            archives_on_disk: self.archives_on_disk(),
            coverage,
            active_kind,
            active_role,
            backdrop: None,
            backdrop_reason: None,
        }
    }

    /// Counts the versioned archives currently on disk (measured, not derived from row count).
    fn archives_on_disk(&self) -> usize {
        let Ok(entries) = fs::read_dir(&self.root) else {
            return 0;
        };
        entries
            .flatten()
            .filter(|entry| {
                let name = entry.file_name().to_string_lossy().into_owned();
                name.starts_with(ARCHIVE_PREFIX) && name.ends_with(ARCHIVE_SUFFIX)
            })
            .count()
    }

    /// Records the first stale-archive tile request of a swap and returns `true` for it.
    pub fn note_stale_request(&self, requested: &str, active: &str) -> bool {
        let first = !self.stale_logged.swap(true, Ordering::SeqCst);
        if first {
            log::info!(
                "chart: a tile request named archive {requested} while {active} is active (a tile \
                 that was in flight during the swap) — answering with an empty tile"
            );
        }
        first
    }

    /// Records the first tile an archive serves over IPC and returns `true` for it.
    pub fn note_tile_served(&self, archive_id: &str, z: u8, x: u32, y: u32, bytes: usize) -> bool {
        let first = !self.tile_served_logged.swap(true, Ordering::SeqCst);
        if first {
            log::info!(
                "chart: {archive_id} served its first tile over IPC — z{z}/{x}/{y}, {bytes} byte(s)"
            );
        }
        first
    }

    /// The sentence shown when there is no active archive, for a caller that already knows the
    /// archive is gone (avoids recomputing the whole status per failed tile request).
    pub fn unavailable_reason(&self) -> String {
        self.no_archive_reason()
    }

    fn no_archive_reason(&self) -> String {
        match chart_inventory::active_archive(&self.db) {
            Ok(Some(record)) => format!(
                "the active archive {} ({}) could not be opened",
                record.file_name, record.archive_id
            ),
            Ok(None) => "no chart archive has been installed yet".to_string(),
            Err(err) => format!("the chart inventory could not be read ({err})"),
        }
    }

    /// V004's migration exit: seeds the inventory from a pre-V004 `active.json` once.
    ///
    /// A leading UTF-8 BOM is trimmed (a Windows editor that writes one would otherwise turn a
    /// valid pointer into "expected value at line 1 column 1").  The pointer file is left on disk
    /// as a backup and is never written again.
    fn migrate_legacy_pointer(&self) {
        match chart_inventory::inventory_is_empty(&self.db) {
            Ok(true) => {}
            Ok(false) => return,
            Err(err) => {
                log::error!("chart: the inventory could not be counted ({err})");
                return;
            }
        }
        let pointer = self.root.join(ACTIVE_FILE_NAME);
        let raw = match fs::read_to_string(&pointer) {
            Ok(raw) => raw,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                log::debug!("chart: no active archive yet ({})", pointer.display());
                return;
            }
            Err(err) => {
                log::error!("chart: {} could not be read ({err})", pointer.display());
                return;
            }
        };
        let record = match serde_json::from_str::<ActiveChart>(raw.trim_start_matches('\u{feff}')) {
            Ok(record) => record,
            Err(err) => {
                log::error!("chart: {} is not a valid pointer ({err})", pointer.display());
                return;
            }
        };
        let path = self.root.join(&record.file_name);
        let archive = match ChartArchive::open(&path) {
            Ok(archive) => archive,
            Err(err) => {
                log::error!(
                    "chart: the legacy active archive {} could not be opened ({err})",
                    path.display()
                );
                return;
            }
        };
        let info = archive.info();
        let row = ArchiveRow {
            archive_id: info.archive_id.clone(),
            kind: chart_manifest::DEFAULT_KIND.to_string(),
            file_name: record.file_name.clone(),
            title: info.title.clone(),
            catalog_entry_id: String::new(),
            catalog_issued_epoch_secs: 0,
            installed_epoch_secs: if record.installed_epoch_secs > 0 {
                record.installed_epoch_secs
            } else {
                get_current_epoch_secs()
            },
            bytes: info.bytes,
            payload_sha256: String::new(),
            min_zoom: info.min_zoom,
            max_zoom: info.max_zoom,
            bounds: info.bounds.clone(),
            is_active: true,
            source_revision: String::new(),
            band: String::new(),
        };
        match chart_inventory::seed_archive(&self.db, &row) {
            Ok(true) => log::info!(
                "chart: migrated {} into chart_archives ({}) — active.json is kept as a backup and is no longer written",
                record.file_name,
                record.archive_id
            ),
            Ok(false) => log::debug!("chart: the inventory already has rows — legacy pointer ignored"),
            Err(err) => log::error!("chart: the legacy pointer could not be migrated ({err})"),
        }
    }

    /// Loads the active row's archive into the snapshot, recording every non-nominal outcome.
    fn load_active(&self) {
        let row = match chart_inventory::active_archive(&self.db) {
            Ok(Some(row)) => row,
            Ok(None) => {
                log::debug!("chart: no active archive recorded");
                return;
            }
            Err(err) => {
                log::error!("chart: the active archive record could not be read ({err})");
                return;
            }
        };
        let path = self.root.join(&row.file_name);
        match ChartArchive::open(&path) {
            Ok(archive) => {
                let archive = Arc::new(archive);
                if archive.info().archive_id != row.archive_id {
                    log::warn!(
                        "chart: {} is recorded as {} but identifies as {} — using the file on disk",
                        row.file_name,
                        row.archive_id,
                        archive.info().archive_id
                    );
                }
                log::info!(
                    "chart: active archive {} \"{}\" ({} bytes, z{}-{})",
                    archive.info().archive_id,
                    archive.info().title,
                    archive.info().bytes,
                    archive.info().min_zoom,
                    archive.info().max_zoom
                );
                self.publish_snapshot(archive);
            }
            Err(err) => log::error!(
                "chart: the active archive {} could not be opened ({err})",
                path.display()
            ),
        }
    }

    /// Removes versioned archives no inventory row references — a previous overwrite whose
    /// retirement could not move the file aside, or an install that died between rename and
    /// commit.  Runs only when the inventory has rows, so a fresh folder is never swept.
    fn sweep_orphans(&self) {
        let rows = match chart_inventory::list_archives(&self.db) {
            Ok(rows) => rows,
            Err(err) => {
                log::error!("chart: the inventory could not be read for the orphan sweep ({err})");
                return;
            }
        };
        if rows.is_empty() {
            return;
        }
        let keep: HashSet<&str> = rows.iter().map(|row| row.file_name.as_str()).collect();
        let Ok(entries) = fs::read_dir(&self.root) else {
            return;
        };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if keep.contains(name.as_str()) {
                continue;
            }
            if !(name.starts_with(ARCHIVE_PREFIX) && name.ends_with(ARCHIVE_SUFFIX)) {
                continue;
            }
            match fs::remove_file(entry.path()) {
                Ok(()) => log::warn!("chart: removed the orphaned archive {name}"),
                Err(err) => {
                    log::warn!("chart: the orphaned archive {name} could not be removed ({err})")
                }
            }
        }
    }

    /// Best-effort retirement of a superseded file into `.obsolete` (swept at the next start).
    fn retire_file(&self, file_name: &str) {
        let path = self.root.join(file_name);
        if !path.exists() {
            return;
        }
        let obsolete_dir = self.root.join(OBSOLETE_DIR);
        let moved = fs::create_dir_all(&obsolete_dir)
            .and_then(|()| fs::rename(&path, obsolete_dir.join(file_name)));
        match moved {
            Ok(()) => log::info!(
                "chart: retired {file_name} into {}",
                obsolete_dir.display()
            ),
            Err(err) => log::warn!(
                "chart: the retired archive {file_name} could not be moved aside ({err}) — it \
                 stays until the next start sweeps it"
            ),
        }
    }

    /// Switches the active archive to an already-installed one (an id, never a path).
    pub fn activate_installed(&self, archive_id: &str) -> Result<ChartArchiveInfo, String> {
        let _busy = self.begin_install()?;
        self.activate_installed_inner(archive_id)
    }

    fn activate_installed_inner(&self, archive_id: &str) -> Result<ChartArchiveInfo, String> {
        let row = chart_inventory::read_archive(&self.db, archive_id)?
            .ok_or_else(|| format!("no installed chart archive has the id \"{archive_id}\""))?;
        // A specialty overlay archive is drawn above the chart by the overlay adapter seam; it is
        // never the chart the view, the status strip or auto-switch follows.
        if chart_manifest::is_overlay_kind(&row.kind) {
            return Err(format!(
                "archive {archive_id} is a {} specialty overlay — it is drawn above the chart and never becomes the active chart",
                row.kind
            ));
        }
        let path = self.root.join(&row.file_name);
        let archive = match self.cached_reader(archive_id, &path) {
            Some(cached) => cached,
            None => Arc::new(ChartArchive::open(&path).map_err(|err| {
                format!(
                    "the installed archive {} could not be opened ({err})",
                    row.file_name
                )
            })?),
        };
        if archive.info().archive_id != row.archive_id {
            return Err(format!(
                "the installed archive {} no longer matches its record ({})",
                row.file_name, row.archive_id
            ));
        }
        let mut info = archive.info().clone();
        info.title = display_title(&row.title, &info);
        let info = self.resolved_info(&info);
        chart_inventory::set_active(&self.db, archive_id)?;
        self.publish_snapshot(archive);
        self.stale_logged.store(false, Ordering::SeqCst);
        self.tile_served_logged.store(false, Ordering::SeqCst);
        log::info!(
            "chart: active archive is now {} \"{}\"",
            info.archive_id,
            info.title
        );
        Ok(info)
    }

    /// Installs a picked `.pmtiles` file and makes it the active archive.
    ///
    /// The picker path stays a single-file "install and show": the file is validated, copied into
    /// staging, verified and committed; other installed archives stay in the inventory (inactive).
    ///
    /// A file that proves itself a **specialty overlay** archive (`boem-blocks` / `usace-survey` —
    /// its own metadata or `vector_layers`, classified exactly as the specialty sniffer does) is
    /// refused here with **zero writes**: an overlay is drawn above the chart and never becomes the
    /// active chart, so it is installed through the Chart catalog… specialty drop zone instead.
    pub fn activate_external(&self, source: &Path) -> Result<ChartArchiveInfo, String> {
        let _busy = self.begin_install()?;
        if !source.is_file() {
            return Err("the chosen path is not a readable file".to_string());
        }
        let incoming = ChartArchive::open(source)?.info().clone();

        // One classification, shared with the specialty sniffer: an archive whose own evidence
        // names an overlay kind is an overlay — this path only installs navigation charts.
        let metadata_json = crate::chart::read_metadata(source).unwrap_or_default();
        let metadata_overlay_kind =
            crate::chart_specialty::metadata_text(&metadata_json, "overlay_kind");
        let metadata_kind = crate::chart_specialty::metadata_text(&metadata_json, "kind");
        if let Ok(classification) = crate::chart_specialty::classify_overlay_kind(
            None,
            metadata_overlay_kind.as_deref(),
            metadata_kind.as_deref(),
            &incoming.vector_layers,
        ) {
            log::warn!(
                "chart: refused to activate the picked specialty overlay archive {} ({})",
                incoming.archive_id,
                classification.kind
            );
            return Err(format!(
                "this is a {} specialty overlay archive — it is drawn above the chart and never becomes the active chart; install it through the Chart catalog… specialty drop zone",
                classification.kind
            ));
        }

        // Already installed and readable? Switch to it (or say it is already active) — no copy.
        if let Some(existing) = chart_inventory::read_archive(&self.db, &incoming.archive_id)? {
            let existing_path = self.root.join(&existing.file_name);
            let existing_ok = ChartArchive::open(&existing_path)
                .map(|archive| archive.info().archive_id == existing.archive_id)
                .unwrap_or(false);
            if existing_ok {
                if existing.is_active {
                    log::info!(
                        "chart: {} is already active — nothing to swap",
                        existing.archive_id
                    );
                    return Ok(self
                        .snapshot()
                        .map(|archive| archive.info().clone())
                        .unwrap_or(incoming));
                }
                return self.activate_installed_inner(&existing.archive_id);
            }
            log::warn!(
                "chart: the archived copy {} does not open — replacing it with a fresh copy",
                existing.file_name
            );
        }

        let staging_dir = self.root.join(STAGING_DIR);
        let staged = staging_dir.join(format!("{ARCHIVE_PREFIX}{}.part", incoming.archive_id));
        chart_acquire::stage_copy(source, &staged)?;
        let sha = match chart_acquire::sha256_file(&staged) {
            Ok(sha) => sha,
            Err(err) => {
                chart_acquire::remove_staged(&staged);
                return Err(err);
            }
        };
        // Validate the copy that will be served, not only the source.
        let verified = match ChartArchive::open(&staged) {
            Ok(archive) => archive.info().clone(),
            Err(err) => {
                chart_acquire::remove_staged(&staged);
                return Err(err);
            }
        };
        let file_name = format!("{ARCHIVE_PREFIX}{}{ARCHIVE_SUFFIX}", verified.archive_id);
        let final_path = self.root.join(&file_name);
        let committed = self.commit_staged(
            StagedInstall {
                entry_id: String::new(),
                kind: chart_manifest::DEFAULT_KIND.to_string(),
                title: String::new(),
                band: String::new(),
                catalog_issued_epoch_secs: 0,
                staged,
                final_path,
                file_name,
                info: verified,
                payload_sha256: sha,
                source_revision: String::new(),
            },
            true,
        )?;
        log::info!(
            "chart: installed {} \"{}\" ({} bytes) from a picked file",
            committed.info.archive_id,
            committed.info.title,
            committed.info.bytes
        );
        Ok(committed.info)
    }

    /// Commits one verified staged copy: the inventory row and the rename happen in one
    /// transaction, so either both exist or neither does (Rule 11 §6).
    fn commit_staged(
        &self,
        staged: StagedInstall,
        force_active: bool,
    ) -> Result<CommittedInstall, String> {
        let previous = if staged.entry_id.is_empty() {
            None
        } else {
            chart_inventory::archive_by_catalog_entry(&self.db, &staged.entry_id)?
        };
        let active_now = chart_inventory::active_archive(&self.db)?;
        let previous_was_active = previous.as_ref().is_some_and(|row| row.is_active);
        // A specialty overlay archive is never the active chart: it is drawn above the chart by
        // the overlay adapter seam, so installing one must not flip the active pointer — not even
        // on an empty inventory — and an overwrite of an overlay row was never active to begin
        // with.  The catalog / file flow still installs it like any archive; it simply stays an
        // overlay row in the inventory (`status.coverage`).
        let overlay = chart_manifest::is_overlay_kind(&staged.kind);
        let activated = !overlay && (force_active || previous_was_active || active_now.is_none());

        // A valid file already at the final name (an orphan from a crash): reuse it, drop the copy.
        let final_valid = match if staged.final_path.exists() {
            ChartArchive::open(&staged.final_path).ok()
        } else {
            None
        } {
            Some(existing) => existing.info().archive_id == staged.info.archive_id,
            None => false,
        };
        let needs_rename = !final_valid;
        if final_valid {
            chart_acquire::remove_staged(&staged.staged);
        } else if staged.final_path.exists() {
            log::warn!(
                "chart: {} exists but does not open — replacing it with the staged copy",
                staged.final_path.display()
            );
            if let Err(err) = fs::remove_file(&staged.final_path) {
                log::warn!(
                    "chart: the unreadable archive {} could not be removed ({err})",
                    staged.final_path.display()
                );
            }
        }

        let row = ArchiveRow {
            archive_id: staged.info.archive_id.clone(),
            kind: staged.kind.clone(),
            file_name: staged.file_name.clone(),
            title: if staged.title.trim().is_empty() {
                staged.info.title.clone()
            } else {
                staged.title.trim().to_string()
            },
            catalog_entry_id: staged.entry_id.clone(),
            catalog_issued_epoch_secs: staged.catalog_issued_epoch_secs,
            installed_epoch_secs: get_current_epoch_secs(),
            bytes: staged.info.bytes.max(1),
            payload_sha256: staged.payload_sha256.clone(),
            min_zoom: staged.info.min_zoom,
            max_zoom: staged.info.max_zoom,
            bounds: staged.info.bounds.clone(),
            is_active: activated,
            source_revision: staged.source_revision.clone(),
            band: chart_band::normalise_band(&staged.band),
        };
        let previous_id = previous.as_ref().map(|row| row.archive_id.clone());
        let staged_path = staged.staged.clone();
        let final_path = staged.final_path.clone();
        let committed = chart_inventory::with_immediate(
            &self.db,
            "chart install",
            |tx| -> Result<(), String> {
                if let Some(prev_id) = &previous_id {
                    chart_inventory::delete_archive_tx(tx, prev_id)
                        .map_err(|err| err.to_string())?;
                }
                if activated {
                    chart_inventory::clear_active_tx(tx).map_err(|err| err.to_string())?;
                }
                chart_inventory::insert_archive_tx(tx, &row).map_err(|err| err.to_string())?;
                if needs_rename {
                    fs::rename(&staged_path, &final_path).map_err(|err| {
                        format!(
                            "the copy could not be moved into {} ({err})",
                            final_path.display()
                        )
                    })?;
                }
                Ok(())
            },
        );
        if let Err(err) = committed {
            if needs_rename {
                chart_acquire::remove_staged(&staged.staged);
            }
            return Err(err);
        }

        // Retire the superseded file after the commit (best effort; swept at the next start).
        if let Some(prev_row) = previous {
            if prev_row.file_name != staged.file_name {
                self.retire_file(&prev_row.file_name);
            }
        }
        if overlay {
            log::info!(
                "chart: installed {} ({} bytes) is a {} specialty overlay — drawn above the chart, never the active chart",
                staged.info.archive_id,
                staged.info.bytes,
                staged.kind
            );
        }

        // Drop any open handle for the superseded archive and for the archive being reloaded, so
        // the reader cache can never keep serving a stale PmTilesReader after this commit.
        if let Some(prev_id) = &previous_id {
            self.invalidate_reader(prev_id, "superseded by an install");
        }
        self.invalidate_reader(&staged.info.archive_id, "reloaded after an install");

        // Re-open what will actually be served.
        let archive = ChartArchive::open(&final_path).map_err(|err| {
            format!(
                "the installed archive {} could not be reopened ({err})",
                final_path.display()
            )
        })?;
        let mut info = archive.info().clone();
        info.title = display_title(&row.title, &info);
        let info = self.resolved_info(&info);
        if activated {
            self.publish_snapshot(Arc::new(archive));
            self.stale_logged.store(false, Ordering::SeqCst);
            self.tile_served_logged.store(false, Ordering::SeqCst);
        }
        Ok(CommittedInstall { info, activated })
    }

    /// Commits a verified specialty overlay copy: the inventory row and the rename happen in one
    /// transaction, and the row is **never** the active chart (`is_active = 0` — the overlay
    /// adapter seam draws it above the chart).  Any previously installed archive of the same
    /// overlay kind is superseded in the same transaction (`resolveOverlays` keeps one archive per
    /// kind, so a regional update replaces its predecessor instead of shadowing it) and its file
    /// is retired into `.obsolete` afterwards.  An archive id already in the inventory answers
    /// `already_installed` with no write at all.
    pub fn commit_specialty(&self, staged: StagedSpecialty) -> Result<CommittedSpecialty, String> {
        let _busy = self.begin_install()?;
        let staging_dir = staged.staged.parent().map(Path::to_path_buf);
        if !chart_manifest::is_overlay_kind(&staged.kind) {
            chart_acquire::remove_staged(&staged.staged);
            if let Some(dir) = staging_dir.as_deref() {
                discard_staging_dir(dir);
            }
            return Err(format!(
                "kind \"{}\" is not a specialty overlay — only {} commit through the specialty ingest",
                staged.kind,
                chart_manifest::OVERLAY_KINDS.join(", ")
            ));
        }
        if let Some(existing) = chart_inventory::read_archive(&self.db, &staged.info.archive_id)? {
            chart_acquire::remove_staged(&staged.staged);
            if let Some(dir) = staging_dir.as_deref() {
                discard_staging_dir(dir);
            }
            if existing.kind != staged.kind {
                return Err(format!(
                    "archive {} is already installed as {} — refusing to re-record it as {}",
                    existing.archive_id, existing.kind, staged.kind
                ));
            }
            let mut info = staged.info.clone();
            info.title = display_title(&existing.title, &info);
            let info = self.resolved_info(&info);
            return Ok(CommittedSpecialty {
                info,
                already_installed: true,
                replaced_archive_ids: Vec::new(),
            });
        }
        let superseded: Vec<ArchiveRow> = chart_inventory::list_archives(&self.db)?
            .into_iter()
            .filter(|row| row.kind == staged.kind && row.archive_id != staged.info.archive_id)
            .collect();

        // A valid file already at the final name (an orphan from a crash): reuse it, drop the copy.
        let final_valid = match if staged.final_path.exists() {
            ChartArchive::open(&staged.final_path).ok()
        } else {
            None
        } {
            Some(existing) => existing.info().archive_id == staged.info.archive_id,
            None => false,
        };
        let needs_rename = !final_valid;
        if final_valid {
            chart_acquire::remove_staged(&staged.staged);
        } else if staged.final_path.exists() {
            log::warn!(
                "chart: {} exists but does not open — replacing it with the staged specialty copy",
                staged.final_path.display()
            );
            if let Err(err) = fs::remove_file(&staged.final_path) {
                log::warn!(
                    "chart: the unreadable archive {} could not be removed ({err})",
                    staged.final_path.display()
                );
            }
        }

        let mut info = staged.info.clone();
        info.title = display_title("", &info);
        let info = self.resolved_info(&info);
        let row = ArchiveRow {
            archive_id: info.archive_id.clone(),
            kind: staged.kind.clone(),
            file_name: staged.file_name.clone(),
            title: info.title.clone(),
            catalog_entry_id: String::new(),
            catalog_issued_epoch_secs: 0,
            installed_epoch_secs: get_current_epoch_secs(),
            bytes: info.bytes.max(1),
            payload_sha256: staged.payload_sha256.clone(),
            min_zoom: info.min_zoom,
            max_zoom: info.max_zoom,
            bounds: info.bounds.clone(),
            is_active: false,
            source_revision: String::new(),
            band: String::new(),
        };
        let staged_path = staged.staged.clone();
        let final_path = staged.final_path.clone();
        let committed = chart_inventory::with_immediate(
            &self.db,
            "specialty overlay install",
            |tx| -> Result<(), String> {
                for previous in &superseded {
                    chart_inventory::delete_archive_tx(tx, &previous.archive_id)
                        .map_err(|err| err.to_string())?;
                }
                chart_inventory::insert_archive_tx(tx, &row).map_err(|err| err.to_string())?;
                if needs_rename {
                    fs::rename(&staged_path, &final_path).map_err(|err| {
                        format!(
                            "the staged overlay could not be moved into {} ({err})",
                            final_path.display()
                        )
                    })?;
                }
                Ok(())
            },
        );
        if let Err(err) = committed {
            if needs_rename {
                chart_acquire::remove_staged(&staged_path);
            }
            if let Some(dir) = staging_dir.as_deref() {
                discard_staging_dir(dir);
            }
            return Err(err);
        }
        for previous in &superseded {
            self.retire_file(&previous.file_name);
            self.invalidate_reader(&previous.archive_id, "superseded by a specialty overlay install");
        }
        self.invalidate_reader(&info.archive_id, "reloaded after a specialty install");
        if let Some(dir) = staging_dir.as_deref() {
            discard_staging_dir(dir);
        }
        log::info!(
            "chart: installed {} specialty overlay {} ({} bytes){}",
            row.kind,
            info.archive_id,
            info.bytes,
            if superseded.is_empty() {
                String::new()
            } else {
                format!(
                    " — superseded {}",
                    superseded
                        .iter()
                        .map(|previous| previous.archive_id.as_str())
                        .collect::<Vec<_>>()
                        .join(", ")
                )
            }
        );
        Ok(CommittedSpecialty {
            info,
            already_installed: false,
            replaced_archive_ids: superseded
                .iter()
                .map(|previous| previous.archive_id.clone())
                .collect(),
        })
    }

    /// Imports (replaces) the catalog from a local manifest file.
    pub fn import_catalog(&self, manifest_path: &Path) -> Result<ChartCatalogSummary, String> {
        let _busy = self.begin_install()?;
        let raw = chart_acquire::read_manifest_text(manifest_path)?;
        let draft = chart_manifest::parse_manifest(&raw)?;
        let root = manifest_path
            .parent()
            .ok_or_else(|| "the manifest path has no folder".to_string())?;
        let source_root = fs::canonicalize(root).map_err(|err| {
            format!(
                "the manifest folder {} could not be resolved ({err})",
                root.display()
            )
        })?;
        let source_file_name = manifest_path
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default();
        let source = CatalogSourceRow {
            source_id: "local-file".to_string(),
            catalog_id: draft.catalog_id.clone(),
            title: draft.title.clone(),
            issued_epoch_secs: draft.issued_epoch_secs,
            retrieved_epoch_secs: get_current_epoch_secs(),
            source_file_name,
            source_root: source_root.to_string_lossy().into_owned(),
            source_url: String::new(),
        };
        let count = chart_inventory::replace_catalog_for_source(&self.db, &source, &draft.entries)?;
        let summary = chart_catalog::summary_from(&source, count);
        log::info!(
            "chart: catalog \"{}\" imported — {count} entry(ies)",
            summary.catalog_id
        );
        Ok(summary)
    }

    /// Refreshes ONE source's catalog from its adapter feed (NOAA ENC) — explicit, one-shot.
    ///
    /// No timer, no background task: the command is the only trigger.  The feed is fetched into
    /// memory under a hard ceiling, parsed pure, and the source's rows are replaced in one
    /// transaction; other sources keep their rows.
    pub fn refresh_catalog_source(&self, source_id: &str) -> Result<ChartCatalogSummary, String> {
        let _busy = self.begin_install()?;
        match source_id {
            "noaa-enc" => {
                let xml = crate::chart_download::fetch_text_capped(
                    chart_source_noaa::NOAA_CATALOG_URL,
                    chart_source_noaa::MAX_CATALOG_BYTES,
                )?;
                let draft = chart_source_noaa::parse_catalog(&xml)?;
                let source = CatalogSourceRow {
                    source_id: chart_source_noaa::NOAA_SOURCE_ID.to_string(),
                    catalog_id: draft.catalog_id.clone(),
                    title: draft.title.clone(),
                    issued_epoch_secs: draft.issued_epoch_secs,
                    retrieved_epoch_secs: get_current_epoch_secs(),
                    source_file_name: "ENCProdCat.xml".to_string(),
                    source_root: String::new(),
                    source_url: chart_source_noaa::NOAA_CATALOG_URL.to_string(),
                };
                let count =
                    chart_inventory::replace_catalog_for_source(&self.db, &source, &draft.entries)?;
                let summary = chart_catalog::summary_from(&source, count);
                log::info!(
                    "chart: NOAA ENC catalog refreshed — {count} active cell(s), {} cancelled skipped, {} other-status skipped, {} without usable coverage (catalog dt_valid {})",
                    draft.skipped_cancelled,
                    draft.skipped_other_status,
                    draft.skipped_no_coverage,
                    summary.issued_epoch_secs
                );
                Ok(summary)
            }
            "local-file" => Err(
                "the local-file catalog is imported from a manifest file — use Import manifest…"
                    .to_string(),
            ),
            "openwaters-enc" => {
                let draft = crate::chart_openwaters::fetch_catalog()?;
                let source = CatalogSourceRow {
                    source_id: crate::chart_openwaters::OPENWATERS_SOURCE_ID.to_string(),
                    catalog_id: draft.catalog_id.clone(),
                    title: draft.title.clone(),
                    issued_epoch_secs: draft.issued_epoch_secs,
                    retrieved_epoch_secs: get_current_epoch_secs(),
                    source_file_name: "catalog.json".to_string(),
                    source_root: String::new(),
                    source_url: crate::chart_openwaters::OPENWATERS_CATALOG_URL.to_string(),
                };
                let count =
                    chart_inventory::replace_catalog_for_source(&self.db, &source, &draft.entries)?;
                let summary = chart_catalog::summary_from(&source, count);
                log::info!(
                    "chart: OpenWaters NOAA ENC catalog refreshed — {count} pre-baked cell(s), {} without a baked asset, {} without usable coverage, {} without a verifiable payload (catalog generated {})",
                    draft.skipped_no_asset,
                    draft.skipped_no_coverage,
                    draft.skipped_unverifiable,
                    summary.issued_epoch_secs
                );
                Ok(summary)
            }
            other => Err(format!(
                "chart source \"{other}\" has no catalog feed to refresh"
            )),
        }
    }

    /// What the store knows about acquired bundles and converted receipts for the current catalog.
    fn catalog_availability(
        &self,
        snapshot: &chart_inventory::CatalogSnapshot,
    ) -> Result<CatalogAvailability, String> {
        let mut availability = CatalogAvailability::default();
        for failure in chart_inventory::list_conversion_failures(&self.db)? {
            availability
                .conversion_failures
                .insert(failure.entry_id.clone(), failure);
        }
        let bundles = chart_inventory::list_bundles(&self.db)?;
        for bundle in &bundles {
            availability.bundles_present.insert(bundle.entry_id.clone());
            let Some(entry) = snapshot
                .entries
                .iter()
                .find(|entry| entry.entry_id == bundle.entry_id)
            else {
                continue;
            };
            if bundle.source_id != entry.source_id {
                continue;
            }
            if bundle.revision.trim() != entry.source_revision.trim() {
                continue;
            }
            if bundle.bundle_rel_path.trim().is_empty() {
                continue;
            }
            let Ok(relative) = crate::file_ops::safe_relative_path(&bundle.bundle_rel_path) else {
                log::warn!(
                    "chart: bundle {} has an unsafe relative path — ignored",
                    bundle.entry_id
                );
                continue;
            };
            let path = self.root.join(relative);
            let measured = fs::metadata(&path).map(|meta| meta.len()).unwrap_or(0);
            if !path.is_file() || measured != bundle.bundle_bytes {
                continue;
            }
            availability.bundle_current.insert(bundle.entry_id.clone());
        }
        let inbox = converted_inbox(&self.root);
        let mut receipt_keys: std::collections::HashSet<String> = std::collections::HashSet::new();
        if let Ok(entries) = fs::read_dir(&inbox) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().into_owned();
                if let Some(stem) = name.strip_suffix(".json") {
                    receipt_keys.insert(stem.to_string());
                }
            }
        }
        if !receipt_keys.is_empty() {
            for entry in &snapshot.entries {
                if entry.source_kind == "local-file" {
                    continue;
                }
                let Ok(key) = entry_key(&entry.entry_id) else {
                    continue;
                };
                if !receipt_keys.contains(&key) {
                    continue;
                }
                let receipt_path = inbox.join(format!("{key}.json"));
                let archive_path = inbox.join(format!("{key}.pmtiles"));
                match chart_acquire::read_receipt(&receipt_path) {
                    Ok(receipt) => {
                        if chart_acquire::validate_receipt(&receipt, entry).is_ok()
                            && archive_path.is_file()
                        {
                            availability.conversion_ready.insert(entry.entry_id.clone());
                        }
                    }
                    Err(err) => log::warn!(
                        "chart: conversion receipt for {} ignored ({err})",
                        entry.entry_id
                    ),
                }
            }
        }
        Ok(availability)
    }

    /// The filtered catalog view, joined against the inventory.
    pub fn catalog_view(
        &self,
        filter: &ChartCatalogFilter,
        stale_after_days: i64,
    ) -> Result<ChartCatalogView, String> {
        let snapshot = chart_inventory::read_catalog(&self.db)?;
        let archives = chart_inventory::list_archives(&self.db)?;
        let availability = match &snapshot {
            Some(value) => self.catalog_availability(value)?,
            None => CatalogAvailability::default(),
        };
        chart_catalog::build_view(
            snapshot,
            &archives,
            &availability,
            filter,
            stale_after_days,
            get_current_epoch_secs(),
        )
    }

    /// The dry-run summary for a selection — reads only, writes nothing.
    pub fn plan_catalog_install(&self, entry_ids: &[String]) -> Result<ChartInstallPlan, String> {
        let snapshot = chart_inventory::read_catalog(&self.db)?
            .ok_or_else(|| "no chart catalog has been imported yet".to_string())?;
        let archives = chart_inventory::list_archives(&self.db)?;
        let availability = self.catalog_availability(&snapshot)?;
        Ok(chart_catalog::plan_install(
            &snapshot.entries,
            &archives,
            entry_ids,
            &availability,
        ))
    }

    /// Resolves each selected entry into a conversion target (downloaded NOAA bundle + converted
    /// inbox paths), or a named blocked item — reads only, never spawns the converter.
    pub fn conversion_plan(
        &self,
        entry_ids: &[String],
    ) -> Result<Vec<chart_convert::ConversionPlanItem>, String> {
        let snapshot = chart_inventory::read_catalog(&self.db)?
            .ok_or_else(|| "no chart catalog has been imported yet".to_string())?;
        let mut seen = HashSet::new();
        let mut plan = Vec::new();
        for entry_id in entry_ids {
            if !seen.insert(entry_id.clone()) {
                continue;
            }
            let Some(entry) = snapshot
                .entries
                .iter()
                .find(|entry| &entry.entry_id == entry_id)
            else {
                plan.push(chart_convert::ConversionPlanItem::Blocked {
                    entry_id: entry_id.clone(),
                    title: String::new(),
                    reason: format!("entry \"{entry_id}\" is not in the imported catalog"),
                });
                continue;
            };
            match chart_convert::conversion_target(&self.root, entry) {
                Ok(target) => plan.push(chart_convert::ConversionPlanItem::Ready(target)),
                Err(reason) => plan.push(chart_convert::ConversionPlanItem::Blocked {
                    entry_id: entry.entry_id.clone(),
                    title: entry.title.clone(),
                    reason,
                }),
            }
        }
        Ok(plan)
    }

    /// Installs the selected catalog entries; partial success is reported per entry.
    ///
    /// Remote entries acquire their source bundle first (with progress/cancel), then install only
    /// when a matching converted `.pmtiles` receipt exists — otherwise the outcome reports them as
    /// `pending_conversion` rather than pretending they were installed.
    pub fn install_catalog_entries(
        &self,
        entry_ids: &[String],
        job: &InstallJob<'_>,
    ) -> Result<ChartInstallOutcome, String> {
        let _busy = self.begin_install()?;
        let snapshot = chart_inventory::read_catalog(&self.db)?
            .ok_or_else(|| "no chart catalog has been imported yet".to_string())?;
        let archives = chart_inventory::list_archives(&self.db)?;
        let availability = self.catalog_availability(&snapshot)?;
        let plan =
            chart_catalog::plan_install(&snapshot.entries, &archives, entry_ids, &availability);
        let mut outcome = ChartInstallOutcome {
            installed: Vec::new(),
            skipped: Vec::new(),
            failed: plan.blocked.clone(),
            pending_conversion: Vec::new(),
            cancelled: Vec::new(),
            active_archive_id: None,
            purge_eligible: Vec::new(),
        };
        let staging_dir = self.root.join(STAGING_DIR);
        let count = entry_ids.len();
        for (index, entry_id) in entry_ids.iter().enumerate() {
            if entry_ids[..index].contains(entry_id) {
                continue; // the plan counted a duplicate once
            }
            if plan.blocked.iter().any(|block| &block.entry_id == entry_id) {
                // A blocked cell was already refused by the plan (it is in `failed`): emit its
                // terminal phase too, so a live batch meter counts it with the other outcomes
                // instead of leaving it pending until the job settles.
                job.emit_phase(Some(entry_id), "failed", index, count, 0, None);
                continue;
            }
            let Some(entry) = snapshot.entries.iter().find(|entry| &entry.entry_id == entry_id)
            else {
                continue; // an unknown id was already pushed into `failed` from the plan
            };
            if job.cancel.is_cancelled() {
                outcome.cancelled.push(cancelled_skip(entry));
                job.emit_phase(Some(&entry.entry_id), "cancelled", index, count, 0, None);
                continue;
            }
            let Some(source) = snapshot
                .sources
                .iter()
                .find(|source| source.source_id == entry.source_id)
            else {
                outcome.failed.push(ChartInstallRefusal {
                    entry_id: entry.entry_id.clone(),
                    title: entry.title.clone(),
                    reason: format!(
                        "catalog entry {} belongs to source \"{}\", which has no meta row",
                        entry.entry_id, entry.source_id
                    ),
                });
                job.emit_phase(Some(&entry.entry_id), "failed", index, count, 0, None);
                continue;
            };
            match self.install_one_entry(source, entry, index, count, &staging_dir, job) {
                Ok(EntryResult::Installed(installed)) => outcome.installed.push(installed),
                Ok(EntryResult::Skipped(skip)) => {
                    // A skipped entry is a refusal (same disposition as `failed` in the outcome):
                    // name its terminal phase so a live meter does not count it as pending.
                    job.emit_phase(Some(&entry.entry_id), "skipped", index, count, 0, None);
                    outcome.skipped.push(skip);
                }
                Ok(EntryResult::Pending(refusal)) => {
                    // Downloaded (or current) but not converted yet: the download step is done and
                    // the conversion stage takes over — an unsettled, non-failed outcome.
                    job.emit_phase(Some(&entry.entry_id), "pending_conversion", index, count, 0, None);
                    outcome.pending_conversion.push(refusal);
                }
                Ok(EntryResult::Cancelled(skip)) => {
                    job.emit_phase(Some(&entry.entry_id), "cancelled", index, count, 0, None);
                    outcome.cancelled.push(skip);
                }
                Err(reason) => {
                    if job.cancel.is_cancelled() {
                        outcome.cancelled.push(cancelled_skip(entry));
                        job.emit_phase(Some(&entry.entry_id), "cancelled", index, count, 0, None);
                    } else {
                        job.emit_phase(Some(&entry.entry_id), "failed", index, count, 0, None);
                        outcome.failed.push(ChartInstallRefusal {
                            entry_id: entry.entry_id.clone(),
                            title: entry.title.clone(),
                            reason,
                        });
                    }
                }
            }
        }
        outcome.active_archive_id = chart_inventory::active_archive(&self.db)?
            .map(|row| row.archive_id);
        outcome.purge_eligible = crate::chart_pipeline::purge_eligible_install(&outcome);
        if !outcome.installed.is_empty()
            || !outcome.pending_conversion.is_empty()
            || !outcome.cancelled.is_empty()
        {
            log::info!(
                "chart: catalog install finished — {} installed, {} skipped, {} pending conversion, {} cancelled, {} failed",
                outcome.installed.len(),
                outcome.skipped.len(),
                outcome.pending_conversion.len(),
                outcome.cancelled.len(),
                outcome.failed.len()
            );
        }
        Ok(outcome)
    }

    fn install_one_entry(
        &self,
        source: &CatalogSourceRow,
        entry: &CatalogEntryRow,
        index: usize,
        count: usize,
        staging_dir: &Path,
        job: &InstallJob<'_>,
    ) -> Result<EntryResult, String> {
        let adapter = adapter_for(&entry.source_kind)
            .ok_or_else(|| format!("source kind \"{}\" has no adapter", entry.source_kind))?;
        let is_remote = entry.source_kind != "local-file";
        if is_remote {
            let current = chart_inventory::read_bundle(&self.db, &entry.entry_id)?
                .filter(|bundle| {
                    bundle.source_id == entry.source_id
                        && bundle.revision.trim() == entry.source_revision.trim()
                        && crate::file_ops::safe_relative_path(&bundle.bundle_rel_path)
                            .map(|relative| self.root.join(relative).is_file())
                            .unwrap_or(false)
                })
                .is_some();
            if !current {
                job.emit_phase(Some(&entry.entry_id), "download", index, count, 0, entry.bytes);
                let ctx = AcquireContext {
                    charts_root: &self.root,
                    job_id: job.job_id,
                    entry_index: index,
                    entry_count: count,
                    cancel: job.cancel,
                    emit: job.emit,
                };
                if let Some(bundle) = adapter.acquire_payload(source, entry, &ctx)? {
                    chart_inventory::upsert_bundle(&self.db, &bundle)?;
                    // The source bundle is on disk — the download step for this entry is done
                    // (the install/convert steps may still follow).  Emitted so a live batch meter
                    // can count the download without waiting for the whole job to settle.
                    job.emit_phase(
                        Some(&entry.entry_id),
                        "downloaded",
                        index,
                        count,
                        bundle.bundle_bytes,
                        Some(bundle.bundle_bytes),
                    );
                    log::info!(
                        "chart: acquired source bundle for {} ({} bytes, rev {})",
                        entry.entry_id,
                        bundle.bundle_bytes,
                        if bundle.revision.trim().is_empty() { "unversioned" } else { bundle.revision.trim() }
                    );
                }
            }
        }
        if job.cancel.is_cancelled() {
            return Ok(EntryResult::Cancelled(cancelled_skip(entry)));
        }
        job.emit_phase(Some(&entry.entry_id), "install", index, count, entry.bytes.unwrap_or(0), entry.bytes);
        let resolved = match adapter.resolve_installable(source, entry, &self.root) {
            Ok(value) => value,
            Err(reason) if is_remote && reason.starts_with(chart_acquire::NO_RECEIPT_PREFIX) => {
                return Ok(EntryResult::Pending(ChartInstallRefusal {
                    entry_id: entry.entry_id.clone(),
                    title: entry.title.clone(),
                    reason,
                }));
            }
            Err(reason) => return Err(reason),
        };
        // The staging file name is derived from the selection index, never from catalog text.
        let staged = staging_dir.join(format!("catalog-{index}.part"));
        chart_acquire::stage_copy(&resolved.path, &staged)?;
        let verification = match chart_acquire::verify_payload(&staged, &resolved.expected_sha256, resolved.expected_bytes) {
            Ok(verification) => verification,
            Err(reason) => {
                chart_acquire::remove_staged(&staged);
                return Err(reason);
            }
        };
        let info = match ChartArchive::open(&staged) {
            Ok(archive) => archive.info().clone(),
            Err(reason) => {
                chart_acquire::remove_staged(&staged);
                return Err(reason);
            }
        };
        if let Some(existing) = chart_inventory::read_archive(&self.db, &info.archive_id)? {
            if existing.catalog_entry_id != entry.entry_id {
                chart_acquire::remove_staged(&staged);
                return Ok(EntryResult::Skipped(ChartInstallSkip {
                    entry_id: entry.entry_id.clone(),
                    title: entry.title.clone(),
                    archive_id: existing.archive_id.clone(),
                    reason: format!("the same archive is already installed under catalog entry {}", existing.catalog_entry_id),
                }));
            }
        }
        if !verification.checksum_verified {
            log::warn!(
                "chart: catalog entry {} stated no checksum — the payload was size-checked and opened, and is recorded as unverified",
                entry.entry_id
            );
        }
        let overwrote = chart_inventory::archive_by_catalog_entry(&self.db, &entry.entry_id)?.is_some();
        let file_name = format!("{ARCHIVE_PREFIX}{}{ARCHIVE_SUFFIX}", info.archive_id);
        let final_path = self.root.join(&file_name);
        let committed = self.commit_staged(
            StagedInstall {
                entry_id: entry.entry_id.clone(),
                kind: entry.kind.clone(),
                title: entry.title.clone(),
                band: chart_band::normalise_band(&entry.scale_band),
                catalog_issued_epoch_secs: entry.catalog_issued_epoch_secs,
                staged,
                final_path,
                file_name,
                info,
                payload_sha256: verification.sha256,
                source_revision: entry.source_revision.clone(),
            },
            false,
        )?;
        job.emit_phase(Some(&entry.entry_id), "done", index, count, committed.info.bytes, Some(committed.info.bytes));
        log::info!(
            "chart: installed {} \"{}\" ({} bytes) from catalog entry {}",
            committed.info.archive_id,
            committed.info.title,
            committed.info.bytes,
            entry.entry_id
        );
        Ok(EntryResult::Installed(ChartInstalledEntry {
            entry_id: entry.entry_id.clone(),
            archive_id: committed.info.archive_id,
            title: committed.info.title,
            activated: committed.activated,
            overwrote,
        }))
    }

}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    use pmtiles::TileType;

    use crate::chart::tests::{write_fixture, CENTRE_TILE, METADATA, WRAPPED_TILE};
    use crate::chart::TileLookup;

    struct Scratch(PathBuf);

    impl Scratch {
        fn new(label: &str) -> Self {
            let unique = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|elapsed| elapsed.as_nanos())
                .unwrap_or(0);
            let path = std::env::temp_dir().join(format!("tmt-store-{label}-{unique}"));
            fs::create_dir_all(&path).expect("scratch directory");
            Self(path)
        }

        fn join(&self, name: &str) -> PathBuf {
            self.0.join(name)
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn open_store(scratch: &Scratch) -> ChartStore {
        let data = scratch.join("data");
        fs::create_dir_all(&data).expect("data dir");
        let db = Arc::new(Db::open(&data).expect("db"));
        ChartStore::open(scratch.join("charts"), db)
    }

    fn run_install(
        store: &ChartStore,
        ids: &[String],
    ) -> Result<crate::chart_catalog::ChartInstallOutcome, String> {
        let cancel = CancelFlag::new();
        let emit = |_progress: ChartDownloadProgress| {};
        let job = InstallJob {
            job_id: "test-job",
            cancel: &cancel,
            emit: &emit,
        };
        store.install_catalog_entries(ids, &job)
    }

    fn source_archive(scratch: &Scratch, name: &str, tile: &[u8]) -> PathBuf {
        let path = scratch.join(name);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).expect("fixture parent");
        }
        write_fixture(&path, TileType::Mvt, METADATA, &[(1, 1, 1, tile)], None);
        path
    }

    fn tile(store: &ChartStore, z: u8, x: u32, y: u32) -> Result<TileLookup, String> {
        match store.snapshot() {
            Some(archive) => archive.tile(z, x, y),
            None => Err(store.unavailable_reason()),
        }
    }

    fn found_bytes(lookup: TileLookup) -> Vec<u8> {
        match lookup {
            TileLookup::Found(bytes) => bytes,
            TileLookup::Missing => panic!("expected the tile to be present"),
        }
    }

    /// A fixture archive with distinct content (lengths differ, so the content-derived ids do too).
    fn fixture_archive(scratch: &Scratch, tag: &str) -> Arc<ChartArchive> {
        let body = format!("tile-{tag}-{}", "x".repeat(tag.len()));
        let path = source_archive(scratch, &format!("{tag}.pmtiles"), body.as_bytes());
        Arc::new(ChartArchive::open(&path).expect("fixture archive opens"))
    }

    fn cached_ids(store: &ChartStore) -> Vec<String> {
        store.lock_readers().readers.ids()
    }

    /// A `ChartArchiveInfo` fixture for the pure datum-ranking tests: a real fixture archive whose
    /// record is then set to the datum/band/scale the test is about.
    fn datum_fixture(
        archive_id: &str,
        sounding_datum: &str,
        band: &str,
        cscl: u32,
    ) -> ChartArchiveInfo {
        let scratch = Scratch::new("datum-fixture");
        let store = open_store(&scratch);
        let source = source_archive(&scratch, &format!("{archive_id}.pmtiles"), b"tile");
        let mut info = store.activate_external(&source).expect("fixture archive");
        info.archive_id = archive_id.to_string();
        info.sounding_datum = sounding_datum.to_string();
        info.band = band.to_string();
        info.cscl = cscl;
        info.datum_provenance = if sounding_datum.trim().is_empty() {
            crate::chart::DATUM_NONE.to_string()
        } else {
            crate::chart::DATUM_FROM_ARCHIVE.to_string()
        };
        info
    }

    #[test]
    fn an_operator_note_is_the_last_resort_and_says_it_is_not_in_the_archive() {
        let scratch = Scratch::new("datum-note");
        let store = open_store(&scratch);
        let source = source_archive(&scratch, "a.pmtiles", b"tile-a");
        let info = store.activate_external(&source).expect("activation");
        assert_eq!(info.datum_provenance, crate::chart::DATUM_NONE);
        assert!(info.sounding_datum.is_empty(), "no datum is ever assumed");

        // Nothing states one: still `none`, and no notice to show.
        let resolved = store.resolved_info(&info);
        assert_eq!(resolved.datum_provenance, crate::chart::DATUM_NONE);
        assert!(resolved.datum_notice.is_empty());

        // A note (V020) is the last tier: it answers `manual`, never `archive` / `tile`.
        store
            .db()
            .with_conn("seed archive note", |conn| -> rusqlite::Result<()> {
                conn.execute(
                    "INSERT INTO chart_archive_notes
                         (archive_id, sounding_datum, note, updated_epoch_secs)
                     VALUES (?1, 'MLLW', 'stated on the chart cover', 1800000000)",
                    rusqlite::params![info.archive_id],
                )?;
                Ok(())
            })
            .expect("note row");
        let resolved = store.resolved_info(&info);
        assert_eq!(resolved.sounding_datum, "MLLW");
        assert_eq!(resolved.datum_provenance, crate::chart::DATUM_MANUAL);
        assert!(!resolved.datum_conflict);
        assert!(
            resolved.datum_notice.contains("operator-stated, not in the archive"),
            "{}",
            resolved.datum_notice
        );
        assert!(
            resolved.datum_notice.contains("stated on the chart cover"),
            "{}",
            resolved.datum_notice
        );
        // An archive that states its own datum ignores the note entirely.
        let mut stated = info.clone();
        stated.sounding_datum = "MHWS".to_string();
        stated.datum_provenance = crate::chart::DATUM_FROM_ARCHIVE.to_string();
        let resolved = store.resolved_info(&stated);
        assert_eq!(resolved.sounding_datum, "MHWS");
        assert_eq!(resolved.datum_provenance, crate::chart::DATUM_FROM_ARCHIVE);
        assert!(resolved.datum_notice.is_empty());
    }

    #[test]
    fn the_datum_tiers_prefer_the_closest_band_then_scale_and_name_a_conflict() {
        // `"Mean Low Gulf (MLG)"` and `"Mean low gulf"` are ONE datum (abbreviation / case only);
        // `"MLLW"` is a different one.  The conflict flag is about the datum, never the spelling.
        assert_eq!(datum_key("Mean Low Gulf (MLG)"), datum_key("  mean   low gulf "));
        assert_ne!(datum_key("MLLW"), datum_key("Mean Low Gulf (MLG)"));

        let target = datum_fixture("target0001", "", "harbour", 12_000);
        let candidates = vec![
            DatumCandidate {
                archive_id: "otherband01".to_string(),
                sounding_datum: "MLLW".to_string(),
                vertical_datum: String::new(),
                band: "overview".to_string(),
                cscl: 1_000_000,
            },
            DatumCandidate {
                archive_id: "sameband01".to_string(),
                sounding_datum: "Mean Low Gulf (MLG)".to_string(),
                vertical_datum: String::new(),
                band: "harbour".to_string(),
                cscl: 8_000,
            },
        ];
        let chosen = choose_inherited_datum(&target, &candidates).expect("a neighbour states one");
        assert_eq!(chosen.sounding_datum, "Mean Low Gulf (MLG)", "same band wins");
        assert_eq!(chosen.sources, vec!["sameband01".to_string()]);
        assert!(chosen.conflict, "the other band states a different datum");
        assert_eq!(chosen.conflict_values, vec!["MLLW".to_string()]);
        assert_eq!(chosen.conflict_sources, vec!["otherband01".to_string()]);

        // Same band, two neighbours: agreement is no conflict and both are named.
        let agreeing = vec![
            DatumCandidate {
                archive_id: "farscale01".to_string(),
                sounding_datum: "MLLW".to_string(),
                vertical_datum: String::new(),
                band: "harbour".to_string(),
                cscl: 40_000,
            },
            DatumCandidate {
                archive_id: "nearscale1".to_string(),
                sounding_datum: "mllw".to_string(),
                vertical_datum: String::new(),
                band: "harbour".to_string(),
                cscl: 12_100,
            },
        ];
        let chosen = choose_inherited_datum(&target, &agreeing).expect("a neighbour states one");
        assert_eq!(
            chosen.sources,
            vec!["nearscale1".to_string(), "farscale01".to_string()],
            "the closest scale is named first"
        );
        assert!(!chosen.conflict, "mllw and MLLW are the same datum");
        assert!(chosen.conflict_values.is_empty());

        // The target is never its own neighbour, and a neighbour with no datum is not a candidate.
        let self_only = vec![DatumCandidate {
            archive_id: "target0001".to_string(),
            sounding_datum: "MLLW".to_string(),
            vertical_datum: String::new(),
            band: "harbour".to_string(),
            cscl: 12_000,
        }];
        assert!(choose_inherited_datum(&target, &self_only).is_none());
        let blank = vec![DatumCandidate {
            archive_id: "nodatum001".to_string(),
            sounding_datum: "   ".to_string(),
            vertical_datum: String::new(),
            band: "harbour".to_string(),
            cscl: 12_000,
        }];
        assert!(choose_inherited_datum(&target, &blank).is_none());
    }

    #[test]
    fn lru_hit_promotion_protects_the_used_reader_from_eviction() {
        let scratch = Scratch::new("lru-hit");
        let tags: Vec<String> = (1..=OPEN_READER_CAPACITY + 1).map(|n| "a".repeat(n)).collect();
        let archives: Vec<Arc<ChartArchive>> = tags
            .iter()
            .map(|tag| fixture_archive(&scratch, tag))
            .collect();
        let ids: Vec<String> = archives
            .iter()
            .map(|archive| archive.info().archive_id.clone())
            .collect();
        let mut lru = OpenReaderLru::new(OPEN_READER_CAPACITY);
        for archive in &archives[..OPEN_READER_CAPACITY] {
            assert!(
                lru.insert(archive.clone()).is_none(),
                "no eviction below capacity"
            );
        }
        assert_eq!(
            lru.ids(),
            ids[..OPEN_READER_CAPACITY].to_vec(),
            "insertion order runs LRU → MRU"
        );
        assert!(lru.get(&ids[0]).is_some(), "a cached id is a hit");
        let mut promoted = ids[1..OPEN_READER_CAPACITY].to_vec();
        promoted.push(ids[0].clone());
        assert_eq!(
            lru.ids(),
            promoted,
            "a hit promotes the reader to most-recently-used"
        );
        let evicted = lru
            .insert(archives[OPEN_READER_CAPACITY].clone())
            .expect("the reader past capacity evicts one");
        assert_eq!(
            evicted.archive_id, ids[1],
            "the least recently used reader is evicted — not the promoted hit"
        );
        assert!(lru.get(&ids[1]).is_none(), "the evicted reader is gone");
        assert!(lru.get(&ids[0]).is_some(), "the promoted reader survived");
    }

    #[test]
    fn lru_capacity_evicts_in_access_order() {
        let scratch = Scratch::new("lru-order");
        let tags: Vec<String> = (1..=OPEN_READER_CAPACITY + 2).map(|n| "a".repeat(n)).collect();
        let archives: Vec<Arc<ChartArchive>> = tags
            .iter()
            .map(|tag| fixture_archive(&scratch, tag))
            .collect();
        let ids: Vec<String> = archives
            .iter()
            .map(|archive| archive.info().archive_id.clone())
            .collect();
        assert_eq!(
            OPEN_READER_CAPACITY, 8,
            "eight open readers: the active chart, the 2-tier underlay and the same-band composited cells"
        );
        let mut lru = OpenReaderLru::new(OPEN_READER_CAPACITY);
        for archive in &archives[..OPEN_READER_CAPACITY] {
            assert!(lru.insert(archive.clone()).is_none());
        }
        assert_eq!(lru.len(), OPEN_READER_CAPACITY);
        let first_evicted = lru
            .insert(archives[OPEN_READER_CAPACITY].clone())
            .expect("evicts the oldest reader");
        assert_eq!(first_evicted.archive_id, ids[0]);
        assert_eq!(
            lru.ids(),
            ids[1..=OPEN_READER_CAPACITY].to_vec()
        );
        let second_evicted = lru
            .insert(archives[OPEN_READER_CAPACITY + 1].clone())
            .expect("evicts the next oldest reader");
        assert_eq!(second_evicted.archive_id, ids[1]);
        assert_eq!(
            lru.ids(),
            ids[2..=OPEN_READER_CAPACITY + 1].to_vec()
        );
        assert_eq!(
            lru.len(),
            OPEN_READER_CAPACITY,
            "capacity never grows past the constant"
        );
    }

    #[test]
    fn lru_invalidate_and_reload_replace_stale_handles() {
        let scratch = Scratch::new("lru-reload");
        let archive = fixture_archive(&scratch, "reload");
        let id = archive.info().archive_id.clone();
        let mut lru = OpenReaderLru::new(OPEN_READER_CAPACITY);
        lru.insert(archive.clone());
        assert!(lru.get(&id).is_some());
        lru.invalidate(&id).expect("the cached handle is dropped");
        assert!(
            lru.get(&id).is_none(),
            "an invalidated reader cannot be fetched"
        );
        assert!(lru.ids().is_empty());

        lru.insert(archive.clone());
        let first = lru.get(&id).expect("cached handle");
        let reopened = Arc::new(
            ChartArchive::open(&scratch.join("reload.pmtiles")).expect("reload from disk"),
        );
        assert!(
            lru.insert(reopened.clone()).is_none(),
            "replacing the same id never evicts another slot"
        );
        assert_eq!(
            lru.len(),
            1,
            "a reload replaces the handle instead of adding a second slot"
        );
        let second = lru.get(&id).expect("reloaded handle");
        assert!(
            !Arc::ptr_eq(&first, &second),
            "the reloaded archive is a fresh PmTilesReader"
        );
        assert!(
            Arc::ptr_eq(&reopened, &second),
            "the cache holds the reloaded handle"
        );
    }

    #[test]
    fn store_keeps_at_most_the_capacity_and_evicts_the_oldest() {
        let scratch = Scratch::new("store-lru");
        let store = open_store(&scratch);
        let mut ids = Vec::new();
        for n in 1..=OPEN_READER_CAPACITY + 1 {
            let tag = "a".repeat(n);
            let body = format!("tile-{tag}-{}", "x".repeat(tag.len()));
            let source = source_archive(&scratch, &format!("{tag}.pmtiles"), body.as_bytes());
            let info = store.activate_external(&source).expect("activation");
            ids.push(info.archive_id);
        }
        assert_eq!(
            cached_ids(&store),
            ids[1..=OPEN_READER_CAPACITY].to_vec(),
            "one activation past capacity leaves the oldest reader evicted"
        );

        // Reactivating the evicted archive is a miss: it reopens and evicts the current LRU.
        store
            .activate_installed(&ids[0])
            .expect("reactivate the evicted archive");
        let mut after_miss = ids[2..=OPEN_READER_CAPACITY].to_vec();
        after_miss.push(ids[0].clone());
        assert_eq!(
            cached_ids(&store),
            after_miss,
            "a cache miss inserts as MRU and evicts the least recently used reader"
        );

        // Reactivating a cached archive is a hit: the same open reader is reused and promoted.
        let cached = OPEN_READER_CAPACITY - 1;
        let before = store
            .lock_readers()
            .readers
            .get(&ids[cached])
            .expect("cached handle");
        store
            .activate_installed(&ids[cached])
            .expect("activate a cached archive");
        let after = store.snapshot().expect("active handle");
        assert!(
            Arc::ptr_eq(&before, &after),
            "reactivating a cached archive reuses the same open reader"
        );
    }

    #[test]
    fn activating_an_archive_whose_file_vanished_invalidates_the_stale_reader() {
        let scratch = Scratch::new("store-vanish");
        let source = source_archive(&scratch, "picked.pmtiles", CENTRE_TILE);
        let store = open_store(&scratch);
        let info = store.activate_external(&source).expect("activation");
        let row = chart_inventory::read_archive(&store.db, &info.archive_id)
            .expect("read")
            .expect("inventory row");
        fs::remove_file(store.root().join(&row.file_name)).expect("remove archived file");
        let err = store
            .activate_installed(&info.archive_id)
            .expect_err("a vanished file is refused");
        assert!(err.contains("could not be opened"), "{err}");
        assert!(
            !cached_ids(&store).contains(&info.archive_id),
            "the stale cached reader was dropped before the reopen failed"
        );
    }

    #[test]
    fn reinstalling_an_archive_replaces_its_cached_reader() {
        let scratch = Scratch::new("store-reload");
        let catalog_dir = scratch.join("catalog");
        let payload = source_archive(&scratch, "catalog/payloads/a.pmtiles", CENTRE_TILE);
        let sha = chart_acquire::sha256_file(&payload).expect("sha");
        let bytes = fs::metadata(&payload).expect("meta").len();
        let manifest = write_manifest(
            &catalog_dir,
            &manifest_entry("a", "s57-pmtiles", "payloads/a.pmtiles", bytes, &sha),
        );
        let store = open_store(&scratch);
        store.import_catalog(&manifest).expect("import");
        let ids = vec!["a".to_string()];
        run_install(&store, &ids).expect("install");
        let id = store.status().active.expect("active").archive_id;
        let before = store.snapshot().expect("cached active handle");
        assert_eq!(cached_ids(&store), vec![id.clone()]);

        run_install(&store, &ids).expect("reinstall");
        let after = store.snapshot().expect("reloaded active handle");
        assert_eq!(
            after.info().archive_id,
            id,
            "the reinstall kept the archive identity"
        );
        assert!(
            !Arc::ptr_eq(&before, &after),
            "the overwrite dropped the stale reader and reopened the archive"
        );
        assert_eq!(
            cached_ids(&store),
            vec![id],
            "the reload replaced the cached handle instead of adding a slot"
        );
    }

    #[test]
    fn fresh_store_reports_no_archive_with_a_reason() {
        let scratch = Scratch::new("fresh");
        let store = open_store(&scratch);
        let status = store.status();
        assert!(status.active.is_none());
        assert_eq!(
            status.reason.as_deref(),
            Some("no chart archive has been installed yet")
        );
        assert_eq!(status.archives_on_disk, 0);
        assert!(status.coverage.is_empty());
        assert!(status.active_kind.is_none());
        assert!(status.active_role.is_none(), "no active archive has no role");
        assert!(status.charts_directory.ends_with("charts"));

        let err = tile(&store, 1, 1, 1).expect_err("no archive to read");
        assert!(err.contains("no chart archive"), "{err}");
    }

    #[test]
    fn activate_external_installs_a_row_a_file_and_serves_tiles() {
        let scratch = Scratch::new("external");
        let source = source_archive(&scratch, "picked.pmtiles", CENTRE_TILE);
        let store = open_store(&scratch);

        let info = store.activate_external(&source).expect("activation");
        let status = store.status();
        assert_eq!(
            status.active.as_ref().map(|active| &active.archive_id),
            Some(&info.archive_id)
        );
        assert!(status.reason.is_none());
        assert_eq!(status.active_kind.as_deref(), Some("s57-pmtiles"));
        assert_eq!(
            status.active_role.as_deref(),
            Some("navigation"),
            "a chart archive's role is navigation"
        );
        assert_eq!(status.archives_on_disk, 1);
        assert_eq!(status.coverage.len(), 1);
        assert!(status.coverage[0].is_active);
        assert_eq!(status.coverage[0].kind, "s57-pmtiles");
        assert_eq!(status.coverage[0].role, "navigation", "a picked chart is a navigation archive");
        assert!(
            !store.root().join(ACTIVE_FILE_NAME).exists(),
            "the legacy pointer must never be written by new activations"
        );

        let row = chart_inventory::read_archive(&store.db, &info.archive_id)
            .expect("read")
            .expect("inventory row");
        assert_eq!(row.file_name, format!("chart-{}.pmtiles", info.archive_id));
        assert!(row.installed_epoch_secs > 0, "Rule 3 timestamp");
        assert_eq!(row.payload_sha256.len(), 64, "the installed checksum is recorded");
        assert!(store.root().join(&row.file_name).exists());

        assert_eq!(found_bytes(tile(&store, 1, 1, 1).expect("tile")), CENTRE_TILE);
    }

    #[test]
    fn a_picked_specialty_overlay_archive_is_refused_without_writing_anything() {
        let scratch = Scratch::new("overlay-pick");
        let source = scratch.join("boem_blocks.pmtiles");
        let metadata = r#"{"name":"BOEM leases","vector_layers":[{"id":"boem_blocks","minzoom":0,"maxzoom":2}]}"#;
        write_fixture(&source, TileType::Mvt, metadata, &[(1, 1, 1, CENTRE_TILE)], None);
        let store = open_store(&scratch);

        // The picked file evidences an overlay kind: the "install and show" path refuses it with
        // the specialty-drop-zone sentence instead of making it the active chart.
        let err = store
            .activate_external(&source)
            .expect_err("a picked overlay archive is never the active chart");
        assert!(err.contains("boem-blocks"), "{err}");
        assert!(err.contains("specialty overlay archive"), "{err}");
        assert!(err.contains("specialty drop zone"), "{err}");

        // Zero writes: no inventory row, no archive file, nothing staged, nothing active.
        let status = store.status();
        assert!(status.active.is_none());
        assert!(status.active_role.is_none());
        assert!(status.coverage.is_empty());
        assert_eq!(status.archives_on_disk, 0);
        assert!(chart_inventory::list_archives(&store.db).expect("rows").is_empty());
        let staged: Vec<_> = fs::read_dir(store.root().join(STAGING_DIR))
            .map(|entries| entries.flatten().collect())
            .unwrap_or_default();
        assert!(staged.is_empty(), "nothing was staged for the refused file");
    }

    #[test]
    fn activating_another_external_archive_keeps_both_installed() {
        let scratch = Scratch::new("multi");
        let first_source = source_archive(&scratch, "first.pmtiles", CENTRE_TILE);
        let second_source = source_archive(&scratch, "second.pmtiles", WRAPPED_TILE);
        let store = open_store(&scratch);

        let first = store.activate_external(&first_source).expect("first");
        let second = store.activate_external(&second_source).expect("second");
        assert_ne!(first.archive_id, second.archive_id);
        assert_eq!(found_bytes(tile(&store, 1, 1, 1).expect("tile")), WRAPPED_TILE);

        let status = store.status();
        assert_eq!(status.archives_on_disk, 2, "multi-install retention");
        assert_eq!(status.coverage.len(), 2);
        assert_eq!(status.coverage.iter().filter(|row| row.is_active).count(), 1);
        assert_eq!(
            status.active.as_ref().map(|active| &active.archive_id),
            Some(&second.archive_id)
        );
        assert!(store
            .root()
            .join(format!("chart-{}.pmtiles", first.archive_id))
            .exists());

        // Switching back is an id, never a path.
        let back = store.activate_installed(&first.archive_id).expect("activate first");
        assert_eq!(back.archive_id, first.archive_id);
        assert_eq!(found_bytes(tile(&store, 1, 1, 1).expect("tile")), CENTRE_TILE);
        assert_eq!(store.status().archives_on_disk, 2);
    }

    #[test]
    fn activating_the_same_external_archive_again_is_a_no_op() {
        let scratch = Scratch::new("same");
        let source = source_archive(&scratch, "picked.pmtiles", CENTRE_TILE);
        let store = open_store(&scratch);
        let first = store.activate_external(&source).expect("activation");
        let second = store.activate_external(&source).expect("second activation");
        assert_eq!(first.archive_id, second.archive_id);
        assert_eq!(store.status().archives_on_disk, 1, "no second copy was made");
    }

    #[test]
    fn a_refused_archive_leaves_the_active_one_in_place() {
        let scratch = Scratch::new("refuse");
        let good = source_archive(&scratch, "good.pmtiles", CENTRE_TILE);
        let garbage = scratch.join("garbage.pmtiles");
        fs::write(&garbage, b"this is not a chart archive").expect("garbage file");
        let store = open_store(&scratch);

        let active = store.activate_external(&good).expect("activation");
        let err = store
            .activate_external(&garbage)
            .expect_err("garbage must be refused");
        assert!(err.contains("not a PMTiles archive"), "{err}");

        assert_eq!(
            store.status().active.map(|info| info.archive_id),
            Some(active.archive_id)
        );
        assert_eq!(found_bytes(tile(&store, 1, 1, 1).expect("tile")), CENTRE_TILE);
        assert_eq!(store.status().archives_on_disk, 1);
    }

    #[test]
    fn a_corrupt_archived_file_is_repaired_by_the_same_source() {
        let scratch = Scratch::new("repair");
        let source = source_archive(&scratch, "picked.pmtiles", CENTRE_TILE);
        let root = scratch.join("charts");
        let archive_id = {
            let store = open_store(&scratch);
            store.activate_external(&source).expect("activation").archive_id
        };

        let archived = root.join(format!("chart-{archive_id}.pmtiles"));
        fs::write(&archived, b"not a chart archive any more").expect("corrupt the archive");

        let reopened = open_store(&scratch);
        assert!(
            reopened.status().active.is_none(),
            "the corrupt file cannot be opened, so nothing is active"
        );
        assert!(reopened
            .status()
            .reason
            .expect("reason")
            .contains("could not be opened"));

        let repaired = reopened
            .activate_external(&source)
            .expect("activation repairs the archive");
        assert_eq!(repaired.archive_id, archive_id);
        assert_eq!(
            found_bytes(tile(&reopened, 1, 1, 1).expect("tile")),
            CENTRE_TILE
        );
    }

    #[test]
    fn reopening_loads_the_active_archive_from_the_inventory() {
        let scratch = Scratch::new("reopen");
        let source = source_archive(&scratch, "picked.pmtiles", CENTRE_TILE);
        let archive_id = {
            let store = open_store(&scratch);
            store.activate_external(&source).expect("activation").archive_id
        };
        let reopened = open_store(&scratch);
        assert_eq!(
            reopened.status().active.map(|info| info.archive_id),
            Some(archive_id),
            "the inventory is the source of truth across launches"
        );
        assert_eq!(
            found_bytes(tile(&reopened, 1, 1, 1).expect("tile")),
            CENTRE_TILE
        );
    }

    #[test]
    fn a_legacy_pointer_is_migrated_once_and_never_rewritten() {
        let scratch = Scratch::new("legacy");
        let source = source_archive(&scratch, "legacy.pmtiles", CENTRE_TILE);
        let root = scratch.join("charts");
        fs::create_dir_all(&root).expect("charts dir");
        let info = ChartArchive::open(&source).expect("open").info().clone();
        let file_name = format!("chart-{}.pmtiles", info.archive_id);
        fs::copy(&source, root.join(&file_name)).expect("copy");
        let pointer = ActiveChart {
            archive_id: info.archive_id.clone(),
            file_name: file_name.clone(),
            installed_epoch_secs: 1_700_000_000,
        };
        let pointer_path = root.join(ACTIVE_FILE_NAME);
        let pointer_json = serde_json::to_string_pretty(&pointer).expect("json");
        fs::write(&pointer_path, &pointer_json).expect("pointer");

        let store = open_store(&scratch);
        let status = store.status();
        assert_eq!(
            status.active.map(|active| active.archive_id),
            Some(info.archive_id.clone())
        );
        assert_eq!(status.active_kind.as_deref(), Some("s57-pmtiles"));
        assert_eq!(
            status.active_role.as_deref(),
            Some("navigation"),
            "a chart archive's role is navigation"
        );
        assert_eq!(status.coverage.len(), 1);
        assert!(status.coverage[0].is_active);
        assert_eq!(
            fs::read_to_string(&pointer_path).expect("pointer read"),
            pointer_json,
            "the legacy pointer is kept as a backup and never rewritten"
        );
        drop(store);

        let reopened = open_store(&scratch);
        assert_eq!(
            reopened.status().coverage.len(),
            1,
            "a second launch does not duplicate the migrated row"
        );
    }

    #[test]
    fn the_orphan_sweep_keeps_every_inventoried_archive() {
        let scratch = Scratch::new("orphan");
        let first = source_archive(&scratch, "first.pmtiles", CENTRE_TILE);
        let second = source_archive(&scratch, "second.pmtiles", WRAPPED_TILE);
        {
            let store = open_store(&scratch);
            store.activate_external(&first).expect("first");
            store.activate_external(&second).expect("second");
            assert_eq!(store.status().archives_on_disk, 2);
        }
        let root = scratch.join("charts");
        let stray = root.join("chart-0123456789abcdef.pmtiles");
        fs::write(&stray, b"left behind").expect("stray");

        let reopened = open_store(&scratch);
        assert_eq!(
            reopened.status().coverage.len(),
            2,
            "both inventory rows survive the sweep"
        );
        assert!(!stray.exists(), "an un-inventoried chart-*.pmtiles is swept");
    }

    fn manifest_entry(entry_id: &str, kind: &str, source_ref: &str, bytes: u64, sha256: &str) -> String {
        format!(
            r#"{{"entry_id":"{entry_id}","kind":"{kind}","title":"Chart {entry_id}","region":"West Coast","scale_band":"harbour","min_longitude":-119.1,"min_latitude":33.3,"max_longitude":-118.8,"max_latitude":33.6,"min_zoom":9,"max_zoom":15,"bytes":{bytes},"sha256":"{sha256}","source_ref":"{source_ref}"}}"#
        )
    }

    fn write_manifest(dir: &Path, entries: &str) -> PathBuf {
        fs::create_dir_all(dir).expect("catalog dir");
        let path = dir.join("catalog.json");
        let raw = format!(
            r#"{{"schema_version":1,"catalog_id":"test-cat","title":"Test Catalog","issued_epoch_secs":{},"entries":[{entries}]}}"#,
            get_current_epoch_secs() - 10 * 86_400
        );
        fs::write(&path, raw).expect("manifest");
        path
    }

    #[test]
    fn catalog_import_preview_install_and_skip_work_end_to_end() {
        let scratch = Scratch::new("catalog");
        let catalog_dir = scratch.join("catalog");
        let payload = source_archive(&scratch, "catalog/payloads/a.pmtiles", CENTRE_TILE);
        let sha = chart_acquire::sha256_file(&payload).expect("sha");
        let bytes = fs::metadata(&payload).expect("meta").len();
        let manifest = write_manifest(
            &catalog_dir,
            &format!(
                "{},{}",
                manifest_entry("a", "s57-pmtiles", "payloads/a.pmtiles", bytes, &sha),
                manifest_entry("reserved", "raster-tiles", "payloads/a.pmtiles", bytes, &sha)
            ),
        );
        let store = open_store(&scratch);

        let summary = store.import_catalog(&manifest).expect("import");
        assert_eq!(summary.entry_count, 2);

        let view = store
            .catalog_view(&ChartCatalogFilter::default(), 180)
            .expect("view");
        assert_eq!(view.entries.len(), 2);
        assert_eq!(view.facets.regions, vec!["West Coast".to_string()]);
        let reserved = view
            .entries
            .iter()
            .find(|entry| entry.entry_id == "reserved")
            .expect("reserved row");
        assert!(!reserved.kind_installable);

        let ids = vec!["a".to_string(), "reserved".to_string()];
        let plan = store.plan_catalog_install(&ids).expect("plan");
        assert_eq!(plan.install_count, 1);
        assert_eq!(plan.blocked.len(), 1);
        assert_eq!(plan.approx_bytes, Some(bytes));

        let outcome = run_install(&store, &ids).expect("install");
        assert_eq!(outcome.installed.len(), 1);
        assert!(outcome.installed[0].activated, "a first install becomes active");
        assert_eq!(outcome.failed.len(), 1);
        assert!(outcome.failed[0].reason.contains("reserved"));
        assert!(outcome.active_archive_id.is_some());
        let status = store.status();
        assert_eq!(status.coverage.len(), 1);
        assert_eq!(
            status.coverage[0].catalog_issued_epoch_secs,
            view.sources[0].issued_epoch_secs
        );
        assert_eq!(
            status.coverage[0].catalog_entry_id, "a",
            "the installed archive carries the catalog entry it came from (the join key)"
        );
        assert_eq!(
            status.coverage[0].source_revision, "",
            "a local manifest install records no adapter revision — never a fabricated one"
        );
        assert_eq!(
            status.coverage[0].title, "Chart a",
            "the catalog's own title wins over the archive's embedded name"
        );
        assert_eq!(
            status.active.as_ref().expect("an active archive").title, "Chart a",
            "the status record carries the inventory title, not the archive's own \"Test chart\""
        );
        let activated = store
            .activate_installed(&status.coverage[0].archive_id)
            .expect("reactivate the installed archive");
        assert_eq!(
            activated.title, "Chart a",
            "the activate command answers with the same display title the status reports"
        );
        assert_eq!(
            status.coverage[0].band, "harbour",
            "the band the catalog offered the chart as is stored on the archive row"
        );
        assert_eq!(status.coverage[0].band_priority, Some(4), "harbour is priority 4");
        assert_eq!(
            status.coverage[0].tile_type, "mvt",
            "the coverage row carries the tier the archive header states — measured, never assumed"
        );
        assert_eq!(
            status.coverage[0].min_zoom, 2,
            "the band floor is clamped to the archive's own ceiling (2), never above it"
        );
        assert_eq!(status.coverage[0].max_zoom, 2);
        assert_eq!(
            found_bytes(tile(&store, 1, 1, 1).expect("tile")),
            CENTRE_TILE
        );

        let view = store
            .catalog_view(&ChartCatalogFilter::default(), 180)
            .expect("view");
        let a = view.entries.iter().find(|entry| entry.entry_id == "a").expect("a");
        assert_eq!(a.install_state, "installed");
        assert!(a.installed_is_active);

        let again = run_install(&store, &["a".to_string()]).expect("again");
        assert_eq!(again.installed.len(), 1, "selecting an installed row reinstalls it");
        assert!(again.installed[0].overwrote);
        assert!(again.skipped.is_empty());
        assert_eq!(store.status().archives_on_disk, 1, "the archive file was replaced, not duplicated");
    }

    #[test]
    fn an_overlay_archive_installs_from_the_catalog_and_is_never_the_active_chart() {
        let scratch = Scratch::new("overlay-install");
        let catalog_dir = scratch.join("catalog");
        let block = source_archive(&scratch, "catalog/payloads/blocks.pmtiles", CENTRE_TILE);
        let chart = source_archive(&scratch, "catalog/payloads/chart.pmtiles", WRAPPED_TILE);
        let block_sha = chart_acquire::sha256_file(&block).expect("sha blocks");
        let chart_sha = chart_acquire::sha256_file(&chart).expect("sha chart");
        let block_bytes = fs::metadata(&block).expect("meta blocks").len();
        let chart_bytes = fs::metadata(&chart).expect("meta chart").len();
        let manifest = write_manifest(
            &catalog_dir,
            &format!(
                "{},{}",
                manifest_entry(
                    "blocks",
                    "boem-blocks",
                    "payloads/blocks.pmtiles",
                    block_bytes,
                    &block_sha
                ),
                manifest_entry("chart", "s57-pmtiles", "payloads/chart.pmtiles", chart_bytes, &chart_sha),
            ),
        );
        let store = open_store(&scratch);
        store.import_catalog(&manifest).expect("import");

        // The overlay kind is catalog-installable: `kind_installable` is true and the plan accepts it
        // — the ordinary catalog flow, no second installer.
        let view = store
            .catalog_view(&ChartCatalogFilter::default(), 180)
            .expect("view");
        let blocks = view
            .entries
            .iter()
            .find(|entry| entry.entry_id == "blocks")
            .expect("blocks row");
        assert!(blocks.kind_installable, "boem-blocks is installable through the ordinary flow");
        assert!(blocks.kind_reason.is_none());
        let plan = store
            .plan_catalog_install(&["blocks".to_string()])
            .expect("plan");
        assert_eq!(plan.install_count, 1);
        assert!(plan.blocked.is_empty());

        // Installed on an empty inventory: the row exists with its kind, and NOTHING becomes active.
        let outcome = run_install(&store, &["blocks".to_string()]).expect("install overlay");
        assert_eq!(outcome.installed.len(), 1);
        assert!(
            !outcome.installed[0].activated,
            "an overlay archive never becomes the active chart — not even on an empty inventory"
        );
        let status = store.status();
        assert!(status.active.is_none(), "the active chart is still unset");
        assert_eq!(status.coverage.len(), 1);
        assert_eq!(status.coverage[0].kind, "boem-blocks");
        assert_eq!(
            status.coverage[0].role, "overlay",
            "the coverage row publishes the role its kind derives"
        );
        assert!(
            !status.coverage[0].is_active,
            "the overlay row is a coverage row, never the active archive"
        );

        // It cannot be activated afterwards either — the refusal names the overlay kind.
        let err = store
            .activate_installed(&status.coverage[0].archive_id)
            .expect_err("an overlay archive is refused as the active chart");
        assert!(err.contains("overlay"), "{err}");
        assert!(err.contains("boem-blocks"), "{err}");

        // A chart archive installed beside it becomes the active chart; the overlay stays a row.
        let chart_outcome = run_install(&store, &["chart".to_string()]).expect("install chart");
        assert_eq!(chart_outcome.installed.len(), 1);
        assert!(
            chart_outcome.installed[0].activated,
            "the first chart archive becomes the active chart"
        );
        let status = store.status();
        assert_eq!(status.active.as_ref().expect("active").title, "Chart chart");
        assert_eq!(status.active_role.as_deref(), Some("navigation"));
        assert_eq!(status.coverage.len(), 2);
        let overlay_row = status
            .coverage
            .iter()
            .find(|row| row.kind == "boem-blocks")
            .expect("overlay row");
        assert!(!overlay_row.is_active, "the overlay is still not the active chart");
    }

    #[test]
    fn a_bad_checksum_fails_only_its_entry_and_an_update_is_an_overwrite() {
        let scratch = Scratch::new("catalog-sha");
        let catalog_dir = scratch.join("catalog");
        let payload_a = source_archive(&scratch, "catalog/payloads/a.pmtiles", CENTRE_TILE);
        let payload_b = source_archive(&scratch, "catalog/payloads/b.pmtiles", WRAPPED_TILE);
        let sha_a = chart_acquire::sha256_file(&payload_a).expect("sha a");
        let sha_b = chart_acquire::sha256_file(&payload_b).expect("sha b");
        let bytes_a = fs::metadata(&payload_a).expect("meta a").len();
        let bytes_b = fs::metadata(&payload_b).expect("meta b").len();
        let bad_sha = "0".repeat(64);
        let manifest = write_manifest(
            &catalog_dir,
            &format!(
                "{},{},{}",
                manifest_entry("a", "s57-pmtiles", "payloads/a.pmtiles", bytes_a, &sha_a),
                manifest_entry("b", "s57-pmtiles", "payloads/b.pmtiles", bytes_b, &sha_b),
                manifest_entry("bad", "s57-pmtiles", "payloads/a.pmtiles", bytes_a, &bad_sha),
            ),
        );
        let store = open_store(&scratch);
        store.import_catalog(&manifest).expect("import");

        let first = run_install(&store, &["a".to_string(), "b".to_string()])
            .expect("install a and b");
        assert_eq!(first.installed.len(), 2);
        assert!(first
            .installed
            .iter()
            .any(|entry| entry.entry_id == "a" && entry.activated));
        assert!(first
            .installed
            .iter()
            .any(|entry| entry.entry_id == "b" && !entry.activated));
        let archive_a = first
            .installed
            .iter()
            .find(|entry| entry.entry_id == "a")
            .expect("a")
            .archive_id
            .clone();
        let archive_b = first
            .installed
            .iter()
            .find(|entry| entry.entry_id == "b")
            .expect("b")
            .archive_id
            .clone();

        // A bad checksum fails only its own entry and leaves no staged copy behind.
        let bad = run_install(&store, &["bad".to_string()]).expect("bad run");
        assert!(bad.installed.is_empty());
        assert_eq!(bad.failed.len(), 1);
        assert!(
            bad.failed[0].reason.contains("checksum does not match"),
            "{}",
            bad.failed[0].reason
        );
        let staged_left = fs::read_dir(store.root().join(STAGING_DIR))
            .map(|dir| dir.count())
            .unwrap_or(0);
        assert_eq!(staged_left, 0, "no staged copy survives a failed verification");

        // Activation is by id and does not copy or retire anything.
        let activated = store.activate_installed(&archive_b).expect("activate b");
        assert_eq!(activated.archive_id, archive_b);
        assert_eq!(
            found_bytes(tile(&store, 1, 1, 1).expect("tile")),
            WRAPPED_TILE
        );
        assert_eq!(store.status().archives_on_disk, 2);

        // A re-issued manifest whose checksum differs makes the installed entry an update.
        let changed_sha = format!("{}0", "f".repeat(63));
        let updated_manifest = write_manifest(
            &catalog_dir,
            &format!(
                "{},{}",
                manifest_entry("a", "s57-pmtiles", "payloads/a.pmtiles", bytes_a, &changed_sha),
                manifest_entry("b", "s57-pmtiles", "payloads/b.pmtiles", bytes_b, &sha_b),
            ),
        );
        store
            .import_catalog(&updated_manifest)
            .expect("re-import");
        let view = store
            .catalog_view(&ChartCatalogFilter::default(), 180)
            .expect("view");
        let a = view
            .entries
            .iter()
            .find(|entry| entry.entry_id == "a")
            .expect("a");
        assert_eq!(a.install_state, "update-available");
        let plan = store
            .plan_catalog_install(&["a".to_string()])
            .expect("plan");
        assert_eq!(plan.overwrites.len(), 1);
        assert_eq!(plan.overwrites[0].existing_archive_id, archive_a);
    }
    #[test]
    fn a_noaa_entry_installs_from_a_matching_converted_receipt_and_overwrites() {
        let scratch = Scratch::new("noaa-converted");
        let data = scratch.join("data");
        fs::create_dir_all(&data).expect("data dir");
        let db = Arc::new(Db::open(&data).expect("db"));
        let store = ChartStore::open(scratch.join("charts"), Arc::clone(&db));
        let fixture = source_archive(&scratch, "conv/noaa-local.pmtiles", CENTRE_TILE);
        let inbox = store.root().join("converted");
        fs::create_dir_all(&inbox).expect("inbox");
        let entry_id = "noaa-enc:US5HOUCH";
        let key = entry_key(entry_id).expect("key");
        let archive_path = inbox.join(format!("{key}.pmtiles"));
        fs::copy(&fixture, &archive_path).expect("copy fixture");
        let sha = chart_acquire::sha256_file(&archive_path).expect("sha");
        let bytes = fs::metadata(&archive_path).expect("meta").len();
        let receipt = chart_acquire::ConversionReceipt {
            schema_version: 1,
            entry_id: entry_id.to_string(),
            cell: "US5HOUCH".to_string(),
            revision: "6.0".to_string(),
            archive_sha256: sha.clone(),
            archive_bytes: bytes,
            cells: vec!["US5HOUCH".to_string()],
            built_epoch_secs: get_current_epoch_secs(),
        };
        fs::write(
            inbox.join(format!("{key}.json")),
            serde_json::to_string(&receipt).expect("json"),
        )
        .expect("receipt");
        let source = CatalogSourceRow {
            source_id: "noaa-enc".to_string(),
            catalog_id: "noaa-enc".to_string(),
            title: "NOAA ENC Product Catalog".to_string(),
            issued_epoch_secs: get_current_epoch_secs() - 86_400,
            retrieved_epoch_secs: get_current_epoch_secs(),
            source_file_name: "ENCProdCat.xml".to_string(),
            source_root: String::new(),
            source_url: chart_source_noaa::NOAA_CATALOG_URL.to_string(),
        };
        let draft = chart_manifest::CatalogEntryDraft {
            entry_id: entry_id.to_string(),
            kind: "s57-pmtiles".to_string(),
            title: "Texas - Houston Ship Channel".to_string(),
            region: "17".to_string(),
            states: vec!["TX".to_string()],
            scale_band: "harbour".to_string(),
            bounds: ChartBounds {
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
            catalog_issued_epoch_secs: get_current_epoch_secs() - 86_400,
        };
        chart_inventory::replace_catalog_for_source(&db, &source, &[draft]).expect("catalog");
        chart_inventory::upsert_bundle(
            &db,
            &chart_inventory::BundleRow {
                entry_id: entry_id.to_string(),
                source_id: "noaa-enc".to_string(),
                revision: "6.0".to_string(),
                bundle_sha256: "a".repeat(64),
                bundle_bytes: 1,
                bundle_rel_path: "sources/noaa/US5HOUCH/6.0/bundle.zip".to_string(),
                downloaded_epoch_secs: get_current_epoch_secs(),
            },
        )
        .expect("bundle row");
        let bundle_path = store.root().join("sources/noaa/US5HOUCH/6.0/bundle.zip");
        fs::create_dir_all(bundle_path.parent().expect("parent")).expect("bundle dir");
        fs::write(&bundle_path, b"x").expect("bundle file");

        let view = store
            .catalog_view(&ChartCatalogFilter::default(), 180)
            .expect("view");
        let info = view
            .entries
            .iter()
            .find(|entry| entry.entry_id == entry_id)
            .expect("entry");
        assert_eq!(info.download_state, "downloaded");
        assert_eq!(info.conversion_state, "ready");
        assert!(info.source_supported);

        let ids = vec![entry_id.to_string()];
        let outcome = run_install(&store, &ids).expect("install");
        assert_eq!(outcome.installed.len(), 1);
        assert_eq!(outcome.installed[0].entry_id, entry_id);
        let row = chart_inventory::archive_by_catalog_entry(&db, entry_id)
            .expect("row")
            .expect("installed");
        assert_eq!(row.source_revision, "6.0");
        let again = run_install(&store, &ids).expect("overwrite");
        assert!(again.installed[0].overwrote);
        assert_eq!(store.status().archives_on_disk, 1);
    }
}












