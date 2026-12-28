/**
 * chartContextMenu — the RoutePro adapter's pure half: the menu payload types and the text
 * builders the context-menu commands copy.  Pure (no React, no DOM beyond the formatters), so the
 * builders are unit-tested through `npm run check:menu`.
 */
import type { ChartInspectResult, ChartInspectRow } from "./chartInspect.ts";
import type { MeasureSummary, MeasureTool } from "./chartMeasure.ts";
import type { VrmEblMenuState } from "./vrmEbl.ts";
import { formatLatitude, formatLongitude } from "./chartTelemetry.ts";

/** What a chart menu command needs from the view (closures owned by `ChartView`). */
export interface ChartMenuActions {
  zoomBy(steps: number): void;
  /** Level the camera: `bearing: 0, pitch: 0` (the `chart.reset-view` command). */
  resetView(): void;
  returnToChart(): void;
  openCatalog(): void;
  showProperties(result: ChartInspectResult, archiveId: string | null): void;
  /** Opens the Waypoint Properties modal for the route waypoint under the pointer (seq order). */
  showWaypointProperties(seqOrder: number): void;
  /** Route-Build mode: appends a waypoint at the right-clicked fix. */
  addWaypointAt(latitude: number, longitude: number): void;
  /** Route-Build mode: opens the "Insert waypoint after:" editor for the right-clicked fix. */
  insertWaypointPrompt(latitude: number, longitude: number): void;
  /** Route-Build mode: removes one draft waypoint. */
  deleteWaypoint(seqOrder: number): void;
  /** Leaves Route-Build mode. */
  exitRouteBuild(): void;
  /** Arms a measurement tool (closes the inspector; click-to-inspect pauses until idle). */
  startMeasure(tool: MeasureTool): void;
  /** Finishes the active polyline draft (no-op unless it has at least one leg). */
  finishMeasure(): void;
  /** Empties the draft and every completed measurement and exits to idle. */
  clearMeasurements(): void;
  /** Arms Combined VRM/EBL placement (one click drops the anchor; refuses at the cap). */
  armVrmEbl(): void;
  /** Closes every VRM/EBL instance (overlays, panels and pills) and disarms placement. */
  clearVrmEbl(): void;
  /** Closes one VRM/EBL instance, leaving every other instance intact. */
  closeVrmEbl(id: string): void;
  /** Honest acknowledgement when a clipboard write is refused (a status message). */
  notify(reason: string): void;
}

/** The payload for a right-click on the chart surface (canvas or a charted feature). */
export interface ChartMenuData {
  readonly kind: "chart";
  readonly longitude: number;
  readonly latitude: number;
  readonly zoom: number;
  /** Camera rotation / tilt at open time — `chart.reset-view` is offered only when either is non-zero. */
  readonly bearing: number;
  readonly pitch: number;
  /** The active archive the hit was taken from — a stale `Properties` result is ignored later. */
  readonly archiveId: string | null;
  readonly rows: ReadonlyArray<ChartInspectRow>;
  readonly dropped: number;
  readonly hasActiveChart: boolean;
  /** The measurement tool state — drives the Tools submenu's Clear enablement. */
  readonly measure: MeasureSummary;
  /** The VRM/EBL tool state — drives Combined VRM/EBL and its Clear enablement. */
  readonly vrmEbl: VrmEblMenuState;
  /**
   * The route waypoint under the pointer (its `seqOrder` in the draft), read from the same
   * `matches` array as the chart rows — `null` when the pointer is not over a waypoint.
   */
  readonly waypointSeqOrder: number | null;
  /** The Route-Build workflow state — drives the build group's presence and enablement. */
  readonly routeBuild: {
    readonly active: boolean;
    readonly waypointCount: number;
  };
  readonly actions: ChartMenuActions;
}

/** The payload for a right-click over a static text selection (the baseline Copy-only case). */
export interface SelectionMenuData {
  readonly kind: "selection";
}

export type RouteProMenuData = ChartMenuData | SelectionMenuData;

/** One chart hit as the menu payload: the inspected rows plus the view's actions. */
export function chartMenuDataFromHit(input: {
  readonly longitude: number;
  readonly latitude: number;
  readonly zoom: number;
  readonly bearing: number;
  readonly pitch: number;
  readonly archiveId: string | null;
  readonly rows: ReadonlyArray<ChartInspectRow>;
  readonly dropped: number;
  readonly hasActiveChart: boolean;
  readonly measure: MeasureSummary;
  readonly vrmEbl: VrmEblMenuState;
  readonly waypointSeqOrder: number | null;
  readonly routeBuild: ChartMenuData["routeBuild"];
  readonly actions: ChartMenuActions;
}): ChartMenuData {
  return { ...input, kind: "chart" };
}

/** The position in the chart's own fixed-width readout format (`DD°MM.M′N DDD°MM.M′E`). */
export function copyPositionText(latitude: number, longitude: number): string {
  return `${formatLatitude(latitude)} ${formatLongitude(longitude)}`;
}

/** One plain-text block per inspected feature: its heading plus its `key: value` facts. */
export function copyFeatureText(rows: ReadonlyArray<ChartInspectRow>): string {
  return rows
    .map((row) => {
      const heading = row.class_name ? `${row.source_layer} · ${row.class_name}` : row.source_layer;
      const facts = row.properties.map((fact) => `  ${fact.key}: ${fact.value}`).join("\n");
      return facts === "" ? heading : `${heading}\n${facts}`;
    })
    .join("\n\n");
}