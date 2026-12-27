/**
 * SetupVoyageSection.tsx — the drawer's route editor: the route list and the Route Setup /
 * waypoint editor for the selected route's ordered waypoints (V013).
 *
 * Everything here composes the approved primitives only (`Button`, `Input`, `Card`, `Badge`,
 * `Toast`, `Spinner`) and the `ui-*` layout classes; no data access lives in the view (Rules 1/2/
 * 11) — the `RouteProvider` (mounted in `App.tsx`) owns the list, the selected detail and the
 * waypoint draft, and every write goes through the guarded door (`src/routeApi.ts`).
 *
 * The derived leg figures (course, leg distance, cumulative distance, elapsed time, ETA) are the
 * pure `routeLegs` maths from `src/route.ts`, computed with the route's own stored
 * `default_calc_method` and never stored (Rule 11).  A per-leg override reset is a pure helper
 * (`resetWaypointOverrides`) applied to the draft; Save submits the whole draft through
 * `route_waypoints_replace`, so `seq_order` stays the row order and the stored rows are read back.
 */
import { useMemo, useState } from "react";

import { formatEpochSecs } from "../format";
import type { RouteDraft } from "../types";
import {
  formatRouteCourse,
  formatRouteDistance,
  formatRouteElapsed,
  validateRouteWaypoints,
  waypointHasOverride,
} from "../route";
import { routeLegs } from "../route";
import { useRoute } from "../routeProvider";
import { Badge, Button, Card, CardBody, CardHeader, Input, Spinner, Toast } from "./ui";

/** The blank shape a new route is created from (schema defaults; nothing is invented). */
const NEW_ROUTE_DRAFT: RouteDraft = {
  name: "",
  default_calc_method: "mercator",
  default_wp_symbol: "",
  planned_speed_kn: null,
  departure_tz: "",
  is_template: false,
  notes: "",
};

/** The leg into waypoint `index` (legs[i] spans waypoint i → i+1), or `null` for the first row. */
function legInto(plan: ReturnType<typeof routeLegs> | null, index: number) {
  if (!plan || index === 0) return null;
  return plan.legs[index - 1] ?? null;
}

export function SetupVoyageSection() {
  const route = useRoute();
  const { routes, loadingList, selectedId, detail, loadingDetail, waypoints, dirty } = route;

  const [name, setName] = useState("");
  const [createFailure, setCreateFailure] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [newLat, setNewLat] = useState("");
  const [newLon, setNewLon] = useState("");
  const [newSpeed, setNewSpeed] = useState("");
  const [addFailure, setAddFailure] = useState<string | null>(null);
  const [saveFailure, setSaveFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
  const validation = useMemo(() => validateRouteWaypoints(waypoints), [waypoints]);
  const anyOverride = waypoints.some((row) => waypointHasOverride(row));

  async function onCreate() {
    setCreateFailure(null);
    setBusy(true);
    const outcome = await route.create({ ...NEW_ROUTE_DRAFT, name });
    setBusy(false);
    if (!outcome.value) {
      setCreateFailure(outcome.failure ?? "the route could not be created");
      return;
    }
    setName("");
  }


  function onAddWaypoint() {
    setAddFailure(null);
    const lat = Number.parseFloat(newLat);
    const lon = Number.parseFloat(newLon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      setAddFailure("a waypoint needs a numeric latitude and longitude");
      return;
    }
    const speedText = newSpeed.trim();
    const speed = speedText === "" ? null : Number.parseFloat(speedText);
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

  async function onSave() {
    setSaveFailure(null);
    setBusy(true);
    const outcome = await route.save();
    setBusy(false);
    if (!outcome.value) setSaveFailure(outcome.failure ?? "the waypoints could not be saved");
  }

  return (
    <div className="ui-stack">
      {route.error ? (
        <Toast variant="danger" title="Route problem" onDismiss={route.dismissError}>
          {route.error}
        </Toast>
      ) : null}

      <Card variant="surface" padding="md">
        <CardHeader title="Routes" />
        <CardBody>
          <div className="ui-stack ui-stack--tight">
            {loadingList ? (
              <Spinner label="Reading the route list" />
            ) : routes.length === 0 ? (
              <p className="ui-hint">No routes saved yet — create one below.</p>
            ) : (
              routes.map((summary) => (
                <div key={summary.id} className="ui-cluster">
                  <Button
                    variant={selectedId === summary.id ? "secondary" : "ghost"}
                    size="sm"
                    aria-current={selectedId === summary.id ? "page" : undefined}
                    onClick={() => void route.select(summary.id)}
                  >
                    {summary.name}
                  </Button>
                  {summary.is_template ? <Badge variant="info">template</Badge> : null}
                  <span className="ui-hint">
                    {summary.waypoint_count} waypoint
                    {summary.waypoint_count === 1 ? "" : "s"} ·{" "}
                    {formatEpochSecs(summary.updated_epoch_secs)}
                  </span>
                </div>
              ))
            )}
          </div>
        </CardBody>
      </Card>

      <Card variant="sunken" padding="md">
        <CardHeader title="New route" />
        <CardBody>
          <div className="ui-stack ui-stack--tight">
            <Input label="Name" value={name} onChange={(event) => setName(event.target.value)} />
            {createFailure ? <p className="ui-hint ui-text--danger">{createFailure}</p> : null}
            <div className="ui-cluster">
              <Button
                variant="primary"
                size="sm"
                aria-disabled={busy || name.trim() === "" ? "true" : undefined}
                title={name.trim() === "" ? "A route needs a name" : undefined}
                onClick={() => {
                  if (!busy && name.trim() !== "") void onCreate();
                }}
              >
                Create route
              </Button>
            </div>
          </div>
        </CardBody>
      </Card>

      {selectedId !== null ? (
        <Card variant="surface" padding="md">
          <CardHeader title={detail ? detail.route.name : "Selected route"} />
          <CardBody>
            {loadingDetail ? (
              <Spinner label="Reading the route" />
            ) : detail ? (
              <div className="ui-stack ui-stack--tight">
                <div className="ui-defrow">
                  <span className="ui-defrow__label">Calculation</span>
                  <span className="ui-defrow__value">{detail.route.default_calc_method}</span>
                </div>
                <div className="ui-defrow">
                  <span className="ui-defrow__label">Planned speed</span>
                  <span className="ui-defrow__value">
                    {detail.route.planned_speed_kn === null
                      ? "—"
                      : `${detail.route.planned_speed_kn} kn`}
                  </span>
                </div>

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
                        {formatRouteElapsed(plan?.totalHours ?? null)} · ETA{" "}
                        {plan?.etaEpochSecs ? formatEpochSecs(plan.etaEpochSecs) : "—"}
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
                      if (dirty && validation.length === 0 && !busy) void onSave();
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
                  <Button variant="ghost" size="sm" onClick={() => void route.remove(detail.route.id)}>
                    Delete route
                  </Button>
                </div>
              </div>
            ) : (
              <p className="ui-hint">This route could not be read.</p>
            )}
          </CardBody>
        </Card>
      ) : (
        <p className="ui-hint">Select a route above, or create one, to plan its waypoints.</p>
      )}
    </div>
  );
}

export default SetupVoyageSection;


