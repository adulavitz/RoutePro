import { useEffect, useId, useRef, type ReactNode } from "react";
import { Button } from "./Button";
import { cx } from "./cx";

/**
 * Watermelon UI — Modal (Rule 7 approved set).
 *
 * In-window dialog for transient, must-answer interactions.  It renders **in the
 * React tree** — no `createPortal`, no DOM surgery — so `#root` is never
 * touched (Rule 4) and the styled card simply floats over the view it belongs
 * to.  The Settings surface of this template is a real native window rather than
 * a dialog, so nothing mounts a Modal today; downstream views use it for
 * confirmations:
 *
 *   const [open, setOpen] = useState(false);
 *   <Modal
 *     open={open}
 *     title="Discard changes?"
 *     onClose={() => setOpen(false)}
 *     footer={
 *       <>
 *         <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
 *         <Button variant="primary" onClick={discard}>Discard</Button>
 *       </>
 *     }
 *   >
 *     Unsaved edits will be lost.
 *   </Modal>
 *
 * Behaviour: Escape and backdrop presses close a `dismissible` dialog, focus
 * moves into the dialog on open and returns to the previously focused element on
 * close, and the dialog is labelled by its own heading.
 *
 * `inert` exists for STACKED dialogs: a parent passes `inert` while a nested `Modal` is open, so
 * Tab and pointer input cannot reach the surface behind the topmost layer.  The attribute is
 * omitted when false, keeping the DOM of a single dialog byte-identical.
 *
 * The focus handoff belongs to OPENING the dialog, never to re-rendering it: a
 * parent that passes a fresh `onClose` closure on every render must not have
 * focus stolen out of a field the operator is typing in.
 */

export type ModalSize = "sm" | "md" | "lg";

export interface ModalProps {
  open: boolean;
  title: ReactNode;
  children?: ReactNode;
  /** Action row; compose it from `Button` instances. */
  footer?: ReactNode;
  onClose: () => void;
  size?: ModalSize;
  /** Escape / backdrop dismissal. Set false for dialogs that must be answered. */
  dismissible?: boolean;
  /**
   * Makes the whole dialog (backdrop and content) inert.  A parent dialog passes this while a nested
   * one is open, so keyboard focus cannot enter the surface behind the topmost layer.
   */
  inert?: boolean;
  closeLabel?: string;
}

export function Modal({
  open,
  title,
  children,
  footer,
  onClose,
  size = "md",
  dismissible = true,
  inert = false,
  closeLabel = "Close dialog",
}: ModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  /**
   * The close handler, read through a ref so the effect below never depends on its identity.
   *
   * `onClose` is normally a fresh closure on every parent render (`onClose={() => setOpen(false)}`),
   * and an effect that listed it as a dependency re-ran on every keystroke inside the dialog: the
   * cleanup restored focus to whatever was focused before the dialog opened, then the body moved
   * focus straight back to the dialog box — so a text field lost focus after its first character.
   * Nothing about the focus handoff depends on the handler's identity.
   */
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  /**
   * `dismissible`, read through a ref so the effect below depends only on `open`.
   *
   * Two open dialogs (a confirmation stacked above a form) make the parent's `dismissible` change
   * while it stays open.  Listing it as an effect dependency re-ran the FOCUS HANDOFF on that
   * re-render — restoring focus outside the dialog and then pulling it back — which is exactly the
   * focus theft this component's contract forbids.  Only opening a dialog may move focus.
   */
  const dismissibleRef = useRef(dismissible);
  useEffect(() => {
    dismissibleRef.current = dismissible;
  });

  useEffect(() => {
    if (!open) return undefined;

    // Focus handoff: move into the dialog while it is open, restore afterwards.  A control inside
    // that already claimed focus — an `autoFocus` field — keeps it: the contract is that focus is
    // INSIDE the dialog, not that the container itself holds it, and taking it back would leave a
    // field the operator was just handed unable to accept a keystroke.
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialogRef.current?.contains(document.activeElement)) dialogRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent): void {
      if (dismissibleRef.current && event.key === "Escape") {
        event.preventDefault();
        closeRef.current();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      previouslyFocused?.focus();
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="ui-modal-backdrop"
      inert={inert || undefined}
      // mousedown, not click: a drag that starts inside the dialog and ends on
      // the backdrop must not dismiss it.
      onMouseDown={(event) => {
        if (dismissible && event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cx("ui-modal", `ui-modal--${size}`)}
      >
        <header className="ui-modal__header">
          <div className="ui-modal__heading">
            <h2 className="ui-section-title" id={titleId}>
              {title}
            </h2>
          </div>
          {dismissible ? (
            <Button
              variant="icon"
              size="sm"
              aria-label={closeLabel}
              title={closeLabel}
              onClick={onClose}
            >
              ✕
            </Button>
          ) : null}
        </header>
        <div className="ui-modal__body">{children}</div>
        {footer ? <footer className="ui-modal__footer">{footer}</footer> : null}
      </div>
    </div>
  );
}

export default Modal;
