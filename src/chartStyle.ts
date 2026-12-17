/**
 * chartStyle.ts — the MapLibre style for a chart archive, its low-zoom backdrop and the coverage
 * outlines, built from the design tokens.
 *
 * Four rules the style obeys, all of them consequences of Rule 7 and Rule 6:
 *
 *   • **No colour of its own.**  Every paint value is read from `src/styles/theme.css` through
 *     `getComputedStyle`, so the chart follows the light/dark theme like the rest of the window and
 *     there is no second palette to drift.  A token that is missing is logged and painted
 *     `transparent` — an honest blank, never an invented colour.
 *
 *   • **No URL that leaves the process.**  Tiles come from `routepro-tile://{archive_id}/{z}/{x}/{y}`
 *     (the archive id is the cache key, so a swap changes the URL) and glyphs from
 *     `routepro-tile://glyphs/{fontstack}/{range}.pbf` — both served over the guarded IPC bridge.
 *     The backdrop is one more archive id on the same protocol; there is no sprite, no remote style,
 *     no attribution image.
 *
 *   • **Only the layers the archive actually carries.**  The style is filtered against
 *     `archive.vector_layers`, so a harbour-only archive does not produce "source layer not found"
 *     warnings.
 *
 *   • **The backdrop is the floor, the coverage outlines are on top.**  Layer order is: sea
 *     background → backdrop land → chart layers → coverage outlines.  MapLibre already clips the
 *     chart source to its `minzoom`/`maxzoom`/`bounds`, so zooming out past coverage simply stops
 *     requesting chart tiles and leaves the backdrop visible — no blank void and no tile error.
 */
import type { MapOptions } from "maplibre-gl";

import { logWarn } from "./logging";
import type { ChartArchiveInfo, ChartBounds, ChartCoverage } from "./types";

/** The style type the `Map` constructor accepts — `StyleSpecification` is not exported by name. */
export type ChartStyle = Exclude<NonNullable<MapOptions["style"]>, string>;

/** The data payload a GeoJSON source accepts, derived from the style spec (no GeoJSON namespace import). */
type GeoJsonSourceData = Exclude<
  Extract<NonNullable<ChartStyle["sources"]>[string], { type: "geojson" }>["data"],
  string
>;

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

/** The protocol URL for one archive id — chart archive and backdrop share the shape. */
function archiveTiles(archive: ChartArchiveInfo): string[] {
  return [`routepro-tile://${archive.archive_id}/{z}/{x}/{y}`];
}

/** `[west, south, east, north]` from an archive info record. */
function archiveBounds(archive: ChartArchiveInfo): [number, number, number, number] {
  const { min_longitude, min_latitude, max_longitude, max_latitude } = archive.bounds;
  return [min_longitude, min_latitude, max_longitude, max_latitude];
}

/** A closed rectangle ring for one coverage box. */
function boundsRing(bounds: ChartBounds): number[][] {
  const { min_longitude: w, min_latitude: s, max_longitude: e, max_latitude: n } = bounds;
  return [
    [w, s],
    [e, s],
    [e, n],
    [w, n],
    [w, s],
  ];
}

/**
 * One GeoJSON polygon per installed archive's coverage, for the outline layers.
 *
 * Pure over the mirror in `src/types.ts`; the outline's numbers are the archive's own header bounds,
 * which are the same numbers the chart source uses as its `bounds` — alignment by construction.
 */
export function coverageFeatureCollection(coverage: ChartCoverage[]): GeoJsonSourceData {
  return {
    type: "FeatureCollection",
    features: coverage.map((row) => ({
      type: "Feature" as const,
      properties: {
        archive_id: row.archive_id,
        title: row.title,
        is_active: row.is_active,
        min_zoom: row.min_zoom,
        max_zoom: row.max_zoom,
      },
      geometry: {
        type: "Polygon" as const,
        coordinates: [boundsRing(row.bounds)],
      },
    })),
  };
}

/**
 * The chart archive source plus its layers, filtered to the source layers the archive carries.
 *
 * `archive.archive_id` appears in the tile URL on purpose: MapLibre caches by URL, so a swap to a
 * different archive must produce a different URL or the old tiles would survive the swap.
 */
function chartSourceAndLayers(archive: ChartArchiveInfo): {
  source: ChartStyle["sources"];
  layers: ChartStyle["layers"];
} {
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
  const filtered = layers.filter((layer) => {
    if (layer.type === "background") return false;
    const sourceLayer = "source-layer" in layer ? layer["source-layer"] : undefined;
    return present.has(String(sourceLayer ?? ""));
  });

  return {
    source: {
      chart: {
        type: "vector",
        tiles: archiveTiles(archive),
        minzoom: archive.min_zoom,
        maxzoom: archive.max_zoom,
        bounds: archiveBounds(archive),
        attribution: `NOAA ENC (S-57) — ${archive.title}`,
      },
    },
    layers: filtered,
  };
}

/**
 * The full style for the chart view: sea background → low-zoom land backdrop → the active chart
 * archive's layers → the installed archives' coverage outlines.
 *
 * `chart` is `null` when no archive is installed (the backdrop and outlines still render), and
 * `backdrop` is `null` when the shipped resource failed to load (the chart still renders).
 */
export function buildChartStyle(
  chart: ChartArchiveInfo | null,
  backdrop: ChartArchiveInfo | null,
  coverage: ChartCoverage[],
): ChartStyle {
  const sea = token("--surface-canvas");
  const land = token("--surface-raised");
  const landEdge = token("--border-strong");
  const accentBright = token("--accent-bright");

  const sources: ChartStyle["sources"] = {};
  const layers: ChartStyle["layers"] = [
    { id: "background", type: "background", paint: { "background-color": sea } },
  ];

  // The backdrop sits directly above the sea and below every chart layer.  Its own vector_layers
  // gate keeps a backdrop build without `land` from asking for a source layer it does not carry.
  if (backdrop && backdrop.vector_layers.includes("land")) {
    sources.backdrop = {
      type: "vector",
      tiles: archiveTiles(backdrop),
      minzoom: backdrop.min_zoom,
      maxzoom: backdrop.max_zoom,
      bounds: archiveBounds(backdrop),
    };
    layers.push({
      id: "backdrop-land",
      type: "fill",
      source: "backdrop",
      "source-layer": "land",
      paint: { "fill-color": land, "fill-opacity": 0.55, "fill-outline-color": landEdge },
    });
  }

  if (chart) {
    const built = chartSourceAndLayers(chart);
    Object.assign(sources, built.source);
    layers.push(...built.layers);
  }

  if (coverage.length > 0) {
    sources["chart-coverage"] = {
      type: "geojson",
      data: coverageFeatureCollection(coverage),
    };
    layers.push(
      {
        id: "chart-coverage-outline",
        type: "line",
        source: "chart-coverage",
        filter: ["==", ["get", "is_active"], false],
        paint: { "line-color": landEdge, "line-width": 1.2, "line-dasharray": [3, 2] },
      },
      {
        id: "chart-coverage-outline-active",
        type: "line",
        source: "chart-coverage",
        filter: ["==", ["get", "is_active"], true],
        paint: { "line-color": accentBright, "line-width": 1.6 },
      },
    );
  }

  return { version: 8, glyphs: CHART_GLYPHS_URL, sources, layers };
}
