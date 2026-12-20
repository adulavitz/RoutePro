/**
 * Chart view-switch gate — the pure viewport → chart decision (`src/chartViewSwitch.ts`) and its
 * wiring in `ChartView.tsx` (Step 1: one active archive, one MapLibre source).
 *
 * The TS module is imported through Node's type stripping, exactly as `check-chart-telemetry.mjs`
 * and `check-chart-palette.mjs` do.  The unit checks cover the four cases the decision exists for:
 * a single match, a view outside every chart, a zoom outside every archive's band, and the
 * overlapping-band tie-break (smallest extent = largest scale; a tie keeps the active archive).
 *
 * Run directly: `npm run check:view`.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  boundsArea,
  boundsContainCenter,
  boundsIntersect,
  boundsOverlapArea,
  pickChartForView,
  zoomFitsArchive,
} from "../src/chartViewSwitch.ts";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => fs.readFileSync(path.join(REPO_ROOT, relative), "utf8");

const problems = [];
const fail = (message) => problems.push(message);
let checks = 0;
const expect = (condition, message) => {
  checks += 1;
  if (!condition) fail(message);
};

/* 1 — fixtures ---------------------------------------------------------------- */

const bounds = (minLongitude, minLatitude, maxLongitude, maxLatitude) => ({
  min_longitude: minLongitude,
  min_latitude: minLatitude,
  max_longitude: maxLongitude,
  max_latitude: maxLatitude,
});

const archive = (id, extent, { minZoom = 9, maxZoom = 15, active = false } = {}) => ({
  archive_id: id,
  title: id,
  kind: "s57-pmtiles",
  bounds: extent,
  min_zoom: minZoom,
  max_zoom: maxZoom,
  installed_epoch_secs: 1,
  catalog_issued_epoch_secs: 0,
  is_active: active,
});

const santaBarbara = archive("santa-barbara", bounds(-120, 33, -119, 34), {
  minZoom: 8,
  maxZoom: 14,
  active: true,
});
const bayou = archive("bayou-lafourche", bounds(-90.5, 28.8, -89.8, 29.5), {
  minZoom: 9,
  maxZoom: 15,
});
const approach = archive("approach-big", bounds(-91, 28, -89, 30), {
  minZoom: 8,
  maxZoom: 12,
});
const harbour = archive("harbour-small", bounds(-90.3, 29.0, -90.0, 29.3), {
  minZoom: 9,
  maxZoom: 15,
});
const twinA = archive("twin-a", bounds(-90.2, 29.0, -90.0, 29.2), { active: true });
const twinB = archive("twin-b", bounds(-90.2, 29.0, -90.0, 29.2), { active: false });

/* 2 — the pure helpers -------------------------------------------------------- */

expect(
  boundsContainCenter(santaBarbara.bounds, { longitude: -119.5, latitude: 33.5 }),
  "boundsContainCenter must accept a centre inside the extent",
);
expect(
  !boundsContainCenter(santaBarbara.bounds, { longitude: -119.5, latitude: 40 }),
  "boundsContainCenter must reject a centre outside the extent",
);
expect(
  boundsIntersect(santaBarbara.bounds, bounds(-119.2, 33.5, -118, 34.5)),
  "boundsIntersect must accept overlapping extents",
);
expect(
  !boundsIntersect(santaBarbara.bounds, bayou.bounds),
  "boundsIntersect must reject disjoint extents",
);
expect(zoomFitsArchive(harbour, 9) && zoomFitsArchive(harbour, 15), "zoom band is inclusive");
expect(!zoomFitsArchive(harbour, 15.1), "a zoom above max_zoom does not fit");
expect(boundsOverlapArea(santaBarbara.bounds, bayou.bounds) === 0, "disjoint overlap area is 0");
const half = boundsArea(bounds(-90, 29, -89.5, 30));
const full = boundsArea(bounds(-90, 29, -89, 30));
expect(Math.abs(half * 2 - full) < 1e-6, "boundsArea must scale with the extent");

/* 3 — pickChartForView: the four cases ---------------------------------------- */

// (a) Single match: the one installed chart covers the centre and the zoom fits.
const single = pickChartForView([santaBarbara], { longitude: -119.5, latitude: 33.5 }, 11);
expect(single?.archive_id === "santa-barbara", `single match failed (got ${single?.archive_id})`);

// (b) Out of bounds: the centre is outside every installed chart (no viewport fallback).
const outside = pickChartForView(
  [santaBarbara, bayou],
  { longitude: -88, latitude: 40 },
  11,
  null,
);
expect(outside === null, `out-of-bounds must answer null (got ${outside?.archive_id})`);

// (c) Zoom mismatch: the centre is covered but the zoom is outside the band — null, never a guess.
const tooDeep = pickChartForView([santaBarbara], { longitude: -119.5, latitude: 33.5 }, 16);
expect(tooDeep === null, `zoom above max_zoom must answer null (got ${tooDeep?.archive_id})`);
const tooShallow = pickChartForView([santaBarbara], { longitude: -119.5, latitude: 33.5 }, 5);
expect(tooShallow === null, `zoom below min_zoom must answer null (got ${tooShallow?.archive_id})`);
// Only the archive whose band fits the zoom is a candidate.
const fittedOnly = pickChartForView(
  [
    archive("large-scale-only", bounds(-90.1, 29.0, -90.0, 29.1), { minZoom: 9, maxZoom: 11 }),
    harbour,
  ],
  { longitude: -90.15, latitude: 29.15 },
  11,
);
expect(
  fittedOnly?.archive_id === "harbour-small",
  `a zoom mismatch must leave the fitting archive (got ${fittedOnly?.archive_id})`,
);

// (d) Overlapping-band tie-break: smallest extent (largest scale) wins.
const harbour7 = archive("harbour-7", bounds(-90.4, 29.05, -90.05, 29.4), { minZoom: 9, maxZoom: 15 });
const overlapping = pickChartForView(
  [approach, bayou, harbour7],
  { longitude: -90.15, latitude: 29.15 },
  11,
);
expect(
  overlapping?.archive_id === "harbour-7",
  `smallest overlapping extent must win (got ${overlapping?.archive_id})`,
);
// Equal extents tie -> the active archive keeps its place (no ping-pong).
const tie = pickChartForView([twinB, twinA], { longitude: -90.1, latitude: 29.1 }, 11);
expect(
  tie?.archive_id === "twin-a",
  `an equal-area tie must keep the active archive (got ${tie?.archive_id})`,
);

// Viewport fallback: nothing contains the centre; the chart covering most of the viewport wins,
// even when a smaller chart clips its corner.
const fallback = pickChartForView(
  [approach, harbour],
  { longitude: -88.5, latitude: 29.5 },
  11,
  bounds(-90.5, 28.6, -88.4, 29.8),
);
expect(
  fallback?.archive_id === "approach-big",
  `the viewport fallback must pick the largest overlap (got ${fallback?.archive_id})`,
);
const noViewport = pickChartForView([approach], { longitude: -88.5, latitude: 29.5 }, 11, null);
expect(noViewport === null, "without a viewport an uncovered centre answers null");
const nothingIntersects = pickChartForView(
  [approach],
  { longitude: 10, latitude: 10 },
  11,
  bounds(9, 9, 11, 11),
);
expect(nothingIntersects === null, "a viewport with no intersecting chart answers null");
const noArchives = pickChartForView([], { longitude: 0, latitude: 0 }, 11);
expect(noArchives === null, "no installed archives answers null");

/* 4 — ChartView wiring (Decide/Apply extracted in Phase 2) --------------------- */

const chartView = read("src/components/ChartView.tsx");
const planModule = read("src/chartDisplayPlan.ts");
const applyModule = read("src/chartDisplayApply.ts");
for (const needle of [
  "const AUTO_SWITCH_DEBOUNCE_MS = 350",
  'map.on("moveend", schedule)',
  'map.on("zoomend", schedule)',
  'map.off("moveend", schedule)',
  'map.off("zoomend", schedule)',
  "window.setTimeout(evaluate, AUTO_SWITCH_DEBOUNCE_MS)",
  "window.clearTimeout(timer)",
  "const autoSwitchTargetRef = useRef<string | null>(null)",
  "const programmaticMoveRef = useRef(false)",
  "autoSwitchTargetRef.current = candidate.archive_id",
  "activateInstalledChart(candidate.archive_id)",
  'if (switchDecision.action !== "switch" || switchDecision.targetArchiveId === null) return;',
  "const candidate = coverage.find((row) => row.archive_id === switchDecision.targetArchiveId);",
  "programmaticMoveRef.current = false;",
  "programmaticMoveRef.current = true;",
  "planFor(map, displayRef.current",
  "readAppliedDisplay(map, appliedRef.current)",
  "applyDisplayPlan(map,",
]) {
  if (!chartView.includes(needle)) fail(`ChartView.tsx must provide ${needle}`);
}
if (!planModule.includes('import { pickChartForView } from "./chartViewSwitch.ts"')) {
  fail("chartDisplayPlan.ts must fold pickChartForView into Decide (SwitchDecision)");
}
for (const needle of ["switchDecision", "blockedBy", "inFlightTarget", "programmaticMove"]) {
  if (!planModule.includes(needle)) {
    fail(`chartDisplayPlan.ts must fold the switch guard ${needle} into SwitchDecision`);
  }
}
// Step 1 keeps the single active archive: one MapLibre chart source, one archive in the style —
// Decide exposes the one "chart" source, Apply builds the style from the one active archive.
if (!applyModule.includes("buildChartStyle(current, data.backdrop, data.coverage, palette)")) {
  fail("chartDisplayApply.ts must keep the single-active-archive style (buildChartStyle with one archive)");
}
if (!planModule.includes('sources.push("chart")')) {
  fail("chartDisplayPlan.ts must expose exactly one chart source in the plan");
}
for (const needle of [
  "auto-switched to archive ${current.archive_id} (view kept)",
  "view centred on archive ${current.archive_id}",
]) {
  if (!applyModule.includes(needle)) fail(`chartDisplayApply.ts must keep the log line ${needle}`);
}
if (chartView.includes("activateChartArchive(candidate")) {
  fail("auto-switch must call activate_installed_chart by id — never activate by path");
}
// Manual `Use` in the catalog still goes through the same guarded door.
const catalogModal = read("src/components/ChartCatalogModal.tsx");
if (!catalogModal.includes("activateInstalledChart(archiveId)")) {
  fail("ChartCatalogModal.tsx must keep the manual Use action (activateInstalledChart)");
}

if (problems.length > 0) {
  console.error("Chart view-switch FAILED:");
  for (const problem of problems) console.error(`  • ${problem}`);
  process.exit(1);
}

console.log(
  `Chart view-switch OK — ${checks} unit checks (single match, out-of-bounds, zoom mismatch, ` +
    "overlap tie-break, viewport fallback); ChartView debounced moveend/zoomend auto-switch with " +
    "programmatic-move + pending-target guards; single active archive preserved.",
);
