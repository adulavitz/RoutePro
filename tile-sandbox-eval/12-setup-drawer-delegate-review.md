# Delegate-Mode Review — Phase 9 (Left floating setup drawer)

Alibaba Open Code Review **delegate mode** pass (`ocr delegate preview` / `ocr delegate rule`, no
LLM call) over the Phase 9 workspace change, followed by a host-agent review against the resolved
rule set and the sandbox constraints (tokens only in `theme.css`, no new dependency or UI primitive,
no Rust/IPC/capability/`AppSettings`/token change, `ChartDisplay` local to `ChartView`).

- **Range reviewed:** workspace changes (pre-commit, `mode: workspace`), base `f2706b1`.
- **Diff size:** `526 insertions(+), 29 deletions(-)` — **4 reviewable / 4 total** (the Markdown
  rule/memory/TODO records were not yet in the diff and are excluded as `unsupported_ext` anyway).
- **`ocr review --audience agent`** failed with the same environment error as Phases 0–8.1:
  `Error: resolve LLM endpoint: resolve OCR config file: provider "OpenRouter" is set but not
  configured in providers section`. The delegate commands ran instead.

## 1. Resolved scope (exact `ocr delegate preview` output)

```
ocr delegate preview -b "RoutePro offline Tile Manager sandbox Phase 9: left floating setup drawer — ContextDrawer side/placement/width variants, new SetupDrawer with 3-state reducer (closed/rail/section), pointer-capture edge handle, Escape ladder, focus restoration, stub sections, mounted in ChartView map-frame; App.css token-only variants; no Rust/IPC/capability/AppSettings/token changes"

# Files (4 reviewable / 4 total)

- mode: workspace
- total_insertions: 526
- total_deletions: 29

  - `src/App.css` [modified] +101/-0
  - `src/components/ChartView.tsx` [modified] +5/-0
  - `src/components/ContextDrawer.tsx` [modified] +95/-29
  - `src/components/SetupDrawer.tsx` [added] +325/-0
```

## 2. Resolved rules (exact `ocr delegate rule` groups)

```
ocr delegate rule src/App.css src/components/ChartView.tsx src/components/ContextDrawer.tsx src/components/SetupDrawer.tsx

### Rule Group 1: system / default
- src/App.css
  (Correctness · Security · Performance · Maintainability · Test Coverage)

### Rule Group 2: system / **/*.{ts,js,tsx,jsx,mjs,cjs,mts,cts}
- src/components/ChartView.tsx
- src/components/ContextDrawer.tsx
- src/components/SetupDrawer.tsx
  (Typos · Dead Code · Code Quality · React Best Practices · Async Handling · Security)
```

## 3. Findings

### Fixed (host pass, before the commit)

| # | Finding | Status |
|---|---|---|
| P1 | **Nested ternaries (TS Code Quality):** `ContextDrawer`'s header selection was a nested ternary in JSX (`header === undefined ? … : header === null ? …`) and `SetupDrawer` selected its width with a nested ternary — both forbidden by the resolved rule set. **Fix:** an explicit `let headerRow` if/else chain in `ContextDrawer`, and a pure `drawerWidthFor(level, railMode)` helper in `SetupDrawer`. | fixed |

### Accepted, with the reason recorded

| Concern | Verdict |
|---|---|
| Focus targets use `document.getElementById` instead of refs | accepted — `Button` is a plain function component with no `forwardRef`; stable ids (`setup-drawer`, `setup-drawer-handle`, `data-setup-section`) are module constants and every query runs inside a `useEffect`, never during render. |
| Window `keydown` listener for Escape | accepted — attached only while the drawer is open (`state.level !== "closed"`), reacts to Escape alone and skips `event.defaultPrevented`, so MapLibre's arrow / +/− pan-zoom keys and any inner control's own Escape handling are untouched; cleanup removes the listener. |
| 8 px drag threshold + `suppressClickRef` | accepted — the click/drag boundary is a structural interaction constant (not a business value); the drag decision happens on `pointerup` and the suppress flag consumes the follow-up `click` so one gesture cannot toggle twice. |
| Structural widths 56 / 224 / 320 px and 12 × 72 px handle in `App.css` | accepted — documented layout geometry, the same latitude the existing 56/224/420/720/72 px and `--chart-hud` structural values take; no token added. |
| Stub sections carry text only | accepted — honest placeholders (Rule 8); no fake switches, inputs or data access, and `ChartDisplay` remains local to `ChartView` per the confirmed decision. |
| `data-setup-section` on rail entries | accepted — the focus-restoration hook for stepping back from a section; hyphenated data attributes pass through `Button`'s rest spread onto the native button. |

## 4. What passed cleanly

- **JS/TS (Group 2):** no `var`, no `==`/`!=`, no `any`, no nested ternaries after the fix, no
  inline `style`, no `innerHTML` / `eval` / `document.write`, no secret, no component declared inside
  a component (the rail header is a JSX value, not a component), no render side effects (all DOM
  reads/focus calls live in `useEffect`, pointer state in refs), every effect has cleanup where it
  subscribes, and the reducer is pure over a closed action union.
- **CSS (Group 1):** all three authored sheets are flat and brace-balanced; the new rules use
  tokens only (0 raw colour literals across the 20 new rules); every width modifier is gated on
  `--open` by the component; the overlay anchors to the positioned parent (`inset-block: 0`, left
  creates the border radius); the left grip mirror keeps the 24 px+ hit target; the existing
  `prefers-reduced-motion` rule still covers `.context-drawer` transitions.
- **Rules & surfaces:** `ui-standards.md` §1 (class list) and §4d (`ContextDrawer` variants +
  `SetupDrawer` row, mounted-by-`ChartView` exception) and `MASTER_GUARDRAILS.md` Rule 7 updated.
- **Scope guardrails:** no `src-tauri/`, migration, capability, `AppSettings`, dependency or token
  change; `check:tokens` remains **133 declarations across 4 blocks**; `ChartDisplay` stays local to
  `ChartView`; no external browser (Rule 6).

## 5. Verification (exact)

```
npx tsc --noEmit              → exit 0
npm run check:tokens          → Token parity OK — 133 declarations across 4 token block(s) match
npm run check:palette         → Chart palette OK — 3 schemes, 13 scheme roles + 4 fixed tokens, 3 dimmer presets, 1.04 tier floor
npm run check:settings        → Settings parity OK — 6 sections agree across tabs.ts, settings_window.rs, SettingsWindow.tsx and the pane barrel (default: appearance)
npm run check:telemetry       → Chart telemetry OK — lat 33°17.4′N · lon 118°16.2′W · zoom 09.0 · scale 1:970,000; HUD centered + pointer-events:none + tabular-nums + ch slots + --chart-hud-surface chrome; nautical ScaleControl styled from the same tokens; Badge reserved for warnings.
npm run build                 → 89 modules transformed, built in 588 ms; index-CQAYLiEe.css 107.77 kB; index-D597bM5d.js 1,395.70 kB; docs 40 files / 0.88 MB
tauri:dev smoke               → 26 new log lines (1,165 → 1,191); dashboard window booted; MapLibre map created;
                                view centred once; style built for archive f9ad96db76ef5473 (day); chart tile z9/87/205 1,283 B;
                                backdrop z4/2/6 267 B; 0 ERROR/WARN/map-error/failed/CSP/external
```

Note (environmental, recorded rather than hidden): the operator's live `tauri dev` session was
running when this phase started (it held the debug binary — `mistakes.md` §24). It was stopped, the
authoritative smoke ran on a fresh controlled `npm run tauri:dev` session (baseline 1,165 → 1,191
lines, 0 bad lines), and the tree was stopped again afterwards.
