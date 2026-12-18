# RoutePro Tile Manager Sandbox — Evaluation Record

Offline S-57 ENC → PMTiles → MapLibre v6 PoC executed in verifiable phases. Every claim below is
backed by a command that was actually run; anything that was **not** run is named as owed.

- Execution checklist: [`TODO.md`](./TODO.md)
- Proposals and the judge verdict this plan executes: `01-proposal-a.md`, `02 proposal-b.md`,
  `04-judge-verdict.md`
- Post-PoC delegate-mode review (findings, fixes, what remains owed): [`05-delegate-review.md`](./05-delegate-review.md)

## 1. What this sandbox is

A kill-gate with a two-step shape: **Step 1** produces and validates one PMTiles archive from two
NOAA ENC cells (no application code — if the data cannot be produced faithfully, the gate fails with
zero Rust/TypeScript sunk); **Step 2** reads that archive in Rust and renders it in the native Tauri
window through MapLibre v6 with **no runtime network access**.

Gate-scoped exception (recorded in `memory-bank/decisionLog.md`): the active-archive pointer lives
in `active.json`, **not** in a SQLite migration, so a failed gate leaves no schema residue. The first
post-gate commit on a PASS is `V004__chart_archives.sql`.

## 2. Toolchain (Phase 0)

| Tool | Version | Where | Notes |
| --- | --- | --- | --- |
| Node | v24.13.0 | machine | pipeline scripts are `.mjs`, Node ≥ 20 required |
| GDAL | **3.12.1 "Chicoutimi"** | `.tools/gdal/` (portable zip) | ≥ 3.11 floor — PMTiles write exists since 3.8, but the GeoPackage→PMTiles writer crash (OSGeo/gdal#10199) was fixed in 3.11.0 |
| `pmtiles` CLI | 1.31.2 | `.tools/pmtiles/pmtiles.exe` | validation only; never builds the archive |

**Why the portable GDAL and not `winget install GISInternals.GDAL`:** the winget package is a WiX
MSI, and this machine runs unelevated — `winget install` blocked on the UAC prompt (the process sat
with an empty log for two minutes and installed nothing). The same distribution's release zip
(`release-1944-x64-gdal-3-12-1-mapserver-8-6-0.zip`, 61,700,158 bytes) needs no administrator
rights. `scripts/chart-pipeline/tools.mjs` resolves GDAL from `PATH` **or** `.tools/gdal`, and sets
`GDAL_DATA` / `GDAL_DRIVER_PATH` / `PROJ_LIB` from the distribution's own layout (mirroring its
`SDKShell.bat`). Both `.tools/` and `tile-sandbox-eval/scratch/` are gitignored.

`node scripts/chart-pipeline/check-tools.mjs` — 6/6 checks:

```
[ OK ] node >= 20                         v24.13.0
[ OK ] GDAL >= 3.11                       GDAL 3.12.1 "Chicoutimi", released 2025/12/12 (from portable)
[ OK ] PMTiles driver supports Create()   ogrinfo --format PMTiles reports Create()
[ OK ] S-57 driver present                ogrinfo --format S57 reports the IHO S-57 driver
[ OK ] S-57 CSVs resolve                  GDAL_DATA=…\.tools\gdal\bin\gdal-data (s57objectclasses.csv present)
[ OK ] pmtiles CLI                        pmtiles 1.31.2 (…\.tools\pmtiles\pmtiles.exe)
```

## 3. ENC cells staged for the gate

Two cells from NOAA's free ENC catalogue, chosen as a **harbor + approach** pair whose extents
overlap (the harbor cell sits entirely inside the approach cell — that overlap is the seam check):

| Role | Cell | Title | Extent (WGS84) | `.000` bytes | `.zip` bytes |
| --- | --- | --- | --- | --- | --- |
| Harbor (usage band 5) | `US5CA1LC` | North Pacific Ocean – Santa Barbara Island, CA | `(-119.100, 33.450) – (-119.025, 33.525)` | 267,997 | 109,804 |
| Approach (usage band 4) | `US4CA1ER` | North Pacific Ocean – Santa Barbara Island, CA | `(-119.100, 33.300) – (-118.800, 33.600)` | 286,345 | 137,842 |

Both were downloaded from `https://charts.noaa.gov/ENCs/<CELL>.zip` and extracted under
`tile-sandbox-eval/scratch/enc/<CELL>/`. Neither carries `.001`/`.002` update files (recorded from
the extracted directory, not assumed). The cells are gitignored: they are reproducible inputs, and
what matters is the measurement recorded below, not the binary.

## 4. Pipeline

```
node scripts/chart-pipeline/check-tools.mjs
node scripts/chart-pipeline/convert-enc.mjs --cells US5CA1LC,US4CA1ER \
     --out tile-sandbox-eval/scratch/pmtiles/santa-barbara.pmtiles \
     --name "Santa Barbara Island (S-57 ENC)"
```

`convert-enc.mjs` runs three passes and stops on the first failure:

1. **S-57 → GeoPackage per cell** with `-oo SPLIT_MULTIPOINT=ON -oo ADD_SOUNDG_DEPTH=ON` (both
   default **OFF**; without them a SOUNDG multipoint arrives as a handful of blobs and the depth
   stays in the Z coordinate that MVT drops).
2. **Whitelist pass** into one `tiles.gpkg`: the first contributing cell creates each layer with
   `-select <attributes>`, later cells `-append` (fields are matched by name in append mode, so the
   other cells' ~40 S-57 attributes are ignored). Layers absent from every cell are skipped **and
   named**.
3. **One `-f PMTiles` run** with `-t_srs EPSG:3857` and per-layer zoom staggering through the
   driver's `CONF` creation option (depare/lndare z9, depcnt/tss z10, navaids/hazards z11, soundg
   z13; maxzoom 15 for all).

Three GDAL traps were hit and fixed while building the script — each is recorded in
`memory-bank/mistakes.md`:

| Symptom | Cause | Fix |
| --- | --- | --- |
| `ERROR 5: if -append is specified, -select cannot be used` | `-select` + `-append` is rejected | create with `-select`, append without it |
| `ERROR 1: Invalid bounds` | SQLite-dialect `SELECT <fields>` drops the geometry column | no SQL pass; the layer is created with `-select` (geometry kept) |
| layers silently missing from `tiles.gpkg` | `ogr2ogr -f GPKG` **recreates** the target without `-update` | `-update` on every call after the first |

### Phase 1 data-gate results

Cell metadata read through `ogrinfo` (not assumed):

| Cell | `DSID_INTU` | `DSID_EDTN`/`UPDN` | `DSID_ISDT` | `DSID_STED` | `DSID_PRED` | `DSID_AGEN` | Meta layers |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `US5CA1LC` | **5** (harbour) | 1 / 0 | 20260122 | 3.1 | 2.0 | 550 (NOAA) | `M_COVR`, `M_NPUB`, `M_NSYS`, `M_QUAL` |
| `US4CA1ER` | **4** (approach) | 1 / 0 | 20260701 | 3.1 | 2.0 | 550 (NOAA) | `M_COVR`, `M_NPUB`, `M_NSYS`, `M_QUAL` |

- `DSID_INTU` **5 = harbour** on the band-5 cell and **4 = approach** on the band-4 cell: the pairing
  is confirmed from the cells' own records, not from their names. `UPDN = 0` on both, consistent
  with the absence of `.001`/`.002` files.
- **Neither cell carries `M_SDAT` or `M_VDAT`** (the sounding/vertical datum meta objects). The
  sounding datum is therefore *not* recoverable from these cells; what is measured is the unit —
  S-57 encodes depths in **metres**, corroborated by the data itself: `SOUNDG.DEPTH` in the harbor
  cell spans 1.8–253.1 m (832 points) and `DEPARE.DRVAL1` spans 0–182.8 m.
- `M_QUAL` (zone of confidence) is present in both cells but is outside the tile whitelist.

Archive (measured):

```
pmtiles verify                     exit 0 — "Completed verify in 585.5µs"
pmtiles show                       spec version 3 · tile type mvt · bounds (-119.1,33.3)-(-118.8,33.6)
                                   min zoom 9 · max zoom 15 · clustered: true
                                   addressed tiles 1334 · tile entries 1266 · tile contents 1120
                                   internal compression gzip · tile compression gzip
pmtiles show --metadata            vector_layers: bcnsp z11-15, depare z9-15, depcnt z10-15,
                                   lights z11-15, lndare z9-15, obstrn z11-15, soundg z13-15,
                                   uwtroc z11-15; soundg fields: SCAMIN, DEPTH
archive size                       759,777 bytes
```

Tile sizes at the archive centre (`pmtiles tile <z> <x> <y>`, decoded PBF bytes) — two orders of
magnitude below the 500 KB `MAX_SIZE`, and **zero** clipping notices in the whole GDAL log:

| Zoom | Tile | Bytes |
| --- | --- | --- |
| 9 | `86/205` | 25,592 |
| 11 | `347/821` | 7,255 |
| 13 | `1389/3287` | 1,613 |
| 15 | `5556/13149` | 301 |

Tile decode and sounding cross-check (`validate-archive.mjs`, exit 0). The tile is decoded with a
dependency-free MVT reader and every sampled sounding is compared with the **source S-57 cell** (not
the pipeline's own GeoPackage), position and depth:

```
tile z13/1389/3287 → 33 features — depare:6  depcnt:8  soundg:19
sounding (-118.956431, 33.465584) DEPTH=399.4  ← source 399.4 m at 0.6 m
sounding (-118.950090, 33.463105) DEPTH=562.6  ← source 562.6 m at 0.5 m
sounding (-118.947011, 33.445838) DEPTH=741.8  ← source 741.8 m at 0.4 m
sounding (-118.942097, 33.453679) DEPTH=844.8  ← source 844.8 m at 0.5 m
sounding (-118.936776, 33.431826) DEPTH=1012.2 ← source 1012.2 m at 0.4 m
5/5 sampled soundings matched within 0.05 m and 50 m of a source point
Archive data gate PASSED
```

The 0.4–0.6 m positional difference is MVT extent quantisation at z13 (4096 units over the tile),
not a data error; the depth values are **exact**.

Seam: `US5CA1LC` `[-119.1, 33.45, -119.025, 33.525]` lies entirely inside `US4CA1ER`
`[-119.1, 33.3, -118.8, 33.6]`, and the archive bounds equal the union of the two cells
(`[-119.1, 33.3, -118.8, 33.6]`), so the overlap region is tiled from both cells with no gap.

**Gate verdict: PASS** (verify, header, metadata, decode, 5/5 soundings, seam, clip scan).

## 5. Phase 3 — offline view, CSP and sign-off

### Wiring (maplibre-gl 6.22.0, measured against the installed package)

| Concern | What the package actually offers | What the view does |
| --- | --- | --- |
| Map constructor | named export `Map` (`Map$1 as Map`) | `import { Map as MapLibreMap } from "maplibre-gl"` |
| Worker | `dist/maplibre-gl-worker.mjs` (524,620 bytes) | `import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url"` + `setWorkerUrl(workerUrl)` **at module scope, before any map exists** |
| Protocol | `addProtocol` is exported by `dist/maplibre-gl.mjs` but **not declared** in `dist/maplibre-gl.d.ts` (the only `addProtocol` there belongs to `WorkerGlobalScopeInterface`) | read off the module namespace with the exported `AddProtocolAction` type; `registerChartProtocol()` returns `false` and the view says so if the runtime ever stops exporting it |
| Style type | `StyleSpecification` exists but is not exported; `MapOptions["style"]` is | `type ChartStyle = Exclude<NonNullable<MapOptions["style"]>, string>` |
| Stylesheet | `dist/maplibre-gl.css` (71 KB, every rule scoped to `.maplibregl-*`) | imported once in `ChartView.tsx` — a dependency's own stylesheet, not a second design system |

Vite emits the worker as a real asset (`dist/assets/maplibre-gl-worker-Cz3vIE41.mjs`, 524.62 kB), so
it resolves identically in `tauri dev` and under the packaged asset protocol — which is the failure
mode the v6 migration guide warns about ("the worker fails to load, the map never renders").

### URL contract

```
routepro-tile://{archive_id}/{z}/{x}/{y}            → read_chart_tile(archiveId, z, x, y) → Response
routepro-tile://glyphs/{fontstack}/{range}.pbf      → read_chart_glyphs(fontstack, range) → Response
```

* The `archive_id` in the tile URL is the **cache key**: `archive_id` is derived from the archive's own
  bytes, so a swap changes the URL and MapLibre cannot serve tiles from the previous archive.
* Glyphs are `include_bytes!`-embedded (`src-tauri/assets/glyphs/noto-sans-regular-0-255.pbf`,
  **76,580 bytes**, Noto Sans Regular U+0000–U+00FF, SIL Open Font License 1.1, fetched at setup time
  from `demotiles.maplibre.org/font/Noto%20Sans%20Regular/0-255.pbf`). Runtime is offline; the file is
  committed so a fork needs no network. One stack is allowlisted; a range this build does not hold is
  a **zero-length** answer (MapLibre renders a blank glyph) rather than an error - one uncommon
  character in an `OBJNAM` must not become a tile-error storm.
* `transformRequest` **logs** any `http(s)` URL and returns it unchanged; it never throws. CSP is what
  blocks such a request.

### Style (`src/chartStyle.ts`)

Built from `theme.css` tokens read through `getComputedStyle` (no colour literal in the style), and
rebuilt on a theme change or an archive swap. Layers: background, `depare` (a `step` on `DRVAL1`),
`lndare`, `depcnt` (+ `VALDCO` labels), `uwtroc`, `obstrn`, `bcnsp`, `lights`, `soundg` (+ `DEPTH`
labels). Every layer is filtered against `archive.vector_layers`, so a harbour-only archive produces no
"source layer not found" warnings. A missing token is logged and painted `transparent`, never
substituted with an invented colour.

### CSP

Production (`src-tauri/tauri.conf.json`):

```
default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline';
img-src 'self' asset: http://asset.localhost data: blob:; font-src 'self' data:;
connect-src ipc: http://ipc.localhost; worker-src 'self' blob:; object-src 'none'; base-uri 'self'
```

`script-src` carries `'unsafe-inline'` for one measured reason: every page of the embedded Docusaurus
bundle ships an inline `<script>` (`data-theme` initializer + the base-url banner — 2 in
`dist/docs/index.html`, 1 in `404.html`), and Tauri 2 exposes only an app-level CSP (no per-window
policy). Without it the documentation window paints for the wrong theme and logs CSP violations —
found by the delegate review (`05-delegate-review.md` H1). Everything else stays strict: no `http(s)`
origin, `object-src 'none'`, `base-uri 'self'`, IPC-only connectivity.

Development: `scripts/dev-port.mjs::devCspFor(port)` builds the same policy plus `'unsafe-inline'`
scripts (the React refresh preamble is inline) and the dev origin + HMR socket, and
`writeDevConfig` puts it in the `.dev/` overlay as `app.security.devCsp` — the port is still
allocated once and injected, never written into the tracked config (Rule 9). There is **no `http(s)`
origin** in either policy.

### Runtime evidence (native window, `npm run tauri:dev`)

The log file the Help pane prints (`%LOCALAPPDATA%\com.adula.tauri-master-template\logs\tauri-master-template.log`):

```
chart: charts directory …\charts
chart: 3a94bee41069ec66 answered a centre tile at z9 (86/205), 65980 bytes
chart: active archive 3a94bee41069ec66 "Santa Barbara Island (S-57 ENC)" (759777 bytes, z9-15)
chart: store ready at …\charts — an archive is active
dashboard window booted — http://localhost:1420/
[chart] protocol routepro-tile:// registered
[chart] MapLibre map created
[chart] get_chart_status completed
[chart] style built for archive 3a94bee41069ec66
chart: 3a94bee41069ec66 served its first tile over IPC — z9/87/205, 1279 byte(s)
```

That is the whole path proven live: **MapLibre → `routepro-tile://` handler → guarded IPC →
`read_chart_tile` → PMTiles reader → bytes back**, with **no** `[chart] map error` line and no CSP
violation in the log. A start with no pointer at all logged
`chart: store ready … — no chart archive has been installed yet` and still created the map (the
no-archive state). A pointer carrying a UTF-8 BOM was refused with
`active.json is not a valid pointer (expected value at line 1 column 1)` — the reason surfaced in
the status; that finding is now handled (the BOM is trimmed) and covered by a unit test.

`RP_CHART_ARCHIVE=… cargo test --lib -- --ignored sandbox_archive` (opt-in, never a committed
fixture) opens the real archive through `ChartArchive` and reads its centre tile.

### Packaged build (`npm run tauri build`)

Produced `src-tauri/target/release/tauri-master-template.exe` (10,534,400 bytes) plus the MSI and NSIS
bundles. Run directly, its log reads:

```
dashboard window booted — http://tauri.localhost/
[chart] protocol routepro-tile:// registered
[chart] MapLibre map created
[chart] style built for archive 3a94bee41069ec66
chart: 3a94bee41069ec66 served its first tile over IPC — z9/87/205, 1279 byte(s)
```

That is the packaged asset protocol (`http://tauri.localhost/`), which is where a v6 worker-URL
mistake would show up as "the map never renders": the worker asset resolved, the map was created, the
style was built and a tile was served — with no CSP violation and no map error in the log.

### Not verified here (owed to an operator)

`npm run tauri:dev` is interactive and Rule 6 forbids a browser harness, so these remain an operator
check: the visual paint (land, depth bands, contour and sounding labels), pan/zoom by hand, a **live
swap while panning**, the DevTools network panel being empty, and the packaged binary run with the
network adapter **disabled** (the packaged run above was with the adapter up; the code makes no
outbound request — CSP has no `http(s)` origin and `transformRequest` logs any it sees — but "adapter
down" is the strongest form of that proof and it is a human's to run).

From the delegate review (`05-delegate-review.md`), two more operator checks: **zoom to z14** so the
`depcnt-label` (z11) and `soundg-label` (z14) layers become visible and the glyph round-trip is
exercised at all (M2 — no automated run reached a symbol layer), and **open the 📚 documentation
window** in a packaged build to confirm it renders dark under the relaxed script policy (H1).

## 6. Offline contract


- No runtime network: tiles and glyphs are served from the archive and from a committed glyph range
  over the guarded bridge (`src/chart.ts` → `src/ipc.ts`), never from a URL.
- All file handling is Rust (`src-tauri/`); the front end receives records and bytes over IPC.
- CSP allows no `http(s)` origin; `transformRequest` logs (never throws) if one is ever attempted.

## 7. PoC verdict and post-PoC readiness

**Gate verdict: PASS on every measured check.** The archive is produced by a scripted, re-runnable
pipeline, its soundings match the source S-57 cells exactly, the Rust reader validates and refuses by
named rule, the swap is atomic and covered by tests, and the native window loads MapLibre v6 and
serves a real tile from the archive over IPC with a strict CSP and no network.

Owed to an operator (interactive, Rule 6 — no browser harness): the visual paint, hand pan/zoom, a
swap while panning, the DevTools network panel, and the packaged binary with the adapter disabled.

**Ready for `V004__chart_archives.sql`?** Yes, with one condition stated up front: the gate was
executed against a *single* two-cell archive and a handful of interactively unverified surfaces. The
migration itself is small and well-defined — the pointer state in `active.json`
(`archive_id`, `file_name`, `installed_epoch_secs`) becomes a row in a `chart_archives` table with
`is_active` and the same epoch-seconds stamp; `chart_store.rs` reads and writes that row instead of
the JSON pointer, and `chart_api.rs` does not change at all (the DTOs already carry no path). The
three-place change Rule 11 requires is: the SQL file, its `MIGRATIONS` registry entry, and the
`migrations_create_the_whole_schema` test. If the gate is instead abandoned, deleting
`tile-sandbox-eval/scratch/`, `src-tauri/src/chart*.rs`, `src/chart*.ts*` and the glyph asset
removes it cleanly — no migration was ever written.

## 8. Phase 4 — offline land backdrop, zoom-out fallback and coverage outlines (2026-12-17)

### Backdrop source and provenance

- **Source:** Natural Earth **1:110m land polygons** (`ne_110m_land.geojson`), public domain
  (naturalearthdata.com; staged from `nvkelso/natural-earth-vector`), 127 features, extent
  `[-180, -90, 180, 83.64513]`. Staged locally under
  `tile-sandbox-eval/scratch/backdrop/ne_110m_land.geojson` — pipeline input only, gitignored.
- **Built artifact:** `src-tauri/resources/backdrop/land-110m.pmtiles` — **97,571 bytes** (95.3 kB),
  MVT, gzip, `minzoom 0` / `maxzoom 4`, one source layer `land`, header bounds
  `[-180, -85, 180, 83.64513]`. Shipped via `bundle.resources` (a Tauri resource beside the binary,
  so the executable itself does not grow).
- **Build:** `node scripts/chart-pipeline/build-backdrop.mjs --land tile-sandbox-eval/scratch/backdrop/ne_110m_land.geojson`
  (GDAL 3.12.1 PMTiles writer, `TYPE=baselayer`, `CONF` layer config `minzoom:0 maxzoom:4`,
  `-clipsrc` to Web Mercator's ±85.0511° latitude limit before reprojection, clip-notice scan,
  `pmtiles verify`, 400,000-byte size budget).
- **Data gate:** `node scripts/chart-pipeline/validate-backdrop.mjs --archive src-tauri/resources/backdrop/land-110m.pmtiles --source tile-sandbox-eval/scratch/backdrop/ne_110m_land.geojson`
  — 11/11 checks: `pmtiles verify`; MVT/gzip/z0–4 header; world-covering bounds; `land` layer only;
  z0 tile decodes 127 land features; z2 tile over central Europe 9 features; z3 open-ocean tile
  empty; bounds equal the Mercator-clamped source extent; size within the 400,000-byte budget.

### Serving contract

- The backdrop is one more `archive_id` on the existing protocol:
  `routepro-tile://{archive_id}/{z}/{x}/{y}` — `src/chartProtocol.ts` and `src/chart.ts` are
  unchanged. `chart_api::read_chart_tile` resolves the active chart archive first, then the
  backdrop (`chart_backdrop::BACKDROP_RESOURCE`), then the existing stale-swap / no-archive answers.
  A request for a zoom outside the backdrop range answers **empty**, never an error banner.
- `ChartBackdrop::load` opens the resource with `ChartArchive::open` (same validation as any
  archive) and logs `chart backdrop: ready — <id> "<title>" (bytes, z0-4)`; a missing or unreadable
  resource is a recorded `backdrop_reason`, never fatal.
- `ChartStatus` gained `backdrop`, `backdrop_reason` and `coverage` (one row per installed
  `chart-*.pmtiles`, measured from its header bounds; a corrupt file is skipped with a logged
  reason). Mirrored in `src/types.ts`.

### Style and fallback behaviour

- Layer order: sea background → `backdrop-land` (backdrop source, source layer `land`) → chart
  layers → `chart-coverage-outline` / `chart-coverage-outline-active` (GeoJSON polygons from each
  archive's header bounds — the same numbers as the chart source's `bounds`).
- `ChartView` derives `CoverageState` (`in` / `below-scale` / `outside`) from the live map's `move`
  events (panning and zooming both fire it), rendering only on a state change; it shows a warning
  `Badge`, an inline `Toast` and an explicit **Return to chart** `Button` (`fitBounds`, click-only —
  the M1 theme-toggle rule is untouched).
- MapLibre's own source `minzoom`/`maxzoom`/`bounds` clipping means zooming out past coverage stops
  chart tile requests; the backdrop (source z0–4, over-zoomed by MapLibre) stays painted.

### Live evidence (`npm run tauri:dev`, 2026-12-17)

- `chart backdrop: ready — 1b9892eaf8d0e014 "land-110m" (97571 bytes, z0-4)`
- `chart backdrop: served its first tile over IPC — z4/2/6, 267 byte(s)`
- active chart archive `3a94bee41069ec66` served its first tile `z9/87/205`; **zero**
  ERROR/WARN/map-error/failed lines in the session; `db: schema version 3` (no migration touched).
- Resource copied beside the dev binary: `src-tauri/target/debug/resources/backdrop/land-110m.pmtiles`
  (97,571 bytes) — `resource_dir().join("resources/backdrop/…")` resolves as designed.
- Packaged build (`npm run tauri build`) — **Finished 2 bundles** (msi 6,017,024 B; nsis 4,357,494 B;
  exe 10,555,904 B) and a packaged binary run logged `chart backdrop: ready — 1b9892eaf8d0e014
  "land-110m" (97571 bytes, z0-4)`, `dashboard window booted — http://tauri.localhost/`, backdrop
  `z4/2/6` and chart archive `z9/86/205` — the `bundle.resources` path resolves in the packaged
  layout as well as in dev.

### Not verified here (owed to an operator)

The native window is interactive and Rule 6 forbids a browser harness, so these remain operator
checks: the visual paint of the backdrop and outlines, zooming out below z9 by hand, panning off
the archive's bounds, clicking **Return to chart**, the theme toggle while out of coverage (M1
regression), the backdrop with **no** archive installed, and the packaged binary with the network
adapter disabled.

## 9. Phase 5 — multi-tile stitching verification and usage-band precedence (2026-12-17)

### What the archive looked like before the fix

- **Adjacent tiles exist across the harbor cell:** z13 tile bbox `1385..1387 × 3285..3287` — 9/9
  tiles present, 0 empty, 69,812 B, 1,810 features; z14 bbox `2771..2775 × 6570..6574` — 25/25 tiles
  present, 0 empty, 82,440 B, 1,929 features.
- **Edges are buffered, not hard-clipped:** GDAL's PMTiles defaults are `EXTENT=4096`, `BUFFER=80`
  (`ogrinfo --format PMTiles`); decoded tiles carry vertices outside the tile extent (`x[-80, 4176]`,
  `y[-80, 4176]`), and adjacent tile pairs share buffered point features across both axes. This is
  what lets polygon fills and lines meet across a seam; the same overlap band is the overdraw risk
  for translucent `depare`/`depcnt` styles and needs the native visual check.
- **Overlap defect (measured):** both cells were tiled in full — every layer's archive total equalled
  the sum of the two cells (depare 76 + 62 = 138, lndare 24 + 11 = 35, depcnt 75 + 80 = 155, soundg
  832 + 695 = 1,527, uwtroc 61 + 22 = 83, obstrn 2 + 2 = 4, lights 2 + 2 = 4, bcnsp 1 + 1 = 2).
  Exact duplicate feature signatures appeared in the harbor-footprint tiles (52 duplicates at
  z13/z14: `lndare`, `uwtroc`, `depare`, `obstrn`, `lights` with conflicting `SCAMIN`), so
  semi-transparent fills double-blended and the approach (band 4) cell was appended after — and drew
  over — the harbor (band 5) cell. The new gate run against this archive **failed only** the
  `overlap: no duplicated cell features over US5CA1LC` check (52 duplicates).

### Fix — S-57 usage-band precedence (`scripts/chart-pipeline/convert-enc.mjs`)

- Each cell's `DSID_INTU` usage band is read from its own `DSID` layer via `ogrinfo` (harbor
  `US5CA1LC` = band 5, approach `US4CA1ER` = band 4), not parsed from the file name.
- A lower-band cell is clipped with `ogr2ogr -clipsrc <WKT>` to its extent **minus** every
  higher-band cell extent inside it. Because the harbor cell shares the approach extent's west edge,
  a plain polygon-with-hole WKT is invalid; the boundary is traced on the extent grid into a valid
  single-ring WKT. Partial overlaps, same-band overlaps, and overlapping holes are refused with a
  named reason rather than tiled.
- `LIGHTS` keeps `SECTR1`/`SECTR2` in its whitelist: the harbor cell carries two sector records of
  one light at the same position, identical after the previous four-field whitelist; keeping the
  sector bounds makes them distinct (and carries real chart data into the tiles).
- Rebuilt archive: **650,910 bytes**, **1,642 features** across 8 layers — depare 76 + 31 = 107,
  lndare 24, depcnt 75 + 49 = 124, lights 2, bcnsp 1, uwtroc 61, obstrn 2, soundg 832 + 489 = 1,321;
  clip-warning scan clean; archive id `f9ad96db76ef5473`, title preserved as
  `Santa Barbara Island (S-57 ENC)`; header bounds and z9–15 range unchanged. Built with
  `--cells US5CA1LC,US4CA1ER --name "Santa Barbara Island (S-57 ENC)"`.
- Shared helpers moved into `scripts/chart-pipeline/tools.mjs`: `cellExtent` (used by the archive
  gate, the backdrop gate and the converter) and new `cellUsageBand`; `validate-backdrop.mjs`
  imports `cellExtent` from `tools.mjs`.

### Gate additions (`scripts/chart-pipeline/validate-archive.mjs`)

The data gate now measures stitching and overlap at both z13 and z14 through the shared decoder:

- `adjacent tiles cover US5CA1LC at z13` → **9/9**, 1,423 features, 56,466 bytes
- `adjacent tiles cover US5CA1LC at z14` → **25/25**, 1,476 features, 66,007 bytes
- `tile geometry is buffered across the tile seam` → **5,951 vertices** outside the tile extent,
  `x[-80, 4176] y[-80, 4176]`
- `adjacent tiles share buffered point features across both seams` → horizontal **92**, vertical **67**
- `overlap: no duplicated cell features over US5CA1LC` → 34 tiles, **zero** duplicate signatures
  (the same check failed on the pre-precedence archive with 52 duplicates)
- `seam: US5CA1LC lies inside US4CA1ER` now prints both measured usage bands (5 within 4).

### Rust verification (`src-tauri/src/chart.rs`)

- New unit test `adjacent_tiles_are_served_independently` (synthesized fixture: three adjacent
  coordinates answer with their own bytes, the missing neighbour is `Missing`).
- New opt-in gate `sandbox_archive_serves_every_tile_over_the_harbour_cell` — every tile
  intersecting `US5CA1LC` at z13 (9 tiles) and z14 (25 tiles) is present and non-empty through the
  Rust reader. Both ignored sandbox tests pass with `RP_CHART_ARCHIVE` pointed at the rebuilt
  archive.

### Symbol / label behaviour across tile boundaries (measured, follow-up noted)

`depcnt-label` (z11+) uses the default `symbol-placement: point` on contour line features; a
contour clipped into multiple tiles can anchor a label per tile-segment copy, with MapLibre's
collision (default `text-allow-overlap` false) suppressing the visible duplicates but allowing an
anchor to shift across a seam. `soundg-label` (z14+) is point-placed; buffered duplicate points
rely on the same collision logic. No style change was made blind in this phase; switching
`depcnt-label` to `symbol-placement: "line"` is the candidate follow-up once the visual check at
z13/z14 confirms the behaviour.

### Live evidence (`npm run tauri:dev`, 2026-12-17)

- Active archive installed into the local charts folder from the rebuilt scratch archive (pointer
  `chart-f9ad96db76ef5473.pmtiles`): `chart: active archive f9ad96db76ef5473 "Santa Barbara Island
  (S-57 ENC)" (650910 bytes, z9-15)`, centre tile `z9 (86/205)`, 43,636 bytes.
- `chart: f9ad96db76ef5473 served its first tile over IPC — z9/87/205, 1283 byte(s)`; backdrop
  `1b9892eaf8d0e014` ready and served `z4/2/6`, 267 byte(s); `[chart] protocol routepro-tile://
  registered`; `[chart] MapLibre map created`; `view centred on archive f9ad96db76ef5473`; `style
  built for archive f9ad96db76ef5473`.
- 26 new log lines; **0** lines matching ERROR/WARN/map-error/failed/CSP/external URL; `db: schema
  version 3` (no migration touched).

### Not verified here (owed to an operator, Rule 6)

Interactive checks: the visual paint of adjacent tiles across z13/z14 seams (translucent `depare`
fill bands, `depcnt` dashed lines, `lndare` edges), the harbor-footprint overlap now rendering from
one cell (and the scale transition at the harbor cell boundary), `depcnt` / `soundg` labels at z14
(glyph round-trip M2 still owed), live panning across tiles, the DevTools network panel, and the
packaged binary with the network adapter disabled.

### Selection mechanism proposal

`tile-sandbox-eval/07-chart-archive-selection-proposal.md` — options by region, state/sector,
catalog/cell code and a staged hybrid recommendation. No selection UI and no
`V004__chart_archives.sql` were implemented.

## 10. Phase 6 — nautical colour and contrast refinement (2026-12-17)

**Scope kept:** existing light/dark tokens only (`src/styles/theme.css` untouched — `check:tokens`
still 90 declarations); only `src/chartStyle.ts` changed; no chart modes, settings, drawers, layer
toggles, Rust files, protocol/bridge files, archive changes or `V004`.

### Audit and refinements (token-derived values only)

| Layer | Before | After | Why |
| --- | --- | --- | --- |
| `depare` | 4 tiers on `accent-bright`, 0.34 / 0.24 / 0.14 / 0.08 | 5 tiers on one hue (`accent-bright`), 0.32 / 0.24 / 0.16 / 0.10 / 0.06 at `DRVAL1` 5 / 10 / 30 / 100 | Monotonic luminance: shallow-vs-deep contrast **1.78 dark / 1.49 light**; adjacent tiers 1.21/1.20/1.13/1.08 dark and 1.13/1.13/1.09/1.06 light; lower 0.32 ceiling softens the doubled-alpha buffer band at tile seams |
| `lndare` | fill `surface-raised`, outline `border-strong` | fill `border`, outline `border-strong` | Light-theme land was nearly the sea colour (~1.01 contrast); now 1.72 dark / 1.36 light fill plus 2.36 / 2.34 outline against the sea |
| `depcnt` | `border` 0.7px / 0.8 opacity, dash 3-2 | `text-dim`, zoom 0.6→1.0px, 0.7 opacity, dash 3-2 | Contours readable in both themes without competing with the coverage outline |
| `depcnt-label` | 10px `text-dim`, halo 1 | 11px `text`, sea halo 1.5 | Primary-ink labels crisp over shoal, land and deep water |
| `soundg` / `soundg-label` | dot opacity 0.85; label 10px, halo 1 | dot opacity 0.9; label 11px, sea halo 1.5 | Depth labels readable at z14+ against dark and light fills |
| `uwtroc` / `obstrn` | danger dots 2.4 / 2.6, uwtroc stroke 0.6, obstrn no stroke | 2.6 / 2.8, 0.95 opacity, sea ring 0.8 on both | One hazard family with a consistent dark/light rim |
| `bcnsp` | warning dot 3, stroke 0.8 | warning dot 3, stroke 1.0 | Slightly stronger aid-to-navigation rim |
| `lights` | accent fill, `accent-bright` stroke 1 | accent fill, **`text`** stroke 1, radius 3.2 | In the light theme `accent` and `accent-bright` coincide; the primary ink ring is visible in both themes |
| `backdrop-land` | `surface-raised` at 0.55, `border-strong` outline | `border` at 0.42, `border` outline | Context landmass is softer than chart `lndare` in both themes |
| coverage outlines | inactive `border-strong` dash 3-2; active `accent-bright` 1.6 | inactive `border-strong` dash 6-4 / 0.9; active **`accent`** solid 2.0 | Active archive extent reads as operational blue, distinct from the cyan sounding/water family, muted backdrop land and grey contour lines |

`buildChartStyle` remains pure over its arguments and reads tokens through `token(...)`; no raw hex
literal was added. `ChartView.tsx` was not touched, so the `M1` theme-toggle fix (repaint without
`jumpTo`) is unchanged.

### Verified gates

- `npx tsc --noEmit` → exit 0 · `npm run check:tokens` → 90 declarations match · `npm run
  check:settings` → 6 sections agree · `npm run build` → exit 0, 85 modules, built in 625 ms
  (`dist/assets/index-B3slMz7s.js` 1,377.97 kB; CSS unchanged 102.23 kB).
- `npm run tauri:dev` smoke → `style built for archive f9ad96db76ef5473`, map created, chart tile
  `z9/87/205` (1,283 bytes), backdrop `z4/2/6` (267 bytes), 26 new log lines with **0**
  ERROR/WARN/map-error/failed/CSP/external URL lines; `db: schema version 3`.

### Not verified here (owed to an operator, Rule 6)

Visual pass comparing **dark and light themes side-by-side** over the Santa Barbara harbor +
approach boundary; the `z13–14` tile-seam overdraw check on `depare`/`depcnt`; `z14+` sounding-label
readability and glyph round-trip (M2); hazard/navaid hierarchy over contours; active coverage
outline against backdrop land; `npm run tauri build` not re-run (front-end style only).

## 11. Symbol-pack demand audit — Gulf of America (LA/TX) (2026-12-18)

Before any sprite is drawn, the chart's symbol demand was measured over representative NOAA ENC
cells for Louisiana and Texas coastal/offshore waters:

- **Sample cells** (public domain, downloaded from `https://charts.noaa.gov/ENCs/<CELL>.zip`,
  gitignored under `tile-sandbox-eval/scratch/enc/`): `US5MSYBA` (Mississippi River – New Orleans),
  `US5HOUCH` (Houston Ship Channel), `US5CRPBB` (Corpus Christi Ship Channel) — harbour band 5;
  `US4TX1MK` (Approaches to Galveston Bay), `US4TX1MM` (Sabine Bank to Heald Bank) — approach band 4;
  `US3LA1BC` (Mississippi Canyon), `US3LA1CD` (Approaches to Mississippi River), `US3TX1DC`
  (Galveston Bay to Freeport) — coastal/offshore band 3.
- **Audit:** `node scripts/chart-pipeline/audit-symbol-demand.mjs --date 2026-12-18` — GDAL 3.12.1
  S-57 reader, `ogrinfo -so -al` per cell plus GeoJSONSeq dumps of the 35 symbol-bearing classes.
  Measured: **8 cells · 7,723 features · 82 S-57 layers**.
- **Result:** 81 candidate symbols → **52 core icons** (tier 1: 30, tier 2: 22; inside the 30–60
  target), **24 pruned zero-hit** and **5 pruned out-of-region** (ice/polar classes; cardinal buoyage
  measured zero). Highest demand by z14 tiles: `pipeline_active` 3,493 / 665 features,
  `safety_fairway` 2,416 / 51, `pipeline_disused` 2,010 / 805, `restricted_area` 971 / 7,
  `anchorage_area` 418 / 16, `obstruction_generic` 280 / 381, `platform_production` 131 / 154,
  `wreck_dangerous` 91 / 114, `obstruction_wellhead` 65 / 66.
- **Manifest:** `src/assets/symbols/symbol-manifest.json` (`routepro-gulf-symbols` v1) — every row
  carries `symbol_id`, `tier`, `pivot` (`[0.5, 0.5]`), `tile_hit_count`, `status` (`core`,
  `pruned_zero_hit`, `pruned_out_of_region`) plus label, family, feature count and S-57 mapping.
  `tile_hit_count` = distinct z14 Web-Mercator tiles whose cell intersects a mapped feature's
  bounding box (point features count their single tile).
- **Gate:** `npm run check:symbols` (`scripts/check-symbol-manifest.mjs`).
- **Evidence:** `tile-sandbox-eval/17-symbol-demand-audit.md`; full histograms in the gitignored
  `tile-sandbox-eval/scratch/symbol-audit/audit-report.json`.
- **Not done here (named):** no sprites drawn, no converter whitelist or `chartStyle.ts` change yet.

## 12. Symbol sprite pack — Tier 1 + converter whitelist (2026-12-18)

- **Sprites:** 30 original 24×24 SVGs (`src/assets/symbols/svg/`) — lateral buoys/beacons,
  safe-water/isolated-danger, light colours, wrecks, obstructions, platforms, pipelines, fairway,
  anchorage. Palette tokens only (`--chart-*` + `--chart-halo`), no literal colour;
  `sprite-manifest.json` locks `view_box`, `pixel_size` 24, `pixel_ratio` 2 and the `[0.5, 0.5]`
  pivot.
- **Colours:** `--chart-symbol-port`, `--chart-symbol-starboard`, `--chart-symbol-special`,
  `--chart-area` added across Day/Dusk/Night + docs mirror, dimmer-aware, 1.5:1 contrast floors.
- **Runtime atlas:** `src/chartSymbols.ts` rasterizes the SVG pack in-process from the resolved
  palette and registers it with `map.addImage` (`pixelRatio: 2`); re-applied after `setStyle`;
  no dependency, no protocol route.
- **Style:** `chartStyle.ts` route/area layers + one symbol layer per authored sprite with numeric
  S-57 code filters; circle marks retained as fallback for pruned/un-normalised codes.
- **Converter:** whitelist 14 → 30 S-57 layers with the audit's attributes; list-typed attributes
  (`COLOUR`, `STATUS`, `CATOFP`, `CATSPM`, `CATACH`, `CATREA`, `RESTRN`, `CATPIP`, `CATLIT`)
  normalised to integer codes through a SQLite-dialect projection
  (`CAST(json_extract(attr,'$[0]') AS INTEGER)`, `-mapFieldType String=Integer`).
- **Measured:** LA/TX converter smoke (`US5HOUCH,US4TX1MK`) — 27 layers, 0 clip notices, 795,873 B,
  decoded `pipsol STATUS:4` / `fairwy RESTRN:21 TRAFIC:4`; Santa Barbara re-convert
  (`US5CA1LC,US4CA1ER`) — `validate-archive.mjs` PASSED. `tauri:dev` — `30 symbol image(s)
  registered at 24px ×2`, 0 ERROR/WARN.
- **Owed:** Tier-2 sprites (22) + their style layers and the 52/52 gate; delegate review; operator
  visual pass; `npm run tauri build`.


