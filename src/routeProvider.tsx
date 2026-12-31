/**
 * routeProvider.tsx — the route's session state, shared by the drawer editor and the chart overlay.
 *
 * Mounted once in `App.tsx` so two surfaces read one state: the drawer's Routes / Route Details
 * editors work the route list and the waypoint draft through `src/routeApi.ts`, and `ChartView`
 * draws the same draft waypoints through `voyageOverlay.ts`.  Nothing here persists anything —
 * every write goes to Rust through the guarded door and the store's answer (the rows read back)
 * is what this provider holds (Rules 1/2/11).
 *
 * **One active route** (`activeRouteId`): the route Route Details edits, the `routepro-voyage`
 * overlay draws and the waypoint Properties modal edits.  Selecting a *voyage* (VoyageProvider)
 * switches this through the same guarded door, which is what keeps the overlay, Route Details and
 * the route-changed notice aligned.
 *
 * **The dirty-draft switch guard lives here, once**: `requestSelect(id, then)` switches at once
 * when the draft is clean (or the route is not changing) and otherwise parks the switch in
 * `pendingSwitch` for `RouteSwitchGuard` to resolve as Save & switch / Discard & switch / Cancel.
 * `select(id)` is the unguarded form, used after a write that already committed the draft.
 *
 * The waypoint draft is the editable list (`RouteWaypointInput[]`, no ids): its index IS the
 * order, so a reorder or a reset is a new array and `route_waypoints_replace` stamps `seq_order`
 * from position.  `dirty` marks changes that have not been saved; `discard` re-seeds from the
 * stored detail; `routeRevision` bumps on every successful write so dependants (the voyage's
 * route-changed notice) re-read their derived facts.
 *
 * `// shortcut: the Route Details header form lives in its section, not here, so only the waypoint
 * draft is guarded; move it into the provider when operators report losing header edits.`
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
  createRouteWithWaypoints,
  deleteRoute as deleteRouteRequest,
  duplicateRoute as duplicateRouteRequest,
  loadRoute,
  loadRouteList,
  loadRouteVoyageUsage,
  replaceRouteWaypoints,
  updateRoute as updateRouteRequest,
} from "./routeApi";
import {
  DEFAULT_ROUTE_BUILD_DEFAULTS,
  validateRouteWaypoints,
  waypointCopyingPrevious,
  waypointInputFromRecord,
  waypointsEqual,
  type RouteBuildDefaults,
} from "./route";

/** A switch that is waiting on the operator because the waypoint draft is unsaved. */
export interface PendingRouteSwitch {
  /** The route the operator is switching TO (`null` = deselect). */
  readonly routeId: number | null;
  /** The route being left — the guard modal names it. */
  readonly fromName: string;
}

/** What a consumer of `useRoute` sees. */
export interface RouteContextValue {
  /** The stored routes, newest-touched first; `[]` with `loadingList === false` means none yet. */
  routes: RouteSummary[];
  loadingList: boolean;
  /** The last failure (list load, detail load, delete, save) — dismissed by the operator. */
  error: string | null;
  /** The one active route: the drawer edits it, the overlay draws it. */
  activeRouteId: number | null;
  /** The active route's stored record + ordered waypoints, or `null` while loading/absent. */
  detail: RouteDetail | null;
  loadingDetail: boolean;
  /** The editable waypoint draft (index = order); empty until a route is selected. */
  waypoints: RouteWaypointInput[];
  /** True when the draft differs from the stored rows. */
  dirty: boolean;
  /** Bumped after every successful route write so dependants re-read derived facts. */
  routeRevision: number;
  /** The guarded switch waiting on Save / Discard / Cancel, or `null`. */
  pendingSwitch: PendingRouteSwitch | null;
  /**
   * The shared-route prompt waiting for a waypoint write: `openCount` is the number of open
   * voyages, or `null` when no prompt is up.  Every waypoint edit commits immediately, so a route
   * 2+ open voyages reference raises this instead of writing silently.
   */
  pendingSharedSave: { readonly openCount: number } | null;
  /** Writes the pending draft onto the shared route (prompt: Update shared route). */
  resolveSharedSave: () => Promise<void>;
  /** Drops the pending draft and closes the prompt (prompt: Cancel). */
  cancelSharedSave: () => void;
  /** Closes the prompt without touching the draft (after a fork replaced the route). */
  clearSharedSave: () => void;
  /** True while the Route-Build workflow is armed for the active route. */
  routeBuildMode: boolean;
  /** Arms the Route-Build workflow for a route (default: the active one). */
  startRouteBuild: (routeId?: number) => void;
  /** Leaves the Route-Build workflow. */
  exitRouteBuild: () => void;
  /** The draft index whose Waypoint Properties sheet is open, or `null`. */
  waypointEditor: number | null;
  /** Opens the Waypoint Properties sheet for one draft waypoint (double-click, menu, card). */
  openWaypointProperties: (index: number) => void;
  closeWaypointProperties: () => void;
  /** Appends a waypoint at a fix (`Waypoint N`, N = its position). */
  addWaypoint: (lat: number, lon: number) => void;
  /** Inserts a waypoint after a draft index (re-sequences from the array position). */
  insertWaypoint: (afterIndex: number, lat: number, lon: number) => void;
  removeWaypoint: (index: number) => void;
  /**
   * Live draft patch (no write) — the drag updates the waypoint on every pointer move and commits
   * once on drop through `commitWaypoints()`.
   */
  updateWaypoint: (index: number, patch: Partial<RouteWaypointInput>) => void;
  /**
   * Applies a draft patch AND persists it now (`route_waypoints_replace`), raising the shared-route
   * prompt instead of writing when 2+ open voyages reference the route.
   */
  commitWaypoint: (index: number, patch: Partial<RouteWaypointInput>) => Promise<void>;
  /** Persists the current draft (add / insert / delete / drag drop / the explicit Save). */
  commitWaypoints: (next?: RouteWaypointInput[]) => Promise<DetailedInvoke<RouteWaypoint[] | null>>;
  refresh: () => Promise<void>;
  /** Unguarded select — used after a write that already committed the draft (create / fork). */
  select: (id: number | null) => Promise<void>;
  /**
   * Guarded select: switches at once when the draft is clean or the route is unchanged, and parks
   * the switch in `pendingSwitch` when leaving unsaved waypoint changes.  `then` runs after the
   * switch resolves (the voyage selection that triggered it).
   */
  requestSelect: (id: number | null, then?: () => void) => void;
  /** Resolves the pending switch by saving first — answers why, or `null` on success. */
  saveAndSwitch: () => Promise<string | null>;
  /** Resolves the pending switch by discarding the draft. */
  discardAndSwitch: () => Promise<void>;
  /** Cancels the pending switch; nothing changes. */
  cancelSwitch: () => void;
  create: (draft: RouteDraft) => Promise<DetailedInvoke<Route | null>>;
  /**
   * Creates a **working** route from a stored template: the template's defaults and stored
   * waypoints under `name`, with `is_template: false` — one `route_create_with_waypoints`
   * transaction, so a template copy can never exist as a header without its waypoints.
   */
  createFromTemplate: (templateId: number, name: string) => Promise<DetailedInvoke<Route | null>>;
  /**
   * The operator's route defaults — a new route is created from them and every waypoint dropped /
   * inserted in Route-Build mode inherits them.  Session state: the built-ins on launch.
   */
  routeDefaults: RouteBuildDefaults;
  /** Replaces the route defaults (the New-route dialog and Route Defaults write it). */
  setRouteDefaults: (next: RouteBuildDefaults) => void;
  /**
   * "Copy previous values" for the Route-Build / add-waypoint workflow: when ON, a newly added
   * waypoint copies the previous waypoint's `leg_speed_kn`, `turn_radius_nm`, `xtd_port_nm` and
   * `xtd_stbd_nm` instead of the route-build defaults (the first waypoint, and the mode when OFF,
   * take the defaults).  Session state, off on launch.
   */
  copyPreviousValues: boolean;
  /** Switches "Copy previous values" on or off. */
  setCopyPreviousValues: (next: boolean) => void;
  update: (draft: RouteDraft) => Promise<DetailedInvoke<Route | null>>;
  duplicate: (id: number) => Promise<DetailedInvoke<Route | null>>;
  remove: (id: number) => Promise<boolean>;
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

/** Holds the route list, the active detail and the waypoint draft for the subtree below it. */
export function RouteProvider({ children }: { children: ReactNode }) {
  const [routes, setRoutes] = useState<RouteSummary[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeRouteId, setActiveRouteId] = useState<number | null>(null);
  const [detail, setDetailState] = useState<RouteDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [waypoints, setWaypointsState] = useState<RouteWaypointInput[]>([]);
  const [dirty, setDirtyState] = useState(false);
  const [routeRevision, setRouteRevision] = useState(0);
  const [pendingSwitch, setPendingSwitch] = useState<PendingRouteSwitch | null>(null);
  const [pendingSharedSave, setPendingSharedSave] = useState<{ openCount: number } | null>(null);
  /** The route the Route-Build workflow was armed on; the mode follows the active route. */
  const [buildRouteId, setBuildRouteId] = useState<number | null>(null);
  const [waypointEditor, setWaypointEditor] = useState<number | null>(null);
  /**
   * The operator's route defaults (session state — the built-ins on launch): the New-route dialog
   * starts from them, Route Defaults edits them, and every waypoint dropped / inserted in
   * Route-Build mode inherits them.
   */
  const [routeDefaults, setRouteDefaultsState] = useState<RouteBuildDefaults>(
    DEFAULT_ROUTE_BUILD_DEFAULTS,
  );
  const routeDefaultsRef = useRef<RouteBuildDefaults>(DEFAULT_ROUTE_BUILD_DEFAULTS);
  const setRouteDefaults = useCallback((next: RouteBuildDefaults) => {
    routeDefaultsRef.current = next;
    setRouteDefaultsState(next);
  }, []);
  /**
   * "Copy previous values" — session state, off on launch.  The ref is the synchronous truth the
   * add / insert callbacks read.
   */
  const [copyPreviousValues, setCopyPreviousValuesState] = useState(false);
  const copyPreviousValuesRef = useRef(false);
  const setCopyPreviousValues = useCallback((next: boolean) => {
    copyPreviousValuesRef.current = next;
    setCopyPreviousValuesState(next);
  }, []);

  /** Refs are the synchronous truth the callbacks compare and submit against. */
  const selectedRef = useRef<number | null>(null);
  const detailRef = useRef<RouteDetail | null>(null);
  const waypointsRef = useRef<RouteWaypointInput[]>([]);
  const dirtyRef = useRef(false);
  const pendingRef = useRef<PendingRouteSwitch | null>(null);
  const pendingThenRef = useRef<(() => void) | null>(null);

  const applyDetail = useCallback((next: RouteDetail | null) => {
    detailRef.current = next;
    setDetailState(next);
  }, []);

  const applyWaypoints = useCallback((next: RouteWaypointInput[], nextDirty: boolean) => {
    waypointsRef.current = next;
    setWaypointsState(next);
    dirtyRef.current = nextDirty;
    setDirtyState(nextDirty);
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
      setActiveRouteId(id);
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

  const requestSelect = useCallback(
    (id: number | null, then?: () => void) => {
      // The active route is already the target: nothing is switched, so nothing is guarded and
      // nothing is re-read (a voyage on the active route selects straight away).
      if (id === selectedRef.current && detailRef.current) {
        then?.();
        return;
      }
      if (!dirtyRef.current || id === selectedRef.current) {
        void (async () => {
          await select(id);
          then?.();
        })();
        return;
      }
      const pending: PendingRouteSwitch = {
        routeId: id,
        fromName: detailRef.current?.route.name ?? "this route",
      };
      pendingRef.current = pending;
      pendingThenRef.current = then ?? null;
      setPendingSwitch(pending);
    },
    [select],
  );

  const cancelSwitch = useCallback(() => {
    pendingRef.current = null;
    pendingThenRef.current = null;
    setPendingSwitch(null);
  }, []);

  const create = useCallback(
    async (draft: RouteDraft) => {
      const outcome = await createRouteRequest(draft);
      if (outcome.value) {
        await refresh();
        requestSelect(outcome.value.id);
        setRouteRevision((revision) => revision + 1);
      }
      return outcome;
    },
    [refresh, requestSelect],
  );

  const createFromTemplate = useCallback(
    async (templateId: number, name: string) => {
      const source = await loadRoute(templateId);
      if (!source.value) {
        return {
          value: null,
          failure: source.failure ?? `route ${templateId} could not be read`,
        };
      }
      const template = source.value;
      // A template saved without a planned speed (or symbol) still makes a ready working route:
      // the operator's own defaults fill the gaps, so the copy does not open with a setup warning.
      const fallback = routeDefaultsRef.current;
      const header: RouteDraft = {
        name,
        default_calc_method: template.route.default_calc_method,
        default_wp_symbol:
          template.route.default_wp_symbol.trim() === ""
            ? fallback.wpSymbol
            : template.route.default_wp_symbol,
        planned_speed_kn: template.route.planned_speed_kn ?? fallback.speedKn,
        departure_tz: template.route.departure_tz,
        is_template: false,
        notes: template.route.notes,
      };
      const outcome = await createRouteWithWaypoints(
        header,
        template.waypoints.map(waypointInputFromRecord),
      );
      if (outcome.value) {
        await refresh();
        requestSelect(outcome.value.id);
        setRouteRevision((revision) => revision + 1);
      }
      return outcome;
    },
    [refresh, requestSelect],
  );

  const update = useCallback(
    async (draft: RouteDraft) => {
      const id = selectedRef.current;
      if (id === null) return { value: null, failure: "no route is selected" };
      const outcome = await updateRouteRequest(id, draft);
      if (outcome.value) {
        const current = detailRef.current;
        if (current) applyDetail({ ...current, route: outcome.value });
        setRouteRevision((revision) => revision + 1);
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
        requestSelect(outcome.value.id);
        setRouteRevision((revision) => revision + 1);
      }
      return outcome;
    },
    [refresh, requestSelect],
  );

  const removeNow = useCallback(
    async (id: number) => {
      const outcome = await deleteRouteRequest(id);
      if (outcome.failure) {
        setError(`Route could not be deleted: ${outcome.failure}`);
        return false;
      }
      if (selectedRef.current === id) await select(null);
      await refresh();
      setRouteRevision((revision) => revision + 1);
      return true;
    },
    [refresh, select],
  );

  const remove = useCallback(
    async (id: number) => {
      // Deleting the ACTIVE route while its waypoint draft is unsaved is a switch away from that
      // draft: the guard asks first.  Both answers end with the route gone — saving before the
      // delete is harmless because the row is deleted in the same breath.
      if (id === selectedRef.current && dirtyRef.current) {
        requestSelect(null, () => {
          void removeNow(id);
        });
        return true;
      }
      return removeNow(id);
    },
    [removeNow, requestSelect],
  );

  /* ---------------------------------------------------- route-build editing -- */

  const routeBuildMode = buildRouteId !== null && buildRouteId === activeRouteId;

  const startRouteBuild = useCallback(
    (routeId?: number) => {
      const target = routeId ?? selectedRef.current;
      if (target !== null) setBuildRouteId(target);
    },
    [],
  );

  const exitRouteBuild = useCallback(() => setBuildRouteId(null), []);

  const openWaypointProperties = useCallback((index: number) => setWaypointEditor(index), []);
  const closeWaypointProperties = useCallback(() => setWaypointEditor(null), []);

  /** Writes `list` as the route's waypoint list and adopts the stored rows. */
  const writeWaypoints = useCallback(
    async (id: number, list: RouteWaypointInput[]) => {
      const errors = validateRouteWaypoints(list);
      if (errors.length > 0) {
        const failure = errors.join("; ");
        setError(`Waypoints not saved: ${failure}`);
        return { value: null, failure };
      }
      const outcome = await replaceRouteWaypoints(id, list);
      if (outcome.failure) setError(`Waypoints not saved: ${outcome.failure}`);
      if (outcome.value) {
        const stored = outcome.value;
        // Re-read the route so its `updated_epoch_secs` (and anything derived from it) is the
        // store's stamp rather than a spliced guess; the stored waypoints stay the draft's seed.
        const fresh = await loadRoute(id);
        if (fresh.value && selectedRef.current === id) {
          applyDetail(fresh.value);
        } else {
          const current = detailRef.current;
          if (current) applyDetail({ ...current, waypoints: stored });
        }
        applyWaypoints(stored.map(waypointInputFromRecord), false);
        setRouteRevision((revision) => revision + 1);
        void refresh();
      }
      return outcome;
    },
    [applyDetail, applyWaypoints, refresh],
  );

  /**
   * Every waypoint edit lands in SQLite immediately (add / insert / delete / drag drop / Apply /
   * the explicit Save).  A route 2+ open voyages reference raises the shared-route prompt instead
   * of writing silently: the draft keeps the edit on screen and the prompt decides Update shared
   * route / Save as new route & bind here / Cancel.
   */
  const commitWaypoints = useCallback(
    async (next?: RouteWaypointInput[]) => {
      const id = selectedRef.current;
      if (id === null) return { value: null, failure: "no route is selected" };
      const current = waypointsRef.current;
      const list = next ?? current;
      // A blur on an untouched field must not cost a write, and a clean draft has nothing to
      // write: an identical list is answered with the stored rows and no round-trip.
      if (waypointsEqual(list, current) && (next !== undefined || !dirtyRef.current)) {
        return { value: detailRef.current?.waypoints ?? [], failure: null };
      }
      if (next) applyWaypoints(next, true);
      const { value, failure } = await loadRouteVoyageUsage(id);
      if (failure) {
        setError(`Waypoints not saved: the route's voyages could not be counted (${failure})`);
        return { value: null, failure };
      }
      const openCount = value?.open_count ?? 0;
      if (openCount >= 2) {
        setPendingSharedSave({ openCount });
        return { value: null, failure: null };
      }
      return writeWaypoints(id, list);
    },
    [applyWaypoints, writeWaypoints],
  );

  /** Applies a draft patch and persists it now (card edit, modal Apply). */
  const commitWaypoint = useCallback(
    async (index: number, patch: Partial<RouteWaypointInput>) => {
      const current = waypointsRef.current;
      if (index < 0 || index >= current.length) return;
      const next = current.map((row, position) =>
        position === index ? { ...row, ...patch } : row,
      );
      await commitWaypoints(next);
    },
    [commitWaypoints],
  );

  /** Prompt answer: Update shared route — write the draft onto the shared route. */
  const resolveSharedSave = useCallback(async () => {
    const id = selectedRef.current;
    setPendingSharedSave(null);
    if (id === null) return;
    await writeWaypoints(id, waypointsRef.current);
  }, [writeWaypoints]);

  /** Prompt answer: Cancel — drop the edit (the draft re-seeds from the stored rows). */
  const cancelSharedSave = useCallback(() => {
    setPendingSharedSave(null);
    applyWaypoints(draftFromDetail(detailRef.current), false);
  }, [applyWaypoints]);

  /** Closes the prompt without touching the draft (a fork replaced the route already). */
  const clearSharedSave = useCallback(() => setPendingSharedSave(null), []);

  /** A waypoint at the end of the draft — named `Waypoint N`, carrying the operator's defaults or,
   *  with "Copy previous values" on and a waypoint already there, the previous waypoint's leg
   *  fields (speed, turn radius and both XTD sides). */
  const addWaypoint = useCallback(
    (lat: number, lon: number) => {
      const current = waypointsRef.current;
      const previous =
        copyPreviousValuesRef.current && current.length > 0
          ? current[current.length - 1]
          : null;
      const next = [
        ...current,
        waypointCopyingPrevious(
          lat,
          lon,
          `Waypoint ${current.length + 1}`,
          routeDefaultsRef.current,
          previous,
        ),
      ];
      void commitWaypoints(next);
    },
    [commitWaypoints],
  );

  /**
   * Inserts at `afterIndex + 1`: the rows after it are re-sequenced by the array position (that is
   * what `seq_order` is — `route_waypoints_replace` stamps it from position).  With "Copy previous
   * values" on, the inserted waypoint copies the row it is inserted after.
   */
  const insertWaypoint = useCallback(
    (afterIndex: number, lat: number, lon: number) => {
      const current = waypointsRef.current;
      const at = Math.min(Math.max(afterIndex + 1, 0), current.length);
      const previousIndex = Math.min(Math.max(afterIndex, 0), current.length - 1);
      const previous =
        copyPreviousValuesRef.current && current.length > 0
          ? current[previousIndex]
          : null;
      const next = [...current];
      next.splice(
        at,
        0,
        waypointCopyingPrevious(
          lat,
          lon,
          `Waypoint ${at + 1}`,
          routeDefaultsRef.current,
          previous,
        ),
      );
      setWaypointEditor(null);
      void commitWaypoints(next);
    },
    [commitWaypoints],
  );

  const removeWaypoint = useCallback(
    (index: number) => {
      const current = waypointsRef.current;
      if (index < 0 || index >= current.length) return;
      setWaypointEditor(null);
      void commitWaypoints(current.filter((_, row) => row !== index));
    },
    [commitWaypoints],
  );

  /** Live draft patch only — the drag paints with this and commits once on drop. */
  const updateWaypoint = useCallback(
    (index: number, patch: Partial<RouteWaypointInput>) => {
      const current = waypointsRef.current;
      if (index < 0 || index >= current.length) return;
      applyWaypoints(
        current.map((row, position) => (position === index ? { ...row, ...patch } : row)),
        true,
      );
    },
    [applyWaypoints],
  );

  const saveNow = useCallback(async () => commitWaypoints(), [commitWaypoints]);

  const save = useCallback(async () => commitWaypoints(), [commitWaypoints]);

  const discard = useCallback(() => {
    applyWaypoints(draftFromDetail(detailRef.current), false);
  }, [applyWaypoints]);

  const saveAndSwitch = useCallback(async (): Promise<string | null> => {
    const outcome = await saveNow();
    if (outcome.failure) {
      return outcome.failure;
    }
    if (!outcome.value) {
      // The shared-route prompt took over the decision: drop the pending switch so the guard closes
      // underneath it and the two dialogs never stack.
      pendingRef.current = null;
      pendingThenRef.current = null;
      setPendingSwitch(null);
      return null;
    }
    const pending = pendingRef.current;
    if (!pending) return null;
    pendingRef.current = null;
    const then = pendingThenRef.current;
    pendingThenRef.current = null;
    setPendingSwitch(null);
    await select(pending.routeId);
    then?.();
    return null;
  }, [saveNow, select]);

  const discardAndSwitch = useCallback(async () => {
    const pending = pendingRef.current;
    pendingRef.current = null;
    const then = pendingThenRef.current;
    pendingThenRef.current = null;
    setPendingSwitch(null);
    applyWaypoints(draftFromDetail(detailRef.current), false);
    if (!pending) return;
    await select(pending.routeId);
    then?.();
  }, [applyWaypoints, select]);

  const dismissError = useCallback(() => setError(null), []);

  const value = useMemo<RouteContextValue>(
    () => ({
      routes,
      loadingList,
      error,
      activeRouteId,
      detail,
      loadingDetail,
      waypoints,
      dirty,
      routeRevision,
      pendingSwitch,
      pendingSharedSave,
      resolveSharedSave,
      cancelSharedSave,
      clearSharedSave,
      routeBuildMode,
      startRouteBuild,
      exitRouteBuild,
      waypointEditor,
      openWaypointProperties,
      closeWaypointProperties,
      addWaypoint,
      insertWaypoint,
      removeWaypoint,
      updateWaypoint,
      commitWaypoint,
      commitWaypoints,
      refresh,
      select,
      requestSelect,
      saveAndSwitch,
      discardAndSwitch,
      cancelSwitch,
      create,
      createFromTemplate,
      routeDefaults,
      setRouteDefaults,
      copyPreviousValues,
      setCopyPreviousValues,
      update,
      duplicate,
      remove,
      save,
      discard,
      dismissError,
    }),
    [
      routes,
      loadingList,
      error,
      activeRouteId,
      detail,
      loadingDetail,
      waypoints,
      dirty,
      routeRevision,
      pendingSwitch,
      pendingSharedSave,
      resolveSharedSave,
      cancelSharedSave,
      clearSharedSave,
      routeBuildMode,
      startRouteBuild,
      exitRouteBuild,
      waypointEditor,
      openWaypointProperties,
      closeWaypointProperties,
      addWaypoint,
      insertWaypoint,
      removeWaypoint,
      updateWaypoint,
      commitWaypoint,
      commitWaypoints,
      refresh,
      select,
      requestSelect,
      saveAndSwitch,
      discardAndSwitch,
      cancelSwitch,
      create,
      createFromTemplate,
      routeDefaults,
      setRouteDefaults,
      copyPreviousValues,
      setCopyPreviousValues,
      update,
      duplicate,
      remove,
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

