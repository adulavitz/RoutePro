/**
 * ContextMenuProvider — the window-level host (one per window, mounted at the root).
 *
 * Responsibilities, and nothing else:
 *   • registers the baseline Edit table (the DOM executor is injected so `standardGroups` stays
 *     pure) — Cut / Copy / Paste / Delete are evaluated for every open;
 *   • listens for `contextmenu` on the document and asks the adapter's `contextFor` what the
 *     click means; `null` declines and the WebView's native menu shows unchanged;
 *   • an editable target keeps the native menu while `nativeOnEditable` is true (decision D1) —
 *     baseline safety for paste, IME and the undo stack in WebView2/WebKit;
 *   • a right-click that resolves to nothing never calls `preventDefault` — the native menu is
 *     never swallowed by a menu that would be empty;
 *   • renders the single `ContextMenuSurface` and publishes the controller to every surface.
 */
import { useEffect, useRef, type ReactNode } from "react";

import { describeThrowable, logError, logWarn } from "../../../logging";
import { ContextMenuSurface } from "./ContextMenuSurface";
import { runEditCommand } from "./editActions";
import { isEditableElement } from "./editTarget";
import { standardEditGroup } from "./standardGroups";
import { ContextMenuRuntimeContext, useContextMenuState } from "./useContextMenu";
import type { ContextMenuController, ContextMenuOpenEvent, ContextMenuRegistry } from "./types";

export interface ContextMenuProviderProps<TData> {
  readonly registry: ContextMenuRegistry<TData>;
  /** Map a raw DOM right-click to the adapter's payload; `null` declines (native menu shows). */
  readonly contextFor: (event: ContextMenuOpenEvent) => TData | null;
  /** Default `true`: an editable target keeps the WebView's native menu (decision D1). */
  readonly nativeOnEditable?: boolean;
  /** Honest acknowledgement for a refused edit command (a toast, typically). */
  readonly onEditFailed?: (reason: string) => void;
  /** Accessible name for the menu ("Chart context menu", …). */
  readonly label?: string;
  readonly children: ReactNode;
}

export function ContextMenuProvider<TData>({
  registry,
  contextFor,
  nativeOnEditable = true,
  onEditFailed,
  label,
  children,
}: ContextMenuProviderProps<TData>) {
  const { controller, menu, surfaceRef, editSnapshotRef, close, activate } =
    useContextMenuState<TData>(registry);
  const contextForRef = useRef(contextFor);
  const nativeRef = useRef(nativeOnEditable);
  const editFailedRef = useRef(onEditFailed);
  // Latest callbacks/flags for listeners that subscribe once.
  useEffect(() => {
    contextForRef.current = contextFor;
    nativeRef.current = nativeOnEditable;
    editFailedRef.current = onEditFailed;
  });

  useEffect(() => {
    const unregister = registry.register(
      standardEditGroup<TData>({
        deferEditable: nativeOnEditable,
        runEdit: (facts, command) => {
          void runEditCommand(facts, command, editSnapshotRef.current)
            .then((outcome) => {
              if (outcome.ok) return;
              const reason = outcome.reason ?? "The edit command was refused.";
              logWarn(`[context-menu] edit ${command} refused: ${reason}`);
              editFailedRef.current?.(reason);
            })
            .catch((err: unknown) => {
              logError(`[context-menu] edit ${command} failed: ${describeThrowable(err)}`);
            });
        },
      }),
    );
    return unregister;
  }, [registry, nativeOnEditable, editSnapshotRef]);

  useEffect(() => {
    function onContextMenu(event: MouseEvent): void {
      const target = event.target instanceof Element ? event.target : null;
      if (nativeRef.current && isEditableElement(target)) return;
      const point = { x: event.clientX, y: event.clientY };
      const modifiers = {
        shift: event.shiftKey,
        ctrl: event.ctrlKey,
        alt: event.altKey,
        meta: event.metaKey,
      };
      const data = contextForRef.current({ point, target, modifiers });
      if (data === null) return;
      const opened = controller.open({ point, element: target, data, modifiers });
      if (opened) event.preventDefault();
    }
    document.addEventListener("contextmenu", onContextMenu);
    return () => document.removeEventListener("contextmenu", onContextMenu);
  }, [controller]);

  return (
    <ContextMenuRuntimeContext.Provider
      value={controller as unknown as ContextMenuController<unknown>}
    >
      {children}
      {menu ? (
        <ContextMenuSurface
          key={menu.key}
          menu={menu}
          containerRef={surfaceRef}
          label={label}
          onClose={close}
          onActivate={activate}
        />
      ) : null}
    </ContextMenuRuntimeContext.Provider>
  );
}

export default ContextMenuProvider;
