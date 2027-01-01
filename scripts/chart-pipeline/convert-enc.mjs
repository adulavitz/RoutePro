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
 *      skipped **and named** in the output — never silently.  A selection that includes a
 *      list-typed S-57 code attribute (`COLOUR`, `STATUS`, `CATOFP`, …) is projected through
 *      GDAL's SQLite dialect so the first list element is cast to an integer code (the GeoPackage
 *      driver would otherwise carry the value as a JSON string `[ "4" ]` that a style cannot match).
 *   3. **One `-f PMTiles` run.**  Per-layer zoom staggering is expressed through the driver's `CONF`
 *      creation option (a JSON map of source layer -> `{target_name, minzoom, maxzoom}`), because
 *      `-lco` applies to every layer of the run.
 *
 * **Usage-band precedence (step 1):** an S-57 cell's `DSID_INTU` usage band orders charts by scale
 * (1 overview … 4 approach, 5 harbour, 6 berthing).  Where a higher-band cell lies inside a
 * lower-band cell's extent, the lower-band cell is clipped to exclude the higher-band footprint
 * (`-clipsrc` with the traced extent difference): the harbour cell owns the overlap, and the
 * approach cell contributes only what lies outside it.  Tiling both into the same layers drew every
 * shared feature twice — a duplicated sounding, a translucent depth area blended twice, and the
 * coarser cell over the finer because it was appended later.  `LIGHTS` keeps `SECTR1`/`SECTR2` so
 * the two sector records of one light stay distinguishable after the attribute whitelist (and the
 * archive gate's duplicate check has no false positive at that shared position).
 *
 * The GDAL log is captured and scanned for the writer's clipping notices (`MAX_SIZE` /
 * `MAX_FEATURES` — "features will be written with reduced precision, or discarded"): a tile over
 * the 500 KB default is silently degraded, so it fails this pipeline instead of shipping thin data.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { basename, dirname, join, relative, resolve } from "node:path";

import { REPO_ROOT, cellDatumCodes, cellExtent, cellUsageBand, findCellFile, findCellFileIn, gdalEnv, resolveGdal, run, scanClipNotices } from "./tools.mjs";
import { patchPmtilesMetadata } from "./pmtiles-metadata.mjs";

/** Layer whitelist.  Names are the S-57 object classes exactly as `ogrinfo` reports them. */
const WHITELIST = [
  { layer: "DEPARE", name: "depare", minzoom: 9, maxzoom: 15, attributes: ["DRVAL1", "DRVAL2", "SCAMIN"] },
  { layer: "LNDARE", name: "lndare", minzoom: 9, maxzoom: 15, attributes: ["SCAMIN"] },
  { layer: "DEPCNT", name: "depcnt", minzoom: 10, maxzoom: 15, attributes: ["VALDCO", "SCAMIN"] },
  { layer: "TSSBND", name: "tssbnd", minzoom: 10, maxzoom: 15, attributes: ["SCAMIN"] },
  { layer: "TSSLPT", name: "tsslpt", minzoom: 10, maxzoom: 15, attributes: ["SCAMIN"] },
  { layer: "TSEZNE", name: "tsezne", minzoom: 10, maxzoom: 15, attributes: ["CATTSS", "SCAMIN"] },
  // Route / area context (z10, matching TSSBND/TSSLPT): fairways, anchorages, restricted and
  // safety zones, pipeline areas and submarine/overhead pipelines.
  { layer: "FAIRWY", name: "fairwy", minzoom: 10, maxzoom: 15, attributes: ["RESTRN", "TRAFIC", "SCAMIN"] },
  { layer: "ACHARE", name: "achare", minzoom: 10, maxzoom: 15, attributes: ["CATACH", "SCAMIN"] },
  { layer: "RESARE", name: "resare", minzoom: 10, maxzoom: 15, attributes: ["CATREA", "RESTRN", "SCAMIN"] },
  { layer: "PIPARE", name: "pipare", minzoom: 10, maxzoom: 15, attributes: ["CATPIP", "RESTRN", "SCAMIN"] },
  { layer: "PIPSOL", name: "pipsol", minzoom: 10, maxzoom: 15, attributes: ["CATPIP", "STATUS", "SCAMIN"] },
  { layer: "PIPOHD", name: "pipohd", minzoom: 11, maxzoom: 15, attributes: ["CATPIP", "SCAMIN"] },
  // Point marks (z11, matching BOYLAT/BCNLAT): lights, lateral and special marks, hazards,
  // platforms, pilot/mooring facilities and signals.
  { layer: "LIGHTS", name: "lights", minzoom: 11, maxzoom: 15, attributes: ["CATLIT", "COLOUR", "HEIGHT", "SECTR1", "SECTR2", "SCAMIN"] },
  { layer: "BOYLAT", name: "boylat", minzoom: 11, maxzoom: 15, attributes: ["BOYSHP", "CATLAM", "COLOUR", "SCAMIN"] },
  { layer: "BOYSAW", name: "boysaw", minzoom: 11, maxzoom: 15, attributes: ["BOYSHP", "COLOUR", "SCAMIN"] },
  { layer: "BOYISD", name: "boyisd", minzoom: 11, maxzoom: 15, attributes: ["BOYSHP", "COLOUR", "SCAMIN"] },
  { layer: "BOYSPP", name: "boyspp", minzoom: 11, maxzoom: 15, attributes: ["BOYSHP", "CATSPM", "COLOUR", "SCAMIN"] },
  { layer: "BCNLAT", name: "bcnlat", minzoom: 11, maxzoom: 15, attributes: ["BCNSHP", "CATLAM", "COLOUR", "SCAMIN"] },
  { layer: "BCNSPP", name: "bcnsp", minzoom: 11, maxzoom: 15, attributes: ["BCNSHP", "CATSPM", "COLOUR", "SCAMIN"] },
  { layer: "UWTROC", name: "uwtroc", minzoom: 11, maxzoom: 15, attributes: ["VALSOU", "WATLEV", "SCAMIN"] },
  { layer: "OBSTRN", name: "obstrn", minzoom: 11, maxzoom: 15, attributes: ["VALSOU", "CATOBS", "SCAMIN"] },
  { layer: "WRECKS", name: "wrecks", minzoom: 11, maxzoom: 15, attributes: ["VALSOU", "CATWRK", "SCAMIN"] },
  { layer: "OFSPLF", name: "ofsplf", minzoom: 11, maxzoom: 15, attributes: ["CATOFP", "SCAMIN"] },
  { layer: "MORFAC", name: "morfac", minzoom: 11, maxzoom: 15, attributes: ["CATMOR", "SCAMIN"] },
  { layer: "PILPNT", name: "pilpnt", minzoom: 11, maxzoom: 15, attributes: ["CATPLE", "SCAMIN"] },
  { layer: "DAYMAR", name: "daymar", minzoom: 11, maxzoom: 15, attributes: ["CATSPM", "COLOUR", "TOPSHP", "SCAMIN"] },
  { layer: "TOPMAR", name: "topmar", minzoom: 11, maxzoom: 15, attributes: ["TOPSHP", "COLOUR", "SCAMIN"] },
  { layer: "RTPBCN", name: "rtpbcn", minzoom: 11, maxzoom: 15, attributes: ["CATRTB", "SCAMIN"] },
  { layer: "FOGSIG", name: "fogsig", minzoom: 11, maxzoom: 15, attributes: ["CATFOG", "SCAMIN"] },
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
    else if (key === "--bundle") args.bundle = resolve(argv[++i]);
    else if (key === "--entry-id") args.entryId = argv[++i];
    else if (key === "--revision") args.revision = argv[++i];
    else if (key === "--receipt-out") args.receiptOut = resolve(argv[++i]);
    // Base-only probe (the update bisect): read <CELL>.000 alone.  Belt and braces — the probe runs
    // against an isolated copy that carries no update files beside the base.
    else if (key === "--ignore-updates") args.ignoreUpdates = true;
    else if (key === "--help" || key === "-h") args.help = true;
    else throw new Error(`unknown argument: ${key}`);
  }
  return args;
}

/** Runs ogr2ogr, capturing both streams; every call's output joins the clip-warning scan. */
const gdalLog = [];
function ogr2ogr(gdal, args) {
  const result = run(gdal.ogr2ogr, args, { env: gdalEnv(gdal.root) });
  gdalLog.push({ args, status: result.status, text: `${result.stdout}${result.stderr}` });
  return result;
}

/** One ring as WKT. */
function ringWkt(ring) {
  const [first] = ring;
  const points = [...ring, first].map(([x, y]) => `${x} ${y}`);
  return `(${points.join(", ")})`;
}

/**
 * WKT of the axis-aligned difference `outer` minus `holes`, traced on the grid of rectangle edges.
 *
 * A plain polygon-with-hole WKT is invalid when a hole shares an edge with the outer ring (the
 * harbour cell shares the approach extent's west edge), and GDAL refuses an invalid `-clipsrc`
 * geometry.  Tracing the boundary produces valid outer/hole rings for both the touching and the
 * strictly-inside cases.
 */
function differenceWkt(outer, holes) {
  const xs = [...new Set([outer[0], outer[2], ...holes.flatMap(([w, , e]) => [w, e])])].sort(
    (a, b) => a - b,
  );
  const ys = [...new Set([outer[1], outer[3], ...holes.flatMap(([, s, , n]) => [s, n])])].sort(
    (a, b) => a - b,
  );
  const centreIn = (rect, x, y) =>
    x > rect[0] && x < rect[2] && y > rect[1] && y < rect[3];
  // Grid cell (i, j) covers xs[i]..xs[i + 1] x ys[j]..ys[j + 1]; it is in the difference when its
  // centre lies inside the outer extent and outside every hole.
  const inRegion = (i, j) => {
    if (i < 0 || j < 0 || i >= xs.length - 1 || j >= ys.length - 1) return false;
    const x = (xs[i] + xs[i + 1]) / 2;
    const y = (ys[j] + ys[j + 1]) / 2;
    return centreIn(outer, x, y) && !holes.some((hole) => centreIn(hole, x, y));
  };
  const edges = new Map();
  const addEdge = (x0, y0, x1, y1) => {
    const key = `${x0},${y0}`;
    const list = edges.get(key) ?? [];
    list.push([x1, y1]);
    edges.set(key, list);
  };
  for (let i = 0; i < xs.length - 1; i += 1) {
    for (let j = 0; j < ys.length - 1; j += 1) {
      if (!inRegion(i, j)) continue;
      const x0 = xs[i];
      const x1 = xs[i + 1];
      const y0 = ys[j];
      const y1 = ys[j + 1];
      // Interior on the left of every directed edge: outer rings come out CCW, holes CW.
      if (!inRegion(i, j - 1)) addEdge(x0, y0, x1, y0);
      if (!inRegion(i + 1, j)) addEdge(x1, y0, x1, y1);
      if (!inRegion(i, j + 1)) addEdge(x1, y1, x0, y1);
      if (!inRegion(i - 1, j)) addEdge(x0, y1, x0, y0);
    }
  }
  const loops = [];
  while (edges.size > 0) {
    const [sx, sy] = edges
      .keys()
      .next()
      .value.split(",")
      .map(Number);
    const ring = [];
    let [x, y] = [sx, sy];
    for (let guard = 0; guard < 10_000; guard += 1) {
      ring.push([x, y]);
      const key = `${x},${y}`;
      const nextList = edges.get(key);
      if (!nextList?.length) {
        edges.delete(key);
        break;
      }
      const [nx, ny] = nextList.pop();
      if (nextList.length === 0) edges.delete(key);
      [x, y] = [nx, ny];
      if (x === sx && y === sy) break;
    }
    if (ring.length >= 3) {
      if (x !== ring[0][0] || y !== ring[0][1]) {
        throw new Error("the extent difference boundary did not close");
      }
      loops.push(ring);
    }
  }
  const signedArea = (ring) => {
    let sum = 0;
    for (let i = 0; i < ring.length; i += 1) {
      const [x0, y0] = ring[i];
      const [x1, y1] = ring[(i + 1) % ring.length];
      sum += x0 * y1 - x1 * y0;
    }
    return sum / 2;
  };
  const outers = loops.filter((ring) => signedArea(ring) > 0);
  const holesRings = loops.filter((ring) => signedArea(ring) <= 0);
  if (outers.length === 0) return null;
  if (outers.length === 1) {
    return `POLYGON(${ringWkt(outers[0])}${holesRings.map((ring) => `, ${ringWkt(ring)}`).join("")})`;
  }
  if (holesRings.length > 0) {
    throw new Error("the extent difference produced several outer rings with holes");
  }
  return `MULTIPOLYGON(${outers.map((ring) => `(${ringWkt(ring)})`).join(", ")})`;
}

/** True when `inner` lies wholly inside `outer` (small tolerance for driver rounding). */
function extentContains(outer, inner, eps = 1e-9) {
  return (
    inner[0] >= outer[0] - eps &&
    inner[1] >= outer[1] - eps &&
    inner[2] <= outer[2] + eps &&
    inner[3] <= outer[3] + eps
  );
}

/** True when two extents share a positive-area overlap. */
function extentsOverlap(a, b, eps = 1e-9) {
  return a[0] < b[2] - eps && a[2] > b[0] + eps && a[1] < b[3] - eps && a[3] > b[1] + eps;
}

/**
 * The `-clipsrc` mask for one cell, or `null` when no higher-band cell overlaps it.
 *
 * S-57 usage bands order charts by scale (1 overview … 4 approach, 5 harbour, 6 berthing): where a
 * higher-band cell lies inside a lower-band cell's extent, the higher band owns the overlap and the
 * lower cell is clipped to exclude it.  Tiling both would draw every shared feature twice — a
 * duplicated sounding, a translucent depth area blended twice, and the coarser cell over the finer
 * because it is appended later.  Anything this shape cannot express as a polygon with holes (a
 * partial overlap, or two higher cells that overlap each other) is refused with its reason.
 */
function precedenceMask(entry, cells) {
  for (const other of cells) {
    if (other === entry) continue;
    if (other.band === entry.band && extentsOverlap(entry.extent, other.extent)) {
      throw new Error(
        `cells ${entry.cell} and ${other.cell} share usage band ${entry.band} and overlap — precedence is undefined`,
      );
    }
  }
  const holes = [];
  for (const other of cells) {
    if (other === entry || other.band <= entry.band) continue;
    if (!extentsOverlap(entry.extent, other.extent)) continue;
    if (!extentContains(entry.extent, other.extent)) {
      throw new Error(
        `cell ${entry.cell} only partially overlaps higher-band cell ${other.cell} — a polygon with a hole cannot express that cut`,
      );
    }
    holes.push(other);
  }
  for (let i = 0; i < holes.length; i += 1) {
    for (let j = i + 1; j < holes.length; j += 1) {
      if (extentsOverlap(holes[i].extent, holes[j].extent)) {
        throw new Error(
          `higher-band cells ${holes[i].cell} and ${holes[j].cell} overlap each other inside ${entry.cell} — merge them or tile separately`,
        );
      }
    }
  }
  if (holes.length === 0) return null;
  const wkt = differenceWkt(
    entry.extent,
    holes.map((hole) => hole.extent),
  );
  if (!wkt) {
    throw new Error(
      `cell ${entry.cell} is wholly covered by ${holes.map((hole) => hole.cell).join(", ")} — nothing would remain to tile`,
    );
  }
  return { wkt, excluded: holes.map((hole) => hole.cell) };
}

/** Field names, field types, geometry column and feature count of one layer, or null when absent. */
function layerFields(gdal, dataset, layer) {
  const info = run(gdal.ogrinfo, ["-so", dataset, layer], { env: gdalEnv(gdal.root) });
  const text = `${info.stdout}${info.stderr}`;
  if (info.status !== 0 || !/Layer name:/.test(text)) return null;
  // Field lines are `DEPTH: Real (0.0)` and `COLOUR: String(JSON) (0.0)`; the geometry line is
  // `Geometry: Point` (no precision suffix), so the type regex skips it.
  const types = new Map();
  for (const match of text.matchAll(/^([A-Za-z_][A-Za-z0-9_]*): ([A-Za-z()]+) \(\d/gm)) {
    if (["Layer", "Geometry", "Feature"].includes(match[1])) continue;
    types.set(match[1], match[2]);
  }
  const geometryColumn = /Geometry Column = ([A-Za-z_][A-Za-z0-9_]*)/.exec(text)?.[1] ?? "geom";
  const count = Number((/Feature Count: (\d+)/.exec(text) ?? [])[1] ?? "0");
  return { fields: [...types.keys()], types, geometryColumn, count };
}

/**
 * `ogr2ogr` projection arguments for one whitelisted layer.
 *
 * S-57 code attributes (`COLOUR`, `STATUS`, `CATPIP`, `CATOFP`, `CATSPM`, `CATACH`, `CATREA`,
 * `RESTRN`, `CATLIT`) are list-typed, and GDAL's GeoPackage driver stores them as JSON strings
 * (`[ "4" ]`) — a value a MapLibre style expression cannot compare as a code.  When any selected
 * attribute is list-typed the layer is projected through GDAL's SQLite dialect and the first list
 * element is cast to an integer under the attribute's own name; scalar attributes pass through
 * untouched.  A layer with no list-typed attribute keeps the plain `-select` path.
 */
function projectionFor(attrs, types, layer, geometryColumn, append) {
  const listAttrs = attrs.filter((name) => types.get(name) === "String(JSON)");
  if (listAttrs.length > 0) {
    const columns = attrs.map((name) =>
      listAttrs.includes(name)
        ? `CAST(json_extract("${name}", '$[0]') AS INTEGER) AS "${name}"`
        : `"${name}"`,
    );
    return [
      "-dialect",
      "SQLITE",
      // The SQLite dialect infers a column whose first row is NULL as String; the forced mapping
      // keeps every normalised code column an Integer in every cell, so an append never sees a
      // type disagreement (and an absent code stays NULL, never a fabricated 0).
      "-mapFieldType",
      "String=Integer",
      "-sql",
      `SELECT "${geometryColumn}", ${columns.join(", ")} FROM "${layer}"`,
    ];
  }
  if (!append && attrs.length > 0) return ["-select", attrs.join(",")];
  return [];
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

/**
 * The sounding/vertical datum to record for an archive built from `cells`, or `null` when the
 * archive must record none.  Each value is an S-57 **code** spelled with its attribute name
 * (`SDAT 2`, `VDAT 24`) — never a translated name the pipeline cannot verify — and a key is written
 * only when **every** supplied cell states the same code: cells that disagree, or a cell whose DSID
 * carries none, leave the archive with no datum rather than one cell's datum presented as the
 * archive's.  `datumReason` is the sentence for that refusal.
 */
function combinedDatum(cells) {
  const agree = (pick) => {
    const values = cells.map((entry) => pick(entry.datum));
    if (values.length === 0 || values.some((value) => value === null)) return null;
    return values.every((value) => value === values[0]) ? values[0] : null;
  };
  const sounding = agree((datum) => datum.sounding);
  const vertical = agree((datum) => datum.vertical);
  if (sounding === null && vertical === null) return null;
  return {
    ...(sounding === null ? {} : { sounding_datum: `SDAT ${sounding}` }),
    ...(vertical === null ? {} : { vertical_datum: `VDAT ${vertical}` }),
  };
}

/** Why `combinedDatum` answered `null` — printed instead of a silent omission (Rule 8). */
function datumReason(cells) {
  const sounding = cells.map((entry) => entry.datum.sounding);
  if (sounding.some((value) => value === null)) {
    return "at least one cell's DSID records no sounding datum (DSID_SDAT)";
  }
  const distinct = [...new Set(cells.map((entry) => entry.datum.sounding))];
  if (distinct.length > 1) {
    return `the cells disagree (${cells.map((entry) => `${entry.cell}: SDAT ${entry.datum.sounding}`).join(", ")})`;
  }
  return "the cells record no datum";
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.cells?.length || !args.out) {
    console.log(
      "usage: node scripts/chart-pipeline/convert-enc.mjs --cells <CELL>[,<CELL>...] --out <file.pmtiles> [--name <tileset>] [--scratch <dir>] [--bundle <extracted-dir>] [--ignore-updates] [--entry-id <id> --revision <edtn.updn> --receipt-out <file.json>]",
    );
    process.exit(args.help ? 0 : 1);
  }
  if (args.receiptOut && !args.entryId) {
    console.error("--receipt-out requires --entry-id");
    process.exit(1);
  }

  const gdal = resolveGdal();
  const outPath = resolve(args.out);
  const stem = basename(outPath).replace(/\.pmtiles$/i, "");
  const stage = join(args.scratch, "gpkg", stem);
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(stage, { recursive: true });
  mkdirSync(dirname(outPath), { recursive: true });

  // ---- Pass 1: S-57 -> GeoPackage, per cell ----------------------------------------------
  // Read each cell's own extent and usage band first: overlap precedence depends on the bands, and
  // the measurement comes from the cell's DSID layer rather than its file name.
  const cellMeta = args.cells.map((cell) => {
    const source = args.bundle
      ? findCellFileIn(join(args.bundle, "ENC_ROOT", cell), cell)
      : findCellFile(args.scratch, cell);
    if (!source) {
      console.error(
        args.bundle
          ? `cell ${cell}: no ${cell}.000 under ${join(args.bundle, "ENC_ROOT", cell)} — extract the NOAA bundle into that folder first`
          : `cell ${cell}: no ${cell}.000 under ${relative(REPO_ROOT, join(args.scratch, "enc", cell))} — download ` +
              `https://charts.noaa.gov/ENCs/${cell}.zip and extract it there`,
      );
      process.exit(1);
    }
    return {
      cell,
      source,
      extent: cellExtent(gdal, source),
      band: cellUsageBand(gdal, source),
      // The cell's own S-57 datum codes, for the tileset metadata (A1).  Read here so the archive's
      // record is the cells' record — never a default, never a guess.
      datum: cellDatumCodes(gdal, source),
    };
  });

  const cellGpkgs = [];
  for (const entry of cellMeta) {
    const { cell, source, band } = entry;
    let mask = null;
    try {
      mask = precedenceMask(entry, cellMeta);
    } catch (err) {
      console.error(`cell ${cell}: ${err.message}`);
      process.exit(1);
    }
    const gpkg = join(stage, `${cell}.gpkg`);
    const result = ogr2ogr(gdal, [
      "-f", "GPKG",
      "-oo", "SPLIT_MULTIPOINT=ON",
      "-oo", "ADD_SOUNDG_DEPTH=ON",
      // GDAL's S-57 driver applies .001/.002 updates beside the .000 by default (UPDATES=APPLY);
      // the bisect's base-only probe turns that off explicitly.
      ...(args.ignoreUpdates ? ["-oo", "UPDATES=IGNORE"] : []),
      ...(mask ? ["-clipsrc", mask.wkt] : []),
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
    const precedence = mask
      ? `, usage band ${band} (clipped to exclude ${mask.excluded.join(", ")})`
      : `, usage band ${band}`;
    console.log(
      `[s-57] ${cell}: ${relative(REPO_ROOT, source)}` +
        (args.ignoreUpdates
          ? " (updates ignored — base cell only)"
          : updates.length
            ? ` (+${updates.length} update file(s))`
            : " (no update files beside the cell)") +
        precedence,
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
      // The first contributing cell CREATES the layer; later cells append.  A scalar-only layer
      // needs `-select` on the create call only (in append mode fields are matched by name); a
      // layer with a list-typed attribute runs the SQLite projection on EVERY contributing cell,
      // because the normalising expression is the only thing that turns the JSON string into a
      // code the style can match.
      const append = pieces.length > 0;
      const result = ogr2ogr(gdal, [
        "-f", "GPKG",
        // `-update` is needed for every call after the first: without it ogr2ogr deletes and
        // recreates the target dataset, so the second layer's create pass would silently wipe
        // the first one's data (and on a fresh path it refuses, because there is nothing to open).
        ...(existsSync(tilesGpkg) ? ["-update"] : []),
        ...(append ? ["-append"] : []),
        ...projectionFor(attrs, meta.types, entry.layer, meta.geometryColumn, append),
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

  // ---- Pass 3b: the cells' sounding datum into the tileset metadata (A1) ------------------
  // GDAL 3.12.1's PMTiles writer (`ogrinfo --format PMTiles`, measured) offers NAME, DESCRIPTION,
  // TYPE, MINZOOM, MAXZOOM, CONF, SIMPLIFICATION, SIMPLIFICATION_MAX_ZOOM, EXTENT, BUFFER, MAX_SIZE
  // and MAX_FEATURES — no option for extra keys — so the datum is patched into the finished archive
  // (`pmtiles-metadata.mjs` rewrites the metadata section and the two header offsets after it; the
  // tiles stay byte-identical).
  //
  // Only a datum EVERY supplied cell states is written: an archive built from cells that disagree
  // records none, and says so, instead of presenting one cell's datum as the archive's.
  const datum = combinedDatum(cellMeta);
  if (datum) {
    const patched = patchPmtilesMetadata(outPath, datum);
    console.log(
      `datum: ${datum.sounding_datum ?? "none"}` +
        `${datum.vertical_datum ? `, ${datum.vertical_datum}` : ""}` +
        ` — ${patched ? "written into the tileset metadata" : "already recorded"}`,
    );
  } else {
    console.log(
      `datum: none written — ${datumReason(cellMeta)}`,
    );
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
  const clipNotices = scanClipNotices(gdalLog);
  if (clipNotices.length > 0) {
    console.error(`\n[FAIL] GDAL reported tile clipping — the archive is not a faithful copy:`);
    for (const line of clipNotices) console.error(`       ${line}`);
    process.exit(1);
  }
  console.log("\nclip-warning scan: zero MAX_SIZE / MAX_FEATURES notices in the GDAL log");

  const counts = layerCounts(gdal, tilesGpkg);
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
  console.log(`features in tiles.gpkg: ${total} across ${Object.keys(counts).length} layer(s)`);
  console.log(`archive: ${relative(REPO_ROOT, outPath)} — ${statSync(outPath).size} bytes`);

  // Optional conversion receipt for the app's S-57 boundary (`chart_acquire::ConversionReceipt`).
  if (args.receiptOut) {
    const archiveBytes = readFileSync(outPath);
    const receipt = {
      schema_version: 1,
      entry_id: args.entryId,
      cell: args.cells.length === 1 ? args.cells[0] : args.cells.join(","),
      revision: args.revision ?? "",
      archive_sha256: createHash("sha256").update(archiveBytes).digest("hex"),
      archive_bytes: archiveBytes.length,
      cells: args.cells,
      built_epoch_secs: Math.floor(Date.now() / 1000),
    };
    mkdirSync(dirname(args.receiptOut), { recursive: true });
    writeFileSync(args.receiptOut, `${JSON.stringify(receipt, null, 2)}\n`);
    console.log(`receipt: ${relative(REPO_ROOT, args.receiptOut)} — entry ${receipt.entry_id} rev ${receipt.revision || "(none)"}`);
  }
}

main();
