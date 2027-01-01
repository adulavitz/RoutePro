/**
 * Tool resolution for the chart pipeline (`scripts/chart-pipeline/*.mjs`).
 *
 * The sandbox needs two native binaries — GDAL's `ogr2ogr`/`ogrinfo` and the `pmtiles` CLI — and
 * they may live on `PATH` or in this repository's own (gitignored) `.tools/` directory, because the
 * sandbox machine has no administrator rights to run an MSI and must not require any.
 *
 * Both lookups and the GDAL environment live here once: two scripts resolving the same tool
 * differently is how one of them ends up running an older GDAL than the one that was verified.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Lowest GDAL this pipeline may run.  See `GDAL_FLOOR` below for why it is not 3.8. */
export const GDAL_FLOOR = [3, 11];

/**
 * GDAL 3.8 introduced the PMTiles *write* driver, but 3.11.0 fixed a crash in the writer when
 * translating **GeoPackage** → PMTiles (OSGeo/gdal#10199) — which is exactly the translation this
 * pipeline performs.  A floor of 3.8 would therefore be true and insufficient.
 */
export const GDAL_FLOOR_REASON =
  "PMTiles write exists since 3.8, but the GeoPackage -> PMTiles writer crash was fixed in 3.11.0";

/** Locates an executable on PATH (Windows `where`, POSIX `which`). */
function onPath(name) {
  const probe = process.platform === "win32" ? "where" : "which";
  const result = spawnSync(probe, [name], { encoding: "utf8" });
  if (result.status !== 0) return null;
  const first = (result.stdout || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  return first && existsSync(first) ? first : null;
}

/** The portable GDAL tree, when the sandbox extracted one instead of installing an MSI. */
function portableGdalRoot() {
  const fromEnv = process.env.RP_GDAL_ROOT;
  const candidate = fromEnv ? resolve(fromEnv) : join(REPO_ROOT, ".tools", "gdal");
  return existsSync(join(candidate, "bin")) ? candidate : null;
}

/**
 * Environment every GDAL process must run with.
 *
 * The portable distribution keeps its data files beside the binaries (`bin/gdal-data`,
 * `bin/proj9/SHARE`) and its apps one level down (`bin/gdal/apps`), so neither `GDAL_DATA` nor
 * `PROJ_LIB` is inherited from the machine — a missing `GDAL_DATA` is what makes the S-57 driver
 * report "failed to open s57objectclasses.csv".  Mirrors the distribution's own `SDKShell.bat`.
 */
export function gdalEnv(root = portableGdalRoot()) {
  if (!root) return { ...process.env };
  const extraPath = [
    join(root, "bin", "gdal", "apps"),
    join(root, "bin", "proj9", "apps"),
    join(root, "bin"),
  ];
  return {
    ...process.env,
    PATH: [...extraPath, process.env.PATH ?? ""].join(process.platform === "win32" ? ";" : ":"),
    GDAL_DATA: join(root, "bin", "gdal-data"),
    GDAL_DRIVER_PATH: join(root, "bin", "gdal", "plugins"),
    PROJ_LIB: join(root, "bin", "proj9", "SHARE"),
  };
}

/**
 * Resolves `ogr2ogr` and `ogrinfo`.
 *
 * @returns {{ ogr2ogr: string, ogrinfo: string, root: string | null, source: "path" | "portable" }}
 */
export function resolveGdal() {
  const portable = portableGdalRoot();
  const exe = process.platform === "win32" ? ".exe" : "";
  if (portable) {
    const apps = join(portable, "bin", "gdal", "apps");
    const ogr2ogr = join(apps, `ogr2ogr${exe}`);
    const ogrinfo = join(apps, `ogrinfo${exe}`);
    if (existsSync(ogr2ogr) && existsSync(ogrinfo)) {
      return { ogr2ogr, ogrinfo, root: portable, source: "portable" };
    }
  }
  const ogr2ogr = onPath("ogr2ogr");
  const ogrinfo = onPath("ogrinfo");
  if (ogr2ogr && ogrinfo) return { ogr2ogr, ogrinfo, root: null, source: "path" };
  throw new Error(
    "GDAL was not found. Install GDAL >= 3.11 (e.g. `winget install GISInternals.GDAL` from an " +
      "elevated shell, or extract release-1944-x64-gdal-3-12-1-mapserver-8-6-0.zip into " +
      ".tools/gdal so that .tools/gdal/bin/gdal/apps/ogr2ogr.exe exists).",
  );
}

/** Resolves the `pmtiles` CLI (PATH first, then the sandbox's `.tools/pmtiles` download). */
export function resolvePmtiles() {
  const onPathHit = onPath("pmtiles");
  if (onPathHit) return onPathHit;
  const exe = process.platform === "win32" ? ".exe" : "";
  const local = join(REPO_ROOT, ".tools", "pmtiles", `pmtiles${exe}`);
  if (existsSync(local)) return local;
  throw new Error(
    "The pmtiles CLI was not found. Download go-pmtiles for this platform and put it on PATH, " +
      "or extract the release binary to .tools/pmtiles/pmtiles.exe.",
  );
}

/** Runs a binary and returns the combined output plus its exit status (never throws on non-zero). */
export function run(file, args, options = {}) {
  const result = spawnSync(file, args, {
    encoding: "utf8",
    env: options.env ?? process.env,
    cwd: options.cwd ?? REPO_ROOT,
    maxBuffer: 64 * 1024 * 1024,
  });
  return {
    status: result.status ?? (result.error ? 1 : 0),
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? result.error?.message ?? "",
    error: result.error ?? null,
  };
}

/**
 * Scans every captured GDAL call for the tiler's clipping notices.
 *
 * GDAL's clipping notices are the one failure the archive itself does not show: a tile over
 * MAX_SIZE is written with reduced precision or dropped features, and nothing else records it.
 * Shared so the chart converter and the backdrop builder cannot disagree about what "clean" means.
 */
export function scanClipNotices(gdalLog) {
  const notices = gdalLog.flatMap((entry) =>
    entry.text
      .split(/\r?\n/)
      .filter((line) => /MAX_SIZE|MAX_FEATURES|reduced precision|discard/i.test(line))
      .map((line) => line.trim()),
  );
  return [...new Set(notices)];
}

/** Parses the `GDAL X.Y.Z` version banner. */
export function parseGdalVersion(text) {
  const match = /GDAL (\d+)\.(\d+)(?:\.(\d+))?/i.exec(text);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)];
}

/** True when `version` is at least the pipeline floor. */
export function meetsGdalFloor(version) {
  if (!version) return false;
  const [major, minor] = version;
  if (major !== GDAL_FLOOR[0]) return major > GDAL_FLOOR[0];
  return minor >= GDAL_FLOOR[1];
}

/**
 * Finds `<CELL>.000` anywhere under `<scratch>/enc/<CELL>/` — the cell's base file, wherever the
 * archive was extracted.
 *
 * Shared by the converter and the validator: two copies of a directory walk are two places for the
 * "which cell file did we actually read?" question to get different answers.
 */
export function findCellFile(scratch, cell) {
  return findCellFileIn(join(scratch, "enc", cell), cell);
}

/**
 * Finds `<CELL>.000` anywhere under an explicit directory — used by `convert-enc.mjs --bundle`
 * (the app's extracted source cache) and by `findCellFile` for the scratch tree.
 */
export function findCellFileIn(rootDir, cell) {
  const wanted = `${cell}.000`.toUpperCase();
  const stack = [rootDir];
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

/**
 * Dataset extent of a vector dataset, read from the driver's own `Extent:` line.
 *
 * Shared by the archive gate, the backdrop gate and the converter's usage-band precedence pass, so
 * "which cell covers what" has one source and cannot disagree between building and validating.
 */
export function cellExtent(gdal, path) {
  const info = run(gdal.ogrinfo, ["-so", "-al", path], { env: gdalEnv(gdal.root) });
  const match = /Extent: \((-?[\d.]+), (-?[\d.]+)\) - \((-?[\d.]+), (-?[\d.]+)\)/.exec(
    `${info.stdout}${info.stderr}`,
  );
  if (!match) throw new Error(`no Extent line for ${path}`);
  return match.slice(1, 5).map(Number);
}

/**
 * S-57 usage band (`DSID_INTU`) of one cell, read from its `DSID` layer.
 *
 * 1 overview … 4 approach, 5 harbour, 6 berthing: a higher band is a larger-scale chart and
 * supersedes a lower band where their cell extents overlap.  Read from the cell's own record
 * rather than parsed from the file name.
 */
export function cellUsageBand(gdal, path) {
  const info = run(gdal.ogrinfo, ["-al", "-q", path, "DSID"], { env: gdalEnv(gdal.root) });
  const match = /DSID_INTU \(Integer\) = (\d+)/.exec(`${info.stdout}${info.stderr}`);
  if (!match) throw new Error(`no DSID_INTU value in ${path}`);
  return Number(match[1]);
}

/**
 * The cell's S-57 datum codes from its `DSID` layer: `DSID_SDAT` (sounding datum) and `DSID_VDAT`
 * (vertical datum).  Both are S-57 **enumeration codes**, so they are reported as codes (`SDAT 2`,
 * `VDAT 24`) and never translated to a name this repository cannot verify — a caller that can read
 * the cell's `M_SDAT` text (`INFORM`) has a better source.  `null` when the driver exposes neither;
 * `0` is S-57's "unknown" and is dropped.
 */
export function cellDatumCodes(gdal, path) {
  const info = run(gdal.ogrinfo, ["-al", "-q", path, "DSID"], { env: gdalEnv(gdal.root) });
  const text = `${info.stdout}${info.stderr}`;
  const code = (name) => {
    const match = new RegExp(`${name} \\(Integer\\) = (\\d+)`).exec(text);
    const value = match ? Number(match[1]) : 0;
    return value > 0 ? value : null;
  };
  return { sounding: code("DSID_SDAT"), vertical: code("DSID_VDAT") };
}
