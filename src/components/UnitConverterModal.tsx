import { useEffect, useId, useRef, useState } from "react";

import { isTauriRuntime } from "../ipc";
import { describeThrowable } from "../logging";
import type { DensityReadings, UnitCatalog, UnitConversion } from "../types";
import { convertUnit, densityReadings, loadUnitCatalog, registerCustomUnit } from "../units";
import {
  Badge,
  Button,
  Card,
  Combobox,
  Input,
  Modal,
  Spinner,
  Toast,
  type ComboboxOption,
} from "./ui";

/**
 * Opt-in unit converter — a modal over the Rust catalogue (`src-tauri/src/units.rs`, `units_api.rs`).
 *
 * Shipped **unmounted**, like the shell skeletons beside it: the dashboard's default startup is
 * deliberately unchanged, and a fork opens this from wherever it wants a converter.  The wiring is
 * one piece of state and one entry in `MainHeader`'s `actions` slot:
 *
 *   const [converterOpen, setConverterOpen] = useState(false);
 *
 *   <MainHeader
 *     …
 *     actions={
 *       <Button
 *         variant="icon"
 *         aria-label="Open the unit converter"
 *         title="Unit converter"
 *         onClick={() => setConverterOpen(true)}
 *       >
 *         ⇄
 *       </Button>
 *     }
 *   />
 *   <UnitConverterModal open={converterOpen} onClose={() => setConverterOpen(false)} />
 *
 * What the surface refuses to do, and why:
 *
 *  - **It never converts.**  Every answer comes from `convert_unit`; the view renders `display`,
 *    which Rust formatted, so there is no second digit policy in this file.
 *  - **It never hides a refusal.**  A cross-dimension pair without a specific gravity, an unknown
 *    spelling, a factor that is not a number — each arrives as Rust's own sentence and is shown.
 *  - **Custom units are disclosed inline, never in a nested dialog.**  A stacked modal is where
 *    focus traps and Escape ambiguity come from; the section expands in place (`aria-expanded`) and
 *    folds again once the unit is registered.
 *  - **No icon dependency.**  The glyphs are text (⇄ · ＋ · ✓), so adding a converter adds no package.
 */

/** A unit as a picker row: the spelling a conversion is asked with, and where it came from. */
interface UnitChoice extends ComboboxOption {
  dimension: string;
  dimensionLabel: string;
  custom: boolean;
}

/** The dimension filter's "no filter" value — the default, so a volume and a mass stay reachable. */
const ALL_DIMENSIONS = "";

/** Every unit in the catalogue, flattened for the two pickers. */
function flatten(catalog: UnitCatalog): UnitChoice[] {
  return catalog.dimensions.flatMap((dimension) =>
    dimension.units.map((unit) => ({
      value: unit.symbol,
      label: unit.symbol,
      hint: unit.id === unit.symbol ? dimension.label : `${unit.id} · ${dimension.label}`,
      dimension: dimension.id,
      dimensionLabel: dimension.label,
      custom: unit.custom,
    })),
  );
}

export interface UnitConverterModalProps {
  open: boolean;
  onClose: () => void;
}

export function UnitConverterModal({ open, onClose }: UnitConverterModalProps) {
  const addSectionId = useId();

  // Without the Tauri bridge no command answers, and `safeInvoke` resolves its fallback silently —
  // so the absence is detected once and stated, instead of leaving a spinner turning forever.
  const [offline] = useState(() => !isTauriRuntime());

  const [catalog, setCatalog] = useState<UnitCatalog | null>(null);
  const [catalogFailure, setCatalogFailure] = useState<string | null>(null);

  const [dimensionId, setDimensionId] = useState(ALL_DIMENSIONS);
  const [dimensionText, setDimensionText] = useState("All dimensions");
  const [valueText, setValueText] = useState("1");
  const [fromText, setFromText] = useState("");
  const [toText, setToText] = useState("");

  const [conversion, setConversion] = useState<UnitConversion | null>(null);
  const [conversionFailure, setConversionFailure] = useState<string | null>(null);

  const [gravityText, setGravityText] = useState("");
  const [readings, setReadings] = useState<DensityReadings | null>(null);
  const [readingsFailure, setReadingsFailure] = useState<string | null>(null);

  const [copyState, setCopyState] = useState<"idle" | "copied">("idle");
  const [copyReason, setCopyReason] = useState<string | null>(null);
  const copyTimer = useRef<number | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [draft, setDraft] = useState({ id: "", symbol: "", factor: "", offset: "" });
  const [draftDimensionId, setDraftDimensionId] = useState("");
  const [draftDimensionText, setDraftDimensionText] = useState("");
  const [registerFailure, setRegisterFailure] = useState<string | null>(null);
  const [registered, setRegistered] = useState<string | null>(null);
  const [registering, setRegistering] = useState(false);

  // A conversion is asked for only when the field holds a number: an empty value is not an error.
  const numericValue = Number(valueText.trim());
  const valueReady = valueText.trim() !== "" && Number.isFinite(numericValue);
  const gravityValue = gravityText.trim() === "" ? null : Number(gravityText.trim());
  const gravityReady = gravityValue === null || Number.isFinite(gravityValue);
  const gravityForConversion = gravityReady ? gravityValue : null;

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setCatalogFailure(null);
    void loadUnitCatalog().then(({ value, failure }) => {
      if (cancelled) return;
      if (failure) {
        setCatalogFailure(failure);
        return;
      }
      if (!value) return;
      setCatalog(value);
      // Seed the pickers from the catalogue's own order, so opening the dialog already shows a real
      // conversion instead of two empty fields the operator has to guess at.
      const first = value.dimensions[0];
      setFromText((current) => current || first?.units[0]?.symbol || "");
      setToText((current) => current || first?.units[1]?.symbol || first?.units[0]?.symbol || "");
      setDraftDimensionId((current) => current || first?.id || "");
      setDraftDimensionText((current) => current || first?.label || "");
    });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open || !valueReady || fromText.trim() === "" || toText.trim() === "") {
      setConversion(null);
      setConversionFailure(null);
      return undefined;
    }
    let cancelled = false;
    void convertUnit(numericValue, fromText.trim(), toText.trim(), gravityForConversion).then(
      ({ value, failure }) => {
        if (cancelled) return;
        setConversion(value);
        setConversionFailure(failure);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [open, valueReady, numericValue, fromText, toText, gravityForConversion]);

  useEffect(() => {
    if (!open || gravityValue === null || !Number.isFinite(gravityValue)) {
      setReadings(null);
      setReadingsFailure(null);
      return undefined;
    }
    let cancelled = false;
    void densityReadings(gravityValue).then(({ value, failure }) => {
      if (cancelled) return;
      setReadings(value);
      setReadingsFailure(failure);
    });
    return () => {
      cancelled = true;
    };
  }, [open, gravityValue]);

  // One timer owns the "Copied ✓" acknowledgement, cancelled on unmount so it can never fire into a
  // closed dialog.
  useEffect(
    () => () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    },
    [],
  );

  const allUnits = catalog ? flatten(catalog) : [];
  const visibleUnits =
    dimensionId === ALL_DIMENSIONS
      ? allUnits
      : allUnits.filter((unit) => unit.dimension === dimensionId);

  const dimensionOptions: ComboboxOption[] = [
    { value: ALL_DIMENSIONS, label: "All dimensions", hint: `${allUnits.length} units` },
    ...(catalog?.dimensions ?? []).map((dimension) => ({
      value: dimension.id,
      label: dimension.label,
      hint: `${dimension.units.length} unit${dimension.units.length === 1 ? "" : "s"}`,
    })),
  ];

  const draftBaseSymbol =
    catalog?.dimensions.find((dimension) => dimension.id === draftDimensionId)?.base_symbol ?? "unit";

  function swapUnits(): void {
    setFromText(toText);
    setToText(fromText);
  }

  async function copyResult(): Promise<void> {
    if (!conversion) return;
    const text = `${conversion.display} ${toText.trim()}`.trim();
    try {
      await navigator.clipboard.writeText(text);
      setCopyState("copied");
      setCopyReason(null);
    } catch (err) {
      // Rule 8: the clipboard can refuse (an unfocused document, a locked-down webview).  The reason
      // is shown, and the result stays on screen to be selected by hand.
      setCopyReason(`The clipboard refused the copy (${describeThrowable(err)}).`);
      setCopyState("idle");
    }
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopyState("idle"), 1800);
  }

  async function submitCustomUnit(): Promise<void> {
    setRegisterFailure(null);
    setRegistered(null);
    const factor = Number(draft.factor.trim());
    if (draft.factor.trim() === "" || !Number.isFinite(factor)) {
      setRegisterFailure("Enter the factor as a number: how many base units one of these is.");
      return;
    }
    const offset = draft.offset.trim() === "" ? 0 : Number(draft.offset.trim());
    if (!Number.isFinite(offset)) {
      setRegisterFailure("Enter the offset as a number, or leave it blank for zero.");
      return;
    }
    setRegistering(true);
    const { value, failure } = await registerCustomUnit({
      id: draft.id,
      symbol: draft.symbol,
      dimension: draftDimensionId,
      factor,
      offset,
    });
    setRegistering(false);
    if (failure) {
      // The section stays open and the backend's own refusal is shown — it names the offending value.
      setRegisterFailure(failure);
      return;
    }
    if (!value) return;
    setCatalog(value);
    setRegistered(draft.id.trim());
    // The new unit becomes the target, so the operator sees it working rather than trusting a toast.
    setToText(draft.symbol.trim() === "" ? draft.id.trim() : draft.symbol.trim());
    setDraft({ id: "", symbol: "", factor: "", offset: "" });
  }

  return (
    <Modal
      open={open}
      title="Unit converter"
      size="lg"
      onClose={onClose}
      footer={
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="ui-stack ui-stack--loose">
        {offline ? (
          <Toast variant="warning" title="Offline preview">
            The Tauri backend is not connected, so no conversion can be performed. Everything below
            is the real surface, idle.
          </Toast>
        ) : null}
        {catalogFailure ? (
          <Toast variant="danger" title="Catalogue unavailable">
            {catalogFailure}
          </Toast>
        ) : null}
        {!catalog && !catalogFailure && !offline ? (
          <Spinner label="Loading the unit catalogue…" />
        ) : null}

        {catalog ? (
          <>
            <Combobox
              label="Dimension filter"
              hint="Narrows both unit lists. Every unit stays reachable under “All dimensions”, which is how a volume is compared with a mass."
              value={dimensionText}
              onValueChange={setDimensionText}
              selectedValue={dimensionId}
              options={dimensionOptions}
              onSelect={(value) => {
                setDimensionId(value);
                const dimension = catalog.dimensions.find((entry) => entry.id === value);
                if (!dimension) return;
                // Narrowing re-seeds both pickers inside the chosen dimension, so the operator is
                // never left holding a volume on one side and a mass on the other by accident.
                setFromText(dimension.units[0]?.symbol ?? "");
                setToText(dimension.units[1]?.symbol ?? dimension.units[0]?.symbol ?? "");
              }}
            />

            <div className="ui-cluster ui-cluster--wrap">
              <div className="ui-fill">
                <Input
                  label="Value"
                  value={valueText}
                  onChange={(event) => setValueText(event.target.value)}
                  inputMode="decimal"
                  mono
                  invalid={valueText.trim() !== "" && !valueReady}
                  hint={valueText.trim() !== "" && !valueReady ? "Not a number." : undefined}
                />
              </div>
              <div className="ui-fill">
                <Combobox
                  label="From"
                  listboxLabel="Source unit"
                  value={fromText}
                  onValueChange={setFromText}
                  options={visibleUnits}
                  selectedValue={fromText}
                />
              </div>
              <Button
                variant="secondary"
                aria-label="Swap the two units"
                title="Swap units"
                onClick={swapUnits}
              >
                ⇄
              </Button>
              <div className="ui-fill">
                <Combobox
                  label="To"
                  listboxLabel="Target unit"
                  value={toText}
                  onValueChange={setToText}
                  options={visibleUnits}
                  selectedValue={toText}
                />
              </div>
            </div>

            <Card variant="sunken" padding="sm">
              <div className="ui-stack">
                <div className="ui-cluster">
                  <span className="ui-label ui-fill">Result</span>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void copyResult()}
                    disabled={!conversion}
                  >
                    {copyState === "copied" ? "Copied ✓" : "Copy result"}
                  </Button>
                </div>

                {conversionFailure ? (
                  <Toast variant="warning" title="Not converted">
                    {conversionFailure}
                  </Toast>
                ) : conversion ? (
                  <div className="ui-stack ui-stack--tight">
                    <span className="ui-section-title ui-mono">
                      {`${conversion.display} ${toText.trim()}`}
                    </span>
                    <div className="ui-defrow">
                      <span className="ui-defrow__label">Dimension</span>
                      <span className="ui-defrow__value">{conversion.dimension_label}</span>
                    </div>
                    <div className="ui-defrow">
                      <span className="ui-defrow__label">As asked</span>
                      <span className="ui-defrow__value">
                        {`${valueText.trim()} ${conversion.from} → ${conversion.to}`}
                      </span>
                    </div>
                    {conversion.bridged ? (
                      <div className="ui-cluster ui-cluster--wrap">
                        <Badge variant="warning">density bridge</Badge>
                        <span className="ui-hint">
                          Bridged volume ↔ mass at specific gravity {gravityText.trim()}.
                        </span>
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <p className="ui-hint">Enter a value and pick both units.</p>
                )}

                {copyReason ? <p className="ui-hint ui-text--danger">{copyReason}</p> : null}
              </div>
            </Card>

            <Card variant="sunken" padding="sm">
              <div className="ui-stack ui-stack--tight">
                <span className="ui-label">Density bridge</span>
                <div className="ui-cluster ui-cluster--wrap">
                  <div className="ui-fill">
                    <Input
                      label="Specific gravity"
                      value={gravityText}
                      onChange={(event) => setGravityText(event.target.value)}
                      inputMode="decimal"
                      mono
                      invalid={gravityText.trim() !== "" && !gravityReady}
                      hint={
                        gravityText.trim() !== "" && !gravityReady
                          ? "Not a number."
                          : "Optional. Needed only to compare a volume with a mass."
                      }
                    />
                  </div>
                  <div className="ui-fill">
                    <div className="ui-defrow">
                      <span className="ui-defrow__label">PPG</span>
                      <span className="ui-defrow__value">
                        {readings ? readings.pounds_per_gallon.toFixed(4) : "—"}
                      </span>
                    </div>
                    <div className="ui-defrow">
                      <span className="ui-defrow__label">API</span>
                      <span className="ui-defrow__value">
                        {readings ? readings.api_gravity.toFixed(2) : "—"}
                      </span>
                    </div>
                  </div>
                </div>
                {readingsFailure ? (
                  <p className="ui-hint ui-text--danger">{readingsFailure}</p>
                ) : (
                  <p className="ui-hint">
                    PPG is quoted to four decimals — the 8.3454 field convention — and API gravity to
                    two, where the trade quotes it.
                  </p>
                )}
              </div>
            </Card>

            <Card variant="plain" padding="sm">
              <div className="ui-cluster">
                <span className="ui-label ui-fill">Custom units</span>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-expanded={addOpen}
                  aria-controls={addSectionId}
                  onClick={() => setAddOpen((current) => !current)}
                >
                  {addOpen ? "Close" : "＋ Add custom unit"}
                </Button>
              </div>

              {/* Inline disclosure, not a stacked modal: focus stays in one dialog and Escape has
                  exactly one meaning. */}
              <div id={addSectionId} hidden={!addOpen}>
                <div className="ui-stack">
                  <div className="ui-cluster ui-cluster--wrap">
                    <div className="ui-fill">
                      <Input
                        label="Name"
                        value={draft.id}
                        onChange={(event) => setDraft({ ...draft, id: event.target.value })}
                        mono
                        hint="How it will be asked for — “hogshead”."
                      />
                    </div>
                    <div className="ui-fill">
                      <Input
                        label="Symbol (optional)"
                        value={draft.symbol}
                        onChange={(event) => setDraft({ ...draft, symbol: event.target.value })}
                      />
                    </div>
                  </div>
                  <Combobox
                    label="Dimension"
                    listboxLabel="Dimension the custom unit converts within"
                    value={draftDimensionText}
                    onValueChange={setDraftDimensionText}
                    selectedValue={draftDimensionId}
                    options={dimensionOptions.filter((option) => option.value !== ALL_DIMENSIONS)}
                    onSelect={setDraftDimensionId}
                  />
                  <div className="ui-cluster ui-cluster--wrap">
                    <div className="ui-fill">
                      <Input
                        label="Factor"
                        value={draft.factor}
                        onChange={(event) => setDraft({ ...draft, factor: event.target.value })}
                        inputMode="decimal"
                        mono
                        hint={`How many ${draftBaseSymbol} is one of these.`}
                      />
                    </div>
                    <div className="ui-fill">
                      <Input
                        label="Offset (optional)"
                        value={draft.offset}
                        onChange={(event) => setDraft({ ...draft, offset: event.target.value })}
                        inputMode="decimal"
                        mono
                        hint="Only for a scale whose zero differs from the base unit's, such as a gauge."
                      />
                    </div>
                  </div>

                  {registerFailure ? (
                    <Toast variant="danger" title="Not registered">
                      {registerFailure}
                    </Toast>
                  ) : null}
                  {registered ? (
                    <Toast variant="success" title="Registered">
                      {`${registered} is in the pickers now, and survives a restart.`}
                    </Toast>
                  ) : null}

                  <div className="ui-cluster ui-cluster--end">
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => void submitCustomUnit()}
                      disabled={registering}
                    >
                      {registering ? "Registering…" : "Register unit"}
                    </Button>
                  </div>
                </div>
              </div>
            </Card>
          </>
        ) : null}
      </div>
    </Modal>
  );
}

export default UnitConverterModal;
