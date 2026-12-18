# Delegate Review 16 — Phase 13: Light-Mode Grip Contrast + Catalog-First Chart Management v1

Date: 2026-12-18 · Tool: `open-code-review v1.14.15 (814bc272)` (Windows/amd64)

## Commands run

- `ocr delegate preview` — **28 reviewable / 31 total**, `mode: workspace`, `+4807 / −553`.
  Excluded as `unsupported_ext`: `.cline/rules/ui-standards.md`, `src-tauri/Cargo.lock`,
  `tile-sandbox-eval/TODO.md`.
- `ocr delegate rule <the 28 reviewable files>` — 3 rule groups captured (275 lines):
  `system / **/package.json`, `system / **/*.{ts,js,tsx,jsx,mjs,cjs,mts,cts}` and the default
  Rust / CSS / SQL group.
- `ocr review --audience agent -b "Phase 13 catalog-first chart management v1"` — failed with the
  recorded environment error:

```
Error: resolve LLM endpoint: resolve OCR config file: provider "OpenRouter" is set but not configured in providers section
```

## Host review — findings fixed (in the working tree before the Phase 13 commit)

| ID | Severity | Finding | Fix |
| --- | --- | --- | --- |
| D1 | P2 | `src/chart.ts` carried an `export type { ChartCatalogEntryInfo }` re-export for the catalog modal, but the modal imports the type from `../types` — dead code with a misleading comment | removed the re-export and the now-unused import |
| D2 | P2 | `chart_inventory::read_catalog` read the meta row and the entries in two separate `with_conn` statements — a concurrent import could hand a caller new meta with old entries (or the reverse) | both reads now run inside one deferred read transaction on one connection |
| D3 | P3 | `SetupChartsSection.tsx` module header still described the retired `Install` / `Swap chart archive…` actions | header updated to the real buttons (`Chart catalog…`, `Install chart archive file…`, `Return to chart`) and the new `Kind` row |
| D4 | P3 | the Appearance staleness field parsed `12abc` as 12 days (`Number.parseInt` prefix parsing) | digits-only guard `/^\d+$/`; a typo restores the persisted value instead of saving a partial parse |

## Accepted-with-reason

- **Rust tests use real archive fixtures** (`write_fixture` via `chart::tests`) for the store /
  inventory / install tests rather than synthetic rows only: a hand-built row would pass while the
  served bytes were wrong.  This is the fixture class already used by the chart store tests.
- **v1 installs local payloads only.**  `source_kind: "url"` is accepted in the manifest schema as
  a reserved value and refused at preview/install with a named reason; adding an HTTP/TLS dependency
  is a separate recorded decision.  No network call exists in the new modules.
- **`ChartCatalogModal` owns its catalog state while the installed list comes from `ChartView`'s
  status** — one owner per slice; the modal does not re-fetch the status it is handed, and the
  `chart:changed` broadcast refreshes both after install/activation.
- **`ChartStore::status()` logs a warning for an installed file missing on disk** — acceptable; the
  status is read on mount and on `chart:changed`, not per tile.
- **Multi-install retention means the picker's "Swap chart archive…" label changed to "Install
  chart archive file…"**: activating a file no longer retires the previous archive (it stays in the
  inventory and coverage outlines).

## Constraint sweeps

- No raw `invoke` / `listen` outside `src/ipc.ts`; no `fetch` / `XMLHttpRequest` in `src/`;
  `@tauri-apps/plugin-log` only in `src/logging.ts`.
- SQL only under `src-tauri/src/`; the new Rust modules contain no `reqwest` / `ureq` / `TcpStream`.
- No raw colour literal outside `src/styles/theme.css`; `.chart-catalog__*` layout rules are
  token-only; CSS brace depth 1/2/2, balanced; built bundle carries no accidental descendant `.ui-`
  scoping (7 genuine container→child pairs).

## Gates re-run after the fixes

```text
npx tsc --noEmit              → exit 0
npm run check:tokens          → Token parity OK — 133 declarations across 4 token block(s) match
npm run check:palette         → Chart palette OK — 3 schemes, 13 scheme roles + 4 fixed tokens, 35–100% dimmer, 1.04 tier floor
npm run check:settings        → Settings parity OK — 6 sections agree
npm run check:telemetry       → Chart telemetry OK — … SetupDrawer Workspace section wired; ready/mode/theme retired.
npm run check:catalog         → Chart catalog OK — V004/V005 registered; kinds s57-pmtiles/raster-tiles/bathymetry/radar;
                                5 commands via safeInvokeDetailed; no fetch in src; ChartCatalogModal uses the approved
                                primitives with Spinner (never Progress); style slots underlay-raster → chart-base →
                                overlay-radar → overlay-vectors; staleness preference mirrored.
npm run build                 → 92 modules; CSS 110.17 kB; JS 1,419.79 kB; docs 40 files / 0.88 MB
cargo check --all-targets     → exit 0, 0 warnings
cargo test --lib              → 157 passed; 0 failed; 2 ignored
tauri:dev controlled smoke    → 27 new log lines (2,129 → 2,156): V004/V005 applied (schema 5),
                                legacy active.json migrated, chart z9/87/205 + backdrop z4/2/6,
                                0 ERROR/WARN; controlled tree stopped afterwards
```
