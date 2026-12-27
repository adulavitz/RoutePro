/**
 * The voyage plan on the front end: the guarded door to the Rust `voyage_*` commands (V011/V012).
 *
 * Nothing here persists anything and nothing here decides what a voyage is: the rows live in SQLite
 * behind `src-tauri/src/voyage.rs`, every write is validated and stamped in Rust and answers with
 * the rows read back, and every call travels over the guarded bridge (`src/ipc.ts`) — a raw
 * bridge call never appears in a view (Rules 1/2/11).  A failure is reported through `failure` and
 * recorded with `logError`: "no voyages yet" (an empty list) and "the database could not be
 * reached" (a failure) are different facts and the caller must be able to tell them apart.
 *
 * Pure derivation (leg maths, validation, GeoJSON, override reset) stays in `src/voyage.ts`; this
 * module is the side-effectful half only.
 */
import { safeInvokeDetailed, type DetailedInvoke } from "./ipc";
import { logError } from "./logging";
import type {
  Voyage,
  VoyageDetail,
  VoyageDraft,
  VoyageSummary,
  VoyageWaypoint,
  VoyageWaypointInput,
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

/** The stored voyages, newest-touched first (with measured waypoint counts). */
export async function loadVoyageList(): Promise<DetailedInvoke<VoyageSummary[] | null>> {
  return call<VoyageSummary[]>("voyage_list", {});
}

/** One voyage with its ordered waypoints; `null` (no failure) means no such voyage. */
export async function loadVoyage(id: number): Promise<DetailedInvoke<VoyageDetail | null>> {
  return call<VoyageDetail>("voyage_get", { id });
}

/** Creates a voyage from its draft and answers with the row Rust stored. */
export async function createVoyage(draft: VoyageDraft): Promise<DetailedInvoke<Voyage | null>> {
  return call<Voyage>("voyage_create", { draft });
}

/** Overwrites a voyage's editable fields; the refusal names a missing id or the field. */
export async function updateVoyage(
  id: number,
  draft: VoyageDraft,
): Promise<DetailedInvoke<Voyage | null>> {
  return call<Voyage>("voyage_update", { id, draft });
}

/** Deletes a voyage (its waypoints cascade); `false` when the id was already gone. */
export async function deleteVoyage(id: number): Promise<DetailedInvoke<boolean | null>> {
  return call<boolean>("voyage_delete", { id });
}

/**
 * Replaces a voyage's whole waypoint list atomically (the only waypoint write path) and answers
 * with the stored list.  `voyageId` is camelCase on purpose: the Rust command declares
 * `rename_all = "camelCase"` for its multi-word argument.
 */
export async function replaceVoyageWaypoints(
  voyageId: number,
  waypoints: ReadonlyArray<VoyageWaypointInput>,
): Promise<DetailedInvoke<VoyageWaypoint[] | null>> {
  return call<VoyageWaypoint[]>("voyage_waypoints_replace", { voyageId, waypoints });
}
