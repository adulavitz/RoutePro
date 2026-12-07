import { useId, type ReactNode, type TextareaHTMLAttributes } from "react";
import { cx } from "./cx";
import { FieldHeader } from "./FieldHeader";

/**
 * Watermelon UI — Textarea (Rule 7 approved set).
 *
 * The multi-line counterpart to `Input`: it shares the same sunken well, border, focus halo and
 * field chrome (`FieldHeader`), so a pasted block and a single-line value cannot look like two
 * different design systems.  A single-line field would hide everything after the first wrap, which
 * is exactly what a pasted log excerpt or a block of notes does.
 *
 * The control composes the `ui-input` shell rather than restating it, and `ui-textarea` adds only
 * the multi-line geometry tokens: a minimum height, a vertical resize handle and body line-height.
 */

export interface TextareaProps
  extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "children"> {
  label?: string;
  hint?: string;
  /** Rendered beside the label as a disclosure affordance (the same `Popover` slot `Input` has). */
  help?: ReactNode;
  /** Applies the invalid state (`aria-invalid` + danger border). */
  invalid?: boolean;
  /** Monospace value — for pasted sheet text and regexes. */
  mono?: boolean;
}

export function Textarea({
  label,
  hint,
  help,
  invalid = false,
  mono = false,
  id,
  className,
  rows = 4,
  ...rest
}: TextareaProps) {
  const generatedId = useId();
  const textareaId = id ?? (label || hint ? generatedId : undefined);
  const hintId = hint && textareaId ? `${textareaId}-hint` : undefined;

  const control = (
    <textarea
      {...rest}
      id={textareaId}
      rows={rows}
      aria-describedby={hintId}
      aria-invalid={invalid || undefined}
      className={cx(
        "ui-input",
        "ui-textarea",
        mono && "ui-input--mono",
        invalid && "ui-input--invalid",
        className,
      )}
    />
  );

  // A bare control when the caller supplies its own labelling.
  if (!label && !hint && !help) return control;

  return (
    <div className="ui-field">
      <FieldHeader label={label} help={help} inputId={textareaId} />
      {control}
      {hint ? (
        <p className="ui-hint" id={hintId}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export default Textarea;
