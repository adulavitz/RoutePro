/**
 * chartMltStyle.ts — the MapLibre source encoding and layer group for a pre-baked MLT chart.
 *
 * The OpenWaters NOAA ENC archives are MapLibre Vector Tiles (`tile_type = 6`) whose source-layer
 * vocabulary is tile57's, not S-57 acronyms: `areas`, `area_patterns`, `lines`, `point_symbols`,
 * `soundings`, `text`, `pick_areas`.  `chartStyle.ts` builds the converted NOAA (MVT) layers
 * against `depare` / `soundg` / `lights` …, so an MLT archive filtered through that set yields an
 * **empty** layer list — and a `chart` source no layer references is never fetched by MapLibre at
 * all (measured: `style built for archive <mlt-id>` with zero `served its first tile` lines).
 *
 * Three rules this module exists to keep:
 *
 *   • **The encoding is per archive.**  MLT bytes need `encoding: "mlt"` on the vector source; MVT
 *     tiles must NOT carry it.  `vectorSourceEncoding` reads the archive's own `tile_type`, so the
 *     MVT backdrop and every converted NOAA chart keep the default.
 *   • **Only the layers the archive actually carries.**  Each layer is emitted only when its
 *     source-layer is in `archive.vector_layers` (the same gate the MVT path uses).
 *   • **`pick_areas` is never drawn.**  It is a hit-target duplicate of `areas`; drawing it over
 *     `areas` would double the fill and every click would return both.
 *   • **Token-driven colour, measured (Slice 3).**  `areas`, `lines` and `text` carry tile57's
 *     `color_token` (13 distinct values across the installed GoM cells); `text` also carries
 *     `halo_color_token` (CHWHT).  `chartColorTokens` maps each to an existing palette role and the
 *     layers paint a `match` expression whose default is the layer-type role — a token nobody has
 *     measured yet still paints, and the click-to-inspect path logs it once.  `lines` also carries
 *     `width_px` (data-driven, clamped) and `dash` (`"solid"` / `"dashed"` — a data-CONSTANT paint
 *     property, so the linework is split into two layers).
 *   • **Text and soundings are labels (Slice 3).**  `text` renders `["get","text"]`; `soundings`
 *     renders the depth in the operator's unit and rounding (`depthLabelExpression` — chart metres
 *     by default, feet through the exact 0.3048 factor) behind `usableDepthFilter` (a numeric
 *     attribute or numeric string; a missing or non-numeric depth is skipped).  Both use the
 *     embedded `Noto Sans Regular` stack (U+0000–U+00FF — every one of the 1,614 measured labels
 *     is in it).
 *   • **Point symbols use the registered sprite atlas where the variant is 1:1 (Slice 4).**
 *     `point_symbols` is drawn twice: a neutral dot for every mark without a sprite, and a symbol
 *     layer whose `icon-image` matches the 22 `symbol_name` values `chartMltSymbols` maps onto the
 *     existing 52 core sprites.  `LNDARE01` / `INFORM01` anchors and the duplicate `BCNSTK02`
 *     record are suppressed, the five remaining mixed names keep the dot, and the measured
 *     constant `point_symbols.scale` is never a size.
 *   • **Two tiers, one builder.**  `sourceId` / `idPrefix` / `underlay` let the same group be the
 *     active chart (`"chart"`, `mlt-*`) or the coarser 2-tier backdrop beneath it
 *     (`"mlt-backdrop"`, `mlt-backdrop-*`, slightly muted opacities, the same detail zoom guards).
 *     The two tiers never share a layer id or source id.
 *
 * Colour comes from the same `ChartPalette` roles as the MVT layers (`--chart-*` tokens, resolved
 * by scheme) — this module owns no colour of its own (Rule 7).
 */
import {
  CHART_TEXT_HALO_ENABLED,
  haloFor,
  type ChartColorRole,
  type ChartPalette,
} from "./chartPalette.ts";
import type { FilterSpecification } from "maplibre-gl";
import {
  CHART_COLOR_TOKEN_ROLES,
  CHART_HALO_TOKEN_ROLES,
  MLT_DASHED_PATTERN,
  MLT_LINE_WIDTH_DEFAULT_PX,
  MLT_LINE_WIDTH_MAX_PX,
  MLT_LINE_WIDTH_MIN_PX,
  layerFallbackRole,
  tokenColorPairs,
} from "./chartColorTokens.ts";
import {
  pointSymbolCircleFilter,
  pointSymbolIconExpression,
  pointSymbolIconFilter,
} from "./chartMltSymbols.ts";
import { CHART_FONT_STACK } from "./chartFonts.ts";
import {
  CHART_SOUNDING_DOTS_ENABLED,
  DEFAULT_CHART_PRESET,
  MLT_BOUNDARY_DASH,
  MLT_FAIRWAY_CLASSES,
  MLT_FAIRWAY_HIGHLIGHT_DASH,
  MLT_TEXT_LIGHT_CLASSES,
  MLT_TEXT_IMPORTANT_CLASSES,
  MLT_TEXT_NAME_CLASSES,
  MLT_TEXT_OTHER_CLASSES,
  baseClassHideList,
  classHiddenFilter,
  depthLabelExpression,
  depthTextLabelExpression,
  depthShadeStep,
  featureHiddenClasses,
  hiddenClassOpacity,
  normalizeChartPreset,
  safetyContourRange,
  segmentLegendFilter,
  toggledOffClasses,
  usableDepthFilter,
  type ChartPreset,
} from "./chartPreset.ts";
import type { ChartStyle } from "./chartStyle";
import type { ChartArchiveInfo } from "./types";

/** The MapLibre source id every chart archive is addressed by. */
export const CHART_SOURCE_ID = "chart";

/** The foreground MLT layer-id prefix (`mlt-areas` … on source `chart`). */
export const MLT_CHART_LAYER_PREFIX = "mlt-";

/** The tile57 source-layer ids an MLT archive carries. */
export const MLT_SOURCE_LAYERS = {
  areas: "areas",
  areaPatterns: "area_patterns",
  lines: "lines",
  pointSymbols: "point_symbols",
  soundings: "soundings",
  text: "text",
  pickAreas: "pick_areas",
} as const;

/** Never drawn: the hit-target duplicate of `areas`. */
export const MLT_EXCLUDED_SOURCE_LAYERS: ReadonlyArray<string> = [MLT_SOURCE_LAYERS.pickAreas];

/**
 * Zoom floor for the MLT detail group (fills, linework, marks and labels) when no coverage row
 * names the archive.
 *
 * A pre-baked archive's own header says `min_zoom = 0` and every low-zoom tile carries the same
 * detail — measured: the harbour cell US5FOCCA bakes ONE text feature ("Devils Island", font 10)
 * into every tile from z0 to z11, and the Gulf of America cell (US2GOACC, general band, header
 * z0–9) serves a z0 tile holding the whole cell's marks and linework.  Every MLT layer therefore
 * carries this floor as its `minzoom`: without it the opening view at z0 drew one cell's ~16k
 * point symbols and every line/sector at constant pixel size inside a few hundred pixels — the
 * "sector ring" mass.  The real floor is the band floor the backend publishes on
 * `ChartCoverage.min_zoom`; this constant is the fallback when the caller has no coverage row (the
 * approach band's floor).  The MVT (converted NOAA) charts get the same gate from their source's
 * own `min_zoom = 9`.
 */
export const MLT_DETAIL_MIN_ZOOM_DEFAULT = 11;

/** Zoom floor for the sounding numerals — never below this, never below the band floor. */
export const MLT_SOUNDINGS_LABEL_MIN_ZOOM = 12;

/**
 * The 2-tier underlay's own source id and layer-id prefix.  Distinct from the foreground group
 * (`CHART_SOURCE_ID = "chart"`, prefix `"mlt-"`) so `setStyle`, `applyDisplayPlan`'s
 * `applyStylePaint` and the sprite registration can never collide the two tiers: the backdrop is
 * `mlt-backdrop-areas` … on source `mlt-backdrop`, the active chart stays `mlt-areas` … on `chart`.
 */
export const MLT_BACKDROP_SOURCE_ID = "mlt-backdrop";
export const MLT_BACKDROP_LAYER_PREFIX = "mlt-backdrop-";

/**
 * The canonical (tier-free) chart layer id for one MLT layer: the foreground id, `mlt-<role>`.
 *
 * The S-52 category table is keyed by those foreground ids (`mlt-areas`, `mlt-text`,
 * `mlt-area-patterns` …), so the `mlt-backdrop-` underlay and every `mlt-cell-<id>-` composited
 * cell resolve through the same keys as the active chart — one table, every tier.  An id that does
 * not carry its tier prefix is returned untouched (never a guessed role).
 */
export function mltCanonicalLayerId(layerId: string, tierPrefix: string): string {
  return layerId.startsWith(tierPrefix)
    ? `${MLT_CHART_LAYER_PREFIX}${layerId.slice(tierPrefix.length)}`
    : layerId;
}

/**
 * Re-orders same-band MLT layer groups so every **role** paints across all cells before the next
 * role begins: all fills, then all linework, then marks, then labels.
 *
 * Cells clip their features exactly at their own edge, so a contiguous per-cell stack can still let
 * one cell's fill paint over a neighbour's linework on the one-pixel seam they share.  Grouping by
 * role makes the seam order-independent.  `groups` is the tier in paint order — the active chart
 * first, then the composited cells in plan order — each with the id prefix its own group carries;
 * the role order is the first group's own order, and a role only a later group carries still paints
 * after the shared ones (an archive that ships a layer its neighbour lacks loses nothing).
 */
export function transposeMltLayersByRole(
  groups: ReadonlyArray<{ prefix: string; layers: ChartStyle["layers"] }>,
): ChartStyle["layers"] {
  type ChartLayer = ChartStyle["layers"][number];
  const roleOrder: string[] = [];
  const byRole = new Map<string, Map<number, ChartLayer>>();
  groups.forEach((group, index) => {
    for (const layer of group.layers) {
      if (!layer.id.startsWith(group.prefix)) continue;
      const role = layer.id.slice(group.prefix.length);
      let slots = byRole.get(role);
      if (!slots) {
        slots = new Map<number, ChartLayer>();
        byRole.set(role, slots);
        roleOrder.push(role);
      }
      slots.set(index, layer);
    }
  });
  const ordered: ChartStyle["layers"] = [];
  for (const role of roleOrder) {
    const slots = byRole.get(role);
    if (!slots) continue;
    for (let index = 0; index < groups.length; index += 1) {
      const layer = slots.get(index);
      if (layer) ordered.push(layer);
    }
  }
  return ordered;
}

/** One layer to add, and the live layer it must be inserted in front of (`null` = on top). */
export interface LayerInsertion {
  layer: ChartStyle["layers"][number];
  beforeId: string | null;
}

/**
 * Where each missing layer of a target paint order goes — the incremental counterpart of
 * `transposeMltLayersByRole`.  Walks the target top→bottom against the live layer ids so every
 * insertion is placed in front of the nearest existing (or just-inserted) layer above it;
 * `aboveTierId` is the first live layer that sits above the tier, or `null` when the tier reaches
 * the top of the style.  Pure (no MapLibre, no logging), so `check:view` proves an incremental add
 * yields the same layer order as a build from scratch.
 */
export function planLayerInsertions(
  targetLayers: ReadonlyArray<ChartStyle["layers"][number]>,
  liveIds: ReadonlySet<string>,
  aboveTierId: string | null,
): LayerInsertion[] {
  const insertions: LayerInsertion[] = [];
  let anchor: string | null = aboveTierId;
  for (let index = targetLayers.length - 1; index >= 0; index -= 1) {
    const layer = targetLayers[index];
    if (liveIds.has(layer.id)) {
      anchor = layer.id;
      continue;
    }
    insertions.push({ layer, beforeId: anchor });
    anchor = layer.id;
  }
  return insertions;
}

/** The source-layer vocabulary every MLT archive this build reads is styled from (no `pick_areas`). */
export const MLT_DRAWN_SOURCE_LAYERS: ReadonlyArray<string> = [
  MLT_SOURCE_LAYERS.areas,
  MLT_SOURCE_LAYERS.areaPatterns,
  MLT_SOURCE_LAYERS.lines,
  MLT_SOURCE_LAYERS.pointSymbols,
  MLT_SOURCE_LAYERS.soundings,
  MLT_SOURCE_LAYERS.text,
];

/**
 * De-emphasis for the backdrop tier: fills, linework, marks and labels are slightly muted so the
 * coarser underlay reads as context beneath the active chart instead of a double-exposed chart.
 * Opacities only — every colour is still the scheme's own palette role (no second palette).
 */
export const MLT_UNDERLAY_OPACITY = {
  fill: 0.55,
  patternFill: 0.15,
  line: 0.55,
  point: 0.6,
  text: 0.72,
} as const;

/**
 * Options for `mltChartLayers`: the detail zoom floor the group carries, the tier it belongs to
 * and the S-52 preset whose depth shading / contour thresholds the two preset layers follow.
 */
export interface MltLayerOptions {
  /** The archive's effective band floor (`ChartCoverage.min_zoom`) — the detail floor; absent → the default. */
  detailMinZoom?: number | null;
  /** The MapLibre source id every layer references (default `CHART_SOURCE_ID`, `"chart"`). */
  sourceId?: string;
  /** The layer-id prefix (default `"mlt-"`; the backdrop tier uses `MLT_BACKDROP_LAYER_PREFIX`). */
  idPrefix?: string;
  /** De-emphasise the group as an underlay beneath the active chart (opacities only). */
  underlay?: boolean;
  /** The S-52 depth shading / contour preset the depth tint and safety contour follow. */
  preset?: ChartPreset;
}

/** The archive fields the detail zoom floor reads (both optional — a fixture may omit them). */
export type MltZoomLike = Partial<Pick<ChartArchiveInfo, "min_zoom" | "max_zoom">>;

/**
 * The zoom floor the MLT detail group uses, bounded to the archive's own range: never below the
 * archive's declared floor, never above its ceiling (a floor above the ceiling would hide the
 * whole group inside the source's range).  A missing or unusable request falls back to
 * [`MLT_DETAIL_MIN_ZOOM_DEFAULT`].
 */
export function mltDetailMinZoom(archive: MltZoomLike, requested?: number | null): number {
  const wanted =
    typeof requested === "number" && Number.isFinite(requested) && requested > 0
      ? requested
      : MLT_DETAIL_MIN_ZOOM_DEFAULT;
  const floor = Number.isFinite(archive.min_zoom) ? (archive.min_zoom as number) : 0;
  const ceiling = Number.isFinite(archive.max_zoom) ? (archive.max_zoom as number) : wanted;
  return Math.min(ceiling, Math.max(floor, wanted));
}

/** What a vector source must declare for this archive's tiles: `encoding: "mlt"` or nothing. */
export type VectorSourceEncoding = { encoding: "mlt" } | Record<string, never>;

/**
 * The encoding for one archive's vector source.
 *
 * MLT archives carry the bytes but the `routepro-tile://` protocol, like the pmtiles protocol
 * before it, carries no encoding — so the style states it from the archive's own header-derived
 * `tile_type`.  An MVT archive (the shipped backdrop, every converted NOAA chart) gets the
 * MapLibre default, i.e. no `encoding` key at all.
 */
export function vectorSourceEncoding(
  archive: Pick<ChartArchiveInfo, "tile_type">,
): VectorSourceEncoding {
  return archive.tile_type === "mlt" ? { encoding: "mlt" } : {};
}

/** The paint-value types the token expressions are cast to (one cast per family). */
type ChartLayer = ChartStyle["layers"][number];
type FillPaint = NonNullable<Extract<ChartLayer, { type: "fill" }>["paint"]>;
type LinePaint = NonNullable<Extract<ChartLayer, { type: "line" }>["paint"]>;
type CirclePaint = NonNullable<Extract<ChartLayer, { type: "circle" }>["paint"]>;
type SymbolPaint = NonNullable<Extract<ChartLayer, { type: "symbol" }>["paint"]>;
type SymbolLayout = NonNullable<Extract<ChartLayer, { type: "symbol" }>["layout"]>;

/**
 * A MapLibre `match` expression over one property against a token table: the named colour for
 * every known token, the layer-type role as the default — so an unmeasured token paints the
 * fallback rather than nothing (and the click path warns about it once).
 */
function tokenMatch(
  property: string,
  table: Readonly<Record<string, ChartColorRole>>,
  palette: ChartPalette,
  fallback: ChartColorRole,
): unknown {
  const spec: unknown[] = ["match", ["get", property]];
  for (const [token, colour] of tokenColorPairs(palette, table)) spec.push(token, colour);
  spec.push(palette[fallback]);
  return spec;
}

/** `width_px` as a data-driven, clamped line width (measured range 0.907 … 6.047 px). */
function lineWidthValue(): unknown {
  return [
    "max",
    MLT_LINE_WIDTH_MIN_PX,
    [
      "min",
      MLT_LINE_WIDTH_MAX_PX,
      ["to-number", ["get", "width_px"], MLT_LINE_WIDTH_DEFAULT_PX],
    ],
  ];
}

/** A MapLibre `text-anchor` value (the eight compass forms plus centre). */
export type MltTextAnchor =
  | "center"
  | "left"
  | "right"
  | "top"
  | "bottom"
  | "top-left"
  | "top-right"
  | "bottom-left"
  | "bottom-right";

/**
 * The anchor for one feature's measured `halign` / `valign`.  Both are strings in the corpus
 * (`halign` center 858 / left 476 / right 280; `valign` middle 1,051 / bottom 496 / top 67); an
 * absent or unknown value falls back to the centre of that axis, so a missing pair is `"center"`.
 */
export function textAnchorFor(halign: unknown, valign: unknown): MltTextAnchor {
  const h = typeof halign === "string" ? halign.trim().toLowerCase() : "";
  const v = typeof valign === "string" ? valign.trim().toLowerCase() : "";
  const horizontal: "left" | "right" | "center" =
    h === "left" ? "left" : h === "right" ? "right" : "center";
  if (v === "top" || v === "bottom") {
    return horizontal === "center" ? v : (`${v}-${horizontal}` as MltTextAnchor);
  }
  return horizontal;
}

/** The `match` expression form of {@link textAnchorFor} (vertical first, then horizontal). */
export function textAnchorExpression(): unknown {
  const horizontal = (): unknown[] => [
    "match",
    ["get", "halign"],
    "left",
    "left",
    "right",
    "right",
    "center",
  ];
  const row = (vertical: "top" | "bottom"): unknown[] => [
    "match",
    ["get", "halign"],
    "left",
    `${vertical}-left`,
    "right",
    `${vertical}-right`,
    vertical,
  ];
  return [
    "match",
    ["get", "valign"],
    "top",
    row("top"),
    "bottom",
    row("bottom"),
    horizontal(),
  ];
}

/** Bound on each `loff` component (em) — a label offset is a nudge, never a placement. */
export const MLT_LABEL_OFFSET_BOUND = 5;

/**
 * Parses a measured `loff` ("dx,dy", e.g. `"2,0"`) into a bounded `text-offset`.  Anything that
 * is not exactly two finite numbers — empty, one part, non-numeric, NaN — answers `[0, 0]`.
 */
export function parseLabelOffset(
  raw: unknown,
  bound: number = MLT_LABEL_OFFSET_BOUND,
): [number, number] {
  const text = typeof raw === "string" ? raw.trim() : "";
  const parts = text.split(",");
  if (parts.length !== 2) return [0, 0];
  const x = Number(parts[0].trim());
  const y = Number(parts[1].trim());
  if (parts[0].trim() === "" || parts[1].trim() === "") return [0, 0];
  if (!Number.isFinite(x) || !Number.isFinite(y)) return [0, 0];
  const clamp = (value: number): number => Math.min(bound, Math.max(-bound, value));
  return [clamp(x), clamp(y)];
}

/** The six `loff` values measured across the installed GoM cells. */
const MEASURED_LABEL_OFFSETS: ReadonlyArray<string> = [
  "-1,1",
  "1,1",
  "2,0",
  "0,-1",
  "1,0",
  "0,1",
];

/** The measured `loff` strings and their bounded offsets (parsed by {@link parseLabelOffset}). */
export const MLT_LABEL_OFFSETS: Readonly<Record<string, readonly [number, number]>> =
  Object.fromEntries(MEASURED_LABEL_OFFSETS.map((value) => [value, parseLabelOffset(value)]));

/** The `match` expression form of the measured `loff` table; anything else is `[0, 0]`. */
export function textOffsetExpression(): unknown {
  const spec: unknown[] = ["match", ["get", "loff"]];
  for (const key of MEASURED_LABEL_OFFSETS) {
    spec.push(key, ["literal", [...MLT_LABEL_OFFSETS[key]]]);
  }
  spec.push(["literal", [0, 0]]);
  return spec;
}

/**
 * The MLT layer group, in paint order: every fill first, then linework (solid, then dashed), then
 * points, then the text labels — so fine linework is never hidden under an area fill and chart
 * text stays legible over both.
 *
 * Only the source-layers present in `archive.vector_layers` produce a layer.  Colour comes from
 * the measured `color_token` table (`chartColorTokens`) with the layer-type role as the default;
 * `point_symbols`, `soundings` and `area_patterns` carry no `color_token` in the measured corpus
 * and keep their layer-type role.  Every layer carries the detail zoom floor as its `minzoom`
 * (the archive's effective band floor, never the pre-baked header's 0), so below the floor the
 * group draws nothing.
 *
 * The S-52 preset (`options.preset`, `chartPreset`) adds two layers to the group: `depare-depth`
 * paints the water polygons (`class` DEPARE) with the preset's depth-shade `step` over tile57's
 * `drval1` (metres), directly above `areas` so the token fill of land and the rest is untouched;
 * `lines-safety` draws the DEPCNT contour(s) at the safety threshold solid and heavier over the
 * dashed contour linework.
 *
 * The same preset also carries the **display category** down to the class level: in `display_base`
 * the `lines` and `point_symbols` layers add `classHiddenFilter(baseClassHideList(toggles))` (the
 * measured pipeline / cable / routeing / area / quality classes; `allow_base_utilities` removes the
 * four utility classes from that list so they can be inspected in Base) to their filters — a
 * hide-list, so an unmeasured class or a feature with no `class` still draws — and `mlt-text`
 * always drops the measured `SEGMENT <digits>` pipeline-segment legends (`segmentLegendFilter`).
 * Standard and Other draw every class.  `highlight_safety_fairways` adds `lines-fairway`: the
 * measured fairway / TSS classes (`MLT_FAIRWAY_CLASSES`) as a bold dashed regulated-area line,
 * drawn in every category because it is an explicit operator emphasis.
 *
 * The **chart-feature switches** (`featureHiddenClasses`) add one more hide-list per family that is
 * switched off — maritime boundaries, restricted areas, cautionary notes, seabed features, data
 * accuracy — to the `lines` (solid, dashed, and the symbolized boundary) and `point_symbols`
 * filters, in every display category; with every switch on the list is empty and the filters are
 * byte-identical to the ones the chart drew before the switches existed.  `mlt-text` trims the
 * measured `important` label classes (`MLT_TEXT_IMPORTANT_CLASSES`) when `text_important` is off,
 * beside the other three text groups.  The `mlt-backdrop-*` tier
 * is the same builder, so it mirrors all of it.
 */
export function mltChartLayers(
  archive: Pick<ChartArchiveInfo, "vector_layers"> & MltZoomLike,
  palette: ChartPalette,
  options: MltLayerOptions = {},
): ChartStyle["layers"] {
  const present = new Set(archive.vector_layers);
  const layers: ChartStyle["layers"] = [];
  const halo = haloFor(palette);
  // The tier this group belongs to: the foreground chart (`"chart"`, prefix `"mlt-"`) or the
  // coarser backdrop underlay (`"mlt-backdrop"`, prefix `"mlt-backdrop-"`) — ids never collide.
  const sourceId = options.sourceId ?? CHART_SOURCE_ID;
  const prefix = options.idPrefix ?? MLT_CHART_LAYER_PREFIX;
  const underlay = options.underlay === true;
  // The detail floor: the archive's effective band floor (never the header's 0 — a pre-baked
  // archive carries its whole cell's detail in every low-zoom tile).  Every layer below carries it
  // as `minzoom`, so below the band floor the chart draws nothing and the coarser tier (or the
  // shipped land backdrop) shows instead — the same gate the MVT charts get from their source's
  // `min_zoom`.
  const detailFloor = mltDetailMinZoom(archive, options.detailMinZoom);
  const soundingsFloor = mltDetailMinZoom(
    archive,
    Math.max(MLT_SOUNDINGS_LABEL_MIN_ZOOM, detailFloor),
  );
  // The S-52 preset: depth shading (2 / 4 shades + contour thresholds) and the safety-contour
  // highlight.  Normalised once so an unvalidated caller cannot reach the step expression.
  const preset = normalizeChartPreset(options.preset ?? DEFAULT_CHART_PRESET);
  const safetyContour = safetyContourRange(preset);
  // Display category: Base hides the measured non-essential MLT classes (pipeline / cable linework,
  // routeing and area boundaries, quality marks) through a hide-list, so a class the table does
  // not name — or a feature with no class — stays visible (fail-open).  Standard and Other add the
  // full linework and marks back, so the filter is Base-only.  Applies to the `mlt-*` group and the
  // `mlt-backdrop-*` tier alike (one builder).  `baseClassHideList` is the one place the
  // `allow_base_utilities` override removes the four utility classes, so an operator can inspect a
  // pipeline or cable in Base; the pipeline / cable switches still gate their paint below.
  const baseHidden = baseClassHideList(preset.toggles);
  const baseClassFiltered = (filter: unknown): FilterSpecification =>
    (preset.category === "display_base"
      ? ["all", filter, classHiddenFilter(baseHidden)]
      : filter) as FilterSpecification;
  // The chart-feature switches: maritime boundaries, restricted areas, cautionary notes, seabed
  // features and data-accuracy notes each hide their measured classes through the same fail-open
  // hide-list, in EVERY display category (they are operator switches, not a display category).
  // Empty when every switch is on, so the default filters are byte-identical to what the chart
  // drew before the switches existed.  Applied to the geometry layers (`lines`, `point_symbols`)
  // — the surface the Base class hide-list already covers; the measured `areas` source-layer
  // carries none of these families in the 40-archive probe.
  const featureHidden = featureHiddenClasses(preset.toggles);
  const featureGated = featureHidden.length > 0;
  const featureClassFiltered = (filter: unknown): FilterSpecification =>
    (featureGated ? ["all", filter, classHiddenFilter(featureHidden)] : filter) as FilterSpecification;
  // The mariner toggles: pipelines / cables off hide their measured classes by PAINT OPACITY, so
  // the feature stays rendered and the click-to-inspect panel still reads its s57 bag.  The list is
  // empty when both switches are on, which keeps the default preset's paint as plain numbers.
  const hiddenByToggle = toggledOffClasses(preset.toggles);
  const toggleGated = hiddenByToggle.length > 0;
  // Boundary symbolisation: "symbolized" draws the measured `bnd` boundary arcs in their own
  // dash-dot layer, out of the solid/dashed pair; "plain" (the default) leaves every line there.
  const symbolizedBoundary = preset.toggles.boundaryStyle === "symbolized";
  const lineFilter = (dashed: boolean): FilterSpecification => {
    const dash = dashed ? ["==", ["get", "dash"], "dashed"] : ["!=", ["get", "dash"], "dashed"];
    return featureClassFiltered(
      baseClassFiltered(
        symbolizedBoundary ? ["all", dash, ["!=", ["get", "bnd"], 1]] : dash,
      ),
    );
  };
  // The mariner text groups: each switch off hides its measured text classes through the same
  // negated-membership rule (`classHiddenFilter`); with every group on the filter is exactly
  // `segmentLegendFilter()`, which is what the default preset has always carried.
  const textGroupFilters: unknown[] = [segmentLegendFilter()];
  if (!preset.toggles.textImportant) {
    textGroupFilters.push(classHiddenFilter(MLT_TEXT_IMPORTANT_CLASSES));
  }
  if (!preset.toggles.textNames) textGroupFilters.push(classHiddenFilter(MLT_TEXT_NAME_CLASSES));
  if (!preset.toggles.lightDescriptions) {
    textGroupFilters.push(classHiddenFilter(MLT_TEXT_LIGHT_CLASSES));
  }
  if (!preset.toggles.textOther) textGroupFilters.push(classHiddenFilter(MLT_TEXT_OTHER_CLASSES));
  const textFilter = (
    textGroupFilters.length === 1 ? textGroupFilters[0] : ["all", ...textGroupFilters]
  ) as FilterSpecification;
  const colourByToken = (fallback: ChartColorRole) =>
    tokenMatch("color_token", CHART_COLOR_TOKEN_ROLES, palette, fallback);

  if (present.has(MLT_SOURCE_LAYERS.areas)) {
    const fill = colourByToken(layerFallbackRole(MLT_SOURCE_LAYERS.areas)) as FillPaint["fill-color"];
    const depthFill = depthShadeStep(palette, preset, [
      "to-number",
      ["get", "drval1"],
      0,
    ]) as FillPaint["fill-color"];
    layers.push({
      id: `${prefix}areas`,
      type: "fill",
      source: sourceId,
      "source-layer": MLT_SOURCE_LAYERS.areas,
      minzoom: detailFloor,
      // Opaque on the active chart: S-52 fills are specified values and an alpha would blend them
      // into colours the table does not name (the palette module's own rule).  The token decides
      // land vs water.  The backdrop tier alone carries a de-emphasis fill-opacity so the coarser
      // chart beneath reads as context.
      paint: {
        "fill-color": fill,
        "fill-outline-color": fill,
        ...(underlay ? { "fill-opacity": MLT_UNDERLAY_OPACITY.fill } : {}),
      },
    });
    layers.push({
      // Depth shading on the water areas: the tile57 `areas` source-layer carries tile57's
      // `drval1` (metres) on a DEPARE feature, so the S-52 water tiers are stepped on it exactly
      // as the converted-NOAA `depare` layer steps on DRVAL1.  Painted directly above `areas` so it
      // overpaints the token fill of the water polygons only — land and the rest keep their token.
      // `to-number` accepts a numeric string as well as a number; a DEPARE with no usable `drval1`
      // falls back to 0 m, the conservative shallowest tint (never "deep").
      id: `${prefix}depare-depth`,
      type: "fill",
      source: sourceId,
      "source-layer": MLT_SOURCE_LAYERS.areas,
      minzoom: detailFloor,
      filter: ["==", ["get", "class"], "DEPARE"],
      paint: {
        "fill-color": depthFill,
        "fill-outline-color": depthFill,
        ...(underlay ? { "fill-opacity": MLT_UNDERLAY_OPACITY.fill } : {}),
      },
    });
  }

  if (present.has(MLT_SOURCE_LAYERS.areaPatterns)) {
    layers.push({
      id: `${prefix}area-patterns`,
      type: "fill",
      source: sourceId,
      "source-layer": MLT_SOURCE_LAYERS.areaPatterns,
      minzoom: detailFloor,
      paint: {
        "fill-color": palette.waterMid,
        "fill-opacity": underlay ? MLT_UNDERLAY_OPACITY.patternFill : 0.25,
      },
    });
  }

  if (present.has(MLT_SOURCE_LAYERS.lines)) {
    const linePaint = (dashed: boolean): LinePaint => ({
      "line-color": colourByToken(layerFallbackRole(MLT_SOURCE_LAYERS.lines)) as LinePaint["line-color"],
      "line-width": lineWidthValue() as LinePaint["line-width"],
      // Pipelines / cables off -> opacity 0 for those classes (still rendered, still inspectable).
      "line-opacity": hiddenClassOpacity(
        hiddenByToggle,
        underlay ? MLT_UNDERLAY_OPACITY.line : 0.9,
      ) as LinePaint["line-opacity"],
      ...(dashed ? { "line-dasharray": [...MLT_DASHED_PATTERN] } : {}),
    });
    // `line-dasharray` is a data-CONSTANT paint property, so the measured `dash` string
    // ("solid" | "dashed") is expressed as two layers over the same source-layer.  Both carry the
    // detail floor: light-sector arcs and every other line draw at a constant pixel width, so
    // below the band floor they collapse into an ink mass rather than linework.
    layers.push(
      {
        id: `${prefix}lines-solid`,
        type: "line",
        source: sourceId,
        "source-layer": MLT_SOURCE_LAYERS.lines,
        minzoom: detailFloor,
        filter: lineFilter(false),
        paint: linePaint(false),
      },
      {
        id: `${prefix}lines-dashed`,
        type: "line",
        source: sourceId,
        "source-layer": MLT_SOURCE_LAYERS.lines,
        minzoom: detailFloor,
        filter: lineFilter(true),
        paint: linePaint(true),
      },
    );
    if (preset.toggles.highlightSafetyFairways) {
      // Safety-fairway highlight: the measured fairway / TSS classes (`MLT_FAIRWAY_CLASSES`) drawn
      // as a bold dashed regulated-area line above the ordinary linework.  Deliberately NOT
      // `baseClassFiltered`: the operator asked for this emphasis explicitly, so it must be visible
      // in every display category — including Base, where the hide-list drops FAIRWY / TSSLPT /
      // TSSBND from the plain line layers.  Sits after the solid/dashed pair and before the
      // symbolized boundary and the safety contour, so a boundary arc and the safety contour keep
      // their place on top.
      layers.push({
        id: `${prefix}lines-fairway`,
        type: "line",
        source: sourceId,
        "source-layer": MLT_SOURCE_LAYERS.lines,
        minzoom: detailFloor,
        filter: [
          "in",
          ["get", "class"],
          ["literal", [...MLT_FAIRWAY_CLASSES]],
        ] as FilterSpecification,
        paint: {
          "line-color": palette.fairwayHighlight,
          "line-width": ["interpolate", ["linear"], ["zoom"], 10, 2.4, 14, 4],
          "line-opacity": underlay ? MLT_UNDERLAY_OPACITY.line : 0.95,
          "line-dasharray": [...MLT_FAIRWAY_HIGHLIGHT_DASH],
        },
      });
    }
    if (symbolizedBoundary) {
      // Symbolized boundaries: the measured `bnd` flag marks the boundary arc of a route / area
      // class; a dash-dot line draws it apart from the rest while keeping its own colour token and
      // measured width.  Registered as a Standard layer in the category table.
      layers.push({
        id: `${prefix}lines-boundary`,
        type: "line",
        source: sourceId,
        "source-layer": MLT_SOURCE_LAYERS.lines,
        minzoom: detailFloor,
        filter: featureClassFiltered(baseClassFiltered(["==", ["get", "bnd"], 1])),
        paint: {
          "line-color": colourByToken(layerFallbackRole(MLT_SOURCE_LAYERS.lines)) as LinePaint["line-color"],
          "line-width": lineWidthValue() as LinePaint["line-width"],
          "line-opacity": hiddenClassOpacity(
            hiddenByToggle,
            underlay ? MLT_UNDERLAY_OPACITY.line : 0.9,
          ) as LinePaint["line-opacity"],
          "line-dasharray": [...MLT_BOUNDARY_DASH],
        },
      });
    }
    layers.push({
      // The safety contour, emphasised: an S-52 depth contour (`class` DEPCNT) whose `valdco`
      // sits at the mariner's safety threshold (± SAFETY_CONTOUR_TOLERANCE_M) is drawn solid and
      // heavier over the dashed contour linework.  `to-number` accepts the measured numeric
      // string; a line with no `valdco` falls back to -1, which is never inside the range.
      id: `${prefix}lines-safety`,
      type: "line",
      source: sourceId,
      "source-layer": MLT_SOURCE_LAYERS.lines,
      minzoom: detailFloor,
      filter: [
        "all",
        ["==", ["get", "class"], "DEPCNT"],
        [">=", ["to-number", ["get", "valdco"], -1], safetyContour.min],
        ["<=", ["to-number", ["get", "valdco"], -1], safetyContour.max],
      ] as FilterSpecification,
      paint: {
        "line-color": palette.contour,
        "line-width": ["interpolate", ["linear"], ["zoom"], 10, 1.4, 14, 2.4],
        "line-opacity": underlay ? MLT_UNDERLAY_OPACITY.line : 0.95,
      },
    });
  }

  if (present.has(MLT_SOURCE_LAYERS.pointSymbols)) {
    // Two passes over the same source-layer: the neutral dot for every mark with no sprite (the
    // five remaining mixed symbol names plus every unmapped class), then the registered sprite for
    // the 22 symbol names whose S-57 variant is 1:1 (`chartMltSymbols`).  `LNDARE01` / `INFORM01`
    // anchors and the duplicate `BCNSTK02` stake-beacon record are in neither — they are
    // suppressed (75 % of all point features are the anchors alone).  The measured
    // `point_symbols.scale` is a constant (0.0283 on all 16,585 features), so it is deliberately
    // NOT a size here; the icon-size ramp matches the MVT sprite layers.
    layers.push(
      {
        id: `${prefix}point-symbols`,
        type: "circle",
        source: sourceId,
        "source-layer": MLT_SOURCE_LAYERS.pointSymbols,
        minzoom: detailFloor,
        filter: featureClassFiltered(baseClassFiltered(pointSymbolCircleFilter())),
        paint: {
          // A NEUTRAL fallback mark, never a symbol colour: `--chart-navaid` is CHYLW (the yellow
          // special-mark colour), so a co-located placeholder read as a yellow chart symbol over
          // the sprites.  `contour` is the shipped neutral grey, and the dot is smaller than the
          // sprites it sits under.
          "circle-color": palette.contour,
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 11, 1.4, 15, 2.4],
          "circle-stroke-color": palette.rim,
          "circle-stroke-width": 0.8,
          // Pipelines / cables off -> opacity 0 for those classes (still rendered, still inspectable);
          // the underlay tier keeps its muted opacity.
          ...(underlay || toggleGated
            ? {
                "circle-opacity": hiddenClassOpacity(
                  hiddenByToggle,
                  underlay ? MLT_UNDERLAY_OPACITY.point : 1,
                ) as CirclePaint["circle-opacity"],
              }
            : {}),
        },
      },
      {
        id: `${prefix}point-symbols-icons`,
        type: "symbol",
        source: sourceId,
        "source-layer": MLT_SOURCE_LAYERS.pointSymbols,
        // A mark is gated at the same detail floor as the labels: the archive bakes all ~16k point
        // features into its z0 tile, and an unguarded icon layer drew them at 0.7 size across a few
        // hundred pixels at the opening zoom.
        minzoom: detailFloor,
        filter: featureClassFiltered(baseClassFiltered(pointSymbolIconFilter())),
        layout: {
          "icon-image": pointSymbolIconExpression() as SymbolLayout["icon-image"],
          // The MVT sprite conventions (`chartSymbolLayer` in chartStyle): centred on the pivot,
          // drawn even where marks collide, and the same zoom size ramp.  The icons are already in
          // the atlas (`applyChartSymbolImages`, re-applied after every setStyle).
          "icon-anchor": "center",
          "icon-allow-overlap": true,
          "icon-ignore-placement": true,
          "icon-size": ["interpolate", ["linear"], ["zoom"], 11, 0.7, 15, 1],
        },
        // The underlay tier is muted, and a pipeline / cable class goes to opacity 0 when its
        // switch is off (a foreground layer with both switches on keeps the style it always had).
        ...(underlay || toggleGated
          ? {
              paint: {
                "icon-opacity": hiddenClassOpacity(
                  hiddenByToggle,
                  underlay ? MLT_UNDERLAY_OPACITY.point : 1,
                ) as SymbolPaint["icon-opacity"],
              },
            }
          : {}),
      },
    );
  }

  if (present.has(MLT_SOURCE_LAYERS.soundings)) {
    // The placement dot under each numeral is gated off (`CHART_SOUNDING_DOTS_ENABLED`): the label
    // is the sounding mark.  The label below still draws from the `soundings` source-layer, so
    // SOUNDG stays clickable.
    if (CHART_SOUNDING_DOTS_ENABLED) {
      layers.push({
        id: `${prefix}soundings`,
        type: "circle",
        source: sourceId,
        "source-layer": MLT_SOURCE_LAYERS.soundings,
        minzoom: soundingsFloor,
        paint: {
          "circle-color": palette.text,
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 12, 1.2, 16, 2],
          "circle-opacity": underlay ? MLT_UNDERLAY_OPACITY.point : 0.9,
        },
      });
    }
    layers.push(
      {
        // The depth IS the label — the operator's unit (`units_depth`), whole and floored:
        // `depthLabelExpression` prints chart metres as encoded, or feet through the exact 0.3048
        // factor, and never rounds up (`round_soundings` reaches only the readouts).  Only a usable
        // numeric depth renders text (a number or a numeric string — `usableDepthFilter`), so a
        // missing, null or non-numeric `depth` is skipped instead of printing "null" or a
        // fabricated zero.  The zoom guard stays on the backdrop tier too — an unguarded label
        // draws at every zoom.
        id: `${prefix}soundings-label`,
        type: "symbol",
        source: sourceId,
        "source-layer": MLT_SOURCE_LAYERS.soundings,
        minzoom: soundingsFloor,
        filter: usableDepthFilter(["get", "depth"]) as FilterSpecification,
        layout: {
          "text-field": depthLabelExpression(preset, ["to-number", ["get", "depth"], 0]) as SymbolLayout["text-field"],
          "text-font": [CHART_FONT_STACK],
          "text-size": 11,
          "text-anchor": "top",
          "text-optional": true,
        },
        paint: {
          "text-color": palette.text,
          // Bare ink while `CHART_TEXT_HALO_WIDTH` is 0 (`CHART_TEXT_HALO_ENABLED`); re-enabling the
          // switch puts the scheme's halo back at 1.5 px.
          ...(CHART_TEXT_HALO_ENABLED
            ? { "text-halo-color": halo, "text-halo-width": 1.5 }
            : {}),
          ...(underlay ? { "text-opacity": MLT_UNDERLAY_OPACITY.text } : {}),
        },
      },
    );
  }

  if (present.has(MLT_SOURCE_LAYERS.text)) {
    const haloFallback: ChartColorRole =
      haloFor(palette) === palette.haloLight ? "haloLight" : "haloDark";
    layers.push({
      // Charted text, laid out where the chart put it (`halign`/`valign` → `text-anchor`, the
      // measured `loff` → `text-offset`) and decluttered: with `allow-overlap` every label drew on
      // top of the next, and a multi-line aid name (LIGHTS, BRIDGE) collapsed into one block over
      // the soundings.  Collision detection now owns placement, and the `mlt-soundings-label`
      // layer sits EARLIER in the stack, so a SOUNDG numeral is placed before any text label —
      // the numeral wins the collision.
      id: `${prefix}text`,
      type: "symbol",
      source: sourceId,
      "source-layer": MLT_SOURCE_LAYERS.text,
      // The zoom guard: the archive's effective band floor.  A pre-baked archive bakes generalised
      // labels into its low-zoom tiles (one "Devils Island" at z0–z11 in US5FOCCA) while its header
      // still says `min_zoom = 0`, so without this the label draws at every zoom.
      minzoom: detailFloor,
      // The measured `SEGMENT <digits>` pipeline-segment legends (171 of 171 text features of
      // class PIPSOL in the 24-archive sample) are dropped so Standard stays legible; every navaid
      // description, place name and pipeline name keeps its label (`segmentLegendFilter`).  The
      // mariner text groups then hide their measured classes by the same negated-membership rule:
      // names (`MLT_TEXT_NAME_CLASSES`), light descriptions (`LIGHTS`) and other text
      // (`MLT_TEXT_OTHER_CLASSES`) — an unmeasured text class stays visible in every mode.
      filter: textFilter,
      layout: {
        // The archive's own label, except that a `<number>m` dredged-area depth is converted when
        // the operator reads soundings in feet (`depthTextLabelExpression` — metres is the raw
        // `["get","text"]`, so the default style is unchanged).
        "text-field": depthTextLabelExpression(preset, ["get", "text"]) as SymbolLayout["text-field"],
        "text-font": [CHART_FONT_STACK],
        "text-size": ["to-number", ["get", "font_size_px"], 11],
        "text-anchor": textAnchorExpression() as SymbolLayout["text-anchor"],
        "text-offset": textOffsetExpression() as SymbolLayout["text-offset"],
        // Two or three compact lines instead of one tall block, and a padded collision box so
        // neighbouring labels do not touch.
        "text-line-height": 1.1,
        "text-padding": 2,
        "text-allow-overlap": false,
        "text-ignore-placement": false,
      },
      paint: {
        "text-color": colourByToken(layerFallbackRole(MLT_SOURCE_LAYERS.text)) as SymbolPaint["text-color"],
        // Bare ink while `CHART_TEXT_HALO_WIDTH` is 0 (`CHART_TEXT_HALO_ENABLED`).  Re-enabling the
        // switch restores the measured pairing: `halo_color_token` (CHWHT → the scheme's halo) and
        // the data-driven `halo_width` clamped 0.5–2.
        ...(CHART_TEXT_HALO_ENABLED
          ? {
              "text-halo-color": tokenMatch(
                "halo_color_token",
                CHART_HALO_TOKEN_ROLES,
                palette,
                haloFallback,
              ) as SymbolPaint["text-halo-color"],
              "text-halo-width": [
                "max",
                0.5,
                ["min", 2, ["to-number", ["get", "halo_width"], 1]],
              ] as SymbolPaint["text-halo-width"],
            }
          : {}),
        ...(underlay ? { "text-opacity": MLT_UNDERLAY_OPACITY.text } : {}),
      },
    });
  }

  return layers;
}
