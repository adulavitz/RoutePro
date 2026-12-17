I have everything verified. Here is the proposal.

---

# RoutePro Tile Manager Sandbox — Architecture Proposal

## 0. Verified baseline (what I checked, and what it changed)

A prior artifact exists at `tile-sandbox-eval/01-proposal.md` (untracked). I did not restate it — I re-verified every load-bearing claim against primary sources and this machine. **Five things change.**

| Fact | Verified source | Consequence |
| --- | --- | --- |
| **GDAL has a write-capable PMTiles vector driver**, `versionadded:: 3.8`, `supports_create`, `-dsco MINZOOM/MAXZOOM`, `-lco MINZOOM/MAXZOOM/NAME/DESCRIPTION`, plus a direct translation mode `ogr2ogr out.pmtiles in.mbtiles` | [GDAL PMTiles driver](https://gdal.org/en/stable/drivers/vector/pmtiles.html) (driver capabilities + creation options, read from the RST source) | **tippecanoe is unnecessary.** This machine has no `tippecanoe`, **no WSL** (`wsl -l -v` → "not installed"), no `docker` — the prior plan's "run it in WSL2 or Docker" fallback is unavailable here. `winget` has `GISInternals.GDAL 3.12.1` → a **native-Windows, GDAL-only pipeline** |
| `pmtiles` crate **0.28.1**; `default = ["file-async-tokio","iter"]` (pulls **tokio**+rustix); `brotli`/`zstd` are **optional features**; **gzip is not a feature** → always available; sync `PmTilesReader` + `HashMapCache`/`NoCache` need "nothing beyond the core dependencies" | crates.io feature map for 0.28.1 + [docs.rs](https://docs.rs/pmtiles/latest/pmtiles/) | `default-features = false` gives a sync reader with gzip decompression and **zero tokio**. Proven, not assumed |
| Tile types: `0x01` MVT, **`0x06` MapLibre Vector Tile**; compression `0x01` none, `0x02` gzip, `0x03` brotli, `0x04` zstd; 127-byte header | [PMTiles v3 spec](https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md) | MVT is the baseline. MLT is a **header-driven extension**: `tile_type` in the DTO drives the MapLibre source's `encoding` option. A `0x06` archive handed to an MVT source mis-parses silently → the reader must **refuse** it with a reason |
| MapLibre **6.22.0** is `latest` (`latest-5` = 5.24.2); protocol path fires only for non-`http(s)`/`file` URLs containing `://`; `if (!response.data && type === 'arrayBuffer') return {...response, data: new ArrayBuffer(0)}` | `npm view maplibre-gl` + [ajax.ts](https://github.com/maplibre/maplibre-gl-js/blob/main/src/util/ajax.ts) / [addProtocol docs](https://maplibre.org/maplibre-gl-js/docs/API/functions/addProtocol/) | Prior plan said "pin current 5.x" — **stale**. Empty-vs-failure semantics confirmed in current source: **missing tile = zero-length payload; failure = throw** |
| `ADD_SOUNDG_DEPTH=ON` "Should a **DEPTH** attribute be added on SOUNDG features… should only be enabled with SPLIT_MULTIPOINT"; `SPLIT_MULTIPOINT` default **OFF**; `UPDATES` default **APPLY**; driver needs `s57objectclasses.csv`/`s57attributes.csv` via `S57_CSV` | [GDAL S-57 driver](https://gdal.org/en/stable/drivers/vector/s57.html) | Sounding loss is a two-flag problem, both defaulting OFF — the single most likely "no soundings" failure |
| `tauri::ipc::Response::new(Vec<u8>)` returns array buffers "in an optimized way" (no JSON encoding) | [Tauri: Calling Rust](https://v2.tauri.app/develop/calling-rust/#returning-array-buffers) | Tile bytes cross the bridge binary; DTOs stay JSON |
| Repo seams exist: `AppState` (`lib.rs:39`), `generate_handler!` (`lib.rs:272`), `safeInvoke`/`safeInvokeDetailed`/`safeListen`/`safeDragDrop` (`src/ipc.ts`), **`pick_file`** (`file_ops.rs:442`) / **`pickFile`** + `FilePickResult` (`fileOps.ts:209`), `get_current_epoch_secs` (`settings.rs:19`), `capabilities/default.json` = `core:default`,`opener:default`,`log:default` | read directly | Reuse all of it (Rule 12 rung 2). Commands are not capability-gated → **`capabilities/default.json` unchanged** |

**One architectural correction:** the prior plan stores the active-archive pointer in a hand-rolled `active.json` with manual `.part`/rename atomicity. Rule 11 is *already implemented* here (`db.rs`, migration runner, `MIGRATIONS`, `cargo test --lib`), and `persistence-and-data.md` §6 documents the exact row-plus-file compensable-write shape. An archive registry is relational (id, filename, size, edition, activated epoch, active flag) — so it belongs in **`V004__chart_archives.sql`**, which also gives a transactional pointer swap for free instead of hand-rolled file atomicity. V001–V003 untouched.

---

## 1. S-57 → `.pmtiles` (build-time only, never shipped)

**Boundary:** GDAL and the `pmtiles` CLI are developer-machine tools. Nothing becomes a runtime dependency; the packaged binary only reads the archive in Rust. Rule 6 untouched (no browser, no runtime network).

### 1.1 Toolchain install (one-time, native Windows)
```powershell
winget install --id GISInternals.GDAL        # 3.12.1 → ogr2ogr/ogrinfo with S-57 + PMTiles drivers
ogr2ogr --version                            # expect GDAL 3.12.x
ogrinfo --format PMTiles                     # must report "Create" support
ogrinfo --format S57                         # confirms s57objectclasses.csv/s57attributes.csv resolve
```
`pmtiles` CLI (Go, native Windows release binary from `protomaps/PMTiles`) is **secondary** — used for `show`/`verify`/`extract`. The gate does not depend on it: GDAL's PMTiles driver also *reads*, so `ogrinfo` alone proves layers and fields.

### 1.2 Sample data
Two **NOAA ENC** cells (US public domain) — one harbour-class cell plus an adjacent approach cell to prove seam behaviour, each as `.000` with its `.001/.002` updates. Provenance (`DSID` edition/update/issue date, `M_SDAT`/`M_VDAT` datum, `M_CSCL` compilation scale) is read at step 1 and written into archive metadata. Licensed ENCs (UKHO ADMIRALTY etc.) stay **out of git**; only a tiny derived fixture is committed (§1.5). Exact NOAA download URL is confirmed at step 1 — I did not fetch it.

### 1.3 The conversion
```powershell
# 1. Inspect before converting — layers present, DSID provenance, whether SCAMIN exists
ogrinfo -ro -so US5NYCD1.000 DSID
ogrinfo -ro    US5NYCD1.000            # layer list; note which of the whitelist actually exist
ogrinfo -ro -so US5NYCD1.000 SOUNDG    # feature count, geometry type (3D point?)

# 2. S-57 → GPKG once. Both sounding flags are OFF by default — this line is the whole game.
#    UPDATES defaults to APPLY, so .001/.002 are incorporated on read.
ogr2ogr -f GPKG work/enc.gpkg US5NYCD1.000 `
  -oo SPLIT_MULTIPOINT=ON -oo ADD_SOUNDG_DEPTH=ON -t_srs EPSG:4326

# 3. Whitelist layers + attributes into a build GPKG (tile size lives or dies here)
ogr2ogr -f GPKG work/build.gpkg work/enc.gpkg depare  -nln depare  -select DRVAL1,DRVAL2,OBJNAM,SCAMIN
ogr2ogr -f GPKG work/build.gpkg work/enc.gpkg depcnt  -nln depcnt  -select VALDCO,SCAMIN          -append
ogr2ogr -f GPKG work/build.gpkg work/enc.gpkg soundg  -nln soundg  -select DEPTH,SCAMIN           -append
ogr2ogr -f GPKG work/build.gpkg work/enc.gpkg lndare  -nln lndare  -select OBJNAM,SCAMIN          -append
ogr2ogr -f GPKG work/build.gpkg work/enc.gpkg lights  -nln lights  -select LITCHR,SIGGRP,CATLIT,VALNMR,COLOUR,SCAMIN -append
ogr2ogr -f GPKG work/build.gpkg work/enc.gpkg buoylat -nln buoylat -select BOYSHP,COLOUR,CATLAM,OBJNAM,SCAMIN          -append
ogr2ogr -f GPKG work/build.gpkg work/enc.gpkg boylat  -nln boylat  -select BOYSHP,COLOUR,CATLAM,OBJNAM,SCAMIN          -append
ogr2ogr -f GPKG work/build.gpkg work/enc.gpkg tssbnd  -nln tssbnd  -select SCAMIN                 -append
ogr2ogr -f GPKG work/build.gpkg work/enc.gpkg tsslpt  -nln tsslpt  -select SCAMIN                 -append
ogr2ogr -f GPKG work/build.gpkg work/enc.gpkg obstrn  -nln obstrn  -select CATOBS,VALSOU,WATLEV,SCAMIN -append
ogr2ogr -f GPKG work/build.gpkg work/enc.gpkg wrecks  -nln wrecks  -select VALSOU,CATWRK,SCAMIN   -append
ogr2ogr -f GPKG work/build.gpkg work/enc.gpkg uwtroc  -nln uwtroc  -select VALSOU,WATLEV,SCAMIN   -append

# 4. One GDAL run writes the archive. Per-layer MINZOOM staggers clutter at BUILD time
#    (the SCAMIN substitute) — no runtime filter needed for the gate.
ogr2ogr -f PMTiles tile-sandbox-eval/chart.pmtiles work/build.gpkg `
  -dsco MINZOOM=9 -dsco MAXZOOM=15 `
  -dsco NAME="RoutePro sample ENC" -dsco DESCRIPTION="NOAA ENC (public domain); visualisation aid, not for navigation" `
  -lco NAME=depare  -lco MINZOOM=9  `
  ... (one -lco NAME/-lco MINZOOM pair per layer: depcnt 11, soundg 13, lights 11, buoylat 11, boylat 11, tss* 10, hazards 11)
```

**Corrections to the layer whitelist** (the prior plan omitted the most numerous navaids and all datum records):
- **Add `BUOYLAT`/`BUOYCAR`/`BUOYSPP`** — it listed only `BOYLAT`/`BOYCAR`, which are *beacons*. Buoys are what actually marks a channel; a navaid test without them proves nothing.
- **Add `UWTROC`** (underwater/exposed rock) alongside `OBSTRN`/`WRECKS` — a hazard family otherwise missing.
- **Add `LNDARE`** (land) — without it the "chart" is depth polygons floating in background-coloured ocean, and depth-area edges lose their context.
- **Read but do not tile `M_SDAT`, `M_VDAT`, `M_CSCL`, `M_COVR`** — the prior plan excluded all `M_*`. Those are exactly the sounding/vertical datum and coverage records that make the "not for navigation" banner and the depth-datum note *measured facts* instead of boilerplate (Rule 8).

**Compression / MLT trade-offs, stated only where they bite:**
- **gzip (default) is the baseline.** GDAL's writer decides `tile_compression`; the Rust reader *follows the header*, so the gate must **not** assert a hardcoded `2` (the prior plan did — it would fail on a `none` archive for no real reason). Assert "header says gzip **or** none, and the reader delivers identity-encoded bytes either way".
- **zstd/brotli: refused, not attempted.** They are optional crate features; enabling them buys ~10–15 % size for a decompressor in the hot path and a second failure mode. Refuse at open with a reason.
- **MLT (`0x06`): not adopted.** GDAL emits MVT; MLT would need separate encoding tooling *and* `encoding:"mlt"` on the MapLibre source. It is a later, header-driven extension — but the reader must refuse `0x06` **now**, because MLT bytes fed to an MVT parser fail as a blank map, not an error.
- **Why not tippecanoe anyway?** It is better at `--drop-densest-as-needed` density management. It is also unavailable here (no WSL/Docker/native build). GDAL's per-layer `MINZOOM` + attribute whitelist achieves the same *gate* outcome; revisit only if a real cell produces 500 KB+ tiles.

### 1.4 Inspect / validate
```powershell
pmtiles show tile-sandbox-eval/chart.pmtiles                 # header + metadata + vector_layers
pmtiles show tile-sandbox-eval/chart.pmtiles --header-json   # tile_type, tile_compression, min/max_zoom, bounds, etag
pmtiles show tile-sandbox-eval/chart.pmtiles --metadata      # vector_layers[].fields → the style's contract
pmtiles verify tile-sandbox-eval/chart.pmtiles               # tile-ID ordering + header consistency, exit 0
ogrinfo -ro tile-sandbox-eval/chart.pmtiles                   # no-CLI fallback: proves layers/fields/bounds
pmtiles tile  tile-sandbox-eval/chart.pmtiles 13 x y > t.pbf.gz
```

**Gate assertions (recorded in `tile-sandbox-eval/README.md`):**
1. `pmtiles verify` exits 0; `ogrinfo` opens the archive.
2. Header: `tile_type == 1`, `tile_compression ∈ {1,2}` (**as read, not pinned**), `min_zoom ≤ 9`, `max_zoom == 15`, bounds inside the source cells' extent.
3. `vector_layers` ⊇ {depare, depcnt, soundg, lndare, lights, buoylat, boylat, tssbnd, tsslpt, obstrn, wrecks, uwtroc}; `soundg.fields` contains **`DEPTH`**; `depare.fields` contains `DRVAL1`/`DRVAL2`; `depcnt.fields` contains `VALDCO`.
4. A sample mid-zoom tile decodes to **non-zero features** in depare, depcnt, soundg — and `DEPTH` values are numeric, spot-checked against 5 `ogrinfo` soundings.
5. Archive size recorded; max sampled tile size ≤ 500 KB (GDAL's own tile-size threshold reduces precision/discards above it). A 50 MB archive for two cells means the whitelist slipped.
6. `DSID` edition/update + `M_SDAT`/`M_VDAT` recorded in the README **and** in archive metadata.

### 1.5 A committable test fixture (no chart data in git)
`cargo test --lib` needs an archive. Two options; take the first:
- **Synthesise in-test** with `pmtiles = { version = "0.28", features = ["write"], default-features = false }` as a **dev-dependency** (`write` adds only `twox-hash`): build a 3-tile archive with opaque payloads, gzip and none variants. This tests header parse, Hilbert lookup, missing tile, decompression and refusal — without needing valid MVT.
- Plus one small real fixture via `pmtiles extract --bbox=… --maxzoom=…` (a few hundred KB, NOAA-derived → public domain) for the "real MVT decodes" check, marked `#[ignore]` or kept in the runbook.

---

## 2. Rust tile reader, DTOs and atomic swap

### 2.1 Module map (mirrors the template's `units.rs`/`units_api.rs` split)

| File | Responsibility | Knows Tauri? |
| --- | --- | --- |
| `src-tauri/src/chart.rs` | **Pure archive access.** `ChartArchive::open(path)` → validate magic/version/tile_type/compression/bounds, `header()`, `metadata() -> ChartMetadata`, `tile(z,x,y) -> Result<TileOutcome,String>`, `TileOutcome::{Found(Vec<u8>), Missing}`. Always decompresses to identity. Unit-tested against the §1.5 fixture. | no |
| `src-tauri/src/chart_store.rs` | **Install + swap + handle lifetime.** `ChartStore { current: RwLock<Option<Arc<ChartArchive>>> }`, `charts/` dir under `app_local_data_dir()`, validate→stage→rename→DB row, startup sweep of `.part`/`.obsolete`. Every branch logs (Rule 8). | no |
| `src-tauri/src/chart_api.rs` | **IPC surface.** Serde DTOs, three commands, `spawn_blocking`, `chart:changed` emission. | yes |
| `src-tauri/src/chart_db.rs` *(or a section of `chart_store.rs`)* | SQL for `chart_archives` (V004) — insert/activate/read/sweep. SQL in Rust only (Rule 11). | no |
| `src-tauri/migrations/V004__chart_archives.sql` **+ `MIGRATIONS` registry entry** | Two-place change; V001–V003 untouched. | — |

Front end: `src/chart.ts` (guarded door — the only module importing the commands), `src/chartStyle.ts` (style object from `ChartArchiveInfo` + tokens, no JSX), `src/components/ChartView.tsx` (thin MapLibre mount).

### 2.2 Dependency (proven, not assumed)
```toml
# PMTiles v3 archive access (src/chart.rs). The v3 varint directory decode, Hilbert tile-ID mapping
# and per-directory decompression are the riskiest code in the sandbox and exactly what this crate
# fuzz-tests against malformed archives. `default-features = false` drops `file-async-tokio`/`iter`,
# so no tokio enters the graph: the SYNC reader + HashMapCache need only core deps, and gzip is core
# (not a feature). brotli/zstd stay OFF on purpose — such an archive is refused with a reason.
pmtiles = { version = "0.28", default-features = false }
```
`flate2` is **not** added — the crate owns decompression. `maplibre-gl@^6.22.0` is the one npm addition. Both are recorded decisions.

### 2.3 DTOs and commands
```rust
#[derive(Serialize)] pub struct ChartLayerInfo {
    pub id: String, pub description: String,
    pub min_zoom: u8, pub max_zoom: u8, pub fields: Vec<String>,   // the style's contract
}

#[derive(Serialize)] pub struct ChartArchiveInfo {
    pub archive_id: String,              // content identity; a swap changes it (ETag equivalent)
    pub name: String, pub attribution: String, pub version: String,
    pub min_zoom: u8, pub max_zoom: u8,
    pub bounds: [f64; 4], pub center: [f64; 3],       // [min_lon,min_lat,max_lon,max_lat], [lon,lat,zoom]
    pub tile_type: String,                 // "mvt" | "mlt" — from header; drives the source's `encoding`
    pub archive_tile_compression: String,  // "gzip" | "none" — what the FILE stores (diagnostics)
    pub content_type: String,              // "application/vnd.mapbox-vector-tile"
    pub content_encoding: String,          // "identity" — what Rust DELIVERS
    pub sounding_datum: Option<String>, pub vertical_datum: Option<String>,  // from M_SDAT/M_VDAT: honest depth reference
    pub vector_layers: Vec<ChartLayerInfo>,
    pub size_bytes: u64, pub activated_epoch_secs: i64,                       // Rule 3
}

#[derive(Serialize)] pub struct ChartStatus {
    pub archive: Option<ChartArchiveInfo>, // None + failure None → "no archive installed" (true, not an error)
    pub failure: Option<String>,           // Some(reason) → installed archive refused: <why>
}
```
Mirrored snake_case field-for-field in `src/types.ts` with the Rust struct named in the doc comment (Rule 3/11).

| Command | Signature | Notes |
| --- | --- | --- |
| `get_chart_status` | `async fn(state) -> ChartStatus` | Never throws — the **status carries the reason**, so the view separates "no archive installed" from "archive refused: …" (Rule 8) |
| `read_chart_tile` | `async fn(state, z: u8, x: u32, y: u32) -> Result<tauri::ipc::Response, String>` | Validate against `pmtiles::MAX_ZOOM` and `x,y < 2^z`; snapshot `Arc<ChartArchive>`; read + decompress on `tauri::async_runtime::spawn_blocking`; return raw bytes |
| `activate_chart_archive` | `async fn(app, state, path: String) -> Result<ChartArchiveInfo, String>` | `path` comes from the **existing** `pick_file` (filter `pmtiles`) — reused, never duplicated. Tile commands take **no path at all**: the webview cannot name a file to read (Rules 1/11) |
| event `chart:changed` | payload `ChartStatus` | View re-reads status, rebuilds source + style |

### 2.4 Headers, encoding, empty vs failure — the explicit contract
There is no HTTP socket here (Rule 9 stays dormant), so "Content-Type / Content-Encoding" is a **declared contract plus a binary payload**, not wire headers:

| Concern | Where | Rule |
| --- | --- | --- |
| Media type | `ChartArchiveInfo.content_type` | `application/vnd.mapbox-vector-tile`, derived from `tile_type == 0x01` at open — not hardcoded beside it |
| Encoding delivered | `content_encoding` | **`identity`** — Rust calls the decompressed path, because `addProtocol`'s `arrayBuffer` contract wants an **uncompressed PBF**. MapLibre's browser-level `Content-Encoding` handling does not exist on this path |
| On-disk encoding | `archive_tile_compression` | Reported for diagnostics; **brotli/zstd refused at open with a reason** |
| Cache identity | `archive_id` | Tiles are immutable within one archive; a swap changes it |
| **Empty tile** (valid archive, no entry for z/x/y) | `TileOutcome::Missing` → **zero-length `Response`** | JS returns `{ data: undefined }`; MapLibre v6 substitutes `new ArrayBuffer(0)` → renders nothing silently (**verified in `ajax.ts`**) |
| **Failure** (no archive / bad magic / corrupt directory / unsupported compression) | `Err(reason)` | JS handler **throws** → MapLibre raises a tile error → amber banner + `logError`. A real failure never masquerades as open ocean |

**Transport decision (binary):** IPC binary + `addProtocol`. **Not** `register_uri_scheme_protocol`, because: the origin shape is platform-specific (`http://{scheme}.localhost` on Windows vs `{scheme}://localhost` elsewhere), a cross-origin fetch needs CORS headers, WebView2's HTTP cache would serve **stale tiles after a swap at an identical URL** (needing `no-store` or `archive_id`-versioned URLs), and it bypasses the guarded bridge Rule 2 mandates. IPC also keeps the empty-vs-failure distinction expressible, which plain HTTP status codes would smear.

### 2.5 Atomic swap — no corrupted reads, no leaked handles
Layout under `<app_local_data_dir>/charts/`: `<archive-id>.pmtiles` (immutable once written), `*.part` (in-progress copy), `*.obsolete` (retired but still referenced). The **pointer is a row**, not a file.

`activate_chart_archive(path)`, each step with its failure branch — this is `persistence-and-data.md` §6's reference shape verbatim:
1. **Validate the candidate before touching anything**: magic `PMTiles`, version 3, `tile_type == 0x01`, compression supported, `min_zoom ≤ max_zoom`, bounds in range, metadata parses with non-empty `vector_layers`, **and one sample tile at the archive centre reads + decompresses**. Refusal names the failing check; the active archive is untouched.
2. **Copy into `charts/<id>.pmtiles.part`** (same volume → rename atomic), `sync_all()`, then `rename` to `<id>.pmtiles`. The destination name is *new*, so it never collides with the file a running reader holds. On failure: delete `.part`, report reason.
3. **`BEGIN IMMEDIATE`: INSERT the `chart_archives` row, clear `is_active` on the previous row, COMMIT** — one transaction, so the pointer cannot be half-moved (this is what replaces hand-rolled `active.json` atomicity).
4. **Swap the in-memory snapshot**: `store.current = Some(Arc::new(archive))` under a short `RwLock` write; **drop the old `Arc` outside the lock**. Emit `chart:changed`.
5. **Retire the old file when unreachable**: try `remove_file(old)`; on Windows an in-flight read legitimately holds the handle → rename to `<old>.obsolete` and record it. Never a hard failure. **Startup sweep** deletes `*.part` and any `*.obsolete`/file with no active row, each removal logged.

Why reads cannot corrupt and handles cannot leak:
- Each request takes an `Arc<ChartArchive>` **snapshot and releases the `RwLock` before doing I/O**. The crate uses positional reads (no shared seek cursor), so a swap mid-request completes against the old, still-valid file; the next request gets the new one.
- The handle lives inside `ChartArchive` and closes when the last `Arc` drops — no handle registry, no `mem::forget`, no global cache.
- Boot: read the active row → open that file → status. No row = "not installed". Row pointing at a missing/invalid file = `failure: Some(reason)`, never a silent empty state.
- **[verify in step 2]** The claim that the sync reader holds the file open for its lifetime (which is what makes step 5's rename-fallback necessary) came from the crate's docs via the prior artifact — I did not re-verify it this session. A `cargo test --lib` case asserts it: hold an archive, attempt `remove_file`, expect the platform outcome, then drop and retry.

### 2.6 Template files touched
`src-tauri/Cargo.toml` (dep + comment), `src-tauri/src/lib.rs` (4 `mod`s, `app.manage(ChartStore::…)` in `setup`, 3 `generate_handler!` entries at line ~272), `src-tauri/src/db.rs` (**`MIGRATIONS` registry entry only**), `src-tauri/migrations/V004__chart_archives.sql`, `src/types.ts` (3 mirrors), `src/App.tsx` (mount `ChartView`), `tauri.conf.json` (CSP, §3.4). `capabilities/default.json`: **unchanged**.

---

## 3. Offline MapLibre view

### 3.1 Dependency and placement
`maplibre-gl@^6.22.0`, one CSS import (`maplibre-gl/dist/maplibre-gl.css`). **No built-in controls** (Navigation/Zoom/Attribution carry MapLibre's own palette) — zoom buttons are Watermelon `Button`s calling `map.zoomIn()/zoomOut()` (Rule 7). `ChartView.tsx` mounts into App.css layout classes; no inline `style` props.

### 3.2 Wiring
```ts
// src/chart.ts — the guarded door; the only module importing the commands
export async function readChartTile(z: number, x: number, y: number): Promise<ArrayBuffer | null> {
  const { value, failure } = await safeInvokeDetailed<ArrayBuffer | null>("read_chart_tile", { z, x, y }, null);
  if (failure) throw new Error(failure);   // → MapLibre tile error, NOT an empty tile
  return value;                            // null → zero-length payload → empty tile
}
```
```ts
maplibregl.addProtocol("routepro-tile", async (params) => {
  const m = /^routepro-tile:\/\/chart\/(\d+)\/(\d+)\/(\d+)$/.exec(params.url);
  if (!m) throw new Error(`unexpected tile URL: ${params.url}`);
  const data = await readChartTile(Number(m[1]), Number(m[2]), Number(m[3]));
  return { data: data ?? new ArrayBuffer(0) };
});

const map = new maplibregl.Map({
  container, style: buildChartStyle(info),        // inline object: no style URL, no TileJSON fetch
  bounds: info.bounds, maxZoom: info.max_zoom + 2, attributionControl: false,
  transformRequest: (url) => {                    // tripwire; CSP is the enforced boundary
    if (/^https?:|^\/\//i.test(url)) throw new Error(`network request blocked in offline chart view: ${url}`);
    return { url };
  },
});
```
- `sources.chart = { type:"vector", tiles:["routepro-tile://chart/{z}/{x}/{y}"], minzoom, maxzoom, bounds, encoding: info.tile_type === "mlt" ? "mlt" : undefined }`.
- **`maxzoom` = the archive's max** → MapLibre **overzooms client-side** above z15 instead of requesting tiles the archive cannot answer; `bounds` stops out-of-coverage requests being issued at all.
- PMTiles parsing, Hilbert IDs and byte ranges stay entirely in Rust. **No `pmtiles` JS lib, no `fetch`, no Range headers in the webview.**
- `React.StrictMode` double-mounts in dev: cleanup calls `map.remove()`; protocol registration is module-level and idempotent.
- Bridge-less preview: `readChartTile` → `null`, status → `{archive:null, failure:null}` → panel states "No chart archive installed" (true) plus the app's existing amber offline banner.

### 3.3 Style from tokens (dark *and* light)
MapLibre wants literal colours; Rule 7 forbids literals outside `theme.css`. `chartStyle.ts` reads tokens once per build via `getComputedStyle(document.documentElement).getPropertyValue("--accent")` and **rebuilds on theme change** (the app already has `applyTheme` + a `settings:changed` broadcast).

| Style layer | Source layer | Paint |
| --- | --- | --- |
| background | — | `--surface-canvas` |
| `chart-land` | `lndare` | fill `--surface-raised` |
| `chart-depare` | `depare` | fill, `step` on `DRVAL1` (shallow `--danger` tint → mid `--warning` tint → deep `--accent` tint), low opacity |
| `chart-depcnt` | `depcnt` | line `--accent-bright`, width by zoom, `text-field: VALDCO` |
| `chart-soundg` | `soundg` | circle + `text-field: ["to-string",["get","DEPTH"]]`, `--text` |
| `chart-navaids` | `buoylat`,`boylat`,`lights` | circle `--warning`/`--accent-bright`, label from `SIGGRP`/`BOYSHP`/`CATLAM` |
| `chart-tss` | `tssbnd`,`tsslpt` | dashed line `--border-strong` |
| `chart-hazards` | `obstrn`,`wrecks`,`uwtroc` | circle/line `--danger` |

Array order = paint order. A click handler (`queryRenderedFeatures`) shows `DEPTH`, `VALDCO`, `OBJL`, `SCAMIN` — the concrete proof that soundings and navaids render **as data**, not decoration. Rendering is WebGL canvas: **zero per-feature DOM nodes** (the constraint), and `SCAMIN` is honoured at build time by per-layer `MINZOOM` rather than runtime filters.

### 3.4 Zero network, enforced structurally
- **Glyphs are the hidden network path.** The moment any symbol layer sets `text-field`, MapLibre fetches `<glyphs>/{fontstack}/{range}.pbf` — an unset or remote `glyphs` URL breaks the offline mandate *silently at first paint*. So set `glyphs: "routepro-tile://glyphs/{fontstack}/{range}"` **from day one**, served by Rust from an embedded PBF (`include_bytes!`, one OFL font, `0-255` range covers digits + Latin), with the fontstack allowlisted and `^\d+-\d+$` validated — no filesystem path, identical in dev and packaged. If labels misbehave, drop the `text-field` layers; the glyph path stays wired and the gap is recorded, not silent.
- **No sprite at all** — symbols are circles + text, so no `sprite` key and no image fetch exists.
- **CSP** (`tauri.conf.json` is currently `csp: null`): `default-src 'self'`; `connect-src ipc: http://ipc.localhost`; `img-src 'self' asset: http://asset.localhost data: blob:`; **`worker-src 'self' blob:`** (MapLibre builds workers from blob URLs — omitting this breaks the map in the packaged build); `style-src 'self' 'unsafe-inline'`. **No `http:`/`https:` in any directive.** A separate `devCsp` adds the dev origin + `ws:` for HMR, derived from the allocated port (never a hardcoded 1420 — Rule 9).

---

## 4. Top risks and the verification that must pass before leaving the sandbox

| # | Failure mode | Why it bites *here* | Test before sign-off |
| --- | --- | --- | --- |
| 1 | **S-57 semantic loss** — soundings absent or non-numeric, depth areas empty, datum unknown | `SPLIT_MULTIPOINT` **and** `ADD_SOUNDG_DEPTH` both default **OFF** (verified); depth without them lives in a Z coordinate a tiler drops | `ogrinfo` SOUNDG before/after the flags; decode one mid-zoom tile and record per-layer feature counts, `DEPTH` numeric, `DRVAL1`/`DRVAL2` present; spot-check 5 soundings against `ogrinfo`; record `M_SDAT`/`M_VDAT` in README + the "not for navigation" banner |
| 2 | **Swap vs open handles (Windows)** — naive copy-over-in-place corrupts in-flight reads or fails outright | The reader holds the archive open; rename-over-open semantics differ per platform | Pan continuously at max zoom while `activate_chart_archive` installs a second archive: zero tile errors, `chart:changed` fires, map redraws from the new archive; `cargo test --lib` asserts the handle behaviour (§2.5); kill mid-copy → next launch sweeps `.part` and opens the previous archive; **no handle growth across 10 swaps** |
| 3 | **Encoding / type / zoom mismatch** — gzip bytes handed as PBF, MLT parsed as MVT, requests past `max_zoom` → blank map or "Unimplemented type" | MVT `0x01` vs MLT `0x06`; `tile_compression` varies by writer; overzoom | `cargo test --lib`: header fields; delivered bytes **do not** start `1f 8b`; missing coordinate → `Missing`; a `tile_compression=0x04` fixture is **refused with the reason in status + log**; in-app, zoom past `max_zoom` and confirm MapLibre overzooms and never calls Rust |
| 4 | **Silent empty map** — no archive / refused archive / corrupt file / IPC failure all render as identical ocean | Both `safeInvoke` fallbacks and MapLibre's empty-tile convention fail quiet **by design** | Fresh profile → "No chart archive installed"; corrupt header → `failure` + amber banner + `logError`; move the archive away mid-render → tile errors surface as banner+log, not blank; open the log folder from Settings → Help and confirm the activation and refusal lines exist |
| 5 | **Hidden network path** — `glyphs`/`sprite` fetch, a remote style URL, or a MapLibre worker blocked by CSP | A `text-field` layer makes MapLibre fetch glyph PBFs from a URL nobody wrote down; the worker blob needs `worker-src` | DevTools Network panel **empty** across load, pan, zoom, theme switch and archive swap; `transformRequest` logs zero `http(s)` attempts; packaged build (`npm run tauri build` → run the binary with the network adapter disabled) renders identically |

**Static gates every step leaves green:** `cargo check`, `cargo test --lib` (new: header parse, tile lookup/missing, decompression + refusal, migration apply/idempotency for V004, swap + sweep on a temp dir), `npx tsc --noEmit`, `npm run build`, `npm run check:tokens`, `npm run check:settings`. Then `npm run tauri:dev` for behaviour — **never an external browser (Rule 6)**. Perf is measured, not assumed: median `read_chart_tile` latency at max zoom (target single-digit ms, `HashMapCache` warm), bytes cross IPC as raw binary (not a JSON number array), no dropped frames on a fast pan.

**Decoupling from 52°North WRT:** the tile gate exposes only `ChartArchiveInfo` + tile bytes + `chart:changed`. No weather/routing types, no HTTP client, no shared mutable state — and because the CSP grants no `connect-src http(s)`, a future WRT module must add its own explicitly scoped permission rather than inheriting one. That is the boundary, enforced rather than documented.

---

## 5. Implementation order (Act mode)

1. **Toolchain + pipeline** — install GDAL, fetch 2 NOAA cells, run §1.3, record §1.4 evidence in `tile-sandbox-eval/README.md`. *Blocking: nothing renders without a valid archive.* Commit `scripts/chart-pipeline/` (runbook + a `check-tools` guard that fails with install hints).
2. **V004 + `chart.rs` + tests** — migration and registry entry, pure reader over the synthesised fixture.
3. **`chart_store.rs` + `chart_api.rs` + wiring** — install/swap/sweep, DTOs, `lib.rs`, `src/types.ts`, `src/chart.ts`.
4. **Minimal MapLibre view** — `chartStyle.ts`, `ChartView.tsx`, `routepro-tile` protocol, token-driven style + theme remap; verify depth areas, contours, soundings and navaids in `npm run tauri:dev`.
5. **Glyphs, CSP, swap torture test, memory-bank record** — `progress.md` (gate results), `decisionLog.md` (`maplibre-gl` 6.x, `pmtiles` sync reader, GDAL-native pipeline instead of tippecanoe, MVT-over-MLT, V004 registry, embedded glyphs), `mistakes.md` if any of the five risks fires.

**Deliberately skipped (named):** MLT, zstd/brotli, tippecanoe, an HTTP/loopback tile server, multi-archive stitching/merging, per-feature SCAMIN runtime filtering, sprites/icons, AIS/NMEA/GPS (out of scope by mandate), and any WRT interface.

---

**What I did not check:** the GDAL and `pmtiles` CLI commands are grounded in the vendors' current docs and the crates.io feature map, but **not executed** — GDAL is not installed and no ENC cell is present, so the layer/attribute whitelist and the zoom staggering are a starting point to confirm against the first `ogrinfo` (a cell may lack `uwtroc` or `tsslpt`); the exact NOAA download URL is unconfirmed; and the `pmtiles` crate's Windows file-handle behaviour is carried over from its docs via the prior artifact rather than re-measured this session (§2.5 turns it into a test). **Main risk:** the pipeline is GDAL-only because tippecanoe is unavailable on this box — if a real harbour cell produces oversized tiles, the fallback is `pmtiles extract` for fixtures plus a WSL/Docker tippecanoe step, which means installing a subsystem this machine does not have.

This is a plan only — no files were created or modified (Plan mode). **Toggle to Act mode** and I'll start with step 1, writing this proposal to `tile-sandbox-eval/02-proposal.md` so the existing `01-proposal.md` stays intact for comparison.
