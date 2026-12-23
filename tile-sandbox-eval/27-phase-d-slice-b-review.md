# Phase D Slice B Delegate Review — Remaining Chart Feature Toggles, Text Group & Tides/Currents Stubs (2026-12-23)

Scope: `src-tauri/src/settings.rs` (9 persisted fields + 6 constants + a tide-source vocabulary +
2 tests), `src/types.ts` (`TideCurrentSource`, `TIDE_CURRENT_SOURCES`, the 9 `AppSettings` fields +
defaults), `src/chartPreset.ts` (`ChartToggles` gains `maritimeBoundaries` / `restrictedAreas` /
`cautionaryNotes` / `seabedFeatures` / `dataAccuracyNotes` / `textImportant`;
`MLT_MARITIME_BOUNDARY_CLASSES`, `MLT_RESTRICTED_AREA_CLASSES`, `MLT_CAUTIONARY_NOTE_CLASSES`,
`MLT_SEABED_FEATURE_CLASSES`, `MLT_DATA_ACCURACY_CLASSES`, `MLT_TEXT_IMPORTANT_CLASSES`,
`featureHiddenClasses`; `stylePresetKey` 15 bits; `stylePresetSettingsPatch` 18 → 24 fields),
`src/chartMltStyle.ts` (feature hide-lists on `lines` / `point_symbols` / `lines-boundary`; the
important text group), `src/App.tsx` (preset memo + `tides` prop + two handlers),
`src/components/ChartView.tsx` (`tides` prop), `src/components/SetupDrawer.tsx` (seventh section),
`src/components/SetupChartFeaturesSection.tsx` (five groups),
`src/components/SetupTextSymbolsSection.tsx` (fourth text group),
`src/components/SetupTidesCurrentsSection.tsx` (new),
`scripts/check-chart-{view,display,telemetry}.mjs`, and the three prose surfaces (`AGENTS.md`,
`.cline/rules/ui-standards.md`, `.cline/rules/tauri-standards.md`).

## Measurement (40 installed MLT archives, 40 decoded tiles)

226 `areas` / 652 `lines` / 538 `point_symbols` / 140 `text` features
(`tile-sandbox-eval/scratch/sliceB-probe.mjs`, gitignored).

- `lines` (33 classes) carries the limit and regulatory families: `ADMARE` 2, `TESARE` 2,
  `COSARE` 3, `EXEZNE` 2, `CONZNE` 2, `RESARE` 8, `CTNARE` 30, `DMPGRD` 8, `M_QUAL` 62,
  `WEDKLP` 2, plus the transport and hydrography classes (`COALNE`, `DEPCNT`, `SLCONS`, …).
- `point_symbols` (36 classes) is where the marks live: **`M_NPUB` 123 — the most common point mark
  in the corpus**; `CTNARE` 25, `RESARE` 10, `COSARE` 10, `EXEZNE` 10, `CONZNE` 6, `CTSARE` 5,
  `DMPGRD` 2, `TESARE` 2, `M_QUAL` 10, `M_SDAT` 2, `MARCUL` 1, `WEDKLP` 1.
- `text` (22 classes) sample values ground the fourth group: `CTSARE` → "Gulfmex Number 2
  Lightering Zone" [2]; `RESARE` → "Mississippi River Regulated Navigation Area" [2] and `ADMARE`
  → "Edgard" stay in the **names** group (measured as place/area names) so the four groups are
  pairwise disjoint; `SBDARE` ("mud", "sand", "mud sand") [17] stays in **other**.
- `MIPARE` and `SILTNK` decoded 0 in this probe (both in the earlier 90-archive Base hide-list);
  `M_ACCY` / `M_SREL` (S-57 accuracy / survey reliability) were never observed and are
  deliberately **not** listed — a hide-list names only what was measured or measured before.

## Design

1. **Settings, no SQLite migration.** Six shown-by-default switches (`show_maritime_boundaries`,
   `show_restricted_areas`, `show_cautionary_notes`, `show_seabed_features`,
   `show_data_accuracy_notes`, `text_important`) and three stubs (`show_tide_stations`,
   `show_current_stations`, `tide_current_source` = `none`), all on the container
   `#[serde(default)]`.  `normalized()` validates `tide_current_source` against
   `TIDE_CURRENT_SOURCES` (`none` | `local-file`) and falls back to `none`.  Two Rust tests: a legacy
   `{"theme":"dark"}` loads shown-by-default with the stubs off / `none`, and an unknown source
   falls back while the toggles and a valid source round-trip.
2. **Preset identity.** `ChartToggles` gains the six booleans (defaults true), `StylePresetSettings`
   the six snake_case keys, `stylePresetSettingsPatch` 24 fields, and `stylePresetKey` 15 bits — so
   every switch is a `reconcile` rebuild (`check:display` asserts each one moves the plan key).
   `App.tsx`'s `stylePresetFromSettings({…})` maps all 24 (the `check:view` round-trip gate already
   fails on a missing key).
3. **Feature switches = fail-open hide-lists on the geometry layers.**
   `featureHiddenClasses(toggles)` is the union of the families whose switch is off (empty when all
   are on, so the default filters stay byte-identical).  `mltChartLayers` wraps the `lines`
   (solid / dashed), the symbolized `lines-boundary` and both `point_symbols` filters with
   `classHiddenFilter(featureHidden)` — in **every** display category, because these are operator
   switches, not a display category; in Base it composes *inside* the Base class hide-list
   (`["all", ["all", dash, baseList], featList]`).  `mlt-backdrop-*` is the same builder, so it
   mirrors every hide-list (gate asserts the ids and the filters).  The measured `areas`
   source-layer carries none of these families, so `mlt-areas` is untouched.
4. **Fourth text group.** `mlt-text` pushes `classHiddenFilter(MLT_TEXT_IMPORTANT_CLASSES)` when
   `text_important` is off, beside the three existing groups — the filter is
   `["all", segmentLegendFilter(), …groupLists]`, so `SEGMENT <digits>` stays suppressed in every
   mode (asserted: the default carries `segmentLegendFilter()` alone; all four off yields one `all`
   over five children).
5. **Tides / currents are honest stubs.** No tide or current feed exists in this build and neither
   chart tier carries stations, so the three fields are **outside** `ChartPreset` (they change no
   style — a preset field would move `stylePresetKey` for a no-op).  They travel the same route as
   the sounding unit (`App.tsx` → `ChartView` → `SetupDrawer`), through a `SetupTidesCurrents` prop
   object shaped like `SetupWorkspaceActions`.  `SetupTidesCurrentsSection` states "No tide or
   current data source is configured", shows the source row, and each switch's own description says
   it persists for a future local feed and draws nothing today.  `tide_current_source` is a
   read-only `ui-defrow`, not a picker: offering `local-file` while no reader exists would be a
   control that does nothing.  The save acknowledgement says the chart is unchanged.
6. **Drawer.** A **seventh** wired section `tides-currents` (*Tides & Currents*, glyph `∿`) between
   *Charts* and *Workspace*; *Chart Features* grows five labelled `ToggleList` groups (safety
   fairways; maritime limits and regulatory areas; cautionary notes, seabed and data quality;
   cables and pipelines; light sectors) with a hint that the switches gate the drawn linework and
   marks while the text is governed by the Text & Symbols groups; *Text & Symbols* gains
   **Important text** as the first of its four groups.  Curated set only — no new CSS, no token, no
   inline style, no new dependency.


## Review findings (ocr delegate preview + rule + manual pass)

`ocr review` is unavailable in this environment (OpenRouter provider not configured), so the review
is `ocr delegate preview` (13 files / 874 insertions / 38 deletions) + `ocr delegate rule`
(system Rust + TS/JS groups) + a manual pass against those rules.

1. **Checked, no change:** the four text groups are pairwise disjoint by a gate over every pair
   (`textGroups.flatMap(…)`), so `RESARE` / `ADMARE` (names) and `CTSARE` (important) can never be
   hidden by two contradictory switches.
2. **Checked, no change:** the feature hide-lists sit *inside* the Base class hide-list rather than
   replacing it — a gate pins the exact nested filter
   (`["all", ["all", dash, baseList], featList]`) for Base + `maritime_boundaries` off.
3. **Checked, no change:** with every switch at its default the layer group is byte-identical to
   the default preset (gate), and `mlt-areas` / `mlt-depare-depth` / `mlt-lines-fairway` /
   `mlt-lines-safety` are untouched — no family class is measured on `areas`, the fairway highlight
   is an explicit emphasis and the safety contour is DEPCNT-only.
4. **Checked, no change:** the tide settings are deliberately *not* in `ChartPreset` (a field there
   would move `stylePresetKey` for something that changes no style); they take the `depthUnit`
   route instead, and `App.tsx`'s acknowledgement states the chart is unchanged.
5. **Docs/rule surfaces updated with the code:** `AGENTS.md` (chart-preset row),
   `.cline/rules/ui-standards.md` §4d (SetupDrawer row — seven sections, four text groups, Tides &
   Currents), `.cline/rules/tauri-standards.md` Rule 7 (the mariner toggles paragraph).
6. **Deliberate limit, recorded in the copy and here:** the feature switches gate the *geometry*
   (`lines` / `point_symbols`); the labels stay under the text groups (`SBDARE` "mud/sand" is
   "Other text", `RESARE` is "names").  The Text & Symbols hint says so, and the Chart Features
   hint says so — hiding an area does not hide its label, which is the same split the pipeline
   switches already have.

## Gates (all run after the review pass)

- `cargo test --lib` → **254 passed / 0 failed / 2 ignored** (was 252; the two new settings tests).
- `cargo check --all-targets` → **0 warnings**, exit 0.
- `npx tsc --noEmit` → exit 0.
- `check:view` → **376** unit checks (was 366); `check:display` → **314** (was 308);
  `check:telemetry` OK (Chart Features five groups, Text & Symbols four groups, the Tides & Currents
  section wired + the `tides` prop on `ChartView` / `App`); `check:palette` OK; `check:tokens`
  **148 / 4**; `check:symbols` OK; `check:catalog` OK; `check:settings` **6** sections agree;
  `npm run build` exit 0 (163 modules, CSS 113.53 kB, JS 1,569.96 kB, docs 40 files / 0.89 MB);
  `git diff --check` clean.
- A live `npm run tauri dev` tree was found and stopped before the Cargo gates (mistake §24):
  `tauri-master-template.exe` PID 51464 plus the cargo / tauri-cli / npm / vite nodes.

## Owed / not verified

- **Visual pass owed**: restart `npm run tauri:dev` and confirm the *Chart Features* groups, the
  Important text switch and the *Tides & Currents* stub section render, and that turning
  `Show restricted areas` off removes the `CTNARE` / `RESARE` linework and marks in Standard.
- `npm run tauri build` was not run (unchanged from the previous slice's owed list).
- The tide/current switches are persisted only — by design there is no layer, no feed and no
  station list to verify until one is wired.

