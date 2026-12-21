/**
 * chartColorTokens.ts — the tile57 `color_token` vocabulary mapped onto the S-52 palette roles.
 *
 * **Measured, not recalled.**  An audit of the three installed OpenWaters GoM MLT archives
 * (`11e3ea2269e704ed` US4LA1FL, `311f5f6571999838` US4LA1FK, `ce8ebfcff713f2be` US5FOCCA — 64,502
 * decoded features, 3,151 tiles, 0 decode failures) produced:
 *
 *   color_token (13 distinct)   CSTLN, CHBLK, LANDA, DEPVS, LANDF, CHGRD, CHMGD, DEPCN, TRFCD,
 *                               DEPIT, CHBRN, DEPMS, CHGRF   (on `areas`, `lines` and `text` only)
 *   halo_color_token (1)        CHWHT                          (on `text` only)
 *   dash                        string, "solid" | "dashed"      (on `lines`)
 *   width_px                    number, 0.907 … 6.047           (on `lines`)
 *   font_size_px                number, 10 | 12                 (on `text`)
 *   halo_width                  number, 1                       (on `text`)
 *   depth                       number on all 1,290 soundings   (no nulls, no missing in the sample)
 *   text                        1,614 labels, **0 code points > U+00FF**
 *
 * `point_symbols`, `soundings` and `area_patterns` carry no `color_token` at all — their layers
 * keep the layer-type role.  The role each token maps to is the one `theme.css` already records
 * for that token (`--chart-water` is commented `DEPVS`, `--chart-land-edge` `CSTLN`, `--chart-
 * contour` `DEPCN`, `--chart-text` `CHBLK` …), so this table adds no second palette.
 *
 * Pure: no logging import (that module pulls the IPC bridge, which a gate script cannot load), so
 * the one-shot unknown-token warning is INJECTED by the view (`logWarn`).
 */
import type { ChartColorRole, ChartPalette } from "./chartPalette";

/** Every observed `color_token` → the palette role it paints (`theme.css` names the same tokens). */
export const CHART_COLOR_TOKEN_ROLES: Readonly<Record<string, ChartColorRole>> = {
  // Observed in the installed GoM cells.
  DEPVS: "water", // very shallow water — --chart-water is DEPVS
  DEPMS: "waterMid", // shallow — --chart-water-mid is DEPMS
  DEPIT: "waterDeep", // dredged depth area — the deepest tint
  LANDA: "land", // land area — --chart-land is LANDA
  LANDF: "landEdge", // land fill / land-coloured linework (seen on `lines`) — the land-edge family
  CHBRN: "landEdge", // brown land detail — the --chart-land-edge family
  CSTLN: "landEdge", // coastline — --chart-land-edge is CSTLN
  DEPCN: "contour", // depth contour — --chart-contour is DEPCN
  CHGRD: "contour", // grey linework — the contour grey
  CHGRF: "waterMid", // grey fill — the shallow tint
  CHBLK: "text", // black ink — --chart-text is CHBLK
  CHMGD: "area", // S-52 magenta — --chart-area
  TRFCD: "area", // traffic-route colour — the magenta family
  // Named by `theme.css` for the other roles (`--chart-hazard` is CHRED, `--chart-navaid` CHYLW,
  // `--chart-light` MARBL, `--chart-symbol-port` the S-52 green) — not seen in this sample, kept
  // so a cell that uses them needs no table change.
  CHRED: "hazard",
  CHYLW: "navaid",
  CHGRN: "symbolPort",
  MARBL: "light",
};

/** The one observed halo token — white ink halo under chart text. */
export const CHART_HALO_TOKEN_ROLES: Readonly<Record<string, ChartColorRole>> = {
  CHWHT: "haloLight",
};

/**
 * `line-dasharray` for the measured "dashed" value.  `line-dasharray` is a data-CONSTANT paint
 * property, so the style splits the `lines` source-layer into a solid and a dashed layer.
 */
export const MLT_DASHED_PATTERN: ReadonlyArray<number> = [3, 2];

/** Display clamp for `width_px` (measured range 0.907 … 6.047 px). */
export const MLT_LINE_WIDTH_MIN_PX = 0.6;
export const MLT_LINE_WIDTH_MAX_PX = 6;
/** Width used when a line feature carries no usable `width_px`. */
export const MLT_LINE_WIDTH_DEFAULT_PX = 1.2;

/** A one-shot warning sink — the view injects `logWarn`. */
export type ColorTokenWarn = (message: string) => void;

/** Tokens already reported as unknown (one line per token per session). */
const reportedUnknownTokens = new Set<string>();

/** The role for a colour token, falling back to the layer-type role (never a raw colour). */
export function roleForColorToken(
  token: unknown,
  fallback: ChartColorRole,
  table: Readonly<Record<string, ChartColorRole>> = CHART_COLOR_TOKEN_ROLES,
): ChartColorRole {
  const key = typeof token === "string" ? token.trim() : "";
  if (!key) return fallback;
  return table[key] ?? fallback;
}

/**
 * The role for a token, warning ONCE per unknown token through the injected sink.  Called from the
 * click-to-inspect path — the only place a token is actually observed; the style expression itself
 * cannot warn, its `match` default is the fallback role.
 */
export function reportedRoleForColorToken(
  token: unknown,
  fallback: ChartColorRole,
  warn: ColorTokenWarn | undefined,
  table: Readonly<Record<string, ChartColorRole>> = CHART_COLOR_TOKEN_ROLES,
): ChartColorRole {
  const key = typeof token === "string" ? token.trim() : "";
  if (!key) return fallback;
  const role = table[key];
  if (role) return role;
  if (warn && !reportedUnknownTokens.has(key)) {
    reportedUnknownTokens.add(key);
    warn(
      `[chartMltStyle] colour token "${key}" is not in the measured table — painting the "${fallback}" role`,
    );
  }
  return fallback;
}

/** The layer-type role a source-layer paints when its colour token is absent or unmeasured. */
export function layerFallbackRole(sourceLayer: string): ChartColorRole {
  if (sourceLayer === "areas") return "water";
  if (sourceLayer === "lines") return "contour";
  return "text";
}

/** Inspects one clicked feature's facts and reports any unknown colour / halo token (once). */
export function reportUnknownColorTokens(
  facts: ReadonlyArray<{ key: string; value: string }>,
  sourceLayer: string,
  warn: ColorTokenWarn,
): void {
  for (const fact of facts) {
    if (fact.key === "color_token") {
      reportedRoleForColorToken(fact.value, layerFallbackRole(sourceLayer), warn);
    } else if (fact.key === "halo_color_token") {
      reportedRoleForColorToken(fact.value, "haloLight", warn, CHART_HALO_TOKEN_ROLES);
    }
  }
}

/** `[token, colour]` pairs for a MapLibre `match` expression, from the role table. */
export function tokenColorPairs(
  palette: ChartPalette,
  table: Readonly<Record<string, ChartColorRole>> = CHART_COLOR_TOKEN_ROLES,
): Array<[string, string]> {
  return Object.keys(table).map((token) => [token, palette[table[token]]]);
}

/**
 * The dash pattern for a measured `dash` value: `"dashed"` → the pattern, anything else (including
 * `"solid"` and an absent property) → `null`, i.e. a continuous line.
 */
export function lineDashFor(dash: unknown): ReadonlyArray<number> | null {
  const value = typeof dash === "string" ? dash.trim().toLowerCase() : "";
  return value === "dashed" ? MLT_DASHED_PATTERN : null;
}

/** A `width_px` value clamped into the display range; the default when it is unusable. */
export function clampLineWidth(
  value: unknown,
  fallback: number = MLT_LINE_WIDTH_DEFAULT_PX,
): number {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return fallback;
  return Math.min(MLT_LINE_WIDTH_MAX_PX, Math.max(MLT_LINE_WIDTH_MIN_PX, numeric));
}
