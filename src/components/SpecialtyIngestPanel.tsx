/**
 * SpecialtyIngestPanel.tsx — the drop zone / file picker for specialty overlay archives (BOEM
 * lease blocks, USACE survey), mounted inside `ChartPipelineModal`.
 *
 * One flow, four stages in Rust (`src-tauri/src/chart_specialty.rs`): sniff → stage → verify →
 * commit, and this panel is only the surface:
 *   • **Drop** goes through `useFileDropZone` (`src/fileDrop.ts` → `safeDragDrop` in `src/ipc.ts`)
 *     — the only way a webview learns the absolute path of an OS-dropped file; the event is
 *     webview-wide, so a drop counts only inside this panel's rectangle.  The picker (`pickFile`)
 *     is the primary path and always works without drag-drop.
 *   • **Seed** — the catalog modal's own drop zone opens the pipeline dialog with the file already
 *     chosen (`seed`), and this panel sniffs it on appear; the operator can then drop or pick
 *     another file here as usual.
 *   • **Kind** — `Detect from file` reads the archive's own vector layers; choosing a kind is a
 *     check, not a claim: a file that proves the other kind is refused (copy says so).
 *   • **Import** calls `ingestSpecialtyArchive`; the outcome is rendered as facts and one
 *     acknowledgement, and a refusal shows its measured reason — nothing is written for it.
 *   • **Log** — every step appends to the modal's own rolling log via `onLog`; nothing here reads
 *     a file, opens a database or touches a path the operator did not pick (Rules 1/2/11).
 *
 * Rule 7: `Card`, `Button`, `Combobox`, `Spinner`, `Toast` and the `ui-*` layout classes only —
 * no inline style, no raw colour, no new token.  The drop target itself is the shared
 * `chart-catalog__dropzone` class (`App.css`, beside the other `chart-catalog__*` rules), which
 * also carries the `--active` modifier while `dragActive` is true.
 */
import { useCallback, useEffect, useRef, useState } from "react";

import { ingestSpecialtyArchive, sniffSpecialtyArchive } from "../chart";
import { useFileDropZone } from "../fileDrop";
import { pickFile } from "../fileOps";
import type { SpecialtyIngestOutcome, SpecialtySniff } from "../types";
import { Button, Card, Combobox, Spinner, Toast } from "./ui";

/** `auto` detects the kind from the file; the two explicit choices must agree with it. */
type SpecialtyKindChoice = "auto" | "boem-blocks" | "usace-survey";

const KIND_OPTIONS: ReadonlyArray<{ value: SpecialtyKindChoice; label: string }> = [
  { value: "auto", label: "Detect from file" },
  { value: "boem-blocks", label: "BOEM lease blocks (boem-blocks)" },
  { value: "usace-survey", label: "USACE survey (usace-survey)" },
];

function kindLabel(choice: SpecialtyKindChoice): string {
  return KIND_OPTIONS.find((option) => option.value === choice)?.label ?? choice;
}

function kindParam(choice: SpecialtyKindChoice): string | null {
  return choice === "auto" ? null : choice;
}

/** A caller's kind string (a seed) in this panel's vocabulary; anything unknown detects. */
function normalizeKindChoice(value: string | null | undefined): SpecialtyKindChoice {
  return value === "boem-blocks" || value === "usace-survey" ? value : "auto";
}

/** A file chosen before the panel appeared (the catalog modal's drop zone): sniffed once. */
export interface SpecialtyIngestSeed {
  /** The absolute path the native picker or the OS drop handed over. */
  path: string;
  /** The operator's explicit kind, or `null` to detect it from the archive. */
  kind: "boem-blocks" | "usace-survey" | null;
}

/** The log stream vocabulary the modal's rolling log already uses. */
type LogStream = "runner" | "stdout" | "stderr";

export interface SpecialtyIngestPanelProps {
  /** True while a Download / Convert / Install stage is running — the panel waits its turn. */
  disabled: boolean;
  /** Appends one line to the modal's rolling log. */
  onLog: (text: string, stream?: LogStream) => void;
  /** Called after an archive was installed (refreshes the catalog and the chart status). */
  onInstalled: () => Promise<void> | void;
  /** A file the caller already chose (the catalog modal's drop zone): sniffed once on appear. */
  seed?: SpecialtyIngestSeed | null;
}

export function SpecialtyIngestPanel({
  disabled,
  onLog,
  onInstalled,
  seed = null,
}: SpecialtyIngestPanelProps) {
  const [kindChoice, setKindChoice] = useState<SpecialtyKindChoice>("auto");
  const [kindText, setKindText] = useState(kindLabel("auto"));
  const [sourcePath, setSourcePath] = useState("");
  const [sniff, setSniff] = useState<SpecialtySniff | null>(null);
  const [outcome, setOutcome] = useState<SpecialtyIngestOutcome | null>(null);
  const [busy, setBusy] = useState<"scanning" | "importing" | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  /** Latest props for the once-subscribed drop listener (no resubscribe per render). */
  const live = useRef({ disabled, kind: kindChoice, onLog });
  const scanRef = useRef<(filePath: string) => void>(() => {});
  useEffect(() => {
    live.current = { disabled, kind: kindChoice, onLog };
  });

  const log = useCallback((text: string, stream: LogStream = "runner") => {
    live.current.onLog(text, stream);
  }, []);

  /** Reads one picked/dropped file (read-only in Rust: nothing is written on a sniff). */
  const scan = useCallback(
    async (filePath: string, kind: SpecialtyKindChoice): Promise<void> => {
      if (live.current.disabled) return;
      setBusy("scanning");
      setFailure(null);
      setOutcome(null);
      const { value, failure: error } = await sniffSpecialtyArchive(filePath, kindParam(kind));
      setBusy(null);
      setSourcePath(filePath);
      if (error) {
        setSniff(null);
        setFailure(error);
        log(`[specialty] sniff failed — ${error}`, "stderr");
        return;
      }
      if (!value) {
        setSniff(null);
        setFailure("The sniffer returned no result.");
        return;
      }
      setSniff(value);
      if (value.status === "ready") {
        log(
          `[specialty] ${value.file_name}: ${value.kind} (${value.kind_source}) — ${value.title}, ${value.tile_type}, z${value.min_zoom}–${value.max_zoom}, ${value.bytes} byte(s), source sha256 ${value.source_sha256.slice(0, 12)}…`,
        );
      } else {
        log(`[specialty] refused ${value.file_name} (${value.code}) — ${value.reason}`, "stderr");
      }
    },
    [log],
  );
  useEffect(() => {
    scanRef.current = (filePath: string) => void scan(filePath, live.current.kind);
  });

  // The OS drop channel is webview-wide: a drop counts only when it lands inside the drop area.
  const { zoneRef, dragActive } = useFileDropZone({
    enabled: !disabled,
    onDrop: (filePath) => scanRef.current(filePath),
    onBlocked: () =>
      log("[specialty] a pipeline stage is running — wait for it to settle before dropping", "stderr"),
  });

  // A file the catalog modal's drop zone already chose: sniff it once when the panel appears.
  // The path guard makes a re-render (or StrictMode's second run) a no-op.
  const seededPathRef = useRef("");
  useEffect(() => {
    const seedPath = seed?.path ?? "";
    if (!seedPath || seededPathRef.current === seedPath) return;
    seededPathRef.current = seedPath;
    const choice = normalizeKindChoice(seed?.kind);
    setKindChoice(choice);
    setKindText(kindLabel(choice));
    void scan(seedPath, choice);
  }, [seed, scan]);

  async function chooseFile(): Promise<void> {
    if (disabled || busy !== null) return;
    const picked = await pickFile({
      title: "Choose a specialty overlay archive",
      extensions: ["pmtiles"],
    });
    if (!picked.ok) {
      setFailure(picked.reason ?? "The file picker is unavailable.");
      return;
    }
    if (picked.cancelled || !picked.path) return;
    await scan(picked.path, kindChoice);
  }

  async function importArchive(): Promise<void> {
    if (!sourcePath || !sniff || sniff.status !== "ready" || disabled || busy !== null) return;
    setBusy("importing");
    setFailure(null);
    const { value, failure: error } = await ingestSpecialtyArchive(
      sourcePath,
      kindParam(kindChoice),
    );
    setBusy(null);
    if (error) {
      setFailure(error);
      log(`[specialty] ingest failed — ${error}`, "stderr");
      return;
    }
    if (!value) {
      setFailure("The ingest returned no outcome.");
      return;
    }
    setOutcome(value);
    if (value.status === "refused") {
      log(`[specialty] refused (${value.code}) — ${value.reason}`, "stderr");
      return;
    }
    const replaced =
      value.replaced_archive_ids.length > 0
        ? `; replaced ${value.replaced_archive_ids.join(", ")}`
        : "";
    log(
      `[specialty] ${value.status} ${value.kind} archive ${value.archive_id} (${value.bytes} byte(s), output sha256 ${value.output_sha256.slice(0, 12)}…)${replaced}`,
    );
    await onInstalled();
  }

  function selectKind(value: string): void {
    const next = normalizeKindChoice(value);
    setKindChoice(next);
    setKindText(kindLabel(next));
    setOutcome(null);
    if (sourcePath) void scan(sourcePath, next);
  }

  const ready = sniff !== null && sniff.status === "ready";
  const refused = sniff !== null && sniff.status === "refused";

  return (
    <Card
      variant="sunken"
      padding="md"
      className={
        dragActive
          ? "chart-catalog__dropzone chart-catalog__dropzone--active"
          : "chart-catalog__dropzone"
      }
    >
      <div className="ui-stack ui-stack--tight" ref={zoneRef}>
        <span className="ui-section-sub">Specialty overlay archives (BOEM / USACE) - DROP ZONE</span>
        <span className="ui-hint">
          Drop a baked <code>.pmtiles</code> overlay archive here, or choose a file. A specialty
          archive is drawn above the chart and is never the active chart; one archive per overlay
          kind — importing a new one replaces the previous archive of the same kind.
        </span>
        <div className="ui-cluster">
          <Button
            variant="secondary"
            radius="lg"
            disabled={disabled || busy !== null}
            onClick={() => void chooseFile()}
          >
            {busy === "scanning" ? "Reading…" : "Choose file…"}
          </Button>
          {busy !== null ? (
            <Spinner
              label={
                busy === "scanning"
                  ? "Reading the archive…"
                  : "Importing the overlay archive…"
              }
              size="sm"
            />
          ) : null}
          {dragActive ? <span className="ui-hint">Release to read the archive.</span> : null}
        </div>
      </div>

      <Combobox
        label="Overlay kind"
        hint="“Detect from file” reads the archive's own vector layers. Choosing a kind is a check, not a claim: a file that proves the other kind is refused."
        value={kindText}
        onValueChange={setKindText}
        selectedValue={kindChoice}
        options={KIND_OPTIONS}
        onSelect={selectKind}
        disabled={disabled || busy !== null}
      />

      {sniff ? (
        <div className="ui-stack ui-stack--tight">
          <div className="ui-defrow">
            <span className="ui-defrow__label">File</span>
            <span className="ui-defrow__value">{sniff.file_name}</span>
          </div>
          <div className="ui-defrow">
            <span className="ui-defrow__label">Kind</span>
            <span className="ui-defrow__value">
              {ready ? `${sniff.kind} (${sniff.kind_source})` : `refused (${sniff.code})`}
            </span>
          </div>
          {ready ? (
            <>
              <div className="ui-defrow">
                <span className="ui-defrow__label">Archive</span>
                <span className="ui-defrow__value">
                  {sniff.title} · {sniff.tile_type} · z{sniff.min_zoom}–{sniff.max_zoom}
                </span>
              </div>
              <div className="ui-defrow">
                <span className="ui-defrow__label">Source</span>
                <span className="ui-defrow__value">
                  {sniff.bytes} byte(s) · sha256 {sniff.source_sha256.slice(0, 12)}…
                </span>
              </div>
            </>
          ) : null}
        </div>
      ) : null}

      {refused ? (
        <Toast
          variant={sniff.code === "bake-required" ? "warning" : "danger"}
          title={sniff.code === "bake-required" ? "Conversion required" : "Unrecognized file type"}
        >
          {sniff.reason}
        </Toast>
      ) : null}

      {ready ? (
        <div className="ui-cluster">
          <Button
            variant="primary"
            radius="lg"
            disabled={disabled || busy !== null}
            onClick={() => void importArchive()}
          >
            {busy === "importing" ? "Importing…" : "Import overlay archive"}
          </Button>
        </div>
      ) : null}

      {outcome && outcome.status !== "refused" ? (
        <Toast
          variant="success"
          title={outcome.status === "already-installed" ? "Already installed" : "Overlay archive installed"}
        >
          {outcome.kind} · {outcome.title} — {outcome.bytes} byte(s), archive {outcome.archive_id}.
          {outcome.activated ? "" : " Drawn above the chart; the active chart is unchanged."}
          {outcome.replaced_archive_ids.length > 0
            ? ` Replaced ${outcome.replaced_archive_ids.join(", ")}.`
            : ""}
          {outcome.receipt_written ? "" : " The receipt could not be written (the install stands)."}
        </Toast>
      ) : null}

      {outcome && outcome.status === "refused" ? (
        <Toast variant="danger" title="Unrecognized file type">
          {outcome.reason}
        </Toast>
      ) : null}

      {failure ? (
        <Toast variant="danger" title="Specialty overlay ingest">
          {failure}
        </Toast>
      ) : null}
    </Card>
  );
}

export default SpecialtyIngestPanel;
