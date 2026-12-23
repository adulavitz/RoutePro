# Phase D Slice E1 Review — Reader Headroom & Pure Multi-Cell Selector (2026-12-23)

Scope: `src-tauri/src/chart_store.rs` (`OPEN_READER_CAPACITY` 4 → 8, header comment, the three
constant-coupled LRU tests rewritten against the constant), `src/chartComposite.ts` (new pure module:
`MAX_COMPOSITED_CELLS`, `COMPOSITE_KEEP_MARGIN`, `COMPOSITE_ZOOM_DEADBAND`,
`COMPOSITED_CELL_SOURCE_PREFIX`, `COMPOSITE_TRACE_LIMIT`, `CompositeInput`, `CompositeDecision`,
`CompositeCandidateTrace`, `compositedCellSourceId`, `compositedCellLayerPrefix`,
`selectCompositedCells`, `describeCompositedCells`), `scripts/check-chart-display.mjs` (import block,
purity `pureFiles` entry, header item 6, a new `3c` section, report line), and the memory-bank
record.  **Unwired on purpose**: no source id, layer, plan key, `ChartView`, `chartStyle.ts`,
`chartDisplayPlan.ts` or `chartInspect.ts` change — E2/E3 carry the wiring.

## Design

1. **One pure selector, mirroring `chartMltBackdrop.ts`.**  `selectCompositedCells({ active, archives,
   view, current? })` answers `{ cells, reason, candidates, nonMltRows }`; `describeCompositedCells`
   formats the same decision as one line.  No MapLibre, React, clock, logging, timers or
   `localeCompare` — added to `check:display`'s `pureFiles` list.
2. **Same-band MLT only, anchored on the active archive's `band_priority`.**  Guards refuse: no active
   archive, a non-MLT active archive, non-finite active bounds, an unreadable viewport, a non-finite
   zoom, and an active archive whose row records no band (`band_priority === null`) — same-band
   cannot be proven, so nothing is guessed.  MVT rows are counted in `nonMltRows` and never listed
   or composited.  The active archive is never a candidate.
3. **Entry rules.**  `usableMltCoverageRow` (finite bounds + a usable zoom range, the helper the
   underlay already uses), `row.band_priority === activePriority`, `row.min_zoom <= view.zoom`
   (MapLibre requests no tile below a source's `minzoom`), and a **positive** `boundsOverlapArea`
   with the viewport — a cell that only touches the edge adds no pixel.
4. **Sticky slots.**  A cell in `current` keeps its seat while it still qualifies and intersects the
   viewport grown by `COMPOSITE_KEEP_MARGIN` (0.15 of its own span per side) and while the zoom is
   within `COMPOSITE_ZOOM_DEADBAND` (0.25) of its floor.  Sticky seats are taken first; ranked
   newcomers fill what the cap leaves.
5. **Zoom deadband = floor-band hysteresis.**  Entering needs `zoom >= min_zoom`, staying needs
   `zoom >= min_zoom - 0.25`.  Stateless (no caller-held previous zoom) and aimed at the measured
   thrash source: `BAND_FLOOR_GRACE = 1` makes two bands eligible across one zoom step, so a hover
   at the floor would otherwise re-select on every settle.
6. **Ranking and cap.**  `boundsOverlapArea(row, view) ↓` → `boundsArea ↑` → `compareArchiveId ↑`;
   `MAX_COMPOSITED_CELLS = 4` seats beyond the active archive; seated cells are always emitted in
   rank order, so the same inputs answer the same array whatever order the inventory arrived in.
7. **Bounded trace.**  Candidate rows carry a measured verdict (`eligible`, `eligible (kept within
   the zoom deadband: …)`, `eligible (not seated — 4-cell cap)`, `floor z11 > view z10.5`,
   `not the same band (band coastal, priority 2)`, `outside the view`, `bounds/zoom not finite`),
   eligible rows first, capped at `COMPOSITE_TRACE_LIMIT = 8` — the same shape as
   `chartMltBackdrop.boundTrace`.
8. **Namespacing.**  `compositedCellSourceId(id)` → `mlt-cell-<id>`, `compositedCellLayerPrefix(id)` →
   `mlt-cell-<id>-`: neither can collide with `chart` / `mlt-*` / `mlt-backdrop` / `backdrop` /
   `chart-coverage` / `overlay-*`.
9. **Reader capacity 4 → 8.**  The Phase 1 budget was sized for the active archive plus the underlay;
   a full same-band set is the active chart + up to four cells + the coarser underlay.  The ceiling
   still bounds memory (≈ +131 KB private commit per handle, the measured spike figure).

## Measured basis (installed corpus, read-only)

- **341 archives / 153.8 MB**; 331 MLT (harbour 207, approach 102, coastal 17, general 4, overview 1)
  + 10 unbanded MVT.  Effective floors from `chart_band.rs`: 4 / 7 / 9 / 11 / 13 / 15.
- **Same-band cells are disjoint**: 0 overlapping pairs inside every banded group; the only 12
  overlapping pairs are among the 10 unbanded MVT archives (which never composite).
- **The seam clips exactly and duplicates nothing**: decoded z12 tiles `1010/1693…1697` across the
  US4LA1FI | US4LA1FJ edge (lon −91.20) — A's max local x 1420 = B's min local x, **0 duplicate
  signatures in 1,873 features**, each feature carrying its own `cell`.
- **Cross-band overlap is generalisation, not duplication**: coastal vs approach on one z10 tile —
  `oscl` 90,000 vs 22,500, 0 duplicate signatures → the reason compositing stops at one band.
- **The reader LRU was already churning**: **77 `evicted open reader`** lines in the last operator
  session with two archives in play.
- **Coverage vs cap** (60 sampled views): four same-band cells cover 0.90–1.00 of the frame at the
  nominal (even) band zooms; at the one-zoom grace edges they cover a median 0.61 (z11) / 0.50
  (z13), which is why the coarser `mlt-backdrop` tier stays.

## Review findings (manual self-review pass)

`ocr review` is unavailable here (provider not configured) and `ocr delegate preview` diffs commit
refs — it cannot see an uncommitted working tree — so this pass was a manual review of the working
diff against the command output.

1. **Gate-caught test fix (the only failure).**  The first `check:display` run failed one new
   assertion: the sticky case asserted `cell-beyond`'s verdict from the trace, but the trace is
   capped at 8 rows with eligible rows first, so a far rejection is (by design) not listed.  The
   module was right; the assertion now checks that the cell is not seated and not named in the
   reason.  The bound is the same one `chartMltBackdrop` has always had.
2. **Edge-touching cells.**  `boundsIntersect` alone would seat a cell whose only contact with the
   viewport is an edge (overlap area 0) — it would draw nothing and consume a seat.  Entry now
   requires `boundsOverlapArea(...) > 0`; the sticky keep still uses `boundsIntersect` on the
   padded box, where the padding guarantees real overlap.
3. **Deadband formulation.**  A caller-supplied previous zoom would have added state to the future
   wiring and only masked the floor crossing; the floor-band hysteresis is stateless and matches the
   actual `BAND_FLOOR_GRACE` thrash.  Tested in both directions (z10.85 keeps, z10.7 drops).
4. **Sticky cap verdict.**  When a sticky cell is displaced by the cap (only reachable if a caller
   hands in more than four valid `current` ids), its trace verdict becomes the cap message and the
   deadband note is overwritten.  Cosmetic, unreachable from the module's own output; left as is.
5. **Tile-cache constants untouched.**  `MAX_TILE_CACHE_SIZE = 512` / `MAX_TILE_CACHE_ZOOM_LEVELS
   = 4` are pinned by `check:display:1207-1211` and no source exists yet — raising them here would
   be a speculative change.  Recorded as an E3 item with the gate-literal update.
6. **LRU tests read the constant.**  All three coupled tests now derive from `OPEN_READER_CAPACITY`
   (`archives[..OPEN_READER_CAPACITY]`, `OPEN_READER_CAPACITY + 1`, `OPEN_READER_CAPACITY - 1`), and
   one asserts the value `8` with its reason — a future change moves one constant and its own
   assertion, not three fixtures.
7. **Purity.**  `chartComposite.ts` is in `pureFiles` and passes the forbidden-token sweep (no
   MapLibre import, DOM, clock, random, `localeCompare`, console, timers, logging).

## Gates (all run after the review pass)

Operator `tauri dev` tree stopped first (PID 65340 + its node children, mistake §24).

```
cargo test --lib                259 passed / 0 failed / 2 ignored   (includes the 3 rewritten LRU tests)
cargo check --all-targets       0 warnings, Finished dev profile
npx tsc --noEmit                exit 0
npm run check:view              388 (unchanged — nothing wired)
npm run check:display           342 (was 318: 24 compositing checks + purity entry)
npm run check:telemetry         OK
npm run check:palette           OK
npm run check:tokens            148/4
npm run check:symbols           OK
npm run check:catalog           OK
npm run check:settings          6
npm run build                   exit 0 — 166 modules, CSS 113.95 kB, JS 1,579.59 kB (unchanged)
git diff --check                clean
```

## Owed / not verified

- `npm run tauri:dev` and `npm run tauri build` were **not** run: the selector is not imported by
  the app yet, so the bundle and every frame are unchanged by construction (the build's byte sizes
  confirm it).  The compositing feature's own visual pass belongs to E2.
- Still owed from Slice D: the Overlays group visual pass and `npm run tauri build`.
- The 77-eviction figure comes from the operator's last session log; the post-change eviction count
  can only be re-measured once compositing is actually driving more than two archives (E3).

