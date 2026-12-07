import type { ReactNode } from "react";

/**
 * Watermelon UI — the shared field-header row of `Input` and `Combobox` (internal, Rule 7).
 *
 * The two primitives rendered this identical block, so it lives here once.  With `help`, the label
 * stretches (`ui-label ui-fill`) and the caller's disclosure — a `Popover` trigger — sits at the
 * row's end; without it, the bare `<label>` every other field has always used.  `help` without a
 * label still renders, on its own row, so a disclosure is never silently dropped.
 *
 * Deliberately absent from the barrel: this is not a view-facing control (Rule 7's approved
 * inventory is what VIEWS build from) — only the two primitives compose it.
 */
export function FieldHeader({
  label,
  help,
  inputId,
}: {
  label?: string;
  help?: ReactNode;
  inputId?: string;
}) {
  if (label && help) {
    return (
      <div className="ui-cluster">
        <label className="ui-label ui-fill" htmlFor={inputId}>
          {label}
        </label>
        {help}
      </div>
    );
  }
  if (label) {
    return (
      <label className="ui-label" htmlFor={inputId}>
        {label}
      </label>
    );
  }
  if (help) return <div className="ui-cluster">{help}</div>;
  return null;
}

export default FieldHeader;