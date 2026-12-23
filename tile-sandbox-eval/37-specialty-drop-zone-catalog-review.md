# Phase D — Specialty Overlay Drop Zone Entry Point on ChartCatalogModal — Review

Date: 2026-12-23 · Branch `feat/chart-store-mlt-adapter` (after `12101a5`) · Commit subject:
`feat(chart-specialty): surface drop zone on catalog modal`

## What changed

The specialty overlay ingest (BOEM / USACE) is no longer reachable only after opening the pipeline
dialog from an ENC selection: the **catalog modal itself** now carries the entry point.

### One drop hook (`src/fileDrop.ts`, new)

`useFileDropZone({ onDrop, enabled, onBlocked })` → `{ zoneRef, dragActive }`. It wraps
`safeDragDrop` (`src/ipc.ts`) — the webview-wide OS drop channel — and accepts a drop only when the
pointer is inside the zone's own `getBoundingClientRect()` (the event position is divided by
`devicePixelRatio`: WebView2 reports device pixels). Both surfaces use it (the catalog modal's drop
zone and the pipeline dialog's specialty panel), so the coordinate maths lives once (Rule 12) and
the panel no longer carries its own copy.

### `ChartCatalogModal.tsx` — the entry point

- A compact `Card variant="sunken"` row near the top (right after the notices): heading
  **Specialty overlay archives (BOEM / USACE)**, one hint, a **Choose overlay archive…** button
  (`pickFile` with `extensions: ["pmtiles"]`) and a release cue while a drag hovers the card.
- A drop (rect-gated) or a picked file calls `openSpecialtyPipeline(path)`: it clears the failure
  notice, **empties `pipelineEntries`** (`setPipelineEntries([])` — no ENC entry is ever selected),
  sets `pipelineSeed = { path, kind: null }` and opens `ChartPipelineModal`.
- `closePipeline()` clears the seed and refreshes the catalog, as before.
- The zone is disabled while a catalog action is busy or the pipeline dialog is open
  (`enabled: !busy && !pipelineOpen`) — the catalog modal is already `inert` in that state, so a
  drop on the dialog can never re-trigger the catalog's handler.
- `Source` filter, the dry-run, the plan and the **Convert downloaded bundle…** card are untouched;
  that card still says `downloaded S-57 bundle(s) await conversion` — one catalog is displayed, no
  NOAA/OpenWaters merge.

### `ChartPipelineModal.tsx` — specialty mode (stage machine stays idle)

- New optional prop `specialtySeed?: SpecialtyIngestSeed | null`; `const specialty = specialtySeed !== null;`.
- The session effect returns before it starts anything (`if (specialty) return undefined;`) and the
  `autoConvert` effect refuses too (`if (!open || !autoConvert || specialty) return;`), so Download →
  Convert → Install never runs and `activeSessionRef` stays 0.
- `const working = !specialty && phase === "working";` — the panel is never blocked by a phase the
  specialty run does not advance, and `dismissible={!working}` keeps Escape/backdrop available.
- In specialty mode the dialog shows: the specialty hint (`SPECIALTY_HINT`), the
  `SpecialtyIngestPanel` (`disabled={working} seed={specialtySeed} onLog={append} onInstalled={onInstalled}`)
  and the same rolling `role="log"` card. The Batch progress / Active chart / Pipeline flush cards
  and the Next/Cancel footer are hidden; the footer is a single **Close**. Title reads
  **Chart pipeline — specialty overlay**.
- The ENC path is byte-for-byte the same flow as before (`entries` non-empty, `specialtySeed` null).

### `SpecialtyIngestPanel.tsx` — seed + shared drop hook

- New prop `seed?: SpecialtyIngestSeed | null` and exported type `SpecialtyIngestSeed`
  (`{ path: string; kind: "boem-blocks" | "usace-survey" | null }`).
- A seed effect sniffs the file once on appear (`seededPathRef` guard makes a re-render or
  StrictMode's second run a no-op), normalising the kind through `normalizeKindChoice`.
- The panel's own `safeDragDrop` effect is replaced by `useFileDropZone({ enabled: !disabled, ... })`;
  `onBlocked` keeps the honest log line when a stage is running.

### Copy

`SetupChartsSection.tsx` overlay rows now point at the **Chart catalog…** specialty drop zone
(instead of Chart catalog… → Chart pipeline). The telemetry needle `Specialty overlay archives` is
kept.

## Gates

`scripts/check-chart-catalog.mjs`:
- panel needles: `useFileDropZone(`, `seed?: SpecialtyIngestSeed | null`, `normalizeKindChoice(`, `seededPathRef`;
- new `src/fileDrop.ts` block: hook export, `safeDragDrop(`, `getBoundingClientRect()`, `window.devicePixelRatio`, `event.paths.find(`, `onBlocked?.()`, `unlisten?.()`, no `@tauri-apps` / raw `invoke(`;
- pipeline modal: `seed={specialtySeed}` / `onLog={append}` / `onInstalled={onInstalled}`, and the specialty-mode invariants (`const specialty = specialtySeed !== null;`, `if (specialty) return undefined;`, `if (!open || !autoConvert || specialty) return;`, `const working = !specialty && phase === "working";`, `SPECIALTY_HINT`, the specialty title, `specialty ? null : (`);
- catalog modal: `useFileDropZone(`, `openSpecialtyPipeline`, `setPipelineEntries([])`, `setPipelineSeed({ path, kind: null })`, `pickSpecialtyArchive`, `extensions: ["pmtiles"]`, `setPipelineSeed(null)` before `refresh()`, `specialtySeed={pipelineSeed}`, the card heading and `ref={specialtyZoneRef}`.

Rules: `AGENTS.md` specialty row, `.cline/rules/ui-standards.md` §4d (the `Spinner` paragraph now
names the catalog drop zone and `src/fileDrop.ts`).

## Verification run

- `npx tsc --noEmit` — 0
- `check:view` OK · `check:display` OK · `check:telemetry` OK · `check:palette` OK · `check:tokens` 148/4 · `check:symbols` OK · `check:catalog` OK · `check:settings` 6
- `npm run build` — exit 0 (166 modules, CSS 114.14 kB, JS 1,602.54 kB)
- `git diff --check` — clean
- No Rust file changed in this slice → `cargo test --lib` / `cargo check` were not re-run here (they
  were green at `12101a5`: 266 passed / 0 failed / 2 ignored, 0 warnings).

## Not verified / owed

- The **live interaction pass** is owed: open Chart catalog…, drop a `.pmtiles` on the new card
  (and press **Choose overlay archive…**), confirm the pipeline dialog opens in specialty mode with
  the sniff facts, the rolling log and a single Close, and that Drop → sniff refusal (a GeoJSON or a
  chart `.pmtiles`) shows `Conversion required` / `Unrecognized file type` without writing anything.
- No real BOEM / USACE archive exists on this machine, so the install half is still proved by the
  Rust tests at `12101a5` plus the gates.
- `npm run tauri build` still owed.
