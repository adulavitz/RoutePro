import {
  BRIGHTNESS_PERCENT_MAX,
  BRIGHTNESS_PERCENT_MIN,
  BRIGHTNESS_PERCENT_STEP,
  brightnessRange,
  withScheme,
  type ChartDisplay,
  type ColorScheme,
} from "../chartPalette";
import type { ChartPreset } from "../chartPreset";
import type { DisplayCategory } from "../types";
import { SetupInfoPopover } from "./SetupInfoPopover";
import { RadioGroup, Slider, Toggle, ToggleList, type RadioOption } from "./ui";

/**
 * SetupDisplaySection.tsx — the wired **Display** section of `SetupDrawer`.
 *
 * The S-52 Day / Dusk / Night choice, the brightness dimmer and the **display category** live
 * here; `ChartDisplay` itself is owned by `App.tsx` (persisted in `AppSettings`, and the scheme
 * derives the UI theme), the preset (`chartPreset`) is derived from the persisted settings
 * record the same way, and `ChartView` owns the paint-only effect and the archive-change `jumpTo`,
 * so these controls cannot move the map (M1).
 *
 * The slider floor is `BRIGHTNESS_PERCENT_MIN` (35%) — the chart dims but never to black — and
 * `withScheme` is the single clamp.  Night is already the dimmest S-52 table, so `brightnessRange`
 * is the no-op `{1,1}`: the slider is disabled at 100% and the note says why.  `Alt+Shift+B`
 * restores 100% brightness from anywhere on the chart; the shortcut is documented here, in the
 * section the operator is already looking at.
 *
 * The scheme is also the application theme control: Day uses the light UI theme, Dusk and Night
 * use the dark one (`themeForScheme` in `src/chartPalette.ts`; Rust derives the persisted `theme`
 * from `chart_scheme`).  The hint below the radios says so.
 *
 * The display category is the S-52 Base / Standard / Other filter (`chartPreset`): Base is
 * always drawn — it is the chart's essentials — and Standard / Other add detail on top of it.
 *
 * The map-chrome switch — the bottom-right `+` / `−` zoom buttons (`chart_zoom_controls`) — also
 * lives here: it is what the chart surface shows, not a chart's own data.  It is the control the
 * Settings window's Appearance pane used to carry; the drawer is the single source of truth for
 * chart operations.  The wheel, the keyboard `+`/`−` and the HUD readout stay available when the
 * buttons are hidden.
 */

const SCHEME_OPTIONS: ReadonlyArray<RadioOption<ColorScheme>> = [
  { value: "day", label: "Day" },
  { value: "dusk", label: "Dusk" },
  { value: "night", label: "Night" },
];

const CATEGORY_OPTIONS: ReadonlyArray<RadioOption<DisplayCategory>> = [
  { value: "display_base", label: "Base" },
  { value: "display_standard", label: "Standard" },
  { value: "display_other", label: "Other" },
];

export interface SetupDisplaySectionProps {
  display: ChartDisplay;
  onDisplayChange: (next: ChartDisplay) => void;
  /** The persisted S-52 preset — this section edits its display category only. */
  preset: ChartPreset;
  onPresetChange: (next: ChartPreset) => void;
  /** Persisted `chart_zoom_controls`: show the bottom-right `+` / `−` buttons on the chart. */
  zoomControls: boolean;
  /** Persists the next zoom-buttons visibility. */
  onZoomControlsChange: (next: boolean) => void;
}

export function SetupDisplaySection({
  display,
  onDisplayChange,
  preset,
  onPresetChange,
  zoomControls,
  onZoomControlsChange,
}: SetupDisplaySectionProps) {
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
      <p className="ui-hint">
        The scheme also sets the application theme — Day uses light chrome, Dusk and Night use dark
        chrome.
      </p>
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
      <RadioGroup<DisplayCategory>
        name="chart-display-category"
        label="Display category"
        value={preset.category}
        options={CATEGORY_OPTIONS}
        onChange={(category) => onPresetChange({ ...preset, category })}
      />
      <p className="ui-hint">
        Base is always drawn: land, depth areas and contours, soundings, aids to navigation and
        hazards. Standard adds routeing measures, fairways, anchorages, pipelines, restricted areas
        and chart text. Other adds the remaining detail. The chart rebuilds when the category
        changes.
      </p>
      <ToggleList label="Map controls">
        <Toggle
          title="Show zoom buttons"
          info={
            <SetupInfoPopover
              title="Show zoom buttons"
              detail="Show the circular + and − buttons in the bottom-right corner of the chart. Off hides them; the wheel, keyboard +/− and the HUD zoom readout stay available."
            />
          }
          checked={zoomControls}
          onChange={onZoomControlsChange}
        />
      </ToggleList>
    </div>
  );
}

export default SetupDisplaySection;
