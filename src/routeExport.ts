/**
 * routeExport.ts — the Route Export model: the formats the export dialog offers and the three
 * specs the Rust writers serialise (`route_export.rs`, `route_export_gpx.rs`, `route_export_kml.rs`).
 *
 * Pure: no DOM, no clock, no IPC, no `Math.random` — the caller passes the epoch stamp the display
 * strings were built with (listed in `check:display`'s pure-files sweep).
 *
 * **One formatter per figure.**  Every display string in a row is the one `buildRouteReport`
 * already produced for the print preview and the printed sheet (`src/routeReport.ts`), and every
 * leg number is `routeLegs`' own (`src/route.ts`) — this module joins them into one row shape and
 * formats nothing itself.  The numeric columns are formatted by Rust at fixed decimals, so a
 * spreadsheet formula reads a number rather than a `3.212 NM` string; a value the record does not
 * carry crosses as `null` and prints an empty cell there, never a fabricated `0`.
 *
 * **The formats.**  All three ship: CSV (`route_export.rs`), GPX (`route_export_gpx.rs`) and KML
 * (`route_export_kml.rs`).  A KML export additionally offers an opt-in "Open in Google Earth"
 * action beside its saved confirmation when Google Earth is installed — the probe is
 * `detectGoogleEarth` and the launch `openInGoogleEarth` (`src-tauri/src/google_earth.rs`);
 * nothing ever launches on its own.
 *
 * **Three specs, all typed.**  The CSV spec carries the print model's display strings beside the
 * raw numbers; the GPX spec carries what a `<wpt>` / `<rtept>` states — position, name and the BRM
 * line; the KML spec carries the balloon facts, each optional so a fact the record does not carry
 * prints no line.  None of them crosses the bridge as text: Rust composes every file.
 */
import { buildRouteReport, waypointBrmLine } from "./routeReport.ts";
import { routeLegs, type RouteLeg, type RoutePlan } from "./route.ts";
import type { Route, RouteWaypointInput } from "./types";

/** The export formats the dialog lists. */
export type RouteExportFormatId = "csv" | "gpx" | "kml";

/** One format option: what the picker prints, whether it may be chosen, and the note that says why. */
export interface RouteExportFormatOption {
  readonly id: RouteExportFormatId;
  /** The label the format picker prints. */
  readonly label: string;
  /** `false` = listed but not selectable; the format picker renders the option disabled. */
  readonly enabled: boolean;
  /** What the format writes (or, while one is unbuilt, why it is not offered) — the group's note. */
  readonly note: string;
}

/**
 * The route's legs — the drafts' array order IS their sequence, stamped here once for every
 * export spec that needs a leg (the CSV's numbers and the KML balloon's facts).
 */
function exportRouteLegs(route: Route, waypoints: ReadonlyArray<RouteWaypointInput>): RoutePlan {
  return routeLegs(
    route,
    waypoints.map((row, index) => ({ ...row, seq_order: index })),
  );
}

/** The leg INTO the waypoint at `index` — the first waypoint has no incoming leg. */
function incomingLeg(plan: RoutePlan, index: number): RouteLeg | null {
  return index === 0 ? null : (plan.legs[index - 1] ?? null);
}

export const ROUTE_EXPORT_FORMATS: ReadonlyArray<RouteExportFormatOption> = [
  {
    id: "csv",
    label: "CSV (.csv)",
    enabled: true,
    note: "A spreadsheet of the route: one row per waypoint, written by Rust.",
  },
  {
    id: "gpx",
    label: "GPX (.gpx)",
    enabled: true,
    note: "A GPS exchange file: one <wpt> per waypoint plus an ordered <rte> for the route, written by Rust.",
  },
  {
    id: "kml",
    label: "KML (.kml)",
    enabled: true,
    note: "A Google Earth document: a Waypoints folder of pins and a Route folder with the track. Once it is written, the dialog offers to open it in Google Earth when that is installed.",
  },
];

/**
 * The two CSV scopes — the same split the print preview offers, named for what a spreadsheet
 * gets: the Summary columns, or those plus the corridor (XTD, turn radius, symbol) and BRM notes.
 */
export type RouteExportScope = "summary" | "detailed";

export const ROUTE_EXPORT_SCOPES: ReadonlyArray<{
  readonly value: RouteExportScope;
  readonly label: string;
}> = [
  { value: "summary", label: "Summary (Spreadsheet)" },
  { value: "detailed", label: "Detailed (Corridor & BRM)" },
];

/** The label of one scope — the value a scope control prints in effect. */
export function routeExportScopeLabel(scope: RouteExportScope): string {
  return ROUTE_EXPORT_SCOPES.find((entry) => entry.value === scope)?.label ?? scope;
}

/**
 * One CSV row — snake_case field for field with `RouteExportRow` in `src-tauri/src/route_export.rs`.
 *
 * The display strings are the print sheet's; the numeric fields are the raw values the
 * formula-ready columns print (`null` where the record carries nothing).
 */
export interface RouteCsvExportRow {
  wpt_no: string;
  name: string;
  latitude: string;
  longitude: string;
  course: string;
  distance: string;
  speed: string;
  leg_time: string;
  accum_distance: string;
  xtd_port: string;
  xtd_stbd: string;
  turn_radius: string;
  symbol: string;
  brm_notes: string;
  lat_deg: number;
  lon_deg: number;
  course_deg: number | null;
  leg_dist_nm: number | null;
  accum_dist_nm: number | null;
  speed_kts: number | null;
  leg_minutes: number | null;
  xtd_port_nm: number | null;
  xtd_stbd_nm: number | null;
  turn_radius_nm: number | null;
}

/** What Rust receives for one CSV export — the mirror of `RouteExportSpec`. */
export interface RouteCsvExportSpec {
  route_name: string;
  scope: RouteExportScope;
  formula_numeric: boolean;
  utf8_bom: boolean;
  rows: RouteCsvExportRow[];
}

/** What the export dialog hands the model. */
export interface RouteCsvExportInput {
  readonly route: Route;
  readonly waypoints: ReadonlyArray<RouteWaypointInput>;
  readonly scope: RouteExportScope;
  /** Append the formula-ready numeric columns beside the display strings. */
  readonly formulaNumeric: boolean;
  /** Prefix the file with a UTF-8 byte-order mark (Excel on Windows keeps `°` and `′`). */
  readonly utf8Bom: boolean;
  /** Epoch seconds the display strings were built with — the caller's clock, never read here. */
  readonly generatedEpochSecs: number;
}

/**
 * Builds the CSV export spec for a route.
 *
 * The display strings come from `buildRouteReport` for the same variant as the scope, so the
 * spreadsheet and the printout cannot disagree about a course, a distance or a leg time; the
 * numeric values come from `routeLegs`, whose `cumulativeNm` is the accumulator the 3-decimal
 * `accum_dist_nm` column mirrors.  A blank waypoint name is written as an empty cell (a
 * spreadsheet's own convention) rather than the print placeholder.
 */
export function buildRouteCsvExport(input: RouteCsvExportInput): RouteCsvExportSpec {
  const { route, waypoints, scope, formulaNumeric, utf8Bom, generatedEpochSecs } = input;
  const plan = exportRouteLegs(route, waypoints);
  const report = buildRouteReport({
    route,
    waypoints,
    variant: scope,
    generatedEpochSecs,
  });
  const rows: RouteCsvExportRow[] = report.rows.map((row, index) => {
    const leg = incomingLeg(plan, index);
    const waypoint = waypoints[index];
    const elapsedHours = leg?.elapsedHours ?? null;
    return {
      wpt_no: row.seqLabel,
      name: waypoint.name.trim(),
      latitude: row.latitude,
      longitude: row.longitude,
      course: row.course,
      distance: row.distance,
      speed: row.speed,
      leg_time: row.legTime,
      accum_distance: row.accumDistance,
      xtd_port: row.xtdPort,
      xtd_stbd: row.xtdStbd,
      turn_radius: row.turnRadius,
      symbol: row.symbol,
      brm_notes: row.brmNotes,
      lat_deg: waypoint.lat,
      lon_deg: waypoint.lon,
      course_deg: leg?.courseDeg ?? null,
      leg_dist_nm: leg?.distanceNm ?? null,
      accum_dist_nm: leg?.cumulativeNm ?? null,
      speed_kts: leg?.speedKn ?? null,
      leg_minutes: elapsedHours === null ? null : elapsedHours * 60,
      xtd_port_nm: waypoint.xtd_port_nm,
      xtd_stbd_nm: waypoint.xtd_stbd_nm,
      turn_radius_nm: waypoint.turn_radius_nm,
    };
  });
  return {
    route_name: route.name.trim(),
    scope,
    formula_numeric: formulaNumeric,
    utf8_bom: utf8Bom,
    rows,
  };
}

/**
 * One GPX waypoint — snake_case field for field with `RouteGpxWaypoint` in
 * `src-tauri/src/route_export_gpx.rs`.
 */
export interface RouteGpxWaypoint {
  /** The waypoint's name; `""` prints no `<name>` element. */
  name: string;
  /** The BRM line (stop, hold, notes); `""` prints no `<cmt>` element. */
  comment: string;
  lat: number;
  lon: number;
}

/** What Rust receives for one GPX export — the mirror of `RouteExportGpxSpec`. */
export interface RouteGpxExportSpec {
  route_name: string;
  /** The `creator` attribute GPX 1.1 requires — the application identity. */
  creator: string;
  waypoints: RouteGpxWaypoint[];
}

/** What the export dialog hands the GPX model. */
export interface RouteGpxExportInput {
  readonly route: Route;
  readonly waypoints: ReadonlyArray<RouteWaypointInput>;
  /** The application identity for the `creator` attribute (`APP_INFO`, never a typed string). */
  readonly creator: string;
}

/**
 * Builds the GPX export spec for a route.
 *
 * A GPX document states four facts per waypoint — the position, the name and the BRM line (which
 * the writer omits rather than writing empty) — and the order they appear in, which is the route's
 * own.  Leg maths stays in the CSV: GPX has no leg concept, and inventing a comment for one would
 * be a fact the document does not have.
 */
export function buildRouteGpxExport(input: RouteGpxExportInput): RouteGpxExportSpec {
  return {
    route_name: input.route.name.trim(),
    creator: input.creator.trim(),
    waypoints: input.waypoints.map((waypoint) => ({
      name: waypoint.name.trim(),
      comment: waypointBrmLine(waypoint),
      lat: waypoint.lat,
      lon: waypoint.lon,
    })),
  };
}

/**
 * One KML waypoint — snake_case field for field with `RouteKmlWaypoint` in
 * `src-tauri/src/route_export_kml.rs`.
 *
 * Every balloon fact is optional: the first waypoint has no incoming leg, so its course / distance
 * / speed are `null` and the writer leaves those lines out rather than printing a placeholder.
 */
export interface RouteKmlWaypoint {
  name: string;
  /** `29°07.600′N, 090°13.010′W` — the two DDM halves, already formatted. */
  position: string | null;
  course: string | null;
  distance: string | null;
  speed: string | null;
  /** The BRM line (stop, hold, notes); `null` when nothing is recorded. */
  brm: string | null;
  lat: number;
  lon: number;
}

/** What Rust receives for one KML export — the mirror of `RouteExportKmlSpec`. */
export interface RouteKmlExportSpec {
  route_name: string;
  waypoints: RouteKmlWaypoint[];
}

/** What the export dialog hands the KML model. */
export interface RouteKmlExportInput {
  readonly route: Route;
  readonly waypoints: ReadonlyArray<RouteWaypointInput>;
  /** Epoch seconds the display strings were built with — the caller's clock, never read here. */
  readonly generatedEpochSecs: number;
}

/**
 * Builds the KML export spec for a route.
 *
 * The balloon facts are the print model's own strings (`buildRouteReport`), each present only when
 * the leg actually carries the value — the writer prints a line per fact it is given, so a waypoint
 * with no incoming leg has no Course / Distance / Speed line at all.  The BRM line is
 * `waypointBrmLine`, `null` when nothing is recorded.
 */
export function buildRouteKmlExport(input: RouteKmlExportInput): RouteKmlExportSpec {
  const { route, waypoints, generatedEpochSecs } = input;
  const plan = exportRouteLegs(route, waypoints);
  const report = buildRouteReport({
    route,
    waypoints,
    variant: "summary",
    generatedEpochSecs,
  });
  return {
    route_name: route.name.trim(),
    waypoints: report.rows.map((row, index) => {
      const leg = incomingLeg(plan, index);
      const waypoint = waypoints[index];
      const brm = waypointBrmLine(waypoint);
      return {
        name: waypoint.name.trim(),
        position: `${row.latitude}, ${row.longitude}`,
        course: leg !== null && leg.courseDeg !== null ? row.course : null,
        distance: leg !== null && leg.distanceNm !== null ? row.distance : null,
        speed: leg !== null && leg.speedKn !== null ? row.speed : null,
        brm: brm === "" ? null : brm,
        lat: waypoint.lat,
        lon: waypoint.lon,
      };
    }),
  };
}
