import type { ChartDisplay } from "../chartPalette";
import { coverageNotice, type ChartCoverageState } from "../chartTelemetry";
import type { ChartArchiveInfo } from "../types";
import { Button } from "./ui";

/**
 * SetupChartsSection.tsx — the wired **Charts** section of `SetupDrawer`.
 *
 * This is the home the retired in-flow chart bar and note moved into: the archive identity and
 * its full record (kind, datum, layers, palette, data source) as definition rows, the coverage
 * sentence, the single-active-chart scope note (one archive is drawn at a time; the others stay
 * as coverage outlines), and the archive actions — `Chart catalog…` (opens the catalog-first manager,
 * `ChartCatalogModal`), `Install chart archive file…` (the native picker — installs into the
 * inventory and activates), and `Return to chart`.  The state itself stays in `ChartView` —
 * `ChartArchiveInfo` / coverage / busy are handed down as props, so this section never moves the
 * map and never decides what the chart shows (M1).  It performs no data access of its own
 * (Rules 1/2/11): the picker, the catalog and the activation live behind the chart's command door.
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
}

export interface SetupChartsSectionProps extends SetupChartArchive {
  /** The chart's display state — shown as the palette row; edited in the Display section. */
  display: ChartDisplay;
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
}: SetupChartsSectionProps) {
  if (active === null) {
    return (
      <div className="ui-stack">
        <p className="ui-hint">
          No chart archive is installed.{reason ? ` ${reason}` : ""}
        </p>
        <Button variant="secondary" radius="lg" block disabled={busy} onClick={onOpenCatalog}>
          Chart catalog…
        </Button>
        <Button variant="primary" radius="lg" block disabled={busy} onClick={onInstall}>
          Install chart archive file…
        </Button>
      </div>
    );
  }

  const brightness = Math.round(display.brightness * 100);
  const palette = display.brightness < 1 ? `${display.scheme} · ${brightness}%` : display.scheme;

  return (
    <div className="ui-stack">
      <div className="ui-stack ui-stack--tight">
        <div className="ui-defrow">
          <span className="ui-defrow__label">Chart</span>
          <span className="ui-defrow__value">{active.title}</span>
        </div>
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
      </div>

      {coverage !== "in" ? <p className="ui-hint">{coverageNotice(active, coverage)}</p> : null}

      <p className="ui-hint">
        One chart archive is drawn at a time — the active archive. Adjacent installed archives are
        not stitched: they stay on the map as coverage outlines, the view auto-switches to a
        better-fitting one, and the chart catalog&apos;s Use switches the active chart.
      </p>

      <div className="ui-stack ui-stack--tight">
        <Button variant="secondary" radius="lg" block disabled={busy} onClick={onOpenCatalog}>
          Chart catalog…
        </Button>
        {coverage !== "in" ? (
          <Button variant="secondary" radius="lg" block onClick={onReturnToChart}>
            Return to chart
          </Button>
        ) : null}
        <Button variant="primary" radius="lg" block disabled={busy} onClick={onInstall}>
          Install chart archive file…
        </Button>
      </div>
    </div>
  );
}

export default SetupChartsSection;