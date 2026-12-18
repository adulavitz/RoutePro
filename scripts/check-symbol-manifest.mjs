/**
 * Symbol manifest gate — `src/assets/symbols/symbol-manifest.json`.
 *
 * The symbol pack is built from a measured demand audit (`scripts/chart-pipeline/audit-symbol-demand.mjs`),
 * and this gate keeps the committed manifest honest:
 *
 *   1. **Shape.**  `schema_version`, `pack_id`, `pack_version`, the sample cells and the symbol
 *      array exist; every symbol carries the required fields `symbol_id`, `tier`, `pivot`,
 *      `tile_hit_count` and `status`, plus its label, family and S-57 mapping.
 *   2. **Consistency.**  `core` ⇔ `tile_hit_count > 0` and `tier` 1/2; a `pruned_*` row has zero
 *      hits and `tier` 3; ids are unique lowercase snake_case; pivots are `[x, y]` in 0..1.
 *   3. **Target.**  The core icon count stays inside the 30–60 target, and the `counts` block
 *      agrees with the symbols actually present.
 *   4. **Sprite parity.**  `src/assets/symbols/sprite-manifest.json` mirrors the core rows: every
 *      sprite names a core symbol, agrees on tier and pivot, has a file `svg/<symbol_id>.svg`, and
 *      no SVG file exists without a sprite row.  Tier-1 sprites are required (a missing one fails
 *      the gate); tier-2 sprites still owed are counted and reported.
 *   5. **Only palette tokens, no literals.**  Every SVG may name `--chart-*` roles declared in
 *      `CHART_TOKEN_ROLES` plus the `--chart-halo` pseudo-token, and may contain no hex/rgb literal.
 *   6. **Style and converter agreement.**  Every `icon: "<symbol_id>"` in `chartStyle.ts` is a
 *      sprite; every tier-1 sprite is referenced by the style; the style's attribute lookups and
 *      the manifest's core S-57 mappings are carried by the converter whitelist.
 *
 * Run directly: `npm run check:symbols`.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MANIFEST = path.join(REPO_ROOT, "src", "assets", "symbols", "symbol-manifest.json");
const CORE_MIN = 30;
const CORE_MAX = 60;
const STATUSES = ["core", "pruned_zero_hit", "pruned_out_of_region"];

const problems = [];
const fail = (message) => problems.push(message);

if (!fs.existsSync(MANIFEST)) {
  console.error(`Symbol manifest FAILED:\n  • ${path.relative(REPO_ROOT, MANIFEST)} is missing`);
  process.exit(1);
}
let manifest;
try {
  manifest = JSON.parse(fs.readFileSync(MANIFEST, "utf8"));
} catch (err) {
  console.error(`Symbol manifest FAILED:\n  • manifest is not valid JSON (${err.message})`);
  process.exit(1);
}

if (manifest.schema_version !== 1) fail("schema_version must be 1");
if (!Number.isInteger(manifest.pack_version) || manifest.pack_version < 1) {
  fail("pack_version must be a positive integer");
}
if (typeof manifest.pack_id !== "string" || manifest.pack_id.length === 0) {
  fail("pack_id must be a non-empty string");
}
if (!Array.isArray(manifest.sample_cells) || manifest.sample_cells.length === 0) {
  fail("sample_cells must list the audited cells");
}
if (!Array.isArray(manifest.symbols) || manifest.symbols.length === 0) {
  fail("symbols must be a non-empty array");
}

const symbols = Array.isArray(manifest.symbols) ? manifest.symbols : [];
const seen = new Set();
const byStatus = { core: 0, pruned_zero_hit: 0, pruned_out_of_region: 0 };
let coreTier1 = 0;
let coreTier2 = 0;

for (const [index, symbol] of symbols.entries()) {
  const where = `symbols[${index}] (${symbol?.symbol_id ?? "?"})`;
  for (const field of ["symbol_id", "tier", "pivot", "tile_hit_count", "status"]) {
    if (!(field in symbol)) fail(`${where} is missing the required field ${field}`);
  }
  if (typeof symbol.symbol_id !== "string" || !/^[a-z0-9_]+$/.test(symbol.symbol_id)) {
    fail(`${where} symbol_id must be lowercase snake_case`);
  } else if (seen.has(symbol.symbol_id)) {
    fail(`duplicate symbol_id ${symbol.symbol_id}`);
  } else {
    seen.add(symbol.symbol_id);
  }
  if (![1, 2, 3].includes(symbol.tier)) fail(`${where} tier must be 1, 2 or 3`);
  if (
    !Array.isArray(symbol.pivot) ||
    symbol.pivot.length !== 2 ||
    symbol.pivot.some((value) => typeof value !== "number" || value < 0 || value > 1)
  ) {
    fail(`${where} pivot must be [x, y] with each value in 0..1`);
  }
  if (!Number.isInteger(symbol.tile_hit_count) || symbol.tile_hit_count < 0) {
    fail(`${where} tile_hit_count must be a non-negative integer`);
  }
  if (!STATUSES.includes(symbol.status)) {
    fail(`${where} status must be one of ${STATUSES.join(", ")}`);
    continue;
  }
  if (typeof symbol.label !== "string" || symbol.label.length === 0) {
    fail(`${where} needs a label`);
  }
  if (typeof symbol.family !== "string" || symbol.family.length === 0) {
    fail(`${where} needs a family`);
  }
  if (typeof symbol.s57 !== "string" || symbol.s57.length === 0) {
    fail(`${where} needs the S-57 mapping in s57`);
  }

  byStatus[symbol.status] += 1;
  if (symbol.status === "core") {
    if (symbol.tile_hit_count <= 0) fail(`${where} is core but has zero tile hits`);
    if (![1, 2].includes(symbol.tier)) fail(`${where} a core symbol must be tier 1 or 2`);
    if (symbol.tier === 1) coreTier1 += 1;
    if (symbol.tier === 2) coreTier2 += 1;
  } else {
    if (symbol.tile_hit_count !== 0) {
      fail(`${where} is ${symbol.status} but has ${symbol.tile_hit_count} tile hit(s)`);
    }
    if (symbol.tier !== 3) fail(`${where} a pruned symbol must be tier 3`);
  }
}

if (byStatus.core < CORE_MIN || byStatus.core > CORE_MAX) {
  fail(`core icon count ${byStatus.core} is outside the ${CORE_MIN}–${CORE_MAX} target`);
}
const counts = manifest.counts ?? {};
for (const [key, actual] of [
  ["total", symbols.length],
  ["core", byStatus.core],
  ["core_tier_1", coreTier1],
  ["core_tier_2", coreTier2],
  ["pruned_zero_hit", byStatus.pruned_zero_hit],
  ["pruned_out_of_region", byStatus.pruned_out_of_region],
]) {
  if (counts[key] !== actual) fail(`counts.${key} is ${counts[key]} but the symbols say ${actual}`);
}

/* ------------------------------------------------------- 4 — sprite parity -- */

const SYMBOL_DIR = path.join(REPO_ROOT, "src", "assets", "symbols");
const SPRITE_MANIFEST = path.join(SYMBOL_DIR, "sprite-manifest.json");
const SVG_DIR = path.join(SYMBOL_DIR, "svg");
const byId = new Map(symbols.map((symbol) => [symbol.symbol_id, symbol]));
const coreRows = symbols.filter((symbol) => symbol.status === "core");
const tier1Core = coreRows.filter((symbol) => symbol.tier === 1);
const tier2Core = coreRows.filter((symbol) => symbol.tier === 2);

let spriteTier1 = 0;
let spriteTier2 = 0;
const spriteIds = new Set();

if (!fs.existsSync(SPRITE_MANIFEST)) {
  fail(`sprite manifest is missing: ${path.relative(REPO_ROOT, SPRITE_MANIFEST)}`);
} else {
  let sprites;
  try {
    sprites = JSON.parse(fs.readFileSync(SPRITE_MANIFEST, "utf8"));
  } catch (err) {
    fail(`sprite manifest is not valid JSON (${err.message})`);
  }
  if (sprites) {
    if (sprites.schema_version !== 1) fail("sprite manifest schema_version must be 1");
    if (sprites.pack_id !== manifest.pack_id) {
      fail(`sprite manifest pack_id "${sprites.pack_id}" does not match "${manifest.pack_id}"`);
    }
    if (!Number.isInteger(sprites.pack_version) || sprites.pack_version < 1) {
      fail("sprite manifest pack_version must be a positive integer");
    }
    if (JSON.stringify(sprites.view_box) !== JSON.stringify([0, 0, 24, 24])) {
      fail(`sprite manifest view_box must be [0, 0, 24, 24] (got ${JSON.stringify(sprites.view_box)})`);
    }
    if (sprites.pixel_size !== 24) fail("sprite manifest pixel_size must be 24");
    if (sprites.pixel_ratio !== 2) fail("sprite manifest pixel_ratio must be 2");
    if (sprites.tint !== "chart-palette") fail("sprite manifest tint must be chart-palette");
    if (!Array.isArray(sprites.symbols) || sprites.symbols.length === 0) {
      fail("sprite manifest symbols must be a non-empty array");
    }
    for (const [index, sprite] of (sprites.symbols ?? []).entries()) {
      const where = `sprites[${index}] (${sprite?.symbol_id ?? "?"})`;
      for (const field of ["symbol_id", "file", "tier", "pivot"]) {
        if (!(field in sprite)) fail(`${where} is missing the required field ${field}`);
      }
      const id = sprite?.symbol_id;
      if (typeof id !== "string" || !/^[a-z0-9_]+$/.test(id)) {
        fail(`${where} symbol_id must be lowercase snake_case`);
        continue;
      }
      if (spriteIds.has(id)) fail(`duplicate sprite_id ${id}`);
      spriteIds.add(id);
      const row = byId.get(id);
      if (!row) {
        fail(`${where} is not a symbol in the manifest`);
        continue;
      }
      if (row.status !== "core") {
        fail(`${where} is ${row.status} — only core symbols may have a sprite`);
      }
      if (sprite.tier !== row.tier) {
        fail(`${where} tier ${sprite.tier} disagrees with the symbol manifest tier ${row.tier}`);
      }
      if (JSON.stringify(sprite.pivot) !== JSON.stringify(row.pivot)) {
        fail(`${where} pivot disagrees with the symbol manifest`);
      }
      if (sprite.file !== `svg/${id}.svg`) {
        fail(`${where} file must be svg/${id}.svg (got ${sprite.file})`);
      }
      const svgPath = path.join(SYMBOL_DIR, String(sprite.file));
      if (!fs.existsSync(svgPath)) {
        fail(`${where} SVG file is missing: src/assets/symbols/${sprite.file}`);
      }
      if (row.status === "core" && row.tier === 1) spriteTier1 += 1;
      if (row.status === "core" && row.tier === 2) spriteTier2 += 1;
    }
    const spriteCounts = sprites.counts ?? {};
    for (const [key, actual] of [
      ["total", spriteIds.size],
      ["tier_1", spriteTier1],
      ["tier_2", spriteTier2],
    ]) {
      if (spriteCounts[key] !== actual) {
        fail(`sprite counts.${key} is ${spriteCounts[key]} but the sprites say ${actual}`);
      }
    }
    for (const row of tier1Core) {
      if (!spriteIds.has(row.symbol_id)) {
        fail(`tier-1 core symbol ${row.symbol_id} has no sprite`);
      }
    }
  }
}

// No orphan SVG file: every authored file is a sprite row.
if (fs.existsSync(SVG_DIR)) {
  for (const name of fs.readdirSync(SVG_DIR)) {
    if (!name.toLowerCase().endsWith(".svg")) continue;
    const id = name.replace(/\.svg$/i, "");
    if (!spriteIds.has(id)) fail(`svg/${name} has no sprite-manifest row`);
  }
} else {
  fail("src/assets/symbols/svg directory is missing");
}

/* --------------------------------------------- 5 — SVG tokens, no literals -- */

const paletteTs = fs.readFileSync(path.join(REPO_ROOT, "src", "chartPalette.ts"), "utf8");
const rolesBlock = /export const CHART_TOKEN_ROLES = \{([\s\S]*?)\} as const;/.exec(paletteTs);
if (!rolesBlock) fail("src/chartPalette.ts does not declare CHART_TOKEN_ROLES");
const paletteTokens = new Set(
  (rolesBlock ? [...rolesBlock[1].matchAll(/"(--chart-[a-z0-9-]+)"/g)] : []).map((m) => m[1]),
);
paletteTokens.add("--chart-halo");

for (const id of spriteIds) {
  const file = path.join(SVG_DIR, `${id}.svg`);
  if (!fs.existsSync(file)) continue;
  const svg = fs.readFileSync(file, "utf8");
  if (!/^\s*<svg\b/.test(svg)) fail(`${id}.svg does not start with an <svg> element`);
  if (!/viewBox="0 0 24 24"/.test(svg)) fail(`${id}.svg must declare viewBox="0 0 24 24"`);
  const tokens = [...svg.matchAll(/var\(\s*(--chart-[a-z0-9-]+)\s*\)/gi)].map((m) => m[1]);
  if (tokens.length === 0) fail(`${id}.svg names no --chart-* token`);
  for (const token of new Set(tokens)) {
    if (!paletteTokens.has(token)) {
      fail(`${id}.svg names unknown token ${token} (not in CHART_TOKEN_ROLES, nor --chart-halo)`);
    }
  }
  if (/#[0-9a-f]{3,8}\b/i.test(svg) || /\b(?:rgba?|hsla?)\(/i.test(svg)) {
    fail(`${id}.svg contains a literal colour — symbols must reference palette tokens only`);
  }
}

/* ------------------------------------- 6 — style and converter agreement --- */

const chartStyleTs = fs.readFileSync(path.join(REPO_ROOT, "src", "chartStyle.ts"), "utf8");
const styleIcons = [...chartStyleTs.matchAll(/icon:\s*"([a-z0-9_]+)"/g)].map((m) => m[1]);
if (styleIcons.length === 0) fail("chartStyle.ts references no sprite icons");
if (!chartStyleTs.includes('"icon-anchor": "center"')) {
  fail("chartStyle.ts must anchor symbol icons at the manifest pivot (icon-anchor: center)");
}
for (const icon of new Set(styleIcons)) {
  if (!spriteIds.has(icon)) {
    fail(`chartStyle.ts references icon "${icon}" which is not in the sprite manifest`);
  }
}
for (const id of spriteIds) {
  if (!styleIcons.includes(id)) {
    fail(`sprite ${id} is never referenced by a layer in chartStyle.ts`);
  }
}

const converterPath = path.join(REPO_ROOT, "scripts", "chart-pipeline", "convert-enc.mjs");
const converter = fs.readFileSync(converterPath, "utf8");
const whitelist = new Map();
for (const match of converter.matchAll(
  /\{ layer: "([A-Z0-9]+)", name: "[a-z0-9]+", minzoom: \d+, maxzoom: \d+, attributes: \[([^\]]*)\] \}/g,
)) {
  whitelist.set(
    match[1],
    [...match[2].matchAll(/"([A-Z0-9]+)"/g)].map((attr) => attr[1]),
  );
}
if (whitelist.size === 0) fail("convert-enc.mjs WHITELIST could not be parsed");
const whitelistedAttributes = new Set([...whitelist.values()].flat());

for (const row of coreRows) {
  const clauses = row.s57.split(/\s+or\s+|\//).map((part) => part.trim());
  const attributes = [...row.s57.matchAll(/([A-Z][A-Z0-9]+)=/g)].map((m) => m[1]);
  for (const clause of clauses) {
    const layer = clause.split(/\s+/)[0];
    if (!/^[A-Z][A-Z0-9]{2,}$/.test(layer)) continue;
    if (!whitelist.has(layer)) {
      fail(
        `core symbol ${row.symbol_id} needs S-57 layer ${layer}, which convert-enc.mjs does not whitelist`,
      );
      continue;
    }
    for (const attr of attributes) {
      if (!whitelist.get(layer).includes(attr)) {
        fail(
          `convert-enc.mjs whitelists ${layer} without attribute ${attr} (needed by ${row.symbol_id})`,
        );
      }
    }
  }
}
for (const match of chartStyleTs.matchAll(/\["get",\s*"([A-Z][A-Z0-9]+)"\]/g)) {
  if (!whitelistedAttributes.has(match[1])) {
    fail(`chartStyle.ts reads attribute ${match[1]}, which no convert-enc.mjs whitelist entry carries`);
  }
}

if (problems.length > 0) {
  console.error("Symbol manifest FAILED:");
  for (const problem of problems) console.error(`  • ${problem}`);
  process.exit(1);
}

console.log(
  `Symbol manifest OK — pack ${manifest.pack_id} v${manifest.pack_version}, ${symbols.length} candidates: ` +
    `core ${byStatus.core} (tier 1 ${coreTier1}, tier 2 ${coreTier2}), ` +
    `pruned_zero_hit ${byStatus.pruned_zero_hit}, pruned_out_of_region ${byStatus.pruned_out_of_region}; ` +
    `${manifest.sample_cells.length} sample cell(s), z${manifest.reference_zoom} tile hits; ` +
    `sprites ${spriteIds.size} (tier 1 ${spriteTier1}/${tier1Core.length}, tier 2 ${spriteTier2}/${tier2Core.length}` +
    `${spriteTier2 < tier2Core.length ? " — owed" : ""}); ` +
    `${styleIcons.length} symbol layer(s), ${whitelist.size} converter layer(s).`,
);
