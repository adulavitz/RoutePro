/**
 * voyage.ts — the voyage dossier's form-side contract (V013), plus the names the earlier
 * Voyage-Plan slices imported from here.
 *
 * A voyage is the operational BRM dossier created FROM a route: it references the route, carries
 * the passage data (ETD/ETA, time zones, expected drafts, notes) and remembers the route
 * fingerprint it was created on.  Everything geometric lives in `src/route.ts` — leg maths,
 * waypoint validation, the `routepro-voyage` overlay builder and the fingerprint — and this
 * module re-exports those under the names the drawer and the overlay already import, so a
 * waypoint rule can never become two implementations.  The Rust contract is
 * `src-tauri/src/voyage.rs`.
 *
 * Pure: no DOM, no MapLibre, no clock, no logging, no `Math.random` — listed in `check:display`'s
 * `pureFiles` sweep.
 */
import type { VoyageDraft, VoyageStatus } from "./types.ts";
import {
  ROUTE_MAX_CLEARANCE_NM,
  ROUTE_MAX_DRAFT_M,
  ROUTE_MAX_FIELD_CHARS,
  ROUTE_MAX_NOTES_CHARS,
  ROUTE_MAX_PLANNED_EPOCH_SECS,
  ROUTE_MAX_SPEED_KN,
  ROUTE_MAX_SYMBOL_CHARS,
  ROUTE_MAX_TZ_CHARS,
  ROUTE_MAX_WAYPOINTS,
  ROUTE_CALC_METHODS,
  routeFeatureCollection,
  routeLegs,
  validateRouteWaypoints,
  type RouteFeature,
  type RouteFeatureCollection,
  type RouteFeatureKind,
  type RouteFeatureProperties,
  type RouteLeg,
  type RouteLineGeometry,
  type RouteLineProperties,
  type RoutePlan,
  type RoutePointGeometry,
  type RouteWaypointProperties,
  type RouteWaypoint,
  type RouteWaypointInput,
} from "./route.ts";

export type {
  Route,
  RouteDetail,
  RouteDraft,
  RouteSummary,
  RouteWaypoint,
  RouteWaypointInput,
  Voyage,
  VoyageCalcMethod,
  VoyageDetail,
  VoyageDraft,
  VoyageStatus,
  VoyageSummary,
} from "./types.ts";

/** The GeoJSON source id of the route overlay — tool chrome, excluded from the display plan. */
export const VOYAGE_SOURCE_ID = "routepro-voyage";

/** The status vocabulary — mirrors the schema CHECK and `VoyageStatus`. */
export const VOYAGE_STATUSES: readonly VoyageStatus[] = ["draft", "active", "archived"];

/** Leg-calculation vocabulary — mirrors `CALC_METHODS` in `src-tauri/src/route.rs`. */
export const VOYAGE_CALC_METHODS = ROUTE_CALC_METHODS;

/** Bounds — the mirror of the constants in `src-tauri/src/route.rs` / `voyage.rs`. */
export const VOYAGE_MAX_FIELD_CHARS = ROUTE_MAX_FIELD_CHARS;
export const VOYAGE_MAX_NOTES_CHARS = ROUTE_MAX_NOTES_CHARS;
export const VOYAGE_MAX_SPEED_KN = ROUTE_MAX_SPEED_KN;
export const VOYAGE_MAX_CLEARANCE_NM = ROUTE_MAX_CLEARANCE_NM;
export const VOYAGE_MAX_WAYPOINTS = ROUTE_MAX_WAYPOINTS;
export const VOYAGE_MAX_PLANNED_EPOCH_SECS = ROUTE_MAX_PLANNED_EPOCH_SECS;
export const VOYAGE_MAX_TZ_CHARS = ROUTE_MAX_TZ_CHARS;
export const VOYAGE_MAX_SYMBOL_CHARS = ROUTE_MAX_SYMBOL_CHARS;
export const VOYAGE_MAX_DRAFT_M = ROUTE_MAX_DRAFT_M;

/** The earlier names of the route geometry — one implementation in `src/route.ts`. */
export type VoyageLeg = RouteLeg;
export type VoyagePlan = RoutePlan;
export type VoyageFeatureKind = RouteFeatureKind;
export type VoyageRouteProperties = RouteLineProperties;
export type VoyageWaypointProperties = RouteWaypointProperties;
export type VoyageFeatureProperties = RouteFeatureProperties;
export type VoyageLineGeometry = RouteLineGeometry;
export type VoyagePointGeometry = RoutePointGeometry;
export type VoyageFeature = RouteFeature;
export type VoyageFeatureCollection = RouteFeatureCollection;
export type VoyageWaypoint = RouteWaypoint;
export type VoyageWaypointInput = RouteWaypointInput;

export const voyageLegs = routeLegs;
export const voyageFeatureCollection = routeFeatureCollection;
export const validateVoyageWaypoints = validateRouteWaypoints;
export {
  formatRouteCourse as formatVoyageCourse,
  formatRouteDistance as formatVoyageDistance,
  formatRouteElapsed as formatVoyageElapsed,
  resetWaypointOverrides,
  resolveCalcMethod,
  waypointHasOverride,
  waypointInputFromRecord,
} from "./route.ts";

/** The IANA identifier shape — empty ("not stated") or letters/digits/`_ + - /` up to 64 chars. */
const TIME_ZONE_CHARACTERS = /^[A-Za-z0-9_+\-/]*$/;

/**
 * Field-named refusals for a voyage dossier draft — the form-side mirror of
 * `VoyageDraft::normalized()` in `src-tauri/src/voyage.rs`.  An empty array means the draft may
 * be sent; Rust stays authoritative and repeats every rule on the way in.
 */
export function validateVoyageDraft(draft: VoyageDraft): string[] {
  const errors: string[] = [];

  if (draft.route_id <= 0) {
    errors.push("a voyage needs a route — pick one from Routes");
  }
  const name = draft.name.trim();
  if (name.length === 0) {
    errors.push("a voyage name is required");
  } else if ([...name].length > VOYAGE_MAX_FIELD_CHARS) {
    errors.push(
      `the voyage name is ${[...name].length} characters; the limit is ${VOYAGE_MAX_FIELD_CHARS}`,
    );
  }
  for (const [label, value] of [
    ["departure port", draft.departure_port],
    ["destination port", draft.destination_port],
  ] as const) {
    const characters = [...value.trim()].length;
    if (characters > VOYAGE_MAX_FIELD_CHARS) {
      errors.push(`the ${label} is ${characters} characters; the limit is ${VOYAGE_MAX_FIELD_CHARS}`);
    }
  }
  const notes = [...draft.notes.trim()].length;
  if (notes > VOYAGE_MAX_NOTES_CHARS) {
    errors.push(`the notes are ${notes} characters; the limit is ${VOYAGE_MAX_NOTES_CHARS}`);
  }

  for (const [label, value] of [
    ["planned ETD", draft.planned_etd_epoch_secs],
    ["planned ETA", draft.planned_eta_epoch_secs],
  ] as const) {
    if (!Number.isFinite(value) || !Number.isInteger(value)) {
      errors.push(`the ${label} must be a whole epoch value`);
    } else if (value < 0) {
      errors.push(`the ${label} cannot be negative (read ${value})`);
    } else if (value > VOYAGE_MAX_PLANNED_EPOCH_SECS) {
      errors.push(
        `the ${label} is ${value}; an epoch in seconds is at most ${VOYAGE_MAX_PLANNED_EPOCH_SECS} (year 2100) — a larger value looks like milliseconds`,
      );
    }
  }

  for (const [label, value] of [
    ["departure time zone", draft.departure_tz],
    ["arrival time zone", draft.arrival_tz],
  ] as const) {
    const trimmed = value.trim();
    if (trimmed.length > VOYAGE_MAX_TZ_CHARS || !TIME_ZONE_CHARACTERS.test(trimmed)) {
      errors.push(
        `the ${label} must be an IANA identifier of at most ${VOYAGE_MAX_TZ_CHARS} characters (letters, digits, _ + - /) — read "${value}"`,
      );
    }
  }

  for (const [label, value] of [
    ["fore draft", draft.fore_draft_m],
    ["aft draft", draft.aft_draft_m],
    ["mean draft", draft.mean_draft_m],
    ["lightest draft", draft.lightest_draft_m],
  ] as const) {
    if (value === null) continue;
    if (!Number.isFinite(value)) {
      errors.push(`the ${label} must be a number`);
    } else if (value < 0) {
      errors.push(`the ${label} cannot be negative (read ${value})`);
    } else if (value > VOYAGE_MAX_DRAFT_M) {
      errors.push(`the ${label} is ${value} m; the limit is ${VOYAGE_MAX_DRAFT_M}`);
    }
  }

  return errors;
}

