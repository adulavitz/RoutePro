import type { ReactNode } from "react";
import { cx } from "./cx";

/**
 * Watermelon UI — Radio (Rule 7 approved set).
 *
 * Single-choice control for small option sets, in two shapes of the **one** control (the same
 * one-control-two-presentations rule the switch follows):
 *
 *   • `dot` (default) — the radio circle beside each label, on a sunken pill strip.
 *   • `segment` — equal-width, evenly distributed **segmented buttons** with no radio circle: the
 *     unselected tile keeps the `--tab-border` rim and a raised hover, the selected tile takes the
 *     high-contrast ORANGE `--segment-active-bg` fill with `--segment-active-fg` copy (Rule 7 §8).
 *
 * Native radio inputs stay in the DOM — visually hidden, still focusable — in both shapes, so
 * arrow-key traversal and form semantics come for free.  `caption` is the visible row header a
 * segmented choice needs, and `help` is the `ⓘ` disclosure at the row's end (a `Popover` trigger
 * the caller supplies — never an inline paragraph, Rule 7 §8).
 */

/** The visual shape of the group: radio circles, or equal-width segmented buttons. */
export type RadioGroupVariant = "dot" | "segment";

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
  /** `dot` (default) or `segment` — the segmented-button shape, no radio circles. */
  variant?: RadioGroupVariant;
  /** Visible row header above the group (a segmented row reads as a titled control). */
  caption?: string;
  /** The `ⓘ` disclosure at the caption row's end — a `Popover` trigger the caller supplies. */
  help?: ReactNode;
}

export function RadioGroup<Value extends string>({
  name,
  label,
  value,
  options,
  onChange,
  disabled = false,
  className,
  variant = "dot",
  caption,
  help,
}: RadioGroupProps<Value>) {
  const segmented = variant === "segment";
  const group = (
    <div
      className={cx("ui-radio-group", segmented && "ui-radio-group--segment", className)}
      role="radiogroup"
      aria-label={label}
    >
      {options.map((option) => (
        <label
          className={cx("ui-radio", segmented && "ui-radio--segment")}
          key={option.value}
        >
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
          {segmented ? null : <span className="ui-radio__mark" aria-hidden="true" />}
          <span className="ui-radio__label">{option.label}</span>
        </label>
      ))}
    </div>
  );
  if (!caption && !help) return group;
  return (
    <div className="ui-stack ui-stack--tight">
      <div className="ui-cluster">
        {caption ? <span className="ui-label ui-fill">{caption}</span> : null}
        {help}
      </div>
      {group}
    </div>
  );
}

export default RadioGroup;
