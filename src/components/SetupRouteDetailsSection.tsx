/**
 * SetupRouteDetailsSection.tsx — the `Routes & Voyages` drawer's **Route Details** tab (V013–V016).
 *
 * The active route's build surface: a **Route:** title card (the `☰` hamburger menu, a compact
 * Total Dist / Total Time / Waypoints stat block, and a double-click that opens the route
 * properties sheet) above one read-only `WaypointCard` per waypoint.  Every waypoint edit happens
 * in the Waypoint Properties sheet (double-click a card, or the chart), and the card's `WPT NN`
 * badge eases the chart onto that waypoint.  Every waypoint write persists through
 * `RouteProvider.commitWaypoint` / `commitWaypoints`, and a route 2+ open voyages reference raises
 * the shared-route prompt instead of writing silently.  Composes the approved primitives only; all
 * data access lives in `RouteProvider` / `src/routeApi.ts` (Rules 1/2/11).
 *
 * **The `☰` route menu.**  Route Defaults… first, then the route's own actions — Edit Route (arms
 * Route-Build through the Routes tab's guard path), Route Properties…, Fit Route on Chart (the
 * `onFitRoute` bridge to `ChartView.fitRouteBounds`), Reverse Route, Duplicate / Save Copy, Create
 * Voyage from Route (the Voyages tab's own readiness gate), Print Route Report (the print preview
 * modal) and Export (.gpx, .kml, .csv) (the shared export dialog) — then a hairline and the
 * **Route Check** entry, which switches the drawer to the Check tab (`onOpenRouteCheck`).  No
 * reserved placeholder is left in the menu.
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
  routeVoyageGate,
  uniqueRouteName,
  validateRouteWaypoints,
  voyageGateForRoute,
} from "../route";
import { createRouteWithWaypoints } from "../routeApi";
import { blankVoyageDraft } from "../voyage";
import type { RouteDraft, VoyageDraft } from "../types";
import { useRoute } from "../routeProvider";
import { useVoyage } from "../voyageProvider";
import { RouteDefaultsModal } from "./RouteDefaultsModal";
import { RouteExportModal } from "./RouteExportModal";
import { RoutePropertiesModal } from "./RoutePropertiesModal";
import { RouteReportModal } from "./RouteReportModal";
import { SetupInfoPopover } from "./SetupInfoPopover";
import { WaypointCard } from "./WaypointCard";
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  Input,
  Popover,
  Spinner,
  Toast,
  Toggle,
  ToggleList,
} from "./ui";

/** The name a Reverse Route duplicate takes, trimmed to the field cap. */
function reversedRouteName(name: string): string {
  const suffix = " (reversed)";
  const room = ROUTE_MAX_FIELD_CHARS - suffix.length;
  return `${[...name].slice(0, Math.max(0, room)).join("").trimEnd()}${suffix}`;
}

/** The hamburger menu's item face — one prop set, so every entry reads the same in the panel. */
const MENU_ITEM = { variant: "ghost", size: "sm", align: "start", block: true } as const;

export interface SetupRouteDetailsSectionProps {
  /** Eases the chart onto a fix — the waypoint card's `WPT NN` badge. */
  onFocusWaypoint?: (latitude: number, longitude: number) => void;
  /** Fits the chart around the active route's waypoints — the menu's Fit Route on Chart. */
  onFitRoute?: () => void;
  /** Switches the drawer to the Voyages tab — where Create Voyage from Route lands. */
  onOpenVoyages?: () => void;
  /** Switches the drawer to the Check tab — the menu's Route Check entry. */
  onOpenRouteCheck?: () => void;
}

export function SetupRouteDetailsSection({
  onFocusWaypoint,
  onFitRoute,
  onOpenVoyages,
  onOpenRouteCheck,
}: SetupRouteDetailsSectionProps) {
  const route = useRoute();
  const voyage = useVoyage();
  const { detail, loadingDetail, waypoints, dirty, activeRouteId } = route;

  const [newLat, setNewLat] = useState("");
  const [newLon, setNewLon] = useState("");
  const [addFailure, setAddFailure] = useState<string | null>(null);
  const [saveFailure, setSaveFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** The Route Defaults sheet (opened from the route title card's hamburger menu). */
  const [defaultsOpen, setDefaultsOpen] = useState(false);
  /** The route properties sheet (the menu's Route Properties…, or a title-card double-click). */
  const [routePropsOpen, setRoutePropsOpen] = useState(false);
  /** The Route Report print preview (the menu's Print Route Report). */
  const [reportOpen, setReportOpen] = useState(false);
  /** The shared export dialog (the menu's Export (.gpx, .kml, .csv)). */
  const [exportOpen, setExportOpen] = useState(false);
  /** The hamburger menu — held here so choosing an entry dismisses the panel itself. */
  const [menuOpen, setMenuOpen] = useState(false);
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
  /** The voyage-creation gate for this route — the same answer the Voyages tab prints. */
  const voyageGate = useMemo(
    () => (detail ? voyageGateForRoute(detail.route, waypoints) : routeVoyageGate([])),
    [detail, waypoints],
  );
  /** The focused card only while the index still names a waypoint in the draft. */
  const focusedIndex =
    focusedWaypoint !== null && focusedWaypoint < waypoints.length ? focusedWaypoint : null;
  /** Why Reverse Route cannot run — the menu entry and the inline button print the same sentence. */
  const reverseTitle = dirty
    ? "Save or discard your waypoint changes first"
    : waypoints.length < 2
      ? "A route needs at least two waypoints to reverse"
      : "Create a reversed copy of this route (never an in-place flip)";
  const reverseBlocked = dirty || busy || waypoints.length < 2;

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

  /**
   * Edit Route — arms Route-Build on the active route the way the Routes tab's card Edit does:
   * the guarded `requestSelect` with `startRouteBuild` as its continuation, so a dirty draft still
   * asks before the workflow is armed.
   */
  function onEditRoute() {
    if (!detail) return;
    const id = detail.route.id;
    route.requestSelect(id, () => route.startRouteBuild(id));
  }

  /** Duplicate / Save Copy — the provider's Duplicate, the same write the Routes tab makes. */
  async function onDuplicate() {
    if (!detail || busy) return;
    setSaveFailure(null);
    setBusy(true);
    const outcome = await route.duplicate(detail.route.id);
    setBusy(false);
    if (!outcome.value) setSaveFailure(outcome.failure ?? "the route could not be duplicated");
  }

  /**
   * Create Voyage from Route — a draft voyage on the active route, behind the gate the Voyages tab
   * prints its refusals from (`voyageGateForRoute`: a template route is never a voyage source).
   * The voyage is named after the route, numbered when a voyage already wears that name.
   */
  async function onCreateVoyage() {
    if (!detail || busy || !voyageGate.allowed || voyageGate.readyRouteId === null) return;
    setSaveFailure(null);
    setBusy(true);
    const draft: VoyageDraft = blankVoyageDraft(
      voyageGate.readyRouteId,
      uniqueRouteName(
        detail.route.name,
        voyage.voyages.map((summary) => summary.name),
      ),
    );
    const outcome = await voyage.create(draft);
    setBusy(false);
    if (!outcome.value) {
      setSaveFailure(outcome.failure ?? "the voyage could not be created");
      return;
    }
    onOpenVoyages?.();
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
                    open={menuOpen}
                    onOpenChange={setMenuOpen}
                    trigger={
                      <span className="route-title__menu-glyph" aria-hidden="true">
                        ☰
                      </span>
                    }
                  >
                    <div className="ui-stack ui-stack--tight">
                      <Button
                        {...MENU_ITEM}
                        title="View or edit the defaults a new route and a dropped waypoint use"
                        onClick={() => {
                          setMenuOpen(false);
                          setDefaultsOpen(true);
                        }}
                      >
                        Route Defaults…
                      </Button>
                      <Button
                        {...MENU_ITEM}
                        aria-disabled={route.routeBuildMode ? "true" : undefined}
                        title={
                          route.routeBuildMode
                            ? "Route-Builder is already armed on this route"
                            : "Arm Route-Builder on this route — click the chart to add waypoints"
                        }
                        onClick={() => {
                          setMenuOpen(false);
                          if (!route.routeBuildMode) onEditRoute();
                        }}
                      >
                        Edit Route
                      </Button>
                      <Button
                        {...MENU_ITEM}
                        title="The name, defaults and template flag of this route"
                        onClick={() => {
                          setMenuOpen(false);
                          setRoutePropsOpen(true);
                        }}
                      >
                        Route Properties…
                      </Button>
                      <Button
                        {...MENU_ITEM}
                        aria-disabled={waypoints.length < 1 ? "true" : undefined}
                        title={
                          waypoints.length < 1
                            ? "This route has no waypoints to fit"
                            : "Zoom the chart to show every waypoint of this route"
                        }
                        onClick={() => {
                          setMenuOpen(false);
                          if (waypoints.length >= 1) onFitRoute?.();
                        }}
                      >
                        Fit Route on Chart
                      </Button>
                      <Button
                        {...MENU_ITEM}
                        aria-disabled={reverseBlocked ? "true" : undefined}
                        title={reverseTitle}
                        onClick={() => {
                          setMenuOpen(false);
                          if (!reverseBlocked) void onReverse();
                        }}
                      >
                        Reverse Route
                      </Button>
                      <Button
                        {...MENU_ITEM}
                        aria-disabled={busy ? "true" : undefined}
                        title={
                          busy ? "Still working" : "Save a copy of this route, waypoints and all"
                        }
                        onClick={() => {
                          setMenuOpen(false);
                          if (!busy) void onDuplicate();
                        }}
                      >
                        Duplicate / Save Copy
                      </Button>
                      <Button
                        {...MENU_ITEM}
                        aria-disabled={busy || !voyageGate.allowed ? "true" : undefined}
                        title={
                          busy
                            ? "Still working"
                            : voyageGate.allowed
                              ? "Create a voyage dossier on this route"
                              : (voyageGate.reason ?? "no route is ready")
                        }
                        onClick={() => {
                          setMenuOpen(false);
                          if (!busy && voyageGate.allowed) void onCreateVoyage();
                        }}
                      >
                        Create Voyage from Route
                      </Button>
                      <Button
                        {...MENU_ITEM}
                        title="Open the print preview — Summary (portrait) or Detailed (landscape)"
                        onClick={() => {
                          setMenuOpen(false);
                          setReportOpen(true);
                        }}
                      >
                        Print Route Report
                      </Button>
                      <Button
                        {...MENU_ITEM}
                        title="Export the route — CSV, GPX or KML"
                        onClick={() => {
                          setMenuOpen(false);
                          setExportOpen(true);
                        }}
                      >
                        Export (.gpx, .kml, .csv)
                      </Button>
                      <div className="setup-drawer__divider" role="separator" />
                      <Button
                        {...MENU_ITEM}
                        title="Check the route's legs, turns, corridors and speeds"
                        onClick={() => {
                          setMenuOpen(false);
                          onOpenRouteCheck?.();
                        }}
                      >
                        Route Check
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

                <ToggleList label="New waypoint values">
                  <Toggle
                    title="Copy previous values"
                    state={
                      route.copyPreviousValues
                        ? "Previous waypoint's speed, radius and XTD"
                        : "Route defaults"
                    }
                    info={
                      <SetupInfoPopover
                        title="Copy previous values"
                        detail="On: each waypoint added in Route-Builder mode copies the previous waypoint's leg speed, turn radius and both XTD limits — the first waypoint still takes the route defaults. Off: every new waypoint takes the route defaults (Route Defaults…)."
                      />
                    }
                    checked={route.copyPreviousValues}
                    onChange={route.setCopyPreviousValues}
                  />
                </ToggleList>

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
                    aria-disabled={reverseBlocked ? "true" : undefined}
                    title={reverseTitle}
                    onClick={() => {
                      if (!reverseBlocked) void onReverse();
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

      {/* The Route Report print preview: the sheet the Print button puts on paper. */}
      <RouteReportModal open={reportOpen} onClose={() => setReportOpen(false)} />

      {/* The shared export dialog: the spec a Rust export writer serialises, and the save dialog. */}
      <RouteExportModal open={exportOpen} onClose={() => setExportOpen(false)} />
    </div>
  );
}

export default SetupRouteDetailsSection;
