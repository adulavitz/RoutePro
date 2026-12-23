/**
 * ChartPipelineModal.tsx — the single stepped Download → Convert → Install pipeline.
 *
 * One rolling log, one primary action.  The modal starts Download, exposes `Next` after it settles,
 * runs Convert, exposes `Next` again, then runs Install and exposes `Close` only after the catalog
 * refresh + chart-status sync have completed.  `autoConvert` (the persisted `chart_conversion_auto`
 * preference) advances Download → Convert automatically once the download stage settles; Install
 * always stays a human `Next`.
 *
 * Contracts: every backend call goes through the guarded chart door; the conversion listener is
 * always established before `convertChartBundles` starts; download and conversion progress are
 * job-scoped; closing/cancelling stops the active job; no polling or timers.  The dialog is
 * dismissible (backdrop / Escape / ✕) only once the run is `done`: while a stage runs or waits
 * for `Next`, a stray click or Escape cannot cancel or reset it — closing is explicit (Cancel
 * while a stage runs, Close between stages).
 *
 * The batch meter is live: each chart's terminal phase (`downloaded` / `done` / `failed` /
 * `skipped` / `cancelled` for a download or install, `done` / `failed` / `timed_out` / `cancelled`
 * for a conversion) settles that chart in the meter the moment the backend emits it, and the stage
 * outcome re-applies the same ids authoritatively at the end.  The meter counts the CURRENT stage's
 * step (`progressCompletedRef`, seeded with what that stage has nothing to do for), while
 * `completedRef` stays the installed set the install-target and purge logic read.  Converter lines
 * and active-chart samples are committed once per animation frame (`requestAnimationFrame`), so
 * `Elapsed` keeps ticking every heartbeat without a render per event starving paint frames.
 *
 * **Specialty overlay mode.**  When the catalog modal's specialty drop zone opens this dialog
 * (`specialtySeed`), the Download → Convert → Install machine never starts: the dialog carries the
 * `SpecialtyIngestPanel` seeded with that file, the same rolling log and a Close.  The two flows
 * share the dialog, the log and the acknowledge callback and nothing else — the stage state
 * machine is not entered, so `working` stays false and the panel is never blocked by it.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import {
  cancelChartConversion,
  cancelChartInstall,
  convertChartBundles,
  flushChartPipeline,
  installChartCatalogEntries,
  onChartConversionProgress,
  onChartDownloadProgress,
} from "../chart";
import {
  PIPELINE_CONVERT_DONE,
  PIPELINE_INSTALL_DONE,
  activePipelineCue,
  currentCellProgress,
  formatElapsedSeconds,
  pipelineBatchIds,
  pipelineBatchProgress,
  pipelineBatchSummary,
  pipelineDownloadDone,
  pipelineFlushErrorLines,
  pipelineFlushSummary,
  pipelinePhaseLabel,
  planPipelineStages,
  uniqueEntryIds,
  withoutEntryIds,
  type PipelineBatchProgress,
  type PipelineStage,
  type PipelineStagePlan,
} from "../chartPipeline";
import { formatBytes } from "../format";
import { logError, logInfo } from "../logging";
import type {
  ChartCatalogEntryInfo,
  ChartConversionProgress,
  ChartDownloadProgress,
  ChartPipelineFlushScope,
} from "../types";
import { Button, Card, Modal, Progress, Spinner, Toast } from "./ui";
import { SpecialtyIngestPanel, type SpecialtyIngestSeed } from "./SpecialtyIngestPanel";

interface PipelineLine {
  id: number;
  stream: "runner" | "stdout" | "stderr";
  text: string;
}

interface PipelineNotice {
  variant: "warning" | "danger";
  text: string;
}

/** The chart currently being processed (download/convert/install), with its live timing cue. */
interface ActiveChart {
  entryId: string;
  title: string;
  phase: string;
  elapsedSecs: number | null;
  idleSecs: number | null;
  stalled: boolean;
  /** Measured staging bytes of the current cell (conversion events only). */
  stagingBytes: number | null;
  /** Milliseconds since those bytes last grew — the quiet bound's input. */
  msSinceGrowth: number | null;
  /** Bytes staged since the last counted growth (the quiet bound's floor baseline). */
  growthBytes: number | null;
  /** The bounds the runner is enforcing; null when a bound is disabled. */
  quietTimeoutSecs: number | null;
  hardTimeoutSecs: number | null;
  /** The meaningful-growth floor in bytes (0 = any byte counts). */
  minGrowthBytes: number | null;
}

const EMPTY_BATCH: PipelineBatchProgress = {
  total: 0,
  completed: 0,
  failed: 0,
  cancelled: 0,
  timed_out: 0,
  done: 0,
};

/**
 * Folds one conversion event into the active-chart indicator.  A heartbeat keeps the phase (so a
 * quiet conversion keeps its `stall` label) and refreshes elapsed/idle; real output clears the
 * stalled flag; a different entry starts fresh timing.
 */
function nextActiveChart(
  previous: ActiveChart | null,
  progress: ChartConversionProgress,
  title: string,
): ActiveChart {
  const sameEntry = previous !== null && previous.entryId === progress.entry_id;
  let phase = progress.phase;
  if (phase === "heartbeat" && sameEntry) phase = previous.phase;
  let stalled = sameEntry ? previous.stalled : false;
  if (progress.phase === "stall") stalled = true;
  if (progress.phase === "stdout" || progress.phase === "stderr") stalled = false;
  if (
    progress.phase === "done" ||
    progress.phase === "failed" ||
    progress.phase === "timed_out" ||
    progress.phase === "cancelled" ||
    progress.phase === "timeout"
  ) {
    stalled = false;
  }
  return {
    entryId: progress.entry_id,
    title: sameEntry ? previous.title : title,
    phase,
    elapsedSecs: progress.elapsed_secs ?? (sameEntry ? previous.elapsedSecs : null),
    idleSecs: progress.idle_secs ?? (sameEntry ? previous.idleSecs : null),
    stalled,
    stagingBytes: progress.staging_bytes ?? (sameEntry ? previous.stagingBytes : null),
    msSinceGrowth: progress.ms_since_growth ?? (sameEntry ? previous.msSinceGrowth : null),
    growthBytes: progress.growth_bytes ?? (sameEntry ? previous.growthBytes : null),
    quietTimeoutSecs:
      progress.quiet_timeout_secs ?? (sameEntry ? previous.quietTimeoutSecs : null),
    hardTimeoutSecs: progress.hard_timeout_secs ?? (sameEntry ? previous.hardTimeoutSecs : null),
    minGrowthBytes: progress.min_growth_bytes ?? (sameEntry ? previous.minGrowthBytes : null),
  };
}

type Phase = "working" | "ready" | "retry" | "done";

const MAX_LOG_LINES = 500;

/** The pipeline-log wording for a download/install phase (`pending_conversion` reads as words). */
function downloadPhaseText(phase: string): string {
  if (phase === "pending_conversion") return "pending conversion";
  return phase;
}

function lineClass(stream: string): string {
  if (stream === "stderr") return " ui-text--danger";
  if (stream === "runner") return " ui-hint";
  return "";
}

function newJobId(stage: string, session: number): string {
  return `pipe-${stage}-${session}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function primaryLabelFor(phase: Phase): string {
  if (phase === "working") return "Working…";
  if (phase === "done") return "Close";
  return "Next";
}

function stageHintFor(stage: PipelineStage): string {
  if (stage === "download") return "Step 1 of 3 — download source bundles";
  if (stage === "convert") return "Step 2 of 3 — convert downloaded S-57 bundles";
  return "Step 3 of 3 — install verified archives";
}

/** What the dialog says in specialty mode — the Download → Convert → Install steps do not run. */
const SPECIALTY_HINT =
  "Specialty overlay archive — sniff, verify and commit. The Download → Convert → Install stages are not part of this run: an overlay archive draws above the chart and never becomes the active chart.";

export interface ChartPipelineModalProps {
  open: boolean;
  onClose: () => void;
  /** The selected catalog entries captured when the pipeline opened. */
  entries: ChartCatalogEntryInfo[];
  /** Persisted `chart_conversion_auto`: advance Download → Convert automatically (never Install). */
  autoConvert: boolean;
  /** Awaited before Close becomes available: catalog reload + chart-status sync. */
  onInstalled: () => Promise<void> | void;
  /**
   * Set when the dialog was opened for one specialty overlay archive (the catalog modal's drop
   * zone): the specialty panel sniffs that file and the stage machine never starts.  `null` is
   * the ordinary catalog run.
   */
  specialtySeed?: SpecialtyIngestSeed | null;
}

export function ChartPipelineModal({
  open,
  onClose,
  entries,
  autoConvert,
  onInstalled,
  specialtySeed = null,
}: ChartPipelineModalProps) {
  /** Specialty overlay mode: the two flows share the dialog, never the stage machine. */
  const specialty = specialtySeed !== null;
  const [stage, setStage] = useState<PipelineStage>("download");
  const [phase, setPhase] = useState<Phase>("working");
  const [lines, setLines] = useState<PipelineLine[]>([]);
  const [notice, setNotice] = useState<PipelineNotice | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [batch, setBatch] = useState<PipelineBatchProgress>(EMPTY_BATCH);
  const [activeChart, setActiveChart] = useState<ActiveChart | null>(null);
  const [stallNotice, setStallNotice] = useState<string | null>(null);
  const [flushing, setFlushing] = useState<ChartPipelineFlushScope | null>(null);
  const [purgeIds, setPurgeIds] = useState<string[]>([]);

  const logRef = useRef<HTMLDivElement>(null);
  const lineIdRef = useRef(0);
  const sessionCounterRef = useRef(0);
  const activeSessionRef = useRef(0);
  const planRef = useRef<PipelineStagePlan | null>(null);
  const titlesRef = useRef<Record<string, string>>({});
  const installJobRef = useRef<string | null>(null);
  const convertJobRef = useRef<string | null>(null);
  const unlistenDownloadRef = useRef<(() => void) | null>(null);
  const unlistenConversionRef = useRef<(() => void) | null>(null);
  const completedRef = useRef<Set<string>>(new Set());
  const failedRef = useRef<Set<string>>(new Set());
  const timedOutRef = useRef<Set<string>>(new Set());
  const cancelledRef = useRef<Set<string>>(new Set());
  /**
   * The batch meter's `completed` set — charts that finished the CURRENT stage's step (downloaded,
   * converted or installed), seeded at each stage start with the charts that stage has nothing to
   * do for.  Kept apart from `completedRef`, which stays the INSTALLED set the install-target and
   * purge logic read: a converted-but-not-installed chart must never be treated as installed.
   */
  const progressCompletedRef = useRef<Set<string>>(new Set());
  /**
   * The frame-coalesced commit: converter stdout/stderr lines arrive far faster than display rate,
   * so events buffer here and latch ONE `requestAnimationFrame` that commits the buffered lines and
   * the latest active-chart sample — `Elapsed` and the phase still update every heartbeat, without
   * a full re-render (and a 500-line log re-map) per event starving paint frames.
   */
  const pendingLinesRef = useRef<PipelineLine[]>([]);
  const lineFrameRef = useRef(0);
  const activeChartRef = useRef<ActiveChart | null>(null);
  const activeDirtyRef = useRef(false);
  /** Backend-computed `purge_eligible` from every outcome this session received. */
  const eligibleRef = useRef<string[]>([]);
  const batchIdsRef = useRef<string[]>([]);
  const verifiedConvertedRef = useRef<string[]>([]);
  const convertTargetsRef = useRef<string[]>([]);
  const downloadProgressKeyRef = useRef("");
  const cancelRequestedRef = useRef(false);
  /** Session whose download stage is ready to convert (set only when this session settled it). */
  const downloadReadySessionRef = useRef(0);
  /** Session that already auto-advanced, so the effect fires once per download session. */
  const autoAdvancedSessionRef = useRef(0);
  const onInstalledRef = useRef(onInstalled);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onInstalledRef.current = onInstalled;
    onCloseRef.current = onClose;
  });

  const append = useCallback((text: string, stream: PipelineLine["stream"] = "runner") => {
    lineIdRef.current += 1;
    pendingLinesRef.current.push({ id: lineIdRef.current, stream, text });
    scheduleFlush();
  }, []);

  /** One frame commit for the buffered log lines and the latest active-chart sample. */
  function flushPending(): void {
    lineFrameRef.current = 0;
    const buffered = pendingLinesRef.current;
    pendingLinesRef.current = [];
    if (buffered.length > 0) {
      setLines((previous) => [...previous, ...buffered].slice(-MAX_LOG_LINES));
    }
    if (activeDirtyRef.current) {
      activeDirtyRef.current = false;
      setActiveChart(activeChartRef.current);
    }
  }

  /** Latches the single pending frame commit (many events in one frame collapse into one render). */
  function scheduleFlush(): void {
    if (lineFrameRef.current === 0) lineFrameRef.current = requestAnimationFrame(flushPending);
  }

  /** Drops a queued commit (stage boundary, modal closed, session restarted) — no stale frame. */
  function dropPendingCommit(): void {
    if (lineFrameRef.current !== 0) {
      cancelAnimationFrame(lineFrameRef.current);
      lineFrameRef.current = 0;
    }
    pendingLinesRef.current = [];
    activeDirtyRef.current = false;
  }

  /** Commits the active-chart card now (stage boundary) and cancels any queued sample. */
  function setActiveChartNow(next: ActiveChart | null): void {
    activeChartRef.current = next;
    activeDirtyRef.current = false;
    setActiveChart(next);
  }

  /** Queues one active-chart sample for the frame commit — never a render per event. */
  function queueActiveChart(next: ActiveChart | null): void {
    activeChartRef.current = next;
    activeDirtyRef.current = true;
    scheduleFlush();
  }

  function titleFor(entryId: string): string {
    return titlesRef.current[entryId] || entryId;
  }

  function stopDownloadListener(): void {
    unlistenDownloadRef.current?.();
    unlistenDownloadRef.current = null;
  }

  function stopConversionListener(): void {
    unlistenConversionRef.current?.();
    unlistenConversionRef.current = null;
  }

  function refreshInstallTargets(): string[] {
    const plan = planRef.current;
    return plan
      ? withoutEntryIds(
          uniqueEntryIds([...plan.installIds, ...verifiedConvertedRef.current]),
          [
            ...failedRef.current,
            ...timedOutRef.current,
            ...completedRef.current,
            ...cancelledRef.current,
          ],
        )
      : [];
  }

  /**
   * Every entry this run leaves purge-eligible: the backend's own `purge_eligible` lists, plus the
   * failed, timed-out and cancelled ids this session tracked — minus anything that converted or
   * installed.  A cancelled or timed-out cell is therefore never stuck at (0).
   */
  function purgeCandidates(): string[] {
    return uniqueEntryIds([
      ...eligibleRef.current,
      ...failedRef.current,
      ...timedOutRef.current,
      ...cancelledRef.current,
    ]).filter((entryId) => !completedRef.current.has(entryId));
  }

  /**
   * Recomputes the measured batch meter and the purge candidates from the outcome sets.  Called
   * live from the progress listeners the moment a chart's terminal phase arrives, and again when a
   * stage settles (the outcome remains authoritative) — the meter never waits for the whole job.
   */
  function syncBatch(): void {
    setBatch(
      pipelineBatchProgress(
        batchIdsRef.current,
        progressCompletedRef.current,
        failedRef.current,
        cancelledRef.current,
        timedOutRef.current,
      ),
    );
    setPurgeIds(purgeCandidates());
  }

  async function notifyParent(session: number): Promise<void> {
    try {
      await onInstalledRef.current();
    } catch (error) {
      if (activeSessionRef.current !== session) return;
      const reason = error instanceof Error ? error.message : String(error);
      append(`[refresh] ${reason}`, "stderr");
      setNotice({ variant: "warning", text: `Chart list refresh failed: ${reason}` });
    }
  }

  async function listenDownload(session: number): Promise<boolean> {
    stopDownloadListener();
    downloadProgressKeyRef.current = "";
    const off = await onChartDownloadProgress((progress: ChartDownloadProgress) => {
      if (activeSessionRef.current !== session) return;
      if (installJobRef.current === null || progress.job_id !== installJobRef.current) return;
      const entryId = progress.entry_id ?? "";
      // Live batch accounting first: the backend emits one terminal phase per chart (`downloaded`
      // when its bundle landed, `done` once installed, `failed`/`skipped`/`cancelled` otherwise), so
      // the meter advances chart by chart instead of staying at zero until the job resolves.  The
      // sets are idempotent — the stage outcome re-applies the same ids authoritatively at the end.
      if (entryId !== "") {
        if (progress.phase === "downloaded") {
          progressCompletedRef.current.add(entryId);
          syncBatch();
        } else if (progress.phase === "done") {
          completedRef.current.add(entryId);
          progressCompletedRef.current.add(entryId);
          syncBatch();
        } else if (progress.phase === "failed" || progress.phase === "skipped") {
          failedRef.current.add(entryId);
          syncBatch();
        } else if (progress.phase === "cancelled") {
          cancelledRef.current.add(entryId);
          syncBatch();
        }
      }
      const key = `${progress.job_id}|${entryId}|${progress.phase}`;
      if (downloadProgressKeyRef.current === key) return;
      downloadProgressKeyRef.current = key;
      const title = entryId ? titleFor(entryId) : "Catalog";
      queueActiveChart({
        entryId,
        title,
        phase: progress.phase,
        elapsedSecs: null,
        idleSecs: null,
        stalled: false,
        stagingBytes: null,
        msSinceGrowth: null,
        growthBytes: null,
        quietTimeoutSecs: null,
        hardTimeoutSecs: null,
        minGrowthBytes: null,
      });
      if (progress.phase === "download") {
        const total = progress.total_bytes;
        const size =
          total !== null && total > 0
            ? `${formatBytes(progress.bytes_downloaded)} of ${formatBytes(total)}`
            : formatBytes(progress.bytes_downloaded);
        append(`${title}: downloading ${size}`, "runner");
      } else {
        append(`${title}: ${downloadPhaseText(progress.phase)}`, "runner");
      }
    });
    if (activeSessionRef.current !== session) {
      off();
      return false;
    }
    unlistenDownloadRef.current = off;
    return true;
  }

  async function listenConversion(session: number): Promise<boolean> {
    stopConversionListener();
    const off = await onChartConversionProgress((progress: ChartConversionProgress) => {
      if (activeSessionRef.current !== session) return;
      if (progress.job_id !== convertJobRef.current) return;
      // Live batch accounting: the runner's terminal phases settle this chart in the meter the
      // moment they arrive (`done` only after the published receipt + archive verified; `timed_out`
      // is the watchdog's terminal event).  The stage outcome re-applies the same ids at the end.
      if (progress.entry_id) {
        if (progress.phase === "done") {
          progressCompletedRef.current.add(progress.entry_id);
          verifiedConvertedRef.current = uniqueEntryIds([
            ...verifiedConvertedRef.current,
            progress.entry_id,
          ]);
          syncBatch();
        } else if (progress.phase === "failed") {
          failedRef.current.add(progress.entry_id);
          syncBatch();
        } else if (progress.phase === "timed_out") {
          timedOutRef.current.add(progress.entry_id);
          syncBatch();
        } else if (progress.phase === "cancelled") {
          cancelledRef.current.add(progress.entry_id);
          syncBatch();
        }
      }
      if (progress.entry_id) {
        const title = titleFor(progress.entry_id);
        queueActiveChart(nextActiveChart(activeChartRef.current, progress, title));
        if (progress.phase === "stall") {
          setStallNotice(
            progress.line ?? "no converter output — still running (Cancel stays available)",
          );
        } else if (progress.phase === "stdout" || progress.phase === "stderr") {
          setStallNotice(null);
        }
      }
      if (progress.line !== null) {
        if (progress.phase === "stdout" || progress.phase === "stderr") {
          append(progress.line, progress.stream === "stderr" ? "stderr" : "stdout");
        } else if (progress.phase === "timed_out") {
          append(`[timed_out] ${progress.line}`, "stderr");
        } else {
          append(`[${progress.phase}] ${progress.line}`, "runner");
        }
      }
      if (progress.phase === "exit") {
        append(`[exit] ${progress.exit_code ?? "signal"}`, "runner");
      }
      if (progress.phase === "receipt") {
        append(
          progress.receipt_ok
            ? "[receipt] verified"
            : `[receipt] ${progress.receipt_reason ?? "verification failed"}`,
          "runner",
        );
      }
    });
    if (activeSessionRef.current !== session) {
      off();
      return false;
    }
    unlistenConversionRef.current = off;
    return true;
  }

  async function startDownload(session: number): Promise<void> {
    if (activeSessionRef.current !== session) return;
    const plan = planRef.current;
    if (!plan) return;
    setStage("download");
    setPhase("working");
    setCancelling(false);
    setNotice(null);
    setActiveChartNow(null);
    setStallNotice(null);
    // The download meter counts charts whose source bundle is on disk: the ones that are already
    // current seed it, and each `downloaded` / `done` event adds its chart as the job streams.
    progressCompletedRef.current = new Set(plan.alreadyDownloadedIds);
    syncBatch();

    const targets = withoutEntryIds(uniqueEntryIds(plan.downloadIds), [
      ...failedRef.current,
      ...completedRef.current,
      ...cancelledRef.current,
    ]);
    if (targets.length === 0) {
      convertTargetsRef.current = withoutEntryIds(uniqueEntryIds(plan.convertIds), [
        ...failedRef.current,
        ...completedRef.current,
        ...cancelledRef.current,
      ]);
      refreshInstallTargets();
      append(
        `No bundle download needed — ${plan.alreadyDownloadedIds.length} already downloaded.`,
        "runner",
      );
      append(pipelineDownloadDone(plan.alreadyDownloadedIds.length), "runner");
      downloadReadySessionRef.current = session;
      setPhase("ready");
      return;
    }

    const subscribed = await listenDownload(session);
    if (!subscribed) return;
    if (cancelRequestedRef.current) {
      setCancelling(false);
      setPhase("done");
      return;
    }
    const jobId = newJobId("dl", session);
    installJobRef.current = jobId;
    const { value, failure: error } = await installChartCatalogEntries(targets, jobId);
    if (activeSessionRef.current !== session) return;
    if (installJobRef.current === jobId) installJobRef.current = null;
    stopDownloadListener();
    setActiveChartNow(null);
    setStallNotice(null);

    if (error || !value) {
      const reason = error ?? "The chart download could not be started.";
      logError(`[chart] pipeline download failed: ${reason}`);
      append(reason, "stderr");
      setNotice({ variant: "danger", text: reason });
      setCancelling(false);
      setPhase(cancelRequestedRef.current ? "done" : "retry");
      return;
    }

    const installedIds = new Set(value.installed.map((item) => item.entry_id));
    const pendingIds = new Set(value.pending_conversion.map((item) => item.entry_id));
    for (const item of value.installed) {
      completedRef.current.add(item.entry_id);
      progressCompletedRef.current.add(item.entry_id);
      append(`${item.title || titleFor(item.entry_id)}: installed`, "runner");
    }
    for (const item of value.skipped) {
      failedRef.current.add(item.entry_id);
      append(`${item.title || titleFor(item.entry_id)}: skipped — ${item.reason}`, "runner");
    }
    for (const item of value.failed) {
      failedRef.current.add(item.entry_id);
      append(`${item.title || titleFor(item.entry_id)}: ${item.reason}`, "stderr");
    }
    for (const item of value.cancelled) {
      cancelledRef.current.add(item.entry_id);
      append(
        `${item.title || titleFor(item.entry_id)}: cancelled — the existing archive is unchanged.`,
        "runner",
      );
    }
    for (const item of value.pending_conversion) {
      // The bundle is on disk (or was already current): the download step is done for this chart,
      // and the conversion stage takes it from here.
      progressCompletedRef.current.add(item.entry_id);
      append(
        `${item.title || titleFor(item.entry_id)}: pending conversion — ${item.reason}`,
        "runner",
      );
    }
    eligibleRef.current = uniqueEntryIds([...eligibleRef.current, ...value.purge_eligible]);
    syncBatch();

    convertTargetsRef.current = withoutEntryIds(
      uniqueEntryIds([...plan.convertIds, ...pendingIds]),
      [...failedRef.current, ...completedRef.current, ...cancelledRef.current],
    );
    refreshInstallTargets();
    if (value.failed.length > 0 || value.cancelled.length > 0) {
      setNotice({
        variant: "warning",
        text: `${value.failed.length + value.cancelled.length} chart(s) did not download — see the log.`,
      });
    }
    if (cancelRequestedRef.current) {
      if (value.cancelled.length > 0) {
        append(`Download cancelled — ${value.cancelled.length} chart(s) did not complete.`, "runner");
      } else {
        append("Download cancellation acknowledged — the stage settled before the flag took effect.", "runner");
      }
      if (value.installed.length > 0) await notifyParent(session);
      if (activeSessionRef.current !== session) return;
      setCancelling(false);
      setPhase("done");
      return;
    }

    const downloadedNow = targets.filter(
      (entryId) => pendingIds.has(entryId) || installedIds.has(entryId),
    ).length;
    append(pipelineDownloadDone(plan.alreadyDownloadedIds.length + downloadedNow), "runner");
    setCancelling(false);
    downloadReadySessionRef.current = session;
    setPhase("ready");
  }

  async function startConvert(session: number): Promise<void> {
    if (activeSessionRef.current !== session) return;
    const plan = planRef.current;
    if (!plan) return;
    setStage("convert");
    setPhase("working");
    setCancelling(false);
    setNotice(null);
    setActiveChartNow(null);
    setStallNotice(null);
    // The convert meter counts charts converted so far; a retry keeps the ones already verified.
    progressCompletedRef.current = new Set(verifiedConvertedRef.current);
    syncBatch();

    const targets = withoutEntryIds(uniqueEntryIds(convertTargetsRef.current), [
      ...failedRef.current,
      ...timedOutRef.current,
      ...completedRef.current,
      ...cancelledRef.current,
    ]);
    convertTargetsRef.current = targets;
    refreshInstallTargets();
    if (targets.length === 0) {
      append(
        "No selected bundle needs conversion — the converted archive(s) are already ready.",
        "runner",
      );
      append(PIPELINE_CONVERT_DONE, "runner");
      setPhase("ready");
      return;
    }

    const subscribed = await listenConversion(session);
    if (!subscribed) return;
    if (cancelRequestedRef.current) {
      setCancelling(false);
      setPhase("done");
      return;
    }
    const jobId = newJobId("conv", session);
    convertJobRef.current = jobId;
    const { value, failure: error } = await convertChartBundles(targets, jobId);
    if (activeSessionRef.current !== session) return;
    if (convertJobRef.current === jobId) convertJobRef.current = null;
    stopConversionListener();
    setActiveChartNow(null);
    setStallNotice(null);

    if (error || !value) {
      const reason = error ?? "The conversion could not be started.";
      logError(`[chart] pipeline conversion failed: ${reason}`);
      append(reason, "stderr");
      setNotice({ variant: "danger", text: reason });
      setCancelling(false);
      setPhase(cancelRequestedRef.current ? "done" : "retry");
      return;
    }

    const verified: string[] = [];
    for (const item of value.converted) {
      if (item.verified) {
        verified.push(item.entry_id);
        progressCompletedRef.current.add(item.entry_id);
        append(`${item.title || titleFor(item.entry_id)}: converted (receipt verified)`, "runner");
      } else {
        failedRef.current.add(item.entry_id);
        append(`${item.title || titleFor(item.entry_id)}: conversion was not verified`, "stderr");
      }
    }
    for (const item of value.failed) {
      failedRef.current.add(item.entry_id);
      append(`${item.title || titleFor(item.entry_id)}: ${item.reason}`, "stderr");
    }
    for (const item of value.timed_out) {
      timedOutRef.current.add(item.entry_id);
      append(`${item.title || titleFor(item.entry_id)}: timed out — ${item.reason}`, "stderr");
    }
    for (const item of value.cancelled) {
      cancelledRef.current.add(item.entry_id);
      append(`${item.title || titleFor(item.entry_id)}: cancelled — ${item.reason}`, "runner");
    }
    eligibleRef.current = uniqueEntryIds([...eligibleRef.current, ...value.purge_eligible]);
    syncBatch();
    verifiedConvertedRef.current = uniqueEntryIds([
      ...verifiedConvertedRef.current,
      ...verified,
    ]);
    refreshInstallTargets();
    const unresolvedConvert = value.failed.length + value.timed_out.length + value.cancelled.length;
    if (unresolvedConvert > 0) {
      setNotice({
        variant: "warning",
        text: `${unresolvedConvert} chart(s) did not convert — see the log.`,
      });
    }
    if (cancelRequestedRef.current) {
      if (value.cancelled.length > 0) {
        append(`Conversion cancelled — ${value.cancelled.length} chart(s) did not complete.`, "runner");
      } else {
        append("Conversion cancellation acknowledged — the stage settled before the flag took effect.", "runner");
      }
      setCancelling(false);
      setPhase("done");
      return;
    }

    if (
      verified.length > 0 ||
      (value.failed.length === 0 && value.timed_out.length === 0 && value.cancelled.length === 0)
    ) {
      append(PIPELINE_CONVERT_DONE, "runner");
    } else if (value.timed_out.length > 0) {
      append(
        `Conversion timed out — ${value.timed_out.length} chart(s) were stopped by the watchdog and their staging swept.`,
        "stderr",
      );
    } else {
      append("Conversion finished without a verified receipt — see errors above.", "stderr");
    }
    setCancelling(false);
    setPhase("ready");
  }

  async function startInstall(session: number): Promise<void> {
    if (activeSessionRef.current !== session) return;
    const plan = planRef.current;
    if (!plan) return;
    setStage("install");
    setPhase("working");
    setCancelling(false);
    setNotice(null);
    setActiveChartNow(null);
    setStallNotice(null);
    // The install meter counts charts installed so far: the ones an earlier stage already installed
    // (or a retry finished) seed it, and each `done` event adds its chart as the job streams.
    progressCompletedRef.current = new Set(completedRef.current);
    syncBatch();

    const targets = refreshInstallTargets();
    if (targets.length === 0) {
      await notifyParent(session);
      if (activeSessionRef.current !== session) return;
      if (failedRef.current.size === 0 && cancelledRef.current.size === 0) {
        append(PIPELINE_INSTALL_DONE, "runner");
      } else {
        const unresolved = failedRef.current.size + cancelledRef.current.size;
        append(
          `Install finished with ${unresolved} unresolved chart(s) — see the log.`,
          "stderr",
        );
        setNotice({
          variant: "warning",
          text: `${unresolved} chart(s) were not installed — see the log.`,
        });
      }
      setCancelling(false);
      setPhase("done");
      return;
    }

    const subscribed = await listenDownload(session);
    if (!subscribed) return;
    if (cancelRequestedRef.current) {
      setCancelling(false);
      setPhase("done");
      return;
    }
    const jobId = newJobId("inst", session);
    installJobRef.current = jobId;
    const { value, failure: error } = await installChartCatalogEntries(targets, jobId);
    if (activeSessionRef.current !== session) return;
    if (installJobRef.current === jobId) installJobRef.current = null;
    stopDownloadListener();
    setActiveChartNow(null);
    setStallNotice(null);

    if (error || !value) {
      const reason = error ?? "The converted archives could not be installed.";
      logError(`[chart] pipeline install failed: ${reason}`);
      append(reason, "stderr");
      setNotice({ variant: "danger", text: reason });
      setCancelling(false);
      setPhase(cancelRequestedRef.current ? "done" : "retry");
      return;
    }

    const accounted = new Set<string>();
    for (const item of value.installed) {
      accounted.add(item.entry_id);
      completedRef.current.add(item.entry_id);
      progressCompletedRef.current.add(item.entry_id);
      append(`${item.title || titleFor(item.entry_id)}: installed`, "runner");
    }
    for (const item of value.failed) {
      accounted.add(item.entry_id);
      failedRef.current.add(item.entry_id);
      append(`${item.title || titleFor(item.entry_id)}: ${item.reason}`, "stderr");
    }
    for (const item of value.cancelled) {
      accounted.add(item.entry_id);
      cancelledRef.current.add(item.entry_id);
      append(
        `${item.title || titleFor(item.entry_id)}: cancelled — the existing archive is unchanged.`,
        "runner",
      );
    }
    for (const item of value.pending_conversion) {
      accounted.add(item.entry_id);
      failedRef.current.add(item.entry_id);
      append(
        `${item.title || titleFor(item.entry_id)}: pending conversion — ${item.reason}`,
        "stderr",
      );
    }
    for (const item of value.skipped) {
      accounted.add(item.entry_id);
      failedRef.current.add(item.entry_id);
      append(`${item.title || titleFor(item.entry_id)}: skipped — ${item.reason}`, "runner");
    }
    for (const entryId of targets) {
      if (accounted.has(entryId)) continue;
      failedRef.current.add(entryId);
      append(`${titleFor(entryId)}: no install outcome was reported`, "stderr");
    }
    eligibleRef.current = uniqueEntryIds([...eligibleRef.current, ...value.purge_eligible]);
    syncBatch();

    await notifyParent(session);
    if (activeSessionRef.current !== session) return;

    const allInstalled =
      value.installed.length === targets.length &&
      failedRef.current.size === 0 &&
      cancelledRef.current.size === 0;
    if (cancelRequestedRef.current && value.cancelled.length > 0) {
      append(`Install cancelled — ${value.cancelled.length} chart(s) did not complete.`, "runner");
      setNotice({
        variant: "warning",
        text: `${value.cancelled.length} chart(s) were cancelled before install.`,
      });
    } else if (allInstalled) {
      append(PIPELINE_INSTALL_DONE, "runner");
    } else {
      const unresolved = Math.max(
        failedRef.current.size + cancelledRef.current.size,
        targets.length - value.installed.length,
      );
      append(`Install finished with ${unresolved} unresolved chart(s) — see the log.`, "stderr");
      setNotice({
        variant: "warning",
        text: `${unresolved} chart(s) were not installed — see the log.`,
      });
    }
    setCancelling(false);
    setPhase("done");
  }

  async function cancelActive(): Promise<void> {
    const installJob = installJobRef.current;
    const convertJob = convertJobRef.current;
    cancelRequestedRef.current = true;
    setCancelling(true);
    append("Cancellation requested…", "runner");
    if (!installJob && !convertJob) {
      append("The active stage will stop before starting its backend job.", "runner");
      return;
    }
    const errors: string[] = [];
    if (installJob) {
      const { failure } = await cancelChartInstall(installJob);
      if (failure) errors.push(failure);
    }
    if (convertJob) {
      const { failure } = await cancelChartConversion(convertJob);
      if (failure) errors.push(failure);
    }
    if (errors.length > 0) {
      const reason = errors.join("; ");
      logError(`[chart] pipeline cancellation failed: ${reason}`);
      setNotice({ variant: "danger", text: reason });
      setCancelling(false);
    }
  }

  /**
   * Runs one explicit flush: the backend cancels any active job through the existing teardown, then
   * sweeps only the tree the scope names.  Every count and per-item reason lands in the pipeline
   * log; the installed archives the backend left in place are reported, never assumed.
   */
  async function runFlush(scope: ChartPipelineFlushScope): Promise<void> {
    if (working || flushing !== null) return;
    const session = activeSessionRef.current;
    setFlushing(scope);
    setNotice(null);
    append(`[flush] ${scope} requested…`, "runner");
    const ids = scope === "source_bundles" ? purgeCandidates() : [];
    const { value, failure } = await flushChartPipeline(scope, ids, false);
    setFlushing(null);
    if (failure || !value) {
      const reason = failure ?? "The pipeline flush did not run.";
      logError(`[chart] pipeline flush failed: ${reason}`);
      append(`[flush] ${reason}`, "stderr");
      setNotice({ variant: "danger", text: reason });
      return;
    }
    append(`[flush] ${pipelineFlushSummary(value)}`, "runner");
    for (const line of pipelineFlushErrorLines(value)) append(line, "stderr");
    if (value.errors.length > 0) {
      setNotice({
        variant: "warning",
        text: `${value.errors.length} item(s) could not be removed — see the log.`,
      });
    }
    // Only a source-bundle purge changes catalog facts (the download state); refresh them so the
    // catalog behind this dialog cannot keep claiming a bundle that was just purged.
    if (scope === "source_bundles" && session !== 0) await notifyParent(session);
  }

  useEffect(() => {
    if (!open) return undefined;
    // Specialty overlay mode has no Download → Convert → Install run: the panel owns the dialog.
    if (specialty) return undefined;
    const session = sessionCounterRef.current + 1;
    sessionCounterRef.current = session;
    activeSessionRef.current = session;
    const plan = planPipelineStages(entries);
    planRef.current = plan;
    const titles: Record<string, string> = {};
    for (const entry of entries) titles[entry.entry_id] = entry.title || entry.entry_id;
    titlesRef.current = titles;
    completedRef.current = new Set();
    failedRef.current = new Set();
    timedOutRef.current = new Set();
    cancelledRef.current = new Set();
    progressCompletedRef.current = new Set();
    eligibleRef.current = [];
    batchIdsRef.current = pipelineBatchIds(plan);
    verifiedConvertedRef.current = [];
    convertTargetsRef.current = plan.convertIds;
    downloadProgressKeyRef.current = "";
    cancelRequestedRef.current = false;
    downloadReadySessionRef.current = 0;
    autoAdvancedSessionRef.current = 0;
    dropPendingCommit();
    activeChartRef.current = null;
    setStage("download");
    setPhase("working");
    setLines([]);
    setNotice(null);
    setCancelling(false);
    setBatch(pipelineBatchProgress(batchIdsRef.current, new Set(), new Set(), new Set(), new Set()));
    setActiveChart(null);
    setStallNotice(null);
    setFlushing(null);
    setPurgeIds([]);
    for (const entryId of plan.blockedIds) {
      const blocked = entries.find((entry) => entry.entry_id === entryId);
      const reason = blocked?.conversion_failure?.reason ?? "recorded as unconvertible";
      append(`[blocked] ${titles[entryId] ?? entryId}: ${reason}`, "runner");
    }
    void startDownload(session);

    return () => {
      if (activeSessionRef.current === session) activeSessionRef.current = 0;
      stopDownloadListener();
      stopConversionListener();
      dropPendingCommit();
      const installJob = installJobRef.current;
      const convertJob = convertJobRef.current;
      installJobRef.current = null;
      convertJobRef.current = null;
      if (installJob) {
        logInfo(`[chart] pipeline modal closed — cancelling install job ${installJob}`);
        void cancelChartInstall(installJob);
      }
      if (convertJob) {
        logInfo(`[chart] pipeline modal closed — cancelling conversion job ${convertJob}`);
        void cancelChartConversion(convertJob);
      }
    };
    // `open` opens one pipeline session; callbacks are read through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // `chart_conversion_auto`: advance Download → Convert once this session's download settled.
  // The settled marker is per session, so a reopened modal never advances on stale state; the
  // once-per-session ref keeps it to a single firing, and Install stays a human `Next`.
  useEffect(() => {
    if (!open || !autoConvert || specialty) return;
    if (stage !== "download" || phase !== "ready") return;
    const session = activeSessionRef.current;
    if (session === 0 || downloadReadySessionRef.current !== session) return;
    if (autoAdvancedSessionRef.current === session) return;
    if (cancelRequestedRef.current) return;
    autoAdvancedSessionRef.current = session;
    void startConvert(session);
    // startConvert reads the plan/session through refs; the stage/phase edge is the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, autoConvert, stage, phase]);

  useLayoutEffect(() => {
    const element = logRef.current;
    if (!element) return;
    element.scrollTop = element.scrollHeight;
  }, [lines]);

  const working = !specialty && phase === "working";
  const primaryLabel = primaryLabelFor(phase);
  const cellProgress = activeChart
    ? currentCellProgress({
        elapsedSecs: activeChart.elapsedSecs,
        msSinceGrowth: activeChart.msSinceGrowth,
        stagingBytes: activeChart.stagingBytes,
        growthBytes: activeChart.growthBytes,
        minGrowthBytes: activeChart.minGrowthBytes,
        quietTimeoutSecs: activeChart.quietTimeoutSecs,
        hardTimeoutSecs: activeChart.hardTimeoutSecs,
      })
    : null;

  function handlePrimary(): void {
    if (working) return;
    if (phase === "done") {
      onCloseRef.current();
      return;
    }
    const session = activeSessionRef.current;
    if (session === 0) return;
    if (stage === "download") {
      if (phase === "retry") void startDownload(session);
      else void startConvert(session);
      return;
    }
    if (stage === "convert") {
      if (phase === "retry") void startConvert(session);
      else void startInstall(session);
      return;
    }
    if (phase === "retry") void startInstall(session);
  }

  const stageHint = stageHintFor(stage);

  return (
    <Modal
      open={open}
      size="lg"
      title={specialty ? "Chart pipeline — specialty overlay" : "Chart pipeline"}
      onClose={onClose}
      // Backdrop/Escape/✕ are locked only while a stage is actively running — dismissal is
      // unlocked again on completion, error/retry and cancellation (Cancel while working, Close
      // between stages).
      dismissible={!working}
      footer={
        specialty ? (
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
        ) : (
          <>
            {working ? (
              <Button
                variant="secondary"
                radius="lg"
                disabled={cancelling}
                onClick={() => void cancelActive()}
              >
                {cancelling ? "Cancelling…" : "Cancel"}
              </Button>
            ) : null}
            {!working && phase !== "done" ? (
              <Button variant="ghost" onClick={onClose}>
                Close
              </Button>
            ) : null}
            <Button
              variant="primary"
              radius="lg"
              disabled={working}
              onClick={handlePrimary}
            >
              {primaryLabel}
            </Button>
          </>
        )
      }
    >
      <div className="ui-stack">
        {stallNotice ? (
          <Toast variant="warning" title="Converter quiet" onDismiss={() => setStallNotice(null)}>
            {stallNotice}
          </Toast>
        ) : null}
        {notice ? (
          <Toast variant={notice.variant} title="Chart pipeline" onDismiss={() => setNotice(null)}>
            {notice.text}
          </Toast>
        ) : null}
        <p className="ui-hint">{specialty ? SPECIALTY_HINT : stageHint}</p>
        {specialty ? null : (
          <Card variant="sunken" padding="md">
            <div className="ui-stack ui-stack--tight">
              <span className="ui-section-sub">Batch progress</span>
              <Progress
                label={`Batch progress: ${batch.done} of ${batch.total} chart(s) settled (${batch.completed} completed, ${batch.failed} failed, ${batch.timed_out} timed out, ${batch.cancelled} cancelled)`}
                value={batch.done}
                max={Math.max(1, batch.total)}
                variant={
                  batch.failed > 0 || batch.timed_out > 0 || batch.cancelled > 0
                    ? "warning"
                    : "accent"
                }
              />
              <span className="ui-hint">{pipelineBatchSummary(batch, stage)}</span>
            </div>
          </Card>
        )}
        {activeChart ? (
          <Card variant="sunken" padding="md">
            <div className="ui-stack ui-stack--tight">
              <span className="ui-section-sub">Active chart</span>
              <div className="ui-defrow">
                <span className="ui-defrow__label">Chart</span>
                <span className="ui-defrow__value">{activeChart.title}</span>
              </div>
              <div className="ui-defrow">
                <span className="ui-defrow__label">Phase</span>
                <span className="ui-defrow__value">{pipelinePhaseLabel(activeChart.phase)}</span>
              </div>
              <div className="ui-defrow">
                <span className="ui-defrow__label">Elapsed</span>
                <span className="ui-defrow__value">
                  {formatElapsedSeconds(activeChart.elapsedSecs)}
                </span>
              </div>
              {stage === "convert" ? (
                cellProgress ? (
                  <Progress
                    label={cellProgress.label}
                    value={cellProgress.valueMs}
                    max={Math.max(1, cellProgress.maxMs)}
                    variant={cellProgress.warning ? "warning" : "accent"}
                  />
                ) : (
                  <Spinner label="Waiting for the first cell sample…" size="sm" />
                )
              ) : null}
              <span className="ui-hint">{activePipelineCue(activeChart)}</span>
            </div>
          </Card>
        ) : null}
        {/* Specialty overlay archives (BOEM / USACE): a self-contained ingest flow in this same
            dialog — disabled while a Download / Convert / Install stage is running, and its lines
            land in the rolling log below.  No second installer UI. */}
        <SpecialtyIngestPanel
          disabled={working}
          seed={specialtySeed}
          onLog={append}
          onInstalled={onInstalled}
        />

        {specialty ? null : (
          <Card variant="sunken" padding="md">
            <div className="ui-stack ui-stack--tight">
              <span className="ui-section-sub">Pipeline flush</span>
              <span className="ui-hint">
                Cancels any active job through the same teardown Cancel uses, then removes only
                conversion scratch (charts/.staging/convert-*) or the source bundles of the charts
                that failed here. Installed archives and their receipts are never removed.
              </span>
              <div className="ui-cluster">
                <Button
                  variant="secondary"
                  radius="lg"
                  disabled={working || flushing !== null}
                  onClick={() => void runFlush("queue_and_staging")}
                >
                  {flushing === "queue_and_staging" ? "Flushing…" : "Clear queue + staging"}
                </Button>
                <Button
                  variant="secondary"
                  radius="lg"
                  disabled={working || flushing !== null || purgeIds.length === 0}
                  onClick={() => void runFlush("source_bundles")}
                >
                  {flushing === "source_bundles"
                    ? "Purging…"
                    : `Purge failed source bundles (${purgeIds.length})`}
                </Button>
              </div>
              {purgeIds.length === 0 ? (
                <span className="ui-hint">
                  No chart in this run failed, timed out or was cancelled — nothing to purge.
                </span>
              ) : null}
            </div>
          </Card>
        )}
        <Card variant="sunken" padding="md">
          <div className="ui-stack ui-stack--tight">
            <span className="ui-section-sub">Pipeline log</span>
            <div
              ref={logRef}
              className="chart-conversion__log ui-scroll ui-mono"
              role="log"
              aria-label="Chart pipeline log"
            >
              {lines.length === 0 ? (
                <span className="ui-hint">Waiting for pipeline output…</span>
              ) : (
                lines.map((line) => (
                  <span key={line.id} className={`chart-conversion__line${lineClass(line.stream)}`}>
                    {line.text}
                  </span>
                ))
              )}
            </div>
          </div>
        </Card>
      </div>
    </Modal>
  );
}

export default ChartPipelineModal;
