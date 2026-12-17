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

Recorded in the Phase 1 section of `TODO.md` once run.

## 5. Offline contract

- No runtime network: tiles and glyphs are served from the archive and from a committed glyph range
  over the guarded bridge (`src/chart.ts` → `src/ipc.ts`), never from a URL.
- All file handling is Rust (`src-tauri/`); the front end receives records and bytes over IPC.
- CSP allows no `http(s)` origin; `transformRequest` logs (never throws) if one is ever attempted.
