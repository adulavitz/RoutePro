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
 *   • **The scale bar is MapLibre's own `ScaleControl`.**  Mounted once at `bottom-left` with
 *     `unit: "nautical"` (the v6 `ScaleControlOptions.unit`), so the ruler speaks nautical miles;
 *     it is styled from the HUD tokens in `App.css` and removed with the map by `map.remove()`.
 *
 *   • **WebGL2 is required.**  v6 throws `GPUInitializationError` when WebGL2 is unavailable (a VM,
 *     a blocked GPU); that is caught here and shown as a sentence instead of a blank canvas.
 *
 *   • **A tile error is visible.**  MapLibre's `error` event is recorded and painted as a danger
 *     notice; a missing tile is NOT an error (the handler answers an empty buffer), so the banner
 *     means a real failure rather than an empty stretch of ocean.
 *
 *   • **The scheme is applied before the palette is read.**  `applyChartScheme` sets
 *     `data-chart-scheme` on <html> and `readChartPalette()` resolves the `--chart-*` tokens right
 *     after it, so the paint reads the scheme that is actually on screen — the chart is a display
 *     scheme, independent of the window theme.  Scheme and brightness changes reach the live map
 *     through `applyStylePaint` (`setPaintProperty` only): `setStyle` is reserved for an archive
 *     change, and calling it here would rebuild the style and re-lay out every symbol on the
 *     first switch.
 */
import { Map as MapLibreMap, ScaleControl, setWorkerUrl, type MapOptions } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
// MapLibre's own stylesheet: the canvas and its controls are laid out by it, and it scopes every
// rule to `.maplibregl-*`.  A dependency's stylesheet is not a second design system (Rule 7) —
// nothing here is styled by it.
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { activateChartArchive, getChartStatus, onChartChanged } from "../chart";
import {
  BRIGHTNESS_PRESETS,
  DEFAULT_CHART_DISPLAY,
  resolvePalette,
  withScheme,
  type BrightnessPreset,
  type ChartDisplay,
  type ColorScheme,
} from "../chartPalette";
import { logExternalRequest, registerChartProtocol } from "../chartProtocol";
import {
  TELEMETRY_PLACEHOLDER,
  formatLatitude,
  formatLongitude,
  formatScale,
  formatZoom,
} from "../chartTelemetry";
import {
  applyChartScheme,
  applyStylePaint,
  buildChartStyle,
  readChartPalette,
} from "../chartStyle";
import { pickFile } from "../fileOps";
import { logError, logInfo } from "../logging";
import { EMPTY_CHART_STATUS, type ChartArchiveInfo, type ChartStatus } from "../types";
import { Badge, Button, RadioGroup, Toast, type RadioOption } from "./ui";
import { SetupDrawer } from "./SetupDrawer";

// v6: the worker is a module file, so the bundler's `?url` asset has to be handed over explicitly.
setWorkerUrl(workerUrl);

/** The S-52 display schemes the style supports — mirrors tile57's `Scheme`. */
const SCHEME_OPTIONS: ReadonlyArray<RadioOption<ColorScheme>> = [
  { value: "day", label: "Day" },
  { value: "dusk", label: "Dusk" },
  { value: "night", label: "Night" },
];

/** The dimmer presets (the curated set has no slider; Rule 7). */
const BRIGHTNESS_OPTIONS: ReadonlyArray<RadioOption<BrightnessPreset>> = BRIGHTNESS_PRESETS.map(
  ({ value, label }) => ({ value, label }),
);

/** Which preset a clamped brightness corresponds to — the control's `value` must match one. */
function brightnessPreset(brightness: number): BrightnessPreset {
  return BRIGHTNESS_PRESETS.find((option) => Number(option.value) === brightness)?.value ?? "1";
}

/** The identity of one built paint state — an archive swap or a scheme change resets it. */
function paintKey(archiveId: string | null, display: ChartDisplay): string {
  return `${archiveId ?? "none"}|${display.scheme}|${display.brightness}`;
}

/** Which part of the fallback the view is in — derived from the live map, never a mode flag. */
type CoverageState = "in" | "below-scale" | "outside";

/**
 * Derives the coverage state from the live map view.
 *
 * Below the archive's minimum zoom the chart source requests no tiles (its `minzoom` clips them),
 * so the backdrop is already what the operator is looking at; outside its bounds the chart source
 * stops requesting tiles for the same reason (`bounds`).
 */
function coverageStateFor(map: MapLibreMap, archive: ChartArchiveInfo): CoverageState {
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

/** One sentence explaining the state — shared by the notice and the map's accessible name. */
function coverageNotice(archive: ChartArchiveInfo, state: CoverageState): string {
  if (state === "below-scale") {
    return `Zoomed below this chart's minimum scale — chart detail starts at z${archive.min_zoom}.`;
  }
  if (state === "outside") {
    return "The view is outside this chart's bounds — chart detail is inside the outlined coverage.";
  }
  return "Chart detail is in view.";
}

/** The map's accessible name, including the scheme and the fallback state when there is one. */
function chartAriaLabel(
  archive: ChartArchiveInfo | null,
  state: CoverageState,
  scheme: ColorScheme,
): string {
  if (!archive) return "Depth chart (no archive installed)";
  if (state === "in") return `Depth chart: ${archive.title} — ${scheme} palette`;
  return `Depth chart: ${archive.title} — ${coverageNotice(archive, state)} Showing the offline land backdrop. ${scheme} palette.`;
}

/**
 * The chart surface.  It takes no props: its display scheme and dimmer are the chart's own state
 * (the S-52 Day / Dusk / Night choice is a chart setting, not a window preference), so a light or
 * dark toggle in the header never rebuilds the style or touches the map.
 */
export function ChartView() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  /** The HUD's four fixed slots — written directly in an rAF, never through React state. */
  const hudLatRef = useRef<HTMLSpanElement | null>(null);
  const hudLonRef = useRef<HTMLSpanElement | null>(null);
  const hudZoomRef = useRef<HTMLSpanElement | null>(null);
  const hudScaleRef = useRef<HTMLSpanElement | null>(null);
  /** Which archive the map is currently showing — so a repaint never re-centres it. */
  const shownArchiveRef = useRef<string | null>(null);
  /** The paint state the live map already carries — what the paint-only effect compares against. */
  const appliedRef = useRef<string | null>(null);
  const [display, setDisplay] = useState<ChartDisplay>(DEFAULT_CHART_DISPLAY);
  /**
   * The style effect reads the dimmer here, so a brightness change never re-runs `setStyle`.
   * Synced in a layout effect (not during render): a ref write is a side effect, and the layout
   * effect still runs before the passive effects that build the style.
   */
  const displayRef = useRef<ChartDisplay>(display);
  useLayoutEffect(() => {
    displayRef.current = display;
  }, [display]);
  const [status, setStatus] = useState<ChartStatus>(EMPTY_CHART_STATUS);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [protocolReady, setProtocolReady] = useState(true);
  const [coverageState, setCoverageState] = useState<CoverageState>("in");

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
    // The nautical distance ruler (MapLibre's own control): mounted once, removed with the map.
    // `unit: "nautical"` is the v6 option (`ScaleControlOptions.unit`); `maxWidth` keeps its
    // 100 px default.  Its DOM sits inside the MapLibre container and is styled from the HUD
    // tokens in `App.css`, so it follows Day / Dusk / Night with no React state of its own.
    map.addControl(new ScaleControl({ unit: "nautical" }), "bottom-left");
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

    logInfo("[chart] MapLibre map created");
    return () => {
      cancelAnimationFrame(hudFrame);
      map.off("move", scheduleHud);
      map.remove();
      mapRef.current = null;
    };
  }, []);

  const active: ChartArchiveInfo | null = status.active;

  // Rebuild the full style when the archive changes or the S-52 scheme does (the URL carries the
  // archive id; the scheme selects the palette).  Only an archive change moves the view (M1): a
  // scheme change repaints the same tiles, and re-centring would throw away wherever the operator
  // had panned to.  The dimmer never enters this effect — it is paint-only, below.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const scheme = display.scheme;
    const currentDisplay: ChartDisplay = { scheme, brightness: displayRef.current.brightness };
    applyChartScheme(scheme);
    const palette = resolvePalette(readChartPalette(), currentDisplay);
    const current = status.active;
    const archiveId = current?.archive_id ?? null;
    const archiveChanged = archiveId !== shownArchiveRef.current;
    shownArchiveRef.current = archiveId;
    map.setStyle(buildChartStyle(current, status.backdrop, status.coverage, palette));
    appliedRef.current = paintKey(archiveId, currentDisplay);
    if (current) {
      if (archiveChanged) {
        map.jumpTo({
          center: [current.center_longitude, current.center_latitude],
          zoom: Math.max(current.min_zoom, current.center_zoom),
        });
        logInfo(`[chart] view centred on archive ${current.archive_id}`);
      }
      logInfo(`[chart] style built for archive ${current.archive_id} (${scheme})`);
    }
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

  /** An explicit operator action — the only place this view moves the map besides an archive change. */
  function returnToChart(archive: ChartArchiveInfo): void {
    const map = mapRef.current;
    if (!map) return;
    const { min_longitude, min_latitude, max_longitude, max_latitude } = archive.bounds;
    map.fitBounds(
      [
        [min_longitude, min_latitude],
        [max_longitude, max_latitude],
      ],
      { padding: 48, maxZoom: archive.max_zoom },
    );
    logInfo(`[chart] returned to archive ${archive.archive_id}`);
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
      const info = result.info;
      if (info) setStatus((previous) => ({ ...previous, active: info, reason: null }));
      setFailure(null);
    } finally {
      setBusy(false);
    }
  }

  // A datum is only stated when the archive records one — never a plausible default (Rule 8).
  function datumNote(archive: ChartArchiveInfo): string {
    if (archive.sounding_datum) return `Sounding datum ${archive.sounding_datum}`;
    return "Sounding datum: not recorded in this cell";
  }

  return (
    <div className="chart-view">
      <div className="chart-view__bar">
        <div className="chart-view__facts">
          {active ? (
            <>
              {/* Read-only archive metadata is telemetry (ui-standards §7): plain text with
                  hairline dividers and at most a status lamp.  `Badge` stays for the warning
                  states below — those are the actionable/fault chrome. */}
              <span className="chart-view__fact chart-view__fact--title">{active.title}</span>
              <span className="chart-view__divider" aria-hidden="true" />
              <span className="chart-view__fact">
                ID <span className="chart-view__fact-value">{active.archive_id}</span>
              </span>
              <span className="chart-view__divider" aria-hidden="true" />
              <span className="chart-view__fact">
                z<span className="chart-view__fact-value">{active.min_zoom}–{active.max_zoom}</span>
              </span>
              <span className="chart-view__divider" aria-hidden="true" />
              <span className="chart-view__fact">{active.archive_tile_compression}</span>
              {active.has_soundings ? (
                <>
                  <span className="chart-view__divider" aria-hidden="true" />
                  <span className="chart-view__fact">
                    <span className="chart-view__lamp chart-view__lamp--ok" aria-hidden="true" />
                    soundings
                  </span>
                </>
              ) : null}
              {coverageState === "below-scale" ? (
                <Badge variant="warning">Below chart scale — z &lt; {active.min_zoom}</Badge>
              ) : null}
              {coverageState === "outside" ? (
                <Badge variant="warning">Outside chart coverage</Badge>
              ) : null}
            </>
          ) : (
            <Badge variant="warning">No chart archive</Badge>
          )}
        </div>
        <div className="chart-view__actions">
          {active && coverageState !== "in" ? (
            <Button
              variant="secondary"
              size="sm"
              radius="lg"
              onClick={() => returnToChart(active)}
            >
              Return to chart
            </Button>
          ) : null}
          <Button variant="primary" radius="lg" disabled={busy} onClick={() => void install()}>
            {active ? "Swap chart archive…" : "Install chart archive…"}
          </Button>
        </div>
      </div>

      {/* The S-52 display scheme and its dimmer: chart settings, so they live on the chart surface
          and are composed from the curated `RadioGroup` (Rule 7 — no slider primitive exists, and
          three presets answer the wheelhouse case without adding one). */}
      <div className="chart-view__controls">
        <RadioGroup<ColorScheme>
          name="chart-scheme"
          label="Chart colour scheme"
          value={display.scheme}
          options={SCHEME_OPTIONS}
          onChange={(scheme) => setDisplay((previous) => withScheme(scheme, previous.brightness))}
        />
        <RadioGroup<BrightnessPreset>
          name="chart-brightness"
          label="Chart brightness"
          value={brightnessPreset(display.brightness)}
          options={BRIGHTNESS_OPTIONS}
          disabled={display.scheme === "night"}
          onChange={(preset) =>
            setDisplay((previous) => withScheme(previous.scheme, Number(preset)))
          }
        />
      </div>
      {display.scheme === "night" ? (
        <p className="chart-view__note">
          Night is already the dimmest S-52 palette — the dimmer is off.
        </p>
      ) : null}

      {!protocolReady && (
        <Toast variant="danger" title="Chart protocol unavailable">
          maplibre-gl does not expose addProtocol at runtime, so the routepro-tile:// protocol could
          not be registered and no tiles can be served. The reason is in the log file.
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

      <div className="chart-view__map-frame">
        <div
          className="chart-view__map"
          ref={containerRef}
          role="application"
          aria-label={chartAriaLabel(active, coverageState, display.scheme)}
        />
        {/* The cursor capsule overlays the map without touching it: it is a sibling of the
            MapLibre container (React never reconciles against MapLibre's own DOM), centered
            along the bottom edge, `pointer-events: none` so pan/zoom pass straight through,
            inset so an edge grip or drawer never covers it, and `aria-hidden` because a live
            pointer value must not be announced.  Slots read Zoom | Lat | Lon | Scale, so the
            cursor pair sits in the middle flanked by the camera readouts. */}
        <div className="chart-hud" aria-hidden="true">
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

        {/* The left floating setup drawer (`ui-standards.md` §4d): a sibling of the MapLibre
            container, anchored to this frame so it overlays the map and never resizes the canvas. */}
        <SetupDrawer />
      </div>

      {active && (
        <p className="chart-view__note">
          Chart data: NOAA ENC (S-57) · soundings in metres on SOUNDG.DEPTH · {datumNote(active)} ·{" "}
          {active.vector_layers.length} layer(s) · palette {display.scheme}
          {display.brightness < 1 ? ` at ${Math.round(display.brightness * 100)}%` : ""} · tiles
          from the local archive, no network
        </p>
      )}
    </div>
  );
}
