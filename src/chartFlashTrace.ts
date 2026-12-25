/**
 * chartFlashTrace.ts — the dev-only flash-correlation trace (gated, zero release footprint).
 *
 * A "full-screen flash" during a pan/zoom has three possible causes on the live map and the
 * MapLibre event stream names them:
 *   • **full-window rebuild** — `styledata` with `dataType: "style"` (a `setStyle` recreated the
 *     style, dropped every source's tile cache and repaints from the background layer up);
 *   • **partial source reload** — `sourcedata` (`isSourceLoaded` false→true) for one source id with
 *     no `styledata` before it (a composited cell or an underlay covering a region);
 *   • **canvas-only repaint** — `move`/`render` frames with no data event at all (tiles from the
 *     cache).
 *
 * Every line carries the event, the time since attach, the time since the last style rebuild, and
 * a short hash of the applied plan key plus its tier fields — never the plan key itself, which
 * embeds every installed coverage archive id.  `CHART_FLASH_TRACE_ENABLED` is the one switch:
 * when it is `false` (the shipped default) `attachChartFlashTrace` registers **no** listener and
 * returns a no-op disposer, so a release build pays nothing.
 */
import type {
  ErrorEvent,
  Map as MapLibreMap,
  MapSourceDataEvent,
  MapStyleDataEvent,
  MapStyleLoadEvent,
} from "maplibre-gl";

import { logDebug } from "./logging";

/** The one switch.  `false` in the shipped build; set `true` (dev build) to trace a sweep. */
export const CHART_FLASH_TRACE_ENABLED = false;

/** What the trace correlates each event with — the applied display identity, read live. */
export interface FlashTraceIdentity {
  planKey: string;
  active: string | null;
  underlay: string | null;
  cells: readonly string[];
  scheme: string;
}

/** FNV-1a 32-bit hex of the plan key: stable, comparable, and short enough for the log line. */
export function planKeyHash(planKey: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < planKey.length; index += 1) {
    hash ^= planKey.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

function identityText(identity: FlashTraceIdentity): string {
  return (
    `plan=${planKeyHash(identity.planKey)} active=${identity.active ?? "none"} ` +
    `underlay=${identity.underlay ?? "none"} cells=${identity.cells.join(",") || "none"} ` +
    `scheme=${identity.scheme}`
  );
}

/**
 * Subscribes the flash-correlation events on one map and returns the disposer.  Gated: with
 * `CHART_FLASH_TRACE_ENABLED` false it touches nothing.
 */
export function attachChartFlashTrace(
  map: MapLibreMap,
  getIdentity: () => FlashTraceIdentity,
): () => void {
  if (!CHART_FLASH_TRACE_ENABLED) return () => {};
  const startedAt = performance.now();
  let lastStyleRebuildAt: number | null = null;
  let styles = 0;
  let sourceLoads = 0;
  const emit = (event: string, detail: string): void => {
    const now = performance.now();
    const sinceRebuild =
      lastStyleRebuildAt === null ? "none" : `${Math.round(now - lastStyleRebuildAt)}ms`;
    logDebug(
      `[chart] flash-trace +${Math.round(now - startedAt)}ms ${event} ${detail} ` +
        `(since rebuild ${sinceRebuild}, rebuilds ${styles}, source loads ${sourceLoads}) ` +
        identityText(getIdentity()),
    );
  };
  // `style.load` is the full-rebuild marker (a `setStyle` replaced the style: every source's tile
  // cache dropped, the canvas repainted from the background layer up).  `styledata` fires for any
  // style-data change — an incremental `addSource`/`addLayer`/`setPaintProperty` included — so it
  // is traced as activity, never counted as a rebuild.
  const onStyleLoad = (_event: MapStyleLoadEvent): void => {
    styles += 1;
    lastStyleRebuildAt = performance.now();
    emit("style.load", "style replaced (full rebuild)");
  };
  const onStyleData = (_event: MapStyleDataEvent): void => {
    emit("styledata", "dataType=style");
  };
  const onSourceData = (event: MapSourceDataEvent): void => {
    if (event.isSourceLoaded === true) sourceLoads += 1;
    emit(
      "sourcedata",
      `source=${event.sourceId ?? "-"} loaded=${event.isSourceLoaded === true} ` +
        `tile=${event.tile === undefined ? "no" : "yes"}`,
    );
  };
  const onIdle = (): void => emit("idle", "map idle (tiles painted)");
  const onMoveEnd = (): void => emit("moveend", "camera settle");
  const onZoomEnd = (): void => emit("zoomend", "zoom settle");
  const onError = (event: ErrorEvent): void => {
    emit("error", event.error instanceof Error ? event.error.message : String(event.error));
  };
  map.on("style.load", onStyleLoad);
  map.on("styledata", onStyleData);
  map.on("sourcedata", onSourceData);
  map.on("idle", onIdle);
  map.on("moveend", onMoveEnd);
  map.on("zoomend", onZoomEnd);
  map.on("error", onError);
  return () => {
    map.off("style.load", onStyleLoad);
    map.off("styledata", onStyleData);
    map.off("sourcedata", onSourceData);
    map.off("idle", onIdle);
    map.off("moveend", onMoveEnd);
    map.off("zoomend", onZoomEnd);
    map.off("error", onError);
  };
}
