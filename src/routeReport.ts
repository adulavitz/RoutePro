/**
 * routeReport.ts — the Route Report model: print-ready rows and the track overview geometry (V017).
 *
 * Pure: every figure the report prints is computed here (or by `routeLegs`, which owns the leg
 * maths — cumulative distance included) and formatted to a string before a view ever sees it, so
 * the print preview and the printed sheet cannot disagree about a course, a distance or a leg
 * time.  No DOM, no clock, no IPC, no `Math.random` — the caller passes the epoch stamp it wants
 * printed (listed in `check:display`'s pure-files sweep).
 *
 * **Two variants, one row shape.**  `summary` (Portrait) prints the four waypoint pairs — Wpt No &
 * Name, Lat/Lon, Cse/Dist, Spd/Leg Time — plus the right-hand Accum Dist; `detailed` (Landscape)
 * adds XTD P / XTD S, Turn Radius / Symbol and the waypoint's BRM notes.  A cell the record does
 * not carry prints the shared placeholder (`—`), never a fabricated zero.
 *
 * **The overview geometry is deterministic vector maths**: a local equirectangular projection of
 * the waypoints into a fixed box, north up, aspect preserved, centred — the fallback that renders
 * when no chart snapshot is available (none is captured in this build).
 */
import {
  TELEMETRY_PLACEHOLDER,
  formatLatitude,
  formatLongitude,
} from "./chartTelemetry.ts";
import {
  formatRouteClearance,
  formatRouteCourseDegrees,
  formatRouteDistanceCard,
  formatRouteElapsed,
  formatRouteLegTime,
  formatRouteSpeedCard,
  routeLegs,
  waypointSymbolGlyph,
} from "./route.ts";
import { formatFullEpochSecs } from "./format.ts";
import type { Route, RouteWaypointInput } from "./types";

/** Which report the operator asked for — the two shapes the drawer's menu offers. */
export type RouteReportVariant = "summary" | "detailed";

/** The sheet the variant prints on — `data-orientation` on the sheet selects the `@page` rule. */
type RouteReportOrientation = "portrait" | "landscape";

/** One printed column: `id` keys the CSS (and the cell builder), `label` is the header text. */
export type RouteReportColumnId =
  | "waypoint"
  | "position"
  | "course"
  | "speed"
  | "xtd"
  | "turn"
  | "accum"
  | "notes";

interface RouteReportColumn {
  readonly id: RouteReportColumnId;
  readonly label: string;
}

const SUMMARY_COLUMNS: ReadonlyArray<RouteReportColumn> = [
  { id: "waypoint", label: "Wpt No & Name" },
  { id: "position", label: "Lat/Lon" },
  { id: "course", label: "Cse/Dist" },
  { id: "speed", label: "Spd/Leg Time" },
  { id: "accum", label: "Accum Dist" },
];

const DETAILED_COLUMNS: ReadonlyArray<RouteReportColumn> = [
  { id: "waypoint", label: "Wpt No & Name" },
  { id: "position", label: "Lat/Lon" },
  { id: "course", label: "Cse/Dist" },
  { id: "speed", label: "Spd/Leg Time" },
  { id: "xtd", label: "XTD P / XTD S" },
  { id: "turn", label: "Turn Radius / Symbol" },
  { id: "accum", label: "Accum Dist" },
  { id: "notes", label: "BRM notes" },
];

/** The variant table: the label the menu shows, the sheet it prints on and its columns. */
export const ROUTE_REPORT_VARIANTS: ReadonlyArray<{
  readonly value: RouteReportVariant;
  readonly label: string;
  readonly orientation: RouteReportOrientation;
  readonly columns: ReadonlyArray<RouteReportColumn>;
}> = [
  {
    value: "summary",
    label: "Summary (Portrait)",
    orientation: "portrait",
    columns: SUMMARY_COLUMNS,
  },
  {
    value: "detailed",
    label: "Detailed (Landscape)",
    orientation: "landscape",
    columns: DETAILED_COLUMNS,
  },
];

/** The variant's own row of the table — never `undefined` for a typed variant. */
export function routeReportSpec(variant: RouteReportVariant): (typeof ROUTE_REPORT_VARIANTS)[number] {
  return ROUTE_REPORT_VARIANTS.find((entry) => entry.value === variant) ?? ROUTE_REPORT_VARIANTS[0];
}

/** One printed waypoint row — every cell already a string (no number crosses into a view). */
export interface RouteReportRow {
  /** 0-based draft index; the row key. */
  readonly seq: number;
  /** `01` .. — the printed waypoint number. */
  readonly seqLabel: string;
  readonly name: string;
  readonly latitude: string;
  readonly longitude: string;
  /** Initial true course of the leg INTO this waypoint (the first waypoint has none). */
  readonly course: string;
  readonly distance: string;
  /** The governing leg speed and the leg's elapsed time. */
  readonly speed: string;
  readonly legTime: string;
  /** Cross-track limits (port / starboard) and the turn radius, two decimals in nm. */
  readonly xtdPort: string;
  readonly xtdStbd: string;
  readonly turnRadius: string;
  /** The waypoint's own symbol, else the route default: `<glyph> <id>`. */
  readonly symbol: string;
  /** Cumulative distance through the leg into this waypoint (`routeLegs`' own sum). */
  readonly accumDistance: string;
  /** Stop, hold and the waypoint's notes — the BRM line the detailed sheet prints. */
  readonly brmNotes: string;
}

/** One `label: value` row of the report header. */
interface RouteReportField {
  readonly label: string;
  readonly value: string;
}

/** The whole report: what the preview renders and what the printed sheet prints. */
export interface RouteReportModel {
  readonly variant: RouteReportVariant;
  readonly orientation: RouteReportOrientation;
  readonly columns: ReadonlyArray<RouteReportColumn>;
  readonly title: string;
  /** The vessel identity line the header prints beneath the title (`""` when none is recorded). */
  readonly vessel: string;
  /** The date/time stamp the footer prints (left slot) — formatted here, never in a view. */
  readonly generated: string;
  readonly meta: ReadonlyArray<RouteReportField>;
  readonly rows: ReadonlyArray<RouteReportRow>;
  readonly totals: {
    readonly distance: string;
    readonly elapsed: string;
    readonly waypoints: string;
  };
  /** The route's own notes, or `""` when none were recorded. */
  readonly routeNotes: string;
  readonly overview: RouteOverviewGeometry;
}

/** What the report prints — the draft on screen, never a second read of the store. */
interface RouteReportInput {
  readonly route: Route;
  readonly waypoints: ReadonlyArray<RouteWaypointInput>;
  readonly variant: RouteReportVariant;
  /** The vessel identity line (from the vessel record); `""`/omitted prints no vessel line. */
  readonly vessel?: string;
  /** Epoch seconds stamped on the footer — the caller supplies the clock. */
  readonly generatedEpochSecs: number;
}

const CALC_METHOD_LABELS: Readonly<Record<string, string>> = {
  mercator: "Mercator (rhumb line)",
  great_circle: "Great circle",
  composite_gc: "Composite great circle",
};

/** `pilot` → `Pilot`; `""` (a transit fix) → `""`. */
function stopKindLabel(kind: string): string {
  const trimmed = kind.trim();
  if (trimmed === "") return "";
  return `${trimmed.charAt(0).toUpperCase()}${trimmed.slice(1)}`;
}

/**
 * The waypoint's BRM line: the stop (`Pilot`, `Anchorage` …), the hold when one is recorded, then
 * the waypoint's own notes — joined with ` · `, and `""` when nothing is recorded.
 *
 * Exported because the GPX and KML exports ask the same question and need the empty answer: the
 * printed sheet prints the placeholder where this is `""`, while a `<cmt>` element (GPX) or a
 * balloon line (KML) is omitted rather than written empty — one BRM line, one implementation
 * (`src/routeExport.ts`).
 */
export function waypointBrmLine(waypoint: RouteWaypointInput): string {
  const parts: string[] = [];
  const stop = stopKindLabel(waypoint.stop_kind);
  if (stop !== "") parts.push(stop);
  if (waypoint.hold_hours !== null && Number.isFinite(waypoint.hold_hours) && waypoint.hold_hours > 0) {
    parts.push(`hold ${waypoint.hold_hours} h`);
  }
  const notes = waypoint.notes.trim();
  if (notes !== "") parts.push(notes);
  return parts.join(" \u00b7 ");
}

/** The BRM line as the printed sheet shows it — the placeholder when nothing is recorded. */
function waypointBrmNotes(waypoint: RouteWaypointInput): string {
  return waypointBrmLine(waypoint) || TELEMETRY_PLACEHOLDER;
}

/** `<glyph> <id>` for the waypoint's own symbol, else the route default. */
function symbolCell(waypoint: RouteWaypointInput, route: Route): string {
  const id = waypoint.symbol.trim() === "" ? route.default_wp_symbol.trim() : waypoint.symbol.trim();
  const glyph = waypointSymbolGlyph(id);
  return id === "" ? glyph : `${glyph} ${id}`;
}

/**
 * Builds the whole report from the route and its waypoints.
 *
 * The leg maths is `routeLegs`' (one implementation of course / distance / speed / elapsed /
 * cumulative distance for the drawer, the chart labels and this sheet); the row's `accumDistance`
 * is the leg's own `cumulativeNm`, never a second sum.  The first waypoint has no incoming leg, so
 * its leg cells print the placeholder — exactly what the waypoint card shows.
 */
export function buildRouteReport(input: RouteReportInput): RouteReportModel {
  const { route, waypoints, variant, generatedEpochSecs } = input;
  const spec = routeReportSpec(variant);
  const plan = routeLegs(
    route,
    waypoints.map((row, index) => ({ ...row, seq_order: index })),
  );
  const rows: RouteReportRow[] = waypoints.map((waypoint, index) => {
    const leg = index === 0 ? null : (plan.legs[index - 1] ?? null);
    return {
      seq: index,
      seqLabel: String(index + 1).padStart(2, "0"),
      name: waypoint.name.trim() === "" ? TELEMETRY_PLACEHOLDER : waypoint.name.trim(),
      latitude: formatLatitude(waypoint.lat),
      longitude: formatLongitude(waypoint.lon),
      course: formatRouteCourseDegrees(leg?.courseDeg ?? null),
      distance: formatRouteDistanceCard(leg?.distanceNm ?? null),
      speed: formatRouteSpeedCard(leg?.speedKn ?? null),
      legTime: formatRouteLegTime(leg?.elapsedHours ?? null),
      xtdPort: formatRouteClearance(waypoint.xtd_port_nm),
      xtdStbd: formatRouteClearance(waypoint.xtd_stbd_nm),
      turnRadius: formatRouteClearance(waypoint.turn_radius_nm),
      symbol: symbolCell(waypoint, route),
      accumDistance: formatRouteDistanceCard(leg?.cumulativeNm ?? null),
      brmNotes: waypointBrmNotes(waypoint),
    };
  });
  const count = waypoints.length;
  const routeName = route.name.trim() === "" ? "untitled route" : route.name.trim();
  const method = CALC_METHOD_LABELS[route.default_calc_method] ?? route.default_calc_method;
  return {
    variant,
    orientation: spec.orientation,
    columns: spec.columns,
    title: `Route Report \u2014 ${routeName}`,
    vessel: (input.vessel ?? "").trim(),
    generated: formatFullEpochSecs(generatedEpochSecs),
    meta: [
      { label: "Route", value: routeName },
      { label: "Waypoints", value: String(count) },
      { label: "Total Dist", value: formatRouteDistanceCard(plan.totalNm) },
      { label: "Total Time", value: formatRouteElapsed(plan.totalHours) },
      { label: "Planned speed", value: formatRouteSpeedCard(route.planned_speed_kn) },
      { label: "Calc method", value: method },
      {
        label: "Departure TZ",
        value:
          route.departure_tz.trim() === "" ? TELEMETRY_PLACEHOLDER : route.departure_tz.trim(),
      },
      { label: "Route type", value: route.is_template ? "Template" : "Working route" },
    ],
    rows,
    totals: {
      distance: formatRouteDistanceCard(plan.totalNm),
      elapsed: formatRouteElapsed(plan.totalHours),
      waypoints: String(count),
    },
    routeNotes: route.notes.trim(),
    overview: routeOverviewGeometry(waypoints),
  };
}

/* ------------------------------------------------------------- overview maths -- */

/** The box the track overview is drawn in — the SVG's own viewBox, in user units. */
export const ROUTE_OVERVIEW_WIDTH = 640;
export const ROUTE_OVERVIEW_HEIGHT = 360;
/** Inset from the box edges so a marker and its number never touch the frame. */
const ROUTE_OVERVIEW_PADDING = 28;

/** One plotted waypoint: where it sits in the box and what the sheet prints beside it. */
interface RouteOverviewPoint {
  readonly x: number;
  readonly y: number;
  /** `01` … — the waypoint number printed beside the marker. */
  readonly seqLabel: string;
  /** The waypoint's name (an SVG `<title>`, never printed inline). */
  readonly name: string;
}

/** The geographic bounds the drawing was fitted to. */
interface RouteOverviewBounds {
  readonly minLat: number;
  readonly maxLat: number;
  readonly minLon: number;
  readonly maxLon: number;
}

export interface RouteOverviewGeometry {
  readonly width: number;
  readonly height: number;
  readonly points: ReadonlyArray<RouteOverviewPoint>;
  /** SVG path data for the track, or `""` under two plotted points. */
  readonly track: string;
  /** `null` when no waypoint carries a plottable fix. */
  readonly bounds: RouteOverviewBounds | null;
}

/** Two decimals — the same input renders the same path string on every pass. */
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * The fitted track geometry: a local equirectangular projection (longitude scaled by the cosine of
 * the mean latitude, so a passage is not stretched east-west), north up, aspect preserved and the
 * drawing centred in the box.  A single fix — or a set of coincident fixes — lands dead centre
 * instead of dividing by a zero span, and a waypoint with no valid coordinate is skipped rather
 * than plotted at the origin.
 *
 * `// shortcut: a plain min/max longitude, so a track spanning ±180 draws the long way round;
 * upgrade when a route can be planned across the antimeridian.`
 */
export function routeOverviewGeometry(
  waypoints: ReadonlyArray<{ readonly lat: number; readonly lon: number; readonly name: string }>,
  width: number = ROUTE_OVERVIEW_WIDTH,
  height: number = ROUTE_OVERVIEW_HEIGHT,
  padding: number = ROUTE_OVERVIEW_PADDING,
): RouteOverviewGeometry {
  const plottable = waypoints.filter(
    (row) =>
      Number.isFinite(row.lat) &&
      Number.isFinite(row.lon) &&
      row.lat >= -90 &&
      row.lat <= 90 &&
      row.lon >= -180 &&
      row.lon <= 180,
  );
  if (plottable.length === 0) {
    return { width, height, points: [], track: "", bounds: null };
  }
  let minLat = plottable[0].lat;
  let maxLat = plottable[0].lat;
  let minLon = plottable[0].lon;
  let maxLon = plottable[0].lon;
  for (const row of plottable) {
    minLat = Math.min(minLat, row.lat);
    maxLat = Math.max(maxLat, row.lat);
    minLon = Math.min(minLon, row.lon);
    maxLon = Math.max(maxLon, row.lon);
  }
  const meanLat = (minLat + maxLat) / 2;
  // Guard the poles: cos(90°) is zero, which would flatten every longitude onto one line.
  const lonScale = Math.max(0.01, Math.cos((meanLat * Math.PI) / 180));
  const spanX = (maxLon - minLon) * lonScale;
  const spanY = maxLat - minLat;
  const availW = Math.max(1, width - 2 * padding);
  const availH = Math.max(1, height - 2 * padding);
  const scale =
    spanX <= 0 && spanY <= 0
      ? 0
      : Math.min(
          spanX > 0 ? availW / spanX : Number.POSITIVE_INFINITY,
          spanY > 0 ? availH / spanY : Number.POSITIVE_INFINITY,
        );
  const offsetX = padding + (availW - spanX * scale) / 2;
  const offsetY = padding + (availH - spanY * scale) / 2;
  const points: RouteOverviewPoint[] = plottable.map((row, index) => ({
    x: round2(offsetX + (row.lon - minLon) * lonScale * scale),
    y: round2(offsetY + (maxLat - row.lat) * scale),
    seqLabel: String(index + 1).padStart(2, "0"),
    name: row.name.trim(),
  }));
  const track =
    points.length < 2
      ? ""
      : points.map((point, index) => `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`).join(" ");
  return { width, height, points, track, bounds: { minLat, maxLat, minLon, maxLon } };
}
