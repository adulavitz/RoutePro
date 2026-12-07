/**
 * qr.ts — the front door to the QR encoder (Rules 1 and 2).
 *
 * The encoder lives in Rust (`src-tauri/src/qr.rs`) because `cargo test --lib` is a gate this
 * repository already runs, so the symbol's mathematics is verified by the same command that verifies
 * everything else — the front end has no test runner at all.  This module is the guarded bridge to
 * it: a value PLUS the reason it could not be obtained, so "this value cannot be encoded" never
 * collapses into "there is nothing to show".
 */
import { safeInvokeDetailed, type DetailedInvoke } from "./ipc";
import type { QrRender } from "./types";

/**
 * Renders `text` as a QR symbol.
 *
 * `null` means the backend refused it, with the sentence to show the user in `failure`: a payload
 * longer than a scannable symbol can carry is a real outcome, not an exception.
 */
export async function renderQr(text: string): Promise<DetailedInvoke<QrRender | null>> {
  return safeInvokeDetailed<QrRender | null>("render_qr", { text }, null);
}
