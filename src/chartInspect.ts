/**
 * chartInspect.ts — turn a MapLibre click into read-only chart rows.  Pure: no MapLibre value
 * import, no DOM, no clock — so the filter, the dedupe and the `s57` parse are unit-tested
 * through `npm run check:view`.
 *
 * What the MLT archives actually return on a click (measured in the spike):
 *
 *   areas          Polygon  class (DEPARE / LNDARE / RIVERS…), drval1, drval2, color_token, s57
 *   area_patterns  Polygon  pattern_name, class, s57
 *   lines          Line     class, color_token, width_px, dash, valdco, s57
 *   point_symbols  Point    symbol_name, class, s57
 *   soundings      Point    depth, class (SOUNDG / OBSTRN / WRECKS), s57
 *   text           Point    text, font_size_px, halign, valign, s57
 *   pick_areas     Polygon  class, s57        <- duplicates `areas`; never shown, never drawn
 *
 * Five rules:
 *
 *   1. **Chart source + installed overlays only.**  A hit on the shipped `backdrop`, the 2-tier
 *      `mlt-backdrop` underlay or the coverage outline is not the active chart's content; only the
 *      active archive's `chart` source is inspected.  The underlay is display-only — the foreground
 *      archive stays the one archive the inspector describes.  An installed **specialty overlay**
 *      (BOEM lease blocks, USACE survey — `chartOverlays`) is inspected too: it is a separate
 *      installed archive drawn above the chart, so its features are real chart content the
 *      operator clicked; its source id is `overlay-<id>` and its rows carry the overlay's own
 *      source-layer.
 *   2. **`pick_areas` is dropped.**  It re-uses the `areas` geometry, so keeping it would show
 *      every area twice.
 *   3. **Dedupe** on (source-layer, class, geometry) — one row per thing under the cursor.
 *   4. **`s57` is a JSON string**, not an object: it is parsed defensively, and a value that is
 *      not a JSON object never throws (the raw text is kept so nothing is hidden).
 *   5. **Bounded.**  At most `MAX_INSPECT_ROWS` rows — a low-zoom click can hit hundreds.
 */
import { CHART_SOURCE_ID, MLT_SOURCE_LAYERS } from "./chartMltStyle.ts";
import { isOverlaySourceId } from "./chartOverlays.ts";
import { formatSoundingDepth, type SoundingDisplay } from "./chartTelemetry.ts";

/** The only chart source whose features are the active archive's content. */
export const CHART_INSPECT_SOURCE = CHART_SOURCE_ID;

/** Never shown: the hit-target duplicate of `areas`. */
export const INSPECT_EXCLUDED_SOURCE_LAYERS: ReadonlyArray<string> = [MLT_SOURCE_LAYERS.pickAreas];

/** A low-zoom click can return hundreds of features; the panel shows this many. */
export const MAX_INSPECT_ROWS = 40;

/** One `key: value` fact, already formatted as text. */
export interface ChartInspectFact {
  key: string;
  value: string;
}

/** One feature under the cursor, reduced to what the panel renders. */
export interface ChartInspectRow {
  source_layer: string;
  class_name: string;
  geometry: string | null;
  properties: ChartInspectFact[];
  s57: ChartInspectFact[];
}

/** The subset of a MapLibre `MapGeoJSONFeature` this module reads (structural, gate-friendly). */
export interface InspectFeatureLike {
  source?: string | null;
  sourceLayer?: string | null;
  layer?: { id?: string } | null;
  geometry?: { type?: string } | null;
  properties?: Record<string, unknown> | null;
}

/** One value as display text: never a thrown error, never `[object Object]`. */
export function formatInspectValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "bigint") return value.toString();
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    return "";
  }
}

/** A property bag as sorted `key: value` facts (the `s57` bag is excluded — it has its own parse). */
function factsOf(properties: Record<string, unknown> | null | undefined): ChartInspectFact[] {
  if (!properties || typeof properties !== "object") return [];
  const facts: ChartInspectFact[] = [];
  for (const key of Object.keys(properties).sort()) {
    if (key === "s57") continue;
    const value = formatInspectValue(properties[key]);
    if (value !== "") facts.push({ key, value });
  }
  return facts;
}

/** A property bag as sorted facts, from an object or a JSON string; `[]` when unusable. */
function factsOfBag(bag: Record<string, unknown>): ChartInspectFact[] {
  return Object.keys(bag)
    .sort()
    .map((key) => ({ key, value: formatInspectValue(bag[key]) }))
    .filter((fact) => fact.value !== "");
}

/**
 * The raw S-57 attribute bag.  The archives carry it as a JSON **string**, so it needs a second
 * parse; a bag that is not a JSON object is kept verbatim as one fact rather than dropped.
 */
export function parseS57Fact(raw: unknown): ChartInspectFact[] {
  if (raw === null || raw === undefined) return [];
  if (typeof raw === "object" && !Array.isArray(raw)) {
    return factsOfBag(raw as Record<string, unknown>);
  }
  const text = typeof raw === "string" ? raw.trim() : formatInspectValue(raw);
  if (text === "") return [];
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return factsOfBag(parsed as Record<string, unknown>);
    }
  } catch {
    // Not JSON: fall through and keep the text — an unparsable bag is still a fact.
  }
  return [{ key: "s57", value: text }];
}

/** Whether one hit is chart content this panel may show (the chart source, or an installed overlay). */
export function isInspectableFeature(feature: InspectFeatureLike): boolean {
  const source = feature.source ?? "";
  if (source !== CHART_INSPECT_SOURCE && !isOverlaySourceId(source)) return false;
  const layer = feature.sourceLayer ?? "";
  if (layer === "") return false;
  return !INSPECT_EXCLUDED_SOURCE_LAYERS.includes(layer);
}

/**
 * The property keys whose value is a chart depth in metres: the MLT sounding `depth`, the S-57
 * `DEPTH` bag entry, the DEPARE depth range (`drval1` / `drval2`) and the depth contour (`valdco`).
 * Matched case-insensitively, so the MLT property and its S-57 twin read the same way.
 */
export const INSPECT_DEPTH_KEYS: ReadonlyArray<string> = [
  "depth",
  "drval1",
  "drval2",
  "valdco",
];

/**
 * One inspected fact rendered for the operator's sounding unit and rounding.
 *
 * A depth key holding a finite number goes through `formatSoundingDepth` (chart metres → the
 * operator's unit); every other fact — and a depth that is not a number — is returned untouched.
 * The row keeps the raw text, so a unit change re-renders the same click instead of re-querying.
 */
export function formatInspectFact(
  fact: ChartInspectFact,
  sounding: SoundingDisplay,
): ChartInspectFact {
  if (!INSPECT_DEPTH_KEYS.includes(fact.key.toLowerCase())) return fact;
  const text = fact.value.trim();
  if (text === "") return fact;
  const metres = Number(text);
  if (!Number.isFinite(metres)) return fact;
  return { key: fact.key, value: formatSoundingDepth(metres, sounding) };
}

/**
 * Reduces `queryRenderedFeatures` output for the panel: chart source only, `pick_areas` dropped,
 * deduplicated on (source-layer, class, geometry), capped.
 */
export function inspectRows(
  features: ReadonlyArray<InspectFeatureLike>,
  maxRows: number = MAX_INSPECT_ROWS,
): ChartInspectRow[] {
  const limit =
    Number.isFinite(maxRows) && maxRows > 0 ? Math.floor(maxRows) : MAX_INSPECT_ROWS;
  const rows: ChartInspectRow[] = [];
  const seen = new Set<string>();
  for (const feature of features) {
    if (!isInspectableFeature(feature)) continue;
    const sourceLayer = String(feature.sourceLayer ?? "");
    const properties = feature.properties ?? {};
    const className = formatInspectValue(properties.class);
    const geometry = feature.geometry?.type ?? null;
    const key = `${sourceLayer}|${className}|${geometry ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({
      source_layer: sourceLayer,
      class_name: className,
      geometry,
      properties: factsOf(properties),
      s57: parseS57Fact(properties.s57),
    });
    if (rows.length >= limit) break;
  }
  return rows;
}

/** Everything one click produces: the rows plus the place and zoom they were taken at. */
export interface ChartInspectResult {
  rows: ChartInspectRow[];
  /** Hits removed by the source filter, the `pick_areas` exclusion and the dedupe. */
  dropped: number;
  point: { longitude: number; latitude: number };
  zoom: number;
}

/** One click's worth of inspection — the single call `ChartView` makes from its click handler. */
export function inspectAt(
  features: ReadonlyArray<InspectFeatureLike>,
  point: { longitude: number; latitude: number },
  zoom: number,
): ChartInspectResult {
  const rows = inspectRows(features);
  return {
    rows,
    dropped: features.length - rows.length,
    point: { longitude: point.longitude, latitude: point.latitude },
    zoom,
  };
}
