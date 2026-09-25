import React from "react";
import { Button } from "./ui";

interface MainHeaderProps {
  title: string;
  onOpenSettings: () => void;
  onOpenHelp: () => void;
  /** Opens the embedded documentation window (Rule 6: Rust spawns it). */
  onOpenDocs: () => void;
  onToggleTheme: () => void;
  isDarkMode: boolean;
}

/**
 * Application chrome for the dashboard window.
 *
 * Rule 7: the bar itself is layout only — `app__topbar` / `app__title` from
 * `src/App.css`, which reference design tokens and nothing else — and every
 * control is a Watermelon UI `Button` in its `icon` variant.  No raw styled
 * `<button>` remains in this window.
 */
export const MainHeader: React.FC<MainHeaderProps> = ({
  title,
  onOpenSettings,
  onOpenHelp,
  onOpenDocs,
  onToggleTheme,
  isDarkMode,
}) => {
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
        <Button
          variant="icon"
          onClick={onOpenHelp}
          title="Help & documentation"
          aria-label="Open help"
        >
          📖
        </Button>
        <Button variant="icon" onClick={onOpenSettings} title="Settings" aria-label="Open Settings">
          ⚙️
        </Button>
      </div>
    </header>
  );
};

export default MainHeader;
