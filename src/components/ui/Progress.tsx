import { cx } from "./cx";

/**
 * Watermelon UI — Progress (Rule 7 approved set).
 *
 * A thin, token-driven completion meter.  It is a **native `<progress>` element**, which is the
 * whole design: the platform draws the value bar, so the component needs no inline `style` (the
 * rule forbids one) and inherits correct `progressbar` semantics for free.  `value` / `max` are
 * the measured numbers — the meter visualises exactly the count Rust reported and never animates a
 * number nobody can produce (Rule 8).
 */

export type ProgressVariant = "accent" | "success" | "warning";

export interface ProgressProps {
  /** Completed units. */
  value: number;
  /** Total units — the denominator the caller was given, never a typed-in constant. */
  max: number;
  /** Accessible name, e.g. "8 of 10 critical fields resolved". */
  label?: string;
  variant?: ProgressVariant;
  className?: string;
}

export function Progress({ value, max, label, variant = "accent", className }: ProgressProps) {
  return (
    <progress
      className={cx("ui-progress", `ui-progress--${variant}`, className)}
      value={Math.max(0, Math.min(value, max))}
      max={max > 0 ? max : 1}
      aria-label={label}
    />
  );
}

export default Progress;
