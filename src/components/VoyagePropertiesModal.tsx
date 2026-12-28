/**
 * VoyagePropertiesModal.tsx — the voyage dossier's property sheet (V013–V016), opened by
 * double-clicking a voyage row in the Voyages tab.
 *
 * One compact, tabbed sheet — never a tall scrolling wall:
 *   • header band — name, bound route (with an **Open route** jump), status, and the
 *     **Route changed** warning with **Accept changes** when the stored fingerprint has diverged;
 *   • **Passage** — ports, ETD/ETA (UTC), departure / arrival time zones;
 *   • **Drafts & UKC** — fore / aft / mean / lightest draft and the squat / UKC narrative;
 *   • **BRM** — pilotage, weather, tides & currents, VTS / contingency;
 *   • **Audit** — the baked PDF record (path, bytes, SHA-256, closed stamp, superseded-by) and
 *     **Open audit PDF**.
 *
 * An archived voyage is frozen: every input is read-only and the mutating footer actions are
 * disabled with a reason.  Footer: **Copy voyage**, **Close & bake PDF**, **Cancel**,
 * **Save voyage**.  Composes the approved primitives only (Rules 1/2/11).
 */
import { useEffect, useState } from "react";

import { formatBytes, formatEpochSecs, formatUtcDateTimeInput, epochSecsFromUtcDateTimeInput } from "../format";
import type { VoyageDetail, VoyageDraft } from "../types";
import { useRoute } from "../routeProvider";
import { useVoyage } from "../voyageProvider";
import {
  Badge,
  Button,
  Input,
  Modal,
  RadioGroup,
  Spinner,
  Toast,
  Textarea,
} from "./ui";

type VoyageTab = "passage" | "drafts" | "brm" | "audit";

const VOYAGE_TABS = [
  { value: "passage", label: "Passage" },
  { value: "drafts", label: "Drafts & UKC" },
  { value: "brm", label: "BRM" },
  { value: "audit", label: "Audit" },
];

/** The form texts the sheet edits beside the draft (numbers and timestamps as typed). */
interface VoyageTexts {
  etd: string;
  eta: string;
  fore: string;
  aft: string;
  mean: string;
  lightest: string;
}

function draftOf(detail: VoyageDetail): VoyageDraft {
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
    squat_ukc_notes: voyage.squat_ukc_notes,
    pilotage_notes: voyage.pilotage_notes,
    weather_notes: voyage.weather_notes,
    tides_currents_notes: voyage.tides_currents_notes,
    vts_contingency_notes: voyage.vts_contingency_notes,
  };
}

function textsOf(detail: VoyageDetail): VoyageTexts {
  const text = (value: number | null) => (value === null ? "" : String(value));
  return {
    etd: formatUtcDateTimeInput(detail.voyage.planned_etd_epoch_secs),
    eta: formatUtcDateTimeInput(detail.voyage.planned_eta_epoch_secs),
    fore: text(detail.voyage.fore_draft_m),
    aft: text(detail.voyage.aft_draft_m),
    mean: text(detail.voyage.mean_draft_m),
    lightest: text(detail.voyage.lightest_draft_m),
  };
}

/** Blank → null; unparsable → NaN (refused by validation). */
function optionalNumber(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed === "") return null;
  const parsed = Number.parseFloat(trimmed);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

export interface VoyagePropertiesModalProps {
  open: boolean;
  /** The voyage the sheet edits (the provider's active detail must be it — the sheet waits). */
  voyageId: number | null;
  onClose: () => void;
}

export function VoyagePropertiesModal({ open, voyageId, onClose }: VoyagePropertiesModalProps) {
  const voyage = useVoyage();
  const route = useRoute();

  const [tab, setTab] = useState<VoyageTab>("passage");
  const [draft, setDraft] = useState<VoyageDraft | null>(null);
  const [texts, setTexts] = useState<VoyageTexts>({
    etd: "",
    eta: "",
    fore: "",
    aft: "",
    mean: "",
    lightest: "",
  });
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const detail = voyage.detail && voyage.detail.voyage.id === voyageId ? voyage.detail : null;
  const stamp = detail?.voyage.updated_epoch_secs ?? null;

  useEffect(() => {
    if (!open) return;
    setFailure(null);
    setTab("passage");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, voyageId]);

  useEffect(() => {
    if (!open) return;
    if (!detail) {
      setDraft(null);
      return;
    }
    setDraft(draftOf(detail));
    setTexts(textsOf(detail));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, voyageId, stamp]);

  const archived = detail?.voyage.status === "archived";

  async function onSave() {
    setFailure(null);
    if (!draft || archived) return;
    const etdText = texts.etd.trim();
    const etaText = texts.eta.trim();
    const etd = etdText === "" ? 0 : epochSecsFromUtcDateTimeInput(etdText);
    const eta = etaText === "" ? 0 : epochSecsFromUtcDateTimeInput(etaText);
    if (etd === null) {
      setFailure("the ETD must be YYYY-MM-DD HH:MM (UTC) or blank");
      return;
    }
    if (eta === null) {
      setFailure("the ETA must be YYYY-MM-DD HH:MM (UTC) or blank");
      return;
    }
    const next: VoyageDraft = {
      ...draft,
      planned_etd_epoch_secs: etd,
      planned_eta_epoch_secs: eta,
      fore_draft_m: optionalNumber(texts.fore),
      aft_draft_m: optionalNumber(texts.aft),
      mean_draft_m: optionalNumber(texts.mean),
      lightest_draft_m: optionalNumber(texts.lightest),
    };
    setBusy(true);
    const outcome = await voyage.update(next);
    setBusy(false);
    if (!outcome.value) {
      setFailure(outcome.failure ?? "the voyage could not be saved");
      return;
    }
    onClose();
  }

  async function onAcknowledge() {
    setFailure(null);
    setBusy(true);
    const outcome = await voyage.acknowledge();
    setBusy(false);
    if (!outcome.value) setFailure(outcome.failure ?? "the route change could not be accepted");
  }

  async function onCloseAndBake() {
    setFailure(null);
    setBusy(true);
    const outcome = await voyage.close();
    setBusy(false);
    if (outcome.failure) setFailure(outcome.failure);
  }

  async function onCopy() {
    setFailure(null);
    if (!detail) return;
    setBusy(true);
    const outcome = await voyage.copy(detail.voyage.id);
    setBusy(false);
    if (outcome.failure) {
      setFailure(outcome.failure);
      return;
    }
    onClose();
  }

  function editDraft(patch: Partial<VoyageDraft>) {
    if (archived) return;
    setDraft((current) => (current ? { ...current, ...patch } : current));
  }

  function editTexts(patch: Partial<VoyageTexts>) {
    if (archived) return;
    setTexts((current) => ({ ...current, ...patch }));
  }

  const title = detail ? `Voyage — ${detail.voyage.name}` : "Voyage properties";


  return (
    <Modal
      open={open}
      title={title}
      size="lg"
      onClose={() => {
        if (!busy) onClose();
      }}
      footer={
        <>
          <Button
            variant="ghost"
            size="sm"
            aria-disabled={busy || !detail || archived ? "true" : undefined}
            title={
              archived
                ? "An archived voyage is frozen"
                : detail
                  ? "Copy this voyage, then close and archive the original"
                  : undefined
            }
            onClick={() => {
              if (!busy && detail && !archived) void onCopy();
            }}
          >
            Copy voyage
          </Button>
          <Button
            variant="ghost"
            size="sm"
            aria-disabled={busy || !detail || archived ? "true" : undefined}
            title={
              archived
                ? "This voyage is already archived"
                : "Close the voyage: bake the audit PDF and archive it"
            }
            onClick={() => {
              if (!busy && detail && !archived) void onCloseAndBake();
            }}
          >
            Close &amp; bake PDF
          </Button>
          <span className="ui-fill" />
          <Button variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            aria-disabled={busy || !detail || archived ? "true" : undefined}
            title={archived ? "An archived voyage is frozen" : "Save the voyage dossier"}
            onClick={() => {
              if (!busy) void onSave();
            }}
          >
            Save voyage
          </Button>
        </>
      }
    >
      {!detail || !draft ? (
        <Spinner label="Reading the voyage" />
      ) : (
        <div className="ui-stack ui-stack--tight">
          {voyage.error ? (
            <Toast variant="danger" title="Voyage problem" onDismiss={voyage.dismissError}>
              {voyage.error}
            </Toast>
          ) : null}

          <div className="prop-sheet__strip">
            <Input
              label="Name"
              inputSize="sm"
              readOnly={archived}
              value={draft.name}
              onChange={(event) => editDraft({ name: event.target.value })}
            />
            <div className="ui-cluster">
              <span className="ui-label">Route</span>
              <span className="ui-fill">{detail.route_name || "—"}</span>
              <Button
                variant="ghost"
                size="sm"
                title="Open the bound route in Route Details"
                onClick={() => {
                  route.requestSelect(detail.voyage.route_id);
                  onClose();
                }}
              >
                Open route
              </Button>
            </div>
            <div className="ui-cluster">
              <span className="ui-label">Status</span>
              <span className="ui-fill ui-mono">{detail.voyage.status}</span>
              {voyage.routeChanged ? (
                <>
                  <Badge variant="warning">Route changed</Badge>
                  <Button
                    variant="secondary"
                    size="sm"
                    aria-disabled={busy || archived ? "true" : undefined}
                    title={
                      archived
                        ? "An archived voyage is frozen"
                        : "Accept the route's current fingerprint"
                    }
                    onClick={() => {
                      if (!busy && !archived) void onAcknowledge();
                    }}
                  >
                    Accept changes
                  </Button>
                </>
              ) : null}
            </div>
          </div>

          <RadioGroup
            variant="segment"
            name="voyageSheetTab"
            label="Voyage sheet tabs"
            value={tab}
            onChange={(value) => setTab(value as VoyageTab)}
            options={VOYAGE_TABS}
          />



          {tab === "passage" ? (
            <div className="prop-sheet">
              <div className="prop-sheet__col">
                <Input
                  label="Departure Port"
                  inputSize="sm"
                  readOnly={archived}
                  value={draft.departure_port}
                  onChange={(event) => editDraft({ departure_port: event.target.value })}
                />
                <Input
                  label="Destination Port"
                  inputSize="sm"
                  readOnly={archived}
                  value={draft.destination_port}
                  onChange={(event) => editDraft({ destination_port: event.target.value })}
                />
              </div>
              <div className="prop-sheet__col">
                <Input
                  label="ETD (UTC)"
                  title="YYYY-MM-DD HH:MM in UTC, or blank when not planned"
                  inputSize="sm"
                  mono
                  readOnly={archived}
                  value={texts.etd}
                  onChange={(event) => editTexts({ etd: event.target.value })}
                />
                <Input
                  label="ETA (UTC)"
                  title="YYYY-MM-DD HH:MM in UTC, or blank when not planned"
                  inputSize="sm"
                  mono
                  readOnly={archived}
                  value={texts.eta}
                  onChange={(event) => editTexts({ eta: event.target.value })}
                />
                <div className="prop-sheet__pair">
                  <Input
                    label="Dep TZ"
                    title="IANA departure time zone, e.g. Europe/Malta"
                    inputSize="sm"
                    readOnly={archived}
                    value={draft.departure_tz}
                    onChange={(event) => editDraft({ departure_tz: event.target.value })}
                  />
                  <Input
                    label="Arr TZ"
                    title="IANA arrival time zone"
                    inputSize="sm"
                    readOnly={archived}
                    value={draft.arrival_tz}
                    onChange={(event) => editDraft({ arrival_tz: event.target.value })}
                  />
                </div>
              </div>
            </div>
          ) : null}

          {tab === "drafts" ? (
            <div className="prop-sheet">
              <div className="prop-sheet__col">
                <div className="prop-sheet__pair">
                  <Input
                    label="Fore (m)"
                    inputSize="sm"
                    mono
                    readOnly={archived}
                    value={texts.fore}
                    onChange={(event) => editTexts({ fore: event.target.value })}
                  />
                  <Input
                    label="Aft (m)"
                    inputSize="sm"
                    mono
                    readOnly={archived}
                    value={texts.aft}
                    onChange={(event) => editTexts({ aft: event.target.value })}
                  />
                </div>
                <div className="prop-sheet__pair">
                  <Input
                    label="Mean (m)"
                    inputSize="sm"
                    mono
                    readOnly={archived}
                    value={texts.mean}
                    onChange={(event) => editTexts({ mean: event.target.value })}
                  />
                  <Input
                    label="Lightest (m)"
                    inputSize="sm"
                    mono
                    readOnly={archived}
                    value={texts.lightest}
                    onChange={(event) => editTexts({ lightest: event.target.value })}
                  />
                </div>
              </div>
              <div className="prop-sheet__col">
                <Textarea
                  label="Squat / UKC Notes"
                  rows={6}
                  value={draft.squat_ukc_notes}
                  readOnly={archived}
                  onChange={(event) => editDraft({ squat_ukc_notes: event.target.value })}
                />
              </div>
            </div>
          ) : null}

          {tab === "brm" ? (
            <div className="prop-sheet">
              <div className="prop-sheet__col">
                <Textarea
                  label="Pilotage"
                  rows={4}
                  value={draft.pilotage_notes}
                  readOnly={archived}
                  onChange={(event) => editDraft({ pilotage_notes: event.target.value })}
                />
                <Textarea
                  label="Weather"
                  rows={4}
                  value={draft.weather_notes}
                  readOnly={archived}
                  onChange={(event) => editDraft({ weather_notes: event.target.value })}
                />
              </div>
              <div className="prop-sheet__col">
                <Textarea
                  label="Tides / Currents"
                  rows={4}
                  value={draft.tides_currents_notes}
                  readOnly={archived}
                  onChange={(event) => editDraft({ tides_currents_notes: event.target.value })}
                />
                <Textarea
                  label="VTS / Contingency"
                  rows={4}
                  value={draft.vts_contingency_notes}
                  readOnly={archived}
                  onChange={(event) => editDraft({ vts_contingency_notes: event.target.value })}
                />
              </div>
            </div>
          ) : null}

          {tab === "audit" ? (
            <div className="prop-sheet">
              <div className="prop-sheet__col">
                <div className="ui-defrow">
                  <span className="ui-defrow__label">PDF</span>
                  <span className="ui-defrow__value">
                    {detail.voyage.audit_pdf_relative_path || "—"}
                  </span>
                </div>
                <div className="ui-defrow">
                  <span className="ui-defrow__label">Bytes</span>
                  <span className="ui-defrow__value">
                    {detail.voyage.audit_pdf_bytes > 0
                      ? `${detail.voyage.audit_pdf_bytes} (${formatBytes(detail.voyage.audit_pdf_bytes)})`
                      : "—"}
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
              <div className="prop-sheet__col">
                <div className="ui-defrow">
                  <span className="ui-defrow__label">SHA-256</span>
                  <span className="ui-defrow__value">{detail.voyage.audit_pdf_sha256 || "—"}</span>
                </div>
                <div className="ui-defrow">
                  <span className="ui-defrow__label">Superseded by</span>
                  <span className="ui-defrow__value">
                    {detail.voyage.superseded_by_voyage_id !== null
                      ? `voyage ${detail.voyage.superseded_by_voyage_id}`
                      : "—"}
                  </span>
                </div>
                <div className="ui-cluster">
                  <Button
                    variant="secondary"
                    size="sm"
                    aria-disabled={
                      detail.voyage.audit_pdf_relative_path === "" ? "true" : undefined
                    }
                    title={
                      detail.voyage.audit_pdf_relative_path === ""
                        ? "No audit PDF is recorded yet — close the voyage first"
                        : "Open the baked audit PDF"
                    }
                    onClick={() => {
                      if (detail.voyage.audit_pdf_relative_path !== "") {
                        void voyage.openAuditPdf(detail.voyage.id);
                      }
                    }}
                  >
                    Open audit PDF
                  </Button>
                </div>
              </div>
            </div>
          ) : null}

          <Textarea
            label="Notes"
            rows={2}
            value={draft.notes}
            readOnly={archived}
            onChange={(event) => editDraft({ notes: event.target.value })}
          />
          {failure ? <p className="ui-hint ui-text--danger">{failure}</p> : null}
        </div>
      )}
    </Modal>
  );
}

export default VoyagePropertiesModal;
