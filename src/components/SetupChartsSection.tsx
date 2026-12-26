import { useEffect, useState } from "react";

import type { ZoomBand } from "../chartDisplayPlan";
import type { ChartOverlayId, ChartOverlayResolution } from "../chartOverlays";
import type { ChartDisplay } from "../chartPalette";
import { coverageNotice, type ChartCoverageState } from "../chartTelemetry";
import type { ChartArchiveInfo } from "../types";
import { SetupInfoPopover } from "./SetupInfoPopover";
import { Button, Input, Toggle, ToggleList } from "./ui";

/**
 * SetupChartsSection.tsx — the wired **Catalog & Overlays** tab of `SetupDrawer`'s `Charts` module.
 *
 * **Actions first, state below.**  The top of the tab is the archive actions — `Chart catalog…`
 * (opens the catalog-first manager, `ChartCatalogModal`), `Install chart archive file…` (the
 * native picker — installs a navigation chart archive into the inventory and activates it; a
 * picked specialty overlay archive is refused by name) and `Return to chart` when the view is
 * outside coverage.  Below a hairline divider sits the state: the active chart (its full record —
 * kind, datum, layers, palette, data source — behind the row's `ⓘ` disclosure, because chart
 * properties are on-demand metadata reserved for the context menu), the coverage sentence, the
 * single-active-chart scope note, the session scale lock, the two **catalog / ENC preferences**
 * (the catalog staleness threshold — days; 0 turns the stale flag off — and the automatic
 * post-download conversion switch) and the specialty-overlay rows.  Those two preferences are the
 * controls the Settings window's Appearance pane used to carry: the drawer is the single source of
 * truth for chart operations.  The state itself stays in `ChartView`/`App.tsx` —
 * `ChartArchiveInfo` / coverage / busy are handed down as props, so this section never moves the
 * map and never decides what the chart shows (M1).
 *
 * The only local state is the staleness **numeric draft** (the `SetupDepthsSection` precedent):
 * the field never rewrites what is being typed, digits only, and it commits on blur or Enter —
 * Rust clamps the authoritative value on save and the shell adopts the reply.
 *
 * What the chart *draws* (fairway highlight, cables, pipelines, Base utilities, light sectors) is
 * the second half of the **Features & Symbols** tab (`SetupChartFeaturesSection`) — an archive
 * record and a display preference are different concerns.  It performs no data access
 * of its own (Rules 1/2/11): the picker, the catalog and the activation live behind the chart's
 * command door.
 */

export interface SetupChartArchive {
  /** The active archive, or null when none is installed. */
  active: ChartArchiveInfo | null;
  /** The kind recorded for the active archive (from the inventory), when one is active. */
  activeKind: string | null;
  /** Why there is no active archive, when there is none — the backend's own reason. */
  reason: string | null;
  /** The live coverage state of the current view (`ChartView` derives it from the map). */
  coverage: ChartCoverageState;
  /** An install/swap is in flight — the buttons are disabled while it is. */
  busy: boolean;
  /** Opens the archive picker and activates the chosen file. */
  onInstall: () => void;
  /** Opens the catalog-first chart manager (the catalog modal). */
  onOpenCatalog: () => void;
  /** Fits the map back to the active archive's bounds — an explicit operator action. */
  onReturnToChart: () => void;
  /** Session scale lock for the displayed chart — the active chart's metadata-driven zoom band. */
  scaleLock: { enabled: boolean; zoomBand: ZoomBand | null };
  /** Enables/disables the session scale lock (the toggle is disabled when no band is recorded). */
  onScaleLockChange: (next: boolean) => void;
  /** Persisted `chart_stale_after_days`: days before a catalog entry is flagged stale; 0 = off. */
  staleAfterDays: number;
  /** Persists the next staleness threshold (Rust clamps; the reply is authoritative). */
  onStaleAfterDaysChange: (next: number) => void;
  /** Persisted `chart_conversion_auto`: start conversion right after a bundle download. */
  conversionAuto: boolean;
  /** Persists the next automatic-conversion switch. */
  onConversionAutoChange: (next: boolean) => void;
  /**
   * The specialty overlays (`chartOverlays`) resolved against the installed inventory: one row per
   * adapter — `not-installed` (no archive of its kind is installed) or installed, with its
   * visibility switch.  Resolved in `ChartView`, which owns the inventory; this section only
   * renders the rows and reports a toggle.
   */
  overlays: ReadonlyArray<ChartOverlayResolution>;
  /** Persists an overlay's visibility switch (inert while no archive of its kind is installed). */
  onOverlayVisibilityChange: (id: ChartOverlayId, next: boolean) => void;
  /** Persisted `overlay_inspect`: include installed overlays in click-to-inspect (off by default). */
  overlayInspect: boolean;
  /** Persists the click-to-inspect opt-in for specialty overlays. */
  onOverlayInspectChange: (next: boolean) => void;
}

/**
 * The Overlays group: one row per specialty-overlay adapter (`chartOverlays`).  An adapter with no
 * installed archive of its kind is a **disabled** row whose title says `— not installed` (never a
 * working switch that draws nothing); an installed overlay gets its visibility switch.  The row's
 * `ⓘ` popover carries the adapter's own description, so the density matches the other drawer rows.
 */
function overlayRows(
  overlays: ReadonlyArray<ChartOverlayResolution>,
  onOverlayVisibilityChange: (id: ChartOverlayId, next: boolean) => void,
  overlayInspect: boolean,
  onOverlayInspectChange: (next: boolean) => void,
) {
  return (
    <>
      <ToggleList label="Overlays">
        {overlays.map((entry) =>
          entry.archive === null ? (
            <Toggle
              key={entry.adapter.id}
              title={`${entry.adapter.label} — not installed`}
              info={
                <SetupInfoPopover
                  title={`${entry.adapter.label} — not installed`}
                  detail={`${entry.adapter.detail} No ${entry.adapter.kind} archive is installed yet — add one through the Chart catalog… specialty drop zone (Specialty overlay archives); the overlay stays inactive and draws nothing until then, and Install chart archive file… refuses an overlay archive by name.`}
                />
              }
              checked={false}
              disabled
              onChange={() => undefined}
            />
          ) : (
            <Toggle
              key={entry.adapter.id}
              title={`Show ${entry.adapter.label}`}
              info={
                <SetupInfoPopover
                  title={`Show ${entry.adapter.label}`}
                  detail={`${entry.adapter.detail} Installed as ${entry.archive.archive_id}; drawn above the chart and inspected on click.`}
                />
              }
              checked={entry.state === "visible"}
              onChange={(next) => onOverlayVisibilityChange(entry.adapter.id, next)}
            />
          ),
        )}
        {/* Click-to-inspect opt-in: off by default, so an installed overlay never shadows or
            clutters the chart's own S-57 inspection underneath; on, its features join the rows
            after the chart rows. */}
        <Toggle
          title="Inspect overlays on click"
          info={
            <SetupInfoPopover
              title="Inspect overlays on click"
              detail="Off by default: a click returns the chart's own rows only, so an overlay never shadows or clutters the S-57 inspection underneath. On: an installed overlay's own features join the rows, after the chart rows, with the overlay's source-layer and properties."
            />
          }
          checked={overlayInspect}
          onChange={onOverlayInspectChange}
        />
      </ToggleList>
      <p className="ui-hint">
        Overlays are separate installed archives drawn above the chart and inspected on click. A
        row reads <em>not installed</em> until an archive of its kind is installed — add one
        through the <strong>Chart catalog…</strong> specialty drop zone (<strong>Specialty
        overlay archives</strong>). <strong>Install chart archive file…</strong> installs a
        navigation chart only and refuses a picked overlay archive.
      </p>
    </>
  );
}

/** The steady lock copy — plain text, no Badge: only the out-of-band warning is a warning state. */
function scaleLockDescription(scaleLock: SetupChartArchive["scaleLock"]): string {
  const band = scaleLock.zoomBand;
  if (band === null) return "This chart records no zoom band to lock to.";
  const range = `z${band.minZoom}–${band.maxZoom}`;
  if (scaleLock.enabled) {
    return `Locked to ${range} — leaving the band only warns; pan, zoom and overzoom stay free.`;
  }
  return `Warn when the view leaves this chart's ${range} band. Pan and zoom stay free.`;
}

/**
 * The active archive's full record — rendered **inside** the active-chart row's `ⓘ` disclosure
 * rather than as a stack of permanent definition rows: chart properties are on-demand metadata
 * (the right-click context menu is the reserved home for them), not drawer chrome.  The closing
 * sentence is the single-active-chart scope note.
 */
function archiveRecord(active: ChartArchiveInfo, activeKind: string | null, palette: string) {
  return (
    <div className="ui-stack ui-stack--tight">
      <div className="ui-defrow">
        <span className="ui-defrow__label">ID</span>
        <span className="ui-defrow__value">{active.archive_id}</span>
      </div>
      <div className="ui-defrow">
        <span className="ui-defrow__label">Zoom</span>
        <span className="ui-defrow__value">
          {active.min_zoom}–{active.max_zoom}
        </span>
      </div>
      <div className="ui-defrow">
        <span className="ui-defrow__label">Tiles</span>
        <span className="ui-defrow__value">{active.archive_tile_compression}</span>
      </div>
      <div className="ui-defrow">
        <span className="ui-defrow__label">Type</span>
        <span className="ui-defrow__value">{active.tile_type}</span>
      </div>
      <div className="ui-defrow">
        <span className="ui-defrow__label">Kind</span>
        <span className="ui-defrow__value">{activeKind ?? "not recorded"}</span>
      </div>
      <div className="ui-defrow">
        <span className="ui-defrow__label">Soundings</span>
        <span className="ui-defrow__value">
          {active.has_soundings ? "present (SOUNDG.DEPTH)" : "none recorded"}
        </span>
      </div>
      <div className="ui-defrow">
        <span className="ui-defrow__label">Datum</span>
        <span className="ui-defrow__value">
          {active.sounding_datum ? active.sounding_datum : "not recorded in this cell"}
        </span>
      </div>
      <div className="ui-defrow">
        <span className="ui-defrow__label">Layers</span>
        <span className="ui-defrow__value">{active.vector_layers.length}</span>
      </div>
      <div className="ui-defrow">
        <span className="ui-defrow__label">Palette</span>
        <span className="ui-defrow__value">{palette}</span>
      </div>
      <div className="ui-defrow">
        <span className="ui-defrow__label">Source</span>
        <span className="ui-defrow__value">tiles from the local archive, no network</span>
      </div>
      <p className="ui-hint">
        The active archive is the one chart that owns status, auto-switch and click-to-inspect.
        Installed archives of the same band that the view shows are composited beside it, so a
        feature that crosses a cell edge draws continuously; charts of another band stay on the map
        as coverage outlines.
      </p>
    </div>
  );
}

export interface SetupChartsSectionProps extends SetupChartArchive {
  /** The chart's display state — shown as the palette row; edited in the Display tab. */
  display: ChartDisplay;
}

/**
 * The catalog / ENC preferences: the staleness threshold as a controlled numeric draft (digits
 * only, commits on blur or Enter — a typo restores the persisted value instead of saving a
 * guess) and the automatic post-download conversion switch as a compact toggle row whose
 * explanation lives in the `ⓘ` popover.
 */
function CatalogPreferences({
  staleAfterDays,
  onStaleAfterDaysChange,
  conversionAuto,
  onConversionAutoChange,
}: Pick<
  SetupChartArchive,
  "staleAfterDays" | "onStaleAfterDaysChange" | "conversionAuto" | "onConversionAutoChange"
>) {
  const [staleDraft, setStaleDraft] = useState(String(staleAfterDays));
  useEffect(() => {
    setStaleDraft(String(staleAfterDays));
  }, [staleAfterDays]);

  function commitStale(): void {
    const trimmed = staleDraft.trim();
    if (!/^\d+$/.test(trimmed)) {
      // Digits only: "12abc" is a typo, not 12 days — the field restores the persisted value.
      setStaleDraft(String(staleAfterDays));
      return;
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (parsed !== staleAfterDays) onStaleAfterDaysChange(parsed);
  }

  return (
    <>
      <Input
        label="Catalog staleness (days)"
        inputMode="numeric"
        mono
        value={staleDraft}
        onChange={(event) => setStaleDraft(event.target.value)}
        onBlur={commitStale}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commitStale();
          }
        }}
        hint="Days before a catalog entry is flagged stale in the chart catalog. 0 turns the flag off; nothing checks it unless the catalog is opened."
      />
      <ToggleList label="ENC bundle conversion">
        <Toggle
          title="Convert downloaded bundles automatically"
          info={
            <SetupInfoPopover
              title="Automatic conversion"
              detail="Off: open the conversion modal manually and watch the live log. On: start conversion right after a bundle download (the log stays visible during bring-up). Installing the converted archive always stays a manual step."
            />
          }
          checked={conversionAuto}
          onChange={onConversionAutoChange}
        />
      </ToggleList>
    </>
  );
}

export function SetupChartsSection({
  active,
  activeKind,
  reason,
  coverage,
  busy,
  onInstall,
  onOpenCatalog,
  onReturnToChart,
  display,
  scaleLock,
  onScaleLockChange,
  staleAfterDays,
  onStaleAfterDaysChange,
  conversionAuto,
  onConversionAutoChange,
  overlays,
  onOverlayVisibilityChange,
  overlayInspect,
  onOverlayInspectChange,
}: SetupChartsSectionProps) {
  // Actions first, state below: the three archive actions are the only controls at the top of the
  // tab, and the install note stays one hint line under the primary button.
  const actions = (
    <div className="ui-stack ui-stack--tight">
      <Button variant="secondary" radius="lg" block disabled={busy} onClick={onOpenCatalog}>
        Chart catalog…
      </Button>
      {active !== null && coverage !== "in" ? (
        <Button variant="secondary" radius="lg" block onClick={onReturnToChart}>
          Return to chart
        </Button>
      ) : null}
      <Button variant="primary" radius="lg" block disabled={busy} onClick={onInstall}>
        Install chart archive file…
      </Button>
      <span className="ui-hint">
        Installs a navigation chart archive. A picked specialty overlay archive (BOEM lease blocks,
        USACE survey) is refused — add those through the Chart catalog… specialty drop zone.
      </span>
    </div>
  );

  if (active === null) {
    return (
      <div className="ui-stack">
        {actions}
        <p className="ui-hint">
          No chart archive is installed.{reason ? ` ${reason}` : ""}
        </p>
        <div className="setup-drawer__divider" role="separator" />
        <CatalogPreferences
          staleAfterDays={staleAfterDays}
          onStaleAfterDaysChange={onStaleAfterDaysChange}
          conversionAuto={conversionAuto}
          onConversionAutoChange={onConversionAutoChange}
        />
        <div className="setup-drawer__divider" role="separator" />
        {overlayRows(overlays, onOverlayVisibilityChange, overlayInspect, onOverlayInspectChange)}
      </div>
    );
  }

  const brightness = Math.round(display.brightness * 100);
  const palette = display.brightness < 1 ? `${display.scheme} · ${brightness}%` : display.scheme;

  return (
    <div className="ui-stack">
      {actions}

      <div className="setup-drawer__divider" role="separator" />

      {/* The active chart: its title stays visible and its full record is one `ⓘ` away — chart
          properties are on-demand metadata (the context menu is their reserved home). */}
      <div className="ui-cluster">
        <div className="ui-fill ui-stack ui-stack--tight">
          <span className="ui-label">Active chart</span>
          <span className="ui-section-sub">{active.title}</span>
        </div>
        <SetupInfoPopover
          title="Chart properties"
          detail={archiveRecord(active, activeKind, palette)}
        />
      </div>

      {coverage !== "in" ? <p className="ui-hint">{coverageNotice(active, coverage)}</p> : null}

      <Toggle
        title="Scale lock"
        description={scaleLockDescription(scaleLock)}
        checked={scaleLock.enabled}
        disabled={busy || scaleLock.zoomBand === null}
        onChange={onScaleLockChange}
      />

      <div className="setup-drawer__divider" role="separator" />

      <CatalogPreferences
        staleAfterDays={staleAfterDays}
        onStaleAfterDaysChange={onStaleAfterDaysChange}
        conversionAuto={conversionAuto}
        onConversionAutoChange={onConversionAutoChange}
      />

      <div className="setup-drawer__divider" role="separator" />

      {overlayRows(overlays, onOverlayVisibilityChange, overlayInspect, onOverlayInspectChange)}
    </div>
  );
}

export default SetupChartsSection;