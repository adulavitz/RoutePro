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
const V006 = "src-tauri/migrations/V006__chart_catalog_sources.sql";
for (const file of [V004, V005, V006]) {
  if (!fs.existsSync(P(file))) fail(`${file} is missing`);
}
const dbRs = read("src-tauri/src/db.rs");
for (const needle of [
  'name: "V004__chart_archives.sql"',
  'name: "V005__chart_catalog.sql"',
  'name: "V006__chart_catalog_sources.sql"',
  'include_str!("../migrations/V004__chart_archives.sql")',
  'include_str!("../migrations/V005__chart_catalog.sql")',
  'include_str!("../migrations/V006__chart_catalog_sources.sql")',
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
if (fs.existsSync(P(V006))) {
  const sql = read(V006).toUpperCase();
  for (const needle of [
    "CREATE TABLE CHART_CATALOG_SOURCES",
    "PRIMARY KEY (SOURCE_ID, ENTRY_ID)",
    "SOURCE_REVISION",
    "PAYLOAD_FORM",
    "STATES",
    "ALTER TABLE CHART_ARCHIVES ADD COLUMN SOURCE_REVISION",
    "CREATE TABLE CHART_BUNDLES",
  ]) {
    if (!sql.includes(needle)) fail(`V006__chart_catalog_sources.sql is missing ${needle}`);
  }
  if (/CHECK\s*\(\s*SOURCE_KIND\s+IN/i.test(read(V006))) {
    fail("V006 must not close the source-kind vocabulary with a SQL CHECK — adding an adapter would need a table rebuild");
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
const sourcesMatch = /pub const SOURCE_KINDS: \[&str; \d+\] = \[([^\]]+)\];/.exec(manifestRs);
const tsSourcesMatch = /export type ChartSourceId = ([^;]+);/.exec(typesTs);
if (!sourcesMatch || !tsSourcesMatch) {
  fail("SOURCE_KINDS / ChartSourceId mirror is missing");
} else {
  const rustSources = [...sourcesMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
  const tsSources = [...tsSourcesMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
  if (JSON.stringify(rustSources) !== JSON.stringify(tsSources)) {
    fail(`SOURCE_KINDS ${rustSources.join(",")} and ChartSourceId ${tsSources.join(",")} disagree`);
  }
}
const formsMatch = /pub const PAYLOAD_FORMS: \[&str; \d+\] = \[([^\]]+)\];/.exec(manifestRs);
const tsFormsMatch = /export type ChartPayloadForm = ([^;]+);/.exec(typesTs);
if (!formsMatch || !tsFormsMatch) {
  fail("PAYLOAD_FORMS / ChartPayloadForm mirror is missing");
} else {
  const rustForms = [...formsMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
  const tsForms = [...tsFormsMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
  if (JSON.stringify(rustForms) !== JSON.stringify(tsForms)) {
    fail(`PAYLOAD_FORMS ${rustForms.join(",")} and ChartPayloadForm ${tsForms.join(",")} disagree`);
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
  "refresh_chart_catalog_source",
  "preview_chart_catalog_install",
  "install_chart_catalog_entries",
  "cancel_chart_install",
  "convert_chart_bundles",
  "cancel_chart_conversion",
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
  "src-tauri/src/chart_source.rs",
  "src-tauri/src/chart_source_noaa.rs",
]) {
  const source = read(file);
  if (/reqwest|ureq|TcpStream|std::net/.test(source)) {
    fail(`${file} must not open a network connection — the HTTP client lives only in chart_download.rs`);
  }
}
const downloadRs = read("src-tauri/src/chart_download.rs");
for (const needle of [
  "enforce_noaa_url",
  "noaa_host_allowed",
  "fetch_text_capped",
  "Policy::limited",
  "download_to_file",
  "ChartJobs",
  "CancelFlag",
  "bytes_downloaded",
  "total_bytes",
  "bytes_remaining",
  "eta_seconds",
  "EtaState",
  "DownloadFailure::Cancelled",
]) {
  if (!downloadRs.includes(needle)) {
    fail(`chart_download.rs must provide ${needle}`);
  }
}
if (!read("src-tauri/Cargo.toml").includes('zip = { version =')) {
  fail("Cargo.toml must carry the zip crate used for safe NOAA bundle extraction");
}
if (!read("src-tauri/src/chart_catalog_api.rs").includes('CHART_DOWNLOAD_EVENT: &str = "chart:download-progress"')) {
  fail("chart_catalog_api.rs must declare CHART_DOWNLOAD_EVENT");
}
const noaaRs = read("src-tauri/src/chart_source_noaa.rs");
for (const needle of [
  "https://charts.noaa.gov/ENCs/ENCProdCat.xml",
  "pub fn parse_catalog",
  "MAX_CATALOG_BYTES",
  "validate_noaa_cell_url",
]) {
  if (!noaaRs.includes(needle)) fail(`chart_source_noaa.rs must provide ${needle}`);
}
const noaaFiles = fs
  .readdirSync(P("src-tauri/src"))
  .filter((name) => /^chart.*\.rs$/.test(name));
for (const name of noaaFiles) {
  const source = read(`src-tauri/src/${name}`);
  if (name !== "chart_convert.rs" && /std::process::Command|Command::new/.test(source)) {
    fail(`src-tauri/src/${name} must not spawn a process - only chart_convert.rs may run the pipeline converter`);
  }
  if (name !== "chart_download.rs" && /reqwest/.test(source)) {
    fail(`src-tauri/src/${name} must not use reqwest - only chart_download.rs may`);
  }
}

const convertRunner = read("src-tauri/src/chart_convert.rs");
for (const needle of [
  'pub const CHART_CONVERSION_EVENT: &str = "chart:conversion-progress"',
  "pub fn conversion_args",
  "pub fn build_conversion_command",
  "pub fn run_conversion",
  "pub fn verify_converted",
  "chart_acquire::resolve_converted_archive",
  '"--entry-id"',
  '"--revision"',
  '"--bundle"',
  "job_id",
  "CancelFlag",
  "exit_code",
  "receipt_ok",
]) {
  if (!convertRunner.includes(needle)) {
    fail(`chart_convert.rs must provide ${needle}`);
  }
}
if (/Command::new\(\s*"(cmd|powershell|sh|bash)"|["']\/C["']|-Command/.test(convertRunner)) {
  fail("chart_convert.rs must run the converter with explicit argv - never a shell");
}
const convertModalTsx = read("src/components/ChartConversionModal.tsx");
for (const needle of [
  'from "./ui"',
  "Modal",
  "Progress",
  "Spinner",
  "Toast",
  "convertChartBundles",
  "cancelChartConversion",
  "onChartConversionProgress",
  "progress.job_id !== jobRef.current",
  "Install converted",
  "disabled={!canInstall}",
  "onConverted",
  "onInstalled",
  "dismissible={runningJob === null && !installing}",
]) {
  if (!convertModalTsx.includes(needle)) {
    fail(`ChartConversionModal.tsx must provide ${needle}`);
  }
}
const convertModalCode = convertModalTsx
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/^\s*\/\/.*$/gm, "");
if (/\bstyle=\{\{/.test(convertModalCode)) {
  fail("ChartConversionModal.tsx must not use an inline style prop (Rule 7)");
}
if (/(#[0-9a-f]{3,8}\b|rgba?\()/i.test(convertModalCode)) {
  fail("ChartConversionModal.tsx must not contain a raw colour literal - tokens only");
}
if (/setInterval|setTimeout/.test(convertModalCode)) {
  fail("ChartConversionModal.tsx must not poll - the backend streams the log");
}
const conf = JSON.parse(read("src-tauri/tauri.conf.json"));
const csp = String(conf.app?.security?.csp ?? "");
if (!csp.includes("connect-src ipc: http://ipc.localhost")) {
  fail("tauri.conf.json CSP must keep connect-src ipc: http://ipc.localhost");
}
if (csp.includes("charts.noaa.gov") || /connect-src[^;]*https:/.test(csp)) {
  fail("tauri.conf.json CSP must not open an https origin — all network lives in Rust chart_download.rs");
}
const sourceRs = read("src-tauri/src/chart_source.rs");
if (!sourceRs.includes("remote sources are not enabled in this build")) {
  fail("chart_source.rs must refuse the reserved url source with a named reason");
}
for (const needle of ["ChartSourceAdapter", "SOURCE_ADAPTERS", "source_support", "NOAA_ENC_HOSTS"]) {
  if (!sourceRs.includes(needle)) fail(`chart_source.rs must provide ${needle}`);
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
  "Progress",
  "Toast",
  "Badge",
  "Button",
  "Card",
  "getChartCatalog",
  "importChartCatalog",
  "refreshChartCatalogSource",
  "previewChartCatalogInstall",
  "installChartCatalogEntries",
  "cancelChartInstall",
  "onChartDownloadProgress",
  "activateInstalledChart",
  "import { pickFile }",
  "Dry-run summary",
  "Approximate size",
  "Overwrites",
  "Downloads",
  "Conversion pending",
  "bytes_downloaded",
  "bytes_remaining",
  "eta_seconds",
  "formatEtaSeconds",
  "chart-catalog__progress",
  "dismissible={runningJob === null}",
  "Select all shown",
  "In current map view",
  "Stale only",
  "Clear all",
  "label=\"State\"",
  "label=\"Source\"",
  "label=\"Kind\"",
  "Check {source.display_name} catalog…",
  ".filter((source) => source.refreshable)",
  "sourceSummary(source)",
  "Nothing installed",
  "onArchivesChanged",
  "ChartConversionModal",
  "Convert downloaded bundle",
  "inert={conversionOpen}",
  "autoConvert",
  "onInstalled={conversionInstalled}",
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
if (/setInterval|setTimeout/.test(modalCode)) {
  fail("ChartCatalogModal.tsx must not poll — no background cron or auto-updater");
}
if (!/total\s*!==\s*null\s*&&\s*total\s*>\s*0/.test(modalCode)) {
  fail("ChartCatalogModal.tsx must bind Progress to a measured total_bytes guard");
}
if (!/sample\.phase === "download" && total !== null && total > 0 \?/.test(modalCode)) {
  fail("ChartCatalogModal.tsx must render Progress only inside the measured download branch");
}
const catalogRs = read("src-tauri/src/chart_catalog.rs");
for (const needle of ["download_count", "conversion_pending", "overwrite", "reason: String", "SOURCE_ADAPTERS", "registered_sources"]) {
  if (!catalogRs.includes(needle)) fail(`chart_catalog.rs must provide ${needle}`);
}
for (const file of ["src-tauri/src/chart_catalog.rs", "src/components/ChartCatalogModal.tsx", "src/types.ts"]) {
  if (read(file).includes("already_installed")) {
    fail(`${file} still references the retired already_installed skip`);
  }
}
const convertRs = read("scripts/chart-pipeline/convert-enc.mjs");
for (const needle of ["--receipt-out", "--entry-id", "--revision", "--bundle", "archive_sha256", "schema_version: 1"]) {
  if (!convertRs.includes(needle)) fail(`convert-enc.mjs must provide ${needle}`);
}
if (!read("scripts/chart-pipeline/tools.mjs").includes("export function findCellFileIn")) {
  fail("tools.mjs must provide findCellFileIn for --bundle");
}
const chartView = read("src/components/ChartView.tsx");
if (!chartView.includes("<ChartCatalogModal")) {
  fail("ChartView.tsx must mount ChartCatalogModal");
}
for (const needle of [
  "staleAfterDays={catalogStaleAfterDays}",
  "installed={status.coverage}",
  "captureViewBounds={captureViewBounds}",
  "onArchivesChanged={syncChartStatus}",
  "onOpenCatalog:",
  "activeKind: status.active_kind",
]) {
  if (!chartView.includes(needle)) fail(`ChartView.tsx must pass ${needle}`);
}
for (const needle of [
  'from "../chartViewSwitch"',
  "pickChartForView(",
  'map.on("moveend", schedule)',
  'map.on("zoomend", schedule)',
  "autoSwitchTargetRef",
  "programmaticMoveRef",
]) {
  if (!chartView.includes(needle)) {
    fail(`ChartView.tsx must keep the viewport-driven chart auto-switch (${needle})`);
  }
}
const uiCss = read("src/components/ui/ui.css");
const comboboxListStart = uiCss.indexOf(".ui-combobox__list");
if (comboboxListStart === -1) {
  fail("ui.css is missing .ui-combobox__list");
} else {
  const comboboxListBlock = uiCss
    .slice(comboboxListStart, uiCss.indexOf("}", comboboxListStart) + 1)
    .replace(/\/\*[\s\S]*?\*\//g, "");
  if (!comboboxListBlock.includes("background: var(--surface-raised)")) {
    fail(".ui-combobox__list must use the opaque elevated surface token (--surface-raised)");
  }
  if (comboboxListBlock.includes("--surface-overlay")) {
    fail(".ui-combobox__list must not use the translucent --surface-overlay scrim as its surface");
  }
}
const comboboxTsx = read("src/components/ui/Combobox.tsx");
for (const needle of [
  "suppressOpenRef",
  "function openList()",
  "onMouseEnter={() => setActiveIndex(index)}",
  'input.focus({ preventScroll: true })',
]) {
  if (!comboboxTsx.includes(needle)) fail(`Combobox.tsx must provide ${needle}`);
}
const appTsx = read("src/App.tsx");
if (!appTsx.includes("catalogStaleAfterDays={settings.chart_stale_after_days}")) {
  fail("App.tsx must pass the persisted staleness threshold to ChartView");
}
const appearance = read("src/components/settings/AppearancePane.tsx");
for (const needle of ["Catalog staleness (days)", "chart_stale_after_days"]) {
  if (!appearance.includes(needle)) fail(`AppearancePane.tsx must provide ${needle}`);
}
for (const needle of ["chart_conversion_auto", "Convert downloaded bundles automatically"]) {
  if (!appearance.includes(needle)) fail(`AppearancePane.tsx must provide ${needle}`);
}
if (!appTsx.includes("autoConvert={settings.chart_conversion_auto}")) {
  fail("App.tsx must pass the persisted conversion preference to ChartView");
}
if (!chartView.includes("autoConvert={autoConvert}")) {
  fail("ChartView.tsx must pass autoConvert to ChartCatalogModal");
}
for (const needle of [
  "pub chart_conversion_auto: bool",
  "chart_conversion_auto: false",
]) {
  if (!read("src-tauri/src/settings.rs").includes(needle)) {
    fail(`settings.rs is missing ${needle} (conversion preference)`);
  }
}
for (const needle of [
  "chart_conversion_auto: boolean;",
  "chart_conversion_auto: false,",
  "export interface ChartConversionProgress",
  "export interface ChartConversionOutcome",
]) {
  if (!typesTs.includes(needle)) fail(`src/types.ts is missing ${needle}`);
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
  ".chart-conversion__log",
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
  "Chart catalog OK — V004/V005/V006 registered; kinds " +
    (kindsMatch ? [...kindsMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]).join("/") : "?") +
    `; ${COMMANDS.length} commands via safeInvokeDetailed (refresh + cancel + progress + conversion events); no fetch in src; ` +
    "reqwest only in chart_download.rs; only chart_convert.rs spawns the pipeline converter with explicit argv; " +
    "CSP unchanged; " +
    "ChartCatalogModal binds Progress to measured total_bytes and never polls; " +
    "ChartConversionModal streams the log and gates Install converted on a verified outcome; " +
    "style slots underlay-raster → chart-base → overlay-radar → overlay-vectors; " +
    "staleness + conversion preferences mirrored.",
);



