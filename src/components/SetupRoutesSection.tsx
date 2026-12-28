/**
 * SetupRoutesSection.tsx — the `Routes & Voyages` drawer's **Routes** tab (V013–V016).
 *
 * The route list with a name filter and a template filter, a one-click **New route** (the name is
 * prefilled `Route_MMDDYY`, the new route becomes active and the Route-Build workflow arms), and a
 * **double-click** on a row that opens the Route properties sheet (Route Details edits the
 * waypoints; the defaults live in the sheet).  Duplicate copies the route as a working copy;
 * Delete is refused while a voyage references it (the refusal comes back from Rust through the
 * provider's error Toast).  Composes the approved primitives only; all data access lives in
 * `RouteProvider` / `src/routeApi.ts` (Rules 1/2/11).
 */
import { useMemo, useState } from "react";

import { formatEpochSecs } from "../format";
import { uniqueRouteName } from "../route";
import type { RouteDraft } from "../types";
import { useRoute } from "../routeProvider";
import { RoutePropertiesModal } from "./RoutePropertiesModal";
import { Button, Card, CardBody, CardHeader, Input, Modal, Spinner, Toast, Toggle, ToggleList } from "./ui";

/** The blank shape a new route is created from: sensible planning defaults, nothing invented. */
const NEW_ROUTE_DRAFT: RouteDraft = {
  name: "",
  default_calc_method: "mercator",
  default_wp_symbol: "wp_circle",
  planned_speed_kn: null,
  departure_tz: "",
  is_template: false,
  notes: "",
};

/** `Route_MMDDYY` — the local date a route is started on.  Impure by nature, so it lives here. */
function defaultRouteName(): string {
  const now = new Date();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  const yy = String(now.getFullYear() % 100).padStart(2, "0");
  return `Route_${mm}${dd}${yy}`;
}

export function SetupRoutesSection() {
  const route = useRoute();
  const [filter, setFilter] = useState("");
  const [hideTemplates, setHideTemplates] = useState(false);
  const [promptOpen, setPromptOpen] = useState(false);
  const [name, setName] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** The route whose properties sheet is open, or `null`. */
  const [editRouteId, setEditRouteId] = useState<number | null>(null);

  const shown = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return route.routes.filter((summary) => {
      if (hideTemplates && summary.is_template) return false;
      if (needle === "") return true;
      return summary.name.toLowerCase().includes(needle);
    });
  }, [route.routes, filter, hideTemplates]);

  function openNewRoutePrompt() {
    setFailure(null);
    // `Route_MMDDYY`, disambiguated against the names already in the list (` (2)`, ` (3)` …).
    setName(uniqueRouteName(defaultRouteName(), route.routes.map((summary) => summary.name)));
    setPromptOpen(true);
  }

  async function onCreate() {
    setFailure(null);
    if (name.trim() === "") return;
    setBusy(true);
    const outcome = await route.create({ ...NEW_ROUTE_DRAFT, name: name.trim() });
    setBusy(false);
    if (!outcome.value) {
      setFailure(outcome.failure ?? "the route could not be created");
      return;
    }
    setPromptOpen(false);
    setName("");
    // One click from "new" to building: the route is active and Route-Build mode is armed on it.
    route.startRouteBuild(outcome.value.id);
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
            <div className="ui-cluster">
              <Input
                aria-label="Filter routes by name"
                title="Filter routes by name"
                inputSize="sm"
                className="ui-fill"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
              />
              <Button variant="primary" size="sm" onClick={openNewRoutePrompt}>
                New route
              </Button>
            </div>
            <ToggleList label="Route filter">
              <Toggle
                title="Hide templates"
                state={hideTemplates ? "Working routes only" : "All routes"}
                checked={hideTemplates}
                onChange={setHideTemplates}
              />
            </ToggleList>
            {route.loadingList ? (
              <Spinner label="Reading the route list" />
            ) : shown.length === 0 ? (
              <p className="ui-hint">
                {route.routes.length === 0 ? "No routes saved yet." : "No route matches the filter."}
              </p>
            ) : (
              shown.map((summary) => {
                const active = route.activeRouteId === summary.id;
                return (
                  <div
                    key={summary.id}
                    className="ui-stack ui-stack--tight route-row"
                    onDoubleClick={(event) => {
                      const target = event.target as HTMLElement;
                      if (target.closest("button")) return;
                      route.requestSelect(summary.id);
                      setEditRouteId(summary.id);
                    }}
                  >
                    <div className="ui-cluster">
                      <Button
                        variant={active ? "secondary" : "ghost"}
                        size="sm"
                        aria-current={active ? "page" : undefined}
                        onClick={() => route.requestSelect(summary.id)}
                      >
                        {summary.name}
                      </Button>
                      {summary.is_template ? (
                        <span className="ui-label ui-fill">Template</span>
                      ) : (
                        <span className="ui-fill" />
                      )}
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
                    <p className="ui-hint">
                      {summary.waypoint_count} waypoint{summary.waypoint_count === 1 ? "" : "s"} ·
                      updated {formatEpochSecs(summary.updated_epoch_secs)} · double-click for
                      properties
                    </p>
                  </div>
                );
              })
            )}
          </div>
        </CardBody>
      </Card>


      <Modal
        open={promptOpen}
        title="New route"
        size="sm"
        onClose={() => {
          if (!busy) setPromptOpen(false);
        }}
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setPromptOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              aria-disabled={busy || name.trim() === "" ? "true" : undefined}
              title={
                name.trim() === ""
                  ? "A route needs a name"
                  : "Create the route and start building"
              }
              onClick={() => {
                if (!busy && name.trim() !== "") void onCreate();
              }}
            >
              Create &amp; build
            </Button>
          </>
        }
      >
        <div className="ui-stack ui-stack--tight">
          <Input
            label="Route name"
            inputSize="sm"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          {failure ? <p className="ui-hint ui-text--danger">{failure}</p> : null}
        </div>
      </Modal>

      <RoutePropertiesModal
        open={editRouteId !== null}
        routeId={editRouteId}
        onClose={() => setEditRouteId(null)}
      />
    </div>
  );
}

export default SetupRoutesSection;
