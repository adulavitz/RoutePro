import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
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
 *
 * `draggable` turns the header bar into a drag handle, so a sheet that covers the thing the
 * operator is consulting (the Waypoint Properties sheet over the chart) can be slid aside.  The
 * offset is written as two CSS custom properties on the panel — never an inline `style` — the
 * panel is clamped inside the viewport, the offset resets when the dialog opens and is re-clamped
 * if the window resizes, and a pointer capture keeps the drag alive outside the header while
 * `preventDefault` + `user-select: none` keep the header text from being selected.
 */

export type ModalSize = "sm" | "md" | "lg";

/** How close to the viewport edge a dragged dialog may come, in CSS pixels. */
const MODAL_DRAG_MARGIN_PX = 8;

/** The panel's geometry with the drag offset removed — what the clamp works against. */
interface ModalDragGeometry {
  readonly baseLeft: number;
  readonly baseTop: number;
  readonly width: number;
  readonly height: number;
}

interface ModalDrag extends ModalDragGeometry {
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
  readonly originX: number;
  readonly originY: number;
}

/** Keeps a dragged panel inside the viewport, with the margin above. */
function clampModalOffset(
  geometry: ModalDragGeometry,
  x: number,
  y: number,
): { x: number; y: number } {
  const minX = Math.min(0, MODAL_DRAG_MARGIN_PX - geometry.baseLeft);
  const maxX = Math.max(
    minX,
    window.innerWidth - MODAL_DRAG_MARGIN_PX - (geometry.baseLeft + geometry.width),
  );
  const minY = Math.min(0, MODAL_DRAG_MARGIN_PX - geometry.baseTop);
  const maxY = Math.max(
    minY,
    window.innerHeight - MODAL_DRAG_MARGIN_PX - (geometry.baseTop + geometry.height),
  );
  return { x: Math.min(Math.max(x, minX), maxX), y: Math.min(Math.max(y, minY), maxY) };
}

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
  /** Lets the operator drag the dialog aside by its header bar (clamped to the viewport). */
  draggable?: boolean;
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
  draggable = false,
}: ModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  /* ---- draggable header (opt-in) ------------------------------------------------------------ */
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });
  const offsetRef = useRef({ x: 0, y: 0 });
  const dragRef = useRef<ModalDrag | null>(null);
  const [dragging, setDragging] = useState(false);
  const applyOffset = useCallback((next: { x: number; y: number }) => {
    offsetRef.current = next;
    setDragOffset(next);
  }, []);

  // A dialog that opens (or re-opens) always lands centred: a previous drag never carries over.
  useEffect(() => {
    if (!open) return;
    dragRef.current = null;
    setDragging(false);
    applyOffset({ x: 0, y: 0 });
  }, [open, applyOffset]);

  // The offset is published as two custom properties (never an inline `style`); the sheet's
  // `.ui-modal--draggable` rule translates the panel by them.
  useEffect(() => {
    const panel = dialogRef.current;
    if (!panel) return;
    panel.style.setProperty("--ui-modal-drag-x", `${dragOffset.x}px`);
    panel.style.setProperty("--ui-modal-drag-y", `${dragOffset.y}px`);
  }, [dragOffset, open]);

  // A window resize can leave a dragged dialog hanging off-screen: clamp the offset back inside.
  useEffect(() => {
    if (!open || !draggable) return undefined;
    function handleResize(): void {
      const panel = dialogRef.current;
      if (!panel) return;
      const rect = panel.getBoundingClientRect();
      const current = offsetRef.current;
      applyOffset(
        clampModalOffset(
          {
            baseLeft: rect.left - current.x,
            baseTop: rect.top - current.y,
            width: rect.width,
            height: rect.height,
          },
          current.x,
          current.y,
        ),
      );
    }
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [open, draggable, applyOffset]);

  function onHeaderPointerDown(event: ReactPointerEvent<HTMLElement>): void {
    if (!draggable || event.button !== 0) return;
    const panel = dialogRef.current;
    if (!panel) return;
    // The close button is a control, not a handle: a press on it stays a click.
    if ((event.target as HTMLElement).closest("button")) return;
    const rect = panel.getBoundingClientRect();
    const current = offsetRef.current;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: current.x,
      originY: current.y,
      baseLeft: rect.left - current.x,
      baseTop: rect.top - current.y,
      width: rect.width,
      height: rect.height,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    // Stops the header text from being selected as the press turns into a drag.
    event.preventDefault();
    setDragging(true);
  }

  function onHeaderPointerMove(event: ReactPointerEvent<HTMLElement>): void {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    applyOffset(
      clampModalOffset(
        drag,
        drag.originX + (event.clientX - drag.startX),
        drag.originY + (event.clientY - drag.startY),
      ),
    );
  }

  function endHeaderDrag(event: ReactPointerEvent<HTMLElement>): void {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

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
        className={cx("ui-modal", `ui-modal--${size}`, draggable && "ui-modal--draggable")}
        data-dragging={dragging ? "true" : undefined}
      >
        <header
          className="ui-modal__header"
          onPointerDown={draggable ? onHeaderPointerDown : undefined}
          onPointerMove={draggable ? onHeaderPointerMove : undefined}
          onPointerUp={draggable ? endHeaderDrag : undefined}
          onPointerCancel={draggable ? endHeaderDrag : undefined}
        >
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
