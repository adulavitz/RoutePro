import type { ReactNode } from "react";
import { cx } from "./cx";

/**
 * Watermelon UI — Badge (Rule 7 approved set).
 *
 * Compact status chip for metadata and state: stack versions, "Saved"/"Saving…" indicators,
 * category markers.  Every variant is one of the five **status** variants, so a badge can never
 * introduce an off-palette colour.
 *
 * Deliberately no domain variants.  The repository this template was ported from carried nine
 * hazard-class variants against a domain token family; that vocabulary belongs to the application
 * that needed it, not here — a template shipping colours for a domain nobody has is dead weight
 * (Rule 12).  A fork that needs a category hue adds a variant to this set **and** the token pairs
 * it reads, exactly as §5 of `.cline/rules/ui-standards.md` prescribes.
 */

export type BadgeVariant = "neutral" | "info" | "success" | "warning" | "danger";

export interface BadgeProps {
  children: ReactNode;
  variant?: BadgeVariant;
  /** Fully rounded pill instead of the default `--radius-sm` rectangle. */
  pill?: boolean;
  /** Uppercase micro-label treatment. */
  uppercase?: boolean;
  /**
   * Adds the `--glow` halo — a token-driven `box-shadow` that takes its colour from the badge's own
   * variant, so a `danger` badge glows red and a `warning` badge amber with one rule.  For a state
   * that must read at a glance across a row of chips.
   */
  glow?: boolean;
  /** Native tooltip for the abbreviated case. */
  title?: string;
  className?: string;
}

export function Badge({
  children,
  variant = "neutral",
  pill = false,
  uppercase = false,
  glow = false,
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
        glow && "ui-badge--glow",
        className,
      )}
      title={title}
    >
      {children}
    </span>
  );
}

export default Badge;
