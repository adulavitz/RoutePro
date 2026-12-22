import { useEffect, useState } from "react";

import {
  DEPTH_CONTOUR_LIMITS,
  DEPTH_SHADE_MODES,
  normalizeDepthContours,
  type ChartPreset,
  type DepthContours,
} from "../chartPreset";
import type { DepthUnit } from "../types";
import { Input, RadioGroup, Toggle, ToggleList, type RadioOption } from "./ui";

/**
 * SetupDepthsSection.tsx — the wired **Depths** section of `SetupDrawer`.
 *
 * The S-52 depth options: the **depth shading** (2 or 4 shades of water), the three **contour
 * thresholds** (shallow, safety, deep — metres) and the **sounding unit** quick toggle (metres or
 * feet, the same persisted `units_depth` the Settings window's Appearance pane edits).
 *
 * The preset is owned by `App.tsx` (derived from the persisted settings record) and handed down as
 * props, so this section never moves the map and never holds state of its own beyond the contour
 * drafts: each threshold is a controlled numeric draft that commits on blur or Enter, `normalize`
 * keeps the shallow ≤ safety ≤ deep order, and Rust clamps the authoritative value on save — the
 * save reply is adopted by the shell, so the fields show what really persisted.
 *
 * The sounding unit affects the operator readouts only (the status strip's unit and the
 * click-to-inspect depths); the chart's own sounding labels stay in the archive's unit.
 */

/** Radio values are strings; the setting is the number 2 or 4 (`DepthShades`). */
type ShadeChoice = "2" | "4";

const SHADE_OPTIONS: ReadonlyArray<RadioOption<ShadeChoice>> = DEPTH_SHADE_MODES.map((shades) => ({
  value: String(shades) as ShadeChoice,
  label: shades === 2 ? "2 shades" : "4 shades",
}));

const CONTOUR_FIELDS: ReadonlyArray<{ key: keyof DepthContours; label: string; hint: string }> = [
  { key: "shallow", label: "Shallow contour (m)", hint: "Depths shallower than this are the shallowest tint." },
  { key: "safety", label: "Safety contour (m)", hint: "Mid/deep tint boundary and the emphasised contour." },
  { key: "deep", label: "Deep contour (m)", hint: "At or deeper than this the water is the sea background." },
];

/** A numeric contour string, or null when the text is not a usable number. */
function parseContourText(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

export interface SetupDepthsSectionProps {
  preset: ChartPreset;
  onPresetChange: (next: ChartPreset) => void;
  depthUnit: DepthUnit;
  onDepthUnitChange: (next: DepthUnit) => void;
}

export function SetupDepthsSection({
  preset,
  onPresetChange,
  depthUnit,
  onDepthUnitChange,
}: SetupDepthsSectionProps) {
  const [drafts, setDrafts] = useState<Record<keyof DepthContours, string>>({
    shallow: String(preset.contours.shallow),
    safety: String(preset.contours.safety),
    deep: String(preset.contours.deep),
  });

  // The persisted record is authoritative (Rust clamps and re-orders); mirror it back into the
  // fields whenever it moves — a saved correction replaces a rejected draft.
  useEffect(() => {
    setDrafts({
      shallow: String(preset.contours.shallow),
      safety: String(preset.contours.safety),
      deep: String(preset.contours.deep),
    });
  }, [preset.contours.shallow, preset.contours.safety, preset.contours.deep]);

  /** Commits one contour field; a typo restores the persisted value instead of saving a guess. */
  function commitContour(key: keyof DepthContours): void {
    const parsed = parseContourText(drafts[key]);
    if (parsed === null) {
      setDrafts((previous) => ({ ...previous, [key]: String(preset.contours[key]) }));
      return;
    }
    if (parsed === preset.contours[key]) {
      // Already the persisted value: canonicalise the text ("10.0" → "10") and save nothing.
      setDrafts((previous) => ({ ...previous, [key]: String(parsed) }));
      return;
    }
    const contours = normalizeDepthContours({ ...preset.contours, [key]: parsed });
    onPresetChange({ ...preset, contours });
  }

  const shades: ShadeChoice = preset.shades === 2 ? "2" : "4";

  return (
    <div className="ui-stack">
      <RadioGroup<ShadeChoice>
        name="chart-depth-shading"
        label="Depth shading"
        value={shades}
        options={SHADE_OPTIONS}
        onChange={(choice) => onPresetChange({ ...preset, shades: choice === "2" ? 2 : 4 })}
      />
      <p className="ui-hint">
        Four shades step the water tint on all three contours (shallow → mid → deep → sea); two
        shades keep the shallow band below the shallow contour and the sea background above it.
      </p>
      {CONTOUR_FIELDS.map((field) => (
        <Input
          key={field.key}
          label={field.label}
          inputMode="decimal"
          mono
          value={drafts[field.key]}
          onChange={(event) =>
            setDrafts((previous) => ({ ...previous, [field.key]: event.target.value }))
          }
          onBlur={() => commitContour(field.key)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              commitContour(field.key);
            }
          }}
          hint={field.hint}
        />
      ))}
      <p className="ui-hint">
        Thresholds are chart metres ({DEPTH_CONTOUR_LIMITS.min}–{DEPTH_CONTOUR_LIMITS.max} m) and
        always keep shallow ≤ safety ≤ deep — a deeper shallow contour raises the safety contour
        with it. The contour at the safety threshold is drawn solid and heavier.
      </p>
      <ToggleList label="Sounding readouts">
        <Toggle
          title="Soundings in feet"
          description="On: the sounding readouts convert chart metres to feet. Off: they stay in metres. The chart's own sounding labels stay in the archive's unit."
          checked={depthUnit === "ft"}
          onChange={(next) => onDepthUnitChange(next ? "ft" : "m")}
        />
      </ToggleList>
    </div>
  );
}

export default SetupDepthsSection;
