# Delegate-Mode Review — Phase 4 (Backdrop, Zoom-Out Fallback, Coverage Outlines)

Alibaba Open Code Review **delegate mode** pass (`ocr delegate preview` / `ocr delegate rule`, no LLM
call) over the Phase 4 commit, followed by a host-agent review against the resolved rule sets and the
sandbox constraints (offline, Rust-owned files, no `V004` migration).

- **Range reviewed:** `96c6ee3..6615bd0` (`feat(chart): offline land backdrop, fallback and coverage outlines`).
- **Diff size:** `20 files changed, 1539 insertions(+), 81 deletions(-)` — 14 reviewable / 20 total
  (6 markdown evidence files `unsupported_ext`, 1 binary `src-tauri/resources/backdrop/land-110m.pmtiles`).
- **`ocr review --audience agent`** failed with the same environment error as Phases 0–3
  (`resolve LLM endpoint: resolve OCR config file: provider "OpenRouter" is set but not configured in
  providers section`); the delegate commands ran instead.

## 1. Resolved scope (exact `ocr delegate preview` output)

```
$ ocr delegate preview --from 96c6ee3 --to 6615bd0 -b "RoutePro offline Tile Manager sandbox Phase 4: offline Natural Earth land backdrop, zoom-out fallback, coverage outlines; no runtime network, Rust-owned files, no V004 migration"

# Files (14 reviewable / 20 total)
- mode: range
- from: 96c6ee3
- to: 6615bd0
- merge_base: 96c6ee37315e582593e4a4801dfb1dc6ee260844
- total_insertions: 1539
- total_deletions: 81
```

Reviewable: `scripts/chart-pipeline/{build-backdrop,validate-backdrop}.mjs` (added),
`scripts/chart-pipeline/{convert-enc,tools,validate-archive}.mjs` (modified), `src-tauri/src/chart_api.rs`,
`src-tauri/src/chart_backdrop.rs` (added), `src-tauri/src/chart_store.rs`, `src-tauri/src/lib.rs`,
`src-tauri/tauri.conf.json`, `src/App.css`, `src/chartStyle.ts`, `src/components/ChartView.tsx`,
`src/types.ts`.

## 2. Resolved rules (exact `ocr delegate rule` groups)

```
### Rule Group 1: system / **/*.{ts,js,tsx,jsx,mjs,cjs,mts,cts}
    Typos · Dead Code · Code Quality · React Best Practices · Async Handling · Security
### Rule Group 2: system / default
    Correctness · Security · Performance · Maintainability · Test Coverage
### Rule Group 3: system / **/*.rs
    Typos · Ownership/Lifetimes · Error Handling/Panics · Unsafe · Concurrency/Shared State ·
    Async/Cancellation · Collections/Perf · Type/API Design · Macros · Security-Sensitive
### Rule Group 4: system / **/*.{json,json5,jsonc}
    (no JSON diagnostic findings)
```

`Cargo.toml` and `package.json` were not touched, so those two groups did not resolve.

## 3. Findings

### Low (both fixed after the review)

| # | Finding | Status |
|---|---|---|
| L1 | `ChartView` subscribed to both `move` and `zoom`; MapLibre's `move` already fires during panning **and** zooming (and after `jumpTo`/`fitBounds`), so the derivation ran twice per zoom frame | fixed — one `move` listener |
| L2 | `chartSourceAndLayers`' filter carried a dead `if (layer.type === "background") return false;` branch left over from the old builder (the background layer no longer lives in that array); narrowing comes from `"source-layer" in layer` | fixed — branch removed, `tsc` clean |

### Accepted, with the reason recorded

| Concern | Verdict |
|---|---|
| `ChartStore::status()` now opens every installed `chart-*.pmtiles` (header + metadata + centre probe) to build `coverage` | accepted — the status is read once per mount/swap/startup, `spawn_blocking` carries it off the UI thread, and a handful of archives is a few ms; a cache would be the first thing to add if the directory grows |
| `read_chart_tile` takes `store.snapshot()` twice (routing + the served-tile log) | accepted — an `Arc` clone under a read lock, no I/O; it never holds a lock across file work |
| Backdrop stays painted beneath the chart layers at chart zooms (over-zoomed z4 tiles) | accepted by design — the backdrop is the floor; the chart paints opaque over its own coverage and the backdrop shows where the archive has none |
| Coverage bounds are axis-aligned header rectangles; an archive crossing the antimeridian would not wrap | accepted — no installed archive crosses ±180°; the chart source `bounds` uses the same numbers, so both would need the same split treatment if one ever does |
| `ChartBackdrop::reason_text()` clones the reason string per status call | accepted — one short sentence, once per status read |
| `-clipsrc` / `--simplify` / CONF option plumbing in `build-backdrop.mjs` is a script, not library code | accepted — matches `convert-enc.mjs` (same shape, same clip scan via `tools.mjs::scanClipNotices`) |

## 4. What passed cleanly

- **Rust (Group 3):** no `unsafe`, no production `unwrap`/`expect`/`panic`, no swallowed `Result`
  (`chart_backdrop::load` records a missing or corrupt resource as a reason and logs it;
  `installed_coverage` logs each skipped file); the backdrop is an immutable `Arc` set once at setup,
  so there is no lock across I/O; tile routing runs inside `spawn_blocking`; the resource path is a
  relative constant joined to Tauri's own `resource_dir()` — no user input reaches a path.
- **JS/TS (Group 1):** no `any`, no inline `style`, no raw `invoke(` (the backdrop rides
  `read_chart_tile` through `src/chart.ts`), no nested ternary, effects clean up their listeners; every
  colour is a `token(...)` lookup; no new dependency, no capability scope.
- **Offline posture:** the backdrop is a local resource served over `routepro-tile://`; Natural Earth
  is fetched at pipeline time only (`build-backdrop.mjs` names the source and URL when the local file
  is missing and never downloads); no `http(s)` origin was added to either CSP.
- **Sandbox constraints:** `V004__chart_archives.sql` and `MIGRATIONS` untouched (DB schema stays
  version 3); `src/chartProtocol.ts` and `src/chart.ts` unchanged; `capabilities/default.json` and
  `Cargo.toml`/`package.json` unchanged; the committed binary blob is 97,571 bytes and is gated by
  `validate-backdrop.mjs` (`pmtiles verify`, 11 checks, 400,000-byte budget).
- **Evidence documents:** the figures in `README.md` §8, `TODO.md` Phase 4 and `progress.md` match
  the commands that produced them (`build-backdrop`, `validate-backdrop`, `cargo test --lib` 128,
  `tauri:dev` log lines, packaged build/binary log lines).

## 5. Verification after the fixes

```
npx tsc --noEmit            → exit 0
npm run check:tokens        → 90 declarations across 2 token block(s) match
npm run check:settings      → 6 sections agree
npm run build               → exit 0, 85 modules transformed
```

Rust, the pipeline scripts and the configuration were untouched by the two fixes, so the Phase 4
commit's gates stand: `cargo check --all-targets` exit 0 zero warnings · `cargo test --lib` 128
passed, 0 failed, 1 ignored · `validate-backdrop` PASSED 11/11 · `npm run tauri build` Finished 2
bundles with the packaged binary logging `chart backdrop: ready` and serving `z4/2/6`.

## 6. Still owed to an operator (Rule 6 — no browser harness)

- The visual paint: backdrop land at low zoom, coverage outlines (solid active, dashed inactive),
  the warning `Badge` and inline `Toast` when below scale or outside coverage.
- Zoom out below z9 by hand and pan off the archive's bounds; click **Return to chart**; toggle the
  theme while out of coverage and confirm the viewport does not move (M1 regression).
- The no-archive case (backdrop paints, no danger toast) and the glyph check at z14 (**M2**, still
  open from the previous review).
- The packaged binary with the network adapter disabled.

