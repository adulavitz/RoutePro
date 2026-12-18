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
 * Degrees + decimal minutes + hemisphere in a fixed width — `33°17.4′N` (9) / `118°16.2′W` (10).
 *
 * Rounding works on total tenths-of-minutes so a value like 32.9999 carries into the next degree
 * (`33°00.0′N`) instead of emitting an impossible `32°60.0′`.
 */
function formatAngle(value: number, limit: number, positive: string, negative: string): string {
  if (!Number.isFinite(value) || value < -limit || value > limit) return TELEMETRY_PLACEHOLDER;
  const hemisphere = value < 0 ? negative : positive;
  let tenths = Math.round(Math.abs(value) * 60 * 10);
  const degrees = Math.floor(tenths / 600);
  tenths -= degrees * 600;
  const degreeDigits = limit > 90 ? 3 : 2;
  const minutes = (tenths / 10).toFixed(1).padStart(4, "0");
  return `${String(degrees).padStart(degreeDigits, "0")}°${minutes}′${hemisphere}`;
}

/** Cursor latitude → `DD°MM.M′N|S` (9 characters) or the placeholder. */
export function formatLatitude(degrees: number): string {
  return formatAngle(degrees, 90, "N", "S");
}

/** Cursor longitude → `DDD°MM.M′E|W` (10 characters) or the placeholder. */
export function formatLongitude(degrees: number): string {
  return formatAngle(degrees, 180, "E", "W");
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
