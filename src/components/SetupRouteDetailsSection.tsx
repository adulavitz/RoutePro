/**
 * SetupRouteDetailsSection.tsx — the `Routes & Voyages` drawer's **Route Details** tab (V013–V016).
 *
 * The active route's build surface: a **Route:** title card (the `☰` hamburger menu with
 * **Route Defaults…**, a compact Total Dist / Total Time / Waypoints stat block, and a
 * double-click that opens the route properties sheet) above one read-only `WaypointCard` per
 * waypoint.  Every waypoint edit happens in the Waypoint Properties sheet (double-click a card,
 * or the chart), and the card's `WPT NN` badge eases the chart onto that waypoint.  Every
 * waypoint write persists through `RouteProvider.commitWaypoint` / `commitWaypoints`, and a route
 * 2+ open voyages reference raises the shared-route prompt instead of writing silently.  Composes
 * the approved primitives only; all data access lives in `RouteProvider` / `src/routeApi.ts`
 * (Rules 1/2/11).
 */
import { useEffect, useMemo, useState } from "react";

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
import { RouteDefaultsModal } from "./RouteDefaultsModal";
import { RoutePropertiesModal } from "./RoutePropertiesModal";
import { WaypointCard } from "./WaypointCard";
import { Button, Card, CardBody, CardHeader, Input, Popover, Spinner, Toast } from "./ui";

/** The name a Reverse Route duplicate takes, trimmed to the field cap. */
function reversedRouteName(name: string): string {
  const suffix = " (reversed)";
  const room = ROUTE_MAX_FIELD_CHARS - suffix.length;
  return `${[...name].slice(0, Math.max(0, room)).join("").trimEnd()}${suffix}`;
}

export interface SetupRouteDetailsSectionProps {
  /** Eases the chart onto a fix — the waypoint card's `WPT NN` badge. */
  onFocusWaypoint?: (latitude: number, longitude: number) => void;
}

export function SetupRouteDetailsSection({ onFocusWaypoint }: SetupRouteDetailsSectionProps) {
  const route = useRoute();
  const { detail, loadingDetail, waypoints, dirty, activeRouteId } = route;

  const [newLat, setNewLat] = useState("");
  const [newLon, setNewLon] = useState("");
  const [addFailure, setAddFailure] = useState<string | null>(null);
  const [saveFailure, setSaveFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** The Route Defaults sheet (opened from the route title card's hamburger menu). */
  const [defaultsOpen, setDefaultsOpen] = useState(false);
  /** The route properties sheet (a double-click on the title card). */
  const [routePropsOpen, setRoutePropsOpen] = useState(false);
  /** The focused waypoint card index (a click on the card or its pan badge), or `null`. */
  const [focusedWaypoint, setFocusedWaypoint] = useState<number | null>(null);
  // A different route (or a deselection) has no focused waypoint; an index past the list is stale.
  useEffect(() => setFocusedWaypoint(null), [activeRouteId]);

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
  /** The focused card only while the index still names a waypoint in the draft. */
  const focusedIndex =
    focusedWaypoint !== null && focusedWaypoint < waypoints.length ? focusedWaypoint : null;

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
          <div
            className="route-title"
            onDoubleClick={(event) => {
              const target = event.target as HTMLElement;
              // The hamburger, its menu and every control keep their own clicks.
              if (target.closest("button") || target.closest('[role="dialog"]')) return;
              setRoutePropsOpen(true);
            }}
          >
            <Card variant="surface" padding="md">
              <CardHeader
                title={
                  <span className="route-title__heading">
                    <span className="route-title__label">Route:</span> {detail.route.name}
                  </span>
                }
                actions={
                  <Popover
                    title="Route menu"
                    align="end"
                    className="route-title__menu"
                    triggerLabel="Route menu"
                    triggerVariant="ghost"
                    trigger={
                      <span className="route-title__menu-glyph" aria-hidden="true">
                        ☰
                      </span>
                    }
                  >
                    <div className="ui-stack ui-stack--tight">
                      <Button
                        variant="ghost"
                        size="sm"
                        align="start"
                        block
                        title="View or edit the defaults a new route and a dropped waypoint use"
                        onClick={() => setDefaultsOpen(true)}
                      >
                        Route Defaults…
                      </Button>
                    </div>
                  </Popover>
                }
              />
              <CardBody>
                <div className="route-title__stats ui-mono">
                  <span className="route-title__stat">
                    <span className="route-title__stat-label">Total Dist:</span>{" "}
                    <span className="route-title__stat-value">
                      {formatRouteDistance(plan?.totalNm ?? null)}
                    </span>
                  </span>
                  <span className="route-title__stat">
                    <span className="route-title__stat-label">Total Time:</span>{" "}
                    <span className="route-title__stat-value">
                      {formatRouteElapsed(plan?.totalHours ?? null)}
                    </span>
                  </span>
                  <span className="route-title__stat">
                    <span className="route-title__stat-label">Waypoints:</span>{" "}
                    <span className="route-title__stat-value">{waypoints.length}</span>
                  </span>
                </div>
                {readiness && !readiness.ready ? (
                  <p className="ui-hint ui-text--danger">{readiness.reasons[0]}</p>
                ) : null}
              </CardBody>
            </Card>
          </div>

          <Card variant="surface" padding="md" className="route-frame">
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
                      focused={focusedIndex === index}
                      onFocus={() => {
                        setFocusedWaypoint(index);
                        onFocusWaypoint?.(waypoint.lat, waypoint.lon);
                      }}
                      onSelect={() => setFocusedWaypoint(index)}
                      onOpenProperties={() => {
                        setFocusedWaypoint(index);
                        route.openWaypointProperties(index);
                      }}
                    />
                  ))
                )}

                <div className="ui-cluster">
                  <Input
                    aria-label="New waypoint latitude"
                    title="Latitude — DDM (35-54.000'N, to 0.001′) or decimal degrees"
                    inputSize="sm"
                    mono
                    className="ui-fill"
                    value={newLat}
                    onChange={(event) => setNewLat(event.target.value)}
                  />
                  <Input
                    aria-label="New waypoint longitude"
                    title="Longitude — DDM (014-30.000'E, to 0.001′) or decimal degrees"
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

      <RouteDefaultsModal
        open={defaultsOpen}
        defaults={route.routeDefaults}
        onSave={route.setRouteDefaults}
        onClose={() => setDefaultsOpen(false)}
      />

      {/* A double-click on the title card opens the route properties sheet for the active route. */}
      <RoutePropertiesModal
        open={routePropsOpen}
        routeId={activeRouteId}
        onClose={() => setRoutePropsOpen(false)}
      />
    </div>
  );
}

export default SetupRouteDetailsSection;
