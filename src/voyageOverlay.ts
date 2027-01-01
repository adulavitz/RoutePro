/**
 * voyageOverlay.ts — the MapLibre adapter for the `routepro-voyage` source.
 *
 * The planned route is **task chrome**, outside the chart display plan: one namespaced GeoJSON
 * source (`VOYAGE_SOURCE_ID`) and eight token-only layers — a haloed route line, the haloed focus
 * ring a `Show on chart` action asks for, the leg chevron that points along the bearing, the
 * `196°T · 0.352 nm` leg label, a waypoint disc and the waypoint label (`Wpt 02 - Bollinger QR` on
 * a light-yellow pill) — painted from the scheme palette the measurement overlay uses, no raw
 * colour.
 * `readAppliedDisplay` ignores the source through `isToolOverlaySourceId` (which covers
 * `routepro-voyage` since V011/M1), so it can never look like display drift.  Every symbol layer
 * carries `CHART_FONT_STACK`: the glyph endpoint serves that one stack (U+0000–U+00FF), and a layer
 * with no `text-font` asks MapLibre for its default `Open Sans` stack and renders blank.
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
import { CHART_FONT_STACK } from "./chartFonts";
import { rasterizeSymbolSvg, CHART_SYMBOL_PIXEL_RATIO } from "./chartSymbols";
import {
  LEG_CALLOUT_ANCHOR_DEADBAND_PX,
  LEG_CALLOUT_ARROW_SIZE,
  LEG_CALLOUT_TEXT_SIZE,
  legAnchorShiftPx,
  selectVisibleLegCallouts,
  type LegAnchor,
  type LegAnchorView,
  type LegCalloutKind,
} from "./legCallout";
import { describeThrowable, logDebug, logWarn } from "./logging";
import { routeLegViews, type RouteLegView } from "./route";
import { VOYAGE_SOURCE_ID, voyageFeatureCollection } from "./voyage";
import type { VoyageCalcMethod } from "./types";

/** The registered image the leg callout's arrow paints from (per palette, dropped with the style). */
export const VOYAGE_LEG_ARROW_IMAGE = "voyage-leg-arrow-fletched";

/** The sprite's logical size: 240 × 24 px — a long arrow with a clear gap for the labels. */
export const VOYAGE_LEG_ARROW_SIZE: readonly [number, number] = [240, LEG_CALLOUT_ARROW_SIZE];

/** `icon-size` for the compact mid-zoom chevron — a little over half the full arrow. */
export const LEG_CALLOUT_COMPACT_ICON_SIZE = 0.55;

/**
 * The leg's **fletched arrow** as SVG — a slim shaft with notched tail feathers at the origin end
 * and a pointed head at the destination end, pointing **east** at rest so `icon-rotate:
 * arrowRotationDeg` aims it along the leg.  The sprite carries a **transparent gap in the middle**,
 * wide enough for both callout labels: the shaft is broken behind `Course 191°T` / `Dist 1.120 NM`
 * instead of running through them, and the whole callout sits beside the trackline rather than on
 * the dashed route line.
 *
 * **No halo pass** — the callout is drawn unhaloed on the chart, like the chart's own lettering, and
 * the stroke is deliberately slim (1.8 px shaft, a 5 px half-head) so it stays crisp at pilotage
 * zoom without overpowering the 4.4 px trackline beside it.  The ink is the chart-chrome role
 * passed in, never a literal.
 */
export function legArrowSvg(ink: string): string {
  const [width, height] = VOYAGE_LEG_ARROW_SIZE;
  const y = height / 2;
  // Tail piece: notched feathers (the V-cut at the back) and the first shaft run.
  const feathers = `M7 ${y - 8} L25 ${y} L7 ${y + 8} L14 ${y} Z`;
  const tailShaft = `M14 ${y} H58`;
  // Head piece: the second shaft run and the pointed head.
  const headShaft = `M182 ${y} H211`;
  const head = `M211 ${y - 5} L231 ${y} L211 ${y + 5} Z`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" ` +
    `viewBox="0 0 ${width} ${height}">` +
    `<g fill="${ink}" stroke="${ink}" stroke-width="1.8" stroke-linecap="round" ` +
    `stroke-linejoin="round">` +
    `<path d="${tailShaft}" fill="none"/>` +
    `<path d="${headShaft}" fill="none"/>` +
    `<path d="${feathers}"/>` +
    `<path d="${head}"/>` +
    `</g>` +
    `</svg>`
  );
}

/** The voyage layers, bottom → top (the gate pins this list). */
export const VOYAGE_LAYER_IDS = [
  "voyage-line-casing",
  "voyage-line",
  "voyage-focus-halo",
  "voyage-focus",
  "voyage-leg-arrow",
  "voyage-leg-course",
  "voyage-leg-distance",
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
  /** Marks one fix with the focus ring (`null` clears it). */
  setFocus(point: { readonly lat: number; readonly lon: number } | null): void;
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
      // The fix the chart was asked to show (`Show on chart`, a waypoint badge): a thin **haloed**
      // ring, no plate.  Two stroked rings, not one — the wide `hudSurface` ring is the plate and
      // the narrow `text` ring is the rim, so the marker reads over any chart ground in every
      // scheme (the HUD capsule's own plate + rim pairing).  `circle-opacity: 0` hides the fill —
      // the stroke is its own paint property — which is how a ring is drawn from tokens alone.
      id: "voyage-focus-halo",
      type: "circle",
      source: VOYAGE_SOURCE_ID,
      filter: ["==", ["get", "kind"], "focus"],
      paint: {
        "circle-radius": 14,
        "circle-opacity": 0,
        "circle-stroke-color": palette.hudSurface,
        "circle-stroke-width": 6,
        "circle-stroke-opacity": 0.85,
      },
    },
    {
      id: "voyage-focus",
      type: "circle",
      source: VOYAGE_SOURCE_ID,
      filter: ["==", ["get", "kind"], "focus"],
      paint: {
        "circle-radius": 14,
        "circle-opacity": 0,
        "circle-stroke-color": palette.text,
        "circle-stroke-width": 2.5,
        "circle-stroke-opacity": 0.95,
      },
    },
    {
      // The leg's **fletched arrow** — a registered image sprite (see `legArrowSvg`): a slim haloed
      // shaft with notched feathers and a pointed head, with a transparent gap in the middle for the
      // callout labels.  `icon-rotate` is the leg's true travel bearing in the sprite's east-pointing
      // frame (`arrowRotationDeg = bearing − 90`), and `icon-offset` lifts it into the `Course`
      // label's column — perpendicular to the trackline, so the dashed route line itself stays clear.
      // Both offsets are expressions over the feature: the side mirrors with the bearing.
      id: "voyage-leg-arrow",
      type: "symbol",
      source: VOYAGE_SOURCE_ID,
      filter: ["==", ["get", "kind"], "leg-arrow"],
      layout: {
        "icon-image": VOYAGE_LEG_ARROW_IMAGE,
        // `compact` is the mid-zoom direction chevron: a smaller sprite, no labels beside it.
        "icon-size": ["case", ["get", "compact"], LEG_CALLOUT_COMPACT_ICON_SIZE, 1],
        "icon-rotate": ["get", "arrowRotationDeg"],
        "icon-rotation-alignment": "map",
        "icon-pitch-alignment": "map",
        "icon-offset": ["array", "number", 2, ["get", "offset"]],
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
      },
    },
    {
      // `Course 191°T` — the leg's course, leg-aligned and readable (`textRotationDeg`), lifted off
      // the trackline into its own column by `offset` (which side is the bearing's business —
      // `legCalloutSpec`).  The halo is the HUD plate role and thick enough to be a pill, so the
      // text reads over chart ink and never touches the route line.
      id: "voyage-leg-course",
      type: "symbol",
      source: VOYAGE_SOURCE_ID,
      filter: ["==", ["get", "kind"], "leg-course"],
      layout: {
        "text-field": ["get", "label"],
        "text-font": [CHART_FONT_STACK],
        "text-size": LEG_CALLOUT_TEXT_SIZE,
        "text-offset": ["array", "number", 2, ["get", "offset"]],
        "text-rotate": ["get", "textRotationDeg"],
        "text-rotation-alignment": "map",
        "text-pitch-alignment": "map",
        "text-keep-upright": false,
        "text-allow-overlap": true,
        "text-ignore-placement": true,
      },
      paint: {
        // Unhaloed chart ink, like the chart's own lettering: no plate, no halo.
        "text-color": palette.text,
      },
    },
    {
      // `Dist 1.120 NM` — the same anchor and rotation, the opposite side of the trackline, so the
      // two labels straddle the leg and neither sits on the dashed line.
      id: "voyage-leg-distance",
      type: "symbol",
      source: VOYAGE_SOURCE_ID,
      filter: ["==", ["get", "kind"], "leg-distance"],
      layout: {
        "text-field": ["get", "label"],
        "text-font": [CHART_FONT_STACK],
        "text-size": LEG_CALLOUT_TEXT_SIZE,
        "text-offset": ["array", "number", 2, ["get", "offset"]],
        "text-rotate": ["get", "textRotationDeg"],
        "text-rotation-alignment": "map",
        "text-pitch-alignment": "map",
        "text-keep-upright": false,
        "text-allow-overlap": true,
        "text-ignore-placement": true,
      },
      paint: {
        "text-color": palette.text,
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
        "text-font": [CHART_FONT_STACK],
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
  /** Set by `dispose()`: a pending raster promise or frame must not touch a disposed map. */
  let disposed = false;
  /** The fix the chart was asked to show; `null` until a `Show on chart` action sets one. */
  let focus: { readonly lat: number; readonly lon: number } | null = null;

  function layersReady(): boolean {
    try {
      return VOYAGE_LAYER_IDS.every((id) => Boolean(map.getLayer(id)));
    } catch (err: unknown) {
      logDebug(`[voyage] layer probe skipped: ${describeThrowable(err)}`);
      return false;
    }
  }

  /**
   * Registers the leg callout's fletched arrow sprite for `palette` — idempotent per palette, and
   * re-run after every style rebuild (a rebuilt style carries no images of its own, so the
   * `icon-image` layer would draw nothing).  The rasteriser is async (an SVG decode through a
   * canvas), so the layers may be installed a frame before the image lands; `addImage` repaints
   * when it does.
   */
  let arrowImageKey: string | null = null;

  function ensureArrowImage(palette: ChartPalette): void {
    const key = `${palette.text}|${haloFor(palette)}`;
    if (arrowImageKey === key && map.hasImage(VOYAGE_LEG_ARROW_IMAGE)) return;
    arrowImageKey = key;
    void rasterizeSymbolSvg(
      legArrowSvg(palette.text),
      VOYAGE_LEG_ARROW_SIZE[0],
      VOYAGE_LEG_ARROW_SIZE[1],
    )
      .then((image) => {
        // The overlay may have been disposed while the SVG rasterised: touching a removed map
        // throws, so the frame is simply abandoned (nothing left to paint it on).
        if (disposed || arrowImageKey !== key) return;
        if (map.hasImage(VOYAGE_LEG_ARROW_IMAGE)) map.removeImage(VOYAGE_LEG_ARROW_IMAGE);
        map.addImage(VOYAGE_LEG_ARROW_IMAGE, image, { pixelRatio: CHART_SYMBOL_PIXEL_RATIO });
        logDebug(`[voyage] leg arrow sprite ${VOYAGE_LEG_ARROW_IMAGE} registered (${key})`);
      })
      .catch((err: unknown) => {
        if (disposed) return;
        logWarn(`[voyage] the leg arrow sprite could not be registered: ${describeThrowable(err)}`);
      });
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
      const palette = getPalette();
      // The chevron's image is registered before the layers: a rebuilt style has dropped every
      // image, and registering is idempotent (it re-adds only when the palette or the style
      // changed), so an `icon-image` layer never paints against a missing image.
      ensureArrowImage(palette);
      const sourceReady = Boolean(map.getSource(VOYAGE_SOURCE_ID));
      if (sourceReady && layersReady()) return true;
      if (!sourceReady) map.addSource(VOYAGE_SOURCE_ID, voyageSourceSpec());
      for (const id of [...VOYAGE_LAYER_IDS].reverse()) {
        if (map.getLayer(id)) map.removeLayer(id);
      }
      for (const layer of voyageLayers(palette)) {
        map.addLayer(layer);
      }
      // One debug record per (re)install so the live log states what the canvas has: the layer ids
      // in paint order and whether the chevron's image is already registered.  Without it a missing
      // chevron is indistinguishable from a missing layer or a missing image.
      logDebug(
        `[voyage] layers installed: ${VOYAGE_LAYER_IDS.join(", ")}; leg chevron image ` +
          `${map.hasImage(VOYAGE_LEG_ARROW_IMAGE) ? "present" : "pending"}`,
      );
      return true;
    } catch (err: unknown) {
      logDebug(`[voyage] layer install deferred: ${describeThrowable(err)}`);
      return false;
    }
  }

  /**
   * The live view the callout anchors are clipped to — the map's container size plus its own
   * project / unproject pair.  `null` when the map has no measurable container yet (the first push
   * before layout), which leaves the callout on the geographic midpoint.
   */
  function anchorView(): LegAnchorView | null {
    try {
      const container = map.getContainer();
      const width = container.clientWidth;
      const height = container.clientHeight;
      if (!(width > 0) || !(height > 0)) return null;
      return {
        width,
        height,
        project: (lat, lon) => {
          const point = map.project([lon, lat]);
          return [point.x, point.y] as const;
        },
        unproject: (x, y) => {
          const lngLat = map.unproject([x, y]);
          return { lat: lngLat.lat, lon: lngLat.lng };
        },
      };
    } catch (err: unknown) {
      logDebug(`[voyage] anchor view unavailable: ${describeThrowable(err)}`);
      return null;
    }
  }

  /** The leg anchors and callout modes last pushed — the deadband / change memory. */
  let pushedAnchors: ReadonlyArray<LegAnchor | null> = [];
  let pushedModes: ReadonlyArray<LegCalloutKind | null> = [];
  let pushedSignature = "";
  /** Pending rAF handle for a coalesced view replan (null when none is queued). */
  let anchorFrame: number | null = null;

  /**
   * The leg the operator is working on: the `Show on chart` focus fix's nearest leg, or `null` and
   * the visibility policy falls back to the leg nearest the viewport centre.
   */
  function focusedLegIndexFor(
    legViews: ReadonlyArray<RouteLegView>,
    view: LegAnchorView,
  ): number | null {
    if (focus === null) return null;
    const [fx, fy] = view.project(focus.lat, focus.lon);
    if (!Number.isFinite(fx) || !Number.isFinite(fy)) return null;
    let best: number | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const leg of legViews) {
      if (leg.anchorPx === null) continue;
      const distance = Math.hypot(leg.anchorPx[0] - fx, leg.anchorPx[1] - fy);
      if (distance < bestDistance) {
        best = leg.index;
        bestDistance = distance;
      }
    }
    return best;
  }

  interface CalloutPlan {
    readonly anchors: ReadonlyArray<LegAnchor | null>;
    readonly modes: ReadonlyArray<LegCalloutKind | null>;
    readonly signature: string;
    readonly moved: boolean;
  }

  /**
   * The callouts for the current view: the visible anchor per leg (`routeLegViews`) plus the
   * **visibility policy** (`selectVisibleLegCallouts` — zoom band, focus, caps, collisions).
   * `moved` is the deadband: a pan that shifts an anchor by a pixel or two, or a zoom that leaves
   * the selection and the anchors alone, answers `false` so the overlay neither re-pushes the whole
   * GeoJSON source nor jitters during a drag.
   */
  function planCallouts(): CalloutPlan {
    const view = anchorView();
    if (!view) {
      return { anchors: pushedAnchors, modes: pushedModes, signature: pushedSignature, moved: false };
    }
    const waypoints = getWaypoints().map((waypoint, index) => ({
      seq_order: index,
      lat: waypoint.lat,
      lon: waypoint.lon,
    }));
    const legViews = routeLegViews(waypoints, getCalcMethod(), view);
    const waypointPx = waypoints
      .filter((waypoint) => Number.isFinite(waypoint.lat) && Number.isFinite(waypoint.lon))
      .map((waypoint) => view.project(waypoint.lat, waypoint.lon));
    const choices = selectVisibleLegCallouts({
      zoom: map.getZoom(),
      viewport: { width: view.width, height: view.height },
      candidates: legViews.flatMap((leg) =>
        leg.anchorPx === null
          ? []
          : [{ index: leg.index, anchor: leg.anchorPx, lengthPx: leg.lengthPx }],
      ),
      focusedLegIndex: focusedLegIndexFor(legViews, view),
      waypoints: waypointPx,
    });
    const modes: Array<LegCalloutKind | null> = legViews.map((leg) => {
      const choice = choices.find((candidate) => candidate.index === leg.index);
      return choice ? choice.kind : null;
    });
    const anchors: ReadonlyArray<LegAnchor | null> = legViews.map((leg) => leg.anchor);
    const signature = choices
      .map((choice) => `${choice.index}:${choice.kind}${choice.focused ? "*" : ""}`)
      .join(",");
    let moved = signature !== pushedSignature || anchors.length !== pushedAnchors.length;
    for (let index = 0; !moved && index < anchors.length; index += 1) {
      const before = pushedAnchors[index] ?? null;
      const after = anchors[index] ?? null;
      if (before === null && after === null) continue;
      if (before === null || after === null) {
        moved = true;
        break;
      }
      if (legAnchorShiftPx(before, after, view.project) > LEG_CALLOUT_ANCHOR_DEADBAND_PX) {
        moved = true;
      }
    }
    return {
      anchors: moved ? anchors : pushedAnchors,
      modes: moved ? modes : pushedModes,
      signature,
      moved,
    };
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
    const plan = planCallouts();
    pushedAnchors = plan.anchors;
    pushedModes = plan.modes;
    pushedSignature = plan.signature;
    const collection = voyageFeatureCollection(
      waypoints,
      getCalcMethod(),
      focus,
      plan.anchors,
      plan.modes,
    );
    // Counts per feature kind and the callout plan: the record that proves what reached the source
    // (a map with no `leg-arrow` feature cannot draw an arrow however good the layer is).
    const counts = new Map<string, number>();
    for (const feature of collection.features) {
      const kind = String((feature.properties as { kind?: string }).kind ?? "?");
      counts.set(kind, (counts.get(kind) ?? 0) + 1);
    }
    logDebug(
      `[voyage] pushed ${collection.features.length} feature(s): ${[...counts.entries()]
        .map(([kind, count]) => `${kind}=${count}`)
        .join(", ")}; callouts: ${plan.signature || "none"}`,
    );
    void source
      .setData(
        collection as unknown as Parameters<GeoJSONSource["setData"]>[0],
      )
      .catch((err: unknown) => {
        logWarn(`[voyage] could not update the route overlay: ${describeThrowable(err)}`);
      });
  }

  /**
   * Coalesced view replan: `move`, `zoom` and `moveend` all funnel into one rAF, and a re-push
   * happens only when the callout plan (selection or anchors) moved past the deadband.  A drag
   * therefore costs at most one evaluation per frame and one `setData` only when the chart has
   * actually changed under the callouts.
   */
  function onViewChange(): void {
    if (anchorFrame !== null || disposed) return;
    const schedule =
      typeof requestAnimationFrame === "function"
        ? requestAnimationFrame
        : (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0);
    anchorFrame = schedule(() => {
      anchorFrame = null;
      // `dispose()` already cancelled this frame when it could; the guard covers the fallback
      // scheduler, whose handle is a timer id the global cancel does not know about.
      if (disposed) return;
      if (planCallouts().moved) pushData();
    }) as unknown as number;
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
  map.on("move", onViewChange);
  map.on("zoom", onViewChange);
  map.on("moveend", onViewChange);
  pushData();

  return {
    refresh(): void {
      if (!disposed) pushData();
    },
    setFocus(point: { readonly lat: number; readonly lon: number } | null): void {
      focus = point;
      if (!disposed) pushData();
    },
    dispose(): void {
      disposed = true;
      map.off("style.load", onStyleLoad);
      map.off("idle", onIdle);
      map.off("move", onViewChange);
      map.off("zoom", onViewChange);
      map.off("moveend", onViewChange);
      if (anchorFrame !== null) {
        if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(anchorFrame);
        else clearTimeout(anchorFrame);
        anchorFrame = null;
      }
    },
  };
}

