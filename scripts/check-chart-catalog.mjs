/**
 * Chart catalog gate — the catalog-first chart management surface (Phase 13B) and its future-proof
 * reservations.  Nothing here is visible to `tsc` or Vite; these are the drift traps:
 *
 *   1. **Migrations.**  V004 (`chart_archives`) and V005 (`chart_catalog*`) exist as files AND are
 *      registered in `MIGRATIONS` in `db.rs`; the active flag is enforced by a partial unique index;
 *      `kind` carries no closed SQL CHECK (the Rust vocabulary owns the names).
 *   2. **Vocabulary mirror.**  `KNOWN_KINDS` in Rust and `ChartKind` in `src/types.ts` name the same
 *      kinds; the persisted staleness preference (`chart_stale_after_days`) mirrors both ways.
 *   3. **Commands and the guarded door.**  Five catalog commands are registered in `lib.rs`, called
 *      only through `safeInvokeDetailed` in `src/chart.ts`; no direct `invoke` / `fetch` in src.
 *   4. **UI wiring.**  `ChartCatalogModal` composes the approved UI primitives (Modal, Combobox,
 *      Checkbox, RadioGroup, Spinner, Toast), with no inline style or raw colour; `ChartView`
 *      mounts it; `SetupChartsSection` opens it; App passes the threshold; Appearance edits it.
 *   5. **Style slots.**  `CHART_STYLE_SLOTS` names the four reserved anchors and `buildChartStyle`
 *      composes its layers through `CHART_STYLE_SLOT_ORDER`.
 *
 * Run directly: `npm run check:catalog`.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const P = (...parts) => path.join(REPO_ROOT, ...parts);
const read = (file) => fs.readFileSync(P(file), "utf8");

const problems = [];
const fail = (message) => problems.push(message);

/* 1 — migrations and the schema contract ------------------------------------- */

const V004 = "src-tauri/migrations/V004__chart_archives.sql";
const V005 = "src-tauri/migrations/V005__chart_catalog.sql";
for (const file of [V004, V005]) {
  if (!fs.existsSync(P(file))) fail(`${file} is missing`);
}
const dbRs = read("src-tauri/src/db.rs");
for (const needle of [
  'name: "V004__chart_archives.sql"',
  'name: "V005__chart_catalog.sql"',
  'include_str!("../migrations/V004__chart_archives.sql")',
  'include_str!("../migrations/V005__chart_catalog.sql")',
]) {
  if (!dbRs.includes(needle)) {
    fail(`src-tauri/src/db.rs is missing ${needle} (two-place migration change)`);
  }
}
if (fs.existsSync(P(V004))) {
  const sql = read(V004).toUpperCase();
  for (const needle of [
    "CREATE TABLE CHART_ARCHIVES",
    "CATALOG_ISSUED_EPOCH_SECS",
    "INSTALLED_EPOCH_SECS",
    "PAYLOAD_SHA256",
    "IS_ACTIVE",
    "CREATE UNIQUE INDEX CHART_ARCHIVES_ONE_ACTIVE",
    "CREATE UNIQUE INDEX CHART_ARCHIVES_ONE_PER_ENTRY",
    "WHERE IS_ACTIVE = 1",
  ]) {
    if (!sql.includes(needle)) fail(`V004__chart_archives.sql is missing ${needle}`);
  }
  if (/CHECK\s*\(\s*KIND\s+IN/i.test(read(V004))) {
    fail("V004 must not close the kind vocabulary with a SQL CHECK — adding a kind would need a table rebuild");
  }
}
if (fs.existsSync(P(V005))) {
  const sql = read(V005).toUpperCase();
  for (const needle of [
    "CREATE TABLE CHART_CATALOG",
    "CREATE TABLE CHART_CATALOG_ENTRIES",
    "SOURCE_REF",
    "SOURCE_ROOT",
    "CATALOG_ISSUED_EPOCH_SECS",
  ]) {
    if (!sql.includes(needle)) fail(`V005__chart_catalog.sql is missing ${needle}`);
  }
  if (/BYTES\s+INTEGER\s+NOT NULL/i.test(read(V005))) {
    fail("V005.bytes must stay nullable — an unstated size is null, never a fabricated zero");
  }
}

/* 2 — vocabulary + preference mirrors ---------------------------------------- */

const manifestRs = read("src-tauri/src/chart_manifest.rs");
const kindsMatch = /pub const KNOWN_KINDS: \[&str; \d+\] = \[([^\]]+)\];/.exec(manifestRs);
const typesTs = read("src/types.ts");
const tsKindsMatch = /export type ChartKind = ([^;]+);/.exec(typesTs);
if (!kindsMatch) {
  fail("chart_manifest.rs must declare KNOWN_KINDS");
} else if (!tsKindsMatch) {
  fail("src/types.ts must declare the ChartKind union");
} else {
  const rustKinds = [...kindsMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
  const tsKinds = [...tsKindsMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
  if (JSON.stringify(rustKinds) !== JSON.stringify(tsKinds)) {
    fail(`KNOWN_KINDS ${rustKinds.join(",")} and ChartKind ${tsKinds.join(",")} disagree`);
  }
}
for (const needle of [
  "pub const STALE_DAYS_MIN: i64 = 0;",
  "pub const STALE_DAYS_MAX: i64 = 3650;",
  "pub const STALE_DAYS_DEFAULT: i64 = 180;",
  "pub chart_stale_after_days: i64",
  ".clamp(STALE_DAYS_MIN, STALE_DAYS_MAX)",
]) {
  if (!read("src-tauri/src/settings.rs").includes(needle)) {
    fail(`settings.rs is missing ${needle} (staleness preference)`);
  }
}
for (const needle of ["chart_stale_after_days: number;", "chart_stale_after_days: 180,"]) {
  if (!typesTs.includes(needle)) fail(`src/types.ts is missing ${needle}`);
}

/* 3 — commands, guarded door, no network ------------------------------------- */

const COMMANDS = [
  "get_chart_catalog",
  "import_chart_catalog",
  "preview_chart_catalog_install",
  "install_chart_catalog_entries",
  "activate_installed_chart",
];
const libRs = read("src-tauri/src/lib.rs");
const catalogApi = read("src-tauri/src/chart_catalog_api.rs");
const chartTs = read("src/chart.ts");
for (const command of COMMANDS) {
  if (!libRs.includes(`chart_catalog_api::${command}`)) {
    fail(`lib.rs must register ${command}`);
  }
  if (!catalogApi.includes(`pub async fn ${command}`)) {
    fail(`chart_catalog_api.rs must define ${command}`);
  }
  if (!chartTs.includes(`"${command}"`)) {
    fail(`src/chart.ts must call ${command} through the guarded door`);
  }
}
if (!read("src-tauri/Cargo.toml").includes('sha2 = "0.11"')) {
  fail("Cargo.toml must carry the sha2 dependency used for payload verification");
}
for (const file of [
  "src-tauri/src/chart_manifest.rs",
  "src-tauri/src/chart_inventory.rs",
  "src-tauri/src/chart_catalog.rs",
  "src-tauri/src/chart_acquire.rs",
  "src-tauri/src/chart_store.rs",
  "src-tauri/src/chart_catalog_api.rs",
]) {
  const source = read(file);
  if (/reqwest|ureq|TcpStream/.test(source)) {
    fail(`${file} must not open a network connection — v1 installs local payloads only`);
  }
}
if (!manifestRs.includes("remote sources are not enabled in this build")) {
  fail("chart_manifest.rs must refuse the reserved url source with a named reason");
}
const storeRs = read("src-tauri/src/chart_store.rs");
if (/write_durably|pointer_part/.test(storeRs)) {
  fail("chart_store.rs must not write the retired active.json pointer");
}
if (!storeRs.includes("migrate_legacy_pointer")) {
  fail("chart_store.rs must migrate a legacy active.json once");
}
if (!read("src-tauri/src/chart_api.rs").includes("pub(crate) fn composed_status")) {
  fail("chart_api.rs must expose composed_status for the catalog API");
}

const srcFiles = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (/\.(ts|tsx)$/.test(entry.name)) srcFiles.push(full);
  }
})(P("src"));
for (const file of srcFiles) {
  const relative = path.relative(REPO_ROOT, file).replaceAll("\\", "/");
  const text = fs.readFileSync(file, "utf8");
  if (relative !== "src/ipc.ts" && /from "@tauri-apps\/api\/core"/.test(text)) {
    fail(`${relative} must not import @tauri-apps/api/core — the guarded bridge lives in src/ipc.ts`);
  }
  if (/\bfetch\s*\(|XMLHttpRequest/.test(text)) {
    fail(`${relative} must not fetch — the catalog is local`);
  }
}

/* 4 — UI wiring and the approved primitives ---------------------------------- */

const modalTsx = read("src/components/ChartCatalogModal.tsx");
for (const needle of [
  'from "./ui"',
  "Modal",
  "Combobox",
  "Checkbox",
  "RadioGroup",
  "Spinner",
  "Toast",
  "Badge",
  "Button",
  "Card",
  "getChartCatalog",
  "importChartCatalog",
  "previewChartCatalogInstall",
  "installChartCatalogEntries",
  "activateInstalledChart",
  "import { pickFile }",
  "Dry-run summary",
  "Approximate size",
  "Overwrites",
  "Select all shown",
  "In current map view",
  "Stale only",
]) {
  if (!modalTsx.includes(needle)) {
    fail(`ChartCatalogModal.tsx must provide ${needle}`);
  }
}
const modalCode = modalTsx
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/^\s*\/\/.*$/gm, "");
if (/\bstyle=\{\{/.test(modalCode)) {
  fail("ChartCatalogModal.tsx must not use an inline style prop (Rule 7)");
}
if (/(#[0-9a-f]{3,8}\b|rgba?\()/i.test(modalCode)) {
  fail("ChartCatalogModal.tsx must not contain a raw colour literal — tokens only");
}
if (/<progress\b|\bProgress\b/.test(modalCode)) {
  fail("ChartCatalogModal.tsx must not use Progress — an indeterminate Spinner never fabricates a percentage");
}
if (/setInterval|setTimeout/.test(modalCode)) {
  fail("ChartCatalogModal.tsx must not poll — no background cron or auto-updater");
}
const chartView = read("src/components/ChartView.tsx");
if (!chartView.includes("<ChartCatalogModal")) {
  fail("ChartView.tsx must mount ChartCatalogModal");
}
for (const needle of [
  "staleAfterDays={catalogStaleAfterDays}",
  "installed={status.coverage}",
  "captureViewBounds={captureViewBounds}",
  "onOpenCatalog:",
  "activeKind: status.active_kind",
]) {
  if (!chartView.includes(needle)) fail(`ChartView.tsx must pass ${needle}`);
}
const appTsx = read("src/App.tsx");
if (!appTsx.includes("catalogStaleAfterDays={settings.chart_stale_after_days}")) {
  fail("App.tsx must pass the persisted staleness threshold to ChartView");
}
const appearance = read("src/components/settings/AppearancePane.tsx");
for (const needle of ["Catalog staleness (days)", "chart_stale_after_days"]) {
  if (!appearance.includes(needle)) fail(`AppearancePane.tsx must provide ${needle}`);
}

/* 5 — style-slot anchors + catalog layout classes ---------------------------- */

const chartStyle = read("src/chartStyle.ts");
for (const needle of [
  'underlayRaster: "underlay-raster"',
  'chartBase: "chart-base"',
  'overlayRadar: "overlay-radar"',
  'overlayVectors: "overlay-vectors"',
  "CHART_STYLE_SLOT_ORDER",
  "slotLayers[CHART_STYLE_SLOTS.chartBase]",
  "slotLayers[CHART_STYLE_SLOTS.overlayVectors]",
  "for (const slot of CHART_STYLE_SLOT_ORDER)",
]) {
  if (!chartStyle.includes(needle)) {
    fail(`chartStyle.ts must provide the style-slot reservation ${needle}`);
  }
}
const appCss = read("src/App.css");
for (const selector of [
  ".chart-catalog__filters",
  ".chart-catalog__list",
  ".chart-catalog__row",
  ".chart-catalog__title",
]) {
  if (!appCss.includes(selector)) fail(`App.css is missing the ${selector} layout rule`);
}
const catalogCssStart = appCss.indexOf(".chart-catalog__head");
if (catalogCssStart === -1) {
  fail("App.css is missing the chart-catalog section");
} else if (/(#[0-9a-f]{3,8}\b|rgba?\()/i.test(appCss.slice(catalogCssStart))) {
  fail("the chart-catalog layout rules must be token-only — no raw colour literal");
}
if (!read(".cline/rules/ui-standards.md").includes("chart-catalog__*")) {
  fail(".cline/rules/ui-standards.md must list the chart-catalog__* layout classes");
}

/* Report --------------------------------------------------------------------- */

if (problems.length > 0) {
  console.error("Chart catalog FAILED:");
  for (const problem of problems) console.error(`  • ${problem}`);
  process.exit(1);
}

console.log(
  "Chart catalog OK — V004/V005 registered; kinds " +
    (kindsMatch ? [...kindsMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]).join("/") : "?") +
    "; 5 commands via safeInvokeDetailed; no fetch in src; " +
    "ChartCatalogModal uses the approved primitives with Spinner (never Progress); " +
    "style slots underlay-raster → chart-base → overlay-radar → overlay-vectors; " +
    "staleness preference mirrored.",
);



