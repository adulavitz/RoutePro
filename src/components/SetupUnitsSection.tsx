import type {
  DepthUnit,
  DistanceUnit,
  SpeedUnit,
  UnitPlaceholderSettings,
} from "../types";
import { SetupInfoPopover } from "./SetupInfoPopover";
import { RadioGroup, Toggle, ToggleList, type RadioOption } from "./ui";

/**
 * SetupUnitsSection.tsx — the wired **Units** section of `SetupDrawer`, and the **single** place
 * units and unit-shaped navigation preferences are set in this application.
 *
 * **Active first.**  The four preferences that already drive something are at the top:
 * `units_distance`, `units_depth` (the S-52 preset's sounding unit — it converts the chart's own
 * sounding and contour labels, the status-bar unit and the click-to-inspect depths),
 * `units_speed` and `round_soundings`.  They are `RadioGroup`s / a `Toggle` from the curated set,
 * written through the shell's `saveSettings` patch like every other drawer control.
 *
 * **Reserved, clearly labelled.**  The eleven placeholder fields (`units_height`, `units_wind_speed`,
 * `units_temperature`, `units_pressure`, `units_fuel`, `position_format`, `date_format`,
 * `time_format`, `time_zone`, `bearing_mode`, `sailing_calc`) are persisted and validated in Rust
 * — typed defaults, an unknown identifier falls back to its vocabulary's first entry — so a
 * future readout already has its slot.  Nothing in this build reads them, so the section renders
 * them as **read-only rows** labelled "Reserved / not yet wired": no picker that would pretend to
 * work and no readout nobody computed.  The legacy free-text `meteorology_units` slot stays in the
 * record for compatibility and is named in the hint rather than shown as a row.
 *
 * **Control shape (the direction):** a unit is a labelled *vocabulary*, so the two-option ones are
 * `RadioGroup`s — both options stay readable at a glance — and a `Combobox` would only earn its
 * place if a vocabulary grew past a handful of entries.  The one binary preference here,
 * `round_soundings`, is a `Toggle` because it is a boolean, not a choice of unit.
 *
 * The section holds no state of its own and performs no data access (Rules 1/2/11): the values and
 * their change handlers arrive from `App.tsx` through `ChartView` in one `SetupUnits` object.
 */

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

/** One reserved placeholder row: its field, its heading and the printed form of each identifier. */
interface ReservedRow {
  key: keyof UnitPlaceholderSettings;
  label: string;
  names: Readonly<Record<string, string>>;
}

/**
 * The eleven reserved placeholders, in the order the section prints them.  `names` maps each
 * vocabulary identifier to its printed form; an identifier missing from the map prints as itself
 * (Rust already guarantees it is one of the vocabulary's values).
 */
const RESERVED_ROWS: ReadonlyArray<ReservedRow> = [
  { key: "units_height", label: "Height", names: { m: "Metres (m)", ft: "Feet (ft)" } },
  {
    key: "units_wind_speed",
    label: "Wind speed",
    names: { kt: "Knots (kt)", mps: "Metres per second (m/s)", kmh: "Kilometres per hour (km/h)" },
  },
  {
    key: "units_temperature",
    label: "Temperature",
    names: { c: "Celsius (°C)", f: "Fahrenheit (°F)" },
  },
  {
    key: "units_pressure",
    label: "Pressure",
    names: { hpa: "Hectopascals (hPa)", inhg: "Inches of mercury (inHg)" },
  },
  { key: "units_fuel", label: "Fuel volume", names: { l: "Litres (L)", gal: "Gallons (gal)" } },
  {
    key: "position_format",
    label: "Position format",
    names: {
      ddm: "Degrees, decimal minutes (DDM)",
      dd: "Decimal degrees (DD)",
      dms: "Degrees, minutes, seconds (DMS)",
    },
  },
  {
    key: "date_format",
    label: "Date format",
    names: { iso: "ISO 8601 (YYYY-MM-DD)", locale: "Local display order" },
  },
  {
    key: "time_format",
    label: "Time format",
    names: { "24h": "24-hour", "12h": "12-hour (AM/PM)" },
  },
  {
    key: "time_zone",
    label: "Time zone",
    names: { local: "Local time", utc: "UTC" },
  },
  { key: "bearing_mode", label: "Bearings", names: { true: "True", magnetic: "Magnetic" } },
  {
    key: "sailing_calc",
    label: "Sailing calculation",
    names: { rhumb: "Rhumb line", great_circle: "Great circle" },
  },
];

export interface SetupUnits {
  /** Persisted `units_distance` — read by the distance readouts. */
  distance: DistanceUnit;
  /** Persisted `units_depth` — also the S-52 preset's sounding unit. */
  depth: DepthUnit;
  /** Persisted `units_speed` — read by the speed readouts. */
  speed: SpeedUnit;
  /** Persisted `round_soundings` — whole-unit readouts. */
  roundSoundings: boolean;
  /** The eleven reserved placeholders, printed read-only as "Reserved / not yet wired". */
  reserved: UnitPlaceholderSettings;
  onDistanceChange: (next: DistanceUnit) => void;
  onDepthChange: (next: DepthUnit) => void;
  onSpeedChange: (next: SpeedUnit) => void;
  onRoundSoundingsChange: (next: boolean) => void;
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
}: SetupUnits) {
  return (
    <div className="ui-stack">
      <RadioGroup<DistanceUnit>
        name="chart-units-distance"
        label="Distance"
        value={distance}
        options={DISTANCE_OPTIONS}
        onChange={onDistanceChange}
      />
      <RadioGroup<DepthUnit>
        name="chart-units-depth"
        label="Depth and soundings"
        value={depth}
        options={DEPTH_OPTIONS}
        onChange={onDepthChange}
      />
      <RadioGroup<SpeedUnit>
        name="chart-units-speed"
        label="Speed"
        value={speed}
        options={SPEED_OPTIONS}
        onChange={onSpeedChange}
      />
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
      <p className="ui-hint">
        The depth unit converts the chart&apos;s own sounding and contour labels, the status
        bar&apos;s unit and the click-to-inspect depths (S-57 encodes chart depths in metres).
        Distance and speed are persisted for the readouts that use them. These are the only unit
        controls in the application — the Settings window no longer repeats them.
      </p>

      <span className="ui-label">Reserved / not yet wired</span>
      <div className="ui-stack ui-stack--tight">
        {RESERVED_ROWS.map((row) => {
          const value = reserved[row.key];
          const printed = row.names[value] ?? value;
          return (
            <div className="ui-defrow" key={row.key}>
              <span className="ui-defrow__label">{row.label}</span>
              <span className="ui-defrow__value">{printed} · Reserved / not yet wired</span>
            </div>
          );
        })}
      </div>
      <p className="ui-hint">
        These eleven preferences are persisted and validated in Rust (typed defaults; an unknown
        identifier falls back to its first entry), so a future readout — a weather panel, a route
        calculator, a position formatter — already has its slot. Nothing reads them yet, so no
        readout is shown for them. The legacy <code>meteorology_units</code> text slot stays in the
        record for compatibility; the typed wind, temperature and pressure fields supersede it.
      </p>
    </div>
  );
}

export default SetupUnitsSection;

