#!/usr/bin/env node
/**
 * Backdrop data gate (Phase 4).
 *
 *   node scripts/chart-pipeline/validate-backdrop.mjs \
 *     --archive src-tauri/resources/backdrop/land-110m.pmtiles \
 *     --source tile-sandbox-eval/scratch/backdrop/ne_110m_land.geojson \
 *     --maxzoom 4 --budget-bytes 400000
 *
 * The backdrop is a global low-zoom land layer; the ways it fails are quiet (a `land` layer with
 * no features, an archive whose header claims bounds it does not cover, a tile that never got
 * written). So this gate decodes real tiles and checks land where land exists and none where the
 * open ocean is, compares the header bounds with the source GeoJSON's extent, and enforces the
 * size budget that keeps the shipped resource small.
 *
 * The MVT decoder, tile-coordinate math, binary runner and extent reader are shared with
 * `validate-archive.mjs` rather than copied — one decoder, one notion of a clean tile.
 */
import { statSync } from "node:fs";
import { resolve } from "node:path";

import { resolveGdal, resolvePmtiles, run } from "./tools.mjs";
import { cellExtent, decodeMvt, lonLatToTile, runBinary } from "./validate-archive.mjs";

function parseArgs(argv) {
  const args = { maxzoom: 4, budgetBytes: 400_000 };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (key === "--archive") args.archive = argv[++i];
    else if (key === "--source") args.source = argv[++i];
    else if (key === "--maxzoom") args.maxzoom = Number(argv[++i]);
    else if (key === "--budget-bytes") args.budgetBytes = Number(argv[++i]);
    else if (key === "--help" || key === "-h") args.help = true;
    else throw new Error(`unknown argument: ${key}`);
  }
  return args;
}

/** Decodes one tile from the archive by coordinate; `null` when the archive has no such tile. */
function readTile(pmtiles, archive, z, x, y) {
  const result = runBinary(pmtiles, ["tile", archive, String(z), String(x), String(y)]);
  if (result.status !== 0 || result.stdout.length === 0) return null;
  return decodeMvt(result.stdout);
}

/** Land feature count in a decoded tile (`0` when the tile or layer is absent). */
function landFeatures(tile) {
  return tile?.land?.features?.length ?? 0;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.archive) {
    console.log(
      "usage: node scripts/chart-pipeline/validate-backdrop.mjs --archive <file.pmtiles> " +
        "[--source <ne_110m_land.geojson>] [--maxzoom 4] [--budget-bytes 400000]",
    );
    process.exit(args.help ? 0 : 1);
  }

  const pmtiles = resolvePmtiles();
  const archive = resolve(args.archive);
  const failures = [];
  const check = (name, ok, detail) => {
    if (!ok) failures.push(name);
    console.log(`[${ok ? " OK " : "FAIL"}] ${name}`);
    console.log(`       ${detail}`);
  };

  // 1 — the archive's own integrity check.
  const verify = run(pmtiles, ["verify", archive]);
  const verifyText = `${verify.stdout}${verify.stderr}`.trim().split(/\r?\n/).pop() ?? "";
  check("pmtiles verify", verify.status === 0, verifyText);

  // 2 — header: MVT, readable compression, zoom range starts at 0, world-covering bounds.
  const header = JSON.parse(run(pmtiles, ["show", "--header-json", archive]).stdout);
  check("header tile_type = mvt", header.tile_type === "mvt", `tile_type=${header.tile_type}`);
  const supported = ["none", "gzip"];
  check(
    "header tile_compression supported by the reader",
    supported.includes(header.tile_compression),
    `tile_compression=${header.tile_compression}`,
  );
  check(
    "zoom range starts at 0 and ends at the requested ceiling",
    header.minzoom === 0 && header.maxzoom === args.maxzoom,
    `minzoom=${header.minzoom} maxzoom=${header.maxzoom} (expected 0-${args.maxzoom})`,
  );
  const [bw, bs, be, bn] = header.bounds;
  check(
    "bounds cover the world",
    bw <= -170 && bs <= -80 && be >= 170 && bn >= 80,
    `bounds [${bw}, ${bs}, ${be}, ${bn}]`,
  );

  // 3 — metadata: the one layer a style can reference.
  const metadata = JSON.parse(run(pmtiles, ["show", "--metadata", archive]).stdout);
  const layers = (metadata.vector_layers ?? []).map((layer) => layer.id);
  check(
    "vector_layers carries the land layer and no chart layers",
    layers.includes("land") && !layers.includes("soundg"),
    `layers: ${layers.join(", ") || "(none)"}`,
  );

  // 4 — decode real tiles: the world tile, a known land tile, and open ocean.
  const world = readTile(pmtiles, archive, 0, 0, 0);
  check(
    "z0 tile decodes with land features",
    landFeatures(world) > 0,
    `${landFeatures(world)} land feature(s) at z0/0/0`,
  );
  const [lx, ly] = lonLatToTile(10, 50, 2); // central Europe
  const landTile = readTile(pmtiles, archive, 2, lx, ly);
  check(
    `z2 tile over land (${lx}/${ly}) carries land`,
    landFeatures(landTile) > 0,
    `${landFeatures(landTile)} land feature(s)`,
  );
  const [ox, oy] = lonLatToTile(-110, -25, 3); // open South Pacific, south of the equator
  const oceanTile = readTile(pmtiles, archive, 3, ox, oy);
  check(
    `z3 tile over open ocean (${ox}/${oy}) carries no land`,
    landFeatures(oceanTile) === 0,
    oceanTile === null
      ? "archive has no tile at this coordinate"
      : `${landFeatures(oceanTile)} land feature(s)`,
  );

  // 5 — the header's bounds are the source data's extent, clamped to Web Mercator's latitude
  // limit (the builder clips there before reprojecting). GDAL writes -85 rather than -85.0511 for
  // that clamped edge, so the tolerance covers that constant while the other edges agree closely.
  if (args.source) {
    const gdal = resolveGdal();
    const [sw, ss, se, sn] = cellExtent(gdal, resolve(args.source));
    const expected = [sw, Math.max(ss, -85.0511), se, Math.min(sn, 85.0511)];
    const near = (measured, wanted) => Math.abs(measured - wanted) <= 0.1;
    check(
      "archive bounds match the source extent (clamped to the Mercator limit)",
      near(bw, expected[0]) && near(bs, expected[1]) && near(be, expected[2]) && near(bn, expected[3]),
      `archive [${bw}, ${bs}, ${be}, ${bn}] vs source clamped [${expected.join(", ")}]`,
    );
  }

  // 6 — the size budget that keeps the shipped resource small.
  const bytes = statSync(archive).size;
  check(
    "archive within the size budget",
    bytes <= args.budgetBytes,
    `${bytes} <= ${args.budgetBytes} bytes (${(bytes / 1024).toFixed(1)} kB)`,
  );

  console.log(
    failures.length === 0
      ? `\nBackdrop data gate PASSED — ${archive}`
      : `\nBackdrop data gate FAILED — ${failures.length} check(s): ${failures.join("; ")}`,
  );
  process.exit(failures.length === 0 ? 0 : 1);
}

main();
