# Delegate-Mode Review — RoutePro Tile Manager Sandbox

Alibaba Open Code Review **delegate mode** pass (`ocr delegate preview` / `ocr delegate rule`, no LLM
call) over the committed sandbox work, followed by a host-agent review against the resolved rule
sets and the sandbox constraints (offline, Rust-owned files, no `V004` migration yet).

- **Range reviewed:** `cd5c397..2f6b486` — `853482d..2f6b486` excludes the Phase 0 commit (`853482d`)
  by git semantics, so the whole sandbox span is `cd5c397` (pre-Phase 0) to `2f6b486`.
- **Diff size:** `34 files changed, 5374 insertions(+), 49 deletions(-)` (`git diff --shortstat`).

## 1. Resolved scope (exact `ocr delegate preview` output)

```
$ ocr delegate preview --from cd5c397 --to 2f6b486 -b "RoutePro offline Tile Manager sandbox (Tauri 2 + Rust + React/MapLibre); no runtime network, all file handling in Rust, no V004 migration yet"

# Files (22 reviewable / 34 total)
- mode: range
- from: cd5c397
- to: 2f6b486
- merge_base: cd5c3976e5d94e957585390c951863f64db209a2
- total_insertions: 5374
- total_deletions: 49
```

Excluded from the machine list, but still reviewed here because they are evidence documents:
`*.md` (`unsupported_ext` → `tile-sandbox-eval/*`, `memory-bank/*`, `.cline/rules/ui-standards.md`),
`package-lock.json` (`default_path`), `src-tauri/Cargo.lock`, and the binary
`src-tauri/assets/glyphs/noto-sans-regular-0-255.pbf`.

## 2. Resolved rules (exact `ocr delegate rule` groups)

```
### Rule Group 1: system / default
    Correctness · Security · Performance · Maintainability · Test Coverage
### Rule Group 2: system / **/package.json
### Rule Group 3: system / **/*.{ts,js,tsx,jsx,mjs,cjs,mts,cts}
    Typos · Dead Code · Code Quality · React Best Practices · Async Handling
### Rule Group 4: system / **/Cargo.toml
    Cargo Manifest Hygiene · Edition/MSRV/Resolver · Feature Flags · Release/Metadata
### Rule Group 5: system / **/*.rs
    Ownership/Lifetimes · Error Handling/Panics · Unsafe · Concurrency/Shared State ·
    Async/Cancellation · Collections/Perf · Type/API Design · Macros · Security-Sensitive
### Rule Group 6: system / **/*.{json,json5,jsonc}
```

## 3. Findings

### High

**H1 — Production CSP blocked the embedded documentation window's inline scripts.**
`src-tauri/tauri.conf.json` set `script-src 'self'`, but every page of the Docusaurus bundle carries
an inline script: `public/docs/index.html` (→ `dist/docs/index.html`) has **2** (`data-theme`
initializer + `insertBanner`), `404.html` has **1**. Tauri 2's `SecurityConfig` exposes only
app-level `csp` / `devCsp` (no per-window policy), so the docs window could not be given its own
policy. Effect: the docs window painted without `data-theme="dark"` and the DevTools console filled
with CSP violations. Invisible in dev (`devCsp` allows inline scripts) and missed by the packaged
smoke test, which never opened the documentation window.

**Status: fixed.** `tauri.conf.json` now uses `script-src 'self' 'unsafe-inline'`; `default-src
'self'`, `object-src 'none'`, `base-uri 'self'`, `connect-src ipc: http://ipc.localhost` and the
"no `http(s)` origin" rule are unchanged.

### Medium

**M1 — A theme toggle re-centred the map.** `src/components/ChartView.tsx`: the style effect depended
on `[status, theme]` and always called `map.jumpTo(...)`, so the header's theme toggle discarded the
operator's pan/zoom.
**Status: fixed** — a `shownArchiveRef` gates `jumpTo`; a theme change now only calls `setStyle`.

**M2 — The glyph round-trip was never exercised live.** The app opens at z9 while `depcnt-label` is
`minzoom: 11` and `soundg-label` is `minzoom: 14` (`src/chartStyle.ts`), so no symbol layer was ever
visible in the automated runs and no `routepro-tile://glyphs/...` request was made. The Rust side is
unit-tested (`chart_glyphs.rs`, 4 tests) and the JS parse matches MapLibre's real construction
(`this.url.replace('{fontstack}', e).replace('{range}', ...)` — **no percent-encoding**, so the URL
carries a literal space). **Status: open — operator check** (zoom to z14, confirm sounding labels
render, confirm no glyph error in the log).

**M3 — A corrupt already-archived file blocked that archive permanently.** `chart_store::activate`
discarded the staged copy whenever `chart-<id>.pmtiles` existed; a file that no longer opened then
failed every later activation of the same content with no repair path.
**Status: fixed** — the existing file is opened first; when it fails it is replaced by the freshly
staged copy, and `a_corrupt_archived_file_is_replaced_by_a_fresh_copy` covers it.

### Low

| # | Finding | Status |
|---|---|---|
| L1 | `README.md` §3 column "`.000` bytes" held the **zip** sizes (109,804 / 137,842); real `.000` files are 267,997 / 286,345 | fixed |
| L2 | `chart.rs::archive_identity` used a single `file.read` (a short read would change `archive_id` for the same file) | fixed (`take(..).read_to_end`) |
| L3 | `findCellFile` duplicated in `convert-enc.mjs` and `validate-archive.mjs` | fixed (moved to `tools.mjs`) |
| L4 | Scratch glob patterns in `.gitignore` were redundant with the directory ignore | fixed |
| L5 | `readChartTile` / `readChartGlyphs` resolve an empty buffer with no bridge → a browser preview shows a blank chart with no error | accepted (offline preview; the `[ipc]` notice is logged once) |
| L6 | `sweep_orphans` deletes `chart-*.pmtiles` the pointer does not name — safe single-instance; a second concurrent instance with a different archive would lose its file | accepted + documented here |
| L7 | A swap rebuilds the style twice (local `setStatus` + `chart:changed`) | accepted (one extra paint) |
| L8 | `attribution` set but `attributionControl: false` hides it | fixed — the note now reads "Chart data: NOAA ENC (S-57) …" |
| L9 | `registerProtocol(… as AddProtocolAction)` cast and unused `_abortController` | accepted (the cast records the signature; abort is not honoured) |
| L10 | `db::sweep_staging` logs chart sweeps with the `db:` prefix | accepted (cosmetic) |

### Nits

- N1 `EMPTY_CHART_STATUS.reason` shows in the amber "No chart archive" toast for one frame before the
  first status arrives.
- N2 `[chart] protocol routepro-tile:// registered` is logged twice per boot under React StrictMode
  (the registry is a plain map, so this is noise only).
- N3 `convert-enc.mjs` clip-scan matches the bare word `discard` — fail-closed on purpose, worth the
  comment it carries.

## 4. False positives / already mitigated

| Concern | Verdict |
|---|---|
| `active.json` bends Rule 11 ("nothing relational in JSON") | Deliberate **gate-scoped exception**, recorded in `memory-bank/decisionLog.md` with the V004 exit plan. `git diff --name-only cd5c397 2f6b486` shows **no migration touched**; `MIGRATIONS` is still V001–V003. |
| `addProtocol` missing from `maplibre-gl.d.ts` will fail at runtime | The runtime bundle exports it (`Ln as addProtocol`); live dev **and** packaged logs show `protocol routepro-tile:// registered`, `MapLibre map created`, and a tile served. |
| Lock held across I/O / swap-vs-read race | `snapshot()` clones the `Arc` and drops the guard before any file work; 10 `chart_store` tests cover swap, retire, reopen and orphan paths. |
| Compressed bytes handed to MapLibre | `chart.rs::tile` refuses a payload that still starts `1f 8b`; `found_tile_is_delivered_uncompressed` asserts it. |
| MLT / brotli / missing layers silently mis-read | Refused with named reasons at open; 5 refusal tests. |
| Empty tile vs error conflation | Deliberate: empty buffer for `Missing` **and** for a stale `archive_id`; `Err` for no archive or a read failure. |
| Absolute paths over IPC | The DTO carries `file_name` only; `charts_directory` follows the existing `get_log_info` precedent. |
| `unsafe`, production `unwrap`/`expect` | None in `chart*.rs` (only in `#[cfg(test)]`). |

## 5. What passed cleanly

- **Rust (Group 5):** no `unsafe`, no production `unwrap`/`expect`/`panic`, no swallowed `Result`,
  explicit errors at every boundary, no lock across I/O, atomics used only for one-shot log gates.
- **JS/TS (Group 3):** no `var`, no `==`/`!=`, no `any`, no nested ternary, no inline `style`, no
  inner components; `src/chartProtocol.ts` and `src/chart.ts` reach the backend only through
  `safeInvokeDetailed` / `safeListen` — no `invoke(` or plugin binding outside `src/ipc.ts` /
  `src/logging.ts`.
- **Offline posture:** no `http(s)` origin in either CSP; `transformRequest` logs and returns;
  `attributionControl: false`; no sprite; tiles and glyphs only from IPC.
- **Typing:** `ChartStyle = Exclude<NonNullable<MapOptions["style"]>, string>` type-checks against
  the unexported `StyleSpecification`.
- **Evidence documents:** every gate figure in `memory-bank/progress.md` and `TODO.md` matched a
  re-run command (the only inaccurate figure was L1).

## 6. Verification after the fixes

```
node scripts/chart-pipeline/check-tools.mjs          → 6/6, exit 0
node scripts/chart-pipeline/validate-archive.mjs …   → Archive data gate PASSED
node scripts/chart-pipeline/convert-enc.mjs …        → 759,777 bytes (identical), clip scan clean
npx tsc --noEmit                                     → exit 0
npm run check:tokens                                 → OK (90 declarations)
npm run check:settings                               → OK (6 sections)
npm run build                                        → exit 0, worker asset emitted
cargo check --all-targets                            → exit 0, zero warnings
cargo test --lib                                     → 116 passed, 0 failed, 1 ignored
RP_CHART_ARCHIVE=… cargo test --lib -- --ignored sandbox_archive → 1 passed
```

**Not re-run after the CSP change:** `npm run tauri build` and the packaged binary (owed — the CSP
change only relaxes `script-src`, and the packaged smoke test already passed with the stricter
policy for the main window). **Still owed to an operator:** the docs window opening dark under the
relaxed policy, and M2's glyph check at z14.
