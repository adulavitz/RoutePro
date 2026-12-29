/**
 * RouteDefaultsModal.tsx — the **Route Defaults…** sheet (opened from Route Details' hamburger).
 *
 * View and edit the operator's route defaults at any time: the values a new route starts from and
 * every waypoint dropped / inserted in Route-Build mode inherits.  The fields are
 * `RouteDefaultsFields` (the same component the New-route dialog embeds); parsing and bounds live
 * in `parseRouteBuildDefaults`, and the caller persists the accepted record.
 */
import { useEffect, useState } from "react";

import {
  parseRouteBuildDefaults,
  routeBuildDefaultsText,
  type RouteBuildDefaults,
  type RouteBuildDefaultsText,
} from "../route";
import { RouteDefaultsFields } from "./RouteDefaultsFields";
import { Button, Modal } from "./ui";

export interface RouteDefaultsModalProps {
  open: boolean;
  /** The defaults in effect (provider state). */
  defaults: RouteBuildDefaults;
  /** Accepts the edited defaults (the caller writes provider state). */
  onSave: (next: RouteBuildDefaults) => void;
  onClose: () => void;
}

export function RouteDefaultsModal({ open, defaults, onSave, onClose }: RouteDefaultsModalProps) {
  const [text, setText] = useState<RouteBuildDefaultsText>(routeBuildDefaultsText(defaults));
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setText(routeBuildDefaultsText(defaults));
    setFailure(null);
  }, [open, defaults]);

  function onSaveClick() {
    setFailure(null);
    const parsed = parseRouteBuildDefaults(text);
    if (!parsed.value) {
      setFailure(parsed.failure);
      return;
    }
    onSave(parsed.value);
    onClose();
  }

  return (
    <Modal
      open={open}
      title="Route defaults"
      size="sm"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" onClick={onSaveClick}>
            Save defaults
          </Button>
        </>
      }
    >
      <div className="ui-stack ui-stack--tight">
        <p className="ui-hint">
          A new route starts from these values, and every waypoint dropped or inserted in
          Route-Builder mode inherits them.
        </p>
        <RouteDefaultsFields value={text} onChange={setText} />
        {failure ? <p className="ui-hint ui-text--danger">{failure}</p> : null}
      </div>
    </Modal>
  );
}

export default RouteDefaultsModal;
