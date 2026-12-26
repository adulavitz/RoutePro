/**
 * chartContextMenu — the RoutePro adapter's pure half: the menu payload types and the text
 * builders the context-menu commands copy.  Pure (no React, no DOM beyond the formatters), so the
 * builders are unit-tested through `npm run check:menu`.
 */
import type { ChartInspectResult, ChartInspectRow } from "./chartInspect.ts";
import { formatLatitude, formatLongitude } from "./chartTelemetry.ts";

/** What a chart menu command needs from the view (closures owned by `ChartView`). */
export interface ChartMenuActions {
  zoomBy(steps: number): void;
  /** Level the camera: `bearing: 0, pitch: 0` (the `chart.reset-view` command). */
  resetView(): void;
  returnToChart(): void;
  openCatalog(): void;
  showProperties(result: ChartInspectResult, archiveId: string | null): void;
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