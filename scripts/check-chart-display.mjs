#!/usr/bin/env node
/**
 * Chart display gate — the pure Sense → Decide → Apply pipeline (`src/chartViewState.ts`,
 * `src/chartDisplayPlan.ts`) and the wiring of the side-effectful Apply layer
 * (`src/chartDisplayApply.ts`) into `ChartView.tsx`.
 *
 * Phase 2 is behaviour-preserving with a single active source, so this gate exists to keep the
 * extracted logic honest:
 *   1. `senseView` clamps bounds and derives the coverage state exactly as the old view did.
 *   2. `planDisplay` is deterministic/idempotent and mints a structural `planKey` (brightness,
 *      timestamps and reason strings never enter it).
 *   3. `diffDisplayPlan` asks for the minimal operation: brightness is paint-only, an archive or
 *      scheme change is a rebuild, drift is a reconcile.
 *   4. The invariants I1–I10 and the switch precedence/guards hold across a fixture matrix.
 *   5. Static purity: no MapLibre value import, DOM, clock, logging, timers or `localeCompare` in
 *      the Sense/Decide modules; `setStyle`/`jumpTo` live only in Apply; ChartView owns no
 *      style-building call beyond the initial empty style.
 *   6. The viewport-scoped compositing selector (`src/chartComposite.ts`, wired in E2) is pure and
 *      answers a deterministic same-band cell set: sticky slots, zoom deadband, cap, tie-breaks and
 *      a bounded per-candidate trace.
 *
 * Run directly: `npm run check:display`.  The TS modules are imported through Node's type
 * stripping (their runtime imports are extension-qualified for exactly that reason).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { clampViewBounds, coverageStateForView, senseView } from "../src/chartViewState.ts";
import {
  chartPlanNotices,
  diffDisplayPlan,
  planDisplay,
  scaleLockViolationFor,
  zoomBandFor,
} from "../src/chartDisplayPlan.ts";
import { pickChartForView, zoomFitsArchive } from "../src/chartViewSwitch.ts";
import { VRM_EBL_SOURCE_ID, isToolOverlaySourceId } from "../src/vrmEbl.ts";
import { MEASUREMENT_SOURCE_ID } from "../src/chartMeasure.ts";
import {
  CHART_OVERLAY_ADAPTERS,
  DEFAULT_OVERLAY_VISIBILITY,
  activeOverlays,
  installedOverlays,
  isOverlayArchiveKind,
  resolveOverlays,
} from "../src/chartOverlays.ts";
import {
  COMPOSITE_KEEP_MARGIN,
  COMPOSITE_TRACE_LIMIT,
  COMPOSITE_ZOOM_DEADBAND,
  COMPOSITED_CELL_SOURCE_PREFIX,
  MAX_COMPOSITED_CELLS,
  compositedCellLayerPrefix,
  compositedCellSourceId,
  describeCompositedCells,
  selectCompositedCells,
} from "../src/chartComposite.ts";
import {
  MLT_BACKDROP_KEEP_MARGIN,
  MLT_BACKDROP_TRACE_LIMIT,
  MLT_BACKDROP_ZOOM_DEADBAND,
  boundsFinite,
  boundsContainBounds,
  decideMltBackdrop,
  describeMltBackdrop,
  pickMltBackdrop,
  usableMltCoverageRow,
} from "../src/chartMltBackdrop.ts";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => fs.readFileSync(path.join(REPO_ROOT, relative), "utf8");
/** Block and whole-line comments removed, so a comment can never trip a forbidden-token check. */
const stripComments = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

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
const view = (overrides = {}) =>
  senseView({
    center: { longitude: -93.4, latitude: 29.55 },
    zoom: 11,
    west: -93.8,
    south: 29.3,
    east: -93.2,
    north: 29.8,
    takenAtEpochSecs: 1_800_000_000,
    ...overrides,
  });
const archiveInfo = (id, overrides = {}) => ({
  archive_id: id,
  file_name: `${id}.pmtiles`,
  bytes: 1000,
  title: `Chart ${id}`,
  min_zoom: 9,
  max_zoom: 15,
  bounds: bounds(-93.6, 29.4, -93.3, 29.7),
  center_longitude: -93.45,
  center_latitude: 29.55,
  center_zoom: 11,
  tile_type: "mvt",
  archive_tile_compression: "gzip",
  content_type: "application/vnd.mapbox-vector-tile",
  content_encoding: "identity",
  clustered: true,
  vector_layers: ["depare", "soundg"],
  vector_layer_zoom: [
    { id: "depare", min_zoom: 9, max_zoom: 15 },
    { id: "soundg", min_zoom: 13, max_zoom: 15 },
  ],
  has_soundings: true,
  sounding_datum: "",
  vertical_datum: "",
  datum_provenance: "none",
  datum_conflict: false,
  datum_notice: "",
  cscl: 0,
  band: "",
  addressed_tiles: 10,
  ...overrides,
});
const coverage = (id, overrides = {}) => ({
  archive_id: id,
  title: `Chart ${id}`,
  kind: "s57-pmtiles",
  role: "navigation",
  tile_type: "mvt",
  bounds: bounds(-93.6, 29.4, -93.3, 29.7),
  min_zoom: 9,
  max_zoom: 15,
  band: "",
  band_priority: null,
  installed_epoch_secs: 100,
  catalog_issued_epoch_secs: 0,
  catalog_entry_id: "",
  source_revision: "",
  is_active: false,
  ...overrides,
});
const display = (overrides = {}) => ({ scheme: "day", brightness: 1, ...overrides });
const guards = (overrides = {}) => ({
  programmaticMove: false,
  inFlightTarget: null,
  keepViewArchiveId: null,
  ...overrides,
});
const intent = (overrides = {}) => ({
  autoSwitch: true,
  pinnedArchiveId: null,
  scaleLockEnabled: false,
  lockedArchiveId: null,
  lockedZoomBand: null,
  ...overrides,
});
const baseInput = (overrides = {}) => ({
  view: view(),
  archives: [coverage("a", { is_active: true })],
  active: archiveInfo("a"),
  backdrop: null,
  display: display(),
  guards: guards(),
  intent: intent(),
  noArchiveReason: null,
  backdropReason: null,
  ...overrides,
});
const appliedOf = (plan) => ({
  planKey: plan.planKey,
  structureKey: plan.structureKey,
  archiveId: plan.activeArchiveId,
  mltBackdropArchiveId: plan.mltBackdropArchiveId,
  compositedCellIds: plan.compositedCellIds,
  backdropArchiveId: plan.backdropArchiveId,
  coverageArchiveIds: plan.coverageArchiveIds,
  display: plan.display,
  sourceIds: plan.sources,
  overlayVisibility: plan.overlayVisibility,
});

/* 2 — Sense: clamping and coverage state --------------------------------------- */

const ordinary = view();
expect(ordinary.bounds?.min_longitude === -93.8, "senseView must keep an ordinary west edge");
expect(ordinary.bounds?.max_latitude === 29.8, "senseView must keep an ordinary north edge");
const wrapped = view({ west: 170, east: -170, south: -10, north: 10 });
expect(
  wrapped.bounds?.min_longitude === -180 && wrapped.bounds?.max_longitude === 180,
  "a wrapped (west > east) viewport must answer the whole world",
);
expect(
  wrapped.bounds?.min_latitude === -85.0511 && wrapped.bounds?.max_latitude === 85.0511,
  "a wrapped viewport uses the whole-world latitude box",
);
const wide = view({ west: -200, east: 200 });
expect(
  wide.bounds?.min_longitude === -180 && wide.bounds?.max_longitude === 180,
  "a viewport wider than the globe must answer the whole world",
);
const clamped = clampViewBounds({ west: -190, south: -95, east: 190, north: 95 });
expect(
  clamped?.min_longitude === -180 && clamped?.max_longitude === 180 && clamped?.min_latitude === -85.0511 && clamped?.max_latitude === 85.0511,
  "clampViewBounds applies the whole-world rule to a viewport wider than the globe",
);
const narrowClamp = clampViewBounds({ west: -100, south: -95, east: -99, north: 95 });
expect(
  narrowClamp?.min_latitude === -90 && narrowClamp?.max_latitude === 90,
  "clampViewBounds clamps ordinary corners to ±90 latitude",
);
const unreadable = view({ west: Number.NaN });
expect(unreadable.bounds === null && unreadable.extent === null, "a non-finite viewport has no bounds and no extent");
expect(view({ takenAtEpochSecs: Number.NaN }).takenAtEpochSecs === 0, "a non-finite epoch is normalised to 0");
const onlyArchive = archiveInfo("a");
expect(coverageStateForView(view({ zoom: 8 }), onlyArchive) === "below-scale", "zoom below min_zoom is below-scale");
expect(coverageStateForView(view(), onlyArchive) === "in", "an intersecting view is in coverage");
expect(
  coverageStateForView(
    view({ west: 10, south: 10, east: 11, north: 11, center: { longitude: 10.5, latitude: 10.5 } }),
    onlyArchive,
  ) === "outside",
  "a disjoint view is outside coverage",
);
expect(coverageStateForView(wrapped, onlyArchive) === "in", "a wrapped viewport is never reported outside");
expect(coverageStateForView(view(), null) === "in", "no active archive answers in — there is no chart to be outside of");
expect(
  coverageStateForView(unreadable, onlyArchive) === "in",
  "an unreadable extent answers in, never a fabricated outside",
);

/* 3 — Decide: determinism, planKey and diff minimal-op ------------------------- */

const planA = planDisplay(baseInput());
const planB = planDisplay(baseInput());
expect(JSON.stringify(planA) === JSON.stringify(planB), "planDisplay must be deterministic over the same input");
expect(planA.planKey === planB.planKey, "planKey must be identical for identical structure");
expect(
  planDisplay(baseInput({ display: display({ brightness: 0.4 }) })).planKey === planA.planKey,
  "planKey must exclude brightness (paint-only)",
);
expect(
  planDisplay(baseInput({ view: view({ takenAtEpochSecs: 42 }) })).planKey === planA.planKey,
  "planKey must exclude the snapshot timestamp",
);
expect(
  planDisplay(baseInput({ noArchiveReason: "a reason string" })).planKey === planA.planKey,
  "planKey must exclude reason strings",
);
expect(
  planDisplay(baseInput({ display: display({ scheme: "dusk" }) })).planKey !== planA.planKey,
  "planKey must change with the scheme",
);
// The S-52 preset (display category, depth shading, contour thresholds) is structural: it changes
// which layers exist and what the depth step paints, so it enters the plan key — and a preset
// change must ask for a reconcile rebuild, never a paint-only pass.
const basePreset = planDisplay(baseInput()).stylePreset;
expect(
  basePreset.category === "display_other" &&
    basePreset.shades === 4 &&
    basePreset.contours.shallow === 5 &&
    basePreset.contours.safety === 10 &&
    basePreset.contours.deep === 30,
  "an input without a preset plans the default (Other, four shades, 5/10/30 m)",
);
expect(
  planDisplay(baseInput({ stylePreset: undefined })).planKey === planA.planKey,
  "an absent preset keeps the same structural plan key as the default",
);
const baseCategoryPlan = planDisplay(
  baseInput({ stylePreset: { ...basePreset, category: "display_base" } }),
);
expect(
  baseCategoryPlan.planKey !== planA.planKey,
  "planKey must change with the display category",
);
const categoryDiff = diffDisplayPlan(appliedOf(planA), baseCategoryPlan);
expect(
  categoryDiff.needsStyleRebuild &&
    categoryDiff.rebuildReason === "reconcile" &&
    !categoryDiff.paintOnly,
  "a display-category change must ask for a style rebuild (reconcile), never paint-only",
);
expect(
  planDisplay(baseInput({ stylePreset: { ...basePreset, shades: 2 } })).planKey !== planA.planKey,
  "planKey must change with the depth shading mode",
);
expect(
  planDisplay(baseInput({ stylePreset: { ...basePreset, contours: { shallow: 5, safety: 12, deep: 30 } } }))
    .planKey !== planA.planKey,
  "planKey must change with a contour threshold",
);
expect(
  planDisplay(baseInput({ stylePreset: { ...basePreset, shadows: 1 } })).planKey === planA.planKey,
  "an unknown preset field is ignored — the plan key stays structural",
);
// The sounding unit and rounding are part of the preset: the chart's own numerals change with
// them, so a unit or rounding change must rebuild the style (reconcile), never paint-only.
expect(
  basePreset.sounding.unit === "m" &&
    basePreset.sounding.round === false &&
    planDisplay(baseInput({ stylePreset: { ...basePreset, sounding: { unit: "ft", round: false } } }))
      .planKey !== planA.planKey &&
    planDisplay(baseInput({ stylePreset: { ...basePreset, sounding: { unit: "m", round: true } } }))
      .planKey !== planA.planKey,
  "the sounding unit and the rounding flag enter the plan key (a change rebuilds the canvas labels)",
);
const soundingDiff = diffDisplayPlan(
  appliedOf(planA),
  planDisplay(baseInput({ stylePreset: { ...basePreset, sounding: { unit: "ft", round: false } } })),
);
expect(
  soundingDiff.needsStyleRebuild &&
    soundingDiff.rebuildReason === "reconcile" &&
    !soundingDiff.paintOnly,
  "a sounding-unit change must ask for a reconcile style rebuild, never a paint-only pass",
);
// Every mariner toggle is part of the preset identity: flipping any one moves the plan key, so the
// style rebuilds (reconcile) and the canvas changes with it.
for (const [label, toggles] of [
  ["pipelines", { pipelines: false }],
  ["cables", { cables: false }],
  ["sector lines", { fullSectorLines: true }],
  ["text names", { textNames: false }],
  ["light descriptions", { lightDescriptions: false }],
  ["other text", { textOther: false }],
  ["overscale", { overscale: false }],
  ["fairway highlight", { highlightSafetyFairways: true }],
  ["base utilities", { allowBaseUtilities: true }],
  ["maritime boundaries", { maritimeBoundaries: false }],
  ["restricted areas", { restrictedAreas: false }],
  ["cautionary notes", { cautionaryNotes: false }],
  ["seabed features", { seabedFeatures: false }],
  ["data accuracy notes", { dataAccuracyNotes: false }],
  ["important text", { textImportant: false }],
  ["boundary style", { boundaryStyle: "symbolized" }],
  ["point symbol style", { pointSymbolStyle: "paper_chart" }],
]) {
  const flipped = planDisplay(
    baseInput({
      stylePreset: { ...basePreset, toggles: { ...basePreset.toggles, ...toggles } },
    }),
  );
  expect(
    flipped.planKey !== planA.planKey,
    `the ${label} toggle must move the plan key (a reconcile rebuild)`,
  );
}
expect(
  basePreset.toggles.pipelines === true &&
    basePreset.toggles.cables === true &&
    basePreset.toggles.fullSectorLines === false &&
    basePreset.toggles.textNames === true &&
    basePreset.toggles.lightDescriptions === true &&
    basePreset.toggles.textOther === true &&
    basePreset.toggles.overscale === true &&
    basePreset.toggles.highlightSafetyFairways === false &&
    basePreset.toggles.allowBaseUtilities === false &&
    basePreset.toggles.maritimeBoundaries === true &&
    basePreset.toggles.restrictedAreas === true &&
    basePreset.toggles.cautionaryNotes === true &&
    basePreset.toggles.seabedFeatures === true &&
    basePreset.toggles.dataAccuracyNotes === true &&
    basePreset.toggles.textImportant === true &&
    basePreset.toggles.boundaryStyle === "plain" &&
    basePreset.toggles.pointSymbolStyle === "simplified",
  "an input without toggles plans the documented defaults (today's chart)",
);
// Specialty overlays (`chartOverlays`): an **installed** overlay adds its own namespaced source
// after the chart's four and enters the plan key — so installing one is a `reconcile` rebuild.
// Visibility is NOT structural: a hidden overlay keeps its source and its layers
// (`layout.visibility: "none"`), so hiding one is a `layoutOnly` switch on layers the style already
// carries — no `setStyle`, no symbol re-registration, no camera move.  An adapter with no archive of
// its kind adds nothing at all.
const boemRow = coverage("ov-boem", { kind: "boem-blocks", role: "overlay" });
const overlayPlan = planDisplay(
  baseInput({ overlays: installedOverlays(resolveOverlays([boemRow], DEFAULT_OVERLAY_VISIBILITY)) }),
);
expect(
  overlayPlan.overlays.length === 1 &&
    overlayPlan.overlays[0].adapter.id === "boem_blocks" &&
    overlayPlan.overlays[0].visible === true &&
    CHART_OVERLAY_ADAPTERS.some((adapter) => adapter.id === overlayPlan.overlays[0].adapter.id) &&
    JSON.stringify(overlayPlan.sources) ===
      JSON.stringify(["chart", "chart-coverage", "overlay-boem_blocks"]) &&
    overlayPlan.overlayVisibility === "boem_blocks=1" &&
    overlayPlan.planKey !== planA.planKey,
  "an installed overlay adds its namespaced source after chart-coverage, states boem_blocks=1 and moves the plan key",
);
const overlayRebuild = diffDisplayPlan(appliedOf(planA), overlayPlan);
expect(
  overlayRebuild.needsStyleRebuild &&
    overlayRebuild.rebuildReason === "reconcile" &&
    !overlayRebuild.paintOnly &&
    !overlayRebuild.layoutOnly,
  "installing an overlay asks for a reconcile style rebuild (it adds a source and two layers)",
);
const hiddenOverlayPlan = planDisplay(
  baseInput({
    overlays: installedOverlays(
      resolveOverlays([boemRow], { boem_blocks: false, usace_survey: true }),
    ),
  }),
);
expect(
  hiddenOverlayPlan.overlays.length === 1 &&
    hiddenOverlayPlan.overlays[0].visible === false &&
    hiddenOverlayPlan.overlayVisibility === "boem_blocks=0" &&
    JSON.stringify(hiddenOverlayPlan.sources) ===
      JSON.stringify(["chart", "chart-coverage", "overlay-boem_blocks"]) &&
    hiddenOverlayPlan.planKey === overlayPlan.planKey,
  "a hidden overlay keeps its source and its structural plan key — only its visibility flag differs",
);
const hideToggle = diffDisplayPlan(appliedOf(overlayPlan), hiddenOverlayPlan);
expect(
  !hideToggle.needsStyleRebuild &&
    hideToggle.rebuildReason === null &&
    hideToggle.layoutOnly &&
    !hideToggle.paintOnly &&
    !hideToggle.planKeyChanged,
  "hiding an installed overlay is a layoutOnly switch (setLayoutProperty on the layers already in the style) — never a rebuild",
);
const showToggle = diffDisplayPlan(appliedOf(hiddenOverlayPlan), overlayPlan);
expect(
  !showToggle.needsStyleRebuild && showToggle.layoutOnly && !showToggle.planKeyChanged,
  "showing it again is the same layoutOnly switch in the other direction",
);
// An installed overlay archive resolves `not-installed` → `visible` / `hidden` by its kind, and it
// is never a candidate for the active chart: the store refuses to activate one and the viewport
// pick filters overlay kinds out (so auto-switch can never propose a BOEM/USACE archive).
expect(
  resolveOverlays([boemRow], DEFAULT_OVERLAY_VISIBILITY).map((r) => r.state).join(",") ===
    "visible,not-installed" &&
    resolveOverlays([boemRow], { boem_blocks: false, usace_survey: true })[0].state === "hidden" &&
    isOverlayArchiveKind("boem-blocks") &&
    isOverlayArchiveKind("usace-survey") &&
    !isOverlayArchiveKind("s57-pmtiles"),
  "an installed overlay archive resolves to visible or hidden by its kind, never not-installed",
);
const overlayOnlyPlan = planDisplay(
  baseInput({
    archives: [coverage("ov-only", { kind: "boem-blocks", role: "overlay", bounds: bounds(-94, 29, -93, 30) })],
    active: archiveInfo("a"),
  }),
);
expect(
  overlayOnlyPlan.switchDecision.action === "none" &&
    overlayOnlyPlan.switchDecision.reason === "no installed archives to choose from" &&
    overlayOnlyPlan.switchDecision.blockedBy === null,
  "an installed overlay archive is never a viewport-switch candidate (it is not a chart)",
);
// R2 — the chart role is the one discriminator: `ChartCoverage.role === "overlay"` excludes a row
// from every viewport calculation (switch, compositing, underlay, coverage outline), whatever its
// `kind` string says; and only the role does.
const overlayRoleRow = coverage("ov-role", {
  kind: "s57-pmtiles",
  role: "overlay",
  tile_type: "mlt",
  band: "harbour",
  band_priority: 4,
  min_zoom: 12,
  max_zoom: 16,
  bounds: bounds(-94.5, 28.5, -92.5, 30.5),
});
expect(
  pickChartForView([overlayRoleRow], { longitude: -93.45, latitude: 29.55 }, 13) === null &&
    pickChartForView(
      [overlayRoleRow, coverage("nav-chart", { min_zoom: 9, max_zoom: 15 })],
      { longitude: -93.45, latitude: 29.55 },
      13,
    )?.archive_id === "nav-chart",
  "pickChartForView refuses every role=overlay row (even one whose kind says s57-pmtiles) and still picks the navigation chart",
);
const overlayRoleOnlyPlan = planDisplay(
  baseInput({ archives: [overlayRoleRow], active: archiveInfo("a") }),
);
expect(
  overlayRoleOnlyPlan.switchDecision.reason === "no installed archives to choose from",
  "decideSwitch filters on role: a role=overlay row is not a switch candidate even when its kind string says s57-pmtiles",
);
expect(
  !planDisplay(
    baseInput({ archives: [coverage("a", { is_active: true }), overlayRoleRow], active: archiveInfo("a") }),
  ).coverageArchiveIds.includes("ov-role"),
  "a role=overlay row is never a chart-coverage outline id in the plan",
);
const overlayCellDecision = selectCompositedCells({
  active: archiveInfo("harbour-mlt", {
    tile_type: "mlt",
    band: "general",
    min_zoom: 0,
    max_zoom: 16,
    bounds: bounds(-93.5, 29.5, -93.35, 29.6),
  }),
  archives: [
    coverage("harbour-mlt", {
      tile_type: "mlt",
      band: "harbour",
      band_priority: 4,
      min_zoom: 13,
      max_zoom: 16,
      bounds: bounds(-93.5, 29.5, -93.35, 29.6),
      is_active: true,
    }),
    overlayRoleRow,
  ],
  view: view({ zoom: 13 }),
});
expect(
  overlayCellDecision.cells.length === 0 &&
    overlayCellDecision.candidates.some(
      (candidate) =>
        candidate.archive_id === "ov-role" && candidate.verdict.includes("overlay archive"),
    ),
  "a role=overlay MLT row with the same band is never a composited chart cell (the trace names it)",
);
const overlayUnderlayDecision = decideMltBackdrop({
  active: archiveInfo("harbour-mlt", {
    tile_type: "mlt",
    band: "general",
    min_zoom: 0,
    max_zoom: 16,
    bounds: bounds(-93.5, 29.5, -93.35, 29.6),
  }),
  archives: [
    coverage("harbour-mlt", {
      tile_type: "mlt",
      band: "harbour",
      band_priority: 4,
      min_zoom: 13,
      max_zoom: 16,
      bounds: bounds(-93.5, 29.5, -93.35, 29.6),
      is_active: true,
    }),
    overlayRoleRow,
  ],
  view: view({ zoom: 11 }),
});
expect(
  overlayUnderlayDecision.archive === null &&
    overlayUnderlayDecision.candidates.some(
      (candidate) =>
        candidate.archive_id === "ov-role" && candidate.verdict.includes("overlay archive"),
    ),
  "a role=overlay MLT row is never the MLT underlay (the trace names it)",
);
expect(
  CHART_OVERLAY_ADAPTERS.every(
    (adapter) =>
      Number.isFinite(adapter.minZoom) &&
      adapter.minZoom < adapter.labelMinZoom &&
      adapter.labelRole &&
      (adapter.labelField === null || typeof adapter.labelField === "string"),
  ) &&
    CHART_OVERLAY_ADAPTERS.find((adapter) => adapter.id === "boem_blocks")?.labelField ===
      "ac_label" &&
    CHART_OVERLAY_ADAPTERS.find((adapter) => adapter.id === "usace_survey")?.labelField === null,
  "every overlay adapter declares its draw floor, a label field (BOEM ac_label, USACE none) and a label role",
);
expect(
  planDisplay(baseInput({ overlays: [] })).planKey === planA.planKey &&
    planDisplay(baseInput()).planKey === planA.planKey &&
    activeOverlays(resolveOverlays([], DEFAULT_OVERLAY_VISIBILITY)).length === 0 &&
    installedOverlays(resolveOverlays([], DEFAULT_OVERLAY_VISIBILITY)).length === 0 &&
    planDisplay(
      baseInput({ overlays: installedOverlays(resolveOverlays([], DEFAULT_OVERLAY_VISIBILITY)) }),
    ).planKey === planA.planKey,
  "an input without overlays (or with none installed) plans today's map",
);

// The overscale notice: warning, id `chart-overscale`, the archive's native ceiling in the copy,
// and absent when the upstream `show_overscale` gate is off or there is no chart.
const overscaleNotices = chartPlanNotices({
  active: archiveInfo("a"),
  backdrop: null,
  coverageState: "in",
  overscale: true,
});
const overscaleNotice = overscaleNotices.find((notice) => notice.id === "chart-overscale");
expect(
  overscaleNotices.length === 1 &&
    overscaleNotice?.level === "warning" &&
    overscaleNotice.title === "Overscale" &&
    overscaleNotice.message.includes("z15") &&
    overscaleNotice.message.includes("interpolated"),
  `an overscale view carries the chart-overscale warning naming the archive's max_zoom (got ${JSON.stringify(overscaleNotice)})`,
);
expect(
  !chartPlanNotices({ active: archiveInfo("a"), backdrop: null, coverageState: "in", overscale: false }).some(
    (notice) => notice.id === "chart-overscale",
  ) &&
    !chartPlanNotices({ active: null, backdrop: null, coverageState: "in", overscale: true }).some(
      (notice) => notice.id === "chart-overscale",
    ) &&
    !chartPlanNotices({ active: archiveInfo("a"), backdrop: null, coverageState: "in" }).some(
      (notice) => notice.id === "chart-overscale",
    ),
  "no overscale notice when the switch is off, when there is no chart, or when the input omits it",
);
expect(
  planDisplay(baseInput({ archives: [coverage("a", { is_active: true }), coverage("b")] })).planKey !== planA.planKey,
  "planKey must change when the installed coverage set changes",
);
const sameApplied = diffDisplayPlan(appliedOf(planA), planA);
expect(
  !sameApplied.planKeyChanged &&
    !sameApplied.needsStyleRebuild &&
    !sameApplied.paintOnly &&
    !sameApplied.layoutOnly,
  "an unchanged plan must be a no-op (no rebuild, no paint, no layout switch)",
);
const dimmedPlan = planDisplay(baseInput({ display: display({ brightness: 0.6 }) }));
const dimDiff = diffDisplayPlan(appliedOf(planA), dimmedPlan);
expect(
  dimDiff.paintOnly &&
    !dimDiff.needsStyleRebuild &&
    dimDiff.rebuildReason === null &&
    !dimDiff.layoutOnly,
  "brightness alone must be paintOnly (and never a layout switch)",
);
expect(!dimDiff.planKeyChanged, "a brightness change does not change the structural plan key");
const duskPlan = planDisplay(baseInput({ display: display({ scheme: "dusk" }) }));
const duskDiff = diffDisplayPlan(appliedOf(planA), duskPlan);
expect(
  duskDiff.needsStyleRebuild &&
    duskDiff.rebuildReason === "scheme" &&
    !duskDiff.paintOnly &&
    !duskDiff.layoutOnly,
  "a scheme change must ask for a scheme rebuild",
);
const otherArchivePlan = planDisplay(
  baseInput({ archives: [coverage("a", { is_active: true }), coverage("b")], active: archiveInfo("b") }),
);
const archiveDiff = diffDisplayPlan(appliedOf(planA), otherArchivePlan);
expect(
  archiveDiff.needsStyleRebuild && archiveDiff.rebuildReason === "archive" && !archiveDiff.layoutOnly,
  "an archive change must ask for an archive rebuild",
);
const driftDiff = diffDisplayPlan({ ...appliedOf(planA), planKey: "" }, planA);
expect(driftDiff.needsStyleRebuild && driftDiff.rebuildReason === "reconcile", "a missing/drifted plan key must ask for a reconcile rebuild");
const sourceDrift = diffDisplayPlan({ ...appliedOf(planA), sourceIds: [] }, planA);
expect(sourceDrift.needsStyleRebuild && sourceDrift.rebuildReason === "reconcile", "measured source drift must ask for a reconcile rebuild");
const backdropPlan = planDisplay(baseInput({ backdrop: archiveInfo("land", { vector_layers: ["land"], vector_layer_zoom: [] }) }));
const backdropDiff = diffDisplayPlan(appliedOf(planA), backdropPlan);
expect(backdropDiff.rebuildReason === "archive", "an appearing backdrop is part of the archive rebuild");

/* 3b — Decide: the 2-tier MLT underlay ---------------------------------------- */

// Fixtures: an MLT harbour cell in the view, inside a coarser MLT coastal/approach cell, plus a
// non-overlapping MLT overview cell far away.
const mltActive = archiveInfo("harbour-mlt", {
  tile_type: "mlt",
  band: "general",
  min_zoom: 0,
  max_zoom: 16,
  bounds: bounds(-93.5, 29.5, -93.35, 29.6),
});
const coastalRow = coverage("coastal-mlt", {
  tile_type: "mlt",
  band: "coastal",
  band_priority: 2,
  min_zoom: 9,
  max_zoom: 12,
  bounds: bounds(-94.5, 28.5, -92.5, 30.5),
});
const approachRow = coverage("approach-mlt", {
  tile_type: "mlt",
  band: "approach",
  band_priority: 3,
  min_zoom: 11,
  max_zoom: 14,
  bounds: bounds(-94.0, 29.0, -93.0, 30.0),
});
const overviewRow = coverage("overview-mlt", {
  tile_type: "mlt",
  band: "overview",
  band_priority: 0,
  min_zoom: 5,
  max_zoom: 8,
  bounds: bounds(-100, 25, -85, 35),
});
const farRow = coverage("far-mlt", {
  tile_type: "mlt",
  band: "general",
  band_priority: 1,
  min_zoom: 8,
  max_zoom: 10,
  bounds: bounds(10, 10, 12, 12),
});
const harbourRow = coverage("harbour-mlt", {
  tile_type: "mlt",
  band: "harbour",
  band_priority: 4,
  min_zoom: 13,
  max_zoom: 16,
  bounds: mltActive.bounds,
  is_active: true,
});
const mltArchives = [harbourRow, coastalRow, approachRow, overviewRow, farRow];
// The default view() spans -93.8…-93.2 (wider than the harbour cell), so the cell does not fill it.
const mltPlan = planDisplay(
  baseInput({ active: mltActive, archives: mltArchives, view: view({ zoom: 11 }) }),
);
expect(
  mltPlan.mltBackdropArchiveId === "approach-mlt",
  `the finest coarser tier that covers the view wins (got ${mltPlan.mltBackdropArchiveId})`,
);
expect(
  mltPlan.sources.join(",") === "chart,mlt-backdrop,chart-coverage",
  "the underlay source sits between the chart source and the coverage source",
);
expect(
  planDisplay(baseInput({ active: mltActive, archives: mltArchives, view: view({ zoom: 11 }) }))
    .mltBackdropArchiveId === mltPlan.mltBackdropArchiveId,
  "the underlay decision must be deterministic",
);
// A view inside the harbour cell at its band floor needs no underlay.
expect(
  planDisplay(
    baseInput({
      active: mltActive,
      archives: mltArchives,
      view: view({ zoom: 14, west: -93.45, south: 29.52, east: -93.4, north: 29.58 }),
    }),
  ).mltBackdropArchiveId === null,
  "a viewport the active cell fills gets no underlay",
);
// Below the active archive's effective band floor the cell does not fill the view either.
expect(
  planDisplay(
    baseInput({
      active: mltActive,
      archives: mltArchives,
      view: view({ zoom: 12, west: -93.45, south: 29.52, east: -93.4, north: 29.58 }),
    }),
  ).mltBackdropArchiveId !== null,
  "a zoom below the active band floor still asks for the coarser underlay",
);
// An MVT active archive never gets an MLT underlay (the MVT path is untouched).
expect(
  planDisplay(
    baseInput({
      active: archiveInfo("a"),
      archives: [coverage("a", { is_active: true }), coastalRow],
      view: view({ zoom: 11 }),
    }),
  ).mltBackdropArchiveId === null,
  "an MVT active archive never gets an MLT underlay",
);
// A finer sibling is not a backdrop.
expect(
  pickMltBackdrop({
    active: mltActive,
    archives: [
      harbourRow,
      coverage("berthing-mlt", {
        tile_type: "mlt",
        band: "berthing",
        band_priority: 5,
        min_zoom: 15,
        max_zoom: 18,
        bounds: bounds(-94, 29, -93, 30),
      }),
    ],
    view: { zoom: 16, bounds: bounds(-93.8, 29.3, -93.2, 29.8) },
  }) === null,
  "a finer MLT archive is never the underlay",
);
// No candidate overlaps the view → no underlay.
expect(
  pickMltBackdrop({
    active: mltActive,
    archives: [harbourRow, farRow],
    view: { zoom: 9, bounds: bounds(-93.8, 29.3, -93.2, 29.8) },
  }) === null,
  "a coarser archive that does not overlap the view is never the underlay",
);
// A candidate whose band floor sits above the current zoom would draw no tile — skipped.
expect(
  pickMltBackdrop({
    active: mltActive,
    archives: [harbourRow, coastalRow, overviewRow],
    view: { zoom: 6, bounds: bounds(-93.8, 29.3, -93.2, 29.8) },
  })?.archive_id === "overview-mlt",
  "a coarser tier whose min_zoom is above the view zoom is skipped in favour of one that draws",
);
// NaN / null / inverted bounds and zoom ranges are excluded, never guessed.
expect(
  pickMltBackdrop({
    active: mltActive,
    archives: [
      harbourRow,
      coverage("nan-mlt", {
        tile_type: "mlt",
        band: "coastal",
        band_priority: 2,
        min_zoom: 9,
        max_zoom: 12,
        bounds: bounds(Number.NaN, 28.5, -92.5, 30.5),
      }),
      coverage("inverted-zoom-mlt", {
        tile_type: "mlt",
        band: "coastal",
        band_priority: 2,
        min_zoom: 12,
        max_zoom: 9,
        bounds: bounds(-94.5, 28.5, -92.5, 30.5),
      }),
    ],
    view: { zoom: 11, bounds: bounds(-93.8, 29.3, -93.2, 29.8) },
  }) === null,
  "a non-finite bounds or an inverted zoom range disqualifies a candidate",
);
expect(
  !boundsFinite(bounds(Number.NaN, 0, 1, 1)) &&
    !boundsFinite(bounds(5, 0, 1, 1)) &&
    boundsFinite(bounds(0, 0, 1, 1)),
  "boundsFinite rejects NaN and inverted boxes and accepts a real box",
);
expect(
  boundsContainBounds(bounds(0, 0, 10, 10), bounds(1, 1, 9, 9)) &&
    !boundsContainBounds(bounds(0, 0, 10, 10), bounds(1, 1, 11, 9)) &&
    !boundsContainBounds(bounds(Number.NaN, 0, 10, 10), bounds(1, 1, 9, 9)),
  "boundsContainBounds needs both boxes finite and the inner box inside the outer",
);
expect(
  usableMltCoverageRow(coastalRow) &&
    !usableMltCoverageRow(coverage("mvt-row")) &&
    !usableMltCoverageRow(coverage("empty-tier", { tile_type: "" })),
  "only a measured MLT coverage row can be an underlay source",
);
// An unreadable viewport is no evidence of a gap — never an underlay.
expect(
  pickMltBackdrop({ active: mltActive, archives: mltArchives, view: { zoom: 11, bounds: null } }) === null,
  "an unreadable viewport answers no underlay",
);
// The underlay's *presence* is an in-place tier op (`underlayOnly`) when the structure is
// unchanged — turning it off is never a `setStyle`.  Swapping between two underlay ARCHIVES is a
// rebuild (the built style pins the underlay source to one archive id).
const mltPlanApplied = appliedOf(mltPlan);
const mltOffPlan = planDisplay(
  baseInput({
    active: mltActive,
    archives: mltArchives,
    view: view({ zoom: 14, west: -93.45, south: 29.52, east: -93.4, north: 29.58 }),
  }),
);
const underlayDrop = diffDisplayPlan(mltPlanApplied, mltOffPlan);
expect(
  underlayDrop.underlayOnly &&
    !underlayDrop.needsStyleRebuild &&
    underlayDrop.rebuildReason === null,
  "turning the underlay off with the structure unchanged is the incremental underlayOnly op — no setStyle",
);
const underlayBack = diffDisplayPlan(appliedOf(mltOffPlan), mltPlan);
expect(
  underlayBack.underlayOnly && !underlayBack.needsStyleRebuild,
  "turning the underlay back on is the same in-place op in the other direction",
);
expect(
  mltPlan.planKey !== mltOffPlan.planKey,
  "the underlay archive id is part of the structural plan key",
);
expect(
  mltPlan.structureKey === mltOffPlan.structureKey,
  "structureKey excludes the view-derived underlay: the same active archive, scheme, preset, overlays and coverage",
);
const coastalUnderlayPlan = planDisplay(
  baseInput({
    active: mltActive,
    archives: mltArchives,
    view: view({
      zoom: 11,
      center: { longitude: -93.6, latitude: 28.8 },
      west: -93.8,
      south: 28.6,
      east: -93.4,
      north: 29.0,
    }),
  }),
);
expect(
  coastalUnderlayPlan.mltBackdropArchiveId === "coastal-mlt" &&
    mltPlan.mltBackdropArchiveId === "approach-mlt",
  `the two views pick two different underlay archives (got ${coastalUnderlayPlan.mltBackdropArchiveId})`,
);
const underlaySwap = diffDisplayPlan(mltPlanApplied, coastalUnderlayPlan);
expect(
  underlaySwap.rebuildReason === "archive" && !underlaySwap.underlayOnly,
  "swapping the underlay to another archive rebuilds with reason `archive`",
);

// Underlay hysteresis: the incumbent is held under the padded keep box and the zoom deadband, and
// displaced only by a challenger that covers the viewport while the incumbent does not.
const holdView = view({ zoom: 12 }); // approach-mlt (z11-14) is the only covering candidate at z12
const approachOnly = decideMltBackdrop({
  active: mltActive,
  archives: [harbourRow, approachRow, coastalRow],
  view: { zoom: 12, bounds: bounds(-93.8, 29.3, -93.2, 29.8) },
});
expect(
  approachOnly.archive?.archive_id === "approach-mlt",
  "without history the finest coarser covering tier wins (approach-mlt)",
);
// Zoom below approach's floor (10.85): strict rules reject approach, but the incumbent holds
// through the 0.25 deadband — no flip at the floor.
const heldAtFloor = decideMltBackdrop({
  active: mltActive,
  archives: [harbourRow, approachRow, coastalRow],
  view: { zoom: 10.85, bounds: bounds(-93.8, 29.3, -93.2, 29.8) },
  current: "approach-mlt",
});
expect(
  heldAtFloor.archive?.archive_id === "approach-mlt" &&
    (heldAtFloor.candidates.find((candidate) => candidate.archive_id === "approach-mlt")?.verdict ?? "").includes(
      "incumbent held within the zoom deadband",
    ),
  "an incumbent underlay is held through the zoom deadband below its floor",
);
expect(
  (
    decideMltBackdrop({
      active: mltActive,
      archives: [harbourRow, approachRow, coastalRow],
      view: { zoom: 10.85, bounds: bounds(-93.8, 29.3, -93.2, 29.8) },
    }).archive ?? null
  ) === null ||
    decideMltBackdrop({
      active: mltActive,
      archives: [harbourRow, approachRow, coastalRow],
      view: { zoom: 10.85, bounds: bounds(-93.8, 29.3, -93.2, 29.8) },
    }).archive?.archive_id !== "approach-mlt",
  "without an incumbent the same zoom rejects approach (floor z11 > view z10.85)",
);
// A held incumbent that already covers the viewport is not displaced by a challenger that covers
// it too (a marginal overlap lead is not a reason to churn the tier).
const incumbentCovers = decideMltBackdrop({
  active: mltActive,
  archives: [harbourRow, coastalRow, approachRow],
  view: { zoom: 11, bounds: bounds(-93.8, 29.3, -93.2, 29.8) },
  current: "coastal-mlt",
});
expect(
  incumbentCovers.archive?.archive_id === "coastal-mlt" &&
    incumbentCovers.reason.includes("held"),
  "a covering incumbent underlay is held against a finer covering challenger",
);
// A challenger that covers the whole viewport displaces an incumbent that does not: the view runs
// east past approach-mlt's own extent, inside coastal-mlt.
const displaced = decideMltBackdrop({
  active: mltActive,
  archives: [harbourRow, coastalRow, approachRow],
  view: { zoom: 11, bounds: bounds(-93.8, 29.1, -92.6, 29.9) },
  current: "approach-mlt",
});
expect(
  displaced.archive?.archive_id === "coastal-mlt",
  `a covering challenger displaces a non-covering incumbent underlay (got ${displaced.archive?.archive_id})`,
);
expect(
  MLT_BACKDROP_KEEP_MARGIN === 0.15 && MLT_BACKDROP_ZOOM_DEADBAND === 0.25 && holdView.zoom === 12,
  "the underlay hysteresis constants mirror the compositing tier (0.15 keep margin, 0.25 deadband)",
);

// The decision trace: every rejection names its measured reason, so the live debug line says why
// an underlay was not chosen (the operator's z7.5 investigation).
const traceInput = {
  active: mltActive,
  archives: [harbourRow, coastalRow, coverage("far-mvt", { bounds: bounds(10, 10, 12, 12) })],
  view: { zoom: 7.5, bounds: bounds(-93.8, 29.3, -93.2, 29.8) },
};
const traceDecision = decideMltBackdrop(traceInput);
expect(
  traceDecision.archive === null,
  "a coastal row whose floor (9) is above the view zoom (7.5) is not drawn",
);
const floorVerdict =
  traceDecision.candidates.find((candidate) => candidate.archive_id === "coastal-mlt")?.verdict ?? "";
expect(
  floorVerdict.includes("floor z9 > view z7.5"),
  `the trace must name the floor rejection (got ${floorVerdict})`,
);
expect(
  traceDecision.reason.includes("z7.5") && traceDecision.nonMltRows === 1,
  `the null reason names the zoom and the non-MLT row count (got ${traceDecision.reason})`,
);
const traceLine = describeMltBackdrop({
  active: mltActive,
  archives: [harbourRow, coastalRow, overviewRow],
  view: { zoom: 7.5, bounds: bounds(-93.8, 29.3, -93.2, 29.8) },
});
expect(
  traceLine.includes("active harbour-mlt(general, z0-16)") &&
    traceLine.includes("view z7.5") &&
    traceLine.includes("overview-mlt[eligible]") &&
    traceLine.includes("coastal-mlt[floor z9 > view z7.5]"),
  `the trace line must name the inputs, the winner and each candidate verdict (got ${traceLine})`,
);
const fillsDecision = decideMltBackdrop({
  active: mltActive,
  archives: mltArchives,
  view: view({ zoom: 14, west: -93.45, south: 29.52, east: -93.4, north: 29.58 }),
});
expect(
  fillsDecision.archive === null && fillsDecision.reason.includes("fills the viewport"),
  `the fills-viewport decision states its reason (got ${fillsDecision.reason})`,
);
// The trace is bounded (a 341-cell install must not flood the log) and lists eligible rows first.
const manyCoastal = Array.from({ length: MLT_BACKDROP_TRACE_LIMIT + 4 }, (_value, index) =>
  coverage(`coastal-${String(index).padStart(2, "0")}`, {
    tile_type: "mlt",
    band: "coastal",
    band_priority: 2,
    min_zoom: 9,
    max_zoom: 12,
    bounds: bounds(-94.5 + index * 0.01, 28.5, -92.5 + index * 0.01, 30.5),
  }),
);
const boundedDecision = decideMltBackdrop({
  active: mltActive,
  archives: [harbourRow, ...manyCoastal],
  view: { zoom: 11, bounds: bounds(-93.8, 29.3, -93.2, 29.8) },
});
expect(
  boundedDecision.archive !== null &&
    boundedDecision.candidates.length === MLT_BACKDROP_TRACE_LIMIT &&
    boundedDecision.candidates.every((candidate) => candidate.verdict === "eligible"),
  `the trace must be bounded to ${MLT_BACKDROP_TRACE_LIMIT} rows with eligible rows first (got ${boundedDecision.candidates.length})`,
);


/* 3c — Decide: viewport-scoped multi-cell compositing ------------------------- */

// Fixtures: one approach cell as the active chart, four same-band neighbours visible in the view
// (west / east / north / south), one same-band corner cell (north-east), a disjoint cell, an MVT
// row, a coarser and a finer band cell, plus a cell that only enters through the sticky margin and
// one beyond it.  Viewport: lon -90.45…-89.9, lat 29.0…29.5 at z11.
const compositeActive = archiveInfo("cell-active", {
  tile_type: "mlt",
  band: "approach",
  min_zoom: 0,
  max_zoom: 13,
  bounds: bounds(-90.3, 29.1, -90.0, 29.4),
});
const approachCell = (id, boundsValue, overrides = {}) =>
  coverage(id, {
    tile_type: "mlt",
    band: "approach",
    band_priority: 3,
    min_zoom: 11,
    max_zoom: 13,
    bounds: boundsValue,
    ...overrides,
  });
const compositeView = (overrides = {}) =>
  view({
    zoom: 11,
    center: { longitude: -90.2, latitude: 29.25 },
    west: -90.45,
    south: 29.0,
    east: -89.9,
    north: 29.5,
    ...overrides,
  });
const activeCellRow = approachCell("cell-active", bounds(-90.3, 29.1, -90.0, 29.4), {
  is_active: true,
});
const compositeArchives = [
  activeCellRow,
  approachCell("cell-west", bounds(-90.6, 29.1, -90.3, 29.4)),
  approachCell("cell-1", bounds(-90.0, 29.1, -89.7, 29.4)),
  approachCell("cell-2", bounds(-90.3, 29.4, -90.0, 29.7)),
  approachCell("cell-3", bounds(-90.3, 28.8, -90.0, 29.1)),
  approachCell("cell-ne", bounds(-90.0, 29.4, -89.7, 29.7)),
  approachCell("cell-far", bounds(10, 10, 12, 12)),
  approachCell("cell-mvt", bounds(-90.3, 29.1, -90.0, 29.4), { tile_type: "mvt" }),
  approachCell("cell-coastal", bounds(-90.4, 29.0, -89.9, 29.6), {
    band: "coastal",
    band_priority: 2,
  }),
  approachCell("cell-finer", bounds(-90.2, 29.15, -90.1, 29.35), {
    band: "harbour",
    band_priority: 4,
  }),
  approachCell("cell-far-west", bounds(-90.75, 29.1, -90.45, 29.4)),
  approachCell("cell-beyond", bounds(-91.2, 29.1, -90.9, 29.4)),
];
const compositeInput = (overrides = {}) => ({
  active: compositeActive,
  archives: compositeArchives,
  view: compositeView(),
  ...overrides,
});

expect(
  MAX_COMPOSITED_CELLS === 4 &&
    COMPOSITE_KEEP_MARGIN === 0.15 &&
    COMPOSITE_ZOOM_DEADBAND === 0.25 &&
    COMPOSITED_CELL_SOURCE_PREFIX === "mlt-cell-" &&
    COMPOSITE_TRACE_LIMIT === 8,
  "the compositing constants are the measured ones (4 cells, 0.15 keep margin, 0.25 zoom deadband, mlt-cell- prefix)",
);
expect(
  compositedCellSourceId("abc") === "mlt-cell-abc" &&
    compositedCellLayerPrefix("abc") === "mlt-cell-abc-" &&
    compositedCellSourceId("abc") !== "abc" &&
    !compositedCellLayerPrefix("abc").startsWith("mlt-backdrop-"),
  "a composited cell is namespaced mlt-cell-<id> and its layer prefix can never collide with mlt- or mlt-backdrop-",
);
const compositePlan = selectCompositedCells(compositeInput());
expect(
  compositePlan.cells.map((cell) => cell.archive_id).join(",") === "cell-west,cell-3,cell-1,cell-2",
  `the four highest-ranked same-band cells are composited in rank order (got ${compositePlan.cells
    .map((cell) => cell.archive_id)
    .join(",")})`,
);
expect(
  compositePlan.cells.every((cell) => cell.archive_id !== "cell-active"),
  "the active archive keeps the chart source and is never composited beside itself",
);
expect(compositePlan.nonMltRows === 1, "the MVT row is counted, never composited");
expect(
  compositePlan.reason.includes("beyond the 4-cell cap"),
  `the reason names the cells held back by the cap (got ${compositePlan.reason})`,
);
const notSeatedCell = compositePlan.candidates.find((candidate) => candidate.archive_id === "cell-ne");
expect(
  notSeatedCell?.verdict === "eligible (not seated — 4-cell cap)",
  `a cell that qualified but lost its seat says so in the trace (got ${notSeatedCell?.verdict})`,
);
expect(
  compositePlan.candidates.find((candidate) => candidate.archive_id === "cell-far")?.verdict ===
    "outside the view" &&
    compositePlan.candidates.find((candidate) => candidate.archive_id === "cell-coastal")?.verdict ===
      "not the same band (band coastal, priority 2)" &&
    compositePlan.candidates.find((candidate) => candidate.archive_id === "cell-finer")?.verdict ===
      "not the same band (band harbour, priority 4)",
  "a rejected candidate names its measured reason (off-view, coarser band, finer band)",
);
expect(
  !compositePlan.candidates.some((candidate) => candidate.archive_id === "cell-mvt") &&
    compositePlan.cells.every((cell) => cell.tile_type === "mlt"),
  "an MVT row is never a candidate and never composited",
);
// Determinism: identical inputs answer an identical set whatever order the inventory arrives in.
const compositeReversed = selectCompositedCells(
  compositeInput({ archives: [...compositeArchives].reverse() }),
);
expect(
  compositeReversed.cells.map((cell) => cell.archive_id).join(",") ===
    compositePlan.cells.map((cell) => cell.archive_id).join(","),
  "the composited set and its order are deterministic across inventory order",
);

// Anchor refusals: no active archive, a non-MLT active archive, an unrecorded band, an unreadable
// viewport or a non-finite zoom — nothing is guessed.
const noActiveDecision = selectCompositedCells(compositeInput({ active: null }));
expect(
  noActiveDecision.cells.length === 0 && noActiveDecision.reason.includes("no active archive"),
  "no active archive → nothing is composited",
);
const mvtActiveDecision = selectCompositedCells(
  compositeInput({ active: archiveInfo("mvt-active") }),
);
expect(
  mvtActiveDecision.cells.length === 0 && mvtActiveDecision.reason.includes("not MLT"),
  "an MVT active archive gets no same-band cells",
);
const bandlessActive = archiveInfo("bandless", {
  tile_type: "mlt",
  band: "",
  bounds: bounds(-90.3, 29.1, -90.0, 29.4),
});
const bandlessRow = approachCell("bandless", bounds(-90.3, 29.1, -90.0, 29.4), {
  band: "",
  band_priority: null,
  is_active: true,
});
const bandlessDecision = selectCompositedCells(
  compositeInput({ active: bandlessActive, archives: [bandlessRow, ...compositeArchives] }),
);
expect(
  bandlessDecision.cells.length === 0 &&
    bandlessDecision.reason.includes("records no usage band"),
  "an active archive with no recorded band composites nothing — same-band cannot be proven",
);
expect(
  selectCompositedCells(compositeInput({ view: { zoom: 11, bounds: null } })).reason.includes(
    "not readable",
  ) &&
    selectCompositedCells(
      compositeInput({ view: { zoom: 11, bounds: bounds(Number.NaN, 29, -89.9, 29.5) } }),
    ).cells.length === 0 &&
    selectCompositedCells(
      compositeInput({ view: { zoom: Number.NaN, bounds: compositeView().bounds } }),
    ).reason.includes("zoom is not finite"),
  "an unreadable viewport or a non-finite zoom composites nothing",
);

// The floor gate and the zoom deadband across it: entering needs zoom >= floor, a seated cell stays
// while the zoom is within the deadband of its floor and is dropped past it.
const belowFloor = selectCompositedCells(compositeInput({ view: compositeView({ zoom: 10.5 }) }));
expect(
  belowFloor.cells.length === 0 &&
    belowFloor.candidates.find((candidate) => candidate.archive_id === "cell-1")?.verdict ===
      "floor z11 > view z10.5",
  "a cell whose floor sits above the view zoom is not composited and names the floor rejection",
);
const inDeadband = selectCompositedCells(
  compositeInput({ view: compositeView({ zoom: 10.85 }), current: ["cell-west"] }),
);
expect(
  inDeadband.cells.map((cell) => cell.archive_id).join(",") === "cell-west" &&
    (inDeadband.candidates.find((candidate) => candidate.archive_id === "cell-west")?.verdict ?? "")
      .includes("kept within the zoom deadband"),
  "a seated cell stays within the zoom deadband of its floor while a new cell cannot enter",
);
const pastDeadband = selectCompositedCells(
  compositeInput({ view: compositeView({ zoom: 10.7 }), current: ["cell-west"] }),
);
expect(
  pastDeadband.cells.length === 0 &&
    pastDeadband.candidates.find((candidate) => candidate.archive_id === "cell-west")?.verdict ===
      "floor z11 > view z10.7",
  "a seated cell is dropped once the zoom falls past the deadband below its floor",
);

// Sticky slots: a cell in the padded box keeps its seat; one outside it is dropped even when it was
// current; the two sticky cells displace the two lowest-ranked newcomers and the cap still holds.
const stickyDecision = selectCompositedCells(
  compositeInput({ current: ["cell-far-west", "cell-beyond", "cell-ne", "cell-active"] }),
);
expect(
  stickyDecision.cells.map((cell) => cell.archive_id).join(",") ===
    "cell-west,cell-3,cell-ne,cell-far-west",
  `sticky cells hold their seats ahead of higher-ranked newcomers, emitted in canonical rank order (got ${stickyDecision.cells
    .map((cell) => cell.archive_id)
    .join(",")})`,
);
expect(
  !stickyDecision.cells.some((cell) => cell.archive_id === "cell-beyond") &&
    !stickyDecision.reason.includes("cell-beyond"),
  "a seated cell beyond the padded view is dropped even when it was current",
);
expect(
  !stickyDecision.cells.some((cell) => cell.archive_id === "cell-active") &&
    stickyDecision.cells.length === MAX_COMPOSITED_CELLS,
  "the active archive is never seated through `current`, and the cap still holds",
);

// Tie-breaks: identical view overlap → the smaller extent wins; identical extent → the archive id.
const extentTie = selectCompositedCells(
  compositeInput({
    archives: [
      activeCellRow,
      approachCell("cell-t1", bounds(-90.2, 29.0, -90.0, 29.5)),
      approachCell("cell-t2", bounds(-90.2, 28.9, -90.0, 29.6)),
    ],
  }),
);
expect(
  extentTie.cells.map((cell) => cell.archive_id).join(",") === "cell-t1,cell-t2",
  "with identical view overlap the smaller extent is seated first",
);
const idTie = selectCompositedCells(
  compositeInput({
    archives: [
      activeCellRow,
      approachCell("cell-zz", bounds(-90.25, 29.15, -90.05, 29.35)),
      approachCell("cell-aa", bounds(-90.25, 29.15, -90.05, 29.35)),
    ],
  }),
);
expect(
  idTie.cells.map((cell) => cell.archive_id).join(",") === "cell-aa,cell-zz",
  "identical extent and overlap tie-break on the archive id (code-unit order)",
);

// The trace is bounded and lists eligible rows first; the describe line names inputs and verdicts.
const manyApproach = Array.from({ length: COMPOSITE_TRACE_LIMIT + 4 }, (_value, index) =>
  approachCell(
    `cell-${String(index).padStart(2, "0")}`,
    bounds(-90.3 + index * 0.01, 29.1, -89.9 + index * 0.01, 29.4),
  ),
);
const boundedComposite = selectCompositedCells(
  compositeInput({ archives: [activeCellRow, ...manyApproach] }),
);
expect(
  boundedComposite.candidates.length === COMPOSITE_TRACE_LIMIT &&
    boundedComposite.cells.length === MAX_COMPOSITED_CELLS &&
    boundedComposite.candidates
      .slice(0, MAX_COMPOSITED_CELLS)
      .every((candidate) => candidate.verdict.startsWith("eligible")),
  `the compositing trace is bounded to ${COMPOSITE_TRACE_LIMIT} rows with eligible rows first (got ${boundedComposite.candidates.length})`,
);
const compositeLine = describeCompositedCells(compositeInput());
expect(
  compositeLine.includes("active cell-active(approach, z0-13)") &&
    compositeLine.includes("view z11") &&
    compositeLine.includes("→ cell-west,cell-3,cell-1,cell-2") &&
    compositeLine.includes("cell-ne[eligible (not seated — 4-cell cap)]") &&
    compositeLine.includes("non-MLT rows 1"),
  `the compositing trace line names the inputs, the seated cells and each verdict (got ${compositeLine})`,
);

/* 4 — Decide: switch decision precedence, guards and tie-break ---------------- */

// The plan carries the cells: sources in fixed order, the plan key, the sticky hand-off and the
// archive rebuild when membership changes.
const compositedDisplayPlan = planDisplay(
  baseInput({ active: compositeActive, archives: compositeArchives, view: compositeView() }),
);
expect(
  compositedDisplayPlan.compositedCellIds.join(",") === "cell-west,cell-3,cell-1,cell-2",
  `the plan carries the composited cells in rank order (got ${compositedDisplayPlan.compositedCellIds.join(",")})`,
);
expect(
  compositedDisplayPlan.sources.slice(0, 5).join(",") ===
    "chart,mlt-cell-cell-west,mlt-cell-cell-3,mlt-cell-cell-1,mlt-cell-cell-2",
  `the composited cell sources follow the chart source in rank order (got ${compositedDisplayPlan.sources.join(",")})`,
);
expect(
  compositedDisplayPlan.sources.indexOf("chart-coverage") >
    compositedDisplayPlan.sources.indexOf("mlt-cell-cell-2") &&
    compositedDisplayPlan.sources[compositedDisplayPlan.sources.length - 1] === "chart-coverage",
  "the coverage outlines stay above every composited cell and the underlay",
);
const compositedStickyPlan = planDisplay(
  baseInput({
    active: compositeActive,
    archives: compositeArchives,
    view: compositeView(),
    compositedCellIds: ["cell-far-west"],
  }),
);
expect(
  compositedStickyPlan.compositedCellIds.join(",") === "cell-west,cell-3,cell-1,cell-far-west",
  `the previous plan's cells ride along as the selector's sticky slots (got ${compositedStickyPlan.compositedCellIds.join(",")})`,
);
const compositedOffPlan = planDisplay(
  baseInput({ active: compositeActive, archives: compositeArchives, view: compositeView({ zoom: 5 }) }),
);
expect(
  compositedOffPlan.compositedCellIds.length === 0 &&
    compositedDisplayPlan.planKey !== compositedOffPlan.planKey,
  "the composited cell set is part of the structural plan key",
);
const cellsDrop = diffDisplayPlan(appliedOf(compositedDisplayPlan), compositedOffPlan);
expect(
  cellsDrop.compositeOnly && !cellsDrop.needsStyleRebuild && cellsDrop.rebuildReason === null,
  "dropping the composited cells is an in-place tier op (compositeOnly) — never a setStyle",
);
expect(
  compositedDisplayPlan.structureKey === compositedOffPlan.structureKey,
  "structureKey excludes the composited cells: the same active archive, scheme, preset, overlays and coverage",
);
const cellsBack = diffDisplayPlan(appliedOf(compositedOffPlan), compositedDisplayPlan);
expect(
  cellsBack.compositeOnly && !cellsBack.needsStyleRebuild,
  "seating the cells again is the same in-place op in the other direction",
);
expect(
  !diffDisplayPlan(appliedOf(compositedDisplayPlan), compositedDisplayPlan).needsStyleRebuild &&
    !diffDisplayPlan(appliedOf(compositedDisplayPlan), compositedDisplayPlan).compositeOnly,
  "re-planning the same composited set asks for no rebuild and no tier op",
);

const single = planDisplay(baseInput());
expect(single.switchDecision.action === "keep", "the active archive that fits the view keeps its place");
expect(single.switchDecision.blockedBy === null, "a keep decision has no blocker");
const harbour = coverage("harbour", {
  bounds: bounds(-93.5, 29.5, -93.35, 29.6),
  min_zoom: 9,
  max_zoom: 15,
});
const nested = planDisplay(baseInput({ archives: [coverage("a", { is_active: true }), harbour] }));
expect(nested.switchDecision.action === "switch", "a smaller archive covering the centre wins (highest scale)");
expect(
  nested.switchDecision.targetArchiveId === "harbour",
  `the switch must target the smallest covering archive (got ${nested.switchDecision.targetArchiveId})`,
);
expect(nested.switchDecision.blockedBy === null, "an unblocked switch has no blocker");
const zoomMismatch = planDisplay(
  baseInput({
    archives: [coverage("a", { is_active: true }), coverage("harbour", { bounds: harbour.bounds, min_zoom: 12, max_zoom: 15 })],
    view: view({ zoom: 11 }),
  }),
);
expect(zoomMismatch.switchDecision.action === "keep", "a candidate whose zoom band does not fit is never picked");
expect(
  planDisplay(baseInput({ guards: guards({ programmaticMove: true }) })).switchDecision.blockedBy === "operator-move",
  "a programmatic move blocks the switch",
);
expect(
  planDisplay(baseInput({ intent: intent({ pinnedArchiveId: "a" }) })).switchDecision.blockedBy === "pinned",
  "an operator pin blocks the switch",
);
expect(
  planDisplay(baseInput({ intent: intent({ autoSwitch: false }) })).switchDecision.blockedBy === "auto-switch-disabled",
  "disabled auto-switch blocks the switch",
);
expect(
  planDisplay(baseInput({ guards: guards({ inFlightTarget: "harbour" }) })).switchDecision.blockedBy === "in-flight",
  "an in-flight switch blocks a second one",
);
const blockedOrder = planDisplay(
  baseInput({
    guards: guards({ programmaticMove: true, inFlightTarget: "harbour" }),
    intent: intent({ autoSwitch: false, pinnedArchiveId: "a" }),
  }),
);
expect(blockedOrder.switchDecision.blockedBy === "operator-move", "a programmatic move is consumed before any other blocker");
const pinnedOverInFlight = planDisplay(
  baseInput({ guards: guards({ inFlightTarget: "harbour" }), intent: intent({ pinnedArchiveId: "a" }) }),
);
expect(pinnedOverInFlight.switchDecision.blockedBy === "pinned", "an operator pin outranks an in-flight switch");
expect(
  planDisplay(baseInput({ guards: guards({ keepViewArchiveId: "a" }) })).switchDecision.keepView,
  "keepView is true when the active archive is the one the auto-switch asked for",
);
expect(
  !planDisplay(baseInput({ guards: guards({ keepViewArchiveId: "other" }) })).switchDecision.keepView,
  "keepView is false for any other archive",
);

// Same-band hysteresis: two installed MLT cells of the SAME band (equal non-null band_priority)
// are drawn side by side on the same tier, so crossing the seam is not a rescale — the active
// archive keeps its place while its own extent still covers a substantial share of the viewport.
const sameBandA = coverage("band-same-a", {
  tile_type: "mlt",
  band: "approach",
  band_priority: 3,
  min_zoom: 11,
  max_zoom: 13,
  bounds: bounds(-90.4, 29.0, -90.0, 29.4),
  is_active: true,
});
const sameBandB = coverage("band-same-b", {
  tile_type: "mlt",
  band: "approach",
  band_priority: 3,
  min_zoom: 11,
  max_zoom: 13,
  bounds: bounds(-90.0, 29.0, -89.8, 29.3),
});
const sameBandActive = archiveInfo("band-same-a", {
  tile_type: "mlt",
  min_zoom: 11,
  max_zoom: 13,
  bounds: sameBandA.bounds,
});
const seamHalfView = view({
  zoom: 11,
  center: { longitude: -89.9, latitude: 29.2 },
  west: -90.3,
  south: 29.0,
  east: -89.7,
  north: 29.4,
});
const sameBandKeep = planDisplay(
  baseInput({ active: sameBandActive, archives: [sameBandA, sameBandB], view: seamHalfView }),
);
expect(
  sameBandKeep.switchDecision.action === "keep" &&
    sameBandKeep.switchDecision.reason.includes("same-band neighbour"),
  `a same-band seam crossing keeps the active archive while it still covers the view (got ${sameBandKeep.switchDecision.action}: ${sameBandKeep.switchDecision.reason})`,
);
const seamLeftView = view({
  zoom: 11,
  center: { longitude: -89.9, latitude: 29.2 },
  west: -90.05,
  south: 29.0,
  east: -89.75,
  north: 29.4,
});
const sameBandSwitch = planDisplay(
  baseInput({ active: sameBandActive, archives: [sameBandA, sameBandB], view: seamLeftView }),
);
expect(
  sameBandSwitch.switchDecision.action === "switch" &&
    sameBandSwitch.switchDecision.targetArchiveId === "band-same-b",
  `the switch waits until the view has really left the active cell (got ${sameBandSwitch.switchDecision.action})`,
);

// `structureKey` — the plan key without the view-derived tiers — is stable across cells/underlay
// and moves with the structure (scheme, preset).
expect(
  planDisplay(baseInput({ display: display({ scheme: "dusk" }) })).structureKey !==
    planA.structureKey &&
    planDisplay(
      baseInput({ active: compositeActive, archives: compositeArchives, view: compositeView() }),
    ).structureKey === compositedDisplayPlan.structureKey,
  "structureKey moves with the scheme and stays put for an unchanged structure",
);
expect(
  planDisplay(
    baseInput({
      active: compositeActive,
      archives: compositeArchives,
      view: compositeView(),
      stylePreset: { ...basePreset, shades: 2 },
    }),
  ).structureKey !== compositedDisplayPlan.structureKey,
  "structureKey moves with the S-52 preset (a shade-count change is a rebuild, not a tier op)",
);

/* 4b — the LOOP seam through the plan: a finer MLT neighbour wins, the coarse cell underlays it */

// The active cell is the coarse one that contains the centre; the finer MLT neighbour covers ~42 %
// of the viewport without containing the centre.  The switch targets the finer cell and the coarse
// cell stays beneath it as the 2-tier underlay — two MLT sources, never more.
const seamView = view({ center: { longitude: -93.25, latitude: 29.55 } });
const seamCoarseRow = coverage("seam-coastal", {
  tile_type: "mlt",
  band: "coastal",
  band_priority: 2,
  min_zoom: 9,
  max_zoom: 12,
  bounds: bounds(-93.9, 29.2, -93.0, 29.9),
  is_active: true,
});
const seamFinerRow = coverage("seam-harbour", {
  tile_type: "mlt",
  band: "harbour",
  band_priority: 4,
  min_zoom: 9,
  max_zoom: 16,
  bounds: bounds(-93.8, 29.3, -93.55, 29.8),
});
const seamActive = archiveInfo("seam-coastal", {
  tile_type: "mlt",
  band: "general",
  min_zoom: 0,
  max_zoom: 16,
  bounds: seamCoarseRow.bounds,
});
const seamInput = baseInput({
  active: seamActive,
  archives: [seamCoarseRow, seamFinerRow],
  view: seamView,
});
const seamPlan = planDisplay(seamInput);
expect(
  seamPlan.switchDecision.action === "switch" &&
    seamPlan.switchDecision.targetArchiveId === "seam-harbour",
  `the finer MLT neighbour covering a substantial share of the view wins the switch (got ${seamPlan.switchDecision.targetArchiveId})`,
);
// The switch itself is applied by the activation broadcast: the plan for the state after the
// switch is what carries the underlay.  The coarse cell (now the finer cell's coarser tier) fills
// the rest of the viewport — two MLT sources, never more.
const seamFinerActive = archiveInfo("seam-harbour", {
  tile_type: "mlt",
  band: "harbour",
  min_zoom: 0,
  max_zoom: 16,
  bounds: seamFinerRow.bounds,
});
const seamAfterSwitch = planDisplay(
  baseInput({
    active: seamFinerActive,
    archives: [{ ...seamCoarseRow, is_active: false }, { ...seamFinerRow, is_active: true }],
    view: seamView,
  }),
);
expect(
  seamAfterSwitch.mltBackdropArchiveId === "seam-coastal",
  `the coarse cell stays beneath the finer one as the underlay (got ${seamAfterSwitch.mltBackdropArchiveId})`,
);
expect(
  seamAfterSwitch.sources.join(",") === "chart,mlt-backdrop,chart-coverage",
  "the seam keeps at most two MLT sources — the chart and the one underlay",
);
expect(
  seamAfterSwitch.switchDecision.action === "keep",
  "the finer cell keeps its place after the switch — no ping-pong across the seam",
);
// The same fixture with an MVT neighbour keeps the coarse cell: an MVT switch has no underlay.
const seamMvtPlan = planDisplay(
  baseInput({
    active: seamActive,
    archives: [seamCoarseRow, { ...seamFinerRow, tile_type: "mvt" }],
    view: seamView,
  }),
);
expect(
  seamMvtPlan.switchDecision.action === "keep",
  "an MVT neighbour never wins the seam — there is no underlay to cover the gap",
);

/* 5 — Invariants I1–I10 over a fixture matrix ---------------------------------- */

const variants = [
  ["base", baseInput()],
  ["LOOP seam", seamInput],
  ["with backdrop", baseInput({ backdrop: archiveInfo("land", { vector_layers: ["land"], vector_layer_zoom: [] }) })],
  ["no active", baseInput({ active: null, archives: [], noArchiveReason: "no chart archive has been installed yet" })],
  ["two archives", baseInput({ archives: [coverage("a", { is_active: true }), coverage("b"), harbour] })],
  ["dusk + dimmed", baseInput({ display: display({ scheme: "dusk", brightness: 0.5 }) })],
  ["band fallback", baseInput({ active: archiveInfo("a", { vector_layer_zoom: [] }) })],
  ["partial bands", baseInput({ active: archiveInfo("a", { vector_layer_zoom: [{ id: "soundg", min_zoom: 13, max_zoom: 15 }] }) })],
  ["duplicate ids in", baseInput({ archives: [coverage("a", { is_active: true }), coverage("a", { is_active: true })] })],
  [
    "scale lock below band",
    baseInput({
      archives: [coverage("a", { is_active: true, min_zoom: 12, max_zoom: 15 })],
      active: archiveInfo("a", {
        min_zoom: 12,
        max_zoom: 15,
        vector_layer_zoom: [
          { id: "depare", min_zoom: 12, max_zoom: 15 },
          { id: "soundg", min_zoom: 13, max_zoom: 15 },
        ],
      }),
      view: view({ zoom: 11 }),
      intent: intent({
        scaleLockEnabled: true,
        lockedArchiveId: "a",
        lockedZoomBand: { minZoom: 12, maxZoom: 15 },
      }),
    }),
  ],
];
for (const [label, input] of variants) {
  const plan = planDisplay(input);
  const active = input.active;
  const activeId = active ? active.archive_id : null;
  // I1 — the one active source
  expect(plan.activeArchiveId === activeId, `${label}/I1: activeArchiveId must equal the active archive`);
  expect(plan.sources.includes("chart") === (activeId !== null), `${label}/I1: "chart" source iff an active archive exists`);
  if (activeId !== null) {
    expect(
      input.archives.some((row) => row.archive_id === activeId),
      `${label}/I1: the active archive must be an installed archive`,
    );
  }
  // I2/I3 — layer bands from metadata, inside the archive range
  if (active) {
    expect(plan.layerBands.length === active.vector_layers.length, `${label}/I2: one band per vector layer`);
    expect(
      plan.layerBands.every((band) => active.vector_layers.includes(band.id)),
      `${label}/I2: every band names a vector layer of the archive`,
    );
    expect(
      plan.layerBands.every(
        (band) => band.minZoom >= active.min_zoom && band.maxZoom <= active.max_zoom && band.minZoom <= band.maxZoom,
      ),
      `${label}/I3: bands stay inside the archive range`,
    );
  } else {
    expect(plan.layerBands.length === 0, `${label}/I2: no active archive means no bands`);
  }
  // I4 — a switch targets an installed, non-active archive that fits the zoom
  if (plan.switchDecision.action === "switch") {
    const target = plan.switchDecision.targetArchiveId;
    const row = input.archives.find((candidate) => candidate.archive_id === target);
    expect(plan.switchDecision.blockedBy === null, `${label}/I4: an unblocked switch only`);
    expect(target !== null && target !== activeId, `${label}/I4: the target differs from the active archive`);
    expect(Boolean(row), `${label}/I4: the target is an installed archive`);
    if (row) expect(zoomFitsArchive(row, input.view.zoom), `${label}/I4: the target zoom band fits the sensed zoom`);
  }
  // I5 — coverage state matches Sense
  expect(plan.coverageState === coverageStateForView(input.view, active), `${label}/I5: coverage state matches Sense`);
  // I6 — structural key only
  expect(typeof plan.planKey === "string" && plan.planKey.length > 0, `${label}/I6: planKey is a non-empty string`);
  expect(
    planDisplay({
      ...input,
      display: { scheme: input.display.scheme, brightness: input.display.brightness === 1 ? 0.5 : 1 },
    }).planKey === plan.planKey,
    `${label}/I6: brightness never enters planKey`,
  );
  // I7 — fixed source order: chart → each composited same-band cell → mlt-backdrop → backdrop →
  // chart-coverage → overlay sources.
  const expectedSources = [
    ...(activeId !== null ? ["chart"] : []),
    ...((plan.compositedCellIds ?? []).map((id) => `mlt-cell-${id}`)),
    ...(plan.mltBackdropArchiveId !== null ? ["mlt-backdrop"] : []),
    ...(input.backdrop !== null ? ["backdrop"] : []),
    ...(input.archives.length > 0 ? ["chart-coverage"] : []),
    ...(plan.overlays ?? []).map((overlay) => overlay.adapter.sourceId),
  ];
  expect(
    JSON.stringify(plan.sources) === JSON.stringify(expectedSources),
    `${label}/I7: sources follow chart → mlt-cell-* → mlt-backdrop → backdrop → chart-coverage → overlays`,
  );
  expect(
    plan.sources.includes("mlt-backdrop") === (plan.mltBackdropArchiveId !== null),
    `${label}/I7: the mlt-backdrop source appears iff an underlay was chosen`,
  );
  expect(
    (plan.compositedCellIds ?? []).every((id) => plan.sources.includes(`mlt-cell-${id}`)) &&
      plan.sources.filter((id) => id.startsWith("mlt-cell-")).length ===
        (plan.compositedCellIds ?? []).length,
    `${label}/I7: one mlt-cell-<id> source per composited cell, and no more`,
  );
  // I8 — notices unique, ordered and levelled
  const noticeIds = plan.notices.map((notice) => notice.id);
  expect(new Set(noticeIds).size === noticeIds.length, `${label}/I8: one notice per id`);
  const noticeOrder = ["chart-none", "chart-backdrop", "chart-coverage", "chart-scale-lock", "chart-overscale"];
  expect(
    noticeIds.every(
      (id, index) => index === 0 || noticeOrder.indexOf(noticeIds[index - 1]) < noticeOrder.indexOf(id),
    ),
    `${label}/I8: notices follow the fixed order`,
  );
  expect(
    plan.notices.every((notice) => ["info", "warning", "danger"].includes(notice.level)),
    `${label}/I8: every notice carries a real level`,
  );
  // I9 — no duplicate ids
  expect(new Set(plan.coverageArchiveIds).size === plan.coverageArchiveIds.length, `${label}/I9: coverage ids are deduplicated`);
  expect(new Set(plan.sources).size === plan.sources.length, `${label}/I9: sources are unique`);
  expect(
    new Set(plan.layerBands.map((band) => band.id)).size === plan.layerBands.length,
    `${label}/I9: bands are unique`,
  );
  // I10 — unstated stays absent, never fabricated
  if (!input.noArchiveReason && !active) {
    expect(!noticeIds.includes("chart-none"), `${label}/I10: no no-archive notice without a measured reason`);
  }
}

const fallbackBands = planDisplay(baseInput({ active: archiveInfo("a", { vector_layer_zoom: [] }) })).layerBands;
expect(
  fallbackBands.every((band) => band.minZoom === 9 && band.maxZoom === 15),
  "I10: a missing per-layer band falls back to the archive range, never 0",
);
const partialBands = planDisplay(
  baseInput({ active: archiveInfo("a", { vector_layer_zoom: [{ id: "soundg", min_zoom: 13, max_zoom: 15 }] }) }),
).layerBands;
const depareBand = partialBands.find((band) => band.id === "depare");
const soundgBand = partialBands.find((band) => band.id === "soundg");
expect(depareBand?.minZoom === 9 && depareBand?.maxZoom === 15, "I10: a layer without a recorded band takes the archive range");
expect(soundgBand?.minZoom === 13 && soundgBand?.maxZoom === 15, "I2: a recorded band is kept");
const emptyNotices = chartPlanNotices({ active: archiveInfo("a"), backdrop: archiveInfo("land"), coverageState: "in" });
expect(emptyNotices.length === 0, "I8: an in-coverage view with a backdrop and an archive carries no notice");

/* 5b — Scale lock (display-first) and metadata-driven zoom bands --------------- */

const lockedArchive = archiveInfo("a");
expect(
  zoomBandFor(lockedArchive)?.minZoom === 9 && zoomBandFor(lockedArchive)?.maxZoom === 15,
  "zoomBandFor reads the metadata-driven envelope (depare 9-15, soundg 13-15)",
);
expect(zoomBandFor(null) === null, "no archive means no lock band (nothing fabricated)");
const tightBand = zoomBandFor(
  archiveInfo("tight", { vector_layers: ["soundg"], vector_layer_zoom: [{ id: "soundg", min_zoom: 13, max_zoom: 15 }] }),
);
expect(
  tightBand?.minZoom === 13 && tightBand?.maxZoom === 15,
  "zoomBandFor is driven by vector_layer_zoom, not a hardcoded pair",
);
const headerBand = zoomBandFor(archiveInfo("legacy", { vector_layer_zoom: [] }));
expect(headerBand?.minZoom === 9 && headerBand?.maxZoom === 15, "a missing per-layer band falls back to the archive header range");
const clampedBand = zoomBandFor(
  archiveInfo("clamped", { vector_layers: ["depare"], vector_layer_zoom: [{ id: "depare", min_zoom: 4, max_zoom: 40 }] }),
);
expect(clampedBand?.minZoom === 9 && clampedBand?.maxZoom === 15, "a metadata band outside the archive range is clamped to the archive range");
const lockIntent = (band = { minZoom: 9, maxZoom: 15 }, overrides = {}) =>
  intent({ scaleLockEnabled: true, lockedArchiveId: "a", lockedZoomBand: band, ...overrides });
const onMin = planDisplay(baseInput({ view: view({ zoom: 9 }), intent: lockIntent() }));
expect(onMin.scaleLockViolation === null, "the band minimum is inside the lock (inclusive)");
expect(!onMin.notices.some((notice) => notice.id === "chart-scale-lock"), "an in-band view carries no scale-lock notice");
expect(onMin.switchDecision.blockedBy === "scale-lock", "the scale lock suppresses a viewport auto-switch while on");
const onMax = planDisplay(baseInput({ view: view({ zoom: 15 }), intent: lockIntent() }));
expect(onMax.scaleLockViolation === null, "the band maximum is inside the lock (inclusive)");
const belowView = view({ zoom: 8.5 });
const belowSnapshot = JSON.stringify(belowView);
const belowPlan = planDisplay(baseInput({ view: belowView, intent: lockIntent() }));
expect(belowPlan.scaleLockViolation?.direction === "below", "below the band reports a below violation");
expect(
  belowPlan.scaleLockViolation?.minZoom === 9 && belowPlan.scaleLockViolation?.maxZoom === 15,
  "the violation carries the locked band",
);
const lockNotice = belowPlan.notices.find((notice) => notice.id === "chart-scale-lock");
expect(lockNotice?.level === "warning", "the scale-lock notice is a warning, not a steady fact");
expect(lockNotice?.title === "Outside scale lock", "the scale-lock notice has a clear title");
expect((lockNotice?.message ?? "").includes("pan and zoom stay free"), "the lock notice states that pan and zoom stay free");
expect(JSON.stringify(belowView) === belowSnapshot, "Decide must never mutate the sensed view (no camera clamp)");
expect(belowPlan.activeArchiveId === "a", "the lock never swaps the active chart");
expect(belowPlan.display.scheme === "day" && belowPlan.display.brightness === 1, "the lock never alters the display settings");
const abovePlan = planDisplay(baseInput({ view: view({ zoom: 15.5 }), intent: lockIntent() }));
expect(abovePlan.scaleLockViolation?.direction === "above", "above the band reports an above violation");
expect(
  (abovePlan.notices.find((notice) => notice.id === "chart-scale-lock")?.message ?? "").includes("overzoomed"),
  "the above-band notice says the chart is overzoomed",
);
const unlockedView = planDisplay(baseInput({ view: view({ zoom: 8.5 }), intent: intent() }));
expect(
  unlockedView.scaleLockViolation === null && !unlockedView.notices.some((notice) => notice.id === "chart-scale-lock"),
  "a disabled lock never warns",
);
const otherActive = planDisplay(
  baseInput({
    archives: [coverage("a"), coverage("b", { is_active: true })],
    active: archiveInfo("b"),
    view: view({ zoom: 8.5 }),
    intent: lockIntent(),
  }),
);
expect(otherActive.scaleLockViolation === null, "the lock only reports for the chart it holds, not another active archive");
expect(
  planDisplay(
    baseInput({
      view: view({ zoom: 8.5 }),
      intent: intent({ scaleLockEnabled: true, lockedArchiveId: "a", lockedZoomBand: null }),
    }),
  ).scaleLockViolation === null,
  "a lock without a recorded band never invents a violation",
);
expect(
  planDisplay(baseInput({ view: view({ zoom: 8.5 }), intent: lockIntent({ minZoom: 15, maxZoom: 9 }) }))
    .scaleLockViolation === null,
  "an inverted band is refused rather than guessed",
);
expect(scaleLockViolationFor(view({ zoom: 8.5 }), lockedArchive, intent()) === null, "scaleLockViolationFor honours the disabled lock");
expect(
  planDisplay(baseInput({ guards: guards({ programmaticMove: true }), intent: lockIntent() })).switchDecision.blockedBy ===
    "operator-move",
  "a programmatic move is consumed before the scale lock",
);
expect(
  planDisplay(baseInput({ intent: lockIntent({}, { pinnedArchiveId: "a" }) })).switchDecision.blockedBy === "pinned",
  "an operator pin outranks the scale lock",
);
expect(
  planDisplay(baseInput({ intent: lockIntent({}, { autoSwitch: false }) })).switchDecision.blockedBy === "scale-lock",
  "the scale lock outranks a disabled auto-switch",
);
expect(
  planDisplay(baseInput({ guards: guards({ inFlightTarget: "harbour" }), intent: lockIntent() })).switchDecision.blockedBy ===
    "scale-lock",
  "the scale lock outranks an in-flight switch",
);
expect(
  planDisplay(baseInput()).planKey === planDisplay(baseInput({ intent: lockIntent() })).planKey,
  "the scale lock is display intent, never part of the structural planKey",
);

const metadataBands = planDisplay(
  baseInput({
    active: archiveInfo("a", {
      vector_layers: ["depare", "soundg"],
      vector_layer_zoom: [
        { id: "depare", min_zoom: 9, max_zoom: 11 },
        { id: "soundg", min_zoom: 13, max_zoom: 14 },
      ],
    }),
  }),
).layerBands;
expect(metadataBands.find((band) => band.id === "depare")?.maxZoom === 11, "layer maxZoom comes from vector_layer_zoom (depare 11)");
expect(metadataBands.find((band) => band.id === "soundg")?.minZoom === 13, "layer minZoom comes from vector_layer_zoom (soundg 13)");
const narrowedBand = zoomBandFor(
  archiveInfo("narrow", { vector_layers: ["depare"], vector_layer_zoom: [{ id: "depare", min_zoom: 9, max_zoom: 11 }] }),
);
expect(
  narrowedBand?.minZoom === 9 && narrowedBand?.maxZoom === 11,
  "the lock band is the metadata envelope (narrowed depare 9-11)",
);
const narrowedPlan = planDisplay(
  baseInput({
    active: archiveInfo("a", { vector_layers: ["depare"], vector_layer_zoom: [{ id: "depare", min_zoom: 9, max_zoom: 11 }] }),
    view: view({ zoom: 12 }),
    intent: lockIntent({ minZoom: 9, maxZoom: 11 }),
  }),
);
expect(narrowedPlan.scaleLockViolation?.direction === "above", "a zoom past the metadata-driven band warns above");
const combinedPlan = planDisplay(
  baseInput({
    archives: [coverage("a", { is_active: true, min_zoom: 12, max_zoom: 15 })],
    active: archiveInfo("a", {
      min_zoom: 12,
      max_zoom: 15,
      vector_layer_zoom: [
        { id: "depare", min_zoom: 12, max_zoom: 15 },
        { id: "soundg", min_zoom: 13, max_zoom: 15 },
      ],
    }),
    view: view({ zoom: 11 }),
    intent: lockIntent({ minZoom: 12, maxZoom: 15 }),
  }),
);
expect(
  combinedPlan.notices.map((notice) => notice.id).join(",") === "chart-coverage,chart-scale-lock",
  "the coverage notice precedes the scale-lock warning",
);

/* 6 — Static purity and wiring ------------------------------------------------ */

const pureFiles = ["src/chartViewState.ts", "src/chartDisplayPlan.ts", "src/chartMltBackdrop.ts", "src/chartComposite.ts", "src/chartPreset.ts", "src/chartMeasure.ts", "src/vrmEbl.ts", "src/voyage.ts", "src/route.ts", "src/routeReport.ts", "src/routeExport.ts", "src/routeCheck.ts"];
const forbiddenPure = [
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
  /from "\.\.?\/logging"/,
];
for (const file of pureFiles) {
  const source = stripComments(read(file));
  for (const pattern of forbiddenPure) {
    if (pattern.test(source)) fail(`${file} must stay pure — matched ${pattern}`);
  }
}
const chartView = read("src/components/ChartView.tsx");
const applyTs = read("src/chartDisplayApply.ts");
const planTs = read("src/chartDisplayPlan.ts");
const chartViewCode = stripComments(chartView);
const applyCode = stripComments(applyTs);
const planCode = stripComments(planTs);
for (const needle of [
  '"../chartViewState"',
  '"../chartDisplayPlan"',
  '"../chartDisplayApply"',
  "planDisplay(displayInput(",
  "diffDisplayPlan(applied, plan)",
  "readAppliedDisplay(map, appliedRef.current)",
  "applyDisplayPlan(map,",
  // Overlay visibility is a layout switch on layers the style already carries — the effect runs
  // for it, Apply owns it, and the view never touches a layer or a layout property itself.  The
  // two in-place tier ops (`compositeOnly` / `underlayOnly`) are the camera-only path: the effect
  // must run for them too, and Apply owns them (no `setStyle`).
  "!diff.compositeOnly &&",
  "!diff.underlayOnly",
  "overlays: installedOverlays(overlayResolutions)",
  "coverageStateForView(readViewSnapshot(",
  "chartPlanNotices(",
  "scaleLockViolationFor(readViewSnapshot(",
  "zoomBandFor(",
  "scaleLock: { enabled: scaleLock.enabled, zoomBand: zoomBandFor(active) }",
  "onScaleLockChange: toggleScaleLock",
  "const MAX_TILE_CACHE_SIZE = 512",
  "const MAX_TILE_CACHE_ZOOM_LEVELS = 4",
  "maxTileCacheSize: MAX_TILE_CACHE_SIZE",
  "maxTileCacheZoomLevels: MAX_TILE_CACHE_ZOOM_LEVELS",
  "cancelPendingTileRequestsWhileZooming: true",
  "buildChartStyle(null, null, [],",
]) {
  if (!chartView.includes(needle)) fail(`ChartView.tsx must delegate through the Sense/Decide/Apply modules (${needle})`);
}
for (const forbidden of [
  "map.setStyle(",
  "map.jumpTo(",
  "pickChartForView",
  "applyStylePaint(",
  "applyChartSymbolImages(",
  "buildChartStyle(current",
  "map.setMaxBounds(",
  "map.setMinZoom(",
  "map.setMaxZoom(",
]) {
  if (chartViewCode.includes(forbidden)) {
    fail(`ChartView.tsx must not own ${forbidden} — Apply owns the style mutations, Decide owns the pick, and the scale lock never clamps the camera`);
  }
}
const chartsSection = read("src/components/SetupChartsSection.tsx");
for (const needle of ["Scale lock", "<Toggle", "onScaleLockChange", "scaleLockDescription("]) {
  if (!chartsSection.includes(needle)) {
    fail(`SetupChartsSection.tsx must provide the scale-lock toggle (${needle})`);
  }
}
if (!chartsSection.includes("stay free")) {
  fail("SetupChartsSection.tsx must state that pan and zoom stay free under the scale lock");
}
for (const needle of [
  "buildChartStyle(",
  "plan.mltBackdropArchiveId",
  "openingFloor",
  "diff: false",
  "applyStylePaint(",
  "plan.mltBackdropArchiveId",
  "applyChartSymbolImages(map, palette",
  "map.jumpTo(",
  "readAppliedDisplay(",
  "readViewSnapshot(",
  'logInfo(`[chart] auto-switched to archive ${current.archive_id} (view kept)`)',
  // R4: an overlay visibility toggle is a layout-only op — `setLayoutProperty` on the layers the
  // style already carries, measured back through `getLayoutProperty`, never a `setStyle`.
  "export function applyOverlayVisibility(",
  'map.setLayoutProperty(layerId, "visibility", visibility)',
  'const visibility = overlay.visible ? "visible" : "none";',
  "overlayLayerIds(overlay.adapter)",
  "applyOverlayVisibility(map, plan.overlays)",
  "overlayVisibilityFromMap(map, sources)",
  "overlayVisibility: overlayVisibilityKey(plan.overlays),",
  "tracked.overlayVisibility === overlayVisibility",
  "isToolOverlaySourceId",
  ".filter((id) => !isToolOverlaySourceId(id))",
]) {
  if (!applyTs.includes(needle)) fail(`chartDisplayApply.ts must own the map mutation (${needle})`);
}
// Tool-overlay source exclusion is behaviour-tested: both task-chrome sources are ignored, while
// the chart, backdrop, coverage and specialty overlay sources stay in the measured list.
expect(
  MEASUREMENT_SOURCE_ID === "routepro-measure" && VRM_EBL_SOURCE_ID === "routepro-vrm-ebl",
  "the tool-overlay source ids are routepro-measure and routepro-vrm-ebl",
);
expect(isToolOverlaySourceId("routepro-measure"), "the measurement source is tool chrome");
expect(isToolOverlaySourceId("routepro-vrm-ebl"), "the VRM/EBL source is tool chrome");
for (const keep of ["chart", "backdrop", "mlt-backdrop", "chart-coverage", "overlay-boem_blocks", "overlay-usace_survey"]) {
  expect(!isToolOverlaySourceId(keep), `${keep} stays in the measured display sources`);
}
for (const needle of [
  "export function overlayVisibilityKey(",
  "const overlayVisibility = overlayVisibilityKey(overlays);",
  "layoutOnly: !needsStyleRebuild && !tierOnly && overlayVisibilityChanged,",
  "compositeOnly: tierOnly && cellsChanged,",
  "underlayOnly: tierOnly && underlayPresenceChanged,",
  "export function diffDisplayPlan(",
]) {
  if (!planTs.includes(needle)) fail(`chartDisplayPlan.ts must provide the overlay-visibility plan (${needle})`);
}
for (const forbidden of ["pickChartForView", "planDisplay(", "diffDisplayPlan("]) {
  if (applyCode.includes(forbidden)) fail(`chartDisplayApply.ts must not decide (${forbidden})`);
}
for (const forbidden of ["chartStyle", "chartSymbols", "maplibre"]) {
  if (planCode.includes(forbidden)) fail(`chartDisplayPlan.ts must not reach the map/style layer (${forbidden})`);
}
const pushCount = (planTs.match(/sources\.push\(/g) ?? []).length;
expect(pushCount === 6, `chartDisplayPlan.ts must push exactly the four fixed source ids (chart, mlt-backdrop, backdrop, chart-coverage), the per-cell mlt-cell-<id> sources and the overlay sources (found ${pushCount})`);
for (const needle of ["selectCompositedCells({", "compositedCellSourceId(cellId)", "compositedCellIds.join", "sameIds(applied.compositedCellIds"]) {
  if (!planTs.includes(needle)) fail(`chartDisplayPlan.ts must carry the composited cells through the plan (${needle})`);
}
for (const needle of ["plan.compositedCellIds", "compositedCellIds: [...plan.compositedCellIds]", "COMPOSITED_CELL_SOURCE_PREFIX"]) {
  if (!applyTs.includes(needle)) fail(`chartDisplayApply.ts must apply and read back the composited cells (${needle})`);
}

/* Report --------------------------------------------------------------------- */

if (problems.length > 0) {
  console.error("Chart display FAILED:");
  for (const problem of problems) console.error(`  • ${problem}`);
  process.exit(1);
}

console.log(
  `Chart display OK — ${checks} checks: senseView clamping/antimeridian + coverage; planDisplay determinism/idempotency; ` +
    "diff minimal-op (paintOnly brightness, scheme/archive/reconcile rebuilds); switch precedence/guards/keep-view; " +
    "I1–I10 invariants; Sense/Decide purity; Apply owns setStyle/jumpTo; single chart source preserved " +
    "(+ optional mlt-backdrop 2-tier MLT underlay: coarser-only, fills-viewport gate, NaN/inverted guards, " +
    "deterministic pick, bounded decision trace with per-candidate verdicts); opening zoom = active band floor; " +
    "multi-cell compositing selector (same-band MLT only, viewport-ranked, sticky slots with keep margin, " +
    "zoom deadband at the floor, 4-cell cap, deterministic tie-breaks, bounded trace).",
);



