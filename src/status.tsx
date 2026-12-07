/**
 * Application status contract — the state behind the persistent status bar
 * (`src/components/AppStatusBar.tsx`).
 *
 * The bar is application chrome (like `MainHeader`), not a Watermelon control, so its *state*
 * lives here and its *presentation* lives in the component.  Keeping the two apart matters because
 * the writers sit on opposite sides of the tree: the shell (`src/App.tsx`) publishes the
 * steady-state default, and a transient surface (a drawer running a long operation) publishes the
 * steps in between.  A React context carries that state so neither writer has to thread a setter
 * through every intermediate view.
 *
 * Nothing here is persisted, nothing reaches the disk, and nothing fabricates a number: an
 * `indeterminate` progress is what an in-flight step reports, and a measured completion is posted
 * only after the backend has answered (Rule 8 — the same discipline every Rust-backed read keeps).
 */
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { BadgeVariant } from "./components/ui";

/**
 * The five tones the bar renders.
 *
 * `ready` is the "ok" hue — seafoam teal (`--success`), never a default neon green (Rule 7).
 * `info` is the **neutral** slate indicator for a state that is neither a success nor a problem (an
 * idle workspace, for example): it deliberately does not borrow the success hue, so "idle" never
 * reads as "go".  `active` is operational blue with a subtle pulse; `warning` / `error` are the
 * amber and red the toast family already uses.
 */
export type StatusTone = "ready" | "info" | "active" | "warning" | "error";

/**
 * A progress indicator for the centre column.
 *
 * `determinate` is the shape a measured "step N of M" takes: a backend that reports a tick per unit
 * of work produces a counter nobody has to estimate.  `indeterminate` remains for every phase that
 * has no unit scope — a save, a parse — because nothing here invents a number the backend did not
 * report.
 */
export type StatusProgress =
  | { kind: "indeterminate" }
  | { kind: "determinate"; current: number; total: number };

/** The centre column's message and its optional progress. */
export interface StatusMessage {
  tone: StatusTone;
  text: string;
  progress: StatusProgress | null;
}

/** One reserved left-column flag (offline preview, environment, …), rendered as a `Badge`. */
export interface StatusFlag {
  id: string;
  label: string;
  variant: BadgeVariant;
}

/** One right-column auxiliary stat (a measured count, a version, …). */
export interface StatusStat {
  id: string;
  label: string;
  value: string;
}

/** The whole bar: left flags, the centre message, right stats. */
export interface StatusState {
  left: StatusFlag[];
  center: StatusMessage;
  right: StatusStat[];
}

/** Builds a centre message; `progress` defaults to none (the steady state). */
export function statusMessage(
  tone: StatusTone,
  text: string,
  progress: StatusProgress | null = null,
): StatusMessage {
  return { tone, text, progress };
}

/** The state before any window has posted: idle and honest. */
export const DEFAULT_STATUS: StatusState = {
  left: [],
  center: statusMessage("ready", "System ready."),
  right: [],
};

/** The write side of the bar — the stable actions, with no subscription to the changing state. */
export interface StatusActions {
  /**
   * Replaces the centre message unconditionally.  A step that has begun, or a step that has
   * finished, must be shown regardless of what was there before.
   */
  postMessage: (message: StatusMessage) => void;
  /**
   * Merges a patch **only while the centre is idle** — never while a workflow is `active`.
   *
   * The shell uses this to publish its steady-state default on a mode or session change without
   * erasing a transient "Saving…" that a drawer is showing: a step in flight is never overwritten
   * mid-way (Rule 8 — the bar describes what is actually happening).
   */
  postIdle: (patch: Partial<StatusState>) => void;
  /**
   * Forces the centre back to the idle default, **even while it is `active`**.
   *
   * The forced counterpart of `postIdle`, and it exists for exactly one case: the writer that
   * published a transient step is going away (the drawer closed, or the user dismissed the surface)
   * and cannot know the shell's steady-state copy.  Without it, closing a drawer mid-operation
   * would leave the footer pulsing for work whose panel no longer exists.
   */
  resetToIdle: () => void;
}

/**
 * Two contexts, on purpose.
 *
 * The **state** changes on every post, so only the component that renders it (`AppStatusBar`)
 * subscribes to it.  The **actions** are stable for the provider's lifetime, so writers consume
 * them without re-rendering each time the message changes.  A single merged context would make
 * every writer re-render on every status update.
 */
const StatusStateContext = createContext<StatusState | null>(null);
const StatusActionsContext = createContext<StatusActions | null>(null);

/** Holds the bar's state for the subtree that can read or write it. */
export function StatusProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<StatusState>(DEFAULT_STATUS);

  const postMessage = useCallback((center: StatusMessage) => {
    setStatus((current) => ({ ...current, center }));
  }, []);

  const postIdle = useCallback((patch: Partial<StatusState>) => {
    setStatus((current) =>
      current.center.tone === "active" ? current : { ...current, ...patch },
    );
  }, []);

  // The forced counterpart of `postIdle`: it replaces the centre whatever tone it currently
  // carries.  Only the centre is touched — the left flags and the right stats describe the
  // environment, not the step that just ended.
  const resetToIdle = useCallback(() => {
    setStatus((current) => ({ ...current, center: DEFAULT_STATUS.center }));
  }, []);

  // All three callbacks are `useCallback([])`, so this object is created once and its identity
  // never changes — which is exactly what keeps an action-only consumer out of the status-change
  // render.
  const actions = useMemo<StatusActions>(
    () => ({ postMessage, postIdle, resetToIdle }),
    [postMessage, postIdle, resetToIdle],
  );

  return (
    <StatusActionsContext.Provider value={actions}>
      <StatusStateContext.Provider value={status}>{children}</StatusStateContext.Provider>
    </StatusActionsContext.Provider>
  );
}

/**
 * The writer hook — the stable actions, with **no** subscription to the changing state, so a
 * component that only publishes to the bar never re-renders when the bar's message changes.
 *
 * Misuse is a programming error, not a runtime one, so it is named loudly rather than degrading
 * into a bar that silently never updates: the provider is mounted once, unconditionally, in
 * `src/App.tsx`.
 */
export function useStatusActions(): StatusActions {
  const value = useContext(StatusActionsContext);
  if (!value) {
    throw new Error("useStatusActions must be called inside <StatusProvider> (see src/App.tsx).");
  }
  return value;
}

/** The reader hook — the current state; a component using this re-renders whenever the bar changes. */
export function useStatusState(): StatusState {
  const value = useContext(StatusStateContext);
  if (!value) {
    throw new Error("useStatusState must be called inside <StatusProvider> (see src/App.tsx).");
  }
  return value;
}

