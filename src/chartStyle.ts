/**
 * chartStyle.ts — the MapLibre style for a chart archive, its low-zoom backdrop and the coverage
 * outlines, built from the S-52 / S-101 display-scheme palette.
 *
 * Four rules the style obeys, all of them consequences of Rule 7 and Rule 6:
 *
 *   • **No colour of its own.**  Every paint value is a `--chart-*` token read from
 *     `src/styles/theme.css` through `getComputedStyle` — the day scheme in `:root`, dusk and night
 *     under `[data-chart-scheme]` (set by `applyChartScheme`).  The chart is a *display scheme*,
 *     not the UI theme: a light/dark toggle never rebuilds this style, and `--chart-*` carries no
 *     second palette to drift.  A token that is missing is logged and painted `transparent` — an
 *     honest blank, never an invented colour.  The values are quoted from tile57's
 *     `colortables.json`; the rationale and provenance are in the module header of
 *     `./chartPalette.ts` and in `memory-bank/decisionLog.md`.
 *
 *   • **No URL that leaves the process.**  Tiles come from `routepro-tile://{archive_id}/{z}/{x}/{y}`
 *     (the archive id is the cache key, so a swap changes the URL) and glyphs from
 *     `routepro-tile://glyphs/{fontstack}/{range}.pbf` — both served over the guarded IPC bridge.
 *     Symbols come from the original sprite pack rasterized in-process (`chartSymbols.ts`) and
 *     registered with `addImage`; there is no remote style and no attribution image.
 *
 *   • **Only the layers the archive actually carries.**  The style is filtered against
 *     `archive.vector_layers`, so a harbour-only archive does not produce "source layer not found"
 *     warnings.  A pre-baked MLT archive carries the tile57 source-layer vocabulary instead of
 *     S-57 acronyms, so its layer group comes from `chartMltStyle.mltChartLayers`, and the source
 *     takes its MLT encoding from the archive's own header via `chartMltStyle.vectorSourceEncoding`
 *     — never a global encoding on every vector source.
 *
 *   • **The backdrop is the floor, the coverage outlines are on top — through slot anchors.**  Paint
 *     order is: sea background → backdrop land (map context) → `underlay-raster` (reserved) →
 *     `chart-base` (the active archive's layers) → `overlay-radar` (reserved) → `overlay-vectors`
 *     (coverage outlines, then the specialty overlays).  MapLibre already clips the chart source to its
 *     `minzoom`/`maxzoom`/`bounds`, so zooming out past coverage simply stops requesting chart
 *     tiles and leaves the backdrop visible — no blank void and no tile error.
 */
import type { FilterSpecification, Map as MapLibreMap, MapOptions } from "maplibre-gl";

import {
  CHART_TEXT_HALO_ENABLED,
  CHART_TOKEN_ROLES,
  haloFor,
  type ChartColorRole,
  type ChartPalette,
  type ColorScheme,
} from "./chartPalette";
import { CHART_FONT_STACK } from "./chartFonts";
import {
  MLT_BACKDROP_LAYER_PREFIX,
  MLT_BACKDROP_SOURCE_ID,
  MLT_CHART_LAYER_PREFIX,
  MLT_DRAWN_SOURCE_LAYERS,
  mltCanonicalLayerId,
  mltChartLayers,
  transposeMltLayersByRole,
  vectorSourceEncoding,
} from "./chartMltStyle";
import { compositedCellLayerPrefix, compositedCellSourceId } from "./chartComposite";
import { usableMltCoverageRow } from "./chartMltBackdrop";
import {
  OVERLAY_FILL_OPACITY,
  OVERLAY_LINE_OPACITY,
  OVERLAY_LOW_ZOOM_FILL_OPACITY,
  OVERLAY_LOW_ZOOM_LINE_OPACITY,
  OVERLAY_RAMP_FULL_ZOOM,
  type ChartOverlayAdapter,
  type ChartOverlayLayer,
} from "./chartOverlays";
import {
  CHART_SOUNDING_DOTS_ENABLED,
  DEFAULT_CHART_PRESET,
  depthLabelExpression,
  depthShadeStep,
  isUtilityChartLayer,
  layerVisibleInCategory,
  normalizeChartPreset,
  safetyContourRange,
  usableDepthFilter,
  type ChartPreset,
} from "./chartPreset";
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
export { CHART_FONT_STACK } from "./chartFonts";

/** The glyphs URL template — `.pbf` is part of the template, not appended by MapLibre. */
export const CHART_GLYPHS_URL = "routepro-tile://glyphs/{fontstack}/{range}.pbf";

/**
 * Logical style-slot anchors, in paint order (bottom → top).
 *
 * Reserved vocabulary, not implemented layers: no layer carries one of these ids in v1.  They are
 * the insertion points a future layer group names so adding satellite imagery, bathymetry or
 * radar never forces a layout rewrite:
 *
 *   underlay-raster   satellite / raster imagery beneath the chart
 *   chart-base        the active archive's S-57 layers (a future bathymetry base joins here)
 *   overlay-radar     weather radar / live overlays above the chart
 *   overlay-vectors   coverage outlines, then the specialty overlays (`chartOverlays`: BOEM lease
 *                     blocks, USACE survey) — each on its own namespaced source, above the chart
 *
 * `buildChartStyle` composes its layer groups in `CHART_STYLE_SLOT_ORDER`, so the slot a layer
 * belongs to decides its place — never its position in the code.  The specialty-overlay layers are
 * the one group that is NOT a chart layer: they sit outside `chart-base`, so the display-category
 * filter and the chart layer table never touch them.
 */
export const CHART_STYLE_SLOTS = {
  underlayRaster: "underlay-raster",
  chartBase: "chart-base",
  overlayRadar: "overlay-radar",
  overlayVectors: "overlay-vectors",
} as const;

export type ChartStyleSlot = (typeof CHART_STYLE_SLOTS)[keyof typeof CHART_STYLE_SLOTS];

/** The slot order `buildChartStyle` flattens — the one place paint order is declared. */
export const CHART_STYLE_SLOT_ORDER: ReadonlyArray<ChartStyleSlot> = [
  CHART_STYLE_SLOTS.underlayRaster,
  CHART_STYLE_SLOTS.chartBase,
  CHART_STYLE_SLOTS.overlayRadar,
  CHART_STYLE_SLOTS.overlayVectors,
];

/** Reads one design token from the live stylesheet, complaining when it is absent. */
function token(name: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  if (value) return value;
  logWarn(`[chartStyle] design token ${name} is not defined — painting it transparent`);
  return "transparent";
}

/**
 * Picks the S-52 display scheme the `--chart-*` tokens resolve in (`theme.css` keys the dusk and
 * night blocks on this attribute).  The attribute is chart-namespaced: it never disturbs a UI
 * token, and `applyTheme` never touches it.
 */
export function applyChartScheme(scheme: ColorScheme): void {
  document.documentElement.dataset.chartScheme = scheme;
}

/**
 * The active scheme's palette — every role read once through `token(...)`, so a missing
 * declaration is logged and painted `transparent` exactly as any other token is.
 */
export function readChartPalette(): ChartPalette {
  // Every role is written by the loop below, so the partial is complete on return.
  const palette = {} as ChartPalette;
  for (const role of Object.keys(CHART_TOKEN_ROLES) as ChartColorRole[]) {
    palette[role] = token(CHART_TOKEN_ROLES[role]);
  }
  return palette;
}


/** The protocol URL for one archive id (the tile URL template the protocol serves). */
function tilesFor(archiveId: string): string[] {
  return [`routepro-tile://${archiveId}/{z}/{x}/{y}`];
}

/** The protocol URL for one archive id — chart archive and backdrop share the shape. */
function archiveTiles(archive: ChartArchiveInfo): string[] {
  return tilesFor(archive.archive_id);
}

/** `[west, south, east, north]` from a bounds box. */
function boundsArray(bounds: ChartBounds): [number, number, number, number] {
  const { min_longitude, min_latitude, max_longitude, max_latitude } = bounds;
  return [min_longitude, min_latitude, max_longitude, max_latitude];
}

/** `[west, south, east, north]` from an archive info record. */
function archiveBounds(archive: ChartArchiveInfo): [number, number, number, number] {
  return boundsArray(archive.bounds);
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
 * One authored sprite layer.  `icon` is a `symbol_id` from `src/assets/symbols/sprite-manifest.json`
 * (registered by `chartSymbols.ts`); `filter` selects the S-57 code combination the sprite stands
 * for — the converter normalises list-typed attributes to integer codes, so the filters compare
 * numbers.
 */
interface ChartSymbolLayerSpec {
  id: string;
  sourceLayer: string;
  icon: string;
  filter?: FilterSpecification;
  placement?: "point" | "line";
}

type ChartLayer = ChartStyle["layers"][number];
type ChartFillPaint = NonNullable<Extract<ChartLayer, { type: "fill" }>["paint"]>;
type ChartSymbolLayout = NonNullable<Extract<ChartLayer, { type: "symbol" }>["layout"]>;
type ChartTextField = NonNullable<ChartSymbolLayout["text-field"]>;
type ChartSymbolLayer = Extract<ChartLayer, { type: "symbol" }>;

/**
 * Builds one symbol layer.
 *
 * `icon-anchor: "center"` is the manifest's `[0.5, 0.5]` pivot.  Charted aids are never hidden by
 * MapLibre's collision pass and do not reserve space (`icon-allow-overlap` / `icon-ignore-placement`),
 * so every mark the chart carries is drawn, exactly as the circle marks were before them.
 */
function chartSymbolLayer(spec: ChartSymbolLayerSpec): ChartSymbolLayer {
  return {
    id: spec.id,
    type: "symbol",
    source: "chart",
    "source-layer": spec.sourceLayer,
    ...(spec.filter ? { filter: spec.filter } : {}),
    layout: {
      "icon-image": spec.icon,
      "icon-anchor": "center",
      "icon-allow-overlap": true,
      "icon-ignore-placement": true,
      "icon-size": ["interpolate", ["linear"], ["zoom"], 11, 0.7, 15, 1],
      ...(spec.placement === "line"
        ? {
            "symbol-placement": "line" as const,
            "symbol-spacing": 120,
            "icon-rotation-alignment": "map" as const,
          }
        : {}),
    },
  };
}

/**
 * Route / area context layers: pipelines (in use / disused / overhead), pipeline areas, safety
 * fairways and anchorages.  Magenta (`palette.area`) is the S-52 colour family for these routes;
 * the disused pipeline is dashed and the pipeline-area boundary is dotted, so the three pipeline
 * geometries never read alike.
 */
function routeAreaLayers(palette: ChartPalette): ChartStyle["layers"] {
  return [
    {
      id: "pipeline-active",
      type: "line",
      source: "chart",
      "source-layer": "pipsol",
      filter: ["!", ["==", ["get", "STATUS"], 4]],
      paint: { "line-color": palette.area, "line-width": 1.5, "line-opacity": 0.9 },
    },
    {
      id: "pipeline-disused",
      type: "line",
      source: "chart",
      "source-layer": "pipsol",
      filter: ["==", ["get", "STATUS"], 4],
      paint: {
        "line-color": palette.area,
        "line-width": 1.3,
        "line-opacity": 0.75,
        "line-dasharray": [4, 3],
      },
    },
    {
      id: "pipeline-overhead",
      type: "line",
      source: "chart",
      "source-layer": "pipohd",
      paint: { "line-color": palette.area, "line-width": 1.3, "line-opacity": 0.9 },
    },
    {
      id: "pipeline-area-fill",
      type: "fill",
      source: "chart",
      "source-layer": "pipare",
      paint: { "fill-color": palette.area, "fill-opacity": 0.1 },
    },
    {
      id: "pipeline-area-outline",
      type: "line",
      source: "chart",
      "source-layer": "pipare",
      paint: {
        "line-color": palette.area,
        "line-width": 1.3,
        "line-dasharray": [2, 2],
      },
    },
    {
      id: "fairway-fill",
      type: "fill",
      source: "chart",
      "source-layer": "fairwy",
      paint: { "fill-color": palette.area, "fill-opacity": 0.08 },
    },
    {
      id: "fairway-boundary",
      type: "line",
      source: "chart",
      "source-layer": "fairwy",
      paint: {
        "line-color": palette.area,
        "line-width": 1.4,
        "line-dasharray": [6, 3],
      },
    },
    {
      id: "anchorage-fill",
      type: "fill",
      source: "chart",
      "source-layer": "achare",
      paint: { "fill-color": palette.area, "fill-opacity": 0.08 },
    },
    {
      id: "anchorage-boundary",
      type: "line",
      source: "chart",
      "source-layer": "achare",
      paint: {
        "line-color": palette.area,
        "line-width": 1.2,
        "line-dasharray": [4, 3],
      },
    },
  ];
}

/**
 * Point and line symbol layers for the 52 authored sprites (Tier 1 + Tier 2).  One layer per
 * sprite/code: its filter is the S-57 code combination the demand audit mapped to that
 * `symbol_id` — codes the audit pruned (zero measured hits) deliberately have no layer, and the
 * base circle marks keep drawing those features rather than an invented glyph.
 */
function symbolMarkLayers(): ChartStyle["layers"] {
  return [
    // Region B lateral buoys (CATLAM 1 port/green, 2 starboard/red, 3 preferred-to-starboard).
    chartSymbolLayer({
      id: "boylat-port-can",
      sourceLayer: "boylat",
      icon: "buoy_lat_port_can",
      filter: ["all", ["==", ["get", "CATLAM"], 1], ["==", ["get", "BOYSHP"], 2]],
    }),
    chartSymbolLayer({
      id: "boylat-port-pillar",
      sourceLayer: "boylat",
      icon: "buoy_lat_port_pillar",
      filter: ["all", ["==", ["get", "CATLAM"], 1], ["==", ["get", "BOYSHP"], 4]],
    }),
    chartSymbolLayer({
      id: "boylat-starboard-conical",
      sourceLayer: "boylat",
      icon: "buoy_lat_starboard_conical",
      filter: ["all", ["==", ["get", "CATLAM"], 2], ["==", ["get", "BOYSHP"], 1]],
    }),
    chartSymbolLayer({
      id: "boylat-starboard-pillar",
      sourceLayer: "boylat",
      icon: "buoy_lat_starboard_pillar",
      filter: ["all", ["==", ["get", "CATLAM"], 2], ["==", ["get", "BOYSHP"], 4]],
    }),
    chartSymbolLayer({
      id: "boylat-pref-starboard",
      sourceLayer: "boylat",
      icon: "buoy_pref_channel_starboard",
      filter: ["==", ["get", "CATLAM"], 3],
    }),
    // Region B lateral beacons (CATLAM 1/2; BCNSHP 1 stake, 4 lattice, 5 pile).
    chartSymbolLayer({
      id: "bcnlat-port-stake",
      sourceLayer: "bcnlat",
      icon: "beacon_lat_port_stake",
      filter: ["all", ["==", ["get", "CATLAM"], 1], ["==", ["get", "BCNSHP"], 1]],
    }),
    chartSymbolLayer({
      id: "bcnlat-port-pile",
      sourceLayer: "bcnlat",
      icon: "beacon_lat_port_pile",
      filter: ["all", ["==", ["get", "CATLAM"], 1], ["==", ["get", "BCNSHP"], 5]],
    }),
    chartSymbolLayer({
      id: "bcnlat-starboard-stake",
      sourceLayer: "bcnlat",
      icon: "beacon_lat_starboard_stake",
      filter: ["all", ["==", ["get", "CATLAM"], 2], ["==", ["get", "BCNSHP"], 1]],
    }),
    chartSymbolLayer({
      id: "bcnlat-starboard-pile",
      sourceLayer: "bcnlat",
      icon: "beacon_lat_starboard_pile",
      filter: ["all", ["==", ["get", "CATLAM"], 2], ["==", ["get", "BCNSHP"], 5]],
    }),
    chartSymbolLayer({
      id: "bcnlat-starboard-lattice",
      sourceLayer: "bcnlat",
      icon: "beacon_lat_starboard_lattice",
      filter: ["all", ["==", ["get", "CATLAM"], 2], ["==", ["get", "BCNSHP"], 4]],
    }),
    chartSymbolLayer({ id: "boysaw", sourceLayer: "boysaw", icon: "buoy_safe_water" }),
    chartSymbolLayer({ id: "boyisd", sourceLayer: "boyisd", icon: "buoy_isolated_danger" }),
    // Lights by COLOUR (1 white, 3 red, 4 green, 6 yellow); other colours keep the base circle.
    chartSymbolLayer({
      id: "lights-white",
      sourceLayer: "lights",
      icon: "light_white",
      filter: ["==", ["get", "COLOUR"], 1],
    }),
    chartSymbolLayer({
      id: "lights-red",
      sourceLayer: "lights",
      icon: "light_red",
      filter: ["==", ["get", "COLOUR"], 3],
    }),
    chartSymbolLayer({
      id: "lights-green",
      sourceLayer: "lights",
      icon: "light_green",
      filter: ["==", ["get", "COLOUR"], 4],
    }),
    chartSymbolLayer({
      id: "lights-yellow",
      sourceLayer: "lights",
      icon: "light_yellow",
      filter: ["==", ["get", "COLOUR"], 6],
    }),
    // Wrecks by CATWRK (1 non-dangerous, 2 dangerous, 5 hull showing).
    chartSymbolLayer({
      id: "wrecks-dangerous",
      sourceLayer: "wrecks",
      icon: "wreck_dangerous",
      filter: ["==", ["get", "CATWRK"], 2],
    }),
    chartSymbolLayer({
      id: "wrecks-non-dangerous",
      sourceLayer: "wrecks",
      icon: "wreck_non_dangerous",
      filter: ["==", ["get", "CATWRK"], 1],
    }),
    chartSymbolLayer({
      id: "wrecks-hull-showing",
      sourceLayer: "wrecks",
      icon: "wreck_hull_showing",
      filter: ["==", ["get", "CATWRK"], 5],
    }),
    // Obstructions by CATOBS (2 wellhead, 6/7 foul area; no CATOBS at all is the generic mark).
    chartSymbolLayer({
      id: "obstrn-wellhead",
      sourceLayer: "obstrn",
      icon: "obstruction_wellhead",
      filter: ["==", ["get", "CATOBS"], 2],
    }),
    chartSymbolLayer({
      id: "obstrn-foul-area",
      sourceLayer: "obstrn",
      icon: "obstruction_foul_area",
      filter: ["any", ["==", ["get", "CATOBS"], 6], ["==", ["get", "CATOBS"], 7]],
    }),
    chartSymbolLayer({
      id: "obstrn-generic",
      sourceLayer: "obstrn",
      icon: "obstruction_generic",
      filter: ["!", ["has", "CATOBS"]],
    }),
    // Offshore platforms by CATOFP (2 production; 1 rig and 8 FPSO are pruned rows, so the
    // generic sprite covers every other code and the absent attribute).
    chartSymbolLayer({
      id: "ofsplf-production",
      sourceLayer: "ofsplf",
      icon: "platform_production",
      filter: ["==", ["get", "CATOFP"], 2],
    }),
    chartSymbolLayer({
      id: "ofsplf-generic",
      sourceLayer: "ofsplf",
      icon: "platform_generic",
      filter: [
        "!",
        [
          "any",
          ["==", ["get", "CATOFP"], 2],
          ["==", ["get", "CATOFP"], 1],
          ["==", ["get", "CATOFP"], 8],
        ],
      ],
    }),
    // Pipeline icons: repeated along the line for PIPOHD/PIPSOL, centred on the area for PIPARE.
    chartSymbolLayer({
      id: "pipeline-active-symbol",
      sourceLayer: "pipsol",
      icon: "pipeline_active",
      filter: ["!", ["==", ["get", "STATUS"], 4]],
      placement: "line",
    }),
    chartSymbolLayer({
      id: "pipeline-disused-symbol",
      sourceLayer: "pipsol",
      icon: "pipeline_disused",
      filter: ["==", ["get", "STATUS"], 4],
      placement: "line",
    }),
    chartSymbolLayer({
      id: "pipeline-overhead-symbol",
      sourceLayer: "pipohd",
      icon: "pipeline_overhead",
      placement: "line",
    }),
    chartSymbolLayer({
      id: "pipeline-area-symbol",
      sourceLayer: "pipare",
      icon: "pipeline_area",
    }),
    chartSymbolLayer({ id: "fairway-symbol", sourceLayer: "fairwy", icon: "safety_fairway" }),
    chartSymbolLayer({ id: "anchorage-symbol", sourceLayer: "achare", icon: "anchorage_area" }),
    // ---- Tier 2 (22 sprites) ----------------------------------------------------------------
    // Wrecks by CATWRK (3 distributed remains, 4 mast(s) showing).
    chartSymbolLayer({
      id: "wrecks-mast-showing",
      sourceLayer: "wrecks",
      icon: "wreck_mast_showing",
      filter: ["==", ["get", "CATWRK"], 4],
    }),
    chartSymbolLayer({
      id: "wrecks-distributed-remains",
      sourceLayer: "wrecks",
      icon: "wreck_distributed_remains",
      filter: ["==", ["get", "CATWRK"], 3],
    }),
    // Obstructions by CATOBS (1 snag, 5 fish haven).
    chartSymbolLayer({
      id: "obstrn-snag",
      sourceLayer: "obstrn",
      icon: "obstruction_snag",
      filter: ["==", ["get", "CATOBS"], 1],
    }),
    chartSymbolLayer({
      id: "obstrn-fish-haven",
      sourceLayer: "obstrn",
      icon: "obstruction_fish_haven",
      filter: ["==", ["get", "CATOBS"], 5],
    }),
    // Traffic separation: lane/zone on TSSLPT and TSEZNE, scheme boundary on TSSBND.
    chartSymbolLayer({ id: "tsslpt-lane", sourceLayer: "tsslpt", icon: "tss_lane" }),
    chartSymbolLayer({ id: "tsezne-lane", sourceLayer: "tsezne", icon: "tss_lane" }),
    chartSymbolLayer({ id: "tssbnd-boundary", sourceLayer: "tssbnd", icon: "tss_boundary" }),
    // Special marks (BOYSPP and BCNSPP) by CATSPM (16 leading, 40 anchorage, 39 pipeline; the
    // general sprite covers every other or absent code, so no base circle remains for these).
    chartSymbolLayer({
      id: "boyspp-leading",
      sourceLayer: "boyspp",
      icon: "special_mark_leading",
      filter: ["==", ["get", "CATSPM"], 16],
    }),
    chartSymbolLayer({
      id: "bcnsp-leading",
      sourceLayer: "bcnsp",
      icon: "special_mark_leading",
      filter: ["==", ["get", "CATSPM"], 16],
    }),
    chartSymbolLayer({
      id: "boyspp-anchorage",
      sourceLayer: "boyspp",
      icon: "special_mark_anchorage",
      filter: ["==", ["get", "CATSPM"], 40],
    }),
    chartSymbolLayer({
      id: "bcnsp-anchorage",
      sourceLayer: "bcnsp",
      icon: "special_mark_anchorage",
      filter: ["==", ["get", "CATSPM"], 40],
    }),
    chartSymbolLayer({
      id: "boyspp-pipeline",
      sourceLayer: "boyspp",
      icon: "special_mark_pipeline",
      filter: ["==", ["get", "CATSPM"], 39],
    }),
    chartSymbolLayer({
      id: "bcnsp-pipeline",
      sourceLayer: "bcnsp",
      icon: "special_mark_pipeline",
      filter: ["==", ["get", "CATSPM"], 39],
    }),
    chartSymbolLayer({
      id: "boyspp-general",
      sourceLayer: "boyspp",
      icon: "special_mark_general",
      filter: ["!", ["in", ["get", "CATSPM"], ["literal", [16, 39, 40]]]],
    }),
    chartSymbolLayer({
      id: "bcnsp-general",
      sourceLayer: "bcnsp",
      icon: "special_mark_general",
      filter: ["!", ["in", ["get", "CATSPM"], ["literal", [16, 39, 40]]]],
    }),
    // Underwater rocks by WATLEV (5 awash, 3 submerged).
    chartSymbolLayer({
      id: "uwtroc-awash",
      sourceLayer: "uwtroc",
      icon: "rock_awash",
      filter: ["==", ["get", "WATLEV"], 5],
    }),
    chartSymbolLayer({
      id: "uwtroc-submerged",
      sourceLayer: "uwtroc",
      icon: "rock_submerged",
      filter: ["==", ["get", "WATLEV"], 3],
    }),
    // Pilot boarding place, then mooring/warping facilities by CATMOR (1 dolphin, 7 buoy, 5 post).
    chartSymbolLayer({ id: "pilpnt-boarding", sourceLayer: "pilpnt", icon: "pilot_boarding" }),
    chartSymbolLayer({
      id: "morfac-dolphin",
      sourceLayer: "morfac",
      icon: "mooring_dolphin",
      filter: ["==", ["get", "CATMOR"], 1],
    }),
    chartSymbolLayer({
      id: "morfac-buoy",
      sourceLayer: "morfac",
      icon: "mooring_buoy",
      filter: ["==", ["get", "CATMOR"], 7],
    }),
    chartSymbolLayer({
      id: "morfac-post",
      sourceLayer: "morfac",
      icon: "mooring_post",
      filter: ["==", ["get", "CATMOR"], 5],
    }),
    // Marks and signals.
    chartSymbolLayer({ id: "daymar-mark", sourceLayer: "daymar", icon: "daymark" }),
    chartSymbolLayer({ id: "topmar-mark", sourceLayer: "topmar", icon: "topmark" }),
    chartSymbolLayer({ id: "rtpbcn-racon", sourceLayer: "rtpbcn", icon: "racon" }),
    chartSymbolLayer({ id: "fogsig-signal", sourceLayer: "fogsig", icon: "fog_signal" }),
    // Restricted/safety areas by CATREA (1 offshore safety zone; every other/absent code is the
    // general restricted area).
    chartSymbolLayer({
      id: "resare-safety-zone",
      sourceLayer: "resare",
      icon: "safety_zone",
      filter: ["==", ["get", "CATREA"], 1],
    }),
    chartSymbolLayer({
      id: "resare-restricted",
      sourceLayer: "resare",
      icon: "restricted_area",
      filter: ["!", ["==", ["get", "CATREA"], 1]],
    }),
  ];
}

/**
 * One GeoJSON polygon per installed **chart** archive's coverage, for the outline layers.
 *
 * Pure over the mirror in `src/types.ts`; the outline's numbers are the archive's own header bounds,
 * which are the same numbers the chart source uses as its `bounds` — alignment by construction.
 * A specialty overlay (`ChartCoverage.role === "overlay"`) is not chart coverage: its extent is
 * never outlined as a chart archive (its own tiles draw its outline) — the role is the one
 * discriminator, never a kind or an archive id.
 */
export function coverageFeatureCollection(coverage: ChartCoverage[]): GeoJsonSourceData {
  return {
    type: "FeatureCollection",
    features: coverage
      .filter((row) => row.role !== "overlay")
      .map((row) => ({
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
 * The archive's EFFECTIVE zoom floor — the band floor the backend publishes on its coverage row
 * (`ChartCoverage.min_zoom`, `chart_band::effective_min_zoom`).  The MLT label layers are
 * zoom-guarded with it: a pre-baked archive's header says `min_zoom = 0` and its low-zoom tiles
 * carry generalised labels, so the header cannot supply a floor.  `null` when no coverage row
 * names the archive — the MLT builder then uses its own default.
 */
function effectiveFloorFor(archive: ChartArchiveInfo, coverage: ChartCoverage[]): number | null {
  const row =
    coverage.find((entry) => entry.archive_id === archive.archive_id && entry.is_active) ??
    coverage.find((entry) => entry.archive_id === archive.archive_id);
  return row ? row.min_zoom : null;
}

/**
 * The chart archive source plus its layers, filtered to the source layers the archive carries.
 *
 * `archive.archive_id` appears in the tile URL on purpose: MapLibre caches by URL, so a swap to a
 * different archive must produce a different URL or the old tiles would survive the swap.
 *
 * `detailMinZoom` is the archive's effective band floor (`effectiveFloorFor`); the MLT branch hands
 * it to `mltChartLayers` so every layer of the group carries the detail zoom guard.  It plays no
 * part in the S-57 (MVT) branch, whose layer zoom bands come from the archive metadata.
 *
 * `preset` is the S-52 mariner preset: the MVT `depare` water step and the `depcnt-safety` line
 * follow its contour thresholds and shade count, and the MLT branch hands it to `mltChartLayers`
 * (`mlt-depare-depth` / `mlt-lines-safety`).  The display-category filter is applied by
 * `buildChartStyle` over the chart-base slot after both tiers are built.
 */
function chartSourceAndLayers(
  archive: ChartArchiveInfo,
  palette: ChartPalette,
  detailMinZoom: number | null = null,
  preset: ChartPreset = DEFAULT_CHART_PRESET,
): {
  source: ChartStyle["sources"];
  layers: ChartStyle["layers"];
} {
  const halo = haloFor(palette);
  const safetyContour = safetyContourRange(preset);
  const depthFill = depthShadeStep(palette, preset, ["get", "DRVAL1"]) as ChartFillPaint["fill-color"];

  const layers: ChartStyle["layers"] = [
    {
      // Depth areas: the S-52 opaque tiers, stepped on DRVAL1 shallowest-first — the thresholds
      // and the shade count come from the mariner's preset (`chartPreset`: shallow / safety /
      // deep contour, 2 or 4 shades of water).  The deepest tier is DEPDW — the sea background's
      // own value, because S-52 defines deep water as the background colour.  Opaque fills also
      // end the doubled-alpha band the old translucent ramp left on buffered adjacent-tile edges,
      // and they are what makes dusk/night legible: a near-black night tier at 0.06 opacity over a
      // black sea is simply nothing.
      id: "depare",
      type: "fill",
      source: "chart",
      "source-layer": "depare",
      paint: { "fill-color": depthFill },
    },
    {
      id: "lndare",
      type: "fill",
      source: "chart",
      "source-layer": "lndare",
      paint: { "fill-color": palette.land, "fill-outline-color": palette.landEdge },
    },
    {
      id: "depcnt",
      type: "line",
      source: "chart",
      "source-layer": "depcnt",
      paint: {
        "line-color": palette.contour,
        "line-width": ["interpolate", ["linear"], ["zoom"], 10, 0.6, 14, 1],
        "line-opacity": 0.7,
        "line-dasharray": [3, 2],
      },
    },
    {
      // The safety contour, emphasised: the charted contour(s) at the mariner's safety threshold
      // (`chartPreset.safetyContourRange` — VALDCO within ±0.05 m) drawn solid and heavier
      // over the dashed contour linework, the S-52 convention for the safety contour.
      id: "depcnt-safety",
      type: "line",
      source: "chart",
      "source-layer": "depcnt",
      filter: [
        "all",
        [">=", ["get", "VALDCO"], safetyContour.min],
        ["<=", ["get", "VALDCO"], safetyContour.max],
      ] as FilterSpecification,
      paint: {
        "line-color": palette.contour,
        "line-width": ["interpolate", ["linear"], ["zoom"], 10, 1.2, 14, 2.2],
        "line-opacity": 0.95,
      },
    },
    {
      id: "uwtroc",
      type: "circle",
      source: "chart",
      "source-layer": "uwtroc",
      // Base dot only for rocks the two WATLEV sprites do not cover (3 submerged, 5 awash).
      filter: ["!", ["in", ["get", "WATLEV"], ["literal", [3, 5]]]],
      paint: {
        "circle-color": palette.hazard,
        "circle-radius": 2.6,
        "circle-opacity": 0.95,
        "circle-stroke-color": palette.rim,
        "circle-stroke-width": 0.8,
      },
    },
    {
      id: "obstrn",
      type: "circle",
      source: "chart",
      "source-layer": "obstrn",
      // Base mark for the obstructions the 52-sprite pack does not symbolise: CATOBS 1 (snag),
      // 2 (wellhead), 5 (fish haven) and 6/7 (foul area) each have a sprite.  An OBSTRN with no
      // CATOBS is the generic sprite, not this dot.
      filter: [
        "all",
        ["has", "CATOBS"],
        ["!=", ["get", "CATOBS"], 1],
        ["!=", ["get", "CATOBS"], 2],
        ["!=", ["get", "CATOBS"], 5],
        ["!=", ["get", "CATOBS"], 6],
        ["!=", ["get", "CATOBS"], 7],
      ],
      paint: {
        "circle-color": palette.hazard,
        "circle-radius": 2.8,
        "circle-opacity": 0.95,
        "circle-stroke-color": palette.rim,
        "circle-stroke-width": 0.8,
      },
    },
    {
      // Every dot carries the scheme's rim, not the sea: on the night table the sea is black and
      // the S-52 fills are near-black too, so the ring is what keeps the mark visible (a 2.0:1
      // floor against the sea — see `chartPalette.ts`).
      id: "lights",
      type: "circle",
      source: "chart",
      "source-layer": "lights",
      // Base dot only for lights the four colour sprites do not cover (other colours, or an
      // archive built before the converter normalised COLOUR to an integer code).
      filter: ["!", ["in", ["get", "COLOUR"], ["literal", [1, 3, 4, 6]]]],
      paint: {
        "circle-color": palette.light,
        "circle-radius": 3.2,
        "circle-stroke-color": palette.rim,
        "circle-stroke-width": 1,
      },
    },
    // Soundings: the point is the depth, so the text IS the value — never a formatted guess.  The
    // placement dot under the numeral is gated off (`CHART_SOUNDING_DOTS_ENABLED`); the
    // `soundg-label` layer below still draws from the `soundg` source-layer, so SOUNDG stays
    // clickable.
    ...(CHART_SOUNDING_DOTS_ENABLED
      ? [
          {
            id: "soundg",
            type: "circle" as const,
            source: "chart",
            "source-layer": "soundg",
            paint: {
              "circle-color": palette.water,
              "circle-radius": ["interpolate", ["linear"], ["zoom"], 13, 1.2, 15, 2],
              "circle-opacity": 0.9,
            },
          } as ChartStyle["layers"][number],
        ]
      : []),
    ...routeAreaLayers(palette),
    ...symbolMarkLayers(),
    {
      // The contour value in the operator's unit, whole and floored (a depth layer like the
      // soundings); `usableDepthFilter` skips a contour whose `VALDCO` is missing or not numeric.
      id: "depcnt-label",
      type: "symbol",
      source: "chart",
      "source-layer": "depcnt",
      minzoom: 11,
      filter: usableDepthFilter(["get", "VALDCO"]) as FilterSpecification,
      layout: {
        "text-field": depthLabelExpression(preset, ["to-number", ["get", "VALDCO"], 0]) as ChartTextField,
        "text-font": [CHART_FONT_STACK],
        "text-size": 11,
      },
      // Bare ink while `CHART_TEXT_HALO_WIDTH` is 0 (`CHART_TEXT_HALO_ENABLED`).
      paint: {
        "text-color": palette.text,
        ...(CHART_TEXT_HALO_ENABLED ? { "text-halo-color": halo, "text-halo-width": 1.5 } : {}),
      },
    },
    {
      // The sounding in the operator's unit, whole and floored — the same `depthLabelExpression` as
      // the MLT `mlt-soundings-label`, so both chart tiers speak one unit and one conservative
      // rounding direction.
      id: "soundg-label",
      type: "symbol",
      source: "chart",
      "source-layer": "soundg",
      minzoom: 14,
      filter: usableDepthFilter(["get", "DEPTH"]) as FilterSpecification,
      layout: {
        "text-field": depthLabelExpression(preset, ["to-number", ["get", "DEPTH"], 0]) as ChartTextField,
        "text-font": [CHART_FONT_STACK],
        "text-size": 11,
        "text-anchor": "top",
        "text-offset": [0, 0.5],
      },
      // Bare ink while `CHART_TEXT_HALO_WIDTH` is 0 (`CHART_TEXT_HALO_ENABLED`).
      paint: {
        "text-color": palette.text,
        ...(CHART_TEXT_HALO_ENABLED ? { "text-halo-color": halo, "text-halo-width": 1.5 } : {}),
      },
    },
  ];

  const present = new Set(archive.vector_layers);
  // A pre-baked MLT archive carries the tile57 source-layer vocabulary (areas / lines /
  // point_symbols / soundings …), not the S-57 acronyms the converted NOAA layers above are
  // written against — filtering those through `present` yields nothing at all, and a source no
  // layer references is never fetched.  So the MLT group replaces the S-57 group instead.
  const filtered =
    archive.tile_type === "mlt"
      ? mltChartLayers(archive, palette, { detailMinZoom, preset })
      : layers.filter((layer) => {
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
        attribution:
          archive.tile_type === "mlt"
            ? `OpenWaters NOAA ENC (MLT) — ${archive.title}`
            : `NOAA ENC (S-57) — ${archive.title}`,
        // Per archive: the MLT encoding for an MLT archive, nothing for an MVT one.
        ...vectorSourceEncoding(archive),
      },
    },
    layers: filtered,
  };
}

/**
 * The coarser MLT tier beneath the active chart (2-tier underlay).
 *
 * The plan (`chartMltBackdrop.pickMltBackdrop`) names the coverage row; this builds a second vector
 * source (`mlt-backdrop`) and its own layer group (`mlt-backdrop-*`) from that row — never from
 * the active archive, and only when the active archive is MLT itself (the MVT path is untouched).
 * The source carries the row's own range: `minzoom` is the effective band floor (MapLibre requests
 * no tile below a source's `minzoom`), `maxzoom` is the archive's ceiling (overzoomed above it).
 * Every layer id is namespaced so the foreground group, `setStyle` and the sprite registration can
 * never collide with it; the label layers keep their zoom guards; opacities are de-emphasised so
 * the tier reads as an underlay.  A row that is missing or unusable is skipped with a recorded
 * reason (Rule 8) — never a guessed source.
 */
function mltBackdropSourceAndLayers(
  active: ChartArchiveInfo,
  coverage: ChartCoverage[],
  mltBackdropArchiveId: string,
  palette: ChartPalette,
  preset: ChartPreset = DEFAULT_CHART_PRESET,
): { source: ChartStyle["sources"]; layers: ChartStyle["layers"] } | null {
  if (active.tile_type !== "mlt") return null;
  const row = coverage.find((entry) => entry.archive_id === mltBackdropArchiveId);
  if (!row || !usableMltCoverageRow(row)) {
    logWarn(
      `[chartStyle] MLT backdrop ${mltBackdropArchiveId} is not a usable installed MLT archive — skipped`,
    );
    return null;
  }
  return {
    source: {
      [MLT_BACKDROP_SOURCE_ID]: {
        type: "vector",
        tiles: tilesFor(row.archive_id),
        minzoom: row.min_zoom,
        maxzoom: row.max_zoom,
        bounds: boundsArray(row.bounds),
        attribution: `OpenWaters NOAA ENC (MLT) — ${row.title}`,
        // The row's own measured tier (`"mlt"`) — the encoding comes from the helper, never a
        // literal spread over every source.
        ...vectorSourceEncoding({ tile_type: row.tile_type }),
      },
    },
    layers: mltChartLayers(
      {
        vector_layers: [...MLT_DRAWN_SOURCE_LAYERS],
        min_zoom: row.min_zoom,
        max_zoom: row.max_zoom,
      },
      palette,
      {
        // The backdrop's band floor is its detail floor, exactly as the active archive's coverage
        // floor gates every layer of its group (`mlt-areas` … `mlt-text`).
        detailMinZoom: row.min_zoom,
        sourceId: MLT_BACKDROP_SOURCE_ID,
        idPrefix: MLT_BACKDROP_LAYER_PREFIX,
        underlay: true,
        preset,
      },
    ),
  };
}

/**
 * The S-52 display-category filter for one chart layer group.
 *
 * The category table is keyed by the canonical (tier-free) MLT ids (`mlt-areas`, `mlt-text`,
 * `mlt-area-patterns` …), so the tier prefix is rewritten back to `mlt-` before the table is asked:
 * the active chart, the `mlt-backdrop-` underlay and every `mlt-cell-<id>-` composited cell answer
 * the same keys.  An MVT layer id carries no tier prefix and is asked as-is.  `allow_base_utilities`
 * admits the converted-NOAAs `pipeline-*` layers in Base, on any tier.
 */
function filterChartCategory(
  layers: ChartStyle["layers"],
  tierPrefix: string,
  preset: ChartPreset,
): ChartStyle["layers"] {
  return layers.filter((layer) => {
    const canonicalId = mltCanonicalLayerId(layer.id, tierPrefix);
    return (
      layerVisibleInCategory(canonicalId, preset.category) ||
      (preset.toggles.allowBaseUtilities && isUtilityChartLayer(canonicalId))
    );
  });
}

/**
 * One composited same-band cell → its MapLibre source and its MLT layer group.
 *
 * Same builder, same preset, same detail floor as the active archive's group — a composited cell is
 * the SAME tier as the active chart (not an underlay), so nothing is muted.  The source is addressed
 * by the cell's own archive id through the existing tile protocol, and both its source id
 * (`mlt-cell-<id>`) and its layer prefix (`mlt-cell-<id>-`) are namespaced so they can never
 * collide with `chart` / `mlt-*` / `mlt-backdrop-*` / `backdrop` / `chart-coverage` / `overlay-*`.
 * A row that is missing, not MLT or has an unusable range is skipped with a recorded reason.
 */
function compositedCellSourceAndLayers(
  row: ChartCoverage,
  palette: ChartPalette,
  preset: ChartPreset = DEFAULT_CHART_PRESET,
): { source: ChartStyle["sources"]; prefix: string; layers: ChartStyle["layers"] } | null {
  if (!usableMltCoverageRow(row)) {
    logWarn(`[chartStyle] composited cell ${row.archive_id} is not a usable installed MLT archive — skipped`);
    return null;
  }
  const sourceId = compositedCellSourceId(row.archive_id);
  const prefix = compositedCellLayerPrefix(row.archive_id);
  return {
    source: {
      [sourceId]: {
        type: "vector",
        tiles: tilesFor(row.archive_id),
        minzoom: row.min_zoom,
        maxzoom: row.max_zoom,
        bounds: boundsArray(row.bounds),
        attribution: `OpenWaters NOAA ENC (MLT) — ${row.title}`,
        ...vectorSourceEncoding({ tile_type: row.tile_type }),
      },
    },
    prefix,
    layers: mltChartLayers(
      {
        vector_layers: [...MLT_DRAWN_SOURCE_LAYERS],
        min_zoom: row.min_zoom,
        max_zoom: row.max_zoom,
      },
      palette,
      {
        detailMinZoom: row.min_zoom,
        sourceId,
        idPrefix: prefix,
        preset,
      },
    ),
  };
}

/**
 * The filtered MLT underlay tier for one underlay archive: its source spec and its category-filtered
 * layer group (`mlt-backdrop-*`).  One derivation, shared by `buildChartStyle` and the incremental
 * `underlayOnly` apply op (which adds or removes exactly this source + layer group in place — no
 * `setStyle`, the chart's own source and tile cache untouched).  `null` when the row is missing or
 * unusable (the builder records the reason).
 */
export function chartUnderlayTier(
  active: ChartArchiveInfo,
  coverage: ChartCoverage[],
  mltBackdropArchiveId: string,
  palette: ChartPalette,
  preset: ChartPreset = DEFAULT_CHART_PRESET,
): { source: ChartStyle["sources"]; sourceId: string; layers: ChartStyle["layers"] } | null {
  const built = mltBackdropSourceAndLayers(active, coverage, mltBackdropArchiveId, palette, preset);
  if (!built) return null;
  return {
    source: built.source,
    sourceId: MLT_BACKDROP_SOURCE_ID,
    layers: filterChartCategory(built.layers, MLT_BACKDROP_LAYER_PREFIX, preset),
  };
}

/**
 * The same-band chart tier for one composited cell set: the active chart's own layers plus one MLT
 * layer group per composited cell, all one tier (nothing muted) and assembled **role-major**
 * (`transposeMltLayersByRole`) — every cell's fills, then every cell's linework, marks and labels —
 * so a neighbour's fill can never paint over a line or fairway on the pixel seam the cells share.
 *
 * One derivation for both paths: `buildChartStyle` pushes `layers`, and the incremental
 * `compositeOnly` apply op uses `cells` (each cell's source spec and filtered layer group) plus
 * `layers` as the target order to place a newly seated cell's layers in place — so an incremental
 * add produces the byte-identical layer order a full build with the same set would.
 */
export function chartSameBandTier(
  chart: ChartArchiveInfo,
  coverage: ChartCoverage[],
  palette: ChartPalette,
  preset: ChartPreset = DEFAULT_CHART_PRESET,
  compositedCellIds: readonly string[] = [],
): {
  sources: ChartStyle["sources"];
  layers: ChartStyle["layers"];
  /** One entry per composited cell, in plan order: source id, source spec, filtered layer group. */
  cells: Array<{
    archiveId: string;
    sourceId: string;
    source: ChartStyle["sources"];
    layers: ChartStyle["layers"];
  }>;
} {
  const stylePreset = normalizeChartPreset(preset);
  const built = chartSourceAndLayers(chart, palette, effectiveFloorFor(chart, coverage), stylePreset);
  const sources: ChartStyle["sources"] = { ...built.source };
  const activeLayers = filterChartCategory(built.layers, MLT_CHART_LAYER_PREFIX, stylePreset);
  const cells: Array<{
    archiveId: string;
    sourceId: string;
    source: ChartStyle["sources"];
    layers: ChartStyle["layers"];
  }> = [];
  const cellGroups: Array<{ prefix: string; layers: ChartStyle["layers"] }> = [];
  if (chart.tile_type === "mlt") {
    for (const cellId of compositedCellIds) {
      if (cellId === chart.archive_id) continue;
      const row = coverage.find((entry) => entry.archive_id === cellId);
      if (!row) {
        logWarn(`[chartStyle] composited cell ${cellId} is not an installed archive row — skipped`);
        continue;
      }
      const cell = compositedCellSourceAndLayers(row, palette, stylePreset);
      if (!cell) continue;
      const layers = filterChartCategory(cell.layers, cell.prefix, stylePreset);
      Object.assign(sources, cell.source);
      cells.push({
        archiveId: cellId,
        sourceId: compositedCellSourceId(cellId),
        source: cell.source,
        layers,
      });
      cellGroups.push({ prefix: cell.prefix, layers });
    }
  }
  const layers =
    cellGroups.length === 0
      ? activeLayers
      : transposeMltLayersByRole([
          { prefix: MLT_CHART_LAYER_PREFIX, layers: activeLayers },
          ...cellGroups,
        ]);
  return { sources, layers, cells };
}

/**
 * The full style for the chart view: sea background → low-zoom land backdrop → the 2-tier MLT
 * underlay (when the plan names one) → the same-band tier (the active chart plus the composited
 * cells) → the installed archives' coverage outlines.
 *
 * `chart` is `null` when no archive is installed (the backdrop and outlines still render), and
 * `backdrop` is `null` when the shipped resource failed to load (the chart still renders).
 * `mltBackdropArchiveId` is the coarser MLT coverage row the plan chose for the current view (or
 * `null`); the underlay is built only beneath an MLT active archive.  `palette` is the scheme's
 * resolved colours (`resolvePalette(readChartPalette(), display)`).
 *
 * `preset` is the S-52 mariner preset (`chartPreset`): the depth shading and contour
 * thresholds both chart tiers paint, and the **display category** the chart layer group is
 * filtered by — Base is always drawn, Standard adds routeing/areas/text, Other adds the rest.
 * The default preset reproduces the style the chart shipped with: everything shown, four shades,
 * 5 / 10 / 30 m contours.  The background, the land backdrop and the coverage outlines are map
 * context, not chart layers, so the category filter never touches them.
 *
 * `overlays` are the installed, visible **specialty overlays** (`chartOverlays`): each adds its own
 * namespaced vector source (`overlay-<id>`) and a translucent fill + outline pair in the
 * `overlay-vectors` slot, above the coverage outlines and outside the chart-base group — so the
 * chart's layer order, the MVT / MLT tiers and the 2-tier underlay are untouched.  An overlay is
 * its own archive and draws even when no chart archive is active.
 *
 * `compositedCellIds` are the installed same-band MLT cells the plan named for this view
 * (`chartComposite`), in plan (rank) order.  Each becomes its own vector source (`mlt-cell-<id>`)
 * and its own MLT layer group on the same tier as the active chart — never muted — and the whole
 * same-band tier is assembled **role-major** (`transposeMltLayersByRole`): every cell's fills, then
 * every cell's linework, marks and labels, so a neighbour's fill can never paint over a line on the
 * seam the two cells share.  An MVT active archive carries no cells (the selector never seats one);
 * a row that is absent or unusable is skipped with a recorded reason.
 */
export function buildChartStyle(
  chart: ChartArchiveInfo | null,
  backdrop: ChartArchiveInfo | null,
  coverage: ChartCoverage[],
  palette: ChartPalette,
  mltBackdropArchiveId: string | null = null,
  preset: ChartPreset = DEFAULT_CHART_PRESET,
  overlays: ReadonlyArray<ChartOverlayLayer> = [],
  compositedCellIds: readonly string[] = [],
): ChartStyle {
  const stylePreset = normalizeChartPreset(preset);
  const sources: ChartStyle["sources"] = {};
  const layers: ChartStyle["layers"] = [
    { id: "background", type: "background", paint: { "background-color": palette.sea } },
  ];
  /* Map context above the sea and below every slot: the backdrop is not a chart layer group. */
  const contextLayers: ChartStyle["layers"] = [];
  const slotLayers: Record<ChartStyleSlot, ChartStyle["layers"]> = {
    [CHART_STYLE_SLOTS.underlayRaster]: [],
    [CHART_STYLE_SLOTS.chartBase]: [],
    [CHART_STYLE_SLOTS.overlayRadar]: [],
    [CHART_STYLE_SLOTS.overlayVectors]: [],
  };

  // The backdrop sits directly above the sea and below every chart layer.  It uses the scheme's
  // land colour at lower opacity with a softer outline than chart LNDARE, so it reads as context
  // without competing with the active coverage outline.  Its own vector_layers gate keeps a
  // backdrop build without `land` from asking for a source layer it does not carry.
  if (backdrop && backdrop.vector_layers.includes("land")) {
    sources.backdrop = {
      type: "vector",
      tiles: archiveTiles(backdrop),
      minzoom: backdrop.min_zoom,
      maxzoom: backdrop.max_zoom,
      bounds: archiveBounds(backdrop),
      // The shipped backdrop is MVT, so this spreads to nothing — and if a build ever ships an
      // MLT backdrop, it declares its own encoding rather than inheriting the chart's.
      ...vectorSourceEncoding(backdrop),
    };
    contextLayers.push({
      id: "backdrop-land",
      type: "fill",
      source: "backdrop",
      "source-layer": "land",
      paint: {
        "fill-color": palette.land,
        "fill-opacity": 0.42,
        "fill-outline-color": palette.land,
      },
    });
  }

  if (chart) {
    // The 2-tier MLT underlay paints BEFORE the same-band tier (same slot), so it sits beneath it
    // and above the shipped land backdrop in `contextLayers`.  The foreground group keeps its own
    // ids (`mlt-*` on `chart`); the backdrop group is `mlt-backdrop-*` on `mlt-backdrop`, so the two
    // tiers can never collide.  Its layers are category-filtered through the canonical role ids
    // (`mlt-<role>`) exactly as the same-band tier below is.
    if (mltBackdropArchiveId !== null) {
      const underlay = chartUnderlayTier(chart, coverage, mltBackdropArchiveId, palette, stylePreset);
      if (underlay) {
        Object.assign(sources, underlay.source);
        slotLayers[CHART_STYLE_SLOTS.chartBase].push(...underlay.layers);
      }
    }
    const tier = chartSameBandTier(chart, coverage, palette, stylePreset, compositedCellIds);
    Object.assign(sources, tier.sources);
    slotLayers[CHART_STYLE_SLOTS.chartBase].push(...tier.layers);
  }

  // Chart coverage only: an installed specialty overlay (`role === "overlay"`) is never outlined as
  // a chart archive, and an overlay-only inventory has no coverage source at all — the plan's
  // `coverageArchiveIds` is filtered by the same role, so the measured source and the plan agree.
  const chartCoverage = coverage.filter((row) => row.role !== "overlay");
  if (chartCoverage.length > 0) {
    sources["chart-coverage"] = {
      type: "geojson",
      data: coverageFeatureCollection(chartCoverage),
    };
    slotLayers[CHART_STYLE_SLOTS.overlayVectors].push(
      {
        // Inactive archive extents: dashed and muted so they sit beside the map without competing
        // with chart contours or the active outline.
        id: "chart-coverage-outline",
        type: "line",
        source: "chart-coverage",
        filter: ["==", ["get", "is_active"], false],
        paint: {
          "line-color": palette.outlineIdle,
          "line-width": 1.2,
          "line-opacity": 0.9,
          "line-dasharray": [6, 4],
        },
      },
      {
        // Active archive extent: solid operational blue (distinct from the cyan sounding/water
        // family and from backdrop land in every scheme) and wide enough to read clearly.
        id: "chart-coverage-outline-active",
        type: "line",
        source: "chart-coverage",
        filter: ["==", ["get", "is_active"], true],
        paint: { "line-color": palette.outlineActive, "line-width": 2 },
      },
    );
  }

  // Specialty overlays (BOEM lease blocks, USACE survey — `chartOverlays`): one namespaced vector
  // source each, drawn in the `overlay-vectors` slot ABOVE the coverage outlines and outside the
  // chart-base group, so the chart's layer order, the MVT / MLT tiers and the 2-tier underlay are
  // untouched.  An overlay is its own archive: it draws whether or not a chart archive is active.
  for (const overlay of overlays) {
    const built = overlaySourceAndLayers(overlay, palette);
    Object.assign(sources, built.source);
    slotLayers[CHART_STYLE_SLOTS.overlayVectors].push(...built.layers);
  }

  layers.push(...contextLayers);
  for (const slot of CHART_STYLE_SLOT_ORDER) {
    layers.push(...slotLayers[slot]);
  }
  return { version: 8, glyphs: CHART_GLYPHS_URL, sources, layers };
}

/** The paired label layer's id — one helper, so the builder and `overlayLayerIds` cannot drift. */
export function overlayLabelLayerId(adapter: ChartOverlayAdapter): string {
  return `${adapter.layerPrefix}label`;
}

/**
 * The MapLibre layer ids one overlay adapter draws: its translucent fill, its outline, and — when
 * the adapter declares a `labelField` — the paired label layer.  The one list
 * `overlaySourceAndLayers` builds (through the same helpers) and
 * `chartDisplayApply.applyOverlayVisibility` flips through `setLayoutProperty` — so the builder and
 * the visibility switch can never name a different set.
 */
export function overlayLayerIds(adapter: ChartOverlayAdapter): string[] {
  const ids = [`${adapter.layerPrefix}fill`, `${adapter.layerPrefix}outline`];
  if (adapter.labelField !== null) ids.push(overlayLabelLayerId(adapter));
  return ids;
}

/**
 * One installed overlay archive → its MapLibre source and the layers that draw it (the specialty
 * overlay seam, `chartOverlays.ts`).
 *
 * The source is a vector source addressed by the overlay archive's own id, so the tile protocol
 * answers it through the same `installed_tile` path as any installed archive — no second server,
 * no second protocol.  `vectorSourceEncoding` reads the archive's `tile_type`, so an MVT overlay
 * carries no `encoding` key and an MLT overlay declares its own (the same encoder seam the chart
 * and the backdrop use).
 *
 * **Legibility at every zoom.**  Every layer carries the adapter's draw floor as its `minzoom`
 * (below it the overlay is not drawn at all — the wide view stays the chart's), and the fill and
 * outline opacities are `interpolate` ramps from the low-zoom values up to full strength by
 * `OVERLAY_RAMP_FULL_ZOOM`, so a Gulf-wide view does not drown the soundings.  An adapter with a
 * `labelField` (BOEM lease blocks: `ac_label`) also gets a `symbol` layer at `labelMinZoom` with
 * `text-allow-overlap: false` (collision-aware, never stacked over the chart's own labels) and
 * `text-optional: true`, reading the palette's text role with the scheme-calibrated halo.
 *
 * **Visibility is `layout.visibility`, not presence.**  Every installed overlay keeps its source
 * and its layers in the style; a hidden one carries `"none"`, so showing or hiding it is a
 * `setLayoutProperty` on these layers (`chartDisplayApply.applyOverlayVisibility`) — no `setStyle`,
 * no tile reload, no camera move.
 *
 * The source is `overlay-<id>` and the layers are `overlay-<id>-fill` / `overlay-<id>-outline` /
 * `overlay-<id>-label`, so nothing here can collide with `chart`, `mlt-backdrop`, `backdrop`,
 * `chart-coverage` or any `mlt-*` layer.
 */
function overlaySourceAndLayers(
  overlay: ChartOverlayLayer,
  palette: ChartPalette,
): { source: ChartStyle["sources"]; layers: ChartStyle["layers"] } {
  const { adapter, archive } = overlay;
  // The ids come from the same helpers `overlayLayerIds` returns — never a second spelling.
  const [fillId, outlineId] = overlayLayerIds(adapter);
  const visibility = overlay.visible ? "visible" : "none";
  const source: ChartStyle["sources"] = {
    [adapter.sourceId]: {
      type: "vector",
      tiles: tilesFor(archive.archive_id),
      minzoom: archive.min_zoom,
      maxzoom: archive.max_zoom,
      bounds: boundsArray(archive.bounds),
      ...vectorSourceEncoding({ tile_type: archive.tile_type }),
    },
  };
  const layers: ChartStyle["layers"] = [
    {
      id: fillId,
      type: "fill",
      source: adapter.sourceId,
      "source-layer": adapter.sourceLayer,
      minzoom: adapter.minZoom,
      layout: { visibility },
      paint: {
        "fill-color": palette[adapter.fillRole],
        "fill-opacity": [
          "interpolate",
          ["linear"],
          ["zoom"],
          adapter.minZoom,
          OVERLAY_LOW_ZOOM_FILL_OPACITY,
          OVERLAY_RAMP_FULL_ZOOM,
          OVERLAY_FILL_OPACITY,
        ],
        "fill-outline-color": palette[adapter.lineRole],
      },
    },
    {
      id: outlineId,
      type: "line",
      source: adapter.sourceId,
      "source-layer": adapter.sourceLayer,
      minzoom: adapter.minZoom,
      layout: { visibility },
      paint: {
        "line-color": palette[adapter.lineRole],
        "line-width": 1.4,
        "line-opacity": [
          "interpolate",
          ["linear"],
          ["zoom"],
          adapter.minZoom,
          OVERLAY_LOW_ZOOM_LINE_OPACITY,
          OVERLAY_RAMP_FULL_ZOOM,
          OVERLAY_LINE_OPACITY,
        ],
      },
    },
  ];
  if (adapter.labelField !== null) {
    // The paired label layer: collision-aware (`text-allow-overlap: false`) and droppable, so a
    // lease-block label never paints over a chart label or another block's name.  The archive's
    // own property casing is tried first, then the upper-case twin — a baked archive may carry
    // `ac_label` or `AC_LAB`, and a case difference must not leave the labels blank.
    const label = adapter.labelField;
    layers.push({
      id: overlayLabelLayerId(adapter),
      type: "symbol",
      source: adapter.sourceId,
      "source-layer": adapter.sourceLayer,
      minzoom: adapter.labelMinZoom,
      layout: {
        visibility,
        "text-field": [
          "coalesce",
          ["get", label],
          ["get", label.toUpperCase()],
        ] as ChartTextField,
        "text-font": [CHART_FONT_STACK],
        "text-size": 11,
        "text-allow-overlap": false,
        "text-optional": true,
      },
      // Bare ink while `CHART_TEXT_HALO_WIDTH` is 0 (`CHART_TEXT_HALO_ENABLED`); the scheme's halo
      // returns at 1.2 px when the switch is turned back on.
      paint: {
        "text-color": palette[adapter.labelRole],
        ...(CHART_TEXT_HALO_ENABLED
          ? { "text-halo-color": haloFor(palette), "text-halo-width": 1.2 }
          : {}),
      },
    });
  }
  return { source, layers };
}

/**
 * Applies a freshly built style to the live map as paint-only updates: every layer's paint
 * properties are pushed through `setPaintProperty`, so the sources, the tiles, the glyph atlas
 * and the camera are untouched.  This is the scheme/dimmer path — `setStyle` here is what makes
 * the first scheme switch stall (the style is rebuilt and the symbol layers re-lay out).
 */
export function applyStylePaint(map: MapLibreMap, style: ChartStyle): void {
  for (const layer of style.layers) {
    if (!map.getLayer(layer.id)) continue; // the archive does not carry that source-layer
    const paint = ("paint" in layer ? layer.paint : undefined) as Record<string, unknown> | undefined;
    if (!paint) continue;
    for (const [property, value] of Object.entries(paint)) {
      // `setPaintProperty` is generic over the paint-property name, so a dynamic key cannot be
      // narrowed at compile time; the value is the one this module's own builder just produced.
      map.setPaintProperty(layer.id, property as never, value as never);
    }
  }
}
