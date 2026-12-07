/**
 * fileOps.ts — the single front-end front door for disk operations (Rule 2).
 *
 * The front end never opens a handle: every read, write, folder creation, picker and
 * "open with the default application" is a Rust command (`src-tauri/src/file_ops.rs`),
 * asked for through the guarded bridge.  A view imports THIS module — never a plugin's
 * IPC command — so the disk surface is described in exactly one place and therefore
 * audited in exactly one place.
 *
 * Deliberate consequences:
 *   • **No filesystem capability scope.**  The OS dialogs and the shell run through the
 *     plugins' *Rust* APIs, so `capabilities/default.json` gains no file or dialog
 *     permission and the front end still only sees commands this application defines.
 *   • **Paths are composed in Rust.**  `saveTextFile` takes a folder and a file *name*;
 *     the join, the traversal checks and the reserved-character checks happen next to
 *     the filesystem, so a caller cannot smuggle a `../` through a "file name".
 *   • **Nothing throws.**  Each function resolves an outcome that says what happened,
 *     and a cancelled dialog is reported as a cancellation — not as a failure and not
 *     as a success with an empty path.
 *
 * Argument names travel in camelCase: that is Tauri's `#[tauri::command]` default
 * (`rename_all = "camelCase"`), so the Rust parameter `file_name` is sent as
 * `fileName`.
 */
import { isTauriRuntime, safeInvokeDetailed } from "./ipc";
import { logDebug, logError } from "./logging";
import type { Attempt } from "./types";

/** One disk operation's outcome; `path` is what the backend actually touched. */
export interface FileOpResult extends Attempt {
  path?: string;
}

/** A read: the text, or why it could not be read. */
export interface TextReadResult extends Attempt {
  path?: string;
  content?: string;
}

/** A folder picker's outcome.  `cancelled` is NOT a failure. */
export interface DirectoryPickResult extends Attempt {
  path?: string;
  cancelled?: boolean;
}

/** A file picker's outcome.  `cancelled` is NOT a failure. */
export interface FilePickResult extends Attempt {
  path?: string;
  cancelled?: boolean;
}

/** A path question: `exists` is only meaningful when `ok` is true. */
export interface PathCheckResult extends Attempt {
  exists: boolean;
}

/** Every operation here needs the native backend; there is no front-end fallback. */
const OFFLINE_REASON = "The Tauri backend is not connected, so disk operations are unavailable.";

/** Runs one disk command, recording the outcome and folding both failure shapes into
 * one describable result: no bridge is refused up front, a backend error arrives as
 * the command's rejection. */
async function call<T>(
  cmd: string,
  args: Record<string, unknown>,
): Promise<{ value: T | null; failure: string | null }> {
  const { value, failure } = await safeInvokeDetailed<T | null>(cmd, args, null);
  if (failure) logError(`[fileOps] ${cmd} failed: ${failure}`);
  else logDebug(`[fileOps] ${cmd} completed`);
  return { value, failure };
}

/**
 * Reads a UTF-8 text file.
 *
 * `maxBytes` is a ceiling, not a hint: the backend refuses a file above it and says
 * how big the file was, because pushing a 300 MB log through IPC would freeze the
 * window long before the operator could learn anything from it.
 */
export async function readTextFile(path: string, maxBytes?: number): Promise<TextReadResult> {
  if (!isTauriRuntime()) return { ok: false, reason: OFFLINE_REASON };
  const { value, failure } = await call<string>("read_text_file", {
    path,
    maxBytes: maxBytes ?? null,
  });
  if (failure) return { ok: false, reason: failure };
  return { ok: true, path, content: value ?? "" };
}

/**
 * Writes `contents` to `directory/fileName`, creating the directory when needed, and
 * returns the absolute path written.
 *
 * The caller never concatenates a path: it supplies a folder (normally one that came
 * from `pickDirectory`) and a name, and Rust performs the join.
 */
export async function saveTextFile(
  directory: string,
  fileName: string,
  contents: string,
): Promise<FileOpResult> {
  if (!isTauriRuntime()) return { ok: false, reason: OFFLINE_REASON };
  const { value, failure } = await call<string>("save_text_file", {
    directory,
    fileName,
    contents,
  });
  if (failure) return { ok: false, reason: failure };
  return { ok: true, path: value ?? undefined };
}

/**
 * Creates a **new** file and returns its absolute path.
 *
 * Refuses an existing target, exactly as the Rust command does — "create" that
 * silently overwrote a file the operator already had would be data loss with a
 * friendly name.  Use `saveTextFile` when overwriting is the intent.
 */
export async function createFile(
  directory: string,
  fileName: string,
  contents = "",
): Promise<FileOpResult> {
  if (!isTauriRuntime()) return { ok: false, reason: OFFLINE_REASON };
  const { value, failure } = await call<string>("create_file", {
    directory,
    fileName,
    contents,
  });
  if (failure) return { ok: false, reason: failure };
  return { ok: true, path: value ?? undefined };
}

/** Creates a folder (with any missing parent).  Refuses an existing path. */
export async function createFolder(path: string): Promise<FileOpResult> {
  if (!isTauriRuntime()) return { ok: false, reason: OFFLINE_REASON };
  const { value, failure } = await call<string>("create_folder", { path });
  if (failure) return { ok: false, reason: failure };
  return { ok: true, path: value ?? undefined };
}

/**
 * Ensures a folder exists, creating it (and any missing parent) when it does not.
 *
 * The idempotent counterpart to `createFolder`: that one answers *was this folder new?* and refuses
 * an existing target, while this one answers *does it exist now?* and succeeds either way — the shape
 * a caller needs when a location is a **precondition** for other work (a staging area, a chosen
 * export folder) rather than something it is uniquely responsible for creating.  A path that exists
 * as a *file* is refused, so "make sure this folder exists" can never quietly aim a later write at
 * the wrong thing.
 */
export async function ensureDirectory(path: string): Promise<FileOpResult> {
  if (!isTauriRuntime()) return { ok: false, reason: OFFLINE_REASON };
  const { value, failure } = await call<string>("ensure_directory", { path });
  if (failure) return { ok: false, reason: failure };
  return { ok: true, path: value ?? path };
}

/**
 * Asks whether a path exists.
 *
 * A missing path answers `{ ok: true, exists: false }` — that is an answer, not a
 * failure.  An unreadable parent answers `ok: false`, because "not there" and "not
 * allowed to look" mean different things to whoever is reading the screen.
 */
export async function pathExists(path: string): Promise<PathCheckResult> {
  if (!isTauriRuntime()) return { ok: false, exists: false, reason: OFFLINE_REASON };
  const { value, failure } = await call<boolean>("path_exists", { path });
  if (failure) return { ok: false, exists: false, reason: failure };
  return { ok: true, exists: value === true };
}

/** Opens a path with the operating system's default handler. */
export async function openPath(path: string): Promise<FileOpResult> {
  if (!isTauriRuntime()) return { ok: false, reason: OFFLINE_REASON };
  const { failure } = await call<null>("open_path_with_default_app", { path });
  if (failure) return { ok: false, reason: failure };
  return { ok: true, path };
}

/**
 * Shows the native folder picker.
 *
 * A dismissed dialog resolves `{ ok: true, cancelled: true }` with no path: the
 * operator changed their mind, which is not something to report as an error.
 */
export async function pickDirectory(options?: {
  title?: string;
  initialDirectory?: string;
}): Promise<DirectoryPickResult> {
  if (!isTauriRuntime()) return { ok: false, reason: OFFLINE_REASON };
  const { value, failure } = await call<string | null>("pick_directory", {
    title: options?.title ?? null,
    initialDirectory: options?.initialDirectory ?? null,
  });
  if (failure) return { ok: false, reason: failure };
  if (!value) return { ok: true, cancelled: true };
  return { ok: true, path: value };
}

/**
 * Shows the native file picker.
 *
 * Same contract as `pickDirectory`: the dialog is the plugin's **Rust** API (no `dialog:*`
 * permission joins the capability), the pick is a **result, not a handle**, and a dismissed dialog
 * resolves `cancelled: true` rather than an error.  `extensions` are bare suffixes without the dot
 * (`["pdf"]`); an empty list means no filter is applied.
 */
export async function pickFile(options?: {
  title?: string;
  extensions?: string[];
  initialDirectory?: string;
}): Promise<FilePickResult> {
  if (!isTauriRuntime()) return { ok: false, reason: OFFLINE_REASON };
  const { value, failure } = await call<string | null>("pick_file", {
    title: options?.title ?? null,
    extensions: options?.extensions ?? null,
    initialDirectory: options?.initialDirectory ?? null,
  });
  if (failure) return { ok: false, reason: failure };
  if (!value) return { ok: true, cancelled: true };
  return { ok: true, path: value };
}
