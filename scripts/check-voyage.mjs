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

import {
  METRES_PER_NAUTICAL_MILE,
  TELEMETRY_PLACEHOLDER,
  formatSoundingDepth,
  parseLatitudeDdm,
  parseLongitudeDdm,
} from "../src/chartTelemetry.ts";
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
  VOYAGE_STALE_ETD_GRACE_SECS,
  VOYAGE_STALE_IDLE_SECS,
  VOYAGE_STATUSES,
  formatVoyageCourse,
  formatVoyageDistance,
  formatVoyageElapsed,
  isUnstartedDraft,
  resetWaypointOverrides,
  resolveCalcMethod,
  staleVoyages,
  validateVoyageDraft,
  validateVoyageWaypoints,
  voyageFeatureCollection,
  voyageLegs,
  voyageStaleness,
  waypointHasOverride,
  waypointInputFromRecord,
  blankVoyageDraft,
} from "../src/voyage.ts";
import {
  DEFAULT_ROUTE_BUILD_DEFAULTS,
  ROUTE_DATE_FILTERS,
  ROUTE_MAX_FIELD_CHARS,
  ROUTE_MAX_HOLD_HOURS,
  ROUTE_SORTS,
  WAYPOINT_STOP_KINDS,
  WAYPOINT_SYMBOLS,
  blankWaypoint,
  formatRouteCourseCard,
  formatRouteClearance,
  formatRouteCourseDegrees,
  formatRouteDistanceCard,
  formatRouteDistanceShort,
  formatRouteLegTime,
  formatRouteSpeedCard,
  legCourseLabel,
  legDistanceLabel,
  nearestUpstreamIndex,
  parseRouteBuildDefaults,
  reverseRouteWaypoints,
  routeBuildDefaultsText,
  routeDateFilterOptions,
  routeFingerprint,
  routeLegs,
  routeMatchesDateFilter,
  routeReadiness,
  routeSetupIssues,
  routeVoyageGate,
  sortRouteSummaries,
  swapPassagePorts,
  uniqueRouteName,
  voyageGateForRoute,
  waypointCopyingPrevious,
  waypointFromBuildDefaults,
  waypointLabel,
  waypointsEqual,
  validateRouteDraft,
} from "../src/route.ts";
import {
  LEG_CALLOUT_ANCHOR_DEADBAND_PX,
  LEG_CALLOUT_ANCHOR_SEPARATION_PX,
  LEG_CALLOUT_COMPACT_MIN_LENGTH_PX,
  LEG_CALLOUT_FULL_MIN_LENGTH_PX,
  LEG_CALLOUT_FULL_MIN_ZOOM,
  LEG_CALLOUT_MAX_FULL,
  LEG_CALLOUT_MIN_ZOOM,
  LEG_CALLOUT_OFFSET_EM,
  LEG_CALLOUT_SHORT_HOP_PX,
  LEG_CALLOUT_VIEWPORT_INSET,
  legAnchorShiftPx,
  legCalloutSide,
  legCalloutSpec,
  readableBearingDegrees,
  selectVisibleLegCallouts,
  visibleLegAnchor,
} from "../src/legCallout.ts";
import { formatEpochDateLong, formatFullEpochSecs } from "../src/format.ts";
import {
  ROUTE_OVERVIEW_HEIGHT,
  ROUTE_OVERVIEW_WIDTH,
  ROUTE_REPORT_VARIANTS,
  buildRouteReport,
  routeOverviewGeometry,
  routeReportSpec,
  waypointBrmLine,
} from "../src/routeReport.ts";
import {
  ROUTE_EXPORT_FORMATS,
  ROUTE_EXPORT_SCOPES,
  buildRouteCsvExport,
  buildRouteGpxExport,
  buildRouteKmlExport,
  routeExportScopeLabel,
} from "../src/routeExport.ts";
import {
  DEFAULT_ROUTE_CHECK_CATEGORIES,
  ROUTE_CHECK_CATEGORY_OPTIONS,
  ROUTE_CHECK_CODE_LABEL,
  ROUTE_CHECK_METRIC_LABEL,
  ROUTE_CHECK_SEVERITIES,
  ROUTE_CHECK_SEVERITY_LABEL,
  compareFindings,
  describeCheckCounts,
  findingBadgeVariant,
  findingSubjectLabel,
  formatCheckMetric,
  formatScanStamp,
  isNotCheckedNote,
  notCheckedNoteBody,
  routeCheckCodeLabel,
  routeCheckStatus,
  routeCheckStatusLine,
  visibleFindings,
} from "../src/routeCheck.ts";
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
  squat_ukc_notes: "",
  pilotage_notes: "",
  weather_notes: "",
  tides_currents_notes: "",
  vts_contingency_notes: "",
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
check(
  collection.features.length === 6,
  "two waypoints build one route line, two points and three leg-callout points (arrow, course, dist)",
);
const legCourseFeatures = collection.features.filter(
  (feature) => feature.properties.kind === "leg-course",
);
const legDistanceFeatures = collection.features.filter(
  (feature) => feature.properties.kind === "leg-distance",
);
check(
  legCourseFeatures.length === 1 &&
    legDistanceFeatures.length === 1 &&
    legCourseFeatures[0].geometry.type === "Point" &&
    legDistanceFeatures[0].geometry.type === "Point",
  "one Course and one Dist point per leg, both Points on the leg's anchor",
);
check(
  /^Course \d{3}\u00b0T$/.test(legCourseFeatures[0].properties.label) &&
    /^Dist \d\.\d{3} NM$/.test(legDistanceFeatures[0].properties.label),
  `the callout reads \`Course NNN°T\` and \`Dist X.XXX NM\` (read "${legCourseFeatures[0].properties.label}" / "${legDistanceFeatures[0].properties.label}")`,
);
check(
  JSON.stringify(legCourseFeatures[0].geometry.coordinates) ===
    JSON.stringify(legDistanceFeatures[0].geometry.coordinates),
  "both labels and the arrow share the leg's anchor, so they straddle the same point",
);
check(
  legCourseFeatures[0].properties.offset[1] === -legDistanceFeatures[0].properties.offset[1] &&
    legCourseFeatures[0].properties.offset[1] !== 0,
  "Course and Dist sit on opposite sides of the trackline (opposite offset signs)",
);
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
  "total_distance_nm",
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
for (const needle of ["export function RouteProvider", "export function useRoute", "validateRouteWaypoints", "replaceRouteWaypoints", "useRoute must be called inside"]) {
  check(routeProviderTs.includes(needle), `routeProvider.tsx must provide ${needle}`);
}

const overlayTs = read("src/voyageOverlay.ts");
for (const needle of ['"voyage-line-casing"', '"voyage-line"', '"voyage-focus-halo"', '"voyage-leg-arrow"', '"voyage-leg-course"', '"voyage-leg-distance"', '"voyage-vertex"', '"voyage-label"', "export const VOYAGE_LAYER_IDS", "styleReady", "map.getStyle()", 'map.on("style.load", onStyleLoad)', 'map.on("idle", onIdle)', 'map.on("moveend", onViewChange)', "voyageFeatureCollection(", "setData(", "getCalcMethod", '"text-rotation-alignment": "map"', '"line-width": 4.4']) {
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
    drawerTs.includes('{ id: "route-check", label: "Check" }') &&
    drawerTs.includes('id: "routes-voyages"') &&
    drawerTs.includes('label: "Routes & Voyages"'),
  "SetupDrawer must carry the Routes & Voyages module with its four tabs (Routes / Route Details / Voyages / Check)",
);
check(
  !drawerTs.includes('"voyage-details"') && !drawerTs.includes("SetupVoyageDetailsSection"),
  "the Voyage Details tab is retired — the Voyage properties sheet owns the dossier",
);
for (const section of [
  "SetupRoutesSection",
  "SetupRouteDetailsSection",
  "SetupRouteCheckSection",
  "SetupVoyagesSection",
]) {
  // `SetupVoyagesSection` takes the `onOpenRoutes` callback (the gated form's way into Routes), so
  // it mounts with props rather than self-closing.
  const mounted = drawerTs.includes(`<${section}`);
  check(
    drawerTs.includes(`import { ${section} } from "./${section}";`) && mounted,
    `SetupDrawer must mount ${section} for the Routes & Voyages tabs`,
  );
}
check(
  drawerTs.includes('onOpenRoutes={() => dispatch({ type: "SET_ROUTES_TAB", id: "routes" })}'),
  "SetupDrawer must hand SetupVoyagesSection the way back to the Routes tab",
);
check(
  drawerTs.includes('import { RouteSwitchGuard } from "./RouteSwitchGuard";') &&
    drawerTs.includes("<RouteSwitchGuard />"),
  "SetupDrawer must mount RouteSwitchGuard beside the Routes & Voyages tab panel",
);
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
  "parseLatitudeDdm",
  "parseLongitudeDdm",
  "prop-sheet",
]) {
  check(modalTs.includes(needle), `WaypointPropertiesModal.tsx must provide ${needle}`);
}
check(
  !modalTs.includes("@tauri-apps/api") && !/\binvoke\(/.test(modalTs),
  "WaypointPropertiesModal.tsx performs no data access of its own",
);
check(
  existsSync(path.join(REPO_ROOT, "src/components/RoutePropertiesModal.tsx")) &&
    existsSync(path.join(REPO_ROOT, "src/components/VoyagePropertiesModal.tsx")) &&
    existsSync(path.join(REPO_ROOT, "src/components/WaypointCard.tsx")),
  "the Route / Voyage property sheets and the waypoint card must exist",
);
const routeSheetTs = read("src/components/RoutePropertiesModal.tsx");
for (const needle of [
  "export function RoutePropertiesModal",
  "SharedRouteSaveModal",
  "loadRouteVoyageUsage",
  "forkRouteForVoyage",
  "Save route",
  "prop-sheet",
]) {
  check(routeSheetTs.includes(needle), `RoutePropertiesModal.tsx must provide ${needle}`);
}
const voyageSheetTs = read("src/components/VoyagePropertiesModal.tsx");
for (const needle of [
  "export function VoyagePropertiesModal",
  "Passage",
  "Drafts & UKC",
  "BRM",
  "Audit",
  "Accept changes",
  "Open route",
  "Open audit PDF",
  "Copy voyage",
  "Close &amp; bake PDF",
  "readOnly={archived}",
  "RadioGroup",
]) {
  check(voyageSheetTs.includes(needle), `VoyagePropertiesModal.tsx must provide ${needle}`);
}
const waypointCardTs = read("src/components/WaypointCard.tsx");
for (const needle of [
  "export function WaypointCard",
  "waypoint-card",
  "waypoint-card__seq",
  "Pan chart to waypoint",
  'String(index + 1).padStart(2, "0")',
  "formatLatitudeDdm(",
  "formatLongitudeDdm(",
  "formatRouteSpeedCard(",
  "formatRouteLegTime(",
  "formatRouteCourseCard(",
  "formatRouteDistanceCard(",
  "focused",
  "data-focused",
  "onSelect",
  "onFocus",
  "onOpenProperties",
  "onDoubleClick",
]) {
  check(waypointCardTs.includes(needle), `WaypointCard.tsx must provide ${needle}`);
}
check(
  !waypointCardTs.includes("<Input") &&
    !waypointCardTs.includes("onPatch") &&
    !waypointCardTs.includes("parseLatitudeDdm") &&
    !waypointCardTs.includes("parseLongitudeDdm"),
  "WaypointCard is read-only — no Input, no patch/parse path (every edit lives in the Waypoint Properties sheet)",
);
const routeDefaultsFieldsTs = read("src/components/RouteDefaultsFields.tsx");
for (const needle of [
  "export function RouteDefaultsFields",
  "Speed (kn)",
  "Turn radius (nm)",
  "XTD port (nm)",
  "XTD stbd (nm)",
  "WP symbol",
]) {
  check(routeDefaultsFieldsTs.includes(needle), `RouteDefaultsFields.tsx must provide ${needle}`);
}
const routeDefaultsModalTs = read("src/components/RouteDefaultsModal.tsx");
for (const needle of [
  "export function RouteDefaultsModal",
  "Route defaults",
  "Save defaults",
  "parseRouteBuildDefaults(",
  "routeBuildDefaultsText(",
  "RouteDefaultsFields",
]) {
  check(routeDefaultsModalTs.includes(needle), `RouteDefaultsModal.tsx must provide ${needle}`);
}
const uiModalTs = read("src/components/ui/Modal.tsx");
for (const needle of [
  "draggable?: boolean;",
  "clampModalOffset(",
  'setProperty("--ui-modal-drag-x"',
  "setPointerCapture(",
  "releasePointerCapture(",
  'data-dragging={dragging ? "true" : undefined}',
  "user-select: none",
]) {
  check(uiModalTs.includes(needle), `Modal.tsx must provide ${needle}`);
}
check(
  uiModalTs.includes("event.preventDefault();") && /closest\("button"\)/.test(uiModalTs),
  "the draggable header must not select text on drag and must leave the close button a click",
);
check(
  !/\bstyle=\{/.test(uiModalTs),
  "Modal must publish the drag offset as CSS custom properties — no inline style prop",
);
const routeCardTs = read("src/components/RouteCard.tsx");
for (const needle of [
  "export function RouteCard",
  "route-tile",
  "route-tile__name",
  "route-tile__facts",
  "route-tile__actions",
  "Last edited",
  "formatEpochDateLong(",
  "formatRouteDistanceShort(",
  "Waypoint${",
  "Properties",
  "Edit",
  "Duplicate",
  "Delete",
  "onOpenProperties",
  "onEdit",
  "onDuplicate",
  "onDelete",
  "aria-disabled",
  "title=",
]) {
  check(routeCardTs.includes(needle), `RouteCard.tsx must provide ${needle}`);
}
check(
  !routeCardTs.includes("Badge") && !/\buseRoute\(/.test(routeCardTs),
  "RouteCard is presentation only — no Badge (facts are plain text) and no provider access",
);

/* ---- the Routes & Voyages sections (each owns its tab, no raw data access) ---- */
const routesSectionTs = read("src/components/SetupRoutesSection.tsx");
for (const needle of [
  "useRoute()",
  "route.create(",
  "route.duplicate(",
  "route.remove(",
  "route.startRouteBuild(",
  "route.requestSelect(",
  "RoutePropertiesModal",
  "RouteCard",
  "Create New Route",
  "Hide templates",
  "Date filter",
  "Sort",
  "Combobox",
  "onOpenRouteDetails",
  "routeDateFilterOptions(",
  "routeMatchesDateFilter(",
  "sortRouteSummaries(",
  "ROUTE_SORTS",
  "Route_${",
  "aria-disabled",
]) {
  check(routesSectionTs.includes(needle), `SetupRoutesSection.tsx must provide ${needle}`);
}
check(
  !routesSectionTs.includes('aria-label="Filter routes by name"'),
  "the Routes tab replaced the cramped name-filter row with the header action + date filter + sort",
);
const routeDetailsTs = read("src/components/SetupRouteDetailsSection.tsx");
for (const needle of [
  "useRoute()",
  "routeLegs(",
  "routeReadiness(",
  "validateRouteWaypoints(",
  "route.save()",
  "route.addWaypoint(",
  "WaypointCard",
  "reverseRouteWaypoints",
  "RouteDefaultsModal",
  "route.setRouteDefaults",
  "Route Defaults…",
  "Popover",
  "onFocusWaypoint",
  "focusedWaypoint",
  "setFocusedWaypoint",
  "focused={focusedIndex === index}",
  'className="route-frame"',
  "aria-disabled",
]) {
  check(routeDetailsTs.includes(needle), `SetupRouteDetailsSection.tsx must provide ${needle}`);
}
const voyagesSectionTs = read("src/components/SetupVoyagesSection.tsx");
for (const needle of [
  "useVoyage()",
  "useRoute()",
  "routeVoyageGate(",
  "voyageGateForRoute(",
  "blankVoyageDraft(",
  "voyage.create(",
  "VoyagePropertiesModal",
  "aria-disabled",
]) {
  check(voyagesSectionTs.includes(needle), `SetupVoyagesSection.tsx must provide ${needle}`);
}
check(
  !existsSync(path.join(REPO_ROOT, "src/components/SetupVoyageDetailsSection.tsx")),
  "SetupVoyageDetailsSection.tsx must be gone — the Voyage properties sheet replaced it",
);
for (const [label, text] of [
  ["SetupRoutesSection.tsx", routesSectionTs],
  ["SetupRouteDetailsSection.tsx", routeDetailsTs],
  ["SetupVoyagesSection.tsx", voyagesSectionTs],
  ["WaypointCard.tsx", waypointCardTs],
  ["RouteCard.tsx", routeCardTs],
  ["RouteDefaultsFields.tsx", routeDefaultsFieldsTs],
  ["RouteDefaultsModal.tsx", routeDefaultsModalTs],
  ["RoutePropertiesModal.tsx", routeSheetTs],
  ["VoyagePropertiesModal.tsx", voyageSheetTs],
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
const chartMenuTs = read("src/contextMenu/chartMenu.ts");
const chartContextMenuTs = read("src/chartContextMenu.ts");
for (const needle of ["createVoyageOverlay(", "voyageOverlayRef.current?.refresh();", "voyageOverlayRef.current?.dispose();", "isToolOverlaySourceId(feature.source)", "useRoute()"]) {
  check(chartViewTs.includes(needle), `ChartView.tsx must wire the route overlay (${needle})`);
}
check(!chartViewTs.includes("MEASUREMENT_SOURCE_ID"), "ChartView.tsx must filter tool-overlay hits through isToolOverlaySourceId (not a single source id)");
const measureTs = read("src/chartMeasure.ts");
check(!measureTs.includes("rhumb") && !measureTs.includes("resetWaypointOverrides"), "chartMeasure.ts stays untouched by the voyage maths (rhumb + reset live in voyage.ts)");

/* ------------------------------------ 9 — V014/V015 planning workflow (pure) -- */

// The stale-voyage scan takes the clock as an argument (the module stays pure).
const voyageRow = (patch = {}) => ({
  id: 1,
  route_id: 1,
  route_name: "Passage",
  name: "Voyage one",
  status: "active",
  departure_port: "Valletta",
  destination_port: "Marsaxlokk",
  planned_etd_epoch_secs: 0,
  updated_epoch_secs: 1_800_000_000,
  stale_ack_epoch_secs: 0,
  closed_epoch_secs: 0,
  audit_pdf_relative_path: "",
  superseded_by_voyage_id: null,
  ...patch,
});
const SCAN_NOW = 1_800_100_000;
check(voyageStaleness(voyageRow({ status: "archived" }), SCAN_NOW).stale === false, "an archived voyage is never stale");
check(
  voyageStaleness(voyageRow({ planned_etd_epoch_secs: SCAN_NOW - 2 * 86_400 }), SCAN_NOW).stale === true,
  "a voyage past its ETD plus the grace window is stale",
);
check(
  voyageStaleness(voyageRow({ planned_etd_epoch_secs: SCAN_NOW - 3_600 }), SCAN_NOW).stale === false,
  "a voyage inside the ETD grace window is not stale",
);
const pastEtd = voyageRow({ planned_etd_epoch_secs: SCAN_NOW - 2 * 86_400 });
const pastEtdTrigger = pastEtd.planned_etd_epoch_secs + VOYAGE_STALE_ETD_GRACE_SECS;
check(voyageStaleness(pastEtd, SCAN_NOW).triggerEpochSecs === pastEtdTrigger, "the ETD trigger is the ETD plus the grace window");
check(voyageStaleness({ ...pastEtd, stale_ack_epoch_secs: SCAN_NOW }, SCAN_NOW).stale === false, "Keep Open suppresses the flag until a new trigger");
check(voyageStaleness({ ...pastEtd, stale_ack_epoch_secs: pastEtdTrigger }, SCAN_NOW).stale === false, "an acknowledgement at the trigger suppresses it");
check(voyageStaleness({ ...pastEtd, stale_ack_epoch_secs: pastEtdTrigger - 1 }, SCAN_NOW).stale === true, "an acknowledgement before the trigger does not suppress it");
const idleDraft = voyageRow({ status: "draft", updated_epoch_secs: SCAN_NOW - VOYAGE_STALE_IDLE_SECS - 86_400 });
check(voyageStaleness(idleDraft, SCAN_NOW).stale === true, "an unplanned voyage untouched past the idle window is stale");
check(
  voyageStaleness(voyageRow({ status: "draft", updated_epoch_secs: SCAN_NOW - 86_400 }), SCAN_NOW).stale === false,
  "a recently touched draft is not stale",
);
check(voyageStaleness(voyageRow(), Number.NaN).stale === false, "a non-finite clock never flags anything");
check(
  staleVoyages([pastEtd, voyageRow({ id: 2, status: "archived" }), voyageRow({ id: 3, updated_epoch_secs: SCAN_NOW })], SCAN_NOW)
    .map((entry) => entry.voyage.id)
    .join(",") === "1",
  "staleVoyages returns only the stale rows, in list order",
);
check(staleVoyages([], SCAN_NOW).length === 0, "an empty list produces no stale rows");
check(
  isUnstartedDraft(voyageRow({ status: "draft", departure_port: "", destination_port: "" })) === true,
  "a draft with no ETD, ports or snapshot is an unstarted draft",
);
check(isUnstartedDraft(voyageRow({ status: "draft" })) === false, "a draft with ports is not unstarted");
check(
  isUnstartedDraft(voyageRow({ status: "active", departure_port: "", destination_port: "" })) === false,
  "an active voyage is never an unstarted draft",
);
check(
  isUnstartedDraft(voyageRow({ status: "draft", departure_port: "", destination_port: "", audit_pdf_relative_path: "voyages/1/x.pdf" })) === false,
  "a draft with an audit snapshot is not unstarted",
);

// Reverse Route — a duplicate: leg fields move with the leg, port/stbd swap, waypoint fields stay.
const reverseInput = [
  { ...validWaypoint, name: "A", lat: 35.9, lon: 14.5 },
  { ...validWaypoint, name: "B", lat: 36.0, lon: 14.6, leg_speed_kn: 8, xtd_port_nm: 1.5 },
  {
    ...validWaypoint,
    name: "C",
    lat: 36.1,
    lon: 14.7,
    xtd_stbd_nm: 2,
    turn_radius_nm: 0.3,
    radius_circle: true,
    stop_kind: "pilot",
    hold_hours: 12,
  },
];
const reversed = reverseRouteWaypoints(reverseInput);
check(reversed.map((row) => row.name).join(",") === "C,B,A", "reverseRouteWaypoints reverses the order");
check(
  reversed[0].turn_radius_nm === 0.3 && reversed[0].radius_circle === true && reversed[0].stop_kind === "pilot" && reversed[0].hold_hours === 12,
  "waypoint fields (turn radius, radius circle, stop, hold) stay with their waypoint",
);
check(
  reversed[0].leg_speed_kn === null && reversed[0].xtd_port_nm === null && reversed[0].xtd_stbd_nm === null,
  "the reversed first waypoint has no leg fields (the original's described no leg)",
);
check(
  reversed[1].leg_speed_kn === null && reversed[1].xtd_port_nm === 2 && reversed[1].xtd_stbd_nm === null,
  "the reversed second waypoint takes the original C leg fields with port/starboard swapped",
);
check(
  reversed[2].leg_speed_kn === 8 && reversed[2].xtd_port_nm === null && reversed[2].xtd_stbd_nm === 1.5,
  "the reversed last waypoint takes the original B leg fields with port/starboard swapped",
);
check(reverseInput[1].xtd_port_nm === 1.5 && reverseInput[2].xtd_stbd_nm === 2, "reverseRouteWaypoints never mutates its input");
check(reverseRouteWaypoints([]).length === 0 && reverseRouteWaypoints([reverseInput[0]]).length === 1, "an empty or single-waypoint route reverses cleanly");
check(
  swapPassagePorts({ departure_port: "Valletta", destination_port: "Marsaxlokk" }).departure_port === "Marsaxlokk",
  "swapPassagePorts swaps the departure and destination labels",
);

// V015 — the stop seam validation and the ETA hold maths.
check(WAYPOINT_STOP_KINDS.join(",") === ",waypoint,pilot,anchorage,port,canal", "the stop vocabulary stays the schema CHECK");
check(ROUTE_MAX_HOLD_HOURS === 720, "the hold band is mirrored (720 h)");
check(
  validateVoyageWaypoints([{ ...validWaypoint, stop_kind: "spaceship" }]).some((m) => m.includes("stop kind")),
  "a stop kind outside the vocabulary is refused",
);
check(
  validateVoyageWaypoints([{ ...validWaypoint, hold_hours: -1 }]).some((m) => m.includes("hold hours")),
  "a negative hold is refused",
);
check(
  validateVoyageWaypoints([{ ...validWaypoint, hold_hours: ROUTE_MAX_HOLD_HOURS + 1 }]).some((m) => m.includes("hold hours")),
  "an over-limit hold is refused",
);
check(
  validateVoyageWaypoints([{ ...validWaypoint, stop_kind: "pilot", hold_hours: 12 }]).length === 0,
  "a valid stop and hold passes validation",
);
const heldPlan = voyageLegs({ planned_etd_epoch_secs: 1_800_000_000, planned_speed_kn: 12 }, [
  { ...wp(0, 35.9, 14.5), hold_hours: 2 },
  { ...wp(1, 36.0, 14.6), hold_hours: 5 },
  { ...wp(2, 36.1, 14.7) },
]);
const unheldPlan = voyageLegs({ planned_etd_epoch_secs: 1_800_000_000, planned_speed_kn: 12 }, [
  wp(0, 35.9, 14.5),
  wp(1, 36.0, 14.6),
  wp(2, 36.1, 14.7),
]);
check(close(heldPlan.totalNm, unheldPlan.totalNm), "a hold never changes the passage distance");
check(close(heldPlan.legs[0].cumulativeHours, unheldPlan.legs[0].cumulativeHours + 2), "a hold at the origin delays the first arrival by its hours");
check(heldPlan.legs[0].holdHours === 5 && heldPlan.legs[1].holdHours === 0, "each leg carries the hold recorded at the waypoint it arrives at");
check(close(heldPlan.legs[1].cumulativeHours, unheldPlan.legs[1].cumulativeHours + 7), "an intermediate hold delays every later arrival (2 h origin + 5 h intermediate)");
check(
  heldPlan.etaEpochSecs === Math.round(1_800_000_000 + (unheldPlan.totalHours + 7) * 3600),
  "the ETA includes the holds before the destination",
);
check(planIsNanFree(heldPlan), "the hold maths is NaN-free");
const badHold = voyageLegs({ planned_etd_epoch_secs: 1_800_000_000, planned_speed_kn: 12 }, [
  { ...wp(0, 35.9, 14.5), hold_hours: Number.NaN },
  { ...wp(1, 36.0, 14.6), hold_hours: -3 },
]);
check(close(badHold.totalHours, unheldPlan.legs[0].cumulativeHours), "an unusable hold is treated as no hold, never poisoning the ETA");

// The fingerprint is versioned: neutral stop fields keep the v1 golden, a real stop moves to v2.
check(
  routeFingerprint(goldenRoute, goldenWaypoints.map((row) => ({ ...row, stop_kind: "", hold_hours: null }))) === "b6ae79dd",
  "neutral stop fields keep the v1 fingerprint golden vector",
);
const v2Waypoints = [
  goldenWaypoints[0],
  { ...goldenWaypoints[1], stop_kind: "pilot", hold_hours: 12 },
];
check(
  routeFingerprint(goldenRoute, v2Waypoints) === "344688ed",
  `the v2 fingerprint must match its golden vector (got ${routeFingerprint(goldenRoute, v2Waypoints)})`,
);

/* ------------------------------------------- 10 — V014/V015 static wiring -- */

const schemaV014 = read("src-tauri/migrations/V014__voyage_supersession.sql");
for (const needle of [
  "ALTER TABLE voyages ADD COLUMN superseded_by_voyage_id INTEGER REFERENCES voyages(id) ON DELETE SET NULL",
  "ALTER TABLE voyages ADD COLUMN stale_ack_epoch_secs INTEGER NOT NULL DEFAULT 0",
]) {
  check(schemaV014.includes(needle), `V014 must carry: ${needle}`);
}
check(
  dbRs.includes('name: "V014__voyage_supersession.sql"') && dbRs.includes("version: 14"),
  "db.rs must register V014",
);
check(
  dbRs.includes("fn v014_adds_supersession_and_stale_ack_to_a_v013_voyage"),
  "db.rs must carry the V014 forward-migration test",
);
const schemaV015 = read("src-tauri/migrations/V015__waypoint_stops.sql");
for (const needle of [
  "ALTER TABLE route_waypoints ADD COLUMN stop_kind TEXT NOT NULL DEFAULT ''",
  "CHECK (stop_kind IN ('', 'waypoint', 'pilot', 'anchorage', 'port', 'canal'))",
  "ALTER TABLE route_waypoints ADD COLUMN hold_hours REAL",
  "CHECK (hold_hours IS NULL OR (hold_hours >= 0 AND hold_hours <= 720))",
]) {
  check(schemaV015.includes(needle), `V015 must carry: ${needle}`);
}
check(
  dbRs.includes('name: "V015__waypoint_stops.sql"') && dbRs.includes("version: 15"),
  "db.rs must register V015",
);
check(
  dbRs.includes("fn v015_adds_waypoint_stops_to_a_v014_waypoint"),
  "db.rs must carry the V015 forward-migration test",
);

for (const command of ["route_create_with_waypoints", "route_voyage_usage"]) {
  check(libRs.includes(`route::${command}`), `lib.rs must register route::${command}`);
  check(routeRs.includes(`pub async fn ${command}`), `route.rs must define ${command}`);
}
for (const command of ["voyage_open_audit_pdf", "voyage_stale_ack", "voyage_copy", "voyage_fork_route"]) {
  check(libRs.includes(`voyage::${command}`), `lib.rs must register voyage::${command}`);
  check(voyageRs.includes(`pub async fn ${command}`), `voyage.rs must define ${command}`);
}
check(
  routeRs.includes("is used by {} open voyage(s) and {} archived voyage(s)"),
  "route_delete must refuse with the two-branch open/archived count",
);
check(
  routeRs.includes("pub(crate) fn validate_waypoint_list") &&
    routeRs.includes("pub(crate) fn write_waypoints_in"),
  "route.rs must expose the shared waypoint validation and transaction-free writer",
);
check(
  voyageRs.includes("pub(crate) fn copy_voyage_record") &&
    voyageRs.includes("pub(crate) fn fork_route_for_voyage") &&
    voyageRs.includes("pub(crate) fn open_audit_pdf") &&
    voyageRs.includes("pub(crate) fn acknowledge_stale_voyage"),
  "voyage.rs must define the V014 workflow verbs",
);
check(
  voyageRs.includes("safe_relative_path") && voyageRs.includes("starts_with(&canonical_root)"),
  "open_audit_pdf must re-validate the stored path and check canonical containment",
);
check(
  voyageRs.includes('"Superseded by"') && voyageRs.includes("superseded_by_voyage_id = ?1"),
  "copy_voyage must stamp the supersession BEFORE the audit PDF is rendered",
);
for (const command of [
  '"route_create_with_waypoints"',
  '"route_voyage_usage"',
  '"voyage_open_audit_pdf"',
  '"voyage_stale_ack"',
  '"voyage_copy"',
  '"voyage_fork_route"',
]) {
  check(routeApiTs.includes(command) || apiTs.includes(command), `the API door must call ${command}`);
}
for (const name of ["export async function createRouteWithWaypoints", "export async function loadRouteVoyageUsage"]) {
  check(routeApiTs.includes(name), `routeApi.ts must provide ${name}`);
}
for (const name of [
  "export async function openVoyageAuditPdf",
  "export async function acknowledgeVoyageStale",
  "export async function forkRouteForVoyage",
  "export async function copyVoyage",
]) {
  check(apiTs.includes(name), `voyageApi.ts must provide ${name}`);
}

// The provider invariants: one active selection each, the guard, the revision re-read.
check(
  routeProviderTs.includes("activeRouteId") && routeProviderTs.includes("requestSelect"),
  "routeProvider must carry activeRouteId and the guarded requestSelect",
);
for (const needle of ["pendingSwitch", "saveAndSwitch", "discardAndSwitch", "cancelSwitch", "routeRevision"]) {
  check(routeProviderTs.includes(needle), `routeProvider.tsx must provide ${needle}`);
}
check(
  providerTs.includes("activeVoyageId") && providerTs.includes("route.requestSelect("),
  "voyageProvider must sync the active route through requestSelect when a voyage is selected",
);
check(
  providerTs.includes("useRoute()") && providerTs.includes("route.routeRevision"),
  "voyageProvider must re-read the voyage detail when the route revision moves",
);
for (const needle of ["copyVoyage", "acknowledgeVoyageStale", "openVoyageAuditPdf", "reload"]) {
  check(providerTs.includes(needle), `voyageProvider.tsx must provide ${needle}`);
}
check(
  existsSync(path.join(REPO_ROOT, "src/components/RouteSwitchGuard.tsx")) &&
    existsSync(path.join(REPO_ROOT, "src/components/SharedRouteSaveModal.tsx")),
  "the switch guard and the shared-route prompt must exist",
);
const guardTs = read("src/components/RouteSwitchGuard.tsx");
for (const needle of ["saveAndSwitch", "discardAndSwitch", "cancelSwitch", "<Modal"]) {
  check(guardTs.includes(needle), `RouteSwitchGuard.tsx must provide ${needle}`);
}
const sharedTs = read("src/components/SharedRouteSaveModal.tsx");
for (const needle of ["Update shared route", "Save as new route", "onFork", "openCount >= 2"]) {
  check(sharedTs.includes(needle), `SharedRouteSaveModal.tsx must provide ${needle}`);
}
for (const needle of [
  "createRouteWithWaypoints",
  "reverseRouteWaypoints",
  "Reverse route",
  "route.addWaypoint(",
]) {
  check(routeDetailsTs.includes(needle), `SetupRouteDetailsSection.tsx must provide ${needle}`);
}
for (const needle of [
  "staleVoyages",
  "isUnstartedDraft",
  "Close & Bake PDF",
  "Keep Open",
  "Discard Draft",
  "Show archived voyages",
  "onOpenRoutes",
  "Go to Routes",
  "voyage.markStale(",
]) {
  check(voyagesSectionTs.includes(needle), `SetupVoyagesSection.tsx must provide ${needle}`);
}
// The voyage property sheet owns the dossier actions the retired Voyage Details tab carried.
for (const needle of [
  "voyage.copy(",
  "Copy voyage",
  "superseded_by_voyage_id",
  "Open audit PDF",
  "voyage.acknowledge(",
  "voyage.close(",
  "voyage.update(",
  "routeChanged",
]) {
  check(voyageSheetTs.includes(needle), `VoyagePropertiesModal.tsx must provide ${needle}`);
}
for (const needle of ["stop_kind", "hold_hours", "Stop Kind", "Hold (hrs)", "symbol"]) {
  check(modalTs.includes(needle), `WaypointPropertiesModal.tsx must provide ${needle} (V015/V016 seam)`);
}
// Route-Build mode: the provider state, the banner, the menu group and the vertex gestures.
for (const needle of ["routeBuildMode", "startRouteBuild", "exitRouteBuild"]) {
  check(routeProviderTs.includes(needle), `routeProvider.tsx must provide ${needle}`);
}
for (const needle of ["addWaypoint", "insertWaypoint", "removeWaypoint", "updateWaypoint"]) {
  check(routeProviderTs.includes(needle), `routeProvider.tsx must provide ${needle} (Route-Build editing)`);
}
for (const needle of ["chart-build-banner", "Route Builder Active", "route.exitRouteBuild()"]) {
  check(chartViewTs.includes(needle), `ChartView.tsx must provide ${needle}`);
}
for (const needle of ['"route"', '"route.add-waypoint"', '"route.insert-waypoint"', '"route.delete-waypoint"', '"route.exit-builder"', "Add Waypoint", "Insert Waypoint", "Delete Waypoint", "Exit Route Builder"]) {
  check(chartMenuTs.includes(needle), `contextMenu/chartMenu.ts must provide ${needle}`);
}
check(
  chartMenuTs.includes("chartDataOf(ctx)?.routeBuild.active === true") &&
    chartContextMenuTs.includes("readonly routeBuild"),
  "the route menu group must be gated on the Route-Build state",
);
check(
  chartContextMenuTs.includes("addWaypointAt") && chartContextMenuTs.includes("insertWaypointPrompt"),
  "the chart menu payload must carry the Route-Build actions",
);
// The vertex gestures: drag moves the waypoint, double-click opens the sheet, no second query.
for (const needle of ['map.on("mousedown", "voyage-vertex"', "unproject(", "addEventListener(\"dblclick\"", "routeActionsRef.current.updateWaypoint(", "routeActionsRef.current.openWaypointProperties("]) {
  check(chartViewTs.includes(needle), `ChartView.tsx must wire the waypoint gestures (${needle})`);
}
// The routes rows wrap on two lines (name + actions, then the meta line) and select through the guard.
check(
  routesSectionTs.includes("route.requestSelect(") && routesSectionTs.includes("activeRouteId"),
  "SetupRoutesSection must select through requestSelect and read activeRouteId",
);
check(
  !routesSectionTs.includes("Badge") && !voyagesSectionTs.includes("Badge"),
  "status is telemetry (plain text), not a Badge — Badge stays for actionable states and faults",
);
// V015/V016 field parity on both sides.
for (const field of [
  "stop_kind",
  "hold_hours",
  "symbol",
  "superseded_by_voyage_id",
  "stale_ack_epoch_secs",
  "squat_ukc_notes",
  "pilotage_notes",
  "weather_notes",
  "tides_currents_notes",
  "vts_contingency_notes",
]) {
  check(rustSources.includes(`pub ${field}:`), `route.rs / voyage.rs must declare the field ${field}`);
  check(typesTs.includes(field), `src/types.ts must mirror the field ${field}`);
}
// V016 migration + the DDM coordinate parser.
const schemaV016 = read("src-tauri/migrations/V016__waypoint_symbol_and_brm_notes.sql");
for (const needle of [
  "ALTER TABLE route_waypoints ADD COLUMN symbol TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE voyages ADD COLUMN squat_ukc_notes TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE voyages ADD COLUMN pilotage_notes TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE voyages ADD COLUMN weather_notes TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE voyages ADD COLUMN tides_currents_notes TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE voyages ADD COLUMN vts_contingency_notes TEXT NOT NULL DEFAULT ''",
]) {
  check(schemaV016.includes(needle), `V016 must carry: ${needle}`);
}
check(
  dbRs.includes('name: "V016__waypoint_symbol_and_brm_notes.sql"') && dbRs.includes("version: 16"),
  "db.rs must register V016",
);
check(
  dbRs.includes("fn v016_adds_the_waypoint_symbol_and_brm_notes_to_a_v015_row"),
  "db.rs must carry the V016 forward-migration test",
);
const telemetryTs = read("src/chartTelemetry.ts");
for (const needle of ["export function parseLatitudeDdm", "export function parseLongitudeDdm"]) {
  check(telemetryTs.includes(needle), `chartTelemetry.ts must provide ${needle}`);
}
for (const [label, expected] of [
  ["35°54.0′N", 35.9],
  ["35 54 N", 35.9],
  ["-35.9", -35.9],
  ["35.9", 35.9],
]) {
  const parsed = parseLatitudeDdm(label);
  check(Math.abs(parsed - expected) < 1e-9, `parseLatitudeDdm(${JSON.stringify(label)}) must be ${expected} (got ${parsed})`);
}
for (const [label, expected] of [
  ["014°30.0′E", 14.5],
  ["14 30 W", -14.5],
  ["-14.5", -14.5],
]) {
  const parsed = parseLongitudeDdm(label);
  check(Math.abs(parsed - expected) < 1e-9, `parseLongitudeDdm(${JSON.stringify(label)}) must be ${expected} (got ${parsed})`);
}
for (const bad of ["", "north", "35°60.0′N", "35 54 E", "91", "abc"]) {
  check(Number.isNaN(parseLatitudeDdm(bad)), `parseLatitudeDdm(${JSON.stringify(bad)}) must be NaN`);
}
for (const bad of ["", "east", "014°60.0′E", "014°30.0′N", "181", "abc"]) {
  check(Number.isNaN(parseLongitudeDdm(bad)), `parseLongitudeDdm(${JSON.stringify(bad)}) must be NaN`);
}

// Immediate persistence: every waypoint edit commits; the shared-route prompt has one host.
for (const needle of [
  "commitWaypoints",
  "commitWaypoint",
  "pendingSharedSave",
  "resolveSharedSave",
  "cancelSharedSave",
  "clearSharedSave",
  "writeWaypoints",
]) {
  check(routeProviderTs.includes(needle), `routeProvider.tsx must provide ${needle}`);
}
check(
  existsSync(path.join(REPO_ROOT, "src/components/SharedRouteSaveHost.tsx")),
  "SharedRouteSaveHost.tsx must exist (the one host for the shared-route prompt)",
);
const sharedHostTs = read("src/components/SharedRouteSaveHost.tsx");
for (const needle of ["resolveSharedSave", "cancelSharedSave", "clearSharedSave", "forkRouteForVoyage"]) {
  check(sharedHostTs.includes(needle), `SharedRouteSaveHost.tsx must provide ${needle}`);
}
for (const needle of ["commitWaypoints()", "SharedRouteSaveHost", "nearestUpstreamIndex(", "commitWaypoint(", "VERTEX_DRAG_THRESHOLD_PX"]) {
  check(chartViewTs.includes(needle), `ChartView.tsx must provide ${needle}`);
}
check(
  routesSectionTs.includes("uniqueRouteName(") && routesSectionTs.includes("Route_${"),
  "SetupRoutesSection must prefill the day-stamped name through uniqueRouteName",
);
check(
  routesSectionTs.includes('default_wp_symbol: "wp_circle"'),
  "a new route must be created with sensible defaults (mercator + the standard waypoint symbol)",
);
for (const needle of ["openAuditPdf(", "Open PDF"]) {
  check(voyagesSectionTs.includes(needle), `SetupVoyagesSection.tsx must provide ${needle}`);
}
// The day-stamped name is disambiguated against the current list.
check(uniqueRouteName("Route_122726", []) === "Route_122726", "a free name is kept as-is");
check(
  uniqueRouteName("Route_122726", ["Route_122726"]) === "Route_122726 (2)",
  "a taken name takes the (2) suffix",
);
check(
  uniqueRouteName("Route_122726", ["Route_122726", "Route_122726 (2)"]) === "Route_122726 (3)",
  "a second collision takes (3)",
);
check(
  uniqueRouteName(" Route_A ", ["Other"]) === "Route_A",
  "uniqueRouteName trims the base name",
);
const longName = "R".repeat(ROUTE_MAX_FIELD_CHARS);
const suffixed = uniqueRouteName(longName, [longName]);
check(
  suffixed.endsWith(" (2)") && [...suffixed].length === ROUTE_MAX_FIELD_CHARS,
  "the suffix survives the field cap (the base is trimmed, never the suffix)",
);
// Insert Waypoint preselects the upstream waypoint of the leg nearest the clicked fix.
const legA = { lat: 0, lon: 0 };
const legB = { lat: 0, lon: 1 };
const legC = { lat: 0, lon: 2 };
check(nearestUpstreamIndex([], 0.5, 0.5) === null, "an empty route has no upstream waypoint");
check(nearestUpstreamIndex([legA], 10, 10) === 0, "a single-waypoint route inserts after it");
check(
  nearestUpstreamIndex([legA, legB, legC], 0, 0.2) === 0,
  "a click on the first leg preselects waypoint 1",
);
check(
  nearestUpstreamIndex([legA, legB, legC], 0, 1.8) === 1,
  "a click on the second leg preselects waypoint 2",
);
check(
  nearestUpstreamIndex([legA, legB, legC], 0.4, 0.5) === 0,
  "a click off the leg still preselects the nearest leg's upstream waypoint",
);
check(
  Number.isNaN(nearestUpstreamIndex([legA, legB], Number.NaN, 0)) === false,
  "a non-finite click falls back to the first upstream waypoint",
);

// Untouched-field blurs must not cost a write: identical drafts are a no-op.
const wpA = blankWaypoint(0, 0, "W1");
const wpB = { ...wpA, name: "W2" };
check(waypointsEqual([wpA], [{ ...wpA }]) === true, "identical waypoint drafts compare equal");
check(waypointsEqual([wpA], [wpB]) === false, "a changed field makes the drafts differ");
check(waypointsEqual([wpA], [wpA, wpB]) === false, "a different length is never equal");
check(
  waypointsEqual([wpA], [{ ...wpA, extra: 1 }]) === false,
  "an added key on one side makes the drafts differ",
);
check(
  routeProviderTs.includes("waypointsEqual("),
  "commitWaypoints must short-circuit an unchanged draft (no write for an untouched blur)",
);
check(
  routeProviderTs.includes("Waypoints not saved"),
  "a failed waypoint write must surface its reason (`Waypoints not saved: …`), never drop it",
);

// The Routes tab: Create from Template copies a stored template into a working route.
for (const needle of [
  "createFromTemplate",
  "createRouteWithWaypoints(",
  "template.waypoints.map(waypointInputFromRecord)",
  "is_template: false",
]) {
  check(routeProviderTs.includes(needle), `routeProvider.tsx must provide ${needle}`);
}
check(
  routeProviderTs.includes("createFromTemplate,") &&
    routeProviderTs.match(/createFromTemplate,/g).length === 2,
  "createFromTemplate must be on the context value and in its dependency list",
);
check(
  routeCardTs.includes("route-tile__badge") &&
    routeCardTs.includes('title="Route template"') &&
    routeCardTs.includes("<abbr") &&
    !routeCardTs.includes("route-tile__tag"),
  "RouteCard must mark a template with the compact T badge (title=\"Route template\"), not a hint",
);
for (const needle of [
  "createFromTemplate(",
  "From template",
  "Blank route",
  "Save as template",
  'name="new-route-start"',
  'variant="segment"',
  "No route templates saved yet.",
  "Starting point",
  "is_template: saveAsTemplate",
  'className="route-frame"',
]) {
  check(routesSectionTs.includes(needle), `SetupRoutesSection.tsx must provide ${needle}`);
}
check(
  !routesSectionTs.includes("Create from template"),
  "the New-route dialog must not keep the vague Create from template toggle / Template copy sub-label",
);
check(
  routeSheetTs.includes("Save as route template"),
  "RoutePropertiesModal must label the template toggle as saving the route as a template",
);
check(
  routeSheetTs.includes('title="Route template"') &&
    routeSheetTs.includes('description="Save as route template') &&
    !routeSheetTs.includes("info={"),
  "the Route template toggle must keep the label short with the note as a description in the label column (no info slot crowding the switch)",
);

// The Routes tab: date filter, year options, sort and the card formatters — pinned behaviour.
const nowSecs = Math.floor(new Date(2026, 5, 15, 12, 0, 0).getTime() / 1000);
const DAY = 86_400;
check(routeMatchesDateFilter(nowSecs, "all", nowSecs) === true, "the All filter keeps every route");
check(
  routeMatchesDateFilter(nowSecs - 10 * DAY, "last-month", nowSecs) === true &&
    routeMatchesDateFilter(nowSecs - 40 * DAY, "last-month", nowSecs) === false,
  "Last month is a 30-day cutoff",
);
check(
  routeMatchesDateFilter(nowSecs - 80 * DAY, "last-3-months", nowSecs) === true &&
    routeMatchesDateFilter(nowSecs - 100 * DAY, "last-3-months", nowSecs) === false,
  "Last 3 months is a 91-day cutoff",
);
check(
  routeMatchesDateFilter(nowSecs - 150 * DAY, "last-6-months", nowSecs) === true &&
    routeMatchesDateFilter(nowSecs - 200 * DAY, "last-6-months", nowSecs) === false,
  "Last 6 months is a 182-day cutoff",
);
const stampIn = (year, monthIndex = 5, day = 15) =>
  Math.floor(new Date(year, monthIndex, day, 12, 0, 0).getTime() / 1000);
check(
  routeMatchesDateFilter(stampIn(2026), "year:2026", nowSecs) === true &&
    routeMatchesDateFilter(stampIn(2025), "year:2026", nowSecs) === false,
  "a year filter keeps exactly that local calendar year",
);
check(
  routeMatchesDateFilter(0, "year:2026", nowSecs) === false &&
    routeMatchesDateFilter(0, "last-month", nowSecs) === false,
  "an unstated stamp (0) never passes a window or a year filter",
);
const filterChoices = routeDateFilterOptions(
  [{ updated_epoch_secs: stampIn(2024) }, { updated_epoch_secs: stampIn(2025) }, { updated_epoch_secs: stampIn(2025) }],
  2026,
);
check(
  filterChoices.slice(0, 4).map((entry) => entry.label).join("|") ===
    "All|Last month|Last 3 months|Last 6 months",
  "the date filter leads with the four fixed ranges",
);
check(
  filterChoices.slice(4).map((entry) => entry.value).join("|") === "year:2026|year:2025|year:2024",
  "the year entries are the current year plus every route year, deduped and newest first",
);
check(
  ROUTE_DATE_FILTERS.length === 4 && ROUTE_DATE_FILTERS[0].value === "all",
  "the fixed date-filter vocabulary is the four ranges, defaulting to All",
);
check(
  ROUTE_SORTS.map((entry) => entry.label).join("|") ===
    "Date (newest)|Date (oldest)|Name (A\u2013Z)",
  "the sort vocabulary is Date (newest) / Date (oldest) / Name (A–Z)",
);
const sortable = [
  { id: 1, name: "Bravo", updated_epoch_secs: 300 },
  { id: 2, name: "alpha", updated_epoch_secs: 100 },
  { id: 3, name: "Charlie", updated_epoch_secs: 200 },
];
check(
  sortRouteSummaries(sortable, "date-newest").map((s) => s.id).join(",") === "1,3,2",
  "Date (newest) orders by updated_epoch_secs descending",
);
check(
  sortRouteSummaries(sortable, "date-oldest").map((s) => s.id).join(",") === "2,3,1",
  "Date (oldest) orders by updated_epoch_secs ascending",
);
check(
  sortRouteSummaries(sortable, "name-az").map((s) => s.id).join(",") === "2,1,3",
  "Name (A–Z) is case-insensitive",
);
check(
  sortRouteSummaries(sortable, "name-az") !== sortable &&
    sortable.map((s) => s.id).join(",") === "1,2,3",
  "sorting returns a copy and never mutates the provider's list",
);
check(
  formatRouteDistanceShort(null) === "\u2014" && formatRouteDistanceShort(Number.NaN) === "\u2014",
  "an unstated route total prints the placeholder, never a fabricated 0.0 NM",
);
check(
  formatRouteDistanceShort(12.34) === "12.3 NM" && formatRouteDistanceShort(0) === "0.0 NM",
  "the card distance is one decimal with the NM unit",
);
check(
  formatEpochDateLong(0) === "\u2014" &&
    formatEpochDateLong(Math.floor(new Date(2026, 11, 27, 12, 0, 0).getTime() / 1000)) ===
      "27 December 2026",
  "the card date prints the long day-month-year local label",
);

// The read-only waypoint card's figures (the mockup strings) and the route-build defaults.
check(
  formatRouteSpeedCard(9.5) === "9.5 Kts" && formatRouteSpeedCard(null) === "\u2014",
  "the card speed is 9.5 Kts or the placeholder",
);
check(
  formatRouteLegTime(37 / 60) === "0 h 37 m" &&
    formatRouteLegTime(3.7) === "3 h 42 m" &&
    formatRouteLegTime(null) === "\u2014",
  "the card leg time always prints the hours (0 h 37 m) and rounds to whole minutes",
);
check(
  formatRouteCourseCard(51.4) === "051 T" &&
    formatRouteCourseCard(359.7) === "000 T" &&
    formatRouteCourseCard(null) === "\u2014",
  "the card course is whole degrees 000..359 with the true suffix, or the placeholder",
);
check(
  formatRouteDistanceCard(3.2124) === "3.212 NM" && formatRouteDistanceCard(null) === "\u2014",
  "the card distance is three decimals with NM, or the placeholder",
);
check(
  DEFAULT_ROUTE_BUILD_DEFAULTS.speedKn === 10 &&
    DEFAULT_ROUTE_BUILD_DEFAULTS.xtdPortNm === 0.5 &&
    DEFAULT_ROUTE_BUILD_DEFAULTS.xtdStbdNm === 0.5 &&
    DEFAULT_ROUTE_BUILD_DEFAULTS.turnRadiusNm === 0.1 &&
    DEFAULT_ROUTE_BUILD_DEFAULTS.wpSymbol === "wp_circle",
  "the built-in route defaults are 10 kn, 0.5 nm XTD each side, 0.1 nm radius and wp_circle",
);
const defaultsText = routeBuildDefaultsText(DEFAULT_ROUTE_BUILD_DEFAULTS);
check(
  defaultsText.speedKn === "10" && defaultsText.wpSymbol === "wp_circle",
  "the route-defaults form text round-trips the built-ins",
);
check(
  parseRouteBuildDefaults(defaultsText).value?.speedKn === 10 &&
    parseRouteBuildDefaults(defaultsText).failure === null,
  "the built-in route defaults parse cleanly",
);
check(
  parseRouteBuildDefaults({ ...defaultsText, speedKn: "0" }).failure !== null &&
    parseRouteBuildDefaults({ ...defaultsText, speedKn: "61" }).failure !== null &&
    parseRouteBuildDefaults({ ...defaultsText, speedKn: "" }).failure !== null,
  "a default speed outside (0, 60] kn is refused",
);
check(
  parseRouteBuildDefaults({ ...defaultsText, xtdPortNm: "-1" }).failure !== null &&
    parseRouteBuildDefaults({ ...defaultsText, xtdStbdNm: "1001" }).failure !== null &&
    parseRouteBuildDefaults({ ...defaultsText, turnRadiusNm: "" }).failure !== null,
  "a default clearance outside 0..1000 nm is refused",
);
check(
  parseRouteBuildDefaults({ ...defaultsText, wpSymbol: "wp_hex" }).failure !== null,
  "an unknown waypoint symbol is refused",
);
const dropped = waypointFromBuildDefaults(10, 20, "Waypoint 1", {
  speedKn: 12.5,
  xtdPortNm: 0.7,
  xtdStbdNm: 0.8,
  turnRadiusNm: 0.2,
  wpSymbol: "wp_triangle",
});
check(
  dropped.name === "Waypoint 1" && dropped.lat === 10 && dropped.lon === 20,
  "a dropped waypoint keeps the fix and the Waypoint N name",
);
check(
  dropped.leg_speed_kn === 12.5 &&
    dropped.xtd_port_nm === 0.7 &&
    dropped.xtd_stbd_nm === 0.8 &&
    dropped.turn_radius_nm === 0.2 &&
    dropped.symbol === "wp_triangle",
  "a dropped waypoint carries every route default (speed, XTD both sides, radius, symbol)",
);
for (const needle of [
  "routeDefaults: RouteBuildDefaults",
  "setRouteDefaults: (next: RouteBuildDefaults) => void;",
  "waypointCopyingPrevious(",
  "DEFAULT_ROUTE_BUILD_DEFAULTS",
  "routeDefaultsRef.current",
]) {
  check(routeProviderTs.includes(needle), `routeProvider.tsx must provide ${needle}`);
}
check(
  routeProviderTs.includes("`Waypoint ${current.length + 1}`") &&
    routeProviderTs.includes("`Waypoint ${at + 1}`") &&
    routeProviderTs.includes("copyPreviousValuesRef.current && current.length > 0"),
  "addWaypoint / insertWaypoint must stamp the operator's defaults on the new waypoint (or the previous waypoint's values when Copy previous values is on)",
);
for (const needle of [
  "RouteDefaultsFields",
  "parseRouteBuildDefaults(",
  "route.setRouteDefaults(",
  "planned_speed_kn: parsed.value.speedKn",
  "default_wp_symbol: parsed.value.wpSymbol",
  "Route defaults",
]) {
  check(routesSectionTs.includes(needle), `SetupRoutesSection.tsx must provide ${needle}`);
}
check(
  modalTs.includes("draggable"),
  "the Waypoint Properties sheet must be draggable by its header (Modal's draggable prop)",
);
for (const needle of [
  "function focusWaypoint(",
  "map.easeTo({ center: [longitude, latitude], zoom, duration: 400 })",
  "const FOCUS_TARGET_ZOOM = 14;",
  "voyageOverlayRef.current?.setFocus({ lat: latitude, lon: longitude })",
  "onFocusWaypoint={focusWaypoint}",
  "function fitRouteBounds(",
  "onFitRoute={fitRouteBounds}",
]) {
  check(chartViewTs.includes(needle), `ChartView.tsx must provide ${needle}`);
}
for (const needle of [
  "onFocusWaypoint: (latitude: number, longitude: number) => void;",
  "onFocusWaypoint={onFocusWaypoint}",
  "onFitRoute: () => void;",
  "onFitRoute={onFitRoute}",
  "onOpenVoyages={() => dispatch({ type: \"SET_ROUTES_TAB\", id: \"voyages\" })}",
]) {
  check(drawerTs.includes(needle), `SetupDrawer.tsx must provide ${needle}`);
}
check(
  routeDetailsTs.includes("Route Defaults…") && routeDetailsTs.includes("Route menu"),
  "Route Details must open Route Defaults… from the route title card's hamburger menu",
);

// The Route Details title card: `Route:` + name, a large primary hamburger, the vertical stat
// block, and a double-click that opens the route properties sheet.
for (const needle of [
  "Route:",
  "route-title__heading",
  "route-title__menu",
  "route-title__menu-glyph",
  'triggerVariant="ghost"',
  "route-title__stats",
  "Total Dist:",
  "Total Time:",
  "Waypoints:",
  "setRoutePropsOpen(true)",
  "routePropsOpen",
  "<RoutePropertiesModal",
]) {
  check(routeDetailsTs.includes(needle), `SetupRouteDetailsSection.tsx must provide ${needle}`);
}
check(
  /if \(target\.closest\("button"\) \|\| target\.closest\('\[role="dialog"\]'\)\) return;/.test(
    routeDetailsTs,
  ),
  "the title-card double-click must ignore presses on the hamburger / its menu",
);
// Create New Route is a primary blue action; the template picker is a real selectable list.
check(
  routesSectionTs.includes('<Button variant="primary" size="sm" onClick={openNewRoutePrompt}>'),
  "Create New Route must be the primary blue Button",
);
for (const needle of ["RadioGroup", 'name="new-route-template"', "caption=\"Template\"", "onOpenRouteDetails?.();"]) {
  check(routesSectionTs.includes(needle), `SetupRoutesSection.tsx must provide ${needle}`);
}
check(
  routesSectionTs.includes("No route templates saved yet."),
  "the New-route dialog must say so when no route templates exist yet",
);
// The route properties sheet selects the route it was opened for (no endless spinner), and a
// template copy inherits the operator's defaults for a template saved without a speed / symbol.
check(
  routeSheetTs.includes("route.requestSelect(routeId)"),
  "RoutePropertiesModal must select the route it is opened for before rendering the form",
);
check(
  routeProviderTs.includes("template.route.planned_speed_kn ?? fallback.speedKn") &&
    routeProviderTs.includes("? fallback.wpSymbol"),
  "createFromTemplate must fill a template's missing planned speed / symbol from the operator's defaults",
);

// The chart waypoint label: `Wpt 02 - Bollinger QR` on the waypoint feature, on a yellow pill.
check(
  waypointLabel(1, "Bollinger QR") === "Wpt 02 - Bollinger QR",
  "waypointLabel pads the 1-based sequence and names the fix",
);
check(
  waypointLabel(0, "   ") === "Wpt 01",
  "a nameless waypoint label is just the padded sequence (no dangling separator)",
);
const labelled = voyageFeatureCollection([
  { seq_order: 1, lat: 36.0, lon: 14.6, name: "Bollinger QR" },
  { seq_order: 0, lat: 35.9, lon: 14.5, name: "Start" },
]);
const labelledPoints = labelled.features.filter((feature) => feature.properties.kind === "waypoint");
check(
  labelledPoints.length === 2 &&
    labelledPoints[0].properties.label === "Wpt 01 - Start" &&
    labelledPoints[1].properties.label === "Wpt 02 - Bollinger QR",
  "every waypoint feature carries its `Wpt NN - Name` label",
);
for (const needle of [
  '"voyage-label"',
  '"text-field": ["get", "label"]',
  '"text-halo-color": palette.wptLabel',
  '"text-color": palette.wptLabelInk',
  '"text-halo-width"',
]) {
  check(overlayTs.includes(needle), `voyageOverlay.ts must provide ${needle}`);
}
check(
  overlayTs.indexOf('"voyage-label"') > overlayTs.indexOf('"voyage-vertex"'),
  "the label layer sits above the waypoint disc in VOYAGE_LAYER_IDS",
);
// The leg callout's two labels: `Course 191°T` (whole-degree true course) and `Dist 1.120 NM`
// (three-decimal nautical miles) — the mockup's two-line callout, each on its own side of the line.
check(
  legCourseLabel(191.4) === "Course 191\u00b0T" &&
    legCourseLabel(179.2) === "Course 179\u00b0T" &&
    legCourseLabel(359.7) === "Course 000\u00b0T",
  "legCourseLabel prints `Course NNN°T` — the whole-degree true course, zero-padded",
);
check(
  legDistanceLabel(1.12) === "Dist 1.120 NM" && legDistanceLabel(0.352) === "Dist 0.352 NM",
  "legDistanceLabel prints `Dist X.XXX NM` — three-decimal nautical miles",
);
check(
  legCourseLabel(null) === "Course \u2014" && legDistanceLabel(null) === "Dist \u2014",
  "an uncomputable course or distance prints the placeholder (no type suffix on an unknown course), never a fabricated zero",
);

/* ------------------------------------------- 10 — the Route Details route menu (Phase 1) -- */

// One voyage gate for a single route: the template refusal first, then the readiness verdict.
const gateRoute = {
  id: 7,
  name: "Passage",
  default_calc_method: "mercator",
  default_wp_symbol: "wp_circle",
  planned_speed_kn: 12,
  departure_tz: "",
  is_template: false,
  notes: "",
};
const gateWaypoints = [blankWaypoint(35.9, 14.5, "Start"), blankWaypoint(36.0, 14.6, "End")];
const readyGate = voyageGateForRoute(gateRoute, gateWaypoints);
check(
  readyGate.allowed === true && readyGate.readyRouteId === 7 && readyGate.reason === null,
  "voyageGateForRoute lets a ready route through with its own id",
);
const templateGate = voyageGateForRoute({ ...gateRoute, is_template: true }, gateWaypoints);
check(
  !templateGate.allowed &&
    templateGate.reason === '"Passage" is a template route — pick a working route',
  "voyageGateForRoute refuses a template route by name (the menu entry's disabled reason)",
);
const shortGate = voyageGateForRoute(gateRoute, [blankWaypoint(35.9, 14.5, "Start")]);
check(
  !shortGate.allowed && (shortGate.reason ?? "").includes("one more waypoint"),
  "voyageGateForRoute carries the readiness reason an unready route owes",
);

// The blank voyage dossier both the Voyages tab and Create Voyage from Route start from.
const blank = blankVoyageDraft(7, "Passage voyage");
check(
  blank.route_id === 7 &&
    blank.name === "Passage voyage" &&
    blank.departure_port === "" &&
    blank.planned_etd_epoch_secs === 0 &&
    blank.fore_draft_m === null &&
    blank.vts_contingency_notes === "",
  "blankVoyageDraft fills the route + name and leaves every other field at its default",
);
check(
  validateVoyageDraft(blank).length === 0,
  "a blank draft for a named route passes the form validation",
);

// The ☰ menu settles the route's actions, a hairline, then the Route Check entry.
for (const needle of [
  "Route Defaults…",
  "Edit Route",
  "Route Properties…",
  "Fit Route on Chart",
  "Reverse Route",
  "Duplicate / Save Copy",
  "Create Voyage from Route",
  "Print Route Report",
  "Export (.gpx, .kml, .csv)",
  "Route Check",
  "onOpenRouteCheck",
  "setup-drawer__divider",
  "onOpenChange={setMenuOpen}",
  "route.requestSelect(",
  "route.startRouteBuild(",
  "route.duplicate(",
  "voyage.create(",
  "voyageGateForRoute(",
  "uniqueRouteName(",
  "voyageGate.allowed",
  "onFitRoute",
  "onOpenVoyages",
]) {
  check(
    routeDetailsTs.includes(needle),
    `SetupRouteDetailsSection.tsx must provide the route menu entry / wiring ${needle}`,
  );
}
check(
  !routeDetailsTs.includes("Not built yet") && !routeDetailsTs.includes("PLACEHOLDER_ITEMS"),
  "Route Check is a real menu action now — no reserved placeholder may remain in the menu",
);
check(
  routeDetailsTs.includes("onOpenRouteCheck?.()") &&
    routeDetailsTs.includes('title="Check the route'),
  "the Route Check menu entry switches the drawer to the Check tab through onOpenRouteCheck",
);
check(
  !routeDetailsTs.includes('aria-disabled="true"') &&
    routeDetailsTs.includes('aria-disabled={reverseBlocked ? "true" : undefined}'),
  "the menu's disabled entries use the aria-disabled expression (never a static attribute)",
);
check(
  (routeDetailsTs.match(/async function onReverse\(/g) ?? []).length === 1 &&
    (routeDetailsTs.match(/onReverse\(\)/g) ?? []).length >= 2,
  "the menu's Reverse Route reuses the section's one reverse handler (no second implementation)",
);

// The dismissal contract the menu relies on: a controlled Popover (an entry's click is inside the
// anchor, so only the caller can close the panel) that hands a lost focus back to its trigger.
const popoverTs = read("src/components/ui/Popover.tsx");
for (const needle of [
  "open?: boolean;",
  "onOpenChange?: (next: boolean) => void;",
  "const shown = controlled ? open : uncontrolledOpen;",
  "active === document.body",
  "triggerRef.current?.focus();",
]) {
  check(
    popoverTs.includes(needle),
    `Popover.tsx must keep the controlled-dismissal + focus-return contract (${needle})`,
  );
}

/* ------------------------------------------- 11 — Route Report & print preview (V017) -- */

// The clearance formatter the detailed sheet's XTD / turn-radius cells read.
check(formatRouteClearance(0.5) === "0.50 NM", "formatRouteClearance prints two decimals in nm");
check(
  formatRouteClearance(null) === "\u2014" &&
    formatRouteClearance(-1) === "\u2014" &&
    formatRouteClearance(Number.NaN) === "\u2014",
  "formatRouteClearance answers the placeholder for an unstated or impossible clearance",
);

const reportRoute = { ...gateRoute, id: 9, name: "Passage", notes: "Keep clear of the bank" };
const reportWaypoints = [
  blankWaypoint(29 + 7.6 / 60, -(90 + 13.01 / 60), "Start"),
  {
    ...blankWaypoint(30, -90, "Mid"),
    leg_speed_kn: 8,
    xtd_port_nm: 0.5,
    xtd_stbd_nm: 0.75,
    turn_radius_nm: 0.1,
    stop_kind: "pilot",
    hold_hours: 12,
    notes: "Report to VTS",
    symbol: "wp_diamond",
  },
  blankWaypoint(31, -89.5, "End"),
];
const summaryReport = buildRouteReport({
  route: reportRoute,
  waypoints: reportWaypoints,
  variant: "summary",
  generatedEpochSecs: 1_800_000_000,
});
const detailedReport = buildRouteReport({
  route: reportRoute,
  waypoints: reportWaypoints,
  variant: "detailed",
  vessel: "MV Example \u00b7 1234567",
  generatedEpochSecs: 1_800_000_000,
});
check(
  formatRouteCourseDegrees(167.6) === "168\u00b0 T" &&
    formatRouteCourseDegrees(0) === "000\u00b0 T" &&
    formatRouteCourseDegrees(null) === "\u2014",
  "formatRouteCourseDegrees prints the whole-degree course with its degree sign, else the placeholder",
);
check(
  summaryReport.orientation === "portrait" &&
    summaryReport.columns.map((column) => column.label).join("|") ===
      "Wpt No & Name|Lat/Lon|Cse/Dist|Spd/Leg Time|Accum Dist",
  "the summary report is portrait: the four waypoint pairs plus the right-hand Accum Dist",
);
check(
  detailedReport.orientation === "landscape" &&
    detailedReport.columns.map((column) => column.label).join("|") ===
      "Wpt No & Name|Lat/Lon|Cse/Dist|Spd/Leg Time|XTD P / XTD S|Turn Radius / Symbol|Accum Dist|BRM notes",
  "the detailed report is landscape — the four pairs plus XTD, turn radius / symbol, accum dist and the BRM notes",
);
check(
  ROUTE_REPORT_VARIANTS.map((entry) => entry.label).join(" / ") ===
    "Summary (Portrait) / Detailed (Landscape)",
  "the variant table prints the two labels the print preview offers",
);
check(
  routeReportSpec("detailed").orientation === "landscape" &&
    routeReportSpec("summary").columns.length === 5,
  "routeReportSpec answers the variant's own orientation and columns",
);
check(
  summaryReport.rows.length === 3 &&
    summaryReport.rows[0].seqLabel === "01" &&
    summaryReport.rows[2].seqLabel === "03",
  "one printed row per waypoint, numbered 01..",
);
check(
  summaryReport.rows[0].latitude === "29\u00b007.600\u2032N" &&
    summaryReport.rows[0].longitude === "090\u00b013.010\u2032W",
  "the position cell prints the degree-signed DDM (\u00b0 and \u2032), not the compact hyphen form",
);
check(
  /^\d{3}\u00b0 T$/.test(summaryReport.rows[1].course) &&
    summaryReport.rows[1].course.endsWith("\u00b0 T"),
  "the course cell carries the degree sign (\u00b0 T)",
);
check(
  summaryReport.rows[0].course === "\u2014" &&
    summaryReport.rows[0].distance === "\u2014" &&
    summaryReport.rows[0].speed === "\u2014" &&
    summaryReport.rows[0].legTime === "\u2014" &&
    summaryReport.rows[0].accumDistance === "\u2014",
  "the first waypoint has no incoming leg, so its leg cells print the placeholder",
);
check(summaryReport.rows[1].speed === "8.0 Kts", "a leg speed override prints on the row it governs");
check(
  detailedReport.rows[1].xtdPort === "0.50 NM" &&
    detailedReport.rows[1].xtdStbd === "0.75 NM" &&
    detailedReport.rows[1].turnRadius === "0.10 NM",
  "the detailed row prints the XTD pair and the turn radius to two decimals",
);
check(
  detailedReport.rows[1].symbol === "\u25c6 wp_diamond" &&
    detailedReport.rows[0].symbol === "\u25cf wp_circle",
  "the symbol cell prints the waypoint's own symbol, else the route default",
);
check(
  detailedReport.rows[1].brmNotes === "Pilot \u00b7 hold 12 h \u00b7 Report to VTS" &&
    detailedReport.rows[0].brmNotes === "\u2014",
  "the BRM cell joins stop, hold and notes — and prints the placeholder when nothing is recorded",
);
check(
  detailedReport.rows[2].accumDistance === detailedReport.totals.distance &&
    summaryReport.rows[2].accumDistance === summaryReport.totals.distance,
  "the last row's accum dist is the route's total distance (routeLegs' own cumulative sum, never a second sum)",
);
check(
  detailedReport.title === "Route Report \u2014 Passage" &&
    detailedReport.vessel === "MV Example \u00b7 1234567" &&
    summaryReport.vessel === "",
  "the header names the route and shows the vessel identity line — nothing invented when unset",
);
check(
  detailedReport.meta.some((field) => field.label === "Total Dist") &&
    !detailedReport.meta.some((field) => field.label === "Generated") &&
    detailedReport.generated === formatFullEpochSecs(1_800_000_000) &&
    detailedReport.routeNotes === "Keep clear of the bank",
  "the route facts stay in the meta grid; the date/time stamp lives on the footer model",
);

// The overview geometry: deterministic vector maths, no chart capture needed.
const overview = routeOverviewGeometry(reportWaypoints);
check(
  overview.points.length === 3 && overview.track.startsWith("M ") && overview.track.includes(" L "),
  "the overview plots one point per waypoint and joins them with a path",
);
check(
  overview.points.every(
    (point) =>
      point.x >= 0 &&
      point.x <= ROUTE_OVERVIEW_WIDTH &&
      point.y >= 0 &&
      point.y <= ROUTE_OVERVIEW_HEIGHT,
  ),
  "every plotted point stays inside the overview box",
);
check(
  JSON.stringify(overview) === JSON.stringify(routeOverviewGeometry(reportWaypoints)),
  "the overview geometry is deterministic for the same waypoints",
);
const emptyOverview = routeOverviewGeometry([]);
check(
  emptyOverview.points.length === 0 && emptyOverview.track === "" && emptyOverview.bounds === null,
  "an empty route has no geometry (the overview prints its honest empty line)",
);
const singleOverview = routeOverviewGeometry([blankWaypoint(30, -90, "Only")]);
check(
  singleOverview.points.length === 1 &&
    singleOverview.track === "" &&
    singleOverview.points[0].x === ROUTE_OVERVIEW_WIDTH / 2 &&
    singleOverview.points[0].y === ROUTE_OVERVIEW_HEIGHT / 2,
  "a single fix lands dead centre with no track",
);
const northUp = routeOverviewGeometry([blankWaypoint(30, -90, "S"), blankWaypoint(31, -90, "N")]);
check(northUp.points[1].y < northUp.points[0].y, "north is up: the northern waypoint plots higher");
const eastRight = routeOverviewGeometry([blankWaypoint(30, -90, "W"), blankWaypoint(30, -89, "E")]);
check(eastRight.points[1].x > eastRight.points[0].x, "east is right: the eastern waypoint plots further right");

// The print preview modal and the two document components.
const reportModalTs = read("src/components/RouteReportModal.tsx");
for (const needle of [
  "useRoute()",
  "useVessel()",
  "vesselHeadline(vessel.vessel)",
  "buildRouteReport(",
  "RouteReportSheet",
  "createPortal",
  "report-print-portal",
  "document.body",
  "RadioGroup",
  'variant="segment"',
  "Report variant",
  "Include Chart Overview",
  "Alternate row shading",
  "alternateRows",
  "report-controls__row",
  "Headers and",
  "window.print()",
]) {
  check(reportModalTs.includes(needle), `RouteReportModal.tsx must provide ${needle}`);
}
check(
  !reportModalTs.includes('className="report-sheet"'),
  "the modal renders the shared RouteReportSheet — no second inline copy of the sheet",
);
check(
  !reportModalTs.includes("@tauri-apps/api") && !/\binvoke\(/.test(reportModalTs),
  "RouteReportModal performs no data access of its own",
);
const reportSheetTs = read("src/components/RouteReportSheet.tsx");
for (const needle of [
  "RouteReportOverview",
  "data-orientation={model.orientation}",
  "data-alt-rows={alternateRows ? \"true\" : undefined}",
  "report-head__vessel",
  "model.vessel",
  "<colgroup>",
  "report-table__running-title",
  "scope=\"colgroup\"",
  "colSpan={model.columns.length}",
  "report-notes-slot",
  "report-table report-table--",
  "cellContent(",
  "report-foot__rule",
  "report-foot__bar",
  "report-foot__stamp",
  "report-foot__generated",
  "APP_INFO.displayName",
  "APP_INFO.version",
  "{model.generated}",
]) {
  check(reportSheetTs.includes(needle), `RouteReportSheet.tsx must provide ${needle}`);
}
check(
  !reportSheetTs.includes("@tauri-apps/api") && !/\binvoke\(/.test(reportSheetTs),
  "RouteReportSheet performs no data access of its own",
);
const reportOverviewTs = read("src/components/RouteReportOverview.tsx");
for (const needle of [
  "<svg",
  'role="img"',
  "routeOverviewGeometry",
  "chartSnapshotUrl",
  "report-overview__track",
  "report-overview__caption",
  "not for",
]) {
  check(reportOverviewTs.includes(needle), `RouteReportOverview.tsx must provide ${needle}`);
}
check(
  routeDetailsTs.includes("<RouteReportModal") && routeDetailsTs.includes("setReportOpen(true)"),
  "Route Details opens the print preview from the menu's Print Route Report",
);
check(
  !routeDetailsTs.includes('label: "Print Route Report"'),
  "Print Route Report is a real menu action now — it must not stay in the reserved placeholder list",
);

/* ------------------------------------------------------- 12 — Route Export (Phase 3a) -- */

// The format picker: CSV, GPX and KML are all offered (Phase 3c completes the set).
check(
  ROUTE_EXPORT_FORMATS.map((format) => format.id).join("|") === "csv|gpx|kml" &&
    ROUTE_EXPORT_FORMATS.every((format) => format.enabled),
  "CSV, GPX and KML are all offered — no format is left disabled",
);
check(
  ROUTE_EXPORT_FORMATS.map((format) => format.label).join(" | ") ===
    "CSV (.csv) | GPX (.gpx) | KML (.kml)",
  "the format labels the picker prints",
);
check(
  ROUTE_EXPORT_FORMATS.find((format) => format.id === "gpx").note.includes("<wpt>") &&
    ROUTE_EXPORT_FORMATS.find((format) => format.id === "gpx").note.includes("<rte>"),
  "the GPX note says what the document holds — placemarks plus an ordered route",
);
check(
  ROUTE_EXPORT_FORMATS.find((format) => format.id === "kml").note.includes("Waypoints") &&
    ROUTE_EXPORT_FORMATS.find((format) => format.id === "kml").note.includes("Route") &&
    ROUTE_EXPORT_FORMATS.find((format) => format.id === "kml").note.includes("Google Earth"),
  "the KML note names its two folders and the Google Earth offer",
);

// The two scopes, with the labels the option's Toggle row shows in effect.
check(
  ROUTE_EXPORT_SCOPES.map((entry) => entry.value).join("|") === "summary|detailed" &&
    ROUTE_EXPORT_SCOPES[0].label === "Summary (Spreadsheet)" &&
    ROUTE_EXPORT_SCOPES[1].label === "Detailed (Corridor & BRM)",
  "the export scopes are Summary (Spreadsheet) and Detailed (Corridor & BRM)",
);
check(
  routeExportScopeLabel("detailed") === "Detailed (Corridor & BRM)" &&
    routeExportScopeLabel("summary") === "Summary (Spreadsheet)",
  "routeExportScopeLabel answers the label a scope control prints in effect",
);

// The spec the Rust writer receives.
const csvExportRoute = { ...reportRoute, name: "  Passage  " };
const csvWaypoints = [
  { ...reportWaypoints[0], name: "  " },
  reportWaypoints[1],
  reportWaypoints[2],
];
const csvSummary = buildRouteCsvExport({
  route: csvExportRoute,
  waypoints: csvWaypoints,
  scope: "summary",
  formulaNumeric: true,
  utf8Bom: true,
  generatedEpochSecs: 1_800_000_000,
});
const csvDetailed = buildRouteCsvExport({
  route: csvExportRoute,
  waypoints: csvWaypoints,
  scope: "detailed",
  formulaNumeric: false,
  utf8Bom: false,
  generatedEpochSecs: 1_800_000_000,
});
check(
  csvSummary.rows.length === 3 && csvSummary.route_name === "Passage",
  "one CSV row per waypoint, and the route name is trimmed for the save dialog",
);
check(
  csvSummary.scope === "summary" &&
    csvSummary.formula_numeric === true &&
    csvSummary.utf8_bom === true &&
    csvDetailed.scope === "detailed" &&
    csvDetailed.formula_numeric === false &&
    csvDetailed.utf8_bom === false,
  "the scope / formula-numeric / BOM options reach the spec unchanged",
);
check(
  csvSummary.rows[0].wpt_no === "01" &&
    csvSummary.rows[2].wpt_no === "03" &&
    csvSummary.rows[0].name === "",
  "a blank waypoint name is an empty cell (never the print placeholder) and the numbering is 01..",
);
check(
  csvSummary.rows[0].latitude === "29\u00b007.600\u2032N" &&
    csvSummary.rows[1].course === summaryReport.rows[1].course &&
    csvSummary.rows[1].distance === summaryReport.rows[1].distance &&
    csvSummary.rows[1].leg_time === summaryReport.rows[1].legTime,
  "every display string is the print model's own — one formatter for the sheet and the spreadsheet",
);
check(
  csvDetailed.rows[1].xtd_port === "0.50 NM" &&
    csvDetailed.rows[1].xtd_stbd === "0.75 NM" &&
    csvDetailed.rows[1].turn_radius === "0.10 NM" &&
    csvDetailed.rows[1].brm_notes === "Pilot \u00b7 hold 12 h \u00b7 Report to VTS",
  "the Detailed scope carries the corridor facts and the BRM cell",
);
check(
  csvSummary.rows[0].course_deg === null &&
    csvSummary.rows[0].leg_dist_nm === null &&
    csvSummary.rows[0].accum_dist_nm === null &&
    csvSummary.rows[0].speed_kts === null &&
    csvSummary.rows[0].leg_minutes === null,
  "the first waypoint has no incoming leg, so its numeric leg values are null (an empty cell)",
);
check(
  csvSummary.rows[1].lat_deg === reportWaypoints[1].lat &&
    csvSummary.rows[1].lon_deg === reportWaypoints[1].lon &&
    csvSummary.rows[1].speed_kts === 8 &&
    csvSummary.rows[1].xtd_port_nm === 0.5 &&
    csvSummary.rows[1].xtd_stbd_nm === 0.75 &&
    csvSummary.rows[1].turn_radius_nm === 0.1,
  "the numeric columns carry the record's own numbers",
);
check(
  close(
    csvSummary.rows[2].accum_dist_nm,
    csvSummary.rows[1].accum_dist_nm + csvSummary.rows[2].leg_dist_nm,
  ),
  "accum_dist_nm is routeLegs' own cumulative sum, not a second sum",
);
check(
  csvSummary.rows[2].accum_dist_nm.toFixed(3) ===
    summaryReport.rows[2].accumDistance.replace(" NM", ""),
  "the cumulative distance matches the three-decimal reading the sheet prints",
);
check(
  close(csvSummary.rows[1].leg_minutes, csvSummary.rows[1].leg_dist_nm / 8 * 60),
  "leg_minutes is the leg's elapsed hours in minutes",
);

/* ------------------------------------------------- 12b — GPX export (Phase 3b) -- */

// The GPX spec: the route's name, the creator identity and one waypoint record each.
const gpxExport = buildRouteGpxExport({
  route: csvExportRoute,
  waypoints: csvWaypoints,
  creator: "  RoutePro 0.1.0  ",
});
check(
  gpxExport.route_name === "Passage" && gpxExport.creator === "RoutePro 0.1.0",
  "the GPX spec carries the trimmed route name and the creator identity",
);
check(
  gpxExport.waypoints.length === 3 &&
    gpxExport.waypoints[0].name === "" &&
    gpxExport.waypoints[1].name === "Mid" &&
    gpxExport.waypoints[2].name === "End",
  "one GPX waypoint per route waypoint, in route order, with a blank name kept blank",
);
check(
  gpxExport.waypoints[0].lat === reportWaypoints[0].lat &&
    gpxExport.waypoints[0].lon === reportWaypoints[0].lon &&
    gpxExport.waypoints[2].lat === reportWaypoints[2].lat,
  "each GPX waypoint carries the draft's own position",
);
check(
  gpxExport.waypoints[1].comment === "Pilot \u00b7 hold 12 h \u00b7 Report to VTS" &&
    gpxExport.waypoints[0].comment === "" &&
    gpxExport.waypoints[2].comment === "",
  "the GPX comment is the BRM line without the print placeholder (empty when nothing is recorded)",
);
check(
  gpxExport.waypoints[1].comment === waypointBrmLine(reportWaypoints[1]) &&
    detailedReport.rows[1].brmNotes === gpxExport.waypoints[1].comment,
  "the GPX comment and the printed BRM cell are one line — one implementation",
);

/* ------------------------------------------------- 12c — KML export (Phase 3c) -- */

// The KML spec: the balloon facts, each present only when the leg carries it.
const kmlExport = buildRouteKmlExport({
  route: csvExportRoute,
  waypoints: csvWaypoints,
  generatedEpochSecs: 1_800_000_000,
});
check(
  kmlExport.route_name === "Passage" && kmlExport.waypoints.length === 3,
  "the KML spec names the route and carries one waypoint each, in route order",
);
check(
  kmlExport.waypoints[0].name === "" &&
    kmlExport.waypoints[1].name === "Mid" &&
    kmlExport.waypoints[0].lat === reportWaypoints[0].lat &&
    kmlExport.waypoints[0].lon === reportWaypoints[0].lon,
  "each KML waypoint carries the draft's name and its own position",
);
check(
  kmlExport.waypoints[0].course === null &&
    kmlExport.waypoints[0].distance === null &&
    kmlExport.waypoints[0].speed === null,
  "the first waypoint has no incoming leg — no course / distance / speed fact at all",
);
check(
  kmlExport.waypoints[1].course === summaryReport.rows[1].course &&
    kmlExport.waypoints[1].distance === summaryReport.rows[1].distance &&
    kmlExport.waypoints[1].speed === summaryReport.rows[1].speed &&
    kmlExport.waypoints[2].course !== null,
  "the balloon facts are the print model's own strings (one formatter)",
);
check(
  kmlExport.waypoints[1].brm === "Pilot \u00b7 hold 12 h \u00b7 Report to VTS" &&
    kmlExport.waypoints[0].brm === null &&
    kmlExport.waypoints[2].brm === null,
  "the KML BRM fact is waypointBrmLine, null where nothing is recorded",
);
check(
  kmlExport.waypoints[0].position ===
    `${summaryReport.rows[0].latitude}, ${summaryReport.rows[0].longitude}` &&
    kmlExport.waypoints[0].position.includes("29\u00b007.600\u2032N"),
  "the KML position line is the print model's own DDM pair",
);

// The export dialog and the wiring that opens it.
const exportModalTs = read("src/components/RouteExportModal.tsx");
for (const needle of [
  "useRoute()",
  "buildRouteCsvExport(",
  "buildRouteGpxExport(",
  "buildRouteKmlExport(",
  "exportRouteCsv(",
  "exportRouteGpx(",
  "exportRouteKml(",
  "detectGoogleEarth(",
  "openInGoogleEarth(",
  "onOpenInGoogleEarth",
  "Open in Google Earth",
  "googleEarthPath",
  "Export KML",
  "GPX_CREATOR",
  "APP_INFO",
  "Modal",
  "RadioGroup",
  'variant="segment"',
  "ToggleList",
  "Toggle",
  "Scope",
  "Formula-ready numeric columns",
  "UTF-8 BOM",
  "aria-disabled",
  "Route exported",
  "Export failed",
  "Google Earth could not be opened",
  "waypoint(s)",
  "Export GPX",
  "routeExportScopeLabel(",
  "ROUTE_EXPORT_FORMATS",
]) {
  check(exportModalTs.includes(needle), `RouteExportModal.tsx must provide ${needle}`);
}
check(
  !exportModalTs.includes("@tauri-apps/api") && !/\binvoke\(/.test(exportModalTs),
  "RouteExportModal performs no data access of its own — the guarded door does the call",
);
check(
  (exportModalTs.match(/await openInGoogleEarth\(/g) ?? []).length === 1 &&
    exportModalTs.includes("async function onOpenInGoogleEarth"),
  "the Google Earth launch happens in one place only — the operator's button handler, never on export",
);
check(
  !/window\.|document\./.test(exportModalTs.replace(/document\.body/g, "")),
  "RouteExportModal touches no DOM of its own",
);
check(
  routeDetailsTs.includes("<RouteExportModal") &&
    routeDetailsTs.includes("setExportOpen(true)") &&
    routeDetailsTs.includes('title="Export the route'),
  "Route Details opens the shared export dialog from the menu's Export (.gpx, .kml, .csv)",
);
check(
  !routeDetailsTs.includes('label: "Export (.gpx, .kml, .csv)"'),
  "Export is a real menu action now — it must not stay in the reserved placeholder list",
);

// The guarded door: every command name spelled once, through `safeInvokeDetailed`.
const exportApiTs = read("src/routeExportApi.ts");
for (const needle of [
  "safeInvokeDetailed",
  '"export_route_csv"',
  '"export_route_gpx"',
  '"export_route_kml"',
  '"detect_google_earth"',
  '"open_in_google_earth"',
  "export async function exportRouteCsv",
  "export async function exportRouteGpx",
  "export async function exportRouteKml",
  "export async function detectGoogleEarth",
  "export async function openInGoogleEarth",
  "logError",
]) {
  check(exportApiTs.includes(needle), `routeExportApi.ts must provide ${needle}`);
}
check(
  !/\binvoke\(/.test(exportApiTs) && !exportApiTs.includes("@tauri-apps/api"),
  "routeExportApi.ts goes through the guarded bridge only",
);
for (const needle of ["export interface RouteExportOutcome", "path: string;", "bytes: number;", "rows: number;"]) {
  check(typesTs.includes(needle), `src/types.ts must mirror RouteExportOutcome (${needle})`);
}

// The Rust side: the command, the CSV contract's needles and the Google Earth seam.
const routeExportRs = read("src-tauri/src/route_export.rs");
for (const needle of [
  "pub const UTF8_BOM",
  "pub async fn export_route_csv",
  "blocking_save_file",
  "\"lat_deg\"",
  "\"lon_deg\"",
  "\"course_deg\"",
  "\"leg_dist_nm\"",
  "\"accum_dist_nm\"",
  "\"speed_kts\"",
  "\"leg_minutes\"",
  "\"xtd_port_nm\"",
  "\"xtd_stbd_nm\"",
  "\"turn_radius_nm\"",
  "fn csv_field",
  "fn numeric_field",
  "fn guard_text",
  "mod tests {",
]) {
  check(routeExportRs.includes(needle), `route_export.rs must provide ${needle}`);
}
const googleEarthRs = read("src-tauri/src/google_earth.rs");
for (const needle of [
  "pub async fn detect_google_earth",
  "pub async fn open_in_google_earth",
  "ProgramFiles(x86)",
  "google-earth-pro",
  "google-earth",
  "fn validate_document",
  "Command::new(executable).arg(document)",
  "mod tests {",
]) {
  check(googleEarthRs.includes(needle), `google_earth.rs must provide ${needle}`);
}
const routeExportGpxRs = read("src-tauri/src/route_export_gpx.rs");
for (const needle of [
  "pub async fn export_route_gpx",
  "pub fn compose_gpx",
  "use crate::route_export::{",
  "\"<?xml version=\\\"1.0\\\" encoding=\\\"UTF-8\\\"?>\\n\"",
  "http://www.topografix.com/GPX/1/1",
  "version=\\\"1.1\\\"",
  "<{tag} lat=",
  "push_waypoint(&mut xml, \"wpt\",",
  "push_waypoint(&mut xml, \"rtept\",",
  "<cmt>",
  "<metadata>",
  "suggested_file_name(&spec.route_name, \"gpx\")",
  "save_export_path(",
  "write_export_at(",
  "mod tests {",
]) {
  check(routeExportGpxRs.includes(needle), `route_export_gpx.rs must provide ${needle}`);
}
check(
  !routeExportGpxRs.includes("Command::new") && !routeExportGpxRs.includes("std::process"),
  "the GPX writer launches nothing — it composes and writes a document",
);
check(
  routeExportRs.includes("pub(crate) async fn save_export_path") &&
    routeExportRs.includes("pub(crate) fn write_export_at") &&
    routeExportRs.includes("pub(crate) fn suggested_file_name(route_name: &str, extension: &str)"),
  "one save-dialog flow, one writer and one naming rule are shared by every export format",
);
check(
  routeExportRs.includes("pub(crate) fn xml_text") && routeExportRs.includes("pub(crate) fn coordinate"),
  "one XML escaper and one coordinate rule are shared by the GPX and KML writers",
);
const routeExportKmlRs = read("src-tauri/src/route_export_kml.rs");
for (const needle of [
  "pub async fn export_route_kml",
  "pub fn compose_kml",
  "use crate::route_export::{",
  "fn description(",
  "fn push_waypoint_pin(",
  "<?xml version=\\\"1.0\\\" encoding=\\\"UTF-8\\\"?>\\n",
  "http://www.opengis.net/kml/2.2",
  "<Document>",
  "<name>Waypoints</name>",
  "<name>Route</name>",
  "<Point>",
  "<LineString>",
  "<tessellate>1</tessellate>",
  'suggested_file_name(&spec.route_name, "kml")',
  "save_export_path(",
  "write_export_at(",
  "\"Position\"",
  "\"Course\"",
  "\"Distance\"",
  "\"Speed\"",
  "\"BRM\"",
  "mod tests {",
]) {
  check(routeExportKmlRs.includes(needle), `route_export_kml.rs must provide ${needle}`);
}
check(
  // KML writes lon,lat — the tuple is built (lon, lat) and never flipped.
  routeExportKmlRs.includes("let lon = coordinate(waypoint.lon, false, index)?;") &&
    routeExportKmlRs.includes("positions.push((lon, lat));") &&
    !routeExportKmlRs.includes("positions.push((lat, lon))"),
  "the KML writer builds its coordinate pair longitude-first",
);
check(
  !routeExportKmlRs.includes("Command::new") && !routeExportKmlRs.includes("std::process"),
  "the KML writer launches nothing — the export dialog offers the Google Earth prompt",
);
check(
  libRs.includes("mod route_export_gpx;") &&
    libRs.includes("route_export_gpx::export_route_gpx"),
  "lib.rs must declare and register the GPX export module",
);
check(
  libRs.includes("mod route_export_kml;") &&
    libRs.includes("route_export_kml::export_route_kml"),
  "lib.rs must declare and register the KML export module",
);
check(
  !googleEarthRs.includes("sh -c") && !googleEarthRs.includes("cmd /C") && !googleEarthRs.includes(".arg(\""),
  "the Google Earth launch interpolates nothing into a command string",
);
for (const needle of ["route_export::export_route_csv", "google_earth::detect_google_earth", "google_earth::open_in_google_earth"]) {
  check(libRs.includes(needle), `lib.rs must register ${needle}`);
}

/* ------------------------------------------- 13 — Route Check, Phase 4a (V017) -- */

// The pure presentation helpers: the severity vocabulary, the deterministic order, the two list
// filters, the verdict and the measured counts.
check(
  ROUTE_CHECK_SEVERITIES.join(",") === "critical,warning,info" &&
    ROUTE_CHECK_SEVERITY_LABEL.critical === "Critical" &&
    ROUTE_CHECK_SEVERITY_LABEL.warning === "Warning" &&
    ROUTE_CHECK_SEVERITY_LABEL.info === "Info",
  "the Route Check severity vocabulary is critical / warning / info",
);
check(
  findingBadgeVariant("critical") === "danger" &&
    findingBadgeVariant("warning") === "warning" &&
    findingBadgeVariant("info") === "info",
  "every severity is its own Badge variant — critical danger, warning warning, info info",
);
const rcFinding = (patch = {}) => ({
  key: "v1:1:speed-unset:leg:0",
  code: "speed-unset",
  severity: "warning",
  scope: "leg",
  subject_index: 0,
  latitude: 1,
  longitude: 0,
  title: "Leg 1 has no speed",
  detail: "Neither the leg speed override nor the route planned speed is usable.",
  measured: [],
  acknowledged: false,
  ack_note: "",
  ack_epoch_secs: 0,
  ...patch,
});
check(
  findingSubjectLabel(rcFinding({ scope: "route", subject_index: null })) === "Route" &&
    findingSubjectLabel(rcFinding({ scope: "waypoint", subject_index: 1 })) === "WP 02" &&
    findingSubjectLabel(rcFinding({ scope: "leg", subject_index: 0 })) === "Leg 01",
  "findingSubjectLabel names the route, WP 02 or Leg 01 (1-based)",
);
const rcList = [
  rcFinding({
    key: "v1:1:template-route:route",
    code: "template-route",
    severity: "info",
    scope: "route",
    subject_index: null,
  }),
  rcFinding({
    key: "v1:1:turn-sharp:wp:1",
    code: "turn-sharp",
    severity: "warning",
    scope: "waypoint",
    subject_index: 1,
  }),
  rcFinding({
    key: "v1:1:leg-zero-length:leg:0",
    code: "leg-zero-length",
    severity: "critical",
    scope: "leg",
    subject_index: 0,
  }),
  rcFinding({
    key: "v1:1:speed-unset:leg:0",
    code: "speed-unset",
    severity: "warning",
    scope: "leg",
    subject_index: 0,
    acknowledged: true,
    ack_note: "known",
    ack_epoch_secs: 1_800_000_000,
  }),
];
check(
  [...rcList]
    .sort(compareFindings)
    .map((finding) => finding.code)
    .join("|") === "leg-zero-length|turn-sharp|speed-unset|template-route",
  "compareFindings orders severity → scope → subject → key (the order Rust emits)",
);
check(
  visibleFindings(rcList, { hideAcknowledged: false, showInfo: false })
    .map((finding) => finding.code)
    .join("|") === "leg-zero-length|turn-sharp|speed-unset",
  "the default filter hides info advisories and keeps acknowledged rows listed",
);
check(
  visibleFindings(rcList, { hideAcknowledged: true, showInfo: false })
    .map((finding) => finding.code)
    .join("|") === "leg-zero-length|turn-sharp",
  "Hide acknowledged drops the acknowledged row from the list",
);
check(
  visibleFindings(rcList, { hideAcknowledged: false, showInfo: true }).length === 4 &&
    visibleFindings(rcList, { hideAcknowledged: true, showInfo: true }).length === 3,
  "Show info admits the advisories, and the two filters compose",
);
check(
  rcList.length === 4 &&
    visibleFindings(rcList, { hideAcknowledged: false, showInfo: true }) !== rcList,
  "visibleFindings returns a copy in the deterministic order, never the input array",
);
const rcScan = (findings, patch = {}) => ({
  route_id: 1,
  scanned_epoch_secs: 1_800_000_000,
  phase: "geometry",
  archive_id: "",
  chart_scan_stale: false,
  chart_scan_fingerprint: "",
  criteria: {
    draft_m: null,
    min_ukc_m: 0.6,
    safety_contour_m: 10,
    default_xtd_nm: 0.5,
    calc_method: "great_circle",
    rule_set_version: 1,
  },
  findings,
  counts: {
    total: findings.length,
    critical: 0,
    warning: findings.length,
    info: 0,
    acknowledged: 0,
    unresolved: findings.length,
    cleared_acks: 0,
  },
  notes: [],
  ...patch,
});
check(routeCheckStatus(null) === "not-run", "no scan is not-run");
check(
  routeCheckStatus(rcScan([rcFinding()])) === "needs-review" &&
    routeCheckStatus(rcScan([rcFinding({ acknowledged: true })])) === "reviewed",
  "a critical/warning is reviewed only once every one is acknowledged",
);
check(
  routeCheckStatus(rcScan([rcFinding({ severity: "info" })])) === "reviewed",
  "an unacknowledged info advisory does not block reviewed",
);
check(
  routeCheckStatusLine(null).startsWith("Not run") &&
    routeCheckStatusLine(rcScan([rcFinding()])).startsWith("Needs review — 1 unacknowledged") &&
    routeCheckStatusLine(rcScan([])).startsWith("Reviewed"),
  "the status line names the state in plain words",
);
check(
  // The rollup never claims a review that never happened: an info-only scan has nothing to
  // acknowledge, so it must not print the acknowledgement sentence.
  routeCheckStatusLine(rcScan([rcFinding({ severity: "info" })])).startsWith(
    "Reviewed — no critical or warning finding; 1 advisory note only.",
  ) &&
    !routeCheckStatusLine(rcScan([rcFinding({ severity: "info" })])).includes("acknowledged") &&
    routeCheckStatusLine(rcScan([rcFinding({ acknowledged: true })])).startsWith(
      "Reviewed — every critical and warning finding is acknowledged.",
    ) &&
    routeCheckStatusLine(
      rcScan([
        rcFinding({ acknowledged: true }),
        rcFinding({ key: "v1:1:speed-invalid:leg:0", code: "speed-invalid", severity: "info" }),
      ]),
    ).startsWith("Reviewed — every critical and warning finding is acknowledged."),
  "an info-only scan states there is no critical or warning finding — it never claims an acknowledgement; the all-acknowledged rollup needs a critical/warning finding to exist",
);
check(
  describeCheckCounts({
    total: 0,
    critical: 0,
    warning: 0,
    info: 0,
    acknowledged: 0,
    unresolved: 0,
    cleared_acks: 0,
  }) === "No findings." &&
    describeCheckCounts({
      total: 4,
      critical: 1,
      warning: 2,
      info: 1,
      acknowledged: 1,
      unresolved: 3,
      cleared_acks: 0,
    }) === "4 findings \u00b7 1 critical \u00b7 2 warnings \u00b7 1 info \u00b7 1 acknowledged",
  "describeCheckCounts prints the measured totals",
);
check(
  formatScanStamp(0) === "\u2014" &&
    formatScanStamp(Number.NaN) === "\u2014" &&
    formatScanStamp(1_800_000_000) === formatFullEpochSecs(1_800_000_000),
  "formatScanStamp reuses the shared epoch formatter and the placeholder for a missing stamp",
);

// The parity vector: `routeLegs` (TS) and the Rust rule engine assert the same numbers over the
// same three fixes — one geometry model on both sides of the bridge.
const parityPlan = routeLegs(
  { planned_speed_kn: 12, default_calc_method: "great_circle" },
  [
    { seq_order: 0, lat: 35.9, lon: 14.5, leg_speed_kn: null },
    { seq_order: 1, lat: 36.0, lon: 14.6, leg_speed_kn: null },
    { seq_order: 2, lat: 36.1, lon: 14.7, leg_speed_kn: null },
  ],
);
check(
  close(parityPlan.legs[0].distanceNm, 7.7248116139655325) &&
    close(parityPlan.legs[0].courseDeg, 38.961852057096053) &&
    close(parityPlan.legs[1].distanceNm, 7.7209375754942142) &&
    close(parityPlan.legs[1].courseDeg, 38.926255171087348),
  "routeLegs pins the parity vector the Rust route_check_rules test asserts over the same fixes",
);
const turnParityPlan = routeLegs(
  { planned_speed_kn: null, default_calc_method: "great_circle" },
  [
    { seq_order: 0, lat: 0, lon: 0, leg_speed_kn: null },
    { seq_order: 1, lat: 1, lon: 0, leg_speed_kn: null },
    { seq_order: 2, lat: 0, lon: -1, leg_speed_kn: null },
  ],
);
check(
  close(turnParityPlan.legs[0].courseDeg, 0) &&
    close(turnParityPlan.legs[1].courseDeg, 225.00436354465515) &&
    Math.abs(turnParityPlan.legs[1].courseDeg - turnParityPlan.legs[0].courseDeg) > 120,
  "the turn fixture crosses the cardinal wrap — the angle the Rust turn-sharp test uses",
);

// V017 — the route-check schema (settings singleton, snapshot, acks) and its registration.
const schemaV017 = read("src-tauri/migrations/V017__route_check.sql");
for (const needle of [
  "CREATE TABLE route_check_settings",
  "INTEGER PRIMARY KEY CHECK (id = 1)",
  "CHECK (min_ukc_m >= 0 AND min_ukc_m <= 50)",
  "CHECK (default_xtd_nm >= 0 AND default_xtd_nm <= 100)",
  "INSERT INTO route_check_settings (id) VALUES (1)",
  "CREATE TABLE route_check_scans",
  "route_id            INTEGER PRIMARY KEY REFERENCES routes(id) ON DELETE CASCADE",
  "CHECK (phase IN ('geometry', 'geometry+chart'))",
  "CREATE TABLE route_check_acks",
  "route_id            INTEGER NOT NULL REFERENCES routes(id) ON DELETE CASCADE",
  "PRIMARY KEY (route_id, finding_key)",
  "CHECK (length(note) <= 500)",
]) {
  check(schemaV017.includes(needle), `V017 must carry: ${needle}`);
}
check(
  dbRs.includes('name: "V017__route_check.sql"') && dbRs.includes("version: 17"),
  "db.rs must register V017",
);
check(
  dbRs.includes("fn v017_adds_the_route_check_tables_to_a_v016_database"),
  "db.rs must carry the V017 forward-migration test",
);

// The pure rule engine: deterministic keys, the severity vocabulary and every Phase 4a rule code.
const rulesRs = read("src-tauri/src/route_check_rules.rs");
for (const needle of [
  "pub(crate) const RULE_SET_VERSION: i64 = 1;",
  "pub(crate) fn finding_key(code: &str, subject: &str) -> String",
  'format!("v1:{RULE_SET_VERSION}:{code}:{subject}")',
  "pub(crate) fn evaluate_geometry(input: &RouteCheckInput<'_>) -> Vec<RouteCheckFinding>",
  "pub(crate) fn turn_delta_deg(in_course: f64, out_course: f64) -> f64",
  "pub struct RouteCheckFinding",
  "pub struct RouteCheckMetric",
  "pub(crate) struct RouteCheckInput",
  "mod tests {",
]) {
  check(rulesRs.includes(needle), `route_check_rules.rs must provide ${needle}`);
}
for (const code of [
  "route-too-short",
  "invalid-fix",
  "leg-uncomputable",
  "leg-zero-length",
  "duplicate-waypoint",
  "speed-unset",
  "speed-invalid",
  "xtd-unset",
  "xtd-defaulted-side",
  "corridor-zero",
  "corridor-wider-than-leg",
  "turn-sharp",
  "turn-radius-unset",
  "turn-tight",
  "leg-extreme-long",
  "template-route",
  "hold-without-stop",
]) {
  check(rulesRs.includes(`"${code}"`), `route_check_rules.rs must emit the ${code} rule`);
}

// `route.rs` exposes the one leg-geometry implementation the rules reuse (Rule 12).
const routeRsExports = read("src-tauri/src/route.rs");
for (const needle of [
  "pub(crate) fn great_circle_nm(from: (f64, f64), to: (f64, f64)) -> Option<f64>",
  "pub(crate) fn rhumb_line_nm(from: (f64, f64), to: (f64, f64)) -> Option<f64>",
  "pub(crate) fn total_distance_nm(method: &str, points: &[(f64, f64)]) -> Option<f64>",
  "pub(crate) fn leg_course_deg(method: &str, from: (f64, f64), to: (f64, f64)) -> Option<f64>",
]) {
  check(routeRsExports.includes(needle), `route.rs must expose ${needle}`);
}

// The persistence + IPC module: the six commands, the one-transaction snapshot + ack prune, the
// key-checked acknowledgement refusal and the recorded criteria.
const routeCheckRs = read("src-tauri/src/route_check.rs");
for (const needle of [
  "pub struct RouteCheckCriteria",
  "pub struct RouteCheckCounts",
  "pub struct RouteCheckScanView",
  "pub struct RouteCheckSettings",
  "pub struct RouteCheckState",
  "pub(crate) fn load_route_check(",
  "pub(crate) fn run_route_check(",
  "pub(crate) fn acknowledge_finding(",
  "pub(crate) fn unacknowledge_finding(",
  "pub(crate) fn load_settings(",
  "pub(crate) fn save_settings(",
  "fn write_scan_in_tx(",
  "TransactionBehavior::Immediate",
  "DELETE FROM route_check_acks WHERE route_id = ?1 AND finding_key NOT IN",
  "ON CONFLICT(route_id, finding_key) DO UPDATE SET",
  "the route-check transaction could not begin",
  "the acknowledgement note is {characters} characters; the limit is {MAX_ACK_NOTE_CHARS}",
  "is not in the current route-check result",
  "has no route-check result yet — run the check first",
  "the route-check settings row is missing",
  "mod tests {",
]) {
  check(routeCheckRs.includes(needle), `route_check.rs must provide ${needle}`);
}
for (const command of [
  "route_check_get",
  "route_check_run",
  "route_check_run_chart",
  "route_check_ack",
  "route_check_unack",
  "route_check_get_settings",
  "route_check_save_settings",
]) {
  check(
    libRs.includes(`route_check::${command}`),
    `lib.rs must register route_check::${command}`,
  );
  check(
    routeCheckRs.includes(`pub async fn ${command}`),
    `route_check.rs must define ${command}`,
  );
}
check(
  libRs.includes("mod route_check;") && libRs.includes("mod route_check_rules;"),
  "lib.rs must declare the route-check modules",
);
const routeCheckCode = routeCheckRs.split("#[cfg(test)]")[0];
const rulesCode = rulesRs.split("#[cfg(test)]")[0];
check(
  !routeCheckCode.includes("let _ =") &&
    !rulesCode.includes("let _ =") &&
    !routeCheckCode.includes("if let Ok(") &&
    !rulesCode.includes("if let Ok("),
  "the route-check production code never swallows a failing Result (Rule 8)",
);
check(
  routeCheckRs.includes("PHASE_4A_NOTE") &&
    routeCheckRs.includes("Geometry and voyage-parameter check only") &&
    routeCheckRs.includes('phase: "geometry".to_string()'),
  "every Phase 4a scan carries the honest scope note and the geometry phase",
);

// The record mirrors (Rule 11): every field the Rust structs declare has its TS twin.
for (const field of [
  "subject_index",
  "latitude",
  "longitude",
  "measured",
  "acknowledged",
  "ack_note",
  "ack_epoch_secs",
  "min_ukc_m",
  "safety_contour_m",
  "default_xtd_nm",
  "calc_method",
  "rule_set_version",
  "cleared_acks",
  "unresolved",
]) {
  check(
    (routeCheckRs.includes(field) || rulesRs.includes(field)) && typesTs.includes(field),
    `route_check.rs / route_check_rules.rs and src/types.ts must both carry the field ${field}`,
  );
}
for (const needle of [
  "export type RouteCheckSeverity = \"critical\" | \"warning\" | \"info\"",
  "export interface RouteCheckFinding",
  "export interface RouteCheckCriteria",
  "export interface RouteCheckCounts",
  "export interface RouteCheckScanView",
  "export interface RouteCheckSettings",
  "export interface RouteCheckState",
  "measured: RouteCheckMetric[];",
  "acknowledged: boolean;",
]) {
  check(typesTs.includes(needle), `src/types.ts must mirror ${needle}`);
}

// The guarded door: every command spelled once, through `safeInvokeDetailed`, never a raw invoke.
const routeCheckApiTs = read("src/routeCheckApi.ts");
for (const needle of [
  "safeInvokeDetailed",
  '"route_check_get"',
  '"route_check_run"',
  '"route_check_ack"',
  '"route_check_unack"',
  '"route_check_get_settings"',
  '"route_check_save_settings"',
  "export async function loadRouteCheck",
  "export async function runRouteCheck",
  "export async function acknowledgeRouteCheckFinding",
  "export async function unacknowledgeRouteCheckFinding",
  "export async function loadRouteCheckSettings",
  "export async function saveRouteCheckSettings",
  "logError",
  "logInfo",
]) {
  check(routeCheckApiTs.includes(needle), `routeCheckApi.ts must provide ${needle}`);
}
check(
  !routeCheckApiTs.includes("@tauri-apps/api") && !/\binvoke\(/.test(routeCheckApiTs),
  "routeCheckApi.ts goes through the guarded bridge only (no raw invoke)",
);

// The drawer panel: auto-rescan on the revision, the inline Acknowledge disclosure, click-to-focus
// through onFocusWaypoint and the two filters.
const routeCheckSection = read("src/components/SetupRouteCheckSection.tsx");
for (const needle of [
  "useRoute()",
  "useVessel()",
  "routeRevision",
  "safetyContourM",
  "runRouteCheck(",
  "acknowledgeRouteCheckFinding(",
  "unacknowledgeRouteCheckFinding(",
  "saveRouteCheckSettings(",
  "aria-expanded={ackOpen}",
  "Hide acknowledged",
  "Show info",
  "Show on chart",
  "onFocusWaypoint",
  "Route Check",
  "Acknowledge finding",
  "Un-acknowledge",
  "visibleFindings(",
  "routeCheckStatusLine(",
  "describeCheckCounts(",
  "SetupInfoPopover",
  "ToggleList",
  "Badge",
  "Spinner",
  "Toast",
]) {
  check(routeCheckSection.includes(needle), `SetupRouteCheckSection.tsx must provide ${needle}`);
}
check(
  !routeCheckSection.includes("@tauri-apps/api") && !/\binvoke\(/.test(routeCheckSection),
  "SetupRouteCheckSection performs no data access of its own — the guarded door does the call",
);
check(
  !/<Toggle[\s\S]*?description=/.test(routeCheckSection),
  "SetupRouteCheckSection must carry toggle explanations in the info popover, not an inline description",
);
check(
  drawerTs.includes("onOpenRouteCheck={() => dispatch({ type: \"SET_ROUTES_TAB\", id: \"route-check\" })}") &&
    drawerTs.includes("<SetupRouteCheckSection") &&
    drawerTs.includes("safetyContourM={stylePreset.contours.safety}") &&
    drawerTs.includes('className="setup-drawer__tabs setup-drawer__tabs--four"'),
  "SetupDrawer must mount the Check tab with the safety contour and the four-column strip",
);

/* ------------------------------------------- 14 — Route Check, Phase 4b (chart screen) -- */

// The pure presentation additions: the 4a + 4b code labels, the unit-aware depth formatting and
// the honest "no finding raised by the chart data read" status line.
const chartCodes = [
  "chart-no-archive",
  "chart-format-unsupported",
  "chart-no-soundings",
  "chart-datum-unrecorded",
  "vessel-draft-unset",
  "leg-outside-chart",
  "corridor-over-land",
  "depth-below-keel",
  "safety-contour-breach",
  "obstruction-in-corridor",
  "wreck-in-corridor",
  "restricted-area-in-corridor",
  "utility-in-corridor",
  "scan-truncated",
];
const geometryCodes = [
  "route-too-short",
  "template-route",
  "invalid-fix",
  "duplicate-waypoint",
  "hold-without-stop",
  "speed-invalid",
  "speed-unset",
  "leg-zero-length",
  "leg-uncomputable",
  "xtd-unset",
  "xtd-defaulted-side",
  "corridor-zero",
  "corridor-wider-than-leg",
  "leg-extreme-long",
  "turn-sharp",
  "turn-radius-unset",
  "turn-tight",
];
for (const code of [...geometryCodes, ...chartCodes]) {
  check(
    typeof ROUTE_CHECK_CODE_LABEL[code] === "string" && ROUTE_CHECK_CODE_LABEL[code].length > 0,
    `ROUTE_CHECK_CODE_LABEL must label ${code}`,
  );
}
check(
  Object.keys(ROUTE_CHECK_CODE_LABEL).length === 31 &&
    routeCheckCodeLabel("depth-below-keel") === "Depth below keel" &&
    routeCheckCodeLabel("not-a-code") === "not-a-code",
  "the code-label vocabulary carries the 17 geometry + 14 chart codes and falls back to the code",
);
const feetDisplay = { unit: "ft", round: false };
const chartDepth = formatCheckMetric({ label: "depth_m", value: "6.0" }, feetDisplay);
const roundedDepth = formatCheckMetric({ label: "depth_m", value: "6.0" }, { unit: "m", round: true });
const textMetric = formatCheckMetric({ label: "source", value: "sounding" }, feetDisplay);
const blankMetric = formatCheckMetric({ label: "depth_m", value: "" }, feetDisplay);
const rawClassMetric = formatCheckMetric({ label: "feature_class", value: "1" }, feetDisplay);
const namedClassMetric = formatCheckMetric(
  { label: "feature_class", value: "OBSTRN (CATOBS 5)" },
  feetDisplay,
);
check(
  chartDepth.label === "Depth" &&
    chartDepth.value === formatSoundingDepth(6.0, feetDisplay) &&
    chartDepth.value === "19.7 ft" &&
    roundedDepth.value === "6 m" &&
    textMetric.label === "Source" &&
    textMetric.value === "sounding" &&
    blankMetric.value === "" &&
    rawClassMetric.label === "Class" &&
    rawClassMetric.value === "S-57 code 1" &&
    namedClassMetric.value === "OBSTRN (CATOBS 5)",
  "formatCheckMetric converts a *_m reading through the shared sounding formatter and passes the rest through",
);
check(
  ROUTE_CHECK_METRIC_LABEL.depth_m === "Depth" &&
    ROUTE_CHECK_METRIC_LABEL.required_depth_m === "Required depth" &&
    ROUTE_CHECK_METRIC_LABEL.val_sou_m === "Depth over feature" &&
    ROUTE_CHECK_METRIC_LABEL.source === "Source",
  "the 4b metric labels are the panel's printed words",
);
const chartScanEmpty = rcScan([], {
  phase: "geometry+chart",
  archive_id: "arch0001",
  chart_scan_fingerprint: "v1|route|arch0001||0.6|10|0.5",
});
check(
  routeCheckStatusLine(chartScanEmpty).includes("no finding raised by the chart data read") &&
    routeCheckStatusLine(rcScan([])).includes("no findings from the stored route"),
  "a clean chart scan reads 'no finding raised by the chart data read' — never clear or safe",
);

// The dependency-free MVT decoder (`mvt.rs`): two-pass keys/values, command geometry, hard caps.
const mvtRs = read("src-tauri/src/mvt.rs");
const mvtCode = mvtRs.split("\n#[cfg(test)]\nmod tests")[0];
for (const needle of [
  "pub(crate) fn decode_tile(bytes: &[u8]) -> Result<MvtTile, String>",
  "fn decode_layer(bytes: &[u8]) -> Result<MvtLayer, String>",
  "fn decode_feature(bytes: &[u8], keys: &[String], values: &[MvtValue]) -> Result<MvtFeature, String>",
  "fn decode_geometry(geometry_type: u64, commands: &[u32]) -> Result<MvtGeometry, String>",
  "fn decode_value(bytes: &[u8]) -> Result<MvtValue, String>",
  "fn zigzag(value: i64) -> i64",
  "pub(crate) const MAX_LAYERS: usize = 64;",
  "pub(crate) const MAX_FEATURES_PER_LAYER: usize = 20_000;",
  "pub(crate) const MAX_TABLE_ENTRIES: usize = 65_536;",
  "pub(crate) const MAX_GEOMETRY_POINTS: usize = 50_000;",
  "pub(crate) const MAX_STRING_BYTES: usize = 4_096;",
  "pub enum MvtGeometry",
  "Polygons(Vec<Vec<(i32, i32)>>)",
  "pub fn as_f64(&self) -> Option<f64>",
  "fn next_geometry_point(",
]) {
  check(mvtRs.includes(needle), `mvt.rs must provide ${needle}`);
}
check(
  mvtCode.includes("let mut feature_blobs: Vec<&[u8]> = Vec::new();") &&
    mvtCode.includes("for blob in feature_blobs {") &&
    mvtCode.includes("the wire order puts `features` before the"),
  "mvt.rs decodes features in a second pass, after the keys/values tables are collected",
);
for (const test of [
  "fn features_precede_keys_and_values_in_the_wire_order_and_still_decode",
  "fn polygon_rings_preserve_close_path_semantics_and_holes",
  "fn linestrings_keep_their_parts_and_a_multipoint_keeps_every_point",
  "fn hard_caps_malformed_buffers_and_unknown_fields_refuse_with_a_reason",
  "fn out_of_range_tags_are_skipped_and_a_short_ring_is_dropped",
]) {
  check(mvtRs.includes(test), `mvt.rs must carry the test ${test}`);
}
check(
  !mvtCode.includes("let _ =") && !mvtCode.includes("if let Ok(") && !mvtCode.includes(".unwrap()"),
  "the MVT decoder production code never swallows a failure and never unwraps",
);
const cargoToml = read("src-tauri/Cargo.toml");
check(
  !cargoToml.includes("prost") && !cargoToml.includes("protobuf") && !cargoToml.includes("mvt"),
  "the MVT decoder adds no dependency (Cargo.toml carries no protobuf/MVT crate)",
);

// The corridor tile & hazard scanner (`route_check_chart.rs`): one snapshot, a local leg plane,
// per-leg aggregate depth findings, per-feature hazard keys, the MLT refusal and the budgets.
const chartRs = read("src-tauri/src/route_check_chart.rs");
const chartCode = chartRs.split("#[cfg(test)]")[0];
for (const needle of [
  "pub(crate) const MAX_SCAN_TILES: usize = 256;",
  "pub(crate) const MAX_SCAN_NM: f64 = 250.0;",
  "pub(crate) const MAX_SCREENED_LEGS: usize = 150;",
  "pub(crate) const MAX_FEATURES_PER_TILE: usize = 5_000;",
  "pub(crate) const MAX_CHART_FINDINGS: usize = 60;",
  "pub(crate) const CHART_CODES: [&str; 14]",
  "pub(crate) fn is_chart_code(code: &str) -> bool",
  "pub(crate) trait TileSource: Send + Sync",
  "pub(crate) struct ArchiveTiles(pub(crate) Arc<ChartArchive>)",
  "pub(crate) fn scan_chart(",
  "fn evaluate_tile(",
  "fn emit_leg_findings(",
  "fn evaluate_depth_hazard(",
  "fn evaluate_area_hazard(",
  "fn geometry_hits_corridor(",
  "fn clip_segment_to_corridor(",
  "fn segment_disk_point(",
  "fn point_in_rings(",
  "fn corridor_bounds(",
  "fn corridor_tiles(",
  "fn scan_zoom(",
  "fn mlt_scan_zoom(",
  "fn feature_roles(",
  "const MLT_RESTRICTED_CLASSES",
  "const MLT_UTILITY_CLASSES",
  "fn vertex_hit(",
]) {
  check(chartRs.includes(needle), `route_check_chart.rs must provide ${needle}`);
}
for (const code of chartCodes) {
  check(chartRs.includes(`"${code}"`), `route_check_chart.rs must emit the ${code} rule`);
}
for (const needle of [
  'format!("leg:{leg}@{archive_id}")',
  'format!("leg:{leg}@{archive_id}:{layer}:{:.5},{:.5}", hit.0, hit.1)',
  'format!("archive:{archive_id}")',
  'format!("scan:{archive_id}")',
  "the chart data outside what was read was not screened",
  "pre-baked MLT archive",
  "not a clearance",
  "Chart scan was truncated",
]) {
  check(chartRs.includes(needle), `route_check_chart.rs must carry ${needle}`);
}
for (const test of [
  "fn soundings_in_the_corridor_raise_depth_below_keel_by_severity",
  "fn a_sounding_beside_the_corridor_is_not_this_legs_finding",
  "fn a_shallow_depth_area_sets_the_controlling_depth_and_breaches_the_safety_contour",
  "fn a_contour_line_crossing_the_corridor_is_found_and_compared_with_the_safety_contour",
  "fn land_obstructions_wrecks_restricted_areas_and_utilities_raise_their_own_findings",
  "fn an_mlt_format_failure_and_a_missing_archive_are_refused_honestly",
  "fn mlt_soundings_and_class_roles_feed_the_same_checks",
  "fn a_missing_draft_soundings_layer_and_datum_are_named_not_assumed",
  "fn legs_outside_coverage_and_the_scan_budget_are_reported",
  "fn the_turn_disk_widens_the_corridor_at_an_interior_waypoint",
  "fn the_corridor_plane_wraps_the_antimeridian_and_the_helpers_clip_edges",
  "fn point_in_rings_unwraps_a_polygon_across_the_antimeridian",
  "fn the_scan_zoom_is_the_highest_declared_scanned_layer_clamped_to_the_archive",
]) {
  check(chartRs.includes(test), `route_check_chart.rs must carry the test ${test}`);
}
check(
  !chartCode.includes("let _ =") &&
    !chartCode.includes("if let Ok(") &&
    !chartCode.includes(".unwrap()"),
  "the chart scanner production code never swallows a failure and never unwraps",
);
check(
  !chartCode.includes("installed_tile(") &&
    !chartCode.includes("routed_tile(") &&
    !chartCode.includes("SELECT") &&
    !chartCode.includes("rusqlite"),
  "the chart scanner keeps its own scope: one snapshot, no tile route, no SQL (Rules 1/11)",
);

// The shared chart feature contract and the MLT decoder: no new dependency, strict caps, no
// production unwrap, explicit unsupported-encoding gaps and the MLT layer/class vocabulary.
const chartFeatureRs = read("src-tauri/src/chart_feature.rs");
for (const needle of [
  "pub(crate) struct ChartFeature",
  "pub(crate) struct DecodedTile",
  "pub(crate) enum ChartFormat",
  "pub(crate) enum DecodeGapKind",
  "pub(crate) fn fingerprint_token",
  "MLT_DECODER_VERSION",
]) {
  check(chartFeatureRs.includes(needle), `chart_feature.rs must provide ${needle}`);
}
const mltRs = read("src-tauri/src/mlt.rs");
const mltCode = mltRs.split("#[cfg(test)]")[0];
for (const needle of [
  "pub(crate) fn decode_tile(",
  "MAX_MLT_BLOCKS: usize = 64",
  "MAX_MLT_FEATURES: usize = 20_000",
  "MAX_MLT_GEOMETRY_POINTS: usize = 50_000",
  "MAX_MLT_STRING_BYTES: usize = 4_096",
  "DICT_FSST",
  "FASTPFOR_BLOCK_SIZE",
  "fn read_stream_meta(",
  "fn decode_fastpfor(",
  "fn convert_geometry_vector(",
  "fn decode_layer(",
]) {
  check(mltRs.includes(needle), `mlt.rs must provide ${needle}`);
}
check(
  !mltCode.includes("let _ =") &&
    !mltCode.includes("if let Ok(") &&
    !mltCode.includes(".unwrap()"),
  "the MLT decoder production code never swallows a failure and never unwraps",
);
for (const test of [
  "fn a_synthetic_point_layer_decodes_class_strings_and_depths",
  "fn an_empty_tile_and_an_unsupported_block_are_handled_honestly",
  "fn malformed_varints_and_truncated_boolean_rle_are_refused",
  "fn a_short_numeric_column_is_a_gap_not_a_silent_omission",
]) {
  check(mltRs.includes(test), `mlt.rs must carry the test ${test}`);
}

// The persistence + staleness wiring (`route_check.rs`): the fingerprint, the kept/dropped 4b
// finding set, the spawn_blocking chart command and the stale flag.
for (const needle of [
  "pub(crate) fn chart_fingerprint(",
  "pub(crate) fn run_chart_check(",
  "fn active_chart_identity(store: &ChartStore) -> ChartIdentity",
  "fn datum_token(value: &str, provenance: &str) -> String",
  "pub(crate) struct ChartIdentity {",
  "pub datum: String,",
  "fn current_chart_fingerprint(",
  "fn recomputed_chart_fingerprint(",
  "pub archive_id: String",
  "pub chart_scan_stale: bool",
  "pub chart_scan_fingerprint: String",
  '"v{}|{}|{}|{}|{}|{}|{}|{}|{}|{}"',
  "is_chart_code(&finding.code)",
  "CHART_SCOPE_NOTE",
  "not a clearance",
  'phase: "geometry+chart".to_string()',
  "spawn_blocking",
  "chart_stale",
  "chart_scan_stale: stale",
  "chart_scan_stale: false",
]) {
  check(routeCheckRs.includes(needle), `route_check.rs must provide ${needle}`);
}
for (const test of [
  "fn a_chart_scan_persists_its_fingerprint_and_survives_a_matching_rescan",
  "fn a_route_edit_drops_the_chart_findings_and_their_acks_and_flags_the_scan_stale",
  "fn an_archive_swap_marks_a_stored_chart_screen_stale_and_its_keys_unacknowledgeable",
  "fn the_chart_fingerprint_covers_route_criteria_and_archive",
  "fn changed_criteria_or_vessel_draft_marks_a_stored_chart_screen_stale",
  "fn a_chart_scan_with_no_active_archive_records_the_no_archive_finding",
]) {
  check(routeCheckRs.includes(test), `route_check.rs must carry the test ${test}`);
}
check(
  !routeCheckCode.includes("installed_tile(") && !routeCheckCode.includes("routed_tile("),
  "route_check.rs reads the archive through the store snapshot, never a tile route",
);
const schemaV018 = read("src-tauri/migrations/V018__route_check_chart_stale.sql");
check(
  !schemaV017.includes("chart_stale") &&
    schemaV018.includes(
      "ALTER TABLE route_check_scans ADD COLUMN chart_stale INTEGER NOT NULL DEFAULT 0;",
    ),
  "V017 stays frozen (no chart_stale) and V018 adds the column with one ALTER TABLE",
);
check(
  dbRs.includes('name: "V018__route_check_chart_stale.sql"') &&
    dbRs.includes("version: 18") &&
    dbRs.includes("fn v018_adds_chart_stale_to_a_v017_database"),
  "db.rs must register V018 and carry its V017-to-V018 forward-migration test",
);
check(
  libRs.includes("mod mvt;") && libRs.includes("mod route_check_chart;"),
  "lib.rs must declare the mvt and route_check_chart modules",
);

// The TS surface of 4b: the record mirrors, the guarded door, the section and the drawer wiring.
for (const needle of [
  "archive_id: string;",
  "chart_scan_stale: boolean;",
  "chart_scan_fingerprint: string;",
  'export type RouteCheckPhase = "geometry" | "geometry+chart";',
]) {
  check(typesTs.includes(needle), `src/types.ts must mirror ${needle}`);
}
check(
  routeCheckApiTs.includes('"route_check_run_chart"') &&
    routeCheckApiTs.includes("export async function runRouteCheckChart"),
  "routeCheckApi.ts must expose the guarded chart scan",
);
const routeCheckPureTs = read("src/routeCheck.ts");
for (const needle of [
  "export const ROUTE_CHECK_CODE_LABEL",
  "export function routeCheckCodeLabel",
  "export const ROUTE_CHECK_METRIC_LABEL",
  "export function formatCheckMetric",
  "formatSoundingDepth",
  "no finding raised by the chart data read",
]) {
  check(routeCheckPureTs.includes(needle), `routeCheck.ts must provide ${needle}`);
}
for (const needle of [
  "Run Chart Scan",
  "runRouteCheckChart(",
  "chart_scan_stale",
  "Chart scan out of date",
  "formatCheckMetric(",
  "routeCheckCodeLabel(",
  "No finding raised by the chart data read",
  "sounding",
]) {
  check(routeCheckSection.includes(needle), `SetupRouteCheckSection.tsx must provide ${needle}`);
}
check(
  drawerTs.includes("sounding={{ unit: units.depth, round: units.roundSoundings }}"),
  "SetupDrawer must hand the Check tab the operator's depth unit and rounding",
);

/* ------------------------------------------- 15 — Check categories (V019) & RRB Copy previous values -- */

// The six check categories: the Rust type/mask/labels and the TS option table name the same six
// categories in the same fixed order.
const rulesCategoriesSrc = read("src-tauri/src/route_check_rules.rs");
for (const needle of [
  "pub struct RouteCheckCategories",
  "pub(crate) const CATEGORY_LABELS: [(&str, &str); 6]",
  "pub(crate) fn mask(&self) -> String",
  "pub(crate) fn any_chart(&self) -> bool",
  "pub(crate) fn disabled_labels(&self) -> Vec<&'static str>",
  "pub(crate) enum CheckCategory",
  "pub(crate) fn code_category(code: &str) -> Option<CheckCategory>",
  "pub(crate) fn code_enabled(categories: &RouteCheckCategories, code: &str) -> bool",
  "drafts.retain(|draft| code_enabled(&input.categories, draft.code));",
  "pub categories: RouteCheckCategories,",
  "fn disabled_categories_skip_their_rules_and_keep_the_rest",
  "fn category_toggles_cover_every_rule_code",
]) {
  check(rulesCategoriesSrc.includes(needle), `route_check_rules.rs must provide ${needle}`);
}
const rustCategoryPairs = [
  ...rulesCategoriesSrc.matchAll(
    /\("(geometry|speeds|xtd|depths|hazards|restrictions)", "([^"]+)"\)/g,
  ),
].map((match) => `${match[1]}=${match[2]}`);
check(
  rustCategoryPairs.length === 6 &&
    ROUTE_CHECK_CATEGORY_OPTIONS.length === 6 &&
    ROUTE_CHECK_CATEGORY_OPTIONS.map((option) => `${option.key}=${option.label}`).join("|") ===
      rustCategoryPairs.join("|"),
  "the six check categories name the same keys and labels in route_check_rules.rs and routeCheck.ts",
);
check(
  Object.values(DEFAULT_ROUTE_CHECK_CATEGORIES).every((value) => value === true) &&
    Object.keys(DEFAULT_ROUTE_CHECK_CATEGORIES).length === 6,
  "the default category record is all-enabled (six flags)",
);
check(
  isNotCheckedNote("Not checked: Speeds — switched off in the Route Check category toggles.") &&
    !isNotCheckedNote('Chart "X" (mvt) — 1 tile(s) read, 1 leg(s) screened.') &&
    notCheckedNoteBody("Not checked: Speeds — switched off in the Route Check category toggles.") ===
      "Speeds — switched off in the Route Check category toggles." &&
    notCheckedNoteBody("plain note") === "plain note",
  "the Not-checked note helpers split the note body from its prefix and leave other notes alone",
);

// The chart scanner skips a disabled category's layers, legs and findings; the persistence layer
// records the note and carries the mask in the fingerprint.
for (const needle of [
  "fn layer_category(name: &str) -> Option<CheckCategory>",
  "fn layer_enabled(name: &str, categories: &RouteCheckCategories) -> bool",
  "category_enabled(&input.categories, role.category())",
  "let any_chart = input.categories.any_chart();",
  "scan_zoom(info, &input.categories)",
  "findings.retain(|finding| code_enabled(&input.categories, &finding.code));",
  "if count >= 2 && any_chart {",
  "fn disabled_chart_categories_skip_layers_and_findings",
]) {
  check(chartRs.includes(needle), `route_check_chart.rs must provide ${needle}`);
}
for (const needle of [
  "fn unchecked_note(categories: &RouteCheckCategories) -> Option<String>",
  '"Not checked: {} — switched off in the Route Check category toggles."',
  "categories: settings.categories,",
  "&settings.categories,",
  "categories.mask()",
  "fn disabled_categories_are_recorded_in_the_notes_and_invalidate_a_stored_chart_scan",
]) {
  check(routeCheckRs.includes(needle), `route_check.rs must provide ${needle}`);
}
const schemaV019 = read("src-tauri/migrations/V019__route_check_categories.sql");
for (const column of [
  "check_geometry",
  "check_speeds",
  "check_xtd",
  "check_depths",
  "check_hazards",
  "check_restrictions",
]) {
  check(
    schemaV019.includes(
      `ALTER TABLE route_check_settings ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 1 CHECK (${column} IN (0, 1));`,
    ),
    `V019 must add ${column} with a NOT NULL DEFAULT 1 boolean CHECK`,
  );
  check(
    !schemaV017.includes(column) && !schemaV018.includes(column),
    `V017/V018 stay frozen (no ${column})`,
  );
}
check(
  dbRs.includes('name: "V019__route_check_categories.sql"') &&
    dbRs.includes("version: 19") &&
    dbRs.includes("fn v019_adds_the_category_toggles_to_a_v018_database"),
  "db.rs must register V019 and carry its V018-to-V019 forward-migration test",
);

// The TS surface: the mirror, the guarded save and the section toggles + "Not checked" notices.
for (const needle of [
  "export interface RouteCheckCategories",
  "categories: RouteCheckCategories;",
]) {
  check(typesTs.includes(needle), `src/types.ts must mirror ${needle}`);
}
for (const needle of [
  "export const ROUTE_CHECK_CATEGORY_OPTIONS",
  "export const DEFAULT_ROUTE_CHECK_CATEGORIES",
  "export function isNotCheckedNote",
  "export function notCheckedNoteBody",
]) {
  check(routeCheckPureTs.includes(needle), `routeCheck.ts must provide ${needle}`);
}
check(
  routeCheckApiTs.includes("categories: RouteCheckCategories,") &&
    routeCheckApiTs.includes("categories,"),
  "routeCheckApi.ts must send the six category flags with the settings save",
);
for (const needle of [
  "ROUTE_CHECK_CATEGORY_OPTIONS.map",
  "toggleCategory(",
  "categoriesInEffect",
  "notCheckedNotes",
  "notCheckedNoteBody(",
  "isNotCheckedNote",
  "Check categories",
  'title="Not checked"',
]) {
  check(routeCheckSection.includes(needle), `SetupRouteCheckSection.tsx must provide ${needle}`);
}

// RRB "Copy previous values": the pure carry-forward helper (on / off / first-waypoint), the
// provider state and the Route Details toggle.
const previousShift = {
  speedKn: 12.5,
  xtdPortNm: 0.7,
  xtdStbdNm: 0.8,
  turnRadiusNm: 0.2,
  wpSymbol: "wp_triangle",
};
const previousRow = {
  leg_speed_kn: 8,
  turn_radius_nm: 0.4,
  xtd_port_nm: 1.1,
  xtd_stbd_nm: 1.2,
};
const copiedRow = waypointCopyingPrevious(30, 40, "Waypoint 2", previousShift, previousRow);
check(
  copiedRow.name === "Waypoint 2" &&
    copiedRow.lat === 30 &&
    copiedRow.lon === 40 &&
    copiedRow.leg_speed_kn === 8 &&
    copiedRow.turn_radius_nm === 0.4 &&
    copiedRow.xtd_port_nm === 1.1 &&
    copiedRow.xtd_stbd_nm === 1.2 &&
    copiedRow.symbol === "wp_triangle",
  "with Copy previous values on, a new waypoint copies the previous leg fields and keeps the build defaults for the rest",
);
const copiedNulls = waypointCopyingPrevious(30, 40, "Waypoint 2", previousShift, {
  leg_speed_kn: null,
  turn_radius_nm: null,
  xtd_port_nm: null,
  xtd_stbd_nm: null,
});
check(
  copiedNulls.leg_speed_kn === null &&
    copiedNulls.turn_radius_nm === null &&
    copiedNulls.xtd_port_nm === null &&
    copiedNulls.xtd_stbd_nm === null &&
    copiedNulls.symbol === "wp_triangle",
  "a null previous field stays null (the leg inherits the route default) — never a fabricated value",
);
const firstRow = waypointCopyingPrevious(30, 40, "Waypoint 1", previousShift, null);
check(
  firstRow.leg_speed_kn === 12.5 &&
    firstRow.xtd_port_nm === 0.7 &&
    firstRow.xtd_stbd_nm === 0.8 &&
    firstRow.turn_radius_nm === 0.2 &&
    JSON.stringify(firstRow) ===
      JSON.stringify(waypointFromBuildDefaults(30, 40, "Waypoint 1", previousShift)),
  "the first waypoint (no previous) and the Copy-previous-values-off case are exactly waypointFromBuildDefaults",
);
for (const needle of [
  "copyPreviousValues: boolean;",
  "setCopyPreviousValues: (next: boolean) => void;",
  "const [copyPreviousValues, setCopyPreviousValuesState] = useState(false);",
  "const copyPreviousValuesRef = useRef(false);",
  "waypointCopyingPrevious(",
  "copyPreviousValuesRef.current && current.length > 0",
]) {
  check(routeProviderTs.includes(needle), `routeProvider.tsx must provide ${needle}`);
}
const routeDetailsCopyTs = read("src/components/SetupRouteDetailsSection.tsx");
for (const needle of [
  "Copy previous values",
  "New waypoint values",
  "route.copyPreviousValues",
  "route.setCopyPreviousValues",
  "SetupInfoPopover",
]) {
  check(routeDetailsCopyTs.includes(needle), `SetupRouteDetailsSection.tsx must provide ${needle}`);
}
check(
  !/<Toggle[\s\S]*?description=/.test(routeDetailsCopyTs),
  "SetupRouteDetailsSection.tsx must carry the Copy previous values explanation in the info popover, not an inline description",
);

/* ------------- 16 — live-test fixes: finding cards, leg labels, unit text, coverage ----- */

// The Findings list reads as the Routes / Waypoints cards do: the section is the lighter
// `route-frame`, and every finding is its own `Card` inside a labelled `<article>`.
for (const needle of [
  '<Card variant="surface" padding="md" className="route-frame">',
  '<Card variant="surface" padding="sm">',
  "aria-label={`${ROUTE_CHECK_SEVERITY_LABEL[finding.severity]} finding: ${finding.title}`}",
]) {
  check(routeCheckSection.includes(needle), `SetupRouteCheckSection.tsx must provide ${needle}`);
}
check(
  !/key=\{finding\.key\}\s+className="ui-stack ui-stack--tight"/.test(routeCheckSection),
  "a finding row is a card, not a bare stack inside the section",
);

// The charted position every finding carries, and the coverage facts a coverage finding states.
check(
  ROUTE_CHECK_METRIC_LABEL.charted_position === "Charted position" &&
    ROUTE_CHECK_METRIC_LABEL.tiles_required === "Corridor tiles" &&
    ROUTE_CHECK_METRIC_LABEL.tiles_missing === "Tiles missing",
  "the panel labels the charted position and the corridor tile counts",
);
for (const needle of [
  "fn position_text(lat: f64, lon: f64) -> String",
  'metric("charted_position", position_text(hit.0, hit.1))',
  'metric("charted_position", position_text(observation.lat, observation.lon))',
  'metric("charted_position", position_text(land.0, land.1))',
  "fn corridor_required_tiles(corridor: &CorridorBounds, zoom: u8)",
  "let mut tiles_held: std::collections::BTreeSet<(u8, u32, u32)> =",
  "let mut coverage_zoom: Option<u8> = None;",
  'let corridor = corridor_bounds(&leg.plane, leg.turn_radius, 0.0);',
  "let corridor = corridor_bounds(&leg.plane, leg.turn_radius, CORRIDOR_BBOX_PAD_DEG);",
  'metric("tiles_required", required.len().to_string())',
  'metric("tiles_missing", (required.len() - held).to_string())',
  'metric("scan_zoom", zoom.to_string())',
  "struct CoverageTally",
  "corridor tile(s) needed",
  "not held by the archive",
  "Declared bounds:",
  "chart feature(s) matched a screen role but carry no coordinates",
]) {
  check(chartRs.includes(needle), `route_check_chart.rs must provide ${needle}`);
}
check(
  !chartRs.includes("/* -------------------------------------------------------- outside the chart -- */"),
  "leg-outside-chart is decided after the tile read, from what the archive actually holds",
);

// The leg **callout**: three points on one anchor — the fletched arrow and its image layer, the
// `Course` label and the `Dist` label, each leg-aligned (`text-keep-upright: false`) and lifted off
// the trackline by a per-feature `offset`, so nothing is ever printed on top of the route line.
for (const needle of [
  '\"voyage-focus-halo\"',
  '\"voyage-focus\"',
  '\"voyage-leg-arrow\"',
  '\"voyage-leg-course\"',
  '\"voyage-leg-distance\"',
  '\"text-field\": [\"get\", \"label\"]',
  '\"text-rotate\": [\"get\", \"textRotationDeg\"]',
  '\"icon-rotate\": [\"get\", \"arrowRotationDeg\"]',
  '\"text-offset\": [\"array\", \"number\", 2, [\"get\", \"offset\"]]',
  '\"icon-offset\": [\"array\", \"number\", 2, [\"get\", \"offset\"]]',
  '\"text-keep-upright\": false',
  '\"circle-opacity\": 0',
  'filter: [\"==\", [\"get\", \"kind\"], \"leg-course\"]',
  'filter: [\"==\", [\"get\", \"kind\"], \"leg-distance\"]',
  "setFocus(point:",
  "CHART_FONT_STACK",
]) {
  check(overlayTs.includes(needle), `voyageOverlay.ts must provide ${needle}`);
}
check(
  !overlayTs.includes('"symbol-spacing"') && !overlayTs.includes('"text-line-height": 1.35'),
  "the callout labels are point symbols — no line-spacing repetition and no three-line block",
);
check(
  overlayTs.indexOf('"voyage-focus-halo"') < overlayTs.indexOf('"voyage-focus"') &&
    overlayTs.indexOf('"voyage-focus"') < overlayTs.indexOf('"voyage-leg-arrow"') &&
    overlayTs.indexOf('"voyage-leg-arrow"') < overlayTs.indexOf('"voyage-leg-course"') &&
    overlayTs.indexOf('"voyage-leg-course"') < overlayTs.indexOf('"voyage-leg-distance"') &&
    overlayTs.indexOf('"voyage-leg-distance"') < overlayTs.indexOf('"voyage-vertex"'),
  "the focus rings and the leg arrow paint under the callout labels, which stay under the waypoint disc",
);
const legCalloutFeature = (collectionFeatures, kind) =>
  collectionFeatures.find((feature) => feature.properties.kind === kind);
const coursePoint = legCalloutFeature(collection.features, "leg-course");
check(
  coursePoint !== undefined &&
    coursePoint.geometry.type === "Point" &&
    Number.isFinite(coursePoint.properties.textRotationDeg) &&
    coursePoint.properties.seqOrder === 0,
  "the Course point carries its rotation and its seqOrder",
);
check(
  (() => {
    const wrapped = voyageFeatureCollection([wp(0, 0, 179.9), wp(1, 0, -179.9)]).features.find(
      (feature) => feature.properties.kind === "leg-course",
    );
    if (wrapped === undefined) return false;
    return Math.abs(Math.abs(wrapped.geometry.coordinates[0]) - 180) < 1e-9;
  })(),
  "the antimeridian callout stays on the short side of the leg (at ±180°, not at 0°)",
);
const arrowFeature = legCalloutFeature(collection.features, "leg-arrow");
check(
  arrowFeature !== undefined &&
    arrowFeature.geometry.type === "Point" &&
    Number.isFinite(arrowFeature.properties.bearingDegrees) &&
    Number.isFinite(arrowFeature.properties.arrowRotationDeg) &&
    arrowFeature.properties.seqOrder === 0,
  "every leg carries one leg-arrow point with its bearing and its rotation",
);
const focused = voyageFeatureCollection([wp(0, 35.9, 14.5), wp(1, 36.0, 14.6)], "mercator", {
  lat: 36.0,
  lon: 14.6,
});
check(
  focused.features.filter((feature) => feature.properties.kind === "focus").length === 1 &&
    voyageFeatureCollection(
      [wp(0, 35.9, 14.5)],
      "mercator",
      { lat: 91, lon: 14.6 },
    ).features.every((feature) => feature.properties.kind !== "focus"),
  "a focus fix becomes one focus feature, and an off-sphere one is omitted",
);

/* ------------- 17 — live-test polish pass 3: sticky seam, arrow ink, filter clarity ------ */

const appCssSource = read("src/App.css");

// The sticky strip's opaque ground now starts at the scrollport edge: the top margin cancels the
// body's `--space-3` padding and the matching top padding keeps the tiles where they were.
for (const needle of [
  "margin-block-start: calc(-1 * var(--space-3));",
  "padding-block-start: calc(var(--space-2) + var(--space-3));",
  "margin-inline: calc(-1 * var(--space-3));",
  "position: sticky;",
]) {
  check(
    appCssSource.includes(needle),
    `App.css must provide ${needle} for the sticky drawer tab strip`,
  );
}

// The leg callout's arrow is a registered **fletched sprite** (not a text glyph, not the chevron that
// never painted): rasterised per palette through the chart-sprite rasteriser, registered with
// `addImage`, rotated by the leg's travel bearing and lifted into the `Course` column by its offset.
// The callout renders **unhaloed** — no halo pass on the sprite, no `text-halo-width` plate — so it
// reads like the chart's own lettering.
for (const needle of [
  "[voyage] layers installed:",
  "[voyage] pushed ${collection.features.length} feature(s):",
  'export const VOYAGE_LEG_ARROW_IMAGE = "voyage-leg-arrow-fletched"',
  "export const LEG_CALLOUT_COMPACT_ICON_SIZE",
  "export function legArrowSvg(ink: string): string",
  '"icon-image": VOYAGE_LEG_ARROW_IMAGE',
  '"icon-size": ["case", ["get", "compact"], LEG_CALLOUT_COMPACT_ICON_SIZE, 1]',
  '"icon-rotate": ["get", "arrowRotationDeg"]',
  '"icon-offset": ["array", "number", 2, ["get", "offset"]]',
  '"text-offset": ["array", "number", 2, ["get", "offset"]]',
  '"icon-allow-overlap": true',
  '"icon-ignore-placement": true',
  "VOYAGE_LEG_ARROW_SIZE[0],",
  "map.addImage(VOYAGE_LEG_ARROW_IMAGE, image, { pixelRatio: CHART_SYMBOL_PIXEL_RATIO })",
  "leg arrow sprite ${VOYAGE_LEG_ARROW_IMAGE} registered",
  "routeLegViews(",
  "selectVisibleLegCallouts({",
  "function planCallouts(): CalloutPlan",
  "function focusedLegIndexFor(",
  'map.on("move", onViewChange)',
  'map.on("zoom", onViewChange)',
  'map.on("moveend", onViewChange)',
  "LEG_CALLOUT_ANCHOR_DEADBAND_PX",
  "legAnchorShiftPx(before, after, view.project)",
  "requestAnimationFrame",
  "; callouts: ${plan.signature || \"none\"}",
]) {
  check(overlayTs.includes(needle), `voyageOverlay.ts must provide ${needle}`);
}
check(
  !/"voyage-leg-arrow"[\s\S]*?"text-field": ">"/.test(overlayTs),
  "the leg arrow no longer depends on any text glyph — it is a registered image sprite",
);
check(
  /"voyage-leg-arrow"[\s\S]*?"icon-image": VOYAGE_LEG_ARROW_IMAGE/.test(overlayTs),
  "the leg arrow paints from its registered fletched sprite",
);
// Unhaloed callout: the Course / Dist layers carry no `text-halo-*`, and the sprite generator has
// no halo pass (`halo` was its second argument before this pass).
const calloutLayersSource = overlayTs.slice(
  overlayTs.indexOf('id: "voyage-leg-course"'),
  overlayTs.indexOf('id: "voyage-vertex"'),
);
check(
  calloutLayersSource.length > 0 && !calloutLayersSource.includes("text-halo"),
  "the Course / Dist callouts render unhaloed — no text-halo-width plate on either label",
);
const arrowSvgSource = overlayTs.slice(
  overlayTs.indexOf("export function legArrowSvg"),
  overlayTs.indexOf("export const VOYAGE_LAYER_IDS"),
);
check(
  arrowSvgSource.length > 0 && !arrowSvgSource.includes("halo"),
  "the fletched arrow sprite has no halo pass — the callout renders unhaloed on the chart",
);
check(
  /legArrowSvg\(palette\.text\)/.test(overlayTs),
  "the arrow sprite is generated from the chart ink alone (no halo colour)",
);
// The label rotation is the leg's axis made **readable**: leg-aligned (not clamped to horizontal)
// with anything in (90, 270] flipped by 180° so the text never prints upside down.  The arrow keeps
// the leg's true travel bearing — only the labels' drawing angle is flipped.
const legLabelProperties = (lat, lon) =>
  voyageFeatureCollection([wp(0, 0, 0), wp(1, lat, lon)]).features.find(
    (feature) => feature.properties.kind === "leg-course",
  )?.properties;
const legArrowProperties = (lat, lon) =>
  voyageFeatureCollection([wp(0, 0, 0), wp(1, lat, lon)]).features.find(
    (feature) => feature.properties.kind === "leg-arrow",
  )?.properties;
check(
  legLabelProperties(0, 1).textRotationDeg === 0 &&
    legLabelProperties(1, 0).textRotationDeg === -90 &&
    legLabelProperties(-1, 0).textRotationDeg === -90 &&
    legLabelProperties(0, -1).textRotationDeg === 0 &&
    legArrowProperties(0, 1).bearingDegrees > 89 &&
    legArrowProperties(0, 1).bearingDegrees < 91 &&
    legArrowProperties(0, -1).bearingDegrees > 269 &&
    legArrowProperties(0, -1).bearingDegrees < 271,
  "textRotationDeg is the leg axis made readable (east 0°, north −90°); the arrow keeps the true bearing",
);

/* ------------- 17b — the callout spec: side, rotations, offsets, viewport anchor -------------- */

const near = (a, b, tolerance = 0.001) => Math.abs(a - b) <= tolerance;
const calloutSpec = (bearing) => legCalloutSpec(bearing);

// 191°T — the mockup's left-hand leg: leaning west of south, so the arrow and `Course 191°T` sit on
// the left (west) and `Dist` on the right.  Arrow along travel (191 → icon-rotate 101), label
// upright along the leg axis (readable 11 → text-rotate −79).
const spec191 = calloutSpec(191);
check(
  spec191.side === "left" &&
    near(spec191.arrowRotationDeg, 101) &&
    near(spec191.textRotationDeg, -79),
  `191°T: side left, arrow 101°, text −79° (got ${spec191.side}/${spec191.arrowRotationDeg}/${spec191.textRotationDeg})`,
);
// 179°T — the mirrored leg: leaning east of south, so the callout flips to the right (east).
const spec179 = calloutSpec(179);
check(
  spec179.side === "right" &&
    near(spec179.arrowRotationDeg, 89) &&
    near(spec179.textRotationDeg, -91),
  `179°T mirrors 191°T: side right, arrow 89°, text −91° (got ${spec179.side}/${spec179.arrowRotationDeg}/${spec179.textRotationDeg})`,
);
check(
  spec191.courseOffset[1] < 0 &&
    near(spec191.distanceOffset[1], -spec191.courseOffset[1]) &&
    spec191.arrowOffset[1] > 0,
  "a left-side callout puts Course on the negative text axis, Dist opposite, and the arrow in the Course column (opposite sign in the icon frame)",
);
check(
  spec179.courseOffset[1] > 0 &&
    near(spec179.distanceOffset[1], -spec179.courseOffset[1]) &&
    spec179.arrowOffset[1] < 0,
  "a right-side callout mirrors every offset sign",
);
// 0°T (due north) and 360° wrap; 180°T (due south) keeps the °T text true while the label reads
// upright (text-rotate 0) and the arrow points south (icon-rotate 90).
const spec0 = calloutSpec(0);
check(
  spec0.side === "right" &&
    near(spec0.arrowRotationDeg, 270) &&
    near(spec0.textRotationDeg, -90) &&
    near(calloutSpec(360).arrowRotationDeg, 270),
  `0°T: due north, side right, arrow 270°, text −90° (got ${spec0.side}/${spec0.arrowRotationDeg}/${spec0.textRotationDeg})`,
);
const spec180 = calloutSpec(180);
check(
  spec180.side === "right" &&
    near(spec180.arrowRotationDeg, 90) &&
    near(spec180.textRotationDeg, -90) &&
    /^Course 180°T$/.test(
      voyageFeatureCollection([wp(0, 0, 0), wp(1, -1, 0)]).features.find(
        (f) => f.properties.kind === "leg-course",
      ).properties.label,
    ),
  `180°T: due south — label reads upward (−90°), arrow south (90° in its east frame), text still 180°T (got ${spec180.side}/${spec180.arrowRotationDeg}/${spec180.textRotationDeg})`,
);
// 90°T (due east) and 270°T (due west).
const spec90 = calloutSpec(90);
check(
  spec90.side === "right" && near(spec90.arrowRotationDeg, 0) && near(spec90.textRotationDeg, 0),
  `90°T: due east, side right, arrow 0°, text 0° — the label reads eastward, upright (got ${spec90.side}/${spec90.arrowRotationDeg}/${spec90.textRotationDeg})`,
);
const spec270 = calloutSpec(270);
check(
  spec270.side === "left" && near(spec270.arrowRotationDeg, 180) && near(spec270.textRotationDeg, 0),
  `270°T: due west, side left, arrow 180°, text 0° (readable 90 → 0) — got ${spec270.side}/${spec270.arrowRotationDeg}/${spec270.textRotationDeg}`,
);
// Every bearing in the circle: the text rotation is always readable.  MapLibre's rotation 0 reads
// east, so an upright label needs text-rotate in (−180, 0] — straight up is −90, reading east is 0.
check(
  Array.from({ length: 360 }, (_, bearing) => calloutSpec(bearing).textRotationDeg).every(
    (deg) => deg > -180 && deg <= 0,
  ),
  "every bearing's textRotationDeg stays inside (−180, 0] — a callout label never prints upside down",
);
check(
  Array.from({ length: 360 }, (_, bearing) => calloutSpec(bearing).arrowRotationDeg).every(
    (deg) => deg >= 0 && deg < 360,
  ),
  "every bearing's arrowRotationDeg lands in [0, 360)",
);
check(
  readableBearingDegrees(191) === 11 &&
    readableBearingDegrees(270) === 90 &&
    legCalloutSide(191) === "left" &&
    legCalloutSide(179) === "right",
  "readableBearingDegrees and legCalloutSide agree with the mockup's two legs",
);

// The viewport clip: a 1000 × 800 chart with the 80 % band (inset 10 %) — the anchor is the midpoint
// of the part of the leg that is actually inside that band.
const identityView = {
  width: 1000,
  height: 800,
  project: (lat, lon) => [lon * 10, lat * 10],
  unproject: (x, y) => ({ lat: y / 10, lon: x / 10 }),
};
check(
  LEG_CALLOUT_VIEWPORT_INSET === 0.1 && LEG_CALLOUT_ANCHOR_DEADBAND_PX === 3,
  "the clip inset (10 % per edge → the central 80 %) and the 3 px deadband are exported constants",
);
const clippedLeg = visibleLegAnchor({ lat: 0, lon: 0 }, { lat: 80, lon: 100 }, identityView);
check(
  clippedLeg !== null && near(clippedLeg.lon, 50) && near(clippedLeg.lat, 40),
  `a leg crossing the whole chart anchors at the centre of its clipped part (got ${JSON.stringify(clippedLeg)})`,
);
const halfVisible = visibleLegAnchor({ lat: 20, lon: -40 }, { lat: 20, lon: 40 }, identityView);
check(
  halfVisible !== null && near(halfVisible.lon, 25) && near(halfVisible.lat, 20),
  `a leg entering the inset band anchors at the midpoint of its visible part (got ${JSON.stringify(halfVisible)})`,
);
check(
  visibleLegAnchor({ lat: 20, lon: -60 }, { lat: 20, lon: -30 }, identityView) === null,
  "a leg entirely outside the inset band answers no anchor",
);
check(
  visibleLegAnchor({ lat: 91, lon: 0 }, { lat: 0, lon: 0 }, identityView) === null,
  "an off-sphere leg answers no anchor",
);
check(
  near(legAnchorShiftPx({ lat: 0, lon: 0 }, { lat: 0, lon: 0.1 }, identityView.project), 1) &&
    legAnchorShiftPx({ lat: 0, lon: 0 }, { lat: 0, lon: 10 }, identityView.project) >
      LEG_CALLOUT_ANCHOR_DEADBAND_PX,
  "legAnchorShiftPx measures the drift the deadband compares against",
);
// An explicit anchor is what the callout hangs from; absent, it falls back to the leg midpoint.
const anchored = voyageFeatureCollection(
  [wp(0, 35.9, 14.5), wp(1, 36.0, 14.6)],
  "mercator",
  null,
  [{ lat: 35.95, lon: 14.55 }],
);
check(
  JSON.stringify(
    anchored.features.find((f) => f.properties.kind === "leg-course").geometry.coordinates,
  ) === JSON.stringify([14.55, 35.95]),
  "an explicit leg anchor places the callout (the visible midpoint the overlay clips to the chart)",
);
check(
  LEG_CALLOUT_OFFSET_EM === 1.1 &&
    anchored.features.find((f) => f.properties.kind === "leg-arrow").properties.offset[1] !== 0,
  "the callout offset is 1.1 em and the arrow carries a non-zero offset (never on the dashed line)",
);

/* ------------- 17c — visibility & focus policy: zoom bands, focus, caps, culling -------- */

const CALLOUT_VIEWPORT = { width: 1200, height: 800 };
const calloutCand = (index, x, y, lengthPx) => ({ index, anchor: [x, y], lengthPx });
const selectCallouts = (input) =>
  selectVisibleLegCallouts({ viewport: CALLOUT_VIEWPORT, ...input });

// Zoom-out suppression: below z13 a passage overview gets no leg callouts at all.
const spread = [
  calloutCand(0, 200, 200, 420),
  calloutCand(1, 620, 400, 380),
  calloutCand(2, 980, 600, 400),
];
check(
  selectCallouts({ zoom: 11, candidates: spread }).length === 0 &&
    selectCallouts({ zoom: LEG_CALLOUT_MIN_ZOOM - 0.01, candidates: spread }).length === 0,
  "below z13 no leg callout is drawn — the passage overview stays clean",
);
check(
  selectCallouts({ zoom: Number.NaN, candidates: spread }).length === 0,
  "a NaN zoom draws nothing (never a guessed band)",
);
// Mid band (z13 – z14.9): compact direction chevrons only, on legs with enough screen span.
const midBand = selectCallouts({ zoom: 13.5, candidates: spread });
check(
  midBand.length === 3 && midBand.every((choice) => choice.kind === "compact"),
  `z13.5 is the compact band — direction chevrons only (got ${JSON.stringify(midBand)})`,
);
check(
  selectCallouts({ zoom: LEG_CALLOUT_FULL_MIN_ZOOM, candidates: spread }).every(
    (choice) => choice.kind === "full",
  ),
  "from z14.9 the full callout is allowed (400 px legs, plenty of span)",
);
// Short legs: too short for an arrow at all, or short enough to be a harbour hop on a waypoint disc.
check(
  selectCallouts({
    zoom: 15,
    candidates: [calloutCand(0, 400, 400, LEG_CALLOUT_COMPACT_MIN_LENGTH_PX - 1)],
  }).length === 0,
  "a leg shorter than the compact minimum gets no callout — not even a chevron",
);
const midShort = selectCallouts({ zoom: 15, candidates: [calloutCand(0, 400, 400, 80)] });
check(
  midShort.length === 1 && midShort[0].kind === "compact",
  `z15 with an 80 px leg falls back to the compact chevron (got ${JSON.stringify(midShort)})`,
);
check(
  selectCallouts({
    zoom: 15,
    candidates: [calloutCand(0, 400, 400, LEG_CALLOUT_SHORT_HOP_PX - 1)],
    waypoints: [[408, 404]],
  }).length === 0,
  "a harbour hop sitting on a waypoint disc is dropped (the disc keeps its space)",
);
check(
  selectCallouts({
    zoom: 15,
    candidates: [calloutCand(0, 400, 400, LEG_CALLOUT_SHORT_HOP_PX - 1)],
    waypoints: [[700, 700]],
  }).length === 1,
  "the same short hop is kept when no waypoint disc is in the way",
);
check(
  selectCallouts({
    zoom: 15,
    candidates: [calloutCand(0, 400, 400, 60)],
    waypoints: [[400, 400]],
    focusedLegIndex: 0,
  }).length === 1,
  "the focused leg keeps its chevron even when a waypoint disc sits on it",
);

// Colliding anchors: two callouts closer than the separation share one patch of chart.
const collision = selectCallouts({
  zoom: 15,
  candidates: [
    calloutCand(0, 400, 400, 300),
    calloutCand(1, 400 + LEG_CALLOUT_ANCHOR_SEPARATION_PX - 10, 400, 280),
    calloutCand(2, 400 + LEG_CALLOUT_ANCHOR_SEPARATION_PX + 40, 400, 260),
  ],
});
check(
  collision.length === 2 &&
    collision.map((choice) => choice.index).sort().join(",") === "0,2",
  `colliding anchors keep the higher-priority leg only (got ${JSON.stringify(collision)})`,
);
// Cap: a dense route never paints more than LEG_CALLOUT_MAX_FULL full callouts.
const dense = Array.from({ length: 8 }, (_, index) =>
  calloutCand(index, 80 + index * 150, 200 + (index % 3) * 160, 320 - index * 12),
);
const capped = selectCallouts({ zoom: 15.5, candidates: dense });
check(
  capped.length <= 6 &&
    capped.filter((choice) => choice.kind === "full").length === LEG_CALLOUT_MAX_FULL,
  `a dense route is capped at ${LEG_CALLOUT_MAX_FULL} full callouts (got ${JSON.stringify(capped)})`,
);
// Belle Pass: a six-leg approach.  The focused leg (the last, and the shortest that still carries a
// full callout) survives the cap and is admitted first; without a focus the leg nearest the
// viewport centre is the one marked focused.
const bellePass = [
  calloutCand(0, 140, 140, 300),
  calloutCand(1, 320, 240, 280),
  calloutCand(2, 500, 350, 260),
  calloutCand(3, 680, 450, 230),
  calloutCand(4, 860, 560, 190),
  calloutCand(5, 1040, 660, 150),
];
const belleFocused = selectCallouts({ zoom: 15, candidates: bellePass, focusedLegIndex: 5 });
check(
  belleFocused[0].index === 5 &&
    belleFocused[0].focused &&
    belleFocused[0].kind === "full" &&
    belleFocused.filter((choice) => choice.kind === "full").length <= LEG_CALLOUT_MAX_FULL &&
    belleFocused.filter((choice) => choice.focused).length === 1,
  `Belle Pass: the focused leg (5) is admitted first and keeps its full callout inside the cap (got ${JSON.stringify(belleFocused)})`,
);
const belleCentred = selectCallouts({ zoom: 15, candidates: bellePass });
const centreLeg = belleCentred.find((choice) => choice.focused);
check(
  centreLeg !== undefined &&
    centreLeg.index === 3 &&
    belleCentred.filter((choice) => choice.focused).length === 1,
  `without a focus the leg nearest the viewport centre (3) is focused (got ${JSON.stringify(belleCentred)})`,
);
check(
  selectCallouts({ zoom: 15, candidates: bellePass, focusedLegIndex: 99 }).some(
    (choice) => choice.focused && choice.index === 3,
  ),
  "an out-of-view focused index falls back to the leg nearest the viewport centre",
);
// A leg whose anchor is off the viewport is not a candidate at all.
check(
  selectCallouts({ zoom: 16, candidates: [calloutCand(0, 5000, 5000, 400)] }).length === 0,
  "a leg whose anchor is outside the viewport is not a candidate",
);
// The full-band minimum span is the documented 110 px.
check(
  LEG_CALLOUT_FULL_MIN_LENGTH_PX === 110 &&
    selectCallouts({ zoom: 15, candidates: [calloutCand(0, 400, 400, 109)] })[0].kind === "compact",
  "a leg one pixel short of the full-callout span falls back to the compact chevron",
);

// The builder honours the visibility policy's per-leg modes: `compact` draws the chevron alone,
// `null` nothing at all, and an absent entry the full callout (what every other test here relies on).
const compactLeg = voyageFeatureCollection([wp(0, 35.9, 14.5), wp(1, 36.0, 14.6)], "mercator", null, null, [
  "compact",
]);
check(
  compactLeg.features.length === 4 &&
    compactLeg.features.filter((feature) => feature.properties.kind === "leg-arrow").length === 1 &&
    compactLeg.features.find((feature) => feature.properties.kind === "leg-arrow").properties
      .compact === true &&
    compactLeg.features.every(
      (feature) =>
        feature.properties.kind !== "leg-course" && feature.properties.kind !== "leg-distance",
    ),
  "a compact leg draws the direction chevron only — no Course / Dist labels",
);
check(
  voyageFeatureCollection([wp(0, 35.9, 14.5), wp(1, 36.0, 14.6)], "mercator", null, null, [null])
    .features.length === 3,
  "a null callout mode draws no leg mark at all (only the route line and the waypoints remain)",
);

// The findings list states what the filters hide and offers the filter that reveals it.
for (const needle of [
  "hidden by the filters",
  "Show {hiddenInfo} info advisor",
  "Show {hiddenAcknowledged} acknowledged",
  "Showing {shownFindings.length} of {findingList.length} findings",
  'className="route-check__action"',
]) {
  check(routeCheckSection.includes(needle), `SetupRouteCheckSection.tsx must provide ${needle}`);
}
check(
  !routeCheckSection.includes("No finding matches the filters"),
  "the empty state names the reason and offers a quick action instead of a bare hint",
);

/* ------------- 18 — sounding-datum capture: A1 pipeline, A2 tile, A3 inheritance, Tier B ---- */

const chartRsSource = read("src-tauri/src/chart.rs");
const chartStoreRs = read("src-tauri/src/chart_store.rs");
const chartInventoryRs = read("src-tauri/src/chart_inventory.rs");
const dbRsSource = read("src-tauri/src/db.rs");
const v020 = read("src-tauri/migrations/V020__chart_archive_notes.sql");
const convertEnc = read("scripts/chart-pipeline/convert-enc.mjs");
const pmtilesMetadata = read("scripts/chart-pipeline/pmtiles-metadata.mjs");

// A2 — the archive's own `M_SDAT` tile feature is read when the metadata states no datum, and the
// provenance vocabulary is one set of constants both sides agree on.
for (const needle of [
  'pub const DATUM_FROM_ARCHIVE: &str = "archive"',
  'pub const DATUM_FROM_TILE: &str = "tile"',
  'pub const DATUM_INFERRED: &str = "inferred"',
  'pub const DATUM_MANUAL: &str = "manual"',
  'pub const DATUM_NONE: &str = "none"',
  "pub datum_provenance: String",
  "pub datum_conflict: bool",
  "pub datum_notice: String",
  "pub cscl: u32",
  "pub(crate) fn datum_from_tile(",
  'eq_ignore_ascii_case("M_SDAT")',
  'text_entry(&["INFORM"])',
  'text_entry(&["VERDAT"])',
  "datum_from_tile(tile, &archive.info.tile_type)",
  'coverage.get("cscl")',
  "fn a_datum_is_read_from_the_archives_own_m_sdat_tile_feature",
]) {
  check(chartRsSource.includes(needle), `chart.rs must provide ${needle}`);
}

// A3 — overlap inheritance (closest band, then closest scale), the conflict flag, and the operator
// note as the LAST tier.
for (const needle of [
  "fn bounds_intersect(a: &ChartBounds, b: &ChartBounds) -> bool",
  "fn choose_inherited_datum(",
  "fn datum_key(value: &str) -> String",
  "const MAX_DATUM_NEIGHBOURS: usize = 4;",
  "pub fn resolved_info(&self, info: &ChartArchiveInfo) -> ChartArchiveInfo",
  "pub fn resolved_snapshot(&self) -> Option<ChartArchiveInfo>",
  "let note = match chart_inventory::read_archive_note(&self.db, &resolved.archive_id)",
  "Overlapping charts disagree: ",
  "is inferred from {} overlapping installed chart{}",
  "is operator-stated, not in the archive",
  "fn the_datum_tiers_prefer_the_closest_band_then_scale_and_name_a_conflict",
  "fn an_operator_note_is_the_last_resort_and_says_it_is_not_in_the_archive",
]) {
  check(chartStoreRs.includes(needle), `chart_store.rs must provide ${needle}`);
}
check(
  chartStoreRs.indexOf("DATUM_INFERRED.to_string();") <
    chartStoreRs.indexOf("DATUM_MANUAL.to_string();"),
  "the operator note is the last tier — after `inferred`, never before it",
);

// Tier B — the V020 contract: keyed by archive id, empty by default, never pre-filled.
for (const needle of [
  "CREATE TABLE chart_archive_notes (",
  "archive_id TEXT PRIMARY KEY NOT NULL",
  "sounding_datum TEXT NOT NULL DEFAULT ''",
  "updated_epoch_secs INTEGER NOT NULL DEFAULT (unixepoch())",
]) {
  check(v020.includes(needle), `V020__chart_archive_notes.sql must provide ${needle}`);
}
check(
  !/MLLW|MHWS|Mean [Ll]ow/.test(v020.split("CREATE TABLE")[1] ?? ""),
  "V020 seeds no datum — a default sounding datum would be a fabricated claim",
);
for (const needle of [
  'name: "V020__chart_archive_notes.sql"',
  "fn v020_adds_the_archive_note_contract_to_a_v019_database",
]) {
  check(dbRsSource.includes(needle), `db.rs must provide ${needle}`);
}
check(
  chartInventoryRs.includes("pub fn read_archive_note(db: &Db, archive_id: &str)"),
  "chart_inventory.rs must provide the V020 note read",
);

// A1 — the pipeline records the cells' S-57 datum codes into the tileset metadata, and refuses to
// claim one when the cells disagree.
for (const needle of [
  "cellDatumCodes,",
  "patchPmtilesMetadata",
  "sounding_datum: `SDAT ${sounding}`",
  "vertical_datum: `VDAT ${vertical}`",
  "function combinedDatum(cells)",
  "function datumReason(cells)",
  "the cells disagree (",
  "const datum = combinedDatum(cellMeta);",
]) {
  check(convertEnc.includes(needle), `convert-enc.mjs must provide ${needle}`);
}
for (const needle of [
  "export function readPmtilesHeader(bytes)",
  "export function patchPmtilesMetadata(path, fields)",
  "export function selfTest(realArchive)",
  "view.setBigUint64(32, BigInt(encoded.length), true);",
  "view.setBigUint64(40, BigInt(header.leafOffset + delta), true);",
  "view.setBigUint64(56, BigInt(header.tileDataOffset + delta), true);",
]) {
  check(pmtilesMetadata.includes(needle), `pmtiles-metadata.mjs must provide ${needle}`);
}

// The scan reads the RESOLVED datum (passed in, not read off the tile source), keeps the
// `chart-datum-unrecorded` code honest in every tier, and names the tier in its metrics.
const routeCheckChartRs = read("src-tauri/src/route_check_chart.rs");
for (const needle of [
  "pub datum: crate::chart::ArchiveDatum,",
  "pub datum: String,",
  "pub datum_provenance: String,",
  '"Sounding datum is inferred from a neighbouring chart"',
  '"Sounding datum is operator-stated, not in the archive"',
  '"Sounding datum is inferred — overlapping charts disagree"',
  'draft.measured.push(metric("datum_conflict"',
  "inferred; overlapping charts disagree",
  "{}, not stated by this cell)",
]) {
  check(
    routeCheckChartRs.includes(needle),
    `route_check_chart.rs must provide ${needle} for the datum tiers`,
  );
}

// The front end: the datum stat tints and tooltips a datum the cell did not report, and the Route
// Check note does the same through one shared helper.
const datumTelemetryTs = read("src/chartTelemetry.ts");
const routeCheckTsSource = read("src/routeCheck.ts");
for (const needle of [
  "export function datumLabel(archive: ChartArchiveInfo)",
  '" (operator-stated)"',
  '" (inferred; neighbours disagree)"',
  '" (inferred)"',
  "let suffix = \" (inferred)\";",
  "M_SDAT tile feature (the archive metadata records none)",
]) {
  check(datumTelemetryTs.includes(needle), `chartTelemetry.ts must provide ${needle}`);
}
for (const needle of [
  "export function isDatumProvenanceNote(note: string): boolean",
  "export function datumProvenanceNoteBody(note: string): string",
]) {
  check(routeCheckTsSource.includes(needle), `routeCheck.ts must provide ${needle}`);
}
for (const needle of [
  "isDatumProvenanceNote",
  "datumProvenanceNoteBody",
  'cx("ui-hint", isDatumProvenanceNote(note) && "route-check__datum-note")',
  "title={isDatumProvenanceNote(note) ? datumProvenanceNoteBody(note) : undefined}",
]) {
  check(routeCheckSection.includes(needle), `SetupRouteCheckSection.tsx must provide ${needle}`);
}
for (const needle of [
  ".app__statusbar__stat--alert {",
  "background: var(--warning-soft);",
  ".route-check__datum-note {",
  "border-inline-start: 2px solid var(--warning);",
]) {
  check(appCssSource.includes(needle), `App.css must provide ${needle}`);
}

if (problems.length > 0) {
  console.error("Voyage gate FAILED:");
  for (const problem of problems) console.error(`  • ${problem}`);
  process.exit(1);
}

console.log(
  `Voyage gate OK — ${checks} checks: leg maths agree with chartMeasure, no NaN crosses the ` +
    `boundary, validation + V011–V016 schema + command registrations pinned, the shared fingerprint ` +
    `golden vector holds on both sides (v1 legacy + v2 stop seam), reverse-route / stale-scan / ` +
    `DDM-coordinate behaviour pinned, Route-Build gestures wired, Route Report rows / overview ` +
    `geometry and the print preview pinned, route CSV/GPX/KML export, the export dialog and the ` +
    `opt-in Google Earth prompt pinned, the Route Check 4b chart screen (MVT decoder, corridor ` +
    `scanner, chart fingerprint staleness) pinned, the Route Check category toggles (V019, "Not ` +
    `checked" notes, mask in the fingerprint) and the RRB Copy previous values switch pinned, ` +
    `routepro-voyage excluded from the display plan.`,
);




