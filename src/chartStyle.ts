/**
 * chartStyle.ts — the MapLibre style for a chart archive, built from the design tokens.
 *
 * Three rules the style obeys, all of them consequences of Rule 7 and Rule 6:
 *
 *   • **No colour of its own.**  Every paint value is read from `src/styles/theme.css` through
 *     `getComputedStyle`, so the chart follows the light/dark theme like the rest of the window and
 *     there is no second palette to drift.  A token that is missing is logged and painted
 *     `transparent` — an honest blank, never an invented colour.
 *
 *   • **No URL that leaves the process.**  Tiles come from `routepro-tile://{archive_id}/{z}/{x}/{y}`
 *     (the archive id is the cache key, so a swap changes the URL) and glyphs from
 *     `routepro-tile://glyphs/{fontstack}/{range}.pbf` — both served over the guarded IPC bridge.
 *     There is no sprite, no remote style, no attribution image.
 *
 *   • **Only the layers the archive actually carries.**  The style is filtered against
 *     `archive.vector_layers`, so a harbour-only archive does not produce "source layer not found"
 *     warnings.
 */
import type { MapOptions } from "maplibre-gl";

import { logWarn } from "./logging";
import type { ChartArchiveInfo } from "./types";

/** The style type the `Map` constructor accepts — `StyleSpecification` is not exported by name. */
export type ChartStyle = Exclude<NonNullable<MapOptions["style"]>, string>;

/** The one font stack the backend embeds glyphs for (`src-tauri/src/chart_glyphs.rs`). */
export const CHART_FONT_STACK = "Noto Sans Regular";

/** The glyphs URL template — `.pbf` is part of the template, not appended by MapLibre. */
export const CHART_GLYPHS_URL = "routepro-tile://glyphs/{fontstack}/{range}.pbf";

/** Reads one design token from the live stylesheet, complaining when it is absent. */
function token(name: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  if (value) return value;
  logWarn(`[chartStyle] design token ${name} is not defined — painting it transparent`);
  return "transparent";
}

/** A one-layer, source-less style: what the map shows before an archive is active. */
export function blankChartStyle(): ChartStyle {
  return {
    version: 8,
    sources: {},
    layers: [
      {
        id: "background",
        type: "background",
        paint: { "background-color": token("--surface-canvas") },
      },
    ],
  };
}

/**
 * The style for one archive.
 *
 * `archive.archive_id` appears in the tile URL on purpose: MapLibre caches by URL, so a swap to a
 * different archive must produce a different URL or the old tiles would survive the swap.
 */
export function buildChartStyle(archive: ChartArchiveInfo): ChartStyle {
  const sea = token("--surface-canvas");
  const land = token("--surface-raised");
  const landEdge = token("--border-strong");
  const contour = token("--border");
  const accent = token("--accent");
  const accentBright = token("--accent-bright");
  const text = token("--text");
  const textDim = token("--text-dim");
  const danger = token("--danger");
  const warning = token("--warning");

  const layers: ChartStyle["layers"] = [
    { id: "background", type: "background", paint: { "background-color": sea } },
    {
      // Depth areas: a step on DRVAL1, so shallow water reads stronger than deep water.
      id: "depare",
      type: "fill",
      source: "chart",
      "source-layer": "depare",
      paint: {
        "fill-color": accentBright,
        "fill-opacity": ["step", ["get", "DRVAL1"], 0.34, 10, 0.24, 30, 0.14, 100, 0.08],
      },
    },
    {
      id: "lndare",
      type: "fill",
      source: "chart",
      "source-layer": "lndare",
      paint: { "fill-color": land, "fill-outline-color": landEdge },
    },
    {
      id: "depcnt",
      type: "line",
      source: "chart",
      "source-layer": "depcnt",
      paint: { "line-color": contour, "line-width": 0.7, "line-opacity": 0.8, "line-dasharray": [3, 2] },
    },
    {
      id: "depcnt-label",
      type: "symbol",
      source: "chart",
      "source-layer": "depcnt",
      minzoom: 11,
      layout: {
        "text-field": ["to-string", ["get", "VALDCO"]],
        "text-font": [CHART_FONT_STACK],
        "text-size": 10,
      },
      paint: { "text-color": textDim, "text-halo-color": sea, "text-halo-width": 1 },
    },
    {
      id: "uwtroc",
      type: "circle",
      source: "chart",
      "source-layer": "uwtroc",
      paint: {
        "circle-color": danger,
        "circle-radius": 2.4,
        "circle-stroke-color": sea,
        "circle-stroke-width": 0.6,
      },
    },
    {
      id: "obstrn",
      type: "circle",
      source: "chart",
      "source-layer": "obstrn",
      paint: { "circle-color": danger, "circle-radius": 2.6, "circle-opacity": 0.9 },
    },
    {
      id: "bcnsp",
      type: "circle",
      source: "chart",
      "source-layer": "bcnsp",
      paint: {
        "circle-color": warning,
        "circle-radius": 3,
        "circle-stroke-color": sea,
        "circle-stroke-width": 0.8,
      },
    },
    {
      id: "lights",
      type: "circle",
      source: "chart",
      "source-layer": "lights",
      paint: {
        "circle-color": accent,
        "circle-radius": 3.4,
        "circle-stroke-color": accentBright,
        "circle-stroke-width": 1,
      },
    },
    {
      // Soundings: the point is the depth, so the text IS the value — never a formatted guess.
      id: "soundg",
      type: "circle",
      source: "chart",
      "source-layer": "soundg",
      paint: {
        "circle-color": accentBright,
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 13, 1.2, 15, 2],
        "circle-opacity": 0.85,
      },
    },
    {
      id: "soundg-label",
      type: "symbol",
      source: "chart",
      "source-layer": "soundg",
      minzoom: 14,
      layout: {
        "text-field": ["to-string", ["get", "DEPTH"]],
        "text-font": [CHART_FONT_STACK],
        "text-size": 10,
        "text-anchor": "top",
        "text-offset": [0, 0.5],
      },
      paint: { "text-color": text, "text-halo-color": sea, "text-halo-width": 1 },
    },
  ];

  const present = new Set(archive.vector_layers);
  const filtered = layers.filter(
    (layer) => layer.type === "background" || present.has(String(layer["source-layer"] ?? "")),
  );

  return {
    version: 8,
    glyphs: CHART_GLYPHS_URL,
    sources: {
      chart: {
        type: "vector",
        tiles: [`routepro-tile://${archive.archive_id}/{z}/{x}/{y}`],
        minzoom: archive.min_zoom,
        maxzoom: archive.max_zoom,
        bounds: [
          archive.bounds.min_longitude,
          archive.bounds.min_latitude,
          archive.bounds.max_longitude,
          archive.bounds.max_latitude,
        ],
        attribution: `NOAA ENC (S-57) — ${archive.title}`,
      },
    },
    layers: filtered,
  };
}
