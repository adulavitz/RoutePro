# Phase D Slice 2 Delegate Review — MLT Class-Level Display-Category Filtering & SEGMENT Legend Suppression (2026-12-22)

Scope: `src/chartPreset.ts` (`MLT_BASE_HIDDEN_CLASSES`, `MLT_SEGMENT_LABEL_PREFIX`,
`classHiddenFilter`, `segmentLegendFilter`; the layer-category doc rewritten), `src/chartMltStyle.ts`
(`baseClassFiltered` on `mlt-lines-solid/dashed` and `mlt-point-symbols(-icons)`, the `mlt-text`
filter), `scripts/check-chart-view.mjs` (section 9), `MASTER_GUARDRAILS.md` Rule 7,
`.cline/rules/tauri-standards.md` Rule 7, `AGENTS.md` row.

## Measurement (not recalled)

331 installed MLT archives (from `chart_archives` + the PMTiles header `tile_type`); a throwaway
read-only script (`.dev/`, gitignored) decoded **24 archives across every band** — overview 1,
general 2, coastal 6, approach 6, harbour 9 — at two centre tiles each with `@maplibre/mlt`'s
`decodeTile` over `pmtiles tile` output: **5,637 features**, plus an earlier 9-archive / 2,699-
feature pass.  Measured per source-layer:

- `lines` (33 classes): LNDARE 572, COALNE 416, **PIPSOL 242**, RIVERS 192, M_QUAL 94, DEPCNT 91,
  CTNARE 49, FAIRWY 42, ADMARE 36, LAKARE 22, BRIDGE 20, TESARE 20, PIPARE 20, DMPGRD 19, OBSTRN
  17, SLCONS 15, CONZNE 12, M_NSYS 12, ACHARE 12, PILBOP 12, DRGARE 11, DYKCON 10, COSARE 9,
  EXEZNE 8, **CBLOHD 8**, CANALS 5, **CBLSUB 5**, MIPARE 3, M_NPUB 3, BUAARE 2, UNSARE 2, CTSARE 2,
  DAMCON 1 (+ TSSBND 4, BUISGL 3 in the first pass).
- `point_symbols` (41 classes): LNDARE 282, OBSTRN 136, M_NPUB 84, DEPCNT 64, WRECKS 60, CTNARE
  44, DAYMAR 40, M_QUAL 38, BCNLAT 36, LIGHTS 28, OFSPLF 27, MAGVAR 23, LNDMRK 18, TESARE 18,
  FAIRWY 18, EXEZNE 18, UWTROC 17, BCNSPP 17, PILPNT 16, COSARE 14, PIPARE 12, CONZNE 12, BOYLAT
  10, DMPGRD 9, ADMARE 9, BOYSPP 7, BUAARE 7, FOGSIG 6, DISMAR 6, MIPARE 5, ACHARE 5, PILBOP 5,
  RDOSTA 3, MARCUL 3, RDOCAL 3, BRIDGE 2, SILTNK 2, RIVERS 2, MORFAC 1, LNDRGN 1, RTPBCN 1
  (+ TSSLPT 2, CURENT 3, BUISGL 2 in the first pass).
- `text` (26 classes): **PIPSOL 171**, SBDARE 63, BCNLAT 36, LIGHTS 28, SEAARE 27, RIVERS 24,
  BCNSPP 12, DRGARE 12, LNDARE 10, BOYLAT 10, BUAARE 8, ADMARE 6, OFSPLF 5, MAGVAR 4, BOYSPP 4,
  LNDRGN 4, CANALS 3, CBLOHD 3, LNDMRK 2, LAKARE 2, ACHARE 2, PILBOP 2, FAIRWY 2, MORFAC 1,
  OBSTRN 1, RDOCAL 1.
- `areas` (9): LNDARE, DEPARE, LAKARE, RIVERS, OBSTRN, DRGARE, BUAARE, UNSARE, CANALS.
- `soundings` (3): SOUNDG 851, OBSTRN 38, WRECKS 4.  `area_patterns` (4): LNDRGN, M_QUAL, DRGARE,
  UNSARE.

**Correction to the Phase C note:** the `SEGMENT …` noise is **not** light-sector text.  All 171
`SEGMENT <digits>` labels are `text` features of class **PIPSOL** (pipeline-segment legends); the
pattern `^SEGMENT \d+$` matched 171 of 171, no other text value contains "SEGMENT", and the light
descriptions (`Fl W 4s5.8m5M`, `Fl(4) Y 20s3M`, …) are class `LIGHTS` and unaffected.

## Design

1. **Class-level Base filter (hide-list).** `MLT_BASE_HIDDEN_CLASSES` = the measured non-essential
   classes: utilities (`PIPSOL`, `PIPARE`, `CBLSUB`, `CBLOHD`), routeing / area boundaries
   (`FAIRWY`, `ACHARE`, `TSSBND`, `TSSLPT`, `PILBOP`, `MIPARE`, `CTNARE`, `TESARE`, `COSARE`,
   `EXEZNE`, `CONZNE`, `ADMARE`, `DMPGRD`, `UNSARE`, `MORFAC`), and chart-metadata / non-essential
   marks (`M_NPUB`, `M_QUAL`, `M_NSYS`, `MAGVAR`, `MARCUL`, `RDOSTA`, `RDOCAL`, `SILTNK`,
   `CURENT`, `LNDRGN`, `BUISGL`).  Every entry was observed on `lines` or `point_symbols`; the
   doc names the essentials that must never be added (`COALNE`, `DEPCNT`, `BRIDGE`, `SLCONS`,
   `LIGHTS`, `BCN*`, `BOY*`, `OBSTRN`, `WRECKS`, `UWTROC`, `DAYMAR`, `OFSPLF`, `PILPNT`, `LNDARE`,
   `SOUNDG`, …).  `classHiddenFilter(classes)` is `["!", ["in", ["get","class"], ["literal", […]]]]`
   — a **hide-list**, so a feature with no `class` or an unmeasured class stays visible (fail-open).
   `mltChartLayers` builds `baseClassFiltered(filter)` once: in `display_base` it wraps the
   `mlt-lines-solid/dashed` dash filter and the `mlt-point-symbols(-icons)` symbol filters with
   `["all", filter, classHidden]`; Standard and Other pass the filter through untouched (pipelines,
   TSS and area marks come back exactly where the MVT layers put them).  The `mlt-backdrop-*` tier
   is the same builder and mirrors it.
2. **`SEGMENT <n>` suppression.** `segmentLegendFilter()` = `["!", ["==", ["index-of",
   "SEGMENT ", ["to-string", ["get","text"]]], 0]]` on `mlt-text` — `index-of` (string `haystack`,
   verified in the installed style-spec) returns 0 only for a prefix match, and `to-string` keeps a
   missing `text` from raising (`valueToString(null)` is `""`).  Applied in every preset the layer
   is drawn in; navaid descriptions, place names and pipeline names keep their labels.
3. **No planKey / reconcile change needed.** The display category was already in `stylePresetKey`
   (Phase C), so a Base ⇄ Standard switch is a `reconcile` rebuild and this slice adds no new key
   component (`check:display` 294 green, unchanged).
4. **MVT isolation preserved.** No MVT layer, no inspect source touched: `CHART_INSPECT_SOURCE`
   stays `"chart"` and the existing inspect tests (the `mlt-backdrop` hits rejected, the 40-row
   cap) are unchanged and green.

## Tool runs

- `ocr review` unavailable in this environment: `Error: resolve LLM endpoint: resolve OCR config
  file: provider "OpenRouter" is set but not configured in providers section` (same failure as the
  earlier phases).
- `ocr delegate preview` → **3 reviewable files, +197 / −4**; `ocr delegate rule` → the system
  TS/JS/TSX group (no Rust in the diff); applied by self-review over the whole diff.
- Gates: `cargo test --lib` **247 passed / 0 failed / 2 ignored**; `cargo check --all-targets`
  0 warnings (the operator's `tauri dev` tree was stopped first — mistake §24); `npx tsc --noEmit`
  0; `check:view` **338**; `check:display` **294**; `check:telemetry` OK; `check:palette` OK;
  `check:tokens` 145/4; `check:symbols` OK; `check:catalog` OK; `check:settings` 6; `npm run build`
  exit 0; `git diff --check` clean.

## Self-review findings (fixed before checkpoint)

1. **`TSEZNE` was in the hide-list but never measured** on MLT `lines` or `point_symbols` — removed
   (the instruction is measured-only; an unseen class stays visible fail-open).
2. **Gate assertions compared strings sloppily:** the Base lines filter check used a
   `slice(1,-1)` suffix that dropped one closing bracket, and the point-symbol check used
   `Array.includes([...])` (reference equality, always false) — rewritten to parse and compare
   structurally (`JSON.parse` for the `["all", dash, classHidden]` shape; `JSON.stringify` substring
   for the wrapped symbol filters).
3. **Stale docs fixed:** the `chartPreset.ts` category-table note still said the MLT filter was
   "per style layer … until Phase D adds class-level filters", `chartMltStyle.ts`'s `mltChartLayers`
   doc did not mention the class filter or the text filter, and `MASTER_GUARDRAILS.md` Rule 7 /
   `tauri-standards.md` Rule 7 / `AGENTS.md` did not name either.

## Checked, no finding

- **Fail-open is real:** `["!", ["in", ["get","class"], ["literal", […]]]]` over a missing `class`
  (null is a valid `in` needle → false → negated true) and over any unmeasured class keeps the
  feature visible; the gate pins the negated shape and that no Base essential is listed.
- **No aid hidden in Base:** the 22 mapped MLT sprite classes (BCNLAT, BCNSPP, BOYLAT, NEWOBJ,
  DAYMAR, LIGHTS, OBSTRN, OFSPLF, PILPNT, WRECKS) carry none of the hidden class names, so the
  icon layer's Base class filter can never remove a sprite the chart would have drawn.
- **`areas` / `soundings` / `depare-depth` / `lines-safety` untouched:** their classes are the
  Base essentials (DEPARE, LNDARE, SOUNDG, DEPCNT), and the safety layer is already DEPCNT-only.
- **`index-of` semantics verified in the installed spec** (`@maplibre/maplibre-gl-style-spec`
  `index_of.mjs`: string haystack → `indexOf`, array haystack → `indexOf`, anything else throws —
  hence the `to-string` wrapper); no `upcase`/`downcase` exists in this spec version, so the
  prefix match is case-sensitive exactly as measured (all 171 are uppercase).
- **Underlay tier mirrors** the Base hide-list through the shared builder (gate-asserted on
  `mlt-backdrop-lines-solid`).
- **No Rust, no migration, no new dependency, no CSS/token change.**

## Result

No remaining findings from self-review.  Not covered live: the operator visual pass — Base vs
Standard on an MLT cell (pipelines/marks gone in Base, back in Standard; no `SEGMENT *` labels),
and the MVT chart unchanged (the dev tree was stopped for the Cargo gates and must be
restarted); `npm run tauri build`.
