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
import { blankChartStyle, buildChartStyle } from "../chartStyle";
import { pickFile } from "../fileOps";
import { logError, logInfo } from "../logging";
import { applyTheme } from "../theme";
import { EMPTY_CHART_STATUS, type ChartArchiveInfo, type ChartStatus, type Theme } from "../types";
import { Badge, Button, Toast } from "./ui";

// v6: the worker is a module file, so the bundler's `?url` asset has to be handed over explicitly.
setWorkerUrl(workerUrl);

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
      style: blankChartStyle(),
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
  // there would throw away wherever the operator had panned to.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    applyTheme(theme);
    const current = status.active;
    const archiveId = current?.archive_id ?? null;
    const archiveChanged = archiveId !== shownArchiveRef.current;
    shownArchiveRef.current = archiveId;
    if (current) {
      map.setStyle(buildChartStyle(current));
      if (archiveChanged) {
        map.jumpTo({
          center: [current.center_longitude, current.center_latitude],
          zoom: Math.max(current.min_zoom, current.center_zoom),
        });
        logInfo(`[chart] view centred on archive ${current.archive_id}`);
      }
      logInfo(`[chart] style built for archive ${current.archive_id}`);
    } else {
      map.setStyle(blankChartStyle());
    }
  }, [status, theme]);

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
            </>
          ) : (
            <Badge variant="warning">No chart archive</Badge>
          )}
        </div>
        <Button variant="primary" radius="lg" disabled={busy} onClick={() => void install()}>
          {active ? "Swap chart archive…" : "Install chart archive…"}
        </Button>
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

      <div
        className="chart-view__map"
        ref={containerRef}
        role="application"
        aria-label={active ? `Depth chart: ${active.title}` : "Depth chart (no archive installed)"}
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
