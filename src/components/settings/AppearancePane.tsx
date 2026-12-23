/**
 * Appearance — the chart display scheme (which also sets the application theme) and the map-chrome
 * preferences.
 *
 * The scheme (Day / Dusk / Night) is the one persisted display preference: Rust derives `theme`
 * from `chart_scheme` (Day → light, Dusk/Night → dark), and the hint beside the control states
 * that mapping.  Units live in the drawer's **Units** section — the one Units surface — so this
 * pane no longer repeats them.  One of the panes under `src/components/settings/`, reached through
 * the section barrel.
 */

import type { ColorScheme } from "../../chartPalette";
import type { Theme } from "../../types";
import { useEffect, useState } from "react";
import { Badge, Input, RadioGroup, Toggle, ToggleList, type RadioOption } from "../ui";
import { PaneHead, type PaneProps } from "./parts";

const SCHEME_OPTIONS: ReadonlyArray<RadioOption<ColorScheme>> = [
  { value: "day", label: "Day" },
  { value: "dusk", label: "Dusk" },
  { value: "night", label: "Night" },
];

export function AppearancePane({
  theme,
  chartScheme,
  staleAfterDays,
  conversionAuto,
  zoomControls,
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
        <p className="ui-hint">
          Distance, depth, speed and sounding rounding are set in the chart&apos;s setup drawer —
          open <strong>Units</strong> from the chart rail. This window keeps the display scheme and
          the map-chrome preferences.
        </p>
      </div>
    </>
  );
}
