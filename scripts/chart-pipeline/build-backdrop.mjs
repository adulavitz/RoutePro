#!/usr/bin/env node
/**
 * Natural Earth land polygons -> one low-zoom backdrop PMTiles archive.
 *
 *   node scripts/chart-pipeline/build-backdrop.mjs \
 *     --land tile-sandbox-eval/scratch/backdrop/ne_110m_land.geojson
 *
 * The backdrop is what the chart view falls back onto when the active chart archive has no
 * coverage at the current zoom (zooming out past a cell's minimum zoom, or panning off the cell).
 * It is a `baselayer` vector archive with ONE source layer (`land`), zooms 0–4 by default, built
 * from Natural Earth's 1:110m land polygons (public domain) — the same GDAL PMTiles writer the
 * chart converter uses, so `chart.rs` reads it with the same validation as any chart archive.
 *
 * Offline contract: the input path is staged locally by the operator (the script names the source
 * and URL when it is missing); nothing here touches the network and nothing is fetched at runtime.
 *
 * Size is a gate, not a hope: `--budget-bytes` fails the build when the archive is bigger, so the
 * shipped resource can never silently grow past what was decided. `--simplify`, `--maxzoom` and a
 * lower-resolution source are the only dials.
 */
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";

import {
  REPO_ROOT,
  gdalEnv,
  resolveGdal,
  resolvePmtiles,
  run,
  scanClipNotices,
} from "./tools.mjs";

/** Default output — the Tauri resource the application loads at startup. */
const DEFAULT_OUT = join(REPO_ROOT, "src-tauri", "resources", "backdrop", "land-110m.pmtiles");

/** Default zoom ceiling: Natural Earth 1:110m is drawn for z0–z4; beyond that it is over-zoomed. */
const DEFAULT_MAXZOOM = 4;

/** Default size budget (bytes) enforced after the build. */
const DEFAULT_BUDGET_BYTES = 400_000;

/** Web Mercator's latitude limit — the projection cannot show beyond it. */
const MERCATOR_LAT = 85.0511;

function parseArgs(argv) {
  const args = {
    out: DEFAULT_OUT,
    maxzoom: DEFAULT_MAXZOOM,
    budgetBytes: DEFAULT_BUDGET_BYTES,
    scratch: join(REPO_ROOT, "tile-sandbox-eval", "scratch"),
  };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (key === "--land") args.land = argv[++i];
    else if (key === "--out") args.out = argv[++i];
    else if (key === "--maxzoom") args.maxzoom = Number(argv[++i]);
    else if (key === "--simplify") args.simplify = Number(argv[++i]);
    else if (key === "--budget-bytes") args.budgetBytes = Number(argv[++i]);
    else if (key === "--scratch") args.scratch = resolve(argv[++i]);
    else if (key === "--name") args.name = argv[++i];
    else if (key === "--help" || key === "-h") args.help = true;
    else throw new Error(`unknown argument: ${key}`);
  }
  return args;
}

/** Every ogr2ogr call joins the clip-warning scan (same contract as convert-enc.mjs). */
const gdalLog = [];
function ogr2ogr(gdal, args) {
  const result = run(gdal.ogr2ogr, args, { env: gdalEnv(gdal.root) });
  gdalLog.push({ args, status: result.status, text: `${result.stdout}${result.stderr}` });
  return result;
}

/** One layer's feature count and extent, read from ogrinfo's own summary. */
function layerSummary(gdal, dataset) {
  const info = run(gdal.ogrinfo, ["-so", "-al", dataset], { env: gdalEnv(gdal.root) });
  const text = `${info.stdout}${info.stderr}`;
  const layers = [];
  for (const block of text.split(/^Layer name: /m).slice(1)) {
    const name = block.split("\n")[0].trim();
    const count = Number((/Feature Count: (\d+)/.exec(block) ?? [])[1] ?? "0");
    const extent = /Extent: \((-?[\d.]+), (-?[\d.]+)\) - \((-?[\d.]+), (-?[\d.]+)\)/
      .exec(block)
      .slice(1, 5)
      .map(Number);
    layers.push({ name, count, extent });
  }
  return layers;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.land) {
    console.log(
      "usage: node scripts/chart-pipeline/build-backdrop.mjs --land <ne_110m_land.geojson> " +
        "[--out <file.pmtiles>] [--maxzoom 4] [--simplify <tolerance>] [--budget-bytes 400000] " +
        "[--name <tileset>] [--scratch <dir>]",
    );
    process.exit(args.help ? 0 : 1);
  }

  const landPath = resolve(args.land);
  if (!existsSync(landPath)) {
    console.error(
      `backdrop source not found: ${relative(REPO_ROOT, landPath)}\n` +
        "stage Natural Earth's public-domain land polygons first, e.g.\n" +
        "  https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_land.geojson\n" +
        `  -> ${relative(REPO_ROOT, landPath)}`,
    );
    process.exit(1);
  }
  if (!Number.isInteger(args.maxzoom) || args.maxzoom < 0 || args.maxzoom > 22) {
    console.error(`--maxzoom must be an integer 0-22 (got ${args.maxzoom})`);
    process.exit(1);
  }

  const gdal = resolveGdal();
  const pmtiles = resolvePmtiles();
  const outPath = resolve(args.out);
  const stem = basename(outPath).replace(/\.pmtiles$/i, "");
  const stage = join(args.scratch, "gpkg", stem);
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(stage, { recursive: true });
  mkdirSync(dirname(outPath), { recursive: true });

  // ---- Pass 1: Natural Earth -> GeoPackage (one named layer: `land`) ----------------------
  // Clipped to Web Mercator's latitude limit IN WGS84, before reprojection: Natural Earth's
  // Antarctica polygon reaches the south pole, which the projection cannot represent, and the
  // tiler would fail on the reprojected coordinates instead of writing a usable backdrop.
  const gpkg = join(stage, "land.gpkg");
  const normalise = ogr2ogr(gdal, [
    "-f",
    "GPKG",
    "-nln",
    "land",
    "-clipsrc",
    "-180",
    String(-MERCATOR_LAT),
    "180",
    String(MERCATOR_LAT),
    gpkg,
    landPath,
  ]);
  if (normalise.status !== 0) {
    console.error(`Natural Earth -> GeoPackage failed\n${normalise.stdout}${normalise.stderr}`);
    process.exit(1);
  }
  const [sourceLayer] = layerSummary(gdal, gpkg);
  if (!sourceLayer || sourceLayer.count === 0) {
    console.error("the source carried no land features — nothing to tile");
    process.exit(1);
  }
  console.log(
    `[land] ${relative(REPO_ROOT, landPath)}: ${sourceLayer.count} feature(s), ` +
      `extent [${sourceLayer.extent.join(", ")}]`,
  );

  // ---- Pass 2: one PMTiles run, layer config through CONF ---------------------------------
  const conf = {
    land: {
      target_name: "land",
      description: "Natural Earth 1:110m land polygons (public domain)",
      minzoom: 0,
      maxzoom: args.maxzoom,
    },
  };
  const confPath = join(stage, "pmtiles-conf.json");
  writeFileSync(confPath, `${JSON.stringify(conf, null, 2)}\n`);

  rmSync(outPath, { force: true });
  const tiled = ogr2ogr(gdal, [
    "-f",
    "PMTiles",
    // PMTiles is always EPSG:3857; Natural Earth is WGS84.
    "-t_srs",
    "EPSG:3857",
    ...(Number.isFinite(args.simplify) ? ["--simplify", String(args.simplify)] : []),
    "-dsco",
    `NAME=${args.name ?? stem}`,
    "-dsco",
    `DESCRIPTION=${args.name ?? stem} (Natural Earth 1:110m land, public domain)`,
    "-dsco",
    "TYPE=baselayer",
    "-dsco",
    "MINZOOM=0",
    "-dsco",
    `MAXZOOM=${args.maxzoom}`,
    "-dsco",
    `CONF=${confPath}`,
    outPath,
    gpkg,
  ]);
  if (tiled.status !== 0) {
    console.error(`PMTiles write failed\n${tiled.stdout}${tiled.stderr}`);
    process.exit(1);
  }

  // ---- Clip scan ----------------------------------------------------------------------------
  const clipNotices = scanClipNotices(gdalLog);
  if (clipNotices.length > 0) {
    console.error("\n[FAIL] GDAL reported tile clipping — the backdrop is not a faithful copy:");
    for (const line of clipNotices) console.error(`       ${line}`);
    process.exit(1);
  }
  console.log("clip-warning scan: zero MAX_SIZE / MAX_FEATURES notices in the GDAL log");

  // ---- Integrity + size gate --------------------------------------------------------------
  const verify = run(pmtiles, ["verify", outPath]);
  if (verify.status !== 0) {
    console.error(`pmtiles verify failed\n${verify.stdout}${verify.stderr}`);
    process.exit(1);
  }
  const header = run(pmtiles, ["show", "--header-json", outPath]);
  if (header.status !== 0) {
    console.error(`pmtiles show failed\n${header.stdout}${header.stderr}`);
    process.exit(1);
  }
  console.log(`header: ${header.stdout.trim()}`);

  const bytes = statSync(outPath).size;
  console.log(`archive: ${relative(REPO_ROOT, outPath)} — ${bytes} bytes`);
  if (bytes > args.budgetBytes) {
    console.error(
      `[FAIL] ${bytes} bytes exceeds the ${args.budgetBytes}-byte budget — lower --maxzoom, ` +
        "add --simplify, or use the 1:110m source instead of a higher-resolution one",
    );
    process.exit(1);
  }
  console.log(`size gate: ${bytes} <= ${args.budgetBytes} bytes`);
}

main();
