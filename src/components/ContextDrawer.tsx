import { useEffect, useState, type ReactNode } from "react";
import { Button, cx } from "./ui";

/**
 * Opt-in right-side context drawer skeleton — the slide-over panel in the shell's `aside` slot,
 * plus the edge grip that pulls it out.
 *
 * Shipped **unmounted**: nothing mounts a drawer today, so the dashboard is unchanged.  Wiring is
 * one row inside `<AppShell aside={…}>`:
 *
 *   const [open, setOpen] = useState(false);
 *   <ContextDrawer open={open} onOpenChange={setOpen} title="Details" kicker="Selected record">
 *     …body…
 *   </ContextDrawer>
 *
 * **An in-flow flex child, not an overlay.**  Closed it is `width: 0` **and** `visibility: hidden` —
 * the second is what actually keeps its controls out of the tab order, since a zero-width element is
 * still focusable.  Open, it takes its width and the main column gives that width up, so the
 * workspace reflows instead of being covered.
 *
 * **`open` is controlled, `maximized` is not.**  The caller owns whether the panel is out — that is a
 * layout decision the shell has to know about.  The reading width is pure presentation, so it lives
 * here and is released the moment the panel closes: a `visibility: hidden` panel at 720 px still
 * occupies 720 px of the flex row, which is the defect that leaves the canvas never springing back.
 * Gating the class on `open` as well means the width cannot outlive the panel even mid-transition.
 *
 * **The grip is a sibling, not a child**, on purpose: it must stay reachable while the panel hides
 * itself, so it cannot live inside the element that hides.  It reports the panel's state through
 * `aria-expanded` and points at it with `aria-controls`.  Pass `showGrip={false}` when the caller
 * already provides its own trigger (a row's "Details" button) and wants no second affordance.
 *
 * No data logic: the body is whatever `ReactNode` the caller supplies.  A viewer that needs Rust
 * asks Rust through its own module (Rules 1/2), never through this component.
 */

export interface ContextDrawerProps {
  /** Whether the panel is pulled out. */
  open: boolean;
  /** Called with the state the panel wants next (grip, close glyph, Escape-free by design). */
  onOpenChange: (open: boolean) => void;
  /** Heading.  Also the panel's accessible name when it is a string. */
  title: ReactNode;
  /** One-line description of what the heading names. */
  kicker?: ReactNode;
  /** The scrollable body. */
  children: ReactNode;
  /** A docked footer, so its actions stay reachable wherever the body is scrolled. */
  footer?: ReactNode;
  /** Stable id tying the grip's `aria-controls` to the panel. */
  id?: string;
  /** Set false when the caller supplies its own trigger. */
  showGrip?: boolean;
}

const DEFAULT_DRAWER_ID = "context-drawer";

export function ContextDrawer({
  open,
  onOpenChange,
  title,
  kicker,
  children,
  footer,
  id = DEFAULT_DRAWER_ID,
  showGrip = true,
}: ContextDrawerProps) {
  const [maximized, setMaximized] = useState(false);

  // Closing releases the reading width.  `--max` is also gated on `open` below, so this is the
  // state half of the same rule: a closed drawer must be width 0 in every sense.
  useEffect(() => {
    if (!open) setMaximized(false);
  }, [open]);

  const gripLabel = open ? "Tuck the panel away" : "Pull the panel out";

  return (
    <>
      {showGrip ? (
        <Button
          variant="ghost"
          className="context-grip"
          aria-label={gripLabel}
          aria-expanded={open}
          aria-controls={id}
          title={gripLabel}
          onClick={() => onOpenChange(!open)}
        >
          <span aria-hidden="true">⋮</span>
        </Button>
      ) : null}

      <aside
        id={id}
        className={cx(
          "context-drawer",
          open && "context-drawer--open",
          open && maximized && "context-drawer--max",
        )}
        role="complementary"
        aria-label={typeof title === "string" ? title : "Context"}
        aria-hidden={!open}
      >
        <header className="context-drawer__head">
          <div className="ui-fill ui-stack ui-stack--tight">
            <h2 className="ui-section-title">{title}</h2>
            {kicker ? <span className="ui-hint">{kicker}</span> : null}
          </div>

          {/* A real pressed/unpressed control, so the width is not a mystery state. */}
          <Button
            variant="icon"
            size="sm"
            aria-label={maximized ? "Restore the panel" : "Maximize the panel"}
            aria-pressed={maximized}
            title={maximized ? "Restore the panel" : "Maximize the panel"}
            onClick={() => setMaximized((value) => !value)}
          >
            <span aria-hidden="true">⇔</span>
          </Button>

          <Button
            variant="icon"
            size="sm"
            aria-label="Close the panel"
            title="Close the panel"
            onClick={() => onOpenChange(false)}
          >
            ✕
          </Button>
        </header>

        <div className="context-drawer__body ui-scroll">{children}</div>

        {footer ? <footer className="context-drawer__foot">{footer}</footer> : null}
      </aside>
    </>
  );
}

export default ContextDrawer;
