/**
 * SharedRouteSaveModal.tsx — the shared-route save prompt (V014).
 *
 * Saving edits to a route that 2+ OPEN voyages reference is a decision, never a silent side
 * effect: **Update shared route** (every open voyage then shows the non-blocking route-changed
 * notice until it accepts) or **Save as new route & bind here** (fork the edited route and
 * re-point the active voyage at the fork — Rust does both in one transaction), or Cancel.
 *
 * A pure dialog: the section owns the calls, this file owns the choice and the fork name.
 * Composes the approved primitives only (Rules 1/2/11).
 */
import { useEffect, useState } from "react";

import { Button, Input, Modal } from "./ui";

export interface SharedRouteSaveModalProps {
  /** How many open voyages reference the route being saved (0 = the dialog is closed). */
  openCount: number;
  /** The route's current name — the fork name is prefilled from it. */
  routeName: string;
  /** Whether the active voyage is bound to this route (i.e. "bind here" has a target). */
  canBindHere: boolean;
  /** Why the fork option is unavailable, when it is. */
  forkUnavailableReason: string | null;
  busy: boolean;
  /** A refusal from the chosen path — the dialog stays open and names it. */
  failure: string | null;
  onUpdateShared: () => void;
  onFork: (name: string) => void;
  onCancel: () => void;
}

export function SharedRouteSaveModal({
  openCount,
  routeName,
  canBindHere,
  forkUnavailableReason,
  busy,
  failure,
  onUpdateShared,
  onFork,
  onCancel,
}: SharedRouteSaveModalProps) {
  const [forkName, setForkName] = useState(`${routeName} (copy)`);

  useEffect(() => {
    setForkName(`${routeName} (copy)`);
  }, [routeName]);

  const forkLabel = canBindHere ? "Save as new route & bind here" : "Save as new route";

  return (
    <Modal
      open={openCount >= 2}
      title={`This route is shared by ${openCount} open voyages`}
      size="md"
      onClose={() => {
        if (!busy) onCancel();
      }}
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            variant="secondary"
            size="sm"
            aria-disabled={busy || forkName.trim() === "" ? "true" : undefined}
            title={
              !canBindHere
                ? (forkUnavailableReason ?? "No voyage is bound to this route")
                : forkName.trim() === ""
                  ? "A route needs a name"
                  : "Create a new route with these edits and bind the active voyage to it"
            }
            onClick={() => {
              if (!busy && forkName.trim() !== "") onFork(forkName.trim());
            }}
          >
            {forkLabel}
          </Button>
          <Button
            variant="primary"
            size="sm"
            aria-disabled={busy ? "true" : undefined}
            title={busy ? "Still working" : "Save the edits onto the shared route"}
            onClick={() => {
              if (!busy) onUpdateShared();
            }}
          >
            Update shared route
          </Button>
        </>
      }
    >
      <div className="ui-stack ui-stack--tight">
        <p className="ui-hint">
          {openCount} open voyages use this route. Saving onto it leaves each of them showing a
          route-changed notice until it accepts the change; archived voyages stay frozen.
        </p>
        <p className="ui-hint">
          Saving as a new route keeps the shared route as it was and puts your edits on a fork
          {canBindHere
            ? " that the active voyage is bound to."
            : ` that is not bound to a voyage (${forkUnavailableReason ?? "no voyage is selected"}).`}
        </p>
        <Input
          label="New route name"
          value={forkName}
          onChange={(event) => setForkName(event.target.value)}
        />
        {failure ? <p className="ui-hint ui-text--danger">{failure}</p> : null}
      </div>
    </Modal>
  );
}

export default SharedRouteSaveModal;
