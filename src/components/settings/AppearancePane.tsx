/**
 * Appearance — the theme choice.
 *
 * The "Switch 10" standalone control, with the active mode spelled out beside it because the
 * preference also drives both windows' native chrome.  One of the panes under
 * `src/components/settings/`, reached through the section barrel.
 */

import type { Theme } from "../../types";
import { Badge, Switch } from "../ui";
import { PaneHead, type PaneProps } from "./parts";

export function AppearancePane({
  theme,
  onChange,
  saving,
}: {
  theme: Theme;
  onChange: PaneProps["onChange"];
  saving: boolean;
}) {
  return (
    <>
      <PaneHead
        title="Appearance"
        subtitle="Applies to both windows and to the native window chrome."
      />
      <div className="ui-field">
        <span className="ui-label">Theme</span>
        <div className="ui-cluster">
          {/*
            "Switch 10" — the standalone sleek switch.  On = light theme; the
            glyph inside the thumb crossfades sun/moon with the state and the
            badge spells the active mode out in words, so the control never has
            to be decoded from position alone.  Both write straight through
            `onChange` → `apply_settings` (Rust stays the source of truth).
          */}
          <Switch
            checked={theme === "light"}
            onChange={(next) => onChange({ theme: next ? "light" : "dark" })}
            disabled={saving}
            ariaLabel="Light theme"
            onIcon="☀"
            offIcon="☾"
          />
          <Badge variant="info" pill>
            {theme === "light" ? "Light" : "Dark"}
          </Badge>
        </div>
        <p className="ui-hint">
          The preference is persisted in Rust, so a restart comes back in the chosen theme, and the
          native title bar follows it in both windows.
        </p>
      </div>
    </>
  );
}
