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
//     `get_chart_status`, and a tile request naming a different id is a tile that was in flight
//     during a swap — answered with an empty payload and logged once, not treated as a fault.
//
//   * **`activate_chart_archive` takes an absolute path** — the one place a path crosses the
//     bridge, and it is the path the file picker (`file_ops::pick_file`) handed the caller.
//     `file_ops::absolute_path` is the same validator every other path command uses.
//
//   * **File work happens off the responding thread.**  Both commands are `async` and the heavy
//     work is `spawn_blocking`, so a 60 MB copy cannot stall a pan and a tile read never runs on
//     the UI thread (Rule 6's window/IPC rule).

use std::path::Path;
use std::sync::Arc;

use tauri::ipc::Response;
use tauri::{AppHandle, Emitter, State};

use crate::chart::{ChartArchiveInfo, TileLookup};
use crate::chart_store::{ChartStatus, ChartStore};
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
) -> Result<ChartStatus, String> {
    let store = Arc::clone(&state);
    tauri::async_runtime::spawn_blocking(move || store.status())
        .await
        .map_err(|err| format!("the chart status could not be read ({err})"))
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
    path: String,
) -> Result<ChartArchiveInfo, String> {
    let source = file_ops::absolute_path(&path)?;
    let store = Arc::clone(&state);
    let info = tauri::async_runtime::spawn_blocking(move || store.activate(&source))
        .await
        .map_err(|err| format!("the archive activation task failed ({err})"))??;

    // The status is the payload: a window showing the previous archive learns both the new one and
    // the fact that the swap completed, in one event.
    let status = {
        let store = Arc::clone(&state);
        tauri::async_runtime::spawn_blocking(move || store.status())
            .await
            .map_err(|err| format!("the chart status could not be read ({err})"))?
    };
    if let Err(err) = app.emit(CHART_EVENT, &status) {
        // A failed broadcast is not a failed swap — the archive IS active — but it is recorded.
        log::warn!("chart: the chart:changed broadcast failed ({err})");
    }
    Ok(info)
}

/// Reads one tile from the active archive as raw bytes.
///
/// * a tile the archive holds → the uncompressed MVT bytes;
/// * a coordinate the archive does not hold → an empty body (MapLibre renders nothing);
/// * a request naming an archive that is no longer active → an empty body, logged once (a tile
///   that was in flight during a swap);
/// * no archive installed, or a read failure → `Err(reason)`, which the JS handler rethrows.
#[tauri::command]
pub async fn read_chart_tile(
    state: State<'_, Arc<ChartStore>>,
    archive_id: String,
    z: u8,
    x: u32,
    y: u32,
) -> Result<Response, String> {
    let store = Arc::clone(&state);
    let Some(archive) = store.snapshot() else {
        return Err(store.unavailable_reason());
    };

    let active_id = archive.info().archive_id.clone();
    if archive_id != active_id {
        store.note_stale_request(&archive_id, &active_id);
        return Ok(Response::new(Vec::new()));
    }

    let lookup = tauri::async_runtime::spawn_blocking(move || archive.tile(z, x, y))
        .await
        .map_err(|err| format!("the tile read task failed ({err})"))??;

    match lookup {
        TileLookup::Found(bytes) => {
            store.note_tile_served(&active_id, z, x, y, bytes.len());
            Ok(Response::new(bytes))
        }
        TileLookup::Missing => Ok(Response::new(Vec::new())),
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

/// Opens the store for an application start.
pub fn open_store(local_data_dir: &Path) -> ChartStore {
    let root = charts_root(local_data_dir);
    log::debug!("chart: charts directory {}", root.display());
    chart_store::ChartStore::open(root)
}
