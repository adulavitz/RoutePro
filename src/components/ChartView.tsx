/**
 * ChartView.tsx — the offline chart surface: a MapLibre v6 map over the active PMTiles archive.
 *
 * Wiring facts this file exists to get right (all measured against maplibre-gl 6.22.0):
 *
 *   • **`setWorkerUrl` before any map exists.**  Since v6 the web worker is a real module file, and
 *     under a bundler the URL must be handed to the library explicitly — otherwise "the worker fails
 *     to load, the map never renders".  The `?url` import makes Vite emit the worker as an asset
 *     that resolves the same way in the dev server and under the packaged asset protocol.
 *
 *   • **The protocol is registered before the first tile request** (`chartProtocol.ts`), over IPC —
 *     no custom URI scheme, no sockets, no `http(s)`.
 *
 *   • **The nautical ruler is the chart's own.**  A sibling of the MapLibre container at the
 *     bottom-left of the frame, drawn with tick segments and a 1-2-5 × 10ⁿ nautical length chosen
 *     from `nauticalScaleBar` (`chartTelemetry.ts`).  Its `ResizeObserver` measures the span
 *     between the frame's left edge and the centered HUD capsule (capped to a share of the frame),
 *     and the bar length is written imperatively in the same rAF discipline as the HUD — the bar
 *     length IS the scale.
 *
 *   • **WebGL2 is required.**  v6 throws `GPUInitializationError` when WebGL2 is unavailable (a VM,
 *     a blocked GPU); that is caught here and shown as a sentence instead of a blank canvas.
 *
 *   • **The status strip is the steady telemetry.**  `ChartView` publishes the archive/coverage
 *     facts through `useStatusActions().postChart`, and `AppStatusBar` renders them beside the
 *     warning flags; the live cursor/camera readouts stay on the `.chart-hud` capsule.
 *
 *   • **The MapLibre container is full-bleed.**  `.chart-view__map` fills `.chart-view__map-frame`
 *     edge to edge (no card border, no rounded cutout); notices overlay the frame instead of
 *     sitting in flow, so an appearing warning never resizes the canvas.
 *
 *   • **A tile error is visible.**  MapLibre's `error` event is recorded and painted as a danger
 *     notice; a missing tile is NOT an error (the handler answers an empty buffer), so the banner
 *     means a real failure rather than an empty stretch of ocean.
 *
 *   • **The scheme is applied before the palette is read.**  `applyChartScheme` sets
 *     `data-chart-scheme` on <html> and `readChartPalette()` resolves the `--chart-*` tokens right
 *     after it, so the paint reads the scheme that is actually on screen.  The scheme is persisted
 *     in `AppSettings` and also derives the UI theme (`themeForScheme`: Day → light, Dusk/Night →
 *     dark), so the chrome and the chart move together.  Scheme and brightness changes reach the
 *     live map through `applyStylePaint` (`setPaintProperty` only): `setStyle` is reserved for an
 *     archive change, and calling it here would rebuild the style and re-lay out every symbol on
 *     the first switch.
 */
import {
  Map as MapLibreMap,
  setWorkerUrl,
  type MapLayerMouseEvent,
  type MapMouseEvent,
  type MapOptions,
} from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
// MapLibre's own stylesheet: the canvas and its controls are laid out by it, and it scopes every
// rule to `.maplibregl-*`.  A dependency's stylesheet is not a second design system (Rule 7) —
// nothing here is styled by it.
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { activateChartArchive, activateInstalledChart, getChartStatus, onChartChanged } from "../chart";
import {
  compositedInspectRank,
  inspectAt,
  type ChartInspectResult,
  type InspectFeatureLike,
} from "../chartInspect";
import {
  installedOverlays,
  resolveOverlays,
  type ChartOverlayControls,
} from "../chartOverlays";
import { reportUnknownColorTokens } from "../chartColorTokens";
import {
  BRIGHTNESS_MAX,
  resolvePalette,
  withScheme,
  type ChartDisplay,
  type ColorScheme,
} from "../chartPalette";
import { logExternalRequest, registerChartProtocol } from "../chartProtocol";
import {
  CHART_SCALE_MAX_SPAN_RATIO,
  TELEMETRY_PLACEHOLDER,
  chartStatusTelemetry,
  coverageNotice,
  formatLatitude,
  formatLongitude,
  formatScale,
  formatZoom,
  nauticalScaleBar,
  type ChartCoverageState,
} from "../chartTelemetry";
import { applyChartScheme, buildChartStyle, readChartPalette } from "../chartStyle";
import {
  applyDisplayPlan,
  appliedFromPlan,
  readAppliedDisplay,
  readViewSnapshot,
} from "../chartDisplayApply";
import {
  chartPlanNotices,
  diffDisplayPlan,
  planDisplay,
  scaleLockViolationFor,
  zoomBandFor,
  type AppliedDisplay,
  type DisplayInput,
  type DisplayIntent,
  type DisplayPlan,
  type ScaleLockViolation,
  type SwitchGuards,
  type ZoomBand,
} from "../chartDisplayPlan";
import { coverageStateForView } from "../chartViewState";
import { decideMltBackdrop, describeMltBackdrop } from "../chartMltBackdrop";
import { attachChartFlashTrace } from "../chartFlashTrace";
import { describeCompositedCells, selectCompositedCells } from "../chartComposite";
import { chartMenuDataFromHit, type ChartMenuActions, type RouteProMenuData } from "../chartContextMenu";
import {
  EMPTY_MEASURE_SUMMARY,
  measurementTagText,
  type MeasureSummary,
} from "../chartMeasure";
import { createMeasureOverlay, type MeasureOverlay } from "../chartMeasureOverlay";
import { vrmEblMenuState, isToolOverlaySourceId } from "../vrmEbl";
import { createVrmEblOverlay, type VrmEblOverlay } from "../vrmEblOverlay";
import { useVrmEbl } from "../vrmEblProvider";
import { useRoute } from "../routeProvider";
import { nearestUpstreamIndex, resetWaypointOverrides } from "../route";
import { createVoyageOverlay, type VoyageOverlay } from "../voyageOverlay";
import { VOYAGE_SOURCE_ID } from "../voyage";
import type { ChartPreset } from "../chartPreset";
import { pickFile } from "../fileOps";
import { logDebug, logError, logInfo, logWarn } from "../logging";
import { statusMessage, useStatusActions } from "../status";
import {
  EMPTY_CHART_STATUS,
  type ChartArchiveInfo,
  type ChartBounds,
  type ChartStatus,
} from "../types";
import type { SettingsTab } from "./settings";
import { Button, Combobox, Modal, Toast, useContextMenu } from "./ui";
import { ChartCatalogModal } from "./ChartCatalogModal";
import { WaypointPropertiesModal } from "./WaypointPropertiesModal";
import { SharedRouteSaveHost } from "./SharedRouteSaveHost";
import { ChartFeatureInspector } from "./ChartFeatureInspector";
import { MeasureScratchpad } from "./MeasureScratchpad";
import { SetupDrawer } from "./SetupDrawer";
import { VrmEblLayer, pointerStart } from "./VrmEblLayer";
import type { SetupTidesCurrents } from "./SetupTidesCurrentsSection";
import type { SetupUnits } from "./SetupUnitsSection";

// v6: the worker is a module file, so the bundler's `?url` asset has to be handed over explicitly.
setWorkerUrl(workerUrl);

/**
 * How long the camera must be still before the viewport → chart decision runs.  A pan emits a
 * `moveend` per gesture (and `zoomend` beside it); the debounce keeps an inertial pan from
 * asking for a switch on every intermediate stop.
 */
const AUTO_SWITCH_DEBOUNCE_MS = 350;

/** One zoom-button step's animation, milliseconds (short enough to feel immediate, long enough
 *  that a tile boundary is not crossed in a single frame). */
const ZOOM_BUTTON_MS = 180;

/**
 * The zoom a `Show on chart` focus comes in to at least: the MLT detail floor (`mlt-point-symbols`
 * and `mlt-soundings-label` start at z11–z12) is 11, and a point symbol is a 0.7-size icon at that
 * floor — at the opening overview zoom a Route Check finding had no visible feature to point at.
 * Capped at the active archive's own `max_zoom`, so a coarse archive never overzooms.
 */
const FOCUS_TARGET_ZOOM = 14;

/** A right-button press that moved further than this before the `contextmenu` event was a rotate
 *  drag, not a menu request — measured in CSS pixels against the press point. */
const RIGHT_CLICK_DRAG_TOLERANCE_PX = 4;

/** A right-button press older than this is not evidence about the current `contextmenu` event
 *  (a drag that produced no contextmenu must never suppress the next genuine right-click). */
const RIGHT_CLICK_GUARD_TTL_MS = 1500;

/**
 * `isRotating()` probed at runtime: it is part of the shipped MapLibre 6 build, but the guard runs
 * inside a pointer handler — a build without the method must degrade to "not rotating" rather than
 * throw.  An intermediate guard once called a camera-state method the bundle does not carry and
 * crashed `onContextMenu` at runtime (enforced by `npm run check:menu`).
 */
function mapIsRotating(map: MapLibreMap): boolean {
  const probe = (map as unknown as { isRotating?: unknown }).isRotating;
  return typeof probe === "function" ? Boolean((probe as () => boolean).call(map)) : false;
}

/**
 * MapLibre tile-cache budget (Step 3).  The Phase 1 spike measured two sources × ~20 visible
 * tiles × 4 zoom levels ≈ 160 live tiles, so 512 entries leave pan headroom without unbounded
 * history; pending requests are cancelled on a zoom change instead of queued.
 */
const MAX_TILE_CACHE_SIZE = 512;
const MAX_TILE_CACHE_ZOOM_LEVELS = 4;

/** One CSS length custom property in pixels; `0` when it is missing (never an invented literal). */
function cssPx(element: Element, property: string): number {
  const raw = getComputedStyle(element).getPropertyValue(property);
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) && value >= 0 ? value : 0;
}

/** Epoch seconds for the Sense input — the pure modules never read the clock themselves. */
function nowEpochSecs(): number {
  return Math.floor(Date.now() / 1000);
}

/** Session-scoped scale lock: the chart it holds and that chart's metadata-driven zoom band. */
interface ScaleLockState {
  enabled: boolean;
  archiveId: string | null;
  zoomBand: ZoomBand | null;
}

const SCALE_LOCK_OFF: ScaleLockState = { enabled: false, archiveId: null, zoomBand: null };

/** Same band-out fact?  The violation carries no per-frame zoom, so a pan outside the band does
 *  not re-render — only crossing the band boundary does. */
function sameScaleLockViolation(
  a: ScaleLockViolation | null,
  b: ScaleLockViolation | null,
): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  return (
    a.direction === b.direction &&
    a.archiveId === b.archiveId &&
    a.minZoom === b.minZoom &&
    a.maxZoom === b.maxZoom
  );
}

/** The fixed switch policy: auto-switch on, no operator pin; the scale lock is session state. */
const BASE_INTENT = { autoSwitch: true, pinnedArchiveId: null } as const;

/**
 * Same set of composited same-band cells, order-independent: the measured read-back sorts its ids
 * while the plan carries them in rank order, and only a membership change is worth a rebuild.
 */
function sameCellIds(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const left = [...a].sort();
  const right = [...b].sort();
  return left.every((value, index) => value === right[index]);
}

/**
 * Key-order-independent structural JSON, so two status payloads are compared by content rather
 * than by the key order serde happened to emit (the TS `EMPTY_CHART_STATUS` literal has its own).
 * Nothing in `ChartStatus` is a clock or a counter: every field is a measured fact, so equal
 * content means an equal status.
 */
function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stableJson(entry)}`).join(",")}}`;
}

/** Whether two fetched status payloads carry the same content (so no re-render is warranted). */
function sameChartStatus(a: ChartStatus, b: ChartStatus): boolean {
  return stableJson(a) === stableJson(b);
}

/** The map's accessible name, including the scheme and the fallback state when there is one. */
function chartAriaLabel(
  archive: ChartArchiveInfo | null,
  state: ChartCoverageState,
  scheme: ColorScheme,
): string {
  if (!archive) return "Depth chart (no archive installed)";
  if (state === "in") return `Depth chart: ${archive.title} — ${scheme} palette`;
  return `Depth chart: ${archive.title} — ${coverageNotice(archive, state)} Showing the offline land backdrop. ${scheme} palette.`;
}

/**
 * Props the chart surface takes from the shell: the persisted display state (owned by `App.tsx`
 * so the chart palette and the UI theme follow one preference) and the workspace chrome actions
 * the drawer carries now that there is no top header bar.  The archive status stays local here —
 * it is the chart's own data, not a shell preference.
 */
export interface ChartViewProps {
  display: ChartDisplay;
  onDisplayChange: (next: ChartDisplay) => void;
  /** The persisted catalog staleness threshold (days; 0 disables the stale flag). */
  catalogStaleAfterDays: number;
  /** Persisted `chart_conversion_auto`: start conversion right after a bundle download. */
  autoConvert: boolean;
  /** Persisted `chart_zoom_controls`: show the bottom-right `+` / `−` zoom buttons on the chart. */
  zoomControls: boolean;
  /** Persists the next zoom-buttons visibility (drawer → Display). */
  onZoomControlsChange: (next: boolean) => void;
  /** Persists the next catalog staleness threshold (drawer → Charts). */
  onCatalogStaleAfterDaysChange: (next: number) => void;
  /** Persists the next automatic-conversion switch (drawer → Charts). */
  onAutoConvertChange: (next: boolean) => void;
  /**
   * Units for the drawer's **Units** section — the four active unit preferences plus the ten
   * reserved placeholders, and their handlers.  `depth` is also the S-52 preset's sounding unit
   * (`units_depth`), so the section edits one setting, not two.
   */
  units: SetupUnits;
  /**
   * Tide / current preferences for the drawer's **Tides & Currents** section — persisted stubs:
   * no tide or current feed is wired, so the switches draw nothing today.
   */
  tides: SetupTidesCurrents;
  /**
   * Specialty overlay visibility (`chartOverlays`): the persisted `show_boem_blocks` /
   * `show_usace_survey` switches and the handler that persists a change.  The overlays themselves
   * are resolved here against the installed inventory — an overlay is a separate installed archive
   * of its own kind, never one of the chart's sources.
   */
  overlays: ChartOverlayControls;
  /**
   * The persisted S-52 preset (display category, depth shading, contour thresholds, sounding unit
   * and rounding).  A preset change rebuilds the style (`reconcile`).
   */
  stylePreset: ChartPreset;
  /** Persists the next S-52 preset. */
  onStylePresetChange: (next: ChartPreset) => void;
  onOpenSettings: (tab: SettingsTab) => void;
  onOpenDocs: () => void;
}

export function ChartView({
  display,
  onDisplayChange,
  catalogStaleAfterDays,
  autoConvert,
  zoomControls,
  onZoomControlsChange,
  onCatalogStaleAfterDaysChange,
  onAutoConvertChange,
  units,
  tides,
  overlays,
  stylePreset,
  onStylePresetChange,
  onOpenSettings,
  onOpenDocs,
}: ChartViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  /** The map frame the adaptive ruler measures, and the HUD capsule it must clear. */
  const frameRef = useRef<HTMLDivElement | null>(null);
  const hudRef = useRef<HTMLDivElement | null>(null);
  const scaleRef = useRef<HTMLDivElement | null>(null);
  const scaleBarRef = useRef<HTMLSpanElement | null>(null);
  const scaleLabelRef = useRef<HTMLSpanElement | null>(null);
  /** The HUD's four fixed slots — written directly in an rAF, never through React state. */
  const hudLatRef = useRef<HTMLSpanElement | null>(null);
  const hudLonRef = useRef<HTMLSpanElement | null>(null);
  const hudZoomRef = useRef<HTMLSpanElement | null>(null);
  const hudScaleRef = useRef<HTMLSpanElement | null>(null);
  /**
   * The archive a viewport-driven auto-switch asked the backend for.  While a request is in
   * flight, the evaluator never stacks a second one; the guard is released when the activation
   * promise settles (and by any archive change), so a missed `chart:changed` broadcast can never
   * disable auto-switching.
   */
  const autoSwitchTargetRef = useRef<string | null>(null);
  /**
   * The archive an auto-switch should keep the operator's camera for.  Set beside the pending
   * target, read once by the style effect on the archive change and consumed there (an
   * auto-switch must not yank the view to the archive's own centre; every other activation —
   * `Use`, install, app start — frames its archive).  Kept separate from the pending guard so
   * releasing the guard at settle time cannot turn an auto-switch into a camera jump.
   */
  const autoSwitchKeepViewRef = useRef<string | null>(null);
  /**
   * Set before a camera move this view issued itself (`jumpTo` on an explicit activation,
   * `fitBounds` from "Return to chart"), so the single `moveend` it produces is ignored and a
   * manual `Use` never bounces straight into another chart.
   */
  const programmaticMoveRef = useRef(false);
  /** The paint state the live map already carries — what the paint-only effect compares against. */
  const appliedRef = useRef<AppliedDisplay | null>(null);
  /** Brightness paint coalescing: the pending frame id, the idle deferral latch, and the latest
   *  paint callback (re-pointed after every render — see the paint effect below). */
  const paintRef = useRef<() => void>(() => {});
  const paintFrameRef = useRef(0);
  const paintIdleRef = useRef(false);
  /**
   * The style effect reads the dimmer here, so a brightness change never re-runs `setStyle`.
   * Synced in a layout effect (not during render): a ref write is a side effect, and the layout
   * effect still runs before the passive effects that build the style.
   */
  const displayRef = useRef<ChartDisplay>(display);
  /** Latest change callback for the keyboard bailout, so its listener subscribes once. */
  const onDisplayChangeRef = useRef(onDisplayChange);
  const [status, setStatus] = useState<ChartStatus>(EMPTY_CHART_STATUS);
  /** The archive status the rAF paint callback reads — never a render-time closure. */
  const statusRef = useRef<ChartStatus>(status);
  /**
   * The overlay controls the once-subscribed click handler reads: the map-creation effect closes
   * over the first render's props, so the click-to-inspect opt-in (`overlay_inspect`, off by
   * default) has to be read through a ref or it could never be turned on.
   */
  const overlayControlsRef = useRef(overlays);
  /** The persisted distance unit, read by the once-created overlay controller through a ref. */
  const unitsRef = useRef(units);
  /** The voyage provider (mounted in App): the draft waypoints the route overlay draws. */
  const route = useRoute();
  const voyageWaypointsRef = useRef(route.waypoints);
  /** The active route's leg calculation method — read by the overlay when it builds leg labels. */
  const routeCalcMethodRef = useRef(route.detail?.route.default_calc_method ?? "mercator");
  /** Route-Build editing, read by the once-subscribed map listeners through refs. */
  const routeActionsRef = useRef({
    updateWaypoint: route.updateWaypoint,
    openWaypointProperties: route.openWaypointProperties,
    commitWaypoints: route.commitWaypoints,
  });
  const routeBuildModeRef = useRef(route.routeBuildMode);
  useLayoutEffect(() => {
    displayRef.current = display;
    onDisplayChangeRef.current = onDisplayChange;
    statusRef.current = status;
    overlayControlsRef.current = overlays;
    unitsRef.current = units;
    voyageWaypointsRef.current = route.waypoints;
    routeCalcMethodRef.current = route.detail?.route.default_calc_method ?? "mercator";
    routeActionsRef.current = {
      updateWaypoint: route.updateWaypoint,
      openWaypointProperties: route.openWaypointProperties,
      commitWaypoints: route.commitWaypoints,
    };
    routeBuildModeRef.current = route.routeBuildMode;
  }, [
    display,
    onDisplayChange,
    status,
    overlays,
    units,
    route.waypoints,
    route.detail?.route.default_calc_method,
    route.updateWaypoint,
    route.openWaypointProperties,
    route.commitWaypoints,
    route.routeBuildMode,
  ]);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [protocolReady, setProtocolReady] = useState(true);
  const [coverageState, setCoverageState] = useState<ChartCoverageState>("in");
  /** True when the camera zoom is past the active chart's native `max_zoom` (interpolated tiles). */
  const [overscale, setOverscale] = useState(false);
  const [scaleLock, setScaleLock] = useState<ScaleLockState>(SCALE_LOCK_OFF);
  const scaleLockRef = useRef<ScaleLockState>(SCALE_LOCK_OFF);
  const [scaleLockViolation, setScaleLockViolation] = useState<ScaleLockViolation | null>(null);
  const [catalogOpen, setCatalogOpen] = useState(false);
  /** The right-clicked fix waiting for the "Insert waypoint after:" choice, or `null`. */
  const [insertTarget, setInsertTarget] = useState<{
    latitude: number;
    longitude: number;
  } | null>(null);
  /** The draft index chosen in the "Insert waypoint after:" picker. */
  const [insertAfter, setInsertAfter] = useState<number | null>(null);
  const [insertLabel, setInsertLabel] = useState("");
  /** The last click's chart features, or `null` when nothing is inspected. */
  const [inspect, setInspect] = useState<ChartInspectResult | null>(null);
  /**
   * Bumped when a camera settle finds the view-derived MLT underlay selection (`chartMltBackdrop`)
   * differs from what the live map carries (`appliedRef`).  It is only a trigger for the style
   * effect, which re-plans from the live view — no geometry is stored in state.  A counter rather
   * than the id itself, so a selection that flips back before the effect runs can never leave a
   * stale value suppressing the next needed rebuild.
   */
  const [underlayTrigger, setUnderlayTrigger] = useState(0);
  const { postChart, postMessage } = useStatusActions();
  /**
   * The shared right-click menu (the provider mounted in `App.tsx`).  Read through refs by the
   * once-subscribed MapLibre listeners below, so a menu command always acts on this render's
   * handlers instead of the first render's closures.
   */
  const contextMenu = useContextMenu<RouteProMenuData>();
  const contextMenuRef = useRef(contextMenu);
  const chartMenuActionsRef = useRef<ChartMenuActions | null>(null);
  /** The Combined VRM/EBL session state (provider mounted once in App) + stable action bag. */
  const vrmEbl = useVrmEbl();
  const vrmEblGetStateRef = useRef(vrmEbl.getState);
  const vrmEblActionsRef = useRef(vrmEbl.actions);
  /** The Range & Bearing / Polyline tool controller (created beside the map, disposed with it). */
  const measureOverlayRef = useRef<MeasureOverlay | null>(null);
  /** The Combined VRM/EBL overlay controller (created beside the map, disposed with it). */
  const vrmEblOverlayRef = useRef<VrmEblOverlay | null>(null);
  /** The voyage route overlay controller (created beside the map, disposed with it). */
  const voyageOverlayRef = useRef<VoyageOverlay | null>(null);
  /** The live draft readout tag (always mounted; the controller toggles `data-visible`). */
  const draftTagRef = useRef<HTMLDivElement | null>(null);
  const draftRangeRef = useRef<HTMLSpanElement | null>(null);
  const draftBearingRef = useRef<HTMLSpanElement | null>(null);
  const draftTotalRef = useRef<HTMLSpanElement | null>(null);
  /** Completed readout tags by measurement id — the controller writes their coordinates. */
  const completedTagRefs = useRef(new Map<string, HTMLDivElement>());
  const [measureSummary, setMeasureSummary] = useState<MeasureSummary>(EMPTY_MEASURE_SUMMARY);
  /** The polyline scratchpad modal: opened by Polyline Measure, closed by its `×` or idle exit. */
  const [scratchpadOpen, setScratchpadOpen] = useState(false);
  /**
   * The completed polyline the scratchpad is showing.  Set only when a polyline finishes while the
   * scratchpad is open; cleared when the scratchpad closes or its polyline leaves the summary, so
   * an older completed polyline cannot linger after dismissal.
   */
  const [scratchpadPolylineId, setScratchpadPolylineId] = useState<string | null>(null);
  /** Completed-polyline ids the scratchpad association effect has already seen. */
  const seenPolylinesRef = useRef<ReadonlyArray<string>>([]);
  useLayoutEffect(() => {
    contextMenuRef.current = contextMenu;
    vrmEblGetStateRef.current = vrmEbl.getState;
    vrmEblActionsRef.current = vrmEbl.actions;
    chartMenuActionsRef.current = {
      zoomBy: (steps) => zoomBy(steps),
      resetView: () => mapRef.current?.easeTo({ bearing: 0, pitch: 0, duration: 250 }),
      returnToChart: () => {
        const current = statusRef.current.active;
        if (current) returnToChart(current);
      },
      openCatalog: () => setCatalogOpen(true),
      showProperties: (result, archiveId) => {
        // Rows inspected before the active archive swapped describe the previous chart — ignore
        // them rather than repopulating the inspector with stale features.
        if ((statusRef.current.active?.archive_id ?? null) !== archiveId) return;
        setInspect(result);
      },
      showWaypointProperties: (seqOrder) => route.openWaypointProperties(seqOrder),
      addWaypointAt: (latitude, longitude) => route.addWaypoint(latitude, longitude),
      insertWaypointPrompt: (latitude, longitude) => {
        // Preselect the upstream waypoint of the leg nearest the clicked fix.
        const index = nearestUpstreamIndex(voyageWaypointsRef.current, latitude, longitude);
        setInsertTarget({ latitude, longitude });
        setInsertAfter(index);
        setInsertLabel(
          index === null ? "" : `W${index + 1} ${voyageWaypointsRef.current[index]?.name || "—"}`,
        );
      },
      deleteWaypoint: (seqOrder) => route.removeWaypoint(seqOrder),
      exitRouteBuild: () => route.exitRouteBuild(),
      startMeasure: (tool) => {
        setInspect(null);
        vrmEblActionsRef.current.disarm();
        setScratchpadOpen(tool === "polyline");
        setScratchpadPolylineId(null);
        measureOverlayRef.current?.start(tool);
      },
      finishMeasure: () => {
        measureOverlayRef.current?.finish();
      },
      clearMeasurements: () => {
        setScratchpadOpen(false);
        setScratchpadPolylineId(null);
        measureOverlayRef.current?.clear();
      },
      armVrmEbl: () => {
        setInspect(null);
        setScratchpadOpen(false);
        setScratchpadPolylineId(null);
        measureOverlayRef.current?.disarm();
        vrmEblActionsRef.current.arm();
      },
      clearVrmEbl: () => {
        vrmEblActionsRef.current.clear();
      },
      closeVrmEbl: (id) => {
        vrmEblActionsRef.current.close(id);
      },
      notify: (reason) => postMessage(statusMessage("warning", reason)),
    };
  });

  /**
   * The operator's sounding readout unit and rounding — the preset's own sounding part, derived
   * once in `App.tsx` and shared by the style labels, this strip and the inspector, so the chart
   * numerals and the readouts can never speak different units.
   */
  const sounding = stylePreset.sounding;

  /**
   * The specialty overlays (`chartOverlays`) resolved against the installed inventory: one row per
   * adapter — `not-installed` (no archive of its kind is installed), `hidden` or `visible`.
   */
  const overlayResolutions = resolveOverlays(status.coverage, overlays.visibility);
  /**
   * The installed overlays (visible or hidden) with their visibility as one string, so the style
   * effect can key on it: `overlays.visibility` is a fresh object per render, and an object
   * identity in the deps would re-plan on every render.  A visibility change re-runs the effect so
   * the layout-only op (`setLayoutProperty`) can land — the plan key itself stays structural.
   */
  const overlayKey = installedOverlays(overlayResolutions)
    .map(
      (entry) =>
        `${entry.adapter.id}:${entry.archive.archive_id}:${entry.visible ? "visible" : "hidden"}`,
    )
    .join(",");

  useLayoutEffect(() => {
    scaleLockRef.current = scaleLock;
  }, [scaleLock]);

  /**
   * The Decide input for the live map: the sensed view, the archive status, the display settings
   * and the switch guards.  `guards` overrides the view's refs where an effect knows better.
   */
  function displayInput(
    map: MapLibreMap,
    currentDisplay: ChartDisplay,
    guards?: Partial<SwitchGuards>,
  ): DisplayInput {
    return {
      view: readViewSnapshot(map, nowEpochSecs()),
      archives: status.coverage,
      active: status.active,
      backdrop: status.backdrop,
      display: currentDisplay,
      stylePreset,
      guards: {
        programmaticMove: guards?.programmaticMove ?? false,
        inFlightTarget: guards?.inFlightTarget ?? autoSwitchTargetRef.current,
        keepViewArchiveId: guards?.keepViewArchiveId ?? autoSwitchKeepViewRef.current,
      },
      intent: {
        autoSwitch: BASE_INTENT.autoSwitch,
        pinnedArchiveId: BASE_INTENT.pinnedArchiveId,
        scaleLockEnabled: scaleLockRef.current.enabled,
        lockedArchiveId: scaleLockRef.current.archiveId,
        lockedZoomBand: scaleLockRef.current.zoomBand,
      },
      noArchiveReason: status.reason,
      backdropReason: status.backdrop_reason,
      overlays: installedOverlays(overlayResolutions),
      // The cells the live map already carries are the selector's sticky slots, so a pan along a
      // seam keeps its set and the zoom deadband holds.
      compositedCellIds: appliedRef.current?.compositedCellIds ?? [],
      // The underlay the live map already carries is the backdrop decision's incumbent: the padded
      // keep margin and zoom deadband hold it while it still qualifies.
      currentMltBackdropArchiveId: appliedRef.current?.mltBackdropArchiveId ?? null,
    };
  }

  /** Runs the pure Decide stage for the current view/settings/guards. */
  function planFor(
    map: MapLibreMap,
    currentDisplay: ChartDisplay,
    guards?: Partial<SwitchGuards>,
  ): DisplayPlan {
    return planDisplay(displayInput(map, currentDisplay, guards));
  }

  // Full-brightness bailout (`Alt+Shift+B`): a dimmed chart must never be a dead end.  The chord
  // avoids MapLibre's arrow / +/− pan-zoom keys, ignores repeats, and only moves `display` — the
  // paint-only effect applies it, so the camera and the style are untouched (M1).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat) return;
      if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey) return;
      if (event.code !== "KeyB") return;
      const current = displayRef.current;
      if (current.brightness >= BRIGHTNESS_MAX) return;
      event.preventDefault();
      logInfo(
        `[chart] brightness bailout — restored 100% from ${Math.round(current.brightness * 100)}%`,
      );
      onDisplayChangeRef.current(withScheme(current.scheme, BRIGHTNESS_MAX));
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Status on mount, plus the cross-window channel: a swap made anywhere updates this view.
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void getChartStatus().then(({ value, failure: error }) => {
      if (disposed) return;
      if (error) setFailure(`Chart status unavailable: ${error}`);
      else if (value) setStatus(value);
    });
    // A repeated broadcast carrying the same content is not a status change: it must not hand the
    // style effect a fresh `status` identity (see `syncChartStatus`).
    void onChartChanged((next) => {
      if (!sameChartStatus(next, statusRef.current)) setStatus(next);
    }).then((off) => {
      if (disposed) off();
      else unlisten = off;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  // The map itself: created once, with a source-less style, and removed on unmount.
  // React StrictMode (dev only) double-invokes mount effects: this effect runs, its cleanup
  // removes the first map, then it runs again and creates the second — hence two
  // `MapLibre map created` log lines in `tauri:dev`.  The protocol registration is idempotent
  // (one log line), and the style effect is guarded against rebuilding mid-load, so the double
  // mount is cheap and side-effect free beyond the dev-only duplicate lifecycle.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    if (!registerChartProtocol()) {
      setProtocolReady(false);
      return;
    }
    applyChartScheme(displayRef.current.scheme);
    const options: MapOptions = {
      container,
      style: buildChartStyle(null, null, [], resolvePalette(readChartPalette(), displayRef.current)),
      center: [0, 0],
      zoom: 1,
      attributionControl: false,
      // One world only: at the opening zoom a wide window rendered the same world (and the one
      // chart cell on it) several times side by side — the "repeated chart" part of the low-zoom
      // explosion.  A chart archive is a bounded cell, so a copy at ±360° is noise.
      renderWorldCopies: false,
      // Tile-cache budget (Rule 9/Step 3): bounded history for the two-source peak and no stale
      // queued tile requests after a zoom change.
      maxTileCacheSize: MAX_TILE_CACHE_SIZE,
      maxTileCacheZoomLevels: MAX_TILE_CACHE_ZOOM_LEVELS,
      cancelPendingTileRequestsWhileZooming: true,
      // A tripwire, not a detour: CSP is what blocks an external request, this only records one.
      transformRequest: (url: string) => {
        if (/^https?:/i.test(url)) logExternalRequest(url);
        return { url };
      },
    };
    let map: MapLibreMap;
    try {
      map = new MapLibreMap(options);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logError(`[chart] the map could not be created: ${message}`);
      setFailure(`The map could not be created: ${message}`);
      return;
    }
    mapRef.current = map;
    // The creation style is `buildChartStyle(null, null, [], palette)` — record the plan it is the
    // applied form of, so the style effect skips a redundant `setStyle` before the first style
    // finishes loading (and StrictMode's second mount does the same against the fresh map).
    appliedRef.current = appliedFromPlan(
      planFor(map, displayRef.current, {
        programmaticMove: false,
        inFlightTarget: null,
        keepViewArchiveId: null,
      }),
    );
    map.on("error", (event) => {
      const message = event.error instanceof Error ? event.error.message : "unknown map error";
      logError(`[chart] map error: ${message}`);
      setFailure(`Chart error: ${message}`);
    });
    // Dev-only flash correlation (`chartFlashTrace`, gated off by default — no listener when the
    // switch is false): `style.load` marks a fully rebuilt style (a `setStyle`), `sourcedata` a
    // per-source tile reload, `moveend`/`idle` the camera settle and the first fully painted frame.
    const detachFlashTrace = attachChartFlashTrace(map, () => ({
      planKey: appliedRef.current?.planKey ?? "",
      active: appliedRef.current?.archiveId ?? null,
      underlay: appliedRef.current?.mltBackdropArchiveId ?? null,
      cells: appliedRef.current?.compositedCellIds ?? [],
      scheme: displayRef.current.scheme,
    }));

    // The instrument HUD (`ui-standards.md` §7): pointer moves and camera changes arrive at
    // display rate, so the four readouts are written into their fixed slots from one
    // rAF-coalesced callback instead of React state — a render per mouse move would re-run the
    // style-owning effects while the operator is only pointing.  The cursor pair is `null`
    // whenever the pointer is off the map, which leaves the placeholder rather than a
    // fabricated zero.
    let cursor: [number, number] | null = null;
    let hudFrame = 0;
    const flushHud = () => {
      hudFrame = 0;
      if (hudLatRef.current) {
        hudLatRef.current.textContent = cursor ? formatLatitude(cursor[1]) : TELEMETRY_PLACEHOLDER;
      }
      if (hudLonRef.current) {
        hudLonRef.current.textContent = cursor ? formatLongitude(cursor[0]) : TELEMETRY_PLACEHOLDER;
      }
      const zoom = map.getZoom();
      if (hudZoomRef.current) hudZoomRef.current.textContent = formatZoom(zoom);
      if (hudScaleRef.current) {
        hudScaleRef.current.textContent = formatScale(map.getCenter().lat, zoom);
      }
    };
    const scheduleHud = () => {
      if (hudFrame === 0) hudFrame = requestAnimationFrame(flushHud);
    };
    map.on("mousemove", (event) => {
      cursor = [event.lngLat.lng, event.lngLat.lat];
      scheduleHud();
    });
    map.on("mouseout", () => {
      cursor = null;
      scheduleHud();
    });
    // `move` fires for panning AND zooming, so the camera readouts need no second listener.
    map.on("move", scheduleHud);
    flushHud();

    // The adaptive nautical ruler: a sibling of the map container that measures the span between
    // the frame's left edge and the centered HUD capsule, capped to a share of the frame.  The
    // bar length IS the scale, so it is written imperatively in the same rAF discipline as the
    // HUD — never React state, never an inline style prop on a React element.  A ResizeObserver
    // keeps it honest when the frame or the capsule changes width; `move` covers pan and zoom.
    let scaleFrame = 0;
    const flushScale = () => {
      scaleFrame = 0;
      const frameElement = frameRef.current;
      const ruler = scaleRef.current;
      const barElement = scaleBarRef.current;
      const labelElement = scaleLabelRef.current;
      if (!frameElement || !ruler || !barElement || !labelElement) return;
      const frameRect = frameElement.getBoundingClientRect();
      const rulerRect = ruler.getBoundingClientRect();
      const hudRect = hudRef.current?.getBoundingClientRect() ?? null;
      const gap = cssPx(frameElement, "--space-3");
      const available =
        hudRect !== null
          ? Math.max(0, hudRect.left - gap - rulerRect.left)
          : frameRect.width * CHART_SCALE_MAX_SPAN_RATIO;
      const maxWidth = Math.min(available, frameRect.width * CHART_SCALE_MAX_SPAN_RATIO);
      const bar = nauticalScaleBar(map.getCenter().lat, map.getZoom(), maxWidth);
      if (bar === null) {
        ruler.dataset.empty = "true";
        return;
      }
      delete ruler.dataset.empty;
      barElement.style.inlineSize = `${bar.widthPx}px`;
      labelElement.textContent = bar.label;
    };
    const scheduleScale = () => {
      if (scaleFrame === 0) scaleFrame = requestAnimationFrame(flushScale);
    };
    map.on("move", scheduleScale);
    let resizeObserver: ResizeObserver | null = null;
    const observedFrame = frameRef.current;
    if (observedFrame) {
      resizeObserver = new ResizeObserver(scheduleScale);
      resizeObserver.observe(observedFrame);
    }
    flushScale();

    // Click-to-inspect: CLICK ONLY — never a pointermove query, so the HUD's rAF path stays the
    // one place per-pointer work happens and MapLibre's render loop is untouched.  `inspectAt` is
    // pure: the chart's sources (and an installed overlay only when the operator opted in),
    // `pick_areas` dropped, deduped on (layer, class, geometry), capped.
    // ONE hit-test call for both gestures: the click-to-inspect panel and the right-click menu
    // describe the same hit (the gates require a single query in this view).
    const readInspectResult = (
      event: MapMouseEvent,
    ): { result: ChartInspectResult; waypointSeqOrder: number | null } => {
      // Tool chrome is not chart content: drop every tool-overlay source (measurement, VRM/EBL and
      // the voyage route — `isToolOverlaySourceId` is the one boundary) before inspectAt so it
      // never inflates `dropped` or masks Properties.  Still one rendered-feature query in this view.
      const matches = map.queryRenderedFeatures(event.point);
      // A route WAYPOINT in the same matches array is the one hit that belongs to the route
      // overlay: it is read here (not queried again) so a click and a right-click describe the
      // same waypoint, and its seqOrder is the draft index the Waypoint Properties modal edits.
      const waypointHit = matches.find(
        (feature) =>
          feature.source === VOYAGE_SOURCE_ID &&
          (feature.properties as { kind?: string } | null | undefined)?.kind === "waypoint",
      );
      const rawSeqOrder = waypointHit
        ? Number((waypointHit.properties as { seqOrder?: unknown }).seqOrder)
        : Number.NaN;
      const waypointSeqOrder = Number.isFinite(rawSeqOrder) ? rawSeqOrder : null;
      const features = matches.filter((feature) => !isToolOverlaySourceId(feature.source));
      const result = inspectAt(
        features as unknown as ReadonlyArray<InspectFeatureLike>,
        { longitude: event.lngLat.lng, latitude: event.lngLat.lat },
        map.getZoom(),
        // Rank the hits: the active chart, then the composited same-band cells in plan order, then
        // the overlays — so a dedupe tie is won by the finest chart actually drawn.
        compositedInspectRank(appliedRef.current?.compositedCellIds ?? []),
        // Installed overlays join the rows only when the operator opted in (`overlay_inspect`):
        // by default a click returns the chart's own features, never the overlay's.
        overlayControlsRef.current.inspect,
      );
      // A colour token this build has never measured still paints (the style's match default is
      // the layer-type role); inspecting it is where the token is actually observed, so the
      // record names it — once per token per session.
      for (const row of result.rows) {
        reportUnknownColorTokens(row.properties, row.source_layer, logWarn);
      }
      return { result, waypointSeqOrder };
    };
    // Waypoint vertex editing state for this map: a drag moves a draft waypoint, and a
    // double-click over a vertex opens its properties sheet (the container capture handler below).
    let dragSeq: number | null = null;
    let dragOrigin: { x: number; y: number } | null = null;
    let dragMoved = false;
    let suppressClickAfterDrag = false;
    let hoverSeq: number | null = null;
    /** A press that has not travelled this far is a click, not a drag (4–6 px band). */
    const VERTEX_DRAG_THRESHOLD_PX = 5;
    const onClick = (event: MapMouseEvent) => {
      // While a measurement tool is active the left click belongs to the tool — the inspector
      // pauses and resumes on idle (the overlay keeps its own `map.on("click")` placement).
      if (measureOverlayRef.current?.isConsumingClicks()) return;
      // The Combined VRM/EBL placement click is likewise consumed by its overlay.
      if (vrmEblOverlayRef.current?.isConsumingClicks()) return;
      // The click that ends a vertex drag is the same gesture — the waypoint already moved.
      if (suppressClickAfterDrag) {
        suppressClickAfterDrag = false;
        return;
      }
      const hit = readInspectResult(event);
      setInspect(hit.result);
    };
    map.on("click", onClick);

    // Right-click: the chart owns its pointer source (the document host skips this subtree — the
    // container carries `data-context-menu-owner`), so MapLibre's own `contextmenu` event opens
    // the shared menu with the hit's position, rows and this view's actions.  A right-button DRAG
    // rotates the map and must not open it: the press is timestamped, a move beyond the tolerance
    // marks it as a drag, and an unconsumed press expires after RIGHT_CLICK_GUARD_TTL_MS.
    let rightDown: { x: number; y: number; at: number; dragged: boolean } | null = null;
    const onMapMouseDown = (event: MapMouseEvent) => {
      rightDown =
        event.originalEvent.button === 2
          ? { x: event.point.x, y: event.point.y, at: performance.now(), dragged: false }
          : null;
    };
    const onMapMouseMove = (event: MapMouseEvent) => {
      if (!rightDown || (event.originalEvent.buttons & 2) === 0) return;
      if (
        Math.hypot(event.point.x - rightDown.x, event.point.y - rightDown.y) >
        RIGHT_CLICK_DRAG_TOLERANCE_PX
      ) {
        rightDown.dragged = true;
      }
    };
    let detachMoveClose: (() => void) | null = null;
    const clearMoveClose = () => {
      if (detachMoveClose) {
        detachMoveClose();
        detachMoveClose = null;
      }
    };
    const closeOnMove = () => {
      clearMoveClose();
      contextMenuRef.current.close();
    };
    const onContextMenu = (event: MapMouseEvent) => {
      const down = rightDown;
      rightDown = null;
      const fresh = down !== null && performance.now() - down.at <= RIGHT_CLICK_GUARD_TTL_MS;
      if (
        fresh &&
        down &&
        (down.dragged ||
          Math.hypot(event.point.x - down.x, event.point.y - down.y) > RIGHT_CLICK_DRAG_TOLERANCE_PX)
      ) {
        return;
      }
      const actions = chartMenuActionsRef.current;
      if (!actions) return;
      const hit = readInspectResult(event);
      const result = hit.result;
      const original = event.originalEvent;
      const opened = contextMenuRef.current.open({
        point: { x: original.clientX, y: original.clientY },
        element: map.getCanvas(),
        data: chartMenuDataFromHit({
          longitude: result.point.longitude,
          latitude: result.point.latitude,
          zoom: result.zoom,
          bearing: map.getBearing(),
          pitch: map.getPitch(),
          archiveId: statusRef.current.active?.archive_id ?? null,
          rows: result.rows,
          dropped: result.dropped,
          hasActiveChart: statusRef.current.active !== null,
          measure: measureOverlayRef.current?.getSummary() ?? EMPTY_MEASURE_SUMMARY,
          vrmEbl: vrmEblMenuState(vrmEblGetStateRef.current()),
          waypointSeqOrder: hit.waypointSeqOrder,
          routeBuild: {
            active: routeBuildModeRef.current,
            waypointCount: voyageWaypointsRef.current.length,
          },
          actions,
        }),
      });
      // Panning or zooming the chart while the menu is open dismisses it (the map does not scroll).
      // Skipped while the camera is already moving or rotating — the next frame would close it.
      // Only runtime-verified camera-state methods are called here (`isMoving` direct, `isRotating`
      // through the `mapIsRotating` typeof guard).
      clearMoveClose();
      if (opened && !map.isMoving() && !mapIsRotating(map)) {
        map.on("move", closeOnMove);
        detachMoveClose = () => map.off("move", closeOnMove);
      }
    };
    map.on("mousedown", onMapMouseDown);
    map.on("mousemove", onMapMouseMove);
    map.on("contextmenu", onContextMenu);

    // The measurement overlay (Range & Bearing / Polyline): an imperative MapLibre source + five
    // layers outside the display plan, created after every chart listener so the existing
    // click-to-inspect handler runs first and skips while a tool consumes clicks.  It reads the
    // distance unit through a ref and the scheme palette through `readChartPalette()` so a
    // `style.load` re-install always paints the scheme that is actually on screen.
    measureOverlayRef.current = createMeasureOverlay({
      map,
      getUnit: () => unitsRef.current.distance,
      getPalette: () => readChartPalette(),
      getFrame: () => frameRef.current,
      getDraftTag: () => {
        const root = draftTagRef.current;
        const range = draftRangeRef.current;
        const bearing = draftBearingRef.current;
        const total = draftTotalRef.current;
        return root && range && bearing && total ? { root, range, bearing, total } : null;
      },
      getCompletedTag: (id) => completedTagRefs.current.get(id) ?? null,
      onSummary: (summary) => setMeasureSummary(summary),
    });

    // The Combined VRM/EBL overlay: a second chrome source outside the display plan, driven by the
    // VrmEblProvider state through refs (session-only), with DOM handle/panel drags handled by the
    // controller so click-to-inspect keeps its single query.
    vrmEblOverlayRef.current = createVrmEblOverlay({
      map,
      getPalette: () => readChartPalette(),
      getFrame: () => frameRef.current,
      getState: () => vrmEblGetStateRef.current(),
      getUnit: () => unitsRef.current.distance,
      onCreate: (anchor) => vrmEblActionsRef.current.create(anchor),
      onUpdate: (id, patch) => vrmEblActionsRef.current.update(id, patch),
      onFocus: (id) => vrmEblActionsRef.current.focus(id),
      onDisarm: () => vrmEblActionsRef.current.disarm(),
    });

    // The voyage route overlay: a third chrome source outside the display plan (`routepro-voyage`,
    // covered by `isToolOverlaySourceId`), driven by the draft waypoints through a ref so a step
    // edit never needs the map re-created.
    voyageOverlayRef.current = createVoyageOverlay({
      map,
      getPalette: () => readChartPalette(),
      getWaypoints: () => voyageWaypointsRef.current,
      getCalcMethod: () => routeCalcMethodRef.current,
    });

    // ---- Mouse-first waypoint editing on the route overlay ----
    // The vertex layer is the hit target: MapLibre resolves the feature under the pointer itself,
    // so the view keeps its single explicit rendered-feature query.
    const seqOf = (event: MapLayerMouseEvent): number | null => {
      const raw = Number(
        (event.features?.[0]?.properties as { seqOrder?: unknown } | null | undefined)?.seqOrder,
      );
      return Number.isFinite(raw) ? raw : null;
    };
    const onVertexMouseDown = (event: MapLayerMouseEvent) => {
      const seq = seqOf(event);
      if (seq === null) return;
      dragSeq = seq;
      dragOrigin = { x: event.point.x, y: event.point.y };
      dragMoved = false;
      event.preventDefault();
      map.dragPan.disable();
      map.getCanvas().style.cursor = "grabbing";
    };
    const onDragMove = (event: MapMouseEvent) => {
      if (dragSeq === null || dragOrigin === null) return;
      // Below the threshold the press is still a click: nothing moves on screen and nothing is
      // written on the release.
      if (
        !dragMoved &&
        Math.hypot(event.point.x - dragOrigin.x, event.point.y - dragOrigin.y) <
          VERTEX_DRAG_THRESHOLD_PX
      ) {
        return;
      }
      const point = map.unproject([event.point.x, event.point.y]);
      dragMoved = true;
      routeActionsRef.current.updateWaypoint(dragSeq, { lat: point.lat, lon: point.lng });
    };
    const onVertexMouseUp = () => {
      if (dragSeq === null) return;
      suppressClickAfterDrag = dragMoved;
      const dropped = dragMoved;
      dragSeq = null;
      dragOrigin = null;
      dragMoved = false;
      if (!map.dragPan.isEnabled()) map.dragPan.enable();
      map.getCanvas().style.cursor = "";
      // Dropping the vertex commits it: the drag paints live, the lift writes to SQLite.
      if (dropped) void routeActionsRef.current.commitWaypoints();
    };
    const onVertexHover = (event: MapLayerMouseEvent) => {
      hoverSeq = seqOf(event);
    };
    const clearWaypointHover = () => {
      hoverSeq = null;
    };
    map.on("mousedown", "voyage-vertex", onVertexMouseDown);
    map.on("mousemove", onDragMove);
    map.on("mouseup", onVertexMouseUp);
    map.on("mousemove", "voyage-vertex", onVertexHover);
    map.on("mouseleave", "voyage-vertex", clearWaypointHover);
    map.on("movestart", clearWaypointHover);
    // Double-click over a waypoint opens its properties sheet.  The container CAPTURE listener
    // runs before MapLibre's canvas listeners, so it stops the double-click zoom in the same
    // gesture rather than zooming first and opening afterwards.
    const mapContainer = map.getContainer();
    const onContainerDoubleClick = (event: MouseEvent) => {
      if (hoverSeq === null) return;
      event.preventDefault();
      event.stopPropagation();
      routeActionsRef.current.openWaypointProperties(hoverSeq);
    };
    mapContainer.addEventListener("dblclick", onContainerDoubleClick, true);

    logInfo("[chart] MapLibre map created");
    return () => {
      cancelAnimationFrame(hudFrame);
      cancelAnimationFrame(scaleFrame);
      if (paintFrameRef.current !== 0) {
        cancelAnimationFrame(paintFrameRef.current);
        paintFrameRef.current = 0;
      }
      paintIdleRef.current = false;
      resizeObserver?.disconnect();
      detachFlashTrace();
      map.off("move", scheduleHud);
      map.off("move", scheduleScale);
      map.off("click", onClick);
      map.off("mousedown", onMapMouseDown);
      map.off("mousemove", onMapMouseMove);
      map.off("contextmenu", onContextMenu);
      map.off("mousedown", "voyage-vertex", onVertexMouseDown);
      map.off("mousemove", onDragMove);
      map.off("mouseup", onVertexMouseUp);
      map.off("mousemove", "voyage-vertex", onVertexHover);
      map.off("mouseleave", "voyage-vertex", clearWaypointHover);
      map.off("movestart", clearWaypointHover);
      mapContainer.removeEventListener("dblclick", onContainerDoubleClick, true);
      clearMoveClose();
      measureOverlayRef.current?.dispose();
      measureOverlayRef.current = null;
      vrmEblOverlayRef.current?.dispose();
      vrmEblOverlayRef.current = null;
      voyageOverlayRef.current?.dispose();
      voyageOverlayRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // A summary change (completed measurement added/removed) or a distance-unit change re-renders
  // the tags: the overlay reads the unit through `unitsRef`, and this effect runs after React has
  // committed the completed-tag elements so the controller can position them.
  useEffect(() => {
    measureOverlayRef.current?.refresh();
  }, [measureSummary, units.distance]);

  // The VRM/EBL overlay re-renders on every discrete provider change (create / update commit /
  // focus / close / eviction) and on a unit change — live drag frames are handled inside the
  // controller without a React render.
  useEffect(() => {
    vrmEblOverlayRef.current?.refresh();
  }, [vrmEbl.state, units.distance]);

  // The voyage route re-pushes the draft waypoints on every draft change (add / remove / reset /
  // save) and on a calculation-method change (the leg labels are measured in that geometry) — the
  // overlay reads the current list through the layout-effect ref.
  useEffect(() => {
    voyageOverlayRef.current?.refresh();
  }, [route.waypoints, route.detail?.route.default_calc_method]);

  const active: ChartArchiveInfo | null = status.active;

  // A swap makes the inspected rows stale (they describe the previous archive's tiles): clear the
  // panel when the active archive changes.  A scheme or brightness change keeps it — the same
  // features are still under the cursor.
  useEffect(() => {
    setInspect(null);
  }, [active?.archive_id]);

  // The style is rebuilt only when the pure diff says so — an archive change, a scheme change or a
  // measured drift (`reconcile`, which is also how an S-52 preset change arrives: the preset is in
  // the plan key); the dimmer never enters this effect, it is paint-only (below).
  // Only an archive change moves the view (M1): a scheme change repaints the same tiles, and
  // re-centring would throw away wherever the operator had panned to.
  //
  // Two honesty guards:
  //   • The first effect run finds the empty map the creation effect just built — its plan key
  //     matches, so `diffDisplayPlan` asks for no rebuild (there is nothing to repaint yet).
  //   • MapLibre warns (`Unable to perform style diff: Style is not done loading.. Rebuilding the
  //     style from scratch.`) when `setStyle` is called mid-load, so a real rebuild waits for
  //     `style.load` when the current style has not landed yet; the cleanup removes the listener if
  //     the effect re-runs first (a newer status/scheme wins).  The probe is `map.getStyle()`, NOT
  //     `map.isStyleLoaded()`: MapLibre reports the latter false while any source or tile is still
  //     loading — including AFTER `style.load` already fired once per style — so a rebuild deferred
  //     on it could wait for a `style.load` that never comes (the vrmEblOverlay lesson).  Once the
  //     style is serialisable a rebuild runs at once; MapLibre's own `_updateStyle` defers a
  //     `setStyle` safely if the previous style is still mid-load.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const scheme = display.scheme;
    const currentDisplay: ChartDisplay = { scheme, brightness: displayRef.current.brightness };
    applyChartScheme(scheme);
    const plan = planFor(map, currentDisplay);
    const applied = readAppliedDisplay(map, appliedRef.current);
    const diff = diffDisplayPlan(applied, plan);
    // Four operations this effect carries: a style rebuild, an overlay-visibility layout switch
    // (`layoutOnly`), and the two in-place tier ops (`compositeOnly` / `underlayOnly` — a cell
    // adding or dropping, or the underlay turning on/off, with no `setStyle`).  Apply decides which
    // one the diff names; anything else is a no-op.
    if (
      !diff.needsStyleRebuild &&
      !diff.layoutOnly &&
      !diff.compositeOnly &&
      !diff.underlayOnly
    ) {
      return;
    }
    const palette = resolvePalette(readChartPalette(), currentDisplay);
    let cancelled = false;
    const apply = () => {
      if (cancelled) return;
      const result = applyDisplayPlan(map, {
        plan,
        applied,
        diff,
        data: { active: status.active, backdrop: status.backdrop, coverage: status.coverage },
        palette,
        hooks: {
          beforeProgrammaticMove: () => {
            programmaticMoveRef.current = true;
          },
        },
      });
      appliedRef.current = result.applied;
      // The keep-view marker is consumed on every archive change so it can never leak into a
      // later activation.
      if (result.archiveChanged) autoSwitchKeepViewRef.current = null;
    };
    if (map.getStyle()) apply();
    else map.once("style.load", apply);
    return () => {
      cancelled = true;
      map.off("style.load", apply);
    };
  }, [status, display.scheme, stylePreset, underlayTrigger, overlayKey]);

  // The dimmer arrives here as a paint-only update: Apply pushes the colours onto the layers that
  // already exist (`setPaintProperty`), so the tiles, the glyph atlas and the camera stay put.
  //
  // Dragging the brightness slider fires a change per pointer move, so this is a LATCH, not a
  // per-change effect: the first change of a frame schedules ONE `requestAnimationFrame`, further
  // changes in the same frame see the latch and do nothing, and the frame reads
  // `displayRef.current` — so N changes collapse into one `planFor` + `applyDisplayPlan`.  Nothing
  // is planned synchronously here any more (the old effect ran a full plan+diff on every change to
  // decide whether to schedule, then planned again in the frame), and a scheme or archive change
  // is the rebuild effect's job above: `paintOnly` is false for it, so the frame returns without
  // touching the map.  The style-load deferral stays — mutating mid-load re-enters MapLibre's run
  // loop.
  // Re-pointed after every render so the frame reads the latest archive status (the dimmer itself
  // is read from `displayRef`).
  useLayoutEffect(() => {
    paintRef.current = () => {
      const map = mapRef.current;
      if (!map) return;
      const currentDisplay = displayRef.current;
      const plan = planFor(map, currentDisplay);
      const applied = readAppliedDisplay(map, appliedRef.current);
      const diff = diffDisplayPlan(applied, plan);
      if (!diff.paintOnly) return;
      const currentStatus = statusRef.current;
      const palette = resolvePalette(readChartPalette(), currentDisplay);
      const result = applyDisplayPlan(map, {
        plan,
        applied,
        diff,
        data: {
          active: currentStatus.active,
          backdrop: currentStatus.backdrop,
          coverage: currentStatus.coverage,
        },
        palette,
        hooks: {
          beforeProgrammaticMove: () => {
            programmaticMoveRef.current = true;
          },
        },
      });
      appliedRef.current = result.applied;
    };
  });
  useEffect(() => {
    if (paintFrameRef.current !== 0) return; // one frame per burst of slider changes
    paintFrameRef.current = requestAnimationFrame(() => {
      paintFrameRef.current = 0;
      const map = mapRef.current;
      if (!map) return;
      // `map.getStyle()` — not `isStyleLoaded()`: the latter is false while any tile loads, and a
      // paint deferred past a style whose `style.load` already fired would never be retried.
      if (map.getStyle()) {
        paintRef.current();
        return;
      }
      if (paintIdleRef.current) return; // an idle deferral is already queued
      paintIdleRef.current = true;
      map.once("idle", () => {
        paintIdleRef.current = false;
        paintRef.current();
      });
    });
  }, [display.brightness, display.scheme]);

  // Coverage state, the scale-lock check and the overscale state: recomputed on every move/zoom,
  // but only a CHANGE re-renders — a pan does not cause a render per frame.  Subscribed here (not
  // inside the map-creation effect) so an archive swap or a lock toggle re-evaluates immediately.
  useEffect(() => {
    const map = mapRef.current;
    const archive = status.active;
    if (!map) return;
    if (!archive) {
      setCoverageState("in");
      setScaleLockViolation(null);
      setOverscale(false);
      return;
    }
    const lockIntent: DisplayIntent = {
      autoSwitch: BASE_INTENT.autoSwitch,
      pinnedArchiveId: BASE_INTENT.pinnedArchiveId,
      scaleLockEnabled: scaleLock.enabled,
      lockedArchiveId: scaleLock.archiveId,
      lockedZoomBand: scaleLock.zoomBand,
    };
    const updateCoverage = () => {
      const next = coverageStateForView(readViewSnapshot(map, nowEpochSecs()), archive);
      setCoverageState((previous) => (previous === next ? previous : next));
    };
    const updateScaleLock = () => {
      const next = scaleLockViolationFor(readViewSnapshot(map, nowEpochSecs()), archive, lockIntent);
      setScaleLockViolation((previous) =>
        sameScaleLockViolation(previous, next) ? previous : next,
      );
    };
    // Past the archive's own `max_zoom` MapLibre keeps the last tile and stretches it — the chart
    // is interpolating, not charting.  The notice itself is gated on `show_overscale` at render.
    const updateOverscale = () => {
      const zoom = map.getZoom();
      const next = Number.isFinite(zoom) && Number.isFinite(archive.max_zoom) && zoom > archive.max_zoom;
      setOverscale((previous) => (previous === next ? previous : next));
    };
    // MapLibre's `move` fires during panning AND zooming (and on a `jumpTo`/`fitBounds`), so it is
    // the single event these derivations need; subscribing to `zoom` as well would run them twice
    // per zoom frame.
    map.on("move", updateCoverage);
    map.on("move", updateScaleLock);
    map.on("move", updateOverscale);
    updateCoverage();
    updateScaleLock();
    updateOverscale();
    return () => {
      map.off("move", updateCoverage);
      map.off("move", updateScaleLock);
      map.off("move", updateOverscale);
    };
  }, [
    status.active,
    scaleLock.enabled,
    scaleLock.archiveId,
    scaleLock.zoomBand?.minZoom,
    scaleLock.zoomBand?.maxZoom,
  ]);

  // The scale lock is session-scoped and follows the displayed chart: an explicit `Use` or install
  // re-locks to the new archive's metadata-driven band, and no chart means no lock.  It never
  // touches the camera — pan, zoom, overzoom and underzoom stay free; Decide only reports when the
  // view leaves the band.
  useEffect(() => {
    setScaleLock((previous) => {
      if (!previous.enabled) return previous;
      const active = status.active;
      const band = zoomBandFor(active);
      if (!active || band === null) return SCALE_LOCK_OFF;
      if (
        previous.archiveId === active.archive_id &&
        previous.zoomBand !== null &&
        previous.zoomBand.minZoom === band.minZoom &&
        previous.zoomBand.maxZoom === band.maxZoom
      ) {
        return previous;
      }
      return { enabled: true, archiveId: active.archive_id, zoomBand: band };
    });
  }, [status.active]);

  /**
   * Viewport-driven chart auto-switching (Step 1 — the single-active-archive MapLibre model stays:
   * one source, one archive).  When the camera settles (`moveend` / `zoomend`, debounced) and
   * `pickChartForView` names an installed archive better fitting the view than the active one, ask
   * the backend to activate it — the same `activate_installed_chart` command the catalog's `Use`
   * calls, so the server stays the single owner of which archive is active.
   *
   * The guard refs are what keep this from fighting the operator or itself:
   *   • `programmaticMoveRef` — the `moveend` produced by our own `jumpTo` / `fitBounds` is ignored
   *     (one event per programmatic move), so an explicit `Use` never bounces to another chart.
   *   • `autoSwitchTargetRef` — one switch request in flight; released when the activation promise
   *     settles (success or error) and by any archive change, so a missed `chart:changed`
   *     broadcast can never disable auto-switching.
   *   • `autoSwitchKeepViewRef` — marks the archive whose landing should keep the operator's
   *     camera; the style effect consumes it on the archive change.
   */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    let timer: number | null = null;
    const evaluate = () => {
      timer = null;
      if (programmaticMoveRef.current) {
        programmaticMoveRef.current = false;
        return;
      }
      const { coverage, active: current } = status;
      const plan = planFor(map, displayRef.current, {
        programmaticMove: false,
        inFlightTarget: autoSwitchTargetRef.current,
        keepViewArchiveId: autoSwitchKeepViewRef.current,
      });
      const { switchDecision } = plan;
      if (switchDecision.action !== "switch" || switchDecision.targetArchiveId === null) return;
      const candidate = coverage.find((row) => row.archive_id === switchDecision.targetArchiveId);
      if (!candidate) return;
      autoSwitchTargetRef.current = candidate.archive_id;
      autoSwitchKeepViewRef.current = candidate.archive_id;
      logInfo(
        `[chart] viewport over ${candidate.title || candidate.archive_id} — auto-switching from ${
          current?.archive_id ?? "(none)"
        }`,
      );
      void activateInstalledChart(candidate.archive_id).then(({ value, failure: error }) => {
        // Release the pending guard whichever way the request settled, so a missed
        // `chart:changed` broadcast (or a deferred style rebuild) can never wedge auto-switching.
        if (autoSwitchTargetRef.current === candidate.archive_id) {
          autoSwitchTargetRef.current = null;
        }
        if (error || !value) {
          if (autoSwitchKeepViewRef.current === candidate.archive_id) {
            autoSwitchKeepViewRef.current = null;
          }
          logError(`[chart] auto-switch to ${candidate.archive_id} failed: ${error ?? "no record"}`);
        }
        // Re-read the status so the style effect always runs for the new archive even if the
        // backend's broadcast was lost.
        void syncChartStatus();
        // A tier settle that was held while this switch was in flight must not be lost when the
        // switch did not land (an unchanged status re-render is skipped, so the tier effect would
        // not re-run): re-plan from the live view — a no-op when the tiers are unchanged.
        if (error || !value || value.archive_id !== candidate.archive_id) {
          setUnderlayTrigger((count) => count + 1);
        }
      });
    };
    const schedule = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(evaluate, AUTO_SWITCH_DEBOUNCE_MS);
    };
    map.on("moveend", schedule);
    map.on("zoomend", schedule);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      map.off("moveend", schedule);
      map.off("zoomend", schedule);
    };
  }, [status]);

  /**
   * View-derived tiers: the 2-tier MLT underlay and the same-band composited cells are both
   * view-derived — the underlay is only needed while the active cell does not fill the viewport
   * (`chartMltBackdrop.pickMltBackdrop`), the cells are the same-band neighbours the view shows
   * (`chartComposite.selectCompositedCells`) — so one camera settle re-plans both.  This is its
   * own debounced listener rather than a branch of the auto-switch evaluator: the tiers must also
   * follow the programmatic moves the auto-switch evaluator deliberately ignores (`Return to
   * chart` frames the archive with padding, which leaves the viewport wider than the cell).  The
   * bump is the style effect's trigger; the effect re-plans from the live view, and
   * `diffDisplayPlan` compares the measured sources with the plan, so an unchanged selection costs
   * nothing.  The timer and listeners are torn down on unmount or a status change (one timer,
   * cleared).
   */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    let timer: number | null = null;
    const evaluate = () => {
      timer = null;
      const input = {
        active: status.active,
        archives: status.coverage,
        view: readViewSnapshot(map, nowEpochSecs()),
        current: appliedRef.current?.mltBackdropArchiveId ?? null,
      };
      const decision = decideMltBackdrop(input);
      // `logDebug`: one trace line per camera settle (dev builds write it to the log file; release
      // keeps Info).  It names the active archive, the view zoom and every candidate's verdict —
      // including `floor z9 > view z7.5` rejections and the non-MLT row count.
      logDebug(`[chart] MLT backdrop trace — ${describeMltBackdrop(input, decision)}`);
      const next = decision.archive?.archive_id ?? null;
      const applied = appliedRef.current?.mltBackdropArchiveId ?? null;
      const underlayChanged = next !== applied;
      if (underlayChanged) {
        logInfo(
          `[chart] MLT backdrop underlay ${next ?? "off"} (was ${applied ?? "off"}) — ${decision.reason}`,
        );
      }
      // The same-band composited cells share this settle: the selector reads the view, the active
      // band and the set the live map already carries (its sticky slots), and a changed membership
      // re-plans through the same trigger — one debounce, at most one rebuild per camera rest.
      const compositeInput = {
        active: status.active,
        archives: status.coverage,
        view: input.view,
        current: appliedRef.current?.compositedCellIds ?? [],
      };
      const composite = selectCompositedCells(compositeInput);
      logDebug(
        `[chart] composited cells trace — ${describeCompositedCells(compositeInput, composite)}`,
      );
      const nextCells = composite.cells.map((cell) => cell.archive_id);
      const appliedCells = appliedRef.current?.compositedCellIds ?? [];
      const cellsChanged = !sameCellIds(nextCells, appliedCells);
      if (!underlayChanged && !cellsChanged) return;
      // Fix C: while an auto-switch is in flight the incoming `chart:changed` status re-plans with
      // the new archive anyway.  Bumping here would rebuild the style first with the OLD archive
      // and then again with the new one — the double flash.  The status change re-runs this effect
      // (it is in its deps) and `evaluate()` settles the tiers against the new archive.
      if (autoSwitchTargetRef.current !== null) {
        logDebug(
          `[chart] tiers bump held — auto-switch to ${autoSwitchTargetRef.current} in flight`,
        );
        return;
      }
      if (cellsChanged) {
        logInfo(
          `[chart] composited cells ${nextCells.join(",") || "none"} (was ${appliedCells.join(",") || "none"}) — ${composite.reason}`,
        );
      }
      setUnderlayTrigger((count) => count + 1);
    };
    const schedule = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(evaluate, AUTO_SWITCH_DEBOUNCE_MS);
    };
    map.on("moveend", schedule);
    map.on("zoomend", schedule);
    evaluate();
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      map.off("moveend", schedule);
      map.off("zoomend", schedule);
    };
  }, [status]);

  // Publish the steady chart telemetry — the status bar's strip.  The slice is replaced
  // unconditionally, so a transient centre message never freezes what the chart actually shows;
  // it changes only when the archive, the coverage STATE or the sounding unit changes, never per
  // pointer frame (the live cursor/camera readouts stay on the rAF-coalesced HUD above).
  useEffect(() => {
    postChart(chartStatusTelemetry(status.active, coverageState, sounding));
  }, [postChart, status.active, coverageState, sounding]);

  // The chart owns the strip's slice: clear it when this surface unmounts, so nothing inherits a
  // stale archive.
  useEffect(() => {
    return () => postChart({ flags: [], stats: [] });
  }, [postChart]);

  /** An explicit operator action — the only place this view moves the map besides an archive change. */
  function returnToChart(archive: ChartArchiveInfo): void {
    const map = mapRef.current;
    if (!map) return;
    const { min_longitude, min_latitude, max_longitude, max_latitude } = archive.bounds;
    // Our own move: the evaluator ignores the `moveend` it produces.
    programmaticMoveRef.current = true;
    map.fitBounds(
      [
        [min_longitude, min_latitude],
        [max_longitude, max_latitude],
      ],
      { padding: 48, maxZoom: archive.max_zoom },
    );
    logInfo(`[chart] returned to archive ${archive.archive_id}`);
  }

  /**
   * The bottom-right `+` / `−` zoom buttons: one map zoom step (the same step the keyboard `+/−`
   * and the wheel take).  Deliberately NOT marked as a programmatic move — this is an operator
   * gesture, so the viewport's auto-switch and the MLT underlay re-plan evaluate it normally.
   */
  function zoomBy(delta: number): void {
    const map = mapRef.current;
    if (!map) return;
    map.zoomTo(map.getZoom() + delta, { duration: ZOOM_BUTTON_MS });
  }

  /**
   * Eases the chart onto a fix and marks it — the Route Details waypoint card's `WPT NN` badge and a
   * Route Check finding's `Show on chart`.  An operator gesture, not a programmatic move: the
   * viewport's auto-switch evaluates the new centre normally.
   *
   * The zoom matters as much as the centre: a `point_symbols` finding is one small icon on a layer
   * that only draws from the archive's detail floor upward, so easing at the opening zoom showed
   * nothing recognizable.  The camera therefore comes no closer than `FOCUS_TARGET_ZOOM` (capped at
   * the active archive's own `max_zoom`) and the overlay rings the exact coordinate.
   */
  function focusWaypoint(latitude: number, longitude: number): void {
    const map = mapRef.current;
    if (!map) return;
    const maxZoom = statusRef.current.active?.max_zoom;
    const target = Math.max(map.getZoom(), FOCUS_TARGET_ZOOM);
    const zoom = maxZoom === undefined ? target : Math.min(target, Math.max(maxZoom, map.getZoom()));
    map.easeTo({ center: [longitude, latitude], zoom, duration: 400 });
    voyageOverlayRef.current?.setFocus({ lat: latitude, lon: longitude });
    logInfo(
      `[chart] focused ${latitude.toFixed(5)}, ${longitude.toFixed(5)} at z${zoom.toFixed(1)}`,
    );
  }

  /**
   * Fits the chart around the active route's waypoints — the Route Details menu's Fit Route on
   * Chart.  A no-op under one waypoint (there is nothing to fit); like `focusWaypoint` this is an
   * operator gesture, so the viewport's auto-switch evaluates the move normally.  `maxZoom` is the
   * active archive's own so a short route cannot zoom the chart past its detail limit.
   */
  function fitRouteBounds(): void {
    const map = mapRef.current;
    const points = route.waypoints;
    if (!map || points.length < 1) return;
    // shortcut: a plain min/max longitude, so a route that crosses ±180 fits the long way round
    // (the whole world) instead of its short side; upgrade when a route can be planned across the
    // antimeridian.
    let minLon = points[0].lon;
    let maxLon = points[0].lon;
    let minLat = points[0].lat;
    let maxLat = points[0].lat;
    for (const point of points) {
      minLon = Math.min(minLon, point.lon);
      maxLon = Math.max(maxLon, point.lon);
      minLat = Math.min(minLat, point.lat);
      maxLat = Math.max(maxLat, point.lat);
    }
    map.fitBounds(
      [
        [minLon, minLat],
        [maxLon, maxLat],
      ],
      { padding: 48, duration: 400, maxZoom: statusRef.current.active?.max_zoom },
    );
  }

  /**
   * Reads the live map bounds for the catalog's "In current map view" filter.  Called only when
   * the operator ticks the box, so the filter states the bounds that were actually captured — the
   * clamp / antimeridian rule lives in the Sense stage (`chartViewState.ts`).
   */
  function captureViewBounds(): ChartBounds | null {
    const map = mapRef.current;
    if (!map) return null;
    return readViewSnapshot(map, nowEpochSecs()).bounds;
  }

  /**
   * Re-reads the backend chart status.  Handed to `ChartCatalogModal` so an install or activation
   * inside the dialog updates this view's installed-archives list and active chart even if the
   * `chart:changed` broadcast was missed or raced the dialog's own refresh.  Also called by the
   * auto-switch path once an activation settles, so the style effect always sees the new archive.
   */
  async function syncChartStatus(): Promise<void> {
    const { value, failure: error } = await getChartStatus();
    if (error) {
      setFailure(`Chart status unavailable: ${error}`);
    } else if (value && !sameChartStatus(value, statusRef.current)) {
      setStatus(value);
      // Keep the ref current at once: an overlapping refresh that resolves before the next render
      // then compares against this payload and does not hand the effect a duplicate status object.
      statusRef.current = value;
    } else if (value) {
      // Fix B: an unchanged refresh must not hand the style effect a new `status` identity —
      // `status` is one of its dependencies, and a re-run inside a style-load window used to
      // schedule a second `setStyle` (the double flash).
      logDebug("[chart] status refresh unchanged — keeping the current status object");
    }
    // A view-kept marker only applies to the archive that actually became active: when the
    // refreshed status does not show it, drop it so a later activation is framed normally.
    if (
      autoSwitchKeepViewRef.current !== null &&
      value?.active?.archive_id !== autoSwitchKeepViewRef.current
    ) {
      autoSwitchKeepViewRef.current = null;
    }
  }

  /**
   * Toggles the session scale lock for the displayed chart.  Display-first and warn-only: the
   * lock records the chart's metadata-driven zoom band and Decide reports when the view leaves it;
   * it never clamps pan, zoom, overzoom or underzoom.
   */
  function toggleScaleLock(next: boolean): void {
    if (!next) {
      setScaleLock(SCALE_LOCK_OFF);
      return;
    }
    const band = zoomBandFor(status.active);
    if (!status.active || band === null) return;
    setScaleLock({ enabled: true, archiveId: status.active.archive_id, zoomBand: band });
  }

  async function install(): Promise<void> {
    setBusy(true);
    try {
      const picked = await pickFile({ title: "Choose a chart archive", extensions: ["pmtiles"] });
      if (!picked.ok) {
        setFailure(picked.reason ?? "The file picker is unavailable.");
        return;
      }
      if (picked.cancelled || !picked.path) return;
      const result = await activateChartArchive(picked.path);
      if (!result.ok) {
        setFailure(result.reason ?? "The archive could not be activated.");
        return;
      }
      // Re-read the whole status (active archive AND coverage) so the selector and the catalog's
      // installed list see the new archive even if the chart:changed broadcast was missed.
      void syncChartStatus();
      setFailure(null);
    } finally {
      setBusy(false);
    }
  }

  // The chart-derived notices (no archive, backdrop unavailable, coverage fallback, scale-lock
  // warning, overscale) come from the pure Decide module so their copies and ids have one
  // definition; the protocol and failure toasts stay view-local state.  The overscale notice is the
  // measured overscale state gated by the operator's `show_overscale` switch (the preset's toggle).
  const planNotices = useMemo(
    () =>
      chartPlanNotices({
        active: status.active,
        noArchiveReason: status.reason,
        backdrop: status.backdrop,
        backdropReason: status.backdrop_reason,
        coverageState,
        scaleLockViolation,
        overscale: overscale && stylePreset.toggles.overscale,
      }),
    [
      status.active,
      status.reason,
      status.backdrop,
      status.backdrop_reason,
      coverageState,
      scaleLockViolation,
      overscale,
      stylePreset.toggles.overscale,
    ],
  );

  // The polyline scratchpad logs the live draft while previewing; once a polyline finishes (the
  // tool stays armed with an empty draft) it shows that completed polyline so `Copy for Excel`
  // still works on what was just measured.  The association is explicit (`scratchpadPolylineId`)
  // so closing the scratchpad removes that polyline and clears the reference; it never falls back
  // to an older completed polyline after dismissal.
  const scratchpadDraft =
    measureSummary.draft !== null && measureSummary.draft.tool === "polyline"
      ? measureSummary.draft
      : null;
  const scratchpadPolyline = useMemo(() => {
    if (scratchpadPolylineId === null) return null;
    return (
      measureSummary.completed.find(
        (measurement) =>
          measurement.id === scratchpadPolylineId && measurement.tool === "polyline",
      ) ?? null
    );
  }, [measureSummary.completed, scratchpadPolylineId]);
  const scratchpadLegs = scratchpadDraft
    ? scratchpadDraft.legs
    : scratchpadPolyline?.legs ?? [];
  const scratchpadTotal = scratchpadDraft
    ? scratchpadDraft.totalMetres
    : scratchpadPolyline?.totalMetres ?? 0;
  const scratchpadVisible =
    scratchpadOpen && measureSummary.active && measureSummary.tool === "polyline";

  // Associate a newly finished polyline with the open scratchpad; drop the reference if that
  // measurement leaves the summary (e.g. its tag's `×`) so it cannot linger.  A layout effect keeps
  // the association in the same paint as the finish (no empty-frame flicker).
  useLayoutEffect(() => {
    const polylines = measureSummary.completed.filter(
      (measurement) => measurement.tool === "polyline",
    );
    const ids = polylines.map((measurement) => measurement.id);
    if (scratchpadOpen) {
      const added = polylines.find(
        (measurement) => !seenPolylinesRef.current.includes(measurement.id),
      );
      setScratchpadPolylineId((current) => {
        if (added) return added.id;
        return current !== null && !ids.includes(current) ? null : current;
      });
    }
    seenPolylinesRef.current = ids;
  }, [measureSummary.completed, scratchpadOpen]);

  /**
   * The scratchpad `×`: remove its associated polyline through the same overlay removal path the
   * completed tag's `×` uses (`remove(id)`, or `remove(null)` for the active draft), then clear the
   * scratchpad's completed reference and close the modal so nothing associated with it lingers.
   */
  function closeScratchpad(): void {
    if (scratchpadDraft !== null) {
      measureOverlayRef.current?.remove(null);
    } else if (scratchpadPolylineId !== null) {
      measureOverlayRef.current?.remove(scratchpadPolylineId);
    }
    setScratchpadPolylineId(null);
    setScratchpadOpen(false);
  }

  return (
    <div className="chart-view">
      <div className="chart-view__map-frame" ref={frameRef}>
        {/* The chart owns its own pointer source (MapLibre's `contextmenu` event): the window
            context-menu host skips this subtree (`data-context-menu-owner`), so the menu is never
            opened twice. */}
        <div
          className="chart-view__map"
          ref={containerRef}
          role="application"
          aria-label={chartAriaLabel(active, coverageState, display.scheme)}
          data-context-menu-owner="true"
        />
        {/* The adaptive nautical ruler: a sibling of the MapLibre container, measured against
            the centered HUD capsule so it never runs underneath it.  Width and label are written
            imperatively (the bar length IS the scale); it is frameless (ink + scheme halo, no
            plate), segments alternate `--chart-rim` and `--chart-hud-surface` with rim tick
            dividers, and the readout is aria-hidden. */}
        <div className="chart-scale" ref={scaleRef} aria-hidden="true">
          <span className="chart-scale__label" ref={scaleLabelRef}>
            {TELEMETRY_PLACEHOLDER}
          </span>
          <span className="chart-scale__bar" ref={scaleBarRef}>
            {/* Four segments (CHART_SCALE_SEGMENTS) — the gate checks the count and the CSS
                alternates `--chart-rim` / `--chart-hud-surface` with rim tick dividers. */}
            <span className="chart-scale__seg" />
            <span className="chart-scale__seg" />
            <span className="chart-scale__seg" />
            <span className="chart-scale__seg" />
          </span>
        </div>
        {/* The measurement readout tags: a sibling of the MapLibre container, `pointer-events: none`,
            `aria-hidden` telemetry like the HUD.  The live draft tag is always mounted and written
            imperatively (text + `--chart-measure-x`/`-y`); completed tags are rendered from the
            discrete summary state and positioned by the overlay controller on every camera move. */}
        <div className="chart-measure">
          <div className="chart-measure__tag" ref={draftTagRef} data-visible="false" aria-hidden="true">
            <span className="chart-measure__field">
              <span className="chart-measure__label">R</span>
              <span
                className="chart-measure__value chart-measure__value--range"
                ref={draftRangeRef}
              >
                {TELEMETRY_PLACEHOLDER}
              </span>
            </span>
            <span className="chart-measure__divider" aria-hidden="true" />
            <span className="chart-measure__field">
              <span className="chart-measure__label">B</span>
              <span
                className="chart-measure__value chart-measure__value--bearing"
                ref={draftBearingRef}
              >
                {TELEMETRY_PLACEHOLDER}
              </span>
            </span>
            <span className="chart-measure__value chart-measure__value--total" ref={draftTotalRef} />
          </div>
          {measureSummary.completed.map((measurement) => (
            <div
              key={measurement.id}
              className="chart-measure__tag chart-measure__tag--completed"
              data-visible="true"
              ref={(element) => {
                if (element) completedTagRefs.current.set(measurement.id, element);
                else completedTagRefs.current.delete(measurement.id);
              }}
            >
              <span className="chart-measure__value">
                {measurementTagText(measurement, units.distance)}
              </span>
              <Button
                variant="icon"
                size="sm"
                className="chart-measure__close"
                aria-label={`Remove ${measurement.tool === "range_bearing" ? "range & bearing" : "polyline"} measurement`}
                title="Remove measurement"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  measureOverlayRef.current?.remove(measurement.id);
                }}
              >
                <span aria-hidden="true">×</span>
              </Button>
            </div>
          ))}
        </div>
        {scratchpadVisible && (
          <MeasureScratchpad
            frameRef={frameRef}
            legs={scratchpadLegs}
            totalMetres={scratchpadTotal}
            unit={units.distance}
            canFinish={measureSummary.canFinish}
            onFinish={() => measureOverlayRef.current?.finish()}
            onClose={closeScratchpad}
            onNotify={(reason) => postMessage(statusMessage("warning", reason))}
          />
        )}
        {/* The Combined VRM/EBL floating LED readout panels (upper-right default, draggable) and the
            active instance's anchor / range / bearing handles.  The overlay controller writes their
            `--vrm-ebl-x`/`-y` coordinates and live LED digits through refs; pointer capture starts
            via the callbacks below. */}
        <VrmEblLayer
          instances={vrmEbl.state.instances}
          activeId={vrmEbl.state.activeId}
          unit={units.distance}
          onFocus={vrmEbl.actions.focus}
          onClose={vrmEbl.actions.close}
          onHandlePointerDown={(id, kind, event) =>
            vrmEblOverlayRef.current?.beginHandleDrag(id, kind, pointerStart(event))
          }
          onPanelPointerDown={(id, event) =>
            vrmEblOverlayRef.current?.beginPanelDrag(id, pointerStart(event))
          }
        />
        {/* The cursor capsule overlays the map without touching it: it is a sibling of the
            MapLibre container (React never reconciles against MapLibre's own DOM), centered
            along the bottom edge, `pointer-events: none` so pan/zoom pass straight through,
            inset so an edge grip or drawer never covers it, and `aria-hidden` because a live
            pointer value must not be announced.  Slots read Zoom | Lat | Lon | Scale, so the
            cursor pair sits in the middle flanked by the camera readouts. */}
        <div className="chart-hud" ref={hudRef} aria-hidden="true">
          <span className="chart-hud__field">
            <span className="chart-hud__label">Zoom</span>
            <span className="chart-hud__value chart-hud__value--zoom" ref={hudZoomRef}>
              {TELEMETRY_PLACEHOLDER}
            </span>
          </span>
          <span className="chart-hud__divider" aria-hidden="true" />
          <span className="chart-hud__field">
            <span className="chart-hud__label">Lat</span>
            <span className="chart-hud__value chart-hud__value--lat" ref={hudLatRef}>
              {TELEMETRY_PLACEHOLDER}
            </span>
          </span>
          <span className="chart-hud__divider" aria-hidden="true" />
          <span className="chart-hud__field">
            <span className="chart-hud__label">Lon</span>
            <span className="chart-hud__value chart-hud__value--lon" ref={hudLonRef}>
              {TELEMETRY_PLACEHOLDER}
            </span>
          </span>
          <span className="chart-hud__divider" aria-hidden="true" />
          <span className="chart-hud__field">
            <span className="chart-hud__label">Scale</span>
            <span className="chart-hud__value chart-hud__value--scale" ref={hudScaleRef}>
              {TELEMETRY_PLACEHOLDER}
            </span>
          </span>
        </div>

        {/* The chart's notices overlay the map (top-right, shrink-to-fit) instead of sitting in
            flow above the canvas: an appearing/disappearing warning never resizes the full-bleed
            map frame.  They are the warning/fault path (`danger` / `warning`), the informational
            coverage notice, and nothing else. */}
        <div className="ui-notice-stack chart-view__notices">
          {!protocolReady && (
            <Toast variant="danger" title="Chart protocol unavailable">
              maplibre-gl does not expose addProtocol at runtime, so the routepro-tile:// protocol
              could not be registered and no tiles can be served. The reason is in the log file.
            </Toast>
          )}
          {planNotices
            .filter((notice) => notice.id === "chart-none")
            .map((notice) => (
              <Toast key={notice.id} variant={notice.level} title={notice.title}>
                {notice.message}
              </Toast>
            ))}
          {failure && (
            <Toast variant="danger" title="Chart error" onDismiss={() => setFailure(null)}>
              {failure}
            </Toast>
          )}
          {planNotices
            .filter((notice) => notice.id !== "chart-none")
            .map((notice) => (
              <Toast key={notice.id} variant={notice.level} title={notice.title}>
                {notice.message}
              </Toast>
            ))}
        </div>

        {/* The bottom-right zoom buttons: two circular `Button`s (radius `full`) in a token-styled
            `chart-zoom` cluster — a sibling of the MapLibre container, above the status bar and
            clear of the HUD (bottom-centre) and the ruler (bottom-left).  The plate reads the
            scheme-switched `--chart-*` chrome tokens like the HUD; `chart-zoom--transparent` swaps
            the plate for bare glyphs.  Visibility is the persisted `chart_zoom_controls`
            preference. */}
        {zoomControls && (
          <div className="chart-zoom" role="group" aria-label="Map zoom">
            <Button
              variant="secondary"
              size="lg"
              radius="full"
              className="chart-zoom__btn"
              aria-label="Zoom in"
              title="Zoom in"
              onClick={() => zoomBy(1)}
            >
              <span className="ui-btn__glyph" aria-hidden="true">
                +
              </span>
            </Button>
            <Button
              variant="secondary"
              size="lg"
              radius="full"
              className="chart-zoom__btn"
              aria-label="Zoom out"
              title="Zoom out"
              onClick={() => zoomBy(-1)}
            >
              <span className="ui-btn__glyph" aria-hidden="true">
                −
              </span>
            </Button>
          </div>
        )}

        {/* The click-to-inspect panel: a sibling of the MapLibre container, bottom-right, so it
            never fights the HUD (bottom-centre), the ruler (bottom-left) or the notices
            (top-right), and React never reconciles against MapLibre's own DOM.  It states how
            many hits the filters removed rather than silently dropping them. */}
        {inspect && (
          <ChartFeatureInspector
            rows={inspect.rows}
            dropped={inspect.dropped}
            point={inspect.point}
            zoom={inspect.zoom}
            sounding={sounding}
            onClose={() => setInspect(null)}
          />
        )}

        {/* Route-Build mode: the top-centre banner names the route being built and offers the
            one action that leaves the workflow.  `pointer-events: none` on the plate keeps the
            map draggable beneath it; only the Close button takes the pointer. */}
        {route.routeBuildMode && (
          <div className="chart-build-banner" role="status" aria-label="Route builder">
            <span className="chart-build-banner__label">Route Builder Active</span>
            <span className="chart-build-banner__name" title={route.detail?.route.name ?? ""}>
              {route.detail?.route.name ?? ""}
            </span>
            <Button
              variant="secondary"
              size="sm"
              radius="full"
              className="chart-build-banner__close"
              onClick={() => route.exitRouteBuild()}
            >
              Close
            </Button>
          </div>
        )}

        {/* The left floating setup drawer (`ui-standards.md` §4d): a sibling of the MapLibre
            container, anchored to this frame so it overlays the map and never resizes the canvas.
            Its rail carries the top-level modules (Charts, Voyage Planning, Hydro & Met,
            Vessel & Resources, Help & Support); Charts opens four tabs — Display edits the
            persisted `ChartDisplay` state (which also drives the UI theme), Depths & Bathymetry and
            Features & Symbols edit the S-52 preset, Catalog & Overlays holds the archive actions,
            the archive record and the specialty-overlay rows. Vessel & Resources carries the single
            Units surface, Hydro & Met the tide / current stub and Help & Support the Settings /
            Documentation / Support / About shortcuts the retired header used to hold. */}
        <SetupDrawer
          display={display}
          onDisplayChange={onDisplayChange}
          stylePreset={stylePreset}
          onStylePresetChange={onStylePresetChange}
          units={units}
          tides={tides}
          chart={{
            active,
            activeKind: status.active_kind,
            reason: status.reason,
            coverage: coverageState,
            busy,
            onInstall: () => void install(),
            onOpenCatalog: () => setCatalogOpen(true),
            onReturnToChart: () => {
              if (active) returnToChart(active);
            },
            scaleLock: { enabled: scaleLock.enabled, zoomBand: zoomBandFor(active) },
            onScaleLockChange: toggleScaleLock,
            staleAfterDays: catalogStaleAfterDays,
            onStaleAfterDaysChange: onCatalogStaleAfterDaysChange,
            conversionAuto: autoConvert,
            onConversionAutoChange: onAutoConvertChange,
            overlays: overlayResolutions,
            onOverlayVisibilityChange: overlays.onVisibilityChange,
            overlayInspect: overlays.inspect,
            onOverlayInspectChange: overlays.onInspectChange,
          }}
          workspace={{
            onOpenSettings,
            onOpenDocs,
          }}
          zoomControls={zoomControls}
          onZoomControlsChange={onZoomControlsChange}
          onFocusWaypoint={focusWaypoint}
          onFitRoute={fitRouteBounds}
        />

        {/* The catalog-first chart manager: a dedicated dialog opened from the Charts section,
            above the drawer's overlay (Modal backdrop z-index 8000 > drawer 500).  It owns its
            own catalog state and reaches the backend only through the guarded chart door; the
            installed list is the status this view already holds. */}
        <ChartCatalogModal
          open={catalogOpen}
          onClose={() => setCatalogOpen(false)}
          staleAfterDays={catalogStaleAfterDays}
          installed={status.coverage}
          captureViewBounds={captureViewBounds}
          chartsDirectory={status.charts_directory}
          autoConvert={autoConvert}
          onArchivesChanged={syncChartStatus}
        />

        {/* The shared Waypoint Properties sheet: opened by a double-click on a waypoint vertex,
            its Route Details card, or the context menu's Properties command over one; it edits the
            provider's draft. */}
        <WaypointPropertiesModal
          open={route.waypointEditor !== null}
          index={route.waypointEditor}
          waypoint={
            route.waypointEditor !== null ? (route.waypoints[route.waypointEditor] ?? null) : null
          }
          onApply={(next) => {
            if (route.waypointEditor === null) return;
            void route.commitWaypoint(route.waypointEditor, next);
          }}
          onClose={() => route.closeWaypointProperties()}
          onResetOverrides={() => {
            if (route.waypointEditor === null) return;
            void route.commitWaypoints(
              resetWaypointOverrides(route.waypoints, [route.waypointEditor]),
            );
          }}
        />

        {/* The shared-route prompt host: every waypoint edit persists immediately, so a route
            2+ open voyages reference raises the prompt here rather than writing silently. */}
        <SharedRouteSaveHost />

        {/* Route-Build: "Insert waypoint after:" — picks the draft position for the right-clicked
            fix, then inserts there (the array position IS the sequence). */}
        <Modal
          open={insertTarget !== null}
          title="Insert waypoint"
          size="sm"
          onClose={() => {
            setInsertTarget(null);
            setInsertAfter(null);
          }}
          footer={
            <>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setInsertTarget(null);
                  setInsertAfter(null);
                }}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                aria-disabled={insertAfter === null ? "true" : undefined}
                title={insertAfter === null ? "Pick the waypoint to insert after" : undefined}
                onClick={() => {
                  if (!insertTarget || insertAfter === null) return;
                  route.insertWaypoint(insertAfter, insertTarget.latitude, insertTarget.longitude);
                  setInsertTarget(null);
                  setInsertAfter(null);
                }}
              >
                Insert
              </Button>
            </>
          }
        >
          <div className="ui-stack ui-stack--tight">
            <Combobox
              label="Insert waypoint after:"
              value={insertLabel}
              onValueChange={setInsertLabel}
              selectedValue={insertAfter === null ? "" : String(insertAfter)}
              options={route.waypoints.map((row, index) => ({
                value: String(index),
                label: `W${index + 1} ${row.name || "—"}`,
              }))}
              onSelect={(value) => {
                const index = Number(value);
                setInsertAfter(index);
                setInsertLabel(`W${index + 1} ${route.waypoints[index]?.name || "—"}`);
              }}
              emptyMessage="No waypoints yet"
            />
            <p className="ui-hint ui-mono">
              {insertTarget
                ? `${formatLatitude(insertTarget.latitude)} ${formatLongitude(insertTarget.longitude)}`
                : ""}
            </p>
          </div>
        </Modal>
      </div>
    </div>
  );
}
