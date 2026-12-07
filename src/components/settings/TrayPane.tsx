/**
 * Tray & Startup — how the window behaves at launch and when it is closed.
 *
 * The preferences persist immediately; this template does not ship the tray module yet, which
 * the pane says plainly rather than implying a switch that does nothing.
 */

import { Toggle, ToggleList } from "../ui";
import { PaneHead, type PaneProps } from "./parts";

export function TrayPane({ settings, onChange, saving }: PaneProps) {
  return (
    <>
      <PaneHead
        title="Tray & Startup"
        subtitle="How the window behaves at launch and when it is closed."
      />
      {/* "Switch 12" — the same framed stack, so every settings group reads alike. */}
      <ToggleList label="Tray and startup behaviour">
        <Toggle
          title="Show tray icon"
          description="Add a system-tray icon with Show / Hide / Quit entries."
          checked={settings.tray_enabled}
          disabled={saving}
          onChange={(next) => onChange({ tray_enabled: next })}
        />
        <Toggle
          title="Close to tray"
          description="Closing the dashboard hides it to the tray instead of exiting."
          checked={settings.close_to_tray}
          disabled={!settings.tray_enabled || saving}
          onChange={(next) => onChange({ close_to_tray: next })}
        />
        <Toggle
          title="Start hidden"
          description="Launch with the window hidden — the tray icon is the only entry point."
          checked={settings.start_minimized}
          disabled={!settings.tray_enabled || saving}
          onChange={(next) => onChange({ start_minimized: next })}
        />
        <Toggle
          title="Launch at login"
          description="Register the app with the OS so it starts automatically."
          checked={settings.launch_on_startup}
          disabled={saving}
          onChange={(next) => onChange({ launch_on_startup: next })}
        />
      </ToggleList>
      <p className="ui-hint">
        These preferences persist immediately, but this template does not ship the tray module
        yet — the icon and the OS login entry take effect once it lands. “Start hidden” is kept
        consistent by the backend: it is cleared whenever the tray icon is disabled.
      </p>
    </>
  );
}
