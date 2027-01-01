/**
 * PMTiles v3 tileset-metadata read/patch — the one place the conversion pipeline can write a key
 * GDAL's PMTiles writer does not accept as a creation option (A1: the cell's sounding datum).
 *
 * GDAL builds the metadata JSON itself (`name`, `description`, `vector_layers`, per-layer zooms) and
 * offers no option for extra keys, so the pipeline patches the finished archive instead.  The PMTiles
 * v3 layout makes that safe: the header is a fixed 127 bytes, the metadata section sits after the
 * root directory and before the leaf directories and tile data, and every directory's run offsets
 * are **relative to `tile_data_offset`**.  Growing the metadata section therefore only shifts the two
 * sections after it and the two header offsets that name them — no directory entry changes.
 *
 * The section is compressed with the header's own `internal_compression`, so the patch re-encodes it
 * the same way.  A file whose header is not v3, or whose sections do not fit the declared offsets, is
 * refused rather than rewritten (a corrupt archive must fail loudly, not quietly lose tiles).
 */
import { copyFileSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";

const HEADER_LENGTH = 127;
const MAGIC = "PMTiles";

/** The header fields the patch needs, read from the fixed 127-byte v3 header. */
export function readPmtilesHeader(bytes) {
  if (bytes.length < HEADER_LENGTH || bytes.subarray(0, 7).toString("latin1") !== MAGIC) {
    throw new Error("not a PMTiles file (bad magic or truncated header)");
  }
  const version = bytes[7];
  if (version !== 3) {
    throw new Error(`unsupported PMTiles spec version ${version} — this patch handles v3 only`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u64 = (offset) => Number(view.getBigUint64(offset, true));
  // v3 header layout: magic(7) version(1), then eleven u64 sections/counters from byte 8, then
  // clustered(96), internal_compression(97), tile_compression(98), tile_type(99), zooms(100-101),
  // bounds(102-117), centre(118-126).
  return {
    internalCompression: bytes[97],
    tileCompression: bytes[98],
    tileType: bytes[99],
    rootOffset: u64(8),
    rootLength: u64(16),
    metadataOffset: u64(24),
    metadataLength: u64(32),
    leafOffset: u64(40),
    leafLength: u64(48),
    tileDataOffset: u64(56),
    tileDataLength: u64(64),
  };
}

function decodeSection(section, internalCompression) {
  // 1 = none, 2 = gzip (the two this pipeline writes).
  if (internalCompression === 1) return section;
  if (internalCompression === 2) return gunzipSync(section);
  throw new Error(`unsupported internal compression ${internalCompression}`);
}

function encodeSection(section, internalCompression) {
  if (internalCompression === 1) return section;
  if (internalCompression === 2) return gzipSync(section);
  throw new Error(`unsupported internal compression ${internalCompression}`);
}

/** The tileset metadata JSON of an archive, parsed. */
export function readPmtilesMetadata(path) {
  const bytes = readFileSync(path);
  const header = readPmtilesHeader(bytes);
  const section = bytes.subarray(
    header.metadataOffset,
    header.metadataOffset + header.metadataLength,
  );
  return JSON.parse(decodeSection(section, header.internalCompression).toString("utf8"));
}

/**
 * Merges `fields` into an archive's tileset metadata JSON and writes the archive back.
 * Answers what it wrote, or `null` when every field was already equal (no rewrite, no byte churn).
 * Empty/undefined values are dropped — a key is written only when something real is known.
 */
export function patchPmtilesMetadata(path, fields) {
  const wanted = Object.fromEntries(
    Object.entries(fields).filter(([, value]) => typeof value === "string" && value.trim() !== ""),
  );
  if (Object.keys(wanted).length === 0) return null;
  const bytes = readFileSync(path);
  const header = readPmtilesHeader(bytes);
  const metadataOffset = header.metadataOffset;
  const metadataEnd = metadataOffset + header.metadataLength;
  if (
    metadataEnd > bytes.length ||
    metadataOffset < HEADER_LENGTH ||
    header.rootOffset + header.rootLength > metadataOffset ||
    header.leafOffset < metadataEnd ||
    header.tileDataOffset < header.leafOffset
  ) {
    throw new Error("the archive's declared sections do not fit its bytes — refusing to patch it");
  }
  const metadata = JSON.parse(
    decodeSection(bytes.subarray(metadataOffset, metadataEnd), header.internalCompression).toString(
      "utf8",
    ),
  );
  const changed = Object.keys(wanted).filter((key) => metadata[key] !== wanted[key]);
  if (changed.length === 0) return null;
  const merged = { ...metadata, ...wanted };
  const encoded = encodeSection(Buffer.from(JSON.stringify(merged), "utf8"), header.internalCompression);
  const delta = encoded.length - header.metadataLength;

  const out = Buffer.alloc(bytes.length + delta);
  bytes.copy(out, 0, 0, metadataOffset);
  encoded.copy(out, metadataOffset);
  bytes.copy(out, metadataOffset + encoded.length, metadataEnd);
  // Only the two sections after the metadata move, and only the header offsets that name them.
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setBigUint64(32, BigInt(encoded.length), true);
  view.setBigUint64(40, BigInt(header.leafOffset + delta), true);
  view.setBigUint64(56, BigInt(header.tileDataOffset + delta), true);
  // Written beside the archive and renamed over it: a crash mid-write leaves the previous archive
  // intact instead of a half-patched one at the final name (same volume, so the rename is atomic).
  const temporary = `${path}.patching`;
  writeFileSync(temporary, out);
  renameSync(temporary, path);
  return merged;
}

/** A minimal v3 archive for the self-test: header, root directory, metadata, leaf, tile data. */
function syntheticArchive(metadata) {
  const root = Buffer.from([0x01, 0x02, 0x03]);
  const leaf = Buffer.from([0x04, 0x05]);
  const tiles = Buffer.from("tile-bytes-0");
  const encoded = gzipSync(Buffer.from(JSON.stringify(metadata), "utf8"));
  const header = Buffer.alloc(HEADER_LENGTH);
  header.write(MAGIC, 0, "latin1");
  header[7] = 3;
  header[97] = 2; // internal compression: gzip
  header[98] = 2; // tile compression: gzip
  header[99] = 6; // tile type: MLT
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const rootOffset = HEADER_LENGTH;
  const metadataOffset = rootOffset + root.length;
  const leafOffset = metadataOffset + encoded.length;
  const tileDataOffset = leafOffset + leaf.length;
  view.setBigUint64(8, BigInt(rootOffset), true);
  view.setBigUint64(16, BigInt(root.length), true);
  view.setBigUint64(24, BigInt(metadataOffset), true);
  view.setBigUint64(32, BigInt(encoded.length), true);
  view.setBigUint64(40, BigInt(leafOffset), true);
  view.setBigUint64(48, BigInt(leaf.length), true);
  view.setBigUint64(56, BigInt(tileDataOffset), true);
  view.setBigUint64(64, BigInt(tiles.length), true);
  return {
    root,
    leaf,
    tiles,
    bytes: Buffer.concat([header, root, encoded, leaf, tiles]),
  };
}

/** Asserts the patch contract.  Run directly: `node scripts/chart-pipeline/pmtiles-metadata.mjs`. */
export function selfTest(realArchive) {
  const fixture = syntheticArchive({ name: "before", vector_layers: [{ id: "depare" }] });
  const dir = mkdtempSync(join(tmpdir(), "pmtiles-meta-"));
  const path = join(dir, "fixture.pmtiles");
  writeFileSync(path, fixture.bytes);
  const merged = patchPmtilesMetadata(path, {
    sounding_datum: "Mean Low Gulf (MLG)",
    vertical_datum: "",
  });
  if (!merged || merged.sounding_datum !== "Mean Low Gulf (MLG)") {
    throw new Error("the patch did not write the datum");
  }
  if ("vertical_datum" in merged) throw new Error("a blank value must be dropped, not written");
  const after = readFileSync(path);
  const header = readPmtilesHeader(after);
  const metadata = readPmtilesMetadata(path);
  if (metadata.sounding_datum !== "Mean Low Gulf (MLG)" || metadata.name !== "before") {
    throw new Error("the metadata did not survive the patch");
  }
  if (header.rootOffset !== HEADER_LENGTH) throw new Error("the root directory moved");
  if (after.subarray(header.rootOffset, header.rootOffset + header.rootLength).compare(fixture.root) !== 0) {
    throw new Error("the root directory bytes changed");
  }
  if (after.subarray(header.leafOffset, header.leafOffset + header.leafLength).compare(fixture.leaf) !== 0) {
    throw new Error("the leaf directories bytes changed");
  }
  if (
    after
      .subarray(header.tileDataOffset, header.tileDataOffset + header.tileDataLength)
      .compare(fixture.tiles) !== 0
  ) {
    throw new Error("the tile data bytes changed");
  }
  if (patchPmtilesMetadata(path, { sounding_datum: "Mean Low Gulf (MLG)" }) !== null) {
    throw new Error("an unchanged patch must not rewrite the archive");
  }
  if (realArchive) {
    const copy = join(dir, "real.pmtiles");
    copyFileSync(realArchive, copy);
    const before = readPmtilesMetadata(copy);
    const realBytes = readFileSync(copy);
    const realHeader = readPmtilesHeader(realBytes);
    const tilesBefore = realBytes.subarray(
      realHeader.tileDataOffset,
      realHeader.tileDataOffset + Math.min(realHeader.tileDataLength, 4096),
    );
    patchPmtilesMetadata(copy, { sounding_datum: "SELF-TEST DATUM" });
    const patched = readFileSync(copy);
    const patchedHeader = readPmtilesHeader(patched);
    const tilesAfter = patched.subarray(
      patchedHeader.tileDataOffset,
      patchedHeader.tileDataOffset + Math.min(patchedHeader.tileDataLength, 4096),
    );
    if (tilesBefore.compare(tilesAfter) !== 0) throw new Error("real archive tile bytes changed");
    if (readPmtilesMetadata(copy).sounding_datum !== "SELF-TEST DATUM") {
      throw new Error("the real archive metadata was not patched");
    }
    // Restoring is not a goal — the fixture is a copy in the temp dir; name what it was.
    console.log(`real archive check: ${JSON.stringify(Object.keys(before))} → patched copy only`);
  }
  // The fixtures live in a temp directory the self-test created; leave no debris behind.
  rmSync(dir, { recursive: true, force: true });
  console.log("pmtiles-metadata self-test: ok");
  return true;
}

if (process.argv[1] && process.argv[1].endsWith("pmtiles-metadata.mjs")) {
  selfTest(process.argv[2]);
}
