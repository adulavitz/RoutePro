/**
 * chartViewState.ts — Sense: the pure lift of the live map view into one `ViewSnapshot`.
 *
 * Moved out of `ChartView.tsx` (Phase 2 of the Sense → Decide → Apply architecture) so the
 * viewport rules are unit-testable without a webview (`scripts/check-chart-display.mjs`).  No
 * MapLibre value import, no DOM, no clock: the caller supplies the raw numbers and the epoch.
 *
 * Two rules live here and nowhere else:
 *   • **Bounds clamping** — a wrapped or world-wide viewport answers the whole world (never an
 *     inverted box), and an ordinary viewport is clamped to ±180 / ±90 (the catalog's "In current
 *     map view" filter and the viewport fallback of the archive pick read this).
 *   • **Coverage state** — below the archive's minimum zoom is `below-scale`; a viewport wider than
 *     the globe or wrapping the antimeridian (`west > east`) is `in` (it overlaps a non-wrapping
 *     archive bounds); otherwise intersection decides `in` vs `outside`.
 */
import type { ChartArchiveInfo, ChartBounds } from "./types";
import type { ChartCoverageState } from "./chartTelemetry";

/** A map centre in degrees (MapLibre's `getCenter()` shape). */
export interface ChartViewCenter {
  longitude: number;
  latitude: number;
}

/** Raw viewport corners as the map reports them — may wrap past ±180, `east` may precede `west`. */
export interface ViewExtent {
  west: number;
  south: number;
  east: number;
  north: number;
}

/** What the view hands the Sense stage: plain numbers lifted off the live map. */
export interface ViewInput {
  center: ChartViewCenter;
  zoom: number;
  west: number;
  south: number;
  east: number;
  north: number;
  size?: { width: number; height: number } | null;
  moving?: boolean;
  takenAtEpochSecs: number;
}

/** The sensed view — consumed by Decide; never crosses IPC. */
export interface ViewSnapshot {
  center: ChartViewCenter;
  zoom: number;
  /** The visible extent clamped to ±180 / ±90, or the whole world when the view wraps; `null` when unreadable. */
  bounds: ChartBounds | null;
  /** The raw corners the coverage rule reads (antimeridian-aware); `null` when unreadable. */
  extent: ViewExtent | null;
  size: { width: number; height: number } | null;
  moving: boolean;
  takenAtEpochSecs: number;
}

/** The whole world as the clamp answers a wrapped or world-wide viewport (matches the old capture). */
const WORLD_BOUNDS: ChartBounds = {
  min_longitude: -180,
  min_latitude: -85.0511,
  max_longitude: 180,
  max_latitude: 85.0511,
};

function extentOf(input: ViewInput): ViewExtent | null {
  const corners = [input.west, input.south, input.east, input.north];
  if (!corners.every((value) => Number.isFinite(value))) return null;
  return { west: input.west, south: input.south, east: input.east, north: input.north };
}

/**
 * Clamps a raw visible extent to the catalog filter's box: the whole world for a wrapped or
 * world-wide viewport, otherwise each corner clamped to ±180 / ±90.  `null` for a non-finite box.
 */
export function clampViewBounds(extent: ViewExtent): ChartBounds | null {
  const { west, south, east, north } = extent;
  if (![west, south, east, north].every((value) => Number.isFinite(value))) return null;
  // A viewport wider than the globe, or one wrapping the antimeridian (west > east), overlaps a
  // non-wrapping archive bounds — never report an inverted box.
  if (east - west >= 360 || east <= west) return { ...WORLD_BOUNDS };
  return {
    min_longitude: Math.max(-180, Math.min(180, west)),
    min_latitude: Math.max(-90, Math.min(90, south)),
    max_longitude: Math.max(-180, Math.min(180, east)),
    max_latitude: Math.max(-90, Math.min(90, north)),
  };
}

/** Lifts the raw map numbers into the snapshot every later stage reads. */
export function senseView(input: ViewInput): ViewSnapshot {
  const extent = extentOf(input);
  const center =
    Number.isFinite(input.center.longitude) && Number.isFinite(input.center.latitude)
      ? { longitude: input.center.longitude, latitude: input.center.latitude }
      : { longitude: 0, latitude: 0 };
  return {
    center,
    zoom: Number.isFinite(input.zoom) ? input.zoom : 0,
    bounds: extent ? clampViewBounds(extent) : null,
    extent,
    size:
      input.size && input.size.width >= 0 && input.size.height >= 0
        ? { width: input.size.width, height: input.size.height }
        : null,
    moving: input.moving === true,
    takenAtEpochSecs: Number.isFinite(input.takenAtEpochSecs) ? input.takenAtEpochSecs : 0,
  };
}

/**
 * Derives the coverage state from the sensed view and the archive — the one rule the notice,
 * status flag, aria label and setup section all read.
 *
 * Below the archive's minimum zoom the chart source requests no tiles (its `minzoom` clips them),
 * so the backdrop is already what the operator is looking at; outside its bounds the chart source
 * stops requesting tiles for the same reason (`bounds`).  No archive (or an unreadable extent)
 * answers `in`: there is no chart to be outside of.
 */
export function coverageStateForView(
  view: Pick<ViewSnapshot, "zoom" | "extent">,
  archive: Pick<ChartArchiveInfo, "min_zoom" | "bounds"> | null,
): ChartCoverageState {
  if (archive === null) return "in";
  if (view.zoom < archive.min_zoom) return "below-scale";
  const extent = view.extent;
  if (extent === null) return "in";
  const { west, south, east, north } = extent;
  if (east - west >= 360 || east <= west) return "in";
  const { min_longitude, min_latitude, max_longitude, max_latitude } = archive.bounds;
  const intersects =
    west <= max_longitude &&
    east >= min_longitude &&
    south <= max_latitude &&
    north >= min_latitude;
  return intersects ? "in" : "outside";
}
