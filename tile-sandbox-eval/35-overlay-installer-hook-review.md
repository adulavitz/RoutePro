# Specialty Overlay Installer Hook (BOEM / USACE) — Review (2026-12-23)

Scope: `src-tauri/src/chart_manifest.rs` (`INSTALLABLE_KINDS` 1 → 3, `OVERLAY_KINDS`,
`is_overlay_kind`, the overlay manifest test), `src-tauri/src/chart_store.rs` (`commit_staged`
activation guard + log, `activate_installed_inner` refusal, the new store test),
`src-tauri/src/settings.rs` and `src/types.ts` (comments), `src/chartOverlays.ts` (`installable:
true`, `isOverlayArchiveKind`, docs), `src/chartDisplayPlan.ts` (overlay kinds filtered out of the
viewport pick), `src/components/SetupChartsSection.tsx` (overlay copy), `src/App.tsx` (visibility
toast copy), `scripts/check-chart-{view,display,telemetry,catalog}.mjs`, `MASTER_GUARDRAILS.md`
Rule 7, `.cline/rules/tauri-standards.md` Rule 7, `AGENTS.md`, and the memory-bank record.

## Design

1. **Admission.**  `INSTALLABLE_KINDS = ["s57-pmtiles", "boem-blocks", "usace-survey"]` — the
   single list `chart_catalog::catalog_view` (`kind_installable`), `plan_install` (the blocked
   reason) and `installability()` read.  `KNOWN_KINDS` stays at 6; `raster-tiles`, `bathymetry` and
   `radar` remain catalog-only and their refusal still names the kind **and** the installable set.
2. **Never the active chart.**  New `OVERLAY_KINDS` + `is_overlay_kind(kind)` (Rust) and
   `isOverlayArchiveKind(kind)` (TS mirror):
   - `commit_staged`: `activated = !overlay && (force_active || previous_was_active ||
     active_now.is_none())` — installing an overlay never flips the active pointer, not even on an
     empty inventory, and an overlay overwrite was never active; an `info` line records the install
     as an overlay.
   - `activate_installed_inner`: refuses an overlay archive with a reason naming its kind.
   - `chartDisplayPlan.decideSwitch`: filters overlay kinds out of the viewport pick, so
     auto-switch can never propose one (the earlier hazard: an overlay covering the centre could
     out-rank a chart in the rule-3 fallback).
3. **No second installer UI.**  The existing catalog flow installs an overlay entry once its
   `kind` is the overlay kind (`kind_installable`/`plan_install` accept it); `installable: true` on
   both adapters states that honestly.  A file picked outside a catalog still records the default
   chart kind — the kind travels on the catalog entry (documented in `chartOverlays.ts`).
4. **Rendering / inspect unchanged.**  `resolveOverlays` already matches on `row.kind`, so an
   installed `boem-blocks` / `usace-survey` archive transitions `not-installed → visible/hidden`;
   `overlay-<id>` stays in `overlay-vectors` above `chart-base`; `isInspectableFeature` and the
   rank-aware `inspectRows` (active chart → composited cells → overlays) keep a clicked GOA BSEE
   block surfacing its own properties last, without displacing active-chart rows.
5. **Copy.**  Charts-section overlay popover/hint, the App visibility toasts and the rule surfaces
   no longer claim "this build installs S-57 chart archives only" / "no installer in this build";
   they point at `Chart catalog…` / `Install chart archive file…`.

## Review findings (manual self-review pass)

`ocr review` is unavailable (provider not configured); this was a read of the working diff against
the gate output.  Points settled before the gates:

1. **The activation hazard was the real work.**  Flipping `INSTALLABLE_KINDS` alone would have
   let a BOEM archive become `status.active` on an empty inventory (`commit_staged`'s
   `active_now.is_none()` branch), and a `Use`/auto-switch path could then have followed an overlay
   as if it were the chart.  Both the Rust guard and the Decide-stage filter are part of the change;
   the store test pins the first, `check:display` pins the second.
2. **A picked file cannot know its kind.**  `activate_external` records `DEFAULT_KIND`
   (`s57-pmtiles`); there is no header field to trust for "this is a BOEM archive".  An overlay
   archive therefore arrives through a catalog entry (or a manifest naming the kind).  Documented
   rather than guessed; no new detection heuristic was added.
3. **A duplicate `storeRs` nearly slipped into `check:catalog`** — the gate already declared it
   later in the file; the new block uses `catalogStoreRs`, and the script parses and runs clean.
4. **`installability()` logic untouched.**  Only the list grew — the error for a reserved tier
   now reads "…this build installs s57-pmtiles, boem-blocks, usace-survey only", which the
   manifest test asserts explicitly.
5. **Gate edits were pin updates, not relaxations.**  `check:view` now demands `installable: true`
   and the helper; `check:display` adds two checks; `check:telemetry` adds copy needles and
   negatives (`installable: false`, the old claim); `check:catalog` asserts the installable list,
   the overlay-kind marker, the store guard and the store test.
6. **No SQLite migration.**  The kind is a text vocabulary in the existing inventory table
   (Rule 11); `schema_migrations` and V001–V009 are untouched.

## Gates (all run after the review pass)

```
cargo test --lib                260 passed / 0 failed / 2 ignored   (259 -> 260: the overlay store test)
cargo check --all-targets       0 warnings   (dev tree stopped first, mistake §24)
npx tsc --noEmit                exit 0
npm run check:view              414
npm run check:display           361 (359 -> +2)
npm run check:telemetry         OK (overlay copy + negatives; seam keeps CHART_INSPECT_SOURCE)
npm run check:palette           OK
npm run check:tokens            148/4
npm run check:symbols           OK
npm run check:catalog           OK (KNOWN_KINDS 6 mirrored, INSTALLABLE_KINDS 3, store guards)
npm run check:settings          6
npm run build                   exit 0 — 166 modules, CSS 114.14 kB, JS 1,589.89 kB
git diff --check                clean
```

## Owed / not verified

- **A live GOA BSEE install** was not run: no overlay archive or manifest exists on this machine
  (the installed inventory is 341 `s57-pmtiles` rows and the imported catalog is 14,001
  `s57-pmtiles` entries).  The end-to-end proof is the store test (catalog view → plan → install →
  refused activation → chart beside it becomes active) plus the two new `check:display` checks
  (resolve transitions, overlay never a switch candidate).  To try it by hand: import a local
  manifest whose entry carries `"kind":"boem-blocks"` (payload: a local `.pmtiles`), install it
  from **Chart catalog…**, and confirm the Charts section's Overlays row flips from *not installed*
  to a `Show BOEM lease blocks` switch and the block draws + inspects on click.
- `npm run tauri build`; still owed from earlier slices: the Overlays group visual pass, the
  LOOP / Delta seam pan, the Settings pointer-pane pass and the Units toggle visual pass.

