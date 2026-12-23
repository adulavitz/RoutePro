import type { ChartPreset } from "../chartPreset";
import { Toggle, ToggleList } from "./ui";

/**
 * SetupChartFeaturesSection.tsx — the wired **Chart Features** section of `SetupDrawer`.
 *
 * The chart-content switches, which used to sit at the bottom of the Charts section beside the
 * archive record and its install/swap actions.  They are a different concern: this section is
 * entirely about what the active chart draws, and the Charts section is the archive itself.
 *
 * Five labelled groups, so a reader never has to guess which switch owns which lines:
 *
 *   • **Safety fairways** — `highlight_safety_fairways`: the bold dashed regulated-area highlight
 *     on the measured fairway / TSS classes (`FAIRWY`, `TSSLPT`, `TSSBND`, `TSEZNE`, `DWRTPT`).
 *   • **Maritime limits and regulatory areas** — `show_maritime_boundaries` (`ADMARE`, `TESARE`,
 *     `COSARE`, `EXEZNE`, `CONZNE`) and `show_restricted_areas` (`RESARE`, `CTNARE`, `DMPGRD`,
 *     `CTSARE`, `MIPARE`).
 *   • **Cautionary notes, seabed and data quality** — `show_cautionary_notes` (measured `M_NPUB`),
 *     `show_seabed_features` (`SBDARE`, `WEDKLP`, `MARCUL`, `SILTNK`) and
 *     `show_data_accuracy_notes` (`M_QUAL`, `M_SDAT`).
 *   • **Cables and pipelines** — two **independent** switches (cables: `CBLSUB` / `CBLOHD`,
 *     pipelines: `PIPSOL` / `PIPARE`), each hidden by paint opacity so the feature stays a click
 *     target for the inspector, plus `allow_base_utilities` — the Display Base class hide-list
 *     drops those four classes, and this admits them back so they can be inspected in Base.
 *   • **Light sectors** — `show_full_sector_lines`, a persisted documented no-op (the tiles bake
 *     the arcs and a style expression cannot lengthen them).
 *
 * Every switch is a `Toggle` row inside a `ToggleList` (the curated set — no layout classes, no
 * colour of its own).  The feature switches are **class hide-lists** on the chart's linework and
 * point marks; the chart's *text* is governed by the Text & Symbols groups, and the hint says so.
 * The preset is owned by `App.tsx` and handed down as props, so this section never touches the map,
 * holds no state of its own and performs no data access (Rules 1/2/11).
 */

export interface SetupChartFeaturesSectionProps {
  preset: ChartPreset;
  onPresetChange: (next: ChartPreset) => void;
}

export function SetupChartFeaturesSection({
  preset,
  onPresetChange,
}: SetupChartFeaturesSectionProps) {
  const { toggles } = preset;
  const setToggle = (key: keyof ChartPreset["toggles"], value: boolean): void =>
    onPresetChange({ ...preset, toggles: { ...toggles, [key]: value } });

  return (
    <div className="ui-stack">
      <ToggleList label="Safety fairways">
        <Toggle
          title="Highlight safety fairways"
          description="Draw the fairway and traffic-separation classes (FAIRWY, TSSLPT, TSSBND, TSEZNE, DWRTPT) as a bold dashed regulated-area line above the ordinary linework."
          checked={toggles.highlightSafetyFairways}
          onChange={(next) => setToggle("highlightSafetyFairways", next)}
        />
      </ToggleList>
      <p className="ui-hint">
        The highlight is drawn in every display category, including Base, because it is an explicit
        emphasis. A class the active chart does not carry simply draws nothing.
      </p>

      <ToggleList label="Maritime limits and regulatory areas">
        <Toggle
          title="Show maritime boundaries"
          description="Limits and boundaries: administrative areas, territorial sea, continental shelf, exclusive economic zone and contiguous zone (ADMARE, TESARE, COSARE, EXEZNE, CONZNE)."
          checked={toggles.maritimeBoundaries}
          onChange={(next) => setToggle("maritimeBoundaries", next)}
        />
        <Toggle
          title="Show restricted areas"
          description="Regulatory areas: restricted area, caution area, dumping ground, cargo transshipment area and military practice area (RESARE, CTNARE, DMPGRD, CTSARE, MIPARE)."
          checked={toggles.restrictedAreas}
          onChange={(next) => setToggle("restrictedAreas", next)}
        />
      </ToggleList>

      <ToggleList label="Cautionary notes, seabed and data quality">
        <Toggle
          title="Show cautionary notes"
          description="Measured cautionary-note marks (M_NPUB — S-57 Cautionary Notes)."
          checked={toggles.cautionaryNotes}
          onChange={(next) => setToggle("cautionaryNotes", next)}
        />
        <Toggle
          title="Show seabed features"
          description="Seabed nature and growth: seabed area, weed or kelp, marine farm or culture and silo or tank (SBDARE, WEDKLP, MARCUL, SILTNK)."
          checked={toggles.seabedFeatures}
          onChange={(next) => setToggle("seabedFeatures", next)}
        />
        <Toggle
          title="Show data accuracy notes"
          description="Quality of data and sounding datum marks (M_QUAL, M_SDAT)."
          checked={toggles.dataAccuracyNotes}
          onChange={(next) => setToggle("dataAccuracyNotes", next)}
        />
      </ToggleList>
      <p className="ui-hint">
        These switches hide measured classes on the chart&apos;s linework and point marks, in every
        display category. The chart&apos;s text is governed separately by the Text &amp; Symbols
        groups.
      </p>

      <ToggleList label="Cables and pipelines">
        <Toggle
          title="Show cables"
          description="Submarine and overhead cables (CBLSUB / CBLOHD). Independent of the pipeline switch; off hides them by paint opacity, so a cable stays clickable for the inspector."
          checked={toggles.cables}
          onChange={(next) => setToggle("cables", next)}
        />
        <Toggle
          title="Show pipelines"
          description="Pipeline linework and fills (PIPSOL / PIPARE). Independent of the cable switch; off hides them by paint opacity, so a pipeline stays clickable for the inspector. SEGMENT legends stay suppressed either way."
          checked={toggles.pipelines}
          onChange={(next) => setToggle("pipelines", next)}
        />
        <Toggle
          title="Allow utilities in Display Base"
          description="Display Base drops the pipeline and cable classes. On admits them back to Base so they can be inspected there; the two switches above still decide what is painted."
          checked={toggles.allowBaseUtilities}
          onChange={(next) => setToggle("allowBaseUtilities", next)}
        />
      </ToggleList>
      <p className="ui-hint">
        Cables and pipelines are separate switches: one family off never hides the other, in any
        display category.
      </p>

      <ToggleList label="Light sectors">
        <Toggle
          title="Full light-sector lines"
          description="Extend light-sector arcs to the light's nominal range. Persisted, but a no-op today: the tiles bake the arcs and a style expression cannot lengthen them."
          checked={toggles.fullSectorLines}
          onChange={(next) => setToggle("fullSectorLines", next)}
        />
      </ToggleList>
    </div>
  );
}

export default SetupChartFeaturesSection;
