/**
 * Class-name joiner for the Watermelon UI set.
 *
 * Every component composes its classes through this helper so conditional
 * modifiers read inline and falsy entries vanish:
 *   cx("ui-btn", `ui-btn--${variant}`, block && "ui-btn--block")
 *
 * Components never build style objects and never emit inline `style` props —
 * the only styling surface is the CSS class list, resolved from
 * `src/styles/theme.css` tokens (Rule 7).
 */
export type ClassValue = string | false | null | undefined;

export function cx(...values: ClassValue[]): string {
  return values.filter((value): value is string => Boolean(value)).join(" ");
}
