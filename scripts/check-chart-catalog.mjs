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
 *      mounts it; `SetupChartsSection` opens it; App passes the threshold; the drawer's Charts
 *      section edits the staleness threshold and the automatic-conversion switch, the drawer's
 *      Display section the zoom-buttons switch (the Appearance pane keeps no chart control).
 *   5. **Style slots.**  `CHART_STYLE_SLOTS` names the four reserved anchors and `buildChartStyle`
 *      composes its layers through `CHART_STYLE_SLOT_ORDER`.
 *
 * Run directly: `npm run check:catalog`.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  PIPELINE_CONVERT_DONE,
  PIPELINE_INSTALL_DONE,
  PIPELINE_STALL_IDLE_SECS,
  activePipelineCue,
  formatElapsedSeconds,
  PIPELINE_FLUSH_SCOPES,
  PIPELINE_HARD_TIMEOUT_SECS,
  PIPELINE_QUIET_TIMEOUT_SECS,
  currentCellProgress,
  pipelineBatchIds,
  pipelineBatchProgress,
  pipelineBatchSummary,
  pipelineBatchVerb,
  pipelineDownloadDone,
  pipelineFlushErrorLines,
  pipelineFlushSummary,
  pipelinePhaseLabel,
  planPipelineStages,
  uniqueEntryIds,
  withoutEntryIds,
} from "../src/chartPipeline.ts";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const P = (...parts) => path.join(REPO_ROOT, ...parts);
const read = (file) => fs.readFileSync(P(file), "utf8");

const problems = [];
const fail = (message) => problems.push(message);
let pipelineChecks = 0;
const expectPipeline = (condition, message) => {
  pipelineChecks += 1;
  if (!condition) fail(message);
};

/* 1 — migrations and the schema contract ------------------------------------- */

const V004 = "src-tauri/migrations/V004__chart_archives.sql";
const V005 = "src-tauri/migrations/V005__chart_catalog.sql";
const V006 = "src-tauri/migrations/V006__chart_catalog_sources.sql";
const V007 = "src-tauri/migrations/V007__chart_conversion_failures.sql";
const V008 = "src-tauri/migrations/V008__chart_conversion_holding_pen.sql";
const V009 = "src-tauri/migrations/V009__chart_store_band.sql";
for (const file of [V004, V005, V006, V007, V008, V009]) {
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
  'name: "V007__chart_conversion_failures.sql"',
  'include_str!("../migrations/V007__chart_conversion_failures.sql")',
  'name: "V008__chart_conversion_holding_pen.sql"',
  'include_str!("../migrations/V008__chart_conversion_holding_pen.sql")',
  'name: "V009__chart_store_band.sql"',
  'include_str!("../migrations/V009__chart_store_band.sql")',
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
if (fs.existsSync(P(V009))) {
  const sql = read(V009).toUpperCase();
  for (const needle of [
    "ALTER TABLE CHART_ARCHIVES ADD COLUMN BAND",
    "NOT NULL DEFAULT ''",
  ]) {
    if (!sql.includes(needle)) fail(`V009__chart_store_band.sql is missing ${needle}`);
  }
  if (/CHECK\s*\(\s*BAND\s+IN/i.test(read(V009))) {
    fail("V009 must not close the band vocabulary with a SQL CHECK — chart_band owns it");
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
// The installable set: the chart archive and the two specialty overlay kinds install through the
// ordinary catalog flow; the display tiers stay catalog-only (refused at install with the kind
// named).  `OVERLAY_KINDS` / `is_overlay_kind` is what keeps an installed overlay out of the
// active-chart slot in the store (commit never activates one, activate refuses one).
const installableMatch = /pub const INSTALLABLE_KINDS: \[&str; \d+\] = \[([^\]]+)\];/.exec(manifestRs);
if (!installableMatch) {
  fail("chart_manifest.rs must declare INSTALLABLE_KINDS");
} else {
  const installable = [...installableMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
  if (JSON.stringify(installable) !== JSON.stringify(["boem-blocks", "s57-pmtiles", "usace-survey"])) {
    fail(
      `INSTALLABLE_KINDS must be the chart archive plus the two overlay kinds (got ${installable.join(",")})`,
    );
  }
}
for (const needle of [
  'pub const OVERLAY_KINDS: [&str; 2] = ["boem-blocks", "usace-survey"]',
  "pub fn is_overlay_kind(kind: &str) -> bool",
]) {
  if (!manifestRs.includes(needle)) {
    fail(`chart_manifest.rs must mark the overlay kinds (${needle})`);
  }
}
// The chart role: one Rust derivation from the kind (`CHART_ROLES` / `chart_role_for`), published on
// the coverage row and the active status — the field every guard reads instead of a kind or an id.
for (const needle of [
  'pub const CHART_ROLES: [&str; 2] = ["navigation", "overlay"]',
  "pub fn chart_role_for(kind: &str) -> &'static str",
  "fn the_chart_role_is_derived_from_the_kind_alone()",
]) {
  if (!manifestRs.includes(needle)) {
    fail(`chart_manifest.rs must derive the chart role from the kind (${needle})`);
  }
}
const catalogStoreRs = read("src-tauri/src/chart_store.rs");
for (const needle of [
  "let activated = !overlay && (force_active || previous_was_active || active_now.is_none());",
  "if chart_manifest::is_overlay_kind(&row.kind) {",
]) {
  if (!catalogStoreRs.includes(needle)) {
    fail(`chart_store.rs must keep an overlay archive out of the active-chart slot (${needle})`);
  }
}
if (!/fn an_overlay_archive_installs_from_the_catalog_and_is_never_the_active_chart/.test(catalogStoreRs)) {
  fail("chart_store.rs must carry the overlay-install store test");
}
// The picked-file path (`activate_external`) classifies the archive before it may become the
// active chart: an overlay archive is refused with the specialty-drop-zone sentence and zero
// writes — it never becomes a navigation chart.
for (const needle of [
  "pub role: String,",
  "pub active_role: Option<String>,",
  "role: chart_manifest::chart_role_for(&row.kind).to_string(),",
  "if let Ok(classification) = crate::chart_specialty::classify_overlay_kind(",
  "install it through the Chart catalog… specialty drop zone",
  "fn a_picked_specialty_overlay_archive_is_refused_without_writing_anything()",
]) {
  if (!catalogStoreRs.includes(needle)) {
    fail(`chart_store.rs must publish the chart role and refuse a picked overlay archive (${needle})`);
  }
}
if (!read("src-tauri/src/chart_specialty.rs").includes("pub(crate) fn metadata_text(")) {
  fail("chart_specialty.rs must share its metadata reader with the store's picked-file classification");
}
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
  "flush_chart_pipeline",
  "bisect_chart_conversion",
  "release_chart_conversion_hold",
  "activate_installed_chart",
  "sniff_specialty_archive",
  "ingest_specialty_archive",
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

/* 3c — specialty overlay ingest (BOEM / USACE): sniff, stage, verify, commit ------------- */

// One staged ingest path for baked specialty overlay archives: classify by the archive's own
// vector layers (and an explicit overlay_kind), stage under .staging/convert-specialty-* (the
// prefix the existing pipeline flush claims), verify the staged copy with ChartArchive::open, and
// commit an INACTIVE overlay row through the store (is_active never touched).  No SQL, no network,
// no migration — the kind vocabulary and the direct-install convention already exist.
const specialtyRs = read("src-tauri/src/chart_specialty.rs");
for (const needle of [
  'pub fn classify_overlay_kind(',
  'pub fn sniff_specialty(',
  'pub fn ingest_specialty(',
  'pub fn validate_receipt(',
  'pub fn receipt_path(',
  'pub struct SpecialtySniff',
  'pub struct SpecialtyIngestOutcome',
  'pub struct SpecialtyReceipt',
  'pub const SPECIALTY_STAGING_PREFIX: &str = "convert-specialty-";',
  'pub const SPECIALTY_RECEIPTS_DIR: &str = "specialty";',
  'pub const RECEIPT_SCHEMA_VERSION: i64 = 1;',
  'pub const OVERLAY_SOURCE_LAYERS: [(&str, &str); 2] = [',
  '"bake-required"',
  '"kind-mismatch"',
  '"ambiguous"',
  '"unrecognised"',
  'chart_acquire::stage_copy(',
  'ChartArchive::open(&staged)',
  'chart::read_metadata(',
  'store.commit_specialty(',
  'activated: false',
  '"already-installed"',
  'source_sha256',
  'output_sha256',
]) {
  if (!specialtyRs.includes(needle)) {
    fail(`chart_specialty.rs must provide the staged overlay ingest (${needle})`);
  }
}
if (/rusqlite|SELECT |INSERT |UPDATE |DELETE FROM/.test(specialtyRs)) {
  fail("chart_specialty.rs must carry no SQL — the store and inventory own every statement (Rule 11)");
}
// The overlay source-layer contract is one list mirrored in TS: the adapter's sourceLayer names.
const overlaysTs = read("src/chartOverlays.ts");
const pipelineModalSource = read("src/components/ChartPipelineModal.tsx");
for (const [kind, layer] of [
  ["boem-blocks", "boem_blocks"],
  ["usace-survey", "usace_survey"],
]) {
  if (!specialtyRs.includes(`("${kind}", "${layer}")`)) {
    fail(`chart_specialty.rs OVERLAY_SOURCE_LAYERS must map ${kind} → ${layer}`);
  }
  if (!overlaysTs.includes(`kind: "${kind}"`) || !overlaysTs.includes(`sourceLayer: "${layer}"`)) {
    fail(`chartOverlays.ts must declare kind ${kind} with sourceLayer ${layer}`);
  }
}
// The store commit: overlay-only, single-flight, inactive, same-kind supersede, file retirement.
const storeForSpecialty = read("src-tauri/src/chart_store.rs");
for (const needle of [
  "pub fn commit_specialty(&self, staged: StagedSpecialty)",
  "pub struct StagedSpecialty",
  "pub struct CommittedSpecialty",
  "chart_manifest::is_overlay_kind(&staged.kind)",
  "is_active: false,",
  "chart_inventory::delete_archive_tx(tx, &previous.archive_id)",
  "self.retire_file(&previous.file_name);",
]) {
  if (!storeForSpecialty.includes(needle)) {
    fail(`chart_store.rs commit_specialty must keep an overlay row inactive and supersede its kind (${needle})`);
  }
}
if (!libRs.includes("mod chart_specialty;")) {
  fail("lib.rs must declare the chart_specialty module");
}
for (const testName of [
  "classification_reads_the_vector_layers_and_honours_the_explicit_choice",
  "the_sniffer_refuses_unbaked_and_unrelated_sources_without_writing",
  "ingesting_a_baked_overlay_archive_installs_it_inactive_with_a_receipt",
  "ingesting_the_same_archive_again_answers_already_installed_without_writing",
  "a_new_regional_archive_replaces_the_previous_one_of_the_same_kind",
]) {
  if (!specialtyRs.includes(`fn ${testName}(`)) {
    fail(`chart_specialty.rs must keep its ${testName} test`);
  }
}
// The panel: a drop zone + picker in the existing pipeline dialog — no second installer UI, no
// raw bridge, no file access, no inline style, no polling; approved primitives only.
const specialtyPanel = read("src/components/SpecialtyIngestPanel.tsx");
for (const needle of [
  "useFileDropZone(",
  "pickFile(",
  "sniffSpecialtyArchive(",
  "ingestSpecialtyArchive(",
  "from \"./ui\"",
  "<Combobox",
  "<Spinner",
  "<Toast",
  "<Card",
  "<Button",
  "disabled={disabled || busy !== null}",
  "Unrecognized file type",
  "onInstalled",
  "seed?: SpecialtyIngestSeed | null",
  "SpecialtyIngestSeed",
  "normalizeKindChoice(",
  "seededPathRef",
]) {
  if (!specialtyPanel.includes(needle)) {
    fail(`SpecialtyIngestPanel.tsx must provide the specialty drop / picker flow (${needle})`);
  }
}
for (const forbidden of [
  "invoke(",
  "listen(",
  "@tauri-apps",
  "dangerouslySetInnerHTML",
  "style={{",
  "setInterval(",
  "setTimeout(",
  "readFile",
  "writeFile",
]) {
  if (forbidden === "invoke(" && specialtyPanel.includes("safeInvokeDetailed")) continue;
  if (specialtyPanel.includes(forbidden)) {
    fail(`SpecialtyIngestPanel.tsx must not use ${forbidden} — the bridge is src/ipc.ts, file work is Rust`);
  }
}
if (/#[0-9a-fA-F]{3,8}/.test(specialtyPanel.replace(/<!--[\s\S]*?-->/g, ""))) {
  fail("SpecialtyIngestPanel.tsx must not contain a raw colour literal - tokens only (Rule 7)");
}
// The drop channel is one hook (src/fileDrop.ts): the webview-wide OS event narrowed to the
// caller's rectangle (`getBoundingClientRect`, devicePixelRatio-scaled), never re-implemented per
// component — both the catalog modal's drop zone and the specialty panel use it.
const fileDropTs = read("src/fileDrop.ts");
for (const needle of [
  "export function useFileDropZone(",
  "safeDragDrop(",
  "getBoundingClientRect()",
  "window.devicePixelRatio",
  "event.paths.find(",
  "live.current.onBlocked?.()",
  "unlisten?.()",
]) {
  if (!fileDropTs.includes(needle)) {
    fail(`src/fileDrop.ts must provide the rect-gated drop hook (${needle})`);
  }
}
if (/@tauri-apps|\binvoke\(/.test(fileDropTs)) {
  fail("src/fileDrop.ts must reach the bridge through src/ipc.ts only (Rule 2)");
}
if (!specialtyPanel.includes("useFileDropZone(")) {
  fail("SpecialtyIngestPanel.tsx must take its drop zone from useFileDropZone");
}
if (!pipelineModalSource.includes("SpecialtyIngestPanel")) {
  fail("ChartPipelineModal.tsx must mount SpecialtyIngestPanel inside the pipeline dialog");
}
if (!pipelineModalSource.includes("disabled={working}")) {
  fail("ChartPipelineModal.tsx must disable the specialty panel while a pipeline stage is working");
}
for (const needle of ["seed={specialtySeed}", "onLog={append}", "onInstalled={onInstalled}"]) {
  if (!pipelineModalSource.includes(needle)) {
    fail(
      `ChartPipelineModal.tsx must hand the specialty panel the seed, the rolling log and onInstalled (${needle})`,
    );
  }
}
// Specialty mode: the catalog modal's drop zone opens this dialog for ONE overlay file, so the
// Download → Convert → Install machine must not start for it and the stage chrome stays hidden.
for (const needle of [
  "specialtySeed?: SpecialtyIngestSeed | null;",
  "const specialty = specialtySeed !== null;",
  "if (specialty) return undefined;",
  "if (!open || !autoConvert || specialty) return;",
  'const working = !specialty && phase === "working";',
  "const SPECIALTY_HINT =",
  'title={specialty ? "Chart pipeline — specialty overlay" : "Chart pipeline"}',
  "specialty ? null : (",
  "{specialty ? SPECIALTY_HINT : stageHint}",
]) {
  if (!pipelineModalSource.includes(needle)) {
    fail(`ChartPipelineModal.tsx specialty mode must keep the ENC stage machine idle (${needle})`);
  }
}

// The catalog modal is the entry point: a compact drop zone near the top opens the pipeline dialog
// in specialty mode with the dropped/picked path — no ENC entry selection, no plan, no second
// installer UI.
const catalogModalSource = read("src/components/ChartCatalogModal.tsx");
for (const needle of [
  "useFileDropZone(",
  "function openSpecialtyPipeline(path: string): void {",
  "setPipelineEntries([]);",
  "setPipelineSeed({ path, kind: null });",
  "setPipelineOpen(true);",
  "async function pickSpecialtyArchive(): Promise<void> {",
  'extensions: ["pmtiles"]',
  "setPipelineSeed(null);",
  "specialtySeed={pipelineSeed}",
  "Choose overlay archive…",
  "Specialty overlay archives (BOEM / USACE) - DROP ZONE",
  "ref={specialtyZoneRef}",
  "enabled: !busy && !pipelineOpen,",
  "onDrop: (path) => openSpecialtyPipeline(path),",
]) {
  if (!catalogModalSource.includes(needle)) {
    fail(`ChartCatalogModal.tsx must surface the specialty drop zone entry point (${needle})`);
  }
}
if (!/setPipelineSeed\(null\);[\s\S]*?refresh\(\);/.test(catalogModalSource)) {
  fail("ChartCatalogModal.tsx closePipeline must clear the specialty seed and refresh the catalog");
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
  "src-tauri/src/chart_openwaters.rs",
  "src-tauri/src/chart_specialty.rs",
]) {
  const source = read(file);
  if (/reqwest|ureq|TcpStream|std::net/.test(source)) {
    fail(`${file} must not open a network connection — the HTTP client lives only in chart_download.rs`);
  }
}
const openwatersRs = read("src-tauri/src/chart_openwaters.rs");
for (const needle of [
  '"https://tiles.openwaters.io/charts/catalog.json"',
  'pub const OPENWATERS_SOURCE_ID: &str = "openwaters-enc"',
  "pub fn parse_catalog",
  "pub fn validate_cell_url",
  "pub fn payload_rel_path",
  "sources/openwaters/",
  "pub fn fetch_catalog",
]) {
  if (!openwatersRs.includes(needle)) {
    fail(`chart_openwaters.rs must provide ${needle}`);
  }
}
const bandRs = read("src-tauri/src/chart_band.rs");
for (const needle of [
  "pub const BAND_POLICY",
  "pub fn normalise_band",
  "pub fn effective_min_zoom",
  "pub fn priority_for",
  "if header_min != 0 {",
  '"harbor" => "harbour"',
]) {
  if (!bandRs.includes(needle)) fail(`chart_band.rs must provide ${needle}`);
}
const storeRsBand = read("src-tauri/src/chart_store.rs");
for (const needle of [
  '"openwaters-enc" => {',
  "chart_band::effective_min_zoom(",
  "chart_band::priority_for(&band)",
  'pub band: String,',
  "pub band_priority: Option<u8>,",
]) {
  if (!storeRsBand.includes(needle)) fail(`chart_store.rs must provide ${needle} (V009 band)`);
}
for (const needle of [
  "band: string;",
  "band_priority: number | null;",
  'export type ChartSourceId = "local-file" | "noaa-enc" | "openwaters-enc" | "url";',
]) {
  if (!typesTs.includes(needle)) fail(`src/types.ts is missing ${needle} (band mirror)`);
}
// The inventory row's title is the display title: a pre-baked archive names itself "chartplotter",
// so the status record and the activate commands must report the catalog title stored at install.
for (const needle of [
  "fn display_title(row_title: &str, info: &ChartArchiveInfo) -> String",
  "info.title = display_title(&row.title, &info);",
]) {
  if (!storeRsBand.includes(needle)) {
    fail(`chart_store.rs must provide ${needle} (inventory display title)`);
  }
}
// Conversion is only ever required for an S-57 exchange-set zip: a remote entry that already
// delivers a finished .pmtiles (the OpenWaters catalog) installs directly and must never be
// reported as conversion-pending.
const catalogRsBand = read("src-tauri/src/chart_catalog.rs");
for (const needle of [
  'if !is_remote || entry.payload_form != "s57-enc-zip" {',
  'let conversion_required = entry.payload_form == "s57-enc-zip";',
]) {
  if (!catalogRsBand.includes(needle)) {
    fail(`chart_catalog.rs must provide ${needle} (conversion only for S-57 bundles)`);
  }
}
const downloadRsBand = read("src-tauri/src/chart_download.rs");
for (const needle of [
  "const BODY_READ_LIMIT_BYTES: u64 =",
  "fn read_error_body(response: reqwest::blocking::Response) -> String",
]) {
  if (!downloadRsBand.includes(needle)) {
    fail(`chart_download.rs must provide ${needle} (bounded error body read)`);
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
  "STALL_IDLE",
  "HEARTBEAT_INTERVAL",
  "CONVERSION_TIMEOUT_ENV",
  "CONVERSION_QUIET_ENV",
  "CONVERSION_MIN_GROWTH_ENV",
  "QUIET_TIMEOUT_DEFAULT",
  "HARD_TIMEOUT_DEFAULT",
  "MIN_GROWTH_DEFAULT",
  "parse_min_growth_bytes",
  "quiet_clause",
  "growth_bytes",
  "min_growth_bytes",
  "WatchdogBudget",
  "ConversionOptions",
  "TimeoutBound",
  "watchdog_action",
  "parse_timeout_override",
  "staging_size",
  "run_conversion_with",
  "staging_bytes",
  "ms_since_growth",
  "quiet_timeout_secs",
  "hard_timeout_secs",
  '"timed_out"',
  "fn watchdog_bounds_fire_on_growth_and_hard_ceiling_only_at_their_boundaries",
  "fn watchdog_bounds_parse_strictly_with_defaults_and_zero_disables",
  "fn staging_growth_resets_the_quiet_clock_only_at_the_floor",
  "fn staging_size_walks_nested_scratch_files_and_ignores_links",
  "fn timeout_terminates_the_child_tree_sweeps_staging_and_reports_timed_out",
  "fn timed_out_events_carry_the_staging_and_bound_fields",
  "fn a_probe_run_verifies_the_staged_pair_without_touching_the_converted_inbox",
  "cleanup_job_staging",
  "terminate_child",
  "taskkill",
  "elapsed_secs",
  "idle_secs",
  '"heartbeat"',
  '"stall"',
  '"timeout"',
]) {
  if (!convertRunner.includes(needle)) {
    fail(`chart_convert.rs must provide ${needle}`);
  }
}
if (/Command::new\(\s*"(cmd|powershell|sh|bash)"|["']\/C["']|-Command/.test(convertRunner)) {
  fail("chart_convert.rs must run the converter with explicit argv - never a shell");
}
/* 3b — the in-app pipeline flush: two managed trees, never an installed chart ----------- */

const pipelineFlushRs = read("src-tauri/src/chart_pipeline.rs");
for (const needle of [
  "pub fn flush_pipeline(",
  "pub struct ChartPipelineFlush",
  "pub fn validate_flush_request(",
  "pub fn ensure_strictly_under(",
  "pub fn guarded_staging_dir(",
  "pub fn guarded_bundle_dir(",
  'FLUSH_QUEUE_AND_STAGING: &str = "queue_and_staging"',
  'FLUSH_SOURCE_BUNDLES: &str = "source_bundles"',
  'FLUSH_FULL_RESET: &str = "full_reset"',
  "pub cancelled_jobs: usize",
  "pub removed_dirs: usize",
  "pub removed_files: usize",
  "pub bytes_reclaimed: u64",
  "pub skipped_installed: usize",
  "pub errors: Vec<String>",
  "jobs.cancel_all()",
  "fn is_installed_archive_name",
  "pub fn purge_eligible(",
  "pub fn purge_eligible_install(",
  "pub fn bisect_plan(",
  "pub fn bisect_advance(",
  "pub fn run_bisect",
  "pub fn bisect_verdict(",
  "pub fn stage_bisect_bundle(",
  "BisectState",
  "UnconvertibleBase",
  "BadUpdate",
  "MAX_BISECT_STEPS",
  "BISECT_STATE_UNCONVERTIBLE_BASE",
  "BISECT_STATE_BAD_UPDATE",
  "BISECT_STATE_WATCHDOG_TIMEOUT",
  "pub fn watchdog_verdict",
  "holding_pen",
  "ChartBisectResult",
  "fn a_watchdog_timeout_or_a_hanging_base_parks_the_cell_in_the_plan_b_holding_pen",
  "fn purge_eligible_unions_failed_timed_out_and_cancelled_and_excludes_converted",
  "fn cancelled_and_timed_out_entries_are_purge_eligible_while_installed_charts_survive",
  "fn bisect_plan_is_the_base_plus_each_update_prefix_capped",
  "fn bisect_transitions_pinpoint_a_bad_update_and_mark_a_hanging_base",
  "fn bisect_runs_until_a_terminal_state_and_caps_the_probe_count",
  "fn stage_bisect_bundle_copies_only_the_named_files_into_the_probe",
  "fn sweep_conversion_staging",
  "fn queue_and_staging_flush_cancels_active_jobs_and_sweeps_only_convert_scratch",
  "fn source_bundle_purge_is_scoped_to_the_named_entries_and_keeps_installed_charts",
  "fn path_guards_refuse_escapes_other_trees_and_installed_targets",
  "fn full_reset_is_guarded_and_preserves_every_installed_chart",
]) {
  if (!pipelineFlushRs.includes(needle)) {
    fail(`chart_pipeline.rs must provide ${needle}`);
  }
}
if (/reqwest|ureq|TcpStream|std::net|Command::new/.test(pipelineFlushRs)) {
  fail(
    "chart_pipeline.rs must not open a network connection or spawn a process — it cancels through ChartJobs and only removes files",
  );
}
if (!read("src-tauri/src/chart_download.rs").includes("pub fn cancel_all(&self) -> Vec<String>")) {
  fail("chart_download.rs must provide ChartJobs::cancel_all for the pipeline flush");
}
if (!read("src-tauri/src/chart_inventory.rs").includes("pub fn delete_bundle(db: &Db, entry_id: &str)")) {
  fail("chart_inventory.rs must provide delete_bundle for the source-bundle purge");
}
if (!read("src-tauri/src/chart_store.rs").includes("pub fn db(&self) -> &Db")) {
  fail("chart_store.rs must expose the shared Db handle for the pipeline flush");
}
for (const needle of [
  "pub fn record_conversion_failure",
  "pub fn clear_conversion_failure",
  "pub fn clear_conversion_failures_for_entry",
  "pub fn list_conversion_failures",
  "holding_pen",
  "struct ConversionFailureRow",
  "fn conversion_failure_marks_are_keyed_by_revision_and_cleared_on_success",
]) {
  if (!read("src-tauri/src/chart_inventory.rs").includes(needle)) {
    fail(`chart_inventory.rs must provide ${needle} (V007 bisect verdicts)`);
  }
}
for (const needle of [
  "pub struct ChartConversionFailureInfo",
  "pub conversion_failure: Option<ChartConversionFailureInfo>",
  "pub conversion_failures: HashMap<String, ConversionFailureRow>",
  "row.revision.trim() == entry.source_revision.trim()",
  "pub holding_pen: bool",
]) {
  if (!read("src-tauri/src/chart_catalog.rs").includes(needle)) {
    fail(`chart_catalog.rs must provide ${needle} (recorded conversion verdict)`);
  }
}
for (const needle of [
  "conversion_failure: ChartConversionFailureInfo | null;",
  "holding_pen: boolean;",
  "staging_bytes: number | null;",
  "ms_since_growth: number | null;",
  "growth_bytes: number | null;",
  "min_growth_bytes: number | null;",
  "quiet_timeout_secs: number | null;",
  "hard_timeout_secs: number | null;",
  "timed_out: ChartConversionFailure[];",
  "purge_eligible: string[];",
  "export interface ChartBisectResult",
]) {
  if (!typesTs.includes(needle)) fail(`src/types.ts is missing ${needle}`);
}

const pipelineModalTsx = read("src/components/ChartPipelineModal.tsx");
for (const needle of [
  'from "./ui"',
  "Modal",
  "Toast",
  "Card",
  "Button",
  "installChartCatalogEntries",
  "cancelChartInstall",
  "onChartDownloadProgress",
  "convertChartBundles",
  "cancelChartConversion",
  "onChartConversionProgress",
  "progress.job_id !== convertJobRef.current",
  "planPipelineStages",
  "pipelineDownloadDone(",
  "PIPELINE_CONVERT_DONE",
  "PIPELINE_INSTALL_DONE",
  "Working…",
  "Next",
  "Close",
  "disabled={working}",
  "dismissible={!working}",
  "onClick={onClose}",
  "onInstalled",
  "element.scrollTop = element.scrollHeight",
  "total !== null && total > 0",
  "if (failedRef.current.size === 0 && cancelledRef.current.size === 0) {",
  "const allInstalled =",
  "cancelledRef.current.size === 0;",
  "cancelledRef",
  "syncBatch();",
  "pipelineBatchIds(plan)",
  "pipelineBatchProgress(",
  "pipelinePhaseLabel(activeChart.phase)",
  "formatElapsedSeconds(activeChart.elapsedSecs)",
  "activePipelineCue(activeChart)",
  "nextActiveChart(",
  "progress.phase === \"stall\"",
  "progress.elapsed_secs",
  "progress.idle_secs",
  "stallNotice",
  "<Progress",
  "value={batch.done}",
  "max={Math.max(1, batch.total)}",
  "Batch progress",
  "Active chart",
  "flushChartPipeline",
  "pipelineFlushSummary(",
  "pipelineFlushErrorLines(",
  '"queue_and_staging"',
  '"source_bundles"',
  "Clear queue + staging",
  "Purge failed source bundles",
  "Pipeline flush",
  "runFlush(",
  "failedRef.current",
  "purgeCandidates(",
  "timedOutRef",
  "purge_eligible",
  "currentCellProgress(",
  "timed_out",
  "<Spinner",
  "value.purge_eligible",
  "progressCompletedRef.current.add(entryId)",
  "progress.phase === \"done\"",
  "progress.phase === \"timed_out\"",
  "setActiveChartNow(",
  "queueActiveChart(",
  "requestAnimationFrame(flushPending)",
  "cancelAnimationFrame(lineFrameRef.current)",
  "pipelineBatchSummary(batch, stage)",
]) {
  if (!pipelineModalTsx.includes(needle)) {
    fail(`ChartPipelineModal.tsx must provide ${needle}`);
  }
}
// The live batch meter: `download` and `install` progress phases settle charts in the meter while
// the job streams — `downloaded` (bundle on disk), `done` (installed) and the failure phases.
for (const needle of [
  'progress.phase === "downloaded"',
  'progress.phase === "failed" || progress.phase === "skipped"',
  'progress.phase === "cancelled"',
  "progressCompletedRef.current = new Set(plan.alreadyDownloadedIds)",
  "progressCompletedRef.current = new Set(verifiedConvertedRef.current)",
  "progressCompletedRef.current = new Set(completedRef.current)",
]) {
  if (!pipelineModalTsx.includes(needle)) {
    fail(`ChartPipelineModal.tsx must settle the batch meter live (${needle})`);
  }
}
// The emitter side of the live meter: the install runner names each entry's terminal phase and
// emits `downloaded` once the bundle has landed.
for (const needle of [
  'job.emit_phase(Some(&entry.entry_id), "skipped", index, count, 0, None);',
  'job.emit_phase(Some(&entry.entry_id), "pending_conversion", index, count, 0, None);',
  'job.emit_phase(Some(entry_id), "failed", index, count, 0, None);',
  '"downloaded",',
  'job.emit_phase(Some(&entry.entry_id), "done", index, count, committed.info.bytes, Some(committed.info.bytes));',
]) {
  if (!read("src-tauri/src/chart_store.rs").includes(needle)) {
    fail(`chart_store.rs must emit per-chart terminal phases for the live meter (${needle})`);
  }
}
const conversionSubscribeAt = pipelineModalTsx.indexOf("await onChartConversionProgress(");
const conversionStartAt = pipelineModalTsx.lastIndexOf("await convertChartBundles(");
if (
  conversionSubscribeAt === -1 ||
  conversionStartAt === -1 ||
  conversionSubscribeAt > conversionStartAt
) {
  fail("ChartPipelineModal.tsx must subscribe to conversion progress before starting conversion");
}
if (!pipelineModalTsx.includes("unlistenConversionRef.current = off;")) {
  fail("ChartPipelineModal.tsx must retain the conversion unlisten handle");
}
const pipelineModalCode = pipelineModalTsx
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/^\s*\/\/.*$/gm, "");
if (/\bstyle=\{\{/.test(pipelineModalCode)) {
  fail("ChartPipelineModal.tsx must not use an inline style prop (Rule 7)");
}
if (/(#[0-9a-f]{3,8}\b|rgba?\()/i.test(pipelineModalCode)) {
  fail("ChartPipelineModal.tsx must not contain a raw colour literal - tokens only");
}
if (/setInterval|setTimeout/.test(pipelineModalCode)) {
  fail("ChartPipelineModal.tsx must not poll - the backend streams the log, heartbeats and stall events");
}
if (!/import \{[^}]*\bProgress\b[^}]*\} from "\.\/ui"/.test(pipelineModalTsx)) {
  fail("ChartPipelineModal.tsx must import the approved Progress primitive from ./ui");
}
if (/formatEtaSeconds|bytes_downloaded\s*\//.test(pipelineModalCode)) {
  fail("ChartPipelineModal.tsx must not fabricate an ETA or percentage");
}
if (!/value=\{batch\.done\}/.test(pipelineModalCode) || !/max=\{Math\.max\(1, batch\.total\)\}/.test(pipelineModalCode)) {
  fail("ChartPipelineModal.tsx Progress must be driven by the measured batch counts");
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
  "Toast",
  "Badge",
  "Button",
  "Card",
  "getChartCatalog",
  "importChartCatalog",
  "refreshChartCatalogSource",
  "previewChartCatalogInstall",
  "activateInstalledChart",
  "import { pickFile }",
  "Dry-run summary",
  "Approximate size",
  "Overwrites",
  "Downloads",
  "Conversion pending",
  "dismissible={!pipelineOpen}",
  "Select all shown",
  "In current map view",
  "Stale only",
  "Clear all",
  'label="State"',
  'label="Source"',
  'label="Kind"',
  "Check {source.display_name} catalog…",
  ".filter((source) => source.refreshable)",
  "sourceSummary(source)",
  "onArchivesChanged",
  "ChartPipelineModal",
  "Convert downloaded bundle",
  "inert={pipelineOpen}",
  "openPipeline",
  "pipelineFinished",
  "reloadCatalog",
  "setFailure(null)",
  "onInstalled={pipelineFinished}",
]) {
  if (!modalTsx.includes(needle)) {
    fail(`ChartCatalogModal.tsx must provide ${needle}`);
  }
}
// The pending-conversion predicate reads the store's three-value conversion vocabulary literally:
// only `"pending"` means a conversion is required and absent, and an installed archive has nothing
// left to convert.  A negative `!== "ready"` test counted every downloaded pre-baked OpenWaters
// bundle — 331 installed charts on the live store — as "Conversion pending".
for (const needle of [
  'entry.conversion_state === "pending"',
  'entry.install_state !== "installed"',
]) {
  if (!modalTsx.includes(needle)) {
    fail(`ChartCatalogModal.tsx must gate conversion-pending on the measured state (${needle})`);
  }
}
if (modalTsx.includes('conversion_state !== "ready"')) {
  fail(
    'ChartCatalogModal.tsx must not read conversion_state !== "ready" as pending — a pre-baked source reports "not-required"',
  );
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
if (/<Progress\b|\bbytes_downloaded\b|\bformatEtaSeconds\b/.test(modalCode)) {
  fail("ChartCatalogModal.tsx must delegate download/convert progress to ChartPipelineModal");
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
for (const needle of ["--receipt-out", "--entry-id", "--revision", "--bundle", "archive_sha256", "schema_version: 1", "--ignore-updates", "UPDATES=IGNORE"]) {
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
const planModuleTs = read("src/chartDisplayPlan.ts");
for (const needle of ['from "./chartViewSwitch.ts"', "pickChartForView("]) {
  if (!planModuleTs.includes(needle)) {
    fail(`chartDisplayPlan.ts must fold pickChartForView into the switch decision (${needle})`);
  }
}
for (const needle of [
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
  "function initialActiveIndex()",
  "function openList()",
  "function optionForTypedText()",
  "onMouseEnter={() => setActiveIndex(index)}",
  "onClick={() => commit(index)}",
  'input.focus({ preventScroll: true })',
  "useLayoutEffect(() => {",
]) {
  if (!comboboxTsx.includes(needle)) fail(`Combobox.tsx must provide ${needle}`);
}
// The list anchors on the current selection and every close is synchronous: no suppression flag,
// frame callback or timer may gate the dismissal or the next open.
if (/suppressOpenRef|requestAnimationFrame|setTimeout|setInterval/.test(comboboxTsx)) {
  fail("Combobox.tsx must close synchronously — no suppress flag, frame callback or timer");
}
const appTsx = read("src/App.tsx");
if (!appTsx.includes("catalogStaleAfterDays={settings.chart_stale_after_days}")) {
  fail("App.tsx must pass the persisted staleness threshold to ChartView");
}
const appearance = read("src/components/settings/AppearancePane.tsx");
const chartsSection = read("src/components/SetupChartsSection.tsx");
const displaySection = read("src/components/SetupDisplaySection.tsx");
// The catalog / ENC preferences moved out of the Settings window into the drawer's Charts section
// (the drawer is the single source of truth for chart operations); the Appearance pane keeps no
// chart control and no longer receives the zoom-controls preference.
for (const needle of ["Catalog staleness (days)", "staleAfterDays", "chart_stale_after_days"]) {
  if (!chartsSection.includes(needle) && !appTsx.includes(needle)) {
    fail(`the drawer's Charts section must own the catalog staleness control (${needle})`);
  }
}
for (const needle of ["Convert downloaded bundles automatically", "conversionAuto"]) {
  if (!chartsSection.includes(needle)) {
    fail(`SetupChartsSection.tsx must provide ${needle}`);
  }
}
if (!appTsx.includes("autoConvert={settings.chart_conversion_auto}")) {
  fail("App.tsx must pass the persisted conversion preference to ChartView");
}
if (!appTsx.includes("onAutoConvertChange={changeAutoConvert}")) {
  fail("App.tsx must hand the automatic-conversion writer to ChartView (drawer → Charts)");
}
if (!appTsx.includes("onCatalogStaleAfterDaysChange={changeCatalogStaleAfterDays}")) {
  fail("App.tsx must hand the catalog staleness writer to ChartView (drawer → Charts)");
}
if (!appTsx.includes("zoomControls={settings.chart_zoom_controls}")) {
  fail("App.tsx must pass the persisted zoom-controls visibility to ChartView");
}
if (!appTsx.includes("onZoomControlsChange={changeZoomControls}")) {
  fail("App.tsx must hand the zoom-buttons writer to ChartView (drawer → Display)");
}
if (!chartView.includes("autoConvert={autoConvert}")) {
  fail("ChartView.tsx must pass autoConvert to ChartCatalogModal");
}
// `chart_zoom_controls`: the persisted visibility switch for the bottom-right `+` / `−` buttons —
// Rust field + default, the `src/types.ts` mirror, the drawer's Display toggle and the ChartView
// prop.
for (const needle of ["zoomControls", "Show zoom buttons"]) {
  if (!displaySection.includes(needle)) fail(`SetupDisplaySection.tsx must provide ${needle}`);
}
for (const needle of ["pub chart_zoom_controls: bool", "chart_zoom_controls: true"]) {
  if (!read("src-tauri/src/settings.rs").includes(needle)) {
    fail(`settings.rs is missing ${needle} (zoom-controls preference)`);
  }
}
for (const needle of ["chart_zoom_controls: boolean;", "chart_zoom_controls: true,"]) {
  if (!typesTs.includes(needle)) fail(`src/types.ts is missing ${needle} (zoom-controls mirror)`);
}
if (!chartView.includes("zoomControls &&") || !chartView.includes("zoomBy(")) {
  fail("ChartView.tsx must gate the zoom buttons on the persisted visibility and zoom through the map");
}
for (const needle of [
  "staleAfterDays: catalogStaleAfterDays",
  "onStaleAfterDaysChange: onCatalogStaleAfterDaysChange",
  "conversionAuto: autoConvert",
  "onConversionAutoChange: onAutoConvertChange",
]) {
  if (!chartView.includes(needle)) {
    fail(`ChartView.tsx must hand the catalog / ENC preferences to the drawer's Charts section (${needle})`);
  }
}
for (const needle of ["zoomControls={zoomControls}", "onZoomControlsChange={onZoomControlsChange}"]) {
  if (!chartView.includes(needle)) {
    fail(`ChartView.tsx must hand the zoom-buttons switch to SetupDrawer (${needle})`);
  }
}
for (const gone of ["chart_stale_after_days", "chart_conversion_auto", "chart_zoom_controls", "zoomControls"]) {
  if (appearance.includes(gone)) {
    fail(`AppearancePane.tsx must not carry the chart-operational control "${gone}" — the drawer owns it`);
  }
}
if (read("src/SettingsWindow.tsx").includes("zoomControls=")) {
  fail("SettingsWindow.tsx must not pass the zoom-controls preference to AppearancePane — the drawer owns the switch");
}
// `chart_conversion_auto` must reach the pipeline it claims to drive: the catalog has to
// destructure the prop and forward it, and ChartPipelineModal has to read it — a bare interface
// declaration is not a wire (the dead-prop regression this gate missed in fee4f79).
const catalogProps =
  /export function ChartCatalogModal\(\{([\s\S]*?)\}: ChartCatalogModalProps\)/.exec(modalTsx);
if (!catalogProps || !/\bautoConvert\b/.test(catalogProps[1])) {
  fail("ChartCatalogModal.tsx must destructure autoConvert from its props (not leave a dead field)");
}
if (!modalTsx.includes("autoConvert={autoConvert}")) {
  fail("ChartCatalogModal.tsx must forward autoConvert={autoConvert} to ChartPipelineModal");
}
const pipelineProps =
  /export function ChartPipelineModal\(\{([\s\S]*?)\}: ChartPipelineModalProps\)/.exec(
    pipelineModalTsx,
  );
if (!pipelineProps || !/\bautoConvert\b/.test(pipelineProps[1])) {
  fail("ChartPipelineModal.tsx must destructure autoConvert from its props");
}
const pipelineAutoConvertRefs = (pipelineModalCode.match(/\bautoConvert\b/g) ?? []).length;
if (pipelineAutoConvertRefs < 3) {
  fail(
    "ChartPipelineModal.tsx must read autoConvert beyond its declaration and destructuring " +
      `(found ${pipelineAutoConvertRefs} reference(s))`,
  );
}
for (const needle of [
  "pub chart_conversion_auto: bool",
  "chart_conversion_auto: false",
  "pub chart_zoom_controls: bool",
  "chart_zoom_controls: true",
]) {
  if (!read("src-tauri/src/settings.rs").includes(needle)) {
    fail(`settings.rs is missing ${needle} (conversion / zoom-controls preference)`);
  }
}
// The 2-tier MLT underlay's tiles: the backend answers an INSTALLED archive's tile by its id
// (`RoutedTile::Underlay`), so the `mlt-backdrop` source is served instead of being treated as a
// stale swap request.  The store answers `InstalledLookup::{Found,Empty,NotInstalled}`.
for (const needle of [
  "pub enum InstalledLookup",
  "pub fn installed_tile(",
  "pub fn note_underlay_tile_served(",
  "Underlay { archive_id: String, bytes: Vec<u8> }",
  "InstalledLookup::NotInstalled => {}",
]) {
  if (!read("src-tauri/src/chart_api.rs").includes(needle) && !storeRs.includes(needle)) {
    fail(`the chart API must serve an installed archive's tile for the MLT underlay (${needle})`);
  }
}
for (const needle of [
  "chart_conversion_auto: boolean;",
  "chart_conversion_auto: false,",
  "export interface ChartConversionProgress",
  "export interface ChartConversionOutcome",
  "elapsed_secs: number | null;",
  "idle_secs: number | null;",
]) {
  if (!typesTs.includes(needle)) fail(`src/types.ts is missing ${needle}`);
}

/* 4b — pure pipeline stage planning + exact completion copy ------------------- */

const pipelineEntry = (entry_id, overrides = {}) => ({
  entry_id,
  title: entry_id,
  kind_installable: true,
  source_supported: true,
  source_kind: "noaa-enc",
  payload_form: "s57-enc-zip",
  download_state: "not-downloaded",
  conversion_state: "pending",
  ...overrides,
});
const planned = planPipelineStages([
  pipelineEntry("dl"),
  pipelineEntry("pending", { download_state: "downloaded" }),
  pipelineEntry("ready", { download_state: "downloaded", conversion_state: "ready" }),
  pipelineEntry("stale", { download_state: "stale", conversion_state: "ready" }),
  pipelineEntry("local", {
    source_kind: "local-file",
    payload_form: "pmtiles",
    download_state: "not-required",
    conversion_state: "not-required",
  }),
  pipelineEntry("unsupported", { source_supported: false }),
]);
expectPipeline(
  JSON.stringify(planned.downloadIds) === JSON.stringify(["dl", "stale"]),
  `pipeline must download missing and stale bundles only (got ${planned.downloadIds.join(",")})`,
);
expectPipeline(
  JSON.stringify(planned.alreadyDownloadedIds) === JSON.stringify(["pending", "ready"]),
  `pipeline must count already-downloaded bundles for the summary (got ${planned.alreadyDownloadedIds.join(",")})`,
);
expectPipeline(
  JSON.stringify(planned.convertIds) === JSON.stringify(["pending"]),
  `pipeline must convert downloaded pending entries only (got ${planned.convertIds.join(",")})`,
);
expectPipeline(
  JSON.stringify(planned.installIds) === JSON.stringify(["ready", "local"]),
  `pipeline must send already-converted and local entries straight to install (got ${planned.installIds.join(",")})`,
);
expectPipeline(
  withoutEntryIds(["a", "b", "c"], ["b"]).join(",") === "a,c",
  "pipeline partial-failure filtering must retain valid siblings",
);
expectPipeline(
  withoutEntryIds(planned.convertIds, ["pending"]).length === 0 &&
    planned.installIds.length === 2,
  "a failed conversion must not remove pre-ready install siblings",
);
expectPipeline(
  uniqueEntryIds(["a", "b", "a", "c"]).join(",") === "a,b,c",
  "pipeline stage ids must be de-duplicated",
);
expectPipeline(
  pipelineDownloadDone(3) === "3 chart(s) downloaded, click Next to convert.",
  "download completion copy must stay exact",
);
expectPipeline(
  PIPELINE_CONVERT_DONE === "Selected chart(s) converted, click Next to install.",
  "conversion completion copy must stay exact",
);
expectPipeline(
  PIPELINE_INSTALL_DONE === "All chart(s) installed.",
  "install completion copy must stay exact",
);
expectPipeline(
  PIPELINE_STALL_IDLE_SECS === 60,
  "pipeline stall idle threshold must mirror STALL_IDLE (60s)",
);
expectPipeline(formatElapsedSeconds(7) === "0:07", `elapsed seconds must format M:SS (got ${formatElapsedSeconds(7)})`);
expectPipeline(formatElapsedSeconds(65) === "1:05", "elapsed seconds must carry minutes");
expectPipeline(formatElapsedSeconds(3661) === "1:01:01", "elapsed seconds must format H:MM:SS from one hour");
expectPipeline(
  formatElapsedSeconds(null) === formatElapsedSeconds(-3) &&
    formatElapsedSeconds(Number.NaN) === formatElapsedSeconds(null),
  "unknown elapsed must answer the placeholder, never 0:00",
);
expectPipeline(
  pipelinePhaseLabel("heartbeat") === "Running" &&
    pipelinePhaseLabel("stall") === "Quiet — no output" &&
    pipelinePhaseLabel("timeout") === "Timed out" &&
    pipelinePhaseLabel("timed_out") === "Timed out" &&
    pipelinePhaseLabel("receipt") === "Verifying receipt",
  "pipeline phase labels must cover heartbeat, stall, timeout, timed_out and receipt",
);
expectPipeline(
  activePipelineCue({ idleSecs: 3, stalled: false }).includes("Heartbeat"),
  "a fresh idle sample shows the heartbeat cue",
);
expectPipeline(
  activePipelineCue({ idleSecs: 60, stalled: false }).includes("Quiet") &&
    activePipelineCue({ idleSecs: null, stalled: true }) === "Quiet — no output",
  "the quiet cue appears at the stall threshold or when the runner reported a stall",
);
const batchIds = pipelineBatchIds(planned);
expectPipeline(
  batchIds.length === 5,
  `batch ids must dedupe the stage lists (got ${batchIds.length}): ${batchIds.join(",")}`,
);
const batchMid = pipelineBatchProgress(
  batchIds,
  new Set(["ready"]),
  new Set(["dl"]),
  new Set(["stale"]),
  new Set(),
);
expectPipeline(
  batchMid.total === 5 &&
    batchMid.done === 3 &&
    batchMid.completed === 1 &&
    batchMid.failed === 1 &&
    batchMid.cancelled === 1 &&
    batchMid.timed_out === 0,
  "batch progress must count completed + failed + cancelled + timed out over the batch total",
);
const batchClamped = pipelineBatchProgress(
  batchIds,
  new Set(["ready", "ready", "not-in-batch"]),
  new Set(["ready"]),
  new Set(),
  new Set(),
);
expectPipeline(
  batchClamped.done === 1 && batchClamped.completed === 1 && batchClamped.total === 5,
  "batch progress must count each id once and ignore ids outside the batch",
);
const batchTimedOut = pipelineBatchProgress(
  batchIds,
  new Set(),
  new Set(),
  new Set(["ready"]),
  new Set(["pending", "pending", "not-in-batch"]),
);
expectPipeline(
  batchTimedOut.timed_out === 1 &&
    batchTimedOut.cancelled === 1 &&
    batchTimedOut.done === 2 &&
    batchTimedOut.total === 5,
  "a timed-out cell settles the batch meter exactly once, like any other outcome",
);
// The live batch meter: the concise count line uses the stage's own verb and only the non-zero
// failure qualifiers; a clean stage reads `X of Y <verb>` with no parentheses.
expectPipeline(
  pipelineBatchSummary(
    { total: 331, completed: 12, failed: 2, cancelled: 0, timed_out: 0, done: 14 },
    "install",
  ) === "12 of 331 installed (2 failed)",
  "the concise batch line must read `X of Y installed (Z failed)` at the install stage",
);
expectPipeline(
  pipelineBatchVerb("download") === "downloaded" &&
    pipelineBatchVerb("convert") === "converted" &&
    pipelineBatchVerb("install") === "installed",
  "each stage must own its batch verb",
);
expectPipeline(
  pipelineBatchSummary(
    { total: 10, completed: 10, failed: 0, cancelled: 0, timed_out: 0, done: 10 },
    "convert",
  ) === "10 of 10 converted",
  "a clean stage must print no failure qualifiers",
);
expectPipeline(
  pipelineBatchSummary(
    { total: 9, completed: 5, failed: 1, cancelled: 2, timed_out: 1, done: 9 },
    "download",
  ) === "5 of 9 downloaded (1 failed, 1 timed out, 2 cancelled)",
  "every non-zero failure qualifier must appear, in failed → timed out → cancelled order",
);
expectPipeline(
  pipelinePhaseLabel("downloaded") === "Downloaded" &&
    pipelinePhaseLabel("pending_conversion") === "Pending conversion" &&
    pipelinePhaseLabel("skipped") === "Skipped",
  "the terminal download/install phases must carry operator labels",
);
// The Plan B holding pen gates the planner: a held cell is not retried; a bad update is not held.
const blockedPlan = planPipelineStages([
  pipelineEntry("hung", {
    download_state: "downloaded",
    conversion_state: "pending",
    conversion_failure: { state: "unconvertible-base", holding_pen: true },
  }),
  pipelineEntry("watchdog", {
    download_state: "downloaded",
    conversion_state: "pending",
    conversion_failure: { state: "watchdog-timeout", holding_pen: true },
  }),
  pipelineEntry("bad-update", {
    download_state: "downloaded",
    conversion_state: "pending",
    conversion_failure: { state: "bad-update", holding_pen: false },
  }),
]);
expectPipeline(
  JSON.stringify(blockedPlan.blockedIds) === JSON.stringify(["hung", "watchdog"]) &&
    JSON.stringify(blockedPlan.convertIds) === JSON.stringify(["bad-update"]),
  "a held cell (hanging base or watchdog timeout) leaves the plan; a bad update stays convertible",
);
expectPipeline(
  PIPELINE_QUIET_TIMEOUT_SECS === 180 && PIPELINE_HARD_TIMEOUT_SECS === 1800,
  "the quiet and hard watchdog bounds must mirror QUIET_TIMEOUT_DEFAULT / HARD_TIMEOUT_DEFAULT",
);
expectPipeline(
  pipelinePhaseLabel("timed_out") === "Timed out",
  "the terminal timed_out phase must render as Timed out",
);
expectPipeline(
  currentCellProgress({
    elapsedSecs: 5,
    msSinceGrowth: null,
    stagingBytes: null,
    growthBytes: null,
    minGrowthBytes: 0,
    quietTimeoutSecs: 180,
    hardTimeoutSecs: 1800,
  }) === null,
  "without a sample the cell meter is absent (a Spinner), never a 0% bar",
);
const quietCell = currentCellProgress({
  elapsedSecs: 40,
  msSinceGrowth: 90_000,
  stagingBytes: 4096,
  growthBytes: 0,
  minGrowthBytes: 0,
  quietTimeoutSecs: 180,
  hardTimeoutSecs: 1800,
});
expectPipeline(
  quietCell !== null &&
    quietCell.bound === "quiet" &&
    quietCell.valueMs === 90_000 &&
    quietCell.maxMs === 180_000 &&
    Math.abs(quietCell.spentRatio - 0.5) < 1e-9 &&
    quietCell.warning === false &&
    quietCell.label.startsWith("Current cell: no staging growth for 90s of 180s (staging 4.0 kB)"),
  `the quiet-bound cell meter is measured against the runner's bound (got ${JSON.stringify(quietCell)})`,
);
const warnCell = currentCellProgress({
  elapsedSecs: 40,
  msSinceGrowth: 140_000,
  stagingBytes: 0,
  growthBytes: 0,
  minGrowthBytes: 0,
  quietTimeoutSecs: 180,
  hardTimeoutSecs: 1800,
});
expectPipeline(
  warnCell !== null && warnCell.warning === true && warnCell.spentRatio >= 0.75,
  "the cell meter warns from three quarters of the bound",
);
const clampCell = currentCellProgress({
  elapsedSecs: 40,
  msSinceGrowth: 999_000,
  stagingBytes: 10,
  growthBytes: 0,
  minGrowthBytes: 0,
  quietTimeoutSecs: 180,
  hardTimeoutSecs: 1800,
});
expectPipeline(
  clampCell !== null && clampCell.valueMs === 180_000 && clampCell.spentRatio === 1,
  "the bar stays inside its bound while the label keeps the measured seconds",
);
const floorCell = currentCellProgress({
  elapsedSecs: 900,
  msSinceGrowth: 47_000,
  stagingBytes: 12 * 1024 * 1024,
  growthBytes: 48 * 1024,
  minGrowthBytes: 1024 * 1024,
  quietTimeoutSecs: 180,
  hardTimeoutSecs: 1800,
});
expectPipeline(
  floorCell !== null &&
    floorCell.label ===
      "Current cell: no meaningful staging growth for 47s of 180s (grew 48 kB of 1.0 MB; staging 12 MB)",
  `with a growth floor the cell meter names the measured trickle (got ${floorCell?.label})`,
);
const hardCell = currentCellProgress({
  elapsedSecs: 900,
  msSinceGrowth: 10_000,
  stagingBytes: 10,
  growthBytes: 0,
  minGrowthBytes: 0,
  quietTimeoutSecs: null,
  hardTimeoutSecs: 1800,
});
expectPipeline(
  hardCell !== null && hardCell.bound === "hard" && hardCell.spentRatio === 0.5,
  "with the quiet bound disabled the cell meter shows the hard ceiling instead",
);
expectPipeline(
  currentCellProgress({
    elapsedSecs: 9,
    msSinceGrowth: 1,
    stagingBytes: 1,
    growthBytes: 0,
    minGrowthBytes: 0,
    quietTimeoutSecs: null,
    hardTimeoutSecs: null,
  }) === null,
  "with both bounds disabled there is no cell meter",
);
const flushFixture = (overrides = {}) => ({
  scope: "queue_and_staging",
  cancelled_jobs: 1,
  removed_dirs: 2,
  removed_files: 3,
  bytes_reclaimed: 1536,
  skipped_installed: 1,
  errors: [],
  ...overrides,
});
const flushSummaryText = pipelineFlushSummary(flushFixture());
expectPipeline(
  flushSummaryText.startsWith("Queue + staging flushed") &&
    flushSummaryText.includes("1 job(s) cancelled") &&
    flushSummaryText.includes("2 folder(s), 3 file(s) removed") &&
    flushSummaryText.includes("1.5 kB reclaimed") &&
    flushSummaryText.includes("1 installed archive(s) left in place") &&
    !flushSummaryText.includes("error(s)"),
  `flush summary must surface the measured counts (got ${flushSummaryText})`,
);
const flushScopeText = pipelineFlushSummary(flushFixture({ scope: "source_bundles", bytes_reclaimed: 0, errors: ["a: refused"] }));
expectPipeline(
  flushScopeText.startsWith("Source bundles purged") &&
    flushScopeText.includes("0 B reclaimed") &&
    flushScopeText.includes("1 error(s)"),
  "flush summary must name the scope, never fabricate bytes and count errors",
);
expectPipeline(
  JSON.stringify(pipelineFlushErrorLines(flushFixture({ errors: ["a: refused", "b: in use"] }))) ===
    JSON.stringify(["[flush] a: refused", "[flush] b: in use"]),
  "flush error lines must carry one per-item reason each",
);
expectPipeline(
  PIPELINE_FLUSH_SCOPES.join(",") === "queue_and_staging,source_bundles,full_reset",
  "flush scopes must mirror FLUSH_SCOPES in chart_pipeline.rs",
);

/* 5 — style-slot anchors + catalog layout classes ---------------------------- */

/* 4b — Phase 0: one stale definition, coverage linkage, scan cue + copy --------- */

// One Rust definition of staleness, next to `install_state_for` (drift): `stale_state` is age-only
// and the published `stale` field is what the UI renders — no second predicate in TypeScript.
for (const needle of [
  "pub fn stale_state(age_days: Option<i64>, threshold_days: i64) -> bool",
  "matches!(age_days, Some(days) if threshold_days > 0 && days > threshold_days)",
  "let stale = stale_state(age, stale_after_days);",
  "if filter.stale_only.unwrap_or(false) && !stale {",
  "pub stale: bool,",
  "fn stale_state_is_age_only_and_bounded()",
]) {
  if (!catalogRs.includes(needle)) {
    fail(`chart_catalog.rs must provide the single stale definition (${needle})`);
  }
}
if (/age_days\.is_some_and\(\|days\| days > stale_after_days\)/.test(catalogRs)) {
  fail("chart_catalog.rs must not keep a second age-only stale comparison beside stale_state");
}
// Installed-archive linkage: `ChartCoverage` carries the catalog entry + recorded revision so the
// Installed archives list can join to catalog facts (direct-file installs stay empty, honestly).
for (const needle of [
  "pub catalog_entry_id: String,",
  "pub source_revision: String,",
  "catalog_entry_id: row.catalog_entry_id.clone(),",
  "source_revision: row.source_revision.clone(),",
]) {
  if (!storeRs.includes(needle)) {
    fail(`chart_store.rs ChartCoverage must provide ${needle}`);
  }
}
// The 2-tier MLT underlay's tier: `ChartCoverage.tile_type` is read from each archive's header
// (measured — never assumed from the catalog or the file name), mirrored in `src/types.ts`.
for (const needle of [
  "pub tile_type: String,",
  "crate::chart::read_tile_type(&path)",
  "pub fn read_tile_type(path: &Path) -> Result<String, String>",
]) {
  const source = needle.startsWith("pub fn read_tile_type")
    ? read("src-tauri/src/chart.rs")
    : storeRs;
  if (!source.includes(needle)) {
    fail(`the coverage tier must be measured from the archive header (${needle})`);
  }
}
const coverageTs = /export interface ChartCoverage \{([\s\S]*?)\n\}/.exec(typesTs);
if (!coverageTs) {
  fail("src/types.ts must declare the ChartCoverage mirror");
} else {
  for (const needle of [
    "catalog_entry_id: string;",
    "source_revision: string;",
    "tile_type: string;",
    "role: ChartRole;",
  ]) {
    if (!coverageTs[1].includes(needle)) {
      fail(`src/types.ts ChartCoverage is missing the ${needle} mirror`);
    }
  }
}
// The role mirror: `ChartRole` matches `CHART_ROLES`, and the status publishes `active_role`
// beside `active_kind` (the kind is display text, the role is what the guards read).
{
  const roleMatch = /export type ChartRole = ([^;]+);/.exec(typesTs);
  const rustRoles = /pub const CHART_ROLES: \[&str; \d+\] = \[([^\]]+)\];/.exec(manifestRs);
  if (!roleMatch || !rustRoles) {
    fail("the CHART_ROLES / ChartRole mirror is missing");
  } else {
    const rustList = [...rustRoles[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    const tsList = [...roleMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    if (JSON.stringify(rustList) !== JSON.stringify(tsList)) {
      fail(`CHART_ROLES ${rustList.join(",")} and ChartRole ${tsList.join(",")} disagree`);
    }
  }
  const statusTs = /export interface ChartStatus \{([\s\S]*?)\n\}/.exec(typesTs);
  if (!statusTs || !statusTs[1].includes("active_role: ChartRole | null;")) {
    fail("src/types.ts ChartStatus must mirror the Rust `active_role: ChartRole | null`");
  }
  const emptyTs = /export const EMPTY_CHART_STATUS: ChartStatus = \{([\s\S]*?)\n\};/.exec(typesTs);
  if (!emptyTs || !emptyTs[1].includes("active_role: null,")) {
    fail("src/types.ts EMPTY_CHART_STATUS must default active_role to null");
  }
}
const entryTs = /export interface ChartCatalogEntryInfo \{([\s\S]*?)\n\}/.exec(typesTs);
if (!entryTs || !entryTs[1].includes("stale: boolean;")) {
  fail("src/types.ts ChartCatalogEntryInfo must mirror the Rust `stale: boolean` fact");
}
// UI: no duplicate TS predicate; the scan cue uses the token-driven class; copy keeps Stale
// (age only) and Update available (checksum/revision drift) distinct.
for (const needle of [
  "Plan B / Quarantined",
  "heldEntries",
  "activeEntries",
  "bisectChartConversion",
  "releaseChartConversionHold",
  "runSidecarPass",
  "releaseHold",
  "entry.stale",
  "isInstalled = entry.installed_archive_id !== null",
  'className="chart-catalog__installed"',
  "!isInstalled && entry.download_state === \"downloaded\"",
  "age only, not a newer-edition check",
  "Update available — the published checksum or revision differs from the",
  "installedCatalogEntry(",
  "installedFacts(",
  "installed from a file — no catalog entry, so no catalog age or update check",
  "published entry not in the current catalog view — age and update check not stated",
]) {
  if (!modalTsx.includes(needle)) {
    fail(`ChartCatalogModal.tsx must provide ${needle}`);
  }
}
if (modalTsx.includes("isEntryStale")) {
  fail("ChartCatalogModal.tsx must not carry its own stale predicate — use the Rust `stale` fact");
}
if (!read("src/App.css").includes(".chart-catalog__installed")) {
  fail("App.css is missing the .chart-catalog__installed scan-cue rule");
} else {
  const phase0Css = read("src/App.css");
  const installedCssStart = phase0Css.indexOf(".chart-catalog__installed");
  const installedCssBlock = phase0Css
    .slice(installedCssStart, phase0Css.indexOf("}", installedCssStart) + 1)
    .replace(/\/\*[\s\S]*?\*\//g, "");
  for (const needle of [
    "font-weight: var(--weight-bold)",
    "color: var(--accent-bright)",
    "margin-inline-start: auto",
    "text-align: right",
  ]) {
    if (!installedCssBlock.includes(needle)) {
      fail(`.chart-catalog__installed must declare ${needle} (tokens only)`);
    }
  }
}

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
// The drop zone is its own callout surface: `--surface-dropzone` keeps `--surface-sunken` for
// inputs, list boxes and filter controls, and the drag state reads `--surface-dropzone-active`.
const dropzoneRule = /\.chart-catalog__dropzone\s*\{([^}]*)\}/.exec(appCss);
if (dropzoneRule === null) {
  fail("App.css is missing the .chart-catalog__dropzone rule");
} else if (!/background:\s*var\(--surface-dropzone\)/.test(dropzoneRule[1])) {
  fail(".chart-catalog__dropzone must sit on the --surface-dropzone callout token");
}
if (!/\.chart-catalog__dropzone--active[\s\S]{0,200}?background:\s*var\(--surface-dropzone-active\)/.test(appCss)) {
  fail(".chart-catalog__dropzone--active must step to the --surface-dropzone-active token");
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
  "Chart catalog OK — V004/V005/V006/V009 registered (V009 = chart_archives.band, chart_band policy "
    + "mirrored in chart_store/types); openwaters-enc adapter (catalog parser, host allowlist, "
    + "sources/openwaters payload path under the flush guard); kinds " +
    (kindsMatch ? [...kindsMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]).join("/") : "?") +
    `; ${COMMANDS.length} commands via safeInvokeDetailed (refresh + cancel + progress + conversion events); no fetch in src; ` +
    "reqwest only in chart_download.rs; only chart_convert.rs spawns the pipeline converter with explicit argv; " +
    "CSP unchanged; " +
    `ChartCatalogModal delegates to the stepped pipeline and never polls; ChartPipelineModal logs Download → Convert → Install with measured batch/active-chart Progress and stall/timeout cues (${pipelineChecks} planner/copy checks); ` +
    "style slots underlay-raster → chart-base → overlay-radar → overlay-vectors; " +
    "staleness + conversion preferences mirrored; one Rust stale_state definition, Installed scan cue, " +
    "coverage linkage (catalog_entry_id/source_revision) mirrored; " +
    "pipeline flush scoped to .staging/convert-* and sources/<adapter>/<cell>/<revision> (installed archives and receipts never a target); " +
    "bounded conversion watchdog (quiet/no-growth 180s + hard ceiling 1800s, timed_out bucket, staging_bytes/ms_since_growth events, Current cell meter); " +
    "cancelled/timed-out purge eligibility carried by the outcome; specialty overlay ingest (BOEM / USACE): catalog-modal drop zone -> pipeline specialty mode, sniff, stage, verify, inactive commit + receipt; V007 update-bisect verdicts (unconvertible-base / bad-update) + V008 Plan B holding pen (watchdog-timeout / hanging base held out of batches, listed separately, release + sidecar pass never touch installed archives).",
);



