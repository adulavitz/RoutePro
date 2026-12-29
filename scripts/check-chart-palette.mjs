/**
 * Chart palette gate — the S-52 / S-101 display schemes in `src/styles/theme.css` and the
 * night-vision dimmer in `src/chartPalette.ts`.
 *
 * Three things this gate exists to catch, none of which `npx tsc --noEmit` can see:
 *
 *   1. **Table drift.** Every `--chart-*` role must be declared in the day (`:root`) block, the
 *      scheme-dependent ones in both `[data-chart-scheme]` blocks as well, every value
 *      must parse, and no `--chart-*` token may sit unused in the sheet.
 *   2. **The dimmer's promises.** `Full` is the S-52 table untouched, depth tiers stay ordered
 *      shallow ≥ mid ≥ deep, and no slider step or the floor may push a role below `min(its floor,
 *      the contrast the table already measures)` — a floor caps dimming, it does not repaint
 *      the standard.
 *   3. **The scheme contract.** Night's dimmer range is the no-op `{1,1}`; the slider grid sits
 *      inside the range with a floor above zero (never 0% / black); the halo polarity follows the ink.
 *
 * Run directly: `npm run check:palette`.  The TS module is imported through Node's type
 * stripping (v22.18+/v23.6+), so there is one implementation of the maths, not two.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { parseBlocks } from "./css-blocks.mjs";
import {
  BRIGHTNESS_MAX,
  BRIGHTNESS_MIN,
  BRIGHTNESS_PERCENT_MAX,
  BRIGHTNESS_PERCENT_MIN,
  BRIGHTNESS_PERCENT_STEP,
  BRIGHTNESS_STEP,
  CHART_TOKEN_ROLES,
  CONTRAST_FLOORS,
  DEFAULT_CHART_DISPLAY,
  DEPTH_TIER_FLOOR,
  brightnessRange,
  clampBrightness,
  contrastRatio,
  haloFor,
  resolvePalette,
  themeForScheme,
} from "../src/chartPalette.ts";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SHEET = path.join(REPO_ROOT, "src", "styles", "theme.css");
const SETTINGS_RS = path.join(REPO_ROOT, "src-tauri", "src", "settings.rs");
const TYPES_TS = path.join(REPO_ROOT, "src", "types.ts");
const EPSILON = 1e-6;

/** The test endpoints `ensureContrast` may move a colour to — not agent colours. */
const BLACK = "#000000";
const WHITE = "#ffffff";

/** The roles a scheme block overrides; the rest are scheme-independent. */
const SCHEME_ROLES = Object.keys(CHART_TOKEN_ROLES).filter(
  (role) =>
    !["haloLight", "haloDark", "outlineIdle", "outlineActive", "wptLabel", "wptLabelInk"].includes(
      role,
    ),
);

const problems = [];
const fail = (message) => problems.push(message);

const blocks = parseBlocks(fs.readFileSync(SHEET, "utf8"), "theme.css");
const ROOT = blocks.get(":root");
const BLOCK_FOR = {
  day: ROOT,
  dusk: blocks.get("[data-chart-scheme=dusk]"),
  night: blocks.get("[data-chart-scheme=night]"),
};

if (!ROOT || !BLOCK_FOR.dusk || !BLOCK_FOR.night) {
  console.error(
    "Chart palette FAILED — theme.css must declare `:root`, `[data-chart-scheme=\"dusk\"]` and `[data-chart-scheme=\"night\"]`.",
  );
  process.exit(1);
}

/* 1 — the table: complete, parseable, no leftovers -------------------------- */

const CHART_TOKENS = Object.values(CHART_TOKEN_ROLES);
const declaredChartTokens = [...ROOT.keys()].filter((name) => name.startsWith("--chart-"));
const declaredSet = new Set(declaredChartTokens);

for (const token of CHART_TOKENS) {
  if (!declaredSet.has(token)) fail(`${token} is declared by CHART_TOKEN_ROLES but missing from :root`);
}
for (const token of declaredChartTokens) {
  if (!CHART_TOKENS.includes(token)) fail(`${token} is declared in theme.css but no role in chartPalette.ts reads it`);
}
for (const scheme of ["dusk", "night"]) {
  for (const role of SCHEME_ROLES) {
    const token = CHART_TOKEN_ROLES[role];
    if (!BLOCK_FOR[scheme].has(token)) {
      fail(`[data-chart-scheme="${scheme}"] does not override ${token} (${role})`);
    }
  }
}

const COLOUR = /^(#[0-9a-f]{6}|rgba?\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+(\s*,\s*[\d.]+)?\s*\))$/i;

/** One scheme's palette as the browser resolves it: its block first, `:root` for the fixed roles. */
function paletteFor(scheme) {
  const block = BLOCK_FOR[scheme];
  const palette = {};
  for (const [role, token] of Object.entries(CHART_TOKEN_ROLES)) {
    palette[role] = (block.get(token) ?? ROOT.get(token) ?? "").trim();
  }
  return palette;
}

const BASE = { day: paletteFor("day"), dusk: paletteFor("dusk"), night: paletteFor("night") };

for (const [scheme, palette] of Object.entries(BASE)) {
  for (const [role, value] of Object.entries(palette)) {
    if (!COLOUR.test(value)) fail(`${scheme}.${role} is not a colour: "${value}"`);
  }
}

/* 2 — Full is the table untouched ------------------------------------------- */

for (const scheme of ["day", "dusk", "night"]) {
  const resolved = resolvePalette(BASE[scheme], { scheme, brightness: 1 });
  for (const role of Object.keys(CHART_TOKEN_ROLES)) {
    if (resolved[role] !== BASE[scheme][role]) {
      fail(`${scheme}: Full must be the S-52 table untouched — ${role} moved to ${resolved[role]}`);
    }
  }
}

/* 3 — the table's own invariants -------------------------------------------- */

for (const scheme of ["day", "dusk", "night"]) {
  const p = BASE[scheme];
  const tiers = ["water", "waterMid", "waterDeep"].map((role) => contrastRatio(p[role], p.sea));
  if (!(tiers[0] > tiers[1] && tiers[1] > tiers[2])) {
    fail(
      `${scheme}: depth tiers are not ordered shallow > mid > deep (${tiers.map((n) => n.toFixed(2)).join(" / ")})`,
    );
  }
  const text = contrastRatio(p.text, p.sea);
  if (text < 4.5) fail(`${scheme}: text ink is ${text.toFixed(2)}:1 against the sea (needs 4.5)`);
}

/* 4 — the dimmer keeps every promise on every preset and at the floor -------- */

const FLOORED = [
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
  "text",
];
const SLIDER_PERCENTS = [];
for (
  let percent = BRIGHTNESS_PERCENT_MIN;
  percent <= BRIGHTNESS_PERCENT_MAX;
  percent += BRIGHTNESS_PERCENT_STEP
) {
  SLIDER_PERCENTS.push(percent);
}
const DIM_STATES = [
  ...SLIDER_PERCENTS.map((percent) => ({
    brightness: percent / 100,
    label: `slider ${percent}%`,
  })),
  { brightness: BRIGHTNESS_MIN, label: "floor" },
];

for (const scheme of ["day", "dusk", "night"]) {
  const base = BASE[scheme];
  for (const state of DIM_STATES) {
    const brightness = clampBrightness(scheme, state.brightness);
    const resolved = resolvePalette(base, { scheme, brightness });
    const sea = resolved.sea;
    // The furthest a single role can ever get from this sea is one of the two endpoints.
    const bestEnd = Math.max(contrastRatio(BLACK, sea), contrastRatio(WHITE, sea));

    for (const role of FLOORED) {
      const floor = CONTRAST_FLOORS[role];
      if (floor === undefined) {
        fail(`CONTRAST_FLOORS.${role} is missing`);
        continue;
      }
      const tableContrast = contrastRatio(base[role], base.sea);
      const wanted = Math.min(floor, tableContrast, bestEnd);
      const got = contrastRatio(resolved[role], sea);
      if (got + EPSILON < wanted) {
        fail(
          `${scheme} @ ${state.label} (${brightness}): ${role} falls to ${got.toFixed(2)}:1, below ${wanted.toFixed(2)}:1`,
        );
      }
    }

    const tiers = ["water", "waterMid", "waterDeep"].map((role) => contrastRatio(resolved[role], sea));
    if (!(tiers[0] + EPSILON >= tiers[1] && tiers[1] + EPSILON >= tiers[2])) {
      fail(
        `${scheme} @ ${state.label}: depth tiers lost their order (${tiers.map((n) => n.toFixed(2)).join(" / ")})`,
      );
    }
  }
}

/* 5 — the scheme contract the view relies on -------------------------------- */

if (brightnessRange("night").min !== BRIGHTNESS_MAX || brightnessRange("night").max !== BRIGHTNESS_MAX) {
  fail("night must have a no-op dimmer range {1,1}");
}
if (clampBrightness("night", 0.6) !== BRIGHTNESS_MAX) fail("night must clamp any brightness to Full");
if (clampBrightness("dusk", 0.1) !== BRIGHTNESS_MIN) fail("dusk must clamp up to BRIGHTNESS_MIN");
if (clampBrightness("dusk", 9) !== BRIGHTNESS_MAX) fail("dusk must clamp down to BRIGHTNESS_MAX");
if (!(BRIGHTNESS_PERCENT_MIN > 0)) {
  fail("the brightness floor must sit above 0% — the chart never dims to black");
}
if (BRIGHTNESS_PERCENT_MIN !== Math.round(BRIGHTNESS_MIN * 100)) {
  fail("BRIGHTNESS_PERCENT_MIN must derive from BRIGHTNESS_MIN");
}
if (BRIGHTNESS_PERCENT_MAX !== Math.round(BRIGHTNESS_MAX * 100)) {
  fail("BRIGHTNESS_PERCENT_MAX must derive from BRIGHTNESS_MAX");
}
if (BRIGHTNESS_PERCENT_STEP !== Math.round(BRIGHTNESS_STEP * 100) || BRIGHTNESS_PERCENT_STEP <= 0) {
  fail("BRIGHTNESS_PERCENT_STEP must be a positive integer derived from BRIGHTNESS_STEP");
}
if ((BRIGHTNESS_PERCENT_MAX - BRIGHTNESS_PERCENT_MIN) % BRIGHTNESS_PERCENT_STEP !== 0) {
  fail("the slider grid must land exactly on its ceiling");
}
if (SLIDER_PERCENTS[SLIDER_PERCENTS.length - 1] !== BRIGHTNESS_PERCENT_MAX) {
  fail("the slider grid must include the full-brightness ceiling");
}
for (const percent of SLIDER_PERCENTS) {
  const value = percent / 100;
  if (!(value >= BRIGHTNESS_MIN && value <= BRIGHTNESS_MAX)) {
    fail(`slider step ${percent}% is outside the dimmer range`);
  }
  for (const scheme of ["day", "dusk"]) {
    if (clampBrightness(scheme, value) !== value) {
      fail(`slider step ${percent}% does not survive clampBrightness("${scheme}", …)`);
    }
  }
  if (clampBrightness("night", value) !== BRIGHTNESS_MAX) {
    fail(`night must clamp slider step ${percent}% to Full`);
  }
}
if (DEFAULT_CHART_DISPLAY.scheme !== "day" || DEFAULT_CHART_DISPLAY.brightness !== BRIGHTNESS_MAX) {
  fail("DEFAULT_CHART_DISPLAY must be day at Full");
}
if (haloFor(BASE.day) !== BASE.day.haloLight) {
  fail("day ink is dark — its halo must be the light halo");
}
for (const scheme of ["dusk", "night"]) {
  if (haloFor(BASE[scheme]) !== BASE[scheme].haloDark) {
    fail(`${scheme} ink is light — its halo must be the dark halo`);
  }
}

/* 6 — the scheme → theme pair (Phase 12) ------------------------------------- */

if (themeForScheme("day") !== "light") {
  fail("themeForScheme(day) must be the light UI theme");
}
for (const scheme of ["dusk", "night"]) {
  if (themeForScheme(scheme) !== "dark") {
    fail(`themeForScheme(${scheme}) must be the dark UI theme`);
  }
}

// The Rust half must not drift from the TS mapping, and the persisted chart display fields must
// mirror the front end's constants (the `chart_scheme` is the single theme control).
const settingsRs = fs.readFileSync(SETTINGS_RS, "utf8");
for (const needle of [
  'pub const CHART_SCHEMES: [&str; 3] = ["day", "dusk", "night"];',
  "pub const BRIGHTNESS_MIN: f64 = 0.35;",
  "pub const BRIGHTNESS_MAX: f64 = 1.0;",
  "pub fn theme_for_scheme",
  "pub chart_scheme: String",
  "pub chart_brightness: f64",
  "self.theme = theme_for_scheme(&self.chart_scheme).to_string();",
]) {
  if (!settingsRs.includes(needle)) {
    fail(`src-tauri/src/settings.rs is missing "${needle}" (chart display persistence)`);
  }
}
if (Math.abs(BRIGHTNESS_MIN - 0.35) > EPSILON || Math.abs(BRIGHTNESS_MAX - 1.0) > EPSILON) {
  fail("BRIGHTNESS_MIN / BRIGHTNESS_MAX must match the Rust clamp (0.35 / 1.0)");
}
const typesTs = fs.readFileSync(TYPES_TS, "utf8");
for (const needle of [
  "chart_scheme: ColorScheme;",
  "chart_brightness: number;",
  'theme: "light",',
  'chart_scheme: "day",',
  "chart_brightness: 1,",
]) {
  if (!typesTs.includes(needle)) {
    fail(`src/types.ts is missing ${needle} (AppSettings mirror)`);
  }
}

/* Report -------------------------------------------------------------------- */

if (problems.length > 0) {
  console.error("Chart palette FAILED:");
  for (const problem of problems) console.error(`  • ${problem}`);
  process.exit(1);
}

const fixedCount = Object.keys(CHART_TOKEN_ROLES).length - SCHEME_ROLES.length;
console.log(
  `Chart palette OK — 3 schemes, ${SCHEME_ROLES.length} scheme roles + ${fixedCount} fixed tokens, ${BRIGHTNESS_PERCENT_MIN}–${BRIGHTNESS_PERCENT_MAX}% dimmer (step ${BRIGHTNESS_PERCENT_STEP}%), ${DEPTH_TIER_FLOOR} tier floor; themeForScheme day→light, dusk/night→dark mirrored in settings.rs.`,
);
for (const scheme of ["day", "dusk", "night"]) {
  const p = BASE[scheme];
  const ratio = (role) => `${contrastRatio(p[role], p.sea).toFixed(2)}:1`;
  const tiers = ["water", "waterMid", "waterDeep"].map((role) =>
    contrastRatio(p[role], p.sea).toFixed(2),
  );
  console.log(
    `  ${scheme.padEnd(5)} sea ${p.sea} · text ${ratio("text")} · rim ${ratio("rim")} · hazard ${ratio("hazard")} · navaid ${ratio("navaid")} · tiers ${tiers.join("/")}`,
  );
}

