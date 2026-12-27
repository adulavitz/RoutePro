/**
 * voyage.ts — pure leg maths, validation and the `routepro-voyage` GeoJSON builder (Voyage Plan M1).
 *
 * A voyage is a record plus an ordered waypoint list; every DERIVED number — the true course of a
 * leg, its distance, the cumulative passage distance, the elapsed time at the planned speed and
 * the ETA — is computed HERE, on the fly, and is never stored in SQLite (Rule 11: the database
 * keeps the inputs in `src-tauri/src/voyage.rs`, V011).  The geodesic maths is `chartMeasure.ts`'s,
 * so a voyage leg and a measured polyline leg can never disagree about the distance between two
 * points.
 *
 * Honesty rules this module keeps for the UI it feeds:
 *
 *   • **No `NaN` crosses the boundary.**  A coincident pair of waypoints has no course — the leg
 *     carries `courseDeg: null`, never `NaN` — and a leg with an off-sphere coordinate, an unknown
 *     speed or an unplanned ETD answers `null` for exactly the figures that cannot be stated.
 *     The formatters turn every `null` into the shared telemetry placeholder, never a zero.
 *   • **No partial totals.**  One unknown-speed leg makes the cumulative hours (and the ETA) `null`
 *     from that leg onward: a sum over a guess is worse than no sum.
 *
 * Pure: no DOM, no MapLibre, no clock, no logging, no `Math.random` — listed in `check:display`'s
 * `pureFiles` sweep.  The Rust contract lives in `src-tauri/src/voyage.rs`.
 */
import { METRES_PER_NAUTICAL_MILE, TELEMETRY_PLACEHOLDER } from "./chartTelemetry.ts";
import {
  EARTH_MEAN_RADIUS_M,
  formatBearingTrue,
  formatMeasureDistance,
  haversineMetres,
  initialTrueBearingDeg,
  wrapBearingDeg,
  type LngLat,
} from "./chartMeasure.ts";
import type {
  Voyage,
  VoyageCalcMethod,
  VoyageDraft,
  VoyageStatus,
  VoyageWaypoint,
  VoyageWaypointInput,
} from "./types";

export type {
  Voyage,
  VoyageCalcMethod,
  VoyageDetail,
  VoyageDraft,
  VoyageStatus,
  VoyageSummary,
  VoyageWaypoint,
  VoyageWaypointInput,
} from "./types";

/** The GeoJSON source id of the voyage overlay — tool chrome, excluded from the display plan. */
export const VOYAGE_SOURCE_ID = "routepro-voyage";

/** Bounds — the mirror of the constants in `src-tauri/src/voyage.rs` (Rule 12: one number each). */
export const VOYAGE_MAX_FIELD_CHARS = 120;
export const VOYAGE_MAX_NOTES_CHARS = 4000;
export const VOYAGE_MAX_SPEED_KN = 60;
export const VOYAGE_MAX_CLEARANCE_NM = 1000;
export const VOYAGE_MAX_WAYPOINTS = 1000;
export const VOYAGE_MAX_PLANNED_EPOCH_SECS = 4102444800;

/** The status vocabulary — mirrors `VOYAGE_STATUSES` in `src-tauri/src/voyage.rs`. */
export const VOYAGE_STATUSES: readonly VoyageStatus[] = ["draft", "active", "archived"];

/** Leg-calculation vocabulary (V012) — mirrors `CALC_METHODS` in `src-tauri/src/voyage.rs`. */
export const VOYAGE_CALC_METHODS: readonly VoyageCalcMethod[] = [
  "mercator",
  "great_circle",
  "composite_gc",
];

/** V012 bounds — the IANA time-zone identifier, the waypoint symbol and the expected drafts. */
export const VOYAGE_MAX_TZ_CHARS = 64;
export const VOYAGE_MAX_SYMBOL_CHARS = 64;
export const VOYAGE_MAX_DRAFT_M = 100;

/**
 * One leg: the passage from `waypoints[index]` to `waypoints[index + 1]` in `seq_order`.
 *
 * `seq_order` is the waypoint's stored position (0-based); the leg is identified by the pair it
 * joins so a caller can label a row without re-deriving the order.
 */
export interface VoyageLeg {
  /** 0-based index of the leg (= the index of its FROM waypoint). */
  readonly index: number;
  readonly fromSeqOrder: number;
  readonly toSeqOrder: number;
  readonly from: LngLat;
  readonly to: LngLat;
  /** Initial true course in `[0, 360)`; `null` for coincident or off-sphere waypoints. */
  readonly courseDeg: number | null;
  /** Geodesic distance in nautical miles; `null` when an endpoint is off the sphere. */
  readonly distanceNm: number | null;
  /** Cumulative distance through this leg; `null` from the first uncomputable leg onward. */
  readonly cumulativeNm: number | null;
  /** The speed governing this leg (its own override, else the voyage default); `null` = unstated. */
  readonly speedKn: number | null;
  /** Elapsed hours at `speedKn`; `null` while no speed is known. */
  readonly elapsedHours: number | null;
  /** Cumulative hours through this leg; `null` from the first unknown-speed leg onward. */
  readonly cumulativeHours: number | null;
  /** ETA at the leg's end (i64 epoch seconds); `null` while the ETD or the hours are unstated. */
  readonly etaEpochSecs: number | null;
}

/** The passage totals — the last leg's cumulative values, or `null` when there is no leg. */
export interface VoyagePlan {
  readonly legs: readonly VoyageLeg[];
  readonly totalNm: number | null;
  readonly totalHours: number | null;
  readonly etaEpochSecs: number | null;
}

/** True when `lat`/`lon` name a point on the sphere. */
function validCoordinate(lat: number, lon: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  );
}

/**
 * A speed the leg maths can divide by — finite and inside `(0, 60]` kn.  Anything else (null,
 * zero, negative, `NaN`, a value past the limit) is treated as "not stated" rather than poisoning
 * the leg with an infinite or negative elapsed time.
 */
function usableSpeed(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (!Number.isFinite(value) || value <= 0 || value > VOYAGE_MAX_SPEED_KN) return null;
  return value;
}

/** The leg's governing speed: its own override when usable, else the voyage default, else null. */
function legSpeed(override: number | null | undefined, voyageDefault: number | null): number | null {
  return usableSpeed(override) ?? usableSpeed(voyageDefault);
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/**
 * The method a voyage's legs are calculated with.  An absent value keeps the M1 great-circle
 * maths; a stored voyage carries `default_calc_method` (V012, default `mercator`) and an explicit
 * argument (the editor's per-view choice) wins over both.
 */
export function resolveCalcMethod(
  method: VoyageCalcMethod | null | undefined,
): VoyageCalcMethod {
  return method === "mercator" || method === "great_circle" || method === "composite_gc"
    ? method
    : "great_circle";
}

/** Great-circle leg geometry — spherical haversine distance and the initial true course. */
function greatCircleLeg(from: LngLat, to: LngLat): {
  readonly distanceNm: number | null;
  readonly courseDeg: number | null;
} {
  const metres = haversineMetres(from, to);
  const distanceNm = Number.isFinite(metres) ? metres / METRES_PER_NAUTICAL_MILE : null;
  const bearing = initialTrueBearingDeg(from, to);
  // Coincident fixes have no initial bearing (`initialTrueBearingDeg` answers NaN): the leg
  // carries `null`, never NaN, so no formatter or MapLibre expression can ever see it.
  const courseDeg = Number.isFinite(bearing) ? bearing : null;
  return { distanceNm, courseDeg };
}

/**
 * Mercator (rhumb-line) leg geometry — one constant true course from `from` to `to`, the
 * straight line the chart's own projection draws.  Distance is the spherical rhumb-line formula
 * (`R·√(Δφ² + q²·Δλ²)`, with `q = Δφ/Δψ` across the Mercator meridional parts and the due-east/west
 * limit `q = cos φ`); the course is `atan2(Δλ, Δψ)` wrapped into `[0, 360)`.
 */
function rhumbLineLeg(from: LngLat, to: LngLat): {
  readonly distanceNm: number | null;
  readonly courseDeg: number | null;
} {
  const phi1 = toRadians(from.latitude);
  const phi2 = toRadians(to.latitude);
  const dPhi = phi2 - phi1;
  let dLambda = toRadians(to.longitude - from.longitude);
  if (dLambda > Math.PI) dLambda -= 2 * Math.PI;
  if (dLambda < -Math.PI) dLambda += 2 * Math.PI;
  if (dPhi === 0 && dLambda === 0) {
    // Coincident fixes: zero distance, no course — null, never NaN.
    return { distanceNm: 0, courseDeg: null };
  }
  const dPsi = Math.log(
    Math.tan(Math.PI / 4 + phi2 / 2) / Math.tan(Math.PI / 4 + phi1 / 2),
  );
  const q = Math.abs(dPsi) > 1e-12 ? dPhi / dPsi : Math.cos(phi1);
  const metres = EARTH_MEAN_RADIUS_M * Math.sqrt(dPhi * dPhi + q * q * dLambda * dLambda);
  const distanceNm = Number.isFinite(metres) ? metres / METRES_PER_NAUTICAL_MILE : null;
  const course = wrapBearingDeg((Math.atan2(dLambda, dPsi) * 180) / Math.PI);
  return { distanceNm, courseDeg: Number.isFinite(course) ? course : null };
}

/**
 * The voyage's legs, computed on the fly — nothing here is stored.
 *
 * Waypoints are sorted by `seq_order` defensively (the stored order is already 0..n-1), so an
 * out-of-order array from a draft still yields the same legs.  Fewer than two waypoints has no
 * leg: every total is `null` rather than a fabricated `0`.
 */
export function voyageLegs(
  voyage: Pick<Voyage, "planned_etd_epoch_secs" | "planned_speed_kn"> & {
    readonly default_calc_method?: VoyageCalcMethod;
  },
  waypoints: ReadonlyArray<Pick<VoyageWaypoint, "seq_order" | "lat" | "lon" | "leg_speed_kn">>,
  calcMethod?: VoyageCalcMethod,
): VoyagePlan {
  const ordered = [...waypoints].sort((a, b) => a.seq_order - b.seq_order);
  const method = resolveCalcMethod(calcMethod ?? voyage.default_calc_method);
  const etd = voyage.planned_etd_epoch_secs;
  const etdUsable = Number.isFinite(etd) && etd > 0;
  const legs: VoyageLeg[] = [];
  let cumulativeNm: number | null = 0;
  let cumulativeHours: number | null = 0;

  for (let index = 1; index < ordered.length; index += 1) {
    const fromFix = ordered[index - 1];
    const toFix = ordered[index];
    const from: LngLat = { longitude: fromFix.lon, latitude: fromFix.lat };
    const to: LngLat = { longitude: toFix.lon, latitude: toFix.lat };
    const computable =
      validCoordinate(fromFix.lat, fromFix.lon) && validCoordinate(toFix.lat, toFix.lon);

    let courseDeg: number | null = null;
    let distanceNm: number | null = null;
    if (computable) {
      // `composite_gc` uses the great-circle leg maths for now: the composite splice (a great
      // circle limited to a latitude band, then a rhumb run) is a later calculation slice.
      // shortcut: composite_gc == great_circle leg geometry until the composite model lands;
      // upgrade when the route editor needs banded great-circle segments.
      const legGeometry = method === "mercator" ? rhumbLineLeg(from, to) : greatCircleLeg(from, to);
      distanceNm = legGeometry.distanceNm;
      courseDeg = legGeometry.courseDeg;
    }

    cumulativeNm =
      cumulativeNm === null || distanceNm === null ? null : cumulativeNm + distanceNm;

    const speedKn = legSpeed(toFix.leg_speed_kn, voyage.planned_speed_kn);
    const elapsedHours =
      distanceNm !== null && speedKn !== null ? distanceNm / speedKn : null;
    cumulativeHours =
      cumulativeHours === null || elapsedHours === null ? null : cumulativeHours + elapsedHours;
    const etaEpochSecs =
      etdUsable && cumulativeHours !== null ? Math.round(etd + cumulativeHours * 3600) : null;

    legs.push({
      index: index - 1,
      fromSeqOrder: fromFix.seq_order,
      toSeqOrder: toFix.seq_order,
      from,
      to,
      courseDeg,
      distanceNm,
      cumulativeNm,
      speedKn,
      elapsedHours,
      cumulativeHours,
      etaEpochSecs,
    });
  }

  const last = legs[legs.length - 1];
  return {
    legs,
    totalNm: last ? last.cumulativeNm : null,
    totalHours: last ? last.cumulativeHours : null,
    etaEpochSecs: last ? last.etaEpochSecs : null,
  };
}

/** `045.0°T` for a leg course, or the shared placeholder while there is no course. */
export function formatVoyageCourse(courseDeg: number | null): string {
  if (courseDeg === null || !Number.isFinite(courseDeg)) return TELEMETRY_PLACEHOLDER;
  return formatBearingTrue(courseDeg);
}

/** `1.234 nm` for a distance (fixed 3 decimals via the measurement formatter), else placeholder. */
export function formatVoyageDistance(distanceNm: number | null): string {
  if (distanceNm === null || !Number.isFinite(distanceNm) || distanceNm < 0) {
    return TELEMETRY_PLACEHOLDER;
  }
  return formatMeasureDistance(distanceNm * METRES_PER_NAUTICAL_MILE, "nm");
}

/** `3 h 42 m` for an elapsed time in hours, or the shared placeholder while it is unstated. */
export function formatVoyageElapsed(hours: number | null): string {
  if (hours === null || !Number.isFinite(hours) || hours < 0) return TELEMETRY_PLACEHOLDER;
  const totalMinutes = Math.round(hours * 60);
  const wholeHours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (wholeHours === 0) return `${minutes} m`;
  return minutes === 0 ? `${wholeHours} h` : `${wholeHours} h ${minutes} m`;
}

/** Pushes a text-length refusal for one field, naming it and the count (Rust's wording). */
function pushTextProblem(
  errors: string[],
  label: string,
  value: string,
  limit: number,
): void {
  // Code points, not UTF-16 units — Rust counts `chars()`, and the two sides must agree.
  const characters = [...value.trim()].length;
  if (characters > limit) {
    errors.push(`the ${label} is ${characters} characters; the limit is ${limit}`);
  }
}

/** Pushes a speed refusal for one optional field (null is always valid — "not stated"). */
function pushSpeedProblem(errors: string[], label: string, value: number | null): void {
  if (value === null) return;
  if (!Number.isFinite(value)) {
    errors.push(`the ${label} must be a number`);
    return;
  }
  if (value <= 0) {
    errors.push(`the ${label} must be greater than 0 (read ${value}) — a zero speed has no arrival time`);
    return;
  }
  if (value > VOYAGE_MAX_SPEED_KN) {
    errors.push(`the ${label} is ${value} kn; the limit is ${VOYAGE_MAX_SPEED_KN}`);
  }
}

/** Pushes a clearance-distance refusal for one optional field (null is "not stated"). */
function pushClearanceProblem(errors: string[], label: string, value: number | null): void {
  if (value === null) return;
  if (!Number.isFinite(value)) {
    errors.push(`the ${label} must be a number`);
    return;
  }
  if (value < 0) {
    errors.push(`the ${label} cannot be negative (read ${value})`);
    return;
  }
  if (value > VOYAGE_MAX_CLEARANCE_NM) {
    errors.push(`the ${label} is ${value} nm; the limit is ${VOYAGE_MAX_CLEARANCE_NM}`);
  }
}

/** The IANA identifier shape — empty ("not stated") or letters/digits/`_ + - /` up to 64 chars. */
const TIME_ZONE_CHARACTERS = /^[A-Za-z0-9_+\-/]*$/;

function validTimeZone(value: string): boolean {
  return value.length <= VOYAGE_MAX_TZ_CHARS && TIME_ZONE_CHARACTERS.test(value);
}

/** Pushes an expected-draft refusal for one optional field (null is "not recorded"). */
function pushDraftProblem(errors: string[], label: string, value: number | null): void {
  if (value === null) return;
  if (!Number.isFinite(value)) {
    errors.push(`the ${label} must be a number`);
    return;
  }
  if (value < 0) {
    errors.push(`the ${label} cannot be negative (read ${value})`);
    return;
  }
  if (value > VOYAGE_MAX_DRAFT_M) {
    errors.push(`the ${label} is ${value} m; the limit is ${VOYAGE_MAX_DRAFT_M}`);
  }
}

/**
 * Field-named refusals for a voyage draft — the form-side mirror of `VoyageDraft::normalized()`
 * in `src-tauri/src/voyage.rs`.  An empty array means the draft may be sent; Rust stays
 * authoritative and repeats every rule on the way in.
 */
export function validateVoyageDraft(draft: VoyageDraft): string[] {
  const errors: string[] = [];

  const name = draft.name.trim();
  if (name.length === 0) {
    errors.push("a voyage name is required");
  } else {
    pushTextProblem(errors, "voyage name", name, VOYAGE_MAX_FIELD_CHARS);
  }
  pushTextProblem(errors, "departure port", draft.departure_port, VOYAGE_MAX_FIELD_CHARS);
  pushTextProblem(errors, "destination port", draft.destination_port, VOYAGE_MAX_FIELD_CHARS);
  pushTextProblem(errors, "notes", draft.notes, VOYAGE_MAX_NOTES_CHARS);

  if (!VOYAGE_STATUSES.includes(draft.status)) {
    errors.push(
      `the voyage status must be one of draft, active or archived (read "${draft.status}")`,
    );
  }

  const etd = draft.planned_etd_epoch_secs;
  if (!Number.isFinite(etd) || !Number.isInteger(etd)) {
    errors.push("the planned ETD must be a whole epoch value");
  } else if (etd < 0) {
    errors.push(`the planned ETD cannot be negative (read ${etd})`);
  } else if (etd > VOYAGE_MAX_PLANNED_EPOCH_SECS) {
    errors.push(
      `the planned ETD is ${etd}; an epoch in seconds is at most ${VOYAGE_MAX_PLANNED_EPOCH_SECS} (year 2100) — a larger value looks like milliseconds`,
    );
  }

  pushSpeedProblem(errors, "planned speed", draft.planned_speed_kn);

  // V012 — the voyage-level defaults.  An absent method means the schema default (`mercator`).
  const method = draft.default_calc_method.trim();
  if (method !== "" && !VOYAGE_CALC_METHODS.includes(method as VoyageCalcMethod)) {
    errors.push(
      `the calculation method must be one of mercator, great_circle or composite_gc (read "${draft.default_calc_method}")`,
    );
  }
  pushTextProblem(errors, "waypoint symbol", draft.default_wp_symbol, VOYAGE_MAX_SYMBOL_CHARS);
  const zones: ReadonlyArray<readonly [string, string]> = [
    ["departure time zone", draft.departure_tz],
    ["arrival time zone", draft.arrival_tz],
  ];
  for (const [label, value] of zones) {
    if (!validTimeZone(value.trim())) {
      errors.push(
        `the ${label} must be an IANA identifier of at most ${VOYAGE_MAX_TZ_CHARS} characters (letters, digits, _ + - /) — read "${value}"`,
      );
    }
  }
  pushDraftProblem(errors, "fore draft", draft.fore_draft_m);
  pushDraftProblem(errors, "aft draft", draft.aft_draft_m);
  pushDraftProblem(errors, "mean draft", draft.mean_draft_m);
  pushDraftProblem(errors, "lightest draft", draft.lightest_draft_m);

  return errors;
}

/**
 * Field-named refusals for a `voyage_waypoints_replace` payload — the form-side mirror of
 * `VoyageWaypointInput::normalized()` and the 1000-entry cap in `src-tauri/src/voyage.rs`.
 * Every waypoint message is prefixed `waypoint N:` (1-based, the order the operator sees).
 */
export function validateVoyageWaypoints(waypoints: ReadonlyArray<VoyageWaypointInput>): string[] {
  const errors: string[] = [];
  if (waypoints.length > VOYAGE_MAX_WAYPOINTS) {
    errors.push(
      `the waypoint list has ${waypoints.length} entries; the limit is ${VOYAGE_MAX_WAYPOINTS}`,
    );
  }

  waypoints.forEach((waypoint, index) => {
    const local: string[] = [];
    pushTextProblem(local, "waypoint name", waypoint.name, VOYAGE_MAX_FIELD_CHARS);
    pushTextProblem(local, "chart reference", waypoint.chart_ref, VOYAGE_MAX_FIELD_CHARS);
    pushTextProblem(local, "waypoint notes", waypoint.notes, VOYAGE_MAX_NOTES_CHARS);

    if (!validCoordinate(waypoint.lat, waypoint.lon)) {
      if (!Number.isFinite(waypoint.lat) || waypoint.lat < -90 || waypoint.lat > 90) {
        local.push(
          `the latitude must be a number between -90 and 90 (read ${waypoint.lat})`,
        );
      } else {
        local.push(
          `the longitude must be a number between -180 and 180 (read ${waypoint.lon})`,
        );
      }
    }

    pushSpeedProblem(local, "leg speed", waypoint.leg_speed_kn);
    pushClearanceProblem(local, "turn radius", waypoint.turn_radius_nm);
    pushClearanceProblem(local, "port XTD", waypoint.xtd_port_nm);
    pushClearanceProblem(local, "starboard XTD", waypoint.xtd_stbd_nm);

    for (const message of local) errors.push(`waypoint ${index + 1}: ${message}`);
  });

  return errors;
}

export type VoyageFeatureKind = "route" | "waypoint";

export interface VoyageRouteProperties {
  readonly kind: "route";
}

export interface VoyageWaypointProperties {
  readonly kind: "waypoint";
  readonly seqOrder: number;
}

export type VoyageFeatureProperties = VoyageRouteProperties | VoyageWaypointProperties;

export interface VoyageLineGeometry {
  readonly type: "LineString";
  readonly coordinates: ReadonlyArray<readonly [number, number]>;
}

export interface VoyagePointGeometry {
  readonly type: "Point";
  readonly coordinates: readonly [number, number];
}

export interface VoyageFeature {
  readonly type: "Feature";
  readonly properties: VoyageFeatureProperties;
  readonly geometry: VoyageLineGeometry | VoyagePointGeometry;
}

export interface VoyageFeatureCollection {
  readonly type: "FeatureCollection";
  readonly features: ReadonlyArray<VoyageFeature>;
}

/**
 * One FeatureCollection for the `routepro-voyage` overlay: a single `LineString` through the
 * ordered waypoints (only with ≥ 2 drawable fixes) plus one `Point` per drawable waypoint.
 *
 * Waypoints are sorted by `seq_order`; a fix with an off-sphere coordinate cannot be drawn and is
 * omitted from both the line and the points, so MapLibre never receives an invalid position.
 */
export function voyageFeatureCollection(
  waypoints: ReadonlyArray<Pick<VoyageWaypoint, "seq_order" | "lat" | "lon">>,
): VoyageFeatureCollection {
  const drawable = [...waypoints]
    .filter((waypoint) => validCoordinate(waypoint.lat, waypoint.lon))
    .sort((a, b) => a.seq_order - b.seq_order);

  const features: VoyageFeature[] = [];
  if (drawable.length >= 2) {
    features.push({
      type: "Feature",
      properties: { kind: "route" },
      geometry: {
        type: "LineString",
        coordinates: drawable.map((waypoint) => [waypoint.lon, waypoint.lat] as const),
      },
    });
  }
  for (const waypoint of drawable) {
    features.push({
      type: "Feature",
      properties: { kind: "waypoint", seqOrder: waypoint.seq_order },
      geometry: { type: "Point", coordinates: [waypoint.lon, waypoint.lat] as const },
    });
  }
  return { type: "FeatureCollection", features };
}

/** True when a waypoint carries at least one per-leg override. */
export function waypointHasOverride(
  waypoint: Pick<VoyageWaypointInput, "leg_speed_kn" | "turn_radius_nm" | "xtd_port_nm" | "xtd_stbd_nm">,
): boolean {
  return (
    waypoint.leg_speed_kn !== null ||
    waypoint.turn_radius_nm !== null ||
    waypoint.xtd_port_nm !== null ||
    waypoint.xtd_stbd_nm !== null
  );
}

/**
 * Resets the per-leg overrides on the selected rows (0-based indices), or on the whole route when
 * `rows === "all"`.
 *
 * Returns a NEW list in the SAME order: a selected row gets `leg_speed_kn`, `turn_radius_nm`,
 * `xtd_port_nm` and `xtd_stbd_nm` cleared to `null` (its speed falls back to the voyage default);
 * every other field — name, position, chart reference, notes — and the row order are preserved,
 * so the `seq_order` Rust assigns from array position on the next `voyage_waypoints_replace` is
 * the same order.  A reset is a whole-list replace (there is no partial-update command): the
 * caller sends this list through `replaceVoyageWaypoints`.
 */
export function resetWaypointOverrides<
  T extends Pick<
    VoyageWaypointInput,
    "leg_speed_kn" | "turn_radius_nm" | "xtd_port_nm" | "xtd_stbd_nm"
  >,
>(waypoints: ReadonlyArray<T>, rows: "all" | ReadonlyArray<number>): T[] {
  const selected = rows === "all" ? null : new Set(rows);
  return waypoints.map((waypoint, index) =>
    selected === null || selected.has(index)
      ? {
          ...waypoint,
          leg_speed_kn: null,
          turn_radius_nm: null,
          xtd_port_nm: null,
          xtd_stbd_nm: null,
        }
      : waypoint,
  );
}

/** The editable form of a stored waypoint (the draft carries no id / voyage_id / seq_order). */
export function waypointInputFromRecord(waypoint: VoyageWaypoint): VoyageWaypointInput {
  return {
    name: waypoint.name,
    lat: waypoint.lat,
    lon: waypoint.lon,
    leg_speed_kn: waypoint.leg_speed_kn,
    turn_radius_nm: waypoint.turn_radius_nm,
    xtd_port_nm: waypoint.xtd_port_nm,
    xtd_stbd_nm: waypoint.xtd_stbd_nm,
    chart_ref: waypoint.chart_ref,
    notes: waypoint.notes,
  };
}



