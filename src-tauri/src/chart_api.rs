// src-tauri/src/chart_api.rs
// The IPC surface of the chart archive: three commands and one event.
//
// Thin on purpose — every rule that matters lives in `chart.rs` (format validation) and
// `chart_store.rs` (the swap).  What this module adds is the transport contract:
//
//   * **`read_chart_tile` answers with `tauri::ipc::Response`** — raw bytes as an ArrayBuffer in the
//     webview, no base64, no JSON array of numbers.  A `Missing` tile is a zero-length response, so
//     MapLibre renders an empty ocean silently (its protocol handler substitutes an empty
//     ArrayBuffer); a real failure is an `Err`, which the JS handler rethrows so the view can show
//     the amber banner and the log keeps the reason.
//
//   * **The archive is named by `archive_id`, never by a path.**  The front end gets that id from
//     `get_chart_status`, and a tile request naming an id that is neither the active archive, the
//     app-owned backdrop, nor an installed archive (a retired id in flight during a swap) is
//     answered with an empty payload and logged once, not treated as a fault.
//
//   * **`activate_chart_archive` takes an absolute path** — the one place a path crosses the
//     bridge, and it is the path the file picker (`file_ops::pick_file`) handed the caller.
//     `file_ops::absolute_path` is the same validator every other path command uses.
//
//   * **File work happens off the responding thread.**  Both commands are `async` and the heavy
//     work is `spawn_blocking`, so a 60 MB copy cannot stall a pan and a tile read never runs on
//     the UI thread (Rule 6's window/IPC rule).

//   * **A tile request names the active archive, the app-owned backdrop, or an INSTALLED archive.**
//     All are addressed as `routepro-tile://{archive_id}/{z}/{x}/{y}` — the active archive's
//     content-derived id, the backdrop's, or the 2-tier MLT underlay's coarser cell (an inventory
//     row) — so `src/chartProtocol.ts` knows nothing about any of them.  The backdrop is checked
//     after the active archive and BEFORE the no-archive refusal, because MapLibre requests
//     backdrop tiles even when no chart archive is installed; an installed archive answers only
//     for an id an inventory row names (the webview can never request an id the backend did not
//     publish).

use std::path::Path;
use std::sync::Arc;

use tauri::ipc::Response;
use tauri::{AppHandle, Emitter, State};

use crate::chart::{ChartArchiveInfo, TileLookup};
use crate::chart_backdrop::ChartBackdrop;
use crate::chart_store::{ChartStatus, ChartStore, InstalledLookup};
use crate::db::Db;
use crate::{chart_store, file_ops};

/// Broadcast after a successful activation so every window folds the authoritative status.
pub const CHART_EVENT: &str = "chart:changed";

/// Answers the current archive status: the active archive, or the measured reason there is none.
///
/// Never `Err` — "no archive installed yet" is an answer, and it carries the sentence the view
/// shows.  `Err` is reserved for a failure of the command itself.
#[tauri::command]
pub async fn get_chart_status(
    state: State<'_, Arc<ChartStore>>,
    backdrop: State<'_, Arc<ChartBackdrop>>,
) -> Result<ChartStatus, String> {
    let store = Arc::clone(&state);
    let status = tauri::async_runtime::spawn_blocking(move || store.status())
        .await
        .map_err(|err| format!("the chart status could not be read ({err})"))?;
    Ok(with_backdrop(status, backdrop.inner()))
}

/// Validates and installs an archive as the active one, then broadcasts `chart:changed`.
///
/// The path is what `pickFile({ extensions: ["pmtiles"] })` returned; it is validated with the same
/// helper every other path command uses, so a relative path is refused here rather than resolving
/// against the process working directory.
#[tauri::command]
pub async fn activate_chart_archive(
    app: AppHandle,
    state: State<'_, Arc<ChartStore>>,
    backdrop: State<'_, Arc<ChartBackdrop>>,
    path: String,
) -> Result<ChartArchiveInfo, String> {
    let source = file_ops::absolute_path(&path)?;
    let store = Arc::clone(&state);
    let info = tauri::async_runtime::spawn_blocking(move || store.activate_external(&source))
        .await
        .map_err(|err| format!("the archive activation task failed ({err})"))??;

    // The status is the payload: a window showing the previous archive learns both the new one and
    // the fact that the swap completed, in one event — coverage rows and backdrop included.
    let status = {
        let store = Arc::clone(&state);
        let status = tauri::async_runtime::spawn_blocking(move || store.status())
            .await
            .map_err(|err| format!("the chart status could not be read ({err})"))?;
        with_backdrop(status, backdrop.inner())
    };
    if let Err(err) = app.emit(CHART_EVENT, &status) {
        // A failed broadcast is not a failed swap — the archive IS active — but it is recorded.
        log::warn!("chart: the chart:changed broadcast failed ({err})");
    }
    Ok(info)
}

/// How one tile request was answered — the command needs to know which log line to write.
pub(crate) enum RoutedTile {
    /// Bytes from the active chart archive.
    Chart(Vec<u8>),
    /// Bytes from the app-owned low-zoom backdrop.
    Backdrop(Vec<u8>),
    /// Bytes from an installed (non-active) archive — the 2-tier MLT underlay's own source.
    Underlay { archive_id: String, bytes: Vec<u8> },
    /// No tile: a coordinate the archive does not hold, a stale swap id, or a zoom outside the
    /// backdrop's range.  An empty body, not an error (MapLibre renders nothing).
    Empty,
}

/// Resolves a tile request without touching Tauri state, so routing is unit-testable.
///
/// Order matters:
///   1. the active chart archive, when the id matches;
///   2. the app-owned backdrop, when the id matches — checked BEFORE the no-archive refusal,
///      because MapLibre requests backdrop tiles even with no chart archive installed;
///   3. an INSTALLED archive by id — the 2-tier MLT underlay's own source (`mlt-backdrop`), which
///      addresses the coarser cell's tiles through the same `routepro-tile://{archive_id}/…` URL.
///      Only an inventory row with a file on disk answers here; an id that is not installed falls
///      through;
///   4. an unmatched id: a retired/unknown archive answers empty (logged once); with no active
///      archive at all the request is a real failure (`Err`), exactly as before the backdrop.
///
/// A read failure of an installed archive propagates as `Err` (Rule 8): an underlay that cannot be
/// served is reported rather than silently left blank.
pub(crate) fn routed_tile(
    store: &ChartStore,
    backdrop: &ChartBackdrop,
    archive_id: &str,
    z: u8,
    x: u32,
    y: u32,
) -> Result<RoutedTile, String> {
    if let Some(active) = store.snapshot() {
        if archive_id == active.info().archive_id.as_str() {
            return match active.tile(z, x, y)? {
                TileLookup::Found(bytes) => Ok(RoutedTile::Chart(bytes)),
                TileLookup::Missing => Ok(RoutedTile::Empty),
            };
        }
    }
    if let Some(archive) = backdrop.snapshot() {
        let info = archive.info();
        if archive_id == info.archive_id.as_str() {
            if z < info.min_zoom || z > info.max_zoom {
                // A zoom gesture crossing the backdrop's range answers "no data at this zoom",
                // never an error banner.  The style's source min/max zoom keeps MapLibre inside
                // the range; this is the guard for a stray request.
                log::debug!(
                    "chart backdrop: z{z} is outside the backdrop range {}-{} — answering empty",
                    info.min_zoom,
                    info.max_zoom
                );
                return Ok(RoutedTile::Empty);
            }
            return match archive.tile(z, x, y)? {
                TileLookup::Found(bytes) => Ok(RoutedTile::Backdrop(bytes)),
                TileLookup::Missing => Ok(RoutedTile::Empty),
            };
        }
    }
    match store.installed_tile(archive_id, z, x, y)? {
        InstalledLookup::Found(bytes) => {
            return Ok(RoutedTile::Underlay {
                archive_id: archive_id.to_string(),
                bytes,
            });
        }
        InstalledLookup::Empty => return Ok(RoutedTile::Empty),
        InstalledLookup::NotInstalled => {}
    }
    match store.snapshot() {
        Some(active) => {
            store.note_stale_request(archive_id, &active.info().archive_id);
            Ok(RoutedTile::Empty)
        }
        None => Err(store.unavailable_reason()),
    }
}

/// Folds the backdrop's own state into a status record (the store does not own the backdrop).
fn with_backdrop(mut status: ChartStatus, backdrop: &ChartBackdrop) -> ChartStatus {
    status.backdrop = backdrop.info();
    status.backdrop_reason = backdrop.reason_text();
    status
}

/// The complete status a window is sent: the store's own status plus the backdrop state.
/// Shared with `chart_catalog_api.rs` so both commands broadcast the same record shape.
pub(crate) fn composed_status(store: &ChartStore, backdrop: &ChartBackdrop) -> ChartStatus {
    with_backdrop(store.status(), backdrop)
}

/// Reads one tile as raw bytes, from the active chart archive or the app-owned backdrop.
///
/// * a tile the named archive holds → the uncompressed MVT bytes;
/// * a coordinate it does not hold, a stale swap id, or a zoom outside the backdrop's range → an
///   empty body (MapLibre renders nothing);
/// * neither id matches and no archive is installed, or a read failure → `Err(reason)`, which the
///   JS handler rethrows so the view can show the reason.
#[tauri::command]
pub async fn read_chart_tile(
    state: State<'_, Arc<ChartStore>>,
    backdrop: State<'_, Arc<ChartBackdrop>>,
    archive_id: String,
    z: u8,
    x: u32,
    y: u32,
) -> Result<Response, String> {
    let store = Arc::clone(&state);
    let backdrop_handle = Arc::clone(&backdrop);
    let task_store = Arc::clone(&store);
    let task_backdrop = Arc::clone(&backdrop_handle);
    let routed = tauri::async_runtime::spawn_blocking(move || {
        routed_tile(&task_store, &task_backdrop, &archive_id, z, x, y)
    })
    .await
    .map_err(|err| format!("the tile read task failed ({err})"))??;

    match routed {
        RoutedTile::Chart(bytes) => {
            if let Some(active) = store.snapshot() {
                store.note_tile_served(&active.info().archive_id, z, x, y, bytes.len());
            }
            Ok(Response::new(bytes))
        }
        RoutedTile::Backdrop(bytes) => {
            backdrop_handle.note_tile_served(z, x, y, bytes.len());
            Ok(Response::new(bytes))
        }
        RoutedTile::Underlay { archive_id, bytes } => {
            store.note_underlay_tile_served(&archive_id, z, x, y, bytes.len());
            Ok(Response::new(bytes))
        }
        RoutedTile::Empty => Ok(Response::new(Vec::new())),
    }
}

/// Answers a glyph range for the embedded font stack (see `chart_glyphs.rs`).
///
/// Not `async`: it reads an embedded byte slice and touches neither disk nor the event loop, so
/// there is nothing to move off the responding thread.  A range this build does not hold is an
/// **empty** body (MapLibre renders blank glyphs); a malformed range or an unknown font stack is an
/// `Err`, because those mean the style is wrong.
#[tauri::command]
pub fn read_chart_glyphs(fontstack: String, range: String) -> Result<Response, String> {
    crate::chart_glyphs::glyphs(&fontstack, &range).map(Response::new)
}

/// The charts directory root inside the local data directory — one helper so `lib.rs` and a test
/// cannot disagree about where archives live.
pub fn charts_root(local_data_dir: &Path) -> std::path::PathBuf {
    local_data_dir.join("charts")
}

/// Opens the store for an application start, over the shared database.
pub fn open_store(local_data_dir: &Path, db: Arc<Db>) -> ChartStore {
    let root = charts_root(local_data_dir);
    log::debug!("chart: charts directory {}", root.display());
    chart_store::ChartStore::open(root, db)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    use pmtiles::TileType;

    use crate::chart::tests::{write_fixture, CENTRE_TILE};
    use crate::chart_backdrop::BACKDROP_RESOURCE;

    const BACKDROP_METADATA: &str =
        r#"{"name":"Backdrop fixture","vector_layers":[{"id":"land"}]}"#;
    const CHART_A_TILE: &[u8] = b"MVT-CHART-A-TILE";
    const CHART_B_TILE: &[u8] = b"MVT-CHART-B-TILE";

    struct Scratch(PathBuf);

    impl Scratch {
        fn new(label: &str) -> Self {
            let unique = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|elapsed| elapsed.as_nanos())
                .unwrap_or(0);
            let path = std::env::temp_dir().join(format!("tmt-api-{label}-{unique}"));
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

    /// A backdrop fixture planted at the shipped resource path plus a fresh store beside it.
    fn backdrop_and_store(scratch: &Scratch) -> (ChartBackdrop, String, ChartStore) {
        let resource = scratch.join(BACKDROP_RESOURCE);
        fs::create_dir_all(resource.parent().expect("resource parent")).expect("resource dir");
        write_fixture(
            &resource,
            TileType::Mvt,
            BACKDROP_METADATA,
            &[(1, 1, 1, CENTRE_TILE)],
            None,
        );
        let backdrop = ChartBackdrop::load(&scratch.0);
        let id = backdrop.info().expect("backdrop loaded").archive_id;
        let db = Arc::new(Db::open(&scratch.0).expect("db"));
        let store = ChartStore::open(scratch.join("charts"), db);
        (backdrop, id, store)
    }

    /// A chart archive fixture outside the charts root, as a picked file would be.
    fn chart_fixture(scratch: &Scratch, name: &str, title: &str, tile: &[u8]) -> PathBuf {
        let path = scratch.join(name);
        let metadata = format!(r#"{{"name":"{title}","vector_layers":[{{"id":"depare"}}]}}"#);
        write_fixture(&path, TileType::Mvt, &metadata, &[(1, 1, 1, tile)], None);
        path
    }

    #[test]
    fn the_backdrop_is_served_with_no_chart_archive_installed() {
        let scratch = Scratch::new("backdrop-only");
        let (backdrop, id, store) = backdrop_and_store(&scratch);
        match routed_tile(&store, &backdrop, &id, 1, 1, 1).expect("routed") {
            RoutedTile::Backdrop(bytes) => assert_eq!(bytes, CENTRE_TILE),
            _ => panic!("the backdrop must answer even with no chart archive installed"),
        }
    }

    #[test]
    fn a_backdrop_tile_outside_its_zoom_range_answers_empty_not_an_error() {
        let scratch = Scratch::new("backdrop-range");
        let (backdrop, id, store) = backdrop_and_store(&scratch);
        for z in [5u8, 9u8] {
            let routed = routed_tile(&store, &backdrop, &id, z, 1, 1).expect("routed");
            assert!(matches!(routed, RoutedTile::Empty), "z{z} must answer empty");
        }
    }

    #[test]
    fn the_active_chart_archive_answers_by_its_own_id() {
        let scratch = Scratch::new("chart-active");
        let (backdrop, _backdrop_id, store) = backdrop_and_store(&scratch);
        let source = chart_fixture(&scratch, "chart-a.pmtiles", "Chart A", CHART_A_TILE);
        let info = store.activate_external(&source).expect("activated");
        match routed_tile(&store, &backdrop, &info.archive_id, 1, 1, 1).expect("routed") {
            RoutedTile::Chart(bytes) => assert_eq!(bytes, CHART_A_TILE),
            _ => panic!("the active chart archive must answer by its own id"),
        }
    }

    #[test]
    fn an_unknown_id_with_no_archive_states_the_no_archive_reason() {
        let scratch = Scratch::new("no-archive");
        let (backdrop, _backdrop_id, store) = backdrop_and_store(&scratch);
        let err = match routed_tile(&store, &backdrop, "0000000000000000", 1, 1, 1) {
            Ok(_) => panic!("an unmatched id with no archive must be an error"),
            Err(err) => err,
        };
        assert!(err.contains("no chart archive has been installed yet"), "{err}");
    }

    #[test]
    fn a_stale_chart_id_answers_empty_after_a_swap_and_the_backdrop_survives() {
        let scratch = Scratch::new("swap");
        let (backdrop, backdrop_id, store) = backdrop_and_store(&scratch);
        let source_a = chart_fixture(&scratch, "chart-a.pmtiles", "Chart A", CHART_A_TILE);
        let source_b = chart_fixture(&scratch, "chart-b.pmtiles", "Chart B", CHART_B_TILE);
        let a = store.activate_external(&source_a).expect("activated A");
        let b = store.activate_external(&source_b).expect("activated B");
        assert_ne!(a.archive_id, b.archive_id);

        // The previous archive stays INSTALLED (multi-install retention), so its own id now answers
        // as the 2-tier MLT underlay's source rather than an empty stale tile — the URL is
        // archive-addressed and the content hash keeps the two apart.
        match routed_tile(&store, &backdrop, &a.archive_id, 1, 1, 1).expect("routed") {
            RoutedTile::Underlay { archive_id, bytes } => {
                assert_eq!(archive_id, a.archive_id);
                assert_eq!(bytes, CHART_A_TILE);
            }
            _ => panic!("an installed (now inactive) archive answers by its own id"),
        }

        // The backdrop is addressed by its own id and is untouched by the chart swap.
        match routed_tile(&store, &backdrop, &backdrop_id, 1, 1, 1).expect("routed") {
            RoutedTile::Backdrop(bytes) => assert_eq!(bytes, CENTRE_TILE),
            _ => panic!("the backdrop must survive a chart swap"),
        }
        match routed_tile(&store, &backdrop, &b.archive_id, 1, 1, 1).expect("routed") {
            RoutedTile::Chart(bytes) => assert_eq!(bytes, CHART_B_TILE),
            _ => panic!("the new archive must answer by its own id"),
        }

        // An id no inventory row names is still a stale swap request: empty, not an error.
        let stale = routed_tile(&store, &backdrop, "0000000000000000", 1, 1, 1).expect("routed");
        assert!(matches!(stale, RoutedTile::Empty));
    }

    #[test]
    fn an_installed_archive_tile_outside_its_zoom_range_answers_empty_not_an_error() {
        let scratch = Scratch::new("underlay-range");
        let (backdrop, _backdrop_id, store) = backdrop_and_store(&scratch);
        let source_a = chart_fixture(&scratch, "chart-a.pmtiles", "Chart A", CHART_A_TILE);
        let source_b = chart_fixture(&scratch, "chart-b.pmtiles", "Chart B", CHART_B_TILE);
        let a = store.activate_external(&source_a).expect("activated A");
        store.activate_external(&source_b).expect("activated B");
        // The fixture archive spans z0-2; a request past its ceiling must answer empty (a stray
        // request past the style's source range never raises the chart error banner).
        let routed = routed_tile(&store, &backdrop, &a.archive_id, 5, 1, 1).expect("routed");
        assert!(matches!(routed, RoutedTile::Empty));
    }

    #[test]
    fn a_vanished_installed_archive_answers_empty_while_an_unknown_id_is_not_installed() {
        let scratch = Scratch::new("underlay-vanished");
        let (backdrop, _backdrop_id, store) = backdrop_and_store(&scratch);
        let source_a = chart_fixture(&scratch, "chart-a.pmtiles", "Chart A", CHART_A_TILE);
        let source_b = chart_fixture(&scratch, "chart-b.pmtiles", "Chart B", CHART_B_TILE);
        let a = store.activate_external(&source_a).expect("activated A");
        let b = store.activate_external(&source_b).expect("activated B");
        let row = crate::chart_inventory::read_archive(store.db(), &a.archive_id)
            .expect("inventory read")
            .expect("the installed archive has an inventory row");
        fs::remove_file(store.root().join(&row.file_name)).expect("remove the installed file");

        // The inventory row still names the archive, so this is an installed archive with nothing
        // to draw — `Empty` (and never the stale-swap answer or the chart error banner).
        assert!(matches!(
            store.installed_tile(&a.archive_id, 1, 1, 1).expect("lookup"),
            InstalledLookup::Empty
        ));
        assert!(matches!(
            routed_tile(&store, &backdrop, &a.archive_id, 1, 1, 1).expect("routed"),
            RoutedTile::Empty
        ));
        // An id no inventory row names is the NotInstalled outcome the stale-swap branch handles.
        assert!(matches!(
            store.installed_tile("0000000000000000", 1, 1, 1).expect("lookup"),
            InstalledLookup::NotInstalled
        ));
        // The active archive is untouched and keeps answering.
        match routed_tile(&store, &backdrop, &b.archive_id, 1, 1, 1).expect("routed") {
            RoutedTile::Chart(bytes) => assert_eq!(bytes, CHART_B_TILE),
            _ => panic!("the active archive must keep answering"),
        }
    }

    #[test]
    fn status_carries_the_backdrop_when_loaded_and_its_reason_when_not() {
        let scratch = Scratch::new("status");
        let (backdrop, id, store) = backdrop_and_store(&scratch);
        let status = with_backdrop(store.status(), &backdrop);
        assert_eq!(status.backdrop.expect("backdrop").archive_id, id);
        assert!(status.backdrop_reason.is_none());

        let missing = ChartBackdrop::load(&scratch.join("empty-resource-root"));
        let status = with_backdrop(store.status(), &missing);
        assert!(status.backdrop.is_none());
        let reason = status.backdrop_reason.expect("a reason is stated");
        assert!(reason.contains("land-110m.pmtiles"), "{reason}");
    }
}
