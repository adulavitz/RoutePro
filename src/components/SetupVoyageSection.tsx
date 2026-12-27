/**
 * SetupVoyageSection.tsx — the `Voyage Planning` drawer module: the voyage list and the Route
 * Setup / Editor for the selected voyage's ordered waypoints.
 *
 * Everything here composes the approved primitives only (`Button`, `Input`, `Card`, `Badge`,
 * `Toast`, `Spinner`) and the `ui-*` layout classes; no data access lives in the view (Rules 1/2/
 * 11) — the `VoyageProvider` (mounted in `App.tsx`) owns the list, the selected detail and the
 * waypoint draft, and every write goes through the guarded door (`src/voyageApi.ts`).
 *
 * The derived leg figures (course, leg distance, cumulative distance, elapsed time, ETA) are the
 * pure `voyageLegs` maths from `src/voyage.ts`, computed with the voyage's own stored
 * `default_calc_method` and never stored (Rule 11).  A per-leg override reset is a pure helper
 * (`resetWaypointOverrides`) applied to the draft; Save submits the whole draft through
 * `voyage_waypoints_replace`, so `seq_order` stays the row order and the stored rows are read back.
 */
import { useMemo, useState } from "react";

import { formatEpochSecs } from "../format";
import type { VoyageDraft } from "../types";
import {
  formatVoyageCourse,
  formatVoyageDistance,
  formatVoyageElapsed,
  validateVoyageWaypoints,
  voyageLegs,
  waypointHasOverride,
} from "../voyage";
import { useVoyage } from "../voyageProvider";
import { Badge, Button, Card, CardBody, CardHeader, Input, Spinner, Toast } from "./ui";

/** The blank shape a new voyage is created from (V012 defaults; nothing is invented). */
const NEW_VOYAGE_DRAFT: VoyageDraft = {
  name: "",
  vessel_id: null,
  departure_port: "",
  destination_port: "",
  planned_etd_epoch_secs: 0,
  planned_speed_kn: null,
  status: "draft",
  notes: "",
  default_calc_method: "mercator",
  default_wp_symbol: "",
  departure_tz: "",
  arrival_tz: "",
  fore_draft_m: null,
  aft_draft_m: null,
  mean_draft_m: null,
  lightest_draft_m: null,
};

/** The leg into waypoint `index` (legs[i] spans waypoint i → i+1), or `null` for the first row. */
function legInto(plan: ReturnType<typeof voyageLegs> | null, index: number) {
  if (!plan || index === 0) return null;
  return plan.legs[index - 1] ?? null;
}

export function SetupVoyageSection() {
  const voyage = useVoyage();
  const { voyages, loadingList, selectedId, detail, loadingDetail, waypoints, dirty } = voyage;

  const [name, setName] = useState("");
  const [fromPort, setFromPort] = useState("");
  const [toPort, setToPort] = useState("");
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
        ? voyageLegs(
            detail.voyage,
            waypoints.map((row, index) => ({ ...row, seq_order: index })),
          )
        : null,
    [detail, waypoints],
  );
  const validation = useMemo(() => validateVoyageWaypoints(waypoints), [waypoints]);
  const anyOverride = waypoints.some((row) => waypointHasOverride(row));

  async function onCreate() {
    setCreateFailure(null);
    setBusy(true);
    const outcome = await voyage.create({ ...NEW_VOYAGE_DRAFT, name, departure_port: fromPort, destination_port: toPort });
    setBusy(false);
    if (!outcome.value) {
      setCreateFailure(outcome.failure ?? "the voyage could not be created");
      return;
    }
    setName("");
    setFromPort("");
    setToPort("");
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
    voyage.setWaypoints([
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
    const outcome = await voyage.save();
    setBusy(false);
    if (!outcome.value) setSaveFailure(outcome.failure ?? "the waypoints could not be saved");
  }

  return (
    <div className="ui-stack">
      {voyage.error ? (
        <Toast variant="danger" title="Voyage problem" onDismiss={voyage.dismissError}>
          {voyage.error}
        </Toast>
      ) : null}

      <Card variant="surface" padding="md">
        <CardHeader title="Voyages" />
        <CardBody>
          <div className="ui-stack ui-stack--tight">
            {loadingList ? (
              <Spinner label="Reading the voyage list" />
            ) : voyages.length === 0 ? (
              <p className="ui-hint">No voyages saved yet — create one below.</p>
            ) : (
              voyages.map((summary) => (
                <div key={summary.id} className="ui-cluster">
                  <Button
                    variant={selectedId === summary.id ? "secondary" : "ghost"}
                    size="sm"
                    aria-current={selectedId === summary.id ? "page" : undefined}
                    onClick={() => void voyage.select(summary.id)}
                  >
                    {summary.name}
                  </Button>
                  <Badge variant="neutral">{summary.status}</Badge>
                  <span className="ui-hint">
                    {summary.departure_port || "—"} → {summary.destination_port || "—"} ·{" "}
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
        <CardHeader title="New voyage" />
        <CardBody>
          <div className="ui-stack ui-stack--tight">
            <Input label="Name" value={name} onChange={(event) => setName(event.target.value)} />
            <Input
              label="Departure port"
              value={fromPort}
              onChange={(event) => setFromPort(event.target.value)}
            />
            <Input
              label="Destination port"
              value={toPort}
              onChange={(event) => setToPort(event.target.value)}
            />
            {createFailure ? <p className="ui-hint ui-text--danger">{createFailure}</p> : null}
            <div className="ui-cluster">
              <Button
                variant="primary"
                size="sm"
                aria-disabled={busy || name.trim() === "" ? "true" : undefined}
                title={name.trim() === "" ? "A voyage needs a name" : undefined}
                onClick={() => {
                  if (!busy && name.trim() !== "") void onCreate();
                }}
              >
                Create voyage
              </Button>
            </div>
          </div>
        </CardBody>
      </Card>

      {selectedId !== null ? (
        <Card variant="surface" padding="md">
          <CardHeader title={detail ? detail.voyage.name : "Selected voyage"} />
          <CardBody>
            {loadingDetail ? (
              <Spinner label="Reading the voyage" />
            ) : detail ? (
              <div className="ui-stack ui-stack--tight">
                <div className="ui-defrow">
                  <span className="ui-defrow__label">Route</span>
                  <span className="ui-defrow__value">
                    {detail.voyage.departure_port || "—"} → {detail.voyage.destination_port || "—"}
                  </span>
                </div>
                <div className="ui-defrow">
                  <span className="ui-defrow__label">Calculation</span>
                  <span className="ui-defrow__value">{detail.voyage.default_calc_method}</span>
                </div>
                <div className="ui-defrow">
                  <span className="ui-defrow__label">Planned speed</span>
                  <span className="ui-defrow__value">
                    {detail.voyage.planned_speed_kn === null
                      ? "—"
                      : `${detail.voyage.planned_speed_kn} kn`}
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
                              ? ` · ${formatVoyageCourse(leg.courseDeg)} · ${formatVoyageDistance(leg.distanceNm)} · ${formatVoyageElapsed(leg.elapsedHours)}`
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
                              if (overridden) voyage.resetOverrides([index]);
                            }}
                          >
                            Reset overrides
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              voyage.setWaypoints(waypoints.filter((_, row) => row !== index))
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
                        {formatVoyageDistance(plan?.totalNm ?? null)} ·{" "}
                        {formatVoyageElapsed(plan?.totalHours ?? null)} · ETA{" "}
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
                        if (anyOverride) voyage.resetOverrides("all");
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
                      if (dirty) voyage.discard();
                    }}
                  >
                    Discard
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => void voyage.remove(detail.voyage.id)}>
                    Delete voyage
                  </Button>
                </div>
              </div>
            ) : (
              <p className="ui-hint">This voyage could not be read.</p>
            )}
          </CardBody>
        </Card>
      ) : (
        <p className="ui-hint">Select a voyage above, or create one, to plan its waypoints.</p>
      )}
    </div>
  );
}

export default SetupVoyageSection;


