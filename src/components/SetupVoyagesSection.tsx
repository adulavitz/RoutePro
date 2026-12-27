/**
 * SetupVoyagesSection.tsx — the `Routes & Voyages` drawer's **Voyages** tab (V013).
 *
 * The voyage list plus the route-first "New voyage" form: `routeVoyageGate` decides whether a
 * voyage may be started at all (no ready route → the reason names what to fix in Routes), the
 * picker offers the ready non-template routes, and creation posts a dossier draft whose
 * `route_id` is the chosen route (Rust stamps the route fingerprint).  Composes the approved
 * primitives only; all data access lives in `VoyageProvider` / `src/voyageApi.ts`.
 */
import { useMemo, useState } from "react";

import { formatEpochSecs } from "../format";
import { routeVoyageGate, routeReadiness } from "../route";
import type { VoyageDraft } from "../types";
import { useRoute } from "../routeProvider";
import { useVoyage } from "../voyageProvider";
import { Badge, Button, Card, CardBody, CardHeader, Input, Spinner, Toast } from "./ui";

export function SetupVoyagesSection() {
  const voyage = useVoyage();
  const route = useRoute();

  const [name, setName] = useState("");
  const [fromPort, setFromPort] = useState("");
  const [toPort, setToPort] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /**
   * The gate reads the SELECTED route's stored detail (that is the one the operator is editing);
   * a template route is never offered as a voyage source.  With no route selected the gate is
   * asked with an empty list, so its refusal names Routes.
   */
  const gate = useMemo(() => {
    if (!route.detail) return routeVoyageGate([]);
    if (route.detail.route.is_template) {
      return {
        allowed: false,
        reason: `"${route.detail.route.name}" is a template route — pick a working route`,
        readyRouteId: null,
      };
    }
    return routeVoyageGate([
      {
        id: route.detail.route.id,
        name: route.detail.route.name,
        readiness: routeReadiness(route.detail.route, route.waypoints),
      },
    ]);
  }, [route.detail, route.waypoints]);

  async function onCreate() {
    setFailure(null);
    if (!gate.allowed || gate.readyRouteId === null) {
      setFailure(gate.reason ?? "no route is ready");
      return;
    }
    setBusy(true);
    const draft: VoyageDraft = {
      route_id: gate.readyRouteId,
      name,
      departure_port: fromPort,
      destination_port: toPort,
      planned_etd_epoch_secs: 0,
      planned_eta_epoch_secs: 0,
      departure_tz: "",
      arrival_tz: "",
      fore_draft_m: null,
      aft_draft_m: null,
      mean_draft_m: null,
      lightest_draft_m: null,
      notes: "",
    };
    const outcome = await voyage.create(draft);
    setBusy(false);
    if (!outcome.value) {
      setFailure(outcome.failure ?? "the voyage could not be created");
      return;
    }
    setName("");
    setFromPort("");
    setToPort("");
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
            {voyage.loadingList ? (
              <Spinner label="Reading the voyage list" />
            ) : voyage.voyages.length === 0 ? (
              <p className="ui-hint">No voyages saved yet — create one from a ready route below.</p>
            ) : (
              voyage.voyages.map((summary) => (
                <div key={summary.id} className="ui-cluster">
                  <Button
                    variant={voyage.selectedId === summary.id ? "secondary" : "ghost"}
                    size="sm"
                    aria-current={voyage.selectedId === summary.id ? "page" : undefined}
                    onClick={() => void voyage.select(summary.id)}
                  >
                    {summary.name}
                  </Button>
                  <Badge variant={summary.status === "archived" ? "neutral" : "info"}>
                    {summary.status}
                  </Badge>
                  <span className="ui-hint ui-fill">
                    {summary.route_name || "—"} · {summary.departure_port || "—"} →{" "}
                    {summary.destination_port || "—"} ·{" "}
                    {formatEpochSecs(summary.updated_epoch_secs)}
                  </span>
                  <Button variant="ghost" size="sm" onClick={() => void voyage.remove(summary.id)}>
                    Delete
                  </Button>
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
            <p className="ui-hint">
              {gate.allowed
                ? `Route: ${route.detail?.route.name ?? ""}`
                : (gate.reason ?? "no route is ready")}
            </p>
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
            {failure ? <p className="ui-hint ui-text--danger">{failure}</p> : null}
            <div className="ui-cluster">
              <Button
                variant="primary"
                size="sm"
                aria-disabled={busy || !gate.allowed || name.trim() === "" ? "true" : undefined}
                title={
                  !gate.allowed
                    ? (gate.reason ?? "no route is ready")
                    : name.trim() === ""
                      ? "A voyage needs a name"
                      : undefined
                }
                onClick={() => {
                  if (!busy && gate.allowed && name.trim() !== "") void onCreate();
                }}
              >
                Create voyage
              </Button>
            </div>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}

export default SetupVoyagesSection;

