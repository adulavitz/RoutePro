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
 *     is "no evidence of a gap" → no underlay (never a fabricated one).  The decision is scored on
 *     the **viewport, never on the centre**: after a LOOP-seam switch the active cell is the finer
 *     neighbour that does not contain the view centre, and this underlay is what keeps the rest of
 *     the viewport charted.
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
  "archive_id" | "tile_type" | "bounds" | "min_zoom" | "max_zoom" | "band"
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

/** How many candidate rows the diagnostic trace carries (eligible rows first). */
export const MLT_BACKDROP_TRACE_LIMIT = 8;

/** One installed MLT row's measured verdict in the underlay decision. */
export interface MltBackdropCandidateTrace {
  archive_id: string;
  band: string;
  band_priority: number | null;
  min_zoom: number;
  max_zoom: number;
  /** `"eligible"`, or the measured reason the row was rejected. */
  verdict: string;
}

/** The full decision: the chosen archive (or `null`), why, and the bounded candidate verdicts. */
export interface MltBackdropDecision {
  archive: ChartCoverage | null;
  /** One sentence: why this archive was chosen, or why there is none. */
  reason: string;
  /** Installed MLT rows examined — eligible rows first, bounded to the trace limit. */
  candidates: MltBackdropCandidateTrace[];
  /** Installed rows that are not MLT at all (counted, not listed individually). */
  nonMltRows: number;
}

function zoomText(zoom: number): string {
  return Number.isFinite(zoom) ? String(Math.round(zoom * 10) / 10) : "NaN";
}

/** Eligible rows first, then the rejects — bounded so a 341-cell install cannot flood the log. */
function boundTrace(
  traces: readonly MltBackdropCandidateTrace[],
  eligible: ReadonlySet<string>,
): MltBackdropCandidateTrace[] {
  const accepted = traces.filter((trace) => eligible.has(trace.archive_id));
  const rejected = traces.filter((trace) => !eligible.has(trace.archive_id));
  return [...accepted, ...rejected].slice(0, MLT_BACKDROP_TRACE_LIMIT);
}

/**
 * The full MLT underlay decision with its measured trace — the one implementation
 * `pickMltBackdrop` and the view's diagnostic log both read, so the logged reason can never drift
 * from the chosen archive.  Pure: identical inputs answer an identical decision.
 */
export function decideMltBackdrop(input: MltBackdropInput): MltBackdropDecision {
  const { active, archives, view } = input;
  const nonMltRows = archives.filter((row) => row.tile_type !== "mlt").length;
  const none = (reason: string): MltBackdropDecision => ({
    archive: null,
    reason,
    candidates: [],
    nonMltRows,
  });
  if (active === null) return none("no active archive — the underlay needs a foreground MLT chart");
  if (active.tile_type !== "mlt") {
    return none(`active ${active.archive_id} is ${active.tile_type || "untiered"} (not MLT) — no MLT underlay`);
  }
  if (!boundsFinite(active.bounds)) {
    return none(`active ${active.archive_id} has non-finite bounds — the fill cannot be measured`);
  }
  const viewport = view.bounds;
  if (viewport === null || !boundsFinite(viewport)) {
    return none("the viewport bounds are not readable — no evidence of a gap");
  }
  if (!Number.isFinite(view.zoom)) return none("the view zoom is not finite");
  const activeRow = archives.find((row) => row.archive_id === active.archive_id);
  const activeFloor =
    activeRow && Number.isFinite(activeRow.min_zoom) ? activeRow.min_zoom : active.min_zoom;
  if (activeFillsViewport(active, activeRow, view)) {
    return none(
      `the active cell fills the viewport at z${zoomText(view.zoom)} (active floor z${activeFloor})`,
    );
  }
  const activePriority = activeRow?.band_priority ?? null;
  const traces: MltBackdropCandidateTrace[] = [];
  const eligible = new Set<string>();
  for (const row of archives) {
    if (row.archive_id === active.archive_id || row.tile_type !== "mlt") continue;
    let verdict: string | null = null;
    if (row.role === "overlay") {
      // A specialty overlay (`ChartCoverage.role === "overlay"`) is never an underlay.
      verdict = "overlay archive — never an underlay";
    } else if (!usableMltCoverageRow(row)) {
      verdict = "bounds/zoom not finite";
    } else if (!coarserThan(row, active, activePriority)) {
      verdict = `not coarser (band ${row.band || "none"}, priority ${row.band_priority ?? "none"}, max z${row.max_zoom})`;
    } else if (row.min_zoom > view.zoom) {
      verdict = `floor z${row.min_zoom} > view z${zoomText(view.zoom)}`;
    } else if (!boundsIntersect(row.bounds, viewport)) {
      verdict = "outside the view";
    }
    traces.push({
      archive_id: row.archive_id,
      band: row.band,
      band_priority: row.band_priority,
      min_zoom: row.min_zoom,
      max_zoom: row.max_zoom,
      verdict: verdict ?? "eligible",
    });
    if (verdict === null) eligible.add(row.archive_id);
  }
  if (eligible.size === 0) {
    return {
      archive: null,
      reason:
        `no installed MLT archive is coarser and drawable at z${zoomText(view.zoom)} ` +
        `(${traces.length} MLT candidate row(s) rejected, ${nonMltRows} non-MLT row(s))`,
      candidates: boundTrace(traces, eligible),
      nonMltRows,
    };
  }
  const ranked = archives
    .filter((row) => eligible.has(row.archive_id))
    .sort((a, b) => {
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
  const archive = ranked[0] ?? null;
  return {
    archive,
    reason: archive
      ? `coarser ${archive.band || "MLT"} archive ${archive.archive_id} (z${archive.min_zoom}-${archive.max_zoom}) covers the viewport's missing edges at z${zoomText(view.zoom)}`
      : "no candidate row",
    candidates: boundTrace(traces, eligible),
    nonMltRows,
  };
}

/**
 * The deterministic MLT underlay archive for one view, or `null` when none qualifies (rules 1–5).
 * Pure and idempotent: identical inputs answer the same coverage row (or `null`).  Thin wrapper over
 * `decideMltBackdrop`, so the plan and the diagnostic log share one derivation.
 */
export function pickMltBackdrop(input: MltBackdropInput): ChartCoverage | null {
  return decideMltBackdrop(input).archive;
}

/**
 * One diagnostic line for the decision — the inputs it read, the outcome, and each candidate's
 * measured verdict (so a rejected row names its reason, e.g. `floor z9 > view z7.5`).
 */
export function describeMltBackdrop(
  input: MltBackdropInput,
  decision: MltBackdropDecision = decideMltBackdrop(input),
): string {
  const active = input.active;
  const activeText = active
    ? `${active.archive_id}(${active.band || "no band"}, z${active.min_zoom}-${active.max_zoom})`
    : "none";
  const viewText = `z${zoomText(input.view.zoom)}${input.view.bounds === null ? " (no bounds)" : ""}`;
  const candidates =
    decision.candidates.length === 0
      ? "none"
      : decision.candidates
          .map((candidate) => `${candidate.archive_id}[${candidate.verdict}]`)
          .join(", ");
  return (
    `active ${activeText} view ${viewText} → ${decision.archive?.archive_id ?? "none"} ` +
    `(${decision.reason}); candidates: ${candidates}; non-MLT rows ${decision.nonMltRows}`
  );
}

