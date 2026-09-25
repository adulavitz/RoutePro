import type { ReactNode } from "react";
import { cx } from "./cx";
import { SwitchControl } from "./Switch";

/**
 * Watermelon UI — Toggle row + stacked ToggleList (Rule 7 approved set).
 *
 * The **"Switch 12"** treatment: compact stacked-list rows where the copy sits on
 * the left and the switch rides on the right, wrapped in a `ToggleList` that
 * supplies the group surface, the hairline separators and the rounded frame.
 * Multi-item configuration groups (Alerts, Tray & Startup, and anything that
 * follows) therefore read as one tight list instead of a stack of loose blocks —
 * the row itself carries no border or background of its own.
 *
 * The row is a single native `<label>`, so the title, the description and the
 * switch are one click target, and the switch is the shared `SwitchControl` from
 * `Switch.tsx` — the same markup the standalone switch uses, which keeps the
 * visual implemented exactly once in `ui.css`.
 */

export interface ToggleProps {
  title: ReactNode;
  /** One-line explanation rendered under the title. */
  description?: ReactNode;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  /** Explicit id — only needed when something else labels this switch. */
  id?: string;
  className?: string;
}

export function Toggle({
  title,
  description,
  checked,
  onChange,
  disabled = false,
  id,
  className,
}: ToggleProps) {
  return (
    <label className={cx("ui-toggle", className)}>
      {/* Copy first: the row lays out left-to-right, the switch lands on the right. */}
      <span className="ui-toggle__text">
        <span className="ui-toggle__title">{title}</span>
        {description ? <span className="ui-toggle__desc">{description}</span> : null}
      </span>
      <SwitchControl checked={checked} onChange={onChange} disabled={disabled} id={id} />
    </label>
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
