import {
  BRIGHTNESS_PERCENT_MAX,
  BRIGHTNESS_PERCENT_MIN,
  BRIGHTNESS_PERCENT_STEP,
  brightnessRange,
  withScheme,
  type ChartDisplay,
} from "../chartPalette";
import type { ChartPreset } from "../chartPreset";
import type { DisplayCategory } from "../types";
import { SetupInfoPopover } from "./SetupInfoPopover";
import { RadioGroup, Slider, Toggle, ToggleList, type RadioOption } from "./ui";

/**
 * SetupDisplaySection.tsx — the wired **Display** section of `SetupDrawer`.
 *
 * The brightness dimmer and the S-52 **display category** live here; `ChartDisplay` itself is owned
 * by `App.tsx` (persisted in `AppSettings`, and the scheme derives the UI theme), the preset
 * (`chartPreset`) is derived from the persisted settings record the same way, and `ChartView` owns
 * the paint-only effect and the archive-change `jumpTo`, so these controls cannot move the map (M1).
 *
 * The Day / Dusk / Night scheme is the drawer's **theme selector preview buttons**, mounted by
 * `SetupDrawer` directly below the four-tab Charts strip (Rule 7 §8) — one preview button per S-52
 * palette, so the scheme stays visible whichever Charts tab is open.  This section keeps the
 * brightness dimmer that the scheme clamps, and its explanation lives in the slider's `hint`.
 *
 * The slider floor is `BRIGHTNESS_PERCENT_MIN` (35%) — the chart dims but never to black — and
 * `withScheme` is the single clamp.  Night is already the dimmest S-52 table, so `brightnessRange`
 * is the no-op `{1,1}`: the slider is disabled at 100% and the note says why.  `Alt+Shift+B`
 * restores 100% brightness from anywhere on the chart; the shortcut is documented here, in the
 * section the operator is already looking at.
 *
 * The display category is the S-52 Base / Standard / Other filter (`chartPreset`): Base is
 * always drawn — it is the chart's essentials — and Standard / Other add detail on top of it.  It is
 * a **segmented-button** choice (`RadioGroup variant="segment"` — equal-width tiles, no radio
 * circles, the orange `--segment-active-bg` selected state), and its explanation is the caption
 * row's `ⓘ` disclosure rather than an inline paragraph (Rule 7 §8).
 *
 * The map-chrome switch — the bottom-right `+` / `−` zoom buttons (`chart_zoom_controls`) — also
 * lives here: it is what the chart surface shows, not a chart's own data.  It is the control the
 * Settings window's Appearance pane used to carry; the drawer is the single source of truth for
 * chart operations.  The wheel, the keyboard `+`/`−` and the HUD readout stay available when the
 * buttons are hidden.
 */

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
        variant="segment"
        caption="Display category"
        help={
          <SetupInfoPopover
            title="Display category"
            detail="Base is always drawn: land, depth areas and contours, soundings, aids to navigation and hazards. Standard adds routeing measures, fairways, anchorages, pipelines, restricted areas and chart text. Other adds the remaining detail. The chart rebuilds when the category changes."
          />
        }
        value={preset.category}
        options={CATEGORY_OPTIONS}
        onChange={(category) => onPresetChange({ ...preset, category })}
      />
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
