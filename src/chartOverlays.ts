/**
 * chartOverlays.ts — the **specialty overlay** adapter seam (BOEM lease blocks, USACE survey).
 *
 * An overlay is a *separate installed archive* drawn above the chart — not a chart layer and not a
 * catalog source: the chart keeps describing one active S-57 archive (`CHART_INSPECT_SOURCE`,
 * MVT/MLT tiers, the 2-tier underlay and the layer order are all untouched), and an overlay adds
 * its own MapLibre source plus a fill/outline pair in the `overlay-vectors` slot.
 *
 * Four rules:
 *
 *   • **One registry.**  `CHART_OVERLAY_ADAPTERS` is the only place an overlay is described:
 *     its id, the archive `kind` it claims, the style slot, the namespaced source id and layer
 *     prefix, the source-layer its tiles carry and the palette roles its two layers read.
 *   • **Namespaced, never the chart's ids.**  Every source id is `overlay-<id>` and every layer id
 *     is `overlay-<id>-…`, so an overlay can never collide with `chart`, `mlt-backdrop`,
 *     `backdrop`, `chart-coverage` or an `mlt-*` / `mlt-backdrop-*` layer.
 *   • **Installable kinds, no second installer.**  `boem-blocks` and `usace-survey` are in
 *     `KNOWN_KINDS` and `INSTALLABLE_KINDS` (`src-tauri/src/chart_manifest.rs`), so the ordinary
 *     catalog flow and the pipeline's **specialty drop zone** (`SpecialtyIngestPanel`) install an
 *     overlay archive — this seam deliberately ships **no second installer UI**.  An installed
 *     overlay resolves against the inventory to `visible` / `hidden`; an overlay archive is never
 *     the active chart archive (`is_overlay_kind` refuses it as the active chart, installing one
 *     never sets `is_active`, and the picked-file `Install chart archive file…` path refuses an
 *     archive whose own evidence names an overlay kind, by name, with zero writes).  A catalog
 *     entry carries the kind; a file picked outside a catalog that proves itself an overlay
 *     archive is refused rather than recorded as the default chart kind.
 *   • **Visibility is a preference, drawing is derived.**  `show_boem_blocks` /
 *     `show_usace_survey` persist the operator's choice; `resolveOverlays` turns inventory +
 *     visibility into `not-installed` | `hidden` | `visible`.  `installedOverlays` is the list the
 *     style and the plan carry — every installed overlay, with its `visible` flag — so hiding one
 *     is a `layout.visibility` switch on layers that stay in the style (`setLayoutProperty`),
 *     never a style rebuild; `activeOverlays` is the visible subset.
 *
 * Pure: no MapLibre import, no DOM, no I/O — asserted by `npm run check:view` and
 * `npm run check:display`.
 */
import type { ChartColorRole } from "./chartPalette";
import type { ChartStyleSlot } from "./chartStyle";
import type { ChartCoverage, ChartKind } from "./types";

/** The overlay ids — mirrors the `boem_blocks` / `usace_survey` adapters below. */
export const CHART_OVERLAY_IDS = ["boem_blocks", "usace_survey"] as const;

export type ChartOverlayId = (typeof CHART_OVERLAY_IDS)[number];

/** The style slot every overlay paints in: above the chart, never inside `chart-base`. */
export const CHART_OVERLAY_SLOT: ChartStyleSlot = "overlay-vectors";

/**
 * The overlay fill's opacity: translucent by design ("transparent inspectable overlay") so the
 * chart's soundings and contours stay readable beneath it; the outline carries the edge.
 */
export const OVERLAY_FILL_OPACITY = 0.18;
/** The outline's opacity at full strength (from `OVERLAY_RAMP_FULL_ZOOM` upward). */
export const OVERLAY_LINE_OPACITY = 0.9;
/**
 * The low-zoom end of the overlay's opacity ramp: at the adapter's draw floor the fill and the
 * outline are faint (`OVERLAY_LOW_ZOOM_FILL_OPACITY` / `OVERLAY_LOW_ZOOM_LINE_OPACITY`) so a wide
 * view stays legible, and they reach their full opacity by `OVERLAY_RAMP_FULL_ZOOM`.
 */
export const OVERLAY_LOW_ZOOM_FILL_OPACITY = 0.06;
export const OVERLAY_LOW_ZOOM_LINE_OPACITY = 0.25;
/** The zoom the overlay's opacity ramp reaches full strength at. */
export const OVERLAY_RAMP_FULL_ZOOM = 8;

/** One specialty overlay: what it is, which installed archive kind it claims, how it is drawn. */
export interface ChartOverlayAdapter {
  id: ChartOverlayId;
  /** Display name for the status row and the visibility toggle. */
  label: string;
  /** One sentence: what the overlay carries. */
  detail: string;
  /** The installed-archive kind it claims — part of `KNOWN_KINDS` in `src-tauri/src/chart_manifest.rs`. */
  kind: ChartKind;
  /** The style slot its layers paint in. */
  slot: ChartStyleSlot;
  /** The source-layer the overlay archive's features carry. */
  sourceLayer: string;
  /** MapLibre source id — `overlay-<id>`, never one of the chart's own source ids. */
  sourceId: string;
  /** Layer-id prefix — `overlay-<id>-`, never `mlt-*` / `mlt-backdrop-*`. */
  layerPrefix: string;
  /** The palette role the translucent fill reads (a scheme-calibrated `--chart-*` role). */
  fillRole: ChartColorRole;
  /** The palette role the outline (and the fill's edge) reads. */
  lineRole: ChartColorRole;
  /**
   * The overlay's draw floor — `minzoom` on its layers.  Below it the overlay is not drawn at all
   * (a wide view stays the chart's), and the opacity ramp starts here.
   */
  minZoom: number;
  /**
   * The feature property that carries the overlay's own label (e.g. `ac_label` on BOEM lease
   * blocks), or `null` when the archive has none — a `null` adapter draws no symbol layer.
   */
  labelField: string | null;
  /** The zoom the paired label layer appears at (`minzoom` on the symbol layer). */
  labelMinZoom: number;
  /** The palette role the label ink reads (the halo follows it, `chartPalette.haloFor`). */
  labelRole: ChartColorRole;
  /** Whether this build can install an archive of `kind` (`INSTALLABLE_KINDS` includes it). */
  installable: boolean;
}

/**
 * The adapter registry, in display order.  Both kinds are **installable** through the ordinary
 * catalog / archive-install flow (`INSTALLABLE_KINDS` in `src-tauri/src/chart_manifest.rs`), so
 * `installable: true` is the honest answer for both: an overlay resolves to `not-installed` only
 * until an archive of its kind is installed, and then draws in `overlay-vectors` while its
 * visibility switch is on.  No second installer UI exists — the flow that installs a chart
 * installs an overlay.
 */
export const CHART_OVERLAY_ADAPTERS: ReadonlyArray<ChartOverlayAdapter> = [
  {
    id: "boem_blocks",
    label: "BOEM lease blocks",
    detail:
      "BOEM oil-and-gas lease blocks as a transparent, inspectable vector overlay above the chart.",
    kind: "boem-blocks",
    slot: CHART_OVERLAY_SLOT,
    sourceLayer: "boem_blocks",
    sourceId: "overlay-boem_blocks",
    layerPrefix: "overlay-boem_blocks-",
    fillRole: "area",
    lineRole: "area",
    minZoom: 5,
    labelField: "ac_label",
    labelMinZoom: 10,
    labelRole: "text",
    installable: true,
  },
  {
    id: "usace_survey",
    label: "USACE survey sheets",
    detail:
      "USACE hydrographic survey sheet footprints as a transparent, inspectable vector overlay above the chart.",
    kind: "usace-survey",
    slot: CHART_OVERLAY_SLOT,
    sourceLayer: "usace_survey",
    sourceId: "overlay-usace_survey",
    layerPrefix: "overlay-usace_survey-",
    fillRole: "light",
    lineRole: "light",
    minZoom: 5,
    labelField: null,
    labelMinZoom: 10,
    labelRole: "text",
    installable: true,
  },
];

/** The adapter for one id — the registry is the single source, so this cannot disagree with it. */
export function overlayAdapter(id: ChartOverlayId): ChartOverlayAdapter {
  return CHART_OVERLAY_ADAPTERS.find((adapter) => adapter.id === id) ?? CHART_OVERLAY_ADAPTERS[0];
}

/** Every overlay source id — the inspection door admits exactly these beside the chart source. */
export const OVERLAY_INSPECT_SOURCES: ReadonlyArray<string> = CHART_OVERLAY_ADAPTERS.map(
  (adapter) => adapter.sourceId,
);

/** True when a MapLibre source id belongs to an overlay (never true for `chart` / `chart-coverage`). */
export function isOverlaySourceId(source: string | null | undefined): boolean {
  return OVERLAY_INSPECT_SOURCES.includes(source ?? "");
}

/**
 * True when an installed archive's `kind` is one of the overlay kinds: such an archive is drawn
 * above the chart and is never a candidate for the active chart (`chartDisplayPlan` filters it
 * out of the viewport pick, mirroring the Rust `is_overlay_kind` guard).
 */
/** Note: tests/gates only — every runtime guard keys off `ChartCoverage.role` (derived in Rust),
 *  never off a kind string; this stays as the kind-level twin the fixtures assert against. */
export function isOverlayArchiveKind(kind: string): boolean {
  return CHART_OVERLAY_ADAPTERS.some((adapter) => adapter.kind === kind);
}

/** The persisted visibility switches, as one map keyed by overlay id. */
export type OverlayVisibility = Record<ChartOverlayId, boolean>;

/** Both overlays shown by default — an installed overlay draws unless the operator hides it. */
export const DEFAULT_OVERLAY_VISIBILITY: OverlayVisibility = {
  boem_blocks: true,
  usace_survey: true,
};

/** The visibility map a persisted settings record describes (`show_boem_blocks` / `show_usace_survey`). */
export function overlayVisibilityFromSettings(settings: {
  show_boem_blocks?: boolean | null;
  show_usace_survey?: boolean | null;
}): OverlayVisibility {
  return {
    boem_blocks: settings.show_boem_blocks !== false,
    usace_survey: settings.show_usace_survey !== false,
  };
}

/** Deterministic id order (code-point compare — never `localeCompare`, which is locale-dependent). */
function compareIds(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** What one overlay is right now: not installed, installed but hidden, or drawn. */
export type ChartOverlayState = "not-installed" | "hidden" | "visible";

export interface ChartOverlayResolution {
  adapter: ChartOverlayAdapter;
  /** The installed archive of the adapter's kind (lowest `archive_id` when several match), or `null`. */
  archive: ChartCoverage | null;
  state: ChartOverlayState;
}

/**
 * Resolves every adapter against the installed inventory.  The archive of an adapter's kind is the
 * one whose `kind` matches; with several installed the lowest `archive_id` wins (deterministic —
 * the display picks one archive per overlay, never a stack).  An adapter with no archive is
 * `not-installed` **whatever** the visibility switch says: the switch is a preference, not an
 * installation.
 */
export function resolveOverlays(
  archives: ReadonlyArray<ChartCoverage>,
  visibility: OverlayVisibility = DEFAULT_OVERLAY_VISIBILITY,
): ChartOverlayResolution[] {
  return CHART_OVERLAY_ADAPTERS.map((adapter) => {
    // Only a specialty overlay row of the adapter's kind can be drawn: the role guard keeps a
    // navigation row that merely reuses a kind string out of the overlay seam, and the kind picks
    // which adapter owns it (`ChartCoverage.role` is derived from `kind` in Rust).
    const matches = archives
      .filter((row) => row.role === "overlay" && row.kind === adapter.kind)
      .sort((a, b) => compareIds(a.archive_id, b.archive_id));
    const archive = matches.length > 0 ? matches[0] : null;
    if (archive === null) return { adapter, archive: null, state: "not-installed" as const };
    const shown = visibility[adapter.id] !== false;
    return { adapter, archive, state: shown ? ("visible" as const) : ("hidden" as const) };
  });
}

/**
 * The callbacks the shell hands down: persist one overlay's visibility switch, and the operator's
 * click-to-inspect opt-in (`overlay_inspect` — off by default, so an overlay never shadows the
 * chart's own inspection).
 */
export interface ChartOverlayControls {
  visibility: OverlayVisibility;
  onVisibilityChange: (id: ChartOverlayId, next: boolean) => void;
  /** Persisted `overlay_inspect`: include installed overlays in click-to-inspect. */
  inspect: boolean;
  onInspectChange: (next: boolean) => void;
}

/** One overlay the map carries: its adapter, the installed archive behind it, and whether it is shown. */
export interface ChartOverlayLayer {
  adapter: ChartOverlayAdapter;
  archive: ChartCoverage;
  /**
   * The operator's visibility switch for this overlay.  It becomes `layout.visibility` on the
   * overlay's layers — the source and the layers stay in the style either way, so toggling is a
   * `setLayoutProperty`, never a `setStyle`.
   */
  visible: boolean;
}

/**
 * Every **installed** overlay — visible or not — in registry order: the list the style and the plan
 * always carry.  A hidden overlay keeps its source and its layers (with `layout.visibility: "none"`),
 * so installing is structural while showing/hiding is a layout switch; an adapter with no archive
 * of its kind is absent (nothing to draw).
 */
export function installedOverlays(
  resolutions: ReadonlyArray<ChartOverlayResolution>,
): ChartOverlayLayer[] {
  const installed: ChartOverlayLayer[] = [];
  for (const resolution of resolutions) {
    if (resolution.archive !== null) {
      installed.push({
        adapter: resolution.adapter,
        archive: resolution.archive,
        visible: resolution.state === "visible",
      });
    }
  }
  return installed;
}

/**
 * The overlays that are installed **and** visible, in registry order — the subset of
 * `installedOverlays` the operator actually sees.  Kept for copy and diagnostics; the style and
 * the plan take `installedOverlays`.
 */
export function activeOverlays(
  resolutions: ReadonlyArray<ChartOverlayResolution>,
): ChartOverlayLayer[] {
  return installedOverlays(resolutions).filter((overlay) => overlay.visible);
}
