/**
 * routeExportApi.ts — the guarded door to the route-export commands (Rules 1 and 2).
 *
 * Nothing here composes a cell, an element, a path or a file: the CSV is serialised and written by
 * `src-tauri/src/route_export.rs`, the GPX document by `src-tauri/src/route_export_gpx.rs` and the
 * KML document by `src-tauri/src/route_export_kml.rs`, and the operator chooses the destination in
 * the native save dialog each command opens.  Every format answers with the same shape — the
 * absolute path Rust wrote plus its measurements — which the export dialog reports; a cancelled
 * dialog answers `null` with no failure — a dismissive click is not an error (the same contract
 * `pickDirectory` keeps).
 *
 * `detectGoogleEarth` / `openInGoogleEarth` are the KML export's prompt seam: a probe of the
 * standard install locations, and an opt-in launch that hands a validated placemark document over
 * as one process argument (`src-tauri/src/google_earth.rs`).  The export dialog calls the probe
 * after a KML file is written so it can offer the action — the launch runs only when the operator
 * presses that button, never on its own.
 */
import { safeInvokeDetailed, type DetailedInvoke } from "./ipc";
import { logError } from "./logging";
import type { RouteExportOutcome } from "./types";
import type { RouteCsvExportSpec, RouteGpxExportSpec, RouteKmlExportSpec } from "./routeExport";

/** One call's outcome: the value (or `null`) plus why it could not be obtained. */
async function call<T>(
  cmd: string,
  args: Record<string, unknown>,
): Promise<DetailedInvoke<T | null>> {
  const { value, failure } = await safeInvokeDetailed<T | null>(cmd, args, null);
  if (failure) logError(`[routeExport] ${cmd} failed: ${failure}`);
  return { value, failure };
}

/**
 * Exports the route as a CSV file, through the native save dialog.
 *
 * `value` is `null` when the operator cancelled the dialog (and `failure` is unset); a refusal —
 * a folder that could not be written, a session with no Tauri bridge — arrives as `failure`, so
 * the dialog renders a reason instead of an empty path.
 */
export async function exportRouteCsv(
  spec: RouteCsvExportSpec,
): Promise<DetailedInvoke<RouteExportOutcome | null>> {
  return call<RouteExportOutcome>("export_route_csv", { spec });
}

/**
 * Exports the route as a GPX 1.1 file, through the native save dialog.
 *
 * The same contract as `exportRouteCsv`: `value` is `null` when the operator cancelled the dialog
 * (and `failure` is unset), and a refusal — a waypoint with no usable position, a folder that
 * could not be written, a session with no Tauri bridge — arrives as `failure`.
 */
export async function exportRouteGpx(
  spec: RouteGpxExportSpec,
): Promise<DetailedInvoke<RouteExportOutcome | null>> {
  return call<RouteExportOutcome>("export_route_gpx", { spec });
}

/**
 * Exports the route as a KML 2.2 file, through the native save dialog.
 *
 * The same contract as `exportRouteCsv` / `exportRouteGpx`: `value` is `null` when the dialog was
 * cancelled, and a refusal — a waypoint with no usable position, a folder that could not be
 * written, a session with no Tauri bridge — arrives as `failure`.  Nothing is launched here; the
 * dialog offers `openInGoogleEarth` as an opt-in action beside the saved confirmation.
 */
export async function exportRouteKml(
  spec: RouteKmlExportSpec,
): Promise<DetailedInvoke<RouteExportOutcome | null>> {
  return call<RouteExportOutcome>("export_route_kml", { spec });
}

/** Where Google Earth is installed, or `null` when the probe finds nothing.  Never launches. */
export async function detectGoogleEarth(): Promise<DetailedInvoke<string | null>> {
  return call<string>("detect_google_earth", {});
}

/**
 * Opens a `.kml` / `.kmz` document in Google Earth — only on the operator's explicit request.
 * Answers with the executable Rust launched; a refusal names the reason.
 */
export async function openInGoogleEarth(path: string): Promise<DetailedInvoke<string | null>> {
  return call<string>("open_in_google_earth", { path });
}
