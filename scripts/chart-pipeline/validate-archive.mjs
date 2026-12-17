#!/usr/bin/env node
/**
 * Chart-archive data gate (Phase 1).
 *
 *   node scripts/chart-pipeline/validate-archive.mjs --archive <file.pmtiles> \
 *        --cells US5CA1LC,US4CA1ER
 *
 * The archive is the product of a pipeline whose failures are invisible from the outside: a
 * tiler that dropped every sounding still writes a valid PMTiles file.  So this gate decodes what
 * is actually inside a tile and compares it with the **source S-57 cells** read independently
 * through `ogrinfo` — not with the pipeline's own GeoPackage, which would only prove the pipeline
 * agrees with itself.
 *
 * Checks:
 *   1. `pmtiles verify` exits 0.
 *   2. Header: `tile_type` is MVT, compression is one of {none, gzip}, bounds sit inside the cells.
 *   3. Metadata `vector_layers`: every tiled layer present, `soundg.fields` carries `DEPTH`.
 *   4. A mid-zoom tile decodes to non-zero features per layer.
 *   5. Five decoded soundings match a source SOUNDG point (position and depth in metres).
 *   6. Harbor-cell extent lies inside the approach-cell extent (the seam the archive must cover).
 *
 * The MVT decoder below is deliberately dependency-free (varint protobuf + the geometry command
 * stream), so the gate runs with the toolchain `check-tools.mjs` already verified.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

import { REPO_ROOT, gdalEnv, resolveGdal, resolvePmtiles, run } from "./tools.mjs";

/* ------------------------------------------------------------------ protobuf -- */

function readVarint(buf, pos) {
  let value = 0;
  let scale = 1;
  let byte;
  do {
    byte = buf[pos];
    pos += 1;
    value += (byte & 0x7f) * scale;
    scale *= 128;
  } while (byte & 0x80);
  return [value, pos];
}

/** Every top-level field of a message: `{ field, wire, value }` (bytes for wire type 2). */
function readFields(buf) {
  const out = [];
  let pos = 0;
  while (pos < buf.length) {
    let tag;
    [tag, pos] = readVarint(buf, pos);
    const field = Math.floor(tag / 8);
    const wire = tag % 8;
    if (wire === 0) {
      let value;
      [value, pos] = readVarint(buf, pos);
      out.push({ field, wire, value });
    } else if (wire === 1) {
      out.push({ field, wire, value: buf.subarray(pos, pos + 8) });
      pos += 8;
    } else if (wire === 2) {
      let length;
      [length, pos] = readVarint(buf, pos);
      out.push({ field, wire, value: buf.subarray(pos, pos + length) });
      pos += length;
    } else if (wire === 5) {
      out.push({ field, wire, value: buf.subarray(pos, pos + 4) });
      pos += 4;
    } else {
      throw new Error(`unsupported protobuf wire type ${wire} at offset ${pos}`);
    }
  }
  return out;
}

function readPackedVarints(buf) {
  const values = [];
  let pos = 0;
  while (pos < buf.length) {
    let value;
    [value, pos] = readVarint(buf, pos);
    values.push(value);
  }
  return values;
}

function zigzag(n) {
  return n % 2 === 0 ? n / 2 : -(n + 1) / 2;
}

/** One MVT `Value` message into a JS value. */
function decodeValue(bytes) {
  for (const entry of readFields(bytes)) {
    if (entry.field === 1) return entry.value.toString("utf8");
    if (entry.field === 2) return entry.value.readFloatLE(0);
    if (entry.field === 3) return entry.value.readDoubleLE(0);
    if (entry.field === 4 || entry.field === 5) return Number(entry.value);
    if (entry.field === 6) return zigzag(Number(entry.value));
    if (entry.field === 7) return entry.value !== 0;
  }
  return null;
}

function decodeFeature(bytes, keys, values) {
  const properties = {};
  let tags = [];
  let geometry = [];
  for (const entry of readFields(bytes)) {
    if (entry.field === 2) tags = readPackedVarints(entry.value);
    else if (entry.field === 4) geometry = readPackedVarints(entry.value);
  }
  for (let i = 0; i + 1 < tags.length; i += 2) {
    properties[keys[tags[i]]] = values[tags[i + 1]];
  }
  // Geometry command stream: MoveTo(1) / LineTo(2) / ClosePath(7); deltas are zigzag-encoded.
  const points = [];
  let x = 0;
  let y = 0;
  let cursor = 0;
  while (cursor < geometry.length) {
    const command = geometry[cursor];
    cursor += 1;
    const id = command & 0x7;
    const count = command >> 3;
    if (id === 7) continue;
    for (let i = 0; i < count; i += 1) {
      x += zigzag(geometry[cursor]);
      y += zigzag(geometry[cursor + 1]);
      cursor += 2;
      points.push([x, y]);
    }
  }
  return { properties, points };
}

/**
 * Decodes a gzipped or raw MVT tile into `{ [layerName]: { extent, features } }`.
 *
 * Points stay in tile coordinates; the caller converts them, because only the caller knows which
 * zoom the tile was fetched at.
 */
export function decodeMvt(raw) {
  const buf = raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw) : raw;
  const tile = {};
  for (const layerField of readFields(buf)) {
    if (layerField.field !== 3) continue;
    let name = "";
    let extent = 4096;
    const keys = [];
    const values = [];
    const featureBlobs = [];
    for (const entry of readFields(layerField.value)) {
      if (entry.field === 1) name = entry.value.toString("utf8");
      else if (entry.field === 3) keys.push(entry.value.toString("utf8"));
      else if (entry.field === 4) values.push(decodeValue(entry.value));
      else if (entry.field === 5) extent = entry.value;
      else if (entry.field === 2) featureBlobs.push(entry.value);
    }
    // Features precede the key/value tables in the MVT layer message, so they are decoded in a
    // second pass — decoding inline reads an empty table and yields `{}` for every feature.
    const features = featureBlobs.map((blob) => decodeFeature(blob, keys, values));
    tile[name] = { extent, features };
  }
  return tile;
}

/* ------------------------------------------------------------------ tiling math -- */

function lonLatToTile(lon, lat, zoom) {
  const n = 2 ** zoom;
  const x = Math.floor(((lon + 180) / 360) * n);
  const latRad = (lat * Math.PI) / 180;
  const y = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n,
  );
  return [Math.min(n - 1, Math.max(0, x)), Math.min(n - 1, Math.max(0, y))];
}

function tilePointToLonLat(px, py, extent, z, x, y) {
  const n = 2 ** z;
  const lon = ((x + px / extent) / n) * 360 - 180;
  const merc = Math.PI * (1 - (2 * (y + py / extent)) / n);
  const lat = (Math.atan(Math.sinh(merc)) * 180) / Math.PI;
  return [lon, lat];
}

/* ------------------------------------------------------------------ source data -- */

/** Every sounding in one S-57 cell, straight from the driver: `[lon, lat, depth]`. */
function sourceSoundings(gdal, cellPath) {
  const info = run(gdal.ogrinfo, ["-al", "-geom=YES", "-q", cellPath, "SOUNDG"], {
    env: gdalEnv(gdal.root),
  });
  const text = `${info.stdout}${info.stderr}`;
  if (info.status !== 0) throw new Error(`ogrinfo SOUNDG failed for ${cellPath}: ${text.slice(0, 200)}`);
  const points = [];
  for (const match of text.matchAll(/\((-?\d+\.\d+) (-?\d+\.\d+) (-?\d+(?:\.\d+)?)\)/g)) {
    points.push([Number(match[1]), Number(match[2]), Number(match[3])]);
  }
  return points;
}

/** Metres between two WGS84 positions — haversine is plenty for a ~10 m tolerance. */
function metresBetween(aLon, aLat, bLon, bLat) {
  const R = 6371008.8;
  const phi1 = (aLat * Math.PI) / 180;
  const phi2 = (bLat * Math.PI) / 180;
  const dPhi = phi2 - phi1;
  const dLambda = ((bLon - aLon) * Math.PI) / 180;
  const h = Math.sin(dPhi / 2) ** 2 + Math.cos(phi1) * Math.cos(phi2) * Math.sin(dLambda / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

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

function parseArgs(argv) {
  const args = { scratch: join(REPO_ROOT, "tile-sandbox-eval", "scratch") };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (key === "--archive") args.archive = argv[++i];
    else if (key === "--cells") args.cells = (argv[++i] ?? "").split(",").map((c) => c.trim()).filter(Boolean);
    else if (key === "--scratch") args.scratch = resolve(argv[++i]);
    else if (key === "--zoom") args.zoom = Number(argv[++i]);
    else if (key === "--help" || key === "-h") args.help = true;
    else throw new Error(`unknown argument: ${key}`);
  }
  return args;
}

/** `pmtiles tile` emits raw bytes, so this one call must not go through the utf8 runner. */
function runBinary(file, args) {
  const result = spawnSync(file, args, { encoding: "buffer", maxBuffer: 64 * 1024 * 1024 });
  return { status: result.status ?? 1, stdout: result.stdout ?? Buffer.alloc(0), stderr: result.stderr ?? Buffer.alloc(0) };
}

/** Dataset extent of an S-57 cell, read from the driver's own `Extent:` line. */
function cellExtent(gdal, cellPath) {
  const info = run(gdal.ogrinfo, ["-so", "-al", cellPath], { env: gdalEnv(gdal.root) });
  const match = /Extent: \((-?[\d.]+), (-?[\d.]+)\) - \((-?[\d.]+), (-?[\d.]+)\)/.exec(
    `${info.stdout}${info.stderr}`,
  );
  if (!match) throw new Error(`no Extent line for ${cellPath}`);
  return match.slice(1, 5).map(Number);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.archive || !args.cells?.length) {
    console.log(
      "usage: node scripts/chart-pipeline/validate-archive.mjs --archive <file.pmtiles> --cells <CELL>[,<CELL>...] [--zoom 13] [--scratch <dir>]",
    );
    process.exit(args.help ? 0 : 1);
  }

  const gdal = resolveGdal();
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

  // 2 — header: what the tiles ARE, and where they claim to be.
  const header = JSON.parse(run(pmtiles, ["show", "--header-json", archive]).stdout);
  check("header tile_type = mvt", header.tile_type === "mvt", `tile_type=${header.tile_type}`);
  const supported = ["none", "gzip"];
  check(
    "header tile_compression supported by the reader",
    supported.includes(header.tile_compression),
    `tile_compression=${header.tile_compression} (reader supports: ${supported.join(", ")})`,
  );

  // Cell extents from the source files, so "inside the cells" is measured, not assumed.
  const cellPaths = args.cells.map((cell) => {
    const path = findCellFile(args.scratch, cell);
    if (!path) throw new Error(`cell ${cell}: no ${cell}.000 under ${join(args.scratch, "enc", cell)}`);
    return { cell, path, extent: cellExtent(gdal, path) };
  });
  const union = cellPaths.reduce(
    (acc, { extent: [w, s, e, n] }) => [
      Math.min(acc[0], w),
      Math.min(acc[1], s),
      Math.max(acc[2], e),
      Math.max(acc[3], n),
    ],
    [180, 90, -180, -90],
  );
  const [bw, bs, be, bn] = header.bounds;
  const eps = 1e-6;
  check(
    "archive bounds inside the source cells",
    bw >= union[0] - eps && bs >= union[1] - eps && be <= union[2] + eps && bn <= union[3] + eps,
    `archive [${bw}, ${bs}, ${be}, ${bn}] vs cells [${union.join(", ")}]`,
  );

  // Seam: with two cells, the smaller extent must sit inside the larger one — that is the area the
  // archive has to cover without a gap.
  if (cellPaths.length >= 2) {
    const area = (e) => (e[2] - e[0]) * (e[3] - e[1]);
    const inner = [...cellPaths].sort((a, b) => area(a.extent) - area(b.extent))[0];
    const outer = [...cellPaths].sort((a, b) => area(b.extent) - area(a.extent))[0];
    const [iw, is, ie, inorth] = inner.extent;
    const [ow, os, oe, on] = outer.extent;
    check(
      `seam: ${inner.cell} lies inside ${outer.cell}`,
      iw >= ow - eps && is >= os - eps && ie <= oe + eps && inorth <= on + eps,
      `${inner.cell} [${inner.extent.join(", ")}] within ${outer.cell} [${outer.extent.join(", ")}]`,
    );
  }

  // 3 — metadata: the layers a style can reference.
  const metadata = JSON.parse(run(pmtiles, ["show", "--metadata", archive]).stdout);
  const layers = Object.fromEntries((metadata.vector_layers ?? []).map((l) => [l.id, l]));
  const layerList = Object.keys(layers).sort();
  check(
    "vector_layers present",
    layerList.length > 0,
    `${layerList.length} layer(s): ${layerList.join(", ")}`,
  );
  check(
    "soundg carries a numeric-capable DEPTH field",
    Boolean(layers.soundg?.fields?.DEPTH),
    layers.soundg ? `soundg fields: ${Object.keys(layers.soundg.fields).join(", ")}` : "no soundg layer",
  );
  const staggered = layerList.filter((id) => layers[id].minzoom !== layers.depare?.minzoom);
  check(
    "per-layer zoom staggering applied",
    staggered.length > 0,
    layerList
      .map((id) => `${id} z${layers[id].minzoom}-${layers[id].maxzoom}`)
      .join("  "),
  );

  // 4 — decode a real mid-zoom tile.  The centre tile can sit entirely over water, so the four
  // neighbours are tried too before concluding the archive has no soundings at this zoom.
  const zoom = args.zoom ?? 13;
  const centerLon = Number(metadata.center?.split(",")[0] ?? (bw + be) / 2);
  const centerLat = Number(metadata.center?.split(",")[1] ?? (bs + bn) / 2);
  const [cx, cy] = lonLatToTile(centerLon, centerLat, zoom);
  let decoded = null;
  let chosen = null;
  for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const tileResult = runBinary(pmtiles, ["tile", archive, String(zoom), String(cx + dx), String(cy + dy)]);
    if (tileResult.status !== 0 || tileResult.stdout.length === 0) continue;
    const tile = decodeMvt(tileResult.stdout);
    const soundings = tile.soundg?.features?.length ?? 0;
    if (!decoded || soundings > (decoded.soundg?.features?.length ?? 0)) {
      decoded = tile;
      chosen = [cx + dx, cy + dy];
    }
    if (soundings >= 5) break;
  }
  if (!decoded) {
    check(`tile z${zoom} decodes`, false, "no readable tile at the archive centre");
  } else {
    const summary = Object.entries(decoded)
      .map(([name, layer]) => `${name}:${layer.features.length}`)
      .sort()
      .join("  ");
    const featureTotal = Object.values(decoded).reduce((sum, layer) => sum + layer.features.length, 0);
    check(
      `tile z${zoom}/${chosen[0]}/${chosen[1]} decodes with features`,
      featureTotal > 0,
      `${featureTotal} feature(s) — ${summary}`,
    );

    // 5 — five soundings, position and depth, against the source S-57 cell.
    const tileSoundings = (decoded.soundg?.features ?? [])
      .filter((feature) => typeof feature.properties.DEPTH === "number" && feature.points.length > 0)
      .map((feature) => {
        const [lon, lat] = tilePointToLonLat(
          ...feature.points[0],
          decoded.soundg.extent,
          zoom,
          chosen[0],
          chosen[1],
        );
        return { lon, lat, depth: feature.properties.DEPTH };
      });
    const source = cellPaths.flatMap(({ path }) => sourceSoundings(gdal, path));
    const step = Math.max(1, Math.floor(tileSoundings.length / 5));
    const sample = tileSoundings.filter((_, index) => index % step === 0).slice(0, 5);
    let matched = 0;
    for (const sounding of sample) {
      let best = null;
      for (const [sLon, sLat, sDepth] of source) {
        const d = metresBetween(sounding.lon, sounding.lat, sLon, sLat);
        if (!best || d < best.d) best = { d, sDepth };
      }
      const ok = best && best.d <= 50 && Math.abs(best.sDepth - sounding.depth) <= 0.05;
      if (ok) matched += 1;
      console.log(
        `       sounding (${sounding.lon.toFixed(6)}, ${sounding.lat.toFixed(6)}) DEPTH=${sounding.depth}` +
          (best ? ` ← source ${best.sDepth} m at ${best.d.toFixed(1)} m` : " ← no source point"),
      );
    }
    check(
      "5 SOUNDG DEPTH values match the source cells",
      sample.length === 5 && matched === 5,
      `${matched}/${sample.length} sampled soundings matched within 0.05 m and 50 m of a source point`,
    );
  }

  console.log(
    failures.length === 0
      ? `\nArchive data gate PASSED — ${archive}`
      : `\nArchive data gate FAILED — ${failures.length} check(s): ${failures.join("; ")}`,
  );
  process.exit(failures.length === 0 ? 0 : 1);
}

// Guarded so the decoder can be imported by another script (or a test) without running the gate.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}

