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
  SUBSTANTIAL_VIEWPORT_SHARE,
  boundsArea,
  boundsContainCenter,
  boundsIntersect,
  boundsOverlapArea,
  pickChartForView,
  viewportCoverageShare,
  zoomFitsArchive,
} from "../src/chartViewSwitch.ts";
import {
  CHART_TEXT_HALO_ENABLED,
  CHART_TEXT_HALO_WIDTH,
  CHART_TOKEN_ROLES,
} from "../src/chartPalette.ts";
import { METRES_PER_FOOT, formatSoundingDepth } from "../src/chartTelemetry.ts";
import {
  CHART_COLOR_TOKEN_ROLES,
  CHART_HALO_TOKEN_ROLES,
  MLT_DASHED_PATTERN,
  MLT_LINE_WIDTH_MAX_PX,
  MLT_LINE_WIDTH_MIN_PX,
  clampLineWidth,
  layerFallbackRole,
  lineDashFor,
  reportUnknownColorTokens,
  reportedRoleForColorToken,
  roleForColorToken,
  tokenColorPairs,
} from "../src/chartColorTokens.ts";
import {
  MLT_SUPPRESSED_SYMBOLS,
  MLT_SYMBOL_ICON_DEFAULT,
  MLT_SYMBOL_SPRITES,
  circleExcludedSymbolNames,
  isSuppressedPointSymbol,
  mappedSymbolNames,
  pointSymbolCircleFilter,
  pointSymbolIconExpression,
  pointSymbolIconFilter,
  spriteForPointSymbol,
  splitSymbolNames,
} from "../src/chartMltSymbols.ts";
import {
  CHART_SOURCE_ID,
  MLT_BACKDROP_LAYER_PREFIX,
  MLT_BACKDROP_SOURCE_ID,
  MLT_CHART_LAYER_PREFIX,
  MLT_DRAWN_SOURCE_LAYERS,
  MLT_EXCLUDED_SOURCE_LAYERS,
  MLT_DETAIL_MIN_ZOOM_DEFAULT,
  MLT_LABEL_OFFSET_BOUND,
  MLT_LABEL_OFFSETS,
  MLT_SOUNDINGS_LABEL_MIN_ZOOM,
  MLT_SOURCE_LAYERS,
  MLT_UNDERLAY_OPACITY,
  mltCanonicalLayerId,
  mltChartLayers,
  mltDetailMinZoom,
  parseLabelOffset,
  planLayerInsertions,
  textAnchorExpression,
  textAnchorFor,
  textOffsetExpression,
  transposeMltLayersByRole,
  vectorSourceEncoding,
} from "../src/chartMltStyle.ts";
import {
  CHART_INSPECT_SOURCE,
  INSPECT_DEPTH_KEYS,
  INSPECT_EXCLUDED_SOURCE_LAYERS,
  MAX_INSPECT_ROWS,
  compositedInspectRank,
  formatInspectFact,
  formatInspectValue,
  inspectAt,
  inspectRows,
  isInspectableFeature,
  parseS57Fact,
} from "../src/chartInspect.ts";
import {
  CHART_OVERLAY_ADAPTERS,
  CHART_OVERLAY_IDS,
  CHART_OVERLAY_SLOT,
  DEFAULT_OVERLAY_VISIBILITY,
  OVERLAY_FILL_OPACITY,
  OVERLAY_INSPECT_SOURCES,
  OVERLAY_LINE_OPACITY,
  OVERLAY_LOW_ZOOM_FILL_OPACITY,
  OVERLAY_LOW_ZOOM_LINE_OPACITY,
  OVERLAY_RAMP_FULL_ZOOM,
  activeOverlays,
  installedOverlays,
  isOverlayArchiveKind,
  isOverlaySourceId,
  overlayAdapter,
  overlayVisibilityFromSettings,
  resolveOverlays,
} from "../src/chartOverlays.ts";
import {
  CHART_SOUNDING_DOTS_ENABLED,
  CHART_LAYER_DISPLAY_CATEGORIES,
  DEFAULT_CHART_PRESET,
  DEFAULT_CHART_TOGGLES,
  DEPTH_VALUE_MISSING,
  DEPTH_SHADE_MODES,
  DISPLAY_CATEGORIES,
  MLT_BASE_HIDDEN_CLASSES,
  MLT_BOUNDARY_DASH,
  MLT_CABLE_CLASSES,
  MLT_CAUTIONARY_NOTE_CLASSES,
  MLT_DATA_ACCURACY_CLASSES,
  MLT_FAIRWAY_CLASSES,
  MLT_FAIRWAY_HIGHLIGHT_DASH,
  MLT_MARITIME_BOUNDARY_CLASSES,
  MLT_PIPELINE_CLASSES,
  MLT_RESTRICTED_AREA_CLASSES,
  MLT_SEABED_FEATURE_CLASSES,
  MLT_SEGMENT_LABEL_PREFIX,
  MLT_TEXT_IMPORTANT_CLASSES,
  MLT_TEXT_LIGHT_CLASSES,
  MLT_TEXT_NAME_CLASSES,
  MLT_TEXT_OTHER_CLASSES,
  SAFETY_CONTOUR_TOLERANCE_M,
  baseClassHideList,
  classHiddenFilter,
  depthLabelExpression,
  depthTextLabelExpression,
  featureHiddenClasses,
  hiddenClassOpacity,
  isUtilityChartLayer,
  layerVisibleInCategory,
  normalizeChartPreset,
  normalizeChartToggles,
  segmentLegendFilter,
  stylePresetFromSettings,
  stylePresetKey,
  stylePresetSettingsPatch,
  toggledOffClasses,
  usableDepthFilter,
} from "../src/chartPreset.ts";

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

const archive = (id, extent, {
  minZoom = 9,
  maxZoom = 15,
  active = false,
  band = "",
  bandPriority = null,
  tileType = "mvt",
} = {}) => ({
  archive_id: id,
  title: id,
  kind: "s57-pmtiles",
  tile_type: tileType,
  bounds: extent,
  min_zoom: minZoom,
  max_zoom: maxZoom,
  band,
  band_priority: bandPriority,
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

/* 3c — the LOOP seam: a finer MLT neighbour covering a substantial share of the viewport ------ */

// The centre sits in the coarser cell; the finer adjacent cell straddles the view without holding
// the centre.  Centre-point scoring alone would keep the coarser cell forever.
const seamViewport = bounds(-90.8, 28.9, -90.2, 29.5);
const seamCentre = { longitude: -90.25, latitude: 29.2 };
const seamCoarse = archive("seam-coastal", bounds(-90.9, 28.8, -90.0, 29.8), {
  tileType: "mlt",
  band: "coastal",
  bandPriority: 2,
  minZoom: 9,
  maxZoom: 12,
  active: true,
});
const seamFiner = archive("seam-harbour", bounds(-90.8, 28.9, -90.45, 29.5), {
  tileType: "mlt",
  band: "harbour",
  bandPriority: 4,
  minZoom: 9,
  maxZoom: 16,
});
expect(
  viewportCoverageShare(seamFiner.bounds, seamViewport) > 0.5 &&
    viewportCoverageShare(seamCoarse.bounds, seamViewport) === 1,
  "the seam fixture: the finer cell covers over half the view, the coarse cell all of it",
);
expect(
  viewportCoverageShare(seamFiner.bounds, null) === 0 &&
    viewportCoverageShare(seamFiner.bounds, bounds(10, 10, 11, 11)) === 0 &&
    viewportCoverageShare(bounds(-95, 25, -85, 35), seamViewport) === 1,
  "a coverage share is 0 without a viewport or overlap, and caps at 1",
);
expect(
  pickChartForView([seamCoarse, seamFiner], seamCentre, 11, seamViewport)?.archive_id ===
    "seam-harbour",
  "a finer MLT cell covering a substantial share of the viewport wins over the centre-containing cell",
);
expect(
  pickChartForView([seamCoarse, seamFiner], seamCentre, 11, null)?.archive_id === "seam-coastal",
  "without a viewport the centre-point rule is unchanged — the coarse cell stays",
);
const seamMvtFiner = archive("seam-mvt", seamFiner.bounds, {
  minZoom: 9,
  maxZoom: 16,
  band: "harbour",
  bandPriority: 4,
});
expect(
  pickChartForView([seamCoarse, seamMvtFiner], seamCentre, 11, seamViewport)?.archive_id ===
    "seam-coastal",
  "an MVT neighbour never takes over — an MVT switch has no underlay to cover the gap it leaves",
);
const seamCorner = archive("seam-corner", bounds(-90.8, 28.9, -90.62, 29.5), {
  tileType: "mlt",
  band: "harbour",
  bandPriority: 4,
  minZoom: 9,
  maxZoom: 16,
});
expect(
  viewportCoverageShare(seamCorner.bounds, seamViewport) < SUBSTANTIAL_VIEWPORT_SHARE,
  "the corner fixture: the small cell covers less than a third of the view",
);
expect(
  pickChartForView([seamCoarse, seamCorner], seamCentre, 11, seamViewport)?.archive_id ===
    "seam-coastal",
  "a finer MLT cell clipping a corner stays below the share and never takes over",
);
const seamOutOfBand = archive("seam-out-of-band", seamFiner.bounds, {
  tileType: "mlt",
  band: "berthing",
  bandPriority: 6,
  minZoom: 14,
  maxZoom: 18,
});
expect(
  pickChartForView([seamCoarse, seamOutOfBand], seamCentre, 11, seamViewport)?.archive_id ===
    "seam-coastal",
  "a finer MLT cell whose zoom band does not fit the view is never a candidate",
);
// The seam is stable: once the finer cell is active it keeps its place on the next evaluation.
const seamAfter = pickChartForView(
  [{ ...seamCoarse, is_active: false }, { ...seamFiner, is_active: true }],
  seamCentre,
  11,
  seamViewport,
);
expect(
  seamAfter?.archive_id === "seam-harbour",
  "after the switch the finer cell keeps its place — no ping-pong across the seam",
);

/* 3b — band priority: the Rust band policy outranks extent when bands overlap --------------- */

// A banded stack as an openwaters install produces it: every pre-baked archive declares
// `min_zoom 0`, so the published effective floor (`chart_band::effective_min_zoom`, band floor
// minus the one-zoom BAND_FLOOR_GRACE) and the band priority are what make the bands take turns.
// Coastal 9–11, approach 11–13, harbour 13–16 — the bands overlap by one zoom at each edge.
const coastalCell = archive("coastal-cell", bounds(-90.5, 28.8, -89.5, 29.8), {
  band: "coastal",
  bandPriority: 2,
  minZoom: 9,
  maxZoom: 11,
});
const approachCell = archive("approach-cell", bounds(-90.2, 29.0, -89.9, 29.3), {
  band: "approach",
  bandPriority: 3,
  minZoom: 11,
  maxZoom: 13,
});
const harbourCell = archive("harbour-cell", bounds(-90.1, 29.1, -90.0, 29.2), {
  band: "harbour",
  bandPriority: 4,
  minZoom: 13,
  maxZoom: 16,
});
const bandCentre = { longitude: -90.05, latitude: 29.15 };
const threeBands = [coastalCell, approachCell, harbourCell];
expect(
  pickChartForView(threeBands, bandCentre, 10)?.archive_id === "coastal-cell",
  `only the coastal band fits z10 (got ${pickChartForView(threeBands, bandCentre, 10)?.archive_id})`,
);
expect(
  pickChartForView(threeBands, bandCentre, 11)?.archive_id === "approach-cell",
  "at the z11 overlap the more detailed band wins on priority",
);
expect(
  pickChartForView(threeBands, bandCentre, 12)?.archive_id === "approach-cell",
  `only the approach band fits z12 (got ${pickChartForView(threeBands, bandCentre, 12)?.archive_id})`,
);
expect(
  pickChartForView(threeBands, bandCentre, 13)?.archive_id === "harbour-cell",
  "at the z13 overlap the harbour band wins on priority",
);
expect(
  pickChartForView(threeBands, bandCentre, 15)?.archive_id === "harbour-cell",
  `only the harbour band fits z15 (got ${pickChartForView(threeBands, bandCentre, 15)?.archive_id})`,
);
expect(
  pickChartForView(threeBands, bandCentre, 8) === null,
  "no band fits z8 — null, never the coarsest chart as a guess",
);
// Two bands fitted and covering the centre: the higher priority wins even with the larger extent.
const wideHarbour = archive("wide-harbour", bounds(-91, 28, -89, 30), {
  band: "harbour",
  bandPriority: 4,
  minZoom: 12,
  maxZoom: 16,
});
const smallCoastal = archive("small-coastal", bounds(-90.1, 29.1, -90.0, 29.2), {
  band: "coastal",
  bandPriority: 2,
  minZoom: 12,
  maxZoom: 16,
});
expect(
  pickChartForView([smallCoastal, wideHarbour], bandCentre, 14)?.archive_id === "wide-harbour",
  "band priority outranks extent when both bands cover the centre",
);
// A null priority ranks below a recorded band.
const unbanded = archive("unbanded", bounds(-90.1, 29.1, -90.0, 29.2));
const bandedWide = archive("banded-wide", bounds(-91, 28, -89, 30), {
  band: "coastal",
  bandPriority: 2,
});
expect(
  pickChartForView([unbanded, bandedWide], bandCentre, 11)?.archive_id === "banded-wide",
  "an archive with no band ranks below one the policy bands",
);
// With no band recorded on either side, the extent ordering is exactly what it always was.
const noBandLarge = archive("no-band-large", bounds(-90.2, 29.0, -89.8, 29.4));
const noBandSmall = archive("no-band-small", bounds(-90.1, 29.1, -90.0, 29.2));
expect(
  pickChartForView([noBandLarge, noBandSmall], bandCentre, 11)?.archive_id === "no-band-small",
  "with no band recorded the smallest extent still wins",
);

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
  // 2-tier MLT underlay wiring: the view-derived selection bumps a trigger for the style effect,
  // which re-plans from the live view and tears its timer/listeners down; the decision is traced
  // (`decideMltBackdrop` + `describeMltBackdrop`) so a rejected candidate names its reason.
  "setUnderlayTrigger(",
  "decideMltBackdrop(input)",
  "describeMltBackdrop(input, decision)",
  "}, [status, display.scheme, stylePreset, underlayTrigger, overlayKey]);",
  // Low-zoom / world-copy guards and the bottom-right zoom buttons.
  "renderWorldCopies: false",
  "map.zoomTo(",
  'aria-label="Zoom in"',
  'aria-label="Zoom out"',
  'className="chart-zoom"',
  'radius="full"',
  "zoomControls &&",
]) {
  if (!chartView.includes(needle)) fail(`ChartView.tsx must provide ${needle}`);
}
if (
  !planModule.includes("pickChartForView,") ||
  !planModule.includes('from "./chartViewSwitch.ts"') ||
  !planModule.includes("viewportCoverageShare,") ||
  !planModule.includes("SUBSTANTIAL_VIEWPORT_SHARE,")
) {
  fail(
    "chartDisplayPlan.ts must fold pickChartForView into Decide (SwitchDecision) — with the same-band coverage hysteresis",
  );
}
for (const needle of ["switchDecision", "blockedBy", "inFlightTarget", "programmaticMove"]) {
  if (!planModule.includes(needle)) {
    fail(`chartDisplayPlan.ts must fold the switch guard ${needle} into SwitchDecision`);
  }
}
// Step 1 keeps the single active archive: one MapLibre chart source, one archive in the style —
// Decide exposes the one "chart" source, the same-band composited cells and the optional coarser
// MLT underlay the plan names (`mlt-backdrop`).  Apply builds the style from the plan's own values.
if (
  !/buildChartStyle\(\s*current,\s*data\.backdrop,\s*data\.coverage,\s*palette,\s*plan\.mltBackdropArchiveId,\s*plan\.stylePreset,\s*plan\.overlays,\s*plan\.compositedCellIds,?\s*\)/.test(
    applyModule,
  )
) {
  fail(
    "chartDisplayApply.ts must build the style from the one active archive, the plan's optional MLT underlay, the plan's S-52 preset, its visible overlays and its composited same-band cells",
  );
}
// The opening zoom is the active coverage row's effective band floor (never the pre-baked header's
// min_zoom / center_zoom of 0 — the z0 opening the sector-ring explosion was seen at).
if (!applyModule.includes("const openingFloor =")) {
  fail("chartDisplayApply.ts must frame an explicit activation at the active coverage band floor");
}
if (!planModule.includes('sources.push("chart")')) {
  fail("chartDisplayPlan.ts must expose exactly one chart source in the plan");
}
// The camera-only tier ops: the incremental add/remove paths must never rebuild the style, and the
// flash trace must be gated off by default.
const inPlaceStarts = [
  "function applyCompositeCellsInPlace(",
  "function applyUnderlayInPlace(",
];
for (const start of inPlaceStarts) {
  const at = applyModule.indexOf(start);
  if (at === -1) {
    fail(`chartDisplayApply.ts must provide ${start}`);
    continue;
  }
  const body = applyModule.slice(at, applyModule.indexOf("\n}\n", at) + 3);
  if (body.includes("setStyle(")) {
    fail(`${start} must not call setStyle — the tier ops are the in-place, no-rebuild path`);
  }
}
for (const needle of [
  "applyCompositeCellsInPlace(map, plan, applied, data, palette)",
  "applyUnderlayInPlace(map, plan, data, palette)",
  "diff.compositeOnly || diff.underlayOnly",
  "tier apply in place",
]) {
  if (!applyModule.includes(needle)) {
    fail(`chartDisplayApply.ts must dispatch the in-place tier ops (${needle})`);
  }
}
const flashTraceModule = read("src/chartFlashTrace.ts");
for (const needle of [
  "export const CHART_FLASH_TRACE_ENABLED = false;",
  "if (!CHART_FLASH_TRACE_ENABLED) return () => {};",
  "export function attachChartFlashTrace(",
  'map.on("style.load", onStyleLoad)',
  'map.on("styledata", onStyleData)',
  'map.on("sourcedata", onSourceData)',
  "planKeyHash(",
]) {
  if (!flashTraceModule.includes(needle)) {
    fail(`chartFlashTrace.ts must provide the gated flash trace (${needle})`);
  }
}
if (/console\./.test(flashTraceModule)) {
  fail("chartFlashTrace.ts must write through logDebug, never console");
}
for (const needle of [
  "attachChartFlashTrace(map, () => ({",
  "detachFlashTrace();",
  "currentMltBackdropArchiveId: appliedRef.current?.mltBackdropArchiveId ?? null,",
]) {
  if (!chartView.includes(needle)) {
    fail(`ChartView.tsx must wire the flash trace and the underlay incumbent (${needle})`);
  }
}
if (!planModule.includes('sources.push("mlt-backdrop")')) {
  fail("chartDisplayPlan.ts must expose the optional mlt-backdrop underlay source in the plan");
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

/* 5 — MLT encoding and the MLT layer group ---------------------------------------- */

// A palette stub built from the role table, so a layer naming a role the token sheet does not
// declare shows up as `undefined` rather than a silent colour.
const palette = Object.fromEntries(
  Object.keys(CHART_TOKEN_ROLES).map((role) => [role, `token:${role}`]),
);

expect(CHART_SOURCE_ID === "chart", 'the chart source id stays "chart"');
const mltEncoding = vectorSourceEncoding({ tile_type: "mlt" });
expect(
  mltEncoding.encoding === "mlt" && Object.keys(mltEncoding).length === 1,
  'an MLT archive\'s source must declare exactly `encoding: "mlt"`',
);
const mvtEncoding = vectorSourceEncoding({ tile_type: "mvt" });
expect(
  !("encoding" in mvtEncoding),
  "an MVT archive must carry no encoding key — the backdrop and converted NOAA charts keep the default",
);

const fullMltArchive = {
  tile_type: "mlt",
  vector_layers: [
    MLT_SOURCE_LAYERS.areas,
    MLT_SOURCE_LAYERS.areaPatterns,
    MLT_SOURCE_LAYERS.lines,
    MLT_SOURCE_LAYERS.pointSymbols,
    MLT_SOURCE_LAYERS.soundings,
    MLT_SOURCE_LAYERS.text,
    MLT_SOURCE_LAYERS.pickAreas,
  ],
};
const mltLayers = mltChartLayers(fullMltArchive, palette);
const mltLayerIds = mltLayers.map((layer) => layer.id);
expect(new Set(mltLayerIds).size === mltLayerIds.length, "MLT layer ids must be unique");
expect(
  mltLayers.every((layer) => layer.source === CHART_SOURCE_ID),
  "every MLT layer must reference the chart source",
);
expect(
  mltLayers.every((layer) => !MLT_EXCLUDED_SOURCE_LAYERS.includes(layer["source-layer"])),
  "no MLT layer may reference `pick_areas` — it duplicates `areas`",
);
expect(
  mltLayers.length === 10,
  `the full seven-layer archive must produce ten layers (got ${mltLayers.length})`,
);
expect(
  CHART_SOUNDING_DOTS_ENABLED === false,
  "chartPreset.ts must keep the sounding placement dots gated off for this pass",
);
expect(
  mltLayerIds.join(",") ===
    "mlt-areas,mlt-depare-depth,mlt-area-patterns,mlt-lines-solid,mlt-lines-dashed,mlt-lines-safety,mlt-point-symbols,mlt-point-symbols-icons,mlt-soundings-label,mlt-text",
  `MLT layer order changed: ${mltLayerIds.join(",")}`,
);
// No sounding placement dot: no circle layer may draw the `soundings` source-layer, while the
// label layer still does — so SOUNDG stays rendered and clickable for the inspect query.
expect(
  !mltLayers.some(
    (layer) => layer.type === "circle" && layer["source-layer"] === MLT_SOURCE_LAYERS.soundings,
  ) &&
    mltLayers.some(
      (layer) =>
        layer.id === "mlt-soundings-label" &&
        layer.type === "symbol" &&
        layer["source-layer"] === MLT_SOURCE_LAYERS.soundings,
    ),
  "mlt-soundings (the placement dot) is gated off; the soundings label still draws the source-layer",
);
const mltTypes = mltLayers.map((layer) => layer.type);
expect(
  mltTypes.indexOf("fill") === 0 && mltTypes.lastIndexOf("fill") < mltTypes.indexOf("line"),
  "MLT paint order: every fill before every line",
);
expect(
  mltTypes.lastIndexOf("line") < mltTypes.indexOf("circle"),
  "MLT paint order: linework before points",
);
expect(
  mltLayerIds.indexOf("mlt-point-symbols-icons") === mltLayerIds.indexOf("mlt-point-symbols") + 1,
  "the sprite layer must sit directly above the circle dots of the same source-layer",
);
expect(
  mltLayerIds.slice(-2).join(",") === "mlt-soundings-label,mlt-text" && mltTypes[mltTypes.length - 1] === "symbol",
  "the two text label layers must stay the last two in the stack",
);
const mltPaints = mltLayers.flatMap((layer) => Object.values(layer.paint ?? {}));
expect(
  mltPaints.every(
    (value) => typeof value === "string" || typeof value === "number" || Array.isArray(value),
  ),
  "MLT paint values are palette tokens, numbers or expressions",
);
expect(
  mltPaints.every((value) => !(typeof value === "string" && value.startsWith("#"))),
  "no MLT layer may carry a raw colour literal (Rule 7)",
);
expect(
  mltPaints
    .filter((value) => typeof value === "string")
    .every((value) => Object.values(palette).includes(value)),
  "every MLT colour string is a ChartPalette role value",
);

/* 5b — the measured color_token table and the expressions it builds ------------------- */

expect(
  Object.keys(CHART_COLOR_TOKEN_ROLES).length >= 13,
  "the colour-token table must carry at least the 13 measured tokens",
);
expect(
  Object.values(CHART_COLOR_TOKEN_ROLES).every((role) => Object.hasOwn(CHART_TOKEN_ROLES, role)) &&
    Object.values(CHART_HALO_TOKEN_ROLES).every((role) => Object.hasOwn(CHART_TOKEN_ROLES, role)),
  "every role a token maps to must be a real --chart-* palette role",
);
for (const [token, role] of [
  ["DEPVS", "water"],
  ["DEPMS", "waterMid"],
  ["LANDA", "land"],
  ["CSTLN", "landEdge"],
  ["DEPCN", "contour"],
  ["CHBLK", "text"],
  ["CHMGD", "area"],
  ["CHBRN", "landEdge"],
  ["TRFCD", "area"],
  ["CHGRD", "contour"],
  ["CHGRF", "waterMid"],
  ["DEPIT", "waterDeep"],
  ["LANDF", "landEdge"],
]) {
  expect(
    CHART_COLOR_TOKEN_ROLES[token] === role,
    `measured token ${token} must map to ${role} (got ${CHART_COLOR_TOKEN_ROLES[token]})`,
  );
}
expect(
  CHART_HALO_TOKEN_ROLES.CHWHT === "haloLight",
  "the one measured halo token (CHWHT) must map to haloLight",
);
expect(roleForColorToken("DEPVS", "text") === "water", "a known token resolves to its role");
expect(
  roleForColorToken("NOPE", "contour") === "contour",
  "an unknown token falls back to the layer-type role",
);
expect(roleForColorToken(undefined, "water") === "water", "an absent token uses the fallback");
let unknownWarnings = 0;
const warn = () => {
  unknownWarnings += 1;
};
expect(
  reportedRoleForColorToken("ZZZZ_UNMEASURED", "text", warn) === "text",
  "an unmeasured token reports the fallback role",
);
reportedRoleForColorToken("ZZZZ_UNMEASURED", "text", warn);
expect(
  unknownWarnings === 1,
  `an unknown token must be reported once, not per observation (got ${unknownWarnings})`,
);
reportedRoleForColorToken("DEPVS", "text", warn);
expect(unknownWarnings === 1, "a known token never warns");
let factWarnings = 0;
const factWarn = () => {
  factWarnings += 1;
};
reportUnknownColorTokens(
  [
    { key: "class", value: "DEPARE" },
    { key: "color_token", value: "ZZZZ_FACTS" },
    { key: "halo_color_token", value: "YYYY_FACTS" },
  ],
  "areas",
  factWarn,
);
reportUnknownColorTokens([{ key: "color_token", value: "ZZZZ_FACTS" }], "areas", factWarn);
expect(
  factWarnings === 2,
  `two unknown tokens (colour + halo), each reported once (got ${factWarnings})`,
);
expect(
  layerFallbackRole("areas") === "water" && layerFallbackRole("lines") === "contour",
  "the per-layer fallback roles",
);
expect(layerFallbackRole("text") === "text" && layerFallbackRole("other") === "text", "text fallback");
expect(
  tokenColorPairs(palette).length === Object.keys(CHART_COLOR_TOKEN_ROLES).length,
  "one pair per token",
);
expect(
  tokenColorPairs(palette).every(([, colour]) => Object.values(palette).includes(colour)),
  "every pair carries a palette value",
);
expect(lineDashFor("dashed") === MLT_DASHED_PATTERN, "the measured dashed value yields the pattern");
expect(lineDashFor("solid") === null, "the measured solid value needs no dasharray");
expect(lineDashFor(undefined) === null && lineDashFor(42) === null, "anything else is a solid line");
expect(clampLineWidth(0.907) === 0.907, "a measured width passes through");
expect(clampLineWidth(99) === MLT_LINE_WIDTH_MAX_PX, "a width above the ceiling is clamped");
expect(clampLineWidth(0.01) === MLT_LINE_WIDTH_MIN_PX, "a width below the floor is clamped");
expect(clampLineWidth(null) > 0 && clampLineWidth("x") > 0, "an unusable width uses the default");
const subsetLayers = mltChartLayers(
  { tile_type: "mlt", vector_layers: [MLT_SOURCE_LAYERS.areas, MLT_SOURCE_LAYERS.lines] },
  palette,
);
expect(
  subsetLayers.length === 5,
  `a two-layer archive must produce five layers (got ${subsetLayers.length})`,
);
expect(
  subsetLayers.every((layer) => ["areas", "lines"].includes(layer["source-layer"])),
  "a layer for a source-layer the archive does not carry must not be emitted",
);
expect(
  mltChartLayers({ tile_type: "mlt", vector_layers: [] }, palette).length === 0,
  "an archive with no source-layers produces no MLT layers",
);

/* 5c — the expressions the layers actually carry ------------------------------------ */

const areasLayer = mltLayers.find((layer) => layer.id === "mlt-areas");
const fillColor = areasLayer.paint["fill-color"];
expect(
  Array.isArray(fillColor) && fillColor[0] === "match" && fillColor[1][1] === "color_token",
  "mlt-areas must paint a match expression over `color_token`",
);
expect(
  fillColor[fillColor.length - 1] === palette.water,
  "the mlt-areas match default must be the layer-type role (water)",
);
const solidLines = mltLayers.find((layer) => layer.id === "mlt-lines-solid");
const dashedLines = mltLayers.find((layer) => layer.id === "mlt-lines-dashed");
const widthJson = JSON.stringify(solidLines.paint["line-width"]);
expect(widthJson.includes("width_px"), "the line width must be a data-driven expression over width_px");
expect(
  widthJson.includes(MLT_LINE_WIDTH_MIN_PX) && widthJson.includes(MLT_LINE_WIDTH_MAX_PX),
  "the line width expression must clamp to the measured floor and ceiling",
);
expect(
  Array.isArray(solidLines.paint["line-color"]) && solidLines.paint["line-color"][0] === "match",
  "line colour must come from the color_token match",
);
expect(!("line-dasharray" in solidLines.paint), "the solid line layer carries no dasharray");
expect(
  JSON.stringify(dashedLines.paint["line-dasharray"]) === JSON.stringify([...MLT_DASHED_PATTERN]),
  "the dashed line layer carries the measured dash pattern",
);
expect(
  JSON.stringify(solidLines.filter).includes('"dash"') &&
    JSON.stringify(dashedLines.filter).includes('"dash"'),
  "the two line layers must split on the measured `dash` property",
);
const textLayer = mltLayers.find((layer) => layer.id === "mlt-text");
expect(
  JSON.stringify(textLayer.layout["text-field"]) === JSON.stringify(["get", "text"]),
  "the text layer renders the measured `text` property",
);
expect(
  JSON.stringify(textLayer.layout["text-font"]) === JSON.stringify(["Noto Sans Regular"]),
  "the text layer must use the embedded font stack",
);
expect(
  JSON.stringify(textLayer.paint["text-color"]).includes("color_token"),
  "the text colour must come from the color_token match",
);
// The halo switch (`CHART_TEXT_HALO_WIDTH`) is 0 for this pass: bare labels in every scheme so
// the ink can be judged against the sea, land and shoal fills without a halo masking it.  No text
// layer carries a `text-halo-*` paint; the measured `halo_color_token` / `halo_width` pairing and
// `haloFor(palette)` stay in the source behind the one switch.
expect(
  CHART_TEXT_HALO_WIDTH === 0 && CHART_TEXT_HALO_ENABLED === false,
  "chartPalette.ts must expose the chart text halo switch at 0 (bare labels) for this pass",
);
expect(
  !("text-halo-color" in textLayer.paint) && !("text-halo-width" in textLayer.paint),
  "mlt-text must paint bare ink — no text-halo-color / text-halo-width while the switch is 0",
);
const soundingsLabel = mltLayers.find((layer) => layer.id === "mlt-soundings-label");
expect(
  !("text-halo-color" in soundingsLabel.paint) && !("text-halo-width" in soundingsLabel.paint),
  "mlt-soundings-label must paint bare ink — no halo paint while the switch is 0",
);
// The sounding numeral is the chart's own depth in the operator's unit, whole and floored; the
// default preset is chart metres — `to-number` also parses a numeric string.
expect(
  JSON.stringify(soundingsLabel.layout["text-field"]) ===
    JSON.stringify(["to-string", ["floor", ["to-number", ["get", "depth"], 0]]]),
  "the default sounding label floors the chart depth to whole metres",
);
expect(
  JSON.stringify(soundingsLabel.filter) ===
    JSON.stringify([">=", ["to-number", ["get", "depth"], -1], 0]),
  "the sounding label admits a numeric depth (number or numeric string) and skips a missing one",
);
expect(
  JSON.stringify(soundingsLabel.layout["text-font"]) === JSON.stringify(["Noto Sans Regular"]),
  "the sounding label uses the embedded font stack",
);
// The unit combinations — one expression builder, never a per-layer conversion: canvas soundings
// are whole and **floored** in both units, and the rounding flag no longer changes the canvas.
const depthValue = ["to-number", ["get", "depth"], 0];
const metresPreset = DEFAULT_CHART_PRESET;
const feetPreset = { ...DEFAULT_CHART_PRESET, sounding: { unit: "ft", round: false } };
const feetRoundedPreset = { ...DEFAULT_CHART_PRESET, sounding: { unit: "ft", round: true } };
const metresRoundedPreset = { ...DEFAULT_CHART_PRESET, sounding: { unit: "m", round: true } };
expect(
  JSON.stringify(depthLabelExpression(metresPreset, depthValue)) ===
    JSON.stringify(["to-string", ["floor", depthValue]]),
  "metres floor to whole metres — no decimal, never rounded up",
);
expect(
  JSON.stringify(depthLabelExpression(feetPreset, depthValue)) ===
    JSON.stringify(["to-string", ["floor", ["/", depthValue, METRES_PER_FOOT]]]),
  "feet convert through the exact 0.3048 factor and floor to whole feet",
);
expect(
  JSON.stringify(depthLabelExpression(metresRoundedPreset, depthValue)) ===
    JSON.stringify(depthLabelExpression(metresPreset, depthValue)) &&
    JSON.stringify(depthLabelExpression(feetRoundedPreset, depthValue)) ===
      JSON.stringify(depthLabelExpression(feetPreset, depthValue)),
  "round_soundings no longer changes the canvas label — both modes are whole floored units",
);
// The readouts keep the operator's rounding, so the switch still does something real.
expect(
  formatSoundingDepth(19.9, { unit: "m", round: false }) === "19.9 m" &&
    formatSoundingDepth(19.9, { unit: "m", round: true }) === "20 m",
  "round_soundings still governs the numeric readouts (formatSoundingDepth)",
);
// A tiny evaluator for the subset of the style-spec the depth expressions use, so the checks
// below are about the numbers the canvas actually prints, not about the JSON shape alone.
function evaluateDepthExpression(expression, feature, scope = {}) {
  if (expression === null || expression === undefined) return null;
  if (typeof expression === "number" || typeof expression === "string") return expression;
  const [op, ...args] = expression;
  const value = (arg) => evaluateDepthExpression(arg, feature, scope);
  switch (op) {
    case "get":
      return Object.hasOwn(feature, args[0]) ? feature[args[0]] : null;
    case "to-number": {
      const raw = value(args[0]);
      if (typeof raw === "number" && Number.isFinite(raw)) return raw;
      if (typeof raw === "string" && raw.trim() !== "" && Number.isFinite(Number(raw))) {
        return Number(raw);
      }
      return args.length > 1 ? value(args[1]) : 0;
    }
    case "floor":
      return Math.floor(value(args[0]));
    case "round":
      return Math.round(value(args[0]));
    case "/":
      return value(args[0]) / value(args[1]);
    case "*":
      return value(args[0]) * value(args[1]);
    case "to-string":
      return String(value(args[0]));
    case ">=":
      return value(args[0]) >= value(args[1]);
    case "==":
      return value(args[0]) === value(args[1]);
    case "typeof":
      return typeof value(args[0]);
    case "concat":
      return args.map((arg) => String(value(arg))).join("");
    case "slice": {
      const raw = value(args[0]);
      const start = value(args[1]);
      return args.length > 2 ? raw.slice(start, value(args[2])) : raw.slice(start);
    }
    case "let": {
      const inner = { ...scope };
      for (let index = 0; index + 1 < args.length; index += 2) {
        inner[args[index]] = evaluateDepthExpression(args[index + 1], feature, inner);
      }
      return evaluateDepthExpression(args[args.length - 1], feature, inner);
    }
    case "var":
      return Object.hasOwn(scope, args[0]) ? scope[args[0]] : null;
    case "case": {
      for (let index = 0; index + 1 < args.length; index += 2) {
        if (value(args[index])) return value(args[index + 1]);
      }
      return value(args[args.length - 1]);
    }
    default:
      throw new Error(`unsupported depth expression operator ${op}`);
  }
}
const soundingLabelText = (preset, feature) =>
  evaluateDepthExpression(
    mltChartLayers(fullMltArchive, palette, { preset })
      .find((layer) => layer.id === "mlt-soundings-label").layout["text-field"],
    feature,
  );
const soundingAdmitted = (feature) =>
  evaluateDepthExpression(usableDepthFilter(["get", "depth"]), feature);
expect(
  soundingLabelText(metresPreset, { depth: 19.9 }) === "19" &&
    soundingLabelText(metresPreset, { depth: 19 }) === "19" &&
    soundingLabelText(metresPreset, { depth: 0.4 }) === "0",
  "metres print the nearest smaller whole metre — 19.9 → 19 (never 20), 0.4 → 0 (never dropped)",
);
expect(
  soundingLabelText(feetPreset, { depth: 19.9 }) === "65" &&
    soundingLabelText(feetPreset, { depth: 6.1 }) === "20",
  "feet floor the exact 0.3048 conversion — 19.9 m → 65 ft, 6.1 m → 20 ft (never 20.01 → 21)",
);
expect(
  soundingLabelText(metresPreset, { depth: "19.9" }) === "19",
  "a numeric string still parses and floors — a valid sounding is never dropped by its type",
);
expect(
  soundingAdmitted({ depth: 19.9 }) &&
    soundingAdmitted({ depth: "19.3" }) &&
    soundingAdmitted({ depth: 0 }),
  "the depth filter admits a numeric depth (number, numeric string, zero)",
);
expect(
  !soundingAdmitted({}) &&
    !soundingAdmitted({ depth: null }) &&
    !soundingAdmitted({ depth: "abc" }) &&
    !soundingAdmitted({ depth: -0.4 }),
  "a missing, null, non-numeric or negative (drying) depth is excluded before floor — never a 0 or -1 label",
);
const feetLayers = mltChartLayers(fullMltArchive, palette, { preset: feetPreset });
const feetLabel = feetLayers.find((layer) => layer.id === "mlt-soundings-label");
expect(
  JSON.stringify(feetLabel.layout["text-field"]).includes("0.3048"),
  "an ft preset converts the MLT sounding label on the canvas (0.3048 m per foot)",
);
expect(
  JSON.stringify(depthLabelExpression(metresPreset, depthValue)) !==
    JSON.stringify(depthLabelExpression(feetPreset, depthValue)),
  "a unit change alters the label expression — it must rebuild the style",
);
expect(
  JSON.stringify(usableDepthFilter(["get", "depth"])) ===
    JSON.stringify([">=", ["to-number", ["get", "depth"], DEPTH_VALUE_MISSING], 0]),
  "the depth filter excludes a missing, null or non-numeric attribute (sentinel -1)",
);
expect(
  JSON.stringify(soundingsLabel.layout["text-field"]) ===
    JSON.stringify(depthLabelExpression(DEFAULT_CHART_PRESET, depthValue)),
  "the MLT sounding label is built by depthLabelExpression from the preset",
);
// A unit or rounding change reaches the plan key, so the style rebuilds the labels.
expect(
  stylePresetKey(feetPreset) !== stylePresetKey(metresPreset) &&
    stylePresetKey(feetRoundedPreset) !== stylePresetKey(feetPreset) &&
    stylePresetKey(metresRoundedPreset) !== stylePresetKey(metresPreset),
  "the preset key carries the sounding unit and the rounding flag",
);
expect(
  mltChartLayers({ tile_type: "mlt", vector_layers: ["soundings"] }, palette).every(
    (layer) => layer["source-layer"] === "soundings",
  ),
  "an archive without `text` emits no text layer",
)

/* 6b — charted text speaks the operator's depth unit too ------------------------------- */

// The OpenWaters cells bake dredged-area depths into `text` as `6.9m` / `11.8m`.  With
// `units_depth: ft` the canvas must not print `6.9m` beside a status bar reading `Soundings ft`.
const chartTextValue = ["get", "text"];
const chartTextLabel = (preset, text) =>
  evaluateDepthExpression(
    mltChartLayers(fullMltArchive, palette, { preset })
      .find((layer) => layer.id === "mlt-text").layout["text-field"],
    { text },
  );
expect(
  JSON.stringify(depthTextLabelExpression(metresPreset, chartTextValue)) ===
    JSON.stringify(chartTextValue),
  "in metres the text layer keeps the archive's own label — the default style is unchanged",
)
expect(
  JSON.stringify(mltChartLayers(fullMltArchive, palette, { preset: metresPreset })
    .find((layer) => layer.id === "mlt-text").layout["text-field"]) ===
    JSON.stringify(["get", "text"]),
  "the default (metres) mlt-text layer still renders the measured `text` property verbatim",
)
expect(
  chartTextLabel(metresPreset, "6.9m") === "6.9m" &&
    chartTextLabel(feetPreset, "6.9m") === "22 ft" &&
    chartTextLabel(feetPreset, "11.8m") === "38 ft",
  "in feet a `<number>m` chart label converts through 0.3048 m per foot and keeps the unit suffix",
)
expect(
  chartTextLabel(feetPreset, "mud") === "mud" &&
    chartTextLabel(feetPreset, "0.85") === "0.85" &&
    chartTextLabel(feetPreset, "clr 41.4") === "clr 41.4" &&
    chartTextLabel(feetPreset, "Bar Channel - MI.") === "Bar Channel - MI." &&
    chartTextLabel(feetPreset, "m") === "m" &&
    chartTextLabel(feetPreset, null) === null,
  "every other charted label passes through untouched (fail-open, never a guessed unit)",
);

/* 7 — chart text layout (measured halign / valign / loff) ----------------------------- */

expect(
  textAnchorFor("center", "middle") === "center" &&
    textAnchorFor("left", "middle") === "left" &&
    textAnchorFor("right", "middle") === "right",
  "halign maps to the horizontal anchors",
);
expect(
  textAnchorFor("center", "top") === "top" && textAnchorFor("center", "bottom") === "bottom",
  "valign maps to the vertical anchors",
);
expect(
  textAnchorFor("left", "top") === "top-left" &&
    textAnchorFor("right", "top") === "top-right" &&
    textAnchorFor("left", "bottom") === "bottom-left" &&
    textAnchorFor("right", "bottom") === "bottom-right",
  "the four corner anchors combine both axes",
);
expect(
  textAnchorFor(undefined, undefined) === "center" &&
    textAnchorFor("bogus", "bogus") === "center" &&
    textAnchorFor(7, null) === "center",
  "a missing or unknown halign/valign falls back to center",
);
const anchorExpr = textAnchorExpression();
expect(
  JSON.stringify(anchorExpr).includes('"valign"') && JSON.stringify(anchorExpr).includes('"halign"'),
  "the text-anchor expression must read both measured properties",
);
expect(
  JSON.stringify(anchorExpr).includes('"top-left"') &&
    JSON.stringify(anchorExpr).includes('"bottom-right"'),
  "the text-anchor expression must carry the corner anchors",
);

expect(
  JSON.stringify(parseLabelOffset("2,0")) === JSON.stringify([2, 0]),
  'loff "2,0" parses to [2, 0]',
);
expect(
  JSON.stringify(parseLabelOffset(" -1 , 1 ")) === JSON.stringify([-1, 1]),
  "a loff with spaces and negatives parses",
);
expect(
  JSON.stringify(parseLabelOffset(` ${MLT_LABEL_OFFSET_BOUND + 10},0`)) ===
    JSON.stringify([MLT_LABEL_OFFSET_BOUND, 0]),
  "a loff beyond the bound is clamped, not trusted",
);
for (const bad of [undefined, null, "", "1", "1,2,3", "a,b", "1,NaN", "1e999,0"]) {
  expect(
    JSON.stringify(parseLabelOffset(bad)) === JSON.stringify([0, 0]),
    `a malformed loff (${String(bad)}) must answer [0, 0]`,
  );
}
const loffKeys = Object.keys(MLT_LABEL_OFFSETS).sort().join(",");
expect(
  loffKeys === "-1,1,0,-1,0,1,1,0,1,1,2,0",
  `the six measured loff values must be the table (got ${loffKeys})`,
);
expect(
  Object.entries(MLT_LABEL_OFFSETS).every(
    ([raw, pair]) => JSON.stringify(parseLabelOffset(raw)) === JSON.stringify(pair),
  ),
  "every offset in the table must come from the bounded parser",
);
const offsetExpr = textOffsetExpression();
expect(
  Array.isArray(offsetExpr) &&
    offsetExpr[0] === "match" &&
    offsetExpr[1][1] === "loff" &&
    JSON.stringify(offsetExpr).includes('"literal"'),
  "the text-offset expression must be a match over the measured loff table",
);
expect(
  JSON.stringify(offsetExpr[offsetExpr.length - 1]) === JSON.stringify(["literal", [0, 0]]),
  "an unmeasured loff must default to [0, 0]",
);

const textLayout = textLayer.layout;
expect(
  JSON.stringify(textLayout["text-anchor"]) === JSON.stringify(textAnchorExpression()),
  "mlt-text must carry the data-driven text-anchor expression",
);
expect(
  JSON.stringify(textLayout["text-offset"]) === JSON.stringify(textOffsetExpression()),
  "mlt-text must carry the data-driven text-offset expression",
);
expect(
  typeof textLayout["text-line-height"] === "number" &&
    textLayout["text-line-height"] > 1 &&
    textLayout["text-line-height"] <= 1.3,
  "mlt-text needs a compact multi-line height",
);
expect(
  typeof textLayout["text-padding"] === "number" && textLayout["text-padding"] >= 2,
  "mlt-text needs collision padding so neighbouring labels do not touch",
);
expect(
  textLayout["text-allow-overlap"] === false && textLayout["text-ignore-placement"] === false,
  "mlt-text must declutter (allow-overlap/ignore-placement off) instead of stacking labels",
);
const soundingsIndex = mltLayers.findIndex((layer) => layer.id === "mlt-soundings-label");
const textIndex = mltLayers.findIndex((layer) => layer.id === "mlt-text");
expect(
  soundingsIndex >= 0 && soundingsIndex < textIndex,
  "the soundings label layer must be placed before the text layer so numerals win collisions",
);

/* 7b — the MLT label zoom guard (the "Devils Island at low zoom" regression) ----------- */

// A pre-baked archive's header says min_zoom 0 and its low-zoom tiles carry generalised labels
// (US5FOCCA bakes one "Devils Island" text feature into every tile z0–z11), so an unguarded
// `mlt-text` draws that label at every zoom.  Every MLT symbol layer must carry an explicit floor.
expect(
  MLT_DETAIL_MIN_ZOOM_DEFAULT > 0 && MLT_SOUNDINGS_LABEL_MIN_ZOOM > 0,
  "the MLT detail zoom floors must be positive (a 0 floor is the bug)",
);
// The opening "sector ring" explosion (z0.6): a pre-baked MLT archive serves its whole cell's
// detail in the z0 tile with a header min_zoom of 0, so EVERY layer of the group — fills,
// linework, marks and labels — must carry the detail floor as its minzoom.
const unguarded = mltLayers.filter(
  (layer) =>
    !(typeof layer.minzoom === "number" && Number.isFinite(layer.minzoom) && layer.minzoom >= 1),
);
expect(
  unguarded.length === 0,
  `every MLT layer must carry an explicit minzoom >= 1 (unguarded: ${unguarded
    .map((layer) => layer.id)
    .join(",")})`,
);
expect(
  mltLayers
    .filter((layer) => layer.id !== "mlt-soundings-label")
    .every((layer) => layer.minzoom === MLT_DETAIL_MIN_ZOOM_DEFAULT),
  `with no coverage floor every MLT layer but the soundings label carries the default ${MLT_DETAIL_MIN_ZOOM_DEFAULT}`,
);
expect(
  mltLayers
    .filter((layer) => layer["source-layer"] === MLT_SOURCE_LAYERS.soundings)
    .every((layer) => layer.minzoom === MLT_SOUNDINGS_LABEL_MIN_ZOOM),
  "every soundings layer carries the soundings floor (the label is the only one now the dot is gated off)",
);
expect(
  textLayer.minzoom === MLT_DETAIL_MIN_ZOOM_DEFAULT,
  `with no coverage floor mlt-text falls back to the default ${MLT_DETAIL_MIN_ZOOM_DEFAULT} (got ${textLayer.minzoom})`,
);
expect(
  soundingsLabel.minzoom === MLT_SOUNDINGS_LABEL_MIN_ZOOM,
  `with no coverage floor the soundings label keeps its ${MLT_SOUNDINGS_LABEL_MIN_ZOOM} floor`,
);
const z16Archive = { tile_type: "mlt", vector_layers: [...fullMltArchive.vector_layers], min_zoom: 0, max_zoom: 16 };
const harbourFloors = mltChartLayers(z16Archive, palette, { detailMinZoom: 13 });
expect(
  harbourFloors.every((layer) => layer.minzoom === 13),
  "every MLT layer must follow the coverage floor (harbour 13)",
);
expect(
  harbourFloors.find((layer) => layer.id === "mlt-text").minzoom === 13,
  "mlt-text must follow the coverage floor (harbour 13)",
);
expect(
  harbourFloors.find((layer) => layer.id === "mlt-soundings-label").minzoom === 13,
  "the soundings label must never sit below the coverage floor",
);
const coastalFloors = mltChartLayers(z16Archive, palette, { detailMinZoom: 9 });
expect(
  coastalFloors.find((layer) => layer.id === "mlt-text").minzoom === 9,
  "mlt-text must follow a lower coverage floor (coastal 9)",
);
expect(
  coastalFloors
    .filter((layer) => layer.id !== "mlt-soundings-label")
    .every((layer) => layer.minzoom === 9),
  "every layer but the soundings label follows the lower coverage floor (coastal 9)",
);
expect(
  coastalFloors.find((layer) => layer.id === "mlt-soundings") === undefined &&
    coastalFloors.find((layer) => layer.id === "mlt-soundings-label").minzoom ===
      MLT_SOUNDINGS_LABEL_MIN_ZOOM,
  "the soundings dot stays gated off and the label keeps its own floor when the band floor is lower",
);
const shortArchive = { tile_type: "mlt", vector_layers: [...fullMltArchive.vector_layers], min_zoom: 0, max_zoom: 9 };
expect(
  mltChartLayers(shortArchive, palette, { detailMinZoom: 13 }).find((layer) => layer.id === "mlt-text")
    .minzoom === 9,
  "a floor above the archive's ceiling is clamped to that ceiling — the label still shows",
);
expect(
  mltDetailMinZoom({ min_zoom: 0, max_zoom: 16 }, null) === MLT_DETAIL_MIN_ZOOM_DEFAULT &&
    mltDetailMinZoom({ min_zoom: 0, max_zoom: 16 }, Number.NaN) === MLT_DETAIL_MIN_ZOOM_DEFAULT &&
    mltDetailMinZoom({ min_zoom: 0, max_zoom: 16 }, 0) === MLT_DETAIL_MIN_ZOOM_DEFAULT &&
    mltDetailMinZoom({ min_zoom: 0, max_zoom: 16 }, -3) === MLT_DETAIL_MIN_ZOOM_DEFAULT,
  "a missing, zero or negative floor falls back to the default",
);
expect(
  mltDetailMinZoom({}, 12) === 12 && mltDetailMinZoom({ min_zoom: 9, max_zoom: 15 }, 12) === 12,
  "a fixture without zoom fields still produces a usable floor",
);

/* 7d — the 2-tier MLT underlay layer group (mlt-backdrop-*, source mlt-backdrop) ------ */

const underlayLayers = mltChartLayers(
  { vector_layers: [...MLT_DRAWN_SOURCE_LAYERS], min_zoom: 9, max_zoom: 12 },
  palette,
  {
    detailMinZoom: 9,
    sourceId: MLT_BACKDROP_SOURCE_ID,
    idPrefix: MLT_BACKDROP_LAYER_PREFIX,
    underlay: true,
  },
);
const underlayIds = underlayLayers.map((layer) => layer.id);
expect(
  MLT_BACKDROP_SOURCE_ID === "mlt-backdrop" && MLT_BACKDROP_LAYER_PREFIX === "mlt-backdrop-",
  'the underlay source/layer ids are namespaced "mlt-backdrop"',
);
expect(
  underlayLayers.length === 10 && underlayLayers.every((layer) => layer.source === MLT_BACKDROP_SOURCE_ID),
  "the underlay group references its own source — never the foreground `chart` source",
);
expect(
  underlayIds.every((id) => id.startsWith(MLT_BACKDROP_LAYER_PREFIX)),
  "every underlay layer id carries the mlt-backdrop- prefix",
);
expect(
  underlayIds.every((id) => !mltLayerIds.includes(id)) &&
    JSON.stringify(underlayIds) === JSON.stringify(mltLayerIds.map((id) => `mlt-backdrop-${id.slice(4)}`)),
  "the underlay layer ids mirror the foreground ids with the prefix and never collide with them",
);
expect(
  new Set([...mltLayerIds, ...underlayIds]).size === mltLayerIds.length + underlayIds.length,
  "one layer id set across both tiers — no duplicates",
);
expect(
  underlayLayers.every((layer) => !MLT_EXCLUDED_SOURCE_LAYERS.includes(layer["source-layer"])),
  "the underlay group never draws `pick_areas` either",
);
const underlayText = underlayLayers.find((layer) => layer.id === "mlt-backdrop-text");
const underlaySoundingsLabel = underlayLayers.find(
  (layer) => layer.id === "mlt-backdrop-soundings-label",
);
expect(
  underlayText.minzoom === 9 && underlaySoundingsLabel.minzoom === MLT_SOUNDINGS_LABEL_MIN_ZOOM,
  `the underlay label zoom guards stay active (text ${underlayText.minzoom}, soundings ${underlaySoundingsLabel.minzoom})`,
);
expect(
  underlayLayers
    .filter(
      (layer) =>
        layer.id !== "mlt-backdrop-soundings" &&
        layer.id !== "mlt-backdrop-soundings-label",
    )
    .every((layer) => layer.minzoom === 9),
  "every underlay layer but the soundings pair carries the backdrop's detail floor (9)",
);
expect(
  underlayText.minzoom >= 1 && underlaySoundingsLabel.minzoom >= 1,
  "an underlay label layer must never carry a zero zoom floor",
);
const underlayAreas = underlayLayers.find((layer) => layer.id === "mlt-backdrop-areas");
expect(
  underlayAreas.paint["fill-opacity"] === MLT_UNDERLAY_OPACITY.fill &&
    !("fill-opacity" in areasLayer.paint),
  "the underlay fills are muted while the active chart's fills stay opaque",
);
const underlayLines = underlayLayers.find((layer) => layer.id === "mlt-backdrop-lines-solid");
expect(
  underlayLines.paint["line-opacity"] === MLT_UNDERLAY_OPACITY.line &&
    underlayLines.paint["line-opacity"] < solidLines.paint["line-opacity"],
  "the underlay linework is muted below the active linework",
);
expect(
  underlayText.paint["text-opacity"] === MLT_UNDERLAY_OPACITY.text &&
    underlayText.paint["text-opacity"] < 1,
  "the underlay labels are muted but still drawn",
);
const underlayPaints = underlayLayers.flatMap((layer) => Object.values(layer.paint ?? {}));
expect(
  underlayPaints.every((value) => !(typeof value === "string" && value.startsWith("#"))),
  "no underlay layer may carry a raw colour literal (Rule 7)",
);
expect(
  underlayPaints
    .filter((value) => typeof value === "string")
    .every((value) => Object.values(palette).includes(value)),
  "every underlay colour is a ChartPalette role value — no second palette",
);
expect(
  MLT_DRAWN_SOURCE_LAYERS.length === 6 &&
    MLT_DRAWN_SOURCE_LAYERS.every((layer) => layer !== MLT_SOURCE_LAYERS.pickAreas),
  "the underlay vocabulary is the six drawn tile57 source-layers",
);

/* 7c — MLT point_symbols → the existing sprite atlas (Slice 4) ------------------------- */

const spriteManifest = JSON.parse(read("src/assets/symbols/sprite-manifest.json"));
const atlasIds = new Set((spriteManifest.symbols ?? []).map((sprite) => sprite.symbol_id));
expect(atlasIds.size === 52, `the sprite atlas is 52 core sprites (got ${atlasIds.size})`);
const mappedNames = Object.keys(MLT_SYMBOL_SPRITES);
expect(mappedNames.length === 22, `22 measured symbol_names map 1:1 (got ${mappedNames.length})`);
expect(mappedNames.every((name) => !name.includes(",")), "no mapped symbol_name may be comma-joined");
expect(mappedNames.every((name) => /^[A-Z0-9]+$/.test(name)), "every mapped key is an uppercase tile57 id");
const missingSprites = Object.entries(MLT_SYMBOL_SPRITES).filter(([, sprite]) => !atlasIds.has(sprite));
expect(
  missingSprites.length === 0,
  `every mapped sprite must exist in the atlas (not found: ${missingSprites.map(([n, s]) => `${n}→${s}`).join(",")})`,
);
expect(atlasIds.has(MLT_SYMBOL_ICON_DEFAULT), "the icon match default must be a registered sprite");
expect(
  MLT_SUPPRESSED_SYMBOLS.join(",") === "LNDARE01,INFORM01,BCNSTK02",
  "the measured anchors and the duplicate stake-beacon record are the suppressed set",
);
expect(
  MLT_SUPPRESSED_SYMBOLS.every((name) => !(name in MLT_SYMBOL_SPRITES)),
  "a suppressed anchor must never also be mapped to a sprite",
);
expect(
  isSuppressedPointSymbol("INFORM01") && !isSuppressedPointSymbol("BCNLAT21"),
  "suppression is exact",
);
for (const [name, sprite] of [
  ["BCNLAT21", "beacon_lat_starboard_stake"],
  ["BCNLAT22", "beacon_lat_port_stake"],
  ["BOYCAN11", "buoy_lat_port_can"],
  ["LIGHTS11", "light_red"],
  ["LIGHTS12", "light_green"],
  ["WRECKS05", "wreck_dangerous"],
  ["OBSTRN11", "obstruction_wellhead"],
  ["DAYTRI01", "daymark"],
  ["PILPNT02", "pilot_boarding"],
]) {
  expect(MLT_SYMBOL_SPRITES[name] === sprite, `${name} must map to ${sprite}`);
}
expect(spriteForPointSymbol("BCNLAT21") === "beacon_lat_starboard_stake", "a mapped name resolves");
expect(spriteForPointSymbol("LNDARE01") === null, "a suppressed anchor resolves to no sprite");
expect(spriteForPointSymbol("SAFCON01,SAFCON68") === null, "the comma-joined SAFCON pair has no sprite");
expect(
  spriteForPointSymbol("BCNSTK02") === null && isSuppressedPointSymbol("BCNSTK02"),
  "the duplicate stake-beacon BCNSTK02 has no sprite and is suppressed from the dots",
);
expect(
  spriteForPointSymbol("NOPE") === null && spriteForPointSymbol(undefined) === null,
  "an unknown or absent symbol_name answers null",
);
expect(
  spriteForPointSymbol("WRECKS05,SAFCON68") === "wreck_dangerous",
  "a comma-joined value resolves through its mapped part",
);
expect(
  JSON.stringify(splitSymbolNames("SAFCON01,SAFCON68")) === JSON.stringify(["SAFCON01", "SAFCON68"]),
  "a comma-joined symbol_name splits into its ids",
);
expect(
  JSON.stringify(splitSymbolNames(" WRECKS05 , SAFCON68 ")) ===
    JSON.stringify(["WRECKS05", "SAFCON68"]),
  "the split parts are trimmed",
);
expect(
  splitSymbolNames("").length === 0 &&
    splitSymbolNames(null).length === 0 &&
    splitSymbolNames(7).length === 0,
  "an empty or non-string symbol_name answers an empty list",
);
expect(
  JSON.stringify(circleExcludedSymbolNames()) ===
    JSON.stringify([...mappedNames, ...MLT_SUPPRESSED_SYMBOLS].sort()),
  "the circle exclusion is mapped ∪ suppressed",
);
expect(
  JSON.stringify(mappedSymbolNames()) === JSON.stringify(mappedNames),
  "the icon filter names are exactly the table keys",
);

const iconLayer = mltLayers.find((layer) => layer.id === "mlt-point-symbols-icons");
const dotLayer = mltLayers.find((layer) => layer.id === "mlt-point-symbols");
expect(
  iconLayer !== undefined && iconLayer.type === "symbol" && iconLayer["source-layer"] === "point_symbols",
  "mlt-point-symbols-icons must be a symbol layer over point_symbols",
);
expect(
  JSON.stringify(iconLayer.layout["icon-image"]) === JSON.stringify(pointSymbolIconExpression()),
  "the icon layer must carry the measured symbol_name match expression",
);
const iconExprJson = JSON.stringify(pointSymbolIconExpression());
expect(
  iconExprJson.includes('"match"') && mappedNames.every((name) => iconExprJson.includes(`"${name}"`)),
  "the icon match must name every mapped symbol_name",
);
expect(
  iconExprJson.endsWith(`"${MLT_SYMBOL_ICON_DEFAULT}" ]]`) ||
    iconExprJson.includes(`,"${MLT_SYMBOL_ICON_DEFAULT}"]`),
  "the icon match must fall back to a registered sprite",
);
expect(
  JSON.stringify(iconLayer.filter) === JSON.stringify(pointSymbolIconFilter()),
  "only mapped symbol_names may draw a sprite",
);
expect(
  JSON.stringify(dotLayer.filter) === JSON.stringify(pointSymbolCircleFilter()),
  "the dot layer must carry the circle filter",
);
const dotFilterJson = JSON.stringify(dotLayer.filter);
expect(
  dotFilterJson.includes('"!"') && dotFilterJson.includes("LNDARE01") && dotFilterJson.includes("INFORM01"),
  "the suppressed anchors must be excluded from the dots too",
);
expect(
  dotFilterJson.includes("BCNSTK02"),
  "the duplicate stake-beacon record must be excluded from the placeholder dots",
);
expect(
  !dotFilterJson.includes("WRECKS01") && !dotFilterJson.includes("MORFAC03"),
  "the standalone mixed names must NOT be excluded from the dots — they keep the neutral mark",
);
expect(
  circleExcludedSymbolNames().includes("BCNSTK02") &&
    !circleExcludedSymbolNames().includes("LIGHTS13"),
  "BCNSTK02 is suppressed; LIGHTS13 is neither mapped nor suppressed",
);
expect(
  dotLayer.paint["circle-color"] === palette.contour &&
    dotLayer.paint["circle-color"] !== palette.navaid,
  "the placeholder dot must be the neutral contour grey — never the CHYLW navaid yellow",
);
expect(
  JSON.stringify(dotLayer.paint["circle-radius"]).includes("1.4"),
  "the placeholder dot stays smaller than the sprites it sits under",
);
const daymarkSvg = read("src/assets/symbols/svg/daymark.svg");
expect(
  !daymarkSvg.includes("chart-navaid") && daymarkSvg.includes("chart-text"),
  "the daymark sprite must use chart ink (Chart No. 1), not the CHYLW navaid yellow",
);
expect(
  iconLayer.layout["icon-anchor"] === "center" &&
    iconLayer.layout["icon-allow-overlap"] === true &&
    iconLayer.layout["icon-ignore-placement"] === true,
  "the sprite layer must follow the MVT sprite conventions",
);
expect(
  !JSON.stringify(iconLayer.layout["icon-size"]).includes("scale") &&
    !JSON.stringify(dotLayer.paint).includes("scale"),
  "point_symbols.scale (a measured constant) must never drive icon-size or circle-radius",
);
expect(
  iconLayer.minzoom === MLT_DETAIL_MIN_ZOOM_DEFAULT &&
    dotLayer.minzoom === MLT_DETAIL_MIN_ZOOM_DEFAULT,
  "the sprite + dot layers carry the detail floor — an unguarded mark drew ~16k icons at the opening zoom",
);

/* 8 — brightness paint coalescing (one requestAnimationFrame per burst) ---------------- */

for (const needle of [
  "if (paintFrameRef.current !== 0) return;",
  "paintFrameRef.current = requestAnimationFrame(",
  "paintRef.current = () => {",
  "}, [display.brightness, display.scheme]);",
  "cancelAnimationFrame(paintFrameRef.current);",
  "const currentDisplay = displayRef.current;",
  "const currentStatus = statusRef.current;",
]) {
  if (!chartView.includes(needle)) {
    fail(`ChartView.tsx must coalesce brightness paint updates: missing ${needle}`);
  }
}
// The Full-brightness bailout stays instant and untouched by the coalescing.
for (const needle of ['if (event.code !== "KeyB") return;', "withScheme(current.scheme, BRIGHTNESS_MAX)"]) {
  if (!chartView.includes(needle)) fail(`ChartView.tsx must keep the Alt+Shift+B bailout (${needle})`);
}

// The style wires the helper rather than hardcoding the encoding: one per-archive helper, so a
// global `encoding: "mlt"` cannot appear by accident.
const styleModule = read("src/chartStyle.ts");
// The chart label halo is one switch in chartPalette.ts, read by both style builders — the MVT
// (S-57) depth labels and overlay labels here, and the MLT text / sounding labels in chartMltStyle.
const mltStyleModule = read("src/chartMltStyle.ts");
expect(
  styleModule.includes("CHART_TEXT_HALO_ENABLED"),
  "chartStyle.ts must gate its text halos on CHART_TEXT_HALO_ENABLED",
);
expect(
  mltStyleModule.includes("CHART_TEXT_HALO_ENABLED"),
  "chartMltStyle.ts must gate its text halos on CHART_TEXT_HALO_ENABLED",
);
// The sounding placement dots are one switch in chartPreset.ts, read by both style builders.
expect(
  mltStyleModule.includes("CHART_SOUNDING_DOTS_ENABLED") &&
    styleModule.includes("CHART_SOUNDING_DOTS_ENABLED"),
  "both style builders must gate the sounding placement dot on CHART_SOUNDING_DOTS_ENABLED",
);
// chartStyle.ts cannot be imported by a gate, so the S-57 dot is checked by shape: the one
// `id: "soundg"` circle must sit right behind the CHART_SOUNDING_DOTS_ENABLED conditional.
const soundgDotIndex = styleModule.indexOf('id: "soundg"');
expect(
  soundgDotIndex > 0 &&
    styleModule.lastIndexOf("...(CHART_SOUNDING_DOTS_ENABLED", soundgDotIndex) > soundgDotIndex - 400,
  "the S-57 sounding circle must sit inside the CHART_SOUNDING_DOTS_ENABLED conditional, never paint unconditionally",
);
// No chart text layer may carry an unconditional halo: the S-57 depth labels, the overlay label
// layer and the MLT text / soundings labels all sit behind the one switch.
expect(
  !/"text-color": palette\.text, "text-halo-color"/.test(styleModule) &&
    !/"text-color": palette\[adapter\.labelRole\],\s*"text-halo-color"/.test(styleModule) &&
    !/"text-color": palette\.text,\s*\n\s*"text-halo-color"/.test(styleModule),
  "chartStyle.ts must not paint an unconditional text halo — every halo paint is behind CHART_TEXT_HALO_ENABLED",
);
expect(
  !/"text-color": palette\.text,\s*\n\s*"text-halo-color"/.test(mltStyleModule),
  "chartMltStyle.ts must not paint an unconditional text halo — every halo paint is behind CHART_TEXT_HALO_ENABLED",
);
expect(
  styleModule.includes("mltChartLayers(archive, palette, { detailMinZoom, preset })"),
  "chartStyle.ts must build the MLT layer group through mltChartLayers (with the detail floor and the S-52 preset)",
);
expect(
  styleModule.includes("vectorSourceEncoding(archive)"),
  "chartStyle.ts must spread the per-archive encoding onto the chart source",
);
expect(
  styleModule.includes("vectorSourceEncoding(backdrop)"),
  "chartStyle.ts must spread the per-archive encoding onto the backdrop source too",
);
expect(
  !styleModule.includes('encoding: "mlt"'),
  'chartStyle.ts must not hardcode `encoding: "mlt"` — it comes from vectorSourceEncoding only',
);
// The MLT label zoom guard: the style passes the band floor from the coverage rows (never the
// header's 0), so a low-zoom label baked into a pre-baked archive cannot draw at every zoom.
expect(
  styleModule.includes("effectiveFloorFor(chart, coverage)"),
  "chartStyle.ts must derive the label floor from the active archive's coverage row",
);
expect(
  styleModule.includes("row.min_zoom"),
  "the label floor must be ChartCoverage.min_zoom (the effective band floor)",
);
// MVT isolation: the S-57 chart keeps its own sprite specs and never reaches the MLT symbol table.
expect(
  !styleModule.includes("pointSymbolIconExpression") && !styleModule.includes("chartMltSymbols"),
  "the MVT path must not use the MLT point-symbol mapping",
);
expect(
  (styleModule.match(/chartSymbolLayer\(/g) ?? []).length >= 50,
  "the MVT sprite layers must be untouched (57 symbol specs)",
);

/* 6 — click-to-inspect: filter, dedupe, s57 parse, cap, and the view wiring ----------- */

expect(CHART_INSPECT_SOURCE === "chart", "inspection reads the chart source only");
expect(MAX_INSPECT_ROWS === 40, "the inspector caps at 40 rows");
expect(
  INSPECT_EXCLUDED_SOURCE_LAYERS.includes("pick_areas"),
  "`pick_areas` must be excluded from inspection",
);
expect(
  INSPECT_EXCLUDED_SOURCE_LAYERS.includes(MLT_EXCLUDED_SOURCE_LAYERS[0]),
  "one exclusion list, not two",
);

const hit = (sourceLayer, properties = {}, geometry = "Polygon", source = "chart") => ({
  source,
  sourceLayer,
  geometry: { type: geometry },
  properties,
});
const hits = [
  hit("areas", {
    class: "DEPARE",
    drval1: "0",
    color_token: "DEPVS",
    s57: JSON.stringify({ CATZOC: "1" }),
  }),
  hit("pick_areas", { class: "DEPARE", s57: "{}" }),
  hit("areas", { class: "DEPARE", drval1: "0", color_token: "DEPVS", s57: "{}" }),
  hit("lines", { class: "COALNE", width_px: 2 }, "LineString"),
  hit("areas", { class: "LNDARE" }, "Polygon", "backdrop"),
  hit("areas", { class: "LNDARE" }, "Polygon", "mlt-backdrop"),
  hit("areas", { class: "LNDARE" }, "Polygon", "chart-coverage"),
  hit("soundings", { class: "SOUNDG", depth: 19.3 }, "Point"),
];
const rows = inspectRows(hits);
expect(rows.length === 3, `the filter/dedupe must leave three rows (got ${rows.length})`);
expect(
  rows.every((row) => row.source_layer !== "pick_areas"),
  "no inspected row may come from `pick_areas`",
);
expect(
  rows[0].source_layer === "areas" && rows[0].class_name === "DEPARE",
  "the first row is the DEPARE area",
);
expect(rows[0].geometry === "Polygon", "the row records the geometry type");
expect(
  rows[0].properties.some((fact) => fact.key === "color_token" && fact.value === "DEPVS"),
  "the row keeps the decoded `color_token` property",
);
expect(
  !rows[0].properties.some((fact) => fact.key === "s57"),
  "the raw `s57` string is not repeated as a property",
);
expect(
  rows[0].s57.length === 1 && rows[0].s57[0].key === "CATZOC" && rows[0].s57[0].value === "1",
  "the JSON `s57` string is parsed into facts",
);
expect(
  formatInspectValue(19.3) === "19.3" && formatInspectValue(null) === "",
  "values format as text without inventing a value for null",
);
expect(formatInspectValue(Number.NaN) === "", "a non-finite number formats as empty, not NaN");
expect(formatInspectValue(BigInt(42)) === "42", "a bigint formats as its digits");
const malformed = parseS57Fact("not json at all");
expect(
  malformed.length === 1 && malformed[0].key === "s57" && malformed[0].value === "not json at all",
  "an unparsable s57 bag is kept verbatim instead of throwing",
);
const arrayBag = parseS57Fact(JSON.stringify([1, 2]));
expect(arrayBag.length === 1 && arrayBag[0].key === "s57", "a JSON array is not a property bag");
const many = Array.from({ length: 60 }, (_value, index) => hit("areas", { class: `CLS${index}` }));
expect(
  inspectRows(many).length === MAX_INSPECT_ROWS,
  "a click with 60 distinct features is capped at 40",
);
const clickResult = inspectAt(hits, { longitude: -89.45, latitude: 29.35 }, 12.5);
expect(
  clickResult.rows.length === 3 && clickResult.dropped === 5,
  "one click reports its rows and the hits the filters dropped (incl. the mlt-backdrop underlay)",
);
expect(
  clickResult.point.longitude === -89.45 && clickResult.zoom === 12.5,
  "the click result carries the point and zoom it was taken at",
);
expect(
  inspectAt(many, { longitude: 0, latitude: 0 }, 10).dropped === 20,
  "the 40-row cap is reported as dropped hits, not hidden",
);

// Composited same-band cells are inspectable beside the chart; the rank decides a dedupe tie.
expect(
  isInspectableFeature(hit("lines", { class: "FAIRWY" }, "LineString", "mlt-cell-cell-west")) &&
    isInspectableFeature(hit("text", { class: "FAIRWY" }, "Point", "mlt-cell-abc123")) &&
    !isInspectableFeature(hit("lines", {}, "LineString", "mlt-backdrop")) &&
    !isInspectableFeature(hit("lines", {}, "LineString", "mlt-cell")),
  "a composited cell (mlt-cell-<id>) is inspectable; the underlay, the backdrop and a bare prefix are not",
);
const ranked = compositedInspectRank(["cell-b", "cell-a"]);
expect(
  ranked("chart") === 0 &&
    ranked("mlt-cell-cell-b") === 1 &&
    ranked("mlt-cell-cell-a") === 2 &&
    ranked("overlay-boem_blocks") === 3 &&
    ranked("mlt-backdrop") > ranked("overlay-boem_blocks"),
  "compositedInspectRank orders chart → composited cells in plan order → overlays → everything else",
);
const tieHits = [
  hit("lines", { class: "FAIRWY", cell: "cell-a" }, "LineString", "mlt-cell-cell-a"),
  hit("lines", { class: "FAIRWY", cell: "cell-active" }, "LineString", "chart"),
  hit("lines", { class: "FAIRWY", cell: "cell-b" }, "LineString", "mlt-cell-cell-b"),
];
const unrankedRows = inspectRows(tieHits);
const rankedRows = inspectRows(
  tieHits,
  MAX_INSPECT_ROWS,
  compositedInspectRank(["cell-a", "cell-b"]),
);
expect(
  unrankedRows.length === 1 && unrankedRows[0].properties.some((fact) => fact.value === "cell-a"),
  "without a rank the first hit reported wins the dedupe tie (unchanged behaviour)",
);
expect(
  rankedRows.length === 1 &&
    rankedRows[0].properties.some((fact) => fact.key === "cell" && fact.value === "cell-active"),
  "with a rank the active chart's hit wins the dedupe tie",
);
const cellOnlyClick = inspectAt(
  [
    hit("lines", { class: "FAIRWY" }, "LineString", "mlt-backdrop"),
    hit("lines", { class: "FAIRWY" }, "LineString", "mlt-cell-cell-west"),
  ],
  { longitude: -90.2, latitude: 29.25 },
  12,
  compositedInspectRank(["cell-west"]),
);
expect(
  cellOnlyClick.rows.length === 1 && cellOnlyClick.dropped === 1,
  "a click on a composited cell reports its row and drops the underlay hit",
);

// Sounding readouts: the operator's depth unit and rounding render a depth fact, and nothing else.
const metresReadout = { unit: "m", round: false };
const feetReadout = { unit: "ft", round: false };
const feetRounded = { unit: "ft", round: true };
expect(
  INSPECT_DEPTH_KEYS.includes("drval1") &&
    INSPECT_DEPTH_KEYS.includes("drval2") &&
    INSPECT_DEPTH_KEYS.includes("valdco") &&
    INSPECT_DEPTH_KEYS.every((key) => key === key.toLowerCase()),
  "the depth keys cover DEPARE drval1/drval2 and DEPCNT valdco, stored lowercase so the match is case-insensitive",
);
expect(
  formatInspectFact({ key: "depth", value: "19.3" }, metresReadout).value === "19.3 m",
  "a sounding depth formats in chart metres by default",
);
expect(
  formatInspectFact({ key: "DEPTH", value: "19.3" }, feetReadout).value === "63.3 ft",
  "an S-57 DEPTH converts to the operator's feet",
);
expect(
  formatInspectFact({ key: "drval1", value: "12.3" }, feetRounded).value === "40 ft",
  "a rounded readout drops the decimal in the operator's unit",
);
expect(
  formatInspectFact({ key: "valdco", value: "5.5" }, { unit: "m", round: true }).value === "6 m",
  "a rounded metre readout keeps the metre unit",
);
expect(
  formatInspectFact({ key: "color_token", value: "DEPVS" }, feetRounded).value === "DEPVS",
  "a non-depth fact is untouched by the sounding unit",
);
expect(
  formatInspectFact({ key: "depth", value: "no depth" }, feetRounded).value === "no depth",
  "a depth that is not a number is kept verbatim rather than invented",
);
expect(
  formatInspectFact({ key: "depth", value: "" }, feetRounded).value === "",
  "an absent depth stays absent",
);

for (const needle of [
  'map.on("click", onClick)',
  'map.off("click", onClick)',
  "map.queryRenderedFeatures(event.point)",
  "inspectAt(",
  "<ChartFeatureInspector",
]) {
  if (!chartView.includes(needle)) fail(`ChartView.tsx must provide ${needle} (click-to-inspect)`);
}
const queryCount = chartView.split("queryRenderedFeatures").length - 1;
expect(
  queryCount === 1,
  `inspection must query on click only — found ${queryCount} queryRenderedFeatures calls`,
);
const moveHudBlock = chartView.slice(
  chartView.indexOf('map.on("mousemove"'),
  chartView.indexOf('map.on("mouseout"'),
);
expect(
  !moveHudBlock.includes("queryRenderedFeatures"),
  "no per-pointer inspection on mousemove (the HUD rAF path stays the only per-pointer work)",
);
const inspectorSource = read("src/components/ChartFeatureInspector.tsx");
expect(inspectorSource.includes('role="region"'), "the inspector is a non-modal region");
expect(inspectorSource.includes("Escape"), "the inspector must close on Escape");
expect(
  !/import\s*\{[^}]*\bBadge\b/.test(inspectorSource),
  "read-only chart facts must not import or wear a Badge (ui-standards §7)",
);
expect(
  inspectorSource.includes('from "./ui"'),
  "the inspector must compose the approved primitives through the barrel",
);

/* 8 — the S-52 presets: display category, depth shading, contour thresholds --------- */

const defaultPresetLayers = mltChartLayers(fullMltArchive, palette);
const depthLayer = defaultPresetLayers.find((layer) => layer.id === "mlt-depare-depth");
const defaultStep = depthLayer?.paint?.["fill-color"];
expect(
  JSON.stringify(defaultStep) ===
    JSON.stringify(["step", ["to-number", ["get", "drval1"], 0], palette.water, 5, palette.waterMid, 10, palette.waterDeep, 30, palette.sea]),
  "the default preset keeps the shipped four-shade 5/10/30 m water step (over tile57 `drval1`)",
);
expect(
  JSON.stringify(depthLayer?.filter) === JSON.stringify(["==", ["get", "class"], "DEPARE"]),
  "the MLT depth tint paints the DEPARE features only — land keeps its color_token fill",
);
const twoShadeLayers = mltChartLayers(fullMltArchive, palette, {
  preset: { ...DEFAULT_CHART_PRESET, shades: 2 },
});
const twoShadeStep = twoShadeLayers.find((layer) => layer.id === "mlt-depare-depth")?.paint?.["fill-color"];
expect(
  JSON.stringify(twoShadeStep) === JSON.stringify(["step", ["to-number", ["get", "drval1"], 0], palette.water, 5, palette.sea]),
  `two shades step on the shallow contour alone (got ${JSON.stringify(twoShadeStep)})`,
);
const customContours = mltChartLayers(fullMltArchive, palette, {
  preset: { ...DEFAULT_CHART_PRESET, contours: { shallow: 2, safety: 15, deep: 50 } },
});
const customStep = customContours.find((layer) => layer.id === "mlt-depare-depth")?.paint?.["fill-color"];
expect(
  JSON.stringify(customStep) ===
    JSON.stringify(["step", ["to-number", ["get", "drval1"], 0], palette.water, 2, palette.waterMid, 15, palette.waterDeep, 50, palette.sea]),
  "the contour thresholds drive the step stops",
);
const invertedPreset = normalizeChartPreset({
  category: "display_other",
  shades: 4,
  contours: { shallow: 20, safety: 10, deep: 5 },
});
expect(
  invertedPreset.contours.shallow === 20 &&
    invertedPreset.contours.safety === 20 &&
    invertedPreset.contours.deep === 20,
  "an inverted contour set is repaired by raising the later thresholds (shallow <= safety <= deep)",
);
expect(
  normalizeChartPreset({ category: "display_nope", shades: 3 }).category === "display_other" &&
    normalizeChartPreset({ category: "display_nope", shades: 3 }).shades === 4,
  "an unknown display category or shade count falls back to the default (Other, four shades)",
);
const badContours = normalizeChartPreset({ contours: { shallow: -4, safety: Number.NaN, deep: 9999 } });
expect(
  badContours.contours.shallow === 0 &&
    badContours.contours.safety === 10 &&
    badContours.contours.deep === 500,
  "contours clamp into 0..500 m and a non-finite threshold answers its default",
);
// `Number(null)` and `Number("")` are 0 — a missing/blank stored contour must answer its default,
// never a silently fabricated 0 m threshold.
const blankContours = normalizeChartPreset({
  contours: { shallow: null, safety: undefined, deep: "" },
});
expect(
  blankContours.contours.shallow === 5 &&
    blankContours.contours.safety === 10 &&
    blankContours.contours.deep === 30,
  "a null, undefined or blank stored contour answers its default (never 0)",
);
const stringContours = normalizeChartPreset({ contours: { shallow: "2", safety: "10.5", deep: "40" } });
expect(
  stringContours.contours.shallow === 2 &&
    stringContours.contours.safety === 10.5 &&
    stringContours.contours.deep === 40,
  "a numeric string contour is parsed (a settings record may carry one)",
);
const safetyLayer = defaultPresetLayers.find((layer) => layer.id === "mlt-lines-safety");
expect(
  JSON.stringify(safetyLayer?.filter).includes('["==",["get","class"],"DEPCNT"]') &&
    JSON.stringify(safetyLayer?.filter).includes(String(10 - SAFETY_CONTOUR_TOLERANCE_M)) &&
    JSON.stringify(safetyLayer?.filter).includes(String(10 + SAFETY_CONTOUR_TOLERANCE_M)),
  "the safety contour highlight filters DEPCNT lines at the safety threshold ± tolerance",
);
expect(
  defaultPresetLayers.every((layer) => Object.hasOwn(CHART_LAYER_DISPLAY_CATEGORIES, layer.id)),
  "every MLT layer id must be registered in the display-category table",
);
expect(
  layerVisibleInCategory("mlt-areas", "display_base") &&
    layerVisibleInCategory("mlt-text", "display_standard") &&
    !layerVisibleInCategory("mlt-text", "display_base") &&
    layerVisibleInCategory("mlt-area-patterns", "display_other") &&
    !layerVisibleInCategory("mlt-area-patterns", "display_standard") &&
    layerVisibleInCategory("depare", "display_base"),
  "display categories: Base always drawn, Standard adds text/routeing, Other adds patterns",
);
expect(
  DISPLAY_CATEGORIES.join(",") === "display_base,display_standard,display_other" &&
    DEPTH_SHADE_MODES.join(",") === "2,4" &&
    DEFAULT_CHART_PRESET.category === "display_other" &&
    DEFAULT_CHART_PRESET.shades === 4 &&
    DEFAULT_CHART_PRESET.contours.shallow === 5 &&
    DEFAULT_CHART_PRESET.contours.safety === 10 &&
    DEFAULT_CHART_PRESET.contours.deep === 30,
  "the S-52 vocabularies and defaults match Rust (display_base/standard/other, 2|4, 5/10/30 m)",
);
expect(
  stylePresetFromSettings({
    display_category: "display_base",
    depth_shades: 2,
    shallow_contour: 2,
    safety_contour: 12,
    deep_contour: 40,
  }).contours.safety === 12 &&
    stylePresetFromSettings({}).category === "display_other" &&
    stylePresetFromSettings({}).shades === 4,
  "the settings record maps onto the preset, and a partial record keeps the defaults",
);
expect(
  stylePresetKey(DEFAULT_CHART_PRESET) !==
    stylePresetKey({ ...DEFAULT_CHART_PRESET, category: "display_base" }) &&
    stylePresetKey(DEFAULT_CHART_PRESET) !==
      stylePresetKey({ ...DEFAULT_CHART_PRESET, shades: 2 }) &&
    stylePresetKey(DEFAULT_CHART_PRESET) !==
      stylePresetKey({ ...DEFAULT_CHART_PRESET, contours: { shallow: 5, safety: 10, deep: 31 } }),
  "the preset key moves with the category, the shade count and each contour",
);
// Every layer id the style builders can emit must be registered — a new layer that skipped the
// table would fall through to the unregistered default.  `chartStyle.ts` cannot be imported by a
// gate (it pulls the logging bridge), so the ids are swept from its source.
const styleLayerIds = [...styleModule.matchAll(/\bid:\s*"([a-z0-9-]+)"/g)].map((match) => match[1]);
const nonChartLayerIds = [
  "background",
  "backdrop-land",
  "chart-coverage-outline",
  "chart-coverage-outline-active",
];
const unregistered = [...new Set(styleLayerIds)].filter(
  (id) => !nonChartLayerIds.includes(id) && !Object.hasOwn(CHART_LAYER_DISPLAY_CATEGORIES, id),
);
expect(
  styleLayerIds.length >= 60 && unregistered.length === 0,
  `every chart layer id in chartStyle.ts must be registered in the display-category table (unregistered: ${unregistered.join(", ") || "none"})`,
);
for (const needle of [
  "layerVisibleInCategory(",
  "depthShadeStep(palette, preset,",
  "safetyContourRange(preset)",
  "normalizeChartPreset(preset)",
  'depthLabelExpression(preset, ["to-number", ["get", "VALDCO"], 0])',
  'depthLabelExpression(preset, ["to-number", ["get", "DEPTH"], 0])',
  'usableDepthFilter(["get", "VALDCO"])',
  'usableDepthFilter(["get", "DEPTH"])',
]) {
  expect(styleModule.includes(needle), `chartStyle.ts must apply the S-52 preset (${needle})`);
}
expect(
  styleModule.includes("preset.category") && styleModule.includes("mltCanonicalLayerId("),
  "the display category filter resolves every tier through the canonical mlt-<role> id",
);
// The same-band tier is assembled role-major: every cell's fills, then every cell's linework, …
// `transposeMltLayersByRole` is the one implementation and `mltCanonicalLayerId` rewrites each tier
// prefix back to `mlt-` (the underlay's strip-by-prefix bug is gone with it).
expect(
  mltCanonicalLayerId("mlt-areas", "mlt-") === "mlt-areas" &&
    mltCanonicalLayerId("mlt-backdrop-text", MLT_BACKDROP_LAYER_PREFIX) === "mlt-text" &&
    mltCanonicalLayerId("mlt-backdrop-area-patterns", MLT_BACKDROP_LAYER_PREFIX) ===
      "mlt-area-patterns" &&
    mltCanonicalLayerId("mlt-cell-abc123-areas", "mlt-cell-abc123-") === "mlt-areas" &&
    mltCanonicalLayerId("depare", "mlt-") === "depare" &&
    mltCanonicalLayerId("pipeline-active", "mlt-") === "pipeline-active",
  "mltCanonicalLayerId rewrites the underlay and cell prefixes back to the mlt-<role> category keys and leaves MVT ids untouched",
);
expect(
  !layerVisibleInCategory(
    mltCanonicalLayerId("mlt-backdrop-area-patterns", MLT_BACKDROP_LAYER_PREFIX),
    "display_base",
  ) &&
    !layerVisibleInCategory(
      mltCanonicalLayerId("mlt-backdrop-text", MLT_BACKDROP_LAYER_PREFIX),
      "display_base",
    ) &&
    layerVisibleInCategory(
      mltCanonicalLayerId("mlt-backdrop-text", MLT_BACKDROP_LAYER_PREFIX),
      "display_standard",
    ),
  "the underlay tier now answers the display category like the foreground (text is Standard, area patterns Other)",
);
const cellPrefix = "mlt-cell-cell-west-";
const cellLayers = mltChartLayers(fullMltArchive, palette, {
  sourceId: "mlt-cell-cell-west",
  idPrefix: cellPrefix,
});
const transposed = transposeMltLayersByRole([
  { prefix: MLT_CHART_LAYER_PREFIX, layers: mltLayers },
  { prefix: cellPrefix, layers: cellLayers },
]);
expect(
  transposed.length === mltLayers.length + cellLayers.length,
  "the role-major transpose seats every layer of both cell groups",
);
const roleOfTransposed = transposed.map((layer) =>
  layer.id.startsWith(cellPrefix)
    ? layer.id.slice(cellPrefix.length)
    : layer.id.startsWith("mlt-")
      ? layer.id.slice("mlt-".length)
      : layer.id,
);
expect(
  roleOfTransposed.join(",") ===
    [
      ...new Set(
        [...mltLayers, ...cellLayers].map((layer) => {
          const prefix = layer.id.startsWith(cellPrefix) ? cellPrefix : "mlt-";
          return layer.id.slice(prefix.length);
        }),
      ),
    ].flatMap((role) => [role, role]).join(","),
  `the transpose groups by role: each role's active layer then the cell's (got ${roleOfTransposed.join(",")})`,
);
const firstFill = transposed.findIndex((layer) => layer.type === "fill");
const lastFill = transposed.map((layer) => layer.type).lastIndexOf("fill");
const firstLine = transposed.findIndex((layer) => layer.type === "line");
expect(
  lastFill < firstLine,
  "every fill of the same-band tier paints before the first line — a neighbour's fill can never cover a line at the seam",
);
expect(
  transposed.filter((layer) => layer.id === "mlt-areas").length === 1 &&
    transposed.filter((layer) => layer.id === `${cellPrefix}areas`).length === 1 &&
    new Set(transposed.map((layer) => layer.id)).size === transposed.length,
  "both cells keep only their own layer ids — role-major reordering drops nothing and duplicates nothing",
);
for (const needle of [
  "filterChartCategory(",
  "compositedCellSourceAndLayers(",
  "compositedCellSourceId(row.archive_id)",
  "compositedCellLayerPrefix(row.archive_id)",
  "transposeMltLayersByRole(",
  'chart.tile_type === "mlt"',
  "compositedCellIds: readonly string[] = []",
]) {
  expect(styleModule.includes(needle), `chartStyle.ts must build the same-band compositing tier (${needle})`);
}
// The plan and the view carry the cells: the plan pushes one mlt-cell-<id> source per cell, and the
// settle path runs the selector beside the underlay decision.
for (const needle of [
  'sources.push(compositedCellSourceId(cellId))',
  "selectCompositedCells({",
  "compositedCellIds,",
]) {
  expect(planModule.includes(needle), `chartDisplayPlan.ts must place the composited cell sources (${needle})`);
}
for (const needle of [
  "selectCompositedCells(compositeInput)",
  "describeCompositedCells(compositeInput, composite)",
  "compositedCellIds: appliedRef.current?.compositedCellIds ?? [],",
  "sameCellIds(nextCells, appliedCells)",
  "compositedInspectRank(appliedRef.current?.compositedCellIds ?? [])",
]) {
  expect(chartView.includes(needle), `ChartView.tsx must thread the composited cells (${needle})`);
}

/* 8b — the incremental layer insertion planner (the camera-only tier op) ----------------- */

// An incremental add must reproduce the from-scratch role-major order exactly, or a neighbour's
// fill could paint over the chart's lines on the seam they share.  The planner is the pure half of
// `applyCompositeCellsInPlace`; this simulates MapLibre's `addLayer(layer, beforeId)`.
const tierGroup = (prefix, roles) => ({
  prefix,
  layers: roles.map((role) => ({ id: `${prefix}${role}` })),
});
const tierActive = tierGroup("mlt-", ["areas", "lines", "text"]);
const tierCellX = tierGroup("mlt-cell-x-", ["areas", "lines"]);
const tierCellC = tierGroup("mlt-cell-c-", ["areas", "lines"]);
const tierCellD = tierGroup("mlt-cell-d-", ["areas", "lines"]);
const anchorId = "chart-coverage-outline";
const simulateInsertions = (liveOrder, targetOrder, anchor) => {
  const order = [...liveOrder, anchor];
  const liveIds = new Set(liveOrder);
  for (const insertion of planLayerInsertions(targetOrder, liveIds, anchor)) {
    const at = order.indexOf(insertion.beforeId ?? "");
    order.splice(at === -1 ? order.length : at, 0, insertion.layer.id);
  }
  return order.join(",");
};
const orderAB = transposeMltLayersByRole([
  { prefix: "mlt-", layers: tierActive.layers },
  { prefix: "mlt-cell-x-", layers: tierCellX.layers },
]);
const orderABC = transposeMltLayersByRole([
  { prefix: "mlt-", layers: tierActive.layers },
  { prefix: "mlt-cell-x-", layers: tierCellX.layers },
  { prefix: "mlt-cell-c-", layers: tierCellC.layers },
]);
expect(
  simulateInsertions(
    orderAB.map((layer) => layer.id),
    orderABC,
    anchorId,
  ) === [...orderABC.map((layer) => layer.id), anchorId].join(","),
  "one cell added incrementally reproduces the from-scratch role-major order byte for byte",
);
const orderABCD = transposeMltLayersByRole([
  { prefix: "mlt-", layers: tierActive.layers },
  { prefix: "mlt-cell-x-", layers: tierCellX.layers },
  { prefix: "mlt-cell-c-", layers: tierCellC.layers },
  { prefix: "mlt-cell-d-", layers: tierCellD.layers },
]);
expect(
  simulateInsertions(
    orderAB.map((layer) => layer.id),
    orderABCD,
    anchorId,
  ) === [...orderABCD.map((layer) => layer.id), anchorId].join(","),
  "two cells added in one settle land in the role-major order too",
);
expect(
  planLayerInsertions(orderAB, new Set(orderAB.map((layer) => layer.id)), anchorId).length === 0,
  "an unchanged cell set asks for no insertion at all",
);
expect(
  planLayerInsertions(orderABC, new Set(orderAB.map((layer) => layer.id)), anchorId).every(
    (insertion) => insertion.beforeId !== null && insertion.beforeId !== undefined,
  ),
  "every insertion names an anchor layer (live or just-inserted), never an unknown id",
);

/* 9 — MLT class-level display category + SEGMENT legend suppression ------------------ */

// Hide-list integrity: measured classes only, uppercase, unique; essentials never listed.
expect(
  new Set(MLT_BASE_HIDDEN_CLASSES).size === MLT_BASE_HIDDEN_CLASSES.length &&
    MLT_BASE_HIDDEN_CLASSES.every((name) => /^[A-Z_]+$/.test(name)),
  "MLT_BASE_HIDDEN_CLASSES must be unique uppercase S-57 class codes",
);
for (const hidden of ["PIPSOL", "PIPARE", "CBLSUB", "CBLOHD", "FAIRWY", "TSSBND", "M_QUAL", "M_NPUB", "ADMARE", "CTNARE", "MAGVAR", "MORFAC"]) {
  expect(
    MLT_BASE_HIDDEN_CLASSES.includes(hidden),
    `MLT_BASE_HIDDEN_CLASSES must hide ${hidden} in Base (measured non-essential class)`,
  );
}
for (const essential of ["COALNE", "DEPCNT", "BRIDGE", "SLCONS", "LIGHTS", "BCNLAT", "BOYLAT", "OBSTRN", "WRECKS", "UWTROC", "DAYMAR", "OFSPLF", "PILPNT", "LNDARE", "RIVERS", "SOUNDG", "DYKCON", "DAMCON", "DRGARE", "LAKARE", "CANALS", "FOGSIG", "LNDMRK", "RTPBCN", "BUAARE", "DISMAR"]) {
  expect(
    !MLT_BASE_HIDDEN_CLASSES.includes(essential),
    `MLT_BASE_HIDDEN_CLASSES must keep the Base essential ${essential}`,
  );
}
expect(
  JSON.stringify(classHiddenFilter(["X", "Y"])) ===
    JSON.stringify(["!", ["in", ["get", "class"], ["literal", ["X", "Y"]]]]),
  "classHiddenFilter is a negated membership test — an unmeasured or missing class stays visible",
);
expect(
  JSON.stringify(segmentLegendFilter()) ===
    JSON.stringify(["!", ["==", ["index-of", MLT_SEGMENT_LABEL_PREFIX, ["to-string", ["get", "text"]]], 0]]),
  "segmentLegendFilter drops only a text that STARTS with the measured SEGMENT prefix",
);

const basePresetOpts = { preset: { ...DEFAULT_CHART_PRESET, category: "display_base" } };
const standardPresetOpts = { preset: { ...DEFAULT_CHART_PRESET, category: "display_standard" } };
const baseMltLayers = mltChartLayers(fullMltArchive, palette, basePresetOpts);
const standardMltLayers = mltChartLayers(fullMltArchive, palette, standardPresetOpts);
const classHide = JSON.stringify(classHiddenFilter(MLT_BASE_HIDDEN_CLASSES));
const layerById = (layers, id) => layers.find((layer) => layer.id === id);
for (const [id, dashFilter] of [
  ["mlt-lines-solid", ["!=", ["get", "dash"], "dashed"]],
  ["mlt-lines-dashed", ["==", ["get", "dash"], "dashed"]],
]) {
  const parsed = JSON.parse(JSON.stringify(layerById(baseMltLayers, id).filter));
  expect(
    parsed[0] === "all" &&
      JSON.stringify(parsed[1]) === JSON.stringify(dashFilter) &&
      JSON.stringify(parsed[2]) === classHide,
    `${id} must carry the class hide-list in Base alongside its dash filter`,
  );
  expect(
    JSON.stringify(layerById(standardMltLayers, id).filter) === JSON.stringify(dashFilter),
    `${id} must draw every class in Standard — the hide-list is Base-only`,
  );
}
for (const id of ["mlt-point-symbols", "mlt-point-symbols-icons"]) {
  const baseFilter = JSON.stringify(layerById(baseMltLayers, id).filter);
  expect(
    baseFilter.startsWith('["all",') && baseFilter.includes(classHide),
    `${id} must carry the class hide-list in Base`,
  );
  expect(
    baseFilter !== JSON.stringify(layerById(standardMltLayers, id).filter) &&
      !JSON.stringify(layerById(standardMltLayers, id).filter).includes('"class"'),
    `${id} must not filter on class in Standard`,
  );
}
expect(
  !("filter" in layerById(baseMltLayers, "mlt-areas")) &&
    JSON.stringify(layerById(baseMltLayers, "mlt-lines-safety").filter).includes('["==",["get","class"],"DEPCNT"]'),
  "areas stay unfiltered and the safety-contour layer stays DEPCNT-only in Base",
);
for (const layers of [defaultPresetLayers, baseMltLayers, standardMltLayers]) {
  expect(
    JSON.stringify(layerById(layers, "mlt-text").filter) === JSON.stringify(segmentLegendFilter()),
    "mlt-text must drop the SEGMENT <n> legends in every preset it is drawn in",
  );
}
const baseUnderlay = mltChartLayers(fullMltArchive, palette, {
  ...basePresetOpts,
  sourceId: "mlt-backdrop",
  idPrefix: "mlt-backdrop-",
  underlay: true,
});
expect(
  JSON.stringify(layerById(baseUnderlay, "mlt-backdrop-lines-solid").filter).includes(classHide),
  "the mlt-backdrop-* tier mirrors the Base class hide-list (one builder)",
);

/* 10 — mariner toggles, boundary style, text groups ------------------------------------------ */

expect(
  JSON.stringify(MLT_PIPELINE_CLASSES) === JSON.stringify(["PIPSOL", "PIPARE"]) &&
    JSON.stringify(MLT_CABLE_CLASSES) === JSON.stringify(["CBLSUB", "CBLOHD"]),
  "the pipeline and cable switches own exactly the named measured classes",
);
expect(
  JSON.stringify(MLT_TEXT_LIGHT_CLASSES) === JSON.stringify(["LIGHTS"]) &&
    MLT_TEXT_NAME_CLASSES.includes("SEAARE") &&
    MLT_TEXT_NAME_CLASSES.includes("BCNLAT") &&
    MLT_TEXT_OTHER_CLASSES.includes("SBDARE") &&
    MLT_TEXT_OTHER_CLASSES.includes("PIPSOL") &&
    MLT_TEXT_IMPORTANT_CLASSES.includes("CTNARE") &&
    MLT_TEXT_IMPORTANT_CLASSES.includes("M_NPUB"),
  "the four text groups carry their measured classes (light LIGHTS, names SEAARE/BCNLAT, other SBDARE/PIPSOL, important CTNARE/M_NPUB)",
);
const textGroups = [
  MLT_TEXT_IMPORTANT_CLASSES,
  MLT_TEXT_LIGHT_CLASSES,
  MLT_TEXT_NAME_CLASSES,
  MLT_TEXT_OTHER_CLASSES,
];
const textGroupOverlap = textGroups.flatMap((group, index) =>
  group.filter((name) => textGroups.some((other, at) => at > index && other.includes(name))),
);
expect(
  textGroupOverlap.length === 0 &&
    textGroups.every((group) => group.every((name) => /^[A-Z_]+$/.test(name))),
  "the four text groups are pairwise-disjoint uppercase S-57 class codes",
);
expect(
  hiddenClassOpacity([], 0.9) === 0.9,
  "with nothing toggled off the opacity stays a plain number (the default paint is unchanged)",
);
expect(
  JSON.stringify(hiddenClassOpacity(["PIPSOL"], 0.9)) ===
    JSON.stringify(["case", ["in", ["get", "class"], ["literal", ["PIPSOL"]]], 0, 0.9]),
  "a toggled-off class is painted at opacity 0 by a data-driven case expression",
);
expect(
  toggledOffClasses(DEFAULT_CHART_TOGGLES).length === 0 &&
    JSON.stringify(toggledOffClasses({ ...DEFAULT_CHART_TOGGLES, pipelines: false })) ===
      JSON.stringify(["PIPSOL", "PIPARE"]) &&
    JSON.stringify(toggledOffClasses({ ...DEFAULT_CHART_TOGGLES, cables: false })) ===
      JSON.stringify(["CBLSUB", "CBLOHD"]) &&
    toggledOffClasses({ ...DEFAULT_CHART_TOGGLES, pipelines: false, cables: false }).length === 4,
  "pipelines and cables are independent switches — each owns its own classes",
);

const toggledPreset = (toggles) => ({
  ...DEFAULT_CHART_PRESET,
  toggles: { ...DEFAULT_CHART_TOGGLES, ...toggles },
});
const noPipelines = mltChartLayers(fullMltArchive, palette, { preset: toggledPreset({ pipelines: false }) });
const noCables = mltChartLayers(fullMltArchive, palette, { preset: toggledPreset({ cables: false }) });
expect(
  JSON.stringify(layerById(noPipelines, "mlt-lines-solid").paint["line-opacity"]) ===
    JSON.stringify(["case", ["in", ["get", "class"], ["literal", ["PIPSOL", "PIPARE"]]], 0, 0.9]) &&
    JSON.stringify(layerById(noCables, "mlt-lines-solid").paint["line-opacity"]) ===
      JSON.stringify(["case", ["in", ["get", "class"], ["literal", ["CBLSUB", "CBLOHD"]]], 0, 0.9]) &&
    layerById(defaultPresetLayers, "mlt-lines-solid").paint["line-opacity"] === 0.9,
  "pipelines off paints PIPSOL/PIPARE at opacity 0, cables off paints CBLSUB/CBLOHD at opacity 0, the default keeps 0.9",
);
expect(
  JSON.stringify(layerById(noPipelines, "mlt-point-symbols").paint["circle-opacity"]) ===
    JSON.stringify(["case", ["in", ["get", "class"], ["literal", ["PIPSOL", "PIPARE"]]], 0, 1]) &&
    JSON.stringify(layerById(noPipelines, "mlt-point-symbols-icons").paint["icon-opacity"]) ===
      JSON.stringify(["case", ["in", ["get", "class"], ["literal", ["PIPSOL", "PIPARE"]]], 0, 1]) &&
    !("circle-opacity" in layerById(defaultPresetLayers, "mlt-point-symbols").paint) &&
    !("paint" in layerById(defaultPresetLayers, "mlt-point-symbols-icons")),
  "the point marks follow the same switch, and the default preset keeps its plain paint",
);
expect(
  JSON.stringify(layerById(noPipelines, "mlt-lines-solid").filter) ===
    JSON.stringify(layerById(defaultPresetLayers, "mlt-lines-solid").filter),
  "a toggled-off pipeline stays in the layer (opacity 0, not a filter) — still clickable for the inspector",
);
const noPipelinesUnderlay = mltChartLayers(fullMltArchive, palette, {
  preset: toggledPreset({ pipelines: false }),
  sourceId: "mlt-backdrop",
  idPrefix: "mlt-backdrop-",
  underlay: true,
});
expect(
  JSON.stringify(layerById(noPipelinesUnderlay, "mlt-backdrop-lines-solid").paint["line-opacity"]) ===
    JSON.stringify(["case", ["in", ["get", "class"], ["literal", ["PIPSOL", "PIPARE"]]], 0, 0.55]),
  "the mlt-backdrop-* tier mirrors the toggle gating and keeps its muted opacity",
);

const symbolizedLayers = mltChartLayers(fullMltArchive, palette, {
  preset: toggledPreset({ boundaryStyle: "symbolized" }),
});
const symbolIds = symbolizedLayers.map((layer) => layer.id);
const boundaryLayer = layerById(symbolizedLayers, "mlt-lines-boundary");
expect(
  symbolIds.indexOf("mlt-lines-boundary") === symbolIds.indexOf("mlt-lines-dashed") + 1 &&
    symbolIds.indexOf("mlt-lines-boundary") < symbolIds.indexOf("mlt-lines-safety") &&
    !mltLayerIds.includes("mlt-lines-boundary"),
  "a symbolized boundary adds mlt-lines-boundary after the dashed layer and before the safety contour; plain has none",
);
expect(
  JSON.stringify(boundaryLayer.filter) === JSON.stringify(["==", ["get", "bnd"], 1]) &&
    JSON.stringify(boundaryLayer.paint["line-dasharray"]) === JSON.stringify([...MLT_BOUNDARY_DASH]) &&
    JSON.stringify(layerById(symbolizedLayers, "mlt-lines-solid").filter) ===
      JSON.stringify(["all", ["!=", ["get", "dash"], "dashed"], ["!=", ["get", "bnd"], 1]]) &&
    JSON.stringify(layerById(symbolizedLayers, "mlt-lines-dashed").filter) ===
      JSON.stringify(["all", ["==", ["get", "dash"], "dashed"], ["!=", ["get", "bnd"], 1]]),
  "symbolized boundaries draw the measured bnd arcs as a dash-dot layer and leave them out of the solid/dashed pair",
);
expect(
  Object.hasOwn(CHART_LAYER_DISPLAY_CATEGORIES, "mlt-lines-boundary") &&
    layerVisibleInCategory("mlt-lines-boundary", "display_base") &&
    layerVisibleInCategory("mlt-lines-boundary", "display_other"),
  "the boundary layer is registered with its Base siblings — the Base class hide-list still filters the boundary classes",
);
expect(
  JSON.stringify(mltChartLayers(fullMltArchive, palette, { preset: toggledPreset({ fullSectorLines: true }) })) ===
    JSON.stringify(defaultPresetLayers) &&
    JSON.stringify(
      mltChartLayers(fullMltArchive, palette, { preset: toggledPreset({ pointSymbolStyle: "paper_chart" }) }),
    ) === JSON.stringify(defaultPresetLayers),
  "full sector lines and the point-symbol style are documented no-ops — the layer group is byte-identical",
);
const namesOff = mltChartLayers(fullMltArchive, palette, { preset: toggledPreset({ textNames: false }) });
const lightsOff = mltChartLayers(fullMltArchive, palette, { preset: toggledPreset({ lightDescriptions: false }) });
const otherOff = mltChartLayers(fullMltArchive, palette, { preset: toggledPreset({ textOther: false }) });
expect(
  JSON.stringify(layerById(namesOff, "mlt-text").filter) ===
    JSON.stringify(["all", segmentLegendFilter(), classHiddenFilter(MLT_TEXT_NAME_CLASSES)]) &&
    JSON.stringify(layerById(lightsOff, "mlt-text").filter) ===
      JSON.stringify(["all", segmentLegendFilter(), classHiddenFilter(["LIGHTS"])]) &&
    JSON.stringify(layerById(otherOff, "mlt-text").filter) ===
      JSON.stringify(["all", segmentLegendFilter(), classHiddenFilter(MLT_TEXT_OTHER_CLASSES)]),
  "each text switch hides its measured classes beside the SEGMENT filter; the default carries the SEGMENT filter alone",
);
const allTextOff = mltChartLayers(fullMltArchive, palette, {
  preset: toggledPreset({ textNames: false, lightDescriptions: false, textOther: false }),
});
expect(
  JSON.parse(JSON.stringify(layerById(allTextOff, "mlt-text").filter)).length === 5 &&
    JSON.parse(JSON.stringify(layerById(allTextOff, "mlt-text").filter))[0] === "all",
  "all three text switches off yields one `all` over the SEGMENT filter and the three group hide-lists",
);
const presetPatch = stylePresetSettingsPatch(DEFAULT_CHART_PRESET);
expect(
  Object.keys(presetPatch).length === 24 &&
    JSON.stringify(stylePresetFromSettings(presetPatch)) === JSON.stringify(DEFAULT_CHART_PRESET) &&
    normalizeChartToggles({ pipelines: "no" }).pipelines === DEFAULT_CHART_TOGGLES.pipelines &&
    JSON.stringify(
      normalizeChartPreset({ toggles: { boundaryStyle: "ornate", pointSymbolStyle: "x" } }).toggles,
    ) === JSON.stringify(DEFAULT_CHART_TOGGLES),
  "stylePresetSettingsPatch covers every preset field and round-trips; a bad toggle falls back to its default",
);

/* 11 — safety-fairway highlight and the Base utilities override ----------------------------- */

expect(
  JSON.stringify(MLT_FAIRWAY_CLASSES) ===
    JSON.stringify(["FAIRWY", "TSSLPT", "TSSBND", "TSEZNE", "DWRTPT"]) &&
    MLT_FAIRWAY_CLASSES.every((name) => /^[A-Z]+$/.test(name)) &&
    JSON.stringify(MLT_FAIRWAY_HIGHLIGHT_DASH) !== JSON.stringify(MLT_BOUNDARY_DASH),
  "the safety-fairway highlight owns the five named S-57 classes and its own dash pattern",
);
expect(
  DEFAULT_CHART_TOGGLES.highlightSafetyFairways === false &&
    DEFAULT_CHART_TOGGLES.allowBaseUtilities === false &&
    JSON.stringify(baseClassHideList(DEFAULT_CHART_TOGGLES)) ===
      JSON.stringify(MLT_BASE_HIDDEN_CLASSES),
  "both new switches are off by default and the Base hide-list is the measurement table untouched",
);
const utilitiesAllowed = baseClassHideList({ ...DEFAULT_CHART_TOGGLES, allowBaseUtilities: true });
expect(
  utilitiesAllowed.length === MLT_BASE_HIDDEN_CLASSES.length - 4 &&
    !utilitiesAllowed.some((name) =>
      [...MLT_PIPELINE_CLASSES, ...MLT_CABLE_CLASSES].includes(name),
    ) &&
    ["FAIRWY", "TSSBND", "M_QUAL", "MAGVAR"].every((name) => utilitiesAllowed.includes(name)),
  "allow_base_utilities drops exactly the four utility classes and keeps every other Base hide",
);
const highlightPreset = toggledPreset({ highlightSafetyFairways: true });
const highlightLayers = mltChartLayers(fullMltArchive, palette, { preset: highlightPreset });
const highlightIds = highlightLayers.map((layer) => layer.id);
const fairwayLayer = layerById(highlightLayers, "mlt-lines-fairway");
expect(
  !mltLayerIds.includes("mlt-lines-fairway") &&
    highlightIds.indexOf("mlt-lines-fairway") === highlightIds.indexOf("mlt-lines-dashed") + 1 &&
    highlightIds.indexOf("mlt-lines-fairway") < highlightIds.indexOf("mlt-lines-safety") &&
    highlightLayers.length === mltLayers.length + 1,
  "the highlight adds mlt-lines-fairway after the dashed layer and before the safety contour; the default has none",
);
expect(
  JSON.stringify(fairwayLayer.filter) ===
    JSON.stringify(["in", ["get", "class"], ["literal", [...MLT_FAIRWAY_CLASSES]]]) &&
    fairwayLayer.paint["line-color"] === palette.fairwayHighlight &&
    JSON.stringify(fairwayLayer.paint["line-dasharray"]) ===
      JSON.stringify([...MLT_FAIRWAY_HIGHLIGHT_DASH]) &&
    fairwayLayer.paint["line-opacity"] === 0.95 &&
    JSON.stringify(fairwayLayer.paint["line-width"]) ===
      JSON.stringify(["interpolate", ["linear"], ["zoom"], 10, 2.4, 14, 4]),
  "the highlight filters the five classes and paints the palette's fairway role bold and dashed",
);
const baseHighlightFilter = layerById(
  mltChartLayers(fullMltArchive, palette, {
    preset: { ...highlightPreset, category: "display_base" },
  }),
  "mlt-lines-fairway",
).filter;
expect(
  JSON.stringify(baseHighlightFilter) ===
    JSON.stringify(["in", ["get", "class"], ["literal", [...MLT_FAIRWAY_CLASSES]]]),
  "the highlight is drawn in Base too — it is the operator's explicit emphasis, not a Base hide subject",
);

const underlayHighlight = mltChartLayers(fullMltArchive, palette, {
  preset: toggledPreset({ highlightSafetyFairways: true, allowBaseUtilities: true }),
  sourceId: "mlt-backdrop",
  idPrefix: "mlt-backdrop-",
  underlay: true,
});
expect(
  layerById(underlayHighlight, "mlt-backdrop-lines-fairway").paint["line-opacity"] ===
    MLT_UNDERLAY_OPACITY.line &&
    layerById(underlayHighlight, "mlt-backdrop-lines-fairway").paint["line-color"] ===
      palette.fairwayHighlight &&
    Object.hasOwn(CHART_LAYER_DISPLAY_CATEGORIES, "mlt-lines-fairway") &&
    layerVisibleInCategory("mlt-lines-fairway", "display_base") &&
    layerVisibleInCategory("mlt-lines-fairway", "display_other"),
  "the mlt-backdrop-* tier mirrors the highlight with its muted line opacity, and the layer is registered with its Base siblings",
);
const baseDefaultLayers = mltChartLayers(fullMltArchive, palette, {
  preset: { ...DEFAULT_CHART_PRESET, category: "display_base" },
});
const baseUtilitiesLayers = mltChartLayers(fullMltArchive, palette, {
  preset: {
    ...DEFAULT_CHART_PRESET,
    category: "display_base",
    toggles: { ...DEFAULT_CHART_TOGGLES, allowBaseUtilities: true },
  },
});
const baseDefaultFilter = JSON.stringify(layerById(baseDefaultLayers, "mlt-lines-solid").filter);
const baseUtilitiesFilter = JSON.stringify(layerById(baseUtilitiesLayers, "mlt-lines-solid").filter);
expect(
  baseDefaultFilter ===
    JSON.stringify([
      "all",
      ["!=", ["get", "dash"], "dashed"],
      classHiddenFilter(MLT_BASE_HIDDEN_CLASSES),
    ]) &&
    baseUtilitiesFilter ===
      JSON.stringify([
        "all",
        ["!=", ["get", "dash"], "dashed"],
        classHiddenFilter(utilitiesAllowed),
      ]) &&
    baseUtilitiesFilter.includes('"FAIRWY"') &&
    !baseUtilitiesFilter.includes('"PIPSOL"'),
  "allow_base_utilities swaps the Base class hide-list on the linework while every other class stays hidden",
);
expect(
  JSON.stringify(mltChartLayers(fullMltArchive, palette, { preset: toggledPreset({ allowBaseUtilities: true }) })) ===
    JSON.stringify(defaultPresetLayers) &&
    JSON.stringify(
      layerById(
        mltChartLayers(fullMltArchive, palette, {
          preset: {
            ...DEFAULT_CHART_PRESET,
            category: "display_standard",
            toggles: { ...DEFAULT_CHART_TOGGLES, allowBaseUtilities: true },
          },
        }),
        "mlt-lines-solid",
      ).filter,
    ) === JSON.stringify(layerById(defaultPresetLayers, "mlt-lines-solid").filter),
  "the Base override is Base-only — Standard and Other keep the filters they always had",
);
expect(
  isUtilityChartLayer("pipeline-active") &&
    isUtilityChartLayer("pipeline-area-symbol") &&
    !isUtilityChartLayer("pipelined") &&
    !isUtilityChartLayer("mlt-areas") &&
    !isUtilityChartLayer("fairway-fill"),
  "the converted-NOAA utility predicate matches the pipeline family and nothing else",
);

// The preset must round-trip into the view: every settings field the patch writes has to be read
// back into the preset by `App.tsx` — a new toggle the view never maps is a switch that persists
// and then does nothing.
const appSource = read("src/App.tsx");
const presetCallStart = appSource.indexOf("stylePresetFromSettings({");
const presetCallEnd = presetCallStart === -1 ? -1 : appSource.indexOf("})", presetCallStart);
const presetCall =
  presetCallStart === -1 || presetCallEnd === -1
    ? ""
    : appSource.slice(presetCallStart, presetCallEnd);
const unmappedSettings = Object.keys(presetPatch).filter((key) => !presetCall.includes(`${key}:`));
expect(
  presetCall.length > 0 && unmappedSettings.length === 0,
  `App.tsx must map every preset setting into stylePresetFromSettings (unmapped: ${unmappedSettings.join(", ") || "none"})`,
);

/* 12 — remaining chart-feature classes and the important text group ---------------------- */

expect(
  JSON.stringify(MLT_MARITIME_BOUNDARY_CLASSES) ===
    JSON.stringify(["ADMARE", "TESARE", "COSARE", "EXEZNE", "CONZNE"]) &&
    JSON.stringify(MLT_RESTRICTED_AREA_CLASSES) ===
      JSON.stringify(["RESARE", "CTNARE", "DMPGRD", "CTSARE", "MIPARE"]) &&
    JSON.stringify(MLT_CAUTIONARY_NOTE_CLASSES) === JSON.stringify(["M_NPUB"]) &&
    JSON.stringify(MLT_SEABED_FEATURE_CLASSES) ===
      JSON.stringify(["SBDARE", "WEDKLP", "MARCUL", "SILTNK"]) &&
    JSON.stringify(MLT_DATA_ACCURACY_CLASSES) === JSON.stringify(["M_QUAL", "M_SDAT"]),
  "the five chart-feature families own the measured S-57 class codes",
);
expect(
  DEFAULT_CHART_TOGGLES.maritimeBoundaries === true &&
    DEFAULT_CHART_TOGGLES.restrictedAreas === true &&
    DEFAULT_CHART_TOGGLES.cautionaryNotes === true &&
    DEFAULT_CHART_TOGGLES.seabedFeatures === true &&
    DEFAULT_CHART_TOGGLES.dataAccuracyNotes === true &&
    DEFAULT_CHART_TOGGLES.textImportant === true &&
    featureHiddenClasses(DEFAULT_CHART_TOGGLES).length === 0,
  "every chart-feature switch and the important text group default to shown, so nothing is hidden by default",
);
expect(
  JSON.stringify(featureHiddenClasses({ ...DEFAULT_CHART_TOGGLES, maritimeBoundaries: false })) ===
    JSON.stringify(MLT_MARITIME_BOUNDARY_CLASSES) &&
    JSON.stringify(featureHiddenClasses({ ...DEFAULT_CHART_TOGGLES, restrictedAreas: false })) ===
      JSON.stringify(MLT_RESTRICTED_AREA_CLASSES) &&
    JSON.stringify(featureHiddenClasses({ ...DEFAULT_CHART_TOGGLES, cautionaryNotes: false })) ===
      JSON.stringify(MLT_CAUTIONARY_NOTE_CLASSES) &&
    JSON.stringify(featureHiddenClasses({ ...DEFAULT_CHART_TOGGLES, seabedFeatures: false })) ===
      JSON.stringify(MLT_SEABED_FEATURE_CLASSES) &&
    JSON.stringify(featureHiddenClasses({ ...DEFAULT_CHART_TOGGLES, dataAccuracyNotes: false })) ===
      JSON.stringify(MLT_DATA_ACCURACY_CLASSES) &&
    featureHiddenClasses({
      ...DEFAULT_CHART_TOGGLES,
      maritimeBoundaries: false,
      restrictedAreas: false,
      cautionaryNotes: false,
      seabedFeatures: false,
      dataAccuracyNotes: false,
    }).length ===
      MLT_MARITIME_BOUNDARY_CLASSES.length +
        MLT_RESTRICTED_AREA_CLASSES.length +
        MLT_CAUTIONARY_NOTE_CLASSES.length +
        MLT_SEABED_FEATURE_CLASSES.length +
        MLT_DATA_ACCURACY_CLASSES.length,
  "each chart-feature switch hides exactly its own family and the off-switches compose",
);
expect(
  JSON.stringify(mltChartLayers(fullMltArchive, palette, { preset: toggledPreset({}) })) ===
    JSON.stringify(defaultPresetLayers),
  "with every chart-feature switch on the layer group is byte-identical to the default",
);
const noBoundaries = mltChartLayers(fullMltArchive, palette, {
  preset: toggledPreset({ maritimeBoundaries: false, restrictedAreas: false, cautionaryNotes: false, seabedFeatures: false, dataAccuracyNotes: false }),
});
expect(
  JSON.stringify(layerById(noBoundaries, "mlt-lines-solid").filter) ===
    JSON.stringify([
      "all",
      ["!=", ["get", "dash"], "dashed"],
      classHiddenFilter(featureHiddenClasses({ ...DEFAULT_CHART_TOGGLES, maritimeBoundaries: false, restrictedAreas: false, cautionaryNotes: false, seabedFeatures: false, dataAccuracyNotes: false })),
    ]) &&
    JSON.stringify(layerById(noBoundaries, "mlt-point-symbols").filter) ===
      JSON.stringify([
        "all",
        pointSymbolCircleFilter(),
        classHiddenFilter(
          featureHiddenClasses({
            ...DEFAULT_CHART_TOGGLES,
            maritimeBoundaries: false,
            restrictedAreas: false,
            cautionaryNotes: false,
            seabedFeatures: false,
            dataAccuracyNotes: false,
          }),
        ),
      ]) &&
    JSON.stringify(layerById(defaultPresetLayers, "mlt-point-symbols").filter) ===
      JSON.stringify(pointSymbolCircleFilter()),
  "a chart-feature switch adds a fail-open class hide-list to the linework and the point marks; the default keeps the plain filters",
);
const baseBoundariesOff = layerById(
  mltChartLayers(fullMltArchive, palette, {
    preset: {
      ...DEFAULT_CHART_PRESET,
      category: "display_base",
      toggles: { ...DEFAULT_CHART_TOGGLES, maritimeBoundaries: false },
    },
  }),
  "mlt-lines-solid",
);
expect(
  JSON.stringify(baseBoundariesOff.filter) ===
    JSON.stringify([
      "all",
      ["all", ["!=", ["get", "dash"], "dashed"], classHiddenFilter(MLT_BASE_HIDDEN_CLASSES)],
      classHiddenFilter(MLT_MARITIME_BOUNDARY_CLASSES),
    ]),
  "in Display Base the chart-feature hide-list composes with the Base class hide-list (both are applied)",
);
const importantOff = mltChartLayers(fullMltArchive, palette, {
  preset: toggledPreset({ textImportant: false }),
});
expect(
  JSON.stringify(layerById(importantOff, "mlt-text").filter) ===
    JSON.stringify(["all", segmentLegendFilter(), classHiddenFilter(MLT_TEXT_IMPORTANT_CLASSES)]) &&
    JSON.stringify(layerById(defaultPresetLayers, "mlt-text").filter) ===
      JSON.stringify(segmentLegendFilter()),
  "the important text group hides its measured classes beside the SEGMENT filter; the default carries the SEGMENT filter alone",
);
const allGroupsOff = mltChartLayers(fullMltArchive, palette, {
  preset: toggledPreset({
    textImportant: false,
    textNames: false,
    lightDescriptions: false,
    textOther: false,
  }),
});
const allGroupsFilter = JSON.parse(JSON.stringify(layerById(allGroupsOff, "mlt-text").filter));
expect(
  allGroupsFilter.length === 6 &&
    allGroupsFilter[0] === "all" &&
    JSON.stringify(allGroupsFilter).includes('"M_NPUB"') &&
    JSON.stringify(allGroupsFilter).includes('"SEAARE"') &&
    JSON.stringify(allGroupsFilter).includes('"LIGHTS"') &&
    JSON.stringify(allGroupsFilter).includes('"SBDARE"'),
  "all four text switches off yields one `all` over the SEGMENT filter and the four group hide-lists",
);
const plainUnderlay = mltChartLayers(fullMltArchive, palette, {
  preset: DEFAULT_CHART_PRESET,
  sourceId: "mlt-backdrop",
  idPrefix: "mlt-backdrop-",
  underlay: true,
});
const featuresOffUnderlay = mltChartLayers(fullMltArchive, palette, {
  preset: toggledPreset({ maritimeBoundaries: false, cautionaryNotes: false }),
  sourceId: "mlt-backdrop",
  idPrefix: "mlt-backdrop-",
  underlay: true,
});
expect(
  JSON.stringify(featuresOffUnderlay.map((layer) => layer.id)) ===
    JSON.stringify(plainUnderlay.map((layer) => layer.id)) &&
    JSON.stringify(layerById(featuresOffUnderlay, "mlt-backdrop-lines-dashed").filter) ===
      JSON.stringify([
        "all",
        ["==", ["get", "dash"], "dashed"],
        classHiddenFilter([
          ...MLT_MARITIME_BOUNDARY_CLASSES,
          ...MLT_CAUTIONARY_NOTE_CLASSES,
        ]),
      ]) &&
    JSON.stringify(
      layerById(
        mltChartLayers(fullMltArchive, palette, {
          preset: toggledPreset({ restrictedAreas: false }),
          sourceId: "mlt-backdrop",
          idPrefix: "mlt-backdrop-",
          underlay: true,
        }),
        "mlt-backdrop-point-symbols",
      ).filter,
    ) ===
      JSON.stringify([
        "all",
        pointSymbolCircleFilter(),
        classHiddenFilter(MLT_RESTRICTED_AREA_CLASSES),
      ]),
  "the mlt-backdrop-* tier mirrors the chart-feature hide-lists (one builder, same layer ids)",
);
expect(
  JSON.stringify(
    stylePresetKey({
      ...DEFAULT_CHART_PRESET,
      toggles: { ...DEFAULT_CHART_TOGGLES, maritimeBoundaries: false },
    }),
  ) !== JSON.stringify(stylePresetKey(DEFAULT_CHART_PRESET)) &&
    stylePresetKey(DEFAULT_CHART_PRESET).split("/")[6].length === 15,
  "every chart-feature and text toggle is one bit of the preset key (15 bits)",
);

/* 13 — specialty overlay adapter seam (BOEM lease blocks, USACE survey) -------------------- */

const overlayCoverage = (archiveId, kind) => ({
  archive_id: archiveId,
  title: `Overlay ${archiveId}`,
  kind,
  role: "overlay",
  tile_type: "mvt",
  bounds: { min_longitude: -98, min_latitude: 25, max_longitude: -88, max_latitude: 30 },
  min_zoom: 6,
  max_zoom: 14,
  band: "",
  band_priority: null,
  installed_epoch_secs: 0,
  catalog_issued_epoch_secs: 0,
  catalog_entry_id: "",
  source_revision: "",
  is_active: false,
});

expect(
  JSON.stringify(CHART_OVERLAY_IDS) === JSON.stringify(["boem_blocks", "usace_survey"]) &&
    JSON.stringify(CHART_OVERLAY_ADAPTERS.map((a) => a.id)) === JSON.stringify([...CHART_OVERLAY_IDS]) &&
    JSON.stringify(CHART_OVERLAY_ADAPTERS.map((a) => a.kind)) ===
      JSON.stringify(["boem-blocks", "usace-survey"]) &&
    CHART_OVERLAY_ADAPTERS.every((a) => a.installable === true) &&
    CHART_OVERLAY_ADAPTERS.every((a) => isOverlayArchiveKind(a.kind)) &&
    !isOverlayArchiveKind("s57-pmtiles") &&
    !isOverlayArchiveKind("raster-tiles") &&
    CHART_OVERLAY_ADAPTERS.every((a) => overlayAdapter(a.id) === a),
  "the overlay registry names BOEM lease blocks and USACE survey, both installable through the ordinary archive flow (no second installer UI) and never an active chart kind",
);
expect(
  CHART_OVERLAY_ADAPTERS.every((a) => a.slot === CHART_OVERLAY_SLOT && a.slot === "overlay-vectors") &&
    new Set(CHART_OVERLAY_ADAPTERS.map((a) => a.sourceId)).size === CHART_OVERLAY_ADAPTERS.length &&
    new Set(CHART_OVERLAY_ADAPTERS.map((a) => a.layerPrefix)).size === CHART_OVERLAY_ADAPTERS.length &&
    CHART_OVERLAY_ADAPTERS.every((a) => a.sourceId.startsWith("overlay-") && a.layerPrefix.startsWith("overlay-")) &&
    CHART_OVERLAY_ADAPTERS.every((a) => !["chart", "mlt-backdrop", "backdrop", "chart-coverage"].includes(a.sourceId)),
  "overlay sources and layers are namespaced (overlay-<id>) and never collide with the chart's own source ids",
);
expect(
  JSON.stringify(OVERLAY_INSPECT_SOURCES) === JSON.stringify(CHART_OVERLAY_ADAPTERS.map((a) => a.sourceId)) &&
    OVERLAY_INSPECT_SOURCES.every((source) => isOverlaySourceId(source)) &&
    !isOverlaySourceId("chart") &&
    !isOverlaySourceId("chart-coverage") &&
    !isOverlaySourceId("mlt-backdrop") &&
    !isOverlaySourceId("overlay") &&
    !isOverlaySourceId("") &&
    !isOverlaySourceId(null),
  "the inspection door admits exactly the overlay source ids beside the chart source",
);
expect(
  CHART_INSPECT_SOURCE === "chart" &&
    isInspectableFeature({ source: "chart", sourceLayer: "lines" }) &&
    isInspectableFeature({ source: "mlt-cell-89c13976bd8419cf", sourceLayer: "lines" }) &&
    // R5: an overlay's own source is admitted only when the caller opted in (`includeOverlays`,
    // the persisted `overlay_inspect` switch — off by default).
    !isInspectableFeature({ source: "overlay-boem_blocks", sourceLayer: "boem_blocks" }) &&
    !isInspectableFeature({ source: "overlay-usace_survey", sourceLayer: "usace_survey" }) &&
    isInspectableFeature({ source: "overlay-boem_blocks", sourceLayer: "boem_blocks" }, true) &&
    isInspectableFeature({ source: "overlay-usace_survey", sourceLayer: "usace_survey" }, true) &&
    !isInspectableFeature({ source: "mlt-backdrop", sourceLayer: "lines" }, true) &&
    !isInspectableFeature({ source: "backdrop", sourceLayer: "land" }, true) &&
    !isInspectableFeature({ source: "chart-coverage", sourceLayer: "coverage" }, true) &&
    !isInspectableFeature({ source: "overlay-unregistered", sourceLayer: "boem_blocks" }, true),
  "CHART_INSPECT_SOURCE stays \"chart\"; the composited cells are inspectable, an overlay's own source only when the operator opted in, and nothing else becomes so",
);
const overlayInspectHits = [
  { source: "chart", sourceLayer: "soundings", geometry: { type: "Point" }, properties: { class: "SOUNDG", depth: 12.3 } },
  { source: "overlay-boem_blocks", sourceLayer: "boem_blocks", geometry: { type: "Polygon" }, properties: { block: "N1", royalty: 0.125 } },
  { source: "mlt-backdrop", sourceLayer: "lines", geometry: { type: "LineString" }, properties: { class: "COALNE" } },
];
// Default: chart rows only — the overlay never shadows or clutters the S-57 inspection.
const overlayInspectDefault = inspectRows(overlayInspectHits);
expect(
  overlayInspectDefault.length === 1 &&
    overlayInspectDefault[0].source_layer === "soundings" &&
    inspectAt(overlayInspectHits, { longitude: -90, latitude: 29 }, 12).dropped === 2,
  "by default a click returns the chart's own rows only — the overlay and the underlay are both dropped",
);
// Opt-in (`overlay_inspect`): the overlay's rows join, after the chart rows in the rank order.
const overlayInspectRows = inspectRows(overlayInspectHits, undefined, undefined, true);
expect(
  overlayInspectRows.length === 2 &&
    overlayInspectRows[0].source_layer === "soundings" &&
    overlayInspectRows[1].source_layer === "boem_blocks" &&
    overlayInspectRows[1].properties.some((fact) => fact.key === "block" && fact.value === "N1") &&
    inspectAt(overlayInspectHits, { longitude: -90, latitude: 29 }, 12, undefined, true).dropped === 1 &&
    inspectRows(overlayInspectHits, undefined, compositedInspectRank([]), true)[0].source_layer ===
      "soundings",
  "with overlay inspection on, a click returns the chart rows plus the overlay rows (ranked after the chart), still dropping the underlay",
);
expect(
  JSON.stringify(resolveOverlays([], DEFAULT_OVERLAY_VISIBILITY).map((r) => r.state)) ===
    JSON.stringify(["not-installed", "not-installed"]) &&
    resolveOverlays([], DEFAULT_OVERLAY_VISIBILITY).every((r) => r.archive === null) &&
    activeOverlays(resolveOverlays([], DEFAULT_OVERLAY_VISIBILITY)).length === 0,
  "with no overlay archive installed every adapter resolves to not-installed and nothing is drawn",
);
const boemCoverage = overlayCoverage("boem-0001", "boem-blocks");
const boemInstalled = resolveOverlays([boemCoverage], DEFAULT_OVERLAY_VISIBILITY);
expect(
  boemInstalled[0].state === "visible" &&
    boemInstalled[0].archive?.archive_id === "boem-0001" &&
    boemInstalled[1].state === "not-installed" &&
    activeOverlays(boemInstalled).length === 1 &&
    activeOverlays(boemInstalled)[0].adapter.id === "boem_blocks",
  "an installed overlay of the adapter's kind resolves visible and is the only overlay the style sees",
);
const boemHidden = resolveOverlays([boemCoverage], { boem_blocks: false, usace_survey: true });
expect(
  boemHidden[0].state === "hidden" &&
    boemHidden[0].archive?.archive_id === "boem-0001" &&
    activeOverlays(boemHidden).length === 0 &&
    // R4: the style and the plan carry EVERY installed overlay with its visibility flag — a hidden
    // one keeps its source and layers (`layout.visibility: "none"`), so hiding it is a layout
    // switch, not a style rebuild.
    installedOverlays(boemHidden).length === 1 &&
    installedOverlays(boemHidden)[0].adapter.id === "boem_blocks" &&
    installedOverlays(boemHidden)[0].archive.archive_id === "boem-0001" &&
    installedOverlays(boemHidden)[0].visible === false &&
    installedOverlays(boemInstalled).length === 1 &&
    installedOverlays(boemInstalled)[0].visible === true &&
    installedOverlays(resolveOverlays([], DEFAULT_OVERLAY_VISIBILITY)).length === 0,
  "hiding an installed overlay keeps its archive, source and layers known (visible=false) — the style carries it with layout.visibility none",
);
const twoBoem = resolveOverlays(
  [overlayCoverage("boem-0002", "boem-blocks"), boemCoverage],
  DEFAULT_OVERLAY_VISIBILITY,
);
expect(
  twoBoem[0].archive?.archive_id === "boem-0001" &&
    resolveOverlays([overlayCoverage("usace-x", "s57-pmtiles")], DEFAULT_OVERLAY_VISIBILITY).every(
      (r) => r.state === "not-installed",
    ),
  "two archives of a kind resolve deterministically (lowest archive id) and another kind never matches",
);
expect(
  overlayVisibilityFromSettings({}).boem_blocks === true &&
    overlayVisibilityFromSettings({}).usace_survey === true &&
    overlayVisibilityFromSettings({ show_boem_blocks: false }).boem_blocks === false &&
    overlayVisibilityFromSettings({ show_boem_blocks: false }).usace_survey === true &&
    overlayVisibilityFromSettings({ show_usace_survey: null }).usace_survey === true &&
    overlayVisibilityFromSettings({ show_boem_blocks: null }).boem_blocks === true,
  "the persisted switches map onto overlay visibility with shown-by-default for a missing or null value",
);
expect(
  OVERLAY_FILL_OPACITY > 0 &&
    OVERLAY_FILL_OPACITY < 0.5 &&
    CHART_OVERLAY_ADAPTERS.every((a) => a.fillRole && a.lineRole),
  "an overlay is a translucent fill (the chart reads through) plus an outline, in palette roles",
);
// R6: legibility at every zoom — a draw floor, a faint low-zoom end of the opacity ramp, a label
// field (BOEM `ac_label`; USACE declares none), a label zoom above the draw floor and a label role.
expect(
  OVERLAY_LOW_ZOOM_FILL_OPACITY > 0 &&
    OVERLAY_LOW_ZOOM_FILL_OPACITY < OVERLAY_FILL_OPACITY &&
    OVERLAY_LOW_ZOOM_LINE_OPACITY > 0 &&
    OVERLAY_LOW_ZOOM_LINE_OPACITY < OVERLAY_LINE_OPACITY &&
    OVERLAY_RAMP_FULL_ZOOM > 0 &&
    CHART_OVERLAY_ADAPTERS.every(
      (a) =>
        Number.isFinite(a.minZoom) &&
        a.minZoom < OVERLAY_RAMP_FULL_ZOOM &&
        a.minZoom < a.labelMinZoom &&
        a.labelMinZoom >= OVERLAY_RAMP_FULL_ZOOM &&
        a.labelRole &&
        (a.labelField === null || typeof a.labelField === "string"),
    ) &&
    CHART_OVERLAY_ADAPTERS.find((a) => a.id === "boem_blocks")?.labelField === "ac_label" &&
    CHART_OVERLAY_ADAPTERS.find((a) => a.id === "usace_survey")?.labelField === null,
  "every overlay adapter declares a draw floor below its label zoom, a label field (BOEM ac_label, USACE none) and a label role, and the low-zoom opacity ramp sits under the full opacity",
);
expect(
  styleModule.includes("overlaySourceAndLayers(") &&
    styleModule.includes("OVERLAY_FILL_OPACITY") &&
    styleModule.includes("slotLayers[CHART_STYLE_SLOTS.overlayVectors].push(...built.layers)") &&
    styleModule.includes("export function overlayLayerIds(adapter: ChartOverlayAdapter): string[]") &&
    styleModule.includes("export function overlayLabelLayerId(adapter: ChartOverlayAdapter): string") &&
    styleModule.includes("if (adapter.labelField !== null) ids.push(overlayLabelLayerId(adapter));") &&
    styleModule.includes("const [fillId, outlineId] = overlayLayerIds(adapter);") &&
    styleModule.includes("id: fillId,") &&
    styleModule.includes("id: outlineId,") &&
    styleModule.includes("id: overlayLabelLayerId(adapter),") &&
    styleModule.includes("...vectorSourceEncoding({ tile_type: archive.tile_type })") &&
    styleModule.includes("overlays: ReadonlyArray<ChartOverlayLayer> = []") &&
    // R4: visibility is `layout.visibility` on both layers — the source stays in the style either
    // way and the ids come from the one `overlayLayerIds` list the apply step flips.
    styleModule.includes('const visibility = overlay.visible ? "visible" : "none";') &&
    (styleModule.match(/layout: { visibility }/g) ?? []).length === 2 &&
    // R6: the draw floor, the low-zoom ramp and the paired collision-aware label layer.
    styleModule.includes("minzoom: adapter.minZoom") &&
    styleModule.includes("minzoom: adapter.labelMinZoom") &&
    styleModule.includes("OVERLAY_LOW_ZOOM_FILL_OPACITY") &&
    styleModule.includes("OVERLAY_LOW_ZOOM_LINE_OPACITY") &&
    styleModule.includes("OVERLAY_RAMP_FULL_ZOOM") &&
    styleModule.includes("if (adapter.labelField !== null) {") &&
    styleModule.includes('"text-allow-overlap": false') &&
    styleModule.includes('"text-optional": true') &&
    styleModule.includes('["get", label.toUpperCase()]') &&
    styleModule.includes("haloFor(palette)"),
  "buildChartStyle composes the overlays into the overlay-vectors slot from namespaced ids with the archive's own tile encoding and visibility as layout.visibility, with a draw-floor minzoom, a low-zoom opacity ramp and a collision-aware symbol label layer",
);
// R2: the dashed coverage outline never names an overlay archive as a chart extent.
expect(
  styleModule.includes('const chartCoverage = coverage.filter((row) => row.role !== "overlay");') &&
    styleModule.includes('.filter((row) => row.role !== "overlay")') &&
    styleModule.includes("coverageFeatureCollection(chartCoverage)"),
  "chartStyle excludes role=overlay rows from coverageFeatureCollection and the chart-coverage source",
);
expect(
  chartView.includes("installedOverlays(overlayResolutions)") &&
    !chartView.includes("activeOverlays("),
  "ChartView hands the plan every installed overlay (visible flag included) — never only the visible subset",
);

if (problems.length > 0) {
  console.error("Chart view-switch FAILED:");
  for (const problem of problems) console.error(`  • ${problem}`);
  process.exit(1);
}

console.log(
  `Chart view-switch OK — ${checks} unit checks (single match, out-of-bounds, zoom mismatch, ` +
    "overlap tie-break, band priority, viewport fallback, MLT encoding + layer group + measured " +
    "color_token/dash/width/text + point_symbols sprite mapping + detail zoom floor on EVERY MLT " +
    "layer + 2-tier mlt-backdrop underlay group (namespaced ids, zoom guards, muted opacities), " +
    "click-to-inspect filter/dedupe/s57/cap); ChartView debounced moveend/zoomend auto-switch " +
    "with programmatic-move + pending-target guards; debounced MLT underlay re-plan with decision " +
    "trace (trigger counter, timer/listener teardown); renderWorldCopies off + bottom-right zoom " +
    "buttons (zoomBy → map.zoomTo, chart_zoom_controls); opening zoom = band floor; single active " +
    "archive preserved.",
);
