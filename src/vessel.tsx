/**
 * The vessel record on the front end: the guarded door, the shared state, and the hook that reads it.
 *
 * One module because it is one responsibility — "what the vessel is, as the UI knows it". The record
 * itself lives in SQLite behind `src-tauri/src/vessel.rs` (V003), is validated and stamped in Rust,
 * and is read back after every save; nothing here persists anything and nothing here decides what a
 * vessel is (Rules 1/2/11).
 *
 * Two things it adds on top of the two IPC calls:
 *
 *  • **One load per subtree.** `VesselProvider` reads the record once on mount and re-reads when it
 *    is told to, so a consumer that only displays never issues a call of its own.
 *  • **A save anywhere reaches everywhere.** `save_vessel_info` broadcasts `vessel:changed` from
 *    Rust and the provider folds that payload in, so a splash in one window cannot keep showing a
 *    vessel name another window has just changed.
 *
 * A failure is reported rather than swallowed: "a vessel name is required" is a sentence an operator
 * can act on, and "nothing is recorded yet" is a different sentence from "the database could not be
 * reached" (Rule 8).
 *
 * Misuse is a programming error, so `useVessel` throws with a named message rather than degrading
 * into a surface that silently never updates — the same choice `useStatusActions` makes.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { safeInvokeDetailed, safeListen, type DetailedInvoke } from "./ipc";
import { logError, logWarn } from "./logging";
import type { VesselInfo } from "./types";

/**
 * Broadcast by Rust after a successful save (`save_vessel_info`) — the contract `settings:changed`
 * has, for the record a second window may be showing.
 */
export const VESSEL_CHANGED_EVENT = "vessel:changed";

/** One call's outcome: the value (or `null`) plus why it could not be obtained. */
async function call<T>(cmd: string, args: Record<string, unknown>): Promise<DetailedInvoke<T | null>> {
  const { value, failure } = await safeInvokeDetailed<T | null>(cmd, args, null);
  if (failure) logError(`[vessel] ${cmd} failed: ${failure}`);
  return { value, failure };
}

/**
 * The stored record, or `null` when none has been saved yet.
 *
 * `null` with `failure: null` means "this installation has no vessel record" — a first run, not a
 * fault. A genuine backend failure arrives in `failure` and is shown.
 */
export async function loadVesselInfo(): Promise<DetailedInvoke<VesselInfo | null>> {
  return call<VesselInfo>("get_vessel_info", {});
}

/**
 * Saves the record and answers with the row Rust actually stored.
 *
 * `updated_epoch_secs` is ignored on the way in (Rust stamps it), and every refusal — a blank name,
 * an over-long field — comes back verbatim in `failure`.
 */
export async function saveVesselInfo(vessel: VesselInfo): Promise<DetailedInvoke<VesselInfo | null>> {
  return call<VesselInfo>("save_vessel_info", { vessel });
}

/** What a consumer of `useVessel` sees. `vessel === null` means "no record yet", not "loading". */
export interface VesselContextValue {
  /** The stored record, or `null` while loading and when none has been saved. */
  vessel: VesselInfo | null;
  /** True until the first read answers — so a form can say "reading…" instead of "nothing here". */
  loading: boolean;
  /** Why the record could not be read. `null` when the read answered (including "absent"). */
  error: string | null;
  /** Saves through the bridge and adopts the row Rust stored; the outcome is returned so a form can stay open on a refusal. */
  save: (next: VesselInfo) => Promise<DetailedInvoke<VesselInfo | null>>;
  /** Dismisses a read error once the operator has seen it. */
  dismissError: () => void;
}

const VesselContext = createContext<VesselContextValue | null>(null);

/** Holds the vessel record for the subtree that renders it. */
export function VesselProvider({ children }: { children: ReactNode }) {
  const [vessel, setVessel] = useState<VesselInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let disposed = false;
    setLoading(true);
    void loadVesselInfo().then(({ value, failure }) => {
      if (disposed) return;
      setVessel(value);
      // A bridge-less preview answers `null` with no failure: "not recorded yet", not a fault.
      setError(failure ? `Vessel record unavailable: ${failure}` : null);
      setLoading(false);
    });
    return () => {
      disposed = true;
    };
  }, []);

  // Cross-window consistency: another window's save arrives as the authoritative record.
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void safeListen<VesselInfo>(
      VESSEL_CHANGED_EVENT,
      (event) => {
        setVessel(event.payload);
        setError(null);
        setLoading(false);
      },
      // Not fatal — a bridge-less preview simply never hears a save — but a silent gap is how a stale
      // window gets reported as a bug, so it is recorded.
      (message) => logWarn(`[vessel] cross-window sync unavailable: ${message}`),
    ).then((off) => {
      if (disposed) off();
      else unlisten = off;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const save = useCallback(async (next: VesselInfo) => {
    const outcome = await saveVesselInfo(next);
    if (outcome.value) {
      setVessel(outcome.value);
      setError(null);
    }
    return outcome;
  }, []);

  const dismissError = useCallback(() => setError(null), []);

  const value = useMemo<VesselContextValue>(
    () => ({ vessel, loading, error, save, dismissError }),
    [vessel, loading, error, save, dismissError],
  );

  return <VesselContext.Provider value={value}>{children}</VesselContext.Provider>;
}

/** The reader/writer hook. Throws outside a provider — a silent no-op surface is worse. */
export function useVessel(): VesselContextValue {
  const value = useContext(VesselContext);
  if (!value) {
    throw new Error(
      "useVessel must be called inside <VesselProvider> (see src/components/SetupDrawer.tsx).",
    );
  }
  return value;
}

/**
 * The identity line a splash or a header prints for a vessel, or `null` when there is nothing honest
 * to print.
 *
 * Composed here so two surfaces cannot disagree about the order or the separators — and so an
 * unrecorded IMO number is left out instead of rendering `MV Example ·  · Malta`.
 */
export function vesselHeadline(vessel: VesselInfo | null): string | null {
  if (!vessel || vessel.name.trim().length === 0) return null;
  return [vessel.name.trim(), vessel.imo_number.trim(), vessel.flag.trim()]
    .filter((part) => part.length > 0)
    .join(" · ");
}
