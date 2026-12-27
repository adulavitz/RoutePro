/**
 * vrmEblOverlay.ts — MapLibre adapter and pointer/keyboard controller for the Combined VRM/EBL
 * tool (Slice 2).
 *
 * Chrome outside the display plan, exactly like `chartMeasureOverlay.ts`: one GeoJSON source
 * (`routepro-vrm-ebl`) and four layers painted from existing chart-chrome tokens (`--chart-text`,
 * `haloFor(palette)` casing, `--chart-hud-surface` anchor discs; active instance emphasised by a
 * paint expression on the feature's `active` flag — no rebuild).  `style.load` re-installs with the
 * fresh palette and re-pushes the current geometry; `readAppliedDisplay` ignores the source through
 * `isToolOverlaySourceId`.
 *
 * Dragging uses DOM handles and floating panels with pointer capture (never a feature query), so
 * `ChartView.tsx` keeps its single `queryRenderedFeatures` call.  Live drag state is held here and
 * rendered through one rAF (features + LED readout DOM + handle/panel positions); the provider is
 * updated once on pointer-up.  `Escape` cancels a drag, disarms placement, or returns focus from a
 * focused readout panel to the map — never stealing Escape from a modal, menu, popover, drawer or
 * the feature inspector.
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
import { OTHER_OVERLAY_ESCAPE_SELECTOR } from "./chartMeasureOverlay";
import { acquireMapChrome, releaseMapChrome } from "./chartPointerChrome";
import { isActivatableTarget } from "./domTargets";
import { describeThrowable, logDebug, logWarn } from "./logging";
import type { DistanceUnit } from "./types";
import type { LngLat } from "./chartMeasure";
import {
  VRM_EBL_LAYER_IDS,
  VRM_EBL_SOURCE_ID,
  clampRangeMetres,
  handlePoint,
  initialTrueBearingDeg,
  haversineMetres,
  vrmEblFeatureCollection,
  vrmEblReadout,
  withVrmEblPatch,
  wrapBearingDeg,
  type VrmEblHandleKind,
  type VrmEblPatch,
  type VrmEblState,
} from "./vrmEbl";

/** Pan drag tolerance for placement clicks (same 4 px convention as the measurement tool). */
export const VRM_EBL_CLICK_DRAG_TOLERANCE_PX = 4;

/** A double-click's trailing click after placement never falls through to inspect. */
export const VRM_EBL_PLACEMENT_CLICK_GUARD_MS = 500;

/** Fallback inset/gap when the frame does not expose `--space-2`. */
export const VRM_EBL_PANEL_MARGIN_PX = 8;

/** Structural pointer-start shape — a React.PointerEvent satisfies it, no React import here. */
export interface VrmEblPointerStart {
  readonly pointerId: number;
  readonly clientX: number;
  readonly clientY: number;
  readonly target: EventTarget | null;
  preventDefault(): void;
  stopPropagation(): void;
  readonly currentTarget: EventTarget & Element;
}

export interface VrmEblOverlayOptions {
  readonly map: MapLibreMap;
  readonly getPalette: () => ChartPalette;
  readonly getFrame: () => HTMLElement | null;
  readonly getState: () => VrmEblState;
  readonly getUnit: () => DistanceUnit;
  readonly onCreate: (anchor: LngLat) => void;
  readonly onUpdate: (id: string, patch: VrmEblPatch) => void;
  readonly onFocus: (id: string) => void;
  readonly onDisarm: () => void;
}

export interface VrmEblOverlay {
  /** Re-reads state/unit and re-renders (called after a provider state or unit change). */
  refresh(): void;
  /** Removes listeners, restores cursor/double-click zoom, clears drags. */
  dispose(): void;
  /** True while placement is armed (or a placement click guard is active). */
  isConsumingClicks(): boolean;
  beginHandleDrag(instanceId: string, kind: VrmEblHandleKind, event: VrmEblPointerStart): void;
  beginPanelDrag(instanceId: string, event: VrmEblPointerStart): void;
}

function vrmEblSourceSpec(): SourceSpecification {
  return {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] },
  } as SourceSpecification;
}

/** The four layers, painted from existing chart-chrome tokens (zero new tokens). */
export function vrmEblLayers(palette: ChartPalette): LayerSpecification[] {
  const halo = haloFor(palette);
  // `boolean` coerces a missing or non-boolean `active` to false, so a focus change can only dim
  // the line (0.55) — never drop it to zero.
  const activeFlag = ["boolean", ["get", "active"], false];
  const lineOpacity = ["case", activeFlag, 0.95, 0.55];
  const anchorOpacity = ["case", activeFlag, 1, 0.7];
  return [
    {
      id: "vrm-ebl-line-casing",
      type: "line",
      source: VRM_EBL_SOURCE_ID,
      filter: [
        "any",
        ["==", ["get", "kind"], "ring"],
        ["==", ["get", "kind"], "bearing"],
      ] as FilterSpecification,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": halo, "line-width": 6, "line-opacity": 0.85 },
    },
    {
      id: "vrm-ebl-ring",
      type: "line",
      source: VRM_EBL_SOURCE_ID,
      filter: ["==", ["get", "kind"], "ring"] as FilterSpecification,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": palette.text,
        "line-width": 1.8,
        "line-opacity": lineOpacity as never,
        "line-dasharray": [6, 3],
      },
    },
    {
      id: "vrm-ebl-bearing",
      type: "line",
      source: VRM_EBL_SOURCE_ID,
      filter: ["==", ["get", "kind"], "bearing"] as FilterSpecification,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": palette.text,
        "line-width": 2.2,
        "line-opacity": lineOpacity as never,
      },
    },
    {
      id: "vrm-ebl-anchor",
      type: "circle",
      source: VRM_EBL_SOURCE_ID,
      filter: ["==", ["get", "kind"], "anchor"] as FilterSpecification,
      paint: {
        "circle-color": palette.hudSurface,
        "circle-radius": 4,
        "circle-stroke-color": palette.text,
        "circle-stroke-width": 2,
        "circle-opacity": anchorOpacity as never,
      },
    },
  ];
}

function cssPx(element: Element, property: string): number {
  const raw = getComputedStyle(element).getPropertyValue(property);
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) && value >= 0 ? value : VRM_EBL_PANEL_MARGIN_PX;
}

interface InstanceOrigin {
  readonly anchor: LngLat;
  readonly rangeMetres: number;
  readonly bearingDeg: number;
}

type DragState =
  | {
      readonly kind: "handle";
      readonly pointerId: number;
      readonly instanceId: string;
      readonly handleKind: VrmEblHandleKind;
      readonly origin: InstanceOrigin;
      readonly captureTarget: Element;
      lastPatch: VrmEblPatch | null;
    }
  | {
      readonly kind: "panel";
      readonly pointerId: number;
      readonly instanceId: string;
      readonly captureTarget: Element;
      readonly startClientX: number;
      readonly startClientY: number;
      readonly startX: number;
      readonly startY: number;
      currentX: number;
      currentY: number;
    };

/** One controller per live map, created beside the map like the measurement overlay. */
export function createVrmEblOverlay(options: VrmEblOverlayOptions): VrmEblOverlay {
  const { map, getPalette, getFrame, getState, getUnit, onCreate, onUpdate, onFocus, onDisarm } =
    options;
  let renderFrame = 0;
  let placementClickGuardUntil = 0;
  let leftDown: { readonly x: number; readonly y: number; dragged: boolean } | null = null;
  let live: { readonly id: string; readonly patch: VrmEblPatch } | null = null;
  let drag: DragState | null = null;
  const panelPositions = new Map<string, { x: number; y: number }>();
  /** True once a style.load has fired; addLayer is legal from then on even while tiles load. */
  let styleReady = false;
  /** Set when an install/data wait was deferred (style not loaded yet) so idle can retry it. */
  let dataPending = false;

  function syncInteractionState(): void {
    if (getState().placementArmed) {
      acquireMapChrome(map, "vrm-ebl");
      return;
    }
    releaseMapChrome(map, "vrm-ebl");
  }

  function layersReady(): boolean {
    try {
      return (
        Boolean(map.getSource(VRM_EBL_SOURCE_ID)) &&
        VRM_EBL_LAYER_IDS.every((id) => Boolean(map.getLayer(id)))
      );
    } catch (err: unknown) {
      logDebug(`[vrm-ebl] layer probe skipped: ${describeThrowable(err)}`);
      return false;
    }
  }

  /**
   * Ensures the source and the four layers exist.  `map.isStyleLoaded()` is deliberately NOT used:
   * MapLibre reports it false while any source/tile is still loading, including inside the
   * `style.load` event, which skipped the re-install after a style rebuild and left the ring/bearing
   * lines missing.  `styleReady` flips on `style.load`; a failed add is caught and retried on idle.
   * If any layer is missing, the whole four-layer group is re-created in paint order — adding only
   * the casing back would put its 6 px halo above the line and hide it.
   */
  function installLayers(): boolean {
    if (!styleReady) {
      // `style.load` can fire before the controller's listener attaches; probe once until loaded.
      if (!map.getStyle()) return false;
      styleReady = true;
    }
    try {
      const sourceReady = Boolean(map.getSource(VRM_EBL_SOURCE_ID));
      if (sourceReady && VRM_EBL_LAYER_IDS.every((id) => Boolean(map.getLayer(id)))) {
        return true;
      }
      if (!sourceReady) map.addSource(VRM_EBL_SOURCE_ID, vrmEblSourceSpec());
      for (const id of [...VRM_EBL_LAYER_IDS].reverse()) {
        if (map.getLayer(id)) map.removeLayer(id);
      }
      for (const layer of vrmEblLayers(getPalette())) {
        map.addLayer(layer);
      }
      return true;
    } catch (err: unknown) {
      logDebug(`[vrm-ebl] layer install deferred: ${describeThrowable(err)}`);
      return false;
    }
  }

  function pushData(state: VrmEblState): void {
    if (!installLayers()) {
      dataPending = true;
      return;
    }
    const source = map.getSource(VRM_EBL_SOURCE_ID) as GeoJSONSource | undefined;
    if (!source) {
      dataPending = true;
      return;
    }
    const collection = vrmEblFeatureCollection(state);
    // Never let an empty/stale snapshot clobber the source while the provider still owns instances.
    if (state.instances.length > 0 && collection.features.length === 0) {
      logWarn("[vrm-ebl] refused an empty feature collection while instances exist");
      return;
    }
    dataPending = false;
    void source
      .setData(collection as unknown as Parameters<GeoJSONSource["setData"]>[0])
      .catch((err: unknown) => {
        logWarn(`[vrm-ebl] could not update the overlay geometry: ${describeThrowable(err)}`);
      });
  }

  function renderPanels(state: VrmEblState): void {
    const frame = getFrame();
    if (!frame) return;
    const frameRect = frame.getBoundingClientRect();
    const alive = new Set(state.instances.map((instance) => instance.id));
    for (const id of [...panelPositions.keys()]) {
      if (!alive.has(id)) panelPositions.delete(id);
    }
    const margin = cssPx(frame, "--space-2");
    const gap = cssPx(frame, "--space-2");
    let stackY = margin;
    const panels = frame.querySelectorAll<HTMLElement>("[data-vrm-panel]");
    for (const panel of panels) {
      const id = panel.dataset.vrmPanel ?? "";
      if (!alive.has(id)) continue;
      const width = panel.offsetWidth;
      const height = panel.offsetHeight;
      const stored = panelPositions.get(id);
      let x = stored ? stored.x : frameRect.width - margin - width;
      let y = stored ? stored.y : stackY;
      stackY += height + gap;
      const maxX = Math.max(margin, frameRect.width - width - margin);
      const maxY = Math.max(margin, frameRect.height - height - margin);
      x = Math.min(maxX, Math.max(margin, x));
      y = Math.min(maxY, Math.max(margin, y));
      if (stored) panelPositions.set(id, { x, y });
      panel.style.setProperty("--vrm-ebl-x", `${Math.round(x)}px`);
      panel.style.setProperty("--vrm-ebl-y", `${Math.round(y)}px`);
      panel.dataset.positioned = "true";
    }
  }

  function renderHandles(state: VrmEblState): void {
    const frame = getFrame();
    if (!frame) return;
    const handles = frame.querySelectorAll<HTMLElement>("[data-vrm-handle]");
    for (const handle of handles) {
      const raw = handle.dataset.vrmHandle ?? "";
      const [id, kind] = raw.split(":");
      const instance = state.instances.find((entry) => entry.id === id);
      if (!instance) continue;
      if (kind !== "anchor" && kind !== "range" && kind !== "bearing") continue;
      const point = handlePoint(instance, kind);
      if (!Number.isFinite(point.longitude) || !Number.isFinite(point.latitude)) continue;
      const pixel = map.project([point.longitude, point.latitude]);
      handle.style.setProperty("--vrm-ebl-x", `${Math.round(pixel.x)}px`);
      handle.style.setProperty("--vrm-ebl-y", `${Math.round(pixel.y)}px`);
      handle.dataset.positioned = "true";
    }
  }

  function renderReadouts(state: VrmEblState): void {
    const frame = getFrame();
    if (!frame) return;
    const unit = getUnit();
    for (const instance of state.instances) {
      const readout = vrmEblReadout(instance, unit);
      const range = frame.querySelector<HTMLElement>(`[data-vrm-readout="${instance.id}:range"]`);
      if (range) range.textContent = readout.rangeText;
      const bearing = frame.querySelector<HTMLElement>(
        `[data-vrm-readout="${instance.id}:bearing"]`,
      );
      if (bearing) bearing.textContent = readout.bearingText;
    }
  }

  function renderAll(): void {
    const state = withVrmEblPatch(getState(), live?.id ?? null, live?.patch ?? null);
    pushData(state);
    renderReadouts(state);
    renderHandles(state);
    renderPanels(state);
  }

  function scheduleRender(): void {
    if (renderFrame !== 0) return;
    renderFrame = requestAnimationFrame(() => {
      renderFrame = 0;
      renderAll();
    });
  }

  let layoutFrame = 0;
  let layoutIncludesPanels = false;
  function scheduleLayout(includePanels: boolean): void {
    layoutIncludesPanels = layoutIncludesPanels || includePanels;
    if (layoutFrame !== 0) return;
    layoutFrame = requestAnimationFrame(() => {
      layoutFrame = 0;
      const state = withVrmEblPatch(getState(), live?.id ?? null, live?.patch ?? null);
      renderHandles(state);
      if (layoutIncludesPanels) renderPanels(state);
      layoutIncludesPanels = false;
    });
  }

  function lngLatAtClient(clientX: number, clientY: number): LngLat {
    const rect = map.getCanvas().getBoundingClientRect();
    const point = map.unproject([clientX - rect.left, clientY - rect.top]);
    return { longitude: point.lng, latitude: point.lat };
  }

  function capturePointer(target: Element, pointerId: number): void {
    try {
      target.setPointerCapture(pointerId);
    } catch (err: unknown) {
      logDebug(`[vrm-ebl] pointer capture unavailable: ${describeThrowable(err)}`);
    }
  }

  function releasePointer(target: Element, pointerId: number): void {
    try {
      if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId);
    } catch (err: unknown) {
      logDebug(`[vrm-ebl] pointer release skipped: ${describeThrowable(err)}`);
    }
  }

  let pointerListenersAttached = false;

  const onPointerMoveNative = (event: PointerEvent): void => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (drag.kind === "panel") {
      const frame = getFrame();
      if (!frame) return;
      const frameRect = frame.getBoundingClientRect();
      const panel = frame.querySelector<HTMLElement>(`[data-vrm-panel="${drag.instanceId}"]`);
      const width = panel?.offsetWidth ?? 0;
      const height = panel?.offsetHeight ?? 0;
      const margin = cssPx(frame, "--space-2");
      const maxX = Math.max(margin, frameRect.width - width - margin);
      const maxY = Math.max(margin, frameRect.height - height - margin);
      const x = Math.min(maxX, Math.max(margin, drag.startX + (event.clientX - drag.startClientX)));
      const y = Math.min(maxY, Math.max(margin, drag.startY + (event.clientY - drag.startClientY)));
      drag.currentX = x;
      drag.currentY = y;
      panelPositions.set(drag.instanceId, { x, y });
      if (panel) {
        panel.style.setProperty("--vrm-ebl-x", `${Math.round(x)}px`);
        panel.style.setProperty("--vrm-ebl-y", `${Math.round(y)}px`);
        panel.dataset.positioned = "true";
      }
      return;
    }
    const pointer = lngLatAtClient(event.clientX, event.clientY);
    if (!Number.isFinite(pointer.longitude) || !Number.isFinite(pointer.latitude)) return;
    let patch: VrmEblPatch;
    if (drag.handleKind === "anchor") {
      patch = { anchor: pointer };
    } else if (drag.handleKind === "range") {
      patch = { rangeMetres: clampRangeMetres(haversineMetres(drag.origin.anchor, pointer)) };
    } else {
      const bearing = initialTrueBearingDeg(drag.origin.anchor, pointer);
      if (!Number.isFinite(bearing)) return;
      patch = { bearingDeg: wrapBearingDeg(bearing) };
    }
    drag.lastPatch = patch;
    live = { id: drag.instanceId, patch };
    scheduleRender();
  };

  const onPointerUpNative = (event: PointerEvent): void => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const current = drag;
    releasePointer(current.captureTarget, current.pointerId);
    detachPointerListeners();
    drag = null;
    if (current.kind === "panel") {
      panelPositions.set(current.instanceId, { x: current.currentX, y: current.currentY });
      scheduleRender();
      return;
    }
    const patch = current.lastPatch;
    live = null;
    if (patch !== null) onUpdate(current.instanceId, patch);
    scheduleRender();
  };

  function cancelledPointer(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.pointerId) return;
    cancelDrag();
  }

  function attachPointerListeners(): void {
    if (pointerListenersAttached) return;
    pointerListenersAttached = true;
    window.addEventListener("pointermove", onPointerMoveNative);
    window.addEventListener("pointerup", onPointerUpNative);
    window.addEventListener("pointercancel", cancelledPointer);
  }

  function detachPointerListeners(): void {
    if (!pointerListenersAttached) return;
    pointerListenersAttached = false;
    window.removeEventListener("pointermove", onPointerMoveNative);
    window.removeEventListener("pointerup", onPointerUpNative);
    window.removeEventListener("pointercancel", cancelledPointer);
  }

  function cancelDrag(): void {
    if (!drag) return;
    const current = drag;
    releasePointer(current.captureTarget, current.pointerId);
    detachPointerListeners();
    drag = null;
    live = null;
    if (current.kind === "panel") {
      panelPositions.set(current.instanceId, { x: current.startX, y: current.startY });
    }
    scheduleRender();
  }

  const onMouseDown = (event: MapMouseEvent): void => {
    if (!getState().placementArmed || event.originalEvent.button !== 0) return;
    leftDown = { x: event.point.x, y: event.point.y, dragged: false };
  };

  const onMouseMove = (event: MapMouseEvent): void => {
    if (!leftDown || (event.originalEvent.buttons & 1) === 0) return;
    if (
      Math.hypot(event.point.x - leftDown.x, event.point.y - leftDown.y) >
      VRM_EBL_CLICK_DRAG_TOLERANCE_PX
    ) {
      leftDown.dragged = true;
    }
  };

  const onClick = (event: MapMouseEvent): void => {
    const armed = getState().placementArmed;
    const down = leftDown;
    leftDown = null;
    if (!armed) return;
    if (down?.dragged) return;
    if (event.originalEvent.detail > 1) return;
    if (performance.now() < placementClickGuardUntil) return;
    const anchor: LngLat = { longitude: event.lngLat.lng, latitude: event.lngLat.lat };
    placementClickGuardUntil = performance.now() + VRM_EBL_PLACEMENT_CLICK_GUARD_MS;
    onCreate(anchor);
    logDebug("[vrm-ebl] placed anchor");
    scheduleRender();
  };

  const onStyleLoad = (): void => {
    styleReady = true;
    const state = getState();
    if (!state.placementArmed && state.instances.length === 0) return;
    installLayers();
    scheduleRender();
  };

  const onIdle = (): void => {
    const state = getState();
    if (state.instances.length === 0 && !state.placementArmed) return;
    // Self-heal a deferred install (style was still loading) or a partially missing layer group.
    if (dataPending || !layersReady()) scheduleRender();
  };

  const onWindowFocus = (): void => {
    const state = getState();
    if (state.instances.length === 0 && !state.placementArmed) return;
    scheduleRender();
  };

  const onWindowBlur = (): void => {
    // A window focus loss can swallow pointerup; finish the drag cleanly instead of leaving a live
    // patch (or stuck drag) behind.
    if (drag) cancelDrag();
  };

  const onMove = (): void => {
    if (getState().instances.length > 0) scheduleLayout(false);
  };

  const onResize = (): void => {
    if (getState().instances.length > 0) scheduleLayout(true);
  };

  function focusMap(): void {
    const canvas = map.getCanvas();
    try {
      // A canvas without a tabindex cannot take programmatic focus; -1 makes it focusable without
      // adding a tab stop, so Escape really returns focus to the map from a readout panel.
      if (canvas.tabIndex < 0) canvas.tabIndex = -1;
      canvas.focus({ preventScroll: true });
    } catch (err: unknown) {
      logDebug(`[vrm-ebl] map focus fallback: ${describeThrowable(err)}`);
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    }
  }

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || event.repeat || event.key !== "Escape") return;
    if (document.querySelector(OTHER_OVERLAY_ESCAPE_SELECTOR) !== null) return;
    if (drag) {
      event.preventDefault();
      event.stopPropagation();
      cancelDrag();
      return;
    }
    const state = getState();
    if (state.placementArmed) {
      event.preventDefault();
      event.stopPropagation();
      placementClickGuardUntil = performance.now();
      onDisarm();
      scheduleRender();
      return;
    }
    const target = event.target;
    if (target instanceof Element && target.closest(".vrm-ebl__panel") !== null) {
      event.preventDefault();
      event.stopPropagation();
      focusMap();
    }
  };

  map.on("mousedown", onMouseDown);
  map.on("mousemove", onMouseMove);
  map.on("click", onClick);
  map.on("style.load", onStyleLoad);
  map.on("idle", onIdle);
  map.on("move", onMove);
  map.on("resize", onResize);
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("focus", onWindowFocus);
  window.addEventListener("blur", onWindowBlur);

  return {
    refresh(): void {
      syncInteractionState();
      scheduleRender();
    },
    dispose(): void {
      if (renderFrame !== 0) cancelAnimationFrame(renderFrame);
      if (layoutFrame !== 0) cancelAnimationFrame(layoutFrame);
      renderFrame = 0;
      layoutFrame = 0;
      if (drag) {
        const current = drag;
        releasePointer(current.captureTarget, current.pointerId);
        drag = null;
      }
      detachPointerListeners();
      live = null;
      map.off("mousedown", onMouseDown);
      map.off("mousemove", onMouseMove);
      map.off("click", onClick);
      map.off("style.load", onStyleLoad);
      map.off("idle", onIdle);
      map.off("move", onMove);
      map.off("resize", onResize);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("focus", onWindowFocus);
      window.removeEventListener("blur", onWindowBlur);
      releaseMapChrome(map, "vrm-ebl");
    },
    isConsumingClicks(): boolean {
      return getState().placementArmed || performance.now() < placementClickGuardUntil;
    },
    beginHandleDrag(instanceId: string, kind: VrmEblHandleKind, event: VrmEblPointerStart): void {
      event.preventDefault();
      event.stopPropagation();
      if (drag) return;
      const instance = getState().instances.find((entry) => entry.id === instanceId);
      if (!instance) return;
      onFocus(instanceId);
      const captureTarget = event.currentTarget;
      capturePointer(captureTarget, event.pointerId);
      drag = {
        kind: "handle",
        pointerId: event.pointerId,
        instanceId,
        handleKind: kind,
        origin: {
          anchor: { longitude: instance.anchor.longitude, latitude: instance.anchor.latitude },
          rangeMetres: instance.rangeMetres,
          bearingDeg: instance.bearingDeg,
        },
        captureTarget,
        lastPatch: null,
      };
      live = null;
      attachPointerListeners();
    },
    beginPanelDrag(instanceId: string, event: VrmEblPointerStart): void {
      // A press on the header's close control belongs to that button, never to the drag: capturing
      // the pointer on the header would swallow the click before the Button sees it.
      if (isActivatableTarget(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      if (drag) return;
      const frame = getFrame();
      if (!frame) return;
      const panel =
        event.currentTarget.closest<HTMLElement>("[data-vrm-panel]") ??
        frame.querySelector<HTMLElement>(`[data-vrm-panel="${instanceId}"]`);
      if (!panel) return;
      const frameRect = frame.getBoundingClientRect();
      const panelRect = panel.getBoundingClientRect();
      const startX = panelRect.left - frameRect.left;
      const startY = panelRect.top - frameRect.top;
      panelPositions.set(instanceId, { x: startX, y: startY });
      onFocus(instanceId);
      const captureTarget = event.currentTarget;
      capturePointer(captureTarget, event.pointerId);
      drag = {
        kind: "panel",
        pointerId: event.pointerId,
        instanceId,
        captureTarget,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startX,
        startY,
        currentX: startX,
        currentY: startY,
      };
      attachPointerListeners();
    },
  };
}





