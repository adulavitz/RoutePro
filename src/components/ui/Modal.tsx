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
  closeLabel = "Close dialog",
}: ModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useEffect(() => {
    if (!open) return undefined;

    // Focus handoff: move into the dialog while it is open, restore afterwards.
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent): void {
      if (dismissible && event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      previouslyFocused?.focus();
    };
  }, [open, dismissible, onClose]);

  if (!open) return null;

  return (
    <div
      className="ui-modal-backdrop"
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
