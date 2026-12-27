/**
 * SetupVoyageDetailsSection.tsx — the `Routes & Voyages` drawer's **Voyage Details** tab (V013).
 *
 * The selected dossier: the route-changed notice (`routeChanged` — a non-blocking warning with
 * "Accept changes" → `voyage_acknowledge_route`), the passage fields (name, ports, time zones,
 * expected drafts, notes), the **Close voyage** action (bakes the hardcopy audit PDF and archives
 * the dossier — an archived voyage is frozen) and the audit snapshot record once closed.
 * Composes the approved primitives only; all data access lives in `VoyageProvider`.
 */
import { useEffect, useState } from "react";

import { formatEpochSecs } from "../format";
import type { VoyageDetail, VoyageDraft } from "../types";
import { useVoyage } from "../voyageProvider";
import { Badge, Button, Card, CardBody, CardHeader, Input, Spinner, Toast } from "./ui";

/** The dossier draft a stored detail seeds (null drafts stay null — never a fabricated zero). */
function draftFromDetail(detail: VoyageDetail): VoyageDraft {
  const voyage = detail.voyage;
  return {
    route_id: voyage.route_id,
    name: voyage.name,
    departure_port: voyage.departure_port,
    destination_port: voyage.destination_port,
    planned_etd_epoch_secs: voyage.planned_etd_epoch_secs,
    planned_eta_epoch_secs: voyage.planned_eta_epoch_secs,
    departure_tz: voyage.departure_tz,
    arrival_tz: voyage.arrival_tz,
    fore_draft_m: voyage.fore_draft_m,
    aft_draft_m: voyage.aft_draft_m,
    mean_draft_m: voyage.mean_draft_m,
    lightest_draft_m: voyage.lightest_draft_m,
    notes: voyage.notes,
  };
}

/** Parses an optional numeric draft field: blank → `null` (never a zero). */
function optionalNumber(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const value = Number.parseFloat(trimmed);
  return Number.isFinite(value) ? value : Number.NaN;
}

export function SetupVoyageDetailsSection() {
  const voyage = useVoyage();
  const { detail, loadingDetail, selectedId, routeChanged } = voyage;

  const [draft, setDraft] = useState<VoyageDraft | null>(null);
  const [draftText, setDraftText] = useState({ fore: "", aft: "", mean: "", lightest: "" });
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const storedId = detail?.voyage.id ?? null;
  const storedStamp = detail?.voyage.updated_epoch_secs ?? null;
  useEffect(() => {
    if (!detail) {
      setDraft(null);
      return;
    }
    setDraft(draftFromDetail(detail));
    const text = (value: number | null) => (value === null ? "" : String(value));
    setDraftText({
      fore: text(detail.voyage.fore_draft_m),
      aft: text(detail.voyage.aft_draft_m),
      mean: text(detail.voyage.mean_draft_m),
      lightest: text(detail.voyage.lightest_draft_m),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storedId, storedStamp]);

  async function onSave() {
    setFailure(null);
    if (!draft) return;
    setBusy(true);
    const outcome = await voyage.update({
      ...draft,
      fore_draft_m: optionalNumber(draftText.fore),
      aft_draft_m: optionalNumber(draftText.aft),
      mean_draft_m: optionalNumber(draftText.mean),
      lightest_draft_m: optionalNumber(draftText.lightest),
    });
    setBusy(false);
    if (!outcome.value) setFailure(outcome.failure ?? "the voyage could not be saved");
  }

  async function onAcknowledge() {
    setFailure(null);
    setBusy(true);
    const outcome = await voyage.acknowledge();
    setBusy(false);
    if (!outcome.value) setFailure(outcome.failure ?? "the route change could not be accepted");
  }

  async function onClose() {
    setFailure(null);
    setBusy(true);
    const outcome = await voyage.close();
    setBusy(false);
    if (outcome.failure) setFailure(outcome.failure);
  }

  if (selectedId === null) {
    return <p className="ui-hint">Select a voyage in Voyages to see its dossier.</p>;
  }

  const archived = detail?.voyage.status === "archived";

  return (
    <div className="ui-stack">
      {voyage.error ? (
        <Toast variant="danger" title="Voyage problem" onDismiss={voyage.dismissError}>
          {voyage.error}
        </Toast>
      ) : null}

      {loadingDetail ? (
        <Spinner label="Reading the voyage" />
      ) : detail && draft ? (
        <>
          <Card variant="surface" padding="md">
            <CardHeader title={detail.voyage.name} />
            <CardBody>
              <div className="ui-stack ui-stack--tight">
                <div className="ui-defrow">
                  <span className="ui-defrow__label">Route</span>
                  <span className="ui-defrow__value">{detail.route_name || "—"}</span>
                </div>
                <div className="ui-defrow">
                  <span className="ui-defrow__label">Status</span>
                  <span className="ui-defrow__value">
                    <Badge variant={archived ? "neutral" : "info"}>{detail.voyage.status}</Badge>
                  </span>
                </div>
                {routeChanged ? (
                  <div className="ui-cluster">
                    <Badge variant="warning">Route changed</Badge>
                    <span className="ui-hint ui-fill">
                      The route was edited after this voyage was created.
                    </span>
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-disabled={busy || archived ? "true" : undefined}
                      title={archived ? "An archived voyage is frozen" : undefined}
                      onClick={() => {
                        if (!busy && !archived) void onAcknowledge();
                      }}
                    >
                      Accept changes
                    </Button>
                  </div>
                ) : null}
              </div>
            </CardBody>
          </Card>

          <Card variant="surface" padding="md">
            <CardHeader title="Passage" />
            <CardBody>
              <div className="ui-stack ui-stack--tight">
                <Input
                  label="Name"
                  value={draft.name}
                  onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                />
                <Input
                  label="Departure port"
                  value={draft.departure_port}
                  onChange={(event) => setDraft({ ...draft, departure_port: event.target.value })}
                />
                <Input
                  label="Destination port"
                  value={draft.destination_port}
                  onChange={(event) => setDraft({ ...draft, destination_port: event.target.value })}
                />
                <Input
                  label="Departure time zone (IANA)"
                  value={draft.departure_tz}
                  onChange={(event) => setDraft({ ...draft, departure_tz: event.target.value })}
                />
                <Input
                  label="Arrival time zone (IANA)"
                  value={draft.arrival_tz}
                  onChange={(event) => setDraft({ ...draft, arrival_tz: event.target.value })}
                />

                <Input
                  label="Fore draft (m)"
                  inputSize="sm"
                  mono
                  value={draftText.fore}
                  onChange={(event) => setDraftText({ ...draftText, fore: event.target.value })}
                />
                <Input
                  label="Aft draft (m)"
                  inputSize="sm"
                  mono
                  value={draftText.aft}
                  onChange={(event) => setDraftText({ ...draftText, aft: event.target.value })}
                />
                <Input
                  label="Mean draft (m)"
                  inputSize="sm"
                  mono
                  value={draftText.mean}
                  onChange={(event) => setDraftText({ ...draftText, mean: event.target.value })}
                />
                <Input
                  label="Lightest draft (m)"
                  inputSize="sm"
                  mono
                  value={draftText.lightest}
                  onChange={(event) =>
                    setDraftText({ ...draftText, lightest: event.target.value })
                  }
                />
                <Input
                  label="Notes"
                  value={draft.notes}
                  onChange={(event) => setDraft({ ...draft, notes: event.target.value })}
                />
                {failure ? <p className="ui-hint ui-text--danger">{failure}</p> : null}
                <div className="ui-cluster">
                  <Button
                    variant="primary"
                    size="sm"
                    aria-disabled={busy || archived ? "true" : undefined}
                    title={archived ? "An archived voyage is frozen" : undefined}
                    onClick={() => {
                      if (!busy && !archived) void onSave();
                    }}
                  >
                    Save voyage
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    aria-disabled={busy || archived ? "true" : undefined}
                    title={
                      archived
                        ? "This voyage is already archived"
                        : "Close the voyage: bake the audit PDF and archive it"
                    }
                    onClick={() => {
                      if (!busy && !archived) void onClose();
                    }}
                  >
                    Close voyage
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void voyage.remove(detail.voyage.id)}
                  >
                    Delete voyage
                  </Button>
                </div>
              </div>
            </CardBody>
          </Card>

          {archived ? (
            <Card variant="sunken" padding="md">
              <CardHeader title="Audit snapshot" />
              <CardBody>
                <div className="ui-stack ui-stack--tight">
                  <div className="ui-defrow">
                    <span className="ui-defrow__label">PDF</span>
                    <span className="ui-defrow__value ui-mono">
                      {detail.voyage.audit_pdf_relative_path || "—"}
                    </span>
                  </div>
                  <div className="ui-defrow">
                    <span className="ui-defrow__label">Bytes</span>
                    <span className="ui-defrow__value ui-mono">
                      {detail.voyage.audit_pdf_bytes}
                    </span>
                  </div>
                  <div className="ui-defrow">
                    <span className="ui-defrow__label">SHA-256</span>
                    <span className="ui-defrow__value ui-mono">
                      {detail.voyage.audit_pdf_sha256 || "—"}
                    </span>
                  </div>
                  <div className="ui-defrow">
                    <span className="ui-defrow__label">Closed</span>
                    <span className="ui-defrow__value">
                      {detail.voyage.closed_epoch_secs > 0
                        ? formatEpochSecs(detail.voyage.closed_epoch_secs)
                        : "—"}
                    </span>
                  </div>
                </div>
              </CardBody>
            </Card>
          ) : null}
        </>
      ) : (
        <p className="ui-hint">This voyage could not be read.</p>
      )}
    </div>
  );
}

export default SetupVoyageDetailsSection;


