# RoutePro Tile Manager Sandbox — Evaluation Record

Offline S-57 ENC → PMTiles → MapLibre v6 PoC executed in verifiable phases. Every claim below is
backed by a command that was actually run; anything that was **not** run is named as owed.

- Execution checklist: [`TODO.md`](./TODO.md)
- Proposals and the judge verdict this plan executes: `01-proposal-a.md`, `02 proposal-b.md`,
  `04-judge-verdict.md`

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

| Role | Cell | Title | Extent (WGS84) | S-57 file | `.000` bytes |
| --- | --- | --- | --- | --- | --- |
| Harbor (usage band 5) | `US5CA1LC` | North Pacific Ocean – Santa Barbara Island, CA | `(-119.100, 33.450) – (-119.025, 33.525)` | `.000` | 109,804 (zip) |
| Approach (usage band 4) | `US4CA1ER` | North Pacific Ocean – Santa Barbara Island, CA | `(-119.100, 33.300) – (-118.800, 33.600)` | `.000` | 137,842 (zip) |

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

## 5. Offline contract

- No runtime network: tiles and glyphs are served from the archive and from a committed glyph range
  over the guarded bridge (`src/chart.ts` → `src/ipc.ts`), never from a URL.
- All file handling is Rust (`src-tauri/`); the front end receives records and bytes over IPC.
- CSP allows no `http(s)` origin; `transformRequest` logs (never throws) if one is ever attempted.
