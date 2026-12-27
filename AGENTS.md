# AGENTS.md — Tauri Master Template

Portable adapter for agents that read `AGENTS.md` (Codex, Cursor, Copilot, Cline, …).
`MASTER_GUARDRAILS.md` is canonical; `.cline/rules/*.md` are the always-on operative copies. If your
client loads those too, they win — this file carries the same non-negotiables in one place and
deliberately does **not** restate the detailed inventories, because a second list is a second thing
to drift.

## Startup (first turn of every session)

1. State: *"Initializing agent session under MASTER_GUARDRAILS and anti-thrashing rules."*
2. Confirm anti-thrashing compliance: one-pass planning, binary decisions, execution over
   perfection — plan once, decide definitively, act.
3. Before multi-step work, read `memory-bank/activeContext.md`, `progress.md`, `decisionLog.md` and
   `mistakes.md`.

## Rule 12 — lazy senior dev (the default mindset)

The best code is the code we never write. Before adding a file, helper, component, type, command or
script, search this tree for the primitive that already does the job, then take the first option that
fully works:

1. **Does it need to exist?** Skip features and options nobody asked for; name them in one line.
2. **Already in this codebase?** Use it the way the surrounding code does.
3. **Platform or stdlib?** Use it unless the project has its own (a house component beats a native
   widget).
4. **Installed dependency?** Use it; never add one for a few lines.
5. **One clear line.**
6. **Otherwise:** the minimum code that works.

Deletion beats addition. No speculative abstraction, wrapper, option, config, boilerplate or "for
later" code. The shortest working diff wins once the full scope is known — a one-liner that needs
decoding is not short. Finish the whole change: every caller, the `src/types.ts` mirror, a migration
file **and** its `MIGRATIONS` entry (once the data layer lands, Rule 11), parity gates and tests —
and name what it could break for users (data destroyed or exposed, callers that stop working). A bug
fix greps every caller and fixes the root cause once in shared code; never reuse by copying. Comment
only the *why* the code cannot show, never what the next line does.

Never cut: trust-boundary validation, error handling that prevents data loss, security (capability
scopes, no secret in a log), accessibility, honest failure reasons (never a fabricated zero),
native-runtime verification, or anything the user asked for. A deliberate shortcut gets
`// shortcut: <the limit>, <when to upgrade>`. Non-trivial logic gets one small test or
assert-based self-check — this crate carries Rust tests, so run `cargo test --lib` and quote the
count rather than claiming coverage.

## Where things already live

| Need | Use |
| --- | --- |
| UI control / layout | `src/components/ui/index.ts` + `ui-*` classes; tokens only (Rule 7) |
| Right-click context menu | template core `src/components/ui/contextMenu/` (`ContextMenuProvider`, `useContextMenu`, `createContextMenuRegistry`, `standardEditGroup`, `propertiesItem`, `ContextMenuSurface`; `.ui-context-menu*` in `ui.css`) + the adapter `src/contextMenu/*` and `src/chartContextMenu.ts` (RoutePro tables; mounted in `App.tsx` and `SettingsWindow.tsx`, the chart opens it from MapLibre's `contextmenu` event); gate `npm run check:menu` |
| Shell skeleton (rail, drawer, form, auth, profile) | `src/components/{AppShell,NavRail,ContextDrawer,FormModal,AuthForm,ProfileAvatar,ProfileMenu}.tsx` — unmounted, opt-in (ui-standards §4d) |
| Unit converter surface | `src/components/UnitConverterModal.tsx` — unmounted, opt-in; open it from a trigger `Button` in the view (snippet in its doc comment and ui-standards §4d) |
| Design tokens | `src/styles/theme.css` — the only file with raw values; `npm run check:tokens` guards the docs copy |
| Backend call | `src/ipc.ts` — `safeInvoke` / `safeListen` (Rule 1) |
| Disk | `src/fileOps.ts` → `src-tauri/src/file_ops.rs` (Rule 2) |
| Logging | `src/logging.ts` — `logError` / `logWarn` / `logInfo` / `logDebug` (Rule 8) |
| Support / diagnostics | `src/diagnostics.ts` → `src-tauri/src/diagnostics.rs` |
| Preferences | `src-tauri/src/settings.rs` + `src-tauri/src/settings_window.rs` — the `AppSettings` record; the unit vocabularies live in `settings.rs` / `src/types.ts`, and the drawer's **Units** section (`SetupUnitsSection.tsx`) is the single Units surface (active chart units as compact `Toggle` rows — 3+ options would be a `Combobox` — then the eleven saved-for-future-readouts preferences as interactive controls: nine `Toggle` rows + two `Combobox` selects, persisted and consumed by nothing yet); the drawer is the single source of truth for chart operations and the Settings window carries app-level preferences only (its Appearance pane states the derived theme and points at the drawer) |
| Record types | `src/types.ts` (snake_case, mirrors the Rust struct) — Rule 3 |
| Relational data | `src-tauri/src/db.rs` — `Db`, `configure()`, `MIGRATIONS`; SQL lives in Rust only (Rule 11) |
| Specialty overlays (BOEM lease blocks, USACE survey) | `src/chartOverlays.ts` — the adapter seam (`CHART_OVERLAY_ADAPTERS`: id, reserved archive `kind`, `overlay-vectors` slot, namespaced `overlay-<id>` source id + layer prefix, source-layer, palette roles), `resolveOverlays(coverage, visibility)` → `not-installed` / `hidden` / `visible`, `activeOverlays`; drawn in `chartStyle.ts` (`overlaySourceAndLayers`), planned in `chartDisplayPlan.ts` (plan key + source order), inspected in `chartInspect.ts` beside `CHART_INSPECT_SOURCE = "chart"`; kinds `boem-blocks` / `usace-survey` in `chart_manifest.rs` `KNOWN_KINDS` + `INSTALLABLE_KINDS` (installable through the ordinary catalog / file flow; `is_overlay_kind` keeps one out of the active-chart slot), visibility `show_boem_blocks` / `show_usace_survey`, rows in `SetupChartsSection.tsx` (`— not installed` until installed); staged pass-through ingest in `src-tauri/src/chart_specialty.rs` (`sniff_specialty` / `ingest_specialty`, commands `sniff_specialty_archive` / `ingest_specialty_archive`): classify a baked `.pmtiles` by its `vector_layers` (`boem_blocks` / `usace_survey`) plus explicit `overlay_kind`, stage under `.staging/convert-specialty-*`, verify, `ChartStore::commit_specialty` (single-flight, inactive, same-kind supersede + `.obsolete`), v1 receipt at `charts/specialty/<archive_id>.json`, `bake-required` refusals for GeoJSON / GeoPackage / Shapefile, zero store writes on a refusal; UI `SpecialtyIngestPanel.tsx` mounted inside `ChartPipelineModal` (drop via `src/fileDrop.ts` `useFileDropZone` — the one rect-gated `safeDragDrop` hook — + `pickFile`, `Combobox` kind `auto` / `boem-blocks` / `usace-survey`, `Spinner` + `Toast`, `onLog` into the pipeline log), entered from the **catalog modal's** specialty drop zone (`ChartCatalogModal.tsx` → `openSpecialtyPipeline(path)` → `ChartPipelineModal` in specialty mode with `specialtySeed`, the Download → Convert → Install stages idle, no ENC entry selected); no second installer UI |
| Chart catalog & inventory | `src/chart.ts` (guarded door) → `src-tauri/src/chart_catalog_api.rs` → `chart_manifest` (validation/kinds) · `chart_inventory` (V004/V005 SQL) · `chart_catalog` (filter + dry-run plan) · `chart_acquire` (resolve/SHA-256/stage) · `chart_store` (atomic install + active snapshot); UI `ChartCatalogModal.tsx` opened from `SetupDrawer` → Charts; style slots in `src/chartStyle.ts`; gate `npm run check:catalog` |
| Chart style preset (S-52) | `src/chartPreset.ts` — display category (`display_base` / `display_standard` / `display_other`, Base always drawn), depth shading (2 / 4), contour thresholds (shallow / safety / deep, metres), sounding unit + rounding (`depthLabelExpression` / `usableDepthFilter` convert the canvas numerals), the layer-category table + the measured class hide-list (`MLT_BASE_HIDDEN_CLASSES` / `classHiddenFilter` — pipeline, cable, routeing, area and quality classes hidden in Base on the coarse MLT `lines` / `point_symbols` layers; unknown classes stay visible), `segmentLegendFilter` (drops the `SEGMENT <n>` pipeline-segment legends from `mlt-text`), the mariner toggles (`ChartToggles` — `show_pipelines` / `show_cables` via `hiddenClassOpacity`, the three measured text groups, `boundary_style` `symbolized` → `MLT_BOUNDARY_DASH` `lines-boundary` layer, `show_overscale` → the chart-overscale notice; `highlight_safety_fairways` → a bold dashed `mlt-lines-fairway` layer on `MLT_FAIRWAY_CLASSES` painted with the scheme-calibrated `--chart-fairway-highlight` role; `allow_base_utilities` → `baseClassHideList` drops the four utility classes from the Base hide-list and admits the converted-NOAA `pipeline-*` layers in Base; `show_maritime_boundaries` / `show_restricted_areas` / `show_cautionary_notes` / `show_seabed_features` / `show_data_accuracy_notes` → `featureHiddenClasses` adds one fail-open class hide-list per off family to the `lines` and `point_symbols` filters; `text_important` is the fourth text group (`MLT_TEXT_IMPORTANT_CLASSES`); the tide / current fields (`show_tide_stations`, `show_current_stations`, `tide_current_source`) are persisted stubs outside the preset (no feed wired); `show_full_sector_lines` / `point_symbol_style` persisted no-ops) and the water-tint `step`; consumed by `buildChartStyle` / `mltChartLayers`, carried in the plan key; edited in `SetupDrawer` → Charts (Display: category; Depths & Bathymetry: shading, contours; Features & Symbols: text groups, state-titled boundary / point-symbol style, fairway highlight, boundaries, restricted areas, notes, seabed, data accuracy, cables, pipelines, Base utilities, sector-line switch), Vessel & Resources → Units (the active chart units and the reserved placeholders) and Hydro & Met (the two tide / current stubs) |
| Vessel record | `src/vessel.tsx` (guarded door + `VesselProvider` / `useVessel`) → `src-tauri/src/vessel.rs` (SQLite V003 + **V010** technical fields); the one editor is the drawer's `Vessel & Resources → Vessel` (`src/components/SetupVesselSection.tsx`, three sub-pages: Identity & Compliance, Dimensions & Clearance, Propulsion & Hydrostatics); `src/components/settings/VesselPane.tsx` is a read-only summary that points there |
| Report PDFs | `src/reports.ts` → `src-tauri/src/report_api.rs` (`generate_report_pdf`), layout in `src-tauri/src/report.rs` — portrait/landscape A4 written into `<local data dir>/reports/`; the vessel joins the header when recorded |
| PDF classification | `src-tauri/src/pdf_classify.rs` → `classify_pdf` |
| Unit conversion | `src-tauri/src/units.rs` (pure arithmetic: `convert()`, `find_unit()`, `catalog()`, `UnitRegistry`, the SG/PPG/API bridge) behind `src-tauri/src/units_api.rs` → `src/units.ts` (`loadUnitCatalog`, `convertUnit`, `densityReadings`, `registerCustomUnit`) — SQL in Rust only |
| Harvesting a finished donor app | `.agent/skills/template-harvest/SKILL.md` (Rule 10) — inventory and diff, tiering, de-domain, gates, residue scan and the checkpoint; never a re-port |
| Windows | runtime spawning from `async` Rust commands (`settings_window.rs`, `docs_window.rs`) — Rule 6 |
| Ports / dev launch | `scripts/dev-port.mjs`, `npm run tauri:dev` (Rule 9) |
| Verification | `npx tsc --noEmit`, `npm run build`, `npm run check:tokens`, `cargo check`, then `npm run tauri:dev` |

## Reusable procedures and the durable record

Agent procedure lives in `.agent/skills/` (Rule 10). The activation table is in
`.cline/rules/agent-skills.md` and the index in `.agent/skills/README.md` — **read those rather than
relying on memory**: a skill folder is inert until a rule names it, and the registered set, its count
and its trigger conditions are maintained in exactly those five surfaces. The durable project record
is `memory-bank/` (see `.cline/rules/memory-bank-protocol.md`).

## Closing the turn

End every non-trivial reply with one or two lines: what was skipped or not checked, and the risk the
user must know.

Full rules: `MASTER_GUARDRAILS.md` (Rules 1–12) · operative copies in `.cline/rules/` · reusable
procedures in `.agent/skills/` (Rule 10). Verification is native Tauri only — never an external
browser (Rule 6).
