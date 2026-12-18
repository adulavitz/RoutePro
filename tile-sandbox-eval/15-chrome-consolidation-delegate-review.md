# Delegate-Mode Review — Phase 12 (Chrome Consolidation & Setup Audit)

Alibaba Open Code Review **delegate mode** pass (`ocr delegate preview` / `ocr delegate rule`, no
LLM call) over the Phase 12 workspace change, followed by a host-agent review against the resolved
rule set and the sandbox constraints (tokens only in `theme.css`, no new dependency, no capability
or token change, the 35% brightness floor, Night lock and `Alt+Shift+B` bailout intact).

- **Range reviewed:** workspace changes (pre-commit, `mode: workspace`), base `6c4e38b` (Phase 11 +
  cascade fix).
- **Diff size:** `614 insertions(+), 310 deletions(-)` — **17 reviewable / 24 total** (seven
  Markdown rule/memory/doc files excluded as `unsupported_ext`; the deleted `MainHeader.tsx`
  excluded as `deleted`).
- **`ocr review --audience agent -b "Phase 12 chrome consolidation review"`** failed with the
  recorded environment error (verbatim):
  `Error: resolve LLM endpoint: resolve OCR config file: provider "OpenRouter" is set but not configured in providers section`.
  The delegate commands ran instead.

## 1. Resolved scope (`ocr delegate preview`)

```text
# Files (17 reviewable / 24 total)

- mode: workspace
- total_insertions: 614
- total_deletions: 310

~~- `.cline/rules/ui-standards.md` [modified] +25/-23 (excluded: unsupported_ext)~~
~~- `AGENTS.md` [modified] +1/-1 (excluded: unsupported_ext)~~
~~- `README.md` [modified] +3/-4 (excluded: unsupported_ext)~~
~~- `docs-site/docs/user-help/getting-started.md` [modified] +9/-7 (excluded: unsupported_ext)~~
~~- `docs-site/docs/user-help/using-the-dashboard.md` [modified] +19/-16 (excluded: unsupported_ext)~~
~~- `docs-site/docs/user-help/verification.md` [modified] +1/-1 (excluded: unsupported_ext)~~
  - `scripts/check-chart-palette.mjs` [modified] +47/-1
  - `scripts/check-chart-telemetry.mjs` [modified] +65/-3
  - `src-tauri/src/lib.rs` [modified] +3/-1
  - `src-tauri/src/settings.rs` [modified] +119/-6
  - `src/App.css` [modified] +3/-30
  - `src/App.tsx` [modified] +131/-49
  - `src/SettingsWindow.tsx` [modified] +1/-0
  - `src/chartPalette.ts` [modified] +9/-0
  - `src/components/AppShell.tsx` [modified] +1/-2
  - `src/components/ChartView.tsx` [modified] +43/-22
~~- `src/components/MainHeader.tsx` [deleted] +0/-81 (excluded: deleted)~~
  - `src/components/SetupDisplaySection.tsx` [modified] +11/-2
  - `src/components/SetupDrawer.tsx` [modified] +24/-20
  - `src/components/UnitConverterModal.tsx` [modified] +9/-14
  - `src/components/settings/AppearancePane.tsx` [modified] +30/-2
  - `src/components/SetupWorkspaceSection.tsx` [added] +53/-0
  - `src/status.tsx` [modified] +1/-1
  - `src/types.ts` [modified] +0/-0
```

Background line given to the delegate:
`RoutePro offline Tile Manager sandbox Phase 12 (chrome consolidation): top header bar MainHeader
retired and deleted (app__topbar/title CSS removed), its settings/help/archive actions moved into
SetupDrawer Workspace section (SetupWorkspaceSection.tsx); chart display scheme+brightness persisted
in AppSettings (Rust chart_scheme/chart_brightness with serde defaults, 35% floor clamp, Night lock,

## 3. Host-agent review findings

| # | Finding | Severity | Verdict |
| --- | --- | --- | --- |
| 1 | `App.tsx` status effect used a nested ternary (`error ? … : offlinePreview ? … : null`) — the resolved rule set bans nested ternaries | P1 | **Fixed** — early-return `postMessage` for the error branch plus a flat `postIdle` call |
| 2 | The settings error went through `postIdle`, which skips while a surface holds an `active` step — an error could be hidden behind an in-flight message | P1 | **Fixed** — errors post unconditionally through `postMessage`; idle/offline state still merges via `postIdle` |
| 3 | `openSettings` failure set persistent `error` state with no dismiss path once the header notices were retired | P2 | **Fixed** — failure now pushes a persistent danger `Toast` in the corner region (same contract as `openDocs`); status-bar errors clear on the next successful save |
| 4 | `MainHeader` deletion could leave documented snippets dangling | P3 | **Fixed** — `AppShell.tsx`, `UnitConverterModal.tsx`, `status.tsx`, `AGENTS.md`, `README.md`, `ui-standards.md` §4d and the three user-help pages updated in the same change |
| 5 | StrictMode double-mount logs `[chart] MapLibre map created` twice in the dev smoke | — | Accepted with reason (pre-existing dev-only StrictMode behaviour, recorded in review 14) |
| 6 | Brightness slider persists on a 200 ms trailing debounce — closing the window inside the window loses the last value | — | Accepted with reason: the local value applies immediately (paint-only), every settled value persists once and the reply is adopted; a per-step write would be a write queue and a reply race |

## 4. Verified gates (after fixes)

```text
npx tsc --noEmit              → exit 0
npm run check:tokens          → Token parity OK — 133 declarations across 4 token block(s) match
npm run check:palette         → Chart palette OK — 3 schemes, 13 scheme roles + 4 fixed tokens, 35–100% dimmer (step 5%), 1.04 tier floor; themeForScheme day→light, dusk/night→dark mirrored in settings.rs
npm run check:settings        → Settings parity OK — 6 sections agree across tabs.ts, settings_window.rs, SettingsWindow.tsx and the pane barrel (default: appearance)
npm run check:telemetry       → Chart telemetry OK — retired header (app__topbar) gone; persisted display + derived UI theme; SetupDrawer Workspace section wired
npm run build                 → 91 modules transformed; index-CWamiG8a.css 109.14 kB; index-w7nybucD.js 1,400.01 kB; docs 40 files / 0.88 MB
cargo check --all-targets     → exit 0, zero warnings
cargo test --lib              → 134 passed, 0 failed, 2 ignored (129 → 134: five new settings tests)
CSS structure                 → theme depth 1, ui/App depth 2, braces balanced
bundle audit                  → retired .app__topbar/.app__title/.chart-view__bar/.chart-view__note/.app__statusbar__mode absent; no mis-scoped .ui- selectors; MainHeader absent from JS
tauri:dev smoke               → 25 new lines (2,055 → 2,080), 0 ERROR/WARN/map-error/failed/CSP/external; controlled tree stopped
```

theme derived from scheme: day->light dusk/night->dark) and UI theme integrated via themeForScheme /
theme_for_scheme; ChartView takes persisted display + chrome callbacks; Appearance pane uses
RadioGroup scheme; Setup modal audit trims WRT + Vessel stub; gates/memory/docs updated`.

## 2. Resolved rules (`ocr delegate rule` groups)

- **Rule Group 1:** `system / **/*.{ts,js,tsx,jsx,mjs,cjs,mts,cts}` — JS/TS quality, dead code,
  nested-ternary ban, async handling, React hook rules, inner-component ban.
- **Rule Group 2:** `system / default` — `src/App.css` (correctness / security / performance).
