// src-tauri/src/lib.rs
// Tauri Master Template backend.
//
// Rule 1: all persistence and system work lives here; the front end reaches it only through the
// guarded IPC bridge (`src/ipc.ts`).  Rule 3: every stored timestamp is i64 epoch seconds.

mod chart;
mod chart_acquire;
mod chart_api;
mod chart_backdrop;
mod chart_band;
mod chart_catalog;
mod chart_catalog_api;
mod chart_convert;
mod chart_download;
mod chart_feature;
mod chart_glyphs;
mod chart_inventory;
mod chart_manifest;
mod chart_openwaters;
mod chart_pipeline;
mod chart_source;
mod chart_source_noaa;
mod chart_specialty;
mod chart_store;
mod db;
mod diagnostics;
mod docs_window;
mod file_ops;
mod google_earth;
mod local_host;
mod mlt;
mod mvt;
mod pdf_classify;
mod qr;
mod report;
mod report_api;
mod route;
mod route_check;
mod route_check_chart;
mod route_check_rules;
mod route_export;
mod route_export_gpx;
mod route_export_kml;
mod settings;
mod settings_window;
mod units;
mod units_api;
mod vessel;
mod voyage;

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_log::{RotationStrategy, Target, TargetKind, TimezoneStrategy};

use docs_window::{close_docs_window, open_docs_window};
use settings::AppSettings;
use settings_window::{close_settings_window, get_settings_nav_target, open_settings_window};

/// Label of the dashboard window declared in `tauri.conf.json`.
const MAIN_WINDOW: &str = "main";
/// Broadcast app-wide after a successful save, so the dashboard folds the *authoritative*
/// record into its own state instead of keeping a second source of truth.
const SETTINGS_EVENT: &str = "settings:changed";

/// Application-wide state injected once from `Builder::setup`.
pub struct AppState {
    /// Persisted user preferences (Rule 1: Rust owns the file).
    pub settings: Arc<Mutex<AppSettings>>,
    /// Directory owning `settings.json` (the platform app-data dir).
    pub settings_dir: PathBuf,
    /// Directory the log plugin persists records to (Rule 8) — the very path
    /// `TargetKind::LogDir` resolves to, so the support surface can describe it instead of
    /// guessing at it.
    pub log_dir: PathBuf,
}

/// Rotation threshold for the persistent log (Rule 8).  Big enough that a whole session fits in
/// one file, small enough that the two kept files can never grow without bound.  `u128` because
/// that is the width the log plugin's `max_file_size` takes — it mirrors `u64` file lengths and
/// never overflows the multiplication below.
const LOG_MAX_FILE_BYTES: u128 = 2 * 1024 * 1024;

/// Logger verbosity: `Debug` in a dev build so the smoke test's traces reach the file, `Info` in
/// a release build so a shipped log stays readable and small.
///
/// `log::LevelFilter` (not the plugin's `LogLevel`) is what `Builder::level` converts from.
fn configured_log_level() -> log::LevelFilter {
    if cfg!(debug_assertions) {
        log::LevelFilter::Debug
    } else {
        log::LevelFilter::Info
    }
}

/// Records a Rust panic in the persistent log (Rule 8), then defers to the previous hook.
///
/// Installed from `setup` — i.e. after the log plugin has started the logger — because a panic is
/// the one fault the front end can never observe, and the release binary is built with
/// `windows_subsystem = "windows"` (no console), so the file is the only place it can surface.
/// The default hook still runs, so a developer's panic output is unchanged.
fn install_panic_hook() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        log::error!("panic: {info}");
        previous(info);
    }));
}

/// Native theme matching a persisted settings record.
fn window_theme(settings: &AppSettings) -> tauri::Theme {
    if settings.theme == "light" {
        tauri::Theme::Light
    } else {
        tauri::Theme::Dark
    }
}

#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

/// Returns the persisted settings record (i64 `updated_epoch_secs`, Rule 3).
#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> Result<AppSettings, String> {
    let settings = state.settings.lock().map_err(|e| e.to_string())?;
    Ok(settings.clone())
}

/// Persists a Settings-window update, stamps `updated_epoch_secs`, applies the theme to both
/// windows' native chrome and broadcasts `settings:changed`.
///
/// Async so the file write and the window/theme side effects never run inside a webview IPC
/// callback on the UI thread (see `settings_window.rs` for the same rule).
#[tauri::command]
async fn apply_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: AppSettings,
) -> Result<AppSettings, String> {
    // Normalize + stamp in Rust so the front end always adopts an authoritative reply.
    let stored = settings.normalized().stamped();
    stored.save(&state.settings_dir);
    {
        let mut guard = state.settings.lock().map_err(|e| e.to_string())?;
        *guard = stored.clone();
    }

    // Native chrome follows the in-app theme immediately, in whichever windows are open.
    let theme = window_theme(&stored);
    for label in [MAIN_WINDOW, settings_window::SETTINGS_WINDOW] {
        if let Some(window) = app.get_webview_window(label) {
            let _ = window.set_theme(Some(theme));
        }
    }

    let _ = app.emit(SETTINGS_EVENT, &stored);
    // Rule 8: a save is a state change worth reconstructing later — which value was persisted and
    // when it actually reached the disk.
    log::info!(
        "settings saved: scheme={} brightness={} theme={} updated={}",
        stored.chart_scheme,
        stored.chart_brightness,
        stored.theme,
        stored.updated_epoch_secs
    );
    Ok(stored)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Rule 8: one persistent record per run, written to the OS application log directory.
        .plugin(
            tauri_plugin_log::Builder::new()
                .targets({
                    // The persistent file is the whole point of Rule 8, so it is always present.
                    let mut targets = vec![Target::new(TargetKind::LogDir {
                        file_name: Some(diagnostics::LOG_FILE_STEM.to_string()),
                    })];
                    // Dev builds only: the terminal keeps the live trace it always had.  A released
                    // Windows binary is `windows_subsystem = "windows"` and owns no console at all,
                    // so there is nothing for a stdout writer to reach and nothing to gain from
                    // having it registered.
                    if cfg!(debug_assertions) {
                        targets.push(Target::new(TargetKind::Stdout));
                    }
                    targets
                })
                .level(configured_log_level())
                // Local time in every record: the operator reading the file is in the machine's
                // timezone, and correlating a fault with "what I just did" is the whole point.
                .timezone_strategy(TimezoneStrategy::UseLocal)
                .max_file_size(LOG_MAX_FILE_BYTES)
                // Keep the previous file rather than discarding it: a crash usually lands early in
                // a session, i.e. in exactly the record the discard strategy throws away.  One
                // rotation bounds the disk cost at 2 x LOG_MAX_FILE_BYTES.
                .rotation_strategy(RotationStrategy::KeepOne)
                .build(),
        )
        .plugin(tauri_plugin_opener::init())
        // Native folder picker for `file_ops::pick_directory`.  Initialised so the
        // plugin's RUST API is available (`app.dialog()`); its IPC commands are not
        // used and are therefore not granted in the capability — the capability stays
        // exactly as small as the front end's needs require.
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            // Config-declared windows are created *before* this hook runs (tauri-2.x
            // `app::setup` builds `config.app.windows` first), so `main` is resolvable here.
            let settings_dir = app.path().app_data_dir()?;
            // The same directory the `LogDir` target above resolves to, asked of Tauri's own path
            // resolver rather than assembled by hand (Rule 1) — `Settings -> Help` and the crash
            // card then describe the *real* path.
            let log_dir = app.path().app_log_dir()?;
            let settings = AppSettings::load(&settings_dir);

            // Opening records: identity plus both storage locations.  These are what make an
            // otherwise empty log file explainable, and they anchor every later line in time.
            let package = app.package_info();
            log::info!(
                "{} {} starting - settings: {} | logs: {}",
                package.name,
                package.version,
                settings_dir.display(),
                log_dir.display()
            );
            log::debug!("persisted theme: {}", settings.theme);
            install_panic_hook();

            // Rule 9 + Rule 8: record whether the origin this build was pointed at is
            // actually being served.  In a development build the dev server's port is
            // allocated at launch (`scripts/tauri-dev.mjs`) and pinned into
            // `build.devUrl`, so the only way to be sure the two agree is to look:
            // "nothing is listening on 127.0.0.1:1420" is the blank-window signature,
            // and it belongs in the log file rather than in someone's memory.
            let dev_url = app.config().build.dev_url.clone();
            if let Some(dev_url) = dev_url {
                if let (Some(host), Some(port)) =
                    (dev_url.host_str(), dev_url.port_or_known_default())
                {
                    local_host::spawn_dev_server_check(
                        dev_url.to_string(),
                        host.to_string(),
                        port,
                        cfg!(debug_assertions),
                    );
                }
            }

            // Paint the dashboard's native chrome in the persisted theme from the first frame.
            let theme = window_theme(&settings);
            if let Some(main) = app.get_webview_window(MAIN_WINDOW) {
                let _ = main.set_theme(Some(theme));
            }

            app.manage(AppState {
                settings: Arc::new(Mutex::new(settings)),
                settings_dir,
                log_dir,
            });

            // Rule 11: the relational half of the application's state is opened, migrated and owned
            // entirely in Rust.  `app_local_data_dir()` — deliberately NOT `app_data_dir()` —
            // because the database is machine-bound: a WAL-mode file inside a synchronised roaming
            // profile is a corruption recipe (the `-wal` sidecar is machine state, not user data).
            // `settings.json` stays in the roaming directory, where a small preference file belongs.
            //
            // Fatal on purpose.  An application that starts with a silently empty dataset is worse
            // than one that refuses to start and says why — and the release binary owns no console
            // (`windows_subsystem = "windows"`), so the log file is the only place this can surface.
            let local_data_dir = app.path().app_local_data_dir()?;
            let db = Arc::new(db::Db::open(&local_data_dir).map_err(|err| {
                log::error!("db: {err}");
                err
            })?);
            // The first launch's record an operator (or a support engineer) actually needs: which
            // schema this build applied, where the file is, and the directory it owns.
            log::info!(
                "db: schema version {} at {} | data root: {}",
                db.schema_version()?,
                db.path().display(),
                db.data_root().display()
            );

            // Custom units (V002) layered over the static catalogue in `units.rs`.  Not fatal on
            // purpose: an unreadable table leaves every catalogue unit usable, so the reason is
            // recorded and the converter runs with an empty overlay rather than refusing to start.
            // `load_registry` refuses and names any stored row that no longer validates.
            let registry = match units_api::load_registry(&db) {
                Ok(registry) => registry,
                Err(err) => {
                    log::error!("units: custom units could not be loaded ({err})");
                    units::UnitRegistry::new()
                }
            };
            app.manage(Mutex::new(registry));

            // Chart archives (Tile Manager sandbox): the store owns the charts directory, the
            // active snapshot and (from V004) the inventory the old `active.json` pointer became.
            // The database handle is cloned in so the store reads/writes inventory rows through
            // the same connection the rest of the application uses.
            let chart_store = Arc::new(chart_api::open_store(&local_data_dir, Arc::clone(&db)));
            app.manage(db);
            log::info!(
                "chart: store ready at {} — {}",
                chart_store.root().display(),
                match &chart_store.status().reason {
                    Some(reason) => reason.clone(),
                    None => "an archive is active".to_string(),
                }
            );
            app.manage(chart_store);
        // In-flight install/download job cancel flags (chart:download-progress / cancel command).
        app.manage(std::sync::Arc::new(chart_download::ChartJobs::new()));

            // The app-owned low-zoom land backdrop (src/chart_backdrop.rs): a Natural Earth archive
            // shipped as a Tauri resource beside the binary, outside the charts directory so a
            // chart swap can never touch it.  Not fatal on purpose — a missing resource leaves the
            // chart view working over the chart archive and states the reason in the status.
            let resource_dir = app.path().resource_dir()?;
            let chart_backdrop = Arc::new(chart_backdrop::ChartBackdrop::load(&resource_dir));
            app.manage(Arc::clone(&chart_backdrop));

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            greet,
            get_settings,
            apply_settings,
            // Independent native Settings window lifecycle (src/settings_window.rs).
            open_settings_window,
            get_settings_nav_target,
            close_settings_window,
            // Embedded documentation window (src/docs_window.rs): a static site
            // compiled into the binary, opened offline in its own window.
            open_docs_window,
            close_docs_window,
            // Which origin and port this build is actually running on
            // (src/local_host.rs, Rule 9).
            local_host::get_runtime_origin,
            // The single disk surface (src/file_ops.rs, Rule 2).  Every path is
            // composed and validated in Rust; the dialogs are the plugins' Rust APIs.
            file_ops::read_text_file,
            file_ops::save_text_file,
            file_ops::create_file,
            file_ops::create_folder,
            // The idempotent counterpart to `create_folder`: "make sure this folder exists"
            // (a precondition), as opposed to "was this folder new?".
            file_ops::ensure_directory,
            file_ops::path_exists,
            file_ops::open_path_with_default_app,
            file_ops::pick_directory,
            // The file picker beside the folder picker: the same single disk surface rather than a
            // second door into the dialog plugin.
            file_ops::pick_file,
            // Relational records (src/db.rs, Rule 11): where this installation keeps its data, the
            // schema version and the row counts — all measured, never assumed.
            db::get_storage_info,
            // The vessel record (src/vessel.rs, V003): one row, read back from the database after
            // every save, broadcast as `vessel:changed` so no window keeps a stale copy.
            vessel::get_vessel_info,
            vessel::save_vessel_info,
            // Routes (src/route.rs, V013): the reusable planning product — defaults plus the
            // ordered waypoint list, duplicable and flag-able as a template.  Waypoints are
            // replaced whole in one transaction; a route a voyage uses cannot be deleted.
            route::route_list,
            route::route_get,
            route::route_create,
            route::route_update,
            route::route_delete,
            route::route_duplicate,
            route::route_waypoints_replace,
            // A route built from an edited waypoint list in one transaction (Reverse Route and the
            // shared-route fork), and the measured open/archived voyage count a route is used by.
            route::route_create_with_waypoints,
            route::route_voyage_usage,
            // Route Check (src/route_check.rs, V017): Phase 4a — the geometry & voyage-parameter
            // check — and Phase 4b — the chart-backed depth / sounding & hazard screen
            // (`route_check_chart.rs` + `mvt.rs`).  The rules are pure; the snapshot, the acks and
            // the settings live in SQLite, the chart screen reads the active archive's snapshot,
            // and every command answers with the state Rust actually stored.
            route_check::route_check_get,
            route_check::route_check_run,
            route_check::route_check_run_chart,
            route_check::route_check_ack,
            route_check::route_check_unack,
            route_check::route_check_get_settings,
            route_check::route_check_save_settings,
            // Route export (src/route_export.rs): the CSV the route export dialog writes.  The
            // cells, the quoting, the byte-order mark and the file itself are all composed and
            // written by Rust; the operator picks the destination in the native save dialog.
            route_export::export_route_csv,
            // The GPX 1.1 export (src/route_export_gpx.rs): `<wpt>` placemarks plus one ordered
            // `<rte>`, on the same save-dialog / suggested-name / writer plumbing the CSV uses.
            route_export_gpx::export_route_gpx,
            // The KML 2.2 export (src/route_export_kml.rs): a Waypoints folder of pins plus a Route
            // folder with the tessellated track — the export dialog offers to open it in Google
            // Earth when that is installed, and never launches it on its own.
            route_export_kml::export_route_kml,
            // Google Earth seam for the `.kml` export (Phase 3c): a probe of the standard install
            // locations and an opt-in launch that hands a validated placemark document over as one
            // process argument.  Nothing launches on its own.
            google_earth::detect_google_earth,
            google_earth::open_in_google_earth,
            // Voyages (src/voyage.rs, V013): the operational BRM dossier created from a route —
            // it references the route (route-fingerprint notice when the route changes) and, on
            // close, bakes a hardcopy audit PDF into the data root and archives the row.
            voyage::voyage_list,
            voyage::voyage_get,
            voyage::voyage_create,
            voyage::voyage_update,
            voyage::voyage_delete,
            voyage::voyage_acknowledge_route,
            voyage::close_voyage,
            // The planning workflow verbs (V014): open a baked audit PDF by id (the path is
            // re-validated in Rust), keep a stale voyage open, copy-then-close with a supersession
            // link, and fork a route while binding one voyage to the fork (Rules 11–12).
            voyage::voyage_open_audit_pdf,
            voyage::voyage_stale_ack,
            voyage::voyage_copy,
            voyage::voyage_fork_route,
            // Report generation (src/report_api.rs): a portrait or landscape layout from
            // `src-tauri/src/report.rs`, written by Rust into `<local data dir>/reports/`, with the
            // vessel's own fields in the header when one is recorded.
            report_api::generate_report_pdf,
            // A dependency-free QR symbol for anything a screen needs a scannable mark for
            // (src/qr.rs).  Pure computation: no file, no socket, no state.
            qr::render_qr,
            // Document classification (src/pdf_classify.rs): is this PDF text-based, scanned,
            // image-based or mixed, and which pages need OCR.  Advisory — it answers a question and
            // records nothing.
            pdf_classify::classify_pdf,
            // Unit conversion (src/units_api.rs): the catalogue a picker offers, one conversion —
            // optionally bridged volume <-> mass at a stated specific gravity — the SG/PPG/API
            // readings, and durable custom-unit registration layered over the static table.
            units_api::get_unit_catalog,
            units_api::convert_unit,
            units_api::density_readings,
            units_api::register_custom_unit,
            // Support bundle: log directory, its records and the remote-report actions
            // (src/diagnostics.rs, Rule 8).
            diagnostics::get_log_info,
            diagnostics::open_log_directory,
            diagnostics::open_diagnostics_mail,
            // Chart archives (src/chart_api.rs, Tile Manager sandbox): the active archive's status,
            // activation of a picked `.pmtiles` file, and raw tile bytes for MapLibre's protocol
            // handler.  Tiles travel as `tauri::ipc::Response`, never as JSON.
            chart_api::get_chart_status,
            chart_api::activate_chart_archive,
            chart_api::read_chart_tile,
            chart_api::read_chart_glyphs,
            // Chart catalog (src/chart_catalog_api.rs, V004/V005/V006): the imported manifest,
            // the adapter-refreshed source catalogs, the dry-run preview, the multi-entry install
            // and activation of an installed archive by id.
            chart_catalog_api::get_chart_catalog,
            chart_catalog_api::import_chart_catalog,
            chart_catalog_api::refresh_chart_catalog_source,
            chart_catalog_api::preview_chart_catalog_install,
            chart_catalog_api::install_chart_catalog_entries,
            chart_catalog_api::cancel_chart_install,
            chart_catalog_api::convert_chart_bundles,
            chart_catalog_api::cancel_chart_conversion,
            // The in-app pipeline flush (src/chart_pipeline.rs): cancel the queue through the
            // existing teardown, then sweep conversion scratch and/or named source bundles —
            // installed archives and receipts are never a target.
            chart_catalog_api::flush_chart_pipeline,
            // Diagnose a hung S-57 conversion: probe the base cell alone, then each update prefix
            // (src/chart_pipeline.rs + V007 `chart_conversion_failures`).
            chart_catalog_api::bisect_chart_conversion,
            // Release a cell from the Plan B holding pen (V008) — a DB record only, nothing on disk.
            chart_catalog_api::release_chart_conversion_hold,
            chart_catalog_api::activate_installed_chart,
            // Specialty overlay ingest (src/chart_specialty.rs): sniff a baked BOEM / USACE
            // .pmtiles archive, then stage, verify and commit it as an INACTIVE overlay row with
            // its receipt.  No second installer — the same guarded door as every other command.
            chart_catalog_api::sniff_specialty_archive,
            chart_catalog_api::ingest_specialty_archive,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
