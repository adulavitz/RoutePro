# Phase D Slice C Delegate Review — Units Schema Expansion (Placeholders First) & Drawer Density Polish (2026-12-23)

Scope: `src-tauri/src/settings.rs` (10 reserved fields + 10 vocabularies + a shared
`normalize_choice` helper + 3 tests), `src/types.ts` (10 union types, the 10 `AppSettings` fields +
defaults, `UnitPlaceholderSettings`), `src/components/ui/Toggle.tsx` (`info` slot + `.ui-toggle-row`
wrapper), `src/components/ui/ui.css` (row wrapper owns separator/hover, `.ui-toggle__info`,
`.ui-toggle-list` overflow + row corner rounding, `.ui-popover` width 340 → 280),
`src/components/SetupInfoPopover.tsx` (new — the `ⓘ` `Popover` affordance),
`src/components/SetupUnitsSection.tsx` (new — the single Units surface),
`src/components/SetupChartFeaturesSection.tsx`, `SetupTextSymbolsSection.tsx`,
`SetupTidesCurrentsSection.tsx` (compact rows + geometry-only / `text_other` hint),
`src/components/SetupDepthsSection.tsx` (unit toggle removed), `src/components/settings/AppearancePane.tsx`
+ `src/SettingsWindow.tsx` (unit controls removed), `src/components/SetupDrawer.tsx` (eighth
section `units`), `src/components/ChartView.tsx`, `src/App.tsx` (handlers + `units` prop),
`scripts/check-chart-telemetry.mjs`, and the four prose surfaces (`MASTER_GUARDRAILS.md` Rule 7,
`.cline/rules/ui-standards.md`, `.cline/rules/tauri-standards.md`, `AGENTS.md`).

## Part 1 — drawer density

- `Toggle` gains an **`info` slot** rendered as a **sibling** of the row's `<label>` inside a new
  `.ui-toggle-row` wrapper (the row separator and the hover fill moved to the wrapper, the disabled
  rule to `.ui-toggle-row:has(...)`, the info trigger to `.ui-toggle__info`).  A `<button>` nested in
  a `<label>` is activated together with the labelled control, so the trigger must not live inside
  it — that is why this is a wrapper and not a child of the copy block.
- `SetupInfoPopover` is the `ⓘ` affordance: the curated `Popover` in **hover** mode (`icon`,
  `triggerMode="hover"`, `align="end"`, `triggerLabel="About <title>"`, panel `role="dialog"` titled
  by the row).  It opens on pointer-hover **or keyboard focus**, closes on leave / blur / Escape,
  and Escape returns focus to the trigger — the repo's first mount of `Popover`.
- **Geometry (measured, not assumed):** the drawer's section is 320 px and `overflow: hidden`,
  `.ui-toggle-list` was `overflow: hidden`, and `.ui-popover` was 340 px — a 340 px panel could not
  fit and would have been clipped twice.  Two component-sheet changes fix it with **no new token**:
  `.ui-popover { width: min(280px, 82vw) }` (fits the 296 px content box anchored at the row's
  trailing edge) and `.ui-toggle-list { overflow: visible }` with `:first-child` / `:last-child`
  row corner rounding so the hover fill still follows the frame.  Vertical overflow for a bottom
  row is reachable by scrolling (the panel is inside the drawer body's scroll container).
- Every drawer toggle row (Chart Features, Text & Symbols, Tides & Currents, Depths' round
  soundings in Units) now shows its **title only**; the class-list explanation moved into the
  popover verbatim.  `check:telemetry` fails a drawer section that keeps an inline `description=`
  on a `<Toggle>`.
- The Chart Features hint states it in words: the switches gate **geometry only** — the linework
  and point marks — while chart text stays under Text & Symbols, with the `mud` / `sand` / `clay`
  seabed labels named as `Other text` / `text_other` (and the Text & Symbols `Other text` popover
  says the same from its side).  The gate asserts the hint names `geometry only` and `text_other`.

## Part 2 — units schema (no SQLite migration)

Active (already wired): `units_distance`, `units_depth`, `units_speed`, `round_soundings`.
Reserved, in the record with a typed default and `normalized()` validation:

| field | vocabulary (first = default) |
| --- | --- |
| `units_height` | `m` · `ft` |
| `units_wind_speed` | `kt` · `mps` · `kmh` |
| `units_temperature` | `c` · `f` |
| `units_pressure` | `hpa` · `inhg` |
| `units_fuel` | `l` · `gal` |
| `position_format` | `ddm` · `dd` · `dms` (`ddm` first — the HUD already prints `33°17.4′N`) |
| `date_format` | `iso` · `locale` |
| `time_format` | `24h` · `12h` |
| `bearing_mode` | `true` · `magnetic` |
| `sailing_calc` | `rhumb` · `great_circle` |

- One fallback rule: `normalize_choice(&mut value, &VOCAB)` — an unknown or empty identifier
  answers the vocabulary's first entry.  The three existing unit checks were folded onto it, so
  every unit / format / mode field in the record shares one rule.
- `meteorology_units` stays as the **legacy free-text slot**: no vocabulary, no reader, carried
  through `normalized()` untouched and documented as superseded by the three typed meteorology
  fields (the record still parses an existing `settings.json`).
- Three Rust tests: legacy JSON defaults (all ten placeholders at their first entry, the legacy
  slot empty; `AppSettings::default()` agrees), one bogus value per vocabulary → first entry with
  every valid value preserved (and the legacy slot untouched), and a full non-default round-trip.
- Mirror: ten union types + `UnitPlaceholderSettings = Pick<AppSettings, …>` in `src/types.ts`;
  `check:telemetry` asserts every Rust vocabulary has its TS union and every placeholder field its
  `DEFAULT_SETTINGS` value.

## Part 3 — the single Units surface

- New drawer section **`units`** (*Units*, glyph `↔`) between *Charts* and *Tides & Currents*:
  `SetupUnitsSection` shows the **four active chart units first** (`Distance`, `Depth and
  soundings`, `Speed` `RadioGroup`s + a compact `Round soundings` `Toggle`), then the ten reserved
  placeholders as read-only `ui-defrow` rows: `Height — Metres (m) · Reserved / not yet wired`.
  **No picker** for a field nothing reads (the `tide_current_source` precedent from Slice B) and
  **no readout** anyone would mistake for a measurement; the row prints the persisted value, which
  Rust validated.
- `units_depth` is one setting: the section writes `units_depth` through `changeDepthUnit`, which is
  also the S-52 preset's sounding unit — so there is nothing to keep in sync by hand.
- **Consolidation:** Settings → Appearance loses the *Display units* radios and the *Round
  soundings* toggle (it keeps a one-line pointer to the drawer's Units section) and the Depths
  section loses *Soundings in feet* — so the drawer's Units section is the one surface, and the
  Appearance pane keeps the display scheme and the map-chrome preferences.  `check:telemetry` fails
  if `AppearancePane` or `SetupDepthsSection` regains a unit control.
- Threading: `App.tsx` builds one `units: SetupUnits` object (the four values, the reserved record,
  four handlers) and passes it through `ChartView` to `SetupDrawer` — the `tides` pattern.  The
  earlier `unitsDepth` / `onDepthUnitChange` props were removed with the old path in the same diff.

## Review findings (ocr delegate preview + rule + manual pass)

`ocr review` is unavailable in this environment (OpenRouter provider not configured), so the review
is `ocr delegate preview` (16 reviewable files, +978 / −233) + `ocr delegate rule` (Rust + TS
groups) + a manual pass against those rules.

1. **Found by reasoning before verification — the popover did not fit the drawer.**  340 px panel
   in a 320 px `overflow: hidden` drawer, inside an `overflow: hidden` toggle list.  Fixed with the
   two component-sheet rules described above; no token added, `check:tokens` unchanged.
2. **Caught while writing — the popover trigger cannot sit inside the `<label>`.**  A button nested
   in a label is activated together with the labelled control, so the info slot is a sibling of the
   label and `Toggle` renders a `.ui-toggle-row` wrapper (documented in `Toggle.tsx`, the component
   doc and `ui-standards.md` §4).
3. **Checked, no change:** `.ui-toggle-list` keeps its rounded frame with `overflow: visible` — the
   first/last row corners are rounded so the hover fill follows the curve; a brace-balance scan of
   `ui.css` reports depth 0 and only the three pre-existing `@media` / `@keyframes` nests.
4. **Checked, no change:** hover-mode `Popover` opens on hover **and** focus, closes on leave,
   blur or Escape, and Escape returns focus to the trigger; the trigger carries
   `aria-label="About <title>"`, `aria-haspopup="dialog"` and `aria-expanded`, and the panel is a
   `role="dialog"` named by the row's title.
5. **Checked, no change:** the reserved rows print `reserved[row.key]` — the persisted value, never
   a constant; a placeholder field that is somehow absent would print `undefined`, not a fabricated
   default (Rust already guarantees the field exists).
6. **Docs brought back in step:** `MASTER_GUARDRAILS.md` Rule 7 (it still said "three text groups"
   and "Charts the pipeline / cable / sector-line switches" — stale since Slices A/B), `ui-standards.md`
   §4 (`Toggle` `info`, `Popover` out of the unmounted list), §4d (eight sections, Units, compact
   rows), `tauri-standards.md` Rule 7, `AGENTS.md` (preferences + preset rows).

## Gates (all run after the review pass)

- `cargo test --lib` → **257 passed / 0 failed / 2 ignored** (was 254; the three new settings tests).
- `cargo check --all-targets` → **0 warnings**, exit 0.
- `npx tsc --noEmit` → exit 0.
- `check:view` → **376**; `check:display` → **314**; `check:telemetry` OK (Units section + single
  surface + compact-row + vocabulary-mirror assertions); `check:palette` OK; `check:tokens`
  **148 / 4** (unchanged — no new token); `check:symbols` OK; `check:catalog` OK; `check:settings`
  **6** sections agree; `npm run build` exit 0 (165 modules, CSS 113.95 kB, JS 1,575.40 kB, docs 40
  files / 0.89 MB); `git diff --check` clean.
- A live `npm run tauri dev` tree was found and stopped before the Cargo gates (mistake §24):
  `tauri-master-template.exe` PID 48280 plus the cargo / tauri-cli / npm / vite nodes.

## Owed / not verified

- **Visual pass owed**: restart `npm run tauri:dev` and confirm (a) the compact Chart Features /
  Text & Symbols rows and their `ⓘ` panels open inside the 320 px drawer without clipping, on hover
  and on keyboard focus, (b) the new *Units* section renders both groups and the reserved rows,
  (c) Settings → Appearance still paints and the pointer hint reads correctly.
- `npm run tauri build` was not run (unchanged from the previous slices' owed list).
- The ten placeholders are persisted only — by design there is no reader, no formatter and no
  readout to verify until one lands; `units_depth` / `round_soundings` keep working through the
  preset exactly as before.

