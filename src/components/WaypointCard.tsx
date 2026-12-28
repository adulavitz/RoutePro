/**
 * WaypointCard.tsx — one compact waypoint card in the Route Details tab (V013–V016).
 *
 * Two editable fields the operator uses while building (Name, DDM Lat / Lon, leg speed) and the
 * derived leg readout (course, distance, leg time) for the leg INTO this waypoint.  The sequence
 * number is a fixed `WPT N` label — order comes from the array position and is changed by
 * inserting/removing/reversing, never by typing a number.
 *
 * Every edit commits on blur or Enter and reverts to the stored value when the text cannot be
 * parsed (`parseLatitudeDdm` / `parseLongitudeDdm`).  The commit persists immediately through the
 * provider (one write, then the stored rows re-seed the card), so the route and the chart overlay
 * follow each edit at once.  A double-click on anything but an input opens
 * the Waypoint Properties sheet (the caller owns that action).
 */
import { useEffect, useState } from "react";

import { formatLatitude, formatLongitude, parseLatitudeDdm, parseLongitudeDdm } from "../chartTelemetry";
import { formatRouteCourse, formatRouteDistance, formatRouteElapsed, type RouteLeg } from "../route";
import type { RouteWaypointInput } from "../types";
import { Button, Input } from "./ui";

export interface WaypointCardProps {
  /** 0-based index in the draft — the immutable display sequence is `index + 1`. */
  index: number;
  waypoint: RouteWaypointInput;
  /** The leg INTO this waypoint, or `null` for the first row. */
  leg: RouteLeg | null;
  onPatch: (patch: Partial<RouteWaypointInput>) => void;
  onRemove: () => void;
  onOpenProperties: () => void;
}

export function WaypointCard({
  index,
  waypoint,
  leg,
  onPatch,
  onRemove,
  onOpenProperties,
}: WaypointCardProps) {
  const [name, setName] = useState(waypoint.name);
  const [lat, setLat] = useState(formatLatitude(waypoint.lat));
  const [lon, setLon] = useState(formatLongitude(waypoint.lon));
  const [speed, setSpeed] = useState(waypoint.leg_speed_kn === null ? "" : String(waypoint.leg_speed_kn));

  // Re-seed when the draft row changes underneath the card (discard, drag on the chart, insert).
  useEffect(() => {
    setName(waypoint.name);
    setLat(formatLatitude(waypoint.lat));
    setLon(formatLongitude(waypoint.lon));
    setSpeed(waypoint.leg_speed_kn === null ? "" : String(waypoint.leg_speed_kn));
  }, [index, waypoint.name, waypoint.lat, waypoint.lon, waypoint.leg_speed_kn]);

  function commitLat() {
    const parsed = parseLatitudeDdm(lat);
    if (Number.isFinite(parsed)) onPatch({ lat: parsed });
    else setLat(formatLatitude(waypoint.lat));
  }

  function commitLon() {
    const parsed = parseLongitudeDdm(lon);
    if (Number.isFinite(parsed)) onPatch({ lon: parsed });
    else setLon(formatLongitude(waypoint.lon));
  }

  function commitSpeed() {
    const trimmed = speed.trim();
    if (trimmed === "") {
      onPatch({ leg_speed_kn: null });
      return;
    }
    const parsed = Number.parseFloat(trimmed);
    if (Number.isFinite(parsed)) onPatch({ leg_speed_kn: parsed });
    else setSpeed(waypoint.leg_speed_kn === null ? "" : String(waypoint.leg_speed_kn));
  }

  const onEnter = (commit: () => void) => (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") commit();
  };

  return (
    <div
      className="route-card"
      onDoubleClick={(event) => {
        const target = event.target as HTMLElement;
        if (target.closest("input, button")) return;
        onOpenProperties();
      }}
    >
      <div className="route-card__row">
        <span className="ui-label route-card__seq" title="Sequence is the waypoint's order in the route">
          WPT {index + 1}
        </span>
        <Input
          aria-label={`Waypoint ${index + 1} name`}
          title="Waypoint name"
          inputSize="sm"
          className="ui-fill"
          value={name}
          onChange={(event) => setName(event.target.value)}
          onBlur={() => onPatch({ name: name.trim() })}
          onKeyDown={onEnter(() => onPatch({ name: name.trim() }))}
        />
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Remove waypoint ${index + 1}`}
          title="Remove this waypoint"
          onClick={onRemove}
        >
          ×
        </Button>
      </div>
      <div className="route-card__row">
        <Input
          aria-label={`Waypoint ${index + 1} latitude`}
          title="Latitude — DDM (35°54.0′N) or decimal degrees"
          inputSize="sm"
          mono
          className="ui-fill"
          value={lat}
          onChange={(event) => setLat(event.target.value)}
          onBlur={commitLat}
          onKeyDown={onEnter(commitLat)}
        />
        <Input
          aria-label={`Waypoint ${index + 1} longitude`}
          title="Longitude — DDM (014°30.0′E) or decimal degrees"
          inputSize="sm"
          mono
          className="ui-fill"
          value={lon}
          onChange={(event) => setLon(event.target.value)}
          onBlur={commitLon}
          onKeyDown={onEnter(commitLon)}
        />
        <Input
          aria-label={`Waypoint ${index + 1} leg speed`}
          title="Leg speed override (kn) for the leg into this waypoint — blank uses the route speed"
          inputSize="sm"
          mono
          className="route-card__speed"
          value={speed}
          onChange={(event) => setSpeed(event.target.value)}
          onBlur={commitSpeed}
          onKeyDown={onEnter(commitSpeed)}
        />
      </div>
      <p className="ui-hint ui-mono route-card__leg">
        Cse {formatRouteCourse(leg?.courseDeg ?? null)} · Dist{" "}
        {formatRouteDistance(leg?.distanceNm ?? null)} ·{" "}
        {formatRouteElapsed(leg?.elapsedHours ?? null)}
        {waypoint.stop_kind ? ` · ${waypoint.stop_kind}` : ""}
        {waypoint.hold_hours !== null ? ` · hold ${waypoint.hold_hours} h` : ""}
      </p>
    </div>
  );
}

export default WaypointCard;
