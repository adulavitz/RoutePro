/**
 * route.ts — pure route maths, validation and the shared `routepro-voyage` overlay builder (V013).
 *
 * A ROUTE is the reusable planning product: its defaults (calculation method, waypoint symbol,
 * planned speed, departure time zone) plus an ordered waypoint list.  Every DERIVED number — the
 * true course of a leg, its distance, the cumulative distance, the elapsed time at the planned
 * speed and the ETA — is computed HERE, on the fly, and is never stored in SQLite (Rule 11: the
 * database keeps the inputs in `src-tauri/src/route.rs`).  The geodesic maths is
 * `chartMeasure.ts`'s, so a route leg and a measured polyline leg can never disagree about the
 * distance between two points.
 *
 * Honesty rules this module keeps for the UI it feeds:
 *
 *   • **No `NaN` crosses the boundary.**  A coincident pair of waypoints has no course — the leg
 *     carries `courseDeg: null`, never `NaN` — and a leg with an off-sphere coordinate, an unknown
 *     speed or an unplanned ETD answers `null` for exactly the figures that cannot be stated.
 *   • **No partial totals.**  One unknown-speed leg makes the cumulative hours (and the ETA) `null`
 *     from that leg onward: a sum over a guess is worse than no sum.
 *   • **The gates are facts, not feelings.**  `routeSetupIssues` / `routeReadiness` /
 *     `routeVoyageGate` answer with the reasons a route cannot be plotted or turned into a voyage,
 *     in the same sentences the drawer shows.
 *
 * Pure: no DOM, no MapLibre, no clock, no logging, no `Math.random` — listed in `check:display`'s
 * `pureFiles` sweep.  The Rust contract lives in `src-tauri/src/route.rs`; the fingerprint is the
 * same FNV-1a hash over the same canonical text, pinned to one golden vector on both sides.
 */
import { METRES_PER_NAUTICAL_MILE, TELEMETRY_PLACEHOLDER } from "./chartTelemetry.ts";
import {
  legCalloutSpec,
  visibleLegAnchor,
  type LegAnchor,
  type LegAnchorView,
  type LegCalloutKind,
} from "./legCallout.ts";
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
  Route,
  RouteDraft,
  RouteSummary,
  RouteWaypoint,
  RouteWaypointInput,
  VoyageCalcMethod,
  WaypointStopKind,
} from "./types";

export type {
  Route,
  RouteDetail,
  RouteDraft,
  RouteSummary,
  RouteVoyageFork,
  RouteVoyageUsage,
  RouteWaypoint,
  RouteWaypointInput,
  VoyageCalcMethod,
  WaypointStopKind,
} from "./types";

/** Bounds — the mirror of the constants in `src-tauri/src/route.rs` (Rule 12: one number each). */
export const ROUTE_MAX_FIELD_CHARS = 120;
export const ROUTE_MAX_NOTES_CHARS = 4000;
export const ROUTE_MAX_SPEED_KN = 60;
export const ROUTE_MAX_CLEARANCE_NM = 1000;
export const ROUTE_MAX_WAYPOINTS = 1000;
export const ROUTE_MAX_TZ_CHARS = 64;
export const ROUTE_MAX_SYMBOL_CHARS = 64;
export const ROUTE_MAX_DRAFT_M = 100;
export const ROUTE_MAX_PLANNED_EPOCH_SECS = 4102444800;
/** The longest a waypoint hold / loiter may be, in hours — mirrors `MAX_HOLD_HOURS` (V015). */
export const ROUTE_MAX_HOLD_HOURS = 720;

/**
 * The waypoint stop vocabulary (V015) — mirrors `STOP_KINDS` in `src-tauri/src/route.rs`; `""` is
 * a transit fix (no stop).
 */
export const WAYPOINT_STOP_KINDS: readonly WaypointStopKind[] = [
  "",
  "waypoint",
  "pilot",
  "anchorage",
  "port",
  "canal",
];

/** Leg-calculation vocabulary — mirrors `CALC_METHODS` in `src-tauri/src/route.rs`. */
export const ROUTE_CALC_METHODS: readonly VoyageCalcMethod[] = [
  "mercator",
  "great_circle",
  "composite_gc",
];

/**
 * The waypoint-symbol vocabulary — text glyphs, no icon dependency (Rule 7 §4b): the id is what
 * `routes.default_wp_symbol` stores and `WAYPOINT_SYMBOL_GLYPHS` is what the chart draws.
 */
export const WAYPOINT_SYMBOLS = ["wp_circle", "wp_triangle", "wp_diamond", "wp_cross"] as const;
export type WaypointSymbol = (typeof WAYPOINT_SYMBOLS)[number];
export const WAYPOINT_SYMBOL_GLYPHS: Readonly<Record<WaypointSymbol, string>> = {
  wp_circle: "●",
  wp_triangle: "▲",
  wp_diamond: "◆",
  wp_cross: "✕",
};

/** The glyph for a stored symbol id, or the circle when the stored value is unknown/empty. */
export function waypointSymbolGlyph(symbol: string | null | undefined): string {
  const key = (symbol ?? "") as WaypointSymbol;
  return WAYPOINT_SYMBOL_GLYPHS[key] ?? WAYPOINT_SYMBOL_GLYPHS.wp_circle;
}

/**
 * One leg: the passage from `waypoints[index]` to `waypoints[index + 1]` in `seq_order`.
 *
 * `seq_order` is the waypoint's stored position (0-based); the leg is identified by the pair it
 * joins so a caller can label a row without re-deriving the order.
 */
export interface RouteLeg {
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
  /** The speed governing this leg (its own override, else the route default); `null` = unstated. */
  readonly speedKn: number | null;
  /** Elapsed hours at `speedKn`; `null` while no speed is known. */
  readonly elapsedHours: number | null;
  /** Cumulative hours through this leg; `null` from the first unknown-speed leg onward. */
  readonly cumulativeHours: number | null;
  /** Hold / loiter recorded at the leg's END waypoint, in hours (0 when unstated — V015). */
  readonly holdHours: number;
  /** ETA at the leg's end (i64 epoch seconds); `null` while the ETD or the hours are unstated. */
  readonly etaEpochSecs: number | null;
}

/** The passage totals — the last leg's cumulative values, or `null` when there is no leg. */
export interface RoutePlan {
  readonly legs: readonly RouteLeg[];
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
  if (!Number.isFinite(value) || value <= 0 || value > ROUTE_MAX_SPEED_KN) return null;
  return value;
}

/** The leg's governing speed: its own override when usable, else the route default, else null. */
function legSpeed(override: number | null | undefined, routeDefault: number | null): number | null {
  return usableSpeed(override) ?? usableSpeed(routeDefault);
}

/**
 * A hold the ETA maths can add — finite and inside `[0, 720]` h.  Anything else (null, negative,
 * `NaN`, past the limit) is treated as "no hold" rather than poisoning the arrival times.
 */
function usableHold(value: number | null | undefined): number {
  if (value === null || value === undefined) return 0;
  if (!Number.isFinite(value) || value < 0 || value > ROUTE_MAX_HOLD_HOURS) return 0;
  return value;
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/**
 * The method a route's legs are calculated with.  An absent value keeps the great-circle maths;
 * a stored route carries `default_calc_method` (default `mercator`) and an explicit argument (the
 * editor's per-view choice) wins over both.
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
 * The route's legs, computed on the fly — nothing here is stored.
 *
 * Waypoints are sorted by `seq_order` defensively (the stored order is already 0..n-1), so an
 * out-of-order array from a draft still yields the same legs.  Fewer than two waypoints has no
 * leg: every total is `null` rather than a fabricated `0`.
 */
export function routeLegs(
  route: Pick<Route, "planned_speed_kn"> & {
    readonly default_calc_method?: VoyageCalcMethod;
    readonly planned_etd_epoch_secs?: number;
  },
  waypoints: ReadonlyArray<
    Pick<RouteWaypoint, "seq_order" | "lat" | "lon" | "leg_speed_kn"> & {
      readonly hold_hours?: number | null;
    }
  >,
  calcMethod?: VoyageCalcMethod,
): RoutePlan {
  const ordered = [...waypoints].sort((a, b) => a.seq_order - b.seq_order);
  const method = resolveCalcMethod(calcMethod ?? route.default_calc_method);
  const etd = route.planned_etd_epoch_secs ?? 0;
  const etdUsable = Number.isFinite(etd) && etd > 0;
  const legs: RouteLeg[] = [];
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

    const speedKn = legSpeed(toFix.leg_speed_kn, route.planned_speed_kn);
    const elapsedHours =
      distanceNm !== null && speedKn !== null ? distanceNm / speedKn : null;
    // A hold at the waypoint this leg sails FROM delays its departure; the hold at the waypoint it
    // arrives at is recorded on the leg but is not passage time (a hold after arrival is not part
    // of the passage the ETA describes).  With every hold unstated the arithmetic is unchanged.
    const holdAtFrom = usableHold(fromFix.hold_hours);
    const holdHours = usableHold(toFix.hold_hours);
    cumulativeHours =
      cumulativeHours === null || elapsedHours === null
        ? null
        : cumulativeHours + holdAtFrom + elapsedHours;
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
      holdHours,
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
export function formatRouteCourse(courseDeg: number | null): string {
  if (courseDeg === null || !Number.isFinite(courseDeg)) return TELEMETRY_PLACEHOLDER;
  return formatBearingTrue(courseDeg);
}

/** `1.234 nm` for a distance (fixed 3 decimals via the measurement formatter), else placeholder. */
export function formatRouteDistance(distanceNm: number | null): string {
  if (distanceNm === null || !Number.isFinite(distanceNm) || distanceNm < 0) {
    return TELEMETRY_PLACEHOLDER;
  }
  return formatMeasureDistance(distanceNm * METRES_PER_NAUTICAL_MILE, "nm");
}

/** `12.4 NM` — the one-decimal route-card readout, placeholder while the total is unstated. */
export function formatRouteDistanceShort(distanceNm: number | null): string {
  if (distanceNm === null || !Number.isFinite(distanceNm) || distanceNm < 0) {
    return TELEMETRY_PLACEHOLDER;
  }
  return `${distanceNm.toFixed(1)} NM`;
}

/** `3.212 NM` — the waypoint card's three-decimal distance in nautical miles, or the placeholder. */
export function formatRouteDistanceCard(distanceNm: number | null): string {
  if (distanceNm === null || !Number.isFinite(distanceNm) || distanceNm < 0) {
    return TELEMETRY_PLACEHOLDER;
  }
  return `${distanceNm.toFixed(3)} NM`;
}

/** `0.50 NM` — an XTD / turn-radius clearance to two decimals, or the placeholder when unstated. */
export function formatRouteClearance(distanceNm: number | null): string {
  if (distanceNm === null || !Number.isFinite(distanceNm) || distanceNm < 0) {
    return TELEMETRY_PLACEHOLDER;
  }
  return `${distanceNm.toFixed(2)} NM`;
}

/** `051 T` — the waypoint card's whole-degree true course (`000 T` .. `359 T`), or the placeholder. */
export function formatRouteCourseCard(courseDeg: number | null): string {
  if (courseDeg === null || !Number.isFinite(courseDeg)) return TELEMETRY_PLACEHOLDER;
  const whole = ((Math.round(courseDeg) % 360) + 360) % 360;
  return `${String(whole).padStart(3, "0")} T`;
}

/** `168° T` — the report's whole-degree true course WITH the degree sign, or the placeholder. */
export function formatRouteCourseDegrees(courseDeg: number | null): string {
  if (courseDeg === null || !Number.isFinite(courseDeg)) return TELEMETRY_PLACEHOLDER;
  const whole = ((Math.round(courseDeg) % 360) + 360) % 360;
  return `${String(whole).padStart(3, "0")}° T`;
}

/** `0 h 37 m` — the waypoint card's elapsed time: hours always printed, minutes to two places. */
export function formatRouteLegTime(hours: number | null): string {
  if (hours === null || !Number.isFinite(hours) || hours < 0) return TELEMETRY_PLACEHOLDER;
  const totalMinutes = Math.round(hours * 60);
  return `${Math.floor(totalMinutes / 60)} h ${totalMinutes % 60} m`;
}

/** `9.5 Kts` — the waypoint card's governing leg speed, or the placeholder while it is unstated. */
export function formatRouteSpeedCard(speedKn: number | null): string {
  if (speedKn === null || !Number.isFinite(speedKn) || speedKn <= 0) return TELEMETRY_PLACEHOLDER;
  return `${speedKn.toFixed(1)} Kts`;
}

/** `3 h 42 m` for an elapsed time in hours, or the shared placeholder while it is unstated. */
export function formatRouteElapsed(hours: number | null): string {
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
  if (value > ROUTE_MAX_SPEED_KN) {
    errors.push(`the ${label} is ${value} kn; the limit is ${ROUTE_MAX_SPEED_KN}`);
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
  if (value > ROUTE_MAX_CLEARANCE_NM) {
    errors.push(`the ${label} is ${value} nm; the limit is ${ROUTE_MAX_CLEARANCE_NM}`);
  }
}

/** Pushes a hold-hours refusal for one optional field (null is "not stated"). */
function pushHoldProblem(errors: string[], label: string, value: number | null): void {
  if (value === null) return;
  if (!Number.isFinite(value)) {
    errors.push(`the ${label} must be a number`);
    return;
  }
  if (value < 0) {
    errors.push(`the ${label} cannot be negative (read ${value})`);
    return;
  }
  if (value > ROUTE_MAX_HOLD_HOURS) {
    errors.push(`the ${label} is ${value} h; the limit is ${ROUTE_MAX_HOLD_HOURS}`);
  }
}

/** The stop-kind refusal sentence — the same wording `RouteWaypointInput::normalized()` uses. */
const STOP_KIND_LIST = WAYPOINT_STOP_KINDS.filter((kind) => kind !== "").join(", ");

/** Pushes a stop-kind refusal for one field (the vocabulary plus the empty transit fix). */
function pushStopKindProblem(errors: string[], value: string): void {
  const trimmed = value.trim();
  if (!(WAYPOINT_STOP_KINDS as readonly string[]).includes(trimmed)) {
    errors.push(
      `the stop kind must be one of ${STOP_KIND_LIST} (or empty for a transit fix) — read "${value}"`,
    );
  }
}

/** The IANA identifier shape — empty ("not stated") or letters/digits/`_ + - /` up to 64 chars. */
const TIME_ZONE_CHARACTERS = /^[A-Za-z0-9_+\-/]*$/;

function validTimeZone(value: string): boolean {
  return value.length <= ROUTE_MAX_TZ_CHARS && TIME_ZONE_CHARACTERS.test(value);
}

/**
 * Field-named refusals for a route draft — the form-side mirror of `RouteDraft::normalized()` in
 * `src-tauri/src/route.rs`.  An empty array means the draft may be sent; Rust stays authoritative
 * and repeats every rule on the way in.
 */
export function validateRouteDraft(draft: RouteDraft): string[] {
  const errors: string[] = [];

  const name = draft.name.trim();
  if (name.length === 0) {
    errors.push("a route name is required");
  } else {
    pushTextProblem(errors, "route name", name, ROUTE_MAX_FIELD_CHARS);
  }
  pushTextProblem(errors, "notes", draft.notes, ROUTE_MAX_NOTES_CHARS);

  // An absent method takes the schema default (`mercator`).
  const method = draft.default_calc_method.trim();
  if (method !== "" && !ROUTE_CALC_METHODS.includes(method as VoyageCalcMethod)) {
    errors.push(
      `the calculation method must be one of mercator, great_circle or composite_gc (read "${draft.default_calc_method}")`,
    );
  }
  pushTextProblem(errors, "waypoint symbol", draft.default_wp_symbol, ROUTE_MAX_SYMBOL_CHARS);
  if (!validTimeZone(draft.departure_tz.trim())) {
    errors.push(
      `the departure time zone must be an IANA identifier of at most ${ROUTE_MAX_TZ_CHARS} characters (letters, digits, _ + - /) — read "${draft.departure_tz}"`,
    );
  }
  pushSpeedProblem(errors, "planned speed", draft.planned_speed_kn);

  return errors;
}

/**
 * Field-named refusals for a `route_waypoints_replace` payload — the form-side mirror of
 * `RouteWaypointInput::normalized()` and the 1000-entry cap in `src-tauri/src/route.rs`.
 * Every waypoint message is prefixed `waypoint N:` (1-based, the order the operator sees).
 */
export function validateRouteWaypoints(waypoints: ReadonlyArray<RouteWaypointInput>): string[] {
  const errors: string[] = [];
  if (waypoints.length > ROUTE_MAX_WAYPOINTS) {
    errors.push(
      `the waypoint list has ${waypoints.length} entries; the limit is ${ROUTE_MAX_WAYPOINTS}`,
    );
  }

  waypoints.forEach((waypoint, index) => {
    const local: string[] = [];
    pushTextProblem(local, "waypoint name", waypoint.name, ROUTE_MAX_FIELD_CHARS);
    pushTextProblem(local, "chart reference", waypoint.chart_ref, ROUTE_MAX_FIELD_CHARS);
    pushTextProblem(local, "waypoint notes", waypoint.notes, ROUTE_MAX_NOTES_CHARS);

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
    pushStopKindProblem(local, waypoint.stop_kind ?? "");
    pushHoldProblem(local, "hold hours", waypoint.hold_hours ?? null);

    for (const message of local) errors.push(`waypoint ${index + 1}: ${message}`);
  });

  return errors;
}

/** The route-defaults shape the setup and readiness gates read. */
export type RouteDefaults = Pick<
  Route,
  "name" | "default_calc_method" | "default_wp_symbol" | "planned_speed_kn" | "departure_tz"
> & { readonly notes?: string };

/**
 * What a route still needs before it can be PLOTTED on the chart — the same sentences the
 * drawer shows beside the field.  A route is plot-ready when this list is empty: a name, an
 * explicit calculation method, a waypoint symbol from the vocabulary, a planned speed, a
 * well-formed departure time zone and bounded notes.  Deliberately NOT here: waypoint count —
 * that is `routeReadiness`.
 */
export function routeSetupIssues(route: RouteDefaults): string[] {
  const issues: string[] = [];

  const name = route.name.trim();
  if (name.length === 0) {
    issues.push("name the route");
  } else {
    pushTextProblem(issues, "route name", name, ROUTE_MAX_FIELD_CHARS);
  }

  if (!ROUTE_CALC_METHODS.includes(route.default_calc_method)) {
    issues.push("choose a calculation method (mercator, great_circle or composite_gc)");
  }

  const symbol = route.default_wp_symbol.trim();
  if (symbol.length === 0) {
    issues.push("choose a waypoint symbol");
  } else if (!(WAYPOINT_SYMBOLS as readonly string[]).includes(symbol)) {
    issues.push(`the waypoint symbol "${symbol}" is not one of ${WAYPOINT_SYMBOLS.join(", ")}`);
  }

  if (route.planned_speed_kn === null) {
    issues.push("set a planned speed (kn)");
  } else {
    pushSpeedProblem(issues, "planned speed", route.planned_speed_kn);
  }

  if (!validTimeZone(route.departure_tz.trim())) {
    issues.push("the departure time zone must be an IANA identifier (e.g. Europe/Malta) or empty");
  }
  if (route.notes !== undefined) {
    pushTextProblem(issues, "notes", route.notes, ROUTE_MAX_NOTES_CHARS);
  }

  return issues;
}

/** The readiness verdict for one route: the setup issues, the waypoint refusals and the count. */
export interface RouteReadiness {
  readonly ready: boolean;
  readonly reasons: readonly string[];
}

/**
 * Whether a route may be turned into a voyage / plotted: its setup is clean (`routeSetupIssues`),
 * every waypoint passes the payload validation and there are at least two (a one-fix passage has
 * no leg).  `ready` is true exactly when `reasons` is empty — one list, one verdict.
 */
export function routeReadiness(
  route: RouteDefaults,
  waypoints: ReadonlyArray<RouteWaypointInput>,
): RouteReadiness {
  const reasons: string[] = [...routeSetupIssues(route), ...validateRouteWaypoints(waypoints)];
  if (waypoints.length === 0) {
    reasons.push("add waypoints — a route needs at least two");
  } else if (waypoints.length === 1) {
    reasons.push("add one more waypoint — a route needs at least two");
  }
  return { ready: reasons.length === 0, reasons };
}

/** One route's entry for the voyage-creation gate. */
export interface RouteGateEntry {
  readonly id: number;
  readonly name: string;
  readonly readiness: RouteReadiness;
}

/** The gate answer for "new voyage": allowed only when at least one route is ready. */
export interface RouteVoyageGate {
  readonly allowed: boolean;
  /** Why not, or `null` when allowed. */
  readonly reason: string | null;
  /** The first ready route — what the picker preselects. */
  readonly readyRouteId: number | null;
}

/**
 * The route-first workflow gate: a voyage is created FROM a ready route, so with no routes the
 * answer is "create a route in Routes first", and with routes but none ready it names the first
 * route's first reason.  The picker filters template routes out separately (`is_template`).
 */
export function routeVoyageGate(entries: ReadonlyArray<RouteGateEntry>): RouteVoyageGate {
  const ready = entries.find((entry) => entry.readiness.ready);
  if (ready) {
    return { allowed: true, reason: null, readyRouteId: ready.id };
  }
  if (entries.length === 0) {
    return {
      allowed: false,
      reason: "no route yet — create one in Routes before starting a voyage",
      readyRouteId: null,
    };
  }
  const first = entries[0];
  const firstReason = first.readiness.reasons[0] ?? "its setup is incomplete";
  return {
    allowed: false,
    reason: `no route is ready — "${first.name}": ${firstReason}`,
    readyRouteId: null,
  };
}

/**
 * The voyage gate for ONE route — the template refusal `routeVoyageGate`'s callers applied by hand,
 * then the readiness verdict.  Both the Voyages tab and the Route Details menu ask this one
 * function, so the refusal the operator reads cannot become two sentences.
 */
export function voyageGateForRoute(
  route: Route,
  waypoints: ReadonlyArray<RouteWaypointInput>,
): RouteVoyageGate {
  if (route.is_template) {
    return {
      allowed: false,
      reason: `"${route.name}" is a template route — pick a working route`,
      readyRouteId: null,
    };
  }
  return routeVoyageGate([
    { id: route.id, name: route.name, readiness: routeReadiness(route, waypoints) },
  ]);
}

const utf8Encoder = new TextEncoder();

/** FNV-1a 32-bit over the UTF-8 bytes, lowercase hex — the mirror of `fnv1a_hex` in Rust. */
function fnv1aUtf8Hex(text: string): string {
  let hash = 0x811c9dc5;
  for (const byte of utf8Encoder.encode(text)) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/** The waypoint fields the fingerprint reads (stored rows and inputs both satisfy it). */
export type FingerprintWaypoint = Pick<
  RouteWaypoint,
  | "name"
  | "lat"
  | "lon"
  | "leg_speed_kn"
  | "turn_radius_nm"
  | "xtd_port_nm"
  | "xtd_stbd_nm"
  | "chart_ref"
  | "radius_circle"
> & {
  /** V015 stop seam — optional so a V013-era fixture still fingerprints as `v1`. */
  readonly stop_kind?: string;
  readonly hold_hours?: number | null;
};

/** The route fields the fingerprint reads. */
export type FingerprintRoute = Pick<
  Route,
  "name" | "default_calc_method" | "default_wp_symbol" | "planned_speed_kn" | "departure_tz"
>;

/**
 * The route's change-detector fingerprint — the SAME canonical text and FNV-1a hash
 * `route_fingerprint` computes in `src-tauri/src/route.rs`, pinned to one golden vector on both
 * sides (`b6ae79dd` for the fixture in `check:voyage` and the Rust test).  Notes and timestamps
 * are excluded; the order of `waypoints` is its `seq_order`.  The voyage's "route changed" notice
 * compares the stored `voyage.route_fingerprint` with the current one.
 */
export function routeFingerprint(
  route: FingerprintRoute,
  waypoints: ReadonlyArray<FingerprintWaypoint>,
): string {
  const number = (value: number | null): string => (value === null ? "" : String(value));
  // The stop seam (V015) is versioned exactly as `fingerprint_text` in Rust is: `v1` while no
  // waypoint carries a stop or a hold (every existing fingerprint and the golden `b6ae79dd` stand),
  // `v2` the moment one does — which is the moment the passage's ETA maths actually changes.
  const v2 = waypoints.some(
    (waypoint) => (waypoint.stop_kind ?? "") !== "" || (waypoint.hold_hours ?? null) !== null,
  );
  const head = [
    v2 ? "v2" : "v1",
    route.default_calc_method,
    route.default_wp_symbol,
    number(route.planned_speed_kn),
    route.departure_tz,
    route.name,
  ].join("|");
  const rows = waypoints.map((waypoint, index) => {
    const fields = [
      // The array position IS the stored seq_order (contiguous 0..n-1, assigned by Rust).
      String(index),
      waypoint.name,
      String(waypoint.lat),
      String(waypoint.lon),
      number(waypoint.leg_speed_kn),
      number(waypoint.turn_radius_nm),
      number(waypoint.xtd_port_nm),
      number(waypoint.xtd_stbd_nm),
      waypoint.chart_ref,
      waypoint.radius_circle ? "1" : "0",
    ];
    if (v2) {
      fields.push(waypoint.stop_kind ?? "", number(waypoint.hold_hours ?? null));
    }
    return fields.join("|");
  });
  return fnv1aUtf8Hex([head, ...rows].join("\n"));
}

export type RouteFeatureKind = "route" | "waypoint";

export interface RouteLineProperties {
  readonly kind: "route";
}

export interface RouteWaypointProperties {
  readonly kind: "waypoint";
  readonly seqOrder: number;
  /** `Wpt 02 - Bollinger QR` — the label the chart overlay prints (`waypointLabel`). */
  readonly label: string;
}

/**
 * One leg's `Course` label as a **point** feature at the leg's visible midpoint: `Course 191°T`.
 *
 * The callout is three points on the same anchor — the arrow, this label and the `Dist` label —
 * straddling the trackline (`legCallout.ts` owns the angles and the offsets): the arrow and the
 * `Course` label on one side, `Dist 1.120 NM` on the other, so nothing is ever printed on top of
 * the dashed route line itself.
 */
export interface RouteLegCourseProperties {
  readonly kind: "leg-course";
  readonly seqOrder: number;
  /** `Course 191°T` — the whole-degree true course (`legCourseLabel`). */
  readonly label: string;
  /** `text-rotate` — the leg axis made readable (`legCalloutSpec().textRotationDeg`). */
  readonly textRotationDeg: number;
  /** `text-offset` in label-text ems, `[0, ±k]` — the side of the trackline this label sits on. */
  readonly offset: readonly [number, number];
}

/** One leg's `Dist` label — the same anchor and rotation, the opposite side of the trackline. */
export interface RouteLegDistanceProperties {
  readonly kind: "leg-distance";
  readonly seqOrder: number;
  /** `Dist 1.120 NM` — three-decimal nautical miles (`legDistanceLabel`). */
  readonly label: string;
  readonly textRotationDeg: number;
  readonly offset: readonly [number, number];
}

/**
 * One leg's **fletched arrow**: a registered image sprite rotated to the leg's true travel bearing
 * (`arrowRotationDeg`, the sprite pointing east at rest) and offset into the `Course` label's
 * column, parallel to the trackline.
 */
export interface RouteLegArrowProperties {
  readonly kind: "leg-arrow";
  readonly seqOrder: number;
  /** The leg's true course in degrees — what the arrow points along. */
  readonly bearingDegrees: number;
  /** `icon-rotate` — `bearingDegrees − 90`, the sprite's east-pointing frame. */
  readonly arrowRotationDeg: number;
  /** `icon-offset` in arrow-sprite ems, `[0, ±k]` — the `Course` column (when there is one). */
  readonly offset: readonly [number, number];
  /**
   * True in the mid-zoom band, where the leg gets the direction chevron **only** — a smaller
   * sprite on the trackline, with no `Course` / `Dist` labels beside it.
   */
  readonly compact: boolean;
}

/**
 * The fix the operator asked the chart to show — `Show on chart` on a Route Check finding, or the
 * waypoint card's `WPT NN` badge.  The overlay marks it with a ring, so a finding whose feature is
 * a single `point_symbols` mark (a 0.7-size icon at the detail floor, with no name of its own) is
 * findable once the chart has eased onto its coordinate.
 */
export interface RouteFocusProperties {
  readonly kind: "focus";
}

export type RouteFeatureProperties =
  | RouteLineProperties
  | RouteLegCourseProperties
  | RouteLegDistanceProperties
  | RouteLegArrowProperties
  | RouteFocusProperties
  | RouteWaypointProperties;

export interface RouteLineGeometry {
  readonly type: "LineString";
  readonly coordinates: ReadonlyArray<readonly [number, number]>;
}

export interface RoutePointGeometry {
  readonly type: "Point";
  readonly coordinates: readonly [number, number];
}

export interface RouteFeature {
  readonly type: "Feature";
  readonly properties: RouteFeatureProperties;
  readonly geometry: RouteLineGeometry | RoutePointGeometry;
}

export interface RouteFeatureCollection {
  readonly type: "FeatureCollection";
  readonly features: ReadonlyArray<RouteFeature>;
}

/**
 * One FeatureCollection for the `routepro-voyage` overlay: a single `LineString` through the
 * ordered waypoints (only with ≥ 2 drawable fixes) plus one `Point` per drawable waypoint, the
 * per-leg **callout** points (`leg-arrow`, `leg-course`, `leg-distance` — three points on the
 * leg's anchor, `legCallout.ts` owning the angles and offsets) and — when the caller passes one —
 * the `focus` fix the chart was asked to show.
 *
 * `anchors` is the leg's **visible** midpoint per leg index (`visibleLegAnchor`, computed by the
 * overlay from the live view).  An absent or null entry falls back to the leg's geographic
 * midpoint, which is what keeps the builder usable without a map (and what the unit tests pin).
 *
 * `calloutModes` is the visibility policy's answer per leg index (`selectVisibleLegCallouts`):
 * `"full"` draws the arrow with its `Course` and `Dist` labels, `"compact"` the direction chevron
 * only, `null` nothing at all.  An absent entry means `"full"`, so a caller with no view (the unit
 * tests, a report) still gets the complete callout for every leg.
 *
 * Waypoints are sorted by `seq_order`; a fix with an off-sphere coordinate cannot be drawn and is
 * omitted from the line, the points, the leg marks and the focus mark, so MapLibre never receives
 * an invalid position.
 */
export function routeFeatureCollection(
  waypoints: ReadonlyArray<
    Pick<RouteWaypoint, "seq_order" | "lat" | "lon"> & { readonly name?: string }
  >,
  calcMethod: VoyageCalcMethod = "mercator",
  focus: { readonly lat: number; readonly lon: number } | null = null,
  anchors: ReadonlyArray<LegAnchor | null | undefined> | null = null,
  calloutModes: ReadonlyArray<LegCalloutKind | null | undefined> | null = null,
): RouteFeatureCollection {
  const drawable = [...waypoints]
    .filter((waypoint) => validCoordinate(waypoint.lat, waypoint.lon))
    .sort((a, b) => a.seq_order - b.seq_order);

  const plan = routeLegs(
    { planned_speed_kn: null, default_calc_method: calcMethod },
    drawable.map((waypoint) => ({
      seq_order: waypoint.seq_order,
      lat: waypoint.lat,
      lon: waypoint.lon,
      leg_speed_kn: null,
    })),
  );

  const features: RouteFeature[] = [];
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
      properties: {
        kind: "waypoint",
        seqOrder: waypoint.seq_order,
        label: waypointLabel(waypoint.seq_order, waypoint.name ?? ""),
      },
      geometry: { type: "Point", coordinates: [waypoint.lon, waypoint.lat] as const },
    });
  }
  // One **point** per callout part, all three on the leg's own anchor: the fletched arrow and the
  // `Course` label on one side of the trackline, `Dist` on the other (`legCalloutSpec` owns the
  // angles and the offset signs).  Points, not a line-placed label: `symbol-spacing` repeats the
  // label along the line and MapLibre's line uprighting would flip text we meant to lie along the
  // trackline.
  for (const leg of plan.legs) {
    // The visibility policy's answer for this leg: `null` is "nothing at all", an absent entry is
    // "full" (a caller with no view — the tests, a report — still gets the complete callout).
    const requested = calloutModes ? calloutModes[leg.index] : "full";
    const mode: LegCalloutKind | null = requested === undefined ? "full" : requested;
    if (mode === null) continue;
    const anchor = anchors?.[leg.index] ?? null;
    const coordinates: readonly [number, number] = anchor
      ? ([anchor.lon, anchor.lat] as const)
      : legPointAt(leg.from, leg.to, LEG_LABEL_FRACTION);
    const hasCourse = leg.courseDeg !== null && Number.isFinite(leg.courseDeg);
    // A leg with no computable course draws both labels horizontal and puts the arrow nowhere: a
    // callout pointing along an invented bearing would be worse than no arrow.
    const spec = legCalloutSpec(hasCourse ? (leg.courseDeg as number) : 0);
    if (mode === "full") {
      features.push({
        type: "Feature",
        properties: {
          kind: "leg-course",
          seqOrder: leg.fromSeqOrder,
          label: legCourseLabel(leg.courseDeg),
          textRotationDeg: hasCourse ? spec.textRotationDeg : 0,
          offset: spec.courseOffset,
        },
        geometry: { type: "Point", coordinates },
      });
      features.push({
        type: "Feature",
        properties: {
          kind: "leg-distance",
          seqOrder: leg.fromSeqOrder,
          label: legDistanceLabel(leg.distanceNm),
          textRotationDeg: hasCourse ? spec.textRotationDeg : 0,
          offset: spec.distanceOffset,
        },
        geometry: { type: "Point", coordinates },
      });
    }
    if (hasCourse) {
      features.push({
        type: "Feature",
        properties: {
          kind: "leg-arrow",
          seqOrder: leg.fromSeqOrder,
          bearingDegrees: leg.courseDeg as number,
          arrowRotationDeg: spec.arrowRotationDeg,
          // A compact chevron sits on the trackline itself — no labels beside it to share a column
          // with, and its smaller sprite clears the line's casing on its own.
          offset: mode === "compact" ? ([0, 0] as const) : spec.arrowOffset,
          compact: mode === "compact",
        },
        geometry: { type: "Point", coordinates },
      });
    }
  }
  if (focus !== null && validCoordinate(focus.lat, focus.lon)) {
    features.push({
      type: "Feature",
      properties: { kind: "focus" },
      geometry: { type: "Point", coordinates: [focus.lon, focus.lat] as const },
    });
  }
  return { type: "FeatureCollection", features };
}

/** One leg as the live view sees it: where its callout anchors, and how long it is on screen. */
export interface RouteLegView {
  /** 0-based leg index (= the index of its FROM waypoint). */
  readonly index: number;
  /** The leg's **visible** midpoint in geographic coordinates (null when the leg is off the band). */
  readonly anchor: LegAnchor | null;
  /** The same anchor in screen pixels, or `null` when it has none. */
  readonly anchorPx: readonly [number, number] | null;
  /** The projected length of the whole leg in pixels (`selectVisibleLegCallouts`' span test). */
  readonly lengthPx: number;
}

/**
 * Every leg of a route as the current view sees it — the visible anchor (clipped to the chart's
 * central band), that anchor in screen pixels, and the leg's on-screen length.  This is the one
 * projection the callout policy needs; `selectVisibleLegCallouts` does all the deciding.
 */
export function routeLegViews(
  waypoints: ReadonlyArray<Pick<RouteWaypoint, "seq_order" | "lat" | "lon">>,
  calcMethod: VoyageCalcMethod = "mercator",
  view: LegAnchorView,
): RouteLegView[] {
  const drawable = [...waypoints]
    .filter((waypoint) => validCoordinate(waypoint.lat, waypoint.lon))
    .sort((a, b) => a.seq_order - b.seq_order);
  const plan = routeLegs(
    { planned_speed_kn: null, default_calc_method: calcMethod },
    drawable.map((waypoint) => ({
      seq_order: waypoint.seq_order,
      lat: waypoint.lat,
      lon: waypoint.lon,
      leg_speed_kn: null,
    })),
  );
  return plan.legs.map((leg) => {
    const from = { lat: leg.from.latitude, lon: leg.from.longitude };
    const to = { lat: leg.to.latitude, lon: leg.to.longitude };
    const anchor = visibleLegAnchor(from, to, view);
    const [x0, y0] = view.project(from.lat, from.lon);
    const [x1, y1] = view.project(to.lat, to.lon);
    const lengthPx = Math.hypot(x1 - x0, y1 - y0);
    return {
      index: leg.index,
      anchor,
      anchorPx: anchor === null ? null : view.project(anchor.lat, anchor.lon),
      lengthPx: Number.isFinite(lengthPx) ? lengthPx : 0,
    };
  });
}

/**
 * The **visible** midpoint of every leg of a route, in leg order (`index` = the leg's index) —
 * the anchors `routeFeatureCollection` hangs each leg's callout from.  A leg entirely outside the
 * chart's central band answers `null`, and the builder then falls back to the geographic midpoint.
 */
export function routeLegAnchors(
  waypoints: ReadonlyArray<Pick<RouteWaypoint, "seq_order" | "lat" | "lon">>,
  calcMethod: VoyageCalcMethod = "mercator",
  view: LegAnchorView,
): Array<LegAnchor | null> {
  return routeLegViews(waypoints, calcMethod, view).map((leg) => leg.anchor);
}

/**
 * A point along one leg for the overlay's own marks: the two fixes interpolated at `fraction` with
 * the longitude delta wrapped into (−180, 180], so a leg across ±180° marks its label and arrow on
 * the short side rather than in the middle of the Pacific.  A mark position only — the leg's
 * distance and course stay `routeLegs`' own geodesic values.
 */
function legPointAt(
  from: { readonly latitude: number; readonly longitude: number },
  to: { readonly latitude: number; readonly longitude: number },
  fraction: number,
): readonly [number, number] {
  const delta = ((to.longitude - from.longitude + 540) % 360) - 180;
  const longitude = ((from.longitude + delta * fraction + 540) % 360) - 180;
  return [longitude, from.latitude + (to.latitude - from.latitude) * fraction];
}

/** Where along the leg the fallback callout anchor sits when the overlay has no view to clip to. */
const LEG_LABEL_FRACTION = 0.5;

/**
 * The `Course` half of one leg's trackline callout: `Course 191°T` — the whole-degree true course
 * with its **`°`** and its course type.
 *
 * The type is `T` because that is what the number is: `routeLegs` computes the leg's initial
 * **true** bearing, and no magnetic-variation source is wired (the chart's `MAGVAR` is a text
 * label, not a value the app computes with), so a `°M` suffix would be a lie about the number
 * printed beside it.  A future variation source changes the suffix in this one place.
 *
 * An uncomputable course prints the shared placeholder with no type suffix, never a fabricated
 * zero and never a type for a course that does not exist.
 */
export function legCourseLabel(courseDeg: number | null): string {
  if (courseDeg === null || !Number.isFinite(courseDeg)) {
    return `Course ${TELEMETRY_PLACEHOLDER}`;
  }
  const whole = ((Math.round(courseDeg) % 360) + 360) % 360;
  return `Course ${String(whole).padStart(3, "0")}\u00b0T`;
}

/**
 * The `Dist` half of one leg's trackline callout: `Dist 1.120 NM` — the same three-decimal
 * nautical miles the waypoint card prints (`formatRouteDistanceCard`), or the shared placeholder.
 */
export function legDistanceLabel(distanceNm: number | null): string {
  return `Dist ${formatRouteDistanceCard(distanceNm)}`;
}

/**
 * The chart label for one route waypoint — `Wpt 02 - Bollinger QR`: the 1-based sequence padded
 * to two digits, then the waypoint's name.  A nameless fix is just `Wpt 02` (never a dangling
 * separator), and a long name is printed as stored (MapLibre clips, this does not abbreviate).
 */
export function waypointLabel(seqOrder: number, name: string): string {
  const sequence = String(seqOrder + 1).padStart(2, "0");
  const trimmed = name.trim();
  return trimmed === "" ? `Wpt ${sequence}` : `Wpt ${sequence} - ${trimmed}`;
}

/** True when a waypoint carries at least one per-leg override. */
export function waypointHasOverride(
  waypoint: Pick<RouteWaypointInput, "leg_speed_kn" | "turn_radius_nm" | "xtd_port_nm" | "xtd_stbd_nm">,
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
 * `xtd_port_nm` and `xtd_stbd_nm` cleared to `null` (its speed falls back to the route default);
 * every other field — name, position, chart reference, notes, radius circle — and the row order
 * are preserved, so the `seq_order` Rust assigns from array position on the next
 * `route_waypoints_replace` is the same order.  A reset is a whole-list replace (there is no
 * partial-update command): the caller sends this list through `replaceRouteWaypoints`.
 */
export function resetWaypointOverrides<
  T extends Pick<RouteWaypointInput, "leg_speed_kn" | "turn_radius_nm" | "xtd_port_nm" | "xtd_stbd_nm">,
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

/** The editable form of a stored waypoint (the draft carries no id / route_id / seq_order). */
export function waypointInputFromRecord(waypoint: RouteWaypoint): RouteWaypointInput {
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
    radius_circle: waypoint.radius_circle,
    stop_kind: waypoint.stop_kind,
    hold_hours: waypoint.hold_hours,
    symbol: waypoint.symbol,
  };
}

/** A blank waypoint draft at a fix — the one shape the editors and the plot tool build. */
export function blankWaypoint(lat: number, lon: number, name = ""): RouteWaypointInput {
  return {
    name,
    lat,
    lon,
    leg_speed_kn: null,
    turn_radius_nm: null,
    xtd_port_nm: null,
    xtd_stbd_nm: null,
    chart_ref: "",
    notes: "",
    radius_circle: false,
    stop_kind: "",
    hold_hours: null,
    symbol: "",
  };
}

/**
 * Reverses a route's waypoint list for the **Reverse Route** duplicate — never an in-place flip.
 *
 * Returns a NEW list whose index IS the new `seq_order`, built from two rules that follow the
 * schema's own meaning of each field:
 *
 *   • **Waypoint fields stay with their waypoint** — `name`, `lat`, `lon`, `turn_radius_nm`,
 *     `radius_circle`, `chart_ref`, `notes`, `stop_kind` and `hold_hours` all describe the fix, so
 *     the reversed row is the same fix at a new position.
 *   • **Leg fields move with the leg, and `xtd_port_nm` ↔ `xtd_stbd_nm` swap** — the overrides
 *     (`leg_speed_kn`, `xtd_port_nm`, `xtd_stbd_nm`) describe the leg INTO a waypoint.  Reversing
 *     turns the original leg `j-1 → j` into the leg whose target is the original waypoint `j-1`
 *     (new index `n - j`), and the reverse heading makes the old port side the new starboard side.
 *     The original first waypoint's leg fields described no leg (legs start at index 1), so they
 *     are dropped rather than re-attached to the last leg of the reversed route.
 *
 * `seq_order` is not on the input: the array position is the order Rust stamps.
 */
export function reverseRouteWaypoints<T extends RouteWaypointInput>(
  waypoints: ReadonlyArray<T>,
): RouteWaypointInput[] {
  const count = waypoints.length;
  const reversed: RouteWaypointInput[] = new Array(count);
  for (let index = 0; index < count; index += 1) {
    // The fix at this new position — identity fields only, its leg fields cleared for now.
    const source = waypoints[count - 1 - index];
    reversed[index] = {
      name: source.name,
      lat: source.lat,
      lon: source.lon,
      leg_speed_kn: null,
      turn_radius_nm: source.turn_radius_nm,
      xtd_port_nm: null,
      xtd_stbd_nm: null,
      chart_ref: source.chart_ref,
      notes: source.notes,
      radius_circle: source.radius_circle,
      stop_kind: source.stop_kind,
      hold_hours: source.hold_hours,
      symbol: source.symbol,
    };
  }
  // Re-attach each reversed leg's overrides to the waypoint the reversed leg arrives at, with the
  // port / starboard sides swapped for the reversed heading.
  for (let j = 1; j < count; j += 1) {
    const original = waypoints[j];
    const target = reversed[count - j];
    target.leg_speed_kn = original.leg_speed_kn;
    target.xtd_port_nm = original.xtd_stbd_nm;
    target.xtd_stbd_nm = original.xtd_port_nm;
  }
  return reversed;
}

/**
 * Value equality for two waypoint drafts: same length, same own keys, same primitive values.  The
 * commit path uses it so a blur on an untouched field never costs a write.
 */
export function waypointsEqual(
  a: ReadonlyArray<RouteWaypointInput>,
  b: ReadonlyArray<RouteWaypointInput>,
): boolean {
  if (a.length !== b.length) return false;
  return a.every((row, index) => {
    const other = b[index];
    if (row === other) return true;
    const left = row as unknown as Record<string, unknown>;
    const right = other as unknown as Record<string, unknown>;
    const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
    for (const key of keys) {
      if (left[key] !== right[key]) return false;
    }
    return true;
  });
}

/**
 * A route name that is not already taken: the base name itself, or `"<base> (2)"`, `"(3)"` … for
 * the first free suffix (the `duplicate_route_record` ` (copy)` shape, but numbered so a run of
 * new routes never collides).  Trimmed to the field cap from the LEFT of the suffix search, so the
 * suffix is never cut off.
 */
export function uniqueRouteName(base: string, existing: ReadonlyArray<string>): string {
  const taken = new Set(existing.map((name) => name.trim()));
  const trimmed = base.trim();
  if (!taken.has(trimmed)) return trimmed;
  for (let suffix = 2; suffix < 10_000; suffix += 1) {
    const tail = ` (${suffix})`;
    const room = Math.max(1, ROUTE_MAX_FIELD_CHARS - tail.length);
    const candidate = `${[...trimmed].slice(0, room).join("").trimEnd()}${tail}`;
    if (!taken.has(candidate)) return candidate;
  }
  return trimmed;
}

/**
 * The upstream waypoint to preselect in "Insert waypoint after:" for a fix clicked on the chart.
 *
 * The clicked fix is compared with every leg of the draft in a local equirectangular frame (the
 * distances involved are the click-to-leg gap, so the projection is exact enough): the leg with
 * the closest segment wins and its FROM waypoint is the answer — the upstream end of that leg.
 * A route with a single waypoint inserts after it (index 0); an empty route has nothing to insert
 * after (`null`).
 */
export function nearestUpstreamIndex(
  waypoints: ReadonlyArray<{ readonly lat: number; readonly lon: number }>,
  lat: number,
  lon: number,
): number | null {
  const count = waypoints.length;
  if (count === 0) return null;
  if (count === 1) return 0;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return 0;
  const nmPerDegLat = 60;
  const nmPerDegLon = 60 * Math.cos((lat * Math.PI) / 180);
  /** Distance from the origin to the segment a→b (both relative to the clicked fix). */
  const originToSegment = (
    a: { x: number; y: number },
    b: { x: number; y: number },
  ): number => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSq = dx * dx + dy * dy;
    if (lengthSq === 0) return Math.hypot(a.x, a.y);
    // Closest point on a→b to the origin is `a + t·(b - a)`; the origin is at t = -a·d / |d|².
    const t = Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / lengthSq));
    return Math.hypot(a.x + t * dx, a.y + t * dy);
  };
  let bestIndex = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let index = 0; index < count - 1; index += 1) {
    const from = waypoints[index];
    const to = waypoints[index + 1];
    const a = { x: (from.lon - lon) * nmPerDegLon, y: (from.lat - lat) * nmPerDegLat };
    const b = { x: (to.lon - lon) * nmPerDegLon, y: (to.lat - lat) * nmPerDegLat };
    const distance = originToSegment(a, b);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestIndex = index;
    }
  }
  return bestIndex;
}

/**
 * Swaps a passage's departure / destination labels — the port half of a reversed passage.  Routes
 * and their waypoints carry no port labels at V013 (only a voyage has `departure_port` /
 * `destination_port`), so this is the seam a voyage-level reverse will call; today it is a pure
 * helper with its own pinned test and nothing silently claims a swap happened.
 */
export function swapPassagePorts<T extends { departure_port: string; destination_port: string }>(
  passage: T,
): T {
  return {
    ...passage,
    departure_port: passage.destination_port,
    destination_port: passage.departure_port,
  };
}

/* ---- Routes tab filtering and ordering (pure; the section owns the state) -------------------- */

/** The Routes tab's date filter: everything, a rolling window, or one calendar year. */
export type RouteDateFilter =
  | "all"
  | "last-month"
  | "last-3-months"
  | "last-6-months"
  | `year:${number}`;

/**
 * Rolling-window lengths in **days** — a month is thirty days here, stated rather than implied, so
 * the cutoff is exact arithmetic on epoch seconds and needs no calendar.
 */
const ROUTE_DATE_WINDOW_DAYS: Record<string, number> = {
  "last-month": 30,
  "last-3-months": 91,
  "last-6-months": 182,
};

/** The fixed date-filter entries, in display order; the year entries follow them. */
export const ROUTE_DATE_FILTERS: ReadonlyArray<{ value: RouteDateFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "last-month", label: "Last month" },
  { value: "last-3-months", label: "Last 3 months" },
  { value: "last-6-months", label: "Last 6 months" },
];

/**
 * The date-filter choices: the four fixed windows plus one entry per local year a route was last
 * edited in, and the current year — newest year first.  `currentYear` is passed in, so the
 * derivation stays pure (no clock read inside this module).
 */
export function routeDateFilterOptions(
  routes: ReadonlyArray<Pick<RouteSummary, "updated_epoch_secs">>,
  currentYear: number,
): ReadonlyArray<{ value: RouteDateFilter; label: string }> {
  const years = new Set<number>([currentYear]);
  for (const route of routes) {
    if (!Number.isFinite(route.updated_epoch_secs) || route.updated_epoch_secs <= 0) continue;
    const year = new Date(route.updated_epoch_secs * 1000).getFullYear();
    if (Number.isFinite(year)) years.add(year);
  }
  return [
    ...ROUTE_DATE_FILTERS,
    ...[...years]
      .sort((a, b) => b - a)
      .map((year) => ({ value: `year:${year}` as RouteDateFilter, label: String(year) })),
  ];
}

/** True when a route's last-edit stamp falls inside the chosen window or calendar year. */
export function routeMatchesDateFilter(
  updatedEpochSecs: number,
  filter: RouteDateFilter,
  nowEpochSecs: number,
): boolean {
  if (filter === "all") return true;
  if (filter.startsWith("year:")) {
    const year = Number(filter.slice("year:".length));
    if (!Number.isFinite(year) || !Number.isFinite(updatedEpochSecs) || updatedEpochSecs <= 0) {
      return false;
    }
    return new Date(updatedEpochSecs * 1000).getFullYear() === year;
  }
  const days = ROUTE_DATE_WINDOW_DAYS[filter];
  if (days === undefined) return true;
  return updatedEpochSecs >= nowEpochSecs - days * 86_400;
}

/** The Routes tab's ordering vocabulary. */
export type RouteSort = "date-newest" | "date-oldest" | "name-az";

/** The sort choices, in display order. */
export const ROUTE_SORTS: ReadonlyArray<{ value: RouteSort; label: string }> = [
  { value: "date-newest", label: "Date (newest)" },
  { value: "date-oldest", label: "Date (oldest)" },
  { value: "name-az", label: "Name (A–Z)" },
];

/**
 * The list in the chosen order (a copy — the caller's array is never mutated).  Name ordering is a
 * plain case-insensitive code-unit comparison: `localeCompare` is banned in this pure module, and
 * the route id is the deterministic tie-break in every ordering.
 */
export function sortRouteSummaries<
  T extends Pick<RouteSummary, "id" | "name" | "updated_epoch_secs">,
>(routes: ReadonlyArray<T>, sort: RouteSort): T[] {
  const ordered = [...routes];
  if (sort === "name-az") {
    ordered.sort((a, b) => {
      const left = a.name.toLowerCase();
      const right = b.name.toLowerCase();
      if (left < right) return -1;
      if (left > right) return 1;
      return a.id - b.id;
    });
    return ordered;
  }
  if (sort === "date-oldest") {
    ordered.sort((a, b) => a.updated_epoch_secs - b.updated_epoch_secs || a.id - b.id);
    return ordered;
  }
  ordered.sort((a, b) => b.updated_epoch_secs - a.updated_epoch_secs || b.id - a.id);
  return ordered;
}

/* ---- Route build defaults: what a new route starts from and a dropped waypoint inherits ------- */

/**
 * The operator's route-build defaults — the values a new route is created with and every waypoint
 * dropped or inserted in Route-Build mode inherits.  `speedKn` is the route's `planned_speed_kn`
 * AND each new waypoint's `leg_speed_kn`; the two clearances and the turn radius are per-waypoint
 * columns (`route_waypoints.xtd_port_nm`, `xtd_stbd_nm`, `turn_radius_nm`); `wpSymbol` is the
 * route's `default_wp_symbol` and the new waypoint's own `symbol`.  (Named `RouteBuildDefaults` so
 * it never collides with `RouteDefaults` — the readiness-gate shape above.)
 */
export interface RouteBuildDefaults {
  readonly speedKn: number;
  readonly xtdPortNm: number;
  readonly xtdStbdNm: number;
  readonly turnRadiusNm: number;
  readonly wpSymbol: string;
}

/** The built-in defaults: 10 kn, 0.5 nm XTD each side, 0.1 nm turn radius, `wp_circle`. */
export const DEFAULT_ROUTE_BUILD_DEFAULTS: RouteBuildDefaults = {
  speedKn: 10,
  xtdPortNm: 0.5,
  xtdStbdNm: 0.5,
  turnRadiusNm: 0.1,
  wpSymbol: "wp_circle",
};

/** The editable text of the defaults form (a dialog owns strings, never numbers). */
export interface RouteBuildDefaultsText {
  speedKn: string;
  xtdPortNm: string;
  xtdStbdNm: string;
  turnRadiusNm: string;
  wpSymbol: string;
}

/** The form text for a stored defaults record. */
export function routeBuildDefaultsText(defaults: RouteBuildDefaults): RouteBuildDefaultsText {
  return {
    speedKn: String(defaults.speedKn),
    xtdPortNm: String(defaults.xtdPortNm),
    xtdStbdNm: String(defaults.xtdStbdNm),
    turnRadiusNm: String(defaults.turnRadiusNm),
    wpSymbol: defaults.wpSymbol,
  };
}

/** True when `symbol` names a waypoint glyph in the vocabulary. */
function isWaypointSymbol(symbol: string): symbol is WaypointSymbol {
  return (WAYPOINT_SYMBOLS as ReadonlyArray<string>).includes(symbol);
}

/**
 * Parses the defaults form.  Every number is required and bounded (speed over 0 and at most
 * 60 kn; the two XTDs and the turn radius 0..1000 nm) and the symbol must be one of
 * `WAYPOINT_SYMBOLS`; the first refusal names the field.
 */
export function parseRouteBuildDefaults(text: RouteBuildDefaultsText): {
  value: RouteBuildDefaults | null;
  failure: string | null;
} {
  const numeric = (raw: string): number => {
    const trimmed = raw.trim();
    if (trimmed === "") return Number.NaN;
    return Number.parseFloat(trimmed);
  };
  const speedKn = numeric(text.speedKn);
  if (!Number.isFinite(speedKn) || speedKn <= 0 || speedKn > ROUTE_MAX_SPEED_KN) {
    return {
      value: null,
      failure: `the default speed must be over 0 and at most ${ROUTE_MAX_SPEED_KN} kn`,
    };
  }
  const xtdPortNm = numeric(text.xtdPortNm);
  const xtdStbdNm = numeric(text.xtdStbdNm);
  const turnRadiusNm = numeric(text.turnRadiusNm);
  for (const [label, value] of [
    ["XTD port", xtdPortNm],
    ["XTD starboard", xtdStbdNm],
    ["turn radius", turnRadiusNm],
  ] as const) {
    if (!Number.isFinite(value) || value < 0 || value > ROUTE_MAX_CLEARANCE_NM) {
      return { value: null, failure: `the default ${label} must be 0..${ROUTE_MAX_CLEARANCE_NM} nm` };
    }
  }
  if (!isWaypointSymbol(text.wpSymbol)) {
    return { value: null, failure: "pick one of the listed waypoint symbols" };
  }
  return {
    value: { speedKn, xtdPortNm, xtdStbdNm, turnRadiusNm, wpSymbol: text.wpSymbol },
    failure: null,
  };
}

/**
 * The waypoint a new fix creates under the operator's defaults: `blankWaypoint` with the defaults
 * stamped on — the leg's governing speed, both cross-track limits, the turn radius and the glyph.
 */
export function waypointFromBuildDefaults(
  lat: number,
  lon: number,
  name: string,
  defaults: RouteBuildDefaults,
): RouteWaypointInput {
  return {
    ...blankWaypoint(lat, lon, name),
    leg_speed_kn: defaults.speedKn,
    turn_radius_nm: defaults.turnRadiusNm,
    xtd_port_nm: defaults.xtdPortNm,
    xtd_stbd_nm: defaults.xtdStbdNm,
    symbol: defaults.wpSymbol,
  };
}

/**
 * The waypoint a new fix creates when **Copy previous values** is ON: the previous waypoint's leg
 * fields (`leg_speed_kn`, `turn_radius_nm`, `xtd_port_nm`, `xtd_stbd_nm`) copied verbatim, with the
 * operator's build defaults for everything else (name, fix, glyph and the other blank columns).  A
 * `null` in a copied field stays `null` — the leg then inherits the route default, exactly as the
 * previous waypoint's does.  With no previous waypoint (`null` — the first waypoint of a route) this
 * is `waypointFromBuildDefaults`.
 */
export function waypointCopyingPrevious(
  lat: number,
  lon: number,
  name: string,
  defaults: RouteBuildDefaults,
  previous: Pick<
    RouteWaypointInput,
    "leg_speed_kn" | "turn_radius_nm" | "xtd_port_nm" | "xtd_stbd_nm"
  > | null,
): RouteWaypointInput {
  const base = waypointFromBuildDefaults(lat, lon, name, defaults);
  if (previous === null) {
    return base;
  }
  return {
    ...base,
    leg_speed_kn: previous.leg_speed_kn,
    turn_radius_nm: previous.turn_radius_nm,
    xtd_port_nm: previous.xtd_port_nm,
    xtd_stbd_nm: previous.xtd_stbd_nm,
  };
}






