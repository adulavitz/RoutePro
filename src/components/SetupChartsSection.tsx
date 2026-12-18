import type { ChartDisplay } from "../chartPalette";
import { coverageNotice, type ChartCoverageState } from "../chartTelemetry";
import type { ChartArchiveInfo } from "../types";
import { Button } from "./ui";

/**
 * SetupChartsSection.tsx — the wired **Charts** section of `SetupDrawer`.
 *
 * This is the home the retired in-flow chart bar and note moved into: the archive identity and
 * its full record (datum, layers, palette, data source) as definition rows, the coverage sentence,
 * and the two archive actions (`Install` / `Swap chart archive…`, `Return to chart`).  The state
 * itself stays in `ChartView` — `ChartArchiveInfo` / coverage / busy are handed down as props, so
 * this section never moves the map and never decides what the chart shows (M1).  It performs no
 * data access of its own (Rules 1/2/11): the install picker and the archive swap live behind the
 * chart's own command door.
 */

export interface SetupChartArchive {
  /** The active archive, or null when none is installed. */
  active: ChartArchiveInfo | null;
  /** Why there is no active archive, when there is none — the backend's own reason. */
  reason: string | null;
  /** The live coverage state of the current view (`ChartView` derives it from the map). */
  coverage: ChartCoverageState;
  /** An install/swap is in flight — both buttons are disabled while it is. */
  busy: boolean;
  /** Opens the archive picker and activates the chosen file. */
  onInstall: () => void;
  /** Fits the map back to the active archive's bounds — an explicit operator action. */
  onReturnToChart: () => void;
}

export interface SetupChartsSectionProps extends SetupChartArchive {
  /** The chart's display state — shown as the palette row; edited in the Display section. */
  display: ChartDisplay;
}

export function SetupChartsSection({
  active,
  reason,
  coverage,
  busy,
  onInstall,
  onReturnToChart,
  display,
}: SetupChartsSectionProps) {
  if (active === null) {
    return (
      <div className="ui-stack">
        <p className="ui-hint">
          No chart archive is installed.{reason ? ` ${reason}` : ""}
        </p>
        <Button variant="primary" radius="lg" block disabled={busy} onClick={onInstall}>
          Install chart archive…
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

      <div className="ui-stack ui-stack--tight">
        {coverage !== "in" ? (
          <Button variant="secondary" radius="lg" block onClick={onReturnToChart}>
            Return to chart
          </Button>
        ) : null}
        <Button variant="primary" radius="lg" block disabled={busy} onClick={onInstall}>
          Swap chart archive…
        </Button>
      </div>
    </div>
  );
}

export default SetupChartsSection;