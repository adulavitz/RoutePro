import {
  useEffect,
  useReducer,
  useRef,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";

import type { ChartDisplay } from "../chartPalette";
import type { ChartPreset } from "../chartPreset";
import { ContextDrawer, type DrawerWidth } from "./ContextDrawer";
import { SetupChartFeaturesSection } from "./SetupChartFeaturesSection";
import { SetupChartsSection, type SetupChartArchive } from "./SetupChartsSection";
import { SetupDepthsSection } from "./SetupDepthsSection";
import { SetupDisplaySection } from "./SetupDisplaySection";
import { SetupTextSymbolsSection } from "./SetupTextSymbolsSection";
import {
  SetupTidesCurrentsSection,
  type SetupTidesCurrents,
} from "./SetupTidesCurrentsSection";
import { SetupUnitsSection, type SetupUnits } from "./SetupUnitsSection";
import {
  SetupWorkspaceSection,
  type SetupWorkspaceActions,
} from "./SetupWorkspaceSection";
import { Button } from "./ui";

/**
 * SetupDrawer.tsx — the chart's left floating setup drawer: a non-modal complementary surface
 * anchored to `.chart-view__map-frame` as a sibling of the MapLibre container.
 *
 * **Three states.**  `closed` → `rail` (`icons` | `expanded`) → `section`.  A section remembers
 * `returnRailMode`, so the top chevron (or Escape) returns to whichever rail state opened it.
 * `Escape` steps back one level — `section` → `rail` → `closed` — and its listener exists only
 * while the drawer is open, claiming Escape alone: MapLibre's arrow / +/− pan-zoom keys are
 * never touched, and a closed drawer leaves the map's keyboard contract as it was.
 *
 * **Edge handle.**  The left-edge `<button>` is a pointer-captured target: a press below the 8 px
 * drag threshold is a plain click (toggle closed ↔ rail), a longer drag opens (right) or closes
 * (left), and the click the browser fires after a drag is suppressed so one gesture never toggles
 * twice.  Keyboard activation uses the same click path.  `aria-expanded` / `aria-controls` /
 * `aria-hidden` keep the non-modal contract; closing returns focus to the handle when focus was
 * inside the panel, opening a section focuses its back chevron, and stepping back lands on the
 * rail entry the section came from.
 *
 * **Eight wired sections, no stubs.**  The Display section renders the chart's real controls
 * (`SetupDisplaySection`: Day / Dusk / Night, the brightness slider with the `Alt+Shift+B` bailout
 * note and the S-52 display category); the Depths section holds the depth shading (2 / 4 shades)
 * and the three contour thresholds (`SetupDepthsSection`); the Text & Symbols section holds the
 * four mariner text groups and the boundary / point-symbol presentation
 * (`SetupTextSymbolsSection`); the Chart Features section holds what the active chart
 * draws — the safety-fairway highlight, maritime boundaries, restricted areas, cautionary notes,
 * seabed features, data-accuracy notes, the independent cable and pipeline switches, the Display
 * Base utility override and the full-sector-line no-op (`SetupChartFeaturesSection`); the Charts
 * section is the archive record and its actions (`SetupChartsSection`: scale lock, install/swap,
 * return to chart — the home the retired chart bar and note moved into); the **Units** section is
 * the one place units are set — the four active chart units first, then the eleven saved-for-
 * future-readouts preferences as interactive controls (nine `Toggle` rows and two `Combobox`
 * selects, one note saying they are saved in settings and nothing consumes them yet)
 * (`SetupUnitsSection`); the Tides & Currents
 * section is an honest stub — no tide or current feed is wired, so its two switches persist and
 * draw nothing (`SetupTidesCurrentsSection`); the Workspace section carries the Settings / Vessel /
 * Support / About / Documentation shortcuts the retired top header bar used to hold
 * (`SetupWorkspaceSection`).  `ChartDisplay`, the S-52 preset (`ChartPreset`), the units, the tide
 * stubs and the archive state are handed down as props — every section reads or edits the preset,
 * never the map (Rules 1/2/11).  WRT Settings and the Vessel Setup stub were trimmed earlier: the
 * vessel record lives in Settings → Setup → Vessel, and WRT integration belongs to its own testbed.
 *
 * **Compact rows.**  A drawer `Toggle` shows its title and moves the class-list explanation behind
 * an `ⓘ` `SetupInfoPopover` (`Toggle`'s `info` slot) — see `SetupInfoPopover`.
 */

/** The setup sections, in rail order. */
export type SetupSectionId =
  | "display"
  | "depths"
  | "text-symbols"
  | "chart-features"
  | "charts"
  | "units"
  | "tides-currents"
  | "workspace";

interface SetupSection {
  id: SetupSectionId;
  label: string;
  glyph: string;
}

const SETUP_SECTIONS: ReadonlyArray<SetupSection> = [
  {
    id: "display",
    label: "Display",
    glyph: "◐",
  },
  {
    id: "depths",
    label: "Depths",
    glyph: "≋",
  },
  {
    id: "text-symbols",
    label: "Text & Symbols",
    glyph: "Aa",
  },
  {
    id: "chart-features",
    label: "Chart Features",
    glyph: "◈",
  },
  {
    id: "charts",
    label: "Charts",
    glyph: "▦",
  },
  {
    id: "units",
    label: "Units",
    glyph: "↔",
  },
  {
    id: "tides-currents",
    label: "Tides & Currents",
    glyph: "∿",
  },
  {
    id: "workspace",
    label: "Workspace",
    glyph: "⚙",
  },
];

type SetupLevel = "closed" | "rail" | "section";
type RailMode = "icons" | "expanded";

interface SetupState {
  level: SetupLevel;
  railMode: RailMode;
  returnRailMode: RailMode;
  section: SetupSectionId | null;
}

type SetupAction =
  | { type: "OPEN_RAIL" }
  | { type: "OPEN_RAIL_EXPANDED" }
  | { type: "SET_RAIL_EXPANDED" }
  | { type: "TOGGLE_RAIL_MODE" }
  | { type: "OPEN_SECTION"; id: SetupSectionId }
  | { type: "BACK_TO_RAIL" }
  | { type: "CLOSE" };

const INITIAL_SETUP_STATE: SetupState = {
  level: "closed",
  railMode: "icons",
  returnRailMode: "icons",
  section: null,
};

function setupReducer(state: SetupState, action: SetupAction): SetupState {
  switch (action.type) {
    case "OPEN_RAIL":
      return state.level === "closed" ? { ...state, level: "rail", section: null } : state;
    case "OPEN_RAIL_EXPANDED":
      return state.level === "closed"
        ? { ...state, level: "rail", railMode: "expanded", section: null }
        : state;
    case "SET_RAIL_EXPANDED":
      return state.level === "rail" && state.railMode !== "expanded"
        ? { ...state, railMode: "expanded" }
        : state;
    case "TOGGLE_RAIL_MODE":
      return state.level === "rail"
        ? { ...state, railMode: state.railMode === "icons" ? "expanded" : "icons" }
        : state;
    case "OPEN_SECTION":
      return state.level === "rail"
        ? { ...state, level: "section", section: action.id, returnRailMode: state.railMode }
        : state;
    case "BACK_TO_RAIL":
      return state.level === "section"
        ? { ...state, level: "rail", railMode: state.returnRailMode, section: null }
        : state;
    case "CLOSE":
      return state.level === "closed" ? state : { ...state, level: "closed", section: null };
    default:
      return state;
  }
}

const PANEL_ID = "setup-drawer";
const HANDLE_ID = "setup-drawer-handle";
const HANDLE_DRAG_THRESHOLD = 8;

/** The panel width for one state: section reading width, else the rail mode's column. */
function drawerWidthFor(level: SetupLevel, railMode: RailMode): DrawerWidth {
  if (level === "section") return "section";
  return railMode === "expanded" ? "rail-expanded" : "rail";
}

export interface SetupDrawerProps {
  /** The chart's live display state — owned by `App.tsx` so brightness stays paint-only. */
  display: ChartDisplay;
  /** Applies the next display state; the shell clamps through `withScheme`. */
  onDisplayChange: (next: ChartDisplay) => void;
  /** The persisted S-52 preset (display category, depth shading, contour thresholds). */
  stylePreset: ChartPreset;
  /** Persists the next preset — the Display section edits the category, Depths the rest. */
  onStylePresetChange: (next: ChartPreset) => void;
  /** Persisted `chart_zoom_controls`: show the bottom-right `+` / `−` buttons (Display section). */
  zoomControls: boolean;
  /** Persists the next zoom-buttons visibility. */
  onZoomControlsChange: (next: boolean) => void;
  /** Persisted `units_distance` / `units_depth` / `units_speed` / `round_soundings` and the ten
   *  reserved placeholders — the Units section, the one place units are set. */
  units: SetupUnits;
  /** Tide / current stubs for the Tides & Currents section — no feed is wired. */
  tides: SetupTidesCurrents;
  /** The archive record and its actions for the wired Charts section — owned by `ChartView`. */
  chart: SetupChartArchive;
  /** The workspace shortcuts (Settings / Documentation / …) the retired header carried. */
  workspace: SetupWorkspaceActions;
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
}: SetupDrawerProps) {
  const [state, dispatch] = useReducer(setupReducer, INITIAL_SETUP_STATE);
  const dragRef = useRef<{ pointerId: number; startX: number; dragged: boolean } | null>(null);
  const suppressClickRef = useRef(false);
  const previousLevelRef = useRef<SetupLevel>("closed");
  const lastSectionRef = useRef<SetupSectionId | null>(null);

  const open = state.level !== "closed";
  const expanded = state.railMode === "expanded";
  const activeSection =
    state.level === "section" && state.section !== null
      ? SETUP_SECTIONS.find((entry) => entry.id === state.section) ?? null
      : null;

  useEffect(() => {
    if (state.level === "closed") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      dispatch({ type: state.level === "section" ? "BACK_TO_RAIL" : "CLOSE" });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [state.level]);

  useEffect(() => {
    const previous = previousLevelRef.current;
    previousLevelRef.current = state.level;
    if (state.level === "section" && state.section !== null) lastSectionRef.current = state.section;
    const panel = document.getElementById(PANEL_ID);
    const active = document.activeElement;
    if (state.level === "closed") {
      if (panel && active instanceof Node && panel.contains(active)) {
        document.getElementById(HANDLE_ID)?.focus();
      }
      return;
    }
    if (state.level === "section" && previous !== "section") {
      panel?.querySelector<HTMLElement>("button")?.focus();
      return;
    }
    if (state.level === "rail" && previous === "section") {
      const id = lastSectionRef.current;
      const entry = id ? panel?.querySelector<HTMLElement>(`[data-setup-section="${id}"]`) : null;
      entry?.focus();
    }
  }, [state.level, state.section]);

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

  const handleLabel = open ? "Close chart setup" : "Open chart setup";

  let body: ReactNode;
  if (activeSection === null) {
    body = (
      <div className="ui-stack ui-stack--tight" role="group" aria-label="Setup sections">
        {SETUP_SECTIONS.map((entry) => (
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
            data-setup-section={entry.id}
            onClick={() => dispatch({ type: "OPEN_SECTION", id: entry.id })}
          >
            {expanded ? <span className="setup-drawer__label">{entry.label}</span> : null}
          </Button>
        ))}
      </div>
    );
  } else if (activeSection.id === "display") {
    body = (
      <SetupDisplaySection
        display={display}
        onDisplayChange={onDisplayChange}
        preset={stylePreset}
        onPresetChange={onStylePresetChange}
        zoomControls={zoomControls}
        onZoomControlsChange={onZoomControlsChange}
      />
    );
  } else if (activeSection.id === "depths") {
    body = <SetupDepthsSection preset={stylePreset} onPresetChange={onStylePresetChange} />;
  } else if (activeSection.id === "text-symbols") {
    body = (
      <SetupTextSymbolsSection preset={stylePreset} onPresetChange={onStylePresetChange} />
    );
  } else if (activeSection.id === "chart-features") {
    body = (
      <SetupChartFeaturesSection preset={stylePreset} onPresetChange={onStylePresetChange} />
    );
  } else if (activeSection.id === "charts") {
    body = <SetupChartsSection display={display} {...chart} />;
  } else if (activeSection.id === "units") {
    body = <SetupUnitsSection {...units} />;
  } else if (activeSection.id === "tides-currents") {
    body = <SetupTidesCurrentsSection {...tides} />;
  } else if (activeSection.id === "workspace") {
    body = <SetupWorkspaceSection {...workspace} />;
  } else {
    // All eight `SetupSectionId` values are handled above — this branch is unreachable.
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
        className="context-grip context-grip--left setup-drawer__handle"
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
        width={drawerWidthFor(state.level, state.railMode)}
        title={activeSection ? activeSection.label : "Chart setup"}
        kicker={activeSection ? "Chart setup" : undefined}
        header={state.level === "section" ? undefined : railHeader}
        onBack={state.level === "section" ? () => dispatch({ type: "BACK_TO_RAIL" }) : undefined}
        backLabel="Back to setup rail"
        showMaximize={false}
      >
        {body}
      </ContextDrawer>
    </>
  );
}

export default SetupDrawer;

