/**
 * chartComposite.ts — the viewport-scoped multi-cell decision: which installed same-band MLT
 * cells are composited beside the active chart for one view.
 *
 * The chart stack keeps ONE active archive for status, click-to-inspect and auto-switch.  This
 * module decides which same-band neighbours join it as display-only sources so a feature that
 * straddles a cell boundary (the LOOP fairway, the Delta coastline) draws continuously instead of
 * clipping at the active cell's edge.  Pure on purpose — no MapLibre, no React, no clock, no
 * logging — so the rule is unit-tested through `npm run check:display` and cannot drift from the
 * decision it describes.
 *
 * Why same-band only, measured against the installed corpus (341 archives, 331 MLT):
 *   • Same-band cells are **disjoint** — no overlapping pair inside any banded group — and each
 *     cell clips its features exactly at its own edge (a decoded seam carried 0 duplicate feature
 *     signatures in 1,873 features), so compositing them adds information and never double-draws.
 *   • Cross-band cells are different generalisations of the same coast (a coastal cell records
 *     `oscl` 90,000, an approach cell 22,500) — compositing two bands would multiply double-drawn
 *     linework without adding information.  The coarser tier stays the single `mlt-backdrop`.
 *
 * Rules:
 *  1. **MLT only, beside an MLT active archive that records a usage band.**  MVT is never
 *     composited (ten unbanded MVT archives overlap each other — the MVT path stays untouched),
 *     and an active archive with no recorded band cannot prove "same band", so nothing is guessed.
 *  2. **Same band, never the active archive.**  A candidate's `band_priority` must equal the
 *     active row's; the active archive keeps the `chart` source and is never repeated.
 *  3. **A floor the archive can actually draw at.**  `row.min_zoom <= view.zoom` to enter
 *     (MapLibre requests no tile below a source's `minzoom`); a cell already seated stays while
 *     the zoom is within [`COMPOSITE_ZOOM_DEADBAND`] of its floor, so hovering across a band
 *     floor cannot thrash the set.
 *  4. **Measured, never guessed.**  Finite bounds and zoom range ([`usableMltCoverageRow`]), and a
 *     positive overlap area with the viewport to enter — a cell that only touches the edge adds no
 *     pixel and is not composited.
 *  5. **Sticky slots.**  A seated cell is kept while it still qualifies and intersects the
 *     viewport grown by [`COMPOSITE_KEEP_MARGIN`], so panning along a seam does not rebuild the
 *     style; new cells only fill the seats the cap leaves free.
 *  6. **Deterministic ranking.**  Largest overlap with the view first, then the smallest extent,
 *     then the archive id — and the seated set is always emitted in that rank order, so the style
 *     build is identical for identical inputs whatever order the inventory arrived in.
 *  7. **Hard cap.**  At most [`MAX_COMPOSITED_CELLS`] composited cells; a cell that qualified but
 *     lost its seat says so in the trace.
 */
import {
  AREA_EPSILON,
  boundsArea,
  boundsIntersect,
  boundsOverlapArea,
  compareArchiveId,
} from "./chartViewSwitch.ts";
import { boundsFinite, usableMltCoverageRow, type MltBackdropActive } from "./chartMltBackdrop.ts";
import type { ChartBounds, ChartCoverage } from "./types";
import type { ViewSnapshot } from "./chartViewState";

/**
 * How many same-band cells are composited beside the active archive.  Measured over 60 sampled
 * views of the installed corpus: the four highest-ranked same-band cells cover 0.90–1.00 of the
 * frame at the nominal (even) band zooms, and the residual at the one-zoom grace edges stays the
 * coarser `mlt-backdrop` tier's job.
 */
export const MAX_COMPOSITED_CELLS = 4;

/**
 * How far the viewport is grown on every side (a fraction of its own span) while deciding whether
 * a cell already seated may stay.  Small pans across a seam keep their cells; a cell is dropped
 * only once it leaves the padded box.
 */
export const COMPOSITE_KEEP_MARGIN = 0.15;

/**
 * The zoom band around a seated cell's own floor before it is dropped, and the only zoom slack in
 * this decision: entering needs `zoom >= min_zoom`, staying needs `zoom >= min_zoom - deadband`.
 * One zoom step of grace on the band policy crosses two bands at once, so this is what keeps a
 * hover across that floor from re-selecting on every settle.
 */
export const COMPOSITE_ZOOM_DEADBAND = 0.25;

/** The source-id (and layer-id prefix) family every composited cell is namespaced under. */
export const COMPOSITED_CELL_SOURCE_PREFIX = "mlt-cell-";

/** How many candidate rows the diagnostic trace carries (eligible rows first). */
export const COMPOSITE_TRACE_LIMIT = 8;

/** Everything the decision needs: the active archive, the installed coverage and the sensed view. */
export interface CompositeInput {
  active: MltBackdropActive | null;
  archives: readonly ChartCoverage[];
  view: Pick<ViewSnapshot, "zoom" | "bounds">;
  /**
   * The ids already composited on the map (the previous decision).  Optional so a cold start or a
   * test that does not model history keeps the plain rank rule.
   */
  current?: readonly string[];
}

/** One installed same-band row's measured verdict in the compositing decision. */
export interface CompositeCandidateTrace {
  archive_id: string;
  band: string;
  band_priority: number | null;
  min_zoom: number;
  max_zoom: number;
  /** `"eligible"` (or the reason it was kept), or the measured reason the row was rejected. */
  verdict: string;
}

/** The full decision: the seated cells (rank order), why, and the bounded candidate verdicts. */
export interface CompositeDecision {
  cells: ChartCoverage[];
  /** One sentence: which cells are composited, or why there are none. */
  reason: string;
  /** Candidate rows examined — eligible rows first, bounded to [`COMPOSITE_TRACE_LIMIT`]. */
  candidates: CompositeCandidateTrace[];
  /** Installed rows that are not MLT at all (counted, not listed individually). */
  nonMltRows: number;
}

/** The MapLibre source id one composited cell is addressed by (tiles by its archive id). */
export function compositedCellSourceId(archiveId: string): string {
  return `${COMPOSITED_CELL_SOURCE_PREFIX}${archiveId}`;
}

/** The layer-id prefix one composited cell's MLT layer group carries. */
export function compositedCellLayerPrefix(archiveId: string): string {
  return `${COMPOSITED_CELL_SOURCE_PREFIX}${archiveId}-`;
}

function zoomText(zoom: number): string {
  return Number.isFinite(zoom) ? String(Math.round(zoom * 10) / 10) : "NaN";
}

/** The viewport grown by `margin` × its own span on every side — the sticky keep box. */
function paddedViewport(viewport: ChartBounds, margin: number): ChartBounds {
  const longitudePad = (viewport.max_longitude - viewport.min_longitude) * margin;
  const latitudePad = (viewport.max_latitude - viewport.min_latitude) * margin;
  return {
    min_longitude: viewport.min_longitude - longitudePad,
    max_longitude: viewport.max_longitude + longitudePad,
    min_latitude: viewport.min_latitude - latitudePad,
    max_latitude: viewport.max_latitude + latitudePad,
  };
}

/** Which candidate is seated first: view overlap, then the smaller extent, then the archive id. */
function compareCandidates(a: ChartCoverage, b: ChartCoverage, viewport: ChartBounds): number {
  const overlap = boundsOverlapArea(b.bounds, viewport) - boundsOverlapArea(a.bounds, viewport);
  if (Math.abs(overlap) > AREA_EPSILON) return overlap;
  const area = boundsArea(a.bounds) - boundsArea(b.bounds);
  if (Math.abs(area) > AREA_EPSILON) return area;
  return compareArchiveId(a.archive_id, b.archive_id);
}

/** Eligible rows first, then the rejects — bounded so a 341-cell install cannot flood the log. */
function boundTrace(
  traces: readonly CompositeCandidateTrace[],
  eligible: ReadonlySet<string>,
): CompositeCandidateTrace[] {
  const accepted = traces.filter((trace) => eligible.has(trace.archive_id));
  const rejected = traces.filter((trace) => !eligible.has(trace.archive_id));
  return [...accepted, ...rejected].slice(0, COMPOSITE_TRACE_LIMIT);
}

/**
 * The full compositing decision with its measured trace — the one implementation
 * `selectCompositedCells` and the view's diagnostic log both read, so the logged reason can never
 * drift from the chosen cells.  Pure: identical inputs answer an identical decision.
 */
export function selectCompositedCells(input: CompositeInput): CompositeDecision {
  const { active, archives, view } = input;
  const nonMltRows = archives.filter((row) => row.tile_type !== "mlt").length;
  const none = (reason: string): CompositeDecision => ({
    cells: [],
    reason,
    candidates: [],
    nonMltRows,
  });
  if (active === null) {
    return none("no active archive — compositing anchors on the foreground MLT chart");
  }
  if (active.tile_type !== "mlt") {
    return none(
      `active ${active.archive_id} is ${active.tile_type || "untiered"} (not MLT) — no same-band cells`,
    );
  }
  if (!boundsFinite(active.bounds)) {
    return none(
      `active ${active.archive_id} has non-finite bounds — the same-band cells cannot be measured`,
    );
  }
  const viewport = view.bounds;
  if (viewport === null || !boundsFinite(viewport)) {
    return none("the viewport bounds are not readable — no evidence of what to composite");
  }
  if (!Number.isFinite(view.zoom)) return none("the view zoom is not finite");
  const activeRow = archives.find((row) => row.archive_id === active.archive_id);
  const activePriority = activeRow?.band_priority ?? null;
  if (activePriority === null) {
    return none(
      `active ${active.archive_id} records no usage band — same-band siblings cannot be proven`,
    );
  }
  // The sticky slots: seated cells that still qualify under the padded keep box and the zoom
  // deadband.  A cell that left the padded view, changed band or fell past the deadband is simply
  // not sticky and meets the ordinary entry rules in the scan below.
  const keepBox = paddedViewport(viewport, COMPOSITE_KEEP_MARGIN);
  const stickyIds = new Set<string>();
  const stickyOrder: string[] = [];
  for (const id of input.current ?? []) {
    if (stickyIds.has(id) || id === active.archive_id) continue;
    const row = archives.find((candidate) => candidate.archive_id === id);
    // A specialty overlay (`ChartCoverage.role === "overlay"`) is never a chart cell.
    if (!row || row.role === "overlay" || !usableMltCoverageRow(row)) continue;
    if (row.band_priority !== activePriority) continue;
    if (row.min_zoom > view.zoom + COMPOSITE_ZOOM_DEADBAND) continue;
    if (!boundsIntersect(row.bounds, keepBox)) continue;
    stickyIds.add(id);
    stickyOrder.push(id);
  }
  const traces: CompositeCandidateTrace[] = [];
  const eligible = new Map<string, ChartCoverage>();
  for (const row of archives) {
    if (row.archive_id === active.archive_id || row.tile_type !== "mlt") continue;
    let verdict: string | null = null;
    if (row.role === "overlay") {
      verdict = "overlay archive — not a chart cell";
    } else if (!usableMltCoverageRow(row)) {
      verdict = "bounds/zoom not finite";
    } else if (row.band_priority !== activePriority) {
      verdict = `not the same band (band ${row.band || "none"}, priority ${row.band_priority ?? "none"})`;
    } else if (stickyIds.has(row.archive_id)) {
      verdict =
        row.min_zoom > view.zoom
          ? `eligible (kept within the zoom deadband: floor z${row.min_zoom} > view z${zoomText(view.zoom)})`
          : "eligible";
    } else if (row.min_zoom > view.zoom) {
      verdict = `floor z${row.min_zoom} > view z${zoomText(view.zoom)}`;
    } else if (!(boundsOverlapArea(row.bounds, viewport) > 0)) {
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
    if (verdict === null || stickyIds.has(row.archive_id)) eligible.set(row.archive_id, row);
  }
  const eligibleIds = new Set(eligible.keys());
  if (eligible.size === 0) {
    return {
      cells: [],
      reason:
        `no installed same-band MLT cell qualifies at z${zoomText(view.zoom)} ` +
        `(${traces.length} same-band row(s) rejected, ${nonMltRows} non-MLT row(s))`,
      candidates: boundTrace(traces, eligibleIds),
      nonMltRows,
    };
  }
  const ranked = [...eligible.values()].sort((a, b) => compareCandidates(a, b, viewport));
  const seated = new Set<string>();
  for (const id of stickyOrder) {
    if (seated.size >= MAX_COMPOSITED_CELLS) break;
    seated.add(id);
  }
  for (const row of ranked) {
    if (seated.size >= MAX_COMPOSITED_CELLS) break;
    seated.add(row.archive_id);
  }
  const cells = ranked.filter((row) => seated.has(row.archive_id));
  for (const trace of traces) {
    if (eligibleIds.has(trace.archive_id) && !seated.has(trace.archive_id)) {
      trace.verdict = `eligible (not seated — ${MAX_COMPOSITED_CELLS}-cell cap)`;
    }
  }
  const beyond = eligible.size - cells.length;
  return {
    cells,
    reason:
      cells.length === 0
        ? "no candidate row"
        : `same-band ${active.band || "MLT"} cell(s) ${cells
            .map((cell) => cell.archive_id)
            .join(", ")} composited beside ${active.archive_id} at z${zoomText(view.zoom)}` +
          (beyond > 0
            ? `; ${beyond} eligible cell(s) beyond the ${MAX_COMPOSITED_CELLS}-cell cap`
            : ""),
    candidates: boundTrace(traces, eligibleIds),
    nonMltRows,
  };
}

/**
 * One diagnostic line for the decision — the inputs it read, the seated cells and each candidate's
 * measured verdict (so a rejected row names its reason, e.g. `floor z11 > view z10.5`).
 */
export function describeCompositedCells(
  input: CompositeInput,
  decision: CompositeDecision = selectCompositedCells(input),
): string {
  const active = input.active;
  const activeText = active
    ? `${active.archive_id}(${active.band || "no band"}, z${active.min_zoom}-${active.max_zoom})`
    : "none";
  const viewText = `z${zoomText(input.view.zoom)}${input.view.bounds === null ? " (no bounds)" : ""}`;
  const cellsText = decision.cells.length
    ? decision.cells.map((cell) => cell.archive_id).join(",")
    : "none";
  const candidates =
    decision.candidates.length === 0
      ? "none"
      : decision.candidates
          .map((candidate) => `${candidate.archive_id}[${candidate.verdict}]`)
          .join(", ");
  return (
    `active ${activeText} view ${viewText} → ${cellsText} (${decision.reason}); ` +
    `candidates: ${candidates}; non-MLT rows ${decision.nonMltRows}`
  );
}
