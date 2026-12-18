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
 * **Variants.**  `side` (`"left"` mirrors the hairline and the grip tab), `placement` (`"overlay"`
 * floats inside the nearest positioned ancestor — the chart's map frame — instead of taking a flex
 * column, so the canvas beneath never resizes) and `width` (`rail` 56 / `rail-expanded` 224 /
 * `section` 320 px beside the shell's 420/720 panel) let one drawer vocabulary serve both the
 * shell's aside and the chart's floating setup drawer.  `header` replaces the default header row
 * (a rail supplies its own compact controls), `onBack` adds a leading chevron to the default
 * header, and `showMaximize={false}` drops the maximize control where widths are state-driven.
 *
 * **The grip is a sibling, not a child**, on purpose: it must stay reachable while the panel hides
 * itself, so it cannot live inside the element that hides.  It reports the panel's state through
 * `aria-expanded` and points at it with `aria-controls`.  Pass `showGrip={false}` when the caller
 * already provides its own trigger (a row's "Details" button) and wants no second affordance.
 *
 * No data logic: the body is whatever `ReactNode` the caller supplies.  A viewer that needs Rust
 * asks Rust through its own module (Rules 1/2), never through this component.
 */

/** Which edge the panel is docked to. */
export type DrawerSide = "left" | "right";
/** `"flow"` takes a column in the flex row; `"overlay"` floats inside the positioned parent. */
export type DrawerPlacement = "flow" | "overlay";
/** Open-width vocabulary — `panel` keeps the shell's 420 / 720 px reading widths. */
export type DrawerWidth = "panel" | "rail" | "rail-expanded" | "section";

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
  /** Which edge the panel is docked to; `"left"` mirrors the hairline and the grip tab. */
  side?: DrawerSide;
  /** Overlay placement anchors to the nearest positioned ancestor (e.g. the chart map frame). */
  placement?: DrawerPlacement;
  /** Open width: `panel` (420 / 720), `rail` (56), `rail-expanded` (224), `section` (320). */
  width?: DrawerWidth;
  /** Renders a leading back chevron in the default header (section → rail). */
  onBack?: () => void;
  /** Accessible name for the back chevron. */
  backLabel?: string;
  /** Set false where the surface owns its own widths (no maximize control). */
  showMaximize?: boolean;
  /** Replaces the default header row (a rail supplies its own compact controls). */
  header?: ReactNode;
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
  side = "right",
  placement = "flow",
  width = "panel",
  onBack,
  backLabel = "Back",
  showMaximize = true,
  header,
}: ContextDrawerProps) {
  const [maximized, setMaximized] = useState(false);

  // Closing releases the reading width.  `--max` is also gated on `open` below, so this is the
  // state half of the same rule: a closed drawer must be width 0 in every sense.
  useEffect(() => {
    if (!open) setMaximized(false);
  }, [open]);

  const gripLabel = open ? "Tuck the panel away" : "Pull the panel out";

  // `header` is the custom-header override: `null` hides the header row, a node replaces it, and
  // `undefined` renders the default title row (back chevron, title, kicker, maximize, close).
  let headerRow: ReactNode;
  if (header === null) {
    headerRow = null;
  } else if (header !== undefined) {
    headerRow = <header className="context-drawer__head">{header}</header>;
  } else {
    headerRow = (
      <header className="context-drawer__head">
        {onBack ? (
          <Button
            variant="icon"
            size="sm"
            aria-label={backLabel}
            title={backLabel}
            onClick={onBack}
          >
            <span aria-hidden="true">‹</span>
          </Button>
        ) : null}

        <div className="ui-fill ui-stack ui-stack--tight">
          <h2 className="ui-section-title">{title}</h2>
          {kicker ? <span className="ui-hint">{kicker}</span> : null}
        </div>

        {/* A real pressed/unpressed control, so the width is not a mystery state. */}
        {showMaximize ? (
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
        ) : null}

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
    );
  }

  return (
    <>
      {showGrip ? (
        <Button
          variant="ghost"
          className={cx("context-grip", side === "left" && "context-grip--left")}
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
          `context-drawer--${side}`,
          placement === "overlay" && "context-drawer--overlay",
          open && "context-drawer--open",
          open && width !== "panel" && `context-drawer--w-${width}`,
          open && maximized && "context-drawer--max",
        )}
        role="complementary"
        aria-label={typeof title === "string" ? title : "Context"}
        aria-hidden={!open}
      >
        {headerRow}

        <div className="context-drawer__body ui-scroll">{children}</div>

        {footer ? <footer className="context-drawer__foot">{footer}</footer> : null}
      </aside>
    </>
  );
}

export default ContextDrawer;
