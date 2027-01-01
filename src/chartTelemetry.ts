/**
 * chartTelemetry.ts — the pure readout maths behind the chart's instrument chrome: cursor
 * latitude/longitude, zoom and scale, formatted into **fixed-width** strings.
 *
 * Pure: no DOM, no MapLibre, no logging, no state.  `ChartView` owns the listeners and the rAF
 * coalescing; this module only turns numbers into the strings the fixed slots display, so the
 * formatting is testable without a webview (`scripts/check-chart-telemetry.mjs`).
 *
 * Every formatter answers `TELEMETRY_PLACEHOLDER` for a value it cannot honestly state — a
 * non-finite number or an out-of-range coordinate — never a fabricated zero (Rule 8).
 */

import type { ChartArchiveInfo, DepthUnit } from "./types";

/** What a slot shows when there is no honest value yet (pointer off the map, before the map exists). */
export const TELEMETRY_PLACEHOLDER = "—";

/** Web Mercator ground resolution at zoom 0, equator: 2πR / 256 (R = 6378137 m). */
const METRES_PER_PIXEL_AT_ZOOM_0 = 156543.03392;

/** Web Mercator's latitude limit — beyond it the projection does not exist. */
const MERCATOR_MAX_LATITUDE = 85.05112878;

/** MapLibre's zoom range. */
const ZOOM_MIN = 0;
const ZOOM_MAX = 24;

/** The CSS reference density a representative fraction is quoted at (96 dpi). */
const SCALE_DPI = 96;
const METRES_PER_INCH = 0.0254;

/**
 * Degrees + decimal minutes + hemisphere — `33°17.417′N` (11) / `118°16.200′W` (12), minutes to one
 * thousandth of a minute (0.001′ ≈ 1.9 m).
 *
 * Rounding works on total thousandths-of-minutes so a value like 32.99999 carries into the next
 * degree (`33°00.000′N`) instead of emitting an impossible `32°60.000′`.
 */
interface DdmParts {
  readonly degrees: number;
  readonly minutes: string;
  readonly hemisphere: string;
}

function ddmParts(
  value: number,
  limit: number,
  positive: string,
  negative: string,
): DdmParts | null {
  if (!Number.isFinite(value) || value < -limit || value > limit) return null;
  const hemisphere = value < 0 ? negative : positive;
  let thousandths = Math.round(Math.abs(value) * 60 * 1000);
  const degrees = Math.floor(thousandths / 60_000);
  thousandths -= degrees * 60_000;
  return { degrees, minutes: (thousandths / 1000).toFixed(3).padStart(6, "0"), hemisphere };
}

function formatAngle(value: number, limit: number, positive: string, negative: string): string {
  const parts = ddmParts(value, limit, positive, negative);
  if (!parts) return TELEMETRY_PLACEHOLDER;
  const degreeDigits = limit > 90 ? 3 : 2;
  return `${String(parts.degrees).padStart(degreeDigits, "0")}°${parts.minutes}′${parts.hemisphere}`;
}

/** Cursor latitude → `DD°MM.MMM′N|S` (11 characters) or the placeholder. */
export function formatLatitude(degrees: number): string {
  return formatAngle(degrees, 90, "N", "S");
}

/** Cursor longitude → `DDD°MM.MMM′E|W` (12 characters) or the placeholder. */
export function formatLongitude(degrees: number): string {
  return formatAngle(degrees, 180, "E", "W");
}

/**
 * The route card's compact DDM — `29-07.600'N` (11 characters): the mockup's own notation
 * (degrees, hyphen, minutes to one thousandth, apostrophe, hemisphere), with the same rounding
 * `formatAngle` uses, so the two forms always round to the same fix.
 */
export function formatLatitudeDdm(degrees: number): string {
  const parts = ddmParts(degrees, 90, "N", "S");
  if (!parts) return TELEMETRY_PLACEHOLDER;
  return `${String(parts.degrees).padStart(2, "0")}-${parts.minutes}'${parts.hemisphere}`;
}

/** The compact longitude — `090-13.010'W` (12 characters) — or the placeholder. */
export function formatLongitudeDdm(degrees: number): string {
  const parts = ddmParts(degrees, 180, "E", "W");
  if (!parts) return TELEMETRY_PLACEHOLDER;
  return `${String(parts.degrees).padStart(3, "0")}-${parts.minutes}'${parts.hemisphere}`;
}

/**
 * The inverse of the DDM formatters for a typed coordinate: degrees + decimal minutes + hemisphere
 * (`33-17.417'N`, `33°17.417′N`, `33 17.417 N`, `33 17.417`), or plain signed decimal degrees
 * (`-33.2917`).  A minute value of 60 or more, a wrong-axis hemisphere, an out-of-range value or
 * any other text answers `NaN` — the caller refuses it rather than guessing a position.
 */
function parseAngle(text: string, limit: number, positive: string, negative: string): number {
  const raw = text.trim();
  if (raw === "") return Number.NaN;
  if (/^[+-]?\d+(\.\d+)?$/.test(raw)) {
    const value = Number.parseFloat(raw);
    return Number.isFinite(value) && Math.abs(value) <= limit ? value : Number.NaN;
  }
  const match = /^(\d{1,3})\s*[-°º]?\s*(\d{1,2}(?:\.\d+)?)\s*['′]?\s*([A-Za-z])?$/.exec(raw);
  if (!match) return Number.NaN;
  const degrees = Number.parseInt(match[1], 10);
  const minutes = Number.parseFloat(match[2]);
  if (!Number.isFinite(minutes) || minutes >= 60 || degrees > limit) return Number.NaN;
  const hemisphere = (match[3] ?? "").toUpperCase();
  if (hemisphere !== "" && hemisphere !== positive && hemisphere !== negative) return Number.NaN;
  const signed = (hemisphere === negative ? -1 : 1) * (degrees + minutes / 60);
  return Math.abs(signed) <= limit ? signed : Number.NaN;
}

/** Parses a typed latitude in DDM or signed decimal degrees; `NaN` when it is not one. */
export function parseLatitudeDdm(text: string): number {
  return parseAngle(text, 90, "N", "S");
}

/** Parses a typed longitude in DDM or signed decimal degrees; `NaN` when it is not one. */
export function parseLongitudeDdm(text: string): number {
  return parseAngle(text, 180, "E", "W");
}

/** Zoom level → one decimal in a two-digit integer slot (`09.0` / `11.4`) or the placeholder. */
export function formatZoom(zoom: number): string {
  if (!Number.isFinite(zoom) || zoom < ZOOM_MIN || zoom > ZOOM_MAX) return TELEMETRY_PLACEHOLDER;
  return zoom.toFixed(1).padStart(4, "0");
}

/**
 * Ground metres per CSS pixel at a latitude and zoom (Web Mercator).  `NaN` when the latitude is
 * outside the projection or either value is not finite.
 */
export function metresPerPixel(latitude: number, zoom: number): number {
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(zoom) ||
    Math.abs(latitude) > MERCATOR_MAX_LATITUDE
  ) {
    return Number.NaN;
  }
  return (METRES_PER_PIXEL_AT_ZOOM_0 * Math.cos((latitude * Math.PI) / 180)) / 2 ** zoom;
}

/**
 * The representative fraction's denominator (1:N) at the CSS reference density: a CSS pixel is
 * 1/96 in, so `N = metresPerPixel × dpi / 0.0254`.  `NaN` for an unstateable position.
 */
export function scaleDenominator(latitude: number, zoom: number, dpi: number = SCALE_DPI): number {
  const mpp = metresPerPixel(latitude, zoom);
  if (!Number.isFinite(mpp) || mpp <= 0 || !Number.isFinite(dpi) || dpi <= 0) return Number.NaN;
  return (mpp * dpi) / METRES_PER_INCH;
}

/** Two significant figures — the conventional precision a scale is stated to. */
function roundToTwoSignificant(value: number): number {
  const magnitude = 10 ** (Math.floor(Math.log10(value)) - 1);
  return Math.round(value / magnitude) * magnitude;
}

/** Thousands separators without `toLocaleString`, so output does not depend on the host locale. */
function groupThousands(value: number): string {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** Metres in one international nautical mile — the unit the adaptive chart ruler speaks. */
export const METRES_PER_NAUTICAL_MILE = 1852;

/** The largest share of the map frame the adaptive ruler may claim. */
export const CHART_SCALE_MAX_SPAN_RATIO = 0.4;

/** Below this width a bar cannot be read, so the ruler hides rather than showing a token stub. */
export const CHART_SCALE_MIN_WIDTH_PX = 48;

/** The ruler's tick segments (alternating fills with rim dividers). */
export const CHART_SCALE_SEGMENTS = 4;

/** The 1-2-5 steps a nautical scale bar may land on, and the exponents they span. */
const NAUTICAL_STEP_MANTISSAS = [1, 2, 5] as const;
const NAUTICAL_MIN_EXPONENT = -5;
const NAUTICAL_MAX_EXPONENT = 6;

/** Nautical miles per CSS pixel at a latitude and zoom; `NaN` outside the projection. */
export function nauticalMilesPerPixel(latitude: number, zoom: number): number {
  const mpp = metresPerPixel(latitude, zoom);
  if (!Number.isFinite(mpp) || mpp <= 0) return Number.NaN;
  return mpp / METRES_PER_NAUTICAL_MILE;
}

/** A nice nautical distance label (`500 nm`, `2 nm`, `0.5 nm`); placeholder for a bad value. */
export function formatNauticalMiles(nauticalMiles: number): string {
  if (!Number.isFinite(nauticalMiles) || nauticalMiles <= 0) return TELEMETRY_PLACEHOLDER;
  return `${Number(nauticalMiles.toPrecision(6))} nm`;
}

export interface NauticalScaleBar {
  /** The distance the bar spans, in nautical miles. */
  nauticalMiles: number;
  /** The bar's rendered length in CSS pixels. */
  widthPx: number;
  /** The readable distance label. */
  label: string;
}

/**
 * The longest 1-2-5 × 10ⁿ nautical bar that fits `maxWidthPx`.  `null` when the position is
 * unstateable or no readable bar fits — the ruler hides instead of printing a fabricated scale.
 */
export function nauticalScaleBar(
  latitude: number,
  zoom: number,
  maxWidthPx: number,
): NauticalScaleBar | null {
  const nmPerPx = nauticalMilesPerPixel(latitude, zoom);
  if (!Number.isFinite(nmPerPx) || nmPerPx <= 0) return null;
  if (!Number.isFinite(maxWidthPx) || maxWidthPx < CHART_SCALE_MIN_WIDTH_PX) return null;
  let best: NauticalScaleBar | null = null;
  for (let exponent = NAUTICAL_MIN_EXPONENT; exponent <= NAUTICAL_MAX_EXPONENT; exponent += 1) {
    for (const mantissa of NAUTICAL_STEP_MANTISSAS) {
      const nauticalMiles = mantissa * 10 ** exponent;
      const widthPx = nauticalMiles / nmPerPx;
      if (widthPx <= maxWidthPx && (best === null || widthPx > best.widthPx)) {
        best = { nauticalMiles, widthPx, label: formatNauticalMiles(nauticalMiles) };
      }
    }
  }
  return best;
}

/**
 * Map scale → `1:50,000` (two significant figures; the HUD slot is 13ch, the widest is
 * `1:590,000,000` at zoom 0 on the equator) or the placeholder.  Stated at the map centre's
 * latitude, where the operator is reading.
 */
export function formatScale(latitude: number, zoom: number): string {
  const denominator = scaleDenominator(latitude, zoom);
  if (!Number.isFinite(denominator) || denominator <= 0) return TELEMETRY_PLACEHOLDER;
  // Two significant figures; at very high zoom the rounded value can fall below 1, which would
  // print a fractional denominator — an integer ≥ 1 is the smallest scale that reads honestly.
  const rounded = Math.round(roundToTwoSignificant(denominator));
  if (!Number.isFinite(rounded) || rounded < 1) return TELEMETRY_PLACEHOLDER;
  return `1:${groupThousands(rounded)}`;
}

/* Sounding readouts — the operator's depth unit and rounding (`units_depth` + `round_soundings` in
   `AppSettings`, carried in the S-52 preset).  S-57 encodes every chart depth in metres, so the
   conversion is one exact factor (the international foot, 0.3048 m): `formatSoundingDepth` prints
   a readout and `depthLabelExpression` (in `chartPreset.ts`) prints the chart's own sounding and
   contour labels, so the canvas and the readouts always speak the same unit. */

/** International foot — the exact definition (0.3048 m). */
export const METRES_PER_FOOT = 0.3048;

/** The operator's sounding readout unit and rounding, derived once from the settings record. */
export interface SoundingDisplay {
  /** `m` (chart metres, unconverted) or `ft` (converted). */
  unit: DepthUnit;
  /** Round the value to whole display units. */
  round: boolean;
}

/** What a chart speaks before the operator chooses anything: chart metres, unrounded. */
export const DEFAULT_SOUNDING_DISPLAY: SoundingDisplay = { unit: "m", round: false };

/**
 * One chart depth in metres → the readout string: `12.3 m`, `12 m` (rounded), `40.4 ft`,
 * `40 ft` (rounded).  A non-finite depth answers `TELEMETRY_PLACEHOLDER` — never a fabricated
 * zero (Rule 8).
 */
export function formatSoundingDepth(metres: number, display: SoundingDisplay): string {
  if (!Number.isFinite(metres)) return TELEMETRY_PLACEHOLDER;
  const feet = display.unit === "ft";
  const converted = feet ? metres / METRES_PER_FOOT : metres;
  if (display.round) return `${Math.round(converted)} ${display.unit}`;
  // A converted value carries division noise, so it is trimmed to one decimal; a metre value is
  // printed as the chart stated it (S-57 depths carry at most one decimal).
  const text = feet ? String(Math.round(converted * 10) / 10) : String(converted);
  return `${text} ${display.unit}`;
}

/* Chart status telemetry — the steady facts the status bar strip displays and the warning flags it
   carries as Badges (`ui-standards.md` §7).  Pure, like everything else here: `ChartView` owns the
   archive/coverage state and publishes the result through the status contract. */

/** What the strip prints when a cell records no sounding datum — never a guessed datum (Rule 8). */
export const DATUM_NOT_RECORDED = "not recorded";

/** The coverage states the chart reports for the live view. */
export type ChartCoverageState = "in" | "below-scale" | "outside";

/** A warning flag — the only Badge variant telemetry may carry (`ui-standards.md` §7). */
export interface ChartTelemetryFlag {
  id: string;
  label: string;
  variant: "warning";
}

/** One read-only telemetry item: a label, a value, and at most a status lamp. */
export interface ChartTelemetryStat {
  id: string;
  label: string;
  value: string;
  /** A 7 px LED-style status lamp beside the label (`aria-hidden`), never a colour-only signal. */
  lamp?: boolean;
  /**
   * The hover tooltip: what the value actually means and where it came from.  A datum the archive
   * did not report states its provenance, its source archive(s) and any neighbour conflict here.
   */
  hint?: string;
  /** True when the value needs a warning tint — a datum the cell did not self-report (Rule 8). */
  alert?: boolean;
}

/**
 * The datum the strip prints, and whether it is the archive's own statement.
 *
 * `archive` (the cell's metadata) and `tile` (its own `M_SDAT` tile feature) are the cell
 * speaking for itself.  `inferred` (an overlapping installed chart), `manual` (an operator note)
 * and `none` (nothing states one) are not — they carry a warning tint and the `notice` tooltip,
 * because a clearance figure relative to a datum the cell did not report has to say so.
 */
export function datumLabel(archive: ChartArchiveInfo): {
  value: string;
  alert: boolean;
  hint: string;
} {
  const stated = archive.sounding_datum.trim();
  const provenance = archive.datum_provenance;
  const notice = (archive.datum_notice ?? "").trim();
  if (stated === "") {
    return { value: DATUM_NOT_RECORDED, alert: true, hint: notice };
  }
  if (provenance === "archive" || provenance === "tile") {
    return {
      value: stated,
      alert: false,
      hint:
        provenance === "tile"
          ? "Read from this chart's own M_SDAT tile feature (the archive metadata records none)."
          : "",
    };
  }
  // A plain if / else chain rather than a nested ternary (review rule: no nested ternaries).
  let suffix = " (inferred)";
  if (provenance === "manual") {
    suffix = " (operator-stated)";
  } else if (archive.datum_conflict) {
    suffix = " (inferred; neighbours disagree)";
  }
  return { value: `${stated}${suffix}`, alert: true, hint: notice };
}

export interface ChartTelemetry {
  flags: ChartTelemetryFlag[];
  stats: ChartTelemetryStat[];
}

/** One sentence explaining the coverage state — shared by the notice, the map's name and the setup section. */
export function coverageNotice(archive: ChartArchiveInfo, state: ChartCoverageState): string {
  if (state === "below-scale") {
    return `Zoomed below this chart's minimum scale — chart detail starts at z${archive.min_zoom}.`;
  }
  if (state === "outside") {
    return "The view is outside this chart's bounds — chart detail is inside the outlined coverage.";
  }
  return "Chart detail is in view.";
}

/**
 * The status bar's chart telemetry for one archive + coverage state + sounding readout.
 *
 * Warning flags are the three actionable/fault states (no archive, below scale, outside coverage);
 * everything else is plain telemetry text — the fixed strip order is Chart | Datum | z | Soundings,
 * and no value is invented when there is no archive to describe.  The sounding stat carries the
 * operator's unit (the strip states what the soundings readouts speak; the lamp says soundings are
 * present) and is absent for an archive that records none.
 */
export function chartStatusTelemetry(
  archive: ChartArchiveInfo | null,
  coverage: ChartCoverageState,
  sounding: SoundingDisplay,
): ChartTelemetry {
  const flags: ChartTelemetryFlag[] = [];
  if (archive === null) {
    flags.push({ id: "chart-none", label: "No chart archive", variant: "warning" });
    return { flags, stats: [] };
  }
  if (coverage === "below-scale") {
    flags.push({
      id: "chart-below-scale",
      label: `Below chart scale — z < ${archive.min_zoom}`,
      variant: "warning",
    });
  }
  if (coverage === "outside") {
    flags.push({ id: "chart-outside", label: "Outside chart coverage", variant: "warning" });
  }
  const datum = datumLabel(archive);
  const stats: ChartTelemetryStat[] = [
    { id: "chart-title", label: "Chart", value: archive.title },
    {
      id: "chart-datum",
      label: "Datum",
      value: datum.value,
      ...(datum.hint ? { hint: datum.hint } : {}),
      ...(datum.alert ? { alert: true } : {}),
    },
    { id: "chart-zoom", label: "z", value: `${archive.min_zoom}–${archive.max_zoom}` },
  ];
  if (archive.has_soundings) {
    stats.push({
      id: "chart-soundings",
      label: "Soundings",
      value: sounding.unit,
      lamp: true,
    });
  }
  return { flags, stats };
}
