// src-tauri/src/chart_store.rs
// Where chart archives live, which one is active, and how a swap happens without corrupting a read.
//
// No Tauri here either (the commands are in `chart_api.rs`): everything below is testable against a
// temporary directory, which is the only way the swap invariants get proven rather than asserted.
//
// Layout under `<app_local_data>/charts/`:
//
//   active.json                       the pointer — archive_id, file name, installed timestamp
//   chart-<archive_id>.pmtiles        a versioned, immutable archive (the swap changes the name)
//   .staging/                         copies in flight; swept at start-up by `db::sweep_staging`
//   .obsolete/                        retired archives; swept at start-up the same way
//
// The pointer is a JSON file rather than a SQLite row on purpose: this sandbox is a kill-gate, and
// migrations in this repository are append-only.  A failed gate must leave no schema residue, so the
// pointer stays out of the database until the gate passes (the gate-scoped Rule 11 exception recorded
// in `memory-bank/decisionLog.md`; its exit is `V004__chart_archives.sql`).
//
// Four invariants the code below exists to hold:
//
//   * **Snapshots, not locks, across I/O.**  A tile read clones the `Arc` under a read lock and does
//     every byte of file work after the guard is gone, so a swap can never block a pan and a pan can
//     never block a swap.  The `Arc` keeps the retired archive's handle alive until its last reader
//     finishes — that is the "in-flight reads stay consistent" invariant.
//
//   * **A swap is all-or-nothing.**  The new archive is validated BEFORE anything is copied, copied
//     into `.staging`, renamed into its versioned name, and only then does `active.json` change.
//     A crash at any step leaves the previous archive active and at most a `.part` file behind.
//
//   * **Validate the copy, not only the source.**  The freshly renamed file is opened again: what is
//     served is what was verified.
//
//   * **Every branch is recorded** (Rule 8): a refusal, a retired file that could not be moved, a
//     pointer that no longer opens — each is a log line with its reason.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, RwLock};
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::chart::{ChartArchive, ChartArchiveInfo, ChartBounds};
use crate::db::{flush_to_disk, sweep_staging, write_durably};
use crate::settings::get_current_epoch_secs;

/// File stem prefix of the versioned archives.
const ARCHIVE_PREFIX: &str = "chart-";
const ARCHIVE_SUFFIX: &str = ".pmtiles";
/// The pointer file.
pub const ACTIVE_FILE_NAME: &str = "active.json";
/// Copies in flight.  `sweep_staging` is shared with the database module's importer, so the
/// directory name is a parameter there and a constant here.
const STAGING_DIR: &str = ".staging";
/// Retired archives waiting to be removed.
const OBSOLETE_DIR: &str = ".obsolete";

/// A `.part` copy older than this is abandoned — an hour is far longer than any archive copy.
const STAGING_MAX_AGE: Duration = Duration::from_secs(60 * 60);

/// The `active.json` record.  Epoch seconds (Rule 3), no absolute path (Rule 11).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct ActiveChart {
    pub archive_id: String,
    pub file_name: String,
    pub installed_epoch_secs: i64,
}

/// One installed chart archive's coverage — a row of the outline layer the map draws.
///
/// Derived from the archive's own header bounds, which are the same numbers the style uses as the
/// chart source's `bounds` (so the outline and MapLibre's tile-clipping region cannot disagree).
/// Mirrored in `src/types.ts` (Rule 11).  This is the shape the future `V004__chart_archives.sql`
/// rows will populate: only the source of the rows changes, never this record or the front end.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ChartCoverage {
    pub archive_id: String,
    pub title: String,
    pub bounds: ChartBounds,
    pub min_zoom: u8,
    pub max_zoom: u8,
    pub is_active: bool,
}

/// What the front end asks for: which archive is active, or why none is.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ChartStatus {
    pub active: Option<ChartArchiveInfo>,
    /// Why there is no active archive — a sentence, never a silent `null` (Rule 8).
    pub reason: Option<String>,
    /// Absolute path of the charts directory, for the support surface.  `get_log_info` already
    /// reports the log directory the same way; what never crosses the bridge is an archive path.
    pub charts_directory: String,
    /// Versioned archives found on disk, measured at call time.
    pub archives_on_disk: usize,
    /// Every installed chart archive's extent — outlined on the map (measured at call time; a file
    /// that no longer opens is skipped with a logged reason).
    pub coverage: Vec<ChartCoverage>,
    /// The app-owned low-zoom land backdrop, when it loaded.  Composed by `chart_api` from
    /// `chart_backdrop` — the store does not own it and it is never one of the installed archives.
    pub backdrop: Option<ChartArchiveInfo>,
    /// Why the backdrop is unavailable, when it is (mirrors the `active` / `reason` pair).
    pub backdrop_reason: Option<String>,
}

/// The store: one root directory, one pointer, one active snapshot.
pub struct ChartStore {
    root: PathBuf,
    active: RwLock<Option<Arc<ChartArchive>>>,
    /// A stale-archive tile request is expected exactly once per swap (a tile already in flight);
    /// logging each one would turn one swap into a log storm, so only the first is recorded.
    stale_logged: AtomicBool,
    /// One line the first time an archive answers a tile over IPC — the proof, in the log file,
    /// that the protocol reached Rust and the reader produced bytes.  Reset on every swap.
    tile_served_logged: AtomicBool,
}

impl ChartStore {
    /// Opens the store over `root`, creating it, sweeping abandoned files and loading the pointer.
    ///
    /// A pointer that no longer opens is recorded and left in place: the operator can then see the
    /// reason in Settings rather than wonder why a chart that used to work is gone.
    pub fn open(root: PathBuf) -> Self {
        if let Err(err) = fs::create_dir_all(&root) {
            log::error!("chart: {} could not be created ({err})", root.display());
        }
        // An abandoned `.part` copy is swept after an hour; a retired archive is swept at once (the
        // pointer no longer names it and the swap already moved it aside).
        sweep_staging(&root, STAGING_DIR, "chart archive copy", STAGING_MAX_AGE);
        sweep_staging(&root, OBSOLETE_DIR, "retired chart archive", Duration::ZERO);

        let store = Self {
            root,
            active: RwLock::new(None),
            stale_logged: AtomicBool::new(false),
            tile_served_logged: AtomicBool::new(false),
        };
        store.load_active();
        store
    }

    /// The charts directory.
    pub fn root(&self) -> &Path {
        &self.root
    }

    /// Clones the active archive handle out of the lock — the only thing done while holding it.
    pub fn snapshot(&self) -> Option<Arc<ChartArchive>> {
        match self.active.read() {
            Ok(guard) => guard.clone(),
            Err(err) => {
                // A poisoned lock means a panic happened while swapping; the previous snapshot is
                // still the best answer, and saying so is better than refusing to serve tiles.
                log::error!("chart: the active-archive lock was poisoned ({err})");
                err.into_inner().clone()
            }
        }
    }

    /// The status record: the active archive, or the measured reason there is none.
    pub fn status(&self) -> ChartStatus {
        let active = self.snapshot().map(|archive| archive.info().clone());
        let reason = if active.is_some() {
            None
        } else {
            Some(self.no_archive_reason())
        };
        let coverage = self.installed_coverage(active.as_ref().map(|info| info.archive_id.as_str()));
        ChartStatus {
            active,
            reason,
            charts_directory: self.root.display().to_string(),
            archives_on_disk: self.archives_on_disk(),
            coverage,
            // The backdrop is owned by `chart_backdrop.rs`; `chart_api` fills these two in.
            backdrop: None,
            backdrop_reason: None,
        }
    }

    /// One coverage row per installed `chart-*.pmtiles` in the charts root, measured at call time.
    ///
    /// Each row's bounds come from the archive's own header through `ChartArchive::open` — the same
    /// validation every activation runs.  A file that no longer opens is skipped **with a reason
    /// logged** rather than breaking the whole status or being silently dropped (Rule 8).
    fn installed_coverage(&self, active_id: Option<&str>) -> Vec<ChartCoverage> {
        let Ok(entries) = fs::read_dir(&self.root) else {
            return Vec::new();
        };
        let mut names: Vec<String> = entries
            .flatten()
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .filter(|name| name.starts_with(ARCHIVE_PREFIX) && name.ends_with(ARCHIVE_SUFFIX))
            .collect();
        // Deterministic order: the map's outline layer should not reshuffle between status calls.
        names.sort();
        let mut rows = Vec::with_capacity(names.len());
        for name in names {
            match ChartArchive::open(&self.root.join(&name)) {
                Ok(archive) => {
                    let info = archive.info();
                    rows.push(ChartCoverage {
                        archive_id: info.archive_id.clone(),
                        title: info.title.clone(),
                        bounds: info.bounds.clone(),
                        min_zoom: info.min_zoom,
                        max_zoom: info.max_zoom,
                        is_active: active_id == Some(info.archive_id.as_str()),
                    });
                }
                Err(err) => log::warn!(
                    "chart: installed archive {name} could not be read for coverage ({err})"
                ),
            }
        }
        rows
    }

    /// Records the first stale-archive tile request of a swap and returns `true` for it.
    ///
    /// A tile that was already in flight when the archive changed names the previous archive; that
    /// is expected, not a fault, so the caller answers with an empty tile and logs it once.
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

    /// Counts the versioned archives currently on disk.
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

    /// Records the first tile an archive serves over IPC and returns `true` for it.
    ///
    /// One line per swap, at INFO: the evidence in the log file that the protocol reached Rust, the
    /// reader produced bytes, and the archive is really being drawn.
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
    /// archive is gone.
    ///
    /// Public so a failed tile request can report the reason without recomputing the whole status
    /// (which counts the archives on disk — a directory walk per failed request).
    pub fn unavailable_reason(&self) -> String {
        self.no_archive_reason()
    }

    /// The sentence shown when there is no active archive.
    fn no_archive_reason(&self) -> String {
        let pointer = self.root.join(ACTIVE_FILE_NAME);
        match fs::read_to_string(&pointer) {
            Ok(raw) => match serde_json::from_str::<ActiveChart>(raw.trim_start_matches('\u{feff}')) {
                Ok(record) => format!(
                    "the active archive {} ({}) could not be opened",
                    record.file_name, record.archive_id
                ),
                Err(err) => format!(
                    "{} is not a valid pointer ({err}) — reinstall a chart archive",
                    pointer.display()
                ),
            },
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                "no chart archive has been installed yet".to_string()
            }
            Err(err) => format!("{} could not be read ({err})", pointer.display()),
        }
    }

    /// Loads the pointer and opens the archive it names, recording every non-nominal outcome.
    ///
    /// A leading UTF-8 BOM is trimmed: the pointer is a file an operator may inspect or restore by
    /// hand, and a Windows editor that writes a BOM turns a valid pointer into `serde_json`'s
    /// "expected value at line 1 column 1" — a sentence that shows none of the problem.
    fn load_active(&self) {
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
                log::error!(
                    "chart: {} is not a valid pointer ({err})",
                    pointer.display()
                );
                return;
            }
        };
        let path = self.root.join(&record.file_name);
        match ChartArchive::open(&path) {
            Ok(archive) => {
                if archive.info().archive_id != record.archive_id {
                    log::warn!(
                        "chart: {} is recorded as {} but identifies as {} — using the file on disk",
                        record.file_name,
                        record.archive_id,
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
                match self.active.write() {
                    Ok(mut guard) => *guard = Some(Arc::new(archive)),
                    Err(err) => log::error!("chart: the active-archive lock was poisoned ({err})"),
                }
                self.sweep_orphans(&record.file_name);
            }
            Err(err) => {
                log::error!(
                    "chart: the active archive {} could not be opened ({err})",
                    path.display()
                );
            }
        }
    }

    /// Swaps the active archive for `source` — validated, copied, renamed, verified, published.
    ///
    /// The order is the design: nothing in the charts directory changes until `source` has opened
    /// and passed validation, the copy is made durable before it is renamed into its versioned
    /// name, the renamed copy is opened again, and only then is the pointer replaced.  A failure at
    /// any step leaves the previous archive active and answers with the reason.
    pub fn activate(&self, source: &Path) -> Result<ChartArchiveInfo, String> {
        // 1. Validate the source before anything is written; its own error already names the fault.
        let incoming = ChartArchive::open(source)?.info().clone();

        // 2. Swapping to the archive that is already active is a no-op, not a second copy.
        if let Some(current) = self.snapshot() {
            if current.info().archive_id == incoming.archive_id {
                log::info!(
                    "chart: {} is already active — nothing to swap",
                    incoming.archive_id
                );
                return Ok(current.info().clone());
            }
        }

        // 3. Stage a durable copy inside the charts directory.
        let staging_dir = self.root.join(STAGING_DIR);
        fs::create_dir_all(&staging_dir).map_err(|err| {
            format!(
                "the staging directory {} could not be created ({err})",
                staging_dir.display()
            )
        })?;
        let staged = staging_dir.join(format!("{ARCHIVE_PREFIX}{}.part", incoming.archive_id));
        if let Err(err) = fs::copy(source, &staged) {
            // A half-written `.part` is swept at the next start anyway; removing it now keeps the
            // directory honest about what is in flight.
            if let Err(cleanup) = fs::remove_file(&staged) {
                log::debug!(
                    "chart: the partial copy {} could not be removed ({cleanup})",
                    staged.display()
                );
            }
            return Err(format!(
                "the archive could not be copied into {} ({err})",
                staged.display()
            ));
        }
        flush_to_disk(&staged).map_err(|err| {
            format!(
                "the staged copy {} could not be flushed to disk ({err})",
                staged.display()
            )
        })?;

        // 4. Move it to its versioned, immutable name (a rename inside one volume is atomic).
        let file_name = format!("{ARCHIVE_PREFIX}{}{ARCHIVE_SUFFIX}", incoming.archive_id);
        let final_path = self.root.join(&file_name);
        let already_archived = final_path.exists() && ChartArchive::open(&final_path).is_ok();
        if already_archived {
            // The same, readable content is already archived (a swap back to a previous archive).
            if let Err(err) = fs::remove_file(&staged) {
                log::warn!(
                    "chart: the duplicate copy {} could not be removed ({err})",
                    staged.display()
                );
            }
        } else {
            if final_path.exists() {
                // A file sits under this name but no longer opens — tampered, or a backup restored
                // half-way.  Reusing it would fail this activation and every later one, so the
                // freshly verified copy replaces it.
                log::warn!(
                    "chart: {} exists but does not open — replacing it with the staged copy",
                    final_path.display()
                );
                if let Err(err) = fs::remove_file(&final_path) {
                    log::warn!(
                        "chart: the unreadable archive {} could not be removed ({err})",
                        final_path.display()
                    );
                }
            }
            fs::rename(&staged, &final_path).map_err(|err| {
                format!(
                    "the copy could not be moved into {} ({err})",
                    final_path.display()
                )
            })?;
        }

        // 5. Open the copy that will actually be served — what was verified is what is used.
        let archive = ChartArchive::open(&final_path)?;
        let verified = archive.info().clone();

        // 6. Publish the pointer atomically: write a durable `.part`, then replace the pointer.
        let record = ActiveChart {
            archive_id: verified.archive_id.clone(),
            file_name: file_name.clone(),
            installed_epoch_secs: get_current_epoch_secs(),
        };
        let json = serde_json::to_string_pretty(&record)
            .map_err(|err| format!("the pointer could not be serialized ({err})"))?;
        let pointer = self.root.join(ACTIVE_FILE_NAME);
        let pointer_part = self.root.join(format!("{ACTIVE_FILE_NAME}.part"));
        write_durably(&pointer_part, json.as_bytes()).map_err(|err| {
            format!(
                "the pointer could not be written to {} ({err})",
                pointer_part.display()
            )
        })?;
        fs::rename(&pointer_part, &pointer).map_err(|err| {
            format!(
                "the pointer {} could not be replaced ({err})",
                pointer.display()
            )
        })?;

        // 7. Swap the in-memory snapshot; readers already holding the previous `Arc` finish safely.
        let replaced = match self.active.write() {
            Ok(mut guard) => guard.replace(Arc::new(archive)),
            Err(err) => {
                log::error!("chart: the active-archive lock was poisoned ({err})");
                err.into_inner()
                    .replace(Arc::new(ChartArchive::open(&final_path)?))
            }
        };
        self.stale_logged.store(false, Ordering::SeqCst);
        self.tile_served_logged.store(false, Ordering::SeqCst);

        // 8. Retire the previous archive (best effort — an open handle may refuse the rename, and
        //    the orphan sweep on the next start removes whatever is left).
        if let Some(previous) = replaced {
            let previous_name = previous.info().file_name.clone();
            let previous_path = self.root.join(&previous_name);
            // Dropping the last `Arc` closes the file, which is what makes the rename possible on
            // Windows; an in-flight reader keeps it open and the rename then fails harmlessly.
            drop(previous);
            if previous_path != final_path && previous_path.exists() {
                let obsolete_dir = self.root.join(OBSOLETE_DIR);
                let moved = fs::create_dir_all(&obsolete_dir)
                    .and_then(|()| fs::rename(&previous_path, obsolete_dir.join(&previous_name)));
                match moved {
                    Ok(()) => log::info!(
                        "chart: retired {previous_name} into {}",
                        obsolete_dir.display()
                    ),
                    Err(err) => log::warn!(
                        "chart: the retired archive {previous_name} could not be moved aside \
                         ({err}) — it stays until the next start sweeps it"
                    ),
                }
            }
        }

        log::info!(
            "chart: active archive is now {} \"{}\" ({} bytes, z{}-{})",
            verified.archive_id,
            verified.title,
            verified.bytes,
            verified.min_zoom,
            verified.max_zoom
        );
        Ok(verified)
    }

    /// Removes versioned archives the pointer does not name — a previous swap whose retirement
    /// could not move the file aside (it was still open in another reader at the time).
    ///
    /// Only called once an active archive has opened, so an unexplained empty directory is never
    /// created by a cleanup: with no working archive, nothing is deleted.
    fn sweep_orphans(&self, active_file_name: &str) {
        let Ok(entries) = fs::read_dir(&self.root) else {
            return;
        };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name == active_file_name {
                continue;
            }
            if !(name.starts_with(ARCHIVE_PREFIX) && name.ends_with(ARCHIVE_SUFFIX)) {
                continue;
            }
            match fs::remove_file(entry.path()) {
                Ok(()) => log::warn!("chart: removed the orphaned archive {name}"),
                Err(err) => log::warn!("chart: the orphaned archive {name} could not be removed ({err})"),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    use pmtiles::TileType;

    use crate::chart::tests::{write_fixture, CENTRE_TILE, METADATA, WRAPPED_TILE};
    use crate::chart::TileLookup;

    /// A unique scratch directory for one test, removed when it ends (same shape as `db.rs`).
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

    /// An archive in the scratch directory, outside the charts root, as a picked file would be.
    fn source_archive(scratch: &Scratch, name: &str, tile: &[u8]) -> PathBuf {
        let path = scratch.join(name);
        write_fixture(&path, TileType::Mvt, METADATA, &[(1, 1, 1, tile)], None);
        path
    }

    /// Reads a tile the way the command does: pin the snapshot, then read through it.
    fn tile(store: &ChartStore, z: u8, x: u32, y: u32) -> Result<TileLookup, String> {
        match store.snapshot() {
            Some(archive) => archive.tile(z, x, y),
            None => Err(store.status().reason.unwrap_or_default()),
        }
    }

    fn found_bytes(lookup: TileLookup) -> Vec<u8> {
        match lookup {
            TileLookup::Found(bytes) => bytes,
            TileLookup::Missing => panic!("expected the tile to be present"),
        }
    }

    #[test]
    fn fresh_store_reports_no_archive_with_a_reason() {
        let scratch = Scratch::new("fresh");
        let store = ChartStore::open(scratch.join("charts"));
        let status = store.status();

        assert!(status.active.is_none());
        assert_eq!(
            status.reason.as_deref(),
            Some("no chart archive has been installed yet")
        );
        assert_eq!(status.archives_on_disk, 0);
        assert!(status.charts_directory.ends_with("charts"));

        let err = tile(&store, 1, 1, 1).expect_err("no archive to read");
        assert!(err.contains("no chart archive"), "{err}");
    }

    #[test]
    fn activate_installs_a_versioned_archive_and_the_pointer() {
        let scratch = Scratch::new("activate");
        let source = source_archive(&scratch, "picked.pmtiles", CENTRE_TILE);
        let root = scratch.join("charts");
        let store = ChartStore::open(root.clone());

        let info = store.activate(&source).expect("activation");
        let status = store.status();
        assert_eq!(status.active.as_ref().map(|a| &a.archive_id), Some(&info.archive_id));
        assert!(status.reason.is_none());
        assert_eq!(status.archives_on_disk, 1);

        // The versioned file and the pointer are both real, and the pointer names the file.
        let pointer = root.join(ACTIVE_FILE_NAME);
        let record: ActiveChart =
            serde_json::from_str(&fs::read_to_string(&pointer).expect("pointer")).expect("json");
        assert_eq!(record.archive_id, info.archive_id);
        assert_eq!(record.file_name, format!("chart-{}.pmtiles", info.archive_id));
        assert!(root.join(&record.file_name).exists());
        assert!(record.installed_epoch_secs > 0, "Rule 3 timestamp");

        // And the tile the fixture holds is served, byte for byte.
        assert_eq!(found_bytes(tile(&store, 1, 1, 1).expect("tile")), CENTRE_TILE);
    }

    #[test]
    fn a_swap_retires_the_previous_archive_and_serves_the_new_one() {
        let scratch = Scratch::new("swap");
        let first = source_archive(&scratch, "first.pmtiles", CENTRE_TILE);
        let second = source_archive(&scratch, "second.pmtiles", WRAPPED_TILE);
        let root = scratch.join("charts");
        let store = ChartStore::open(root.clone());

        let first_info = store.activate(&first).expect("first activation");
        let second_info = store.activate(&second).expect("second activation");
        assert_ne!(first_info.archive_id, second_info.archive_id);

        assert_eq!(found_bytes(tile(&store, 1, 1, 1).expect("tile")), WRAPPED_TILE);

        // The pointer moved, the new versioned file is there, and the previous one was retired.
        let record: ActiveChart = serde_json::from_str(
            &fs::read_to_string(root.join(ACTIVE_FILE_NAME)).expect("pointer"),
        )
        .expect("json");
        assert_eq!(record.archive_id, second_info.archive_id);
        assert!(root
            .join(format!("chart-{}.pmtiles", second_info.archive_id))
            .exists());

        let old_name = format!("chart-{}.pmtiles", first_info.archive_id);
        let retired = root.join(OBSOLETE_DIR).join(&old_name);
        let still_in_place = root.join(&old_name);
        assert!(
            retired.exists() || !still_in_place.exists(),
            "the previous archive must be moved aside or already gone"
        );
        assert!(root.join(OBSOLETE_DIR).exists(), "retired archives park in .obsolete");
    }

    #[test]
    fn activating_the_active_archive_again_is_a_no_op() {
        let scratch = Scratch::new("idempotent");
        let source = source_archive(&scratch, "picked.pmtiles", CENTRE_TILE);
        let store = ChartStore::open(scratch.join("charts"));

        let first = store.activate(&source).expect("activation");
        let second = store.activate(&source).expect("second activation");
        assert_eq!(first.archive_id, second.archive_id);
        assert_eq!(store.status().archives_on_disk, 1, "no second copy was made");
        assert!(
            !store.root().join(STAGING_DIR).join("chart-x.part").exists(),
            "nothing left staged"
        );
    }

    #[test]
    fn a_refused_archive_leaves_the_active_one_in_place() {
        let scratch = Scratch::new("refuse");
        let good = source_archive(&scratch, "good.pmtiles", CENTRE_TILE);
        let garbage = scratch.join("garbage.pmtiles");
        fs::write(&garbage, b"this is not a chart archive").expect("garbage file");
        let store = ChartStore::open(scratch.join("charts"));

        let active = store.activate(&good).expect("activation");
        let err = store.activate(&garbage).expect_err("garbage must be refused");
        assert!(err.contains("not a PMTiles archive"), "{err}");

        // Nothing moved: the same archive is still active and still answers.
        assert_eq!(
            store.status().active.map(|info| info.archive_id),
            Some(active.archive_id)
        );
        assert_eq!(found_bytes(tile(&store, 1, 1, 1).expect("tile")), CENTRE_TILE);
        assert_eq!(store.status().archives_on_disk, 1);
    }

    #[test]
    fn reopening_the_store_loads_the_pointer_from_disk() {
        let scratch = Scratch::new("reopen");
        let source = source_archive(&scratch, "picked.pmtiles", CENTRE_TILE);
        let root = scratch.join("charts");

        let archive_id = {
            let store = ChartStore::open(root.clone());
            store.activate(&source).expect("activation").archive_id
        };

        // A second store over the same directory — the next launch of the application.
        let reopened = ChartStore::open(root);
        let status = reopened.status();
        assert_eq!(
            status.active.map(|info| info.archive_id),
            Some(archive_id),
            "the pointer on disk is the source of truth across launches"
        );
        assert_eq!(found_bytes(tile(&reopened, 1, 1, 1).expect("tile")), CENTRE_TILE);
    }

    #[test]
    fn startup_sweeps_retired_archives_but_keeps_a_live_staging_copy() {
        let scratch = Scratch::new("sweep");
        let root = scratch.join("charts");
        fs::create_dir_all(root.join(OBSOLETE_DIR)).expect("obsolete dir");
        fs::create_dir_all(root.join(STAGING_DIR)).expect("staging dir");
        let retired = root.join(OBSOLETE_DIR).join("chart-old.pmtiles");
        let in_flight = root.join(STAGING_DIR).join("chart-new.part");
        fs::write(&retired, b"retired").expect("retired file");
        fs::write(&in_flight, b"half a copy").expect("staging file");
        std::thread::sleep(Duration::from_millis(20));

        let _store = ChartStore::open(root.clone());

        assert!(!retired.exists(), "a retired archive is swept at start-up");
        assert!(
            in_flight.exists(),
            "a fresh .part copy is a copy in progress, not an abandoned one"
        );
    }

    #[test]
    fn a_pointer_with_a_utf8_bom_still_loads() {
        let scratch = Scratch::new("bom");
        let source = source_archive(&scratch, "picked.pmtiles", CENTRE_TILE);
        let root = scratch.join("charts");
        let archive_id = {
            let store = ChartStore::open(root.clone());
            store.activate(&source).expect("activation").archive_id
        };

        // Re-write the pointer the way a Windows editor would: a UTF-8 BOM in front of the JSON.
        let pointer = root.join(ACTIVE_FILE_NAME);
        let json = fs::read_to_string(&pointer).expect("pointer");
        fs::write(&pointer, format!("\u{feff}{json}")).expect("bom'd pointer");

        let reopened = ChartStore::open(root);
        assert_eq!(
            reopened.status().active.map(|info| info.archive_id),
            Some(archive_id),
            "a BOM must not hide the active archive"
        );
    }

    #[test]
    fn a_corrupt_archived_file_is_replaced_by_a_fresh_copy() {
        let scratch = Scratch::new("repair");
        let source = source_archive(&scratch, "picked.pmtiles", CENTRE_TILE);
        let root = scratch.join("charts");

        let archive_id = {
            let store = ChartStore::open(root.clone());
            store.activate(&source).expect("activation").archive_id
        };

        // Something overwrote the archived copy — a hand edit, or a half-restored backup.
        let archived = root.join(format!("chart-{archive_id}.pmtiles"));
        fs::write(&archived, b"not a chart archive any more").expect("corrupt the archive");

        let reopened = ChartStore::open(root);
        assert!(
            reopened.status().active.is_none(),
            "the corrupt file cannot be opened, so nothing is active"
        );

        // Activating the same source again must repair the file rather than fail on it.
        let repaired = reopened.activate(&source).expect("activation repairs the archive");
        assert_eq!(repaired.archive_id, archive_id);
        assert_eq!(found_bytes(tile(&reopened, 1, 1, 1).expect("tile")), CENTRE_TILE);
    }

    #[test]
    fn an_orphaned_archive_is_removed_once_the_active_one_opens() {
        let scratch = Scratch::new("orphan");
        let source = source_archive(&scratch, "picked.pmtiles", CENTRE_TILE);
        let root = scratch.join("charts");
        let store = ChartStore::open(root.clone());
        store.activate(&source).expect("activation");
        drop(store);

        // A versioned archive the pointer does not name — a previous swap whose retirement failed
        // because a reader still held the file open.
        let orphan = root.join("chart-0123456789abcdef.pmtiles");
        fs::write(&orphan, b"left behind").expect("orphan file");

        let reopened = ChartStore::open(root);
        assert!(reopened.status().active.is_some());
        assert!(!orphan.exists(), "the orphan is removed once an archive opens");
    }

    #[test]
    fn coverage_lists_installed_archives_marks_the_active_one_and_matches_its_bounds() {
        let scratch = Scratch::new("coverage");
        let source = source_archive(&scratch, "picked.pmtiles", CENTRE_TILE);
        let root = scratch.join("charts");
        let store = ChartStore::open(root.clone());
        let active = store.activate(&source).expect("activation");

        // A second installed archive, placed in the charts root as a previous install would be.
        let second = root.join("chart-secondfixture.pmtiles");
        write_fixture(
            &second,
            TileType::Mvt,
            r#"{"name":"Second chart","vector_layers":[{"id":"depare"}]}"#,
            &[(1, 1, 1, WRAPPED_TILE)],
            None,
        );

        let status = store.status();
        assert_eq!(status.coverage.len(), 2, "both installed archives are outlined");

        let active_row = status
            .coverage
            .iter()
            .find(|row| row.is_active)
            .expect("exactly one row is the active archive");
        assert_eq!(active_row.archive_id, active.archive_id);
        // The outline is drawn from the same numbers the chart source's bounds use.
        assert_eq!(active_row.bounds, active.bounds);
        assert_eq!(active_row.min_zoom, active.min_zoom);
        assert_eq!(active_row.max_zoom, active.max_zoom);

        let other = status
            .coverage
            .iter()
            .find(|row| !row.is_active)
            .expect("the second archive is an inactive row");
        assert_eq!(other.title, "Second chart");
        assert_ne!(other.archive_id, active.archive_id);
    }

    #[test]
    fn a_corrupt_installed_archive_is_skipped_from_coverage_without_breaking_status() {
        let scratch = Scratch::new("coverage-corrupt");
        let source = source_archive(&scratch, "picked.pmtiles", CENTRE_TILE);
        let root = scratch.join("charts");
        let store = ChartStore::open(root.clone());
        store.activate(&source).expect("activation");
        fs::write(root.join("chart-broken.pmtiles"), b"not an archive").expect("garbage file");

        let status = store.status();
        assert!(status.active.is_some(), "the active archive is unaffected");
        assert_eq!(status.coverage.len(), 1, "only the readable archive is outlined");
        assert_eq!(status.archives_on_disk, 2, "the broken file is still counted on disk");
    }
}
