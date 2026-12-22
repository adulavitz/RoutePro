# Phase C Delegate Review — S-52 Display Presets, Depth Shading & Contours + Phase B Units UI Audit (2026-12-22)

Scope: `src/chartPreset.ts` (new: display categories, depth shading, contour thresholds, the layer
category table, `depthShadeStep`, `safetyContourRange`, `stylePresetKey`), `src/chartStyle.ts`
(preset parameter, `depare` step, `depcnt-safety`, the chart-base category filter, preset into the
MLT tiers), `src/chartMltStyle.ts` (`mlt-depare-depth`, `mlt-lines-safety`, `MltLayerOptions.preset`),
`src/chartDisplayPlan.ts` (optional `DisplayInput.stylePreset`, `DisplayPlan.stylePreset`, plan key
suffix), `src/chartDisplayApply.ts` (passes `plan.stylePreset` to both style builds),
`src/components/ChartView.tsx` (`stylePreset` / `onStylePresetChange`, `onDepthUnitChange`, style
effect dependency, SetupDrawer props), `src/App.tsx` (memoised preset, `changeStylePreset`,
`changeDepthUnit`, `saveSettings(patch, message?)`), `src/components/SetupDisplaySection.tsx`
(display category), `src/components/SetupDepthsSection.tsx` (new: depth shading, contour drafts,
sounding-unit quick toggle), `src/components/SetupDrawer.tsx` (four wired sections, two new prop
pairs), `src/types.ts` + `src-tauri/src/settings.rs` (5 settings, vocabularies, clamps, 3 tests),
`scripts/check-chart-{view,display,telemetry}.mjs`, `MASTER_GUARDRAILS.md` Rule 7,
`.cline/rules/{ui,tauri}-standards.md`, `AGENTS.md`.

## Part 1 — Phase B units UI visibility audit

- `units_distance` (`nm` | `km`) and `units_speed` (`kt` | `kmh`): surfaced **only** in Settings →
  Appearance (`AppearancePane.tsx` `Display units` → three `RadioGroup`s, wired from
  `SettingsWindow.tsx`); no chart-side control and no reader in the chart yet — they are persisted
  for the readouts that will use them (documented in the pane's hint).
- `units_depth` (`m` | `ft`): Settings → Appearance radio **and** the new `SetupDrawer` → Depths
  quick toggle (`Soundings in feet`, a `Toggle` row).  Both write the same persisted `units_depth`
  through `apply_settings`; the dashboard learns of a Settings-window change from the existing
  `settings:changed` broadcast.  Observable effect: the status strip's soundings unit and the
  click-to-inspect depth facts.
- `round_soundings`: Settings → Appearance toggle only; it changes the inspector's depth formatting
  (`formatInspectFact` → `formatSoundingDepth`), not the strip.
- `meteorology_units`: remains a non-interactive placeholder — `METEOROLOGY_UNITS_PLACEHOLDER` in
  Rust, no vocabulary, no validation, no reader, no UI; no SQLite migration (preferences live in
  `settings.json`, Rule 11 untouched).
- **Quick-toggle decision:** appropriate for `units_depth` only (it has an observable chart-side
  readout); a toggle for a value nothing displays would be a fake control.  It is compliant:
  `check:settings` gates the tab vocabulary / Rust validator / window routing / pane barrel and is
  unaffected (6 sections agree); `ui-standards.md` Rule 7 holds — approved `Toggle` in a
  `ToggleList` inside `ui-stack`, no new CSS, no inline style, no new token, no new dependency.

## Tool runs

- `ocr review` unavailable in this environment: `Error: resolve LLM endpoint: resolve OCR config
  file: provider "OpenRouter" is set but not configured in providers section` (same failure as
  Phases 14 / 15 / B).
- `ocr delegate preview` → **15 reviewable files, +1180 / −53** (3 `.md` files excluded as
  `unsupported_ext`).
- `ocr delegate rule <15 files>` → the two system rule groups (TS/JS/TSX and Rust) — typos, dead
  code, quality (duplicates, hardcoding, no `var`/`==`/`any`, no nested ternaries), React best
  practices, async, security / Rust ownership, error handling, unsafe, concurrency, type design,
  macros, security.  Applied by self-review over the whole diff.
- Gates after the fixes: `cargo test --lib` **247 passed / 0 failed / 2 ignored**;
  `cargo check --all-targets` 0 warnings; `npx tsc --noEmit` 0; `check:view` **261**;
  `check:display` **266**; `check:telemetry`, `check:catalog`, `check:palette`, `check:symbols`,
  `check:settings` OK; `check:tokens` 145/4; `npm run build` exit 0; `git diff --check` clean.

## Self-review findings (fixed before checkpoint)

1. **Prototype-chain lookup in `layerDisplayCategory`** — a bare `TABLE[layerId] ?? default` would
   read `Object.prototype` members for an id like `constructor`; now an own-property guard
   (`Object.prototype.hasOwnProperty.call`, not `Object.hasOwn` — the project's TS lib target
   predates ES2022) wraps the lookup, so an unregistered id always answers the documented default.
2. **Contour draft left non-canonical** — typing `10.0` where the persisted value is `10` returned
   early without rewriting the field; the equal-value branch now canonicalises the draft text
   (`10.0` → `10`) and still saves nothing.
3. **Plan purity rule (found while wiring)** — `chartDisplayPlan.ts` must not reach `chartStyle`
   (`check:display`); the preset module therefore lives at `src/chartPreset.ts` (pure: type-only
   imports, asserted in the gate's `pureFiles` list) rather than under a `chartStyle*` name.

## Checked, no finding

- **Honesty / no fabricated depths** — a non-finite contour answers its default; thresholds clamp
  into 0–500 m; shallow ≤ safety ≤ deep is enforced in both Rust and the TS normaliser; a DEPARE
  with no usable `drval1` falls back to 0 m (the conservative shallowest tint); a line with no
  `valdco` falls back to −1, outside the safety range.
- **Plan/rebuild semantics** — the preset enters `planKey`, so a category / shading / contour
  change is a `reconcile` style rebuild (never paint-only) and brightness stays paint-only;
  `DisplayPlan.stylePreset` is the normalised value so Apply never re-derives it; `planDisplay`
  called without a preset plans the default and keeps the identical key.
- **Layer safety** — the category filter applies to the chart-base slot only (background, land
  backdrop, coverage outlines stay); an unregistered layer id is treated as Base (fail-open, never
  silently hidden) and `check:view` asserts every id is registered; the MLT backdrop tier strips
  its prefix before asking the table.
- **Depth tint** — the MLT depth fill is a separate layer above `areas` filtered to `class ==
  "DEPARE"`, so land and the other areas keep their measured `color_token` fill; `to-number`
  accepts a numeric string; the default preset reproduces the shipped four-shade 5/10/30 m step.
- **React** — no nested ternary, no render side effects, `preset`/`depthUnit` are props, the App
  preset is a `useMemo` over the five settings fields (stable identity for the effect dependency),
  contour drafts are controlled with a `useEffect` resync from the authoritative record.
- **Rust** — no `unwrap`/`expect` outside tests, constants documented and used, `#[serde(default)]`
  container attribute covers the new fields, 3 new tests (legacy defaults, unknown identifiers,
  clamp + order + round-trip).
- **Rules** — no new dependency, CSS, token, capability scope, icon package or SQLite migration;
  the SetupDrawer sections, the Display/Depths controls and the App/ChartView prop wiring are
  asserted by `check:telemetry`.

## Result

No remaining findings from self-review.  Not covered live: the operator visual pass
(`npm run tauri:dev` was stopped for the Cargo gates and must be restarted) — depth shading in
Day/Dusk/Night on both an MLT and an MVT chart, the safety-contour highlight, the category
switch, and the Depths section controls; packaged `npm run tauri build`.

## Review round 2 — pre-commit pass over the uncommitted Phase C tree (2026-12-22)

Graphical pass feedback the operator reported after the first round: with **Base** selected,
pipelines / point marks still drew; with **Standard** selected, `SEGMENT *` labels drew.

- **Tool runs:** `ocr delegate preview` → 15 reviewable files, +1423 / −54; `ocr delegate rule`
  → the same two rule groups; self-review of the full `git diff` plus the new files.
- **Verified:**
  - `src/chartPreset.ts` purity — type-only imports (`./chartPalette.ts`, `./types.ts`), no DOM,
    no MapLibre value import, no logging; listed in `check:display`'s `pureFiles`;
    `chartDisplayPlan.ts` imports `chartPreset` (never `chartStyle`) — `check:display` green.
  - Contour canonicalisation — `0 ≤ shallow ≤ safety ≤ deep ≤ 500` in both normalisers; the plan
    key carries the normalised preset; `check:display` 266.
  - Prototype-safe lookups — `layerDisplayCategory` uses `Object.prototype.hasOwnProperty.call`.
  - `display_category` filtering — applied to the chart-base slot only; `background`,
    `backdrop-land`, `chart-coverage-outline*` are map context and never filtered; the MLT
    underlay tier (`mlt-backdrop-*`) **is** filtered through the prefix-stripped id.
  - `AppSettings` — container `#[serde(default)]`, all five new fields present in `Default`,
    `normalized()` validates/clamps/orders, 3 tests green; `meteorology_units` remains a
    placeholder with no reader and no UI; `src-tauri/migrations/` is untouched (no SQLite change).
- **Findings fixed in this round:**
  1. **`clampContour` coerced `null` / `""` to 0 m** — `Number(null)` and `Number("")` are `0`, so
     a null or blank stored contour would have become a fabricated 0 m threshold instead of its
     default.  Extracted `toFiniteNumber` (number passes, non-blank numeric string parses,
     anything else is `NaN` → default); two gate assertions added (`check:view` 263).
  2. **Six stale comments** from the Phase C wiring: `SetupDrawer.tsx` module header (still said
     "two remaining sections (Depths, Text & Symbols)" — now four wired sections + one stub);
     `chartDisplayPlan.ts` invariant I6 and the `planKey` field doc (did not name the S-52 preset);
     `ChartView.tsx` style-effect comment (preset change arrives through `reconcile`); the
     `MltLayerOptions` doc and `chartSourceAndLayers` doc (did not name `preset`); and
     `ui-standards.md` §7's gate description (Display, **Depths**, Charts and Workspace).
  3. **MLT category granularity documented, not patched** — the filtering is per style layer.  A
     converted-NOAA (MVT) chart has one layer per S-57 class, so Base hides `pipsol` / `pipohd` /
     `pipare` / `fairwy` / `achare` / `tsslpt` / `tsezne` / `tssbnd` / `resare` / `morfac` exactly.
     An MLT chart carries tile57's coarse source-layers: `lines`, `point_symbols` and `text` each
     mix every class inside ONE style layer, so in Base `mlt-lines-*` still draws pipeline/cable
     and boundary linework and `mlt-point-symbols` still dots the marks the 22-sprite atlas does
     not cover, and in Standard `mlt-text` includes light-sector legend text (`SEGMENT …`) that
     S-52 keeps in the separate `text_names` / `show_light_descriptions` / `text_other` groups.
     Fixing it needs class-level filters built from the measured MLT `class` vocabulary (never
     guessed) — recorded as the Phase D follow-up in the `chartPreset.ts` table doc, the
     decision log and the hand-off note.
- **Left alone (style nitpicks):** the A/B/C category comment grouping in `chartPreset.ts`, and
  the repeated `to-number` value expression in the two MLT preset layers.
- **Gates re-run after the fixes:** see the decision-log entry — all green.

