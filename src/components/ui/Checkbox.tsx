import { useId, type ReactNode } from "react";
import { cx } from "./cx";

/**
 * Watermelon UI — Checkbox (Rule 7 approved set).
 *
 * The multi-select sibling of `Radio`, and the same shape: a hidden native
 * `<input type="checkbox">` carrying the real semantics, a square token-drawn
 * mark, and a `<label>` element so the words beside the box are part of the hit
 * area.  The mark is a CSS `::after` glyph rather than an icon component, which
 * is what keeps the control identical in both themes without a second asset.
 *
 * Used where a boolean is one option among several independent ones — a "remember me" on a sign-in
 * form, a set of display preferences, a multi-select grid of tiles (`boxed`).  A *setting that
 * changes what the application does* is a `Toggle` row instead; this is a form field.
 *
 * `hint` renders beneath the control (outside the `<label>`, linked through
 * `aria-describedby`) so an explanation is never swallowed into the accessible
 * name of the checkbox.
 */

export interface CheckboxProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  /** The visible text; clicking it toggles the box. */
  label: ReactNode;
  /** Optional sentence under the control, linked via `aria-describedby`. */
  hint?: string;
  disabled?: boolean;
  id?: string;
  /** Accessible name when `label` alone is not enough (e.g. an icon-only usage). */
  ariaLabel?: string;
  /**
   * Wraps the control in a rounded-rectangle tile (surface, border, radius) whose checked state
   * takes the accent fill + accent border a `Radio` option uses.  For a grid of multi-select
   * marks that should read as a set of tiles rather than a bare list of ticked boxes.
   */
  boxed?: boolean;
  className?: string;
}

export function Checkbox({
  checked,
  onChange,
  label,
  hint,
  disabled = false,
  id,
  ariaLabel,
  boxed = false,
  className,
}: CheckboxProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const hintId = hint ? `${inputId}-hint` : undefined;

  return (
    <div className={cx("ui-stack ui-stack--tight", className)}>
      <label className={cx("ui-checkbox", boxed && "ui-checkbox--boxed")} htmlFor={inputId}>
        <input
          type="checkbox"
          id={inputId}
          className="ui-checkbox__input"
          checked={checked}
          disabled={disabled}
          aria-label={ariaLabel}
          aria-describedby={hintId}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span className="ui-checkbox__mark" aria-hidden="true" />
        <span className="ui-checkbox__label">{label}</span>
      </label>
      {hint ? (
        <p className="ui-hint" id={hintId}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export default Checkbox;
