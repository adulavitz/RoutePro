import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cx } from "./cx";

/**
 * Watermelon UI — Popover (Rule 7 approved set).
 *
 * A small disclosure anchored to a trigger: the trigger (usually a `Badge`) sits in place, and
 * activating it floats a panel of reference copy beside it.  It is the Tooltip's
 * information-giving sibling with a real body — a definition, a unit explanation, a help note —
 * where a `title` attribute would be truncated and unreachable by keyboard.
 *
 * **Two trigger modes.**  The default `"click"` is the classic disclosure: a `<button>` toggles
 * the panel and is keyboard-reachable (`aria-haspopup="dialog"` / `aria-expanded`).  When
 * `triggerMode="hover"` the panel opens on pointer-hover or focus and closes on pointer-leave,
 * blur or Escape — the rich-tooltip form.  The panel is a child of the anchor, so moving the
 * pointer from the trigger onto the panel keeps it open; a click in hover mode is a no-op so it
 * bubbles through to a surrounding row's own selection instead of fighting the disclosure.
 *
 * **Controlled when asked.**  `open` + `onOpenChange` hand the state to the caller — a menu needs
 * it, because an entry's click is inside the anchor and the outside-press listener can never
 * dismiss the panel it chose from.  Closing the panel returns a *lost* focus to the trigger, the
 * same place Escape puts it.
 *
 * Rendered **in the React tree** against a relatively-positioned anchor — no `createPortal`, no
 * DOM surgery — so `#root` is never touched (Rule 4), exactly as the combobox list already
 * floats.  The trigger is a real `<button>` carrying `aria-haspopup="dialog"` /
 * `aria-expanded`; the panel is a `role="dialog"` labelled by its own heading.  Escape and an
 * outside press dismiss it, and Escape returns focus to the trigger — claimed for the panel alone
 * (capture phase + `stopPropagation`), so a dialog the panel floats inside is not dismissed by the
 * same keystroke.
 */

/** How the disclosure is opened: by clicking the trigger (default), or by hovering / focusing it. */
export type PopoverTriggerMode = "click" | "hover";

/** How the trigger is styled: a bare tab-stop (default) or a Watermelon `Button` variant. */
export type PopoverTriggerVariant = "plain" | "primary" | "secondary" | "ghost";

export interface PopoverProps {
  /** The element a reader activates — a `Badge`, a `Button`, an icon glyph. */
  trigger: ReactNode;
  /** Accessible name for the panel, rendered as its heading. */
  title: string;
  children: ReactNode;
  /** Which edge of the anchor the panel aligns to. */
  align?: "start" | "end";
  /**
   * Accessible name for the trigger button.  Required when `trigger` is a bare glyph (an icon),
   * because the glyph alone is not a name a screen reader can read.
   */
  triggerLabel?: string;
  /**
   * Renders the trigger as a compact bordered icon button (`.ui-popover__trigger--icon`) — the
   * `[ ℹ ]` affordance a field header uses.  Off by default, where the trigger supplies its own
   * visual (a `Badge`).
   */
  icon?: boolean;
  /**
   * `"click"` (default) opens on activation; `"hover"` opens on pointer-hover or focus and closes
   * on pointer-leave, blur or Escape — the rich-tooltip form.
   */
  triggerMode?: PopoverTriggerMode;
  /**
   * `"plain"` (default) renders the trigger as a bare tab-stop (`Badge`, icon).  A button
   * variant — `"secondary"`, `"ghost"`, `"primary"` — renders it as that Watermelon `Button`
   * at `sm` size, so a caller gets a real labelled popup button without nesting a `<button>`
   * inside the trigger's own `<button>`.
   */
  triggerVariant?: PopoverTriggerVariant;
  /**
   * Controlled open state.  Omit it to let the Popover own the state (a disclosure that only the
   * trigger, an outside press or Escape closes).  A **menu** passes it so choosing an item can
   * dismiss the panel itself — the click is inside the anchor, so the outside-press listener
   * cannot.
   */
  open?: boolean;
  /** Reported with every next state (trigger toggle, outside press, Escape). */
  onOpenChange?: (next: boolean) => void;
  className?: string;
}

export function Popover({
  trigger,
  title,
  children,
  align = "start",
  triggerLabel,
  icon = false,
  triggerMode = "click",
  triggerVariant = "plain",
  open,
  onOpenChange,
  className,
}: PopoverProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const controlled = open !== undefined;
  const shown = controlled ? open : uncontrolledOpen;
  /** The callback is read through a ref so the document listeners never capture a stale one. */
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  const requestOpen = (next: boolean) => {
    if (!controlled) setUncontrolledOpen(next);
    onOpenChangeRef.current?.(next);
  };
  const hover = triggerMode === "hover";
  const anchorRef = useRef<HTMLSpanElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  /** Whether the panel was open on the previous commit — the focus-return effect reads it. */
  const wasOpenRef = useRef(false);
  const titleId = useId();

  useEffect(() => {
    if (!shown) return undefined;

    // Outside press closes the panel.  A press on the trigger itself is excluded so the
    // click handler (which toggles) is not fought by this one.
    function handlePointerDown(event: MouseEvent): void {
      if (anchorRef.current && !anchorRef.current.contains(event.target as Node)) {
        requestOpen(false);
      }
    }
    /**
     * Escape is CLAIMED while the panel is open — capture phase + `stopPropagation` — so dismissing
     * the disclosure cannot also dismiss a dialog it floats inside.  `Modal` listens for Escape on
     * `document` in the bubble phase and closes the whole surface under an open panel; capture is
     * what makes the claim effective, because a bubble listener registered later would simply run
     * after `Modal`'s.  This is the guard `Combobox` documents for its list ("Escape closes the LIST
     * and must not reach a dialog behind it").
     */
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        requestOpen(false);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown, true);
    // In click mode the focusable panel takes focus on open so its content reads immediately.  In
    // hover mode it must NOT take focus: giving it focus would blur the trigger, whose `onBlur`
    // closes the tooltip it just opened.
    if (!hover) panelRef.current?.focus();
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [shown, hover]);

  /**
   * Focus return on dismissal.  An entry that closes the panel takes the focused `<button>` with
   * it, so the browser drops focus to `<body>` while Escape restores it to the trigger — both
   * dismissals must end in the same place.  Only a focus that was genuinely lost is moved: an
   * operator who pressed or tabbed elsewhere keeps what they chose, and the hover tooltips never
   * take focus at all.
   */
  useEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = shown;
    if (shown || !wasOpen || hover) return;
    const active = document.activeElement;
    if (active === null || active === document.body) triggerRef.current?.focus();
  }, [shown, hover]);

  return (
    <span
      className={cx("ui-popover-anchor", className)}
      ref={anchorRef}
      onMouseEnter={hover ? () => requestOpen(true) : undefined}
      onMouseLeave={hover ? () => requestOpen(false) : undefined}
    >
      <button
        ref={triggerRef}
        type="button"
        className={
          triggerVariant === "plain"
            ? cx("ui-popover__trigger", icon && "ui-popover__trigger--icon")
            : cx("ui-btn", `ui-btn--${triggerVariant}`, "ui-btn--sm")
        }
        aria-haspopup="dialog"
        aria-expanded={shown}
        aria-label={triggerLabel}
        title={triggerLabel}
        onFocus={hover ? () => requestOpen(true) : undefined}
        onBlur={hover ? () => requestOpen(false) : undefined}
        onClick={hover ? undefined : () => requestOpen(!shown)}
      >
        {trigger}
      </button>
      {shown ? (
        <div
          ref={panelRef}
          role="dialog"
          aria-labelledby={titleId}
          tabIndex={-1}
          className={cx("ui-popover", `ui-popover--${align}`)}
        >
          <div className="ui-popover__head">
            <strong className="ui-popover__title" id={titleId}>
              {title}
            </strong>
          </div>
          {children}
        </div>
      ) : null}
    </span>
  );
}

export default Popover;
