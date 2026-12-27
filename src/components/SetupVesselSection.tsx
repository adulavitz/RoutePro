import {
  useEffect,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";

import { formatFullEpochSecs, relativeTime } from "../format";
import { EMPTY_VESSEL_INFO, type VesselInfo } from "../types";
import { useVessel } from "../vessel";
import { SetupInfoPopover } from "./SetupInfoPopover";
import { nextTabIndex } from "./tabKeys";
import { Button, Input, Textarea, Toast } from "./ui";

/**
 * SetupVesselSection.tsx — the **Vessel** view of the `Vessel & Resources` module, and the one
 * place the vessel record (SQLite V003 + V010) is edited.
 *
 * **Three sub-pages, one record.**  The top of the view is a row of navigation buttons in the same
 * pattern as the Charts drawer tabs (`role="tablist"`, roving tabindex through the shared
 * `nextTabIndex`, the curated `Button` wearing `.setup-drawer__tab`, the selected tile in the teal
 * `--tab-active-bg` fill with `--tab-active-fg` copy driven by `aria-selected` — Day / Dusk / Night
 * through the theme remap, never a raw hex).  The pages are:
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
 * **The record does not fight the form.**  Stored values are adopted only while the operator has
 * not started editing, so a `vessel:changed` reload landing mid-typing cannot erase a keystroke; a
 * refusal keeps the form and prints Rust's sentence.  Measurements are drafts (text) until the
 * save: a blank box is "not recorded" (`null` → SQL NULL, never a zero), anything else must be a
 * finite, non-negative number — the rule `VesselInfo::normalized()` applies in Rust, checked here
 * first so an impossible value is refused in place.
 *
 * **Data access.**  The record and the save arrive through `useVessel()`; `SetupDrawer` mounts the
 * `VesselProvider` around this module (the same way `SettingsWindow` wraps its vessel route), so
 * this section issues no IPC itself and performs no file or database access (Rules 1/2/11).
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

/** Every measurement field of the record — the drafts the form parses before a save. */
const NUMERIC_FIELDS = [
  "gross_tonnage",
  "net_tonnage",
  "gross_registered_tonnage",
  "deadweight_tonnage",
  "length_overall_m",
  "length_between_perpendiculars_m",
  "breadth_m",
  "deep_draft_m",
  "height_m",
  "daily_generator_consumption_l",
  "block_coefficient",
  "block_coefficient_reference_draft_m",
] as const;

type NumericField = (typeof NUMERIC_FIELDS)[number];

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
  | { kind: "measure"; key: NumericField; label: string; detail: string };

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
function pageOfField(key: NumericField): VesselPageId {
  const found = VESSEL_PAGES.find((page) => PAGE_ROWS[page.id].some((row) => row.key === key));
  return found?.id ?? "identity";
}

/** The printed label of a measurement field, for the in-place refusal sentence. */
function labelOfField(key: NumericField): string {
  for (const page of VESSEL_PAGES) {
    for (const row of PAGE_ROWS[page.id]) {
      if (row.key === key) return row.label;
    }
  }
  return key;
}

/* ------------------------------------------------------------ draft helpers -- */

/** The text a measurement box shows: the number, or a blank box for "not recorded". */
function measurementText(value: number | null): string {
  return value === null ? "" : String(value);
}

/** The twelve measurement drafts for one record — written out so a missing field is a type error. */
function draftFrom(record: VesselInfo): Record<NumericField, string> {
  return {
    gross_tonnage: measurementText(record.gross_tonnage),
    net_tonnage: measurementText(record.net_tonnage),
    gross_registered_tonnage: measurementText(record.gross_registered_tonnage),
    deadweight_tonnage: measurementText(record.deadweight_tonnage),
    length_overall_m: measurementText(record.length_overall_m),
    length_between_perpendiculars_m: measurementText(record.length_between_perpendiculars_m),
    breadth_m: measurementText(record.breadth_m),
    deep_draft_m: measurementText(record.deep_draft_m),
    height_m: measurementText(record.height_m),
    daily_generator_consumption_l: measurementText(record.daily_generator_consumption_l),
    block_coefficient: measurementText(record.block_coefficient),
    block_coefficient_reference_draft_m: measurementText(
      record.block_coefficient_reference_draft_m,
    ),
  };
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
  const { vessel, loading, error, save, dismissError } = useVessel();
  const [form, setForm] = useState<VesselInfo>(vessel ?? EMPTY_VESSEL_INFO);
  const [texts, setTexts] = useState<Record<NumericField, string>>(() =>
    draftFrom(vessel ?? EMPTY_VESSEL_INFO),
  );
  // True once the operator has typed: from then on the shared record may not overwrite the form.
  const [edited, setEdited] = useState(false);
  const [page, setPage] = useState<VesselPageId>("identity");
  const [saving, setSaving] = useState(false);
  const [invalidField, setInvalidField] = useState<NumericField | null>(null);
  const [notice, setNotice] = useState<VesselNotice | null>(null);

  useEffect(() => {
    if (edited) return;
    const next = vessel ?? EMPTY_VESSEL_INFO;
    setForm(next);
    setTexts(draftFrom(next));
  }, [vessel, edited]);

  const rows = PAGE_ROWS[page];
  const nameMissing = form.name.trim().length === 0;

  function update<K extends keyof VesselInfo>(key: K, value: VesselInfo[K]): void {
    setEdited(true);
    setForm((current) => ({ ...current, [key]: value }));
  }

  function updateMeasurement(key: NumericField, text: string): void {
    setEdited(true);
    setTexts((current) => ({ ...current, [key]: text }));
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
    for (const key of NUMERIC_FIELDS) {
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
        setEdited(false);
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
      {/* The sub-page row — the same tab pattern as the Charts drawer tabs (Rule 7 §8). */}
      <div
        className="setup-drawer__tabs"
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
              className="setup-drawer__tab"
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

