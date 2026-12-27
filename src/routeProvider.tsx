/**
 * routeProvider.tsx — the route's session state, shared by the drawer editor and the chart overlay.
 *
 * Mounted once in `App.tsx` so two surfaces read one state: the drawer's Routes / Route Details
 * editors work the route list and the waypoint draft through `src/routeApi.ts`, and `ChartView`
 * draws the same draft waypoints through `voyageOverlay.ts`.  Nothing here persists anything —
 * every write goes to Rust through the guarded door and the store's answer (the rows read back)
 * is what this provider holds (Rules 1/2/11).
 *
 * The waypoint draft is the editable list (`RouteWaypointInput[]`, no ids): its index IS the
 * order, so a reorder or a reset is a new array and `route_waypoints_replace` stamps `seq_order`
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
  Route,
  RouteDetail,
  RouteDraft,
  RouteSummary,
  RouteWaypoint,
  RouteWaypointInput,
} from "./types";
import {
  createRoute as createRouteRequest,
  deleteRoute as deleteRouteRequest,
  duplicateRoute as duplicateRouteRequest,
  loadRoute,
  loadRouteList,
  replaceRouteWaypoints,
  updateRoute as updateRouteRequest,
} from "./routeApi";
import { resetWaypointOverrides, validateRouteWaypoints, waypointInputFromRecord } from "./route";

/** What a consumer of `useRoute` sees. */
export interface RouteContextValue {
  /** The stored routes, newest-touched first; `[]` with `loadingList === false` means none yet. */
  routes: RouteSummary[];
  loadingList: boolean;
  /** The last failure (list load, detail load, delete, save) — dismissed by the operator. */
  error: string | null;
  /** The route the editors have selected, or `null` when none is. */
  selectedId: number | null;
  /** The selected route's stored record + ordered waypoints, or `null` while loading/absent. */
  detail: RouteDetail | null;
  loadingDetail: boolean;
  /** The editable waypoint draft (index = order); empty until a route is selected. */
  waypoints: RouteWaypointInput[];
  /** True when the draft differs from the stored rows. */
  dirty: boolean;
  refresh: () => Promise<void>;
  select: (id: number | null) => Promise<void>;
  create: (draft: RouteDraft) => Promise<DetailedInvoke<Route | null>>;
  update: (draft: RouteDraft) => Promise<DetailedInvoke<Route | null>>;
  duplicate: (id: number) => Promise<DetailedInvoke<Route | null>>;
  remove: (id: number) => Promise<boolean>;
  setWaypoints: (next: RouteWaypointInput[]) => void;
  /** Clears the four per-leg overrides on the selected rows (or the whole route). */
  resetOverrides: (rows: "all" | ReadonlyArray<number>) => void;
  /** Validates the draft, then replaces the route's waypoint list and adopts the stored rows. */
  save: () => Promise<DetailedInvoke<RouteWaypoint[] | null>>;
  discard: () => void;
  dismissError: () => void;
}

const RouteContext = createContext<RouteContextValue | null>(null);

/** The draft rows a stored detail seeds (the editable shape: no id / route_id / seq_order). */
function draftFromDetail(detail: RouteDetail | null): RouteWaypointInput[] {
  return detail ? detail.waypoints.map(waypointInputFromRecord) : [];
}

/** Holds the route list, the selected detail and the waypoint draft for the subtree below it. */
export function RouteProvider({ children }: { children: ReactNode }) {
  const [routes, setRoutes] = useState<RouteSummary[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetailState] = useState<RouteDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [waypoints, setWaypointsState] = useState<RouteWaypointInput[]>([]);
  const [dirty, setDirty] = useState(false);

  /** Refs are the synchronous truth the callbacks compare and submit against. */
  const selectedRef = useRef<number | null>(null);
  const detailRef = useRef<RouteDetail | null>(null);
  const waypointsRef = useRef<RouteWaypointInput[]>([]);

  const applyDetail = useCallback((next: RouteDetail | null) => {
    detailRef.current = next;
    setDetailState(next);
  }, []);

  const applyWaypoints = useCallback((next: RouteWaypointInput[], nextDirty: boolean) => {
    waypointsRef.current = next;
    setWaypointsState(next);
    setDirty(nextDirty);
  }, []);

  const refresh = useCallback(async () => {
    setLoadingList(true);
    const { value, failure } = await loadRouteList();
    setLoadingList(false);
    if (failure) {
      setError(`Routes unavailable: ${failure}`);
      return;
    }
    setRoutes(value ?? []);
  }, []);

  const select = useCallback(
    async (id: number | null) => {
      selectedRef.current = id;
      setSelectedId(id);
      applyDetail(null);
      applyWaypoints([], false);
      if (id === null) return;
      setLoadingDetail(true);
      const { value, failure } = await loadRoute(id);
      // A newer selection (or a deselect) won while this read was in flight.
      if (selectedRef.current !== id) return;
      setLoadingDetail(false);
      if (failure) {
        setError(`Route unavailable: ${failure}`);
        return;
      }
      if (!value) {
        setError(`Route ${id} could not be found`);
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
    async (draft: RouteDraft) => {
      const outcome = await createRouteRequest(draft);
      if (outcome.value) {
        await refresh();
        await select(outcome.value.id);
      }
      return outcome;
    },
    [refresh, select],
  );

  const update = useCallback(
    async (draft: RouteDraft) => {
      const id = selectedRef.current;
      if (id === null) return { value: null, failure: "no route is selected" };
      const outcome = await updateRouteRequest(id, draft);
      if (outcome.value) {
        const current = detailRef.current;
        if (current) applyDetail({ ...current, route: outcome.value });
        void refresh();
      }
      return outcome;
    },
    [applyDetail, refresh],
  );

  const duplicate = useCallback(
    async (id: number) => {
      const outcome = await duplicateRouteRequest(id);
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
      const outcome = await deleteRouteRequest(id);
      if (outcome.failure) {
        setError(`Route could not be deleted: ${outcome.failure}`);
        return false;
      }
      if (selectedRef.current === id) await select(null);
      await refresh();
      return true;
    },
    [refresh, select],
  );

  const setWaypoints = useCallback(
    (next: RouteWaypointInput[]) => {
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
    if (id === null) return { value: null, failure: "no route is selected" };
    const errors = validateRouteWaypoints(waypointsRef.current);
    if (errors.length > 0) return { value: null, failure: errors.join("; ") };
    const outcome = await replaceRouteWaypoints(id, waypointsRef.current);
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

  const value = useMemo<RouteContextValue>(
    () => ({
      routes,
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
      update,
      duplicate,
      remove,
      setWaypoints,
      resetOverrides,
      save,
      discard,
      dismissError,
    }),
    [
      routes,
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
      update,
      duplicate,
      remove,
      setWaypoints,
      resetOverrides,
      save,
      discard,
      dismissError,
    ],
  );

  return <RouteContext.Provider value={value}>{children}</RouteContext.Provider>;
}

/** The reader/writer hook. Throws outside a provider — a silent no-op surface is worse. */
export function useRoute(): RouteContextValue {
  const value = useContext(RouteContext);
  if (!value) {
    throw new Error("useRoute must be called inside <RouteProvider> (mounted in src/App.tsx).");
  }
  return value;
}

