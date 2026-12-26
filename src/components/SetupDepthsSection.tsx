import { useEffect, useState } from "react";

import {
  DEPTH_CONTOUR_LIMITS,
  normalizeDepthContours,
  type ChartPreset,
  type DepthContours,
} from "../chartPreset";
import { SetupInfoPopover } from "./SetupInfoPopover";
import { Input, Toggle, ToggleList } from "./ui";

/**
 * SetupDepthsSection.tsx — the wired **Depths & Bathymetry** tab of the `Charts` module.
 *
 * The S-52 depth options: the **depth shading** (2 or 4 shades of water) and the three **contour
 * thresholds** (shallow, safety, deep — metres).  The sounding **unit** is not here: `units_depth`
 * (which is also the preset's sounding unit) is set in the drawer's **Vessel & Resources → Units**
 * surface, the one place units live, so it is not repeated as a second control.
 *
 * **Control ergonomics.**  Depth shading is a two-choice option, so it is a compact `Toggle` row
 * whose `state` slot prints the value in effect (`(4 shades)` / `(2 shades)`) — not a radio row —
 * and its explanation lives behind the row's `ⓘ` `SetupInfoPopover`.  Each threshold is an `Input`
 * whose explanation is the field's `help` disclosure, so the tab reads as three short labels.
 *
 * The preset is owned by `App.tsx` (derived from the persisted settings record) and handed down as
 * props, so this section never moves the map and never holds state of its own beyond the contour
 * drafts: each threshold is a controlled numeric draft that commits on blur or Enter, `normalize`
 * keeps the shallow ≤ safety ≤ deep order, and Rust clamps the authoritative value on save — the
 * save reply is adopted by the shell, so the fields show what really persisted.
 */

/** The printed form of a shade count — the row's `state` slot reads the value in effect. */
function shadeLabel(shades: number): string {
  return shades === 2 ? "2 shades" : "4 shades";
}

const CONTOUR_FIELDS: ReadonlyArray<{ key: keyof DepthContours; label: string; detail: string }> = [
  {
    key: "shallow",
    label: "Shallow contour (m)",
    detail: `Depths shallower than this are the shallowest tint. Chart metres (${DEPTH_CONTOUR_LIMITS.min}–${DEPTH_CONTOUR_LIMITS.max} m), always kept shallow ≤ safety ≤ deep — a deeper shallow contour raises the safety contour with it.`,
  },
  {
    key: "safety",
    label: "Safety contour (m)",
    detail:
      "Mid/deep tint boundary and the emphasised contour: it is drawn solid and heavier than the other contours.",
  },
  {
    key: "deep",
    label: "Deep contour (m)",
    detail: "At or deeper than this the water is the sea background.",
  },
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
}

export function SetupDepthsSection({ preset, onPresetChange }: SetupDepthsSectionProps) {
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

  return (
    <div className="ui-stack">
      <ToggleList label="Depth shading">
        <Toggle
          title="Depth shading"
          state={`(${shadeLabel(preset.shades)})`}
          info={
            <SetupInfoPopover
              title="Depth shading"
              detail="On: four shades — the water tint steps on all three contours (shallow → mid → deep → sea). Off: two shades — the shallow band below the shallow contour and the sea background above it."
            />
          }
          checked={preset.shades === 4}
          onChange={(next) => onPresetChange({ ...preset, shades: next ? 4 : 2 })}
        />
      </ToggleList>
      {CONTOUR_FIELDS.map((field) => (
        <Input
          key={field.key}
          label={field.label}
          help={<SetupInfoPopover title={field.label} detail={field.detail} />}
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
        />
      ))}
    </div>
  );
}

export default SetupDepthsSection;
