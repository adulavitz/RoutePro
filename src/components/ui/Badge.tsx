import type { ReactNode } from "react";
import { cx } from "./cx";

/**
 * Watermelon UI — Badge (Rule 7 approved set).
 *
 * Compact status chip for metadata and state: stack versions, "Saved"/"Saving…"
 * indicators, category markers.  Only the five token-defined variants exist, so
 * a badge can never introduce an off-palette colour.
 */

export type BadgeVariant = "neutral" | "info" | "success" | "warning" | "danger";

export interface BadgeProps {
  children: ReactNode;
  variant?: BadgeVariant;
  /** Fully rounded pill instead of the default `--radius-sm` rectangle. */
  pill?: boolean;
  /** Uppercase micro-label treatment. */
  uppercase?: boolean;
  /** Native tooltip for the abbreviated case. */
  title?: string;
  className?: string;
}

export function Badge({
  children,
  variant = "neutral",
  pill = false,
  uppercase = false,
  title,
  className,
}: BadgeProps) {
  return (
    <span
      className={cx(
        "ui-badge",
        `ui-badge--${variant}`,
        pill && "ui-badge--pill",
        uppercase && "ui-badge--upper",
        className,
      )}
      title={title}
    >
      {children}
    </span>
  );
}

export default Badge;
