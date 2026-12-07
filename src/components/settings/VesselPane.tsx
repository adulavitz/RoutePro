/**
 * Vessel — the identity this installation works on, recorded in SQLite (V003).
 *
 * One of the panes under `src/components/settings/`, reached through the section barrel.  The record
 * is read and written through `useVessel()` — the shared provider state — so this pane never issues
 * an IPC call of its own and a save here updates every other surface showing the vessel.
 *
 * Two contract points:
 *
 *  • **The form does not fight the record.**  It adopts the stored values only while the operator has
 *    not started editing, so a reload landing mid-typing cannot erase a keystroke.
 *  • **A refusal keeps the form.**  Rust decides what a vessel is (a blank name, an over-long field),
 *    and its sentence is shown with the values still in place — the `FormModal` contract, in a pane.
 */
import { useEffect, useState } from "react";

import { formatFullEpochSecs, relativeTime } from "../../format";
import { EMPTY_VESSEL_INFO, type VesselInfo } from "../../types";
import { useVessel } from "../../vessel";
import { Button, Card, Input, Textarea, Toast, ToastRegion, useToasts } from "../ui";
import { DefRow, PaneHead } from "./parts";

export function VesselPane() {
  const { vessel, loading, error, save, dismissError } = useVessel();
  const [form, setForm] = useState<VesselInfo>(vessel ?? EMPTY_VESSEL_INFO);
  // True once the operator has typed: from then on the shared record may not overwrite the form.
  const [edited, setEdited] = useState(false);
  const [saving, setSaving] = useState(false);
  const { toasts, push, dismiss } = useToasts();

  useEffect(() => {
    if (!edited) setForm(vessel ?? EMPTY_VESSEL_INFO);
  }, [vessel, edited]);

  const nameMissing = form.name.trim().length === 0;

  function update<K extends keyof VesselInfo>(key: K, value: VesselInfo[K]): void {
    setEdited(true);
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function submit(): Promise<void> {
    setSaving(true);
    try {
      const outcome = await save(form);
      if (outcome.value) {
        setEdited(false);
        push({
          variant: "success",
          title: "Vessel information saved",
          message: `Stored for ${outcome.value.name}.`,
        });
      } else {
        push({
          variant: "danger",
          title: "Vessel information not saved",
          message: outcome.failure ?? "The record could not be stored.",
          // A failure stays on screen until it is dismissed.
          durationMs: 0,
        });
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PaneHead
        title="Vessel"
        subtitle="The vessel this installation works on — printed on reports and shown while the application starts."
      />
      <p className="ui-hint">
        One record per installation, stored in the application&apos;s own database. Every field except
        the name is optional, and an empty field is left out of a report header rather than printed
        blank.
      </p>

      {/* A read that failed is not "no vessel recorded yet" — it is a sentence with a reason. */}
      {error ? (
        <div className="ui-notice-stack">
          <Toast variant="danger" title="Vessel record unavailable" onDismiss={dismissError}>
            {error}
          </Toast>
        </div>
      ) : null}

      <Card variant="sunken" padding="md">
        <div className="ui-stack">
          <Input
            label="Vessel name"
            hint="Required — the name a report and a splash screen show."
            value={form.name}
            disabled={saving}
            invalid={nameMissing}
            onChange={(event) => update("name", event.target.value)}
          />
          <Input
            label="IMO number"
            hint="Recorded as text, so a number formatted for reading stays that way."
            value={form.imo_number}
            disabled={saving}
            mono
            onChange={(event) => update("imo_number", event.target.value)}
          />
          <Input
            label="Call sign"
            value={form.call_sign}
            disabled={saving}
            mono
            onChange={(event) => update("call_sign", event.target.value)}
          />
          <Input
            label="Flag"
            value={form.flag}
            disabled={saving}
            onChange={(event) => update("flag", event.target.value)}
          />
          <Input
            label="Port of registry"
            value={form.port_of_registry}
            disabled={saving}
            onChange={(event) => update("port_of_registry", event.target.value)}
          />
          <Input
            label="Owner / operator"
            value={form.owner_operator}
            disabled={saving}
            onChange={(event) => update("owner_operator", event.target.value)}
          />
          <Input
            label="Vessel type"
            value={form.vessel_type}
            disabled={saving}
            onChange={(event) => update("vessel_type", event.target.value)}
          />
          <Textarea
            label="Notes"
            hint="Free text — anything the identity fields above do not cover."
            rows={4}
            value={form.notes}
            disabled={saving}
            onChange={(event) => update("notes", event.target.value)}
          />

          <div className="ui-cluster ui-cluster--wrap">
            <Button
              variant="primary"
              disabled={saving || nameMissing || !edited}
              onClick={() => void submit()}
            >
              {saving ? "Saving…" : "Save vessel information"}
            </Button>
            {edited ? <span className="ui-hint">Unsaved changes.</span> : null}
          </div>
        </div>
      </Card>

      <Card variant="plain" padding="md">
        <span className="ui-label">Record</span>
        <div className="ui-stack ui-stack--tight about__rows">
          <DefRow
            label="Last saved"
            value={
              loading
                ? "reading the record…"
                : vessel && vessel.updated_epoch_secs > 0
                  ? `${relativeTime(vessel.updated_epoch_secs)} · ${formatFullEpochSecs(
                      vessel.updated_epoch_secs,
                    )}`
                  : "no vessel recorded yet"
            }
          />
          <DefRow
            label="Stored in"
            value="The application's own SQLite database, owned by the Rust backend."
          />
        </div>
      </Card>

      <ToastRegion toasts={toasts} onDismiss={dismiss} />
    </>
  );
}

export default VesselPane;
