import { useId, type InputHTMLAttributes } from "react";
import { cx } from "./cx";

/**
 * Watermelon UI — Input (Rule 7 approved set).
 *
 * Dark-mode-first single-line text field: sunken well, restrained border,
 * accent border + token focus halo on keyboard focus only.
 *
 * `label` / `hint` render the shared field chrome (`ui-field` + `ui-label` +
 * `ui-hint`) and are wired to the control through generated ids, so callers get
 * an accessible field without hand-rolling ids or `<label for>`.
 *
 * `inputSize` (not `size`) carries the control scale — `size` is a native HTML
 * attribute and is deliberately left untouched on the underlying element.
 */

export type InputSize = "sm" | "md" | "lg";

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "size"> {
  label?: string;
  hint?: string;
  /** Applies the invalid state (`aria-invalid` + danger border). */
  invalid?: boolean;
  inputSize?: InputSize;
  /** Monospace value — used for identifiers, epochs and paths. */
  mono?: boolean;
}

export function Input({
  label,
  hint,
  invalid = false,
  inputSize = "md",
  mono = false,
  id,
  className,
  ...rest
}: InputProps) {
  const generatedId = useId();
  const inputId = id ?? (label || hint ? generatedId : undefined);
  const hintId = hint && inputId ? `${inputId}-hint` : undefined;

  const control = (
    <input
      {...rest}
      id={inputId}
      aria-describedby={hintId}
      aria-invalid={invalid || undefined}
      className={cx(
        "ui-input",
        `ui-input--${inputSize}`,
        mono && "ui-input--mono",
        invalid && "ui-input--invalid",
        className,
      )}
    />
  );

  // A bare control when the caller supplies its own labelling.
  if (!label && !hint) return control;

  return (
    <div className="ui-field">
      {label ? (
        <label className="ui-label" htmlFor={inputId}>
          {label}
        </label>
      ) : null}
      {control}
      {hint ? (
        <p className="ui-hint" id={hintId}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export default Input;
