# Delegate-Mode Review — Phase 7 (S-52 Day / Dusk / Night palette & night-vision dimmer)

Alibaba Open Code Review **delegate mode** pass (`ocr delegate preview` / `ocr delegate rule`, no
LLM call) over the Phase 7 commit, followed by a host-agent review against the resolved rule set
and the sandbox constraints (tokens only in `theme.css`, no new primitive/dependency, no Rust,
protocol, archive, capabilities or V004 change).

- **Range reviewed:** commit `9963b94` (`feat(chart): S-52 day/dusk/night palette and night-vision
  dimmer`, parent `de805ca`).
- **Diff size:** `15 files changed, 1097 insertions(+), 148 deletions(-)` — **11 reviewable / 15
  total** (4 Markdown evidence files excluded as `unsupported_ext`: `.cline/rules/ui-standards.md`,
  `memory-bank/decisionLog.md`, `memory-bank/progress.md`, `tile-sandbox-eval/TODO.md`).
- **`ocr review --audience agent`** failed with the same environment error as Phases 0–6:
  `Error: resolve LLM endpoint: resolve OCR config file: provider "OpenRouter" is set but not
  configured in providers section`. The delegate commands ran instead.

## 1. Resolved scope (exact `ocr delegate preview` output)

```
ocr delegate preview --commit 9963b94 -b "RoutePro offline Tile Manager sandbox Phase 7: S-52 Day/Dusk/Night chart palette and night-vision dimmer in src/chartPalette.ts, src/chartStyle.ts, src/components/ChartView.tsx, the --chart-* token blocks in src/styles/theme.css + docs mirror, and the new scripts/check-chart-palette.mjs gate; no Rust files, protocol/bridge, archive, capabilities or V004 changes"

# Files (11 reviewable / 15 total)
- mode: commit
- commit: 9963b94
- total_insertions: 1097
- total_deletions: 148

  - `docs-site/src/css/tokens.css` [modified] +53/-0
  - `package.json` [modified] +1/-0
  - `scripts/check-chart-palette.mjs` [added] +236/-0
  - `scripts/check-token-parity.mjs` [modified] +2/-59
  - `scripts/css-blocks.mjs` [added] +66/-0
  - `src/App.css` [modified] +9/-0
  - `src/App.tsx` [modified] +3/-2
  - `src/chartPalette.ts` [added] +261/-0
  - `src/chartStyle.ts` [modified] +108/-54
  - `src/components/ChartView.tsx` [modified] +152/-29
  - `src/styles/theme.css` [modified] +68/-0
```

Excluded (unsupported_ext): `.cline/rules/ui-standards.md`, `memory-bank/decisionLog.md`,
`memory-bank/progress.md`, `tile-sandbox-eval/TODO.md`.

## 2. Resolved rules (exact `ocr delegate rule` groups)

```
### Rule Group 1: system / **/*.{ts,js,tsx,jsx,mjs,cjs,mts,cts}
Applies to:
- src/chartPalette.ts
- src/chartStyle.ts
- src/components/ChartView.tsx
- src/App.tsx
- scripts/check-chart-palette.mjs
- scripts/css-blocks.mjs
- scripts/check-token-parity.mjs
  (Typos · Dead Code · Code Quality · React Best Practices · Async Handling · Security)

### Rule Group 2: system / default
Applies to:
- src/styles/theme.css
- docs-site/src/css/tokens.css
- src/App.css
  (Correctness · Security · Performance · Maintainability · Test Coverage)

### Rule Group 3: system / **/package.json
Applies to:
- package.json
```

## 3. Findings

### Fixed in the follow-up commit

| # | Finding | Status |
|---|---|---|
| P1 | **React Best Practices / render side effect:** `ChartView.tsx` wrote `displayRef.current = display` during render. A ref write in a render body is a side effect and is not replay-safe under concurrent rendering. **Fix:** the sync moved into a `useLayoutEffect`, which still runs before the passive effects that build the style. | fixed |
| P2 | **Code Quality / unexplained type casts:** `applyStylePaint` passed `property as never, value as never` into MapLibre's generic `setPaintProperty` with no explanation, and `readChartPalette` filled `{} as ChartPalette`. **Fix:** both now carry a one-line reason (the generic cannot be narrowed over a dynamic key; the loop fills every role before the return). | fixed |

### Accepted, with the reason recorded

| Concern | Verdict |
|---|---|
| `applyStylePaint` iterates every layer's `paint` and re-sets properties that did not change | accepted — the builder is the single source of the id→paint mapping, so pushing all of it cannot drift from `buildChartStyle`; ~15 layers × 2–4 properties and `setPaintProperty` is GPU-cheap with no tile or glyph work |
| `displayRef` still read by the style effect (a missing-dep look) | accepted — the ref is the deliberate mechanism that keeps `setStyle` out of the dimmer path; it is now synced in a layout effect, so the value is never stale when the effect runs |
| Day `--chart-*` defaults live in `:root` rather than a `[data-chart-scheme="day"]` block | accepted — `:root` is the cascade fallback when the attribute is absent, so a chart can never paint `transparent` because the attribute was not set yet (`check:palette` asserts every role resolves in all three schemes) |
| `scripts/check-chart-palette.mjs` carries `#000000` / `#ffffff` endpoint constants | accepted — test endpoints (the two ends `ensureContrast` may move a colour to), not agent colours, and in a gate script rather than `src/` |
| A floor is `min(floor, contrast the table already measures)` | accepted and documented — several S-52 roles sit below their floor on the tabulated scheme (day `CHYLW` 1.13:1, night `CHRED` 1.25:1); the floor is a ceiling on dimming, not a licence to repaint the standard |
| Night clamps the dimmer to Full, so a preset chosen at dusk is lost when passing through night | accepted — the clamp is honest and visible (control disabled + note); remembering a preset behind the operator's back would hide the state |
| Dusk/night text ink differs from S-52's `CHBLK`/`CHGRD` | accepted and recorded — S-52's dusk/night inks are near-black on a near-black sea (`textColor` in chartplotter's `s52-style.mjs` is the precedent); `check:palette` enforces text ≥ 4.5:1 |
| The gate re-reads `theme.css` block structure | accepted — the parser is shared through `scripts/css-blocks.mjs`, which `check-token-parity.mjs` now imports |

## 4. What passed cleanly

- **JS/TS (Group 1):** no `var`, no `==`/`!=`, no `any`, no nested ternary, no inline `style`, no
  `innerHTML` / `eval` / `document.write`, no prototype mutation, no secret, no async code added,
  no component declared inside a component, no `setTimeout`-as-string. The paint effect's cleanup
  cancels the rAF and calls `map.off("idle", run)`.
- **CSS (Group 2):** every block parses (both gates read them); braces balanced; `check:tokens`
  **130 declarations across 4 token blocks** match the docs mirror; no colour literal was added
  outside `theme.css` / `tokens.css`; the new `.chart-view__controls` rule is layout-only and
  references tokens only.
- **package.json (Group 3):** no dependency added; the new `check:palette` script runs `node`
  only (no undeclared tool).
- **Purity / M1:** `buildChartStyle` is still pure over `(chart, backdrop, coverage, palette)`;
  `setStyle` is called only in the `[status, scheme]` effect and on mount; the paint-only effect
  never calls `setStyle`, `jumpTo`, `fitBounds` or `applyTheme`; `shownArchiveRef` / `jumpTo` are
  unchanged.
- **Scope guardrails:** no `src-tauri/`, `V004`, `capabilities/default.json`, `chartProtocol.ts`,
  `chart.ts`, `AppSettings` or `src/types.ts` change; no new dependency, capability, token family
  outside `--chart-*`, or UI primitive.
- **The gate earned its place:** `check-chart-palette.mjs` caught two defects before the commit —
  the ink-restore loop overwrote the re-contrasted text, and a 0.5-luminance threshold gave the
  night ink a light halo. Both are fixed in `9963b94`.

## 5. Verification after the fix

```
npx tsc --noEmit            → exit 0
node scripts/check-chart-palette.mjs
                            → Chart palette OK — 3 schemes, 12 scheme roles + 4 fixed tokens,
                              3 dimmer presets, 1.04 tier floor
npm run check:tokens        → Token parity OK — 130 declarations across 4 token block(s) match
npm run check:settings      → Settings parity OK — 6 sections agree
npm run build (vite step)   → 86 modules, built in 590 ms; index-BSguaPc6.js 1,383.11 kB;
                              CSS 103.30 kB unchanged
```

The `npm run tauri:dev` smoke result from `9963b94` stands: 26 new log lines, `style built for
archive f9ad96db76ef5473 (day)`, `view centred` once, tile `z9/87/205` (1,283 B), backdrop
`z4/2/6` (267 B), **0** ERROR/WARN/map-error/failed/CSP/external lines.

## 6. Still owed to an operator (Rule 6 — no browser or input harness)

- **Click-through:** cycle Day → Dusk → Night and the dimmer presets; expect one
  `[chart] palette applied scheme=… brightness=…` line per change and **no** repeated
  `view centred on archive` line (M1).
- Day / Dusk / Night side-by-side at `z9`, `z13`, `z14`.
- Hazard and navaid rim legibility at **night** (the rim floor is 2.00:1 on black).
- Dimmer minimum (`60%`) on each scheme — the day sheet re-inks its labels light once the sea is
  dimmed far enough; confirm the halo follows.
- Packaged `npm run tauri build` (not run; no Rust change, so the previous packaged result is
  expected to hold).

