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
 *     Reviewing renders the reviewed-selection summary (id, revision, staleness, bundle state,
 *     planned stage) beside the selection row, with the counts below it.
 *   • Facts are plain text; `Badge` is used only for warnings (`Stale`, `Update available`,
 *     the reserved-kind flag).  An unstated size or issue date says so — never a fabricated zero.
 *   • **Two distinct warning facts, never merged.** `Stale` is age-only: the catalog issue date is
 *     older than the enabled threshold (`stale`, computed once in Rust `stale_state`).
 *     `Update available` is identity drift: the published checksum or adapter revision differs
 *     from the installed archive (`install_state === "update-available"`).  An installed chart
 *     carries a bold `chart-catalog__installed` scan cue with its install date; the
 *     `Bundle downloaded` note is demoted out of the scan line once an archive is installed.
 *   • No background refresh, no timer: the catalog is read when the modal opens or a filter /
 *     action changes, and staleness is a visible fact only while the operator looks at it.
 *   • `Spinner` marks in-flight work; `Progress` is never given a make-believe percentage.
 *   • **Specialty overlay archives (BOEM / USACE) enter here.**  The compact drop zone near the top
 *     takes a baked `.pmtiles` overlay archive (OS drop through `useFileDropZone`, or the native
 *     picker) and opens `ChartPipelineModal` in specialty mode with that path: the Download →
 *     Convert → Install stages are not part of that run.  Catalog selection, the plan and the
 *     ENC bundle copy below are untouched by it.
 */
import { useEffect, useRef, useState } from "react";

import {
  activateInstalledChart,
  bisectChartConversion,
  getChartCatalog,
  importChartCatalog,
  previewChartCatalogInstall,
  refreshChartCatalogSource,
  releaseChartConversionHold,
} from "../chart";
import { planPipelineStages } from "../chartPipeline";
import { useFileDropZone } from "../fileDrop";
import { pickFile } from "../fileOps";
import { formatBytes, formatEpochDate } from "../format";
import type {
  ChartBounds,
  ChartCatalogEntryInfo,
  ChartCatalogFilter,
  ChartCatalogSourceInfo,
  ChartCatalogView,
  ChartConversionState,
  ChartCoverage,
  ChartInstallPlan,
} from "../types";
import { EMPTY_CHART_CATALOG_VIEW } from "../types";
import { ChartPipelineModal } from "./ChartPipelineModal";
import type { SpecialtyIngestSeed } from "./SpecialtyIngestPanel";
import {
  Badge,
  Button,
  Card,
  Checkbox,
  Combobox,
  Modal,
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
  onArchivesChanged: () => void | Promise<void>;
}

/** Whether an entry can be selected for install/overwrite. */
function isSelectable(entry: ChartCatalogEntryInfo): boolean {
  return entry.kind_installable && entry.source_supported;
}

function installButtonLabel(currentPlan: ChartInstallPlan | null): string {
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

function statesLabel(entry: ChartCatalogEntryInfo): string {
  return entry.states.length > 0 ? entry.states.join(", ") : "state not stated";
}

/** What a finished update bisect recorded for this cell at its current revision, in one phrase. */
function conversionFailureLabel(entry: ChartCatalogEntryInfo): string | null {
  const failure = entry.conversion_failure;
  if (!failure) return null;
  if (failure.state === "bad-update") {
    const good = failure.last_good ? ` (last good: ${failure.last_good})` : "";
    return `update ${failure.bad_update || "?"} does not convert${good} — ${failure.reason}`;
  }
  if (failure.state === "unconvertible-base") {
    return `cell is unconvertible — ${failure.reason}`;
  }
  return `conversion verdict "${failure.state}" — ${failure.reason}`;
}

/** The ENC cell id an adapter-prefixed entry id carries (`openwaters-enc:US4LA1FK` → `US4LA1FK`). */
function cellIdLabel(entryId: string): string {
  const at = entryId.indexOf(":");
  return at > 0 ? entryId.slice(at + 1).trim() : "";
}

function sourceMetadata(entry: ChartCatalogEntryInfo): string {
  const parts = [entry.kind, entry.source_kind];
  const cell = cellIdLabel(entry.entry_id);
  if (cell) parts.push(cell);
  if (entry.region) parts.push(`region ${entry.region}`);
  parts.push(statesLabel(entry));
  parts.push(entry.scale_band || "scale band not stated");
  parts.push(`z${entry.min_zoom}–${entry.max_zoom}`);
  parts.push(sizeLabel(entry.bytes));
  if (entry.source_revision) parts.push(`rev ${entry.source_revision}`);
  parts.push(issuedLabel(entry));
  const failure = conversionFailureLabel(entry);
  if (failure) parts.push(failure);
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

/**
 * Whether a source bundle still waits on conversion.
 *
 * Reads the store's three-value `conversion_state` vocabulary literally: only `"pending"` means a
 * conversion is required and no valid receipt exists yet.  A pre-baked source (OpenWaters
 * `.pmtiles`) reports `"not-required"` — a negative `!== "ready"` test counts every downloaded
 * such bundle as pending — and an archive already installed from the entry has nothing left to
 * convert, so `install_state` must not be `"installed"`.
 */
function isDownloadedPendingConversion(entry: ChartCatalogEntryInfo): boolean {
  return (
    entry.download_state === "downloaded" &&
    entry.conversion_state === "pending" &&
    entry.install_state !== "installed"
  );
}

/** The store's three-value conversion vocabulary (`ChartConversionState`) in the operator's words. */
function conversionLabel(state: ChartConversionState): string {
  if (state === "ready") return "converted";
  if (state === "pending") return "conversion pending";
  return "conversion not required";
}

/** Per-entry review lines rendered before the summary counts speak for the rest. */
const REVIEW_LIST_LIMIT = 8;

/**
 * Download/conversion state of one reviewed entry, in the operator's words.  Staleness is the
 * backend's single `stale` fact (age only); `update-available` drift is reported by the plan.
 */
function reviewedEntryState(entry: ChartCatalogEntryInfo): string {
  const parts: string[] = [];
  if (entry.stale) {
    parts.push(`stale — ${ageLabel(entry.age_days)}`);
  }
  if (entry.payload_form === "s57-enc-zip") {
    if (entry.download_state === "downloaded") parts.push("bundle downloaded");
    else if (entry.download_state === "stale") parts.push("bundle stale");
    else parts.push("bundle not downloaded");
    parts.push(conversionLabel(entry.conversion_state));
  } else if (parts.length === 0) {
    parts.push("direct install — no bundle step");
  }
  return parts.join(" · ");
}

/** What the pipeline will do for one reviewed entry — the same stage planner the modal runs. */
function reviewedStageLabel(entry: ChartCatalogEntryInfo, plan: ChartInstallPlan): string {
  const blocked = plan.blocked.find((item) => item.entry_id === entry.entry_id);
  if (blocked) return `blocked — ${blocked.reason}`;
  const pending = plan.conversion_pending.find((item) => item.entry_id === entry.entry_id);
  if (pending) return `conversion pending — ${pending.reason}`;
  const stages = planPipelineStages([entry]);
  if (stages.downloadIds.includes(entry.entry_id)) {
    return entry.payload_form === "s57-enc-zip"
      ? "download → convert → install"
      : "download → install";
  }
  if (stages.convertIds.includes(entry.entry_id)) return "convert → install";
  if (stages.installIds.includes(entry.entry_id)) return "install";
  return "not installable";
}

function boundsLabel(bounds: ChartBounds): string {
  return `Bounds captured: ${bounds.min_longitude.toFixed(2)}, ${bounds.min_latitude.toFixed(2)} → ${bounds.max_longitude.toFixed(2)}, ${bounds.max_latitude.toFixed(2)}`;
}

/** The catalog entry an installed archive came from, when it is in the current catalog view. */
function installedCatalogEntry(
  row: ChartCoverage,
  entries: readonly ChartCatalogEntryInfo[],
): ChartCatalogEntryInfo | null {
  if (!row.catalog_entry_id) return null;
  return entries.find((entry) => entry.entry_id === row.catalog_entry_id) ?? null;
}

/**
 * The identity, age and check facts an installed archive can honestly state.
 *
 * A direct file install (`catalog_entry_id === ""`) has no catalog entry, so it claims no catalog
 * age and no update check; a catalog-linked archive whose published entry is not in the current
 * (possibly filtered) catalog view says so rather than guessing.  Age comes from the backend's
 * joined `age_days`; the installed row never invents a staleness of its own.
 */
function installedFacts(row: ChartCoverage, joined: ChartCatalogEntryInfo | null): string {
  const parts: string[] = [];
  if (!row.catalog_entry_id) {
    parts.push("installed from a file — no catalog entry, so no catalog age or update check");
  } else {
    parts.push(`catalog entry ${row.catalog_entry_id}`);
  }
  parts.push(row.source_revision ? `rev ${row.source_revision}` : "revision not recorded");
  parts.push(
    row.catalog_issued_epoch_secs > 0
      ? `catalog issued ${formatEpochDate(row.catalog_issued_epoch_secs)}`
      : "catalog issue date not recorded",
  );
  if (joined) {
    parts.push(ageLabel(joined.age_days));
  } else if (row.catalog_entry_id) {
    parts.push("published entry not in the current catalog view — age and update check not stated");
  }
  return parts.join(" · ");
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
  const [pipelineOpen, setPipelineOpen] = useState(false);
  const [pipelineEntries, setPipelineEntries] = useState<ChartCatalogEntryInfo[]>([]);
  /** The specialty overlay file the drop zone chose — the pipeline dialog opens in specialty mode. */
  const [pipelineSeed, setPipelineSeed] = useState<SpecialtyIngestSeed | null>(null);
  /** A native picker is open for the specialty drop zone. */
  const [pickingSpecialty, setPickingSpecialty] = useState(false);
  /** The Plan B entry whose release or sidecar pass is in flight. */
  const [planBBusy, setPlanBBusy] = useState<string | null>(null);
  const noticeId = useRef(0);
  const loadSeqRef = useRef(0);

  // The specialty drop zone: a drop lands only inside its own card; refused while a catalog
  // action or the pipeline dialog itself is open (the dialog owns the operator's attention then).
  const { zoneRef: specialtyZoneRef, dragActive: specialtyDragActive } = useFileDropZone({
    enabled: !busy && !pipelineOpen,
    onDrop: (path) => openSpecialtyPipeline(path),
  });

  async function reloadCatalog(): Promise<void> {
    if (!open) return;
    const seq = ++loadSeqRef.current;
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
    const { value, failure: error } = await getChartCatalog(filter, staleAfterDays);
    if (seq !== loadSeqRef.current) return;
    setLoading(false);
    if (error || !value) {
      setFailure(error ?? "The chart catalog could not be read.");
      return;
    }
    setFailure(null);
    setView(value);
  }

  function refresh(): void {
    void reloadCatalog();
  }

  function pushNotice(variant: CatalogNotice["variant"], title: string, message: string): void {
    noticeId.current += 1;
    const notice: CatalogNotice = { id: noticeId.current, variant, title, message };
    setNotices((previous) => [...previous, notice].slice(-4));
  }

  // A closed modal forgets its transient state; the catalog itself is read on every open.
  useEffect(() => {
    if (open) return;
    setSelected(new Set());
    setPlan(null);
    setUseView(false);
    setCapturedBounds(null);
    setNotices([]);
    setPipelineOpen(false);
    setPipelineEntries([]);
    setFailure(null);
  }, [open]);

  // Read the catalog whenever the modal opens or a filter/action changes.
  useEffect(() => {
    if (!open) return;
    void reloadCatalog();
    return () => {
      loadSeqRef.current += 1;
    };
    // The filter primitives are the dependencies; the explicit refresh helper is called directly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  /** Launches the stepped Download → Convert → Install modal for the given catalog entries. */
  function openPipeline(entryIds: string[]): void {
    const ids = new Set(entryIds);
    const entries = view.entries.filter(
      (entry) => ids.has(entry.entry_id) && isSelectable(entry),
    );
    if (entries.length !== ids.size) {
      setFailure(
        "Some selected charts are outside the current catalog view — clear the filters or reselect them before running the pipeline.",
      );
      return;
    }
    if (entries.length === 0) return;
    setFailure(null);
    setNotices((previous) => previous.filter((item) => item.variant !== "danger"));
    // Re-read the catalog as the run's dialog opens: a conversion or install that settled since
    // the last read must not leave the rows behind this dialog (or the pending count) stale.
    void reloadCatalog();
    setPipelineEntries(entries);
    setPipelineOpen(true);
  }

  /**
   * Opens the pipeline dialog for one specialty overlay archive: no catalog entry is selected and
   * the Download → Convert → Install stages never start — the specialty panel owns that run.
   */
  function openSpecialtyPipeline(path: string): void {
    setFailure(null);
    setNotices((previous) => previous.filter((item) => item.variant !== "danger"));
    setPipelineEntries([]);
    setPipelineSeed({ path, kind: null });
    setPipelineOpen(true);
  }

  /** The specialty drop zone's picker: a chosen `.pmtiles` opens the pipeline in specialty mode. */
  async function pickSpecialtyArchive(): Promise<void> {
    if (busy || pipelineOpen || pickingSpecialty) return;
    setPickingSpecialty(true);
    const picked = await pickFile({
      title: "Choose a specialty overlay archive",
      extensions: ["pmtiles"],
    });
    setPickingSpecialty(false);
    if (!picked.ok) {
      setFailure(picked.reason ?? "The file picker is unavailable.");
      return;
    }
    if (picked.cancelled || !picked.path) return;
    openSpecialtyPipeline(picked.path);
  }

  /** Awaited by the pipeline before Close: reload the catalog and sync the chart view status. */
  async function pipelineFinished(): Promise<void> {
    setFailure(null);
    await Promise.all([reloadCatalog(), Promise.resolve(onArchivesChanged())]);
    setSelected(new Set());
    setPlan(null);
  }

  function closePipeline(): void {
    setPipelineOpen(false);
    setPipelineEntries([]);
    setPipelineSeed(null);
    // A run may have parked a cell in the Plan B holding pen (a watchdog timeout records it) — re-read
    // the catalog so the held list and the active list cannot stay stale after the dialog closes.
    refresh();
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

  /**
   * Runs a sidecar probe for one held cell: the bisect runs the base `.000` alone (updates ignored)
   * in an isolated staging folder, publishes nothing, and records the verdict — installed archives
   * and converted receipts are never touched.
   */
  async function runSidecarPass(entry: ChartCatalogEntryInfo): Promise<void> {
    setPlanBBusy(entry.entry_id);
    setFailure(null);
    try {
      const jobId = `sidecar-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const { value, failure: error } = await bisectChartConversion([entry.entry_id], jobId);
      if (error || !value) {
        setFailure(error ?? "The sidecar pass could not be started.");
        return;
      }
      const result = value.find((item) => item.entry_id === entry.entry_id) ?? value[0];
      if (!result) {
        setFailure("The sidecar pass reported no result.");
        return;
      }
      pushNotice(
        result.holding_pen ? "warning" : "success",
        "Sidecar pass",
        `${entry.title}: ${result.state} — ${result.reason}`,
      );
      refresh();
    } finally {
      setPlanBBusy(null);
    }
  }

  /** Releases one held cell back to the active list (removes the recorded verdict; touches no file). */
  async function releaseHold(entry: ChartCatalogEntryInfo): Promise<void> {
    setPlanBBusy(entry.entry_id);
    setFailure(null);
    try {
      const { value, failure: error } = await releaseChartConversionHold(entry.entry_id);
      if (error) {
        setFailure(error);
        return;
      }
      pushNotice(
        "success",
        "Released from Plan B",
        value
          ? `${entry.title} is back in the active list — nothing on disk was changed.`
          : `${entry.title} had no holding record.`,
      );
      refresh();
    } finally {
      setPlanBBusy(null);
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
        if (entry.conversion_failure?.holding_pen === true) continue;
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
  // Plan B: cells parked in the holding pen are listed separately and never enter a batch.
  const heldEntries = view.entries.filter((entry) => entry.conversion_failure?.holding_pen === true);
  const activeEntries = view.entries.filter(
    (entry) => entry.conversion_failure?.holding_pen !== true,
  );
  const selectableShown = activeEntries.filter(isSelectable);
  const allShownSelected =
    selectableShown.length > 0 && selectableShown.every((entry) => selected.has(entry.entry_id));
  const staleEnabled = staleAfterDays > 0;
  const scopeLabel =
    stateFilter !== "" ? ` in ${stateFilter}` : region !== "" ? ` in region ${region}` : "";

  // Conversion-pending means: the entry needs conversion (a receipt is required and absent —
  // `conversion_state: "pending"` in chart_catalog.rs), its bundle is on disk, and it is not
  // already installed.  A pre-baked source reports `not-required`, so it is never counted here.
  const pendingConversionEntries = activeEntries.filter(
    (entry) => isDownloadedPendingConversion(entry) && isSelectable(entry),
  );
  // The reviewed selection is the current selection at plan time: every selection and filter
  // change clears the plan, so this list cannot drift from the counts beside it.
  const reviewedEntries = plan
    ? view.entries.filter((entry) => selected.has(entry.entry_id))
    : [];

  const catalogModal = (
    <Modal
      open={open}
      size="lg"
      title="Chart catalog"
      onClose={onClose}
      dismissible={!pipelineOpen}
      inert={pipelineOpen}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy || pipelineOpen}>
            Close
          </Button>
          <Button
            variant="secondary"
            radius="lg"
            disabled={busy || pipelineOpen || selected.size === 0}
            onClick={() => void reviewSelection()}
          >
            Review selection ({selected.size})
          </Button>
          <Button
            variant="primary"
            radius="lg"
            disabled={
              busy ||
              pipelineOpen ||
              !plan ||
              (plan.install_count === 0 && plan.download_count === 0)
            }
            onClick={() => openPipeline([...selected])}
          >
            {installButtonLabel(plan)}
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

        {/* Specialty overlay archives (BOEM / USACE): the entry point.  A dropped or picked baked
            .pmtiles archive opens the pipeline dialog in specialty mode — no ENC bundle selection,
            and the Download → Convert → Install stages are not part of that run. */}
        <Card
          variant="sunken"
          padding="md"
          className={
            specialtyDragActive
              ? "chart-catalog__dropzone chart-catalog__dropzone--active"
              : "chart-catalog__dropzone"
          }
        >
          <div className="ui-stack ui-stack--tight" ref={specialtyZoneRef}>
            <span className="ui-section-sub">Specialty overlay archives (BOEM / USACE) - DROP ZONE</span>
            <span className="ui-hint">
              Drop a baked <code>.pmtiles</code> overlay archive here, or choose a file — the
              pipeline dialog opens on its specialty ingest (sniff, verify, commit, receipt). An
              overlay archive draws above the chart and is never the active chart.
            </span>
            <div className="ui-cluster">
              <Button
                variant="secondary"
                radius="lg"
                disabled={busy || pipelineOpen || pickingSpecialty}
                onClick={() => void pickSpecialtyArchive()}
              >
                {pickingSpecialty ? "Choosing…" : "Choose overlay archive…"}
              </Button>
              {specialtyDragActive ? (
                <span className="ui-hint">Release to open the specialty ingest.</span>
              ) : null}
            </div>
          </div>
        </Card>

        {view.entries.some((entry) => entry.payload_form === "s57-enc-zip") ? (
          <p className="ui-hint">
            Converted archives inbox:{" "}
            {chartsDirectory ? `${chartsDirectory}\\converted` : "charts/converted"} — a converted
            PMTiles plus its receipt is installed from here.
          </p>
        ) : null}

        {pendingConversionEntries.length > 0 ? (
          <Card variant="sunken" padding="md">
            <div className="ui-cluster">
              <span className="ui-hint">
                {pendingConversionEntries.length} downloaded S-57 bundle(s) await conversion before
                they can be installed.
              </span>
              <Button
                variant="secondary"
                radius="lg"
                disabled={busy || pipelineOpen}
                onClick={() => openPipeline(pendingConversionEntries.map((entry) => entry.entry_id))}
              >
                Convert downloaded bundle…
              </Button>
            </div>
          </Card>
        ) : null}

        {heldEntries.length > 0 ? (
          <Card variant="sunken" padding="md">
            <div className="ui-stack ui-stack--tight">
              <span className="ui-section-sub">Plan B / Quarantined ({heldEntries.length})</span>
              <span className="ui-hint">
                These cells stalled the converter (or their base cell alone hangs). They are skipped
                by batch runs by default; installed archives and converted receipts are never
                touched. A sidecar pass re-probes the base cell in an isolated staging folder;
                Release returns the cell to the active list.
              </span>
              {heldEntries.map((entry) => (
                <div className="ui-stack ui-stack--tight" key={entry.entry_id}>
                  <div className="ui-cluster">
                    <span className="chart-catalog__title">{entry.title}</span>
                    <span className="ui-hint">{entry.entry_id}</span>
                  </div>
                  <p className="ui-hint">
                    {conversionFailureLabel(entry) ?? "held by the converter watchdog"}
                  </p>
                  <div className="ui-cluster">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy || pipelineOpen || planBBusy !== null}
                      onClick={() => void runSidecarPass(entry)}
                    >
                      {planBBusy === entry.entry_id ? "Probing…" : "Sidecar pass"}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busy || pipelineOpen || planBBusy !== null}
                      onClick={() => void releaseHold(entry)}
                    >
                      Release
                    </Button>
                  </div>
                </div>
              ))}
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
                  ? `Catalog issue date older than ${staleAfterDays} day(s) — age only, not a newer-edition check.`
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
          <span className="ui-hint">
            {selected.size} selected{plan ? " · reviewed" : ""}
          </span>
        </div>

        {plan ? (
          <Card variant="sunken" padding="md">
            <div className="ui-stack ui-stack--tight">
              <span className="ui-section-sub">Dry-run summary</span>
              {reviewedEntries.length > 0 ? (
                <div className="ui-stack ui-stack--tight">
                  {reviewedEntries.slice(0, REVIEW_LIST_LIMIT).map((entry) => (
                    <span className="ui-hint" key={entry.entry_id}>
                      {entry.title} — {entry.entry_id} · rev{" "}
                      {entry.source_revision || "not stated"} ·{" "}
                      {reviewedEntryState(entry)} ·{" "}
                      {reviewedStageLabel(entry, plan)}
                    </span>
                  ))}
                  {reviewedEntries.length > REVIEW_LIST_LIMIT ? (
                    <span className="ui-hint">
                      + {reviewedEntries.length - REVIEW_LIST_LIMIT} more selected — the counts
                      below cover the whole selection.
                    </span>
                  ) : null}
                </div>
              ) : null}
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

        <div className="chart-catalog__list ui-scroll" role="group" aria-label="Catalog entries">
          {activeEntries.length === 0 ? (
            <p className="ui-hint">
              {view.sources.length > 0
                ? "No catalog entries match these filters."
                : "Import a manifest or check a remote catalog to list charts here."}
            </p>
          ) : (
            activeEntries.map((entry) => {
              const checked = selected.has(entry.entry_id);
              const selectable = isSelectable(entry);
              const isInstalled = entry.installed_archive_id !== null;
              return (
                <div className="chart-catalog__row" key={entry.entry_id}>
                  <div className="chart-catalog__rowhead">
                    <div className="ui-stack ui-stack--tight">
                      <Checkbox
                        checked={checked}
                        onChange={(next) => toggleEntry(entry.entry_id, next)}
                        disabled={busy || !selectable}
                        label={<span className="chart-catalog__title">{entry.title}</span>}
                        ariaLabel={`Select ${entry.title}`}
                      />
                    </div>
                    {isInstalled ? (
                      <span className="chart-catalog__installed">
                        Installed{entry.installed_is_active ? " · active" : ""}
                        {entry.installed_epoch_secs
                          ? ` ${formatEpochDate(entry.installed_epoch_secs)}`
                          : ""}
                      </span>
                    ) : null}
                  </div>
                  <p className="ui-hint">{sourceMetadata(entry)}</p>
                  <div className="ui-cluster chart-catalog__flags">
                    {entry.install_state === "update-available" ? (
                      <Badge variant="warning">Update available</Badge>
                    ) : null}
                    {entry.stale ? <Badge variant="warning">Stale</Badge> : null}
                    {isDownloadedPendingConversion(entry) ? (
                      <Badge variant="warning">Conversion pending</Badge>
                    ) : null}
                    {/* Demoted out of the primary scan line once an archive is installed: the
                        bundle fact only matters while there is still nothing installed from it. */}
                    {!isInstalled && entry.download_state === "downloaded" ? (
                      <span className="ui-hint">Bundle downloaded</span>
                    ) : null}
                    {isDownloadedPendingConversion(entry) && entry.source_supported ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={busy || pipelineOpen}
                        onClick={() => openPipeline([entry.entry_id])}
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
                      Update available — the published checksum or revision differs from the
                      installed archive; installing overwrites it.
                    </p>
                  ) : null}
                  {entry.stale ? (
                    <p className="ui-hint">
                      Stale — the catalog issue date is older than {staleAfterDays} day(s); age
                      only, not a newer-edition check.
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
            <p className="ui-hint">
              One archive is drawn at a time — the active chart. Inactive archives stay on the map
              as coverage outlines; Use switches the active chart.
            </p>
            {installed.map((row) => {
              const joined = installedCatalogEntry(row, view.entries);
              return (
                <div className="chart-catalog__row" key={row.archive_id}>
                  <div className="chart-catalog__rowhead">
                    <div className="ui-stack ui-stack--tight">
                      <span className="chart-catalog__title">{row.title}</span>
                      <span className="ui-hint">
                        {row.kind} · {row.archive_id} · installed{" "}
                        {formatEpochDate(row.installed_epoch_secs)}
                        {row.is_active ? " · active" : ""}
                      </span>
                      <span className="ui-hint">{installedFacts(row, joined)}</span>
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
                  {joined?.stale || joined?.install_state === "update-available" ? (
                    <div className="ui-cluster chart-catalog__flags">
                      {joined.stale ? <Badge variant="warning">Stale</Badge> : null}
                      {joined.install_state === "update-available" ? (
                        <Badge variant="warning">Update available</Badge>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
    </Modal>
  );

  return (
    <>
      {catalogModal}
      <ChartPipelineModal
        open={pipelineOpen}
        onClose={closePipeline}
        entries={pipelineEntries}
        autoConvert={autoConvert}
        onInstalled={pipelineFinished}
        specialtySeed={pipelineSeed}
      />
    </>
  );
}

export default ChartCatalogModal;




