/**
 * SetupRouteCheckSection.tsx — the `Routes & Voyages` drawer's **Check** tab: the Route Check
 * (Phase 4a geometry & voyage parameters + Phase 4b chart-backed depth / sounding & hazard screen).
 *
 * The rules and the finding keys live in Rust (`route_check_rules.rs`, `route_check_chart.rs`); the
 * snapshot, the acknowledgements, the chart fingerprint and the two criteria live in SQLite (V017)
 * behind `src/routeCheckApi.ts`.  This section only renders what the backend stored: the verdict
 * line, the measured counts, the criteria the scan recorded, the chart/datum notes and the finding
 * list in the deterministic order Rust emits.
 *
 * **Auto vs manual.** The 4a scan is cheap, so it re-runs itself whenever the subject moves — a
 * different active route, a committed waypoint/route edit (`routeRevision`), a new S-52 safety
 * contour or a saved vessel record — and the `Run Check` button repeats it on demand.  The
 * **chart scan** (4b) reads the active chart's tiles, so it is operator-driven (`Run Chart Scan`):
 * it runs inside `spawn_blocking` in Rust, records the archive id + the chart fingerprint, and its
 * findings are kept by a later 4a rescan only while that fingerprint still matches — the moment the
 * route, the criteria or the active archive change, the stored 4b findings are dropped and the
 * stale notice asks for the chart scan again.  The list is persisted, so switching tabs or
 * reopening the drawer paints the last result immediately.
 *
 * **A clean chart scan is not a clearance.** Zero 4b findings read "no finding raised by the chart
 * data read", and the notes always name the chart, its tile type and its sounding datum (or that
 * the archive records none).  A 4b depth reading is printed in the operator's depth unit through
 * `formatCheckMetric` (the same formatter the chart's own soundings use).
 *
 * **Acknowledge / intentionally ignore.** A finding is acknowledged in place (an inline
 * `aria-expanded` disclosure with an optional note — never a nested modal).  An acknowledgement
 * persists per finding key while the finding exists and is pruned by the next scan the moment it
 * resolves.  Acknowledged rows stay listed (marked, with their note) unless the operator ticks
 * `Hide acknowledged`; `info` advisories are hidden until `Show info` is on — the header counts
 * always state the full totals, so nothing is silently dropped.
 *
 * Composes the approved primitives only; no statement, no raw bridge call (Rules 1/2/7/11).
 */
import { useEffect, useMemo, useRef, useState } from "react";

import type { SoundingDisplay } from "../chartTelemetry";
import { formatFullEpochSecs } from "../format";
import {
  DEFAULT_ROUTE_CHECK_CATEGORIES,
  ROUTE_CHECK_CATEGORY_OPTIONS,
  ROUTE_CHECK_SEVERITY_LABEL,
  describeCheckCounts,
  findingBadgeVariant,
  findingSubjectLabel,
  formatCheckMetric,
  formatScanStamp,
  datumProvenanceNoteBody,
  isDatumProvenanceNote,
  isNotCheckedNote,
  notCheckedNoteBody,
  routeCheckCodeLabel,
  routeCheckStatusLine,
  visibleFindings,
} from "../routeCheck";
import {
  acknowledgeRouteCheckFinding,
  runRouteCheck,
  runRouteCheckChart,
  saveRouteCheckSettings,
  unacknowledgeRouteCheckFinding,
} from "../routeCheckApi";
import { useRoute } from "../routeProvider";
import { useVessel } from "../vessel";
import type {
  RouteCheckCategories,
  RouteCheckFinding,
  RouteCheckState,
} from "../types";
import { SetupInfoPopover } from "./SetupInfoPopover";
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  cx,
  Input,
  Spinner,
  Toast,
  Toggle,
  ToggleList,
} from "./ui";

/** A numeric criterion string, or null when the text is not a usable non-negative number. */
function parseCriterion(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

/** The two criteria the panel edits — the explanation behind each field's `ⓘ` disclosure. */
const CRITERIA_HELP = {
  ukc: "The allowance kept under the keel. The chart scan (Phase 4b) compares chart depths against the vessel's deep draft plus this value and raises depth-below-keel and obstruction findings. 0\u201350 m.",
  xtd: "The corridor half-width a leg uses when its own XTD port or starboard is not set (0.5 nm matches the route-build default). The chart scan screens this corridor. 0\u2013100 nm.",
} as const;

export interface SetupRouteCheckSectionProps {
  /** The persisted S-52 safety contour (metres) — recorded with every scan as a criterion. */
  safetyContourM: number;
  /** The operator's depth unit and rounding — a 4b depth reading prints through it. */
  sounding: SoundingDisplay;
  /** Eases the chart onto a fix — a finding's Show on chart. */
  onFocusWaypoint?: (latitude: number, longitude: number) => void;
  /** Fits the chart around the active route's waypoints. */
  onFitRoute?: () => void;
}

export function SetupRouteCheckSection({
  safetyContourM,
  sounding,
  onFocusWaypoint,
  onFitRoute,
}: SetupRouteCheckSectionProps) {
  const route = useRoute();
  const vessel = useVessel();
  const activeRouteId = route.activeRouteId;
  const routeRevision = route.routeRevision;
  const vesselStamp = vessel.vessel?.updated_epoch_secs ?? 0;

  const [state, setState] = useState<RouteCheckState | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  /** The Phase 4b chart scan is in flight (tile reads inside Rust's `spawn_blocking`). */
  const [chartBusy, setChartBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [hideAcknowledged, setHideAcknowledged] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  /** The finding whose inline Acknowledge disclosure is open, or `null`. */
  const [ackKey, setAckKey] = useState<string | null>(null);
  const [ackNote, setAckNote] = useState("");
  const [minUkcDraft, setMinUkcDraft] = useState("");
  const [defaultXtdDraft, setDefaultXtdDraft] = useState("");
  /** Guards a stale answer from overwriting a newer scan (rapid edits bump the revision). */
  const sequenceRef = useRef(0);
  /** Guards the chart-busy flag independently — a 4a rescan must not clear a newer chart scan. */
  const chartSequenceRef = useRef(0);
  /** The route currently in view; lets an in-flight ack/settings call avoid adopting a stale route. */
  const activeRouteIdRef = useRef<number | null>(activeRouteId);
  activeRouteIdRef.current = activeRouteId;
  const lastRouteIdRef = useRef<number | null>(activeRouteId);

  const scan = state?.scan ?? null;
  const settings = state?.settings ?? null;
  const settingsStamp = state?.settings.updated_epoch_secs ?? 0;
  /** The six category flags in effect — the stored row's, or all-on before the first load. */
  const categoriesInEffect: RouteCheckCategories =
    settings?.categories ?? DEFAULT_ROUTE_CHECK_CATEGORIES;
  /** The "Not checked: …" notes (disabled categories) — rendered as their own warning notices. */
  const notCheckedNotes = (scan?.notes ?? []).filter(isNotCheckedNote);
  const scopeNotes = (scan?.notes ?? []).filter((note) => !isNotCheckedNote(note));

  /** Runs the 4a check for one route and adopts what Rust stored. */
  async function rescan(routeId: number): Promise<void> {
    const sequence = sequenceRef.current + 1;
    sequenceRef.current = sequence;
    setLoading(true);
    setFailure(null);
    const outcome = await runRouteCheck(routeId, safetyContourM);
    if (sequenceRef.current !== sequence) return;
    setLoading(false);
    if (outcome.failure) {
      setFailure(`The route check could not run: ${outcome.failure}`);
      return;
    }
    if (!outcome.value) {
      setFailure("The route check returned no result");
      return;
    }
    setFailure(null);
    setAckKey(null);
    setAckNote("");
    setState(outcome.value);
  }

  /** Runs the Phase 4b chart scan for one route and adopts what Rust stored. */
  async function runChartScan(routeId: number): Promise<void> {
    const chartSequence = chartSequenceRef.current + 1;
    chartSequenceRef.current = chartSequence;
    const sequence = sequenceRef.current + 1;
    sequenceRef.current = sequence;
    setChartBusy(true);
    setFailure(null);
    const outcome = await runRouteCheckChart(routeId, safetyContourM);
    if (chartSequenceRef.current === chartSequence) setChartBusy(false);
    if (sequenceRef.current !== sequence) return;
    if (outcome.failure) {
      setFailure(`The chart scan could not run: ${outcome.failure}`);
      return;
    }
    if (!outcome.value) {
      setFailure("The chart scan returned no result");
      return;
    }
    setFailure(null);
    setAckKey(null);
    setAckNote("");
    setState(outcome.value);
  }

  // Auto-rescan: every committed waypoint/route edit bumps `routeRevision`, a different route is
  // a different subject, a new S-52 safety contour is a new criterion and a saved vessel record
  // is a new draft — each re-runs the cheap 4a scan, so the list never describes an older route.
  useEffect(() => {
    if (activeRouteId === null) {
      sequenceRef.current += 1;
      chartSequenceRef.current += 1;
      lastRouteIdRef.current = null;
      setState(null);
      setLoading(false);
      setChartBusy(false);
      setFailure(null);
      // Deselecting the route closes any open acknowledgement disclosure: a finding key carries no
      // route id, so a half-typed note must never be waiting for the next route to adopt it.
      setAckKey(null);
      setAckNote("");
      return;
    }
    if (lastRouteIdRef.current !== activeRouteId) {
      lastRouteIdRef.current = activeRouteId;
      setState(null);
      setAckKey(null);
      setAckNote("");
    }
    void rescan(activeRouteId);
    // `rescan` is re-created every render on purpose: the effect's dependencies are the inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRouteId, routeRevision, safetyContourM, vesselStamp]);

  // The stored settings are authoritative: they seed the two criterion boxes whenever they are
  // saved — a scan's fresh state object must not overwrite a half-typed draft.
  useEffect(() => {
    if (state === null) return;
    setMinUkcDraft(String(state.settings.min_ukc_m));
    setDefaultXtdDraft(String(state.settings.default_xtd_nm));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsStamp]);

  /** Commits the two criterion boxes; a typo restores the stored value instead of saving a guess. */
  async function commitSettings(): Promise<void> {
    if (settings === null || activeRouteId === null || busy) return;
    const ukc = parseCriterion(minUkcDraft);
    const xtd = parseCriterion(defaultXtdDraft);
    if (ukc === null || xtd === null) {
      setMinUkcDraft(String(settings.min_ukc_m));
      setDefaultXtdDraft(String(settings.default_xtd_nm));
      return;
    }
    if (ukc === settings.min_ukc_m && xtd === settings.default_xtd_nm) {
      setMinUkcDraft(String(ukc));
      setDefaultXtdDraft(String(xtd));
      return;
    }
    setBusy(true);
    setFailure(null);
    const outcome = await saveRouteCheckSettings(ukc, xtd, settings.categories);
    setBusy(false);
    const saved = outcome.value;
    if (outcome.failure || saved === null) {
      setFailure(`The check settings could not be saved: ${outcome.failure ?? "no result"}`);
      return;
    }
    setState((previous) => (previous ? { ...previous, settings: saved } : previous));
    // The criteria are recorded with every scan — re-scan so the stored snapshot names the ones
    // in effect now, not the ones from before the save.  If the operator switched routes while
    // the save was in flight, scan the route now in view instead of adopting the old one.
    const currentRouteId = activeRouteIdRef.current;
    if (currentRouteId !== null) await rescan(currentRouteId);
  }

  /**
   * Toggles one check category and persists the six flags with the stored criteria.  The enabled
   * mask is part of the chart fingerprint, so the re-scan that follows drops a now-stale chart
   * screen and the notes name the category as "Not checked".
   */
  async function toggleCategory(key: keyof RouteCheckCategories, next: boolean): Promise<void> {
    if (settings === null || activeRouteId === null || busy) return;
    const categories: RouteCheckCategories = { ...categoriesInEffect, [key]: next };
    setBusy(true);
    setFailure(null);
    const outcome = await saveRouteCheckSettings(
      settings.min_ukc_m,
      settings.default_xtd_nm,
      categories,
    );
    setBusy(false);
    const saved = outcome.value;
    if (outcome.failure || saved === null) {
      setFailure(`The check category could not be saved: ${outcome.failure ?? "no result"}`);
      return;
    }
    setState((previous) => (previous ? { ...previous, settings: saved } : previous));
    const currentRouteId = activeRouteIdRef.current;
    if (currentRouteId !== null) await rescan(currentRouteId);
  }

  /** Confirms the open inline Acknowledge disclosure for one finding. */
  async function confirmAck(finding: RouteCheckFinding): Promise<void> {
    if (activeRouteId === null || busy) return;
    const routeId = activeRouteId;
    setBusy(true);
    setFailure(null);
    const outcome = await acknowledgeRouteCheckFinding(routeId, finding.key, ackNote);
    setBusy(false);
    if (activeRouteIdRef.current !== routeId) return;
    const next = outcome.value;
    if (outcome.failure || next === null) {
      setFailure(`The finding could not be acknowledged: ${outcome.failure ?? "no result"}`);
      return;
    }
    setState(next);
    setAckKey(null);
    setAckNote("");
  }

  /** Removes an acknowledgement — the finding returns to the unacknowledged state. */
  async function onUnacknowledge(finding: RouteCheckFinding): Promise<void> {
    if (activeRouteId === null || busy) return;
    const routeId = activeRouteId;
    setBusy(true);
    setFailure(null);
    const outcome = await unacknowledgeRouteCheckFinding(routeId, finding.key);
    setBusy(false);
    if (activeRouteIdRef.current !== routeId) return;
    const next = outcome.value;
    if (outcome.failure || next === null) {
      setFailure(`The acknowledgement could not be removed: ${outcome.failure ?? "no result"}`);
      return;
    }
    setState(next);
  }

  const shownFindings = useMemo(
    () => (scan ? visibleFindings(scan.findings, { hideAcknowledged, showInfo }) : []),
    [scan, hideAcknowledged, showInfo],
  );

  // What the filters are hiding, and why.  A scan whose findings are all `info` advisories shows
  // nothing with `Show info` off — the panel says how many and offers the filter that reveals
  // them, instead of leaving a bare list-shaped gap the operator has to guess about.
  const findingList = scan?.findings ?? [];
  const infoFindings = findingList.filter((finding) => finding.severity === "info").length;
  const hiddenInfo = showInfo ? 0 : infoFindings;
  const hiddenAcknowledged = hideAcknowledged
    ? findingList.filter(
        (finding) => finding.acknowledged && (showInfo || finding.severity !== "info"),
      ).length
    : 0;
  const hiddenByFilter = findingList.length - shownFindings.length;
  const hiddenReasons: string[] = [];
  if (hiddenInfo > 0) {
    hiddenReasons.push(
      `${hiddenInfo} info advisor${hiddenInfo === 1 ? "y" : "ies"} (Show info is off)`,
    );
  }
  if (hiddenAcknowledged > 0) {
    hiddenReasons.push(`${hiddenAcknowledged} acknowledged (Hide acknowledged is on)`);
  }
  const hiddenReason = hiddenReasons.length > 0 ? hiddenReasons.join(" \u00b7 ") : "the filters";

  if (activeRouteId === null) {
    return (
      <p className="ui-hint">Select a route in Routes, or create one, to run the route check.</p>
    );
  }

  const criteria = scan?.criteria ?? null;
  const draftLabel =
    criteria === null
      ? "\u2014"
      : criteria.draft_m === null
        ? "not recorded"
        : `${criteria.draft_m} m`;
  const methodLabel = criteria === null ? "\u2014" : criteria.calc_method;


  return (
    <div className="ui-stack">
      {failure ? (
        <Toast variant="danger" title="Route check problem" onDismiss={() => setFailure(null)}>
          {failure}
        </Toast>
      ) : null}

      {scan?.chart_scan_stale ? (
        <Toast variant="warning" title="Chart scan out of date">
          The route, the criteria or the active chart changed since the last chart scan — its
          findings were cleared. Run the chart scan again to screen the corridor.
        </Toast>
      ) : null}

      {/* A scan never implies an unchecked category was cleared: every disabled category is named
          here as its own warning, straight from the stored scan notes. */}
      {notCheckedNotes.map((note) => (
        <Toast key={note} variant="warning" title="Not checked">
          {notCheckedNoteBody(note)}
        </Toast>
      ))}

      <Card variant="surface" padding="md">
        <CardHeader title="Route Check" />
        <CardBody>
          <div className="ui-stack ui-stack--tight">
            {loading && scan === null ? (
              <Spinner label="Checking the route" />
            ) : (
              <>
                <p className="ui-label">{routeCheckStatusLine(scan)}</p>
                {scan ? (
                  <p className="ui-hint ui-mono">{describeCheckCounts(scan.counts)}</p>
                ) : null}
                {scan ? (
                  <p className="ui-hint">
                    Scanned {formatScanStamp(scan.scanned_epoch_secs)}
                    {scan.counts.cleared_acks > 0
                      ? ` \u00b7 ${scan.counts.cleared_acks} stale acknowledgement(s) cleared`
                      : ""}
                  </p>
                ) : null}
              </>
            )}

            {route.dirty ? (
              <p className="ui-hint">
                Unsaved waypoint changes — the check describes the saved route.
              </p>
            ) : null}

            <div className="ui-cluster ui-cluster--wrap">
              <Button
                variant="primary"
                size="sm"
                aria-disabled={loading || busy ? "true" : undefined}
                title={
                  loading || busy
                    ? "Still checking"
                    : "Re-run the geometry and voyage-parameter check"
                }
                onClick={() => {
                  if (!loading && !busy) void rescan(activeRouteId);
                }}
              >
                {loading ? "Checking\u2026" : "Run Check"}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                aria-disabled={
                  chartBusy || loading || busy || route.waypoints.length < 2 ? "true" : undefined
                }
                title={
                  chartBusy
                    ? "Still scanning the chart"
                    : loading || busy
                      ? "Still working"
                      : route.waypoints.length < 2
                        ? "Add at least two waypoints before the chart scan"
                        : "Screen the corridor against the active chart's depths, contours and hazards"
                }
                onClick={() => {
                  if (!chartBusy && !loading && !busy && route.waypoints.length >= 2) {
                    void runChartScan(activeRouteId);
                  }
                }}
              >
                {chartBusy ? "Chart scanning\u2026" : "Run Chart Scan"}
              </Button>
              {chartBusy ? <Spinner label="Scanning the chart" /> : null}
              <Button
                variant="ghost"
                size="sm"
                aria-disabled={route.waypoints.length < 1 ? "true" : undefined}
                title={
                  route.waypoints.length < 1
                    ? "This route has no waypoints to fit"
                    : "Zoom the chart to show every waypoint of this route"
                }
                onClick={() => {
                  if (route.waypoints.length >= 1) onFitRoute?.();
                }}
              >
                Fit Route on Chart
              </Button>
            </div>
          </div>
        </CardBody>
      </Card>

      <Card variant="surface" padding="md">
        <CardHeader title="Criteria" />
        <CardBody>
          <div className="ui-stack ui-stack--tight">
            <Input
              label="Minimum UKC (m)"
              help={<SetupInfoPopover title="Minimum UKC (m)" detail={CRITERIA_HELP.ukc} />}
              inputSize="sm"
              inputMode="decimal"
              mono
              value={minUkcDraft}
              onChange={(event) => setMinUkcDraft(event.target.value)}
              onBlur={() => void commitSettings()}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void commitSettings();
                }
              }}
            />
            <Input
              label="Default XTD (nm)"
              help={<SetupInfoPopover title="Default XTD (nm)" detail={CRITERIA_HELP.xtd} />}
              inputSize="sm"
              inputMode="decimal"
              mono
              value={defaultXtdDraft}
              onChange={(event) => setDefaultXtdDraft(event.target.value)}
              onBlur={() => void commitSettings()}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void commitSettings();
                }
              }}
            />
            <p className="ui-hint ui-mono">
              Draft: {draftLabel} · Safety contour: {safetyContourM} m · Method: {methodLabel}
            </p>
            {scopeNotes.map((note) => (
              // A datum the cell did not report is tinted and carries the whole provenance sentence
              // as its tooltip (source archive(s) and any neighbour disagreement, composed in Rust).
              <p
                className={cx("ui-hint", isDatumProvenanceNote(note) && "route-check__datum-note")}
                key={note}
                title={isDatumProvenanceNote(note) ? datumProvenanceNoteBody(note) : undefined}
              >
                {note}
              </p>
            ))}
          </div>
        </CardBody>
      </Card>

      <Card variant="surface" padding="md">
        <CardHeader title="Check categories" />
        <CardBody>
          <div className="ui-stack ui-stack--tight">
            <ToggleList label="Categories checked">
              {ROUTE_CHECK_CATEGORY_OPTIONS.map((option) => (
                <Toggle
                  key={option.key}
                  title={option.label}
                  state={categoriesInEffect[option.key] ? "Checked" : "Not checked"}
                  info={<SetupInfoPopover title={option.label} detail={option.detail} />}
                  checked={categoriesInEffect[option.key]}
                  disabled={busy}
                  onChange={(next) => {
                    void toggleCategory(option.key, next);
                  }}
                />
              ))}
            </ToggleList>
            <p className="ui-hint">
              A category switched off is skipped in the check, named in the scan notes as &quot;Not
              checked&quot; and carried in the chart fingerprint — toggling one marks a stored chart
              scan stale.
            </p>
          </div>
        </CardBody>
      </Card>


      <Card variant="surface" padding="md" className="route-frame">
        <CardHeader title="Findings" />
        <CardBody>
          <div className="ui-stack ui-stack--tight">
            <ToggleList label="Finding filters">
              <Toggle
                title="Hide acknowledged"
                state={hideAcknowledged ? "Acknowledged hidden" : "All findings shown"}
                checked={hideAcknowledged}
                onChange={setHideAcknowledged}
              />
              <Toggle
                title="Show info"
                state={showInfo ? "Info shown" : "Critical & warning only"}
                checked={showInfo}
                onChange={setShowInfo}
              />
            </ToggleList>

            {scan === null ? (
              <p className="ui-hint">
                {loading ? "Checking the route\u2026" : "Run the check to see findings."}
              </p>
            ) : shownFindings.length === 0 ? (
              findingList.length === 0 ? (
                <p className="ui-hint">
                  {scan.phase === "geometry+chart"
                    ? "No finding raised by the chart data read — that is not a clearance."
                    : "No findings from the stored route — nothing to review."}
                </p>
              ) : (
                <div className="ui-stack ui-stack--tight">
                  <p className="ui-hint">
                    {findingList.length === 1
                      ? "No finding is shown — the only finding is hidden by the filters: "
                      : `No finding is shown — all ${findingList.length} findings are hidden by the filters: `}
                    {hiddenReason}.
                  </p>
                  <div className="ui-cluster ui-cluster--wrap">
                    {hiddenInfo > 0 ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="route-check__action"
                        title="Turn the Show info filter on to see the advisories"
                        onClick={() => setShowInfo(true)}
                      >
                        Show {hiddenInfo} info advisor{hiddenInfo === 1 ? "y" : "ies"}
                      </Button>
                    ) : null}
                    {hiddenAcknowledged > 0 ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="route-check__action"
                        title="Turn Hide acknowledged off to see the acknowledged findings"
                        onClick={() => setHideAcknowledged(false)}
                      >
                        Show {hiddenAcknowledged} acknowledged
                      </Button>
                    ) : null}
                  </div>
                </div>
              )
            ) : (
              <>
                {hiddenByFilter > 0 ? (
                  <p className="ui-hint">
                    Showing {shownFindings.length} of {findingList.length} findings —{" "}
                    {hiddenByFilter} hidden: {hiddenReason}.
                  </p>
                ) : null}

                {shownFindings.map((finding) => {
                const badge = findingBadgeVariant(finding.severity);
                const subject = findingSubjectLabel(finding);
                const latitude = finding.latitude;
                const longitude = finding.longitude;
                const ackOpen = ackKey === finding.key;
                return (
                  <article
                    key={finding.key}
                    aria-label={`${ROUTE_CHECK_SEVERITY_LABEL[finding.severity]} finding: ${finding.title}`}
                  >
                    {/* Each finding is its own card — the Routes / Waypoints pattern: the section is
                        the lighter `route-frame`, so every leg's `--surface-card` with its own
                        hairline, radius and padding reads as one delineated record. */}
                    <Card variant="surface" padding="sm">
                      <div className="ui-stack ui-stack--tight">
                        <div className="ui-cluster ui-cluster--wrap">
                          <Badge variant={badge}>
                            {ROUTE_CHECK_SEVERITY_LABEL[finding.severity]}
                          </Badge>
                          <span className="ui-label ui-fill">{subject}</span>
                          <span className="ui-hint">{routeCheckCodeLabel(finding.code)}</span>
                          {finding.acknowledged ? (
                            <span className="ui-hint">Acknowledged</span>
                          ) : null}
                        </div>
                        <p className="ui-label">{finding.title}</p>
                        <p className="ui-hint">{finding.detail}</p>
                        {finding.measured.length > 0 ? (
                          <div className="ui-stack ui-stack--tight">
                            {finding.measured.map((measured, index) => {
                              // A 4b depth (`*_m`) is converted to the operator's depth unit here —
                              // the measurement arrives in chart metres, never pre-formatted.
                              const formatted = formatCheckMetric(measured, sounding);
                              return (
                                <div className="ui-defrow" key={`${measured.label}-${index}`}>
                                  <span className="ui-defrow__label">{formatted.label}</span>
                                  <span className="ui-defrow__value ui-mono">
                                    {formatted.value}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        ) : null}

                        {finding.acknowledged ? (
                          <p className="ui-hint">
                            {finding.ack_note
                              ? `Note: ${finding.ack_note}`
                              : "Acknowledged without a note"}
                            {" \u00b7 "}
                            {formatFullEpochSecs(finding.ack_epoch_secs)}
                          </p>
                        ) : null}
                        {latitude === null || longitude === null ? (
                          <p className="ui-hint">
                            No charted position was recorded for this finding, so it cannot be shown
                            on the chart.
                          </p>
                        ) : null}
                        <div className="ui-cluster ui-cluster--wrap">
                          {latitude !== null && longitude !== null ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="route-check__action"
                              title="Ease the chart onto this fix, at a zoom where the chart's detail is drawn"
                              onClick={() => onFocusWaypoint?.(latitude, longitude)}
                            >
                              Show on chart
                            </Button>
                          ) : null}
                          {finding.acknowledged ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="route-check__action"
                              aria-disabled={busy ? "true" : undefined}
                              title={busy ? "Still working" : "Remove this acknowledgement"}
                              onClick={() => {
                                if (!busy) void onUnacknowledge(finding);
                              }}
                            >
                              Un-acknowledge
                            </Button>
                          ) : (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="route-check__action"
                              aria-expanded={ackOpen}
                              aria-disabled={busy ? "true" : undefined}
                              title={
                                busy
                                  ? "Still working"
                                  : "Acknowledge this finding — intentionally ignored, with an optional note"
                              }
                              onClick={() => {
                                if (busy) return;
                                setAckKey(ackOpen ? null : finding.key);
                                setAckNote("");
                              }}
                            >
                              Acknowledge
                            </Button>
                          )}
                        </div>
                        {ackOpen ? (
                          <div className="ui-stack ui-stack--tight">
                            <Input
                              aria-label={`Acknowledgement note for ${finding.title}`}
                              label="Note (optional)"
                              inputSize="sm"
                              value={ackNote}
                              onChange={(event) => setAckNote(event.target.value)}
                            />
                            <div className="ui-cluster ui-cluster--wrap">
                              <Button
                                variant="primary"
                                size="sm"
                                aria-disabled={busy ? "true" : undefined}
                                title={busy ? "Still working" : "Acknowledge this finding"}
                                onClick={() => {
                                  if (!busy) void confirmAck(finding);
                                }}
                              >
                                Acknowledge finding
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                  setAckKey(null);
                                  setAckNote("");
                                }}
                              >
                                Cancel
                              </Button>
                            </div>
                          </div>
                        ) : null}
                      </div>
                    </Card>
                  </article>
                );
              })}
              </>
            )}
          </div>
        </CardBody>
      </Card>
    </div>
  );
}

export default SetupRouteCheckSection;

