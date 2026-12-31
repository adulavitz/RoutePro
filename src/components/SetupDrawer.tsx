import {
  useEffect,
  useReducer,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";

import { withScheme, type ChartDisplay, type ColorScheme } from "../chartPalette";
import type { ChartPreset } from "../chartPreset";
import { ContextDrawer, type DrawerWidth } from "./ContextDrawer";
import { SetupChartFeaturesSection } from "./SetupChartFeaturesSection";
import { SetupChartsSection, type SetupChartArchive } from "./SetupChartsSection";
import { SetupDepthsSection } from "./SetupDepthsSection";
import { SetupDisplaySection } from "./SetupDisplaySection";
import { SetupInfoPopover } from "./SetupInfoPopover";
import { SetupRoutesSection } from "./SetupRoutesSection";
import { RouteSwitchGuard } from "./RouteSwitchGuard";
import { SetupRouteCheckSection } from "./SetupRouteCheckSection";
import { SetupRouteDetailsSection } from "./SetupRouteDetailsSection";
import { SetupVoyagesSection } from "./SetupVoyagesSection";
import { SetupTextSymbolsSection } from "./SetupTextSymbolsSection";
import {
  SetupTidesCurrentsSection,
  type SetupTidesCurrents,
} from "./SetupTidesCurrentsSection";
import { SetupUnitsSection, type SetupUnits } from "./SetupUnitsSection";
import { SetupVesselSection } from "./SetupVesselSection";
import {
  SetupWorkspaceSection,
  type SetupWorkspaceActions,
} from "./SetupWorkspaceSection";
import { nextTabIndex } from "./tabKeys";
import { Button } from "./ui";

/**
 * SetupDrawer.tsx — the chart's left floating setup drawer: a non-modal complementary surface
 * anchored to `.chart-view__map-frame` as a sibling of the MapLibre container.
 *
 * **Navigation model (three surfaces, no 4-border ECDIS chrome).**  Surface 1 is this drawer —
 * the persistent left rail plus its expandable panel:
 *
 *      rail (symbol)  →  module (320 px reading width)  →  Charts: one of four simulated tabs
 *
 * The rail carries the **top-level module tree** in order: `Charts` (default, first),
 * `Voyage Planning`, `Hydro & Met`, `Vessel & Resources` and `Help & Support`
 * (`SETUP_MODULES`).  A module that is not built yet opens an honest placeholder
 * (`SetupPlaceholderSection`) rather than a blank panel or an invented control.  `Charts` opens a
 * **simulated tab strip** (`CHARTS_TABS`) — `Display`, `Depths & Bathymetry`,
 * `Features & Symbols`, `Catalog & Overlays` — capped at 4–5 tabs by design: a further concern
 * joins an existing tab behind a hairline `setup-drawer__divider` before another tab is added.
 * The strip is a real `role="tablist"` with roving tabindex, `ArrowLeft` / `ArrowRight` / `Home` /
 * `End` navigation and an `aria-labelledby` panel.  Surface 2 (a dismissible floating/dockable
 * tool toolbar) and surface 3 (the right-click context menu for chart properties) are reserved:
 * no active chart tool or context menu exists in this build, and the chart-properties metadata
 * that used to sit inline in the drawer is an on-demand `ⓘ` disclosure until one does.
 *
 * **Wired content, no stubs where a control exists.**
 *
 *   • `Charts` → `Display` — `SetupDisplaySection`: the brightness slider with the `Alt+Shift+B`
 *     bailout, the S-52 display category (the segmented-button choice) and the map-chrome
 *     zoom-buttons switch.  The Day / Dusk / Night **theme selector preview buttons** sit above the
 *     tab panel — directly below the four-tab strip, behind a hairline and light padding (Rule 7
 *     §8) — so the scheme stays visible whichever Charts tab is open.
 *   • `Charts` → `Depths & Bathymetry` — `SetupDepthsSection`: the depth shading and the three
 *     contour thresholds.
 *   • `Charts` → `Features & Symbols` — `SetupTextSymbolsSection` (the four measured text groups,
 *     the boundary style and the point-symbol style) and `SetupChartFeaturesSection` (the safety
 *     fairway highlight, maritime boundaries, restricted areas, cautionary notes, seabed features,
 *     data-accuracy notes, the independent cable / pipeline switches, the Display Base utility
 *     override and the full-sector-line no-op), separated by a hairline divider.
 *   • `Charts` → `Catalog & Overlays` — `SetupChartsSection`: the archive actions first, then the
 *     active chart (its full record behind the row's `ⓘ` disclosure), the scale lock, the catalog /
 *     ENC preferences and the specialty-overlay rows.
 *   • `Hydro & Met` — `SetupTidesCurrentsSection`, an honest stub: no tide or current feed is
 *     wired, so its two switches persist and draw nothing.
 *   • `Vessel & Resources` — a two-view strip (`Vessel` | `Units`, the same tab pattern): `Vessel`
 *     is `SetupVesselSection`, the vessel record (SQLite V003 + V010) organised into three
 *     sub-pages — Identity & Compliance, Dimensions & Clearance, Propulsion & Hydrostatics — edited
 *     through `useVessel()` — the `VesselProvider` is mounted once at the application root
 *     (`src/App.tsx`), so the Route Report header can name the same vessel; `Units` is
 *     `SetupUnitsSection`, the
 *     single place units are set (the four active chart units first, then the eleven
 *     saved-for-future-readouts preferences).
 *   • `Help & Support` — `SetupWorkspaceSection`: Settings, Vessel settings, Support, About and the
 *     embedded Documentation window.
 *   • `Routes & Voyages` — four simulated tabs: `Routes` (`SetupRoutesSection` — the filtered
 *     route list, the one-click New route that arms Route-Build mode, and double-click to the
 *     Route properties sheet), `Route Details` (`SetupRouteDetailsSection` — the summary header
 *     and the waypoint cards with the derived course / distance / elapsed figures from
 *     `src/route.ts`), `Voyages` (`SetupVoyagesSection` — the dossier list, the stale scan, the
 *     route-first "New voyage" gate and double-click to the Voyage properties sheet) and `Check`
 *     (`SetupRouteCheckSection` — the Route Check: the Phase 4a geometry findings, the
 *     operator-driven Phase 4b chart scan with its stale notice, the persisted finding list with
 *     its acknowledgements and the two check criteria, recorded against the active route), with
 *     the route drawn by `voyageOverlay.ts`.
 *
 * **Three states.**  `closed` → `rail` (`icons` | `expanded`) → `module`.  A module remembers
 * `returnRailMode`, so the top chevron (or Escape) returns to whichever rail state opened it.
 * `Escape` steps back one level — `module` → `rail` → `closed` — and its listener exists only
 * while the drawer is open, claiming Escape alone: MapLibre's arrow / +/− pan-zoom keys are never
 * touched, and a closed drawer leaves the map's keyboard contract as it was.
 *
 * **Edge handle.**  The left-edge `<button>` is a pointer-captured target: a press below the 8 px
 * drag threshold is a plain click (toggle closed ↔ rail), a longer drag opens (right) or closes
 * (left), and the click the browser fires after a drag is suppressed so one gesture never toggles
 * twice.  Keyboard activation uses the same click path.  `aria-expanded` / `aria-controls` /
 * `aria-hidden` keep the non-modal contract; closing returns focus to the handle when focus was
 * inside the panel, opening a module focuses the panel's first control, and stepping back lands on
 * the rail entry the module came from.
 *
 * **Control ergonomics.**  A binary or two-choice option is a `Toggle` row whose `state` slot
 * prints the value in effect (`Depth shading (4 shades)`, `Boundary style (Symbolized)`,
 * `Point symbol style (Paper chart)`); a three-or-more-option choice inside the drawer is the
 * **segmented-button** `RadioGroup` (`variant="segment"` — equal-width tiles, no radio circles, the
 * orange selected state) and every explanation lives in the row's `ⓘ` `SetupInfoPopover`, never an
 * inline paragraph.  `ChartDisplay`, the S-52 preset (`ChartPreset`), the units, the tide stubs and
 * the archive state are handed down as props — every section reads or edits the preset, never the
 * map (Rules 1/2/11).
 */

/** The top-level navigation modules, in rail order (`Charts` is the default and the first entry). */
export type SetupModuleId =
  | "charts"
  | "routes-voyages"
  | "hydro-met"
  | "vessel-resources"
  | "help-support";

interface SetupModule {
  id: SetupModuleId;
  label: string;
  glyph: string;
  /** What the module owns in one sentence — the placeholder's own honest copy. */
  summary: string;
}

const SETUP_MODULES: ReadonlyArray<SetupModule> = [
  {
    id: "charts",
    label: "Charts",
    glyph: "▦",
    summary: "The chart, its S-52 display settings, its layers and the installed archive inventory.",
  },
  {
    id: "routes-voyages",
    label: "Routes & Voyages",
    glyph: "➤",
    summary:
      "Routes and voyages: reusable routes with their defaults and ordered waypoints, the voyage dossiers created from them, and the audit snapshot a closed voyage bakes.",
  },
  {
    id: "hydro-met",
    label: "Hydro & Met",
    glyph: "∿",
    summary: "Tide and current stations. No tide or current data source is configured yet.",
  },
  {
    id: "vessel-resources",
    label: "Vessel & Resources",
    glyph: "↔",
    summary:
      "The vessel record — identity and compliance, dimensions and clearance, propulsion and hydrostatics — and the global units. Fuel consumption is not built yet.",
  },
  {
    id: "help-support",
    label: "Help & Support",
    glyph: "⚙",
    summary: "Settings, support, the vessel record, about and the embedded documentation.",
  },
];

/** The Charts drawer's simulated tabs, in order.  The drawer's cap is 4–5 tabs. */
export type ChartsTabId = "display" | "depths" | "features" | "catalog";

interface ChartsTab {
  id: ChartsTabId;
  label: string;
}

const CHARTS_TABS: ReadonlyArray<ChartsTab> = [
  { id: "display", label: "Display" },
  { id: "depths", label: "Depths & Bathymetry" },
  { id: "features", label: "Features & Symbols" },
  { id: "catalog", label: "Catalog & Overlays" },
];

/**
 * The `Vessel & Resources` module's two views, in tab order — the same tab pattern the Charts
 * strip uses (Rule 7 §8).  `Vessel` opens the vessel record's three sub-pages
 * (`SetupVesselSection`); `Units` is the single Units surface.
 */
export type ResourceTabId = "vessel-record" | "units";

interface ResourceTab {
  id: ResourceTabId;
  label: string;
}

const RESOURCE_TABS: ReadonlyArray<ResourceTab> = [
  { id: "vessel-record", label: "Vessel" },
  { id: "units", label: "Units" },
];

/**
 * The `Routes & Voyages` module's four simulated tabs, in order — the Charts tab cap applied to
 * the route-first workflow (Routes → Route Details → Voyages → Check).
 */
export type RoutesTabId = "routes" | "route-details" | "voyages" | "route-check";

interface RoutesTab {
  id: RoutesTabId;
  label: string;
}

const ROUTES_TABS: ReadonlyArray<RoutesTab> = [
  { id: "routes", label: "Routes" },
  { id: "route-details", label: "Route Details" },
  { id: "voyages", label: "Voyages" },
  { id: "route-check", label: "Check" },
];

/**
 * The theme selector preview buttons, in order — one per S-52 palette, mounted directly below the
 * Charts tab strip (Rule 7 §8).  Each is the curated `Button` wearing the
 * `.setup-drawer__scheme-button--<scheme>` face: its own scheme's surface, unselected rim/halo and
 * selected fill + bold ink, so the choice is a preview of the palette.  The scheme also sets the
 * application theme (`themeForScheme`; Rust derives the persisted `theme` from `chart_scheme`), which
 * is what the group's `ⓘ` disclosure says.
 */
const SCHEME_OPTIONS: ReadonlyArray<{ value: ColorScheme; label: string }> = [
  { value: "day", label: "Day" },
  { value: "dusk", label: "Dusk" },
  { value: "night", label: "Night" },
];

type SetupLevel = "closed" | "rail" | "module";
type RailMode = "icons" | "expanded";

interface SetupState {
  level: SetupLevel;
  railMode: RailMode;
  returnRailMode: RailMode;
  module: SetupModuleId | null;
  tab: ChartsTabId;
  routesTab: RoutesTabId;
  resourceTab: ResourceTabId;
}

type SetupAction =
  | { type: "OPEN_RAIL" }
  | { type: "OPEN_RAIL_EXPANDED" }
  | { type: "SET_RAIL_EXPANDED" }
  | { type: "TOGGLE_RAIL_MODE" }
  | { type: "OPEN_MODULE"; id: SetupModuleId }
  | { type: "SET_TAB"; id: ChartsTabId }
  | { type: "SET_ROUTES_TAB"; id: RoutesTabId }
  | { type: "SET_RESOURCE_TAB"; id: ResourceTabId }
  | { type: "BACK_TO_RAIL" }
  | { type: "CLOSE" };

const INITIAL_SETUP_STATE: SetupState = {
  level: "closed",
  railMode: "icons",
  returnRailMode: "icons",
  module: null,
  tab: "display",
  routesTab: "routes",
  resourceTab: "vessel-record",
};

function setupReducer(state: SetupState, action: SetupAction): SetupState {
  switch (action.type) {
    case "OPEN_RAIL":
      return state.level === "closed" ? { ...state, level: "rail", module: null } : state;
    case "OPEN_RAIL_EXPANDED":
      return state.level === "closed"
        ? { ...state, level: "rail", railMode: "expanded", module: null }
        : state;
    case "SET_RAIL_EXPANDED":
      return state.level === "rail" && state.railMode !== "expanded"
        ? { ...state, railMode: "expanded" }
        : state;
    case "TOGGLE_RAIL_MODE":
      return state.level === "rail"
        ? { ...state, railMode: state.railMode === "icons" ? "expanded" : "icons" }
        : state;
    case "OPEN_MODULE":
      return state.level === "rail"
        ? { ...state, level: "module", module: action.id, returnRailMode: state.railMode }
        : state;
    case "SET_TAB":
      return state.tab === action.id ? state : { ...state, tab: action.id };
    case "SET_ROUTES_TAB":
      return state.routesTab === action.id ? state : { ...state, routesTab: action.id };
    case "SET_RESOURCE_TAB":
      return state.resourceTab === action.id ? state : { ...state, resourceTab: action.id };
    case "BACK_TO_RAIL":
      return state.level === "module"
        ? { ...state, level: "rail", railMode: state.returnRailMode, module: null }
        : state;
    case "CLOSE":
      return state.level === "closed" ? state : { ...state, level: "closed", module: null };
    default:
      return state;
  }
}

const PANEL_ID = "setup-drawer";
const HANDLE_ID = "setup-drawer-handle";
const TAB_PANEL_ID = "setup-drawer-tabpanel";
const ROUTES_PANEL_ID = "setup-routes-tabpanel";
const RESOURCE_PANEL_ID = "setup-resource-panel";
const HANDLE_DRAG_THRESHOLD = 8;

/** The tab button's stable id — the tabpanel's `aria-labelledby` target. */
function tabButtonId(id: ChartsTabId): string {
  return `setup-drawer-tab-${id}`;
}

/** The Vessel & Resources view button's stable id — the panel's `aria-labelledby` target. */
function resourceButtonId(id: ResourceTabId): string {
  return `setup-resource-tab-${id}`;
}

/** The Routes & Voyages tab's stable id — the tabpanel's `aria-labelledby` target. */
function routesTabButtonId(id: RoutesTabId): string {
  return `setup-routes-tab-${id}`;
}

/** The one theme-preview button's stable id, so the roving tabindex can focus the next scheme. */
function schemeButtonId(scheme: ColorScheme): string {
  return `setup-drawer-scheme-${scheme}`;
}

/** The header subtitle: the active Charts tab, the active Vessel & Resources view, else nothing. */
function drawerKicker(
  module: SetupModule | null,
  tab: ChartsTab | null,
  resourceTab: ResourceTab | null,
): string | undefined {
  if (module === null) return undefined;
  if (module.id === "charts") return tab === null ? "Chart setup" : tab.label;
  if (module.id === "vessel-resources") return resourceTab === null ? undefined : resourceTab.label;
  return undefined;
}

/** The panel width for one state: module reading width, else the rail mode's column. */
function drawerWidthFor(level: SetupLevel, railMode: RailMode): DrawerWidth {
  if (level === "module") return "section";
  return railMode === "expanded" ? "rail-expanded" : "rail";
}

export interface SetupDrawerProps {
  /** The chart's live display state — owned by `App.tsx` so brightness stays paint-only. */
  display: ChartDisplay;
  /** Applies the next display state; the shell clamps through `withScheme`. */
  onDisplayChange: (next: ChartDisplay) => void;
  /** The persisted S-52 preset (display category, depth shading, contour thresholds). */
  stylePreset: ChartPreset;
  /** Persists the next preset — the Display tab edits the category, Depths the rest. */
  onStylePresetChange: (next: ChartPreset) => void;
  /** Persisted `chart_zoom_controls`: show the bottom-right `+` / `−` buttons (Display tab). */
  zoomControls: boolean;
  /** Persists the next zoom-buttons visibility. */
  onZoomControlsChange: (next: boolean) => void;
  /** Persisted `units_distance` / `units_depth` / `units_speed` / `round_soundings` and the eleven
   *  reserved placeholders — the Units section (Vessel & Resources), the one place units are set. */
  units: SetupUnits;
  /** Tide / current stubs for the Hydro & Met module — no feed is wired. */
  tides: SetupTidesCurrents;
  /** The archive record and its actions for the Catalog & Overlays tab — owned by `ChartView`. */
  chart: SetupChartArchive;
  /** The workspace shortcuts (Settings / Documentation / …) the retired header carried. */
  workspace: SetupWorkspaceActions;
  /** Eases the chart onto a fix (the Route Details waypoint card's `WPT NN` badge). */
  onFocusWaypoint: (latitude: number, longitude: number) => void;
  /** Fits the chart around the active route's waypoints (Route Details' Fit Route on Chart). */
  onFitRoute: () => void;
}

export function SetupDrawer({
  display,
  onDisplayChange,
  stylePreset,
  onStylePresetChange,
  zoomControls,
  onZoomControlsChange,
  units,
  tides,
  chart,
  workspace,
  onFocusWaypoint,
  onFitRoute,
}: SetupDrawerProps) {
  const [state, dispatch] = useReducer(setupReducer, INITIAL_SETUP_STATE);
  const dragRef = useRef<{ pointerId: number; startX: number; dragged: boolean } | null>(null);
  const suppressClickRef = useRef(false);
  const previousLevelRef = useRef<SetupLevel>("closed");
  const lastModuleRef = useRef<SetupModuleId | null>(null);

  const open = state.level !== "closed";
  const expanded = state.railMode === "expanded";
  const activeModule =
    state.level === "module" && state.module !== null
      ? SETUP_MODULES.find((entry) => entry.id === state.module) ?? null
      : null;
  const activeTab =
    activeModule?.id === "charts"
      ? CHARTS_TABS.find((entry) => entry.id === state.tab) ?? null
      : null;
  const activeResourceTab =
    activeModule?.id === "vessel-resources"
      ? RESOURCE_TABS.find((entry) => entry.id === state.resourceTab) ?? null
      : null;

  useEffect(() => {
    if (state.level === "closed") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      dispatch({ type: state.level === "module" ? "BACK_TO_RAIL" : "CLOSE" });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [state.level]);

  useEffect(() => {
    const previous = previousLevelRef.current;
    previousLevelRef.current = state.level;
    if (state.level === "module" && state.module !== null) lastModuleRef.current = state.module;
    const panel = document.getElementById(PANEL_ID);
    const active = document.activeElement;
    if (state.level === "closed") {
      if (panel && active instanceof Node && panel.contains(active)) {
        document.getElementById(HANDLE_ID)?.focus();
      }
      return;
    }
    if (state.level === "module" && previous !== "module") {
      panel?.querySelector<HTMLElement>("button")?.focus();
      return;
    }
    if (state.level === "rail" && previous === "module") {
      const id = lastModuleRef.current;
      const entry = id ? panel?.querySelector<HTMLElement>(`[data-setup-module="${id}"]`) : null;
      entry?.focus();
    }
  }, [state.level, state.module]);

  function handlePointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { pointerId: event.pointerId, startX: event.clientX, dragged: false };
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (Math.abs(event.clientX - drag.startX) >= HANDLE_DRAG_THRESHOLD) drag.dragged = true;
  }

  function finishPointer(event: ReactPointerEvent<HTMLButtonElement>, commit: boolean) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (!commit || !drag.dragged) return;
    // A drag already decided the state; the click the browser fires next must not toggle again.
    suppressClickRef.current = true;
    const dx = event.clientX - drag.startX;
    if (dx >= HANDLE_DRAG_THRESHOLD) {
      if (state.level === "closed") dispatch({ type: "OPEN_RAIL_EXPANDED" });
      else if (state.level === "rail") dispatch({ type: "SET_RAIL_EXPANDED" });
    } else if (dx <= -HANDLE_DRAG_THRESHOLD) {
      dispatch({ type: "CLOSE" });
    }
  }

  function handleClick() {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    dispatch({ type: state.level === "closed" ? "OPEN_RAIL" : "CLOSE" });
  }

  /** Roving-tabindex keyboard contract for the Charts tab strip (a real `tablist`). */
  function handleTabKeys(event: ReactKeyboardEvent<HTMLDivElement>) {
    const next = nextTabIndex(
      event.key,
      CHARTS_TABS.findIndex((entry) => entry.id === state.tab),
      CHARTS_TABS.length,
    );
    if (next === null) return;
    event.preventDefault();
    const id = CHARTS_TABS[next].id;
    dispatch({ type: "SET_TAB", id });
    document.getElementById(tabButtonId(id))?.focus();
  }

  /** The same roving contract for the theme selector preview buttons (a `radiogroup` of Buttons). */
  function handleSchemeKeys(event: ReactKeyboardEvent<HTMLDivElement>) {
    const next = nextTabIndex(
      event.key,
      SCHEME_OPTIONS.findIndex((entry) => entry.value === display.scheme),
      SCHEME_OPTIONS.length,
    );
    if (next === null) return;
    event.preventDefault();
    const scheme = SCHEME_OPTIONS[next].value;
    onDisplayChange(withScheme(scheme, display.brightness));
    document.getElementById(schemeButtonId(scheme))?.focus();
  }

  /** The same roving contract for the Vessel & Resources view strip (a real `tablist`). */
  function handleResourceKeys(event: ReactKeyboardEvent<HTMLDivElement>) {
    const next = nextTabIndex(
      event.key,
      RESOURCE_TABS.findIndex((entry) => entry.id === state.resourceTab),
      RESOURCE_TABS.length,
    );
    if (next === null) return;
    event.preventDefault();
    const id = RESOURCE_TABS[next].id;
    dispatch({ type: "SET_RESOURCE_TAB", id });
    document.getElementById(resourceButtonId(id))?.focus();
  }

  /** The same roving contract for the Routes & Voyages tab strip (a real `tablist`). */
  function handleRoutesTabKeys(event: ReactKeyboardEvent<HTMLDivElement>) {
    const next = nextTabIndex(
      event.key,
      ROUTES_TABS.findIndex((entry) => entry.id === state.routesTab),
      ROUTES_TABS.length,
    );
    if (next === null) return;
    event.preventDefault();
    const id = ROUTES_TABS[next].id;
    dispatch({ type: "SET_ROUTES_TAB", id });
    document.getElementById(routesTabButtonId(id))?.focus();
  }

  const handleLabel = open ? "Close chart setup" : "Open chart setup";
  const drawerWidth = drawerWidthFor(state.level, state.railMode);
  // Open, the handle docks to the panel's outer edge (`.setup-drawer__handle--w-*`), so the 72 px
  // tab never lands over the body's label column; closed, it sits on the map's left edge.
  const handleClass = `context-grip context-grip--left setup-drawer__handle${
    open ? ` setup-drawer__handle--w-${drawerWidth}` : ""
  }`;

  let chartsTabBody: ReactNode;
  if (state.tab === "depths") {
    chartsTabBody = (
      <SetupDepthsSection preset={stylePreset} onPresetChange={onStylePresetChange} />
    );
  } else if (state.tab === "features") {
    chartsTabBody = (
      <div className="ui-stack">
        <SetupTextSymbolsSection preset={stylePreset} onPresetChange={onStylePresetChange} />
        <div className="setup-drawer__divider" role="separator" />
        <SetupChartFeaturesSection preset={stylePreset} onPresetChange={onStylePresetChange} />
      </div>
    );
  } else if (state.tab === "catalog") {
    chartsTabBody = <SetupChartsSection display={display} {...chart} />;
  } else {
    chartsTabBody = (
      <SetupDisplaySection
        display={display}
        onDisplayChange={onDisplayChange}
        preset={stylePreset}
        onPresetChange={onStylePresetChange}
        zoomControls={zoomControls}
        onZoomControlsChange={onZoomControlsChange}
      />
    );
  }

  let body: ReactNode;
  if (activeModule === null) {
    body = (
      <div className="ui-stack ui-stack--tight" role="group" aria-label="Setup modules">
        {SETUP_MODULES.map((entry) => (
          <Button
            key={entry.id}
            variant="ghost"
            size="sm"
            block
            align={expanded ? "start" : "center"}
            className="setup-drawer__entry"
            icon={<span className="setup-drawer__glyph" aria-hidden="true">{entry.glyph}</span>}
            aria-label={entry.label}
            title={entry.label}
            data-setup-module={entry.id}
            onClick={() => dispatch({ type: "OPEN_MODULE", id: entry.id })}
          >
            {expanded ? <span className="setup-drawer__label">{entry.label}</span> : null}
          </Button>
        ))}
      </div>
    );
  } else if (activeModule.id === "charts") {
    body = (
      <div className="ui-stack">
        <div
          className="setup-drawer__tabs"
          role="tablist"
          aria-label="Charts tabs"
          onKeyDown={handleTabKeys}
        >
          {CHARTS_TABS.map((entry) => {
            const selected = state.tab === entry.id;
            return (
              <Button
                key={entry.id}
                id={tabButtonId(entry.id)}
                role="tab"
                variant="ghost"
                size="sm"
                block
                aria-selected={selected}
                aria-controls={TAB_PANEL_ID}
                tabIndex={selected ? 0 : -1}
                className="setup-drawer__tab"
                data-setup-tab={entry.id}
                onClick={() => dispatch({ type: "SET_TAB", id: entry.id })}
              >
                {entry.label}
              </Button>
            );
          })}
        </div>
        <div className="setup-drawer__scheme-bar">
          <div className="ui-cluster">
            <span className="ui-label ui-fill">Colour scheme</span>
            <SetupInfoPopover
              title="Chart colour scheme"
              detail="The scheme also sets the application theme — Day uses light chrome, Dusk and Night use dark chrome. Night is the dimmest S-52 palette; Alt+Shift+B restores 100% brightness."
            />
          </div>
          <div
            className="setup-drawer__scheme"
            role="radiogroup"
            aria-label="Chart colour scheme"
            onKeyDown={handleSchemeKeys}
          >
            {SCHEME_OPTIONS.map((entry) => {
              const selected = display.scheme === entry.value;
              return (
                <Button
                  key={entry.value}
                  id={schemeButtonId(entry.value)}
                  role="radio"
                  aria-checked={selected}
                  tabIndex={selected ? 0 : -1}
                  variant="ghost"
                  size="sm"
                  block
                  className={`setup-drawer__scheme-button setup-drawer__scheme-button--${entry.value}`}
                  data-setup-scheme={entry.value}
                  onClick={() => onDisplayChange(withScheme(entry.value, display.brightness))}
                >
                  {entry.label}
                </Button>
              );
            })}
          </div>
        </div>
        <div
          id={TAB_PANEL_ID}
          className="setup-drawer__panel"
          role="tabpanel"
          aria-labelledby={tabButtonId(state.tab)}
        >
          {chartsTabBody}
        </div>
      </div>
    );
  } else if (activeModule.id === "routes-voyages") {
    const routesTabBody: ReactNode =
      state.routesTab === "routes" ? (
        <SetupRoutesSection
          onOpenRouteDetails={() => dispatch({ type: "SET_ROUTES_TAB", id: "route-details" })}
        />
      ) : state.routesTab === "route-details" ? (
        <SetupRouteDetailsSection
          onFocusWaypoint={onFocusWaypoint}
          onFitRoute={onFitRoute}
          onOpenVoyages={() => dispatch({ type: "SET_ROUTES_TAB", id: "voyages" })}
          onOpenRouteCheck={() => dispatch({ type: "SET_ROUTES_TAB", id: "route-check" })}
        />
      ) : state.routesTab === "route-check" ? (
        <SetupRouteCheckSection
          safetyContourM={stylePreset.contours.safety}
          sounding={{ unit: units.depth, round: units.roundSoundings }}
          onFocusWaypoint={onFocusWaypoint}
          onFitRoute={onFitRoute}
        />
      ) : (
        <SetupVoyagesSection
          onOpenRoutes={() => dispatch({ type: "SET_ROUTES_TAB", id: "routes" })}
        />
      );
    body = (
      <div className="ui-stack">
        <div
          className="setup-drawer__tabs setup-drawer__tabs--four"
          role="tablist"
          aria-label="Routes & Voyages tabs"
          onKeyDown={handleRoutesTabKeys}
        >
          {ROUTES_TABS.map((entry) => {
            const selected = state.routesTab === entry.id;
            return (
              <Button
                key={entry.id}
                id={routesTabButtonId(entry.id)}
                role="tab"
                variant="ghost"
                size="sm"
                block
                aria-selected={selected}
                aria-controls={ROUTES_PANEL_ID}
                tabIndex={selected ? 0 : -1}
                className="setup-drawer__tab"
                data-setup-tab={entry.id}
                onClick={() => dispatch({ type: "SET_ROUTES_TAB", id: entry.id })}
              >
                {entry.label}
              </Button>
            );
          })}
        </div>
        <div
          id={ROUTES_PANEL_ID}
          className="setup-drawer__panel"
          role="tabpanel"
          aria-labelledby={routesTabButtonId(state.routesTab)}
        >
          {routesTabBody}
        </div>
        {/* The dirty-draft switch guard: mounted beside the tab panel so it is up whichever of
            the four tabs is active (the guard state lives in RouteProvider). */}
        <RouteSwitchGuard />
      </div>
    );
  } else if (activeModule.id === "hydro-met") {
    body = <SetupTidesCurrentsSection {...tides} />;
  } else if (activeModule.id === "vessel-resources") {
    body = (
      <div className="ui-stack">
        <div
          className="setup-drawer__tabs"
          role="tablist"
          aria-label="Vessel & Resources views"
          onKeyDown={handleResourceKeys}
        >
          {RESOURCE_TABS.map((entry) => {
            const selected = state.resourceTab === entry.id;
            return (
              <Button
                key={entry.id}
                id={resourceButtonId(entry.id)}
                role="tab"
                variant="ghost"
                size="sm"
                block
                aria-selected={selected}
                aria-controls={RESOURCE_PANEL_ID}
                tabIndex={selected ? 0 : -1}
                className="setup-drawer__tab"
                data-setup-resource={entry.id}
                onClick={() => dispatch({ type: "SET_RESOURCE_TAB", id: entry.id })}
              >
                {entry.label}
              </Button>
            );
          })}
        </div>
        <div
          id={RESOURCE_PANEL_ID}
          className="setup-drawer__panel"
          role="tabpanel"
          aria-labelledby={resourceButtonId(state.resourceTab)}
        >
          {state.resourceTab === "units" ? (
            <SetupUnitsSection {...units} />
          ) : (
            <SetupVesselSection />
          )}
        </div>
      </div>
    );
  } else if (activeModule.id === "help-support") {
    body = <SetupWorkspaceSection {...workspace} />;
  } else {
    // All five `SetupModuleId` values are handled above — this branch is unreachable.
    body = null;
  }

  const railHeader = (
    <div className="setup-drawer__rail-head">
      <Button
        variant="icon"
        size="sm"
        aria-label={expanded ? "Collapse setup rail" : "Expand setup rail"}
        aria-expanded={expanded}
        title={expanded ? "Collapse setup rail" : "Expand setup rail"}
        onClick={() => dispatch({ type: "TOGGLE_RAIL_MODE" })}
      >
        <span aria-hidden="true">{expanded ? "«" : "»"}</span>
      </Button>
      {expanded ? (
        <Button
          variant="icon"
          size="sm"
          aria-label="Close setup panel"
          title="Close setup panel"
          onClick={() => dispatch({ type: "CLOSE" })}
        >
          <span aria-hidden="true">✕</span>
        </Button>
      ) : null}
    </div>
  );

  return (
    <>
      <Button
        id={HANDLE_ID}
        variant="ghost"
        className={handleClass}
        aria-label={handleLabel}
        aria-expanded={open}
        aria-controls={PANEL_ID}
        title={handleLabel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(event) => finishPointer(event, true)}
        onPointerCancel={(event) => finishPointer(event, false)}
        onClick={handleClick}
      >
        <span aria-hidden="true">⋮</span>
      </Button>

      <ContextDrawer
        id={PANEL_ID}
        side="left"
        placement="overlay"
        showGrip={false}
        open={open}
        onOpenChange={(next) => dispatch({ type: next ? "OPEN_RAIL" : "CLOSE" })}
        width={drawerWidth}
        title={activeModule ? activeModule.label : "Chart setup"}
        kicker={drawerKicker(activeModule, activeTab, activeResourceTab)}
        header={state.level === "module" ? undefined : railHeader}
        onBack={state.level === "module" ? () => dispatch({ type: "BACK_TO_RAIL" }) : undefined}
        backLabel="Back to setup rail"
        showMaximize={false}
      >
        {body}
      </ContextDrawer>
    </>
  );
}

export default SetupDrawer;

