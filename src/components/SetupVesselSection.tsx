import { useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";

import { formatFullEpochSecs, relativeTime } from "../format";
import {
  VESSEL_MEASUREMENT_FIELDS,
  type VesselInfo,
  type VesselMeasurementField,
} from "../types";
import { useVessel } from "../vessel";
import { SetupInfoPopover } from "./SetupInfoPopover";
import { nextTabIndex } from "./tabKeys";
import { Button, Input, Textarea, Toast } from "./ui";

/**
 * SetupVesselSection.tsx — the **Vessel** view of the `Vessel & Resources` module, and the one
 * place the vessel record (SQLite V003 + V010) is edited.
 *
 * **Three sub-pages, one record — and a child level, visibly.**  The top of the view is a row of
 * navigation buttons in the Charts tabs' pattern (`role="tablist"`, roving tabindex through the
 * shared `nextTabIndex`, the curated `Button`), **set apart from the module's own `Vessel` | `Units`
 * strip** by a hairline and light padding (`.setup-drawer__subtabs`, `--border-subtle`) because it
 * is the second level of one hierarchy.  The selected sub-page is therefore **not** the parent's
 * solid teal tile: it wears `.setup-drawer__subtab`, a recessed `--surface-sunken` tile in the tab
 * rim with `--accent-bright` semibold copy and a 2 px bottom accent — Day / Dusk / Night through the
 * theme remap, never a raw hex.  The pages are:
 *
 *   • **Identity & Compliance** — the identity a report header prints (name, IMO number, call sign,
 *     flag, port of registry, owner / operator, vessel type), the compliance numbers added in V010
 *     (MMSI, GT, NT, the legacy GRT and DWT) and the free-text notes.
 *   • **Dimensions & Clearance** — LOA (the navigation length), LBP (the stability dimension),
 *     breadth, deep draft and the mast height above the keel.  Air draft is **derived**
 *     (`height − lightest draft`) and the lightest draft is a voyage-plan value, so neither is a
 *     field here.
 *   • **Propulsion & Hydrostatics** — main engine type, fuel grade, generator type and daily
 *     generator consumption, the activity / ops mode basis those figures are quoted at, and the
 *     block coefficient (Cb) with its optional reference draft.  Main-engine fuel-burn tables and
 *     Excel hydrostatic-table ingestion are deliberately **not built yet** — the page says so
 *     rather than showing an empty control.
 *
 * **Two-column rows.**  Every field is a `.setup-drawer__field` grid — the label in the left third,
 * the control in the right two thirds — with the field's explanation behind the row's `ⓘ`
 * (`SetupInfoPopover`, anchored at the row's trailing edge so its 280 px panel stays inside the
 * 320 px drawer).
 *
 * **The draft outlives the view.**  The record being edited is the **provider's draft** (`draft` /
 * `updateDraft` from `useVessel()`), not local state: the `Vessel & Resources` module swaps `Vessel`
 * for `Units` inside the provider, which unmounts this section, so a local draft would be discarded
 * (and take the "Unsaved changes." hint with it) by a glance at the units.  A clean draft follows
 * the stored record — the first read and a `vessel:changed` reload re-seed it — while a dirty one
 * is left alone, so a reload cannot erase a keystroke; a refusal keeps the draft and prints Rust's
 * sentence.  Measurements are drafts (text) until the save: a blank box is "not recorded" (`null` →
 * SQL NULL, never a zero), anything else must be a finite, non-negative number — the rule
 * `VesselInfo::normalized()` applies in Rust, checked here first so an impossible value is refused
 * in place.  Because the draft outlives the view, there is a way to abandon it: **Discard** drops
 * it back to the stored record without saving anything.
 *
 * **Data access.**  The record, the draft and the save arrive through `useVessel()`; the
 * `VesselProvider` is mounted at the dashboard root (`src/App.tsx`, beside `RouteProvider` and
 * `VoyageProvider`, so the Route Report header names the same vessel), and this section issues no
 * IPC itself and performs no file or database access (Rules 1/2/11).  Leaving the
 * `Vessel & Resources` module keeps the draft — the provider outlives the module.
 */

/** The pages of the Vessel view, in tab order. */
export type VesselPageId = "identity" | "dimensions" | "propulsion";

export interface VesselPage {
  id: VesselPageId;
  label: string;
}

export const VESSEL_PAGES: ReadonlyArray<VesselPage> = [
  { id: "identity", label: "Identity & Compliance" },
  { id: "dimensions", label: "Dimensions & Clearance" },
  { id: "propulsion", label: "Propulsion & Hydrostatics" },
];

/** The page tab's stable id — the page panel's `aria-labelledby` target. */
export function vesselPageButtonId(id: VesselPageId): string {
  return `setup-vessel-page-${id}`;
}

const VESSEL_PANEL_ID = "setup-vessel-panel";

/** Every free-text field the record carries (notes are a `Textarea` of their own). */
type TextFieldKey =
  | "name"
  | "imo_number"
  | "call_sign"
  | "flag"
  | "port_of_registry"
  | "owner_operator"
  | "vessel_type"
  | "mmsi"
  | "main_engine_type"
  | "fuel_grade"
  | "generator_type"
  | "ops_mode";

/** One field row: a text field or a measurement, in the order its page renders it. */
type VesselRow =
  | { kind: "text"; key: TextFieldKey; label: string; detail: string; mono?: boolean }
  | { kind: "measure"; key: VesselMeasurementField; label: string; detail: string };

const PAGE_ROWS: Record<VesselPageId, ReadonlyArray<VesselRow>> = {
  identity: [
    {
      kind: "text",
      key: "name",
      label: "Vessel name",
      detail: "Required — the name a report and a splash screen show.",
    },
    {
      kind: "text",
      key: "imo_number",
      label: "IMO number",
      detail:
        "The IMO number as recorded. Kept as text, so a number formatted for reading stays that way.",
      mono: true,
    },
    {
      kind: "text",
      key: "call_sign",
      label: "Call sign",
      detail: "The radio call sign as recorded.",
      mono: true,
    },
    {
      kind: "text",
      key: "flag",
      label: "Flag",
      detail: "The flag state, as the vessel's certificate spells it.",
    },
    {
      kind: "text",
      key: "port_of_registry",
      label: "Port of registry",
      detail: "The port of registry recorded on the certificate.",
    },
    {
      kind: "text",
      key: "owner_operator",
      label: "Owner / operator",
      detail: "Owner, operator or manager — as the installation's paperwork writes it.",
    },
    {
      kind: "text",
      key: "vessel_type",
      label: "Vessel type",
      detail: "For example: offshore support vessel, anchor handler, crew boat.",
    },
    {
      kind: "text",
      key: "mmsi",
      label: "MMSI",
      detail:
        "Maritime Mobile Service Identity — nine digits, kept as text so a leading zero survives.",
      mono: true,
    },
    {
      kind: "measure",
      key: "gross_tonnage",
      label: "GT",
      detail: "Gross tonnage — the dimensionless GT measure, not a weight in tonnes.",
    },
    {
      kind: "measure",
      key: "net_tonnage",
      label: "NT",
      detail: "Net tonnage — the dimensionless NT measure.",
    },
    {
      kind: "measure",
      key: "gross_registered_tonnage",
      label: "GRT",
      detail:
        "Gross registered tonnage — the legacy measure, kept beside GT because older paperwork still quotes it. Optional.",
    },
    {
      kind: "measure",
      key: "deadweight_tonnage",
      label: "DWT",
      detail: "Deadweight tonnage — the weight the vessel may carry, in tonnes. Optional.",
    },
  ],
  dimensions: [
    {
      kind: "measure",
      key: "length_overall_m",
      label: "LOA (m)",
      detail: "Length overall — the navigation length, in metres.",
    },
    {
      kind: "measure",
      key: "length_between_perpendiculars_m",
      label: "LBP (m)",
      detail: "Length between perpendiculars — the stability and hydrostatic length, in metres.",
    },
    {
      kind: "measure",
      key: "breadth_m",
      label: "Breadth (m)",
      detail: "Moulded breadth, in metres.",
    },
    {
      kind: "measure",
      key: "deep_draft_m",
      label: "Deep draft (m)",
      detail:
        "Deep (design) draft, in metres. The volatile fore, aft, mean and lightest drafts belong to a voyage plan, not to this record.",
    },
    {
      kind: "measure",
      key: "height_m",
      label: "Height (m)",
      detail:
        "Top of mast above the keel, in metres. Air draft is derived as height − lightest draft, so it is not recorded here — the lightest draft is a voyage-plan value.",
    },
  ],
  propulsion: [
    {
      kind: "text",
      key: "main_engine_type",
      label: "Main engine",
      detail: "Main engine type — for example an 8-cylinder medium-speed diesel.",
    },
    {
      kind: "text",
      key: "fuel_grade",
      label: "Fuel grade",
      detail: "Fuel grade or type — for example MGO / DMA or VLSFO.",
    },
    {
      kind: "text",
      key: "generator_type",
      label: "Generators",
      detail: "Generator type — for example 3 × 800 kW diesel generator.",
    },
    {
      kind: "measure",
      key: "daily_generator_consumption_l",
      label: "Gen. burn (L/day)",
      detail:
        "Daily generator consumption in litres per day, at the activity mode recorded beside it.",
    },
    {
      kind: "text",
      key: "ops_mode",
      label: "Activity mode",
      detail:
        "The vessel activity / operations mode basis the figures are quoted at — transit, DP, standby in port. Free text: the list is open-ended.",
    },
    {
      kind: "measure",
      key: "block_coefficient",
      label: "Cb",
      detail:
        "Block coefficient (Cb) — a manual input for squat calculations. Greater than 0 and at most 1; a ship's Cb sits between roughly 0.5 and 0.9.",
    },
    {
      kind: "measure",
      key: "block_coefficient_reference_draft_m",
      label: "Cb ref. draft (m)",
      detail: "The draft the block coefficient was quoted at, in metres. Optional.",
    },
  ],
};

/** The page a field lives on — so an invalid draft jumps the operator to the field it is on. */
function pageOfField(key: VesselMeasurementField): VesselPageId {
  const found = VESSEL_PAGES.find((page) => PAGE_ROWS[page.id].some((row) => row.key === key));
  return found?.id ?? "identity";
}

/** The printed label of a measurement field, for the in-place refusal sentence. */
function labelOfField(key: VesselMeasurementField): string {
  for (const page of VESSEL_PAGES) {
    for (const row of PAGE_ROWS[page.id]) {
      if (row.key === key) return row.label;
    }
  }
  return key;
}

/**
 * Parses one measurement draft.  A blank box is "not recorded" (`null`); anything else must be a
 * finite, non-negative number — the same rule `VesselInfo::normalized()` applies in Rust, so the
 * form refuses what the record would refuse instead of waiting for the refusal to come back.
 */
function parseMeasurement(text: string): { value: number | null; ok: boolean } {
  const trimmed = text.trim();
  if (trimmed.length === 0) return { value: null, ok: true };
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0) return { value: null, ok: false };
  return { value, ok: true };
}

/* --------------------------------------------------------------------- rows -- */

/** One field row: the label in the left third, the control and its `ⓘ` in the right two thirds. */
function FieldRow({
  id,
  label,
  detail,
  children,
}: {
  id: string;
  label: string;
  detail: string;
  children: ReactNode;
}) {
  return (
    <div className="setup-drawer__field">
      <label className="ui-label" htmlFor={id}>
        {label}
      </label>
      <div className="ui-cluster">
        {children}
        <SetupInfoPopover title={label} detail={detail} />
      </div>
    </div>
  );
}

/** The notice the drawer prints under the save cluster: an acknowledgement or a refusal. */
interface VesselNotice {
  variant: "success" | "danger";
  title: string;
  message: string;
}


export function SetupVesselSection() {
  const { vessel, loading, error, save, dismissError, draft, updateDraft, resetDraft } =
    useVessel();
  const [page, setPage] = useState<VesselPageId>("identity");
  const [saving, setSaving] = useState(false);
  const [invalidField, setInvalidField] = useState<VesselMeasurementField | null>(null);
  const [notice, setNotice] = useState<VesselNotice | null>(null);

  // The draft lives in the provider: switching to `Units` and back keeps every keystroke.
  const form = draft.form;
  const texts = draft.texts;
  const edited = draft.dirty;
  const rows = PAGE_ROWS[page];
  const nameMissing = form.name.trim().length === 0;

  function update<K extends keyof VesselInfo>(key: K, value: VesselInfo[K]): void {
    updateDraft({ form: { ...form, [key]: value } });
  }

  function updateMeasurement(key: VesselMeasurementField, text: string): void {
    updateDraft({ texts: { ...texts, [key]: text } });
    if (invalidField === key) setInvalidField(null);
  }

  /** Roving-tabindex keyboard contract for the sub-page row (a real `tablist`). */
  function handlePageKeys(event: ReactKeyboardEvent<HTMLDivElement>) {
    const next = nextTabIndex(
      event.key,
      VESSEL_PAGES.findIndex((entry) => entry.id === page),
      VESSEL_PAGES.length,
    );
    if (next === null) return;
    event.preventDefault();
    const id = VESSEL_PAGES[next].id;
    setPage(id);
    document.getElementById(vesselPageButtonId(id))?.focus();
  }

  async function submit(): Promise<void> {
    // Parse every measurement on the record, not only the visible page's: an impossible value on
    // another page must not be able to ride a save.  The first one refused jumps to its page.
    const next: VesselInfo = { ...form };
    for (const key of VESSEL_MEASUREMENT_FIELDS) {
      const parsed = parseMeasurement(texts[key]);
      if (!parsed.ok) {
        setInvalidField(key);
        setPage(pageOfField(key));
        setNotice({
          variant: "danger",
          title: "Vessel not saved",
          message: `${labelOfField(key)} must be a number of 0 or more — or left blank when it is not recorded.`,
        });
        return;
      }
      next[key] = parsed.value;
    }
    setInvalidField(null);
    setSaving(true);
    try {
      const outcome = await save(next);
      if (outcome.value) {
        // `save` re-seeds the provider's draft from the row Rust stored, so the form is clean again.
        setNotice({
          variant: "success",
          title: "Vessel saved",
          message: `Stored for ${outcome.value.name}.`,
        });
      } else {
        setNotice({
          variant: "danger",
          title: "Vessel not saved",
          message: outcome.failure ?? "The record could not be stored.",
        });
      }
    } finally {
      setSaving(false);
    }
  }

  let recordLine: string;
  if (loading) {
    recordLine = "Reading the vessel record…";
  } else if (vessel && vessel.updated_epoch_secs > 0) {
    recordLine = `Last saved ${relativeTime(vessel.updated_epoch_secs)} · ${formatFullEpochSecs(
      vessel.updated_epoch_secs,
    )}.`;
  } else {
    recordLine = "No vessel recorded yet — every field except the name is optional.";
  }

  return (
    <div className="ui-stack">
      {/* The sub-page row — the same tab pattern as the Charts drawer tabs (Rule 7 §8), at the
          child level: a hairline and light padding separate it from the module's `Vessel` | `Units`
          strip above, and the selected sub-page is the recessed `setup-drawer__subtab` tile rather
          than the parent's solid teal fill. */}
      <div
        className="setup-drawer__subtabs"
        role="tablist"
        aria-label="Vessel sections"
        onKeyDown={handlePageKeys}
      >
        {VESSEL_PAGES.map((entry) => {
          const selected = page === entry.id;
          return (
            <Button
              key={entry.id}
              id={vesselPageButtonId(entry.id)}
              role="tab"
              variant="ghost"
              size="sm"
              block
              aria-selected={selected}
              aria-controls={VESSEL_PANEL_ID}
              tabIndex={selected ? 0 : -1}
              className="setup-drawer__tab setup-drawer__subtab"
              data-vessel-page={entry.id}
              onClick={() => setPage(entry.id)}
            >
              {entry.label}
            </Button>
          );
        })}
      </div>

      <div
        id={VESSEL_PANEL_ID}
        className="setup-drawer__panel"
        role="tabpanel"
        aria-labelledby={vesselPageButtonId(page)}
      >
        {rows.map((row) => {
          const id = `vessel-${row.key}`;
          if (row.kind === "measure") {
            return (
              <FieldRow key={row.key} id={id} label={row.label} detail={row.detail}>
                <Input
                  id={id}
                  className="ui-fill"
                  value={texts[row.key]}
                  disabled={saving}
                  inputMode="decimal"
                  invalid={invalidField === row.key}
                  onChange={(event) => updateMeasurement(row.key, event.target.value)}
                />
              </FieldRow>
            );
          }
          return (
            <FieldRow key={row.key} id={id} label={row.label} detail={row.detail}>
              <Input
                id={id}
                className="ui-fill"
                value={form[row.key]}
                disabled={saving}
                mono={row.mono}
                invalid={row.key === "name" && nameMissing}
                onChange={(event) => update(row.key, event.target.value)}
              />
            </FieldRow>
          );
        })}
        {page === "identity" ? (
          <Textarea
            label="Notes"
            hint="Free text — anything the identity fields above do not cover."
            rows={3}
            value={form.notes}
            disabled={saving}
            onChange={(event) => update("notes", event.target.value)}
          />
        ) : null}

        {page === "dimensions" ? (
          <p className="ui-hint">
            Air draft is derived (height − lightest draft), and the lightest draft — like the fore,
            aft and mean drafts — is a voyage-plan value with its own UTC timestamp, so it is not
            recorded on this vessel record.
          </p>
        ) : null}

        {page === "propulsion" ? (
          <p className="ui-hint">
            Main-engine fuel-burn tables and Excel hydrostatic-table ingestion are deliberately not
            built yet — they wait on the engine-parameter alignment and a Rust importer slice. The
            fields on this page are the basis they will read.
          </p>
        ) : null}
      </div>

      <div className="setup-drawer__divider" role="separator" />

      <div className="ui-cluster ui-cluster--wrap">
        <Button
          variant="primary"
          size="sm"
          disabled={saving || nameMissing || !edited}
          onClick={() => void submit()}
        >
          {saving ? "Saving…" : "Save vessel"}
        </Button>
        {edited ? <span className="ui-hint">Unsaved changes.</span> : null}
        {edited ? (
          <Button
            variant="ghost"
            size="sm"
            disabled={saving}
            onClick={resetDraft}
            title="Discard the unsaved edits and show the stored record again"
          >
            Discard
          </Button>
        ) : null}
      </div>
      <p className="ui-hint">{recordLine}</p>

      {error ? (
        <div className="ui-notice-stack">
          <Toast variant="danger" title="Vessel record unavailable" onDismiss={dismissError}>
            {error}
          </Toast>
        </div>
      ) : null}
      {notice ? (
        <div className="ui-notice-stack">
          <Toast variant={notice.variant} title={notice.title} onDismiss={() => setNotice(null)}>
            {notice.message}
          </Toast>
        </div>
      ) : null}


    </div>
  );
}

export default SetupVesselSection;

