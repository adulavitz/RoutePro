import { useEffect, useState } from "react";

import type {
  DepthUnit,
  DistanceUnit,
  SpeedUnit,
  UnitPlaceholderSettings,
} from "../types";
import { SetupInfoPopover } from "./SetupInfoPopover";
import { Combobox, Toggle, ToggleList } from "./ui";

/**
 * SetupUnitsSection.tsx — the wired **Units** section of `SetupDrawer`, and the **single** place
 * units and unit-shaped navigation preferences are set in this application.
 *
 * **Active first.**  The four preferences that already drive something are at the top:
 * `units_distance`, `units_depth` (the S-52 preset's sounding unit — it converts the chart's own
 * sounding and contour labels, the status-bar unit and the click-to-inspect depths),
 * `units_speed` and `round_soundings`.
 *
 * **Control shape (2 options → toggle, 3+ → select).**  A two-option unit is a compact `Toggle`
 * row — the same "Switch 12" slider every other drawer preference uses — titled `<Setting>` with
 * the **value in effect** in the `state` slot right beside it: `Distance (nm)` / `Distance (km)`,
 * `Height (m)` / `Height (ft)`, `Time format (24h)` / `Time format (AM/PM)`.  The parenthetical
 * takes the accent text role while the switch is on and the muted role while it is off
 * (`ui-toggle__state` in `ui.css`), so the row states what is active without opening its popover,
 * and the `info` popover still spells both options out.  A vocabulary of **three or more** options
 * is a `Combobox` (the curated select) — never a radio row and never a toggle; the two
 * three-option vocabularies (`units_wind_speed`, `position_format`) are selects below.
 * `round_soundings` stays a plain `Toggle` (a boolean, not a choice of unit — no state slot).
 *
 * **Saved for future readouts.**  The eleven fields under the active units — `units_height`,
 * `units_temperature`, `units_pressure`, `units_fuel`, `date_format`, `time_format`, `time_zone`,
 * `bearing_mode` and `sailing_calc` as toggles, `units_wind_speed` and `position_format` as
 * selects — are persisted in `settings.json` and validated in Rust (typed defaults; an unknown
 * identifier falls back to its vocabulary's first entry).  No chart, weather or route display
 * consumes them yet, so the controls are **interactive and honest**: changing one saves it and
 * draws nothing, and the note under the group says exactly that — the group heading says "Saved
 * for future readouts" rather than pretending they already drive a readout.  The legacy free-text
 * `meteorology_units` slot stays in the record for compatibility and is named in the note rather
 * than shown as a control.
 *
 * The section performs no data access (Rules 1/2/11): the values and their change handlers arrive
 * from `App.tsx` through `ChartView` in one `SetupUnits` object.  The only local state is a
 * select's filter text (the `UnitConverterModal` pattern) — the saved record stays the single
 * source of truth, and only a committed option is written.
 */

/**
 * The printed form of each speed identifier — the row's parenthetical reads `(km/h)`, not
 * `(kmh)`, because the state slot is the operator-facing text, not the stored identifier.
 */
const SPEED_STATE_TEXT: Readonly<Record<SpeedUnit, string>> = { kt: "kt", kmh: "km/h" };

/** The parenthetical beside a row title — the value in effect right now (`(km)`, `(ft)`). */
function activeState(value: string): string {
  return `(${value})`;
}

/**
 * One binary saved-for-later preference: the persisted field (the React key and the gate's
 * anchor), the row label (the value in effect is printed beside it), the printed form of each
 * identifier, the popover's explanation and the two halves of the control — `checked` reads the
 * saved identifier, `patch` builds the one-key write.
 *
 * The identifiers come from the Rust vocabularies (`HEIGHT_UNITS`, `TEMPERATURE_UNITS`,
 * `PRESSURE_UNITS`, `FUEL_UNITS`, `DATE_FORMATS`, `TIME_FORMATS`, `TIME_ZONES`, `BEARING_MODES`,
 * `SAILING_CALCS` in `settings.rs`) — the Rust↔TS mirror check in `check:telemetry` keeps the two
 * sides equal.  Typed closures instead of a computed key keep every identifier checked by tsc.
 */
interface ReservedToggle {
  key: keyof UnitPlaceholderSettings;
  label: string;
  /** Printed form of each vocabulary identifier — the parenthetical after the label. */
  names: Readonly<Record<string, string>>;
  detail: string;
  checked: (reserved: UnitPlaceholderSettings) => boolean;
  patch: (next: boolean) => Partial<UnitPlaceholderSettings>;
}

const RESERVED_TOGGLES: ReadonlyArray<ReservedToggle> = [
  {
    key: "units_height",
    label: "Height",
    names: { m: "m", ft: "ft" },
    detail: "On: feet (ft). Off: metres (m).",
    checked: (reserved) => reserved.units_height === "ft",
    patch: (next) => ({ units_height: next ? "ft" : "m" }),
  },
  {
    key: "units_temperature",
    label: "Temperature",
    names: { c: "°C", f: "°F" },
    detail: "On: Fahrenheit (°F). Off: Celsius (°C).",
    checked: (reserved) => reserved.units_temperature === "f",
    patch: (next) => ({ units_temperature: next ? "f" : "c" }),
  },
  {
    key: "units_pressure",
    label: "Pressure",
    names: { hpa: "hPa", inhg: "inHg" },
    detail: "On: inches of mercury (inHg). Off: hectopascals (hPa).",
    checked: (reserved) => reserved.units_pressure === "inhg",
    patch: (next) => ({ units_pressure: next ? "inhg" : "hpa" }),
  },
  {
    key: "units_fuel",
    label: "Fuel volume",
    names: { l: "L", gal: "gal" },
    detail: "On: gallons (gal). Off: litres (L).",
    checked: (reserved) => reserved.units_fuel === "gal",
    patch: (next) => ({ units_fuel: next ? "gal" : "l" }),
  },
  {
    key: "date_format",
    label: "Date format",
    names: { iso: "ISO", locale: "US" },
    detail: "On: US Format (month/day/year). Off: ISO 8601 (YYYY-MM-DD).",
    checked: (reserved) => reserved.date_format === "locale",
    patch: (next) => ({ date_format: next ? "locale" : "iso" }),
  },
  {
    key: "time_format",
    label: "Time format",
    names: { "24h": "24h", "12h": "AM/PM" },
    detail: "On: AM/PM (12h). Off: 24-hour.",
    checked: (reserved) => reserved.time_format === "12h",
    patch: (next) => ({ time_format: next ? "12h" : "24h" }),
  },
  {
    key: "time_zone",
    label: "Time zone",
    names: { local: "Local", utc: "UTC" },
    detail: "On: UTC. Off: System (local).",
    checked: (reserved) => reserved.time_zone === "utc",
    patch: (next) => ({ time_zone: next ? "utc" : "local" }),
  },
  {
    key: "bearing_mode",
    label: "Bearings",
    names: { true: "True", magnetic: "Magnetic" },
    detail: "On: magnetic. Off: true (true north).",
    checked: (reserved) => reserved.bearing_mode === "magnetic",
    patch: (next) => ({ bearing_mode: next ? "magnetic" : "true" }),
  },
  {
    key: "sailing_calc",
    label: "Sailing",
    names: { rhumb: "Rhumb line", great_circle: "Great circle" },
    detail: "On: great circle. Off: rhumb line.",
    checked: (reserved) => reserved.sailing_calc === "great_circle",
    patch: (next) => ({ sailing_calc: next ? "great_circle" : "rhumb" }),
  },
];

/** One three-or-more-option vocabulary: a `Combobox` select, never a radio row or a toggle. */
interface ReservedSelect {
  key: keyof UnitPlaceholderSettings;
  label: string;
  detail: string;
  /** The saved identifier for this field. */
  value: (reserved: UnitPlaceholderSettings) => string;
  /** The one-key write for a committed option; an unknown identifier falls back like Rust does. */
  patch: (value: string) => Partial<UnitPlaceholderSettings>;
  options: ReadonlyArray<{ value: string; label: string }>;
}

const RESERVED_SELECTS: ReadonlyArray<ReservedSelect> = [
  {
    key: "units_wind_speed",
    label: "Wind speed",
    detail:
      "The unit a weather readout will report wind speed in: knots (kt), metres per second (m/s) or kilometres per hour (km/h).",
    value: (reserved) => reserved.units_wind_speed,
    patch: (value) => ({ units_wind_speed: value === "mps" || value === "kmh" ? value : "kt" }),
    options: [
      { value: "kt", label: "Knots (kt)" },
      { value: "mps", label: "Metres per second (m/s)" },
      { value: "kmh", label: "Kilometres per hour (km/h)" },
    ],
  },
  {
    key: "position_format",
    label: "Position format",
    detail:
      "How a position readout will print a latitude and longitude: degrees and decimal minutes (DDM), decimal degrees (DD) or degrees, minutes and seconds (DMS).",
    value: (reserved) => reserved.position_format,
    patch: (value) => ({ position_format: value === "dd" || value === "dms" ? value : "ddm" }),
    options: [
      { value: "ddm", label: "Degrees, decimal minutes (DDM)" },
      { value: "dd", label: "Decimal degrees (DD)" },
      { value: "dms", label: "Degrees, minutes and seconds (DMS)" },
    ],
  },
];

/**
 * One reserved select: a `Combobox` over a three-or-more-option vocabulary.  The field text is a
 * local filter draft (the `UnitConverterModal` pattern) that re-seeds from the saved value; only a
 * committed option is written (`onSelect`), so a half-typed filter never saves settings.
 */
function ReservedSelectField({
  row,
  reserved,
  onReservedChange,
}: {
  row: ReservedSelect;
  reserved: UnitPlaceholderSettings;
  onReservedChange: (patch: Partial<UnitPlaceholderSettings>) => void;
}) {
  const saved = row.value(reserved);
  const savedLabel = row.options.find((option) => option.value === saved)?.label ?? saved;
  const [draft, setDraft] = useState(savedLabel);
  // The saved record is authoritative: a commit (or a settings change from another window)
  // re-seeds the field text.
  useEffect(() => {
    setDraft(savedLabel);
  }, [savedLabel]);
  return (
    <Combobox
      label={row.label}
      help={<SetupInfoPopover title={row.label} detail={row.detail} />}
      value={draft}
      onValueChange={setDraft}
      selectedValue={saved}
      options={row.options}
      onSelect={(value) => onReservedChange(row.patch(value))}
      emptyMessage="No such unit — pick one of the listed units."
    />
  );
}

export interface SetupUnits {
  /** Persisted `units_distance` — read by the distance readouts. */
  distance: DistanceUnit;
  /** Persisted `units_depth` — also the S-52 preset's sounding unit. */
  depth: DepthUnit;
  /** Persisted `units_speed` — read by the speed readouts. */
  speed: SpeedUnit;
  /** Persisted `round_soundings` — whole-unit readouts. */
  roundSoundings: boolean;
  /** The eleven saved-for-later preferences (persisted, validated in Rust, no readout uses them). */
  reserved: UnitPlaceholderSettings;
  onDistanceChange: (next: DistanceUnit) => void;
  onDepthChange: (next: DepthUnit) => void;
  onSpeedChange: (next: SpeedUnit) => void;
  onRoundSoundingsChange: (next: boolean) => void;
  /**
   * Persists one saved-for-later preference (`units_height`, `position_format`, …).  One writer
   * for the eleven controls — a one-key patch merged by the shell's settings writer, the same
   * path every other drawer control takes.
   */
  onReservedChange: (patch: Partial<UnitPlaceholderSettings>) => void;
}

export function SetupUnitsSection({
  distance,
  depth,
  speed,
  roundSoundings,
  reserved,
  onDistanceChange,
  onDepthChange,
  onSpeedChange,
  onRoundSoundingsChange,
  onReservedChange,
}: SetupUnits) {
  return (
    <div className="ui-stack">
      {/* The units explanation is an `ⓘ` disclosure on the group label: the rows stay titles and
          value states, and the Settings-window pointer travels with the explanation. */}
      <div className="ui-cluster">
        <span className="ui-label">Units</span>
        <SetupInfoPopover
          title="Units"
          detail="Each row shows the unit in effect in parentheses; the switch turns the alternate unit on. The depth unit converts the chart's own sounding and contour labels, the status bar's unit and the click-to-inspect depths (S-57 encodes chart depths in metres). These are the only unit controls in the application — the Settings window carries app-level preferences only."
        />
      </div>
      <ToggleList label="Display units">
        <Toggle
          title="Distance"
          state={activeState(distance)}
          info={
            <SetupInfoPopover
              title="Distance"
              detail="On: kilometres (km). Off: nautical miles (nm). The readouts that show a distance follow this switch."
            />
          }
          checked={distance === "km"}
          onChange={(next) => onDistanceChange(next ? "km" : "nm")}
        />
        <Toggle
          title="Depth & soundings"
          state={activeState(depth)}
          info={
            <SetupInfoPopover
              title="Depth & soundings"
              detail="On: feet (ft). Off: metres (m). The depth unit converts the chart's own sounding and contour labels, the status bar's unit and the click-to-inspect depths (S-57 encodes chart depths in metres)."
            />
          }
          checked={depth === "ft"}
          onChange={(next) => onDepthChange(next ? "ft" : "m")}
        />
        <Toggle
          title="Speed"
          state={activeState(SPEED_STATE_TEXT[speed])}
          info={
            <SetupInfoPopover
              title="Speed"
              detail="On: kilometres per hour (km/h). Off: knots (kt). The readouts that show a speed follow this switch."
            />
          }
          checked={speed === "kmh"}
          onChange={(next) => onSpeedChange(next ? "kmh" : "kt")}
        />
      </ToggleList>
      <ToggleList label="Sounding readouts">
        <Toggle
          title="Round soundings"
          info={
            <SetupInfoPopover
              title="Round soundings"
              detail="Round each sounding readout to a whole display unit — for example 12.3 m becomes 12 m, or 40.4 ft becomes 40 ft. Off keeps the chart's own precision (feet are trimmed to one decimal)."
            />
          }
          checked={roundSoundings}
          onChange={onRoundSoundingsChange}
        />
      </ToggleList>

      <span className="ui-label">Saved for future readouts</span>
      <ToggleList label="Height, weather and navigation formats">
        {RESERVED_TOGGLES.map((row) => {
          const value = reserved[row.key];
          return (
            <Toggle
              key={row.key}
              title={row.label}
              state={activeState(row.names[value] ?? value)}
              info={<SetupInfoPopover title={row.label} detail={row.detail} />}
              checked={row.checked(reserved)}
              onChange={(next) => onReservedChange(row.patch(next))}
            />
          );
        })}
      </ToggleList>
      <div className="ui-stack ui-stack--tight">
        {RESERVED_SELECTS.map((row) => (
          <ReservedSelectField
            key={row.key}
            row={row}
            reserved={reserved}
            onReservedChange={onReservedChange}
          />
        ))}
      </div>
      <p className="ui-hint">
        These eleven preferences are saved in settings and validated in Rust (an unknown value
        falls back to the first option), ready for future readouts — a weather panel, a route
        calculator, a position formatter. Nothing consumes them yet: changing one saves it and
        draws nothing. The legacy <code>meteorology_units</code> text slot stays in the record for
        compatibility; the typed wind, temperature and pressure fields supersede it.
      </p>
    </div>
  );
}

export default SetupUnitsSection;

