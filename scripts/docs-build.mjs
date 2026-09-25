/**
 * Documentation bundle pipeline — `docs-site/` → `public/docs/`.
 *
 * The embedded documentation is a separate build target (Docusaurus), so this
 * script is the single seam between it and the application build:
 *
 *   1. ensure the docs toolchain is installed (`docs-site/node_modules`)
 *   2. run the token-parity gate — the site's palette mirror must match
 *      `src/styles/theme.css` exactly, or the build stops here
 *   3. `docusaurus build` → `docs-site/build/**`
 *   4. copy that output into `public/docs/**`, wiping stale output first
 *
 * Vite then copies `public/docs` into `dist/docs`, and Tauri embeds `dist/` into
 * the binary — which is why `npm run build` runs this FIRST.
 *
 * Usage:
 *   node scripts/docs-build.mjs              always build
 *   node scripts/docs-build.mjs --if-stale   build only when sources are newer
 *
 * `TMT_SKIP_DOCS=1` skips the step with an explicit, loud message. That hatch
 * exists for a deliberately documentation-less dev loop; it is never a silent
 * fallback, and it does not exist for `npm run build`.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SITE_DIR = path.join(REPO_ROOT, "docs-site");
const BUILD_DIR = path.join(SITE_DIR, "build");
const TARGET_DIR = path.join(REPO_ROOT, "public", "docs");
const PARITY_SCRIPT = path.join(REPO_ROOT, "scripts", "check-token-parity.mjs");
/** Files whose timestamp decides staleness, in addition to the two source trees. */
const SITE_SOURCES = [
  path.join(SITE_DIR, "docs"),
  path.join(SITE_DIR, "src"),
  path.join(SITE_DIR, "static"),
  path.join(SITE_DIR, "docusaurus.config.ts"),
  path.join(SITE_DIR, "sidebars.ts"),
  path.join(SITE_DIR, "package.json"),
  path.join(REPO_ROOT, "src", "styles", "theme.css"),
];

function fail(message) {
  console.error(`\n[docs] ${message}`);
  process.exit(1);
}

/** `npm` on Windows is `npm.cmd`, so every invocation goes through the shell. */
function runNpm(args, label) {
  const result = spawnSync("npm", args, { cwd: REPO_ROOT, stdio: "inherit", shell: true });
  if (result.status !== 0) {
    fail(`${label} failed (exit code ${result.status ?? "unknown"}).`);
  }
}

function newestMtime(target) {
  if (!fs.existsSync(target)) return 0;
  const stats = fs.statSync(target);
  if (!stats.isDirectory()) return stats.mtimeMs;
  let newest = stats.mtimeMs;
  for (const entry of fs.readdirSync(target)) {
    newest = Math.max(newest, newestMtime(path.join(target, entry)));
  }
  return newest;
}

/** True until a bundle exists, or when any documentation source is newer than it. */
export function isBundleStale() {
  const bundle = path.join(TARGET_DIR, "index.html");
  if (!fs.existsSync(bundle)) return true;
  const bundled = fs.statSync(bundle).mtimeMs;
  return SITE_SOURCES.some((source) => newestMtime(source) > bundled);
}

/** Copies the built site into `public/docs`, reporting what moved. */
function syncBundle() {
  if (!fs.existsSync(path.join(BUILD_DIR, "index.html"))) {
    fail(`docs-site/build/index.html is missing — the Docusaurus build produced nothing.`);
  }
  fs.rmSync(TARGET_DIR, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(TARGET_DIR), { recursive: true });
  fs.cpSync(BUILD_DIR, TARGET_DIR, { recursive: true });

  let files = 0;
  let bytes = 0;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else {
        files += 1;
        bytes += fs.statSync(full).size;
      }
    }
  };
  walk(TARGET_DIR);
  console.log(
    `[docs] bundled ${files} file(s), ${(bytes / 1024 / 1024).toFixed(2)} MB → public/docs`,
  );
}

/** Installs the docs toolchain on first use, so a fresh clone needs one command. */
function ensureToolchain() {
  const marker = path.join(SITE_DIR, "node_modules", "@docusaurus", "core", "package.json");
  if (fs.existsSync(marker)) return;
  console.log("[docs] docs-site dependencies are not installed — installing them now…");
  runNpm(["install", "--prefix", "docs-site", "--no-audit", "--no-fund"], "docs-site install");
  if (!fs.existsSync(marker)) {
    fail("docs-site install reported success but @docusaurus/core is still missing.");
  }
}

/** Palette gate: a drifted mirror would silently restyle the documentation. */
function checkTokenParity() {
  const result = spawnSync(process.execPath, [PARITY_SCRIPT], {
    cwd: REPO_ROOT,
    stdio: "inherit",
  });
  if (result.status !== 0) fail("token parity gate failed — fix the docs mirror first.");
}

/** Full pipeline. Throws nothing: every failure exits with the real reason printed. */
export function buildBundle() {
  if (process.env.TMT_SKIP_DOCS === "1") {
    console.warn("[docs] SKIPPED — TMT_SKIP_DOCS=1 is set, so public/docs may be stale.");
    return;
  }
  ensureToolchain();
  checkTokenParity();
  runNpm(["run", "build", "--prefix", "docs-site"], "docusaurus build");
  syncBundle();
}

/** Used by the dev entry points: rebuild only when a source is newer. */
export function ensureBundle() {
  if (!isBundleStale()) {
    console.log("[docs] bundle is up to date — skipping rebuild.");
    return;
  }
  buildBundle();
}

// ------------------------------------------------------------------ CLI ----
const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  if (process.argv.includes("--if-stale")) ensureBundle();
  else buildBundle();
}
