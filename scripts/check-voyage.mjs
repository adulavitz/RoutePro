/**
 * Voyage gate — Voyage Plan Milestone 1 (`src/voyage.ts`, V011 schema, `src-tauri/src/voyage.rs`).
 *
 * Five things this gate exists to catch, none of which `npx tsc --noEmit` can see:
 *
 *   1. **Leg maths agreement.**  `voyageLegs` must agree with the measurement tools' geodesic
 *      helpers (`haversineMetres`, `initialTrueBearingDeg`) — one distance, one course — and the
 *      nm conversion, cumulative sums, speed-override precedence and ETA arithmetic must hold.
 *   2. **No `NaN` crosses the boundary.**  A coincident pair yields `courseDeg: null` (never the
 *      bearing helper's NaN), an off-sphere fix makes the leg uncomputable (`null`s, never NaN),
 *      an unknown speed or an unplanned ETD answers `null` — and the formatters print the shared
 *      placeholder for every one of them.
 *   3. **Validation parity.**  `validateVoyageDraft` / `validateVoyageWaypoints` refuse the same
 *      values the Rust `normalized()` refuses, naming the field; `src/types.ts` mirrors every
 *      Rust field name (snake_case, Rule 11).
 *   4. **Schema honesty.**  V011 carries the constraints the contract promises (cascade FK,
 *      status vocabulary, lat/lon CHECKs, deterministic `(voyage_id, seq_order)` order) and NO
 *      derived columns — course, distance, elapsed and ETA are computed, never stored.
 *   5. **Overlay boundary.**  `routepro-voyage` is the third tool-overlay source, excluded from the
 *      display plan's source measurement by `isToolOverlaySourceId`.
 *
 * Run directly: `npm run check:voyage`.  TS modules are imported through Node's type stripping,
 * exactly as `check-chart-telemetry.mjs` does.
 */
import fs, { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { METRES_PER_NAUTICAL_MILE, TELEMETRY_PLACEHOLDER } from "../src/chartTelemetry.ts";
import {
  EARTH_MEAN_RADIUS_M,
  MEASUREMENT_SOURCE_ID,
  formatBearingTrue,
  formatMeasureDistance,
  haversineMetres,
  initialTrueBearingDeg,
} from "../src/chartMeasure.ts";
import {
  VOYAGE_CALC_METHODS,
  VOYAGE_MAX_DRAFT_M,
  VOYAGE_MAX_FIELD_CHARS,
  VOYAGE_MAX_SYMBOL_CHARS,
  VOYAGE_MAX_TZ_CHARS,
  VOYAGE_MAX_WAYPOINTS,
  VOYAGE_SOURCE_ID,
  VOYAGE_STATUSES,
  formatVoyageCourse,
  formatVoyageDistance,
  formatVoyageElapsed,
  resetWaypointOverrides,
  resolveCalcMethod,
  validateVoyageDraft,
  validateVoyageWaypoints,
  voyageFeatureCollection,
  voyageLegs,
  waypointHasOverride,
  waypointInputFromRecord,
} from "../src/voyage.ts";
import {
  WAYPOINT_SYMBOLS,
  routeFingerprint,
  routeReadiness,
  routeSetupIssues,
  routeVoyageGate,
  validateRouteDraft,
} from "../src/route.ts";
import { VRM_EBL_SOURCE_ID, isToolOverlaySourceId } from "../src/vrmEbl.ts";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => fs.readFileSync(path.join(REPO_ROOT, relative), "utf8");

const problems = [];
let checks = 0;
/** Counts one assertion; a false condition is recorded with its message. */
function check(condition, message) {
  checks += 1;
  if (!condition) problems.push(message);
}
const close = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < 1e-9;

/** Every numeric field of a plan must be a finite number or null — NaN must never appear. */
function planIsNanFree(plan) {
  const values = [plan.totalNm, plan.totalHours, plan.etaEpochSecs];
  for (const leg of plan.legs) {
    values.push(
      leg.courseDeg,
      leg.distanceNm,
      leg.cumulativeNm,
      leg.speedKn,
      leg.elapsedHours,
      leg.cumulativeHours,
      leg.etaEpochSecs,
    );
  }
  return values.every((value) => value === null || Number.isFinite(value));
}

/* ------------------------------------------------------------- 1 — leg maths -- */

const wp = (seq_order, lat, lon, leg_speed_kn = null) => ({ seq_order, lat, lon, leg_speed_kn });
const voyage = { planned_etd_epoch_secs: 1_800_000_000, planned_speed_kn: 12 };

const A = { longitude: 14.5, latitude: 35.9 };
const B = { longitude: 14.6, latitude: 36.0 };
const expectedNm = haversineMetres(A, B) / METRES_PER_NAUTICAL_MILE;
const expectedCourse = initialTrueBearingDeg(A, B);

const simple = voyageLegs(voyage, [wp(0, 35.9, 14.5), wp(1, 36.0, 14.6)]);
check(simple.legs.length === 1, "two waypoints make exactly one leg");
const leg = simple.legs[0];
check(
  close(leg.distanceNm, expectedNm),
  `the leg distance must match haversine (${leg.distanceNm} vs ${expectedNm})`,
);
check(close(leg.courseDeg, expectedCourse), "the leg course must match initialTrueBearingDeg");
check(leg.speedKn === 12, "a leg without an override takes the voyage default speed");
check(close(leg.elapsedHours, expectedNm / 12), "elapsed hours = distance / speed");
check(close(leg.cumulativeHours, leg.elapsedHours), "the first leg's cumulative hours equal its own");
check(close(simple.totalNm, expectedNm), "the passage total is the last cumulative distance");
check(close(simple.totalHours, expectedNm / 12), "the passage total hours is the last cumulative hours");
check(
  simple.etaEpochSecs === Math.round(1_800_000_000 + (expectedNm / 12) * 3600),
  `the ETA is ETD + elapsed seconds, rounded to an integer (got ${simple.etaEpochSecs})`,
);
check(Number.isInteger(simple.etaEpochSecs), "the ETA is a whole epoch second");
check(
  leg.fromSeqOrder === 0 && leg.toSeqOrder === 1 && leg.index === 0,
  "legs carry their waypoint pair",
);

// Speed override beats the voyage default; legs chain cumulatively.
const chain = voyageLegs(voyage, [
  wp(0, 35.9, 14.5),
  wp(1, 36.0, 14.6, 5),
  wp(2, 36.1, 14.7),
]);
check(chain.legs.length === 2, "three waypoints make two legs");
check(chain.legs[0].speedKn === 5, "a leg override beats the voyage default");
check(chain.legs[1].speedKn === 12, "a leg without an override still takes the default");
check(
  close(chain.legs[1].cumulativeNm, chain.legs[0].distanceNm + chain.legs[1].distanceNm),
  "cumulative distance sums the legs",
);
check(
  close(chain.legs[1].cumulativeHours, chain.legs[0].elapsedHours + chain.legs[1].elapsedHours),
  "cumulative hours sum the legs",
);

// An unusable override (0, NaN) falls back to the voyage default rather than poisoning the leg.
const zeroOverride = voyageLegs(voyage, [wp(0, 35.9, 14.5), wp(1, 36.0, 14.6, 0)]);
check(zeroOverride.legs[0].speedKn === 12, "a zero leg override falls back to the voyage default");
const nanOverride = voyageLegs(voyage, [wp(0, 35.9, 14.5), wp(1, 36.0, 14.6, Number.NaN)]);
check(nanOverride.legs[0].speedKn === 12, "a NaN leg override falls back to the voyage default");

// No speed anywhere: distances stand, every time figure is honestly null.
const noSpeed = voyageLegs(
  { planned_etd_epoch_secs: 1_800_000_000, planned_speed_kn: null },
  [wp(0, 35.9, 14.5), wp(1, 36.0, 14.6)],
);
check(close(noSpeed.legs[0].distanceNm, expectedNm), "a speed-less leg still measures its distance");
check(noSpeed.legs[0].speedKn === null, "an unstated speed is null, not zero");
check(noSpeed.legs[0].elapsedHours === null, "an unstated speed yields no elapsed hours");
check(noSpeed.totalHours === null, "an unstated speed yields no passage hours");
check(noSpeed.etaEpochSecs === null, "an unstated speed yields no ETA");
check(close(noSpeed.totalNm, expectedNm), "the passage distance survives an unstated speed");

// One unknown-speed leg makes cumulative hours null from that leg onward — never a partial sum:
// a later leg with its own override must not resurrect a total that skipped the first leg.
const partial = voyageLegs(
  { planned_etd_epoch_secs: 1_800_000_000, planned_speed_kn: null },
  [wp(0, 35.9, 14.5), wp(1, 36.0, 14.6), wp(2, 36.1, 14.7, 5)],
);
check(partial.legs[0].elapsedHours === null, "the speed-less first leg has no elapsed hours");
check(partial.legs[1].speedKn === 5, "the third waypoint's override still governs the second leg");
check(partial.legs[1].elapsedHours !== null, "the second leg can still state its own hours");
check(
  partial.legs[1].cumulativeHours === null && partial.totalHours === null,
  "a cumulative total stays null after an unknown-speed leg (no partial sums)",
);
check(
  partial.legs[1].etaEpochSecs === null && partial.etaEpochSecs === null,
  "the ETA stays null after an unknown-speed leg",
);

// ETD 0 ("not planned") yields no ETA while elapsed hours stay computable.
const noEtd = voyageLegs(
  { planned_etd_epoch_secs: 0, planned_speed_kn: 12 },
  [wp(0, 35.9, 14.5), wp(1, 36.0, 14.6)],
);
check(
  noEtd.legs[0].etaEpochSecs === null && noEtd.etaEpochSecs === null,
  "an unplanned ETD yields no ETA",
);
check(noEtd.totalHours !== null, "an unplanned ETD still leaves the elapsed hours");

/* ------------------------------------------------ 2 — no NaN crosses the line -- */

// Coincident waypoints: the bearing helper answers NaN, the leg must answer null.
const coincident = voyageLegs(voyage, [wp(0, 35.9, 14.5), wp(1, 35.9, 14.5)]);
check(coincident.legs[0].courseDeg === null, "coincident waypoints have a null course, never NaN");
check(coincident.legs[0].distanceNm === 0, "coincident waypoints are zero nautical miles apart");
check(coincident.legs[0].elapsedHours === 0, "a zero-distance leg at a stated speed takes zero hours");
check(planIsNanFree(coincident), "a coincident waypoint plan contains no NaN");

// An off-sphere fix makes the leg uncomputable: nulls, not NaN, and no partial totals.
const offSphere = voyageLegs(voyage, [wp(0, 91, 14.5), wp(1, 36.0, 14.6), wp(2, 36.1, 14.7)]);
check(offSphere.legs[0].distanceNm === null, "an off-sphere fix yields a null distance");
check(offSphere.legs[0].courseDeg === null, "an off-sphere fix yields a null course");
check(
  offSphere.legs[1].cumulativeNm === null && offSphere.totalNm === null,
  "cumulative distance stays null after an off-sphere fix",
);
check(
  offSphere.totalHours === null && offSphere.etaEpochSecs === null,
  "time totals stay null after an off-sphere fix",
);
check(planIsNanFree(offSphere), "an off-sphere plan contains no NaN");

// Out-of-order input still yields seq-ordered legs (the sort is defensive).
const shuffled = voyageLegs(voyage, [wp(2, 36.1, 14.7), wp(0, 35.9, 14.5), wp(1, 36.0, 14.6)]);
check(
  shuffled.legs[0].fromSeqOrder === 0 && shuffled.legs[0].toSeqOrder === 1,
  "the first leg runs from seq 0 to seq 1 whatever order the array arrived in",
);
check(
  shuffled.legs[1].fromSeqOrder === 1 && shuffled.legs[1].toSeqOrder === 2,
  "the second leg runs from seq 1 to seq 2",
);

// Fewer than two waypoints has no leg — every total is null, never a fabricated zero.
for (const waypoints of [[], [wp(0, 35.9, 14.5)]]) {
  const empty = voyageLegs(voyage, waypoints);
  check(empty.legs.length === 0, "fewer than two waypoints produce no leg");
  check(
    empty.totalNm === null && empty.totalHours === null && empty.etaEpochSecs === null,
    "fewer than two waypoints produce null totals, not zeros",
  );
}
check(planIsNanFree(simple) && planIsNanFree(chain) && planIsNanFree(noSpeed), "leg maths is NaN-free");

/* ------------------------------------------------------------- 3 — formatters -- */

check(formatVoyageCourse(null) === TELEMETRY_PLACEHOLDER, "a null course prints the placeholder");
check(formatVoyageCourse(Number.NaN) === TELEMETRY_PLACEHOLDER, "a NaN course prints the placeholder");
check(formatVoyageCourse(expectedCourse) === formatBearingTrue(expectedCourse), "a course reuses formatBearingTrue");
check(formatVoyageDistance(null) === TELEMETRY_PLACEHOLDER, "a null distance prints the placeholder");
check(
  formatVoyageDistance(expectedNm) ===
    formatMeasureDistance(expectedNm * METRES_PER_NAUTICAL_MILE, "nm"),
  "a distance reuses formatMeasureDistance",
);
check(formatVoyageElapsed(null) === TELEMETRY_PLACEHOLDER, "a null elapsed time prints the placeholder");
check(formatVoyageElapsed(-1) === TELEMETRY_PLACEHOLDER, "a negative elapsed time prints the placeholder");
check(formatVoyageElapsed(1.5) === "1 h 30 m", "1.5 h prints 1 h 30 m");
check(formatVoyageElapsed(0.5) === "30 m", "0.5 h prints 30 m");
check(formatVoyageElapsed(3) === "3 h", "3 h prints 3 h");
check(formatVoyageElapsed(0) === "0 m", "0 h prints 0 m");

/* ------------------------------------------------------------- 4 — validation -- */

const validWaypoint = {
  name: "WP1",
  lat: 35.9,
  lon: 14.5,
  leg_speed_kn: null,
  turn_radius_nm: null,
  xtd_port_nm: null,
  xtd_stbd_nm: null,
  chart_ref: "",
  notes: "",
  radius_circle: false,
};

/** A voyage dossier draft (V013 — the passage data; the route carries the geometry + defaults). */
const validDraft = {
  route_id: 1,
  name: "Voyage one",
  departure_port: "Valletta",
  destination_port: "Marsaxlokk",
  planned_etd_epoch_secs: 1_800_000_000,
  planned_eta_epoch_secs: 1_800_003_600,
  departure_tz: "Europe/Malta",
  arrival_tz: "Europe/Rome",
  fore_draft_m: 5.2,
  aft_draft_m: 5.6,
  mean_draft_m: 5.4,
  lightest_draft_m: 5.1,
  notes: "",
};

/** A route draft (V013 — the defaults; the waypoints are the ordered geometry). */
const validRouteDraft = {
  name: "Passage one",
  default_calc_method: "great_circle",
  default_wp_symbol: "wp_circle",
  planned_speed_kn: 12,
  departure_tz: "Europe/Malta",
  is_template: false,
  notes: "",
};

check(validateVoyageDraft(validDraft).length === 0, "a valid voyage draft produces no refusal");
check(validateRouteDraft(validRouteDraft).length === 0, "a valid route draft produces no refusal");
check(validateVoyageWaypoints([validWaypoint, validWaypoint]).length === 0, "valid waypoints produce no refusal");
check(VOYAGE_STATUSES.join(",") === "draft,active,archived", "the status vocabulary stays draft/active/archived");

const draftErrors = (patch) => validateVoyageDraft({ ...validDraft, ...patch });
check(draftErrors({ name: "   " }).some((m) => m.includes("name is required")), "a blank name is refused");
check(
  draftErrors({ departure_port: "X".repeat(VOYAGE_MAX_FIELD_CHARS + 1) }).some((m) =>
    m.includes("departure port"),
  ),
  "an over-long port is refused by name",
);
check(draftErrors({ route_id: 0 }).some((m) => m.includes("needs a route")), "a voyage without a route is refused");
check(
  draftErrors({ planned_etd_epoch_secs: 1_800_000_000_000 }).some((m) => m.includes("milliseconds")),
  "a millisecond-scale ETD is refused",
);
check(draftErrors({ planned_etd_epoch_secs: -5 }).some((m) => m.includes("ETD")), "a negative ETD is refused");
check(draftErrors({ planned_eta_epoch_secs: -5 }).some((m) => m.includes("ETA")), "a negative ETA is refused");
check(
  draftErrors({ departure_tz: "Europe Malta" }).some((m) => m.includes("departure time zone")),
  "a time zone with a space is refused",
);
check(
  draftErrors({ arrival_tz: "A".repeat(VOYAGE_MAX_TZ_CHARS + 1) }).some((m) =>
    m.includes("arrival time zone"),
  ),
  "an over-long time zone is refused",
);
check(draftErrors({ fore_draft_m: -1 }).some((m) => m.includes("fore draft")), "a negative draft is refused");
check(
  draftErrors({ lightest_draft_m: VOYAGE_MAX_DRAFT_M + 1 }).some((m) =>
    m.includes("lightest draft"),
  ),
  "an over-limit draft is refused",
);
check(
  draftErrors({ mean_draft_m: Number.NaN }).some((m) => m.includes("mean draft")),
  "a NaN draft is refused",
);
check(
  validateVoyageDraft({ ...validDraft, fore_draft_m: null, lightest_draft_m: null }).length === 0,
  "an unrecorded draft stays null and valid (never a fabricated zero)",
);

// V013 — the route defaults.
const routeErrors = (patch) => validateRouteDraft({ ...validRouteDraft, ...patch });
check(
  VOYAGE_CALC_METHODS.join(",") === "mercator,great_circle,composite_gc",
  "the calc-method vocabulary stays mercator / great_circle / composite_gc",
);
check(
  validateRouteDraft({ ...validRouteDraft, default_calc_method: "" }).length === 0,
  "an absent calc method takes the schema default (mercator)",
);
check(
  routeErrors({ default_calc_method: "rhumb" }).some((m) => m.includes("calculation method")),
  "a calc method outside the vocabulary is refused",
);
check(
  validateRouteDraft({ ...validRouteDraft, default_wp_symbol: "W".repeat(VOYAGE_MAX_SYMBOL_CHARS) })
    .length === 0,
  "a waypoint symbol at the field limit is accepted",
);
check(
  routeErrors({ default_wp_symbol: "W".repeat(VOYAGE_MAX_SYMBOL_CHARS + 1) }).some((m) =>
    m.includes("waypoint symbol"),
  ),
  "an over-long waypoint symbol is refused",
);
check(routeErrors({ name: "   " }).some((m) => m.includes("route name is required")), "a blank route name is refused");
check(routeErrors({ planned_speed_kn: 0 }).some((m) => m.includes("planned speed")), "a zero route speed is refused");
check(routeErrors({ planned_speed_kn: 61 }).some((m) => m.includes("planned speed")), "a 61 kn route speed is refused");
check(
  routeErrors({ planned_speed_kn: Number.NaN }).some((m) => m.includes("planned speed")),
  "a NaN route speed is refused",
);
check(
  routeErrors({ departure_tz: "Europe Malta" }).some((m) => m.includes("departure time zone")),
  "a route time zone with a space is refused",
);

const waypointErrors = (patch) => validateVoyageWaypoints([{ ...validWaypoint, ...patch }]);
check(
  waypointErrors({ lat: 91 })
    .some((m) => m.includes("waypoint 1") && m.includes("latitude")),
  "a latitude off the sphere is refused and names the waypoint",
);
check(
  waypointErrors({ lon: 181 }).some((m) => m.includes("longitude")),
  "a longitude off the sphere is refused",
);
check(waypointErrors({ leg_speed_kn: 0 }).some((m) => m.includes("leg speed")), "a zero leg speed is refused");
check(waypointErrors({ xtd_port_nm: -1 }).some((m) => m.includes("port XTD")), "a negative port XTD is refused");
check(
  waypointErrors({ turn_radius_nm: 1001 }).some((m) => m.includes("turn radius")),
  "an over-limit turn radius is refused",
);
check(
  validateVoyageWaypoints(Array.from({ length: VOYAGE_MAX_WAYPOINTS + 1 }, () => validWaypoint)).some((m) =>
    m.includes("limit is 1000"),
  ),
  "a waypoint list past the cap is refused",
);

/* -------------------------------------------- 4b — gates and the fingerprint -- */

check(
  WAYPOINT_SYMBOLS.join(",") === "wp_circle,wp_triangle,wp_diamond,wp_cross",
  "the waypoint-symbol vocabulary stays the four text glyphs",
);
const readyRoute = { ...validRouteDraft };
const twoWaypoints = [validWaypoint, { ...validWaypoint, name: "WP2", lat: 36.1, lon: 14.7 }];
check(routeSetupIssues(readyRoute).length === 0, "a complete route setup raises no issue");
check(
  routeSetupIssues({ ...readyRoute, planned_speed_kn: null }).some((m) => m.includes("planned speed")),
  "an unstated planned speed is a setup issue",
);
check(
  routeSetupIssues({ ...readyRoute, default_wp_symbol: "" }).some((m) => m.includes("waypoint symbol")),
  "an unset waypoint symbol is a setup issue",
);
check(
  routeSetupIssues({ ...readyRoute, default_wp_symbol: "s57-xyz" }).some((m) => m.includes("not one of")),
  "a waypoint symbol outside the vocabulary is a setup issue",
);
check(
  routeSetupIssues({ ...readyRoute, name: "  " }).some((m) => m.includes("name the route")),
  "a nameless route setup is an issue",
);
check(
  routeReadiness(readyRoute, twoWaypoints).ready &&
    routeReadiness(readyRoute, twoWaypoints).reasons.length === 0,
  "a complete route with two valid waypoints is ready",
);
check(
  !routeReadiness(readyRoute, [validWaypoint]).ready &&
    routeReadiness(readyRoute, [validWaypoint]).reasons.some((m) => m.includes("at least two")),
  "a one-waypoint route is not ready",
);
check(
  !routeReadiness(readyRoute, []).ready &&
    routeReadiness(readyRoute, []).reasons.some((m) => m.includes("at least two")),
  "a route with no waypoints is not ready",
);
check(
  !routeReadiness({ ...readyRoute, name: " " }, twoWaypoints).ready,
  "a route with a nameless setup is not ready",
);

const gateNone = routeVoyageGate([]);
check(
  !gateNone.allowed && gateNone.reason.includes("no route yet") && gateNone.readyRouteId === null,
  "the voyage gate refuses with no routes and names Routes",
);
const gateReady = routeVoyageGate([
  { id: 4, name: "Passage one", readiness: routeReadiness(readyRoute, twoWaypoints) },
]);
check(
  gateReady.allowed && gateReady.readyRouteId === 4 && gateReady.reason === null,
  "the voyage gate allows a ready route and preselects it",
);
const gateBlocked = routeVoyageGate([
  { id: 4, name: "Passage one", readiness: routeReadiness(readyRoute, [validWaypoint]) },
]);
check(
  !gateBlocked.allowed &&
    gateBlocked.reason.includes("Passage one") &&
    gateBlocked.reason.includes("at least two"),
  "the voyage gate names the first route and its first reason",
);

// The shared golden fingerprint vector — the same value the Rust test asserts (b6ae79dd).
const goldenRoute = {
  name: "Passage one",
  default_calc_method: "great_circle",
  default_wp_symbol: "wp_circle",
  planned_speed_kn: 12.5,
  departure_tz: "Europe/Malta",
};
const goldenWaypoints = [
  { ...validWaypoint, name: "Start", lat: 35.9, lon: 14.5, leg_speed_kn: 8 },
  {
    ...validWaypoint,
    name: "End",
    lat: 36.1,
    lon: 14.7,
    turn_radius_nm: 0.3,
    xtd_port_nm: 1.5,
    xtd_stbd_nm: 2,
    chart_ref: "101",
    radius_circle: true,
  },
];
check(
  routeFingerprint(goldenRoute, goldenWaypoints) === "b6ae79dd",
  `routeFingerprint must match the shared golden vector (got ${routeFingerprint(goldenRoute, goldenWaypoints)})`,
);
check(
  routeFingerprint({ ...goldenRoute, notes: "a longer note" }, goldenWaypoints) === "b6ae79dd",
  "route notes are excluded from the fingerprint",
);
check(
  routeFingerprint(goldenRoute, [{ ...goldenWaypoints[0], lat: 35.91 }, goldenWaypoints[1]]) !==
    "b6ae79dd",
  "moving a waypoint moves the fingerprint",
);

/* --------------------------------------------------------------- 5 — GeoJSON -- */

const collection = voyageFeatureCollection([wp(1, 36.0, 14.6), wp(0, 35.9, 14.5)]);
check(collection.type === "FeatureCollection", "the builder answers a FeatureCollection");
check(collection.features.length === 3, "two waypoints build one route line and two points");
const route = collection.features.find((feature) => feature.properties.kind === "route");
check(route !== undefined && route.geometry.type === "LineString", "the route feature is a LineString");
check(
  JSON.stringify(route.geometry.coordinates) === JSON.stringify([[14.5, 35.9], [14.6, 36.0]]),
  "the route line follows seq_order, whatever order the array arrived in",
);
const points = collection.features.filter((feature) => feature.properties.kind === "waypoint");
check(points.length === 2, "every drawable waypoint is a Point feature");
check(
  points[0].properties.seqOrder === 0 && points[1].properties.seqOrder === 1,
  "waypoint features carry their seqOrder",
);
check(voyageFeatureCollection([]).features.length === 0, "an empty waypoint list builds no features");
check(voyageFeatureCollection([wp(0, 35.9, 14.5)]).features.length === 1, "one waypoint is one Point, no line");
const withInvalid = voyageFeatureCollection([wp(0, 35.9, 14.5), wp(1, 91, 14.5), wp(2, 36.0, 14.6)]);
check(
  withInvalid.features.filter((feature) => feature.properties.kind === "waypoint").length === 2,
  "an off-sphere waypoint is not drawable and is omitted from the points",
);
const invalidRoute = withInvalid.features.find((feature) => feature.properties.kind === "route");
check(
  JSON.stringify(invalidRoute.geometry.coordinates) === JSON.stringify([[14.5, 35.9], [14.6, 36.0]]),
  "the route line skips the off-sphere waypoint",
);

/* -------------------------------------------------------------- 6 — boundary -- */

check(VOYAGE_SOURCE_ID === "routepro-voyage", "VOYAGE_SOURCE_ID must stay routepro-voyage");
check(isToolOverlaySourceId(VOYAGE_SOURCE_ID), "isToolOverlaySourceId must cover routepro-voyage");
check(
  isToolOverlaySourceId(MEASUREMENT_SOURCE_ID) && isToolOverlaySourceId(VRM_EBL_SOURCE_ID),
  "isToolOverlaySourceId must still cover the measurement and VRM/EBL sources",
);
check(!isToolOverlaySourceId("chart") && !isToolOverlaySourceId("chart-coverage"), "chart sources are not tool overlays");

/* ----------------------------------------------------------- 7 — static needles -- */

const schema = read("src-tauri/migrations/V011__voyage_plan.sql");
for (const needle of [
  "CREATE TABLE voyages",
  "CREATE TABLE voyage_waypoints",
  "REFERENCES voyages(id) ON DELETE CASCADE",
  "CHECK (status IN ('draft', 'active', 'archived'))",
  "CHECK (lat >= -90",
  "CHECK (lon >= -180",
  "UNIQUE INDEX voyage_waypoints_order ON voyage_waypoints (voyage_id, seq_order)",
]) {
  check(schema.includes(needle), `V011 must carry: ${needle}`);
}
// Statements only — the comment header explains what is NOT stored and names those words.
const schemaStatements = schema
  .split(/\r?\n/)
  .filter((line) => !line.trimStart().startsWith("--"))
  .join("\n");
for (const derived of ["course", "distance", "elapsed", "cumulative", "eta_epoch"]) {
  check(
    !schemaStatements.toLowerCase().includes(derived),
    `V011 must not store a derived value (found "${derived}") — it is computed on the fly`,
  );
}

const dbRs = read("src-tauri/src/db.rs");
check(dbRs.includes('name: "V011__voyage_plan.sql"') && dbRs.includes("version: 11"), "db.rs must register V011");

// V012 — the voyage-level defaults and expected drafts.
const schemaV012 = read("src-tauri/migrations/V012__voyage_plan_defaults.sql");
for (const needle of [
  "ALTER TABLE voyages ADD COLUMN default_calc_method",
  "CHECK (default_calc_method IN ('mercator', 'great_circle', 'composite_gc'))",
  "ALTER TABLE voyages ADD COLUMN default_wp_symbol",
  "ALTER TABLE voyages ADD COLUMN departure_tz",
  "ALTER TABLE voyages ADD COLUMN arrival_tz",
  "ALTER TABLE voyages ADD COLUMN fore_draft_m REAL",
  "ALTER TABLE voyages ADD COLUMN aft_draft_m REAL",
  "ALTER TABLE voyages ADD COLUMN mean_draft_m REAL",
  "ALTER TABLE voyages ADD COLUMN lightest_draft_m REAL",
]) {
  check(schemaV012.includes(needle), `V012 must carry: ${needle}`);
}
for (const draftColumn of ["fore_draft_m", "aft_draft_m", "mean_draft_m", "lightest_draft_m"]) {
  check(
    schemaV012.includes(`${draftColumn} IS NULL OR (${draftColumn} >= 0 AND ${draftColumn} <= 100)`),
    `V012 must keep ${draftColumn} nullable with a 0–100 m CHECK (never a fabricated zero)`,
  );
}
check(
  dbRs.includes('name: "V012__voyage_plan_defaults.sql"') && dbRs.includes("version: 12"),
  "db.rs must register V012",
);

// V013 — the Routes / Voyages split: routes + route_waypoints become the reusable planning
// product, the re-homed voyages table is the dossier (route FK RESTRICT, fingerprint, audit PDF).
const schemaV013 = read("src-tauri/migrations/V013__routes_and_voyages.sql");
for (const needle of [
  "CREATE TABLE routes",
  "CREATE TABLE route_waypoints",
  "REFERENCES routes(id) ON DELETE CASCADE",
  "UNIQUE INDEX route_waypoints_order ON route_waypoints (route_id, seq_order)",
  "CREATE TABLE voyages",
  "route_id                INTEGER NOT NULL REFERENCES routes(id) ON DELETE RESTRICT",
  "route_fingerprint       TEXT    NOT NULL DEFAULT ''",
  "CHECK (status IN ('draft', 'active', 'archived'))",
  "radius_circle  INTEGER NOT NULL DEFAULT 0 CHECK (radius_circle IN (0, 1))",
  "CHECK (is_template IN (0, 1))",
  "audit_pdf_relative_path TEXT    NOT NULL DEFAULT ''",
  "audit_pdf_bytes         INTEGER NOT NULL DEFAULT 0 CHECK (audit_pdf_bytes >= 0)",
  "audit_pdf_sha256        TEXT    NOT NULL DEFAULT ''",
  "closed_epoch_secs       INTEGER NOT NULL DEFAULT 0",
  "INSERT INTO routes",
  "INSERT INTO route_waypoints",
  "DROP TABLE voyage_waypoints",
  "DROP TABLE voyages",
]) {
  check(schemaV013.includes(needle), `V013 must carry: ${needle}`);
}
const schemaV013Statements = schemaV013
  .split(/\r?\n/)
  .filter((line) => !line.trimStart().startsWith("--"))
  .join("\n");
// The dossier's `planned_eta_epoch_secs` is a PLANNED INPUT (the voyage's own ETA), so the derived
// scan looks for the computed-figure words only.
for (const derived of ["course", "distance", "elapsed", "cumulative"]) {
  check(
    !schemaV013Statements.toLowerCase().includes(derived),
    `V013 must not store a derived value (found "${derived}") — it is computed on the fly`,
  );
}
check(
  dbRs.includes('name: "V013__routes_and_voyages.sql"') && dbRs.includes("version: 13"),
  "db.rs must register V013",
);
check(
  dbRs.includes("fn v013_turns_a_v012_voyage_into_a_route_and_an_empty_dossier_table"),
  "db.rs must carry the V013 forward-migration test",
);

const libRs = read("src-tauri/src/lib.rs");
check(libRs.includes("mod voyage;"), "lib.rs must declare `mod voyage;`");
check(libRs.includes("mod route;"), "lib.rs must declare `mod route;`");
for (const command of [
  "voyage_list",
  "voyage_get",
  "voyage_create",
  "voyage_update",
  "voyage_delete",
  "voyage_acknowledge_route",
  "close_voyage",
]) {
  check(libRs.includes(`voyage::${command}`), `lib.rs must register voyage::${command}`);
}
for (const command of [
  "route_list",
  "route_get",
  "route_create",
  "route_update",
  "route_delete",
  "route_duplicate",
  "route_waypoints_replace",
]) {
  check(libRs.includes(`route::${command}`), `lib.rs must register route::${command}`);
}
check(
  !libRs.includes("voyage::voyage_waypoints_replace"),
  "lib.rs must no longer register voyage_waypoints_replace (waypoints belong to route_waypoints_replace)",
);

const voyageRs = read("src-tauri/src/voyage.rs");
for (const command of [
  "pub async fn voyage_list",
  "pub async fn voyage_get",
  "pub async fn voyage_create",
  "pub async fn voyage_update",
  "pub async fn voyage_delete",
  "pub async fn voyage_acknowledge_route",
  "pub async fn close_voyage",
]) {
  check(voyageRs.includes(command), `voyage.rs must define ${command}`);
}
check(!voyageRs.includes("voyage_waypoints_replace"), "voyage.rs must not define voyage_waypoints_replace");
check(
  voyageRs.includes("pub(crate) fn close_voyage_record") && voyageRs.includes("fn audit_spec") && voyageRs.includes("fn sha256_hex"),
  "voyage.rs must bake the audit PDF (close_voyage_record + audit_spec + sha256_hex)",
);
check(
  voyageRs.includes("report::render(&spec)") && voyageRs.includes("db::flush_to_disk"),
  "close_voyage must render through report.rs and flush to disk",
);

const routeRs = read("src-tauri/src/route.rs");
for (const command of [
  "pub async fn route_list",
  "pub async fn route_get",
  "pub async fn route_create",
  "pub async fn route_update",
  "pub async fn route_delete",
  "pub async fn route_duplicate",
  "pub async fn route_waypoints_replace",
]) {
  check(routeRs.includes(command), `route.rs must define ${command}`);
}
check(
  routeRs.includes('rename_all = "camelCase"'),
  "route_waypoints_replace must declare its camelCase arg",
);
check(
  routeRs.includes("pub(crate) fn route_fingerprint") && routeRs.includes('"b6ae79dd"'),
  "route.rs must define the fingerprint and pin the shared golden vector",
);
check(
  routeRs.includes("ON DELETE RESTRICT") || routeRs.includes("is used by {used} voyage(s)"),
  "route_delete must refuse a route a voyage still uses",
);

// Field-name parity: every record field exists in the Rust structs AND the TS mirror (Rule 11).
const typesTs = read("src/types.ts");
const rustSources = `${voyageRs}\n${routeRs}`;
for (const field of [
  "name",
  "route_id",
  "route_fingerprint",
  "departure_port",
  "destination_port",
  "planned_etd_epoch_secs",
  "planned_eta_epoch_secs",
  "planned_speed_kn",
  "status",
  "created_epoch_secs",
  "updated_epoch_secs",
  "seq_order",
  "leg_speed_kn",
  "turn_radius_nm",
  "xtd_port_nm",
  "xtd_stbd_nm",
  "chart_ref",
  "waypoint_count",
  "default_calc_method",
  "default_wp_symbol",
  "departure_tz",
  "arrival_tz",
  "fore_draft_m",
  "aft_draft_m",
  "mean_draft_m",
  "lightest_draft_m",
  "is_template",
  "radius_circle",
  "audit_pdf_relative_path",
  "audit_pdf_bytes",
  "audit_pdf_sha256",
  "closed_epoch_secs",
  "route_name",
]) {
  check(rustSources.includes(`pub ${field}:`), `route.rs / voyage.rs must declare the field ${field}`);
  check(typesTs.includes(field), `src/types.ts must mirror the field ${field}`);
}
check(!rustSources.includes("pub vessel_id:"), "vessel_id left the voyage record with V013 (the vessel table owns identity)");

/* --------------------------------------------- 8 — M2 reset, calc method, wiring -- */

const wpInput = (patch = {}) => ({ ...validWaypoint, ...patch });
const toRadiansGate = (degrees) => (degrees * Math.PI) / 180;
const three = [
  wpInput({ name: "A", leg_speed_kn: 8, turn_radius_nm: 0.3 }),
  wpInput({ name: "B", lat: 36.0, lon: 14.6 }),
  wpInput({ name: "C", lat: 36.1, lon: 14.7, xtd_port_nm: 1.5, xtd_stbd_nm: 2 }),
];
check(waypointHasOverride(three[0]) && !waypointHasOverride(three[1]) && waypointHasOverride(three[2]), "waypointHasOverride reports the four override fields only");
const selectedReset = resetWaypointOverrides(three, [0]);
check(selectedReset[0].leg_speed_kn === null && selectedReset[0].turn_radius_nm === null, "resetting a selected row clears its leg speed and turn radius");
check(selectedReset[0].name === "A" && selectedReset[0].lat === three[0].lat, "a reset keeps name, position, chart ref and notes");
check(selectedReset[1] === three[1], "an unselected row is untouched (same object, same overrides)");
check(selectedReset[2] === three[2], "resetting one row leaves the other rows' overrides intact");
check(JSON.stringify(selectedReset.map((row) => row.name)) === JSON.stringify(["A", "B", "C"]), "a reset preserves the row order (seq_order stays the array order)");
check(three[0].leg_speed_kn === 8, "the reset returns a new list — the input is not mutated");
const allReset = resetWaypointOverrides(three, "all");
check(allReset.every((row) => !waypointHasOverride(row)), "the route-wide reset clears every override");
const mapped = waypointInputFromRecord({ id: 9, route_id: 4, seq_order: 2, name: "WP", lat: 35.9, lon: 14.5, leg_speed_kn: 7, turn_radius_nm: null, xtd_port_nm: null, xtd_stbd_nm: null, chart_ref: "101", notes: "n", radius_circle: true });
check(!("id" in mapped) && !("seq_order" in mapped) && mapped.name === "WP" && mapped.leg_speed_kn === 7 && mapped.radius_circle === true, "the draft shape drops id / route_id / seq_order and keeps the editable fields (incl. radius_circle)");

check(resolveCalcMethod(undefined) === "great_circle", "an absent calc method keeps the M1 great-circle maths");
check(resolveCalcMethod("rhumb") === "great_circle", "an unknown calc method falls back to great_circle");
check(resolveCalcMethod("mercator") === "mercator", "a valid calc method passes through");

// Due-east leg on one parallel: the Mercator (rhumb) course is 090° and the distance is
// R·cos(φ)·Δλ; the great-circle distance over the same pair is shorter.
const dLon = toRadiansGate(14.6 - 14.5);
const mercatorEast = voyageLegs({ planned_etd_epoch_secs: 0, planned_speed_kn: 12, default_calc_method: "mercator" }, [wp(0, 35.9, 14.5), wp(1, 35.9, 14.6)]);
const expectedRhumbNm = (EARTH_MEAN_RADIUS_M * Math.cos(toRadiansGate(35.9)) * dLon) / METRES_PER_NAUTICAL_MILE;
check(close(mercatorEast.legs[0].distanceNm, expectedRhumbNm), `a due-east rhumb leg is R·cos(φ)·Δλ (${mercatorEast.legs[0].distanceNm} vs ${expectedRhumbNm})`);
check(close(mercatorEast.legs[0].courseDeg, 90), `a due-east rhumb course is 090° (got ${mercatorEast.legs[0].courseDeg})`);
const gcEastNm = haversineMetres({ longitude: 14.5, latitude: 35.9 }, { longitude: 14.6, latitude: 35.9 }) / METRES_PER_NAUTICAL_MILE;
check(mercatorEast.legs[0].distanceNm > gcEastNm, `the rhumb east leg is longer than the great-circle one over the same pair (${mercatorEast.legs[0].distanceNm} vs ${gcEastNm})`);
// Due-north leg: the rhumb course is 000° and the distance is R·Δφ.
const mercatorNorth = voyageLegs({ planned_etd_epoch_secs: 0, planned_speed_kn: null, default_calc_method: "mercator" }, [wp(0, 35.9, 14.5), wp(1, 36.0, 14.5)]);
check(close(mercatorNorth.legs[0].courseDeg, 0), "a due-north rhumb course is 000°");
const expectedNorthNm = (EARTH_MEAN_RADIUS_M * toRadiansGate(0.1)) / METRES_PER_NAUTICAL_MILE;
check(close(mercatorNorth.legs[0].distanceNm, expectedNorthNm), "a due-north rhumb leg is R·Δφ");
// An explicit argument overrides the voyage default; a voyage without a stored method keeps M1.
const overridden = voyageLegs({ planned_etd_epoch_secs: 0, planned_speed_kn: 12, default_calc_method: "great_circle" }, [wp(0, 35.9, 14.5), wp(1, 35.9, 14.6)], "mercator");
check(close(overridden.legs[0].distanceNm, expectedRhumbNm), "an explicit calcMethod argument beats the voyage default");
check(close(simple.legs[0].distanceNm, expectedNm), "a voyage without a stored method keeps the great-circle maths");
// Coincident + composite: no NaN; composite_gc equals the great-circle geometry (documented shortcut).
const mercatorCoincident = voyageLegs({ planned_etd_epoch_secs: 0, planned_speed_kn: 12, default_calc_method: "mercator" }, [wp(0, 35.9, 14.5), wp(1, 35.9, 14.5)]);
check(mercatorCoincident.legs[0].courseDeg === null && mercatorCoincident.legs[0].distanceNm === 0, "a coincident rhumb leg has a null course and zero distance");
check(planIsNanFree(mercatorEast) && planIsNanFree(mercatorCoincident), "the Mercator maths is NaN-free");
const composite = voyageLegs({ planned_etd_epoch_secs: 0, planned_speed_kn: 12, default_calc_method: "composite_gc" }, [wp(0, 35.9, 14.5), wp(1, 36.0, 14.6)]);
check(close(composite.legs[0].distanceNm, expectedNm), "composite_gc currently uses the great-circle leg maths (documented shortcut)");

// Static wiring — the guarded doors, the providers, the overlay, the drawer and the chart.
const apiTs = read("src/voyageApi.ts");
for (const needle of ["safeInvokeDetailed", '"voyage_list"', '"voyage_get"', '"voyage_create"', '"voyage_update"', '"voyage_delete"', '"voyage_acknowledge_route"', '"close_voyage"', "export async function loadVoyageList", "export async function acknowledgeVoyageRoute", "export async function closeVoyage"]) {
  check(apiTs.includes(needle), `voyageApi.ts must provide ${needle}`);
}
check(!apiTs.includes("@tauri-apps/api") && !/\binvoke\(/.test(apiTs), "voyageApi.ts must go through the guarded bridge only (no raw invoke)");
check(!apiTs.includes("voyage_waypoints_replace"), "voyageApi.ts must not call voyage_waypoints_replace — waypoints belong to routeApi.ts");

const routeApiTs = read("src/routeApi.ts");
for (const needle of ["safeInvokeDetailed", '"route_list"', '"route_get"', '"route_create"', '"route_update"', '"route_delete"', '"route_duplicate"', '"route_waypoints_replace"', "routeId", "export async function replaceRouteWaypoints", "export async function duplicateRoute"]) {
  check(routeApiTs.includes(needle), `routeApi.ts must provide ${needle}`);
}
check(!routeApiTs.includes("@tauri-apps/api") && !/\binvoke\(/.test(routeApiTs), "routeApi.ts must go through the guarded bridge only (no raw invoke)");

const providerTs = read("src/voyageProvider.tsx");
for (const needle of ["export function VoyageProvider", "export function useVoyage", "acknowledgeVoyageRoute", "closeVoyage", "routeChanged", "useVoyage must be called inside"]) {
  check(providerTs.includes(needle), `voyageProvider.tsx must provide ${needle}`);
}
const routeProviderTs = read("src/routeProvider.tsx");
for (const needle of ["export function RouteProvider", "export function useRoute", "resetWaypointOverrides", "validateRouteWaypoints", "replaceRouteWaypoints", "useRoute must be called inside"]) {
  check(routeProviderTs.includes(needle), `routeProvider.tsx must provide ${needle}`);
}

const overlayTs = read("src/voyageOverlay.ts");
for (const needle of ['"voyage-line-casing"', '"voyage-line"', '"voyage-vertex"', "export const VOYAGE_LAYER_IDS", "styleReady", "map.getStyle()", 'map.on("style.load", onStyleLoad)', 'map.on("idle", onIdle)', "voyageFeatureCollection(waypoints)", "setData("]) {
  check(overlayTs.includes(needle), `voyageOverlay.ts must provide ${needle}`);
}
const overlayCode = overlayTs
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .split(/\r?\n/)
  .map((line) => line.replace(/\/\/.*$/, ""))
  .join("\n");
check(!overlayCode.includes("isStyleLoaded"), "voyageOverlay.ts must not gate installs on map.isStyleLoaded() — probe map.getStyle() (the styleReady lesson)");
check(!overlayCode.includes("queryRenderedFeatures"), "voyageOverlay.ts must not query features — ChartView keeps the single query");
check(!overlayCode.includes("map.setStyle("), "voyageOverlay.ts must not rebuild the chart style");

const drawerTs = read("src/components/SetupDrawer.tsx");
check(
  drawerTs.includes('const ROUTES_TABS: ReadonlyArray<RoutesTab> = [') &&
    drawerTs.includes('{ id: "routes", label: "Routes" }') &&
    drawerTs.includes('{ id: "route-details", label: "Route Details" }') &&
    drawerTs.includes('{ id: "voyages", label: "Voyages" }') &&
    drawerTs.includes('{ id: "voyage-details", label: "Voyage Details" }') &&
    drawerTs.includes('id: "routes-voyages"') &&
    drawerTs.includes('label: "Routes & Voyages"'),
  "SetupDrawer must carry the Routes & Voyages module with its four tabs",
);
for (const section of [
  "SetupRoutesSection",
  "SetupRouteDetailsSection",
  "SetupVoyagesSection",
  "SetupVoyageDetailsSection",
]) {
  check(
    drawerTs.includes(`import { ${section} } from "./${section}";`) &&
      drawerTs.includes(`<${section} />`),
    `SetupDrawer must mount ${section} for the Routes & Voyages tabs`,
  );
}
check(
  !drawerTs.includes("voyage-planning") && !drawerTs.includes("SetupVoyageSection"),
  "SetupDrawer must no longer reference voyage-planning / SetupVoyageSection (replaced by Routes & Voyages)",
);
check(
  existsSync(path.join(REPO_ROOT, "src/components/WaypointPropertiesModal.tsx")),
  "src/components/WaypointPropertiesModal.tsx must exist (the shared waypoint editor)",
);
check(
  !existsSync(path.join(REPO_ROOT, "src/components/SetupVoyageSection.tsx")),
  "SetupVoyageSection.tsx must be gone — its editor lives in SetupRouteDetailsSection",
);

const modalTs = read("src/components/WaypointPropertiesModal.tsx");
for (const needle of [
  "export function WaypointPropertiesModal",
  "validateRouteWaypoints",
  "radius_circle: radiusCircle",
  "onApply(next)",
  "<Modal",
]) {
  check(modalTs.includes(needle), `WaypointPropertiesModal.tsx must provide ${needle}`);
}
check(
  !modalTs.includes("@tauri-apps/api") && !/\binvoke\(/.test(modalTs),
  "WaypointPropertiesModal.tsx performs no data access of its own",
);

/* ---- the Routes & Voyages sections (each owns its tab, no raw data access) ---- */
const routesSectionTs = read("src/components/SetupRoutesSection.tsx");
for (const needle of ["useRoute()", "route.create(", "route.duplicate(", "route.remove(", "aria-disabled"]) {
  check(routesSectionTs.includes(needle), `SetupRoutesSection.tsx must provide ${needle}`);
}
const routeDetailsTs = read("src/components/SetupRouteDetailsSection.tsx");
for (const needle of [
  "useRoute()",
  "routeLegs(",
  "routeReadiness(",
  "validateRouteDraft(",
  "validateRouteWaypoints(",
  "resetOverrides([index])",
  'resetOverrides("all")',
  "route.save()",
  "route.update(",
  "aria-disabled",
]) {
  check(routeDetailsTs.includes(needle), `SetupRouteDetailsSection.tsx must provide ${needle}`);
}
const voyagesSectionTs = read("src/components/SetupVoyagesSection.tsx");
for (const needle of [
  "useVoyage()",
  "useRoute()",
  "routeVoyageGate(",
  "routeReadiness(",
  "voyage.create(",
  "is_template",
  "aria-disabled",
]) {
  check(voyagesSectionTs.includes(needle), `SetupVoyagesSection.tsx must provide ${needle}`);
}
const voyageDetailsTs = read("src/components/SetupVoyageDetailsSection.tsx");
for (const needle of [
  "useVoyage()",
  "routeChanged",
  "voyage.acknowledge(",
  "voyage.close(",
  "voyage.update(",
  "Close voyage",
  "audit_pdf_relative_path",
  "audit_pdf_sha256",
]) {
  check(voyageDetailsTs.includes(needle), `SetupVoyageDetailsSection.tsx must provide ${needle}`);
}
for (const [label, text] of [
  ["SetupRoutesSection.tsx", routesSectionTs],
  ["SetupRouteDetailsSection.tsx", routeDetailsTs],
  ["SetupVoyagesSection.tsx", voyagesSectionTs],
  ["SetupVoyageDetailsSection.tsx", voyageDetailsTs],
] ) {
  check(
    !text.includes("@tauri-apps/api") && !/\binvoke\(/.test(text),
    `${label} performs no data access of its own`,
  );
}
const appTs = read("src/App.tsx");
check(appTs.includes("<VoyageProvider>") && appTs.includes("</VoyageProvider>") && appTs.includes('import { VoyageProvider } from "./voyageProvider";'), "App.tsx must mount VoyageProvider around the dashboard");
check(appTs.includes("<RouteProvider>") && appTs.includes("</RouteProvider>") && appTs.includes('import { RouteProvider } from "./routeProvider";'), "App.tsx must mount RouteProvider around the dashboard");
const chartViewTs = read("src/components/ChartView.tsx");
for (const needle of ["createVoyageOverlay(", "voyageOverlayRef.current?.refresh();", "voyageOverlayRef.current?.dispose();", "isToolOverlaySourceId(feature.source)", "useRoute()"]) {
  check(chartViewTs.includes(needle), `ChartView.tsx must wire the route overlay (${needle})`);
}
check(!chartViewTs.includes("MEASUREMENT_SOURCE_ID"), "ChartView.tsx must filter tool-overlay hits through isToolOverlaySourceId (not a single source id)");
const measureTs = read("src/chartMeasure.ts");
check(!measureTs.includes("rhumb") && !measureTs.includes("resetWaypointOverrides"), "chartMeasure.ts stays untouched by the voyage maths (rhumb + reset live in voyage.ts)");

if (problems.length > 0) {
  console.error("Voyage gate FAILED:");
  for (const problem of problems) console.error(`  • ${problem}`);
  process.exit(1);
}

console.log(
  `Voyage gate OK — ${checks} checks: leg maths agree with chartMeasure, no NaN crosses the ` +
    `boundary, validation + V011–V013 schema + command registrations pinned, the shared fingerprint ` +
    `golden vector holds on both sides, routepro-voyage excluded from the display plan.`,
);




