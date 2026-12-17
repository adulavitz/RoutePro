// src-tauri/src/chart_backdrop.rs
// The application's built-in low-zoom land backdrop: a read-only Natural Earth archive shipped as
// a resource beside the binary, opened once at startup, served through the same
// `routepro-tile://{archive_id}/{z}/{x}/{y}` protocol as a chart archive.
//
// Why it is its own module and not part of `chart_store`:
//
//   * **It is not a chart archive the operator installed.**  It is never listed in
//     `ChartStatus::active`, never in the coverage rows, and never touched by the swap, retire or
//     orphan-sweep paths — it lives beside the executable (a Tauri resource), not in the charts
//     directory, so swapping chart archives cannot break the backdrop by construction.
//
//   * **Its absence is not fatal.**  A missing resource or an archive that no longer opens leaves
//     the chart view working over the chart archive and records the measured reason for the
//     support surface — never a silent blank sea beyond chart coverage (Rule 8).
//
//   * **It gets the same validation as any archive.**  `ChartArchive::open` is reused verbatim, so
//     the backdrop is subject to the same v3/MVT/compression/bounds/layer/centre-probe contract.
//
// The `archive_id` is the content-derived identity from `chart.rs` — it cannot collide with a
// chart archive by accident and it stays stable across a chart swap, so the backdrop tiles in
// MapLibre's cache survive the swap while the chart tiles (keyed by the other id) are replaced.

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use crate::chart::{ChartArchive, ChartArchiveInfo};

/// Resource-relative path of the shipped backdrop archive (`bundle.resources` in `tauri.conf.json`).
pub const BACKDROP_RESOURCE: &str = "resources/backdrop/land-110m.pmtiles";

/// The loaded backdrop, or the measured reason it is unavailable.
pub struct ChartBackdrop {
    archive: Option<Arc<ChartArchive>>,
    reason: Option<String>,
    /// One line the first time the backdrop answers a tile over IPC — evidence in the log file.
    tile_served_logged: AtomicBool,
}

impl ChartBackdrop {
    /// Resolves the shipped archive under `resource_dir` (Tauri's resource directory) and opens it.
    ///
    /// The reason strings never carry an absolute install path: the view displays them, and the
    /// only path this module needs is the resource-relative constant above.
    pub fn load(resource_dir: &Path) -> Self {
        let path = resource_dir.join(BACKDROP_RESOURCE);
        if !path.exists() {
            let reason = format!(
                "the offline land backdrop resource ({BACKDROP_RESOURCE}) was not found beside the application"
            );
            log::warn!("chart backdrop: {reason} — beyond chart coverage the view shows an empty sea");
            return Self::unavailable(reason);
        }
        match ChartArchive::open(&path) {
            Ok(archive) => {
                let info = archive.info();
                log::info!(
                    "chart backdrop: ready — {} \"{}\" ({} bytes, z{}-{})",
                    info.archive_id,
                    info.title,
                    info.bytes,
                    info.min_zoom,
                    info.max_zoom
                );
                Self {
                    archive: Some(Arc::new(archive)),
                    reason: None,
                    tile_served_logged: AtomicBool::new(false),
                }
            }
            Err(err) => {
                log::error!("chart backdrop: {BACKDROP_RESOURCE} could not be opened ({err})");
                Self::unavailable(err)
            }
        }
    }

    fn unavailable(reason: String) -> Self {
        Self {
            archive: None,
            reason: Some(reason),
            tile_served_logged: AtomicBool::new(false),
        }
    }

    /// The backdrop archive's validated record, when it loaded.
    pub fn info(&self) -> Option<ChartArchiveInfo> {
        self.archive.as_ref().map(|archive| archive.info().clone())
    }

    /// Why the backdrop is unavailable — a sentence for the view, never a silent `None`.
    pub fn reason_text(&self) -> Option<String> {
        self.reason.clone()
    }

    /// Clones the archive handle out of the state; `None` when the backdrop did not load.
    pub fn snapshot(&self) -> Option<Arc<ChartArchive>> {
        self.archive.clone()
    }

    /// Records the first backdrop tile served over IPC (once per process); returns `true` for it.
    pub fn note_tile_served(&self, z: u8, x: u32, y: u32, bytes: usize) -> bool {
        let first = !self.tile_served_logged.swap(true, Ordering::SeqCst);
        if first {
            log::info!(
                "chart backdrop: served its first tile over IPC — z{z}/{x}/{y}, {bytes} byte(s)"
            );
        }
        first
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    use pmtiles::TileType;

    use crate::chart::tests::{write_fixture, CENTRE_TILE};

    const BACKDROP_METADATA: &str =
        r#"{"name":"Backdrop fixture","vector_layers":[{"id":"land"}]}"#;

    struct Scratch(PathBuf);

    impl Scratch {
        fn new(label: &str) -> Self {
            let unique = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|elapsed| elapsed.as_nanos())
                .unwrap_or(0);
            let path = std::env::temp_dir().join(format!("tmt-backdrop-{label}-{unique}"));
            fs::create_dir_all(&path).expect("scratch directory");
            Self(path)
        }

        fn root(&self) -> &Path {
            &self.0
        }

        /// Writes a fixture where `ChartBackdrop::load` looks for the shipped resource.
        fn plant_fixture(&self) {
            let path = self.0.join(BACKDROP_RESOURCE);
            fs::create_dir_all(path.parent().expect("resource parent")).expect("resource dir");
            write_fixture(
                &path,
                TileType::Mvt,
                BACKDROP_METADATA,
                &[(1, 1, 1, CENTRE_TILE)],
                None,
            );
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn a_planted_resource_loads_and_answers_its_centre_tile() {
        let scratch = Scratch::new("ready");
        scratch.plant_fixture();
        let backdrop = ChartBackdrop::load(scratch.root());
        assert!(backdrop.reason_text().is_none(), "a valid resource has no reason");
        let info = backdrop.info().expect("the backdrop loaded");
        assert_eq!(info.title, "Backdrop fixture");
        assert!(info.vector_layers.iter().any(|layer| layer == "land"));
        let archive = backdrop.snapshot().expect("snapshot");
        assert_eq!(
            archive.tile(1, 1, 1).expect("centre tile"),
            crate::chart::TileLookup::Found(CENTRE_TILE.to_vec())
        );
    }

    #[test]
    fn a_missing_resource_states_its_reason_and_loads_nothing() {
        let scratch = Scratch::new("missing");
        let backdrop = ChartBackdrop::load(scratch.root());
        assert!(backdrop.info().is_none());
        let reason = backdrop.reason_text().expect("a reason is stated");
        assert!(reason.contains("land-110m.pmtiles"), "{reason}");
        assert!(backdrop.snapshot().is_none());
    }

    #[test]
    fn a_corrupt_resource_states_the_open_failure() {
        let scratch = Scratch::new("corrupt");
        let path = scratch.root().join(BACKDROP_RESOURCE);
        fs::create_dir_all(path.parent().expect("resource parent")).expect("resource dir");
        fs::write(&path, b"not a pmtiles archive").expect("garbage written");
        let backdrop = ChartBackdrop::load(scratch.root());
        assert!(backdrop.info().is_none());
        let reason = backdrop.reason_text().expect("a reason is stated");
        assert!(reason.contains("PMTiles"), "{reason}");
    }

    #[test]
    fn the_first_served_tile_is_recorded_once() {
        let scratch = Scratch::new("served");
        scratch.plant_fixture();
        let backdrop = ChartBackdrop::load(scratch.root());
        assert!(backdrop.note_tile_served(1, 1, 1, CENTRE_TILE.len()));
        assert!(!backdrop.note_tile_served(1, 1, 1, CENTRE_TILE.len()));
    }
}
