/**
 * chartPipeline.ts — pure stage planning for the Download → Convert → Install modal.
 *
 * No React, no IPC, no disk access.  The catalog snapshot decides which stages can be skipped;
 * the backend outcomes remain authoritative and may still move an entry into a later stage.
 */
import type { ChartCatalogEntryInfo } from "./types";
import { TELEMETRY_PLACEHOLDER } from "./chartTelemetry.ts";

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
}

/** `<N> chart(s) downloaded, click Next to convert.` */
export function pipelineDownloadDone(count: number): string {
  return `${count} chart(s) downloaded, click Next to convert.`;
}

export const PIPELINE_CONVERT_DONE = "Selected chart(s) converted, click Next to install.";
export const PIPELINE_INSTALL_DONE = "All chart(s) installed.";

/** Idle seconds before the UI shows the quiet cue (mirrors `STALL_IDLE` in `chart_convert.rs`). */
export const PIPELINE_STALL_IDLE_SECS = 60;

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
  };
  const seen = new Set<string>();
  for (const entry of entries) {
    if (!entry.kind_installable || !entry.source_supported) continue;
    if (seen.has(entry.entry_id)) continue;
    seen.add(entry.entry_id);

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
  /** Every settled chart (completed + failed + cancelled, each counted once) — the Progress value. */
  done: number;
}

/**
 * The measured batch meter: completed + failed + cancelled over the batch total.  Only ids the
 * batch actually covers are counted, and an id present in two sets is counted once in `done`.
 */
export function pipelineBatchProgress(
  totalIds: readonly string[],
  completed: Iterable<string>,
  failed: Iterable<string>,
  cancelled: Iterable<string>,
): PipelineBatchProgress {
  const total = new Set(totalIds);
  const completedSet = new Set([...completed].filter((id) => total.has(id)));
  const failedSet = new Set([...failed].filter((id) => total.has(id)));
  const cancelledSet = new Set([...cancelled].filter((id) => total.has(id)));
  const settled = new Set<string>([...completedSet, ...failedSet, ...cancelledSet]);
  return {
    total: total.size,
    completed: completedSet.size,
    failed: failedSet.size,
    cancelled: cancelledSet.size,
    done: Math.min(total.size, settled.size),
  };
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
    case "stall":
      return "Quiet — no output";
    case "timeout":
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
