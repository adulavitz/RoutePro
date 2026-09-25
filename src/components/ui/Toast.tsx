import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { cx } from "./cx";

/**
 * Watermelon UI — Toast (Rule 7 approved set).
 *
 * The single notification surface for the product, in two shapes:
 *
 *   • `Toast`       one notification row. Rendered **inline** by a view it is a
 *                   persistent notice (the amber offline banner, the red error
 *                   banner) — same markup, same tokens as the floating kind.
 *   • `ToastRegion` the fixed corner stack for transient confirmations, fed by
 *                   the `useToasts()` controller below.
 *
 * Severity drives both the token variant and the live-region semantics:
 * `danger` is an assertive `role="alert"`, everything else a polite
 * `role="status"`.
 */

export type ToastVariant = "info" | "success" | "warning" | "danger";

/** Glyph per severity — aria-hidden, so it never reaches assistive technology. */
const TOAST_ICONS: Record<ToastVariant, string> = {
  info: "ℹ",
  success: "✔",
  warning: "⚠",
  danger: "⛔",
};

export interface ToastProps {
  variant?: ToastVariant;
  title?: ReactNode;
  children?: ReactNode;
  /** Renders the ✕ affordance; omit for notices the user cannot clear. */
  onDismiss?: () => void;
  dismissLabel?: string;
  className?: string;
}

export function Toast({
  variant = "info",
  title,
  children,
  onDismiss,
  dismissLabel = "Dismiss notification",
  className,
}: ToastProps) {
  const isAlert = variant === "danger";
  return (
    <div
      className={cx("ui-toast", `ui-toast--${variant}`, className)}
      role={isAlert ? "alert" : "status"}
      aria-live={isAlert ? "assertive" : "polite"}
    >
      <span className="ui-toast__icon" aria-hidden="true">
        {TOAST_ICONS[variant]}
      </span>
      <div className="ui-toast__body">
        {title ? <strong className="ui-toast__title">{title}</strong> : null}
        {children ? <span className="ui-toast__text">{children}</span> : null}
      </div>
      {onDismiss ? (
        <button
          type="button"
          className="ui-toast__dismiss"
          onClick={onDismiss}
          aria-label={dismissLabel}
          title={dismissLabel}
        >
          ✕
        </button>
      ) : null}
    </div>
  );
}

/** A queued transient notification. */
export interface ToastItem {
  id: number;
  variant: ToastVariant;
  title?: ReactNode;
  message?: ReactNode;
  /** Auto-dismiss delay in ms; `0` keeps the toast until it is dismissed. */
  durationMs?: number;
}

/** Default time on screen before auto-dismissal. */
export const DEFAULT_TOAST_DURATION_MS = 4000;
/** Newest N are kept; older transient toasts are dropped so the corner cannot fill. */
const MAX_VISIBLE_TOASTS = 3;

export interface ToastController {
  toasts: ToastItem[];
  /** Queues a toast and returns its id. */
  push: (toast: Omit<ToastItem, "id">) => number;
  dismiss: (id: number) => void;
  dismissAll: () => void;
}

/**
 * Transient-toast state for one view.  Timers are owned here — every pending
 * auto-dismiss is cancelled on unmount, so a toast can never fire into an
 * unmounted tree.
 */
export function useToasts(): ToastController {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Map<number, number>());

  const dismiss = useCallback((id: number) => {
    const timer = timers.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timers.current.delete(id);
    }
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const dismissAll = useCallback(() => {
    timers.current.forEach((timer) => window.clearTimeout(timer));
    timers.current.clear();
    setToasts([]);
  }, []);

  const push = useCallback(
    (toast: Omit<ToastItem, "id">): number => {
      const id = nextId.current;
      nextId.current += 1;
      setToasts((current) => [...current, { ...toast, id }].slice(-MAX_VISIBLE_TOASTS));

      const duration = toast.durationMs ?? DEFAULT_TOAST_DURATION_MS;
      if (duration > 0) {
        timers.current.set(
          id,
          window.setTimeout(() => dismiss(id), duration),
        );
      }
      return id;
    },
    [dismiss],
  );

  useEffect(
    () => () => {
      timers.current.forEach((timer) => window.clearTimeout(timer));
      timers.current.clear();
    },
    [],
  );

  return { toasts, push, dismiss, dismissAll };
}

export type ToastPosition = "bottom-right" | "top-center";

export interface ToastRegionProps {
  toasts: ReadonlyArray<ToastItem>;
  onDismiss: (id: number) => void;
  position?: ToastPosition;
  className?: string;
  label?: string;
}

/** Fixed corner stack.  Renders nothing (and keeps no DOM) while empty. */
export function ToastRegion({
  toasts,
  onDismiss,
  position = "bottom-right",
  className,
  label = "Notifications",
}: ToastRegionProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      className={cx("ui-toast-region", `ui-toast-region--${position}`, className)}
      role="region"
      aria-label={label}
    >
      {toasts.map((toast) => (
        <Toast
          key={toast.id}
          variant={toast.variant}
          title={toast.title}
          onDismiss={() => onDismiss(toast.id)}
        >
          {toast.message}
        </Toast>
      ))}
    </div>
  );
}

export default Toast;
