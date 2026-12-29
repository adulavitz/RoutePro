/**
 * WaypointPropertiesModal.tsx — the compact property sheet for ONE route waypoint (V013–V016).
 *
 * A mariner-grade sheet, not a form: a one-line strip naming the waypoint and the leg INTO it
 * (course, distance, ETA), then a two-column grid — identity on the left (name, DDM position,
 * symbol, stop kind, notes) and leg/clearance overrides on the right (hold, turn radius + radius
 * circle, leg speed, XTD port/starboard, chart reference).  Labels carry units; the few fields
 * whose meaning is not self-evident keep their explanation in a `title` tooltip.
 *
 * Opened from the chart (double-click a waypoint vertex, or the context menu's Properties over
 * one) and from the waypoint's Route Details card; Apply patches the provider's draft, so nothing
 * is written until `Save waypoints`.  The sheet is **draggable** by its header bar so it can be
 * slid aside to inspect the chart behind it, and its DDM fields render to 0.001′ while an
 * untouched coordinate keeps the stored double exactly (only edited text is re-parsed).  Composes
 * the approved primitives only (Rules 1/2/11).
 */
import { useEffect, useState } from "react";

import { formatEpochSecs } from "../format";
import {
  formatLatitudeDdm,
  formatLongitudeDdm,
  parseLatitudeDdm,
  parseLongitudeDdm,
} from "../chartTelemetry";
import {
  WAYPOINT_STOP_KINDS,
  WAYPOINT_SYMBOLS,
  formatRouteCourse,
  formatRouteDistance,
  routeLegs,
  validateRouteWaypoints,
  waypointSymbolGlyph,
} from "../route";
import type { RouteWaypointInput, WaypointStopKind } from "../types";
import { useRoute } from "../routeProvider";
import { useVoyage } from "../voyageProvider";
import { Button, Combobox, Input, Modal, Toggle, ToggleList } from "./ui";

const STOP_OPTIONS = WAYPOINT_STOP_KINDS.map((value) => ({
  value,
  label: value === "" ? "Transit fix" : value,
}));

const SYMBOL_OPTIONS = [
  { value: "", label: "Route default" },
  ...WAYPOINT_SYMBOLS.map((value) => ({ value, label: `${waypointSymbolGlyph(value)} ${value}` })),
];

/** The symbol label for a stored id (the Combobox reads the label, not the value). */
function symbolLabel(id: string): string {
  return SYMBOL_OPTIONS.find((option) => option.value === id)?.label ?? id;
}

export interface WaypointPropertiesModalProps {
  open: boolean;
  /** 0-based index of the waypoint in the draft, or `null` when nothing is targeted. */
  index: number | null;
  waypoint: RouteWaypointInput | null;
  /** Applies the edited waypoint to the draft (the caller owns the write). */
  onApply: (next: RouteWaypointInput) => void;
  /** Clears this waypoint's leg overrides (`Reset overrides`). */
  onResetOverrides: () => void;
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
  holdHours: string;
}

function textFrom(waypoint: RouteWaypointInput | null): TextDraft {
  const text = (value: number | null | undefined) =>
    value === null || value === undefined ? "" : String(value);
  return {
    name: waypoint?.name ?? "",
    lat: waypoint ? formatLatitudeDdm(waypoint.lat) : "",
    lon: waypoint ? formatLongitudeDdm(waypoint.lon) : "",
    legSpeed: text(waypoint?.leg_speed_kn),
    turnRadius: text(waypoint?.turn_radius_nm),
    xtdPort: text(waypoint?.xtd_port_nm),
    xtdStbd: text(waypoint?.xtd_stbd_nm),
    chartRef: waypoint?.chart_ref ?? "",
    notes: waypoint?.notes ?? "",
    holdHours: text(waypoint?.hold_hours),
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
  onResetOverrides,
  onClose,
}: WaypointPropertiesModalProps) {
  const route = useRoute();
  const voyage = useVoyage();
  const [text, setText] = useState<TextDraft>(textFrom(waypoint));
  const [radiusCircle, setRadiusCircle] = useState(waypoint?.radius_circle ?? false);
  const [stopKind, setStopKind] = useState<WaypointStopKind>(waypoint?.stop_kind ?? "");
  const [stopText, setStopText] = useState("");
  const [symbolId, setSymbolId] = useState(waypoint?.symbol ?? "");
  const [symbolText, setSymbolText] = useState(symbolLabel(waypoint?.symbol ?? ""));
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const kind = (waypoint?.stop_kind ?? "") as WaypointStopKind;
    const glyph = waypoint?.symbol ?? "";
    setText(textFrom(waypoint));
    setRadiusCircle(waypoint?.radius_circle ?? false);
    setStopKind(kind);
    setStopText(STOP_OPTIONS.find((option) => option.value === kind)?.label ?? "");
    setSymbolId(glyph);
    setSymbolText(symbolLabel(glyph));
    setFailure(null);
  }, [open, index, waypoint]);

  /** The leg INTO this waypoint (course / distance / ETA) — `null` for the first row. */
  const plan =
    route.detail && open
      ? routeLegs(
          {
            ...route.detail.route,
            planned_etd_epoch_secs: voyage.detail?.voyage.planned_etd_epoch_secs ?? 0,
          },
          route.waypoints.map((row, position) => ({ ...row, seq_order: position })),
        )
      : null;
  const inbound = plan && index !== null && index > 0 ? (plan.legs[index - 1] ?? null) : null;

  function onApplyClick() {
    setFailure(null);
    // An untouched coordinate keeps the stored double exactly: the DDM text is a 0.001′-rounded
    // rendering, so re-parsing it would move a waypoint the operator never edited (~2 m).  Only
    // text that differs from that rendering is parsed as a new position.
    const latText = text.lat.trim();
    const lonText = text.lon.trim();
    const lat =
      waypoint && latText === formatLatitudeDdm(waypoint.lat)
        ? waypoint.lat
        : parseLatitudeDdm(latText);
    const lon =
      waypoint && lonText === formatLongitudeDdm(waypoint.lon)
        ? waypoint.lon
        : parseLongitudeDdm(lonText);
    if (!Number.isFinite(lat)) {
      setFailure("the latitude must be a DDM value like 29-07.600'N (or decimal degrees)");
      return;
    }
    if (!Number.isFinite(lon)) {
      setFailure("the longitude must be a DDM value like 090-13.010'W (or decimal degrees)");
      return;
    }
    const next: RouteWaypointInput = {
      name: text.name.trim(),
      lat,
      lon,
      leg_speed_kn: optionalNumber(text.legSpeed),
      turn_radius_nm: optionalNumber(text.turnRadius),
      xtd_port_nm: optionalNumber(text.xtdPort),
      xtd_stbd_nm: optionalNumber(text.xtdStbd),
      chart_ref: text.chartRef.trim(),
      notes: text.notes.trim(),
      radius_circle: radiusCircle,
      stop_kind: stopKind,
      hold_hours: optionalNumber(text.holdHours),
      symbol: symbolId,
    };
    const errors = validateRouteWaypoints([next]);
    if (errors.length > 0) {
      setFailure(errors[0]);
      return;
    }
    onApply(next);
    onClose();
  }

  const title = index === null ? "Waypoint properties" : `WPT ${index + 1} properties`;

  return (
    <Modal
      open={open}
      title={title}
      onClose={onClose}
      size="lg"
      draggable
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onResetOverrides}>
            Reset overrides
          </Button>
          <span className="ui-fill" />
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
        <div className="prop-sheet__strip ui-mono">
          <span className="ui-label">WPT {index === null ? "—" : index + 1}</span>
          <span className="prop-sheet__cell">
            <span className="ui-hint">Cse</span> {formatRouteCourse(inbound?.courseDeg ?? null)}
          </span>
          <span className="prop-sheet__cell">
            <span className="ui-hint">Dist</span> {formatRouteDistance(inbound?.distanceNm ?? null)}
          </span>
          <span className="prop-sheet__cell">
            <span className="ui-hint">ETA</span>{" "}
            {inbound && inbound.etaEpochSecs !== null
              ? formatEpochSecs(inbound.etaEpochSecs)
              : "—"}
          </span>
        </div>


        <div className="prop-sheet">
          <div className="prop-sheet__col">
            <Input
              label="Name"
              inputSize="sm"
              value={text.name}
              onChange={(event) => setText({ ...text, name: event.target.value })}
            />
            <Input
              label="Lat"
              title="Degrees + decimal minutes (29-07.600'N, to 0.001′) or signed decimal degrees"
              inputSize="sm"
              mono
              value={text.lat}
              onChange={(event) => setText({ ...text, lat: event.target.value })}
            />
            <Input
              label="Lon"
              title="Degrees + decimal minutes (090-13.010'W, to 0.001′) or signed decimal degrees"
              inputSize="sm"
              mono
              value={text.lon}
              onChange={(event) => setText({ ...text, lon: event.target.value })}
            />
            <Combobox
              label="Symbol"
              value={symbolText}
              onValueChange={setSymbolText}
              selectedValue={symbolId}
              options={SYMBOL_OPTIONS}
              onSelect={(value) => {
                setSymbolId(value);
                setSymbolText(symbolLabel(value));
              }}
              emptyMessage="Pick one of the listed symbols."
            />
            <Combobox
              label="Stop Kind"
              value={stopText}
              onValueChange={setStopText}
              selectedValue={stopKind}
              options={STOP_OPTIONS}
              onSelect={(value) => {
                const kind = value as WaypointStopKind;
                setStopKind(kind);
                setStopText(STOP_OPTIONS.find((option) => option.value === kind)?.label ?? "");
              }}
              emptyMessage="Pick one of the listed stop kinds."
            />
            <Input
              label="Notes"
              inputSize="sm"
              value={text.notes}
              onChange={(event) => setText({ ...text, notes: event.target.value })}
            />
          </div>

          <div className="prop-sheet__col">
            <Input
              label="Hold (hrs)"
              title="Loiter time at this waypoint — delays every later arrival"
              inputSize="sm"
              mono
              value={text.holdHours}
              onChange={(event) => setText({ ...text, holdHours: event.target.value })}
            />
            <Input
              label="Turn Radius (nm)"
              inputSize="sm"
              mono
              value={text.turnRadius}
              onChange={(event) => setText({ ...text, turnRadius: event.target.value })}
            />
            <ToggleList label="Turn radius display">
              <Toggle
                title="Radius Circle"
                info={
                  <span className="ui-hint">
                    Draw the turn-radius circle at this waypoint on the chart.
                  </span>
                }
                checked={radiusCircle}
                onChange={setRadiusCircle}
              />
            </ToggleList>
            <Input
              label="Leg Speed (kn)"
              title="Overrides the route's planned speed for the leg INTO this waypoint"
              inputSize="sm"
              mono
              value={text.legSpeed}
              onChange={(event) => setText({ ...text, legSpeed: event.target.value })}
            />
            <div className="prop-sheet__pair">
              <Input
                label="XTD Port (nm)"
                title="Port cross-track distance limit for the leg into this waypoint"
                inputSize="sm"
                mono
                value={text.xtdPort}
                onChange={(event) => setText({ ...text, xtdPort: event.target.value })}
              />
              <Input
                label="XTD Stbd (nm)"
                title="Starboard cross-track distance limit for the leg into this waypoint"
                inputSize="sm"
                mono
                value={text.xtdStbd}
                onChange={(event) => setText({ ...text, xtdStbd: event.target.value })}
              />
            </div>
            <Input
              label="Chart Ref"
              inputSize="sm"
              value={text.chartRef}
              onChange={(event) => setText({ ...text, chartRef: event.target.value })}
            />
          </div>
        </div>

        {failure ? <p className="ui-hint ui-text--danger">{failure}</p> : null}
      </div>
    </Modal>
  );
}

export default WaypointPropertiesModal;
