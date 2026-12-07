/**
 * Watermelon UI — Spinner (Rule 7 approved set).
 *
 * An indeterminate activity indicator.  It exists because `Progress` is a *completion* meter: it is
 * a native `<progress>` with a measured `value`/`max`, and Rule 8 forbids faking a number nobody can
 * produce.  A long-running operation is the case that needs the other kind of control — the work is
 * running and no honest percentage exists for "how far through it is" — so this is the one place an
 * unmeasured activity mark is correct.
 *
 * `role="status"` (not `alert`) because a pass in progress is a state, not a fault; `label` is the
 * accessible name and also the visible text beside the mark, so the announcement and the pixels
 * cannot disagree.  The rotation lives in `ui.css` as `@keyframes ui-spin` and is disabled under
 * `prefers-reduced-motion` (the mark stays visible; only the spin stops).
 */

import { cx } from "./cx";

export interface SpinnerProps {
  /** The accessible name, also rendered beside the mark, e.g. "Running the model…". */
  label?: string;
  /** `sm` sits inline with text; `md` is the modal scale. */
  size?: SpinnerSize;
  className?: string;
}

export type SpinnerSize = "sm" | "md";

export function Spinner({ label, size = "sm", className }: SpinnerProps) {
  return (
    <span className={cx("ui-spinner", `ui-spinner--${size}`, className)} role="status">
      <span className="ui-spinner__mark" aria-hidden="true" />
      {label ? <span className="ui-spinner__label">{label}</span> : null}
    </span>
  );
}

export default Spinner;
