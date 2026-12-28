/**
 * SetupRouteDetailsSection.tsx — the `Routes & Voyages` drawer's **Route Details** tab (V013–V016).
 *
 * The active route's build surface: a summary header (total distance, total calculated time,
 * waypoint count) above one compact card per waypoint.  A card carries the editable name, the DDM
 * position and the leg speed beside the derived leg readout; the sequence is a fixed `WPT N` label
 * because order is the array position.  Double-clicking a card opens the Waypoint Properties sheet.
 *
 * The route's own defaults (name, method, symbol, speed, time zone, notes) live in the Route
 * properties sheet — opened by double-clicking a row in the Routes tab — so this tab is purely
 * geometry.  Every waypoint edit persists immediately through `RouteProvider.commitWaypoint` /
 * `commitWaypoints` (add, insert, delete, drag drop, card edit, Apply), and a route 2+ open
 * voyages reference raises the shared-route prompt instead of writing silently.  Composes the
 * approved primitives only; all data access lives in `RouteProvider` / `src/routeApi.ts`
 * (Rules 1/2/11).
 */
import { useMemo, useState } from "react";

import { parseLatitudeDdm, parseLongitudeDdm } from "../chartTelemetry";
import {
  ROUTE_MAX_FIELD_CHARS,
  formatRouteDistance,
  formatRouteElapsed,
  reverseRouteWaypoints,
  routeLegs,
  routeReadiness,
  validateRouteWaypoints,
} from "../route";
import { createRouteWithWaypoints } from "../routeApi";
import type { RouteDraft } from "../types";
import { useRoute } from "../routeProvider";
import { WaypointCard } from "./WaypointCard";
import { Button, Card, CardBody, CardHeader, Input, Spinner, Toast } from "./ui";

/** The name a Reverse Route duplicate takes, trimmed to the field cap. */
function reversedRouteName(name: string): string {
  const suffix = " (reversed)";
  const room = ROUTE_MAX_FIELD_CHARS - suffix.length;
  return `${[...name].slice(0, Math.max(0, room)).join("").trimEnd()}${suffix}`;
}

export function SetupRouteDetailsSection() {
  const route = useRoute();
  const { detail, loadingDetail, waypoints, dirty, activeRouteId } = route;

  const [newLat, setNewLat] = useState("");
  const [newLon, setNewLon] = useState("");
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
  const readiness = useMemo(
    () => (detail ? routeReadiness(detail.route, waypoints) : null),
    [detail, waypoints],
  );
  const validation = useMemo(() => validateRouteWaypoints(waypoints), [waypoints]);

  function onAddWaypoint() {
    setAddFailure(null);
    const lat = parseLatitudeDdm(newLat);
    const lon = parseLongitudeDdm(newLon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      setAddFailure("a waypoint needs a valid latitude and longitude (DDM or decimal degrees)");
      return;
    }
    route.addWaypoint(lat, lon);
    setNewLat("");
    setNewLon("");
  }

  /**
   * Save is the recovery path now: every waypoint edit already commits through the provider, so
   * this button only matters when a commit failed and left the draft dirty.  `route.save()` runs
   * the same shared-route check, so the prompt still appears for a shared route.
   */
  async function onSaveWaypoints() {
    setSaveFailure(null);
    setBusy(true);
    const outcome = await route.save();
    setBusy(false);
    if (!outcome.value) {
      setSaveFailure(outcome.failure ?? "the waypoints could not be saved");
    }
  }

  /**
   * Reverse Route — a DUPLICATE, never an in-place flip.  Built from the stored waypoints (the
   * draft must be clean — the button is disabled with a reason otherwise) so the new route is the
   * saved geometry, reversed, and then selected.
   */
  async function onReverse() {
    if (!detail || dirty || busy) return;
    setSaveFailure(null);
    setBusy(true);
    const reversed = reverseRouteWaypoints(detail.waypoints);
    const header: RouteDraft = {
      name: reversedRouteName(detail.route.name),
      default_calc_method: detail.route.default_calc_method,
      default_wp_symbol: detail.route.default_wp_symbol,
      planned_speed_kn: detail.route.planned_speed_kn,
      departure_tz: detail.route.departure_tz,
      is_template: false,
      notes: detail.route.notes,
    };
    const outcome = await createRouteWithWaypoints(header, reversed);
    setBusy(false);
    if (!outcome.value) {
      setSaveFailure(outcome.failure ?? "the route could not be reversed");
      return;
    }
    await route.refresh();
    await route.select(outcome.value.id);
  }

  if (activeRouteId === null) {
    return <p className="ui-hint">Select a route in Routes, or create one, to edit its waypoints.</p>;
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
      ) : detail ? (
        <>
          <Card variant="surface" padding="md">
            <CardHeader title={detail.route.name} />
            <CardBody>
              <div className="prop-sheet__strip ui-mono">
                <span className="prop-sheet__cell">
                  <span className="ui-hint">Total Dist</span>{" "}
                  {formatRouteDistance(plan?.totalNm ?? null)}
                </span>
                <span className="prop-sheet__cell">
                  <span className="ui-hint">Total Time</span>{" "}
                  {formatRouteElapsed(plan?.totalHours ?? null)}
                </span>
                <span className="prop-sheet__cell">
                  <span className="ui-hint">Waypoints</span> {waypoints.length}
                </span>
              </div>
              {readiness && !readiness.ready ? (
                <p className="ui-hint ui-text--danger">{readiness.reasons[0]}</p>
              ) : null}
            </CardBody>
          </Card>

          <Card variant="surface" padding="md">
            <CardHeader title="Waypoints" />
            <CardBody>
              <div className="ui-stack ui-stack--tight">
                {waypoints.length === 0 ? (
                  <p className="ui-hint">
                    No waypoints yet — add one below, or right-click the chart in Route-Builder mode.
                  </p>
                ) : (
                  waypoints.map((waypoint, index) => (
                    <WaypointCard
                      key={index}
                      index={index}
                      waypoint={waypoint}
                      leg={index > 0 ? (plan?.legs[index - 1] ?? null) : null}
                      onPatch={(patch) => {
                        void route.commitWaypoint(index, patch);
                      }}
                      onRemove={() => route.removeWaypoint(index)}
                      onOpenProperties={() => route.openWaypointProperties(index)}
                    />
                  ))
                )}

                <div className="ui-cluster">
                  <Input
                    aria-label="New waypoint latitude"
                    title="Latitude — DDM (35°54.0′N) or decimal degrees"
                    inputSize="sm"
                    mono
                    className="ui-fill"
                    value={newLat}
                    onChange={(event) => setNewLat(event.target.value)}
                  />
                  <Input
                    aria-label="New waypoint longitude"
                    title="Longitude — DDM (014°30.0′E) or decimal degrees"
                    inputSize="sm"
                    mono
                    className="ui-fill"
                    value={newLon}
                    onChange={(event) => setNewLon(event.target.value)}
                  />
                  <Button variant="secondary" size="sm" onClick={onAddWaypoint}>
                    Add waypoint
                  </Button>
                </div>
                <p className="ui-hint">
                  Double-click a card (or a waypoint on the chart) for its properties sheet.
                </p>
                {addFailure ? <p className="ui-hint ui-text--danger">{addFailure}</p> : null}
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
                          ? "Save the waypoint edits"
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
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-disabled={dirty || busy || waypoints.length < 2 ? "true" : undefined}
                    title={
                      dirty
                        ? "Save or discard your waypoint changes first"
                        : waypoints.length < 2
                          ? "A route needs at least two waypoints to reverse"
                          : "Create a reversed copy of this route (never an in-place flip)"
                    }
                    onClick={() => {
                      if (!dirty && !busy && waypoints.length >= 2) void onReverse();
                    }}
                  >
                    Reverse route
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
