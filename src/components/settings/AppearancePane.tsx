/**
 * Appearance — the chart display scheme, which also sets the application theme.
 *
 * The scheme (Day / Dusk / Night) is the one persisted display preference: Rust derives `theme`
 * from `chart_scheme` (Day → light, Dusk/Night → dark), and the hint beside the control states
 * that mapping.  One of the panes under `src/components/settings/`, reached through the section
 * barrel.
 */

import type { ColorScheme } from "../../chartPalette";
import type { Theme } from "../../types";
import { Badge, RadioGroup, type RadioOption } from "../ui";
import { PaneHead, type PaneProps } from "./parts";

const SCHEME_OPTIONS: ReadonlyArray<RadioOption<ColorScheme>> = [
  { value: "day", label: "Day" },
  { value: "dusk", label: "Dusk" },
  { value: "night", label: "Night" },
];

export function AppearancePane({
  theme,
  chartScheme,
  onChange,
  saving,
}: {
  theme: Theme;
  chartScheme: ColorScheme;
  onChange: PaneProps["onChange"];
  saving: boolean;
}) {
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
    </>
  );
}
