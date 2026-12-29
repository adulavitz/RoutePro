/**
 * WaypointCard.tsx — one compact, READ-ONLY waypoint card in the Route Details tab (V013–V016).
 *
 * Every edit lives in the Waypoint Properties sheet (`WaypointPropertiesModal`); the card is the
 * readout, laid out as the mockup's three bands:
 *
 *   • **Top** — the blue **`WPT NN`** badge: a `Button` (`title="Pan chart to waypoint"`) that eases
 *     the chart onto this waypoint and focuses the card, beside the read-only waypoint name.
 *   • **Middle** — two columns: `Lat` / `Lon` in the compact 0.001′ DDM on the left, the governing
 *     leg speed (`Speed 9.5 Kts`) and the leg time (`0 h 37 m`) on the right.
 *   • **Bottom** — `Cse 051 T` (bold) on the left, `Dist 3.212 NM` on the right.
 *
 * A double-click anywhere on the card opens the Waypoint Properties sheet (the caller owns that
 * action); the badge button keeps its own click — the double-click handler ignores presses that
 * land on a button.
 */
import { formatLatitudeDdm, formatLongitudeDdm } from "../chartTelemetry";
import {
  formatRouteCourseCard,
  formatRouteDistanceCard,
  formatRouteLegTime,
  formatRouteSpeedCard,
  type RouteLeg,
} from "../route";
import type { RouteWaypointInput } from "../types";
import { Button } from "./ui";

export interface WaypointCardProps {
  /** 0-based index in the draft — the badge prints `index + 1`, zero-padded to two digits. */
  index: number;
  waypoint: RouteWaypointInput;
  /** The leg INTO this waypoint, or `null` for the first row. */
  leg: RouteLeg | null;
  /** True while this card is the focused waypoint — a heavy 2 px accent rim. */
  focused: boolean;
  /** Ease the chart onto this waypoint (the badge's one action; also focuses the card). */
  onFocus: () => void;
  /** Focus this card (a click anywhere on the card that is not a button). */
  onSelect: () => void;
  onOpenProperties: () => void;
}

export function WaypointCard({
  index,
  waypoint,
  leg,
  focused,
  onFocus,
  onSelect,
  onOpenProperties,
}: WaypointCardProps) {
  const sequence = String(index + 1).padStart(2, "0");
  return (
    <div
      className="waypoint-card"
      data-focused={focused ? "true" : undefined}
      onClick={(event) => {
        // The `WPT NN` badge keeps its own click (it pans the chart and focuses through `onFocus`).
        if ((event.target as HTMLElement).closest("button")) return;
        onSelect();
      }}
      onDoubleClick={(event) => {
        if ((event.target as HTMLElement).closest("button")) return;
        onOpenProperties();
      }}
    >
      <div className="waypoint-card__top">
        <Button
          variant="primary"
          size="sm"
          className="waypoint-card__seq"
          title="Pan chart to waypoint"
          aria-label={`WPT ${sequence} — pan chart to waypoint`}
          onClick={onFocus}
        >
          <span className="waypoint-card__seq-label">WPT</span>
          <span className="waypoint-card__seq-number">{sequence}</span>
        </Button>
        <span className="waypoint-card__name">{waypoint.name || "—"}</span>
      </div>

      <div className="waypoint-card__facts">
        <div className="waypoint-card__col">
          <span className="waypoint-card__value">Lat {formatLatitudeDdm(waypoint.lat)}</span>
          <span className="waypoint-card__value">Lon {formatLongitudeDdm(waypoint.lon)}</span>
        </div>
        <div className="waypoint-card__col waypoint-card__col--end">
          <span className="waypoint-card__value">
            Speed {formatRouteSpeedCard(leg?.speedKn ?? null)}
          </span>
          <span className="waypoint-card__value">{formatRouteLegTime(leg?.elapsedHours ?? null)}</span>
        </div>
      </div>

      <div className="waypoint-card__bottom">
        <span className="waypoint-card__course">
          Cse {formatRouteCourseCard(leg?.courseDeg ?? null)}
        </span>
        <span className="waypoint-card__value">
          Dist {formatRouteDistanceCard(leg?.distanceNm ?? null)}
        </span>
      </div>
    </div>
  );
}

export default WaypointCard;
