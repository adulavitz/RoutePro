#!/usr/bin/env node
/**
 * Chart-pipeline toolchain gate.
 *
 * Step 1 of the sandbox is the kill-switch: if the archive cannot be produced, nothing else gets
 * written.  That only works if the toolchain is proven *before* the conversion runs, so this script
 * asserts the three things the pipeline actually depends on rather than "something called ogr2ogr
 * exists":
 *
 *   1. **GDAL >= 3.11** — the PMTiles writer has existed since 3.8, but the GeoPackage -> PMTiles
 *      crash (OSGeo/gdal#10199) was fixed in 3.11.0, and a GPKG is exactly what this pipeline
 *      writes before tiling.
 *   2. **PMTiles `Create()`** — a GDAL built without SQLite/GEOS can *read* PMTiles and still
 *      refuse to write one; the driver's own capability list is the only honest check.
 *   3. **S-57 driver + its CSVs** — the driver without `s57objectclasses.csv` in `GDAL_DATA` opens
 *      nothing, and the failure looks like a corrupt cell rather than a missing data directory.
 *
 * Plus the `pmtiles` CLI, which is validation-only (it never builds the archive).
 *
 * Exit code 0 = every check passed.  Any failure prints the install hint that fixes it.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";

import {
  GDAL_FLOOR,
  GDAL_FLOOR_REASON,
  gdalEnv,
  meetsGdalFloor,
  parseGdalVersion,
  resolveGdal,
  resolvePmtiles,
  run,
} from "./tools.mjs";

const checks = [];

function record(name, ok, detail) {
  checks.push({ name, ok, detail });
}

/** 1. Node itself — the scripts use global `fetch` and top-level `await`. */
{
  const major = Number(process.versions.node.split(".")[0]);
  record("node >= 20", major >= 20, `v${process.versions.node}`);
}

/** 2 + 3. GDAL version floor, PMTiles Create(), S-57 driver and its CSV data. */
let gdal = null;
try {
  gdal = resolveGdal();
  const env = gdalEnv(gdal.root);
  const version = run(gdal.ogr2ogr, ["--version"], { env });
  const text = `${version.stdout}${version.stderr}`.trim();
  const parsed = parseGdalVersion(text);
  record(
    `GDAL >= ${GDAL_FLOOR.join(".")}`,
    version.status === 0 && meetsGdalFloor(parsed),
    `${text} (from ${gdal.source}) — floor: ${GDAL_FLOOR_REASON}`,
  );

  const pmtilesDriver = run(gdal.ogrinfo, ["--format", "PMTiles"], { env });
  const pmtilesText = `${pmtilesDriver.stdout}${pmtilesDriver.stderr}`;
  let pmtilesDetail = "the driver opened but reports no Create() support";
  if (pmtilesDriver.status !== 0) {
    pmtilesDetail = `ogrinfo --format PMTiles failed (${pmtilesText.trim().slice(0, 200)})`;
  } else if (/Supports: Create\(\)/.test(pmtilesText)) {
    pmtilesDetail = "ogrinfo --format PMTiles reports Create()";
  }
  record(
    "PMTiles driver supports Create()",
    pmtilesDriver.status === 0 && /Supports: Create\(\)/.test(pmtilesText),
    pmtilesDetail,
  );

  const s57Driver = run(gdal.ogrinfo, ["--format", "S57"], { env });
  const s57Text = `${s57Driver.stdout}${s57Driver.stderr}`;
  record(
    "S-57 driver present",
    s57Driver.status === 0 && /Short Name: S57/.test(s57Text),
    s57Driver.status === 0
      ? "ogrinfo --format S57 reports the IHO S-57 driver"
      : `ogrinfo --format S57 failed (${s57Text.trim().slice(0, 200)})`,
  );

  // The CSVs are what turn an S-57 file into named layers; without them the driver opens nothing.
  const dataDir = env.GDAL_DATA;
  const csv = dataDir ? join(dataDir, "s57objectclasses.csv") : null;
  record(
    "S-57 CSVs resolve (s57objectclasses.csv)",
    Boolean(csv && existsSync(csv)),
    csv ? `GDAL_DATA=${dataDir}` : "GDAL_DATA is not set for this GDAL install",
  );
} catch (err) {
  record("GDAL present", false, err.message);
}

/** 4. The pmtiles CLI (validation only). */
try {
  const pmtiles = resolvePmtiles();
  const version = run(pmtiles, ["version"]);
  const text = `${version.stdout}${version.stderr}`.trim();
  record("pmtiles CLI", version.status === 0 && /pmtiles/i.test(text), `${text} (${pmtiles})`);
} catch (err) {
  record("pmtiles CLI", false, err.message);
}

let failed = 0;
for (const check of checks) {
  if (!check.ok) failed += 1;
  console.log(`[${check.ok ? " OK " : "FAIL"}] ${check.name}`);
  console.log(`       ${check.detail}`);
}
console.log(
  failed === 0
    ? `\nChart pipeline toolchain OK — ${checks.length}/${checks.length} checks passed.`
    : `\nChart pipeline toolchain INCOMPLETE — ${failed}/${checks.length} check(s) failed.`,
);
process.exit(failed === 0 ? 0 : 1);
