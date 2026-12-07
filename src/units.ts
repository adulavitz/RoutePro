/**
 * units.ts — the front door to the unit catalogue (Rules 1 and 2).
 *
 * The arithmetic lives in Rust (`src-tauri/src/units.rs`: 186 units across sixteen dimensions, every
 * composite factor derived from an exact definition) and the IPC surface over it in
 * `src-tauri/src/units_api.rs`.  This module is the guarded bridge to those four commands.  Nothing
 * here converts, rounds or formats a quantity: the answer arrives as a number *and* as the string
 * Rust composed for display, so the view cannot invent a second digit policy.
 *
 * Every call reports `failure` rather than swallowing it — a conversion that cannot be performed has
 * a reason an operator can act on ("unknown unit \"wobble\"", "converting volume to mass needs a
 * specific gravity"), and that sentence is the difference between a usable refusal and a blank field.
 */
import { safeInvokeDetailed, type DetailedInvoke } from "./ipc";
import { logError } from "./logging";
import type { DensityReadings, UnitCatalog, UnitConversion } from "./types";

/** One call's outcome: the value (or `null`) plus why it could not be obtained. */
async function call<T>(
  cmd: string,
  args: Record<string, unknown>,
): Promise<DetailedInvoke<T | null>> {
  const { value, failure } = await safeInvokeDetailed<T | null>(cmd, args, null);
  if (failure) logError(`[units] ${cmd} failed: ${failure}`);
  return { value, failure };
}

/** Every dimension and unit a picker may offer, custom units included. */
export async function loadUnitCatalog(): Promise<DetailedInvoke<UnitCatalog | null>> {
  return call<UnitCatalog>("get_unit_catalog", {});
}

/**
 * Converts `value` from one spelling to another.
 *
 * `from` and `to` are whatever the catalogue answers to — `gal`, `US gal`, `gallons`, a registered
 * custom symbol.  `specificGravity` is consulted only when the two units are a volume and a mass;
 * every other cross-dimension request comes back as a described refusal in `failure`.
 */
export async function convertUnit(
  value: number,
  from: string,
  to: string,
  specificGravity: number | null = null,
): Promise<DetailedInvoke<UnitConversion | null>> {
  return call<UnitConversion>("convert_unit", { value, from, to, specificGravity });
}

/** The PPG and API gravity a specific gravity implies — one reading in, three figures out. */
export async function densityReadings(
  specificGravity: number,
): Promise<DetailedInvoke<DensityReadings | null>> {
  return call<DensityReadings>("density_readings", { specificGravity });
}

/**
 * A unit definition the operator typed.
 *
 * Not a record that arrives from Rust, which is why it lives here beside the call rather than in
 * `src/types.ts` (same precedent as `PickDirectoryOptions` in `fileOps.ts`).  `symbol` and `offset`
 * may be left blank; the backend applies the defaults and owns every refusal.
 */
export interface NewCustomUnit {
  /** The name it will be asked for; must not resolve to a unit that already exists. */
  id: string;
  /** Printed form, optional. */
  symbol?: string;
  /** `Dimension::key()` — the one dimension it converts within. */
  dimension: string;
  /** Multiplier onto the dimension's base unit. */
  factor: number;
  /** Added after the multiply; blank means zero. */
  offset?: number;
}

/**
 * Registers a unit and answers with the refreshed catalog, so a caller's pickers cannot go stale.
 *
 * `failure` carries the backend's refusal verbatim — a blank name, a factor that is not positive and
 * finite, or a spelling that already names a catalogue unit (`gal`, `ton`, `bbl`).
 */
export async function registerCustomUnit(
  unit: NewCustomUnit,
): Promise<DetailedInvoke<UnitCatalog | null>> {
  return call<UnitCatalog>("register_custom_unit", {
    id: unit.id,
    symbol: unit.symbol ?? "",
    dimension: unit.dimension,
    factor: unit.factor,
    offset: unit.offset ?? null,
  });
}
