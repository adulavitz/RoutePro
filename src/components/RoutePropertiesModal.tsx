/**
 * RoutePropertiesModal.tsx — the Route properties sheet (V013/V014), opened by double-clicking a
 * route row in the Routes tab.
 *
 * A compact two-column sheet: identity (name, template flag, measured voyage usage) on the left,
 * calculation defaults (method, default symbol, planned speed, departure time zone, notes) on the
 * right.  Saving a route that 2+ open voyages reference is a decision, so `Save route` hands over
 * to `SharedRouteSaveModal` (Update shared route / Save as new route & bind here) instead of
 * writing silently — the same prompt the waypoint save uses.
 *
 * Composes the approved primitives only; all data access goes through the providers and the
 * guarded API doors (Rules 1/2/11).
 */
import { useEffect, useMemo, useRef, useState } from "react";

import {
  WAYPOINT_SYMBOLS,
  validateRouteDraft,
  waypointSymbolGlyph,
} from "../route";
import { loadRouteVoyageUsage } from "../routeApi";
import { forkRouteForVoyage } from "../voyageApi";
import type { RouteDraft, VoyageCalcMethod } from "../types";
import { useRoute } from "../routeProvider";
import { useVoyage } from "../voyageProvider";
import { SharedRouteSaveModal } from "./SharedRouteSaveModal";
import { Button, Combobox, Input, Modal, Spinner, Toast, Toggle, ToggleList } from "./ui";

const METHOD_LABELS: Readonly<Record<VoyageCalcMethod, string>> = {
  mercator: "Mercator (rhumb line)",
  great_circle: "Great circle",
  composite_gc: "Composite great circle",
};

const METHOD_OPTIONS = Object.entries(METHOD_LABELS).map(([value, label]) => ({ value, label }));

const SYMBOL_OPTIONS = WAYPOINT_SYMBOLS.map((value) => ({
  value,
  label: `${waypointSymbolGlyph(value)} ${value}`,
}));

/** The draft a stored route seeds (the sheet edits this, not the record). */
export function routeDraftOf(route: {
  name: string;
  default_calc_method: VoyageCalcMethod;
  default_wp_symbol: string;
  planned_speed_kn: number | null;
  departure_tz: string;
  is_template: boolean;
  notes: string;
}): RouteDraft {
  return {
    name: route.name,
    default_calc_method: route.default_calc_method,
    default_wp_symbol: route.default_wp_symbol,
    planned_speed_kn: route.planned_speed_kn,
    departure_tz: route.departure_tz,
    is_template: route.is_template,
    notes: route.notes,
  };
}

export interface RoutePropertiesModalProps {
  open: boolean;
  /** The route the sheet edits (its provider detail must be loaded — the sheet waits for it). */
  routeId: number | null;
  onClose: () => void;
}

export function RoutePropertiesModal({ open, routeId, onClose }: RoutePropertiesModalProps) {
  const route = useRoute();
  const voyage = useVoyage();

  const [draft, setDraft] = useState<RouteDraft | null>(null);
  const [methodText, setMethodText] = useState("");
  const [symbolText, setSymbolText] = useState("");
  const [speedText, setSpeedText] = useState("");
  const [usage, setUsage] = useState<{ open: number; archived: number } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [shared, setShared] = useState(0);
  const [sharedFailure, setSharedFailure] = useState<string | null>(null);
  const pendingDraftRef = useRef<RouteDraft | null>(null);

  const detail = route.detail && route.detail.route.id === routeId ? route.detail : null;
  const stamp = detail?.route.updated_epoch_secs ?? null;

  // The sheet edits the ACTIVE route (its detail is the provider's).  Opened for a route that is
  // not selected yet — a Routes-tab card's Properties action — it selects that route first, so
  // the form appears the moment the detail lands instead of showing a spinner forever.
  useEffect(() => {
    if (!open || routeId === null) return;
    if (detail !== null || route.activeRouteId === routeId) return;
    route.requestSelect(routeId);
  }, [open, routeId, detail, route.activeRouteId, route.requestSelect]);

  useEffect(() => {
    if (!open) return;
    if (!detail) {
      setDraft(null);
      return;
    }
    const next = routeDraftOf(detail.route);
    setDraft(next);
    setMethodText(METHOD_LABELS[next.default_calc_method] ?? "");
    setSymbolText(
      next.default_wp_symbol === "" ? "" : `${waypointSymbolGlyph(next.default_wp_symbol)} ${next.default_wp_symbol}`,
    );
    setSpeedText(next.planned_speed_kn === null ? "" : String(next.planned_speed_kn));
    setFailure(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, routeId, stamp]);

  // The measured usage on opening (read-only fact on the sheet; re-read on open only).
  useEffect(() => {
    if (!open || routeId === null) return;
    let cancelled = false;
    void (async () => {
      const { value, failure: reason } = await loadRouteVoyageUsage(routeId);
      if (cancelled) return;
      if (reason) {
        setUsage(null);
        return;
      }
      setUsage({ open: value?.open_count ?? 0, archived: value?.archived_count ?? 0 });
    })();
    return () => {
      cancelled = true;
    };
  }, [open, routeId]);

  const bindableVoyageId = useMemo(() => {
    if (!detail || !voyage.detail) return null;
    return voyage.detail.voyage.route_id === detail.route.id ? voyage.detail.voyage.id : null;
  }, [detail, voyage.detail]);

  function draftFromForm(): RouteDraft | null {
    if (!draft) return null;
    const speed = speedText.trim() === "" ? null : Number.parseFloat(speedText);
    return { ...draft, planned_speed_kn: speed };
  }

  async function saveNow(next: RouteDraft): Promise<boolean> {
    setBusy(true);
    const outcome = await route.update(next);
    setBusy(false);
    if (!outcome.value) {
      setFailure(outcome.failure ?? "the route could not be saved");
      return false;
    }
    onClose();
    return true;
  }

  async function onSave() {
    setFailure(null);
    setSharedFailure(null);
    const next = draftFromForm();
    if (!next) return;
    const errors = validateRouteDraft(next);
    if (errors.length > 0) {
      setFailure(errors.join("; "));
      return;
    }
    if (routeId === null) return;
    const { value, failure: reason } = await loadRouteVoyageUsage(routeId);
    if (reason) {
      setFailure(`the route's voyages could not be counted (${reason})`);
      return;
    }
    if ((value?.open_count ?? 0) >= 2) {
      pendingDraftRef.current = next;
      setShared(value?.open_count ?? 0);
      return;
    }
    await saveNow(next);
  }

  async function onUpdateShared() {
    const next = pendingDraftRef.current;
    if (!next || busy) return;
    setSharedFailure(null);
    pendingDraftRef.current = null;
    setShared(0);
    await saveNow(next);
  }

  async function onForkHere(name: string) {
    const next = pendingDraftRef.current;
    if (!next || busy || !detail) return;
    setSharedFailure(null);
    setBusy(true);
    const outcome = await forkRouteForVoyage(
      bindableVoyageId,
      { ...next, name, is_template: false },
      route.waypoints,
    );
    setBusy(false);
    if (!outcome.value) {
      setSharedFailure(outcome.failure ?? "the route could not be forked");
      return;
    }
    pendingDraftRef.current = null;
    setShared(0);
    await route.refresh();
    await route.select(outcome.value.route.id);
    if (bindableVoyageId !== null) await voyage.reload();
    onClose();
  }

  const usageText = usage
    ? `${usage.open} open · ${usage.archived} archived`
    : "—";

  return (

    <>
      <Modal
        open={open}
        title={detail ? `Route — ${detail.route.name}` : "Route properties"}
        size="lg"
        inert={shared > 0}
        onClose={() => {
          if (!busy) onClose();
        }}
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              aria-disabled={busy || !draft ? "true" : undefined}
              title={busy ? "Still working" : "Save the route defaults"}
              onClick={() => {
                if (!busy) void onSave();
              }}
            >
              Save route
            </Button>
          </>
        }
      >
        {!detail || !draft ? (
          <Spinner label="Reading the route" />
        ) : (
          <div className="ui-stack ui-stack--tight">
            {route.error ? (
              <Toast variant="danger" title="Route problem" onDismiss={route.dismissError}>
                {route.error}
              </Toast>
            ) : null}
            <div className="prop-sheet">
              <div className="prop-sheet__col">
                <Input
                  label="Name"
                  inputSize="sm"
                  value={draft.name}
                  onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                />
                <ToggleList label="Route kind">
                  <Toggle
                    title="Route template"
                    state={draft.is_template ? "Template" : "Working route"}
                    description="Save as route template — kept as a reusable starting point, offered in New route (From template), never as a voyage source."
                    checked={draft.is_template}
                    onChange={(checked) => setDraft({ ...draft, is_template: checked })}
                  />
                </ToggleList>
                <div className="ui-defrow">
                  <span className="ui-defrow__label">Voyages</span>
                  <span className="ui-defrow__value">{usageText}</span>
                </div>
              </div>
              <div className="prop-sheet__col">
                <Combobox
                  label="Calc Method"
                  value={methodText}
                  onValueChange={setMethodText}
                  selectedValue={draft.default_calc_method}
                  options={METHOD_OPTIONS}
                  onSelect={(value) => {
                    const method = value as VoyageCalcMethod;
                    setDraft({ ...draft, default_calc_method: method });
                    setMethodText(METHOD_LABELS[method] ?? value);
                  }}
                  emptyMessage="Pick one of the listed methods."
                />
                <Combobox
                  label="Default Symbol"
                  value={symbolText}
                  onValueChange={setSymbolText}
                  selectedValue={draft.default_wp_symbol}
                  options={SYMBOL_OPTIONS}
                  onSelect={(value) => {
                    setDraft({ ...draft, default_wp_symbol: value });
                    setSymbolText(`${waypointSymbolGlyph(value)} ${value}`);
                  }}
                  emptyMessage="Pick one of the listed symbols."
                />
                <Input
                  label="Planned Speed (kn)"
                  inputSize="sm"
                  mono
                  value={speedText}
                  onChange={(event) => setSpeedText(event.target.value)}
                />
                <Input
                  label="Departure TZ"
                  title="IANA time zone identifier, e.g. Europe/Malta"
                  inputSize="sm"
                  value={draft.departure_tz}
                  onChange={(event) => setDraft({ ...draft, departure_tz: event.target.value })}
                />
                <Input
                  label="Notes"
                  title="Free text — excluded from the route fingerprint (a note edit never raises the route-changed notice)"
                  inputSize="sm"
                  value={draft.notes}
                  onChange={(event) => setDraft({ ...draft, notes: event.target.value })}
                />
              </div>
            </div>
            <p className="ui-hint">
              {detail.waypoints.length} waypoint{detail.waypoints.length === 1 ? "" : "s"}
            </p>
            {failure ? <p className="ui-hint ui-text--danger">{failure}</p> : null}
          </div>
        )}
      </Modal>

      <SharedRouteSaveModal
        openCount={shared}
        routeName={detail?.route.name ?? ""}
        canBindHere={bindableVoyageId !== null}
        forkUnavailableReason={
          voyage.detail
            ? "The active voyage is bound to another route"
            : "No voyage is selected to bind"
        }
        busy={busy}
        failure={sharedFailure}
        onUpdateShared={() => {
          void onUpdateShared();
        }}
        onFork={(name) => {
          void onForkHere(name);
        }}
        onCancel={() => {
          if (busy) return;
          pendingDraftRef.current = null;
          setSharedFailure(null);
          setShared(0);
        }}
      />
    </>
  );
}

export default RoutePropertiesModal;
