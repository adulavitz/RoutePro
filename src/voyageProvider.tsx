/**
 * voyageProvider.tsx — the voyage dossier's session state (V013), shared by the drawer editor and
 * the chart overlay.
 *
 * Mounted once in `App.tsx` beside `RouteProvider`.  Nothing here persists anything — every write
 * goes to Rust through the guarded door and the store's answer (the rows read back) is what this
 * provider holds (Rules 1/2/11).  The route-changed condition is derived from the detail's two
 * fingerprints (`voyage.route_fingerprint` vs the route's CURRENT `route_fingerprint`) — the
 * notice is non-blocking; `acknowledge` re-baselines it.
 *
 * The route rows themselves live in `RouteProvider`; this provider only holds the dossiers.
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
import type { Voyage, VoyageDetail, VoyageDraft, VoyageSummary } from "./types";
import {
  acknowledgeVoyageRoute as acknowledgeRequest,
  closeVoyage as closeRequest,
  createVoyage as createVoyageRequest,
  deleteVoyage as deleteVoyageRequest,
  loadVoyage,
  loadVoyageList,
  updateVoyage as updateVoyageRequest,
} from "./voyageApi";

/** What a consumer of `useVoyage` sees. */
export interface VoyageContextValue {
  /** The stored voyages, newest-touched first; `[]` with `loadingList === false` means none yet. */
  voyages: VoyageSummary[];
  loadingList: boolean;
  /** The last failure (list load, detail load, delete, save, close) — dismissed by the operator. */
  error: string | null;
  /** The voyage the editor has selected, or `null` when none is. */
  selectedId: number | null;
  /** The selected voyage's dossier + its route's name and current fingerprint. */
  detail: VoyageDetail | null;
  loadingDetail: boolean;
  /** True when the selected voyage's route changed since the voyage was created/acknowledged. */
  routeChanged: boolean;
  refresh: () => Promise<void>;
  select: (id: number | null) => Promise<void>;
  create: (draft: VoyageDraft) => Promise<DetailedInvoke<Voyage | null>>;
  update: (draft: VoyageDraft) => Promise<DetailedInvoke<Voyage | null>>;
  remove: (id: number) => Promise<boolean>;
  /** Re-baselines the selected voyage onto its route's current fingerprint. */
  acknowledge: () => Promise<DetailedInvoke<Voyage | null>>;
  /** Closes the selected voyage: bakes the audit PDF and archives the dossier. */
  close: () => Promise<DetailedInvoke<Voyage | null>>;
  dismissError: () => void;
}

const VoyageContext = createContext<VoyageContextValue | null>(null);

/** Holds the voyage list and the selected dossier for the subtree below it. */
export function VoyageProvider({ children }: { children: ReactNode }) {
  const [voyages, setVoyages] = useState<VoyageSummary[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetailState] = useState<VoyageDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  /** Refs are the synchronous truth the callbacks compare and submit against. */
  const selectedRef = useRef<number | null>(null);
  const detailRef = useRef<VoyageDetail | null>(null);

  const applyDetail = useCallback((next: VoyageDetail | null) => {
    detailRef.current = next;
    setDetailState(next);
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
    },
    [applyDetail],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /** Adopts a freshly written row: re-reads the detail (the route fingerprint may differ). */
  const adopt = useCallback(
    async (id: number) => {
      await refresh();
      const current = detailRef.current;
      if (selectedRef.current === id && current) {
        const { value } = await loadVoyage(id);
        if (value && selectedRef.current === id) applyDetail(value);
      } else {
        await select(id);
      }
    },
    [applyDetail, refresh, select],
  );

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

  const update = useCallback(
    async (draft: VoyageDraft) => {
      const id = selectedRef.current;
      if (id === null) return { value: null, failure: "no voyage is selected" };
      const outcome = await updateVoyageRequest(id, draft);
      if (outcome.value) await adopt(id);
      return outcome;
    },
    [adopt],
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

  const acknowledge = useCallback(async () => {
    const id = selectedRef.current;
    if (id === null) return { value: null, failure: "no voyage is selected" };
    const outcome = await acknowledgeRequest(id);
    if (outcome.value) await adopt(id);
    return outcome;
  }, [adopt]);

  const close = useCallback(async () => {
    const id = selectedRef.current;
    if (id === null) return { value: null, failure: "no voyage is selected" };
    const outcome = await closeRequest(id);
    if (outcome.failure) {
      setError(`Voyage could not be closed: ${outcome.failure}`);
      return outcome;
    }
    if (outcome.value) await adopt(id);
    return outcome;
  }, [adopt]);

  const dismissError = useCallback(() => setError(null), []);

  const routeChanged = Boolean(
    detail && detail.route_fingerprint !== detail.voyage.route_fingerprint,
  );

  const value = useMemo<VoyageContextValue>(
    () => ({
      voyages,
      loadingList,
      error,
      selectedId,
      detail,
      loadingDetail,
      routeChanged,
      refresh,
      select,
      create,
      update,
      remove,
      acknowledge,
      close,
      dismissError,
    }),
    [
      voyages,
      loadingList,
      error,
      selectedId,
      detail,
      loadingDetail,
      routeChanged,
      refresh,
      select,
      create,
      update,
      remove,
      acknowledge,
      close,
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

