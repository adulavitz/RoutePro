# Phase B Delegate Review — Mariner Status Bar (Datum & Sounding Units) + Units / Rounding Settings (2026-12-22)

Scope: `src/chartTelemetry.ts` (`formatSoundingDepth`, `METRES_PER_FOOT`, `DATUM_NOT_RECORDED`,
`chartStatusTelemetry` strip order), `src/chartInspect.ts` (`INSPECT_DEPTH_KEYS`,
`formatInspectFact`), `src/components/ChartFeatureInspector.tsx` (`sounding` prop),
`src/components/ChartView.tsx` (`unitsDepth` / `roundSoundings` props, memoised `SoundingDisplay`),
`src/App.tsx`, `src/types.ts` (unit unions + `AppSettings` fields + `DEFAULT_SETTINGS`),
`src-tauri/src/settings.rs` (unit vocabularies, defaults, `normalized()`, 3 tests),
`src/SettingsWindow.tsx` + `src/components/settings/AppearancePane.tsx` (units + rounding
controls), `scripts/check-chart-telemetry.mjs`, `scripts/check-chart-view.mjs`,
`src/components/AppStatusBar.tsx` doc, `.cline/rules/ui-standards.md` §7.1, memory bank.

## Tool runs

- `ocr review` / `ocr review --audience agent --format json` unavailable in this environment:
  `Error: resolve LLM endpoint: resolve OCR config file: provider "OpenRouter" is set but not
  configured in providers section` (recorded verbatim; same failure as Phases 14 / 15).
- `ocr delegate preview` → **12 reviewable files, +616 / −54** (4 `.md` files excluded as
  `unsupported_ext`).
- `ocr delegate rule <12 files>` → two rule groups (system TS/JS/TSX and system Rust): typos, dead
  code, quality (duplicate code, hardcoding, no `var`/`==`/`any`, no nested ternaries), React best
  practices (hooks, deps, no render side effects, no inline style, no inner components), async,
  security; Rust: ownership, error handling/panics, unsafe, concurrency, type/API design, macros,
  security.  The delegated rules were applied by self-review over the full diff.
- Gates re-run after the fixes: see the decision-log entry — `cargo test --lib` 244/0/2,
  `cargo check --all-targets` 0 warnings, `tsc` 0, `check:view` 242, `check:display` 259,
  `check:telemetry` OK, `check:catalog`/`check:palette`/`check:symbols`/`check:settings` OK,
  `check:tokens` 145/4, `npm run build` exit 0, `git diff --check` clean.

## Self-review findings (fixed before checkpoint)

1. **Duplicate unit branch in `formatSoundingDepth`** — the `display.unit === "ft"` comparison ran
   twice (conversion and precision trim); hoisted to `const feet` so the unit is read once.
2. **Untrimmed datum in the strip** — `archive.sounding_datum || DATUM_NOT_RECORDED` would print a
   whitespace-only datum as a blank cell; now `archive.sounding_datum.trim() || …`, so a blank
   cell reads `not recorded` instead of an empty slot (§7.1: an empty telemetry slot is a
   fabricated blank).
3. **Two imports from one module in `ChartFeatureInspector.tsx`** — merged into one
   `import { formatInspectFact, type ChartInspectRow }`.
4. **Tautological gate assertion** — `INSPECT_DEPTH_KEYS.includes("DEPTH".toLowerCase())` proved
   nothing; replaced with a check that the key list covers `drval1` / `drval2` / `valdco` **and**
   that every stored key is lowercase (the match is `key.toLowerCase()`), with the `"DEPTH"` case
   itself covered by the `formatInspectFact({ key: "DEPTH", … })` sample.

## Checked, no finding

- **Hooks / deps** — `sounding` is a `useMemo` at the component top level keyed on
  `[unitsDepth, roundSoundings]`; the telemetry effect depends on that memo (no per-render object
  identity, no extra `postChart` loop). No state lifted; the inspector reads the prop.
- **Honesty** — a non-finite depth answers the placeholder; a non-numeric depth fact is kept
  verbatim; an archive with no recorded datum says `not recorded`; the soundings stat is absent
  when the archive records none; the conversion is one exact factor (`0.3048` m per foot).
- **Rule 11 untouched** — preferences live in `settings.json`; no migration, no new table, no SQL.
- **Rust error handling** — no `unwrap()` / `expect()` added outside tests; unknown identifiers
  fall back rather than panic; `METEOROLOGY_UNITS_PLACEHOLDER` documented as an unread placeholder.
- **Gates still meaningful** — `check:view`'s MLT/MVT `text-field`, sprite and plan assertions are
  untouched (the map labels were deliberately not converted); `check:telemetry` asserts the retired
  `chart-id` / `chart-tiles` ids are gone and the new order, datum fallback and `ft` follow-through.
- **Rule 7** — the units controls reuse `RadioGroup` / `Toggle` / `ToggleList` from the barrel; no
  new CSS, token, dependency, capability scope or inline style.

## Result

No remaining findings from self-review. Not covered live: interactive visual pass of the new strip
and the Appearance units controls (`npm run tauri:dev` was stopped for the Cargo gates); packaged
`npm run tauri build`; map tile-label conversion (deliberate — see the decision-log limit note).