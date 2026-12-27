/**
 * SetupRouteDetailsSection.tsx — the `Routes & Voyages` drawer's **Route Details** tab (V013).
 *
 * The selected route's defaults editor (name, calculation method, waypoint symbol, planned speed,
 * departure time zone, template flag, notes), its readiness verdict (`routeReadiness` — the same
 * reasons the voyage gate reads) and the ordered waypoint editor with the derived leg figures
 * (`routeLegs`).  Everything composes the approved primitives; the draft lives in `RouteProvider`
 * and every write goes through `src/routeApi.ts` (Rules 1/2/11).
 */
import { useEffect, useMemo, useState } from "react";

import {
  ROUTE_CALC_METHODS,
  WAYPOINT_SYMBOLS,
  formatRouteCourse,
  formatRouteDistance,
  formatRouteElapsed,
  routeLegs,
  routeReadiness,
  validateRouteDraft,
  validateRouteWaypoints,
  waypointHasOverride,
  waypointSymbolGlyph,
} from "../route";
import type { Route, RouteDraft, VoyageCalcMethod } from "../types";
import { useRoute } from "../routeProvider";
import { SetupInfoPopover } from "./SetupInfoPopover";
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  Combobox,
  Input,
  Spinner,
  Toast,
  Toggle,
  ToggleList,
} from "./ui";

const METHOD_LABELS: Readonly<Record<VoyageCalcMethod, string>> = {
  mercator: "Mercator (rhumb line)",
  great_circle: "Great circle",
  composite_gc: "Composite great circle",
};

const METHOD_OPTIONS = ROUTE_CALC_METHODS.map((value) => ({
  value,
  label: METHOD_LABELS[value],
}));

const SYMBOL_OPTIONS = WAYPOINT_SYMBOLS.map((value) => ({
  value,
  label: `${waypointSymbolGlyph(value)} ${value}`,
}));

function draftFromRoute(route: Route): RouteDraft {
  return {
    name: route.name,
    default_calc_method: route.default_calc_method,
    default_wp_symbol: route.default_wp_symbol,
    planned_speed_kn: route.planned_speed_kn,
    departure_tz: route.departure_tz,
    is_template: route.is_template,
    notes: route.notes,
  };
}

/** The leg into waypoint `index` (legs[i] spans waypoint i → i+1), or `null` for the first row. */
function legInto(plan: ReturnType<typeof routeLegs> | null, index: number) {
  if (!plan || index === 0) return null;
  return plan.legs[index - 1] ?? null;
}

export function SetupRouteDetailsSection() {
  const route = useRoute();
  const { detail, loadingDetail, waypoints, dirty, selectedId } = route;

  const [draft, setDraft] = useState<RouteDraft | null>(null);
  const [methodText, setMethodText] = useState("");
  const [symbolText, setSymbolText] = useState("");
  const [speedText, setSpeedText] = useState("");
  const [detailsFailure, setDetailsFailure] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [newLat, setNewLat] = useState("");
  const [newLon, setNewLon] = useState("");
  const [newSpeed, setNewSpeed] = useState("");
  const [addFailure, setAddFailure] = useState<string | null>(null);
  const [saveFailure, setSaveFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const storedRouteId = detail?.route.id ?? null;
  const storedRouteStamp = detail?.route.updated_epoch_secs ?? null;
  useEffect(() => {
    if (!detail) {
      setDraft(null);
      return;
    }
    const next = draftFromRoute(detail.route);
    setDraft(next);
    setMethodText(METHOD_LABELS[next.default_calc_method] ?? "");
    setSymbolText(
      next.default_wp_symbol === ""
        ? ""
        : `${waypointSymbolGlyph(next.default_wp_symbol)} ${next.default_wp_symbol}`,
    );
    setSpeedText(next.planned_speed_kn === null ? "" : String(next.planned_speed_kn));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storedRouteId, storedRouteStamp]);

  const plan = useMemo(
    () =>
      detail
        ? routeLegs(
            detail.route,
            waypoints.map((row, index) => ({ ...row, seq_order: index })),
          )
        : null,
    [detail, waypoints],
  );
  const readiness = useMemo(
    () => (detail ? routeReadiness(detail.route, waypoints) : null),
    [detail, waypoints],
  );
  const validation = useMemo(() => validateRouteWaypoints(waypoints), [waypoints]);
  const anyOverride = waypoints.some((row) => waypointHasOverride(row));

  async function onSaveDetails() {
    setDetailsFailure(null);
    if (!draft) return;
    const speed = speedText.trim() === "" ? null : Number.parseFloat(speedText);
    const next: RouteDraft = { ...draft, planned_speed_kn: speed };
    const errors = validateRouteDraft(next);
    if (errors.length > 0) {
      setDetailsFailure(errors.join("; "));
      return;
    }
    setBusy(true);
    const outcome = await route.update(next);
    setBusy(false);
    if (!outcome.value) setDetailsFailure(outcome.failure ?? "the route details could not be saved");
  }

  function onAddWaypoint() {
    setAddFailure(null);
    const lat = Number.parseFloat(newLat);
    const lon = Number.parseFloat(newLon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      setAddFailure("a waypoint needs a numeric latitude and longitude");
      return;
    }
    const speedInput = newSpeed.trim();
    const speed = speedInput === "" ? null : Number.parseFloat(speedInput);
    if (speed !== null && !Number.isFinite(speed)) {
      setAddFailure("the leg speed must be a number or left blank");
      return;
    }
    route.setWaypoints([
      ...waypoints,
      {
        name: newName.trim(),
        lat,
        lon,
        leg_speed_kn: speed,
        turn_radius_nm: null,
        xtd_port_nm: null,
        xtd_stbd_nm: null,
        chart_ref: "",
        notes: "",
        radius_circle: false,
      },
    ]);
    setNewName("");
    setNewLat("");
    setNewLon("");
    setNewSpeed("");
  }

  async function onSaveWaypoints() {
    setSaveFailure(null);
    setBusy(true);
    const outcome = await route.save();
    setBusy(false);
    if (!outcome.value) setSaveFailure(outcome.failure ?? "the waypoints could not be saved");
  }

  if (selectedId === null) {
    return (
      <p className="ui-hint">Select a route in Routes, or create one, to edit its details.</p>
    );
  }

  return (
    <div className="ui-stack">
      {route.error ? (
        <Toast variant="danger" title="Route problem" onDismiss={route.dismissError}>
          {route.error}
        </Toast>
      ) : null}

      {loadingDetail ? (
        <Spinner label="Reading the route" />
      ) : detail && draft ? (
        <>
          <Card variant="surface" padding="md">
            <CardHeader title={`${detail.route.name} — defaults`} />
            <CardBody>
              <div className="ui-stack ui-stack--tight">
                <Input
                  label="Name"
                  value={draft.name}
                  onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                />
                <Combobox
                  label="Calculation method"
                  value={methodText}
                  onValueChange={setMethodText}
                  selectedValue={draft.default_calc_method}
                  options={METHOD_OPTIONS}
                  onSelect={(value) => {
                    const method = value as VoyageCalcMethod;
                    setDraft({ ...draft, default_calc_method: method });
                    setMethodText(METHOD_LABELS[method] ?? value);
                  }}
                  emptyMessage="Pick one of the listed methods."
                />
                <Combobox
                  label="Waypoint symbol"
                  value={symbolText}
                  onValueChange={setSymbolText}
                  selectedValue={draft.default_wp_symbol}
                  options={SYMBOL_OPTIONS}
                  onSelect={(value) => {
                    setDraft({ ...draft, default_wp_symbol: value });
                    setSymbolText(`${waypointSymbolGlyph(value)} ${value}`);
                  }}
                  emptyMessage="Pick one of the listed symbols."
                />
                <Input
                  label="Planned speed (kn)"
                  inputSize="sm"
                  mono
                  value={speedText}
                  onChange={(event) => setSpeedText(event.target.value)}
                />
                <Input
                  label="Departure time zone (IANA, e.g. Europe/Malta)"
                  value={draft.departure_tz}
                  onChange={(event) => setDraft({ ...draft, departure_tz: event.target.value })}
                />
                <ToggleList label="Route kind">
                  <Toggle
                    title="Template"
                    state={draft.is_template ? "Template" : "Working route"}
                    info={
                      <SetupInfoPopover
                        title="Template route"
                        detail="Templates are reusable starting points — they are never offered as a voyage source."
                      />
                    }
                    checked={draft.is_template}
                    onChange={(checked) => setDraft({ ...draft, is_template: checked })}
                  />
                </ToggleList>
                <Input
                  label="Notes"
                  value={draft.notes}
                  onChange={(event) => setDraft({ ...draft, notes: event.target.value })}
                />
                {detailsFailure ? (
                  <p className="ui-hint ui-text--danger">{detailsFailure}</p>
                ) : null}
                <div className="ui-cluster">
                  <Button
                    variant="primary"
                    size="sm"
                    aria-disabled={busy ? "true" : undefined}
                    onClick={() => {
                      if (!busy) void onSaveDetails();
                    }}
                  >
                    Save route details
                  </Button>
                </div>
              </div>
            </CardBody>
          </Card>

          <Card variant="surface" padding="md">
            <CardHeader title="Readiness" />
            <CardBody>
              <div className="ui-stack ui-stack--tight">
                {readiness && readiness.ready ? (
                  <p className="ui-hint">Ready — this route can be plotted and used for a voyage.</p>
                ) : (
                  readiness?.reasons.map((reason, index) => (
                    <p key={index} className="ui-hint ui-text--danger">
                      {reason}
                    </p>
                  ))
                )}
              </div>
            </CardBody>
          </Card>

          <Card variant="surface" padding="md">
            <CardHeader title="Waypoints" />
            <CardBody>
              <div className="ui-stack ui-stack--tight">
                {waypoints.length === 0 ? (
                  <p className="ui-hint">No waypoints yet — add the first fix below.</p>
                ) : (
                  <div className="ui-stack ui-stack--tight">
                    {waypoints.map((waypoint, index) => {
                      const leg = legInto(plan, index);
                      const overridden = waypointHasOverride(waypoint);
                      return (
                        <div key={index} className="ui-defrow">
                          <span className="ui-defrow__label">W{index + 1}</span>
                          <span className="ui-defrow__value ui-mono">
                            {waypoint.name || "—"} {waypoint.lat.toFixed(4)},{" "}
                            {waypoint.lon.toFixed(4)}
                            {leg
                              ? ` · ${formatRouteCourse(leg.courseDeg)} · ${formatRouteDistance(leg.distanceNm)} · ${formatRouteElapsed(leg.elapsedHours)}`
                              : ""}
                          </span>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-disabled={overridden ? undefined : "true"}
                            title={
                              overridden
                                ? "Reset this leg's overrides"
                                : "No override on this waypoint"
                            }
                            onClick={() => {
                              if (overridden) route.resetOverrides([index]);
                            }}
                          >
                            Reset overrides
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              route.setWaypoints(waypoints.filter((_, row) => row !== index))
                            }
                          >
                            Remove
                          </Button>
                        </div>
                      );
                    })}
                    <div className="ui-defrow">
                      <span className="ui-defrow__label">Total</span>
                      <span className="ui-defrow__value ui-mono">
                        {formatRouteDistance(plan?.totalNm ?? null)} ·{" "}
                        {formatRouteElapsed(plan?.totalHours ?? null)}
                      </span>
                    </div>
                  </div>
                )}

                <div className="ui-stack ui-stack--tight">
                  <Input
                    label="Waypoint name"
                    value={newName}
                    onChange={(event) => setNewName(event.target.value)}
                  />
                  <Input
                    label="Latitude"
                    inputSize="sm"
                    mono
                    value={newLat}
                    onChange={(event) => setNewLat(event.target.value)}
                  />
                  <Input
                    label="Longitude"
                    inputSize="sm"
                    mono
                    value={newLon}
                    onChange={(event) => setNewLon(event.target.value)}
                  />
                  <Input
                    label="Leg speed (kn, optional)"
                    inputSize="sm"
                    mono
                    value={newSpeed}
                    onChange={(event) => setNewSpeed(event.target.value)}
                  />
                  {addFailure ? <p className="ui-hint ui-text--danger">{addFailure}</p> : null}
                  <div className="ui-cluster">
                    <Button variant="secondary" size="sm" onClick={onAddWaypoint}>
                      Add waypoint
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-disabled={anyOverride ? undefined : "true"}
                      title={
                        anyOverride
                          ? "Clear every leg override on this route"
                          : "No overrides on this route"
                      }
                      onClick={() => {
                        if (anyOverride) route.resetOverrides("all");
                      }}
                    >
                      Reset all overrides
                    </Button>
                  </div>
                </div>

                {validation.length > 0 ? (
                  <p className="ui-hint ui-text--danger">{validation[0]}</p>
                ) : null}
                {saveFailure ? <p className="ui-hint ui-text--danger">{saveFailure}</p> : null}

                <div className="ui-cluster">
                  <Button
                    variant="primary"
                    size="sm"
                    aria-disabled={!dirty || validation.length > 0 || busy ? "true" : undefined}
                    title={
                      validation.length > 0
                        ? validation[0]
                        : dirty
                          ? undefined
                          : "No changes to save"
                    }
                    onClick={() => {
                      if (dirty && validation.length === 0 && !busy) void onSaveWaypoints();
                    }}
                  >
                    Save waypoints
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-disabled={dirty ? undefined : "true"}
                    title={dirty ? undefined : "No changes to discard"}
                    onClick={() => {
                      if (dirty) route.discard();
                    }}
                  >
                    Discard
                  </Button>
                </div>
              </div>
            </CardBody>
          </Card>
        </>
      ) : (
        <p className="ui-hint">This route could not be read.</p>
      )}
    </div>
  );
}

export default SetupRouteDetailsSection;



