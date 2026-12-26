/**
 * contextFor — the RoutePro document-level policy: when a right-click anywhere in a window opens
 * the shared context menu, and when it keeps the WebView's native menu (decision D3(i)).
 *
 * Three cases, in order:
 *   1. inside the chart's MapLibre container (marked `data-context-menu-owner`): DECLINE — the chart
 *      owns its pointer source and opens the same shared menu from MapLibre's `contextmenu` event
 *      with the hit's lng/lat and rows;
 *   2. over a static text selection that touches the clicked element (either endpoint inside it,
 *      or the range intersecting it): OPEN with `{ kind: "selection" }` — the baseline Edit group
 *      resolves to Copy only;
 *   3. anything else: DECLINE — the native menu shows.  An editable target never reaches this
 *      function under the default `nativeOnEditable` (the provider declines it first).
 */
import type { ContextMenuOpenEvent } from "../components/ui";
import type { RouteProMenuData } from "../chartContextMenu";

/** Marks the subtree whose pointer source is MapLibre (the chart container). */
export const CONTEXT_MENU_OWNER_ATTRIBUTE = "data-context-menu-owner";

export function routeProContextFor(event: ContextMenuOpenEvent): RouteProMenuData | null {
  const target = event.target;
  if (!target) return null;
  if (target.closest(`[${CONTEXT_MENU_OWNER_ATTRIBUTE}]`)) return null;
  if (typeof window === "undefined") return null;
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed) return null;
  if (selection.toString().length === 0) return null;
  const anchor = selection.anchorNode;
  const focus = selection.focusNode;
  const touches =
    (anchor !== null && (anchor === target || target.contains(anchor))) ||
    (focus !== null && (focus === target || target.contains(focus)));
  if (touches) return { kind: "selection" };
  // A multi-element selection right-clicked on a part that holds neither endpoint still counts.
  try {
    return selection.containsNode(target, true) ? { kind: "selection" } : null;
  } catch {
    return null;
  }
}