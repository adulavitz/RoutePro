/**
 * SetupRoutesSection.tsx — the `Routes & Voyages` drawer's **Routes** tab (V013).
 *
 * The route list: select a route (Route Details edits it), duplicate it as a working copy, delete
 * it (refused while a voyage still uses it — the refusal comes back from Rust through the
 * provider's error Toast) and create a new one.  Composes the approved primitives only; all data
 * access lives in `RouteProvider` / `src/routeApi.ts` (Rules 1/2/11).
 */
import { useState } from "react";

import { formatEpochSecs } from "../format";
import type { RouteDraft } from "../types";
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

export function SetupRoutesSection() {
  const route = useRoute();
  const [name, setName] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onCreate() {
    setFailure(null);
    setBusy(true);
    const outcome = await route.create({ ...NEW_ROUTE_DRAFT, name });
    setBusy(false);
    if (!outcome.value) {
      setFailure(outcome.failure ?? "the route could not be created");
      return;
    }
    setName("");
  }

  async function onDuplicate(id: number) {
    setFailure(null);
    setBusy(true);
    const outcome = await route.duplicate(id);
    setBusy(false);
    if (!outcome.value) setFailure(outcome.failure ?? "the route could not be duplicated");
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
            {route.loadingList ? (
              <Spinner label="Reading the route list" />
            ) : route.routes.length === 0 ? (
              <p className="ui-hint">No routes saved yet — create one below.</p>
            ) : (
              route.routes.map((summary) => (
                <div key={summary.id} className="ui-cluster">
                  <Button
                    variant={route.selectedId === summary.id ? "secondary" : "ghost"}
                    size="sm"
                    aria-current={route.selectedId === summary.id ? "page" : undefined}
                    onClick={() => void route.select(summary.id)}
                  >
                    {summary.name}
                  </Button>
                  {summary.is_template ? <Badge variant="info">template</Badge> : null}
                  <span className="ui-hint ui-fill">
                    {summary.waypoint_count} waypoint{summary.waypoint_count === 1 ? "" : "s"} ·{" "}
                    {formatEpochSecs(summary.updated_epoch_secs)}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-disabled={busy ? "true" : undefined}
                    title="Duplicate this route as a working copy"
                    onClick={() => {
                      if (!busy) void onDuplicate(summary.id);
                    }}
                  >
                    Duplicate
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void route.remove(summary.id)}
                  >
                    Delete
                  </Button>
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
            {failure ? <p className="ui-hint ui-text--danger">{failure}</p> : null}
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
    </div>
  );
}

export default SetupRoutesSection;
