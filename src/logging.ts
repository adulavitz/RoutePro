/**
 * Guarded logging bridge — the single front door for every diagnostic record this front end
 * writes to the persistent log file (Rule 8).
 *
 * Rule 2 keeps raw `invoke()` out of the application, and the `@tauri-apps/plugin-log` guest
 * bindings are no exception: `error("x")` is `window.__TAURI_INTERNALS__.invoke("plugin:log|log",
 * …)` in disguise.  Calling it directly would reject, and a rejection raised from inside
 * `componentDidCatch` or `window.onerror` is precisely where a front end can least afford one —
 * the fault that started the report would be replaced by the failure to report it.
 *
 * Everything therefore goes through the helpers below, which:
 *   • check `isTauriRuntime()` first, so a bridge-less preview is a no-op rather than a throw;
 *   • never throw synchronously and never surface a rejected promise;
 *   • always echo the record to DevTools, so a missing bridge loses the *file*, never the line.
 *
 * The alternative — re-implementing `plugin:log|log` on top of `safeInvoke` — would hard-code an
 * internal wire format (a numeric level plus the plugin's own message stringification) into this
 * repository and break silently on a plugin upgrade.  Guarding the official binding keeps the
 * contract with the plugin *and* the guarantee that Rule 2 exists to provide.
 */
import {
  debug as writeDebug,
  error as writeError,
  info as writeInfo,
  warn as writeWarn,
} from "@tauri-apps/plugin-log";
import { isTauriRuntime } from "./ipc";

/** Severity of one record; mirrors the plugin's four guest entry points. */
export type LogLevel = "error" | "warn" | "info" | "debug";

/** The persistent-file writer and the DevTools echo for each severity. */
const CHANNELS: Record<
  LogLevel,
  { write: (message: string) => Promise<void>; echo: (line: string) => void }
> = {
  error: { write: writeError, echo: (line) => console.error(line) },
  warn: { write: writeWarn, echo: (line) => console.warn(line) },
  info: { write: writeInfo, echo: (line) => console.info(line) },
  debug: { write: writeDebug, echo: (line) => console.debug(line) },
};

/**
 * Writes one record to the persistent log file — and always to the console.
 *
 * The file write is strictly best-effort: a logging failure must never become a *new* fault, so
 * the promise is explicitly consumed and a rejection only reaches DevTools.  Bridge-less previews
 * simply skip the file, which is why the console echo comes first and happens unconditionally.
 */
function write(level: LogLevel, message: string): void {
  const channel = CHANNELS[level];
  channel.echo(`[log] ${message}`);
  if (!isTauriRuntime()) return;
  channel.write(message).catch((err: unknown) => {
    console.debug("[log] the record could not be written to the log file:", err);
  });
}

/** Records a failure — the level a support request is built from. */
export function logError(message: string): void {
  write("error", message);
}

/** Records something recoverable: a fallback was used, or a check was skipped. */
export function logWarn(message: string): void {
  write("warn", message);
}

/** Records a state change worth reconstructing later (a save, a window, a support action). */
export function logInfo(message: string): void {
  write("info", message);
}

/** Records developer detail; the file's verbosity is `debug` in dev, `info` in release. */
export function logDebug(message: string): void {
  write("debug", message);
}

/**
 * One-line description of a thrown value, for a message or a log record.
 *
 * `Error.stack` is preferred over the message because it carries the frame — the first thing a
 * reader needs.  Anything that is not an `Error` (a rejection reason can be a string, a number or
 * an arbitrary object) is coerced without ever throwing: a `JSON.stringify` cycle falls through to
 * `String()`, because a failure to *describe* a failure must not become a second failure.
 */
export function describeThrowable(value: unknown): string {
  if (value instanceof Error) return value.stack || `${value.name}: ${value.message}`;
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return String(value);
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}
