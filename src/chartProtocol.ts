/**
 * chartProtocol.ts — the `routepro-tile://` MapLibre protocol, served entirely over IPC.
 *
 * MapLibre resolves a tile or glyph URL through a registered protocol handler; this one parses the
 * URL and asks Rust (`src/chart.ts` → `chart_api.rs`) for the bytes.  Nothing here opens a socket:
 * a `routepro-tile://` URL is a NAME, not an origin, and the CSP allows no `http(s)` origin at all.
 *
 * Two measured facts about maplibre-gl 6.22.0 shape this file:
 *
 *   • `addProtocol` IS exported by the runtime bundle (`dist/maplibre-gl.mjs` exports both
 *     `addProtocol` and `removeProtocol`) but the bundled `dist/maplibre-gl.d.ts` declares neither
 *     outside `WorkerGlobalScopeInterface`.  So it is read off the module namespace with the
 *     documented `AddProtocolAction` signature instead of being imported by name, which would not
 *     compile.  `registerChartProtocol` returns `false` when it is missing, and the view shows that
 *     as an error rather than as an empty map.
 *
 *   • Registering the same protocol twice is harmless: the runtime assigns into a plain map
 *     (`REGISTERED_PROTOCOLS[name] = fn`), so React's double-invoked effects cannot throw.
 *
 * The URL shapes:
 *
 *   routepro-tile://{archive_id}/{z}/{x}/{y}                 a vector tile
 *   routepro-tile://glyphs/{fontstack}/{range}.pbf           a glyph range
 */
import * as maplibreRuntime from "maplibre-gl";
import type { AddProtocolAction } from "maplibre-gl";

import { readChartGlyphs, readChartTile } from "./chart";
import { logError, logInfo, logWarn } from "./logging";

/** The protocol name (the part before `://`). */
export const CHART_PROTOCOL = "routepro-tile";

/** What `addProtocol` looks like — the runtime export the bundled typings omit. */
type RegisterProtocol = (name: string, loadFn: AddProtocolAction) => void;

const registerProtocol = (maplibreRuntime as unknown as { addProtocol?: RegisterProtocol })
  .addProtocol;

/** Registered once per page load; repeated calls are a no-op (React StrictMode double-effects). */
let protocolRegistered = false;

const GLYPHS_PREFIX = "glyphs/";

/** Splits a `routepro-tile://` URL into its path segments, or `null` for anything else. */
function pathSegments(url: string): string[] | null {
  const prefix = `${CHART_PROTOCOL}://`;
  if (!url.startsWith(prefix)) return null;
  return url.slice(prefix.length).split("/");
}

/**
 * The protocol handler.
 *
 * A tile that the archive does not hold comes back as a zero-length buffer, which MapLibre renders
 * silently; a real failure is rethrown so MapLibre raises a tile error the view can show.  A glyph
 * range this build does not hold is a zero-length answer too — one uncommon character must not
 * become an error.
 */
export async function chartProtocolHandler(params: {
  url: string;
}): Promise<{ data: ArrayBuffer }> {
  const segments = pathSegments(params.url);
  if (!segments) {
    logError(`[chart] ${params.url} is not a ${CHART_PROTOCOL}:// URL`);
    throw new Error(`not a ${CHART_PROTOCOL}:// URL: ${params.url}`);
  }

  if (segments[0] === GLYPHS_PREFIX.slice(0, -1)) {
    const rangeFile = (segments.pop() ?? "").replace(/\.pbf$/i, "");
    const fontstack = decodeURIComponent(segments.slice(1).join("/"));
    return { data: await readChartGlyphs(fontstack, rangeFile) };
  }

  const [archiveId, z, x, y] = segments;
  const tile = await readChartTile(archiveId, Number(z), Number(x), Number(y));
  return { data: tile };
}

/**
 * Registers the handler once per window.
 *
 * Returns `true` when the protocol is in place.  `false` means the runtime does not export
 * `addProtocol` — a build this view cannot serve tiles with — and the caller must say so.
 */
export function registerChartProtocol(): boolean {
  if (typeof registerProtocol !== "function") {
    logError(
      "[chart] maplibre-gl does not expose addProtocol at runtime — the chart protocol cannot be registered",
    );
    return false;
  }
  // Idempotent across React StrictMode's double-invoked effects: register once per page load and
  // log one registration line, never two for a single runtime.
  if (protocolRegistered) return true;
  registerProtocol(CHART_PROTOCOL, ((params, _abortController) =>
    chartProtocolHandler(params)) as AddProtocolAction);
  protocolRegistered = true;
  logInfo(`[chart] protocol ${CHART_PROTOCOL}:// registered`);
  return true;
}

/** Warns (never throws) when MapLibre asks for a URL that would leave the process. */
export function logExternalRequest(url: string): void {
  logWarn(`[chart] MapLibre requested an external URL (blocked by CSP): ${url}`);
}
