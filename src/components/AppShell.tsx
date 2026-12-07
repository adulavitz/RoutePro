import type { ReactNode } from "react";
import { cx } from "./ui";

/**
 * Opt-in shell skeleton — the three-slot row a workspace shell is built from.
 *
 * Shipped **unmounted**: this template's dashboard stays a centred workspace card, so nothing here
 * runs until a fork wires it.  When it does, the shape is one row of three slots:
 *
 *   <div className="app">
 *     <MainHeader … />
 *     <AppShell
 *       rail={<NavRail entries={…} />}
 *       aside={<ContextDrawer open={…} onOpenChange={…} title="Details">…</ContextDrawer>}
 *     >
 *       <div className="workspace">…</div>
 *     </AppShell>
 *     <AppStatusBar mode={…} />
 *   </div>
 *
 * The component owns two things and nothing else: the flex row, and `position: relative` — which is
 * the anchor `ContextDrawer`'s edge grip is absolutely positioned against.  That anchor is the whole
 * reason this exists: a drawer dropped into an unpositioned parent puts its grip on the nearest
 * positioned ancestor, which is how a control ends up pinned to the wrong edge.
 *
 * Rule 7: `app-shell` / `app-shell__main` are layout-only classes from `src/App.css`, composed from
 * tokens.  The slots are `ReactNode`, so a fork may pass its own rail or omit both.
 */

export interface AppShellProps {
  /** Left slot — typically `<NavRail />`.  Omitted, the row starts at the main column. */
  rail?: ReactNode;
  /** The scrolling middle column. */
  children: ReactNode;
  /** Right slot — typically `<ContextDrawer />`, which is an in-flow flex child. */
  aside?: ReactNode;
  className?: string;
}

export function AppShell({ rail, children, aside, className }: AppShellProps) {
  return (
    <div className={cx("app-shell", className)}>
      {rail}
      <main className="app-shell__main">{children}</main>
      {aside}
    </div>
  );
}

export default AppShell;
