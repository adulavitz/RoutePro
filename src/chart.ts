/**
 * chart.ts — the guarded bridge to the chart archive (Rules 1 and 2).
 *
 * The archive format lives in Rust (`src-tauri/src/chart.rs`), the swap in `chart_store.rs`, and the
 * commands in `chart_api.rs`.  This module is the only place a view reaches them, and it keeps three
 * contracts:
 *
 *   • **Nothing here reads a file.**  The archive is named by `archive_id`; the one path that crosses
 *     the bridge is the one the native file picker (`pickFile`) handed the caller, on its way INTO
 *     `activateChartArchive`.
 *
 *   • **Tile bytes are bytes.**  `readChartTile` resolves an `ArrayBuffer` — the zero-length buffer is
 *     how "this archive has no tile here" arrives, and a real failure THROWS, because MapLibre's
 *     protocol handler turns a rejection into a tile error the view can show while a zero-length
 *     answer renders an empty ocean silently.
 *
 *   • **Nothing throws except a tile read.**  `getChartStatus` and `activateChartArchive` answer
 *     `{ ok, reason }`, matching every other guarded door in this application.
 */
import { isTauriRuntime, safeInvokeDetailed, safeListen, type DetailedInvoke } from "./ipc";
import { logDebug, logError, logInfo } from "./logging";
import type {
  Attempt,
  ChartArchiveInfo,
  ChartBisectResult,
  ChartCatalogFilter,
  ChartCatalogSummary,
  ChartCatalogView,
  ChartConversionOutcome,
  ChartConversionProgress,
  ChartDownloadProgress,
  ChartInstallOutcome,
  ChartInstallPlan,
  ChartPipelineFlush,
  ChartPipelineFlushScope,
  ChartStatus,
  SpecialtyIngestOutcome,
  SpecialtySniff,
} from "./types";

/** Rust's broadcast after a successful activation (`src-tauri/src/chart_api.rs`). */
export const CHART_EVENT = "chart:changed";

/** Rust's progress sample during a catalog install/download (`chart_catalog_api.rs`). */
export const CHART_DOWNLOAD_EVENT = "chart:download-progress";

/** Every call needs the native backend; there is no front-end fallback. */
const OFFLINE_REASON = "The Tauri backend is not connected, so chart archives are unavailable.";

/** The result of an activation: the archive that became active, or why it did not. */
export interface ChartActivation extends Attempt {
  info?: ChartArchiveInfo;
}

/**
 * The current archive status — the active archive, or the measured reason there is none.
 *
 * The failure string is returned alongside the value (rather than folded into a thrown error) so the
 * caller can show an amber banner without a `try`/`catch` around its first render.
 */
export async function getChartStatus(): Promise<DetailedInvoke<ChartStatus | null>> {
  if (!isTauriRuntime()) {
    return { value: null, failure: OFFLINE_REASON };
  }
  const result = await safeInvokeDetailed<ChartStatus | null>("get_chart_status", {}, null);
  if (result.failure) logError(`[chart] get_chart_status failed: ${result.failure}`);
  else logDebug("[chart] get_chart_status completed");
  return result;
}

/**
 * Installs the `.pmtiles` file at `path` as the active archive.
 *
 * `path` is what `pickFile({ extensions: ["pmtiles"] })` returned; Rust re-validates it (an
 * absolute path, a real archive) and answers with the record it actually installed.
 */
export async function activateChartArchive(path: string): Promise<ChartActivation> {
  if (!isTauriRuntime()) return { ok: false, reason: OFFLINE_REASON };
  const { value, failure } = await safeInvokeDetailed<ChartArchiveInfo | null>(
    "activate_chart_archive",
    { path },
    null,
  );
  if (failure) {
    logError(`[chart] activate_chart_archive failed: ${failure}`);
    return { ok: false, reason: failure };
  }
  logInfo(`[chart] activated ${value?.archive_id ?? "(unknown)"} from ${value?.file_name ?? "?"}`);
  return { ok: true, info: value ?? undefined };
}

/**
 * Reads one tile from the active archive.
 *
 * Resolves the tile's uncompressed MVT bytes, or a zero-length buffer when the archive holds no tile
 * at this coordinate (or when `archiveId` is an archive a swap has already replaced).  A genuine
 * failure — no archive installed, a corrupt read — **rejects**, so the protocol handler that calls
 * this can raise a MapLibre tile error instead of silently painting an empty sea.
 */
export async function readChartTile(
  archiveId: string,
  z: number,
  x: number,
  y: number,
): Promise<ArrayBuffer> {
  const { value, failure } = await safeInvokeDetailed<ArrayBuffer | null>(
    "read_chart_tile",
    { archiveId, z, x, y },
    null,
  );
  if (failure) {
    logError(`[chart] read_chart_tile ${archiveId}/${z}/${x}/${y} failed: ${failure}`);
    throw new Error(failure);
  }
  return value ?? new ArrayBuffer(0);
}

/**
 * Reads one glyph range for the embedded font stack.
 *
 * Resolves an `ArrayBuffer` — the zero-length buffer is the honest answer for a range this build
 * does not hold (MapLibre renders a blank glyph); a malformed range or an unknown font stack
 * rejects, because those mean the style is wrong rather than the data.
 */
export async function readChartGlyphs(
  fontstack: string,
  range: string,
): Promise<ArrayBuffer> {
  const { value, failure } = await safeInvokeDetailed<ArrayBuffer | null>(
    "read_chart_glyphs",
    { fontstack, range },
    null,
  );
  if (failure) {
    logError(`[chart] read_chart_glyphs ${fontstack}/${range} failed: ${failure}`);
    throw new Error(failure);
  }
  return value ?? new ArrayBuffer(0);
}

/**
 * Subscribes to `chart:changed`, so a window showing one archive learns about a swap made in another.
 *
 * Same contract as `safeListen`: outside the Tauri main frame the handler never fires and a no-op
 * unlisten is returned.
 */
export async function onChartChanged(handler: (status: ChartStatus) => void): Promise<() => void> {
  return safeListen<ChartStatus>(
    CHART_EVENT,
    (event) => handler(event.payload),
    (message) => logError(`[chart] chart:changed subscription failed: ${message}`),
  );
}

/* -------------------------------------------------------- chart catalog -- */
/* The catalog's guarded door (Rules 1, 2, 11): every call goes over `safeInvokeDetailed`, never
   throws, and logs its outcome.  The catalog is local — importing a manifest is the only path in. */

/** The filtered catalog view, joined against the inventory. */
export async function getChartCatalog(
  filter: ChartCatalogFilter,
  staleAfterDays: number,
): Promise<DetailedInvoke<ChartCatalogView | null>> {
  if (!isTauriRuntime()) return { value: null, failure: OFFLINE_REASON };
  const result = await safeInvokeDetailed<ChartCatalogView | null>(
    "get_chart_catalog",
    { filter, staleAfterDays },
    null,
  );
  if (result.failure) logError(`[chart] get_chart_catalog failed: ${result.failure}`);
  return result;
}

/** Imports (replaces) the local-file catalog from a manifest path the native picker returned. */
export async function importChartCatalog(path: string): Promise<DetailedInvoke<ChartCatalogSummary | null>> {
  if (!isTauriRuntime()) return { value: null, failure: OFFLINE_REASON };
  const result = await safeInvokeDetailed<ChartCatalogSummary | null>(
    "import_chart_catalog",
    { path },
    null,
  );
  if (result.failure) logError(`[chart] import_chart_catalog failed: ${result.failure}`);
  else if (result.value) {
    logInfo(`[chart] catalog ${result.value.catalog_id} imported — ${result.value.entry_count} entry(ies)`);
  }
  return result;
}

/**
 * Refreshes one catalog source from its adapter feed (e.g. NOAA ENC) — an explicit operator
 * action; nothing refreshes on a timer.  Rust fetches, validates and replaces only that source's
 * rows in one transaction.
 */
export async function refreshChartCatalogSource(
  sourceId: string,
): Promise<DetailedInvoke<ChartCatalogSummary | null>> {
  if (!isTauriRuntime()) return { value: null, failure: OFFLINE_REASON };
  const result = await safeInvokeDetailed<ChartCatalogSummary | null>(
    "refresh_chart_catalog_source",
    { sourceId },
    null,
  );
  if (result.failure) logError(`[chart] refresh_chart_catalog_source(${sourceId}) failed: ${result.failure}`);
  else if (result.value) {
    logInfo(
      `[chart] catalog source ${result.value.source_id} refreshed — ${result.value.entry_count} entry(ies)`,
    );
  }
  return result;
}

/** The dry-run summary for a selection — reads only. */
export async function previewChartCatalogInstall(
  entryIds: string[],
): Promise<DetailedInvoke<ChartInstallPlan | null>> {
  if (!isTauriRuntime()) return { value: null, failure: OFFLINE_REASON };
  const result = await safeInvokeDetailed<ChartInstallPlan | null>(
    "preview_chart_catalog_install",
    { entryIds },
    null,
  );
  if (result.failure) logError(`[chart] preview_chart_catalog_install failed: ${result.failure}`);
  return result;
}

/**
 * Installs the selected catalog entries; Rust broadcasts `chart:changed` when anything installed
 * and emits `chart:download-progress` samples tagged with `jobId` while the job runs.
 */
export async function installChartCatalogEntries(
  entryIds: string[],
  jobId: string,
): Promise<DetailedInvoke<ChartInstallOutcome | null>> {
  if (!isTauriRuntime()) return { value: null, failure: OFFLINE_REASON };
  const result = await safeInvokeDetailed<ChartInstallOutcome | null>(
    "install_chart_catalog_entries",
    { entryIds, jobId },
    null,
  );
  if (result.failure) logError(`[chart] install_chart_catalog_entries failed: ${result.failure}`);
  else if (result.value) {
    logInfo(
      `[chart] catalog install: ${result.value.installed.length} installed, ${result.value.skipped.length} skipped, ${result.value.pending_conversion.length} pending conversion, ${result.value.cancelled.length} cancelled, ${result.value.failed.length} failed`,
    );
  }
  return result;
}

/** Requests cancellation of the running install job; resolves whether the job was active. */
export async function cancelChartInstall(jobId: string): Promise<DetailedInvoke<boolean>> {
  if (!isTauriRuntime()) return { value: false, failure: OFFLINE_REASON };
  const result = await safeInvokeDetailed<boolean>("cancel_chart_install", { jobId }, false);
  if (result.failure) logError(`[chart] cancel_chart_install failed: ${result.failure}`);
  else logInfo(`[chart] cancel_chart_install(${jobId}) → ${result.value}`);
  return result;
}

/**
 * Subscribes to `chart:download-progress`.  Same guarded contract as `safeListen`: outside the
 * Tauri main frame the handler never fires and a no-op unlisten is returned.
 */
export async function onChartDownloadProgress(
  handler: (progress: ChartDownloadProgress) => void,
): Promise<() => void> {
  return safeListen<ChartDownloadProgress>(
    CHART_DOWNLOAD_EVENT,
    (event) => handler(event.payload),
    (message) => logError(`[chart] chart:download-progress subscription failed: ${message}`),
  );
}

/* ------------------------------------------------------- chart conversion -- */
/* Backend-driven ENC bundle conversion (`src-tauri/src/chart_convert.rs`).  Events are scoped by
   `job_id`; the caller ignores records from other jobs. */

/** Rust's conversion progress/line/exit/receipt broadcast. */
export const CHART_CONVERSION_EVENT = "chart:conversion-progress";

/** Runs the chart pipeline converter for the selected downloaded bundles. */
export async function convertChartBundles(
  entryIds: string[],
  jobId: string,
): Promise<DetailedInvoke<ChartConversionOutcome | null>> {
  if (!isTauriRuntime()) return { value: null, failure: OFFLINE_REASON };
  const result = await safeInvokeDetailed<ChartConversionOutcome | null>(
    "convert_chart_bundles",
    { entryIds, jobId },
    null,
  );
  if (result.failure) logError(`[chart] convert_chart_bundles failed: ${result.failure}`);
  else if (result.value) {
    logInfo(
      `[chart] conversion ${jobId}: ${result.value.converted.length} converted, ${result.value.failed.length} failed, ${result.value.cancelled.length} cancelled`,
    );
  }
  return result;
}

/** Requests cancellation of the running conversion job. */
export async function cancelChartConversion(jobId: string): Promise<DetailedInvoke<boolean>> {
  if (!isTauriRuntime()) return { value: false, failure: OFFLINE_REASON };
  const result = await safeInvokeDetailed<boolean>("cancel_chart_conversion", { jobId }, false);
  if (result.failure) logError(`[chart] cancel_chart_conversion failed: ${result.failure}`);
  else logInfo(`[chart] cancel_chart_conversion(${jobId}) → ${result.value}`);
  return result;
}

/** Subscribes to `chart:conversion-progress` (job-scoped; the caller filters by `job_id`). */
export async function onChartConversionProgress(
  handler: (progress: ChartConversionProgress) => void,
): Promise<() => void> {
  return safeListen<ChartConversionProgress>(
    CHART_CONVERSION_EVENT,
    (event) => handler(event.payload),
    (message) => logError(`[chart] chart:conversion-progress subscription failed: ${message}`),
  );
}

/* --------------------------------------------------------- pipeline flush -- */
/* The in-app flush (`src-tauri/src/chart_pipeline.rs`): cancel the queue through the existing
   teardown, then sweep only what the scope names.  Installed archives and receipts are never a
   target — the backend reports how many it verified in place. */

/**
 * Flushes the chart pipeline.  `queue_and_staging` cancels every in-flight job and sweeps
 * `.staging/convert-*`; `source_bundles` purges the bundles `entryIds` names; `full_reset` sweeps
 * both trees and is refused by the backend unless `confirm` is true.
 */
export async function flushChartPipeline(
  scope: ChartPipelineFlushScope,
  entryIds: string[] = [],
  confirm = false,
): Promise<DetailedInvoke<ChartPipelineFlush | null>> {
  if (!isTauriRuntime()) return { value: null, failure: OFFLINE_REASON };
  const result = await safeInvokeDetailed<ChartPipelineFlush | null>(
    "flush_chart_pipeline",
    { scope, entryIds, confirm },
    null,
  );
  if (result.failure) logError(`[chart] flush_chart_pipeline(${scope}) failed: ${result.failure}`);
  else if (result.value) {
    logInfo(
      `[chart] pipeline flush ${scope}: ${result.value.cancelled_jobs} job(s) cancelled, ${result.value.removed_dirs} folder(s) / ${result.value.removed_files} file(s) removed, ${result.value.bytes_reclaimed} byte(s) reclaimed, ${result.value.skipped_installed} installed archive(s) left in place, ${result.value.errors.length} error(s)`,
    );
  }
  return result;
}

/**
 * Releases one cell from the Plan B holding pen: its recorded verdict is removed so the pipeline
 * planner offers it again.  Nothing on disk is touched — installed `.pmtiles` files and converted
 * receipts are never candidates.
 */
export async function releaseChartConversionHold(
  entryId: string,
): Promise<DetailedInvoke<boolean>> {
  if (!isTauriRuntime()) return { value: false, failure: OFFLINE_REASON };
  const result = await safeInvokeDetailed<boolean>(
    "release_chart_conversion_hold",
    { entryId },
    false,
  );
  if (result.failure) logError(`[chart] release_chart_conversion_hold failed: ${result.failure}`);
  else logInfo(`[chart] Plan B release for ${entryId} → ${result.value}`);
  return result;
}

/**
 * Diagnoses a hung S-57 conversion: the backend probes the base `.000` alone (updates ignored),
 * then each update prefix, records the verdict keyed by the catalog revision and answers one result
 * per entry.  It runs as a job so `cancelChartConversion` can stop it, and emits the same
 * `chart:conversion-progress` events the conversion does.
 */
export async function bisectChartConversion(
  entryIds: string[],
  jobId: string,
): Promise<DetailedInvoke<ChartBisectResult[] | null>> {
  if (!isTauriRuntime()) return { value: null, failure: OFFLINE_REASON };
  const result = await safeInvokeDetailed<ChartBisectResult[] | null>(
    "bisect_chart_conversion",
    { entryIds, jobId },
    null,
  );
  if (result.failure) logError(`[chart] bisect_chart_conversion failed: ${result.failure}`);
  else if (result.value) {
    logInfo(
      `[chart] bisect ${jobId}: ${result.value
        .map((item) => `${item.entry_id}=${item.state}`)
        .join(", ") || "no entries"}`,
    );
  }
  return result;
}

/** Switches the active archive to an installed one by id — never a path. */
export async function activateInstalledChart(
  archiveId: string,
): Promise<DetailedInvoke<ChartArchiveInfo | null>> {
  if (!isTauriRuntime()) return { value: null, failure: OFFLINE_REASON };
  const result = await safeInvokeDetailed<ChartArchiveInfo | null>(
    "activate_installed_chart",
    { archiveId },
    null,
  );
  if (result.failure) logError(`[chart] activate_installed_chart failed: ${result.failure}`);
  else if (result.value) logInfo(`[chart] activated installed archive ${result.value.archive_id}`);
  return result;
}

/**
 * Reads a dropped or picked specialty overlay file and says whether it is an installable
 * BOEM / USACE archive — `sniff_specialty_archive`, read-only (nothing is written).
 * `kind` is the operator's explicit choice (`null` = detect from the file); it can only agree
 * with the file or refuse the contradiction.
 */
export async function sniffSpecialtyArchive(
  path: string,
  kind: string | null = null,
): Promise<DetailedInvoke<SpecialtySniff | null>> {
  if (!isTauriRuntime()) return { value: null, failure: OFFLINE_REASON };
  const result = await safeInvokeDetailed<SpecialtySniff | null>(
    "sniff_specialty_archive",
    { path, kind },
    null,
  );
  if (result.failure) logError(`[chart] sniff_specialty_archive failed: ${result.failure}`);
  return result;
}

/**
 * Ingests one baked specialty overlay archive — `ingest_specialty_archive`: sniff, stage under
 * the charts staging tree, verify the staged copy and commit it as an INACTIVE overlay inventory
 * row plus its receipt.  A refusal is a value (`status = "refused"`), never a thrown error.
 */
export async function ingestSpecialtyArchive(
  path: string,
  kind: string | null = null,
): Promise<DetailedInvoke<SpecialtyIngestOutcome | null>> {
  if (!isTauriRuntime()) return { value: null, failure: OFFLINE_REASON };
  const result = await safeInvokeDetailed<SpecialtyIngestOutcome | null>(
    "ingest_specialty_archive",
    { path, kind },
    null,
  );
  if (result.failure) logError(`[chart] ingest_specialty_archive failed: ${result.failure}`);
  else if (result.value && result.value.status !== "refused") {
    logInfo(`[chart] specialty ingest ${result.value.status}: ${result.value.kind} ${result.value.archive_id}`);
  }
  return result;
}
