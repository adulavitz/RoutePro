/**
 * routeCheckApi.ts — the guarded door to the Route Check commands (Rules 1 and 2).
 *
 * Nothing here evaluates a rule or touches a statement: the rules live in
 * `src-tauri/src/route_check_rules.rs`, the snapshot / acks / settings in `route_check.rs` (V017),
 * and every call goes through `safeInvokeDetailed` — no view ever reaches a raw bridge call.
 *
 * Every command answers with the same `RouteCheckState` (the stored scan with its acknowledgements
 * joined, plus the current settings), so the panel renders one object and adopts what Rust stored.
 * A failure arrives in `failure` and is recorded with `logError`.
 */
import { safeInvokeDetailed, type DetailedInvoke } from "./ipc";
import { logError, logInfo } from "./logging";
import type {
  RouteCheckCategories,
  RouteCheckSettings,
  RouteCheckState,
} from "./types";

/** One call's outcome: the value (or `null`) plus why it could not be obtained. */
async function call<T>(
  cmd: string,
  args: Record<string, unknown>,
): Promise<DetailedInvoke<T | null>> {
  const { value, failure } = await safeInvokeDetailed<T | null>(cmd, args, null);
  if (failure) logError(`[routeCheck] ${cmd} failed: ${failure}`);
  return { value, failure };
}

/** The stored check result (when one exists) and the settings for one route. */
export async function loadRouteCheck(
  routeId: number,
): Promise<DetailedInvoke<RouteCheckState | null>> {
  return call<RouteCheckState>("route_check_get", { routeId });
}

/**
 * Runs the Phase 4a check (geometry & voyage parameters) and answers with the persisted snapshot.
 *
 * `safetyContourM` is the operator's S-52 safety contour (Charts → Depths & Bathymetry); Rust
 * bounds it and records it as a criterion.  A scan replaces the snapshot and prunes the stale
 * acknowledgements in one transaction — `counts.cleared_acks` reports how many.
 */
export async function runRouteCheck(
  routeId: number,
  safetyContourM: number,
): Promise<DetailedInvoke<RouteCheckState | null>> {
  const result = await call<RouteCheckState>("route_check_run", { routeId, safetyContourM });
  if (result.value?.scan) {
    const counts = result.value.scan.counts;
    logInfo(
      `[routeCheck] route ${routeId} scanned — ${counts.total} finding(s), ${counts.cleared_acks} acknowledgement(s) cleared`,
    );
  }
  return result;
}

/**
 * Runs the Phase 4b chart-backed screen (depths, contours and hazards) on top of the 4a check and
 * answers with the persisted snapshot.
 *
 * Rust reads the active archive's snapshot and its tiles inside `spawn_blocking` — the WebView
 * never touches a tile or a path (Rules 1/6).  The scan replaces the snapshot and prunes the stale
 * acknowledgements in one transaction, so a resolved chart finding loses its ack with it.
 */
export async function runRouteCheckChart(
  routeId: number,
  safetyContourM: number,
): Promise<DetailedInvoke<RouteCheckState | null>> {
  const result = await call<RouteCheckState>("route_check_run_chart", { routeId, safetyContourM });
  if (result.value?.scan) {
    const scan = result.value.scan;
    logInfo(
      `[routeCheck] route ${routeId} chart scan — ${scan.counts.total} finding(s), archive "${scan.archive_id}", ${scan.counts.cleared_acks} acknowledgement(s) cleared`,
    );
  }
  return result;
}

/** Acknowledges one finding of the current scan, with an optional note (≤ 500 characters). */
export async function acknowledgeRouteCheckFinding(
  routeId: number,
  key: string,
  note: string,
): Promise<DetailedInvoke<RouteCheckState | null>> {
  return call<RouteCheckState>("route_check_ack", { routeId, key, note });
}

/** Removes one acknowledgement by key (idempotent). */
export async function unacknowledgeRouteCheckFinding(
  routeId: number,
  key: string,
): Promise<DetailedInvoke<RouteCheckState | null>> {
  return call<RouteCheckState>("route_check_unack", { routeId, key });
}

/** The check's settings singleton (minimum UKC and the corridor XTD fallback). */
export async function loadRouteCheckSettings(): Promise<DetailedInvoke<RouteCheckSettings | null>> {
  return call<RouteCheckSettings>("route_check_get_settings", {});
}

/** Validates and saves the two criteria and the six category toggles, and answers with the row Rust
 * stored.  Toggling a category also changes the chart fingerprint, so any stored 4b chart screen
 * reads stale on the next load / 4a rescan. */
export async function saveRouteCheckSettings(
  minUkcM: number,
  defaultXtdNm: number,
  categories: RouteCheckCategories,
): Promise<DetailedInvoke<RouteCheckSettings | null>> {
  return call<RouteCheckSettings>("route_check_save_settings", {
    minUkcM,
    defaultXtdNm,
    categories,
  });
}
