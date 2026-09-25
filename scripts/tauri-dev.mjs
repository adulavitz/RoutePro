/**
 * Collision-proof `tauri dev` (`npm run tauri:dev`).
 *
 * The problem this closes: `tauri dev` reads `build.devUrl` from configuration
 * before it starts anything, while Vite decides its own port. When the two
 * disagree — a lingering dev server holding 1420, Vite silently moving to 1421 —
 * Tauri waits forever on a URL nobody is serving and the window never paints.
 *
 * So the port is allocated HERE, once, and injected into both sides:
 *
 *   • `TMT_DEV_PORT` in the environment → inherited by Tauri's `beforeDevCommand`
 *     (`npm run dev`) → read by `vite.config.ts`, which then binds exactly that port
 *     with `strictPort` on (the port was proven free moments earlier, so a bind
 *     failure would be a genuine race and must fail loudly rather than hang).
 *
 *   • the configuration overlay from `writeDevConfig` → `tauri dev --config <file>`
 *     → `build.devUrl` points at the same port. `tauri.conf.json` keeps 1420 purely
 *     as the default for a plain `tauri dev`.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ensureBundle } from "./docs-build.mjs";
import { PREFERRED_PORT, findFreePort, devUrlFor, writeDevConfig } from "./dev-port.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLI = path.join(REPO_ROOT, "node_modules", "@tauri-apps", "cli", "tauri.js");

const { port, ephemeral } = await findFreePort(PREFERRED_PORT);
console.log(
  ephemeral
    ? `[port] ${PREFERRED_PORT}-${PREFERRED_PORT + 9} are all busy — using the OS-assigned port ${port}`
    : `[port] dev server → 127.0.0.1:${port}`,
);

// The Documentation window loads from the dev server's `public/` directory in
// development, so the bundle has to exist before the server answers.
ensureBundle();

if (!fs.existsSync(CLI)) {
  console.error(
    `[port] the Tauri CLI is not installed at ${path.relative(REPO_ROOT, CLI)} — run npm install first.`,
  );
  process.exit(1);
}

const override = writeDevConfig(REPO_ROOT, port);
console.log(`[port] build.devUrl pinned to ${devUrlFor(port)} via ${path.relative(REPO_ROOT, override)}`);

const child = spawn(process.execPath, [CLI, "dev", "--config", override], {
  cwd: REPO_ROOT,
  stdio: "inherit",
  env: { ...process.env, TMT_DEV_PORT: String(port) },
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}

child.on("error", (error) => {
  console.error(`[port] could not start the Tauri CLI: ${error.message}`);
  process.exitCode = 1;
});

child.on("exit", (code, signal) => {
  process.exitCode = code ?? (signal ? 1 : 0);
});
