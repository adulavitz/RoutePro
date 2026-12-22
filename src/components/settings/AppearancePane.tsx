/**
 * Appearance — the chart display scheme (which also sets the application theme), the map-chrome
 * preferences and the mariner display units.
 *
 * The scheme (Day / Dusk / Night) is the one persisted display preference: Rust derives `theme`
 * from `chart_scheme` (Day → light, Dusk/Night → dark), and the hint beside the control states
 * that mapping.  The unit choices are readouts only — a chart depth is encoded in metres and the
 * soundings readouts convert; the unit identifiers are validated in Rust (`DISTANCE_UNITS`,
 * `DEPTH_UNITS`, `SPEED_UNITS`).  One of the panes under `src/components/settings/`, reached
 * through the section barrel.
 */

import type { ColorScheme } from "../../chartPalette";
import type { DepthUnit, DistanceUnit, SpeedUnit, Theme } from "../../types";
import { useEffect, useState } from "react";
import { Badge, Input, RadioGroup, Toggle, ToggleList, type RadioOption } from "../ui";
import { PaneHead, type PaneProps } from "./parts";

const SCHEME_OPTIONS: ReadonlyArray<RadioOption<ColorScheme>> = [
  { value: "day", label: "Day" },
  { value: "dusk", label: "Dusk" },
  { value: "night", label: "Night" },
];

const DISTANCE_OPTIONS: ReadonlyArray<RadioOption<DistanceUnit>> = [
  { value: "nm", label: "Nautical miles (nm)" },
  { value: "km", label: "Kilometres (km)" },
];

const DEPTH_OPTIONS: ReadonlyArray<RadioOption<DepthUnit>> = [
  { value: "m", label: "Metres (m)" },
  { value: "ft", label: "Feet (ft)" },
];

const SPEED_OPTIONS: ReadonlyArray<RadioOption<SpeedUnit>> = [
  { value: "kt", label: "Knots (kt)" },
  { value: "kmh", label: "Kilometres per hour (km/h)" },
];

export function AppearancePane({
  theme,
  chartScheme,
  staleAfterDays,
  conversionAuto,
  zoomControls,
  distanceUnit,
  depthUnit,
  speedUnit,
  roundSoundings,
  onChange,
  saving,
}: {
  theme: Theme;
  chartScheme: ColorScheme;
  /** The persisted `chart_stale_after_days` preference (0 disables the stale flag). */
  staleAfterDays: number;
  /** The persisted `chart_conversion_auto` preference (false = manual, visible log). */
  conversionAuto: boolean;
  /** The persisted `chart_zoom_controls` preference (show the bottom-right `+` / `−` buttons). */
  zoomControls: boolean;
  /** The persisted `units_distance` preference. */
  distanceUnit: DistanceUnit;
  /** The persisted `units_depth` preference — the unit the sounding readouts speak. */
  depthUnit: DepthUnit;
  /** The persisted `units_speed` preference. */
  speedUnit: SpeedUnit;
  /** The persisted `round_soundings` preference. */
  roundSoundings: boolean;
  onChange: PaneProps["onChange"];
  saving: boolean;
}) {
  // A controlled numeric draft: the field never rewrites what is being typed; Rust clamps the
  // value on save and the authoritative reply is adopted by the window.
  const [staleDraft, setStaleDraft] = useState(String(staleAfterDays));
  useEffect(() => {
    setStaleDraft(String(staleAfterDays));
  }, [staleAfterDays]);

  function commitStale(): void {
    const trimmed = staleDraft.trim();
    if (!/^\d+$/.test(trimmed)) {
      // Digits only: "12abc" is a typo, not 12 days — the field restores the persisted value.
      setStaleDraft(String(staleAfterDays));
      return;
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (parsed !== staleAfterDays) onChange({ chart_stale_after_days: parsed });
  }

  return (
    <>
      <PaneHead
        title="Appearance"
        subtitle="The chart display scheme sets the chart palette, both windows and the native window chrome."
      />
      <div className="ui-field">
        <span className="ui-label">Chart display scheme</span>
        <RadioGroup<ColorScheme>
          name="settings-chart-scheme"
          label="Chart display scheme"
          value={chartScheme}
          options={SCHEME_OPTIONS}
          disabled={saving}
          onChange={(scheme) => onChange({ chart_scheme: scheme })}
        />
        <div className="ui-cluster">
          <Badge variant="info" pill>
            {theme === "light" ? "Light chrome" : "Dark chrome"}
          </Badge>
        </div>
        <p className="ui-hint">
          Day uses the light UI theme; Dusk and Night use the dark theme. Night is already the
          dimmest S-52 palette, so brightness is held at 100% there. The preference is persisted in
          Rust, so a restart comes back in the chosen scheme and the native title bar follows it in
          both windows.
        </p>
      </div>
      <div className="ui-field">
        <Input
          label="Catalog staleness (days)"
          inputMode="numeric"
          mono
          value={staleDraft}
          disabled={saving}
          onChange={(event) => setStaleDraft(event.target.value)}
          onBlur={commitStale}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              commitStale();
            }
          }}
          hint="Days before a catalog entry is flagged stale in the chart catalog. 0 turns the flag off; nothing checks it unless the catalog is opened."
        />
      </div>
      <div className="ui-field">
        <span className="ui-label">Map controls</span>
        <ToggleList label="Map controls">
          <Toggle
            title="Show zoom buttons"
            description="Show the circular + and − buttons in the bottom-right corner of the chart. Off hides them; the wheel, keyboard +/− and the HUD zoom readout stay available."
            checked={zoomControls}
            disabled={saving}
            onChange={(next) => onChange({ chart_zoom_controls: next })}
          />
        </ToggleList>
      </div>
      <div className="ui-field">
        <span className="ui-label">ENC conversion</span>
        <ToggleList label="ENC bundle conversion">
          <Toggle
            title="Convert downloaded bundles automatically"
            description="Off: open the conversion modal manually and watch the live log. On: start conversion right after a bundle download (the log stays visible during bring-up)."
            checked={conversionAuto}
            disabled={saving}
            onChange={(next) => onChange({ chart_conversion_auto: next })}
          />
        </ToggleList>
      </div>
      <div className="ui-field">
        <span className="ui-label">Display units</span>
        <RadioGroup<DistanceUnit>
          name="settings-units-distance"
          label="Distance unit"
          value={distanceUnit}
          options={DISTANCE_OPTIONS}
          disabled={saving}
          onChange={(next) => onChange({ units_distance: next })}
        />
        <RadioGroup<DepthUnit>
          name="settings-units-depth"
          label="Depth and sounding unit"
          value={depthUnit}
          options={DEPTH_OPTIONS}
          disabled={saving}
          onChange={(next) => onChange({ units_depth: next })}
        />
        <RadioGroup<SpeedUnit>
          name="settings-units-speed"
          label="Speed unit"
          value={speedUnit}
          options={SPEED_OPTIONS}
          disabled={saving}
          onChange={(next) => onChange({ units_speed: next })}
        />
        <p className="ui-hint">
          The depth unit sets what the sounding readouts speak: the status bar states it and the
          chart feature inspector converts each depth (S-57 encodes chart depths in metres). The
          chart&apos;s own sounding labels stay in the archive&apos;s unit; distance and speed are
          persisted for the readouts that use them.
        </p>
      </div>
      <div className="ui-field">
        <span className="ui-label">Sounding readouts</span>
        <ToggleList label="Sounding readouts">
          <Toggle
            title="Round soundings"
            description="Round each sounding readout to a whole display unit — for example 12.3 m becomes 12 m, or 40.4 ft becomes 40 ft. Off keeps the chart's own precision (feet are trimmed to one decimal)."
            checked={roundSoundings}
            disabled={saving}
            onChange={(next) => onChange({ round_soundings: next })}
          />
        </ToggleList>
      </div>
    </>
  );
}
