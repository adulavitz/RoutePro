/**
 * chartDisplayPlan.ts — Decide + Diff: the one pure place that turns (sensed view, archive
 * inventory, display settings, switch guards) into a `DisplayPlan`, and compares an applied map
 * state against the next plan.
 *
 * Phase 2 of the Sense → Decide → Apply architecture: **behaviour-preserving, single active
 * source.**  The map still draws one archive (plus the backdrop and the coverage outlines); the
 * plan records what that style should be and whether Apply may reuse the current style or must
 * rebuild it.  Multi-source composition is deliberately not enabled here.
 *
 * Purity rules (enforced by `npm run check:display`): no MapLibre value import, no DOM, no clock,
 * no logging, no `localeCompare`.  Runtime imports are extension-qualified so Node's type
 * stripping can load this module directly for the gate; type-only imports are erased.
 *
 * The invariants the gate asserts over this module's output:
 *   I1  activeArchiveId is null or the archive the map should draw; `sources` lists the expected
 *       style source ids ("chart" iff an active archive exists — one active vector source, plus an
 *       optional `mlt-backdrop` underlay beneath it).
 *   I2  layerBands carries one band per `vector_layers` entry, from `vector_layer_zoom` with the
 *       archive range as fallback.
 *   I3  every band stays inside the archive range: min_zoom <= minZoom <= maxZoom <= max_zoom.
 *   I4  a `switch` decision has no blocker, targets an installed archive that is not already
 *       active, and its zoom band fits the sensed zoom (via pickChartForView).
 *   I5  coverageState matches the Sense rule for (active, view).
 *   I6  planKey is structural only — archive / MLT underlay / backdrop / sorted coverage ids /
 *       scheme / layer bands / the S-52 preset (display category, shade count, contour
 *       thresholds) / the installed visible overlay archives — never brightness (paint-only),
 *       timestamps or reason strings.
 *   I7  `sources` order is fixed: chart → mlt-backdrop → backdrop → chart-coverage → the overlay
 *       source ids (`overlay-<id>`, sorted by overlay id).
 *   I8  notices are unique by id, in the fixed chart-none → chart-backdrop → chart-coverage
 *       order, with the levels ChartView renders.
 *   I9  no duplicate ids inside coverageArchiveIds / sources / layerBands.
 *   I10 an unstated value stays null / absent — never a fabricated 0 (a missing layer band falls
 *       back to the archive range; an absent reason produces no notice).
 */
import { pickMltBackdrop } from "./chartMltBackdrop.ts";
import { COMPOSITED_CELL_SOURCE_PREFIX, compositedCellSourceId, selectCompositedCells } from "./chartComposite.ts";
import { MLT_BACKDROP_SOURCE_ID } from "./chartMltStyle.ts";
import {
  SUBSTANTIAL_VIEWPORT_SHARE,
  pickChartForView,
  viewportCoverageShare,
} from "./chartViewSwitch.ts";
import {
  DEFAULT_CHART_PRESET,
  normalizeChartPreset,
  stylePresetKey,
  type ChartPreset,
} from "./chartPreset.ts";
import { coverageNotice } from "./chartTelemetry.ts";
import { coverageStateForView } from "./chartViewState.ts";
import type { ChartOverlayLayer } from "./chartOverlays.ts";
import type { ChartCoverageState } from "./chartTelemetry";
import type { ChartDisplay } from "./chartPalette";
import type { ChartArchiveInfo, ChartCoverage } from "./types";
import type { ViewSnapshot } from "./chartViewState";

/** A zoom band (inclusive) — the archive's own range or a metadata-driven layer envelope. */
export interface ZoomBand {
  minZoom: number;
  maxZoom: number;
}

/**
 * What the operator asked for.  `autoSwitch` / `pinnedArchiveId` are the Phase 3 switch controls;
 * the session-scoped **scale lock** (`scaleLockEnabled` + the chart it holds + that chart's band)
 * is display-first: Decide only reports when the view leaves the band — it never blocks pan, zoom,
 * overzoom or underzoom, and it suppresses a viewport auto-switch while on.
 */
export interface DisplayIntent {
  autoSwitch: boolean;
  pinnedArchiveId: string | null;
  scaleLockEnabled: boolean;
  lockedArchiveId: string | null;
  lockedZoomBand: ZoomBand | null;
}

/** The view left the locked chart's zoom band — `below` or `above`, never a camera clamp. */
export interface ScaleLockViolation {
  direction: "below" | "above";
  archiveId: string;
  minZoom: number;
  maxZoom: number;
}

/** The switch guards the view owns as refs (programmatic move, in-flight target, keep-view mark). */
export interface SwitchGuards {
  programmaticMove: boolean;
  inFlightTarget: string | null;
  keepViewArchiveId: string | null;
}

export type SwitchBlock =
  | "pinned"
  | "scale-lock"
  | "auto-switch-disabled"
  | "in-flight"
  | "operator-move";

export interface SwitchDecision {
  action: "keep" | "switch" | "none";
  targetArchiveId: string | null;
  reason: string;
  blockedBy: SwitchBlock | null;
  /** True when the archive the plan draws is the one an auto-switch asked to keep the camera for. */
  keepView: boolean;
}

export type PlanNoticeLevel = "info" | "warning" | "danger";

export interface PlanNotice {
  id: string;
  level: PlanNoticeLevel;
  title: string;
  message: string;
}

/** One vector layer's planned zoom band (from `ChartArchiveInfo.vector_layer_zoom`, header fallback). */
export interface PlanLayerBand {
  id: string;
  minZoom: number;
  maxZoom: number;
}

export interface DisplayInput {
  view: ViewSnapshot;
  archives: readonly ChartCoverage[];
  active: ChartArchiveInfo | null;
  backdrop: ChartArchiveInfo | null;
  display: ChartDisplay;
  /**
   * The S-52 mariner preset (display category, depth shading, contour thresholds).  Optional so a
   * caller that predates the preset keeps the default — everything shown, four shades, 5/10/30 m.
   */
  stylePreset?: ChartPreset;
  guards: SwitchGuards;
  intent: DisplayIntent;
  /**
   * The **installed** specialty overlays (`chartOverlays.installedOverlays`) — BOEM lease blocks,
   * USACE survey — visible or not.  Optional: a caller that predates the seam draws no overlay.
   * Each contributes its own source id to `sources` (so installing one is a `reconcile` rebuild)
   * and its `visible` flag to `overlayVisibility` (so showing or hiding one is a layout switch on
   * layers the style already carries — never a rebuild).
   */
  overlays?: ReadonlyArray<ChartOverlayLayer>;
  /**
   * The same-band cell ids already composited on the map (the previously applied plan), handed to
   * `chartComposite` as its sticky slots — the zoom deadband and the padded keep margin are what
   * stop a pan along a cell seam from rebuilding the style.  Optional: a caller without history
   * gets the plain rank rule.
   */
  compositedCellIds?: readonly string[];
  /**
   * The MLT underlay archive the live style already carries (the previously applied plan), handed
   * to `chartMltBackdrop` as its incumbent — the padded keep margin and zoom deadband hold it
   * while it still qualifies, so a pan along the active cell's edge cannot flip the underlay on
   * and off.  Optional: a caller without history gets the plain rank rule.
   */
  currentMltBackdropArchiveId?: string | null;
  noArchiveReason?: string | null;
  backdropReason?: string | null;
}

export interface DisplayPlan {
  /**
   * Structural identity — archive / MLT underlay / backdrop / coverage ids / scheme / layer bands
   * / the S-52 preset (`stylePresetKey`), so a category, shading or contour change rebuilds.
   */
  planKey: string;
  /**
   * `planKey` **without** the view-derived tiers (the composited same-band cells and the MLT
   * underlay archive id).  When this is unchanged between the applied state and the next plan, a
   * moved cell set or an underlay turned on/off is an incremental add/remove — never a `setStyle`;
   * when it moves, the rebuild is real (active archive, scheme, preset, overlays, coverage).
   */
  structureKey: string;
  activeArchiveId: string | null;
  /**
   * The coarser MLT archive drawn beneath the active chart for this view (`chartMltBackdrop`), or
   * `null`.  Strictly an underlay: the active archive stays the only active one for status,
   * inspection and auto-switch.
   */
  mltBackdropArchiveId: string | null;
  /**
   * The installed **same-band** MLT cells composited beside the active chart for this view
   * (`chartComposite`), in rank order, or `[]`.  Display-only sources, like the underlay: the
   * active archive stays the only active one for status, the status strip and auto-switch.
   */
  compositedCellIds: string[];
  backdropArchiveId: string | null;
  coverageArchiveIds: string[];
  /**
   * Expected style source ids in fixed order: chart → each composited same-band cell
   * (`mlt-cell-<id>`) → mlt-backdrop → backdrop → chart-coverage → overlay sources
   * (`overlay-<id>`, sorted by overlay id).
   */
  sources: string[];
  /**
   * The installed specialty overlays the style carries (`chartOverlays`), sorted by adapter id —
   * visible or hidden (`layout.visibility` on their layers) — carried so Apply builds the style
   * from the plan it was given, never from a re-derivation.
   */
  overlays: ChartOverlayLayer[];
  /**
   * `overlayVisibilityKey(overlays)` — the canonical visibility of the installed overlays, e.g.
   * `"boem_blocks=1,usace_survey=0"`.  Compared by `diffDisplayPlan` and measured back from the
   * map by Apply, so a visibility toggle alone is a `layoutOnly` operation.
   */
  overlayVisibility: string;
  display: ChartDisplay;
  /** The normalised S-52 preset the style is built with — carried so Apply never re-derives it. */
  stylePreset: ChartPreset;
  coverageState: ChartCoverageState;
  layerBands: PlanLayerBand[];
  switchDecision: SwitchDecision;
  /** Set when the view is outside the scale-locked chart's band; drives the warning notice. */
  scaleLockViolation: ScaleLockViolation | null;
  notices: PlanNotice[];
  reasons: string[];
}

/** What the live map actually carries — measured by Apply, with the tracked display identity. */
export interface AppliedDisplay {
  planKey: string;
  /** The plan key without the view-derived tiers (`DisplayPlan.structureKey`). */
  structureKey: string;
  archiveId: string | null;
  mltBackdropArchiveId: string | null;
  compositedCellIds: string[];
  backdropArchiveId: string | null;
  coverageArchiveIds: string[];
  display: ChartDisplay;
  sourceIds: string[];
  /** The measured `layout.visibility` of every installed overlay source (`overlayVisibilityKey`). */
  overlayVisibility: string;
}

export interface DisplayDiff {
  planKeyChanged: boolean;
  needsStyleRebuild: boolean;
  rebuildReason: "archive" | "scheme" | "reconcile" | null;
  /** Structural state matches and only brightness moved — Apply may paint without rebuilding. */
  paintOnly: boolean;
  /**
   * Structural state matches (`planKey`, sources, archive) and only an overlay's visibility moved —
   * Apply flips `layout.visibility` on layers the style already carries: no `setStyle`, no symbol
   * re-registration, no camera move.
   */
  layoutOnly: boolean;
  /**
   * The structure is unchanged and only the same-band composited cell set moved — Apply adds and
   * removes the changed cells' sources/layers in place: no `setStyle`, no tile cache dropped, no
   * sprite refresh, no camera move.  The pan/zoom flash path.
   */
  compositeOnly: boolean;
  /**
   * The structure is unchanged and only the MLT underlay's presence moved (turned on or off) —
   * Apply adds or removes the `mlt-backdrop` source and its layer group in place: no `setStyle`.
   * A swap between two underlay *archives* is not this: it rebuilds (`archive`).
   */
  underlayOnly: boolean;
}

export interface NoticeInput {
  active: ChartArchiveInfo | null;
  noArchiveReason?: string | null;
  backdrop: ChartArchiveInfo | null;
  backdropReason?: string | null;
  coverageState: ChartCoverageState;
  scaleLockViolation?: ScaleLockViolation | null;
  /**
   * True when the view is zoomed past the active chart's native `max_zoom` and the operator's
   * `show_overscale` switch is on — the chart is now interpolating beyond its source data.
   */
  overscale?: boolean;
}

/** Code-unit comparator — deterministic across hosts (never `localeCompare`). */
function compareIds(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const left = [...a].sort(compareIds);
  const right = [...b].sort(compareIds);
  return left.every((value, index) => value === right[index]);
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort(compareIds);
}

/**
 * The chart-derived notices — the exact five the view renders (no-archive reason, backdrop
 * unavailable, coverage state, scale-lock warning, overscale), with fixed ids so a notice never
 * duplicates (I8).  Warning state only: the lock's steady band is plain text in the Charts section,
 * never a `Badge`.
 */
export function chartPlanNotices(input: NoticeInput): PlanNotice[] {
  const notices: PlanNotice[] = [];
  if (input.active === null && input.noArchiveReason) {
    notices.push({
      id: "chart-none",
      level: "warning",
      title: "No chart archive",
      message: input.noArchiveReason,
    });
  }
  if (input.backdrop === null && input.backdropReason) {
    notices.push({
      id: "chart-backdrop",
      level: "warning",
      title: "Offline land backdrop unavailable",
      message: input.backdropReason,
    });
  }
  if (input.active && input.coverageState !== "in") {
    notices.push({
      id: "chart-coverage",
      level: "info",
      title: "Showing the offline land backdrop",
      message: coverageNotice(input.active, input.coverageState),
    });
  }
  if (input.scaleLockViolation) {
    const { direction, minZoom, maxZoom } = input.scaleLockViolation;
    notices.push({
      id: "chart-scale-lock",
      level: "warning",
      title: "Outside scale lock",
      message:
        direction === "below"
          ? `Zoomed below the locked chart's z${minZoom}–${maxZoom} band — chart detail starts at z${minZoom}; pan and zoom stay free.`
          : `Zoomed past the locked chart's z${minZoom}–${maxZoom} band — the chart is overzoomed past z${maxZoom}; pan and zoom stay free.`,
    });
  }
  // The overscale notice: the view is past the active chart's native ceiling, so tiles are
  // interpolated beyond the source data.  Gated upstream by the operator's `show_overscale`.
  if (input.active && input.overscale) {
    notices.push({
      id: "chart-overscale",
      level: "warning",
      title: "Overscale",
      message: `Zoomed past this chart's native scale (z${input.active.max_zoom}) — detail beyond it is interpolated, not charted.`,
    });
  }
  return notices;
}

/**
 * Per-layer zoom floors from the archive metadata (`vector_layer_zoom`), clamped to the archive's
 * own range; a missing band falls back to the archive range (never 0, never an ad-hoc literal).
 * I2/I3/I9/I10.
 */
function layerBandsFor(active: ChartArchiveInfo | null): PlanLayerBand[] {
  if (!active) return [];
  const byId = new Map<string, { min_zoom: number; max_zoom: number }>();
  for (const band of active.vector_layer_zoom ?? []) byId.set(band.id, band);
  const bands: PlanLayerBand[] = [];
  for (const id of active.vector_layers) {
    const recorded = byId.get(id);
    const rawMin = recorded ? recorded.min_zoom : active.min_zoom;
    const rawMax = recorded ? recorded.max_zoom : active.max_zoom;
    const minZoom = Math.max(active.min_zoom, Math.min(rawMin, active.max_zoom));
    const maxZoom = Math.max(minZoom, Math.min(rawMax, active.max_zoom));
    bands.push({ id, minZoom, maxZoom });
  }
  return bands.sort((a, b) => compareIds(a.id, b.id));
}

/**
 * The zoom band a scale lock holds for an archive: the envelope of its metadata-driven layer
 * bands (`zoomBandFor` reads `vector_layer_zoom`, falling back to the archive header range when
 * the metadata carries none) — never a hardcoded pair.  `null` when there is no archive or no
 * layer band at all.
 */
export function zoomBandFor(archive: ChartArchiveInfo | null): ZoomBand | null {
  const bands = layerBandsFor(archive);
  if (bands.length === 0) return null;
  return {
    minZoom: Math.min(...bands.map((band) => band.minZoom)),
    maxZoom: Math.max(...bands.map((band) => band.maxZoom)),
  };
}

/**
 * Whether the sensed view sits outside the locked chart's zoom band.  Display-first: this only
 * reports the band the view left — nothing here clamps, nudges or otherwise alters the camera, so
 * pan, zoom, overzoom and underzoom stay free.  `null` when the lock is off, has no usable band,
 * or the locked chart is not the one being displayed.
 */
export function scaleLockViolationFor(
  view: Pick<ViewSnapshot, "zoom">,
  active: Pick<ChartArchiveInfo, "archive_id"> | null,
  intent: DisplayIntent,
): ScaleLockViolation | null {
  if (!intent.scaleLockEnabled) return null;
  const { lockedArchiveId, lockedZoomBand } = intent;
  if (lockedArchiveId === null || lockedZoomBand === null) return null;
  if (active === null || active.archive_id !== lockedArchiveId) return null;
  const { minZoom, maxZoom } = lockedZoomBand;
  if (!Number.isFinite(minZoom) || !Number.isFinite(maxZoom) || minZoom > maxZoom) return null;
  if (!Number.isFinite(view.zoom) || (view.zoom >= minZoom && view.zoom <= maxZoom)) return null;
  return {
    direction: view.zoom < minZoom ? "below" : "above",
    archiveId: lockedArchiveId,
    minZoom,
    maxZoom,
  };
}

/**
 * Canonical **structure** key — `planKeyFor` without the two view-derived tiers (composited cells,
 * underlay archive id).  Equal structure ⇒ equal key: the anchor `diffDisplayPlan` uses to tell a
 * camera-only tier move (incremental apply) from a real rebuild (active archive, scheme, preset,
 * overlays, coverage).
 */
function structureKeyFor(
  activeArchiveId: string | null,
  backdropArchiveId: string | null,
  coverageArchiveIds: readonly string[],
  scheme: ChartDisplay["scheme"],
  bands: readonly PlanLayerBand[],
  stylePreset: string,
  overlayKey: string,
): string {
  return [
    "structure-v1",
    activeArchiveId ?? "-",
    backdropArchiveId ?? "-",
    coverageArchiveIds.join(","),
    scheme,
    bands.map((band) => `${band.id}:${band.minZoom}-${band.maxZoom}`).join(","),
    stylePreset,
    overlayKey || "-",
  ].join("|");
}

/** Canonical structural key — equal structure ⇒ equal key; brightness/timestamps/reasons excluded (I6). */
function planKeyFor(
  activeArchiveId: string | null,
  mltBackdropArchiveId: string | null,
  compositedCellIds: readonly string[],
  backdropArchiveId: string | null,
  coverageArchiveIds: readonly string[],
  scheme: ChartDisplay["scheme"],
  bands: readonly PlanLayerBand[],
  stylePreset: string,
  overlayKey: string,
): string {
  return [
    "plan-v1",
    activeArchiveId ?? "-",
    compositedCellIds.join(",") || "-",
    mltBackdropArchiveId ?? "-",
    backdropArchiveId ?? "-",
    coverageArchiveIds.join(","),
    scheme,
    bands.map((band) => `${band.id}:${band.minZoom}-${band.maxZoom}`).join(","),
    stylePreset,
    overlayKey || "-",
  ].join("|");
}

/**
 * The viewport → archive decision plus its guards, folded from `pickChartForView` and the refs
 * `ChartView` used to check inline.  `keepView` is evaluated before the blockers so a style
 * rebuild always knows whether to keep the operator's camera.  Precedence: a programmatic move
 * (consumed once) → an operator pin → the scale lock → auto-switch disabled → a switch already in
 * flight → the viewport pick → the active-archive tie-break inside `pickChartForView`.  The scale
 * lock suppresses a switch only — it never blocks the operator's own camera moves.
 */
function decideSwitch(
  input: DisplayInput,
  activeArchiveId: string | null,
  keepView: boolean,
): SwitchDecision {
  if (input.guards.programmaticMove) {
    return {
      action: "none",
      targetArchiveId: null,
      reason: "the view moved the camera itself — the following moveend is ignored",
      blockedBy: "operator-move",
      keepView,
    };
  }
  if (input.intent.pinnedArchiveId !== null) {
    return {
      action: "none",
      targetArchiveId: null,
      reason: `pinned to ${input.intent.pinnedArchiveId} — auto-switch is overridden`,
      blockedBy: "pinned",
      keepView,
    };
  }
  if (input.intent.scaleLockEnabled && input.intent.lockedArchiveId !== null) {
    return {
      action: "none",
      targetArchiveId: null,
      reason: `scale lock is on (${input.intent.lockedArchiveId}) — the view keeps the locked chart`,
      blockedBy: "scale-lock",
      keepView,
    };
  }
  if (!input.intent.autoSwitch) {
    return {
      action: "none",
      targetArchiveId: null,
      reason: "auto-switch is disabled",
      blockedBy: "auto-switch-disabled",
      keepView,
    };
  }
  if (input.guards.inFlightTarget !== null) {
    return {
      action: "none",
      targetArchiveId: null,
      reason: `a switch to ${input.guards.inFlightTarget} is already in flight`,
      blockedBy: "in-flight",
      keepView,
    };
  }
  // Only **navigation** archives compete for the active slot: a specialty overlay
  // (`ChartCoverage.role === "overlay"` — BOEM lease blocks, USACE survey) is drawn above the chart
  // and never takes part in viewport control — the Rust store refuses to activate one, and the
  // viewport pick must not propose it.  The role is the one discriminator, never a kind or an id.
  const chartArchives = input.archives.filter((row) => row.role !== "overlay");
  if (chartArchives.length === 0) {
    return {
      action: "none",
      targetArchiveId: null,
      reason: "no installed archives to choose from",
      blockedBy: null,
      keepView,
    };
  }
  const candidate = pickChartForView(
    [...chartArchives],
    { longitude: input.view.center.longitude, latitude: input.view.center.latitude },
    input.view.zoom,
    input.view.bounds,
  );
  if (candidate === null) {
    return {
      action: "none",
      targetArchiveId: null,
      reason: "no installed archive fits the view",
      blockedBy: null,
      keepView,
    };
  }
  if (candidate.archive_id === activeArchiveId) {
    return {
      action: "keep",
      targetArchiveId: null,
      reason: `the active archive (${activeArchiveId ?? "none"}) already fits the view`,
      blockedBy: null,
      keepView,
    };
  }
  // Same-band hysteresis: two installed MLT cells of the same band are drawn side by side on the
  // same tier with the same builder (the active chart plus the composited cells), so crossing a
  // seam between them changes no pixel — switching the active archive there costs a backend
  // activation and a full style rebuild for an identical picture.  The active cell therefore
  // keeps its place while its own extent still covers a substantial share of the viewport; the
  // switch waits until the view has really left it, or the candidate is another band (a rescale).
  const activeRow = chartArchives.find((row) => row.archive_id === activeArchiveId);
  if (
    activeRow &&
    activeRow.tile_type === "mlt" &&
    candidate.tile_type === "mlt" &&
    activeRow.band_priority !== null &&
    candidate.band_priority !== null &&
    activeRow.band_priority === candidate.band_priority &&
    viewportCoverageShare(activeRow.bounds, input.view.bounds) >= SUBSTANTIAL_VIEWPORT_SHARE
  ) {
    return {
      action: "keep",
      targetArchiveId: null,
      reason:
        `same-band neighbour ${candidate.archive_id} is already drawn as a composited cell — ` +
        `the active archive (${activeArchiveId ?? "none"}) still covers the view`,
      blockedBy: null,
      keepView,
    };
  }
  return {
    action: "switch",
    targetArchiveId: candidate.archive_id,
    reason: `viewport over ${candidate.title || candidate.archive_id} — ${candidate.archive_id}`,
    blockedBy: null,
    keepView,
  };
}

/** Deterministic overlay order (code-point compare — the plan must not depend on locale). */
function compareOverlayIds(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * The canonical visibility of the installed specialty overlays: `adapterId=1|0` in adapter-id
 * order (`"boem_blocks=1,usace_survey=0"`), `""` when none is installed.  This is what makes an
 * overlay visibility toggle a `layoutOnly` operation: the plan carries it, `diffDisplayPlan`
 * compares it, and Apply measures it back from the map's `layout.visibility`.  It is deliberately
 * NOT part of `planKey` — the structural key names which overlays are carried (`overlayKey`), not
 * which of them are shown.
 */
export function overlayVisibilityKey(
  overlays: ReadonlyArray<Pick<ChartOverlayLayer, "adapter" | "visible">>,
): string {
  return [...overlays]
    .sort((a, b) => compareOverlayIds(a.adapter.id, b.adapter.id))
    .map((overlay) => `${overlay.adapter.id}=${overlay.visible ? "1" : "0"}`)
    .join(",");
}

/** Builds the plan for one view/settings/guard state — deterministic and idempotent. */
export function planDisplay(input: DisplayInput): DisplayPlan {
  const activeArchiveId = input.active?.archive_id ?? null;
  // The 2-tier MLT underlay is view-derived (it is only needed when the active cell does not fill
  // the viewport), so the same Decide stage that reads the view chooses it.
  const mltBackdropArchiveId =
    pickMltBackdrop({
      active: input.active,
      archives: input.archives,
      view: input.view,
      current: input.currentMltBackdropArchiveId ?? null,
    })?.archive_id ?? null;
  // The same-band composited cells are view-derived too: the active chart's band anchors the set,
  // the previous set rides along as its sticky slots, and the view decides what else is visible.
  const compositedCellIds = selectCompositedCells({
    active: input.active,
    archives: input.archives,
    view: input.view,
    current: input.compositedCellIds,
  }).cells.map((cell) => cell.archive_id);
  const backdropArchiveId = input.backdrop?.archive_id ?? null;
  // Chart coverage only: an overlay row (`role === "overlay"`) is never outlined as a chart archive,
  // and `chartStyle` filters the `chart-coverage` source by the same role — so the measured source
  // ids and this plan agree.
  const coverageArchiveIds = uniqueSorted(
    input.archives
      .filter((archive) => archive.role !== "overlay")
      .map((archive) => archive.archive_id),
  );
  const scheme = input.display.scheme;
  const stylePreset = normalizeChartPreset(input.stylePreset ?? DEFAULT_CHART_PRESET);
  const coverageState = coverageStateForView(input.view, input.active);
  const layerBands = layerBandsFor(input.active);
  // The installed, visible specialty overlays, in a deterministic order (adapter id) so the plan
  // key and the source list never depend on the caller's array order.
  const overlays = [...(input.overlays ?? [])].sort((a, b) =>
    compareOverlayIds(a.adapter.id, b.adapter.id),
  );
  const sources: string[] = [];
  if (activeArchiveId !== null) sources.push("chart");
  // The composited same-band cells sit directly above the active chart (same tier, plan order),
  // ahead of the coarser underlay — I7.
  for (const cellId of compositedCellIds) sources.push(compositedCellSourceId(cellId));
  if (mltBackdropArchiveId !== null) sources.push("mlt-backdrop");
  if (backdropArchiveId !== null) sources.push("backdrop");
  if (coverageArchiveIds.length > 0) sources.push("chart-coverage");
  // Overlay sources follow the chart's own four: an overlay is an addition above the chart, never
  // a replacement for one of its sources (I7).
  for (const overlay of overlays) sources.push(overlay.adapter.sourceId);
  const keepView =
    input.guards.keepViewArchiveId !== null && input.guards.keepViewArchiveId === activeArchiveId;
  const switchDecision = decideSwitch(input, activeArchiveId, keepView);
  const scaleLockViolation = scaleLockViolationFor(input.view, input.active, input.intent);
  const notices = chartPlanNotices({
    active: input.active,
    noArchiveReason: input.noArchiveReason ?? null,
    backdrop: input.backdrop,
    backdropReason: input.backdropReason ?? null,
    coverageState,
    scaleLockViolation,
  });
  // Structural: which overlays the style carries (adapter + archive id).  Visibility is NOT part
  // of this key — a hidden overlay keeps its source and its layers; see `overlayVisibility`.
  const overlayKey = overlays
    .map((overlay) => `${overlay.adapter.id}:${overlay.archive.archive_id}`)
    .join(",");
  const overlayVisibility = overlayVisibilityKey(overlays);
  const stylePresetKeyText = stylePresetKey(stylePreset);
  return {
    planKey: planKeyFor(
      activeArchiveId,
      mltBackdropArchiveId,
      compositedCellIds,
      backdropArchiveId,
      coverageArchiveIds,
      scheme,
      layerBands,
      stylePresetKeyText,
      overlayKey,
    ),
    structureKey: structureKeyFor(
      activeArchiveId,
      backdropArchiveId,
      coverageArchiveIds,
      scheme,
      layerBands,
      stylePresetKeyText,
      overlayKey,
    ),
    activeArchiveId,
    mltBackdropArchiveId,
    compositedCellIds,
    backdropArchiveId,
    coverageArchiveIds,
    sources,
    overlays,
    overlayVisibility,
    display: { scheme, brightness: input.display.brightness },
    stylePreset,
    coverageState,
    layerBands,
    switchDecision,
    scaleLockViolation,
    notices,
    reasons: [
      switchDecision.reason,
      `coverage ${coverageState}`,
      `cells ${compositedCellIds.join(",") || "none"}`,
      `sources ${sources.join(",") || "none"}`,
      `overlays ${overlays.map((o) => `${o.adapter.id}:${o.archive.archive_id}`).join(",") || "none"}`,
      ...(scaleLockViolation
        ? [
            `scale lock: view is ${scaleLockViolation.direction} the locked band z${scaleLockViolation.minZoom}–${scaleLockViolation.maxZoom}`,
          ]
        : []),
    ],
  };
}

/**
 * The minimal operation the live map needs for the next plan (A1–A7):
 *   • an active-archive / backdrop / coverage change — or an underlay **archive swap** — rebuilds
 *     with reason `archive`;
 *   • a scheme change rebuilds with reason `scheme`;
 *   • a preset, overlay-set, layer-band or source change (any structural move the tiers below do
 *     not explain) rebuilds with reason `reconcile`;
 *   • the same-band cell set moving alone is `compositeOnly` — Apply adds/removes those cells in
 *     place (no `setStyle`);
 *   • the underlay turning on or off alone is `underlayOnly` — Apply adds/removes the
 *     `mlt-backdrop` source and its layers in place (no `setStyle`);
 *   • a brightness change alone is `paintOnly`; an overlay visibility change alone is `layoutOnly`;
 *   • nothing else is a no-op.
 */
export function diffDisplayPlan(applied: AppliedDisplay, next: DisplayPlan): DisplayDiff {
  const planKeyChanged = applied.planKey !== next.planKey;
  const cellsChanged = !sameIds(applied.compositedCellIds, next.compositedCellIds);
  const underlaySwapped =
    applied.mltBackdropArchiveId !== null &&
    next.mltBackdropArchiveId !== null &&
    applied.mltBackdropArchiveId !== next.mltBackdropArchiveId;
  const underlayPresenceChanged =
    !underlaySwapped &&
    (applied.mltBackdropArchiveId === null) !== (next.mltBackdropArchiveId === null);
  const archiveChanged =
    applied.archiveId !== next.activeArchiveId ||
    underlaySwapped ||
    applied.backdropArchiveId !== next.backdropArchiveId ||
    !sameIds(applied.coverageArchiveIds, next.coverageArchiveIds);
  const schemeChanged = applied.display.scheme !== next.display.scheme;
  const sourcesDrifted = !sameIds(applied.sourceIds, next.sources);
  // The tier sources the incremental ops own: the composited cells and the underlay slot.  With
  // those set aside the two source lists must agree for a tier-only change to be incremental —
  // any other source appearing or leaving is a real rebuild.
  const coreSources = (ids: readonly string[]): string[] =>
    ids.filter(
      (id) => id !== MLT_BACKDROP_SOURCE_ID && !id.startsWith(COMPOSITED_CELL_SOURCE_PREFIX),
    );
  const coreSourcesEqual = sameIds(coreSources(applied.sourceIds), coreSources(next.sources));
  const structureEqual = applied.structureKey === next.structureKey;
  const tierOnly =
    !archiveChanged &&
    !schemeChanged &&
    structureEqual &&
    coreSourcesEqual &&
    (cellsChanged || underlayPresenceChanged);
  let rebuildReason: DisplayDiff["rebuildReason"] = null;
  if (archiveChanged) rebuildReason = "archive";
  else if (schemeChanged) rebuildReason = "scheme";
  else if (!tierOnly && (planKeyChanged || sourcesDrifted)) rebuildReason = "reconcile";
  const needsStyleRebuild = rebuildReason !== null;
  const brightnessChanged = applied.display.brightness !== next.display.brightness;
  const overlayVisibilityChanged = applied.overlayVisibility !== next.overlayVisibility;
  return {
    planKeyChanged,
    needsStyleRebuild,
    rebuildReason,
    paintOnly: !needsStyleRebuild && !tierOnly && brightnessChanged,
    layoutOnly: !needsStyleRebuild && !tierOnly && overlayVisibilityChanged,
    compositeOnly: tierOnly && cellsChanged,
    underlayOnly: tierOnly && underlayPresenceChanged,
  };
}
