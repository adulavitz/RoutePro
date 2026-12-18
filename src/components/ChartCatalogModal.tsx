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
  getChartCatalog,
  importChartCatalog,
  installChartCatalogEntries,
  previewChartCatalogInstall,
} from "../chart";
import { pickFile } from "../fileOps";
import { formatBytes, formatEpochDate } from "../format";
import type {
  ChartBounds,
  ChartCatalogEntryInfo,
  ChartCatalogFilter,
  ChartCatalogView,
  ChartCoverage,
  ChartInstallPlan,
} from "../types";
import { EMPTY_CHART_CATALOG_VIEW } from "../types";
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
}

/** Whether an entry can be selected for install. */
function isSelectable(entry: ChartCatalogEntryInfo): boolean {
  return entry.kind_installable && entry.source_kind === "local-file" && entry.install_state !== "installed";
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
}: ChartCatalogModalProps) {
  const [view, setView] = useState<ChartCatalogView>(EMPTY_CHART_CATALOG_VIEW);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [regionText, setRegionText] = useState("");
  const [region, setRegion] = useState("");
  const [scaleText, setScaleText] = useState("");
  const [scaleBand, setScaleBand] = useState("");
  const [statusFilter, setStatusFilter] = useState<InstallStatusFilter>("all");
  const [staleOnly, setStaleOnly] = useState(false);
  const [useView, setUseView] = useState(false);
  const [capturedBounds, setCapturedBounds] = useState<ChartBounds | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [plan, setPlan] = useState<ChartInstallPlan | null>(null);
  const [notices, setNotices] = useState<CatalogNotice[]>([]);
  const [reloadToken, setReloadToken] = useState(0);
  const noticeId = useRef(0);

  const refresh = () => setReloadToken((token) => token + 1);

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
    setFailure(null);
  }, [open]);

  // Read the catalog whenever the modal opens or a filter/action changes.
  useEffect(() => {
    if (!open) return;
    let disposed = false;
    setLoading(true);
    const filter: ChartCatalogFilter = {
      region: region || null,
      scale_band: scaleBand || null,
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
  }, [open, staleAfterDays, region, scaleBand, statusFilter, staleOnly, capturedBounds, reloadToken]);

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
    if (!plan || plan.install_count === 0) return;
    setBusy(true);
    setFailure(null);
    try {
      const { value, failure: error } = await installChartCatalogEntries([...selected]);
      if (error || !value) {
        setFailure(error ?? "The selected charts could not be installed.");
        return;
      }
      if (value.installed.length > 0) {
        pushNotice(
          "success",
          "Charts installed",
          `${value.installed.length} installed${value.skipped.length > 0 ? `, ${value.skipped.length} skipped` : ""}.`,
        );
      }
      for (const item of value.skipped) {
        pushNotice("warning", item.title || item.entry_id, item.reason);
      }
      for (const item of value.failed) {
        pushNotice("danger", item.title || item.entry_id, item.reason);
      }
      setSelected(new Set());
      setPlan(null);
      refresh();
    } finally {
      setBusy(false);
    }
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
  const scaleOptions: ComboboxOption[] = [
    { value: "", label: "Any scale band" },
    ...view.facets.scale_bands.map((value) => ({ value, label: value })),
  ];
  const selectableShown = view.entries.filter(isSelectable);
  const allShownSelected =
    selectableShown.length > 0 && selectableShown.every((entry) => selected.has(entry.entry_id));
  const staleEnabled = staleAfterDays > 0;

  return (
    <Modal
      open={open}
      size="lg"
      title="Chart catalog"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Close
          </Button>
          <Button
            variant="secondary"
            radius="lg"
            disabled={busy || selected.size === 0}
            onClick={() => void reviewSelection()}
          >
            Review selection ({selected.size})
          </Button>
          <Button
            variant="primary"
            radius="lg"
            disabled={busy || !plan || plan.install_count === 0}
            onClick={() => void installSelected()}
          >
            {plan && plan.install_count > 0 ? `Install ${plan.install_count}` : "Install selected"}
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

        <div className="ui-cluster chart-catalog__head">
          <div className="ui-stack ui-stack--tight chart-catalog__headline">
            {view.catalog ? (
              <p className="ui-hint">
                {view.catalog.title || view.catalog.catalog_id} · {view.catalog.entry_count} entry(ies) ·{" "}
                {view.catalog.issued_epoch_secs > 0
                  ? `issued ${formatEpochDate(view.catalog.issued_epoch_secs)}`
                  : "issue date not recorded"}{" "}
                · {view.catalog.source_file_name || "manifest"}
              </p>
            ) : (
              <p className="ui-hint">
                No catalog manifest imported yet. Import a local manifest JSON that lists charts and
                their payload paths.
              </p>
            )}
            {loading || busy ? (
              <Spinner label={busy ? "Working…" : "Loading catalog…"} size="sm" />
            ) : null}
          </div>
          <Button variant="secondary" radius="lg" disabled={busy} onClick={() => void importManifest()}>
            Import manifest…
          </Button>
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
            label={`Select all shown (${selectableShown.length})`}
            disabled={busy || selectableShown.length === 0}
          />
          <Button
            variant="ghost"
            size="sm"
            disabled={busy || selected.size === 0}
            onClick={clearSelection}
          >
            Clear selection
          </Button>
          <span className="ui-hint">{selected.size} selected</span>
        </div>

        <div className="chart-catalog__list ui-scroll" role="group" aria-label="Catalog entries">
          {view.entries.length === 0 ? (
            <p className="ui-hint">
              {view.catalog
                ? "No catalog entries match these filters."
                : "Import a manifest to list charts here."}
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
                  <p className="ui-hint">
                    {entry.kind} · {entry.region || "region not stated"} ·{" "}
                    {entry.scale_band || "scale band not stated"} · z{entry.min_zoom}–
                    {entry.max_zoom} · {sizeLabel(entry.bytes)} · {issuedLabel(entry)}
                  </p>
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
                    {!entry.kind_installable ? (
                      <Badge variant="warning">Not installable</Badge>
                    ) : null}
                  </div>
                  {entry.install_state === "update-available" ? (
                    <p className="ui-hint">
                      The manifest checksum differs from the installed payload — installing
                      overwrites it.
                    </p>
                  ) : null}
                  {!entry.kind_installable && entry.kind_reason ? (
                    <p className="ui-hint">{entry.kind_reason}</p>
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
                <span className="ui-defrow__label">Approximate size</span>
                <span className="ui-defrow__value">{sizeSummary(plan)}</span>
              </div>
              <div className="ui-defrow">
                <span className="ui-defrow__label">Overwrites</span>
                <span className="ui-defrow__value">
                  {plan.overwrites.length === 0
                    ? "none"
                    : plan.overwrites.map((item) => item.title).join(", ")}
                </span>
              </div>
              <div className="ui-defrow">
                <span className="ui-defrow__label">Already installed</span>
                <span className="ui-defrow__value">
                  {plan.already_installed.length === 0
                    ? "none"
                    : plan.already_installed.map((item) => item.title).join(", ")}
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
}

export default ChartCatalogModal;




