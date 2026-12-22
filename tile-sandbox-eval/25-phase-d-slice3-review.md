# Phase D Slice 3 Delegate Review — Mariner Display Toggles, Pipelines/Cables Switches & Overscale Notice (2026-12-22)

Scope: `src-tauri/src/settings.rs` (9 persisted toggles + 2 vocabularies + 3 tests),
`src/types.ts` (`BoundaryStyle`, `PointSymbolStyle`, the 9 `AppSettings` fields + defaults),
`src/chartPreset.ts` (`ChartToggles`, `DEFAULT_CHART_TOGGLES`, `normalizeChartToggles`,
`stylePresetFromSettings` / `stylePresetKey` / `stylePresetSettingsPatch`, measured class groups
`MLT_PIPELINE_CLASSES` / `MLT_CABLE_CLASSES` / `MLT_TEXT_LIGHT_CLASSES` / `MLT_TEXT_NAME_CLASSES` /
`MLT_TEXT_OTHER_CLASSES`, `MLT_BOUNDARY_DASH`, `hiddenClassOpacity`, `toggledOffClasses`,
`mlt-lines-boundary` category), `src/chartMltStyle.ts` (opacity gating, boundary layer + `bnd`
exclusion, text-group filters), `src/chartDisplayPlan.ts` (overscale notice), `ChartView.tsx`
(overscale state), `App.tsx` (preset memo + `stylePresetSettingsPatch`), `SetupTextSymbolsSection.tsx`
(new), `SetupChartsSection.tsx` (Pipelines / Cables / full-sector-line switches),
`SetupDrawer.tsx` (five wired sections, no stubs), `scripts/check-chart-{view,display,telemetry}.mjs`.

## Measurement (90 installed MLT archives, 9,164 decoded features, 90 tiles)

- `lines` now shows **45 classes** and **new attribute keys**: `display_category` (0/1/2 —
  unmappable to Base/Standard/Other: COALNE=0 but DEPCNT=2, PIPSOL=2, WRECKS=2 → not used), `bnd`
  (0/1), `ls_style` (`PIPSOL05`, `NAVARE51`, … — a line-style id, not light sectors), `ls_arc0`,
  `display_priority`, `band`, `cell`, `vg`, `scamin`, `masked`.
- **`bnd` is a boolean boundary flag** on the route/area boundary classes: FAIRWY 84/80, CTNARE
  71/68, PIPARE 50/47, DMPGRD 35/33, CBLARE 12/12, RESARE 7/7, ACHARE 6/6, PILBOP 6/5, SLCONS 4/4,
  ADMARE 4/4, WRECKS 3/3 (bnd=1 / bnd=0 pairs) — the measured hook for `boundary_style`.
- **`text` per-class values** (60-archive sample) ground the three text groups: LIGHTS → `Fl G 2.5s`,
  `Fl R 6s`; SEAARE/BCNLAT/BCNSPP/BOYLAT/OFSPLF/RIVERS/LNDRGN/LNDARE/BUAARE/LAKARE/CANALS/FAIRWY/
  ACHARE/PILBOP/RESARE/ADMARE/OBSTRN/BRIDGE/RDOCAL/BERTHS → names (`Atchafalaya Bay`,
  `Atchafalaya Channel Light 51`, `Prod El Paso-103-36`, `Calcasieu River Ship Channel`, …);
  SBDARE `mud`/`sand`, DRGARE `11.8m`/`Bar Channel - MI. …`, MAGVAR `0.85`, CBLOHD `clr 41.4`,
  PIPSOL `SEGMENT <n>` → other text.  `RECTRC` is mixed (`347 deg` / `GIWW`) and is left in no group
  (fail-open).
- `lines` class LIGHTS = 2 of 9,164 (the baked light-sector arcs) — no geometry to lengthen.

## Design

1. **Settings (no SQLite migration):** nine `AppSettings` fields with container `#[serde(default)]`
   — `show_pipelines` (true), `show_cables` (true), `show_full_sector_lines` (false),
   `text_names` (true), `show_light_descriptions` (true), `text_other` (true), `show_overscale`
   (true), `boundary_style` (`plain` | `symbolized`, default `plain`), `point_symbol_style`
   (`simplified` | `paper_chart`, default `simplified`).  `normalized()` validates the two
   vocabularies; 3 tests pin legacy defaults, unknown-vocabulary fallback and a false/true
   round-trip.
2. **Preset:** `ChartPreset.toggles: ChartToggles` (defaults keep today's chart);
   `stylePresetFromSettings` maps the nine fields (`boolOr` → default for a missing/non-boolean);
   `stylePresetKey` appends `/bits/boundaryStyle/pointSymbolStyle` (7 bits + 2 names) so **every**
   toggle moves the plan key (a `reconcile` rebuild); `stylePresetSettingsPatch` is the one patch
   list `App.changeStylePreset` writes (16 fields), so a future field cannot be dropped from the
   write path.
3. **Pipelines / Cables (separate switches, opacity-gated):** `toggledOffClasses(toggles)` is
   `PIPSOL`/`PIPARE` when `show_pipelines` is off and `CBLSUB`/`CBLOHD` when `show_cables` is off.
   They are hidden by **paint opacity** — `["case", ["in", ["get","class"], ["literal", […]]], 0,
   <visible>]` on `line-opacity` (solid/dashed), `circle-opacity` and `icon-opacity` — not by a
   filter: the feature stays rendered, so the click-to-inspect panel still reads its `s57` bag
   (pipeline name / segment).  With both switches on the paint stays a plain number (the default
   preset's layers are unchanged).  `SEGMENT <n>` legends stay suppressed by `segmentLegendFilter`
   in every state; the `mlt-backdrop-*` tier mirrors the gating with its muted opacity.
4. **Text groups:** `mlt-text` carries `["all", segmentLegendFilter(), …group hide-lists]` for each
   switch that is off (`classHiddenFilter(MLT_TEXT_NAME_CLASSES | MLT_TEXT_LIGHT_CLASSES |
   MLT_TEXT_OTHER_CLASSES)`); with every group on the filter is exactly `segmentLegendFilter()`.
   An unmeasured text class is in no group and stays visible in every mode.
5. **Boundary style:** `symbolized` adds `${prefix}lines-boundary` (measured `bnd == 1` arcs,
   `line-dasharray` = `MLT_BOUNDARY_DASH` = `[6, 2, 1, 2]`, token colour, measured width,
   `baseClassFiltered`) between `lines-dashed` and `lines-safety`, and excludes `bnd == 1` from the
   solid/dashed pair (`["!=",["get","bnd"],1]`).  `plain` (default) leaves the layer group exactly
   as it was.  The layer is registered `display_base` with its siblings — the Base class hide-list
   still filters the boundary classes.
6. **Documented no-ops (persisted; the gate asserts the layer group is byte-identical):**
   `show_full_sector_lines` (the tile bakes the sector arcs — `lines` class LIGHTS — and a style
   expression cannot lengthen an arc to the light's nominal range) and `point_symbol_style` (one
   sprite atlas; no paper-chart artwork set).  Their UI copy says so.
7. **Overscale notice:** `ChartView` derives `overscale = zoom > active.max_zoom` in the existing
   `move`-driven effect (state changes only on a flip); `chartPlanNotices` gains `overscale?:
   boolean` and emits `{ id: "chart-overscale", level: "warning", title: "Overscale", message:
   "Zoomed past this chart's native scale (z<max_zoom>) — detail beyond it is interpolated, not
   charted." }`, gated by `stylePreset.toggles.overscale`.  It renders as the existing warning
   `Toast` in the top-right `chart-view__notices` stack (token chrome that follows the chart
   scheme; clear of the bottom-right inspector and bottom-centre HUD) and disappears when the zoom
   returns inside native scale or the switch is turned off.
8. **Drawer UI (no new top-level sections, no inline styles):** the **Text & Symbols** section is
   now wired (`SetupTextSymbolsSection`: three text `Toggle` rows, boundary `RadioGroup`, point
   symbol `RadioGroup` with the no-op note); the **Charts** section gains a `ToggleList` with
   **Show pipelines**, **Show cables** and **Full light-sector lines** as separate rows.  All five
   `SetupDrawer` sections are wired — the `stub` field and its fallback branch are deleted.
9. **MVT isolation / inspect:** no MVT layer or `CHART_INSPECT_SOURCE` change; the pipeline/cable
   opacity gating in fact *keeps* MLT features inspectable.

## Tool runs

- `ocr review` unavailable: `provider "OpenRouter" is set but not configured in providers section`.
- `ocr delegate preview` → **13 reviewable files, +1021 / −63**; `ocr delegate rule` → TS + Rust
  groups; applied by self-review over the whole diff.
- Gates: `cargo test --lib` **250 passed / 0 failed / 2 ignored**; `cargo check --all-targets` 0
  warnings; `npx tsc --noEmit` 0; `check:view` **355**; `check:display` **306**; `check:telemetry`
  OK; `check:palette` / `check:tokens` 145/4 / `check:symbols` / `check:catalog` / `check:settings`
  6 OK; `npm run build` exit 0 (161 modules); `git diff --check` clean.

## Self-review findings (fixed before checkpoint)

1. **`mlt-lines-boundary` was classified `display_standard`** — in `display_base` + `symbolized`
   that dropped the boundary arcs of any class the Base hide-list does *not* name (CBLARE is
   measured on `lines`) while plain Base draws them.  Re-registered as `display_base` with its
   solid/dashed siblings; the Base class hide-list still filters the boundary classes — the gate
   pins the category.
2. **`check:telemetry` workspace routing** — the drawer's workspace branch had become a bare
   `else`; restored to an explicit `activeSection.id === "workspace"` branch (and a `null`
   fallthrough for the unreachable case), which the gate requires and which keeps the routing
   table readable.
3. **Gate slip in the new text-group assertion** — counted 4 clauses for an `all` that carries 5
   (segment filter + 3 groups); corrected.
4. **Stale docs** — `chartPlanNotices` / `SetupDrawer` headers, `ui-standards.md` §4d (five wired
   sections, the new controls), `MASTER_GUARDRAILS.md` Rule 7, `tauri-standards.md` Rule 7 and the
   `AGENTS.md` preset row.

## Checked, no finding

- **Default preset unchanged** — toggles default to today's chart; `hiddenClassOpacity([], x)`
  returns the plain number, the icons layer keeps no `paint`, no `lines-boundary`, the `mlt-text`
  filter is `segmentLegendFilter()` alone (gate-pinned).
- **Inspectability** — pipelines/cables hidden by opacity keep their layer filters, so
  `queryRenderedFeatures` still returns them; `CHART_INSPECT_SOURCE` untouched.
- **Fail-open** — an unmeasured text class or an unknown `class` passes every hide-list; the
  boundary exclusion `["!=",["get","bnd"],1]` passes a feature with no `bnd`.
- **Overscale honesty** — the notice names the archive's `max_zoom`; it needs an active chart and
  the upstream `show_overscale` gate; the state is derived from `map.getZoom()` in the one `move`
  listener (no per-frame render, reset when the archive changes).
- **No Rust/migration drift** — the nine fields are preferences in `settings.json` (no migration);
  `cargo test --lib` 250 (+3).

## Result

No remaining findings from self-review.  Not covered live: the operator visual pass (Pipelines /
Cables off on an MLT cell — hidden on canvas, still clickable; the Text & Symbols and Charts
sections; the Overscale notice past the archive's `max_zoom`; the symbolized boundary dash-dot) and
`npm run tauri build`.
