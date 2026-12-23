import type { ChartPreset } from "../chartPreset";
import { SetupInfoPopover } from "./SetupInfoPopover";
import { Toggle, ToggleList } from "./ui";

/**
 * SetupChartFeaturesSection.tsx — the wired **Chart Features** section of `SetupDrawer`.
 *
 * The chart-content switches, which used to sit at the bottom of the Charts section beside the
 * archive record and its install/swap actions.  They are a different concern: this section is
 * entirely about what the active chart draws, and the Charts section is the archive itself.
 *
 * **Compact rows.**  Every switch is a `Toggle` row inside a `ToggleList`, and the long explanation
 * (the measured class codes it governs) lives behind the row's `ⓘ` `SetupInfoPopover` rather than
 * under the title — the same affordance the rest of the drawer uses, so twelve switches read as
 * twelve titles.  The curated set only: no layout classes, no colour of its own.
 *
 * Five labelled groups:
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
 * **Geometry only.**  Every switch here gates the drawn *marks* (the MLT `lines` and
 * `point_symbols` classes).  Chart **text** is never touched by them: the `mud` / `sand` / `clay`
 * seabed labels, light descriptions and the rest are governed by the Text & Symbols groups
 * (`text_other` for seabed nature).  The hint under the notes group says so in words, and so does
 * the Text & Symbols section's own hint.
 *
 * The preset is owned by `App.tsx` and handed down as props, so this section never touches the
 * map, holds no state of its own and performs no data access (Rules 1/2/11).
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
          info={
            <SetupInfoPopover
              title="Highlight safety fairways"
              detail="Draw the fairway and traffic-separation classes (FAIRWY, TSSLPT, TSSBND, TSEZNE, DWRTPT) as a bold dashed regulated-area line above the ordinary linework. Drawn in every display category, including Base, because it is an explicit emphasis; a class the active chart does not carry simply draws nothing."
            />
          }
          checked={toggles.highlightSafetyFairways}
          onChange={(next) => setToggle("highlightSafetyFairways", next)}
        />
      </ToggleList>

      <ToggleList label="Maritime limits and regulatory areas">
        <Toggle
          title="Show maritime boundaries"
          info={
            <SetupInfoPopover
              title="Show maritime boundaries"
              detail="Limits and boundaries: administrative areas, territorial sea, continental shelf, exclusive economic zone and contiguous zone (ADMARE, TESARE, COSARE, EXEZNE, CONZNE). Off hides those classes on the chart's linework and point marks."
            />
          }
          checked={toggles.maritimeBoundaries}
          onChange={(next) => setToggle("maritimeBoundaries", next)}
        />
        <Toggle
          title="Show restricted areas"
          info={
            <SetupInfoPopover
              title="Show restricted areas"
              detail="Regulatory areas: restricted area, caution area, dumping ground, cargo transshipment area and military practice area (RESARE, CTNARE, DMPGRD, CTSARE, MIPARE). Off hides those classes on the linework and point marks; their labels follow the Text & Symbols groups."
            />
          }
          checked={toggles.restrictedAreas}
          onChange={(next) => setToggle("restrictedAreas", next)}
        />
      </ToggleList>

      <ToggleList label="Cautionary notes, seabed and data quality">
        <Toggle
          title="Show cautionary notes"
          info={
            <SetupInfoPopover
              title="Show cautionary notes"
              detail="The measured cautionary-note marks (M_NPUB — S-57 Cautionary Notes), the most common point symbol in the installed corpus."
            />
          }
          checked={toggles.cautionaryNotes}
          onChange={(next) => setToggle("cautionaryNotes", next)}
        />
        <Toggle
          title="Show seabed features"
          info={
            <SetupInfoPopover
              title="Show seabed features"
              detail="Seabed nature and growth: seabed area, weed or kelp, marine farm or culture and silo or tank (SBDARE, WEDKLP, MARCUL, SILTNK). This gates the drawn marks only — the mud / sand / clay labels are seabed-nature text and stay under Text & Symbols → Other text (text_other)."
            />
          }
          checked={toggles.seabedFeatures}
          onChange={(next) => setToggle("seabedFeatures", next)}
        />
        <Toggle
          title="Show data accuracy notes"
          info={
            <SetupInfoPopover
              title="Show data accuracy notes"
              detail="The quality-of-data and sounding-datum marks (M_QUAL, M_SDAT)."
            />
          }
          checked={toggles.dataAccuracyNotes}
          onChange={(next) => setToggle("dataAccuracyNotes", next)}
        />
      </ToggleList>
      <p className="ui-hint">
        These switches gate <strong>geometry only</strong> — the linework and point marks. Chart
        text is governed by Text &amp; Symbols: the mud / sand / clay seabed labels, light
        descriptions and names keep their own switches (seabed nature is{" "}
        <code>Other text</code> / <code>text_other</code>).
      </p>

      <ToggleList label="Cables and pipelines">
        <Toggle
          title="Show cables"
          info={
            <SetupInfoPopover
              title="Show cables"
              detail="Submarine and overhead cables (CBLSUB / CBLOHD). Independent of the pipeline switch; off hides them by paint opacity, so a cable stays clickable for the inspector."
            />
          }
          checked={toggles.cables}
          onChange={(next) => setToggle("cables", next)}
        />
        <Toggle
          title="Show pipelines"
          info={
            <SetupInfoPopover
              title="Show pipelines"
              detail="Pipeline linework and fills (PIPSOL / PIPARE). Independent of the cable switch; off hides them by paint opacity, so a pipeline stays clickable for the inspector. The SEGMENT legends stay suppressed either way."
            />
          }
          checked={toggles.pipelines}
          onChange={(next) => setToggle("pipelines", next)}
        />
        <Toggle
          title="Allow utilities in Display Base"
          info={
            <SetupInfoPopover
              title="Allow utilities in Display Base"
              detail="Display Base drops the pipeline and cable classes. On admits them back to Base so they can be inspected there; the two switches above still decide what is painted."
            />
          }
          checked={toggles.allowBaseUtilities}
          onChange={(next) => setToggle("allowBaseUtilities", next)}
        />
      </ToggleList>

      <ToggleList label="Light sectors">
        <Toggle
          title="Full light-sector lines"
          info={
            <SetupInfoPopover
              title="Full light-sector lines"
              detail="Extend light-sector arcs to the light's nominal range. Persisted, but a no-op today: the tiles bake the arcs and a style expression cannot lengthen them."
            />
          }
          checked={toggles.fullSectorLines}
          onChange={(next) => setToggle("fullSectorLines", next)}
        />
      </ToggleList>
    </div>
  );
}

export default SetupChartFeaturesSection;
