import type { ReactNode } from "react";
import { Button } from "./ui";

interface MainHeaderProps {
  title: string;
  onOpenSettings: () => void;
  /** Opens the embedded documentation window (Rule 6: Rust spawns it). */
  onOpenDocs: () => void;
  onToggleTheme: () => void;
  isDarkMode: boolean;
  /**
   * Extra controls rendered at the **end** of the control cluster — a slot, not a prop per feature.
   *
   * The three buttons below are the template's own chrome; anything a fork adds (a search field, a
   * notifications surface, a device-access control) arrives through this one slot, so the header
   * keeps the layout and the shell keeps the state.  Nothing here has to know what is in it.
   */
  actions?: ReactNode;
}

/**
 * Application chrome for the dashboard window.
 *
 * Rule 7: the bar itself is layout only — `app__topbar` / `app__title` from
 * `src/App.css`, which reference design tokens and nothing else — and every control is a
 * Watermelon UI `Button` in its `icon` variant.  No raw styled `<button>` remains in this window.
 *
 * Support and diagnostics are **not** a header action: they are a section of the Settings window
 * (rail → Support), so the gear is the one door to them.  A second glyph that only re-opened the
 * same window on a different tab was duplicated chrome, and it pushed the bar toward an icon per
 * shell surface.
 *
 * The `actions` slot exists so a fork's extra controls do not turn into extra props here: a header
 * that grows one prop per feature is a header every consumer has to be edited for.
 */
export function MainHeader({
  title,
  onOpenSettings,
  onOpenDocs,
  onToggleTheme,
  isDarkMode,
  actions,
}: MainHeaderProps) {
  const themeLabel = isDarkMode ? "Switch to light theme" : "Switch to dark theme";

  return (
    <header className="app__topbar">
      <h1 className="app__title">
        <span className="app__title-mark" aria-hidden="true">
          ⚓
        </span>
        {title}
      </h1>
      <div className="ui-cluster">
        <Button
          variant="icon"
          onClick={onOpenDocs}
          title="Documentation"
          aria-label="Open the documentation"
        >
          📚
        </Button>
        <Button
          variant="icon"
          onClick={onToggleTheme}
          title={themeLabel}
          aria-label={themeLabel}
        >
          {isDarkMode ? "☀️" : "🌙"}
        </Button>
        <Button variant="icon" onClick={onOpenSettings} title="Settings" aria-label="Open Settings">
          ⚙️
        </Button>
        {actions}
      </div>
    </header>
  );
}

export default MainHeader;

