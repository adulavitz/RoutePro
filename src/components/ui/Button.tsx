import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cx } from "./cx";

/**
 * Watermelon UI — Button (Rule 7 approved set).
 *
 * Four variants only:
 *   `primary`   operational-blue fill with dark maritime ink — one per view.
 *   `secondary` raised slate surface, bordered — the default.
 *   `ghost`     transparent rail/low-emphasis entry; pair with `active`.
 *   `icon`      square glyph button; always pass an `aria-label`.
 *
 * Radii are limited to `md` (8px) and `lg` (12px) — the token sheet's
 * `--radius-md` / `--radius-lg` — so no control can drift off the grid.
 */

export type ButtonVariant = "primary" | "secondary" | "ghost" | "icon";
export type ButtonSize = "sm" | "md" | "lg";
export type ButtonRadius = "md" | "lg";
/** Content alignment; `start` is for rail/list entries. */
export type ButtonAlign = "center" | "start";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  radius?: ButtonRadius;
  align?: ButtonAlign;
  /** Selected/current state for ghost rail entries; also sets `aria-pressed`. */
  active?: boolean;
  /** Stretches the button to the container width. */
  block?: boolean;
  /** Optional leading glyph (ignored by the `icon` variant, which renders `children`). */
  icon?: ReactNode;
  children?: ReactNode;
}

export function Button({
  variant = "secondary",
  size = "md",
  radius = "md",
  align = "center",
  active = false,
  block = false,
  icon,
  className,
  children,
  // Defaults to "button": a bare <button> inside a form submits, which is
  // never what these controls mean.
  type = "button",
  ...rest
}: ButtonProps) {
  // `active` is the visual state.  Its ARIA mirror is only declared when the
  // caller is not already describing the control itself: a `role="tab"` entry
  // reports `aria-selected`, and `aria-pressed` is not valid on that role.
  const ariaPressed =
    active && rest.role === undefined && rest["aria-pressed"] === undefined ? true : undefined;

  return (
    <button
      {...rest}
      type={type}
      aria-pressed={ariaPressed}
      className={cx(
        "ui-btn",
        `ui-btn--${variant}`,
        `ui-btn--${size}`,
        `ui-btn--radius-${radius}`,
        `ui-btn--align-${align}`,
        block && "ui-btn--block",
        active && "ui-btn--active",
        className,
      )}
    >
      {icon ? (
        <span className="ui-btn__icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      {children}
    </button>
  );
}

export default Button;
