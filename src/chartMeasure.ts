/**
 * chartMeasure.ts — pure geodesic maths, readout formatting and the measurement state machine.
 *
 * The Range & Bearing and Polyline tools (Slice 1) keep every number here: distance is the
 * spherical haversine on the mean Earth radius, bearing is the initial TRUE bearing wrapped into
 * `[0, 360)` and printed as `000.0°T`, and a polyline's total is the sum of its legs (never the
 * straight anchor-to-end chord).  Formatting reuses `chartTelemetry`'s constants and placeholder
 * so a measurement can never invent a value the rest of the instrument chrome would not print.
 *
 * Pure: no DOM, no MapLibre, no clock, no logging, no `Math.random`.  The reducer and the GeoJSON
 * builder are unit-tested through `npm run check:telemetry`; the MapLibre side lives in
 * `chartMeasureOverlay.ts`.
 */
import { METRES_PER_NAUTICAL_MILE, TELEMETRY_PLACEHOLDER } from "./chartTelemetry.ts";
import type { DistanceUnit } from "./types";

/** Mean Earth radius (metres) — the same spherical constant the tile-pipeline validator uses. */
export const EARTH_MEAN_RADIUS_M = 6371008.8;

/** One kilometre in metres (the `units_distance = "km"` readout factor). */
export const METRES_PER_KILOMETRE = 1000;

/**
 * A leg shorter than this is a near-identical coordinate (the adapter does the pointer-scale
 * duplicate-click guard).  Kept tiny so high-zoom deliberate clicks are never eaten by the pure
 * reducer; discrete identical clicks (the double-click's second click) still collapse here.
 */
export const MIN_MEASURE_LEG_METRES = 0.01;

/** Consecutive clicks within this screen distance are the same vertex (pointer-scale dedupe). */
export const MEASURE_CLICK_DUPLICATE_TOLERANCE_PX = 3;

/**
 * After a finish, clicks are ignored this long — at least the platform double-click window — so a
 * slow double-click's trailing click can never start a new measurement.
 */
export const MEASURE_FINISH_CLICK_GUARD_MS = 500;

/** Fixed decimal places for a distance readout (zero-reflow slots: `1.234 nm`, `2.286 km`). */
export const MEASURE_DISTANCE_DECIMALS = 3;

/** The GeoJSON source id of the measurement overlay — chrome, never part of the display plan. */
export const MEASUREMENT_SOURCE_ID = "routepro-measure";

export interface LngLat {
  readonly longitude: number;
  readonly latitude: number;
}

export type MeasureTool = "range_bearing" | "polyline";

export interface MeasureLeg {
  readonly from: LngLat;
  readonly to: LngLat;
  /** Haversine metres; `NaN` for a non-finite or out-of-range input. */
  readonly distanceMetres: number;
  /** Initial TRUE bearing in `[0, 360)`; `NaN` for coincident or invalid inputs. */
  readonly bearingDeg: number;
}

export interface Measurement {
  /** Deterministic (`m-1`, `m-2`, …) — never a clock or a random id. */
  readonly id: string;
  readonly tool: MeasureTool;
  readonly vertices: readonly LngLat[];
  readonly legs: readonly MeasureLeg[];
  /** Sum of every leg's distance in metres. */
  readonly totalMetres: number;
}

export type MeasurePhase = "idle" | "armed" | "previewing";

export interface MeasureState {
  readonly phase: MeasurePhase;
  readonly tool: MeasureTool | null;
  /** Draft vertices not yet committed to a completed measurement. */
  readonly vertices: readonly LngLat[];
  /** Cursor position while a tool is active; `null` when the pointer is off the map. */
  readonly preview: LngLat | null;
  readonly completed: readonly Measurement[];
  readonly nextId: number;
}

export const EMPTY_MEASURE_STATE: MeasureState = {
  phase: "idle",
  tool: null,
  vertices: [],
  preview: null,
  completed: [],
  nextId: 1,
};

export type MeasureAction =
  | { readonly type: "start"; readonly tool: MeasureTool }
  | { readonly type: "pointer"; readonly point: LngLat | null }
  | { readonly type: "click"; readonly point: LngLat }
  | { readonly type: "finish" }
  | {
      readonly type: "remove";
      /** `null` removes the active draft; a string removes that completed measurement. */
      readonly id: string | null;
    }
  | { readonly type: "cancel" }
  | { readonly type: "clear" };

/** The live draft the scratchpad and the Finish command read (committed legs only). */
export interface MeasureDraftSummary {
  readonly tool: MeasureTool;
  readonly vertexCount: number;
  readonly legs: readonly MeasureLeg[];
  readonly totalMetres: number;
  /** True when `finish` would commit this draft (polyline, previewing, ≥ 1 leg). */
  readonly canFinish: boolean;
}

/** What the context menu and the view need — published only when a gesture changes it. */
export interface MeasureSummary {
  readonly active: boolean;
  readonly tool: MeasureTool | null;
  readonly hasDraft: boolean;
  /** True when a polyline draft has at least one leg (≥ 2 vertices) and can be finished. */
  readonly canFinish: boolean;
  /** The current previewing draft, or `null` while idle/armed. */
  readonly draft: MeasureDraftSummary | null;
  readonly completed: readonly Measurement[];
}

/** One completed or in-progress readout, formatted for the floating tag. */
export interface MeasureDraftReadout {
  readonly visible: boolean;
  /** `1.234 nm` (or the placeholder). */
  readonly rangeText: string;
  /** `045.0°T` (or the placeholder). */
  readonly bearingText: string;
  /** `Total 3.456 nm` for a polyline with ≥ 2 draft vertices; `""` otherwise. */
  readonly totalText: string;
  /** The single-string form (`R 1.234 nm · B 045.0°T`). */
  readonly combined: string;
}

export type MeasureFeatureKind = "completed" | "draft" | "preview" | "vertex" | "cursor";

export interface MeasureFeatureProperties {
  readonly kind: MeasureFeatureKind;
  readonly anchor?: boolean;
  readonly completed?: boolean;
  readonly measurementId?: string;
}

export interface MeasureLineGeometry {
  readonly type: "LineString";
  readonly coordinates: ReadonlyArray<readonly [number, number]>;
}

export interface MeasurePointGeometry {
  readonly type: "Point";
  readonly coordinates: readonly [number, number];
}

export interface MeasureGeoJsonFeature {
  readonly type: "Feature";
  readonly properties: MeasureFeatureProperties;
  readonly geometry: MeasureLineGeometry | MeasurePointGeometry;
}

export interface MeasureFeatureCollection {
  readonly type: "FeatureCollection";
  readonly features: ReadonlyArray<MeasureGeoJsonFeature>;
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function validPoint(point: LngLat): boolean {
  return (
    Number.isFinite(point.longitude) &&
    Number.isFinite(point.latitude) &&
    point.latitude >= -90 &&
    point.latitude <= 90
  );
}

function samePoint(a: LngLat | null, b: LngLat | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  return a.longitude === b.longitude && a.latitude === b.latitude;
}

/** Spherical haversine distance in metres; `NaN` for an invalid coordinate. */
export function haversineMetres(a: LngLat, b: LngLat): number {
  if (!validPoint(a) || !validPoint(b)) return Number.NaN;
  const phi1 = toRadians(a.latitude);
  const phi2 = toRadians(b.latitude);
  const deltaPhi = toRadians(b.latitude - a.latitude);
  const deltaLambda = toRadians(b.longitude - a.longitude);
  const h =
    Math.sin(deltaPhi / 2) ** 2 +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) ** 2;
  const clamped = Math.min(1, Math.max(0, h));
  return 2 * EARTH_MEAN_RADIUS_M * Math.asin(Math.sqrt(clamped));
}

/** Normalises any finite angle into `[0, 360)`; `NaN` in → `NaN` out. */
export function wrapBearingDeg(degrees: number): number {
  if (!Number.isFinite(degrees)) return Number.NaN;
  const wrapped = ((degrees % 360) + 360) % 360;
  return wrapped === 0 ? 0 : wrapped;
}

/** Initial TRUE bearing from `a` to `b` in `[0, 360)`; `NaN` for coincident/invalid points. */
export function initialTrueBearingDeg(a: LngLat, b: LngLat): number {
  if (!validPoint(a) || !validPoint(b)) return Number.NaN;
  const phi1 = toRadians(a.latitude);
  const phi2 = toRadians(b.latitude);
  const deltaLambda = toRadians(b.longitude - a.longitude);
  const y = Math.sin(deltaLambda) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(deltaLambda);
  if (x === 0 && y === 0) return Number.NaN;
  return wrapBearingDeg((Math.atan2(y, x) * 180) / Math.PI);
}

/**
 * True bearing as a fixed-width `000.0°T` string.  Rounding happens to tenths BEFORE the wrap, so
 * `359.96°` prints `000.0°T` rather than the impossible `360.0°T`.
 */
export function formatBearingTrue(degrees: number): string {
  if (!Number.isFinite(degrees)) return TELEMETRY_PLACEHOLDER;
  const wrapped = wrapBearingDeg(degrees);
  let tenths = Math.round(wrapped * 10) % 3600;
  if (tenths < 0) tenths += 3600;
  const whole = Math.floor(tenths / 10);
  const tenth = tenths % 10;
  return `${String(whole).padStart(3, "0")}.${tenth}°T`;
}

/** One distance in the operator's `units_distance` unit, fixed 3 decimals; placeholder when invalid. */
export function formatMeasureDistance(metres: number, unit: DistanceUnit): string {
  if (!Number.isFinite(metres) || metres < 0) return TELEMETRY_PLACEHOLDER;
  const converted =
    unit === "km" ? metres / METRES_PER_KILOMETRE : metres / METRES_PER_NAUTICAL_MILE;
  return `${converted.toFixed(MEASURE_DISTANCE_DECIMALS)} ${unit}`;
}

/** One leg between two points (distance + initial true bearing). */
export function measureLeg(from: LngLat, to: LngLat): MeasureLeg {
  return {
    from,
    to,
    distanceMetres: haversineMetres(from, to),
    bearingDeg: initialTrueBearingDeg(from, to),
  };
}

/** Consecutive legs for a vertex list (empty for fewer than two vertices). */
export function legsFor(vertices: ReadonlyArray<LngLat>): MeasureLeg[] {
  const legs: MeasureLeg[] = [];
  for (let index = 1; index < vertices.length; index += 1) {
    legs.push(measureLeg(vertices[index - 1], vertices[index]));
  }
  return legs;
}

/** Sum of finite leg distances (0 when there is no leg). */
export function totalMetres(legs: ReadonlyArray<MeasureLeg>): number {
  let total = 0;
  for (const leg of legs) {
    if (Number.isFinite(leg.distanceMetres)) total += leg.distanceMetres;
  }
  return total;
}

/** Builds one completed measurement from its vertices (the id comes from the state counter). */
export function buildMeasurement(
  id: string,
  tool: MeasureTool,
  vertices: ReadonlyArray<LngLat>,
): Measurement {
  const legs = legsFor(vertices);
  return { id, tool, vertices: [...vertices], legs, totalMetres: totalMetres(legs) };
}

function finishDraft(state: MeasureState): MeasureState {
  if (state.phase !== "previewing" || state.tool === null || state.vertices.length < 2) {
    return state;
  }
  const measurement = buildMeasurement(`m-${state.nextId}`, state.tool, state.vertices);
  return {
    ...state,
    phase: "armed",
    vertices: [],
    completed: [...state.completed, measurement],
    nextId: state.nextId + 1,
  };
}

/** The pure measurement state machine (see the design doc §2 for the transition table). */
export function reduceMeasureState(state: MeasureState, action: MeasureAction): MeasureState {
  switch (action.type) {
    case "start":
      return {
        phase: "armed",
        tool: action.tool,
        vertices: [],
        preview: null,
        completed: state.completed,
        nextId: state.nextId,
      };
    case "pointer": {
      if (state.phase === "idle") return state;
      if (action.point === null) {
        return state.preview === null ? state : { ...state, preview: null };
      }
      if (!validPoint(action.point) || samePoint(state.preview, action.point)) return state;
      return { ...state, preview: action.point };
    }
    case "click": {
      if (!validPoint(action.point)) return state;
      if (state.phase === "idle" || state.tool === null) return state;
      if (state.phase === "armed") {
        return { ...state, phase: "previewing", vertices: [action.point], preview: action.point };
      }
      const last = state.vertices[state.vertices.length - 1];
      if (last === undefined) return state;
      const distance = haversineMetres(last, action.point);
      if (!Number.isFinite(distance) || distance < MIN_MEASURE_LEG_METRES) return state;
      if (state.tool === "range_bearing") {
        const measurement = buildMeasurement(`m-${state.nextId}`, state.tool, [last, action.point]);
        return {
          ...state,
          phase: "armed",
          vertices: [],
          preview: action.point,
          completed: [...state.completed, measurement],
          nextId: state.nextId + 1,
        };
      }
      return {
        ...state,
        vertices: [...state.vertices, action.point],
        preview: action.point,
      };
    }
    case "finish":
      return state.tool === "polyline" ? finishDraft(state) : state;
    case "remove": {
      if (action.id === null) {
        if (state.phase !== "previewing") return state;
        return { ...state, phase: "armed", vertices: [], preview: null };
      }
      const completed = state.completed.filter((measurement) => measurement.id !== action.id);
      return completed.length === state.completed.length ? state : { ...state, completed };
    }
    case "cancel": {
      if (state.phase === "previewing") {
        return { ...state, phase: "armed", vertices: [], preview: null };
      }
      if (state.phase === "armed") {
        return {
          phase: "idle",
          tool: null,
          vertices: [],
          preview: null,
          completed: state.completed,
          nextId: state.nextId,
        };
      }
      return state;
    }
    case "clear": {
      if (
        state.phase === "idle" &&
        state.vertices.length === 0 &&
        state.preview === null &&
        state.completed.length === 0
      ) {
        return state;
      }
      return {
        phase: "idle",
        tool: null,
        vertices: [],
        preview: null,
        completed: [],
        nextId: state.nextId,
      };
    }
    default:
      return state;
  }
}

/** True while a tool is selected (armed) or a draft exists (previewing). */
export function isMeasureActive(state: MeasureState): boolean {
  return state.phase !== "idle";
}

/** True while a draft has at least one placed vertex. */
export function hasMeasureDraft(state: MeasureState): boolean {
  return state.vertices.length > 0;
}

/** The discrete summary the context menu and the completed-tag list read. */
export function measureSummary(state: MeasureState): MeasureSummary {
  let draft: MeasureDraftSummary | null = null;
  if (state.phase === "previewing" && state.tool !== null) {
    const draftLegs = legsFor(state.vertices);
    draft = {
      tool: state.tool,
      vertexCount: state.vertices.length,
      legs: draftLegs,
      totalMetres: totalMetres(draftLegs),
      canFinish: state.tool === "polyline" && state.vertices.length >= 2,
    };
  }
  return {
    active: isMeasureActive(state),
    tool: state.tool,
    hasDraft: hasMeasureDraft(state),
    canFinish: draft?.canFinish ?? false,
    draft,
    completed: state.completed,
  };
}

export const EMPTY_MEASURE_SUMMARY: MeasureSummary = measureSummary(EMPTY_MEASURE_STATE);

/** `R 1.234 nm · B 045.0°T`. */
export function formatRangeBearing(leg: MeasureLeg, unit: DistanceUnit): string {
  return `R ${formatMeasureDistance(leg.distanceMetres, unit)} · B ${formatBearingTrue(leg.bearingDeg)}`;
}

/**
 * The live draft readout for the floating tag.  Hidden while idle/armed or without a cursor; for a
 * polyline with ≥ 2 vertices it adds the running total (committed legs + the current preview leg).
 */
export function draftReadout(state: MeasureState, unit: DistanceUnit): MeasureDraftReadout {
  const hidden: MeasureDraftReadout = {
    visible: false,
    rangeText: TELEMETRY_PLACEHOLDER,
    bearingText: TELEMETRY_PLACEHOLDER,
    totalText: "",
    combined: "",
  };
  if (
    state.phase !== "previewing" ||
    state.tool === null ||
    state.vertices.length === 0 ||
    state.preview === null
  ) {
    return hidden;
  }
  const last = state.vertices[state.vertices.length - 1];
  const current = measureLeg(last, state.preview);
  const rangeText = formatMeasureDistance(current.distanceMetres, unit);
  const bearingText = formatBearingTrue(current.bearingDeg);
  let totalText = "";
  if (state.tool === "polyline" && state.vertices.length >= 2) {
    const committedTotal = totalMetres(legsFor(state.vertices));
    const currentMetres = Number.isFinite(current.distanceMetres) ? current.distanceMetres : 0;
    totalText = `Total ${formatMeasureDistance(committedTotal + currentMetres, unit)}`;
  }
  const combined = totalText
    ? `R ${rangeText} · B ${bearingText} · ${totalText}`
    : `R ${rangeText} · B ${bearingText}`;
  return { visible: true, rangeText, bearingText, totalText, combined };
}

/** The label for one completed measurement (R&B: last leg's range + bearing; polyline: total). */
export function measurementTagText(measurement: Measurement, unit: DistanceUnit): string {
  const lastLeg = measurement.legs[measurement.legs.length - 1];
  if (measurement.tool === "range_bearing") {
    return lastLeg ? formatRangeBearing(lastLeg, unit) : TELEMETRY_PLACEHOLDER;
  }
  const legCount = measurement.legs.length;
  const legsLabel = `${legCount} leg${legCount === 1 ? "" : "s"}`;
  return `Total ${formatMeasureDistance(measurement.totalMetres, unit)} · ${legsLabel}`;
}

/** The 1-based leg label the polyline scratchpad prints: `S1`, `S2`, … */
export function polylineLegLabel(index: number): string {
  return `S${index + 1}`;
}

/** One scratchpad row — a leg's label, bearing and range in the operator's unit. */
export interface PolylineScratchpadRow {
  readonly label: string;
  readonly bearingText: string;
  readonly rangeText: string;
}

/** One row per committed leg (bearing + range), in order, for the polyline scratchpad. */
export function polylineScratchpadRows(
  legs: ReadonlyArray<MeasureLeg>,
  unit: DistanceUnit,
): PolylineScratchpadRow[] {
  return legs.map((leg, index) => ({
    label: polylineLegLabel(index),
    bearingText: formatBearingTrue(leg.bearingDeg),
    rangeText: formatMeasureDistance(leg.distanceMetres, unit),
  }));
}

/**
 * The `Copy for Excel` payload: a TSV with a header row, one row per leg (`S1`, `S2`, …) and a
 * final Total row.  Tabs (not commas) land in spreadsheet columns; the Total row's bearing cell is
 * blank because a total has no bearing.
 */
export function polylineScratchpadTsv(
  legs: ReadonlyArray<MeasureLeg>,
  total: number,
  unit: DistanceUnit,
): string {
  const rows = polylineScratchpadRows(legs, unit).map(
    (row) => `${row.label}\t${row.bearingText}\t${row.rangeText}`,
  );
  return ["Leg\tBearing\tRange", ...rows, `Total\t\t${formatMeasureDistance(total, unit)}`].join(
    "\n",
  );
}

/** Normalises a longitude into `[-180, 180]`, keeping `+180` rather than folding it to `-180`. */
function normaliseLongitude(longitude: number): number {
  let wrapped = ((longitude + 540) % 360) - 180;
  if (wrapped === -180) wrapped = 180;
  return wrapped;
}

/** Shortest-arc midpoint of two coordinates (correct across the antimeridian). */
export function midpointLngLat(a: LngLat, b: LngLat): LngLat {
  if (!validPoint(a) || !validPoint(b)) {
    return { longitude: Number.NaN, latitude: Number.NaN };
  }
  const delta = normaliseLongitude(b.longitude - a.longitude);
  return {
    longitude: normaliseLongitude(a.longitude + delta / 2),
    latitude: (a.latitude + b.latitude) / 2,
  };
}

/**
 * Where a completed measurement's tag sits: the midpoint of its final leg (shortest arc across the
 * antimeridian).  One small helper so a future anchor policy swaps here without touching the
 * overlay adapter; every return is a fresh object (never a state vertex reference).
 */
export function labelAnchor(measurement: Measurement): LngLat {
  const lastVertex = measurement.vertices[measurement.vertices.length - 1];
  if (lastVertex === undefined) return { longitude: Number.NaN, latitude: Number.NaN };
  const lastLeg = measurement.legs[measurement.legs.length - 1];
  if (lastLeg === undefined) return { ...lastVertex };
  return midpointLngLat(lastLeg.from, lastLeg.to);
}

function lineFeature(
  kind: MeasureFeatureKind,
  vertices: ReadonlyArray<LngLat>,
  measurementId?: string,
): MeasureGeoJsonFeature {
  return {
    type: "Feature",
    properties: measurementId === undefined ? { kind } : { kind, measurementId },
    geometry: {
      type: "LineString",
      coordinates: vertices.map((point) => [point.longitude, point.latitude] as const),
    },
  };
}

function pointFeature(
  kind: MeasureFeatureKind,
  point: LngLat,
  options: {
    readonly anchor?: boolean;
    readonly completed?: boolean;
    readonly measurementId?: string;
  } = {},
): MeasureGeoJsonFeature {
  return {
    type: "Feature",
    properties: { kind, ...options },
    geometry: { type: "Point", coordinates: [point.longitude, point.latitude] as const },
  };
}

/** One FeatureCollection for the single measurement source: completed + draft lines, preview, vertices. */
export function measureFeatureCollection(state: MeasureState): MeasureFeatureCollection {
  const features: MeasureGeoJsonFeature[] = [];
  for (const measurement of state.completed) {
    features.push(lineFeature("completed", measurement.vertices, measurement.id));
    measurement.vertices.forEach((point, index) => {
      features.push(
        pointFeature("vertex", point, {
          anchor: index === 0,
          completed: true,
          measurementId: measurement.id,
        }),
      );
    });
  }
  if (state.vertices.length >= 2) {
    features.push(lineFeature("draft", state.vertices));
  }
  state.vertices.forEach((point, index) => {
    features.push(pointFeature("vertex", point, { anchor: index === 0, completed: false }));
  });
  if (state.phase === "previewing" && state.vertices.length > 0 && state.preview !== null) {
    const last = state.vertices[state.vertices.length - 1];
    features.push(lineFeature("preview", [last, state.preview]));
    features.push(pointFeature("cursor", state.preview));
  }
  return { type: "FeatureCollection", features };
}



