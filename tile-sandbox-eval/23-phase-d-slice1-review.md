# Phase D Slice 1 Delegate Review — Canvas Sounding Unit Conversion & Overlap-Aware Chart Scaling (2026-12-22)

Scope: `src/chartPreset.ts` (`ChartPreset.sounding`, `normalizeSoundingDisplay`,
`stylePresetFromSettings` reading `units_depth` + `round_soundings`, `stylePresetKey` suffix,
`depthLabelExpression`, `usableDepthFilter`, `DEPTH_VALUE_MISSING`), `src/chartTelemetry.ts`
(`DEFAULT_SOUNDING_DISPLAY`), `src/chartStyle.ts` (MVT `soundg-label` / `depcnt-label`),
`src/chartMltStyle.ts` (`mlt-soundings-label`), `src/components/ChartView.tsx` (sounding read from
the preset, `roundSoundings` prop removed), `src/App.tsx` (preset memo reads the two sounding
settings), `src/chartViewSwitch.ts` (`SUBSTANTIAL_VIEWPORT_SHARE`, `viewportCoverageShare`, the
rule-2b seam admission in `pickChartForView`), `src/chartMltBackdrop.ts` (doc note),
`scripts/check-chart-{view,display,telemetry}.mjs`, the rule surfaces (`MASTER_GUARDRAILS.md` Rule
7, `.cline/rules/{ui,tauri}-standards.md`, `AGENTS.md`), the four stale "tile labels stay in the
archive's unit" UI/TS docs.

## Tool runs

- `ocr review` unavailable in this environment: `Error: resolve LLM endpoint: resolve OCR config
  file: provider "OpenRouter" is set but not configured in providers section` (same failure as
  Phases 14 / 15 / B / C).
- `ocr delegate preview` → **10 reviewable files, +441 / −37**.
- `ocr delegate rule <files>` → the system TS/JS/TSX group (the diff carries no Rust); applied by
  self-review over the whole diff.
- Gates after the fixes: `cargo test --lib` **247 passed / 0 failed / 2 ignored**; `cargo check
  --all-targets` 0 warnings; `npx tsc --noEmit` 0; `check:view` **284**; `check:display` **294**;
  `check:telemetry` OK; `check:palette` / `check:tokens` 145/4 / `check:symbols` / `check:catalog` /
  `check:settings` 6 OK; `npm run build` exit 0; `git diff --check` clean.

## Design notes (measured, not assumed)

1. **Canvas sounding numerals.** `units_depth` + `round_soundings` now travel inside the S-52
   preset (`ChartPreset.sounding`) — one source for the canvas labels, the status strip and the
   chart feature inspector, and `stylePresetKey` carries the unit/rounding so a change is a
   `reconcile` style rebuild (a canvas numeral change cannot be a paint-only pass).
   `depthLabelExpression` builds the `text-field`: metres as encoded (`to-string` of the value) or
   rounded (`round`), feet through the exact `METRES_PER_FOOT` (0.3048) with one decimal trimmed by
   `round(x × 10) / 10` — this style-spec's `round` takes no decimal-places argument (verified in
   `@maplibre/maplibre-gl-style-spec`: `round: [NumberType, [NumberType]]`), so the decimal is
   arithmetic.  `usableDepthFilter` admits a numeric attribute **or** a numeric string
   (`to-number`) and excludes a missing / null / non-numeric one through the `-1` sentinel, so a
   depth-less feature is skipped instead of printing `null` or a fabricated zero.
2. **The LOOP seam.** `pickChartForView` ranked centre-containing archives only; an adjacent finer
   MLT cell straddling the view was never a candidate.  Rule 2b adds MLT cells whose own bounds
   cover at least `SUBSTANTIAL_VIEWPORT_SHARE` (a third) of the viewport to the candidate pool —
   the existing band-priority → smallest-extent → active tie-break then decides, so a finer band
   wins and a same-band tie still keeps the active archive (no ping-pong: after the switch the
   centre-containing coarse cell is still in the pool and still loses on band).  **MLT only** — an
   MVT switch has no underlay to cover the gap a finer cell leaves, so an MVT neighbour never takes
   over (gate-asserted).
3. **`pickMltBackdrop` inspected — no centre bias to fix.** The underlay decision takes no centre
   input at all: it ranks candidates by viewport containment → overlap → band priority → extent →
   id, and requires the candidate to be coarser than the active row.  What the seam change needed
   was proof that the *post-switch* plan still fills the view: the new `check:display` fixture
   asserts the switch targets the finer cell, the coarse cell becomes the `mlt-backdrop` underlay,
   `sources` stays `chart,mlt-backdrop,chart-coverage` (two MLT sources, never more) and the next
   evaluation keeps the finer cell.  Click-to-inspect isolation is unchanged (`CHART_INSPECT_SOURCE
   = "chart"`; the existing test still rejects the `mlt-backdrop` hits).

## Self-review findings (fixed before checkpoint)

1. **`chartPreset.ts` imported `type { FilterSpecification } from "maplibre-gl"`** — `check:display`
   forbids even a type import of MapLibre in a pure module (`/from "maplibre-gl"/`).  `usableDepthFilter`
   now returns `unknown` and the three call sites cast (chartStyle's `FilterSpecification`, the MLT
   module's own), keeping the preset module MapLibre-free.
2. **Six stale "the chart's own labels stay in the archive's unit" claims** — `.cline/rules/ui-standards.md`
   §7.1, `src/chartTelemetry.ts`'s module note, `types.ts`'s `round_soundings` doc, the
   `SetupDepthsSection` header and its `Soundings in feet` description, and the Settings → Appearance
   hint.  All rewritten to say the canvas soundings/contours convert with the same preset field.
3. **Two module headers + one rule surface out of date** — `chartPreset.ts` said "three rules"
   without the sounding rule (now four), `chartMltStyle.ts` still documented the old numeric-only
   MLT sounding filter, and `MASTER_GUARDRAILS.md` Rule 7 / `tauri-standards.md` Rule 7 / `AGENTS.md`
   did not name the canvas conversion.
4. **MVT label wiring was not gate-enforced** — four `chartStyle.ts` source needles added to
   `check:view` (`depthLabelExpression` for `VALDCO` and `DEPTH`, `usableDepthFilter` for both).

## Checked, no finding

- **Fallbacks** — a missing preset `sounding` answers `{ m, false }`; an unknown unit answers `m`; a
  non-boolean `round_soundings` answers `false`; a numeric string depth converts; a garbage or
  absent depth is filtered out (never a printed `0`).
- **Plan/diff semantics** — a sounding-unit change is a `reconcile` rebuild, brightness stays
  paint-only, the default preset keeps the identical plan key (existing fixtures unchanged).
- **Seam stability** — deterministic, idempotent, no oscillation (switch → keep on the next
  evaluation), the zoom-band fit still gates a candidate, a corner-clipping cell stays below the
  share threshold, an unreadable viewport keeps the old centre-only rule.
- **Concurrency** — the plan's source list is unchanged (≤ 4 sources, ≤ 2 MLT vector sources); the
  seam fixture is part of the `check:display` invariant matrix (I1–I10).
- **No Rust / migration change** — the sounding settings already existed (Phase B); `cargo test
  --lib` stays 247 and no migration file is touched.

## Result

No remaining findings from self-review.  Not covered live: the operator visual pass — feet
soundings/contours on an MLT and an MVT chart, a unit toggle rebuilding the style, and a LOOP-seam
pan crossing the cell boundary (the dev tree was stopped for the Cargo gates and must be
restarted); `npm run tauri build`.

## Deferred to later Phase D commits (as instructed)

- Class-level Base/Standard filters for the coarse MLT source-layers (`lines`, `point_symbols`,
  `text`) and the `SEGMENT *` light-sector text suppression.
- Mariner toggles: plain vs symbolized boundaries, simplified vs paper-chart point symbols,
  `show_full_sector_lines`, `text_names` / `show_light_descriptions` / `text_other`,
  `show_overscale` (upper-right translucent/opaque toast), Pipelines & Cables on/off.
- Oil & Gas lease-area / block-chart transparent inspectable overlay (plus the future Weather view
  mode).
