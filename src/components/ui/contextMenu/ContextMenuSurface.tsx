/**
 * ContextMenuSurface — the renderer (Rule 7 §8, surface 3 of the navigation model).
 *
 * Consumes ONLY the resolved model: strings, booleans and handlers — no predicate and no
 * application identifier is evaluated here, so the core carries no app-specific conditional.
 * Position is written imperatively as two CSS custom properties (`--context-menu-x` / `-y`)
 * measured in a layout effect; every visual value lives in `ui.css` and reads tokens only.
 *
 * Accessibility: `role="menu"` holds focus with `aria-activedescendant` (the Combobox precedent);
 * rows are `role="menuitem"` buttons with `aria-disabled` (so the disabled reason stays reachable
 * in `title`), group dividers are `role="separator"`, and a submenu parent carries
 * `aria-haspopup="menu"` / `aria-expanded`.
 */
import {
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from "react";

import { cx } from "../cx";
import { MENU_VIEWPORT_MARGIN, placeContextMenu } from "./geometry";
import { resolveMenuKey } from "./keyboard";
import type { ContextMenuContext, ResolvedContextMenuItem } from "./types";
import type { OpenContextMenu } from "./useContextMenu";

export interface ContextMenuSurfaceProps<TData> {
  readonly menu: OpenContextMenu<TData>;
  readonly containerRef: RefObject<HTMLDivElement | null>;
  /** Accessible name for the menu ("Chart context menu", …). */
  readonly label?: string;
  readonly onClose: () => void;
  readonly onActivate: (
    item: ResolvedContextMenuItem<TData>,
    context: ContextMenuContext<TData>,
  ) => void;
}

const DEFAULT_MENU_LABEL = "Context menu";
const SUBMENU_LABEL = "Submenu";

function firstEnabled<TData>(items: ReadonlyArray<ResolvedContextMenuItem<TData>>): string | null {
  return items.find((item) => !item.disabled)?.id ?? null;
}

export function ContextMenuSurface<TData>({
  menu,
  containerRef,
  label,
  onClose,
  onActivate,
}: ContextMenuSurfaceProps<TData>) {
  const baseId = useId();
  const entries = menu.resolved.entries;
  const topItems = entries.map((entry) => entry.item);
  const [activeId, setActiveId] = useState<string | null>(() => firstEnabled(topItems));
  const [submenuOpenId, setSubmenuOpenId] = useState<string | null>(null);
  const [submenuActiveId, setSubmenuActiveId] = useState<string | null>(null);
  const submenuRef = useRef<HTMLDivElement | null>(null);
  const activeRowRef = useRef<HTMLDivElement | null>(null);
  const activeSubmenuItem = submenuOpenId
    ? (topItems.find((item) => item.id === submenuOpenId) ?? null)
    : null;
  const submenuItems = activeSubmenuItem?.submenu ?? null;
  const topIndexByKey = new Map<string, number>();
  entries.forEach((entry, index) => topIndexByKey.set(`${entry.groupIndex}-${entry.itemIndex}`, index));
  // Row identity is the POSITION, not the id: a Map resolves the active id to its index once, so
  // a duplicate id (defensively impossible — the registry dedupes) can never key two rows alike.
  const topIndexById = new Map<string, number>();
  topItems.forEach((item, index) => {
    if (!topIndexById.has(item.id)) topIndexById.set(item.id, index);
  });
  const submenuIndexById = new Map<string, number>();
  (submenuItems ?? []).forEach((item, index) => {
    if (!submenuIndexById.has(item.id)) submenuIndexById.set(item.id, index);
  });
  const topIndexOf = (id: string | null): number =>
    id === null ? -1 : (topIndexById.get(id) ?? -1);
  const submenuIndexOf = (id: string | null): number =>
    id === null ? -1 : (submenuIndexById.get(id) ?? -1);
  const activeIndex = topIndexOf(activeId);
  const submenuActiveIndex = submenuIndexOf(submenuActiveId);
  const activeDomId = submenuItems
    ? submenuActiveIndex >= 0
      ? `${baseId}-sub-${submenuActiveIndex}`
      : undefined
    : activeIndex >= 0
      ? `${baseId}-top-${activeIndex}`
      : undefined;

  // Viewport-edge clamping: measure once (hidden), then place through the pure geometry helper and
  // publish the coordinates as custom properties — JSX carries no `style` prop.
  useLayoutEffect(() => {
    const surface = containerRef.current;
    if (!surface) return;
    const rect = surface.getBoundingClientRect();
    const placement = placeContextMenu(
      { x: menu.context.anchor.x, y: menu.context.anchor.y },
      { width: rect.width, height: rect.height },
      { width: window.innerWidth, height: window.innerHeight },
    );
    surface.style.setProperty("--context-menu-x", `${placement.x}px`);
    surface.style.setProperty("--context-menu-y", `${placement.y}px`);
    surface.dataset.placed = "true";
    surface.dataset.flippedX = String(placement.flippedX);
    surface.dataset.flippedY = String(placement.flippedY);
  }, [containerRef, menu.key, menu.context.anchor.x, menu.context.anchor.y]);

  // The menu takes focus once it is placed (a `visibility: hidden` element cannot be focused, and
  // layout effects run before this passive one).
  useEffect(() => {
    containerRef.current?.focus({ preventScroll: true });
  }, [containerRef, menu.key]);

  // The submenu is a fixed-position sibling of the scrolling list (a child would be clipped by the
  // list's `overflow-y: auto`): anchored to the expanded row's right edge and flipped to its left
  // when it would cross the viewport edge, then clamped vertically.
  useLayoutEffect(() => {
    if (!submenuOpenId) return;
    const submenu = submenuRef.current;
    const row = activeRowRef.current;
    if (!submenu || !row) return;
    const rowRect = row.getBoundingClientRect();
    const width = submenu.offsetWidth;
    const height = submenu.offsetHeight;
    const margin = MENU_VIEWPORT_MARGIN;
    const openLeft = rowRect.right + width > window.innerWidth - margin;
    const x = openLeft
      ? Math.max(margin, rowRect.left - width)
      : Math.min(window.innerWidth - margin - width, rowRect.right);
    const y = Math.max(margin, Math.min(rowRect.top - 4, window.innerHeight - margin - height));
    submenu.style.setProperty("--submenu-x", `${Math.round(x)}px`);
    submenu.style.setProperty("--submenu-y", `${Math.round(y)}px`);
    submenu.dataset.side = openLeft ? "left" : "right";
    submenu.dataset.placed = "true";
  }, [submenuOpenId, submenuActiveId]);

  function openSubmenu(id: string | null): void {
    if (!id) return;
    const submenu = topItems.find((item) => item.id === id)?.submenu;
    if (!submenu || submenu.length === 0) return;
    setSubmenuOpenId(id);
    setSubmenuActiveId(firstEnabled(submenu));
  }

  function closeSubmenu(): void {
    setSubmenuOpenId(null);
  }

  function rowEnter(item: ResolvedContextMenuItem<TData>, inSubmenu: boolean): void {
    if (item.disabled) return;
    if (inSubmenu) {
      setSubmenuActiveId(item.id);
      return;
    }
    setActiveId(item.id);
    if ((item.submenu?.length ?? 0) > 0) openSubmenu(item.id);
    else if (submenuOpenId !== null) closeSubmenu();
  }

  function rowClick(item: ResolvedContextMenuItem<TData>): void {
    if (item.disabled) return;
    if ((item.submenu?.length ?? 0) > 0) {
      openSubmenu(item.id);
      return;
    }
    onActivate(item, menu.context);
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLDivElement>): void {
    // Escape closes the SUBMENU first and the menu second, and it is the surface that claims it
    // while focus is inside (the hook's capture listener skips events from inside the surface).
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (submenuOpenId !== null) closeSubmenu();
      else onClose();
      return;
    }
    if (event.key === "Tab") {
      // Close and let the platform move focus to the next tab stop — never preventDefault here.
      onClose();
      return;
    }
    const scope = submenuItems ?? topItems;
    const current = submenuItems ? submenuIndexOf(submenuActiveId) : topIndexOf(activeId);
    const action = resolveMenuKey(event.key, {
      disabled: scope.map((item) => item.disabled),
      current,
      hasSubmenu: submenuItems === null && (scope[current]?.submenu?.length ?? 0) > 0,
      submenuOpen: submenuItems !== null,
    });
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    if (action.type === "close") {
      onClose();
      return;
    }
    if (action.type === "move") {
      const item = scope[action.index];
      if (!item) return;
      if (submenuItems) {
        setSubmenuActiveId(item.id);
      } else {
        setActiveId(item.id);
        if (submenuOpenId !== null && submenuOpenId !== item.id) closeSubmenu();
      }
      return;
    }
    if (action.type === "open-submenu") {
      openSubmenu(activeId);
      return;
    }
    if (action.type === "close-submenu") {
      closeSubmenu();
      return;
    }
    const item = scope[current];
    if (!item || item.disabled) return;
    if (!submenuItems && (item.submenu?.length ?? 0) > 0) {
      openSubmenu(item.id);
      return;
    }
    onActivate(item, menu.context);
  }

  function renderRowBody(item: ResolvedContextMenuItem<TData>, expandable: boolean) {
    return (
      <>
        <span className="ui-context-menu__icon" aria-hidden="true">
          {item.icon ?? ""}
        </span>
        <span className="ui-context-menu__label">{item.label}</span>
        {item.shortcut ? (
          <span className="ui-context-menu__shortcut">{item.shortcut}</span>
        ) : expandable ? (
          <span className="ui-context-menu__submenu-arrow" aria-hidden="true">
            ▸
          </span>
        ) : null}
      </>
    );
  }

  return (
    <div
      ref={containerRef}
      role="menu"
      aria-label={label ?? DEFAULT_MENU_LABEL}
      aria-activedescendant={activeDomId}
      tabIndex={-1}
      className="ui-context-menu"
      onKeyDown={handleKeyDown}
      // The focus/selection guard is scoped to the ROWS: the scrolling list's scrollbar must stay
      // draggable, and a press on the chrome behaves like any other press.
      onMouseDown={(event) => {
        const target = event.target;
        if (target instanceof Element && target.closest('[role="menuitem"]')) {
          event.preventDefault();
        }
      }}
      onContextMenu={(event) => event.preventDefault()}
    >
      <div className="ui-context-menu__list">
        {menu.resolved.groups.map((group, groupIndex) => (
          <Fragment key={group.id}>
            {groupIndex > 0 ? <div className="ui-context-menu__separator" role="separator" /> : null}
            <div className="ui-context-menu__group" role="none">
              {group.items.map((item, itemIndex) => {
                const topIndex = topIndexByKey.get(`${groupIndex}-${itemIndex}`) ?? 0;
                const expandable = (item.submenu?.length ?? 0) > 0;
                const expanded = expandable && submenuOpenId === item.id;
                const active = activeId === item.id || expanded;
                return (
                  <div
                    className="ui-context-menu__row"
                    role="none"
                    key={`${baseId}-top-${topIndex}`}
                    ref={expanded ? activeRowRef : undefined}
                  >
                  <button
                    type="button"
                    role="menuitem"
                    id={`${baseId}-top-${topIndex}`}
                    className={cx(
                      "ui-context-menu__item",
                      active && "ui-context-menu__item--active",
                      item.tone === "danger" && "ui-context-menu__item--danger",
                    )}
                    aria-disabled={item.disabled || undefined}
                    aria-haspopup={expandable ? "menu" : undefined}
                    aria-expanded={expandable ? expanded : undefined}
                    title={item.disabled ? item.disabledReason : undefined}
                    onClick={() => rowClick(item)}
                    onMouseEnter={() => rowEnter(item, false)}
                  >
                    {renderRowBody(item, expandable)}
                  </button>
                  </div>
                );
              })}
            </div>
          </Fragment>
        ))}
      </div>
      {activeSubmenuItem?.submenu ? (
        <div ref={submenuRef} role="menu" aria-label={SUBMENU_LABEL} className="ui-context-menu__submenu">
          {activeSubmenuItem.submenu.map((subItem, subIndex) => (
            <button
              key={`${baseId}-sub-${subIndex}`}
              type="button"
              role="menuitem"
              id={`${baseId}-sub-${subIndex}`}
              className={cx(
                "ui-context-menu__item",
                submenuActiveId === subItem.id && "ui-context-menu__item--active",
                subItem.tone === "danger" && "ui-context-menu__item--danger",
              )}
              aria-disabled={subItem.disabled || undefined}
              title={subItem.disabled ? subItem.disabledReason : undefined}
              onClick={() => rowClick(subItem)}
              onMouseEnter={() => rowEnter(subItem, true)}
            >
              {renderRowBody(subItem, false)}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export default ContextMenuSurface;
