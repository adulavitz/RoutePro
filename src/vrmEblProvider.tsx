/**
 * vrmEblProvider.tsx — session state for the Combined VRM/EBL overlays (Slice 2).
 *
 * One provider owns the instance list, the active (focused) instance and the placement mode, so
 * the chart overlay, the floating readout panels, the floating handles and the status-bar LED
 * pills all read the same state and closing a panel clears its pill and overlay in one transaction.
 * `AppSettings.vrm_ebl_max_count` arrives as prop; lowering it evicts the newest instances first
 * (pure `enforceVrmEblMaxCount`) and logs the eviction once.
 *
 * Actions commit through `stateRef` synchronously before `setState`, so a controller that reads
 * the latest state through a getter sees a placement disarm immediately after the click that
 * created the instance.  Nothing is persisted: instances and panel positions are session-only.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { logInfo } from "./logging";
import type { LngLat } from "./chartMeasure";
import {
  armVrmEblPlacement,
  clearVrmEblInstances,
  closeVrmEblInstance,
  createVrmEblInstance,
  createVrmEblState,
  disarmVrmEblPlacement,
  enforceVrmEblMaxCount,
  setActiveVrmEbl,
  updateVrmEblInstance,
  vrmEblLabel,
  type VrmEblPatch,
  type VrmEblState,
} from "./vrmEbl";

export interface VrmEblActions {
  arm(): void;
  disarm(): void;
  create(anchor: LngLat): void;
  update(id: string, patch: VrmEblPatch): void;
  focus(id: string): void;
  close(id: string): void;
  clear(): void;
}

export interface VrmEblContextValue {
  readonly state: VrmEblState;
  readonly actions: VrmEblActions;
  /** Synchronous authoritative snapshot (the provider's ref), safe to read between React commits. */
  getState(): VrmEblState;
}

const VrmEblContext = createContext<VrmEblContextValue | null>(null);

export interface VrmEblProviderProps {
  readonly maxCount: number;
  readonly children: ReactNode;
}

export function VrmEblProvider({ maxCount, children }: VrmEblProviderProps) {
  const [state, setState] = useState<VrmEblState>(() => createVrmEblState(maxCount));
  const stateRef = useRef(state);

  const apply = useCallback((next: VrmEblState): void => {
    if (next === stateRef.current) return;
    stateRef.current = next;
    setState(next);
  }, []);

  const actions = useMemo<VrmEblActions>(
    () => ({
      arm: () => apply(armVrmEblPlacement(stateRef.current)),
      disarm: () => apply(disarmVrmEblPlacement(stateRef.current)),
      create: (anchor: LngLat) => apply(createVrmEblInstance(stateRef.current, anchor)),
      update: (id: string, patch: VrmEblPatch) =>
        apply(updateVrmEblInstance(stateRef.current, id, patch)),
      focus: (id: string) => apply(setActiveVrmEbl(stateRef.current, id)),
      close: (id: string) => apply(closeVrmEblInstance(stateRef.current, id)),
      clear: () => apply(clearVrmEblInstances(stateRef.current)),
    }),
    [apply],
  );

  // A saved max-count change arrives as a prop: evict the newest instances first, honestly logged.
  useEffect(() => {
    const current = stateRef.current;
    const next = enforceVrmEblMaxCount(current, maxCount);
    if (next === current) return;
    const kept = new Set(next.instances.map((instance) => instance.id));
    const evicted = current.instances.filter((instance) => !kept.has(instance.id));
    if (evicted.length > 0) {
      logInfo(
        `[vrm-ebl] cap ${next.maxCount} closed ${evicted
          .map((instance) => vrmEblLabel(instance))
          .join(", ")} (newest first)`,
      );
    }
    apply(next);
  }, [maxCount, apply]);

  const value = useMemo<VrmEblContextValue>(
    () => ({ state, actions, getState: () => stateRef.current }),
    [state, actions],
  );

  return <VrmEblContext.Provider value={value}>{children}</VrmEblContext.Provider>;
}

/** The VRM/EBL session state + actions; throws when the provider is not mounted (App mounts it). */
export function useVrmEbl(): VrmEblContextValue {
  const value = useContext(VrmEblContext);
  if (!value) throw new Error("useVrmEbl must be called inside <VrmEblProvider> (see src/App.tsx).");
  return value;
}
