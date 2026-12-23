# Phase D Slice E2 Review — Viewport-Scoped Same-Band Cell Compositing Wired (2026-12-23)

Scope: `src/chartComposite.ts` (consumed — unchanged), `src/chartDisplayPlan.ts`
(`DisplayInput.compositedCellIds`, `DisplayPlan.compositedCellIds`, `planKey`, `diffDisplayPlan`,
`AppliedDisplay`, `sources`), `src/chartDisplayApply.ts` (`readAppliedDisplay` measures
`mlt-cell-*`, `appliedFromPlan`, both `buildChartStyle` calls, the `style built` log line),
`src/chartMltStyle.ts` (`MLT_CHART_LAYER_PREFIX`, `mltCanonicalLayerId`,
`transposeMltLayersByRole`), `src/chartStyle.ts` (`compositedCellSourceAndLayers`,
`filterChartCategory`, the role-major same-band tier), `src/chartInspect.ts`
(`mtl-cell-*` admission, `compositedInspectRank`, `rankOf` on `inspectRows`/`inspectAt`),
`src/components/ChartView.tsx` (selector on the debounced settle, sticky hand-off, ranked click),
`scripts/check-chart-display.mjs`, `scripts/check-chart-view.mjs`, and the memory-bank record.

## Design

1. **The plan owns the set.**  `planDisplay` calls `selectCompositedCells({ active, archives, view,
   current: input.compositedCellIds })` and carries the cell archive ids in rank order through
   `DisplayPlan.compositedCellIds`, `planKey`, `diffDisplayPlan` (membership change ⇒ `archive`
   rebuild) and `AppliedDisplay`.  `plan.sources` is `chart → mlt-cell-<id> (rank order) →
   mlt-backdrop → backdrop → chart-coverage → overlay-<id>`.
2. **Apply measures it back.**  `readAppliedDisplay` walks the live style's `mlt-cell-*` sources,
   reads the archive id out of each tile URL (the source key is the fallback), sorts, and empties
   the plan key when the measured set differs — a drifted style is a `reconcile`, never silent.
3. **One source + one MLT group per cell, same tier.**  `compositedCellSourceAndLayers` mirrors the
   underlay builder minus the muting: `tilesFor(row.archive_id)`, the row's bounds and
   `min_zoom`/`max_zoom`, `vectorSourceEncoding({ tile_type })`, `mltChartLayers` with
   `sourceId = mlt-cell-<id>`, `idPrefix = mlt-cell-<id>-`, `detailMinZoom = row.min_zoom`, the
   active preset.  The cell loop runs only when the active archive is MLT (`chart.tile_type ===
   "mlt"`), skips the active archive itself, and logs a reason for a missing or unusable row.
4. **Role-major assembly.**  `transposeMltLayersByRole` groups the same-band tier by role (the
   active chart's own layer order first, then any extra role) and emits, per role, the active
   cell's layer then each composited cell's in plan order — every fill before the first line — so
   a neighbour's fill can never paint over a line or fairway on the one-pixel seam two cells share.
5. **Canonical category ids (defect fix).**  `filterChartCategory` + `mltCanonicalLayerId` rewrite
   each tier prefix back to `mlt-<role>` before `layerVisibleInCategory` is asked.  The old strip
   (`layer.id.slice(MLT_BACKDROP_LAYER_PREFIX.length)`) produced `areas` / `text` /
   `area-patterns`, none of which are in `CHART_LAYER_DISPLAY_CATEGORIES` — unregistered ids are
   treated as Base, so the underlay tier drew `mlt-backdrop-text` in Base (it is Standard) and
   `mlt-backdrop-area-patterns` in Standard (it is Other).  The cell tier and the underlay now
   answer the same keys as the foreground.
6. **Rank-aware inspect.**  `isInspectableFeature` admits `chart`, `mlt-cell-*` and registered
   overlays; the underlay, the backdrop, the coverage outline and an unregistered `overlay-*` stay
   refused.  `inspectRows(features, maxRows, rankOf?)` sorts a copy by rank before the existing
   dedupe (stable), and `inspectAt` forwards the rank; `compositedInspectRank(cellIds)` ranks
   `chart` 0, the cells `1..n` in plan order, overlays after them, everything else last.  With no
   `rankOf` the call is byte-identical to before.
7. **The settle path.**  `ChartView`'s existing debounced listener evaluates both
   `decideMltBackdrop` and `selectCompositedCells` (one `logDebug` trace each, the same trigger,
   at most one rebuild per camera rest); `displayInput` hands the applied cells back as the sticky
   slots; `sameCellIds` compares order-insensitively (the read-back is sorted, the plan is ranked).

## Review findings (manual self-review pass)

`ocr review` is unavailable (provider not configured) and `ocr delegate preview` diffs commit refs
(an uncommitted working tree is invisible to it), so this pass read the working diff against the
command output.  Three real findings, all fixed before the gates:

1. **Underlay display-category defect (pre-existing, surfaced by this slice).**  The category
   filter stripped `mlt-backdrop-` and asked the table with `areas` / `text` / `area-patterns`;
   every one is unregistered, and unregistered means Base, so the underlay ignored the display
   category entirely.  `mltCanonicalLayerId` + `filterChartCategory` rewrite the prefix back to
   `mlt-<role>`; the gate now asserts `mlt-backdrop-text` is hidden in Base and shown in Standard
   and `mlt-backdrop-area-patterns` is Other-only.  This changes underlay behaviour in Base and
   Standard (labels/patterns no longer double-draw at the wrong tier) — the intended rule.
2. **Plan-key ordering vs measured read-back.**  The measured `compositedCellIds` are sorted; the
   plan's are in rank order.  A naive index comparison in the settle evaluator would have logged a
   change and bumped the trigger on every settle (no rebuild, but a wasted plan + a false log
   line).  `sameCellIds` compares as sets, and `diffDisplayPlan` already compared through `sameIds`.
3. **Role-major interleaving and the inspect winner.**  `queryRenderedFeatures` returns hits in
   layer paint order, so once the tier is role-major the "first hit wins" dedupe would have let a
   neighbour cell beat the active chart.  `rankOf` sorts before the dedupe; the gate pins both the
   unranked (first hit, unchanged) and the ranked (active chart wins) behaviour.

Left as is, recorded:

- `MAX_TILE_CACHE_SIZE` / `MAX_TILE_CACHE_ZOOM_LEVELS` untouched: the live pass with four
  composited cells logged **0 `evicted open reader`** and no map error, so the MapLibre cache
  budget raise is not yet evidenced.  It stays an E3 item with its `check:display` literals.
- A composited cell's layers carry the full MLT group (labels and soundings included), so the
  label set is complete at the seam; the geometry-only lever remains the documented fallback.

## Live check (native runtime — Rule 6)

`npm run tauri:dev` was stopped for the Cargo gates (PID 53688 tree, mistake §24) and restarted
afterwards.  From the log (80 new lines, session 05:25):

```
composited cells 94efb70348f19c82 (was none) — same-band coastal cell(s) 94efb70348f19c82
  composited beside c3171eccd0dea1f1 at z9
composited cells f04c40fe41bb622a,94efb70348f19c82,feb8d6a19e0a8d96,3a0e414e9b8cee9c (was none)
style built for archive c3171eccd0dea1f1 (day) — sources
  backdrop,mlt-backdrop,chart,mlt-cell-f04c40fe41bb622a,mlt-cell-94efb70348f19c82,
  mlt-cell-feb8d6a19e0a8d96,mlt-cell-3a0e414e9b8cee9c,chart-coverage, layers 70, underlay …
style built for archive f04c40fe41bb622a (day) — … mlt-cell-c3171eccd0dea1f1 … layers 70 …
0 errors · 0 map errors · 0 evicted open reader
```

The cap seated four same-band coastal cells at z9, the earlier active cell became a composited
cell after the auto-switch (continuity across the switch), and the reader LRU held five open
archives without a single eviction (77 were logged before E1's capacity raise).

## Gates (all run after the review pass)

```
cargo test --lib                259 passed / 0 failed / 2 ignored
cargo check --all-targets       0 warnings, Finished dev profile
npx tsc --noEmit                exit 0
npm run check:view              414 (was 388)
npm run check:display           359 (was 342)
npm run check:telemetry         OK
npm run check:palette           OK
npm run check:tokens            148/4
npm run check:symbols           OK
npm run check:catalog           OK
npm run check:settings          6
npm run build                   exit 0 — 166 modules, CSS 113.95 kB, JS 1,586.26 kB
git diff --check                clean
```

## Owed / not verified

- The **interactive LOOP / Mississippi Delta seam pan** is the operator's gesture: the dev tree is
  running and the compositing is live (logged above), but no scripted camera move was made (Rule 6
  — no automation).  What to look for: the fairway / coastline continuing across a cell edge, no
  fill over linework at the seam, no double labels, and no `style built` line while a cell stays
  inside the padded keep box.
- `npm run tauri build`; still owed from Slice D: the Overlays group visual pass.

