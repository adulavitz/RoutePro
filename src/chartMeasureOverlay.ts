/**
 * chartMeasureOverlay.ts — the MapLibre adapter and interaction controller for the measurement
 * tools (Range & Bearing Line, Polyline Measure).
 *
 * Why this is an overlay outside the display plan: a measurement is chart-surface **chrome**, not
 * S-52 chart content.  Keeping it out of `buildChartStyle`/`DisplayPlan` means a click never
 * rebuilds the style, the brightness dimmer never touches the drawn lines (they stay legible like
 * the HUD capsule), and `readAppliedDisplay` explicitly ignores `MEASUREMENT_SOURCE_ID` so the
 * plan's measured source list stays stable.  A `style.load` handler re-installs the layers with
 * the fresh scheme palette and re-pushes the current GeoJSON, because `setStyle` wipes every
 * imperatively added source and layer.
 *
 * The source and layer paint read the scheme's `--chart-*` tokens through `getPalette()` and
 * `haloFor(palette)` — zero new tokens: `--chart-text` ink, the scheme halo as a wide casing, and
 * `--chart-hud-surface` for the vertex discs (Day white plate + black ring, Dusk/Night dark plate
 * + light ring).  No raw colour literal exists in this file.
 *
 * Interaction rules: the tool stays armed after a finish (a short trailing-click guard swallows the
 * second click of a double-click), `Escape` steps previewing → armed → idle without stealing
 * Escape from a modal, menu, popover or the open setup drawer, `Enter` finishes a polyline,
 * left-drag pans (never drops a vertex), right-drag still rotates, and the crosshair is MapLibre's
 * own `.maplibregl-crosshair` class on the map container.
 */
import type {
  FilterSpecification,
  GeoJSONSource,
  LayerSpecification,
  Map as MapLibreMap,
  MapMouseEvent,
  SourceSpecification,
} from "maplibre-gl";

import { haloFor, type ChartPalette } from "./chartPalette";
import { acquireMapChrome, releaseMapChrome } from "./chartPointerChrome";
import { isActivatableTarget, isEditableTarget } from "./domTargets";
import {
  EMPTY_MEASURE_STATE,
  MEASUREMENT_SOURCE_ID,
  MEASURE_CLICK_DUPLICATE_TOLERANCE_PX,
  MEASURE_FINISH_CLICK_GUARD_MS,
  draftReadout,
  isMeasureActive,
  labelAnchor,
  measureFeatureCollection,
  measureSummary,
  reduceMeasureState,
  type LngLat,
  type MeasureState,
  type MeasureSummary,
  type MeasureTool,
} from "./chartMeasure";
import { describeThrowable, logDebug, logWarn } from "./logging";
import type { DistanceUnit } from "./types";

/** The measurement layers, bottom → top (the gate pins this list). */
export const MEASURE_LAYER_IDS = [
  "measure-line-casing",
  "measure-line",
  "measure-line-preview",
  "measure-vertex",
  "measure-cursor",
] as const;

/** A pan drag longer than this suppresses the trailing click (same 4 px convention as the menu). */
export const MEASURE_CLICK_DRAG_TOLERANCE_PX = 4;

/** A floating tag sits this far down-right of its projected anchor before viewport clamping. */
export const MEASURE_TAG_OFFSET_PX = 12;

/** Fallback inset when the frame does not expose `--space-2` (it always does in the app). */
export const MEASURE_TAG_MARGIN_PX = 8;

/** Overlays that own Escape while they are open — measurement never steals the key from them. */
export const OTHER_OVERLAY_ESCAPE_SELECTOR =
  ".ui-modal-backdrop, .ui-context-menu, .ui-popover, .context-drawer--open, .chart-inspect";

/** What the measurement ladder claims Escape against (a VRM/EBL panel owns its own focus Escape). */
export const ESCAPE_CLAIMING_SELECTOR = `${OTHER_OVERLAY_ESCAPE_SELECTOR}, .vrm-ebl__panel`;

/** The draft tag's writable elements (the view owns the DOM, the controller writes through refs). */
export interface MeasureTagElements {
  readonly root: HTMLElement;
  readonly range: HTMLElement;
  readonly bearing: HTMLElement;
  readonly total: HTMLElement;
}

export interface MeasureOverlayOptions {
  readonly map: MapLibreMap;
  readonly getUnit: () => DistanceUnit;
  readonly getPalette: () => ChartPalette;
  readonly getFrame: () => HTMLElement | null;
  readonly getDraftTag: () => MeasureTagElements | null;
  readonly getCompletedTag: (id: string) => HTMLElement | null;
  readonly onSummary: (summary: MeasureSummary) => void;
}

export interface MeasureOverlay {
  /** Arms a tool (switching tools cancels only the old draft; completed measurements stay). */
  start(tool: MeasureTool): void;
  /** Empties the draft and every completed measurement and exits to idle. */
  clear(): void;
  /** One Escape step: previewing → armed → idle. */
  cancel(): void;
  /** Finishes an active polyline draft (no-op unless previewing with at least one leg). */
  finish(): void;
  /**
   * The shared removal path: a completed measurement's id (the tag's `×`) or `null` for the active
   * draft (the scratchpad's `×`), leaving the other measurements and the tool state intact.
   */
  remove(id: string | null): void;
  /** Drops any draft and exits to idle (completed measurements stay) — the mutual-exclusion exit. */
  disarm(): void;
  /** Re-reads the unit and re-renders the tags (called after a React summary/unit change). */
  refresh(): void;
  /** Removes listeners, restores the cursor / double-click zoom, leaves the map usable. */
  dispose(): void;
  /** True while a tool is armed or previewing — the view skips click-to-inspect. */
  isConsumingClicks(): boolean;
  getSummary(): MeasureSummary;
}

function measureSourceSpec(): SourceSpecification {
  return {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] },
  } as SourceSpecification;
}

/** The five layers, painted from the scheme's existing chart-chrome tokens (no raw colour). */
export function measureLayers(palette: ChartPalette): LayerSpecification[] {
  const halo = haloFor(palette);
  const anyLine: FilterSpecification = [
    "any",
    ["==", ["get", "kind"], "completed"],
    ["==", ["get", "kind"], "draft"],
    ["==", ["get", "kind"], "preview"],
  ] as FilterSpecification;
  const solidLine: FilterSpecification = [
    "any",
    ["==", ["get", "kind"], "completed"],
    ["==", ["get", "kind"], "draft"],
  ] as FilterSpecification;
  return [
    {
      id: "measure-line-casing",
      type: "line",
      source: MEASUREMENT_SOURCE_ID,
      filter: anyLine,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": halo, "line-width": 6, "line-opacity": 0.85 },
    },
    {
      id: "measure-line",
      type: "line",
      source: MEASUREMENT_SOURCE_ID,
      filter: solidLine,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": palette.text, "line-width": 2.2, "line-opacity": 0.95 },
    },
    {
      id: "measure-line-preview",
      type: "line",
      source: MEASUREMENT_SOURCE_ID,
      filter: ["==", ["get", "kind"], "preview"] as FilterSpecification,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": palette.text,
        "line-width": 2,
        "line-opacity": 0.8,
        "line-dasharray": [2, 2],
      },
    },
    {
      id: "measure-vertex",
      type: "circle",
      source: MEASUREMENT_SOURCE_ID,
      filter: ["==", ["get", "kind"], "vertex"] as FilterSpecification,
      paint: {
        "circle-color": palette.hudSurface,
        "circle-radius": 4,
        "circle-stroke-color": palette.text,
        "circle-stroke-width": 2,
      },
    },
    {
      id: "measure-cursor",
      type: "circle",
      source: MEASUREMENT_SOURCE_ID,
      filter: ["==", ["get", "kind"], "cursor"] as FilterSpecification,
      paint: {
        "circle-color": palette.text,
        "circle-radius": 2.5,
        "circle-stroke-color": palette.hudSurface,
        "circle-stroke-width": 1.5,
      },
    },
  ];
}

function cssPx(element: Element, property: string): number {
  const raw = getComputedStyle(element).getPropertyValue(property);
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) && value >= 0 ? value : MEASURE_TAG_MARGIN_PX;
}

/** The measurement overlay controller: one instance per live map (created beside the map). */
export function createMeasureOverlay(options: MeasureOverlayOptions): MeasureOverlay {
  const { map, getUnit, getPalette, getFrame, getDraftTag, getCompletedTag, onSummary } = options;
  let state: MeasureState = EMPTY_MEASURE_STATE;
  let publishedKey = "";
  let renderFrame = 0;
  let tagFrame = 0;
  let leftDown: { readonly x: number; readonly y: number; dragged: boolean } | null = null;
  let suppressClickUntil = 0;

  function publish(): void {
    const summary = measureSummary(state);
    const draftKey = summary.draft
      ? `${summary.draft.vertexCount}:${summary.draft.legs.length}:${summary.draft.totalMetres.toFixed(3)}`
      : "";
    const key = `${summary.active ? 1 : 0}|${summary.tool ?? ""}|${summary.hasDraft ? 1 : 0}|${
      summary.canFinish ? 1 : 0
    }|${draftKey}|${summary.completed
      .map((measurement) => measurement.id)
      .join(",")}`;
    if (key === publishedKey) return;
    publishedKey = key;
    onSummary(summary);
  }

  function syncInteractionState(): void {
    if (isMeasureActive(state)) {
      acquireMapChrome(map, "measure");
      return;
    }
    releaseMapChrome(map, "measure");
  }

  function installLayers(): boolean {
    if (!map.isStyleLoaded()) return false;
    const sourceReady = Boolean(map.getSource(MEASUREMENT_SOURCE_ID));
    // The common path (a pointer frame after the first install) must not re-read every
    // `--chart-*` token: only build the layer specs when the style is missing our chrome.
    if (sourceReady && MEASURE_LAYER_IDS.every((id) => map.getLayer(id))) return true;
    if (!sourceReady) {
      map.addSource(MEASUREMENT_SOURCE_ID, measureSourceSpec());
    }
    for (const layer of measureLayers(getPalette())) {
      if (!map.getLayer(layer.id)) map.addLayer(layer);
    }
    return true;
  }

  function pushData(): void {
    if (!installLayers()) return;
    const source = map.getSource(MEASUREMENT_SOURCE_ID) as GeoJSONSource | undefined;
    if (!source) return;
    const collection = measureFeatureCollection(state);
    void source
      .setData(
        collection as unknown as Parameters<GeoJSONSource["setData"]>[0],
      )
      .catch((err: unknown) => {
        logWarn(`[measure] could not update the measurement geometry: ${describeThrowable(err)}`);
      });
  }

  function positionTag(
    tag: HTMLElement,
    anchor: LngLat,
    frame: HTMLElement,
    offset: number,
  ): void {
    if (!Number.isFinite(anchor.longitude) || !Number.isFinite(anchor.latitude)) return;
    const point = map.project([anchor.longitude, anchor.latitude]);
    const frameRect = frame.getBoundingClientRect();
    const width = tag.offsetWidth;
    const height = tag.offsetHeight;
    const margin = cssPx(frame, "--space-2");
    const maxX = Math.max(margin, frameRect.width - width - margin);
    const maxY = Math.max(margin, frameRect.height - height - margin);
    const x = Math.min(maxX, Math.max(margin, point.x + offset));
    const y = Math.min(maxY, Math.max(margin, point.y + offset));
    tag.style.setProperty("--chart-measure-x", `${Math.round(x)}px`);
    tag.style.setProperty("--chart-measure-y", `${Math.round(y)}px`);
    tag.dataset.positioned = "true";
  }

  function renderTags(): void {
    const frame = getFrame();
    const draft = getDraftTag();
    if (draft) {
      const readout = draftReadout(state, getUnit());
      draft.range.textContent = readout.rangeText;
      draft.bearing.textContent = readout.bearingText;
      draft.total.textContent = readout.totalText;
      const anchor = state.preview ?? state.vertices[state.vertices.length - 1] ?? null;
      if (frame && readout.visible && anchor !== null) {
        positionTag(draft.root, anchor, frame, MEASURE_TAG_OFFSET_PX);
        draft.root.dataset.visible = "true";
      } else {
        draft.root.dataset.visible = "false";
        delete draft.root.dataset.positioned;
      }
    }
    if (!frame) return;
    for (const measurement of state.completed) {
      const tag = getCompletedTag(measurement.id);
      if (!tag) continue;
      positionTag(tag, labelAnchor(measurement), frame, MEASURE_TAG_OFFSET_PX);
      tag.dataset.visible = "true";
    }
  }

  function renderAll(): void {
    pushData();
    renderTags();
  }

  function scheduleRender(): void {
    if (renderFrame !== 0) return;
    renderFrame = requestAnimationFrame(() => {
      renderFrame = 0;
      renderAll();
    });
  }

  function scheduleTags(): void {
    if (tagFrame !== 0) return;
    tagFrame = requestAnimationFrame(() => {
      tagFrame = 0;
      renderTags();
    });
  }

  function setState(next: MeasureState): void {
    if (next === state) return;
    state = next;
    publish();
    scheduleRender();
  }

  const onMouseDown = (event: MapMouseEvent): void => {
    if (!isMeasureActive(state) || event.originalEvent.button !== 0) return;
    leftDown = { x: event.point.x, y: event.point.y, dragged: false };
  };

  const onMouseMove = (event: MapMouseEvent): void => {
    if (leftDown && (event.originalEvent.buttons & 1) !== 0) {
      if (
        Math.hypot(event.point.x - leftDown.x, event.point.y - leftDown.y) >
        MEASURE_CLICK_DRAG_TOLERANCE_PX
      ) {
        leftDown.dragged = true;
      }
    }
    if (!isMeasureActive(state)) return;
    const point: LngLat = { longitude: event.lngLat.lng, latitude: event.lngLat.lat };
    const next = reduceMeasureState(state, { type: "pointer", point });
    if (next === state) return;
    state = next;
    scheduleRender();
  };

  const onMouseOut = (): void => {
    if (!isMeasureActive(state)) return;
    const next = reduceMeasureState(state, { type: "pointer", point: null });
    if (next === state) return;
    state = next;
    scheduleRender();
  };

  const onClickMeasure = (event: MapMouseEvent): void => {
    if (!isMeasureActive(state)) return;
    const down = leftDown;
    leftDown = null;
    if (down?.dragged) return;
    // The second/third click of a double-click never places a vertex or starts an anchor.
    if (event.originalEvent.detail > 1) return;
    if (performance.now() < suppressClickUntil) return;
    // Pointer-scale duplicate guard: a click within a few screen pixels of the last vertex is the
    // same click, whatever the zoom's metres-per-pixel is.
    if (state.phase === "previewing" && state.vertices.length > 0) {
      const lastVertex = state.vertices[state.vertices.length - 1];
      const lastPixel = map.project([lastVertex.longitude, lastVertex.latitude]);
      if (
        Math.hypot(lastPixel.x - event.point.x, lastPixel.y - event.point.y) <
        MEASURE_CLICK_DUPLICATE_TOLERANCE_PX
      ) {
        return;
      }
    }
    const point: LngLat = { longitude: event.lngLat.lng, latitude: event.lngLat.lat };
    const before = state;
    const next = reduceMeasureState(state, { type: "click", point });
    if (next === state) return;
    state = next;
    const finished = before.phase === "previewing" && next.phase === "armed";
    if (finished) {
      suppressClickUntil = performance.now() + MEASURE_FINISH_CLICK_GUARD_MS;
      logDebug(
        `[measure] completed ${next.tool ?? ""} measurement (${next.completed.length} total)`,
      );
    }
    publish();
    scheduleRender();
  };

  /** Commits the active polyline draft once it has a leg (Enter / double-click / Finish). */
  function completePolyline(): void {
    const next = reduceMeasureState(state, { type: "finish" });
    if (next === state) return;
    state = next;
    leftDown = null;
    suppressClickUntil = performance.now() + MEASURE_FINISH_CLICK_GUARD_MS;
    logDebug(`[measure] completed polyline measurement (${next.completed.length} total)`);
    publish();
    scheduleRender();
  }

  const onDblClick = (): void => {
    if (!isMeasureActive(state) || state.tool !== "polyline" || state.phase !== "previewing") {
      return;
    }
    completePolyline();
  };

  const onStyleLoad = (): void => {
    if (!isMeasureActive(state) && state.completed.length === 0) return;
    installLayers();
    scheduleRender();
  };

  const onMove = (): void => {
    if (isMeasureActive(state) || state.completed.length > 0) scheduleTags();
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (state.phase === "idle" || event.defaultPrevented || event.repeat) return;
    if (event.key !== "Escape" && event.key !== "Enter") return;
    if (document.querySelector(ESCAPE_CLAIMING_SELECTOR) !== null) return;
    if (event.key === "Escape") {
      if (isEditableTarget(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      const next = reduceMeasureState(state, { type: "cancel" });
      if (next === state) return;
      state = next;
      leftDown = null;
      syncInteractionState();
      publish();
      scheduleRender();
      return;
    }
    if (isActivatableTarget(event.target)) return;
    if (state.tool !== "polyline" || state.phase !== "previewing") return;
    if (state.vertices.length < 2) return;
    event.preventDefault();
    event.stopPropagation();
    completePolyline();
  };

  map.on("mousedown", onMouseDown);
  map.on("mousemove", onMouseMove);
  map.on("mouseout", onMouseOut);
  map.on("click", onClickMeasure);
  map.on("dblclick", onDblClick);
  map.on("style.load", onStyleLoad);
  map.on("move", onMove);
  map.on("resize", onMove);
  window.addEventListener("keydown", onKeyDown);

  return {
    start(tool: MeasureTool): void {
      state = reduceMeasureState(state, { type: "start", tool });
      leftDown = null;
      suppressClickUntil = 0;
      syncInteractionState();
      publish();
      logDebug(`[measure] ${tool} armed`);
      scheduleRender();
    },
    clear(): void {
      const next = reduceMeasureState(state, { type: "clear" });
      leftDown = null;
      if (next !== state) {
        state = next;
        syncInteractionState();
        publish();
        logDebug("[measure] cleared");
      }
      scheduleRender();
    },
    cancel(): void {
      setState(reduceMeasureState(state, { type: "cancel" }));
      syncInteractionState();
    },
    disarm(): void {
      let next = reduceMeasureState(state, { type: "cancel" });
      if (next.phase !== "idle") next = reduceMeasureState(next, { type: "cancel" });
      leftDown = null;
      if (next !== state) {
        state = next;
        syncInteractionState();
        publish();
      }
      scheduleRender();
    },
    finish(): void {
      completePolyline();
    },
    remove(id: string | null): void {
      const next = reduceMeasureState(state, { type: "remove", id });
      if (next === state) return;
      state = next;
      leftDown = null;
      logDebug(
        id === null ? "[measure] removed active draft" : `[measure] removed measurement ${id}`,
      );
      publish();
      scheduleRender();
    },
    refresh(): void {
      publish();
      scheduleRender();
    },
    dispose(): void {
      if (renderFrame !== 0) cancelAnimationFrame(renderFrame);
      if (tagFrame !== 0) cancelAnimationFrame(tagFrame);
      renderFrame = 0;
      tagFrame = 0;
      map.off("mousedown", onMouseDown);
      map.off("mousemove", onMouseMove);
      map.off("mouseout", onMouseOut);
      map.off("click", onClickMeasure);
      map.off("dblclick", onDblClick);
      map.off("style.load", onStyleLoad);
      map.off("move", onMove);
      map.off("resize", onMove);
      window.removeEventListener("keydown", onKeyDown);
      state = EMPTY_MEASURE_STATE;
      releaseMapChrome(map, "measure");
      const draft = getDraftTag();
      if (draft) {
        draft.root.dataset.visible = "false";
        delete draft.root.dataset.positioned;
      }
    },
    isConsumingClicks(): boolean {
      return isMeasureActive(state);
    },
    getSummary(): MeasureSummary {
      return measureSummary(state);
    },
  };
}



