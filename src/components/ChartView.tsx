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
 *   • **WebGL2 is required.**  v6 throws `GPUInitializationError` when WebGL2 is unavailable (a VM,
 *     a blocked GPU); that is caught here and shown as a sentence instead of a blank canvas.
 *
 *   • **A tile error is visible.**  MapLibre's `error` event is recorded and painted as a danger
 *     notice; a missing tile is NOT an error (the handler answers an empty buffer), so the banner
 *     means a real failure rather than an empty stretch of ocean.
 *
 *   • **The theme is applied before the tokens are read.**  React runs child effects before the
 *     parent's, so `App`'s `applyTheme` effect has not run when this component first rebuilds the
 *     style; `applyTheme(theme)` is idempotent, so calling it here first guarantees the paint reads
 *     the palette that is actually on screen.
 */
import { Map as MapLibreMap, setWorkerUrl, type MapOptions } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
// MapLibre's own stylesheet: the canvas and its controls are laid out by it, and it scopes every
// rule to `.maplibregl-*`.  A dependency's stylesheet is not a second design system (Rule 7) —
// nothing here is styled by it.
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";

import { activateChartArchive, getChartStatus, onChartChanged } from "../chart";
import { logExternalRequest, registerChartProtocol } from "../chartProtocol";
import { buildChartStyle } from "../chartStyle";
import { pickFile } from "../fileOps";
import { logError, logInfo } from "../logging";
import { applyTheme } from "../theme";
import { EMPTY_CHART_STATUS, type ChartArchiveInfo, type ChartStatus, type Theme } from "../types";
import { Badge, Button, Toast } from "./ui";

// v6: the worker is a module file, so the bundler's `?url` asset has to be handed over explicitly.
setWorkerUrl(workerUrl);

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

/** The map's accessible name, including the fallback state when there is one. */
function chartAriaLabel(archive: ChartArchiveInfo | null, state: CoverageState): string {
  if (!archive) return "Depth chart (no archive installed)";
  if (state === "in") return `Depth chart: ${archive.title}`;
  return `Depth chart: ${archive.title} — ${coverageNotice(archive, state)} Showing the offline land backdrop.`;
}

export interface ChartViewProps {
  /** The live theme — the style is rebuilt from the tokens whenever it changes. */
  theme: Theme;
}

export function ChartView({ theme }: ChartViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  /** Which archive the map is currently showing — so a theme change does not re-centre it. */
  const shownArchiveRef = useRef<string | null>(null);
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
    const options: MapOptions = {
      container,
      style: buildChartStyle(null, null, []),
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
    map.on("error", (event) => {
      const message = event.error instanceof Error ? event.error.message : "unknown map error";
      logError(`[chart] map error: ${message}`);
      setFailure(`Chart error: ${message}`);
    });
    logInfo("[chart] MapLibre map created");
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  const active: ChartArchiveInfo | null = status.active;

  // Rebuild the style on a theme change or an archive swap (the URL carries the archive id).
  // Only an archive change moves the view: a theme toggle repaints the same tiles, and re-centring
  // there would throw away wherever the operator had panned to (M1).
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    applyTheme(theme);
    const current = status.active;
    const archiveId = current?.archive_id ?? null;
    const archiveChanged = archiveId !== shownArchiveRef.current;
    shownArchiveRef.current = archiveId;
    map.setStyle(buildChartStyle(current, status.backdrop, status.coverage));
    if (current) {
      if (archiveChanged) {
        map.jumpTo({
          center: [current.center_longitude, current.center_latitude],
          zoom: Math.max(current.min_zoom, current.center_zoom),
        });
        logInfo(`[chart] view centred on archive ${current.archive_id}`);
      }
      logInfo(`[chart] style built for archive ${current.archive_id}`);
    }
  }, [status, theme]);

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
              <Badge variant="info">{active.title}</Badge>
              <Badge variant="neutral">{active.archive_id}</Badge>
              <Badge variant="neutral">
                z{active.min_zoom}–{active.max_zoom}
              </Badge>
              <Badge variant="neutral">{active.archive_tile_compression}</Badge>
              {active.has_soundings ? <Badge variant="success">soundings</Badge> : null}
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

      <div
        className="chart-view__map"
        ref={containerRef}
        role="application"
        aria-label={chartAriaLabel(active, coverageState)}
      />

      {active && (
        <p className="chart-view__note">
          Chart data: NOAA ENC (S-57) · soundings in metres on SOUNDG.DEPTH · {datumNote(active)} ·{" "}
          {active.vector_layers.length} layer(s) · tiles from the local archive, no network
        </p>
      )}
    </div>
  );
}
