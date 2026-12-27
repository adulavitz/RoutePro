/**
 * voyageProvider.tsx — the voyage plan's session state, shared by the drawer editor and the chart
 * overlay.
 *
 * Mounted once in `App.tsx` (beside `VrmEblProvider`) so two surfaces read one state: the
 * `Voyage Planning` drawer module edits the voyage list and the waypoint draft through
 * `src/voyageApi.ts`, and `ChartView` draws the same draft waypoints through `voyageOverlay.ts`.
 * Nothing here persists anything — every write goes to Rust through the guarded door and the
 * store's answer (the rows read back) is what this provider holds (Rules 1/2/11).
 *
 * The waypoint draft is the editable list (`VoyageWaypointInput[]`, no ids): its index IS the
 * order, so a reorder or a reset is a new array and `voyage_waypoints_replace` stamps `seq_order`
 * from position.  `dirty` marks changes that have not been saved; `discard` re-seeds from the
 * stored detail.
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

import type { DetailedInvoke } from "./ipc";
import type {
  Voyage,
  VoyageDetail,
  VoyageDraft,
  VoyageSummary,
  VoyageWaypoint,
  VoyageWaypointInput,
} from "./types";
import {
  createVoyage as createVoyageRequest,
  deleteVoyage as deleteVoyageRequest,
  loadVoyage,
  loadVoyageList,
  replaceVoyageWaypoints,
} from "./voyageApi";
import {
  resetWaypointOverrides,
  validateVoyageWaypoints,
  waypointInputFromRecord,
} from "./voyage";

/** What a consumer of `useVoyage` sees. */
export interface VoyageContextValue {
  /** The stored voyages, newest-touched first; `[]` with `loadingList === false` means none yet. */
  voyages: VoyageSummary[];
  loadingList: boolean;
  /** The last failure (list load, detail load, delete, save) — dismissed by the operator. */
  error: string | null;
  /** The voyage the editor has selected, or `null` when none is. */
  selectedId: number | null;
  /** The selected voyage's stored record + ordered waypoints, or `null` while loading/absent. */
  detail: VoyageDetail | null;
  loadingDetail: boolean;
  /** The editable waypoint draft (index = order); empty until a voyage is selected. */
  waypoints: VoyageWaypointInput[];
  /** True when the draft differs from the stored rows. */
  dirty: boolean;
  refresh: () => Promise<void>;
  select: (id: number | null) => Promise<void>;
  create: (draft: VoyageDraft) => Promise<DetailedInvoke<Voyage | null>>;
  remove: (id: number) => Promise<boolean>;
  setWaypoints: (next: VoyageWaypointInput[]) => void;
  /** Clears the four per-leg overrides on the selected rows (or the whole route). */
  resetOverrides: (rows: "all" | ReadonlyArray<number>) => void;
  /** Validates the draft, then replaces the voyage's waypoint list and adopts the stored rows. */
  save: () => Promise<DetailedInvoke<VoyageWaypoint[] | null>>;
  discard: () => void;
  dismissError: () => void;
}

const VoyageContext = createContext<VoyageContextValue | null>(null);

/** The draft rows a stored detail seeds (the editable shape: no id / voyage_id / seq_order). */
function draftFromDetail(detail: VoyageDetail | null): VoyageWaypointInput[] {
  return detail ? detail.waypoints.map(waypointInputFromRecord) : [];
}

/** Holds the voyage plan for the subtree that renders it. */
export function VoyageProvider({ children }: { children: ReactNode }) {
  const [voyages, setVoyages] = useState<VoyageSummary[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetailState] = useState<VoyageDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [waypoints, setWaypointsState] = useState<VoyageWaypointInput[]>([]);
  const [dirty, setDirty] = useState(false);

  /** Refs are the synchronous truth the callbacks compare and submit against. */
  const selectedRef = useRef<number | null>(null);
  const detailRef = useRef<VoyageDetail | null>(null);
  const waypointsRef = useRef<VoyageWaypointInput[]>([]);

  const applyDetail = useCallback((next: VoyageDetail | null) => {
    detailRef.current = next;
    setDetailState(next);
  }, []);

  const applyWaypoints = useCallback((next: VoyageWaypointInput[], nextDirty: boolean) => {
    waypointsRef.current = next;
    setWaypointsState(next);
    setDirty(nextDirty);
  }, []);

  const refresh = useCallback(async () => {
    setLoadingList(true);
    const { value, failure } = await loadVoyageList();
    setLoadingList(false);
    if (failure) {
      setError(`Voyages unavailable: ${failure}`);
      return;
    }
    setVoyages(value ?? []);
  }, []);

  const select = useCallback(
    async (id: number | null) => {
      selectedRef.current = id;
      setSelectedId(id);
      applyDetail(null);
      applyWaypoints([], false);
      if (id === null) return;
      setLoadingDetail(true);
      const { value, failure } = await loadVoyage(id);
      // A newer selection (or a deselect) won while this read was in flight.
      if (selectedRef.current !== id) return;
      setLoadingDetail(false);
      if (failure) {
        setError(`Voyage unavailable: ${failure}`);
        return;
      }
      if (!value) {
        setError(`Voyage ${id} could not be found`);
        return;
      }
      applyDetail(value);
      applyWaypoints(draftFromDetail(value), false);
    },
    [applyDetail, applyWaypoints],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const create = useCallback(
    async (draft: VoyageDraft) => {
      const outcome = await createVoyageRequest(draft);
      if (outcome.value) {
        await refresh();
        await select(outcome.value.id);
      }
      return outcome;
    },
    [refresh, select],
  );

  const remove = useCallback(
    async (id: number) => {
      const outcome = await deleteVoyageRequest(id);
      if (outcome.failure) {
        setError(`Voyage could not be deleted: ${outcome.failure}`);
        return false;
      }
      if (selectedRef.current === id) await select(null);
      await refresh();
      return true;
    },
    [refresh, select],
  );

  const setWaypoints = useCallback(
    (next: VoyageWaypointInput[]) => {
      applyWaypoints(next, true);
    },
    [applyWaypoints],
  );

  const resetOverrides = useCallback(
    (rows: "all" | ReadonlyArray<number>) => {
      const current = waypointsRef.current;
      const next = resetWaypointOverrides(current, rows);
      const changed = next.some((waypoint, index) => waypoint !== current[index]);
      if (changed) applyWaypoints(next, true);
    },
    [applyWaypoints],
  );

  const save = useCallback(async () => {
    const id = selectedRef.current;
    if (id === null) return { value: null, failure: "no voyage is selected" };
    const errors = validateVoyageWaypoints(waypointsRef.current);
    if (errors.length > 0) return { value: null, failure: errors.join("; ") };
    const outcome = await replaceVoyageWaypoints(id, waypointsRef.current);
    if (outcome.value) {
      const stored = outcome.value;
      const current = detailRef.current;
      if (current) applyDetail({ ...current, waypoints: stored });
      applyWaypoints(stored.map(waypointInputFromRecord), false);
      void refresh();
    }
    return outcome;
  }, [applyDetail, applyWaypoints, refresh]);

  const discard = useCallback(() => {
    applyWaypoints(draftFromDetail(detailRef.current), false);
  }, [applyWaypoints]);

  const dismissError = useCallback(() => setError(null), []);

  const value = useMemo<VoyageContextValue>(
    () => ({
      voyages,
      loadingList,
      error,
      selectedId,
      detail,
      loadingDetail,
      waypoints,
      dirty,
      refresh,
      select,
      create,
      remove,
      setWaypoints,
      resetOverrides,
      save,
      discard,
      dismissError,
    }),
    [
      voyages,
      loadingList,
      error,
      selectedId,
      detail,
      loadingDetail,
      waypoints,
      dirty,
      refresh,
      select,
      create,
      remove,
      setWaypoints,
      resetOverrides,
      save,
      discard,
      dismissError,
    ],
  );

  return <VoyageContext.Provider value={value}>{children}</VoyageContext.Provider>;
}

/** The reader/writer hook. Throws outside a provider — a silent no-op surface is worse. */
export function useVoyage(): VoyageContextValue {
  const value = useContext(VoyageContext);
  if (!value) {
    throw new Error(
      "useVoyage must be called inside <VoyageProvider> (mounted in src/App.tsx).",
    );
  }
  return value;
}


