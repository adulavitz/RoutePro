/**
 * AppContextMenu — the RoutePro adapter that mounts the generic context-menu core once per window.
 *
 * It supplies exactly two things to the template layer: the registry (the RoutePro tables) and the
 * document-level `contextFor` policy.  Everything else — the surface, the baseline Edit group, the
 * reserved `Properties` section, clamping, keyboard navigation, focus restoration — comes from
 * `src/components/ui/contextMenu/`, which is liftable to the template with zero RoutePro imports.
 */
import { useMemo, type ReactNode } from "react";

import {
  ContextMenuProvider,
  createContextMenuRegistry,
  type ContextMenuRegistry,
} from "../components/ui";
import type { RouteProMenuData } from "../chartContextMenu";
import { ROUTE_PRO_CONTEXT_MENU_TABLE } from "./chartMenu";
import { routeProContextFor } from "./contextFor";

function createRouteProRegistry(): ContextMenuRegistry<RouteProMenuData> {
  const registry = createContextMenuRegistry<RouteProMenuData>();
  registry.register(ROUTE_PRO_CONTEXT_MENU_TABLE);
  return registry;
}

export interface AppContextMenuProps {
  /** Honest acknowledgement for a refused edit command (a toast in the dashboard). */
  readonly onEditFailed?: (reason: string) => void;
  readonly children: ReactNode;
}

export function AppContextMenu({ onEditFailed, children }: AppContextMenuProps) {
  const registry = useMemo(createRouteProRegistry, []);
  return (
    <ContextMenuProvider
      registry={registry}
      contextFor={routeProContextFor}
      onEditFailed={onEditFailed}
      label="Context menu"
    >
      {children}
    </ContextMenuProvider>
  );
}

export default AppContextMenu;