# Active Context

## Latest — Callout visibility policy: zoom bands, focus, caps, culling; unhaloed sprites (2026-12-31)
- **Pure policy `selectVisibleLegCallouts` (`src/legCallout.ts`)** — takes `{ zoom, viewport,
  candidates[{index, anchor(px), lengthPx}], focusedLegIndex?, waypoints?(px) }` and answers
  `LegCalloutChoice[] { index, kind: "full" | "compact", focused }`:
  - **Zoom band** — `< z13`: nothing (`LEG_CALLOUT_MIN_ZOOM`); `z13 … < z14.9`: compact direction
    chevrons only; `≥ z14.9` (`LEG_CALLOUT_FULL_MIN_ZOOM`): the full callout when the leg is
    `≥ 110 px` on screen (`LEG_CALLOUT_FULL_MIN_LENGTH_PX`), else it falls back to the compact
    chevron.  A leg shorter than `56 px` (`LEG_CALLOUT_COMPACT_MIN_LENGTH_PX`) gets nothing; a NaN
    zoom draws nothing.
  - **Focus** — `focusedLegIndex` when it is in view, else the leg nearest the viewport centre
    (`focused: true`).  Only the **requested** leg is exempt from the restraint rules; the automatic
    centre focus is a tie-break and still obeys them.
  - **Restraint** — a hop `< 70 px` whose anchor sits within `26 px` of a waypoint is dropped;
    anchors closer than `140 px` collide (first by priority wins); caps: `4` full, `6` total;
    order = focused, then longest leg, then lowest index.
- **`routeLegViews(waypoints, calcMethod, view)` (`src/route.ts`)** — per-leg `{ index, anchor,
  anchorPx, lengthPx }`; `routeLegAnchors` is now a projection of it.  `routeFeatureCollection` gained
  a `calloutModes` argument (`"full" | "compact" | null` per leg, absent = full): compact emits the
  arrow only with `compact: true` and `offset: [0,0]`; `null` emits nothing.  `leg-arrow` gained
  `compact`.
- **Overlay** — `planCallouts()` runs `routeLegViews` + `selectVisibleLegCallouts` (focus from the
  `focus` fix's nearest leg) and returns `{ anchors, modes, signature, moved }`; `move`, `zoom` and
  `moveend` all coalesce into **one rAF** and re-push only when the signature changed or an anchor
  moved past the 3 px deadband.  Push log now appends `; callouts: <signature>`.
- **Sprite / paint polish** — `legArrowSvg(ink)` has **no halo pass** and a slimmer stroke (1.8 px
  shaft, 5 px half-head); `voyage-leg-course` / `voyage-leg-distance` carry `text-color` only (no
  `text-halo-*` plate); the arrow's `icon-size` is `["case", ["get","compact"], 0.55, 1]`.
- **Gates** — `check:voyage` **1763** (zoom-out suppression, compact band, short-leg and
  harbour-hop culling, collision, caps, the Belle Pass 6-leg focused retention + centre-fallback
  cases, compact/`null` builder gating, unhaloed pins; `validateStyleMin` on the three layers: 0
  errors) · `tsc` 0 · `npm run build` 0 · `git diff --check` clean · other `check:*` OK.
- **Owed** — live `npm run tauri dev`: the compact chevron at 0.55 `icon-size` on the painted canvas
  and the unhaloed labels over busy chart ink.

## Previous — Trackline leg callout (spec + fletched sprite + dual labels + viewport anchor) (2026-12-31)
- **New pure module `src/legCallout.ts`** — `legCalloutSpec(bearing)` answers one `LegCalloutSpec`:
  `side` (mirrored across the vertical axis: west-leaning → `left`/west, east-leaning → `right`,
  `sin === 0` → `right`), `arrowRotationDeg = bearing − 90` (the sprite points east at rest, so the
  arrow tracks the true **travel** bearing), `textRotationDeg = readable − 90` (readable = the
  bearing flipped into (−90, 90], so the labels lie along the leg axis and read upright; the range
  is (−180, 0] because MapLibre's 0 reads east), and the three per-feature offsets (`text-offset`
  in label ems: Course one side, Dist the other; `icon-offset` in sprite ems: the arrow in the
  Course column — opposite sign, because the icon's frame is 90° off the text's).
- **Anchor** — `visibleLegAnchor(from, to, view, inset = 0.1)` Liang–Barsky-clips the leg to the
  central 80 % of the chart and answers its visible midpoint; `legAnchorShiftPx` is the deadband
  measure; `routeLegAnchors(...)` maps a route to per-leg anchors.  The overlay recomputes them on
  `moveend` inside one rAF and re-pushes only when an anchor drifted past **3 px** — panning never
  jitters and never re-pushes the source per frame.
- **Rendering** — `voyage-leg-arrow` paints a registered **fletched arrow sprite**
  (`legArrowSvg`: notched tail feathers + pointed head, halo pass behind ink, **transparent gap in
  the middle** for the labels, 240 × 24 at the chart-sprite pixel ratio; `rasterizeSymbolSvg` grew a
  width/height pair for the non-square sprite).  Two new symbol layers, `voyage-leg-course`
  (`Course 191°T`) and `voyage-leg-distance` (`Dist 1.120 NM`), share the anchor, the rotation and
  a HUD-plate halo (`text-halo-color: palette.hudSurface`, 2.4 px) — the callout straddles the
  trackline, the dashed route line stays unobstructed.  `voyage-leg-label` and `legChartLabel` are
  gone; `legCourseLabel` / `legDistanceLabel` replace the formatter.
- **Verified** — `validateStyleMin` on the three layers: 0 errors (data-driven `text-offset` /
  `icon-offset` via `["array","number",2,["get","offset"]]`).  Gate: `check:voyage` **1735** with
  the 191/179/0/90/180/270 spec table, the 360-bearing readability sweep and the clip/inset/deadband
  anchor cases.  `tsc` 0 · `npm run build` 0 · `git diff --check` clean · other `check:*` OK.
  Bundle carries `voyage-leg-arrow-fletched`, `voyage-leg-course`, `voyage-leg-distance`.
- **Owed** — live `npm run tauri dev`: the callout on the painted canvas (sprite weight, the 1.1 em
  gap, `icon-offset` units) is unmeasured.

## Previous — Screenshot fix pass 5: chevron image, readable label, sticky top seam, datum trace (2026-12-31)
- **Leg chevron is now an image icon, not a text glyph.** The `>` glyph was *measured* fine (SDF
  bitmap present, 18×18, 142 distinct levels, in `noto-sans-regular-0-255.pbf`) and `text-rotate`
  / `icon-rotate` are both data-driven in the installed style-spec — yet the glyph never painted
  beside the label. `voyage-leg-arrow` now paints from a registered image
  (`VOYAGE_LEG_ARROW_IMAGE = "voyage-leg-arrow-chevron"`): `legArrowSvg(ink, halo)` → the chart
  sprite rasteriser (`chartSymbols.ts::rasterizeSymbolSvg`, exported for reuse, same pixel ratio) →
  `map.addImage` per palette, re-registered after every `style.load` (a rebuilt style drops images)
  → `icon-image`, `icon-rotate: ["get","bearingDegrees"]`, `icon-rotation-alignment: "map"`,
  `icon-allow-overlap: true`, `icon-ignore-placement: true`.  Styles validate with
  `validateStyleMin` (0 errors).  Logs: `[voyage] layers installed: … leg chevron image present|pending`
  and `[voyage] leg chevron image … registered (<ink>|<halo>)`; the per-kind push counts
  (`leg-arrow=N`) were already in the `[voyage] pushed …` record.
- **Label readable again.** `labelBearingDegrees` is the leg's bearing made readable
  (`readableBearingDegrees`: flipped 180° for (90, 270], result in (−90, 90]); the `°T` text and the
  chevron keep the leg's true bearing; `text-offset: [0, -1.25]` unchanged.
- **Sticky top seam covered.** `.setup-drawer__tabs::before` paints an opaque `--surface-drawer`
  band above the strip (`inset-block-end: 100%`, `block-size: calc(var(--space-3) + var(--space-2))`),
  so no scrolled text can show between the drawer header and the first tab whatever the body
  padding or a wrapper gap turns out to be.
- **Datum trace (one line, once per process per archive+provenance):**
  `chart: datum — <id> provenance "<p>", centre-tile M_SDAT features <n>, <m> overlapping installed
  neighbour(s): <ids>` — from `ChartStore::log_datum_trace`, with the `M_SDAT` count carried on
  `ChartArchive::probe_datum_hits()` (`TileDatum.msdat_features`).  `chart_store.rs` was **not**
  changed beyond that trace + the shared `overlapping_neighbours` helper.
- **Gates:** `cargo check --all-targets` 0 warnings · `cargo test --lib` **395** · `tsc` 0 ·
  `npm run build` 0 · `git diff --check` clean · `check:voyage` **1704** · telemetry / view /
  display / menu / tokens / settings / palette / catalog / symbols OK.  Built CSS carries the
  `::before` band; the bundle carries the chevron image id.  `src-tauri/Cargo.toml` and
  `capabilities/default.json` untouched and unstaged.
- **Owed:** live `npm run tauri dev` — the chevron image on the painted canvas, the flipped label,
  the seam with content scrolled, and the new `chart: datum —` line for Belle Pass.

## Previous — Datum capture implemented (A1 + A2 + A3 + V020 scaffolding) + leg-aligned label (2026-12-31)
- **Datum tiers, in precedence order `archive` → `tile` → `inferred` → `manual` → `none`:**
  - **A1 (build time):** `convert-enc.mjs` reads each cell's `DSID_SDAT` / `DSID_VDAT`
    (`cellDatumCodes` in `tools.mjs`, written as `SDAT n` / `VDAT n` — codes, never an unverifiable
    name) and patches them into the finished archive through the new
    `scripts/chart-pipeline/pmtiles-metadata.mjs` (GDAL 3.12.1's PMTiles writer has no extra-metadata
    option — `ogrinfo --format PMTiles`, measured).  Cells that disagree write none and print why.
  - **A2 (read time):** `chart.rs::datum_from_tile` decodes the centre tile `probe_centre` already
    fetched and takes the first `M_SDAT` feature's `INFORM` / `VERDAT`; provenance `tile`.
  - **A3 (overlap):** `ChartStore::resolved_info` / `inherited_datum` open ≤ 4 overlapping installed
    archives (declared bounds intersect; band distance then `cscl` distance; **not** through the
    reader LRU), compare on a normalised key, record `inferred` + sources, and set `datum_conflict`
    (naming the other values and their archives) when neighbours disagree.
  - **Tier B (scaffolding):** `V020__chart_archive_notes.sql` — `chart_archive_notes(archive_id PK,
    sounding_datum, vertical_datum, note, updated_epoch_secs)`, empty by default, read by
    `chart_inventory::read_archive_note`; consulted only after `inferred`; no editing UI yet.
- **Surfaces:** `ChartArchiveInfo` gained `datum_provenance` / `datum_conflict` / `datum_notice` /
  `cscl` (mirrored in `src/types.ts` as `DatumProvenance`); the status bar datum stat tints
  (`.app__statusbar__stat--alert`, `--warning` on `--warning-soft`) and tooltips the notice
  (`datumLabel` in `chartTelemetry.ts`); the Route Check note does the same
  (`isDatumProvenanceNote` → `.route-check__datum-note`); `chart-datum-unrecorded` is re-worded per
  tier with `datum` / `datum_provenance` / `datum_conflict` metrics; the chart fingerprint gained a
  tenth part (`<datum>~<provenance>`) through `ChartIdentity`.
- **Leg label:** `voyage-leg-label` is back to the leg's **true bearing** (0…360, unclamped,
  `text-keep-upright: false`) with the 1.25 em perpendicular offset; `uprightBearingDegrees` removed.
- **Measured:** `pmtiles-metadata.mjs` self-test on a copy of a 591 KB installed archive (metadata
  patched, directory and tile bytes identical, offsets consistent); `ogrinfo --format PMTiles`
  option list recorded.
- **Gates:** `cargo check --all-targets` 0 warnings · `cargo test --lib` **395** passed / 0 failed /
  2 ignored · `npx tsc --noEmit` 0 · `npm run build` 0 · `git diff --check` clean · all ten `check:*`
  OK (`check:voyage` **1695**, `check:view` 440, `check:display` 394, `check:menu` 771,
  `check:tokens` 221/4, `check:settings` 7, palette / catalog / symbols / telemetry OK).
  `src-tauri/Cargo.toml` and `capabilities/default.json` untouched and unstaged.
- **Owed:** live `npm run tauri:dev` (the `inferred` datum tint/tooltip on a real chart, the
  leg-aligned label on the painted canvas, the sticky seam); `npm run tauri build`; the Tier B
  editing surface (an operator note can only be written by SQL until it is built); a real GDAL
  conversion run to exercise A1 end to end (no S-57 cell or GDAL_DATA on this machine).

## Previous — Sounding-datum audit + leg-chevron / sticky-seam verification (2026-12-31)
- **Datum audit (measured, 331 installed MLT archives):** PMTiles metadata carries only `name`,
  `format`, `vector_layers[].{id,fields}` (fields empty), `scamin`, `coverage{v,name,date,cscl,band,
  bbox,cov1,cov2}`, `light_reach{bbox,range_m}` — **no datum key anywhere**, so
  `chart.rs::parse_metadata` (which maps `sounding_datum` / `vertical_datum`) is right to report
  `not recorded`.
- **But the datum is in the tiles:** `M_SDAT` meta features on `point_symbols` carry
  `s57: {"INFORM":"Mean Low Gulf (MLG)","VERDAT":"24",…}` — 1,131 features in 60 sampled archives,
  81/331 archives in their first tile, 47 distinct payloads; `M_SDAT` is also hidden by
  `MLT_DATA_ACCURACY_CLASSES`.
- **Proposal (not implemented):** A1 pipeline writes `sounding_datum`/`vertical_datum` into the
  metadata (the app already reads them → zero app change); A2 read `M_SDAT` from the centre tile
  `ChartArchive::open` already probes; B operator annotation keyed by archive id, labelled
  `operator-stated, not in the archive`, never pre-filled with MLLW, `chart-datum-unrecorded`
  downgraded not removed, stated datum in the chart fingerprint.  Recorded in `decisionLog.md`.
- **Leg chevron verified & made readable:** all 8 voyage layers validate against
  `@maplibre/maplibre-gl-style-spec` 27.5.0; order == `VOYAGE_LAYER_IDS`; the arrow filter matches the
  emitted `leg-arrow` feature; `>` is in the glyph PBF; no `[voyage]` failure in the live log.  It was
  camouflaged inside the 4.4 px line + 8.5 px casing → `text-size: 20`, `text-halo-width: 2.6`, plus
  `[voyage] layers installed: …` and `[voyage] pushed N feature(s): …` debug records.
- **Sticky seam verified:** built CSS — body padding 12 px, strip `margin-block-start: -12px`
  (box top 0 px from the scrollport) and `padding-block-start: 20px` (first tab row 20 px), at rest
  and while stuck.
- **Gates:** `cargo check --all-targets` 0 warnings · `cargo test --lib` **391** · `tsc` 0 ·
  `npm run build` 0 · `git diff --check` clean · all ten `check:*` OK (`check:voyage` **1618**).
  `src-tauri/Cargo.toml` and `capabilities/default.json` untouched and unstaged.
- **Owed:** live `npm run tauri:dev` confirmation of the chevron and the seam; `npm run tauri build`;
  the datum tiers await an operator decision.

## Previous — Live-test polish pass 3: sticky seam, leg chevron ink, findings filter clarity (2026-12-31)
- **Sticky tab strip seam (`App.css`):** `.setup-drawer__tabs` now cancels the scroll box's top
  padding (`margin-block-start: calc(-1 * var(--space-3))` + `padding-block-start: calc(var(--space-2)
  + var(--space-3))`), so its opaque `--surface-drawer` ground starts at the scrollport edge; the
  resting layout is unchanged.
- **Leg chevron (`voyageOverlay.ts`):** `voyage-leg-arrow` was being drawn but was invisible —
  `>` (U+003E) is in the embedded `noto-sans-regular-0-255.pbf` (probed: 223 glyphs, `>` present),
  `text-allow-overlap`/`text-ignore-placement` were already on, and the ink was `palette.hudSurface`
  (`#ffffff` on the Day sea `#c9edff`, `#0f1b21`/`#0e1519` on the black Dusk/Night sea).  It now
  paints in `palette.text` with `haloFor(palette)` at 1.8 px, size 17.
- **Label orientation:** `text-rotate` on the point label is the upright bearing with **no 90°
  offset** (the symbol vertex shader rotates the glyph quad by `segment_angle` and lays
  `text-offset` out in the same rotated frame); `uprightBearingDegrees` now normalises into
  (−90, 90] (359° → −1°), and the label carries `text-offset: [0, -1.25]` so it sits beside the leg
  rather than over the chevron.
- **Findings filter clarity (`SetupRouteCheckSection.tsx`):** the 13 hidden findings were all `info`
  advisories (`visibleFindings` was right); the panel now says so —
  `No finding is shown — all 13 findings are hidden by the filters: 13 info advisories (Show info is
  off).` — with `Show 13 info advisories` / `Show N acknowledged` quick actions, and a
  `Showing X of Y findings — Z hidden: …` line while a list is partly filtered.
- **Gates:** `cargo check --all-targets` 0 warnings · `cargo test --lib` **391** passed / 0 failed /
  2 ignored · `npx tsc --noEmit` 0 · `npm run build` 0 · `git diff --check` clean · all ten
  `check:*` scripts OK (`check:voyage` **1616**, `check:view` **440**, `check:display` 394,
  `check:menu` 771, `check:tokens` 221/4, `check:settings` 7).  `src-tauri/Cargo.toml` and
  `capabilities/default.json` untouched and unstaged.
- **Owed:** live `npm run tauri:dev` confirmation of the chevron halo, the label offset side and
  the sticky seam; `npm run tauri build`.

## Previous — Live-test polish pass 2: severity chips, sticky tabs, one leg label, coverage diagnostics (2026-12-31)
- **False "all acknowledged" rollup (`routeCheckStatusLine`):** an `info`-only scan now reads
  `Reviewed — no critical or warning finding; N advisory note(s) only.`; the acknowledgement
  sentence needs at least one critical/warning finding to exist.  Acknowledged state is per
  `(route_id, key)`, joined only for keys in the snapshot and pruned with the write; the panel now
  also closes an open acknowledgement disclosure when the route is deselected.
- **Severity chips (`ui.css` `Badge` set, `findingBadgeVariant`):** every status variant is a
  **solid** chip — hue fill, hue rim, `--accent-ink` ink — and `Info` is a badge too, so
  critical / warning / info stand apart at a glance in both themes.
- **Card actions (`App.css` `.ui-btn.route-check__action`):** `Show on chart` / `Acknowledge` /
  `Un-acknowledge` get an accent rim + accent ink + hover plate; a finding with no charted position
  says so instead of hiding the button.
- **Sticky drawer tabs (`App.css` `.setup-drawer__tabs`):** `position: sticky; top: 0` inside
  `.context-drawer__body.ui-scroll`, full-bleed across the body padding with an opaque
  `--surface-drawer` ground, `z-index: 1`.
- **One leg label (`route.ts`, `voyageOverlay.ts`):** the label is a **point** at 50 % of the leg
  (`leg-label`, `label` + pre-computed upright `labelBearingDegrees`) and the chevron a second point
  at 72 % (`leg-arrow`, `text-keep-upright: false`); `legChartLabel` prints `196°T · 0.352 nm`.
  `°T` because the number is a true course — no variation source is wired, so `°M` would misstate
  it (owed until one exists).
- **Focus halo (`voyage-focus-halo` + `voyage-focus`):** a wide `hudSurface` ring under a narrow
  `text` ring, so a `point_symbols` mark is findable over any chart ground.
- **Coverage diagnostics before threshold changes (`route_check_chart.rs`):** the scan notes now
  report `Coverage at z<zoom> (archive z…–z…, band): N corridor tile(s) needed, M not held by the
  archive, K leg(s) affected. Declared bounds: lat …, lon …`, the MVT note carries the scan zoom,
  `leg-outside-chart` carries a `scan_zoom` metric, and role-matched features with no coordinates
  are counted and named in the notes.  Screening thresholds are unchanged.
- **Gates:** `cargo check --all-targets` 0 warnings · `cargo test --lib` **391** passed / 0 failed /
  2 ignored · `npx tsc --noEmit` 0 · `npm run build` 0 · `git diff --check` clean · all ten
  `check:*` scripts OK (`check:voyage` **1599**, `check:view` **440**, `check:display` 394,
  `check:menu` 771, `check:tokens` 221/4, `check:settings` 7).  `src-tauri/Cargo.toml` and
  `capabilities/default.json` untouched and unstaged.
- **Owed:** live `npm run tauri:dev` pass over the five fixes and `npm run tauri build`.

## Previous — Four live-test fixes: finding cards, leg labels, charted-text units, measured coverage (2026-12-31)
- **Finding cards (`SetupRouteCheckSection.tsx`):** the Findings section is `<Card className="route-frame">`
  and every finding is its own `<Card variant="surface" padding="sm">` inside the labelled `<article>`
  — the Routes / Waypoints pattern (lighter section, `--surface-card` records with their own hairline,
  radius and padding), so severity, metadata and the two actions read as one delineated record.
- **Leg labels on the chart (`src/route.ts`, `src/voyageOverlay.ts`):** `legChartLabel` now prints
  `Cse: NNN` / `· · ·` / `Dist: X.XXX nm`; the label layer is `text-size: 13`, `text-line-height: 1.35`
  and **bare ink** (the heavy 1.6 px halo is gone, gated on `CHART_TEXT_HALO_ENABLED`); every voyage
  symbol layer now carries `CHART_FONT_STACK` (they had none, so MapLibre asked for `Open Sans` and the
  labels rendered blank).  The leg bearing is a new `leg-arrow` point (`bearingDegrees`) drawn by
  `voyage-leg-arrow`: `>` at `text-rotate = bearing − 90`, `text-rotation-alignment: map` and
  **`text-keep-upright: false`** — a `symbol-placement: line` label is flipped by MapLibre to stay
  readable, so a chevron inside the label would point backwards half the time.  Gate pins in
  `check:voyage` §16.
- **`ft` / `m` mix (`src/chartPreset.ts`, `chartMltStyle.ts`):** the soundings layer already spoke the
  operator's unit; the `6.9m` / `6.5m` labels were the MLT `text` layer printing the cell's own baked
  dredged-area depth.  New `depthTextLabelExpression(preset, ["get","text"])` converts only a
  `<number>m` label when `units_depth` is `ft` (whole feet, floored, keeping an explicit ` ft`), passes
  every other label through, and returns the raw `["get","text"]` in metres — the default style is
  byte-identical.  Non-string values never reach `slice`.  `check:view` evaluates the expression (440).
- **Coverage, measured (`route_check_chart.rs`):** `leg-outside-chart` moved **after** the tile read and
  is decided from the tiles the archive answered at the scan zoom (`corridor_required_tiles` on the
  **unpadded** corridor box vs `tiles_held`); the 0.01° (≈0.6 nm) tile-read pad no longer touches any
  coverage decision and the declared bounds are only the fallback when no tile was read (unsupported
  format).  Metrics `tiles_required` / `tiles_missing`; a wholly-unread corridor is titled "was not
  screened — its corridor tile(s) were not read" rather than claiming the archive lacks the tile.
  That is the ghost multi-leg warning: routes along a chart's edge sat inside the pad.
- **`point_symbols` finding / `Show on chart`:** every position-scoped 4b finding carries a
  `charted_position` metric (5-decimal N/S E/W) so the operator can judge the mark; `focusWaypoint`
  eases to at least `FOCUS_TARGET_ZOOM` (14, capped at the archive `max_zoom`) — below the MLT detail
  floor a point symbol is invisible — and rings the fix via `voyageOverlay.setFocus` →
  `voyage-focus` (`circle-opacity: 0` + stroked rim; the circle shader mixes fill and stroke
  independently), so the finding has something obvious to look at.
- **Gates:** `cargo check --all-targets` 0 warnings · `cargo test --lib` **391** passed / 0 failed /
  2 ignored · `npx tsc --noEmit` 0 · `npm run build` 0 · `git diff --check` clean · all ten `check:*`
  scripts OK (`check:voyage` **1586**, `check:view` **440**, `check:telemetry`/`check:palette`/
  `check:catalog`/`check:symbols`/`check:tokens` 221/4/`check:menu` 771/`check:settings` 7).
  `src-tauri/Cargo.toml` and `capabilities/default.json` untouched and unstaged.
- **Owed:** live `npm run tauri:dev` pass over the four fixes and `npm run tauri build`; the chevron
  and the ring are verified by the style-spec gates, not yet by a painted frame.

## Previous — Route Check Phase 4 OCR review fixes (2026-12-30)
- **Fingerprint freshness:** `route_check.rs` `recomputed_chart_fingerprint` reads current
  route/settings/vessel draft/rule version, so UKC, XTD, draft, category and rule-version changes
  invalidate a stored chart screen at load/ack time; DB read errors propagate.
- **Atomic persistence:** `write_scan_in_tx` + `BEGIN IMMEDIATE` in both run paths; current
  fingerprint revalidation rejects stale concurrent publication; production `.expect` removed.
- **Antimeridian polygons:** `route_check_chart.rs` `point_in_rings` unwraps each ring around its
  first vertex; regression test covers a polygon crossing ±180°.
- **Decoder bounds:** MLT/MVT varint tenth-byte guard; MLT Morton shift checked conversion; boolean
  RLE truncation refusal; short numeric columns become `MalformedLayer`; FastPFOR bounds checked;
  tests added for varint/RLE and short numeric columns.
- **Frontend:** previous failure toast clears on rescan / route removal.
- **Review:** OCR LLM mode unavailable (no endpoint); OCR delegate preview/rule ran over 25
  reviewable files; host-agent fixes above are in the checkpoint commit.
- **Gates:** `cargo check --all-targets` 0 warnings · `cargo test --lib` **391** passed / 0 failed /
  2 ignored · `tsc` 0 · `npm run build` 0 · `git diff --check` 0 · all ten `check:*` scripts OK
  (`check:voyage` **1553**).  `Cargo.toml` and `capabilities/default.json` untouched/unstaged.
- **Owed:** live `npm run tauri:dev` MLT chart scan and `npm run tauri build`; OCR LLM endpoint
  configuration remains operator-side.

## Previous — Route Check Phase 4 polish & review (2026-12-30)
- **Toggle wrap:** `src/components/ui/ui.css` makes `.ui-toggle__title` a wrapping flex row and lets
  `.ui-toggle__state` wrap (`overflow-wrap: anywhere`, no `nowrap`), fixing the 320 px
  `Hide acknowledged` / `Show info` clipping without a view-local override.
- **MLT class labels:** `ChartFeature::text_entry` returns `(key, value)`; numeric S-57 codes are
  formatted as `OBSTRN (CATOBS 5)` (never a fabricated S-57 name) while non-numeric labels stay
  unchanged; legacy stored bare numbers render `S-57 code 1` in `formatCheckMetric`.
- **Stale-state guards:** route switch clears previous findings/acks; chart-busy has its own
  sequence guard; settings saves rescan the route in view; ack/unack ignore results after a route
  switch.
- **Review:** all 27 Phase 4 files inspected for SQL/transaction safety (V017–V019, `write_scan_tx`),
  error context, production guardrails and stale state; no high/medium backend findings remained.
- **Gates:** `cargo check --all-targets` 0 warnings · `cargo test --lib` **387** · `tsc` 0 ·
  `npm run build` 0 · `git diff --check` 0 · all ten `check:*` scripts OK (`check:voyage` 1548).
  `Cargo.toml` and `capabilities/default.json` untouched and unstaged.
- **Owed:** live `npm run tauri:dev` MLT chart scan and `npm run tauri build`.

## Previous — Route Check Phase 4b: Rust MLT decoder + shared chart-feature contract (2026-12-30)
- **Shared contract:** new `src-tauri/src/chart_feature.rs` — `ChartFeature` (`source_layer`, `class`,
  merged top-level/`s57` properties, `ChartGeometry`), `ChartValue`, `ChartLayer`, `DecodedTile`,
  `DecodeGap`/`DecodeGapKind`, `ChartFormat` (`mvt` / `mlt-d1`). `ChartFeature::new` parses the MLT
  `s57` JSON string once, top-level fields win, missing/non-finite is `None` (never a zero). MVT keeps
  its wire types; `mvt::decode_chart_tile` adapts them into the shared contract.
- **MLT decoder:** new `src-tauri/src/mlt.rs` (pure Rust, no new dependency) — block framing, embedded
  layer metadata, columnar feature streams, varint/FastPFOR physical decoding, delta/componentwise
  delta/RLE/Morton logical decoding, dictionary/plain strings, flat + Morton geometry, const geometry
  and const property vectors. Measured corpus probe (331 installed MLT archives): FlatGeometryVector /
  ConstGeometryVector only, string dictionary/plain, int32/float/double; no FSST and no GPU/tessellated
  geometry. FSST/GPU remain explicit `DecodeGap` refusals. Hard caps aligned with `mvt.rs` (64 blocks,
  20 000 features, 50 000 geometry points, 4 096-byte strings, 16 MiB tile), checked arithmetic/no
  production unwraps, a layer failure isolates as a gap, a zero-length block cannot loop.
- **Scanner:** `route_check_chart.rs` now evaluates `DecodedTile`/`ChartFeature` through a role resolver
  (`feature_roles`) — MVT by layer, MLT by `class` + geometry kind. Depth roles: `soundings`/`depth`,
  `areas`/`DEPARE`/`drval1`, `lines`/`DEPCNT`/`valdco`. Land only polygon `LNDARE` (point anchors
  ignored). Obstruction/wreck roles from `OBSTRN`/`UWTROC`/`WRECKS` across layers with `VALSOU` from
  `s57`; restricted family `RESARE`/`CTNARE`/`DMPGRD`/`CTSARE`/`MIPARE`; utility
  `PIPSOL`/`PIPARE`/`CBLSUB`/`CBLOHD`/`CBLARE`. Per-role category gating; MLT scan zoom uses the
  usage-band floor (style fallback 11), not header `min_zoom = 0`.
- **Fingerprint:** 9-part `v<rule>|<route_fp>|<archive>|<draft>|<ukc>|<safety>|<xtd>|<mask>|<format>`;
  token `mvt` or `mlt-d1`; `active_chart_format` and `ChartScanOutcome.chart_format` plumb it through
  `load_route_check`/`run_route_check`/ack/unack. No `RULE_SET_VERSION` bump; pre-change 8-part rows
  go stale naturally.
- **Honesty:** `chart-format-unsupported` is unconditional only for unknown `tile_type`; an MLT archive
  gets it only when no tile decoded and the decoder returned a format-level refusal. Partial decode
  gaps become `scan-truncated`; notes add the MLT band/generalisation caveat and decoder generation.
- **Gates:** `cargo check --all-targets` 0 warnings · `cargo test --lib` **387** (was 383; +4: 3 MLT
  decoder, 1 MLT scanner, plus the reworked MLT format test) · `npx tsc --noEmit` 0 · `npm run build` 0 ·
  `check:voyage` **1548** · `check:tokens` **221/4** · `check:settings` 7 · `check:palette` /
  `check:catalog` / `check:symbols` / `check:telemetry` / `check:view` / `check:display` / `check:menu`
  OK · `git diff --check` clean. `src-tauri/Cargo.toml` and `src-tauri/capabilities/default.json`
  untouched and unstaged.
- **Owed:** live `npm run tauri:dev` chart scan against a real installed MLT archive and
  `npm run tauri build`; FSST/GPU decode remains an explicit gap until a future corpus requires it.

## Previous — Route Check category toggles (V019) & RRB "Copy previous values" (2026-12-30)
- **Categories (Rust):** `RouteCheckCategories` (six bools: `geometry`, `speeds`, `xtd`, `depths`,
  `hazards`, `restrictions`) in `route_check_rules.rs` with `mask()` (`"111111"` order), `any_chart()`,
  `disabled_labels()` and `CATEGORY_LABELS`; `CheckCategory` + `code_category()` (24 category-owned codes,
  7 always-on scope codes: `chart-no-archive`, `chart-format-unsupported`, `chart-no-soundings`,
  `chart-datum-unrecorded`, `vessel-draft-unset`, `leg-outside-chart`, `scan-truncated`) +
  `code_enabled()`; `RouteCheckInput.categories`; `evaluate_geometry` ends with one
  `drafts.retain(|d| code_enabled(&categories, d.code))` gate.  2 new rules tests.
- **Chart scanner:** `ChartScanInput.categories`; `layer_category()` / `layer_enabled()` gate every MVT
  layer (soundg/depare/depcnt → Depths; lndare/obstrn/uwtroc/wrecks → Hazards; resare/pipare/pipsol →
  Restrictions); `scan_zoom(info, categories)` ignores disabled layers; with no chart category on, legs
  are not built, no tile is read and only the always-on scope findings are reported; `emit_leg_findings`
  gates depth/land by category; final `findings.retain(code_enabled)` safety net.  1 new test + scan_zoom
  extended.
- **Persistence (V019):** `V019__route_check_categories.sql` adds `check_geometry … check_restrictions`
  (INTEGER NOT NULL DEFAULT 1, CHECK IN (0,1)) to `route_check_settings`; `db.rs` registry entry +
  `v019_adds_the_category_toggles_to_a_v018_database`; `RouteCheckSettings.categories` (read/save/command
  `route_check_save_settings(minUkcM, defaultXtdNm, categories)`).
- **"Not checked" notes + fingerprint:** `unchecked_note()` composes
  `"Not checked: <labels> — switched off in the Route Check category toggles."` and every scan (4a-only,
  kept, or chart) records it in `notes`; `chart_fingerprint` gained the 8th part `categories.mask()`
  (`v<rule_set>|<route_fp>|<archive_id>|<draft>|<ukc>|<safety>|<xtd>|<mask>`), and
  `current_chart_fingerprint` (now `Result`) reads the current settings so toggling a category makes a
  stored chart screen stale at once.  1 new persistence test (notes + fingerprint invalidation + ack
  refusal + stale drop).
- **Front end (categories):** `types.ts` `RouteCheckCategories` + `RouteCheckSettings.categories`;
  `routeCheck.ts` `ROUTE_CHECK_CATEGORY_OPTIONS` (labels identical to Rust `CATEGORY_LABELS`),
  `DEFAULT_ROUTE_CHECK_CATEGORIES`, `isNotCheckedNote` / `notCheckedNoteBody`;
  `routeCheckApi.ts` `saveRouteCheckSettings(minUkcM, defaultXtdNm, categories)`;
  `SetupRouteCheckSection.tsx` **Check categories** card (6 `Toggle` rows with `ⓘ` popovers, save + rescan
  per toggle), and each `Not checked:` note rendered as its own warning `Toast` (title **Not checked**),
  excluded from the plain notes list.
- **RRB "Copy previous values":** `route.ts` `waypointCopyingPrevious(lat, lon, name, defaults, previous)`
  copies `leg_speed_kn`, `turn_radius_nm`, `xtd_port_nm`, `xtd_stbd_nm` from the previous waypoint (nulls
  stay null; `null` previous = `waypointFromBuildDefaults`); `routeProvider.tsx` session state
  `copyPreviousValues` / `setCopyPreviousValues` (off on launch) used by `addWaypoint` (last row) and
  `insertWaypoint` (row inserted after); `SetupRouteDetailsSection.tsx` Waypoints card
  `ToggleList` **New waypoint values** → **Copy previous values** toggle (`ⓘ` explanation).
- **Gates:** `cargo check --all-targets` 0 warnings · `cargo test --lib` **383** (+5) · `tsc` 0 · `npm run
  build` 0 · `check:voyage` **1522** (was 1450; §15 pins the categories, V019, the note helpers, the RRB
  helper on/off/first-waypoint and the UI wiring) · `check:telemetry` OK · `check:display` 394 ·
  `check:view` 436 · `check:tokens` **221/4** · `check:menu` 771 · `check:settings` 7 · `check:palette` /
  `check:catalog` / `check:symbols` OK · `git diff --check` 0.  `src-tauri/Cargo.toml` and
  `capabilities/default.json` untouched and unstaged.
- **Owed:** live `npm run tauri:dev` pass (category toggles + Not checked toasts + stale after a toggle;
  Copy previous values on/off in Route-Builder) and `npm run tauri build`.

## Previous — Route Check, Phase 4b: chart-backed depth / sounding & hazard screening (2026-12-30)
- **Dependency-free MVT decoder** `src-tauri/src/mvt.rs` (no new crate; `Cargo.toml` untouched): base-128
  varints, zigzag deltas, protobuf tag/wire skip, `keys`/`values` collected BEFORE the buffered `features`
  are decoded (the wire-order trap, `mistakes.md` §19), geometry MoveTo/LineTo/ClosePath with rings + parts
  preserved (ClosePath adds no coordinate; a < 3-point ring reads Empty), numeric + numeric-string attributes
  (`MvtFeature::numeric(&["DEPTH"])` etc.), hard caps (`MAX_LAYERS` 64, `MAX_FEATURES_PER_LAYER` 20 000,
  `MAX_TABLE_ENTRIES` 65 536, `MAX_GEOMETRY_POINTS` 50 000, `MAX_STRING_BYTES` 4 096) — every refusal names
  its reason. 6 unit tests on hand-built wire bytes.
- **Corridor scanner** `src-tauri/src/route_check_chart.rs` (pure over a `TileSource`; production
  `ArchiveTiles` wraps ONE `ChartStore::snapshot()` — no `installed_tile` / `routed_tile`, no SQL): per-leg
  `LegPlane` (equirectangular nm around FROM; corridor = `along ∈ [0,length] × xte ∈ [−stbd,+port]`,
  port-positive; turn disk at `(length,0)` for the leg INTO an interior waypoint; antimeridian wrap +
  two longitude ranges), Liang–Barsky edge clip, centreline samples for polygon containment, even-odd rings.
  Per-tile evaluation at `scan_zoom` (highest declared scanned-layer `min_zoom`, clamped). Findings: 14 codes
  (`chart-no-archive`, `chart-format-unsupported`, `chart-no-soundings`, `chart-datum-unrecorded`,
  `vessel-draft-unset`, `leg-outside-chart`, `corridor-over-land`, `depth-below-keel` critical < draft /
  warning < draft+UKC, `safety-contour-breach` DEPCNT `VALDCO ≤ safety+0.05` or DEPARE `DRVAL1 < safety−0.05`,
  `obstruction-in-corridor` / `wreck-in-corridor` (VALSOU absent → critical, < draft → critical, < required
  → warning, ≥ required not raised), `restricted-area-in-corridor`, `utility-in-corridor`, `scan-truncated`);
  per-leg aggregate keys `leg:<k>@<archive_id>`, per-feature keys `leg:<k>@<archive_id>:<layer>:<lat5>,<lon5>`,
  archive/scan keys `archive:<id>` / `scan:<id>` / `archive:none`. Budgets: 256 tiles, 250 nm, 150 legs,
  5 000 features/tile, 60 findings. MLT → `chart-format-unsupported` + zero depth findings; notes carry chart
  title/tile type/datum or "not recorded by the archive". 11 unit tests.
- **Persistence / staleness / IPC** `route_check.rs` + **V018** `chart_stale` (see the correction entry:
  the column arrived as a forward `ALTER TABLE` in `V018__route_check_chart_stale.sql`, V017 restored to its
  frozen Phase 4a form): `chart_fingerprint` = `v<rule_set>|<route_fingerprint>|<archive_id>|<draft>|<min_ukc>|<safety>|<xtd>`;
  `route_check_run` (4a) KEEPS stored 4b findings iff the fingerprint still matches (phase stays
  `geometry+chart`, acks survive), otherwise drops them, prunes their acks in the same transaction and sets
  `chart_scan_stale`; `load_route_check` also hides a mismatched chart screen virtually and refuses ack of
  its keys; new **7th command** `route_check_run_chart` (`spawn_blocking`, reads `store.snapshot()`), phase
  `geometry+chart`, notes start with the "no finding is not a clearance" scope note. View gains `archive_id`,
  `chart_scan_stale`, `chart_scan_fingerprint`. 5 new tests (fixture PMTiles archive through a real
  `ChartStore`: scan → ack → matching rescan keeps; route edit drops + prunes + stale → re-run fresh; archive
  swap hides + refuses ack; fingerprint coverage; no-archive scan).
- **Front end:** `types.ts` mirrors (+3 fields), `routeCheck.ts` (`ROUTE_CHECK_CODE_LABEL` 17+14 codes,
  `routeCheckCodeLabel`, `ROUTE_CHECK_METRIC_LABEL`, `formatCheckMetric` via `formatSoundingDepth` — unit-aware
  depth formatting; reviewed-empty chart text "no finding raised by the chart data read; that is not a
  clearance"), `routeCheckApi.ts` (`runRouteCheckChart` → `route_check_run_chart`), `SetupRouteCheckSection`
  (`Run Chart Scan` + `Spinner` + `aria-disabled`/`title` reasons, `Chart scan out of date` warning `Toast`,
  code label per row, unit-aware measured values, `sounding` prop), `SetupDrawer` passes
  `sounding={{ unit: units.depth, round: units.roundSoundings }}`.
- **Gates:** `cargo check --all-targets` 0 warnings · `cargo test --lib` **378** (was 355; +23 — 6 mvt, 11
  scanner, 5 persistence/staleness, 1 V018 forward migration) · `tsc` 0 · `npm run build` 0 · `check:voyage`
  **1450** (was 1288; §14 pins the decoder, scanner, staleness, V018, mirror fields, API, section + drawer
  wiring and 31 code labels) ·
  `check:telemetry` OK · `check:display` 394 · `check:view` 436 · `check:tokens` **221/4** · `check:menu` 771 ·
  `check:settings` 7 · `check:palette` / `check:catalog` / `check:symbols` OK · `git diff --check` 0.
  `src-tauri/Cargo.toml` and `capabilities/default.json` untouched and unstaged.
- **Owed:** live `npm run tauri:dev` pass (Run Chart Scan on a real converted archive, stale notice after a
  waypoint edit, depth metrics in ft, ack of a chart finding) and `npm run tauri build`.  MLT depth decoding
  stays an explicit gap (`chart-format-unsupported`).

## Previous — Route Check, Phase 4a: geometry & voyage-parameter check (V017) (2026-12-30)
- **Schema V017** `src-tauri/migrations/V017__route_check.sql` + `db.rs` registry entry + forward test
  `v017_adds_the_route_check_tables_to_a_v016_database`: `route_check_settings` (singleton `CHECK (id = 1)`,
  `min_ukc_m` default 0.6, `default_xtd_nm` default 0.5, range CHECKs), `route_check_scans` (one snapshot
  row per route, `phase` `geometry|geometry+chart`, criteria columns + `findings_json`/`notes_json`),
  `route_check_acks` (`PK (route_id, finding_key)`, note ≤ 500).  Cascade on route delete.
- **Rust engine** `route_check_rules.rs` (pure): 17 rule codes (`route-too-short`, `invalid-fix`,
  `leg-uncomputable`, `leg-zero-length`, `duplicate-waypoint`, `speed-unset`, `speed-invalid`, `xtd-unset`,
  `xtd-defaulted-side`, `corridor-zero`, `corridor-wider-than-leg`, `turn-sharp`, `turn-radius-unset`,
  `turn-tight`, `leg-extreme-long`, `template-route`, `hold-without-stop`), severity `critical|warning|info`,
  deterministic keys `v1:1:<code>:<subject>` (`route` | `wp:<i>` | `leg:<k>`), leg fields read from the **target**
  waypoint, `turn_delta_deg` north-wrap, tangent fit `R·tan(Δ/2)`.  `route.rs` now exports
  `great_circle_nm` / `rhumb_line_nm` / `total_distance_nm` / `leg_course_deg` (`pub(crate)`) — one leg geometry
  reused; parity vector pinned on both sides.
- **Rust persistence + IPC** `route_check.rs`: `load_route_check`, `run_route_check` (replaces the snapshot
  AND prunes stale acks in one `BEGIN IMMEDIATE`; records criteria from the vessel `deep_draft_m`, settings and
  the S-52 safety contour; honest `phase: "geometry"` + scope note), `acknowledge_finding` (key must exist in the
  current scan, note trimmed ≤ 500), `unacknowledge_finding`, `load_settings`, `save_settings`.  **Six** commands
  registered in `lib.rs` — the 7th (`route_check_run_chart`) belongs to Slice 4b and is deliberately not stubbed.
- **Front end:** `src/types.ts` mirrors (RouteCheckFinding/Metric/Criteria/Counts/ScanView/Settings/State),
  `src/routeCheck.ts` (pure helpers, added to `check:display` pureFiles), `src/routeCheckApi.ts` (guarded door,
  6 calls), `src/components/SetupRouteCheckSection.tsx` (heading **Route Check**, auto-rescan on
  `activeRouteId` / `routeRevision` / `safetyContourM` / vessel stamp, inline `aria-expanded` Acknowledge
  disclosure, `Hide acknowledged` / `Show info` default off, `Show on chart` → `onFocusWaypoint`,
  `Un-acknowledge`, criteria Inputs + `ⓘ` popovers).  `SetupDrawer`: 4th tab **`Check`** (`ROUTES_TABS` →
  `route-check`, `.setup-drawer__tabs--four`); `SetupRouteDetailsSection`: ☰ **Route Check** is a live item
  (`onOpenRouteCheck`), `PLACEHOLDER_ITEMS` gone.
- **Gates:** `cargo check --all-targets` 0 warnings · `cargo test --lib` **355** (was 332; +23 — 13 rules, 8
  persistence, 1 V017, 1 route helper parity) · `tsc` 0 · `npm run build` 0 · `check:voyage` **1288** (was 1123)
  · `check:telemetry` OK · `check:display` 394 · `check:view` 436 · `check:tokens` **221/4** · `check:menu` 765 ·
  `check:settings` 7 · `check:palette` / `check:catalog` / `check:symbols` OK · `git diff --check` 0.
  `src-tauri/Cargo.toml` untouched and unstaged.
- **Owed:** live `npm run tauri:dev` pass (Check tab auto-rescan, ack/un-ack, Show on chart, criteria save) and
  `npm run tauri build`; **Slice 4b** (MVT chart-backed scan, `route_check_run_chart`) is next — the MLT
  decoder gap stands as planned.

## Previous — Route Export Phase 3c: `.kml` export + opt-in "Open in Google Earth" (2026-12-29)
- **New sibling module** `src-tauri/src/route_export_kml.rs`: `export_route_kml` composes a **KML 2.2**
  document (before the save dialog, so an unusable spec refuses without asking for a file name) and
  writes it through the shared plumbing. One `<Document>` named after the route, **two `<Folder>`s**:
  `Waypoints` (a `<Placemark>` + `<Point>` per waypoint, `<name>` and a plain-text `<description>`
  balloon) and `Route` (one `<Placemark>` with a `<LineString><tessellate>1</tessellate>` track) —
  emitted only when the route has **≥ 2 waypoints** (a track needs two points). **KML coordinates
  are `lon,lat`**: the pair is built once as `(lon, lat)` in `compose_kml`, and no altitude is
  written (a waypoint records none). The balloon prints `Label: value` lines — Position, Course,
  Distance, Speed, BRM — and a fact the record does not carry prints **no line at all** (the first
  waypoint has no incoming leg). **9 unit tests** (document shape + namespace + folder order,
  `lon,lat`, escaping + control chars, no-leg balloon, full balloon, <2 waypoints = no track,
  omitted empty names, coordinate refusal, written bytes).
- **Shared XML helpers moved into `route_export.rs`** (`pub(crate) fn xml_text` and
  `pub(crate) fn coordinate`) so GPX and KML share one escaper and one 6-decimal / range-checked
  coordinate rule; `numeric_field` / `DECIMALS_COORD` are private again (both XML writers go through
  `coordinate`). `route_export_gpx.rs` imports them.
- **Front end**: `KML (.kml)` **enabled** — all three formats now ship (no disabled option left);
  `RouteKmlWaypoint` / `RouteKmlExportSpec` / `buildRouteKmlExport({route, waypoints,
  generatedEpochSecs})` in `src/routeExport.ts` (balloon facts from `buildRouteReport` + the leg's
  own presence, BRM from `waypointBrmLine`, `null` where absent); `exportRouteKml` in
  `src/routeExportApi.ts`; `RouteExportModal` is three-format aware (Export KML button, KML
  description, and after a successful KML export it calls `detectGoogleEarth()` and — only when an
  installation is found — shows an **Open in Google Earth** button beside the saved confirmation,
  calling `openInGoogleEarth(outcome.path)` on click; **never auto-launches** — the gate pins the
  single `await openInGoogleEarth(` call inside `onOpenInGoogleEarth`). `☰` menu tooltip now reads
  "Export the route — CSV, GPX or KML".
- **Pins:** `check:voyage` +41 (**1120**) — all three formats enabled, labels, KML note (folders +
  Google Earth), KML spec (facts, nulls, BRM, DDM position), modal + door + Rust needles, the
  `(lon, lat)` tuple pin, `mod route_export_kml` + registration, shared `xml_text` / `coordinate`.
- **Gates:** `cargo check --all-targets` 0 warnings · `cargo test --lib` **332** (was 323) ·
  `tsc` 0 · `npm run build` 0 · `check:voyage` **1120** · `check:menu` 765 · `check:telemetry` OK ·
  `check:display` 394 · `check:view` 436 · `check:tokens` 221/4 · `check:settings` 7 ·
  `check:palette` / `check:catalog` / `check:symbols` OK · `git diff --check` 0.
  `src-tauri/Cargo.toml` untouched and unstaged.  Bundle carries `export_route_kml`, `KML (.kml)`,
  `Export KML`, `Open in Google Earth`, `detect_google_earth`, `open_in_google_earth`.
- **Owed:** live `npm run tauri:dev` pass (export KML → the Google Earth offer with and without an
  installation → the launched window) and `npm run tauri build`.  Route Check is the one reserved
  `☰` menu entry left.
- **Alibaba Open Code Review (Phase 3), fixes applied:** (1) `routeExport.ts` duplicated the leg-plan
  construction and the "leg INTO waypoint N" lookup three times across CSV/GPX/KML — extracted
  `exportRouteLegs` + `incomingLeg`; (2) `RouteExportModal`'s failure toast was titled "Export
  failed" even for a Google Earth launch refusal — `failure` is now `{ title, reason }` ("Export
  failed" vs "Google Earth could not be opened"); (3) the success toast said `row(s)` for every
  format — now `waypoint(s)`, matching the hint and *waypoint records*; (4) `google_earth::
  validate_document` refused a non-file / wrong extension without a log record (Rule 8) — both
  refusals now `log::warn!`; (5) `suggested_file_name` was `pub` while its doc claimed `pub(crate)`
  — now `pub(crate)` (gate pin updated); (6) stale docs corrected: `route_export.rs` header (named
  only GPX), `RouteExportOutcome` (said "written CSV"), KML `route_name` (said `<LineString>`
  name), `types.ts` outcome mirror (CSV/GPX only), `waypointBrmLine` (GPX only),
  `RouteExportModal`'s "only CSV is enabled" comment, `RouteExportFormatOption`'s "soon"-suffix
  doc, the drawer's export-modal comment.  Gates re-run after the fixes: `cargo check
  --all-targets` 0 warnings · `cargo test --lib` **332** · `tsc` 0 · `npm run build` 0 ·
  `check:voyage` **1123** · `check:menu` 765 · `check:telemetry` / `check:display` 394 /
  `check:view` 436 / `check:tokens` 221/4 / `check:settings` 7 / `check:palette` /
  `check:catalog` / `check:symbols` OK · `git diff --check` 0.

## Previous — Route Export Phase 3b: `.gpx` export on the shared export flow (2026-12-29)
- **New sibling module** `src-tauri/src/route_export_gpx.rs`: `export_route_gpx` composes a GPX 1.1
  document (**before** the save dialog, so an unusable spec refuses without asking for a file name)
  and writes it through the shared plumbing.  Every waypoint is a `<wpt>` placemark **and** an
  ordered `<rtept>` inside one `<rte>`; `<name>` for the waypoint, `<cmt>` for the BRM line,
  `<metadata><name>` + `<rte><name>` for the route; `creator` from `APP_INFO`
  (`RoutePro 0.1.0`).  `xml_text` escapes `& < > " '` on node text **and** attributes and drops the
  C0 control characters XML 1.0 cannot carry; an empty value is **omitted** (no `<name></name>`,
  no empty `<cmt>`); a non-finite / out-of-range coordinate refuses, naming the waypoint
  (`waypoint 2 has no usable latitude (read 91)`); an empty `creator` refuses.  No `<sym>` — the
  symbol vocabulary is RoutePro's own and a GPX symbol name would be invented.  **9 unit tests**
  (document shape + namespace, escaping, control chars, omitted empties, wpt/rtept order, BRM
  `<cmt>`, coordinate refusal, creator refusal, written file).
- **`route_export.rs` plumbing generalised** (one dialog, one name rule, one writer for every
  format): `save_export_path(app, title, filter, extension, suggested)` (the `blocking_save_file`
  flow + `ensure_extension`), `write_export_at(target, bytes, rows, format)`,
  `suggested_file_name(route_name, extension)` and `ensure_extension(path, extension)`;
  `numeric_field` + `DECIMALS_COORD` are `pub(crate)` so GPX prints `lat`/`lon` with the same
  6-decimal rule.  `export_route_csv` now reads as suggested name → `save_export_path` →
  `write_csv_at`.
- **Front end**: `ROUTE_EXPORT_FORMATS` has **GPX (.gpx) enabled** (KML stays `— soon` and
  disabled with its Google Earth note); `RouteGpxWaypoint` / `RouteGpxExportSpec` /
  `buildRouteGpxExport({route, waypoints, creator})` in `src/routeExport.ts` — the comment is
  `waypointBrmLine` (newly exported from `src/routeReport.ts`, the print sheet's own BRM line minus
  its placeholder, one implementation); `exportRouteGpx` in `src/routeExportApi.ts` on the same
  guarded door and the same `RouteExportOutcome`; `RouteExportModal` is format-aware — GPX hides
  the CSV option list behind a one-line description, the primary button reads **Export GPX**, the
  hint says `N waypoint(s)`; the `☰` menu tooltip now reads "CSV or GPX; KML is coming".
- **Pins:** `check:voyage` +32 (**1079**) — enabled formats 2, GPX label + `<wpt>`/`<rte>` note,
  GPX spec/BRM-line parity, modal + door + Rust needles, `mod route_export_gpx` + command
  registration, `route_export.rs` shared-plumbing needles.
- **Gates:** `cargo check --all-targets` 0 warnings · `cargo test --lib` **323** (was 314) ·
  `tsc` 0 · `npm run build` 0 · `check:voyage` **1079** · `check:menu` 765 · `check:telemetry` OK ·
  `check:display` 394 · `check:view` 436 · `check:tokens` 221/4 · `check:settings` 7 ·
  `check:palette` / `check:catalog` / `check:symbols` OK · `git diff --check` 0.
  `src-tauri/Cargo.toml` untouched and unstaged.  Bundle carries `export_route_gpx`,
  `GPX (.gpx)`, `Export GPX`, `KML (.kml)`.
- **Owed:** live `npm run tauri:dev` pass (pick GPX, the save dialog, the file opened in a GPS
  unit / Google Earth) and `npm run tauri build`; KML (3c) and its Google Earth prompt.

## Previous — Route Export Phase 3a: shared export modal + Rust CSV + Google Earth seam (2026-12-29)
- **Shared export dialog** `src/components/RouteExportModal.tsx`, opened from the Route Details `☰`
  menu's **Export (.gpx, .kml, .csv)** (out of the reserved list; **Route Check** is the one
  placeholder left).  `Modal size="md"` + segmented `RadioGroup` **format** picker (CSV enabled;
  GPX / KML rendered disabled with `— soon` labels, `ⓘ` note promises KML's optional "Open in
  Google Earth" prompt), and a `ToggleList` of CSV options: **Scope** (`Toggle`, state slot =
  Summary (Spreadsheet) / Detailed (Corridor & BRM)), **Formula-ready numeric columns** (default
  on), **UTF-8 BOM** (default on).  The Export button is `aria-disabled` + `title` while there is no
  route / no waypoints / a write in flight; success prints the path + row/byte count, a refusal is
  a danger `Toast`, a cancelled dialog reports nothing.
- **Pure model** `src/routeExport.ts` (added to `check:display`'s pure sweep): `ROUTE_EXPORT_FORMATS`
  ∩ `ROUTE_EXPORT_SCOPES`, `routeExportScopeLabel`, `RouteCsvExportRow` / `RouteCsvExportSpec`
  (snake_case mirrors of `RouteExportRow` / `RouteExportSpec`), `buildRouteCsvExport({route,
  waypoints, scope, formulaNumeric, utf8Bom, generatedEpochSecs})` — display strings come from
  `buildRouteReport` (one formatter for sheet and spreadsheet), numbers from `routeLegs`
  (`accum_dist_nm` = `cumulativeNm`, `leg_minutes` = `elapsedHours * 60`), blank name → empty cell.
- **Guarded door** `src/routeExportApi.ts`: `exportRouteCsv`, `detectGoogleEarth`,
  `openInGoogleEarth` (Phase 3c seam, unmounted) — all through `safeInvokeDetailed`.
- **Rust** `src-tauri/src/route_export.rs`: `export_route_csv` (native save dialog via the plugin's
  Rust API on a blocking task, `Ok(None)` = cancelled), RFC-4180 `csv_field`, per-cell `guard_text`
  CSV-injection guard (text cells only — a negative longitude stays a number), `numeric_field`
  (fixed decimals; `None`/NaN → empty, never a fabricated 0), `columns` / `row_cells` (Summary 9,
  Detailed 14; +7 numeric, +3 clearance in Detailed), `csv_bytes` (optional `UTF8_BOM`),
  `suggested_file_name` (sanitised, reserved device names prefixed), `ensure_csv_extension`,
  12 unit tests.  `RouteExportOutcome { path, bytes, rows }` mirrored in `src/types.ts`.
- **Rust** `src-tauri/src/google_earth.rs`: pure `probe_google_earth` + per-platform probe
  (Windows `ProgramFiles` / `ProgramFiles(x86)` → `Google\Google Earth Pro\client\googleearth.exe`,
  then `PATH`; Linux `google-earth-pro` / `google-earth` on `PATH`; other platforms honestly empty),
  `detect_google_earth`, `open_in_google_earth` (`validate_document`: absolute, real file, `.kml` /
  `.kmz`; `Command::new(exe).arg(doc)` — no shell, no interpolation), 5 unit tests.  Both commands
  registered in `lib.rs`; `Cargo.toml` untouched/unstaged.
- **Pins:** `check:voyage` +77 (placeholders 2 → 1; export formats/scopes/spec, modal + door +
  Rust needles, `RouteExportOutcome` mirror), `check:display` pureFiles += `src/routeExport.ts`.
- **Gates:** `cargo check --all-targets` 0 warnings · `cargo test --lib` **314** (was 297) ·
  `tsc` 0 · `npm run build` 0 · `check:voyage` **1047** · `check:menu` 765 · `check:telemetry` OK ·
  `check:tokens` 221/4 · `check:display` 394 · `check:view` 436 · `check:settings` 7 ·
  `check:palette` / `check:catalog` / `check:symbols` OK · `git diff --check` 0.
- **Owed:** live `npm run tauri:dev` pass (the dialog, the native save dialog, the CSV opened in
  Excel with the BOM) and `npm run tauri build`; GPX / KML writers and the Google Earth prompt are
  Phase 3b / 3c.

## Previous — Product renamed to RoutePro + Phase 2 review (2026-12-29)
- **Rename:** `tauri.conf.json` `productName` → `RoutePro`, main window `title` → `RoutePro`;
  `index.html` `<title>` → `RoutePro`.  `APP_INFO.displayName` (window title first) is now
  `RoutePro`, so the report footer prints `Generated by RoutePro ver. 0.1.0`.
- **Kept on purpose:** bundle identifier `com.adula.tauri-master-template` (data/log/settings dirs),
  log stem `tauri-master-template.log`, `package.json` npm name, template-level docs
  (`AGENTS.md`, rules, `docs-site` title).  `src-tauri/Cargo.toml` untouched — Tauri v2 uses
  cargo's binary unless `mainBinaryName` is set (bundle artefacts still take `productName`).
- **Docs:** `diagnostics.md` "named after the product" → "the application's log stem".
- **Review fixes:** running-title selector is now `.report-table th.report-table__running-title`
  (the bare class lost to `.report-table th`, so the row printed uppercase + 2 px rule) and the
  gate pins it compound; `-webkit-print-color-adjust: exact` added beside the unprefixed property
  (both pinned); dead exports dropped from `routeReport.ts` (`RouteReportOrientation`,
  `RouteReportColumn`, `RouteReportField`, `RouteReportInput`, `RouteOverviewPoint`,
  `RouteOverviewBounds`, `ROUTE_OVERVIEW_PADDING`); module header doc corrected (Accum Dist is in
  Summary too); overview caption says "over the chart snapshot" when a snapshot is supplied.
- **Gates:** `cargo check --all-targets` 0 warnings · `cargo test --lib` **297** · `tsc` 0 ·
  `npm run build` 0 · `check:voyage` **970** · `check:menu` **759** · `check:telemetry` OK ·
  `check:tokens` **221/4** · `check:display` 394 · `check:view` 436 · `check:settings` 7 ·
  `check:palette`/`check:catalog`/`check:symbols` OK · `git diff --check` 0.
- **Owed:** `npm run tauri:dev` (print pass + rename on screen) and `npm run tauri build`.

## Previous — `VesselProvider` lifted to the app root (Route Report crash fixed, 2026-12-29)
- **Fault:** opening **Print Route Report** threw `useVessel must be called inside <VesselProvider>`
  — the provider was mounted only around the `vessel-resources` module body in `SetupDrawer`, and
  `RouteReportModal` (routes-voyages branch) sits outside it.
- **Fix:** `<VesselProvider>` now mounts once in **`src/App.tsx`** (inside `<VrmEblProvider>`, around
  `<RouteProvider>` / `<VoyageProvider>`); the drawer wrapper and its import are gone (the module
  body is `div.ui-stack` again).  `useVessel`'s throw message points at `src/App.tsx`; `vessel.tsx`,
  `SetupDrawer`'s header comment and `SetupVesselSection`'s data-access comment say the provider is
  at the root.  The record is now read once at boot (one `get_vessel_info` + the `vessel:changed`
  listener).
- **Pins:** `check:telemetry` no longer expects `<VesselProvider>` in `SetupDrawer.tsx`, **fails**
  if the drawer mounts one again, and requires the import + open/close tags beside
  `RouteProvider` / `VoyageProvider` in `App.tsx`.
- **Noted, not fixed:** `read_chart_glyphs` logs a request for
  `Open Sans Regular,Arial Unicode MS Regular` — `voyageOverlay.ts`'s two symbol layers
  (`voyage-leg-label`, `voyage-label`) omit `text-font`, so MapLibre uses its default stack while
  `chart_glyphs.rs` serves `Noto Sans Regular` only.  Follow-up: add `"text-font": [CHART_FONT_STACK]`
  to those two layouts.
- **Gates:** `tsc` 0 · `npm run build` 0 · `check:voyage` **970** · `check:menu` **759** ·
  `check:telemetry` OK · `check:tokens` **221/4** · `git diff --check` 0.  `Cargo.toml`
  untouched/unstaged.
- **Owed:** live `npm run tauri:dev` pass (open the dialog in the running webview) and
  `npm run tauri build`.

## Previous — Route Report polish pass (2026-12-29)
- **Header:** the `"N waypoints · …"` subtitle is gone; the hero shows the **vessel identity line**
  (`vesselHeadline(vessel.vessel)` via `useVessel` → `RouteReportInput.vessel` → `model.vessel`,
  no line when the record is unset).  `model.subtitle` → `model.vessel` + `model.generated`;
  the meta grid lost its duplicate `Generated` row.
- **Repeating title:** the waypoint table's `<thead>` opens with a running title row
  (`.report-table__running-title`, `scope="colgroup"`, `colSpan` = columns) — a table head row is
  the only repeat-per-page mechanism that works in WebView2; the hero + voyage-notes still print
  once.  Column widths moved to `<colgroup><col>` (`table-layout: fixed` reads the first row, now
  one spanning cell) — widths 20/24/22/22/12 (summary, 5 cols) and 14/14/13/13/12/14/11/9 (detailed).
- **`@page`:** portrait `14mm 12mm 18mm`, landscape `12mm 10mm 16mm`; both carry an `@bottom-right`
  margin box `"Page " counter(page) " of " counter(pages)` (shipped in the bundle; printed only
  where margin boxes are supported).  `RouteReportModal` adds the "Headers and footers" helper note.
- **Footer:** column — totals, notes, `<hr.report-foot__rule>`, then `.report-foot__bar`
  (`1fr auto 1fr`): stamp left, `Generated by <APP_INFO.displayName> ver. <APP_INFO.version>`
  centred, page indicator right (margin box).
- **Degrees / Accum Dist:** `formatRouteCourseDegrees` (`168° T`) in `src/route.ts`; positions use
  `formatLatitude` / `formatLongitude` (`29°07.600′N`); **Accum Dist** added to Summary and
  right-aligned with `tabular-nums` in both variants.
- **Toggles:** one row, two equal halves — **Include Chart Overview** + **Alternate row shading**
  (both default on), `report-controls__row` grid; zebra via
  `.report-sheet[data-alt-rows="true"] .report-row:nth-child(even)` on the new `--print-zebra` token
  with `print-color-adjust: exact` in the print block.
- **Overview guard:** `.report-overview__svg { max-block-size: 84mm }`, notes slot `96px → 72px`
  so the overview page fits one sheet in both orientations.
- **Gates:** `tsc` 0 · `npm run build` 0 · `check:voyage` **970** · `check:menu` **759** ·
  `check:telemetry` OK · `check:tokens` **221/4** · `check:display` 394 · `check:view` 436 ·
  `check:settings` 7 · `check:palette`/`check:catalog`/`check:symbols` OK · `git diff --check` 0.
  `Cargo.toml` untouched/unstaged.
- **Owed:** live `npm run tauri:dev` print pass (running-title repetition, one-sheet overview fit,
  zebra tint) and `npm run tauri build`.

## Previous — Blank WebView2 print fixed: body-level portal clone (2026-12-29)
- **Fault:** `window.print()` printed a **blank page** in WebView2 — the sheet lived inside the
  modal's fixed, scrolling panel and the print block hid the app with
  `body * { visibility: hidden }`.
- **Fix:** the sheet moved to its own **`RouteReportSheet.tsx`** (`model` + `includeOverview` +
  `chartSnapshotUrl`); `RouteReportModal` renders it **twice** — in the dialog (the WYSIWYG preview,
  unchanged) and, while open, via `createPortal` into `document.body` inside
  `.report-print-portal` (hidden on screen).  One component, one model.
- **Print CSS (`App.css`):** `body * { visibility: hidden }` and the `.report-print-host` wrapper
  are gone; `@media print` now sets `html, body { height: auto; overflow: visible; }`,
  `#root { display: none; }`, `.report-print-portal { display: block; position: static;
  overflow: visible; }`, keeps `@page report-portrait` / `report-landscape` (via
  `data-orientation`), `break-before: page` and `break-inside: avoid` on the rows.
- **Pins:** `check:telemetry` pins the portal `display: none` on screen, the `#root` hide + portal
  show in print, and fails any `visibility: hidden` back in the print block; `check:voyage` moved
  the sheet pins to `RouteReportSheet.tsx` and pins `createPortal` / `report-print-portal` /
  `document.body` on the modal (plus "no second inline `report-sheet`").
- **Gates:** `tsc` 0 · `npm run build` 0 · `check:voyage` **948** · `check:menu` **759** ·
  `check:telemetry` OK · `check:tokens` **220/4** · `git diff --check` 0.  `Cargo.toml`
  untouched/unstaged.
- **Owed:** live `npm run tauri:dev` print pass — the fix is written from the WebView2 behaviour,
  not from a printed page in this session — and `npm run tauri build`.

## Previous — Route Report & print preview, Phase 2 (2026-12-29)
- **Report model (`src/routeReport.ts`, pure — added to `check:display`'s pure-file sweep):**
  `buildRouteReport({ route, waypoints, variant, generatedEpochSecs })` returns the whole print model —
  title / subtitle / 9 meta fields / totals / route notes / rows / overview geometry.  Two variants:
  **Summary (Portrait)** = `Wpt No & Name | Lat/Lon | Cse/Dist | Spd/Leg Time`; **Detailed
  (Landscape)** = those four plus `XTD P / XTD S | Turn Radius / Symbol | Accum Dist | BRM notes`.
  Every cell is formatted before a view sees it (0.001′ DDM, `formatRouteCourseCard` /
  `formatRouteDistanceCard` / `formatRouteSpeedCard` / `formatRouteLegTime`, new `formatRouteClearance`
  for XTD + turn radius, `waypointSymbolGlyph` + id, BRM = stop · hold · notes).  `Accum Dist` is
  `routeLegs`' own `cumulativeNm` — never a second sum.
- **Overview geometry (`routeOverviewGeometry`, pure):** local equirectangular projection of the
  waypoints into a 640×360 box (padding 28), north up, aspect preserved, centred; single/coincident
  fixes land dead centre, invalid coordinates are skipped.  Deterministic path string (`M … L …`).
- **`RouteReportOverview.tsx`:** one `<svg role="img">` from that geometry with a `chartSnapshotUrl`
  seam for a captured chart image — none is captured in this build (MapLibre's WebGL buffer is not
  preserved), so the vector sketch is what prints.  Caption says "not for navigation".
- **`RouteReportModal.tsx`:** `Modal size="lg"` — segmented `RadioGroup` variant selector,
  `Include Chart Overview` `Toggle` (default on), the sheet as the preview, `Print` → `window.print()`.
  The sheet: overview page (head + overview + **reserved voyage-notes slot**, fixed 96 px block) then
  the waypoint `<table>` (repeating `thead`, per-row `break-inside: avoid`, tabular figures) + totals.
- **Wired:** the Route Details `☰` menu's **Print Route Report** is now a real action (`setReportOpen`
  → the modal); the reserved group is down to **Export (.gpx, .kml, .csv)** and **Route Check**.
- **Print CSS (`App.css`) + tokens (`theme.css`, docs mirror):** `--print-paper` / `--print-ink` /
  `--print-ink-dim` / `--print-rule` declared **once** in `:root`, never remapped; two named `@page`
  sheets (`report-portrait` A4 portrait / `report-landscape` A4 landscape) selected by the sheet's
  `data-orientation`; `@media print` hides `body *`, neutralises the modal chrome and starts the
  overview page with `break-before: page`.
- **Gates:** `cargo check --all-targets` 0 warnings · `cargo test --lib` **297** · `tsc` 0 ·
  `npm run build` 0 · `check:voyage` **941** · `check:menu` **757** · `check:telemetry` OK ·
  `check:display` 394 · `check:view` 436 · `check:tokens` **220/4** · `check:settings` 7 ·
  `check:palette`/`check:catalog`/`check:symbols` OK · `git diff --check` 0.  `Cargo.toml`
  untouched/unstaged.
- **Owed:** live `npm run tauri:dev` print pass (the `@media print` chain and the two `@page` sheets
  are unverified on paper) + `npm run tauri build`; a chart snapshot capture (`preserveDrawingBuffer`
  / `toDataURL`) is not implemented; the voyage-notes slot is reserved only; Export and Route Check
  are still placeholders.

## Previous — Route Details `☰` menu, Phase 1 (2026-12-29)
- **The `☰` route menu is settled** (`SetupRouteDetailsSection.tsx`): **Route Defaults…** first,
  then **Edit Route** (`requestSelect(id, then)` → `startRouteBuild(id)` — the Routes tab's guard
  path, disabled while its own Route-Build mode is armed), **Route Properties…**
  (`RoutePropertiesModal` for the active route), **Fit Route on Chart** (the `onFitRoute` bridge
  ChartView → SetupDrawer → Route Details; no-op under one waypoint), **Reverse Route** (the one
  `onReverse` handler, disabled state shared with the inline button via `reverseTitle` /
  `reverseBlocked`), **Duplicate / Save Copy** (`route.duplicate`), **Create Voyage from Route**
  (`voyageGateForRoute` + `uniqueRouteName` naming + `blankVoyageDraft` → `voyage.create`, then
  `onOpenVoyages` switches the drawer to Voyages), then a `setup-drawer__divider` and a **Not built
  yet** group: **Print Route Report**, **Export (.gpx, .kml, .csv)**, **Route Check** — all
  `aria-disabled="true"` with a per-item `title` reason.  No report / export / route-check logic.
- **Chart bridge:** `ChartView.fitRouteBounds()` (min/max of `route.waypoints`, `map.fitBounds`
  padding 48, `maxZoom` = active archive's, operator gesture like `focusWaypoint`) →
  `SetupDrawer`'s new `onFitRoute` prop → Route Details.
- **Shared helpers (Rules 12):** `voyageGateForRoute(route, waypoints)` in `src/route.ts` (the
  template refusal + `routeVoyageGate` for one route; the Voyages tab now calls it too) and
  `blankVoyageDraft(routeId, name)` in `src/voyage.ts` (both the Voyages tab and the menu item).
- **`Popover` can be controlled:** new optional `open` / `onOpenChange` props (callback held in a
  ref so the document listeners never capture a stale one) so the menu dismisses itself when an
  entry is chosen — a click inside the anchor never triggers the outside-press close.  Closing the
  panel returns a genuinely lost focus (`activeElement === body`) to the trigger, click mode only
  (review fix — the hover tooltips never take focus).  Docs table rows updated
  (`ui-standards.md` §4, `MASTER_GUARDRAILS.md` Rule 7).
- **Review:** no dead code, no unused export, no unused harness import; `fitRouteBounds`'s ±180
  longitude shortcut now carries a `// shortcut:` comment (fits the long way round).
- **Gates:** `cargo check --all-targets` 0 warnings · `cargo test --lib` **297** · `tsc` 0 ·
  `npm run build` 0 · `check:voyage` **897** · `check:menu` **751** · `check:telemetry` OK ·
  `check:display` 394 · `check:view` 436 · `check:tokens` **216/4** · `check:settings` 7 ·
  `check:palette`/`check:catalog`/`check:symbols` OK · `git diff --check` 0.  `Cargo.toml`
  untouched/unstaged.
- **Owed:** live `npm run tauri:dev` pass (the menu entries, the route fit, the menu dismissal)
  and `npm run tauri build`; **Print Route Report / Export / Route Check** and the docs page for
  Routes & Voyages are still open.

## Previous — Surface hierarchy (section frame vs entity cards) + review fixes + checkpoint (2026-12-28)
- **Frame:** `.ui-card.route-frame { background: var(--surface-field); }` on the Routes tab's Routes
  wrapper and the Route Details' **Waypoints** wrapper; entity cards (`.route-tile`,
  `.waypoint-card`) and the `Route: <name>` title card stay `--surface-card` (light `#dee2e1`).
  Hierarchy: `--surface-drawer` #f3f5f4 → `--surface-field` #f7f9f8 → `--surface-card` #dee2e1.
- **Review:** `RouteCard` `notOnButton` → `onButton`; dropped unused `export` on
  `isWaypointSymbol`; App.css comment de-hexed (`check:catalog` scans the tail of App.css); no dead
  exports, no raw colour literals.
- **Gates:** `cargo check --all-targets` 0 warnings · `cargo test --lib` **297** · `tsc` 0 ·
  `npm run build` 0 · `check:voyage` **858** · `check:menu` **751** · `check:telemetry` OK ·
  `check:display` 394 · `check:view` 436 · `check:tokens` **216/4** · `check:settings` 7 ·
  `check:palette`/`check:catalog`/`check:symbols` OK · `git diff --check` 0.
- **Committed:** milestone checkpoint on `feat/chart-store-mlt-adapter` (33 paths; `Cargo.toml`
  left untouched/unstaged).
- **Owed:** live `npm run tauri:dev` pass + `npm run tauri build`; **Save as template / From
  template help-doc coverage** (`docs-site` has no Routes & Voyages page yet).

## Previous — UI fixes: template toggle layout, drawer canvas, 2 px active rims (2026-12-28)
- **Template toggle:** `RoutePropertiesModal` → **Route template** + `description` (no `info` slot).
- **Drawer canvas:** new `--surface-drawer` (#f3f5f4 light / #1e293b dark) on `.context-drawer`;
  cards stay `#dee2e1`, fields stay `--surface-field`.
- **2 px rims:** `.route-tile[data-active="true"]` + `.waypoint-card[data-focused="true"]`
  `2px solid var(--accent)`; `focusedWaypoint` state in Route Details (`focused` / `onSelect` on
  `WaypointCard`), cleared on route change.
- **Gates:** `cargo test --lib` **297** · `tsc` 0 · `check:voyage` **856** · `check:telemetry` OK ·
  `check:menu` **751** · `check:display` 394 · `check:view` 436 · `check:tokens` **216/4** ·
  `check:settings` 7 · `check:palette`/`check:catalog`/`check:symbols` OK · `npm run build` 0 ·
  `git diff --check` 0.  `Cargo.toml` untouched/unstaged.
- **Owed:** live `npm run tauri:dev` pass + `npm run tauri build`.

## Previous — Final polish: #DEE2E1 cards + field surface, ghost hamburger, bold route + leg labels, segmented start (2026-12-28)
- **Surfaces:** light `--surface-card #dee2e1` (on `.ui-card`, `.waypoint-card`, `.route-tile`),
  canvas `#c9d0cf`, sunken `#e9edec`, raised `#f0f3f2`, new `--surface-field #f7f9f8` for `.ui-input`
  fields; `--tab-border`/`--scheme-day-rim #6d7f95` (3.14:1 on the card); previews `#dee2e1`; dark
  `--surface-field #0b1220`; docs mirror updated (`check:tokens` 214/4).
- **Hamburger:** ghost `Popover` trigger (no blue box), 32 px hit target, `--text-hero` glyph.
- **Chart:** route line 4.4 px (casing 8.5); `voyage-leg-label` line symbol layer printing
  `Cse: 220` / `Dist: 2.323 nm` (`legChartLabel`, `kind: "leg"` features, `getCalcMethod` ref).
- **New route:** segmented `Blank route | From template` + `Save as template` toggle in blank view;
  template list / notice under From template.
- **Gates:** `cargo test --lib` **297** · `tsc` 0 · `check:voyage` **849** · `check:telemetry` OK ·
  `check:menu` **751** · `check:display` 394 · `check:view` 436 · `check:tokens` **214/4** ·
  `check:settings` 7 · `check:palette`/`check:catalog`/`check:symbols` OK · `npm run build` 0 ·
  `git diff --check` 0.  `Cargo.toml` untouched/unstaged.
- **Owed:** live `npm run tauri:dev` pass + `npm run tauri build`.

## Previous — Route Details polish, chart waypoint labels, template picker, warmer tan (2026-12-28)
- **Card typography:** `Dist` is bold like `Cse`; the other card facts are `--text` at
  `--weight-medium` (crisper on the tan card).
- **Title card:** `Route: <name>` (wrapping) + 40 px primary `☰` hamburger (`Popover` → Route
  Defaults…) + vertical `Total Dist:` / `Total Time:` / `Waypoints:`; double-click →
  `RoutePropertiesModal` (button/dialog presses ignored).
- **Stuck `set a planned speed (kn)`:** `RoutePropertiesModal` now selects the route it was opened
  for (it only ever edited the active route → endless spinner + disabled Save on a non-active
  card); `createFromTemplate` fills missing `planned_speed_kn` / `default_wp_symbol` from the
  operator's defaults.
- **Chart labels:** `waypointLabel` (`Wpt 02 - Bollinger QR`), feature `label`, new `voyage-label`
  symbol layer (`palette.wptLabel` halo / `palette.wptLabelInk` ink, chrome roles never dimmed),
  tokens `--chart-wpt-label` / `--chart-wpt-label-ink` (:root + docs mirror).
- **Routes tab:** **Create New Route** is `primary`; template picker is a `RadioGroup` list;
  Create & build switches to Route Details.
- **Light theme deeper tan:** canvas `#e4d8c1`, card `#f8f0e0`, sunken `#efe5d0`, raised `#ece1cb`,
  secondary `#ecdfc8`, dropzone `#fbe9bd` / `#f7dfa0`, previews `#f8f0e0`.
- **Gates:** `cargo test --lib` **297** · `tsc` 0 · `check:voyage` **834** · `check:telemetry` OK ·
  `check:menu` **751** · `check:display` 394 · `check:view` 436 · `check:tokens` **212/4** ·
  `check:settings` 7 · `check:palette`/`check:catalog`/`check:symbols` OK · `npm run build` 0 ·
  `git diff --check` 0.  `Cargo.toml` untouched/unstaged.
- **Owed:** live `npm run tauri:dev` pass + `npm run tauri build`.

## Previous — Waypoint precision, draggable sheet, route defaults, read-only card, warm tan light (2026-12-28)
- **DDM 0.001′:** `chartTelemetry.formatAngle` → `33°17.417′N` / `118°16.200′W`; new compact
  `formatLatitudeDdm` / `formatLongitudeDdm` → `29-07.600'N` / `090-13.010'W` (card + sheet);
  `parseAngle` accepts the hyphen form; the sheet keeps the stored double when the coordinate text
  is untouched.
- **Draggable sheet:** `Modal draggable` (header pointer capture, viewport clamp, offset published
  as `--ui-modal-drag-x/y`, reset on open, re-clamp on resize, `user-select: none`); used by
  `WaypointPropertiesModal`.
- **Route defaults:** `RouteBuildDefaults` / `DEFAULT_ROUTE_BUILD_DEFAULTS` (10 kn, 0.5 nm XTD ×2,
  0.1 nm radius, `wp_circle`), `parseRouteBuildDefaults`, `waypointFromBuildDefaults`; provider
  `routeDefaults` + `setRouteDefaults` (session); New-route dialog embeds `RouteDefaultsFields`;
  Route Details hamburger `Popover` → `RouteDefaultsModal` (Route Defaults…).
- **Read-only `WaypointCard`** (mockup): blue `WPT NN` `Button` pans the chart
  (`ChartView.focusWaypoint` → `map.easeTo`), name, Lat/Lon · Speed/Time, Cse/Dist, tabular figures;
  double-click opens the sheet; `onFocusWaypoint` threaded ChartView → SetupDrawer → Route Details.
- **Warm light-tan light theme:** `--surface-canvas #efe8dc`, `--surface-card #fdfaf4`,
  `--surface-sunken #f3ede3`, `--surface-raised #ece3d4`, `--control-secondary-bg #eae0cf`, light
  `--scheme-dusk/night-surface #fdfaf4`; docs mirror updated (`check:tokens` 210/4).
- **Gates:** `cargo test --lib` **297** · `tsc` 0 · `check:voyage` **804** · `check:telemetry` OK ·
  `check:menu` **751** · `check:display` 394 · `check:view` 436 · `check:tokens` 210/4 ·
  `check:settings` 7 · `check:palette`/`check:catalog`/`check:symbols` OK · `npm run build` 0 ·
  `git diff --check` 0.  `Cargo.toml` untouched/unstaged.
- **Owed:** live `npm run tauri:dev` pass + `npm run tauri build`.

## Previous — Routes tab & route cards redesign (2026-12-28)
- **Routes tab:** `Routes` header with **Create New Route** on the right; full-width **Hide templates**
  row; **Date filter** (`All` / `Last month` / `Last 3 months` / `Last 6 months` + derived years) and
  **Sort** (`Date (newest)` / `Date (oldest)` / `Name (A–Z)`) as `Combobox` dropdowns (`.route-toolbar`).
- **`RouteCard.tsx`** (`.route-tile*`): bold truncating name, 2-col facts (`N Waypoints` + `12.4 NM`
  tabular · `Last edited` + `27 December 2026`), link-style **Properties · Edit · Duplicate ·
  Delete** action row with tooltips; click selects, double-click opens `RoutePropertiesModal`;
  **Edit** = guarded `requestSelect(id, then)` → `startRouteBuild(id)` → drawer → Route Details
  (`onOpenRouteDetails` from `SetupDrawer`).
- **Rust seam:** `RouteSummary.total_distance_nm` (`Option<f64>`, measured in `list_routes_in` in the
  route's own geometry: rhumb for `mercator`, haversine otherwise; `None` under 2 waypoints), mirrored
  in `src/types.ts`; two new Rust tests.
- **Pure helpers:** `routeDateFilterOptions`, `routeMatchesDateFilter`, `sortRouteSummaries`,
  `ROUTE_DATE_FILTERS`, `ROUTE_SORTS`, `formatRouteDistanceShort` (`src/route.ts`);
  `formatEpochDateLong` (`src/format.ts`).
- **Strip:** `.setup-drawer__tabs--three` keeps the three Routes & Voyages tabs on one row.
- **Gates:** `cargo test --lib` **297** · `tsc` 0 · `check:voyage` **724** · `check:telemetry` OK ·
  `check:menu` **747** · `check:display` 394 · `check:view` 436 · `check:tokens` 210/4 ·
  `check:settings` 7 · `check:palette` / `check:catalog` / `check:symbols` OK · `npm run build` 0 ·
  `git diff --check` 0.  `Cargo.toml` untouched/unstaged.
- **Tweaks (same day):** the action row has no top divider; `.route-toolbar` sits `--space-3` clear of
  the Hide-templates card; the New-route dialog has **Create from template** (a `Toggle` + template
  `Combobox`, "No route templates saved yet." when none) backed by `RouteProvider.createFromTemplate`
  → `route_create_with_waypoints` with `is_template: false`; the card's template marker is an
  `<abbr title="Route template">T</abbr>` chip on `--segment-active-bg` / `--segment-active-fg`; the
  sheet toggle reads **Save as route template**.
- **Owed:** live `npm run tauri:dev` visual pass of the new Routes tab + `npm run tauri build`.

## Previous — Immediate waypoint persistence, 5 px drag threshold, Insert preselect (V016, 2026-12-27)
- **Immediate persistence:** `RouteProvider.commitWaypoints(next?)` / `commitWaypoint(index, patch)`
  → `writeWaypoints` (`replaceRouteWaypoints` + `loadRoute` re-read).  Add / insert / delete /
  drag drop / card blur-Enter / sheet Apply / Save all commit; `updateWaypoint` is the live drag
  patch only.  `waypointsEqual` short-circuits an identical draft (an untouched blur writes
  nothing; a clean Save answers with the stored rows).
- **Shared-route prompt:** `pendingSharedSave` + `resolveSharedSave` / `cancelSharedSave` /
  `clearSharedSave` on the provider; `SharedRouteSaveHost.tsx` (mounted once in `ChartView`)
  renders `SharedRouteSaveModal`.  `SetupRouteDetailsSection` is geometry only now (no
  `loadRouteVoyageUsage` / `forkRouteForVoyage` / prompt state).
- **Drag threshold:** `VERTEX_DRAG_THRESHOLD_PX = 5` in `ChartView` — a press below it is a click
  (no move, no write, click not suppressed), above it the vertex paints live and the mouseup
  commits via `routeActionsRef.current.commitWaypoints()`.
- **Insert preselect:** `nearestUpstreamIndex(waypoints, lat, lon)` (pure, in `src/route.ts`)
  preselects the upstream waypoint in the "Insert waypoint after:" prompt.
- **Route hygiene:** `uniqueRouteName` disambiguates the `Route_MMDDYY` prefill (` (2)`, ` (3)` …);
  a new route is created with `mercator` + `wp_circle`; an archived voyage row has **Open PDF**;
  `RouteProvider.setWaypoints` / `resetOverrides` removed (Rule 12).
- **Gates:** `cargo check --all-targets` 0 · `cargo test --lib` **295** / 0 failed / 2 ignored ·
  `tsc` 0 · `check:voyage` **671** · `check:telemetry` OK · `check:menu` **745** ·
  `check:display` 394 · `check:view` 436 · `check:tokens` 210/4 · `check:settings` 7 ·
  `npm run build` 0 · mojibake scan 0 · `git diff --check` clean. `Cargo.toml` untouched.
- **Owed:** live `npm run tauri:dev` pass (one write per edit, shared prompt from the chart, 5 px
  drag threshold, Insert preselect) and `npm run tauri build`.
- **Owed tomorrow:** re-entering Route Builder on an **existing** route; click a `WaypointCard` to
  pan the chart; `WaypointCard` / `WaypointPropertiesModal` / `Routes` tab layout polish.  Review
  notes kept, not fixed: **Save waypoints** / **Discard** / the manual DDM **Add waypoint** row are
  recovery-only now (every edit commits); a failed *Update shared route* closes the prompt and the
  reason only reaches `route.error` (rendered in the drawer, not in `ChartView`); a drag released
  outside the canvas leaves `dragPan` disabled.
## Previous — Route-Build workflow, compact property sheets, 3-tab drawer, UTF-8 repair (V016, 2026-12-27)
- **Mojibake fixed:** the CP1252-misread UTF-8 sequences (`â€"` / `·` / `â†’` / `â‰¤` …) in
  `SetupRouteDetailsSection`, `SetupVoyagesSection`, `SetupVoyageDetailsSection` (since deleted),
  `route.rs`, `voyage.rs` and `ui.css` (a checkbox glyph) were decoded back to real UTF-8; a
  scan of `src`, `src-tauri/src`, `scripts` and `src-tauri/migrations` finds none left.
- **`V016__waypoint_symbol_and_brm_notes.sql`:** `route_waypoints.symbol` (per-waypoint glyph,
  display-only — excluded from the fingerprint) and the voyage dossier's `squat_ukc_notes`,
  `pilotage_notes`, `weather_notes`, `tides_currents_notes`, `vts_contingency_notes`; registered in
  `db.rs` with a forward-migration test; `audit_spec` bakes the BRM notes into the PDF.
- **Route-Build mode:** `RouteProvider` gained `routeBuildMode` / `startRouteBuild` /
  `exitRouteBuild`, `waypointEditor` + `openWaypointProperties` / `closeWaypointProperties`, and
  `addWaypoint` / `insertWaypoint` / `removeWaypoint` / `updateWaypoint`. New route prefills
  `Route_MMDDYY` and arms build mode; `ChartView` shows the top-centre **Route Builder Active**
  banner; the context menu gained the gated `route` group (Add / Insert / Delete Waypoint,
  Exit Route Builder); `voyage-vertex` handles drag (live `unproject` → `updateWaypoint`),
  hover-tracked double-click (container capture listener → `openWaypointProperties`) and keeps the
  single `queryRenderedFeatures` call.
- **3-tab drawer:** `ROUTES_TABS` = Routes / Route Details / Voyages (`SetupVoyageDetailsSection`
  deleted). Routes: filter + `Route_MMDDYY` New-route prompt + double-click → `RoutePropertiesModal`.
  Route Details: summary strip (Total Dist / Time / WPTs) + `WaypointCard` cards (DDM Lat/Lon,
  leg speed, Cse/Dist/leg time) + double-click → Waypoint sheet. Voyages: double-click →
  `VoyagePropertiesModal` (Passage · Drafts & UKC · BRM · Audit tabs, read-only when archived).
- **Compact sheets:** `WaypointPropertiesModal` (incoming-leg strip + 2-col grid),
  `RoutePropertiesModal` (2-col, shared-route prompt on Save), `VoyagePropertiesModal` (4-tab
  segmented sheet); DDM parsers `parseLatitudeDdm` / `parseLongitudeDdm` + UTC datetime helpers in
  `chartTelemetry.ts` / `format.ts`; layout-only `.prop-sheet*`, `.route-card*`, `.route-row`,
  `.chart-build-banner*` in `App.css`.
- **Gates:** `cargo test --lib` **295** / 0 failed / 2 ignored · `cargo check --all-targets` 0 ·
  `tsc` 0 · `check:voyage` **638** · `check:telemetry` OK · `check:menu` **743** · `check:display`
  394 · `check:view` 436 · `check:tokens` 210/4 · `check:settings` 7 · `palette` / `catalog` /
  `symbols` OK · `npm run build` 0 · `git diff --check` clean. `Cargo.toml` untouched/unstaged.
- **Owed:** live `npm run tauri:dev` pass (Route-Build add/insert/delete/drag, banner, the three
  sheets at ≤15% map area, double-click from chart/card/row, V016 migration line) and
  `npm run tauri build`.

## Previous — Routes & Voyages workflow: guarded switching, fork, copy-then-close, stale scan, reverse, stop seam (V014–V015, 2026-12-27)
- **Schema:** `V014__voyage_supersession.sql` (`voyages.superseded_by_voyage_id` FK SET NULL +
  `stale_ack_epoch_secs`), `V015__waypoint_stops.sql` (`route_waypoints.stop_kind` CHECK +
  `hold_hours` 0–720 CHECK); both registered in `db.rs` with forward-migration tests.
- **Rust:** `route_voyage_usage` (open/archived split), two-branch `ON DELETE RESTRICT` refusal
  copy, `route_create_with_waypoints`, `voyage_fork_route` (bind + re-baseline fingerprint),
  `voyage_copy` (copy persisted first → supersession stamped → audit PDF names its successor →
  original archived), `voyage_stale_ack`, `voyage_open_audit_pdf` (id, not path; safe relative +
  canonical containment); shared `validate_waypoint_list` / `write_waypoints_in`; fingerprint
  `v1` legacy text kept, `v2` (`344688ed`) once a stop/hold is present.
- **Front end:** `activeRouteId` / `activeVoyageId` / `routeRevision`; `requestSelect` guard +
  `RouteSwitchGuard` modal; `SharedRouteSaveModal` (prompt only at `open_count >= 2`) with
  `Save as new route & bind here`; `SetupRoutesSection` two-line rows; `SetupVoyagesSection`
  working/archived `Toggle`, stale-scan card (Close & Bake PDF / Keep Open / Discard Draft),
  gated New-voyage form + `onOpenRoutes`; `SetupVoyageDetailsSection` Copy voyage + superseded
  row; `WaypointPropertiesModal` stop kind + hold; `src/route.ts` added to `check:display`
  `pureFiles`; status shown as telemetry text (no `Badge`).
- **Gates:** `cargo test --lib` **294** / 0 failed / 2 ignored · `cargo check --all-targets` 0 ·
  `tsc` 0 · `check:voyage` **541** · `check:telemetry` OK · `check:menu` **722** · `check:display`
  394 · `check:tokens` 210/4 · `check:view` 436 · `check:settings` 7 · `check:palette` /
  `check:catalog` / `check:symbols` OK · `npm run build` exit 0 · `git diff --check` clean.
  `src-tauri/Cargo.toml` untouched and unstaged.
- **Owed:** live `npm run tauri:dev` pass (V012→V013→V014→V015 migration lines, 4-tab drawer,
  guard + shared-route prompt, stale card, Copy voyage PDF + superseded row, Reverse route,
  waypoint stop/hold) and `npm run tauri build`.

## Previous — Routes & Voyages, Commit 2 (4-tab drawer, Waypoint Properties modal, 2026-12-27)
- `SetupDrawer`: module `routes-voyages` (`Routes & Voyages`) with four simulated tabs —
  `Routes` / `Route Details` / `Voyages` / `Voyage Details` → `SetupRoutesSection`,
  `SetupRouteDetailsSection`, `SetupVoyagesSection`, `SetupVoyageDetailsSection`
  (`SetupVoyageSection.tsx` deleted); real `role="tablist"`, roving tabindex, `SET_ROUTES_TAB`.
- New `WaypointPropertiesModal` opens from a chart CLICK on a `routepro-voyage` waypoint and from
  the context menu's `Properties` command when the pointer is over one — both read the single
  `matches` array (`waypointSeqOrder`) and `showWaypointProperties`; Apply updates the draft.
- Gates: `check:voyage` **404** · `check:telemetry` OK (ROUTES_TABS pins) · `check:menu` **718** ·
  `check:display` 394 · `tsc` 0 · all other `check:*` OK · `npm run build` 0 ·
  `cargo check --all-targets` 0 · `cargo test --lib` 285 / 0 failed / 2 ignored.
- **Owed:** live `npm run tauri:dev` pass (4-tab drawer, waypoint modal from both gestures, route →
  voyage → close PDF, V012→V013 migration) and `npm run tauri build`.

## Previous — Routes & Voyages split, Commit 1 (V013, 2026-12-27)
- `V013__routes_and_voyages.sql` turns the V011/V012 rows into `routes` + `route_waypoints`
  (per-waypoint `radius_circle`) and re-homes `voyages` as the dossier (`route_id` FK RESTRICT,
  `route_fingerprint`, ETD/ETA + TZ + drafts, `audit_pdf_relative_path` / `_bytes` / `_sha256`,
  `closed_epoch_secs`); forward-migration Rust test in `db.rs`.
- New `src-tauri/src/route.rs`: shared validators/bounds (imported by `voyage.rs`), route CRUD +
  `route_duplicate` + atomic `route_waypoints_replace`, `route_fingerprint` (FNV-1a over the
  canonical text; golden `b6ae79dd` asserted here and in `check:voyage`).  `voyage.rs` reworked:
  dossier CRUD, `voyage_acknowledge_route`, `close_voyage` (audit PDF via `report.rs` →
  `<data_root>/voyages/<route_id>/…`, SHA-256, archive, compensating file removal).
- Pure `src/route.ts` (`routeSetupIssues` / `routeReadiness` / `routeVoyageGate` /
  `routeFingerprint` / `WAYPOINT_SYMBOLS` / leg maths); `src/voyage.ts` = dossier validation +
  re-exports; `routeApi.ts` + `routeProvider.tsx` added; `voyageProvider.tsx` = dossiers;
  `SetupVoyageSection` re-pointed at routes; `ChartView` reads the draft via `useRoute()`.
- Gates: `cargo test --lib` 285 / 0 failed / 2 ignored · `cargo check --all-targets` 0 · `tsc` 0 ·
  `check:voyage` 365 · all other `check:*` OK · `npm run build` 0.  Owed: live `tauri:dev` +
  `tauri build`.  Next: Commit 2 — 4-tab drawer under `Routes & Voyages`, `WaypointPropertiesModal`,
  `check:menu` / `check:telemetry` pins.


## Current Focus
- **HEAD — Voyage Plan M2: Route Editor, `routepro-voyage` overlay, calc method + override reset
  (2026-12-27).** `src/voyage.ts`: `resolveCalcMethod` / `rhumbLineLeg` + `voyageLegs(calcMethod?)`
  + `default_calc_method` (composite_gc = great-circle shortcut), `resetWaypointOverrides` /
  `waypointHasOverride` / `waypointInputFromRecord`.  New `src/voyageApi.ts` (guarded door),
  `src/voyageProvider.tsx` (mounted in `App.tsx`), `src/voyageOverlay.ts` (`routepro-voyage` +
  `voyage-line-casing`/`voyage-line`/`voyage-vertex`, `styleReady` + `map.getStyle()` probe) and
  `src/components/SetupVoyageSection.tsx` (mounted by `SetupDrawer` for `voyage-planning`).
  `ChartView` wires the overlay and filters inspect hits through `isToolOverlaySourceId`.  Gates:
  `check:voyage` 256; `check:telemetry` OK; `tsc` 0; `check:tokens` 210/4; `check:settings` 7;
  `check:display` 394; `check:view` 436; `check:menu` 700; `check:palette` / `check:catalog` /
  `check:symbols` OK; `npm run build` exit 0; `git diff --check` clean; Rust unchanged (293
  passed).  `src-tauri/Cargo.toml` untouched and excluded.  Owed: live `npm run tauri:dev` pass
  + `npm run tauri build`.

- **HEAD — Startup chart render fix (`getStyle()` probe) + V012 voyage defaults (2026-12-27).**
  ChartView's style effect, its paint effect and `chartSymbols.waitForStyle()` stopped consulting
  `map.isStyleLoaded()` (false while any tile loads, including after `style.load` — the dead-end
  that left the chart blank until a colour-scheme change); they probe `map.getStyle()` and
  `check:telemetry` pins it.  `V012__voyage_plan_defaults.sql` adds `default_calc_method`
  (`mercator|great_circle|composite_gc`), `default_wp_symbol`, `departure_tz`, `arrival_tz`
  and nullable `fore/aft/mean/lightest_draft_m`; `db.rs` (v12), `voyage.rs`, `types.ts`,
  `voyage.ts` and `check:voyage` (187 checks) updated.  Gates: `cargo test --lib` 293 passed /
  0 failed / 2 ignored; `cargo check --all-targets` exit 0; `tsc` 0; `check:telemetry` OK;
  `check:voyage` 187; `check:tokens` 210/4; `check:settings` 7; `check:display` 394; `check:view`
  436; `check:menu` 692; `check:palette` / `check:catalog` / `check:symbols` OK; `npm run build`
  exit 0; `git diff --check` clean.  `src-tauri/Cargo.toml` untouched and excluded.  Owed: live
  `npm run tauri:dev` pass + `npm run tauri build`.

- **HEAD — Voyage Plan Milestone 1: V011 schema + voyage contract + pure leg module (2026-12-27).**
  New `src-tauri/migrations/V011__voyage_plan.sql` (`voyages` + `voyage_waypoints`, CHECKs, unique
  `(voyage_id, seq_order)` index, `ON DELETE CASCADE`, no derived columns) registered in
  `db.rs` (`MIGRATIONS` version 11, schema test asserts both tables). New
  `src-tauri/src/voyage.rs` — structs `Voyage`/`VoyageDraft`/`VoyageSummary`/`VoyageWaypoint`/
  `VoyageWaypointInput`/`VoyageDetail`, validation `normalized()`, six commands in `lib.rs`
  (`voyage_list`, `voyage_get`, `voyage_create`, `voyage_update`, `voyage_delete`,
  `voyage_waypoints_replace` — camelCase `voyageId`, one BEGIN IMMEDIATE transaction, `seq_order`
  from array position, rollback-safe), 16 unit tests. New pure `src/voyage.ts` (`VOYAGE_SOURCE_ID
  = "routepro-voyage"`, `voyageLegs` over `chartMeasure.ts` geodesics, coincident-waypoint guard
  `courseDeg: null` so no NaN crosses into formatting/UI, nulls for off-sphere/unknown speed/
  unplanned ETD, `formatVoyage*` helpers, validation mirrors, `voyageFeatureCollection`); voyage
  mirrors added to `src/types.ts`; `isToolOverlaySourceId` in `src/vrmEbl.ts` now covers the third
  tool-overlay source. New gate `scripts/check-voyage.mjs` (`npm run check:voyage`, 146 checks) +
  `check:display` pureFiles entry + `check:telemetry` three-source assertion. Deferred to the next
  schema slice (or V011 addendum) before Route Setup/Editor UI: voyage-level calc-method/symbol
  defaults, IANA time zones, per-leg override reset. Gates: `cargo test --lib` **289 passed / 0
  failed / 2 ignored** (was 273); `cargo check --all-targets` exit 0, 0 warnings; `tsc` 0;
  `check:voyage` 146; `check:tokens` 210/4; `check:settings` 7; `check:telemetry` OK;
  `check:display` 394; `check:view` 436; `check:menu` 692; `check:palette` / `check:catalog` /
  `check:symbols` OK; `npm run build` exit 0; `git diff --check` clean.
  `src-tauri/Cargo.toml` untouched and excluded from the commit. Owed: live `npm run tauri:dev`
  pass (V011 migration line once, then no-op) and `npm run tauri build`.

- **Working tree (uncommitted) — Scratchpad `×` closes and removes its polyline (2026-12-27,
  follow-up).** `MeasureScratchpad`'s `×` now clears the chart entry as well as closing the modal.
  `ChartView.closeScratchpad` routes through the same overlay `remove(...)` path the completed tag's
  `×` uses: `remove(null)` clears the active polyline draft (previewing → armed, keeping completed
  measurements and the tool), otherwise `remove(scratchpadPolylineId)` removes the scratchpad's
  last-completed polyline; then it clears `scratchpadPolylineId` and sets `scratchpadOpen(false)`.
  `reduceMeasureState`'s `remove` action now accepts `string | null` (`null` clears the draft) and
  the overlay `remove(id: string | null)` resets `leftDown` and logs `removed active draft` /
  `removed measurement <id>`. The scratchpad's completed polyline is now an explicit
  `scratchpadPolylineId` state (set by a layout effect when a polyline finishes while the scratchpad
  is open; cleared when that measurement leaves the summary, on `startMeasure`, `clearMeasurements`,
  `armVrmEbl` and close) rather than a derived fallback, so an older polyline cannot linger after
  dismissal; `Copy for Excel` (TSV) and `Finish` are unchanged. The close button labels read
  `Close polyline scratchpad and remove polyline` / `Close and remove polyline`. Gates:
  `check:telemetry` adds `remove(null)` reducer tests plus overlay / ChartView / scratchpad wiring
  needles (and `check:menu` pins the close path); `npx tsc --noEmit` 0; `check:tokens` 210/4;
  `check:settings` 7; `check:telemetry` OK; `check:menu` 690; `check:view` 436; `check:display` 394;
  `check:palette` / `check:catalog` / `check:symbols` OK; `npm run build` exit 0 (CSS 130,449 B, JS
  1,694,828 B); `git diff --check` clean. No Rust change; `src-tauri/Cargo.toml` untouched and
  excluded from the commit. Owed: live `npm run tauri:dev` pass (scratchpad `×` during a draft clears
  the draft and closes; after finish removes the completed polyline while other measurements stay;
  reopening does not resurrect it; Copy/Finish unchanged) and `npm run tauri build`.
- **Working tree (uncommitted) — Measurement & VRM/EBL UX tweaks (2026-12-27).** Four targeted
  fixes before Voyage Plan Milestone 1. **VRM/EBL close:** the panel `×` Button stops
  `pointerdown`/`click` propagation and `vrmEblOverlay.beginPanelDrag` refuses an activatable
  pointer start (`isActivatableTarget`, now one shared helper in `src/domTargets.ts`), so the drag
  no longer captures and swallows the close; closing an instance removes its overlay ring/bearing/
  anchor, panel, handles and status-bar pill in one provider transaction; `Clear VRM/EBL` remains
  and the Tools submenu now generates one `Close VRM/EBL <n>` row per live instance
  (`VrmEblMenuState.instances`, `closeVrmEbl(id)`, capped by `VRM_EBL_MAX_COUNT_MAX`) so closing
  one of two leaves the other intact. **Completed-tag dismiss:** `reduceMeasureState` gains a
  `remove` action + overlay `remove(id)`; completed tags carry a compact `Button` `×`
  (`chart-measure__close`, `pointer-events: auto` on the button only) that stops pointer
  propagation and removes that measurement immediately; the live draft tag stays
  `aria-hidden` + `pointer-events: none`. **Polyline finish controls:** `Enter` finishes once ≥ 1
  leg exists (explicit ≥ 2-vertex guard before `preventDefault`), `Tools → Measurement` gains
  `Finish polyline` (disabled with reason unless `measure.canFinish`), and the scratchpad has a
  `Finish` action; `completePolyline()` is the one shared commit path. **Scratchpad:** new
  `src/components/MeasureScratchpad.tsx` — draggable header (pointer capture + clamp against
  `.chart-view__map-frame` via `ResizeObserver`, `onLostPointerCapture` resets a stuck drag),
  token-only `.measure-scratchpad*` rules using the `--chart-*` chrome trio, rows `S1`, `S2`, …
  with Bearing + Range (`tabular-nums`), Total at the bottom (`—` when there are no legs),
  `×` close, `Copy for Excel` TSV (header + leg rows + Total row, clipboard refusal notified) and
  `Finish`. Opens with `Polyline Measure`, logs the live draft, then shows the most recent
  completed polyline after a finish so the TSV copy still works; hidden on idle. Pure helpers
  `polylineLegLabel` / `polylineScratchpadRows` / `polylineScratchpadTsv`; `MeasureSummary` gains
  `canFinish` + `draft`. Open Code review: native `ocr review` had no LLM endpoint configured, so
  the `ocr delegate` workspace spec (12 files) was reviewed against the resolved rules; three
  valid fixes folded in (shared `src/domTargets.ts` dedupe, `onLostPointerCapture`, placeholder
  Total) plus `setScratchpadOpen(false)` on `armVrmEbl`. Gates: `npx tsc --noEmit` 0;
  `check:tokens` 210/4; `check:settings` 7; `check:telemetry` OK; `check:menu` 687; `check:view`
  436; `check:display` 394; `check:palette` / `check:catalog` / `check:symbols` OK; `npm run build`
  exit 0 (CSS 130,449 B, JS 1,694,238 B); `git diff --check` clean. No Rust change;
  `src-tauri/Cargo.toml` untouched and excluded from the commit. Owed: live `npm run tauri:dev`
  visual pass (VRM/EBL close + per-instance close, tag `×`, Enter / Finish polyline, scratchpad
  drag/clamp/TSV copy, Day/Dusk/Night) and `npm run tauri build`.
- **Working tree (uncommitted) — Tooltip & disabled-reason readability promoted to a global Rule 7
  rule (2026-12-26).** Audit: no bespoke tooltip component exists — tooltips are native `title`
  attributes plus the hover `Popover` (`SetupInfoPopover`), no `role="tooltip"`/`.ui-tooltip`, no
  `filter:` in `src/`. Leak fixed: `.ui-toggle-row:has(.ui-switch__input:disabled) { opacity: 0.55 }`
  dimmed the whole row, and `SetupChartsSection`'s disabled `— not installed` overlay row hosts its
  `ⓘ` `SetupInfoPopover` in the sibling `ui-toggle__info` slot, so the popover plate/ink were
  multiplied by 0.55 — the dim is now scoped to `.ui-toggle-row:has(.ui-switch__input:disabled)
  .ui-toggle`. `.ui-popover` declares token plate + ink and pins `opacity: 1` / `filter: none`;
  disabled reasons keep the tooltip-safe `aria-disabled` + `title` shape (context-menu rows dim ink
  with `color` only; `Button` gains `.ui-btn[aria-disabled="true"]` with the same `opacity: 0.55`,
  every `Button` `:hover` guard — `.ui-btn*`, `.chart-zoom__btn`, `.app__statusbar__tool-pill` —
  excludes it, and `NavRail` disables entries with `aria-disabled` so
  its `title` label tooltip still surfaces). Guards: `check:telemetry` walks every rule of `ui.css` /
  `App.css` (dimmed tooltip carrier, disabled dim on a tooltip host, label-scoped toggle dim,
  `.ui-popover` declarations, `Toggle` `info` outside `<label>`, `NavRail` shape, `:hover` guards);
  `check:menu` pins the disabled-reason `title` wiring + colour-only row; all tamper-tested. Docs:
  `ui-standards` §6 + checklist, `MASTER_GUARDRAILS` Rule 7, `tauri-standards` Rule 7; decision log
  `[2026-12-26] Tooltip & Disabled-Reason Readability (Rule 7 Global Rule)`. Gates: `tsc` 0,
  `check:tokens` 210/4, `check:menu` 674, `check:telemetry` OK, `check:view` 436, `check:display` 394,
  `check:palette` / `check:catalog` / `check:symbols` OK, `npm run build` exit 0,
  `git diff --check` clean. `src-tauri/Cargo.toml` untouched and unstaged. Owed: live
  `npm run tauri:dev` visual pass + `npm run tauri build`.
- **HEAD — VRM/EBL focus-loss fix: layer reinstall no longer gated on `map.isStyleLoaded()` (2026-12-26).**
  Root cause: `vrmEblOverlay.installLayers()` returned early when `map.isStyleLoaded()` was false.
  MapLibre reports that false while any source/tile is loading — including inside `style.load` —
  so after a style rebuild (or during a focus-refresh window) the four `routepro-vrm-ebl` layers
  were never re-created and `setData` was skipped, while the provider-backed DOM panels/handles
  stayed visible. Fix: install keyed on a `styleReady` flag set by `style.load` (one lazy
  `map.getStyle()` probe if the listener attached late), whole four-layer group re-created in paint
  order when any layer is missing (so casing is never re-added above the line), `dataPending` +
  `idle` retry, window `focus` repair / `blur` drag cancel, authoritative provider `getState()`
  read by `ChartView` (no stale ref snapshot), empty-collection guard while instances exist, and
  boolean-coerced opacity expressions (`["boolean", ["get", "active"], false]`, 0.95/0.55 line,
  1/0.7 anchor). Regression checks added to `check:telemetry` (no `map.isStyleLoaded()` gate,
  whole-group reinstall, repair/guard wiring, focus-flip pure feature integrity). Gates:
  `tsc` 0; `check:tokens` 210/4; `check:settings` 7; `check:telemetry` OK; `check:menu` 666;
  `check:view` 436; `check:display` 394; `check:palette` / `check:catalog` / `check:symbols` OK;
  `cargo test --lib` 273 passed / 0 failed / 2 ignored; `cargo check --all-targets` 0 warnings;
  `npm run build` exit 0 (197 modules, CSS 127.23 kB, JS 1,687.18 kB); `git diff --check` clean.
  `src-tauri/Cargo.toml` untouched and excluded from the commit. Owed: live `npm run tauri:dev`
  confirmation of the focus-loss scenario + `npm run tauri build`.
- **HEAD `1797d7b` — Combined VRM/EBL tool (Slice 2) + seven Slice 1 review fixes (2026-12-26).**
  New pure `src/vrmEbl.ts` (spherical `destinationPoint`, 72-segment closed ring, handle points,
  `VrmEblInstance`/state helpers with stable non-reused ordinals, newest-first
  `enforceVrmEblMaxCount`, readouts via `units_distance`, GeoJSON FeatureCollection,
  `isToolOverlaySourceId` covering `routepro-measure` + `routepro-vrm-ebl`) and the session provider
  `src/vrmEblProvider.tsx` (synchronous `stateRef` + React state, actions arm/disarm/create/update/
  focus/close/clear, cap eviction logged once; mounted in `App.tsx` with
  `settings.vrm_ebl_max_count`). New MapLibre adapter `src/vrmEblOverlay.ts`: `routepro-vrm-ebl`
  source + four token-only layers (`vrm-ebl-line-casing` / `-ring` dashed / `-bearing` solid /
  `-anchor`), active-instance emphasis via a feature property + paint `case`, `style.load`
  re-install with fresh palette + data re-push, `readAppliedDisplay` exclusion via
  `isToolOverlaySourceId`, DOM pointer-capture drags (`beginHandleDrag` / `beginPanelDrag`) with
  `map.unproject` (no feature query), live drag patch rendered through rAF, 500 ms placement guard,
  `Escape` precedence (drag → placement → focused panel returns focus to map; never steals from
  modal/menu/popover/drawer/inspector). New shared `src/chartPointerChrome.ts` (owner-set per map
  for `.maplibregl-crosshair` and `isEnabled()`-guarded `doubleClickZoom` restore) used by both
  overlays. New components `VrmEblLayer.tsx` (floating LED panels upper-right/non-overlapping,
  draggable header, clamped; active instance's anchor/range/bearing handles; `Card`/`Button` only),
  `VrmEblPills.tsx` (left status-bar pills `VRM/EBL <n>`, `--success` LED active/focused vs
  `--text-faint` inactive, `aria-pressed`, click-to-focus; rendered before warning Badges) and
  `settings/ToolsPane.tsx` (Combobox 1–8 for the cap; new 7th `Tools` Settings section in TS + Rust
  `TABS`, parity 7). Context menu: Tools submenu adds `Combined VRM/EBL` (disabled with reason at
  cap) and `Clear VRM/EBL`; placement modes mutually exclusive. Rust: `vrm_ebl_max_count` (i64,
  default 2, clamped 1..=8, legacy-JSON default + clamp tests; JSON settings only — no SQLite
  migration). Slice 1 review fixes folded in: R&B `detail > 1` + 500 ms finish guard, pointer-scale
  duplicate-click tolerance (pure epsilon 0.01 m), antimeridian-safe `midpointLngLat`/`labelAnchor`
  with copy return + tests, `.chart-inspect` in the Escape stop-list, `isEnabled()`-guarded
  double-click zoom ownership (now shared), measurement-source hits filtered before `inspectAt`,
  and `isToolOverlaySourceId` behaviour-tested in `check:display`. Pre-commit Open Code review of
  the working tree also fixed cross-adapter pointer-chrome ownership, widened range/LED slots to
  12ch for max ranges and ensured panel Escape really moves focus to the map canvas. Gates:
  `npx tsc --noEmit` 0; `check:tokens` 210/4; `check:settings` **7** sections; `check:telemetry` OK
  (VRM/EBL pure math/state/eviction/GeoJSON, purity, CSS token-only, wiring, shared chrome);
  `check:menu` **666**; `check:view` 436; `check:display` **394**; `check:palette` / `check:catalog`
  / `check:symbols` OK; `cargo test --lib` **273 passed / 0 failed / 2 ignored**; `cargo check
  --all-targets` exit 0, 0 warnings; `npm run build` exit 0 (197 modules, CSS 127.23 kB, JS
  1,686.37 kB); `git diff --check` clean. `src-tauri/Cargo.toml` untouched and excluded from the
  commit. Owed: live `npm run tauri:dev` visual pass (VRM/EBL handles, panel drag/clamp, pill
  focus/close, cap-lowering eviction, Day/Dusk/Night, Escape ladder, measurement review fixes) and
  `npm run tauri build`.
- **HEAD `cd308e6` — Measurement tools (Slice 1): Tools submenu, Range & Bearing Line and Polyline (2026-12-26).**
  New pure `src/chartMeasure.ts` (spherical haversine on mean radius 6 371 008.8 m, initial TRUE
  bearing wrapped `000.0–359.9°T`, leg/cumulative totals, `units_distance` nm/km readouts at fixed
  3 decimals, deterministic `m-N` ids, the idle → armed → previewing state machine with R&B
  auto-finish and polyline append/finish/cancel/clear, GeoJSON FeatureCollection builder, last-leg
  midpoint `labelAnchor`, readout strings) and the MapLibre adapter/controller
  `src/chartMeasureOverlay.ts` (source `routepro-measure` + five layers `measure-line-casing` /
  `measure-line` / `measure-line-preview` / `measure-vertex` / `measure-cursor` painted from the
  scheme's `--chart-text` + `haloFor(palette)` casing + `--chart-hud-surface` discs, zero new
  tokens). The overlay is chrome outside `DisplayPlan`; `readAppliedDisplay` filters
  `MEASUREMENT_SOURCE_ID` out of the measured source list (no false reconcile), `style.load`
  re-installs layers with the fresh palette and re-pushes the GeoJSON, brightness never dims it.
  Interaction: crosshair via MapLibre's `maplibregl-crosshair` class, `doubleClickZoom` disabled
  while a tool is active, 300 ms trailing-click guard after a finish, pan-drag click suppression,
  `Escape` ladder previewing → armed → idle with modal/menu/popover/drawer precedence, `Enter`
  finishes a polyline, right-click menu stays available and right-drag rotation untouched,
  click-to-inspect pauses while measuring and resumes on idle. First real consumer of the context
  menu's one-level submenu: `src/contextMenu/chartMenu.ts` gains the `tools` group (350) and the
  `Measurement` row with `Range & Bearing Line`, `Polyline Measure` and `Clear measurement`
  (disabled with reason until a draft/completed row exists); `ChartMenuData` carries the
  `MeasureSummary`. `ChartView.tsx` mounts the overlay beside the map, skips `readInspectResult`
  through `isConsumingClicks()`, and renders the `chart-measure` tag layer (live draft tag written
  imperatively through refs; completed tags from the discrete summary state); `App.css` adds the
  token-only `.chart-measure*` rules (HUD token trio, `pointer-events: none`, tabular-nums, fixed
  `ch` slots, hidden until positioned). Gates: `check:telemetry` adds the pure-math / reducer /
  GeoJSON / CSS / wiring checks and the `chartMeasure.ts` purity scan; `check:menu` parses the
  `tools` group and pins the submenu/wiring (**635** checks, single `queryRenderedFeatures` kept);
  `check:display` adds `src/chartMeasure.ts` to `pureFiles` and pins `MEASUREMENT_SOURCE_ID`.
  Verification: `npx tsc --noEmit` 0; `check:tokens` 210/4; `check:settings` 6 sections;
  `check:telemetry` OK; `check:menu` 635; `check:view` 436; `check:display` 385; `check:palette` /
  `check:catalog` / `check:symbols` OK; `npm run build` exit 0 (190 modules, CSS 124.26 kB, JS
  1,666.16 kB); `git diff --check` clean. No Rust change (`cargo test --lib` stays 271 passed /
  0 failed / 2 ignored); `src-tauri/Cargo.toml` untouched and excluded from the commit. Owed: live
  `npm run tauri:dev` visual pass (Day / Dusk / Night, cursor, double-click suppression, Escape
  precedence, pan / right-drag) + `npm run tauri build`. Slice 2/3 lookahead noted: `--success` /
  dimmed LED status pills, `vrm_ebl_max_count` in the Settings window defaulting to 2, newest-first
  eviction on cap lowering, floating draggable readout modals.
- **HEAD — Vessel & Resources drawer polish (child tabs, docked handle, provider draft) (2026-12-26).**
  The Vessel sub-pages moved to a **child tab level**: `.setup-drawer__subtabs` (hairline
  `--border-subtle`, `margin/padding-block-start: var(--space-2)`) and `.ui-btn.setup-drawer__subtab`
  selected state = recessed `--surface-sunken` tile, `--tab-border` rim, `--accent-bright` semibold
  copy + 2 px bottom accent (8.66:1 dark / 5.28:1 light; no new token).  The `⋮` handle now docks to
  the panel's outer edge while the drawer is open (`--w-rail/-expanded/-section` → `left: 56/224/320px`,
  `drawerWidth` computed once) so it never crosses the label column; click/drag unchanged.  The
  unsaved draft moved into `VesselProvider` (`VesselDraft` = `form` + `texts` + `dirty`,
  `updateDraft` / `resetDraft`, `VESSEL_MEASUREMENT_FIELDS` in `types.ts`), surviving a `Vessel` ↔
  `Units` switch, with a **Discard** action and the "Unsaved changes." hint reading `draft.dirty`.
  Gates: `tsc` 0, `check:tokens` 210/4, `check:settings` 6, `check:telemetry` OK (new tamper-tested
  block), `check:menu` 608, `check:view` 436, `check:display` 385, `check:palette` / `check:catalog`
  / `check:symbols` OK, `npm run build` exit 0 (CSS 122,982 B, JS 1,652,102 B), `git diff --check`
  clean; no Rust change (271 passed / 0 failed / 2 ignored from `64a9d63`).  `src-tauri/Cargo.toml`
  untouched, excluded from the commit.  Owed: live `npm run tauri:dev` visual pass + `npm run tauri
  build`.
- **HEAD — Vessel record moved into the drawer's Vessel & Resources module (V010) (2026-12-26).**
  `Vessel & Resources` is now a two-view strip (`Vessel` | `Units`, the Charts tabs' teal
  `.setup-drawer__tab` pattern) and **Vessel** (`SetupVesselSection.tsx`, new) edits the record on
  three sub-pages behind a top row of navigation buttons — Identity & Compliance, Dimensions &
  Clearance, Propulsion & Hydrostatics — with 1/3–2/3 `.setup-drawer__field` rows, `ⓘ`
  (`SetupInfoPopover`) at each row's trailing edge and `VesselProvider` mounted around the module.
  Schema **V010** adds 17 `vessel_info` columns (5 text `NOT NULL DEFAULT ''`, 12 nullable `REAL`
  measurements = `Option<f64>` / `number | null`); `normalized()` bounds every field and refuses
  negative / non-finite / over-limit measurements and a Cb outside (0, 1].  Air draft is derived and
  the volatile drafts stay on the voyage plan; ME fuel-burn tables and Excel hydrostatic ingestion
  are deferred and named on the page.  `VesselPane.tsx` is now a read-only pointer summary; no new
  token (`check:tokens` 210/4).  Gates: `cargo test --lib` **271 passed / 0 failed / 2 ignored**,
  `cargo check --all-targets` 0 warnings, `tsc` 0, `check:telemetry` OK (new tamper-tested block),
  `check:menu` 608, `check:view` 436, `check:display` 385, `check:palette` / `check:catalog` /
  `check:symbols` / `check:settings` OK, `npm run build` exit 0 (CSS 122,243 B, JS 1,651,622 B),
  `git diff --check` clean.  `src-tauri/Cargo.toml` untouched, excluded from the commit.  Owed:
  live `npm run tauri:dev` visual pass + `npm run tauri build`.
- **Working tree (uncommitted, on top of `9567e20`) — Day-mode Dusk / Night preview tiles rest like the unselected tabs (2026-12-26).**
  Light-block (`[data-theme="light"]`) value-only edits in `theme.css` + `docs-site/src/css/tokens.css`:
  `--scheme-dusk/night-surface` = `--surface-card` (#ffffff), `-ink` = `--text-dim` (#334155),
  `-halo` = `-rim` (#0369a1 / #334155) with matching glows — the unselected `Dusk` / `Night` tiles in
  Day mode now match the unselected Charts tabs' light surface and text weight with only their
  dark-blue / charcoal rims.  Dark block, selected frames (`-active-bg` / `-active-fg`), Day's green
  frame and `App.css` are untouched.  `check:telemetry`: the Night dark-charcoal assertion is scoped
  to `:root` (unchanged thresholds/message) and the light block gains the Day-mode equalities
  (surface / ink / halo), tamper-tested three ways; tokens 210/4.  Docs: `ui-standards` §8 Day mode
  bullet + special-case cross-reference + token contract, one-sentence mirrors in
  `MASTER_GUARDRAILS` Rule 7 and `tauri-standards` Rule 7.  Gates: `tsc` 0, `check:tokens` 210/4,
  `check:telemetry` OK, `npm run build` exit 0, `git diff --check` clean.  Decision log:
  `[2026-12-26] Day-Mode Dusk / Night Preview Tiles Rest Like the Unselected Tabs`.  Owed: live
  `npm run tauri:dev` visual pass + `npm run tauri build`.
- **HEAD `9567e20` — Scheme preview halo, selected frame and Day baseline (2026-12-26).**
  The unselected `Day` preview tile now rests like an unselected Charts tab: `--scheme-day-rim` is
  that theme's `--tab-border` (#62768c dark 3.13:1 on the card, #7b8ca1 light 3.44:1) and the resting
  face is a quiet light `#dbe4ee` (16.34:1 from black, ink 5.90:1) instead of the near-white
  `#f1f5f9`; the rest rule drops its extra `box-shadow` ring, so a preview at rest is a crisp 1 px
  rim (Dusk / Night frames and hover halos unchanged, as verified in WebView2).  **Special case
  documented** in `ui-standards.md` §3/§7/§8 + checklist, `MASTER_GUARDRAILS.md` Rule 7 and
  `tauri-standards.md` Rule 7: selecting Dusk or Night switches the whole application theme, so a
  preview's settled frame is only ever seen inside its own theme — in Day mode the unselected Dusk /
  Night buttons telegraph their target theme (rim + hover halo) and there is no separate
  selected-in-Day state.  `check:telemetry`: Day-rim grey check replaced by the `--scheme-day-rim ===
  --tab-border` equality, the Day face must sit in the 12…17.5:1 quiet-light band, and the resting
  rule must carry no `box-shadow` (both tamper-tested).  Gates: `tsc` 0, `check:tokens` 210/4,
  `check:telemetry` OK, `npm run build` exit 0, `git diff --check` clean.  Decision log:
  `[2026-12-26] Scheme Preview Day Baseline and the Theme-Switching Special Case`.  `src-tauri/Cargo.toml`
  untouched.  Owed: live `npm run tauri:dev` visual pass + `npm run tauri build`.
- **Committed in `9567e20` — Scheme preview hover halo + settled selected frame (2026-12-26).**
  Follow-up polish on the `Day / Dusk / Night` preview buttons in `SetupDrawer`: the hover cue is
  now a **ring plus a soft glow** (`--scheme-<tone>-halo` + `--scheme-<tone>-glow`,
  `box-shadow: 0 0 0 2px var(--scheme-halo), 0 0 12px 2px var(--scheme-glow)`) instead of a ring in
  `--scheme-rim`, which vanished inside the dark Dusk / Night fills (halo vs own face: Dusk 7.12:1,
  Night 10.90:1 dark; 3.73:1 / 3.40:1 light — Day keeps its halo-first grey ring and no fill
  change).  `aria-checked="true"` is the settled state: active fill inside a 2 px ring of its own
  ink (border + `inset 0 0 0 1px var(--scheme-active-fg)`), bold copy, no glow.  Six new tokens per
  block in `theme.css` + `docs-site/src/css/tokens.css` (`check:tokens` 210/4).  `check:telemetry`
  measures the halo/glow declarations, halo ≥ 3:1 on the card and on the dark faces, the seven-alias
  tone mapping, and that hover/selected never reference `--scheme-rim`; tamper-tested.  Gates:
  `tsc` 0, `check:tokens` 210/4, `check:telemetry` OK, `npm run build` exit 0, `git diff --check`
  clean.  Rules/docs: `ui-standards` §3/§7/§8 + checklist, `MASTER_GUARDRAILS` Rule 7,
  `tauri-standards` Rule 7, `interface-design-and-review` skill; decision log entry
  `[2026-12-26] Scheme Preview Hover Halo and Settled Selected Frame`.  Not committed (no checkpoint
  requested); `src-tauri/Cargo.toml` untouched.  Owed: live `npm run tauri:dev` visual pass +
  `npm run tauri build`.
- **HEAD `2257b44` — Segmented buttons, theme selector preview buttons and disclosure fold-in (2026-12-26).**
  Final sidebar/drawer polish pass before the right-click context-menu planning pass.
  **Segmented buttons:** `RadioGroup` gained a second shape of the one radio control —
  `variant="segment"` (native radio input stays in the DOM for arrow-key traversal) — plus
  `caption` / `help`; `ui.css` carries `.ui-radio-group--segment` (equal-width `minmax(0, 1fr)`
  grid, no radio circle) and `.ui-radio--segment` (`--tab-border` rim, raised hover, orange
  `--segment-active-bg` / `--segment-active-fg` selected state, `.ui-radio__mark` not rendered).
  `SetupDisplaySection` now renders the S-52 display category (`Base` / `Standard` / `Other`) as
  that segmented row with its explanation behind the caption row's `ⓘ`.  **Theme selector preview
  buttons:** `Day / Dusk / Night` left the Display tab — `SetupDrawer` mounts them as a
  `radiogroup` of `Button`s (`role="radio"`, `aria-checked`, roving tabindex via the shared
  `nextTabIndex`, `handleSchemeKeys`, `schemeButtonId`) **directly below the four-tab Charts strip**
  in `.setup-drawer__scheme-bar` (hairline + light padding), each wearing
  `.setup-drawer__scheme-button--<tone>` in `App.css` over five `--scheme-<tone>-*` tokens — Day
  light face / grey rim / bold green selected ink, Dusk dark slate / blue rim / bold white, Night
  dark charcoal / charcoal rim / bold white.  **Tokens:** `--segment-active-bg #c94f08` +
  `--segment-active-fg #ffffff` and 15 `--scheme-*` faces in `theme.css` `:root` +
  `[data-theme="light"]` (only the three rims remap), mirrored into `docs-site/src/css/tokens.css`
  (`check:tokens` 164/4 → **198/4**).  **Disclosure:** both remaining Display-tab prose paragraphs
  (scheme-sets-the-theme, Base-always-drawn) are gone — they live in the groups' `ⓘ`
  `SetupInfoPopover`s.  Gates: `check:telemetry` adds the orange pair/hue, the segmented and
  preview token-only rule sets, every `--scheme-*` pair + rim, the scheme bar's placement between
  the tab strip and the tab panel, and the scheme picker's absence from `SetupDisplaySection`;
  `tsc` 0; `check:view` 436; `check:display` 385; `check:palette` / `check:catalog` /
  `check:symbols` / `check:settings` OK; `npm run build` exit 0 (CSS 119.58 kB, JS 1,616.72 kB);
  `git diff --check` clean.  Rules/docs: `ui-standards` §3/§4/§4d/§7/§8 (+ two standards and the
  checklist), `MASTER_GUARDRAILS` Rule 7, `tauri-standards` Rule 7, the
  `interface-design-and-review` skill, user-help `getting-started.md` / `using-the-dashboard.md`;
  decision log entry `[2026-12-26] Drawer Polish: Segmented Buttons, Theme Preview Buttons and
  Disclosure`.  `src-tauri/Cargo.toml` left untouched (pre-existing working-tree change).  Owed:
  live `npm run tauri:dev` visual pass (three preview faces, orange segment, scheme bar) +
  `npm run tauri build`.
- **Prior HEAD `a37c3f0` — Navigation & drawer layout standard + teal submenu tab polish (2026-12-25).**
  `SetupDrawer.tsx` restructured to the three-surface model's surface 1: the rail carries the
  **top-level module tree** `SETUP_MODULES` — `Charts` (default, first), `Voyage Planning`,
  `Hydro & Met`, `Vessel & Resources`, `Help & Support` — and `Charts` opens a **four-tab
  simulated strip** `CHARTS_TABS` (`display` / `depths` / `features` / `catalog`, cap 4–5) as a
  real `role="tablist"` (roving tabindex, Arrow/Home/End, `aria-labelledby` tabpanel,
  `data-setup-module` / `data-setup-tab`). Module → content: `Charts` tabs → Display
  (`SetupDisplaySection`), Depths & Bathymetry (`SetupDepthsSection`), Features & Symbols
  (`SetupTextSymbolsSection` + `setup-drawer__divider` + `SetupChartFeaturesSection`),
  Catalog & Overlays (`SetupChartsSection`); `Hydro & Met` → `SetupTidesCurrentsSection`;
  `Vessel & Resources` → `SetupUnitsSection` + `SetupPlaceholderSection`; `Help & Support` →
  `SetupWorkspaceSection`; `Voyage Planning` → `SetupPlaceholderSection` (new file, honest "Not
  built yet" state). Reducer: `module` replaces `section`; `tab` state (`SET_TAB`); Esc ladder
  `module → rail → closed`; focus restores to `[data-setup-module]`. Control ergonomics:
  `SetupDepthsSection` depth shading is a state-titled `Toggle` — `Depth shading (4 shades)` —
  with contour explanations in each `Input`'s `help` disclosure (no `RadioGroup`, no inline
  `hint`); `SetupTextSymbolsSection` boundary / point-symbol styles are state-titled `Toggle`s
  (`BOUNDARY_STATE` / `POINT_SYMBOL_STATE`, `Paper chart` stays the documented no-op) — no
  `RadioGroup`. `SetupChartsSection`: `const actions = (` (Chart catalog… / Return to chart /
  Install chart archive file…) at the top, state below dividers; the 11 static `ui-defrow` rows
  moved into `archiveRecord(active, activeKind, palette)` behind the active-chart row's
  **Chart properties** `ⓘ` disclosure. `App.css`: layout-only `setup-drawer__tabs` (2×2 grid),
  `setup-drawer__tab`, `setup-drawer__panel`, `setup-drawer__divider` (tokens only). Surfaces 2
  (tool toolbar) and 3 (right-click context menu) documented as reserved/not built. Gates:
  `check:telemetry` rewritten for the module tree / tab cap / routing / ergonomics / actions-first
  order / record-in-disclosure; `tsc` 0; `check:view` 436; `check:display` 385; `check:palette`,
  `check:symbols`, `check:catalog`, `check:settings`, `check:tokens` 158/4 OK. Rules/docs:
  `MASTER_GUARDRAILS` Rule 7, `ui-standards` §4d (SetupDrawer row, ChartCatalogModal row, §7
  check list), `tauri-standards` Rule 7, `AGENTS.md`, `README.md`, user-help
  `using-the-dashboard.md` / `getting-started.md` / `verification.md`. Decision log entry
  `[2026-12-25] Navigation & Drawer Layout Standard`. **Polish pass:** `--tab-active-bg` (#0e8177
  teal) / `--tab-active-fg` (#ffffff) / `--tab-border` (#62768c dark, #7b8ca1 light) in `theme.css`
  `:root` + `[data-theme="light"]` (mirrored to `docs-site/src/css/tokens.css`; `check:tokens`
  164/4); `.ui-btn.setup-drawer__tab` in `App.css` — `--tab-border` rim + raised hover unselected,
  teal fill + white text on `[aria-selected="true"]` (`active` no longer passed to the tab
  `Button`), `text-wrap: balance`; `SetupUnitsSection`'s inline paragraph folded into a `Units`
  `ⓘ` disclosure; `check:telemetry` measures the token contrast + teal hue + token-only tab rules;
  `ui-standards.md` gains **§8 Navigation & Drawer Layout Standard** (three surfaces, module tree,
  4–5-tab cap, submenu tab standard, control ergonomics), mirrored in `MASTER_GUARDRAILS` Rule 7,
  `tauri-standards` Rule 7 and the `interface-design-and-review` skill; decision log entry
  `[2026-12-25] Navigation Polish: Teal Submenu Tabs, Tab Tokens and Units Disclosure`. Owed: live
  `npm run tauri:dev` visual pass (rail tree, four tabs, teal tile, state-titled toggles) +
  `npm run tauri build`.
- **Prior HEAD `9687a4a` — Chart role separation (Pass 1 `b550463` + Pass 2), pan/zoom flash fixes, overlay labels (2026-12-23).**
  **Pass 1 (`b550463`):** `chart_manifest.rs` `CHART_ROLES` / `chart_role_for`; `ChartCoverage.role` +
  `ChartStatus.active_role` (derived, no migration); `activate_external` refuses a picked overlay
  archive (specialty-drop-zone sentence, zero writes, +1 test); overlay visibility is
  `layout.visibility` (R4: `installedOverlays`, `overlayVisibilityKey`, `applyOverlayVisibility` /
  `overlayVisibilityFromMap`, `DisplayDiff.layoutOnly`, `overlayKey` effect trigger).  **Pass 2:**
  R2 — `decideSwitch` / `pickChartForView` / `selectCompositedCells` / `decideMltBackdrop` /
  `coverageFeatureCollection` + `buildChartStyle` + `planDisplay.coverageArchiveIds` key off
  `role === "overlay"`; `resolveOverlays` requires `role === "overlay"` AND the adapter `kind`.
  R5 — persisted `overlay_inspect` (Rust `#[serde(default)]` false, no migration, mirrored TS),
  `includeOverlays = false` in `isInspectableFeature` / `inspectRows` / `inspectAt`, compact Toggle
  "Inspect overlays on click" in the Charts overlay group, `overlayControlsRef` in ChartView.
  R6 — adapter `minZoom` / `labelField` (`ac_label` BOEM, `null` USACE) / `labelMinZoom` / `labelRole`;
  `minzoom` + opacity ramps (0.06→0.18 fill, 0.25→0.9 outline by z8); `symbol` label layer
  (`coalesce(ac_label, AC_LAB)`, `text-allow-overlap: false`, `text-optional: true`);
  `overlayLabelLayerId` + `overlayLayerIds` are the one id source.  **Flash fixes:** MapLibre
  `Style.serialize()` returns `undefined` while `!_loaded` → `readAppliedDisplay` read an empty
  structure → false `archive`/`reconcile` rebuild → double flash.  Fix A (`if (!style) return tracked
  ?? UNTRACKED`), Fix B (`sameChartStatus` / `stableJson` gates `syncChartStatus`, `statusRef` updated
  eagerly, `onChartChanged` routed through it), Fix C (tier bump held while `autoSwitchTargetRef` is
  set, and M1 re-bumps when the switch did not land).  Diagnostics: `setStyle` / `symbol refresh`
  traces are `logDebug` with no planKey dump; the `readAppliedDisplay inconsistent` drift trace stays;
  `traceStamp` / `styleRebuildCount` / `effectDepsRef` / `lastRebuildAtRef` / `settleSeqRef` stripped.
  Gates: `cargo test --lib` **268 passed / 0 failed / 2 ignored**; `cargo check --all-targets` 0
  warnings; `tsc` 0; `npm run build` exit 0 (166 modules, CSS 114.14 kB, JS 1,608.03 kB);
  `check:catalog` / `check:display` / `check:view` / `check:telemetry` / `check:palette` /
  `check:tokens` 148/4 / `check:symbols` / `check:settings` OK; `git diff --check` clean.  Report
  `tile-sandbox-eval/38-chart-role-pass2-flash-review.md`.  Owed: live `tauri:dev` seam check +
  `npm run tauri build`.
- **Prior HEAD `32a3c7f` — Specialty drop zone on the catalog modal (2026-12-23).**
  New `src/fileDrop.ts`: `useFileDropZone({ onDrop, enabled, onBlocked })` → `{ zoneRef, dragActive }` —
  the one rect-gated `safeDragDrop` wrapper (event `position` ÷ `devicePixelRatio` against the zone's
  `getBoundingClientRect()`), shared by the catalog modal and the specialty panel (Rule 12).
  `ChartCatalogModal.tsx` gains the entry point: a compact `Card variant="sunken"` near the top
  (**Specialty overlay archives (BOEM / USACE)**) with **Choose overlay archive…** (`pickFile`,
  `.pmtiles`) and a drop zone; a drop or pick calls `openSpecialtyPipeline(path)` →
  `setPipelineEntries([])` (no ENC entry), `pipelineSeed = { path, kind: null }`, `pipelineOpen`;
  the zone is disabled while `busy || pipelineOpen` (`enabled: !busy && !pipelineOpen`) and
  `closePipeline` clears the seed.  `ChartPipelineModal.tsx` gains specialty mode: optional
  `specialtySeed?: SpecialtyIngestSeed | null`, `const specialty = specialtySeed !== null;`, the
  session effect returns early (`if (specialty) return undefined;`) and so does `autoConvert`,
  `const working = !specialty && phase === "working";`, the specialty hint (`SPECIALTY_HINT`), the
  stage chrome hidden (`specialty ? null : (`), a single Close footer and the title
  "Chart pipeline — specialty overlay"; `<SpecialtyIngestPanel disabled={working} seed={specialtySeed}
  onLog={append} onInstalled={onInstalled} />` sits beside the same rolling `role="log"` card.
  `SpecialtyIngestPanel.tsx`: `seed` prop + exported `SpecialtyIngestSeed`, `normalizeKindChoice`, a
  once-only seed sniff (`seededPathRef` guard), and its own drop effect replaced by `useFileDropZone`.
  `SetupChartsSection.tsx` copy now points at the Chart catalog… specialty drop zone.  Gates:
  `check:catalog` (new `src/fileDrop.ts` block, panel/seed needles, specialty-mode invariants,
  catalog modal entry-point block); `AGENTS.md` specialty row; `ui-standards` §4d.  Gates: `tsc` 0;
  `check:view` / `check:display` / `check:telemetry` / `check:palette` / `check:symbols` /
  `check:catalog` OK; `check:tokens` 148/4; `check:settings` 6; `npm run build` exit 0 (166 modules,
  CSS 114.14 kB, JS 1,602.54 kB); `git diff --check` clean.  No Rust change (Cargo tests stay at
  266 passed / 0 failed / 2 ignored from `12101a5`).  Report
  `tile-sandbox-eval/37-specialty-drop-zone-catalog-review.md`.  Owed: the live drop/pick pass on
  the catalog modal and `npm run tauri build`.
- **Prior HEAD `12101a5` — Staged specialty overlay ingest, pass-through .pmtiles (2026-12-23).**
  New `src-tauri/src/chart_specialty.rs` (1 027 lines incl. 6 tests): pure
  `classify_overlay_kind(requested_kind, metadata overlay_kind, metadata_kind, vector_layers)`
  → `boem-blocks` / `usace-survey` by the archive's own `vector_layers` (`boem_blocks` /
  `usace_survey`) or metadata, with the four refusal families `bake-required` (GeoJSON / GeoPackage
  / Shapefile), `kind-mismatch` (explicit choice contradicts the evidence), `ambiguous`,
  `unrecognised`; `sniff_specialty` (read-only: container sniff → `ChartArchive::open` →
  `chart::read_metadata` → classify → `source_sha256`); `ingest_specialty` — stage under
  `.staging/convert-specialty-<archive_id>/` (`chart_acquire::stage_copy`), re-hash and compare with
  `source_sha256`, verify the staged copy (`ChartArchive::open`, archive-id equality, the adapter
  `sourceLayer` present in `vector_layers`, `output_sha256`), then `ChartStore::commit_specialty`
  (single-flight, `chart_manifest::is_overlay_kind` assertion, `already_installed` short-circuit,
  same-kind supersede via `delete_archive_tx` in one transaction, `is_active: false` —
  `force_active = false`, previous file retired into `.obsolete`), then the v1 receipt at
  `charts/specialty/<archive_id>.json` (`schema_version`, `kind`, `archive_id`, `title`,
  `source_file_name`, `source_sha256`, `output_sha256`, `output_bytes`, `detected_by`,
  `tool: "pass-through"`, `tile_type`, `min_zoom`, `max_zoom`, `built_epoch_secs`) — a receipt write
  failure is logged and reported (`receipt_written: false`), the row stands.  A refusal is an `Ok`
  outcome with zero store writes; staging is discarded on every failure path
  (`chart_store::discard_staging_dir` made `pub(crate)`; `STAGING_DIR` too).  `chart.rs` gains
  `read_metadata` (raw metadata JSON, ~12 lines).  Commands **12 → 14**:
  `sniff_specialty_archive`, `ingest_specialty_archive` (`chart_catalog_api.rs`, blocking tasks; the
  ingest emits `CHART_EVENT` on a non-refused outcome).  TS: `SpecialtySniff` /
  `SpecialtyIngestOutcome` in `types.ts`, `sniffSpecialtyArchive` / `ingestSpecialtyArchive` in
  `chart.ts`; new `SpecialtyIngestPanel.tsx` mounted inside `ChartPipelineModal` (`safeDragDrop` with
  rect + `devicePixelRatio` gating, `pickFile` fallback, `Combobox` kind `Detect from file` /
  `boem-blocks` / `usace-survey`, `Spinner`, `Toast`, `ui-defrow` facts, `disabled={working}`,
  `onLog={append}`, `onInstalled={onInstalled}`).  Charts overlay popover/hint now point at
  **Chart catalog… → Chart pipeline (Specialty overlay archives)**.  Gates: `check:catalog` 12 → 14
  commands + new §3c block (ingest API, refusal codes, no SQL, `OVERLAY_SOURCE_LAYERS` ↔
  `chartOverlays.ts` `sourceLayer` mirror, store guard, module, tests, panel wiring + forbidden
  list, modal mount); `check:telemetry` one new copy needle.  Rules: `AGENTS.md` specialty row,
  `ui-standards` §4d `Spinner` paragraph.  Gates: `cargo test --lib` **266 passed / 0 failed /
  2 ignored**; `cargo check --all-targets` 0 warnings (dev tree stopped first); `tsc` 0;
  `check:view` / `check:display` / `check:telemetry` / `check:palette` / `check:symbols` /
  `check:catalog` OK; `check:tokens` 148/4; `check:settings` 6; `npm run build` exit 0 (166 modules,
  CSS 114.14 kB, JS 1,600.28 kB); `git diff --check` clean.  Report
  `tile-sandbox-eval/36-specialty-ingest-slice1-review.md`.  Owed: a live drop/pick of a real BOEM /
  USACE `.pmtiles` (none on this machine) and `npm run tauri build`.
- **Prior HEAD `b839dc3` — BOEM / USACE overlay archives installable (2026-12-23).**
  `chart_manifest.rs`: `INSTALLABLE_KINDS` 1 → **3** (`s57-pmtiles`, `boem-blocks`,
  `usace-survey`; `KNOWN_KINDS` stays 6, `raster-tiles` / `bathymetry` / `radar` still refused
  with the kind named) + new `OVERLAY_KINDS` and `is_overlay_kind`; `installability()` unchanged
  in logic.  `chart_store.rs`: `commit_staged` never activates an overlay archive
  (`let activated = !overlay && (force_active || previous_was_active || active_now.is_none());`,
  + an info log) and `activate_installed_inner` refuses one with a reason naming the overlay kind;
  new store test `an_overlay_archive_installs_from_the_catalog_and_is_never_the_active_chart`
  (catalog view `kind_installable`, plan accepts, install on an empty inventory activates nothing,
  `activate_installed` refused, a chart installed beside it becomes active) → `cargo test --lib`
  **260**.  `chartOverlays.ts`: both adapters `installable: true` + `isOverlayArchiveKind(kind)`;
  `chartDisplayPlan.ts` filters overlay kinds out of the viewport switch candidates (a BOEM/USACE
  archive is never proposed for the active chart; auto-switch can't pick one).  Copy updated where
  it claimed the build installs S-57 charts only (Charts-section overlay popover + hint, App
  visibility toasts, `settings.rs` / `types.ts` comments) — the ship-no-second-installer-UI rule
  stays.  Gates: `check:view` (installable true + helper), `check:display` (resolveOverlays
  `not-installed → visible/hidden` + overlay row never a switch candidate, 359 → **361**),
  `check:telemetry` (new overlay copy needles; negatives for `installable: false` and the old
  claim), `check:catalog` (`INSTALLABLE_KINDS` = the three, `OVERLAY_KINDS` / `is_overlay_kind`,
  the store activation guard and the store test).  Rules: `MASTER_GUARDRAILS` Rule 7,
  `tauri-standards` Rule 7, `AGENTS.md`.  Gates: `cargo test --lib` **260 passed / 0 failed /
  2 ignored**; `cargo check --all-targets` 0 warnings (dev tree stopped first); `tsc` 0;
  `check:view` 414; `check:display` 361; `check:telemetry` / `check:palette` / `check:symbols` /
  `check:catalog` OK; `check:tokens` 148/4; `check:settings` 6; `npm run build` OK (166 modules,
  CSS 114.14 kB, JS 1,589.89 kB); `git diff --check` clean.  Report
  `tile-sandbox-eval/35-overlay-installer-hook-review.md`.  Owed: a live GOA BSEE install (no
  overlay archive or manifest exists on this machine — the store test is the end-to-end proof) and
  `npm run tauri build`.
- **Prior HEAD `c2464c5` — Units toggle rows show the active value (2026-12-23).**
  Every binary unit toggle is now titled `<Setting>` with the **value in effect** beside it in a
  new optional `Toggle` `state` slot: `Distance (nm)` / `Distance (km)`, `Depth & soundings (m)` /
  `(ft)`, `Speed (kt)` / `(km/h)` (display map `SPEED_STATE_TEXT`), and the nine saved-for-
  readout rows `Height (m)`/`(ft)`, `Temperature (°C)`/`(°F)`, `Pressure (hPa)`/`(inHg)`,
  `Fuel volume (L)`/`(gal)`, `Date format (ISO)`/`(US)`, `Time format (24h)`/`(AM/PM)`,
  `Time zone (Local)`/`(UTC)`, `Bearings (True)`/`(Magnetic)`, `Sailing (Rhumb line)`/
  `(Great circle)`; `Round soundings` stays a plain `Toggle` (no state slot).  `Toggle.tsx` gains
  `state?: ReactNode` rendered inside `ui-toggle__title` as `ui-toggle__state` (+
  `ui-toggle__state--on` while checked); `ui.css` colours it `var(--text-faint)` off and
  `var(--accent-bright)` on — existing tokens only, no new token, no theme.css edit.  The two
  `Combobox` selects and every field identifier, default and Rust↔TS mirror are unchanged.
  `check:telemetry` updated: the Units needles now demand the setting+state titles, the state
  call sites (`state={activeState(...)}`, `row.names[value] ?? value`), the printed value names,
  the `Toggle` `state` slot and the two-token colouring of `.ui-toggle__state` (with a no-raw-
  colour check), keeping the `RadioGroup` absence and compact-row checks.  Rules: `ui-standards`
  §4 `Toggle` inventory row + §4d Units row.  Gates: `cargo test --lib` **259 passed / 0 failed /
  2 ignored**; `cargo check --all-targets` 0 warnings (dev tree stopped first); `tsc` 0;
  `check:view` 414; `check:display` 359; `check:telemetry` / `check:palette` / `check:symbols` /
  `check:catalog` OK; `check:tokens` 148/4; `check:settings` 6; `npm run build` OK (166 modules,
  CSS 114.14 kB, JS 1,589.69 kB); `git diff --check` clean.  Report
  `tile-sandbox-eval/34-units-active-state-labels-review.md`.  Owed: the visual pass in the
  restarted dev tree (toggle Units rows, watch the parenthetical flip value + colour) and
  `npm run tauri build`.
- **Prior HEAD `be39983` — Wire the eleven reserved units controls (2026-12-23).**
  `SetupUnitsSection.tsx` replaced the eleven read-only `ui-defrow` rows with **interactive
  controls**, all persisted through the existing settings writer (no schema change, no migration,
  identifiers/defaults untouched): nine compact `Toggle` rows in a `ToggleList` under the group
  heading "Saved for future readouts" — `units_height` (Height in feet), `units_temperature`
  (Temperature in Fahrenheit), `units_pressure` (Pressure in inches of mercury), `units_fuel`
  (Fuel volume in gallons), `date_format` (US date format: `locale`/`iso`), `time_format`
  (12-hour AM/PM time: `12h`/`24h`), `time_zone` (Display time in UTC: `utc`/`local`),
  `bearing_mode` (Magnetic bearings), `sailing_calc` (Great-circle sailing) — plus two `Combobox`
  selects for the 3-option vocabularies (`units_wind_speed` kt/mps/kmh, `position_format`
  ddm/dd/dms) with the `ⓘ` popover on the label (`help`); one note states the eleven are saved
  in settings and nothing consumes them yet.  Typed `ReservedToggle` / `ReservedSelect` tables
  (checked/`patch` closures, no computed-key cast); the selects hold a local filter draft re-seeded
  from the saved value and write only on commit (`onSelect`), unknown ids fall back like Rust's
  `normalize_choice`.  `SetupUnits.onReservedChange(patch)` is the one writer, threaded App →
  ChartView → SetupDrawer (`units` object) → section; `App.tsx` `changeReservedUnit` no-ops on an
  unchanged value and acknowledges "Saved — no readout consumes this preference yet."
  `check:telemetry` updated: the Units block now demands the heading, both tables, all nine toggle
  titles, both select labels, the two `Combobox` controls, the wiring needles
  (`checked={row.checked(reserved)}`, `row.patch`, `selectedValue={saved}`, `onReservedChange`),
  the App writer, and asserts **no** `RadioGroup`, no inline `description` on a `Toggle` and **no**
  `ui-defrow` left; the Rust↔TS vocabulary mirror checks are untouched (still passing).
  Rules/docs: `ui-standards` §4d, `MASTER_GUARDRAILS` Rule 7, `tauri-standards` Rule 7, `AGENTS.md`,
  the `settings.rs` / `types.ts` / `SetupDrawer.tsx` comments.  Gates: `cargo test --lib` **259
  passed / 0 failed / 2 ignored**; `cargo check --all-targets` 0 warnings (dev tree stopped first);
  `tsc` 0; `check:view` 414; `check:display` 359; `check:telemetry` / `check:palette` /
  `check:symbols` / `check:catalog` OK; `check:tokens` 148/4; `check:settings` 6; `npm run build`
  OK (166 modules, CSS 113.95 kB, JS 1,589.25 kB); `git diff --check` clean.  Report
  `tile-sandbox-eval/33-reserved-units-controls-review.md`.  Owed: the visual pass in the restarted
  dev tree (drawer → Units, flip a switch, confirm the toast + persistence) and
  `npm run tauri build`.
- **Prior HEAD `6947d61` — Setup modal cleanup + Units menu finish (2026-12-23).**
  The Settings window carries app-level preferences only; the chart's setup drawer is the single
  source of truth for chart operations.  `AppearancePane.tsx` is now a **pointer pane** — no
  `onChange`, a `DefRow` stating the derived theme (was a `Badge`), and pointers to the drawer's
  Display / Charts / Units sections — and the four chart controls it held moved into the drawer:
  `chart_zoom_controls` (`Show zoom buttons` `Toggle` + `SetupInfoPopover`) → **Display**
  (`SetupDisplaySection`, props threaded `SetupDrawer` → `ChartView` → `App`),
  `chart_stale_after_days` (numeric draft committing on blur/Enter) and `chart_conversion_auto`
  (`Convert downloaded bundles automatically` `Toggle`) → **Charts** (`SetupChartsSection`, new
  `CatalogPreferences` sub-component); `App.tsx` gained `changeZoomControls`,
  `changeCatalogStaleAfterDays`, `changeAutoConvert`.  The Charts scope note that still said
  "one archive is drawn at a time … not stitched" now states the composited same-band behaviour
  (E2 copy fix).  `SetupUnitsSection.tsx`: the three 2-option units are compact **`Toggle`** rows
  ("Distance in kilometres" / "Depth and soundings in feet" / "Speed in kilometres per hour", the
  off state the other identifier, both names in the `info` popover) with `Round soundings` staying
  a `Toggle`; the 3+ option rule (a `Combobox` select when one is presented — never a radio row)
  is recorded in the section doc and the rules; the reserved rows print `date_format` as
  **US Format** / **ISO**, `time_format` as **AM/PM (12h)** / **24-hour** and `time_zone` as
  **System (local)** / **UTC** (identifiers, vocabularies and defaults untouched — zero SQLite
  migration, the Rust↔TS mirror checks unchanged).  Gates: `check:telemetry` (Units toggles +
  no `RadioGroup`, the printed labels, compact-row checks, the drawer's Display/Charts controls,
  an expanded AppearancePane negative list + pointer positives), `check:catalog` (staleness /
  conversion / zoom moved from Appearance to Charts / Display with App + ChartView wiring, the
  old Appearance/`SettingsWindow` zoom assertions inverted); `check:settings` unchanged (6 tabs).
  Rules/docs: `ui-standards` §4c/§4d, `MASTER_GUARDRAILS` Rule 7, `tauri-standards` Rule 7,
  `AGENTS.md`, the user-help getting-started page.  Gates: `cargo test --lib` **259 passed / 0
  failed / 2 ignored**; `cargo check --all-targets` 0 warnings (dev tree stopped first); `tsc` 0;
  `check:view` 414; `check:display` 359; `check:telemetry` / `check:palette` / `check:symbols` /
  `check:catalog` OK; `check:tokens` 148/4; `check:settings` 6; `npm run build` OK (166 modules,
  CSS 113.95 kB, JS 1,587.27 kB); `git diff --check` clean.  Report
  `tile-sandbox-eval/32-settings-cleanup-units-review.md`.  Owed: the visual pass in the running
  dev tree (Settings → Appearance, drawer → Display / Charts / Units) and `npm run tauri build`.
- **Prior HEAD `948678b` — Phase D Slice E2: viewport-scoped same-band cell compositing wired (2026-12-23).**
  `chartComposite.selectCompositedCells` now drives the map.  `chartDisplayPlan.ts`:
  `DisplayInput.compositedCellIds` (the previous set — sticky slots + zoom deadband) →
  `DisplayPlan.compositedCellIds` in rank order, in `planKey`, in `diffDisplayPlan` (membership
  change = `archive` rebuild) and in `AppliedDisplay` (`readAppliedDisplay` measures `mlt-cell-*`
  sources; `appliedFromPlan` copies); `plan.sources` is chart → `mlt-cell-<id>` (rank order) →
  mlt-backdrop → backdrop → chart-coverage → overlay-<id>.  `chartStyle.ts`: one vector source +
  one MLT group per cell (`compositedCellSourceAndLayers`, same tier — nothing muted — tiles by
  archive id through the existing protocol), assembled **role-major**
  (`chartMltStyle.transposeMltLayersByRole`, new pure helper): every cell's fills, then linework,
  marks and labels, so a neighbour's fill can never cover a line on the seam the cells share; the
  display-category filter now resolves every tier through canonical `mlt-<role>` ids
  (`mltCanonicalLayerId`) — which also fixes a latent underlay defect (the `mlt-backdrop-` strip
  produced `areas`/`text`, unregistered → Base, so the underlay ignored the display category).
  `chartInspect.ts`: `isInspectableFeature` admits `mlt-cell-*` beside `chart` and the overlays
  (mlt-backdrop / backdrop / chart-coverage / an unregistered `overlay-*` still refused) and
  `inspectRows`/`inspectAt` take an optional `rankOf` (`compositedInspectRank`: chart → cells in
  plan order → overlays) so a dedupe tie is won by the finest chart drawn.  `ChartView.tsx` runs
  the selector in the existing debounced settle beside `decideMltBackdrop` (one trace line each,
  same trigger), passes the applied cells as the sticky slots and ranks the click hits.  Gates:
  `cargo test --lib` **259 passed / 0 failed / 2 ignored**; `cargo check --all-targets` 0 warnings
  (dev tree stopped first); `tsc` 0; `check:view` **414** (was 388); `check:display` **359** (was
  342); `check:telemetry` / `check:palette` / `check:symbols` / `check:catalog` OK; `check:tokens`
  148/4; `check:settings` 6; `npm run build` OK (166 modules, CSS 113.95 kB, JS 1,586.26 kB);
  `git diff --check` clean.  Live (`npm run tauri:dev` restarted, 80 new log lines): style built
  with `sources backdrop,mlt-backdrop,chart,mlt-cell-…×4,chart-coverage, layers 70`, **0 errors,
  0 map errors, 0 reader evictions** (77 were logged before the capacity raise).  LOOP / Delta
  seam pan still owed to the operator.  Report `tile-sandbox-eval/31-phase-d-slice-e2-review.md`.
- **Prior HEAD `d995ffe` — Phase D Slice E1: reader headroom + pure multi-cell selector (2026-12-23).**
  `chart_store.rs` `OPEN_READER_CAPACITY` 4 → **8** (the active chart, the 2-tier underlay and the up
  to four same-band composited cells share one reader each; eight slots leave headroom — the last
  operator session logged 77 `evicted open reader` lines with two archives in play).  The three
  constant-coupled LRU tests are rewritten against `OPEN_READER_CAPACITY` (renamed
  `lru_capacity_evicts_in_access_order` / `store_keeps_at_most_the_capacity_and_evicts_the_oldest`)
  and one asserts `8`; no SQLite migration, no other Rust change.  New pure `src/chartComposite.ts`:
  `MAX_COMPOSITED_CELLS = 4`, `COMPOSITE_KEEP_MARGIN = 0.15`, `COMPOSITE_ZOOM_DEADBAND = 0.25`,
  `COMPOSITED_CELL_SOURCE_PREFIX = "mlt-cell-"`, `COMPOSITE_TRACE_LIMIT = 8`,
  `compositedCellSourceId` / `compositedCellLayerPrefix`, `selectCompositedCells` and
  `describeCompositedCells` — same-band MLT only (never MVT, never the active archive, never an
  unrecorded band), the zoom floor gate (`min_zoom <= zoom` to enter, `min_zoom - deadband` to stay),
  positive viewport overlap to enter, sticky slots inside the viewport padded by the keep margin,
  ranking by overlap → extent → archive id, cap 4, bounded eligible-first candidate trace.
  **Unwired** (E2 lands plan/style/apply, E3 the inspect admission + the tile-cache
  `MAX_TILE_CACHE_SIZE` raise with its gate literals): no source, layer, plan key or `ChartView`
  change in this slice.  Gates: `cargo test --lib` **259 passed / 0 failed / 2 ignored**;
  `cargo check --all-targets` 0 warnings (dev tree PID 65340 stopped first, mistake §24); `tsc` 0;
  `check:display` **342** (was 318: 24 compositing assertions + the module in the purity list);
  `check:view` 388; `check:telemetry` / `check:palette` / `check:symbols` / `check:catalog` OK;
  `check:tokens` 148/4; `check:settings` 6; `npm run build` OK (166 modules, CSS 113.95 kB, JS
  1,579.59 kB — unchanged: nothing imports the selector yet); `git diff --check` clean.  Review:
  self-review (report `tile-sandbox-eval/30-phase-d-slice-e1-review.md`); `ocr review` unavailable.
  Owed: `npm run tauri:dev` visual pass + `npm run tauri build`; the compositing feature itself
  ships in E2/E3.
- **Prior HEAD `3832650` — Phase D Slice D: specialty chart overlay seam (BOEM / USACE) (2026-12-23).**
  New pure `src/chartOverlays.ts`: the adapter registry (`CHART_OVERLAY_ADAPTERS` — `boem_blocks`
  / `usace_survey`, reserved archive kinds `boem-blocks` / `usace-survey`, the `overlay-vectors`
  slot, namespaced `overlay-<id>` source ids + `overlay-<id>-` layer prefixes, source-layers,
  palette roles, `installable: false`), `resolveOverlays(coverage, visibility)` →
  `not-installed` | `hidden` | `visible` (lowest `archive_id` wins), `activeOverlays`,
  `overlayVisibilityFromSettings`.  `KNOWN_KINDS` 4 → 6 (both new kinds reserved, refused at
  install; no SQLite migration) + 1 Rust test; `show_boem_blocks` / `show_usace_survey` persisted
  (default true) + 1 Rust test; `time_zone` (`local` | `utc`) placeholder added to the units schema
  (existing tests extended) with the control-shape direction (RadioGroup for a vocabulary, Toggle
  for a boolean) recorded in the Units section doc.  `chartStyle.ts`: `overlaySourceAndLayers` +
  `buildChartStyle(..., overlays = [])` — per overlay a vector source by archive id (the existing
  `installed_tile` protocol, `vectorSourceEncoding` from `tile_type`), a translucent fill (0.18)
  + outline in the `overlay-vectors` slot after the coverage outlines, outside `chart-base` (chart
  order, MVT/MLT tiers, 2-tier underlay untouched).  `chartDisplayPlan.ts`: `overlays` on input
  and plan, sorted by adapter id, in the source order after `chart-coverage` and in the plan key
  (reconcile on install/show, unchanged on hide).  `chartInspect.ts`: overlay source ids inspectable
  beside `CHART_INSPECT_SOURCE = "chart"`.  Drawer: Charts section gains an **Overlays** group
  (`overlayRows` — disabled `… — not installed` rows with `ⓘ` popovers until an archive exists,
  else `Show …` switches); ChartView resolves against `status.coverage` and threads it through
  `chart={{…}}`; App persists via `changeOverlayVisibility`.  Gates: `cargo test --lib` **259
  passed / 0 failed / 2 ignored**; `cargo check --all-targets` 0 warnings (dev tree PID 63884
  stopped first); `tsc` 0; `check:view` **388**; `check:display` **318**; `check:telemetry` OK;
  `check:palette`/`check:symbols`/`check:catalog` OK (`KNOWN_KINDS` ↔ `ChartKind` 6); `check:tokens`
  148/4; `check:settings` 6; `npm run build` OK (166 modules, CSS 113.95 kB, JS 1,579.59 kB);
  `git diff --check` clean.  Review: `ocr review` unavailable → `ocr delegate` + self-review, report
  `tile-sandbox-eval/29-phase-d-slice-d-review.md`.  Remaining Phase D backlog: the Weather view
  mode; a real BOEM / USACE installer (the seam's `installable: false` is the hook) and the first
  painted overlay pass.  Owed: restart `npm run tauri:dev` for the visual pass (the operator's
  session was stopped for the Cargo gates — mistake §24) + `npm run tauri build`.
- **Prior HEAD `852a8b4` — Phase D Slice C: units schema expansion (placeholders first) & drawer
  density polish (2026-12-23).**  Ten reserved unit / navigation fields on the container
  `#[serde(default)]` (no SQLite migration; 3 Rust tests → `cargo test --lib` 257): `units_height`,
  `units_wind_speed`, `units_temperature`, `units_pressure`, `units_fuel`, `position_format`,
  `date_format`, `time_format`, `bearing_mode`, `sailing_calc`, each with a vocabulary in
  `settings.rs` + a union in `src/types.ts`, one shared `normalize_choice` fallback (first entry)
  that the three existing unit checks now use too, and the legacy `meteorology_units` free-text slot
  documented as superseded.  **Single Units surface:** a new eighth drawer section `units`
  (`SetupUnitsSection`) shows the four active chart units first (`Distance`, `Depth and soundings`,
  `Speed`, `Round soundings`), then the ten placeholders as read-only `ui-defrow` rows labelled
  **"Reserved / not yet wired"**; the unit controls left Settings → Appearance (a pointer hint
  remains) and the Depths section (no *Soundings in feet*).  **Drawer density:** `Toggle` gained an
  `info` slot rendered as a sibling of the `<label>` in a `.ui-toggle-row` wrapper, a new
  `SetupInfoPopover` mounts the curated `Popover` for the first time (`ⓘ`, `triggerMode="hover"`,
  opens on hover *or* focus), every drawer toggle row is title-only, and the Chart Features hint
  states geometry-only gating vs `mud`/`sand`/`clay` → `text_other`.  Component-sheet fixes with no
  new token: `.ui-popover` 340 → 280 px (fits the 320 px drawer), `.ui-toggle-list` `overflow:
  visible` + row corner rounding.  Gates: `cargo test --lib` **257 passed / 0 failed / 2 ignored**;
  `cargo check --all-targets` 0 warnings (dev tree PID 48280 stopped first); `tsc` 0; `check:view`
  **376**; `check:display` **314**; `check:telemetry` OK (Units section, single-surface negatives,
  compact-row negatives, Rust↔TS vocabulary mirror); `check:palette` OK; `check:tokens` **148/4**
  (unchanged); `check:symbols`/`check:catalog` OK; `check:settings` 6; `npm run build` OK (165
  modules, CSS 113.95 kB, JS 1,575.40 kB); `git diff --check` clean.  Review: `ocr review`
  unavailable → `ocr delegate` + self-review, report
  `tile-sandbox-eval/28-phase-d-slice-c-review.md`.  Remaining Phase D backlog: the Oil & Gas
  lease-block overlay + Weather view mode (and real readers for the reserved units / a local
  tide-current feed).  Owed: restart `npm run tauri:dev` for the visual pass (the operator's
  session was stopped for the Cargo gates — mistake §24) + `npm run tauri build`.
- **Prior HEAD `f171247` — Phase D Slice B: remaining chart-feature toggles, important text group and
  Tides/Currents stubs (2026-12-23).**  Nine new persisted `AppSettings` fields (no SQLite
  migration; 2 Rust tests → `cargo test --lib` 254): six shown-by-default switches
  (`show_maritime_boundaries`, `show_restricted_areas`, `show_cautionary_notes`,
  `show_seabed_features`, `show_data_accuracy_notes`, `text_important`) and three stubs
  (`show_tide_stations`, `show_current_stations`, `tide_current_source` = `none`).  Measured first
  (40 archives / 40 tiles: 226 areas, 652 lines, 538 points, 140 text): `M_NPUB` 123 marks (the most
  common point symbol), `CTNARE` 30/25, `M_QUAL` 62/10, `ADMARE`/`TESARE`/`COSARE`/`EXEZNE`/`CONZNE`
  on lines and points, `CTSARE` text "Gulfmex Number 2 Lightering Zone"; `MIPARE`/`SILTNK` from the
  earlier 90-archive pass; `M_ACCY`/`M_SREL` never observed and left unlisted.  Five new measured
  class lists + `featureHiddenClasses` drive fail-open hide-lists on `lines` (solid/dashed and the
  symbolized boundary) and both `point_symbols` layers, in every category, composed inside the Base
  hide-list (defaults byte-identical); `mlt-backdrop-*` mirrors.  `MLT_TEXT_IMPORTANT_CLASSES` is the
  fourth text group (disjoint from names/light/other; `SEGMENT <digits>` still suppressed).  The
  tide fields stay **outside** `ChartPreset` (they change no style) and travel the `depthUnit` route
  to a new seventh drawer section **Tides & Currents** — source row `none — no tide or current data
  source is configured`, two stub switches, honest copy.  Drawer: Chart Features now five labelled
  `ToggleList` groups; Text & Symbols four text groups.  Gates: `cargo test --lib` **254 passed /
  0 failed / 2 ignored**; `cargo check --all-targets` 0 warnings; `tsc` 0; `check:view` **376**;
  `check:display` **314**; `check:telemetry`/`check:palette`/`check:symbols`/`check:catalog` OK;
  `check:tokens` 148/4; `check:settings` 6; `npm run build` OK (163 modules, CSS 113.53 kB,
  JS 1,569.96 kB); `git diff --check` clean.  Review: `ocr review` unavailable → `ocr delegate` +
  self-review, report `tile-sandbox-eval/27-phase-d-slice-b-review.md`.  Remaining Phase D backlog:
  the Oil & Gas lease-block transparent inspectable overlay + Weather view mode (and a real local
  tide/current feed).  Owed: restart `npm run tauri:dev` for the visual pass (the operator's
  session was stopped for the Cargo gates — mistake §24) + `npm run tauri build`.
- **Prior HEAD `9ea55e3` — Phase D Slice A: Chart Features section + safety-fairway highlight
  (2026-12-23).**  Two new persisted `AppSettings` toggles, both `false` (no SQLite migration, 2
  Rust tests → `cargo test --lib` 252): `highlight_safety_fairways` and `allow_base_utilities`.
  Measured first (14 installed MLT archives, 14 decoded tiles, 365 `lines` features): `FAIRWY` 7
  lines + 2 text, `TSSLPT` / `TSSBND` / `TSEZNE` / `DWRTPT` 0 in the sample (`TSSLPT`/`TSSBND` are
  in the earlier 90-archive pass; `TSEZNE`/`DWRTPT` are the S-57 TSS-zone and deep-water-route-part
  classes the task names).  `MLT_FAIRWAY_CLASSES` + `MLT_FAIRWAY_HIGHLIGHT_DASH [4,2]` drive a new
  `mlt-lines-fairway` layer (filter `["in", class, literal]`), painted with a **new palette role**
  `--chart-fairway-highlight` (`#940f94` / `#8a1c8a` / `#5a145a`; measured 6.19 / 2.61 / 1.68 :1
  against each sea — `--chart-area` night is 1.16:1 and would be invisible), drawn in every category
  (an explicit emphasis) and mirrored by `mlt-backdrop-*`.  `baseClassHideList(toggles)` is the one
  override that drops the four utility classes from the Base hide-list when
  `allow_base_utilities` is on, and `buildChartStyle` admits the converted-NOAA `pipeline-*` layers
  in Base through `isUtilityChartLayer`.  Both toggles enter `stylePresetKey` (reconcile rebuild) and
  `stylePresetSettingsPatch` (16 → 18 fields).  Drawer: new `SetupChartFeaturesSection` as the sixth
  wired section `chart-features` (three labelled `ToggleList` groups — Safety fairways / Cables and
  pipelines / Light sectors); `SetupChartsSection` keeps the archive record, scale lock and actions.
  **Review caught a blocking miss:** `App.tsx`'s `stylePresetFromSettings({…})` never mapped the two
  new settings (a toggle that saves and does nothing); fixed, plus a new `check:view` round-trip
  gate that asserts every patch key is mapped.  Gates: `cargo test --lib` **252 passed / 0 failed /
  2 ignored**; `cargo check --all-targets` 0 warnings; `tsc` 0; `check:view` **366**; `check:display`
  **308**; `check:telemetry`/`check:palette`/`check:symbols`/`check:catalog` OK; `check:tokens` 148/4;
  `check:settings` 6; `npm run build` OK (162 modules, CSS 113.53 kB, JS 1,563.47 kB);
  `git diff --check` clean.  Review: `ocr review` unavailable → `ocr delegate` + self-review, report
  `tile-sandbox-eval/26-phase-d-slice-a-review.md`.  Remaining Phase D backlog: the Oil & Gas
  lease-block transparent inspectable overlay + Weather view mode.  Owed: restart `npm run tauri:dev`
  for the visual pass (the operator's session was stopped for the Cargo gates — mistake §24) +
  `npm run tauri build`.
- **Prior HEAD `d300a56` — Phase D Slice 3: mariner display toggles, separate pipeline/cable
  switches, boundary style, overscale notice (2026-12-22).**  Measured first (90 MLT archives,
  9,164 features): `bnd` is a boolean boundary flag on the route/area boundary classes;
  `ls_style` is a line-style id (not sectors); `display_category` 0/1/2 is unmappable (unused);
  `text` values per class ground the three text groups.  Nine new persisted `AppSettings` fields
  (no SQLite migration; 3 Rust tests → `cargo test --lib` 250) ride in `ChartPreset.toggles`
  (`ChartToggles`) with a `stylePresetKey` suffix so every toggle is a `reconcile` rebuild;
  `stylePresetSettingsPatch` is the one 16-field patch `App.changeStylePreset` writes.
  Pipelines (`PIPSOL`/`PIPARE`) and cables (`CBLSUB`/`CBLOHD`) are separate switches hidden by
  **paint opacity** (`hiddenClassOpacity`), so the feature stays click-to-inspect; `SEGMENT <n>`
  stays suppressed; the three text groups filter the measured `text` classes; `boundary_style`
  `symbolized` adds a dash-dot `lines-boundary` layer on `bnd == 1` (registered `display_base`);
  `show_full_sector_lines` and `point_symbol_style` are persisted documented no-ops (baked arcs;
  one sprite set).  The overscale notice (`chart-overscale`, warning, top-right `Toast`, gated on
  `show_overscale`) fires past the archive's `max_zoom`.  Drawer: `SetupTextSymbolsSection` wired,
  Charts gains Show pipelines / Show cables / Full light-sector lines, five wired sections, no
  stubs.  Gates: `cargo test --lib` **250 passed / 0 failed / 2 ignored**; `cargo check
  --all-targets` 0 warnings; `tsc` 0; `check:view` **355**; `check:display` **306**;
  `check:telemetry`/`check:palette`/`check:symbols`/`check:catalog` OK; `check:tokens` 145/4;
  `check:settings` 6; `npm run build` OK (161 modules, CSS 113.43 kB, JS 1,560.93 kB);
  `git diff --check` clean.  Review: `ocr review` unavailable → `ocr delegate` + self-review, 4
  fixes, report `tile-sandbox-eval/25-phase-d-slice3-review.md`.  Remaining Phase D backlog: the
  Oil & Gas lease-block transparent inspectable overlay + Weather view mode (and the measured
  `display_category` code mapping if ever evidenced).  Owed: restart `npm run tauri:dev` for the
  visual pass (the operator's session was stopped for the Cargo gates — mistake §24) +
  `npm run tauri build`.
- **Prior HEAD `34f5bfd` — Phase D Slice 2: MLT class-level display categories + `SEGMENT` legend
  suppression (2026-12-22).**  Measured the installed MLT corpus first (331 archives; 24 decoded
  across every band, 5,637 features via `@maplibre/mlt` + `pmtiles tile`): `lines` 33 classes,
  `point_symbols` 41, `text` 26.  **Correction:** the `SEGMENT <digits>` noise is class `PIPSOL`
  (pipeline-segment legends, 171/171), not light-sector text.  `src/chartPreset.ts` gains
  `MLT_BASE_HIDDEN_CLASSES` (measured utilities / routeing-area / metadata classes),
  `classHiddenFilter` (`["!", ["in", ["get","class"], ["literal", […]]]]` — fail-open hide-list),
  `MLT_SEGMENT_LABEL_PREFIX` and `segmentLegendFilter` (`index-of` prefix).  `mltChartLayers` wraps
  the `mlt-lines-solid/dashed` dash filters and the `mlt-point-symbols(-icons)` symbol filters with
  the hide-list **in `display_base` only** (Standard/Other draw every class); `mlt-text` drops
  `SEGMENT <n>` in every preset; the `mlt-backdrop-*` tier mirrors through the shared builder.
  planKey / reconcile untouched (category already in `stylePresetKey`); MVT isolation and
  `CHART_INSPECT_SOURCE = "chart"` untouched.  Gates: `cargo test --lib` **247 passed / 0 failed /
  2 ignored**; `cargo check --all-targets` 0 warnings; `tsc` 0; `check:view` **338**;
  `check:display` **294**; `check:telemetry`/`check:palette`/`check:symbols`/`check:catalog` OK;
  `check:tokens` 145/4; `check:settings` 6; `npm run build` OK (160 modules, CSS 113.43 kB, JS
  1,554.06 kB); `git diff --check` clean.  Review: `ocr review` unavailable → `ocr delegate` +
  self-review, 3 fixes, report `tile-sandbox-eval/24-phase-d-slice2-review.md`.  Still deferred
  (later Phase D commits): the mariner toggles (boundary symbolization, simplified/paper-chart
  point symbols, `show_full_sector_lines`, `text_names`/`show_light_descriptions`/`text_other`,
  `show_overscale`, Pipelines & Cables) and the Oil & Gas lease-block overlay + Weather view mode.
  Owed: restart `npm run tauri:dev` for the visual pass (the operator's session was stopped for the
  Cargo gates — mistake §24) + `npm run tauri build`.
- **Prior HEAD `6da3e06` — Phase D Slice 1: canvas sounding units + overlap-aware chart scaling
  (2026-12-22).**  `units_depth` + `round_soundings` now live in the S-52 preset
  (`ChartPreset.sounding`, default `{ m, false }`); `depthLabelExpression` converts
  `mlt-soundings-label`, MVT `soundg-label` and `depcnt-label` (metres as encoded or rounded; feet
  through the exact 0.3048 factor with one decimal by `round(x × 10) / 10` — the style-spec `round`
  takes no decimal argument), `usableDepthFilter` admits a numeric attribute or numeric string and
  skips a missing/null/non-numeric depth (the `-1` sentinel), and `stylePresetKey` carries the unit
  so a change is a `reconcile` rebuild.  `ChartView` reads `stylePreset.sounding` (the
  `roundSoundings` prop is gone).  `pickChartForView` rule 2b admits an MLT neighbour covering
  ≥ `SUBSTANTIAL_VIEWPORT_SHARE` (1/3) of the viewport into the centre-containing pool (band →
  extent → active), so the finer cell at the LOOP seam wins and the coarse cell underlays it
  (`pickMltBackdrop` inspected: viewport-scored, no centre input); MVT neighbours never take over.
  Gates: `cargo test --lib` **247 passed / 0 failed / 2 ignored**; `cargo check --all-targets`
  0 warnings; `tsc` 0; `check:view` **284**; `check:display` **294**; `check:telemetry` OK;
  `check:palette` OK; `check:tokens` 145/4; `check:symbols` OK; `check:catalog` OK;
  `check:settings` 6; `npm run build` OK (160 modules, CSS 113.43 kB, JS 1,553.59 kB);
  `git diff --check` clean.  Review: `ocr review` unavailable → `ocr delegate` + self-review, 4
  fixes, report `tile-sandbox-eval/23-phase-d-slice1-review.md`.  Deferred to later Phase D
  commits: class-level Base/Standard MLT filters + `SEGMENT *` suppression, the mariner toggles
  (boundary symbolization, simplified/paper-chart point symbols, `show_full_sector_lines`,
  `text_names`/`show_light_descriptions`/`text_other`, `show_overscale`, Pipelines & Cables) and the
  Oil & Gas lease-block overlay + Weather view mode.  Owed: restart `npm run tauri:dev` for the
  visual pass (the operator's session was stopped for the Cargo gates — mistake §24) +
  `npm run tauri build`.
- **Prior HEAD `2e3b61d` — Phase C: S-52 display presets (category / depth shading / contour
  thresholds) + Phase B units UI audit (2026-12-22).**  New pure `src/chartPreset.ts` owns the
  preset: `display_base` | `display_standard` | `display_other` (Base always drawn),
  `depth_shades` 2 | 4, contour thresholds shallow / safety / deep (0–500 m, ordered), the
  layer-category table (every MVT + MLT id, gate-enforced), `depthShadeStep` and
  `safetyContourRange`.  `buildChartStyle(..., preset)` applies it: MVT `depare` step on `DRVAL1`,
  new `depcnt-safety` + MLT `mlt-depare-depth` (DEPARE-only fill over tile57 `drval1`) and
  `mlt-lines-safety`, and a chart-base layer filter by category.  The preset enters `planKey`
  (change → `reconcile` rebuild); `AppSettings` gained `display_category`, `depth_shades`,
  `shallow_contour`, `safety_contour`, `deep_contour` (Rust vocabularies/clamps + 3 tests, no
  SQLite migration); the Display section gained the category radios and the **Depths** section is
  wired (shading, three contour drafts, `Soundings in feet` quick toggle on `units_depth`).
  Gates: `cargo test --lib` **247 passed / 0 failed / 2 ignored** (249 tests);
  `cargo check --all-targets` 0 warnings; `tsc` 0; `check:view` **263**; `check:display` **266**;
  `check:telemetry`/`check:catalog`/`check:palette`/`check:symbols`/`check:settings` OK;
  `check:tokens` 145/4; `npm run build` OK (160 modules, CSS 113.43 kB, JS 1,552.83 kB);
  `git diff --check` clean.  Review (2 rounds): `ocr review` unavailable → `ocr delegate` +
  self-review, reports `tile-sandbox-eval/22-phase-c-preset-review.md`; round 2 fixed the
  `null`/`""` contour coercion (`toFiniteNumber`), 6 stale comments, and documented the MLT
  category-granularity limit (tile57 `lines` / `point_symbols` / `text` each mix classes in one
  style layer → Base still draws MLT pipeline linework/marks, Standard draws `SEGMENT …` text) as
  the Phase D follow-up.  Owed: restart `npm run tauri:dev` for the visual pass (the operator's
  session was stopped for the Cargo gates — mistake §24) + `npm run tauri build`.
- **Prior HEAD `5ceaa67` — Phase B: mariner status bar (datum + sounding units) and units/rounding settings
  (2026-12-22).**  The chart telemetry strip's archive-ID and `gzip` compression readouts are
  retired: `chartStatusTelemetry(archive, coverage, sounding)` posts `chart-title | chart-datum |
  chart-zoom | chart-soundings` — the datum is `archive.sounding_datum` or `not recorded` (never a
  guessed datum), the soundings stat carries the operator's depth unit (`m` / `ft`) beside its
  lamp and stays absent when the archive records none.  `AppSettings` gained `units_distance`
  (`nm`|`km`), `units_depth` (`m`|`ft`), `units_speed` (`kt`|`kmh`), `round_soundings` (bool) and
  the reserved `meteorology_units` placeholder (Rust `#[serde(default)]` + vocabularies falling
  back to nm/m/kt, mirrored in `src/types.ts`; no SQLite migration) with Appearance-pane controls.
  Sounding readouts go through one formatter: `formatSoundingDepth` (`METRES_PER_FOOT = 0.3048`)
  and `formatInspectFact` over `depth` / `drval1` / `drval2` / `valdco` in the click-to-inspect
  panel; the chart's own tile labels stay in the archive's unit (their expressions are pinned by
  `check:view`).  Gates: `cargo test --lib` **244 passed / 0 failed / 2 ignored** (246 tests);
  `cargo check --all-targets` 0 warnings; `tsc` 0; `check:view` **242**; `check:display` **259**;
  `check:telemetry`/`check:catalog`/`check:palette`/`check:symbols`/`check:settings` OK;
  `check:tokens` 145/4; `npm run build` OK (158 modules, CSS 113.43 kB, JS 1,543.31 kB);
  `git diff --check` clean.  Review: `ocr review` unavailable (OpenRouter provider not configured)
  → `ocr delegate` rules + self-review, 4 fixes, report
  `tile-sandbox-eval/21-phase-b-status-bar-units-review.md`.  Owed: restart `npm run tauri:dev`
  for the visual pass (the operator's session was stopped for the Cargo gates — mistake §24) +
  `npm run tauri build`.
- **Prior HEAD `b2a08db` — sector-ring opening fix, MLT underlay tile routing, bottom-right zoom buttons
  (2026-12-22).**  Two measured root causes: (1) the pre-baked Gulf MLT cell states header
  `min_zoom 0 / center_zoom 0` and serves its whole cell in the z0 tile, so the opening jump to z0
  drew ~16k marks and every line/sector at constant pixel size (fix: detail floor `minzoom` on
  every MLT layer, opening zoom = the coverage row's effective band floor, `renderWorldCopies:
  false`); (2) `routed_tile` served only the active archive + app backdrop, so the `mlt-backdrop`
  source's tiles were answered empty as "in flight during the swap" (fix: an INSTALLED archive now
  answers by its id — `installed_tile` / `InstalledLookup` / `RoutedTile::Underlay`, LRU-backed).
  Added `decideMltBackdrop` / `describeMltBackdrop` trace (candidate verdicts incl. `floor z9 >
  view z7.5`), Debug per-settle + Info on-change logs, and the bottom-right circular `+` / `−`
  zoom buttons (`Button` `radius="full"`, `chart-zoom` chrome tokens, transparent modifier,
  persisted `chart_zoom_controls` + Appearance toggle).  Gates: `cargo test --lib` **241 passed /
  0 failed / 2 ignored** (243 tests); `cargo check --all-targets` 0 warnings; `tsc` 0; `check:view`
  234; `check:display` 259; `check:catalog`/`check:telemetry`/`check:palette`/`check:symbols`/
  `check:settings` OK; `check:tokens` 145/4; `npm run build` OK (158 modules, CSS 113.43 kB, JS
  1,540.88 kB).  Review fix: `installed_tile` splits `NotInstalled` (no row) from `Empty` (row with
  a vanished file) so a missing installed underlay never reads as a stale swap.  Owed: restart
  `npm run tauri:dev` for the visual pass + `npm run tauri build`.
- **Prior HEAD `786db1c` — 2-tier MLT backdrop underlay + live batch progress (2026-12-22).**  Part 1: traced the
  frozen `0 of 331` batch meter to `syncBatch()` only running at stage settle; `chart_store.rs` now
  emits a terminal `chart:download-progress` phase per chart (`downloaded`/`skipped`/
  `pending_conversion`/`cancelled`/`failed`), `ChartPipelineModal` settles the meter live through
  `progressCompletedRef` (current stage) while `completedRef` stays the installed set, a concise
  `pipelineBatchSummary(batch, stage)` line reads e.g. `12 of 331 installed (2 failed)`, and log
  lines + active-chart samples commit once per `requestAnimationFrame` so `Elapsed` keeps ticking
  without starving paint frames.  Part 2: `ChartCoverage.tile_type` measured from the archive
  header; new pure `src/chartMltBackdrop.ts` (`pickMltBackdrop`) selects the coarser installed MLT
  cell when the active cell does not fill the viewport; `mltChartLayers` gained
  `sourceId`/`idPrefix`/`underlay` and `buildChartStyle` paints the muted `mlt-backdrop-*` group on
  source `mlt-backdrop` beneath the active MLT layers (label zoom guards active, ids namespaced,
  plan/sources/planKey/diff/read-back carry it, `ChartView` re-plans on a debounced trigger
  counter).  Gates: `cargo test --lib` **238 passed / 0 failed / 2 ignored**; `cargo check
  --all-targets` 0 warnings; `tsc` 0; `check:view` 229; `check:display` 253; `check:catalog` OK;
  `check:palette`/`check:tokens` 145/4/`check:symbols`/`check:telemetry`/`check:settings` OK;
  `npm run build` OK (158 modules).  Owed: `npm run tauri:dev` visual pass (underlay legibility,
  the extra rebuild after the activation jump) and `npm run tauri build`.
- **Prior HEAD `e39454a` — MLT Slice 4 (point_symbols → sprite atlas) (2026-12-21).**  `chartMltSymbols.ts`
  maps 22 measured `symbol_name` values onto the existing core sprites, suppresses `LNDARE01` /
  `INFORM01` / `BCNSTK02`, `mlt-point-symbols` became the neutral dot plus `mlt-point-symbols-icons`;
  `daymark.svg` recoloured to chart ink.  The Louisiana coastal batch visual pass and the remaining
  symbol-audit follow-ups (daymark shapes, topmark/pilot/racon/mooring yellows) are still owed.
- **Prior HEAD `3f470ad` — conversion watchdog + dual progress, 4-reader LRU, MapLibre tile budget
  (2026-12-20).**  Pipeline hardening landed in `f1775f4`: `chart_convert.rs` emits a 1s
  heartbeat with per-cell `elapsed_secs` / `idle_secs`, one non-fatal stall warning after 60s
  without output, an optional `TMT_CONVERT_TIMEOUT_SECS` safety timeout (disabled by default),
  terminates the converter process tree (`taskkill /T /F` by explicit argv) and sweeps that job's
  `.staging` folders on cancel/timeout; `chartPipeline.ts` adds pure batch/elapsed/phase/cue
  helpers and `ChartPipelineModal` shows the measured Batch Progress bar + Active chart card
  (title, phase, elapsed, quiet/heartbeat cue) with dismissal locked only while `working`.
  Operator live run confirmed the quiet-converter warning (`US1GLBCF` at 5:32 elapsed).
  `3f470ad` bounds open `PmTilesReader` handles to `OPEN_READER_CAPACITY = 4` in `ChartStore`
  (hit promotion, capacity-4 eviction, stale-handle invalidation on vanished/reinstalled files)
  and applies the MapLibre tile-cache budget (`maxTileCacheSize: 512`,
  `maxTileCacheZoomLevels: 4`, `cancelPendingTileRequestsWhileZooming: true`), pinned by
  `check:display`.  Gates on HEAD: `cargo test --lib` **198 passed / 0 failed / 2 ignored**;
  `tsc` 0; `check:display` 228; `check:view` 19; `check:catalog` / `check:telemetry` /
  `check:palette` / `check:symbols` / `check:tokens` OK; `npm run build` OK.  Multi-source
  composition is still disabled (one `"chart"` source).  Operator live smoke after restart:
  smooth scale switching and greater detail revealed when zooming over overlapping charts at
  different scales.
- **Deferred investigation — band-1 overview cells.**  Converting band-1 overview cells
  (`US1GLBCF` / companion Gulf cell) pegs `ogr2ogr.exe` at ~80% CPU with high swap pressure —
  investigate separately (standalone `convert-enc.mjs` timing probe, staging growth, optional
  batch exclusion); not part of the multi-source work and no converter edits made here.
- **Next:** (1) LA catalog stress test — install/convert the LA/TX cell family (adjacent
  US4LA1FB | US4LA1FC; nested US5LCHEA/US5LCHFA) and exercise the catalog, auto-switch and Scale
  Lock against the real archive set; (2) the actual multi-source composition step — only
  adjacent/disjoint archives until nested overlap is resolved by converter cell-grouping or
  Decide suppression (source-scoped layer ids mandatory); (3) the deferred band-1 overview-cell
  CPU investigation.
- **Prior HEAD `7734aa0` — Scale Lock + Phase 2 Sense/Decide/Apply landed (2026-12-20).**  The pure
  display pipeline is extracted: `src/chartViewState.ts` (Sense: `senseView` / `clampViewBounds` /
  `coverageStateForView`), `src/chartDisplayPlan.ts` (Decide + Diff: `planDisplay` folds
  `pickChartForView` + switch guards into `SwitchDecision`, structural-only `planKey`,
  `diffDisplayPlan` rebuild/paintOnly rules, `zoomBandFor` / `scaleLockViolationFor`),
  `src/chartDisplayApply.ts` (Apply: `readAppliedDisplay` measured read-back, `applyDisplayPlan`
  owns `setStyle(..., { diff: false })` / paint-only / `jumpTo`), with `ChartView.tsx` reduced to
  lifecycle + listeners + rAF HUD.  `chart.rs` exposes `ChartLayerZoom` + `vector_layer_zoom`
  (metadata `minzoom`/`maxzoom`, header fallback, never 0; mirrored in `src/types.ts`).
  **Scale Lock** shipped: session-scoped `DisplayIntent` fields (`scaleLockEnabled` /
  `lockedArchiveId` / `lockedZoomBand`), lock band from the metadata-driven layer bands,
  non-clamping `Outside scale lock` warning (`chart-scale-lock`, "pan and zoom stay free"),
  `blockedBy: "scale-lock"` suppresses the viewport auto-switch only; Charts section carries a
  plain-text `Toggle` (no Badge).  **Multi-source composition is still disabled** (one `"chart"`
  source).  Gates on HEAD: `cargo test --lib` 188 passed / 0 failed / 2 ignored; `tsc` 0;
  `check:display` 228 checks; `check:view` 19; `check:catalog` OK; `check:telemetry` OK;
  `npm run build` OK; `git diff --check` clean.  Landed commits in this checkpoint: `5451ca1`
  (combobox fix, installed cue, muted-text contrast ≥ 4.5:1), `ed30c96` (Phase 2 extraction +
  `vector_layer_zoom`), `7734aa0` (Scale Lock + metadata-driven zoom bands).
- **Catalog Installed clarity + single stale definition (2026-12-20, Phase 0 of Sense→Decide→Apply).**
  `chart_catalog.rs` owns `stale_state(age_days, threshold_days)` (age only, `0` disables, `None`
  never stale, strict `>`), publishes `stale: bool` on `ChartCatalogEntryInfo` and `build_view`
  uses the same helper for `stale_only`; `ChartCoverage` gained `catalog_entry_id` +
  `source_revision` so the Installed archives list joins to catalog age/drift facts (direct-file
  installs state "no catalog entry" honestly).  `ChartCatalogModal` drops its own TS predicate, adds
  the bold `.chart-catalog__installed` scan cue, demotes `Bundle downloaded` once installed, and
  separates `Stale` (catalog issue date older than N days — age only) from `Update available`
  (published checksum/revision differs).  Standing priority recorded in `decisionLog.md`: this
  chart stack is a display backdrop for a voyage-planning module — visual display outranks
  interactive features when they compete.  Gates: cargo test --lib 187/0/2; tsc 0; check:catalog
  OK; check:telemetry OK; check:view OK (19); npm run build OK; git diff --check clean.  No Phase 1+
  map/style work started; `chartStyle.ts` and `convert-enc.mjs` untouched.
- **Viewport-driven chart auto-switching, Step 1 (2026-12-19).** `src/chartViewSwitch.ts` is the
  pure `pickChartForView(archives, center, zoom, viewport)`: zoom band must fit; smallest covering
  extent (highest scale) wins, active archive wins ties; viewport-intersection fallback picks the
  largest overlap only when no chart covers the centre.  `ChartView` debounces `moveend`/`zoomend`
  (350 ms) and calls `activateInstalledChart` through the guarded door; `autoSwitchTargetRef`
  keeps the operator's camera on an auto-switch and stops duplicate requests, `programmaticMoveRef`
  makes the evaluator ignore the `moveend` a `jumpTo` (manual `Use` frames the chart) or
  `fitBounds` produced.  Single-active-archive MapLibre model unchanged.  Gates: tsc 0;
  check:catalog OK; check:view OK (19 unit checks); check:telemetry OK; check:tokens 145/4;
  check:palette OK; check:settings 6; check:symbols 52/52; cargo check 0 warnings; cargo test
  --lib 182 passed / 0 failed / 2 ignored.
- **Backend-driven ENC conversion + live log modal (2026-12-19, Phase 15 follow-on).**
  `chart_convert.rs` runs `scripts/chart-pipeline/convert-enc.mjs` with an explicit argv (never a
  shell), streams job-scoped `chart:conversion-progress` events from `convert_chart_bundles`,
  shares the download `ChartJobs` registry so `cancel_chart_conversion` is job-scoped, clears the
  old artifact and reports `Converted` only after `verify_converted` re-checks the receipt,
  entry/cell/revision and archive SHA-256.  `ChartConversionModal` (stacked `Modal`, catalog
  `inert`) shows a measured finished-count `Progress`, the rolling log, Cancel, the exact
  converted/failed/cancelled summary and enables **Install converted** only on a verified,
  failure-free outcome, then calls `onInstalled` (catalog reload + `ChartView` status sync).
  `chart_conversion_auto` (default `false`) in `AppSettings` + Settings → Appearance starts
  conversion right after a download.  Gates: tsc 0; check:catalog OK (9 commands + runner/modal
  contract); check:telemetry OK; check:tokens 145/4; check:palette OK; check:settings 6;
  check:symbols 52/52; cargo check 0 warnings; cargo test --lib **182 passed / 0 failed /
  2 ignored**.  Recorded in `mistakes.md` §30.
- **NOAA bundle-root CATALOG.031 skip (2026-12-19).** Live `US4LA1GK` failed on
  `ENC_ROOT/CATALOG.031`; `extract_bundle` now skips depth-2 `ENC_ROOT/*.txt` and
  `ENC_ROOT/CATALOG.031` (case-insensitive) without extracting; cell `ENC_ROOT/<CELL>/CATALOG.031`
  still extracts and nested/other roots, depth-1 files, `foo.exe`, traversal, symlinks and
  directories remain refused. `cargo test --lib` 177 passed / 0 failed / 2 ignored;
  `check:catalog` OK. Recorded in `mistakes.md` §29.
- **NOAA bundle-root .txt skip rule (2026-12-19).** Live `US4LA1GK` failed on
  `ENC_ROOT/USERAGREEMENT.TXT`; `extract_bundle` now skips any depth-2 `ENC_ROOT/*.txt` regular
  file without extracting (README.TXT, USERAGREEMENT.TXT, …) while still refusing nested/other
  roots, `foo.exe`, traversal, backslashes, symlinks and directories; `<CELL>.000` still required.
  `cargo test --lib` 177 passed / 0 failed / 2 ignored; `check:catalog` OK. Recorded in
  `mistakes.md` §28.
- **Combobox polish, NOAA README allowlist & install feedback sync (2026-12-19).**
  `.ui-combobox__list` now uses opaque `--surface-raised` with lifted focused-field stacking;
  pointer select cannot re-open via trailing click, focus/selection restored; `extract_bundle`
  allows exactly `ENC_ROOT/README.TXT` (normalized, size-bounded) beside strict `ENC_ROOT/<CELL>/`;
  modal keeps selection/plan on zero-install failure/cancel, warns “Nothing installed”, and calls
  `onArchivesChanged` → `ChartView` re-reads `getChartStatus()` when archives changed. Gates:
  tsc 0 · check:catalog OK · check:tokens 145/4 · check:palette OK · cargo check 0 warnings ·
  cargo test --lib 177 passed / 0 failed / 2 ignored. Recorded in `mistakes.md` §27.
- **NOAA per-cell coverage skip (2026-12-19).** Live Check NOAA ENC catalog hit
  `cell US1GLBCR has coverage outside the world`; `chart_source_noaa` now logs/counts missing,
  non-finite, empty or out-of-world `<cov>` per cell (`skipped_no_coverage`) instead of aborting the
  import; structural XML/header/host errors stay fatal. `cargo test --lib` 176 passed / 0 failed /
  2 ignored; `check:catalog` OK. Recorded in `mistakes.md` §26.
- **Catalog sources merged before first fetch + MapLibre style-load fix (2026-12-19).**
  `chart_catalog::build_view` merges `SOURCE_ADAPTERS` into `view.sources`, so `noaa-enc` is
  `refreshable: true` with 0 entries even when no `chart_catalog_sources` row exists yet; the modal
  header renders the source line ("not fetched yet") and `Check NOAA ENC catalog…`. Duplicate
  `routepro-tile://` / `MapLibre map created` logs root-caused as React StrictMode's dev double mount
  (protocol registration made idempotent; map effect resets `appliedRef`); `setStyle` now skips the
  redundant empty rebuild and defers real rebuilds until `style.load` (MapLibre style-diff warning
  removed). Gates: tsc 0; check:catalog OK; cargo check 0 warnings; cargo test --lib 175 passed /
  0 failed / 2 ignored; native smoke protocol line once. Recorded in `mistakes.md` §25.
- **NOAA downloader, progress/ETA/cancel, overwrite semantics & conversion receipt (2026-12-19,
  Phase 15 C3).** `chart_download.rs` streams NOAA zips with hashing + `chart:download-progress`
  (`bytes_downloaded`/`total_bytes`/`bytes_remaining`/`eta_seconds`, honest nulls, `EtaState` EWMA,
  `CancelFlag`/`ChartJobs`); `chart_source_noaa.rs` acquires + safely extracts bundles and records
  `chart_bundles`; `chart_acquire.rs` validates conversion receipts (`resolve_converted_archive`);
  plan reports downloads, overwrites (`update`|`reinstall`) and `conversion_pending`; install swaps
  a receipt-verified `.pmtiles` through `commit_staged` or reports pending; modal has the progress
  card (`Progress` only with measured total), ETA formatter, Cancel, converted inbox hint; converter
  `--bundle/--entry-id/--revision/--receipt-out` receipt smoke passed (16 layers, 925 features,
  155,101 bytes). Gates: tsc 0 · check:catalog OK · check:tokens 145/4 · check:palette OK ·
  check:settings 6 · check:telemetry OK · check:symbols 52/52 · build 145 modules (CSS 110.67 kB,
  JS 1,476.90 kB) · cargo check 0 warnings · cargo test --lib 175 passed / 0 failed / 2 ignored ·
  `tauri:dev` smoke 44 lines, schema 6, 52 symbol images, 0 ERROR/WARN. Reports 19 and 20. Owed:
  interactive click-through, operator visual pass, `npm run tauri build`, docs-site pass.

- **Multi-source chart catalog + NOAA ENC adapter (2026-12-19, Phase 15 C2).** V006
  (`V006__chart_catalog_sources.sql`) rebuilt the catalog per source (`chart_catalog_sources`,
  `chart_catalog_entries` keyed `(source_id, entry_id)` with states/revision/status/payload_form,
  `chart_archives.source_revision`, `chart_bundles`); `chart_source.rs` adapter seam
  (`local-file` + `noaa-enc`), `chart_source_noaa.rs` pure `ENCProdCat.xml` parser (Active-only,
  `<cov>` bounds, state/region + band + `edtn.updn`, NOAA host/URL validation, no fabricated
  checksum), `chart_download.rs` single allowlisted HTTP client (reqwest 0.13 blocking +
  native-tls), `refresh_chart_catalog_source` one-shot command, modal source action + conditional
  State/Source/Kind filters + state/region/rev metadata. Gates: tsc 0 · check:catalog OK ·
  check:symbols 52/52 · build 145 modules · cargo check 0 warnings · cargo test --lib 167 passed /
  0 failed / 2 ignored · `tauri:dev` smoke 45 lines incl. V006 applied (schema 6), 0 ERROR/WARN.
  Report `tile-sandbox-eval/19-phase15-noaa-adapter-delegate-review.md`. Owed: live refresh
  click-through, C3 downloader/progress/conversion receipt, `npm run tauri build`.

- **Tier-2 symbol pack — 52/52 (2026-12-19, Phase 14 close).** 22 Tier-2 SVGs added under
  `src/assets/symbols/svg/`, `sprite-manifest.json` counts 52/30/22, 27 new `chartStyle.ts` symbol
  layers (57 total) + base-circle exclusions; `check:symbols` requires all 52 core sprites;
  `validate-archive.mjs` now handles multi-cell archives (tightest containing seam pair + every
  cell-centre tile probe); LA/TX scratch archive `tile-sandbox-eval/scratch/chart-la-tx.pmtiles`
  built (30 layers, 9,017 features, 8,283,333 bytes) and **PASSED** the archive gate; Santa
  Barbara pair still passes. Gates: tsc 0 · check:tokens 145/4 · check:palette OK · check:settings
  6 · check:telemetry OK · check:catalog OK · check:symbols 52/52 · build 145 modules (CSS 110.51
  kB, JS 1,472.35 kB) · cargo check 0 warnings · cargo test --lib 167 passed / 0 failed / 2 ignored
  · `tauri:dev` smoke 45 lines incl. `52 symbol image(s) registered at 24px ×2`, V006 applied
  (schema 6), 0 ERROR/WARN. Delegate review report `tile-sandbox-eval/18-phase14-tier2-delegate-review.md`
  (`ocr review` failed: OpenRouter provider not configured). Not run: `npm run tauri build`;
  operator visual pass owed.

- **Symbol sprite pack — Tier 1 (2026-12-18).** 30/30 tier-1 original SVGs committed under
  `src/assets/symbols/svg/` + `sprite-manifest.json`; `src/chartSymbols.ts` rasterizes them
  in-process from the resolved `ChartPalette` (Day/Dusk/Night, dimmer-aware) and registers them
  with `map.addImage` (`pixelRatio: 2`), re-applied after every `setStyle`; `chartStyle.ts` gained
  the route/area layers and one symbol layer per authored sprite (30 layers) with the circle marks
  as fallback; four new chart roles (`--chart-symbol-port`, `--chart-symbol-starboard`,
  `--chart-symbol-special`, `--chart-area`) in `theme.css` + docs mirror + `chartPalette.ts` +
  `check:palette` floors; converter whitelist extended to 30 S-57 layers with type-aware
  normalisation of list attributes (`String(JSON)` → integer code through a SQLite-dialect
  projection + `-mapFieldType String=Integer`); `check:symbols` now enforces sprite parity,
  palette-only SVGs, style ↔ sprite references and converter attribute coverage (tier-2 22/22 still
  owed). Gates green: tsc 0 · check:tokens 145/4 · check:palette OK (17+4) · check:settings 6 ·
  check:telemetry OK · check:catalog OK · check:symbols OK · build 123 modules (CSS 110.51 kB, JS
  1,450.41 kB) · cargo check 0 · cargo test --lib 157 passed · converter smokes (LA/TX 27 layers /
  0 clip notices; Santa Barbara validate-archive PASSED) · `tauri:dev` smoke 24 new lines
  (2,192 → 2,216) incl. `30 symbol image(s) registered at 24px ×2`, 0 ERROR/WARN, tree stopped.
  Next: Tier 2 (22 sprites + remaining families + full 52/52 gate + delegate review).
- **Symbol-pack demand audit — Gulf of America (LA/TX) (2026-12-18).** Eight NOAA ENC cells staged
  (harbour/approach/coastal; LA + TX; gitignored scratch); `scripts/chart-pipeline/audit-symbol-demand.mjs`
  measured the layer/feature/attribute histogram — **8 cells, 7,723 features, 82 S-57 layers**, 0
  unmapped — and wrote `src/assets/symbols/symbol-manifest.json` (`routepro-gulf-symbols` v1):
  **81 candidates — 52 core icons** (tier 1: 30, tier 2: 22), 24 `pruned_zero_hit`, 5
  `pruned_out_of_region` (cardinal buoyage and ice/polar classes measured zero); `tile_hit_count` =
  distinct z14 tiles intersecting a mapped feature bbox; `pivot` `[0.5, 0.5]`. Gate `npm run
  check:symbols` OK; report `tile-sandbox-eval/17-symbol-demand-audit.md`; README §11 + TODO + root
  README updated. Not done: sprites, converter whitelist extension, `chartStyle.ts` sprite wiring.
- **Phase 13 — Light-Mode Grip Contrast + Catalog-First Chart Management v1 (2026-12-18).** 13A:
  `.ui-btn.context-grip` strengthened from tokens only (`--surface-card`, `--border-strong`,
  `--shadow-raised`; hover `--accent`; no `[data-theme]` branch; Day-sea border 1.20 → 2.08:1);
  `check:telemetry` asserts it. 13B: **V004** `chart_archives` (inventory + single active flag,
  partial unique indexes; legacy `active.json` migrated once, never written again) and **V005**
  `chart_catalog` / `chart_catalog_entries`; new Rust modules `chart_manifest.rs` (manifest
  validation, `KNOWN_KINDS` = `s57-pmtiles` installable + `raster-tiles`/`bathymetry`/`radar`
  reserved), `chart_inventory.rs` (SQL), `chart_catalog.rs` (filters + dry-run plan),
  `chart_acquire.rs` (containment / SHA-256 / size / staging), `chart_catalog_api.rs` (5 commands);
  `chart_store.rs` rewritten around the DB inventory (multi-install retention, one-transaction
  install + rename, orphan sweep against every inventory file); `sha2 = "0.11"`. Front end:
  `src/chart.ts` guarded door (5 functions), `ChartCatalogModal.tsx` (Modal lg: Region/Scale band
  Comboboxes, Install status RadioGroup, current-map-view capture, Stale only, select-all-shown,
  Review selection → dry-run summary, installed list with `Use`, `Spinner` never `Progress`, no
  timer), Charts section buttons (`Chart catalog…`, `Install chart archive file…`), `Kind` row,
  `chart_stale_after_days` in Settings → Appearance; `CHART_STYLE_SLOTS` + `CHART_STYLE_SLOT_ORDER`
  in `chartStyle.ts` (`underlay-raster`, `chart-base`, `overlay-radar`, `overlay-vectors`); new gate
  `npm run check:catalog`. Gates green: `tsc` 0 · `check:tokens` 133/4 · `check:palette` OK ·
  `check:settings` 6 · `check:telemetry` OK · `check:catalog` OK · CSS depth 1/2/2 · bundle audit
  (92 modules; CSS 110.17 kB; JS 1,419.79 kB) · `cargo check --all-targets` 0 warnings ·
  `cargo test --lib` **157 passed, 0 failed, 2 ignored** · `tauri:dev` smoke 27 new lines
  (2,129 → 2,156): V004/V005 applied (schema 5), legacy pointer migrated, tiles served, 0
  ERROR/WARN; controlled tree stopped. Delegate review 16 report
  `tile-sandbox-eval/16-chart-catalog-delegate-review.md` (4 host fixes). Owed: operator visual
  pass; `npm run tauri build` not re-run.
- **Chrome consolidation & theme integration — Phase 12 (2026-12-18).** The top header bar is gone
  (`MainHeader.tsx` deleted; `.app__topbar` / `.app__title*` CSS removed; `.app` = `.workspace` +
  `AppStatusBar`); its actions live in a new wired **Workspace** section of `SetupDrawer`
  (`SetupWorkspaceSection.tsx`: Settings…, Vessel settings…, Support…, About…, Documentation…) via
  `App.tsx → ChartView → SetupDrawer` props. `AppSettings` gained persisted `chart_scheme` +
  `chart_brightness` (Rust `settings.rs`: serde defaults for legacy JSON, unknown-scheme fallback,
  0.35–1.0 clamp, Night lock, `theme_for_scheme` deriving `theme`: day → light, dusk/night → dark;
  5 new tests → `cargo test --lib` **134 passed, 0 failed, 2 ignored**); `themeForScheme`
  (`chartPalette.ts`) mirrors it, `App.tsx` owns `ChartDisplay` + `applyTheme` and persists with a
  200 ms slider debounce, `ChartView` takes `display`/`onDisplayChange`/`onOpenSettings`/`onOpenDocs`
  (paint-only + M1 + `Alt+Shift+B` + 35% floor + Night lock intact). Settings → Appearance selects
  the chart scheme with `RadioGroup` (standalone `Switch` now unmounted). Setup audit: Display /
  Charts / Workspace wired, Depths + Text & Symbols honest stubs, Vessel Setup folded into
  Workspace → Settings → Vessel, WRT Settings trimmed; archived `SettingsModal.tsx` left archived.
  Notices: page stack retired; settings errors post to the status-bar centre (`postMessage`);
  `openSettings` failure pushes a persistent danger Toast. Evidence: `tsc` 0; `check:tokens`
  **133/4**; `check:palette` OK (13 + 4, theme mirror); `check:settings` 6; `check:telemetry` OK;
  CSS depth 1/2/2 + bundle audit clean; `npm run build` **91 modules** (CSS 109.14 kB, JS 1,400.01
  kB; docs 40 files / 0.88 MB); `cargo check --all-targets` exit 0; `tauri:dev` controlled smoke
  **25 new lines (2,055 → 2,080)**, 0 ERROR/WARN, tree stopped; delegate review 15
  (`tile-sandbox-eval/15-chrome-consolidation-delegate-review.md`, P1/P2/P3 fixed).
- **Full-bleed chart, frameless ruler & chart status strip — Phase 11 (2026-12-18).** The map canvas
  now fills the workspace edge to edge (`.chart-view__map` absolute inset-0, no card border/radius;
  `.app`/`.workspace`/`.chart-view` flex chain), the in-flow `.chart-view__bar` + `.chart-view__note`
  are retired (archive record + `Install`/`Swap`/`Return to chart` moved into the wired `Charts`
  section of `SetupDrawer`; notices overlay the frame), `.chart-scale` is frameless with a bold
  `--weight-semibold` label and scheme-scoped `--chart-halo-*` halo, and `AppStatusBar` is now the
  chart telemetry strip (`chartStatusTelemetry` → `postChart`; warning flags as `Badge`s on the
  left, steady stats as plain text + hairline dividers on the right; `Ready.` / `Theme` /
  `Workspace` removed; live Zoom/Lat/Lon/Scale stay on the HUD capsule). Evidence: `tsc` 0;
  `check:tokens` **133/4**; `check:palette` OK (13 + 4); `check:settings` 6; `check:telemetry` OK;
  CSS structure + bundle audit clean; `npm run build` **91 modules** (CSS 109.55 kB, JS 1,398.86 kB);
  `cargo check --all-targets` exit 0; `tauri:dev` smoke 26 new lines (1,727 → 1,753), 0 ERROR/WARN.

- **Left floating setup drawer — Phase 9 (2026-12-18).** `ContextDrawer` gained `side` /
  `placement` / `width` / `header` / `onBack` variants (one drawer vocabulary, right-flow default
  untouched), and new `SetupDrawer.tsx` composes it on the chart surface: mounted in `ChartView`
  inside `.chart-view__map-frame` as a sibling of the MapLibre container. Three states `closed → rail
  (icons | expanded) → section` (pure reducer, `returnRailMode` preserved), a pointer-captured
  left-edge handle with an 8 px click/drag threshold, `Esc` stepped back one level (listener only
  while open), focus restoration to handle / back chevron / rail entry, and six honest stub
  sections (Display, Depths, Text & Symbols, Charts, Vessel Setup, WRT Settings). Evidence: `tsc` 0;
  `check:tokens` 133/4; `check:palette` OK (13 scheme roles + 4 fixed); `check:settings` 6;
  `check:telemetry` OK; `npm run build` **89 modules** (CSS 107.77 kB, JS 1,395.70 kB); `tauri:dev`
  smoke 26 new lines, 0 ERROR/WARN; `ocr delegate` report
  `tile-sandbox-eval/12-setup-drawer-delegate-review.md` (one nested-ternary finding fixed).
- **HUD layout & nautical scale bar — Phase 8.1 (2026-12-18).** The cursor capsule is centered along
  the bottom of `.chart-view__map-frame` with slots **Zoom | Lat | Lon | Scale**, its ground is the
  new scheme-varying `--chart-hud-surface` token (day `#ffffff`, dusk `#0f1b21`, night `#0e1519` —
  registered in `CHART_TOKEN_ROLES` + `CHROME_ROLES`, mirrored into the docs token sheet), and
  MapLibre v6's own `ScaleControl({ unit: "nautical" })` is mounted at `bottom-left` and styled from
  the same three HUD tokens. Evidence: `tsc` 0; `check:tokens` **133/4**; `check:palette` OK
  (13 scheme roles + 4 fixed); `check:telemetry` OK; CSS structure + bundle audit clean;
  `npm run build` **87 modules** (CSS 105.81 kB, JS 1,388.31 kB); `tauri:dev` smoke 26 new lines,
  0 ERROR/WARN. Next: inspect `ContextDrawer` / `AppShell` (`src/components/`) for the left floating
  setup drawer.
- **Instrument-panel & telemetry conventions — Phase 8 (2026-12-18).** The four conventions are
  codified in `.cline/rules/ui-standards.md` §7 (+ `MASTER_GUARDRAILS.md` Rule 7 and
  `.cline/rules/tauri-standards.md` Rule 7) and applied to the chart surface and status bar:
  `ChartView`'s facts row is plain telemetry text with hairline dividers and a soundings lamp
  (`Badge` only for the three warning states), the status bar's mode readout is plain text with
  `tabular-nums` + fixed `ch` slots, and a floating cursor HUD (`.chart-hud`, sibling of the
  MapLibre container) shows lat / lon / zoom / scale in fixed slots, rAF-coalesced through refs,
  `pointer-events: none`, `aria-hidden`, reading the scheme-switched `--chart-*` tokens. New pure
  `src/chartTelemetry.ts` + gate `scripts/check-chart-telemetry.mjs` (`npm run check:telemetry`).
  Evidence: `cargo test --lib` **129 passed, 0 failed, 2 ignored**; `cargo check --all-targets` 0
  warnings; `tsc` 0; `check:tokens` 130/4; `check:palette` OK; `check:settings` 6;
  `check:telemetry` OK; `npm run build` **87 modules**; `tauri:dev` smoke 26 new lines, 0
  ERROR/WARN. Delegate review report `tile-sandbox-eval/11-chart-telemetry-delegate-review.md`.
- **Vessel record, session skeleton, splash gate and report helper (2026-12-07).** Four surfaces landed
  together and the template's second real relational consumer arrived with them. `vessel_info` is
  **V003** — one singleton row (`CHECK (id = 1)`), validated and stamped in `src-tauri/src/vessel.rs`,
  read back after every save and broadcast as `vessel:changed`. Settings gained a sixth pane
  (**Setup → Vessel**) that reads and writes it through `VesselProvider` / `useVessel()` in
  `src/vessel.tsx`, so a save in one window cannot leave another surface stale. Reports are a pure
  layout engine (`src-tauri/src/report.rs`: portrait/landscape A4, header on page one, wrapped body,
  `Page N of M` on every page) behind one command (`report_api.rs`) that reads the vessel itself,
  de-duplicates its rows against the caller's, and writes
  `<local data dir>/reports/report-<epoch>.pdf` — no path crosses the bridge. Two opt-in surfaces
  compose what already existed and stay unmounted: `SplashScreen.tsx` (`APP_INFO` identity, the vessel
  headline when present, measured `Progress` or indeterminate `Spinner`, **required** `onReady`) and
  `ProfileLoginModal.tsx` (`AuthForm` + `ProfileAvatar` + `ProfileMenu`; `onLogin` / `onLogout` /
  `onUpdateProfile`; no role, roster, policy or storage of its own). Evidence: `cargo test --lib`
  **92 passed**, `cargo check --all-targets` zero warnings, `npx tsc --noEmit` clean, both parity gates
  green, `npm run build` **78 modules**. `lopdf` moved from a dev-dependency to a dependency (already
  in the graph) rather than hand-writing an xref table.

- **The unit catalogue now has an IPC surface and an opt-in converter (2026-12-07).** `src-tauri/src/units.rs`
  stays pure arithmetic (no I/O, no database, no IPC, no logging) and gained only three pure helpers —
  `Dimension::key()` / `from_key()`, `Dimension::base_symbol()` and `UnitRegistry::dimension_of()`.
  The wire layer is a new sibling module, `src-tauri/src/units_api.rs`, which owns the records and four
  commands: `get_unit_catalog`, `convert_unit` (bridging volume ↔ mass **only** when a specific gravity
  is supplied), `density_readings` (SG → PPG + API) and `register_custom_unit`. Custom units are
  **durable**: migration `V002__custom_units.sql` creates the `custom_units` table, the overlay is loaded
  once at startup and written through on registration (validate on a copy → persist → adopt), and a
  stored row that no longer validates is refused and NAMED rather than silently dropped. On the front
  end, `src/units.ts` is the guarded door and `src/components/UnitConverterModal.tsx` is the surface:
  dimension filter, value + from/swap/to, a result formatted **in Rust** (`format_quantity`), Copy with
  feedback, the SG/PPG/API bridge, and an inline `aria-expanded` custom-unit form (never a nested modal).
  The modal is **unmounted** — `src/App.tsx` is untouched, so default startup, the Settings window and the
  docs window are unchanged. Evidence: `cargo test --lib` **77 passed** (was 65), `cargo check
  --all-targets` zero warnings, `npx tsc --noEmit` clean, both parity gates green.
- **The unit catalogue is a real converter (2026-12-07).** `src-tauri/src/units.rs` carries
  **186 units across sixteen dimensions** — volume, mass, length, area, pressure, the affine
  temperature scales, speed, volumetric flow, mass flow, energy, power, force, time, angle, ratio
  and mass concentration — in one static table resolved by `find_unit` / `convert`, plus a
  `UnitRegistry` for custom multiplicative or affine units a caller registers at runtime. Exact
  definitions are `const`-derived (psi, hp, ft³, the acre, the °F offset), `PPG_PER_SG = 8.3454`
  stays the four-decimal field convention *beside* the exact `lb/gal` row, `%`/`ppm` is a different
  dimension from `mg/L` (so `ppm -> mg/L` is refused rather than assumed), and an exact spelling wins
  over the case-insensitive pass so `kN`/`kn` and `mL`/`ML` stay apart.
- **Opt-in shell skeletons are shipped and unmounted (2026-12-07).** Seven reusable surfaces live in
  `src/components/` and the dashboard is untouched by them: `AppShell` (the three-slot row,
  and the `position: relative` the drawer grip anchors to), `NavRail` (collapsible sidebar — overlay
  expansion that never reflows the canvas, `aria-current` for the location, collapse-on-select, no
  icon dependency), `ContextDrawer` (right-side slide-over — in flow at width 0, `visibility: hidden`
  while closed, edge grip as a sibling, internal reading width released on close), `FormModal` (the
  create/edit shape: a real `<form>`, ghost-Cancel/primary-Submit footer, `busy`, one danger `Toast`,
  and it stays open on refusal), `AuthForm` (identifier + secret, the secret cleared on submit
  whichever way the attempt went), and `ProfileAvatar` / `ProfileMenu` (initials-or-picture disc,
  `Popover` account menu). `UnitConverterModal` joined them the same day. Documented in
  `.cline/rules/ui-standards.md` §4d and the Rule 7 bullet; **zero** new dependency, token,
  capability scope or `App.css` rule. Visual confirmation is still owed (Rule 6 — no browser harness).

- **Verified end to end, operator-confirmed (2026-12-07).** Port Phases 1–3 (Rules 11–12 utilities,
  the front-end shell, the settings pane split), the Vite docs dev-routing fix and the header
  cleanup were **interactively verified by the operator**: the dashboard header is clean
  (☀️/🌙 theme · 📚 documentation · ⚙️ Settings) and 📚 opens the Docusaurus window instead of a
  second dashboard. Recorded as operator-confirmed rather than agent-measured — this session has no
  native input automation and Rule 6 forbids a browser harness; the agent's own evidence is the
  wire-level probe in `progress.md`.
- **Reusable agent procedure is a registered artefact (Rule 10), now nine skills.** `.agent/skills/`
  holds `goal-loop`, `setup-help`, `decision-critic`, `milestone-checkpoint`,
  `anti-thrashing-guardrail`, `modular-architecture-enforcer`, `code-simplification`,
  `interface-design-and-review` and `template-harvest` in the open agentskills.io format. A skill
  folder is **inert** until a context file names it, so activation lives in
  `.cline/rules/agent-skills.md` and the set is named in **five** surfaces (the folder, that table,
  `MASTER_GUARDRAILS.md` Rule 10, `.cline/rules/tauri-standards.md` Rule 10,
  `.agent/skills/README.md`). `AGENTS.md` points at those surfaces (one routing row, no sixth list),
  and the root `README.md` repeats the set for a reader arriving from outside the agent's context.

- **Port Phases 1–3 are complete.** `[2026-12-06] VCN Reusable-Module Port` added Rules 11 and 12,
  the Rust utilities (Phase 2: `db.rs` + V001 placeholder + `pdf_classify` + `qr` + `units` +
  `lan_address`, 38 Rust tests) and the **front-end shell** (Phase 3): the seven new UI primitives,
  `Badge.glow`, `Modal.inert`, `Input.help`, `Button.current`, four new tokens, a mounted
  `AppStatusBar` with its two-context status contract, `SlideDownDrawer` (shipped unmounted — no form
  to host), `modes.ts`, a `MainHeader` `actions` slot, and the **settings pane split**
  (`components/settings/`, `SettingsModal.tsx` deleted, `npm run check:settings` enforcing
  tabs.ts ↔ Rust ↔ routing ↔ barrel). Remaining known gaps: the Settings window's first paint is an
  operator visual check, `TreeSelect` is deliberately excluded (no icon dependency), and
  `SlideDownDrawer` is unmounted.

- The **Settings surface is a genuine, independent native window**, aligned with the proven
  Vessel Network Sentinel multi-window architecture (no in-DOM overlay, no boot-time second
  window).
- The **Watermelon UI standard (Rule 7)** now governs every pixel: one curated component set in
  `src/components/ui/`, one token sheet in `src/styles/theme.css`, and layout-only classes in
  `src/App.css`. There is no other way to add UI to this template.
- The **switch has two shapes from one control**: the standalone "Switch 10" (`Switch`, the
  Appearance theme picker) and the compact "Switch 12" stacked list (`Toggle` rows inside
  `ToggleList`), both rendered by the shared `SwitchControl` so they cannot drift.
- **Application identity is configuration, not code**: `src/appInfo.ts` is the single front-end
  source of the product name, version, bundle identifier and declared stack, read from
  `tauri.conf.json` + `package.json`. The About pane renders `About <name>` from it, and assets are
  imported through Vite (`src/assets/offshore-vessels.jpeg`) so a missing file breaks the build
  rather than the shipped window.
- The `tauri-master-template` repository is the single source of truth for these guardrails and
  patterns, so every downstream project starts from a working two-window layout with a themed,
  token-driven component base.
- **Error tracking is persistent, not console-only (Rule 8).** `tauri-plugin-log` writes Rust and
  React records to the OS application log directory (`LogDir` + `UseLocal`), the front end reaches
  the same file only through the guarded bridge in `src/logging.ts`, and the product ships the way
  to send it: Settings → Help and the crash card both offer *Copy diagnostics*, *Email diagnostics*
  and *Open log folder* (`src-tauri/src/diagnostics.rs` composes the report and runs the OS actions).
- **Documentation ships inside the binary.** `docs-site/` is a Docusaurus build target with two
  paths (User Help, Technical), a React landing page on the maritime tokens, and no network
  dependency at all. `npm run build` bundles it into `public/docs` → `dist/docs` → embedded assets,
  and Rust opens it at `WebviewUrl::App("docs/")` in its own window (the trailing slash is
  load-bearing — it keeps the pathname at the route Docusaurus's router expects).
- **The disk has exactly one front door (Rule 2).** `src-tauri/src/file_ops.rs` + `src/fileOps.ts`:
  paths composed in Rust, native dialogs through the plugin's *Rust* API (so no capability scope was
  added), `create` refusing an existing target, and a cancelled picker reported as a cancellation
  rather than an error. Settings → Help exercises it with *Export report to file…*.
- **Ports are allocated, never hardcoded (Rule 9).** `scripts/dev-port.mjs` picks the dev port
  (`1420…1429`, then an OS-assigned ephemeral one via `listen(0)`, checking both `127.0.0.1` and
  `::1`), and `npm run tauri:dev` injects it into both Vite (`TMT_DEV_PORT`) and Tauri's
  `build.devUrl` (a generated `--config` overlay). Every window is opened with a relative URL, so no
  builder knows a port; `get_runtime_origin` proves in Settings → Help which origin the window is
  really on.

## Recent Changes
- **Full-bleed chart, frameless ruler, chart status strip — Phase 11 (2026-12-18).**
  `.chart-view__map` is `position: absolute; inset: 0` inside a flex-growing frame (no border, radius
  or `clamp()`), notices overlay the frame (`.chart-view__notices`), the bar and note are retired;
  `.chart-scale` is frameless with a bold label + scheme-scoped `--chart-halo-*` halo;
  `SetupDrawer` gained a wired `Charts` section (`SetupChartsSection.tsx` — archive record rows,
  `Return to chart`, `Install`/`Swap chart archive…`); `status.tsx` became
  `{ left, center: StatusMessage | null, chart }` with `postChart`; `AppStatusBar` renders the chart
  telemetry strip (flags as `Badge`s, stats as plain text + dividers) and no longer shows
  `Ready.` / `Theme` / `Workspace`; `chartTelemetry.ts` gained `chartStatusTelemetry` +
  `coverageNotice`. Evidence: `tsc` 0; `check:tokens` 133/4; `check:palette` OK (13 + 4);
  `check:settings` 6; `check:telemetry` OK; `npm run build` 91 modules (CSS 109.55 kB, JS 1,398.86
  kB); `cargo check --all-targets` exit 0; `tauri:dev` smoke 26 new lines (1,727 → 1,753), 0
  ERROR/WARN; controlled tree stopped.

- **Left floating setup drawer — Phase 9 (2026-12-18).** `ContextDrawer.tsx` variants (`side`,
  `placement`, `width`, `header`, `onBack`, `showMaximize`); new `SetupDrawer.tsx` (3-state reducer,
  pointer-capture handle with 8 px threshold, Esc ladder, focus restoration, six stub sections);
  `ChartView.tsx` mounts it in `.chart-view__map-frame`; `App.css` adds `context-drawer--left` /
  `--overlay` / `--w-rail` / `--w-rail-expanded` / `--w-section`, `context-grip--left`, hover /
  focus-visible states and `setup-drawer__*` layout classes (tokens only, structural widths
  documented); `ui-standards.md` §1/§4d + `MASTER_GUARDRAILS.md` Rule 7 updated; records in
  `decisionLog.md` / `progress.md` and `tile-sandbox-eval/TODO.md`.
- **HUD layout & nautical scale bar — Phase 8.1 (2026-12-18).** `theme.css` + docs mirror gained
  `--chart-hud-surface` (3 scheme values); `chartPalette.ts` registry + `CHROME_ROLES`;
  `ChartView.tsx` mounts `ScaleControl({ unit: "nautical" })` at `bottom-left` and reorders the HUD
  to Zoom | Lat | Lon | Scale; `App.css` centers `.chart-hud` (`inset-inline-start: 50%` +
  `translateX(-50%)`), swaps its background to `--chart-hud-surface`, and styles
  `.chart-view__map .maplibregl-ctrl.maplibregl-ctrl-scale`; `scripts/check-chart-telemetry.mjs`
  updated (centered HUD, surface token, scale-bar tokens, slot order, control mount);
  `ui-standards.md` §7.3/§7.4 wording; records in `decisionLog.md` and `progress.md`.
- **Instrument-panel & telemetry conventions — Phase 8 (2026-12-18).** `ui-standards.md` §7 + the
  Rule 7 bullets; `src/chartTelemetry.ts` (new pure formatter/scale module);
  `scripts/check-chart-telemetry.mjs` + `npm run check:telemetry`; `ChartView.tsx` facts row to
  telemetry text + dividers + lamp and the rAF-coalesced `.chart-hud` capsule (new
  `.chart-view__map-frame` wrapper); `AppStatusBar.tsx` mode readout → plain text; `App.css`
  telemetry/hud rules + `tabular-nums` / `ch` slots / `app__statusbar__mode`. Recorded in
  `decisionLog.md` — `[2026-12-18] Instrument-Panel & Telemetry Conventions (Rule 7 §7)`;
  environment pitfall in `mistakes.md` §24 (a running `tauri dev` app blocks `cargo check` with
  `os error 32`); report `tile-sandbox-eval/11-chart-telemetry-delegate-review.md`.
- **`template-harvest` — the ninth skill (2026-12-07).** New
  `.agent/skills/template-harvest/SKILL.md` runs the harvest as four passes — inventory and diff
  (Rust modules, migrations, primitives, shells, settings panes, bridge doors, scripts, tests),
  classification into **Tier A hardening** (a fix that lands in the existing module) / **Tier B
  opt-in block** (unmounted and registered, `App.tsx` untouched) / **leave behind** (domain workflow,
  icon or media package, front-end `fs`/SQL, a second logging backend, a capability scope, a
  dependency), de-domaining and boundary check, then the real gates, the donor-residue scan, the
  memory-bank record and one checkpoint commit. Registered in all five surfaces plus the root README
  table and one routing row in `AGENTS.md` (no sixth list). Rule 10 count 8 → 9. `milestone-checkpoint`
  lost its stale test count ("38 tests today") in favour of a drift-proof instruction. Evidence:
  `cargo test --lib` **92 passed**, `cargo check --all-targets` zero warnings, `npx tsc --noEmit`
  clean, both parity gates green, `npm run build` **78 modules** with byte-identical CSS/JS — a skill
  ships nothing.
- **Vessel record, session skeleton, splash gate, report helper (2026-12-07).** New
  `src-tauri/migrations/V003__vessel_info.sql` (+ its `MIGRATIONS` entry), `src-tauri/src/vessel.rs`
  (record, validation, singleton UPSERT, read-back, `vessel:changed`), `src-tauri/src/report.rs` (pure
  portrait/landscape layout engine) + `src-tauri/src/report_api.rs` (`generate_report_pdf`, vessel
  header rows, `reports/` placement), `src/reports.ts`, `src/vessel.tsx` (door + `VesselProvider` +
  `useVessel` + `vesselHeadline`), `src/components/settings/VesselPane.tsx`, the `vessel` tab across
  `tabs.ts` / `settings_window.rs` / `SettingsWindow.tsx` / the pane barrel, `src/components/SplashScreen.tsx`,
  `src/components/ProfileLoginModal.tsx`, the `VesselInfo` / `EMPTY_VESSEL_INFO` / `ReportOutcome`
  mirrors in `src/types.ts`, and one token-only `.splash*` section in `src/App.css`. `lopdf` moved to
  `[dependencies]`. `Textarea` gained its first mount. Recorded in `decisionLog.md` —
  `[2026-12-07] Vessel Record, Session Skeleton, Splash Gate & PDF Report Helper`; the
  same-basename trap is `mistakes.md` §16.
- **Unit converter IPC surface + opt-in modal (2026-12-07).** New `src-tauri/src/units_api.rs` (four
  commands, the wire records, the registry's lifetime), `src-tauri/migrations/V002__custom_units.sql`
  (+ its `MIGRATIONS` entry — the two-place change Rule 11 requires), `src/units.ts` (the guarded door),
  the record mirrors in `src/types.ts`, and `src/components/UnitConverterModal.tsx`. `units.rs` gained
  `Dimension::key` / `from_key` / `base_symbol` and `UnitRegistry::dimension_of` — nothing existing was
  touched. The bridge composes the tested `weight_pounds` / `volume_barrels` rather than retyping the
  field convention, and `format_quantity` in Rust is the only digit policy. `cargo test --lib`
  **77 passed, 0 failed** (37 in `units.rs`, 9 in `units_api.rs`), `cargo check --all-targets` zero
  warnings. Recorded in `decisionLog.md` — `[2026-12-07] Unit Converter IPC Surface & Opt-In Modal`.
- **Unit conversion registry expanded (2026-12-07).** `src-tauri/src/units.rs` went from five
  hand-written units to one static catalogue of 186 across sixteen dimensions, plus `UnitRegistry` /
  `CustomUnit` for runtime-registered units (registration refuses a blank name, a non-positive or
  non-finite factor, a non-finite offset, and any spelling that already resolves — shadowing `gal`,
  `ton` or `bbl` would change what an existing string means). API gravity joined SG and PPG with the
  `-131.5` denominator guarded instead of a plausible-range test. `cargo test --lib` **65 passed**
  (37 in `units.rs`, up from 10), `cargo check --all-targets` zero warnings. Recorded in
  `decisionLog.md` — `[2026-12-07] Unit Conversion Registry`.
- Initialized the base React + TypeScript Tauri v2 project structure.
- **Added the Agent Skills subsystem (Rule 10).** `.agent/skills/{goal-loop,setup-help,decision-critic}/SKILL.md`
  plus `.agent/skills/README.md` (the index and format contract), activated by the new
  `.cline/rules/agent-skills.md` trigger table. `MASTER_GUARDRAILS.md` Rule 10 and
  `.cline/rules/tauri-standards.md` Rule 10 carry the canonical and condensed statements, and the
  README gained an *Agent skills (Rule 10)* section. No dependency, no capability scope, nothing
  bundled: the skills are Markdown.
- **Added the documentation probe page** `docs-site/docs/user-help/verification.md` (linked from
  `docs-site/docs/user-help/index.md`) — an operator-facing page that doubles as the drop-in test
  for the embedded documentation pipeline.
- Created `MASTER_GUARDRAILS.md` and consolidated `.cline/rules/` for file handling, IPC safety, timestamp standards, and error resilience.
- **Phase A — build/config alignment.** `tauri.conf.json` now declares one explicit
  `label: "main"` window (the boot-time `settings` window that caused the multi-window boot race
  is gone); `vite.config.ts` gained `base: "./"` and dropped the `rollupOptions.input`
  multi-entry; `src/settings.html` and `src/settings-main.tsx` were deleted; the capability now
  covers `windows: ["main", "settings"]` so the runtime-spawned window is authorised.
- **Phase B — Rust backend.** New `src-tauri/src/settings.rs` (i64-stamped `AppSettings`,
  app-data-dir persistence, `THEMES` validation) and `src-tauri/src/settings_window.rs` (async
  `open_settings_window` / `get_settings_nav_target` / `close_settings_window`, `PENDING_TAB`
  deep-link race handling, themed floating `WebviewWindowBuilder`). `lib.rs` now owns `AppState`,
  `get_settings`, async `apply_settings` (which broadcasts `settings:changed`) and the handler
  registration.
- **Guardrails extended — Native Tauri Execution Only.** `MASTER_GUARDRAILS.md` gained **Rule 6**,
  `.cline/rules/tauri-standards.md` gained the matching **Rule 6**, and `.cline/rules/native-tauri-execution.md`
  (new) carries the full four-point mandate plus a pre-flight enforcement checklist: never
  search/locate/launch an external browser executable; render only on the OS webview runtime
  (WebView2 / WebKit); do all window creation, IPC, and asset work exclusively through Tauri's
  `WebviewWindow` API and the Rust backend; spawn extra windows at runtime, never from
  `app.windows`.
- **Phase C — front end.** One bundle serves both windows: `src/main.tsx` routes on the window
  label plus the `?view=settings` marker, installs an append-only `#runtime-fault-overlay`, and
  guards the `#root` mount point. `src/ipc.ts` is the never-rejecting guarded bridge,
  `src/components/ErrorBoundary.tsx` renders a labelled crash card, `src/SettingsWindow.tsx` owns
  the settings slice for the floating window, and `src/App.tsx` is purely the trigger (gear →
  `open_settings_window`). *(The content-only tab surface this phase introduced lived in
  `src/components/SettingsModal.tsx`, which **Port Phase 3 deleted**: settings is now one pane per
  concern under `src/components/settings/` — see the Phase 3 entry below.)*
- **Phase D — Watermelon UI system (Rule 7).** Stylesheets split by responsibility:
  `src/styles/theme.css` (new — the maritime token sheet plus base layer, and the only file with
  raw colour/radius/space/shadow/motion/type literals), `src/components/ui/ui.css` (new — the
  curated component styles) and `src/App.css` (rewritten — layout/composition only, every value a
  token). `src/components/ui/` (new) holds `Button`, `Input`, `Toggle`, `Radio`, `Card`
  (+ `CardHeader`/`CardBody`/`CardFooter`), `Badge`, `Modal`, `Toast` (+ `ToastRegion`,
  `useToasts`) and `cx`, exported through `index.ts`. `App.tsx`, `MainHeader.tsx`,
  `SettingsModal.tsx`, `SettingsWindow.tsx` and `ErrorBoundary.tsx` were refactored onto that set
  (hero `Card`, `Badge` stack chips, `Button` icon variants, ghost-`Button` tab rail, `Toggle`
  switches, `RadioGroup` theme picker, `Card` window body/footer, inline `Toast` notices, crash
  `Card`), and `index.html`'s first-paint palette was re-synced to the new canvas/text tokens.
  Guardrails extended: `MASTER_GUARDRAILS.md` **Rule 7**, `.cline/rules/tauri-standards.md`
  **Rule 7**, and the new **`.cline/rules/ui-standards.md`** (mandate, four restrictions,
  inventory table, add-a-component procedure, accessibility contract, pre-flight checklist).
- **Phase E — switch variants + CSS structure repair.** `src/components/ui/Switch.tsx` (new)
  splits the switch into `SwitchControl` (hidden `role="switch"` checkbox + track + thumb, no
  labelling element) and `Switch` (its own `<label>` — the standalone **"Switch 10"** shape:
  accent-gradient track, glide-animated thumb, crossfading `onIcon`/`offIcon` glyphs, accent halo).
  `Toggle.tsx` was reworked into the **"Switch 12"** shape — compact rows (copy left, switch right,
  hairline separators, row hover) — and gained **`ToggleList`**, the framed group container.
  The Appearance pane's radio row was replaced by the standalone `Switch` (on = light, ☀/☾ glyph,
  `Badge` readout) and the Alerts / Tray groups now sit inside `ToggleList`, so the theme picker
  still writes straight through `onChange` → `apply_settings`. **A latent defect was found while
  verifying this work:** three unterminated blocks in `ui.css` (`.ui-defrow__value`,
  `.ui-toast-region`, `.ui-badge--success`) had nested every following rule, so the built bundle was
  emitting `.ui-defrow__value .ui-btn{…}` and friends. All rules are authored flat again, and the
  structure + bundle-scoping checks that caught it are now recorded in `mistakes.md` §11 and in
  the Rule 7 pre-flight checklist.
- **Phase F — About pane rebuilt (config-derived identity + split layout).** New
  `src/appInfo.ts` reads the product name (`tauri.conf.json → app.windows[0].title`), version,
  bundle identifier and the declared dependency lines (`package.json`) at build time — no IPC, no
  hardcoded product strings. The About pane is now a two-column band at ≈25 % of the window height
  (`CardHeader` "About <name>" + Version / Package / Bundle ID on the left, the imported
  `src/assets/offshore-vessels.jpeg` visual on the right, `--radius-lg` frame + `--border`
  hairline), with the build & storage detail (Shell / Persistence / Settings file / Runtime /
  Last saved) in a sunken `Card` below. `src/assets/offshore-vessels.jpg` was renamed to
  `.jpeg` and is imported through Vite, so the build fails on a missing file and the emitted
  chunk-relative URL resolves on both the dev server and the packaged asset protocol. Rule 5 was
  extended to cover `src/assets/` and bundler-imported assets; Rule 7's layout-class list gained
  `about__*`.
- **Phase G — persistent error logging (Rule 8).** `src-tauri/Cargo.toml` gained `tauri-plugin-log`
  + `log`; `lib.rs` registers the plugin (`TargetKind::LogDir { file_name: "tauri-master-template" }`
  + `Stdout`, `TimezoneStrategy::UseLocal`, 2 MB `max_file_size`, `RotationStrategy::KeepOne`,
  `LevelFilter::Debug` in dev / `Info` in release), resolves `log_dir` into `AppState` through
  `app.path().app_log_dir()`, records the session's opening lines and installs a panic hook that
  writes `log::error!("panic: …")` before deferring to the default hook. New
  `src-tauri/src/diagnostics.rs` owns the support bundle: a bounded tail read of the newest record,
  the report and percent-encoded `mailto:` builders, and the three commands `get_log_info` /
  `open_log_directory` / `open_diagnostics_mail` (the last two via the opener plugin's **Rust** API,
  so the capability only gained `"log:default"`). `settings.rs` stopped discarding its `Result`s —
  a corrupt or unreadable file and a failed write now leave a record. New `src/logging.ts` is the
  guarded front door (`logError` / `logWarn` / `logInfo` / `logDebug`: never throws, no-op without a
  bridge), and new `src/diagnostics.ts` is the support-action client over `safeInvoke`.
  `ErrorBoundary.componentDidCatch` now flushes the JS stack **and** the React component stack to the
  file, and the crash card carries *Copy diagnostics* / *Email diagnostics* beside *Reload*;
  `reportRuntimeFault` in `main.tsx` mirrors every uncaught error and rejection into the log; the
  Settings **Help** pane gained a *Diagnostics & support* card (log folder, file count, size,
  newest-record time + the three actions) with transient `ToastRegion` acknowledgements.
  `formatBytes()` joined `format.ts`, and `.ui-defrow__value` gained
  `min-width: 0; overflow-wrap: anywhere` so a long path wraps instead of pushing its label out of
  the row.
- **Phase D — embedded documentation subsystem.** New `docs-site/` (Docusaurus 3.10: two
  `autogenerated` sidebars over one docs instance, a React landing page, a maritime token mirror with
  an enforced parity gate, local-only assets) plus `scripts/docs-build.mjs`, `scripts/check-token-parity.mjs`,
  the `docs:build` / `docs:install` / `check:tokens` scripts and a `predev` freshness check.
  `src-tauri/src/docs_window.rs` spawns the `docs` window at `WebviewUrl::App("docs/")`; the
  capability's window list gained `docs`. `dist/docs/**` is in the shipped bundle (38 files, 0.85 MB),
  and its HTML references absolute `/docs/assets/...` URLs, the namespace the packaged asset protocol
  needs.
- **Phase E — centralized file handling.** New `src-tauri/src/file_ops.rs` (seven commands, paths
  composed in Rust, native picker through the dialog plugin's *Rust* API) and `src/fileOps.ts` as the
  only front-end import; `tauri-plugin-dialog` added to `Cargo.toml`, and **no** capability
  permission. `safeInvokeDetailed` joined the guarded bridge (`src/ipc.ts`) and `Attempt` joined
  `src/types.ts`; `diagnostics.ts` now delegates instead of keeping a private copy. Settings → Help
  gained *Export report to file…* so the surface is exercised by real UI.
- **Phase F — dynamic port binding.** `scripts/dev-port.mjs` (preferred-first allocation across both
  loopback families, ephemeral fallback via `listen(0)`), `scripts/tauri-dev.mjs` (the sanctioned
  `npm run tauri:dev`, injecting `TMT_DEV_PORT` and a generated `build.devUrl` overlay),
  `vite.config.ts` became an async config that binds the injected port with `strictPort` when the
  launcher supplied it, and the pinned HMR port was deleted. New `src-tauri/src/local_host.rs`
  (`get_runtime_origin` + a start-up dev-port probe recorded per Rule 8) and the Rule 9 documents.

- **Opt-in shell skeletons + generic form patterns (2026-12-07).** Seven unmounted surfaces ported
  from the reference product's shell with the domain stripped out: `src/components/AppShell.tsx`,
  `NavRail.tsx`, `ContextDrawer.tsx`, `FormModal.tsx`, `AuthForm.tsx`, `ProfileAvatar.tsx` and
  `ProfileMenu.tsx`, plus a token-only `App.css` section (`app-shell__*`, `nav-rail__*`,
  `context-drawer__*`, `context-grip`, `avatar__*`). `src/App.tsx` is untouched, so the dashboard
  boots exactly as before and the shipped chunk stays **76 modules** — `tsc` is their compile proof;
  they are tree-shaken out by design. Rule 7 gained the "opt-in shell skeletons are not in the `ui/`
  inventory" bullet and `ui-standards.md` gained **§4d**. No `lucide-react`, no `@zxing/library`, and
  no filesystem/SQLite code in `src/` — the drawer body and every form field are caller-supplied
  `ReactNode`s.

## Immediate Next Steps
- **Docs-window routing in dev — fixed 2026-12-07.** The Documentation window no longer opens a
  second dashboard under `tauri dev`: Vite's SPA fallback answered `/docs/user-help/` with the
  application's `index.html` because its public-directory middleware has no directory index.
  `docsDevRoutes()` in `vite.config.ts` now mirrors the packaged resolver (`index.html`, else
  `docs/404.html`). Operator check still owed: click 📚 and confirm the site paints.
- **The header is one door per surface — 2026-12-07.** The *Support & diagnostics* icon is removed;
  support lives inside the Settings window (rail → Support) behind the gear. Current header:
  ☀️/🌙 theme, 📚 documentation, ⚙️ Settings.
- **Documentation window check (Phase D)** — `npm run tauri:dev`, click 📚 in the header: a second
  independent window must open on the landing page, offline, and the *User Help* / *Technical*
  sidebar switching must work. A second click while it is open must re-focus it; `docs/` must resolve
  through the asset handler (not a 404 fallback to the app's own `index.html`). **The dev half of
  this is closed (see the 2026-12-07 entry); the click-through itself is still owed.**

- **File-ops check (Phase E)** — Settings → Help → *Export report to file…*: the native folder picker
  must appear, a dismissed dialog must say nothing at all, and a chosen folder must receive
  `diagnostics-<epoch>.log` whose content matches *Copy diagnostics*. This is the only exercise of
  `pickDirectory` + `saveTextFile` and no static gate can prove it.
- **Port check (Phase F)** — start `npm run tauri:dev` twice (or leave one dev session running) and
  confirm the second session takes the next free port, that both windows work, and that Settings →
  Help prints a *Runtime origin* of `Development server — http://localhost:<port>` with `listening`.
  Then look for the matching `dev server reachable at 127.0.0.1:<port>` line in the log file.
- **Docs freshness in dev** — edit a Markdown file in `docs-site/docs/`, run `npm run tauri:dev`, and
  confirm `predev` rebuilds the bundle ("bundled N file(s)") before Vite starts, so the docs window
  shows the edit.
- **Packaged regression (`npm run tauri build`)** — the strongest available evidence that the
  embedded assets resolve: the docs window, the Settings window and the dashboard must all render
  from the binary with no dev server running.
- **Logging smoke test in the same pass (Rule 8)** — open `Settings → Help` and check the
  *Diagnostics & support* card: it must print the real log folder
  (`%LOCALAPPDATA%\com.adula.tauri-master-template\logs` on Windows), one log file and a non-zero
  size. `Open log folder` must land on a `tauri-master-template.log` whose first line is the startup
  record (`… starting - settings: … | logs: …`); `Email diagnostics` must open the default mail
  client with the subject pre-filled (the *To:* stays blank until `TMT_SUPPORT_EMAIL` is set at
  build time); `Copy diagnostics` must place the same report on the clipboard. This is also the
  first check that the log records the *React* boot line, which is the only evidence the front-end
  half of the subsystem reached the file.
- **Fault-path check (Rule 8)** — the crash card's *Copy diagnostics* / *Email diagnostics* and the
  `[render] … Component stack:` records in the log are two halves of the same path, and neither is
  reachable through a static gate: only a real render error produces them.
- Interactive smoke test with `npm run tauri dev`: no Settings window at boot; the gear spawns a
  themed floating window with no white flash; a second click re-focuses it; Help deep-links to
  the `help` tab; both close paths work.
- **UI smoke test in the same pass** — confirm the component base renders in the native webview:
  hero `Card` + `Badge` chips, `Button` variants (primary / icon / ghost rail), the **"Switch 10"
  theme switch** in Appearance (thumb glides, ☀/☾ crossfades, the badge swaps Dark/Light, both
  windows re-theme), the **"Switch 12" stacked lists** in Alerts and Tray (row hover, hairline
  separators, disabled rows dimmed but not interactive), the `Card` window body/footer, and the
  inline `Toast` notice that appears when the bridge is absent. Verify the dashboard
  theme-change toast appears in the corner region.
- **About pane check in the same pass** — the image is the only piece whose *rendered* resolution
  cannot be proven statically: open Settings → About and confirm
  `offshore-vessels-<hash>.jpeg` paints inside its rounded frame (the dev server serves it from
  `src/assets/`, the packaged app from `dist/assets/` through the asset protocol), that the heading
  reads `About Tauri Master Template` with Version `0.1.0` / Bundle ID
  `com.adula.tauri-master-template` beneath it, and that the band sits at ≈25 % of the window with
  the detail card below.
- **Regression check worth repeating after the CSS repair:** the previously mis-scoped rules are
  the ones that would have looked broken in the UI (buttons, inputs, badges, modal, toasts), so the
  visual pass is the first real confirmation that the flat CSS lands correctly.
- Packaged regression check (`npm run tauri build`) for the relative-asset (`base: "./"`) fix — and
  a look at the built stylesheet (17.73 kB) to confirm the maritime tokens survived minification.
- Remaining template work: the tray module (`tray`, `close_to_tray`, `start_minimized` and
  `launch_on_startup` persist today but are not wired to an icon or the OS login entry yet),
  Windows notifications, and a downstream project's first real view. (The Rust file-handling helper
  structure is **done** — Phase E above; the embedded documentation subsystem is **done** — Phase D;
  dynamic port binding is **done** — Phase F.)

## Immediate next steps (after Phase 10 — 2026-12-18)

- **Phase 10 is complete and committed** (`feat(chart): wire Display setup section and adaptive
  scale ruler`): Display section (Day/Dusk/Night + 35–100% brightness `Slider`, Night no-op note,
  `Alt+Shift+B` bailout), new `Slider` UI primitive, adaptive `ResizeObserver` nautical ruler with
  four alternating tick segments replacing `ScaleControl`, both chart gates updated, rules/memory/
  TODO/report updated. Gates green: `tsc` 0 · `check:tokens` 133/4 · `check:palette` OK ·
  `check:settings` 6 · `check:telemetry` OK · `npm run build` 91 modules · `tauri:dev` smoke 26 new
  lines / 0 bad · `ocr delegate` 11/14 files (P1 slider geometry fixed).
- **Next phase (deferred from Phase 10):** full-bleed canvas extents — let the chart map surface
  run edge-to-edge and overlay the top facts/actions bar and note (they are still in normal flow
  above/below `.chart-view__map-frame` per this phase's scope). Verify against the adaptive ruler's
  frame measurement and the HUD/narrow-width caps.
- **Operator-owed (Rule 6):** visual/interaction pass for the Display section, the 35% slider floor
  and Night disable note, the `Alt+Shift+B` bailout with the map focused (must not recentre),
  rail glyph/label legibility at 56 / 224 px, ruler tracking zoom/pan and hiding in narrow frames,
  Day/Dusk/Night re-theming. Packaged `npm run tauri build` not re-run in Phase 10.


## Immediate next steps (after Phase 11 — 2026-12-18)

- **Phase 11 is complete** (not yet committed): full-bleed chart extents (absolute inset-0 map, no
  card cutout, notices overlay the frame), frameless bold-halo nautical ruler, archive actions moved
  into `SetupDrawer` → `Charts` (`SetupChartsSection.tsx`), status bar re-cut as the chart telemetry
  strip (`chartStatusTelemetry`, `postChart`, `center: StatusMessage | null`, `right` removed;
  `Ready.` / `Theme` / `Workspace` gone), gate + rules + memory bank updated. Gates green: `tsc` 0 ·
  `check:tokens` 133/4 · `check:palette` OK · `check:settings` 6 · `check:telemetry` OK · CSS
  structure + bundle audit clean · `npm run build` 91 modules · `cargo check --all-targets` exit 0 ·
  `tauri:dev` smoke 26 new lines (1,727 → 1,753), 0 ERROR/WARN.
- **Next phase candidates:** chart telemetry priority/eviction on narrow windows (currently the
  strip truncates via `min-inline-size: 0` + ellipsis); the remaining four `SetupDrawer` stub
  sections; optional live readout feed if the strip ever owns Zoom/Scale.
- **Operator-owed (Rule 6):** visual/interaction pass for the full-bleed canvas and frameless ruler
  (bold label legible in Day/Dusk/Night, clearing the centred HUD capsule and the left-edge grip),
  Charts section install/swap/return, status strip content + warning badges (below-scale / outside /
  none), no reflow while panning/zooming, narrow-window truncation, `Alt+Shift+B` with the map
  focused (must not recentre). Packaged `npm run tauri build` not re-run in Phase 11.


## Phase 11 follow-up — cascade fix + delegate review (2026-12-18)


## Immediate next steps (after Phase 12 — 2026-12-18)

- **Phase 12 is complete and committed** (`feat(chart): chrome consolidation, persisted display & theme integration`).
  Header retired, Workspace drawer section, persisted `chart_scheme`/`chart_brightness` with derived
  UI theme, Setup audit trim, gates/docs/memory updated. Gates green: `tsc` 0 · `check:tokens` 133/4 ·
  `check:palette` OK · `check:settings` 6 · `check:telemetry` OK · `npm run build` 91 modules ·
  `cargo check --all-targets` exit 0 · `cargo test --lib` 134 passed · `tauri:dev` smoke 25 new
  lines / 0 bad · delegate review 15 written (P1/P2/P3 fixed).
- **Operator-owed (Rule 6):** visual/interaction pass — full-bleed chart with no top bar; drawer
  Workspace buttons open Settings / Vessel / Support / About / Documentation; Day → light chrome and
  Dusk/Night → dark chrome in dashboard, Settings window and native title bar; scheme + brightness
  survive restart (`settings.json` carries `chart_scheme`/`chart_brightness`); slider floor at 35%
  and Night lock; `Alt+Shift+B` with the map focused (no recentre). Packaged `npm run tauri build`
  not re-run in Phase 12.
- **Next phase candidates:** the two remaining `SetupDrawer` stubs (Depths, Text & Symbols); chart
  telemetry eviction on narrow windows; docs-site `technical/` page refresh for the persisted display
  model.

- **Visual regression fixed (measured, not guessed):** the blank chart canvas came from the CSS
  cascade — `maplibre-gl.css`'s `.maplibregl-map { position: relative }` (bundled after `App.css`)
  overrode `.chart-view__map { position: absolute; inset: 0 }` at equal specificity, collapsing the
  map container to **900×0** while the sibling HUD/ruler/notices/drawer rendered. Fix:
  `.chart-view__map-frame > .chart-view__map` (0,2,0, order-independent); after the fix the webview
  measures `map=900x621 canvas=1125x776 mapPos=absolute`, tiles `z9/87/205` (1,283 B) + backdrop
  `z4/2/6` (267 B). SetupDrawer verified in the same webview: handle hit-test → handle button, rail
  `56×621`, Charts section `320×621` with record rows, back → rail, Display section `320×621`,
  `z-index: 500` above HUD/scale/notices; no effect blocks the initial render.
- **Delegate review 14** written (`tile-sandbox-eval/14-full-bleed-delegate-review.md`):
  `ocr delegate preview` 10 reviewable / 17 total (+987/−341), `ocr delegate rule` 2 groups,
  `ocr review --audience agent` failed with the recorded OpenRouter config error. Fixed P1 (map
  cascade), P2 (derived Charts rows — no hardcoded NOAA/unit claims), P3 (stale `status.tsx` docs).
- **Gates green:** `tsc` 0 · `check:tokens` 133/4 · `check:palette` OK · `check:settings` 6 ·
  `check:telemetry` OK · CSS structure + bundle audit clean · `npm run build` 91 modules
  (`index-CuCpoKtQ.css` 109.59 kB; `index-CCCJ7Iba.js` 1,398.86 kB) · `cargo check --all-targets`
  exit 0 · `tauri:dev` controlled smoke 26 new lines (1,893 → 1,919), 0 ERROR/WARN. Committed as
  one change (Phase 11 + fix; Phase 11 was never committed separately).
- **Next:** title bar / Setup modal chrome work can start; `npm run tauri build` still owed.
