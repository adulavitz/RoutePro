import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen, type EventCallback, type EventName, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWebview, type DragDropEvent } from "@tauri-apps/api/webview";

/**
 * Guarded IPC bridge — the single front door for every Tauri command this front end calls.
 *
 * `@tauri-apps/api`'s `invoke` is literally `window.__TAURI_INTERNALS__.invoke(...)`, and the
 * runtime injects `window.isTauri` plus `window.__TAURI_INTERNALS__` from a **main-frame-only**
 * initialization script.  Any document that is not the Tauri main frame — a plain-browser
 * preview of the Vite dev server, a sub-frame, a webview whose init script did not run —
 * therefore fails deep inside the API with
 * `TypeError: Cannot read properties of undefined (reading 'invoke')`.  When that rejection
 * escaped, the global handler in `main.tsx` replaced `#root`, and with the dark `body`
 * background the window presented as a blank dark-blue screen.
 *
 * This module never throws and never returns a rejected promise: a missing bridge or a dead
 * backend resolves a typed *fallback* instead, so the UI degrades (offline preview) rather than
 * aborting the React tree.
 *
 * Rule 1 still holds: the front end reaches local files only through these IPC commands — the
 * wrapper adds resilience, never direct filesystem access.
 */

/** Named arguments for a command; mirrors the Rust command's parameters. */
export type IpcArgs = Record<string, unknown>;

/**
 * True only when `invoke`'s own precondition holds, so the guard is exactly as strong as the
 * call it protects.
 *
 * Two conditions, both required:
 *   1. `window.isTauri` — the runtime's main-frame marker (`isTauri()` is the official check).
 *   2. `__TAURI_INTERNALS__.invoke` is a function — the init scripts create
 *      `__TAURI_INTERNALS__` as `{ plugins: {} }` first and only later add `invoke`, so the
 *      presence of the object alone is not enough.
 */
export function isTauriRuntime(): boolean {
  try {
    if (typeof window === "undefined") return false;
    if (!isTauri()) return false;
    const internals = (window as unknown as { __TAURI_INTERNALS__?: { invoke?: unknown } })
      .__TAURI_INTERNALS__;
    return typeof internals?.invoke === "function";
  } catch {
    return false;
  }
}

/** Human-readable form of a thrown IPC error, matching the banner wording already in use. */
function describeIpcError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** One line per command per session — a bridge-less preview must not flood the console. */
const warnedCommands = new Set<string>();

function warnBridgeMissing(command: string): void {
  if (warnedCommands.has(command)) return;
  warnedCommands.add(command);
  console.info(
    `[ipc] ${command}: Tauri backend not connected — using the offline fallback instead.`,
  );
}

/**
 * `invoke` that cannot reject.
 *
 * Resolves `fallback` when the Tauri bridge is absent (expected offline preview — logged once,
 * never reported as an error) or when the command fails.  A genuine backend failure is passed
 * to `onError`, which callers use to raise the red error banner; without `onError` it is only
 * echoed to DevTools, which is the right level for advisory calls.
 */
export async function safeInvoke<T>(
  cmd: string,
  args: IpcArgs = {},
  fallback: T,
  onError?: (message: string) => void,
): Promise<T> {
  if (!isTauriRuntime()) {
    warnBridgeMissing(cmd);
    return fallback;
  }
  try {
    return await invoke<T>(cmd, args);
  } catch (err) {
    const message = describeIpcError(err);
    if (onError) onError(message);
    else console.debug(`[ipc] ${cmd} failed:`, message);
    return fallback;
  }
}

/** Outcome of a guarded call: the value, plus why the fallback was used. */
export interface DetailedInvoke<T> {
  value: T;
  /** `null` when the command answered; otherwise the reason it did not. */
  failure: string | null;
}

/**
 * `safeInvoke` that also reports *why* it fell back.
 *
 * `safeInvoke` deliberately never throws, so its fallback value alone cannot tell
 * "the command answered" apart from "the command failed" — and for a command whose
 * success value is itself empty (a folder picker that was cancelled, an empty file
 * list) that difference is the whole meaning of the answer.  Recovering the message
 * makes the two cases separable for the caller.
 *
 * A bridge-less host is NOT a failure and reports `failure: null` — callers that
 * need to distinguish it check `isTauriRuntime()` first, which is also what keeps
 * the offline banner honest.
 */
export async function safeInvokeDetailed<T>(
  cmd: string,
  args: IpcArgs = {},
  fallback: T,
): Promise<DetailedInvoke<T>> {
  const failures: string[] = [];
  const value = await safeInvoke<T>(cmd, args, fallback, (message) => failures.push(message));
  return { value, failure: failures.length > 0 ? failures.join("; ") : null };
}

/**
 * `listen` that cannot reject and always yields an unlisten function.
 *
 * Outside the Tauri main frame — or if the event plugin refuses the subscription — the handler
 * simply never fires and a no-op unlisten is returned, so the callers' existing
 * `disposed`/`unlisten?.()` cleanup stays valid without a single change.
 */
export async function safeListen<T>(
  event: EventName,
  handler: EventCallback<T>,
  onError?: (message: string) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    warnBridgeMissing(`listen(${event})`);
    return () => {};
  }
  try {
    return await listen<T>(event, handler);
  } catch (err) {
    const message = describeIpcError(err);
    if (onError) onError(message);
    else console.debug(`[ipc] listen(${event}) failed:`, message);
    return () => {};
  }
}

/**
 * Subscribes to the webview's native file drag-and-drop events, guarded.
 *
 * A dropped OS file arrives on the webview's drag-drop channel, not through an HTML5
 * `dataTransfer` (a `File` there carries no path) — so this is the only way a component may learn
 * the **absolute path** the backend needs, without the component importing
 * `@tauri-apps/api/webview` itself (Rule 1: the bridge is reached through this module).
 *
 * Same contract as `safeListen`: outside the Tauri main frame — or if the subscription is refused
 * — the handler simply never fires and a no-op unlisten is returned, so a caller's `unlisten?.()`
 * cleanup stays valid with no bridge present.
 */
export async function safeDragDrop(
  handler: (event: DragDropEvent) => void,
  onError?: (message: string) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    warnBridgeMissing("drag-drop");
    return () => {};
  }
  try {
    return await getCurrentWebview().onDragDropEvent((event) => handler(event.payload));
  } catch (err) {
    const message = describeIpcError(err);
    if (onError) onError(message);
    else console.debug(`[ipc] drag-drop failed:`, message);
    return () => {};
  }
}
