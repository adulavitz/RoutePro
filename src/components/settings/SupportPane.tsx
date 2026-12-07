/**
 * Support — the operator-facing half of the logging subsystem (Rule 8).
 *
 * One of the panes under `src/components/settings/`.  Every value comes from Rust over
 * `get_log_info` — this pane never inspects the filesystem itself (Rule 1).
 */

import { useEffect, useState } from "react";

import {
  composeDiagnosticsText,
  copyDiagnostics,
  emailDiagnostics,
  loadLogInfo,
  openLogDirectory,
  type LogInfo,
} from "../../diagnostics";
import { pickDirectory, saveTextFile } from "../../fileOps";
import { formatBytes, formatFullEpochSecs, relativeTime } from "../../format";
import { isTauriRuntime } from "../../ipc";
import {
  describeRuntimeOrigin,
  loadRuntimeOrigin,
  type RuntimeOrigin,
} from "../../localHost";
import { Button, Card, ToastRegion, useToasts } from "../ui";
import { DefRow, PaneHead } from "./parts";

/** The support actions the Support pane offers. */
type SupportAction = "copy" | "mail" | "open" | "export";

/** Acknowledgement title per support action. */
const SUPPORT_TITLES: Record<SupportAction, string> = {
  copy: "Diagnostics copied",
  mail: "Mail client opened",
  open: "Log folder",
  export: "Diagnostics exported",
};

/** Success copy per support action — each names the next step. */
const SUPPORT_DONE: Record<SupportAction, string> = {
  copy: "The full report is on your clipboard — paste it into the support request.",
  mail: "Your mail client opened with the report pre-filled; the log file is one click away.",
  open: "The log folder is open in your file manager.",
  export: "The report was written to the folder you chose.",
};

/**
 * The support card: where the persistent log lives, how big it is, when it last changed, and the
 * four ways to get it to a human — clipboard, prefilled mail, open the folder, or export to a file.
 *
 * The paragraphs that used to sit above the card documented `open_settings_window`,
 * `settings.json`, `safeInvoke` and Rule 7 — how the template is *built*.  Phase 3 removed them:
 * that belongs in the documentation site, not in the pane an operator opens when something has
 * already gone wrong.
 */
export function SupportPane() {
  const [info, setInfo] = useState<LogInfo | null>(null);
  const [origin, setOrigin] = useState<RuntimeOrigin | null>(null);
  const [busy, setBusy] = useState<SupportAction | null>(null);
  const { toasts, push, dismiss } = useToasts();
  // Resolved once: without the bridge there is no log to read and no OS action to take.
  const online = isTauriRuntime();

  useEffect(() => {
    let disposed = false;
    void loadLogInfo().then((loaded) => {
      if (!disposed) setInfo(loaded);
    });
    // Rule 9: which origin — and therefore which port — this window is really on.  The
    // value comes from the live webview URL in Rust, so it is evidence rather than a
    // restatement of configuration.
    void loadRuntimeOrigin().then((loaded) => {
      if (!disposed) setOrigin(loaded);
    });
    return () => {
      disposed = true;
    };
  }, []);

  /**
   * Writes the same report the copy and mail actions send to a file the operator picks.
   *
   * This is the Support pane's use of the centralized disk surface (Rule 2): a folder from
   * the *native* picker and a file *name*, with the join performed in Rust — no path
   * string is ever concatenated on this side.  The name carries the newest record's own
   * epoch-second stamp (Rule 3) rather than a clock read here, so the file is named
   * after the record it contains.
   */
  async function exportReport(): Promise<void> {
    const folder = await pickDirectory({ title: "Choose a folder for the diagnostics report" });
    if (!folder.ok) {
      push({
        variant: "danger",
        title: SUPPORT_TITLES.export,
        message: folder.reason ?? "A folder could not be chosen, so nothing was written.",
        durationMs: 0,
      });
      return;
    }
    // A dismissed dialog is not a failure: nothing to write, and nothing to announce.
    if (folder.cancelled || !folder.path) return;

    const loaded = await loadLogInfo();
    setInfo(loaded);
    const text = composeDiagnosticsText(loaded);
    if (text.length === 0) {
      push({
        variant: "warning",
        title: SUPPORT_TITLES.export,
        message: "There is nothing to export yet — no diagnostic record exists.",
        durationMs: 0,
      });
      return;
    }

    const stamp = loaded?.latest_epoch_secs ?? 0;
    const saved = await saveTextFile(
      folder.path,
      `diagnostics-${stamp > 0 ? stamp : "no-record"}.log`,
      text,
    );
    push({
      variant: saved.ok ? "success" : "danger",
      title: SUPPORT_TITLES.export,
      message: saved.ok
        ? `Written to ${saved.path}.`
        : saved.reason ?? "The report could not be written.",
      durationMs: saved.ok ? undefined : 0,
    });
  }

  /** Runs one support action, acknowledges the outcome, then refreshes the metadata. */
  async function run(action: SupportAction): Promise<void> {
    setBusy(action);
    try {
      // Export carries its own acknowledgements (it names the file it wrote).
      if (action === "export") {
        await exportReport();
        return;
      }
      const attempt =
        action === "copy"
          ? await copyDiagnostics()
          : action === "mail"
            ? await emailDiagnostics()
            : await openLogDirectory();
      push({
        variant: attempt.ok ? "success" : "danger",
        title: SUPPORT_TITLES[action],
        message: attempt.ok
          ? SUPPORT_DONE[action]
          : attempt.reason ?? "The action did not complete.",
        // A failure stays on screen until dismissed; a success acknowledges itself.
        durationMs: attempt.ok ? undefined : 0,
      });
      // Copying and mailing both add records, so the size and stamp are refreshed either way.
      setInfo(await loadLogInfo());
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PaneHead
        title="Support"
        subtitle="Get a diagnostic record to a human — and see what this build is running on."
      />
      <p className="ui-hint">
        Every window writes to the same persistent log, so a fault that has already scrolled off the
        screen is still recoverable from a support request. Nothing here leaves this machine unless
        you send it.
      </p>

      {/* Rule 8 — the support surface: where the record lives, and the three ways to send it.
          `ui-stack` spaces the label / copy / rows / actions inside the card. */}
      <Card className="ui-stack" variant="sunken" padding="md">
        <span className="ui-label">Diagnostics &amp; support</span>
        <p className="ui-hint">
          Every window writes to the same persistent log in the OS application log directory, so a
          fault that has already scrolled off the console is still recoverable from a support
          request.
        </p>
        <div className="ui-stack ui-stack--tight about__rows">
          <DefRow label="Log folder" value={info ? info.dir : "unavailable"} />
          <DefRow
            label="Log files"
            value={info ? `${info.files.length} · ${formatBytes(info.total_bytes)}` : "—"}
          />
          <DefRow
            label="Newest record"
            value={
              info && info.latest_epoch_secs > 0
                ? `${relativeTime(info.latest_epoch_secs)} · ${formatFullEpochSecs(
                    info.latest_epoch_secs,
                  )}`
                : "no record yet"
            }
          />
          {/* Rule 9: the origin this window is genuinely running on, read from the live
              webview URL — so the allocated dev port is visible here rather than only
              in a terminal, and a mismatched or dead port is named in words. */}
          <DefRow label="Runtime origin" value={describeRuntimeOrigin(origin)} />
        </div>
        <div className="ui-cluster ui-cluster--wrap">
          <Button
            variant="primary"
            size="sm"
            disabled={busy !== null || !online}
            onClick={() => void run("mail")}
          >
            Email diagnostics
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={busy !== null}
            onClick={() => void run("copy")}
          >
            Copy diagnostics
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={busy !== null || !online}
            onClick={() => void run("open")}
          >
            Open log folder
          </Button>
          {/* The disk surface in use (Rule 2): a folder from the native picker, a file
              name, and the join performed in Rust. */}
          <Button
            variant="secondary"
            size="sm"
            disabled={busy !== null || !online}
            onClick={() => void run("export")}
          >
            Export report to file…
          </Button>
        </div>
        <p className="ui-hint">
          {online
            ? "The mail is pre-filled with the build identity, the file list and the newest records; copy places the full report on the clipboard, and export writes it into a folder you choose."
            : "The Tauri backend is not connected, so the folder cannot be opened and no mail can be sent — copying still works."}
        </p>
      </Card>

      {/* Transient acknowledgements for the support actions above. */}
      <ToastRegion toasts={toasts} onDismiss={dismiss} />
    </>
  );
}
