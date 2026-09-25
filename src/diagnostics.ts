/**
 * Support bundle — the front-end half of the diagnostics feature (Rule 8).
 *
 * The report itself is composed in **Rust** (`src-tauri/src/diagnostics.rs`, Rule 1): it owns the
 * log directory, the file list and the tail of the newest record, and it owns the two OS-level
 * actions (reveal the folder, open a prefilled mail).  This module only asks for the report over
 * the guarded bridge and triggers those actions.
 *
 * Every action is best-effort and every failure is *described* rather than swallowed: a support
 * button that silently does nothing is worse than one that is not there.
 */
import { describeThrowable } from "./logging";
import { isTauriRuntime, safeInvokeDetailed } from "./ipc";
import type { Attempt } from "./types";

/** One log file in the OS application log directory. */
export interface LogFileInfo {
  name: string;
  bytes: number;
  /** Last modification time, i64 epoch seconds (Rule 3). */
  modified_epoch_secs: number;
}

/** Mirror of `LogInfo` in `src-tauri/src/diagnostics.rs`. */
export interface LogInfo {
  /** Absolute path of the platform log directory (`TargetKind::LogDir`). */
  dir: string;
  /** False until the logger has written its first record. */
  exists: boolean;
  /** Log files, newest first. */
  files: LogFileInfo[];
  total_bytes: number;
  /** Timestamp of the newest record, or 0 when nothing has been written yet (Rule 3). */
  latest_epoch_secs: number;
  /** Ready-to-paste report; empty when the backend could not be asked. */
  report: string;
}

/**
 * Outcome of a support action, so a caller can acknowledge it honestly.
 *
 * An alias of the shared `Attempt` (`./types`) rather than a second identical
 * shape: every guarded user action in this front end reports the same two fields,
 * and a caller must render the real reason instead of assuming success from the
 * fact that a handler returned.
 */
export type SupportAttempt = Attempt;

/** Shared failure for the actions that genuinely need the backend. */
const OFFLINE_ATTEMPT: SupportAttempt = {
  ok: false,
  reason: "The Tauri backend is not connected, so there is no log to package.",
};

/**
 * Reads the log state; resolves `null` when the backend could not answer (no
 * bridge, or the command failed).  Callers treat both the same way: there is no
 * report to package.
 */
export async function loadLogInfo(): Promise<LogInfo | null> {
  if (!isTauriRuntime()) return null;
  const { value, failure } = await safeInvokeDetailed<LogInfo | null>("get_log_info", {}, null);
  return failure ? null : value;
}

/** Clipboard text for a support request: the caller's context first, then the Rust-composed report. */
export function composeDiagnosticsText(info: LogInfo | null, context?: string): string {
  return [context ?? "", info?.report ?? ""]
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .join("\n\n");
}

/**
 * Copies the support report to the clipboard.
 *
 * `navigator.clipboard` rather than a second Tauri plugin: the webview runs on a secure origin
 * (`http://tauri.localhost` packaged, `http://localhost:1420` in dev), which Chromium and WebKit
 * both treat as trustworthy, and the call happens inside a click handler — the transient
 * activation the API requires.  It also keeps working in a bridge-less preview, where the
 * clipboard is the *only* export path available.
 */
export async function copyDiagnostics(context?: string): Promise<SupportAttempt> {
  const info = await loadLogInfo();
  const text = composeDiagnosticsText(info, context);
  if (text.length === 0) {
    return { ok: false, reason: "There is nothing to copy yet — no diagnostic record exists." };
  }
  try {
    await navigator.clipboard.writeText(text);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      reason: `The clipboard refused the copy (${describeThrowable(err)}). Use "Email diagnostics" instead.`,
    };
  }
}

/** Opens the log directory in the OS file manager (Rust-side `open_path`, Rule 1). */
export async function openLogDirectory(): Promise<SupportAttempt> {
  if (!isTauriRuntime()) return OFFLINE_ATTEMPT;
  const { failure } = await safeInvokeDetailed<null>("open_log_directory", {}, null);
  return failure ? { ok: false, reason: `The log folder could not be opened: ${failure}` } : { ok: true };
}

/**
 * Opens the default mail client with a prefilled report.
 *
 * `context` travels with the request so a fault diagnosed from the crash card arrives with what
 * the operator actually saw; the body itself (report tail, file list, recipient) is assembled in
 * Rust, where the log lives.
 */
export async function emailDiagnostics(context?: string): Promise<SupportAttempt> {
  if (!isTauriRuntime()) return OFFLINE_ATTEMPT;
  const { failure } = await safeInvokeDetailed<null>(
    "open_diagnostics_mail",
    { context: context ?? null },
    null,
  );
  return failure ? { ok: false, reason: `The mail client could not be opened: ${failure}` } : { ok: true };
}
