import type { ReactNode } from "react";
import { cx } from "./cx";

/**
 * Watermelon UI — Card (Rule 7 approved set).
 *
 * The rounded-rectangle container every surface is built from: `--surface-card`,
 * one `--border` hairline, `--radius-lg` corners and a soft lift.  Composing a
 * view means nesting `CardHeader` / `CardBody` / `CardFooter` inside a `Card`
 * instead of hand-rolling a `<div class="panel">`.
 */

export type CardVariant = "surface" | "sunken" | "raised" | "plain" | "danger";
export type CardPadding = "none" | "sm" | "md" | "lg";
export type CardElement = "div" | "section" | "article";

export interface CardProps {
  children?: ReactNode;
  variant?: CardVariant;
  padding?: CardPadding;
  /** Semantic element to render; the class list is identical either way. */
  as?: CardElement;
  className?: string;
}

export function Card({
  children,
  variant = "surface",
  padding = "md",
  as = "div",
  className,
}: CardProps) {
  const Element = as;
  return (
    <Element className={cx("ui-card", `ui-card--${variant}`, `ui-card--pad-${padding}`, className)}>
      {children}
    </Element>
  );
}

export interface CardHeaderProps {
  title: ReactNode;
  subtitle?: ReactNode;
  /** Decorative leading glyph (e.g. an anchor or a section icon). */
  icon?: ReactNode;
  /** Header-aligned controls — always `Button` / `Badge` instances. */
  actions?: ReactNode;
  /** Heading level, so the document outline stays correct. */
  headingLevel?: 1 | 2 | 3;
  /** Extra class for the heading element only (e.g. `ui-text--danger`). */
  titleClassName?: string;
  className?: string;
}

export function CardHeader({
  title,
  subtitle,
  icon,
  actions,
  headingLevel = 2,
  titleClassName,
  className,
}: CardHeaderProps) {
  const Heading = headingLevel === 1 ? "h1" : headingLevel === 3 ? "h3" : "h2";
  return (
    <div className={cx("ui-card__header", className)}>
      {icon ? (
        <span className="ui-card__icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <div className="ui-card__heading">
        <Heading className={cx("ui-section-title", titleClassName)}>{title}</Heading>
        {subtitle ? <p className="ui-section-sub">{subtitle}</p> : null}
      </div>
      {actions ? <div className="ui-card__actions">{actions}</div> : null}
    </div>
  );
}

export interface CardSectionProps {
  children?: ReactNode;
  className?: string;
}

export function CardBody({ children, className }: CardSectionProps) {
  return <div className={cx("ui-card__body", className)}>{children}</div>;
}

export function CardFooter({ children, className }: CardSectionProps) {
  return <div className={cx("ui-card__footer", className)}>{children}</div>;
}

export default Card;
