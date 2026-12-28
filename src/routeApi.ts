/**
 * The route on the front end: the guarded door to the Rust `route_*` commands (V013).
 *
 * Nothing here persists anything and nothing here decides what a route is: the rows live in
 * SQLite behind `src-tauri/src/route.rs`, every write is validated and stamped in Rust and
 * answers with the rows read back, and every call travels over the guarded bridge (`src/ipc.ts`)
 * — a raw bridge call never appears in a view (Rules 1/2/11).  A failure is reported through
 * `failure` and recorded with `logError`: "no routes yet" (an empty list) and "the database could
 * not be reached" (a failure) are different facts and the caller must be able to tell them apart.
 *
 * Pure derivation (leg maths, validation, GeoJSON, fingerprint, gates) stays in `src/route.ts`;
 * this module is the side-effectful half only.  Voyage dossiers travel through `src/voyageApi.ts`.
 */
import { safeInvokeDetailed, type DetailedInvoke } from "./ipc";
import { logError } from "./logging";
import type {
  Route,
  RouteDetail,
  RouteDraft,
  RouteSummary,
  RouteVoyageUsage,
  RouteWaypoint,
  RouteWaypointInput,
} from "./types";

/** One call's outcome: the value (or `null`) plus why it could not be obtained. */
async function call<T>(
  cmd: string,
  args: Record<string, unknown>,
): Promise<DetailedInvoke<T | null>> {
  const { value, failure } = await safeInvokeDetailed<T | null>(cmd, args, null);
  if (failure) logError(`[route] ${cmd} failed: ${failure}`);
  return { value, failure };
}

/** The stored routes, newest-touched first (with measured waypoint counts). */
export async function loadRouteList(): Promise<DetailedInvoke<RouteSummary[] | null>> {
  return call<RouteSummary[]>("route_list", {});
}

/** One route with its ordered waypoints; `null` (no failure) means no such route. */
export async function loadRoute(id: number): Promise<DetailedInvoke<RouteDetail | null>> {
  return call<RouteDetail>("route_get", { id });
}

/** Creates a route from its draft and answers with the row Rust stored. */
export async function createRoute(draft: RouteDraft): Promise<DetailedInvoke<Route | null>> {
  return call<Route>("route_create", { draft });
}

/** Overwrites a route's editable fields; the refusal names a missing id or the field. */
export async function updateRoute(
  id: number,
  draft: RouteDraft,
): Promise<DetailedInvoke<Route | null>> {
  return call<Route>("route_update", { id, draft });
}

/** Deletes a route (its waypoints cascade); refused while a voyage still uses it. */
export async function deleteRoute(id: number): Promise<DetailedInvoke<boolean | null>> {
  return call<boolean>("route_delete", { id });
}

/** Duplicates a route (header + ordered waypoints) as a new working route. */
export async function duplicateRoute(id: number): Promise<DetailedInvoke<Route | null>> {
  return call<Route>("route_duplicate", { id });
}

/**
 * Replaces a route's whole waypoint list atomically (the only waypoint write path) and answers
 * with the stored list.  `routeId` is camelCase on purpose: the Rust command declares
 * `rename_all = "camelCase"` for its multi-word argument.
 */
export async function replaceRouteWaypoints(
  routeId: number,
  waypoints: ReadonlyArray<RouteWaypointInput>,
): Promise<DetailedInvoke<RouteWaypoint[] | null>> {
  return call<RouteWaypoint[]>("route_waypoints_replace", { routeId, waypoints });
}

/**
 * Creates a route together with its ordered waypoint list in one transaction (Reverse Route and a
 * fork without a bound voyage) and answers with the stored route.
 */
export async function createRouteWithWaypoints(
  draft: RouteDraft,
  waypoints: ReadonlyArray<RouteWaypointInput>,
): Promise<DetailedInvoke<Route | null>> {
  return call<Route>("route_create_with_waypoints", { draft, waypoints });
}

/**
 * How many voyages reference a route, split open / archived — the measured read behind the
 * shared-route prompt and the delete refusal.
 */
export async function loadRouteVoyageUsage(
  routeId: number,
): Promise<DetailedInvoke<RouteVoyageUsage | null>> {
  return call<RouteVoyageUsage>("route_voyage_usage", { routeId });
}
