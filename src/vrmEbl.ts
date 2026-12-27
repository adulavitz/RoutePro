/**
 * vrmEbl.ts — pure geometry, state and readout helpers for the Combined VRM/EBL tool (Slice 2).
 *
 * A single combined overlay per instance: a movable anchor, a Variable Range Marker ring
 * (`rangeMetres`) and a bearing line (`bearingDeg`, true).  Every number comes from the same
 * spherical maths as the measurement tools (`chartMeasure.ts`), and every readout uses the same
 * `units_distance` formatter, so the ring's label and the R&B tool speak one unit and one
 * precision.  The state helpers return fresh objects (and copies of coordinates) — no state
 * reference leaks to a caller, and the newest-first eviction rule is a pure function tested by the
 * gates.
 *
 * Pure: no DOM, no MapLibre, no clock, no logging, no `Math.random`.  The React provider lives in
 * `vrmEblProvider.tsx`, the MapLibre overlay/DOM-handle controller in `vrmEblOverlay.ts`.
 */
import {
  EARTH_MEAN_RADIUS_M,
  MEASUREMENT_SOURCE_ID,
  formatBearingTrue,
  formatMeasureDistance,
  haversineMetres,
  initialTrueBearingDeg,
  wrapBearingDeg,
  type LngLat,
} from "./chartMeasure.ts";
import { VOYAGE_SOURCE_ID } from "./voyage.ts";
import type { DistanceUnit } from "./types";

/** The GeoJSON source id of the VRM/EBL overlay — chrome, excluded from the display plan. */
export const VRM_EBL_SOURCE_ID = "routepro-vrm-ebl";

/** The VRM/EBL layers, bottom → top (the gate pins this list). */
export const VRM_EBL_LAYER_IDS = [
  "vrm-ebl-line-casing",
  "vrm-ebl-ring",
  "vrm-ebl-bearing",
  "vrm-ebl-anchor",
] as const;

/** Default range for a newly placed instance: 1.000 nm. */
export const DEFAULT_VRM_EBL_RANGE_M = 1852;

/** Default bearing for a newly placed instance: 000.0°T. */
export const DEFAULT_VRM_EBL_BEARING_DEG = 0;

/** Smallest and largest draggable range (10 m … half the equatorial circumference). */
export const MIN_VRM_EBL_RANGE_M = 10;
export const MAX_VRM_EBL_RANGE_M = 20037500;

/** Ring sample count — 5° steps, closed back onto the first point. */
export const VRM_EBL_RING_SEGMENTS = 72;

/** Companion cap bounds for `AppSettings.vrm_ebl_max_count` (mirrored in Rust). */
export const VRM_EBL_MAX_COUNT_MIN = 1;
export const VRM_EBL_MAX_COUNT_MAX = 8;
export const VRM_EBL_MAX_COUNT_DEFAULT = 2;

export type VrmEblHandleKind = "anchor" | "range" | "bearing";

export interface VrmEblInstance {
  /** Stable instance id (`v1`, `v2`, …) — never a clock or a random value. */
  readonly id: string;
  /** Stable, non-reused display ordinal behind `VRM/EBL <ordinal>`. */
  readonly ordinal: number;
  readonly anchor: LngLat;
  readonly rangeMetres: number;
  readonly bearingDeg: number;
}

export interface VrmEblState {
  readonly instances: readonly VrmEblInstance[];
  readonly activeId: string | null;
  readonly placementArmed: boolean;
  readonly nextId: number;
  readonly nextOrdinal: number;
  readonly maxCount: number;
}

export interface VrmEblPatch {
  readonly anchor?: LngLat;
  readonly rangeMetres?: number;
  readonly bearingDeg?: number;
}

export interface VrmEblMenuInstance {
  readonly id: string;
  readonly ordinal: number;
}

export interface VrmEblMenuState {
  readonly armed: boolean;
  readonly atCap: boolean;
  readonly hasInstances: boolean;
  readonly count: number;
  readonly maxCount: number;
  /** The live instances in creation order — the context menu's per-instance Close rows read this. */
  readonly instances: readonly VrmEblMenuInstance[];
}

export interface VrmEblReadout {
  readonly rangeText: string;
  readonly bearingText: string;
}

export type VrmEblFeatureKind = "ring" | "bearing" | "anchor";

export interface VrmEblFeatureProperties {
  readonly kind: VrmEblFeatureKind;
  readonly instanceId: string;
  readonly active: boolean;
}

export interface VrmEblLineGeometry {
  readonly type: "LineString";
  readonly coordinates: ReadonlyArray<readonly [number, number]>;
}

export interface VrmEblPointGeometry {
  readonly type: "Point";
  readonly coordinates: readonly [number, number];
}

export interface VrmEblFeature {
  readonly type: "Feature";
  readonly properties: VrmEblFeatureProperties;
  readonly geometry: VrmEblLineGeometry | VrmEblPointGeometry;
}

export interface VrmEblFeatureCollection {
  readonly type: "FeatureCollection";
  readonly features: ReadonlyArray<VrmEblFeature>;
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function normaliseLongitude(longitude: number): number {
  let wrapped = ((longitude + 540) % 360) - 180;
  if (wrapped === -180) wrapped = 180;
  return wrapped;
}

export function clampVrmEblMaxCount(value: number): number {
  if (!Number.isFinite(value)) return VRM_EBL_MAX_COUNT_DEFAULT;
  return Math.min(VRM_EBL_MAX_COUNT_MAX, Math.max(VRM_EBL_MAX_COUNT_MIN, Math.trunc(value)));
}

export function clampRangeMetres(metres: number): number {
  if (!Number.isFinite(metres)) return MIN_VRM_EBL_RANGE_M;
  return Math.min(MAX_VRM_EBL_RANGE_M, Math.max(MIN_VRM_EBL_RANGE_M, metres));
}

function validPoint(point: LngLat): boolean {
  return (
    Number.isFinite(point.longitude) &&
    Number.isFinite(point.latitude) &&
    point.latitude >= -90 &&
    point.latitude <= 90
  );
}

/** Spherical direct geodesic: the point `distanceMetres` away at initial true bearing. */
export function destinationPoint(
  origin: LngLat,
  bearingDeg: number,
  distanceMetres: number,
): LngLat {
  if (
    !validPoint(origin) ||
    !Number.isFinite(bearingDeg) ||
    !Number.isFinite(distanceMetres) ||
    distanceMetres < 0
  ) {
    return { longitude: Number.NaN, latitude: Number.NaN };
  }
  const angular = distanceMetres / EARTH_MEAN_RADIUS_M;
  const theta = toRadians(wrapBearingDeg(bearingDeg));
  const phi1 = toRadians(origin.latitude);
  const lambda1 = toRadians(origin.longitude);
  const sinPhi2 =
    Math.sin(phi1) * Math.cos(angular) + Math.cos(phi1) * Math.sin(angular) * Math.cos(theta);
  const phi2 = Math.asin(Math.min(1, Math.max(-1, sinPhi2)));
  const y = Math.sin(theta) * Math.sin(angular) * Math.cos(phi1);
  const x = Math.cos(angular) - Math.sin(phi1) * sinPhi2;
  const lambda2 = lambda1 + Math.atan2(y, x);
  return {
    longitude: normaliseLongitude((lambda2 * 180) / Math.PI),
    latitude: (phi2 * 180) / Math.PI,
  };
}

/** Closed ring coordinates around an anchor at every 5° (segments + 1 points). */
export function ringVertices(
  anchor: LngLat,
  rangeMetres: number,
  segments: number = VRM_EBL_RING_SEGMENTS,
): LngLat[] {
  const count =
    Number.isFinite(segments) && segments >= 3 ? Math.floor(segments) : VRM_EBL_RING_SEGMENTS;
  const range = clampRangeMetres(rangeMetres);
  const vertices: LngLat[] = [];
  for (let index = 0; index <= count; index += 1) {
    const bearing = (360 * index) / count;
    vertices.push(destinationPoint(anchor, bearing, range));
  }
  return vertices;
}

/** The EBL line endpoint (anchor + bearing × range). */
export function bearingEndpoint(instance: VrmEblInstance): LngLat {
  return destinationPoint(instance.anchor, instance.bearingDeg, instance.rangeMetres);
}

/** The range handle: 90° abaft the bearing line on the ring (distinct from the EBL endpoint). */
export function rangeHandlePoint(instance: VrmEblInstance): LngLat {
  return destinationPoint(
    instance.anchor,
    wrapBearingDeg(instance.bearingDeg + 90),
    instance.rangeMetres,
  );
}

/** The bearing handle: the EBL endpoint on the ring. */
export function bearingHandlePoint(instance: VrmEblInstance): LngLat {
  return bearingEndpoint(instance);
}

/** One point on the map for a handle kind. */
export function handlePoint(instance: VrmEblInstance, kind: VrmEblHandleKind): LngLat {
  if (kind === "anchor") return instance.anchor;
  if (kind === "range") return rangeHandlePoint(instance);
  return bearingHandlePoint(instance);
}

/** A clean state for a given cap (clamped 1..=8). */
export function createVrmEblState(maxCount: number): VrmEblState {
  return {
    instances: [],
    activeId: null,
    placementArmed: false,
    nextId: 1,
    nextOrdinal: 1,
    maxCount: clampVrmEblMaxCount(maxCount),
  };
}

export const EMPTY_VRM_EBL_STATE: VrmEblState = createVrmEblState(VRM_EBL_MAX_COUNT_DEFAULT);

export function vrmEblAtCap(state: VrmEblState): boolean {
  return state.instances.length >= state.maxCount;
}

export function vrmEblMenuState(state: VrmEblState): VrmEblMenuState {
  return {
    armed: state.placementArmed,
    atCap: vrmEblAtCap(state),
    hasInstances: state.instances.length > 0,
    count: state.instances.length,
    maxCount: state.maxCount,
    instances: state.instances.map((instance) => ({
      id: instance.id,
      ordinal: instance.ordinal,
    })),
  };
}

/** Arms placement; refuses when the cap is already reached (the menu disables the command too). */
export function armVrmEblPlacement(state: VrmEblState): VrmEblState {
  if (vrmEblAtCap(state) || state.placementArmed) return state;
  return { ...state, placementArmed: true };
}

export function disarmVrmEblPlacement(state: VrmEblState): VrmEblState {
  return state.placementArmed ? { ...state, placementArmed: false } : state;
}

/** Creates one instance at `anchor` (defaults 1.000 nm / 000.0°T), disarming placement. */
export function createVrmEblInstance(
  state: VrmEblState,
  anchor: LngLat,
  options: { readonly rangeMetres?: number; readonly bearingDeg?: number } = {},
): VrmEblState {
  if (vrmEblAtCap(state) || !validPoint(anchor)) {
    return state.placementArmed ? { ...state, placementArmed: false } : state;
  }
  const id = `v${state.nextId}`;
  const instance: VrmEblInstance = {
    id,
    ordinal: state.nextOrdinal,
    anchor: { longitude: anchor.longitude, latitude: anchor.latitude },
    rangeMetres: clampRangeMetres(options.rangeMetres ?? DEFAULT_VRM_EBL_RANGE_M),
    bearingDeg: wrapBearingDeg(options.bearingDeg ?? DEFAULT_VRM_EBL_BEARING_DEG),
  };
  return {
    ...state,
    instances: [...state.instances, instance],
    activeId: id,
    placementArmed: false,
    nextId: state.nextId + 1,
    nextOrdinal: state.nextOrdinal + 1,
  };
}

function patchInstance(instance: VrmEblInstance, patch: VrmEblPatch): VrmEblInstance {
  const anchor =
    patch.anchor !== undefined && validPoint(patch.anchor)
      ? { longitude: patch.anchor.longitude, latitude: patch.anchor.latitude }
      : instance.anchor;
  const rangeMetres =
    patch.rangeMetres !== undefined ? clampRangeMetres(patch.rangeMetres) : instance.rangeMetres;
  const bearingDeg =
    patch.bearingDeg !== undefined && Number.isFinite(patch.bearingDeg)
      ? wrapBearingDeg(patch.bearingDeg)
      : instance.bearingDeg;
  if (
    anchor.longitude === instance.anchor.longitude &&
    anchor.latitude === instance.anchor.latitude &&
    rangeMetres === instance.rangeMetres &&
    bearingDeg === instance.bearingDeg
  ) {
    return instance;
  }
  return { ...instance, anchor, rangeMetres, bearingDeg };
}

/** Applies a patch to one instance; returns the same state when the patch changes nothing. */
export function updateVrmEblInstance(
  state: VrmEblState,
  id: string,
  patch: VrmEblPatch,
): VrmEblState {
  let changed = false;
  const instances = state.instances.map((instance) => {
    if (instance.id !== id) return instance;
    const next = patchInstance(instance, patch);
    if (next !== instance) changed = true;
    return next;
  });
  return changed ? { ...state, instances } : state;
}

/** The effective state with a live (uncommitted) patch applied — used while dragging. */
export function withVrmEblPatch(
  state: VrmEblState,
  id: string | null,
  patch: VrmEblPatch | null,
): VrmEblState {
  if (id === null || patch === null) return state;
  return updateVrmEblInstance(state, id, patch);
}

/** Focuses one existing instance (null clears; an unknown id is ignored). */
export function setActiveVrmEbl(state: VrmEblState, id: string | null): VrmEblState {
  if (id !== null && !state.instances.some((instance) => instance.id === id)) return state;
  if (state.activeId === id) return state;
  return { ...state, activeId: id };
}

/** Closes one instance; the next-most-recent survivor becomes active. */
export function closeVrmEblInstance(state: VrmEblState, id: string): VrmEblState {
  const remaining = state.instances.filter((instance) => instance.id !== id);
  if (remaining.length === state.instances.length) return state;
  let activeId = state.activeId;
  if (activeId === id) {
    activeId =
      remaining.reduce<VrmEblInstance | null>(
        (best, instance) => (best === null || instance.ordinal > best.ordinal ? instance : best),
        null,
      )?.id ?? null;
  }
  return { ...state, instances: remaining, activeId };
}

/** Empties every instance and disarms placement (counters stay monotonic for the session). */
export function clearVrmEblInstances(state: VrmEblState): VrmEblState {
  if (state.instances.length === 0 && !state.placementArmed) return state;
  return { ...state, instances: [], activeId: null, placementArmed: false };
}

/**
 * Applies a cap change: clamps the max and evicts the NEWEST instances first until the surviving
 * count fits.  Returns the same state when nothing moves (so the provider effect can skip).
 */
export function enforceVrmEblMaxCount(state: VrmEblState, maxCount: number): VrmEblState {
  const capped = clampVrmEblMaxCount(maxCount);
  const keep = new Set(
    [...state.instances]
      .sort((a, b) => a.ordinal - b.ordinal)
      .slice(0, capped)
      .map((instance) => instance.id),
  );
  const instances = state.instances.filter((instance) => keep.has(instance.id));
  const evicted = instances.length !== state.instances.length;
  if (!evicted && capped === state.maxCount) return state;
  let activeId = state.activeId;
  if (activeId !== null && !keep.has(activeId)) {
    activeId =
      instances.reduce<VrmEblInstance | null>(
        (best, instance) => (best === null || instance.ordinal > best.ordinal ? instance : best),
        null,
      )?.id ?? null;
  }
  return {
    ...state,
    instances: evicted ? instances : state.instances,
    activeId,
    maxCount: capped,
    placementArmed: capped > instances.length ? state.placementArmed : false,
  };
}

/** The panel title / pill label: `VRM/EBL <ordinal>` (ordinals are stable and non-reused). */
export function vrmEblLabel(instance: Pick<VrmEblInstance, "ordinal">): string {
  return `VRM/EBL ${instance.ordinal}`;
}

/** One instance's two LED readouts in the operator's distance unit. */
export function vrmEblReadout(instance: VrmEblInstance, unit: DistanceUnit): VrmEblReadout {
  return {
    rangeText: formatMeasureDistance(instance.rangeMetres, unit),
    bearingText: formatBearingTrue(instance.bearingDeg),
  };
}

function lineFeature(
  kind: VrmEblFeatureKind,
  instanceId: string,
  active: boolean,
  vertices: ReadonlyArray<LngLat>,
): VrmEblFeature {
  return {
    type: "Feature",
    properties: { kind, instanceId, active },
    geometry: {
      type: "LineString",
      coordinates: vertices.map((point) => [point.longitude, point.latitude] as const),
    },
  };
}

function pointFeature(
  kind: VrmEblFeatureKind,
  instanceId: string,
  active: boolean,
  point: LngLat,
): VrmEblFeature {
  return {
    type: "Feature",
    properties: { kind, instanceId, active },
    geometry: { type: "Point", coordinates: [point.longitude, point.latitude] as const },
  };
}

/** One FeatureCollection for the VRM/EBL source: ring + bearing line + anchor per instance. */
export function vrmEblFeatureCollection(state: VrmEblState): VrmEblFeatureCollection {
  const features: VrmEblFeature[] = [];
  for (const instance of state.instances) {
    const active = instance.id === state.activeId;
    features.push(
      lineFeature("ring", instance.id, active, ringVertices(instance.anchor, instance.rangeMetres)),
    );
    features.push(
      lineFeature("bearing", instance.id, active, [instance.anchor, bearingEndpoint(instance)]),
    );
    features.push(pointFeature("anchor", instance.id, active, instance.anchor));
  }
  return { type: "FeatureCollection", features };
}

/** True for any tool-overlay source the display plan must ignore when measuring the live style. */
export function isToolOverlaySourceId(id: string): boolean {
  return id === MEASUREMENT_SOURCE_ID || id === VRM_EBL_SOURCE_ID || id === VOYAGE_SOURCE_ID;
}

/** Re-exported so a gate can assert destinationPoint ↔ haversine/bearing round-trips. */
export { haversineMetres, initialTrueBearingDeg, wrapBearingDeg };



