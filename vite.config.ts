import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error type error without @types/node package
import process from "node:process";
// @ts-expect-error type error without @types/node package
import { existsSync } from "node:fs";
// @ts-expect-error type error without @types/node package
import { join } from "node:path";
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

/**
 * Development-only: resolve the embedded documentation's directory routes.
 *
 * Vite's public-directory middleware serves files, not directory indexes, so a request for
 * `/docs/user-help/` never reaches `public/docs/user-help/index.html` — it falls through to the
 * SPA fallback, which answers with the application's own `index.html`.  The Documentation window
 * then renders a second **dashboard** instead of Docusaurus, with no error anywhere to explain it.
 * The packaged build has no such gap: Tauri's asset resolver tries `path` → `path.html` →
 * `path/index.html`.
 *
 * This mirrors that resolution for the `/docs/` namespace — and only for it, and only for
 * extension-less routes, because `/docs/assets/…` are files the public middleware already serves.
 * The *request* url is rewritten; the visible pathname (which Docusaurus's router reads, and which
 * the trailing-slash rule exists to preserve) is untouched.
 */
function docsDevRoutes(): Plugin {
  return {
    name: "tmt-docs-dev-routes",
    apply: "serve",
    configureServer(server) {
      const publicDir = server.config.publicDir;
      // Registered directly in `configureServer`, which runs *before* Vite's internal
      // middlewares: the rewrite has to happen before the public middleware and the SPA fallback.
      server.middlewares.use((req: { url?: string }, _res: unknown, next: () => void) => {
        const url = (req.url ?? "").split("?")[0];
        if (!url.startsWith("/docs/") || /\.[a-z0-9]+$/i.test(url)) return next();
        const index = `${url.endsWith("/") ? url : `${url}/`}index.html`;
        // A route the bundle does not have is Docusaurus's own 404 page, never the app.
        req.url = existsSync(join(publicDir, index)) ? index : "/docs/404.html";
        next();
      });
    },
  };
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
    plugins: [react(), docsDevRoutes()],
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
