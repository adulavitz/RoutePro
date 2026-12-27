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
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { METRES_PER_NAUTICAL_MILE, TELEMETRY_PLACEHOLDER } from "../src/chartTelemetry.ts";
import {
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
  validateVoyageDraft,
  validateVoyageWaypoints,
  voyageFeatureCollection,
  voyageLegs,
} from "../src/voyage.ts";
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

const validDraft = {
  name: "Passage one",
  vessel_id: null,
  departure_port: "Valletta",
  destination_port: "Marsaxlokk",
  planned_etd_epoch_secs: 1_800_000_000,
  planned_speed_kn: 12,
  status: "draft",
  notes: "",
  default_calc_method: "great_circle",
  default_wp_symbol: "wp_circle",
  departure_tz: "Europe/Malta",
  arrival_tz: "Europe/Rome",
  fore_draft_m: 5.2,
  aft_draft_m: 5.6,
  mean_draft_m: 5.4,
  lightest_draft_m: 5.1,
};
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
};

check(validateVoyageDraft(validDraft).length === 0, "a valid voyage draft produces no refusal");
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
check(
  draftErrors({ status: "planned" }).some((m) => m.includes("status")),
  "a status outside the vocabulary is refused",
);
check(
  draftErrors({ planned_etd_epoch_secs: 1_800_000_000_000 }).some((m) => m.includes("milliseconds")),
  "a millisecond-scale ETD is refused",
);
check(draftErrors({ planned_etd_epoch_secs: -5 }).some((m) => m.includes("ETD")), "a negative ETD is refused");
check(draftErrors({ planned_speed_kn: 0 }).some((m) => m.includes("planned speed")), "a zero speed is refused");
check(draftErrors({ planned_speed_kn: 61 }).some((m) => m.includes("planned speed")), "a 61 kn speed is refused");
check(
  draftErrors({ planned_speed_kn: Number.NaN }).some((m) => m.includes("planned speed")),
  "a NaN speed is refused",
);

// V012 — the voyage-level defaults and expected drafts.
check(
  VOYAGE_CALC_METHODS.join(",") === "mercator,great_circle,composite_gc",
  "the calc-method vocabulary stays mercator / great_circle / composite_gc",
);
check(
  validateVoyageDraft({ ...validDraft, default_calc_method: "" }).length === 0,
  "an absent calc method takes the schema default (mercator)",
);
check(
  draftErrors({ default_calc_method: "rhumb" }).some((m) => m.includes("calculation method")),
  "a calc method outside the vocabulary is refused",
);
check(
  validateVoyageDraft({ ...validDraft, default_wp_symbol: "W".repeat(VOYAGE_MAX_SYMBOL_CHARS) })
    .length === 0,
  "a waypoint symbol at the field limit is accepted",
);
check(
  draftErrors({ default_wp_symbol: "W".repeat(VOYAGE_MAX_SYMBOL_CHARS + 1) }).some((m) =>
    m.includes("waypoint symbol"),
  ),
  "an over-long waypoint symbol is refused",
);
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

const libRs = read("src-tauri/src/lib.rs");
check(libRs.includes("mod voyage;"), "lib.rs must declare `mod voyage;`");
for (const command of [
  "voyage_list",
  "voyage_get",
  "voyage_create",
  "voyage_update",
  "voyage_delete",
  "voyage_waypoints_replace",
]) {
  check(libRs.includes(`voyage::${command}`), `lib.rs must register voyage::${command}`);
}

const voyageRs = read("src-tauri/src/voyage.rs");
for (const command of [
  "pub async fn voyage_list",
  "pub async fn voyage_get",
  "pub async fn voyage_create",
  "pub async fn voyage_update",
  "pub async fn voyage_delete",
  "pub async fn voyage_waypoints_replace",
]) {
  check(voyageRs.includes(command), `voyage.rs must define ${command}`);
}
check(voyageRs.includes('rename_all = "camelCase"'), "voyage_waypoints_replace must declare its camelCase arg");

// Field-name parity: every record field exists in the Rust structs AND the TS mirror (Rule 11).
const typesTs = read("src/types.ts");
for (const field of [
  "vessel_id",
  "departure_port",
  "destination_port",
  "planned_etd_epoch_secs",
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
]) {
  check(voyageRs.includes(`pub ${field}:`), `voyage.rs must declare the field ${field}`);
  check(typesTs.includes(field), `src/types.ts must mirror the field ${field}`);
}

if (problems.length > 0) {
  console.error("Voyage gate FAILED:");
  for (const problem of problems) console.error(`  • ${problem}`);
  process.exit(1);
}

console.log(
  `Voyage gate OK — ${checks} checks: leg maths agree with chartMeasure, no NaN crosses the ` +
    `boundary, validation + V011 schema + command registrations pinned, routepro-voyage excluded ` +
    `from the display plan.`,
);




