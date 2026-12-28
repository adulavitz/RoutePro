/**
 * voyageProvider.tsx — the voyage dossier's session state (V013/V014), shared by the drawer editor
 * and the chart overlay.
 *
 * Mounted once in `App.tsx` **inside** `RouteProvider` (the active-route sync calls `useRoute()`),
 * beside the route state.  Nothing here persists anything — every write goes to Rust through the
 * guarded door and the store's answer (the rows read back) is what this provider holds
 * (Rules 1/2/11).  The route-changed condition is derived from the detail's two fingerprints
 * (`voyage.route_fingerprint` vs the route's CURRENT `route_fingerprint`) — the notice is
 * non-blocking; `acknowledge` re-baselines it, and a route write (`routeRevision`) re-reads the
 * detail so the notice is never stale.
 *
 * **One active voyage** (`activeVoyageId`).  Selecting a voyage FIRST switches the active route to
 * the voyage's bound route — through the route provider's dirty-draft guard, with the voyage
 * selection as the continuation — so the `routepro-voyage` overlay, `Route Details` and the
 * route-changed notice all describe the same passage.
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
import type { Voyage, VoyageCopyResult, VoyageDetail, VoyageDraft, VoyageSummary } from "./types";
import { useRoute } from "./routeProvider";
import {
  acknowledgeVoyageRoute as acknowledgeRequest,
  acknowledgeVoyageStale as staleAckRequest,
  closeVoyage as closeRequest,
  copyVoyage as copyRequest,
  createVoyage as createVoyageRequest,
  deleteVoyage as deleteVoyageRequest,
  loadVoyage,
  loadVoyageList,
  openVoyageAuditPdf as openAuditRequest,
  updateVoyage as updateVoyageRequest,
} from "./voyageApi";

/** What a consumer of `useVoyage` sees. */
export interface VoyageContextValue {
  /** The stored voyages, newest-touched first; `[]` with `loadingList === false` means none yet. */
  voyages: VoyageSummary[];
  loadingList: boolean;
  /** The last failure (list load, detail load, delete, save, close) — dismissed by the operator. */
  error: string | null;
  /** The one active voyage: the Voyage Details editor shows it. */
  activeVoyageId: number | null;
  /** The selected voyage's dossier + its route's name and current fingerprint. */
  detail: VoyageDetail | null;
  loadingDetail: boolean;
  /** True when the selected voyage's route changed since the voyage was created/acknowledged. */
  routeChanged: boolean;
  refresh: () => Promise<void>;
  /** Selects a voyage — switching the active route to its bound route first, through the guard. */
  select: (id: number | null) => Promise<void>;
  create: (draft: VoyageDraft) => Promise<DetailedInvoke<Voyage | null>>;
  update: (draft: VoyageDraft) => Promise<DetailedInvoke<Voyage | null>>;
  remove: (id: number) => Promise<boolean>;
  /** Re-baselines the selected voyage onto its route's current fingerprint. */
  acknowledge: () => Promise<DetailedInvoke<Voyage | null>>;
  /** Closes a voyage (the selected one when no id is given): bakes the audit PDF and archives. */
  close: (id?: number) => Promise<DetailedInvoke<Voyage | null>>;
  /** Copy Voyage: the copy is persisted first, then the original is closed and superseded. */
  copy: (id: number) => Promise<DetailedInvoke<VoyageCopyResult | null>>;
  /** Re-reads the list and the active detail — after a fork re-binds a voyage to a new route. */
  reload: () => Promise<void>;
  /** Keeps a stale voyage open (stamps its stale acknowledgement). */
  markStale: (id: number) => Promise<DetailedInvoke<Voyage | null>>;
  /** Opens the selected/closed voyage's baked audit PDF with the OS handler. */
  openAuditPdf: (id: number) => Promise<boolean>;
  dismissError: () => void;
}

const VoyageContext = createContext<VoyageContextValue | null>(null);

/** Holds the voyage list and the active dossier for the subtree below it. */
export function VoyageProvider({ children }: { children: ReactNode }) {
  const route = useRoute();
  const [voyages, setVoyages] = useState<VoyageSummary[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeVoyageId, setActiveVoyageId] = useState<number | null>(null);
  const [detail, setDetailState] = useState<VoyageDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  /** Refs are the synchronous truth the callbacks compare and submit against. */
  const selectedRef = useRef<number | null>(null);
  const detailRef = useRef<VoyageDetail | null>(null);
  const voyagesRef = useRef<VoyageSummary[]>([]);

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
    voyagesRef.current = value ?? [];
    setVoyages(value ?? []);
  }, []);

  const selectNow = useCallback(
    async (id: number | null) => {
      selectedRef.current = id;
      setActiveVoyageId(id);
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

  const select = useCallback(
    async (id: number | null) => {
      if (id === null) {
        await selectNow(null);
        return;
      }
      const summary = voyagesRef.current.find((entry) => entry.id === id);
      if (!summary) {
        await selectNow(id);
        return;
      }
      // The active route follows the voyage: switch it FIRST — through the route provider's
      // dirty-draft guard — with the voyage selection as the continuation, so the overlay,
      // Route Details and the route-changed notice all describe the same passage.
      route.requestSelect(summary.route_id, () => {
        void selectNow(id);
      });
    },
    [route, selectNow],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /** Re-reads the selected voyage's detail (the route fingerprint or its stamps may have moved). */
  const reloadDetail = useCallback(async () => {
    const id = selectedRef.current;
    if (id === null) return;
    const { value, failure } = await loadVoyage(id);
    if (selectedRef.current !== id) return;
    if (failure) {
      setError(`Voyage unavailable: ${failure}`);
      return;
    }
    if (value) applyDetail(value);
  }, [applyDetail]);

  // A route write moves the route's current fingerprint: re-read the selected voyage so the
  // route-changed notice reflects the store rather than the last read.
  useEffect(() => {
    const current = detailRef.current;
    if (selectedRef.current === null || !current) return;
    if (current.voyage.route_id !== route.activeRouteId) return;
    void reloadDetail();
  }, [route.routeRevision, route.activeRouteId, reloadDetail]);

  /** Adopts a freshly written row: re-reads the detail (the route fingerprint may differ). */
  const adopt = useCallback(
    async (id: number) => {
      await refresh();
      const current = detailRef.current;
      if (selectedRef.current === id && current) {
        const { value } = await loadVoyage(id);
        if (value && selectedRef.current === id) applyDetail(value);
      } else {
        await selectNow(id);
      }
    },
    [applyDetail, refresh, selectNow],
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

  const close = useCallback(
    async (id?: number) => {
      const target = id ?? selectedRef.current;
      if (target === null) return { value: null, failure: "no voyage is selected" };
      const outcome = await closeRequest(target);
      if (outcome.failure) {
        setError(`Voyage could not be closed: ${outcome.failure}`);
        return outcome;
      }
      if (outcome.value) await adopt(target);
      return outcome;
    },
    [adopt],
  );

  /**
   * Copy Voyage: the copy is persisted FIRST, then the original is closed/archived with its
   * audit PDF and supersession link.  On a failure the list is still refreshed, because the copy
   * may already exist — the failure sentence says exactly what happened.
   */
  const copy = useCallback(
    async (id: number) => {
      const outcome = await copyRequest(id);
      if (outcome.failure) {
        setError(`Voyage could not be copied: ${outcome.failure}`);
        await refresh();
        return outcome;
      }
      if (outcome.value) {
        await refresh();
        await select(outcome.value.copy.id);
      }
      return outcome;
    },
    [refresh, select],
  );

  /** Keeps a stale voyage open: stamps its stale acknowledgement so the scan stops flagging it. */
  const markStale = useCallback(
    async (id: number) => {
      const outcome = await staleAckRequest(id);
      if (outcome.failure) {
        setError(`Voyage could not be kept open: ${outcome.failure}`);
        return outcome;
      }
      await refresh();
      if (selectedRef.current === id) await reloadDetail();
      return outcome;
    },
    [refresh, reloadDetail],
  );

  /** Opens a baked audit PDF by voyage id (the path stays in Rust — Rule 11 §5). */
  const openAuditPdf = useCallback(async (id: number) => {
    const { failure } = await openAuditRequest(id);
    if (failure) {
      setError(`Audit PDF could not be opened: ${failure}`);
      return false;
    }
    return true;
  }, []);

  const dismissError = useCallback(() => setError(null), []);

  /** Re-reads the list and the active detail (a fork re-binds the voyage to another route). */
  const reload = useCallback(async () => {
    await refresh();
    await reloadDetail();
  }, [refresh, reloadDetail]);

  const routeChanged = Boolean(
    detail && detail.route_fingerprint !== detail.voyage.route_fingerprint,
  );

  const value = useMemo<VoyageContextValue>(
    () => ({
      voyages,
      loadingList,
      error,
      activeVoyageId,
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
      copy,
      reload,
      markStale,
      openAuditPdf,
      dismissError,
    }),
    [
      voyages,
      loadingList,
      error,
      activeVoyageId,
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
      copy,
      reload,
      markStale,
      openAuditPdf,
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

