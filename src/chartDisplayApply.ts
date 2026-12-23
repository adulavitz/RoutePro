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
 *       framed for an explicit activation), and a paint-only `setPaintProperty` pass for a
 *       brightness change (A5/A6).  Nothing else is touched.
 */
import type { Map as MapLibreMap } from "maplibre-gl";

import { applyStylePaint, buildChartStyle } from "./chartStyle";
import { applyChartSymbolImages } from "./chartSymbols";
import { COMPOSITED_CELL_SOURCE_PREFIX } from "./chartComposite";
import { senseView, type ViewSnapshot } from "./chartViewState";
import type { AppliedDisplay, DisplayDiff, DisplayPlan } from "./chartDisplayPlan";
import type { ChartPalette } from "./chartPalette";
import type { ChartArchiveInfo, ChartCoverage } from "./types";
import { logInfo } from "./logging";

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

const UNTRACKED: AppliedDisplay = {
  planKey: "",
  archiveId: null,
  mltBackdropArchiveId: null,
  compositedCellIds: [],
  backdropArchiveId: null,
  coverageArchiveIds: [],
  display: { scheme: "day", brightness: 1 },
  sourceIds: [],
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
  let readable = false;
  try {
    const style = map.getStyle();
    const sources = (style?.sources ?? {}) as Record<string, unknown>;
    sourceIds = Object.keys(sources).sort();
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
    readable = true;
  } catch {
    // A map that is mid-teardown or has no style yet has nothing measurable; the tracked identity
    // stands as-is rather than reporting an invented empty structure.
    readable = false;
  }
  if (!readable) return tracked ?? UNTRACKED;
  const consistent =
    tracked !== null &&
    tracked.archiveId === archiveId &&
    tracked.mltBackdropArchiveId === mltBackdropArchiveId &&
    sameIds(tracked.compositedCellIds, compositedCellIds) &&
    tracked.backdropArchiveId === backdropArchiveId &&
    sameIds(tracked.coverageArchiveIds, coverageArchiveIds) &&
    sameIds(tracked.sourceIds, sourceIds);
  return {
    planKey: consistent && tracked ? tracked.planKey : "",
    archiveId,
    mltBackdropArchiveId,
    compositedCellIds,
    backdropArchiveId,
    coverageArchiveIds,
    display: tracked?.display ?? UNTRACKED.display,
    sourceIds,
  };
}

/** The applied identity a plan produces once Apply has carried it out. */
export function appliedFromPlan(plan: DisplayPlan): AppliedDisplay {
  return {
    planKey: plan.planKey,
    archiveId: plan.activeArchiveId,
    mltBackdropArchiveId: plan.mltBackdropArchiveId,
    compositedCellIds: [...plan.compositedCellIds],
    backdropArchiveId: plan.backdropArchiveId,
    coverageArchiveIds: [...plan.coverageArchiveIds],
    display: { scheme: plan.display.scheme, brightness: plan.display.brightness },
    sourceIds: [...plan.sources],
  };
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
