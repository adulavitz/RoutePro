# Master Engineering Guardrails

## Rule 1: Tauri & IPC Bridge Integrity
- **The Mandate:** Never call raw `invoke()` or `listen()` directly from `@tauri-apps/api`. All backend communication must route through guarded wrapper functions (`safeInvoke` / `safeListen` in `src/ipc.ts`).
- **Why:** Tauri v2 expects `window.__TAURI_INTERNALS__.invoke` to be present. Calling it outside a native webview throws a fatal TypeError that unmounts the React tree. Bridge-absent environments must fail silently into typed fallbacks and display amber notice banners.

## Rule 2: Rust-First File & System Operations
- **The Mandate:** Always use Rust backends (`src-tauri/`) for local file handling, persistence, and system commands.
- **Restriction:** Do not handle direct file system reads/writes or heavy data parsing in the front end (TypeScript/React); the front end reaches local files exclusively through Tauri IPC commands.
- **One surface, named:** every disk operation goes through `src-tauri/src/file_ops.rs` and is reached from the front end only through `src/fileOps.ts` (`readTextFile`, `saveTextFile`, `createFile`, `createFolder`, `pathExists`, `openPath`, `pickDirectory`). Adding an operation means adding it there — never calling a plugin's IPC command from a view.
- **Paths are composed in Rust.** The front end supplies a folder and a *file name*; the join, the traversal rejection and the reserved-character validation happen where the filesystem is, so a caller cannot smuggle a `../` through a "file name". Only absolute paths are accepted, because a relative one resolves against the process working directory — which differs between `tauri dev`, a shortcut launch and a packaged start.
- **No capability scope for disk access.** The OS dialogs and the shell are reached through the plugins' *Rust* APIs (`app.dialog()`, `tauri_plugin_opener::open_path`), so `capabilities/default.json` gains no `dialog:*`, no `fs:*` and no `opener:allow-open-*` entry; the front end still sees only commands this application defines.
- **Create is not save.** `createFile` / `createFolder` refuse an existing target — a "create" that silently overwrites is data loss with a friendly name — while `saveTextFile` is the explicit overwrite path. A cancel returns `cancelled: true`, never a failure and never a success with an empty path.

## Rule 3: Timestamp & Data Standard
- **The Mandate:** Store all timestamps as `i64` Unix epoch seconds via backend utility functions (e.g., `get_current_epoch_secs()`).
- **Restriction:** Do not use ISO string wrappers or raw `SystemTime` structs inside serialized JSON models.

## Rule 4: Frontend Rendering & Error Resilience
- **The Mandate:** The root DOM element (`#root`) must never be wiped or replaced by global error handlers. Wrap all primary views and route containers in a React `ErrorBoundary` component. Global error handlers must only append text content to a dedicated diagnostic container (`#crash-overlay`) using safe methods (`textContent`, never `innerHTML`).

## Rule 5: Asset Integrity & Casing
- **The Mandate:** Enforce strict lowercase naming conventions for all public assets and folder structures (`public/assets/`, `./assets/`). This prevents Windows directory casing collisions with Vite's build output and Tauri's case-sensitive embedded resource lookup.
- **Applies to imported assets too:** anything under `src/assets/` is emitted as `dist/assets/<name>-<hash>.<ext>` and embedded by Tauri, so its filename must be lowercase as well (an uppercase character survives the hash and becomes a case-sensitive miss in the packaged lookup).
- **Reference assets through the bundler, not by hand:** import them (`import vessel from "../assets/offshore-vessels.jpeg"`) so a missing or mis-cased file fails `npm run build` instead of shipping a broken `<img>`. Vite then emits a chunk-relative URL (`new URL("<name>-<hash>.<ext>", import.meta.url)` with `base: "./"`) that resolves identically against the dev server and against the packaged asset protocol. Reserve `public/` for files that must keep an exact, un-hashed path.

## Rule 6: Native Tauri Execution Only
- **The Mandate:** This application is a **self-contained native desktop binary**. Tauri renders the
  front end inside the operating system's own webview runtime — **WebView2** on Windows (which
  supplies the Chromium engine and is part of the OS), **WebKit** on macOS/Linux — and never inside
  an external, separately installed browser.
- **Restriction 1 — No external browser executables.** Never search for, reference, or attempt to
  locate or launch an external browser executable (`chrome.exe`, `msedge.exe`, `firefox.exe`,
  `chromium`, `safari`, `brave`, or any other installed browser). Do not shell out to one, do not
  glob the filesystem or registry for one, and do not build a verification path around one.
- **Restriction 2 — Windows and IPC are Tauri-owned.** All window creation, window management,
  inter-process communication, and asset rendering must be handled **exclusively** through Tauri's
  built-in `WebviewWindow` API (`WebviewWindowBuilder`, `app.get_webview_window`, the window and
  event APIs) and the Rust backend in `src-tauri/`. The front end reaches them only through the
  guarded bridge in `src/ipc.ts` (Rule 1).
- **Restriction 3 — Runtime window spawning only.** Multi-window workflows must spawn windows
  **on demand at runtime** from an `async` Rust command returning a `WebviewWindowBuilder`-created
  window; never declare secondary surfaces in `app.windows` in `tauri.conf.json`. Tauri builds every
  config-declared window during `app::setup` *before* the user's setup closure runs, so a static
  declaration appears on every launch and races the main window's boot.
- **Why:** An external browser is a fundamentally different runtime — no
  `window.__TAURI_INTERNALS__`, no IPC, no asset protocol, no capability/permission model, no OS
  webview integration. Any behaviour observed there is therefore not evidence about the shipped
  application. `file://` cannot even load the ES-module bundle (origin-null / CORS), so such a
  harness needs a hand-rolled static server just to render anything at all.
- **Enforcement / verification path:** prove behaviour through Tauri itself — `npm run tauri dev`
  for interactive confirmation (watch the `[settings]` debug trace) and `npm run tauri build` for
  packaged asset-path regressions. Static gates remain `npx tsc --noEmit`, `npm run build`,
  `cargo check`, and `cargo build`. There is **no** external-browser gate in this repository.

## Rule 7: Unified UI Component Standard (Watermelon UI)
- **The Mandate:** Every UI control — inputs, buttons, toggles, radios, modals, cards, badges,
  toasts and navigation elements — is built from the approved **Watermelon UI** component set in
  `src/components/ui/` (imported through the barrel `src/components/ui/index.ts`) or is styled
  **strictly** with the centralized CSS design tokens in `src/styles/theme.css`, consumed by
  `src/components/ui/ui.css` and the layout layer `src/App.css`.
- **Restriction 1 — Curated component library only.** Do not hand-roll a styled `<button>`,
  `<input>`, `<select>`, dialog, banner or card inside a view. If a control does not exist yet,
  add a variant to the component set first and then use it. Views compose components; they never
  restate styling.
- **Restriction 2 — No ad-hoc styling.** Never introduce random inline `style` attributes,
  unapproved external component libraries or CSS frameworks, or a conflicting colour palette:
  no default neon greens, no bright primary colours outside the token palette, no mismatched
  border radii (`--radius-sm` / `--radius-md` / `--radius-lg` / `--radius-full` are the only
  radii), and no per-view shadows, spacings or font sizes.
- **Restriction 3 — One file owns raw values.** `src/styles/theme.css` is the **only** file
  permitted to contain a raw colour, radius, spacing, shadow, motion or type-scale literal.
  `src/components/ui/ui.css` and `src/App.css` reference variables exclusively — `App.css`
  carries layout and composition, never visual identity.
- **Restriction 4 — Consistency first.** Every new feature, module or view inherits the
  established dark-mode maritime design DNA: deep slate surfaces (`#0f172a` canvas, `#1e293b`
  cards), clean `#334155` borders, operational blues (`#0284c7` fill, `#38bdf8` accent text),
  rounded-rectangle card containers and the shared typography scale. The light theme is a
  remap of the *same token names*, never a second palette.
- **Approved inventory:** `Button`, `Input`, `Textarea`, `Slider`, `Combobox`, `Switch` (+ `SwitchControl`),
  `Toggle` (+ `ToggleList`, the stacked-list container), `RadioGroup`, `Checkbox` (+ its `boxed`
  tile), `Card` (+ `CardHeader` / `CardBody` / `CardFooter`), `Badge` (+ its `glow` halo), `Modal`
  (+ `inert` for stacked dialogs, `draggable` for a header-drag sheet and `sm`/`md`/`lg` sizes),
  `Popover` (the anchored disclosure — optionally controlled through `open` / `onOpenChange`, which
  is what lets a menu dismiss itself once an entry is chosen),
  `Progress` (the native `<progress>` meter), `Spinner` (the indeterminate mark), `Toast` (+
  `ToastRegion` / `useToasts`), plus the `ui-*` layout and typography primitives in `ui.css`.
  `Button` radii are `md`, `lg` and `full` (`--radius-full` — a round glyph button is an `icon`
  size with `radius="full"` and a `ui-btn__glyph` centred glyph); the chart's bottom-right `+` /
  `−` zoom buttons are that `Button` in a `chart-zoom` cluster styled from the `--chart-*` chrome
  tokens (visibility = the persisted `chart_zoom_controls` preference).
  (`ui-stack`, `ui-cluster`, `ui-field`, `ui-label`, `ui-hint`, `ui-defrow`, `ui-scroll`).
  The generic right-click **context menu** (`src/components/ui/contextMenu/` — `ContextMenuProvider`,
  `useContextMenu`, `createContextMenuRegistry`, `standardEditGroup`, `propertiesItem`, the pure
  geometry / keyboard / resolver modules and `ContextMenuSurface`; `.ui-context-menu*` in `ui.css`,
  no new token, `z-index: 8600` above the modal backdrop) is the third navigation surface: a
  table-driven registry (`register` / `unregister` / `resolve`), viewport flip/shift clamping,
  `role="menu"` / `menuitem` / `separator` with `aria-activedescendant` + `aria-disabled`, Escape /
  outside-press / blur / resize / scroll dismissal and focus restoration, plus the baseline **Edit**
  contract (Cut / Copy / Paste / Delete always evaluated — an editable target keeps the WebView's
  native menu by default; a `Properties` item is reserved in the bottom `inspect` group). A fork
  supplies only its own tables; the core carries no app-specific conditional, and `npm run
  check:menu` enforces the unit matrix, the template-layer isolation and the measured contrast.
  `FieldHeader` is the internal label/help row `Input`, `Textarea`, `Slider` and `Combobox`
  compose — it is deliberately **not** in the barrel, because the inventory is what views build
  from. `Slider` is a native `<input type="range">` with a tabular readout and `aria-valuetext`;
  the caller owns its floor and ceiling.
- **A hierarchical picker is not in the set.** A tree control needs icon glyphs, and adding an icon
  library for two chevrons is a dependency this template does not carry; a nested choice is a
  sequence of `Combobox` fields until the set grows one deliberately.
- **Opt-in shell skeletons and gates are not part of this inventory.** `AppShell`, `NavRail`,
  `ContextDrawer`, `FormModal`, `AuthForm`, `ProfileAvatar`, `ProfileMenu`, `UnitConverterModal`,
  `SplashScreen`, `ProfileLoginModal` and `SetupDrawer` live in `src/components/` — beside
  `SlideDownDrawer` and `AppStatusBar` — compose the set above, and (except `SetupDrawer`, which the
  chart surface mounts as a sibling of the MapLibre container inside `.chart-view__map-frame`) ship
  **unmounted**: a shell surface is a layout, not a primitive. Their `App.css` classes
  (`app-shell__*`, `nav-rail__*`, `context-drawer__*`, `context-grip*`, `setup-drawer__*`,
  `avatar__*`, `splash__*`) are layout and reference tokens only, and none of them adds an icon
  dependency, a capability scope or a new token.
  `UnitConverterModal` carries one further contract: it computes nothing. Every answer comes from
  `convert_unit` and is rendered as the `display` string Rust formatted, so the dialog cannot drift
  from `cargo test --lib`; its custom-unit form is an inline `aria-expanded` disclosure, never a
  stacked `Modal`. `SplashScreen` takes its `onReady` callback as required (a start-up gate with no
  way out is a trap) and never invents a percentage; `ProfileLoginModal` composes `AuthForm`,
  `ProfileAvatar` and `ProfileMenu` and owns no role, roster, policy or storage of its own.
- **Settings is a pane, not a modal.** Settings is a genuine native window (Rule 6), so its surfaces
  are one-concern-per-file panes under `src/components/settings/` behind a barrel, with a single tab
  vocabulary (`tabs.ts`) that a parity gate checks against the Rust deep-link validator and the
  window's own routing — never a monolithic modal that grows a form, a table and a manager.
- **Instrument-panel & telemetry conventions (`ui-standards.md` §7).** The chart surface, the
  status bar and any future live readout are an instrument panel: read-only metadata is plain text
  with hairline dividers and at most a compact status lamp — `Badge` is reserved for actionable
  states, faults and warnings; every live numeric readout (cursor lat/lon, zoom, scale,
  status-bar counter or stat) uses `font-variant-numeric: tabular-nums` in a fixed-width slot so a
  changing value never reflows the layout; a map-overlay HUD is `pointer-events: none`,
  edge-inset, `aria-hidden` and rAF-coalesced through refs (no React state per pointer event), a
  sibling of the MapLibre container; the **frameless** adaptive nautical ruler (`chart-scale*`)
  keeps the same sibling discipline and reads `--chart-text` with a bold, scheme-haloed label
  (`--chart-halo-light` Day, `--chart-halo-dark` Dusk/Night) over alternating tick segments; the
  status bar is the chart telemetry strip (warning flags as `Badge`s in the left slot, steady
  stats as plain text + dividers on the right — the `Ready.` / mode / theme readouts are retired);
  and status-bar / HUD chrome reads theme or `--chart-*` tokens only — never a raw hex literal or
  an uncalibrated glow — so Day, Dusk and Night contrast floors hold. **The UI theme follows the
  chart scheme** (Day → light, Dusk/Night → dark; `themeForScheme` mirrored by `theme_for_scheme` in
  `src-tauri/src/settings.rs`), and `chart_scheme` + `chart_brightness` persisted in `AppSettings`
  are the one display preference — one control drives chart palette, chrome, both windows and the
  native frame. **The S-52 mariner preset** is the other persisted chart-style preference:
  `display_category` (`display_base` | `display_standard` | `display_other`, Base always drawn),
  `depth_shades` (2 | 4) and the contour thresholds `shallow_contour` / `safety_contour` /
  `deep_contour` (metres) — `src/chartPreset.ts` owns the layer-category table, the water-tint
  `step` (four shades step all three contours, two step the shallow contour alone) and the
  safety-contour range, the plan key carries the preset so a change rebuilds the style
  (`reconcile`), and the sounding unit/rounding converts the chart's own sounding and contour
  numerals (`depthLabelExpression`, `usableDepthFilter`) as well as the readouts — and the
  `<number>m` **charted text** the cells bake in (`depthTextLabelExpression` on `mlt-text`; in
  metres it is the raw `["get","text"]`).  The display
  category reaches the class level on the coarse MLT layers: in `display_base` the `lines` and
  `point_symbols` layers add `classHiddenFilter(MLT_BASE_HIDDEN_CLASSES)` — the measured
  pipeline / cable / routeing / area / quality classes as a hide-list (unknown or missing `class`
  stays visible) — and `mlt-text` drops the measured `SEGMENT <digits>` pipeline-segment legends
  (`segmentLegendFilter`); Standard and Other draw every class.  The **mariner toggles** live in
  the same preset (`ChartToggles`): `show_pipelines` / `show_cables` hide `PIPSOL`/`PIPARE` and
  `CBLSUB`/`CBLOHD` by **paint opacity** (not a filter, so the feature stays a click target for the
  inspector; Standard keeps `SEGMENT <digits>` suppressed), the four text groups (`text_important`,
  `text_names`, `show_light_descriptions`, `text_other`) filter the measured MLT text classes,
  `boundary_style` `symbolized` draws the measured `bnd` boundary arcs as a dash-dot
  `lines-boundary` layer, `highlight_safety_fairways` adds the bold dashed `lines-fairway`
  highlight, and `show_overscale` gates the top-right `Overscale` notice past the archive's native
  `max_zoom` (notices stack, token chrome, clear of the HUD/inspector).  The **chart-feature
  switches** (`show_maritime_boundaries`, `show_restricted_areas`, `show_cautionary_notes`,
  `show_seabed_features`, `show_data_accuracy_notes`) each add a fail-open class hide-list to the
  geometry layers in every category and never touch text.  `show_full_sector_lines` and
  `point_symbol_style` are persisted but **documented no-ops** (sector arcs are baked; there is one
  sprite set) — `check:view` asserts their layer group is byte-identical.  The drawer's sections
  own the controls (it is the single source of truth for chart operations — the Settings window
  keeps application-level preferences only and its Appearance pane only states the derived theme
  and points at the drawer), reached through a **navigation rail of five top-level modules** —
  `Charts` (default), `Voyage Planning`, `Hydro & Met`, `Vessel & Resources`, `Help & Support` —
  where `Charts` opens **four simulated tabs** (`Display`: scheme, brightness, category and the
  map-chrome zoom-buttons switch; `Depths & Bathymetry`: the shading and contours;
  `Features & Symbols`: the text groups, the boundary / point-symbol style and the feature /
  cable / pipeline / Base-utility / sector-line switches, one hairline divider between the two
  halves; `Catalog & Overlays`: the archive actions first, then the active chart's record behind
  its `ⓘ` disclosure, the scale lock, the catalog staleness threshold and the automatic ENC
  conversion switch, then the overlay rows), `Vessel & Resources` carries two views — `Vessel` (the vessel record: Identity & Compliance, Dimensions & Clearance, Propulsion & Hydrostatics, on a top navigation row at the **child** level — a `--border-subtle` hairline, the recessed `--surface-sunken` / `--accent-bright` selected tile, and the unsaved draft kept in `VesselProvider` across a `Vessel` ↔ `Units` switch) and `Units`, the **Units** surface
  (the active chart units as compact `Toggle` rows — a three-or-more-option vocabulary is a
  `Combobox` select — and the eleven "Saved for future readouts" preferences as interactive
  controls — `units_height`, `units_temperature`, `units_pressure`, `units_fuel`, `date_format`,
  `time_format`, `time_zone`, `bearing_mode`, `sailing_calc` as `Toggle` rows and
  `units_wind_speed`, `position_format` as `Combobox` selects, typed and validated in Rust,
  consumed by nothing yet (one note says so)), `Hydro & Met` the two honest tide / current stubs,
  `Help & Support` the workspace actions and `Voyage Planning` a placeholder.  The sub-tab cap is
  **4–5 per top-level drawer**: a further concern joins a tab behind a hairline divider before
  another tab is added, a two-choice option is a state-titled `Toggle` row (never a radio row)
  and explanations live behind the `ⓘ` disclosures.  **Navigation is three surfaces, no 4-border
  ECDIS chrome** (`ui-standards.md` §8): this rail + drawer; a context-sensitive, dismissible
  floating/dockable tool toolbar shown only when an active tool/mode demands it (`×` / `Esc` to
  dismiss, a dock toggle to park — reserved, no tool exists yet); and a right-click context menu
  (reserved/deferred) for spatial, cursor-anchored actions such as inspecting the clicked chart
  tile/object — the future home of Chart Properties, which therefore stays out of the drawer (an
  on-demand `ⓘ` disclosure is the interim).  The **submenu tab standard**: an unselected tab keeps
  the `--tab-border` rim and a clear hover state; the selected tab (`aria-selected="true"`) is a
  high-contrast **teal** tile (`--tab-active-bg`, white `--tab-active-fg`) remapped in the light
  theme so Day / Dusk / Night share one measured pair — **never `--accent`**, which belongs to the
  toggle switches and primary buttons.  `npm run check:telemetry` measures those tokens' contrast
  (white-on-teal ≥ 4.5:1, tile and rim ≥ 3:1 on the card) and the `.ui-btn.setup-drawer__tab`
  rules; `npm run check:view` asserts every layer id is registered in the category table.
  The **segmented button standard** (`ui-standards.md` §8): a three-or-more-option drawer choice is
  the `segment` shape of `RadioGroup` — equal-width, evenly distributed tiles with **no radio
  circles**, the `--tab-border` rim and a raised hover unselected, and a high-contrast **orange**
  selected tile (`--segment-active-bg` / `--segment-active-fg`, white copy — **never `--accent` and
  never the tab teal**), its caption row carrying the `ⓘ` explanation (mounted: the display category
  Base / Standard / Other).  The **theme selector preview buttons** (`Day` / `Dusk` / `Night`) sit
  directly below the four-tab `Charts` strip behind a hairline and light padding, a `radiogroup` of
  `Button`s each wearing its own scheme's face (`--scheme-<tone>-surface` / `-rim` / `-ink` /
  `-active-bg` / `-active-fg` / `-halo` / `-glow`: Day a quiet light face `#dbe4ee` resting in the
  submenu tabs' `--tab-border` rim with bold green selected ink, Dusk a dark slate face with a blue
  outline/halo and bold white selected ink, Night a dark charcoal face with a charcoal outline/halo
  — ≥ 3:1 edge separation on the drawer card in both themes — and bold white selected ink; the
  **rest** state is a crisp 1 px rim with no extra ring so an unselected preview sits at the same
  weight as the unselected tabs above it — in **Day mode** (the light theme) the unselected `Dusk` /
  `Night` tiles *are* the tabs' own surface and ink (`--surface-card` / `--text-dim`) with only
  their dark-blue / charcoal rim and a matching halo, while their selected frames stay the dark
  fills, seen only inside the dark theme; **hover** is a ring plus a soft glow (`-halo` / `-glow`)
  that also clears 3:1 on the dark Dusk / Night faces; **selected** is the active fill inside a 2px
  ring of its own ink — never a rim-colour ring).  **Special case:** selecting Dusk or Night switches
  the entire application theme, so a preview button's settled frame is only ever seen inside its own
  theme — the unselected dark tiles in Day mode telegraph their target theme (rim + hover halo) and
  there is deliberately no separate "selected-in-Day" state.  `npm run check:telemetry` measures the
  orange pair (white-on-orange ≥ 4.5:1, tile ≥ 3:1 on the card), every `--scheme-<tone>-*` pair, rim
  and hover halo, the Day rim = `--tab-border` equality and its 12…17.5:1 quiet-light face band, the
  hues and the token-only `.ui-radio-*--segment` / `.setup-drawer__scheme*` rules, and
  `npm run check:tokens` keeps the docs mirror in step.
  The **specialty overlay** seam (`src/chartOverlays.ts`: `boem_blocks`, `usace_survey`) is a
  separate installed-archive path, not a chart layer: an archive of kind `boem-blocks` /
  `usace-survey` installs through the ordinary catalog / archive flow (`INSTALLABLE_KINDS`), is
  drawn above the chart in the `overlay-vectors` slot from a namespaced `overlay-<id>` source
  (translucent fill + outline, palette roles), is inspected on click beside the chart source
  (`CHART_INSPECT_SOURCE` stays `"chart"`), enters the plan's fixed source order after
  `chart-coverage`, and is NEVER the active chart archive (`is_overlay_kind` refuses it as the
  active chart; installing one never sets `is_active`).  The Catalog & Overlays tab lists each
  overlay as *not installed* until an archive of its kind exists — the ordinary flow installs one,
  so no second installer UI exists.  The dashboard
  has **no top header bar**: the full-bleed chart runs to the window
  edge and the slide-out `SetupDrawer` carries the workspace actions (Settings, Vessel settings,
  Support, About, Documentation) in its `Help & Support` module. `npm run check:telemetry` and
  `npm run check:palette` enforce the mechanical half.
- **Chart catalog dialog & chart chrome.** `ChartCatalogModal` (`Modal size="lg"`, opened from the
  drawer's Charts → Catalog & Overlays tab, backdrop z-index 8000 above the drawer's 500) is the catalog-first chart
  manager: `Combobox`/`RadioGroup`/`Checkbox` filters, a multi-select list (plain-text facts,
  `Badge` only for `Stale` / `Update available` / `Not installable`), an explicit Review → dry-run
  summary and the installed-archive list (`Use`). It composes the approved set only, marks in-flight
  work with `Spinner` (never a fabricated `Progress`), polls nothing, and reaches the backend
  through `src/chart.ts`; `npm run check:catalog` enforces the wiring and the `CHART_STYLE_SLOTS`
  reservations (`underlay-raster`, `chart-base`, `overlay-radar`, `overlay-vectors`). The edge grip
  (`.ui-btn.context-grip`) is strengthened from tokens alone (`--surface-card`, `--border-strong`,
  `--shadow-raised`) with no `[data-theme]` branch; `chart-catalog__*` joined the layout-only class
  list in `ui-standards.md` §1.
- **Tooltip & disabled-reason readability (global, `ui-standards.md` §6).** A tooltip or a disabled
  reason is a support channel and is never dimmed. `opacity`/`filter` on an ancestor multiplies into
  every descendant and cannot be undone from the child, so (a) disabled dimming is scoped to the
  control's own label — `.ui-toggle-row:has(.ui-switch__input:disabled)` dims `.ui-toggle` only,
  never the row wrapper, because the compact row's `ⓘ` `Popover` lives in the sibling
  `ui-toggle__info` slot; (b) the tooltip surface declares its own token plate and ink and pins
  itself opaque (`.ui-popover`: `color: var(--text)`, `background: var(--surface-card)`,
  `opacity: 1`, `filter: none`; `.ui-popover__title`: `color: var(--text)`) and no rule touching a
  tooltip carrier (`.ui-popover*`, `.ui-context-menu*`, `.ui-toggle__info`) may carry `opacity`
  other than `1` or a non-`none` `filter`; (c) a disabled control that owes a reason keeps
  `aria-disabled="true"` + `title` (hoverable, focusable) — never the native `disabled` attribute,
  which swallows the platform tooltip — so the context menu's disabled rows (`Tools → Clear
  measurement`, `Combined VRM/EBL`, `Clear VRM/EBL`, `Properties`) dim ink with
  `color: var(--text-faint)` only and `NavRail` disables entries the same way, with every `Button`
  `:hover` guard (`.ui-btn*`, `.chart-zoom__btn`, `.app__statusbar__tool-pill`) excluding
  `[aria-disabled="true"]`. Zero new tokens, no raw colour literal;
  `npm run check:telemetry` scans both sheets for a dimmed tooltip carrier and a wrapper-level
  disabled dim, and `npm run check:menu` pins the disabled-reason `title` wiring and the colour-only
  disabled row.
- **The Route Report print sheet (`src/components/RouteReportSheet.tsx` inside
  `RouteReportModal.tsx`):** the print preview is the paper — its sheet, table, fitted track
  overview and reserved voyage-notes slot are `report-*` layout classes on the `--print-*` tokens,
  declared **once** in `:root` and never remapped in the light block, so a report prints in ink on
  paper in every theme.  `data-orientation` on the sheet selects one of the two named `@page` sheets
  (portrait / landscape), waypoint rows carry `break-inside: avoid` and tabular figures, and `Print`
  calls the webview's own print dialog (Rule 6 — never a browser).  **The printed document is the
  body-level clone:** while the dialog is open the same `RouteReportSheet` is portalled to
  `document.body` inside `.report-print-portal` (hidden on screen), and `@media print` sets
  `#root { display: none }` and `.report-print-portal { display: block; position: static; overflow:
  visible }` — WebView2 printed a blank page for an in-dialog sheet under the older
  `body * { visibility: hidden }` trick, so the print block must hide with `display` and print the
  portal.  The overview is deterministic vector geometry (`routeOverviewGeometry`, pure) with a
  `chartSnapshotUrl` seam for a captured chart image — none is captured in this build.  **The sheet's
  paper furniture:** the hero carries the title and the vessel identity line (from the vessel record,
  nothing invented when unset); the waypoint table's `<thead>` opens with a **running title** row that
  the print engine repeats on every page it spans (the hero and the notes slot are never
  re-printed), so the column widths live on the `<colgroup>` (a fixed table reads its first row);
  `Accum Dist` is right-aligned with tabular figures; **Alternate row shading** paints even rows
  with `--print-zebra` under `print-color-adjust: exact`; the footer ends with a rule and a bar —
  date/time stamp left, `Generated by <APP_INFO.displayName> ver. <APP_INFO.version>` centred, and
  the page indicator in the `@page` `@bottom-right` margin box, which only engines implementing
  margin boxes print.
- Adding to this list is an architecture change: update this rule, `.cline/rules/ui-standards.md`
  and the barrel doc comment in the same change.
- **Single documented exception:** the runtime fault overlay and the missing-`#root` fallback in
  `src/main.tsx` write literal colours and geometry inline. They must render when the fault being
  reported *is* a failed asset/CSS load, so they cannot depend on the token sheet resolving.
  Nothing else in the application declares a raw style value.
- **Why:** an unconstrained front end drifts — one view's neon-green success chip, another's
  4 px vs 8 px radius, a third's bespoke `<div class="panel">` — and every drift multiplies the
  cost of the next change and makes the two native windows look like different products. A
  single curated component set plus one token sheet means a theme change is one file, a new
  screen composes instead of inventing, and the failure path (crash card, offline notice) is
  visually indistinguishable from the happy path's design language.
- **Enforcement / verification path:** static gates `npx tsc --noEmit`, `npm run build`,
  `cargo check`, `cargo build`; visual confirmation through the native runtime only —
  `npm run tauri dev` (interactive) / `npm run tauri build` (packaged), per Rule 6.
  A stale/legacy class sweep of the built stylesheet (`dist/assets/index-*.css`) is the cheap
  mechanical check that no view reverted to ad-hoc styling.
- **Stylesheet structure check (required for any CSS change):** brace balance, no rule nested
  inside another rule, no declaration outside a block, and no accidental descendant scoping in the
  built bundle (a selector like `.ui-defrow__value .ui-btn{…}` means a rule was authored inside an
  unterminated block — see `memory-bank/mistakes.md` §11). Pattern sweeps for class names do **not**
  catch this: they still "find" every `ui-*` class in a mis-scoped bundle.

## Rule 8: Persistent Diagnostic Logging
- **The Mandate:** Every layer of this product records through **one** logging subsystem to **one**
  destination. The Rust backend initialises `tauri-plugin-log` against the `LogDir` target (the OS
  application log directory) with the `UseLocal` timezone strategy, and the front end writes to the
  *same* file through the guarded bridge in `src/logging.ts`. No layer treats `eprintln!`, an
  unrecorded `console.*` call or a second logging backend as its primary channel.
- **Restriction 1 — One guarded front door.** The front end never calls
  `@tauri-apps/plugin-log`'s entry points directly, exactly as it never calls raw `invoke()`
  (Rule 1). Use `logError` / `logWarn` / `logInfo` / `logDebug` from `src/logging.ts`: they skip the
  file when no Tauri bridge is present, never throw, never surface a rejected promise, and always
  echo to DevTools — so a bridge-less preview loses the file, never the line.
- **Restriction 2 — Record failures; never swallow them.** A `let _ = …` that discards a `Result`,
  or an `if let Ok(…)` with no `else`, is a defect whenever the discarded path is a failure. Every
  read/write in `src-tauri/src/settings.rs` records the reason it fell back or gave up, instead of
  reporting success to an operator whose change was lost.
- **Restriction 3 — The record must outlive the console.** Every unhandled fault has a path to the
  file: React render errors flush the JavaScript stack **and** the React component stack from
  `componentDidCatch`; `window.onerror` / `onunhandledrejection` route through
  `reportRuntimeFault` in `src/main.tsx`; a Rust panic is captured by the hook installed in
  `setup` — the release binary ships with `windows_subsystem = "windows"` and therefore has no
  console to fall back on.
- **Restriction 4 — The operator must be able to reach it.** A diagnostic surface is part of the
  product, not just a file on disk: Settings → Help reports the log folder, the file count and
  size and the timestamp of the newest record, and offers copy-to-clipboard, a prefilled mail and
  open-the-folder; the crash card carries the same two report actions. The report **and** all three
  actions are composed in Rust (`src-tauri/src/diagnostics.rs`, Rule 1) — the front end never reads
  a log file itself.
- **Restriction 5 — No secret, and no widened scope.** Diagnostics are granted no new capability
  scope: the OS actions run through the opener plugin's *Rust* API, so no `opener:allow-open-url`
  entry and no URL scope were added. Never log a credential, never log a path the operator did not
  ask to share, and never log a report body (the `mailto:` URL embeds it).
- **Why:** A support request that says "it broke" is unanswerable. What separates a bug fixed in
  one exchange from a week of guesswork is whether the fault left a record carrying a timestamp, a
  build identity and a stack — and whether the operator has a one-click way to send it. Recording
  is also the cheapest way to surface the *silent* failure mode: a settings write that has been
  discarded for a month is invisible until something counts it.
- **Enforcement / verification path:** static gates `npx tsc --noEmit`, `npm run build`,
  `cargo check`, `cargo build`; then `npm run tauri dev` for the live confirmation — the terminal
  shows the backend records and the file appears at exactly the path Settings → Help prints. Never
  verify logging through an external browser (Rule 6): outside the native runtime there is no log
  file and no bridge, only a console line.

## Rule 9: Dynamic Port Binding (No Hardcoded Ports)
- **The Mandate:** A port is **allocated once, by the component that needs it, and injected into
  every other party**. No file may contain a port literal that is load-bearing at runtime, and no
  window may be opened from a hardcoded origin. Three literals used to describe one decision
  (`vite.config.ts`'s `server.port: 1420` and `server.hmr.port: 1421`, plus `tauri.conf.json`'s
  `build.devUrl`), and when they disagreed the application did not fail — it **hung**, with the
  runtime waiting on a port the dev server had silently left.
- **Restriction 1 — Single-owner allocation.** `scripts/dev-port.mjs` decides dev ports:
  `findFreePort(1420)` tries `1420…1429`, then takes an OS-assigned ephemeral port by binding `0`.
  `scripts/tauri-dev.mjs` (the sanctioned `npm run tauri:dev`) injects the result into **both**
  consumers — `TMT_DEV_PORT` is inherited by `beforeDevCommand` so `vite.config.ts` binds it, and a
  generated overlay pins `build.devUrl` via `tauri dev --config`. Nothing else decides a port.
- **Restriction 2 — Strictness follows ownership.** `strictPort: true` when the launcher supplied a
  proven-free port (a bind failure there is a real race, and a loud failure beats a silent hang);
  `strictPort: false` for a bare `npm run dev`, so an occupied 1420 can never hard-crash a dev
  session. The former second port for HMR is gone: HMR rides the dev server's own socket.
- **Restriction 3 — Windows are port-agnostic.** Every surface is opened with a relative
  `WebviewUrl::App` path (`index.html?view=settings`, `docs/`); Tauri resolves it against the dev
  server or the asset protocol as appropriate. A port in a window builder is wrong in dev and
  meaningless when packaged.
- **Restriction 4 — Auxiliary servers bind port 0.** This template ships no listening socket (the
  embedded documentation is served by the asset protocol, which is what makes it work offline). Any
  future loopback server must `TcpListener::bind(("127.0.0.1", 0))`, take the OS-assigned port and
  hand it to the window builder. Never add a "just in case" fixed port.
- **Restriction 5 — Probe every loopback family.** `localhost` is not an address: on Windows it
  commonly resolves to `::1`, and this repository measured `http://localhost:1420` answering while
  `127.0.0.1:1420` refused. Free-port checks therefore cover `127.0.0.1` **and** `::1`, treating a
  family that cannot be bound as *unsupported* rather than *occupied*.
- **Restriction 6 — Prove the port in the running app.** `get_runtime_origin`
  (`src-tauri/src/local_host.rs`) reports the origin the calling window is actually loaded from —
  read from the live webview URL, not from configuration — plus whether that port still answers; it
  is shown in Settings → Help. A development build also probes the configured dev URL once at
  start-up and records the outcome (Rule 8), so a dead dev port becomes `nothing is listening on
  127.0.0.1:1420` in the log instead of an unexplained white window.
- **Why:** a silently mismatched port is the most expensive kind of bug in a Tauri project — the
  build succeeds, the terminal looks calm, and the window simply never paints. One allocator plus
  two explicit injections makes the agreement mechanical, and failing loudly where the port was
  *proven free* keeps a genuine race from masquerading as "still compiling".
- **Enforcement / verification path:** `npx tsc --noEmit`, `npm run build`, `cargo check`; then
  `npm run tauri:dev` while a second instance is running (the new session must take the next free
  port and both must work). Never verify through an external browser (Rule 6).


## Rule 10: Agent Skills Standard (`.agent/skills/`)
- **The Mandate:** Reusable agent procedure lives in `.agent/skills/<skill-name>/SKILL.md` — one
  folder per concern, in the portable **Agent Skills** format (agentskills.io) — and every skill
  in that tree is **registered** so the agent actually applies it. A skill folder is inert: no
  client reads it unless a rule names it. This template therefore ships **ten skills** and five
  registration surfaces, and they are updated together.
- **The registered set.**
  | Skill | Path | Applied when |
  | --- | --- | --- |
  | `goal-loop` | `.agent/skills/goal-loop/SKILL.md` | The work must persist autonomously to a **verifiable stop condition**, or a running loop needs monitoring, pausing, tightening or debugging. |
  | `setup-help` | `.agent/skills/setup-help/SKILL.md` | The user wants a setup, install, configuration or environment bring-up walked through step by step. |
  | `decision-critic` | `.agent/skills/decision-critic/SKILL.md` | Before declaring a non-trivial task done, or when the user asks to see or challenge the decisions made. |
  | `milestone-checkpoint` | `.agent/skills/milestone-checkpoint/SKILL.md` | A verified piece of work is ready to close ("commit this", "checkpoint", "wrap up"), or a code-review pass has just been verified — the post-review prompt is mandatory. |
  | `anti-thrashing-guardrail` | `.agent/skills/anti-thrashing-guardrail/SKILL.md` | The agent is circling: re-planning accepted work, acknowledging instead of executing, or declining to decide a direct choice. Consumed *before* multi-step planning. |
  | `modular-architecture-enforcer` | `.agent/skills/modular-architecture-enforcer/SKILL.md` | Adding a feature, refactoring or extracting a module — one responsibility per unit, explicit DTOs across boundaries, no hidden state or disk re-reads. |
  | `code-simplification` | `.agent/skills/code-simplification/SKILL.md` | Reviewing or refactoring toward the simplest solution that still meets the requirement ("simplify this", "reduce complexity", "remove the abstraction"). |
  | `interface-design-and-review` | `.agent/skills/interface-design-and-review/SKILL.md` | Designing or reviewing a UI surface ("review this screen", "this form feels cluttered", "fix this dropdown") — modal-vs-workspace, keyboard/focus, field honesty, token-only colour, then a four-check self-critique. |
  | `template-harvest` | `.agent/skills/template-harvest/SKILL.md` | Bringing work from a **finished or mature donor app** back into this template ("harvest this app into the template", "what should we lift from this project", "de-domain this module", "post-project wrap-up") — inventory and diff, Tier A hardening versus Tier B opt-in block versus leave behind, de-domaining and boundary check, then gates, residue scan, record and checkpoint. |
  | `technical-documentation` | `.agent/skills/technical-documentation/SKILL.md` | Writing, auditing or rewriting **human-facing documentation** — a README, a User Help page, a Technical page or a guide. The reader and the document type are named up front (confirmed with the user when unstated), every command and label is verified against the tree, and Google's Developer Documentation Style Guide is applied in severity order. Dormant for agent-only surfaces. |
- **Restriction 1 — Recognition is explicit, never assumed.** The activation table lives in
  `.cline/rules/agent-skills.md`, which is always in the agent's context, and the set is named in
  exactly **five** places: the skill folder, that table, this rule (the canonical statement), the
  condensed `Rule 10` in `.cline/rules/tauri-standards.md`, and the index in
  `.agent/skills/README.md`. Adding, renaming or removing a skill updates **all five** (plus the
  count here). A skill that is not in the table is not part of the workflow. `AGENTS.md` and the root
  `README.md` *point at* these surfaces rather than restating the set — a sixth list is a sixth thing
  to drift.
- **Restriction 2 — Read the body before producing the output it governs.** The frontmatter
  `description` answers "should this fire?"; the body answers "how". Where a body prescribes a
  shape — `setup-help`'s *Current step* / `----` / *Still remaining* block, `goal-loop`'s four-part
  contract, `decision-critic`'s log-entry form, `technical-documentation`'s `Documentation Audit:`
  block — that shape is followed literally.
  `references/` and `scripts/` load only when the body says so; never preloaded.
- **Restriction 3 — The format contract holds.** Frontmatter `name` is lowercase, hyphenated and
  **exactly matches the parent folder name** (a mismatch fails to load, silently). The
  `description` carries *what* + *when* + the phrases a user would actually say, and the whole
  value is single-quoted when it contains `: ` — an unquoted colon-space is a nested mapping to a
  strict YAML parser. No `<` or `>` in frontmatter (system-prompt injection). Relative
  forward-slash paths only. One concern per skill. No human-facing docs inside a skill folder.
- **Restriction 4 — Skills sequence work around the guardrails; they never override one.** A
  `goal-loop` stop condition is expressed as a real gate (`npx tsc --noEmit`, `npm run build`,
  `cargo check`, `npm run tauri build`), not as a feeling. `setup-help` persists multi-session
  setup state to `memory-bank/setup-state.md`, the same durable surface the memory-bank protocol
  already uses, and deletes it when the setup completes. `decision-critic` writes in the
  **existing** `memory-bank/decisionLog.md` shape (`## [YYYY-MM-DD] Title` + `- **Decision:**` /
  `- **Rationale:**`), never rewrites an older entry, and never records a verification it did not
  run (Rule 8).
- **Restriction 5 — No new dependency, no new capability, no script execution by default.** The
  skills are Markdown. Activating one adds no package, no capability scope and no build step, and
  nothing in `.agent/skills/` is bundled into `dist/` or the binary.
- **Restriction 6 — Adaptations are recorded, not smuggled.** A skill imported from an upstream
  repository is re-bound to this template's gates *in the file*, and any deliberate divergence
  from upstream (e.g. `goal-loop`'s stop conditions naming this repo's commands) is stated in the
  skill body and in `memory-bank/decisionLog.md`.
- **Why:** an unregistered skill is indistinguishable from no skill — the wording, the format and
  the trigger conditions all exist already, but nothing tells the agent to look. Making
  registration explicit also makes the set auditable: ten rows, ten folders, one table, and a
  reviewer can see in one place which procedures the agent will apply without being asked.
- **Enforcement / verification path:** the folder name matches the frontmatter `name` for each
  skill; every skill in `.agent/skills/` appears in the activation table and vice versa (a
  count-and-name cross-check, not a spot-check); `npx tsc --noEmit`, `npm run build` and
  `cargo check` are unaffected because nothing here is compiled. Never verify through an external
  browser (Rule 6).

## Rule 11: Relational Data & Migrations (Rust-Owned SQLite)
- **The Mandate:** This product keeps **two kinds of state, in two places, on purpose**: its
  **records in SQLite** (`<local app data>/<bundle identifier>/<app>.db`) and its **preferences in
  `settings.json`** (`<app data dir>`). The relational store is opened, migrated and queried **in
  Rust only**: the webview receives records over the guarded bridge — never SQL, never a statement,
  never a table name, never an absolute path. Two stores exist because the two kinds of state have
  different shapes, lifetimes and audiences; a feature that needs both asks each for its own half
  rather than inventing a third file.
- **Status — implemented.** `src-tauri/src/db.rs` owns the connection, `configure()`, the migration
  runner and the single `MIGRATIONS` registry; `src-tauri/migrations/V001__initial_schema.sql` is a
  **placeholder** (one generic example table — the runner creates the `schema_migrations` ledger
  itself); **V002 ships `custom_units`** (the opt-in converter's durable unit overlay, Rule 12),
  **V003 ships `vessel_info`** (the singleton vessel record the report header reads), **V004 ships
  `chart_archives`** (the installed-archive inventory and the single `is_active` flag — the exit
  for the sandbox's gate-scoped `active.json` pointer exception, which is migrated once and never
  written again) and **V005 ships `chart_catalog` / `chart_catalog_entries`** (the imported offer
  list); `rusqlite` with `bundled` is a dependency; `db::get_storage_info` is registered and
  reports measured paths, the schema version and the row count. Later migrations keep the same
  rule — **V017–V019 ship Route Check** (the snapshot, the stale flag, the category toggles) and
  **V020 ships `chart_archive_notes`**, the operator's sounding-datum note keyed by `archive_id`
  (empty by default, never pre-filled — the last tier of the datum resolution in
  `chart_store::resolved_info`: `archive` → `tile` → `inferred` → `manual` → `none`, with
  `datum_provenance` / `datum_conflict` / `datum_notice` carried into the chart fingerprint so a new
  neighbour or a changed note marks a stored chart screen stale). A fork replaces the placeholder in
  **V006**, never by editing V001–V005, and builds every real table to the contract below.
- **The store.** `tauri-plugin-sql` is deliberately **not** a dependency: its JS API
  (`Database.load("sqlite:…").execute(…)`) would put SQL in the webview, which is precisely the
  boundary Rules 1/2 exist to hold. `rusqlite` with the `bundled` feature (SQLite compiled from
  source, so a machine needs no system library and the binary ships no DLL) is used directly, behind
  one connection and a `Mutex`, with long work on `tauri::async_runtime::spawn_blocking`. The
  database and any file library beside it live under `app_local_data_dir()` — **local, never
  roaming**, because a WAL-mode file inside a synchronised profile is a corruption recipe — while
  the small, per-user `settings.json` stays in the roaming app-data directory.
- **The migration contract.** Versioned SQL lives in `src-tauri/migrations/` (`V<nnn>__*.sql`),
  **embedded with `include_str!`** so a packaged application applies its own schema with no external
  resource to lose, and listed in exactly one registry (`MIGRATIONS` in `src-tauri/src/db.rs`).
  Adding a migration is a **two-place change** (the file *and* the registry); the registry must be
  contiguous from 1; each migration runs in one `BEGIN IMMEDIATE`; `PRAGMA user_version` is the gate
  and `schema_migrations` the audit trail, written in the same transaction; a database written by a
  **newer** build is refused at startup. **V001 is frozen** — a change arrives as a new version,
  never as an edit to an old one. The template's V001 is a deliberate **placeholder** (the audit
  table plus one empty example) so the two-place pattern is demonstrated by a file a fork may
  delete; the template's own V002 then *uses* the pattern (`custom_units`, the converter's overlay)
  and V003 uses it again (`vessel_info`, one row), so a fork's first schema is V004 — never an edit
  to V001–V003.

- **Restriction 1 — connection configuration is code, and the tests use the same code.**
  `foreign_keys = ON`, `busy_timeout = 5 s`, `journal_mode = WAL`, `synchronous = NORMAL`, applied
  by one `configure()` function. `PRAGMA foreign_keys` is per connection, is not persisted, and is
  **a no-op inside a transaction**, so a migration file cannot provide it: if it is not set at open
  time, every `ON DELETE CASCADE` in the schema is decorative. `journal_mode` returns a row, so it
  is read with `query_row` — an update-style execution of a row-producing statement is an error.
- **Restriction 2 — time is `i64` epoch seconds across the boundary (Rule 3).** A timestamp column
  is `INTEGER` written with `unixepoch()`; a legacy `TIMESTAMP` TEXT column is projected with
  `COALESCE(CAST(strftime('%s', <column>) AS INTEGER), 0)`. A date string never crosses IPC and a
  NULL never becomes a fabricated zero.
- **Restriction 3 — paths are relative in the database and never absolute over the bridge.** A
  stored file reference is relative to its library root, `/`-separated; that root is resolved in
  Rust and never leaves the process; an "open it" command takes an **id**, and every resolve
  re-validates the stored value lexically (`file_ops::safe_relative_path`) *and* by canonical
  containment inside the root, so a hand-edited row cannot become "open any file on this machine".
- **Restriction 4 — every multi-step write is compensable.** Validate → copy into `.staging` outside
  the database lock → `BEGIN IMMEDIATE` → insert → atomic `fs::rename` → update the stored path →
  commit; a failure undoes every step that completed (rollback **and** file removal), abandoned
  staging files are swept at startup with each removal recorded, and every refusal names its reason.
  Either the row and the file agree, or neither exists.
- **Restriction 5 — a failed read is never rendered as a measured zero.** The `src/types.ts` mirrors
  (snake_case field for field, the Rust struct named in the doc comment) and the feature modules'
  bridges are the only route to this data, and a query that could not be answered returns *why*:
  "no records yet" and "the database could not be reached" are different sentences, and only one of
  them is safe to show a user.
- **Why:** these are records that must be joined, counted, audited and restored, that must stay
  correct when a laptop loses power mid-write, and that must be legible to whoever is asked to prove
  what the data said. A flat file — or SQL issued from the webview — buys nothing here and costs the
  two guarantees that matter: an enforced schema and a single writer.
- **Enforcement / verification path:** `cargo check` and `cargo test --lib` (the migration runner,
  idempotency, the newer-schema refusal, foreign-key enforcement and the epoch projection are all
  asserted against an in-memory database), `npx tsc --noEmit`, `npm run build`, then
  `npm run tauri:dev` — the log file must show the applied migration line, the database path and the
  schema version, and a second launch must apply nothing. Never verify through an external browser
  (Rule 6).

## Rule 12: Lazy Senior Dev — Reuse Before Write
- **The Mandate:** The best code is the code we never write. Solve the whole problem with the least
  new code — never with less correctness. Before a file, component, helper, type, command or script
  is added, **search this tree for the primitive that already does the job** and take the first
  option that fully works. Deletion beats addition, reuse beats reinvention, and the shortest working
  diff wins. Adapted from `DietrichGebert/ponytail` (`AGENTS.md`), re-bound to this repository's
  primitives, gates and memory-bank lessons.
- **Restriction 1 — Scope before code.** Read the task and the code it touches, then name every place
  the change must reach: callers, the `src/types.ts` mirror, a migration file **and** its
  `MIGRATIONS` registry entry, parity gates, tests and the rule surfaces that describe it. That list
  is the scope — and name what it could break for users: data it would destroy or expose, callers
  that stop working. Anything beyond it is a feature nobody asked for. Finish the whole list —
  laziness applies to the *solution*, never to the change.
- **Restriction 2 — The reuse ladder; take the first option that fully works.**
  1. **Does it need to exist?** Skip features, options and flexibility nobody asked for, and name
     what was skipped in one line. A vague request gets the smallest version that does the core job.
  2. **Already in this codebase?** Use it the way the surrounding code does: the
     `src/components/ui/` barrel and its `ui-*` primitives before any new control; `src/ipc.ts`,
     `src/fileOps.ts`, `src/logging.ts`, `src/diagnostics.ts`, `src/types.ts`; the existing Rust
     modules; the `scripts/` gates. Extend a primitive as a registered variant rather than forking a
     second copy — a copied derivation keeps the shape and drops the guard.
  3. **Platform or standard library?** Use it unless the project has its own — `WebviewWindow`,
     `inert`, `<progress>`, SQLite, `std`. A house component beats a native widget (Rule 7).
  4. **An installed dependency?** Use it. `package.json` / `Cargo.toml` is the default set; a new
     dependency is a recorded decision, not a reflex for a few lines.
  5. **One clear line** a reader understands at a glance.
  6. **Otherwise:** the minimum code that works.
- **Restriction 3 — Deletion beats addition; no speculative surface.** No abstraction, wrapper, type
  conversion, option, config flag, boilerplate or "for later" code nobody asked for. Keep values in
  the form the boundary already gives them (Rule 3: `i64` epoch seconds; Rule 11: records, never
  SQL). Keep the existing layers and conventions; when a change replaces a path, remove the old one
  in the same diff. Comment only the *why* the code cannot show — an invariant, a trap, a measured
  constraint — never what the next line does, and as short as the reason allows.
- **Restriction 4 — Fix the root cause once, in shared code.** A bug fix greps every caller of the
  function it touches before editing, then repairs the one shared implementation rather than each
  symptom. Code moved or merged keeps its validation and error handling verbatim. Between two options
  of equal size, take the one correct on edge cases. Never "reuse" by copying: one module owns the
  derivation and the callers receive the answer, so a bypass is impossible by signature.
- **Restriction 5 — Lazy code without its check is unfinished.** New non-trivial logic — a branch, a
  loop, a parser, a permission or security decision, a validator, a whole script or command — leaves
  one small test or an assert-based self-check (`cargo test --lib`, or the gate that owns the
  behaviour). Trivial changes need none. This crate now carries 65 Rust tests, so "it is covered" is
  a claim the gate can check: run it rather than asserting it. Report only gates actually run
  (Rule 8).
- **Restriction 6 — Never cut, and never defer.** Trust-boundary validation (Rust path composition,
  SQL binding, import validation), error handling that prevents data loss (compensable writes,
  rollback plus file cleanup), security (capability scopes, no secret in a log, relative paths),
  accessibility (native semantics, accessible names, focus, reduced motion), honest failure reasons —
  never a fabricated zero — the native-runtime verification Rule 6 requires, and anything the user
  asked for. An IPC DTO, a Rust struct or the `src/types.ts` mirror is a required contract at a trust
  boundary, not "boilerplate" this rule can remove. A deliberate shortcut keeps its limit visible in
  one comment: `// shortcut: <the limit>, <when to upgrade>`.
- **Restriction 7 — Say what you skipped.** End every non-trivial reply with one or two lines: what
  was skipped or not checked, and the risk the user must know. An unstated omission is a failed
  handover, and this is the line that keeps "lazy" from meaning "quietly incomplete".
- **Why:** every added line is a future reader, a future test and a future defect surface, and a
  copied helper silently loses the guard it was copied from. The cheapest correct change is easier to
  audit, easier to restore and less likely to misreport the data. The rule removes *speculative*
  code, never correctness.
- **Relationship to the skills (Rule 10):** this rule fires at the "before you write" moment;
  `code-simplification` fires when reviewing or refactoring; `modular-architecture-enforcer` governs
  where the surviving code lives; `anti-thrashing-guardrail` governs when. None overrides a numbered
  rule, and none is an excuse to leave a required branch unfinished.
- **Enforcement / verification path:** search before creating (`git grep` / the agent's code search
  by behaviour, not only by name); then `npx tsc --noEmit`, `npm run build`, `cargo check` (plus
  `cargo test --lib` for non-trivial logic), and the full Rule 6 native confirmation
  (`npm run tauri:dev`) for behaviour that ships. Never verify through an external browser (Rule 6).

