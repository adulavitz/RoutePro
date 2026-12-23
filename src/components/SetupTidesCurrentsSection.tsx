import type { TideCurrentSource } from "../types";
import { SetupInfoPopover } from "./SetupInfoPopover";
import { Toggle, ToggleList } from "./ui";

/**
 * SetupTidesCurrentsSection.tsx — the wired **Tides & Currents** section of `SetupDrawer`.
 *
 * An **honest stub** section.  This build carries no tide or current feed: there is no local
 * station file, no predictions and no station layer in either chart tier, so both switches are
 * persisted preferences that draw nothing today and `tide_current_source` reads `none`.
 *
 * The section states that in plain text rather than offering a control that would pretend to do
 * something: the source is a definition row (not an editable picker, because the only other value
 * in the vocabulary — `local-file` — has no reader yet), and each switch says it is a stub in its
 * own description.  When a local offline feed lands, it becomes the reader of
 * `tide_current_source` and these two switches gain a layer; nothing here has to be redesigned for
 * that.
 *
 * Everything is the curated set: `Toggle` rows in a `ToggleList`, `ui-defrow` for the read-only
 * source — no new CSS, no token, no state of its own.  The values are handed down from `App.tsx`
 * through `ChartView` (the same route the sounding unit takes), so this section never touches the
 * map and performs no data access (Rules 1/2/11).
 */

export interface SetupTidesCurrents {
  /** Persisted `show_tide_stations` — a stub: no tide feed is wired, so it draws nothing. */
  showTideStations: boolean;
  /** Persisted `show_current_stations` — a stub: no current feed is wired. */
  showCurrentStations: boolean;
  /** Persisted `tide_current_source` — `none` until a local feed exists. */
  source: TideCurrentSource;
  /** Persists the next tide-station switch. */
  onShowTideStationsChange: (next: boolean) => void;
  /** Persists the next current-station switch. */
  onShowCurrentStationsChange: (next: boolean) => void;
}

/** The read-only source row: `none` is spelled out rather than left as a bare identifier. */
function sourceLabel(source: TideCurrentSource): string {
  if (source === "none") return "none — no tide or current data source is configured";
  return `${source} — no reader is wired yet`;
}

export function SetupTidesCurrentsSection({
  showTideStations,
  showCurrentStations,
  source,
  onShowTideStationsChange,
  onShowCurrentStationsChange,
}: SetupTidesCurrents) {
  return (
    <div className="ui-stack">
      <div className="ui-stack ui-stack--tight">
        <div className="ui-defrow">
          <span className="ui-defrow__label">Source</span>
          <span className="ui-defrow__value">{sourceLabel(source)}</span>
        </div>
      </div>
      <p className="ui-hint">
        No tide or current data source is configured. Neither chart tier carries tide or current
        stations, and no local feed is read, so these two switches draw nothing today.
      </p>

      <ToggleList label="Tide and current stations">
        <Toggle
          title="Show tide stations"
          info={
            <SetupInfoPopover
              title="Show tide stations"
              detail="Persisted preference for a future local tide feed. No tide feed is wired, so nothing is drawn — the switch has no effect on the chart yet."
            />
          }
          checked={showTideStations}
          onChange={onShowTideStationsChange}
        />
        <Toggle
          title="Show current stations"
          info={
            <SetupInfoPopover
              title="Show current stations"
              detail="Persisted preference for a future local current feed. No current feed is wired, so nothing is drawn — the switch has no effect on the chart yet."
            />
          }
          checked={showCurrentStations}
          onChange={onShowCurrentStationsChange}
        />
      </ToggleList>
      <p className="ui-hint">
        Both switches persist across sessions so a feed can honour them the moment one exists. They
        stay off by default and are marked unbacked here rather than showing an empty layer.
      </p>
    </div>
  );
}

export default SetupTidesCurrentsSection;
