/**
 * RouteSwitchGuard.tsx — the one dirty-draft switch guard (V014).
 *
 * A route switch (another route in `Routes`, a voyage whose bound route differs, or deleting the
 * active route) parks itself in `RouteProvider.pendingSwitch` when the waypoint draft is unsaved.
 * This modal is the decision: **Save & switch** (validate + save, then switch — a refusal keeps the
 * modal open and says why), **Discard & switch**, **Cancel** (nothing changes).
 *
 * Mounted once inside the drawer's `Routes & Voyages` module so it is up whichever of the four tabs
 * is active — the guard belongs to the provider, the modal is only its face.  Composes the
 * approved primitives only; holds no data access of its own (Rules 1/2/11).
 */
import { useEffect, useState } from "react";

import { useRoute } from "../routeProvider";
import { Button, Modal } from "./ui";

export function RouteSwitchGuard() {
  const route = useRoute();
  const pending = route.pendingSwitch;
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setFailure(null);
    setBusy(false);
  }, [pending]);

  async function onSave() {
    if (busy) return;
    setFailure(null);
    setBusy(true);
    const reason = await route.saveAndSwitch();
    setBusy(false);
    if (reason) setFailure(reason);
  }

  async function onDiscard() {
    if (busy) return;
    setBusy(true);
    await route.discardAndSwitch();
    setBusy(false);
  }

  return (
    <Modal
      open={pending !== null}
      title={pending ? `Unsaved waypoint changes on "${pending.fromName}"` : "Unsaved changes"}
      size="sm"
      onClose={() => {
        if (!busy) route.cancelSwitch();
      }}
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={() => route.cancelSwitch()}>
            Cancel
          </Button>
          <Button
            variant="secondary"
            size="sm"
            aria-disabled={busy ? "true" : undefined}
            title={busy ? "Still working" : "Discard the unsaved waypoint changes and switch"}
            onClick={() => {
              void onDiscard();
            }}
          >
            Discard &amp; switch
          </Button>
          <Button
            variant="primary"
            size="sm"
            aria-disabled={busy ? "true" : undefined}
            title={busy ? "Still working" : "Save the waypoints, then switch"}
            onClick={() => {
              void onSave();
            }}
          >
            Save &amp; switch
          </Button>
        </>
      }
    >
      <div className="ui-stack ui-stack--tight">
        <p className="ui-hint">
          Switching away from this route leaves unsaved waypoint changes behind. Save them first,
          discard them, or cancel and stay on this route.
        </p>
        {failure ? <p className="ui-hint ui-text--danger">{failure}</p> : null}
      </div>
    </Modal>
  );
}

export default RouteSwitchGuard;
