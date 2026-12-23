# Phase D — Slice 1: Staged Specialty Chart Ingestion (BOEM / USACE) — Review

Date: 2026-12-23 · Branch `feat/chart-store-mlt-adapter` (after `b839dc3`) · Commit subject:
`feat(chart-specialty): add staged specialty overlay ingest and receipt`

## What this slice delivers

A **pass-through** ingest for already-baked specialty overlay `.pmtiles` archives, mounted inside the
existing chart pipeline dialog. No SQLite migration, no new installer UI, no second file-handling
path: the webview sends a picked/dropped **path**; Rust sniffs, stages, verifies, commits and writes
a receipt.

### Stage map (all in `src-tauri/src/chart_specialty.rs`)

| Stage | What happens | Failure mode |
| --- | --- | --- |
| 0 — Sniff (`sniff_specialty`, command `sniff_specialty_archive`) | `file_ops::absolute_path` → container sniff (`pmtiles` / `geojson` / `geopackage` / `shapefile` / `unknown`) → `ChartArchive::open` → read `overlay_kind` / `kind` metadata + `vector_layers` → `classify_overlay_kind` → SHA-256 | **read-only**: nothing is written, no job started. A refusal is an `Ok` value with `status = "refused"` and a `code` |
| 1 — Stage (`chart_acquire::stage_copy`) | copy into `.staging/convert-specialty-<archive_id>/` (the prefix the existing pipeline flush already sweeps), re-hash the copy and compare with `source_sha256` | staging mismatch → refusal, staging folder discarded |
| 2 — Verify | `ChartArchive::open(&staged)` (header, finite bounds, zoom range), archive id must equal the sniffed id, the adapter's `sourceLayer` (`boem_blocks` / `usace_survey`) must be present in `vector_layers`, `output_sha256` = staged hash | any miss → refusal, staging discarded, **zero store writes** |
| 3 — Commit (`ChartStore::commit_specialty`) | single-flight guard, `chart_manifest::is_overlay_kind` assertion, `already_installed` short-circuit, same-kind supersede in one transaction (`delete_archive_tx`), rename to `chart-<archive_id>.pmtiles`, previous file retired into `.obsolete` — **`is_active` untouched** (`force_active = false`) | error → staging discarded, no row |
| 4 — Receipt | v1 JSON at `charts/specialty/<archive_id>.json`: `schema_version`, `kind`, `archive_id`, `title`, `source_file_name`, `source_sha256`, `output_sha256`, `output_bytes`, `detected_by`, `tool: "pass-through"`, `tile_type`, `min_zoom`, `max_zoom`, `built_epoch_secs` | a write failure is logged and reported (`receipt_written: false`) — the inventory row is the truth and the install stands |

### Kind classification (the "sniffer")

`classify_overlay_kind(requested_kind, metadata_overlay_kind, metadata_kind, vector_layers)` — pure,
total, unit-tested:

- `pmtiles` only; GeoJSON / GeoPackage / Shapefile → `bake-required` (explicit "convert to PMTiles
  with a `boem_blocks` or `usace_survey` vector layer first").
- Evidence: metadata `overlay_kind` / `kind` naming an overlay kind (`kind_source = metadata-kind`)
  and/or the measured `vector_layers` list carrying exactly one overlay source layer
  (`kind_source = vector-layer`).
- Contradiction (metadata says one kind, layers say the other) → `ambiguous`; neither kind present
  → `unrecognised`; explicit `requested_kind` disagreeing with the evidence → `kind-mismatch` (the
  copy: choosing a kind is a check, not a claim).
- `bake-required` / `kind-mismatch` / `ambiguous` / `unrecognised` are the four refusal families.

### SHA-256 vs structural checks

- `source_sha256` — the dropped file, hashed once at sniff and compared against the staged copy
  (staging integrity), recorded in the receipt.
- `output_sha256` — the staged copy actually served (`payload_sha256` on the store row), recorded in
  the receipt.
- **A hash proves bytes, not meaning**: semantic quality is the structural gate — `ChartArchive::open`
  (container, header, finite bounds, zoom range), archive-id equality, and the presence of the
  adapter's `sourceLayer` in `vector_layers`. All three run *before* the commit.
- Identical bytes for an installed archive id answer `already-installed` with no write.

### UI

`src/components/SpecialtyIngestPanel.tsx`, mounted inside `ChartPipelineModal` (one dialog, no
second installer):

- `safeDragDrop` (webview-wide event, taken only when the drop position is inside the panel's rect,
  `devicePixelRatio` scaled) **and** `pickFile` (`.pmtiles`) — the picker is the primary path and works
  without drag-drop.
- `Combobox` kind selector: `Detect from file` (default) / `BOEM lease blocks (boem-blocks)` /
  `USACE survey (usace-survey)`; changing it re-sniffs the same file.
- `Spinner` for in-flight work, `Toast` for the refusal family (`Unrecognized file type` /
  `Conversion required`) and the outcome; facts are `ui-defrow` rows (plain text, no `Badge`).
- `disabled={working}` while a Download / Convert / Install stage runs; `onLog` writes into the modal's
  existing rolling log; `onInstalled` refreshes the catalog + chart status.
- Zero file reading, zero inline style, zero raw colour — `ui-*` layout classes and approved
  primitives only.

Copy updated: Charts overlay popover + hint now point at **Chart catalog… → Chart pipeline
(Specialty overlay archives)**.

### Gates added

`scripts/check-chart-catalog.mjs`:
- commands **12 → 14** (`sniff_specialty_archive`, `ingest_specialty_archive`);
- `chart_specialty.rs` joins the no-network source list;
- a new 3c block: the ingest API surface, the refusal codes, no SQL in the module, the
  `OVERLAY_SOURCE_LAYERS` ↔ `chartOverlays.ts` `sourceLayer` mirror, the store commit guard
  (`is_overlay_kind`, `is_active: false`, `delete_archive_tx`, `retire_file`), the module
  declaration, the specialty tests, the panel's wiring (`safeDragDrop`, `pickFile`,
  `sniffSpecialtyArchive`, `ingestSpecialtyArchive`, `Combobox` / `Spinner` / `Toast`) and its
  forbidden list (`invoke(`, `listen(`, `@tauri-apps`, `style={{`, timers, raw file APIs, raw colour
  literals), and the modal mount (`disabled={working}`, `onLog={append}`, `onInstalled={onInstalled}`).

`scripts/check-chart-telemetry.mjs`: one new copy needle (`Specialty overlay archives`).

### Rust tests (6 new, 266 total)

`classification_reads_the_vector_layers_and_honours_the_explicit_choice` ·
`the_sniffer_classifies_baked_overlay_archives_and_hashes_them` ·
`the_sniffer_refuses_unbaked_and_unrelated_sources_without_writing` ·
`ingesting_a_baked_overlay_archive_installs_it_inactive_with_a_receipt` ·
`ingesting_the_same_archive_again_answers_already_installed_without_writing` ·
`a_new_regional_archive_replaces_the_previous_one_of_the_same_kind`

## Verification run

- `cargo test --lib` — **266 passed / 0 failed / 2 ignored**
- `cargo check --all-targets` — **0 warnings** (dev tree stopped first)
- `npx tsc --noEmit` — 0
- `check:view` OK · `check:display` OK · `check:telemetry` OK · `check:palette` OK · `check:tokens`
  148/4 · `check:symbols` OK · `check:catalog` OK · `check:settings` 6
- `npm run build` — exit 0 (166 modules, CSS 114.14 kB, JS 1,600.28 kB)
- `git diff --check` — clean

## Not verified / owed

- A **live drop / pick** of a real BOEM or USACE `.pmtiles` was not run — no such archive exists on
  this machine; the ingest proof is the six Rust tests plus the gates.
- `npm run tauri build` still owed, as are the earlier visual passes.
- Slice 2 (bake/convert from GeoJSON / GeoPackage / Shapefile with an external CLI or GDAL) is **not**
  part of this slice: those containers are refused with `bake-required`.
