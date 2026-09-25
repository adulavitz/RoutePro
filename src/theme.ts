import { DEFAULT_SETTINGS, type Theme } from "./types";

/**
 * Theme plumbing shared by both native windows — the dashboard (`src/App.tsx`) and the
 * standalone Settings window (`src/SettingsWindow.tsx`).
 *
 * The persisted preference in Rust stays the source of truth; this cache only exists so a
 * window paints in the right theme before `get_settings` answers.  Both windows share the same
 * origin, so they also share the cache.
 */

/** localStorage key for the fast first-paint theme cache. */
export const THEME_KEY = "tmt.theme";

/** Reads the cached theme, falling back to the built-in default when storage is blocked. */
export function loadTheme(): Theme {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    if (stored === "light" || stored === "dark") return stored;
  } catch {
    /* storage unavailable — fall back to the dark default */
  }
  return DEFAULT_SETTINGS.theme;
}

/** Applies the theme to this window: CSS variables plus the native color-scheme hint. */
export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.setProperty("color-scheme", theme);
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* storage unavailable — in-memory theme still applies */
  }
}
