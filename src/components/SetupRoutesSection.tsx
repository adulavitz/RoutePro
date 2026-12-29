/**
 * SetupRoutesSection.tsx — the `Routes & Voyages` drawer's **Routes** tab (V013–V016).
 *
 * A compact route list, not a cramped toolbar: the card header carries the **Create New Route**
 * action on the right (the name is prefilled `Route_MMDDYY`, the new route becomes active and the
 * Route-Build workflow arms), a full-width **Hide templates** row sits below it, then the
 * **Date filter** and **Sort** dropdowns, then one `RouteCard` per route (name / facts / the
 * Properties · Edit · Duplicate · Delete link row).  Clicking a card selects the route, a
 * double-click opens the Route properties sheet, and **Edit** selects the route, arms
 * Route-Builder on it and switches the drawer to **Route Details** to add / drag / edit waypoints.
 * Delete is refused while a voyage references the route (the refusal comes back from Rust through
 * the provider's error Toast).  Composes the approved primitives only; all data access lives in
 * `RouteProvider` / `src/routeApi.ts` (Rules 1/2/11).
 */
import { useMemo, useState } from "react";

import {
  ROUTE_SORTS,
  parseRouteBuildDefaults,
  routeBuildDefaultsText,
  routeDateFilterOptions,
  routeMatchesDateFilter,
  sortRouteSummaries,
  uniqueRouteName,
  type RouteDateFilter,
  type RouteBuildDefaultsText,
  type RouteSort,
} from "../route";
import type { RouteDraft, RouteSummary } from "../types";
import { useRoute } from "../routeProvider";
import { RouteCard } from "./RouteCard";
import { RouteDefaultsFields } from "./RouteDefaultsFields";
import { RoutePropertiesModal } from "./RoutePropertiesModal";
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  Combobox,
  Input,
  Modal,
  RadioGroup,
  Spinner,
  Toast,
  Toggle,
  ToggleList,
} from "./ui";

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

/** The New-route dialog's two starting points — a segmented switch, never a vague toggle. */
const NEW_ROUTE_START_OPTIONS: ReadonlyArray<{
  value: "blank" | "template";
  label: string;
}> = [
  { value: "blank", label: "Blank route" },
  { value: "template", label: "From template" },
];

/** `Route_MMDDYY` — the local date a route is started on.  Impure by nature, so it lives here. */
function defaultRouteName(): string {
  const now = new Date();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  const yy = String(now.getFullYear() % 100).padStart(2, "0");
  return `Route_${mm}${dd}${yy}`;
}

export interface SetupRoutesSectionProps {
  /** Switches the drawer to the Route Details tab — what the card's **Edit** action builds on. */
  onOpenRouteDetails?: () => void;
}

export function SetupRoutesSection({ onOpenRouteDetails }: SetupRoutesSectionProps) {
  const route = useRoute();
  const [hideTemplates, setHideTemplates] = useState(false);
  const [dateFilter, setDateFilter] = useState<RouteDateFilter>("all");
  const [dateFilterText, setDateFilterText] = useState("All");
  const [sort, setSort] = useState<RouteSort>("date-newest");
  const [sortText, setSortText] = useState("Date (newest)");
  const [promptOpen, setPromptOpen] = useState(false);
  const [name, setName] = useState("");
  /** The New-route dialog's starting point: `Blank route` or `From template` (a segmented switch). */
  const [startMode, setStartMode] = useState<"blank" | "template">("blank");
  /** In the Blank route view: save the brand-new route as a reusable template straight away. */
  const [saveAsTemplate, setSaveAsTemplate] = useState(false);
  const [templateId, setTemplateId] = useState<number | null>(null);
  /** The New-route dialog's route-defaults form, prefilled from the remembered defaults. */
  const [defaultsText, setDefaultsText] = useState<RouteBuildDefaultsText>(() =>
    routeBuildDefaultsText(route.routeDefaults),
  );
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** The route whose properties sheet is open, or `null`. */
  const [editRouteId, setEditRouteId] = useState<number | null>(null);

  // The year entries are derived from the routes' own last-edit years plus the current year.
  const currentYear = new Date().getFullYear();
  const dateFilterOptions = useMemo(
    () => routeDateFilterOptions(route.routes, currentYear),
    [route.routes, currentYear],
  );

  const shown = useMemo(() => {
    const nowEpochSecs = Math.floor(Date.now() / 1000);
    const filtered = route.routes.filter((summary) => {
      if (hideTemplates && summary.is_template) return false;
      return routeMatchesDateFilter(summary.updated_epoch_secs, dateFilter, nowEpochSecs);
    });
    return sortRouteSummaries(filtered, sort);
  }, [route.routes, hideTemplates, dateFilter, sort]);

  // The templates the New-route dialog can copy (never the filtered list — a template stays
  // available even while "Hide templates" is on).
  const templates = useMemo(
    () => route.routes.filter((summary) => summary.is_template),
    [route.routes],
  );
  const templateOptions = useMemo(
    () =>
      templates.map((summary) => ({
        value: String(summary.id),
        label: `${summary.name} — ${summary.waypoint_count} waypoint${summary.waypoint_count === 1 ? "" : "s"}`,
      })),
    [templates],
  );
  /** The New-route dialog's reasons the Create & build action is unavailable, in priority order. */
  const useTemplate = startMode === "template";
  const templateMissing = useTemplate && templates.length === 0;
  const templateUnpicked = useTemplate && !templateMissing && templateId === null;
  const nameMissing = name.trim() === "";

  /**
   * Edit — one click from the list to building: select the route (through the guard, so a dirty
   * draft still asks first), arm Route-Builder once the selection has landed, and open Route Details.
   */
  function onEdit(summary: RouteSummary) {
    route.requestSelect(summary.id, () => {
      route.startRouteBuild(summary.id);
    });
    onOpenRouteDetails?.();
  }

  function openNewRoutePrompt() {
    setFailure(null);
    // `Route_MMDDYY`, disambiguated against the names already in the list (` (2)`, ` (3)` …).
    setName(uniqueRouteName(defaultRouteName(), route.routes.map((summary) => summary.name)));
    setStartMode("blank");
    setSaveAsTemplate(false);
    setTemplateId(null);
    setDefaultsText(routeBuildDefaultsText(route.routeDefaults));
    setPromptOpen(true);
  }

  async function onCreate() {
    setFailure(null);
    if (nameMissing || templateMissing || templateUnpicked) return;
    const parsed = parseRouteBuildDefaults(defaultsText);
    if (!parsed.value) {
      setFailure(parsed.failure);
      return;
    }
    setBusy(true);
    // The accepted defaults are remembered: the next New route prefills them and every waypoint
    // dropped / inserted in Route-Build mode inherits them.
    route.setRouteDefaults(parsed.value);
    const outcome =
      useTemplate && templateId !== null
        ? await route.createFromTemplate(templateId, name.trim())
        : await route.create({
            ...NEW_ROUTE_DRAFT,
            name: name.trim(),
            planned_speed_kn: parsed.value.speedKn,
            default_wp_symbol: parsed.value.wpSymbol,
            is_template: saveAsTemplate,
          });
    setBusy(false);
    if (!outcome.value) {
      setFailure(outcome.failure ?? "the route could not be created");
      return;
    }
    setPromptOpen(false);
    setName("");
    // One click from "new" to building: the route is active, Route-Build mode is armed on it, and
    // the drawer switches to Route Details so the waypoints can be added straight away.
    route.startRouteBuild(outcome.value.id);
    onOpenRouteDetails?.();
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

      <Card variant="surface" padding="md" className="route-frame">
        <CardHeader
          title="Routes"
          actions={
            <Button variant="primary" size="sm" onClick={openNewRoutePrompt}>
              Create New Route
            </Button>
          }
        />
        <CardBody>
          <div className="ui-stack ui-stack--tight">
            <ToggleList label="Route filters">
              <Toggle
                title="Hide templates"
                state={hideTemplates ? "Working routes only" : "All routes"}
                checked={hideTemplates}
                onChange={setHideTemplates}
              />
            </ToggleList>

            <div className="route-toolbar">
              <Combobox
                label="Date filter"
                value={dateFilterText}
                onValueChange={setDateFilterText}
                selectedValue={dateFilter}
                options={dateFilterOptions}
                onSelect={(value) => setDateFilter(value as RouteDateFilter)}
                emptyMessage="No such date filter — pick one of the listed ranges."
              />
              <Combobox
                label="Sort"
                value={sortText}
                onValueChange={setSortText}
                selectedValue={sort}
                options={ROUTE_SORTS}
                onSelect={(value) => setSort(value as RouteSort)}
                emptyMessage="No such order — pick one of the listed sorts."
              />
            </div>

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
                  <RouteCard
                    key={summary.id}
                    summary={summary}
                    active={active}
                    busy={busy}
                    onSelect={() => {
                      // The active route is already the selection: a second click (the first of a
                      // double-click) re-reads nothing, so the double-click stays a sheet open.
                      if (!active) route.requestSelect(summary.id);
                    }}
                    onOpenProperties={() => setEditRouteId(summary.id)}
                    onEdit={() => onEdit(summary)}
                    onDuplicate={() => {
                      void onDuplicate(summary.id);
                    }}
                    onDelete={() => {
                      void route.remove(summary.id);
                    }}
                  />
                );
              })
            )}
          </div>
        </CardBody>
      </Card>

      <Modal
        open={promptOpen}
        title="New route"
        size="md"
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
              aria-disabled={
                busy || nameMissing || templateMissing || templateUnpicked ? "true" : undefined
              }
              title={
                nameMissing
                  ? "A route needs a name"
                  : templateMissing
                    ? "No route templates saved yet."
                    : templateUnpicked
                      ? "Pick a template to copy"
                      : useTemplate
                        ? "Create a working route from the template and start building"
                        : "Create the route and start building"
              }
              onClick={() => {
                if (!busy && !nameMissing && !templateMissing && !templateUnpicked) void onCreate();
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
          <RadioGroup
            name="new-route-start"
            label="Starting point"
            caption="Starting point"
            variant="segment"
            value={startMode}
            options={NEW_ROUTE_START_OPTIONS}
            onChange={(value) => setStartMode(value as "blank" | "template")}
          />
          {useTemplate ? (
            templateMissing ? (
              <p className="ui-hint">
                No route templates saved yet. Mark a route as a template in its properties (Save as
                route template) to reuse it here.
              </p>
            ) : (
              <RadioGroup
                name="new-route-template"
                label="Template"
                caption="Template"
                value={templateId === null ? "" : String(templateId)}
                options={templateOptions}
                onChange={(value) => setTemplateId(Number(value))}
              />
            )
          ) : (
            <ToggleList label="Template">
              <Toggle
                title="Save as template"
                state={saveAsTemplate ? "Route template" : "Working route"}
                checked={saveAsTemplate}
                onChange={setSaveAsTemplate}
              />
            </ToggleList>
          )}
          <p className="ui-hint">
            Route defaults — the new route&apos;s speed and symbol, and what a waypoint dropped or
            inserted in Route-Builder mode inherits.
          </p>
          <RouteDefaultsFields value={defaultsText} onChange={setDefaultsText} />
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
