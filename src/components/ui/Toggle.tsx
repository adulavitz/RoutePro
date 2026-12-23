import type { ReactNode } from "react";
import { cx } from "./cx";
import { SwitchControl } from "./Switch";

/**
 * Watermelon UI — Toggle row + stacked ToggleList (Rule 7 approved set).
 *
 * The **"Switch 12"** treatment: compact stacked-list rows where the copy sits on
 * the left and the switch rides on the right, wrapped in a `ToggleList` that
 * supplies the group surface, the hairline separators and the rounded frame.
 * Multi-item configuration groups (Tray & Startup, and anything that
 * follows) therefore read as one tight list instead of a stack of loose blocks —
 * the row itself carries no border or background of its own.
 *
 * The row's `<label>` is a single native label, so the title, the description and
 * the switch are one click target, and the switch is the shared `SwitchControl` from
 * `Switch.tsx` — the same markup the standalone switch uses, which keeps the
 * visual implemented exactly once in `ui.css`.
 *
 * **The `info` slot (compact density).**  A row may hand a `ReactNode` — a `Popover`
 * trigger — through `info`; it is rendered as a **sibling** of the `<label>` inside the
 * `.ui-toggle-row` wrapper, at the row's trailing edge.  It is deliberately not rendered
 * inside the label: a `<button>` nested in a `<label>` is activated together with the
 * labelled control, so a click on the info button would flip the switch as well.  A row
 * that carries its explanation in `info` shows the title alone (no `description` line),
 * which is what lets a drawer section hold a dozen switches without a wall of prose.
 *
 * **The `state` slot (what is active right now).**  A preference whose two states are both
 * named — a unit ("Distance (km)"), a format ("Time format (24h)") — passes the *active* value
 * through `state`; it renders beside the title in `ui-toggle__state` and takes the accent text
 * role (`ui-toggle__state--on`) while the switch is on, the muted role while it is off.  The
 * row therefore states what is in effect without opening its popover, and the colour follows
 * the switch rather than a second piece of state.
 */

export interface ToggleProps {
  title: ReactNode;
  /**
   * The value in effect right now, shown after the title (e.g. `(km)`), accent-coloured while
   * the switch is on and muted while it is off.  Optional: a plain boolean row passes none.
   */
  state?: ReactNode;
  /** One-line explanation rendered under the title. */
  description?: ReactNode;
  /**
   * An optional info affordance drawn beside the row's label (the compact-row `Popover`
   * trigger).  Rendered outside the `<label>` on purpose — see the module comment.
   */
  info?: ReactNode;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  /** Explicit id — only needed when something else labels this switch. */
  id?: string;
  /** Class for the row wrapper (not the label). */
  className?: string;
}

export function Toggle({
  title,
  state,
  description,
  info,
  checked,
  onChange,
  disabled = false,
  id,
  className,
}: ToggleProps) {
  return (
    <div className={cx("ui-toggle-row", className)}>
      <label className="ui-toggle">
        {/* Copy first: the row lays out left-to-right, the switch lands on the right. */}
        <span className="ui-toggle__text">
          <span className="ui-toggle__title">
            {title}
            {state !== undefined && state !== null ? (
              <span className={cx("ui-toggle__state", checked && "ui-toggle__state--on")}>
                {state}
              </span>
            ) : null}
          </span>
          {description ? <span className="ui-toggle__desc">{description}</span> : null}
        </span>
        <SwitchControl checked={checked} onChange={onChange} disabled={disabled} id={id} />
      </label>
      {info ? <span className="ui-toggle__info">{info}</span> : null}
    </div>
  );
}

export interface ToggleListProps {
  children: ReactNode;
  /** Accessible name for the group, e.g. "Alert cues". */
  label?: string;
  className?: string;
}

/** Framed stack of `Toggle` rows — the "Switch 12" list container. */
export function ToggleList({ children, label, className }: ToggleListProps) {
  return (
    <div className={cx("ui-toggle-list", className)} role="group" aria-label={label}>
      {children}
    </div>
  );
}

export default Toggle;
