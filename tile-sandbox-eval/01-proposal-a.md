I've got what I need: the repo is the Tauri 2 template (`src-tauri/src/{units,units_api}.rs` pattern, `src/ipc.ts` guarded bridge, `capabilities/default.json`, no tile or map code yet, `tile-sandbox-eval/` empty), and I verified the external contracts the design leans on — PMTiles v3 spec, GDAL S-57 driver options, tippecanoe's `.pmtiles` output, the `pmtiles` Rust crate API, Tauri `tauri::ipc::Response`, and MapLibre's custom-protocol empty-tile behaviour. Here is the proposal.

---

# RoutePro Tile Manager Sandbox — Architecture Proposal

## 0. Baseline facts this design is built on (verified, not assumed)

| Fact | Source / measurement | Design consequence |
| --- | --- | --- |
| Sandbox has **no** tile, map or pmtiles code; deps are `@tauri-apps/api`, React 19, Vite 8 | `package.json`, `src-tauri/Cargo.toml` | Everything below is new; two new dependencies must be recorded as decisions |
| PMTiles v3 header is **127 bytes**; magic `PMTiles` (0..7), version (7), root dir off/len (8/16), metadata off/len (24/32), leaf dirs off/len (40/48), tile data off/len (56/64), counts (72/80/88), clustered (96), internal compression (97), tile compression (98), tile type (99), min/max zoom (100/101), bounds/center (102..126) | PMTiles v3 spec §3 | The reader's header DTO maps 1:1 onto these fields; no guessing at compression or type |
| Tile type values: `0x01` MVT, `0x06` **MapLibre Vector Tile (MLT)** now exists in the spec; compression values `0x01` none, `0x02` gzip, `0x03` brotli, `0x04` zstd | spec §3.2–3.3 | Header drives behaviour; unsupported combinations are *refused with a reason*, never attempted |
| MVT tile IDs are a cumulative **Hilbert curve** position from z0 | spec §4 | Handled by the `pmtiles` Rust crate — not re-derived here |
| `tauri::ipc::Response::new(Vec<u8>)` returns raw bytes; no JSON-array encoding | docs.rs `tauri::ipc::Response` | The hot path (tile bytes) stays binary; DTOs stay JSON |
| MapLibre custom-protocol handler returning falsy `data` for an arrayBuffer request → framework substitutes `new ArrayBuffer(0)`; a thrown error is a tile error | `maplibre-gl-js/src/util/ajax.ts` L264–269 | "Missing tile" = zero-length payload; "failure" = rejection. The two are *not* interchangeable |
| `pmtiles` crate: sync `PmTilesReader::new_with_path`, `get_tile() -> Option<Bytes>`, `get_tile_decompressed()`, `get_header()`, `get_metadata()`; fuzz-tested against malformed archives; **docs: on Windows no other process can open the file for writing while the reader holds it open** | docs.rs `pmtiles` 0.28.1 | Reader is the trust boundary; the Windows handle note *drives* the swap design (§2.4) |
| GDAL S-57: `SPLIT_MULTIPOINT=ON` + `ADD_SOUNDG_DEPTH=ON` gives one point per sounding with a `DEPTH` attribute; updates `.001…` applied on read (`UPDATES=APPLY`) | GDAL S-57 driver docs | Soundings survive as data instead of a multipoint blob; base+update cells read as one |
| tippecanoe writes `.pmtiles` directly (`-o chart.pmtiles`); `-pC` disables tile gzip | tippecanoe README | One tool produces the archive; no separate `pmtiles convert` needed |
| Existing conventions: pure module + `*_api.rs` IPC surface (`units.rs`/`units_api.rs`), DTOs mirrored snake_case in `src/types.ts`, `safeInvoke`/`safeInvokeDetailed`/`safeListen`, `AppState` in `lib.rs`, Rules 1/2/6/8/11/12 | `src-tauri/src/`, `src/ipc.ts`, `src/types.ts` | The new code slots into the template's existing shapes; nothing new in `capabilities/default.json` |

---

## 1. S-57 → `.pmtiles` pipeline (build-time only, never shipped)

**Rule 1/6 boundary:** GDAL, tippecanoe and the `pmtiles` CLI are *developer-machine tools*. None becomes a runtime dependency; the packaged app only reads the resulting archive in Rust.

### 1.1 Source data
- 1–2 **NOAA ENC** cells (US public domain) around one harbour/approach — e.g. a `US5xxxxx.000` with its update files, or two adjacent cells to prove seam behaviour.
- Keep licensed ENCs (UKHO ADMIRALTY, other hydrographic offices) **out of git**; record provenance (cell name, edition, update number, issue date read from the `DSID` layer) into the archive metadata via `-n`/`-A`/`-N` or `pmtiles edit --metadata`.
- Pipeline scratch output lives in `tile-sandbox-eval/` (gitignored except a README and the small Rust test fixture).

### 1.2 Tooling (build-time)
- **GDAL ≥ 3.8** with the built-in S-57 driver; `S57_CSV` must point at `s57objectclasses.csv` + `s57attributes.csv` (osgeo4w/conda-forge ship them).
- **tippecanoe** (writes `.pmtiles` natively). If a native Windows build is awkward, run it in WSL2 or `docker run felt/tippecanoe` — it is a build step, so Rule 6 is untouched.
- **`pmtiles` CLI** (native Windows binary available) for `show`, `verify`, `tile`, `edit`.

### 1.3 The conversion, step by step

```bash
# 1. Inspect the cell first — edition/update/date, layer list, CRS, SCAMIN presence
ogrinfo -ro -so ENC_CELL.000 DSID
ogrinfo -ro -so ENC_CELL.000

# 2. S-57 → GeoPackage, one time, with the two sounding options that matter
#    (updates .001/.002 are applied on read by default, UPDATES=APPLY)
ogr2ogr -f GPKG work/enc.gpkg ENC_CELL.000 \
  -oo SPLIT_MULTIPOINT=ON -oo ADD_SOUNDG_DEPTH=ON

# 3. Per-layer GeoJSONSeq with a deliberate attribute whitelist (tile size lives or dies here)
ogr2ogr -f GeoJSONSeq work/depare.geojsonl work/enc.gpkg DEPARE -select DRVAL1,DRVAL2,SCAMIN,OBJNAM
ogr2ogr -f GeoJSONSeq work/depcnt.geojsonl work/enc.gpkg DEPCNT -select VALDCO,SCAMIN
ogr2ogr -f GeoJSONSeq work/soundg.geojsonl work/enc.gpkg SOUNDG -select DEPTH,SCAMIN
ogr2ogr -f GeoJSONSeq work/lights.geojsonl work/enc.gpkg LIGHTS -select LITCHR,SIGGRP,COLOUR,VALNMR,SCAMIN
ogr2ogr -f GeoJSONSeq work/boylat.geojsonl work/enc.gpkg BOYLAT -select BOYSHP,COLOUR,SCAMIN
ogr2ogr -f GeoJSONSeq work/boycar.geojsonl work/enc.gpkg BOYCAR -select BOYSHP,COLOUR,SCAMIN
ogr2ogr -f GeoJSONSeq work/tssbnd.geojsonl work/enc.gpkg TSSBND -select SCAMIN
ogr2ogr -f GeoJSONSeq work/tsslt.geojsonl  work/enc.gpkg TSSLPT -select SCAMIN
ogr2ogr -f GeoJSONSeq work/obstrn.geojsonl work/enc.gpkg OBSTRN -select VALSOU,SCAMIN
ogr2ogr -f GeoJSONSeq work/wreck.geojsonl  work/enc.gpkg WRECKS -select VALSOU,SCAMIN

# 4. One tippecanoe run produces chart.pmtiles directly
tippecanoe -o tile-sandbox-eval/chart.pmtiles -f \
  -n "RoutePro sample ENC" -A "Sample data: NOAA ENC (public domain)" \
  -Z6 -z14 --drop-densest-as-needed --extend-zooms-if-still-dropping \
  -L depare:work/depare.geojsonl -L depcnt:work/depcnt.geojsonl \
  -L soundg:work/soundg.geojsonl -L lights:work/lights.geojsonl \
  -L boylat:work/boylat.geojsonl -L boycar:work/boycar.geojsonl \
  -L tssbnd:work/tssbnd.geojsonl -L tsslt:work/tsslt.geojsonl \
  -L obstrn:work/obstrn.geojsonl -L wreck:work/wreck.geojsonl
```

Decisions baked into that command:

- **Layer set is deliberate and small.** S-57 cells expose 100+ OBJL layers; the sandbox keeps the ones the gate tests (depth areas, contours, soundings, navaids, TSS, hazards) and names the exclusion of `M_*` meta layers, primitives (`RETURN_PRIMITIVES` stays OFF) and everything else. Clutter = a style problem, not a "tile everything" problem.
- **`SPLIT_MULTIPOINT=ON` + `ADD_SOUNDG_DEPTH=ON`** — otherwise soundings arrive as one MultiPoint per record and the depth lives only in a Z coordinate that tippecanoe will not carry into attributes. This is the single most common way an ENC pipeline renders "no soundings".
- **Compression: gzip both levels, keep defaults.** The archive header declares internal compression (`0x02`) and tile compression (`0x02`); the Rust reader decompresses tiles before handing them to MapLibre (mapLibre's `addProtocol` contract wants uncompressed MVT bytes). `-pC` (`--no-tile-compression`) is the fallback if we ever want zero decompression on the tile path — the reader honours the header either way.
- **MLT: not adopted now.** PMTiles v3 now defines tile type `0x06` (MLT) and MapLibre has an `encoding: "mlt"` source option, but tippecanoe does not emit MLT and the toolchain is young. MVT (`0x01`) is the baseline; MLT is a header-driven extension later, not a rewrite.
- **SCAMIN preserved** as an attribute. The sandbox keeps zoom handling at the layer level (`minzoom` per style layer) and treats per-feature SCAMIN filtering as a follow-up to validate visually (a zoom-expression filter over a build-time derived `minzoom` attribute).
- The whole sequence is committed as `scripts/chart-pipeline/` (a `.sh`/`.md` runbook plus a `check-tools` guard that fails with install hints if a binary is missing) so a chart refresh is a re-run, not folklore.

### 1.4 Inspect / validate the archive

```bash
pmtiles show tile-sandbox-eval/chart.pmtiles              # header + metadata + vector_layers
pmtiles show ... --header-json  > eval/header.json        # machine-checkable: tile_type=1, tile_compression=2, min/maxzoom, bounds
pmtiles show ... --metadata     > eval/metadata.json      # vector_layers: depare, depcnt, soundg, ...
pmtiles verify tile-sandbox-eval/chart.pmtiles            # ordering + header consistency
pmtiles tile chart.pmtiles 12 1234 2345 | gunzip | tippecanoe-decode ...   # eyeball one tile's layers/attributes
```

Gate assertions to record in `tile-sandbox-eval/README.md`:
1. `verify` exits 0.
2. Header: `tile_type == 1`, `tile_compression == 2`, `internal_compression == 2`, `min_zoom ≤ 6`, `max_zoom == 14`, bounds inside the source cell.
3. `vector_layers` contains every expected layer; `soundg` fields include `DEPTH`; `depare` includes `DRVAL1`/`DRVAL2`.
4. A sample z12 tile decodes to non-zero features in `depare`, `depcnt`, `soundg`.
5. File size recorded (expect single-digit MB per harbour cell with the whitelist above; a 50 MB archive for two cells means the whitelist slipped).

---

## 2. Rust tile reader, headers, atomic swap

### 2.1 Module map (follows the template's `units.rs` / `units_api.rs` pattern)

| File | Responsibility | Knows about Tauri? |
| --- | --- | --- |
| `src-tauri/src/chart.rs` | **Pure archive access.** Wraps the `pmtiles` crate: `ChartArchive::open(path)`, header snapshot, metadata → `ChartMetadata`, `tile(z,x,y) -> Result<TileOutcome, String>`. No IPC, no state, no events. Unit-tested against a fixture archive. | no |
| `src-tauri/src/chart_store.rs` | **Installation + swap + handle lifetime.** Versioned files under `<app_local_data>/charts/`, `active.json` pointer, `ChartStore` (`RwLock<Option<Arc<ChartArchive>>>`), `install_from_path`, `current`, startup sweep of leftovers. Every branch logs (Rule 8). | no (plain Rust + `log`) |
| `src-tauri/src/chart_api.rs` | **The IPC surface.** DTO structs (serde), four commands, `spawn_blocking` for I/O, `chart:changed` emission. | yes |
| `src-tauri/src/lib.rs` | `mod chart; mod chart_store; mod chart_api;`, `app.manage(ChartStore::…)`, `generate_handler![…]` entries | — |

Front end mirrors the same layering:

| File | Responsibility |
| --- | --- |
| `src/chart.ts` | Guarded door (like `src/units.ts`): `loadChartStatus()`, `readChartTile(z,x,y) → ArrayBuffer \| null`, `subscribeChart()` via `safeListen`. Nothing else imports the commands. |
| `src/chartStyle.ts` | Builds the MapLibre style object from `ChartArchiveInfo` + tokens read from `theme.css` via `getComputedStyle`. No JSX, no map. |
| `src/components/ChartView.tsx` | MapLibre mount/unmount, protocol registration, popup on click. Thin. |

### 2.2 Dependency choice: official `pmtiles` crate, not hand-rolled

```toml
pmtiles = { version = "0.28", default-features = false }   # sync PmTilesReader, local file, gzip; no tokio/moka/s3 features
```

Rationale (Rule 12 rung 4): the riskiest code in this sandbox is the v3 varint directory decode + Hilbert tile-ID mapping + per-directory decompression, and that is exactly the code the crate already ships and fuzz-tests against malformed archives ("invalid data returns an error instead of crashing"). Hand-rolling it buys fewer dependencies and buys a class of silent map bugs. `default-features = false` avoids pulling the async/HTTP/S3 backends. Added as a recorded decision alongside `maplibre-gl`.

The crate's one documented Windows behaviour — *the reader holds the file open and blocks writers* — is not a problem; it is the constraint that shapes §2.4.

### 2.3 DTOs and command surface

```rust
// src-tauri/src/chart_api.rs — mirrors in src/types.ts, snake_case field for field

#[derive(Serialize)]
pub struct ChartLayerInfo {            // one entry of metadata.vector_layers
    pub id: String,
    pub description: String,
    pub min_zoom: u8,
    pub max_zoom: u8,
    pub fields: Vec<String>,           // attribute names the style may reference
}

#[derive(Serialize)]
pub struct ChartArchiveInfo {
    pub archive_id: String,            // content/name identity of the installed archive
    pub name: String,
    pub attribution: String,
    pub version: String,
    pub min_zoom: u8,
    pub max_zoom: u8,
    pub bounds: [f64; 4],              // [min_lon, min_lat, max_lon, max_lat] from the header
    pub center: [f64; 3],              // lon, lat, zoom from the header
    pub tile_type: String,             // "mvt" — from header byte 99, checked on open
    pub archive_tile_compression: String, // "gzip" | "none" — what the file stores
    pub content_type: String,          // "application/vnd.mapbox-vector-tile"
    pub content_encoding: String,      // "identity" — what Rust delivers after decompression
    pub vector_layers: Vec<ChartLayerInfo>,
    pub size_bytes: u64,
    pub activated_epoch_secs: i64,     // Rule 3
}

#[derive(Serialize)]
pub struct ChartStatus {
    pub archive: Option<ChartArchiveInfo>, // None + failure=None → "no chart archive installed" (honest)
    pub failure: Option<String>,           // Some(reason) → the installed archive failed to open/validate
}
```

**Commands**

| Command | Signature | Notes |
| --- | --- | --- |
| `get_chart_status` | `async fn(state) -> ChartStatus` | Opens/validates lazily if nothing is cached; never throws — the *status carries the reason* so the view can show "no archive installed" vs "archive refused: …" (Rule 8) |
| `read_chart_tile` | `async fn(state, z: u8, x: u32, y: u32) -> Result<tauri::ipc::Response, String>` | Validates `z ≤ 24`, `x < 2^z`, `y < 2^z`; snapshots `Arc<ChartArchive>`; does the read + decompress on `tauri::async_runtime::spawn_blocking`; returns raw bytes |
| `activate_chart_archive` | `async fn(app, state, path: String) -> Result<ChartArchiveInfo, String>` | `path` comes from the existing `file_ops::pick_file` (reused, not duplicated). Validate → copy → rename → pointer → swap → emit `chart:changed` |
| `get_chart_status` / event | `chart:changed` payload = `ChartStatus` | The view re-reads status and rebuilds the style/source when the archive swaps |

Accepting an **absolute path from `pick_file`** reuses `file_ops::absolute_path`'s validation; the tile commands never accept a path at all — the webview cannot name a file to read (Rules 1/11).

### 2.4 Headers, encoding and empty/missing tiles — stated explicitly

There is no HTTP socket in this app (Rule 9: no auxiliary listener), so "Content-Type / Content-Encoding" is expressed as a contract rather than wire headers:

| Concern | Where it lives | Value / rule |
| --- | --- | --- |
| Media type | `ChartArchiveInfo.content_type` | `application/vnd.mapbox-vector-tile` — derived from `tile_type == 0x01` (checked on open), not hardcoded beside it |
| Encoding delivered to MapLibre | `ChartArchiveInfo.content_encoding` | `identity` — Rust calls `get_tile_decompressed`, because MapLibre's `addProtocol` expects an **uncompressed** PBF `ArrayBuffer` |
| On-disk encoding | `archive_tile_compression` (`gzip`/`none` from header byte 98) | Reported for diagnostics; brotli/zstd archives are **refused with a reason** at open time until a decompressor feature is added |
| Cache identity | `archive_id` | Tiles are immutable within one archive; a swap changes `archive_id`, which is the equivalent of a new ETag. No `Cache-Control` machinery needed offline |
| Empty tile (valid archive, no entry for z/x/y) | `get_tile` → `Ok(None)` → **zero-length `Response`** | Not an error; the JS handler returns `{ data: new ArrayBuffer(0) }`, MapLibre renders an empty tile silently (verified behaviour in `ajax.ts`) |
| Failure (no archive / corrupt header / directory read error / unsupported compression) | `Err(reason)` | JS handler **throws** so MapLibre raises a tile error, the view shows the amber banner, and `logError` records the reason — a real failure never masquerades as an empty ocean |

### 2.5 Atomic swap without corrupting reads or leaking handles

Directory layout under `<app_local_data_dir>/charts/`:

```
charts/
  <archive-id>.pmtiles        # versioned, immutable once written
  active.json                 # {"archive_id": "...", "activated_epoch_secs": 1797...}
  *.part                      # in-progress copy / pointer write; swept at startup
  *.obsolete                  # old archive a reader still held; swept at startup
```

`activate_chart_archive(path)` sequence, each step with its failure branch:

1. **Validate the candidate before touching anything.** `ChartArchive::open(path)` → magic `PMTiles`, version 3, `tile_type == 0x01`, compression supported, `min_zoom ≤ max_zoom`, bounds inside lon/lat ranges, metadata JSON parses with a non-empty `vector_layers`, and one sample tile at the archive centre reads and decompresses. Refusal names the check that failed; the currently active archive is untouched.
2. **Copy into the chart directory as `<archive-id>.pmtiles.part`** (same volume → rename is atomic), `sync_all()` the file, then `rename` to `<archive-id>.pmtiles`. The destination name is *new*, so it never collides with the file the running reader has open. On copy failure: delete `.part`, report reason.
3. **Write `active.json.part` → rename over `active.json`.** Readers never hold `active.json` open, so this rename is unambiguous on every platform.
4. **Swap the in-memory snapshot:** `store.current = Some(Arc::new(archive))` under a short `RwLock` write; drop the old `Arc` outside the lock. Emit `chart:changed`.
5. **Retire the old archive when unreachable.** Try `remove_file(old)`. On Windows a still-in-flight tile read holds the old handle, so removal legitimately fails → rename it to `<old>.obsolete` (or just leave it) and record the fact; the **startup sweep** deletes anything not referenced by `active.json` plus any `*.part`. Never a hard failure of the activation.

Why reads cannot be corrupted and handles cannot leak:

- Each tile request takes an `Arc<ChartArchive>` snapshot (`&self` reads, positional I/O inside the crate — no shared seek cursor) and releases the `RwLock` **before** doing I/O. A swap between snapshot and read means the request completes against the old, still-valid inode; the next request gets the new archive.
- The file handle lives inside `ChartArchive`; it closes when the last `Arc` drops. No registry of open handles to leak, no `mem::forget`, no global file cache.
- On boot: read `active.json` → open that file → status. Missing pointer = "not installed". Pointer pointing at a missing/invalid file = `failure: Some(reason)`, **not** a silent empty state (Rule 8).
- The pointer file is deliberately the minimum: when RoutePro grows a real chart library this becomes a `chart_archives` table in SQLite via a new migration (`V004__chart_archives.sql`, Rule 11) — the sandbox does not invent that schema yet.

### 2.6 What changes in the template's own files
- `src-tauri/Cargo.toml`: `pmtiles` dependency + comment block in the existing style (why it exists, what it replaces).
- `src-tauri/src/lib.rs`: three `mod` lines, `app.manage(ChartStore::…)` in `setup`, four `generate_handler!` entries.
- `src-tauri/capabilities/default.json`: **unchanged** (commands are not capability-gated; no new plugin).
- `src/types.ts`: the DTO mirrors (`ChartArchiveInfo`, `ChartLayerInfo`, `ChartStatus`).

---

## 3. Offline MapLibre view

### 3.1 Dependency and placement
- Add `maplibre-gl` (pin current 5.x, exact version in `package.json`), import `maplibre-gl/dist/maplibre-gl.css` once. **No** built-in MapLibre controls (Navigation/Zoom/Attribution) — their styling is MapLibre's own palette; any zoom buttons are Watermelon `Button`s driving `map.zoomIn()`/`zoomOut()`. Recorded decision.
- `ChartView.tsx` mounts the canvas into a container styled with App.css layout classes. No inline styles (Rule 7). Map cell geometry is the only thing not from the token sheet — colours are (§3.3).

### 3.2 Zero-network wiring

```ts
// src/chart.ts (guarded door; the only module importing ipc)
import { safeInvokeDetailed, safeListen, type DetailedInvoke } from "./ipc";
import { logError } from "./logging";

export async function readChartTile(z: number, x: number, y: number): Promise<ArrayBuffer | null> {
  const { value, failure } = await safeInvokeDetailed<ArrayBuffer | null>(
    "read_chart_tile", { z, x, y }, null,
  );
  if (failure) throw new Error(failure);   // surfaces as a MapLibre tile error, not an empty tile
  return value;
}
```

```ts
// src/components/ChartView.tsx (sketch)
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { readChartTile } from "../chart";
import { buildChartStyle } from "../chartStyle";

maplibregl.addProtocol("routepro-tile", async (params) => {
  const m = /^routepro-tile:\/\/chart\/(\d+)\/(\d+)\/(\d+)$/.exec(params.url);
  if (!m) throw new Error(`unexpected tile URL: ${params.url}`);
  const data = await readChartTile(Number(m[1]), Number(m[2]), Number(m[3]));
  return { data: data ?? new ArrayBuffer(0) };   // null/zero-length ⇒ empty tile, per maplibre ajax.ts
});

// style object built inline — no style URL, no TileJSON, no sprite
const style = buildChartStyle(info);   // sources.chart = { type:"vector", tiles:["routepro-tile://chart/{z}/{x}/{y}"], minzoom, maxzoom, bounds }
const map = new maplibregl.Map({
  container, style,
  bounds: /* from header */, maxZoom: info.max_zoom + 2, attributionControl: false,
  transformRequest: (url) => {
    if (/^https?:/i.test(url)) throw new Error(`network request blocked in offline chart view: ${url}`);
    return { url };
  },
});
```

Details that matter here:

- **Inline style, no `url:`.** A style URL or TileJSON fetch is a network/asset dependency we do not need; everything comes from `get_chart_status()`.
- **`tiles` template + custom protocol.** MapLibre substitutes `{z}/{x}/{y}` and dispatches to the `routepro-tile` handler; parsing of PMTiles, Hilbert IDs and byte ranges stays entirely in Rust. No `pmtiles` JS library, no `fetch`, no Range headers in the webview.
- **`minzoom`/`maxzoom`/`bounds` from the header.** `maxzoom` = archive max zoom means MapLibre **overzooms** client-side above z14 instead of requesting z15+, which the archive cannot answer; `bounds` keeps out-of-coverage tile requests from even being issued.
- **`transformRequest` is a tripwire**, the enforced boundary is CSP (§3.4): any `http(s)` URL is a logged error.
- **StrictMode**: `main.tsx` wraps the app in `React.StrictMode`, so the effect runs mount→cleanup→mount in dev. Cleanup must call `map.remove()` and unregister handlers; protocol registration is module-level and idempotent (register once, reference-counted by module load).
- Offline preview (no Tauri bridge): `readChartTile` returns `null` → empty tiles + the app's existing amber "offline preview" banner; `get_chart_status` fallback is `{ archive: null, failure: null }` → the panel states "No chart archive installed", which is true for a bridge-less host too.

### 3.3 Style from tokens (dark *and* light)

MapLibre's style spec takes literal colours, but Rule 7 forbids raw literals outside `theme.css`. Resolution: `chartStyle.ts` reads the theme tokens once per style build with `getComputedStyle(document.documentElement).getPropertyValue("--accent")` etc., and rebuilds the style on theme change (the app already has an `applyTheme` path and a `settings:changed` broadcast).

| Style layer | Source layer | Paint (token) |
| --- | --- | --- |
| background | — | `--surface-canvas` |
| `chart-depare` | `depare` | fill, stepped on `DRVAL1` (shallow → `--danger` tint, mid → `--warning` tint, deeper → `--accent` tint), low opacity |
| `chart-depcnt` | `depcnt` | line, `--accent-bright`, width by zoom |
| `chart-soundg` | `soundg` | circle + `text-field: ["to-string", ["get", "DEPTH"]]`, `--text` |
| `chart-navaids` | `lights`, `boylat`, `boycar` | circle, `--warning` / `--accent-bright`; label from `SIGGRP`/`BOYSHP` |
| `chart-tss` | `tssbnd`, `tsslt` | line, dashed, `--border-strong` |
| `chart-hazards` | `obstrn`, `wreck` | circle/line, `--danger` |

Layer ordering is the array order (bottom → top). A click handler (`map.on("click", …)` → `queryRenderedFeatures`) shows a small popup/card with the feature's attributes (`DEPTH`, `VALDCO`, `OBJL`, `SCAMIN`) — this is the concrete "soundings and navaids render as *data*" proof.

### 3.4 Glyphs (labels) with zero network
Text labels need glyph PBFs. Proposal: **one local font, Rust-served**:

- Generate a single `0-255.pbf` (ASCII digits + Latin — all the soundings and abbreviations need) from **Noto Sans Regular** (OFL; licence file committed beside it) with `fontnik` — a build-time step recorded in `scripts/chart-pipeline/`.
- Commit it as `src-tauri/assets/glyphs/NotoSans-Regular-0-255.pbf`, embed with `include_bytes!`, and serve via a second custom protocol `routepro-glyph://` handled by a command (or the same `addProtocol` with a URL that hits `get_chart_glyphs(fontstack, range)`). Rust allowlists the single fontstack and validates `^\d+-\d+$` against the embedded file — no filesystem path, no `public/` asset, works identically in dev and packaged builds.
- **No sprites / no icon images**: symbols are circles + text. If labels prove troublesome in the sandbox gate, the fallback is circles + popup only (labels are then a recorded gap, not a silent one).

### 3.5 Enforcing zero network at the platform level
`tauri.conf.json` currently has `app.security.csp: null`. Set a production `csp` and a separate `devCsp` (Tauri 2 supports both):

- `csp`: `default-src 'self'`; `connect-src ipc: http://ipc.localhost`; `img-src 'self' asset: http://asset.localhost data: blob:`; `worker-src 'self' blob:`; `style-src 'self' 'unsafe-inline'` (MapLibre injects style attributes for its canvas/containers — verify minimal allowance). No `http:`/`https:` in any directive.
- `devCsp`: same plus the dev server origin + `ws:` for HMR (derived from the existing allocated port so it never hardcodes 1420 — Rule 9).
- This is what turns "zero live network dependencies" from a promise into a boundary that fails loudly, and it catches a stray remote glyph/sprite URL at first paint.

---

## 4. Top risks and the verification that has to happen before leaving the sandbox

| # | Failure mode | Why it bites in *this* setup | Test to run before sign-off |
| --- | --- | --- | --- |
| 1 | **Swap vs open handles on Windows** — reader holds the archive open; a naive "copy over `active.pmtiles` in place" either fails or corrupts in-flight reads | `pmtiles` crate docs explicitly say the reader blocks writers; stdio rename-over-open-file semantics differ between platforms | Pan continuously at z14 while `activate_chart_archive` installs a second archive: zero tile errors, `chart:changed` fires, map redraws from the new archive; old file is gone after the read storm (or after restart); kill the process mid-copy → next launch sweeps `.part` and still opens the previous archive; no handle growth across 10 swaps (Task Manager / `handle.exe`) |
| 2 | **Encoding/type mismatch** — a gzip tile handed to MapLibre as raw PBF (or vice versa), wrong tile type, z/x/y outside archive range → blank map or "Unimplemented type 3" errors | MVT vs MLT, `tile_compression` in header vs reality, overzoom past `maxzoom` | `cargo test --lib`: open fixture, assert header fields, assert `get_tile_decompressed` returns bytes that start with MVT protobuf (not `1f 8b`), assert a missing coordinate returns `None`; in-app, request a tile at `max_zoom+1` and confirm MapLibre overzooms (never calls Rust); feed an archive with `tile_compression = 0x04` and confirm the refusal reason in status + log |
| 3 | **S-57 semantic loss** — soundings missing or non-numeric, depth areas empty, SCAMIN clutter, seam duplicates between the two cells, mixed vertical datum | S-57 is not "GeoJSON with a depth column"; `SPLIT_MULTIPOINT`/`ADD_SOUNDG_DEPTH` are off by default in GDAL; soundings are in the cell's sounding datum (SDAT/VDAT), not a common datum | Decode one z12/z14 tile with `tippecanoe-decode` and record: feature counts per layer, `DEPTH` is a number, `DRVAL1` present on depare; spot-check 5 soundings against `ogrinfo`/a reference viewer; zoom 6→16 and record where each layer appears; record DSID edition/update + SDAT/VDAT in the sandbox README and the "visualisation aid, not for navigation" banner |
| 4 | **Silent empty map** — missing archive, refused archive, corrupt file, or an IPC failure all render the same "just ocean" | `safeInvoke`-style fallbacks and MapLibre's empty-tile convention both fail quiet by design | Fresh profile → panel says "No chart archive installed"; corrupt header → status `failure` with reason + amber banner + `logError`; `rename` the archive away mid-render → tile errors surface as banner + log, not blank; assert the log file (Help → open log folder) contains the activation and refusal lines |
| 5 | **UI-thread stalls / tile bloat** — tile I/O or decompression on the IPC thread, directory re-read per tile with no cache, `Vec<u8>` as JSON, or 500 KB+ tiles from attribute explosion | The webview main thread is the render thread; MapLibre requests dozens of tiles per pan; `pmtiles` directory lookup without a cache is an extra read per tile | Measure: median `read_chart_tile` latency at z14 (target single-digit ms) with `HashMapCache`; confirm `spawn_blocking` in `read_chart_tile`; confirm tile bytes cross IPC as raw bytes (not an array of numbers); `pmtiles show` size/dedup check and a tile-size sample ≤ 500 KB; pan fast at z14 and watch for dropped frames |

**Static gates each step must leave green:** `cargo check`, `cargo test --lib` (new tests: header parse, tile lookup/missing, decompression/refusal, swap+sweep on a temp dir), `npx tsc --noEmit`, `npm run build`, `npm run check:tokens` (theme untouched), then `npm run tauri:dev` for behaviour (Rule 6 — no external browser anywhere). Memory-bank entries at the end: `progress.md` (gate results), `decisionLog.md` (`maplibre-gl` + `pmtiles` crate, gzip baseline, versioned-archive swap, glyph delivery), `mistakes.md` if any of the five risks fires.

---

## 5. Proposed implementation order (when you switch to Act mode)

1. **Pipeline + archive** — `scripts/chart-pipeline/` runbook, convert the two sample cells, record `pmtiles show/verify` evidence in `tile-sandbox-eval/README.md`. (Blocking: nothing renders until a valid archive exists.)
2. **Rust reader core + tests** — `chart.rs` over the `pmtiles` crate; fixture archive for `cargo test --lib` (synthetic tiny archive generated in-test or a small public-domain-derived fixture — no licensed ENC in git).
3. **Store + commands + DTOs** — `chart_store.rs`, `chart_api.rs`, `lib.rs` wiring, `src/types.ts`, `src/chart.ts`.
4. **Minimal MapLibre view** — `chartStyle.ts`, `ChartView.tsx`, `routepro-tile` protocol, token-driven style, theme remap; verify layers visually in `npm run tauri:dev`.
5. **Glyphs + labels, CSP, swap torture test, memory-bank record.**

**Deliberately skipped (named, not silently dropped):** MLT, zstd/brotli, an HTTP/loopback tile server (not needed; Rule 9 stays dormant), multi-archive merging/stitching, SQLite registry migration, per-feature SCAMIN zoom filtering, WRT/weather interfaces (the sandbox exposes only `ChartArchiveInfo` + tile bytes, so downstream can depend on it later without a redesign).

---

**What was not checked:** the S-57 conversion commands are grounded in the GDAL/tippecanoe docs, not yet executed on this machine — GDAL/tippecanoe are not installed here and no sample ENC is present, so the exact layer/attribute whitelist is a starting point to confirm against the first `ogrinfo`; the `zoom`-expression filter for SCAMIN and the MapLibre CSP directive set are flagged for confirmation during step 4. **Main risk:** the swap design assumes the `pmtiles` crate's reader keeps its handle open for its lifetime (documented) — if you later swap to the memory-mapped backend, revisit §2.5, because mmap changes the Windows handle story. Toggle to **Act mode** and I'll start with step 1.
