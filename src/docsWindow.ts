/**
 * docsWindow.ts — the embedded Documentation window.
 *
 * A front-end front door for `src-tauri/src/docs_window.rs`, kept separate from
 * `fileOps.ts` because it is a window concern, not a disk one.  The window itself is
 * created, themed and destroyed by Rust (Rule 6: runtime spawning, never
 * `app.windows`), and the site it shows is compiled into the binary — so this module
 * neither knows nor needs a port, a server or a filesystem path.
 */
import { isTauriRuntime, safeInvokeDetailed } from "./ipc";
import { logError, logInfo } from "./logging";
import type { Attempt } from "./types";

/**
 * The two documentation paths the site ships, mirroring `routeBasePath` trees in
 * `docs-site/sidebars.ts` and the `TOPICS` whitelist in `docs_window.rs`.  Anything
 * else resolves to the site root on both sides, so a bad value cannot point the
 * window at a route that does not exist.
 */
export type DocsTopic = "user-help" | "technical";

/** Opens — or re-focuses — the documentation window, optionally on one path. */
export async function openDocsWindow(topic?: DocsTopic): Promise<Attempt> {
  if (!isTauriRuntime()) {
    return {
      ok: false,
      reason: "The Tauri backend is not connected, so the documentation window cannot be opened.",
    };
  }
  const { failure } = await safeInvokeDetailed<null>(
    "open_docs_window",
    { topic: topic ?? null },
    null,
  );
  if (failure) {
    logError(`[docs] the documentation window could not be opened: ${failure}`);
    return { ok: false, reason: `The documentation window could not be opened: ${failure}` };
  }
  logInfo(`[docs] documentation window requested (${topic ?? "overview"})`);
  return { ok: true };
}

/** Closes the documentation window; safe to call when it is already closed. */
export async function closeDocsWindow(): Promise<Attempt> {
  if (!isTauriRuntime()) return { ok: false, reason: "The Tauri backend is not connected." };
  const { failure } = await safeInvokeDetailed<null>("close_docs_window", {}, null);
  if (failure) {
    logError(`[docs] the documentation window could not be closed: ${failure}`);
    return { ok: false, reason: `The documentation window could not be closed: ${failure}` };
  }
  return { ok: true };
}
