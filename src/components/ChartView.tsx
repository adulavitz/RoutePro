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
import { Map as MapLibreMap, setWorkerUrl, type MapOptions } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
// MapLibre's own stylesheet: the canvas and its controls are laid out by it, and it scopes every
// rule to `.maplibregl-*`.  A dependency's stylesheet is not a second design system (Rule 7) —
// nothing here is styled by it.
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { activateChartArchive, activateInstalledChart, getChartStatus, onChartChanged } from "../chart";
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
import {
  applyChartScheme,
  applyStylePaint,
  buildChartStyle,
  readChartPalette,
} from "../chartStyle";
import { applyChartSymbolImages } from "../chartSymbols";
import { pickFile } from "../fileOps";
import { logError, logInfo } from "../logging";
import { pickChartForView } from "../chartViewSwitch";
import { useStatusActions } from "../status";
import { EMPTY_CHART_STATUS, type ChartArchiveInfo, type ChartBounds, type ChartStatus } from "../types";
import type { SettingsTab } from "./settings";
import { Toast } from "./ui";
import { ChartCatalogModal } from "./ChartCatalogModal";
import { SetupDrawer } from "./SetupDrawer";

// v6: the worker is a module file, so the bundler's `?url` asset has to be handed over explicitly.
setWorkerUrl(workerUrl);

/**
 * How long the camera must be still before the viewport → chart decision runs.  A pan emits a
 * `moveend` per gesture (and `zoomend` beside it); the debounce keeps an inertial pan from
 * asking for a switch on every intermediate stop.
 */
const AUTO_SWITCH_DEBOUNCE_MS = 350;

/** One CSS length custom property in pixels; `0` when it is missing (never an invented literal). */
function cssPx(element: Element, property: string): number {
  const raw = getComputedStyle(element).getPropertyValue(property);
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) && value >= 0 ? value : 0;
}

/** The identity of one built paint state — an archive swap or a scheme change resets it. */
function paintKey(archiveId: string | null, display: ChartDisplay): string {
  return `${archiveId ?? "none"}|${display.scheme}|${display.brightness}`;
}

/**
 * Derives the coverage state from the live map view.
 *
 * Below the archive's minimum zoom the chart source requests no tiles (its `minzoom` clips them),
 * so the backdrop is already what the operator is looking at; outside its bounds the chart source
 * stops requesting tiles for the same reason (`bounds`).
 */
function coverageStateFor(map: MapLibreMap, archive: ChartArchiveInfo): ChartCoverageState {
  if (map.getZoom() < archive.min_zoom) return "below-scale";
  const view = map.getBounds();
  const west = view.getWest();
  const east = view.getEast();
  // A viewport wider than the globe, or one wrapping the antimeridian (west > east), overlaps a
  // non-wrapping archive bounds — never report "outside" for it.
  if (east - west >= 360 || east <= west) return "in";
  const { min_longitude, min_latitude, max_longitude, max_latitude } = archive.bounds;
  const intersects =
    west <= max_longitude &&
    east >= min_longitude &&
    view.getSouth() <= max_latitude &&
    view.getNorth() >= min_latitude;
  return intersects ? "in" : "outside";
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
  onOpenSettings: (tab: SettingsTab) => void;
  onOpenDocs: () => void;
}

export function ChartView({
  display,
  onDisplayChange,
  catalogStaleAfterDays,
  autoConvert,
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
  /** Which archive the map is currently showing — so a repaint never re-centres it. */
  const shownArchiveRef = useRef<string | null>(null);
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
  const appliedRef = useRef<string | null>(null);
  /**
   * The style effect reads the dimmer here, so a brightness change never re-runs `setStyle`.
   * Synced in a layout effect (not during render): a ref write is a side effect, and the layout
   * effect still runs before the passive effects that build the style.
   */
  const displayRef = useRef<ChartDisplay>(display);
  /** Latest change callback for the keyboard bailout, so its listener subscribes once. */
  const onDisplayChangeRef = useRef(onDisplayChange);
  useLayoutEffect(() => {
    displayRef.current = display;
    onDisplayChangeRef.current = onDisplayChange;
  }, [display, onDisplayChange]);
  const [status, setStatus] = useState<ChartStatus>(EMPTY_CHART_STATUS);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [protocolReady, setProtocolReady] = useState(true);
  const [coverageState, setCoverageState] = useState<ChartCoverageState>("in");
  const [catalogOpen, setCatalogOpen] = useState(false);
  const { postChart } = useStatusActions();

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
    void onChartChanged((next) => setStatus(next)).then((off) => {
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
    // The creation style is `buildChartStyle(null, null, [], palette)` — record it as applied so
    // the style effect skips a redundant `setStyle` before the first style finishes loading (and
    // StrictMode's second mount does the same against the fresh map).
    shownArchiveRef.current = null;
    appliedRef.current = paintKey(null, displayRef.current);
    map.on("error", (event) => {
      const message = event.error instanceof Error ? event.error.message : "unknown map error";
      logError(`[chart] map error: ${message}`);
      setFailure(`Chart error: ${message}`);
    });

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

    logInfo("[chart] MapLibre map created");
    return () => {
      cancelAnimationFrame(hudFrame);
      cancelAnimationFrame(scaleFrame);
      resizeObserver?.disconnect();
      map.off("move", scheduleHud);
      map.off("move", scheduleScale);
      map.remove();
      mapRef.current = null;
    };
  }, []);

  const active: ChartArchiveInfo | null = status.active;

  // Rebuild the full style when the archive changes or the S-52 scheme does (the URL carries the
  // archive id; the scheme selects the palette).  Only an archive change moves the view (M1): a
  // scheme change repaints the same tiles, and re-centring would throw away wherever the operator
  // had panned to.  The dimmer never enters this effect — it is paint-only, below.
  //
  // Two honesty guards:
  //   • The first effect run finds the empty map the creation effect just built — skip the
  //     redundant rebuild (there is nothing to repaint yet).
  //   • MapLibre warns (`Unable to perform style diff: Style is not done loading.. Rebuilding the
  //     style from scratch.`) when `setStyle` is called mid-load, so a real rebuild waits for
  //     `style.load` when the current style is still loading; the cleanup removes the listener if
  //     the effect re-runs first (a newer status/scheme wins).
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const scheme = display.scheme;
    const currentDisplay: ChartDisplay = { scheme, brightness: displayRef.current.brightness };
    applyChartScheme(scheme);
    const palette = resolvePalette(readChartPalette(), currentDisplay);
    const current = status.active;
    const archiveId = current?.archive_id ?? null;
    const desiredKey = paintKey(archiveId, currentDisplay);
    const emptyStyle =
      archiveId === null &&
      status.backdrop === null &&
      status.coverage.length === 0 &&
      shownArchiveRef.current === null;
    if (emptyStyle && appliedRef.current === desiredKey) return;
    let cancelled = false;
    const apply = () => {
      if (cancelled) return;
      const archiveChanged = archiveId !== shownArchiveRef.current;
      shownArchiveRef.current = archiveId;
      // `diff: false` forces the full `_updateStyle` path: an inline diff succeeds when the old
      // style is loaded but MapLibre does not emit `style.load` for it, and the symbol pack waits
      // for `style.load` (and we already defer until the current style is loaded, so no mid-load
      // warning either way).  The rebuild is reserved for archive / scheme changes; the dimmer is
      // paint-only.
      map.setStyle(buildChartStyle(current, status.backdrop, status.coverage, palette), {
        diff: false,
      });
      // `setStyle` rebuilds the style without the in-process sprite images, so the pack is
      // re-registered for the new palette (the palette fingerprint skips an unchanged one).
      void applyChartSymbolImages(map, palette, { refresh: true });
      appliedRef.current = paintKey(archiveId, currentDisplay);
      if (current) {
        if (archiveChanged) {
          // View-kept applies only to the archive an auto-switch asked for; the marker is
          // consumed on every archive change so it can never leak into a later activation.
          const autoSwitched = autoSwitchKeepViewRef.current === archiveId;
          autoSwitchKeepViewRef.current = null;
          if (autoSwitched) {
            // Viewport-driven switch: the operator's camera is already over this chart, so keep it
            // exactly where they panned — an auto-switch must not yank the view to the archive's
            // own centre.
            logInfo(`[chart] auto-switched to archive ${current.archive_id} (view kept)`);
          } else {
            // Explicit activation (Use / install / app start): frame the archive.  Mark the move as
            // ours so its `moveend` is not read back as an operator pan.
            programmaticMoveRef.current = true;
            map.jumpTo({
              center: [current.center_longitude, current.center_latitude],
              zoom: Math.max(current.min_zoom, current.center_zoom),
            });
            logInfo(`[chart] view centred on archive ${current.archive_id}`);
          }
        }
        logInfo(`[chart] style built for archive ${current.archive_id} (${scheme})`);
      }
    };
    if (map.isStyleLoaded()) apply();
    else map.once("style.load", apply);
    return () => {
      cancelled = true;
      map.off("style.load", apply);
    };
  }, [status, display.scheme]);

  // The dimmer arrives here as a paint-only update: `applyStylePaint` pushes the colours onto the
  // layers that already exist, so the tiles, the glyph atlas and the camera are untouched.  It is
  // coalesced to one frame and deferred while the style is loading — mutating mid-load re-enters
  // MapLibre's run loop.  A scheme change was already built above, so its key matches and this
  // effect does nothing until the dimmer actually moves.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const key = paintKey(status.active?.archive_id ?? null, display);
    if (appliedRef.current === key) return;
    let cancelled = false;
    let frame = 0;
    const run = () => {
      if (cancelled) return;
      const palette = resolvePalette(readChartPalette(), displayRef.current);
      applyStylePaint(
        map,
        buildChartStyle(status.active, status.backdrop, status.coverage, palette),
      );
      // The dimmer multiplies the sprite colours too: the pack is re-rasterized from the resolved
      // palette when the fingerprint moves, and a no-op palette returns before touching the map.
      void applyChartSymbolImages(map, palette);
      appliedRef.current = key;
      logInfo(
        `[chart] palette applied scheme=${displayRef.current.scheme} brightness=${displayRef.current.brightness}`,
      );
    };
    frame = requestAnimationFrame(() => {
      if (cancelled) return;
      if (!map.isStyleLoaded()) {
        map.once("idle", run);
        return;
      }
      run();
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      map.off("idle", run);
    };
  }, [display, status]);

  // Coverage state: recomputed on every move/zoom, but only a CHANGE re-renders — a pan does not
  // cause a render per frame.  Subscribed here (not inside the map-creation effect) so an archive
  // swap re-evaluates immediately against the new archive's bounds.
  useEffect(() => {
    const map = mapRef.current;
    const archive = status.active;
    if (!map) return;
    if (!archive) {
      setCoverageState("in");
      return;
    }
    const update = () => {
      const next = coverageStateFor(map, archive);
      setCoverageState((previous) => (previous === next ? previous : next));
    };
    // MapLibre's `move` fires during panning AND zooming (and on a `jumpTo`/`fitBounds`), so it is
    // the single event the coverage state needs; subscribing to `zoom` as well would run the
    // derivation twice per zoom frame.
    map.on("move", update);
    update();
    return () => {
      map.off("move", update);
    };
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
      if (autoSwitchTargetRef.current !== null) return;
      const { coverage, active: current } = status;
      if (coverage.length === 0) return;
      const center = map.getCenter();
      const candidate = pickChartForView(
        coverage,
        { longitude: center.lng, latitude: center.lat },
        map.getZoom(),
        captureViewBounds(),
      );
      if (!candidate || candidate.archive_id === current?.archive_id) return;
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
        syncChartStatus();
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

  // Publish the steady chart telemetry — the status bar's strip.  The slice is replaced
  // unconditionally, so a transient centre message never freezes what the chart actually shows;
  // it changes only when the archive or the coverage STATE changes, never per pointer frame (the
  // live cursor/camera readouts stay on the rAF-coalesced HUD above).
  useEffect(() => {
    postChart(chartStatusTelemetry(status.active, coverageState));
  }, [postChart, status.active, coverageState]);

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
   * Reads the live map bounds for the catalog's "In current map view" filter.  Called only when
   * the operator ticks the box, so the filter states the bounds that were actually captured.  A
   * wrapped or world-wide viewport answers the whole world (never an inverted box).
   */
  function captureViewBounds(): ChartBounds | null {
    const map = mapRef.current;
    if (!map) return null;
    const view = map.getBounds();
    const west = view.getWest();
    const east = view.getEast();
    if (east - west >= 360 || east <= west) {
      return {
        min_longitude: -180,
        min_latitude: -85.0511,
        max_longitude: 180,
        max_latitude: 85.0511,
      };
    }
    return {
      min_longitude: Math.max(-180, Math.min(180, west)),
      min_latitude: Math.max(-90, Math.min(90, view.getSouth())),
      max_longitude: Math.max(-180, Math.min(180, east)),
      max_latitude: Math.max(-90, Math.min(90, view.getNorth())),
    };
  }

  /**
   * Re-reads the backend chart status.  Handed to `ChartCatalogModal` so an install or activation
   * inside the dialog updates this view's installed-archives list and active chart even if the
   * `chart:changed` broadcast was missed or raced the dialog's own refresh.  Also called by the
   * auto-switch path once an activation settles, so the style effect always sees the new archive.
   */
  function syncChartStatus(): void {
    void getChartStatus().then(({ value, failure: error }) => {
      if (error) setFailure(`Chart status unavailable: ${error}`);
      else if (value) setStatus(value);
      // A view-kept marker only applies to the archive that actually became active: when the
      // refreshed status does not show it, drop it so a later activation is framed normally.
      if (
        autoSwitchKeepViewRef.current !== null &&
        value?.active?.archive_id !== autoSwitchKeepViewRef.current
      ) {
        autoSwitchKeepViewRef.current = null;
      }
    });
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
      syncChartStatus();
      setFailure(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="chart-view">
      <div className="chart-view__map-frame" ref={frameRef}>
        <div
          className="chart-view__map"
          ref={containerRef}
          role="application"
          aria-label={chartAriaLabel(active, coverageState, display.scheme)}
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
          {!active && status.reason && (
            <Toast variant="warning" title="No chart archive">
              {status.reason}
            </Toast>
          )}
          {failure && (
            <Toast variant="danger" title="Chart error" onDismiss={() => setFailure(null)}>
              {failure}
            </Toast>
          )}
          {status.backdrop === null && status.backdrop_reason && (
            <Toast variant="warning" title="Offline land backdrop unavailable">
              {status.backdrop_reason}
            </Toast>
          )}
          {active && coverageState !== "in" && (
            <Toast variant="info" title="Showing the offline land backdrop">
              {coverageNotice(active, coverageState)}
            </Toast>
          )}
        </div>

        {/* The left floating setup drawer (`ui-standards.md` §4d): a sibling of the MapLibre
            container, anchored to this frame so it overlays the map and never resizes the canvas.
            Its Display section edits the persisted `ChartDisplay` state (which also drives the UI
            theme); Charts is the archive record and its two actions; Workspace carries the
            Settings / Documentation / Support / About shortcuts the retired header used to hold. */}
        <SetupDrawer
          display={display}
          onDisplayChange={onDisplayChange}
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
          }}
          workspace={{
            onOpenSettings,
            onOpenDocs,
          }}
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
      </div>
    </div>
  );
}
