/**
 * SharedRouteSaveHost.tsx — the one host for the shared-route prompt (V016).
 *
 * Waypoint edits persist immediately, so a route that 2+ open voyages reference raises
 * `RouteProvider.pendingSharedSave` instead of writing silently.  This host renders the prompt
 * once, mounted by `ChartView` so it appears whichever surface made the edit (chart menu, drag,
 * card, properties sheet) and even with the drawer closed.
 *
 * The three answers: **Update shared route** (write the draft onto the shared route),
 * **Save as new route & bind here** (fork the draft into a new route and re-point the active
 * voyage at it — Rust does both in one transaction), **Cancel** (drop the edit).  Composes the
 * approved primitives only (Rules 1/2/11).
 */
import { useEffect, useState } from "react";

import { forkRouteForVoyage } from "../voyageApi";
import type { RouteDraft } from "../types";
import { useRoute } from "../routeProvider";
import { useVoyage } from "../voyageProvider";
import { SharedRouteSaveModal } from "./SharedRouteSaveModal";

export function SharedRouteSaveHost() {
  const route = useRoute();
  const voyage = useVoyage();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const pending = route.pendingSharedSave;

  useEffect(() => {
    setFailure(null);
    setBusy(false);
  }, [pending]);

  const bindableVoyageId =
    route.detail && voyage.detail && voyage.detail.voyage.route_id === route.detail.route.id
      ? voyage.detail.voyage.id
      : null;

  async function onUpdateShared() {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    await route.resolveSharedSave();
    setBusy(false);
  }

  async function onFork(name: string) {
    if (busy || !route.detail) return;
    setBusy(true);
    setFailure(null);
    const current = route.detail.route;
    const header: RouteDraft = {
      name,
      default_calc_method: current.default_calc_method,
      default_wp_symbol: current.default_wp_symbol,
      planned_speed_kn: current.planned_speed_kn,
      departure_tz: current.departure_tz,
      is_template: false,
      notes: current.notes,
    };
    const outcome = await forkRouteForVoyage(bindableVoyageId, header, route.waypoints);
    setBusy(false);
    if (!outcome.value) {
      setFailure(outcome.failure ?? "the route could not be forked");
      return;
    }
    route.clearSharedSave();
    await route.refresh();
    await route.select(outcome.value.route.id);
    if (bindableVoyageId !== null) await voyage.reload();
  }

  return (
    <SharedRouteSaveModal
      openCount={pending?.openCount ?? 0}
      routeName={route.detail?.route.name ?? ""}
      canBindHere={bindableVoyageId !== null}
      forkUnavailableReason={
        voyage.detail ? "The active voyage is bound to another route" : "No voyage is selected to bind"
      }
      busy={busy}
      failure={failure}
      onUpdateShared={() => {
        void onUpdateShared();
      }}
      onFork={(name) => {
        void onFork(name);
      }}
      onCancel={() => {
        if (!busy) route.cancelSharedSave();
      }}
    />
  );
}

export default SharedRouteSaveHost;
