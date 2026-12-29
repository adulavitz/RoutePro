/**
 * chartPalette.ts — the S-52 / S-101 display-scheme model and the night-vision dimmer.
 *
 * Pure: no DOM, no MapLibre, and **no colour literal of its own**.  The values live in
 * `src/styles/theme.css` (`--chart-*`: the day scheme in `:root`, dusk and night in the
 * `[data-chart-scheme]` blocks) and reach the style through `chartStyle.ts`, which resolves
 * them with `getComputedStyle`.  This module only decides what a role becomes at a given
 * `(scheme, brightness)`.
 *
 * The dimmer multiplies brilliance and nothing else: S-52 colours are specified values
 * (tile57's `mariner.zig`: "not a host-side alpha: S-52 colours are specified values and
 * blending them produces colours the spec does not name"), so saturation is never shifted
 * on chart symbology.  What keeps a dimmed chart readable is the pairing the S-52 tables do
 * not give you — an ink that is not multiplied, a halo that follows the ink, and measured
 * contrast floors for the rim, the hazards and the depth tiers.
 */

/** The three S-52 display schemes. Mirrors tile57's `Scheme` (day 0, dusk 1, night 2). */
export type ColorScheme = "day" | "dusk" | "night";

/**
 * The UI theme a chart scheme implies — the one mapping between the persisted chart display and
 * the application chrome: Day's sea is light, Dusk and Night are dark.  Mirrors `theme_for_scheme`
 * in `src-tauri/src/settings.rs` (the palette gate checks both halves).
 */
export function themeForScheme(scheme: ColorScheme): "dark" | "light" {
  return scheme === "day" ? "light" : "dark";
}

/**
 * The CSS custom property behind each chart colour role — the single list of what the chart
 * paints.  Adding a role is a two-file change: here and in `theme.css` (+ its docs mirror).
 */
export const CHART_TOKEN_ROLES = {
  sea: "--chart-sea",
  water: "--chart-water",
  waterMid: "--chart-water-mid",
  waterDeep: "--chart-water-deep",
  land: "--chart-land",
  landEdge: "--chart-land-edge",
  contour: "--chart-contour",
  rim: "--chart-rim",
  hazard: "--chart-hazard",
  navaid: "--chart-navaid",
  light: "--chart-light",
  symbolPort: "--chart-symbol-port",
  symbolStarboard: "--chart-symbol-starboard",
  symbolSpecial: "--chart-symbol-special",
  area: "--chart-area",
  fairwayHighlight: "--chart-fairway-highlight",
  text: "--chart-text",
  haloLight: "--chart-halo-light",
  haloDark: "--chart-halo-dark",
  outlineIdle: "--chart-outline-idle",
  outlineActive: "--chart-outline-active",
  // HUD / scale-bar chrome ground: read by CSS under `[data-chart-scheme]`, not painted into
  // the map style — registered here so `--chart-*` stays one audited table and the palette gate
  // can require it in every scheme block.
  hudSurface: "--chart-hud-surface",
  // The route waypoint label's pill ground and ink (task chrome, scheme-independent): a light
  // yellow pill with near-black ink, so `Wpt 02 - Bollinger QR` reads over sea, land and navaids
  // alike in every scheme and at every dimmer setting.
  wptLabel: "--chart-wpt-label",
  wptLabelInk: "--chart-wpt-label-ink",
} as const;

export type ChartColorRole = keyof typeof CHART_TOKEN_ROLES;

/** One scheme's resolved colours — every value a CSS colour string, exactly as read. */
export type ChartPalette = Record<ChartColorRole, string>;

/**
 * The dimmer: a multiplier on brilliance, never below the floor.  The floor is the safety rule —
 * the chart dims to 35%, never to black, so the brightness slider cannot make the screen
 * unreadable in the middle of an approach.
 */
export const BRIGHTNESS_MIN = 0.35;
export const BRIGHTNESS_MAX = 1;
/** One brightness-slider step (5 percentage points). */
export const BRIGHTNESS_STEP = 0.05;

/** The integer slider endpoints derived from the range — one source for the control and the gate. */
export const BRIGHTNESS_PERCENT_MIN = Math.round(BRIGHTNESS_MIN * 100);
export const BRIGHTNESS_PERCENT_MAX = Math.round(BRIGHTNESS_MAX * 100);
export const BRIGHTNESS_PERCENT_STEP = Math.round(BRIGHTNESS_STEP * 100);

export interface ChartDisplay {
  scheme: ColorScheme;
  brightness: number;
}

export const DEFAULT_CHART_DISPLAY: ChartDisplay = { scheme: "day", brightness: 1 };

/**
 * Night's palette is already the dimmest S-52 table (several roles sit at 1.04–1.6:1 against
 * a black sea), so the dimmer is a no-op there rather than a lie that changes three pixels.
 */
export function brightnessRange(scheme: ColorScheme): { min: number; max: number } {
  return scheme === "night"
    ? { min: BRIGHTNESS_MAX, max: BRIGHTNESS_MAX }
    : { min: BRIGHTNESS_MIN, max: BRIGHTNESS_MAX };
}

export function clampBrightness(scheme: ColorScheme, brightness: number): number {
  const { min, max } = brightnessRange(scheme);
  if (!Number.isFinite(brightness)) return max;
  return Math.min(max, Math.max(min, brightness));
}

/** A display state with the brightness clamped into the scheme's range. */
export function withScheme(scheme: ColorScheme, brightness: number): ChartDisplay {
  return { scheme, brightness: clampBrightness(scheme, brightness) };
}

/**
 * Measured contrast floors, relative to the sea, that the dimmer may not cross.
 * Each number is a measurement, not a taste: see `scripts/check-chart-palette.mjs`.
 */
export const CONTRAST_FLOORS: Partial<Record<ChartColorRole, number>> = {
  text: 7,
  rim: 2,
  landEdge: 2,
  hazard: 1.5,
  navaid: 1.5,
  light: 1.5,
  symbolPort: 1.5,
  symbolStarboard: 1.5,
  symbolSpecial: 1.5,
  area: 1.5,
  fairwayHighlight: 1.5,
  land: 1.15,
  contour: 1.25,
};

/** Each depth tier keeps at least this much contrast, and shallow stays ≥ mid ≥ deep. */
export const DEPTH_TIER_FLOOR = 1.04;

/** Roles the dimmer never multiplies: the halos and the ink are the legibility layer. */
const INK_ROLES: ReadonlyArray<ChartColorRole> = ["haloLight", "haloDark"];

/** Roles the dimmer leaves alone outright — chrome the operator aims with. */
const CHROME_ROLES: ReadonlyArray<ChartColorRole> = [
  "outlineIdle",
  "outlineActive",
  "hudSurface",
  "wptLabel",
  "wptLabelInk",
];

type Rgb = [number, number, number];

function clampChannel(value: number): number {
  return Math.min(255, Math.max(0, Math.round(value)));
}

/** `#rrggbb` or `rgb()`/`rgba()` → channels; `null` when the value is something else. */
function parseRgb(value: string): Rgb | null {
  const text = value.trim();
  const hex = /^#([0-9a-f]{6})$/i.exec(text);
  if (hex) {
    const n = Number.parseInt(hex[1], 16);
    return [clampChannel((n >> 16) & 255), clampChannel((n >> 8) & 255), clampChannel(n & 255)];
  }
  const fn = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(text);
  if (fn) return [clampChannel(Number(fn[1])), clampChannel(Number(fn[2])), clampChannel(Number(fn[3]))];
  return null;
}

function toHex(rgb: Rgb): string {
  return `#${rgb.map((channel) => clampChannel(channel).toString(16).padStart(2, "0")).join("")}`;
}

/** WCAG relative luminance of a CSS colour; an unreadable value measures as black. */
export function relativeLuminance(value: string): number {
  const rgb = parseRgb(value);
  if (!rgb) return 0;
  const [r, g, b] = rgb.map((channel) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio, 1..21. */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/**
 * Brilliance multiplier in gamma space — the arithmetic `filter: brightness(k)` would apply
 * to the same colour.  Only `#rrggbb` is dimmed; an `rgba()` value (a halo) passes through.
 */
export function dim(value: string, factor: number): string {
  if (!/^#[0-9a-f]{6}$/i.test(value.trim())) return value;
  const rgb = parseRgb(value);
  if (!rgb) return value;
  return toHex([rgb[0] * factor, rgb[1] * factor, rgb[2] * factor]);
}

/**
 * Moves `color` away from `background` only as far as `floor` requires, toward whichever end
 * (black or white) reaches the floor with the smaller change.  Needs no colour literal: the
 * two ends are the channel extremes.
 */
export function ensureContrast(color: string, background: string, floor: number): string {
  const rgb = parseRgb(color);
  if (!rgb) return color;
  if (contrastRatio(color, background) >= floor) return color;

  const ends: Rgb[] = [
    [0, 0, 0],
    [255, 255, 255],
  ];
  let best: { t: number; value: string } | null = null;
  for (const end of ends) {
    const at = (t: number): string =>
      toHex([
        rgb[0] + (end[0] - rgb[0]) * t,
        rgb[1] + (end[1] - rgb[1]) * t,
        rgb[2] + (end[2] - rgb[2]) * t,
      ]);
    if (contrastRatio(at(1), background) < floor) continue; // this end cannot reach the floor
    let lo = 0;
    let hi = 1;
    for (let step = 0; step < 12; step += 1) {
      const mid = (lo + hi) / 2;
      if (contrastRatio(at(mid), background) >= floor) hi = mid;
      else lo = mid;
    }
    if (best === null || hi < best.t) best = { t: hi, value: at(hi) };
  }
  if (best) return best.value;

  const black = toHex(ends[0]);
  const white = toHex(ends[1]);
  return contrastRatio(white, background) >= contrastRatio(black, background) ? white : black;
}

/**
 * The palette for one display state.
 *
 * At `Full` it returns the scheme table untouched — the off state is the S-52 values exactly.
 * Below it the sea and the chart roles are multiplied, then held to their floors; the depth
 * tiers are lifted deepest-first so shallow stays at least as legible as deep.  The ink is not
 * multiplied at all: a dimmed glyph body stops being readable (chartplotter's `textColor`).
 *
 * A floor is a ceiling on *dimming*, not a licence to repaint the standard: several S-52 roles
 * already sit below their floor on the tabulated scheme (the day yellow is 1.13:1 against the
 * day sea; the night hazard 1.25:1 against black), so the target is `min(floor, what the table
 * already measures)` — dimming may not make a mark worse than the standard's own choice.
 */
export function resolvePalette(base: ChartPalette, display: ChartDisplay): ChartPalette {
  const factor = clampBrightness(display.scheme, display.brightness);
  const palette: ChartPalette = { ...base };
  if (factor >= BRIGHTNESS_MAX) return palette;

  const sea = dim(base.sea, factor);
  palette.sea = sea;

  /** The contrast this role may not fall below: its floor, capped by the table's own value. */
  const target = (role: ChartColorRole, floor: number): number =>
    Math.min(floor, contrastRatio(base[role], base.sea));

  let required = 1;
  for (const role of ["waterDeep", "waterMid", "water"] as const) {
    const floor = Math.max(target(role, DEPTH_TIER_FLOOR), required);
    const lifted = ensureContrast(dim(base[role], factor), sea, floor);
    palette[role] = lifted;
    required = contrastRatio(lifted, sea);
  }

  for (const role of [
    "land",
    "landEdge",
    "contour",
    "rim",
    "hazard",
    "navaid",
    "light",
    "symbolPort",
    "symbolStarboard",
    "symbolSpecial",
    "area",
    "fairwayHighlight",
  ] as const) {
    const floor = target(role, CONTRAST_FLOORS[role] ?? 1);
    palette[role] = ensureContrast(dim(base[role], factor), sea, floor);
  }

  palette.text = ensureContrast(base.text, sea, target("text", CONTRAST_FLOORS.text ?? 1));
  for (const role of [...INK_ROLES, ...CHROME_ROLES]) palette[role] = base[role];

  return palette;
}

/**
 * A light halo under dark ink, a dark halo under light ink — decided by which of the two
 * actually contrasts more with the ink, so it stays right when the dimmer flips the day ink
 * (a dark day sheet dimmed far enough re-inks its labels light, and the halo has to follow).
 */
export function haloFor(palette: ChartPalette): string {
  const light = contrastRatio(palette.text, palette.haloLight);
  const dark = contrastRatio(palette.text, palette.haloDark);
  return light >= dark ? palette.haloLight : palette.haloDark;
}

/**
 * Chart label halo — the one switch every chart text layer reads (`mlt-text`,
 * `mlt-soundings-label`, the converted S-57 `depcnt-label` / `soundg-label`, the overlay label
 * layer) in every scheme.
 *
 * **`0` = bare labels.**  A zero width omits the `text-halo-color` / `text-halo-width` paint
 * outright, so a legibility pass can judge each scheme's ink against the sea, land and shoal
 * fills without a halo masking the result.  Set it to a positive number to bring the halo back
 * everywhere at each layer's own calibrated width (MLT text: the measured `halo_width`, clamped
 * 0.5–2; S-57 depth labels: 1.5; overlay labels: 1.2) — the colour is already per-mode through
 * `haloFor(palette)`: light under Day's dark ink, dark under the Dusk / Night light ink.
 */
export const CHART_TEXT_HALO_WIDTH = 0;

/** True while the text layers paint bare ink — their `text-halo-*` paint is omitted at width 0. */
export const CHART_TEXT_HALO_ENABLED = CHART_TEXT_HALO_WIDTH > 0;
