/**
 * ChartCatalogModal.tsx — the catalog-first chart management surface (Phase 13B).
 *
 * Opened from the Charts section of `SetupDrawer`; a dedicated `Modal size="lg"` because the
 * drawer's 320 px section cannot host filters, a multi-select list, a dry-run summary and the
 * installed list without becoming the stacked form/table/manager the interface standard forbids.
 *
 * Contracts:
 *   • Everything is read/written through the guarded chart door (`src/chart.ts`) — no SQL, no path
 *     from this file except the manifest the native picker (`pickFile`) returned.
 *   • The dry-run is an explicit step: selection changes invalidate the plan until reviewed again.
 *   • Facts are plain text; `Badge` is used only for warnings (`Stale`, `Update available`,
 *     the reserved-kind flag).  An unstated size or issue date says so — never a fabricated zero.
 *   • No background refresh, no timer: the catalog is read when the modal opens or a filter /
 *     action changes, and staleness is a visible fact only while the operator looks at it.
 *   • `Spinner` marks in-flight work; `Progress` is never given a make-believe percentage.
 */
import { useEffect, useRef, useState } from "react";

import {
  activateInstalledChart,
  cancelChartInstall,
  getChartCatalog,
  importChartCatalog,
  installChartCatalogEntries,
  onChartDownloadProgress,
  previewChartCatalogInstall,
  refreshChartCatalogSource,
} from "../chart";
import { pickFile } from "../fileOps";
import { formatBytes, formatEpochDate, formatEtaSeconds } from "../format";
import type {
  ChartBounds,
  ChartCatalogEntryInfo,
  ChartCatalogFilter,
  ChartCatalogSourceInfo,
  ChartCatalogView,
  ChartCoverage,
  ChartDownloadProgress,
  ChartInstallPlan,
} from "../types";
import { EMPTY_CHART_CATALOG_VIEW } from "../types";
import { ChartConversionModal } from "./ChartConversionModal";
import {
  Badge,
  Button,
  Card,
  Checkbox,
  Combobox,
  Modal,
  Progress,
  RadioGroup,
  Spinner,
  Toast,
  type ComboboxOption,
  type RadioOption,
} from "./ui";

type InstallStatusFilter = "all" | "installed" | "not-installed";

const STATUS_OPTIONS: ReadonlyArray<RadioOption<InstallStatusFilter>> = [
  { value: "all", label: "All" },
  { value: "installed", label: "Installed" },
  { value: "not-installed", label: "Not installed" },
];

interface CatalogNotice {
  id: number;
  variant: "success" | "warning" | "danger";
  title: string;
  message: string;
}

export interface ChartCatalogModalProps {
  open: boolean;
  onClose: () => void;
  /** The persisted `chart_stale_after_days` preference; 0 disables the stale flag. */
  staleAfterDays: number;
  /** Installed archives from the chart status — owned by `ChartView`. */
  installed: ChartCoverage[];
  /** Reads the live map bounds at the moment the operator ticks "In current map view". */
  captureViewBounds: () => ChartBounds | null;
  /** The charts root, shown so an operator can find the converted-archives inbox. */
  chartsDirectory: string;
  /** Persisted `chart_conversion_auto`: start conversion right after a bundle download. */
  autoConvert: boolean;
  /**
   * Called after an install that changed the installed archives (or an activation).  Lets the
   * parent re-read its chart status so the installed-archives list and active chart stay in sync.
   */
  onArchivesChanged: () => void;
}

/** Whether an entry can be selected for install/overwrite. */
function isSelectable(entry: ChartCatalogEntryInfo): boolean {
  return entry.kind_installable && entry.source_supported;
}

function installButtonLabel(jobRunning: boolean, currentPlan: ChartInstallPlan | null): string {
  if (jobRunning) return "Working…";
  if (!currentPlan) return "Install selected";
  if (currentPlan.install_count > 0) return `Install ${currentPlan.install_count}`;
  if (currentPlan.download_count > 0) return `Download ${currentPlan.download_count}`;
  return "Install selected";
}

/** One source's headline line — a registered adapter with no fetched catalog says so plainly. */
function sourceSummary(source: ChartCatalogSourceInfo): string {
  const notFetched =
    source.entry_count === 0 && !source.source_file_name && source.issued_epoch_secs <= 0;
  if (notFetched) return "not fetched yet";
  const title = source.title || source.catalog_id || "catalog";
  const issued =
    source.issued_epoch_secs > 0
      ? `issued ${formatEpochDate(source.issued_epoch_secs)}`
      : "issue date not recorded";
  return `${title} · ${source.entry_count} entry(ies) · ${issued} · ${source.source_file_name || "feed"}`;
}

function phaseLabel(phase: string): string {
  switch (phase) {
    case "download":
      return "Downloading";
    case "verify":
      return "Verifying size and checksum";
    case "extract":
      return "Extracting S-57 bundle";
    case "install":
      return "Installing tile archive";
    case "done":
      return "Installed";
    case "cancelled":
      return "Cancelled";
    case "failed":
      return "Failed";
    default:
      return phase;
  }
}

function statesLabel(entry: ChartCatalogEntryInfo): string {
  return entry.states.length > 0 ? entry.states.join(", ") : "state not stated";
}

function sourceMetadata(entry: ChartCatalogEntryInfo): string {
  const parts = [entry.kind, entry.source_kind];
  if (entry.region) parts.push(`region ${entry.region}`);
  parts.push(statesLabel(entry));
  parts.push(entry.scale_band || "scale band not stated");
  parts.push(`z${entry.min_zoom}–${entry.max_zoom}`);
  parts.push(sizeLabel(entry.bytes));
  if (entry.source_revision) parts.push(`rev ${entry.source_revision}`);
  parts.push(issuedLabel(entry));
  return parts.join(" · ");
}

function sizeLabel(bytes: number | null): string {
  return bytes === null ? "size not stated" : formatBytes(bytes);
}

function ageLabel(ageDays: number | null): string {
  if (ageDays === null) return "age not recorded";
  if (ageDays < 0) return "issue date is in the future";
  return `${ageDays} day(s) old`;
}

function issuedLabel(entry: ChartCatalogEntryInfo): string {
  if (entry.catalog_issued_epoch_secs <= 0) return "issue date not recorded";
  return `issued ${formatEpochDate(entry.catalog_issued_epoch_secs)} · ${ageLabel(entry.age_days)}`;
}

function boundsLabel(bounds: ChartBounds): string {
  return `Bounds captured: ${bounds.min_longitude.toFixed(2)}, ${bounds.min_latitude.toFixed(2)} → ${bounds.max_longitude.toFixed(2)}, ${bounds.max_latitude.toFixed(2)}`;
}

function sizeSummary(plan: ChartInstallPlan): string {
  const unknown = plan.bytes_unknown_entries;
  if (plan.approx_bytes === null) {
    return unknown > 0 ? `size not stated for ${unknown} entry(ies)` : "no entries to install";
  }
  const stated = `${formatBytes(plan.approx_bytes)} stated for ${plan.bytes_known_entries} entry(ies)`;
  return unknown > 0 ? `${stated} · size not stated for ${unknown} entry(ies)` : stated;
}

export function ChartCatalogModal({
  open,
  onClose,
  staleAfterDays,
  installed,
  captureViewBounds,
  chartsDirectory,
  autoConvert,
  onArchivesChanged,
}: ChartCatalogModalProps) {
  const [view, setView] = useState<ChartCatalogView>(EMPTY_CHART_CATALOG_VIEW);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [regionText, setRegionText] = useState("");
  const [region, setRegion] = useState("");
  const [stateText, setStateText] = useState("");
  const [stateFilter, setStateFilter] = useState("");
  const [scaleText, setScaleText] = useState("");
  const [scaleBand, setScaleBand] = useState("");
  const [kindText, setKindText] = useState("");
  const [kindFilter, setKindFilter] = useState("");
  const [sourceText, setSourceText] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<InstallStatusFilter>("all");
  const [staleOnly, setStaleOnly] = useState(false);
  const [useView, setUseView] = useState(false);
  const [capturedBounds, setCapturedBounds] = useState<ChartBounds | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [plan, setPlan] = useState<ChartInstallPlan | null>(null);
  const [notices, setNotices] = useState<CatalogNotice[]>([]);
  const [downloads, setDownloads] = useState<Record<string, ChartDownloadProgress>>({});
  const [runningJob, setRunningJob] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [conversionOpen, setConversionOpen] = useState(false);
  const [conversionIds, setConversionIds] = useState<string[]>([]);
  const [conversionTitles, setConversionTitles] = useState<Record<string, string>>({});
  const [pendingConversionIds, setPendingConversionIds] = useState<string[]>([]);
  const [reloadToken, setReloadToken] = useState(0);
  const noticeId = useRef(0);
  const runningJobRef = useRef<string | null>(null);

  const refresh = () => setReloadToken((token) => token + 1);

  // Progress events are scoped to the running job; a late event from an older job is ignored.
  useEffect(() => {
    if (!open) return;
    let disposed = false;
    let unlisten: (() => void) | null = null;
    void onChartDownloadProgress((progress) => {
      if (disposed) return;
      if (runningJobRef.current === null || progress.job_id !== runningJobRef.current) return;
      const key = progress.entry_id ?? "catalog";
      setDownloads((previous) => ({ ...previous, [key]: progress }));
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [open]);

  function pushNotice(variant: CatalogNotice["variant"], title: string, message: string): void {
    noticeId.current += 1;
    const notice: CatalogNotice = { id: noticeId.current, variant, title, message };
    setNotices((previous) => [...previous, notice].slice(-4));
  }

  // A closed modal forgets its transient state; the catalog itself is read on every open.
  useEffect(() => {
    if (open) return;
    runningJobRef.current = null;
    setSelected(new Set());
    setPlan(null);
    setUseView(false);
    setCapturedBounds(null);
    setNotices([]);
    setDownloads({});
    setRunningJob(null);
    setCancelling(false);
    setConversionOpen(false);
    setConversionIds([]);
    setConversionTitles({});
    setPendingConversionIds([]);
    setFailure(null);
  }, [open]);

  // Read the catalog whenever the modal opens or a filter/action changes.
  useEffect(() => {
    if (!open) return;
    let disposed = false;
    setLoading(true);
    const filter: ChartCatalogFilter = {
      region: region || null,
      state: stateFilter || null,
      scale_band: scaleBand || null,
      kind: kindFilter || null,
      source_id: sourceFilter || null,
      install_status: statusFilter,
      stale_only: staleOnly,
      bounds: capturedBounds,
    };
    void getChartCatalog(filter, staleAfterDays).then(({ value, failure: error }) => {
      if (disposed) return;
      setLoading(false);
      if (error || !value) {
        setFailure(error ?? "The chart catalog could not be read.");
        return;
      }
      setView(value);
    });
    return () => {
      disposed = true;
    };
    // `reloadToken` is the explicit refresh trigger; the filter primitives are the dependencies.
  }, [
    open,
    staleAfterDays,
    region,
    stateFilter,
    scaleBand,
    kindFilter,
    sourceFilter,
    statusFilter,
    staleOnly,
    capturedBounds,
    reloadToken,
  ]);

  async function refreshSource(sourceId: string, displayName: string): Promise<void> {
    setBusy(true);
    setFailure(null);
    try {
      const { value, failure: error } = await refreshChartCatalogSource(sourceId);
      if (error || !value) {
        setFailure(error ?? `${displayName} catalog could not be refreshed.`);
        return;
      }
      pushNotice(
        "success",
        `${displayName} catalog refreshed`,
        `${value.title || value.catalog_id} — ${value.entry_count} entry(ies)` +
          (value.issued_epoch_secs > 0
            ? `, catalog dated ${formatEpochDate(value.issued_epoch_secs)}`
            : ", issue date not recorded") +
          ".",
      );
      setSelected(new Set());
      setPlan(null);
      refresh();
    } finally {
      setBusy(false);
    }
  }

  async function importManifest(): Promise<void> {
    setBusy(true);
    setFailure(null);
    try {
      const picked = await pickFile({
        title: "Choose a chart catalog manifest",
        extensions: ["json"],
      });
      if (!picked.ok) {
        setFailure(picked.reason ?? "The file picker is unavailable.");
        return;
      }
      if (picked.cancelled || !picked.path) return;
      const { value, failure: error } = await importChartCatalog(picked.path);
      if (error || !value) {
        setFailure(error ?? "The manifest could not be imported.");
        return;
      }
      pushNotice(
        "success",
        "Catalog imported",
        `${value.title || value.catalog_id} — ${value.entry_count} entry(ies).`,
      );
      setSelected(new Set());
      setPlan(null);
      refresh();
    } finally {
      setBusy(false);
    }
  }

  async function reviewSelection(): Promise<void> {
    const ids = [...selected];
    if (ids.length === 0) return;
    setBusy(true);
    setFailure(null);
    try {
      const { value, failure: error } = await previewChartCatalogInstall(ids);
      if (error || !value) {
        setFailure(error ?? "The selection could not be reviewed.");
        return;
      }
      setPlan(value);
    } finally {
      setBusy(false);
    }
  }

  async function installSelected(): Promise<void> {
    if (!plan || (plan.install_count === 0 && plan.download_count === 0)) return;
    const jobId = `job-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    runningJobRef.current = jobId;
    setRunningJob(jobId);
    setCancelling(false);
    setDownloads({});
    setBusy(true);
    setFailure(null);
    try {
      const { value, failure: error } = await installChartCatalogEntries([...selected], jobId);
      if (error || !value) {
        setFailure(error ?? "The selected charts could not be installed.");
        return;
      }
      const installedCount = value.installed.length;
      if (installedCount > 0) {
        const overwrote = value.installed.some((item) => item.overwrote);
        pushNotice(
          "success",
          "Charts installed",
          `${installedCount} installed${overwrote ? " (overwrote existing)" : ""}${
            value.skipped.length > 0 ? `, ${value.skipped.length} skipped` : ""
          }.`,
        );
      } else {
        // Zero installed is never a completed run: state it plainly, even when the only outcome
        // was a skip.  Failed / cancelled / pending items below add their own reasons.
        const parts: string[] = [];
        if (value.failed.length > 0) parts.push(`${value.failed.length} failed`);
        if (value.cancelled.length > 0) parts.push(`${value.cancelled.length} cancelled`);
        if (value.pending_conversion.length > 0) {
          parts.push(`${value.pending_conversion.length} awaiting conversion`);
        }
        if (value.skipped.length > 0) parts.push(`${value.skipped.length} skipped`);
        const detail = parts.length > 0 ? parts.join(", ") : "the run produced no installed archives";
        pushNotice("warning", "Nothing installed", `No tile archive was installed — ${detail}.`);
      }
      for (const item of value.skipped) {
        pushNotice("warning", item.title || item.entry_id, item.reason);
      }
      for (const item of value.pending_conversion) {
        pushNotice("warning", item.title || item.entry_id, item.reason);
      }
      for (const item of value.cancelled) {
        pushNotice(
          "warning",
          item.title || item.entry_id,
          "Cancelled before it was installed — the existing archive is unchanged.",
        );
      }
      for (const item of value.failed) {
        pushNotice("danger", item.title || item.entry_id, item.reason);
      }
      if (value.pending_conversion.length > 0) {
        const ids = value.pending_conversion.map((item) => item.entry_id);
        const titles: Record<string, string> = {};
        for (const item of value.pending_conversion) {
          titles[item.entry_id] = item.title || item.entry_id;
        }
        setPendingConversionIds(ids);
        setConversionTitles((previous) => ({ ...previous, ...titles }));
        if (autoConvert) openConversion(ids);
      }
      if (installedCount > 0) {
        setSelected(new Set());
        setPlan(null);
        refresh();
        onArchivesChanged();
      } else if (value.pending_conversion.length > 0) {
        // A bundle was downloaded even though nothing installed, so the plan's download states
        // are stale: keep the selection but require a fresh Review before the Install button.
        setPlan(null);
        refresh();
      }
      // Zero installed with only failures/cancellations/skips: keep the selection and the plan so
      // the operator can retry directly instead of re-selecting and re-reviewing.
    } finally {
      runningJobRef.current = null;
      setRunningJob(null);
      setCancelling(false);
      setBusy(false);
    }
  }

  async function cancelRunning(): Promise<void> {
    if (!runningJob) return;
    setCancelling(true);
    await cancelChartInstall(runningJob);
  }

  async function activateInstalled(archiveId: string): Promise<void> {
    setBusy(true);
    setFailure(null);
    try {
      const { value, failure: error } = await activateInstalledChart(archiveId);
      if (error || !value) {
        setFailure(error ?? "The archive could not be activated.");
        return;
      }
      pushNotice("success", "Active chart changed", `${value.title} is now the active chart.`);
      refresh();
      onArchivesChanged();
    } finally {
      setBusy(false);
    }
  }

  function toggleEntry(entryId: string, next: boolean): void {
    setSelected((previous) => {
      const nextSet = new Set(previous);
      if (next) nextSet.add(entryId);
      else nextSet.delete(entryId);
      return nextSet;
    });
    setPlan(null);
  }

  function selectAllShown(next: boolean): void {
    setSelected((previous) => {
      const nextSet = new Set(previous);
      for (const entry of view.entries) {
        if (!isSelectable(entry)) continue;
        if (next) nextSet.add(entry.entry_id);
        else nextSet.delete(entry.entry_id);
      }
      return nextSet;
    });
    setPlan(null);
  }

  function clearSelection(): void {
    setSelected(new Set());
    setPlan(null);
  }

  function openConversion(entryIds: string[]): void {
    if (entryIds.length === 0) return;
    setConversionIds(entryIds);
    setConversionOpen(true);
  }

  /** After the conversion modal verified and installed archives: reload + sync the parent. */
  function conversionInstalled(): void {
    setPendingConversionIds([]);
    setConversionIds([]);
    setConversionOpen(false);
    setSelected(new Set());
    setPlan(null);
    refresh();
    onArchivesChanged();
  }

  function toggleUseView(next: boolean): void {
    setPlan(null);
    if (!next) {
      setUseView(false);
      setCapturedBounds(null);
      return;
    }
    const bounds = captureViewBounds();
    if (!bounds) {
      setFailure("The current map view could not be read.");
      return;
    }
    setCapturedBounds(bounds);
    setUseView(true);
  }

  const regionOptions: ComboboxOption[] = [
    { value: "", label: "Any region" },
    ...view.facets.regions.map((value) => ({ value, label: value })),
  ];
  const stateOptions: ComboboxOption[] = [
    { value: "", label: "Any state" },
    ...view.facets.states.map((value) => ({ value, label: value })),
  ];
  const scaleOptions: ComboboxOption[] = [
    { value: "", label: "Any scale band" },
    ...view.facets.scale_bands.map((value) => ({ value, label: value })),
  ];
  const kindOptions: ComboboxOption[] = [
    { value: "", label: "Any kind" },
    ...view.facets.kinds.map((value) => ({ value, label: value })),
  ];
  const sourceOptions: ComboboxOption[] = [
    { value: "", label: "Any source" },
    ...view.sources.map((source) => ({
      value: source.source_id,
      label: source.display_name,
    })),
  ];
  const showStateFilter = view.facets.states.length > 0 || stateFilter !== "";
  const showKindFilter = view.facets.kinds.length > 1 || kindFilter !== "";
  const showSourceFilter = view.sources.length > 1 || sourceFilter !== "";
  const selectableShown = view.entries.filter(isSelectable);
  const allShownSelected =
    selectableShown.length > 0 && selectableShown.every((entry) => selected.has(entry.entry_id));
  const staleEnabled = staleAfterDays > 0;
  const scopeLabel =
    stateFilter !== "" ? ` in ${stateFilter}` : region !== "" ? ` in region ${region}` : "";

  const conversionTitleMap: Record<string, string> = { ...conversionTitles };
  for (const entry of view.entries) {
    if (!(entry.entry_id in conversionTitleMap)) {
      conversionTitleMap[entry.entry_id] = entry.title;
    }
  }

  const catalogModal = (
    <Modal
      open={open}
      size="lg"
      title="Chart catalog"
      onClose={onClose}
      dismissible={runningJob === null}
      inert={conversionOpen}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy || runningJob !== null}>
            Close
          </Button>
          <Button
            variant="secondary"
            radius="lg"
            disabled={busy || runningJob !== null || selected.size === 0}
            onClick={() => void reviewSelection()}
          >
            Review selection ({selected.size})
          </Button>
          <Button
            variant="primary"
            radius="lg"
            disabled={
              busy ||
              runningJob !== null ||
              !plan ||
              (plan.install_count === 0 && plan.download_count === 0)
            }
            onClick={() => void installSelected()}
          >
            {installButtonLabel(runningJob !== null, plan)}
          </Button>
        </>
      }
    >
      <div className="ui-stack">
        {failure ? (
          <Toast variant="danger" title="Chart catalog" onDismiss={() => setFailure(null)}>
            {failure}
          </Toast>
        ) : null}
        {notices.map((notice) => (
          <Toast
            key={notice.id}
            variant={notice.variant}
            title={notice.title}
            onDismiss={() => setNotices((previous) => previous.filter((item) => item.id !== notice.id))}
          >
            {notice.message}
          </Toast>
        ))}

        {runningJob ? (
          <Card variant="sunken" padding="md">
            <div className="ui-stack ui-stack--tight chart-catalog__progress">
              <div className="ui-cluster">
                <span className="ui-section-sub">Transfer</span>
                <Spinner label="Transfer in progress…" size="sm" />
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={cancelling}
                  onClick={() => void cancelRunning()}
                >
                  {cancelling ? "Cancelling…" : "Cancel"}
                </Button>
              </div>
              {Object.entries(downloads).length === 0 ? (
                <span className="ui-hint">Starting…</span>
              ) : null}
              {Object.entries(downloads).map(([key, sample]) => {
                const total = sample.total_bytes;
                const entryTitle =
                  view.entries.find((entry) => entry.entry_id === sample.entry_id)?.title ??
                  sample.entry_id ??
                  "Catalog";
                return (
                  <div className="chart-catalog__progress-row" key={key}>
                    <span className="ui-hint">
                      {entryTitle} · {phaseLabel(sample.phase)}
                    </span>
                    {sample.phase === "download" && total !== null && total > 0 ? (
                      <>
                        <Progress
                          value={sample.bytes_downloaded}
                          max={total}
                          label={`${entryTitle} download progress`}
                        />
                        <span className="ui-hint">
                          {formatBytes(sample.bytes_downloaded)} of {formatBytes(total)}
                          {sample.bytes_remaining !== null
                            ? ` · ${formatBytes(sample.bytes_remaining)} left`
                            : ""}
                          {` · ETA ${formatEtaSeconds(sample.eta_seconds)}`}
                        </span>
                      </>
                    ) : (
                      <span className="ui-hint">
                        {sample.phase === "download"
                          ? `${formatBytes(sample.bytes_downloaded)} downloaded`
                          : phaseLabel(sample.phase)}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </Card>
        ) : null}

        {view.entries.some((entry) => entry.payload_form === "s57-enc-zip") ? (
          <p className="ui-hint">
            Converted archives inbox:{" "}
            {chartsDirectory ? `${chartsDirectory}\\converted` : "charts/converted"} — a converted
            PMTiles plus its receipt is installed from here.
          </p>
        ) : null}

        {pendingConversionIds.length > 0 ? (
          <Card variant="sunken" padding="md">
            <div className="ui-cluster">
              <span className="ui-hint">
                {pendingConversionIds.length} downloaded S-57 bundle(s) await conversion before they
                can be installed.
              </span>
              <Button
                variant="secondary"
                radius="lg"
                disabled={busy || runningJob !== null || conversionOpen}
                onClick={() => openConversion(pendingConversionIds)}
              >
                Convert downloaded bundle…
              </Button>
            </div>
          </Card>
        ) : null}

        <div className="ui-cluster chart-catalog__head">
          <div className="ui-stack ui-stack--tight chart-catalog__headline">
            {view.sources.length > 0 ? (
              view.sources.map((source) => (
                <p className="ui-hint" key={source.source_id}>
                  {source.display_name}: {sourceSummary(source)}
                </p>
              ))
            ) : (
              <p className="ui-hint">
                No catalog sources registered. Import a local manifest JSON, or run a remote source
                check.
              </p>
            )}
            {loading || busy ? (
              <Spinner label={busy ? "Working…" : "Loading catalog…"} size="sm" />
            ) : null}
          </div>
          <div className="ui-cluster">
            {view.sources
              .filter((source) => source.refreshable)
              .map((source) => (
                <Button
                  key={source.source_id}
                  variant="secondary"
                  radius="lg"
                  disabled={busy}
                  onClick={() => void refreshSource(source.source_id, source.display_name)}
                >
                  Check {source.display_name} catalog…
                </Button>
              ))}
            <Button variant="secondary" radius="lg" disabled={busy} onClick={() => void importManifest()}>
              Import manifest…
            </Button>
          </div>
        </div>

        <div className="chart-catalog__filters">
          <Combobox
            label="Region"
            listboxLabel="Region"
            value={regionText}
            onValueChange={setRegionText}
            onSelect={(value) => {
              setRegion(value);
              setPlan(null);
            }}
            selectedValue={region || null}
            options={regionOptions}
            placeholder="Any region"
            disabled={busy}
            emptyMessage="No region matches that."
          />
          {showStateFilter ? (
            <Combobox
              label="State"
              listboxLabel="State"
              value={stateText}
              onValueChange={setStateText}
              onSelect={(value) => {
                setStateFilter(value);
                setPlan(null);
              }}
              selectedValue={stateFilter || null}
              options={stateOptions}
              placeholder="Any state"
              disabled={busy}
              emptyMessage="No state matches that."
            />
          ) : null}
          <Combobox
            label="Scale band"
            listboxLabel="Scale band"
            value={scaleText}
            onValueChange={setScaleText}
            onSelect={(value) => {
              setScaleBand(value);
              setPlan(null);
            }}
            selectedValue={scaleBand || null}
            options={scaleOptions}
            placeholder="Any scale band"
            disabled={busy}
            emptyMessage="No scale band matches that."
          />
          {showSourceFilter ? (
            <Combobox
              label="Source"
              listboxLabel="Source"
              value={sourceText}
              onValueChange={setSourceText}
              onSelect={(value) => {
                setSourceFilter(value);
                setPlan(null);
              }}
              selectedValue={sourceFilter || null}
              options={sourceOptions}
              placeholder="Any source"
              disabled={busy}
              emptyMessage="No source matches that."
            />
          ) : null}
          {showKindFilter ? (
            <Combobox
              label="Kind"
              listboxLabel="Kind"
              value={kindText}
              onValueChange={setKindText}
              onSelect={(value) => {
                setKindFilter(value);
                setPlan(null);
              }}
              selectedValue={kindFilter || null}
              options={kindOptions}
              placeholder="Any kind"
              disabled={busy}
              emptyMessage="No kind matches that."
            />
          ) : null}
          <div className="ui-field">
            <span className="ui-label">Install status</span>
            <RadioGroup<InstallStatusFilter>
              name="chart-catalog-status"
              label="Install status"
              value={statusFilter}
              options={STATUS_OPTIONS}
              disabled={busy}
              onChange={(value) => {
                setStatusFilter(value);
                setPlan(null);
              }}
            />
          </div>
          <div className="ui-stack ui-stack--tight">
            <Checkbox
              checked={useView}
              onChange={toggleUseView}
              label="In current map view"
              hint={
                capturedBounds
                  ? `${boundsLabel(capturedBounds)} — untick to clear.`
                  : "Captures the map bounds when ticked."
              }
              disabled={busy}
            />
            <Checkbox
              checked={staleOnly}
              onChange={(next) => {
                setStaleOnly(next);
                setPlan(null);
              }}
              label="Stale only"
              hint={
                staleEnabled
                  ? `Issued more than ${staleAfterDays} day(s) ago.`
                  : "Set a staleness threshold in Settings → Appearance to enable this filter."
              }
              disabled={busy || !staleEnabled}
            />
          </div>
        </div>

        <div className="ui-cluster chart-catalog__selection">
          <Checkbox
            checked={allShownSelected}
            onChange={selectAllShown}
            label={`Select all shown${scopeLabel} (${selectableShown.length})`}
            disabled={busy || selectableShown.length === 0}
          />
          <Button
            variant="ghost"
            size="sm"
            disabled={busy || selected.size === 0}
            onClick={clearSelection}
          >
            Clear all
          </Button>
          <span className="ui-hint">{selected.size} selected</span>
        </div>

        <div className="chart-catalog__list ui-scroll" role="group" aria-label="Catalog entries">
          {view.entries.length === 0 ? (
            <p className="ui-hint">
              {view.sources.length > 0
                ? "No catalog entries match these filters."
                : "Import a manifest or check a remote catalog to list charts here."}
            </p>
          ) : (
            view.entries.map((entry) => {
              const checked = selected.has(entry.entry_id);
              const selectable = isSelectable(entry);
              const isStale =
                entry.age_days !== null && staleEnabled && entry.age_days > staleAfterDays;
              return (
                <div className="chart-catalog__row" key={entry.entry_id}>
                  <Checkbox
                    checked={checked}
                    onChange={(next) => toggleEntry(entry.entry_id, next)}
                    disabled={busy || !selectable}
                    label={<span className="chart-catalog__title">{entry.title}</span>}
                    ariaLabel={`Select ${entry.title}`}
                  />
                  <p className="ui-hint">{sourceMetadata(entry)}</p>
                  <div className="ui-cluster chart-catalog__flags">
                    {entry.install_state === "installed" ? (
                      <span className="ui-hint">
                        Installed{entry.installed_is_active ? " · active" : ""}
                        {entry.installed_epoch_secs
                          ? ` ${formatEpochDate(entry.installed_epoch_secs)}`
                          : ""}
                      </span>
                    ) : null}
                    {entry.install_state === "update-available" ? (
                      <Badge variant="warning">Update available</Badge>
                    ) : null}
                    {isStale ? <Badge variant="warning">Stale</Badge> : null}
                    {entry.conversion_state === "pending" ? (
                      <Badge variant="warning">Conversion pending</Badge>
                    ) : null}
                    {entry.download_state === "downloaded" ? (
                      <span className="ui-hint">Bundle downloaded</span>
                    ) : null}
                    {entry.download_state === "downloaded" &&
                    entry.conversion_state !== "ready" &&
                    entry.source_supported ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={busy || runningJob !== null || conversionOpen}
                        onClick={() => {
                          setConversionTitles((previous) => ({
                            ...previous,
                            [entry.entry_id]: entry.title,
                          }));
                          openConversion([entry.entry_id]);
                        }}
                      >
                        Convert…
                      </Button>
                    ) : null}
                    {entry.conversion_state === "ready" &&
                    entry.install_state === "not-installed" ? (
                      <span className="ui-hint">Converted · install ready</span>
                    ) : null}
                    {!entry.kind_installable || !entry.source_supported ? (
                      <Badge variant="warning">Not installable</Badge>
                    ) : null}
                  </div>
                  {entry.install_state === "update-available" ? (
                    <p className="ui-hint">
                      The catalog identity (checksum or revision) differs from the installed archive
                      — installing overwrites it.
                    </p>
                  ) : null}
                  {!entry.kind_installable && entry.kind_reason ? (
                    <p className="ui-hint">{entry.kind_reason}</p>
                  ) : null}
                  {!entry.source_supported && entry.source_reason ? (
                    <p className="ui-hint">{entry.source_reason}</p>
                  ) : null}
                </div>
              );
            })
          )}
        </div>

        {installed.length > 0 ? (
          <div className="ui-stack ui-stack--tight">
            <span className="ui-section-sub">Installed archives ({installed.length})</span>
            {installed.map((row) => (
              <div className="chart-catalog__row" key={row.archive_id}>
                <div className="chart-catalog__rowhead">
                  <div className="ui-stack ui-stack--tight">
                    <span className="chart-catalog__title">{row.title}</span>
                    <span className="ui-hint">
                      {row.kind} · {row.archive_id} · installed{" "}
                      {formatEpochDate(row.installed_epoch_secs)}
                      {row.is_active ? " · active" : ""}
                    </span>
                  </div>
                  {!row.is_active ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      onClick={() => void activateInstalled(row.archive_id)}
                    >
                      Use
                    </Button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        ) : null}

        {plan ? (
          <Card variant="sunken" padding="md">
            <div className="ui-stack ui-stack--tight">
              <span className="ui-section-sub">Dry-run summary</span>
              <div className="ui-defrow">
                <span className="ui-defrow__label">Charts to install</span>
                <span className="ui-defrow__value">
                  {plan.install_count} of {plan.requested} requested
                </span>
              </div>
              <div className="ui-defrow">
                <span className="ui-defrow__label">Downloads</span>
                <span className="ui-defrow__value">
                  {plan.download_count === 0
                    ? "none — bundles already downloaded"
                    : `${plan.download_count} source bundle(s)`}
                </span>
              </div>
              <div className="ui-defrow">
                <span className="ui-defrow__label">Approximate size</span>
                <span className="ui-defrow__value">{sizeSummary(plan)}</span>
              </div>
              <div className="ui-defrow">
                <span className="ui-defrow__label">Overwrites</span>
                <span className="ui-defrow__value">
                  {plan.overwrites.length === 0
                    ? "none"
                    : plan.overwrites.map((item) => `${item.title} (${item.reason})`).join(", ")}
                </span>
              </div>
              <div className="ui-defrow">
                <span className="ui-defrow__label">Conversion pending</span>
                <span className="ui-defrow__value">
                  {plan.conversion_pending.length === 0
                    ? "none"
                    : plan.conversion_pending
                        .map((item) => `${item.title || item.entry_id}: ${item.reason}`)
                        .join("; ")}
                </span>
              </div>
              <div className="ui-defrow">
                <span className="ui-defrow__label">Blocked</span>
                <span className="ui-defrow__value">
                  {plan.blocked.length === 0
                    ? "none"
                    : plan.blocked
                        .map((item) => `${item.title || item.entry_id}: ${item.reason}`)
                        .join("; ")}
                </span>
              </div>
            </div>
          </Card>
        ) : null}
      </div>
    </Modal>
  );

  return (
    <>
      {catalogModal}
      <ChartConversionModal
        open={conversionOpen}
        onClose={() => setConversionOpen(false)}
        entryIds={conversionIds}
        entryTitles={conversionTitleMap}
        onConverted={() => refresh()}
        onInstalled={conversionInstalled}
      />
    </>
  );
}

export default ChartCatalogModal;




