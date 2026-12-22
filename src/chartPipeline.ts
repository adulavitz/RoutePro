/**
 * chartPipeline.ts — pure stage planning for the Download → Convert → Install modal.
 *
 * No React, no IPC, no disk access.  The catalog snapshot decides which stages can be skipped;
 * the backend outcomes remain authoritative and may still move an entry into a later stage.
 */
import type { ChartCatalogEntryInfo, ChartPipelineFlush } from "./types";
import { TELEMETRY_PLACEHOLDER } from "./chartTelemetry.ts";
import { formatBytes } from "./format.ts";

export type PipelineStage = "download" | "convert" | "install";

export interface PipelineStagePlan {
  /** Entries whose source bundle must be acquired before conversion/install. */
  downloadIds: string[];
  /** Entries whose bundle is already current; skipped by Download and counted in its summary. */
  alreadyDownloadedIds: string[];
  /** Downloaded entries whose conversion receipt is not ready yet. */
  convertIds: string[];
  /** Local, direct-pmtiles, and already-converted entries ready for Install. */
  installIds: string[];
  /** Entries a recorded bisect verdict marks `unconvertible-base` — not planned again. */
  blockedIds: string[];
}

/** `<N> chart(s) downloaded, click Next to convert.` */
export function pipelineDownloadDone(count: number): string {
  return `${count} chart(s) downloaded, click Next to convert.`;
}

export const PIPELINE_CONVERT_DONE = "Selected chart(s) converted, click Next to install.";
export const PIPELINE_INSTALL_DONE = "All chart(s) installed.";

/** Idle seconds before the UI shows the quiet cue (mirrors `STALL_IDLE` in `chart_convert.rs`). */
export const PIPELINE_STALL_IDLE_SECS = 60;

/** Default no-growth bound, seconds (mirrors `QUIET_TIMEOUT_DEFAULT` in `chart_convert.rs`). */
export const PIPELINE_QUIET_TIMEOUT_SECS = 180;

/** Default hard per-cell ceiling, seconds (mirrors `HARD_TIMEOUT_DEFAULT` in `chart_convert.rs`). */
export const PIPELINE_HARD_TIMEOUT_SECS = 1800;

export function uniqueEntryIds(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    unique.push(id);
  }
  return unique;
}

export function withoutEntryIds(ids: readonly string[], excluded: Iterable<string>): string[] {
  const remove = new Set(excluded);
  return ids.filter((id) => !remove.has(id));
}

/**
 * Classifies selected catalog entries into the stage sets that can be decided from the snapshot.
 * A stale bundle is always downloaded again: its old conversion receipt is not trusted.
 */
export function planPipelineStages(entries: readonly ChartCatalogEntryInfo[]): PipelineStagePlan {
  const plan: PipelineStagePlan = {
    downloadIds: [],
    alreadyDownloadedIds: [],
    convertIds: [],
    installIds: [],
    blockedIds: [],
  };
  const seen = new Set<string>();
  for (const entry of entries) {
    if (!entry.kind_installable || !entry.source_supported) continue;
    if (seen.has(entry.entry_id)) continue;
    seen.add(entry.entry_id);

    // A cell in the Plan B holding pen (a watchdog timeout, or a base `.000` that hangs alone) is
    // not planned again — retrying it only burns a timeout per run; the record carries the reason.
    if (entry.conversion_failure?.holding_pen === true) {
      plan.blockedIds.push(entry.entry_id);
      continue;
    }

    const remote = entry.source_kind !== "local-file";
    const needsDownload =
      remote &&
      (entry.download_state === "not-downloaded" || entry.download_state === "stale");
    const alreadyDownloaded = remote && entry.download_state === "downloaded";

    if (needsDownload) {
      plan.downloadIds.push(entry.entry_id);
      continue;
    }
    if (alreadyDownloaded) plan.alreadyDownloadedIds.push(entry.entry_id);

    const needsConversion =
      entry.payload_form === "s57-enc-zip" && entry.conversion_state !== "ready";
    if (needsConversion) plan.convertIds.push(entry.entry_id);
    else plan.installIds.push(entry.entry_id);
  }
  return plan;
}

/** Every chart the selected batch covers, deduplicated across the four stage lists. */
export function pipelineBatchIds(plan: PipelineStagePlan): string[] {
  return uniqueEntryIds([
    ...plan.downloadIds,
    ...plan.alreadyDownloadedIds,
    ...plan.convertIds,
    ...plan.installIds,
  ]);
}

export interface PipelineBatchProgress {
  total: number;
  completed: number;
  failed: number;
  cancelled: number;
  timed_out: number;
  /**
   * Every settled chart (completed + failed + cancelled + timed out, each counted once) — the
   * Progress value.
   */
  done: number;
}

/**
 * The measured batch meter: completed + failed + cancelled + timed out over the batch total.  Only
 * ids the batch actually covers are counted, and an id present in two sets is counted once in
 * `done`.
 */
export function pipelineBatchProgress(
  totalIds: readonly string[],
  completed: Iterable<string>,
  failed: Iterable<string>,
  cancelled: Iterable<string>,
  timedOut: Iterable<string> = [],
): PipelineBatchProgress {
  const total = new Set(totalIds);
  const completedSet = new Set([...completed].filter((id) => total.has(id)));
  const failedSet = new Set([...failed].filter((id) => total.has(id)));
  const cancelledSet = new Set([...cancelled].filter((id) => total.has(id)));
  const timedOutSet = new Set([...timedOut].filter((id) => total.has(id)));
  const settled = new Set<string>([
    ...completedSet,
    ...failedSet,
    ...cancelledSet,
    ...timedOutSet,
  ]);
  return {
    total: total.size,
    completed: completedSet.size,
    failed: failedSet.size,
    cancelled: cancelledSet.size,
    timed_out: timedOutSet.size,
    done: Math.min(total.size, settled.size),
  };
}

/** The stage's own verb for the concise batch count line. */
export function pipelineBatchVerb(stage: PipelineStage): string {
  if (stage === "download") return "downloaded";
  if (stage === "convert") return "converted";
  return "installed";
}

/**
 * The concise live count line, e.g. `12 of 331 installed (2 failed)` — the stage's own verb, with
 * only the non-zero failure qualifiers.  Every number is the measured batch field; nothing is
 * derived or rounded.
 */
export function pipelineBatchSummary(progress: PipelineBatchProgress, stage: PipelineStage): string {
  const qualifiers: string[] = [];
  if (progress.failed > 0) qualifiers.push(`${progress.failed} failed`);
  if (progress.timed_out > 0) qualifiers.push(`${progress.timed_out} timed out`);
  if (progress.cancelled > 0) qualifiers.push(`${progress.cancelled} cancelled`);
  const base = `${progress.completed} of ${progress.total} ${pipelineBatchVerb(stage)}`;
  return qualifiers.length > 0 ? `${base} (${qualifiers.join(", ")})` : base;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** Elapsed seconds → `M:SS` (or `H:MM:SS` from one hour); placeholder when unknown, never 0:00. */
export function formatElapsedSeconds(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return TELEMETRY_PLACEHOLDER;
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  if (hours > 0) return `${hours}:${pad2(minutes)}:${pad2(secs)}`;
  return `${minutes}:${pad2(secs)}`;
}

/** The runner phase vocabulary → an operator label (conversion + download/install phases). */
export function pipelinePhaseLabel(phase: string): string {
  switch (phase) {
    case "catalog":
      return "Reading catalog";
    case "starting":
      return "Starting";
    case "download":
      return "Downloading";
    case "downloaded":
      return "Downloaded";
    case "extract":
      return "Extracting";
    case "verify":
      return "Verifying";
    case "stdout":
    case "stderr":
    case "heartbeat":
      return "Running";
    case "exit":
      return "Verifying exit";
    case "receipt":
      return "Verifying receipt";
    case "install":
      return "Installing";
    case "pending_conversion":
      return "Pending conversion";
    case "skipped":
      return "Skipped";
    case "stall":
      return "Quiet — no output";
    case "timeout":
    case "timed_out":
      return "Timed out";
    case "done":
      return "Done";
    case "failed":
      return "Failed";
    case "cancelled":
      return "Cancelled";
    default:
      return phase;
  }
}

/** The quiet/heartbeat cue for the active chart indicator. */
export function activePipelineCue(input: { idleSecs: number | null; stalled: boolean }): string {
  if (input.stalled || (input.idleSecs !== null && input.idleSecs >= PIPELINE_STALL_IDLE_SECS)) {
    return input.idleSecs !== null ? `Quiet — no output for ${input.idleSecs}s` : "Quiet — no output";
  }
  if (input.idleSecs !== null) return "Heartbeat — converter output is flowing";
  return "Waiting for output…";
}

/** Which watchdog bound the Current cell bar is spending — mirrors `TimeoutBound`. */
export type CellProgressBound = "quiet" | "hard";

/** The Current cell bar: how much of the bound that will terminate the cell has been spent. */
export interface CellProgress {
  bound: CellProgressBound;
  /** Clamped to `maxMs` for the bar; the label prints the measured value honestly. */
  valueMs: number;
  maxMs: number;
  spentRatio: number;
  warning: boolean;
  label: string;
}

export interface CellProgressInput {
  elapsedSecs: number | null;
  msSinceGrowth: number | null;
  stagingBytes: number | null;
  /** Bytes staged since the last counted growth (the floor baseline). */
  growthBytes: number | null;
  /** The meaningful-growth floor in bytes; 0 = any byte counts. */
  minGrowthBytes: number | null;
  quietTimeoutSecs: number | null;
  hardTimeoutSecs: number | null;
}

/**
 * The honest per-cell meter: the quiet/no-growth budget when the runner enforces one, else the hard
 * ceiling, else `null` (no sample yet — render a Spinner, never a 0 % bar).  It is NOT a conversion
 * percentage: there is no total to divide by, and the label says what it measures.
 */
export function currentCellProgress(input: CellProgressInput): CellProgress | null {
  if (input.msSinceGrowth === null) return null;
  const staging =
    input.stagingBytes === null
      ? "staging not measured yet"
      : `staging ${formatBytes(input.stagingBytes)}`;
  const floor = input.minGrowthBytes ?? 0;
  // With a floor in force the bytes must reach it to count, so the label says how far the trickle
  // got instead of implying the converter wrote nothing.
  const facts =
    floor > 0
      ? `grew ${formatBytes(input.growthBytes ?? 0)} of ${formatBytes(floor)}; ${staging}`
      : staging;
  const quietSeconds = input.quietTimeoutSecs ?? 0;
  if (quietSeconds > 0) {
    const maxMs = quietSeconds * 1000;
    const valueMs = Math.min(Math.max(input.msSinceGrowth, 0), maxMs);
    const spentRatio = valueMs / maxMs;
    const kind = floor > 0 ? "no meaningful staging growth" : "no staging growth";
    return {
      bound: "quiet",
      valueMs,
      maxMs,
      spentRatio,
      warning: spentRatio >= 0.75,
      label: `Current cell: ${kind} for ${Math.round(input.msSinceGrowth / 1000)}s of ${quietSeconds}s (${facts})`,
    };
  }
  const hardSeconds = input.hardTimeoutSecs ?? 0;
  if (hardSeconds > 0 && input.elapsedSecs !== null) {
    const maxMs = hardSeconds * 1000;
    const valueMs = Math.min(Math.max(input.elapsedSecs * 1000, 0), maxMs);
    const spentRatio = valueMs / maxMs;
    return {
      bound: "hard",
      valueMs,
      maxMs,
      spentRatio,
      warning: spentRatio >= 0.75,
      label: `Current cell: ${formatElapsedSeconds(input.elapsedSecs)} of the ${hardSeconds}s hard ceiling (${facts})`,
    };
  }
  return null;
}

/** The flush scope vocabulary — mirrors `FLUSH_SCOPES` in `src-tauri/src/chart_pipeline.rs`. */
export const PIPELINE_FLUSH_SCOPES = ["queue_and_staging", "source_bundles", "full_reset"] as const;

function pipelineFlushLabel(scope: string): string {
  if (scope === "source_bundles") return "Source bundles purged";
  if (scope === "full_reset") return "Full pipeline reset";
  return "Queue + staging flushed";
}

/** One flush's measured outcome as the pipeline log prints it — every number is the backend's. */
export function pipelineFlushSummary(result: ChartPipelineFlush): string {
  const parts = [
    `${result.cancelled_jobs} job(s) cancelled`,
    `${result.removed_dirs} folder(s), ${result.removed_files} file(s) removed`,
    `${formatBytes(result.bytes_reclaimed)} reclaimed`,
    `${result.skipped_installed} installed archive(s) left in place`,
  ];
  if (result.errors.length > 0) parts.push(`${result.errors.length} error(s)`);
  return `${pipelineFlushLabel(result.scope)} — ${parts.join(" · ")}`;
}

/** The per-item reasons a flush could not remove — one pipeline-log line each. */
export function pipelineFlushErrorLines(result: ChartPipelineFlush): string[] {
  return result.errors.map((reason) => `[flush] ${reason}`);
}
