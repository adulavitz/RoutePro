# Delegate-Mode Review — Phase 11 (Full-bleed chart, frameless ruler, chart status strip) + cascade fix

Alibaba Open Code Review **delegate mode** pass (`ocr delegate preview` / `ocr delegate rule`, no
LLM call) over the Phase 11 workspace change **plus** the visual-regression fix (the map container
cascade), followed by a host-agent review against the resolved rule set and the sandbox
constraints (tokens only in `theme.css`, no new dependency or Rust/IPC/capability/`AppSettings`/
token change, `ChartDisplay` and the archive state still owned by `ChartView`, M1 no-recentre).

- **Range reviewed:** workspace changes (pre-commit, `mode: workspace`), base `0b64267` (Phase 10).
- **Diff size:** `987 insertions(+), 341 deletions(-)` — **10 reviewable / 17 total** (the seven
  Markdown rule/memory files were excluded as `unsupported_ext`).
- **`ocr review --audience agent -b "…"`** failed with the recorded environment error (verbatim):
  `Error: resolve LLM endpoint: resolve OCR config file: provider "OpenRouter" is set but not configured in providers section`.
  The delegate commands ran instead.

## 1. Resolved scope (exact `ocr delegate preview` output)

```
ocr delegate preview -b "RoutePro offline Tile Manager sandbox Phase 11: full-bleed chart extents
(map container absolute inset-0 outranking maplibre-gl.css position:relative via two-class selector;
notices overlay; retired chart-view__bar/note), frameless bold-halo nautical ruler, archive actions
in SetupDrawer Charts section (SetupChartsSection.tsx), status bar as chart telemetry strip (status
contract chart slice + postChart + chartStatusTelemetry, Ready/Theme/Workspace retired),
rules/memory-bank/gate updates; no Rust/IPC/capability/token changes"

# Files (10 reviewable / 17 total)

- mode: workspace
- total_insertions: 987
- total_deletions: 341

~~- `.cline/rules/tauri-standards.md` [modified] +1/-1 (excluded: unsupported_ext)~~
~~- `.cline/rules/ui-standards.md` [modified] +23/-13 (excluded: unsupported_ext)~~
~~- `MASTER_GUARDRAILS.md` [modified] +8/-4 (excluded: unsupported_ext)~~
~~- `memory-bank/activeContext.md` [modified] +47/-0 (excluded: unsupported_ext)~~
~~- `memory-bank/decisionLog.md` [modified] +56/-0 (excluded: unsupported_ext)~~
~~- `memory-bank/progress.md` [modified] +82/-0 (excluded: unsupported_ext)~~
  - `scripts/check-chart-telemetry.mjs` [modified] +255/-27
  - `src/App.css` [modified] +84/-105
  - `src/App.tsx` [modified] +8/-8
  - `src/chartTelemetry.ts` [modified] +79/-0
  - `src/components/AppStatusBar.tsx` [modified] +46/-39
  - `src/components/ChartView.tsx` [modified] +83/-119
  - `src/components/SetupDrawer.tsx` [modified] +13/-7
  - `src/modes.ts` [modified] +8/-5
  - `src/status.tsx` [modified] +37/-13
~~- `tile-sandbox-eval/TODO.md` [modified] +27/-0 (excluded: unsupported_ext)~~
  - `src/components/SetupChartsSection.tsx` [added] +130/-0
```

## 2. Resolved rules (exact `ocr delegate rule` groups)

```
ocr delegate rule scripts/check-chart-telemetry.mjs src/App.css src/App.tsx src/chartTelemetry.ts
src/components/AppStatusBar.tsx src/components/ChartView.tsx src/components/SetupDrawer.tsx
src/modes.ts src/status.tsx src/components/SetupChartsSection.tsx

### Rule Group 1: system / **/*.{ts,js,tsx,jsx,mjs,cjs,mts,cts}

Applies to:
- scripts/check-chart-telemetry.mjs
- src/App.tsx
- src/chartTelemetry.ts
- src/components/AppStatusBar.tsx
- src/components/ChartView.tsx
- src/components/SetupDrawer.tsx
- src/modes.ts
- src/status.tsx
- src/components/SetupChartsSection.tsx

#### Content
#### Obvious Typos or Spelling Errors
#### Dead Code
#### Code Quality Checks (Duplicate Code · Code Comments · Hardcoding · Variable Declarations ·
Equality Comparisons · TypeScript Types · Null Checks · Ternary Expressions)
#### React Best Practices (Hooks Usage · State Management · Side Effect Handling · Performance
Optimization · Render Side Effects · Inline Styles · Inner Components)
#### Async Handling Standards
#### Code Security Checks

---

### Rule Group 2: system / default

Applies to:
- src/App.css

#### Content
#### Correctness
#### Security
#### Performance
#### Maintainability
#### Test Coverage
```

## 3. Visual-regression diagnosis (measured in the native webview)

The blank chart reported after Phase 11 was measured with temporary in-app diagnostics written
through the guarded log bridge (Rule 8; the instrumentation was removed before the commit):

```
[diag] frame=0,51 900x621 map=0,51 900x0 canvas=1125x375 mapPos=relative mapH=0px      ← before the fix
[diag] handle=0,325 12x72 drawer(rect=0,51 1x621 vis=hidden w=0.8px z=500)
[diag] after click: rect=0,51 56x621 vis=visible w=56px z=500 cls=…--open …--w-rail
```

- **Root cause (P1 below):** the map container measured **900×0**. `src/App.css` declared
  `.chart-view__map { position: absolute; inset: 0 }` (0,1,0), but `maplibre-gl.css` — imported
  inside `ChartView.tsx`, so emitted at offset 37940, after `App.css` at 35145 — carries
  `.maplibregl-map { position: relative }` with the same specificity. The later rule won: the
  container stayed in flow above its `position: absolute` canvas (`.maplibregl-canvas`) and
  collapsed to 0 height. The HUD/ruler/notices/drawer are siblings, so they rendered normally.
- **After the fix (two-class selector):**

```
[diag] frame=0,51 900x621 map=0,51 900x621 canvas=1125x776 mapPos=absolute mapH=621.2px
[diag] handle hit-test at centre: BUTTON…context-grip--left setup-drawer__handle
[diag] rail: rect=0,51 56x621 vis=visible w=56px z=500
[diag] rail hit-test at 20,200: BUTTON…setup-drawer__entry
[diag] charts section: rect=0,51 320x621 vis=visible w=320px z=500 body=ChartSanta Barbara Island (S-57 ENC)IDf9ad96db76ef5473Zoom9–15Tilesgzip…
[diag] back to rail: rect=0,51 56x621 vis=visible w=56px z=500
[diag] display section: rect=0,51 320x621 vis=visible w=320px z=500
[diag] map after sections: 0,51 900x621 canvas=1125x776
```

  The container is 900×621 before style/tile paint, the MapLibre canvas follows the container
  (1125×776 = 900×621 at DPR 1.25), tiles are served over IPC (`z9/87/205`, 1,283 B; backdrop
  `z4/2/6`, 267 B), and the drawer's `closed → rail → section → back → display` walk is visible at
  `z-index: 500` above the HUD/scale (auto) and `.chart-view__notices` (100). Neither `status.tsx`
  nor `ChartView` clears or blocks the initial render: `postChart` only replaces the `chart` slice,
  and the unmount cleanup runs on unmount (StrictMode's dev mount→cleanup→mount pair re-posts the
  real telemetry immediately).


## 4. Findings

### Fixed (host pass, before the commit)

| # | Finding | Status |
|---|---|---|
| P1 | **Map canvas collapsed to height 0 (CSS Correctness — the Phase 11 regression):** `.chart-view__map { position: absolute; inset: 0 }` lost the cascade to `maplibre-gl.css`'s `.maplibregl-map { position: relative }` (equal specificity, maplibre bundled later). **Fix:** the positioning moved to `.chart-view__map-frame > .chart-view__map` (0,2,0 — order-independent), `.chart-view__map` keeps `overflow: hidden; background: var(--surface-sunken)`, and `check-chart-telemetry.mjs` asserts the compound selector + `inset: 0` and that `.chart-view__map` has no border/radius/`clamp(`. | fixed |
| P2 | **Hardcoded domain claims in the new Charts section (Code Quality — Hardcoding):** `Data: NOAA ENC (S-57)` and `Soundings: metres on SOUNDG.DEPTH` were carried over from the retired note as fixed strings; `ChartArchiveInfo` records neither a producer nor a sounding unit. **Fix:** a `Type` row derived from `archive.tile_type`; `Soundings` reads `present (SOUNDG.DEPTH)` / `none recorded` — the S-57 layer the `has_soundings` flag refers to, with no unit asserted. | fixed |
| P3 | **Stale doc comments in `status.tsx` (Code Quality — Comments):** the module header still described only the shell's "steady-state default", and the `StatusTone` doc used "idle workspace" for `info` although idle is now `center: null`. **Fix:** the header names all three writers and why the chart slice is separate; the tone doc states that an idle bar renders no tone. | fixed |

### Accepted, with the reason recorded

| Concern | Verdict |
|---|---|
| `modes.ts` has no importers after the mode readout was retired (`APP_MODES` / `DEFAULT_MODE` / `MODE_LABELS` unread) — Dead Code | accepted — the module is the fork's rail vocabulary beside the opt-in unmounted shells (`ui-standards.md` §4d); its header says the status bar no longer shows the mode and a rail consumes the list. It is tree-shaken (shipped chunk unchanged at 91 modules). Deleting it would remove a documented template surface. |
| "The drawer isn't opening visibly" reported with the blank canvas | accepted as a symptom of P1 — measured in the same webview: the handle receives hit-testing, the rail opens at 56×621 and the section at 320×621, `visibility: visible`, `z-index: 500`. No speculative code was added; the walkthrough is the evidence. |
| MapLibre attribution string `NOAA ENC (S-57) — ${archive.title}` in `chartStyle.ts` | out of scope — pre-existing, untouched by this diff; recorded here for a later attribution pass rather than changed silently. |
| Literal `z-index: 100` and `min(420px, …)` on `.chart-view__notices` | accepted — structural geometry matching the existing `App.css` z-index precedent (`500`, `600`, `7000`, `8500`) and the `.ui-toast-region` width precedent; commented at the rule. |
| StrictMode dev double-mount runs the telemetry unmount cleanup once (empty slice, then re-post) | accepted — the final state is correct, and the cleanup exists so a future unmounting chart surface cannot leave a stale archive in the strip. |

## 5. What passed cleanly

- **JS/TS (Group 1):** no `var`, no `==`/`!=`, no `any`, no nested ternaries (`SetupDrawer`'s body
  is an explicit `if/else` chain), no `innerHTML` / `eval` / `document.write`, no secret, no
  component declared inside a component, hooks called unconditionally at the top level, every
  effect has cleanup (the publish effect owns no resource; the unmount-clear effect and the map
  effect clean up), no render side effects, no inline `style` prop, `status.tsx`'s `postChart` is a
  stable `useCallback([])` in the memoised actions object (an action-only consumer still never
  re-renders on a status change), `chartStatusTelemetry` is pure with no fabricated values.
- **CSS (Group 2):** `theme.css`, `ui.css` and `App.css` are flat and brace-balanced (depth 1 / 2 /
  2 — the 2s are the `@media` and keyframes bodies only); the new rules reference tokens only (no
  raw colour); the compound map selector is documented with the exact cascade reason and asserted
  by the gate; retired `.chart-view__bar` / `.chart-view__note` / `.app__statusbar__mode` rules are
  absent from the bundle; no new descendant-scoped `.ui-` selector (the 10 are the pre-existing
  genuine container→child pairs).
- **Telemetry composition & gate:** `chartStatusTelemetry` is covered by the gate (warning flags
  typed `variant: "warning"`, fixed stat order `chart-title | chart-id | chart-zoom | chart-tiles |
  chart-soundings`, no stats without an archive, no soundings lamp without soundings, coverage
  sentences); the gate checks the frameless ruler (no plate/border/radius, bold label,
  light/dark halo rules), the full-bleed map, the notices overlay, and the status-bar divider/lamp
  slots.
- **Rules & surfaces:** `ui-standards.md` §1/§4d/§7, `MASTER_GUARDRAILS.md` Rule 7,
  `.cline/rules/tauri-standards.md` Rule 7, `src/modes.ts`, the memory-bank records and
  `tile-sandbox-eval/TODO.md` were updated in the same change.
- **Scope guardrails:** no `src-tauri/`, migration, capability, `AppSettings`, dependency, token
  or docs-site change; `check:tokens` remains **133 declarations across 4 blocks**; `ChartDisplay`
  and the archive state stay in `ChartView`; `setStyle` is still keyed on `[status,
  display.scheme]` and the dimmer is paint-only (M1 preserved); no external browser (Rule 6).


## 6. Verification (exact)

```
npx tsc --noEmit              → exit 0
npm run check:tokens          → Token parity OK — 133 declarations across 4 token block(s) match
npm run check:palette         → Chart palette OK — 3 schemes, 13 scheme roles + 4 fixed tokens, 35–100% dimmer (step 5%), 1.04 tier floor
npm run check:settings        → Settings parity OK — 6 sections agree across tabs.ts, settings_window.rs, SettingsWindow.tsx and the pane barrel (default: appearance)
npm run check:telemetry       → Chart telemetry OK — lat 33°17.4′N · lon 118°16.2′W · zoom 09.0 · scale 1:970,000 · ruler 10 nm; HUD centered + pointer-events:none + tabular-nums + ch slots + --chart-hud-surface; frameless adaptive ResizeObserver ruler (bold label, scheme halo); full-bleed map; status strip chart telemetry (flags as Badges, stats as plain text + dividers); "Ready." / mode / Theme readouts retired.
npm run build                 → settings parity 6; token parity 133/4; docs [SUCCESS] 40 files / 0.88 MB;
                                91 modules transformed, built in 630 ms;
                                index-CuCpoKtQ.css 109.59 kB · index-CCCJ7Iba.js 1,398.86 kB
CSS structure                 → theme.css maxDepth 1 · ui.css maxDepth 2 · App.css maxDepth 2; braces balanced
bundle audit                  → .chart-view__map-frame>.chart-view__map{position:absolute;top:0;bottom:0;left:0;right:0}
                                (0,2,0) emitted at 35145 before .maplibregl-map (0,1,0) at 37940 — wins by specificity;
                                .chart-view__map{background:var(--surface-sunken);overflow:hidden};
                                retired .chart-view__bar/__note/__facts/.app__statusbar__mode absent;
                                10 descendant .ui- selectors (all pre-existing genuine pairs)
cargo check --all-targets     → exit 0 (Rust untouched)
tauri:dev smoke (controlled)  → 26 new log lines (1,893 → 1,919): dashboard window booted — http://localhost:1420/,
                                [chart] MapLibre map created, view centred on archive f9ad96db76ef5473 once,
                                style built (day), backdrop z4/2/6 267 B, chart z9/87/205 1,283 B;
                                0 ERROR/WARN/map-error/failed/CSP/external; controlled tree stopped afterwards
```

Note (environmental): the operator's live `tauri dev` tree was running at the start of this pass
(`mistakes.md` §24). It was stopped for the measurement and the Rust gate; the operator's session
had already logged the pre-fix measurement at 07:30:33, and the authoritative post-fix smoke ran on
a fresh controlled `npm run tauri:dev` session (persisted theme `light`), with the controlled tree
stopped afterwards.

