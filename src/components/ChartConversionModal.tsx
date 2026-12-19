/**
 * ChartConversionModal.tsx — backend-driven S-57 bundle conversion with a live log.
 *
 * Opened from `ChartCatalogModal` (a downloaded bundle's `Convert…` action or the pending-
 * conversion action).  The modal starts a job-scoped conversion (`convertChartBundles`), subscribes
 * to `chart:conversion-progress` filtered by its own `job_id`, streams stdout/stderr lines, and
 * enables **Install converted** only after the backend reported a successful conversion whose
 * receipt + PMTiles verified for the requested entry and revision.
 *
 * Contracts: no path or SQL in the view; every backend call goes through the guarded chart door;
 * no timer; `Progress` is bound to finished-entry counts (measured), never a fabricated percentage.
 */
import { useEffect, useRef, useState } from "react";

import {
  cancelChartConversion,
  convertChartBundles,
  installChartCatalogEntries,
  onChartConversionProgress,
} from "../chart";
import { logInfo } from "../logging";
import type { ChartConversionOutcome, ChartConversionProgress } from "../types";
import { Button, Card, Modal, Progress, Spinner, Toast } from "./ui";

interface ConversionLine {
  id: number;
  stream: string;
  text: string;
}

interface EntryStatus {
  phase: string;
  exitCode: number | null;
  receiptOk: boolean | null;
  receiptReason: string | null;
}

const TERMINAL_PHASES = new Set(["done", "failed", "cancelled"]);
const MAX_LOG_LINES = 500;

function lineClass(stream: string): string {
  if (stream === "stderr") return " ui-text--danger";
  if (stream === "runner") return " ui-hint";
  return "";
}

function phaseLabel(phase: string): string {
  switch (phase) {
    case "starting":
      return "starting";
    case "stdout":
    case "stderr":
      return "running";
    case "exit":
      return "process exited";
    case "receipt":
      return "verifying receipt + archive";
    case "done":
      return "converted";
    case "failed":
      return "failed";
    case "cancelled":
      return "cancelled";
    default:
      return phase;
  }
}

export interface ChartConversionModalProps {
  open: boolean;
  onClose: () => void;
  /** The downloaded catalog entries to convert. */
  entryIds: string[];
  /** Display titles keyed by entry id. */
  entryTitles: Record<string, string>;
  /** Called when at least one conversion + receipt verification succeeded (catalog reload). */
  onConverted: () => void;
  /** Called when the verified converted archives were installed (reload + parent sync). */
  onInstalled: () => void;
}

export function ChartConversionModal({
  open,
  onClose,
  entryIds,
  entryTitles,
  onConverted,
  onInstalled,
}: ChartConversionModalProps) {
  const [runningJob, setRunningJob] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [lines, setLines] = useState<ConversionLine[]>([]);
  const [statusByEntry, setStatusByEntry] = useState<Record<string, EntryStatus>>({});
  const [outcome, setOutcome] = useState<ChartConversionOutcome | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);
  const [installFailure, setInstallFailure] = useState<string | null>(null);
  const jobRef = useRef<string | null>(null);
  const startedRef = useRef<string | null>(null);
  const lineIdRef = useRef(0);
  const entryKey = entryIds.join("|");

  useEffect(() => {
    if (!open) {
      startedRef.current = null;
      jobRef.current = null;
      setRunningJob(null);
      setCancelling(false);
      setLines([]);
      setStatusByEntry({});
      setOutcome(null);
      setFailure(null);
      setInstalling(false);
      setInstallFailure(null);
      return;
    }
    let active = true;
    let unlisten: (() => void) | null = null;
    const append = (text: string, stream: string) => {
      lineIdRef.current += 1;
      const line = { id: lineIdRef.current, stream, text };
      setLines((previous) => [...previous, line].slice(-MAX_LOG_LINES));
    };
    // StrictMode double-invokes mount effects: start only one converter job per open session, and
    // only after the subscription above has resolved, so the `starting` event, the first output
    // lines and a fast `exit`/`receipt` are never emitted before a listener exists.
    const startJob = () => {
      if (startedRef.current === entryKey) return;
      startedRef.current = entryKey;
      const jobId = `conv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      jobRef.current = jobId;
      setRunningJob(jobId);
      setCancelling(false);
      setOutcome(null);
      setFailure(null);
      setLines([]);
      setStatusByEntry({});
      setInstalling(false);
      setInstallFailure(null);
      void convertChartBundles(entryIds, jobId).then(({ value, failure: error }) => {
        if (jobRef.current !== jobId) return;
        // Settled (success or failure): the job no longer needs cancelling on close.
        jobRef.current = null;
        if (error || !value) {
          setFailure(error ?? "The conversion could not be started.");
        } else {
          setOutcome(value);
          if (value.converted.length > 0) onConverted();
        }
        setRunningJob(null);
      });
    };
    void onChartConversionProgress((progress: ChartConversionProgress) => {
      if (!active || progress.job_id !== jobRef.current) return;
      if (progress.line !== null) {
        if (progress.phase === "stdout" || progress.phase === "stderr") {
          append(progress.line, progress.stream ?? "stdout");
        } else {
          append(`[${progress.phase}] ${progress.line}`, "runner");
        }
      }
      if (progress.phase === "exit") {
        append(`[exit] ${progress.exit_code ?? "signal"}`, "runner");
      }
      if (progress.phase === "receipt") {
        append(
          progress.receipt_ok
            ? "[receipt] verified"
            : `[receipt] ${progress.receipt_reason ?? "verification failed"}`,
          "runner",
        );
      }
      setStatusByEntry((previous) => {
        const key = progress.entry_id || "unknown";
        const prior = previous[key];
        return {
          ...previous,
          [key]: {
            phase: progress.phase,
            exitCode: progress.exit_code ?? prior?.exitCode ?? null,
            receiptOk: progress.receipt_ok ?? prior?.receiptOk ?? null,
            receiptReason: progress.receipt_reason ?? prior?.receiptReason ?? null,
          },
        };
      });
    }).then((off) => {
      if (!active) {
        off();
        return;
      }
      unlisten = off;
      startJob();
    });
    return () => {
      active = false;
      unlisten?.();
      // The modal owns the job it started: closing or unmounting while it runs asks the backend
      // to stop rather than abandoning the converter to keep writing the converted inbox.
      const running = jobRef.current;
      if (running !== null) {
        logInfo(`[chart] conversion modal closed — cancelling conversion job ${running}`);
        void cancelChartConversion(running);
      }
    };
    // `entryKey` captures the target set; callbacks are read from the opening render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, entryKey]);

  const total = entryIds.length;
  const finished = outcome
    ? outcome.converted.length + outcome.failed.length + outcome.cancelled.length
    : Object.values(statusByEntry).filter((status) => TERMINAL_PHASES.has(status.phase)).length;
  const verifiedIds = outcome
    ? outcome.converted.filter((entry) => entry.verified).map((entry) => entry.entry_id)
    : [];
  const canInstall =
    runningJob === null &&
    !installing &&
    outcome !== null &&
    verifiedIds.length > 0 &&
    outcome.failed.length === 0 &&
    outcome.cancelled.length === 0;
  const activeStatuses = Object.entries(statusByEntry).filter(
    ([, status]) => !TERMINAL_PHASES.has(status.phase),
  );
  const titleFor = (entryId: string): string => entryTitles[entryId] ?? entryId;

  async function cancelConversion(): Promise<void> {
    if (!runningJob) return;
    setCancelling(true);
    const { failure: error } = await cancelChartConversion(runningJob);
    if (error) {
      setCancelling(false);
      setFailure(error);
    }
  }

  async function installConverted(): Promise<void> {
    if (!canInstall) return;
    setInstalling(true);
    setInstallFailure(null);
    const installJob = `inst-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const { value, failure: error } = await installChartCatalogEntries(verifiedIds, installJob);
    if (error || !value) {
      setInstallFailure(error ?? "The converted archive could not be installed.");
      setInstalling(false);
      return;
    }
    if (value.installed.length > 0) {
      setInstalling(false);
      onInstalled();
      return;
    }
    const reasons = [...value.failed, ...value.pending_conversion]
      .map((item) => `${item.title || item.entry_id}: ${item.reason}`)
      .join("; ");
    setInstallFailure(
      reasons || "No archive was installed — the receipt gate refused the install.",
    );
    setInstalling(false);
  }

  return (
    <Modal
      open={open}
      size="lg"
      title="Convert ENC bundle"
      onClose={onClose}
      dismissible={runningJob === null && !installing}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={runningJob !== null || installing}>
            Close
          </Button>
          <Button
            variant="secondary"
            radius="lg"
            disabled={runningJob === null || cancelling || installing}
            onClick={() => void cancelConversion()}
          >
            {cancelling ? "Cancelling…" : "Cancel"}
          </Button>
          <Button
            variant="primary"
            radius="lg"
            disabled={!canInstall}
            onClick={() => void installConverted()}
          >
            {installing ? "Installing…" : "Install converted"}
          </Button>
        </>
      }
    >
      <div className="ui-stack">
        {failure ? (
          <Toast variant="danger" title="Conversion" onDismiss={() => setFailure(null)}>
            {failure}
          </Toast>
        ) : null}
        {installFailure ? (
          <Toast variant="danger" title="Install converted" onDismiss={() => setInstallFailure(null)}>
            {installFailure}
          </Toast>
        ) : null}
        <p className="ui-hint">
          {total} downloaded S-57 bundle(s): {entryIds.map(titleFor).join(", ")}. The converter runs
          scripts/chart-pipeline/convert-enc.mjs; the receipt and PMTiles are verified before
          Install converted is enabled.
        </p>

        <Card variant="sunken" padding="md">
          <div className="ui-stack ui-stack--tight">
            <div className="ui-cluster">
              <span className="ui-section-sub">Conversion</span>
              {runningJob !== null || installing ? (
                <Spinner label={installing ? "Installing…" : "Converter running…"} size="sm" />
              ) : null}
              <span className="ui-hint">
                {finished} of {total} finished
              </span>
            </div>
            <Progress
              value={finished}
              max={Math.max(total, 1)}
              label={`Conversion progress: ${finished} of ${total}`}
            />
            {activeStatuses.length > 0 ? (
              <span className="ui-hint">
                {activeStatuses
                  .map(([entryId, status]) => `${titleFor(entryId)}: ${phaseLabel(status.phase)}`)
                  .join(" · ")}
              </span>
            ) : null}
          </div>
        </Card>

        <Card variant="sunken" padding="md">
          <div className="ui-stack ui-stack--tight">
            <span className="ui-section-sub">Live log</span>
            <div className="chart-conversion__log ui-scroll ui-mono">
              {lines.length === 0 ? (
                <span className="ui-hint">Waiting for converter output…</span>
              ) : (
                lines.map((line) => (
                  <span key={line.id} className={`chart-conversion__line${lineClass(line.stream)}`}>
                    {line.text}
                  </span>
                ))
              )}
            </div>
          </div>
        </Card>

        {outcome ? (
          <Card variant="sunken" padding="md">
            <div className="ui-stack ui-stack--tight">
              <span className="ui-section-sub">Result</span>
              <div className="ui-defrow">
                <span className="ui-defrow__label">Converted (receipt + PMTiles verified)</span>
                <span className="ui-defrow__value">{outcome.converted.length}</span>
              </div>
              <div className="ui-defrow">
                <span className="ui-defrow__label">Failed</span>
                <span className="ui-defrow__value">
                  {outcome.failed.length === 0
                    ? "none"
                    : outcome.failed
                        .map((item) => `${item.title || item.entry_id}: ${item.reason}`)
                        .join("; ")}
                </span>
              </div>
              <div className="ui-defrow">
                <span className="ui-defrow__label">Cancelled</span>
                <span className="ui-defrow__value">
                  {outcome.cancelled.length === 0
                    ? "none"
                    : outcome.cancelled.map((item) => item.title || item.entry_id).join(", ")}
                </span>
              </div>
              {outcome.converted.length === 0 ? (
                <p className="ui-hint">
                  Nothing was converted — Install converted stays disabled until a verified receipt
                  exists for the requested entry and revision.
                </p>
              ) : null}
            </div>
          </Card>
        ) : null}
      </div>
    </Modal>
  );
}

export default ChartConversionModal;