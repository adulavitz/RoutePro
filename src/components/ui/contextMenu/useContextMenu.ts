/**
 * ContextMenu controller — the open/close state machine, dismissal wiring and focus restoration.
 *
 * `useContextMenuState` is the internal engine one provider owns per window; `useContextMenu()` is
 * what a surface with its own pointer source (the chart's MapLibre canvas) calls to open the
 * shared menu.  Without a provider the consumer answers a no-op controller, so a bridge-less
 * preview or a bare unit mount never throws (Rule 2's resilience contract, applied to UI).
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";

import { describeThrowable, logDebug, logError } from "../../../logging";
import { captureEditSnapshot, EMPTY_EDIT_SNAPSHOT, type EditSelectionSnapshot } from "./editActions";
import { describeEditFacts } from "./editTarget";
import type {
  ContextMenuContext,
  ContextMenuController,
  ContextMenuModifiers,
  ContextMenuOpenRequest,
  ContextMenuRegistry,
  ResolvedContextMenu,
  ResolvedContextMenuItem,
} from "./types";

/** One open menu: the resolved render model plus the context its handlers receive. */
export interface OpenContextMenu<TData> {
  readonly key: number;
  readonly context: ContextMenuContext<TData>;
  readonly resolved: ResolvedContextMenu<TData>;
}

export interface ContextMenuRuntime<TData> {
  readonly menu: OpenContextMenu<TData> | null;
  readonly surfaceRef: RefObject<HTMLDivElement | null>;
  readonly editSnapshotRef: RefObject<EditSelectionSnapshot>;
  readonly controller: ContextMenuController<TData>;
  readonly open: (request: ContextMenuOpenRequest<TData>) => boolean;
  readonly close: () => void;
  readonly activate: (
    item: ResolvedContextMenuItem<TData>,
    context: ContextMenuContext<TData>,
  ) => void;
}

const NO_MODIFIERS: ContextMenuModifiers = { shift: false, ctrl: false, alt: false, meta: false };
const NOOP_CONTROLLER: ContextMenuController<unknown> = {
  open: () => false,
  close: () => {},
  isOpen: false,
};

/** The controller one provider publishes to every surface inside its window. */
export const ContextMenuRuntimeContext = createContext<ContextMenuController<unknown> | null>(null);

/** The provider's controller, or a safe no-op when no provider is mounted. */
export function useContextMenu<TData>(): ContextMenuController<TData> {
  const controller = useContext(ContextMenuRuntimeContext);
  return (controller ?? NOOP_CONTROLLER) as unknown as ContextMenuController<TData>;
}

function invokeRun<TData>(
  run: (ctx: ContextMenuContext<TData>) => void | Promise<void>,
  ctx: ContextMenuContext<TData>,
): void {
  try {
    const result = run(ctx);
    if (result && typeof (result as Promise<void>).then === "function") {
      void (result as Promise<void>).catch((err: unknown) => {
        logError(`[context-menu] action failed: ${describeThrowable(err)}`);
      });
    }
  } catch (err) {
    logError(`[context-menu] action threw: ${describeThrowable(err)}`);
  }
}

export function useContextMenuState<TData>(
  registry: ContextMenuRegistry<TData>,
): ContextMenuRuntime<TData> {
  const [menu, setMenu] = useState<OpenContextMenu<TData> | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const editSnapshotRef = useRef<EditSelectionSnapshot>(EMPTY_EDIT_SNAPSHOT);
  const isOpenRef = useRef(false);
  const openKeyRef = useRef(0);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const contextRef = useRef<ContextMenuContext<TData> | null>(null);

  const open = useCallback(
    (request: ContextMenuOpenRequest<TData>): boolean => {
      const facts = describeEditFacts(request.element);
      const context: ContextMenuContext<TData> = {
        anchor: { x: request.point.x, y: request.point.y },
        edit: facts,
        modifiers: request.modifiers ?? NO_MODIFIERS,
        data: request.data,
      };
      const resolved = registry.resolve(context);
      if (!resolved.openable) return false;
      const active = document.activeElement;
      // `body` / `documentElement` are not real focus targets — `focus()` on them is a no-op, so
      // they count as "no previous focus" and `close()` falls back to the opening element.
      previousFocusRef.current =
        active instanceof HTMLElement &&
        active !== document.body &&
        active !== document.documentElement
          ? active
          : null;
      editSnapshotRef.current = captureEditSnapshot(facts);
      contextRef.current = context;
      isOpenRef.current = true;
      openKeyRef.current += 1;
      setMenu({ key: openKeyRef.current, context, resolved });
      logDebug(
        `[context-menu] open: ${resolved.groups.length} group(s), ${resolved.entries.length} item(s)`,
      );
      return true;
    },
    [registry],
  );

  const close = useCallback((): void => {
    if (!isOpenRef.current) return;
    isOpenRef.current = false;
    setMenu(null);
    const previous = previousFocusRef.current;
    previousFocusRef.current = null;
    const fallback = contextRef.current?.edit.element ?? null;
    const target =
      previous && previous.isConnected
        ? previous
        : fallback instanceof HTMLElement && fallback.isConnected
          ? fallback
          : null;
    target?.focus({ preventScroll: true });
  }, []);

  const activate = useCallback(
    (item: ResolvedContextMenuItem<TData>, context: ContextMenuContext<TData>): void => {
      if (item.disabled || !item.run) return;
      const run = item.run;
      // Close (and restore focus) BEFORE the action runs: an edit command needs the field focused.
      close();
      invokeRun(run, context);
    },
    [close],
  );

  const controller = useMemo<ContextMenuController<TData>>(
    () => ({
      open: (request: ContextMenuOpenRequest<TData>) => open(request),
      close: () => close(),
      get isOpen(): boolean {
        return isOpenRef.current;
      },
    }),
    [open, close],
  );

  // Dismissal: Escape (claimed in the capture phase — the Popover precedent, so an open dialog
  // behind the menu is not dismissed by the same keystroke), an outside press, window blur/resize,
  // and any scroll outside the menu itself (a long menu scrolling internally stays open).
  useEffect(() => {
    if (!menu) return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // While focus is inside the menu the surface owns Escape (submenu first, then the menu);
      // this capture claim is for a menu whose focus has escaped the surface.
      const surface = surfaceRef.current;
      if (surface && event.target instanceof Node && surface.contains(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    const onPointerDown = (event: MouseEvent): void => {
      const surface = surfaceRef.current;
      if (surface && event.target instanceof Node && surface.contains(event.target)) return;
      close();
    };
    const onScroll = (event: Event): void => {
      const surface = surfaceRef.current;
      if (surface && event.target instanceof Node && surface.contains(event.target)) return;
      close();
    };
    const onDismiss = (): void => close();
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("mousedown", onPointerDown, true);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("blur", onDismiss);
    window.addEventListener("resize", onDismiss);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("mousedown", onPointerDown, true);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("blur", onDismiss);
      window.removeEventListener("resize", onDismiss);
    };
  }, [menu, close]);

  return { menu, surfaceRef, editSnapshotRef, controller, open, close, activate };
}
