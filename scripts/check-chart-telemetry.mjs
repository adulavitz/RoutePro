/**
 * Chart telemetry gate — the instrument-panel readouts (`src/chartTelemetry.ts`) and the
 * telemetry/HUD conventions in `src/App.css` / `ChartView.tsx` / `AppStatusBar.tsx`
 * (`ui-standards.md` §7).
 *
 * Five things this gate exists to catch, none of which `npx tsc --noEmit` can see:
 *
 *   1. **Fixed-width formatting.** Lat/lon, zoom and scale strings must keep a constant character
 *      count across every value in range, carry minutes into the next degree instead of emitting
 *      `60.0′`, and answer the placeholder — never a fabricated zero — for an unstateable value.
 *   2. **Zero-reflow chrome.** Every live numeric readout sets `font-variant-numeric: tabular-nums`
 *      and a fixed `ch` slot; the HUD is `pointer-events: none`, centered along the bottom edge,
 *      and reads scheme-safe `--chart-*` tokens only (no hex/rgb literal) — the dedicated
 *      `--chart-hud-surface` ground, `--chart-text` ink and `--chart-rim` hairline.  The adaptive
 *      nautical ruler is **frameless** (no plate/border/radius): `--chart-text` ink, a bold label
 *      with the scheme-scoped `--chart-halo-*` halo (light in Day, dark in Dusk/Night), and the
 *      alternating tick segments — measured against the HUD capsule.
 *   3. **Telemetry is not alert chrome.** `Badge` stays reserved for warning/fault/actionable
 *      states: the chart's steady telemetry is published by `chartStatusTelemetry` (warning flags
 *      typed `variant: "warning"` + plain-text stats) and rendered in the status bar strip —
 *      `ChartView` renders no `Badge`, and the retired facts bar / note are gone.  The map is
 *      full-bleed (absolute inset-0 container, no border/radius) and its notices overlay the frame.
 *   4. **The ruler's maths.** The 1-2-5 × 10ⁿ nautical bar fits the measured span, answers `null`
 *      when no readable bar fits, and the view measures with a `ResizeObserver` on the map frame.
 *   5. **The status contract.** `AppStatusBar` renders the chart flags/stats and the retired mode
 *      readout is gone; `App` posts no permanent "Ready." message and no Theme stat.
 *
 * Run directly: `npm run check:telemetry`.  The TS module is imported through Node's type
 * stripping, exactly as `check-chart-palette.mjs` does.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { matchingBrace, parseBlocks, stripComments } from "./css-blocks.mjs";
import { contrastRatio } from "../src/chartPalette.ts";
import {
  CHART_SCALE_MAX_SPAN_RATIO,
  CHART_SCALE_MIN_WIDTH_PX,
  CHART_SCALE_SEGMENTS,
  DATUM_NOT_RECORDED,
  METRES_PER_FOOT,
  METRES_PER_NAUTICAL_MILE,
  TELEMETRY_PLACEHOLDER,
  chartStatusTelemetry,
  coverageNotice,
  formatLatitude,
  formatLatitudeDdm,
  formatLongitude,
  formatLongitudeDdm,
  formatNauticalMiles,
  formatScale,
  formatSoundingDepth,
  formatZoom,
  metresPerPixel,
  nauticalMilesPerPixel,
  nauticalScaleBar,
  scaleDenominator,
} from "../src/chartTelemetry.ts";
import {
  EARTH_MEAN_RADIUS_M,
  EMPTY_MEASURE_STATE,
  EMPTY_MEASURE_SUMMARY,
  MEASUREMENT_SOURCE_ID,
  MEASURE_CLICK_DUPLICATE_TOLERANCE_PX,
  MEASURE_FINISH_CLICK_GUARD_MS,
  MIN_MEASURE_LEG_METRES,
  buildMeasurement,
  draftReadout,
  formatBearingTrue,
  formatMeasureDistance,
  formatRangeBearing,
  haversineMetres,
  initialTrueBearingDeg,
  isMeasureActive,
  labelAnchor,
  legsFor,
  measureFeatureCollection,
  measureLeg,
  measureSummary,
  measurementTagText,
  midpointLngLat,
  polylineLegLabel,
  polylineScratchpadRows,
  polylineScratchpadTsv,
  reduceMeasureState,
  totalMetres,
  wrapBearingDeg,
} from "../src/chartMeasure.ts";
import {
  DEFAULT_VRM_EBL_BEARING_DEG,
  DEFAULT_VRM_EBL_RANGE_M,
  MAX_VRM_EBL_RANGE_M,
  MIN_VRM_EBL_RANGE_M,
  VRM_EBL_LAYER_IDS,
  VRM_EBL_MAX_COUNT_DEFAULT,
  VRM_EBL_MAX_COUNT_MAX,
  VRM_EBL_MAX_COUNT_MIN,
  VRM_EBL_RING_SEGMENTS,
  VRM_EBL_SOURCE_ID,
  armVrmEblPlacement,
  bearingEndpoint,
  clampRangeMetres,
  clampVrmEblMaxCount,
  clearVrmEblInstances,
  closeVrmEblInstance,
  createVrmEblInstance,
  createVrmEblState,
  destinationPoint,
  disarmVrmEblPlacement,
  enforceVrmEblMaxCount,
  handlePoint,
  isToolOverlaySourceId,
  rangeHandlePoint,
  ringVertices,
  setActiveVrmEbl,
  updateVrmEblInstance,
  vrmEblFeatureCollection,
  vrmEblLabel,
  vrmEblMenuState,
  vrmEblReadout,
  withVrmEblPatch,
} from "../src/vrmEbl.ts";
import { VOYAGE_SOURCE_ID } from "../src/voyage.ts";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const APP_CSS = path.join(REPO_ROOT, "src", "App.css");
const THEME_CSS = path.join(REPO_ROOT, "src", "styles", "theme.css");
const UI_CSS = path.join(REPO_ROOT, "src", "components", "ui", "ui.css");
const CHART_VIEW = path.join(REPO_ROOT, "src", "components", "ChartView.tsx");
const DISPLAY_SECTION = path.join(
  REPO_ROOT,
  "src",
  "components",
  "SetupDisplaySection.tsx",
);
const CHARTS_SECTION = path.join(REPO_ROOT, "src", "components", "SetupChartsSection.tsx");
const DEPTHS_SECTION = path.join(REPO_ROOT, "src", "components", "SetupDepthsSection.tsx");
const TEXT_SYMBOLS_SECTION = path.join(REPO_ROOT, "src", "components", "SetupTextSymbolsSection.tsx");
const CHART_FEATURES_SECTION = path.join(
  REPO_ROOT,
  "src",
  "components",
  "SetupChartFeaturesSection.tsx",
);
const TIDES_CURRENTS_SECTION = path.join(
  REPO_ROOT,
  "src",
  "components",
  "SetupTidesCurrentsSection.tsx",
);
const UNITS_SECTION = path.join(REPO_ROOT, "src", "components", "SetupUnitsSection.tsx");
const VESSEL_SECTION = path.join(REPO_ROOT, "src", "components", "SetupVesselSection.tsx");
const WORKSPACE_SECTION = path.join(
  REPO_ROOT,
  "src",
  "components",
  "SetupWorkspaceSection.tsx",
);
const SETUP_DRAWER = path.join(REPO_ROOT, "src", "components", "SetupDrawer.tsx");
const STATUS_BAR = path.join(REPO_ROOT, "src", "components", "AppStatusBar.tsx");
const INSPECTOR = path.join(REPO_ROOT, "src", "components", "ChartFeatureInspector.tsx");
const APP_TSX = path.join(REPO_ROOT, "src", "App.tsx");

const problems = [];
const fail = (message) => problems.push(message);

const read = (file) => fs.readFileSync(file, "utf8");

/* 1 — fixed-width formatting -------------------------------------------------- */

const PLACEHOLDER = "—";
if (TELEMETRY_PLACEHOLDER !== PLACEHOLDER) {
  fail(`TELEMETRY_PLACEHOLDER must be "${PLACEHOLDER}" (found "${TELEMETRY_PLACEHOLDER}")`);
}

const LAT_SAMPLES = [-90, -33.2908, -0.0001, 0, 5.1, 32.99999, 33.2908, 89.99999, 90];
for (const value of LAT_SAMPLES) {
  const text = formatLatitude(value);
  if (!/^\d{2}°\d{2}\.\d{3}′[NS]$/.test(text)) {
    fail(`formatLatitude(${value}) → "${text}" is not ` + "`DD°MM.MMM′N|S` (0.001′)");
  }
  if (text.length !== 11) fail(`formatLatitude(${value}) → "${text}" is ${text.length} chars, not 11`);
  if (text.slice(-1) !== (value < 0 ? "S" : "N")) {
    fail(`formatLatitude(${value}) → "${text}" has the wrong hemisphere`);
  }
}
const LON_SAMPLES = [-180, -118.2704, -0.0001, 0, 5.1, 33.2908, 179.99999, 180];
for (const value of LON_SAMPLES) {
  const text = formatLongitude(value);
  if (!/^\d{3}°\d{2}\.\d{3}′[EW]$/.test(text)) {
    fail(`formatLongitude(${value}) → "${text}" is not ` + "`DDD°MM.MMM′E|W` (0.001′)");
  }
  if (text.length !== 12) {
    fail(`formatLongitude(${value}) → "${text}" is ${text.length} chars, not 12`);
  }
  if (text.slice(-1) !== (value < 0 ? "W" : "E")) {
    fail(`formatLongitude(${value}) → "${text}" has the wrong hemisphere`);
  }
}
// 0.001′ rounding carries into the next degree at 59.9995′.
if (formatLatitude(32.9999999) !== "33°00.000′N") {
  fail(`formatLatitude(32.9999999) → "${formatLatitude(32.9999999)}" must carry to 33°00.000′N`);
}
if (formatLongitude(179.9999999) !== "180°00.000′E") {
  fail(`formatLongitude(179.9999999) → "${formatLongitude(179.9999999)}" must carry to 180°00.000′E`);
}
for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 90.1, -90.1]) {
  if (formatLatitude(bad) !== PLACEHOLDER) fail(`formatLatitude(${bad}) must answer the placeholder`);
}
for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 180.1, -180.1]) {
  if (formatLongitude(bad) !== PLACEHOLDER) {
    fail(`formatLongitude(${bad}) must answer the placeholder`);
  }
}
// The route card's compact DDM — the mockup's `29-07.600'N` / `090-13.010'W`, same 0.001′ rounding.
for (const value of LAT_SAMPLES) {
  const text = formatLatitudeDdm(value);
  if (!/^\d{2}-\d{2}\.\d{3}'[NS]$/.test(text)) {
    fail(`formatLatitudeDdm(${value}) → "${text}" is not ` + "`DD-MM.MMM'N|S`");
  }
  if (text.length !== 11) {
    fail(`formatLatitudeDdm(${value}) → "${text}" is ${text.length} chars, not 11`);
  }
  if (text.slice(-1) !== (value < 0 ? "S" : "N")) {
    fail(`formatLatitudeDdm(${value}) → "${text}" has the wrong hemisphere`);
  }
}
for (const value of LON_SAMPLES) {
  const text = formatLongitudeDdm(value);
  if (!/^\d{3}-\d{2}\.\d{3}'[EW]$/.test(text)) {
    fail(`formatLongitudeDdm(${value}) → "${text}" is not ` + "`DDD-MM.MMM'E|W`");
  }
  if (text.length !== 12) {
    fail(`formatLongitudeDdm(${value}) → "${text}" is ${text.length} chars, not 12`);
  }
}
if (formatLatitudeDdm(29 + 7.6 / 60) !== "29-07.600'N") {
  fail(`formatLatitudeDdm(29°07.600') → "${formatLatitudeDdm(29 + 7.6 / 60)}" must be 29-07.600'N`);
}
if (formatLongitudeDdm(-(90 + 13.01 / 60)) !== "090-13.010'W") {
  fail(
    `formatLongitudeDdm(090°13.010'W) → "${formatLongitudeDdm(-(90 + 13.01 / 60))}" must be 090-13.010'W`,
  );
}
if (formatLatitudeDdm(32.9999999) !== "33-00.000'N") {
  fail(`formatLatitudeDdm(32.9999999) must carry to 33-00.000'N`);
}
for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 90.1]) {
  if (formatLatitudeDdm(bad) !== PLACEHOLDER) fail(`formatLatitudeDdm(${bad}) must answer the placeholder`);
}
for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 180.1]) {
  if (formatLongitudeDdm(bad) !== PLACEHOLDER) {
    fail(`formatLongitudeDdm(${bad}) must answer the placeholder`);
  }
}

for (const zoom of [0, 1, 9, 11.42, 24]) {
  const text = formatZoom(zoom);
  if (!/^\d{2}\.\d$/.test(text) || text.length !== 4) {
    fail(`formatZoom(${zoom}) → "${text}" is not a fixed 4-character ` + "`DD.D`");
  }
}
if (formatZoom(9) !== "09.0") fail(`formatZoom(9) → "${formatZoom(9)}" must be "09.0"`);
if (formatZoom(11.42) !== "11.4") fail(`formatZoom(11.42) → "${formatZoom(11.42)}" must be "11.4"`);
for (const bad of [-0.1, 24.1, Number.NaN, Number.POSITIVE_INFINITY]) {
  if (formatZoom(bad) !== PLACEHOLDER) fail(`formatZoom(${bad}) must answer the placeholder`);
}

/* metresPerPixel / scaleDenominator / formatScale ----------------------------- */

const near = (a, b, tolerance = 1e-9) =>
  Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(b));

for (let zoom = 0; zoom < 20; zoom += 1) {
  if (!near(metresPerPixel(0, zoom + 1), metresPerPixel(0, zoom) / 2)) {
    fail(`metresPerPixel(0, ${zoom + 1}) must be half metresPerPixel(0, ${zoom})`);
  }
}
if (!near(metresPerPixel(60, 10), metresPerPixel(0, 10) * 0.5, 1e-9)) {
  fail("metresPerPixel(60, 10) must be half the equatorial resolution (cos 60° = 0.5)");
}
if (!(metresPerPixel(0, 0) > 0)) fail("metresPerPixel must be positive at the equator");
for (const [lat, zoom] of [
  [86, 5],
  [Number.NaN, 5],
  [0, Number.NaN],
  [Number.POSITIVE_INFINITY, 5],
]) {
  if (!Number.isNaN(metresPerPixel(lat, zoom))) {
    fail(`metresPerPixel(${lat}, ${zoom}) must be NaN outside the projection`);
  }
}

const mpp = metresPerPixel(33.3, 9);
if (!near(scaleDenominator(33.3, 9), (mpp * 96) / 0.0254)) {
  fail("scaleDenominator must be metresPerPixel × 96 / 0.0254");
}
if (!(scaleDenominator(33.3, 10) < scaleDenominator(33.3, 9))) {
  fail("scaleDenominator must shrink as zoom increases");
}
for (const [lat, zoom, dpi] of [
  [86, 5, 96],
  [33, Number.NaN, 96],
  [33, 9, 0],
  [33, 9, Number.NaN],
]) {
  if (!Number.isNaN(scaleDenominator(lat, zoom, dpi))) {
    fail(`scaleDenominator(${lat}, ${zoom}, ${dpi}) must be NaN for an unstateable position`);
  }
}

let previousDenominator = Number.POSITIVE_INFINITY;
for (let zoom = 0; zoom <= 24; zoom += 1) {
  const text = formatScale(33.3, zoom);
  if (!/^1:[\d,]+$/.test(text)) {
    fail(`formatScale(33.3, ${zoom}) → "${text}" is not ` + "`1:N`");
    continue;
  }
  const denominator = Number(text.slice(2).replace(/,/g, ""));
  if (!(denominator >= 1) || !Number.isFinite(denominator)) {
    fail(`formatScale(33.3, ${zoom}) → "${text}" has no honest positive denominator`);
  }
  if (denominator > previousDenominator) {
    fail(`formatScale(33.3, ${zoom}) → "${text}" grew as zoom increased`);
  }
  previousDenominator = denominator;
  const magnitude = 10 ** (Math.floor(Math.log10(denominator)) - 1);
  if (Math.round(denominator / magnitude) * magnitude !== denominator) {
    fail(`formatScale(33.3, ${zoom}) → "${text}" is not rounded to two significant figures`);
  }
}
for (const [lat, zoom] of [
  [33.3, Number.NaN],
  [86, 5],
  [Number.NaN, 9],
]) {
  if (formatScale(lat, zoom) !== PLACEHOLDER) {
    fail(`formatScale(${lat}, ${zoom}) must answer the placeholder`);
  }
}

/* nautical ruler helpers ------------------------------------------------------ */

if (METRES_PER_NAUTICAL_MILE !== 1852) {
  fail("METRES_PER_NAUTICAL_MILE must be the international nautical mile (1852 m)");
}
if (!(CHART_SCALE_MAX_SPAN_RATIO > 0 && CHART_SCALE_MAX_SPAN_RATIO <= 0.5)) {
  fail("CHART_SCALE_MAX_SPAN_RATIO must cap the ruler to a share of the map frame");
}
if (!(CHART_SCALE_MIN_WIDTH_PX > 0)) {
  fail("CHART_SCALE_MIN_WIDTH_PX must be a positive readable width");
}
if (!(Number.isInteger(CHART_SCALE_SEGMENTS) && CHART_SCALE_SEGMENTS >= 2)) {
  fail("CHART_SCALE_SEGMENTS must be at least 2 (alternating segments)");
}
for (const zoom of [0, 5, 9, 14]) {
  const expected = metresPerPixel(0, zoom) / METRES_PER_NAUTICAL_MILE;
  if (!near(nauticalMilesPerPixel(0, zoom), expected)) {
    fail(`nauticalMilesPerPixel(0, ${zoom}) must be metresPerPixel / 1852`);
  }
}
for (const [lat, zoom] of [
  [86, 5],
  [Number.NaN, 5],
  [0, Number.NaN],
]) {
  if (!Number.isNaN(nauticalMilesPerPixel(lat, zoom))) {
    fail(`nauticalMilesPerPixel(${lat}, ${zoom}) must be NaN outside the projection`);
  }
}
if (formatNauticalMiles(2) !== "2 nm") {
  fail(`formatNauticalMiles(2) → "${formatNauticalMiles(2)}" must be "2 nm"`);
}
if (formatNauticalMiles(0.5) !== "0.5 nm") {
  fail(`formatNauticalMiles(0.5) → "${formatNauticalMiles(0.5)}" must be "0.5 nm"`);
}
for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
  if (formatNauticalMiles(bad) !== PLACEHOLDER) {
    fail(`formatNauticalMiles(${bad}) must answer the placeholder`);
  }
}

/** True when a distance is exactly 1/2/5 × 10ⁿ — the steps a scale bar may land on. */
function isNiceNautical(value) {
  const exponent = Math.floor(Math.log10(value) + 1e-9);
  const mantissa = value / 10 ** exponent;
  return [1, 2, 5].some((step) => Math.abs(mantissa - step) < 1e-9);
}

for (const zoom of [2, 5, 8, 11, 14]) {
  const maxWidthPx = 120;
  const bar = nauticalScaleBar(33.3, zoom, maxWidthPx);
  if (bar === null) {
    fail(`nauticalScaleBar(33.3, ${zoom}, ${maxWidthPx}) must return a bar`);
    continue;
  }
  if (!isNiceNautical(bar.nauticalMiles)) {
    fail(`nauticalScaleBar(...) chose ${bar.nauticalMiles} nm, not a 1-2-5 step`);
  }
  if (!(bar.widthPx > 0 && bar.widthPx <= maxWidthPx)) {
    fail(`nauticalScaleBar(...) width ${bar.widthPx}px is outside (0, ${maxWidthPx}]`);
  }
  if (!near(bar.widthPx, bar.nauticalMiles / nauticalMilesPerPixel(33.3, zoom), 1e-9)) {
    fail("nauticalScaleBar(...) width must equal distance / nauticalMilesPerPixel");
  }
  if (bar.label !== formatNauticalMiles(bar.nauticalMiles)) {
    fail(`nauticalScaleBar(...) label "${bar.label}" must match formatNauticalMiles`);
  }
}
for (const [lat, zoom, maxWidthPx] of [
  [86, 5, 120],
  [Number.NaN, 5, 120],
  [33.3, Number.NaN, 120],
  [33.3, 9, CHART_SCALE_MIN_WIDTH_PX - 1],
  [33.3, 9, 0],
]) {
  if (nauticalScaleBar(lat, zoom, maxWidthPx) !== null) {
    fail(`nauticalScaleBar(${lat}, ${zoom}, ${maxWidthPx}) must be null`);
  }
}

/* sounding readouts (the depth unit + rounding) --------------------------------- */

if (METRES_PER_FOOT !== 0.3048) {
  fail("METRES_PER_FOOT must be the exact international foot (0.3048 m)");
}
const METRES_DISPLAY = { unit: "m", round: false };
const METRES_ROUNDED = { unit: "m", round: true };
const FEET_DISPLAY = { unit: "ft", round: false };
const FEET_ROUNDED = { unit: "ft", round: true };
for (const [metres, display, expected] of [
  [12.3, METRES_DISPLAY, "12.3 m"],
  [12.3, METRES_ROUNDED, "12 m"],
  [12.5, METRES_ROUNDED, "13 m"],
  [1, FEET_DISPLAY, "3.3 ft"],
  [1, FEET_ROUNDED, "3 ft"],
  [12.3, FEET_DISPLAY, "40.4 ft"],
  [12.3, FEET_ROUNDED, "40 ft"],
  [0, METRES_DISPLAY, "0 m"],
]) {
  const text = formatSoundingDepth(metres, display);
  if (text !== expected) {
    fail(
      `formatSoundingDepth(${metres}, ${display.unit}${display.round ? ", rounded" : ""}) → ` +
        `"${text}" must be "${expected}"`,
    );
  }
}
for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
  for (const display of [METRES_DISPLAY, FEET_DISPLAY]) {
    if (formatSoundingDepth(bad, display) !== PLACEHOLDER) {
      fail(`formatSoundingDepth(${bad}, ${display.unit}) must answer the placeholder`);
    }
  }
}
// A rounding preference only ever removes digits — the unit suffix survives it.
if (!formatSoundingDepth(12.3, METRES_ROUNDED).endsWith(" m")) {
  fail("a rounded metre readout must still state its unit");
}
if (!formatSoundingDepth(12.3, FEET_DISPLAY).endsWith(" ft")) {
  fail("a converted readout must state the operator's unit");
}

/* chart status telemetry (the status bar strip) ------------------------------- */

/** A complete `ChartArchiveInfo` for the composition checks — nothing optional left undefined. */
const SAMPLE_ARCHIVE = {
  archive_id: "f9ad96db76ef5473",
  file_name: "tampa-bay.pmtiles",
  bytes: 123456,
  title: "Tampa Bay & Approaches",
  min_zoom: 9,
  max_zoom: 14,
  bounds: {
    min_longitude: -83.2,
    min_latitude: 27.3,
    max_longitude: -82.4,
    max_latitude: 28.2,
  },
  center_longitude: -82.8,
  center_latitude: 27.75,
  center_zoom: 11,
  tile_type: "mvt",
  archive_tile_compression: "pbf",
  content_type: "application/vnd.pmtiles",
  content_encoding: "identity",
  clustered: true,
  vector_layers: ["depare", "soundg"],
  vector_layer_zoom: [
    { id: "depare", min_zoom: 9, max_zoom: 14 },
    { id: "soundg", min_zoom: 13, max_zoom: 14 },
  ],
  has_soundings: true,
  sounding_datum: "MLLW",
  vertical_datum: "",
  // The archive states its own datum: no warning tint, no tooltip.
  datum_provenance: "archive",
  datum_conflict: false,
  datum_notice: "",
  cscl: 40000,
  band: "",
};

/** The sounding readout the strip is composed against (metres, unrounded by default). */
const SOUNDING = METRES_DISPLAY;

const noArchive = chartStatusTelemetry(null, "in", SOUNDING);
if (noArchive.stats.length !== 0) {
  fail("chartStatusTelemetry(null, …) must not invent stats for an archive that does not exist");
}
if (noArchive.flags.length !== 1 || noArchive.flags[0].id !== "chart-none") {
  fail("chartStatusTelemetry(null, …) must carry exactly the No chart archive warning flag");
}
const noArchiveBelow = chartStatusTelemetry(null, "below-scale", SOUNDING);
if (noArchiveBelow.flags.length !== 1 || noArchiveBelow.flags[0].id !== "chart-none") {
  fail("chartStatusTelemetry(null, …) must not also claim a coverage warning with no archive");
}

const inside = chartStatusTelemetry(SAMPLE_ARCHIVE, "in", SOUNDING);
if (inside.flags.length !== 0) {
  fail("chartStatusTelemetry(archive, \"in\") must carry no warning flags");
}
const STAT_ORDER = ["chart-title", "chart-datum", "chart-zoom", "chart-soundings"];
const statIds = inside.stats.map((stat) => stat.id);
if (statIds.join(",") !== STAT_ORDER.join(",")) {
  fail(`chartStatusTelemetry strip order must be ${STAT_ORDER.join(" | ")} (found ${statIds.join(" | ")})`);
}
for (const retired of ["chart-id", "chart-tiles"]) {
  if (statIds.includes(retired)) {
    fail(`the status strip must not carry the retired ${retired} readout`);
  }
}
const statById = Object.fromEntries(inside.stats.map((stat) => [stat.id, stat]));
if (statById["chart-title"]?.value !== SAMPLE_ARCHIVE.title) {
  fail("chart-title must carry the archive title");
}
if (statById["chart-datum"]?.value !== SAMPLE_ARCHIVE.sounding_datum) {
  fail("chart-datum must carry the archive's recorded sounding datum");
}
if (statById["chart-zoom"]?.value !== "9–14") {
  fail(`chart-zoom must read "9–14" (found "${statById["chart-zoom"]?.value}")`);
}
if (statById["chart-soundings"]?.value !== "m") {
  fail(
    `chart-soundings must carry the operator's sounding unit ("m", found "${statById["chart-soundings"]?.value}")`,
  );
}
if (statById["chart-soundings"]?.lamp !== true) {
  fail("chart-soundings must carry the status lamp");
}
const feet = chartStatusTelemetry(SAMPLE_ARCHIVE, "in", FEET_DISPLAY);
if (feet.stats.find((stat) => stat.id === "chart-soundings")?.value !== "ft") {
  fail("chart-soundings must follow the operator's depth unit (ft)");
}
const unrecorded = chartStatusTelemetry({ ...SAMPLE_ARCHIVE, sounding_datum: "" }, "in", SOUNDING);
if (unrecorded.stats.find((stat) => stat.id === "chart-datum")?.value !== DATUM_NOT_RECORDED) {
  fail(`an archive with no recorded datum must read "${DATUM_NOT_RECORDED}" — never a guessed datum`);
}
if (DATUM_NOT_RECORDED !== "not recorded") {
  fail(`DATUM_NOT_RECORDED must be "not recorded" (found "${DATUM_NOT_RECORDED}")`);
}
// --- Sounding-datum provenance (A3 / Tier B) ------------------------------------------------
// The strip names the provenance whenever the cell did not report the datum itself, tints that stat
// and carries the Rust-composed notice as its tooltip; an archive's own datum stays plain.
const ownDatum = inside.stats.find((stat) => stat.id === "chart-datum");
if (ownDatum?.alert || ownDatum?.hint) {
  fail("an archive-stated datum must stay plain text with no warning tint and no tooltip");
}
const tileDatum = chartStatusTelemetry(
  { ...SAMPLE_ARCHIVE, datum_provenance: "tile", datum_notice: "" },
  "in",
  SOUNDING,
).stats.find((stat) => stat.id === "chart-datum");
if (tileDatum?.value !== "MLLW" || tileDatum?.alert) {
  fail("a datum read from the archive's own tiles reads plain, with its own tooltip sentence");
}
if (!tileDatum?.hint?.includes("M_SDAT")) {
  fail("a tile-stated datum must name the M_SDAT tile feature in its tooltip");
}
const inferredNotice = 'Sounding datum "MLG" is inferred from 1 overlapping installed chart (a1b2).';
const inferredDatum = chartStatusTelemetry(
  {
    ...SAMPLE_ARCHIVE,
    sounding_datum: "MLG",
    datum_provenance: "inferred",
    datum_notice: inferredNotice,
  },
  "in",
  SOUNDING,
).stats.find((stat) => stat.id === "chart-datum");
if (inferredDatum?.value !== "MLG (inferred)" || inferredDatum?.alert !== true) {
  fail(`an inferred datum must read "MLG (inferred)" with a warning tint (found ${inferredDatum?.value})`);
}
if (inferredDatum?.hint !== inferredNotice) {
  fail("an inferred datum's tooltip must be the Rust-composed provenance notice");
}
const conflictDatum = chartStatusTelemetry(
  {
    ...SAMPLE_ARCHIVE,
    sounding_datum: "MLG",
    datum_provenance: "inferred",
    datum_conflict: true,
    datum_notice: inferredNotice,
  },
  "in",
  SOUNDING,
).stats.find((stat) => stat.id === "chart-datum");
if (!conflictDatum?.value?.includes("neighbours disagree")) {
  fail("a conflicting inferred datum must say so in its value");
}
const manualDatum = chartStatusTelemetry(
  { ...SAMPLE_ARCHIVE, sounding_datum: "MLLW", datum_provenance: "manual", datum_notice: "n" },
  "in",
  SOUNDING,
).stats.find((stat) => stat.id === "chart-datum");
if (manualDatum?.value !== "MLLW (operator-stated)" || manualDatum?.alert !== true) {
  fail("an operator-stated datum must read (operator-stated) with a warning tint");
}
const bareDatum = chartStatusTelemetry(
  { ...SAMPLE_ARCHIVE, sounding_datum: "", datum_provenance: "none", datum_notice: "" },
  "in",
  SOUNDING,
).stats.find((stat) => stat.id === "chart-datum");
if (bareDatum?.value !== DATUM_NOT_RECORDED || bareDatum?.alert !== true) {
  fail("a datum no tier could state must read not-recorded and keep the warning tint");
}
for (const stat of inside.stats) {
  if (!stat.value) {
    fail(`${stat.id} must carry a value — an empty telemetry slot is a fabricated blank`);
  }
  if (!stat.label) fail(`${stat.id} must carry a label`);
}
const quiet = chartStatusTelemetry({ ...SAMPLE_ARCHIVE, has_soundings: false }, "in", SOUNDING);
if (quiet.stats.some((stat) => stat.id === "chart-soundings")) {
  fail("chart-soundings must be absent for an archive with no soundings");
}
for (const [state, flagId, needle] of [
  ["below-scale", "chart-below-scale", "z < 9"],
  ["outside", "chart-outside", "Outside chart coverage"],
]) {
  const telemetry = chartStatusTelemetry(SAMPLE_ARCHIVE, state, SOUNDING);
  if (telemetry.flags.length !== 1 || telemetry.flags[0].id !== flagId) {
    fail(`chartStatusTelemetry(archive, "${state}") must carry exactly the ${flagId} warning flag`);
  }
  if (!telemetry.flags[0].label.includes(needle)) {
    fail(`the ${flagId} flag label must name the reason ("${needle}")`);
  }
  for (const flag of telemetry.flags) {
    if (flag.variant !== "warning") {
      fail(`chart telemetry flag ${flag.id} must be a warning Badge only (ui-standards §7)`);
    }
  }
  if (telemetry.stats.length !== inside.stats.length) {
    fail(`a coverage warning must not drop the telemetry stats (${state})`);
  }
}
if (!coverageNotice(SAMPLE_ARCHIVE, "below-scale").includes("z9")) {
  fail("coverageNotice(below-scale) must name the archive's minimum zoom");
}
if (!coverageNotice(SAMPLE_ARCHIVE, "outside").includes("outside")) {
  fail("coverageNotice(outside) must explain the bounds fallback");
}
if (coverageNotice(SAMPLE_ARCHIVE, "in") !== "Chart detail is in view.") {
  fail("coverageNotice(in) must stay the in-view sentence");
}

/* 2 — zero-reflow and scheme-safe chrome in App.css --------------------------- */

const css = stripComments(read(APP_CSS));
const uiCss = stripComments(read(UI_CSS));

/** The body of one flat top-level rule, or null when the selector is absent. */
function ruleBody(selector) {
  const marker = `${selector} {`;
  const start = css.indexOf(marker);
  if (start === -1) return null;
  const open = start + marker.length - 1;
  const close = css.indexOf("}", open);
  return close === -1 ? null : css.slice(open + 1, close);
}

function expectRule(selector) {
  const body = ruleBody(selector);
  if (body === null) fail(`App.css is missing the ${selector} rule`);
  return body;
}

function expectDecl(selector, declaration) {
  const body = expectRule(selector);
  if (body !== null && !body.includes(declaration)) {
    fail(`${selector} must declare ${declaration}`);
  }
}

/** The body of the first flat rule whose selector text contains `fragment` (e.g. a scoped rule). */
function ruleBodyContaining(fragment) {
  const index = css.indexOf(fragment);
  if (index === -1) return null;
  const open = css.indexOf("{", index);
  const close = css.indexOf("}", index);
  if (open === -1 || (close !== -1 && close < open)) return null; // the fragment is not a selector
  const end = css.indexOf("}", open);
  return end === -1 ? null : css.slice(open + 1, end);
}

/* Edge grip (Phase 13A): strengthened with existing tokens — no theme branch.  --border-strong
   measures 2.08:1 on the Day sea (#c9edff) against 1.20:1 for --border, and the light theme
   remaps all three tokens, so one rule is legible in both themes. */
expectDecl(".ui-btn.context-grip", "background: var(--surface-card);");
expectDecl(".ui-btn.context-grip", "border-color: var(--border-strong);");
expectDecl(".ui-btn.context-grip", "box-shadow: var(--shadow-raised);");
const gripBody = ruleBody(".ui-btn.context-grip");
if (gripBody !== null && /(#[0-9a-f]{3,8}\b|rgba?\()/i.test(gripBody)) {
  fail(".ui-btn.context-grip must read tokens only — no raw colour literal");
}
if (/\[data-theme[^\]]*\]\s*\.ui-btn\.context-grip/.test(css)) {
  fail("the edge grip must not branch on [data-theme] — the light theme remaps the same tokens");
}
/* The setup drawer's own handle docks to the panel's OUTER edge while the drawer is open (the three
   `--w-*` offsets mirror the drawer's open widths), so the 72 px tab never sits over the body's
   label column; it stays the same toggle / drag control in both states. */
expectDecl(".ui-btn.setup-drawer__handle", "touch-action: none;");
expectDecl(".ui-btn.setup-drawer__handle", "left var(--transition-base),");
expectDecl(".ui-btn.setup-drawer__handle--w-rail", "left: 56px;");
expectDecl(".ui-btn.setup-drawer__handle--w-rail-expanded", "left: 224px;");
expectDecl(".ui-btn.setup-drawer__handle--w-section", "left: 320px;");
for (const selector of [
  ".ui-btn.setup-drawer__handle--w-rail",
  ".ui-btn.setup-drawer__handle--w-rail-expanded",
  ".ui-btn.setup-drawer__handle--w-section",
]) {
  const handleBody = ruleBody(selector);
  if (handleBody !== null && /(#[0-9a-f]{3,8}\b|rgba?\()/i.test(handleBody)) {
    fail(`${selector} must read tokens only — no raw colour literal`);
  }
}
if (!read(SETUP_DRAWER).includes("setup-drawer__handle--w-${drawerWidth}")) {
  fail(
    "SetupDrawer.tsx must add the `.setup-drawer__handle--w-<width>` modifier while the drawer is open, so the handle docks clear of the drawer body",
  );
}
if (!read(SETUP_DRAWER).includes("const drawerWidth = drawerWidthFor(state.level, state.railMode);")) {
  fail("SetupDrawer.tsx must compute the drawer width once and hand it to both the panel and the handle");
}

/* Submenu / segmented tab standard (Rule 7 navigation): the selected tab is a TEAL tile with white
   copy driven by semantic tokens — `--tab-active-bg`, `--tab-active-fg`, `--tab-border` — declared
   in the dark `:root` and the light remap (Day / Dusk / Night reach them through the theme), never
   the operational blue (`--accent` belongs to the toggle switches and primary buttons).  The gate
   measures the three pairs the standard promises: white label on the tile ≥ 4.5:1, the tile on its
   card ≥ 3:1, and the unselected rim on its card ≥ 3:1 (so an unselected tab reads as a control). */
const themeBlocks = parseBlocks(read(THEME_CSS), "theme.css");
const TAB_TOKENS = ["--tab-active-bg", "--tab-active-fg", "--tab-border"];
for (const selector of [":root", "[data-theme=light]"]) {
  const themeBlock = themeBlocks.get(selector);
  if (!themeBlock) {
    fail(`theme.css must declare the ${selector} token block (submenu tab tokens)`);
    continue;
  }
  for (const token of TAB_TOKENS) {
    const value = themeBlock.get(token);
    if (!value) {
      fail(`theme.css ${selector} must declare ${token} — the submenu-tab standard's semantic token`);
    } else if (!/^#[0-9a-f]{6}$/i.test(value)) {
      fail(`${selector} ${token} must be a 6-digit hex colour (found "${value}")`);
    }
  }
  const tabBg = themeBlock.get("--tab-active-bg");
  const tabFg = themeBlock.get("--tab-active-fg");
  const tabRim = themeBlock.get("--tab-border");
  const tabCard = themeBlock.get("--surface-card");
  const tabAccent = themeBlock.get("--accent");
  if (!tabBg || !tabFg || !tabRim || !tabCard || !/^#[0-9a-f]{6}$/i.test(tabBg)) continue;
  if (tabBg.toLowerCase() === (tabAccent ?? "").toLowerCase()) {
    fail(
      `${selector}: --tab-active-bg must be the teal tab fill, not --accent — blue belongs to toggle switches and primary buttons`,
    );
  }
  const [tabR, tabG, tabB] = [1, 3, 5].map((index) => parseInt(tabBg.slice(index, index + 2), 16));
  if (!(tabG > tabR && tabB > tabR && Math.abs(tabG - tabB) <= 40)) {
    fail(`${selector}: --tab-active-bg ${tabBg} must be a teal tile (green-blue, both above red)`);
  }
  const tabLabel = contrastRatio(tabFg, tabBg);
  if (tabLabel < 4.5) {
    fail(
      `${selector}: --tab-active-fg on --tab-active-bg is ${tabLabel.toFixed(2)}:1 — the active tab label must clear 4.5:1`,
    );
  }
  const tabTile = contrastRatio(tabBg, tabCard);
  if (tabTile < 3) {
    fail(
      `${selector}: --tab-active-bg on --surface-card is ${tabTile.toFixed(2)}:1 — the selected tile must clear 3:1`,
    );
  }
  const tabBorder = contrastRatio(tabRim, tabCard);
  if (tabBorder < 3) {
    fail(
      `${selector}: --tab-border on --surface-card is ${tabBorder.toFixed(2)}:1 — an unselected tab must read as a control (3:1)`,
    );
  }
}
const SETUP_TAB_HOVER =
  '.ui-btn.setup-drawer__tab:hover:not(:disabled):not([aria-disabled="true"]):not([aria-selected="true"])';
const SETUP_TAB_SELECTED = '.ui-btn.setup-drawer__tab[aria-selected="true"]';
expectDecl(".ui-btn.setup-drawer__tab", "border-color: var(--tab-border);");
expectDecl(".ui-btn.setup-drawer__tab", "color: var(--text-dim);");
expectDecl(SETUP_TAB_HOVER, "background: var(--surface-raised);");
expectDecl(SETUP_TAB_HOVER, "border-color: var(--border-strong);");
expectDecl(SETUP_TAB_SELECTED, "background: var(--tab-active-bg);");
expectDecl(SETUP_TAB_SELECTED, "border-color: var(--tab-active-bg);");
expectDecl(SETUP_TAB_SELECTED, "color: var(--tab-active-fg);");
for (const selector of [".ui-btn.setup-drawer__tab", SETUP_TAB_HOVER, SETUP_TAB_SELECTED]) {
  const tabBody = ruleBody(selector);
  if (tabBody !== null && /(#[0-9a-f]{3,8}\b|rgba?\()/i.test(tabBody)) {
    fail(`${selector} must read the --tab-* tokens only — no raw colour literal (Rule 7)`);
  }
}
if (/\[data-theme[^\]]*\]\s*\.ui-btn\.setup-drawer__tab/.test(css)) {
  fail("the submenu tab must not branch on [data-theme] — the light theme remaps the same tokens");
}

/* Child level of a drawer hierarchy (Rule 7 §8): the Vessel view's three sub-pages sit BELOW the
   module's own `Vessel` | `Units` strip behind a `--border-subtle` hairline and light spacing, and
   the selected child is a recessed `--surface-sunken` tile with `--accent-bright` copy and a 2 px
   bottom accent — never the parent's filled teal tile, and never a raw colour. */
expectDecl(".setup-drawer__subtabs", "border-top: 1px solid var(--border-subtle);");
expectDecl(".setup-drawer__subtabs", "margin-block-start: var(--space-2);");
expectDecl(".setup-drawer__subtabs", "padding-block-start: var(--space-2);");
expectDecl(".setup-drawer__subtabs", "grid-template-columns: repeat(2, minmax(0, 1fr));");
const SETUP_SUBTAB_SELECTED = '.ui-btn.setup-drawer__subtab[aria-selected="true"]';
expectDecl(SETUP_SUBTAB_SELECTED, "background: var(--surface-sunken);");
expectDecl(SETUP_SUBTAB_SELECTED, "border-color: var(--tab-border);");
expectDecl(SETUP_SUBTAB_SELECTED, "color: var(--accent-bright);");
expectDecl(SETUP_SUBTAB_SELECTED, "box-shadow: inset 0 -2px 0 0 var(--accent-bright);");
for (const selector of [".setup-drawer__subtabs", SETUP_SUBTAB_SELECTED]) {
  const subTabBody = ruleBody(selector);
  if (subTabBody !== null && /(#[0-9a-f]{3,8}\b|rgba?\()/i.test(subTabBody)) {
    fail(`${selector} must read tokens only — no raw colour literal (Rule 7)`);
  }
}
if (/\[data-theme[^\]]*\]\s*\.ui-btn\.setup-drawer__subtab/.test(css)) {
  fail("the child sub-page tab must not branch on [data-theme] — the light theme remaps the same tokens");
}
/* The Routes & Voyages strip carries four tabs (Routes / Route Details / Voyages / Check), so it
   stays on ONE row: the base grid is two columns and the `--four` modifier widens it to four. */
expectDecl(".setup-drawer__tabs", "grid-template-columns: repeat(2, minmax(0, 1fr));");
expectDecl(".setup-drawer__tabs--four", "grid-template-columns: repeat(4, minmax(0, 1fr));");
/* The route card (`RouteCard.tsx`): the name truncates instead of pushing the action row, and the
   facts are fixed-figure readouts (tabular digits in a truncating slot — Rule 7 §7). */
expectDecl(".ui-btn.route-tile__name", "text-overflow: ellipsis;");
expectDecl(".ui-btn.route-tile__name", "overflow: hidden;");
expectDecl(".route-tile__value", "font-variant-numeric: tabular-nums;");
expectDecl(".route-tile__facts", "grid-template-columns: repeat(2, minmax(0, 1fr));");
expectDecl(".route-toolbar", "grid-template-columns: repeat(2, minmax(0, 1fr));");
/* The templates toolbar sits clear of the Hide-templates card (a --space-3 margin on top of the
   stack's tight gap) and the action row carries no divider line. */
expectDecl(".route-toolbar", "margin-block-start: var(--space-3);");
const routeActionsBody = ruleBody(".route-tile__actions");
if (routeActionsBody !== null && /border-top/.test(routeActionsBody)) {
  fail(".route-tile__actions must not carry a top divider — the tile's gap separates the action row");
}
/* The template marker: the measured orange `--segment-active-*` pair only — white copy on the
   fill ≥ 4.5:1 (the segmented-button block above), the `T` chip on the tile's sunken well ≥ 3:1,
   never a raw colour literal and never dimmed (it carries a `title`). */
expectDecl(".route-tile__badge", "background: var(--segment-active-bg);");
expectDecl(".route-tile__badge", "color: var(--segment-active-fg);");
const routeBadgeBody = ruleBody(".route-tile__badge");
if (routeBadgeBody === null) {
  fail("App.css is missing the .route-tile__badge rule (the template T marker)");
} else {
  if (/(#[0-9a-f]{3,8}\b|rgba?\()/i.test(routeBadgeBody)) {
    fail(".route-tile__badge must read the --segment-active-* tokens only — no raw colour literal");
  }
  if (/opacity|filter:/.test(routeBadgeBody)) {
    fail(".route-tile__badge carries a title tooltip and must stay opaque (no opacity/filter)");
  }
}
for (const selector of [":root", "[data-theme=light]"]) {
  const themeBlock = themeBlocks.get(selector);
  if (!themeBlock) continue;
  const badgeFill = themeBlock.get("--segment-active-bg");
  const badgeWell = themeBlock.get("--surface-sunken");
  if (!badgeFill || !badgeWell || !/^#[0-9a-f]{6}$/i.test(badgeFill)) continue;
  const badgeSeparation = contrastRatio(badgeFill, badgeWell);
  if (badgeSeparation < 3) {
    fail(
      `${selector}: the T template badge (--segment-active-bg) on --surface-sunken is ${badgeSeparation.toFixed(2)}:1 — must clear 3:1`,
    );
  }
}
/* The draggable dialog (`Modal` `draggable`): the offset is two custom properties translating the
   panel (never an inline `style`), the header is the grab handle and nothing is text-selectable
   while a drag is in flight. */
for (const [selector, declaration] of [
  [
    ".ui-modal--draggable",
    "transform: translate(var(--ui-modal-drag-x, 0px), var(--ui-modal-drag-y, 0px));",
  ],
  [".ui-modal--draggable .ui-modal__header", "cursor: grab;"],
  [".ui-modal--draggable .ui-modal__header", "touch-action: none;"],
  ['.ui-modal--draggable[data-dragging="true"]', "user-select: none;"],
  ['.ui-modal--draggable[data-dragging="true"] .ui-modal__header', "cursor: grabbing;"],
]) {
  const body = uiRuleBody(selector);
  if (body === null) {
    fail(`ui.css is missing the draggable-modal rule ${selector}`);
  } else if (!body.includes(declaration)) {
    fail(`${selector} must declare ${declaration}`);
  }
}
/* The read-only waypoint card: every figure is a fixed-figure readout (tabular digits in a
   truncating slot) and the badge is the primary `Button` (accent fill + accent ink). */
expectDecl(".waypoint-card__value", "font-variant-numeric: tabular-nums;");
expectDecl(".waypoint-card__bottom", "grid-template-columns: repeat(2, minmax(0, 1fr));");
expectDecl(".ui-btn.waypoint-card__seq", "flex-direction: column;");
const waypointCardBody = ruleBody(".waypoint-card");
if (waypointCardBody !== null && /(#[0-9a-f]{3,8}\b|rgba?\()/i.test(waypointCardBody)) {
  fail(".waypoint-card must read tokens only — no raw colour literal");
}
/* Card typography contrast: the non-bold facts sit in the primary ink at medium weight on the
   warm tan card, while `Cse` / `Dist` stay bold (700) and lead the eye. */
expectDecl(".waypoint-card__value", "color: var(--text);");
expectDecl(".waypoint-card__value", "font-weight: var(--weight-medium);");
expectDecl(".waypoint-card__bottom > .waypoint-card__value", "font-weight: var(--weight-bold);");
expectDecl(".waypoint-card__course", "font-weight: var(--weight-bold);");
/* The Route Details title card: `Route:` wraps, the hamburger is a borderless ghost icon (no
   filled box) at a real hit target, and the stat block is vertical with medium-weight values in
   the primary ink. */
expectDecl(".route-title__heading", "overflow-wrap: anywhere;");
expectDecl(".route-title__menu .ui-btn", "min-inline-size: 32px;");
expectDecl(".route-title__menu .ui-btn", "min-block-size: 32px;");
expectDecl(".route-title__menu-glyph", "font-size: var(--text-hero);");
expectDecl(".route-title__stats", "flex-direction: column;");
expectDecl(".route-title__stat-value", "color: var(--text);");
expectDecl(".route-title__stat-value", "font-weight: var(--weight-medium);");
/* Card surfaces are `--surface-card` everywhere (Route Details cards and the Routes-tab tile) and
   text fields sit on their own lighter `--surface-field`, so an input never blends into a card. */
expectDecl(".waypoint-card", "background: var(--surface-card);");
expectDecl(".route-tile", "background: var(--surface-card);");
/* The active / focused 2 px accent rims: the selected route tile and the focused waypoint card. */
expectDecl('.route-tile[data-active="true"]', "border-width: 2px;");
expectDecl('.route-tile[data-active="true"]', "border-color: var(--accent);");
expectDecl('.waypoint-card[data-focused="true"]', "border-width: 2px;");
expectDecl('.waypoint-card[data-focused="true"]', "border-color: var(--accent);");
/* The drawer / menu canvas is its own lighter surface so the #dee2e1 cards pop against it. */
expectDecl(".context-drawer", "background: var(--surface-drawer);");
/* The outer section frame (the `.ui-card` wrapping the Routes list / the Waypoints list) is lighter
   than the `#dee2e1` entity cards it holds, so the frame and its cards never blend. */
expectDecl(".ui-card.route-frame", "background: var(--surface-field);");
for (const [selector, declaration] of [
  [".ui-card", "background: var(--surface-card);"],
  [".ui-input", "background: var(--surface-field);"],
]) {
  const body = uiRuleBody(selector);
  if (body === null) fail(`ui.css is missing the ${selector} rule`);
  else if (!body.includes(declaration)) fail(`${selector} must declare ${declaration}`);
}
if (!css.includes(".waypoint-card {")) {
  fail("App.css is missing the .waypoint-card rules (the Route Details read-only waypoint card)");
}
for (const selector of [":root", "[data-theme=light]"]) {
  const themeBlock = themeBlocks.get(selector);
  if (!themeBlock) continue;
  const subInk = themeBlock.get("--accent-bright");
  const subFill = themeBlock.get("--surface-sunken");
  if (!subInk || !subFill) {
    fail(`theme.css ${selector} must declare --accent-bright and --surface-sunken for the child sub-page tab`);
  } else if (contrastRatio(subInk, subFill) < 4.5) {
    fail(
      `${selector}: --accent-bright on --surface-sunken is ${contrastRatio(subInk, subFill).toFixed(2)}:1 — the selected child sub-page label must clear 4.5:1`,
    );
  }
}

/* The Route Report print sheet (V017): paper and ink are absolute print tokens declared ONCE in
   `:root` (never remapped in the light block — a report prints black on white in every theme), the
   two named `@page` sheets are selected by `data-orientation`, the table figures are tabular, a
   waypoint row never splits across a page, and the print block hides everything but the sheet. */
const printRoot = themeBlocks.get(":root");
const printLight = themeBlocks.get("[data-theme=light]");
for (const token of [
  "--print-paper",
  "--print-ink",
  "--print-ink-dim",
  "--print-rule",
  "--print-zebra",
]) {
  if (!printRoot?.has(token)) fail(`theme.css :root must declare the print token ${token}`);
  if (printLight?.has(token)) {
    fail(`theme.css [data-theme=light] must not remap ${token} — paper and ink are absolute`);
  }
}
if (printRoot) {
  const paper = printRoot.get("--print-paper") ?? "";
  const inkRatio = contrastRatio(printRoot.get("--print-ink") ?? "", paper);
  if (inkRatio < 15) {
    fail(`the print ink on paper is ${inkRatio.toFixed(2)}:1 — the report sheet prints crisp black on white`);
  }
  const dimRatio = contrastRatio(printRoot.get("--print-ink-dim") ?? "", paper);
  if (dimRatio < 7) {
    fail(`the dim print ink on paper is ${dimRatio.toFixed(2)}:1 — the secondary print tier must stay readable`);
  }
  const zebraRatio = contrastRatio(printRoot.get("--print-ink") ?? "", printRoot.get("--print-zebra") ?? "");
  if (zebraRatio < 15) {
    fail(`the print ink on the zebra shading is ${zebraRatio.toFixed(2)}:1 — the shaded rows stay crisp`);
  }
}
expectDecl(".report-sheet", "background: var(--print-paper);");
expectDecl(".report-sheet", "color: var(--print-ink);");
expectDecl(".report-table", "table-layout: fixed;");
expectDecl(".report-table", "font-variant-numeric: tabular-nums;");
expectDecl(".report-row", "break-inside: avoid;");
/* The overview page is sized to fit ONE sheet in both orientations (a full-width 16:9 box would be
   ~156 mm tall on A4 landscape and push the first waypoint rows onto page 2). */
expectDecl(".report-overview__svg", "max-block-size: 84mm;");
expectDecl(".report-notes-slot", "min-block-size: 72px;");
/* Column widths live on the `<colgroup>`: `table-layout: fixed` reads the first row, which is the
   running title (one spanning cell). */
expectDecl('.report-table--summary col[data-col="waypoint"]', "width: 20%;");
expectDecl('.report-table--summary col[data-col="accum"]', "width: 12%;");
expectDecl('.report-table td[data-col="accum"]', "text-align: end;");
/* The compound selector is load-bearing: `.report-table th` (0,1,1) outranks a bare class
   (0,1,0), so the running title must be pinned WITH its element or the row prints as an uppercase
   column header with the 2 px rule. */
expectDecl(".report-table th.report-table__running-title", "text-transform: none;");
expectDecl(
  '.report-sheet[data-alt-rows="true"] .report-row:nth-child(even)',
  "background: var(--print-zebra);",
);
expectDecl(".report-head__vessel", "color: var(--print-ink-dim);");
expectDecl(".report-foot__rule", "border-top: 1px solid var(--print-rule);");
expectDecl(".report-foot__bar", "grid-template-columns: 1fr auto 1fr;");
expectDecl("@page report-portrait", "size: A4 portrait;");
expectDecl("@page report-portrait", "margin: 14mm 12mm 18mm;");
expectDecl("@page report-landscape", "size: A4 landscape;");
expectDecl("@page report-landscape", "margin: 12mm 10mm 16mm;");
for (const needle of ["@bottom-right", "counter(page)", "counter(pages)"]) {
  if (!css.includes(needle)) {
    fail(`App.css: the @page margin boxes must carry the page indicator (missing ${needle})`);
  }
}
expectDecl('.report-sheet[data-orientation="portrait"]', "page: report-portrait;");
expectDecl('.report-sheet[data-orientation="landscape"]', "page: report-landscape;");
for (const selector of [
  ".report-sheet",
  '.report-sheet[data-orientation="portrait"]',
  ".report-table",
  ".report-table th",
  ".report-foot",
  ".report-foot__bar",
  ".report-foot__rule",
  ".report-head__vessel",
  ".report-table th.report-table__running-title",
  ".report-overview__svg",
  ".report-overview__track",
  ".report-notes-slot",
  '.report-table--summary col[data-col="waypoint"]',
  '.report-sheet[data-alt-rows="true"] .report-row:nth-child(even)',
]) {
  const body = ruleBody(selector);
  if (body === null) fail(`App.css is missing the ${selector} rule`);
  else if (/(#[0-9a-f]{3,8}\b|rgba?\()/i.test(body)) {
    fail(`${selector} must read the --print-* tokens only — no raw colour literal (Rule 7)`);
  }
}
for (const needle of [
  "@media print",
  ".report-page + .report-page",
  "break-before: page;",
  ".report-print-portal",
  "print-color-adjust: exact;",
  "-webkit-print-color-adjust: exact;",
]) {
  if (!css.includes(needle)) fail(`App.css must carry the report print block (missing ${needle})`);
}
/* The print path is the body-level portal clone, not the dialog: on screen the portal is not
   rendered, and under `@media print` the app (`#root`) is hidden with `display` — WebView2 printed
   a blank page for the old `body * { visibility: hidden }` trick over a fixed modal panel. */
expectDecl(".report-print-portal", "display: none;");
const printCss = css.slice(css.indexOf("@media print"));
for (const needle of [
  "#root {",
  "display: none;",
  ".report-print-portal {",
  "display: block;",
  "position: static;",
  "overflow: visible;",
]) {
  if (!printCss.includes(needle)) {
    fail(`App.css: the print block must print the portal clone only (missing ${needle})`);
  }
}
if (/visibility:\s*hidden;/.test(printCss)) {
  fail(
    "App.css: the print block must hide the app with display (WebView2 printed blank for the visibility trick)",
  );
}

/* Segmented multi-choice buttons (Rule 7 §8): the selected segment is a high-contrast ORANGE tile
   with white copy — deliberately neither `--accent` (toggle switches / primary buttons) nor the
   teal `--tab-active-bg` (the submenu tab).  The gate measures the two pairs the standard promises
   on both theme blocks (label on the tile ≥ 4.5:1, the tile on its card ≥ 3:1), the orange hue,
   and the segmented shape's rules: equal-width tiles (`minmax(0, 1fr)` grid), the `--tab-border`
   rim and raised hover with **no** radio circle, the orange selected fill + label, token-only. */
const SEGMENT_TOKENS = ["--segment-active-bg", "--segment-active-fg"];
const SEGMENT_CHECKED = ".ui-radio--segment:has(.ui-radio__input:checked)";
const SEGMENT_HOVER = ".ui-radio--segment:hover:not(:has(.ui-radio__input:checked))";
const SEGMENT_CHECKED_LABEL = ".ui-radio--segment .ui-radio__input:checked ~ .ui-radio__label";
for (const selector of [":root", "[data-theme=light]"]) {
  const themeBlock = themeBlocks.get(selector);
  if (!themeBlock) continue; // the tab-token block above already reported the missing theme block
  for (const token of SEGMENT_TOKENS) {
    const value = themeBlock.get(token);
    if (!value) {
      fail(`theme.css ${selector} must declare ${token} — the segmented-button standard's token`);
    } else if (!/^#[0-9a-f]{6}$/i.test(value)) {
      fail(`${selector} ${token} must be a 6-digit hex colour (found "${value}")`);
    }
  }
  const segmentBg = themeBlock.get("--segment-active-bg");
  const segmentFg = themeBlock.get("--segment-active-fg");
  const segmentCard = themeBlock.get("--surface-card");
  if (!segmentBg || !segmentFg || !segmentCard || !/^#[0-9a-f]{6}$/i.test(segmentBg)) continue;
  for (const [name, other] of [
    ["--accent", themeBlock.get("--accent")],
    ["--tab-active-bg", themeBlock.get("--tab-active-bg")],
  ]) {
    if (other && segmentBg.toLowerCase() === other.toLowerCase()) {
      fail(
        `${selector}: --segment-active-bg must not equal ${name} — the selected segment is the ORANGE state`,
      );
    }
  }
  const [segR, segG, segB] = [1, 3, 5].map((index) => parseInt(segmentBg.slice(index, index + 2), 16));
  if (!(segR > segG && segG > segB && segR - segB >= 80)) {
    fail(
      `${selector}: --segment-active-bg ${segmentBg} must be a clear orange (red > green > blue, red well above blue)`,
    );
  }
  const segmentLabel = contrastRatio(segmentFg, segmentBg);
  if (segmentLabel < 4.5) {
    fail(
      `${selector}: --segment-active-fg on --segment-active-bg is ${segmentLabel.toFixed(2)}:1 — the selected segment label must clear 4.5:1`,
    );
  }
  const segmentTile = contrastRatio(segmentBg, segmentCard);
  if (segmentTile < 3) {
    fail(
      `${selector}: --segment-active-bg on --surface-card is ${segmentTile.toFixed(2)}:1 — the selected segment must clear 3:1`,
    );
  }
}
/** The body of one flat rule in the component sheet, or null when the selector is absent. */
function uiRuleBody(selector) {
  const marker = `${selector} {`;
  const start = uiCss.indexOf(marker);
  if (start === -1) return null;
  const open = start + marker.length - 1;
  const close = uiCss.indexOf("}", open);
  return close === -1 ? null : uiCss.slice(open + 1, close);
}
for (const [selector, declaration] of [
  [".ui-radio-group--segment", "display: grid;"],
  [".ui-radio-group--segment", "grid-auto-columns: minmax(0, 1fr);"],
  [".ui-radio--segment", "border-color: var(--tab-border);"],
  [".ui-radio--segment", "justify-content: center;"],
  [SEGMENT_HOVER, "background: var(--surface-raised);"],
  [SEGMENT_HOVER, "border-color: var(--border-strong);"],
  [SEGMENT_CHECKED, "background: var(--segment-active-bg);"],
  [SEGMENT_CHECKED, "border-color: var(--segment-active-bg);"],
  [SEGMENT_CHECKED_LABEL, "color: var(--segment-active-fg);"],
  [SEGMENT_CHECKED_LABEL, "font-weight: var(--weight-semibold);"],
]) {
  const body = uiRuleBody(selector);
  if (body === null) {
    fail(`ui.css is missing the segmented-button rule ${selector}`);
  } else if (!body.includes(declaration)) {
    fail(`${selector} must declare ${declaration}`);
  }
}
for (const selector of [
  ".ui-radio-group--segment",
  ".ui-radio--segment",
  SEGMENT_HOVER,
  SEGMENT_CHECKED,
  SEGMENT_CHECKED_LABEL,
]) {
  const body = uiRuleBody(selector);
  if (body !== null && /(#[0-9a-f]{3,8}\b|rgba?\()/i.test(body)) {
    fail(`${selector} must read design tokens only — no raw colour literal (Rule 7)`);
  }
}
const radioPrimitive = read(path.join(REPO_ROOT, "src", "components", "ui", "Radio.tsx"));
for (const needle of [
  'export type RadioGroupVariant = "dot" | "segment";',
  'segmented && "ui-radio-group--segment"',
  'segmented && "ui-radio--segment"',
  "{segmented ? null : <span className=\"ui-radio__mark\" aria-hidden=\"true\" />}",
  "caption?: string;",
  "help?: ReactNode;",
]) {
  if (!radioPrimitive.includes(needle)) {
    fail(`Radio.tsx must offer the segmented shape of the one radio control (${needle})`);
  }
}

/* Theme selector preview buttons (Rule 7 §8): one preview button per S-52 palette draws the
   scheme itself.  The gate measures each tone's five face tokens in both theme blocks — the
   unselected rim ≥ 3:1 on the drawer card (edge separation), the unselected ink and the selected
   active-fg ≥ 4.5:1 on their own fills, plus the hover pair (`-halo` ring + `-glow` rgba glow, the
   ring ≥ 3:1 on the card and, for the dark Dusk / Night tiles, ≥ 3:1 on their own face so hover is
   never lost in the fill).  The Day preview is the special case the standard names: its rim must
   *be* `--tab-border` (it rests in the unselected Charts tabs' rim) and its face a quiet light
   surface (12…17.5:1 from black — not a near-white glare).  The Day selected ink is green, the Day
   face light and the Dusk / Night faces dark, and the token-only `.setup-drawer__scheme*` rules
   paint the bar below the four-tab strip (rest = crisp 1px rim, hover = ring + glow, selected =
   fill + ink frame).  Day mode (the light block — the only place the unselected Dusk / Night tiles
   are seen) rests them on `--surface-card` in `--text-dim` ink with a halo matching the rim. */
const SCHEME_TONES = ["day", "dusk", "night"];
const SCHEME_FACES = ["surface", "rim", "ink", "active-bg", "active-fg"];
for (const selector of [":root", "[data-theme=light]"]) {
  const themeBlock = themeBlocks.get(selector);
  if (!themeBlock) continue;
  const schemeCard = themeBlock.get("--surface-card");
  for (const tone of SCHEME_TONES) {
    for (const face of SCHEME_FACES) {
      const token = `--scheme-${tone}-${face}`;
      const value = themeBlock.get(token);
      if (!value) {
        fail(`theme.css ${selector} must declare ${token} — a theme selector preview token`);
      } else if (!/^#[0-9a-f]{6}$/i.test(value)) {
        fail(`${selector} ${token} must be a 6-digit hex colour (found "${value}")`);
      }
    }
    // Hover cue: a solid ring (`-halo`, 6-digit hex) plus a soft glow (`-glow`, rgba with a real
    // alpha) — the pair is what keeps the hover visible on the dark Dusk / Night tiles.
    const halo = themeBlock.get(`--scheme-${tone}-halo`);
    if (!halo) {
      fail(`theme.css ${selector} must declare --scheme-${tone}-halo — the hover ring`);
    } else if (!/^#[0-9a-f]{6}$/i.test(halo)) {
      fail(`${selector} --scheme-${tone}-halo must be a 6-digit hex colour (found "${halo}")`);
    }
    const glow = themeBlock.get(`--scheme-${tone}-glow`);
    const glowMatch = glow ? /^rgba\(\s*\d{1,3},\s*\d{1,3},\s*\d{1,3},\s*([0-9.]+)\s*\)$/i.exec(glow) : null;
    if (!glow) {
      fail(`theme.css ${selector} must declare --scheme-${tone}-glow — the hover glow`);
    } else if (!glowMatch || Number(glowMatch[1]) <= 0 || Number(glowMatch[1]) >= 1) {
      fail(
        `${selector} --scheme-${tone}-glow must be an rgba() with an alpha strictly between 0 and 1 (found "${glow}")`,
      );
    }
    if (halo && schemeCard) {
      const haloOnCard = contrastRatio(halo, schemeCard);
      if (haloOnCard < 3) {
        fail(
          `${selector}: --scheme-${tone}-halo on --surface-card is ${haloOnCard.toFixed(2)}:1 — the hover ring must clear 3:1 on the drawer card`,
        );
      }
    }
    // The dark tiles' halo must also separate from its own face: a ring that only reads against the
    // drawer card would vanish inside the dark Dusk / Night fill (the Day tile is the light one, so
    // its halo is measured against the card and the rim as the halo-first cue).
    if (halo && (tone === "dusk" || tone === "night")) {
      const faceValue = themeBlock.get(`--scheme-${tone}-surface`);
      if (faceValue) {
        const haloOnFace = contrastRatio(halo, faceValue);
        if (haloOnFace < 3) {
          fail(
            `${selector}: --scheme-${tone}-halo on --scheme-${tone}-surface is ${haloOnFace.toFixed(2)}:1 — the hover halo must not be lost in the dark fill`,
          );
        }
      }
    }
    const rim = themeBlock.get(`--scheme-${tone}-rim`);
    const surface = themeBlock.get(`--scheme-${tone}-surface`);
    const ink = themeBlock.get(`--scheme-${tone}-ink`);
    const activeBg = themeBlock.get(`--scheme-${tone}-active-bg`);
    const activeFg = themeBlock.get(`--scheme-${tone}-active-fg`);
    if (!rim || !surface || !ink || !activeBg || !activeFg || !schemeCard) continue;
    const rimOnCard = contrastRatio(rim, schemeCard);
    if (rimOnCard < 3) {
      fail(
        `${selector}: --scheme-${tone}-rim on --surface-card is ${rimOnCard.toFixed(2)}:1 — the unselected ${tone} preview must keep a 3:1 edge`,
      );
    }
    const unselected = contrastRatio(ink, surface);
    if (unselected < 4.5) {
      fail(
        `${selector}: --scheme-${tone}-ink on --scheme-${tone}-surface is ${unselected.toFixed(2)}:1 — the unselected ${tone} label must clear 4.5:1`,
      );
    }
    const selected = contrastRatio(activeFg, activeBg);
    if (selected < 4.5) {
      fail(
        `${selector}: --scheme-${tone}-active-fg on --scheme-${tone}-active-bg is ${selected.toFixed(2)}:1 — the selected ${tone} label must clear 4.5:1`,
      );
    }
  }
  const daySurface = themeBlock.get("--scheme-day-surface");
  const dayRim = themeBlock.get("--scheme-day-rim");
  const dayActiveFg = themeBlock.get("--scheme-day-active-fg");
  const duskRim = themeBlock.get("--scheme-dusk-rim");
  const nightSurface = themeBlock.get("--scheme-night-surface");
  const nightActiveBg = themeBlock.get("--scheme-night-active-bg");
  if (!daySurface || !dayRim || !dayActiveFg || !duskRim || !nightSurface || !nightActiveBg) continue;
  const rgb = (hex) => [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16));
  // The Day preview's resting face is a light surface — but a *quiet* one: a near-white face was a
  // glare inside the dark drawer, so the face sits in the 12…17.5 band from black (light, not loud).
  const dayFaceFromBlack = contrastRatio(daySurface, "#000000");
  if (dayFaceFromBlack < 12) {
    fail(`${selector}: --scheme-day-surface ${daySurface} must be a light surface (the Day preview face)`);
  } else if (dayFaceFromBlack > 17.5) {
    fail(
      `${selector}: --scheme-day-surface ${daySurface} is ${dayFaceFromBlack.toFixed(2)}:1 from black — the unselected Day face must stay a quiet light surface, not a near-white glare`,
    );
  }
  // Dusk / Night faces: the DARK block keeps the dark charcoal tiles (unchanged), while Day mode —
  // the light block, which is the ONLY place the unselected Dusk / Night tiles are seen — rests
  // them on the drawer card like the unselected Charts tabs: `--surface-card` face, `--text-dim`
  // ink, and only the dark-blue / charcoal rim with a matching hover halo.  Their selected frames
  // (`-active-bg` / `-active-fg`) are untouched in both blocks.
  if (selector === ":root") {
    if (contrastRatio(nightSurface, "#ffffff") < 12 || contrastRatio(nightActiveBg, "#ffffff") < 15) {
      fail(`${selector}: the Night preview faces must be dark charcoal (unselected surface, selected fill)`);
    }
  } else {
    const cardFace = themeBlock.get("--surface-card");
    const tabInk = themeBlock.get("--text-dim");
    for (const tone of ["dusk", "night"]) {
      const face = themeBlock.get(`--scheme-${tone}-surface`);
      const ink = themeBlock.get(`--scheme-${tone}-ink`);
      const rim = themeBlock.get(`--scheme-${tone}-rim`);
      const halo = themeBlock.get(`--scheme-${tone}-halo`);
      if (cardFace && face && face.toLowerCase() !== cardFace.toLowerCase()) {
        fail(
          `${selector}: --scheme-${tone}-surface ${face} must be the drawer card's own light surface (${cardFace}) — in Day mode the unselected ${tone} preview matches the unselected Charts tabs`,
        );
      }
      if (tabInk && ink && ink.toLowerCase() !== tabInk.toLowerCase()) {
        fail(
          `${selector}: --scheme-${tone}-ink ${ink} must be --text-dim (${tabInk}) — in Day mode the unselected ${tone} preview matches the unselected Charts tabs' label ink`,
        );
      }
      if (rim && halo && halo.toLowerCase() !== rim.toLowerCase()) {
        fail(
          `${selector}: --scheme-${tone}-halo ${halo} must match --scheme-${tone}-rim (${rim}) — the Day-mode hover ring carries no other accent`,
        );
      }
    }
  }
  const [dayR, dayG, dayB] = rgb(dayActiveFg);
  if (!(dayG > dayR && dayG > dayB)) {
    fail(`${selector}: --scheme-day-active-fg ${dayActiveFg} must be the bold green Day selected ink`);
  }
  const [duskR, duskG, duskB] = rgb(duskRim);
  if (!(duskB > duskR && duskB >= duskG)) {
    fail(`${selector}: --scheme-dusk-rim ${duskRim} must be a blue outline for the Dusk preview`);
  }
  // The unselected Day tile harmonizes with the unselected Charts tabs above it: its rim *is* the
  // submenu tab rim (`--tab-border`), so both rest at the same rim weight and colour in each theme.
  const tabRim = themeBlock.get("--tab-border");
  if (tabRim && dayRim.toLowerCase() !== tabRim.toLowerCase()) {
    fail(
      `${selector}: --scheme-day-rim ${dayRim} must equal --tab-border (${tabRim}) — the unselected Day preview rests in the unselected Charts tabs' rim`,
    );
  }
}
expectDecl(".setup-drawer__scheme-bar", "border-top: 1px solid var(--border);");
expectDecl(".setup-drawer__scheme-bar", "padding-block-start: var(--space-2);");
expectDecl(".setup-drawer__scheme", "grid-auto-columns: minmax(0, 1fr);");
const SCHEME_BUTTON = ".ui-btn.setup-drawer__scheme-button";
const SCHEME_BUTTON_HOVER =
  '.ui-btn.setup-drawer__scheme-button:hover:not(:disabled):not([aria-disabled="true"]):not([aria-checked="true"])';
const SCHEME_BUTTON_SELECTED = '.ui-btn.setup-drawer__scheme-button[aria-checked="true"]';
expectDecl(SCHEME_BUTTON, "background: var(--scheme-surface);");
expectDecl(SCHEME_BUTTON, "border-color: var(--scheme-rim);");
expectDecl(SCHEME_BUTTON, "color: var(--scheme-ink);");
// The resting tile is a crisp 1px rim (the Day rim is the tabs' `--tab-border`) — no extra ring,
// so an unselected preview sits at the same weight as the unselected Charts tabs above it.
const restBody = ruleBody(SCHEME_BUTTON);
if (restBody !== null && restBody.includes("box-shadow")) {
  fail(`${SCHEME_BUTTON} must rest on its crisp 1px rim — no extra box-shadow ring at rest`);
}
expectDecl(SCHEME_BUTTON_HOVER, "background: var(--scheme-surface);");
expectDecl(SCHEME_BUTTON_HOVER, "color: var(--scheme-ink);");
// Hover is a ring **plus** a glow — never a ring in the rim colour alone, which is what vanished
// inside the dark Dusk / Night fills.
expectDecl(
  SCHEME_BUTTON_HOVER,
  "box-shadow: 0 0 0 2px var(--scheme-halo), 0 0 12px 2px var(--scheme-glow);",
);
expectDecl(SCHEME_BUTTON_SELECTED, "background: var(--scheme-active-bg);");
expectDecl(SCHEME_BUTTON_SELECTED, "border-color: var(--scheme-active-fg);");
expectDecl(SCHEME_BUTTON_SELECTED, "color: var(--scheme-active-fg);");
expectDecl(SCHEME_BUTTON_SELECTED, "font-weight: var(--weight-bold);");
// The settled state adds an inner ring in the same ink, so the selected tile is a framed fill and
// cannot be confused with a hovering neighbour (hover only glows).
expectDecl(SCHEME_BUTTON_SELECTED, "box-shadow: inset 0 0 0 1px var(--scheme-active-fg);");
const selectedBody = ruleBody(SCHEME_BUTTON_SELECTED);
if (selectedBody !== null && selectedBody.includes("var(--scheme-rim)")) {
  fail(
    `${SCHEME_BUTTON_SELECTED} must frame the tile in its own active ink — no rim-colour ring on the settled state`,
  );
}
const hoverBody = ruleBody(SCHEME_BUTTON_HOVER);
if (hoverBody !== null && hoverBody.includes("var(--scheme-rim)")) {
  fail(
    `${SCHEME_BUTTON_HOVER} must use the --scheme-halo / --scheme-glow pair for the hover cue, not the rim colour`,
  );
}
for (const tone of SCHEME_TONES) {
  for (const face of [...SCHEME_FACES, "halo", "glow"]) {
    expectDecl(
      `.setup-drawer__scheme-button--${tone}`,
      `--scheme-${face}: var(--scheme-${tone}-${face});`,
    );
  }
}
for (const selector of [
  ".setup-drawer__scheme-bar",
  ".setup-drawer__scheme",
  SCHEME_BUTTON,
  SCHEME_BUTTON_HOVER,
  SCHEME_BUTTON_SELECTED,
]) {
  const body = ruleBody(selector);
  if (body !== null && /(#[0-9a-f]{3,8}\b|rgba?\()/i.test(body)) {
    fail(`${selector} must read the --scheme-* tokens only — no raw colour literal (Rule 7)`);
  }
}
if (/\[data-theme[^\]]*\]\s*\.ui-btn\.setup-drawer__scheme-button/.test(css)) {
  fail("the theme preview buttons must not branch on [data-theme] — the light theme remaps the rims");
}

expectDecl(".chart-hud", "pointer-events: none;");
expectDecl(".chart-hud", "inset-block-end: var(--space-3);");
expectDecl(".chart-hud", "inset-inline-start: 50%;");
expectDecl(".chart-hud", "transform: translateX(-50%);");
expectDecl(".chart-hud", "background: var(--chart-hud-surface);");
expectDecl(".chart-hud", "color: var(--chart-text);");
expectDecl(".chart-hud", "border: 1px solid var(--chart-rim);");
const hudBody = ruleBody(".chart-hud");
if (hudBody !== null && /(#[0-9a-f]{3,8}\b|rgba?\()/i.test(hudBody)) {
  fail(".chart-hud must read --chart-* tokens only — a raw colour literal breaks the scheme contract");
}
expectDecl(".chart-hud__value", "font-variant-numeric: tabular-nums;");
for (const slot of ["lat", "lon", "zoom", "scale"]) {
  const body = expectRule(`.chart-hud__value--${slot}`);
  if (body !== null && !/inline-size:\s*\d+ch;/.test(body)) {
    fail(`.chart-hud__value--${slot} must reserve a fixed ch slot`);
  }
}
// The lat / lon slots track the 0.001′ DDM: `33°17.417′N` is 11 characters, `118°16.200′W` 12.
expectDecl(".chart-hud__value--lat", "inline-size: 11ch;");
expectDecl(".chart-hud__value--lon", "inline-size: 12ch;");
expectDecl(".chart-hud__divider", "background: var(--chart-rim);");
expectDecl(".chart-scale", "pointer-events: none;");
expectDecl(".chart-scale", "inset-block-end: var(--space-3);");
expectDecl(".chart-scale", "inset-inline-start: var(--space-3);");
expectDecl(".chart-scale", "color: var(--chart-text);");
const scaleBody = ruleBody(".chart-scale");
if (scaleBody !== null && /(#[0-9a-f]{3,8}\b|rgba?\()/i.test(scaleBody)) {
  fail(".chart-scale must read --chart-* tokens only — a raw colour literal breaks the scheme contract");
}
// Frameless ruler: no plate, no border, no rounded card around it.
if (scaleBody !== null && /(^|[;{\s])(background|border|border-radius)\s*:/.test(scaleBody)) {
  fail(".chart-scale must stay frameless — no background, border or border-radius plate");
}
expectDecl('.chart-scale[data-empty="true"]', "visibility: hidden;");
expectDecl(".chart-scale__label", "font-variant-numeric: tabular-nums;");
const scaleLabelBody = ruleBody(".chart-scale__label");
if (scaleLabelBody === null || !/font-weight:\s*(var\(--weight-(semibold|bold)\)|[67]00);/.test(scaleLabelBody)) {
  fail(".chart-scale__label must be bold (font-weight 600/700 via --weight-semibold)");
}
if (scaleLabelBody === null || !/text-shadow:[^;]*var\(--chart-halo-light\)/.test(scaleLabelBody)) {
  fail(".chart-scale__label must carry the Day halo (--chart-halo-light) — frameless ink sits on the map");
}
const scaleNightHalo = ruleBodyContaining('[data-chart-scheme="night"] .chart-scale__label');
if (scaleNightHalo === null || !scaleNightHalo.includes("var(--chart-halo-dark)")) {
  fail(
    '.chart-scale__label must switch to --chart-halo-dark under [data-chart-scheme="dusk"] / "night"',
  );
}
expectDecl(".chart-scale__seg", "border-inline-end: 1px solid var(--chart-rim);");
expectDecl(".chart-scale__seg", "background: var(--chart-hud-surface);");
expectDecl(".chart-scale__seg:nth-child(even)", "background: var(--chart-rim);");
// The bottom-right zoom buttons: a token-styled map-chrome cluster (the Button primitive, radius
// full).  Opaque plate by default on the scheme-switched `--chart-*` chrome tokens; the
// `chart-zoom--transparent` modifier drops the plate for bare glyphs.  Inset clear of the HUD
// centre and the status bar, and it steps aside while the inspector is open.
expectDecl(".chart-zoom", "position: absolute;");
expectDecl(".chart-zoom", "inset-block-end: var(--space-3);");
expectDecl(".chart-zoom", "inset-inline-end: var(--space-3);");
expectDecl(".chart-zoom .chart-zoom__btn", "background: var(--chart-hud-surface);");
expectDecl(".chart-zoom .chart-zoom__btn", "border-color: var(--chart-rim);");
expectDecl(".chart-zoom .chart-zoom__btn", "color: var(--chart-text);");
expectDecl(".chart-zoom--transparent .chart-zoom__btn", "background: transparent;");
expectDecl(".chart-view__map-frame:has(.chart-inspect) .chart-zoom", "inset-inline-end: calc(var(--chart-inspect-width) + 2 * var(--space-3));");
for (const selector of [
  ".chart-zoom",
  ".chart-zoom .chart-zoom__btn",
  ".chart-zoom--transparent .chart-zoom__btn",
]) {
  const body = ruleBody(selector);
  if (body !== null && /(#[0-9a-f]{3,8}\b|rgba?\()/i.test(body)) {
    fail(`${selector} must read --chart-* tokens only`);
  }
}
if (!/\.ui-btn--radius-full\s*\{\s*border-radius:\s*var\(--radius-full\);/.test(uiCss)) {
  fail("ui.css must provide .ui-btn--radius-full (border-radius: var(--radius-full)) for the round zoom buttons");
}
for (const selector of [".chart-scale__seg", ".chart-scale__seg:nth-child(even)"]) {
  const segBody = ruleBody(selector);
  if (segBody !== null && /(#[0-9a-f]{3,8}\b|rgba?\()/i.test(segBody)) {
    fail(`${selector} must read --chart-* tokens only`);
  }
}
expectDecl(".chart-view__map-frame", "position: relative;");
expectDecl(".chart-view__map-frame", "flex: 1 1 auto;");
// The positioning lives on the child selector so it outranks `.maplibregl-map { position: relative }`
// from maplibre-gl.css (bundled after App.css) — a single-class rule loses that cascade.
const mapBoxBody = expectRule(".chart-view__map-frame > .chart-view__map");
if (mapBoxBody !== null) {
  if (!/position:\s*absolute;/.test(mapBoxBody)) {
    fail(".chart-view__map-frame > .chart-view__map must be absolutely positioned (full-bleed map)");
  }
  if (!/inset:\s*0;/.test(mapBoxBody)) {
    fail(".chart-view__map-frame > .chart-view__map must declare inset: 0; to fill the frame");
  }
}
const mapBody = expectRule(".chart-view__map");
if (mapBody !== null) {
  if (/border(-radius)?\s*:/.test(mapBody)) {
    fail(".chart-view__map must have no border and no border-radius cutout (full-bleed)");
  }
  if (/clamp\(/.test(mapBody)) {
    fail(".chart-view__map must not clamp its height — the workspace extent owns the map size");
  }
}
expectDecl(".chart-view__notices", "position: absolute;");
for (const retired of [
  ".chart-view__bar",
  ".chart-view__note",
  ".app__statusbar__mode",
  ".app__topbar",
  ".app__title",
  ".app__title-mark",
]) {
  if (ruleBody(retired) !== null) {
    fail(`App.css still carries the retired ${retired} rule`);
  }
}

expectDecl(".app__statusbar__counter", "font-variant-numeric: tabular-nums;");
const counterBody = expectRule(".app__statusbar__counter");
if (counterBody !== null && !/inline-size:\s*\d+ch;/.test(counterBody)) {
  fail(".app__statusbar__counter must reserve a fixed ch slot");
}
expectDecl(".app__statusbar__divider", "background: var(--border);");
expectDecl(".app__statusbar__lamp", "background: var(--success);");
expectDecl(".app__statusbar__stat-value", "font-variant-numeric: tabular-nums;");
const statBody = expectRule(".app__statusbar__stat-value");
if (statBody !== null && !/(min-)?inline-size:\s*\d+ch;/.test(statBody)) {
  fail(".app__statusbar__stat-value must reserve a fixed ch slot");
}

/* 3 — telemetry is not alert chrome ------------------------------------------ */

const chartView = read(CHART_VIEW);
if (/<Badge\b/.test(chartView)) {
  fail(
    "ChartView.tsx must not render alert Badges — chart warnings are status-bar flags from chartStatusTelemetry",
  );
}
if (!chartView.includes("chartStatusTelemetry(")) {
  fail("ChartView.tsx must build the status strip from chartStatusTelemetry");
}
if (!/postChart\(/.test(chartView)) {
  fail("ChartView.tsx must publish the chart telemetry through useStatusActions().postChart");
}
if (/className="chart-view__bar"/.test(chartView)) {
  fail("ChartView.tsx must not render the retired chart-view__bar");
}
if (/className="chart-view__note"/.test(chartView)) {
  fail("ChartView.tsx must not render the retired chart-view__note");
}
if (!chartView.includes('className="ui-notice-stack chart-view__notices"')) {
  fail("ChartView.tsx must overlay its notices inside the map frame (chart-view__notices)");
}
if (!chartView.includes('className="chart-hud"')) fail("ChartView.tsx is missing the chart-hud HUD");
if (!/<div className="chart-hud"[^>]*aria-hidden="true"/.test(chartView)) {
  fail("the chart-hud overlay must be aria-hidden (a live pointer readout is never announced)");
}
if (!chartView.includes('map.on("mousemove"')) fail("ChartView.tsx has no mousemove listener for the cursor HUD");
// Anchored on the HUD's own frame variable: a bare `requestAnimationFrame` check would pass on the
// pre-existing dimmer effect and prove nothing about the HUD being coalesced.
if (!/hudFrame\s*=\s*requestAnimationFrame\(/.test(chartView)) {
  fail("ChartView.tsx must coalesce HUD updates through requestAnimationFrame");
}
// The HUD slots read Zoom | Lat | Lon | Scale — the cursor pair centred, flanked by the camera
// readouts.  Measured on the rendered markup rather than the whole file so the class names in
// the CSS comment/refs cannot satisfy the order check.
const hudStart = chartView.indexOf('className="chart-hud"');
if (hudStart !== -1) {
  const hudEnd = chartView.indexOf("</div>", hudStart);
  const hudMarkup = chartView.slice(hudStart, hudEnd === -1 ? undefined : hudEnd);
  const slotIndex = ["zoom", "lat", "lon", "scale"].map((slot) =>
    hudMarkup.indexOf(`chart-hud__value--${slot}`),
  );
  if (
    slotIndex.some((index) => index === -1) ||
    slotIndex.some((index, i) => i > 0 && index <= slotIndex[i - 1])
  ) {
    fail("ChartView.tsx HUD slots must read Zoom | Lat | Lon | Scale (cursor pair centred)");
  }
}
if (/ScaleControl/.test(chartView)) {
  fail("ChartView.tsx must not use MapLibre's ScaleControl — the adaptive ruler is the chart's own");
}
if (!chartView.includes('className="chart-scale"')) {
  fail("ChartView.tsx is missing the adaptive chart-scale ruler");
}
if (!/<div className="chart-scale"[^>]*aria-hidden="true"/.test(chartView)) {
  fail("the chart-scale ruler must be aria-hidden (a passive scale is never announced)");
}
const scaleSegments = (chartView.match(/className="chart-scale__seg"/g) ?? []).length;
if (scaleSegments !== CHART_SCALE_SEGMENTS) {
  fail(
    `ChartView.tsx must render ${CHART_SCALE_SEGMENTS} chart-scale__seg segments (found ${scaleSegments})`,
  );
}
if (!/new ResizeObserver\(/.test(chartView)) {
  fail("ChartView.tsx must measure the ruler's available span with a ResizeObserver");
}
if (!/\.observe\([^)]*frame/i.test(chartView)) {
  fail("the ResizeObserver must observe the .chart-view__map-frame element");
}
if (
  !/<SetupDrawer\s+display=\{display\}\s+onDisplayChange=\{onDisplayChange\}\s+stylePreset=\{stylePreset\}\s+onStylePresetChange=\{onStylePresetChange\}\s+units=\{units\}\s+tides=\{tides\}\s+chart=\{\{[\s\S]*?workspace=\{\{/.test(
    chartView,
  )
) {
  fail(
    "ChartView.tsx must pass the persisted display, onDisplayChange, the S-52 preset, the sounding unit and the archive/workspace models to SetupDrawer",
  );
}
if (/const \[display, setDisplay\] = useState/.test(chartView)) {
  fail("ChartView.tsx must not own the chart display state — App.tsx persists it in AppSettings");
}
if (/chart-view__controls/.test(chartView)) {
  fail("ChartView.tsx must not render the old chart-view__controls row");
}
if (!/altKey/.test(chartView) || !/shiftKey/.test(chartView) || !/KeyB/.test(chartView)) {
  fail("ChartView.tsx must wire the Alt+Shift+B full-brightness bailout");
}
// The bottom-right zoom buttons: a `role="group"` labelled "Map zoom" holding two circular
// `Button`s (radius `full`, `ui-btn__glyph` centred glyphs) with aria-labels, gated on the
// persisted `zoomControls` prop and zooming through the map (`zoomBy` → `map.zoomTo`).
for (const needle of [
  'className="chart-zoom"',
  'role="group" aria-label="Map zoom"',
  'aria-label="Zoom in"',
  'aria-label="Zoom out"',
  'radius="full"',
  "ui-btn__glyph",
  "zoomControls &&",
  "map.zoomTo(",
]) {
  if (!chartView.includes(needle)) fail(`ChartView.tsx must provide the zoom buttons (${needle})`);
}
if ((chartView.match(/chart-zoom__btn/g) ?? []).length < 2) {
  fail("ChartView.tsx must render two chart-zoom__btn buttons (plus and minus)");
}

const displaySection = read(DISPLAY_SECTION);
// The S-52 scheme is no longer a radio row inside the Display tab: it is the drawer's **theme
// selector preview buttons**, mounted directly below the four-tab Charts strip (checked in the
// drawer block below), so it stays visible whichever Charts tab is open.
for (const gone of [
  "SCHEME_OPTIONS",
  "Chart colour scheme",
  "chart-scheme",
  "The scheme also sets the application theme",
]) {
  if (displaySection.includes(gone)) {
    fail(
      `SetupDisplaySection.tsx must not carry the scheme picker "${gone}" — it is the drawer's theme selector preview buttons`,
    );
  }
}
if (!displaySection.includes("Alt+Shift+B")) {
  fail("SetupDisplaySection.tsx must document the Alt+Shift+B bailout shortcut");
}
if (!displaySection.includes("Slider")) {
  fail("SetupDisplaySection.tsx must render the brightness Slider");
}
if (!displaySection.includes("BRIGHTNESS_PERCENT_MIN")) {
  fail("the brightness slider must use the shared BRIGHTNESS_PERCENT_MIN floor");
}
// The S-52 display category lives in the Display section (Base always drawn), and the Depths
// section is wired: depth shading, the three contour thresholds and the sounding-unit quick toggle.
if (!displaySection.includes("Display category") || !displaySection.includes("CATEGORY_OPTIONS")) {
  fail("SetupDisplaySection.tsx must offer the S-52 display category (Base / Standard / Other)");
}
for (const category of ['"display_base"', '"display_standard"', '"display_other"']) {
  if (!displaySection.includes(category)) {
    fail(`SetupDisplaySection.tsx must offer the ${category} option`);
  }
}
// The display category is a **segmented-button** choice (Rule 7 §8): the `segment` shape of the one
// radio control — equal-width tiles, no radio circles, the orange `--segment-active-bg` selected
// state — with its explanation behind the caption row's `ⓘ` disclosure, never an inline paragraph.
for (const needle of [
  'variant="segment"',
  'caption="Display category"',
  'name="chart-display-category"',
  "<SetupInfoPopover",
  'title="Display category"',
]) {
  if (!displaySection.includes(needle)) {
    fail(
      `SetupDisplaySection.tsx must present the display category as a segmented-button row (${needle})`,
    );
  }
}
if (/<p className="ui-hint">[^<]{0,400}Base is always drawn/.test(displaySection)) {
  fail(
    "SetupDisplaySection.tsx must keep the display-category explanation behind the ⓘ disclosure, not an inline paragraph",
  );
}
// The zoom-buttons switch moved here from the Settings window's Appearance pane: the drawer is
// the single source of truth for chart operations.
for (const needle of ["zoomControls", "Show zoom buttons", "onZoomControlsChange"]) {
  if (!displaySection.includes(needle)) {
    fail(`SetupDisplaySection.tsx must carry the map-chrome zoom-buttons switch (${needle})`);
  }
}
if (/<Toggle[\s\S]*?description=/.test(displaySection)) {
  fail("SetupDisplaySection.tsx must carry toggle explanations in the info popover, not an inline description");
}
const depthsSection = read(DEPTHS_SECTION);
for (const needle of [
  "Depth shading",
  "shadeLabel",
  "state={`(${shadeLabel(preset.shades)})`}",
  "checked={preset.shades === 4}",
  "shallow",
  "safety",
  "deep",
  "DEPTH_CONTOUR_LIMITS",
  "SetupInfoPopover",
]) {
  if (!depthsSection.includes(needle)) {
    fail(`SetupDepthsSection.tsx must provide the depth controls (${needle})`);
  }
}
// Depth shading is a two-choice option: a state-titled Toggle row with its explanation behind the
// `ⓘ` disclosure — never a radio row and never an inline paragraph.
if (depthsSection.includes("RadioGroup")) {
  fail("SetupDepthsSection.tsx must use a state-titled Toggle row for the 2/4-shade choice — no RadioGroup");
}
if (/<Toggle[\s\S]*?description=/.test(depthsSection) || /<Input[\s\S]*?hint=/.test(depthsSection)) {
  fail(
    "SetupDepthsSection.tsx must carry its explanations in the info popovers (Toggle info / Input help), not inline paragraphs",
  );
}
// The sounding unit is set in the Units section only — the Depths section must not carry a
// second `units_depth` control (single Units surface, Phase D Slice C).
for (const gone of ["Soundings in feet", "onDepthUnitChange", "depthUnit"]) {
  if (depthsSection.includes(gone)) {
    fail(
      `SetupDepthsSection.tsx must not carry the unit control "${gone}" — units are set in the Units section`,
    );
  }
}

const statusBar = read(STATUS_BAR);
if (statusBar.includes("MODE_LABELS") || /app__statusbar__mode/.test(statusBar)) {
  fail("AppStatusBar.tsx must not render the retired mode readout");
}
if (!statusBar.includes("chart.flags")) {
  fail("AppStatusBar.tsx must render the chart warning flags in the left slot");
}
if (!statusBar.includes("chart.stats")) {
  fail("AppStatusBar.tsx must render the chart telemetry stats in the right strip");
}
if (!statusBar.includes("app__statusbar__divider")) {
  fail("AppStatusBar.tsx must separate telemetry items with the hairline app__statusbar__divider");
}
if (!/<Badge[^>]*variant=\{flag\.variant\}/.test(statusBar)) {
  fail("AppStatusBar.tsx must render Badges only from the flag variants (warnings/faults)");
}

const appTsx = read(APP_TSX);
if (appTsx.includes('"Ready."')) {
  fail('App.tsx must not post the retired "Ready." status message');
}
if (/<AppStatusBar\s+mode=/.test(appTsx)) {
  fail("App.tsx must not pass mode to AppStatusBar — the mode readout is retired");
}
if (/id:\s*"theme"/.test(appTsx)) {
  fail("App.tsx must not publish the retired Theme stat");
}
if (/<MainHeader\b/.test(appTsx)) {
  fail("App.tsx must not render the retired MainHeader top bar — its actions live in the drawer");
}
if (!appTsx.includes("themeForScheme(")) {
  fail("App.tsx must derive the UI theme from the chart scheme (themeForScheme)");
}
if (
  !/<ChartView\s+display=\{display\}\s+onDisplayChange=\{changeDisplay\}\s+catalogStaleAfterDays=\{settings\.chart_stale_after_days\}\s+autoConvert=\{settings\.chart_conversion_auto\}\s+zoomControls=\{settings\.chart_zoom_controls\}\s+units=\{\{[\s\S]*?\}\}\s+tides=\{\{[\s\S]*?\}\}\s+stylePreset=\{stylePreset\}\s+onStylePresetChange=\{changeStylePreset\}\s+onOpenSettings=\{openSettings\}\s+onOpenDocs=\{openDocs\}/.test(
    appTsx,
  )
) {
  fail(
    "App.tsx must pass the persisted display state, catalog staleness threshold, conversion preference, zoom-controls visibility, sounding unit, S-52 preset (sounding unit + rounding included) and workspace callbacks to ChartView",
  );
}

// The sounding unit/rounding reaches the readouts through one formatter: the strip states the unit
// (`chartStatusTelemetry`) and the click-to-inspect panel renders its depth facts through it.
const inspector = read(INSPECTOR);
if (!inspector.includes("formatInspectFact(")) {
  fail("ChartFeatureInspector.tsx must render inspected facts through formatInspectFact (sounding unit + rounding)");
}
if (!/sounding=\{sounding\}/.test(chartView)) {
  fail("ChartView.tsx must hand the sounding readout to ChartFeatureInspector");
}
if (!chartView.includes("const sounding = stylePreset.sounding;")) {
  fail(
    "ChartView.tsx must read the sounding unit/rounding from the preset (one source for the strip, the inspector and the canvas labels)",
  );
}
// The canvas labels take the same preset — the chart numerals and the readouts speak one unit.
const presetSource = read(path.join(REPO_ROOT, "src", "chartPreset.ts"));
for (const needle of ["depthLabelExpression", "usableDepthFilter", "DEPTH_VALUE_MISSING"]) {
  if (!presetSource.includes(`export function ${needle}(`) && !presetSource.includes(`export const ${needle} `)) {
    fail(`chartPreset.ts must export ${needle} (the canvas depth label conversion and its guard)`);
  }
}

const setupDrawer = read(SETUP_DRAWER);
// --- Navigation & drawer layout standard -------------------------------------------------------
// One rail tree (five top-level modules, Charts first), a placeholder for every unwired module,
// and — inside the Charts drawer — at most 4–5 simulated tabs, each routed to its section.
const MODULE_LABELS = ["Charts", "Routes & Voyages", "Hydro & Met", "Vessel & Resources", "Help & Support"];
for (const label of MODULE_LABELS) {
  if (!setupDrawer.includes(`label: "${label}"`)) {
    fail(`SetupDrawer.tsx must carry the "${label}" module in SETUP_MODULES`);
  }
}
const moduleLabelAt = MODULE_LABELS.map((label) => setupDrawer.indexOf(`label: "${label}"`));
if (
  moduleLabelAt.some((index) => index === -1) ||
  moduleLabelAt.some((index, i) => i > 0 && index <= moduleLabelAt[i - 1])
) {
  fail(
    "SetupDrawer.tsx must keep the module tree in order: Charts, Routes & Voyages, Hydro & Met, Vessel & Resources, Help & Support",
  );
}
for (const needle of [
  "SETUP_MODULES",
  "CHARTS_TABS",
  'data-setup-module={entry.id}',
  'role="group" aria-label="Setup modules"',
  'role="tablist"',
  'role="tab"',
  'role="tabpanel"',
  "aria-selected={selected}",
  "aria-controls={TAB_PANEL_ID}",
  "aria-labelledby={tabButtonId(state.tab)}",
  "handleTabKeys",
  "setup-drawer__divider",
]) {
  if (!setupDrawer.includes(needle)) {
    fail(`SetupDrawer.tsx must provide the navigation / tab-strip contract (${needle})`);
  }
}
const tabsStart = setupDrawer.indexOf("const CHARTS_TABS");
const tabsEnd = tabsStart === -1 ? -1 : setupDrawer.indexOf("];", tabsStart);
const tabsBlock = tabsStart === -1 || tabsEnd === -1 ? "" : setupDrawer.slice(tabsStart, tabsEnd);
const tabIds = [...tabsBlock.matchAll(/id: "([a-z-]+)"/g)].map((match) => match[1]);
if (tabIds.join(",") !== "display,depths,features,catalog") {
  fail(
    `SetupDrawer.tsx CHARTS_TABS must be display, depths, features, catalog (found ${tabIds.join(",") || "none"})`,
  );
}
if (tabIds.length > 5) {
  fail("SetupDrawer.tsx must cap a top-level drawer at 4–5 simulated tabs");
}
for (const label of ["Display", "Depths & Bathymetry", "Features & Symbols", "Catalog & Overlays"]) {
  if (!tabsBlock.includes(`label: "${label}"`)) {
    fail(`SetupDrawer.tsx must name the "${label}" Charts tab`);
  }
}
// The Routes & Voyages module: the same tab cap applied to the route-first workflow (four tabs —
// Routes / Route Details / Voyages / Check, the Phase 4a Route Check).
const routesTabsStart = setupDrawer.indexOf("const ROUTES_TABS");
const routesTabsEnd = routesTabsStart === -1 ? -1 : setupDrawer.indexOf("];", routesTabsStart);
const routesTabsBlock =
  routesTabsStart === -1 || routesTabsEnd === -1 ? "" : setupDrawer.slice(routesTabsStart, routesTabsEnd);
const routesTabIds = [...routesTabsBlock.matchAll(/id: "([a-z-]+)"/g)].map((match) => match[1]);
if (routesTabIds.join(",") !== "routes,route-details,voyages,route-check") {
  fail(
    `SetupDrawer.tsx ROUTES_TABS must be routes, route-details, voyages, route-check (found ${routesTabIds.join(",") || "none"})`,
  );
}
if (routesTabIds.length > 5) {
  fail("SetupDrawer.tsx must cap a top-level drawer at 4–5 simulated tabs (Routes & Voyages)");
}
for (const label of ["Routes", "Route Details", "Voyages", "Check"]) {
  if (!routesTabsBlock.includes(`label: "${label}"`)) {
    fail(`SetupDrawer.tsx must name the "${label}" Routes & Voyages tab`);
  }
}
for (const needle of [
  'state.routesTab === "routes"',
  "<SetupRoutesSection",
  "<SetupRouteDetailsSection",
  "<SetupVoyagesSection",
  'state.routesTab === "route-check"',
  "<SetupRouteCheckSection",
  "handleRoutesTabKeys",
  "routesTabButtonId",
  'dispatch({ type: "SET_ROUTES_TAB", id: entry.id })',
]) {
  if (!setupDrawer.includes(needle)) {
    fail(`SetupDrawer.tsx must route the Routes & Voyages tabs to their sections (${needle})`);
  }
}
if (!setupDrawer.includes('className="setup-drawer__tabs setup-drawer__tabs--four"')) {
  fail("SetupDrawer.tsx must mount the Routes & Voyages tab strip with the four-column modifier");
}
if (
  !setupDrawer.includes("<SetupRoutesSection") ||
  !setupDrawer.includes("onOpenRouteDetails")
) {
  fail("SetupDrawer.tsx must hand SetupRoutesSection the onOpenRouteDetails tab switch (card Edit)");
}
for (const needle of [
  'if (state.tab === "depths") {',
  "<SetupDepthsSection preset={stylePreset}",
  '} else if (state.tab === "features") {',
  "<SetupTextSymbolsSection preset={stylePreset} onPresetChange={onStylePresetChange} />",
  "<SetupChartFeaturesSection preset={stylePreset} onPresetChange={onStylePresetChange} />",
  '} else if (state.tab === "catalog") {',
  "chartsTabBody = <SetupChartsSection display={display} {...chart} />",
  "<SetupDisplaySection",
]) {
  if (!setupDrawer.includes(needle)) {
    fail(`SetupDrawer.tsx must route the Charts tabs to their sections (${needle})`);
  }
}
for (const needle of [
  '} else if (activeModule.id === "charts") {',
  '} else if (activeModule.id === "routes-voyages") {',
  "<SetupRoutesSection",
  '} else if (activeModule.id === "hydro-met") {',
  "body = <SetupTidesCurrentsSection {...tides} />;",
  '} else if (activeModule.id === "vessel-resources") {',
  "<SetupUnitsSection {...units} />",
  '} else if (activeModule.id === "help-support") {',
  "body = <SetupWorkspaceSection {...workspace} />;",
]) {
  if (!setupDrawer.includes(needle)) {
    fail(`SetupDrawer.tsx must route the module tree to its sections (${needle})`);
  }
}
for (const trimmed of ['id: "wrt"', 'label: "WRT Settings"', 'id: "vessel"', 'label: "Vessel Setup"']) {
  if (setupDrawer.includes(trimmed)) {
    fail(`SetupDrawer.tsx must not carry the trimmed section entry ${trimmed}`);
  }
}
// The selected tab's visual is the teal `[aria-selected="true"]` rule — the Button's `active` prop
// would add the blue `ui-btn--active` ghost state (and outrank the tab rule), so it is banned here.
if (setupDrawer.includes("active={selected}")) {
  fail(
    "SetupDrawer.tsx must mark the selected Charts tab with aria-selected only — `active` would add the blue ui-btn--active state instead of the teal tile",
  );
}
// --- Theme selector preview buttons (Rule 7 §8) -----------------------------------------------
// One preview button per S-52 palette, directly **below the four-tab Charts strip** and above the
// tab panel, behind a hairline and light padding: a `radiogroup` of the curated `Button`
// (role=radio, aria-checked, roving tabindex, Arrow/Home/End through the shared key helper), each
// wearing its scheme's face class, with the scheme's explanation in the group's `ⓘ` disclosure.
for (const needle of [
  "SCHEME_OPTIONS",
  "setup-drawer__scheme-bar",
  'className="setup-drawer__scheme"',
  'role="radiogroup"',
  'aria-label="Chart colour scheme"',
  'role="radio"',
  "aria-checked={selected}",
  "data-setup-scheme={entry.value}",
  "setup-drawer__scheme-button--${entry.value}",
  "handleSchemeKeys",
  "schemeButtonId",
  "onDisplayChange(withScheme(entry.value, display.brightness))",
  "<SetupInfoPopover",
  'title="Chart colour scheme"',
  'value: "day", label: "Day"',
  'value: "dusk", label: "Dusk"',
  'value: "night", label: "Night"',
]) {
  if (!setupDrawer.includes(needle)) {
    fail(`SetupDrawer.tsx must provide the theme selector preview buttons (${needle})`);
  }
}
const tabsStripAt = setupDrawer.indexOf('className="setup-drawer__tabs"');
const schemeBarAt = setupDrawer.indexOf('className="setup-drawer__scheme-bar"');
const tabPanelAt = setupDrawer.indexOf("id={TAB_PANEL_ID}");
if (
  tabsStripAt === -1 ||
  schemeBarAt === -1 ||
  tabPanelAt === -1 ||
  !(tabsStripAt < schemeBarAt && schemeBarAt < tabPanelAt)
) {
  fail(
    "SetupDrawer.tsx must mount the theme selector preview buttons directly below the four-tab Charts strip and above the tab panel",
  );
}
if (/setup-drawer__scheme[\s\S]{0,400}description=/.test(setupDrawer)) {
  fail(
    "SetupDrawer.tsx must keep the scheme explanation in the group's ⓘ disclosure, not an inline paragraph",
  );
}
// The Charts tab content: the actions sit at the top of `Catalog & Overlays` (actions separate
// from state), the archive record is on-demand metadata behind the row's `ⓘ` disclosure, and the
// catalog / ENC preferences the Settings window no longer carries live below the divider.
const chartsSection = read(CHARTS_SECTION);
for (const needle of [
  "Install chart archive file",
  "Chart catalog",
  "Return to chart",
  "onReturnToChart",
  "onInstall",
  "onOpenCatalog",
  "coverageNotice",
  "Scale lock",
  "<Toggle",
  "onScaleLockChange",
  // The catalog / ENC preferences the Settings window no longer carries (drawer = single source):
  "Catalog staleness (days)",
  "staleAfterDays",
  "onStaleAfterDaysChange",
  "Convert downloaded bundles automatically",
  "conversionAuto",
  "onConversionAutoChange",
  // Actions separate from state; chart properties on demand (reserved for the context menu).
  "setup-drawer__divider",
  "function archiveRecord(",
  'title="Chart properties"',
  "detail={archiveRecord(active, activeKind, palette)}",
  "on-demand metadata",
]) {
  if (!chartsSection.includes(needle)) {
    fail(`SetupChartsSection.tsx must provide ${needle}`);
  }
}
const chartsFnAt = chartsSection.indexOf("export function SetupChartsSection(");
if (chartsFnAt === -1) {
  fail("SetupChartsSection.tsx must export SetupChartsSection — the actions-first order cannot be checked");
} else {
  const chartsBody = chartsSection.slice(chartsFnAt);
  if (
    chartsBody.indexOf("const actions = (") === -1 ||
    chartsBody.indexOf("const actions = (") > chartsBody.indexOf('title="Scale lock"') ||
    chartsBody.indexOf("{overlayRows(") <= chartsBody.indexOf("const actions = (")
  ) {
    fail(
      "SetupChartsSection.tsx must put the archive actions at the top of the tab, above the state (Scale lock, Overlays)",
    );
  }
}
if (chartsSection.includes("The active archive is the one chart that owns")) {
  // The scope note lives inside the `archiveRecord` disclosure now, so it must precede the helper's
  // closing brace — an inline copy in the tab body would be the static description this standard retires.
  const scopeAt = chartsSection.indexOf("The active archive is the one chart that owns");
  const recordAt = chartsSection.indexOf("function archiveRecord(");
  const recordEnd = chartsSection.indexOf("export interface SetupChartsSectionProps", recordAt);
  if (recordAt === -1 || recordEnd === -1 || scopeAt < recordAt || scopeAt > recordEnd) {
    fail("SetupChartsSection.tsx must keep the single-active-chart scope note inside the chart-properties disclosure");
  }
}
if (
  /<Toggle[\s\S]*?description=/.test(
    chartsSection.slice(
      chartsSection.indexOf('title="Convert downloaded bundles automatically"'),
      chartsSection.indexOf("onChange={onConversionAutoChange}"),
    ),
  )
) {
  fail("SetupChartsSection.tsx must carry the automatic-conversion explanation in the info popover, not an inline description");
}
const workspaceSection = read(WORKSPACE_SECTION);
for (const needle of [
  'onOpenSettings("appearance")',
  'onOpenSettings("vessel")',
  'onOpenSettings("support")',
  'onOpenSettings("about")',
  "onOpenDocs",
]) {
  if (!workspaceSection.includes(needle)) {
    fail(`SetupWorkspaceSection.tsx must provide ${needle}`);
  }
}

/* Report --------------------------------------------------------------------- */

// The Depths tab (SetupDepthsSection) content controls were asserted above; the drawer routes it
// as the `depths` Charts tab (asserted with the tab strip).

// The mariner toggles: the Text & Symbols half of the Features & Symbols tab is wired (text groups
// + boundary / symbol style as state-titled Toggle rows — no radio row) and the Chart Features
// half carries the fairway highlight, the two independent cable / pipeline switches, the Display
// Base utility override and the full-sector-line no-op.
const textSymbolsSection = read(TEXT_SYMBOLS_SECTION);
for (const needle of [
  "Feature and aid names",
  "Light descriptions",
  "Other text",
  "Important text",
  "toggles.textImportant",
  "Boundary style",
  "Point symbol style",
  "paper_chart",
  "no-op",
  "ToggleList",
  "SetupInfoPopover",
  // Two-choice options are state-titled Toggle rows, never radio rows:
  "BOUNDARY_STATE",
  "POINT_SYMBOL_STATE",
  "state={`(${BOUNDARY_STATE[toggles.boundaryStyle]})`}",
  "state={`(${POINT_SYMBOL_STATE[toggles.pointSymbolStyle]})`}",
  "checked={toggles.boundaryStyle === \"symbolized\"}",
  "checked={toggles.pointSymbolStyle === \"paper_chart\"}",
]) {
  if (!textSymbolsSection.includes(needle)) {
    fail(`SetupTextSymbolsSection.tsx must provide the mariner text/symbol controls (${needle})`);
  }
}
if (textSymbolsSection.includes("RadioGroup")) {
  fail("SetupTextSymbolsSection.tsx must use state-titled Toggle rows for the two-choice styles — no RadioGroup");
}
// The compact-row rule: a drawer toggle carries its explanation in the `info` slot, never as an
// inline `description` paragraph, so the section reads as titles.
if (/<Toggle[\s\S]*?description=/.test(textSymbolsSection)) {
  fail(
    "SetupTextSymbolsSection.tsx must carry toggle explanations in the info popover, not an inline description",
  );
}
// The Chart Features section owns the chart-content switches: the safety-fairway highlight, the
// two independent cable / pipeline switches, the Display Base utility override and the sector-line
// no-op.  The Charts section keeps the archive record and its actions and must not carry them.
const featuresSection = read(CHART_FEATURES_SECTION);
for (const needle of [
  "Show cables",
  "Show pipelines",
  "Highlight safety fairways",
  "Allow utilities in Display Base",
  "Show maritime boundaries",
  "Show restricted areas",
  "Show cautionary notes",
  "Show seabed features",
  "Show data accuracy notes",
  "Full light-sector lines",
  "ToggleList",
  "toggles.pipelines",
  "toggles.cables",
  "toggles.fullSectorLines",
  "toggles.highlightSafetyFairways",
  "toggles.allowBaseUtilities",
  "toggles.maritimeBoundaries",
  "toggles.restrictedAreas",
  "toggles.cautionaryNotes",
  "toggles.seabedFeatures",
  "toggles.dataAccuracyNotes",
  "SetupInfoPopover",
  "geometry only",
  "text_other",
  "mud",
]) {
  if (!featuresSection.includes(needle)) {
    fail(`SetupChartFeaturesSection.tsx must provide the chart-feature toggles (${needle})`);
  }
}
// The compact rows: the class-list copy lives in the `info` popovers, and the hint must say that
// the switches gate geometry while seabed-nature text follows `text_other`.
if (/<Toggle[\s\S]*?description=/.test(featuresSection)) {
  fail(
    "SetupChartFeaturesSection.tsx must carry toggle explanations in the info popover, not an inline description",
  );
}
if (!/<code>text_other<\/code>/.test(featuresSection)) {
  fail(
    "SetupChartFeaturesSection.tsx must name text_other as the home of the mud / sand / clay seabed labels",
  );
}
for (const needle of ["Show cables", "Show pipelines", "Full light-sector lines"]) {
  if (chartsSection.includes(needle)) {
    fail(
      `SetupChartsSection.tsx must not carry the chart-feature toggle "${needle}" — the archive record and the display toggles are separate concerns (Features & Symbols tab)`,
    );
  }
}

// The Tides & Currents section is an honest stub inside the `Hydro & Met` module: no tide or current
// feed is wired, so the section must state that in plain text beside the two persisted switches.
const tidesSection = read(TIDES_CURRENTS_SECTION);
for (const needle of [
  "Show tide stations",
  "Show current stations",
  "No tide or current data source is configured",
  "showTideStations",
  "showCurrentStations",
  "ToggleList",
]) {
  if (!tidesSection.includes(needle)) {
    fail(`SetupTidesCurrentsSection.tsx must provide the tide-stub controls (${needle})`);
  }
}
if (!tidesSection.includes("tide_current_source") && !tidesSection.includes("source")) {
  fail("SetupTidesCurrentsSection.tsx must show the persisted tide_current_source row");
}
if (!tidesSection.toLowerCase().includes("no tide or current")) {
  fail(
    "SetupTidesCurrentsSection.tsx must say that no tide or current data source is configured — the stubs are unbacked",
  );
}
if (!appTsx.includes("tides={{")) {
  fail("App.tsx must hand the persisted tide / current settings to ChartView through the `tides` prop");
}

// The Units section is the single place units are set: the four active chart units first, then the
// eleven saved-for-later preferences — 9 binary Toggle rows and 2 Combobox selects, all persisted
// through the one `onReservedChange` writer.  No RadioGroup may return to the drawer.
const unitsSection = read(UNITS_SECTION);
for (const needle of [
  // The 2-option units are compact Toggle sliders titled <Setting> with the value in effect in the
  // `state` slot — "Distance (km)" — and the 3+ rule is a Combobox; no radio row.
  'title="Distance"',
  "state={activeState(distance)}",
  'title="Depth & soundings"',
  "state={activeState(depth)}",
  'title="Speed"',
  "state={activeState(SPEED_STATE_TEXT[speed])}",
  "Round soundings",
  // The saved-for-future-readouts group: heading, the nine binary labels, the two select labels.
  "Saved for future readouts",
  "RESERVED_TOGGLES",
  "RESERVED_SELECTS",
  "ReservedSelectField",
  "label: \"Height\"",
  "label: \"Temperature\"",
  "label: \"Pressure\"",
  "label: \"Fuel volume\"",
  "label: \"Date format\"",
  "label: \"Time format\"",
  "label: \"Time zone\"",
  "label: \"Bearings\"",
  "label: \"Sailing\"",
  "Wind speed",
  "Position format",
  "Toggle",
  "ToggleList",
  "SetupInfoPopover",
  "Combobox",
  "units_height",
  "units_wind_speed",
  "units_temperature",
  "units_pressure",
  "units_fuel",
  "position_format",
  "date_format",
  "time_format",
  "bearing_mode",
  "sailing_calc",
  "meteorology_units",
  // The option names the rows' parentheticals, popovers and select lists print.
  "SPEED_STATE_TEXT",
  "km/h",
  "nm",
  "km",
  "kt",
  "ft",
  "gal",
  "°C",
  "°F",
  "hPa",
  "inHg",
  "ISO",
  "24h",
  "AM/PM",
  "Local",
  "UTC",
  "True",
  "Magnetic",
  "Rhumb line",
  "Great circle",
  // Read-out honesty: the controls persist and nothing consumes them yet.
  "saved in settings",
  "Nothing consumes them yet",
]) {
  if (!unitsSection.includes(needle)) {
    fail(`SetupUnitsSection.tsx must provide the Units controls (${needle})`);
  }
}
if (unitsSection.includes("RadioGroup")) {
  fail("SetupUnitsSection.tsx must use the compact Toggle rows for the 2-option units — no RadioGroup");
}
if (/<Toggle[\s\S]*?description=/.test(unitsSection)) {
  fail("SetupUnitsSection.tsx must carry toggle explanations in the info popover, not an inline description");
}
// The eleven controls read the saved record through their typed row accessors and write through
// the one `onReservedChange` writer — no read-only `ui-defrow` rows survive — and every binary
// row states the value in effect through the `state` slot (never a static "in <alternate>" title).
for (const needle of [
  "checked={row.checked(reserved)}",
  "state={activeState(row.names[value] ?? value)}",
  "onReservedChange(row.patch(next))",
  "onReservedChange(row.patch(value))",
  "selectedValue={saved}",
  "onReservedChange: (patch: Partial<UnitPlaceholderSettings>) => void",
]) {
  if (!unitsSection.includes(needle)) {
    fail(`SetupUnitsSection.tsx must wire the saved-for-later controls to the settings record (${needle})`);
  }
}
if (unitsSection.includes("ui-defrow")) {
  fail("SetupUnitsSection.tsx must not render the eleven preferences as read-only ui-defrow rows any more");
}
// The units explanation is an `ⓘ` disclosure on the "Units" group label, not an inline paragraph.
const unitsInfoAt = unitsSection.indexOf('title="Units"');
if (
  unitsInfoAt === -1 ||
  !unitsSection.slice(unitsInfoAt, unitsInfoAt + 800).includes("Each row shows the unit in effect in parentheses")
) {
  fail(
    'SetupUnitsSection.tsx must carry the units explanation in a title="Units" ⓘ disclosure, not an inline paragraph',
  );
}
if (/<p className="ui-hint">\s*Each row shows the unit in effect/.test(unitsSection)) {
  fail(
    "SetupUnitsSection.tsx must keep the units explanation behind its ⓘ disclosure, not an inline paragraph",
  );
}
// The active-state token: the Toggle primitive's optional `state` slot, flipped to the accent
// text role while the switch is on and muted while it is off — existing tokens, no new colour.
const togglePrimitive = read(path.join(REPO_ROOT, "src", "components", "ui", "Toggle.tsx"));
const uiSheet = read(path.join(REPO_ROOT, "src", "components", "ui", "ui.css"));
for (const needle of ["state?: ReactNode", "ui-toggle__state", 'checked && "ui-toggle__state--on"']) {
  if (!togglePrimitive.includes(needle)) {
    fail(`Toggle.tsx must provide the active-state slot (${needle})`);
  }
}
const stateRuleStart = uiSheet.indexOf(".ui-toggle__state {");
const stateRuleEnd = uiSheet.indexOf(".ui-toggle__desc");
const stateRule = stateRuleStart === -1 || stateRuleEnd === -1 ? "" : uiSheet.slice(stateRuleStart, stateRuleEnd);
if (!stateRule.includes("var(--text-faint)") || !stateRule.includes("var(--accent-bright)")) {
  fail(
    "ui.css must colour .ui-toggle__state with the existing muted role and .ui-toggle__state--on with the accent text role",
  );
}
if (/#[0-9a-fA-F]{3,8}|rgba?\(/.test(stateRule)) {
  fail("the toggle state token must use design tokens only — no raw colour literal (Rule 7)");
}
if (!appTsx.includes("onReservedChange: changeReservedUnit")) {
  fail("App.tsx must hand the reserved-preference writer to ChartView in the `units` object");
}
if (!appTsx.includes("function changeReservedUnit(")) {
  fail("App.tsx must own the reserved-preference writer (one-key patch through saveSettings)");
}
if (!appTsx.includes("units={{")) {
  fail("App.tsx must hand the persisted units to ChartView through the `units` prop");
}
const appearancePane = read(path.join(REPO_ROOT, "src", "components", "settings", "AppearancePane.tsx"));
for (const gone of [
  // The drawer's Units section is the single Units surface …
  "units_distance",
  "units_depth",
  "units_speed",
  "round_soundings",
  "DISTANCE_OPTIONS",
  // … and the drawer is the single source of truth for chart operations: the Settings window's
  // Appearance pane carries no chart display, catalog or map-chrome control.
  "chart_scheme",
  "Chart display scheme",
  "SHADE_OPTIONS",
  "SCHEME_OPTIONS",
  "RadioGroup",
  "chart_stale_after_days",
  "Catalog staleness",
  "chart_conversion_auto",
  "Convert downloaded bundles",
  "chart_zoom_controls",
  "Show zoom buttons",
]) {
  if (appearancePane.includes(gone)) {
    fail(
      `AppearancePane.tsx must not carry the chart-operational control "${gone}" — the drawer is the single source of truth (Units / Display / Charts)`,
    );
  }
}
for (const pointer of ["Display", "Charts", "Units", "setup drawer"]) {
  if (!appearancePane.includes(pointer)) {
    fail(`AppearancePane.tsx must point at the setup drawer where the chart controls live (${pointer})`);
  }
}

// The reserved vocabularies are a mirror: every constant in `settings.rs` has its union in
// `src/types.ts` with the same identifiers and the same first entry (the default), so a reader
// written against one side cannot meet an identifier the other side rejects.
const settingsRs = read(path.join(REPO_ROOT, "src-tauri", "src", "settings.rs"));
const typesTs = read(path.join(REPO_ROOT, "src", "types.ts"));
for (const [constant, union] of [
  ["DISTANCE_UNITS", 'DistanceUnit = "nm" | "km"'],
  ["DEPTH_UNITS", 'DepthUnit = "m" | "ft"'],
  ["SPEED_UNITS", 'SpeedUnit = "kt" | "kmh"'],
  ["HEIGHT_UNITS", 'HeightUnit = "m" | "ft"'],
  ["WIND_SPEED_UNITS", 'WindSpeedUnit = "kt" | "mps" | "kmh"'],
  ["TEMPERATURE_UNITS", 'TemperatureUnit = "c" | "f"'],
  ["PRESSURE_UNITS", 'PressureUnit = "hpa" | "inhg"'],
  ["FUEL_UNITS", 'FuelUnit = "l" | "gal"'],
  ["POSITION_FORMATS", 'PositionFormat = "ddm" | "dd" | "dms"'],
  ["DATE_FORMATS", 'DateFormat = "iso" | "locale"'],
  ["TIME_FORMATS", 'TimeFormat = "24h" | "12h"'],
  ["TIME_ZONES", 'TimeZone = "local" | "utc"'],
  ["BEARING_MODES", 'BearingMode = "true" | "magnetic"'],
  ["SAILING_CALCS", 'SailingCalc = "rhumb" | "great_circle"'],
]) {
  if (!new RegExp(`pub const ${constant}: \\[&str; \\d+\\] = \\[`).test(settingsRs)) {
    fail(`settings.rs must declare the ${constant} vocabulary`);
  }
  if (!typesTs.includes(union)) {
    fail(`src/types.ts must mirror ${constant} as \`export type ${union}\``);
  }
}
// The placeholder fields themselves must exist on both records with the first vocabulary value.
for (const [field, value] of [
  ["units_height", '"m"'],
  ["units_wind_speed", '"kt"'],
  ["units_temperature", '"c"'],
  ["units_pressure", '"hpa"'],
  ["units_fuel", '"l"'],
  ["position_format", '"ddm"'],
  ["date_format", '"iso"'],
  ["time_format", '"24h"'],
  ["time_zone", '"local"'],
  ["bearing_mode", '"true"'],
  ["sailing_calc", '"rhumb"'],
]) {
  if (!new RegExp(`pub ${field}: String,`).test(settingsRs)) {
    fail(`settings.rs must declare the ${field} placeholder field`);
  }
  if (!typesTs.includes(`${field}: ${value},`)) {
    fail(`src/types.ts DEFAULT_SETTINGS must default ${field} to ${value}`);
  }
}

// The Vessel & Resources module is a two-view strip (`Vessel` | `Units`, the same tab pattern as
// the Charts tabs) and the `Vessel` view is `SetupVesselSection` — the vessel record (SQLite
// V003 + V010).  `VesselProvider` is mounted once at the application root (`App.tsx`, beside
// `RouteProvider` / `VoyageProvider`) so every surface — the vessel editor and the Route Report
// header — resolves `useVessel()`; the drawer no longer wraps the module in its own provider.  The
// view opens on three sub-pages (Identity & Compliance, Dimensions & Clearance, Propulsion &
// Hydrostatics) selected by a top row of navigation buttons wearing the same teal
// `--tab-active-bg` / `--tab-active-fg` `setup-drawer__tab` face as the Charts tabs, with every
// field a 1/3–2/3 `.setup-drawer__field` row.
for (const needle of [
  "RESOURCE_TABS",
  'aria-label="Vessel & Resources views"',
  "data-setup-resource={entry.id}",
  "handleResourceKeys",
  "resourceButtonId",
  "RESOURCE_PANEL_ID",
  "<SetupVesselSection />",
  '{state.resourceTab === "units" ? (',
]) {
  if (!setupDrawer.includes(needle)) {
    fail(
      `SetupDrawer.tsx must provide the Vessel & Resources view strip (Vessel | Units) and mount SetupVesselSection (${needle})`,
    );
  }
}
if (setupDrawer.includes("<VesselProvider>")) {
  fail(
    "SetupDrawer.tsx must not mount its own VesselProvider — it is mounted once at the application root (App.tsx), where the Route Report header's useVessel() resolves",
  );
}
for (const needle of [
  'import { VesselProvider } from "./vessel";',
  "<VesselProvider>",
  "</VesselProvider>",
  "<RouteProvider>",
  "<VoyageProvider>",
]) {
  if (!read(APP_TSX).includes(needle)) {
    fail(`App.tsx must mount the VesselProvider beside RouteProvider / VoyageProvider (${needle})`);
  }
}
if (!setupDrawer.includes("RESOURCE_TABS.length") || setupDrawer.includes('id: "vessel"')) {
  fail(
    "SetupDrawer.tsx must route the Vessel & Resources strip through RESOURCE_TABS (and keep the trimmed vessel entry out)",
  );
}
const vesselSection = read(VESSEL_SECTION);
for (const needle of [
  'id: "identity", label: "Identity & Compliance"',
  'id: "dimensions", label: "Dimensions & Clearance"',
  'id: "propulsion", label: "Propulsion & Hydrostatics"',
  'className="setup-drawer__subtabs"',
  'aria-label="Vessel sections"',
  'className="setup-drawer__tab setup-drawer__subtab"',
  "aria-selected={selected}",
  "data-vessel-page={entry.id}",
  'role="tabpanel"',
  "handlePageKeys",
  "vesselPageButtonId",
  "setup-drawer__field",
  "SetupInfoPopover",
  "useVessel()",
  // The draft is the provider's, so a Vessel ↔ Units switch keeps it (no local useState draft here).
  "updateDraft({ form:",
  "updateDraft({ texts:",
  "draft.dirty",
  "onClick={resetDraft}",
  "VESSEL_MEASUREMENT_FIELDS",
  "parseMeasurement",
  "Save vessel",
  "label: \"Vessel name\"",
  'label: "IMO number"',
  'label: "MMSI"',
  'label: "GT"',
  'label: "NT"',
  'label: "GRT"',
  'label: "DWT"',
  'label: "LOA (m)"',
  'label: "LBP (m)"',
  'label: "Breadth (m)"',
  'label: "Deep draft (m)"',
  'label: "Height (m)"',
  'label: "Main engine"',
  'label: "Fuel grade"',
  'label: "Generators"',
  'label: "Gen. burn (L/day)"',
  'label: "Activity mode"',
  'label: "Cb"',
  'label: "Cb ref. draft (m)"',
  "Air draft is derived",
  "deliberately not",
]) {
  if (!vesselSection.includes(needle)) {
    fail(`SetupVesselSection.tsx must provide the Vessel view (${needle})`);
  }
}
if (vesselSection.includes("active={selected}")) {
  fail(
    "SetupVesselSection.tsx must mark the selected sub-page with aria-selected only — `active` would add the blue ui-btn--active state instead of the teal tile",
  );
}
if (vesselSection.includes("RadioGroup")) {
  fail(
    "SetupVesselSection.tsx must not carry a RadioGroup — the sub-page strip is the tab pattern and the fields are Inputs",
  );
}
// The draft lives in `VesselProvider`, not in the section: the module unmounts the editor when it
// swaps `Vessel` for `Units`, so a section-held draft (and its "Unsaved changes." hint) died with
// it.  The provider seeds a clean draft from the record, marks an edit dirty, and re-seeds the
// draft from the row Rust stored after a save.
const vesselModule = read(path.join(REPO_ROOT, "src", "vessel.tsx"));
for (const needle of [
  "EMPTY_VESSEL_INFO",
  "interface VesselDraft",
  "draft: VesselDraft;",
  "updateDraft: (patch: VesselDraftPatch) => void;",
  "resetDraft: () => void;",
  "function seededDraft(",
  "form: patch.form ?? current.form,",
  "texts: patch.texts ?? current.texts,",
  "current.dirty ? current : seededDraft(vessel)",
  "setDraft(seededDraft(outcome.value));",
]) {
  if (!vesselModule.includes(needle)) {
    fail(`src/vessel.tsx must keep the vessel draft in the provider (${needle})`);
  }
}
if (vesselSection.includes("useState<VesselInfo>") || vesselSection.includes("useState<Record<")) {
  fail(
    "SetupVesselSection.tsx must not hold the draft itself — `draft` / `updateDraft` from useVessel() is what survives a Vessel ↔ Units switch",
  );
}
// The two-column field grid (1/3 label, 2/3 control) is layout only and token-driven.
expectDecl(".setup-drawer__field", "grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);");
expectDecl(".setup-drawer__field", "gap: var(--space-2);");
// The Settings window keeps the application-level pointer only: `VesselPane` no longer edits the
// record — one record, one editor (the drawer's Vessel view).
const vesselPane = read(path.join(REPO_ROOT, "src", "components", "settings", "VesselPane.tsx"));
for (const gone of ["<Input", "<Textarea", "onChange=", "save("]) {
  if (vesselPane.includes(gone)) {
    fail(
      `VesselPane.tsx must not carry the vessel editor any more (${gone}) — the drawer's Vessel view is the one editor`,
    );
  }
}
for (const pointer of ["Vessel &amp; Resources", "setup drawer", "useVessel"]) {
  if (!vesselPane.includes(pointer)) {
    fail(`VesselPane.tsx must point at the drawer's Vessel view (${pointer})`);
  }
}
// The vessel record's V010 fields are a mirror (Rule 11): text is `String` / `string`, a
// measurement is `Option<f64>` / `number | null` (NULL = not recorded, never a zero), and the
// migration that adds them is registered in `MIGRATIONS` (a two-place change).
const vesselRs = read(path.join(REPO_ROOT, "src-tauri", "src", "vessel.rs"));
const dbRs = read(path.join(REPO_ROOT, "src-tauri", "src", "db.rs"));
if (!dbRs.includes('"V010__vessel_technical_fields.sql"')) {
  fail("db.rs MIGRATIONS must register V010__vessel_technical_fields.sql");
}
for (const field of ["mmsi", "main_engine_type", "fuel_grade", "generator_type", "ops_mode"]) {
  if (!new RegExp(`pub ${field}: String,`).test(vesselRs)) {
    fail(`vessel.rs must declare the ${field} text field`);
  }
  if (!typesTs.includes(`${field}: string;`)) {
    fail(`src/types.ts VesselInfo must mirror ${field} as a string`);
  }
}
for (const field of [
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
]) {
  if (!new RegExp(`pub ${field}: Option<f64>,`).test(vesselRs)) {
    fail(`vessel.rs must declare the ${field} measurement as Option<f64>`);
  }
  if (!typesTs.includes(`${field}: number | null;`)) {
    fail(`src/types.ts VesselInfo must mirror ${field} as number | null`);
  }
  if (!vesselSection.includes(field)) {
    fail(`SetupVesselSection.tsx must edit the ${field} measurement`);
  }
}

// The specialty overlay seam (`chartOverlays`): the drawer's Charts section lists one row per
// adapter — installed with a visibility switch, or disabled and labelled "not installed" until an
// archive of its kind is installed through the ordinary catalog / file flow.  The view resolves
// them against the inventory (it owns the status), App persists the switch, and the seam keeps
// `CHART_INSPECT_SOURCE = "chart"` (check:view) with no second installer UI of its own.
const overlaysModule = read(path.join(REPO_ROOT, "src", "chartOverlays.ts"));
for (const needle of [
  "boem_blocks",
  "usace_survey",
  "boem-blocks",
  "usace-survey",
  "overlay-boem_blocks",
  "overlay-usace_survey",
  "overlay-vectors",
  "not-installed",
  "resolveOverlays",
  "activeOverlays",
  "installedOverlays",
  "isOverlayArchiveKind",
]) {
  if (!overlaysModule.includes(needle)) {
    fail(`chartOverlays.ts must provide the overlay adapter seam (${needle})`);
  }
}
if (overlaysModule.includes("installable: false")) {
  fail("chartOverlays.ts must mark the overlay kinds installable — they install through the ordinary archive flow");
}
for (const needle of [
  "Overlays",
  "not installed",
  "overlayRows(",
  "onOverlayVisibilityChange",
  "SetupInfoPopover",
  "add one through",
  "Specialty overlay archives",
]) {
  if (!chartsSection.includes(needle)) {
    fail(`SetupChartsSection.tsx must provide the overlay rows (${needle})`);
  }
}
if (chartsSection.includes("installs S-57 chart archives only")) {
  fail(
    "SetupChartsSection.tsx must not claim the build installs S-57 chart archives only — overlay kinds are installable",
  );
}
if (!chartView.includes("resolveOverlays(") || !chartView.includes("installedOverlays(")) {
  fail("ChartView.tsx must resolve the specialty overlays against the installed inventory");
}
if (!chartView.includes("overlays: overlayResolutions")) {
  fail("ChartView.tsx must hand the resolved overlays to the Charts section");
}
if (!appTsx.includes("overlays={{") || !appTsx.includes("overlayVisibilityFromSettings(settings)")) {
  fail("App.tsx must pass the persisted overlay visibility to ChartView through the `overlays` prop");
}
if (
  !settingsRs.includes("pub show_boem_blocks: bool") ||
  !settingsRs.includes("pub show_usace_survey: bool") ||
  !typesTs.includes("show_boem_blocks: boolean;") ||
  !typesTs.includes("show_usace_survey: boolean;")
) {
  fail("settings.rs and src/types.ts must both carry the overlay visibility switches");
}
// R5 — the click-to-inspect opt-in: persisted (`overlay_inspect`, default off, no migration), mirrored
// Rust↔TS, with its compact Toggle in the Charts overlay group; the click handler reads it through
// the ref the once-subscribed map listener can see.
if (
  !settingsRs.includes("pub overlay_inspect: bool") ||
  !settingsRs.includes("pub const OVERLAY_INSPECT_DEFAULT: bool = false;") ||
  !typesTs.includes("overlay_inspect: boolean;") ||
  !typesTs.includes("overlay_inspect: false,")
) {
  fail("settings.rs and src/types.ts must carry `overlay_inspect` (default false)");
}
for (const needle of [
  'title="Inspect overlays on click"',
  "overlayInspect",
  "onOverlayInspectChange",
  "checked={overlayInspect}",
]) {
  if (!chartsSection.includes(needle)) {
    fail(`SetupChartsSection.tsx must carry the overlay inspection toggle (${needle})`);
  }
}
for (const needle of [
  "function changeOverlayInspect(next: boolean): void {",
  "inspect: settings.overlay_inspect",
  "onInspectChange: changeOverlayInspect",
]) {
  if (!appTsx.includes(needle)) {
    fail(`App.tsx must persist the overlay inspection switch (${needle})`);
  }
}
for (const needle of [
  "const overlayControlsRef = useRef(overlays);",
  "overlayControlsRef.current.inspect",
  "overlayInspect: overlays.inspect",
  "onOverlayInspectChange: overlays.onInspectChange",
]) {
  if (!chartView.includes(needle)) {
    fail(`ChartView.tsx must read the overlay inspection opt-in and pass its switch down (${needle})`);
  }
}

/* Measurement tools (Slice 1): pure geodesic maths, state machine, GeoJSON, CSS and wiring ------ */

{
  const MEASURE_PLACEHOLDER = "—";
  const origin = { longitude: 0, latitude: 0 };
  const oneDegreeNorth = { longitude: 0, latitude: 1 };
  const oneDegreeEast = { longitude: 1, latitude: 0 };

  const degreeMetres = haversineMetres(origin, oneDegreeNorth);
  if (!(Math.abs(degreeMetres - 111195) < 60)) {
    fail(`haversineMetres(0°, 1° latitude) → ${degreeMetres} must be ≈ 111.19 km`);
  }
  const equatorDegree = haversineMetres(origin, oneDegreeEast);
  if (!(Math.abs(equatorDegree - degreeMetres) < 1)) {
    fail("haversineMetres must be symmetric for 1° latitude and 1° longitude at the equator");
  }
  if (haversineMetres(origin, origin) !== 0) fail("haversineMetres must be 0 for identical points");
  if (!Number.isNaN(haversineMetres(origin, { longitude: Number.NaN, latitude: 0 }))) {
    fail("haversineMetres must answer NaN for an invalid coordinate");
  }
  if (!(Math.abs(EARTH_MEAN_RADIUS_M - 6371008.8) < 0.001)) {
    fail("EARTH_MEAN_RADIUS_M must be the mean radius 6371008.8 m");
  }

  const bearingNorth = initialTrueBearingDeg(origin, oneDegreeNorth);
  const bearingEast = initialTrueBearingDeg(origin, oneDegreeEast);
  const bearingSouth = initialTrueBearingDeg(origin, { longitude: 0, latitude: -1 });
  const bearingWest = initialTrueBearingDeg(origin, { longitude: -1, latitude: 0 });
  if (!(Math.abs(bearingNorth) < 1e-6)) fail(`bearing north → ${bearingNorth} must be 0°`);
  if (!(Math.abs(bearingEast - 90) < 1e-6)) fail(`bearing east → ${bearingEast} must be 90°`);
  if (!(Math.abs(bearingSouth - 180) < 1e-6)) fail(`bearing south → ${bearingSouth} must be 180°`);
  if (!(Math.abs(bearingWest - 270) < 1e-6)) fail(`bearing west → ${bearingWest} must be 270°`);
  if (!Number.isNaN(initialTrueBearingDeg(origin, origin))) {
    fail("initialTrueBearingDeg must answer NaN for coincident points");
  }
  if (wrapBearingDeg(-90) !== 270 || wrapBearingDeg(360) !== 0 || wrapBearingDeg(450) !== 90) {
    fail("wrapBearingDeg must wrap into [0, 360)");
  }
  const bearingSamples = [
    [0, "000.0°T"],
    [45, "045.0°T"],
    [90.25, "090.3°T"],
    [180, "180.0°T"],
    [270, "270.0°T"],
    [-0.04, "000.0°T"],
    [359.96, "000.0°T"],
    [360, "000.0°T"],
  ];
  for (const [degrees, expected] of bearingSamples) {
    const text = formatBearingTrue(degrees);
    if (text !== expected) fail(`formatBearingTrue(${degrees}) → ${text}, expected ${expected}`);
    if (text.length !== 7) fail(`formatBearingTrue(${degrees}) → ${text} must be 7 chars`);
  }
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY]) {
    if (formatBearingTrue(bad) !== MEASURE_PLACEHOLDER) {
      fail(`formatBearingTrue(${bad}) must answer the placeholder`);
    }
  }

  if (formatMeasureDistance(1852, "nm") !== "1.000 nm") {
    fail(`formatMeasureDistance(1852, nm) → ${formatMeasureDistance(1852, "nm")}`);
  }
  if (formatMeasureDistance(1000, "km") !== "1.000 km") {
    fail(`formatMeasureDistance(1000, km) → ${formatMeasureDistance(1000, "km")}`);
  }
  if (formatMeasureDistance(-1, "nm") !== MEASURE_PLACEHOLDER) {
    fail("formatMeasureDistance must answer the placeholder for a negative distance");
  }
  if (formatMeasureDistance(Number.NaN, "km") !== MEASURE_PLACEHOLDER) {
    fail("formatMeasureDistance must answer the placeholder for a non-finite distance");
  }

  const a = { longitude: -118.27, latitude: 33.72 };
  const b = { longitude: -118.26, latitude: 33.72 };
  const c = { longitude: -118.26, latitude: 33.73 };
  const legs = legsFor([a, b, c]);
  if (legs.length !== 2) fail("legsFor must build one leg per consecutive vertex pair");
  const total = totalMetres(legs);
  if (!(Math.abs(total - (legs[0].distanceMetres + legs[1].distanceMetres)) < 1e-6)) {
    fail("totalMetres must sum the leg distances");
  }
  if (totalMetres([measureLeg(a, a)]) !== 0) fail("a zero-length leg contributes 0 m");
  if (legs[0].bearingDeg < 80 || legs[0].bearingDeg > 100) {
    fail(`eastbound bearing → ${legs[0].bearingDeg} must sit near 90°T`);
  }
  const built = buildMeasurement("m-1", "polyline", [a, b, c]);
  if (built.legs.length !== 2 || built.totalMetres !== total) {
    fail("buildMeasurement must derive legs and the total from its vertices");
  }

  const armedRb = reduceMeasureState(EMPTY_MEASURE_STATE, { type: "start", tool: "range_bearing" });
  if (armedRb.phase !== "armed" || !isMeasureActive(armedRb)) {
    fail("start must arm the tool");
  }
  const rbPreview = reduceMeasureState(armedRb, { type: "click", point: a });
  if (rbPreview.phase !== "previewing" || rbPreview.vertices.length !== 1) {
    fail("the first click must place the anchor and enter previewing");
  }
  const sameClick = reduceMeasureState(rbPreview, { type: "click", point: a });
  if (sameClick !== rbPreview) fail("a coincident click must be ignored (min leg guard)");
  if (MIN_MEASURE_LEG_METRES <= 0) fail("MIN_MEASURE_LEG_METRES must be positive");
  const rbDone = reduceMeasureState(rbPreview, { type: "click", point: b });
  if (rbDone.phase !== "armed" || rbDone.completed.length !== 1) {
    fail("the second R&B click must auto-finish and re-arm the tool");
  }
  if (rbDone.completed[0].tool !== "range_bearing" || rbDone.completed[0].id !== "m-1") {
    fail("R&B completion must carry the tool and the deterministic id");
  }
  const secondRb = reduceMeasureState(rbDone, { type: "click", point: c });
  const secondRbDone = reduceMeasureState(secondRb, { type: "click", point: b });
  if (secondRbDone.completed.length !== 2 || secondRbDone.completed[1].id !== "m-2") {
    fail("completed measurements must accumulate with monotonic ids");
  }

  const armedPoly = reduceMeasureState(EMPTY_MEASURE_STATE, { type: "start", tool: "polyline" });
  if (armedPoly.completed.length !== 0) fail("starting a polyline must start with no completed rows");
  const p1 = reduceMeasureState(armedPoly, { type: "click", point: a });
  const p2 = reduceMeasureState(p1, { type: "click", point: b });
  if (p2.vertices.length !== 2 || p2.phase !== "previewing") {
    fail("polyline clicks must append vertices and stay previewing");
  }
  const p2Dup = reduceMeasureState(p2, { type: "click", point: b });
  if (p2Dup !== p2) fail("a polyline duplicate click must add no leg");
  const p3 = reduceMeasureState(p2, { type: "click", point: c });
  const polyDone = reduceMeasureState(p3, { type: "finish" });
  if (polyDone.phase !== "armed" || polyDone.completed.length !== 1) {
    fail("finish must commit a polyline measurement and re-arm");
  }
  if (polyDone.completed[0].legs.length !== 2) {
    fail("the completed polyline must keep every leg");
  }
  if (reduceMeasureState(p1, { type: "finish" }) !== p1) {
    fail("finish with fewer than two vertices must be a no-op");
  }
  if (reduceMeasureState(polyDone, { type: "finish" }) !== polyDone) {
    fail("finish while armed must be a no-op");
  }
  if (reduceMeasureState(rbPreview, { type: "finish" }) !== rbPreview) {
    fail("finish is a polyline action — an R&B draft stays a draft");
  }

  const cancelledDraft = reduceMeasureState(p3, { type: "cancel" });
  if (cancelledDraft.phase !== "armed" || cancelledDraft.vertices.length !== 0) {
    fail("Escape must discard the draft first and stay armed");
  }
  const cancelArmed = reduceMeasureState(cancelledDraft, { type: "cancel" });
  if (cancelArmed.phase !== "idle" || cancelArmed.tool !== null) {
    fail("a second Escape must exit to idle");
  }
  const keptCompleted = reduceMeasureState(
    { ...armedPoly, completed: polyDone.completed },
    { type: "cancel" },
  );
  if (keptCompleted.completed.length !== 1) fail("cancel must keep completed measurements");
  const cleared = reduceMeasureState({ ...p3, completed: polyDone.completed }, { type: "clear" });
  if (cleared.phase !== "idle" || cleared.completed.length !== 0 || cleared.vertices.length !== 0) {
    fail("clear must empty the draft and every completed measurement and exit to idle");
  }

  const pointerMoved = reduceMeasureState(p2, {
    type: "pointer",
    point: { longitude: -118.25, latitude: 33.725 },
  });
  if (pointerMoved.preview === null) fail("a pointer action must store the cursor position");
  if (reduceMeasureState(p2, { type: "pointer", point: p2.preview }) !== p2) {
    fail("an unchanged pointer position must not create a new state");
  }
  if (reduceMeasureState(EMPTY_MEASURE_STATE, { type: "pointer", point: a }) !== EMPTY_MEASURE_STATE) {
    fail("a pointer action while idle must be ignored");
  }
  if (EMPTY_MEASURE_SUMMARY.active || EMPTY_MEASURE_SUMMARY.hasDraft) {
    fail("EMPTY_MEASURE_SUMMARY must be idle with no draft");
  }
  if (EMPTY_MEASURE_SUMMARY.canFinish || EMPTY_MEASURE_SUMMARY.draft !== null) {
    fail("EMPTY_MEASURE_SUMMARY must report no finishable draft");
  }
  const summary = measureSummary(p3);
  if (!summary.active || !summary.hasDraft || summary.tool !== "polyline") {
    fail("measureSummary must reflect the active tool and draft");
  }
  if (
    summary.canFinish !== true ||
    summary.draft === null ||
    summary.draft.legs.length !== 2 ||
    summary.draft.vertexCount !== 3
  ) {
    fail("measureSummary must expose the polyline draft legs and canFinish");
  }
  if (measureSummary(p2).canFinish !== true || measureSummary(p2).draft?.legs.length !== 1) {
    fail("a polyline draft with one leg (two vertices) can finish");
  }
  if (measureSummary(p1).canFinish !== false || measureSummary(p1).draft?.legs.length !== 0) {
    fail("a one-vertex polyline draft has no leg to finish");
  }
  if (measureSummary(armedPoly).draft !== null || measureSummary(armedPoly).canFinish !== false) {
    fail("an armed tool has no draft summary");
  }
  if (measureSummary(rbPreview).canFinish !== false) {
    fail("a range & bearing draft is never finishable");
  }

  // Completed-tag dismiss: removes exactly one completed measurement and keeps everything else.
  const removedMeasurement = reduceMeasureState(secondRbDone, { type: "remove", id: "m-1" });
  if (
    removedMeasurement.completed.length !== 1 ||
    removedMeasurement.completed[0].id !== "m-2"
  ) {
    fail("remove must drop only the named completed measurement");
  }
  if (reduceMeasureState(secondRbDone, { type: "remove", id: "missing" }) !== secondRbDone) {
    fail("removing an unknown measurement must be a no-op");
  }
  const removedKeepsDraft = reduceMeasureState(
    { ...p3, completed: polyDone.completed },
    { type: "remove", id: "m-1" },
  );
  if (
    removedKeepsDraft.phase !== p3.phase ||
    removedKeepsDraft.vertices.length !== p3.vertices.length ||
    removedKeepsDraft.completed.length !== 0
  ) {
    fail("remove must keep the active draft and exit with the named row gone");
  }
  // The scratchpad's `×` uses the same remove action with `null` to drop the active draft.
  const draftRemoved = reduceMeasureState(p3, { type: "remove", id: null });
  if (
    draftRemoved.phase !== "armed" ||
    draftRemoved.vertices.length !== 0 ||
    draftRemoved.preview !== null ||
    draftRemoved.tool !== "polyline"
  ) {
    fail("remove(null) must clear the active draft and stay armed");
  }
  const draftRemovedKeepsCompleted = reduceMeasureState(
    { ...p3, completed: polyDone.completed },
    { type: "remove", id: null },
  );
  if (
    draftRemovedKeepsCompleted.vertices.length !== 0 ||
    draftRemovedKeepsCompleted.completed.length !== 1
  ) {
    fail("remove(null) must clear the draft while keeping completed measurements");
  }
  if (reduceMeasureState(armedPoly, { type: "remove", id: null }) !== armedPoly) {
    fail("remove(null) without an active draft must be a no-op");
  }
  if (
    reduceMeasureState(EMPTY_MEASURE_STATE, { type: "remove", id: null }) !== EMPTY_MEASURE_STATE
  ) {
    fail("remove(null) while idle must be a no-op");
  }

  const rbDraftReadout = draftReadout(rbPreview, "nm");
  if (!rbDraftReadout.visible || !rbDraftReadout.rangeText.endsWith(" nm")) {
    fail("an R&B draft must show a visible range readout in the chosen unit");
  }
  if (draftReadout(armedRb, "nm").visible) fail("an armed tool with no anchor must show no readout");
  const polyReadout = draftReadout(p2, "nm");
  if (!polyReadout.totalText.startsWith("Total ") || !polyReadout.combined.includes("Total")) {
    fail("a polyline draft with ≥ 2 vertices must show the running total");
  }
  if (draftReadout(p1, "nm").totalText !== "") {
    fail("a polyline draft with one vertex must not print a total");
  }
  const rbText = measurementTagText(rbDone.completed[0], "nm");
  if (!rbText.startsWith("R ") || !rbText.includes(" · B ")) {
    fail(`an R&B completed tag must read R … · B … (got ${rbText})`);
  }
  const polyText = measurementTagText(polyDone.completed[0], "km");
  if (!polyText.startsWith("Total ") || !polyText.includes("2 legs")) {
    fail(`a polyline completed tag must print the total and leg count (got ${polyText})`);
  }
  if (formatRangeBearing(measureLeg(a, b), "nm") !== rbText) {
    fail("formatRangeBearing must match the R&B completed tag text");
  }

  // Polyline scratchpad rows + Excel/TSV export.
  if (polylineLegLabel(0) !== "S1" || polylineLegLabel(9) !== "S10") {
    fail("polylineLegLabel must be 1-based S1, S2, …");
  }
  const scratchRows = polylineScratchpadRows(polyDone.completed[0].legs, "nm");
  if (
    scratchRows.length !== 2 ||
    scratchRows[0].label !== "S1" ||
    scratchRows[1].label !== "S2"
  ) {
    fail("the polyline scratchpad must label its legs S1, S2, …");
  }
  if (
    !scratchRows[0].bearingText.endsWith("°T") ||
    !scratchRows[0].rangeText.endsWith(" nm")
  ) {
    fail("a scratchpad row must carry the bearing and range readouts");
  }
  const scratchTsv = polylineScratchpadTsv(
    polyDone.completed[0].legs,
    polyDone.completed[0].totalMetres,
    "km",
  );
  const tsvLines = scratchTsv.split("\n");
  if (tsvLines.length !== 4 || tsvLines[0] !== "Leg\tBearing\tRange") {
    fail("Copy for Excel must emit a header row, one row per leg and a Total row");
  }
  if (tsvLines[1].split("\t").length !== 3 || !tsvLines[1].startsWith("S1\t")) {
    fail("a TSV leg row must be <S label>, <bearing>, <range>");
  }
  if (!tsvLines[3].startsWith("Total\t\t") || !tsvLines[3].endsWith(" km")) {
    fail("the TSV Total row must carry the total in the operator's unit");
  }
  if (polylineScratchpadTsv([], 0, "nm").split("\n").length !== 2) {
    fail("an empty scratchpad still exports its header and a zero Total row");
  }
  const anchor = labelAnchor(polyDone.completed[0]);
  if (!(Math.abs(anchor.longitude - (b.longitude + c.longitude) / 2) < 1e-12)) {
    fail("labelAnchor must sit on the midpoint of the last leg");
  }

  const emptyCollection = measureFeatureCollection(EMPTY_MEASURE_STATE);
  if (emptyCollection.features.length !== 0) fail("the idle state must build an empty FeatureCollection");
  const draftCollection = measureFeatureCollection(p2);
  const draftKinds = draftCollection.features.map((feature) => feature.properties.kind);
  if (!draftKinds.includes("draft") || !draftKinds.includes("preview") || !draftKinds.includes("vertex")) {
    fail("a polyline draft must build draft, preview and vertex features");
  }
  if (draftKinds.filter((kind) => kind === "vertex").length !== 2) {
    fail("a two-vertex draft must carry two vertex features");
  }
  const completedCollection = measureFeatureCollection(polyDone);
  const completedKinds = completedCollection.features.map((feature) => feature.properties.kind);
  if (!completedKinds.includes("completed") || completedKinds.includes("preview")) {
    fail("a completed measurement must build completed lines/vertices and no preview");
  }

  const measureSource = stripComments(read(path.join(REPO_ROOT, "src", "chartMeasure.ts")));
  for (const forbidden of [
    /from "maplibre-gl"/,
    /\bdocument\./,
    /\bwindow\./,
    /Date\.now/,
    /Math\.random/,
    /localeCompare/,
    /\bconsole\./,
    /setTimeout/,
    /setInterval/,
    /requestAnimationFrame/,
    /from "\.\/logging"/,
  ]) {
    if (forbidden.test(measureSource)) fail(`src/chartMeasure.ts must stay pure — matched ${forbidden}`);
  }
  const overlaySource = stripComments(read(path.join(REPO_ROOT, "src", "chartMeasureOverlay.ts")));
  for (const needle of [
    "measure-line-casing",
    "measure-line-preview",
    "measure-vertex",
    "measure-cursor",
    "haloFor(palette)",
    "palette.text",
    "palette.hudSurface",
    "MEASUREMENT_SOURCE_ID",
    'map.on("style.load"',
    'map.on("click"',
    'map.on("dblclick"',
    "event.originalEvent.detail > 1",
    "MEASURE_CLICK_DUPLICATE_TOLERANCE_PX",
    ".chart-inspect",
    "acquireMapChrome",
    "releaseMapChrome",
    "ESCAPE_CLAIMING_SELECTOR",
    "MEASURE_FINISH_CLICK_GUARD_MS",
    ".setData(",
    "completePolyline",
    'reduceMeasureState(state, { type: "remove", id })',
    "remove(id: string | null): void",
    "[measure] removed active draft",
    "event.key !== \"Enter\"",
    "./domTargets",
  ]) {
    if (!overlaySource.includes(needle)) fail(`chartMeasureOverlay.ts must provide ${needle}`);
  }
  if (overlaySource.includes("queryRenderedFeatures")) {
    fail("chartMeasureOverlay.ts must not query features — ChartView keeps the single query");
  }
  if (overlaySource.includes("map.setStyle(") || overlaySource.includes("setPaintProperty(")) {
    fail("chartMeasureOverlay.ts must not rebuild or repaint the chart style (chrome overlay only)");
  }
  const applySource = read(path.join(REPO_ROOT, "src", "chartDisplayApply.ts"));
  for (const needle of ["isToolOverlaySourceId", ".filter((id) => !isToolOverlaySourceId(id))"]) {
    if (!applySource.includes(needle)) {
      fail(`chartDisplayApply.ts must ignore tool-overlay sources when measuring the style (${needle})`);
    }
  }
  if (MEASUREMENT_SOURCE_ID !== "routepro-measure") {
    fail("MEASUREMENT_SOURCE_ID must stay routepro-measure (the gate and readAppliedDisplay agree)");
  }

  expectDecl(".chart-measure", "pointer-events: none;");
  expectDecl(".chart-measure", "position: absolute;");
  expectDecl(".chart-measure__tag", "background: var(--chart-hud-surface);");
  expectDecl(".chart-measure__tag", "color: var(--chart-text);");
  expectDecl(".chart-measure__tag", "border: 1px solid var(--chart-rim);");
  expectDecl(".chart-measure__tag", "font-variant-numeric: tabular-nums;");
  expectDecl(".chart-measure__tag", "pointer-events: none;");
  expectDecl(".chart-measure__value", "font-variant-numeric: tabular-nums;");
  for (const slot of ["range", "bearing"]) {
    const body = expectRule(`.chart-measure__value--${slot}`);
    if (body !== null && !/inline-size:\s*\d+ch;/.test(body)) {
      fail(`.chart-measure__value--${slot} must reserve a fixed ch slot`);
    }
  }
  // Completed-tag `×`: the tag stays click-through and only the dismiss Button opts back in.
  expectDecl(".chart-measure__close.ui-btn--icon", "pointer-events: auto;");
  expectDecl(".chart-measure__close.ui-btn--icon", "border-color: var(--chart-rim);");
  expectDecl(".chart-measure__close.ui-btn--icon", "color: var(--chart-text);");
  // Polyline scratchpad modal: floating, draggable, clamped, token-only, tabular numbers.
  expectDecl(".measure-scratchpad", "position: absolute;");
  expectDecl(".measure-scratchpad", "pointer-events: auto;");
  expectDecl(".measure-scratchpad .measure-scratchpad__card", "background: var(--chart-hud-surface);");
  expectDecl(".measure-scratchpad .measure-scratchpad__card", "border: 1px solid var(--chart-rim);");
  expectDecl(".measure-scratchpad__head", "cursor: grab;");
  expectDecl(".measure-scratchpad__head", "touch-action: none;");
  expectDecl(".measure-scratchpad__row", "font-variant-numeric: tabular-nums;");
  expectDecl(".measure-scratchpad__total-value", "font-variant-numeric: tabular-nums;");
  for (const selector of [
    ".chart-measure",
    ".chart-measure__tag",
    ".chart-measure__close.ui-btn--icon",
    ".measure-scratchpad",
    ".measure-scratchpad .measure-scratchpad__card",
    ".measure-scratchpad__head",
    ".measure-scratchpad__title",
    ".measure-scratchpad__row",
    ".measure-scratchpad__row--head",
    ".measure-scratchpad__total",
    ".measure-scratchpad__total-value",
  ]) {
    const body = ruleBody(selector);
    if (body !== null && /(#[0-9a-f]{3,8}\b|rgba?\()/i.test(body)) {
      fail(`${selector} must read tokens only — no raw colour literal (Rule 7)`);
    }
  }
  const scratchpadSource = read(
    path.join(REPO_ROOT, "src", "components", "MeasureScratchpad.tsx"),
  );
  for (const needle of [
    'role="dialog"',
    'aria-label="Polyline scratchpad"',
    'aria-label="Close polyline scratchpad and remove polyline"',
    'title="Close and remove polyline"',
    "polylineScratchpadRows(",
    "polylineScratchpadTsv(",
    "navigator.clipboard.writeText(tsv)",
    '"Copy for Excel"',
    "Finish",
    "setPointerCapture",
    "hasPointerCapture",
    "onLostPointerCapture",
    'onPointerDown={(event) => event.stopPropagation()}',
    "ResizeObserver",
    "--measure-scratchpad-x",
    "TELEMETRY_PLACEHOLDER",
    "../domTargets",
  ]) {
    if (!scratchpadSource.includes(needle)) {
      fail(`MeasureScratchpad.tsx must provide ${needle}`);
    }
  }
  if (/style=\{\{/.test(scratchpadSource)) {
    fail("MeasureScratchpad.tsx must not use inline style props");
  }
  const measureHiddenRule = ruleBodyContaining('.chart-measure__tag[data-visible="false"]');
  if (measureHiddenRule === null || !measureHiddenRule.includes("visibility: hidden;")) {
    fail('.chart-measure__tag[data-visible="false"] must hide the tag');
  }
  for (const selector of [
    ".chart-measure",
    ".chart-measure__tag",
    ".chart-measure__field",
    ".chart-measure__divider",
    ".chart-measure__value",
  ]) {
    const body = ruleBody(selector);
    if (body !== null && /(#[0-9a-f]{3,8}\b|rgba?\()/i.test(body)) {
      fail(`${selector} must read --chart-* tokens only — no raw colour literal (Rule 7)`);
    }
  }
  const chartViewSource = read(CHART_VIEW);
  for (const needle of [
    "createMeasureOverlay(",
    "chart-measure",
    "startMeasure: (tool)",
    "finishMeasure: () =>",
    "clearMeasurements: () =>",
    "isConsumingClicks()",
    "measurementTagText(",
    "measure: measureOverlayRef.current?.getSummary() ?? EMPTY_MEASURE_SUMMARY",
    "measureOverlayRef.current?.refresh();",
    "data-context-menu-owner",
    "(feature) => !isToolOverlaySourceId(feature.source)",
    "<MeasureScratchpad",
    "chart-measure__close",
    "measureOverlayRef.current?.remove(measurement.id)",
    "measureOverlayRef.current?.remove(null)",
    "measureOverlayRef.current?.remove(scratchpadPolylineId)",
    "onClose={closeScratchpad}",
    "closeScratchpad",
    "setScratchpadPolylineId(null)",
    "setScratchpadOpen(tool === \"polyline\")",
    "closeVrmEbl: (id) =>",
  ]) {
    if (!chartViewSource.includes(needle)) {
      fail(`ChartView.tsx must wire the measurement tools (${needle})`);
    }
  }
  if (chartViewSource.split("queryRenderedFeatures").length - 1 !== 1) {
    fail("ChartView.tsx must keep exactly one queryRenderedFeatures call after the measurement wiring");
  }
  // Slice 1 review fixes (cd308e6): antimeridian-safe label anchor + copy return, a guard covering
  // the platform double-click window, the inspector in the Escape stop-list and the inspect filter.
  const antimeridianLabel = labelAnchor(
    buildMeasurement("m-x", "range_bearing", [
      { longitude: 179.9, latitude: 10 },
      { longitude: -179.9, latitude: 10 },
    ]),
  );
  if (Math.abs(Math.abs(antimeridianLabel.longitude) - 180) > 1e-9) {
    fail(
      `labelAnchor across the antimeridian → ${antimeridianLabel.longitude} must sit on ±180`,
    );
  }
  if (midpointLngLat({ longitude: 170, latitude: 0 }, { longitude: -170, latitude: 0 }).longitude !== 180) {
    fail("midpointLngLat must take the shortest arc across the antimeridian");
  }
  const vertexCopy = { longitude: 12.5, latitude: 45.5 };
  const noLegAnchor = labelAnchor({
    id: "m-copy",
    tool: "polyline",
    vertices: [vertexCopy],
    legs: [],
    totalMetres: 0,
  });
  if (noLegAnchor === vertexCopy) {
    fail("labelAnchor must return a fresh coordinate, never a state vertex reference");
  }
  if (MEASURE_FINISH_CLICK_GUARD_MS < 500) {
    fail("MEASURE_FINISH_CLICK_GUARD_MS must cover the platform double-click window (≥ 500 ms)");
  }
  if (MEASURE_CLICK_DUPLICATE_TOLERANCE_PX <= 0 || MIN_MEASURE_LEG_METRES > 0.1) {
    fail("duplicate-click handling must be pointer-scale (small pure epsilon + pixel tolerance)");
  }
  if (!overlaySource.includes(".chart-inspect") || !overlaySource.includes("event.originalEvent.detail > 1")) {
    fail("the measurement overlay must include the inspector in Escape precedence and ignore detail>1");
  }
  if (!overlaySource.includes("disarm(): void")) {
    fail("chartMeasureOverlay must expose disarm() for placement-mode mutual exclusion");
  }
  const antimeridianDistance = haversineMetres(
    { longitude: 179.9, latitude: 0 },
    { longitude: -179.9, latitude: 0 },
  );
  if (!(antimeridianDistance < 30000)) {
    fail(`haversineMetres across the antimeridian → ${antimeridianDistance} m must take the short arc`);
  }
  const antimeridianBearing = initialTrueBearingDeg(
    { longitude: 179.9, latitude: 0 },
    { longitude: -179.9, latitude: 0 },
  );
  if (!(antimeridianBearing > 80 && antimeridianBearing < 100)) {
    fail(`initialTrueBearingDeg eastbound across the antimeridian → ${antimeridianBearing} must be ≈ 90°T`);
  }
}

/* Combined VRM/EBL (Slice 2): pure geometry/state/readouts + CSS + wiring ------------------------ */

{
  const anchor = { longitude: -118.27, latitude: 33.72 };
  const end = destinationPoint(anchor, 45, 1852);
  const roundTripDistance = haversineMetres(anchor, end);
  const roundTripBearing = initialTrueBearingDeg(anchor, end);
  if (!(Math.abs(roundTripDistance - 1852) < 1)) {
    fail(`destinationPoint round-trip distance → ${roundTripDistance} m must be ≈ 1852 m`);
  }
  if (!(Math.abs(roundTripBearing - 45) < 0.05)) {
    fail(`destinationPoint round-trip bearing → ${roundTripBearing}° must be ≈ 45°T`);
  }
  if (!Number.isNaN(destinationPoint(anchor, Number.NaN, 100).longitude)) {
    fail("destinationPoint must answer NaN coordinates for an invalid bearing");
  }
  if (clampRangeMetres(-5) !== MIN_VRM_EBL_RANGE_M) fail("clampRangeMetres must apply the floor");
  if (clampRangeMetres(Number.POSITIVE_INFINITY) !== MIN_VRM_EBL_RANGE_M) {
    fail("clampRangeMetres must default a non-finite range to the floor");
  }
  if (clampRangeMetres(1e12) !== MAX_VRM_EBL_RANGE_M) fail("clampRangeMetres must apply the ceiling");
  if (clampVrmEblMaxCount(0) !== VRM_EBL_MAX_COUNT_MIN) fail("clampVrmEblMaxCount floor");
  if (clampVrmEblMaxCount(99) !== VRM_EBL_MAX_COUNT_MAX) fail("clampVrmEblMaxCount ceiling");
  if (clampVrmEblMaxCount(Number.NaN) !== VRM_EBL_MAX_COUNT_DEFAULT) {
    fail("clampVrmEblMaxCount non-finite default");
  }

  const ring = ringVertices(anchor, 1852);
  if (ring.length !== VRM_EBL_RING_SEGMENTS + 1) {
    fail(`ringVertices must emit ${VRM_EBL_RING_SEGMENTS} segments plus the closing point`);
  }
  if (!(haversineMetres(ring[0], ring[ring.length - 1]) < 1e-6)) {
    fail("ringVertices must close back onto the first point");
  }
  if (!(Math.abs(haversineMetres(anchor, ring[0]) - 1852) < 1)) {
    fail("every ring vertex must sit at the requested range from the anchor");
  }

  const ringTestInstance = { id: "v-t", ordinal: 1, anchor, rangeMetres: 1852, bearingDeg: 120 };
  const rangeHandle = rangeHandlePoint(ringTestInstance);
  if (!(Math.abs(haversineMetres(anchor, rangeHandle) - 1852) < 1)) {
    fail("rangeHandlePoint must sit on the ring at the instance range");
  }
  if (!(Math.abs(initialTrueBearingDeg(anchor, rangeHandle) - 210) < 0.05)) {
    fail("rangeHandlePoint must sit at bearing + 90°");
  }
  const bearingTip = bearingEndpoint(ringTestInstance);
  if (!(Math.abs(initialTrueBearingDeg(anchor, bearingTip) - 120) < 0.05)) {
    fail("bearingEndpoint must sit on the instance bearing line");
  }
  if (handlePoint(ringTestInstance, "anchor") !== ringTestInstance.anchor) {
    fail("the anchor handle is the instance anchor");
  }

  const empty = createVrmEblState(2);
  if (empty.instances.length !== 0 || empty.activeId !== null || empty.maxCount !== 2) {
    fail("createVrmEblState must start empty with the clamped cap");
  }
  const armed = armVrmEblPlacement(empty);
  if (!armed.placementArmed) fail("armVrmEblPlacement must arm placement");
  if (!vrmEblMenuState(armed).armed) fail("vrmEblMenuState must report armed");
  const mutableAnchor = { longitude: anchor.longitude, latitude: anchor.latitude };
  const withOne = createVrmEblInstance(armed, mutableAnchor);
  if (withOne.instances.length !== 1 || withOne.placementArmed) {
    fail("createVrmEblInstance must add one instance and disarm placement");
  }
  const first = withOne.instances[0];
  if (
    first.id !== "v1" ||
    first.ordinal !== 1 ||
    first.rangeMetres !== DEFAULT_VRM_EBL_RANGE_M ||
    first.bearingDeg !== DEFAULT_VRM_EBL_BEARING_DEG
  ) {
    fail("a new VRM/EBL instance defaults to 1.000 nm / 000.0°T with ordinal 1");
  }
  if (vrmEblLabel(first) !== "VRM/EBL 1") fail("vrmEblLabel must be VRM/EBL <ordinal>");
  mutableAnchor.longitude = 0;
  if (first.anchor.longitude === 0) {
    fail("createVrmEblInstance must copy the anchor, not alias the caller's object");
  }
  if (withOne.activeId !== "v1") fail("a new instance becomes the active one");
  const withTwo = createVrmEblInstance(
    disarmVrmEblPlacement({ ...withOne, placementArmed: true }),
    anchor,
  );
  if (withTwo.instances.length !== 2 || withTwo.instances[1].ordinal !== 2) {
    fail("instances accumulate with stable ordinals");
  }
  if (vrmEblMenuState(withTwo).atCap !== true) fail("two of two instances must report atCap");
  const menuInstances = vrmEblMenuState(withTwo).instances;
  if (
    menuInstances.length !== 2 ||
    menuInstances[0].id !== "v1" ||
    menuInstances[1].ordinal !== 2
  ) {
    fail("vrmEblMenuState must list the live instances for the per-instance Close rows");
  }
  if (armVrmEblPlacement(withTwo) !== withTwo) fail("arm at the cap must be refused");
  if (createVrmEblInstance(withTwo, anchor) !== withTwo) {
    fail("create at the cap must be refused");
  }
  if (disarmVrmEblPlacement({ ...withOne, placementArmed: true }).placementArmed) {
    fail("disarmVrmEblPlacement must clear the armed flag");
  }

  const focused = setActiveVrmEbl(withTwo, "v1");
  if (focused.activeId !== "v1") fail("setActiveVrmEbl must focus an existing instance");
  if (setActiveVrmEbl(focused, "nope") !== focused) {
    fail("setActiveVrmEbl must ignore an unknown id");
  }
  const closedActive = closeVrmEblInstance(withTwo, "v2");
  if (closedActive.instances.length !== 1 || closedActive.activeId !== "v1") {
    fail("closing the active instance must promote the most recent survivor");
  }
  if (closeVrmEblInstance(withTwo, "missing") !== withTwo) {
    fail("closing an unknown instance must be a no-op");
  }
  const cleared = clearVrmEblInstances({ ...withTwo, placementArmed: true });
  if (cleared.instances.length !== 0 || cleared.activeId !== null || cleared.placementArmed) {
    fail("clear must empty instances, focus and placement");
  }
  const afterClear = createVrmEblInstance(armVrmEblPlacement(cleared), anchor);
  if (afterClear.instances[0].ordinal !== 3 || afterClear.instances[0].id !== "v3") {
    fail("ordinals and ids are stable and non-reused after clear");
  }

  const patched = updateVrmEblInstance(focused, "v1", {
    rangeMetres: 3704,
    bearingDeg: 450,
    anchor: { longitude: 10, latitude: 20 },
  });
  const patchedFirst = patched.instances.find((instance) => instance.id === "v1");
  if (
    patchedFirst.rangeMetres !== 3704 ||
    patchedFirst.bearingDeg !== 90 ||
    patchedFirst.anchor.longitude !== 10
  ) {
    fail("updateVrmEblInstance must clamp/wrap and copy the patched fields");
  }
  if (updateVrmEblInstance(focused, "missing", { rangeMetres: 1 }) !== focused) {
    fail("updating an unknown instance must be a no-op");
  }
  const live = withVrmEblPatch(focused, "v1", { bearingDeg: 270 });
  if (live.instances.find((instance) => instance.id === "v1").bearingDeg !== 270) {
    fail("withVrmEblPatch must apply a live override without mutating the state");
  }
  if (focused.instances.find((instance) => instance.id === "v1").bearingDeg !== 0) {
    fail("withVrmEblPatch must not mutate its input");
  }
  const readout = vrmEblReadout(first, "nm");
  if (readout.rangeText !== "1.000 nm" || readout.bearingText !== "000.0°T") {
    fail(`vrmEblReadout defaults → ${readout.rangeText} / ${readout.bearingText}`);
  }
  if (vrmEblReadout(first, "km").rangeText !== "1.852 km") {
    fail("vrmEblReadout must follow units_distance (km)");
  }

  // Newest-first eviction when the cap is lowered.
  const three = createVrmEblInstance(
    createVrmEblInstance(
      createVrmEblInstance(createVrmEblState(8), anchor),
      anchor,
    ),
    anchor,
  );
  if (three.instances.length !== 3 || three.activeId !== "v3") {
    fail("three instances created under cap 8, newest active");
  }
  const evicted = enforceVrmEblMaxCount(three, 1);
  if (
    evicted.instances.length !== 1 ||
    evicted.instances[0].id !== "v1" ||
    evicted.maxCount !== 1 ||
    evicted.activeId !== "v1"
  ) {
    fail("lowering the cap must evict newest-first and refocus the survivor");
  }
  if (enforceVrmEblMaxCount(evicted, 1) !== evicted) {
    fail("enforceVrmEblMaxCount must return the same state when nothing changes");
  }
  const clampCap = enforceVrmEblMaxCount(three, 99);
  if (clampCap.maxCount !== VRM_EBL_MAX_COUNT_MAX || clampCap.instances.length !== 3) {
    fail("a cap above the ceiling clamps to 8 and evicts nothing");
  }

  const collection = vrmEblFeatureCollection(focused);
  if (collection.features.length !== 6) {
    fail("two instances must emit ring + bearing + anchor features each");
  }
  const ringFeature = collection.features.find(
    (feature) => feature.properties.kind === "ring" && feature.properties.instanceId === "v1",
  );
  if (!ringFeature || ringFeature.geometry.coordinates.length !== VRM_EBL_RING_SEGMENTS + 1) {
    fail("each instance's ring feature must carry the closed 72-segment ring");
  }
  if (ringFeature.properties.active !== true) {
    fail("the focused instance's features carry active: true");
  }
  const inactiveFeature = collection.features.find(
    (feature) => feature.properties.instanceId === "v2",
  );
  if (inactiveFeature.properties.active !== false) {
    fail("an unfocused instance's features carry active: false");
  }
  if (vrmEblFeatureCollection(empty).features.length !== 0) {
    fail("an empty VRM/EBL state builds no features");
  }
  if (VRM_EBL_LAYER_IDS.join(",") !== "vrm-ebl-line-casing,vrm-ebl-ring,vrm-ebl-bearing,vrm-ebl-anchor") {
    fail("VRM_EBL_LAYER_IDS must pin the four layer ids in paint order");
  }
  if (VRM_EBL_SOURCE_ID !== "routepro-vrm-ebl") fail("VRM_EBL_SOURCE_ID must stay routepro-vrm-ebl");
  if (!isToolOverlaySourceId("routepro-measure") || !isToolOverlaySourceId(VRM_EBL_SOURCE_ID)) {
    fail("isToolOverlaySourceId must cover both task-chrome sources");
  }
  if (!isToolOverlaySourceId(VOYAGE_SOURCE_ID)) {
    fail("isToolOverlaySourceId must cover the voyage overlay source (routepro-voyage)");
  }
  if (VOYAGE_SOURCE_ID !== "routepro-voyage") fail("VOYAGE_SOURCE_ID must stay routepro-voyage");
  if (isToolOverlaySourceId("chart") || isToolOverlaySourceId("chart-coverage")) {
    fail("isToolOverlaySourceId must leave chart sources alone");
  }

  // Focus flip regression: changing activeId (or clearing it) must never remove or move the
  // ring/bearing/anchor features; only the `active` flag flips.
  const beforeFlip = vrmEblFeatureCollection(focused);
  const afterFlip = vrmEblFeatureCollection(setActiveVrmEbl(focused, "v2"));
  const noFocus = vrmEblFeatureCollection(setActiveVrmEbl(focused, null));
  const summarize = (collection) =>
    collection.features.map(
      (feature) =>
        `${feature.properties.kind}:${feature.properties.instanceId}:${JSON.stringify(feature.geometry.coordinates)}`,
    );
  if (
    beforeFlip.features.length !== 6 ||
    afterFlip.features.length !== beforeFlip.features.length ||
    noFocus.features.length !== beforeFlip.features.length
  ) {
    fail("a focus flip or cleared focus must keep every ring/bearing/anchor feature");
  }
  if (JSON.stringify(summarize(afterFlip)) !== JSON.stringify(summarize(beforeFlip))) {
    fail("a focus flip must not alter any VRM/EBL feature geometry or kind");
  }
  if (JSON.stringify(summarize(noFocus)) !== JSON.stringify(summarize(beforeFlip))) {
    fail("clearing activeId must not alter VRM/EBL geometry");
  }
  const flippedRing = afterFlip.features.find(
    (feature) => feature.properties.kind === "ring" && feature.properties.instanceId === "v1",
  );
  if (flippedRing.properties.active !== false) {
    fail("the previously focused instance flips to active: false after a focus change");
  }
  const flippedRingBearing = afterFlip.features.find(
    (feature) => feature.properties.kind === "bearing" && feature.properties.instanceId === "v2",
  );
  if (flippedRingBearing.properties.active !== true) {
    fail("the newly focused instance flips to active: true");
  }
  for (const feature of noFocus.features) {
    if (feature.properties.active !== false) {
      fail("every feature is inactive when activeId is null");
    }
  }
}

{
  const vrmEblSource = stripComments(read(path.join(REPO_ROOT, "src", "vrmEbl.ts")));
  for (const forbidden of [
    /from "maplibre-gl"/,
    /\bdocument\./,
    /\bwindow\./,
    /Date\.now/,
    /Math\.random/,
    /localeCompare/,
    /\bconsole\./,
    /setTimeout/,
    /setInterval/,
    /requestAnimationFrame/,
    /from "\.\/logging"/,
  ]) {
    if (forbidden.test(vrmEblSource)) fail(`src/vrmEbl.ts must stay pure — matched ${forbidden}`);
  }
  const vrmOverlaySource = stripComments(
    read(path.join(REPO_ROOT, "src", "vrmEblOverlay.ts")),
  );
  for (const needle of [
    "vrm-ebl-line-casing",
    "vrm-ebl-ring",
    "vrm-ebl-bearing",
    "vrm-ebl-anchor",
    "haloFor(palette)",
    "palette.text",
    "palette.hudSurface",
    "VRM_EBL_SOURCE_ID",
    'map.on("style.load"',
    'map.on("click"',
    "VRM_EBL_LAYER_IDS",
    "acquireMapChrome",
    "releaseMapChrome",
    "OTHER_OVERLAY_ESCAPE_SELECTOR",
    ".vrm-ebl__panel",
    "setPointerCapture",
    "map.unproject(",
    "beginHandleDrag",
    "beginPanelDrag",
    "withVrmEblPatch",
    ".setData(",
    '["boolean", ["get", "active"], false]',
    '"case", activeFlag, 0.95, 0.55',
    '"case", activeFlag, 1, 0.7',
    "line-dasharray",
    "styleReady",
    "map.getStyle()",
    "layersReady()",
    "dataPending",
    "refused an empty feature collection while instances exist",
    "[...VRM_EBL_LAYER_IDS].reverse()",
    'map.on("idle", onIdle)',
    'window.addEventListener("focus", onWindowFocus)',
    'window.addEventListener("blur", onWindowBlur)',
    "isActivatableTarget(event.target)",
    "./domTargets",
  ]) {
    if (!vrmOverlaySource.includes(needle)) {
      fail(`vrmEblOverlay.ts must provide ${needle}`);
    }
  }
  if (vrmOverlaySource.includes("map.isStyleLoaded()")) {
    fail(
      "vrmEblOverlay.ts must not gate layer installs on map.isStyleLoaded() — MapLibre reports it false while tiles load, which skipped style.load re-install",
    );
  }
  // The same lesson for the chart's own style/paint deferrals: `map.isStyleLoaded()` is false
  // while any source or tile loads — INCLUDING after `style.load` already fired for that style —
  // so a rebuild or paint deferred on it can register a `style.load` listener that never fires
  // (the startup blank-chart bug).  The style effect, the paint effect and `chartSymbols.waitForStyle`
  // probe `map.getStyle()` (serialisable == the style has landed), and the identifier
  // `isStyleLoaded` must not come back into either file.  `stripComments` is CSS-only, so the
  // `//` line comments are removed here too and CRLF is normalised to LF for the multi-line needle.
  const withoutLineComments = (text) =>
    text
      .split(/\r?\n/)
      .map((line) => line.replace(/\/\/.*$/, ""))
      .join("\n");
  const chartStyleDeferral = withoutLineComments(stripComments(read(CHART_VIEW)));
  if (chartStyleDeferral.includes("isStyleLoaded")) {
    fail(
      "ChartView.tsx must not defer style/paint work on map.isStyleLoaded() — probe map.getStyle() instead (isStyleLoaded is false while tiles load, even after style.load)",
    );
  }
  if (!chartStyleDeferral.includes("if (map.getStyle()) apply();")) {
    fail(
      'ChartView.tsx style effect must gate its rebuild with `if (map.getStyle()) apply(); else map.once("style.load", apply);`',
    );
  }
  if (!chartStyleDeferral.includes("if (map.getStyle()) {\n        paintRef.current();")) {
    fail("ChartView.tsx paint effect must probe map.getStyle() instead of isStyleLoaded()");
  }
  const symbolDeferral = withoutLineComments(
    stripComments(read(path.join(REPO_ROOT, "src", "chartSymbols.ts"))),
  );
  if (symbolDeferral.includes("isStyleLoaded")) {
    fail(
      "chartSymbols.ts waitForStyle must not probe map.isStyleLoaded() — it is false while tiles load (after style.load), so the sprite pack could wait forever",
    );
  }
  if (!symbolDeferral.includes("if (map.getStyle()) return Promise.resolve(true);")) {
    fail("chartSymbols.ts waitForStyle must probe map.getStyle() before waiting for style.load");
  }
  if (vrmOverlaySource.includes("queryRenderedFeatures")) {
    fail("vrmEblOverlay.ts must not query features — ChartView keeps the single query");
  }
  if (vrmOverlaySource.includes("map.setStyle(") || vrmOverlaySource.includes("setPaintProperty(")) {
    fail("vrmEblOverlay.ts must not rebuild or repaint the chart style");
  }
  const chromeSource = read(path.join(REPO_ROOT, "src", "chartPointerChrome.ts"));
  for (const needle of [
    "owners",
    "maplibregl-crosshair",
    "map.doubleClickZoom.isEnabled()",
    "map.doubleClickZoom.disable()",
    "map.doubleClickZoom.enable()",
    "acquireMapChrome",
    "releaseMapChrome",
  ]) {
    if (!chromeSource.includes(needle)) {
      fail(`chartPointerChrome.ts must own the shared pointer chrome (${needle})`);
    }
  }
  const providerSource = read(path.join(REPO_ROOT, "src", "vrmEblProvider.tsx"));
  for (const needle of [
    "enforceVrmEblMaxCount",
    "vrmEblLabel",
    "newest first",
    "VrmEblProvider",
    "useVrmEbl",
    "getState: () => stateRef.current",
  ]) {
    if (!providerSource.includes(needle)) fail(`vrmEblProvider.tsx must provide ${needle}`);
  }
  const appSource = read(APP_TSX);
  for (const needle of ["<VrmEblProvider", "vrm_ebl_max_count"]) {
    if (!appSource.includes(needle)) fail(`App.tsx must mount the VRM/EBL provider (${needle})`);
  }
  const statusBarSource = read(STATUS_BAR);
  for (const needle of ["<VrmEblPills", "VrmEblPills"]) {
    if (!statusBarSource.includes(needle)) fail(`AppStatusBar.tsx must render the tool pills (${needle})`);
  }
  const layerSource = read(path.join(REPO_ROOT, "src", "components", "VrmEblLayer.tsx"));
  for (const needle of [
    "data-vrm-panel",
    "data-vrm-handle",
    "data-vrm-readout",
    "onHandlePointerDown",
    "onPanelPointerDown",
    "Card",
    "Button",
    "role=\"dialog\"",
    'onPointerDown={(event) => event.stopPropagation()}',
    "onClose(instance.id)",
  ]) {
    if (!layerSource.includes(needle)) fail(`VrmEblLayer.tsx must provide ${needle}`);
  }
  if (/style=\{\{/.test(layerSource)) fail("VrmEblLayer.tsx must not use inline style props");
  const pillsSource = read(path.join(REPO_ROOT, "src", "components", "VrmEblPills.tsx"));
  for (const needle of ["app__statusbar__tool-pill", "app__statusbar__tool-led", "aria-pressed", "actions.focus"]) {
    if (!pillsSource.includes(needle)) fail(`VrmEblPills.tsx must provide ${needle}`);
  }
  const toolsPaneSource = read(path.join(REPO_ROOT, "src", "components", "settings", "ToolsPane.tsx"));
  for (const needle of ["Combobox", "vrm_ebl_max_count", "Simultaneous VRM/EBL overlays"]) {
    if (!toolsPaneSource.includes(needle)) fail(`ToolsPane.tsx must provide ${needle}`);
  }
  const tabsSource = read(path.join(REPO_ROOT, "src", "components", "settings", "tabs.ts"));
  if (!tabsSource.includes('"tools"')) fail("settings tabs.ts must register the Tools section");
  const chartViewWithVrm = read(CHART_VIEW);
  for (const needle of [
    "createVrmEblOverlay(",
    "<VrmEblLayer",
    "vrmEblOverlayRef.current?.refresh();",
    "vrmEbl: vrmEblMenuState(vrmEblGetStateRef.current())",
    "getState: () => vrmEblGetStateRef.current()",
    "vrmEblOverlayRef.current?.isConsumingClicks()",
    "vrmEblOverlayRef.current?.dispose();",
  ]) {
    if (!chartViewWithVrm.includes(needle)) {
      fail(`ChartView.tsx must wire the VRM/EBL overlay (${needle})`);
    }
  }

  expectDecl(".vrm-ebl__panel", "position: absolute;");
  expectDecl(".vrm-ebl__panel", "pointer-events: auto;");
  expectDecl(".vrm-ebl__panel-head", "cursor: grab;");
  expectDecl(".vrm-ebl__panel-head", "touch-action: none;");
  expectDecl(".vrm-ebl__led", "font-variant-numeric: tabular-nums;");
  expectDecl(".vrm-ebl__led--range", "inline-size: 12ch;");
  expectDecl(".vrm-ebl__led--bearing", "inline-size: 7ch;");
  expectDecl('.vrm-ebl__panel[data-active="true"] .vrm-ebl__led', "color: var(--success);");
  expectDecl('.vrm-ebl__panel[data-active="false"] .vrm-ebl__led', "color: var(--text-faint);");
  expectDecl(".vrm-ebl__handle.ui-btn--secondary", "position: absolute;");
  expectDecl(".vrm-ebl__handle.ui-btn--secondary", "pointer-events: auto;");
  expectDecl(".vrm-ebl__handle.ui-btn--secondary", "touch-action: none;");
  expectDecl(
    ".app__statusbar__left .app__statusbar__tool-pill--active .app__statusbar__tool-led",
    "background: var(--success);",
  );
  expectDecl(".app__statusbar__tool-led", "background: var(--text-faint);");
  for (const selector of [
    ".vrm-ebl__panel",
    ".vrm-ebl__panel .vrm-ebl__panel-card",
    ".vrm-ebl__panel-head",
    ".vrm-ebl__panel-title",
    ".vrm-ebl__readouts",
    ".vrm-ebl__field",
    ".vrm-ebl__field-label",
    ".vrm-ebl__led",
    ".vrm-ebl__led--range",
    ".vrm-ebl__led--bearing",
    ".vrm-ebl__handle.ui-btn--secondary",
    ".app__statusbar__left .app__statusbar__tool-pill",
    ".app__statusbar__tool-led",
  ]) {
    const body = ruleBody(selector);
    if (body !== null && /(#[0-9a-f]{3,8}\b|rgba?\()/i.test(body)) {
      fail(`${selector} must read design tokens only — no raw colour literal (Rule 7)`);
    }
  }
}

/* 4 — global tooltip readability & disabled dimming (Rule 7) ------------------ */
/* A tooltip or disabled-reason surface stays readable at full token strength.  `opacity` / `filter`
   on an ancestor multiplies into every descendant and cannot be undone from the child, so the safe
   shape is: disabled dimming is scoped to the control's own label, the tooltip surface declares its
   plate and ink from tokens and pins itself opaque/unfiltered, and a disabled control that owes the
   operator a reason keeps `aria-disabled` + `title` (hoverable, focusable) instead of the native
   `disabled` attribute, which swallows the platform tooltip.  The gate walks every top-level rule
   of `ui.css` and `App.css` and pins:
     1. a rule touching a tooltip carrier (`.ui-popover*`, `.ui-context-menu*`, `.ui-toggle__info`)
        may only carry `opacity: 1` / `filter: none` — never a dimming value;
     2. a disabled-state rule that declares `opacity` / `filter` targets a leaf control (or the
        disabled toggle row's own `.ui-toggle` label) — never a row/slot/field wrapper that can host
        a tooltip;
     3. `.ui-toggle-row:has(.ui-switch__input:disabled)` carries no `opacity` itself, while the
        `.ui-toggle` label rule carries `opacity: 0.55` + `cursor: default`;
     4. the load-bearing case exists (`SetupChartsSection` renders a disabled `Toggle` with its `ⓘ`
        `SetupInfoPopover` in the sibling `info` slot, which `Toggle` renders outside `<label>`);
     5. `NavRail` disables entries with `aria-disabled` + `title`, and every `.ui-btn` hover guard
        also excludes `[aria-disabled="true"]` so a tooltip-safe disabled button never lights up. */
/** Every top-level `selector { … }` block of a sheet, comments stripped. */
function sheetRules(text) {
  const rules = [];
  const sheet = stripComments(text);
  let cursor = 0;
  while (cursor < sheet.length) {
    const open = sheet.indexOf("{", cursor);
    if (open === -1) break;
    const close = matchingBrace(sheet, open);
    if (close === -1) break;
    rules.push({ selector: sheet.slice(cursor, open).trim(), body: sheet.slice(open + 1, close) });
    cursor = close + 1;
  }
  return rules;
}
/** The value of one property in a rule body (first declaration), whitespace-normalised. */
function declaredValue(body, property) {
  const match = new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, "i").exec(body);
  return match ? match[1].trim().replace(/\s+/g, " ") : null;
}
const TOOLTIP_SHEETS = [
  ["ui.css", sheetRules(read(UI_CSS))],
  ["App.css", sheetRules(read(APP_CSS))],
];
const TOOLTIP_CARRIERS = ["ui-popover", "ui-context-menu", "ui-toggle__info"];
for (const [label, rules] of TOOLTIP_SHEETS) {
  for (const rule of rules) {
    if (!TOOLTIP_CARRIERS.some((carrier) => rule.selector.includes(carrier))) continue;
    const opacity = declaredValue(rule.body, "opacity");
    if (opacity !== null && opacity !== "1") {
      fail(
        `${label}: "${rule.selector}" dims a tooltip surface/reason (opacity: ${opacity}) — the plate and ink stay at full strength (Rule 7 global tooltip rule)`,
      );
    }
    const filter = declaredValue(rule.body, "filter");
    if (filter !== null && filter !== "none") {
      fail(
        `${label}: "${rule.selector}" filters a tooltip surface/reason (filter: ${filter}) — a tooltip is never dimmed (Rule 7 global tooltip rule)`,
      );
    }
  }
}

const DIM_LEAF_TARGETS = [
  ".ui-btn",
  ".ui-input",
  ".ui-switch",
  ".ui-radio",
  ".ui-radio--segment",
  ".ui-slider__input",
  ".ui-checkbox",
];
const TOOLTIP_HOSTS = [
  "ui-toggle-row",
  "ui-toggle__info",
  "ui-popover",
  "ui-context-menu",
  "ui-field",
  "ui-toggle-list",
  "ui-radio-group",
];
for (const [label, rules] of TOOLTIP_SHEETS) {
  for (const rule of rules) {
    const dimmed =
      declaredValue(rule.body, "opacity") !== null || declaredValue(rule.body, "filter") !== null;
    if (!dimmed) continue;
    if (!/:disabled|\[aria-disabled="true"\]/.test(rule.selector)) continue;
    for (const target of rule.selector.split(",").map((part) => part.trim())) {
      const last = target.split(/\s+/).filter(Boolean).pop() ?? target;
      const cleaned = last
        .replace(/:hover/g, "")
        .replace(/:focus-visible/g, "")
        .replace(/:has\([^)]*\)/g, "")
        .replace(/:disabled/g, "")
        .replace(/\[aria-disabled="true"\]/g, "")
        .trim();
      if (TOOLTIP_HOSTS.some((name) => target.includes(name)) && cleaned !== ".ui-toggle") {
        fail(
          `${label}: "${target}" applies disabled opacity/filter to a wrapper that can host a tooltip — scope the dim to the control's own label (Rule 7 global tooltip rule)`,
        );
        continue;
      }
      if (cleaned !== ".ui-toggle" && !DIM_LEAF_TARGETS.includes(cleaned)) {
        fail(
          `${label}: "${target}" dims a non-leaf element (${cleaned}) — disabled dimming belongs on the leaf control or the toggle row's own label`,
        );
      }
    }
  }
}
const disabledRowBody = uiRuleBody(".ui-toggle-row:has(.ui-switch__input:disabled)");
if (disabledRowBody === null) {
  fail("ui.css must declare .ui-toggle-row:has(.ui-switch__input:disabled) (cursor + hover suppression)");
} else if (declaredValue(disabledRowBody, "opacity") !== null) {
  fail(
    ".ui-toggle-row:has(.ui-switch__input:disabled) must not carry opacity — the dim is scoped to the row's own .ui-toggle label so its ⓘ tooltip stays readable",
  );
}
const disabledLabelBody = uiRuleBody(".ui-toggle-row:has(.ui-switch__input:disabled) .ui-toggle");
if (disabledLabelBody === null) {
  fail(
    "ui.css must scope the disabled toggle-row dim to .ui-toggle-row:has(.ui-switch__input:disabled) .ui-toggle",
  );
} else {
  if (declaredValue(disabledLabelBody, "opacity") !== "0.55") {
    fail(".ui-toggle-row:has(.ui-switch__input:disabled) .ui-toggle must declare opacity: 0.55");
  }
  if (declaredValue(disabledLabelBody, "cursor") !== "default") {
    fail(".ui-toggle-row:has(.ui-switch__input:disabled) .ui-toggle must declare cursor: default");
  }
}
const popoverBody = uiRuleBody(".ui-popover");
if (popoverBody === null) {
  fail("ui.css is missing the .ui-popover tooltip surface rule");
} else {
  for (const declaration of [
    "color: var(--text);",
    "background: var(--surface-card);",
    "opacity: 1;",
    "filter: none;",
  ]) {
    if (!popoverBody.includes(declaration)) {
      fail(
        `.ui-popover must declare ${declaration} (token-backed plate/ink, never dimmed or filtered)`,
      );
    }
  }
  if (/(#[0-9a-f]{3,8}\b|rgba?\()/i.test(popoverBody)) {
    fail(".ui-popover must read design tokens only — no raw colour literal (Rule 7)");
  }
}
const popoverTitleBody = uiRuleBody(".ui-popover__title");
if (popoverTitleBody === null || !popoverTitleBody.includes("color: var(--text);")) {
  fail(".ui-popover__title must declare color: var(--text);");
}

// The load-bearing case: a disabled row that still owes the operator its reason, and a `Toggle`
// whose `info` slot renders OUTSIDE the label (so a label-scoped dim can never reach the tooltip).
const toggleSource = read(path.join(REPO_ROOT, "src", "components", "ui", "Toggle.tsx"));
const toggleLabelClose = toggleSource.indexOf("</label>");
const toggleInfoSlot = toggleSource.indexOf('className="ui-toggle__info"');
if (toggleLabelClose === -1 || toggleInfoSlot === -1 || toggleInfoSlot < toggleLabelClose) {
  fail(
    "Toggle.tsx must render the info slot OUTSIDE the row's <label> — a label-scoped disabled dim must never reach the tooltip anchor",
  );
}
const chartsSectionSource = read(CHARTS_SECTION);
const overlayStart = chartsSectionSource.indexOf("function overlayRows(");
const overlayEnd = chartsSectionSource.indexOf("function scaleLockDescription(");
const overlaySource =
  overlayStart === -1 || overlayEnd === -1
    ? ""
    : chartsSectionSource.slice(overlayStart, overlayEnd);
if (!overlaySource.includes("disabled") || !overlaySource.includes("SetupInfoPopover")) {
  fail(
    "SetupChartsSection.tsx overlayRows must keep its disabled row with the SetupInfoPopover info slot — that row is why the tooltip rule exists",
  );
}

// The button sheet's two disabled shapes: `aria-disabled` is the tooltip-safe one, and the
// never-light-up guard also excludes it from every `:hover` rule.
const navRailSource = read(path.join(REPO_ROOT, "src", "components", "NavRail.tsx"));
if (
  !navRailSource.includes("aria-disabled={entry.disabled || undefined}") ||
  !navRailSource.includes("title={entry.label}")
) {
  fail(
    "NavRail.tsx must disable entries with aria-disabled (not the native disabled attribute) and keep title={entry.label} so the collapsed-state tooltip still surfaces",
  );
}
if (/\bdisabled=\{entry\.disabled\}/.test(navRailSource)) {
  fail("NavRail.tsx must not use the native disabled attribute on an entry whose title is its tooltip");
}
// Every class that renders a `Button` is covered — including the two whose hover rules live in
// `App.css` without naming `.ui-btn` (`chart-zoom__btn`, `app__statusbar__tool-pill`).
const buttonHoverGuardPattern =
  /(?:\.ui-btn|\.chart-zoom__btn|\.app__statusbar__tool-pill)[^,{]*:hover:not\(:disabled\)(?!:not\(\[aria-disabled="true"\]\))/;
for (const [label, rules] of TOOLTIP_SHEETS) {
  for (const rule of rules) {
    if (buttonHoverGuardPattern.test(rule.selector)) {
      fail(
        `${label}: "${rule.selector}" must also exclude [aria-disabled="true"] — a tooltip-safe disabled button never lights up on hover`,
      );
    }
  }
}

if (problems.length > 0) {
  console.error("Chart telemetry FAILED:");
  for (const problem of problems) console.error(`  • ${problem}`);
  process.exit(1);
}

console.log(
  `Chart telemetry OK — lat ${formatLatitude(33.2908)} · lon ${formatLongitude(-118.2704)} · ` +
    `zoom ${formatZoom(9)} · scale ${formatScale(33.3, 9)} · ` +
    `ruler ${nauticalScaleBar(33.3, 9, 120)?.label ?? PLACEHOLDER}; ` +
    "HUD centered + pointer-events:none + tabular-nums + ch slots + --chart-hud-surface; " +
    "frameless adaptive ResizeObserver ruler (bold label, scheme halo); full-bleed map; " +
    "bottom-right +/− zoom buttons (radius full, --chart-* chrome tokens, transparent modifier, " +
    "inspector-aware offset); " +
    "status strip chart telemetry (Chart | Datum | z | Soundings unit — flags as Badges, stats as plain text + dividers); " +
    `sounding readouts (${formatSoundingDepth(12.3, METRES_ROUNDED)} / ${formatSoundingDepth(12.3, FEET_ROUNDED)}); ` +
    'retired header (app__topbar) gone; persisted display + derived UI theme; ' +
    "SetupDrawer rail = 5 modules (Charts, Routes & Voyages, Hydro & Met, Vessel & Resources, Help & Support), Charts = 4 tabs (Display, Depths & Bathymetry, Features & Symbols, Catalog & Overlays), Routes & Voyages = 4 tabs (Routes, Route Details, Voyages, Check); " +
    "submenu tabs: teal active tile (--tab-active-bg/--tab-active-fg/--tab-border in both themes, white-on-teal 4.75:1, tile 3:1 on its card, unselected rim 3:1, hover raised); " +
    "segmented buttons: equal-width tiles, no radio circles, --tab-border rim + raised hover, orange selected state (--segment-active-bg/--segment-active-fg in both themes, white-on-orange 4.56:1, tile 3.21:1, never --accent or the tab teal); " +
    "theme selector preview buttons below the four-tab strip (hairline + light padding; Day quiet light face #dbe4ee / --tab-border rim / bold green ink, Dusk dark slate / blue rim / bold white ink, Night dark charcoal / charcoal rim ≥3:1 edge / bold white ink; rest = crisp 1px rim, hover = halo ring + glow (--scheme-<tone>-halo/glow, ≥3:1 on the card and on the dark faces), selected = active fill + ink frame (border + inset ring), never a rim-colour ring; special case: Dusk / Night flip the app theme, so their settled frame only shows inside their own theme, and Day mode rests the unselected Dusk / Night tiles on --surface-card in --text-dim ink with only their dark-blue / charcoal rim and a matching halo); " +
    "Features & Symbols wired (fairway highlight, boundaries, restricted areas, notes, cables, pipelines, Base utilities, text groups, boundary / point-symbol toggles); " +
    "Tides & Currents stub wired under Hydro & Met (no data source configured); " +
    "Vessel & Resources = 2 views (Vessel | Units): Vessel = the V003+V010 record on 3 sub-pages (Identity & Compliance, Dimensions & Clearance, Propulsion & Hydrostatics) at the child tab level (setup-drawer__subtabs hairline + recessed --surface-sunken / --accent-bright selected tile, 1/3–2/3 field rows), draft kept in VesselProvider across a Vessel ↔ Units switch, edited through VesselProvider (Settings → Vessel is a pointer pane); the setup-drawer handle docks to the panel edge while the drawer is open; " +
    "Units wired as the single Units surface under Vessel & Resources (active units + the eleven saved-for-future-readouts controls: 9 Toggle rows, 2 Combobox selects); " +
    "actions-first Catalog & Overlays with chart properties behind the info disclosure; " +
    "compact toggle rows (info popovers, no inline descriptions); " +
    "global tooltip rule (tooltip surfaces never dimmed — token plate/ink, opacity: 1, filter: none; disabled dimming scoped to the control label; disabled reasons keep aria-disabled + title); " +
    "route report print sheet (--print-* tokens in :root only incl. zebra, named @page portrait/landscape " +
    "with @bottom-right page indicator, break-inside: avoid rows, tabular figures, right-aligned Accum Dist, " +
    "84 mm overview cap + 72 px notes slot, print hides all but the portal clone); " +
    '"Ready." / mode / Theme readouts retired.',
);


