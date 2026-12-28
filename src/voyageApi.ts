/**
 * The voyage dossier on the front end: the guarded door to the Rust `voyage_*` commands (V013).
 *
 * Nothing here persists anything and nothing here decides what a voyage is: the rows live in
 * SQLite behind `src-tauri/src/voyage.rs`, every write is validated and stamped in Rust and
 * answers with the rows read back, and every call travels over the guarded bridge (`src/ipc.ts`)
 * — a raw bridge call never appears in a view (Rules 1/2/11).  A failure is reported through
 * `failure` and recorded with `logError`: "no voyages yet" (an empty list) and "the database
 * could not be reached" (a failure) are different facts and the caller must be able to tell them
 * apart.
 *
 * Pure derivation (leg maths, validation, GeoJSON) stays in `src/route.ts` / `src/voyage.ts`; this
 * module is the side-effectful half only.  Route rows travel through `src/routeApi.ts`.
 */
import { safeInvokeDetailed, type DetailedInvoke } from "./ipc";
import { logError } from "./logging";
import type {
  RouteDraft,
  RouteVoyageFork,
  RouteWaypointInput,
  Voyage,
  VoyageCopyResult,
  VoyageDetail,
  VoyageDraft,
  VoyageSummary,
} from "./types";

/** One call's outcome: the value (or `null`) plus why it could not be obtained. */
async function call<T>(
  cmd: string,
  args: Record<string, unknown>,
): Promise<DetailedInvoke<T | null>> {
  const { value, failure } = await safeInvokeDetailed<T | null>(cmd, args, null);
  if (failure) logError(`[voyage] ${cmd} failed: ${failure}`);
  return { value, failure };
}

/** The stored voyages, newest-touched first (with each route's name). */
export async function loadVoyageList(): Promise<DetailedInvoke<VoyageSummary[] | null>> {
  return call<VoyageSummary[]>("voyage_list", {});
}

/** One voyage with its route's name and the route's current fingerprint; `null` = unknown id. */
export async function loadVoyage(id: number): Promise<DetailedInvoke<VoyageDetail | null>> {
  return call<VoyageDetail>("voyage_get", { id });
}

/** Creates a voyage from a route's draft and answers with the row Rust stored. */
export async function createVoyage(draft: VoyageDraft): Promise<DetailedInvoke<Voyage | null>> {
  return call<Voyage>("voyage_create", { draft });
}

/** Overwrites an open voyage's editable fields; an archived voyage is refused (frozen). */
export async function updateVoyage(
  id: number,
  draft: VoyageDraft,
): Promise<DetailedInvoke<Voyage | null>> {
  return call<Voyage>("voyage_update", { id, draft });
}

/** Deletes a voyage row (a baked audit PDF stays on disk); `false` when the id was already gone. */
export async function deleteVoyage(id: number): Promise<DetailedInvoke<boolean | null>> {
  return call<boolean>("voyage_delete", { id });
}

/** Accepts the route's current fingerprint (the route-changed notice's "Accept changes"). */
export async function acknowledgeVoyageRoute(
  id: number,
): Promise<DetailedInvoke<Voyage | null>> {
  return call<Voyage>("voyage_acknowledge_route", { id });
}

/** Closes a voyage: bakes its audit PDF into the data root and archives the row. */
export async function closeVoyage(id: number): Promise<DetailedInvoke<Voyage | null>> {
  return call<Voyage>("close_voyage", { id });
}

/** Opens a voyage's baked audit PDF with the OS handler (the id, never a path — Rule 11 §5). */
export async function openVoyageAuditPdf(id: number): Promise<DetailedInvoke<null>> {
  return call<null>("voyage_open_audit_pdf", { id });
}

/** Keeps a stale voyage open: stamps its stale acknowledgement so the scan stops flagging it. */
export async function acknowledgeVoyageStale(id: number): Promise<DetailedInvoke<Voyage | null>> {
  return call<Voyage>("voyage_stale_ack", { id });
}

/**
 * Copy Voyage: persists the copy first, then closes/archives the original and records the
 * supersession link.  `voyageId` is camelCase — `voyage_fork_route` declares `rename_all`.
 */
export async function forkRouteForVoyage(
  voyageId: number | null,
  draft: RouteDraft,
  waypoints: ReadonlyArray<RouteWaypointInput>,
): Promise<DetailedInvoke<RouteVoyageFork | null>> {
  return call<RouteVoyageFork>("voyage_fork_route", { voyageId, draft, waypoints });
}

/** Copy Voyage — the copy is persisted before the original is closed and superseded. */
export async function copyVoyage(id: number): Promise<DetailedInvoke<VoyageCopyResult | null>> {
  return call<VoyageCopyResult>("voyage_copy", { id });
}
