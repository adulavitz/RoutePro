# Delegate-Mode Review — Phase 10 (Display setup section + adaptive nautical ruler)

Alibaba Open Code Review **delegate mode** pass (`ocr delegate preview` / `ocr delegate rule`, no
LLM call) over the Phase 10 workspace change, followed by a host-agent review against the resolved
rule set and the sandbox constraints (tokens only in `theme.css`, no new dependency or Rust/IPC/
capability/`AppSettings`/token change, `ChartDisplay` still owned by `ChartView`, M1 no-recentre).

- **Range reviewed:** workspace changes (pre-commit, `mode: workspace`), base `39a5879`.
- **Diff size:** `774 insertions(+), 174 deletions(-)` — **11 reviewable / 14 total** (the three
  Markdown rule files were excluded as `unsupported_ext`).
- **`ocr review --audience agent -b "…"`** failed with the same environment error as Phases 0–9:
  `Error: resolve LLM endpoint: resolve OCR config file: provider "OpenRouter" is set but not
  configured in providers section`. The delegate commands ran instead.

## 1. Resolved scope (exact `ocr delegate preview` output)

```
ocr delegate preview -b "RoutePro offline Tile Manager sandbox Phase 10: wire Display setup section
(Day/Dusk/Night, brightness Slider 35-100% with Night no-op, Alt+Shift+B bailout), new Slider UI
primitive, adaptive ResizeObserver nautical ruler with 4 alternating segments replacing MapLibre
ScaleControl, gate updates, docs/rules; no Rust/IPC/capability/token changes"

# Files (11 reviewable / 14 total)

- mode: workspace
- total_insertions: 774
- total_deletions: 174

~~- `.cline/rules/tauri-standards.md` [modified] +2/-2 (excluded: unsupported_ext)~~
~~- `.cline/rules/ui-standards.md` [modified] +22/-11 (excluded: unsupported_ext)~~
~~- `MASTER_GUARDRAILS.md` [modified] +9/-6 (excluded: unsupported_ext)~~
  - `scripts/check-chart-palette.mjs` [modified] +46/-15
  - `scripts/check-chart-telemetry.mjs` [modified] +163/-15
  - `src/App.css` [modified] +62/-23
  - `src/chartPalette.ts` [modified] +11/-12
  - `src/chartTelemetry.ts` [modified] +64/-0
  - `src/components/ChartView.tsx` [modified] +110/-59
  - `src/components/SetupDrawer.tsx` [modified] +54/-30
  - `src/components/ui/index.ts` [modified] +2/-1
  - `src/components/ui/ui.css` [modified] +78/-0
  - `src/components/SetupDisplaySection.tsx` [added] +70/-0
  - `src/components/ui/Slider.tsx` [added] +81/-0
```

## 2. Resolved rules (exact `ocr delegate rule` groups)

```
ocr delegate rule scripts/check-chart-palette.mjs scripts/check-chart-telemetry.mjs src/App.css
src/chartPalette.ts src/chartTelemetry.ts src/components/ChartView.tsx
src/components/SetupDrawer.tsx src/components/ui/index.ts src/components/ui/ui.css
src/components/SetupDisplaySection.tsx src/components/ui/Slider.tsx

### Rule Group 1: system / **/*.{ts,js,tsx,jsx,mjs,cjs,mts,cts}
- scripts/check-chart-palette.mjs
- scripts/check-chart-telemetry.mjs
- src/chartPalette.ts
- src/chartTelemetry.ts
- src/components/ChartView.tsx
- src/components/SetupDrawer.tsx
- src/components/ui/index.ts
- src/components/SetupDisplaySection.tsx
- src/components/ui/Slider.tsx
  (Typos · Dead Code · Code Quality · React Best Practices · Async Handling · Security)

### Rule Group 2: system / default
- src/App.css
- src/components/ui/ui.css
  (Correctness · Security · Performance · Maintainability · Test Coverage)
```

## 3. Findings

### Fixed (host pass, before the commit)

| # | Finding | Status |
|---|---|---|
| P1 | **Slider track geometry (CSS Correctness):** with the global `box-sizing: border-box`, a 4 px track with 1 px borders left a 2 px inner track and put the 16 px thumb offset (`margin-block-start: -5px`) off-centre by 1 px. **Fix:** track `block-size: 6px` (both `::-webkit-slider-runnable-track` and `::-moz-range-track`), so the inner track is 4 px and (6 − 16) / 2 = −5 px centres the thumb. | fixed |

### Accepted, with the reason recorded

| Concern | Verdict |
|---|---|
| Inline width write on `.chart-scale__bar` (`style.inlineSize` through a ref) | accepted — the resolved rule set allows inline style for dynamic styles, and the bar length IS the scale. It is written imperatively inside a `requestAnimationFrame` (the HUD's `textContent` discipline), never as a React `style` prop, and the contract is recorded in `ui-standards.md` §7.3 and the component comment (the same latitude MapLibre's `ScaleControl` took). |
| Four literal `.chart-scale__seg` spans instead of mapping `CHART_SCALE_SEGMENTS` | accepted — the first pass mapped the constant and the telemetry gate (which counts literal markup) failed; four explicit spans keep the tick DOM visible in JSX, and the gate asserts the count equals `CHART_SCALE_SEGMENTS`, so constant and markup cannot drift. |
| `cssPx()` helper reading `--space-3` via `getComputedStyle` | accepted — avoids duplicating the 12 px inset literal in JS; a missing property answers `0` (measured fallback, no invented value). |
| ResizeObserver on the map frame (not the HUD) | accepted — the HUD slots are fixed `ch` widths, so the capsule's width only changes with the frame; observing the frame covers both, as the requirement specified. |
| Brightness value not retained across a Day → Night → Day round trip | accepted — Night's dimmer range is the no-op `{1,1}` (`brightnessRange`), so `withScheme("night", …)` clamps to 100%; returning to Day starts at 100% and the Night note says brightness is held at 100%. |

## 4. What passed cleanly

- **JS/TS (Group 1):** no `var`, no `==`/`!=`, no `any`, no nested ternaries (`SetupDrawer`'s body
  is an explicit `if/else` chain; `ChartView` has none), no `innerHTML` / `eval` /
  `document.write`, no secret, no component declared inside a component, every effect has cleanup
  (the new bailout listener, the `ResizeObserver`, both rAF handles and both `move` listeners are
  removed), no render side effects (`displayRef` is synced in a layout effect; DOM reads/writes
  live inside the rAF and the effect; the keydown handler reads the ref).
- **CSS (Group 2):** `ui.css` and `App.css` are flat and brace-balanced; the new `.ui-slider*` and
  `.chart-scale*` rules reference tokens only (0 raw colour literals in either block by bundle
  audit); `.chart-view__controls` and the `.maplibregl-ctrl-scale` override are gone; no rule
  authored inside another rule and no descendant-scoped `.ui-` selector under the new classes.
- **Rules & surfaces:** `ui-standards.md` §1 (`chart-scale*`), §4 (`Slider` row), §4d
  (`SetupDrawer` wired Display + props), §7.3/§7.4 (adaptive ruler contract), `MASTER_GUARDRAILS.md`
  Rule 7 and `.cline/rules/tauri-standards.md` Rule 7 (inventory + instrument-panel bullet), barrel
  doc comment, and `memory-bank/decisionLog.md` (Rule 7 §5 step 5) all updated in the same change.
- **Scope guardrails:** no `src-tauri/`, migration, capability, `AppSettings`, dependency, token
  or docs-site change; `check:tokens` remains **133 declarations across 4 blocks**; `ChartDisplay`
  stays in `ChartView`; `setStyle` is still keyed on `[status, display.scheme]` and the dimmer is
  paint-only (M1 preserved); no external browser (Rule 6).

## 5. Verification (exact)

```
npx tsc --noEmit              → exit 0
npm run check:tokens          → Token parity OK — 133 declarations across 4 token block(s) match
npm run check:palette         → Chart palette OK — 3 schemes, 13 scheme roles + 4 fixed tokens, 35–100% dimmer (step 5%), 1.04 tier floor
npm run check:settings        → Settings parity OK — 6 sections agree across tabs.ts, settings_window.rs, SettingsWindow.tsx and the pane barrel (default: appearance)
npm run check:telemetry       → Chart telemetry OK — lat 33°17.4′N · lon 118°16.2′W · zoom 09.0 · scale 1:970,000 · ruler 10 nm; HUD centered + pointer-events:none + tabular-nums + ch slots + --chart-hud-surface chrome; adaptive ResizeObserver nautical ruler; Badge reserved for warnings.
npm run build                 → settings parity 6; docs [SUCCESS] bundled 40 file(s), 0.88 MB; 91 modules transformed, built in 638 ms;
                                index-Cn01TGTf.css 109.87 kB · index-CkcX5I4C.js 1,396.88 kB
tauri:dev smoke               → 26 new log lines (1,385 → 1,411): dashboard window booted — http://localhost:1420/,
                                [chart] MapLibre map created, view centred on archive f9ad96db76ef5473 once,
                                style built (day), backdrop z4/2/6 267 B, chart z9/87/205 1,283 B;
                                0 ERROR/WARN/map-error/failed/CSP/external lines; controlled tree stopped afterwards
bundle audit                  → new selectors emitted; chart-view__controls + maplibre scale override gone;
                                no raw colour in .chart-scale/.ui-slider blocks; no mis-scoped .ui- selectors; JS carries Alt+Shift+B
CSS structure                 → theme.css / ui.css / App.css brace depth 0; no nesting outside keyframes
```

Note (environmental, recorded rather than hidden): the operator's live `tauri dev` tree was running
when this phase reached the smoke step (it held the debug binary — `mistakes.md` §24). It was
stopped, the authoritative smoke ran on a fresh controlled `npm run tauri:dev` session (baseline
1,385 → 1,411 lines, 0 bad lines), and the controlled tree was stopped again afterwards. The
operator's session is **not** restarted automatically.

