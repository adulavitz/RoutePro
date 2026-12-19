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
 *   7. Multi-tile stitching over the harbor cell at z13 and z14: every intersecting tile exists and
 *      decodes, geometry is buffered past the tile extent, adjacent tiles share buffered point
 *      features across both axes, and the overlap carries no feature duplicated from both cells.
 *
 * The MVT decoder below is deliberately dependency-free (varint protobuf + the geometry command
 * stream), so the gate runs with the toolchain `check-tools.mjs` already verified.
 */
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

import {
  REPO_ROOT,
  cellExtent,
  cellUsageBand,
  findCellFile,
  gdalEnv,
  resolveGdal,
  resolvePmtiles,
  run,
} from "./tools.mjs";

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

export function lonLatToTile(lon, lat, zoom) {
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
export function runBinary(file, args) {
  const result = spawnSync(file, args, { encoding: "buffer", maxBuffer: 64 * 1024 * 1024 });
  return { status: result.status ?? 1, stdout: result.stdout ?? Buffer.alloc(0), stderr: result.stderr ?? Buffer.alloc(0) };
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
    return { cell, path, extent: cellExtent(gdal, path), band: cellUsageBand(gdal, path) };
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

  // Seam: find the tightest containing pair among the cells (a harbour cell inside an approach
  // cell) — that is the area the archive has to cover without a gap.  A multi-cell archive has
  // several disjoint pairs; picking the overall largest cell (the old rule) fails when the largest
  // cell is in another region.  The tightest containing pair is the hardest seam either way.
  const area = (e) => (e[2] - e[0]) * (e[3] - e[1]);
  const byArea = [...cellPaths].sort((a, b) => area(a.extent) - area(b.extent));
  const containing = [];
  for (const candidate of cellPaths) {
    for (const container of cellPaths) {
      if (candidate === container) continue;
      const [iw, is, ie, inorth] = candidate.extent;
      const [ow, os, oe, on] = container.extent;
      if (iw >= ow - eps && is >= os - eps && ie <= oe + eps && inorth <= on + eps) {
        containing.push({
          inner: candidate,
          outer: container,
          slack: area(container.extent) - area(candidate.extent),
        });
      }
    }
  }
  containing.sort((a, b) => a.slack - b.slack);
  const seamPair = containing[0] ?? null;
  const inner = seamPair?.inner ?? (byArea.length >= 2 ? byArea[0] : null);
  const outer = seamPair?.outer ?? (byArea.length >= 2 ? byArea[byArea.length - 1] : null);
  if (seamPair) {
    const [iw, is, ie, inorth] = inner.extent;
    const [ow, os, oe, on] = outer.extent;
    check(
      `seam: ${inner.cell} lies inside ${outer.cell}`,
      iw >= ow - eps && is >= os - eps && ie <= oe + eps && inorth <= on + eps,
      `${inner.cell} [${inner.extent.join(", ")}] (usage band ${inner.band}) within ` +
        `${outer.cell} [${outer.extent.join(", ")}] (usage band ${outer.band})`,
    );
  } else if (cellPaths.length >= 2) {
    console.log(
      `[SKIP] seam: none of the ${cellPaths.length} cell extents contains another — no containment seam to check`,
    );
  }

  // 4b — multi-tile stitching and overlap.  The harbour cell is the hardest case: its footprint is
  // covered by several tiles at every zoom, and it sits inside the approach cell.  Four measured
  // properties: every tile over the inner cell exists; geometry is buffered past the tile extent
  // (no hard clip at seams); adjacent tiles share buffered point features in both directions; and
  // the overlap carries no feature duplicated from both cells (the higher usage band owns it).
  if (inner) {
    const grid = new Map();
    for (const stitchZoom of [13, 14]) {
      const [w, s, e, n] = inner.extent;
      const [x0, y0] = lonLatToTile(w, n, stitchZoom);
      const [x1, y1] = lonLatToTile(e, s, stitchZoom);
      const missing = [];
      let bytes = 0;
      let features = 0;
      for (let x = x0; x <= x1; x += 1) {
        for (let y = y0; y <= y1; y += 1) {
          const result = runBinary(pmtiles, ["tile", archive, String(stitchZoom), String(x), String(y)]);
          if (result.status !== 0 || result.stdout.length === 0) {
            missing.push(`${stitchZoom}/${x}/${y}`);
            continue;
          }
          const decoded = decodeMvt(result.stdout);
          grid.set(`${stitchZoom}/${x}/${y}`, { zoom: stitchZoom, x, y, decoded });
          bytes += result.stdout.length;
          features += Object.values(decoded).reduce((sum, layer) => sum + layer.features.length, 0);
        }
      }
      const expected = (x1 - x0 + 1) * (y1 - y0 + 1);
      check(
        `adjacent tiles cover ${inner.cell} at z${stitchZoom}`,
        missing.length === 0 && features > 0,
        `${expected - missing.length}/${expected} tile(s) decode — ${features} feature(s), ${bytes} byte(s)` +
          (missing.length ? `; missing: ${missing.join(", ")}` : ""),
      );
    }

    // Buffered geometry: a vertex outside [0, extent] is a feature carried past the tile edge so
    // the neighbouring tile can complete it — no hard clipping at the seam.
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let outside = 0;
    for (const tile of grid.values()) {
      for (const layer of Object.values(tile.decoded)) {
        for (const feature of layer.features) {
          for (const [px, py] of feature.points) {
            minX = Math.min(minX, px);
            maxX = Math.max(maxX, px);
            minY = Math.min(minY, py);
            maxY = Math.max(maxY, py);
            if (px < 0 || px > layer.extent || py < 0 || py > layer.extent) outside += 1;
          }
        }
      }
    }
    check(
      "tile geometry is buffered across the tile seam",
      outside > 0,
      `${outside} vertex/vertices outside the tile extent — x[${minX}, ${maxX}] y[${minY}, ${maxY}]`,
    );

    // Shared buffered point features across adjacent tile pairs, horizontally and vertically.
    const pointSets = (tile) => {
      const perLayer = new Map();
      for (const [layerName, layer] of Object.entries(tile.decoded)) {
        const keys = new Set();
        for (const feature of layer.features) {
          if (feature.points.length !== 1) continue;
          const [px, py] = feature.points[0];
          const [lon, lat] = tilePointToLonLat(px, py, layer.extent, tile.zoom, tile.x, tile.y);
          keys.add(`${JSON.stringify(feature.properties)}@${lon.toFixed(6)},${lat.toFixed(6)}`);
        }
        perLayer.set(layerName, keys);
      }
      return perLayer;
    };
    const shared = { horizontal: 0, vertical: 0 };
    for (const tile of grid.values()) {
      const own = pointSets(tile);
      for (const [dx, dy, direction] of [
        [1, 0, "horizontal"],
        [0, 1, "vertical"],
      ]) {
        const neighbour = grid.get(`${tile.zoom}/${tile.x + dx}/${tile.y + dy}`);
        if (!neighbour) continue;
        const other = pointSets(neighbour);
        for (const [layerName, keys] of own) {
          const otherKeys = other.get(layerName);
          if (!otherKeys) continue;
          for (const key of keys) if (otherKeys.has(key)) shared[direction] += 1;
        }
      }
    }
    check(
      "adjacent tiles share buffered point features across both seams",
      shared.horizontal > 0 && shared.vertical > 0,
      `shared point features — horizontal ${shared.horizontal}, vertical ${shared.vertical}`,
    );

    // Overlap precedence: an exact duplicate (properties + geometry) inside one tile means both
    // cells were tiled into the overlap — the higher usage band must own it.
    const duplicates = [];
    for (const tile of grid.values()) {
      for (const [layerName, layer] of Object.entries(tile.decoded)) {
        const seen = new Set();
        for (const feature of layer.features) {
          const key = `${JSON.stringify(feature.properties)}|${feature.points
            .map(([px, py]) => `${px},${py}`)
            .join(";")}`;
          if (seen.has(key)) duplicates.push(`${layerName} at z${tile.zoom}/${tile.x}/${tile.y}`);
          seen.add(key);
        }
      }
    }
    check(
      `overlap: no duplicated cell features over ${inner.cell}`,
      duplicates.length === 0,
      duplicates.length === 0
        ? `${grid.size} tile(s) over ${inner.cell} carry zero duplicate feature signatures`
        : `${duplicates.length} duplicated feature(s): ${[...new Set(duplicates)].slice(0, 6).join("; ")}`,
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

  // 4 — decode a real mid-zoom tile.  The archive centre can sit over open water (the bounding box
  // of several cells spans the gaps between them), so the metadata centre AND every source cell's
  // centre are probed; each centre tries its four neighbours before concluding the archive has no
  // soundings at this zoom.
  const zoom = args.zoom ?? 13;
  const centres = [];
  if (metadata.center) {
    const [lon, lat] = metadata.center.split(",").map(Number);
    if (Number.isFinite(lon) && Number.isFinite(lat)) centres.push([lon, lat]);
  }
  for (const { extent: [w, s, e, n] } of cellPaths) centres.push([(w + e) / 2, (s + n) / 2]);
  centres.push([(bw + be) / 2, (bs + bn) / 2]);
  let decoded = null;
  let chosen = null;
  for (const [centerLon, centerLat] of centres) {
    const [cx, cy] = lonLatToTile(centerLon, centerLat, zoom);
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
    if (decoded && (decoded.soundg?.features?.length ?? 0) >= 5) break;
  }
  if (!decoded) {
    check(`tile z${zoom} decodes`, false, "no readable tile at any cell centre");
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

