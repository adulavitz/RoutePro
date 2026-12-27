/**
 * chartDisplayApply.ts — Apply: the thin, side-effectful layer that owns every mutation of the
 * live MapLibre map for the chart display (Phase 2 of Sense → Decide → Apply).
 *
 * It does three things and nothing else:
 *   • `readViewSnapshot` — lifts the camera into the Sense input (`senseView` stays pure);
 *   • `readAppliedDisplay` — **measures** what the live style actually carries (source ids, the
 *     archive id inside the chart source's tile URL, the coverage source's archive ids) and
 *     crosses it with the display identity the map was last painted with (A1/A3);
 *   • `applyDisplayPlan` — performs the operation `diffDisplayPlan` asked for:
 *       `setStyle(..., { diff: false })` **only** for `archive` / `scheme` / `reconcile` rebuilds
 *       (the style rebuild is also where the symbol pack is re-registered and the camera is
 *       framed for an explicit activation), a paint-only `setPaintProperty` pass for a brightness
 *       change, a layout-only `setLayoutProperty` pass for an overlay visibility toggle
 *       (`applyOverlayVisibility` — the source and the layers stay, no `setStyle`, no camera
 *       move), and two **in-place tier ops** for a camera-only settle: `compositeOnly` adds and
 *       removes the changed same-band cells' sources/layers (`applyCompositeCellsInPlace`), and
 *       `underlayOnly` adds or removes the `mlt-backdrop` source and its layer group
 *       (`applyUnderlayInPlace`).  Neither tier op calls `setStyle`, so the active chart's source,
 *       its tile cache and the camera are untouched — the pan/zoom flash path is gone.  Nothing
 *       else is touched.
 */
import type { LayerSpecification, Map as MapLibreMap, SourceSpecification } from "maplibre-gl";

import {
  applyStylePaint,
  buildChartStyle,
  chartSameBandTier,
  chartUnderlayTier,
  overlayLayerIds,
} from "./chartStyle";
import { applyChartSymbolImages } from "./chartSymbols";
import { COMPOSITED_CELL_SOURCE_PREFIX } from "./chartComposite";
import {
  MLT_BACKDROP_LAYER_PREFIX,
  MLT_BACKDROP_SOURCE_ID,
  MLT_CHART_LAYER_PREFIX,
  planLayerInsertions,
} from "./chartMltStyle";
import { CHART_OVERLAY_ADAPTERS, type ChartOverlayLayer } from "./chartOverlays";
import { isToolOverlaySourceId } from "./vrmEbl";
import { senseView, type ViewSnapshot } from "./chartViewState";
import { overlayVisibilityKey, type AppliedDisplay, type DisplayDiff, type DisplayPlan } from "./chartDisplayPlan";
import type { ChartPalette } from "./chartPalette";
import type { ChartArchiveInfo, ChartCoverage } from "./types";
import { logDebug, logInfo } from "./logging";

/** The chart data the style is built from — the active archive, the backdrop and the coverage rows. */
export interface DisplayData {
  active: ChartArchiveInfo | null;
  backdrop: ChartArchiveInfo | null;
  coverage: ChartCoverage[];
}

/** The one side effect Apply needs from the view: mark the camera move this apply is about to make. */
export interface ApplyHooks {
  beforeProgrammaticMove: () => void;
}

export interface DisplayApplyRequest {
  plan: DisplayPlan;
  applied: AppliedDisplay;
  diff: DisplayDiff;
  data: DisplayData;
  palette: ChartPalette;
  hooks: ApplyHooks;
}

export interface DisplayApplyResult {
  applied: AppliedDisplay;
  rebuilt: boolean;
  rebuildReason: DisplayDiff["rebuildReason"];
  archiveChanged: boolean;
  jumpedToArchiveId: string | null;
}

/** Lifts the live camera into `ViewInput` and through the pure Sense stage. */
export function readViewSnapshot(map: MapLibreMap, takenAtEpochSecs: number): ViewSnapshot {
  const center = map.getCenter();
  const bounds = map.getBounds();
  return senseView({
    center: { longitude: center.lng, latitude: center.lat },
    zoom: map.getZoom(),
    west: bounds.getWest(),
    south: bounds.getSouth(),
    east: bounds.getEast(),
    north: bounds.getNorth(),
    size: null,
    moving: false,
    takenAtEpochSecs,
  });
}

/** `routepro-tile://{archive_id}/{z}/{x}/{y}` → the archive id, or `null` for anything else. */
function archiveIdFromTiles(tiles: unknown): string | null {
  if (!Array.isArray(tiles)) return null;
  for (const entry of tiles) {
    if (typeof entry !== "string") continue;
    const match = /^routepro-tile:\/\/([^/]+)\//.exec(entry);
    if (match) return match[1];
  }
  return null;
}

/** The installed archive ids carried by the coverage GeoJSON source. */
function coverageIdsFromSource(source: unknown): string[] {
  const data = (source as { data?: unknown } | null)?.data;
  const features = (data as { features?: unknown } | null)?.features;
  if (!Array.isArray(features)) return [];
  const ids = new Set<string>();
  for (const feature of features) {
    const id = (feature as { properties?: { archive_id?: unknown } } | null)?.properties
      ?.archive_id;
    if (typeof id === "string" && id.length > 0) ids.add(id);
  }
  return [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const left = [...a].sort();
  const right = [...b].sort();
  return left.every((value, index) => value === right[index]);
}

/**
 * The installed overlays' `layout.visibility`, measured from the live style: one entry per overlay
 * source the style carries (`installedOverlays` order — adapter-id order), `1` when the overlay's
 * fill layer is visible, `0` when it carries `"none"`.  A source with no layer yet (a rebuild in
 * flight) is skipped rather than guessed.
 */
function overlayVisibilityFromMap(map: MapLibreMap, sources: Record<string, unknown>): string {
  const installed = [...CHART_OVERLAY_ADAPTERS]
    .filter((adapter) => adapter.sourceId in sources)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const parts: string[] = [];
  for (const adapter of installed) {
    const [fillId] = overlayLayerIds(adapter);
    if (!map.getLayer(fillId)) continue;
    const visibility = map.getLayoutProperty(fillId, "visibility");
    parts.push(`${adapter.id}=${visibility === "none" ? "0" : "1"}`);
  }
  return parts.join(",");
}

/**
 * Flips each installed overlay's layers through `setLayoutProperty` — the layout-only op.  The
 * source, the tiles, the glyph atlas and the camera are untouched, so showing or hiding an overlay
 * is no more expensive than a brightness change (A5/A6's layout sibling).  The layer ids come from
 * `overlayLayerIds`, the same list `overlaySourceAndLayers` built, so the two can never disagree;
 * a layer the style does not carry yet (an overlay installed a moment ago) is skipped here and the
 * reconcile rebuild that follows brings it in.
 */
export function applyOverlayVisibility(
  map: MapLibreMap,
  overlays: ReadonlyArray<ChartOverlayLayer>,
): void {
  for (const overlay of overlays) {
    const visibility = overlay.visible ? "visible" : "none";
    for (const layerId of overlayLayerIds(overlay.adapter)) {
      if (!map.getLayer(layerId)) continue;
      map.setLayoutProperty(layerId, "visibility", visibility);
    }
  }
}

const UNTRACKED: AppliedDisplay = {
  planKey: "",
  structureKey: "",
  archiveId: null,
  mltBackdropArchiveId: null,
  compositedCellIds: [],
  backdropArchiveId: null,
  coverageArchiveIds: [],
  display: { scheme: "day", brightness: 1 },
  sourceIds: [],
  overlayVisibility: "",
};

/**
 * Measures the live map's display structure and crosses it with the tracked identity.
 *
 * When the measured structure disagrees with what was tracked, the returned `planKey` is emptied
 * so `diffDisplayPlan` names a `reconcile` rebuild (A3) instead of trusting stale bookkeeping.
 */
export function readAppliedDisplay(
  map: MapLibreMap,
  tracked: AppliedDisplay | null,
): AppliedDisplay {
  let sourceIds: string[] = [];
  let archiveId: string | null = null;
  let mltBackdropArchiveId: string | null = null;
  let compositedCellIds: string[] = [];
  let backdropArchiveId: string | null = null;
  let coverageArchiveIds: string[] = [];
  let overlayVisibility = "";
  let readable = false;
  try {
    // MapLibre's `Style.serialize()` returns `undefined` while the style is loading between
    // `setStyle` and `style.load` (it early-returns when `!_loaded`).  An absent style is **not**
    // an empty measurement: reading it would report `archiveId null` / `sources []` / an empty
    // overlay visibility, disagree with the tracked identity and ask for a rebuild of a style that
    // is already on its way in — the false "reconcile" that doubles a flash.  Keep the tracked
    // identity instead, exactly as the `catch` does for a style that threw.
    const style = map.getStyle();
    if (!style) {
      logDebug("[chart] readAppliedDisplay style not loaded yet — keeping the tracked identity");
      return tracked ?? UNTRACKED;
    }
    const sources = (style.sources ?? {}) as Record<string, unknown>;
    // Tool overlays (measurements, VRM/EBL) are task chrome, not part of the display plan: leaving
    // their sources in the measured list would look like permanent drift against the plan's
    // `sources` and trigger a false `reconcile` rebuild on every read.
    sourceIds = Object.keys(sources)
      .filter((id) => !isToolOverlaySourceId(id))
      .sort();
    archiveId = archiveIdFromTiles((sources.chart as { tiles?: unknown } | undefined)?.tiles);
    mltBackdropArchiveId = archiveIdFromTiles(
      (sources["mlt-backdrop"] as { tiles?: unknown } | undefined)?.tiles,
    );
    // The composited same-band cells are whatever `mlt-cell-*` sources the live style carries; the
    // archive id comes from the tile URL the source was built with (the key carries it too, and is
    // the fallback when the tiles array is unreadable).
    for (const [sourceKey, source] of Object.entries(sources)) {
      if (!sourceKey.startsWith(COMPOSITED_CELL_SOURCE_PREFIX)) continue;
      const cellId =
        archiveIdFromTiles((source as { tiles?: unknown } | undefined)?.tiles) ??
        sourceKey.slice(COMPOSITED_CELL_SOURCE_PREFIX.length);
      compositedCellIds.push(cellId);
    }
    compositedCellIds = compositedCellIds.sort();
    backdropArchiveId = archiveIdFromTiles(
      (sources.backdrop as { tiles?: unknown } | undefined)?.tiles,
    );
    coverageArchiveIds = coverageIdsFromSource(sources["chart-coverage"]);
    // The overlays' measured `layout.visibility` — the same canonical key the plan carries.
    overlayVisibility = overlayVisibilityFromMap(map, sources);
    readable = true;
  } catch {
    // A map that is mid-teardown has nothing measurable; the tracked identity stands as-is rather
    // than reporting an invented empty structure.
    readable = false;
  }
  if (!readable) {
    logDebug(
      `[chart] readAppliedDisplay unreadable (style threw) — keeping tracked planKey ${tracked?.planKey ? "present" : "(none)"}`,
    );
    return tracked ?? UNTRACKED;
  }
  const consistent =
    tracked !== null &&
    tracked.archiveId === archiveId &&
    tracked.mltBackdropArchiveId === mltBackdropArchiveId &&
    sameIds(tracked.compositedCellIds, compositedCellIds) &&
    tracked.backdropArchiveId === backdropArchiveId &&
    sameIds(tracked.coverageArchiveIds, coverageArchiveIds) &&
    sameIds(tracked.sourceIds, sourceIds) &&
    tracked.overlayVisibility === overlayVisibility;
  if (!consistent) {
    // Name the field(s) that disagreed with the bookkeeping — the whole flash report hangs on
    // whether a rebuild was real (a structural change) or a measurement artefact.
    const drift: string[] = [];
    if (tracked === null) {
      drift.push("no tracked identity");
    } else {
      if (tracked.archiveId !== archiveId) drift.push(`archiveId ${tracked.archiveId}→${archiveId}`);
      if (tracked.mltBackdropArchiveId !== mltBackdropArchiveId) {
        drift.push(`mltBackdrop ${tracked.mltBackdropArchiveId}→${mltBackdropArchiveId}`);
      }
      if (!sameIds(tracked.compositedCellIds, compositedCellIds)) {
        drift.push(
          `cells [${tracked.compositedCellIds.join(",")}]→[${compositedCellIds.join(",")}]`,
        );
      }
      if (tracked.backdropArchiveId !== backdropArchiveId) {
        drift.push(`backdrop ${tracked.backdropArchiveId}→${backdropArchiveId}`);
      }
      if (!sameIds(tracked.coverageArchiveIds, coverageArchiveIds)) {
        drift.push(`coverage [${tracked.coverageArchiveIds.join(",")}]→[${coverageArchiveIds.join(",")}]`);
      }
      if (!sameIds(tracked.sourceIds, sourceIds)) {
        drift.push(`sources [${tracked.sourceIds.join(",")}]→[${sourceIds.join(",")}]`);
      }
      if (tracked.overlayVisibility !== overlayVisibility) {
        drift.push(`overlayVisibility "${tracked.overlayVisibility}"→"${overlayVisibility}"`);
      }
      if (drift.length === 0) drift.push("planKey only");
    }
    logDebug(`[chart] readAppliedDisplay inconsistent — ${drift.join("; ")}`);
  }
  return {
    planKey: consistent && tracked ? tracked.planKey : "",
    structureKey: consistent && tracked ? tracked.structureKey : "",
    archiveId,
    mltBackdropArchiveId,
    compositedCellIds,
    backdropArchiveId,
    coverageArchiveIds,
    display: tracked?.display ?? UNTRACKED.display,
    sourceIds,
    overlayVisibility,
  };
}

/** The applied identity a plan produces once Apply has carried it out. */
export function appliedFromPlan(plan: DisplayPlan): AppliedDisplay {
  return {
    planKey: plan.planKey,
    structureKey: plan.structureKey,
    archiveId: plan.activeArchiveId,
    mltBackdropArchiveId: plan.mltBackdropArchiveId,
    compositedCellIds: [...plan.compositedCellIds],
    backdropArchiveId: plan.backdropArchiveId,
    coverageArchiveIds: [...plan.coverageArchiveIds],
    display: { scheme: plan.display.scheme, brightness: plan.display.brightness },
    sourceIds: [...plan.sources],
    overlayVisibility: overlayVisibilityKey(plan.overlays),
  };
}

/** The live style's layer ids in paint order (empty when the style is not readable). */
function liveLayerIds(map: MapLibreMap): string[] {
  const style = map.getStyle();
  return (style?.layers ?? []).map((layer) => layer.id);
}

/** The first live layer that sits above the same-band tier — the anchor for an insertion there. */
function aboveTierAnchor(liveOrder: readonly string[], tierIds: ReadonlySet<string>): string | null {
  let lastTierIndex = -1;
  for (let index = 0; index < liveOrder.length; index += 1) {
    if (tierIds.has(liveOrder[index])) lastTierIndex = index;
  }
  return lastTierIndex === -1 ? null : (liveOrder[lastTierIndex + 1] ?? null);
}

/**
 * The same-band tier moved (a cell seated or dropped) with the structure unchanged: add the new
 * cells' sources and drop the departed ones, in place.  **No `setStyle`** — the active chart's
 * source, its tile cache and the camera stay exactly as they are, so a pan across a cell seam no
 * longer repaints the whole window.  Insertions are placed by `planLayerInsertions` against the
 * target order `chartSameBandTier` produces for the new set, so the layer order is the one a full
 * build with that set would have produced (role-major across the tier).  Answers the layers added.
 */
function applyCompositeCellsInPlace(
  map: MapLibreMap,
  plan: DisplayPlan,
  applied: AppliedDisplay,
  data: DisplayData,
  palette: ChartPalette,
): number {
  const chart = data.active;
  if (!chart) return 0;
  const targetCells = new Set(plan.compositedCellIds);
  const appliedCells = new Set(applied.compositedCellIds);
  const target = chartSameBandTier(chart, data.coverage, palette, plan.stylePreset, plan.compositedCellIds);
  const current = chartSameBandTier(chart, data.coverage, palette, plan.stylePreset, applied.compositedCellIds);
  const removedLayerIds = new Set(
    current.cells
      .filter((cell) => !targetCells.has(cell.archiveId))
      .flatMap((cell) => cell.layers.map((layer) => layer.id)),
  );
  // `map.getStyle()` serialises the whole style, so the live layer order is read at most twice:
  // once for the removals (top-down) and once afterwards when a removal actually happened.
  const before = liveLayerIds(map);
  if (removedLayerIds.size > 0) {
    for (const layerId of [...before].reverse()) {
      if (removedLayerIds.has(layerId) && map.getLayer(layerId)) map.removeLayer(layerId);
    }
    for (const cell of current.cells) {
      if (!targetCells.has(cell.archiveId) && map.getSource(cell.sourceId)) {
        map.removeSource(cell.sourceId);
      }
    }
  }
  for (const cell of target.cells) {
    if (appliedCells.has(cell.archiveId)) continue;
    if (map.getSource(cell.sourceId)) continue;
    const spec = cell.source[cell.sourceId] as SourceSpecification | undefined;
    if (spec) map.addSource(cell.sourceId, spec);
  }
  const liveOrder = removedLayerIds.size > 0 ? liveLayerIds(map) : before;
  const liveIds = new Set(liveOrder);
  const tierIds = new Set(target.layers.map((layer) => layer.id));
  const anchor = aboveTierAnchor(liveOrder, tierIds);
  let added = 0;
  for (const insertion of planLayerInsertions(target.layers, liveIds, anchor)) {
    map.addLayer(insertion.layer as LayerSpecification, insertion.beforeId ?? undefined);
    added += 1;
  }
  return added;
}

/**
 * The MLT underlay's presence moved (turned on or off) with the structure unchanged: add or remove
 * the `mlt-backdrop` source and its `mlt-backdrop-*` layer group in place.  **No `setStyle`** — the
 * same-band tier above it keeps its sources and tiles.  The underlay layers are inserted directly
 * below the first same-band tier layer, which is the slot `buildChartStyle` gives them.  Answers
 * whether the map changed.
 */
function applyUnderlayInPlace(
  map: MapLibreMap,
  plan: DisplayPlan,
  data: DisplayData,
  palette: ChartPalette,
): boolean {
  const chart = data.active;
  if (!chart) return false;
  if (plan.mltBackdropArchiveId === null) {
    let removed = 0;
    for (const layerId of [...liveLayerIds(map)].reverse()) {
      if (layerId.startsWith(MLT_BACKDROP_LAYER_PREFIX) && map.getLayer(layerId)) {
        map.removeLayer(layerId);
        removed += 1;
      }
    }
    if (map.getSource(MLT_BACKDROP_SOURCE_ID)) map.removeSource(MLT_BACKDROP_SOURCE_ID);
    return removed > 0;
  }
  const tier = chartUnderlayTier(chart, data.coverage, plan.mltBackdropArchiveId, palette, plan.stylePreset);
  if (!tier) return false;
  if (!map.getSource(MLT_BACKDROP_SOURCE_ID)) {
    const spec = tier.source[MLT_BACKDROP_SOURCE_ID] as SourceSpecification | undefined;
    if (spec) map.addSource(MLT_BACKDROP_SOURCE_ID, spec);
  }
  const anchor =
    liveLayerIds(map).find(
      (id) =>
        !id.startsWith(MLT_BACKDROP_LAYER_PREFIX) &&
        (id.startsWith(MLT_CHART_LAYER_PREFIX) || id.startsWith(COMPOSITED_CELL_SOURCE_PREFIX)),
    ) ?? null;
  let added = 0;
  for (const layer of tier.layers) {
    if (map.getLayer(layer.id)) continue;
    map.addLayer(layer as LayerSpecification, anchor ?? undefined);
    added += 1;
  }
  return added > 0;
}

/**
 * Carries out the operation the diff names.  `setStyle(..., { diff: false })` is reserved for the
 * rebuild reasons; brightness alone is a paint-only update; anything else is a no-op that returns
 * the applied identity unchanged (so re-applying the same plan emits no map work — A1).
 */
export function applyDisplayPlan(
  map: MapLibreMap,
  request: DisplayApplyRequest,
): DisplayApplyResult {
  const { plan, applied, diff, data, palette, hooks } = request;
  if (diff.needsStyleRebuild) {
    const archiveChanged = applied.archiveId !== plan.activeArchiveId;
    // Rebuild trace (`logDebug` — dev builds only): the reason the diff named and the structure
    // that moved.  Deliberately no planKey text: the key embeds every installed coverage archive
    // id (hundreds on a full MLT inventory), so only its verdict is stated.
    logDebug(
      `[chart] setStyle reason=${diff.rebuildReason} ` +
        `key=${applied.planKey ? "tracked" : "inconsistent"} ` +
        `active ${applied.archiveId ?? "null"}→${plan.activeArchiveId ?? "null"} ` +
        `underlay ${applied.mltBackdropArchiveId ?? "null"}→${plan.mltBackdropArchiveId ?? "null"} ` +
        `cells [${applied.compositedCellIds.join(",")}]→[${plan.compositedCellIds.join(",")}] ` +
        `backdrop ${applied.backdropArchiveId ?? "null"}→${plan.backdropArchiveId ?? "null"}`,
    );
    const current = data.active;
    // The 2-tier MLT underlay is part of the style's structural identity: the rebuild carries the
    // plan's backdrop archive id (null when the active cell fills the viewport), so a view that
    // crosses the fill boundary rebuilds with or without it.  The log names the underlay row's band
    // and zoom range so the live trace shows what was chosen, and the built style's source order
    // proves the plan and the style agree (`chart → mlt-backdrop → backdrop → chart-coverage`).
    const underlayRow =
      plan.mltBackdropArchiveId === null
        ? null
        : (data.coverage.find((row) => row.archive_id === plan.mltBackdropArchiveId) ?? null);
    if (underlayRow !== null && applied.mltBackdropArchiveId !== plan.mltBackdropArchiveId) {
      logInfo(
        `[chart] MLT backdrop underlay ${underlayRow.archive_id} (${underlayRow.band || "no band"}, z${underlayRow.min_zoom}-${underlayRow.max_zoom}) beneath ${plan.activeArchiveId ?? "(no active archive)"}`,
      );
    }
    const style = buildChartStyle(
      current,
      data.backdrop,
      data.coverage,
      palette,
      plan.mltBackdropArchiveId,
      plan.stylePreset,
      plan.overlays,
      plan.compositedCellIds,
    );
    // `diff: false` forces the full `_updateStyle` path: an inline diff succeeds when the old
    // style is loaded but MapLibre does not emit `style.load` for it, and the symbol pack waits
    // for `style.load` (the caller already defers until the current style is loaded).
    map.setStyle(style, {
      diff: false,
    });
    // `setStyle` rebuilds the style without the in-process sprite images, so the pack is
    // re-registered for the new palette (the palette fingerprint skips an unchanged one).
    logDebug(
      `[chart] symbol refresh after setStyle scheme=${plan.display.scheme} brightness=${plan.display.brightness}`,
    );
    void applyChartSymbolImages(map, palette, { refresh: true });
    let jumpedToArchiveId: string | null = null;
    if (current) {
      if (archiveChanged) {
        if (plan.switchDecision.keepView) {
          // Viewport-driven switch: the operator's camera is already over this chart, so keep it
          // exactly where they panned — an auto-switch must not yank the view to the archive's
          // own centre.
          logInfo(`[chart] auto-switched to archive ${current.archive_id} (view kept)`);
        } else {
          // Explicit activation (Use / install / app start): frame the archive.  Mark the move as
          // ours so its `moveend` is not read back as an operator pan.  The opening zoom is the
          // active coverage row's EFFECTIVE band floor, never the header's `min_zoom` / `center_zoom`:
          // a pre-baked MLT archive states 0 for both, and opening at z0 drew the whole cell's
          // ~16k marks and linework inside a few hundred pixels.
          const activeRow = data.coverage.find((row) => row.archive_id === current.archive_id);
          const openingFloor =
            activeRow && Number.isFinite(activeRow.min_zoom)
              ? activeRow.min_zoom
              : current.min_zoom;
          hooks.beforeProgrammaticMove();
          map.jumpTo({
            center: [current.center_longitude, current.center_latitude],
            zoom: Math.max(openingFloor, current.center_zoom),
          });
          jumpedToArchiveId = current.archive_id;
          logInfo(
            `[chart] view centred on archive ${current.archive_id} at z${Math.max(openingFloor, current.center_zoom)} (band floor z${openingFloor})`,
          );
        }
      }
      const sourceOrder = Object.keys(style.sources ?? {}).join(",") || "none";
      logInfo(
        `[chart] style built for archive ${current.archive_id} (${plan.display.scheme}) — sources ${sourceOrder}, layers ${style.layers.length}, underlay ${plan.mltBackdropArchiveId ?? "none"}, cells ${plan.compositedCellIds.join(",") || "none"}`,
      );
    }
    return {
      applied: appliedFromPlan(plan),
      rebuilt: true,
      rebuildReason: diff.rebuildReason,
      archiveChanged,
      jumpedToArchiveId,
    };
  }
  if (diff.compositeOnly || diff.underlayOnly) {
    // In-place tier ops — the camera-only path.  No `setStyle`, so no source is re-created, no tile
    // cache dropped, no sprite refreshed and the camera is untouched.
    const ops: string[] = [];
    if (diff.underlayOnly) {
      const changed = applyUnderlayInPlace(map, plan, data, palette);
      ops.push(`underlay ${plan.mltBackdropArchiveId ?? "off"} (${changed ? "applied" : "no-op"})`);
    }
    if (diff.compositeOnly) {
      const added = applyCompositeCellsInPlace(map, plan, applied, data, palette);
      ops.push(
        `cells [${applied.compositedCellIds.join(",") || "none"}]→[${plan.compositedCellIds.join(",") || "none"}] (+${added} layer(s))`,
      );
    }
    logDebug(`[chart] tier apply in place — ${ops.join("; ")} (no setStyle)`);
    return {
      applied: appliedFromPlan(plan),
      rebuilt: false,
      rebuildReason: null,
      archiveChanged: false,
      jumpedToArchiveId: null,
    };
  }
  if (diff.paintOnly || diff.layoutOnly) {
    if (diff.paintOnly) {
      applyStylePaint(
        map,
        buildChartStyle(
          data.active,
          data.backdrop,
          data.coverage,
          palette,
          plan.mltBackdropArchiveId,
          plan.stylePreset,
          plan.overlays,
          plan.compositedCellIds,
        ),
      );
      // The dimmer multiplies the sprite colours too: the pack is re-rasterized from the resolved
      // palette when the fingerprint moves, and a no-op palette returns before touching the map.
      void applyChartSymbolImages(map, palette);
      logInfo(
        `[chart] palette applied scheme=${plan.display.scheme} brightness=${plan.display.brightness}`,
      );
    }
    if (diff.layoutOnly) {
      // Overlay visibility alone: flip `layout.visibility` on the layers the style already carries.
      applyOverlayVisibility(map, plan.overlays);
      logInfo(`[chart] overlay visibility applied ${plan.overlayVisibility || "none"}`);
    }
    return {
      applied: appliedFromPlan(plan),
      rebuilt: false,
      rebuildReason: null,
      archiveChanged: false,
      jumpedToArchiveId: null,
    };
  }
  return {
    applied,
    rebuilt: false,
    rebuildReason: null,
    archiveChanged: false,
    jumpedToArchiveId: null,
  };
}
