# Phase D — Chart Role Separation Pass 2, Flash Fixes & Overlay Labels — Review

Date: 2026-12-23 · Branch `feat/chart-store-mlt-adapter` · Pass 1 = `b550463`, this commit = Pass 2 +
the pan/zoom flash fixes + the OpenCode review fixes.

## What ships in this commit

### Pass 1 (`b550463`) — recap
`CHART_ROLES` / `chart_role_for` in `chart_manifest.rs`; `ChartCoverage.role` + `ChartStatus.active_role`
(derived, never stored — no migration); `activate_external` refuses a picked overlay archive with the
specialty-drop-zone sentence and zero writes; overlay visibility is `layout.visibility` (R4:
`installedOverlays`, `overlayVisibilityKey`, `applyOverlayVisibility` / `overlayVisibilityFromMap`,
`DisplayDiff.layoutOnly`, `overlayKey` as the effect trigger).

### Pass 2 (this commit)
- **R2 — role guards.** `decideSwitch`, `pickChartForView`, `selectCompositedCells` (sticky + scan),
  `decideMltBackdrop` and the chart-coverage source (`coverageFeatureCollection` + `buildChartStyle` +
  `planDisplay.coverageArchiveIds`) all key off `ChartCoverage.role === "overlay"`, never a kind or an
  id.  `resolveOverlays` requires `role === "overlay"` AND the adapter's `kind` (L3).
- **R5 — click-to-inspect opt-in.** `overlay_inspect: bool` (Rust `#[serde(default)]`, default
  `false`, no migration) mirrored in `types.ts` / `DEFAULT_SETTINGS`; `isInspectableFeature` /
  `inspectRows` / `inspectAt` take `includeOverlays = false`; `ChartOverlayControls` gains
  `inspect` / `onInspectChange`; `SetupChartsSection` has the compact `Toggle` **Inspect overlays on
  click** in the overlay group; `ChartView` reads it through `overlayControlsRef` (the click handler
  is registered once).
- **R6 — low-zoom ramp + label layer.** Adapter fields `minZoom` (5), `labelField` (`ac_label` for
  BOEM, `null` for USACE), `labelMinZoom` (10), `labelRole`; fill/outline carry `minzoom` and an
  `interpolate` opacity ramp (0.06 → 0.18 fill, 0.25 → 0.9 outline by z8); a `symbol` label layer
  (`coalesce(ac_label, AC_LAB)`, `text-allow-overlap: false`, `text-optional: true`, palette ink +
  `haloFor(palette)`).  `overlayLabelLayerId` + `overlayLayerIds` are the one id source the builder
  and `applyOverlayVisibility` share (L1).

### Pan/zoom flash investigation + Fixes A / B / C
- **Root cause (measured):** MapLibre `Style.serialize()` returns `undefined` while `!_loaded`, so
  `map.getStyle()` is `undefined` between `setStyle()` and `style.load`.  `readAppliedDisplay` read
  that as an empty structure (archiveId null, sources [], overlayVisibility "") → `consistent` false →
  `planKey ""` → a false `archive`/`reconcile` rebuild.  Any style-effect re-run inside the load
  window therefore scheduled a **second** `setStyle` — the double flash.  Re-running the effect was
  `syncChartStatus()` handing `setStatus` a fresh object identity for an unchanged payload.
- **Fix A** (`chartDisplayApply.readAppliedDisplay`): `if (!style) return tracked ?? UNTRACKED;`.
- **Fix B** (`ChartView.syncChartStatus`): `sameChartStatus` (key-order-independent `stableJson`) — an
  unchanged refresh no longer calls `setStatus`; `statusRef.current = value` keeps the ref current so
  an overlapping refresh cannot double-set (L4); `onChartChanged` routes through the same check (L5).
- **Fix C** (`ChartView` tier evaluator): the `underlayTrigger` bump is held while
  `autoSwitchTargetRef.current !== null` (the incoming status re-plans with the new archive).
- **M1:** the auto-switch `.then` now bumps `underlayTrigger` when the switch did not land
  (`error || !value || value.archive_id !== candidate.archive_id`) so a held tier settle is never lost.
- **M2:** the `setStyle` / `symbol refresh` traces are `logDebug` with no `planKey` text (the key
  embeds every installed coverage archive id — hundreds on a full MLT inventory).
- **L2:** the gate asserts `minZoom < OVERLAY_RAMP_FULL_ZOOM` so the ramp's interpolate stops are
  always ascending.  **N1/N2:** indentation, and `isOverlayArchiveKind` marked tests/gates only.
- Scaffolding (`traceStamp`, `styleRebuildCount`, `effectDepsRef`, `lastRebuildAtRef`,
  `settleSeqRef`) stripped; the `readAppliedDisplay inconsistent` drift trace stays (`logDebug`).

## Gates
`cargo test --lib` 268 passed / 0 failed / 2 ignored · `cargo check --all-targets` 0 warnings ·
`npx tsc --noEmit` 0 · `npm run build` exit 0 (166 modules, CSS 114.14 kB, JS 1,608.03 kB) ·
`check:catalog` / `check:display` (369) / `check:view` (418) / `check:telemetry` / `check:palette` /
`check:tokens` 148/4 / `check:symbols` / `check:settings` OK · `git diff --check` clean.

## Owed
- Live `tauri:dev` seam check: pan/zoom across a cell/band seam with the overlays **hidden** — one
  `[chart] setStyle reason=archive …` per real change, no `readAppliedDisplay inconsistent` inside a
  load window; toggle **Inspect overlays on click** and confirm a click returns the overlay rows only
  when it is on.
- `npm run tauri build` still owed.
