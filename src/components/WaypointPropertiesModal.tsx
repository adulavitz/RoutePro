/**
 * WaypointPropertiesModal.tsx — the shared editor for ONE route waypoint (V013).
 *
 * Opened from two places that describe the same hit: a click on a waypoint on the chart
 * (`ChartView`'s single `matches` array) and the right-click `Properties` command when the
 * pointer is over a waypoint (`chartContextMenu` → `showWaypointProperties`).  It edits every
 * field of the waypoint — name, position, leg override, clearances, radius circle, chart
 * reference and notes — and applies the result to the provider's waypoint draft (the draft stays
 * the single editable truth; Save waypoints in Route Details submits it).
 *
 * Composes the approved primitives only (`Modal`, `Input`, `Toggle`, `Button`); no data access of
 * its own (Rules 1/2/11).
 */
import { useEffect, useState } from "react";

import { validateRouteWaypoints } from "../route";
import type { RouteWaypointInput } from "../types";
import { Button, Input, Modal, Toggle, ToggleList } from "./ui";

export interface WaypointPropertiesModalProps {
  open: boolean;
  /** 0-based index of the waypoint in the draft, or `null` when nothing is targeted. */
  index: number | null;
  waypoint: RouteWaypointInput | null;
  /** Applies the edited waypoint to the draft (the caller owns the write). */
  onApply: (next: RouteWaypointInput) => void;
  onClose: () => void;
}

interface TextDraft {
  name: string;
  lat: string;
  lon: string;
  legSpeed: string;
  turnRadius: string;
  xtdPort: string;
  xtdStbd: string;
  chartRef: string;
  notes: string;
}

function textFrom(waypoint: RouteWaypointInput | null): TextDraft {
  const text = (value: number | null | undefined) =>
    value === null || value === undefined ? "" : String(value);
  return {
    name: waypoint?.name ?? "",
    lat: waypoint ? String(waypoint.lat) : "",
    lon: waypoint ? String(waypoint.lon) : "",
    legSpeed: text(waypoint?.leg_speed_kn),
    turnRadius: text(waypoint?.turn_radius_nm),
    xtdPort: text(waypoint?.xtd_port_nm),
    xtdStbd: text(waypoint?.xtd_stbd_nm),
    chartRef: waypoint?.chart_ref ?? "",
    notes: waypoint?.notes ?? "",
  };
}

/** Parses an optional numeric field: blank → null; unparsable → NaN (refused by validation). */
function optionalNumber(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed === "") return null;
  const parsed = Number.parseFloat(trimmed);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

export function WaypointPropertiesModal({
  open,
  index,
  waypoint,
  onApply,
  onClose,
}: WaypointPropertiesModalProps) {
  const [text, setText] = useState<TextDraft>(textFrom(waypoint));
  const [radiusCircle, setRadiusCircle] = useState(waypoint?.radius_circle ?? false);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setText(textFrom(waypoint));
    setRadiusCircle(waypoint?.radius_circle ?? false);
    setFailure(null);
  }, [open, index, waypoint]);

  function onApplyClick() {
    setFailure(null);
    const next: RouteWaypointInput = {
      name: text.name.trim(),
      lat: Number.parseFloat(text.lat),
      lon: Number.parseFloat(text.lon),
      leg_speed_kn: optionalNumber(text.legSpeed),
      turn_radius_nm: optionalNumber(text.turnRadius),
      xtd_port_nm: optionalNumber(text.xtdPort),
      xtd_stbd_nm: optionalNumber(text.xtdStbd),
      chart_ref: text.chartRef.trim(),
      notes: text.notes.trim(),
      radius_circle: radiusCircle,
    };
    const errors = validateRouteWaypoints([next]);
    if (errors.length > 0) {
      setFailure(errors[0]);
      return;
    }
    onApply(next);
    onClose();
  }

  const title = index === null ? "Waypoint properties" : `Waypoint ${index + 1} properties`;

  return (
    <Modal
      open={open}
      title={title}
      onClose={onClose}
      size="md"
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" onClick={onApplyClick}>
            Apply
          </Button>
        </>
      }
    >
      <div className="ui-stack ui-stack--tight">
        <Input
          label="Name"
          value={text.name}
          onChange={(event) => setText({ ...text, name: event.target.value })}
        />
        <Input
          label="Latitude"
          inputSize="sm"
          mono
          value={text.lat}
          onChange={(event) => setText({ ...text, lat: event.target.value })}
        />
        <Input
          label="Longitude"
          inputSize="sm"
          mono
          value={text.lon}
          onChange={(event) => setText({ ...text, lon: event.target.value })}
        />
        <Input
          label="Leg speed (kn, optional)"
          inputSize="sm"
          mono
          value={text.legSpeed}
          onChange={(event) => setText({ ...text, legSpeed: event.target.value })}
        />
        <Input
          label="Turn radius (nm, optional)"
          inputSize="sm"
          mono
          value={text.turnRadius}
          onChange={(event) => setText({ ...text, turnRadius: event.target.value })}
        />
        <Input
          label="XTD port (nm, optional)"
          inputSize="sm"
          mono
          value={text.xtdPort}
          onChange={(event) => setText({ ...text, xtdPort: event.target.value })}
        />
        <Input
          label="XTD starboard (nm, optional)"
          inputSize="sm"
          mono
          value={text.xtdStbd}
          onChange={(event) => setText({ ...text, xtdStbd: event.target.value })}
        />
        <ToggleList label="Chart display">
          <Toggle
            title="Radius circle"
            state={radiusCircle ? "Shown" : "Hidden"}
            checked={radiusCircle}
            onChange={setRadiusCircle}
          />
        </ToggleList>
        <Input
          label="Chart reference"
          value={text.chartRef}
          onChange={(event) => setText({ ...text, chartRef: event.target.value })}
        />
        <Input
          label="Notes"
          value={text.notes}
          onChange={(event) => setText({ ...text, notes: event.target.value })}
        />
        {failure ? <p className="ui-hint ui-text--danger">{failure}</p> : null}
      </div>
    </Modal>
  );
}

export default WaypointPropertiesModal;

