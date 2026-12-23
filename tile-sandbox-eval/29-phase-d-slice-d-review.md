# Phase D Slice D Delegate Review — Specialty Chart Overlay Seam (BOEM / USACE) (2026-12-23)

Scope: `src/chartOverlays.ts` (new — the adapter seam: `CHART_OVERLAY_ADAPTERS`, `CHART_OVERLAY_SLOT`,
`OVERLAY_FILL_OPACITY`, `overlayAdapter`, `OVERLAY_INSPECT_SOURCES`, `isOverlaySourceId`,
`OverlayVisibility` + `overlayVisibilityFromSettings`, `resolveOverlays`, `activeOverlays`,
`ChartOverlayLayer`, `ChartOverlayControls`), `src-tauri/src/chart_manifest.rs` (`KNOWN_KINDS` 4 → 6:
`boem-blocks`, `usace-survey`, both reserved; +1 test), `src-tauri/src/settings.rs`
(`show_boem_blocks`, `show_usace_survey`, `time_zone` + `TIME_ZONES`; +1 test, 3 tests extended),
`src/types.ts` (`ChartKind` +2, `TimeZone`, the 3 fields + defaults, `UnitPlaceholderSettings` + `time_zone`),
`src/chartStyle.ts` (`overlaySourceAndLayers`, `buildChartStyle(..., overlays)`, slot docs),
`src/chartDisplayPlan.ts` (`DisplayInput.overlays`, `DisplayPlan.overlays`, plan key, source order, I6/I7),
`src/chartDisplayApply.ts` (`plan.overlays` to both `buildChartStyle` calls), `src/chartInspect.ts`
(overlay sources inspectable beside `CHART_INSPECT_SOURCE = "chart"`), `src/components/SetupChartsSection.tsx`
(the **Overlays** group, `overlayRows`), `src/components/ChartView.tsx` (`resolveOverlays` → rows,
`activeOverlays` → plan, `overlayKey` effect dep), `src/App.tsx` (`changeOverlayVisibility`, `overlays` prop),
`src/components/SetupUnitsSection.tsx` (`time_zone` row, control-shape note),
`scripts/check-chart-{view,display,telemetry}.mjs`, and the four prose surfaces.

## Design

1. **One seam, one registry.**  `CHART_OVERLAY_ADAPTERS` describes both overlays completely: id, the
   reserved archive `kind` they claim, the `overlay-vectors` slot, the namespaced `overlay-<id>` source
   id + `overlay-<id>-` layer prefix, the source-layer their tiles carry, the palette roles their two
   layers read, and `installable: false`.  `overlayAdapter(id)` looks an adapter up from that one list.
2. **Kinds are reserved, not installable.**  `KNOWN_KINDS` gained `boem-blocks` and `usace-survey`
   (`INSTALLABLE_KINDS` still `["s57-pmtiles"]`), so a catalog entry may name them and `installability`
   refuses them with the kind in the reason.  No SQLite migration: `kind` is a text vocabulary in the
   inventory (Rule 11), and no table changed.
3. **No second installer UI.**  `resolveOverlays(coverage, visibility)` reads the inventory that
   `getChartStatus` already returns: an adapter with no archive of its kind is `not-installed`
   whatever the switch says; with an archive it is `hidden` or `visible` (lowest `archive_id` wins
   when several match — deterministic, never a stack).  The Charts section renders one compact row
   per adapter: a **disabled** `… — not installed` `Toggle` (with the explanation in its `ⓘ`
   popover) until an archive exists, otherwise a `Show …` switch.  Nothing pretends to install.
4. **`overlay-vectors` is the slot — above the chart, outside `chart-base`.**  `buildChartStyle`
   takes `overlays: ReadonlyArray<ChartOverlayLayer> = []`; per overlay it adds
   `sources[adapter.sourceId]` (vector, `tilesFor(archive.archive_id)` so the existing
   `installed_tile` protocol answers it by id — no second server, no second protocol; the archive's
   own `min_zoom`/`max_zoom`/`bounds`; `vectorSourceEncoding({ tile_type })` so an MLT overlay
   declares its encoding and an MVT one stays silent) and two layers (`…-fill` at
   `OVERLAY_FILL_OPACITY = 0.18` + `…-outline`) pushed **after** the coverage outlines.  The chart's
   own layer order, the MVT / MLT tiers and the 2-tier underlay are untouched; the display-category
   filter and the chart layer table never see an overlay layer (not a chart layer).  An overlay draws
   whether or not a chart archive is active.
5. **The plan owns the identity.**  `DisplayInput.overlays` (the visible overlays) → `DisplayPlan.overlays`
   (sorted by adapter id) + `sources` (chart → mlt-backdrop → backdrop → chart-coverage → `overlay-<id>`)
   + the plan key (`<id>:<archive_id>`), so installing or showing an overlay is a `reconcile` rebuild
   and hiding it leaves the plan byte-identical.  Apply builds the style from `plan.overlays` — no
   re-derivation.  `appliedFromPlan` already compares `plan.sources`, so a drifted overlay source is
   detected as a reconcile.
6. **Inspection admits the overlay source, nothing else.**  `isInspectableFeature` still requires
   `CHART_INSPECT_SOURCE` (`"chart"`) **or** an overlay source id from `OVERLAY_INSPECT_SOURCES`;
   `mlt-backdrop`, `backdrop`, `chart-coverage` and an unregistered `overlay-*` stay excluded, and
   `pick_areas` exclusion still applies.  Rows carry the overlay's own source-layer and properties,
   so the existing click-to-inspect panel needs no change.
7. **Visibility is persisted.**  `show_boem_blocks` / `show_usace_survey` (both default `true`,
   container `#[serde(default)]`, no migration) → `overlayVisibilityFromSettings` → ChartView; the
   acknowledgement says no overlay archive is installed.  `ChartView` resolves the overlays once and
   keys the style effect on the drawn list as a string (`overlayKey`), so a fresh prop object cannot
   re-plan on every render.
8. **Units polish (item 3, kept small).**  `time_zone` (`local` | `utc`, `local` first — every
   timestamp prints local time) joins the reserved placeholders: Rust constant + field + default +
   `normalized()` + the existing tests, `TimeZone` + `DEFAULT_SETTINGS` + `UnitPlaceholderSettings` in
   `src/types.ts`, one `RESERVED_ROWS` entry and the "Reserved / not yet wired" row.  The
   **control-shape direction** is recorded in the section doc: a unit is a labelled vocabulary → a
   `RadioGroup` (a `Combobox` only if a vocabulary grew past a handful), while the one boolean
   (`round_soundings`) is a `Toggle`.  Nothing else in the Units UI moved.

## Review findings (ocr delegate preview + rule + manual pass)

`ocr review` is unavailable in this environment (OpenRouter provider not configured), so the review
is `ocr delegate preview` (16 reviewable files, +875 / −42) + `ocr delegate rule` (Rust + TS groups)
+ a manual pass against those rules (no loose equality, no `any`, no `var`, no inline `style`, no
nested ternary, no `console.*`, no new CSS token).

1. **Caught by a gate while wiring (fixed in the change):** `check:catalog` matches the `ChartKind`
   union with `/export type ChartKind = ([^;]+);/`, and the multi-line form I first wrote puts a
   newline — not a space — after `=`.  The union is one line again (the gate's own contract).
2. **Caught by the gates while wiring (expected updates, recorded):** `check:display` pinned
   `sources.push(` × 4 and `check:view` pinned the apply `buildChartStyle` call shape and the style
   effect's dependency list; all three were extended with the overlay source / `plan.overlays` /
   `overlayKey` and say so in their messages.
3. **Determinism:** overlay ordering is a code-point compare (`compareIds` in the seam,
   `compareOverlayIds` in the plan — never `localeCompare`, which the plan purity rule forbids);
   two archives of one kind resolve to the lowest `archive_id`.
4. **No chart-layer-table drift:** overlay layer ids are template literals
   (`${layerPrefix}fill` / `-outline`), so the `check:view` id sweep (`/id: "…"/`) does not demand a
   `CHART_LAYER_DISPLAY_CATEGORIES` entry for them — correct, they are not chart layers and the
   category filter never runs over the `overlay-vectors` slot (asserted in the slot doc and the
   check:view style assertions).
5. **MVT isolation preserved:** the overlay source takes its encoding from the archive's own
   `tile_type` (`vectorSourceEncoding`), the chart/backdrop sources are untouched, and the 2-tier
   `mlt-backdrop` underlay ordering is unchanged (check:view + check:display).
6. **Inspection:** `CHART_INSPECT_SOURCE` is still `"chart"` (asserted); only the two registered
   overlay source ids joined it, and `overlay-unregistered` / `mlt-backdrop` / `backdrop` /
   `chart-coverage` are still refused (asserted).
7. **Docs brought in step:** `MASTER_GUARDRAILS.md` Rule 7 (specialty overlay paragraph), `AGENTS.md`
   (new "Specialty overlays" row; "eleven reserved placeholders"), `ui-standards.md` §4d (Charts
   Overlays group, eleven placeholders, `SetupChartArchive` prop), `tauri-standards.md` Rule 7
   (overlay seam sentence + `time_zone`), the `chartStyle.ts` slot docs, and the "ten → eleven"
   wording in `SetupUnitsSection` / `SetupDrawer`.

## Gates (all run after the review pass)

- `cargo test --lib` → **259 passed / 0 failed / 2 ignored** (was 257; the overlay-kind and
  overlay-visibility tests).
- `cargo check --all-targets` → **0 warnings**, exit 0.
- `npx tsc --noEmit` → exit 0.
- `check:view` → **388** (was 376); `check:display` → **318** (was 314); `check:telemetry` OK (overlay
  seam wiring + `time_zone` mirror + overlay visibility fields); `check:palette` OK; `check:tokens`
  **148 / 4**; `check:symbols` OK; `check:catalog` OK (`KNOWN_KINDS` ↔ `ChartKind` now 6 kinds);
  `check:settings` **6** sections agree; `npm run build` exit 0 (166 modules, CSS 113.95 kB,
  JS 1,579.59 kB, docs 40 files / 0.89 MB); `git diff --check` clean.
- A live `npm run tauri dev` tree was found and stopped before the Cargo gates (mistake §24):
  `tauri-master-template.exe` PID 63884 plus the cargo / tauri-cli / npm / vite nodes.

## Owed / not verified

- **Visual pass owed**: restart `npm run tauri:dev` and confirm the Charts section's Overlays group
  shows both adapters as *not installed* with their `ⓘ` popovers, and that nothing else on the chart
  changed (no overlay source in the style while none is installed).
- **No overlay archive can be installed in this build** (`INSTALLABLE_KINDS` is `s57-pmtiles` only),
  so the drawn overlay path — its source, the translucent fill + outline above the chart, the plan
  key, and a click returning overlay rows — is verified by the pure gates and fixture plans, not by a
  painted frame.  The first real BOEM / USACE archive is what will exercise it end to end.
- `npm run tauri build` was not run (unchanged from the previous slices' owed list).
