import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error type error without @types/node package
import process from "node:process";
// The dev-port resolver is shared with `scripts/tauri-dev.mjs`; it is plain Node
// ESM with no type declarations, so it is imported without types.
// @ts-expect-error no declaration file for the plain-JS resolver module
import { PREFERRED_PORT, findFreePort } from "./scripts/dev-port.mjs";

const host = process.env.TAURI_DEV_HOST;

/**
 * Development-server port — allocated, never assumed.
 *
 * `scripts/tauri-dev.mjs` picks a free port (preferred-first, then an OS-assigned
 * ephemeral one, `listen(0)`) and exports it as `TMT_DEV_PORT`, which Tauri's
 * `beforeDevCommand` (`npm run dev`) inherits. When that variable is present this
 * config binds exactly that port, and `strictPort` is ON: the port was proven free
 * a moment earlier and the merged Tauri config points `build.devUrl` at it, so a
 * bind failure would mean a genuine race — and failing loudly is the only honest
 * outcome, because Vite silently moving would leave the native window waiting on a
 * URL nobody serves (a hang, which is worse than a crash).
 *
 * With no launcher involved (a bare `npm run dev`) there is no second party to keep
 * in sync, so the port is still probed here and `strictPort` is OFF — which is what
 * makes an occupied 1420 (a lingering test process, say) a non-event.
 */
async function resolveDevPort(): Promise<{ port: number; strict: boolean }> {
  const fromLauncher = Number.parseInt(process.env.TMT_DEV_PORT ?? "", 10);
  if (Number.isInteger(fromLauncher) && fromLauncher > 0) {
    return { port: fromLauncher, strict: true };
  }
  const { port } = await findFreePort(PREFERRED_PORT);
  return { port, strict: false };
}

// https://vite.dev/config/
//
// Single-entry by design: BOTH native windows load this one `index.html` and the one bundle it
// pulls in, and `src/main.tsx` decides which page to paint from the window label plus the
// `?view=settings` marker the Rust spawner appends.  A second HTML entry (`settings.html`) was
// removed because Vite emits it under a nested path while Tauri resolves it at the dist root —
// a guaranteed 404 that presents as a blank white window.
export default defineConfig(async () => {
  const { port, strict } = await resolveDevPort();

  return {
    plugins: [react()],
    // Build assets with relative paths (`./assets/...`) so the packaged Tauri app
    // resolves them against the loaded document under the asset protocol.  An
    // absolute `/assets/...` URL points at the protocol root and 404s in the
    // packaged webview (the documented blank-screen failure).
    base: "./",
    clearScreen: false,
    server: {
      port,
      strictPort: strict,
      host: host || false,
      // HMR rides the dev server's own port.  A second port (`1421`) used to be
      // pinned here, which was one more bindable port to collide with; the socket
      // is only separated for a remote host, and even then Vite's default (same
      // port) is the safer choice.
      hmr: host ? { protocol: "ws", host } : undefined,
      watch: {
        // `src-tauri` is Rust's; `docs-site` is the embedded Docusaurus site —
        // neither its build output nor its node_modules may churn this watcher.
        ignored: ["**/src-tauri/**", "**/docs-site/**"],
      },
    },
    envPrefix: ["VITE_", "TAURI_"],
    build: {
      target: process.env.TAURI_ENV_PLATFORM == "windows" ? "chrome105" : "safari13",
      // A boolean, not "esbuild": Vite 8 transpiles/minifies with oxc, and the legacy
      // esbuild-backed minifier is deprecated and now demands a separately installed `esbuild`
      // package (the build fails with `Cannot find package 'esbuild'` otherwise).
      minify: !process.env.TAURI_ENV_DEBUG,
      sourcemap: !!process.env.TAURI_ENV_DEBUG,
    },
  };
});
