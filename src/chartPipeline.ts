/**
 * chartPipeline.ts — pure stage planning for the Download → Convert → Install modal.
 *
 * No React, no IPC, no disk access.  The catalog snapshot decides which stages can be skipped;
 * the backend outcomes remain authoritative and may still move an entry into a later stage.
 */
import type { ChartCatalogEntryInfo } from "./types";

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
