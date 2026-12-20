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
 *       style source ids ("chart" iff an active archive exists — one active vector source).
 *   I2  layerBands carries one band per `vector_layers` entry, from `vector_layer_zoom` with the
 *       archive range as fallback.
 *   I3  every band stays inside the archive range: min_zoom <= minZoom <= maxZoom <= max_zoom.
 *   I4  a `switch` decision has no blocker, targets an installed archive that is not already
 *       active, and its zoom band fits the sensed zoom (via pickChartForView).
 *   I5  coverageState matches the Sense rule for (active, view).
 *   I6  planKey is structural only — archive / backdrop / sorted coverage ids / scheme / layer
 *       bands — never brightness (paint-only), timestamps or reason strings.
 *   I7  `sources` order is fixed: chart → backdrop → chart-coverage.
 *   I8  notices are unique by id, in the fixed chart-none → chart-backdrop → chart-coverage
 *       order, with the levels ChartView renders.
 *   I9  no duplicate ids inside coverageArchiveIds / sources / layerBands.
 *   I10 an unstated value stays null / absent — never a fabricated 0 (a missing layer band falls
 *       back to the archive range; an absent reason produces no notice).
 */
import { pickChartForView } from "./chartViewSwitch.ts";
import { coverageNotice } from "./chartTelemetry.ts";
import { coverageStateForView } from "./chartViewState.ts";
import type { ChartCoverageState } from "./chartTelemetry";
import type { ChartDisplay } from "./chartPalette";
import type { ChartArchiveInfo, ChartCoverage } from "./types";
import type { ViewSnapshot } from "./chartViewState";

/** What the operator asked for — Phase 2 always auto-switches (no pin/disable control yet, P1/P2). */
export interface DisplayIntent {
  autoSwitch: boolean;
  pinnedArchiveId: string | null;
}

/** The switch guards the view owns as refs (programmatic move, in-flight target, keep-view mark). */
export interface SwitchGuards {
  programmaticMove: boolean;
  inFlightTarget: string | null;
  keepViewArchiveId: string | null;
}

export type SwitchBlock = "pinned" | "auto-switch-disabled" | "in-flight" | "operator-move";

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
  guards: SwitchGuards;
  intent: DisplayIntent;
  noArchiveReason?: string | null;
  backdropReason?: string | null;
}

export interface DisplayPlan {
  /** Structural identity — archive / backdrop / coverage ids / scheme / layer bands only. */
  planKey: string;
  activeArchiveId: string | null;
  backdropArchiveId: string | null;
  coverageArchiveIds: string[];
  /** Expected style source ids in fixed order: chart → backdrop → chart-coverage. */
  sources: string[];
  display: ChartDisplay;
  coverageState: ChartCoverageState;
  layerBands: PlanLayerBand[];
  switchDecision: SwitchDecision;
  notices: PlanNotice[];
  reasons: string[];
}

/** What the live map actually carries — measured by Apply, with the tracked display identity. */
export interface AppliedDisplay {
  planKey: string;
  archiveId: string | null;
  backdropArchiveId: string | null;
  coverageArchiveIds: string[];
  display: ChartDisplay;
  sourceIds: string[];
}

export interface DisplayDiff {
  planKeyChanged: boolean;
  needsStyleRebuild: boolean;
  rebuildReason: "archive" | "scheme" | "reconcile" | null;
  /** Structural state matches and only brightness moved — Apply may paint without rebuilding. */
  paintOnly: boolean;
}

export interface NoticeInput {
  active: ChartArchiveInfo | null;
  noArchiveReason?: string | null;
  backdrop: ChartArchiveInfo | null;
  backdropReason?: string | null;
  coverageState: ChartCoverageState;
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
 * The chart-derived notices — the exact three the view renders (no-archive reason, backdrop
 * unavailable, coverage state), with fixed ids so a notice never duplicates (I8).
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
  return notices;
}

/** Per-layer bands from the archive metadata, clamped to the archive's own range (I2/I3/I9/I10). */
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

/** Canonical structural key — equal structure ⇒ equal key; brightness/timestamps/reasons excluded (I6). */
function planKeyFor(
  activeArchiveId: string | null,
  backdropArchiveId: string | null,
  coverageArchiveIds: readonly string[],
  scheme: ChartDisplay["scheme"],
  bands: readonly PlanLayerBand[],
): string {
  return [
    "plan-v1",
    activeArchiveId ?? "-",
    backdropArchiveId ?? "-",
    coverageArchiveIds.join(","),
    scheme,
    bands.map((band) => `${band.id}:${band.minZoom}-${band.maxZoom}`).join(","),
  ].join("|");
}

/**
 * The viewport → archive decision plus its guards, folded from `pickChartForView` and the refs
 * `ChartView` used to check inline.  `keepView` is evaluated before the blockers so a style
 * rebuild always knows whether to keep the operator's camera.  Precedence: a programmatic move
 * (consumed once) → an operator pin → auto-switch disabled → a switch already in flight → the
 * viewport pick → the active-archive tie-break inside `pickChartForView`.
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
  if (input.archives.length === 0) {
    return {
      action: "none",
      targetArchiveId: null,
      reason: "no installed archives to choose from",
      blockedBy: null,
      keepView,
    };
  }
  const candidate = pickChartForView(
    [...input.archives],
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
  return {
    action: "switch",
    targetArchiveId: candidate.archive_id,
    reason: `viewport over ${candidate.title || candidate.archive_id} — ${candidate.archive_id}`,
    blockedBy: null,
    keepView,
  };
}

/** Builds the plan for one view/settings/guard state — deterministic and idempotent. */
export function planDisplay(input: DisplayInput): DisplayPlan {
  const activeArchiveId = input.active?.archive_id ?? null;
  const backdropArchiveId = input.backdrop?.archive_id ?? null;
  const coverageArchiveIds = uniqueSorted(input.archives.map((archive) => archive.archive_id));
  const scheme = input.display.scheme;
  const coverageState = coverageStateForView(input.view, input.active);
  const layerBands = layerBandsFor(input.active);
  const sources: string[] = [];
  if (activeArchiveId !== null) sources.push("chart");
  if (backdropArchiveId !== null) sources.push("backdrop");
  if (coverageArchiveIds.length > 0) sources.push("chart-coverage");
  const keepView =
    input.guards.keepViewArchiveId !== null && input.guards.keepViewArchiveId === activeArchiveId;
  const switchDecision = decideSwitch(input, activeArchiveId, keepView);
  const notices = chartPlanNotices({
    active: input.active,
    noArchiveReason: input.noArchiveReason ?? null,
    backdrop: input.backdrop,
    backdropReason: input.backdropReason ?? null,
    coverageState,
  });
  return {
    planKey: planKeyFor(activeArchiveId, backdropArchiveId, coverageArchiveIds, scheme, layerBands),
    activeArchiveId,
    backdropArchiveId,
    coverageArchiveIds,
    sources,
    display: { scheme, brightness: input.display.brightness },
    coverageState,
    layerBands,
    switchDecision,
    notices,
    reasons: [
      switchDecision.reason,
      `coverage ${coverageState}`,
      `sources ${sources.join(",") || "none"}`,
    ],
  };
}

/**
 * The minimal operation the live map needs for the next plan (A1–A6):
 *   • an archive / backdrop / coverage change rebuilds with reason `archive`;
 *   • a scheme change rebuilds with reason `scheme`;
 *   • measured drift or a key mismatch without either rebuilds with reason `reconcile`;
 *   • a brightness change alone is `paintOnly` — never a `setStyle`;
 *   • nothing else is a no-op.
 */
export function diffDisplayPlan(applied: AppliedDisplay, next: DisplayPlan): DisplayDiff {
  const planKeyChanged = applied.planKey !== next.planKey;
  const archiveChanged =
    applied.archiveId !== next.activeArchiveId ||
    applied.backdropArchiveId !== next.backdropArchiveId ||
    !sameIds(applied.coverageArchiveIds, next.coverageArchiveIds);
  const schemeChanged = applied.display.scheme !== next.display.scheme;
  const sourcesDrifted = !sameIds(applied.sourceIds, next.sources);
  let rebuildReason: DisplayDiff["rebuildReason"] = null;
  if (archiveChanged) rebuildReason = "archive";
  else if (schemeChanged) rebuildReason = "scheme";
  else if (planKeyChanged || sourcesDrifted) rebuildReason = "reconcile";
  const needsStyleRebuild = rebuildReason !== null;
  const brightnessChanged = applied.display.brightness !== next.display.brightness;
  return {
    planKeyChanged,
    needsStyleRebuild,
    rebuildReason,
    paintOnly: !needsStyleRebuild && brightnessChanged,
  };
}
