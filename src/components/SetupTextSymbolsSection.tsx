import type { ChartPreset } from "../chartPreset";
import type { BoundaryStyle, PointSymbolStyle } from "../types";
import { SetupInfoPopover } from "./SetupInfoPopover";
import { RadioGroup, Toggle, ToggleList, type RadioOption } from "./ui";

/**
 * SetupTextSymbolsSection.tsx — the wired **Text & Symbols** section of `SetupDrawer`.
 *
 * Two concerns, both persisted in `AppSettings` (no SQLite, Rule 11): the four mariner **text
 * groups** — important labels, feature and aid names, light descriptions, and other text — and the
 * **boundary** and **point-symbol** presentation.  The preset is owned by `App.tsx` and handed
 * down as props, so this section never moves the map and holds no state of its own beyond the
 * radio choices.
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

const BOUNDARY_OPTIONS: ReadonlyArray<RadioOption<BoundaryStyle>> = [
  { value: "plain", label: "Plain" },
  { value: "symbolized", label: "Symbolized" },
];

const POINT_SYMBOL_OPTIONS: ReadonlyArray<RadioOption<PointSymbolStyle>> = [
  { value: "simplified", label: "Simplified" },
  { value: "paper_chart", label: "Paper chart" },
];

export interface SetupTextSymbolsSectionProps {
  preset: ChartPreset;
  onPresetChange: (next: ChartPreset) => void;
}

export function SetupTextSymbolsSection({ preset, onPresetChange }: SetupTextSymbolsSectionProps) {
  const { toggles } = preset;
  const setToggle = (key: keyof ChartPreset["toggles"], value: boolean): void =>
    onPresetChange({ ...preset, toggles: { ...toggles, [key]: value } });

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
              detail="Seabed nature (mud, sand, clay — SBDARE), dredged-area values (DRGARE), magnetic variation (MAGVAR) and cable clearance labels (CBLOHD). The Chart Features switches never touch this text: they gate geometry only."
            />
          }
          checked={toggles.textOther}
          onChange={(next) => setToggle("textOther", next)}
        />
      </ToggleList>
      <p className="ui-hint">
        A text class outside the measured groups keeps its label in every mode. The pipeline
        SEGMENT legends stay suppressed regardless of these switches.
      </p>
      <RadioGroup<BoundaryStyle>
        name="chart-boundary-style"
        label="Boundary style"
        value={toggles.boundaryStyle}
        options={BOUNDARY_OPTIONS}
        onChange={(boundaryStyle) =>
          onPresetChange({ ...preset, toggles: { ...toggles, boundaryStyle } })
        }
      />
      <p className="ui-hint">
        Symbolized draws the boundary arc of a route or area (the measured bnd flag) as a dash-dot
        line; plain keeps it in the ordinary linework.
      </p>
      <RadioGroup<PointSymbolStyle>
        name="chart-point-symbol-style"
        label="Point symbol style"
        value={toggles.pointSymbolStyle}
        options={POINT_SYMBOL_OPTIONS}
        onChange={(pointSymbolStyle) =>
          onPresetChange({ ...preset, toggles: { ...toggles, pointSymbolStyle } })
        }
      />
      <p className="ui-hint">
        Simplified uses the current sprite atlas. Paper chart is persisted for parity but is a no-op
        today — the atlas carries one artwork set, and a paper-chart set does not exist yet.
      </p>
    </div>
  );
}

export default SetupTextSymbolsSection;
