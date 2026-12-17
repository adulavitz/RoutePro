/**
 * Dev-server port allocation — the single owner of the port decision.
 *
 * Why this file exists: a port literal that appears in more than one place is
 * duplicated knowledge, and duplicated knowledge drifts. `vite.config.ts`,
 * `tauri.conf.json` and the HMR socket all used to carry their own copy of "1420",
 * so an occupied port did not produce a clean error — Vite moved on, Tauri kept
 * waiting on the port it had been told about, and the window never loaded.
 *
 * The rule (see `.cline/rules/dynamic-port-binding.md`): a port is allocated ONCE,
 * by the side that needs it, and injected into every other party. Nothing else in
 * this repository may hardcode a bindable port.  This module owns both halves of
 * that contract — choosing the port, and writing the configuration that pins Tauri's
 * `build.devUrl` to it — so the launcher (`scripts/tauri-dev.mjs`) has nothing to
 * decide.
 *
 * Pure `node:` builtins on purpose: the launcher scripts must run before any
 * dependency is installed, including in a fresh clone.
 */
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

/** The port the ecosystem expects for a Vite/Tauri dev server. */
export const PREFERRED_PORT = 1420;
/** Consecutive ports probed after the preferred one before falling back to the OS. */
export const PORT_ATTEMPTS = 10;
/**
 * Loopback families a port is checked against, and the reason this is a list.
 *
 * Vite's default host is `localhost`, which on a Windows machine routinely resolves
 * to `::1` (IPv6) while a probe that only tests `127.0.0.1` reports the port as free.
 * That is not theoretical: it was measured — a dev server was serving
 * `http://localhost:1420` while `127.0.0.1:1420` refused the connection, so a
 * single-family probe would have handed 1420 to a second server, which would then
 * have failed to bind.  A port is free only when *every* loopback address a
 * `localhost` bind might choose is free.
 */
const LOOPBACK_HOSTS = ["127.0.0.1", "::1"];

/**
 * `"free"` when a listener binds and releases, `"busy"` when something already holds
 * it, `"unsupported"` when this host cannot be bound at all (a machine with IPv6
 * disabled, say) — which is not the same answer as "occupied".
 */
function attemptBind(port, host) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.unref();
    probe.once("error", (error) => {
      const held = error.code === "EADDRINUSE" || error.code === "EACCES";
      resolve(held ? "busy" : "unsupported");
    });
    probe.listen({ port, host }, () => {
      probe.close(() => resolve("free"));
    });
  });
}

/**
 * True when a listener can be bound on `port` right now, on every loopback family.
 *
 * Bind-and-release rather than a connect probe: `EADDRINUSE` is the exact failure
 * the dev server would hit, and a connect probe cannot distinguish "free" from
 * "bound but not answering".
 */
export async function isPortFree(port, hosts = LOOPBACK_HOSTS) {
  for (const host of hosts) {
    // eslint-disable-next-line no-await-in-loop -- allocation is inherently sequential
    const verdict = await attemptBind(port, host);
    if (verdict === "busy") return false;
  }
  return true;
}

/**
 * Asks the operating system for an ephemeral port by binding port `0`, then releases
 * it and returns the number it assigned.
 *
 * Port 0 is the OS's own allocator: it cannot collide with anything already
 * listening, including another copy of this application. This is the same mechanism
 * the Rust side documents for auxiliary servers — allocate, inject, and let the value
 * die with the process.  The assigned port is re-checked across loopback families
 * because the OS picks it for one family at a time.
 */
export async function ephemeralPort(host = LOOPBACK_HOSTS[0]) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    // eslint-disable-next-line no-await-in-loop -- allocation is inherently sequential
    const candidate = await new Promise((resolve, reject) => {
      const probe = net.createServer();
      probe.unref();
      probe.once("error", reject);
      probe.listen({ port: 0, host }, () => {
        const address = probe.address();
        const port = typeof address === "object" && address ? address.port : 0;
        probe.close(() => resolve(port));
      });
    });
    // eslint-disable-next-line no-await-in-loop -- see above
    if (candidate > 0 && (await isPortFree(candidate))) return candidate;
  }
  throw new Error("no free ephemeral loopback port could be reserved");
}

/**
 * Preferred-first allocation: probe `preferred … preferred + attempts - 1` across
 * every loopback family, then fall back to an OS-assigned ephemeral port.
 *
 * @returns {Promise<{port: number, ephemeral: boolean}>}
 */
export async function findFreePort(preferred = PREFERRED_PORT, attempts = PORT_ATTEMPTS) {
  for (let offset = 0; offset < attempts; offset += 1) {
    const candidate = preferred + offset;
    // eslint-disable-next-line no-await-in-loop -- allocation is inherently sequential
    if (await isPortFree(candidate)) {
      return { port: candidate, ephemeral: false };
    }
  }
  return { port: await ephemeralPort(), ephemeral: true };
}

/** The URL Tauri must be pointed at for a given port. */
export function devUrlFor(port, host = "localhost") {
  return `http://${host}:${port}`;
}

/**
 * The development Content-Security-Policy, derived from the allocated port (Rule 9).
 *
 * It is the production policy plus exactly what the dev server needs and nothing more:
 * `'unsafe-inline'` scripts (the React refresh preamble is injected inline), the dev origin and its
 * HMR socket in `connect-src`.  Everything else — no external `http(s)` origin, `worker-src 'self'
 * blob:` for the MapLibre worker, `ipc:` / `http://ipc.localhost` for Tauri's bridge — is the same
 * as the shipped policy, so a CSP violation in development is a real one.
 */
export function devCspFor(port) {
  const origin = `http://localhost:${port}`;
  const socket = `ws://localhost:${port}`;
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' asset: http://asset.localhost data: blob:",
    "font-src 'self' data:",
    `connect-src ipc: http://ipc.localhost ${origin} ${socket}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
  ].join("; ");
}

/**
 * Writes the Tauri configuration overlay that pins `build.devUrl` to `port` and sets the
 * development CSP, and returns the file path.
 *
 * `tauri dev --config <file>` merges this object onto `tauri.conf.json`, so the runtime is pointed at
 * the port that was proven free a moment ago without a single port literal entering the tracked
 * configuration.  The file lives in `.dev/` (gitignored) rather than `src-tauri/` on purpose: Tauri
 * watches its own directory, and a generated file appearing under it is a needless restart risk.
 */
export function writeDevConfig(repoRoot, port) {
  const directory = path.join(repoRoot, ".dev");
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, "tauri-dev-config.json");
  const overlay = {
    build: { devUrl: devUrlFor(port) },
    app: { security: { devCsp: devCspFor(port) } },
  };
  fs.writeFileSync(file, `${JSON.stringify(overlay, null, 2)}\n`);
  return file;
}
