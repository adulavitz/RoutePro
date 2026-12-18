/**
 * Chart telemetry gate — the instrument-panel readouts (`src/chartTelemetry.ts`) and the
 * telemetry/HUD conventions in `src/App.css` / `ChartView.tsx` / `AppStatusBar.tsx`
 * (`ui-standards.md` §7).
 *
 * Three things this gate exists to catch, none of which `npx tsc --noEmit` can see:
 *
 *   1. **Fixed-width formatting.** Lat/lon, zoom and scale strings must keep a constant character
 *      count across every value in range, carry minutes into the next degree instead of emitting
 *      `60.0′`, and answer the placeholder — never a fabricated zero — for an unstateable value.
 *   2. **Zero-reflow chrome.** Every live numeric readout sets `font-variant-numeric: tabular-nums`
 *      and a fixed `ch` slot; the HUD is `pointer-events: none`, centered along the bottom edge,
 *      and reads scheme-safe `--chart-*` tokens only (no hex/rgb literal) — the dedicated
 *      `--chart-hud-surface` ground, `--chart-text` ink and `--chart-rim` hairline.  The adaptive
 *      nautical ruler is the same chrome (`.chart-scale*`), measured against the HUD capsule.
 *   3. **Telemetry is not alert chrome.** `Badge` stays reserved for warning/fault/actionable
 *      states: `ChartView`'s read-only archive facts render as plain text, not pills, and the
 *      status bar's mode readout is plain telemetry text.
 *   4. **The ruler's maths.** The 1-2-5 × 10ⁿ nautical bar fits the measured span, answers `null`
 *      when no readable bar fits, and the view measures with a `ResizeObserver` on the map frame.
 *
 * Run directly: `npm run check:telemetry`.  The TS module is imported through Node's type
 * stripping, exactly as `check-chart-palette.mjs` does.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { stripComments } from "./css-blocks.mjs";
import {
  CHART_SCALE_MAX_SPAN_RATIO,
  CHART_SCALE_MIN_WIDTH_PX,
  CHART_SCALE_SEGMENTS,
  METRES_PER_NAUTICAL_MILE,
  TELEMETRY_PLACEHOLDER,
  formatLatitude,
  formatLongitude,
  formatNauticalMiles,
  formatScale,
  formatZoom,
  metresPerPixel,
  nauticalMilesPerPixel,
  nauticalScaleBar,
  scaleDenominator,
} from "../src/chartTelemetry.ts";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const APP_CSS = path.join(REPO_ROOT, "src", "App.css");
const CHART_VIEW = path.join(REPO_ROOT, "src", "components", "ChartView.tsx");
const DISPLAY_SECTION = path.join(
  REPO_ROOT,
  "src",
  "components",
  "SetupDisplaySection.tsx",
);
const STATUS_BAR = path.join(REPO_ROOT, "src", "components", "AppStatusBar.tsx");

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
  if (!/^\d{2}°\d{2}\.\d′[NS]$/.test(text)) {
    fail(`formatLatitude(${value}) → "${text}" is not ` + "`DD°MM.M′N|S`");
  }
  if (text.length !== 9) fail(`formatLatitude(${value}) → "${text}" is ${text.length} chars, not 9`);
  if (text.slice(-1) !== (value < 0 ? "S" : "N")) {
    fail(`formatLatitude(${value}) → "${text}" has the wrong hemisphere`);
  }
}
const LON_SAMPLES = [-180, -118.2704, -0.0001, 0, 5.1, 33.2908, 179.99999, 180];
for (const value of LON_SAMPLES) {
  const text = formatLongitude(value);
  if (!/^\d{3}°\d{2}\.\d′[EW]$/.test(text)) {
    fail(`formatLongitude(${value}) → "${text}" is not ` + "`DDD°MM.M′E|W`");
  }
  if (text.length !== 10) {
    fail(`formatLongitude(${value}) → "${text}" is ${text.length} chars, not 10`);
  }
  if (text.slice(-1) !== (value < 0 ? "W" : "E")) {
    fail(`formatLongitude(${value}) → "${text}" has the wrong hemisphere`);
  }
}
if (formatLatitude(32.99999) !== "33°00.0′N") {
  fail(`formatLatitude(32.99999) → "${formatLatitude(32.99999)}" must carry to 33°00.0′N`);
}
if (formatLongitude(179.99999) !== "180°00.0′E") {
  fail(`formatLongitude(179.99999) → "${formatLongitude(179.99999)}" must carry to 180°00.0′E`);
}
for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 90.1, -90.1]) {
  if (formatLatitude(bad) !== PLACEHOLDER) fail(`formatLatitude(${bad}) must answer the placeholder`);
}
for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 180.1, -180.1]) {
  if (formatLongitude(bad) !== PLACEHOLDER) {
    fail(`formatLongitude(${bad}) must answer the placeholder`);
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

/* 2 — zero-reflow and scheme-safe chrome in App.css --------------------------- */

const css = stripComments(read(APP_CSS));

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
expectDecl(".chart-hud__divider", "background: var(--chart-rim);");
expectDecl(".chart-scale", "pointer-events: none;");
expectDecl(".chart-scale", "inset-block-end: var(--space-3);");
expectDecl(".chart-scale", "inset-inline-start: var(--space-3);");
expectDecl(".chart-scale", "background: var(--chart-hud-surface);");
expectDecl(".chart-scale", "color: var(--chart-text);");
expectDecl(".chart-scale", "border: 1px solid var(--chart-rim);");
const scaleBody = ruleBody(".chart-scale");
if (scaleBody !== null && /(#[0-9a-f]{3,8}\b|rgba?\()/i.test(scaleBody)) {
  fail(".chart-scale must read --chart-* tokens only — a raw colour literal breaks the scheme contract");
}
expectDecl('.chart-scale[data-empty="true"]', "visibility: hidden;");
expectDecl(".chart-scale__label", "font-variant-numeric: tabular-nums;");
expectDecl(".chart-scale__seg", "border-inline-end: 1px solid var(--chart-rim);");
expectDecl(".chart-scale__seg", "background: var(--chart-hud-surface);");
expectDecl(".chart-scale__seg:nth-child(even)", "background: var(--chart-rim);");
for (const selector of [".chart-scale__seg", ".chart-scale__seg:nth-child(even)"]) {
  const segBody = ruleBody(selector);
  if (segBody !== null && /(#[0-9a-f]{3,8}\b|rgba?\()/i.test(segBody)) {
    fail(`${selector} must read --chart-* tokens only`);
  }
}
expectDecl(".chart-view__map-frame", "position: relative;");
expectDecl(".chart-view__divider", "background: var(--border);");
expectDecl(".chart-view__lamp--ok", "background: var(--success);");
expectDecl(".chart-view__fact-value", "font-variant-numeric: tabular-nums;");

expectDecl(".app__statusbar__counter", "font-variant-numeric: tabular-nums;");
const counterBody = expectRule(".app__statusbar__counter");
if (counterBody !== null && !/inline-size:\s*\d+ch;/.test(counterBody)) {
  fail(".app__statusbar__counter must reserve a fixed ch slot");
}
expectDecl(".app__statusbar__stat-value", "font-variant-numeric: tabular-nums;");
const statBody = expectRule(".app__statusbar__stat-value");
if (statBody !== null && !/(min-)?inline-size:\s*\d+ch;/.test(statBody)) {
  fail(".app__statusbar__stat-value must reserve a fixed ch slot");
}
const modeBody = expectRule(".app__statusbar__mode");
if (modeBody !== null && !/(min-)?inline-size:\s*\d+ch;/.test(modeBody)) {
  fail(".app__statusbar__mode must reserve a fixed ch slot");
}

/* 3 — telemetry is not alert chrome ------------------------------------------ */

const chartView = read(CHART_VIEW);
const badgeTags = chartView.match(/<Badge\b[^>]*>/g) ?? [];
if (badgeTags.length === 0) fail("ChartView.tsx no longer renders any Badge (warning states expected)");
for (const tag of badgeTags) {
  if (!tag.includes('variant="warning"')) {
    fail(`ChartView.tsx renders ${tag} — read-only metadata is telemetry, Badge is for warnings/faults`);
  }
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
if (!/<SetupDrawer\s+display=\{display\}\s+onDisplayChange=\{setDisplay\}/.test(chartView)) {
  fail("ChartView.tsx must pass display/onDisplayChange to SetupDrawer");
}
if (/chart-view__controls/.test(chartView)) {
  fail("ChartView.tsx must not render the old chart-view__controls row");
}
if (!/altKey/.test(chartView) || !/shiftKey/.test(chartView) || !/KeyB/.test(chartView)) {
  fail("ChartView.tsx must wire the Alt+Shift+B full-brightness bailout");
}

const displaySection = read(DISPLAY_SECTION);
for (const label of ['"Day"', '"Dusk"', '"Night"']) {
  if (!displaySection.includes(label)) {
    fail(`SetupDisplaySection.tsx must offer the ${label} scheme`);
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

const statusBar = read(STATUS_BAR);
if (!statusBar.includes("app__statusbar__mode")) {
  fail("AppStatusBar.tsx must render the mode as plain telemetry text (app__statusbar__mode)");
}
if (/<Badge[^>]*>\s*\{MODE_LABELS\[mode\]\}/.test(statusBar)) {
  fail("AppStatusBar.tsx renders the mode label as a Badge — it is read-only telemetry");
}

/* Report --------------------------------------------------------------------- */

if (problems.length > 0) {
  console.error("Chart telemetry FAILED:");
  for (const problem of problems) console.error(`  • ${problem}`);
  process.exit(1);
}

console.log(
  `Chart telemetry OK — lat ${formatLatitude(33.2908)} · lon ${formatLongitude(-118.2704)} · ` +
    `zoom ${formatZoom(9)} · scale ${formatScale(33.3, 9)} · ` +
    `ruler ${nauticalScaleBar(33.3, 9, 120)?.label ?? PLACEHOLDER}; ` +
    "HUD centered + pointer-events:none + tabular-nums + ch slots + --chart-hud-surface chrome; " +
    "adaptive ResizeObserver nautical ruler; Badge reserved for warnings.",
);


