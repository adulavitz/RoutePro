/**
 * Shared front-end types — a hand-kept mirror of `src-tauri/src/settings.rs`.
 *
 * `DEFAULT_SETTINGS` must stay identical to `AppSettings::default()` in Rust so the offline
 * preview (bridge absent) renders exactly what a first-run native backend would.
 */

import type { ColorScheme } from "./chartPalette";

export type Theme = "dark" | "light";

/** Every field the Settings window can change; timestamps are i64 epoch seconds (Rule 3). */
export interface AppSettings {
  /** Derived from `chart_scheme` by Rust `normalized()` — Day → light, Dusk/Night → dark. */
  theme: Theme;
  /** The chart display scheme — drives the chart palette and the UI theme together. */
  chart_scheme: ColorScheme;
  /** Chart dimmer 0.35..1.0; Night locks at 1.0 (mirrors `chartPalette.ts` constants). */
  chart_brightness: number;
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
  /** Epoch seconds of the last successful save (Rule 3) — stamped in Rust, never sent by a view. */
  updated_epoch_secs: number;
}

/**
 * A blank record, for a form before anything has been saved.
 *
 * Unlike `DEFAULT_SETTINGS` this is **not** a mirror of a Rust default: a fresh installation has no
 * vessel row at all (`get_vessel_info` answers `null`), and "not set up yet" is the honest state.
 * This constant only gives an empty form a shape to bind to.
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
  updated_epoch_secs: 0,
};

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

/** Everything the front end may know about the open archive — `ChartArchiveInfo`. */
export interface ChartArchiveInfo {
  /** Content-derived identity; also the cache key in the tile URL. */
  archive_id: string;
  /** File name only — no directory ever crosses the bridge. */
  file_name: string;
  bytes: number;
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
  has_soundings: boolean;
  /** Empty when the archive's metadata records no datum — never a guessed one. */
  sounding_datum: string;
  vertical_datum: string;
  addressed_tiles: number | null;
}

/** One installed archive's coverage — the outline the map draws (`ChartCoverage` in `chart_store.rs`). */
export interface ChartCoverage {
  archive_id: string;
  title: string;
  bounds: ChartBounds;
  min_zoom: number;
  max_zoom: number;
  /** Exactly one row is the active archive; the others are installed, outlined alternatives. */
  is_active: boolean;
}

/** The archive status — `ChartStatus` in `src-tauri/src/chart_store.rs`. */
export interface ChartStatus {
  active: ChartArchiveInfo | null;
  /** Why there is no active archive, when there is none. */
  reason: string | null;
  charts_directory: string;
  archives_on_disk: number;
  /** Every installed chart archive's extent — outlined on the map. */
  coverage: ChartCoverage[];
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
  backdrop: null,
  backdrop_reason: null,
};



