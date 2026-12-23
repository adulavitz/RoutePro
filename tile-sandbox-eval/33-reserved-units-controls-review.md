# Eleven Saved-for-Future-Readouts Units Controls — Review (2026-12-23)

Scope: `src/components/SetupUnitsSection.tsx` (the eleven read-only rows replaced by nine
`Toggle` rows and two `Combobox` selects; `SetupUnits.onReservedChange`; typed
`ReservedToggle` / `ReservedSelect` tables; `ReservedSelectField`), `src/App.tsx`
(`changeReservedUnit`, `onReservedChange` in the `units` object), `src/components/SetupDrawer.tsx`
and `src/types.ts` and `src-tauri/src/settings.rs` (comments only), `scripts/check-chart-telemetry.mjs`,
`.cline/rules/ui-standards.md` §4d, `MASTER_GUARDRAILS.md` Rule 7, `.cline/rules/tauri-standards.md`
Rule 7, `AGENTS.md`, and the memory-bank record.

## Design

1. **Nine binary preferences → compact `Toggle` rows** in one `ToggleList` under the group heading
   **"Saved for future readouts"** (one `ui-label`, the same separator the group had):
   `units_height` (Height in feet, `ft` on / `m` off), `units_temperature` (Temperature in
   Fahrenheit, `f`/`c`), `units_pressure` (Pressure in inches of mercury, `inhg`/`hpa`),
   `units_fuel` (Fuel volume in gallons, `gal`/`l`), `date_format` (US date format, `locale`/`iso`),
   `time_format` (12-hour AM/PM time, `12h`/`24h`), `time_zone` (Display time in UTC, `utc`/`local`),
   `bearing_mode` (Magnetic bearings, `magnetic`/`true`), `sailing_calc` (Great-circle sailing,
   `great_circle`/`rhumb`).  In every pair the **on** state is the non-default identifier; the
   `ⓘ` popover names both (`SetupInfoPopover`, the drawer's compact-row convention — no inline
   `description`).
2. **Two three-option vocabularies → `Combobox` selects**: `units_wind_speed` (`kt` / `mps` /
   `kmh`) and `position_format` (`ddm` / `dd` / `dms`), the popover handed to the control's `help`
   slot.  This is the 3+ option rule from the previous slice actually realised.
3. **One writer.**  `SetupUnits.onReservedChange(patch: Partial<UnitPlaceholderSettings>)` is
   threaded App → ChartView → SetupDrawer (`units` object) → section.  `App.tsx`
   `changeReservedUnit` takes the one-key patch through the existing `saveSettings`, no-ops when
   the value is already saved, and acknowledges "Saved — no readout consumes this preference yet."
   — the same path every other drawer control takes.  No settings field renamed, no schema change,
   no SQLite migration; vocabularies, identifiers, defaults and the Rust↔TS mirror checks are
   untouched.
4. **Typed row tables.**  `ReservedToggle` carries `checked(reserved)` and `patch(next)`;
   `ReservedSelect` carries `value(reserved)` and `patch(value)`.  Closures instead of a computed
   key keep every identifier typed by tsc (a computed key over the field union widens to `string`
   and would need a cast).  A select's `patch` falls back to the vocabulary's first entry on an
   unknown string — the same repair Rust's `normalize_choice` does.
5. **The selects keep a filter draft.**  `ReservedSelectField` holds the field text (the
   `UnitConverterModal` pattern), re-seeds it from the saved value whenever that changes, and
   saves **only on commit** (`onSelect`, which hands the option's `value`; `onValueChange` fires
   per keystroke with the label text and is filter state only).
6. **The note.**  One paragraph under the group: the eleven are saved in settings and validated in
   Rust (an unknown value falls back to the first option), ready for future readouts — a weather
   panel, a route calculator, a position formatter — and nothing consumes them yet: changing one
   saves it and draws nothing.  The legacy `meteorology_units` slot stays named in the record.

## Review findings (manual self-review pass)

`ocr review` is unavailable (provider not configured) and `ocr delegate preview` diffs commit refs
— an uncommitted working tree is invisible to it.  This pass read the working diff against the
gate output.  Points settled before the gates:

1. **Commit semantics of the `Combobox`.**  Reading `src/components/ui/Combobox.tsx`: `commit()`
   calls `onValueChange(option.label)` and then `onSelect(option.value)`, and the input's `onChange`
   calls `onValueChange(text)` on every keystroke.  Saving from `onValueChange` would therefore
   write on each character **and** write a label where Rust expects an identifier.  The field
   keeps a draft; `onSelect` (the identifier) is the only write path.
2. **No `as` cast for the one-key patch.**  A computed key `{ [row.key]: value }` over the
   `UnitPlaceholderSettings` union widens to `{ [x: string]: string }` and would need an assertion.
   Per-row `patch` closures keep the literal types and make each pair's two identifiers visible on
   one line; the gate pins the closure call sites.
3. **`checked` is derived from the saved identifier**, not from component state — a switch cannot
   show one unit while the record says the other, and the default values (`m`, `c`, `hpa`, `l`,
   `iso`, `24h`, `local`, `true`, `rhumb`) all render off with their pairs' non-default as the
   "on" state, matching the titles.
4. **Half-typed fragments never persist** (item 5 above): a filter that matches nothing leaves the
   saved value alone and shows `No such unit — pick one of the listed units.` (the control's
   `emptyMessage`).  A stale draft after clicking away is the same behaviour the unit converter's
   dimension field already has; the saved value re-seeds it when it next changes.
5. **Stale copy swept.**  `git grep "Reserved / not yet wired"` now finds it only in the evaluation
   record: the section, `settings.rs` vocabulary comment, `types.ts` comments, `SetupDrawer.tsx`
   doc, `ui-standards` §4d, `MASTER_GUARDRAILS` Rule 7, `tauri-standards` Rule 7 and `AGENTS.md`
   all say "Saved for future readouts" / interactive controls.  `check:telemetry`'s Units block
   was rewritten to the new shape and now also asserts **no** `ui-defrow` remains there.

## Gates (all run after the review pass)

```
cargo test --lib                259 passed / 0 failed / 2 ignored
cargo check --all-targets       0 warnings   (dev tree stopped first, mistake §24)
npx tsc --noEmit                exit 0
npm run check:view              414
npm run check:display           359
npm run check:telemetry         OK (9 Toggle rows + 2 Combobox selects wired, no RadioGroup,
                                   no ui-defrow, Rust<->TS vocabulary mirror unchanged)
npm run check:palette           OK
npm run check:tokens            148/4
npm run check:symbols           OK
npm run check:catalog           OK
npm run check:settings          6
npm run build                   exit 0 — 166 modules, CSS 113.95 kB, JS 1,589.25 kB
git diff --check                clean
```

## Owed / not verified

- The **visual pass** is the operator's (dev tree restarted): drawer → **Units**, flip one of the
  nine switches and pick one of the two selects, confirm the "Display saved" toast reads "Saved —
  no readout consumes this preference yet." and that the value survives a restart (Rust owns
  `settings.json`; `normalized()` accepts every listed identifier).
- `npm run tauri build`; still owed from earlier slices: the Overlays group visual pass, the
  LOOP / Delta seam pan and the Settings-window pointer-pane pass.
- Nothing consumes the eleven fields yet, so only persistence is verifiable end to end — there is
  no readout to assert the chosen unit against (the note says so in the UI).

