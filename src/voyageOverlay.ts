/**
 * voyageOverlay.ts — the MapLibre adapter for the `routepro-voyage` source.
 *
 * The planned route is **task chrome**, outside the chart display plan: one namespaced GeoJSON
 * source (`VOYAGE_SOURCE_ID`) and four token-only layers (a haloed route line, a waypoint disc
 * and the waypoint label — `Wpt 02 - Bollinger QR` on a light-yellow pill), painted from the
 * scheme palette the measurement overlay uses — no raw colour.  `readAppliedDisplay` ignores the
 * source through `isToolOverlaySourceId` (which covers
 * `routepro-voyage` since V011/M1), so it can never look like display drift.
 *
 * The layer install probes `map.getStyle()`, NOT `map.isStyleLoaded()`: MapLibre reports the
 * latter false while any source or tile loads — including after `style.load` fired — so a gated
 * install would silently skip the re-install after a style rebuild (the vrmEblOverlay lesson).
 * `style.load` re-installs with the fresh palette and re-pushes the current geometry; `idle`
 * retries a deferred install or data push.
 */
import type {
  GeoJSONSource,
  LayerSpecification,
  Map as MapLibreMap,
  SourceSpecification,
} from "maplibre-gl";

import { haloFor, type ChartPalette } from "./chartPalette";
import { describeThrowable, logDebug, logWarn } from "./logging";
import { VOYAGE_SOURCE_ID, voyageFeatureCollection } from "./voyage";
import type { VoyageCalcMethod } from "./types";

/** The voyage layers, bottom → top (the gate pins this list). */
export const VOYAGE_LAYER_IDS = [
  "voyage-line-casing",
  "voyage-line",
  "voyage-leg-label",
  "voyage-vertex",
  "voyage-label",
] as const;

export interface VoyageOverlayOptions {
  map: MapLibreMap;
  getPalette: () => ChartPalette;
  /** The draft waypoints in order (index IS the order — the feature builder takes seq_order). */
  getWaypoints: () => ReadonlyArray<{
    readonly lat: number;
    readonly lon: number;
    readonly name?: string;
  }>;
  /** The active route's calculation method — the geometry the leg labels are measured in. */
  getCalcMethod: () => VoyageCalcMethod;
}

export interface VoyageOverlay {
  /** Re-pushes the current waypoints (called after a provider state or unit change). */
  refresh(): void;
  /** Removes listeners; the source and layers go with the style on the next rebuild. */
  dispose(): void;
}

function voyageSourceSpec(): SourceSpecification {
  return {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] },
  } as SourceSpecification;
}

/** The three voyage layers, painted from the chart-chrome palette roles (no raw colour). */
export function voyageLayers(palette: ChartPalette): LayerSpecification[] {
  const halo = haloFor(palette);
  return [
    {
      id: "voyage-line-casing",
      type: "line",
      source: VOYAGE_SOURCE_ID,
      filter: ["==", ["get", "kind"], "route"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": halo, "line-width": 8.5, "line-opacity": 0.85 },
    },
    {
      // The active route is drawn boldly so it reads over the chart's own routeing and features.
      id: "voyage-line",
      type: "line",
      source: VOYAGE_SOURCE_ID,
      filter: ["==", ["get", "kind"], "route"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": palette.text,
        "line-width": 4.4,
        "line-opacity": 0.95,
        "line-dasharray": [3, 2],
      },
    },
    {
      // `Cse: 220` over `Dist: 2.323 nm` along each leg: placed on the line, rotated with it
      // (`text-rotation-alignment: map`), chart ink with the matching halo so it stays legible over
      // bathymetry and channels.
      id: "voyage-leg-label",
      type: "symbol",
      source: VOYAGE_SOURCE_ID,
      filter: ["==", ["get", "kind"], "leg"],
      layout: {
        "symbol-placement": "line",
        "symbol-spacing": 320,
        "text-field": ["get", "label"],
        "text-size": 11,
        "text-rotation-alignment": "map",
        "text-pitch-alignment": "map",
        "text-allow-overlap": true,
        "text-ignore-placement": true,
      },
      paint: {
        "text-color": palette.text,
        "text-halo-color": halo,
        "text-halo-width": 1.6,
      },
    },
    {
      id: "voyage-vertex",
      type: "circle",
      source: VOYAGE_SOURCE_ID,
      filter: ["==", ["get", "kind"], "waypoint"],
      paint: {
        "circle-color": palette.hudSurface,
        "circle-radius": 4.5,
        "circle-stroke-color": palette.text,
        "circle-stroke-width": 2,
      },
    },
    {
      // `Wpt 02 - Bollinger QR`: the feature's own `label` (built by `waypointLabel`), dark ink on
      // a thick light-yellow halo — the label's pill — so it stands clear of navaids and chart
      // text in every scheme.  Chrome roles, never dimmed (see CHROME_ROLES in chartPalette.ts).
      id: "voyage-label",
      type: "symbol",
      source: VOYAGE_SOURCE_ID,
      filter: ["==", ["get", "kind"], "waypoint"],
      layout: {
        "text-field": ["get", "label"],
        "text-size": 11,
        "text-anchor": "bottom",
        "text-offset": [0, -0.9],
        "text-allow-overlap": true,
        "text-ignore-placement": true,
      },
      paint: {
        "text-color": palette.wptLabelInk,
        "text-halo-color": palette.wptLabel,
        "text-halo-width": 2.6,
      },
    },
  ];
}

/** The voyage overlay controller: one instance per live map (created beside the map). */
export function createVoyageOverlay(options: VoyageOverlayOptions): VoyageOverlay {
  const { map, getPalette, getWaypoints, getCalcMethod } = options;
  /** True once a style.load has fired; addSource/addLayer are legal from then on. */
  let styleReady = false;
  /** Set when an install/data push was deferred so idle can retry it. */
  let dataPending = false;

  function layersReady(): boolean {
    try {
      return VOYAGE_LAYER_IDS.every((id) => Boolean(map.getLayer(id)));
    } catch (err: unknown) {
      logDebug(`[voyage] layer probe skipped: ${describeThrowable(err)}`);
      return false;
    }
  }

  /**
   * Ensures the source and the three layers exist.  `map.isStyleLoaded()` is deliberately NOT
   * used: it is false while any source or tile is loading (including inside `style.load`), which
   * would skip the re-install after a style rebuild.  `styleReady` flips on `style.load`, with a
   * one-time `map.getStyle()` probe if the listener attached after the initial load.
   */
  function installLayers(): boolean {
    if (!styleReady) {
      if (!map.getStyle()) return false;
      styleReady = true;
    }
    try {
      const sourceReady = Boolean(map.getSource(VOYAGE_SOURCE_ID));
      if (sourceReady && layersReady()) return true;
      if (!sourceReady) map.addSource(VOYAGE_SOURCE_ID, voyageSourceSpec());
      for (const id of [...VOYAGE_LAYER_IDS].reverse()) {
        if (map.getLayer(id)) map.removeLayer(id);
      }
      for (const layer of voyageLayers(getPalette())) {
        map.addLayer(layer);
      }
      return true;
    } catch (err: unknown) {
      logDebug(`[voyage] layer install deferred: ${describeThrowable(err)}`);
      return false;
    }
  }

  function pushData(): void {
    if (!installLayers()) {
      dataPending = true;
      return;
    }
    const source = map.getSource(VOYAGE_SOURCE_ID) as GeoJSONSource | undefined;
    if (!source) {
      dataPending = true;
      return;
    }
    const waypoints = getWaypoints().map((waypoint, index) => ({
      seq_order: index,
      lat: waypoint.lat,
      lon: waypoint.lon,
      name: waypoint.name ?? "",
    }));
    dataPending = false;
    void source
      .setData(
        voyageFeatureCollection(
          waypoints,
          getCalcMethod(),
        ) as unknown as Parameters<GeoJSONSource["setData"]>[0],
      )
      .catch((err: unknown) => {
        logWarn(`[voyage] could not update the route overlay: ${describeThrowable(err)}`);
      });
  }

  const onStyleLoad = (): void => {
    styleReady = true;
    pushData();
  };

  const onIdle = (): void => {
    if (dataPending || !layersReady()) pushData();
  };

  map.on("style.load", onStyleLoad);
  map.on("idle", onIdle);
  pushData();

  return {
    refresh(): void {
      pushData();
    },
    dispose(): void {
      map.off("style.load", onStyleLoad);
      map.off("idle", onIdle);
    },
  };
}

