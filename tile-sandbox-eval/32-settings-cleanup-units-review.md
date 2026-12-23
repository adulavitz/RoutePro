# Settings Modal Cleanup & Units Menu Finish — Review (2026-12-23)

Scope: `src/components/settings/AppearancePane.tsx` (pointer pane), `src/SettingsWindow.tsx`
(`<AppearancePane theme={theme} />`), `src/components/SetupDisplaySection.tsx` (zoom-buttons
switch), `src/components/SetupChartsSection.tsx` (`CatalogPreferences`, scope-note copy fix),
`src/components/SetupUnitsSection.tsx` (2-option toggles, 3+ rule, printed labels),
`src/components/SetupDrawer.tsx` (`zoomControls` props), `src/components/ChartView.tsx` (prop
threading), `src/App.tsx` (three writers), `scripts/check-chart-telemetry.mjs`,
`scripts/check-chart-catalog.mjs`, `.cline/rules/ui-standards.md`, `MASTER_GUARDRAILS.md`,
`.cline/rules/tauri-standards.md`, `AGENTS.md`, `docs-site/docs/user-help/getting-started.md`, and
the memory-bank record.

## What was chart-operational in the Settings window (audit)

| Control | Persisted field | Verdict |
| --- | --- | --- |
| Chart display scheme (Day / Dusk / Night) — `RadioGroup` | `chart_scheme` | **Removed** — the drawer's Display section already owns it (and the scheme also sets the UI theme); a drawer pointer replaces it |
| Catalog staleness (days) — numeric `Input` | `chart_stale_after_days` | **Moved** to the drawer's Charts section |
| Convert downloaded bundles automatically — `Toggle` | `chart_conversion_auto` | **Moved** to the drawer's Charts section |
| Show zoom buttons — `Toggle` (Map controls) | `chart_zoom_controls` | **Moved** to the drawer's Display section (map chrome) |
| Display units pointer | — | Kept as a pointer (the drawer's Units section is the single Units surface) |

Left in the window: Alerts (audible cues), Vessel (the record), Tray & Startup — all app-level —
plus Support and About (read-only).

## Design

1. **Appearance is a pointer pane.**  `AppearancePane({ theme })` has no `onChange` and no
   `saving`; it states the derived theme in a `DefRow` ("Light chrome — the Day chart scheme" /
   "Dark chrome — the Dusk or Night chart scheme") and two paragraphs pointing at the drawer's
   Display, Charts and Units sections.  The theme readout stopped wearing a `Badge` — a read-only
   fact is plain text (`ui-standards.md` §7; the old `Badge variant="info"` was the last such use
   in the window).
2. **The three moved controls keep their fields and gain writers.**  `App.tsx`
   `changeZoomControls` / `changeCatalogStaleAfterDays` / `changeAutoConvert` write through the
   existing `saveSettings` patch with a per-control acknowledgement and a no-op guard; `ChartView`
   threads them to `SetupDrawer` (zoom switch → Display) and to the `chart` model (staleness +
   conversion → Charts).  No settings field renamed, no migration.
3. **Charts section gains `CatalogPreferences`.**  The staleness threshold is a controlled numeric
   draft (digits only; commits on blur or Enter; a typo restores the persisted value — the
   `SetupDepthsSection` precedent) and the conversion switch is a compact `Toggle` row with its
   explanation in a `SetupInfoPopover`.  Both render in the section's no-archive branch too,
   because they are catalog-level, not archive-level.
4. **Units: 2 options → `Toggle`, 3+ → `Combobox`.**  `units_distance`, `units_depth` and
   `units_speed` are compact `Toggle` rows titled by their on-state ("Distance in kilometres",
   "Depth and soundings in feet", "Speed in kilometres per hour"); the off state is the other
   identifier and the popover spells both out.  `round_soundings` stays a `Toggle`.  The three-or-
   more-option rule is recorded in the section doc and the rules; nothing presents a 3+ vocabulary
   today (`position_format`, `units_wind_speed` stay reserved read-only rows).
5. **Reserved labels.**  `date_format` prints **US Format** / **ISO**, `time_format` **AM/PM (12h)**
   / **24-hour**, `time_zone` **System (local)** / **UTC**.  Identifiers, vocabularies, defaults
   and ordering are untouched (`iso`, `locale`; `24h`, `12h`; `local`, `utc`) — the Rust↔TS mirror
   checks in `check:telemetry` are unchanged and still pass.
6. **Copy fix.**  The Charts scope note that still read "One chart archive is drawn at a time —
   adjacent installed archives are not stitched" now says the active archive owns status /
   auto-switch / inspect and that same-band neighbours are composited beside it (E2 shipped the
   behaviour; this notice had not been updated).

## Review findings (manual self-review pass)

`ocr review` is unavailable (provider not configured) and `ocr delegate preview` diffs commit refs
— an uncommitted working tree is invisible to it.  This pass read the working diff against the
gate output; four things surfaced and were settled before the gates:

1. **The gate caught a sliced-regex false positive.**  The compact-row check for the Charts
   conversion toggle originally sliced the file from the conversion title to EOF — which also
   contains the pre-existing `Scale lock` row with its intentional inline
   `description={scaleLockDescription(...)}`.  The slice now ends at the toggle's own
   `onChange={onConversionAutoChange}`.
2. **`chart_scheme` in a doc comment tripped the negative list.**  `check:telemetry` reads raw
   source text, so the Appearance pane's comment was reworded to "the persisted chart scheme" —
   the negative list stays strict (no identifier escapes it through a comment).
3. **Two `check:telemetry` pins had to move, not disappear.**  The Units needle list demanded
   `RadioGroup`; it now demands the three toggle titles plus the printed reserved labels and
   asserts **no** `RadioGroup` and no inline `description` on a `Toggle`.  `check:catalog`'s
   "Appearance must provide …" assertions were inverted into drawer assertions plus wiring checks
   (`App.tsx` writers, `ChartView` → `SetupDrawer` / `chart` props).
4. **Default order vs printed order.**  The task lists the vocabularies as "US Format / ISO",
   "AM/PM (12h) / 24-hour", "UTC / System (local)" — the reverse of the Rust defaults
   (`iso`, `24h`, `local`).  Reordering the vocabularies would change `DEFAULT_SETTINGS` and
   normalise existing records to a different default, so only the **printed labels** changed and
   the ordering/defaults stayed.  Recorded in the decision log as the deliberate reading.

## Gates (all run after the review pass)

```
cargo test --lib                259 passed / 0 failed / 2 ignored
cargo check --all-targets       0 warnings   (dev tree PID 43984 tree stopped first)
npx tsc --noEmit                exit 0
npm run check:view              414
npm run check:display           359
npm run check:telemetry         OK (Units toggles + labels, drawer Display/Charts controls,
                                   Appearance negative list + pointers)
npm run check:palette           OK
npm run check:tokens            148/4
npm run check:symbols           OK
npm run check:catalog           OK
npm run check:settings          6 (tabs untouched)
npm run build                   exit 0 — 166 modules, CSS 113.95 kB, JS 1,587.27 kB (docs rebuilt)
git diff --check                clean
```

## Owed / not verified

- The **visual pass** is the operator's: the dev tree is restarted — look at Settings →
  Appearance (pointer pane, `DefRow` theme), the drawer → **Display** (Show zoom buttons),
  **Charts** (Catalog staleness field, Convert downloaded bundles automatically, corrected scope
  note) and **Units** (three toggle rows + Round soundings + the relabelled reserved rows).
- `npm run tauri build`; still owed from earlier slices: the Overlays group visual pass and the
  LOOP / Delta seam pan.
- The "3+ options → Combobox" rule is enforced by documentation + a gate check that the rule is
  recorded, not by a rendered picker: no 3+ vocabulary is presented today, so there is no code
  path to test yet.

