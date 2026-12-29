/**
 * RouteDefaultsFields.tsx — the shared editor for the operator's route defaults.
 *
 * Used in two places and owned by neither: the **New route** dialog (the values a new route is
 * created with) and the **Route Defaults** sheet opened from the Route Details hamburger menu.
 * Four bounded numbers plus the waypoint symbol, built from the approved primitives only; text in
 * and text out, so the caller owns parsing (`parseRouteBuildDefaults` in `src/route.ts`).
 */
import { useEffect, useState } from "react";

import { WAYPOINT_SYMBOLS, waypointSymbolGlyph, type RouteBuildDefaultsText } from "../route";
import { Combobox, Input } from "./ui";

const SYMBOL_OPTIONS = WAYPOINT_SYMBOLS.map((value) => ({
  value,
  label: `${waypointSymbolGlyph(value)} ${value}`,
}));

/** The option label for a stored symbol id (the Combobox reads the label, not the value). */
function symbolLabel(id: string): string {
  return SYMBOL_OPTIONS.find((option) => option.value === id)?.label ?? id;
}

export interface RouteDefaultsFieldsProps {
  value: RouteBuildDefaultsText;
  onChange: (next: RouteBuildDefaultsText) => void;
}

export function RouteDefaultsFields({ value, onChange }: RouteDefaultsFieldsProps) {
  const [symbolText, setSymbolText] = useState(symbolLabel(value.wpSymbol));
  // The form is re-seeded when the dialog reopens (or the defaults change underneath it).
  useEffect(() => {
    setSymbolText(symbolLabel(value.wpSymbol));
  }, [value.wpSymbol]);

  return (
    <div className="route-defaults">
      <div className="route-defaults__pair">
        <Input
          label="Speed (kn)"
          title="The planned speed of a new route and the leg speed a dropped waypoint starts with"
          inputSize="sm"
          mono
          value={value.speedKn}
          onChange={(event) => onChange({ ...value, speedKn: event.target.value })}
        />
        <Input
          label="Turn radius (nm)"
          title="The turn radius stamped on a waypoint dropped or inserted in Route-Builder mode"
          inputSize="sm"
          mono
          value={value.turnRadiusNm}
          onChange={(event) => onChange({ ...value, turnRadiusNm: event.target.value })}
        />
      </div>
      <div className="route-defaults__pair">
        <Input
          label="XTD port (nm)"
          title="The port cross-track limit stamped on a dropped waypoint"
          inputSize="sm"
          mono
          value={value.xtdPortNm}
          onChange={(event) => onChange({ ...value, xtdPortNm: event.target.value })}
        />
        <Input
          label="XTD stbd (nm)"
          title="The starboard cross-track limit stamped on a dropped waypoint"
          inputSize="sm"
          mono
          value={value.xtdStbdNm}
          onChange={(event) => onChange({ ...value, xtdStbdNm: event.target.value })}
        />
      </div>
      <Combobox
        label="WP symbol"
        value={symbolText}
        onValueChange={setSymbolText}
        selectedValue={value.wpSymbol}
        options={SYMBOL_OPTIONS}
        onSelect={(next) => onChange({ ...value, wpSymbol: next })}
        emptyMessage="Pick one of the listed symbols."
      />
    </div>
  );
}

export default RouteDefaultsFields;
