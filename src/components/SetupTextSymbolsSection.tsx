import type { ChartPreset } from "../chartPreset";
import type { BoundaryStyle, PointSymbolStyle } from "../types";
import { SetupInfoPopover } from "./SetupInfoPopover";
import { Toggle, ToggleList } from "./ui";

/**
 * SetupTextSymbolsSection.tsx — the first half of the wired **Features & Symbols** tab of
 * `SetupDrawer`'s `Charts` module (`SetupChartFeaturesSection` is the second half, below a
 * hairline divider).
 *
 * Two concerns, both persisted in `AppSettings` (no SQLite, Rule 11): the four mariner **text
 * groups** — important labels, feature and aid names, light descriptions, and other text — and the
 * **boundary** and **point-symbol** style.  The preset is owned by `App.tsx` and handed down as
 * props, so this section never moves the map and holds no state of its own.
 *
 * **Control ergonomics.**  Both styles are two-choice options, so each is a compact `Toggle` row
 * whose `state` slot prints the value in effect — `Boundary style (Plain)` / `(Symbolized)`,
 * `Point symbol style (Simplified)` / `(Paper chart)` — instead of a radio row, and every
 * explanation lives behind the row's `ⓘ` `SetupInfoPopover`.
 *
 * The text groups hide measured MLT `text` classes (`MLT_TEXT_IMPORTANT_CLASSES`,
 * `MLT_TEXT_NAME_CLASSES`, `MLT_TEXT_LIGHT_CLASSES`, `MLT_TEXT_OTHER_CLASSES`) through the
 * negated-membership filter an unmeasured class always passes — so a class outside the table keeps
 * its label, and the four groups are disjoint so no two switches contradict each other.  The
 * pipeline `SEGMENT <digits>` legends stay suppressed in every mode (`segmentLegendFilter`).  The
 * boundary style is wired to the measured `bnd` flag (symbolized = dash-dot boundary arcs); the
 * point-symbol style is persisted but a documented **no-op** today: the atlas carries one sprite
 * set, and no second (paper-chart) artwork exists to draw.
 */

const BOUNDARY_STATE: Readonly<Record<BoundaryStyle, string>> = {
  plain: "Plain",
  symbolized: "Symbolized",
};

const POINT_SYMBOL_STATE: Readonly<Record<PointSymbolStyle, string>> = {
  simplified: "Simplified",
  paper_chart: "Paper chart",
};

export interface SetupTextSymbolsSectionProps {
  preset: ChartPreset;
  onPresetChange: (next: ChartPreset) => void;
}

export function SetupTextSymbolsSection({ preset, onPresetChange }: SetupTextSymbolsSectionProps) {
  const { toggles } = preset;
  const setToggle = (key: keyof ChartPreset["toggles"], value: boolean): void =>
    onPresetChange({ ...preset, toggles: { ...toggles, [key]: value } });
  const setBoundaryStyle = (boundaryStyle: BoundaryStyle): void =>
    onPresetChange({ ...preset, toggles: { ...toggles, boundaryStyle } });
  const setPointSymbolStyle = (pointSymbolStyle: PointSymbolStyle): void =>
    onPresetChange({ ...preset, toggles: { ...toggles, pointSymbolStyle } });

  return (
    <div className="ui-stack">
      <ToggleList label="Chart text">
        <Toggle
          title="Important text"
          info={
            <SetupInfoPopover
              title="Important text"
              detail="Regulatory, caution and limit labels: restricted and caution areas, dumping grounds, limits and cautionary notes (CTNARE, DMPGRD, CTSARE, EXEZNE, CONZNE, M_NPUB, …)."
            />
          }
          checked={toggles.textImportant}
          onChange={(next) => setToggle("textImportant", next)}
        />
        <Toggle
          title="Feature and aid names"
          info={
            <SetupInfoPopover
              title="Feature and aid names"
              detail="Names of places, sea areas, aids to navigation, platforms and routes (SEAARE, BCNLAT, BOYLAT, OFSPLF, RIVERS, …)."
            />
          }
          checked={toggles.textNames}
          onChange={(next) => setToggle("textNames", next)}
        />
        <Toggle
          title="Light descriptions"
          info={
            <SetupInfoPopover
              title="Light descriptions"
              detail="Light characteristics such as Fl G 2.5s or Fl R 6s (LIGHTS)."
            />
          }
          checked={toggles.lightDescriptions}
          onChange={(next) => setToggle("lightDescriptions", next)}
        />
        <Toggle
          title="Other text"
          info={
            <SetupInfoPopover
              title="Other text"
              detail="Seabed nature (mud, sand, clay — SBDARE), dredged-area values (DRGARE), magnetic variation (MAGVAR) and cable clearance labels (CBLOHD). The feature switches below the divider never touch this text: they gate geometry only."
            />
          }
          checked={toggles.textOther}
          onChange={(next) => setToggle("textOther", next)}
        />
      </ToggleList>
      <p className="ui-hint">
        A text class outside the measured groups keeps its label; the SEGMENT legends stay suppressed.
      </p>
      <ToggleList label="Boundary and point symbols">
        <Toggle
          title="Boundary style"
          state={`(${BOUNDARY_STATE[toggles.boundaryStyle]})`}
          info={
            <SetupInfoPopover
              title="Boundary style"
              detail="On: symbolized — the boundary arc of a route or area (the measured bnd flag) is drawn as a dash-dot line. Off: plain — the boundary stays in the ordinary linework."
            />
          }
          checked={toggles.boundaryStyle === "symbolized"}
          onChange={(next) => setBoundaryStyle(next ? "symbolized" : "plain")}
        />
        <Toggle
          title="Point symbol style"
          state={`(${POINT_SYMBOL_STATE[toggles.pointSymbolStyle]})`}
          info={
            <SetupInfoPopover
              title="Point symbol style"
              detail="Simplified uses the current sprite atlas. Paper chart is persisted for parity but is a no-op today — the atlas carries one artwork set, and a paper-chart set does not exist yet."
            />
          }
          checked={toggles.pointSymbolStyle === "paper_chart"}
          onChange={(next) => setPointSymbolStyle(next ? "paper_chart" : "simplified")}
        />
      </ToggleList>
    </div>
  );
}

export default SetupTextSymbolsSection;
