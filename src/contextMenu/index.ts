/**
 * RoutePro context-menu adapter — the app half of the generic right-click menu (Rule 7 §8).
 *
 * The template core lives in `src/components/ui/contextMenu/` and imports nothing from here.
 */
export { AppContextMenu, type AppContextMenuProps } from "./AppContextMenu";
export { ROUTE_PRO_CONTEXT_MENU_TABLE } from "./chartMenu";
export { CONTEXT_MENU_OWNER_ATTRIBUTE, routeProContextFor } from "./contextFor";