# Phase D Slice A Delegate Review — Chart Features Section & Safety Fairway Highlight (2026-12-23)

Scope: `src-tauri/src/settings.rs` (2 persisted toggles + 2 constants + 2 tests),
`src/types.ts` (the 2 `AppSettings` fields + defaults), `src/chartPreset.ts` (`ChartToggles`
gains `highlightSafetyFairways` / `allowBaseUtilities`; `MLT_FAIRWAY_CLASSES`,
`MLT_FAIRWAY_HIGHLIGHT_DASH`, `baseClassHideList`, `isUtilityChartLayer`,
`mlt-lines-fairway` category, `stylePresetFromSettings` / `stylePresetKey` /
`stylePresetSettingsPatch` — 18 fields), `src/chartMltStyle.ts` (`lines-fairway` layer, the Base
hide-list through `baseClassHideList`), `src/chartStyle.ts` (`allow_base_utilities` admits the
converted-NOAA `pipeline-*` layers in Base), `src/chartPalette.ts` (`fairwayHighlight` role,
floor + dimmer), `src/styles/theme.css` + `docs-site/src/css/tokens.css`
(`--chart-fairway-highlight` × 3 schemes), `src/components/SetupChartFeaturesSection.tsx` (new),
`src/components/SetupChartsSection.tsx` (toggles removed), `src/components/SetupDrawer.tsx`
(sixth wired section), `src/App.tsx` (preset memo), `scripts/check-chart-{view,display,palette,
telemetry}.mjs`, and the three prose surfaces (`AGENTS.md`, `.cline/rules/ui-standards.md`,
`.cline/rules/tauri-standards.md`).

## Measurement (14 installed MLT archives, 14 decoded tiles, 365 `lines` features)

- `lines`: **29 classes**; the fairway family in this sample is `FAIRWY` = 7 lines and 2 `text`
  labels.  `TSSLPT` / `TSSBND` / `TSEZNE` / `DWRTPT` decoded **0** — `TSSLPT` and `TSSBND` are in
  the earlier 90-archive measurement that built `MLT_BASE_HIDDEN_CLASSES`, while `TSEZNE` (TSS
  zone) and `DWRTPT` (deep-water route part) are named by the task and not observed here.  The
  highlight filter is a membership test, so a class a chart does not carry draws nothing — no
  fabricated line.
- `point_symbols`: 23 classes, **no** fairway/TSS class in the sample → the highlight is a
  linework layer only (the task names the classes, not marks).
- Palette calibration (measured with `contrastRatio` against each scheme's sea):
  `--chart-area` day 5.16:1 / dusk 1.94:1 / night **1.16:1** (invisible as a highlight);

## Design

1. **Settings, no SQLite migration.** `highlight_safety_fairways` and `allow_base_utilities`, both
   `false` by default, riding the struct's existing container `#[serde(default)]`; no `normalized()`
   branch (a bool needs no validation).  Two Rust tests: legacy JSON keeps both off and mirrors the
   constants; a true/true and false/false round-trip survives serialize → parse → normalise.
2. **Preset identity.** `ChartToggles` gains `highlightSafetyFairways` and `allowBaseUtilities`
   (`DEFAULT_CHART_TOGGLES` ⇒ false), `StylePresetSettings` the two snake_case fields,
   `ChartPresetSettingsPatch` 16 → **18** fields, and `stylePresetKey` the two extra bits
   (`/9-bit string/boundaryStyle/pointSymbolStyle`) — so flipping either is a `reconcile` rebuild.
3. **Highlight layer.** `mlt-lines-fairway` on the `lines` source-layer, emitted only when
   `highlightSafetyFairways` is on: filter
   `["in", ["get","class"], ["literal", MLT_FAIRWAY_CLASSES]]`, paint `palette.fairwayHighlight`,
   width `["interpolate", … 10 → 2.4, 14 → 4]`, dash `MLT_FAIRWAY_HIGHLIGHT_DASH` `[4, 2]` (not the
   boundary dash-dot `[6,2,1,2]`), opacity 0.95 (0.55 on the backdrop tier).  Pushed after
   `lines-solid` / `lines-dashed` and before `lines-boundary` / `lines-safety`, so the boundary arc
   and the safety contour keep their place on top.  **Deliberately not `baseClassFiltered`**: the
   operator asked for the emphasis, so it draws in Base too — where the hide-list would otherwise
   drop FAIRWY / TSSLPT / TSSBND.  The `mlt-backdrop-*` tier is the same builder (namespaced id,
   muted opacity) and the layer is registered `display_base` in `CHART_LAYER_DISPLAY_CATEGORIES`
   (check:view asserts both).
4. **New palette role, not an alias.** `fairwayHighlight` → `--chart-fairway-highlight` in `:root`,
   `[data-chart-scheme="dusk"]`, `[data-chart-scheme="night"]` and its docs mirror;
   `CONTRAST_FLOORS.fairwayHighlight = 1.5`; added to the dimmer's floored role loop and to the
   gate's `FLOORED` list.  It is **not** a duplicate of `--chart-area`: the night value is lifted
   (1.16 → 1.68:1) because a highlight that is invisible is a broken feature, and the day value is
   deeper than the area fill it sits on.
5. **`allow_base_utilities` — one override, two tiers.** `baseClassHideList(toggles)` returns
   `MLT_BASE_HIDDEN_CLASSES` unchanged by default and, when the toggle is on, the same list minus
   `MLT_PIPELINE_CLASSES` + `MLT_CABLE_CLASSES` (exactly the four utility classes; order and every
   other hide preserved).  `mltChartLayers` feeds that list into `baseClassFiltered`, and
   `buildChartStyle`'s category filter additionally admits the converted-NOAA `pipeline-*` layers
   (`isUtilityChartLayer`) in Base.  The pipeline / cable switches keep gating paint, so "admitted
   to Base" and "hidden by switch" compose.  Standard and Other are untouched (check:view asserts
   the byte-identical default layer group).
6. **Drawer — a sixth wired section.** New `SetupChartFeaturesSection` (three labelled `ToggleList`
   groups: *Safety fairways*, *Cables and pipelines* — cables, pipelines, allow Base utilities — and
   *Light sectors*), mounted by `SetupDrawer` as `chart-features` between *Text & Symbols* and
   *Charts*; `SetupChartsSection` keeps the archive record, the scale lock and the actions and drops
   the `preset` / `onPresetChange` props.  UI is the curated set only — `Toggle` rows inside
   `ToggleList`, `ui-stack` / `ui-hint` layout text, no new CSS, no token.
7. **Gates moved with the code.** `check:telemetry` asserts the new section's wiring, its five
   needles and a **negative** assertion that the Charts section no longer carries the toggles;
   `check:view` adds 11 assertions (class list, dash, hide-list override, layer order, Base drawing,
   backdrop mirror, category registration, the Base-only scope, the utility predicate) plus a
   **round-trip guard**: every key of `stylePresetSettingsPatch` must appear in `App.tsx`'s

## Review findings (ocr delegate preview + rule + manual pass)

`ocr review` is unavailable in this environment (OpenRouter provider not configured), so the review
is `ocr delegate preview` (15 files / 573 insertions / 87 deletions) + `ocr delegate rule`
(system Rust + TS/JS groups) + a manual pass against those rules.

1. **BLOCKING — found by manual review: `App.tsx` never mapped the two new settings.**
   `stylePresetFromSettings({ … })` in `Dashboard` lists its settings explicitly (every field is
   optional in `StylePresetSettings`), so `highlight_safety_fairways` and `allow_base_utilities`
   would have been persisted and then silently ignored — the toggle would save and do nothing, and
   `tsc` cannot see it.  Fixed by adding both fields to the object **and** the `useMemo` dependency
   array, and a regression gate was added (`check:view` now fails when any patch key is missing
   from that call) — it would have failed before the fix.
2. **Checked, no change:** the new `setToggle` helper in `SetupChartFeaturesSection` mirrors
   `SetupTextSymbolsSection`'s existing shape (computed key over `keyof ChartPreset["toggles"]`);
   no `any`, no `==` / `!=`, no `var`, no inline `style`, no nested ternary, no `console.*`, no
   inner component (a scan over the added lines returns only MapLibre filter arrays for `!=`).
3. **Checked, no change:** `mlt-lines-fairway` is not `baseClassFiltered`, so in Base it draws
   *over* the ordinary line layer where that layer still holds the class (TSEZNE / DWRTPT are not in
   the hide-list).  That is the same overlay relationship Standard and Other have, and the layer
   order (highlight above linework, below boundary and safety contour) is asserted.
4. **Checked, no change:** a converted-NOAA chart has no cable layers (the converter whitelist
   carries pipelines only), so `isUtilityChartLayer` is the `pipeline-` prefix alone — stated in its
   doc comment rather than hidden behind an empty cable branch.
5. **Docs/rule surfaces updated with the code** so no surface still says the toggles live in the
   Charts section: `AGENTS.md` (chart-preset row), `.cline/rules/ui-standards.md` §4d (SetupDrawer
   row, five → six sections), `.cline/rules/tauri-standards.md` Rule 7 (the mariner toggles
   paragraph).

## Gates (all run after the review fix)

- `cargo test --lib` → **252 passed / 0 failed / 2 ignored** (was 250; the two new settings tests).
- `cargo check --all-targets` → **0 warnings**, exit 0 (no `dead_code` on the two new constants).
- `npx tsc --noEmit` → exit 0.
- `check:view` → **366** unit checks (was 355); `check:display` → **308** (was 306);
  `check:telemetry` OK; `check:palette` OK (18 scheme roles + 4 fixed, three schemes calibrated);
  `check:tokens` **148 / 4** (was 145 / 4); `check:symbols` OK; `check:catalog` OK;
  `check:settings` **6** sections agree; `npm run build` exit 0 (162 modules, CSS 113.53 kB,
  JS 1,563.47 kB, docs 40 files / 0.89 MB); `git diff --check` clean.
- A live `npm run tauri dev` tree was found and stopped before the Cargo gates (mistake §24):
  `tauri-master-template.exe` PID 59976 plus the cargo / tauri-cli / npm / vite nodes.

## Owed / not verified

- **Visual pass owed**: restart `npm run tauri:dev` and confirm the drawer's new *Chart Features*
  section renders, the highlight draws on a fairway cell, and the highlight is legible in Dusk and
  Night (the palette numbers are measured, the painted frame is not).
- `npm run tauri build` was not run (unchanged from the previous slice's owed list).
- The MVT (converted-NOAA) tier gets the `allow_base_utilities` admission but no fairway highlight
  layer — its pipeline / fairway families are separate style layers without a `class` attribute.

   `stylePresetFromSettings({…})` call; `check:display` adds both toggles to the plan-key loop and
   to the documented-defaults assertion.

  `--chart-fairway-highlight` `#940f94` / `#8a1c8a` / `#5a145a` → day **6.19:1**, dusk **2.61:1**,
  night **1.68:1** (dusk at the 35 % dimmer floor: 1.51 ≥ the 1.5 floor; night's dimmer is the
  no-op `{1,1}`).  Neither value is neon.
