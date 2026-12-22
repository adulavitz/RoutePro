/**
 * chartMltBackdrop.ts — the 2-tier MLT underlay decision: which installed coarser MLT archive, if
 * any, is drawn beneath the active MLT chart.
 *
 * The chart stack keeps ONE active archive for status, click-to-inspect and auto-switch.  The
 * underlay is strictly display: a coarser installed MLT cell rendered under the active MLT layer
 * group so the viewport is covered edge to edge when the active cell does not fill it.  This
 * module is the pure decision — no MapLibre, no React, no clock, no logging — so the rule is
 * unit-tested through `npm run check:view` / `npm run check:display` and one helper is also read by
 * the style builder (`chartStyle.ts`) so the plan and the built style can never disagree about
 * which archive qualifies.
 *
 * Rules:
 *  1. **MLT only, and only beneath an MLT active archive.**  An MVT active archive (`tile_type !==
 *     "mlt"`) never gets an MLT underlay — the MVT path is untouched by this feature.
 *  2. **Only when the active cell does not fill the viewport.**  The sensed viewport (the clamped
 *     `ViewSnapshot.bounds`) must extend beyond the active archive's bounds, or the view sits below
 *     the active archive's effective band floor (`ChartCoverage.min_zoom`).  An unreadable viewport
 *     is "no evidence of a gap" → no underlay (never a fabricated one).
 *  3. **Coarser only.**  A candidate is coarser than the active cell when its recorded band
 *     priority is lower (a lower usage band), or — when either side records no band — its ceiling
 *     (`max_zoom`) is lower.  Same-band siblings rank by the lower ceiling.
 *  4. **Measured, never guessed.**  A candidate must be an MLT coverage row whose bounds and zoom
 *     range are finite, whose `min_zoom` is not above the current zoom (MapLibre requests no tile
 *     below a source's `minzoom`, so such a backdrop would draw nothing), and which actually
 *     overlaps the viewport.
 *  5. **Deterministic ranking.**  Covers the whole viewport first, then the largest overlap with
 *     the view, then the finest coarser tier (highest band priority), then the smallest extent,
 *     then the archive id — so the same inputs always choose the same backdrop.
 */
import {
  AREA_EPSILON,
  boundsArea,
  boundsIntersect,
  boundsOverlapArea,
  compareArchiveId,
} from "./chartViewSwitch.ts";
import type { ChartArchiveInfo, ChartBounds, ChartCoverage } from "./types";
import type { ViewSnapshot } from "./chartViewState";

/** The active-archive fields the underlay decision reads. */
export type MltBackdropActive = Pick<
  ChartArchiveInfo,
  "archive_id" | "tile_type" | "bounds" | "min_zoom" | "max_zoom"
>;

/** Everything the decision needs: the active archive, the installed coverage and the sensed view. */
export interface MltBackdropInput {
  active: MltBackdropActive | null;
  archives: readonly ChartCoverage[];
  view: Pick<ViewSnapshot, "zoom" | "bounds">;
}

/** Whether a bounds box is four finite numbers in a non-inverted order. */
export function boundsFinite(bounds: ChartBounds): boolean {
  return (
    Number.isFinite(bounds.min_longitude) &&
    Number.isFinite(bounds.min_latitude) &&
    Number.isFinite(bounds.max_longitude) &&
    Number.isFinite(bounds.max_latitude) &&
    bounds.min_longitude <= bounds.max_longitude &&
    bounds.min_latitude <= bounds.max_latitude
  );
}

/** Is `inner` entirely inside `outer`?  Both boxes must be finite; touching edges count. */
export function boundsContainBounds(outer: ChartBounds, inner: ChartBounds): boolean {
  if (!boundsFinite(outer) || !boundsFinite(inner)) return false;
  return (
    inner.min_longitude >= outer.min_longitude &&
    inner.max_longitude <= outer.max_longitude &&
    inner.min_latitude >= outer.min_latitude &&
    inner.max_latitude <= outer.max_latitude
  );
}

/**
 * Whether one installed coverage row can be an MLT underlay source: an MLT archive with finite
 * bounds and a usable zoom range.  Shared by the decision and the style builder — one definition,
 * so `plan.sources` and the built style cannot disagree.
 */
export function usableMltCoverageRow(row: ChartCoverage): boolean {
  return (
    row.tile_type === "mlt" &&
    boundsFinite(row.bounds) &&
    Number.isFinite(row.min_zoom) &&
    Number.isFinite(row.max_zoom) &&
    row.min_zoom <= row.max_zoom
  );
}

/**
 * Does the active archive fill the whole viewport at this zoom — i.e. does the view need no
 * underlay?  True when the viewport sits inside the active bounds and the zoom is at or above the
 * active archive's effective band floor.  An unreadable viewport answers true (no measured gap).
 */
export function activeFillsViewport(
  active: MltBackdropActive,
  activeRow: ChartCoverage | undefined,
  view: Pick<ViewSnapshot, "zoom" | "bounds">,
): boolean {
  const viewport = view.bounds;
  if (viewport === null || !boundsFinite(viewport)) return true;
  if (!boundsFinite(active.bounds)) return true;
  const floor =
    activeRow && Number.isFinite(activeRow.min_zoom) ? activeRow.min_zoom : active.min_zoom;
  if (Number.isFinite(view.zoom) && Number.isFinite(floor) && view.zoom < floor) return false;
  return boundsContainBounds(active.bounds, viewport);
}

/** Whether `candidate` is a coarser tier than the active archive (rule 3). */
function coarserThan(
  candidate: ChartCoverage,
  active: MltBackdropActive,
  activePriority: number | null,
): boolean {
  if (candidate.band_priority !== null && activePriority !== null) {
    if (candidate.band_priority !== activePriority) return candidate.band_priority < activePriority;
    return candidate.max_zoom < active.max_zoom;
  }
  return candidate.max_zoom < active.max_zoom;
}

/**
 * The deterministic MLT underlay archive for one view, or `null` when none qualifies (rules 1–5).
 * Pure and idempotent: identical inputs answer the same coverage row (or `null`).
 */
export function pickMltBackdrop(input: MltBackdropInput): ChartCoverage | null {
  const { active, archives, view } = input;
  if (active === null || active.tile_type !== "mlt" || !boundsFinite(active.bounds)) return null;
  const viewport = view.bounds;
  if (viewport === null || !boundsFinite(viewport)) return null;
  if (!Number.isFinite(view.zoom)) return null;
  const activeRow = archives.find((row) => row.archive_id === active.archive_id);
  if (activeFillsViewport(active, activeRow, view)) return null;
  const activePriority = activeRow?.band_priority ?? null;
  const candidates = archives.filter(
    (row) =>
      row.archive_id !== active.archive_id &&
      usableMltCoverageRow(row) &&
      row.min_zoom <= view.zoom &&
      coarserThan(row, active, activePriority) &&
      boundsIntersect(row.bounds, viewport),
  );
  if (candidates.length === 0) return null;
  const ranked = [...candidates].sort((a, b) => {
    const coversA = boundsContainBounds(a.bounds, viewport) ? 1 : 0;
    const coversB = boundsContainBounds(b.bounds, viewport) ? 1 : 0;
    if (coversA !== coversB) return coversB - coversA;
    const overlap = boundsOverlapArea(b.bounds, viewport) - boundsOverlapArea(a.bounds, viewport);
    if (Math.abs(overlap) > AREA_EPSILON) return overlap;
    const priorityA = a.band_priority ?? -1;
    const priorityB = b.band_priority ?? -1;
    if (priorityA !== priorityB) return priorityB - priorityA;
    const area = boundsArea(a.bounds) - boundsArea(b.bounds);
    if (Math.abs(area) > AREA_EPSILON) return area;
    return compareArchiveId(a.archive_id, b.archive_id);
  });
  return ranked[0] ?? null;
}

