/**
 * Application status contract — the state behind the persistent status bar
 * (`src/components/AppStatusBar.tsx`).
 *
 * The bar is application chrome (like the chart surface), not a Watermelon control, so its *state*
 * lives here and its *presentation* lives in the component.  Keeping the two apart matters because
 * the writers sit on opposite sides of the tree: the shell (`src/App.tsx`) publishes the
 * environment flags and a transient warning, `ChartView` publishes the chart telemetry slice
 * (`postChart` — the flags and the steady stats the strip displays), and a transient surface (a
 * drawer running a long operation) publishes the steps in between.  A React context carries that
 * state so neither writer has to thread a setter through every intermediate view.
 *
 * The chart slice is separate on purpose: the shell's offline flag and the chart's telemetry are
 * two writers, and a shared slot would let one overwrite the other (React runs child effects
 * before parent effects, so the mount-time chart values would lose to the shell's effect).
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
 * `info` is the **neutral** slate indicator for a state that is neither a success nor a problem (a
 * neutral in-flight step, for example): it deliberately does not borrow the success hue, so a
 * neutral notice never reads as "go".  `active` is operational blue with a subtle pulse; `warning`
 * / `error` are the amber and red the toast family already uses.  An idle bar has no centre
 * message at all (`center: null`) — no tone is rendered.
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
  /** A 7 px status lamp beside the label (`aria-hidden`), for a capability the value alone cannot show. */
  lamp?: boolean;
  /** The hover tooltip: what the value means and where it came from (a datum's provenance sentence). */
  hint?: string;
  /** True when the value reads as a warning — a fact the chart did not report itself (Rule 8). */
  alert?: boolean;
}

/**
 * Chart telemetry published by the one surface that knows the archive and the camera (`ChartView`).
 *
 * It is its own slice so the two writers — the shell's offline flag and the chart's telemetry —
 * cannot overwrite each other.  `flags` are warning/fault states (rendered as `Badge`s, §7);
 * `stats` are plain read-only telemetry text.
 */
export interface ChartTelemetryState {
  flags: StatusFlag[];
  stats: StatusStat[];
}

/** The whole bar: left flags, the centre message (null when idle), the chart telemetry strip. */
export interface StatusState {
  left: StatusFlag[];
  center: StatusMessage | null;
  chart: ChartTelemetryState;
}

/** Builds a centre message; `progress` defaults to none (the steady state). */
export function statusMessage(
  tone: StatusTone,
  text: string,
  progress: StatusProgress | null = null,
): StatusMessage {
  return { tone, text, progress };
}

/** The state before any window has posted: no flags, no message, no chart telemetry yet. */
export const DEFAULT_STATUS: StatusState = {
  left: [],
  center: null,
  chart: { flags: [], stats: [] },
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
  postIdle: (patch: Partial<Pick<StatusState, "left" | "center">>) => void;
  /**
   * Replaces the chart telemetry slice unconditionally — the chart owns it and there is no partial
   * merge to race.  It is deliberately not gated on the centre tone: a transient "Saving…" must
   * never freeze what the chart actually shows.
   */
  postChart: (telemetry: ChartTelemetryState) => void;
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

  const postIdle = useCallback((patch: Partial<Pick<StatusState, "left" | "center">>) => {
    setStatus((current) =>
      current.center?.tone === "active" ? current : { ...current, ...patch },
    );
  }, []);

  const postChart = useCallback((chart: ChartTelemetryState) => {
    setStatus((current) => ({ ...current, chart }));
  }, []);

  // The forced counterpart of `postIdle`: it replaces the centre whatever tone it currently
  // carries.  Only the centre is touched — the left flags and the chart telemetry describe the
  // environment, not the step that just ended.
  const resetToIdle = useCallback(() => {
    setStatus((current) => ({ ...current, center: null }));
  }, []);

  // All three callbacks are `useCallback([])`, so this object is created once and its identity
  // never changes — which is exactly what keeps an action-only consumer out of the status-change
  // render.
  const actions = useMemo<StatusActions>(
    () => ({ postMessage, postIdle, postChart, resetToIdle }),
    [postMessage, postIdle, postChart, resetToIdle],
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

