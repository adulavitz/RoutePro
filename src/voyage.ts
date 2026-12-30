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
import type { VoyageDraft, VoyageStatus, VoyageSummary } from "./types.ts";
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
  RouteVoyageFork,
  RouteVoyageUsage,
  RouteWaypoint,
  RouteWaypointInput,
  Voyage,
  VoyageCalcMethod,
  VoyageCopyResult,
  VoyageDetail,
  VoyageDraft,
  VoyageStatus,
  VoyageSummary,
  WaypointStopKind,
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
  reverseRouteWaypoints,
  swapPassagePorts,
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
    ["squat / UKC notes", draft.squat_ukc_notes],
    ["pilotage notes", draft.pilotage_notes],
    ["weather notes", draft.weather_notes],
    ["tides & currents notes", draft.tides_currents_notes],
    ["VTS / contingency notes", draft.vts_contingency_notes],
  ] as const) {
    const characters = [...(value ?? "").trim()].length;
    if (characters > VOYAGE_MAX_NOTES_CHARS) {
      errors.push(`the ${label} are ${characters} characters; the limit is ${VOYAGE_MAX_NOTES_CHARS}`);
    }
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

/**
 * The blank voyage dossier a New-voyage form starts from: the route it plans and the name the
 * operator gave it, every other field at its documented default (`0` / empty / `null`).  One
 * builder, so the Voyages tab and the Route Details menu's Create Voyage from Route cannot
 * disagree about what "blank" means.
 */
export function blankVoyageDraft(routeId: number, name: string): VoyageDraft {
  return {
    route_id: routeId,
    name,
    departure_port: "",
    destination_port: "",
    planned_etd_epoch_secs: 0,
    planned_eta_epoch_secs: 0,
    departure_tz: "",
    arrival_tz: "",
    fore_draft_m: null,
    aft_draft_m: null,
    mean_draft_m: null,
    lightest_draft_m: null,
    notes: "",
    squat_ukc_notes: "",
    pilotage_notes: "",
    weather_notes: "",
    tides_currents_notes: "",
    vts_contingency_notes: "",
  };
}

/* --------------------------------------------------- stale-voyage scan (V014) -- */

/**
 * How long past its planned ETD an open voyage may sit before the scan offers to close it.
 * A constant rather than a setting for now: the scan stays deterministic and the gate can pin it.
 */
export const VOYAGE_STALE_ETD_GRACE_SECS = 86_400;

/** How long an unplanned open voyage may sit untouched before the scan flags it (30 days). */
export const VOYAGE_STALE_IDLE_SECS = 30 * 86_400;

/** The scan's verdict for one voyage. `triggerEpochSecs` is the moment it became stale. */
export interface VoyageStaleVerdict {
  readonly stale: boolean;
  /** Epoch seconds the staleness began (0 when the voyage can never be stale). */
  readonly triggerEpochSecs: number;
  /** Why it is stale, in the drawer's words ("" when it is not). */
  readonly reason: string;
}

/** One stale voyage with its verdict — what the Voyages tab renders. */
export interface StaleVoyage {
  readonly voyage: VoyageSummary;
  readonly verdict: VoyageStaleVerdict;
}

/**
 * The staleness of ONE voyage, measured against `nowEpochSecs` (the caller passes the clock —
 * this module stays pure and `Date.now` is forbidden here).
 *
 *   • An `archived` voyage is never stale: its audit snapshot is the closed record.
 *   • With a planned ETD, staleness begins `VOYAGE_STALE_ETD_GRACE_SECS` after it.
 *   • Without one, it begins `VOYAGE_STALE_IDLE_SECS` after the voyage was last touched.
 *   • "Keep Open" suppresses the flag until the trigger moves past the acknowledgement — the
 *     acknowledgement (`stale_ack_epoch_secs`) is compared with the trigger, not with `now`, so a
 *     dossier edit that moves the trigger re-arms the scan honestly.
 */
export function voyageStaleness(
  voyage: Pick<
    VoyageSummary,
    "status" | "planned_etd_epoch_secs" | "updated_epoch_secs" | "stale_ack_epoch_secs"
  >,
  nowEpochSecs: number,
): VoyageStaleVerdict {
  if (voyage.status === "archived") {
    return { stale: false, triggerEpochSecs: 0, reason: "" };
  }
  if (!Number.isFinite(nowEpochSecs)) {
    return { stale: false, triggerEpochSecs: 0, reason: "" };
  }
  const etd = voyage.planned_etd_epoch_secs;
  const hasEtd = Number.isFinite(etd) && etd > 0;
  const triggerEpochSecs = hasEtd
    ? etd + VOYAGE_STALE_ETD_GRACE_SECS
    : voyage.updated_epoch_secs + VOYAGE_STALE_IDLE_SECS;
  const acknowledged =
    Number.isFinite(voyage.stale_ack_epoch_secs) && voyage.stale_ack_epoch_secs >= triggerEpochSecs;
  if (acknowledged || nowEpochSecs < triggerEpochSecs) {
    return { stale: false, triggerEpochSecs, reason: "" };
  }
  const reason = hasEtd
    ? `the planned ETD passed more than a day ago`
    : `untouched for ${Math.floor((nowEpochSecs - voyage.updated_epoch_secs) / 86_400)} days`;
  return { stale: true, triggerEpochSecs, reason };
}

/**
 * Every stale voyage in the list, in the list's order — the pure scan the Voyages tab runs when it
 * opens (never a startup popup: a card in the tab, and nothing when the array is empty).
 */
export function staleVoyages(
  voyages: readonly VoyageSummary[],
  nowEpochSecs: number,
): StaleVoyage[] {
  const stale: StaleVoyage[] = [];
  for (const voyage of voyages) {
    const verdict = voyageStaleness(voyage, nowEpochSecs);
    if (verdict.stale) stale.push({ voyage, verdict });
  }
  return stale;
}

/**
 * Whether a voyage is an UNSTARTED draft — the only kind the scan offers to discard.  A draft with
 * no ETD, no ports and no audit snapshot never became a passage; anything past that is closed or
 * edited instead, so "Discard draft" can never throw away work someone did.
 */
export function isUnstartedDraft(
  voyage: Pick<
    VoyageSummary,
    | "status"
    | "planned_etd_epoch_secs"
    | "departure_port"
    | "destination_port"
    | "closed_epoch_secs"
    | "audit_pdf_relative_path"
  >,
): boolean {
  return (
    voyage.status === "draft" &&
    voyage.planned_etd_epoch_secs === 0 &&
    voyage.departure_port === "" &&
    voyage.destination_port === "" &&
    voyage.closed_epoch_secs === 0 &&
    voyage.audit_pdf_relative_path === ""
  );
}

