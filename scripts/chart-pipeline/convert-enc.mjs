#!/usr/bin/env node
/**
 * S-57 ENC cell(s) -> one PMTiles archive.
 *
 *   node scripts/chart-pipeline/convert-enc.mjs --cells US5CA1LC,US4CA1ER --out <file.pmtiles>
 *
 * Three passes, because each one has a different job and merging them hides a failure:
 *
 *   1. **S-57 -> GeoPackage, per cell**, with the two open options that default to OFF and whose
 *      absence is the single most common "the chart has no soundings" defect:
 *        `SPLIT_MULTIPOINT=ON`  — an S-57 SOUNDG record is a *multipoint*; left unsplit, one record
 *                                 becomes one feature and hundreds of soundings arrive as a few blobs.
 *        `ADD_SOUNDG_DEPTH=ON`  — the depth lives in the geometry's Z coordinate, which MVT drops;
 *                                 this copies it into a `DEPTH` attribute the tiler can carry.
 *   2. **Whitelist pass**, one `ogr2ogr -nln <name> -select <attrs>` per layer into a single
 *      `tiles.gpkg`.  S-57 layers carry ~40 attributes each (RCID, LNAM, RECDAT…); tiling them all
 *      would multiply tile size for fields nothing renders.  A layer a cell does not carry is
 *      skipped **and named** in the output — never silently.
 *   3. **One `-f PMTiles` run.**  Per-layer zoom staggering is expressed through the driver's `CONF`
 *      creation option (a JSON map of source layer -> `{target_name, minzoom, maxzoom}`), because
 *      `-lco` applies to every layer of the run.
 *
 * The GDAL log is captured and scanned for the writer's clipping notices (`MAX_SIZE` /
 * `MAX_FEATURES` — "features will be written with reduced precision, or discarded"): a tile over
 * the 500 KB default is silently degraded, so it fails this pipeline instead of shipping thin data.
 */
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";

import { REPO_ROOT, gdalEnv, resolveGdal, run } from "./tools.mjs";

/** Layer whitelist.  Names are the S-57 object classes exactly as `ogrinfo` reports them. */
const WHITELIST = [
  { layer: "DEPARE", name: "depare", minzoom: 9, maxzoom: 15, attributes: ["DRVAL1", "DRVAL2", "SCAMIN"] },
  { layer: "LNDARE", name: "lndare", minzoom: 9, maxzoom: 15, attributes: ["SCAMIN"] },
  { layer: "DEPCNT", name: "depcnt", minzoom: 10, maxzoom: 15, attributes: ["VALDCO", "SCAMIN"] },
  { layer: "TSSBND", name: "tssbnd", minzoom: 10, maxzoom: 15, attributes: ["SCAMIN"] },
  { layer: "TSSLPT", name: "tsslpt", minzoom: 10, maxzoom: 15, attributes: ["SCAMIN"] },
  { layer: "LIGHTS", name: "lights", minzoom: 11, maxzoom: 15, attributes: ["CATLIT", "COLOUR", "HEIGHT", "SCAMIN"] },
  { layer: "BOYLAT", name: "boylat", minzoom: 11, maxzoom: 15, attributes: ["BOYSHP", "CATLAM", "COLOUR", "SCAMIN"] },
  { layer: "BOYSAW", name: "boysaw", minzoom: 11, maxzoom: 15, attributes: ["BOYSHP", "COLOUR", "SCAMIN"] },
  { layer: "BCNLAT", name: "bcnlat", minzoom: 11, maxzoom: 15, attributes: ["BCNSHP", "CATLAM", "COLOUR", "SCAMIN"] },
  { layer: "BCNSPP", name: "bcnsp", minzoom: 11, maxzoom: 15, attributes: ["BCNSHP", "CATSPM", "COLOUR", "SCAMIN"] },
  { layer: "UWTROC", name: "uwtroc", minzoom: 11, maxzoom: 15, attributes: ["VALSOU", "WATLEV", "SCAMIN"] },
  { layer: "OBSTRN", name: "obstrn", minzoom: 11, maxzoom: 15, attributes: ["VALSOU", "CATOBS", "SCAMIN"] },
  { layer: "WRECKS", name: "wrecks", minzoom: 11, maxzoom: 15, attributes: ["VALSOU", "CATWRK", "SCAMIN"] },
  { layer: "SOUNDG", name: "soundg", minzoom: 13, maxzoom: 15, attributes: ["DEPTH", "SCAMIN"] },
];

/** Dataset-wide zoom range: the widest span any whitelisted layer asks for. */
const MINZOOM = Math.min(...WHITELIST.map((entry) => entry.minzoom));
const MAXZOOM = Math.max(...WHITELIST.map((entry) => entry.maxzoom));

function parseArgs(argv) {
  const args = { scratch: join(REPO_ROOT, "tile-sandbox-eval", "scratch") };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (key === "--cells") args.cells = (argv[++i] ?? "").split(",").map((c) => c.trim()).filter(Boolean);
    else if (key === "--out") args.out = argv[++i];
    else if (key === "--scratch") args.scratch = resolve(argv[++i]);
    else if (key === "--name") args.name = argv[++i];
    else if (key === "--help" || key === "-h") args.help = true;
    else throw new Error(`unknown argument: ${key}`);
  }
  return args;
}

/** Finds `<CELL>.000` anywhere under `<scratch>/enc/<CELL>/`. */
function findCellFile(scratch, cell) {
  const root = join(scratch, "enc", cell);
  const wanted = `${cell}.000`.toUpperCase();
  const stack = [root];
  while (stack.length > 0) {
    const dir = stack.pop();
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.name.toUpperCase() === wanted) return full;
    }
  }
  return null;
}

/** Runs ogr2ogr, capturing both streams; every call's output joins the clip-warning scan. */
const gdalLog = [];
function ogr2ogr(gdal, args) {
  const result = run(gdal.ogr2ogr, args, { env: gdalEnv(gdal.root) });
  gdalLog.push({ args, status: result.status, text: `${result.stdout}${result.stderr}` });
  return result;
}

/** Field names and feature count of one layer, or null when the layer is not in the dataset. */
function layerFields(gdal, dataset, layer) {
  const info = run(gdal.ogrinfo, ["-so", dataset, layer], { env: gdalEnv(gdal.root) });
  const text = `${info.stdout}${info.stderr}`;
  if (info.status !== 0 || !/Layer name:/.test(text)) return null;
  // Field lines are `DEPTH: Real (0.0)`; the geometry line is `Geometry: 3D Point`.
  const fields = [...text.matchAll(/^([A-Za-z_][A-Za-z0-9_]*): (?!.*\bPoint\b)(?!.*\bLine\b)(?!.*\bPolygon\b).*$/gm)]
    .map((match) => match[1])
    .filter((name) => !["Layer", "Geometry", "Feature"].includes(name));
  const count = Number((/Feature Count: (\d+)/.exec(text) ?? [])[1] ?? "0");
  return { fields, count };
}

/** Feature count per layer in a dataset, for the run summary. */
function layerCounts(gdal, dataset) {
  const info = run(gdal.ogrinfo, ["-so", "-al", dataset], { env: gdalEnv(gdal.root) });
  const text = `${info.stdout}${info.stderr}`;
  const counts = {};
  for (const block of text.split(/^Layer name: /m).slice(1)) {
    counts[block.split("\n")[0].trim()] = Number((/Feature Count: (\d+)/.exec(block) ?? [])[1] ?? "0");
  }
  return counts;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.cells?.length || !args.out) {
    console.log(
      "usage: node scripts/chart-pipeline/convert-enc.mjs --cells <CELL>[,<CELL>...] --out <file.pmtiles> [--name <tileset>] [--scratch <dir>]",
    );
    process.exit(args.help ? 0 : 1);
  }

  const gdal = resolveGdal();
  const outPath = resolve(args.out);
  const stem = basename(outPath).replace(/\.pmtiles$/i, "");
  const stage = join(args.scratch, "gpkg", stem);
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(stage, { recursive: true });
  mkdirSync(dirname(outPath), { recursive: true });

  // ---- Pass 1: S-57 -> GeoPackage, per cell ----------------------------------------------
  const cellGpkgs = [];
  for (const cell of args.cells) {
    const source = findCellFile(args.scratch, cell);
    if (!source) {
      console.error(
        `cell ${cell}: no ${cell}.000 under ${relative(REPO_ROOT, join(args.scratch, "enc", cell))} — download ` +
          `https://charts.noaa.gov/ENCs/${cell}.zip and extract it there`,
      );
      process.exit(1);
    }
    const gpkg = join(stage, `${cell}.gpkg`);
    const result = ogr2ogr(gdal, [
      "-f", "GPKG",
      "-oo", "SPLIT_MULTIPOINT=ON",
      "-oo", "ADD_SOUNDG_DEPTH=ON",
      gpkg,
      source,
    ]);
    if (result.status !== 0) {
      console.error(`cell ${cell}: S-57 -> GeoPackage failed\n${result.stdout}${result.stderr}`);
      process.exit(1);
    }
    // The driver applies .001/.002 updates itself when they sit beside the .000, so their presence
    // (or absence) is a fact worth stating rather than an unstated edition-only archive.
    const baseDir = dirname(source);
    const updates = readdirSync(baseDir).filter(
      (name) => /^[A-Za-z0-9]+\.[0-9]{3}$/.test(name) && !name.toLowerCase().endsWith(".000"),
    );
    console.log(
      `[s-57] ${cell}: ${relative(REPO_ROOT, source)}` +
        (updates.length ? ` (+${updates.length} update file(s))` : " (no update files beside the cell)"),
    );
    cellGpkgs.push({ cell, gpkg });
  }

  // ---- Pass 2: whitelist + attribute select into tiles.gpkg -------------------------------
  const tilesGpkg = join(stage, "tiles.gpkg");
  const present = [];
  const skipped = [];
  for (const entry of WHITELIST) {
    const pieces = [];
    for (const { cell, gpkg } of cellGpkgs) {
      const meta = layerFields(gdal, gpkg, entry.layer);
      if (!meta || meta.count === 0) continue;
      const attrs = entry.attributes.filter((name) => meta.fields.includes(name));
      const missing = entry.attributes.filter((name) => !meta.fields.includes(name));
      if (missing.length > 0) {
        console.log(`[warn] ${cell}/${entry.layer}: attribute(s) not present in this cell: ${missing.join(", ")}`);
      }
      // The first contributing cell CREATES the layer with `-select`, which is the only place
      // GDAL allows field selection together with geometry.  Later cells APPEND without it:
      // in append mode fields are matched by name, so the other cells' ~40 S-57 attributes are
      // ignored rather than added, and no geometry-less SQL pass is needed.
      let projectionArgs;
      if (pieces.length > 0) projectionArgs = ["-append"];
      else if (attrs.length > 0) projectionArgs = ["-select", attrs.join(",")];
      else projectionArgs = [];
      const result = ogr2ogr(gdal, [
        "-f", "GPKG",
        // `-update` is needed for every call after the first: without it ogr2ogr deletes and
        // recreates the target dataset, so the second layer's create pass would silently wipe
        // the first one's data (and on a fresh path it refuses, because there is nothing to open).
        ...(existsSync(tilesGpkg) ? ["-update"] : []),
        ...projectionArgs,
        "-nln", entry.name,
        tilesGpkg,
        gpkg,
        entry.layer,
      ]);
      if (result.status !== 0) {
        console.error(`layer ${entry.layer} (${cell}): whitelist pass failed\n${result.stdout}${result.stderr}`);
        process.exit(1);
      }
      pieces.push(`${cell}:${meta.count}`);
    }
    if (pieces.length > 0) present.push({ ...entry, pieces });
    else skipped.push(entry.layer);
  }

  if (present.length === 0) {
    console.error("none of the whitelisted S-57 layers exist in the supplied cell(s) — nothing to tile");
    process.exit(1);
  }

  // ---- Pass 3: one PMTiles run, per-layer zooms through CONF ------------------------------
  const conf = {};
  for (const entry of present) {
    conf[entry.name] = {
      target_name: entry.name,
      description: `S-57 ${entry.layer}`,
      minzoom: entry.minzoom,
      maxzoom: entry.maxzoom,
    };
  }
  const confPath = join(stage, "pmtiles-conf.json");
  writeFileSync(confPath, `${JSON.stringify(conf, null, 2)}\n`);

  rmSync(outPath, { force: true });
  const tiled = ogr2ogr(gdal, [
    "-f", "PMTiles",
    // PMTiles is always EPSG:3857 (the format's own contract); the S-57 cells are WGS84, so the
    // reprojection belongs here — the staged GeoPackage stays in the cells' own coordinates,
    // which is what the soundings cross-check reads back.
    "-t_srs", "EPSG:3857",
    "-dsco", `NAME=${args.name ?? stem}`,
    "-dsco", `DESCRIPTION=${args.name ?? stem} (S-57 ENC: ${args.cells.join(", ")})`,
    "-dsco", `MINZOOM=${MINZOOM}`,
    "-dsco", `MAXZOOM=${MAXZOOM}`,
    "-dsco", `CONF=${confPath}`,
    outPath,
    tilesGpkg,
  ]);
  if (tiled.status !== 0) {
    console.error(`PMTiles write failed\n${tiled.stdout}${tiled.stderr}`);
    process.exit(1);
  }

  // ---- Report -----------------------------------------------------------------------------
  console.log("\nlayers tiled:");
  for (const entry of present) {
    console.log(
      `  ${entry.name.padEnd(8)} z${String(entry.minzoom).padStart(2)}-${entry.maxzoom}  ${entry.pieces.join(", ")}`,
    );
  }
  if (skipped.length > 0) {
    console.log(`\nlayers skipped (absent from every supplied cell): ${skipped.join(", ")}`);
  }

  // GDAL's clipping notices are the one failure the archive itself does not show: a tile over
  // MAX_SIZE is written with reduced precision or dropped features, and nothing else records it.
  const clipNotices = gdalLog.flatMap((entry) =>
    entry.text
      .split(/\r?\n/)
      .filter((line) => /MAX_SIZE|MAX_FEATURES|reduced precision|discard/i.test(line))
      .map((line) => line.trim()),
  );
  if (clipNotices.length > 0) {
    console.error(`\n[FAIL] GDAL reported tile clipping — the archive is not a faithful copy:`);
    for (const line of [...new Set(clipNotices)]) console.error(`       ${line}`);
    process.exit(1);
  }
  console.log("\nclip-warning scan: zero MAX_SIZE / MAX_FEATURES notices in the GDAL log");

  const counts = layerCounts(gdal, tilesGpkg);
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
  console.log(`features in tiles.gpkg: ${total} across ${Object.keys(counts).length} layer(s)`);
  console.log(`archive: ${relative(REPO_ROOT, outPath)} — ${statSync(outPath).size} bytes`);
}

main();
