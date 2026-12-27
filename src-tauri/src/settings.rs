// src-tauri/src/settings.rs
// User preference store backing the independent native Settings window.
//
// Persistence stays in Rust (Rule 1) and every timestamp is i64 Unix epoch seconds (Rule 3).
// File location: `<app data dir>/settings.json`, resolved from Tauri's own path resolver so no
// extra crate is required and the directory follows the bundle identifier.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// Accepted chart display-scheme identifiers — mirrors `ColorScheme` in `src/chartPalette.ts`.
/// The UI theme is derived from this value (`theme_for_scheme`), so `theme` is no longer an
/// independent preference: one control drives chart, chrome and native window frame together.
pub const CHART_SCHEMES: [&str; 3] = ["day", "dusk", "night"];
/// Brightness dimmer floor — mirrors `BRIGHTNESS_MIN` in `src/chartPalette.ts`: the chart dims to
/// 35%, never to black.
pub const BRIGHTNESS_MIN: f64 = 0.35;
/// Full brightness — mirrors `BRIGHTNESS_MAX` (Night is already the dimmest S-52 table, so its
/// dimmer range is the no-op `{1,1}` and it locks here).
pub const BRIGHTNESS_MAX: f64 = 1.0;
/// Chart catalog staleness threshold (days): `0` disables the stale flag, the default is a plain
/// suggestion the operator can change, and the clamp keeps a typo from producing a 400-year
/// threshold.  A preference, never a scheduler — nothing checks it unless the catalog is opened.
pub const STALE_DAYS_MIN: i64 = 0;
pub const STALE_DAYS_MAX: i64 = 3650;
pub const STALE_DAYS_DEFAULT: i64 = 180;
/// Combined VRM/EBL cap — mirrors `VRM_EBL_MAX_COUNT_*` in `src/vrmEbl.ts`.  Lowering it evicts the
/// newest overlays first; the value is JSON settings only (no SQLite migration).
pub const VRM_EBL_MAX_COUNT_MIN: i64 = 1;
pub const VRM_EBL_MAX_COUNT_MAX: i64 = 8;
pub const VRM_EBL_MAX_COUNT_DEFAULT: i64 = 2;
/// Display-unit vocabularies — each mirrors a union type in `src/types.ts` (`DistanceUnit`,
/// `DepthUnit`, `SpeedUnit`), so an unknown identifier on disk falls back to the first entry.
pub const DISTANCE_UNITS: [&str; 2] = ["nm", "km"];
pub const DEPTH_UNITS: [&str; 2] = ["m", "ft"];
pub const SPEED_UNITS: [&str; 2] = ["kt", "kmh"];
/// Reserved unit / navigation vocabularies — each mirrors a union type in `src/types.ts`.  The
/// first entry is the default (an unknown identifier falls back to it).  **Nothing in this build
/// consumes these fields yet**: they are persisted preferences, validated so a future readout (a
/// weather panel, a route calculator, a position formatter) already has its slot and its
/// vocabulary, and the Units section wires them as interactive controls under "Saved for future
/// readouts" with a note that changing one saves it and draws nothing.
pub const HEIGHT_UNITS: [&str; 2] = ["m", "ft"];
pub const WIND_SPEED_UNITS: [&str; 3] = ["kt", "mps", "kmh"];
pub const TEMPERATURE_UNITS: [&str; 2] = ["c", "f"];
pub const PRESSURE_UNITS: [&str; 2] = ["hpa", "inhg"];
pub const FUEL_UNITS: [&str; 2] = ["l", "gal"];
/// Position format — `ddm` first: the cursor HUD already prints degrees and decimal minutes
/// (`33°17.4′N`), so the default reproduces today's readout the day a formatter reads this field.
pub const POSITION_FORMATS: [&str; 3] = ["ddm", "dd", "dms"];
pub const DATE_FORMATS: [&str; 2] = ["iso", "locale"];
pub const TIME_FORMATS: [&str; 2] = ["24h", "12h"];
pub const BEARING_MODES: [&str; 2] = ["true", "magnetic"];
pub const SAILING_CALCS: [&str; 2] = ["rhumb", "great_circle"];
/// Time zone — `local` first: every timestamp this build prints is the machine's local time, so
/// the default reproduces today's readouts.
pub const TIME_ZONES: [&str; 2] = ["local", "utc"];
/// Legacy free-text slot kept for compatibility: the typed `units_wind_speed`,
/// `units_temperature` and `units_pressure` above supersede it.  No vocabulary, no reader — the
/// record still parses an existing `settings.json` that carries it.
pub const METEOROLOGY_UNITS_PLACEHOLDER: &str = "";
/// S-52 display categories — mirrors `DISPLAY_CATEGORIES` in `src/chartPreset.ts`.  Base is
/// always drawn; Standard adds routeing/areas/text; Other adds the remaining detail.  The default
/// is Other (everything), which is the style the chart drew before the setting existed.
pub const DISPLAY_CATEGORIES: [&str; 3] = ["display_base", "display_standard", "display_other"];
pub const DISPLAY_CATEGORY_DEFAULT: &str = "display_other";
/// Depth-shading modes (shades of water) — mirrors `DEPTH_SHADE_MODES`.
pub const DEPTH_SHADES: [i64; 2] = [2, 4];
pub const DEPTH_SHADES_DEFAULT: i64 = 4;
/// Contour thresholds in metres: `[shallow, safety, deep]` — mirrors `DEFAULT_DEPTH_CONTOURS`.
pub const CONTOUR_MIN_METRES: f64 = 0.0;
pub const CONTOUR_MAX_METRES: f64 = 500.0;
pub const CONTOUR_DEFAULTS: [f64; 3] = [5.0, 10.0, 30.0];
/// Mariner display toggles — mirrors `ChartToggles` in `src/chartPreset.ts`.  The bool defaults
/// keep the chart exactly as it drew before the toggles existed (pipelines and cables shown, every
/// text group on, the overscale notice on); `show_full_sector_lines` is opt-in and a documented
/// no-op until sector geometry can be lengthened to the light's nominal range.
pub const SHOW_PIPELINES_DEFAULT: bool = true;
pub const SHOW_CABLES_DEFAULT: bool = true;
pub const SHOW_FULL_SECTOR_LINES_DEFAULT: bool = false;
pub const TEXT_NAMES_DEFAULT: bool = true;
pub const SHOW_LIGHT_DESCRIPTIONS_DEFAULT: bool = true;
pub const TEXT_OTHER_DEFAULT: bool = true;
pub const SHOW_OVERSCALE_DEFAULT: bool = true;
/// Safety-fairway highlight — opt-in: off keeps the chart exactly as it drew before the toggle
/// existed (`FAIRWY` / `TSSLPT` / `TSSBND` / `TSEZNE` / `DWRTPT` drawn with the ordinary
/// linework).
pub const HIGHLIGHT_SAFETY_FAIRWAYS_DEFAULT: bool = false;
/// Admit the utility classes (pipelines `PIPSOL` / `PIPARE`, cables `CBLSUB` / `CBLOHD`) into
/// Display Base — opt-in: Base drops them through the measured class hide-list by default.
pub const ALLOW_BASE_UTILITIES_DEFAULT: bool = false;
/// The remaining chart-feature switches — mirrors `ChartToggles` in `src/chartPreset.ts`.  All
/// default to `true` (shown): off hides the measured class family through a fail-open hide-list.
pub const SHOW_MARITIME_BOUNDARIES_DEFAULT: bool = true;
pub const SHOW_RESTRICTED_AREAS_DEFAULT: bool = true;
pub const SHOW_CAUTIONARY_NOTES_DEFAULT: bool = true;
pub const SHOW_SEABED_FEATURES_DEFAULT: bool = true;
pub const SHOW_DATA_ACCURACY_NOTES_DEFAULT: bool = true;
/// Specialty overlay visibility — mirrors `OverlayVisibility` in `src/chartOverlays.ts`.  On by
/// default (shown), and inert until an archive of the overlay's kind is installed: a `boem-blocks`
/// or `usace-survey` archive installs through the ordinary catalog / file flow, and the switch
/// decides whether that installed overlay draws.
pub const SHOW_BOEM_BLOCKS_DEFAULT: bool = true;
pub const SHOW_USACE_SURVEY_DEFAULT: bool = true;
/// Click-to-inspect on specialty overlays — **off** by default.  The chart's own rows come first
/// and an installed overlay never shadows the S-57 inspection underneath; the operator opts in to
/// the overlay's own properties with this switch.
pub const OVERLAY_INSPECT_DEFAULT: bool = false;
/// Chart text group: important (regulatory / caution / limit) labels — on like its siblings.
pub const TEXT_IMPORTANT_DEFAULT: bool = true;
/// Tide / current station switches — declared **stubs**: no tide or current feed is wired, so both
/// default to `false` and draw nothing until a local feed exists.
pub const SHOW_TIDE_STATIONS_DEFAULT: bool = false;
pub const SHOW_CURRENT_STATIONS_DEFAULT: bool = false;
/// Tide / current feed vocabulary — mirrors `TIDE_CURRENT_SOURCES` in `src/types.ts`.  `none` is
/// the only wired value; `local-file` is the declared slot for a future offline feed and is
/// persisted without drawing anything today.
pub const TIDE_CURRENT_SOURCES: [&str; 2] = ["none", "local-file"];
pub const TIDE_CURRENT_SOURCE_DEFAULT: &str = "none";
/// Boundary symbolisation vocabulary — mirrors `BOUNDARY_STYLES` in `src/chartPreset.ts`.
pub const BOUNDARY_STYLES: [&str; 2] = ["plain", "symbolized"];
pub const BOUNDARY_STYLE_DEFAULT: &str = "plain";
/// Point-symbol presentation vocabulary — mirrors `POINT_SYMBOL_STYLES`.
pub const POINT_SYMBOL_STYLES: [&str; 2] = ["simplified", "paper_chart"];
pub const POINT_SYMBOL_STYLE_DEFAULT: &str = "simplified";
/// Settings file name inside the app data directory.
pub const SETTINGS_FILE_NAME: &str = "settings.json";

/// The UI theme a chart display scheme implies — Day's sea is light, Dusk and Night are dark.
/// Mirrors `themeForScheme` in `src/chartPalette.ts` (the palette gate checks the pair).
pub fn theme_for_scheme(scheme: &str) -> &'static str {
    if scheme == "day" {
        "light"
    } else {
        "dark"
    }
}

/// Unix epoch seconds (`i64`) — the only timestamp shape allowed across the IPC boundary.
pub fn get_current_epoch_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|delta| delta.as_secs() as i64)
        .unwrap_or(0)
}

/// One contour threshold clamped into the accepted range; a non-finite value answers its default.
fn clamp_contour(value: f64, fallback: f64) -> f64 {
    if !value.is_finite() {
        fallback
    } else {
        value.clamp(CONTOUR_MIN_METRES, CONTOUR_MAX_METRES)
    }
}

/// One vocabulary-checked identifier: an unknown (or empty) value falls back to the vocabulary's
/// first entry — the single fallback rule every unit / format / mode field in this record shares,
/// so a hand-edited `settings.json` can never hold an identifier the front end does not know.
fn normalize_choice(value: &mut String, vocabulary: &[&str]) {
    if !vocabulary.contains(&value.as_str()) {
        *value = vocabulary[0].to_string();
    }
}

/// Everything the Settings window can change.
///
/// Container-level `#[serde(default)]` means an older or partial `settings.json` still
/// deserializes (missing keys fall back to `Default`) instead of failing the whole load.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AppSettings {
    /// "dark" | "light" — derived from `chart_scheme` by `normalized()`, stored so native window
    /// chrome (title bar, frame) and the first-paint theme cache need no recomputation.
    pub theme: String,
    /// The chart display scheme — "day" | "dusk" | "night". Drives `theme` as well.
    pub chart_scheme: String,
    /// Chart dimmer 0.35..=1.0 (Night locks at 1.0) — mirrors `chartPalette.ts`.
    pub chart_brightness: f64,
    /// Days before a catalog entry is flagged stale; `0` turns the flag off (never a scheduler).
    pub chart_stale_after_days: i64,
    /// Automatically start ENC conversion after a bundle download.  Defaults to `false` — manual,
    /// visible-log conversion during bring-up; `true` opens the conversion run automatically.
    pub chart_conversion_auto: bool,
    /// Show the bottom-right `+` / `−` zoom buttons on the chart surface.  Defaults to `true`
    /// (visible) — the map-chrome visibility switch the future menu reads as well.
    pub chart_zoom_controls: bool,
    /// Maximum simultaneous Combined VRM/EBL overlays (1..=8, default 2).  Lowering the cap
    /// evicts the newest overlays first; session overlays only (no SQLite migration).
    pub vrm_ebl_max_count: i64,
    /// Distance display unit: "nm" | "km".
    pub units_distance: String,
    /// Depth / sounding display unit: "m" | "ft".  S-57 depths are metres; the readout converts.
    pub units_depth: String,
    /// Speed display unit: "kt" | "kmh".
    pub units_speed: String,
    /// Round sounding depths to whole display units.  A readout preference — the chart's own
    /// tile labels are untouched (their unit is the archive's encoding).
    pub round_soundings: bool,
    /// Reserved placeholder: legacy free-text meteorological slot, kept for compatibility.  The
    /// typed `units_wind_speed` / `units_temperature` / `units_pressure` supersede it; nothing
    /// reads it.
    pub meteorology_units: String,
    /// Reserved placeholder: height / elevation unit — nothing reads it yet.
    pub units_height: String,
    /// Reserved placeholder: wind-speed unit — nothing reads it yet.
    pub units_wind_speed: String,
    /// Reserved placeholder: temperature unit — nothing reads it yet.
    pub units_temperature: String,
    /// Reserved placeholder: pressure unit — nothing reads it yet.
    pub units_pressure: String,
    /// Reserved placeholder: fuel-volume unit — nothing reads it yet.
    pub units_fuel: String,
    /// Reserved placeholder: position format (`ddm` | `dd` | `dms`) — nothing reads it yet.
    pub position_format: String,
    /// Reserved placeholder: date format (`iso` | `locale`) — nothing reads it yet.
    pub date_format: String,
    /// Reserved placeholder: clock format (`24h` | `12h`) — nothing reads it yet.
    pub time_format: String,
    /// Reserved placeholder: bearing reference (`true` | `magnetic`) — nothing reads it yet.
    pub bearing_mode: String,
    /// Reserved placeholder: sailing calculation (`rhumb` | `great_circle`) — nothing reads it yet.
    pub sailing_calc: String,
    /// Reserved placeholder: time zone (`local` | `utc`) — nothing reads it yet.
    pub time_zone: String,
    /// S-52 display category: "display_base" | "display_standard" | "display_other".
    pub display_category: String,
    /// Depth shading: 2 or 4 shades of water.
    pub depth_shades: i64,
    /// Shallow contour threshold in metres — the boundary of the shallowest water tint.
    pub shallow_contour: f64,
    /// Safety contour threshold in metres — the mid/deep tint boundary and the highlighted contour.
    pub safety_contour: f64,
    /// Deep contour threshold in metres — at or below it the water is the sea background.
    pub deep_contour: f64,
    /// Show the MLT pipeline linework and fills (`PIPSOL` / `PIPARE`).  Hidden by paint opacity,
    /// so a pipeline stays a click target for the inspector.  `SEGMENT <n>` legends stay suppressed.
    pub show_pipelines: bool,
    /// Show the MLT submarine / overhead cable linework and marks (`CBLSUB` / `CBLOHD`).
    pub show_cables: bool,
    /// Extend light-sector arcs to the light's nominal range — a documented no-op today (the tiles
    /// bake the arcs and a style expression cannot lengthen them).
    pub show_full_sector_lines: bool,
    /// Chart text group: feature and aid names.
    pub text_names: bool,
    /// Chart text group: light descriptions (`Fl G 2.5s`, …).
    pub show_light_descriptions: bool,
    /// Chart text group: other text (seabed nature, dredged-area values, variation, …).
    pub text_other: bool,
    /// Chart text group: important labels — regulatory, caution and limit areas and notes
    /// (`RESARE` / `CTNARE` / `DMPGRD` / `CTSARE` / `M_NPUB`, …).
    pub text_important: bool,
    /// Show the overscale notice when the view is zoomed past the active chart's native `max_zoom`.
    pub show_overscale: bool,
    /// Highlight the measured safety fairway / TSS classes (`FAIRWY`, `TSSLPT`, `TSSBND`,
    /// `TSEZNE`, `DWRTPT`) with a bold dashed regulated-area line.
    pub highlight_safety_fairways: bool,
    /// Admit the utility classes (pipelines `PIPSOL` / `PIPARE`, cables `CBLSUB` / `CBLOHD`) into
    /// Display Base, where the measured class hide-list drops them by default.  The pipeline and
    /// cable switches still gate their paint, so an operator can inspect them in Base and hide
    /// either family from Standard and Base alike.
    pub allow_base_utilities: bool,
    /// Show the maritime limit / boundary classes (`ADMARE`, `TESARE`, `COSARE`, `EXEZNE`,
    /// `CONZNE`) — off hides them through a fail-open MLT class hide-list.
    pub show_maritime_boundaries: bool,
    /// Show the regulatory / restricted area classes (`RESARE`, `CTNARE`, `MIPARE`, `DMPGRD`,
    /// `CTSARE`) — off hides them through the same hide-list.
    pub show_restricted_areas: bool,
    /// Show the measured cautionary-note marks (`M_NPUB`) — S-57 "Cautionary Notes".
    pub show_cautionary_notes: bool,
    /// Show the seabed-feature classes (`SBDARE`, `WEDKLP`, `MARCUL`, `SILTNK`).
    pub show_seabed_features: bool,
    /// Show the data-accuracy / quality classes (`M_QUAL`, `M_SDAT`).
    pub show_data_accuracy_notes: bool,
    /// Show the BOEM lease-block overlay when a `boem-blocks` archive is installed (inert until
    /// one is installed — the overlay kind is installable through the catalog / file flow).
    pub show_boem_blocks: bool,
    /// Show the USACE survey overlay when a `usace-survey` archive is installed (inert until one
    /// is installed).
    pub show_usace_survey: bool,
    /// Include installed specialty overlays in click-to-inspect (off by default: overlay features
    /// never shadow or clutter the chart's own inspection unless the operator opts in).
    pub overlay_inspect: bool,
    /// Boundary symbolisation: "plain" | "symbolized" (dash-dot on the measured `bnd` flag).
    pub boundary_style: String,
    /// Point-symbol presentation: "simplified" | "paper_chart" — persisted, a documented no-op
    /// until a second sprite set exists.
    pub point_symbol_style: String,
    /// Show tide stations — a persisted **stub**: no tide feed is wired, so this draws nothing yet.
    pub show_tide_stations: bool,
    /// Show current stations — a persisted **stub**: no current feed is wired.
    pub show_current_stations: bool,
    /// Tide / current feed source: "none" | "local-file" — `none` until a local feed exists.
    pub tide_current_source: String,
    /// Master switch for every audible cue.
    pub alerts_enabled: bool,
    /// Cue on a provider swap.
    pub alert_provider_switch: bool,
    /// Cue when the link-drop threshold is crossed.
    pub alert_link_loss: bool,
    /// Cue when connectivity returns after a link loss.
    pub alert_link_restore: bool,
    /// Show the system tray icon (the tray module is not wired yet in this template).
    pub tray_enabled: bool,
    /// Closing the dashboard hides it to the tray instead of exiting.
    pub close_to_tray: bool,
    /// Launch with the window hidden (tray icon only) — applies on next start.
    pub start_minimized: bool,
    /// Launch automatically at OS login.
    pub launch_on_startup: bool,
    /// Epoch seconds of the last successful save (Rule 3).
    pub updated_epoch_secs: i64,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            // Defaults mirror `DEFAULT_SETTINGS` in `src/types.ts`: Day at Full → light chrome.
            theme: "light".to_string(),
            chart_scheme: "day".to_string(),
            chart_brightness: BRIGHTNESS_MAX,
            chart_stale_after_days: STALE_DAYS_DEFAULT,
            chart_conversion_auto: false,
            chart_zoom_controls: true,
            vrm_ebl_max_count: VRM_EBL_MAX_COUNT_DEFAULT,
            units_distance: DISTANCE_UNITS[0].to_string(),
            units_depth: DEPTH_UNITS[0].to_string(),
            units_speed: SPEED_UNITS[0].to_string(),
            round_soundings: false,
            meteorology_units: METEOROLOGY_UNITS_PLACEHOLDER.to_string(),
            units_height: HEIGHT_UNITS[0].to_string(),
            units_wind_speed: WIND_SPEED_UNITS[0].to_string(),
            units_temperature: TEMPERATURE_UNITS[0].to_string(),
            units_pressure: PRESSURE_UNITS[0].to_string(),
            units_fuel: FUEL_UNITS[0].to_string(),
            position_format: POSITION_FORMATS[0].to_string(),
            date_format: DATE_FORMATS[0].to_string(),
            time_format: TIME_FORMATS[0].to_string(),
            bearing_mode: BEARING_MODES[0].to_string(),
            sailing_calc: SAILING_CALCS[0].to_string(),
            time_zone: TIME_ZONES[0].to_string(),
            display_category: DISPLAY_CATEGORY_DEFAULT.to_string(),
            depth_shades: DEPTH_SHADES_DEFAULT,
            shallow_contour: CONTOUR_DEFAULTS[0],
            safety_contour: CONTOUR_DEFAULTS[1],
            deep_contour: CONTOUR_DEFAULTS[2],
            show_pipelines: SHOW_PIPELINES_DEFAULT,
            show_cables: SHOW_CABLES_DEFAULT,
            show_full_sector_lines: SHOW_FULL_SECTOR_LINES_DEFAULT,
            text_names: TEXT_NAMES_DEFAULT,
            show_light_descriptions: SHOW_LIGHT_DESCRIPTIONS_DEFAULT,
            text_other: TEXT_OTHER_DEFAULT,
            text_important: TEXT_IMPORTANT_DEFAULT,
            show_overscale: SHOW_OVERSCALE_DEFAULT,
            highlight_safety_fairways: HIGHLIGHT_SAFETY_FAIRWAYS_DEFAULT,
            allow_base_utilities: ALLOW_BASE_UTILITIES_DEFAULT,
            show_maritime_boundaries: SHOW_MARITIME_BOUNDARIES_DEFAULT,
            show_restricted_areas: SHOW_RESTRICTED_AREAS_DEFAULT,
            show_cautionary_notes: SHOW_CAUTIONARY_NOTES_DEFAULT,
            show_seabed_features: SHOW_SEABED_FEATURES_DEFAULT,
            show_data_accuracy_notes: SHOW_DATA_ACCURACY_NOTES_DEFAULT,
            show_boem_blocks: SHOW_BOEM_BLOCKS_DEFAULT,
            show_usace_survey: SHOW_USACE_SURVEY_DEFAULT,
            overlay_inspect: OVERLAY_INSPECT_DEFAULT,
            boundary_style: BOUNDARY_STYLE_DEFAULT.to_string(),
            point_symbol_style: POINT_SYMBOL_STYLE_DEFAULT.to_string(),
            show_tide_stations: SHOW_TIDE_STATIONS_DEFAULT,
            show_current_stations: SHOW_CURRENT_STATIONS_DEFAULT,
            tide_current_source: TIDE_CURRENT_SOURCE_DEFAULT.to_string(),
            alerts_enabled: true,
            alert_provider_switch: true,
            alert_link_loss: true,
            alert_link_restore: false,
            tray_enabled: true,
            close_to_tray: false,
            start_minimized: false,
            launch_on_startup: true,
            updated_epoch_secs: 0,
        }
    }
}

impl AppSettings {
    /// `settings.json` inside the platform app-data directory.
    pub fn settings_file_path(dir: &Path) -> PathBuf {
        dir.join(SETTINGS_FILE_NAME)
    }

    /// Reads the persisted record, falling back to defaults when the file is absent,
    /// unreadable or corrupt.
    ///
    /// Rule 8: every non-nominal outcome is recorded.  The fallback keeps the app usable, but a
    /// silent one turns "my preferences reset themselves" into an undiagnosable support call.
    /// `log` records are no-ops until the log plugin's logger is installed, so this stays safe
    /// during the very first setup pass.
    pub fn load(dir: &Path) -> Self {
        let path = Self::settings_file_path(dir);
        match fs::read_to_string(&path) {
            Ok(content) => match serde_json::from_str::<AppSettings>(&content) {
                Ok(settings) => {
                    log::debug!("settings loaded from {}", path.display());
                    return settings.normalized();
                }
                Err(err) => log::warn!(
                    "settings file {} is not valid JSON ({err}) - using defaults",
                    path.display()
                ),
            },
            // Absent is the normal first run; anything else is worth recording.
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                log::debug!("no settings file yet at {} - using defaults", path.display())
            }
            Err(err) => log::warn!(
                "settings file {} could not be read ({err}) - using defaults",
                path.display()
            ),
        }
        Self::default()
    }

    /// Clamps ranges and rejects unknown identifiers, so the front end can trust the payload it
    /// receives back from `apply_settings`.
    pub fn normalized(mut self) -> Self {
        if !CHART_SCHEMES.contains(&self.chart_scheme.as_str()) {
            self.chart_scheme = "day".to_string();
        }
        // A non-finite brightness is Full, never black; Night is already the dimmest S-52 table so
        // its dimmer is the no-op {1,1} and locks at Full.
        if !self.chart_brightness.is_finite() {
            self.chart_brightness = BRIGHTNESS_MAX;
        }
        self.chart_brightness = self
            .chart_brightness
            .clamp(BRIGHTNESS_MIN, BRIGHTNESS_MAX);
        if self.chart_scheme == "night" {
            self.chart_brightness = BRIGHTNESS_MAX;
        }
        self.chart_stale_after_days = self
            .chart_stale_after_days
            .clamp(STALE_DAYS_MIN, STALE_DAYS_MAX);
        self.vrm_ebl_max_count = self
            .vrm_ebl_max_count
            .clamp(VRM_EBL_MAX_COUNT_MIN, VRM_EBL_MAX_COUNT_MAX);
        // An unknown unit identifier falls back to the first entry (the chart's own convention:
        // nm / m / kt).  The reserved placeholders follow the same rule, so a future reader can
        // trust every identifier it finds; `meteorology_units` is the legacy free-text slot and is
        // carried through untouched because it has no vocabulary.
        normalize_choice(&mut self.units_distance, &DISTANCE_UNITS);
        normalize_choice(&mut self.units_depth, &DEPTH_UNITS);
        normalize_choice(&mut self.units_speed, &SPEED_UNITS);
        normalize_choice(&mut self.units_height, &HEIGHT_UNITS);
        normalize_choice(&mut self.units_wind_speed, &WIND_SPEED_UNITS);
        normalize_choice(&mut self.units_temperature, &TEMPERATURE_UNITS);
        normalize_choice(&mut self.units_pressure, &PRESSURE_UNITS);
        normalize_choice(&mut self.units_fuel, &FUEL_UNITS);
        normalize_choice(&mut self.position_format, &POSITION_FORMATS);
        normalize_choice(&mut self.date_format, &DATE_FORMATS);
        normalize_choice(&mut self.time_format, &TIME_FORMATS);
        normalize_choice(&mut self.bearing_mode, &BEARING_MODES);
        normalize_choice(&mut self.sailing_calc, &SAILING_CALCS);
        normalize_choice(&mut self.time_zone, &TIME_ZONES);
        // Display category / depth shading / contours: an unknown identifier or shade count falls
        // back to the default (Other, four shades), each threshold clamps into the accepted range,
        // and shallow <= safety <= deep is enforced so the style's `step` stops are never inverted.
        if !DISPLAY_CATEGORIES.contains(&self.display_category.as_str()) {
            self.display_category = DISPLAY_CATEGORY_DEFAULT.to_string();
        }
        if !DEPTH_SHADES.contains(&self.depth_shades) {
            self.depth_shades = DEPTH_SHADES_DEFAULT;
        }
        self.shallow_contour = clamp_contour(self.shallow_contour, CONTOUR_DEFAULTS[0]);
        self.safety_contour = clamp_contour(self.safety_contour, CONTOUR_DEFAULTS[1]);
        self.deep_contour = clamp_contour(self.deep_contour, CONTOUR_DEFAULTS[2]);
        if self.safety_contour < self.shallow_contour {
            self.safety_contour = self.shallow_contour;
        }
        if self.deep_contour < self.safety_contour {
            self.deep_contour = self.safety_contour;
        }
        // Mariner toggles: the bools need no validation (serde defaults them); the two vocabulary
        // strings fall back to the default on an unknown identifier.
        if !BOUNDARY_STYLES.contains(&self.boundary_style.as_str()) {
            self.boundary_style = BOUNDARY_STYLE_DEFAULT.to_string();
        }
        if !POINT_SYMBOL_STYLES.contains(&self.point_symbol_style.as_str()) {
            self.point_symbol_style = POINT_SYMBOL_STYLE_DEFAULT.to_string();
        }
        // Tide / current feed: an unknown identifier falls back to `none` (no feed configured).
        // The two station switches are bools and need no validation — they persist as stubs.
        if !TIDE_CURRENT_SOURCES.contains(&self.tide_current_source.as_str()) {
            self.tide_current_source = TIDE_CURRENT_SOURCE_DEFAULT.to_string();
        }
        // The UI theme follows the chart scheme (Day → light, Dusk/Night → dark), so the two
        // persisted fields cannot disagree: dashboard, Settings window and native chrome follow
        // one control.
        self.theme = theme_for_scheme(&self.chart_scheme).to_string();
        // A hidden window is only reachable through the tray, so the two flags must stay
        // coherent: no tray icon means no start-hidden launch.
        if !self.tray_enabled {
            self.start_minimized = false;
        }
        self
    }

    /// Stamps the save time (i64 epoch seconds, Rule 3).
    pub fn stamped(mut self) -> Self {
        self.updated_epoch_secs = get_current_epoch_secs();
        self
    }

    /// Persists to `settings.json`, creating the app data directory when needed.
    ///
    /// Rule 8: a failed write is *recorded*, never swallowed.  The previous revision discarded
    /// every `Result` here, so a full disk or a permission change silently lost the preference
    /// change and the UI reported success.
    pub fn save(&self, dir: &Path) {
        let path = Self::settings_file_path(dir);
        let content = match serde_json::to_string_pretty(self) {
            Ok(content) => content,
            Err(err) => {
                log::error!("settings could not be serialized ({err})");
                return;
            }
        };
        if let Err(err) = fs::create_dir_all(dir) {
            log::error!(
                "settings directory {} could not be created ({err})",
                dir.display()
            );
            return;
        }
        match fs::write(&path, content) {
            Ok(()) => log::debug!("settings written to {}", path.display()),
            Err(err) => log::error!("settings file {} could not be written ({err})", path.display()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn legacy_settings_without_chart_fields_deserialize_to_day_full() {
        let parsed: AppSettings =
            serde_json::from_str(r#"{"theme":"dark","alerts_enabled":false}"#)
                .expect("a legacy settings.json still parses");
        let normalized = parsed.normalized();
        assert_eq!(normalized.chart_scheme, "day");
        assert_eq!(normalized.chart_brightness, BRIGHTNESS_MAX);
        assert_eq!(normalized.theme, "light");
        assert!(!normalized.alerts_enabled);
    }

    #[test]
    fn an_unknown_chart_scheme_falls_back_to_day() {
        let settings = AppSettings {
            chart_scheme: "twilight".to_string(),
            ..AppSettings::default()
        }
        .normalized();
        assert_eq!(settings.chart_scheme, "day");
        assert_eq!(settings.theme, "light");
    }

    #[test]
    fn chart_brightness_clamps_to_the_floor_and_ceiling() {
        let low = AppSettings {
            chart_scheme: "dusk".to_string(),
            chart_brightness: 0.01,
            ..AppSettings::default()
        }
        .normalized();
        assert_eq!(low.chart_brightness, BRIGHTNESS_MIN);
        assert_eq!(low.theme, "dark");
        let high = AppSettings {
            chart_scheme: "dusk".to_string(),
            chart_brightness: 4.0,
            ..AppSettings::default()
        }
        .normalized();
        assert_eq!(high.chart_brightness, BRIGHTNESS_MAX);
        let nan = AppSettings {
            chart_brightness: f64::NAN,
            ..AppSettings::default()
        }
        .normalized();
        assert_eq!(nan.chart_brightness, BRIGHTNESS_MAX);
    }

    #[test]
    fn night_locks_brightness_at_full_and_derives_dark_theme() {
        let settings = AppSettings {
            chart_scheme: "night".to_string(),
            chart_brightness: 0.5,
            ..AppSettings::default()
        }
        .normalized();
        assert_eq!(settings.chart_brightness, BRIGHTNESS_MAX);
        assert_eq!(settings.theme, "dark");
    }

    #[test]
    fn theme_for_scheme_maps_day_light_and_dusk_night_dark() {
        assert_eq!(theme_for_scheme("day"), "light");
        assert_eq!(theme_for_scheme("dusk"), "dark");
        assert_eq!(theme_for_scheme("night"), "dark");
    }

    #[test]
    fn legacy_settings_get_the_default_staleness_threshold() {
        let parsed: AppSettings = serde_json::from_str(r#"{"theme":"dark"}"#).expect("legacy JSON");
        assert_eq!(parsed.chart_stale_after_days, STALE_DAYS_DEFAULT);
    }

    #[test]
    fn legacy_settings_show_the_zoom_buttons_by_default() {
        let parsed: AppSettings = serde_json::from_str(r#"{"theme":"dark"}"#).expect("legacy JSON");
        assert!(parsed.chart_zoom_controls, "a legacy settings.json shows the zoom buttons");
        assert!(AppSettings::default().chart_zoom_controls);
        let hidden = AppSettings {
            chart_zoom_controls: false,
            ..AppSettings::default()
        }
        .normalized();
        assert!(!hidden.chart_zoom_controls, "an explicit off stays off");
    }

    #[test]
    fn legacy_settings_get_the_default_vrm_ebl_cap() {
        let parsed: AppSettings = serde_json::from_str(r#"{"theme":"dark"}"#).expect("legacy JSON");
        assert_eq!(parsed.vrm_ebl_max_count, VRM_EBL_MAX_COUNT_DEFAULT);
        assert_eq!(AppSettings::default().vrm_ebl_max_count, 2);
    }

    #[test]
    fn vrm_ebl_max_count_clamps_into_the_accepted_range() {
        let low = AppSettings {
            vrm_ebl_max_count: -3,
            ..AppSettings::default()
        }
        .normalized();
        assert_eq!(low.vrm_ebl_max_count, VRM_EBL_MAX_COUNT_MIN);
        let high = AppSettings {
            vrm_ebl_max_count: 99,
            ..AppSettings::default()
        }
        .normalized();
        assert_eq!(high.vrm_ebl_max_count, VRM_EBL_MAX_COUNT_MAX);
        let kept = AppSettings {
            vrm_ebl_max_count: 5,
            ..AppSettings::default()
        }
        .normalized();
        assert_eq!(kept.vrm_ebl_max_count, 5);
    }

    #[test]
    fn chart_staleness_threshold_clamps_and_zero_disables() {
        let low = AppSettings {
            chart_stale_after_days: -5,
            ..AppSettings::default()
        }
        .normalized();
        assert_eq!(low.chart_stale_after_days, STALE_DAYS_MIN);
        let high = AppSettings {
            chart_stale_after_days: 999_999,
            ..AppSettings::default()
        }
        .normalized();
        assert_eq!(high.chart_stale_after_days, STALE_DAYS_MAX);
        let off = AppSettings {
            chart_stale_after_days: 0,
            ..AppSettings::default()
        }
        .normalized();
        assert_eq!(off.chart_stale_after_days, 0, "0 disables the stale flag");
    }

    #[test]
    fn chart_conversion_auto_is_manual_by_default_and_round_trips() {
        assert!(
            !AppSettings::default().chart_conversion_auto,
            "conversion starts manual/visible-log during bring-up"
        );
        let legacy: AppSettings =
            serde_json::from_str(r#"{"theme":"dark"}"#).expect("legacy JSON");
        assert!(!legacy.chart_conversion_auto);
        let auto: AppSettings =
            serde_json::from_str(r#"{"chart_conversion_auto":true}"#).expect("auto JSON");
        assert!(auto.normalized().chart_conversion_auto);
    }

    #[test]
    fn legacy_settings_get_the_default_mariner_units() {
        let parsed: AppSettings =
            serde_json::from_str(r#"{"theme":"dark"}"#).expect("legacy settings.json parses");
        assert_eq!(parsed.units_distance, "nm");
        assert_eq!(parsed.units_depth, "m");
        assert_eq!(parsed.units_speed, "kt");
        assert!(!parsed.round_soundings, "soundings are not rounded by default");
        assert_eq!(parsed.meteorology_units, METEOROLOGY_UNITS_PLACEHOLDER);
        let defaults = AppSettings::default();
        assert_eq!(defaults.units_distance, "nm");
        assert_eq!(defaults.units_depth, "m");
        assert_eq!(defaults.units_speed, "kt");
        assert!(!defaults.round_soundings);
        assert_eq!(defaults.meteorology_units, "");
    }

    #[test]
    fn unknown_unit_identifiers_fall_back_to_the_chart_convention() {
        let settings = AppSettings {
            units_distance: "miles".to_string(),
            units_depth: "fathom".to_string(),
            units_speed: "mph".to_string(),
            round_soundings: true,
            meteorology_units: "knots-and-degrees".to_string(),
            ..AppSettings::default()
        }
        .normalized();
        assert_eq!(settings.units_distance, "nm");
        assert_eq!(settings.units_depth, "m");
        assert_eq!(settings.units_speed, "kt");
        // A preference that was explicitly set stays set — normalization only rejects bad keys.
        assert!(settings.round_soundings);
        // The meteorology slot is a placeholder: no vocabulary exists, so it is carried through.
        assert_eq!(settings.meteorology_units, "knots-and-degrees");
    }

    #[test]
    fn mariner_units_round_trip_and_survive_an_older_record() {
        let chosen = AppSettings {
            units_distance: "km".to_string(),
            units_depth: "ft".to_string(),
            units_speed: "kmh".to_string(),
            round_soundings: true,
            ..AppSettings::default()
        }
        .normalized();
        assert_eq!(chosen.units_distance, "km");
        assert_eq!(chosen.units_depth, "ft");
        assert_eq!(chosen.units_speed, "kmh");
        assert!(chosen.round_soundings);

        let json = serde_json::to_string(&chosen).expect("settings serialize");
        let reparsed: AppSettings = serde_json::from_str(&json).expect("settings reparse");
        assert_eq!(reparsed.units_distance, "km");
        assert_eq!(reparsed.units_depth, "ft");
        assert_eq!(reparsed.units_speed, "kmh");
        assert!(reparsed.round_soundings);

        // A record written before the units fields existed keeps the chosen values it does carry.
        let partial: AppSettings =
            serde_json::from_str(r#"{"units_depth":"ft"}"#).expect("partial JSON");
        let partial = partial.normalized();
        assert_eq!(partial.units_depth, "ft");
        assert_eq!(partial.units_distance, "nm");
        assert_eq!(partial.units_speed, "kt");
        assert!(!partial.round_soundings);
    }

    #[test]
    fn legacy_settings_get_the_default_s52_preset() {
        let parsed: AppSettings =
            serde_json::from_str(r#"{"theme":"dark"}"#).expect("legacy settings.json parses");
        assert_eq!(parsed.display_category, "display_other");
        assert_eq!(parsed.depth_shades, 4);
        assert_eq!(parsed.shallow_contour, 5.0);
        assert_eq!(parsed.safety_contour, 10.0);
        assert_eq!(parsed.deep_contour, 30.0);
        let defaults = AppSettings::default();
        assert_eq!(defaults.display_category, DISPLAY_CATEGORY_DEFAULT);
        assert_eq!(defaults.depth_shades, DEPTH_SHADES_DEFAULT);
        assert_eq!(
            [
                defaults.shallow_contour,
                defaults.safety_contour,
                defaults.deep_contour
            ],
            CONTOUR_DEFAULTS
        );
    }

    #[test]
    fn an_unknown_display_category_or_shade_count_falls_back_to_the_default() {
        let settings = AppSettings {
            display_category: "display_custom".to_string(),
            depth_shades: 3,
            ..AppSettings::default()
        }
        .normalized();
        assert_eq!(settings.display_category, "display_other");
        assert_eq!(settings.depth_shades, 4);

        for category in ["display_base", "display_standard", "display_other"] {
            let chosen = AppSettings {
                display_category: category.to_string(),
                depth_shades: 2,
                ..AppSettings::default()
            }
            .normalized();
            assert_eq!(chosen.display_category, category);
            assert_eq!(chosen.depth_shades, 2);
        }
    }

    #[test]
    fn contour_thresholds_clamp_and_keep_shallow_safety_deep_order() {
        let clamped = AppSettings {
            shallow_contour: -12.5,
            safety_contour: 9999.0,
            deep_contour: f64::NAN,
            ..AppSettings::default()
        }
        .normalized();
        assert_eq!(clamped.shallow_contour, CONTOUR_MIN_METRES);
        assert_eq!(clamped.safety_contour, CONTOUR_MAX_METRES);
        // A NaN deep contour takes its default and is then raised to the safety contour.
        assert_eq!(clamped.deep_contour, CONTOUR_MAX_METRES);

        // An inverted pair is repaired by raising the later threshold, never by lowering the first.
        let inverted = AppSettings {
            shallow_contour: 20.0,
            safety_contour: 10.0,
            deep_contour: 5.0,
            ..AppSettings::default()
        }
        .normalized();
        assert_eq!(
            [
                inverted.shallow_contour,
                inverted.safety_contour,
                inverted.deep_contour
            ],
            [20.0, 20.0, 20.0]
        );

        // A chosen, ordered set round-trips through the persisted record.
        let chosen = AppSettings {
            display_category: "display_standard".to_string(),
            depth_shades: 2,
            shallow_contour: 2.0,
            safety_contour: 15.5,
            deep_contour: 50.0,
            ..AppSettings::default()
        }
        .normalized();
        let json = serde_json::to_string(&chosen).expect("settings serialize");
        let reparsed: AppSettings = serde_json::from_str(&json).expect("settings reparse");
        assert_eq!(reparsed.display_category, "display_standard");
        assert_eq!(reparsed.depth_shades, 2);
        assert_eq!(reparsed.shallow_contour, 2.0);
        assert_eq!(reparsed.safety_contour, 15.5);
        assert_eq!(reparsed.deep_contour, 50.0);
    }

    #[test]
    fn legacy_settings_get_the_default_mariner_toggles() {
        let parsed: AppSettings =
            serde_json::from_str(r#"{"theme":"dark"}"#).expect("legacy settings.json parses");
        assert!(parsed.show_pipelines, "pipelines are shown by default");
        assert!(parsed.show_cables, "cables are shown by default");
        assert!(
            !parsed.show_full_sector_lines,
            "full sector lines are opt-in (a documented no-op today)"
        );
        assert!(parsed.text_names);
        assert!(parsed.show_light_descriptions);
        assert!(parsed.text_other);
        assert!(parsed.show_overscale, "the overscale notice is on by default");
        assert_eq!(parsed.boundary_style, "plain");
        assert_eq!(parsed.point_symbol_style, "simplified");
        let defaults = AppSettings::default();
        assert!(defaults.show_pipelines && defaults.show_cables && defaults.show_overscale);
        assert!(!defaults.show_full_sector_lines);
        assert_eq!(defaults.boundary_style, BOUNDARY_STYLE_DEFAULT);
        assert_eq!(defaults.point_symbol_style, POINT_SYMBOL_STYLE_DEFAULT);
    }

    #[test]
    fn unknown_boundary_or_point_symbol_styles_fall_back_to_the_default() {
        let settings = AppSettings {
            boundary_style: "ornate".to_string(),
            point_symbol_style: "engraved".to_string(),
            ..AppSettings::default()
        }
        .normalized();
        assert_eq!(settings.boundary_style, "plain");
        assert_eq!(settings.point_symbol_style, "simplified");
        for style in BOUNDARY_STYLES {
            let chosen = AppSettings {
                boundary_style: style.to_string(),
                ..AppSettings::default()
            }
            .normalized();
            assert_eq!(chosen.boundary_style, style);
        }
        for style in POINT_SYMBOL_STYLES {
            let chosen = AppSettings {
                point_symbol_style: style.to_string(),
                ..AppSettings::default()
            }
            .normalized();
            assert_eq!(chosen.point_symbol_style, style);
        }
    }

    #[test]
    fn mariner_toggles_round_trip_and_keep_their_booleans() {
        let chosen = AppSettings {
            show_pipelines: false,
            show_cables: false,
            show_full_sector_lines: true,
            text_names: false,
            show_light_descriptions: false,
            text_other: false,
            show_overscale: false,
            boundary_style: "symbolized".to_string(),
            point_symbol_style: "paper_chart".to_string(),
            ..AppSettings::default()
        }
        .normalized();
        let json = serde_json::to_string(&chosen).expect("settings serialize");
        let reparsed: AppSettings = serde_json::from_str(&json).expect("settings reparse");
        let reparsed = reparsed.normalized();
        assert!(!reparsed.show_pipelines);
        assert!(!reparsed.show_cables);
        assert!(reparsed.show_full_sector_lines);
        assert!(!reparsed.text_names);
        assert!(!reparsed.show_light_descriptions);
        assert!(!reparsed.text_other);
        assert!(!reparsed.show_overscale);
        assert_eq!(reparsed.boundary_style, "symbolized");
        assert_eq!(reparsed.point_symbol_style, "paper_chart");
    }

    #[test]
    fn legacy_settings_keep_the_fairway_highlight_and_base_utilities_off() {
        // An older settings.json predates both fields: serde's container default must give the
        // documented off state instead of failing the load or inventing an on state.
        let parsed: AppSettings =
            serde_json::from_str(r#"{"theme":"dark"}"#).expect("legacy settings.json parses");
        assert!(
            !parsed.highlight_safety_fairways,
            "the safety-fairway highlight is opt-in"
        );
        assert!(
            !parsed.allow_base_utilities,
            "Display Base keeps the measured utility hide-list by default"
        );
        let defaults = AppSettings::default();
        assert!(!defaults.highlight_safety_fairways);
        assert!(!defaults.allow_base_utilities);
        assert_eq!(
            defaults.highlight_safety_fairways, HIGHLIGHT_SAFETY_FAIRWAYS_DEFAULT,
            "the default mirrors the constant the front end's preset reads"
        );
        assert_eq!(
            defaults.allow_base_utilities, ALLOW_BASE_UTILITIES_DEFAULT,
            "the default mirrors the constant the front end's preset reads"
        );
    }

    #[test]
    fn fairway_highlight_and_base_utilities_round_trip() {
        let chosen = AppSettings {
            highlight_safety_fairways: true,
            allow_base_utilities: true,
            ..AppSettings::default()
        }
        .normalized();
        assert!(
            chosen.highlight_safety_fairways && chosen.allow_base_utilities,
            "normalisation leaves both switches as chosen"
        );
        let json = serde_json::to_string(&chosen).expect("settings serialize");
        let reparsed: AppSettings = serde_json::from_str(&json).expect("settings reparse");
        assert!(reparsed.highlight_safety_fairways);
        assert!(reparsed.allow_base_utilities);
        // Both off again round-trips too — the fields are not forced on by normalisation.
        let off = AppSettings {
            highlight_safety_fairways: false,
            allow_base_utilities: false,
            ..AppSettings::default()
        }
        .normalized();
        let off_json = serde_json::to_string(&off).expect("settings serialize");
        let off_reparsed: AppSettings = serde_json::from_str(&off_json).expect("settings reparse");
        assert!(!off_reparsed.highlight_safety_fairways);
        assert!(!off_reparsed.allow_base_utilities);
    }

    #[test]
    fn legacy_settings_show_every_remaining_feature_and_text_group_and_no_tide_feed() {
        // An older settings.json predates the remaining feature toggles, the important text group
        // and the tide / current stubs: serde's container default must give "shown" for the former
        // and "off / none" for the stubs.
        let parsed: AppSettings =
            serde_json::from_str(r#"{"theme":"dark"}"#).expect("legacy settings.json parses");
        for (name, value) in [
            ("show_maritime_boundaries", parsed.show_maritime_boundaries),
            ("show_restricted_areas", parsed.show_restricted_areas),
            ("show_cautionary_notes", parsed.show_cautionary_notes),
            ("show_seabed_features", parsed.show_seabed_features),
            ("show_data_accuracy_notes", parsed.show_data_accuracy_notes),
            ("text_important", parsed.text_important),
        ] {
            assert!(value, "{name} must default to shown for a legacy record");
        }
        assert!(!parsed.show_tide_stations, "the tide stub is off by default");
        assert!(
            !parsed.show_current_stations,
            "the current stub is off by default"
        );
        assert_eq!(parsed.tide_current_source, TIDE_CURRENT_SOURCE_DEFAULT);
        assert_eq!(parsed.tide_current_source, "none");

        let defaults = AppSettings::default();
        for (name, value) in [
            ("show_maritime_boundaries", defaults.show_maritime_boundaries),
            ("show_restricted_areas", defaults.show_restricted_areas),
            ("show_cautionary_notes", defaults.show_cautionary_notes),
            ("show_seabed_features", defaults.show_seabed_features),
            ("show_data_accuracy_notes", defaults.show_data_accuracy_notes),
            ("text_important", defaults.text_important),
        ] {
            assert!(value, "{name} default must be the documented `true`");
        }
        assert!(!defaults.show_tide_stations && !defaults.show_current_stations);
        assert_eq!(defaults.tide_current_source, TIDE_CURRENT_SOURCE_DEFAULT);
    }

    #[test]
    fn unknown_tide_source_falls_back_to_none_and_the_remaining_toggles_round_trip() {
        let unknown = AppSettings {
            tide_current_source: "grib-magic".to_string(),
            ..AppSettings::default()
        }
        .normalized();
        assert_eq!(unknown.tide_current_source, "none");
        for source in TIDE_CURRENT_SOURCES {
            let chosen = AppSettings {
                tide_current_source: source.to_string(),
                ..AppSettings::default()
            }
            .normalized();
            assert_eq!(chosen.tide_current_source, source);
        }

        // The switches and the valid source survive serialize → parse.
        let chosen = AppSettings {
            show_maritime_boundaries: false,
            show_restricted_areas: false,
            show_cautionary_notes: false,
            show_seabed_features: false,
            show_data_accuracy_notes: false,
            text_important: false,
            show_tide_stations: true,
            show_current_stations: true,
            tide_current_source: "local-file".to_string(),
            ..AppSettings::default()
        }
        .normalized();
        let json = serde_json::to_string(&chosen).expect("settings serialize");
        let reparsed: AppSettings = serde_json::from_str(&json).expect("settings reparse");
        assert!(!reparsed.show_maritime_boundaries);
        assert!(!reparsed.show_restricted_areas);
        assert!(!reparsed.show_cautionary_notes);
        assert!(!reparsed.show_seabed_features);
        assert!(!reparsed.show_data_accuracy_notes);
        assert!(!reparsed.text_important);
        assert!(reparsed.show_tide_stations);
        assert!(reparsed.show_current_stations);
        assert_eq!(reparsed.tide_current_source, "local-file");
    }

    #[test]
    fn legacy_settings_get_the_default_units_and_placeholders() {
        // An older settings.json predates the reserved units / navigation fields: serde's
        // container default must give each placeholder its vocabulary's first entry, and the
        // active units their documented defaults.
        let parsed: AppSettings =
            serde_json::from_str(r#"{"theme":"dark"}"#).expect("legacy settings.json parses");
        assert_eq!(parsed.units_distance, "nm");
        assert_eq!(parsed.units_depth, "m");
        assert_eq!(parsed.units_speed, "kt");
        assert!(!parsed.round_soundings);
        for (name, value, expected) in [
            ("units_height", &parsed.units_height, "m"),
            ("units_wind_speed", &parsed.units_wind_speed, "kt"),
            ("units_temperature", &parsed.units_temperature, "c"),
            ("units_pressure", &parsed.units_pressure, "hpa"),
            ("units_fuel", &parsed.units_fuel, "l"),
            ("position_format", &parsed.position_format, "ddm"),
            ("date_format", &parsed.date_format, "iso"),
            ("time_format", &parsed.time_format, "24h"),
            ("bearing_mode", &parsed.bearing_mode, "true"),
            ("sailing_calc", &parsed.sailing_calc, "rhumb"),
            ("time_zone", &parsed.time_zone, "local"),
        ] {
            assert_eq!(value, expected, "{name} must default to its first vocabulary entry");
        }
        assert_eq!(parsed.meteorology_units, METEOROLOGY_UNITS_PLACEHOLDER);

        // `AppSettings::default()` agrees with the legacy parse — the offline preview and a
        // first-run backend render the same record.
        let defaults = AppSettings::default();
        assert_eq!(defaults.units_distance, parsed.units_distance);
        assert_eq!(defaults.units_height, parsed.units_height);
        assert_eq!(defaults.units_wind_speed, parsed.units_wind_speed);
        assert_eq!(defaults.units_temperature, parsed.units_temperature);
        assert_eq!(defaults.units_pressure, parsed.units_pressure);
        assert_eq!(defaults.units_fuel, parsed.units_fuel);
        assert_eq!(defaults.position_format, parsed.position_format);
        assert_eq!(defaults.date_format, parsed.date_format);
        assert_eq!(defaults.time_format, parsed.time_format);
        assert_eq!(defaults.bearing_mode, parsed.bearing_mode);
        assert_eq!(defaults.sailing_calc, parsed.sailing_calc);
        assert_eq!(defaults.time_zone, parsed.time_zone);
        assert_eq!(defaults.meteorology_units, parsed.meteorology_units);
    }

    #[test]
    fn unknown_unit_identifiers_fall_back_to_their_first_entry() {
        // One bogus value per vocabulary: `normalized()` answers the first entry, never the typo.
        let bogus = AppSettings {
            units_distance: "furlong".to_string(),
            units_depth: "cubit".to_string(),
            units_speed: "warp".to_string(),
            units_height: "hands".to_string(),
            units_wind_speed: "beaufort".to_string(),
            units_temperature: "kelvin".to_string(),
            units_pressure: "torr".to_string(),
            units_fuel: "barrels".to_string(),
            position_format: "utm".to_string(),
            date_format: "epoch".to_string(),
            time_format: "binary".to_string(),
            bearing_mode: "grid".to_string(),
            sailing_calc: "loxodrome".to_string(),
            time_zone: "martian".to_string(),
            // The legacy free-text slot has no vocabulary and is carried through untouched.
            meteorology_units: "whatever the operator typed".to_string(),
            ..AppSettings::default()
        }
        .normalized();
        assert_eq!(bogus.units_distance, DISTANCE_UNITS[0]);
        assert_eq!(bogus.units_depth, DEPTH_UNITS[0]);
        assert_eq!(bogus.units_speed, SPEED_UNITS[0]);
        assert_eq!(bogus.units_height, HEIGHT_UNITS[0]);
        assert_eq!(bogus.units_wind_speed, WIND_SPEED_UNITS[0]);
        assert_eq!(bogus.units_temperature, TEMPERATURE_UNITS[0]);
        assert_eq!(bogus.units_pressure, PRESSURE_UNITS[0]);
        assert_eq!(bogus.units_fuel, FUEL_UNITS[0]);
        assert_eq!(bogus.position_format, POSITION_FORMATS[0]);
        assert_eq!(bogus.date_format, DATE_FORMATS[0]);
        assert_eq!(bogus.time_format, TIME_FORMATS[0]);
        assert_eq!(bogus.bearing_mode, BEARING_MODES[0]);
        assert_eq!(bogus.sailing_calc, SAILING_CALCS[0]);
        assert_eq!(bogus.time_zone, TIME_ZONES[0]);
        assert_eq!(bogus.meteorology_units, "whatever the operator typed");

        // Every accepted identifier survives `normalized()` — the vocabulary is the contract.
        for value in WIND_SPEED_UNITS {
            let chosen = AppSettings {
                units_wind_speed: value.to_string(),
                ..AppSettings::default()
            }
            .normalized();
            assert_eq!(chosen.units_wind_speed, value);
        }
        for value in POSITION_FORMATS {
            let chosen = AppSettings {
                position_format: value.to_string(),
                ..AppSettings::default()
            }
            .normalized();
            assert_eq!(chosen.position_format, value);
        }
        for value in TEMPERATURE_UNITS {
            let chosen = AppSettings {
                units_temperature: value.to_string(),
                ..AppSettings::default()
            }
            .normalized();
            assert_eq!(chosen.units_temperature, value);
        }
        for value in PRESSURE_UNITS {
            let chosen = AppSettings {
                units_pressure: value.to_string(),
                ..AppSettings::default()
            }
            .normalized();
            assert_eq!(chosen.units_pressure, value);
        }
        for value in SAILING_CALCS {
            let chosen = AppSettings {
                sailing_calc: value.to_string(),
                ..AppSettings::default()
            }
            .normalized();
            assert_eq!(chosen.sailing_calc, value);
        }
        for value in TIME_ZONES {
            let chosen = AppSettings {
                time_zone: value.to_string(),
                ..AppSettings::default()
            }
            .normalized();
            assert_eq!(chosen.time_zone, value);
        }
    }

    #[test]
    fn units_and_navigation_placeholders_round_trip() {
        // Non-default, valid identifiers for all ten placeholders survive serialize → parse.
        let chosen = AppSettings {
            units_distance: "km".to_string(),
            units_depth: "ft".to_string(),
            units_speed: "kmh".to_string(),
            round_soundings: true,
            units_height: "ft".to_string(),
            units_wind_speed: "mps".to_string(),
            units_temperature: "f".to_string(),
            units_pressure: "inhg".to_string(),
            units_fuel: "gal".to_string(),
            position_format: "dms".to_string(),
            date_format: "locale".to_string(),
            time_format: "12h".to_string(),
            bearing_mode: "magnetic".to_string(),
            sailing_calc: "great_circle".to_string(),
            time_zone: "utc".to_string(),
            ..AppSettings::default()
        }
        .normalized();
        let json = serde_json::to_string(&chosen).expect("settings serialize");
        let reparsed: AppSettings = serde_json::from_str(&json).expect("settings reparse");
        assert_eq!(reparsed.units_distance, "km");
        assert_eq!(reparsed.units_depth, "ft");
        assert_eq!(reparsed.units_speed, "kmh");
        assert!(reparsed.round_soundings);
        assert_eq!(reparsed.units_height, "ft");
        assert_eq!(reparsed.units_wind_speed, "mps");
        assert_eq!(reparsed.units_temperature, "f");
        assert_eq!(reparsed.units_pressure, "inhg");
        assert_eq!(reparsed.units_fuel, "gal");
        assert_eq!(reparsed.position_format, "dms");
        assert_eq!(reparsed.date_format, "locale");
        assert_eq!(reparsed.time_format, "12h");
        assert_eq!(reparsed.bearing_mode, "magnetic");
        assert_eq!(reparsed.sailing_calc, "great_circle");
        assert_eq!(reparsed.time_zone, "utc");
    }

    #[test]
    fn specialty_overlay_visibility_defaults_on_and_round_trips() {
        // Both overlay visibility switches are shown-by-default (an overlay that IS installed is
        // drawn unless the operator hides it) and inert in this build: no archive of an overlay
        // kind can be installed yet, so the switches persist and draw nothing.
        let parsed: AppSettings =
            serde_json::from_str(r#"{"theme":"dark"}"#).expect("legacy settings.json parses");
        assert!(parsed.show_boem_blocks, "the BOEM overlay is shown by default");
        assert!(parsed.show_usace_survey, "the USACE overlay is shown by default");
        assert!(!parsed.overlay_inspect, "overlay inspection is off by default");
        let defaults = AppSettings::default();
        assert_eq!(defaults.show_boem_blocks, SHOW_BOEM_BLOCKS_DEFAULT);
        assert_eq!(defaults.show_usace_survey, SHOW_USACE_SURVEY_DEFAULT);
        assert_eq!(defaults.overlay_inspect, OVERLAY_INSPECT_DEFAULT);
        assert!(!OVERLAY_INSPECT_DEFAULT, "the default is off");

        let hidden = AppSettings {
            show_boem_blocks: false,
            show_usace_survey: false,
            overlay_inspect: true,
            ..AppSettings::default()
        }
        .normalized();
        let json = serde_json::to_string(&hidden).expect("settings serialize");
        let reparsed: AppSettings = serde_json::from_str(&json).expect("settings reparse");
        assert!(!reparsed.show_boem_blocks);
        assert!(!reparsed.show_usace_survey);
        assert!(reparsed.overlay_inspect, "the inspection switch round-trips");
    }
}
