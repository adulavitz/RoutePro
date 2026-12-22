import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cx } from "./cx";

/**
 * Watermelon UI — Button (Rule 7 approved set).
 *
 * Four variants only:
 *   `primary`   operational-blue fill with dark maritime ink — one per view.
 *   `secondary` raised slate surface, bordered — the default.
 *   `ghost`     transparent rail/low-emphasis entry; pair with `active` (a toggle) or
 *               `current` (a navigation location).
 *   `icon`      square glyph button; always pass an `aria-label`.
 *
 * Radii are limited to `md` (8px), `lg` (12px) and `full` (`--radius-full`: pill/circle — a round
 * glyph button is an `icon` size with `radius="full"`), so no control can drift off the grid.
 */

export type ButtonVariant = "primary" | "secondary" | "ghost" | "icon";
export type ButtonSize = "sm" | "md" | "lg";
/** `full` is the `--radius-full` pill/circle — pairs with the `icon` size for a round glyph button. */
export type ButtonRadius = "md" | "lg" | "full";
/** Content alignment; `start` is for rail/list entries. */
export type ButtonAlign = "center" | "start";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  radius?: ButtonRadius;
  align?: ButtonAlign;
  /** Selected/on state for a toggle-like control; also sets `aria-pressed`. */
  active?: boolean;
  /**
   * Marks a navigation entry as the **current location**.  Carries the same
   * `ui-btn--active` visual as `active`, but reports `aria-current="page"`
   * instead of `aria-pressed`: a nav item is not a toggle button, and claiming
   * both semantics is exactly what the accessibility contract forbids.  Use one
   * or the other, never both.
   */
  current?: boolean;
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
  current = false,
  block = false,
  icon,
  className,
  children,
  // Defaults to "button": a bare <button> inside a form submits, which is
  // never what these controls mean.
  type = "button",
  ...rest
}: ButtonProps) {
  // `active` and `current` share one visual state and differ only in the ARIA they
  // declare.  `aria-pressed` describes a toggle: it is emitted as `true` when `active`
  // says so, and otherwise the caller's own value is carried through unchanged — which
  // is what lets a caller own the toggle state itself (the drawer's maximize control)
  // without the component clobbering it.  A `role="tab"` entry reports `aria-selected`,
  // where `aria-pressed` would be invalid, so nothing is added there either.
  // `aria-current` is the navigation form, and a caller's own value wins over the
  // default "page".
  const ariaPressed =
    active && !current && rest.role === undefined && rest["aria-pressed"] === undefined
      ? true
      : rest["aria-pressed"];
  const ariaCurrent = current ? "page" : rest["aria-current"];
  const isSelected = active || current;

  return (
    <button
      {...rest}
      type={type}
      aria-pressed={ariaPressed}
      aria-current={ariaCurrent}
      className={cx(
        "ui-btn",
        `ui-btn--${variant}`,
        `ui-btn--${size}`,
        `ui-btn--radius-${radius}`,
        `ui-btn--align-${align}`,
        block && "ui-btn--block",
        isSelected && "ui-btn--active",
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
