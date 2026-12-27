import { useState, type ReactNode } from "react";
import { Button, cx } from "./ui";

/**
 * Opt-in collapsible sidebar skeleton — the global navigation rail.
 *
 * Shipped **unmounted**: the dashboard has no rail until a fork adds one, and adding it is
 * `<AppShell rail={<NavRail entries={…} />}>`.  Nothing here reads a file, a database or a command.
 *
 * Shape, ported from the reference shell and stripped of its domain:
 *
 *  • **A fixed 56 px column.**  Every entry carries a native `title`, which is the collapsed-state
 *    tooltip — no bespoke tooltip component, and the platform's own affordance is the one a keyboard
 *    and a screen reader already understand.  A disabled entry keeps `aria-disabled` (never the
 *    native `disabled` attribute) so that tooltip still surfaces on hover and focus — Rule 7's
 *    tooltip-safe disabled shape; the `Button` sheet dims it and excludes it from every hover state.
 *  • **Expansion is an overlay, not a push.**  The open surface leaves the flow
 *    (`.nav-rail__inner--open` is absolutely positioned), so opening the rail never reflows the
 *    canvas behind it, and the same single set of buttons renders in both states — the label hides,
 *    the button does not move.
 *  • **`aria-current="page"` marks the current location**, carried by `Button`'s `current` prop, not
 *    `active`: a navigation destination is a location, not a toggle.
 *  • **Selecting an entry always collapses again** — the destination matters, not the menu.
 *
 * **No icon dependency (Rule 12).**  `icon` is an optional `ReactNode` the caller supplies, so a
 * glyph can be an emoji, an inline SVG or nothing at all.  An entry with no icon falls back to the
 * label's first character, which keeps the collapsed rail legible without shipping an icon set.
 */

/** One rail destination. */
export interface NavRailEntry {
  /** Stable key. */
  id: string;
  /** Shown beside the icon when expanded, and as the tooltip and accessible name always. */
  label: string;
  /** Optional leading glyph.  Without one, the label's first character stands in. */
  icon?: ReactNode;
  /** The active location; renders `aria-current="page"`. */
  current?: boolean;
  disabled?: boolean;
  /** Absent on an entry whose destination is already on screen. */
  onSelect?: () => void;
}

export interface NavRailProps {
  /** Accessible name for the `<nav>` landmark. */
  label?: string;
  /** The primary destinations, drawn first. */
  entries: ReadonlyArray<NavRailEntry>;
  /** A second group below a hairline — global entry points, not destinations. */
  secondary?: ReadonlyArray<NavRailEntry>;
  /** Bottom-anchored slot (a settings entry, a profile menu). */
  footer?: ReactNode;
  /** Opens expanded.  Collapsed by default: the icons are the rail's resting state. */
  defaultExpanded?: boolean;
}

export function NavRail({
  label = "Primary",
  entries,
  secondary,
  footer,
  defaultExpanded = false,
}: NavRailProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  /** Every selection collapses the rail; a disabled entry cannot be chosen. */
  function choose(entry: NavRailEntry): void {
    if (entry.disabled) return;
    setExpanded(false);
    entry.onSelect?.();
  }

  /**
   * A render METHOD, not a nested component: a component declared in a render body is a new type on
   * every render, so React would remount each button and drop its focus mid-interaction.
   */
  function renderEntry(entry: NavRailEntry): ReactNode {
    const glyph = entry.icon ?? (
      <span aria-hidden="true">{entry.label.charAt(0).toUpperCase()}</span>
    );
    return (
      <Button
        key={entry.id}
        variant={expanded ? "ghost" : "icon"}
        align={expanded ? "start" : "center"}
        block={expanded}
        current={entry.current}
        aria-disabled={entry.disabled || undefined}
        title={entry.label}
        aria-label={entry.label}
        icon={expanded ? glyph : undefined}
        onClick={() => choose(entry)}
      >
        {expanded ? <span className="nav-rail__label">{entry.label}</span> : glyph}
      </Button>
    );
  }

  return (
    <nav className="nav-rail" aria-label={label}>
      <div className={cx("nav-rail__inner", expanded && "nav-rail__inner--open")}>
        <Button
          variant="icon"
          className="nav-rail__toggle"
          aria-label={expanded ? "Collapse navigation" : "Expand navigation"}
          aria-expanded={expanded}
          title={expanded ? "Collapse navigation" : "Expand navigation"}
          onClick={() => setExpanded((open) => !open)}
        >
          <span aria-hidden="true">{expanded ? "«" : "»"}</span>
        </Button>

        <div className="nav-rail__group">{entries.map(renderEntry)}</div>

        {secondary && secondary.length > 0 ? (
          <>
            <div className="nav-rail__divider" aria-hidden="true" />
            <div className="nav-rail__group">{secondary.map(renderEntry)}</div>
          </>
        ) : null}

        {footer ? <div className="nav-rail__foot">{footer}</div> : null}
      </div>
    </nav>
  );
}

export default NavRail;
