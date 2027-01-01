# Rule: Unified UI Component Standard (Watermelon UI)

## The Mandate
Every pixel of this product comes from **one curated component set and one token sheet**. All UI
controls — inputs, buttons, toggles, radios, modals, cards, badges, toasts and navigation
elements — are built from the **Watermelon UI** components in `src/components/ui/` (imported
through the barrel `src/components/ui/index.ts`) or styled **strictly** with the centralized CSS
design tokens in `src/styles/theme.css`. A view that invents its own control is a defect, even
when it looks right.

## 1. Curated Component Library Only
- Import from the barrel: `import { Button, Card, Toggle } from "./components/ui";`
- Do not hand-roll a styled `<button>`, `<input>`, `<select>`, dialog, banner, badge or card in a
  view. If a control genuinely does not exist, **add a variant to the component set first**, then
  use it — never fork the styling into the view.
- Views may add **layout-only** classes from `src/App.css` (`app__*`, `workspace`, `hero__*`,
  `settings-window__*`, `settings-modal__*`, `about__*`, `crash-screen__*`, `splash__*`,
  `chart-view__*` (the Tile Manager chart surface: the full-bleed map frame, the absolute map
  canvas and the overlay notice stack — the facts bar and note are retired), `chart-hud*` (the
  floating cursor capsule), `chart-scale*` (the frameless adaptive nautical ruler),
  `chart-zoom*` (the bottom-right `+` / `−` zoom buttons: a `Button` radius `full` cluster styled
  from the `--chart-*` chrome tokens, with the `chart-zoom--transparent` no-plate modifier),
  `chart-catalog__*` (the chart catalog dialog's head, filters, selection row, entry list, the
  `chart-catalog__dropzone` target shared with the pipeline's specialty panel — dashed
  `--border-strong` rim over the `--surface-dropzone` callout tint (`--surface-dropzone-active`
  under `--active` while an OS drag hovers it, beside the accent rim and halo) — and the
  `chart-catalog__installed` scan cue — bold accent text for an installed chart, a plain-text fact,
  not a `Badge`) and
  `chart-conversion__*` (the ENC conversion dialog's rolling monospace log well),
  `report-*` (the Route Report print preview: the sheet, its pages, the waypoint table, the fitted
  track overview, the reserved voyage-notes slot and the `.report-print-portal` body-level print
  clone — paper and ink are the `--print-*` tokens, declared once in `:root`, never remapped; the
  `@page` named sheets and the `@media print` block that hides `#root` and shows the portal live in
  the same section of `App.css`),
  and — for the opt-in surfaces in §4d —
  `app-shell__*`, `nav-rail__*`, `context-drawer__*` (incl. the `--left` / `--overlay` / width
  variants), `context-grip*`, `setup-drawer__*`, `avatar__*`). Those classes
  carry flex/grid geometry and reference tokens; they carry no visual identity of their own.

## 2. No Ad-Hoc Styling
Forbidden, without exception:
- Random inline `style` attributes on React elements. The only sanctioned inline styles are the
  two documented literals in `src/main.tsx` (the appended fault overlay and the missing-`#root`
  fallback) — they must render when the stylesheet itself failed to load.
- Unapproved external component libraries or CSS frameworks (Tailwind, MUI, Bootstrap, Chakra…).
  This project has **no** CSS dependency beyond its own two sheets.
- Conflicting colour palettes: default neon greens, unapproved bright primaries, or any hex
  literal outside `--surface-*`, `--border*`, `--text*`, `--accent*`, `--danger*`, `--warning*`,
  `--success*`.
- Mismatched radii. `--radius-sm` (6px), `--radius-md` (8px, "rounded-md"), `--radius-lg` (12px,
  "rounded-lg") and `--radius-full` are the complete set.
- Bespoke shadows, spacing values or font sizes. Use `--shadow-*`, `--space-*` and the
  `--text-*` / `--weight-*` scale.

## 3. Consistency First (the maritime design DNA)
| Slot | Token | Value |
| --- | --- | --- |
| Background canvas | `--surface-canvas` | `#0f172a` |
| Card / panel surface | `--surface-card` | `#1e293b` |
| Inset wells (inputs, switches, code) | `--surface-sunken` | `#0b1220` |
| Raised surfaces (secondary buttons, chips) | `--surface-raised` | `#273549` |
| Borders | `--border` / `--border-strong` / `--border-subtle` | `#334155` / `#475569` / 65 % alpha |
| Operational blue (fill, selected, focus) | `--accent` | `#0284c7` |
| Operational blue (accent text on dark) | `--accent-bright` | `#38bdf8` |
| Ink on an accent fill | `--accent-ink` | `#04121f` |
| Success / "ok" | `--success` | `#2dd4bf` (seafoam teal — **never** a neon green) |
| Danger / warning | `--danger` / `--warning` | `#f87171` / `#fbbf24` |
| Selected submenu tab fill (§8) | `--tab-active-bg` | `#0e8177` (teal — white copy 4.75:1; tile 3.08:1 on the dark card, 4.75:1 on the light) |
| Ink on a selected submenu tab | `--tab-active-fg` | `#ffffff` |
| Unselected submenu tab rim | `--tab-border` | `#62768c` on dark, `#7b8ca1` on light (3.13:1 / 3.44:1 on the card) — also the unselected **segment** rim |
| Selected segment fill (§8) | `--segment-active-bg` | `#c94f08` (orange — white copy 4.56:1; fill 3.21:1 on the dark card, 4.56:1 on the light) |
| Ink on a selected segment | `--segment-active-fg` | `#ffffff` |
| Theme preview faces (§8) | `--scheme-<tone>-surface` / `-rim` / `-ink` / `-active-bg` / `-active-fg` / `-halo` / `-glow` | one face per S-52 palette (`day` / `dusk` / `night`): the face, unselected rim, unselected ink, selected fill + bold ink, the hover ring (`-halo`) and its soft glow (`-glow`, rgba); the rims, halos and glows are remapped per UI theme so each outline (≥ 3:1 on the drawer card) and each hover ring (≥ 3:1 on the card, and ≥ 3:1 on the dark Dusk / Night faces) keeps its edge.  `--scheme-day-rim` is always that theme's `--tab-border` and the Day face is a quiet light `#dbe4ee` (a **special case**: theme-switching previews only show their settled frame inside their own theme — §8) |

- Rounded-rectangle containers only: cards, modals and windows use `--radius-lg`, controls use
  `--radius-md`, micro-elements use `--radius-sm`.
- Typography stays on the shared scale (`--text-xs` … `--text-hero`, `--font-sans`,
  `--font-mono`) with weights from `--weight-medium` / `--weight-semibold` / `--weight-bold`.
- The light theme (`[data-theme="light"]`) is a **remap of the same token names**. It is never a
  second palette, and no component may branch on the theme.


## 4. Approved Inventory
| Component | File | Variants / props worth knowing | Use it for |
| --- | --- | --- | --- |
| `Button` | `Button.tsx` | `primary` / `secondary` / `ghost` / `icon`; `size` sm·md·lg; `radius` md·lg·full (`--radius-full`: pill/circle); `align`; `block`; `active`; `ui-btn__glyph` = centred glyph | every clickable action, rail entry, header glyph, round map control |
| `Input` | `Input.tsx` | `label` / `hint` / `invalid` / `inputSize` / `mono` | single-line text entry |
| `Switch` (+ `SwitchControl`) | `Switch.tsx` | `checked` / `onChange` / `disabled` / `ariaLabel` / `onIcon` / `offIcon` | the standalone switch ("Switch 10": gradient track, glyph thumb) |
| `Toggle` (+ `ToggleList`) | `Toggle.tsx` | `title` / **`state`** (the value in effect beside the title — `Distance (km)` — accent text while the switch is on, muted while it is off: `ui-toggle__state`) / `description` / `checked` / `disabled` / **`info`** (a sibling slot beside the label for a `Popover` trigger — compact rows); list `label` | preference rows ("Switch 12": copy left, switch right) and their stacked group; a drawer row puts its explanation in `info` (`SetupInfoPopover`) instead of an inline `description`, and a named two-state preference puts its active value in `state` |
| `RadioGroup` | `Radio.tsx` | `label` / `value` / `options` / `disabled`; **`variant`** `dot` (default: radio circle, sunken pill strip) · `segment` (equal-width **segmented buttons**, no radio circle — `--tab-border` rim, raised hover, orange `--segment-active-bg` selected tile); **`caption`** (the visible row header a segmented choice needs) / **`help`** (the `ⓘ` disclosure at the caption row's end) | 2–4 option single choice — a 3+ option control in the drawer is the `segment` shape (or a `Combobox` select when the vocabulary is a list) |
| `Textarea` | `Textarea.tsx` | `label` / `hint` / `help` / `invalid` / `mono` / native `rows` | multi-line entry — it composes the same `ui-input` shell and `FieldHeader` as `Input`, so a pasted block and a single-line value cannot become two visual languages |
| `Slider` | `Slider.tsx` | `label` / `value` / `min` / `max` / `step` / `onChange` / `formatValue` / `hint` / `disabled` | a bounded numeric value — a native `<input type="range">` with a fixed `tabular-nums` readout and `aria-valuetext`; the caller owns the floor (currently the chart brightness dimmer, 35–100%) |
| `Checkbox` | `Checkbox.tsx` | `checked` / `onChange` / `label` / `hint` / `disabled` / `ariaLabel`; `boxed` (a rounded-rectangle tile whose checked state takes the accent fill + accent border a `Radio` option uses) | a boolean **form field** among others — a preference that changes what the application does is a `Toggle` row instead |
| `Combobox` | `Combobox.tsx` | `label` / `hint` / `help` / `value` / `onValueChange` / `options` / `onSelect` / `selectedValue` / `invalid` / `emptyMessage` | type-ahead picker: a text field that filters a list as you type **and** behaves like a `select` (Arrow/Home/End/Enter/Escape, `aria-activedescendant`) |
| `Popover` | `Popover.tsx` | `trigger` / `title` / `align` / `triggerLabel` / `icon` / `triggerMode` (`"click"` · `"hover"`) / `triggerVariant` (`"plain"` or a `Button` variant) / `open` + `onOpenChange` (controlled, so a **menu** can dismiss itself when an entry is chosen — the click is inside the anchor, so the outside-press listener cannot) | an anchored disclosure — a definition, a unit explanation, a help note, the Route Details `☰` route menu — rendered in the React tree (no portal) |
| `Progress` | `Progress.tsx` | `value` / `max` / `label` / `variant` accent·success·warning | a completion meter — a native `<progress>`, so the bar width is the platform's job (no inline `style`) and `progressbar` semantics come free |
| `Spinner` | `Spinner.tsx` | `label` / `size` sm·md | an **indeterminate** activity mark — the counterpart to `Progress` for work with no honest percentage. `Progress` must never be given a fabricated value (Rule 8) |
| `Card` (+ `CardHeader`, `CardBody`, `CardFooter`) | `Card.tsx` | `variant` surface·sunken·raised·plain·danger; `padding` none·sm·md·lg; `as`; header `headingLevel` / `titleClassName` / `icon` / `actions` | every container surface, including the crash card |
| `Badge` | `Badge.tsx` | `variant` neutral·info·success·warning·danger; `pill`; `uppercase` | actionable states, faults and warnings only — never read-only telemetry (§7) |
| `Modal` | `Modal.tsx` | `open` / `title` / `footer` / `size` / `dismissible` / `draggable` (header-drag, viewport-clamped) | in-window confirmations and draggable property sheets |
| `Toast` (+ `ToastRegion`, `useToasts`) | `Toast.tsx` | `variant` info·success·warning·danger; `title`; `onDismiss`; region `position` | persistent notices (inline) **and** transient acknowledgements (fixed region) |
| `ContextMenu*` (the generic right-click menu) | `contextMenu/` (`ContextMenuProvider`, `useContextMenu`, `ContextMenuSurface`, `createContextMenuRegistry`, `standardEditGroup`, `propertiesItem`) | tables of `ContextMenuItem` (`id` / `label` / `icon` / `shortcut` / `group` / `priority` / `when` / `disabled` / `disabledReason` / `tone` / `execute` / `submenu`); `register` / `unregister` / `resolve`; viewport flip/shift clamping; `role="menu"` + `aria-activedescendant`; one submenu level | the spatial right-click surface (§8 surface 3): the chart canvas commands and the `Properties` home — never hand-rolled in a view |
| `cx` | `cx.ts` | `cx("ui-card", cond && "ui-card--raised")` | class joins inside components only |

Layout/typography primitives available to views (all token-driven, `ui.css`): `ui-stack`,
`ui-cluster`, `ui-fill`, `ui-scroll`, `ui-field`, `ui-label`, `ui-hint`, `ui-mono`, `ui-defrow`,
`ui-section-title` (+ `--hero`), `ui-section-sub`, `ui-text--danger`, `ui-notice-stack`
(+ `--page`), `ui-toggle-list` (the framed switch-group surface).

**The context menu is a template layer with an app adapter.** `src/components/ui/contextMenu/` is
app-agnostic: the pure `registry` (`register` / `unregister` / `resolve`, the baseline `edit` table
and the reserved `inspect` group), `geometry` (`placeContextMenu` — flip / shift / clamp),
`keyboard` (`resolveMenuKey` — arrows skip disabled and wrap, Home/End, Enter/Space, one submenu
level on ArrowRight/ArrowLeft, Escape/Tab close), `editTarget` / `editActions` (the baseline Edit
contract) and the DOM layer (`ContextMenuProvider` host + `ContextMenuSurface` renderer).  The
**provider registers the standard Edit table** (Cut / Copy / Paste / Delete: `when === false` hides
a row, `disabled` explains it) and by default **defers editable targets to the WebView's native
menu** (`nativeOnEditable` — the only path that guarantees paste, IME and undo in WebView2), so the
custom menu owns the surfaces the native menu cannot serve; a right-click that resolves to no rows
never calls `preventDefault`.  An adapter supplies `contextFor(event)` and its tables (RoutePro:
`src/contextMenu/*` + `src/chartContextMenu.ts`; the chart opens the same shared menu from
MapLibre's `contextmenu` event, its frame marked `data-context-menu-owner` so the document host
does not double-open).  `npm run check:menu` enforces the unit matrix, the core's isolation from app
imports/identifiers, the ARIA/wiring needles, token-only CSS and the measured contrast in both
theme blocks.

**Switch treatments — one control, two shapes.** `SwitchControl` owns the markup (hidden
`role="switch"` checkbox + track + thumb) and `.ui-switch__*` owns the styling, so the switch
cannot drift between the two presentations:

- **"Switch 10" — standalone** (`Switch`): its own `<label>`, accent-gradient track when on, a
  glide-animated thumb carrying two crossfading state glyphs (`onIcon` / `offIcon`), plus the
  accent halo. Used beside a heading or value readout — currently unmounted (the chart scheme is
  chosen with the drawer's theme selector preview buttons, §8, and the zoom-buttons switch is a
  `Toggle` row).
- **"Switch 12" — stacked list** (`Toggle` inside `ToggleList`): compact rows, copy on the left
  and the switch on the right, hairline separators between rows, whole-row hover and a single
  framed group surface. Used for multi-item configuration (Alerts, Tray & Startup).

A caller that already owns a labelling element must compose `SwitchControl`, never `Switch` —
nesting a `<label>` inside another `<label>` is invalid HTML and would make the accessible name
ambiguous.

**Currently unmounted in this template:** `Switch` (the standalone shape — the chart scheme is the
drawer's theme selector preview buttons and the zoom-buttons switch is a `Toggle` row) and
`Progress` (no mounted surface asks for it yet — it ships
typed, exported, styled and documented). `Textarea` left this list when Settings →
Vessel gave it its first mount (the record's notes field), `Slider` was mounted from the start by the
Display section of `SetupDrawer` (the brightness dimmer), `Modal` / `Checkbox` / `Combobox` /
`Spinner` left it when the **chart catalog dialog** (`ChartCatalogModal`, Phase 13B) mounted them
(and `SpecialtyIngestPanel`, mounted inside that dialog's pipeline, mounts `Combobox`, `Spinner` and
`Toast` for the BOEM / USACE overlay ingest — `ui-*` layout classes only, no new CSS class, no inline
style). The catalog modal's compact **Specialty overlay archives (BOEM / USACE)** drop zone is the
entry point: it opens the pipeline dialog in specialty mode with the dropped/picked path (the
Download → Convert → Install stages idle), and both drop zones share `src/fileDrop.ts`
(`useFileDropZone` — the rect-gated `safeDragDrop` hook),
and `Popover` left it when the setup drawer's compact toggle rows gave it its first mount
(`SetupInfoPopover`, the `ⓘ` beside a row's title — Phase D Slice C).

**`RadioGroup` — one control, two shapes.** The native radio input (visually hidden, still
focusable, so arrow-key traversal and form semantics come for free) is the semantics in both:
`dot` (the default — its radio circle beside each label on a sunken pill strip) is mounted by the
chart catalog dialog's install-status filter; `segment` (equal-width segmented buttons, no radio
circle — §8) is mounted by the drawer's Display tab for the S-52 display category.  The chart
scheme is deliberately **not** a `RadioGroup`: Day / Dusk / Night are the drawer's theme selector
preview buttons (§8), whose faces are scheme knowledge and therefore live in the drawer and
`App.css`, not in the component sheet.
Unmounted is not "provisional": the same commit that gives one a mount moves
its row into the table above and removes it from this sentence.

## 4b. Vocabulary that is internal, or deliberately absent

| Item | Why |
| --- | --- |
| `FieldHeader` *(internal)* | the shared label/help row `Input`, `Textarea` and `Combobox` all render — deliberately **not** in the barrel, because Rule 7's inventory is what *views* build from |
| `TreeSelect` / a tree data layer *(absent)* | a hierarchical picker needs icon glyphs, and adding an icon library for two chevrons is a dependency this template does not carry; a nested choice is a sequence of `Combobox` fields until the set grows one deliberately |
| domain chip variants *(absent)* | the repository this template was ported from carried hazard-class badge variants against a domain token family. A template shipping colours for a domain nobody has is dead weight — a fork adds a variant **and** the token pairs it reads (§5) |

## 4c. Settings panes, not a modal

Settings is a genuine native window (Rule 6), so a settings surface is a **pane inside that window**,
never a `Modal`. The structure is **implemented** — one concern per file behind a barrel:

- one pane file per concern (`components/settings/AppearancePane.tsx`, `…/AboutPane.tsx`, …), each
  taking one shared props contract (`PaneProps` in `./parts`);
- the **tab vocabulary in one place** (`components/settings/tabs.ts`), because the rail, the
  deep-link validator on the Rust side and the window's routing cannot be allowed to disagree —
  `npm run check:settings` (`scripts/check-settings-parity.mjs`) reads all four and fails the build;
- shared presentational parts (`PaneHead`, `DefRow`) instead of each pane restating a heading and a
  label/value row;
- **app-level preferences only.**  The window carries alerts, the vessel record and tray & startup.
  Every chart-operational control — the Day / Dusk / Night scheme, brightness, display category,
  zoom buttons, the archive and catalog actions, the catalog staleness threshold, automatic ENC
  conversion, the S-52 feature toggles and the units — lives in the chart's **setup drawer**, the
  single source of truth.  `AppearancePane` therefore has no `onChange`: it states the derived
  theme (`DefRow`, never a `Badge` — §7) and points at the drawer's Display / Charts / Units
  sections, and `check:telemetry` + `check:catalog` fail the build if a chart control reappears
  there;
- a pane never grows a form *and* a table *and* a manager: that is two panes, or a modal opened from
  the pane.

A monolithic settings modal is the shape this replaces: it made every concern share one file, one
state object and one scroll surface. `src/components/SettingsModal.tsx` is **gone** — reintroducing
it would put five concerns back in one component and fail the parity gate's routing check.

## 4d. Opt-in surfaces (mounted by nobody)

The surfaces below ship **unmounted** — with two exceptions: `SetupDrawer` is mounted by the chart
surface (`ChartView`), and `ChartCatalogModal` is opened from the Charts → Catalog & Overlays tab of that drawer.
The dashboard's default startup therefore still stays the chart over the map with no rail and no
panel. They exist because the shape is where the defects live, and re-deriving it per
fork is how two shells end up disagreeing. They live in `src/components/`
(**not** the `ui/` barrel — a shell is a layout, not a primitive), compose the approved set, and are
styled from the `App.css` classes named in §1.

| Skeleton | File | What it is | Handed its data by |
| --- | --- | --- | --- |
| `AppShell` | `AppShell.tsx` | the three-slot flex row (`rail` / `main` / `aside`), and the `position: relative` the drawer's edge grip anchors to | the view |
| `NavRail` | `NavRail.tsx` | collapsible sidebar: 56 px icon column, expansion as an **overlay** that never reflows the canvas, `aria-current` for the active location, collapse-on-select | `entries` / `secondary` / `footer` (`ReactNode`) |
| `ContextDrawer` | `ContextDrawer.tsx` | slide-over panel: `side` (`left` / `right`), `placement` (`flow` — in flow at width 0, the main column gives the width up — or `overlay` floating inside the positioned parent), `width` (`panel` 420/720 · `rail` 56 · `rail-expanded` 224 · `section` 320), `visibility: hidden` while closed, the edge grip as a **sibling**, optional back chevron, custom `header`, maximise/restore | `open` + `onOpenChange` + `title` + a `ReactNode` body (+ `side` / `placement` / `width` / `header` / `onBack`) |
| `SetupDrawer` | `SetupDrawer.tsx` | **mounted on the chart surface** (`ChartView`, inside `.chart-view__map-frame`, a sibling of the MapLibre container): the left floating setup drawer — 3-state `closed → rail (icons \| expanded) → module` with `returnRailMode`, a pointer-captured left-edge handle (8 px drag threshold so clicks stay crisp; while the drawer is **open** the handle docks to the panel's outer edge — `.setup-drawer__handle--w-rail` / `-rail-expanded` / `-section` mirror the three open widths and `left` shares the panel's transition — so the 72 px tab never sits over the body's label column, while a click and a left drag keep working exactly as they do closed), `Esc` ladder `module → rail → closed`, focus restoration, **five top-level modules** — `Charts` (default), `Voyage Planning`, `Hydro & Met`, `Vessel & Resources`, `Help & Support` — where `Charts` opens **four simulated tabs** (sub-tab cap 4–5: a further concern joins a tab behind a hairline `setup-drawer__divider` before another tab is added; a real `role="tablist"` with roving tabindex and `ArrowLeft` / `ArrowRight` / `Home` / `End`; the selected tile is the teal `--tab-active-bg` fill with `--tab-active-fg` white copy driven by `aria-selected` (no `active` prop), unselected tiles keep the `--tab-border` rim with a raised hover): **Display** (`SetupDisplaySection.tsx`: brightness `Slider` with a 35% floor, Night no-op note and the `Alt+Shift+B` bailout shortcut; the S-52 **display category** Base / Standard / Other as a **segmented-button** row (`RadioGroup variant="segment"`, Base always drawn, explanation behind `ⓘ`); the map-chrome **zoom-buttons switch** (`chart_zoom_controls`, moved here from the Settings window)) — with the drawer's **theme selector preview buttons** (Day / Dusk / Night) mounted by `SetupDrawer` directly below the four-tab strip, behind a hairline and light padding, so the scheme (which also sets the UI theme) stays visible whichever tab is open, **Depths & Bathymetry** (`SetupDepthsSection.tsx`: a state-titled **depth shading** `Toggle` — `Depth shading (4 shades)` — and the three **contour thresholds** shallow / safety / deep in metres as numeric drafts that commit on blur or Enter, explanations in each field's `help` disclosure — the sounding **unit** lives in the Units surface, not here), **Features & Symbols** — `SetupTextSymbolsSection.tsx` (the four **text groups** — important labels, feature and aid names, light descriptions, other text — and the state-titled **Boundary style** / **Point symbol style** `Toggle` rows, never radios, the latter a documented no-op) above `SetupChartFeaturesSection.tsx`: the **Highlight safety fairways** `Toggle`; **Show maritime boundaries** and **Show restricted areas**; **Show cautionary notes**, **Show seabed features** and **Show data accuracy notes**; the independent **Show cables** / **Show pipelines** switches and **Allow utilities in Display Base**; **Full light-sector lines** — five labelled `ToggleList` groups, with a hint that the switches gate geometry only while `mud` / `sand` / `clay` labels stay under `text_other`), **Catalog & Overlays** (`SetupChartsSection.tsx`: the archive actions first — `Chart catalog…`, `Install chart archive file…`, `Return to chart` — then the active chart with its full record (incl. the inventory `Kind`) behind the row's `ⓘ` disclosure, the coverage sentence, the scale lock, the **catalog staleness** threshold (`chart_stale_after_days`, a numeric draft that commits on blur or Enter) and the automatic **ENC conversion** switch (`chart_conversion_auto`) — both moved here from the Settings window — and the **Overlays** group — one compact row per specialty-overlay adapter (`chartOverlays.ts`: BOEM lease blocks, USACE survey), a disabled `… — not installed` row until an archive of its kind is installed, otherwise a `Show …` visibility switch), **Vessel & Resources** → a two-view strip (`Vessel` | `Units`, the same tab pattern): **Vessel** (`SetupVesselSection.tsx`: the vessel record — SQLite V003 + V010 — on three sub-pages selected by a top row of navigation buttons in the Charts tabs' `.setup-drawer__tab` pattern **at the child level** — `.setup-drawer__subtabs` sets the strip off from the module's own `Vessel` | `Units` strip with a `--border-subtle` hairline and light padding, and the selected child is the **recessed** `--surface-sunken` tile in the tab rim with `--accent-bright` semibold copy and a 2 px bottom accent (never the parent's teal fill; `aria-selected` drives both), with the unsaved draft kept in the `VesselProvider` so a `Vessel` ↔ `Units` switch keeps it and a **Discard** action resets it), every field a 1/3–2/3 `.setup-drawer__field` row with its explanation behind the row's `ⓘ`: **Identity & Compliance** (vessel name, IMO number, MMSI, call sign, flag, port of registry, owner / operator, vessel type, GT, NT, GRT, DWT, notes), **Dimensions & Clearance** (LOA, LBP, breadth, deep draft, height — air draft is derived (`height − lightest draft`) and the volatile fore / aft / mean / lightest drafts are voyage-plan values), **Propulsion & Hydrostatics** (main engine, fuel grade, generators, daily generator consumption, activity mode, block coefficient and its reference draft; ME fuel-burn tables and Excel hydrostatic-table ingestion are deferred and named as such) — read and saved through the `VesselProvider` the drawer mounts around the module; the Settings window's Vessel pane is a read-only summary pointing here) and **Units** (`SetupUnitsSection.tsx`: **the single Units surface** — the four active chart units first (`Distance`, `Depth & soundings`, `Speed` as compact `Toggle` rows titled with the setting and the **value in effect** in the `state` slot — `Distance (nm)` / `Distance (km)`, `Depth & soundings (m)` / `(ft)`, `Speed (kt)` / `(km/h)` — and `Round soundings` as a plain `Toggle`), then the eleven **saved-for-future-readouts** preferences as interactive controls under that heading — nine `Toggle` rows titled `<Setting> (<active value>)`: `units_height` (`Height (m)` / `Height (ft)`), `units_temperature` (`Temperature (°C)` / `(°F)`), `units_pressure` (`Pressure (hPa)` / `(inHg)`), `units_fuel` (`Fuel volume (L)` / `(gal)`), `date_format` (`Date format (ISO)` / `(US)`), `time_format` (`Time format (24h)` / `(AM/PM)`), `time_zone` (`Time zone (Local)` / `(UTC)`), `bearing_mode` (`Bearings (True)` / `(Magnetic)`), `sailing_calc` (`Sailing (Rhumb line)` / `(Great circle)`) — each with both options in the `ⓘ` popover, and `units_wind_speed` / `position_format` as `Combobox` selects — with one note stating they are saved in settings and nothing consumes them yet (the unit-list explanation — value in parentheses, the depth unit's chart-label conversion, the Settings-window pointer — is the group label's `ⓘ` disclosure, not a paragraph); **control shape: two options → `Toggle`, three or more → `Combobox`** — no radio row), **Hydro & Met** → Tides & Currents (`SetupTidesCurrentsSection.tsx`: an **honest stub** — the persisted `show_tide_stations` / `show_current_stations` switches and the `tide_current_source` row, with "no tide or current data source is configured" copy; no feed is wired so nothing is drawn) and **Help & Support** → Workspace (`SetupWorkspaceSection.tsx`: the Settings / Vessel / Support / About / Documentation shortcuts the retired top header bar used to hold), with **Voyage Planning** → `SetupPlaceholderSection` (an honest "Not built yet" placeholder) and the Settings window's Vessel pane a read-only summary that points at the drawer's Vessel view. A WRT Settings stub was trimmed in Phase 12. **Compact rows:** a drawer `Toggle` carries its title only, and the verbose class-list copy sits in a `ⓘ` `Popover` (`SetupInfoPopover`, `triggerMode="hover"` — opens on hover *or* keyboard focus, Escape closes and returns focus) handed to `Toggle`'s `info` slot, which renders it as a **sibling** of the row's `<label>` (a button nested in a label would be activated together with the switch); `check:telemetry` fails a drawer section that keeps an inline `description` on a toggle | `display` + `onDisplayChange` + `stylePreset` / `onStylePresetChange` (`ChartPreset`: display category, depth shading, contour thresholds, sounding unit/rounding and the mariner toggles — owned by `App.tsx`, derived from the persisted settings record) + `units` (`SetupUnits`: the four active unit preferences, the eleven reserved placeholders and their change handlers) + `tides` (`SetupTidesCurrents`: the two stub switches, the persisted source and their two change handlers) + `chart` (`SetupChartArchive`: active archive, active kind, reason, coverage, busy, `onInstall`, `onOpenCatalog`, `onReturnToChart`, the scale lock, the catalog staleness threshold and the automatic-conversion switch with their writers, the resolved `overlays` and `onOverlayVisibilityChange`) + `workspace` (`SetupWorkspaceActions`: `onOpenSettings`, `onOpenDocs`) + `zoomControls` / `onZoomControlsChange` (the Display section's map-chrome switch) — `ChartDisplay` is owned by `App.tsx` (persisted in `AppSettings`, deriving the UI theme), the archive state stays owned by `ChartView` |
| `ChartCatalogModal` | `ChartCatalogModal.tsx` | **mounted by `ChartView`** (a `Modal size="lg"` opened from the Charts → Catalog & Overlays tab, backdrop z-index 8000 above the drawer's 500): catalog-first chart management v1 — manifest import, region / scale band / install status / current-map-view / stale-only filters, multi-select with "Select all shown", an explicit **Review selection** dry-run summary (count, approximate size with unknown counts, overwrites, already installed, blocked) and the installed-archives list with `Use`; facts are plain text, `Badge` only for `Stale` / `Update available` / `Not installable`, `Spinner` for in-flight work (never `Progress`), and no timer — nothing refreshes in the background | `open` + `onClose` + `staleAfterDays` + `installed` + `captureViewBounds`; the catalog itself is read/written through `src/chart.ts` |
| `FormModal` | `FormModal.tsx` | the create/edit dialog shape: a real `<form>`, ghost-Cancel / primary-Submit footer, `busy`, **one** danger `Toast`, and it stays open on refusal | `onSubmit` + `busy` + `failure` |
| `AuthForm` | `AuthForm.tsx` | identifier + secret, one primary action, the secret cleared on submit whichever way the attempt went | `onSubmit` — verification stays behind the bridge |
| `ProfileAvatar` | `ProfileAvatar.tsx` | the initials-or-picture disc (`contain`, never `cover`) | `avatar` + `fallbackName` |
| `ProfileMenu` | `ProfileMenu.tsx` | the account menu: avatar trigger, `Popover` panel, the caller's action list | `name` / `detail` / `actions` |
| `UnitConverterModal` | `UnitConverterModal.tsx` | the converter over the Rust catalogue: dimension filter, value + from/swap/to, a Rust-formatted result with **Copy result** feedback, the SG → PPG/API density bridge, and an inline disclosure for registering a custom unit (never a nested modal) | `open` + `onClose` — every value comes from `src/units.ts` |
| `SplashScreen` | `SplashScreen.tsx` | the start-up gate: `APP_INFO` title + version, the vessel headline when a record exists, a status line, a **measured** `Progress` or an indeterminate `Spinner`, and one `onReady` action (a splash with no way out is a trap, so the callback is required) | `onReady` + `vessel` + `status` / `progress` — nothing is timed or guessed |
| `ProfileLoginModal` | `ProfileLoginModal.tsx` | the session dialog: `AuthForm` while signed out, the signed-in `ProfileMenu` chip plus a display-name field, and **no** role, roster or policy of its own | `session` + `onLogin` / `onLogout` / `onUpdateProfile` — verification and storage stay behind the bridge |

The whole change a fork makes to its dashboard:

```tsx
<div className="app">
  <AppShell
    rail={<NavRail entries={…} />}
    aside={
      <ContextDrawer open={open} onOpenChange={setOpen} title="Details">
        …
      </ContextDrawer>
    }
  >
    <div className="workspace">…</div>
  </AppShell>
  <AppStatusBar />
</div>
```

And the converter, which is opened from wherever the view offers the action rather than wrapping
the canvas:

```tsx
const [converterOpen, setConverterOpen] = useState(false);

<Button
  variant="icon"
  aria-label="Open the unit converter"
  title="Unit converter"
  onClick={() => setConverterOpen(true)}
>
  ⇄
</Button>
<UnitConverterModal open={converterOpen} onClose={() => setConverterOpen(false)} />
```

Its contract is the same as the shells': **no new CSS, token or icon package** (it composes `Modal`,
`Combobox`, `Input`, `Button`, `Card`, `Badge`, `Spinner` and `Toast` with the existing `ui-*` and
`ui-defrow*` layout classes, and its glyphs are text); **no conversion logic in the view** — `display`
is formatted in Rust, so the dialog cannot disagree with `cargo test --lib`; **one dialog, one Escape**
— the custom-unit form is an inline `aria-expanded` disclosure, not a stacked `Modal`.

The contracts they inherit from the set: **no icon dependency** (a glyph is a caller-supplied
`ReactNode`, and `NavRail` falls back to the label's first character, so a rail with no artwork still
reads); **no file, database or command access of their own** (Rules 1/2/11 — the body is whatever
`ReactNode` the caller passes); **no new token** (the structural widths are layout geometry in
`App.css`, the one file allowed to own layout); and `open` controlled by the caller while the
drawer's reading width stays internal, released the moment the panel closes.

## 5. Adding a Component or Variant
1. Add the TypeScript wrapper in `src/components/ui/` with a doc comment explaining *why* it
   exists (match the JSDoc style already in that folder).
2. Add its `ui-*` styles to `src/components/ui/ui.css`, referencing tokens only.
3. Export it — with its prop types — from `src/components/ui/index.ts`.
4. Update the inventory in `MASTER_GUARDRAILS.md` Rule 7 and the table above.
5. Record the decision in `memory-bank/decisionLog.md`.

## 6. Accessibility Contract (part of the standard)
- Native elements with real semantics: `<button>`, `<input type="checkbox" role="switch">`,
  `<input type="radio">`. Visuals may be styled; semantics may not be faked.
- Every icon-only `Button` carries `aria-label` (and usually `title`).
- Notices announce themselves: `role="alert"` for `danger`, `role="status"` otherwise.
- Focus is visible through the single global `:focus-visible` outline (plus a token halo on
  inputs and switches). No component declares its own `outline`.

### Tooltip & disabled-reason readability (global)
A tooltip or a disabled reason is a **support channel**, so it is never dimmed. `opacity` / `filter`
on an ancestor multiplies into every descendant and cannot be undone from the child, so the rule is
about *where the dim sits* as much as what the tooltip says:

- **Disabled dimming is scoped to the control's own label.** `.ui-toggle-row:has(.ui-switch__input:disabled)`
  dims `.ui-toggle` only — never the row wrapper — because the compact row's `ⓘ` tooltip
  (`SetupInfoPopover`) lives in the sibling `ui-toggle__info` slot, which `Toggle` renders outside
  the `<label>`. A disabled row must still show a readable reason (`SetupChartsSection`'s
  `— not installed` overlay rows are the load-bearing case; its `Scale lock` row keeps its reason
  in the label's description).
- **Tooltip surfaces declare their own plate and ink and pin themselves opaque.** `.ui-popover`
  sets `color: var(--text)`, `background: var(--surface-card)`, `opacity: 1` and `filter: none`;
  `.ui-popover__title` sets `color: var(--text)`. No rule in `ui.css` / `App.css` whose selector
  touches a tooltip carrier (`.ui-popover*`, `.ui-context-menu*`, `.ui-toggle__info`) may carry an
  `opacity` other than `1` or a `filter` other than `none`. Zero new tokens, no raw colour literal.
- **A disabled control that owes a reason keeps `aria-disabled="true"` + `title`** — hoverable and
  focusable — never the native `disabled` attribute, which swallows the platform tooltip. The
  context menu's disabled rows (`Tools → Clear measurement`, `Combined VRM/EBL`, `Clear VRM/EBL`,
  `Properties`) carry the reason in `title` (top-level and submenu rows), dim ink through
  `color: var(--text-faint)` only — never `opacity`/`filter`/`pointer-events`/`visibility` — and stay
  hoverable; `NavRail` disables entries the same way, `Button` styles `.ui-btn[aria-disabled="true"]`
  as disabled (same `opacity: 0.55`), and every `Button` `:hover` guard (`.ui-btn*`,
  `.chart-zoom__btn`, `.app__statusbar__tool-pill`) excludes it.
- **A dimmed disabled rule targets a leaf control only** (`.ui-btn`, `.ui-input`, `.ui-switch`,
  `.ui-radio`, `.ui-radio--segment`, `.ui-slider__input`, `.ui-checkbox`) or the disabled toggle row's
  own `.ui-toggle` label — never a row/slot/field wrapper that can host a tooltip.
- `npm run check:telemetry` pins all of the above (it walks every top-level rule of `ui.css` and
  `App.css`: dimmed tooltip carrier, disabled dim on a tooltip-host wrapper, label-scoped toggle dim,
  `.ui-popover` plate/ink/opacity/filter, the `Toggle` `info`-outside-`<label>` shape, `NavRail`'s
  `aria-disabled` + `title`, the `:hover` guards); `npm run check:menu` pins the disabled-reason
  `title` wiring and the colour-only disabled row.

## 7. Instrument-panel & telemetry conventions

The chart surface (`chart-view__*`, `chart-hud*`, `chart-scale*`, `chart-zoom*` in `App.css`), the status bar
(`app__statusbar*`) and any future live readout are an **instrument panel**, not a dashboard of
alerts. Four rules apply to every one of them:

1. **Telemetry vs. alert badges.** Read-only metadata — an archive ID, a zoom range, a layer
   count, a compression mode, a palette state — is **plain text** with hairline dividers (the
   `--border` token) and at most a compact **status lamp** (a 7 px LED-style dot, `aria-hidden`
   beside the text that carries the fact). `Badge` / pill chrome is reserved for **actionable**
   states, **faults** and **warnings** (below chart scale, outside coverage, no chart archive, an
   offline preview flag, a failed load) — and for the three **Route Check severity chips** on a
   finding card, where the chip *is* the severity of an actionable record: `critical` → `danger`,
   `warning` → `warning`, `info` → `info` (`findingBadgeVariant`), so the three stand apart at a
   glance.  A read-only fact never wears `Badge`.  Every status variant is a **solid** chip — its
   hue fills it, the same hue rims it and the ink is `--accent-ink` (the "ink on a fill" token: dark
   on the bright dark-theme hues, near-white on the deep light-theme ones), so the three severities
   cannot be confused for one another in either theme; the `--glow` halo still takes its tint from
   `currentColor`.  The chart's steady
   telemetry lives in the **status bar strip** (`app__statusbar__right`: archive title, sounding
   **datum** — `not recorded` when the cell states none — zoom range and the **sounding unit** with
   its soundings lamp) with its warning states as `Badge` flags in the left slot
   (`app__statusbar__left`), published by `chartStatusTelemetry` in `src/chartTelemetry.ts`; the
   live cursor/camera readouts stay on the HUD capsule. Sounding readouts speak the operator's
   depth unit and rounding (`units_depth` / `round_soundings` in `AppSettings`, both validated in
   Rust): one shared formatter (`formatSoundingDepth`) converts chart metres to the chosen unit,
   the strip states the unit, the click-to-inspect panel renders each depth fact through it and
   the chart's own sounding and contour labels (`mlt-soundings-label`, `soundg-label`,
   `depcnt-label`) print the same unit and rounding through `depthLabelExpression` — one preset
   field converts the canvas numerals and the readouts together.  The archive's **charted text** is
   the same unit's business: `mlt-text` prints the cell's own label (a dredged-area `6.9m`,
   `11.8m`) through `depthTextLabelExpression`, which converts only a `<number>m` label when
   `units_depth` is `ft` (whole feet floored, keeping the explicit ` ft` suffix) and passes every
   other label through untouched — in metres the expression is the raw `["get","text"]`, so the
   default style is unchanged.  The **sounding datum carries its provenance**: the resolved datum
   comes with a tier (`archive` metadata · `tile` the archive's own `M_SDAT` feature · `inferred`
   from an overlapping installed chart · `manual` an operator note · `none`), and anything the cell
   did **not** state itself is never printed as if it had — `datumLabel` (`src/chartTelemetry.ts`)
   suffixes the value (`(inferred)` / `(inferred; neighbours disagree)` / `(operator-stated)`), the
   stat wears `.app__statusbar__stat--alert` (`--warning` ink on a `--warning-soft` plate, tokens
   only, never a `Badge`) and carries the Rust-composed `datum_notice` as its `title` tooltip;
   the Route Check state note repeats the same sentence through `isDatumProvenanceNote` /
   `.route-check__datum-note`.  `npm run check:telemetry` and `check:voyage` pin both.
2. **Zero-reflow readouts.** Every live numeric readout — cursor lat/lon, zoom, scale, a
   status-bar counter or stat — sets `font-variant-numeric: tabular-nums` and lives in a fixed
   slot width (`ch`) and a fixed line height, so a changing value never jitters or pushes its
   neighbours. The map canvas must never move because a digit changed.
3. **Floating HUD discipline.** A readout that overlays the map is `pointer-events: none`, stays
   inset from the map edges (`--space-*`) — the chart's capsule is centered along the bottom edge,
   clear of an edge grip or drawer handle — is `aria-hidden` (a live pointer value must never be
   announced), and coalesces its updates through a single `requestAnimationFrame` that writes
   `textContent` through refs — no React state per pointer event, so MapLibre's render loop is
   unaffected. It is a sibling of the MapLibre container, never a child React reconciles against
   MapLibre's own DOM. The **adaptive nautical ruler** (`chart-scale*`) obeys the same discipline
   and one more: a `ResizeObserver` on `.chart-view__map-frame` measures the span between the left
   edge and the centered capsule (capped to a share of the frame, `CHART_SCALE_MAX_SPAN_RATIO`),
   the bar length is written imperatively by the view (the bar length IS the scale — the same
   latitude MapLibre's own `ScaleControl` took), and the ruler hides rather than printing a bar
   that does not fit.
4. **Scheme-safe chrome.** Status-bar and HUD indicators read `--chart-*` / theme tokens — never a
   raw hex literal and never an uncalibrated glow. A HUD over the chart reads the scheme-switched
   `--chart-*` roles (`--chart-hud-surface` ground, `--chart-text` ink, `--chart-rim` hairline) so
   Day, Dusk and Night keep their measured contrast floors; the chart dimmer repaints the map
   layers only, so HUD chrome stays legible at every dimmer preset. The **frameless** adaptive
   nautical ruler (`chart-scale*`) reads `--chart-text` the same way: no plate, border or rounded
   card, a **bold** distance label (`--weight-semibold`) carrying a scheme-scoped halo
   (`--chart-halo-light` in Day, `--chart-halo-dark` under `[data-chart-scheme="dusk"]` /
   `"night"`), and the alternating `--chart-rim` / `--chart-hud-surface` tick segments with rim
   dividers. The bottom-right `+` / `−` zoom buttons (`chart-zoom*`, the approved `Button` with
   `radius="full"`) read the same three roles — `--chart-hud-surface` plate, `--chart-rim` hairline,
   `--chart-text` ink — with the `chart-zoom--transparent` modifier dropping the plate for bare
   glyphs, and the cluster steps aside while the inspector is open. **The UI theme follows the
   chart scheme**: `themeForScheme` (Day → light, Dusk/Night →
   dark) is mirrored by `theme_for_scheme` in `src-tauri/src/settings.rs`, and the persisted
   `chart_scheme` / `chart_brightness` in `AppSettings` are the one display preference — one control
   drives chart palette, application chrome, both windows and the native frame.

`scripts/check-chart-telemetry.mjs` (`npm run check:telemetry`) enforces the mechanical half of
this section: the fixed-width formatting, the 1-2-5 × 10ⁿ nautical-bar maths and
`chartStatusTelemetry` in `src/chartTelemetry.ts`; the `tabular-nums` / `ch` slots /
`pointer-events: none` / `--chart-*` chrome in `App.css` (HUD capsule, frameless ruler with its
bold label + halo, the full-bleed map container, the status-bar telemetry divider/lamp); the
`ResizeObserver` / segment / bailout wiring, the notices overlay and the persisted-display
wiring in `ChartView.tsx`; the wired Display, Depths & Bathymetry, Features & Symbols, Catalog & Overlays, Tides & Currents, Units and Workspace sections and the rail / tab-strip contract (five modules, four Charts tabs, the `setup-drawer__divider` between concerns, the placeholder module); the retired header
(`app__topbar` absent, `App.tsx` passes the display state and workspace callbacks); and the
`Badge`-for-warnings rule across `chartStatusTelemetry`, `ChartView.tsx` and `AppStatusBar.tsx`.
`scripts/check-chart-palette.mjs` (`npm run check:palette`) also checks the scheme → theme pair on
both sides (TypeScript `themeForScheme` and Rust `theme_for_scheme`). The submenu-tab tokens and
rules of §8 are measured by the same gate: `--tab-active-bg` / `--tab-active-fg` / `--tab-border`
declared in both the dark `:root` and the light remap, white-on-teal ≥ 4.5:1, the tile ≥ 3:1 on its
card, the unselected rim ≥ 3:1 on its card, a teal hue check, and the three
`.ui-btn.setup-drawer__tab` rules reading those tokens only (no raw colour, no `[data-theme]`
branch). The **segmented-button** and **theme selector preview button** tokens and rules of §8 are
measured there too: `--segment-active-bg` / `--segment-active-fg` declared in both blocks, a clear
orange hue (never `--accent` or the tab teal), white-on-orange ≥ 4.5:1 and the tile ≥ 3:1 on its
card, plus the `.ui-radio-group--segment` / `.ui-radio--segment` rules (equal-width `minmax(0, 1fr)`
tiles, `--tab-border` rim, raised hover, the orange selected fill and label, no radio mark,
token-only); and, per scheme tone, all five `--scheme-<tone>-*` face tokens plus the hover pair
(`-halo` hex ring, `-glow` rgba glow) in both blocks — the unselected rim ≥ 3:1 on the drawer card
(edge separation), the unselected ink and the selected active-fg ≥ 4.5:1 on their own fills, the
hover halo ≥ 3:1 on the card and, for the dark Dusk / Night tiles, ≥ 3:1 on their own face, the Day
selected ink green, the Day face inside the 12…17.5:1 quiet-light band, `--scheme-day-rim` equal to
that theme's `--tab-border`, and the Dusk / Night faces dark — plus the token-only
`.setup-drawer__scheme-bar` / `.setup-drawer__scheme` / `.ui-btn.setup-drawer__scheme-button*` rules
(rest = crisp 1 px rim with no box-shadow, hover = ring + glow via `--scheme-halo` / `--scheme-glow`,
selected = fill + ink border + inset ring, neither referencing `--scheme-rim`) and the drawer's
placement of the group directly below the four-tab strip.

## 8. Navigation & Drawer Layout Standard

**Three-surface model — no 4-border ECDIS chrome.** Navigation is three surfaces, and each surface
appears only when it has something to say:

1. **Persistent left navigation rail + expandable drawer** — opened via the left-edge handle
   (`SetupDrawer`: `closed → rail (icons | expanded) → module`, a pointer-captured edge grip, the
   `Esc` ladder `module → rail → closed`). The rail carries the top-level modules and their
   configuration.
2. **Context-sensitive dismissible floating/dockable toolbar** — shown **only** when an active
   tool/mode demands it: `×` / `Esc` to dismiss, a dock toggle to park it. *(Reserved: no active
   chart tool exists in this build, so nothing mounts it yet.)*
3. **Right-click context menu** — spatial, cursor-anchored actions (inspecting the clicked chart
   tile/object at the current zoom). **Mounted** (the generic `src/components/ui/contextMenu/`
   host, §4): viewport-clamped, keyboard-navigable, `role="menu"`, with the baseline Edit group
   and a bottom `Properties` item; it is the home of Chart Properties / metadata, which is
   therefore **not** drawer chrome (see control ergonomics below). An editable target keeps the
   WebView's native menu by default (`nativeOnEditable`).

**Top-level menu tree** (`SETUP_MODULES`, in rail order):

| Module | Status | What it owns |
| --- | --- | --- |
| `Charts` | **Default, active** | The four simulated tabs below. |
| `Voyage Planning` | Placeholder | Routes, waypoints and passage tools — an honest "Not built yet" panel. |
| `Hydro & Met` | Placeholder | Tides, currents and met feeds — mounts the Tides & Currents stub. |
| `Vessel & Resources` | **Active** | Two views in the Charts tabs' pattern (`Vessel` \| `Units`): **Vessel** is the vessel record on three sub-pages selected by a top navigation row — Identity & Compliance, Dimensions & Clearance, Propulsion & Hydrostatics (the teal `--tab-active-bg` selected tile, 1/3–2/3 field rows); **Units** is the **global Units** surface (the single Units surface). Fuel Consumption is not built yet. |
| `Help & Support` | Placeholder | Workspace actions: Settings, Vessel settings, Support, About, Documentation. |

**Drawer sub-tab cap.** A top-level drawer carries a maximum of **4–5 simulated tabs**
(`role="tablist"`, roving tabindex, `ArrowLeft` / `ArrowRight` / `Home` / `End`, an
`aria-labelledby` `role="tabpanel"`). `Charts` is exactly four: `Display`,
`Depths & Bathymetry`, `Features & Symbols`, `Catalog & Overlays`. A further concern joins a
tab **behind a subtle section divider** (`setup-drawer__divider` — a hairline) before a new tab is
added.

**Submenu / Segmented Tab Selection Standard**
- **Affordance:** an unselected tab is a tile with a subtle border/outline (`--tab-border`, ≥ 3:1 on
  the card so it reads as a control) and a clear hover state (`--surface-raised` fill,
  `--border-strong` rim, `--text` ink) — clickability is obvious without heavy chrome.
- **Active state:** the selected tab (`aria-selected="true"`) is a high-contrast **teal** tile
  (`--tab-active-bg`) with **white** text (`--tab-active-fg`) and the global `:focus-visible`
  outline. The tokens are semantic and remapped in the light theme, so Day / Dusk / Night all get
  the same measured pair. **Teal, never `--accent`** — the operational blue belongs to the toggle
  switches and primary buttons, and a blue tab would read as one of them.
- **Mechanics:** the tab is the curated `Button` (`variant="ghost"`, `role="tab"`) with the
  `.ui-btn.setup-drawer__tab` face in `App.css` (the compound selector outranks `.ui-btn--ghost`);
  the `active` prop is deliberately **not** passed (it would add the blue `ui-btn--active` ghost
  state), because `aria-selected` is both the semantics and the styling hook.
- **Sticky strip:** a drawer tab strip is `position: sticky; top: 0` inside the drawer's **scroll
  box** (`.context-drawer__body.ui-scroll` — the nearest scrolling ancestor, because `.ui-stack`
  and `.setup-drawer__panel` declare no overflow of their own), so the tabs stay on screen while the
  module scrolls.  The strip bleeds across the body's `--space-3` padding on **all three sides it
  touches** — the inline pair with a negative inline margin, the top with
  `margin-block-start: calc(-1 * var(--space-3))` and a matching `padding-block-start`, so its
  opaque ground starts at the scrollport edge and no scrolled content can peek in the padding band
  under the drawer header — puts the tiles back on the text column with matching padding, carries
  the `--surface-drawer` ground so content cannot scroll through it, and sits at `z-index: 1` —
  above the cards it passes over, far below the drawer's chrome.

**Child-Level Sub-Page Standard (a second navigation level inside one module)**
- **Shape:** a module whose own strip is a tablist (e.g. `Vessel & Resources` → `Vessel` | `Units`) may
  open a **child** strip inside the selected view.  The child strip is separated from the parent
  strip by a hairline and light padding (`.setup-drawer__subtabs`: `margin-block-start: var(--space-2)`,
  `padding-block-start: var(--space-2)`, `border-top: 1px solid var(--border-subtle)`), so the two
  levels can never read as siblings.
- **Selected child state:** **not** the parent's filled teal tile.  The selected child wears
  `.setup-drawer__subtab` — a **recessed** `--surface-sunken` tile in the same `--tab-border` rim,
  `--accent-bright` semibold copy (the role the Units rows already print the value in effect in) and
  a 2 px bottom accent (`box-shadow: inset 0 -2px 0 0 var(--accent-bright)`).  `aria-selected` drives
  it in both levels (never the `active` prop), and every value is a token — the light theme remaps
  them, so Day / Dusk / Night keep the measured contrast (`--accent-bright` on `--surface-sunken`
  8.66:1 dark / 5.28:1 light; the `--tab-border` rim keeps its 3.13:1 / 3.44:1 edge on the card).
- **Mounted:** the Vessel view's three sub-pages (Identity & Compliance, Dimensions & Clearance,
  Propulsion & Hydrostatics), measured by `npm run check:telemetry`.

**Segmented Button Standard (multi-choice rows)**
- **Shape:** a three-or-more-option choice inside the drawer is a **segmented button** row — the
  `segment` shape of the one radio control (`RadioGroup variant="segment"`): equal-width,
  evenly distributed tiles (`grid-auto-columns: minmax(0, 1fr)`), **no radio circles**, one caption
  row above (`caption` + the `ⓘ` `help` disclosure).  A native radio input stays in the DOM
  (visually hidden, still focusable), so arrow-key traversal and `radiogroup` semantics come free.
- **Unselected:** the `--tab-border` rim (the same visible-control hairline the submenu tab uses)
  with a raised hover (`--surface-raised` fill, `--border-strong` rim, `--text` ink).
- **Selected:** a high-contrast **orange** tile (`--segment-active-bg`, `--segment-active-fg`
  white copy, semibold).  **Orange, never `--accent` and never the tab teal** — the blue belongs to
  the toggle switches and primary buttons and the teal to the submenu tabs, so a segmented choice
  can never be mistaken for either.  The gate measures the pair in both themes: label ≥ 4.5:1
  (4.56:1) and the tile ≥ 3:1 on `--surface-card` (3.21:1 dark, 4.56:1 light).
- **Mounted:** the Display tab's S-52 **display category** (`Base` / `Standard` / `Other`), with
  Base-always-drawn copy in the caption row's `ⓘ` — never an inline paragraph.

**Theme Selector Preview Button Standard (`Day` / `Dusk` / `Night`)**
- **Placement:** directly **below the four-tab `Charts` strip** and above the tab panel, behind a
  hairline (`--border`) and light padding (`.setup-drawer__scheme-bar`), so the scheme stays
  visible whichever tab is open.  A `radiogroup` of the curated `Button` (`variant="ghost"`,
  `role="radio"`, `aria-checked`, roving tabindex, `ArrowLeft` / `ArrowRight` / `Home` / `End`
  through the shared key helper), each wearing the `.setup-drawer__scheme-button--<tone>` face;
  the group's explanation lives in its `ⓘ` disclosure.
- **Preview, not a word:** every button wears its own scheme's face — the seven
  `--scheme-<tone>-surface` / `-rim` / `-ink` / `-active-bg` / `-active-fg` / `-halo` / `-glow`
  tokens map onto the `--scheme-*` custom properties the face reads.
  - **Day** — a **quiet light** surface (`--scheme-day-surface`, `#dbe4ee` — a light face, not a
    near-white glare); unselected = the submenu tabs' own **`--tab-border` rim** (`--scheme-day-rim`
    equals it in both themes, and the rest state adds no extra ring, so the unselected Day tile
    sits at the same rim weight as the unselected Charts tabs above it); hover keeps that
    halo-first feel — a grey **ring plus glow** (`--scheme-day-halo` / `--scheme-day-glow`) with no
    fill change; selected = a light shade (`--scheme-day-active-bg`) with **bold green** copy
    (`--scheme-day-active-fg`, also the ring).
  - **Dusk** — unselected = a **blue** outline/halo over the dark slate face; hover = a **bright
    blue halo ring plus glow** (≥ 3:1 on the dark slate face, so it never disappears into the
    fill); selected = the **dark slate** fill with **bold white** copy.
  - **Night** — unselected = a **charcoal** outline/halo; hover = a **light silver halo ring plus
    glow** (the halo is deliberately brighter than the rim — 10.90:1 on the dark charcoal face in
    the dark theme, 3.40:1 in the light one); selected = the **dark charcoal** fill with **bold
    white** copy.  The rims remap per UI theme so the unselected edge keeps ≥ 3:1 against the
    drawer card in both (dark `#7b8ca1` 4.25:1, light `#334155` 10.35:1).
  - **Day mode (the light theme)** — the two **unselected** dark-scheme tiles rest exactly like the
    unselected `Charts` tabs: the card's own surface (`--surface-card`, `#ffffff`), the tabs'
    `--text-dim` ink, and **only** their dark-blue (`#0369a1`, Dusk) / charcoal (`#334155`, Night)
    rim with a hover halo that matches the rim (no other accent).  Their selected frames
    (`-active-bg` / `-active-fg`, the dark fills) are untouched — they are only ever seen inside
    the dark theme block, where the dark Dusk / Night faces above are what renders.
- **Special case — theme-switching previews only show their settled frame inside their own theme.**
  Selecting `Dusk` or `Night` immediately switches the **entire application theme** (chart palette,
  both windows, the native frame), so a preview button's selected state (`aria-checked="true"`,
  fill + ink frame) is only ever *seen* while its own theme is active: the Day tile is the selected
  one in Day mode (light chrome), Dusk in Dusk mode and Night in Night mode (dark chrome).  In Day
  mode the unselected `Dusk` and `Night` buttons therefore exist to **telegraph their target theme**
  — a dark surface plus the blue / charcoal rim, and the hover halo/glow on approach — not to show
  a separate "selected-in-Day" state; there is no such state to design or gate.  The reverse holds
  for the unselected `Day` tile in Dusk / Night mode: it is the light alternative, resting in the
  tabs' `--tab-border` rim on a quiet light face — and in Day mode the unselected `Dusk` / `Night`
  tiles are the dark alternatives, resting on the card surface in only their dark-blue / charcoal
  rims (the **Day mode** bullet above).  Do not "fix" the missing dark selected frame in
  Day mode by inventing a second selected treatment.
- **Hover vs. selected — two different cues.** At rest a tile is its face inside a **crisp 1 px
  rim** (no extra ring); hover is a **ring plus a soft glow** (it never touches the fill, so the
  preview face stays true); the selected tile is the **settled** state — the scheme's active fill
  inside a **2 px ring of its own ink** (`border-color` plus an inset `box-shadow` ring), bold copy,
  no glow.  A selected tile therefore reads as framed in every theme (Day green on the light shade,
  Dusk and Night white on their dark fills) and can never be mistaken for the hovering neighbour.
  The hover rule also re-asserts the face fill and ink: the `ghost` button's own hover would
  otherwise swap them for `--surface-raised` / `--text`, which is unreadable on the light Day face.
- **Token contract:** the faces, inks and fills depict the chart palettes and hold across both UI
  themes; the three **rims, halos and glows** remap, `--scheme-day-rim` is always the theme's
  `--tab-border`, and in the light block (Day mode) `--scheme-dusk-*` / `--scheme-night-*`
  `surface` = `--surface-card`, `ink` = `--text-dim` and `halo` = `rim` — the selected `-active-bg`
  / `-active-fg` never move.  The gate measures each pair (rim ≥ 3:1 on the card, unselected ink
  ≥ 4.5:1 on its face, selected ink ≥ 4.5:1 on its fill, halo ≥ 3:1 on the card and ≥ 3:1 on the
  Dusk / Night faces of whichever block is being read), the Day-green / Dusk-blue hues, the Day
  face's 12…17.5:1 "quiet light" band, the Day rim = `--tab-border` equality, the **dark block's**
  dark-charcoal Dusk / Night faces, the **light block's** Day-mode equalities named above, the rest
  state carrying no box-shadow, and that hover uses the halo/glow pair while selected frames in its
  own ink (neither may reference `--scheme-rim`).

**Control ergonomics**
- **Toggle switches for binary / two-choice options** — a two-option choice is a `Toggle` row, not
  a radio row; when the choice is not pure On/Off the label states the value in effect (the
  `Toggle` `state` slot: `Depth shading (4 shades)`, `Boundary style (Symbolized)`,
  `Point symbol style (Paper chart)`, `Distance (km)`, `Date format (ISO)`). Three or more options
  are a **segmented-button** row (above) or a `Combobox` select when the vocabulary is a list —
  never a radio-dot row.
- **Explanations behind `ⓘ`** — row explanations live in `SetupInfoPopover` (the `Toggle` `info`
  slot / the field's `help` disclosure), never an inline paragraph under the title, so a tab reads
  as titles and value states.
- **Actions separate from state** — e.g. `Catalog & Overlays`: the archive actions (`Chart
  catalog…`, `Return to chart`, `Install chart archive file…`) sit at the top, above a hairline
  divider, and the state (the active chart row, the scale lock, the catalog / ENC preferences, the
  overlay rows) sits below it, each concern separated by a divider.
- **Chart Properties / metadata stay out of the drawer** — the archive's record is an on-demand
  `ⓘ` disclosure interim today and the right-click context menu's `Properties` command is its
  permanent home; a drawer never grows a static description block of record metadata.

`npm run check:telemetry` enforces the mechanical half (§7 paragraph above): the module tree and
its order, the four-tab cap and routing, `aria-selected` as the tab's state hook, the `--tab-*`
tokens and their measured contrast, and the actions-before-state / explanation-in-`ⓘ` rules.

## Enforcement Checklist (pre-flight for any UI change)
- [ ] No raw styled `<button>` / `<input>` / `<select>` / dialog / card added to a view.
- [ ] No inline `style` prop (the documented `main.tsx` exceptions aside).
- [ ] No new UI dependency; no CSS framework.
- [ ] No hex/rgb/radius/shadow/spacing literal outside `src/styles/theme.css`.
- [ ] New control composed from the inventory, or a variant added to the set and registered in
      both inventories.
- [ ] Switch convention respected: `SwitchControl` for a row that supplies its own labelling,
      `Switch` only where the control brings its own `<label>` (never nest labels), `ToggleList`
      around any multi-item group so rows stay compact and framed.
- [ ] Stylesheet structure intact after any CSS edit: braces balanced, **no rule authored inside
      another rule**, no dangling declaration — and the built bundle carries no accidentally
      descendant-scoped component selector. A selector such as `.ui-defrow__value .ui-btn{…}` is the
      signature of a rule written inside an unterminated block (`memory-bank/mistakes.md` §11);
      class-name sweeps do **not** catch it.
- [ ] Light theme still works — components read tokens, never a hardcoded dark value.
- [ ] Instrument-panel conventions (§7): read-only metadata is plain text + hairline dividers (at
      most a status lamp) — `Badge` for actionable states, faults and warnings only; live numeric
      readouts use `font-variant-numeric: tabular-nums` in fixed slots; a map-overlay HUD is
      `pointer-events: none`, edge-inset, `aria-hidden` and rAF-coalesced; status-bar / HUD chrome
      reads theme or `--chart-*` tokens only.
- [ ] Navigation & drawer layout (§8): the three-surface model respected (no 4-border ECDIS chrome);
      a top-level drawer carries at most 4–5 simulated tabs (`role="tablist"`), and a further
      concern joins a tab behind a hairline divider before another tab is added; two-choice options
      are state-titled `Toggle` rows, explanations sit behind `ⓘ`, actions are separated from state,
      and Chart Properties / metadata stay out of the drawer (reachable through the context menu's
      Properties command).
- [ ] Submenu tab selection (§8): unselected tabs keep the `--tab-border` rim and a clear hover
      state; the selected tab is the teal `--tab-active-bg` tile with `--tab-active-fg` white text
      (never `--accent`), driven by `aria-selected` — no raw colour, no `[data-theme]` branch.
- [ ] Segmented buttons (§8): a three-or-more-option drawer choice is `RadioGroup
      variant="segment"` — equal-width `minmax(0, 1fr)` tiles, **no radio circles**, the
      `--tab-border` rim and a raised hover unselected, the orange `--segment-active-bg` /
      `--segment-active-fg` selected state (never `--accent`, never the tab teal — white copy
      ≥ 4.5:1, tile ≥ 3:1 on the card), its caption row carrying the `ⓘ` explanation.
- [ ] Theme selector preview buttons (§8): directly below the four-tab Charts strip (hairline +
      light padding), a `radiogroup` of `Button`s wearing the `.setup-drawer__scheme-button--<tone>`
      faces — Day quiet light face (`#dbe4ee`) with the tabs' `--tab-border` rim / bold green
      selected ink, Dusk dark slate face / blue rim / bold white selected ink, Night dark charcoal
      face / charcoal rim (≥ 3:1 edge on the drawer card in both themes) / bold white selected ink;
      rest = crisp 1 px rim (no box-shadow), hover = `--scheme-<tone>-halo` ring + `-glow`, selected
      = active fill inside a 2 px ring of its own ink; all seven `--scheme-<tone>-*` tokens mirrored
      in both theme blocks and the docs copy.  **Special case:** `Dusk` / `Night` switch the whole
      application theme, so their settled frame is only seen inside its own theme — the unselected
      dark tiles in Day mode telegraph their target theme, and no separate selected-in-Day state
      exists.
- [ ] Tooltip readability (§6): a disabled row's dim is scoped to its own label (never an ancestor
      of a `.ui-popover` / `.ui-toggle__info` tooltip), tooltip surfaces declare token plate + ink
      and pin `opacity: 1` / `filter: none`, a disabled dim rule targets a leaf control only, and a
      disabled control that owes a reason carries `aria-disabled` + `title` (never native
      `disabled`, and every `Button` `:hover` guard excludes `[aria-disabled="true"]`);
      `npm run check:telemetry` passes.
- [ ] Right-click context menu (§8): the generic `src/components/ui/contextMenu/` host is mounted
      once per window (`ContextMenuProvider`), the adapter only supplies `contextFor(event)` and
      tables (no conditionals in the renderer), the baseline Edit group is registered by the
      provider and editable targets keep the native menu by default; a menu that resolves to
      nothing never calls `preventDefault`; coordinates are CSS custom properties (no inline
      `style`), `.ui-context-menu*` rules are token-only, `role="menu"` / `menuitem` / `separator`
      with `aria-disabled` + `aria-activedescendant`; `npm run check:menu` passes.
- [ ] `npx tsc --noEmit`, `npm run check:tokens`, `npm run check:telemetry` (chart telemetry
      surfaced) and `npm run build` pass; visual check through `npm run tauri dev`.

## Related Records
- `MASTER_GUARDRAILS.md` Rule 7 (canonical statement).
- `.cline/rules/tauri-standards.md` Rule 7 (condensed standards form).
- `.cline/rules/native-tauri-execution.md` (Rule 6 — the native runtime this UI ships inside).
- `.cline/rules/lazy-senior-dev.md` (Rule 12 — search the barrel before building a control).
- `memory-bank/decisionLog.md` — `[2026-09-25] Unified UI Component Standard (Watermelon UI)`.
- `memory-bank/decisionLog.md` — `[2026-12-06] VCN Reusable-Module Port (Rules 11–12, skills, shell)`
  (the reserved §4b vocabulary and the §4c settings structure).
- `memory-bank/decisionLog.md` — `[2026-12-18] Instrument-Panel & Telemetry Conventions (Rule 7 §7)`.
- `memory-bank/decisionLog.md` — `[2026-12-25] Navigation & Drawer Layout Standard (Module Rail, Charts Tab Cap, Control Ergonomics)`.
- `memory-bank/decisionLog.md` — `[2026-12-25] Navigation Polish: Teal Submenu Tabs, Tab Tokens and Units Disclosure` (§8 tab tokens, measured contrast, units explanation behind `ⓘ`).
- `memory-bank/decisionLog.md` — `[2026-12-26] Drawer Polish: Segmented Buttons, Theme Preview Buttons and Disclosure` (the orange segmented state, the Day / Dusk / Night preview faces, the `--scheme-*` tokens and the `ⓘ` fold-in).
- `memory-bank/decisionLog.md` — `[2026-12-26] Generic Table-Driven Context Menu` (the template core, the baseline Edit contract with native deferral, the `Properties` reservation, the RoutePro adapter and `npm run check:menu`).
- `memory-bank/progress.md` — verified gates for the token sheet and component base.
