# RoutePro Tile Manager Sandbox — Execution Checklist

Verifiable phases for the offline Tile Manager PoC (`routepro-tile-sandbox`).
Evidence-only: every `[x]` below names the command output or measurement that
justified it. Nothing is checked from assumption.

## Per-Phase Close-Out Loop (run at the end of every completed phase)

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

- [ ] Sample ENC cell metadata inspected via `ogrinfo` (`DSID`, `M_SDAT`/`M_VDAT`, depth units, available layers)
- [ ] `scripts/chart-pipeline/convert-enc.mjs` run for the harbor + approach cells
- [ ] `pmtiles verify` exit 0
- [ ] `pmtiles show --header-json` checked: `tile_type=1`, compression as read ∈ {none, gzip}, `clustered=1`, bounds inside the cells
- [ ] `pmtiles show --metadata` checked: expected vector layers present, `soundg.fields ∋ DEPTH`
- [ ] Mid-zoom tile decoded: non-zero features
- [ ] 5 numeric `SOUNDG` `DEPTH` values cross-checked against `ogrinfo`
- [ ] Zero `MAX_SIZE` / `MAX_FEATURES` warnings in the GDAL conversion log
- [ ] Cell-seam alignment checked; archive and tile sizes recorded
- [ ] Results logged in `tile-sandbox-eval/README.md` and `TODO.md`
- [ ] Phase 1 close-out loop complete (ocr + Milestone Checkpoint commit)

## Phase 2 — Pure Rust Reader, Atomic Swap & Unit Tests

- [ ] `src-tauri/src/chart.rs` implemented (pure validation, explicit refusals, `Found`/`Missing`, identity decompression)
- [ ] `src-tauri/src/chart_store.rs` implemented (versioned archives, `active.json` atomic replacement, `.part`/`.obsolete` sweep)
- [ ] `src-tauri/src/chart_api.rs` implemented (`RwLock<Option<Arc<ChartArchive>>>` snapshot-before-I/O, `tauri::ipc::Response` binary delivery, `pick_file` reuse)
- [ ] DTO mirrors added to `src/types.ts`
- [ ] Guarded bridge helpers added to `src/chart.ts`
- [ ] `cargo test --lib` unit tests added (header parsing, `Found`/`Missing`, identity decompression, refusal cases, temp-dir swap/cleanup invariants)
- [ ] Gates run: `cargo check --all-targets`, `cargo test`, `npx tsc --noEmit`, `npm run build`, `npm run check:settings`
- [ ] Phase 2 close-out loop complete (ocr + Milestone Checkpoint commit)

## Phase 3 — Offline MapLibre v6 View, CSP & PoC Sign-Off

- [ ] MapLibre v6 wired with named imports (`Map`, `addProtocol`, `setWorkerUrl`) and explicit `?url` worker configuration
- [ ] Tiles served via `routepro-tile://{archive_id}/{z}/{x}/{y}` (cache-busted) through the guarded bridge
- [ ] Glyphs served via `routepro-tile://glyphs/{fontstack}/{range}`, empty bytes on unheld ranges
- [ ] Token-driven styling implemented in `src/chartStyle.ts`, rebuilt on theme changes
- [ ] Non-throwing `transformRequest` logging wired
- [ ] Strict CSP applied (`default-src 'self'`, `connect-src ipc: http://ipc.localhost`, `worker-src 'self' blob:`, no external `http(s)`)
- [ ] No-archive state verified
- [ ] Invalid-archive error banner + log entry verified
- [ ] Live archive swap during panning verified with zero tile errors
- [ ] Zero external network requests verified in `npm run tauri:dev` (and packaged build where applicable)
- [ ] Full gates run: `npx tsc --noEmit`, `npm run build`, `npm run check:tokens`, `npm run check:settings`, `cargo check --all-targets`, `cargo test`
- [ ] Phase 3 close-out loop complete (ocr + final PoC Milestone Checkpoint commit)
- [ ] PoC readiness statement for post-PoC `V004__chart_archives.sql` written

## Gate Log

_Exact command output is appended per phase as it is run._
