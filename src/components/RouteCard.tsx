/**
 * RouteCard.tsx — one compact route card in the `Routes & Voyages` drawer's **Routes** tab.
 *
 * Three stacked bands, each a layout row and nothing more:
 *
 *   • **Top** — the route name, bold and truncating to the tile's width (never pushing a control
 *     out of the tile), and — for a template — a compact **`T`** marker (`<abbr
 *     title="Route template">`) pinned to the tile's top-right corner.  The name is a real
 *     `Button`, so keyboard users select a route with Enter; a pointer click anywhere else on the
 *     tile selects it too, and a double-click opens the Route properties sheet (both guarded on
 *     `closest("button")` so an action never double-fires).
 *   • **Middle** — two columns: the measured facts (`N Waypoints` + `12.4 NM`, both tabular and
 *     Rust-measured) on the left, `Last edited` + the long date on the right.
 *   • **Bottom** — the hyperlink-style action row: **Properties** (the sheet), **Edit** (select,
 *     arm Route-Builder and switch to Route Details), **Duplicate**, **Delete**.  Each carries its
 *     `title`, and a disabled action keeps `aria-disabled` + a reason (Rule 7 §6) instead of the
 *     native attribute.
 *
 * Pure presentation: the caller (`SetupRoutesSection`) owns every provider call, so the card never
 * touches data (Rules 1/2/11).
 */
import { formatEpochDateLong } from "../format";
import { formatRouteDistanceShort } from "../route";
import type { RouteSummary } from "../types";
import { Button } from "./ui";
import type { MouseEvent as ReactMouseEvent } from "react";

export interface RouteCardProps {
  summary: RouteSummary;
  /** The active route — the one Route Details edits and the chart overlay draws. */
  active: boolean;
  /** A list-wide mutation (duplicate) is in flight; the action says so rather than repeating it. */
  busy: boolean;
  onSelect: () => void;
  onOpenProperties: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

export function RouteCard({
  summary,
  active,
  busy,
  onSelect,
  onOpenProperties,
  onEdit,
  onDuplicate,
  onDelete,
}: RouteCardProps) {
  const waypointLabel = `${summary.waypoint_count} Waypoint${summary.waypoint_count === 1 ? "" : "s"}`;
  // A click that lands on an action button belongs to that button (never the tile's own select /
  // properties handlers).
  const onButton = (event: ReactMouseEvent): boolean =>
    (event.target as HTMLElement).closest("button") !== null;

  return (
    <div
      className="route-tile"
      data-active={active ? "true" : undefined}
      onClick={(event) => {
        if (onButton(event)) return;
        onSelect();
      }}
      onDoubleClick={(event) => {
        if (onButton(event)) return;
        onOpenProperties();
      }}
    >
      <div className="route-tile__top">
        <Button
          variant="ghost"
          size="sm"
          align="start"
          className="route-tile__name"
          aria-current={active ? "page" : undefined}
          title={`${summary.name} — select this route`}
          onClick={onSelect}
        >
          {summary.name}
        </Button>
        {summary.is_template ? (
          <abbr className="route-tile__badge" title="Route template">
            T
          </abbr>
        ) : null}
      </div>

      <div className="route-tile__facts">
        <div className="route-tile__fact">
          <span className="route-tile__value">{waypointLabel}</span>
          <span className="route-tile__value">{formatRouteDistanceShort(summary.total_distance_nm)}</span>
        </div>
        <div className="route-tile__fact route-tile__fact--end">
          <span className="ui-hint">Last edited</span>
          <span className="route-tile__value">{formatEpochDateLong(summary.updated_epoch_secs)}</span>
        </div>
      </div>

      <div className="route-tile__actions">
        <Button
          variant="ghost"
          size="sm"
          className="route-tile__action"
          title="Open the route properties sheet"
          onClick={onOpenProperties}
        >
          Properties
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="route-tile__action"
          title="Build this route: select it, arm Route-Builder and open Route Details"
          onClick={onEdit}
        >
          Edit
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="route-tile__action"
          aria-disabled={busy ? "true" : undefined}
          title={busy ? "A duplicate is being written" : "Duplicate this route as a working copy"}
          onClick={() => {
            if (!busy) onDuplicate();
          }}
        >
          Duplicate
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="route-tile__action"
          title="Delete this route — refused while a voyage still uses it"
          onClick={onDelete}
        >
          Delete
        </Button>
      </div>
    </div>
  );
}

export default RouteCard;
