# RoutePro Tile Manager Sandbox — Execution Checklist

Verifiable phases for the offline Tile Manager PoC (`routepro-tile-sandbox`).
Evidence-only: every `[x]` below names the command output or measurement that
justified it. Nothing is checked from assumption.

## Per-Phase Close-Out Loop (run at the end of every completed phase)

> **Status: executed at the end of Phases 0–8.** The four steps below are the definition of
> the loop; each phase's own *"Phase N close-out loop complete"* row records what actually happened,
> including that `ocr review` could not run (no configured LLM provider) and which self-review
> findings were fixed.

- [ ] `tile-sandbox-eval/TODO.md` updated: completed items `[x]`, exact gate output or blocker recorded
- [ ] Phase verification gates run green (exact commands for that phase)
- [ ] Alibaba Open Code Review (`ocr review --audience agent -b "..."`) run; findings triaged; valid high/medium issues fixed and affected gates re-run (or `ocr` failure recorded verbatim)
- [ ] Milestone Checkpoint: `memory-bank/progress.md`, `decisionLog.md`, `mistakes.md` (if a fault was learned), `git add -A`, staged-file inspection, commit, `git cat-file commit HEAD` verified

## Phase 0 — Prerequisites, Dependencies, `.gitignore`, To-Do & Helper Scripts

- [x] `tile-sandbox-eval/TODO.md` created with Phases 0–3 + close-out loop
- [x] Native Windows GDAL ≥ 3.11 installed and verified — **portable GISInternals GDAL 3.12.1 "Chicoutimi"** in `.tools/gdal/` (`ogr2ogr --version` = `GDAL 3.12.1 "Chicoutimi", released 2025/12/12`; `ogrinfo --format PMTiles` → `Supports: Create()`; `ogrinfo --format S57` → IHO S-57 driver; `s57objectclasses.csv` present in `GDAL_DATA`). `winget install GISInternals.GDAL` was **abandoned**: the package is a WiX MSI and this shell is unelevated — the installer blocked on UAC with an empty log for 2 minutes and installed nothing (process killed, nothing left behind).
- [x] `pmtiles` CLI installed and verified — `pmtiles 1.31.2, commit a3e4951ea6a0477b784c27c1dcbfd9c130878c5a, built at 2026-07-22T18:59:03Z` (`.tools/pmtiles/pmtiles.exe`, 58,970,112 bytes)
- [x] Two NOAA ENC cells staged locally — `US5CA1LC` (harbor, extent `-119.100,33.450 .. -119.025,33.525`) and `US4CA1ER` (approach, extent `-119.100,33.300 .. -118.800,33.600`, contains the harbor cell) under `tile-sandbox-eval/scratch/enc/`; **no `.001`/`.002` update files** exist beside either `.000` (recorded from the extracted directories)
- [x] `src-tauri/Cargo.toml`: `pmtiles = { version = "0.28", default-features = false }` + `[dev-dependencies] pmtiles = { version = "0.28", features = ["write"], default-features = false }` → resolved **0.28.1**; `cargo tree -e normal -p pmtiles` = `bytes, fast_hilbert, flate2, integer-encoding, thiserror` — **no tokio**; `twox-hash` appears only under `[dev-dependencies]`
- [x] `maplibre-gl@6.22.0` installed (`added 25 packages in 17s`, `package.json`: `"maplibre-gl": "^6.22.0"`); named ESM exports verified — runtime `dist/maplibre-gl.mjs` export block contains `Map`, `setWorkerUrl`, `addProtocol` (`Ln as addProtocol`) and `dist/maplibre-gl-worker.mjs` exists (524,620 bytes) for the `?url` import. **Measured gap:** the bundled `dist/maplibre-gl.d.ts` has **no** `addProtocol` member (only the `Map` instance method), so TypeScript sees the runtime-only export as missing — Phase 3 uses the typed instance method `map.addProtocol(...)`
- [x] `.gitignore` updated: `.tools/`, `tile-sandbox-eval/scratch/` plus scratch-scoped `*.000/*.001/*.002/*.gpkg/*.pmtiles` patterns; no global pattern (tracked docs and the committed glyph `.pbf` stay visible)
- [x] `scripts/chart-pipeline/check-tools.mjs` created (+ shared `scripts/chart-pipeline/tools.mjs` resolution module)
- [x] `scripts/chart-pipeline/convert-enc.mjs` created and **exercised**: `--cells US5CA1LC,US4CA1ER` → 8 layers, 1,948 features in `tiles.gpkg`, 6 whitelisted layers skipped and named (`TSSBND, TSSLPT, BOYLAT, BOYSAW, BCNLAT, WRECKS`), clip scan clean, archive 759,777 bytes
- [x] `tile-sandbox-eval/README.md` created (toolchain, cell provenance, pipeline, three GDAL traps)
- [x] Phase 0 gates run: `node scripts/chart-pipeline/check-tools.mjs` → 6/6 exit 0 · `npx tsc --noEmit` → exit 0 · `npm run check:settings` → OK 6 sections · `cargo check --all-targets` → exit 0, zero warnings
- [x] Phase 0 close-out loop complete — `ocr review --audience agent -b "RoutePro offline Tile Manager sandbox …"` **failed**: `Error: resolve LLM endpoint: resolve OCR config file: provider "OpenRouter" is set but not configured in providers section`; `ocr review --preview`, `ocr delegate preview` and `ocr delegate rule` ran instead (6 reviewable files, JS/TS rule set) and the diff was self-reviewed against them — 2 findings fixed (nested ternary in `check-tools.mjs`, empty `-select` list in `convert-enc.mjs`); memory-bank updated; Milestone Checkpoint commit made.

**Phase 0 gate log (exact):**
```
Chart pipeline toolchain OK — 6/6 checks passed.          (exit 0)
tsc exit=0
Settings parity OK — 6 sections agree across tabs.ts, settings_window.rs, SettingsWindow.tsx and the pane barrel (default: appearance).
cargo check exit=0
pmtiles v0.28.1 → bytes, fast_hilbert, flate2, integer-encoding, thiserror   (no tokio)
```

## Phase 1 — S-57 ENC → `.pmtiles` Archive & Data Gate

- [x] Sample ENC cell metadata inspected via `ogrinfo` — `US5CA1LC`: `DSID_INTU=5` (harbour), `EDTN=1`, `UPDN=0`, `ISDT=20260122`, `STED=3.1`, `PRED=2.0`, `AGEN=550` · `US4CA1ER`: `DSID_INTU=4` (approach), `ISDT=20260701` · meta layers in both: `M_COVR, M_NPUB, M_NSYS, M_QUAL` — **no `M_SDAT`/`M_VDAT`**; depth unit is metres (S-57 encoding), corroborated by `SOUNDG.DEPTH` 1.8–253.1 m and `DEPARE.DRVAL1` 0–182.8 m in the harbor cell
- [x] `scripts/chart-pipeline/convert-enc.mjs` run for the pair — exit 0, 8 layers, 1,948 features, 6 layers absent and named, archive **759,777 bytes**
- [x] `pmtiles verify` exit 0 — `Completed verify in 585.5µs`
- [x] `pmtiles show --header-json` — `tile_type=mvt`, `tile_compression=gzip` (as read; ∈ {none, gzip}), `minzoom 9`/`maxzoom 15`, bounds `[-119.1, 33.3, -118.8, 33.6]`; `pmtiles show` additionally reports **`clustered: true`**, spec version 3, addressed tiles 1334 / entries 1266 / contents 1120
- [x] `pmtiles show --metadata` — 8 vector layers (`bcnsp, depare, depcnt, lights, lndare, obstrn, soundg, uwtroc`) with staggered zooms (depare/lndare 9, depcnt 10, navaids/hazards 11, soundg 13 → 15); `soundg.fields = {SCAMIN, DEPTH}`
- [x] Mid-zoom tile decoded (`validate-archive.mjs`, MVT decoder dependency-free): `z13/1389/3287` → 33 features — `depare:6 depcnt:8 soundg:19`
- [x] 5 numeric `SOUNDG` `DEPTH` values cross-checked against `ogrinfo` on the **source S-57 cells** — 5/5 matched, depths exact (399.4 / 562.6 / 741.8 / 844.8 / 1012.2), positions within 0.4–0.6 m
- [x] Zero `MAX_SIZE`/`MAX_FEATURES` warnings — clip scan clean across every GDAL call; tile sizes at centre: z9 25,592 B · z11 7,255 B · z13 1,613 B · z15 301 B
- [x] Cell-seam alignment checked — `US5CA1LC [-119.1,33.45,-119.025,33.525]` inside `US4CA1ER [-119.1,33.3,-118.8,33.6]`; archive bounds = union; archive and tile sizes recorded
- [x] Results logged in `tile-sandbox-eval/README.md` (§3, §4 "Phase 1 data-gate results") and here
- [x] Phase 1 close-out loop complete — `ocr review` failed with the same provider error as Phase 0 (`provider "OpenRouter" is set but not configured in providers section`); the new `validate-archive.mjs` was self-reviewed against the delegated rule set (findings fixed: `require()` inside ESM, one-pass MVT decode reading an empty key/value table, five unused imports) and the gate re-run green; memory-bank updated; Milestone Checkpoint commit made

**Phase 1 gate log (exact):**
```
Archive data gate PASSED — tile-sandbox-eval\scratch\pmtiles\santa-barbara.pmtiles   (exit 0)
[ OK ] pmtiles verify / header tile_type = mvt / header tile_compression supported
[ OK ] archive bounds inside the source cells / seam: US5CA1LC lies inside US4CA1ER
[ OK ] vector_layers present (8) / soundg carries DEPTH / per-layer zoom staggering applied
[ OK ] tile z13/1389/3287 decodes with features (33) / 5 SOUNDG DEPTH values match (5/5)
```

## Phase 2 — Pure Rust Reader, Atomic Swap & Unit Tests

- [x] `src-tauri/src/chart.rs` implemented — pure (no Tauri, no file policy): open-time validation of magic/version/`tile_type`/compression/bounds/zoom range/`vector_layers`, explicit refusals (brotli/zstd, MLT `0x06`, no layers, bad magic), centre-tile probe at open, `TileLookup::{Found(Vec<u8>), Missing}`, identity decompression asserted (a tile still starting `1f 8b` is refused), content-derived `archive_id` (FNV-1a over length + first 64 KiB + title)
- [x] `src-tauri/src/chart_store.rs` implemented — `<app_local_data>/charts/` with `active.json` (`.part` + rename), versioned `chart-<archive_id>.pmtiles`, `.staging` / `.obsolete` via `db::sweep_staging` (reused), `db::flush_to_disk` / `db::write_durably` (reused, `#[allow(dead_code)]` removed), `RwLock<Option<Arc<ChartArchive>>>` snapshot-before-I/O, orphan sweep once an archive opens, every branch logged
- [x] `src-tauri/src/chart_api.rs` implemented — `get_chart_status`, `activate_chart_archive` (validated by `file_ops::absolute_path`, fed by the existing `pickFile`), `read_chart_tile` → `tauri::ipc::Response` (Missing ⇒ zero-length; stale `archive_id` ⇒ zero-length + one log line; no archive/failure ⇒ `Err`), `chart:changed` broadcast, work in `spawn_blocking`; registered in `lib.rs` with **no capability change**
- [x] DTO mirrors in `src/types.ts` (`ChartBounds`, `ChartArchiveInfo`, `ChartStatus`, `EMPTY_CHART_STATUS`)
- [x] Guarded bridge helpers in `src/chart.ts` (`getChartStatus`, `activateChartArchive`, `readChartTile`, `onChartChanged`) over `safeInvokeDetailed` / `safeListen`
- [x] `cargo test --lib`: **110 passed, 0 failed** (was 92) — 10 in `chart::tests` (header + metadata, Found/Missing, identity decompression, zoom-range refusal, bad magic, MLT refusal, brotli refusal, no-layers refusal, identity changes with content, tile-coordinate cross-check) and 8 in `chart_store::tests` (fresh store reason, activation + pointer, swap + retire, idempotent re-activate, refused archive leaves the active one, reopen loads pointer, sweep keeps live `.part`, orphan removal)
- [x] Gates run: `cargo check --all-targets` exit 0 (zero warnings) · `cargo test --lib` 110 passed · `npx tsc --noEmit` exit 0 · `npm run build` OK (`78 modules`, `dist/assets/index-CVgMBdJF.js` 278.57 kB) · `npm run check:settings` OK
- [x] Phase 2 close-out loop complete — `ocr review` failed with the same provider error (`provider "OpenRouter" is set but not configured in providers section`); the new Rust/TypeScript was self-reviewed (findings fixed: a `ChartStore::tile` helper that was test-only and therefore a dead-code warning, an unused `TileLookup` import, a needless full-status recomputation per failed tile request → `unavailable_reason()`, and a partial `.part` copy now removed on a failed copy) with every gate re-run green after the last change; memory-bank updated; Milestone Checkpoint commit made

**Phase 2 gate log (exact):**
```
cargo check exit=0                                   (zero warnings)
test result: ok. 110 passed; 0 failed; 0 ignored     (was 92)
tsc exit=0
Settings parity OK — 6 sections agree
npm run build → 78 modules transformed, built in 902ms
```

## Phase 3 — Offline MapLibre v6 View, CSP & PoC Sign-Off

- [x] MapLibre v6 wired with named imports (`Map`, `setWorkerUrl`) and explicit `?url` worker (`setWorkerUrl(workerUrl)` at module scope); `addProtocol` read from the runtime namespace because `dist/maplibre-gl.d.ts` (6.22.0) does not declare it — `registerChartProtocol()` returns `false` and the view names the gap when it is missing. Vite emits the worker as `dist/assets/maplibre-gl-worker-Cz3vIE41.mjs` (524.62 kB)
- [x] Tiles served via `routepro-tile://{archive_id}/{z}/{x}/{y}` (archive id = content-derived cache key) through the guarded bridge (`src/chartProtocol.ts` → `src/chart.ts` → `read_chart_tile`)
- [x] Glyphs served via `routepro-tile://glyphs/{fontstack}/{range}.pbf`, **zero-length** on unheld ranges; embedded Noto Sans Regular `0-255` PBF (76,580 bytes, OFL 1.1) in `src-tauri/assets/glyphs/`; `chart_glyphs.rs` unit tests cover held/unheld/malformed/unknown-stack
- [x] Token-driven styling in `src/chartStyle.ts` (tokens via `getComputedStyle`; layers filtered by `archive.vector_layers`), rebuilt on theme changes and archive swaps
- [x] Non-throwing `transformRequest` logging wired in `ChartView.tsx`
- [x] Strict CSP applied — `default-src 'self'`, `connect-src ipc: http://ipc.localhost`, `worker-src 'self' blob:`, no external `http(s)`; `devCsp` derived from the allocated port in `scripts/dev-port.mjs::devCspFor` and injected through the `.dev/` overlay
- [x] No-archive state verified live — `chart: store ready … — no chart archive has been installed yet`, map still created, status reason surfaced to the view
- [x] Invalid-archive error banner + log entry — refusal paths unit-tested (bad magic, MLT, brotli, no layers, corrupt pointer); a BOM'd `active.json` was observed refused with a logged reason and is now tolerated + tested
- [x] Live archive swap — **partially verified**: `activate` swap/retire/orphan logic covered by 9 `chart_store` tests; a seeded swap was exercised through the real app log. A swap **during panning** needs operator confirmation (interactive, Rule 6)
- [x] Zero external network requests — no `http(s)` origin in either CSP, `transformRequest` logs any, `attributionControl: false`; the live log shows no CSP violation and no map error. DevTools network panel check remains operator-owed
- [x] Full gates run: `npx tsc --noEmit` exit 0 · `npm run build` OK (`78+` modules, worker emitted) · `npm run check:tokens` OK · `npm run check:settings` OK · `cargo check --all-targets` exit 0 · `cargo test --lib` **115 passed, 1 ignored** (+ the ignored opt-in run against the real archive: 1 passed)
- [x] Phase 3 close-out loop complete — `ocr review` failed with the same provider error (`provider "OpenRouter" is set but not configured in providers section`); self-review findings fixed (a nested ternary in `ChartView`, a stale `App.tsx` doc comment describing the removed hero, a test-only `ChartStore::tile` helper removed in Phase 2, the BOM pointer tolerance added with a test); every gate re-run green; memory-bank updated; final PoC Milestone Checkpoint commit made
- [x] PoC readiness statement written — `tile-sandbox-eval/README.md` §7: **PASS on every measured check**; `V004__chart_archives.sql` is ready to be the first post-gate commit (pointer row + `is_active` + epoch stamp; `chart_api.rs` unchanged; the three-place Rule 11 change is SQL file + `MIGRATIONS` entry + the schema test), and abandoning the gate needs no migration undone because none was written. Operator-owed before shipping: visual paint, hand pan/zoom, swap during pan, DevTools network panel, packaged run with the adapter disabled.

**Phase 3 gate log (exact):**
```
tsc exit=0
Token parity OK — 90 declarations across 2 token block(s) match.
Settings parity OK — 6 sections agree
npm run build → dist/assets/maplibre-gl-worker-Cz3vIE41.mjs 524.62 kB, built in 727ms
cargo check exit=0
cargo test --lib → 115 passed; 0 failed; 1 ignored
RP_CHART_ARCHIVE=… cargo test --lib -- --ignored sandbox_archive → 1 passed
tauri:dev log → active archive 3a94bee41069ec66 … served its first tile over IPC z9/87/205, 1279 byte(s)
```

## Phase 4 — Low-Zoom Offline Backdrop, Zoom-Out Fallback & Coverage Outlines

- [x] Natural Earth `ne_110m_land.geojson` (public domain, 127 features, extent `[-180, -90, 180, 83.64513]`) staged under `tile-sandbox-eval/scratch/backdrop/` (gitignored; pipeline input only)
- [x] `scripts/chart-pipeline/build-backdrop.mjs` created and exercised — `src-tauri/resources/backdrop/land-110m.pmtiles` **97,571 bytes** (95.3 kB), MVT/gzip, z0–4, layer `land`, header bounds `[-180, -85, 180, 83.64513]`, clip scan clean, 400,000-byte budget held
- [x] `scripts/chart-pipeline/validate-backdrop.mjs` created and passing — 11/11: verify, header (mvt · gzip · z0–4 · world bounds), `land` only, z0 127 features, z2 land 9 features, z3 open-ocean empty, bounds = Mercator-clamped source extent, size budget
- [x] `scripts/chart-pipeline/tools.mjs` gained shared `scanClipNotices` (used by `convert-enc.mjs` and `build-backdrop.mjs`); `validate-archive.mjs` exports `lonLatToTile`, `runBinary`, `cellExtent`; converter re-run — 8 layers, 1,948 features, archive gate PASSED
- [x] `src-tauri/src/chart_backdrop.rs` — `BACKDROP_RESOURCE`, `ChartBackdrop::load` over `ChartArchive::open`, info/reason/snapshot, once-only first-tile log; 4 tests (planted fixture, missing resource, corrupt resource, first-tile log)
- [x] `src-tauri/src/chart_store.rs` — `ChartCoverage` DTO, `ChartStatus.coverage`, `installed_coverage()` (header bounds per installed archive, corrupt skipped with a logged reason); 2 tests (rows + `is_active` + bounds alignment; corrupt skip)
- [x] `src-tauri/src/chart_api.rs` — backdrop state on all three commands, `routed_tile` (active → backdrop → stale/no-archive), `with_backdrop`, out-of-range backdrop zoom answers empty; 6 tests
- [x] `src-tauri/src/lib.rs` — `mod chart_backdrop`, `resource_dir()` lookup at setup, managed `Arc<ChartBackdrop>`; `src-tauri/tauri.conf.json` — `bundle.resources: ["resources/backdrop/land-110m.pmtiles"]` (no capability change)
- [x] `src/types.ts` — `ChartCoverage` mirror, `ChartStatus` + `EMPTY_CHART_STATUS` fields (`backdrop`, `backdrop_reason`, `coverage`)
- [x] `src/chartStyle.ts` — unified `buildChartStyle(chart, backdrop, coverage)`, `coverageFeatureCollection`, `backdrop-land` fill and two coverage line layers (tokens only)
- [x] `src/components/ChartView.tsx` — live `CoverageState` (`in` / `below-scale` / `outside`), warning `Badge`, inline `Toast`, click-only **Return to chart** `Button`, `aria-label`; `src/App.css` gained `.chart-view__actions` (layout only)
- [x] `src/chartProtocol.ts` and `src/chart.ts` unchanged — the backdrop rides the existing `routepro-tile://{archive_id}/{z}/{x}/{y}` protocol
- [x] `V004__chart_archives.sql` not created; `MIGRATIONS` untouched; DB schema remains version 3
- [x] Packaged check (`npm run tauri build`) — Finished 2 bundles: MSI 6,017,024 B, NSIS 4,357,494 B, exe 10,555,904 B; `src-tauri/target/release/resources/backdrop/land-110m.pmtiles` (97,571 B) sits beside the exe; a packaged binary run logged `chart backdrop: ready — 1b9892eaf8d0e014 "land-110m" (97571 bytes, z0-4)`, `dashboard window booted — http://tauri.localhost/`, backdrop served `z4/2/6` and the chart archive served `z9/86/205`
- [x] Phase 4 close-out: `ocr delegate` pass over `96c6ee3..6615bd0` — 14 reviewable / 20 total files, 4 rule groups (JS/TS · default · Rust · JSON); report `tile-sandbox-eval/06-backdrop-delegate-review.md`; L1 (redundant `zoom` listener) and L2 (dead background filter branch) fixed in the follow-up commit; `ocr review` failed with the same OpenRouter provider error and is recorded verbatim in the report
- [ ] Operator-owed (Rule 6, from README §8): visual paint, zoom-out by hand, Return to chart, theme toggle out of coverage (M1), no-archive backdrop, glyph check at z14 (M2), packaged binary with the adapter off

**Phase 4 gate log (exact):**
```text
node scripts/chart-pipeline/check-tools.mjs          → 6/6, exit 0
build-backdrop.mjs --land …                          → 127 feature(s); clip-warning scan clean; archive 97,571 bytes; size gate 97,571 <= 400,000
validate-backdrop.mjs --archive … --source …         → Backdrop data gate PASSED (11/11 checks)
convert-enc.mjs --cells US5CA1LC,US4CA1ER            → 8 layers, 1,948 features; validate-archive → Archive data gate PASSED
npx tsc --noEmit                                     → exit 0
npm run check:tokens                                 → Token parity OK — 90 declarations across 2 token block(s) match
npm run check:settings                               → Settings parity OK — 6 sections agree
npm run build                                        → 85 modules transformed, built in 1.64 s
cargo check --all-targets                            → exit 0, zero warnings
cargo test --lib                                     → 128 passed; 0 failed; 1 ignored
tauri:dev log → chart backdrop: ready — 1b9892eaf8d0e014 "land-110m" (97571 bytes, z0-4)
tauri:dev log → chart backdrop: served its first tile over IPC — z4/2/6, 267 byte(s)
tauri:dev log → zero ERROR/WARN/map-error/failed lines; chart archive 3a94bee41069ec66 served z9/87/205
tauri build → Finished 2 bundles (msi 6,017,024 B · nsis 4,357,494 B · exe 10,555,904 B)
packaged run → chart backdrop: ready — 1b9892eaf8d0e014 "land-110m" (97571 bytes, z0-4)
packaged run → dashboard window booted — http://tauri.localhost/ · backdrop z4/2/6 · chart z9/86/205
```

## Delegate Review — `ocr delegate` pass over `cd5c397..2f6b486` (2026-12-17)

- [x] `ocr delegate preview --from cd5c397 --to 2f6b486` — 22 reviewable / 34 total files, `mode: range`, `merge_base: cd5c397`
- [x] `ocr delegate rule` over the 22 files — 6 rule groups captured (default · package.json · JS/TS · Cargo.toml · Rust · json)
- [x] Review performed by the host agent against those rule bodies + the sandbox constraints; report saved to `tile-sandbox-eval/05-delegate-review.md`
- [x] **H1** (High) production CSP blocked the embedded docs window's inline scripts → `script-src 'self' 'unsafe-inline'` in `tauri.conf.json`, rationale recorded in the README §5
- [x] **M1** (Medium) a theme toggle re-centred the map → `shownArchiveRef` gates `jumpTo`
- [x] **M3** (Medium) a corrupt archived file blocked that archive permanently → existing file is validated and replaced; test `a_corrupt_archived_file_is_replaced_by_a_fresh_copy`
- [x] **L1–L4, L8** (Low) fixed — README `.000` sizes, `archive_identity` prefix read, `findCellFile` moved to `tools.mjs`, redundant `.gitignore` globs removed, NOAA credit in the chart note
- [x] Gates re-run after the fixes: `check-tools` 6/6 · `validate-archive` PASSED · `convert-enc` 759,777 bytes · `tsc` 0 · `check:tokens` OK · `check:settings` OK · `npm run build` 0 · `cargo check --all-targets` 0 · `cargo test --lib` **116 passed, 1 ignored** · ignored gate 1 passed
- [ ] Owed to an operator (from the review): **zoom to z14** so a symbol layer requests glyphs (**M2** — the glyph round-trip is still unexercised live), and open the 📚 docs window in a packaged build to confirm it renders dark under the relaxed script policy (**H1**); `npm run tauri build` was not re-run after the CSP change

## Phase 5 — Multi-Tile Stitching Verification & Overlap Precedence (2026-12-17)

- [x] Pre-fix measurements: harbor-cell tile coverage z13 `9/9` tiles (69,812 B, 1,810 features) and z14 `25/25` (82,440 B, 1,929 features); GDAL PMTiles `EXTENT=4096` / `BUFFER=80` confirmed from `ogrinfo --format PMTiles`; decoded geometry spans `x[-80,4176] y[-80,4176]` (buffered edges); adjacent tile pairs share point features horizontally and vertically; both cells tiled in full (every layer total = sum of two cells) and 52 exact duplicate feature signatures found in the harbor-footprint tiles (`lndare`, `uwtroc`, `depare`, `obstrn`, `lights` with conflicting `SCAMIN`)
- [x] New gate checks added to `scripts/chart-pipeline/validate-archive.mjs` (shared decoder): adjacent-tile coverage at z13/z14, buffered geometry past the tile extent, shared buffered point features across both seams, zero duplicated cell features in the harbor overlap; seam line now prints measured usage bands. Run against the pre-fix archive: **FAILED only** the overlap check (52 duplicates)
- [x] `scripts/chart-pipeline/convert-enc.mjs` — S-57 usage-band precedence: read `DSID_INTU` per cell via `ogrinfo` (harbor 5, approach 4); clip lower-band cell with `ogr2ogr -clipsrc` to the traced extent difference (valid single-ring WKT because the hole shares the west edge); refuse partial/same-band/overlapping-hole cases with a reason; keep `LIGHTS` `SECTR1`/`SECTR2` so the two sector records at one position stay distinct
- [x] `scripts/chart-pipeline/tools.mjs` — `cellExtent` moved here (imported by `validate-archive.mjs`, `validate-backdrop.mjs`, `convert-enc.mjs`) and new `cellUsageBand`; no duplicate helper copies
- [x] Rebuilt archive (scratch, gitignored): **650,910 bytes**, **1,642 features**, 8 layers — depare 76 + 31 = 107, lndare 24, depcnt 75 + 49 = 124, lights 2, bcnsp 1, uwtroc 61, obstrn 2, soundg 832 + 489 = 1,321; clip scan clean; id `f9ad96db76ef5473`; title `Santa Barbara Island (S-57 ENC)` preserved via `--name`; `validate-archive.mjs` → **Archive data gate PASSED (15/15 checks)**
- [x] `src-tauri/src/chart.rs` — new unit test `adjacent_tiles_are_served_independently`; new opt-in ignored gate `sandbox_archive_serves_every_tile_over_the_harbour_cell` (z13 9 tiles, z14 25 tiles, all `Found` non-empty); both ignored sandbox tests pass with `RP_CHART_ARCHIVE`
- [x] Live native check: rebuilt archive installed into the local charts folder (pointer `chart-f9ad96db76ef5473.pmtiles`); `npm run tauri:dev` logged `active archive f9ad96db76ef5473 "Santa Barbara Island (S-57 ENC)" (650910 bytes, z9-15)`, protocol registered, map created, style built, chart first tile `z9/87/205` (1,283 bytes), backdrop `z4/2/6` (267 bytes); **0** ERROR/WARN/map-error/failed/CSP/external URL lines across 26 new log lines; `db: schema version 3`
- [x] Evidence and proposal docs: `tile-sandbox-eval/README.md` §9; `tile-sandbox-eval/07-chart-archive-selection-proposal.md` (options by region, state/sector, catalog/cell code, staged hybrid recommendation; self-critique; **no selection UI or V004 implemented**); memory-bank `progress.md` / `decisionLog.md` / `mistakes.md` updated
- [x] `ocr delegate preview` + `ocr delegate rule` + host review over this Phase 5 change, report `tile-sandbox-eval/08-stitching-delegate-review.md`, findings fixed and gates re-run — 5 reviewable / 11 total files (`convert-enc.mjs`, `tools.mjs`, `validate-archive.mjs`, `validate-backdrop.mjs`, `chart.rs`), 2 rule groups (JS/TS · Rust); **D1** dead `extentRing` helper removed, **D2** `differenceWkt` now refuses an unclosed traced ring; gates re-run green (archive re-check byte-identical SHA-256)
- [x] Milestone Checkpoint: Phase 5 work commit plus delegate-review follow-up commit, evidence bodies, staged-file inspection, `git cat-file commit HEAD` verified (0 CR bytes); hashes reported to the user, not stored
- [ ] Operator-owed (Rule 6, README §9): visual seam check across z13/z14 tile boundaries (translucent `depare`/`depcnt` overdraw risk, `lndare` edges), harbor-footprint overlap single-cell rendering and the scale transition at the harbor boundary, `depcnt`/`soundg` labels at z14 (glyph M2), live panning across tiles, DevTools network panel empty, packaged binary with the adapter disabled
- [ ] Not run: `npm run tauri build` (no app runtime/bundle-CSP/resource change — scripts and tests only; the packaged check remains the Phase 4 result)

**Phase 5 gate log (exact):**
```text
node scripts/chart-pipeline/check-tools.mjs                 → 6/6 checks, exit 0
convert-enc.mjs --cells US5CA1LC,US4CA1ER --name "…"        → 8 layers, 1,642 features; clip-warning scan clean; archive 650,910 bytes
validate-archive.mjs --archive … --cells US5CA1LC,US4CA1ER  → Archive data gate PASSED (15/15 checks)
  pre-fix archive on the same gate                          → FAILED: 1 check (52 duplicate features in the overlap)
validate-backdrop.mjs --archive … --source …                → Backdrop data gate PASSED (11/11 checks)
npx tsc --noEmit                                            → exit 0
npm run check:tokens                                        → Token parity OK — 90 declarations across 2 token block(s) match
npm run check:settings                                      → Settings parity OK — 6 sections agree
npm run build                                               → 85 modules transformed, built in 872ms
cargo check --all-targets                                   → exit 0, zero warnings
cargo test --lib                                            → 129 passed; 0 failed; 2 ignored (was 128 passed, 1 ignored)
RP_CHART_ARCHIVE=… cargo test --lib -- --ignored sandbox_archive → 2 passed; 0 failed
tauri:dev log → active archive f9ad96db76ef5473 "Santa Barbara Island (S-57 ENC)" (650910 bytes, z9-15)
tauri:dev log → f9ad96db76ef5473 served its first tile over IPC — z9/87/205, 1283 byte(s)
tauri:dev log → 26 new lines, 0 ERROR/WARN/map-error/failed/CSP/external URL; db: schema version 3
```

## Phase 6 — Nautical Colour & Contrast Refinement (2026-12-17)

- [x] Audited every layer in `src/chartStyle.ts` in both themes using token values and measured blend/contrast ratios (sea, `depare` tiers, `lndare`, `depcnt` + label, `soundg` + label, `uwtroc`, `obstrn`, `lights`, `bcnsp`, `backdrop-land`, coverage outlines): found light-theme `lndare` almost equal to the sea, light-theme `lights` ring invisible because `accent` == `accent-bright`, low-contrast `depcnt` in light theme, 10px labels with 1px halos, and no consistent hazard rim
- [x] Refinements applied in `src/chartStyle.ts` only, token-derived values only (no raw hex; `theme.css` untouched): 5-tier monotonic `depare` progression (0.32/0.24/0.16/0.10/0.06 at `DRVAL1` 5/10/30/100, shallow-vs-deep contrast 1.78 dark / 1.49 light); `lndare` fill `border` + `border-strong` outline; `depcnt` `text-dim` 0.6→1.0px 0.7 opacity; `depcnt-label` 11px `text` + 1.5 sea halo; `soundg` 0.9 opacity / `soundg-label` 11px + 1.5 halo; `uwtroc`/`obstrn` danger family with 0.8 sea rim; `bcnsp` 1.0 rim; `lights` `text` ring (visible in both themes); `backdrop-land` `border` 0.42 with soft outline; active coverage outline `accent` 2.0 solid, inactive `border-strong` dash 6-4
- [x] `buildChartStyle` stays pure over its arguments; `ChartView.tsx` untouched, so the `M1` no-recentre-on-theme fix is preserved
- [x] Gates: `npx tsc --noEmit` exit 0 · `npm run check:tokens` 90 declarations match (theme.css unchanged) · `npm run check:settings` 6 sections agree · `npm run build` exit 0, 85 modules, built in 625 ms (`index-B3slMz7s.js` 1,377.97 kB; CSS unchanged 102.23 kB)
- [x] Native smoke (`npm run tauri:dev`): `style built for archive f9ad96db76ef5473`, map created, chart tile `z9/87/205` (1,283 bytes), backdrop `z4/2/6` (267 bytes), 26 new log lines with **0** ERROR/WARN/map-error/failed/CSP/external URL lines; `db: schema version 3`
- [x] Evidence docs: `tile-sandbox-eval/README.md` §10; memory-bank `progress.md` / `decisionLog.md`
- [x] `ocr delegate preview` + `ocr delegate rule` + host review over this Phase 6 change, report `tile-sandbox-eval/09-style-delegate-review.md`, findings fixed and gates re-run — 1 reviewable / 5 total files (`src/chartStyle.ts`), 1 rule group (JS/TS); **S1** added the token-choice rationale (`--border` land fill; single depth hue) to the module header; gates re-run green, built JS asset hash unchanged
- [x] Milestone Checkpoint commit `style(chart): refine nautical layer contrast and depth hierarchy` plus delegate-review follow-up commit, evidence bodies, staged-file inspection, `git cat-file commit HEAD` verified (0 CR bytes); hashes reported to the user, not stored
- [ ] Operator-owed visual checks (Rule 6): dark & light themes side-by-side over the Santa Barbara harbor + approach boundary; `z13–14` seam overdraw check on `depare`/`depcnt`; `z14+` sounding-label readability and glyph round-trip (M2); hazard/navaid hierarchy over contours; active coverage outline vs backdrop land; packaged binary
- [ ] Not run: `npm run tauri build` (front-end style only); Rust files, `chartProtocol.ts`, `chart.ts`, `santa-barbara.pmtiles` and `V004` untouched; no chart modes, settings, drawers or layer toggles added

**Phase 6 gate log (exact):**
```text
npx tsc --noEmit              → exit 0
npm run check:tokens          → Token parity OK — 90 declarations across 2 token block(s) match
npm run check:settings        → Settings parity OK — 6 sections agree
npm run build                 → 85 modules transformed, built in 625ms; index-B3slMz7s.js 1,377.97 kB; CSS 102.23 kB unchanged
tauri:dev log → style built for archive f9ad96db76ef5473; chart z9/87/205 1,283 B; backdrop z4/2/6 267 B
tauri:dev log → 26 new lines, 0 ERROR/WARN/map-error/failed/CSP/external URL; db: schema version 3
```

## Phase 7 — S-52 Day / Dusk / Night palette + night-vision dimmer (2026-12-18)

- [x] **Route A palette:** 16 `--chart-*` tokens in `src/styles/theme.css` (day in `:root`, dusk and night in `[data-chart-scheme="dusk"]` / `[data-chart-scheme="night"]`), mirrored identically into `docs-site/src/css/tokens.css`; `npm run check:tokens` 90 → **130 declarations across 4 token blocks**. 12 values quoted from tile57's `colortables.json` (S-101 `colorProfile.xml`); provenance recorded in `memory-bank/decisionLog.md` (IHO catalogue licence position) and two measured own values: night rim `CHWHT` `#364147` (2.00:1 on black), dusk/night text neutrals (`#dde7ec` / `#aab7bf`, chartplotter `textColor`)
- [x] **`src/chartPalette.ts` (new, pure — no DOM, no MapLibre, no colour literal):** `ColorScheme`, `CHART_TOKEN_ROLES`, `ChartPalette`, `ChartDisplay` / `DEFAULT_CHART_DISPLAY`, `BRIGHTNESS_PRESETS` (Full/80%/60%), `brightnessRange` / `clampBrightness` / `withScheme` (night = `{1,1}`), `dim`, `ensureContrast`, `resolvePalette` with measured floors (text 7, rim/landEdge 2, hazard/navaid/light 1.5, land 1.15, contour 1.25, tiers 1.04 shallow ≥ mid ≥ deep), `haloFor`, `contrastRatio`
- [x] **`src/chartStyle.ts`:** `applyChartScheme` / `readChartPalette`, palette-parameterised `buildChartStyle(chart, backdrop, coverage, palette)`, **opaque S-52 `depare` tiers** (`DRVAL1` → DEPVS / DEPMS / DEPMD / DEPDW = the sea), `applyStylePaint` (`setPaintProperty` only, `map.getLayer` guard)
- [x] **`ChartView.tsx`:** local `ChartDisplay` (no props, `applyTheme` gone from the chart path), `[status, scheme]` owns `setStyle`, rAF-coalesced / `isStyleLoaded()`-deferred paint-only effect, `shownArchiveRef` / `jumpTo` untouched (M1), two `RadioGroup`s + night note + scheme in the aria-label and facts note
- [x] **Gate:** `scripts/check-chart-palette.mjs` (`npm run check:palette`) and the shared `scripts/css-blocks.mjs` that `check-token-parity.mjs` now imports (one parser, two gates). The new gate caught two real bugs before the commit (ink restore overwriting the re-contrasted text; a 0.5-luminance halo threshold under the night ink)
- [x] Gates: `npx tsc --noEmit` exit 0 · `npm run check:tokens` 130 across 4 blocks · `npm run check:settings` 6 sections agree · `npm run check:palette` OK · `npm run build` exit 0, 86 modules, built in 2.04 s (`index-B578iWY1.js` 1,383.08 kB; CSS 103.30 kB)
- [x] Native smoke (`npm run tauri:dev`): `style built for archive f9ad96db76ef5473 (day)`, `view centred on archive f9ad96db76ef5473` once, chart tile `z9/87/205` (1,283 bytes), backdrop `z4/2/6` (267 bytes), 26 new log lines with **0** ERROR/WARN/map-error/failed/CSP/external URL lines
- [x] Evidence docs: `memory-bank/progress.md` / `decisionLog.md`; this page
- [x] `ocr delegate preview --commit 9963b94` → **11 reviewable / 15 total** files; `ocr delegate rule` → 3 rule groups (JS/TS, CSS/default, `package.json`); `ocr review --audience agent` failed with the recorded OpenRouter provider error. Report: `tile-sandbox-eval/10-chart-palette-delegate-review.md`. Host review fixed **P1** (ref write during render → `useLayoutEffect` sync) and **P2** (unexplained casts in `applyStylePaint` / `readChartPalette`); gates re-run green (`tsc` 0, `check:palette` OK, `check:tokens` 130/4, vite build 86 modules, `index-BSguaPc6.js` 1,383.11 kB, CSS 103.30 kB unchanged)
- [ ] Operator-owed (Rule 6 — no input automation in this session): click Day → Dusk → Night and the dimmer presets for one `[chart] palette applied scheme=… brightness=…` line per change and no repeated `view centred` line; visual pass Day/Dusk/Night side-by-side at `z9`/`z13`/`z14`, hazard/navaid rim legibility at night, dimmer minimum on each scheme
- [ ] Not run: `npm run tauri build` (packaged pass); no `src-tauri/`, `V004`, `capabilities/default.json`, `chartProtocol.ts`, `chart.ts` or `AppSettings` change; no new dependency or primitive

**Phase 7 gate log (exact):**
```text
npx tsc --noEmit              → exit 0
npm run check:tokens          → Token parity OK — 130 declarations across 4 token block(s) match
npm run check:settings        → Settings parity OK — 6 sections agree
npm run check:palette         → Chart palette OK — 3 schemes, 12 scheme roles + 4 fixed tokens, 3 dimmer presets, 1.04 tier floor
npm run build                 → 86 modules transformed, built in 2.04s; index-B578iWY1.js 1,383.08 kB; CSS 103.30 kB
tauri:dev log → style built for archive f9ad96db76ef5473 (day); chart z9/87/205 1,283 B; backdrop z4/2/6 267 B
tauri:dev log → 26 new lines, 0 ERROR/WARN/map-error/failed/CSP/external
```

## Phase 8 — Instrument-panel & telemetry conventions (2026-12-18)

- [x] **Conventions codified:** `ui-standards.md` §7 (telemetry vs. alert badges; zero-reflow readouts; floating HUD discipline; scheme-safe chrome) + two pre-flight checklist items + the `Badge` inventory row narrowed to "actionable states, faults and warnings only"; `MASTER_GUARDRAILS.md` Rule 7 bullet; `.cline/rules/tauri-standards.md` Rule 7 bullet
- [x] **Facts bar → telemetry:** `ChartView.tsx` renders title / ID / zoom range / compression as plain text with hairline `--border` dividers and a teal 7 px soundings lamp (`aria-hidden`); the 5 read-only `Badge`s removed, the 3 warning `Badge`s kept (`Below chart scale`, `Outside chart coverage`, `No chart archive`). `AppStatusBar.tsx` mode readout demoted to plain text (`app__statusbar__mode`) — `Badge` left with the offline-preview warning flag only
- [x] **Zero-reflow readouts:** `font-variant-numeric: tabular-nums` + fixed `ch` slots on `.app__statusbar__counter` (10ch), `.app__statusbar__stat-value` (min 5ch), `.app__statusbar__mode` (min 10ch), `.chart-view__fact-value` and every HUD slot (lat 9ch / lon 10ch / zoom 4ch / scale 13ch)
- [x] **Floating cursor HUD:** `.chart-hud` capsule in a new `.chart-view__map-frame` wrapper — a sibling of the MapLibre container, `pointer-events: none`, inset `--space-3`, `aria-hidden="true"`, rAF-coalesced `mousemove` / `mouseout` / `move` writing `textContent` through 4 refs (no React state per pointer event, cleanup cancels the rAF); reads `--chart-sea` / `--chart-text` / `--chart-rim` (scheme-following; the dimmer repaints map layers only)
- [x] **`src/chartTelemetry.ts` (new, pure):** `formatLatitude` / `formatLongitude` (DD°MM.M′N|S / DDD°MM.M′E|W, fixed 9 / 10 chars, carry-safe rounding), `formatZoom` (4 chars), `metresPerPixel`, `scaleDenominator` (96 dpi CSS reference), `formatScale` (2-sig-fig `1:N`, monotonic in zoom), `TELEMETRY_PLACEHOLDER` `—`
- [x] **Gate:** `scripts/check-chart-telemetry.mjs` (`npm run check:telemetry`) — formatting invariants, placeholder-not-zero, CSS mechanics (`pointer-events: none`, `tabular-nums`, `ch` slots, `--chart-*` chrome, no raw colour literal), Badge-for-warnings rule. Host review fixed **P1** (rAF assertion was satisfied by the pre-existing dimmer effect → anchored on `hudFrame = requestAnimationFrame(`)
- [x] Gates: `npx tsc --noEmit` exit 0 · `npm run check:tokens` 130/4 · `npm run check:palette` OK · `npm run check:settings` 6 · `npm run check:telemetry` OK · `npm run build` exit 0, 87 modules, 796 ms (`index-CVAWTUyN.css` 105.30 kB; `index-D3EMSQXr.js` 1,386.60 kB) · `cargo check --all-targets` exit 0, zero warnings · `cargo test --lib` 129 passed, 0 failed, 2 ignored
- [x] Native smoke (`npm run tauri:dev`, fresh controlled session): 26 new log lines — settings loaded, `dev server reachable at localhost:1420`, db schema v3, archive `f9ad96db76ef5473` active, `dashboard window booted`, `[chart] MapLibre map created`, `view centred` once, `style built … (day)`, chart tile z9/87/205 (1,283 B), backdrop z4/2/6 (267 B); **0** ERROR/WARN/map-error/failed/CSP/external lines. (The operator's earlier live dev session HMR-logged one transient `TELEMETRY_PLACEHOLDER is not defined` while the import edit had not yet landed; the next reload recovered — see `memory-bank/mistakes.md` §24 and the controlled smoke baseline.)
- [x] Evidence docs: `memory-bank/progress.md` / `decisionLog.md` / `mistakes.md` §24; this page
- [x] `ocr delegate preview` (workspace) → **6 reviewable / 9 total** files; `ocr delegate rule` → 3 groups (package.json, CSS/default, JS/TS); `ocr review` failed with the recorded OpenRouter provider error; report `tile-sandbox-eval/11-chart-telemetry-delegate-review.md`; **P1** fixed; gates re-run green (`tsc` 0, `check:telemetry` OK)
- [ ] Operator-owed (Rule 6 — no input automation here): visual pass — facts row plain text + dividers + soundings lamp, cursor capsule bottom-left updating lat/lon and zoom/scale, click-through over the map, capsule re-themes Day/Dusk/Night, status-bar long-value stability
- [ ] Not run: `npm run tauri build`; no `src-tauri/`, `V004`, `capabilities/default.json`, `chartProtocol.ts`, `chart.ts`, `src/types.ts` or `AppSettings` change; no new dependency, token or UI primitive

**Phase 8 gate log (exact):**
```text
npx tsc --noEmit              → exit 0
npm run check:tokens          → Token parity OK — 130 declarations across 4 token block(s) match
npm run check:palette         → Chart palette OK — 3 schemes, 12 scheme roles + 4 fixed tokens, 3 dimmer presets, 1.04 tier floor
npm run check:settings        → Settings parity OK — 6 sections agree across tabs.ts, settings_window.rs, SettingsWindow.tsx and the pane barrel (default: appearance)
npm run check:telemetry       → Chart telemetry OK — lat 33°17.4′N · lon 118°16.2′W · zoom 09.0 · scale 1:970,000; HUD pointer-events:none + tabular-nums + ch slots + --chart-* chrome; Badge reserved for warnings.
npm run build                 → 87 modules transformed, built in 796 ms; index-CVAWTUyN.css 105.30 kB; index-D3EMSQXr.js 1,386.60 kB
cargo check --all-targets     → exit 0, 0 warnings (Finished dev profile in 2.96s)
cargo test --lib              → 129 passed; 0 failed; 2 ignored
tauri:dev log → 26 new lines; dashboard window booted — http://localhost:1420/; style built for archive f9ad96db76ef5473 (day); chart z9/87/205 1,283 B; backdrop z4/2/6 267 B; 0 ERROR/WARN/map-error/failed/CSP/external
```

## Phase 8.1 — HUD layout & nautical scale bar (2026-12-18)

- [x] **Dedicated HUD surface token (Route A):** `--chart-hud-surface` in `src/styles/theme.css` — day `#ffffff` (`:root`), dusk `#0f1b21`, night `#0e1519` — mirrored into `docs-site/src/css/tokens.css` (`check:tokens` 130 → **133 declarations across 4 blocks**); registered as `hudSurface` in `CHART_TOKEN_ROLES` + `CHROME_ROLES` (`check:palette` **13 scheme roles + 4 fixed tokens**); measured ink 21.00 / 13.94 / 8.98:1 and rim 7.04 / 4.19 / 1.76:1 on the surface
- [x] **Centered capsule + slot order:** `.chart-hud` at `inset-inline-start: 50%` + `transform: translateX(-50%)` on the bottom `--space-3` inset; markup reads **Zoom | Lat | Lon | Scale**; `tabular-nums`, fixed `ch` slots, `pointer-events: none`, `aria-hidden` unchanged
- [x] **Nautical scale bar:** MapLibre v6 `ScaleControl({ unit: "nautical" })` mounted at `bottom-left` in `ChartView.tsx` (`ScaleControlOptions.unit`, default `maxWidth: 100`); `.chart-view__map .maplibregl-ctrl.maplibregl-ctrl-scale` styled in `App.css` from `--chart-hud-surface` / `--chart-text` / `--chart-rim` (+ `pointer-events: none`, `--space-3` inset), inline width untouched
- [x] **Gate updated:** `scripts/check-chart-telemetry.mjs` — centered HUD declarations, surface-token ground, scale-bar rule tokens + no raw colour, Zoom | Lat | Lon | Scale markup order, `ScaleControl` nautical/bottom-left mount
- [x] Gates: `npx tsc --noEmit` exit 0 · `npm run check:tokens` 133/4 · `npm run check:palette` OK (13 scheme roles + 4 fixed) · `npm run check:telemetry` OK · CSS structure + bundle audit clean (scale selector + 3 surface declarations emitted; no mis-scoped `.ui-` selectors) · `npm run build` exit 0, 87 modules, 586 ms (`index-DVGEEBhb.css` 105.81 kB; `index-BSmFWbni.js` 1,388.31 kB; docs 40 files / 0.88 MB)
- [x] Native smoke (`npm run tauri:dev`, fresh controlled session after stopping the stale dev tree): 26 new log lines — `dashboard window booted`, `[chart] MapLibre map created`, `view centred` once, `style built for archive f9ad96db76ef5473 (day)`, chart `z9/87/205` (1,283 B), backdrop `z4/2/6` (267 B); **0** ERROR/WARN/map-error/failed/CSP/external
- [x] Evidence docs: `memory-bank/progress.md` / `decisionLog.md` / `activeContext.md`; `.cline/rules/ui-standards.md` §7.3/§7.4; this page
- [ ] Operator-owed (Rule 6 — no input automation here): visual pass — centered capsule + slot order, Day/Dusk/Night capsule + scale-bar re-theming, scale-bar width tracking zoom, scale-bar drag-through, narrow-width overlap between capsule (~410 px) and bottom-left scale bar below ~650 px
- [ ] Not run: `npm run tauri build`; no `src-tauri/`, migration, capability, dependency or UI primitive change

**Phase 8.1 gate log (exact):**
```text
npx tsc --noEmit              → exit 0
npm run check:tokens          → Token parity OK — 133 declarations across 4 token block(s) match
npm run check:palette         → Chart palette OK — 3 schemes, 13 scheme roles + 4 fixed tokens, 3 dimmer presets, 1.04 tier floor
npm run check:settings (build)→ Settings parity OK — 6 sections agree across tabs.ts, settings_window.rs, SettingsWindow.tsx and the pane barrel (default: appearance)
npm run check:telemetry       → Chart telemetry OK — lat 33°17.4′N · lon 118°16.2′W · zoom 09.0 · scale 1:970,000; HUD centered + pointer-events:none + tabular-nums + ch slots + --chart-hud-surface chrome; nautical ScaleControl styled from the same tokens; Badge reserved for warnings.
npm run build                 → 87 modules transformed, built in 586 ms; index-DVGEEBhb.css 105.81 kB; index-BSmFWbni.js 1,388.31 kB; docs 40 files / 0.88 MB
tauri:dev log                 → 26 new lines; 0 ERROR/WARN/map-error/failed/CSP/external
```

## Phase 9 — Left floating setup drawer (2026-12-18)

- [x] **`ContextDrawer` variants (one drawer vocabulary):** `side` (`left` mirrors hairline + grip tab), `placement` (`flow` default / `overlay` floating in the positioned parent), `width` (`panel` 420/720 · `rail` 56 · `rail-expanded` 224 · `section` 320, all gated on `open`), `onBack` / `backLabel` leading chevron, `showMaximize`, `header` override (`null` hides)
- [x] **`SetupDrawer.tsx` (new):** 3-state reducer `closed → rail (icons | expanded) → section` with `returnRailMode`; left-edge `<button>` handle with `setPointerCapture` and 8 px click/drag threshold (+ suppressed follow-up click); hover `--border-strong`, `:focus-visible` `--accent-bright`, native `title` tooltip; `Esc` ladder `section → rail → closed` (listener only while open, skips `defaultPrevented`); focus restoration to handle / back chevron / rail entry; six honest stub sections (Display, Depths, Text & Symbols, Charts, Vessel Setup, WRT Settings)
- [x] **Mounted on the chart surface:** `ChartView` renders `<SetupDrawer />` inside `.chart-view__map-frame` as a sibling of the MapLibre container (overlay never resizes the canvas); `ChartDisplay` stays local to `ChartView`
- [x] **CSS (tokens only, flat rules):** `.context-drawer--left`, `--overlay` (+ anchored left/right radius), `--w-rail` / `--w-rail-expanded` / `--w-section`, rail head/body padding, `.context-grip--left` mirror + hover/focus borders, `.setup-drawer__handle` (`touch-action: none`), `setup-drawer__rail-head` / `__entry` / `__label`
- [x] **Rules/docs:** `ui-standards.md` §1 class list + §4d table (`ContextDrawer` variants, `SetupDrawer` row, mounted-by-`ChartView` exception); `MASTER_GUARDRAILS.md` Rule 7 bullet (`setup-drawer__*`, `context-grip*`, SetupDrawer mounted exception); `memory-bank/` + this page
- [x] Gates: `npx tsc --noEmit` exit 0 · `npm run check:tokens` 133/4 (unchanged) · `npm run check:palette` OK (13 scheme roles + 4 fixed) · `npm run check:settings` 6 · `npm run check:telemetry` OK · CSS structure clean · bundle audit: 10 new selectors + 20 new rules, no raw colour, no mis-scoped `.ui-` selectors · `npm run build` exit 0, **89 modules** (was 87), 588 ms (`index-CQAYLiEe.css` 107.77 kB; `index-D597bM5d.js` 1,395.70 kB; docs 40 files / 0.88 MB)
- [x] Native smoke (`npm run tauri:dev`, fresh controlled session after stopping the operator's live dev tree — mistakes §24): 26 new log lines (1,165 → 1,191) — `dashboard window booted`, `[chart] MapLibre map created`, `view centred` once, `style built for archive f9ad96db76ef5473 (day)`, chart `z9/87/205` (1,283 B), backdrop `z4/2/6` (267 B); **0** ERROR/WARN/map-error/failed/CSP/external. Tree stopped afterwards
- [x] Delegate review: `ocr delegate preview` → 4 reviewable / 4 total (+526/−29); `ocr delegate rule` → 2 groups (CSS / TS); `ocr review --audience agent` failed with the recorded OpenRouter config error; report `tile-sandbox-eval/12-setup-drawer-delegate-review.md`; **P1** nested ternaries fixed (if/else header row + `drawerWidthFor` helper); gates re-run green
- [ ] Operator-owed (Rule 6 — no input automation here): visual/interaction pass — handle click vs drag threshold, hover/focus/tooltip, rail icons ↔ expanded, section open/back/close, Esc ladder, focus restoration, Day/Dusk/Night legibility, overlap of the open overlay with the bottom-left scale bar / centered HUD capsule at narrow widths
- [ ] Not run: `npm run tauri build`; no `src-tauri/`, migration, capability, `AppSettings`, dependency or token change; `ChartDisplay` stays local to `ChartView`

**Phase 9 gate log (exact):**
```text
npx tsc --noEmit              → exit 0
npm run check:tokens          → Token parity OK — 133 declarations across 4 token block(s) match
npm run check:palette         → Chart palette OK — 3 schemes, 13 scheme roles + 4 fixed tokens, 3 dimmer presets, 1.04 tier floor
npm run check:settings        → Settings parity OK — 6 sections agree across tabs.ts, settings_window.rs, SettingsWindow.tsx and the pane barrel (default: appearance)
npm run check:telemetry       → Chart telemetry OK — lat 33°17.4′N · lon 118°16.2′W · zoom 09.0 · scale 1:970,000; HUD centered + pointer-events:none + tabular-nums + ch slots + --chart-hud-surface chrome; nautical ScaleControl styled from the same tokens; Badge reserved for warnings.
npm run build                 → 89 modules transformed, built in 588 ms; index-CQAYLiEe.css 107.77 kB; index-D597bM5d.js 1,395.70 kB; docs 40 files / 0.88 MB
tauri:dev log                 → 26 new lines (1,165 → 1,191); 0 ERROR/WARN/map-error/failed/CSP/external
```

## Phase 10 — Display setup section + adaptive nautical ruler (2026-12-18)

- [x] **Display wired into `SetupDrawer`:** `SetupDisplaySection.tsx` (new) renders the Day / Dusk / Night `RadioGroup` and the brightness `Slider`; `SetupDrawer` takes `display` + `onDisplayChange` from `ChartView` (`ChartDisplay` stays owned by `ChartView`, paint-only, M1 preserved). The on-screen `.chart-view__controls` row and its Night note were removed; the top facts/actions bar and the data note stay in normal flow.
- [x] **Brightness slider (safe floor):** `BRIGHTNESS_PRESETS` / `BrightnessPreset` removed; `chartPalette.ts` exports `BRIGHTNESS_STEP` (0.05) and `BRIGHTNESS_PERCENT_MIN/MAX/STEP` (35 / 100 / 5) derived from `BRIGHTNESS_MIN` / `BRIGHTNESS_MAX`; slider range 35–100%, `withScheme` is the single clamp, Night disables it at 100% with the honest note.
- [x] **New `Slider` UI primitive (Rule 7 §5):** `src/components/ui/Slider.tsx` — native `<input type="range">` inside the shared `ui-field`/`FieldHeader` chrome, fixed `tabular-nums` readout (4ch, `aria-hidden`), `aria-valuetext`, `ui-slider*` styles in `ui.css` (tokens only), exported from the barrel; inventories updated in `MASTER_GUARDRAILS.md` Rule 7, `tauri-standards.md` Rule 7, `ui-standards.md` §4 (+ mounted note) and `memory-bank/decisionLog.md`.
- [x] **Full-brightness bailout (`Alt+Shift+B`):** `ChartView` window `keydown` — ignores `defaultPrevented` / repeats, requires `altKey && shiftKey && !ctrlKey && !metaKey` and `event.code === "KeyB"`, logs `[chart] brightness bailout — restored 100% from N%`, sets `withScheme(scheme, BRIGHTNESS_MAX)`; only touches `display` (paint-only effect; no `setStyle`, no `jumpTo`), avoids MapLibre pan/zoom keys, listener cleaned up; documented in the Display section hint.
- [x] **Rail legibility:** `.setup-drawer__entry` min-block-size 40px, `.setup-drawer__glyph` `var(--text-lg)`, `.setup-drawer__label` `var(--text-sm)` — 56 px icon rail intact.
- [x] **Adaptive nautical ruler (replaces `ScaleControl`):** `chartTelemetry.ts` gains `METRES_PER_NAUTICAL_MILE` (1852), `nauticalMilesPerPixel`, `formatNauticalMiles`, `nauticalScaleBar` (1-2-5 × 10ⁿ, `null` when unstateable or `< CHART_SCALE_MIN_WIDTH_PX` 48), `CHART_SCALE_MAX_SPAN_RATIO` (0.4), `CHART_SCALE_SEGMENTS` (4). `ChartView` renders `.chart-scale` as a sibling of the MapLibre container (`aria-hidden`, label + 4 `.chart-scale__seg` spans), measures the gap between the ruler's left edge and the centered `.chart-hud` capsule via `ResizeObserver` on `.chart-view__map-frame` (plus `move` for pan/zoom), caps at 40% of the frame, writes `style.inlineSize` + label text imperatively in an rAF (cancelled on cleanup), hides via `data-empty`. `App.css` `.chart-scale*` rules use `--chart-hud-surface`, `--chart-text`, `--chart-rim` only, `pointer-events: none`, alternating `:nth-child(even)` rim segments; the `.maplibregl-ctrl-scale` override and `ScaleControl` import/mount are gone.
- [x] **Gates updated:** `check-chart-palette.mjs` checks the 35–100% step-5 grid (floor > 0, every step survives day/dusk clamp, Night clamps to 1, ceiling on grid); `check-chart-telemetry.mjs` checks the nautical helpers, `.chart-scale*` CSS tokens/no raw colour/`visibility: hidden`, no `ScaleControl`, `ResizeObserver` on the frame, 4 segments, `aria-hidden`, `SetupDrawer` props, no `chart-view__controls`, bailout wiring and `Alt+Shift+B` documented in `SetupDisplaySection`.
- [x] **Rules/docs:** `.cline/rules/ui-standards.md` §1 (`chart-scale*`), §4 (`Slider`), §4d (`SetupDrawer` wired Display + props), §7.3/§7.4 (adaptive ruler discipline + chrome + gate scope); `MASTER_GUARDRAILS.md` Rule 7; `.cline/rules/tauri-standards.md` Rule 7; `memory-bank/` + this page.
- [x] Gates: `npx tsc --noEmit` exit 0 · `npm run check:tokens` 133/4 (unchanged) · `npm run check:palette` OK — 3 schemes, 13 scheme roles + 4 fixed tokens, **35–100% dimmer (step 5%)**, 1.04 tier floor · `npm run check:settings` 6 · `npm run check:telemetry` OK (ruler 10 nm, adaptive ResizeObserver) · CSS brace depth 0 (theme/ui/App) · bundle audit: new selectors emitted, `chart-view__controls` + scale override gone, no raw colour in `.chart-scale`/`.ui-slider` blocks, no mis-scoped `.ui-` selectors, JS carries `Alt+Shift+B` · `npm run build` exit 0, **91 modules** (was 89), 638 ms (`index-Cn01TGTf.css` 109.87 kB; `index-CkcX5I4C.js` 1,396.88 kB; docs 40 files / 0.88 MB)
- [x] Native smoke (`npm run tauri:dev`, fresh controlled session after stopping the operator's live dev tree — mistakes §24): **26 new log lines** (1,385 → 1,411) — `dashboard window booted — http://localhost:1420/`, `[chart] MapLibre map created`, `view centred on archive f9ad96db76ef5473` once, `style built … (day)`, backdrop `z4/2/6` (267 B), chart `z9/87/205` (1,283 B); **0** ERROR/WARN/map-error/failed/CSP/external. Controlled tree stopped afterwards
- [x] Delegate review: `ocr delegate preview` → **11 reviewable / 14 total (+774/−174)**; `ocr delegate rule` → 2 groups (JS/TS · CSS/default); `ocr review --audience agent` failed with the recorded OpenRouter config error; report `tile-sandbox-eval/13-display-scale-delegate-review.md`; **P1** slider track/thumb geometry fixed (`block-size: 6px`, thumb −5 px with `border-box`) and gates re-run green
- [ ] Operator-owed (Rule 6 — no input automation here): visual/interaction pass — Display section Day/Dusk/Night + slider floor at 35% (never black), Night slider disabled at 100% + note, `Alt+Shift+B` with the map focused (and no recentre), rail glyph/label legibility in 56 px / 224 px states, ruler tracking zoom/pan, hiding under ~48 px / narrow frames, Day/Dusk/Night re-theming, no overlap with the centered HUD capsule
- [ ] Not run: `npm run tauri build`; no `src-tauri/`, migration, capability, `AppSettings`, dependency or token change; `ChartDisplay` stays in `ChartView`; full-bleed canvas extents deferred to the next phase

**Phase 10 gate log (exact):**
```text
npx tsc --noEmit              → exit 0
npm run check:tokens          → Token parity OK — 133 declarations across 4 token block(s) match
npm run check:palette         → Chart palette OK — 3 schemes, 13 scheme roles + 4 fixed tokens, 35–100% dimmer (step 5%), 1.04 tier floor
npm run check:settings        → Settings parity OK — 6 sections agree across tabs.ts, settings_window.rs, SettingsWindow.tsx and the pane barrel (default: appearance)
npm run check:telemetry       → Chart telemetry OK — lat 33°17.4′N · lon 118°16.2′W · zoom 09.0 · scale 1:970,000 · ruler 10 nm; HUD centered + pointer-events:none + tabular-nums + ch slots + --chart-hud-surface chrome; adaptive ResizeObserver nautical ruler; Badge reserved for warnings.
npm run build                 → 91 modules transformed, built in 638 ms; index-Cn01TGTf.css 109.87 kB; index-CkcX5I4C.js 1,396.88 kB; docs 40 files / 0.88 MB
tauri:dev log                 → 26 new lines (1,385 → 1,411); 0 ERROR/WARN/map-error/failed/CSP/external
```

## Phase 11 — Full-bleed chart extents, frameless scale ruler & chart status bar (2026-12-18)

- [x] **Frameless nautical ruler:** `.chart-scale` loses padding / border / border-radius / `--chart-hud-surface` plate; keeps `--chart-text` ink, `pointer-events: none`, `aria-hidden` and the alternating `--chart-rim` / `--chart-hud-surface` tick segments. Label bold (`--weight-semibold` 600) with scheme-scoped halo (`--chart-halo-light` Day; `--chart-halo-dark` under `[data-chart-scheme="dusk"]` / `"night"`). No new token
- [x] **Full-bleed chart:** `.app { height: 100% }`; `.workspace` centring/padding removed; `.chart-view` `flex: 1 1 auto` column (`min-height: 0`); `.chart-view__map-frame` `position: relative; flex: 1 1 auto; min-block-size: 0`; `.chart-view__map` `position: absolute; inset: 0` (no border / radius / `clamp()`); notices overlay the frame (`.chart-view__notices`, top-right, shrink-to-fit, `z-index: 100` < drawer 500). Retired `.chart-view__bar` + `.chart-view__note`
- [x] **Archive actions → `Charts` in `SetupDrawer`:** new `SetupChartsSection.tsx` (record rows: Chart / ID / Zoom / Tiles / Data / Soundings / Datum / Layers / Palette / Source; coverage sentence; `Return to chart` when not in coverage; `Install` / `Swap chart archive…`). `SetupDrawer` takes `chart: SetupChartArchive`; `charts` stub removed (4 stubs remain)
- [x] **Status bar → chart telemetry strip (Option 1):** `Ready.`, `Theme` and `Workspace` readouts removed; left = warning `Badge` flags (offline preview + chart warnings); right = steady chart telemetry (title · ID · zoom range · tiles · soundings lamp) plain text + hairline `app__statusbar__divider`s, `tabular-nums`, fixed `ch` slots; live Zoom/Lat/Lon/Scale stay on the HUD capsule
- [x] **Status contract:** `StatusState = { left, center: StatusMessage | null, chart: { flags, stats } }`; `right` removed; `postChart` added (unconditional replace); `postIdle` narrowed to `left`/`center` with nullable-centre guard; `resetToIdle` → `center: null`; `StatusStat.lamp?: boolean`
- [x] **Pure composition:** `chartTelemetry.ts` — `ChartCoverageState`, `coverageNotice` (moved from `ChartView`), `chartStatusTelemetry(archive, coverage)` with flags typed `variant: "warning"` and stats in fixed order (`chart-title | chart-id | chart-zoom | chart-tiles | chart-soundings`), empty stats when no archive
- [x] **Gate (`check-chart-telemetry.mjs`):** chart-status composition checks; frameless ruler (negative plate/border/radius, bold label, light/dark halo rules); full-bleed map (`absolute`, `inset: 0`, no border-radius, no `clamp(`); retired selectors absent; status-bar divider/lamp + tabular/ch slots; `ChartView` no `Badge` + `postChart` + notices overlay + updated `SetupDrawer` props; `AppStatusBar` flags/stats/no mode; `App` no `Ready.`/Theme; `SetupDrawer` → `SetupChartsSection` (no stub)
- [x] **Rules/docs:** `.cline/rules/ui-standards.md` §1/§4d/§7; `MASTER_GUARDRAILS.md` Rule 7; `.cline/rules/tauri-standards.md` Rule 7; `src/modes.ts` comment; `memory-bank/decisionLog.md`, `progress.md`, `activeContext.md`; this page
- [x] Gates: `npx tsc --noEmit` exit 0 · `npm run check:tokens` 133/4 (unchanged) · `npm run check:palette` OK (13 scheme roles + 4 fixed) · `npm run check:settings` 6 · `npm run check:telemetry` OK · CSS structure clean (theme depth 1, ui/App depth 2 = `@media`/keyframes only) · bundle audit clean (retired selectors absent; frameless `.chart-scale`; absolute `.chart-view__map`; dusk/night halo rules emitted) · `npm run build` exit 0, **91 modules** (`index-B-wjq3yp.css` 109.55 kB; `index-B_tVXisU.js` 1,398.86 kB; docs 40 files / 0.88 MB) · `cargo check --all-targets` exit 0 · `tauri:dev` smoke 26 new lines (1,727 → 1,753), 0 ERROR/WARN, controlled tree stopped
- [ ] Operator-owed (Rule 6 — no input automation here): visual/interaction pass — edge-to-edge canvas with no rounded cutout, bold frameless ruler legible Day/Dusk/Night and clearing the centred HUD capsule + left-edge grip, display section + Charts section install/swap/return actions, status strip content + warning badges (below-scale / outside / none), no reflow while panning/zooming, narrow-window truncation, `Alt+Shift+B` with the map focused (no recentre)
- [ ] Not run: `npm run tauri build`; no `src-tauri/`, migration, capability, `AppSettings`, dependency or token change; no live readouts in the strip (priority/eviction deferred)

**Phase 11 gate log (exact):**
```text
npx tsc --noEmit              → exit 0
npm run check:tokens          → Token parity OK — 133 declarations across 4 token block(s) match
npm run check:palette         → Chart palette OK — 3 schemes, 13 scheme roles + 4 fixed tokens, 35–100% dimmer (step 5%), 1.04 tier floor
npm run check:settings        → Settings parity OK — 6 sections agree across tabs.ts, settings_window.rs, SettingsWindow.tsx and the pane barrel (default: appearance)
npm run check:telemetry       → Chart telemetry OK — lat 33°17.4′N · lon 118°16.2′W · zoom 09.0 · scale 1:970,000 · ruler 10 nm; HUD centered + pointer-events:none + tabular-nums + ch slots + --chart-hud-surface; frameless adaptive ResizeObserver ruler (bold label, scheme halo); full-bleed map; status strip chart telemetry (flags as Badges, stats as plain text + dividers); "Ready." / mode / Theme readouts retired.
npm run build                 → 91 modules transformed, built in 1.52 s; index-B-wjq3yp.css 109.55 kB; index-B_tVXisU.js 1,398.86 kB; docs 40 files / 0.88 MB
cargo check --all-targets     → exit 0 (Finished dev profile, no warnings)
tauri:dev log                 → 26 new lines (1,727 → 1,753); 0 ERROR/WARN/map-error/failed/CSP/external
```


### Phase 11 follow-up — visual regression fix + delegate review (2026-12-18)

- [x] **Root cause (measured in the native webview via temporary guarded-log diagnostics, removed):** `.chart-view__map { position: absolute; inset: 0 }` (0,1,0) lost the cascade to `maplibre-gl.css`'s `.maplibregl-map { position: relative }` (0,1,0, emitted after `App.css` because it is imported in `ChartView.tsx`) → map container measured **900×0** (`mapPos=relative mapH=0px`), canvas collapsed; the HUD/ruler/notices/drawer are siblings and rendered
- [x] **Fix:** positioning moved to `.chart-view__map-frame > .chart-view__map { position: absolute; inset: 0 }` (0,2,0, order-independent); `.chart-view__map { overflow: hidden; background: var(--surface-sunken) }`; gate asserts the compound selector + `inset: 0` and no border/radius/`clamp(`. After: `frame=900x621 map=900x621 canvas=1125x776 mapPos=absolute mapH=621.2px`, tiles `z9/87/205` 1,283 B + backdrop `z4/2/6` 267 B
- [x] **SetupDrawer verified in the same webview:** handle hit-test → the handle `BUTTON`; rail `56×621` visible, rail hit-test → a rail entry; Charts section `320×621` with rows (`Chart Santa Barbara Island (S-57 ENC)`, `ID`, `Zoom`, `Tiles`, …); back → rail `56×621`; Display section `320×621`; `z-index: 500` above HUD/scale (auto) and `.chart-view__notices` (100); map unchanged after transitions; no `status.tsx` / `ChartView` effect clears or blocks the initial render
- [x] **Delegate review 14:** `ocr delegate preview` → **10 reviewable / 17 total (+987/−341)**; `ocr delegate rule` → 2 groups (JS/TS · CSS/default); `ocr review --audience agent` failed with the recorded OpenRouter config error; report `tile-sandbox-eval/14-full-bleed-delegate-review.md`
- [x] **Findings fixed:** P1 map cascade (above); P2 `SetupChartsSection` hardcoded claims → `Type` from `archive.tile_type`, `Soundings` = `present (SOUNDG.DEPTH)` / `none recorded`; P3 `status.tsx` header + `StatusTone` docs updated (three writers, `center: null` idle). Accepted-with-reason: `modes.ts` kept as the fork rail vocabulary (tree-shaken), drawer observation, pre-existing `chartStyle` attribution string, literal `z-index: 100`/`min(420px, …)` on `.chart-view__notices`, StrictMode cleanup double-run
- [x] Gates (after fixes): `npx tsc --noEmit` exit 0 · `npm run check:tokens` 133/4 · `npm run check:palette` OK · `npm run check:settings` 6 · `npm run check:telemetry` OK · CSS structure depth 1/2/2 + braces balanced · bundle audit: compound map rule (0,2,0) at 35145 before `.maplibregl-map` (0,1,0) at 37940; retired selectors absent; 10 pre-existing descendant `.ui-` pairs · `npm run build` exit 0, **91 modules** (`index-CuCpoKtQ.css` 109.59 kB; `index-CCCJ7Iba.js` 1,398.86 kB; docs 40 files / 0.88 MB) · `cargo check --all-targets` exit 0 · `tauri:dev` controlled smoke 26 new lines (1,893 → 1,919), 0 ERROR/WARN, controlled tree stopped
- [ ] Operator-owed (Rule 6): visual pass of the live chart (edge-to-edge canvas at 900×621, tiles painted, ruler/HUD/drawer over the map), light + dark theme; `npm run tauri build` not re-run

**Phase 11 follow-up gate log (exact):**
```text
npx tsc --noEmit              → exit 0
npm run check:tokens          → Token parity OK — 133 declarations across 4 token block(s) match
npm run check:palette         → Chart palette OK — 3 schemes, 13 scheme roles + 4 fixed tokens, 35–100% dimmer (step 5%), 1.04 tier floor
npm run check:settings        → Settings parity OK — 6 sections agree across tabs.ts, settings_window.rs, SettingsWindow.tsx and the pane barrel (default: appearance)
npm run check:telemetry       → Chart telemetry OK — lat 33°17.4′N · lon 118°16.2′W · zoom 09.0 · scale 1:970,000 · ruler 10 nm; HUD centered + pointer-events:none + tabular-nums + ch slots + --chart-hud-surface; frameless adaptive ResizeObserver ruler (bold label, scheme halo); full-bleed map; status strip chart telemetry (flags as Badges, stats as plain text + dividers); "Ready." / mode / Theme readouts retired.
npm run build                 → 91 modules transformed, built in 630 ms; index-CuCpoKtQ.css 109.59 kB; index-CCCJ7Iba.js 1,398.86 kB; docs 40 files / 0.88 MB
cargo check --all-targets     → exit 0
tauri:dev log                 → 26 new lines (1,893 → 1,919); 0 ERROR/WARN/map-error/failed/CSP/external
```


## Phase 12 — Chrome Consolidation & Setup Audit (2026-12-18)

- [x] **Header retired:** `MainHeader.tsx` deleted; `.app__topbar` / `.app__title` / `.app__title-mark` removed from `App.css`; `App.tsx` renders `.workspace` (full-bleed chart) + `AppStatusBar` only. Documented snippets updated (`AppShell.tsx`, `UnitConverterModal.tsx`, `status.tsx`, `AGENTS.md`, `README.md`, `ui-standards.md` §4d, user-help pages)
- [x] **Workspace section (new):** `SetupWorkspaceSection.tsx` — Settings… (`openSettings("appearance")`), Vessel settings… (`"vessel"`), Support… (`"support"`), About… (`"about"`), Documentation… (`onOpenDocs`); `SetupDrawer` takes `workspace: SetupWorkspaceActions`; callbacks flow `App.tsx → ChartView` explicit props
- [x] **Setup audit:** six-section vocabulary → three wired (Display, Charts, Workspace) + two honest stubs (Depths, Text & Symbols); Vessel Setup folded into Workspace → Settings → Vessel; WRT Settings trimmed; `SettingsModal.tsx` (deleted 81ef797) remains archived — no SetupModal ever existed in this repo
- [x] **Persisted display (Option B):** `AppSettings` gains `chart_scheme` + `chart_brightness` (Rust `settings.rs`: `CHART_SCHEMES`, `BRIGHTNESS_MIN` 0.35, `BRIGHTNESS_MAX` 1.0, `theme_for_scheme`, `normalized()` clamps + Night lock + derives `theme`; container `#[serde(default)]` keeps legacy `settings.json` loadable); `types.ts` mirror + `DEFAULT_SETTINGS`; five new Rust tests
- [x] **UI theme follows the chart scheme:** `themeForScheme` (`chartPalette.ts`, day→light, dusk/night→dark) ↔ Rust `theme_for_scheme`; `App.tsx` owns `ChartDisplay`, applies `applyTheme`, flips chrome optimistically in the same frame, persists via `apply_settings` (200 ms trailing debounce for the slider; reply adopted/clamped); `ChartView` takes `display` / `onDisplayChange` / `onOpenSettings` / `onOpenDocs`, keeps paint-only + M1, `Alt+Shift+B` via callback, 35% floor + Night lock unchanged
- [x] **Appearance pane:** Day / Dusk / Night `RadioGroup` (writes `chart_scheme`; Rust derives theme + clamps brightness); standalone `Switch` now documented unmounted
- [x] **Notices:** page notice stack retired — settings errors post to the status-bar centre via `postMessage` (not `postIdle`), offline preview stays flag + message, `openSettings` failure pushes a persistent danger Toast
- [x] **Gates:** `check-chart-telemetry.mjs` asserts retired header selectors absent, App wiring (`themeForScheme`, ChartView props), Workspace section wired, WRT/Vessel entries absent; `check-chart-palette.mjs` asserts `themeForScheme` + Rust/TS mirror + clamp constants
- [x] **Rules/docs:** `ui-standards.md` §4/§4d/§7; `MASTER_GUARDRAILS.md` Rule 7; `tauri-standards.md` Rule 7; `README.md`; `AGENTS.md`; user-help pages; `docs-site` bundle rebuilt (40 files / 0.88 MB)
- [x] **Delegate review 15:** `ocr delegate preview` → **17 reviewable / 24 total (+614/−310)**; `ocr delegate rule` → 2 groups (JS/TS · CSS/default); `ocr review --audience agent` failed with the recorded OpenRouter config error; report `tile-sandbox-eval/15-chrome-consolidation-delegate-review.md`; fixed P1 nested ternary, P1 error hidden by `active` tone (postMessage), P2 un-dismissible settings error (Toast), P3 doc references
- [x] Gates: `npx tsc --noEmit` exit 0 · `npm run check:tokens` 133/4 · `npm run check:palette` OK (13 + 4; theme mirror) · `npm run check:settings` 6 · `npm run check:telemetry` OK · CSS depth 1/2/2 braces balanced · bundle audit clean (retired header selectors absent; no mis-scoped `.ui-`; MainHeader absent from JS) · `npm run build` exit 0, **91 modules** (`index-CWamiG8a.css` 109.14 kB; `index-w7nybucD.js` 1,400.01 kB; docs 40 files / 0.88 MB) · `cargo check --all-targets` exit 0 zero warnings · `cargo test --lib` **134 passed, 0 failed, 2 ignored** · `tauri:dev` controlled smoke 25 new lines (2,055 → 2,080), 0 ERROR/WARN, tree stopped
- [ ] Operator-owed (Rule 6): visual/interaction pass — no top bar, drawer Workspace section buttons open the right windows/pane, Day→light / Dusk→dark chrome flip across dashboard + Settings window + native frame, brightness persists after restart (settings.json carries chart_scheme/chart_brightness), Alt+Shift+B with map focused; `npm run tauri build` not re-run
- [ ] Not run: `npm run tauri build`; no migration, capability, dependency or token change

**Phase 12 gate log (exact):**
```text
npx tsc --noEmit              → exit 0
npm run check:tokens          → Token parity OK — 133 declarations across 4 token block(s) match
npm run check:palette         → Chart palette OK — 3 schemes, 13 scheme roles + 4 fixed tokens, 35–100% dimmer (step 5%), 1.04 tier floor; themeForScheme day→light, dusk/night→dark mirrored in settings.rs
npm run check:settings        → Settings parity OK — 6 sections agree across tabs.ts, settings_window.rs, SettingsWindow.tsx and the pane barrel (default: appearance)
npm run check:telemetry       → Chart telemetry OK — retired header (app__topbar) gone; persisted display + derived UI theme; SetupDrawer Workspace section wired; "Ready." / mode / Theme readouts retired.
npm run build                 → 91 modules transformed, built in 642 ms; index-CWamiG8a.css 109.14 kB; index-w7nybucD.js 1,400.01 kB; docs 40 files / 0.88 MB
cargo check --all-targets     → exit 0, zero warnings
cargo test --lib              → 134 passed, 0 failed, 2 ignored
tauri:dev log                 → 25 new lines (2,055 → 2,080); 0 ERROR/WARN/map-error/failed/CSP/external; controlled tree stopped
```


## Phase 13 — Light-Mode Grip Contrast + Catalog-First Chart Management v1 (2026-12-18)

- [x] **13A — grip contrast:** `.ui-btn.context-grip` strengthened from tokens only
      (`background: var(--surface-card)`, `border-color: var(--border-strong)`,
      `box-shadow: var(--shadow-raised)`, hover `var(--accent)`); no `[data-theme]` branch; measured
      border 1.20:1 → 2.08:1 on the Day sea `#c9edff` (dark 1.72/2.03 → 2.36/2.77);
      `check-chart-telemetry.mjs` asserts the declarations and the absence of a raw colour / theme
      branch
- [x] **Migrations:** `V004__chart_archives.sql` (inventory + single active flag via partial unique
      indexes `chart_archives_one_active` / `chart_archives_one_per_entry`; no SQL CHECK on `kind`)
      and `V005__chart_catalog.sql` (`chart_catalog` + `chart_catalog_entries`, nullable `bytes`);
      both registered in `MIGRATIONS`; `db.rs` schema tests expect version 5
- [x] **Rust modules:** `chart_manifest.rs` (manifest validation, `KNOWN_KINDS` = `s57-pmtiles`
      installable + `raster-tiles`/`bathymetry`/`radar` reserved; reserved `url` source refused with
      a reason), `chart_inventory.rs` (all SQL; `ON CONFLICT(archive_id)` upsert — a test proved
      `INSERT OR REPLACE` would silently delete a conflicting active row), `chart_catalog.rs`
      (filters + dry-run plan + age/install-state), `chart_acquire.rs` (containment via
      `file_ops::safe_relative_path` + canonicalize, SHA-256/size verification, staged copy),
      `chart_catalog_api.rs` (5 async commands in `spawn_blocking`); `chart_store.rs` rewritten
      around the DB inventory (legacy `active.json` migrated once and never rewritten, multi-install
      retention, one-transaction row+rename install, orphan sweep against every inventory file);
      `sha2 = "0.11"`; `write_durably` + its test removed with the pointer writer
- [x] **Settings:** `chart_stale_after_days` in `AppSettings` (`STALE_DAYS_MIN/MAX/DEFAULT` =
      0/3650/180, clamp in `normalized()`, container `serde(default)` keeps legacy JSON loadable);
      3 new Rust tests; TS mirror (`DEFAULT_SETTINGS` 180); Settings → Appearance numeric field
      (digits-only guard)
- [x] **Guarded door + types:** `src/chart.ts` gains `getChartCatalog`, `importChartCatalog`,
      `previewChartCatalogInstall`, `installChartCatalogEntries`, `activateInstalledChart` over
      `safeInvokeDetailed`; `src/types.ts` mirrors every DTO (snake_case), `ChartKind`,
      `ChartCoverage` gains kind/installed/catalog-issued, `ChartStatus.active_kind`
- [x] **UI:** `ChartCatalogModal.tsx` (`Modal size="lg"`, backdrop 8000 > drawer 500) opened from
      `SetupDrawer` → Charts (`SetupChartsSection`: `Chart catalog…`, `Install chart archive
      file…`, `Kind` row, `Return to chart`); Region / Scale band `Combobox`, Install status
      `RadioGroup`, "In current map view" captured via `captureViewBounds`, "Stale only"; multi-select
      + "Select all shown" + Clear; explicit Review → dry-run summary (count, approximate size with
      unknown counts, overwrites, already installed, blocked); installed list with `Use`; `Spinner`
      never `Progress`; no timer; `chart-catalog__*` token-only layout classes in `App.css`;
      `Modal`/`Checkbox`/`Combobox`/`Spinner` leave the unmounted list
- [x] **Reservations:** `CHART_STYLE_SLOTS` + `CHART_STYLE_SLOT_ORDER` in `chartStyle.ts`
      (`underlay-raster`, `chart-base`, `overlay-radar`, `overlay-vectors`); `buildChartStyle`
      composes layer groups through the slot order; no behaviour change
- [x] **Gate:** `scripts/check-chart-catalog.mjs` (`npm run check:catalog`) — migrations, kind mirror,
      staleness mirror, 5 commands registered + called through the door, no `fetch`/`invoke` leaks,
      no network crates, UI wiring + primitives-only + no inline style/raw colour, style slots,
      CSS layout classes, `ui-standards.md` listing
- [x] **Delegate review 16:** `ocr delegate preview` → 28 reviewable / 31 total (+4807/−553);
      `ocr delegate rule` → 3 groups; `ocr review --audience agent` failed with the recorded
      OpenRouter provider error; host fixes D1–D4 (dead re-export, non-atomic catalog read, stale
      section comment, numeric parse); report
      `tile-sandbox-eval/16-chart-catalog-delegate-review.md`
- [x] Gates: `npx tsc --noEmit` exit 0 · `npm run check:tokens` 133/4 · `npm run check:palette` OK
      (13 + 4) · `npm run check:settings` 6 · `npm run check:telemetry` OK · `npm run check:catalog`
      OK · CSS depth 1/2/2 balanced · bundle audit (92 modules; `index-ubYtHb2P.css` 110.17 kB;
      `index-DaRfvg3Q.js` 1,419.79 kB; docs 40 files / 0.88 MB; grip tokens + chart-catalog selectors
      emitted; 5 commands in JS; 7 genuine descendant `.ui-` pairs) · `cargo check --all-targets`
      exit 0 zero warnings · `cargo test --lib` **157 passed, 0 failed, 2 ignored** (was 134) ·
      `tauri:dev` controlled smoke **27 new lines (2,129 → 2,156)**: V004/V005 applied (schema 5),
      legacy `active.json` migrated into `chart_archives`, active archive loaded, chart z9/87/205 +
      backdrop z4/2/6, 0 ERROR/WARN; tree stopped afterwards
- [ ] Operator-owed (Rule 6): visual/interaction pass — grip on Day/Dusk/Night, catalog modal
      (filters, multi-select, Review dry-run, install, Use), staleness field round-trip;
      `npm run tauri build` not re-run
- [ ] Not run: `npm run tauri build`; no capability, token or window change; remote `url` fetch,
      uninstall/remove and a text-search filter are deferred (named)

**Phase 13 gate log (exact):**
```text
npx tsc --noEmit              → exit 0
npm run check:tokens          → Token parity OK — 133 declarations across 4 token block(s) match
npm run check:palette         → Chart palette OK — 3 schemes, 13 scheme roles + 4 fixed tokens, 35–100% dimmer (step 5%), 1.04 tier floor; themeForScheme day→light, dusk/night→dark mirrored in settings.rs.
npm run check:settings        → Settings parity OK — 6 sections agree across tabs.ts, settings_window.rs, SettingsWindow.tsx and the pane barrel (default: appearance).
npm run check:telemetry       → Chart telemetry OK — lat 33°17.4′N · lon 118°16.2′W · zoom 09.0 · scale 1:970,000 · ruler 10 nm; HUD centered + pointer-events:none + tabular-nums + ch slots + --chart-hud-surface; frameless adaptive ResizeObserver ruler (bold label, scheme halo); full-bleed map; status strip chart telemetry (flags as Badges, stats as plain text + dividers); retired header (app__topbar) gone; persisted display + derived UI theme; SetupDrawer Workspace section wired; "Ready." / mode / Theme readouts retired.
npm run check:catalog         → Chart catalog OK — V004/V005 registered; kinds s57-pmtiles/raster-tiles/bathymetry/radar; 5 commands via safeInvokeDetailed; no fetch in src; ChartCatalogModal uses the approved primitives with Spinner (never Progress); style slots underlay-raster → chart-base → overlay-radar → overlay-vectors; staleness preference mirrored.
npm run build                 → 92 modules transformed, built in 663 ms; index-ubYtHb2P.css 110.17 kB; index-DaRfvg3Q.js 1,419.79 kB; docs 40 files / 0.88 MB
cargo check --all-targets     → exit 0, zero warnings (Finished dev profile in 2.68s)
cargo test --lib              → 157 passed; 0 failed; 2 ignored
tauri:dev log                 → 27 new lines (2,129 → 2,156): db applied V004__chart_archives.sql (schema version 4), V005__chart_catalog.sql (schema version 5), schema version 5; chart migrated chart-f9ad96db76ef5473.pmtiles into chart_archives; active archive f9ad96db76ef5473; style built (day); chart z9/87/205 1,283 B; backdrop z4/2/6 267 B; 0 ERROR/WARN; tree stopped
```

## Symbol-pack demand audit — Gulf of America (LA/TX coastal/offshore) (2026-12-18)

- [x] **Eight NOAA ENC cells staged** for the LA/TX audit (public domain, `https://charts.noaa.gov/ENCs/<CELL>.zip`, gitignored under `tile-sandbox-eval/scratch/enc/`): `US5MSYBA` (Mississippi River – New Orleans, band 5), `US5HOUCH` (Houston Ship Channel, 5), `US5CRPBB` (Corpus Christi Ship Channel, 5), `US4TX1MK` (Approaches to Galveston Bay, 4), `US4TX1MM` (Sabine Bank to Heald Bank, 4), `US3LA1BC` (Mississippi Canyon, 3), `US3LA1CD` (Approaches to Mississippi River, 3), `US3TX1DC` (Galveston Bay to Freeport, 3) — 8 cells, **7,723 features, 82 S-57 layers**
- [x] **Audit script** `scripts/chart-pipeline/audit-symbol-demand.mjs` — GDAL 3.12.1 S-57 (`ogrinfo -so -al` per cell; 35 symbol-bearing classes dumped per cell as GeoJSONSeq and parsed in Node); layer/feature histogram, attribute histograms (`BOYSHP×CATLAM×COLOUR`, `CATLIT`, `CATWRK×WATLEV`, `CATOBS`, `CATOFP`, `CATPIP×STATUS`, `CATSPM`, `CATACH`, `CATREA`, `CATMOR`, …), demand mapping with **0 unmapped** features; `--cells/--zoom/--date/--scratch/--manifest/--report`
- [x] **Demand-mapped manifest** `src/assets/symbols/symbol-manifest.json` (`routepro-gulf-symbols` **v1**, schema_version 1, reference_zoom 14) — **81 candidates: 52 core icons** (tier 1: 30, tier 2: 22 — inside the 30–60 target), **24 pruned_zero_hit**, **5 pruned_out_of_region**; every row has `symbol_id`, `tier`, `pivot` (`[0.5, 0.5]`), `tile_hit_count`, `status` plus label/family/feature_count/s57; `tile_hit_count` = distinct z14 Web-Mercator tiles whose cell intersects a mapped feature's bounding box (point = its tile)
- [x] **Measured demand highlights** — `pipeline_active` 3,493 tiles / 665 feat · `safety_fairway` 2,416 / 51 · `pipeline_disused` 2,010 / 805 · `restricted_area` 971 / 7 · `anchorage_area` 418 / 16 · `obstruction_generic` 280 / 381 · `platform_production` 131 / 154 · `wreck_dangerous` 91 / 114 · `obstruction_wellhead` 65 / 66 · `obstruction_fish_haven` 57 / 30 · `platform_generic` 55 / 69; lateral marks 119 (54 buoys + 65 beacons — pillar/stake/pile/conical/can only); lights 213 (green 72, red 60, white 59, yellow 22); platforms 223; wrecks 186; obstructions 548
- [x] **Pruned with evidence** — cardinal buoyage (`BOYCAR`, `BCNCAR`) zero; ice/polar (`BOYICE`, `ICEARE`, `SEAICE`, `ICEBRG`, `OBSTRN CATOBS=8`) zero → `pruned_out_of_region`; zero-hit in-family rows kept as `pruned_zero_hit` (preferred-channel-to-port buoy/beacon, generic lateral fallbacks, safe-water/isolated-danger beacons, wreck without CATWRK, tanker anchorage, rig/FPSO, drying rock, other-colour light, diffuser/crib/ground-tackle, mooring generic, etc.)
- [x] **Gate** `npm run check:symbols` (`scripts/check-symbol-manifest.mjs`) — required fields, unique snake_case ids, pivot bounds, status ⇔ hit/tier consistency, counts block agreement, core count 30–60
- [x] **Evidence** — `tile-sandbox-eval/17-symbol-demand-audit.md` (method, headline results, full layer/feature/attribute/core/pruned tables) + gitignored `tile-sandbox-eval/scratch/symbol-audit/audit-report.json`; `tile-sandbox-eval/README.md` §11; root `README.md`
- [ ] Not done (named): sprites not drawn, no converter whitelist change (`OFSPLF`, `PIPSOL`/`PIPARE`/`PIPOHD`, `FAIRWY`, `ACHARE`, `BOYSAW`, `BOYISD`, `BCNSPP`, `MORFAC`, …), no `chartStyle.ts` sprite wiring

**Symbol audit gate log (exact):**
```text
node scripts/chart-pipeline/audit-symbol-demand.mjs --date 2026-12-18
  → Symbol demand audit — 8 cells, 7723 features, 82 S-57 layers
  → symbols: 81 candidates — core 52 (tier 1 30, tier 2 22), pruned_zero_hit 24, pruned_out_of_region 5
  → manifest: src\assets\symbols\symbol-manifest.json
  → report:   tile-sandbox-eval\scratch\symbol-audit\audit-report.json
npm run check:symbols
  → Symbol manifest OK — pack routepro-gulf-symbols v1, 81 candidates: core 52 (tier 1 30, tier 2 22), pruned_zero_hit 24, pruned_out_of_region 5; 8 sample cell(s), z14 tile hits.
```

## Phase 14 — Original Sprite Pack & Converter Whitelist (2026-12-18)

**Tier 1 + Tier 2 delivered — 52/52 sprites.**

- [x] **Token roles** — `--chart-symbol-port` `#00b74f` / `--chart-symbol-starboard` `#ea5471` /
      `--chart-symbol-special` `#e1e139` / `--chart-area` `#a321a3` with dusk/night values, added to
      `theme.css` + `docs-site/src/css/tokens.css` (parity 145 declarations / 4 blocks),
      `CHART_TOKEN_ROLES`, the dimmer loop, `CONTRAST_FLOORS` (1.5:1) and `check:palette` `FLOORED`;
      palette gate 17 scheme roles + 4 fixed.
- [x] **Tier-1 sprites 30/30** — `src/assets/symbols/svg/*.svg` (24×24, palette tokens + `--chart-halo`
      only) + `src/assets/symbols/sprite-manifest.json` (`view_box`, `pixel_size: 24`,
      `pixel_ratio: 2`, `tint: chart-palette`, counts, tier/pivot).
- [x] **Runtime atlas** — `src/chartSymbols.ts` (`?raw` glob → palette fill → canvas 48 px →
      `addImage` with `pixelRatio: 2`; palette-fingerprint cache; `style.load` wait; `refresh` after
      `setStyle`); `ChartView.tsx` wired on the style effect and the paint/dimmer path.
- [x] **Style layers** — `routeAreaLayers(palette)` + 30 `chartSymbolLayer` specs in `chartStyle.ts`
      (`icon-anchor: center`, overlap allowed); circle marks filtered to un-symbolised codes.
- [x] **Converter whitelist** — 30 S-57 layers (adds TSEZNE, FAIRWY, ACHARE, RESARE, PIPARE, PIPSOL,
      PIPOHD, BOYISD, BOYSPP, OFSPLF, MORFAC, PILPNT, DAYMAR, TOPMAR, RTPBCN, FOGSIG) with the audit's
      attributes; list-typed attributes normalised to integer codes via SQLite projection +
      `-mapFieldType String=Integer`.
- [x] **Gate** — `npm run check:symbols` extended (sprite parity, tier-1 completeness, palette-only
      SVGs, style ↔ sprite references, converter layer/attribute coverage). Summary: `sprites 30
      (tier 1 30/30, tier 2 0/22 — owed); 30 symbol layer(s), 30 converter layer(s)`.
- [x] **Scratch smokes** — LA/TX converter (`US5HOUCH,US4TX1MK`): 27 layers, 0 clip notices, 795,873 B;
      `validate-archive` PASSED on the Santa Barbara re-convert (`US5CA1LC,US4CA1ER`).
- [x] **Native smoke** — `tauri:dev`: 24 new log lines incl. `30 symbol image(s) registered at 24px
      ×2`, 0 ERROR/WARN, tree stopped.
- [x] **Tier 2 delivered (2026-12-19):** 22 sprites (`wreck_mast_showing`,
      `wreck_distributed_remains`, `obstruction_snag`, `obstruction_fish_haven`, `tss_lane`,
      `tss_boundary`, `special_mark_leading`, `special_mark_anchorage`, `special_mark_pipeline`,
      `special_mark_general`, `rock_awash`, `rock_submerged`, `pilot_boarding`, `mooring_dolphin`,
      `mooring_buoy`, `mooring_post`, `daymark`, `topmark`, `racon`, `fog_signal`, `safety_zone`,
      `restricted_area`) under `src/assets/symbols/svg/` + `sprite-manifest.json` (counts 52 /
      30 / 22); `chartStyle.ts` gained 27 symbol layers (57 total: `boyspp`/`bcnsp` pairs for the
      four special marks, `tsslpt`/`tsezne` for the lane, CATWRK/CATOBS/WATLEV/CATMOR/CATREA
      filters) and the base circles now exclude the symbolised codes (`bcnsp` circle removed);
      `check:symbols` requires every core symbol to have a sprite → **52/52**.
- [x] **Multi-cell validator (C1):** `validate-archive.mjs` now finds the tightest containing
      pair for the seam check and probes every source cell's centre for the mid-zoom tile (the
      centre of an 8-cell bounding box sits over open water) — Santa Barbara pair still PASSED.
- [x] **LA/TX scratch archive smoke (C1):** `convert-enc.mjs` over the eight staged cells →
      **30 layers, 9,017 features, 8,283,333 bytes**, 0 clip warnings; `validate-archive.mjs`
      **PASSED** (5/5 soundings, zero duplicate overlap signatures over US5HOUCH).
- [ ] **Operator visual pass** — an archive built by the extended converter installed in the app
      (the currently installed archive predates the whitelist extension); the LA/TX archive is
      staged at `tile-sandbox-eval/scratch/chart-la-tx.pmtiles`.
- [ ] `npm run tauri build` not re-run for Phase 14.

## Phase 15 — Multi-Source Catalog, NOAA ENC Adapter & Downloader (2026-12-19)

**C2 + C3 delivered — downloader, progress/ETA/cancel, overwrite semantics and conversion receipt (2026-12-19).**

- [x] **V006** `V006__chart_catalog_sources.sql` + `db.rs` registry: `chart_catalog_sources`,
      rebuilt `chart_catalog_entries` keyed `(source_id, entry_id)` with `states`,
      `source_revision`, `source_updated_epoch_secs`, `source_status`, `payload_form`;
      `chart_archives.source_revision`; `chart_bundles`; V005 catalog/archives migrate forward
      (`source_id = 'local-file'`, payload form `pmtiles`); migration test covers the V005→V006 path.
- [x] **Adapter seam:** `chart_source.rs` (`ChartSourceAdapter`, `SOURCE_ADAPTERS`, capabilities,
      `source_support`, NOAA host allowlist, strict date/URL helpers) + `charts.noaa.gov` catalog
      URL; `chart_source_noaa.rs` pure `ENCProdCat.xml` parser/normaliser (root/header validation,
      Active-only cells, `<cov>` bounds, state/region metadata, band from cell-name char, revision
      `edtn.updn`, size from `zipfile_size`, no fabricated checksum) with 5 unit tests.
- [x] **Explicit refresh:** `refresh_chart_catalog_source` command → one-shot Rust fetch under a
      32 MiB cap (`chart_download.rs`: reqwest 0.13 blocking + native-tls, limited redirects, NOAA
      host enforcement before and after redirect) → parse → replace only that source's rows.
      `check:catalog` scopes `reqwest` to `chart_download.rs`, asserts CSP unchanged (no https
      origin), V006, vocabulary mirrors (`SOURCE_KINDS`/`PAYLOAD_FORMS`) and the new command.
- [x] **Catalog UI:** modal header lists every source and shows **Check NOAA ENC catalog…** for
      refreshable adapters; State/Source/Kind filters render only when the catalog carries them;
      state/source/kind/source-revision metadata in rows; `source_supported`/`source_reason` block
      not-yet-enabled sources honestly (`NOAA ENC payload download is not enabled in this build`).
- [x] **Gates:** tsc 0; check:tokens 145/4; check:palette OK; check:settings 6; check:telemetry OK;
      check:catalog OK; check:symbols 52/52; build 145 modules; cargo check 0 warnings;
      cargo test --lib 167 passed / 0 failed / 2 ignored; `tauri:dev` smoke 45 lines incl. V006
      applied (schema 6), 52 symbol images, 0 ERROR/WARN.
- [x] **C3 delivered:**
      - `chart_download.rs`: `download_to_file` streams a NOAA zip in 64 KiB chunks, hashes while
        writing, verifies the catalog-stated size against `Content-Length` and received bytes,
        refuses an oversize body, removes the partial file on failure/cancel; `EtaState` (EWMA,
        ETA `null` until 2 samples over ≥1 s), `CancelFlag`, `ChartJobs` registry (validated ids,
        duplicate refusal, reuse after finish); progress DTO carries `bytes_downloaded`,
        `total_bytes`, `bytes_remaining`, `eta_seconds`, `bytes_per_second`.
      - `chart_source_noaa.rs`: `acquire_enc_bundle` (download → `.staging` → size/sha256 → `verify`
        phase → safe zip extraction to `ENC_ROOT/<CELL>/…` only → `extract` phase → replace
        `sources/noaa/<CELL>/<revision>/` atomically with `bundle.zip`), `extract_bundle` rejects
        traversal/backslash/symlink/oversize; `entry_key` (sanitised + sha256[..8]).
      - `chart_acquire.rs`: `ConversionReceipt` read/validate (schema, entry, cell, revision,
        archive sha/size) + `resolve_converted_archive` returns path+receipt; `NO_RECEIPT_PREFIX`
        maps a missing receipt to `pending_conversion` in the store.
      - `chart_catalog.rs`: per-row overwrite semantics (`update` | `reinstall`), `download_count`,
        `conversion_pending`, `download_state`/`conversion_state`; `already_installed` retired.
      - `chart_store.rs`: bundle-current check, adapter acquire/resolve, one-transaction
        `commit_staged` swap with `source_revision`, per-entry `overwrote`, cancellation outcome;
        `refresh` unchanged (explicit only). `chart_catalog_api.rs`: `install_chart_catalog_entries`
        takes `jobId`, emits `chart:download-progress`, `cancel_chart_install`; `ChartJobs` managed.
      - UI: per-row checkboxes allow installed rows; dry-run shows **Downloads**, overwrites with
        reason, **Conversion pending**; progress card (`Progress` bound to `total_bytes` only,
        `Spinner` otherwise, ETA via `formatEtaSeconds`, Cancel); converted inbox hint; notices for
        overwrite/pending/cancelled/failed.
      - `convert-enc.mjs`: `--bundle <extracted dir>` (via `findCellFileIn`) + `--entry-id`,
        `--revision`, `--receipt-out` receipt JSON (`schema_version 1`, sha256, bytes, cells).
      - `check:catalog` final: 7 commands, `reqwest` only in `chart_download.rs`, CSP unchanged, zip
        dep, progress fields, `Progress` guard, cancel, overwrite/pending fields, receipt flags.
      - Gates: `tsc` 0; `check:tokens` 145/4; `check:palette` OK; `check:settings` 6;
        `check:telemetry` OK; `check:symbols` 52/52; `check:catalog` OK; `npm run build` 145 modules
        (CSS 110.67 kB, JS 1,476.90 kB); `cargo check --all-targets` 0 warnings; `cargo test --lib`
        **175 passed / 0 failed / 2 ignored**; converter receipt smoke: US5HOUCH bundle → 16 layers,
        925 features, 155,101 bytes + receipt (sha `b9f68a1b…`); `tauri:dev` controlled smoke (see
        gate log); delegate review report 20.
- [ ] Owed / not verified live: **Check NOAA ENC catalog…** click + **Review selection → Install**
      with a real download and Cancel (no native input automation; the downloader/ETA/cancel paths
      are unit-tested and the conversion receipt smoke ran end to end on the staged US5HOUCH
      bundle); operator visual pass; `npm run tauri build`; docs-site update (technical-documentation
      skill needs an audience/doc-type confirmation).
- [ ] Not run/owed: live **Check NOAA ENC catalog…** click-through in the native window (no input
      automation); operator visual pass; `npm run tauri build`.

**Phase 14 Tier-1 gate log (exact):**
```text
npx tsc --noEmit                     → exit 0
npm run check:tokens                 → 145 declarations across 4 token block(s) match
npm run check:palette                → 3 schemes, 17 scheme roles + 4 fixed tokens
npm run check:settings               → 6 sections agree
npm run check:telemetry              → OK
npm run check:catalog                → OK
npm run check:symbols                → sprites 30 (tier 1 30/30, tier 2 0/22 — owed); 30 symbol layer(s), 30 converter layer(s)
npm run build                        → 123 modules; CSS 110.51 kB; JS 1,450.41 kB; docs 40 files / 0.89 MB
cargo check --all-targets            → exit 0
cargo test --lib                     → 157 passed; 0 failed; 2 ignored
convert-enc.mjs US5HOUCH,US4TX1MK    → 27 layers tiled, 0 clip notices, 795,873 bytes
validate-archive.mjs US5CA1LC,US4CA1ER → Archive data gate PASSED
tauri:dev smoke                      → 24 new log lines (2,192 → 2,216), 0 ERROR/WARN
```

## Roadmap Backlog — queued after Phase 12 (captured 2026-12-18; Phase 13 delivered below)

> Captured from the Phase 12 review discussion. Phases 0–12 stay as written; these items are
> appended, not renumbered. Each becomes a phase heading with its own gate log when it starts.

### Phase 13 — delivered (see the Phase 13 section above)

- [x] **Light-mode drawer grip contrast:** darken/strengthen `.ui-btn.context-grip` /
      `.context-grip--left` in light/Day mode (tokens only — `--surface-card`, `--border-strong`,
      `--shadow-raised`; no theme-branching selector), verified against the Day sea edge; gate +
      bundle check.
- [x] **Catalog-first chart management & downloader v1** (OpenCPN / NOAA-inspired; no forced
      weekly updates):
  - [x] Lightweight catalog manifest ingested separately from chart payloads (local/imported
        manifest first; any optional fetch behind the existing offline/CSP and guarded-IPC rules).
  - [x] Filtering: region, bbox (current map view), scale band, install status, age; multi-select
        and group ("select all shown") selection; dry-run summary (count, approximate size,
        overwrites, already-installed, blocked).
  - [x] Honest timestamps: `catalog_issued_epoch_secs`, `installed_epoch_secs`, computed age; a
        user-defined staleness threshold in `AppSettings`; no background cron, no nagging
        auto-updater.
  - [x] Rust-owned download/verify/atomic swap behind `safeInvoke` (`src/ipc.ts` →
        `src/chart.ts`): manifest validation, SHA-256 + size verification, staged copy →
        `ChartArchive::open` validation → DB transaction + file rename → active swap, per-entry
        outcome reporting.
  - [x] **Future-proof reservations (design/comments only, not implemented):**
    - [x] Catalog/inventory `kind` discriminator — `s57-pmtiles` now; `raster-tiles`,
          `bathymetry`, `radar` reserved (Rust vocabulary + TS union + gate; no SQL `CHECK`, so no
          table rebuild to add a kind).
    - [x] Logical style-slot anchors in `chartStyle.ts` — `underlay-raster`, `chart-base`,
          `overlay-radar`, `overlay-vectors` — so satellite imagery, bathymetry or radar later
          never forces a layout rewrite.

### Later UI / tooling phases (unscheduled)

- [ ] **Status-bar priority & eviction hierarchy rules:** define what stays pinned (warning flags,
      archive identity) vs. what yields/truncates first on narrow widths and when warnings appear.
- [ ] **Floating toolbars:** voyage planning, EBLs, VRMs, polylines and measuring tools.
- [ ] **Remaining `SetupDrawer` stub sections:** `Depths` and `Text & Symbols` (wire real controls
      or remove the stubs honestly).


## Gate Log

_Exact command output is appended per phase as it is run._

