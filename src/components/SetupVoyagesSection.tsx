/**
 * SetupVoyagesSection.tsx — the `Routes & Voyages` drawer's **Voyages** tab (V013/V014).
 *
 * Two lists and one scan:
 *   • the **working list** (`draft` / `active`) — the voyages being planned;
 *   • the **archived list** behind the `Toggle` — closed audit dossiers (closed stamp, PDF path,
 *     supersession, `Open audit PDF`), reachable without cluttering active work;
 *   • the **stale-voyage scan** (`staleVoyages` in `src/voyage.ts`) — a pure scan run when this
 *     tab opens (never a startup popup), rendered as a card when it finds something, with
 *     `Close & Bake PDF`, `Keep Open`, and — for an unstarted draft only — `Discard Draft`.
 *
 * The route-first "New voyage" form is GATED: with no ready route only the refusal and the way
 * into `Routes` render — no inputs that cannot be used.  Composes the approved primitives only;
 * all data access lives in `VoyageProvider` / `src/voyageApi.ts` (Rules 1/2/11).
 */
import { useMemo, useState } from "react";

import { formatEpochSecs } from "../format";
import { routeReadiness, routeVoyageGate } from "../route";
import { isUnstartedDraft, staleVoyages } from "../voyage";
import type { VoyageDraft, VoyageSummary } from "../types";
import { useRoute } from "../routeProvider";
import { useVoyage } from "../voyageProvider";
import { VoyagePropertiesModal } from "./VoyagePropertiesModal";
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  Input,
  Modal,
  Spinner,
  Toast,
  Toggle,
  ToggleList,
} from "./ui";

export interface SetupVoyagesSectionProps {
  /** Opens the Routes tab — the refusal's way out. */
  onOpenRoutes?: () => void;
}

export function SetupVoyagesSection({ onOpenRoutes }: SetupVoyagesSectionProps) {
  const voyage = useVoyage();
  const route = useRoute();

  const [name, setName] = useState("");
  const [fromPort, setFromPort] = useState("");
  const [toPort, setToPort] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [discardTarget, setDiscardTarget] = useState<VoyageSummary | null>(null);
  /** The voyage whose property sheet is open, or `null`. */
  const [editVoyageId, setEditVoyageId] = useState<number | null>(null);

  /**
   * The gate reads the SELECTED route's stored detail (that is the one the operator is editing);
   * a template route is never offered as a voyage source.  With no route selected the gate is
   * asked with an empty list, so its refusal names Routes.
   */
  const gate = useMemo(() => {
    if (!route.detail) return routeVoyageGate([]);
    if (route.detail.route.is_template) {
      return {
        allowed: false,
        reason: `"${route.detail.route.name}" is a template route — pick a working route`,
        readyRouteId: null,
      };
    }
    return routeVoyageGate([
      {
        id: route.detail.route.id,
        name: route.detail.route.name,
        readiness: routeReadiness(route.detail.route, route.waypoints),
      },
    ]);
  }, [route.detail, route.waypoints]);

  // `Date.now` is read HERE, at the impure call site; `staleVoyages` itself is pure (check:display
  // forbids a clock inside `src/voyage.ts`).  The list is small, so the scan runs on every render
  // of this tab — which is exactly "when Voyages opens".
  const stale = staleVoyages(voyage.voyages, Math.floor(Date.now() / 1000));
  const working = voyage.voyages.filter((summary) => summary.status !== "archived");
  const archived = voyage.voyages.filter((summary) => summary.status === "archived");
  const shown = showArchived ? archived : working;

  async function onCreate() {
    setFailure(null);
    if (!gate.allowed || gate.readyRouteId === null) {
      setFailure(gate.reason ?? "no route is ready");
      return;
    }
    setBusy(true);
    const draft: VoyageDraft = {
      route_id: gate.readyRouteId,
      name,
      departure_port: fromPort,
      destination_port: toPort,
      planned_etd_epoch_secs: 0,
      planned_eta_epoch_secs: 0,
      departure_tz: "",
      arrival_tz: "",
      fore_draft_m: null,
      aft_draft_m: null,
      mean_draft_m: null,
      lightest_draft_m: null,
      notes: "",
      squat_ukc_notes: "",
      pilotage_notes: "",
      weather_notes: "",
      tides_currents_notes: "",
      vts_contingency_notes: "",
    };
    const outcome = await voyage.create(draft);
    setBusy(false);
    if (!outcome.value) {
      setFailure(outcome.failure ?? "the voyage could not be created");
      return;
    }
    setName("");
    setFromPort("");
    setToPort("");
  }

  async function onDiscardDraft() {
    const target = discardTarget;
    if (!target || busy) return;
    setBusy(true);
    await voyage.remove(target.id);
    setBusy(false);
    setDiscardTarget(null);
  }

  return (
    <div className="ui-stack">
      {voyage.error ? (
        <Toast variant="danger" title="Voyage problem" onDismiss={voyage.dismissError}>
          {voyage.error}
        </Toast>
      ) : null}

      {stale.length > 0 ? (
        <Card variant="sunken" padding="md">
          <CardHeader title={`Stale voyages (${stale.length})`} />
          <CardBody>
            <div className="ui-stack ui-stack--tight">
              <p className="ui-hint">
                Open voyages whose passage date has passed or that were left untouched. Close one to
                bake its audit PDF, keep it open, or discard a draft that never started.
              </p>
              {stale.map(({ voyage: summary, verdict }) => (
                <div key={summary.id} className="ui-stack ui-stack--tight">
                  <div className="ui-cluster">
                    <span className="ui-fill">{summary.name}</span>
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-disabled={busy ? "true" : undefined}
                      title={
                        busy
                          ? "Still working"
                          : "Close the voyage: bake the audit PDF and archive it"
                      }
                      onClick={() => {
                        if (!busy) void voyage.close(summary.id);
                      }}
                    >
                      Close &amp; Bake PDF
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-disabled={busy ? "true" : undefined}
                      title={busy ? "Still working" : "Keep this voyage open and stop flagging it"}
                      onClick={() => {
                        if (!busy) void voyage.markStale(summary.id);
                      }}
                    >
                      Keep Open
                    </Button>
                    {isUnstartedDraft(summary) ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-disabled={busy ? "true" : undefined}
                        title={busy ? "Still working" : "Delete this unstarted draft"}
                        onClick={() => {
                          if (!busy) setDiscardTarget(summary);
                        }}
                      >
                        Discard Draft
                      </Button>
                    ) : null}
                  </div>
                  <p className="ui-hint">{verdict.reason}</p>
                </div>
              ))}
            </div>
          </CardBody>
        </Card>
      ) : null}


      <Card variant="surface" padding="md">
        <CardHeader title="Voyages" />
        <CardBody>
          <div className="ui-stack ui-stack--tight">
            <ToggleList label="Voyage list">
              <Toggle
                title="Show archived voyages"
                state={showArchived ? "Archived dossiers" : "Working list"}
                description="Archived voyages are the closed audit dossiers — frozen behind their baked PDF."
                checked={showArchived}
                onChange={setShowArchived}
              />
            </ToggleList>
            {voyage.loadingList ? (
              <Spinner label="Reading the voyage list" />
            ) : shown.length === 0 ? (
              <p className="ui-hint">
                {showArchived
                  ? "No archived voyages yet — a closed voyage lands here with its audit PDF."
                  : "No voyages saved yet — create one from a ready route below."}
              </p>
            ) : (
              shown.map((summary) => {
                const active = voyage.activeVoyageId === summary.id;
                const archivedRow = summary.status === "archived";
                return (
                  <div
                    key={summary.id}
                    className="ui-stack ui-stack--tight route-row"
                    onDoubleClick={(event) => {
                      const target = event.target as HTMLElement;
                      if (target.closest("button")) return;
                      void voyage.select(summary.id);
                      setEditVoyageId(summary.id);
                    }}
                  >
                    <div className="ui-cluster">
                      <Button
                        variant={active ? "secondary" : "ghost"}
                        size="sm"
                        aria-current={active ? "page" : undefined}
                        onClick={() => void voyage.select(summary.id)}
                      >
                        {summary.name}
                      </Button>
                      <span className="ui-label ui-fill">{summary.status}</span>
                      {archivedRow ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-disabled={
                            summary.audit_pdf_relative_path === "" ? "true" : undefined
                          }
                          title={
                            summary.audit_pdf_relative_path === ""
                              ? "No audit PDF is recorded for this voyage"
                              : "Open the baked audit PDF"
                          }
                          onClick={() => {
                            if (summary.audit_pdf_relative_path !== "") {
                              void voyage.openAuditPdf(summary.id);
                            }
                          }}
                        >
                          Open PDF
                        </Button>
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => void voyage.remove(summary.id)}
                        >
                          Delete
                        </Button>
                      )}
                    </div>
                    <p className="ui-hint">
                      {summary.route_name || "—"} · {summary.departure_port || "—"} →{" "}
                      {summary.destination_port || "—"} ·{" "}
                      {archivedRow && summary.closed_epoch_secs > 0
                        ? `closed ${formatEpochSecs(summary.closed_epoch_secs)}`
                        : `updated ${formatEpochSecs(summary.updated_epoch_secs)}`}
                      {summary.superseded_by_voyage_id !== null
                        ? ` · superseded by voyage ${summary.superseded_by_voyage_id}`
                        : ""}
                      {archivedRow && summary.audit_pdf_relative_path !== ""
                        ? ` · ${summary.audit_pdf_relative_path}`
                        : ""}
                      {" · double-click for properties"}
                    </p>
                  </div>
                );
              })
            )}
          </div>
        </CardBody>
      </Card>


      <Card variant="sunken" padding="md">
        <CardHeader title="New voyage" />
        <CardBody>
          <div className="ui-stack ui-stack--tight">
            {gate.allowed ? (
              <>
                <p className="ui-hint">Route: {route.detail?.route.name ?? ""}</p>
                <Input
                  label="Name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
                <Input
                  label="Departure port"
                  value={fromPort}
                  onChange={(event) => setFromPort(event.target.value)}
                />
                <Input
                  label="Destination port"
                  value={toPort}
                  onChange={(event) => setToPort(event.target.value)}
                />
                {failure ? <p className="ui-hint ui-text--danger">{failure}</p> : null}
                <div className="ui-cluster">
                  <Button
                    variant="primary"
                    size="sm"
                    aria-disabled={busy || name.trim() === "" ? "true" : undefined}
                    title={
                      name.trim() === "" ? "A voyage needs a name" : "Create the voyage dossier"
                    }
                    onClick={() => {
                      if (!busy && name.trim() !== "") void onCreate();
                    }}
                  >
                    Create voyage
                  </Button>
                </div>
              </>
            ) : (
              <>
                <p className="ui-hint">{gate.reason ?? "no route is ready"}</p>
                {onOpenRoutes ? (
                  <div className="ui-cluster">
                    <Button variant="secondary" size="sm" onClick={onOpenRoutes}>
                      Go to Routes
                    </Button>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </CardBody>
      </Card>

      <Modal
        open={discardTarget !== null}
        title={discardTarget ? `Discard "${discardTarget.name}"?` : "Discard draft?"}
        size="sm"
        onClose={() => {
          if (!busy) setDiscardTarget(null);
        }}
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setDiscardTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              aria-disabled={busy ? "true" : undefined}
              title={busy ? "Still working" : "Delete this unstarted draft"}
              onClick={() => {
                void onDiscardDraft();
              }}
            >
              Discard draft
            </Button>
          </>
        }
      >
        <p className="ui-hint">
          An unstarted draft has no passages, ports or audit snapshot — discarding it deletes the
          row. Nothing is baked and nothing stays on disk.
        </p>
      </Modal>

      <VoyagePropertiesModal
        open={editVoyageId !== null}
        voyageId={editVoyageId}
        onClose={() => setEditVoyageId(null)}
      />
    </div>
  );
}

export default SetupVoyagesSection;
