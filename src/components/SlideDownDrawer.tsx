import type { ReactNode } from "react";
import { Button, cx } from "./ui";

/**
 * Slide-down mutation drawer — the standardized surface for a form that belongs to the page it
 * sits on (a create/edit panel, an import step) rather than to a dialog.
 *
 * It is **in flow**, mounted as the first child of the main content column, so opening it pushes
 * the canvas — and every panel and card below it — **down** instead of covering it.  Height is
 * content-driven: open it takes its natural height, closed it collapses to zero
 * (`grid-template-rows: 0fr`) and occupies no space at all.
 *
 * The single grid child (`__inner`) carries the clip (`min-height: 0` + `overflow: hidden`) that
 * makes the `0fr → 1fr` collapse animate to a NATURAL height with no arbitrary `max-height` cap,
 * and `visibility` so a closed drawer's controls leave the tab order.
 *
 * It holds no file or data logic: a form that needs Rust asks Rust through its own module (Rule 1 /
 * Rule 2), never through this component.
 */

export interface SlideDownDrawerProps {
  /** Whether the panel is slid open (pushing the canvas down). */
  open: boolean;
  /** The heading the panel shows. */
  title: string;
  /** Tucks the panel away. */
  onClose: () => void;
  /** The form / content the drawer hosts. */
  children: ReactNode;
  /** Stable id for `aria-controls` on the trigger. */
  id?: string;
}

const DEFAULT_ID = "slide-down-drawer";

export function SlideDownDrawer({
  open,
  title,
  onClose,
  children,
  id = DEFAULT_ID,
}: SlideDownDrawerProps) {
  return (
    <section
      id={id}
      className={cx("slide-down-drawer", open && "slide-down-drawer--open")}
      role="dialog"
      aria-modal="false"
      aria-label={title}
      aria-hidden={!open}
    >
      {/* The single grid child.  A grid track can be animated from `0fr` to `1fr`,
          which collapses to zero and expands to the content's natural height — the
          one-way `height: auto` cannot be transitioned. */}
      <div className="slide-down-drawer__inner">
        <header className="slide-down-drawer__head">
          <h2 className="ui-section-title">{title}</h2>
          <Button
            variant="icon"
            size="sm"
            aria-label={`Close ${title}`}
            title={`Close ${title}`}
            onClick={onClose}
          >
            ✕
          </Button>
        </header>

        <div className="slide-down-drawer__body">{children}</div>
      </div>
    </section>
  );
}

export default SlideDownDrawer;

