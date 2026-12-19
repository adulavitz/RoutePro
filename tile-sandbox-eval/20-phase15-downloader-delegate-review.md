# Phase 15C3 Delegate Review — Downloader, Progress/ETA/Cancel, Overwrite Semantics & Receipt (2026-12-19)

Scope: `chart_download.rs` (streaming download, EtaState, CancelFlag, ChartJobs, progress DTO),
`chart_source.rs` trait payload methods + `ResolvedPayload`, `chart_source_noaa.rs`
`acquire_enc_bundle` + `extract_bundle`, `chart_acquire.rs` `ConversionReceipt` +
`resolve_converted_archive`, `chart_catalog.rs` overwrite/pending plan + availability states,
`chart_store.rs` install pipeline, `chart_catalog_api.rs` progress/cancel commands, `types.ts`,
`chart.ts`, `format.ts`, `ChartCatalogModal.tsx`, `App.css`, `check-chart-catalog.mjs`,
`convert-enc.mjs`, `tools.mjs`.

## Tool runs

- `ocr review --audience agent -b '...'` unavailable in this environment:
  `Error: resolve LLM endpoint: resolve OCR config file: provider "OpenRouter" is set but not
  configured in providers section` (recorded verbatim; same failure as C1/C2).
- `ocr delegate rule` → three rule groups (types, React best practices, async/security); the
  delegated TS rules were applied by self-review.
- Gates: see TODO Phase 15 C3 log — tsc 0, check:catalog OK, cargo check 0 warnings,
  cargo test --lib 175 passed / 0 failed / 2 ignored.

## Self-review findings (fixed before checkpoint)

1. **`source_support` blocked local-file entries** because the download-capability check applied to
   every adapter; fixed to require download capability only for remote adapters (caught by
   `source_support_*` and store tests).
2. **Nested ternary in the install button label** — replaced with `installButtonLabel(jobRunning,
   plan)` helper (delegated rule: no nested ternaries).
3. **Zip traversal segment** — `zip` 9's `enclosed_name()` sanitised `ENC_ROOT/US5HOUCH/../../evil.txt`
   instead of refusing it; added an explicit `..`/`.` segment check (covered by the extraction test).
4. **Progress honesty** — `Progress` renders only inside `sample.phase === "download" && total !==
   null && total > 0`; unknown totals show `Spinner` + downloaded bytes; ETA stays null until the
   EWMA has two samples over ≥1 s (unit-tested); `bytes_remaining` is null without a total.
5. **Boundary** — no `std::process::Command` in chart modules (gate); `reqwest` only in
   `chart_download.rs` (gate); CSP inspects unchanged (gate); converted archives are verified by
   receipt identity + re-hash before staging and `ChartArchive::open` before commit.
6. **Cancellation** — a cancelled download removes its `.part`, extraction checks the flag between
   members, the outcome reports `cancelled` entries, and existing archives are untouched.

## Result

No remaining findings from self-review. Not covered live: interactive click-through of Download /
Cancel / NOAA refresh in the native window (no input automation); packaged `tauri build`; operator
visual pass.
