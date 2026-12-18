import { useId } from "react";
import { cx } from "./cx";
import { FieldHeader } from "./FieldHeader";

/**
 * Watermelon UI — Slider (Rule 7 approved set).
 *
 * The bounded numeric control the chart display dimmer needs: a native `<input type="range">`
 * wrapped in the same field chrome (`ui-field` + `FieldHeader` + `ui-hint`) `Input` and `Textarea`
 * use, with a tabular value readout beside the label.
 *
 * Native semantics stay: arrow / Home / End traversal come free, and `aria-valuetext` carries the
 * formatted value ("60%") so a screen reader announces the unit rather than a bare fraction.  The
 * readout is `aria-hidden` because the range input already speaks the value.  The caller owns the
 * floor and ceiling through `min` / `max`; this control never invents one.
 */

export interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  /** Renders the readout and `aria-valuetext`; defaults to the raw number. */
  formatValue?: (value: number) => string;
  hint?: string;
  disabled?: boolean;
  id?: string;
  className?: string;
}

export function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  formatValue,
  hint,
  disabled = false,
  id,
  className,
}: SliderProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const display = formatValue ? formatValue(value) : String(value);

  return (
    <div className={cx("ui-field", className)}>
      <div className="ui-slider__head">
        <FieldHeader label={label} inputId={inputId} />
        <span className="ui-slider__value" aria-hidden="true">
          {display}
        </span>
      </div>
      <input
        type="range"
        id={inputId}
        className="ui-slider__input"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-valuetext={display}
        aria-describedby={hintId}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      {hint ? (
        <p className="ui-hint" id={hintId}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export default Slider;
