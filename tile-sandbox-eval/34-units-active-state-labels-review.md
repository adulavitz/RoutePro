# Units Toggle Rows — Active-State Labels Review (2026-12-23)

Scope: `src/components/ui/Toggle.tsx` (the optional `state` slot), `src/components/ui/ui.css`
(`.ui-toggle__state` / `--on`), `src/components/SetupUnitsSection.tsx` (`activeState`,
`SPEED_STATE_TEXT`, `ReservedToggle.names`, the twelve retitled rows), `scripts/check-chart-telemetry.mjs`,
`.cline/rules/ui-standards.md` (§4 `Toggle` inventory row, §4d Units row), and the memory-bank
record.

## Design

1. **`<Setting> (<active value>)`, live.**  Each binary unit row is titled with the setting only
   and prints the value in effect in the new `state` slot:
   `Distance (nm)` / `Distance (km)`, `Depth & soundings (m)` / `(ft)`, `Speed (kt)` / `(km/h)`,
   `Height (m)` / `(ft)`, `Temperature (°C)` / `(°F)`, `Pressure (hPa)` / `(inHg)`,
   `Fuel volume (L)` / `(gal)`, `Date format (ISO)` / `(US)`, `Time format (24h)` / `(AM/PM)`,
   `Time zone (Local)` / `(UTC)`, `Bearings (True)` / `(Magnetic)`, `Sailing (Rhumb line)` /
   `(Great circle)`.  `Round soundings` has no state slot (a boolean says what it is).
2. **Display text, never the identifier.**  The parenthetical is operator-facing:
   `SPEED_STATE_TEXT` maps `kmh` → `km/h`; the reserved rows carry a `names` map per vocabulary
   (`f` → `°F`, `locale` → `US`, `12h` → `AM/PM`, `local` → `Local`, `great_circle` →
   `Great circle`, …).  The stored identifiers and defaults are untouched.
3. **Colour follows the switch.**  `Toggle` renders `state` inside `ui-toggle__title` as
   `ui-toggle__state`, adding `ui-toggle__state--on` while `checked`.  `ui.css` colours the base
   `var(--text-faint)` (muted) and the `--on` variant `var(--accent-bright)` — the accent text role
   the switch's own "on" state reads as on a dark surface.  **No new token**, no `theme.css` edit.
4. **One label = one click target.**  The state span sits inside the existing `<label>`, beside the
   title text — no second interactive element, no change to `SwitchControl`.
5. **The popovers stay.**  Each row keeps its `ⓘ` `SetupInfoPopover` naming both options and the
   switch's rule (e.g. depth also converts the chart's own labels and the inspector depths).

## Review findings (manual self-review pass)

`ocr review` is unavailable (provider not configured) and `ocr delegate preview` diffs commit refs,
so this was a read of the working diff against the gate output.  Settled before the gates:

1. **`state` belongs to `Toggle`, not to the section.**  The alternative — embedding a
   `<span className="ui-toggle__state">` in every `title` node and colouring it through
   `.ui-toggle:has(.ui-switch__input:checked)` — would put a styling contract in the drawer and
   duplicate the markup twelve times.  One optional prop keeps the colour decision next to
   `checked` (`cx("ui-toggle__state", checked && "ui-toggle__state--on")`) and gives the gate a
   single place to assert.
2. **The old titles went stale after the previous slice.**  "Distance in kilometres" described
   the switch, not the value: with `units_distance = nm` the row read as if kilometres were active.
   The new shape cannot say the wrong thing — the parenthetical is the value itself.
3. **`Speed (km/h)` vs the identifier `kmh`.**  Rendering `(${speed})` directly would print
   `(kmh)`; a small `SPEED_STATE_TEXT` map prints the unit the operator expects.  Depth (`m`/`ft`),
   distance (`nm`/`km`) and height (`m`/`ft`) need no map because identifier and display coincide.
4. **Token discipline.**  The state rule uses only `--space-1`, `--text-faint`, `--accent-bright`
   and `--transition-fast`; `check:tokens` stays 148/4 (no `theme.css` change) and the gate now
   fails if a raw colour literal ever appears inside the `.ui-toggle__state` rule slice.
5. **Scope kept narrow.**  The `Combobox` selects already print their selected label; the
   `SetupDrawer` / `App` wiring from `be39983` is untouched; nothing in `settings.rs` moved, so
   the Rust↔TS vocabulary mirrors and `cargo test --lib` are unaffected (259 passed).

## Gates (all run after the review pass)

```
npx tsc --noEmit                exit 0
npm run check:view              414
npm run check:display           359
npm run check:telemetry         OK (setting+state titles, state call sites, printed value names,
                                   Toggle state slot, two-token state rule, no RadioGroup)
npm run check:palette           OK
npm run check:tokens            148/4 (no new token)
npm run check:symbols           OK
npm run check:catalog           OK
npm run check:settings          6
npm run build                   exit 0 — 166 modules, CSS 114.14 kB, JS 1,589.69 kB
cargo test --lib                259 passed / 0 failed / 2 ignored  (Rust untouched; run for completeness)
cargo check --all-targets       0 warnings (dev tree stopped first, mistake §24)
git diff --check                clean
```

## Owed / not verified

- The **visual pass** is the operator's (dev tree restarted): drawer → **Units**, toggle a row and
  watch the parenthetical flip value and colour (muted off → accent on) in both themes; confirm
  the `ⓘ` popovers still name both options.  `npm run tauri build` still owed, as are the earlier
  Overlays pass, LOOP / Delta seam pan and Settings pointer-pane pass.
- Nothing consumes the eleven saved preferences yet, so only the label and the persisted value are
  observable — there is no readout to cross-check the chosen unit against.
