/**
 * ContextMenu keyboard model — pure, so the navigation contract is unit-tested (Rule 12).
 *
 * `resolveMenuKey` turns one key press into an action the surface applies; disabled rows are
 * skipped and navigation wraps.  `ArrowRight` / `ArrowLeft` are reserved for the one submenu level
 * the surface renders.
 */
export type MenuKeyAction =
  | { readonly type: "move"; readonly index: number }
  | { readonly type: "activate" }
  | { readonly type: "close" }
  | { readonly type: "open-submenu" }
  | { readonly type: "close-submenu" };

export interface MenuKeyState {
  /** Disabled flag per item, in keyboard order. */
  readonly disabled: ReadonlyArray<boolean>;
  /** Active index; -1 when no row is active yet. */
  readonly current: number;
  /** Whether the active row carries a submenu. */
  readonly hasSubmenu: boolean;
  /** Whether a submenu is currently open. */
  readonly submenuOpen: boolean;
}

export function firstEnabledIndex(disabled: ReadonlyArray<boolean>): number {
  return disabled.findIndex((flag) => !flag);
}

export function lastEnabledIndex(disabled: ReadonlyArray<boolean>): number {
  for (let index = disabled.length - 1; index >= 0; index -= 1) {
    if (!disabled[index]) return index;
  }
  return -1;
}

function stepEnabled(disabled: ReadonlyArray<boolean>, current: number, delta: number): number {
  const count = disabled.length;
  if (count === 0) return -1;
  let index = current;
  if (index < 0 || index >= count) index = delta > 0 ? -1 : count;
  for (let moved = 0; moved < count; moved += 1) {
    index = (index + delta + count) % count;
    if (!disabled[index]) return index;
  }
  return -1;
}

export function resolveMenuKey(key: string, state: MenuKeyState): MenuKeyAction | null {
  const count = state.disabled.length;
  if (key === "Escape") return { type: "close" };
  if (count === 0) return key === "Tab" ? { type: "close" } : null;
  const currentEnabled =
    state.current >= 0 && state.current < count && !state.disabled[state.current];

  switch (key) {
    case "ArrowDown": {
      const index = stepEnabled(state.disabled, state.current, 1);
      return index < 0 ? null : { type: "move", index };
    }
    case "ArrowUp": {
      const index = stepEnabled(state.disabled, state.current, -1);
      return index < 0 ? null : { type: "move", index };
    }
    case "Home": {
      const index = firstEnabledIndex(state.disabled);
      return index < 0 ? null : { type: "move", index };
    }
    case "End": {
      const index = lastEnabledIndex(state.disabled);
      return index < 0 ? null : { type: "move", index };
    }
    case "Enter":
    case " ":
      return currentEnabled ? { type: "activate" } : null;
    case "ArrowRight":
      return currentEnabled && state.hasSubmenu ? { type: "open-submenu" } : null;
    case "ArrowLeft":
      return state.submenuOpen ? { type: "close-submenu" } : null;
    case "Tab":
      return { type: "close" };
    default:
      return null;
  }
}