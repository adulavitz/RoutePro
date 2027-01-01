/**
 * routeCheck.ts — the pure presentation helpers for the Route Check (Phase 4a geometry & voyage
 * parameters, Phase 4b chart-backed depth / hazard screening).
 *
 * Nothing here evaluates a rule: the rules, the deterministic finding keys and the acknowledgement
 * join live in Rust (`src-tauri/src/route_check_rules.rs`, `route_check_chart.rs`,
 * `route_check.rs`), so the panel cannot disagree with what was stored.  This module only orders,
 * filters, labels, converts and counts the finding list the backend answered — in the exact order
 * Rust emits (severity → scope → subject → key), so a rescan with nothing changed paints the same
 * list twice.  A 4b depth reading (`*_m`) is converted to the operator's depth unit through the
 * shared `formatSoundingDepth`, the one formatter the chart's own soundings use.
 *
 * Pure: no DOM, no clock read (`formatFullEpochSecs` takes the stored epoch), no IPC, no logging —
 * listed in `check:display`'s pure-files sweep.
 */
import { formatSoundingDepth, type SoundingDisplay } from "./chartTelemetry.ts";
import { formatFullEpochSecs } from "./format.ts";
import type {
  RouteCheckCategories,
  RouteCheckCounts,
  RouteCheckFinding,
  RouteCheckMetric,
  RouteCheckScanView,
  RouteCheckSeverity,
} from "./types";

/** The severity vocabulary, most serious first — mirrors the strings `route_check_rules.rs` emits. */
export const ROUTE_CHECK_SEVERITIES: readonly RouteCheckSeverity[] = ["critical", "warning", "info"];

/** The word a severity badge prints. */
export const ROUTE_CHECK_SEVERITY_LABEL: Readonly<Record<RouteCheckSeverity, string>> = {
  critical: "Critical",
  warning: "Warning",
  info: "Info",
};

/**
 * The rule-code vocabulary — the 17 Phase 4a geometry codes and the 14 Phase 4b chart-screen codes,
 * mirrored from `route_check_rules.rs` and `route_check_chart.rs`.  A row prints the label beside
 * its subject tag; an unknown code falls back to the code itself (fail-soft, never a blank).
 */
export const ROUTE_CHECK_CODE_LABEL: Readonly<Record<string, string>> = {
  // Phase 4a — geometry & voyage parameters.
  "route-too-short": "Route too short",
  "template-route": "Template route",
  "invalid-fix": "Invalid fix",
  "duplicate-waypoint": "Duplicate waypoint",
  "hold-without-stop": "Hold without stop",
  "speed-invalid": "Unusable speed",
  "speed-unset": "Speed not set",
  "leg-zero-length": "Zero-length leg",
  "leg-uncomputable": "Leg not computable",
  "xtd-unset": "XTD not set",
  "xtd-defaulted-side": "XTD defaulted on one side",
  "corridor-zero": "Zero-width corridor",
  "corridor-wider-than-leg": "Corridor wider than leg",
  "leg-extreme-long": "Extreme leg length",
  "turn-sharp": "Sharp turn",
  "turn-radius-unset": "Turn radius not set",
  "turn-tight": "Turn radius too tight",
  // Phase 4b — the chart-backed screen.
  "chart-no-archive": "No chart archive",
  "chart-format-unsupported": "Chart format unsupported",
  "chart-no-soundings": "No soundings layer",
  "chart-datum-unrecorded": "Sounding datum not recorded",
  "vessel-draft-unset": "Vessel draft not set",
  "leg-outside-chart": "Leg outside chart coverage",
  "corridor-over-land": "Corridor over land",
  "depth-below-keel": "Depth below keel",
  "safety-contour-breach": "Safety contour breach",
  "obstruction-in-corridor": "Obstruction in corridor",
  "wreck-in-corridor": "Wreck in corridor",
  "restricted-area-in-corridor": "Restricted area in corridor",
  "utility-in-corridor": "Utility in corridor",
  "scan-truncated": "Chart scan truncated",
};

/** The printed label for a rule code — the code itself when the vocabulary does not know it. */
export function routeCheckCodeLabel(code: string): string {
  return ROUTE_CHECK_CODE_LABEL[code] ?? code;
}

/**
 * The measured-value labels.  A label ending `_m` carries a bare number of metres, converted to the
 * operator's depth unit by `formatCheckMetric`; the others are display text already.
 */
export const ROUTE_CHECK_METRIC_LABEL: Readonly<Record<string, string>> = {
  depth_m: "Depth",
  required_depth_m: "Required depth",
  draft_m: "Draft",
  min_ukc_m: "Minimum UKC",
  contour_m: "Contour",
  safety_contour_m: "Safety contour",
  val_sou_m: "Depth over feature",
  source: "Source",
  layer: "Layer",
  feature_class: "Class",
  charted_position: "Charted position",
  archive_id: "Archive",
  archive_title: "Chart",
  tile_type: "Tile type",
  tiles_read: "Tiles read",
  tiles_required: "Corridor tiles",
  tiles_missing: "Tiles missing",
  scan_zoom: "Scan zoom",
  leg_distance: "Leg length",
};

/** Labels whose value is a metre reading the operator's depth unit converts. */
export const ROUTE_CHECK_METRE_LABELS: readonly string[] = [
  "depth_m",
  "required_depth_m",
  "draft_m",
  "min_ukc_m",
  "contour_m",
  "safety_contour_m",
  "val_sou_m",
];

/**
 * One measured value as the panel prints it: a metre reading (`*_m`) is converted to the operator's
 * depth unit and rounding through the one shared sounding formatter (`formatSoundingDepth`), so a
 * Route Check depth and the chart's own sounding readout cannot disagree; the label is the printed
 * form.  A non-numeric value is passed through unchanged — never a fabricated zero (Rule 8).
 */
export function formatCheckMetric(
  metric: RouteCheckMetric,
  sounding: SoundingDisplay,
): RouteCheckMetric {
  const label = ROUTE_CHECK_METRIC_LABEL[metric.label] ?? metric.label;
  if (metric.label === "feature_class" && /^[0-9]+$/.test(metric.value.trim())) {
    return { label, value: `S-57 code ${metric.value.trim()}` };
  }
  if (!ROUTE_CHECK_METRE_LABELS.includes(metric.label)) {
    return { label, value: metric.value };
  }
  const metres = Number(metric.value);
  if (metric.value.trim() === "" || !Number.isFinite(metres)) {
    return { label, value: metric.value };
  }
  return { label, value: formatSoundingDepth(metres, sounding) };
}

/**
 * The six check-category toggles in the fixed order (Rust `CATEGORY_LABELS` in
 * `route_check_rules.rs` — `check:voyage` pins the labels on both sides): the settings column key,
 * the printed label (the same words the "Not checked: …" note uses) and the toggle's explanation.
 */
export const ROUTE_CHECK_CATEGORY_OPTIONS: ReadonlyArray<{
  key: keyof RouteCheckCategories;
  label: string;
  detail: string;
}> = [
  {
    key: "geometry",
    label: "Geometry & Turns",
    detail:
      "Route structure, fixes, leg lengths, sharp turns and turn radii — the leg geometry rules.",
  },
  {
    key: "speeds",
    label: "Speeds",
    detail: "The leg speed overrides and the route planned speed (the elapsed-time and ETA inputs).",
  },
  {
    key: "xtd",
    label: "XTD & Corridor",
    detail: "Per-leg XTD, the corridor fallback and the corridor-width advisories.",
  },
  {
    key: "depths",
    label: "Depths & Contours",
    detail:
      "Chart scan: soundings (DEPTH), depth areas (DRVAL1) and contour lines (VALDCO) compared with the vessel draft and minimum UKC.",
  },
  {
    key: "hazards",
    label: "Hazards (Land / Obstructions / Wrecks)",
    detail: "Chart scan: land, obstructions, underwater rocks and wrecks inside the corridor.",
  },
  {
    key: "restrictions",
    label: "Restricted Areas / Utilities",
    detail: "Chart scan: restricted areas, submarine cables and pipelines inside the corridor.",
  },
];

/** The all-enabled category record — what a fresh settings row carries. */
export const DEFAULT_ROUTE_CHECK_CATEGORIES: RouteCheckCategories = {
  geometry: true,
  speeds: true,
  xtd: true,
  depths: true,
  hazards: true,
  restrictions: true,
};

/** Whether a scan note is the "Not checked: …" note for disabled categories. */
export function isNotCheckedNote(note: string): boolean {
  return note.startsWith("Not checked:");
}

/**
 * The body of a "Not checked: …" note (`Depths & Contours — switched off in the …`), for the
 * warning Toast whose title already prints "Not checked".  Any other note is returned unchanged.
 */
export function notCheckedNoteBody(note: string): string {
  return isNotCheckedNote(note) ? note.replace(/^Not checked:\s*/, "") : note;
}

/**
 * Whether a scan note states a sounding datum the **cell did not report** — the sentence Rust writes
 * when the datum came from an overlapping chart (`inferred`), an operator note (`operator-stated`)
 * or a disagreement between neighbours.  Those notes carry the warning tint and the full provenance
 * sentence as their tooltip; the archive's own datum note (`"MHWS"`) stays plain text.
 */
export function isDatumProvenanceNote(note: string): boolean {
  return (
    note.startsWith("Sounding datum:") &&
    (note.includes("(inferred") || note.includes("(operator-stated"))
  );
}

/** The body of a datum-provenance note — the sentence without its `Sounding datum:` lead-in. */
export function datumProvenanceNoteBody(note: string): string {
  return isDatumProvenanceNote(note) ? note.replace(/^Sounding datum:\s*/, "") : note;
}

const SEVERITY_RANK: Readonly<Record<string, number>> = { critical: 0, warning: 1, info: 2 };
const SCOPE_RANK: Readonly<Record<string, number>> = { route: 0, waypoint: 1, leg: 2 };

/** 0 for critical … 2 for anything unmeasured (fail-soft, never a throw). */
export function routeCheckSeverityRank(severity: string): number {
  return SEVERITY_RANK[severity] ?? 2;
}

/** 0 for route, 1 for waypoint, 2 for leg — the same ranking Rust sorts on. */
export function routeCheckScopeRank(scope: string): number {
  return SCOPE_RANK[scope] ?? 2;
}

/** `Route`, `WP 02` or `Leg 01` — the subject label a finding row prints (1-based, like the cards). */
export function findingSubjectLabel(
  finding: Pick<RouteCheckFinding, "scope" | "subject_index">,
): string {
  const index = finding.subject_index;
  if (finding.scope === "route" || index === null) return "Route";
  const padded = String(index + 1).padStart(2, "0");
  return finding.scope === "waypoint" ? `WP ${padded}` : `Leg ${padded}`;
}

/**
 * The `Badge` variant a finding row wears: `danger` for critical, `warning` for warning and `info`
 * for an advisory.  All three are **severity chips** — the three read differently at a glance
 * (solid red / amber / blue fills with their own rims, `ui-standards.md` §7), so an advisory is
 * marked rather than left as bare text, and no severity can be mistaken for another.
 */
export function findingBadgeVariant(severity: RouteCheckSeverity): "danger" | "warning" | "info" {
  if (severity === "critical") return "danger";
  if (severity === "warning") return "warning";
  return "info";
}

/** The deterministic finding order: severity, then scope, then subject index, then key. */
export function compareFindings(a: RouteCheckFinding, b: RouteCheckFinding): number {
  const bySeverity = routeCheckSeverityRank(a.severity) - routeCheckSeverityRank(b.severity);
  if (bySeverity !== 0) return bySeverity;
  const byScope = routeCheckScopeRank(a.scope) - routeCheckScopeRank(b.scope);
  if (byScope !== 0) return byScope;
  const byIndex = (a.subject_index ?? -1) - (b.subject_index ?? -1);
  if (byIndex !== 0) return byIndex;
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}

/** The two list filters — both default OFF (everything is shown until the operator narrows it). */
export interface FindingFilter {
  hideAcknowledged: boolean;
  showInfo: boolean;
}

/** The findings a filter keeps, in the deterministic order — a copy, never the input array. */
export function visibleFindings(
  findings: readonly RouteCheckFinding[],
  filter: FindingFilter,
): RouteCheckFinding[] {
  return findings
    .filter((finding) => !(filter.hideAcknowledged && finding.acknowledged))
    .filter((finding) => filter.showInfo || finding.severity !== "info")
    .slice()
    .sort(compareFindings);
}

/** `not-run` (no scan) | `needs-review` (a critical/warning is unacknowledged) | `reviewed`. */
export type RouteCheckStatus = "not-run" | "reviewed" | "needs-review";

/** The verdict: a scan is reviewed when every critical and warning finding is acknowledged. */
export function routeCheckStatus(scan: RouteCheckScanView | null): RouteCheckStatus {
  if (scan === null) return "not-run";
  const open = scan.findings.some(
    (finding) => finding.severity !== "info" && !finding.acknowledged,
  );
  return open ? "needs-review" : "reviewed";
}

/**
 * The one-sentence state line the panel header prints — plain text, never a badge.
 *
 * The rollup never claims a review that did not happen: **"every critical and warning finding is
 * acknowledged" is only true when there IS a critical or warning finding**, and it is only reached
 * once every one of them carries an acknowledgement.  A scan with advisories alone (an `info`-only
 * result — the common case on re-entry, since the panel re-runs the check on mount and keeps the
 * stored acknowledgements) states that instead; an `info` finding is never acknowledged into a
 * verdict it does not carry.
 */
export function routeCheckStatusLine(scan: RouteCheckScanView | null): string {
  const status = routeCheckStatus(scan);
  if (scan === null || status === "not-run") {
    return "Not run — no result stored for this route.";
  }
  if (status === "needs-review") {
    const open = scan.findings.filter(
      (finding) => finding.severity !== "info" && !finding.acknowledged,
    ).length;
    return `Needs review — ${open} unacknowledged finding${open === 1 ? "" : "s"}.`;
  }
  if (scan.findings.length === 0) {
    // A clean 4b scan is never printed as "clear": the chart data raised no finding, which is a
    // different statement from the corridor being safe.
    return scan.phase === "geometry+chart"
      ? "Reviewed — no finding raised by the chart data read; that is not a clearance."
      : "Reviewed — no findings from the stored route.";
  }
  const actionable = scan.findings.filter((finding) => finding.severity !== "info").length;
  if (actionable === 0) {
    const advisories = scan.findings.length;
    return `Reviewed — no critical or warning finding; ${advisories} advisory note${
      advisories === 1 ? "" : "s"
    } only.`;
  }
  return "Reviewed — every critical and warning finding is acknowledged.";
}

/** `4 findings · 1 critical · 2 warnings · 1 info · 1 acknowledged` — measured, never assumed. */
export function describeCheckCounts(counts: RouteCheckCounts): string {
  if (counts.total === 0) return "No findings.";
  const parts: string[] = [`${counts.total} finding${counts.total === 1 ? "" : "s"}`];
  if (counts.critical > 0) parts.push(`${counts.critical} critical`);
  if (counts.warning > 0) {
    parts.push(`${counts.warning} warning${counts.warning === 1 ? "" : "s"}`);
  }
  if (counts.info > 0) parts.push(`${counts.info} info`);
  const summary = parts.join(" \u00b7 ");
  return counts.acknowledged > 0
    ? `${summary} \u00b7 ${counts.acknowledged} acknowledged`
    : summary;
}

/** The stored scan stamp in the local long form; the shared placeholder for a missing stamp. */
export function formatScanStamp(scannedEpochSecs: number): string {
  if (!Number.isFinite(scannedEpochSecs) || scannedEpochSecs <= 0) return "\u2014";
  return formatFullEpochSecs(scannedEpochSecs);
}

