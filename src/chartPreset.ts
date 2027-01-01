/**
 * chartPreset.ts — the S-52 mariner display preset: **display category** (Base / Standard /
 * Other), **depth shading** (2 or 4 shades of water), the **contour thresholds** (shallow,
 * safety, deep — metres) and the **sounding unit + readout rounding** (`m` | `ft`; canvas labels
 * are always whole floored units, the readouts honour `round_soundings`).
 *
 * Naming parity with tile57's `tile57_mariner` struct (beetlebug.org/tile57/c-api/style/):
 * `display_base` / `display_standard` / `display_other`, the four-shade water option,
 * `shallow_contour` / `safety_contour` / `deep_contour` and `depth_unit`.  Reference for parity
 * only — no schema, no dependency: this module names the settings and derives the style
 * expressions they imply.
 *
 * Four rules:
 *
 *   • **Base is always active.**  `display_base` draws the chart essentials (land, depth areas and
 *     contours, soundings, aids to navigation, hazards); `display_standard` adds routeing, fairway
 *     and area information and chart text; `display_other` adds the remaining detail (MLT pattern
 *     fills).  A layer is visible when its own category rank is at or below the selected one.
 *   • **Two shades or four.**  Four shades step the water tint on all three thresholds (shallow →
 *     mid → deep → sea background); two shades keep the shallow band below the shallow contour and
 *     the background above it.  The defaults (5 / 10 / 30 m, four shades) reproduce the style the
 *     chart shipped with before this preset existed.
 *   • **Never a fabricated depth.**  A non-finite threshold falls back to its default, each
 *     threshold clamps into `DEPTH_CONTOUR_LIMITS`, and the order shallow ≤ safety ≤ deep is
 *     enforced (a deeper shallow contour raises the safety contour with it) so a step expression
 *     can never be built with inverted stops.
 *   • **One unit, canvas and readouts — canvas conservative.**  `depthLabelExpression` prints the
 *     chart's own sounding and contour numerals in the operator's unit (chart metres, or feet
 *     through the exact 0.3048 factor), **whole and floored** — never a decimal, never rounded up —
 *     and `usableDepthFilter` skips a depth that is missing or not numeric.  The same `sounding`
 *     field drives `formatSoundingDepth` for the readouts (where `round_soundings` still picks
 *     "19 m" over "19.3 m"), and the sounding unit is part of `stylePresetKey`, so a unit change
 *     rebuilds the style.
 *
 * Pure: no DOM, no MapLibre import (not even a type — `check:display` forbids it), no logging — the
 * style maths is asserted by `npm run check:view` and the plan-key rule by `npm run check:display`.
 */
import type { ChartPalette } from "./chartPalette.ts";
import { DEFAULT_SOUNDING_DISPLAY, METRES_PER_FOOT, type SoundingDisplay } from "./chartTelemetry.ts";
import type {
  BoundaryStyle,
  DepthShades,
  DepthUnit,
  DisplayCategory,
  PointSymbolStyle,
} from "./types.ts";

/** The depth/sounding unit vocabulary — mirrors `DEPTH_UNITS` in `src-tauri/src/settings.rs`. */
export const DEPTH_UNITS: ReadonlyArray<DepthUnit> = ["m", "ft"];

/** The S-52 display categories, least to most detail — mirrors `DISPLAY_CATEGORIES` in Rust. */
export const DISPLAY_CATEGORIES: ReadonlyArray<DisplayCategory> = [
  "display_base",
  "display_standard",
  "display_other",
];

/** Every category in effect when the operator has asked for nothing narrower (today's look). */
export const DEFAULT_DISPLAY_CATEGORY: DisplayCategory = "display_other";

/** The depth-shading modes — mirrors `DEPTH_SHADES` in Rust. */
export const DEPTH_SHADE_MODES: ReadonlyArray<DepthShades> = [2, 4];

/** Default shading: the four S-52 water tiers the chart has always drawn. */
export const DEFAULT_DEPTH_SHADES: DepthShades = 4;

/** One contour set, in metres — mirrors the `shallow_contour` / `safety_contour` / `deep_contour` settings. */
export interface DepthContours {
  /** Depths shallower than this are the shallowest tint. */
  shallow: number;
  /** The safety contour — the boundary between the mid and deep tints, and the highlighted contour. */
  safety: number;
  /** Depths at or deeper than this are the sea background (deep water). */
  deep: number;
}

/** Accepted contour range in metres (`CONTOUR_MIN_METRES` / `CONTOUR_MAX_METRES` in Rust). */
export const DEPTH_CONTOUR_LIMITS = { min: 0, max: 500 } as const;

/** The defaults — the 5 / 10 / 30 m tiers the `depare` step carried before the preset existed. */
export const DEFAULT_DEPTH_CONTOURS: DepthContours = { shallow: 5, safety: 10, deep: 30 };

/** Boundary symbolisation vocabulary — mirrors `BOUNDARY_STYLES` in Rust. */
export const BOUNDARY_STYLES: ReadonlyArray<BoundaryStyle> = ["plain", "symbolized"];

/** Point-symbol presentation vocabulary — mirrors `POINT_SYMBOL_STYLES` in Rust. */
export const POINT_SYMBOL_STYLES: ReadonlyArray<PointSymbolStyle> = ["simplified", "paper_chart"];

/** Mariner display toggles — mirrors the `AppSettings` fields of the same names in Rust. */
export interface ChartToggles {
  /** MLT pipeline linework and fills (`PIPSOL` / `PIPARE`) — hidden by paint opacity, so the feature stays a click target. */
  pipelines: boolean;
  /** MLT cable linework (`CBLSUB` / `CBLOHD`) — hidden by paint opacity, same reason. */
  cables: boolean;
  /** Extend light-sector arcs to the light's nominal range — a documented no-op today (arcs are baked in the tiles). */
  fullSectorLines: boolean;
  /** Chart text group: feature and aid names. */
  textNames: boolean;
  /** Chart text group: light descriptions (`Fl G 2.5s`, …). */
  lightDescriptions: boolean;
  /** Chart text group: other text (seabed nature, dredged-area values, variation, …). */
  textOther: boolean;
  /** Chart text group: important (regulatory / caution / limit) labels — `MLT_TEXT_IMPORTANT_CLASSES`. */
  textImportant: boolean;
  /** Show the overscale notice when the view is zoomed past the active chart's native `max_zoom`. */
  overscale: boolean;
  /**
   * Emphasise the safety fairway / TSS linework (`MLT_FAIRWAY_CLASSES`) with a bold dashed
   * regulated-area line drawn above the ordinary linework.
   */
  highlightSafetyFairways: boolean;
  /**
   * Admit the utility classes (`MLT_PIPELINE_CLASSES` / `MLT_CABLE_CLASSES`) into Display Base,
   * where `MLT_BASE_HIDDEN_CLASSES` drops them.  The two switches above still gate their paint, so
   * an operator can inspect a pipeline or cable in Base and hide either family in every category.
   */
  allowBaseUtilities: boolean;
  /** Maritime limits / boundaries (`MLT_MARITIME_BOUNDARY_CLASSES`) — off hides them by class filter. */
  maritimeBoundaries: boolean;
  /** Regulatory / restricted areas (`MLT_RESTRICTED_AREA_CLASSES`). */
  restrictedAreas: boolean;
  /** Cautionary-note marks (`MLT_CAUTIONARY_NOTE_CLASSES` — measured `M_NPUB`). */
  cautionaryNotes: boolean;
  /** Seabed features (`MLT_SEABED_FEATURE_CLASSES`). */
  seabedFeatures: boolean;
  /** Data-accuracy / quality classes (`MLT_DATA_ACCURACY_CLASSES`). */
  dataAccuracyNotes: boolean;
  /** Boundary symbolisation: `plain` as charted, or `symbolized` (dash-dot on the measured `bnd` flag). */
  boundaryStyle: BoundaryStyle;
  /** Point-symbol presentation — persisted, a documented no-op until a second sprite set exists. */
  pointSymbolStyle: PointSymbolStyle;
}

/** The defaults keep the chart exactly as it drew before the toggles existed. */
export const DEFAULT_CHART_TOGGLES: ChartToggles = {
  pipelines: true,
  cables: true,
  fullSectorLines: false,
  textNames: true,
  lightDescriptions: true,
  textOther: true,
  textImportant: true,
  overscale: true,
  highlightSafetyFairways: false,
  allowBaseUtilities: false,
  maritimeBoundaries: true,
  restrictedAreas: true,
  cautionaryNotes: true,
  seabedFeatures: true,
  dataAccuracyNotes: true,
  boundaryStyle: "plain",
  pointSymbolStyle: "simplified",
};

/** The whole preset: what the style builder needs to render one chart. */
export interface ChartPreset {
  category: DisplayCategory;
  shades: DepthShades;
  contours: DepthContours;
  /**
   * The sounding unit and readout rounding (`units_depth` + `round_soundings`) — the mariner's
   * `depth_unit` in tile57's terms.  It converts the chart's own sounding and contour numerals
   * (whole, floored — `depthLabelExpression`), so the unit is part of the style identity (a unit
   * change rebuilds the labels); `round` reaches only the readouts (`formatSoundingDepth`).
   */
  sounding: SoundingDisplay;
  /** The mariner display toggles (pipelines / cables, text groups, boundary and symbol style, overscale). */
  toggles: ChartToggles;
}

export const DEFAULT_CHART_PRESET: ChartPreset = {
  category: DEFAULT_DISPLAY_CATEGORY,
  shades: DEFAULT_DEPTH_SHADES,
  contours: DEFAULT_DEPTH_CONTOURS,
  sounding: DEFAULT_SOUNDING_DISPLAY,
  toggles: DEFAULT_CHART_TOGGLES,
};

/** The `settings.json` fields the preset is derived from (structural, so `AppSettings` fits). */
export interface StylePresetSettings {
  display_category?: string | null;
  depth_shades?: number | null;
  shallow_contour?: number | null;
  safety_contour?: number | null;
  deep_contour?: number | null;
  units_depth?: string | null;
  round_soundings?: boolean | null;
  show_pipelines?: boolean | null;
  show_cables?: boolean | null;
  show_full_sector_lines?: boolean | null;
  text_names?: boolean | null;
  show_light_descriptions?: boolean | null;
  text_other?: boolean | null;
  text_important?: boolean | null;
  show_overscale?: boolean | null;
  highlight_safety_fairways?: boolean | null;
  allow_base_utilities?: boolean | null;
  show_maritime_boundaries?: boolean | null;
  show_restricted_areas?: boolean | null;
  show_cautionary_notes?: boolean | null;
  show_seabed_features?: boolean | null;
  show_data_accuracy_notes?: boolean | null;
  boundary_style?: string | null;
  point_symbol_style?: string | null;
}

/** The depth tolerance the safety-contour highlight matches with (±0.05 m). */
export const SAFETY_CONTOUR_TOLERANCE_M = 0.05;

/**
 * A numeric reading of a stored value: a number passes through, a non-blank numeric string is
 * parsed, and anything else (`null`, `undefined`, `""`, a boolean) is `NaN` so the caller answers
 * its default — `Number(null)` and `Number("")` are `0`, which would silently paint a 0 m contour.
 */
function toFiniteNumber(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "string" && value.trim() !== "") return Number(value);
  return Number.NaN;
}

/** One finite contour clamped into the accepted range; a non-finite value answers its default. */
function clampContour(value: unknown, fallback: number): number {
  const numeric = toFiniteNumber(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(DEPTH_CONTOUR_LIMITS.max, Math.max(DEPTH_CONTOUR_LIMITS.min, numeric));
}

/**
 * Normalises a contour set: clamps each threshold, then enforces shallow ≤ safety ≤ deep by
 * raising the later threshold — an inverted pair can never reach a `step` expression.
 */
export function normalizeDepthContours(
  raw: Partial<DepthContours> | null | undefined,
): DepthContours {
  const shallow = clampContour(raw?.shallow, DEFAULT_DEPTH_CONTOURS.shallow);
  const safety = Math.max(shallow, clampContour(raw?.safety, DEFAULT_DEPTH_CONTOURS.safety));
  const deep = Math.max(safety, clampContour(raw?.deep, DEFAULT_DEPTH_CONTOURS.deep));
  return { shallow, safety, deep };
}

/** Normalises the sounding unit/rounding — an unknown unit falls back to chart metres. */
export function normalizeSoundingDisplay(
  raw: Partial<SoundingDisplay> | null | undefined,
): SoundingDisplay {
  const unit = DEPTH_UNITS.includes(raw?.unit as DepthUnit)
    ? (raw?.unit as DepthUnit)
    : DEFAULT_SOUNDING_DISPLAY.unit;
  return { unit, round: raw?.round === true };
}

/** A stored boolean, or its default when the value is missing or not a boolean. */
function boolOr(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

/** Normalises the mariner toggles — a missing or non-boolean field takes its documented default. */
export function normalizeChartToggles(
  raw: Partial<ChartToggles> | null | undefined,
): ChartToggles {
  const boundaryStyle = BOUNDARY_STYLES.includes(raw?.boundaryStyle as BoundaryStyle)
    ? (raw?.boundaryStyle as BoundaryStyle)
    : DEFAULT_CHART_TOGGLES.boundaryStyle;
  const pointSymbolStyle = POINT_SYMBOL_STYLES.includes(raw?.pointSymbolStyle as PointSymbolStyle)
    ? (raw?.pointSymbolStyle as PointSymbolStyle)
    : DEFAULT_CHART_TOGGLES.pointSymbolStyle;
  return {
    pipelines: boolOr(raw?.pipelines, DEFAULT_CHART_TOGGLES.pipelines),
    cables: boolOr(raw?.cables, DEFAULT_CHART_TOGGLES.cables),
    fullSectorLines: boolOr(raw?.fullSectorLines, DEFAULT_CHART_TOGGLES.fullSectorLines),
    textNames: boolOr(raw?.textNames, DEFAULT_CHART_TOGGLES.textNames),
    lightDescriptions: boolOr(raw?.lightDescriptions, DEFAULT_CHART_TOGGLES.lightDescriptions),
    textOther: boolOr(raw?.textOther, DEFAULT_CHART_TOGGLES.textOther),
    textImportant: boolOr(raw?.textImportant, DEFAULT_CHART_TOGGLES.textImportant),
    overscale: boolOr(raw?.overscale, DEFAULT_CHART_TOGGLES.overscale),
    highlightSafetyFairways: boolOr(
      raw?.highlightSafetyFairways,
      DEFAULT_CHART_TOGGLES.highlightSafetyFairways,
    ),
    allowBaseUtilities: boolOr(raw?.allowBaseUtilities, DEFAULT_CHART_TOGGLES.allowBaseUtilities),
    maritimeBoundaries: boolOr(raw?.maritimeBoundaries, DEFAULT_CHART_TOGGLES.maritimeBoundaries),
    restrictedAreas: boolOr(raw?.restrictedAreas, DEFAULT_CHART_TOGGLES.restrictedAreas),
    cautionaryNotes: boolOr(raw?.cautionaryNotes, DEFAULT_CHART_TOGGLES.cautionaryNotes),
    seabedFeatures: boolOr(raw?.seabedFeatures, DEFAULT_CHART_TOGGLES.seabedFeatures),
    dataAccuracyNotes: boolOr(raw?.dataAccuracyNotes, DEFAULT_CHART_TOGGLES.dataAccuracyNotes),
    boundaryStyle,
    pointSymbolStyle,
  };
}

/** Normalises a whole preset — an unknown category, shade count or unit falls back to the default. */
export function normalizeChartPreset(
  raw: Partial<ChartPreset> | null | undefined,
): ChartPreset {
  const category = DISPLAY_CATEGORIES.includes(raw?.category as DisplayCategory)
    ? (raw?.category as DisplayCategory)
    : DEFAULT_DISPLAY_CATEGORY;
  const shades = DEPTH_SHADE_MODES.includes(raw?.shades as DepthShades)
    ? (raw?.shades as DepthShades)
    : DEFAULT_DEPTH_SHADES;
  return {
    category,
    shades,
    contours: normalizeDepthContours(raw?.contours),
    sounding: normalizeSoundingDisplay(raw?.sounding),
    toggles: normalizeChartToggles(raw?.toggles),
  };
}

/** The preset a persisted settings record describes (a missing or stale field takes its default). */
export function stylePresetFromSettings(settings: StylePresetSettings): ChartPreset {
  return normalizeChartPreset({
    category: settings.display_category as DisplayCategory | undefined,
    shades: settings.depth_shades as DepthShades | undefined,
    contours: {
      shallow: settings.shallow_contour as number,
      safety: settings.safety_contour as number,
      deep: settings.deep_contour as number,
    },
    sounding: {
      unit: settings.units_depth as DepthUnit,
      round: settings.round_soundings === true,
    },
    toggles: {
      pipelines: settings.show_pipelines as boolean,
      cables: settings.show_cables as boolean,
      fullSectorLines: settings.show_full_sector_lines as boolean,
      textNames: settings.text_names as boolean,
      lightDescriptions: settings.show_light_descriptions as boolean,
      textOther: settings.text_other as boolean,
      textImportant: settings.text_important as boolean,
      overscale: settings.show_overscale as boolean,
      highlightSafetyFairways: settings.highlight_safety_fairways as boolean,
      allowBaseUtilities: settings.allow_base_utilities as boolean,
      maritimeBoundaries: settings.show_maritime_boundaries as boolean,
      restrictedAreas: settings.show_restricted_areas as boolean,
      cautionaryNotes: settings.show_cautionary_notes as boolean,
      seabedFeatures: settings.show_seabed_features as boolean,
      dataAccuracyNotes: settings.show_data_accuracy_notes as boolean,
      boundaryStyle: settings.boundary_style as BoundaryStyle,
      pointSymbolStyle: settings.point_symbol_style as PointSymbolStyle,
    },
  });
}

/** The persisted `AppSettings` fields one preset owns — everything a preset change rewrites. */
export type ChartPresetSettingsPatch = {
  display_category: DisplayCategory;
  depth_shades: DepthShades;
  shallow_contour: number;
  safety_contour: number;
  deep_contour: number;
  units_depth: DepthUnit;
  round_soundings: boolean;
  show_pipelines: boolean;
  show_cables: boolean;
  show_full_sector_lines: boolean;
  text_names: boolean;
  show_light_descriptions: boolean;
  text_other: boolean;
  text_important: boolean;
  show_overscale: boolean;
  highlight_safety_fairways: boolean;
  allow_base_utilities: boolean;
  show_maritime_boundaries: boolean;
  show_restricted_areas: boolean;
  show_cautionary_notes: boolean;
  show_seabed_features: boolean;
  show_data_accuracy_notes: boolean;
  boundary_style: BoundaryStyle;
  point_symbol_style: PointSymbolStyle;
};

/** The `apply_settings` patch for a whole preset — one list, so a new preset field cannot be forgotten. */
export function stylePresetSettingsPatch(preset: ChartPreset): ChartPresetSettingsPatch {
  const { shallow, safety, deep } = preset.contours;
  const { toggles } = preset;
  return {
    display_category: preset.category,
    depth_shades: preset.shades,
    shallow_contour: shallow,
    safety_contour: safety,
    deep_contour: deep,
    units_depth: preset.sounding.unit,
    round_soundings: preset.sounding.round,
    show_pipelines: toggles.pipelines,
    show_cables: toggles.cables,
    show_full_sector_lines: toggles.fullSectorLines,
    text_names: toggles.textNames,
    show_light_descriptions: toggles.lightDescriptions,
    text_other: toggles.textOther,
    text_important: toggles.textImportant,
    show_overscale: toggles.overscale,
    highlight_safety_fairways: toggles.highlightSafetyFairways,
    allow_base_utilities: toggles.allowBaseUtilities,
    show_maritime_boundaries: toggles.maritimeBoundaries,
    show_restricted_areas: toggles.restrictedAreas,
    show_cautionary_notes: toggles.cautionaryNotes,
    show_seabed_features: toggles.seabedFeatures,
    show_data_accuracy_notes: toggles.dataAccuracyNotes,
    boundary_style: toggles.boundaryStyle,
    point_symbol_style: toggles.pointSymbolStyle,
  };
}

/** The structural identity of a preset — the part of the plan key a preset change moves. */
export function stylePresetKey(preset: ChartPreset): string {
  const { shallow, safety, deep } = preset.contours;
  const { unit, round } = preset.sounding;
  const t = preset.toggles;
  const bits = [
    t.pipelines,
    t.cables,
    t.fullSectorLines,
    t.highlightSafetyFairways,
    t.allowBaseUtilities,
    t.maritimeBoundaries,
    t.restrictedAreas,
    t.cautionaryNotes,
    t.seabedFeatures,
    t.dataAccuracyNotes,
    t.textNames,
    t.textImportant,
    t.lightDescriptions,
    t.textOther,
    t.overscale,
  ]
    .map((on) => (on ? "1" : "0"))
    .join("");
  return (
    `${preset.category}/${preset.shades}/${shallow}/${safety}/${deep}/${unit}${round ? "-rounded" : ""}` +
    `/${bits}/${t.boundaryStyle}/${t.pointSymbolStyle}`
  );
}

/* ---------------------------------------------------------------- display category -- */

const CATEGORY_RANK: Readonly<Record<DisplayCategory, number>> = {
  display_base: 0,
  display_standard: 1,
  display_other: 2,
};

/**
 * Every chart layer id → the S-52 display category it belongs to.
 *
 * Base: land, depth areas and contours, soundings, aids to navigation and hazards — the chart
 * essentials a mariner never switches off.  Standard: routeing measures, fairways, anchorages,
 * pipelines/areas, restricted areas, moorings and chart text.  Other: the remaining detail (the
 * MLT pattern fills).  An MLT backdrop layer carries the `mlt-backdrop-` prefix; `chartStyle`
 * strips it before asking, so one table covers both tiers.  `check:view` asserts every layer id
 * the style builders can emit is registered here.  The background, the land backdrop and the
 * coverage outlines are map context, not chart layers, and are never filtered.
 *
 * **Granularity: per style layer, plus a measured class filter on the coarse MLT layers.**  A
 * converted-NOAA (MVT) chart has one style layer per S-57 object class (`pipsol`, `fairwy`,
 * `tsslpt` …), so Base hides its routeing/pipeline/fairway layers exactly.  An MLT chart carries
 * tile57's coarse source-layers instead — `lines`, `point_symbols` and `text` each mix every class
 * inside ONE style layer — so the layer category alone could not separate a pipeline from a
 * coastline.  `mltChartLayers` therefore applies a second, class-level rule on top of the layer
 * category: when `display_base` is selected, `mlt-lines-solid/dashed` and
 * `mlt-point-symbols(-icons)` add `classHiddenFilter(MLT_BASE_HIDDEN_CLASSES)` — the measured
 * pipeline / cable / routeing / area / quality classes — as a **hide-list** (an unmeasured class,
 * or a feature with no `class`, stays visible).  `allow_base_utilities` swaps that list for
 * `baseClassHideList(toggles)`, which drops the four utility classes so an operator can inspect a
 * pipeline or cable in Base.  Standard and Other draw every class, so the pipeline, TSS and area
 * linework and marks come back exactly where the MVT layers put them.  `mlt-text` (Standard) drops
 * the measured `SEGMENT <digits>` pipeline-segment legends (`segmentLegendFilter`), keeping every
 * navaid description, place name and pipeline name.  `mlt-lines-fairway` is the opt-in
 * safety-fairway highlight — a bold dashed regulated-area line on `MLT_FAIRWAY_CLASSES`, drawn in
 * every category when `highlight_safety_fairways` is on.
 */
export const CHART_LAYER_DISPLAY_CATEGORIES: Readonly<Record<string, DisplayCategory>> = {
  // Converted NOAA (S-57) chart layers.
  depare: "display_base",
  depcnt: "display_base",
  "depcnt-safety": "display_base",
  lndare: "display_base",
  uwtroc: "display_base",
  obstrn: "display_base",
  lights: "display_base",
  soundg: "display_base",
  "depcnt-label": "display_base",
  "soundg-label": "display_base",
  // Route / area context layers.
  "pipeline-active": "display_standard",
  "pipeline-disused": "display_standard",
  "pipeline-overhead": "display_standard",
  "pipeline-area-fill": "display_standard",
  "pipeline-area-outline": "display_standard",
  "fairway-fill": "display_standard",
  "fairway-boundary": "display_standard",
  "anchorage-fill": "display_standard",
  "anchorage-boundary": "display_standard",
  // Sprite layers — aids to navigation and hazards (Base).
  "boylat-port-can": "display_base",
  "boylat-port-pillar": "display_base",
  "boylat-starboard-conical": "display_base",
  "boylat-starboard-pillar": "display_base",
  "boylat-pref-starboard": "display_base",
  "bcnlat-port-stake": "display_base",
  "bcnlat-port-pile": "display_base",
  "bcnlat-starboard-stake": "display_base",
  "bcnlat-starboard-pile": "display_base",
  "bcnlat-starboard-lattice": "display_base",
  boysaw: "display_base",
  boyisd: "display_base",
  "lights-white": "display_base",
  "lights-red": "display_base",
  "lights-green": "display_base",
  "lights-yellow": "display_base",
  "wrecks-dangerous": "display_base",
  "wrecks-non-dangerous": "display_base",
  "wrecks-hull-showing": "display_base",
  "wrecks-mast-showing": "display_base",
  "wrecks-distributed-remains": "display_base",
  "obstrn-wellhead": "display_base",
  "obstrn-foul-area": "display_base",
  "obstrn-generic": "display_base",
  "obstrn-snag": "display_base",
  "obstrn-fish-haven": "display_base",
  "ofsplf-production": "display_base",
  "ofsplf-generic": "display_base",
  "boyspp-leading": "display_base",
  "bcnsp-leading": "display_base",
  "boyspp-general": "display_base",
  "bcnsp-general": "display_base",
  "uwtroc-awash": "display_base",
  "uwtroc-submerged": "display_base",
  "pilpnt-boarding": "display_base",
  "daymar-mark": "display_base",
  "topmar-mark": "display_base",
  "rtpbcn-racon": "display_base",
  "fogsig-signal": "display_base",
  // Sprite layers — routeing, areas and moorings (Standard).
  "pipeline-active-symbol": "display_standard",
  "pipeline-disused-symbol": "display_standard",
  "pipeline-overhead-symbol": "display_standard",
  "pipeline-area-symbol": "display_standard",
  "fairway-symbol": "display_standard",
  "anchorage-symbol": "display_standard",
  "tsslpt-lane": "display_standard",
  "tsezne-lane": "display_standard",
  "tssbnd-boundary": "display_standard",
  "boyspp-anchorage": "display_standard",
  "bcnsp-anchorage": "display_standard",
  "boyspp-pipeline": "display_standard",
  "bcnsp-pipeline": "display_standard",
  "morfac-dolphin": "display_standard",
  "morfac-buoy": "display_standard",
  "morfac-post": "display_standard",
  "resare-safety-zone": "display_standard",
  "resare-restricted": "display_standard",
  // MLT chart layers (the `mlt-backdrop-` tier resolves through the same ids).
  "mlt-areas": "display_base",
  "mlt-depare-depth": "display_base",
  "mlt-lines-solid": "display_base",
  "mlt-lines-dashed": "display_base",
  "mlt-lines-boundary": "display_base",
  "mlt-lines-fairway": "display_base",
  "mlt-lines-safety": "display_base",
  "mlt-point-symbols": "display_base",
  "mlt-point-symbols-icons": "display_base",
  "mlt-soundings": "display_base",
  "mlt-soundings-label": "display_base",
  "mlt-text": "display_standard",
  "mlt-area-patterns": "display_other",
};

/** An unregistered layer is treated as a chart essential — never silently hidden. */
const UNREGISTERED_LAYER_CATEGORY: DisplayCategory = "display_base";

/** The display category a chart layer (canonical id — no tier prefix) belongs to. */
export function layerDisplayCategory(layerId: string): DisplayCategory {
  return Object.prototype.hasOwnProperty.call(CHART_LAYER_DISPLAY_CATEGORIES, layerId)
    ? CHART_LAYER_DISPLAY_CATEGORIES[layerId]
    : UNREGISTERED_LAYER_CATEGORY;
}

/** True when a layer is drawn under the selected display category (Base is always drawn). */
export function layerVisibleInCategory(layerId: string, category: DisplayCategory): boolean {
  return CATEGORY_RANK[layerDisplayCategory(layerId)] <= CATEGORY_RANK[category];
}

/* ------------------------------------------------------------------ depth shading -- */

/**
 * The water-tint `step` expression for one depth value expression.
 *
 * Four shades step on all three thresholds — shallow → mid → deep → the sea background (S-52
 * defines deep water as the background colour).  Two shades step on the shallow contour alone:
 * the shallow band below it and the background above.  With the defaults (5 / 10 / 30 m, four
 * shades) the expression is the one the `depare` layer carried before the preset existed.
 */
export function depthShadeStep(
  palette: ChartPalette,
  preset: ChartPreset,
  valueExpression: unknown,
): unknown {
  const { shallow, safety, deep } = normalizeDepthContours(preset.contours);
  const step: unknown[] = ["step", valueExpression, palette.water];
  if (preset.shades === 2) {
    step.push(shallow, palette.sea);
  } else {
    step.push(shallow, palette.waterMid, safety, palette.waterDeep, deep, palette.sea);
  }
  return step;
}

/**
 * The value range that marks the charted contours at the safety threshold (`safety ±
 * SAFETY_CONTOUR_TOLERANCE_M`).  A MapLibre filter cannot pick "the next deeper charted contour",
 * so the highlight marks the contour(s) at the mariner's threshold — the depth shading still
 * follows the threshold when a chart carries no contour at that value.
 */
export function safetyContourRange(preset: ChartPreset): { min: number; max: number } {
  const { safety } = normalizeDepthContours(preset.contours);
  return {
    min: safety - SAFETY_CONTOUR_TOLERANCE_M,
    max: safety + SAFETY_CONTOUR_TOLERANCE_M,
  };
}

/* ------------------------------------------------------------ MLT class filters -- */

/**
 * Measured MLT `class` values (24 installed archives across every band — overview / general /
 * coastal / approach / harbour — 5,637 decoded features, plus a 9-archive earlier pass) that are
 * **not** Display Base content: utilities (pipelines, cables), routeing and area boundaries, and
 * chart-metadata marks.  Every value here was observed on `lines` or `point_symbols`; nothing is
 * guessed.
 *
 * Base stays on the chart essentials — coastline and land/water outlines, depth contours,
 * soundings, aids to navigation and hazards — so a Base MLT chart no longer draws the pipeline /
 * cable linework, the TSS/fairway/anchorage boundaries or the admin / caution / quality marks.
 * The filter is a **hide-list** (`classHiddenFilter`), so a class this table does not name —
 * including one a future cell introduces — stays visible: fail-open, never a silent drop.
 *
 * Classes the measurement keeps in Base and that must never be added here: `COALNE`, `DEPCNT`,
 * `SLCONS`, `BRIDGE`, `DYKCON`, `DAMCON`, `LNDARE`, `RIVERS`, `LAKARE`, `CANALS`, `DRGARE`,
 * `BUAARE`, `DISMAR`, `SOUNDG`, `BCNLAT`, `BCNSPP`, `BOYLAT`, `BOYSPP`, `DAYMAR`, `LIGHTS`,
 * `OBSTRN`, `OFSPLF`, `WRECKS`, `UWTROC`, `PILPNT`, `FOGSIG`, `LNDMRK`, `RTPBCN`.
 *
 * This is the list `baseClassHideList(toggles)` starts from: with `allow_base_utilities` on, the
 * four utility classes (`PIPSOL`, `PIPARE`, `CBLSUB`, `CBLOHD`) leave the emitted filter so an
 * operator can inspect them in Base — the table itself stays the one measurement.
 */
export const MLT_BASE_HIDDEN_CLASSES: ReadonlyArray<string> = [
  // Utilities (MVT: pipsol / pipohd / pipare are display_standard).
  "PIPSOL",
  "PIPARE",
  "CBLSUB",
  "CBLOHD",
  // Routeing and area boundaries.
  "FAIRWY",
  "ACHARE",
  "TSSBND",
  "TSSLPT",
  "PILBOP",
  "MIPARE",
  "CTNARE",
  "TESARE",
  "COSARE",
  "EXEZNE",
  "CONZNE",
  "ADMARE",
  "DMPGRD",
  "UNSARE",
  "MORFAC",
  // Chart-metadata and non-essential marks (quality/system boundaries, variation, radio and
  // culture marks, structures).
  "M_NPUB",
  "M_QUAL",
  "M_NSYS",
  "MAGVAR",
  "MARCUL",
  "RDOSTA",
  "RDOCAL",
  "SILTNK",
  "CURENT",
  "LNDRGN",
  "BUISGL",
];

/**
 * The measured prefix of tile57's pipeline-segment legend labels: `SEGMENT <digits>` — 171 of 171
 * in the 24-archive sample, every one on a `text` feature of class `PIPSOL`, and the only text
 * values containing the word (no navaid label does).  Suppressed from `mlt-text` so Standard stays
 * legible; the light descriptions (`Fl W 4s5.8m5M`), place names and pipeline names stay.
 */
export const MLT_SEGMENT_LABEL_PREFIX = "SEGMENT ";

/**
 * The filter that hides every feature whose `class` is in `classes`:
 * `["!", ["in", ["get", "class"], ["literal", [...]]]]`.  A feature with no `class`, or with a
 * class the list does not name, passes — **fail-open** for anything unmeasured.
 */
export function classHiddenFilter(classes: ReadonlyArray<string>): unknown {
  return ["!", ["in", ["get", "class"], ["literal", [...classes]]]];
}

/**
 * The `mlt-text` filter that drops the `SEGMENT <n>` pipeline-segment legends: `index-of` returns
 * `0` only for a text that STARTS with the prefix, and `to-string` keeps a missing `text` from
 * raising an expression error (a null coerces to `""`).
 */
export function segmentLegendFilter(): unknown {
  return [
    "!",
    ["==", ["index-of", MLT_SEGMENT_LABEL_PREFIX, ["to-string", ["get", "text"]]], 0],
  ];
}

/* ------------------------------------------------------- mariner toggle classes -- */

/**
 * Measured MLT classes the **Pipelines** switch controls: `PIPSOL` (pipeline linework — 658 lines
 * in a 90-archive pass) and `PIPARE` (pipeline area — 176 lines, 135 point marks).  Hidden by
 * PAINT OPACITY, not a filter, so the feature stays rendered and the click-to-inspect panel can
 * still read its `s57` bag (pipeline name / segment); the `SEGMENT <n>` legends stay suppressed by
 * `segmentLegendFilter` in every state.
 */
export const MLT_PIPELINE_CLASSES: ReadonlyArray<string> = ["PIPSOL", "PIPARE"];

/**
 * Measured MLT classes the **Cables** switch controls: `CBLSUB` (submarine cable) and `CBLOHD`
 * (overhead cable) — the two the switch names.  `CBLARE` (cable area, 40 lines / 32 marks in the
 * same pass) is a separate class and stays under the display-category rules.
 */
export const MLT_CABLE_CLASSES: ReadonlyArray<string> = ["CBLSUB", "CBLOHD"];

/**
 * The classes the **safety fairway highlight** emphasises, measured first on the installed MLT
 * corpus:
 *
 *   • `FAIRWY` — safety fairway linework (7 lines on a 14-archive probe, and in the earlier
 *     90-archive pass that built `MLT_BASE_HIDDEN_CLASSES`).
 *   • `TSSLPT` (TSS lane part) and `TSSBND` (TSS boundary) — both in the same measured
 *     Base hide-list (`mlt-lines-*` / `point_symbols`).
 *   • `TSEZNE` (TSS zone) and `DWRTPT` (deep-water route part) — the two remaining S-57
 *     routeing classes the highlight names; the 14-archive probe decoded 0 of either, so on a
 *     chart that carries none the membership filter simply draws nothing (never a fabricated
 *     line).
 */
export const MLT_FAIRWAY_CLASSES: ReadonlyArray<string> = [
  "FAIRWY",
  "TSSLPT",
  "TSSBND",
  "TSEZNE",
  "DWRTPT",
];

/**
 * The dash pattern the safety-fairway highlight is drawn with — long dashes at a heavier width
 * than the measured `[3, 2]` chart linework (`MLT_DASHED_PATTERN`) and unlike the dash-dot
 * boundary pattern (`MLT_BOUNDARY_DASH`), so an emphasised fairway reads as a highlight rather
 * than as a boundary or as ordinary linework.
 */
export const MLT_FAIRWAY_HIGHLIGHT_DASH: ReadonlyArray<number> = [4, 2];

/**
 * The MLT classes the **Display Base hide-list** drops right now.
 *
 * `MLT_BASE_HIDDEN_CLASSES` by default; with `allow_base_utilities` on, the utility classes
 * (`MLT_PIPELINE_CLASSES` + `MLT_CABLE_CLASSES` — all four measured and in the hide-list) are
 * removed from it, so an operator can inspect a pipeline or cable in Base.  The pipeline and
 * cable switches still gate their paint (`toggledOffClasses`), so the two mechanisms compose:
 * admitted to Base, then painted at opacity 0 when its switch is off.  Order is preserved, so
 * the emitted filter is stable for a given toggle state.
 */
export function baseClassHideList(toggles: ChartToggles): ReadonlyArray<string> {
  if (!toggles.allowBaseUtilities) return MLT_BASE_HIDDEN_CLASSES;
  const utilities = new Set<string>([...MLT_PIPELINE_CLASSES, ...MLT_CABLE_CLASSES]);
  return MLT_BASE_HIDDEN_CLASSES.filter((name) => !utilities.has(name));
}

/**
 * True when a converted-NOAA (MVT) chart layer is utility linework or an area — the `pipeline-*`
 * family (`pipeline-active`, `pipeline-area-fill`, `pipeline-active-symbol`, …).  The converter's
 * whitelist carries no cable layers, so pipelines are the whole utility set on that tier; the
 * MLT tier's equivalent is `baseClassHideList`.  `allow_base_utilities` admits these layers in
 * Display Base, where the category table puts them in Standard.
 */
export function isUtilityChartLayer(layerId: string): boolean {
  return layerId.startsWith("pipeline-");
}

/**
 * The measured MLT class families the **chart-feature switches** govern (`show_maritime_boundaries`,
 * `show_restricted_areas`, `show_cautionary_notes`, `show_seabed_features`,
 * `show_data_accuracy_notes`), measured on the installed OpenWaters corpus (40 archives / 40
 * decoded tiles: 226 `areas`, 652 `lines`, 538 `point_symbols`, 140 `text` features).  Counts in
 * the 40-archive probe are in brackets; a class the corpus does not carry is named only when an
 * earlier pass measured it.
 *
 * They are **hide-lists** (`featureHiddenClasses` → `classHiddenFilter`), so a class this table
 * does not name — or a feature with no `class` — stays visible (fail-open), and the switches are
 * drawn through a class filter rather than paint opacity: a hidden note or boundary mark is not a
 * click target anyway.
 */

/**
 * Maritime limits and boundaries: `ADMARE` administrative area [2 lines, 0 pts], `TESARE`
 * territorial sea [2 / 2], `COSARE` continental shelf [3 / 10], `EXEZNE` exclusive economic zone
 * [2 / 10], `CONZNE` contiguous zone [2 / 6].
 */
export const MLT_MARITIME_BOUNDARY_CLASSES: ReadonlyArray<string> = [
  "ADMARE",
  "TESARE",
  "COSARE",
  "EXEZNE",
  "CONZNE",
];

/**
 * Regulatory and restricted areas: `RESARE` restricted area [8 / 10], `CTNARE` caution area
 * [30 / 25], `DMPGRD` dumping ground [8 / 2], `CTSARE` cargo transshipment area [0 lines, 5 pts,
 * 2 text], `MIPARE` military practice area (0 in this probe; in the measured 90-archive Base
 * hide-list).
 */
export const MLT_RESTRICTED_AREA_CLASSES: ReadonlyArray<string> = [
  "RESARE",
  "CTNARE",
  "DMPGRD",
  "CTSARE",
  "MIPARE",
];

/**
 * Cautionary notes: `M_NPUB` — S-57's "Cautionary Notes" meta object, 123 `point_symbols` in the
 * probe (the most common point mark in the corpus) and the only class in this family observed.
 */
export const MLT_CAUTIONARY_NOTE_CLASSES: ReadonlyArray<string> = ["M_NPUB"];

/**
 * Seabed features: `SBDARE` seabed area (17 `text` labels — `mud`, `sand`, `mud sand`; no geometry
 * in this probe), `WEDKLP` weed / kelp [2 lines, 1 pt], `MARCUL` marine farm / culture [1 pt],
 * `SILTNK` silo / tank (0 in this probe; in the measured 90-archive Base hide-list).
 */
export const MLT_SEABED_FEATURE_CLASSES: ReadonlyArray<string> = [
  "SBDARE",
  "WEDKLP",
  "MARCUL",
  "SILTNK",
];

/**
 * Data-accuracy / quality classes: `M_QUAL` quality of data [62 lines, 10 pts], `M_SDAT` sounding
 * datum [2 pts].  S-57's `M_ACCY` (accuracy of data) and `M_SREL` (survey reliability) are the
 * siblings a chart may carry; neither was observed in the probe, so neither is listed — a future
 * measurement adds them here.
 */
export const MLT_DATA_ACCURACY_CLASSES: ReadonlyArray<string> = ["M_QUAL", "M_SDAT"];

/**
 * The classes the **chart-feature switches** hide right now: the union of the families whose
 * switch is off, in a stable order (empty when every switch is on, so the default paint and
 * filters are byte-identical to what the chart drew before the switches existed).
 *
 * Mirrors `toggledOffClasses` (the pipeline / cable switches), with one difference: these are
 * **hide-lists** (a `classHiddenFilter` on the geometry layers) rather than paint opacity, because
 * a hidden note, boundary or quality mark is not something the operator inspects by clicking it.
 */
export function featureHiddenClasses(toggles: ChartToggles): string[] {
  const off: string[] = [];
  if (!toggles.maritimeBoundaries) off.push(...MLT_MARITIME_BOUNDARY_CLASSES);
  if (!toggles.restrictedAreas) off.push(...MLT_RESTRICTED_AREA_CLASSES);
  if (!toggles.cautionaryNotes) off.push(...MLT_CAUTIONARY_NOTE_CLASSES);
  if (!toggles.seabedFeatures) off.push(...MLT_SEABED_FEATURE_CLASSES);
  if (!toggles.dataAccuracyNotes) off.push(...MLT_DATA_ACCURACY_CLASSES);
  return off;
}

/**
 * The measured MLT `text` classes whose label is an **important** regulatory, caution or limit
 * label: the labels of the caution / restricted / dumping / transshipment / limit areas and of the
 * cautionary notes (`CTNARE`, `MIPARE`, `DMPGRD`, `CTSARE`, `EXEZNE`, `CONZNE`, `TESARE`, `COSARE`,
 * `M_NPUB`).  `CTSARE` was observed in the 40-archive probe [2 text: "Gulfmex Number 2 Lightering
 * Zone"]; the rest are the same class codes the geometry switches use and were measured on
 * `lines` / `point_symbols` rather than as text.
 *
 * **Disjoint from the other three text groups.**  `RESARE` ("Mississippi River Regulated Navigation
 * Area") and `ADMARE` ("Edgard") stay in `MLT_TEXT_NAME_CLASSES` because every value sampled for
 * them is a place / area name — a class belongs to exactly one group, so the four switches never
 * contradict each other.  An unmeasured text class (e.g. `RECTRC`, whose values mix `347 deg` and
 * `GIWW`) stays in no group and draws in every mode (fail-open).
 */
export const MLT_TEXT_IMPORTANT_CLASSES: ReadonlyArray<string> = [
  "CTNARE",
  "MIPARE",
  "DMPGRD",
  "CTSARE",
  "EXEZNE",
  "CONZNE",
  "TESARE",
  "COSARE",
  "M_NPUB",
];

/** Measured MLT `text` classes whose label is a light description (`Fl G 2.5s`, `Fl R 6s`, …). */
export const MLT_TEXT_LIGHT_CLASSES: ReadonlyArray<string> = ["LIGHTS"];

/**
 * Measured MLT `text` classes whose label is a **name** of a charted feature or aid — sea areas
 * (`Atchafalaya Bay`), aids (`Atchafalaya Channel Light 51`, `Calcasieu Channel Lighted Buoy 23`),
 * platforms, places, waterways, routes and areas.  Every value sampled for these classes is a
 * name (90-archive pass).
 */
export const MLT_TEXT_NAME_CLASSES: ReadonlyArray<string> = [
  "SEAARE",
  "BCNLAT",
  "BCNSPP",
  "BOYLAT",
  "OFSPLF",
  "FAIRWY",
  "RIVERS",
  "LNDRGN",
  "BERTHS",
  "BUAARE",
  "ACHARE",
  "PILBOP",
  "CANALS",
  "LNDARE",
  "RESARE",
  "ADMARE",
  "RDOCAL",
  "OBSTRN",
  "BRIDGE",
  "LAKARE",
];

/**
 * Measured MLT `text` classes whose label is descriptive rather than a name: seabed nature
 * (`mud`, `sand`), dredged-area depth values (`11.8m`, `Bar Channel - MI. …`), magnetic variation
 * numerals (`0.85`), overhead-cable clearance (`clr 41.4`) and the pipeline `SEGMENT <n>` legends
 * (`PIPSOL`, suppressed on top of this by `segmentLegendFilter`).  A measured text class in none
 * of the three groups (e.g. `RECTRC`, whose values are mixed `347 deg` / `GIWW`) stays visible in
 * every mode — fail-open.
 */
export const MLT_TEXT_OTHER_CLASSES: ReadonlyArray<string> = [
  "SBDARE",
  "DRGARE",
  "MAGVAR",
  "CBLOHD",
  "PIPSOL",
];

/**
 * The dash-dot pattern a symbolized boundary is drawn with (`boundary_style: "symbolized"`):
 * the measured `bnd` flag marks the boundary arc of a route/area class (FAIRWY, CTNARE, PIPARE,
 * DMPGRD, CBLARE, RESARE, ACHARE, PILBOP, …), and this pattern draws those arcs distinctly from the
 * plain `[3, 2]` dashed linework.
 */
export const MLT_BOUNDARY_DASH: ReadonlyArray<number> = [6, 2, 1, 2];

/**
 * The paint opacity that hides `classes` without removing them from the rendered layer:
 * `["case", ["in", ["get","class"], ["literal", […]]], 0, visibleOpacity]` — and the plain
 * `visibleOpacity` number when the list is empty, so the default preset keeps its literal paint.
 */
export function hiddenClassOpacity(
  classes: ReadonlyArray<string>,
  visibleOpacity: number,
): number | unknown {
  if (classes.length === 0) return visibleOpacity;
  return [
    "case",
    ["in", ["get", "class"], ["literal", [...classes]]],
    0,
    visibleOpacity,
  ];
}

/** The classes hidden by the pipeline / cable switches right now (empty when both are on). */
export function toggledOffClasses(toggles: ChartToggles): string[] {
  const off: string[] = [];
  if (!toggles.pipelines) off.push(...MLT_PIPELINE_CLASSES);
  if (!toggles.cables) off.push(...MLT_CABLE_CLASSES);
  return off;
}

/* ------------------------------------------------------------------ depth labels -- */

/**
 * The sentinel a depth attribute is read with when it is missing, null or not numeric: a
 * sounding/contour depth is never negative, so `-1` cannot collide with a real chart value.
 */
export const DEPTH_VALUE_MISSING = -1;

/**
 * The filter that admits a feature whose depth attribute is a usable number — a numeric attribute
 * or a numeric string (`to-number` parses both).  A missing, null or non-numeric attribute answers
 * the sentinel and is excluded, so the layer never prints a fabricated depth for it.
 */
export function usableDepthFilter(valueExpression: unknown): unknown {
  return [">=", ["to-number", valueExpression, DEPTH_VALUE_MISSING], 0];
}

/**
 * The `text-field` expression for one chart depth (metres) in the operator's unit, **whole and
 * floored** — the conservative reading of a chart:
 *
 *   m  → `floor(19.9)` = `19`        ft → `floor(19.9 / 0.3048)` = `65`
 *
 * A sounding label never carries a decimal and never rounds up: `floor` is the nearest smaller
 * integer, so a shoal edge can only be understated, never overstated, and the same direction holds
 * in feet through the exact international foot (`METRES_PER_FOOT`, 0.3048 m).  `round_soundings`
 * still governs the numeric readouts (`formatSoundingDepth` — "19 m" vs "19.3 m"); the canvas
 * prints whole floored units whichever way the operator sets it, because a deeper-looking number
 * on the canvas is the one error a mariner cannot see from the label alone.
 *
 * `valueExpression` must already be numeric (`["to-number", …]`) and paired with
 * `usableDepthFilter`: a missing, null or non-numeric attribute answers that filter's sentinel and
 * never reaches `floor` (its `0` fallback would print "0"), and a negative drying height is
 * excluded there too — never floored into a "-1" or a "0" label.  A usable depth, including a very
 * shallow one (0.4 m → "0"), always prints.
 */
export function depthLabelExpression(preset: ChartPreset, valueExpression: unknown): unknown {
  const { unit } = normalizeSoundingDisplay(preset.sounding);
  const inUnit = unit === "ft" ? ["/", valueExpression, METRES_PER_FOOT] : valueExpression;
  return ["to-string", ["floor", inUnit]];
}

/**
 * The `text-field` expression for one charted **text** label (the MLT `text` layer): the archive's
 * own label string, with a depth-suffixed value converted when the operator's depth unit is feet.
 * The OpenWaters cells bake dredged-area depths straight into `text` (`6.9m`, `11.8m`), so a canvas
 * could print `6.9m` beside a status bar reading `Soundings ft` — the one place the archive's own
 * unit escaped the preset.
 *
 * In metres the expression is the raw `["get","text"]`, so the default style stays byte-identical.
 * In feet only a label shaped `<number>m` converts — whole feet, floored like every other canvas
 * depth, carrying the same explicit ` ft` suffix the chart gave its metres.  Every other label (a
 * name, `mud`, `0.85`, `clr 41.4`) passes through untouched: fail-open, never a guess, and a
 * non-string value is passed through unchanged instead of reaching `slice`.
 */
export function depthTextLabelExpression(preset: ChartPreset, valueExpression: unknown): unknown {
  const { unit } = normalizeSoundingDisplay(preset.sounding);
  if (unit !== "ft") return valueExpression;
  return [
    "case",
    ["==", ["typeof", valueExpression], "string"],
    [
      "let",
      "chart_text",
      valueExpression,
      [
        "case",
        ["==", ["slice", ["var", "chart_text"], -1], "m"],
        [
          "let",
          "chart_metres",
          ["to-number", ["slice", ["var", "chart_text"], 0, -1], DEPTH_VALUE_MISSING],
          [
            "case",
            [">=", ["var", "chart_metres"], 0],
            [
              "concat",
              ["to-string", ["floor", ["/", ["var", "chart_metres"], METRES_PER_FOOT]]],
              " ft",
            ],
            ["var", "chart_text"],
          ],
        ],
        ["var", "chart_text"],
      ],
    ],
    valueExpression,
  ];
}

/**
 * Sounding placement dots — the one switch both chart tiers read for the circle drawn under each
 * sounding numeral (MLT `mlt-soundings`, S-57 `soundg`).
 *
 * **`false` (today): no sounding circle is emitted at all.**  The floored depth numeral is the
 * mark, so a shoal reads as its value instead of a dot with a number beside it.  Only the circle
 * goes: the label layer still draws from the same `soundings` / `soundg` source-layer, so
 * click-to-inspect keeps answering SOUNDG (and OBSTRN / WRECKS) features and the depth readouts,
 * filters and category table are untouched.  `true` restores the dot — MLT: `--chart-text` ink,
 * S-57: `--chart-water`, the same 1.2–2 px zoom ramp and `0.9` opacity — and moves the
 * `check:view` layer-count / order literals with it.
 */
export const CHART_SOUNDING_DOTS_ENABLED = false;
