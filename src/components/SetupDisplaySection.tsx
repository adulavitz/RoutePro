import {
  BRIGHTNESS_PERCENT_MAX,
  BRIGHTNESS_PERCENT_MIN,
  BRIGHTNESS_PERCENT_STEP,
  brightnessRange,
  withScheme,
  type ChartDisplay,
  type ColorScheme,
} from "../chartPalette";
import { RadioGroup, Slider, type RadioOption } from "./ui";

/**
 * SetupDisplaySection.tsx — the wired **Display** section of `SetupDrawer`.
 *
 * The S-52 Day / Dusk / Night choice and the brightness dimmer live here; `ChartDisplay` itself
 * stays in `ChartView`, which owns the paint-only effect and the archive-change `jumpTo`, so these
 * controls cannot move the map (M1).
 *
 * The slider floor is `BRIGHTNESS_PERCENT_MIN` (35%) — the chart dims but never to black — and
 * `withScheme` is the single clamp.  Night is already the dimmest S-52 table, so `brightnessRange`
 * is the no-op `{1,1}`: the slider is disabled at 100% and the note says why.  `Alt+Shift+B`
 * restores 100% brightness from anywhere on the chart; the shortcut is documented here, in the
 * section the operator is already looking at.
 */

const SCHEME_OPTIONS: ReadonlyArray<RadioOption<ColorScheme>> = [
  { value: "day", label: "Day" },
  { value: "dusk", label: "Dusk" },
  { value: "night", label: "Night" },
];

export interface SetupDisplaySectionProps {
  display: ChartDisplay;
  onDisplayChange: (next: ChartDisplay) => void;
}

export function SetupDisplaySection({ display, onDisplayChange }: SetupDisplaySectionProps) {
  const range = brightnessRange(display.scheme);
  const brightnessLocked = range.min === range.max;

  return (
    <div className="ui-stack">
      <RadioGroup<ColorScheme>
        name="chart-scheme"
        label="Chart colour scheme"
        value={display.scheme}
        options={SCHEME_OPTIONS}
        onChange={(scheme) => onDisplayChange(withScheme(scheme, display.brightness))}
      />
      <Slider
        label="Brightness"
        value={Math.round(display.brightness * 100)}
        min={BRIGHTNESS_PERCENT_MIN}
        max={BRIGHTNESS_PERCENT_MAX}
        step={BRIGHTNESS_PERCENT_STEP}
        formatValue={(percent) => `${percent}%`}
        disabled={brightnessLocked}
        onChange={(percent) => onDisplayChange(withScheme(display.scheme, percent / 100))}
        hint={`Floor ${BRIGHTNESS_PERCENT_MIN}% — the chart never dims to black. Alt+Shift+B restores 100% at any time.`}
      />
      {display.scheme === "night" ? (
        <p className="ui-hint">
          Night is already the dimmest S-52 palette — brightness is held at 100%.
        </p>
      ) : null}
    </div>
  );
}

export default SetupDisplaySection;
