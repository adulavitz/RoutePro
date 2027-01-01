/**
 * Shared front-end types — a hand-kept mirror of `src-tauri/src/settings.rs`.
 *
 * `DEFAULT_SETTINGS` must stay identical to `AppSettings::default()` in Rust so the offline
 * preview (bridge absent) renders exactly what a first-run native backend would.
 */

import type { ColorScheme } from "./chartPalette";

export type Theme = "dark" | "light";

/** Distance display unit — mirrors `DISTANCE_UNITS` in `src-tauri/src/settings.rs`. */
export type DistanceUnit = "nm" | "km";

/** Depth / sounding display unit — mirrors `DEPTH_UNITS`.  Chart depths are encoded in metres. */
export type DepthUnit = "m" | "ft";

/** Speed display unit — mirrors `SPEED_UNITS`. */
export type SpeedUnit = "kt" | "kmh";

/* ---- Reserved unit / navigation vocabularies ----------------------------------------------
   Each mirrors a vocabulary in `src-tauri/src/settings.rs`.  Nothing in this build consumes these
   fields yet: they are persisted preferences with a typed default, validated in Rust, and wired
   as interactive controls in the drawer's Units section under "Saved for future readouts". */

/** Reserved: height / elevation unit — mirrors `HEIGHT_UNITS`. */
export type HeightUnit = "m" | "ft";

/** Reserved: wind-speed unit — mirrors `WIND_SPEED_UNITS` (`mps` = metres per second). */
export type WindSpeedUnit = "kt" | "mps" | "kmh";

/** Reserved: temperature unit — mirrors `TEMPERATURE_UNITS`. */
export type TemperatureUnit = "c" | "f";

/** Reserved: pressure unit — mirrors `PRESSURE_UNITS`. */
export type PressureUnit = "hpa" | "inhg";

/** Reserved: fuel-volume unit — mirrors `FUEL_UNITS`. */
export type FuelUnit = "l" | "gal";

/** Reserved: position format — mirrors `POSITION_FORMATS` (`ddm` first: the HUD's own format). */
export type PositionFormat = "ddm" | "dd" | "dms";

/** Reserved: date format — mirrors `DATE_FORMATS`. */
export type DateFormat = "iso" | "locale";

/** Reserved: clock format — mirrors `TIME_FORMATS`. */
export type TimeFormat = "24h" | "12h";

/** Reserved: bearing reference — mirrors `BEARING_MODES`. */
export type BearingMode = "true" | "magnetic";

/** Reserved: sailing calculation — mirrors `SAILING_CALCS`. */
export type SailingCalc = "rhumb" | "great_circle";

/** Reserved: time zone — mirrors `TIME_ZONES` (`local` first: every timestamp prints local time). */
export type TimeZone = "local" | "utc";

/**
 * S-52 display category — mirrors `DISPLAY_CATEGORIES` in `src-tauri/src/settings.rs`.
 * Base is always drawn; Standard adds routeing/areas/chart text; Other adds the remaining detail.
 */
export type DisplayCategory = "display_base" | "display_standard" | "display_other";

/** Shades of water — mirrors `DEPTH_SHADES` (`2` | `4`). */
export type DepthShades = 2 | 4;

/** Boundary symbolisation — mirrors `BOUNDARY_STYLES` (`plain` | `symbolized`). */
export type BoundaryStyle = "plain" | "symbolized";

/** Point-symbol presentation — mirrors `POINT_SYMBOL_STYLES` (`simplified` | `paper_chart`). */
export type PointSymbolStyle = "simplified" | "paper_chart";

/** Tide / current feed source — mirrors `TIDE_CURRENT_SOURCES` in `src-tauri/src/settings.rs`. */
export type TideCurrentSource = "none" | "local-file";

/** The tide / current feed vocabulary; the first entry is the default (`none`). */
export const TIDE_CURRENT_SOURCES: ReadonlyArray<TideCurrentSource> = ["none", "local-file"];

/** Every field the Settings window can change; timestamps are i64 epoch seconds (Rule 3). */
export interface AppSettings {
  /** Derived from `chart_scheme` by Rust `normalized()` — Day → light, Dusk/Night → dark. */
  theme: Theme;
  /** The chart display scheme — drives the chart palette and the UI theme together. */
  chart_scheme: ColorScheme;
  /** Chart dimmer 0.35..1.0; Night locks at 1.0 (mirrors `chartPalette.ts` constants). */
  chart_brightness: number;
  /** Days before a catalog entry is flagged stale; 0 turns the flag off (mirrors Rust STALE_DAYS_*). */
  chart_stale_after_days: number;
  /** Auto-start ENC conversion after a bundle download (false = manual, visible log). */
  chart_conversion_auto: boolean;
  /** Show the bottom-right `+` / `−` zoom buttons on the chart surface (default: visible). */
  chart_zoom_controls: boolean;
  /** Maximum simultaneous Combined VRM/EBL overlays (1..=8, default 2; lowering evicts newest first). */
  vrm_ebl_max_count: number;
  /** Distance display unit (`nm` | `km`) — persisted now, read by the distance readouts. */
  units_distance: DistanceUnit;
  /** Depth / sounding display unit (`m` | `ft`) — the sounding readouts convert from metres. */
  units_depth: DepthUnit;
  /** Speed display unit (`kt` | `kmh`) — persisted now, read by the speed readouts. */
  units_speed: SpeedUnit;
  /** Round sounding depths to whole display units (the chart's own labels follow the same rounding). */
  round_soundings: boolean;
  /** Reserved placeholder (legacy): free-text meteorological slot kept for compatibility — the typed `units_wind_speed` / `units_temperature` / `units_pressure` supersede it; nothing reads it. */
  meteorology_units: string;
  /** Reserved placeholder: height / elevation unit — nothing reads it yet. */
  units_height: HeightUnit;
  /** Reserved placeholder: wind-speed unit — nothing reads it yet. */
  units_wind_speed: WindSpeedUnit;
  /** Reserved placeholder: temperature unit — nothing reads it yet. */
  units_temperature: TemperatureUnit;
  /** Reserved placeholder: pressure unit — nothing reads it yet. */
  units_pressure: PressureUnit;
  /** Reserved placeholder: fuel-volume unit — nothing reads it yet. */
  units_fuel: FuelUnit;
  /** Reserved placeholder: position format (`ddm` | `dd` | `dms`) — nothing reads it yet. */
  position_format: PositionFormat;
  /** Reserved placeholder: date format (`iso` | `locale`) — nothing reads it yet. */
  date_format: DateFormat;
  /** Reserved placeholder: clock format (`24h` | `12h`) — nothing reads it yet. */
  time_format: TimeFormat;
  /** Reserved placeholder: bearing reference (`true` | `magnetic`) — nothing reads it yet. */
  bearing_mode: BearingMode;
  /** Reserved placeholder: sailing calculation (`rhumb` | `great_circle`) — nothing reads it yet. */
  sailing_calc: SailingCalc;
  /** Reserved placeholder: time zone (`local` | `utc`) — nothing reads it yet. */
  time_zone: TimeZone;
  /** S-52 display category (Base is always active; Standard/Other add detail). */
  display_category: DisplayCategory;
  /** Depth shading: 2 or 4 shades of water. */
  depth_shades: DepthShades;
  /** Shallow contour threshold in metres (mirrors Rust `CONTOUR_MIN_METRES`..`CONTOUR_MAX_METRES`). */
  shallow_contour: number;
  /** Safety contour threshold in metres — the mid/deep tint boundary and the highlighted contour. */
  safety_contour: number;
  /** Deep contour threshold in metres — at or below it the water is the sea background. */
  deep_contour: number;
  /** Show the MLT pipeline linework and fills (`PIPSOL` / `PIPARE`; hidden by paint opacity so the inspector still reads them). */
  show_pipelines: boolean;
  /** Show the MLT cable linework (`CBLSUB` / `CBLOHD`). */
  show_cables: boolean;
  /** Extend light-sector arcs to the nominal range — a documented no-op today (arcs are baked). */
  show_full_sector_lines: boolean;
  /** Chart text group: feature and aid names. */
  text_names: boolean;
  /** Chart text group: light descriptions (`Fl G 2.5s`, …). */
  show_light_descriptions: boolean;
  /** Chart text group: other text (seabed nature, dredged-area values, variation, …). */
  text_other: boolean;
  /** Chart text group: important (regulatory / caution / limit) labels — `RESARE`, `CTNARE`, `DMPGRD`, `CTSARE`, `M_NPUB`, … */
  text_important: boolean;
  /** Show the overscale notice when the view is zoomed past the active chart's native `max_zoom`. */
  show_overscale: boolean;
  /** Highlight the safety fairway / TSS classes (`FAIRWY`, `TSSLPT`, `TSSBND`, `TSEZNE`, `DWRTPT`) as a bold dashed regulated-area line. */
  highlight_safety_fairways: boolean;
  /** Admit the utility classes (pipelines, cables) into Display Base, where the measured hide-list drops them by default. */
  allow_base_utilities: boolean;
  /** Show the maritime limit / boundary classes (`ADMARE`, `TESARE`, `COSARE`, `EXEZNE`, `CONZNE`). */
  show_maritime_boundaries: boolean;
  /** Show the regulatory / restricted area classes (`RESARE`, `CTNARE`, `MIPARE`, `DMPGRD`, `CTSARE`). */
  show_restricted_areas: boolean;
  /** Show the measured cautionary-note marks (`M_NPUB` — S-57 "Cautionary Notes"). */
  show_cautionary_notes: boolean;
  /** Show the seabed-feature classes (`SBDARE`, `WEDKLP`, `MARCUL`, `SILTNK`). */
  show_seabed_features: boolean;
  /** Show the data-accuracy / quality classes (`M_QUAL`, `M_SDAT`). */
  show_data_accuracy_notes: boolean;
  /** Show the BOEM lease-block overlay when a `boem-blocks` archive is installed (inert until one is). */
  show_boem_blocks: boolean;
  /** Show the USACE survey overlay when a `usace-survey` archive is installed (inert until one is). */
  show_usace_survey: boolean;
  /**
   * Include installed specialty overlays in click-to-inspect — **off** by default.  The chart's own
   * rows come first and an overlay never shadows the S-57 inspection underneath unless the operator
   * opts in with this switch.
   */
  overlay_inspect: boolean;
  /** Boundary symbolisation: `plain` (as charted) or `symbolized` (dash-dot on the measured `bnd` flag). */
  boundary_style: BoundaryStyle;
  /** Point-symbol presentation — persisted, a documented no-op until a second sprite set exists. */
  point_symbol_style: PointSymbolStyle;
  /** Show tide stations — a persisted stub: no tide feed is wired, so this draws nothing yet. */
  show_tide_stations: boolean;
  /** Show current stations — a persisted stub: no current feed is wired. */
  show_current_stations: boolean;
  /** Tide / current feed source (`none` | `local-file`) — `none` until a local feed exists. */
  tide_current_source: TideCurrentSource;
  alerts_enabled: boolean;
  alert_provider_switch: boolean;
  alert_link_loss: boolean;
  alert_link_restore: boolean;
  tray_enabled: boolean;
  close_to_tray: boolean;
  start_minimized: boolean;
  launch_on_startup: boolean;
  /** Epoch seconds of the last successful save (Rule 3). */
  updated_epoch_secs: number;
}

export const DEFAULT_SETTINGS: AppSettings = {
  // Mirrors `AppSettings::default()` in Rust: Day at Full → light chrome.
  theme: "light",
  chart_scheme: "day",
  chart_brightness: 1,
  chart_stale_after_days: 180,
  chart_conversion_auto: false,
  chart_zoom_controls: true,
  vrm_ebl_max_count: 2,
  units_distance: "nm",
  units_depth: "m",
  units_speed: "kt",
  round_soundings: false,
  meteorology_units: "",
  units_height: "m",
  units_wind_speed: "kt",
  units_temperature: "c",
  units_pressure: "hpa",
  units_fuel: "l",
  position_format: "ddm",
  date_format: "iso",
  time_format: "24h",
  bearing_mode: "true",
  sailing_calc: "rhumb",
  time_zone: "local",
  display_category: "display_other",
  depth_shades: 4,
  shallow_contour: 5,
  safety_contour: 10,
  deep_contour: 30,
  show_pipelines: true,
  show_cables: true,
  show_full_sector_lines: false,
  text_names: true,
  show_light_descriptions: true,
  text_other: true,
  text_important: true,
  show_overscale: true,
  highlight_safety_fairways: false,
  allow_base_utilities: false,
  show_maritime_boundaries: true,
  show_restricted_areas: true,
  show_cautionary_notes: true,
  show_seabed_features: true,
  show_data_accuracy_notes: true,
  show_boem_blocks: true,
  show_usace_survey: true,
  overlay_inspect: false,
  boundary_style: "plain",
  point_symbol_style: "simplified",
  show_tide_stations: false,
  show_current_stations: false,
  tide_current_source: "none",
  alerts_enabled: true,
  alert_provider_switch: true,
  alert_link_loss: true,
  alert_link_restore: false,
  tray_enabled: true,
  close_to_tray: false,
  start_minimized: false,
  launch_on_startup: true,
  updated_epoch_secs: 0,
};

/**
 * The eleven reserved unit / navigation preferences — a `Pick` of `AppSettings`, so the list
 * cannot drift from the record.  Persisted and validated in Rust and wired to controls in the
 * drawer's Units section ("Saved for future readouts"): nothing in this build consumes them yet.
 */
export type UnitPlaceholderSettings = Pick<
  AppSettings,
  | "units_height"
  | "units_wind_speed"
  | "units_temperature"
  | "units_pressure"
  | "units_fuel"
  | "position_format"
  | "date_format"
  | "time_format"
  | "bearing_mode"
  | "sailing_calc"
  | "time_zone"
>;

/**
 * Outcome of one guarded user action — a disk operation, a window request, a
 * support action.
 *
 * Shared rather than redeclared per module: every one of these can fail for a
 * reason the operator has to be told (`reason`), and none of them may report a
 * success it did not observe.  A caller renders `reason`, it never guesses one.
 */
export interface Attempt {
  ok: boolean;
  /** Why it did not complete.  Rendered to the operator; never a silent no-op. */
  reason?: string;
}

/**
 * A QR symbol the front end draws: a square view box and one SVG path covering every dark module.
 *
 * The geometry is composed in Rust (`src-tauri/src/qr.rs`, mirrored by `QrRender` there), so what is
 * drawn and what was encoded cannot disagree — a view never does coordinate arithmetic.
 */
export interface QrRender {
  /** Modules per side — the SVG `viewBox` is `0 0 size size`. */
  size: number;
  /** SVG path data; every dark module is a 1x1 rectangle merged into horizontal runs. */
  path: string;
}

/* ------------------------------------------------------------------ units -- */
/* Mirrors of `src-tauri/src/units_api.rs`, snake_case field for field (Rule 11).  The conversion
   arithmetic stays in `src-tauri/src/units.rs`; nothing here computes a factor. */

/** One selectable unit — mirror of `UnitOption` in `src-tauri/src/units_api.rs`. */
export interface UnitOption {
  /** Canonical identifier a conversion is asked for. */
  id: string;
  /** Printed form; the backend falls back to `id` when a definition carries no symbol. */
  symbol: string;
  /** True for a unit registered at runtime (it lives in the `custom_units` table). */
  custom: boolean;
}

/** One physical dimension and the units that convert within it — `UnitDimension`. */
export interface UnitDimension {
  /** `units::Dimension::key()` — a machine key, never a display label. */
  id: string;
  label: string;
  /** Printed form of the dimension's base unit; a custom unit's factor is defined against it. */
  base_symbol: string;
  units: UnitOption[];
}

/** `UnitCatalog` — every dimension this build knows, custom units included. */
export interface UnitCatalog {
  dimensions: UnitDimension[];
}

/** `UnitConversion` — one answered conversion. */
export interface UnitConversion {
  /** The converted quantity, exactly as computed. */
  value: number;
  /** Formatted in Rust (`format_quantity`), so the view applies no digit policy of its own. */
  display: string;
  /** The source spelling as it was sent, trimmed. */
  from: string;
  /** The target spelling as it was sent, trimmed. */
  to: string;
  /** `Dimension::key()` of the source unit. */
  dimension: string;
  dimension_label: string;
  /** True when the answer came through a volume ↔ mass density bridge. */
  bridged: boolean;
}

/** `DensityReadings` — the three density figures one specific gravity implies. */
export interface DensityReadings {
  specific_gravity: number;
  pounds_per_gallon: number;
  api_gravity: number;
}

/* ---------------------------------------------------------------- vessel -- */
/* Mirrors of `src-tauri/src/vessel.rs`, snake_case field for field (Rule 11).  The record lives in
   SQLite behind `get_vessel_info` / `save_vessel_info`; nothing here writes it. */

/** The vessel this installation works on — the mirror of `VesselInfo` in `src-tauri/src/vessel.rs`. */
export interface VesselInfo {
  name: string;
  imo_number: string;
  call_sign: string;
  flag: string;
  port_of_registry: string;
  owner_operator: string;
  vessel_type: string;
  notes: string;
  /** V010 — identity & compliance. */
  mmsi: string;
  gross_tonnage: number | null;
  net_tonnage: number | null;
  /** Legacy measure, kept beside GT — older paperwork still quotes it. */
  gross_registered_tonnage: number | null;
  deadweight_tonnage: number | null;
  /** V010 — dimensions & clearance, metres (LOA navigates, LBP is the stability dimension). */
  length_overall_m: number | null;
  length_between_perpendiculars_m: number | null;
  breadth_m: number | null;
  deep_draft_m: number | null;
  /** Top of mast above the keel, metres. Air draft is derived (height − lightest draft), not stored. */
  height_m: number | null;
  /** V010 — propulsion & hydrostatics. */
  main_engine_type: string;
  fuel_grade: string;
  generator_type: string;
  /** Litres per day. */
  daily_generator_consumption_l: number | null;
  /** Activity / operations mode basis (transit, DP, standby in port, …) — free text. */
  ops_mode: string;
  /** Block coefficient (Cb), 0 < Cb ≤ 1, for squat calculations. */
  block_coefficient: number | null;
  block_coefficient_reference_draft_m: number | null;
  /** Epoch seconds of the last successful save (Rule 3) — stamped in Rust, never sent by a view. */
  updated_epoch_secs: number;
}

/**
 * A blank record, for a form before anything has been saved.
 *
 * Unlike `DEFAULT_SETTINGS` this is **not** a mirror of a Rust default: a fresh installation has no
 * vessel row at all (`get_vessel_info` answers `null`), and "not set up yet" is the honest state.
 * This constant only gives an empty form a shape to bind to.  A `null` measurement is "not
 * recorded" — the same absence the row's NULL carries — never a zero.
 */
export const EMPTY_VESSEL_INFO: VesselInfo = {
  name: "",
  imo_number: "",
  call_sign: "",
  flag: "",
  port_of_registry: "",
  owner_operator: "",
  vessel_type: "",
  notes: "",
  mmsi: "",
  gross_tonnage: null,
  net_tonnage: null,
  gross_registered_tonnage: null,
  deadweight_tonnage: null,
  length_overall_m: null,
  length_between_perpendiculars_m: null,
  breadth_m: null,
  deep_draft_m: null,
  height_m: null,
  main_engine_type: "",
  fuel_grade: "",
  generator_type: "",
  daily_generator_consumption_l: null,
  ops_mode: "",
  block_coefficient: null,
  block_coefficient_reference_draft_m: null,
  updated_epoch_secs: 0,
};

/**
 * The vessel record's measurement fields — every field whose absence is "not recorded".
 *
 * One list for the two consumers that must agree about it: the draft kept in `src/vessel.tsx`
 * (one text box per field, so a half-typed number survives a view switch) and the editor
 * (`SetupVesselSection.tsx`, which parses every box before a save).  A measurement added to
 * `VesselInfo` without joining this list is a compile error at both sites, because the draft's
 * text map is a `Record<VesselMeasurementField, string>`.
 */
export const VESSEL_MEASUREMENT_FIELDS = [
  "gross_tonnage",
  "net_tonnage",
  "gross_registered_tonnage",
  "deadweight_tonnage",
  "length_overall_m",
  "length_between_perpendiculars_m",
  "breadth_m",
  "deep_draft_m",
  "height_m",
  "daily_generator_consumption_l",
  "block_coefficient",
  "block_coefficient_reference_draft_m",
] as const;

export type VesselMeasurementField = (typeof VESSEL_MEASUREMENT_FIELDS)[number];

/* ------------------------------------------------------- routes & voyages -- */
/* Mirrors of `src-tauri/src/route.rs` and `src-tauri/src/voyage.rs`, snake_case field for field
   (Rule 11).  A ROUTE is the reusable planning product (defaults + ordered waypoint list); a
   VOYAGE is the operational dossier created from a route — it references the route, remembers the
   route fingerprint, and on close bakes a PDF audit snapshot.  Every DERIVED value (course,
   distance, elapsed, ETA) is computed on the fly by `src/route.ts` and never stored. */

/** Voyage status vocabulary — mirrors the schema CHECK and `VoyageStatus`. */
export type VoyageStatus = "draft" | "active" | "archived";

/** Leg-calculation method vocabulary — mirrors `CALC_METHODS` in `src-tauri/src/route.rs`. */
export type VoyageCalcMethod = "mercator" | "great_circle" | "composite_gc";

/** Waypoint stop vocabulary (V015) — mirrors `STOP_KINDS`; `""` is a transit fix (no stop). */
export type WaypointStopKind = "" | "waypoint" | "pilot" | "anchorage" | "port" | "canal";

/** One route — the mirror of `Route` in `src-tauri/src/route.rs`. */
export interface Route {
  id: number;
  name: string;
  default_calc_method: VoyageCalcMethod;
  /** Waypoint symbol default; `""` = not stated. */
  default_wp_symbol: string;
  /** Speed a leg without an override is calculated with; `null` = not stated. */
  planned_speed_kn: number | null;
  /** IANA identifier for the route's departure time zone; `""` = not stated. */
  departure_tz: string;
  /** A template route is a reusable starting point, not a passage being planned. */
  is_template: boolean;
  notes: string;
  created_epoch_secs: number;
  updated_epoch_secs: number;
}

/** The editable half of a route — the mirror of `RouteDraft` (`route_create` / `route_update`). */
export interface RouteDraft {
  name: string;
  default_calc_method: VoyageCalcMethod;
  default_wp_symbol: string;
  planned_speed_kn: number | null;
  departure_tz: string;
  is_template: boolean;
  notes: string;
}

/** One row of `route_list` — the mirror of `RouteSummary`. */
export interface RouteSummary {
  id: number;
  name: string;
  default_calc_method: VoyageCalcMethod;
  default_wp_symbol: string;
  planned_speed_kn: number | null;
  is_template: boolean;
  /** Measured `COUNT(*)` of the route's waypoints. */
  waypoint_count: number;
  /**
   * The total leg distance in nautical miles, measured in Rust in the route's own calculation
   * geometry; `null` while the route has fewer than two waypoints — never a fabricated zero.
   */
  total_distance_nm: number | null;
  updated_epoch_secs: number;
}

/** One ordered route waypoint — the mirror of `RouteWaypoint`. */
export interface RouteWaypoint {
  id: number;
  route_id: number;
  /** 0-based position, contiguous from 0 (assigned by Rust from array position). */
  seq_order: number;
  name: string;
  lat: number;
  lon: number;
  /** Speed override for the leg ending at this waypoint; `null` = use the route default. */
  leg_speed_kn: number | null;
  turn_radius_nm: number | null;
  xtd_port_nm: number | null;
  xtd_stbd_nm: number | null;
  chart_ref: string;
  notes: string;
  /** Draw the waypoint's radius circle (`turn_radius_nm`) on the chart. */
  radius_circle: boolean;
  /** What the stop is (`""` = transit fix) — V015. */
  stop_kind: WaypointStopKind;
  /** Loiter / hold at the stop, in hours; `null` = not stated — V015. */
  hold_hours: number | null;
  /** Per-waypoint chart symbol id; `""` = the route default (V016, display-only). */
  symbol: string;
}

/** A waypoint as `route_waypoints_replace` accepts it — the mirror of `RouteWaypointInput`. */
export interface RouteWaypointInput {
  name: string;
  lat: number;
  lon: number;
  leg_speed_kn: number | null;
  turn_radius_nm: number | null;
  xtd_port_nm: number | null;
  xtd_stbd_nm: number | null;
  chart_ref: string;
  notes: string;
  radius_circle: boolean;
  stop_kind: WaypointStopKind;
  hold_hours: number | null;
  symbol: string;
}

/** The route plus its ordered waypoints — the mirror of `RouteDetail` (`route_get`). */
export interface RouteDetail {
  route: Route;
  waypoints: RouteWaypoint[];
}

/** One voyage dossier — the mirror of `Voyage` in `src-tauri/src/voyage.rs`. */
export interface Voyage {
  id: number;
  /** The route this voyage was created from (`route_delete` refuses while a voyage uses it). */
  route_id: number;
  /** The route's fingerprint when the voyage was created or last acknowledged/updated. */
  route_fingerprint: string;
  name: string;
  status: VoyageStatus;
  departure_port: string;
  destination_port: string;
  /** i64 epoch seconds; `0` = not planned. */
  planned_etd_epoch_secs: number;
  planned_eta_epoch_secs: number;
  /** IANA identifiers as recorded; `""` = not stated. */
  departure_tz: string;
  arrival_tz: string;
  /** Expected drafts of the passage, metres; `null` = "not recorded" (never a zero). */
  fore_draft_m: number | null;
  aft_draft_m: number | null;
  mean_draft_m: number | null;
  lightest_draft_m: number | null;
  notes: string;
  /** Squat / UKC narrative beside the expected drafts (V016); `""` = not stated. */
  squat_ukc_notes: string;
  /** Passage-briefing blocks (V016): pilotage, weather, tides & currents, VTS / contingency. */
  pilotage_notes: string;
  weather_notes: string;
  tides_currents_notes: string;
  vts_contingency_notes: string;
  created_epoch_secs: number;
  updated_epoch_secs: number;
  /** The baked audit snapshot (relative to the data root, `/`-separated); `""` until closed. */
  audit_pdf_relative_path: string;
  audit_pdf_bytes: number;
  audit_pdf_sha256: string;
  /** Epoch seconds the voyage was closed; `0` = still open. */
  closed_epoch_secs: number;
  /** The voyage that replaced this one (Copy Voyage); `null` = no supersession (V014). */
  superseded_by_voyage_id: number | null;
  /** Epoch seconds the operator last answered "Keep Open" to the stale scan; `0` = never. */
  stale_ack_epoch_secs: number;
}

/** One row of `voyage_list` — the mirror of `VoyageSummary` (V014 adds the scan/archived fields). */
export interface VoyageSummary {
  id: number;
  route_id: number;
  route_name: string;
  name: string;
  status: VoyageStatus;
  departure_port: string;
  destination_port: string;
  planned_etd_epoch_secs: number;
  updated_epoch_secs: number;
  /** Epoch seconds the operator last answered "Keep Open" to the stale scan; `0` = never (V014). */
  stale_ack_epoch_secs: number;
  /** Epoch seconds the voyage was closed; `0` = still open. */
  closed_epoch_secs: number;
  /** The baked audit snapshot (relative to the data root); `""` until closed. */
  audit_pdf_relative_path: string;
  /** The voyage that replaced this one (Copy Voyage); `null` = no supersession (V014). */
  superseded_by_voyage_id: number | null;
}

/** How many voyages reference one route, split open / archived (`route_voyage_usage`). */
export interface RouteVoyageUsage {
  route_id: number;
  open_count: number;
  archived_count: number;
}

/** The answer to `voyage_fork_route`: the new route and the voyage it was bound to (if any). */
export interface RouteVoyageFork {
  route: Route;
  voyage: Voyage | null;
}

/** The answer to `voyage_copy`: the persisted copy and the original (now archived, superseded). */
export interface VoyageCopyResult {
  copy: Voyage;
  original: Voyage;
}

/** The editable half of a voyage — the mirror of `VoyageDraft` (`voyage_create` / `voyage_update`). */
export interface VoyageDraft {
  route_id: number;
  name: string;
  departure_port: string;
  destination_port: string;
  planned_etd_epoch_secs: number;
  planned_eta_epoch_secs: number;
  departure_tz: string;
  arrival_tz: string;
  fore_draft_m: number | null;
  aft_draft_m: number | null;
  mean_draft_m: number | null;
  lightest_draft_m: number | null;
  notes: string;
  squat_ukc_notes: string;
  pilotage_notes: string;
  weather_notes: string;
  tides_currents_notes: string;
  vts_contingency_notes: string;
}

/** The dossier plus its route's name and the route's CURRENT fingerprint — the notice compares
 *  `route_fingerprint` with `voyage.route_fingerprint`. */
export interface VoyageDetail {
  voyage: Voyage;
  route_name: string;
  route_fingerprint: string;
}

/* ---------------------------------------------------------------- reports -- */

/**
 * `ReportOutcome` — the answer to one report generation (`src-tauri/src/report_api.rs`).
 *
 * A path and three measurements, never the document itself: the file is written by Rust, and a view
 * reveals it with `openPath` from `./fileOps` (Rules 1/2).
 */
export interface ReportOutcome {
  /** Absolute path of the written PDF. */
  path: string;
  /** Bytes on disk. */
  bytes: number;
  /** Pages the layout produced. */
  pages: number;
  /** `"portrait"` or `"landscape"` — echoed from the file that was written. */
  orientation: string;
}

/* ------------------------------------------------------------ route export -- */

/**
 * `RouteExportOutcome` — the answer to one route export, CSV, GPX or KML (`src-tauri/src/route_export.rs`,
 * `route_export_gpx.rs`, `route_export_kml.rs`).
 *
 * A path and two measurements, never the cell or element data: Rust composed and wrote the file,
 * and the view only reports where it landed (Rules 1/2/11).  Every format answers the same shape.
 */
export interface RouteExportOutcome {
  /** Absolute path of the written file. */
  path: string;
  /** Bytes on disk, including the byte-order mark when one was written. */
  bytes: number;
  /** Waypoint records written (a CSV header row is not one). */
  rows: number;
}

/* ------------------------------------------------------------------ charts -- */
/* Mirrors of `src-tauri/src/chart.rs` and `src-tauri/src/chart_store.rs`, snake_case field for
   field (Rule 11).  The archive is named by `archive_id` — never by a path: Rust resolves the file,
   and the id is derived from the archive's own bytes so a swap changes the tile URL with it. */

/** Geographic extent of an archive — `ChartBounds` in `src-tauri/src/chart.rs`. */
export interface ChartBounds {
  min_longitude: number;
  min_latitude: number;
  max_longitude: number;
  max_latitude: number;
}

/**
 * Where a resolved sounding datum came from — mirrors the `DATUM_*` constants in `chart.rs`:
 * `archive` (the cell's metadata), `tile` (the archive's own `M_SDAT` tiles), `inferred` (an
 * overlapping installed chart), `manual` (an operator note) or `none` (nothing states one).
 */
export type DatumProvenance = "archive" | "tile" | "inferred" | "manual" | "none";

/** One vector layer's zoom band as the archive metadata records it — `ChartLayerZoom` in `chart.rs`. */
export interface ChartLayerZoom {
  id: string;
  min_zoom: number;
  max_zoom: number;
}

/** Everything the front end may know about the open archive — `ChartArchiveInfo`. */
export interface ChartArchiveInfo {
  /** Content-derived identity; also the cache key in the tile URL. */
  archive_id: string;
  /** File name only — no directory ever crosses the bridge. */
  file_name: string;
  bytes: number;
  /**
   * The display title: the inventory title stored at install (the catalog title), else the
   * archive's own metadata name. Pre-baked archives name themselves "chartplotter".
   */
  title: string;
  min_zoom: number;
  max_zoom: number;
  bounds: ChartBounds;
  center_longitude: number;
  center_latitude: number;
  center_zoom: number;
  tile_type: string;
  /** Compression the archive stores tiles with, as read from its header. */
  archive_tile_compression: string;
  content_type: string;
  /** Always `"identity"`: the reader decompresses before the bytes cross the bridge. */
  content_encoding: string;
  clustered: boolean;
  vector_layers: string[];
  /** Per-layer zoom bands from the metadata, in the same order as `vector_layers`. */
  vector_layer_zoom: ChartLayerZoom[];
  has_soundings: boolean;
  /**
   * The resolved sounding datum: the cell's own metadata statement (`archive`), the datum its own
   * tiles state (`tile`), an overlapping installed chart's datum (`inferred`), an operator note
   * (`manual`), or empty with provenance `none` — never a guessed one (Rule 8).
   */
  sounding_datum: string;
  vertical_datum: string;
  /** Which tier produced `sounding_datum` — mirrors `DATUM_*` in `chart.rs`. */
  datum_provenance: DatumProvenance;
  /** True when the overlapping charts disagreed — the value is one of several candidates. */
  datum_conflict: boolean;
  /**
   * One ready-to-show sentence naming the provenance, the source archive(s) and any conflict — the
   * status bar's tooltip and the Route Check note both print it.  Empty when the archive states its
   * own datum.
   */
  datum_notice: string;
  /** The cell's compilation scale from `coverage.cscl` (1:N), or `0` when unrecorded. */
  cscl: number;
  /**
   * The usage band the archive's OWN metadata records (`coverage.band`, 1…6 → the band name);
   * empty when it carries none. Never a guessed band.
   */
  band: string;
  addressed_tiles: number | null;
}

/** One installed archive's coverage — the outline the map draws (`ChartCoverage` in `chart_store.rs`). */
export interface ChartCoverage {
  archive_id: string;
  title: string;
  /** The catalog/inventory discriminator — `s57-pmtiles` today. */
  kind: ChartKind;
  /**
   * What the archive IS to the map — `"navigation"` | `"overlay"`, derived once in Rust from
   * `kind` (`chart_manifest::chart_role_for`, never stored).  A navigation chart owns framing, zoom
   * bounds, the scale lock and the viewport auto-switch; an overlay archive is drawn above it and
   * never takes part in viewport control.  Guards key off this field only.
   */
  role: ChartRole;
  /**
   * The tier the archive stores its tiles as, read from its own header: `"mlt"`, `"mvt"`, or
   * empty when the header could not be read.  The 2-tier MLT underlay selects its coarser
   * backdrop from these rows.
   */
  tile_type: string;
  bounds: ChartBounds;
  /**
   * The EFFECTIVE zoom floor: the archive's own floor, raised by the band policy when the archive
   * stated none (`min_zoom == 0`). An archive that declared a floor keeps it exactly.
   */
  min_zoom: number;
  /** The archive's own ceiling — the zoom it can actually serve. */
  max_zoom: number;
  /** The usage band the chart was installed as; empty when none is recorded. */
  band: string;
  /** `0` coarsest … `5` finest from the band policy; `null` when no band is recorded. */
  band_priority: number | null;
  /** Epoch seconds the archive was installed (Rule 3). */
  installed_epoch_secs: number;
  /** Epoch seconds the catalog said it was issued; 0 = not recorded. */
  catalog_issued_epoch_secs: number;
  /** Catalog entry this archive was installed from — empty for a direct file install. */
  catalog_entry_id: string;
  /** Adapter revision recorded at install (`edtn.updn` for NOAA); empty when unrecorded. */
  source_revision: string;
  /** Exactly one row is the active archive; the others are installed, outlined alternatives. */
  is_active: boolean;
}

/**
 * The chart kinds this build recognises — mirrors `KNOWN_KINDS` in
 * `src-tauri/src/chart_manifest.rs` (the `check:catalog` gate asserts the two lists agree).
 * `s57-pmtiles` is the only kind v1 can install; the rest are reserved in the vocabulary.
 */
export type ChartKind = "s57-pmtiles" | "raster-tiles" | "bathymetry" | "radar" | "boem-blocks" | "usace-survey";

/**
 * The two roles an installed archive can play — mirrors `CHART_ROLES` in
 * `src-tauri/src/chart_manifest.rs`.  `navigation` charts own the map (framing, zoom bounds, the
 * scale lock, the viewport auto-switch); `overlay` archives (BOEM lease blocks, USACE survey) are
 * drawn above them and never control the viewport.  Derived from the kind in Rust — never stored,
 * never parsed from a file name or an id.
 */
export type ChartRole = "navigation" | "overlay";

/** The archive status — `ChartStatus` in `src-tauri/src/chart_store.rs`. */
export interface ChartStatus {
  active: ChartArchiveInfo | null;
  /** Why there is no active archive, when there is none. */
  reason: string | null;
  charts_directory: string;
  archives_on_disk: number;
  /** Every installed chart archive's extent — outlined on the map. */
  coverage: ChartCoverage[];
  /** The kind recorded for the active archive (`ChartKind`), or null when none is active. */
  active_kind: ChartKind | null;
  /** The role of the active archive (`ChartRole`), or null when none is active. */
  active_role: ChartRole | null;
  /** The app-owned low-zoom land backdrop (`chart_backdrop.rs`), when it loaded. */
  backdrop: ChartArchiveInfo | null;
  /** Why the backdrop is unavailable, when it is — never a silent `null`. */
  backdrop_reason: string | null;
}

/**
 * The state before the backend has answered (and the state when there is no bridge at all): no
 * archive, reason stated — never an empty success.
 */
export const EMPTY_CHART_STATUS: ChartStatus = {
  active: null,
  reason: "The chart status has not been read yet.",
  charts_directory: "",
  archives_on_disk: 0,
  coverage: [],
  active_kind: null,
  active_role: null,
  backdrop: null,
  backdrop_reason: null,
};

/* ------------------------------------------------------- chart catalog -- */
/* Mirrors of `src-tauri/src/chart_catalog.rs`, snake_case field for field (Rule 11).  The catalog
   is a local offer list imported from a manifest; nothing here fetches anything. */

/** The catalog source vocabulary — mirrors `SOURCE_KINDS` in `chart_manifest.rs`. */
export type ChartSourceId = "local-file" | "noaa-enc" | "openwaters-enc" | "url";

/** How an entry's payload arrives — mirrors `PAYLOAD_FORMS` in `chart_manifest.rs`. */
export type ChartPayloadForm = "pmtiles" | "s57-enc-zip";

/** One catalog source's identity — `ChartCatalogSourceInfo` in `chart_catalog.rs`. */
export interface ChartCatalogSourceInfo {
  source_id: string;
  display_name: string;
  catalog_id: string;
  title: string;
  issued_epoch_secs: number;
  retrieved_epoch_secs: number;
  source_file_name: string;
  entry_count: number;
  /** The adapter can pull/parse a catalog feed on explicit operator request. */
  refreshable: boolean;
}

/** The result of one catalog import/refresh — `ChartCatalogSummary` in `chart_catalog.rs`. */
export interface ChartCatalogSummary {
  source_id: string;
  catalog_id: string;
  title: string;
  /** Epoch seconds the feed says the catalog was issued; 0 = not recorded. */
  issued_epoch_secs: number;
  retrieved_epoch_secs: number;
  source_file_name: string;
  entry_count: number;
}

/** The catalog filter — every field optional (mirrors Rust `ChartCatalogFilter`). */
export interface ChartCatalogFilter {
  region?: string | null;
  state?: string | null;
  scale_band?: string | null;
  kind?: string | null;
  source_id?: string | null;
  install_status?: "all" | "installed" | "not-installed";
  stale_only?: boolean;
  /** Intersects the entry's bounds with the captured map view. */
  bounds?: ChartBounds | null;
}

/** `not-installed` | `installed` | `update-available` (checksum or adapter revision differs). */
export type ChartInstallState = "not-installed" | "installed" | "update-available";

/** Where an entry's source bundle stands — mirrors the store's bundle cache. */
export type ChartDownloadState = "not-required" | "not-downloaded" | "downloaded" | "stale";

/** Whether a converted PMTiles receipt exists for a remote entry. */
export type ChartConversionState = "not-required" | "pending" | "ready";

/** One catalog entry joined against the inventory — `ChartCatalogEntryInfo`. */
export interface ChartCatalogEntryInfo {
  entry_id: string;
  source_id: string;
  kind: ChartKind;
  kind_installable: boolean;
  kind_reason: string | null;
  /** Whether this build can acquire/install this source kind + payload form. */
  source_supported: boolean;
  source_reason: string | null;
  title: string;
  region: string;
  /** US state / area codes carried by the source. */
  states: string[];
  scale_band: string;
  bounds: ChartBounds;
  min_zoom: number;
  max_zoom: number;
  /** null when the manifest did not state a size — never a fabricated zero. */
  bytes: number | null;
  has_checksum: boolean;
  source_kind: string;
  payload_form: ChartPayloadForm;
  source_revision: string;
  source_updated_epoch_secs: number;
  source_status: string;
  catalog_issued_epoch_secs: number;
  /** null when no issue date was recorded. */
  age_days: number | null;
  /**
   * Age-only staleness — mirrors `stale_state` in `src-tauri/src/chart_catalog.rs`: the catalog
   * issue date is older than the enabled threshold.  `update-available` (checksum/revision drift)
   * is a separate fact; `stale` is never true with a disabled threshold or no recorded date.
   */
  stale: boolean;
  install_state: ChartInstallState;
  download_state: ChartDownloadState;
  conversion_state: ChartConversionState;
  /**
   * What a finished update bisect learned about this cell at its current catalog revision (V007) —
   * `ChartConversionFailureInfo` in `chart_catalog.rs`.  `unconvertible-base` entries are not
   * planned for conversion again; a new revision is a new record.
   */
  conversion_failure: ChartConversionFailureInfo | null;
  installed_archive_id: string | null;
  installed_epoch_secs: number | null;
  installed_is_active: boolean;
}

/** A recorded conversion verdict for one cell — `ChartConversionFailureInfo` in `chart_catalog.rs`. */
export interface ChartConversionFailureInfo {
  /** `unconvertible-base` | `bad-update` | `transient` | `inconclusive`. */
  state: string;
  bad_update: string;
  last_good: string;
  reason: string;
  timed_out: boolean;
  /**
   * Parked in the Plan B holding pen (V008): the pipeline planner skips the cell until an operator
   * releases it; installed archives and converted receipts are never touched by a hold or release.
   */
  holding_pen: boolean;
  detected_epoch_secs: number;
}

/** Distinct facet values for the filter controls — `ChartCatalogFacets`. */
export interface ChartCatalogFacets {
  regions: string[];
  scale_bands: string[];
  states: string[];
  kinds: string[];
}

/** Everything one catalog query answers — `ChartCatalogView`. */
export interface ChartCatalogView {
  sources: ChartCatalogSourceInfo[];
  entries: ChartCatalogEntryInfo[];
  facets: ChartCatalogFacets;
  stale_after_days: number;
  now_epoch_secs: number;
}

export const EMPTY_CHART_CATALOG_VIEW: ChartCatalogView = {
  sources: [],
  entries: [],
  facets: { regions: [], scale_bands: [], states: [], kinds: [] },
  stale_after_days: 0,
  now_epoch_secs: 0,
};

/** One entry installing would overwrite — `ChartInstallOverwrite`. */
export interface ChartInstallOverwrite {
  entry_id: string;
  title: string;
  existing_archive_id: string;
  existing_title: string;
  /** `update` (revision/checksum differs) or `reinstall` (same identity, explicit overwrite). */
  reason: "update" | "reinstall";
}

/** One requested entry that will not be installed — `ChartInstallSkip`. */
export interface ChartInstallSkip {
  entry_id: string;
  title: string;
  archive_id: string;
  reason: string;
}

/** One blocked or failed entry — `ChartInstallRefusal`. */
export interface ChartInstallRefusal {
  entry_id: string;
  title: string;
  reason: string;
}

/** The dry-run summary for a selection — `ChartInstallPlan`. */
export interface ChartInstallPlan {
  requested: number;
  installable: number;
  install_count: number;
  download_count: number;
  conversion_pending: ChartInstallRefusal[];
  approx_bytes: number | null;
  bytes_known_entries: number;
  bytes_unknown_entries: number;
  overwrites: ChartInstallOverwrite[];
  blocked: ChartInstallRefusal[];
}

/** One entry that was installed (or overwritten) — `ChartInstalledEntry`. */
export interface ChartInstalledEntry {
  entry_id: string;
  archive_id: string;
  title: string;
  activated: boolean;
  overwrote: boolean;
}

/** The result of one multi-entry install run — `ChartInstallOutcome`. */
export interface ChartInstallOutcome {
  installed: ChartInstalledEntry[];
  skipped: ChartInstallSkip[];
  failed: ChartInstallRefusal[];
  pending_conversion: ChartInstallRefusal[];
  cancelled: ChartInstallSkip[];
  active_archive_id: string | null;
  /** Entry ids this run leaves purge-eligible (failed, skipped or cancelled — never installed). */
  purge_eligible: string[];
}

/**
 * One download/install progress sample — `ChartDownloadProgress` in `chart_download.rs`.
 * `total_bytes`, `bytes_remaining` and `eta_seconds` are `null` when not measured — never guessed.
 */
export interface ChartDownloadProgress {
  job_id: string;
  entry_id: string | null;
  phase: string;
  entry_index: number;
  entry_count: number;
  bytes_downloaded: number;
  total_bytes: number | null;
  bytes_remaining: number | null;
  eta_seconds: number | null;
  bytes_per_second: number | null;
}

/**
 * One job-scoped conversion sample — `ChartConversionProgress` in `chart_convert.rs`.
 * Carries raw stdout/stderr lines, the exit status and the receipt verification result.
 */
export interface ChartConversionProgress {
  job_id: string;
  entry_id: string;
  phase: string;
  entry_index: number;
  entry_count: number;
  stream: string | null;
  line: string | null;
  exit_code: number | null;
  receipt_ok: boolean | null;
  receipt_reason: string | null;
  /** Seconds since this entry's converter process started (heartbeat / stall / timeout events). */
  elapsed_secs: number | null;
  /** Seconds since the last stdout/stderr line (heartbeat / stall events). */
  idle_secs: number | null;
  /** Measured bytes under this job's `.staging/convert-<job>-<index>/` folder. */
  staging_bytes: number | null;
  /** Milliseconds since those staged bytes last grew — the quiet bound's input. */
  ms_since_growth: number | null;
  /** Bytes staged since the last *counted* growth (the quiet bound's floor baseline). */
  growth_bytes: number | null;
  /** The bounds the runner is enforcing at that moment; `null` when a bound is disabled. */
  quiet_timeout_secs: number | null;
  hard_timeout_secs: number | null;
  /** The meaningful-growth floor in bytes (`0` = any byte counts). */
  min_growth_bytes: number | null;
}

/** One entry whose conversion receipt + PMTiles verified — `ChartConvertedEntry`. */
export interface ChartConvertedEntry {
  entry_id: string;
  title: string;
  verified: boolean;
}

/** One entry that failed conversion (or was cancelled) — `ChartConversionFailure`. */
export interface ChartConversionFailure {
  entry_id: string;
  title: string;
  reason: string;
}

/** The result of one conversion job — `ChartConversionOutcome`. */
export interface ChartConversionOutcome {
  job_id: string;
  converted: ChartConvertedEntry[];
  failed: ChartConversionFailure[];
  /** Cells a watchdog bound ended (child tree terminated, staging swept). */
  timed_out: ChartConversionFailure[];
  cancelled: ChartConversionFailure[];
  /** Entry ids this run leaves purge-eligible (failed ∪ timed_out ∪ cancelled — never converted). */
  purge_eligible: string[];
}

/** One entry's finished update bisect — `ChartBisectResult` in `chart_pipeline.rs`. */
export interface ChartBisectResult {
  entry_id: string;
  title: string;
  /** `unconvertible-base` | `bad-update` | `transient` | `inconclusive`. */
  state: string;
  bad_update: string;
  last_good: string;
  reason: string;
  timed_out: boolean;
  /** Whether the recorded verdict parks the cell in the Plan B holding pen. */
  holding_pen: boolean;
  /** How many converter probes the bisect spent. */
  probes: number;
}

/**
 * Which managed tree one pipeline flush sweeps — mirrors `FLUSH_SCOPES` in
 * `src-tauri/src/chart_pipeline.rs`.  `full_reset` is guarded: the backend refuses it without
 * `confirm = true`.
 */
export type ChartPipelineFlushScope = "queue_and_staging" | "source_bundles" | "full_reset";

/**
 * One pipeline flush's measured outcome — `ChartPipelineFlush` in `chart_pipeline.rs`.
 * `bytes_reclaimed` is measured before the removal, `skipped_installed` counts the installed
 * archives verified in place, and `errors` carries one reason per item that could not be removed.
 */
export interface ChartPipelineFlush {
  scope: ChartPipelineFlushScope;
  cancelled_jobs: number;
  removed_dirs: number;
  removed_files: number;
  bytes_reclaimed: number;
  skipped_installed: number;
  errors: string[];
}

/**
 * One specialty overlay file as the Rust sniffer read it — `SpecialtySniff` in
 * `src-tauri/src/chart_specialty.rs`.  `status` is `"ready"` or `"refused"`; a refusal names its
 * reason family (`unrecognised` | `bake-required` | `kind-mismatch` | `ambiguous`) and the
 * measured sentence, and nothing was written for it.
 */
export interface SpecialtySniff {
  status: "ready" | "refused" | string;
  code: string;
  reason: string;
  /** The bare source file name — never an absolute path. */
  file_name: string;
  /** `pmtiles` | `geojson` | `geopackage` | `shapefile` | `unknown`. */
  container: string;
  /** The agreed overlay kind when ready (`boem-blocks` | `usace-survey`); empty when refused. */
  kind: string;
  /** What evidenced the kind: `metadata-kind` | `vector-layer`; empty when refused. */
  kind_source: string;
  archive_id: string;
  title: string;
  tile_type: string;
  vector_layers: string[];
  min_zoom: number;
  max_zoom: number;
  bounds: ChartBounds;
  bytes: number;
  source_sha256: string;
}

/**
 * What one specialty ingest did — `SpecialtyIngestOutcome` in `chart_specialty.rs`.
 * `installed` / `already-installed` (identical bytes, nothing written) / `refused` (nothing
 * written); `activated` is always `false` — an overlay archive is never the active chart.
 */
export interface SpecialtyIngestOutcome {
  status: "installed" | "already-installed" | "refused" | string;
  code: string;
  reason: string;
  kind: string;
  archive_id: string;
  title: string;
  bytes: number;
  source_sha256: string;
  output_sha256: string;
  detected_by: string;
  replaced_archive_ids: string[];
  receipt_written: boolean;
  activated: boolean;
}

/* -------------------------------------------------------------- route check -- */
/* Mirrors of `src-tauri/src/route_check.rs`, `route_check_rules.rs` and `route_check_chart.rs`,
   snake_case field for field (Rule 11).  The rules, the SQLite snapshot and the acknowledgement
   join live in Rust; nothing here evaluates a rule or touches a statement. */

/** The severity vocabulary — mirrors the literals `route_check_rules.rs` / `route_check_chart.rs` emit. */
export type RouteCheckSeverity = "critical" | "warning" | "info";

/** What a finding is about — the route, a waypoint (`wp:<i>`) or a leg (`leg:<k>`). */
export type RouteCheckScope = "route" | "waypoint" | "leg";

/** What a scan checked — `geometry` (4a only) or `geometry+chart` (4a + the Phase 4b chart screen). */
export type RouteCheckPhase = "geometry" | "geometry+chart";

/**
 * One measured value beside a finding.  A label ending `_m` carries a bare metre number as text —
 * `formatCheckMetric` in `src/routeCheck.ts` converts it to the operator's depth unit; every other
 * label is already display text (4a: nm, kn, °).
 */
export interface RouteCheckMetric {
  label: string;
  value: string;
}

/** One finding — the mirror of `RouteCheckFinding`. */
export interface RouteCheckFinding {
  /** `v1:<rule_set_version>:<code>:<subject>` — stable across rescans while the finding exists. */
  key: string;
  code: string;
  severity: RouteCheckSeverity;
  scope: RouteCheckScope;
  /** 0-based seq index of the waypoint / leg subject (the leg's FROM waypoint); `null` for route. */
  subject_index: number | null;
  /** The focus point for click-to-focus; `null` when the finding has no usable position. */
  latitude: number | null;
  longitude: number | null;
  title: string;
  detail: string;
  measured: RouteCheckMetric[];
  acknowledged: boolean;
  ack_note: string;
  ack_epoch_secs: number;
}

/** The criteria one scan evaluated — the mirror of `RouteCheckCriteria`. */
export interface RouteCheckCriteria {
  /** The vessel record's deep draft; `null` = not recorded (never a fabricated zero). */
  draft_m: number | null;
  min_ukc_m: number;
  safety_contour_m: number;
  default_xtd_nm: number;
  calc_method: string;
  rule_set_version: number;
}

/** The counts the panel prints — the mirror of `RouteCheckCounts`. */
export interface RouteCheckCounts {
  total: number;
  critical: number;
  warning: number;
  info: number;
  acknowledged: number;
  unresolved: number;
  cleared_acks: number;
}

/** One route's latest scan result with the acknowledgements joined — `RouteCheckScanView`. */
export interface RouteCheckScanView {
  route_id: number;
  scanned_epoch_secs: number;
  phase: RouteCheckPhase;
  /** The chart archive the stored chart screen read (`""` when none, or 4a only). */
  archive_id: string;
  /** True when a stored chart screen no longer matches the route, criteria or active archive. */
  chart_scan_stale: boolean;
  /** The fingerprint of everything the stored chart screen depended on (`""` when none). */
  chart_scan_fingerprint: string;
  criteria: RouteCheckCriteria;
  findings: RouteCheckFinding[];
  counts: RouteCheckCounts;
  notes: string[];
}

/**
 * The six per-category check toggles — the mirror of `RouteCheckCategories` (V019).  A disabled
 * category's rules are skipped, its chart layers are never read, the scan notes say
 * "Not checked: …" and the enabled mask is part of the chart fingerprint (toggling a category makes
 * a stored chart screen stale).
 */
export interface RouteCheckCategories {
  geometry: boolean;
  speeds: boolean;
  xtd: boolean;
  depths: boolean;
  hazards: boolean;
  restrictions: boolean;
}

/** The check's settings singleton — `RouteCheckSettings`. */
export interface RouteCheckSettings {
  min_ukc_m: number;
  default_xtd_nm: number;
  categories: RouteCheckCategories;
  updated_epoch_secs: number;
}

/** Everything one route-check command answers — `RouteCheckState`. */
export interface RouteCheckState {
  scan: RouteCheckScanView | null;
  settings: RouteCheckSettings;
}
