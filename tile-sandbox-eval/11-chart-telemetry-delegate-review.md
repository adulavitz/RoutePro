# Delegate-Mode Review — Phase 8 (Instrument-panel & telemetry conventions)

Alibaba Open Code Review **delegate mode** pass (`ocr delegate preview` / `ocr delegate rule`, no
LLM call) over the Phase 8 workspace change, followed by a host-agent review against the resolved
rule set and the sandbox constraints (tokens only in `theme.css`, no new primitive/dependency, no
Rust, protocol, archive, capabilities or V004 change).

- **Range reviewed:** workspace changes (pre-commit, `mode: workspace`), base `4210cad`.
- **Diff size:** `707 insertions(+), 21 deletions(-)` — **6 reviewable / 9 total** (3 Markdown rule
  files excluded as `unsupported_ext`: `.cline/rules/tauri-standards.md`,
  `.cline/rules/ui-standards.md`, `MASTER_GUARDRAILS.md`).
- **`ocr review --audience agent`** failed with the same environment error as Phases 0–7:
  `Error: resolve LLM endpoint: resolve OCR config file: provider "OpenRouter" is set but not
  configured in providers section`. The delegate commands ran instead.

## 1. Resolved scope (exact `ocr delegate preview` output)

```
ocr delegate preview -b "RoutePro offline Tile Manager sandbox Phase 8: instrument-panel & telemetry conventions — chart facts bar as telemetry text, floating cursor HUD (rAF, pointer-events none, --chart-* tokens), zero-reflow status bar slots, new src/chartTelemetry.ts + scripts/check-chart-telemetry.mjs, ui-standards §7; no Rust/protocol/archive/capability/V004 changes"

# Files (6 reviewable / 9 total)
- mode: workspace
- total_insertions: 707
- total_deletions: 21
  - `package.json` [modified] +1/-0
  - `src/App.css` [modified] +131/-0
  - `src/components/AppStatusBar.tsx` [modified] +5/-2
  - `src/components/ChartView.tsx` [modified] +117/-13
  - `scripts/check-chart-telemetry.mjs` [added] +284/-0
  - `src/chartTelemetry.ts` [added] +112/-0
```

Excluded (unsupported_ext): `.cline/rules/tauri-standards.md`, `.cline/rules/ui-standards.md`,
`MASTER_GUARDRAILS.md`.

## 2. Resolved rules (exact `ocr delegate rule` groups)

```
### Rule Group 1: system / **/package.json
- package.json
### Rule Group 2: system / default
- src/App.css
  (Correctness · Security · Performance · Maintainability · Test Coverage)
### Rule Group 3: system / **/*.{ts,js,tsx,jsx,mjs,cjs,mts,cts}
- src/components/AppStatusBar.tsx
- src/components/ChartView.tsx
- scripts/check-chart-telemetry.mjs
- src/chartTelemetry.ts
  (Typos · Dead Code · Code Quality · React Best Practices · Async Handling · Security)
```

## 3. Findings

### Fixed

| # | Finding | Status |
|---|---|---|
| P1 | **Test coverage / vacuous assertion:** `check-chart-telemetry.mjs` asserted `chartView.includes("requestAnimationFrame")`, which is already true because of the Phase 7 dimmer effect — the gate proved nothing about the HUD's rAF coalescing. **Fix:** anchored the check on the HUD's own frame variable, `/hudFrame\s*=\s*requestAnimationFrame\(/`. | fixed |

### Accepted, with the reason recorded

| Concern | Verdict |
|---|---|
| HUD updates write `textContent` through refs instead of React state | accepted — the React rule prohibits *render* side effects; this is an event-driven rAF callback. A state update per mousemove would re-render `ChartView` and re-run its style-owning effects; the slot JSX children never change between renders, so React does not overwrite the ref write. |
| `map.on("mousemove")` / `map.on("mouseout")` are not individually removed | accepted — `map.remove()` in cleanup drops every map listener, the same pattern the pre-existing `error` listener uses; `cancelAnimationFrame(hudFrame)` is explicit. |
| Gate script carries a local `ruleBody()` instead of reusing `scripts/css-blocks.mjs` | accepted — `parseDeclarations` in `css-blocks.mjs` parses `--*` custom-property declarations only and cannot read normal declarations; `stripComments` is still imported from it. |
| `chartTelemetry.ts` carries `156543.03392`, `85.05112878`, `96` dpi | accepted — documented Web Mercator constants and the CSS reference density the representative fraction is quoted at; no agent colour or business string. |
| Four explicit `.chart-hud__field` JSX blocks instead of a mapped array | accepted — each slot has its own ref; a map would need a ref table and lose the direct ref typing for no gain. |
| Latitude degree padding decided by `limit > 90` | accepted — 2-digit latitude, 3-digit longitude; the gate asserts exact lengths (9 / 10) over in-range samples. |

## 4. What passed cleanly

- **JS/TS (Group 3):** no `var`, no `==`/`!=`, no `any`, no nested ternary, no inline `style`, no
  `innerHTML` / `eval` / `document.write`, no prototype mutation, no secret, no component declared
  inside a component; the new effect cleanup cancels the rAF and removes its `move` listener; the
  pure module has no DOM, no MapLibre, no logging and no state.
- **CSS (Group 2):** all three authored sheets are flat and brace-balanced (structure check clean);
  `--chart-*` / theme tokens only (no hex/rgb literal in `.chart-hud`); `check:tokens` remains
  **130 declarations across 4 token blocks** (no token added).
- **package.json (Group 1):** no dependency added; `check:telemetry` runs `node` only.
- **Conventions applied:** facts bar has zero read-only `Badge`s (3 warning `Badge`s remain);
  status-bar mode readout is plain text; `tabular-nums` + `ch` slots on the HUD and status-bar
  numerics; HUD `pointer-events: none`, edge-inset, `aria-hidden`, rAF-coalesced, sibling of the
  MapLibre container.
- **Scope guardrails:** no `src-tauri/`, `V004`, `capabilities/default.json`, `chartProtocol.ts`,
  `chart.ts`, `src/types.ts` or `AppSettings` change; no new dependency, capability, token or UI
  primitive; no external browser (Rule 6).

## 5. Verification after the fix

```
npx tsc --noEmit              → exit 0
npm run check:telemetry       → Chart telemetry OK — lat 33°17.4′N · lon 118°16.2′W · zoom 09.0 · scale 1:970,000
npm run check:tokens          → Token parity OK — 130 declarations across 4 token block(s) match
npm run check:palette         → Chart palette OK — 3 schemes, 12 scheme roles + 4 fixed tokens, 3 presets, 1.04 tier floor
npm run check:settings        → Settings parity OK — 6 sections agree
npm run build                 → 87 modules, built in 796 ms; index-CVAWTUyN.css 105.30 kB; index-D3EMSQXr.js 1,386.60 kB
cargo check --all-targets     → exit 0, zero warnings
cargo test --lib              → 129 passed; 0 failed; 2 ignored (last recorded count: 129 / 2)
tauri:dev smoke               → 26 new log lines; dashboard booted; style built for archive … (day);
                                0 ERROR/WARN/map-error/failed/CSP/external
```

Note (environmental, recorded rather than hidden): the operator's already-running `tauri dev`
session hot-reloaded the edits mid-way; while the `ChartView` JSX edit had landed but the import
edit had not, Vite HMR logged one transient `ReferenceError: TELEMETRY_PLACEHOLDER is not defined`.
The next reload (02:40:27) booted cleanly, and the authoritative controlled smoke above was run on
a fresh session (baseline → +26 lines, 0 bad lines). The same running app also blocks
`cargo check --all-targets` in the `tauri-build` script (`os error 32` on the resource copy); stop
the dev tree before the Rust gates — recorded in `memory-bank/mistakes.md` §24.

## 6. Still owed to an operator (Rule 6 — no browser or input harness)

- **Visual pass:** open the chart surface and confirm the facts row reads as plain text with
  hairline dividers + the teal soundings lamp (no pills), the cursor capsule sits bottom-left over
  the map and updates lat/lon while moving the pointer, zoom/scale follow pan/zoom, and the capsule
  is click-through (pan/zoom work underneath it).
- Day / Dusk / Night: the capsule re-themes with the chart scheme (not the window theme) and stays
  legible at Night (ink `--chart-text` on `--chart-sea`).
- Dimmer at 60%: HUD and status bar stay at full calibration by design (the dimmer repaints the map
  layers only).
- Long-value stability: status bar counter (`3 of 10` → `10 of 10`) and theme (`dark` → `light`)
  must not shift their neighbours.
- Packaged `npm run tauri build` not re-run (no Rust change; the packaged path is expected to hold).

