import type { ReactNode } from "react";
import { cx } from "./cx";

/**
 * Watermelon UI — Radio (Rule 7 approved set).
 *
 * Segmented single-choice control for small option sets (the theme picker).
 * Native radio inputs stay in the DOM — visually hidden, still focusable — so
 * arrow-key traversal and form semantics come for free; the visual is a
 * token-styled pill set inside `ui-radio-group`.
 */

export interface RadioOption<Value extends string> {
  value: Value;
  label: ReactNode;
  disabled?: boolean;
}

export interface RadioGroupProps<Value extends string> {
  /** Shared native `name` for the group's inputs. */
  name: string;
  /** Accessible name for the group. */
  label: string;
  value: Value;
  options: ReadonlyArray<RadioOption<Value>>;
  onChange: (next: Value) => void;
  disabled?: boolean;
  className?: string;
}

export function RadioGroup<Value extends string>({
  name,
  label,
  value,
  options,
  onChange,
  disabled = false,
  className,
}: RadioGroupProps<Value>) {
  return (
    <div className={cx("ui-radio-group", className)} role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <label className="ui-radio" key={option.value}>
          <input
            type="radio"
            className="ui-radio__input"
            name={name}
            value={option.value}
            checked={option.value === value}
            disabled={disabled || option.disabled}
            onChange={(event) => {
              // Only the newly selected input fires a change; ignore the one
              // that merely lost the selection.
              if (event.target.checked) onChange(option.value);
            }}
          />
          <span className="ui-radio__mark" aria-hidden="true" />
          <span className="ui-radio__label">{option.label}</span>
        </label>
      ))}
    </div>
  );
}

export default RadioGroup;
