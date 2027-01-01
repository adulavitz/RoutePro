/**
 * chartSymbols.ts — the original sprite pack: authored SVG sources rasterized in-process and
 * registered with MapLibre's `addImage`, painted from the same resolved chart palette that colours
 * the style layers.
 *
 * Four rules this module keeps:
 *
 *   • **No literal colour in a symbol.**  Every SVG in `src/assets/symbols/svg/` names `--chart-*`
 *     roles only (`var(--chart-symbol-port)`, `var(--chart-rim)`, …) plus the one pseudo-token
 *     `--chart-halo`, which resolves through `haloFor(palette)` so a halo follows the scheme's ink
 *     polarity.  The rasteriser fills the roles from the `ChartPalette` handed to it, so Day, Dusk
 *     and Night (and the dimmer) each get a sprite drawn from their own measured table — there is
 *     no second palette to drift.
 *
 *   • **No dependency, no protocol route.**  The SVG source is bundled as raw text by Vite
 *     (`?raw` import glob), rasterized onto a 2D canvas at 1x + 2x (`pixelRatio: 2`, 48 px
 *     ImageData for a 24 px sprite) and handed to `map.addImage` — nothing leaves the webview and
 *     no new Tauri command exists.
 *
 *   • **Re-registered after every `setStyle`.**  A rebuilt style starts with no images of its own
 *     and `addImage` refuses a duplicate id, so the module removes-then-adds and re-applies after
 *     each style build; `waitForStyle` holds the registration until the style has loaded.
 *
 *   • **Idempotent per palette.**  Registration is keyed by a fingerprint of the resolved palette,
 *     so a no-op palette (a repaint, a pointer move, a re-render) never re-rasterizes the pack.
 */
import type { Map as MapLibreMap } from "maplibre-gl";

import {
  CHART_TOKEN_ROLES,
  haloFor,
  type ChartColorRole,
  type ChartPalette,
} from "./chartPalette";
import { describeThrowable, logError, logInfo, logWarn } from "./logging";

/** Logical (CSS px) edge of every authored symbol — mirrors `sprite-manifest.json` `pixel_size`. */
export const CHART_SYMBOL_PIXEL_SIZE = 24;

/** Device-pixel multiplier the atlas is rasterized at (`pixelRatio` on `addImage`). */
export const CHART_SYMBOL_PIXEL_RATIO = 2;

/**
 * The one pseudo-token an SVG may name beside the palette roles: `haloFor` picks the light or dark
 * halo for the scheme's ink, so the sprite keeps its outline when the dimmer flips the ink polarity.
 */
const HALO_TOKEN = "--chart-halo";

const RAW_SOURCES = import.meta.glob("./assets/symbols/svg/*.svg", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

/** `symbol_id` -> authored SVG source (the file name is the manifest `symbol_id`). */
const SYMBOL_SOURCES: ReadonlyMap<string, string> = new Map(
  Object.entries(RAW_SOURCES).map(([path, source]) => [
    path.slice(path.lastIndexOf("/") + 1).replace(/\.svg$/i, ""),
    source,
  ]),
);

/** Reverse of `CHART_TOKEN_ROLES`: CSS custom property -> palette role key. */
const ROLE_BY_TOKEN: ReadonlyMap<string, ChartColorRole> = new Map(
  (Object.entries(CHART_TOKEN_ROLES) as [ChartColorRole, string][]).map(([role, token]) => [
    token,
    role,
  ]),
);

const TOKEN_REFERENCE = /var\(\s*(--chart-[a-z0-9-]+)\s*\)/gi;

/** The authored symbol ids this bundle carries (file-name order). */
export function chartSymbolIds(): string[] {
  return [...SYMBOL_SOURCES.keys()].sort();
}

/** Replaces every `var(--chart-*)` in one SVG with the scheme palette's resolved colour. */
function fillSymbolTokens(source: string, palette: ChartPalette): string {
  return source.replace(TOKEN_REFERENCE, (_match, token: string) => {
    if (token === HALO_TOKEN) return haloFor(palette);
    const role = ROLE_BY_TOKEN.get(token);
    if (!role) {
      logWarn(`[chart] symbol SVG names unknown token ${token} — painting it transparent`);
      return "transparent";
    }
    return palette[role];
  });
}

/**
 * Rasterizes one SVG source to an ImageData at `width × height` (logical px) times the sprite
 * pixel ratio.
 *
 * Exported for the voyage overlay's leg callout sprites: a runtime-drawn icon goes through the same
 * rasteriser and pixel ratio the chart sprites do, so both land on the canvas at the same device
 * resolution and there is one path to get right.  The default is the square 24 px chart sprite; the
 * callout's fletched arrow is long and thin, so it passes its own width and height.
 */
export function rasterizeSymbolSvg(
  source: string,
  width: number = CHART_SYMBOL_PIXEL_SIZE,
  height: number = width,
): Promise<ImageData> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const pixelsWide = Math.max(1, Math.round(width * CHART_SYMBOL_PIXEL_RATIO));
      const pixelsHigh = Math.max(1, Math.round(height * CHART_SYMBOL_PIXEL_RATIO));
      const canvas = document.createElement("canvas");
      canvas.width = pixelsWide;
      canvas.height = pixelsHigh;
      const context = canvas.getContext("2d");
      if (!context) {
        reject(new Error("a 2D canvas context is unavailable — the symbol cannot be rasterized"));
        return;
      }
      context.drawImage(image, 0, 0, pixelsWide, pixelsHigh);
      resolve(context.getImageData(0, 0, pixelsWide, pixelsHigh));
    };
    image.onerror = () => reject(new Error("the SVG source could not be decoded"));
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`;
  });
}

interface SymbolAtlas {
  key: string;
  images: Map<string, ImageData>;
}

let atlasCache: SymbolAtlas | null = null;
let requestedAtlasKey: string | null = null;

/** A deterministic identity for the colours a sprite depends on (every resolved palette role). */
export function symbolPaletteKey(palette: ChartPalette): string {
  return (Object.keys(CHART_TOKEN_ROLES) as ChartColorRole[])
    .map((role) => palette[role])
    .join("|");
}

/** The rasterized pack for one palette, cached by its palette fingerprint. */
async function atlasFor(palette: ChartPalette): Promise<SymbolAtlas> {
  const key = symbolPaletteKey(palette);
  if (atlasCache?.key === key) return atlasCache;
  requestedAtlasKey = key;
  const entries = await Promise.all(
    [...SYMBOL_SOURCES.entries()].map(
      async ([id, source]) =>
        [id, await rasterizeSymbolSvg(fillSymbolTokens(source, palette))] as const,
    ),
  );
  const atlas: SymbolAtlas = { key, images: new Map(entries) };
  // A newer palette asked for its atlas while this one was rasterizing: keep the cache on the
  // newer request (the caller re-checks its own key before registering anyway).
  if (requestedAtlasKey === key) atlasCache = atlas;
  return atlas;
}

/**
 * Resolves once the map's current style has loaded; `false` when the map is removed first.
 *
 * The probe is `map.getStyle()`, NOT `map.isStyleLoaded()`: MapLibre reports the latter false
 * while any source or tile is still loading — including after `style.load` has already fired for
 * that style — so a registration deferred on it could wait for a `style.load` that never comes.
 * `serialize()` answers undefined only between `setStyle` and that style's `style.load`.
 */
function waitForStyle(map: MapLibreMap): Promise<boolean> {
  if (map.getStyle()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const onLoad = () => finish(true);
    const onRemove = () => finish(false);
    const finish = (loaded: boolean) => {
      map.off("style.load", onLoad);
      map.off("remove", onRemove);
      resolve(loaded);
    };
    map.once("style.load", onLoad);
    map.once("remove", onRemove);
  });
}

const appliedKey = new WeakMap<MapLibreMap, string>();
const requestedKey = new WeakMap<MapLibreMap, string>();

/**
 * Registers the rasterized pack on `map`, drawn from `palette`.
 *
 * `refresh: true` re-registers after a `setStyle` (the rebuilt style carries no images of its
 * own); without it, a palette fingerprint already applied to this map is a no-op.  Failures are
 * recorded (Rule 8) — a sprite that could not be drawn must not disappear silently.
 */
export async function applyChartSymbolImages(
  map: MapLibreMap,
  palette: ChartPalette,
  options: { refresh?: boolean } = {},
): Promise<void> {
  const key = symbolPaletteKey(palette);
  requestedKey.set(map, key);
  if (!options.refresh && appliedKey.get(map) === key) return;
  try {
    if (!(await waitForStyle(map))) return;
    const atlas = await atlasFor(palette);
    if (requestedKey.get(map) !== key) return; // superseded while the style or atlas loaded
    for (const [id, image] of atlas.images) {
      if (map.hasImage(id)) map.removeImage(id);
      map.addImage(id, image, { pixelRatio: CHART_SYMBOL_PIXEL_RATIO });
    }
    appliedKey.set(map, key);
    logInfo(
      `[chart] ${atlas.images.size} symbol image(s) registered at ${CHART_SYMBOL_PIXEL_SIZE}px ×${CHART_SYMBOL_PIXEL_RATIO}`,
    );
  } catch (err) {
    logError(`[chart] symbol images could not be applied: ${describeThrowable(err)}`);
  }
}
