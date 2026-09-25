import type { ReactNode } from "react";
import { cx } from "./cx";

/**
 * Watermelon UI — Switch (Rule 7 approved set).
 *
 * The **"Switch 10"** treatment: a compact, standalone switch — accent-gradient
 * track when on, a glide-animated thumb, and two crossfading state glyphs inside
 * that thumb (sun/moon for the theme control).  It is deliberately *not* a form
 * row: it is the bare control plus its own labelling `<label>`, for use beside a
 * value readout or a heading.
 *
 * Composition is split in two so there is exactly one visual switch in the set:
 *
 *   • `SwitchControl` — the hidden `<input type="checkbox" role="switch">` plus
 *     the track and thumb.  It renders **no** labelling element, so a caller
 *     that already owns a `<label>` (the `Toggle` row) can drop it straight in
 *     without nesting labels.
 *   • `Switch` — `SwitchControl` wrapped in its own `<label>`, for standalone
 *     use.  Supply `ariaLabel` when nothing else names the control.
 *
 * Both shapes are styled by the same `.ui-switch__*` rules in `ui.css`, so the
 * switch cannot drift between the list rows and the standalone control.
 */

/** Props of the bare control (no labelling element of its own). */
export interface SwitchControlProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  id?: string;
  /** Accessible name.  Required in practice unless an outer `<label>` names it. */
  ariaLabel?: string;
  /** Glyph shown while the switch is on (e.g. "☀"). */
  onIcon?: ReactNode;
  /** Glyph shown while the switch is off (e.g. "☾"). */
  offIcon?: ReactNode;
}

export function SwitchControl({
  checked,
  onChange,
  disabled = false,
  id,
  ariaLabel,
  onIcon,
  offIcon,
}: SwitchControlProps) {
  return (
    <>
      <input
        type="checkbox"
        role="switch"
        id={id}
        className="ui-switch__input"
        checked={checked}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="ui-switch__track" aria-hidden="true">
        <span className="ui-switch__thumb">
          {offIcon ? <span className="ui-switch__glyph ui-switch__glyph--off">{offIcon}</span> : null}
          {onIcon ? <span className="ui-switch__glyph ui-switch__glyph--on">{onIcon}</span> : null}
        </span>
      </span>
    </>
  );
}

export interface SwitchProps extends SwitchControlProps {
  className?: string;
}

export function Switch({ className, ...control }: SwitchProps) {
  return (
    <label className={cx("ui-switch", className)}>
      <SwitchControl {...control} />
    </label>
  );
}

export default Switch;
