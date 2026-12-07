/**
 * reports.ts — the front door to report generation (Rules 1 and 2).
 *
 * The layout engine is `src-tauri/src/report.rs` (pure: spec in, PDF bytes out) and the command in
 * `src-tauri/src/report_api.rs` writes the file into `<local data dir>/reports/`.  This module only
 * carries the spec: it composes no page, names no path, and never touches a file — the answer is the
 * absolute path Rust wrote, which a view reveals with `openPath` from `./fileOps`.
 *
 * The vessel's own header rows are added by Rust from the record it holds, so a caller cannot send a
 * stale vessel to a document that outlives the screen it was generated from.
 */
import { safeInvokeDetailed, type DetailedInvoke } from "./ipc";
import { logError } from "./logging";
import type { ReportOutcome } from "./types";

/** A sheet orientation — the same page turned, not a second layout. */
export type ReportOrientation = "portrait" | "landscape";

/** One `label: value` row in the report header. */
export interface ReportMeta {
  label: string;
  value: string;
}

/**
 * What a caller supplies for one report.
 *
 * `body` holds paragraphs, not lines: each is wrapped to the content width, an empty entry is a
 * deliberate blank line, and the layout breaks pages as needed.  A row whose label matches a vessel
 * row (`"Vessel"`, `"IMO number"`, …) replaces it rather than printing twice.
 */
export interface ReportInput {
  orientation: ReportOrientation;
  title: string;
  subtitle?: string;
  metadata?: ReportMeta[];
  body?: string[];
  /** Printed at the left of every footer; `Page N of M` always sits at the right. */
  footer?: string;
}

/**
 * Generates a report PDF and answers with where Rust wrote it.
 *
 * `failure` carries the backend's refusal verbatim — a reports folder that could not be created, a
 * file that could not be written — so the caller renders a reason instead of an empty path.
 */
export async function generateReportPdf(
  input: ReportInput,
): Promise<DetailedInvoke<ReportOutcome | null>> {
  const { value, failure } = await safeInvokeDetailed<ReportOutcome | null>(
    "generate_report_pdf",
    {
      spec: {
        orientation: input.orientation,
        title: input.title,
        subtitle: input.subtitle ?? null,
        metadata: input.metadata ?? [],
        body: input.body ?? [],
        footer: input.footer ?? null,
      },
    },
    null,
  );
  if (failure) logError(`[reports] generate_report_pdf failed: ${failure}`);
  return { value, failure };
}
