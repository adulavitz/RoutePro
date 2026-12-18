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

if (problems.length > 0) {
  console.error("Symbol manifest FAILED:");
  for (const problem of problems) console.error(`  • ${problem}`);
  process.exit(1);
}

console.log(
  `Symbol manifest OK — pack ${manifest.pack_id} v${manifest.pack_version}, ${symbols.length} candidates: ` +
    `core ${byStatus.core} (tier 1 ${coreTier1}, tier 2 ${coreTier2}), ` +
    `pruned_zero_hit ${byStatus.pruned_zero_hit}, pruned_out_of_region ${byStatus.pruned_out_of_region}; ` +
    `${manifest.sample_cells.length} sample cell(s), z${manifest.reference_zoom} tile hits.`,
);
