/**
 * chartViewSwitch.ts — pure viewport → chart selection (Step 1, single active archive).
 *
 * `ChartView` shows one archive at a time (one MapLibre source); when the camera settles, this
 * module decides which installed archive the view is actually looking at.  Everything here is pure
 * math over `ChartCoverage` records — no MapLibre, no React, no I/O — so the decision is unit-tested
 * through a gate (`npm run check:view`) and `ChartView` keeps only the debounce and the activation
 * call.
 *
 * Rules:
 *  1. Only archives whose zoom range contains the current zoom are candidates (a chart source
 *     clips outside its own `min_zoom`/`max_zoom`, so a chart that cannot render at this zoom is
 *     never a match).
 *  2. The centre decides first: archives whose extent contains the centre.  When several overlap
 *     there, the **highest band priority wins** (`ChartCoverage.band_priority`, published by the
 *     Rust band policy — every pre-baked archive declares `min_zoom 0`, so its header cannot say
 *     which band it is); with no band recorded, or the same band, the **smallest extent wins** —
 *     the largest-scale chart over a coarser one, which is what a plotter does.
 *  3. Only when no archive contains the centre does the viewport fall back to archives that merely
 *     intersect it, and then the one covering the largest share of the viewport wins — a small
 *     chart clipping a corner must not take over the screen from the chart filling it.
 *  4. Ties break by the currently active archive (a tie never swaps), then by archive id, so the
 *     choice is deterministic and can never oscillate.
 */
import type { ChartBounds, ChartCoverage } from "./types";

/** A map centre in degrees (MapLibre's `getCenter()` shape). */
export interface ChartViewCenter {
  longitude: number;
  latitude: number;
}

/** Is the centre inside the archive's extent?  Inclusive on the archive's own edges. */
export function boundsContainCenter(bounds: ChartBounds, center: ChartViewCenter): boolean {
  return (
    center.longitude >= bounds.min_longitude &&
    center.longitude <= bounds.max_longitude &&
    center.latitude >= bounds.min_latitude &&
    center.latitude <= bounds.max_latitude
  );
}

/** Do two extents overlap at all (touching edges count)? */
export function boundsIntersect(a: ChartBounds, b: ChartBounds): boolean {
  return (
    a.min_longitude <= b.max_longitude &&
    a.max_longitude >= b.min_longitude &&
    a.min_latitude <= b.max_latitude &&
    a.max_latitude >= b.min_latitude
  );
}

/** A zoom fits an archive when it is inside the archive's own range (inclusive). */
export function zoomFitsArchive(archive: ChartCoverage, zoom: number): boolean {
  return zoom >= archive.min_zoom && zoom <= archive.max_zoom;
}

/**
 * Extent area in square degrees, scaled by `cos(latitude)` so a northern cell is not mistaken for
 * a larger chart than a southern one of the same degree span.  Smallest area = largest scale.
 */
export function boundsArea(bounds: ChartBounds): number {
  const midLatitude = (bounds.min_latitude + bounds.max_latitude) / 2;
  const width = Math.max(0, bounds.max_longitude - bounds.min_longitude);
  const height = Math.max(0, bounds.max_latitude - bounds.min_latitude);
  return width * height * Math.cos((midLatitude * Math.PI) / 180);
}

/** The area two extents share (`0` when they do not overlap). */
export function boundsOverlapArea(a: ChartBounds, b: ChartBounds): number {
  const minLongitude = Math.max(a.min_longitude, b.min_longitude);
  const maxLongitude = Math.min(a.max_longitude, b.max_longitude);
  const minLatitude = Math.max(a.min_latitude, b.min_latitude);
  const maxLatitude = Math.min(a.max_latitude, b.max_latitude);
  if (maxLongitude <= minLongitude || maxLatitude <= minLatitude) return 0;
  return boundsArea({
    min_longitude: minLongitude,
    min_latitude: minLatitude,
    max_longitude: maxLongitude,
    max_latitude: maxLatitude,
  });
}

/** Smallest extent-area difference that counts as a real ordering difference (not float noise). */
export const AREA_EPSILON = 1e-9;

/** Code-unit ordering — deterministic across hosts, unlike `localeCompare`. */
export function compareArchiveId(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function activeFirst(a: ChartCoverage, b: ChartCoverage): number {
  if (a.is_active !== b.is_active) return a.is_active ? -1 : 1;
  return compareArchiveId(a.archive_id, b.archive_id);
}

/**
 * Chooses the best installed archive for a view, or `null` when none fits.
 *
 * @param archives every installed archive (`ChartStatus.coverage`)
 * @param center   the map centre
 * @param zoom     the map zoom
 * @param viewport the visible extent, used only as the fallback when no archive contains `center`
 */
export function pickChartForView(
  archives: ChartCoverage[],
  center: ChartViewCenter,
  zoom: number,
  viewport: ChartBounds | null = null,
): ChartCoverage | null {
  const fitted = archives.filter((archive) => zoomFitsArchive(archive, zoom));
  if (fitted.length === 0) return null;
  const containing = fitted.filter((archive) => boundsContainCenter(archive.bounds, center));
  if (containing.length > 0) {
    const ranked = [...containing].sort((a, b) => {
      // Band priority first: the finest band covering the centre wins over a coarser one, even
      // when the coarser chart's extent happens to be smaller.  `null` ranks below every band, so
      // archives with no recorded band keep the extent-only ordering they always had.
      const priorityA = a.band_priority ?? -1;
      const priorityB = b.band_priority ?? -1;
      if (priorityA !== priorityB) return priorityB - priorityA;
      const delta = boundsArea(a.bounds) - boundsArea(b.bounds);
      if (Math.abs(delta) > AREA_EPSILON) return delta;
      return activeFirst(a, b);
    });
    return ranked[0] ?? null;
  }
  if (!viewport) return null;
  const intersecting = fitted.filter((archive) => boundsIntersect(archive.bounds, viewport));
  if (intersecting.length === 0) return null;
  const ranked = [...intersecting].sort((a, b) => {
    const delta = boundsOverlapArea(b.bounds, viewport) - boundsOverlapArea(a.bounds, viewport);
    if (Math.abs(delta) > AREA_EPSILON) return delta;
    return activeFirst(a, b);
  });
  return ranked[0] ?? null;
}
