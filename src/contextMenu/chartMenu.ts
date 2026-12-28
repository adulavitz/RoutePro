/**
 * RoutePro context-menu tables — the declarative menu definitions the generic core renders.
 *
 * Every command is a row in a table: id, label, group key, priority and the `when` / `disabled` /
 * `execute` predicates that read `ctx.data` (the RoutePro payload).  The core evaluates them; no
 * app-specific conditional lives in the renderer.
 *
 * Groups: `edit` (the provider's baseline Edit table) → `chart.view` (200) → `route` (250 — the
 * Route-Build commands) → `chart.clipboard` (300) → `tools` (350 — the one-level Measurement
 * submenu, the first real submenu consumer) → `inspect` (900, reserved — the `Properties` command).
 */
import {
  propertiesItem,
  type ContextMenuContext,
  type ContextMenuItem,
  type ContextMenuTable,
} from "../components/ui";
import { copyFeatureText, copyPositionText, type ChartMenuData, type RouteProMenuData } from "../chartContextMenu";
import { VRM_EBL_MAX_COUNT_MAX } from "../vrmEbl";
import { describeThrowable, logError, logWarn } from "../logging";

function chartDataOf(ctx: ContextMenuContext<RouteProMenuData>): ChartMenuData | null {
  return ctx.data.kind === "chart" ? ctx.data : null;
}

function isChart(ctx: ContextMenuContext<RouteProMenuData>): boolean {
  return ctx.data.kind === "chart";
}

/** Writes the clipboard; a refusal is recorded (Rule 8) and surfaced honestly, never swallowed. */
async function copyText(text: string, notify: (reason: string) => void): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch (err) {
    const reason = `The clipboard refused the copy (${describeThrowable(err)}).`;
    logWarn(`[context-menu] ${reason}`);
    try {
      notify(reason);
    } catch (notifyErr) {
      logError(
        `[context-menu] the copy-failure notice could not be shown: ${describeThrowable(notifyErr)}`,
      );
    }
  }
}

const CHART_VIEW_ITEMS: ReadonlyArray<ContextMenuItem<RouteProMenuData>> = [
  {
    id: "chart.zoom-in",
    group: "chart.view",
    priority: 10,
    label: "Zoom in",
    execute: (ctx) => chartDataOf(ctx)?.actions.zoomBy(1),
  },
  {
    id: "chart.zoom-out",
    group: "chart.view",
    priority: 20,
    label: "Zoom out",
    execute: (ctx) => chartDataOf(ctx)?.actions.zoomBy(-1),
  },
  {
    id: "chart.return-to-chart",
    group: "chart.view",
    priority: 30,
    label: "Return to active chart",
    disabled: (ctx) => chartDataOf(ctx)?.hasActiveChart !== true,
    disabledReason: () => "No active chart archive",
    execute: (ctx) => chartDataOf(ctx)?.actions.returnToChart(),
  },
  {
    // Offered only when the camera is actually rotated or tilted — a level chart hides the row.
    id: "chart.reset-view",
    group: "chart.view",
    priority: 35,
    label: "Reset rotation & pitch",
    when: (ctx) => {
      const data = chartDataOf(ctx);
      return data !== null && (Math.abs(data.bearing) > 0.5 || Math.abs(data.pitch) > 0.5);
    },
    execute: (ctx) => chartDataOf(ctx)?.actions.resetView(),
  },
  {
    id: "chart.open-catalog",
    group: "chart.view",
    priority: 40,
    label: "Chart catalog…",
    execute: (ctx) => chartDataOf(ctx)?.actions.openCatalog(),
  },
];

const CHART_CLIPBOARD_ITEMS: ReadonlyArray<ContextMenuItem<RouteProMenuData>> = [
  {
    id: "chart.copy-position",
    group: "chart.clipboard",
    priority: 10,
    label: "Copy position",
    when: (ctx) => {
      const data = chartDataOf(ctx);
      return data !== null && Number.isFinite(data.latitude) && Number.isFinite(data.longitude);
    },
    execute: (ctx) => {
      const data = chartDataOf(ctx);
      if (!data) return;
      void copyText(copyPositionText(data.latitude, data.longitude), data.actions.notify).catch(
        (err: unknown) => {
          logError(`[context-menu] copy position failed: ${describeThrowable(err)}`);
        },
      );
    },
  },
  {
    id: "chart.copy-feature",
    group: "chart.clipboard",
    priority: 20,
    label: "Copy feature summary",
    when: (ctx) => (chartDataOf(ctx)?.rows.length ?? 0) > 0,
    execute: (ctx) => {
      const data = chartDataOf(ctx);
      if (!data) return;
      void copyText(copyFeatureText(data.rows), data.actions.notify).catch((err: unknown) => {
        logError(`[context-menu] copy feature summary failed: ${describeThrowable(err)}`);
      });
    },
  },
];

/** One `Close VRM/EBL <n>` row per live instance (the cap bounds the static row count). */
const VRM_EBL_CLOSE_ITEMS: ReadonlyArray<ContextMenuItem<RouteProMenuData>> = Array.from(
  { length: VRM_EBL_MAX_COUNT_MAX },
  (_, index): ContextMenuItem<RouteProMenuData> => ({
    id: `tools.vrm-ebl.close-${index + 1}`,
    group: "tools",
    priority: 60 + index,
    label: (ctx) => {
      const instance = chartDataOf(ctx)?.vrmEbl.instances[index];
      return instance ? `Close VRM/EBL ${instance.ordinal}` : "Close VRM/EBL";
    },
    when: (ctx) => chartDataOf(ctx)?.vrmEbl.instances[index] !== undefined,
    execute: (ctx) => {
      const data = chartDataOf(ctx);
      const instance = data?.vrmEbl.instances[index];
      if (data && instance) data.actions.closeVrmEbl(instance.id);
    },
  }),
);

const CHART_TOOL_ITEMS: ReadonlyArray<ContextMenuItem<RouteProMenuData>> = [
  {
    // The one-level `Measurement` submenu: the first real consumer of the core's submenu support.
    id: "tools.measure",
    group: "tools",
    priority: 10,
    label: "Measurement",
    submenu: [
      {
        id: "tools.measure.range-bearing",
        group: "tools",
        priority: 10,
        label: "Range & Bearing Line",
        execute: (ctx) => chartDataOf(ctx)?.actions.startMeasure("range_bearing"),
      },
      {
        id: "tools.measure.polyline",
        group: "tools",
        priority: 20,
        label: "Polyline Measure",
        execute: (ctx) => chartDataOf(ctx)?.actions.startMeasure("polyline"),
      },
      {
        id: "tools.measure.finish",
        group: "tools",
        priority: 25,
        label: "Finish polyline",
        disabled: (ctx) => chartDataOf(ctx)?.measure.canFinish !== true,
        disabledReason: () => "No polyline with a leg to finish.",
        execute: (ctx) => chartDataOf(ctx)?.actions.finishMeasure(),
      },
      {
        id: "tools.measure.clear",
        group: "tools",
        priority: 30,
        label: "Clear measurement",
        disabled: (ctx) => {
          const measure = chartDataOf(ctx)?.measure;
          return !measure || (!measure.hasDraft && measure.completed.length === 0);
        },
        disabledReason: () => "No measurement to clear.",
        execute: (ctx) => chartDataOf(ctx)?.actions.clearMeasurements(),
      },
      {
        id: "tools.vrm-ebl",
        group: "tools",
        priority: 40,
        label: "Combined VRM/EBL",
        disabled: (ctx) => {
          const vrmEbl = chartDataOf(ctx)?.vrmEbl;
          return !vrmEbl || vrmEbl.atCap;
        },
        disabledReason: (ctx) => {
          const vrmEbl = chartDataOf(ctx)?.vrmEbl;
          return vrmEbl
            ? `VRM/EBL limit reached (${vrmEbl.maxCount}) — raise it in Settings.`
            : "No VRM/EBL state.";
        },
        execute: (ctx) => chartDataOf(ctx)?.actions.armVrmEbl(),
      },
      {
        id: "tools.vrm-ebl.clear",
        group: "tools",
        priority: 50,
        label: "Clear VRM/EBL",
        disabled: (ctx) => {
          const vrmEbl = chartDataOf(ctx)?.vrmEbl;
          return !vrmEbl || !vrmEbl.hasInstances;
        },
        disabledReason: () => "No VRM/EBL overlay to clear.",
        execute: (ctx) => chartDataOf(ctx)?.actions.clearVrmEbl(),
      },
      ...VRM_EBL_CLOSE_ITEMS,
    ],
  },
];

/** Route-Build commands: present only while the operator is building a route. */
const CHART_ROUTE_ITEMS: ReadonlyArray<ContextMenuItem<RouteProMenuData>> = [
  {
    id: "route.add-waypoint",
    group: "route",
    priority: 10,
    label: "Add Waypoint",
    execute: (ctx) => {
      const data = chartDataOf(ctx);
      if (data) data.actions.addWaypointAt(data.latitude, data.longitude);
    },
  },
  {
    id: "route.insert-waypoint",
    group: "route",
    priority: 20,
    label: "Insert Waypoint…",
    disabled: (ctx) => (chartDataOf(ctx)?.routeBuild.waypointCount ?? 0) === 0,
    disabledReason: () => "No waypoints to insert after.",
    execute: (ctx) => {
      const data = chartDataOf(ctx);
      if (data) data.actions.insertWaypointPrompt(data.latitude, data.longitude);
    },
  },
  {
    id: "route.delete-waypoint",
    group: "route",
    priority: 30,
    label: "Delete Waypoint",
    when: (ctx) => (chartDataOf(ctx)?.waypointSeqOrder ?? null) !== null,
    execute: (ctx) => {
      const data = chartDataOf(ctx);
      if (data && data.waypointSeqOrder !== null) data.actions.deleteWaypoint(data.waypointSeqOrder);
    },
  },
  {
    id: "route.exit-builder",
    group: "route",
    priority: 40,
    label: "Exit Route Builder",
    execute: (ctx) => chartDataOf(ctx)?.actions.exitRouteBuild(),
  },
];

/**
 * The reserved `Properties` command: visible (disabled with a reason) on the chart with nothing
 * eligible under the pointer.  Over a route waypoint it opens the Waypoint Properties modal
 * (`showWaypointProperties`); otherwise, when the chart hit returned rows, it opens the existing
 * `ChartFeatureInspector` at that point — the Properties surface for chart content today.
 */
const CHART_PROPERTIES = propertiesItem<RouteProMenuData>({
  eligible: (ctx) => {
    const data = chartDataOf(ctx);
    return (data?.rows.length ?? 0) > 0 || (data?.waypointSeqOrder ?? null) !== null;
  },
  when: isChart,
  disabledReason: "No feature under the pointer",
  run: (ctx) => {
    const data = chartDataOf(ctx);
    if (!data) return;
    if (data.waypointSeqOrder !== null) {
      data.actions.showWaypointProperties(data.waypointSeqOrder);
      return;
    }
    data.actions.showProperties(
      {
        rows: [...data.rows],
        dropped: data.dropped,
        point: { longitude: data.longitude, latitude: data.latitude },
        zoom: data.zoom,
      },
      data.archiveId,
    );
  },
});

export const ROUTE_PRO_CONTEXT_MENU_TABLE: ContextMenuTable<RouteProMenuData> = {
  id: "routepro-context-menu",
  groups: [
    { id: "chart.view", priority: 200, when: isChart },
    { id: "route", priority: 250, when: (ctx) => chartDataOf(ctx)?.routeBuild.active === true },
    { id: "chart.clipboard", priority: 300, when: isChart },
    { id: "tools", priority: 350, when: isChart },
  ],
  items: [
    ...CHART_VIEW_ITEMS,
    ...CHART_ROUTE_ITEMS,
    ...CHART_CLIPBOARD_ITEMS,
    ...CHART_TOOL_ITEMS,
    CHART_PROPERTIES,
  ],
};