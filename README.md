# Tauri + React + Typescript

This template should help get you started developing with Tauri, React and Typescript in Vite.

## Design System — Watermelon UI (Guardrail Rule 7)

All UI is built from one curated component set and one token sheet:

- **Tokens:** `src/styles/theme.css` — the maritime palette (deep slate surfaces `#0f172a` /
  `#1e293b`, clean `#334155` borders, operational blues `#0284c7` / `#38bdf8`, seafoam success),
  plus the radius, spacing, elevation, motion and type scales, and the light-theme remap. This is
  the only file allowed to contain a raw colour, radius, spacing, shadow or type literal.
- **Components:** `src/components/ui/` — `Button`, `Input`, `Switch` (+ `SwitchControl`),
  `Toggle` (+ `ToggleList`), `RadioGroup`, `Card` (+ `CardHeader` / `CardBody` / `CardFooter`),
  `Badge`, `Modal`, `Toast` (+ `ToastRegion`, `useToasts`), imported through
  `src/components/ui/index.ts`. Styles live in `src/components/ui/ui.css` and reference tokens
  only. The switch has two shapes from one control: the standalone "Switch 10" (`Switch`, shipped
  unmounted) and the compact "Switch 12" stacked list (`Toggle` rows framed by `ToggleList`).
- **Layout:** `src/App.css` carries page geometry (`app__*`, `workspace`, `hero__*`,
  `settings-window__*`, `settings-modal__*`, `about__*`, `crash-screen__*`) — no visual identity of
  its own.
- **Assets:** import them (`import vessel from "../assets/offshore-vessels.jpeg"`) so a missing or
  mis-cased file fails `npm run build` and Vite emits a chunk-relative URL that resolves in both the
  dev server and the packaged asset protocol. Filenames stay lowercase (Rule 5). Application
  identity (name, version, bundle identifier, declared stack) lives in `src/appInfo.ts`, read from
  `tauri.conf.json` and `package.json` — no view hardcodes a product string.

Adding a new control means adding a variant to the set (and updating
`MASTER_GUARDRAILS.md` Rule 7, `.cline/rules/ui-standards.md` and the barrel) — never styling a
one-off `<button>` in a view. See `.cline/rules/ui-standards.md` for the full standard, the
approved inventory and the pre-flight checklist.

## Everyday commands

| Command | What it does |
| --- | --- |
| `npm install` | Application dependencies. |
| `npm run tauri:dev` | **The sanctioned dev entry point.** Allocates a free dev port, builds the documentation bundle if it is stale, and starts Tauri with `build.devUrl` pinned to that port. Safe to run while another instance is already running. |
| `npm run tauri build` | Packaged build; the documentation is rebuilt and embedded first (Rule 9 / Rule 5). |
| `npm run dev` | Vite alone (no native windows). Picks a free port and never hard-fails on an occupied 1420. |
| `npm run build` | Docs bundle → `tsc` → Vite. |
| `npm run docs:build` / `docs:install` | Build the embedded documentation / install its toolchain (`docs-site/node_modules`). |
| `npm run check:tokens` | Fails if `docs-site/src/css/tokens.css` has drifted from `src/styles/theme.css`. |
| `npm run check:symbols` | Fails if `src/assets/symbols/symbol-manifest.json` drifts from its contract (unique ids, status/hit/tier consistency, 30–60 core icons). |

`npm run tauri dev` still works for the simple case, but it uses `tauri.conf.json`'s dormant
`devUrl`; `npm run tauri:dev` is the one that cannot collide with a lingering dev server
(see `.cline/rules/dynamic-port-binding.md`).

## Agent skills (Rule 10)

Reusable agent procedure lives in `.agent/skills/`, one folder per concern, in the portable
Agent Skills format (`SKILL.md` + YAML frontmatter). Ten skills ship today:

| Skill | Applied when |
| --- | --- |
| [`goal-loop`](.agent/skills/goal-loop/SKILL.md) | Work must persist autonomously to a **verifiable stop condition** — "keep going until `cargo check` is green". |
| [`setup-help`](.agent/skills/setup-help/SKILL.md) | A setup, install or configuration has to be walked through one step at a time, with every remaining step visible. |
| [`decision-critic`](.agent/skills/decision-critic/SKILL.md) | Before declaring a non-trivial task done, or whenever the decisions made should be challenged. |
| [`milestone-checkpoint`](.agent/skills/milestone-checkpoint/SKILL.md) | A verified milestone is ready to close — "commit this", "checkpoint", "wrap up" — or a review pass has just gone green and the post-review prompt is owed. |
| [`anti-thrashing-guardrail`](.agent/skills/anti-thrashing-guardrail/SKILL.md) | The agent is circling: re-planning accepted work or acknowledging instead of executing. |
| [`modular-architecture-enforcer`](.agent/skills/modular-architecture-enforcer/SKILL.md) | Adding, refactoring or extracting a module — one responsibility, explicit boundaries, no hidden state. |
| [`code-simplification`](.agent/skills/code-simplification/SKILL.md) | Reviewing or refactoring toward the simplest solution that still meets the requirement. |
| [`interface-design-and-review`](.agent/skills/interface-design-and-review/SKILL.md) | Designing or reviewing a UI surface — modal-vs-workspace, keyboard focus, field honesty, token-only colour, four-check self-critique. |
| [`technical-documentation`](.agent/skills/technical-documentation/SKILL.md) | Human-facing documentation is written, audited or rewritten — the reader and document type confirmed first, every command and label verified against the code, Google's developer-documentation style applied in severity order. |
| [`template-harvest`](.agent/skills/template-harvest/SKILL.md) | Bringing a finished donor app's work back — inventory and diff, Tier A hardening versus Tier B opt-in block versus leave behind, de-domain, gates, residue scan, checkpoint. |

A skill folder is inert until a rule names it, so activation is **explicit**:
`.cline/rules/agent-skills.md` carries the trigger table, `MASTER_GUARDRAILS.md` Rule 10 is the
canonical statement, `.cline/rules/tauri-standards.md` Rule 10 is the condensed form, and
`.agent/skills/README.md` documents the index and the authoring contract. A change to the set
updates all of those together — five files, not two — and `AGENTS.md` points here rather than
keeping a sixth copy. Nothing under `.agent/skills/` is compiled or bundled: the skills are
Markdown.

## Embedded documentation (Rule 5 / Rule 9)

Product documentation ships **inside the binary** and opens in its own native window, offline:

- **Source:** `docs-site/` — Docusaurus with two paths, **User Help** (`docs-site/docs/user-help/`)
  and **Technical Documentation** (`docs-site/docs/technical/`). Both sidebars are `autogenerated`,
  so a dropped-in Markdown file appears in that path immediately. See `docs-site/README.md`.
- **Build:** `npm run docs:build` runs the token-parity gate, `docusaurus build`, and copies the
  output into `public/docs`; `npm run build` does that first, so `tauri build` always embeds the
  current documentation.
- **Runtime:** `src-tauri/src/docs_window.rs` opens `WebviewUrl::App("docs/")` in the `docs` window
  (setup drawer → **Help & Support → Documentation…**). The trailing slash is load-bearing: Tauri resolves it to
  `docs/index.html` while keeping the pathname at `/docs/`, which is the route Docusaurus's router
  expects. No server, no CDN, no analytics.
- **Palette:** the site mirrors the tokens from `src/styles/theme.css` and a build gate fails if the
  two drift, so the documentation cannot become a second visual language.

## Disk operations (Rule 2)

One surface, both halves typed:

- **Rust:** `src-tauri/src/file_ops.rs` — `read_text_file`, `save_text_file`, `create_file`,
  `create_folder`, `path_exists`, `open_path_with_default_app`, `pick_directory`.
- **Front end:** `src/fileOps.ts` — the only module a view may import for disk work. Paths are
  composed and validated in Rust (a folder plus a single-component file name), the dialogs and the
  shell run through the plugins' *Rust* APIs, so **no capability permission** is added for them.
  `create` refuses an existing target; a cancelled picker is not an error.

Settings → Help → **Export report to file…** is the live example.

## Vessel record & PDF reports (Rules 11/12)

Two stores, on purpose: the vessel is a **record** (SQLite, `vessel_info`, migrations **V003** +
**V010**, one singleton row) and the preferences stay a small JSON file. Both halves are typed, and
neither is reachable from the webview as SQL:

- **Rust:** `src-tauri/src/vessel.rs` — `get_vessel_info` / `save_vessel_info` (trim, bound, refuse
  an impossible measurement, stamp in Rust, answer with the row that was stored, broadcast
  `vessel:changed`). V003 holds the identity a report header prints; V010 adds the compliance
  numbers (MMSI, GT, NT, GRT, DWT), the hull dimensions (LOA, LBP, breadth, deep draft, height) and
  the propulsion / hydrostatic basis (engine and generator types, fuel grade, daily generator
  consumption, activity mode, block coefficient and its reference draft) — nullable `REAL` columns,
  so "not recorded" is NULL and never a fabricated zero.
- **Front end:** `src/vessel.tsx` — the guarded door plus `VesselProvider` / `useVessel()`, mounted
  on the chart's **setup drawer → Vessel & Resources → Vessel**
  (`src/components/SetupVesselSection.tsx`), which edits the record on three sub-pages (Identity &
  Compliance, Dimensions & Clearance, Propulsion & Hydrostatics). **Settings → Setup → Vessel**
  (`src/components/settings/VesselPane.tsx`) is a read-only summary that points at the drawer.
- **Reports:** `src-tauri/src/report.rs` lays a report out (portrait or landscape A4, header, wrapped
  body, `Page N of M` on every page) and `src-tauri/src/report_api.rs` writes it to
  `<local data dir>/reports/` with the vessel's own fields in the header when one is recorded. The
  front end asks through `src/reports.ts` and never writes a file.

Two opt-in surfaces compose the rest and ship unmounted: `src/components/SplashScreen.tsx` (identity,
vessel headline, honest progress, a required `onReady`) and `src/components/ProfileLoginModal.tsx`
(`AuthForm` while signed out, the profile chip when signed in, `onLogin` / `onLogout` /
`onUpdateProfile`, no storage of its own).

## Chart catalog & inventory (Rules 11/12)

The catalog-first chart manager (Phase 13B, extended with a multi-source catalog and the NOAA ENC
adapter) keeps the **catalog sources**, the **offer list** and the **installed archive inventory**
in SQLite and drives remote catalog checks only on explicit operator action — no timer, no cron:

- **Rust:** `src-tauri/migrations/V004__chart_archives.sql` (inventory + single `is_active` flag;
  inherits a pre-V004 `active.json` pointer once), `V005__chart_catalog.sql` and
  `V006__chart_catalog_sources.sql` (multi-source catalog: `chart_catalog_sources`,
  `chart_catalog_entries` keyed `(source_id, entry_id)` with state codes, adapter revision, status
  and payload form, `chart_archives.source_revision`, `chart_bundles`). `chart_manifest.rs`
  validates a local JSON manifest (kinds `s57-pmtiles` installable; `raster-tiles`/`bathymetry`/
  `radar` reserved; payload forms `pmtiles` / `s57-enc-zip`), `chart_source.rs` is the adapter seam
  (`local-file`, `noaa-enc`), `chart_source_noaa.rs` is the pure `ENCProdCat.xml` parser/normaliser,
  `chart_download.rs` holds the single allowlisted HTTP client (Rust only — the CSP stays
  IPC-only), `chart_inventory.rs` owns the SQL, `chart_catalog.rs` the filtering and dry-run plan,
  `chart_acquire.rs` the containment check, SHA-256/size verification and staging, `chart_store.rs`
  the atomic install (row + rename in one transaction) and `chart_catalog_api.rs` six commands:
  `get_chart_catalog`, `import_chart_catalog`, `refresh_chart_catalog_source`,
  `preview_chart_catalog_install`, `install_chart_catalog_entries`, `activate_installed_chart`.
- **Front end:** `src/chart.ts` is the guarded door; `src/components/ChartCatalogModal.tsx` (opened
  from `SetupDrawer` → Charts → Catalog & Overlays) offers region / state / scale band / source / kind / install status
  / current-map-view / stale-only filters (state/source/kind appear only when the catalog carries
  them), multi-select + "Select all shown" + "Clear all", an explicit **Review selection** dry-run
  summary, the installed list (`Use`) and a capability-driven **Check NOAA ENC catalog…** action.
  Staleness is the `chart_stale_after_days` preference in Settings → Appearance (`0` disables it).
- **Viewport-driven chart auto-switching (Step 1, single active archive):** `chartViewSwitch.ts`
  is the pure `pickChartForView(archives, center, zoom, viewport)` decision — a chart must fit the
  zoom band; the smallest covering extent (highest scale) wins, the active archive keeps a tie;
  only when no chart covers the centre does the viewport-intersection fallback pick the largest
  overlap. `ChartView` debounces `moveend`/`zoomend` (350 ms) and calls the same
  `activate_installed_chart` the catalog's `Use` calls; an auto-switch keeps the operator's camera
  (the explicit `Use` still frames the chart), and `programmaticMoveRef` / `autoSwitchTargetRef`
  stop a programmatic `jumpTo`/`fitBounds` or an in-flight switch from bouncing to another chart.
  Gate: `npm run check:view`.
- **Downloader, progress and the S-57 conversion boundary:** selecting a row is install-or-overwrite
  (`update` or explicit `reinstall`); the dry-run names downloads, overwrites and conversion-pending
  entries before anything starts.  A NOAA entry streams its `.zip` into `.staging` with
  `chart:download-progress` events (`bytes_downloaded`, `total_bytes`, `bytes_remaining`,
  `eta_seconds` — the ETA stays `null` until measured; a Cancel button flips the job's cancel flag),
  verifies size + records SHA-256, extracts only `ENC_ROOT/<CELL>/…` members into
  `sources/noaa/<CELL>/<revision>/` and records `chart_bundles`.  **Conversion is backend-driven**
  (`chart_convert.rs`): `convert_chart_bundles(entryIds, jobId)` runs the existing
  `scripts/chart-pipeline/convert-enc.mjs` as a Node child with an explicit argv (never a shell:
  `--cells`, `--bundle`, `--out`, `--name`, `--entry-id`, `--revision`, `--receipt-out`,
  `--scratch`), streams its stdout/stderr lines, exit status and receipt verification as
  job-scoped `chart:conversion-progress` events (`cancel_chart_conversion` shares the download
  job registry), and the **Chart pipeline** modal (`ChartPipelineModal`) walks Download → Convert
  → Install through one rolling log with Cancel; Install is offered only after conversion and the
  receipt + `.pmtiles` re-verify against the requested entry and revision.  The contractor can also be run by hand, and
  Settings → Appearance's `chart_conversion_auto` toggle (default off — manual, visible log)
  starts conversion right after a bundle download.  The install step validates the receipt
  identity, re-hashes the `.pmtiles`, opens it and swaps it into `chart_archives` in one
  transaction — or reports `conversion pending` when no receipt exists.  CSP is unchanged
  (`connect-src ipc: http://ipc.localhost`); `reqwest` lives only in `chart_download.rs` and only
  `chart_convert.rs` spawns a process.
- **Reservations:** `CHART_STYLE_SLOTS` in `src/chartStyle.ts` names the paint-order anchors
  `underlay-raster`, `chart-base`, `overlay-radar`, `overlay-vectors` so satellite imagery,
  bathymetry or radar joins without a layout rewrite.
- **Gate:** `npm run check:catalog`.

## Symbol pack & converter whitelist (Gulf of America — LA/TX)

`src/assets/symbols/symbol-manifest.json` (`routepro-gulf-symbols` v1) locks the measured symbol
demand: 52 core icons (tier 1: 30, tier 2: 22) plus 29 documented prunes (24 zero-hit, 5
out-of-region ice/polar), measured over eight LA/TX NOAA ENC cells (harbour, approach,
coastal/offshore) by `scripts/chart-pipeline/audit-symbol-demand.mjs`. Full report:
`tile-sandbox-eval/17-symbol-demand-audit.md`.

**All 52 sprites are authored (tier 1 30/30, tier 2 22/22):** one original 24×24 SVG per icon under
`src/assets/symbols/svg/` (palette tokens only, no literal colours, `--chart-halo` outline) with
`sprite-manifest.json` locking `view_box`, `pixel_size` 24, `pixel_ratio` 2 and the `[0.5, 0.5]`
pivot. `src/chartSymbols.ts` rasterizes the pack in-process per resolved `ChartPalette` (Day/Dusk/
Night, dimmer-aware) and registers it with `map.addImage` — no dependency, no protocol route. Four
new chart roles (`--chart-symbol-port`, `--chart-symbol-starboard`, `--chart-symbol-special`,
`--chart-area`) carry the S-52 buoyage/area colours across every scheme block and the docs mirror.
`src/chartStyle.ts` draws the route/area layers plus one symbol layer per authored sprite, with the
old circle marks kept as the fallback for pruned or un-normalised codes. The converter whitelist
(`scripts/chart-pipeline/convert-enc.mjs`) now carries all 30 audited layers and normalises S-57
list attributes (`COLOUR`, `STATUS`, `CATOFP`, …) to integer codes through a SQLite projection.
`npm run check:symbols` enforces sprite parity, palette-only SVGs, style ↔ sprite references and
converter attribute coverage — the pack is complete at **52/52** (tier 1: 30, tier 2: 22): 57
symbol layers in `chartStyle.ts` and the LA/TX archive smoke (`tile-sandbox-eval/scratch/chart-la-tx.pmtiles`,
8,283,333 bytes, 30 layers, 9,017 features) passes `validate-archive.mjs`.

## Recommended IDE Setup

- [VS Code](https://code.visualstudio.com/) + [Tauri](https://marketplace.visualstudio.com/items?itemName=tauri-apps.tauri-vscode) + [rust-analyzer](https://marketplace.visualstudio.com/items?itemName=rust-lang.rust-analyzer)
