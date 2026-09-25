import { useEffect, useRef, useState } from "react";
import SettingsModal, { type SettingsTab } from "./components/SettingsModal";
import { Badge, Button, Card, Toast } from "./components/ui";
import { formatFullEpochSecs, relativeTime } from "./format";
import { isTauriRuntime, safeInvoke, safeListen } from "./ipc";
import { applyTheme, loadTheme } from "./theme";
import { DEFAULT_SETTINGS, type AppSettings, type Theme } from "./types";

/** Sections mirrored from `SettingsModal.tsx`, used to validate a deep-link target. */
const TABS: SettingsTab[] = ["appearance", "alerts", "tray", "help", "about"];
/** Event pushed by `open_settings_window` when the dashboard gear is clicked again. */
const NAV_EVENT = "settings:nav";

/** Keeps a deep-linked section honest: unknown input falls back to Appearance. */
function toSettingsTab(value: string | null | undefined): SettingsTab {
  return TABS.find((tab) => tab === value) ?? "appearance";
}

/**
 * Standalone page for the native Settings window (`index.html` labelled `settings`).
 *
 * The dashboard lives in its own window, so this page owns the whole settings slice: it loads
 * the persisted record, writes every change straight back through `apply_settings` (Rust stays
 * the single source of truth) and closes its own window through `close_settings_window`.  It
 * mirrors the dashboard's conventions — i64 epoch stamps formatted by ./format.ts, failures
 * surfaced through a `Toast`, no direct file access (Rule 1).
 *
 * Rule 7: the window frame is `Card` surfaces laid out by `src/App.css`, the status chip is a
 * `Badge`, the close/Done actions are `Button`s and the notices are inline `Toast`s — no raw
 * styled controls remain in this window.
 */
export default function SettingsWindow() {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [theme, setTheme] = useState<Theme>(loadTheme());
  const [tab, setTab] = useState<SettingsTab>("appearance");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Resolved once at mount: without the Tauri bridge (plain-browser preview) this window loads
  // DEFAULT_SETTINGS and banners it, so it stays usable instead of throwing on every command.
  const [offlinePreview] = useState(() => !isTauriRuntime());
  // Latest settings for callbacks that outlive a render.
  const settingsRef = useRef(settings);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  // Initial load: persisted preferences plus the deep-linked section.
  useEffect(() => {
    // Diagnostic marker for the native-window smoke test (memory-bank/progress.md).
    console.info("[settings-window] mounted", window.location.href);
    void safeInvoke<AppSettings>("get_settings", {}, DEFAULT_SETTINGS, (message) =>
      setError(`Settings unavailable: ${message}`),
    ).then((loaded) => {
      setSettings(loaded);
      settingsRef.current = loaded;
      setTheme(loaded.theme);
    });

    // A missing bridge answers `null` (offline preview), leaving the default section in place
    // exactly like an unanswerable deep-link does.
    void safeInvoke<string | null>("get_settings_nav_target", {}, null).then((target) =>
      setTab(toSettingsTab(target)),
    );
  }, []);

  // A second click on the dashboard gear re-focuses this window and re-targets a section.
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void safeListen<string>(
      NAV_EVENT,
      (event) => setTab(toSettingsTab(event.payload)),
      (message) => console.debug("Settings navigation unavailable:", message),
    ).then((off) => {
      if (disposed) off();
      else unlisten = off;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  /**
   * Persists a change. `apply_settings` takes the whole AppSettings record (the i64
   * `updated_epoch_secs` stamp lives in Rust — Rule 3), so the patch is merged onto the latest
   * known settings and the authoritative reply is folded back into state.
   */
  async function applySettings(patch: Partial<AppSettings>): Promise<void> {
    const merged: AppSettings = { ...settingsRef.current, ...patch };
    setSaving(true);
    try {
      // Offline preview echoes the merged record (nothing is persisted — settings.json is owned
      // by Rust, Rule 1); a genuine backend failure raises the banner.
      const saved = await safeInvoke<AppSettings>(
        "apply_settings",
        { settings: merged },
        merged,
        (message) => setError(`Settings could not be saved: ${message}`),
      );
      setSettings(saved);
      settingsRef.current = saved;
      setTheme(saved.theme);
      setError(null);
    } finally {
      setSaving(false);
    }
  }

  /** Closes this window (`close_settings_window`); it is recreated on the next gear click. */
  async function closeWindow(): Promise<void> {
    await safeInvoke<null>("close_settings_window", {}, null, (message) =>
      setError(`Could not close the Settings window: ${message}`),
    );
  }

  return (
    <div className="settings-window">
      <header className="settings-window__head">
        <div className="settings-window__heading">
          <h1 className="ui-section-title ui-section-title--hero">Settings</h1>
          <p className="ui-section-sub">
            Appearance, alerts and tray behaviour for this workstation.
          </p>
        </div>
        {/* One glance at the persistence state, instead of trailing "saving…" text. */}
        <Badge
          variant={saving ? "warning" : settings.updated_epoch_secs > 0 ? "success" : "neutral"}
          pill
        >
          {saving ? "Saving…" : settings.updated_epoch_secs > 0 ? "Saved" : "Defaults"}
        </Badge>
        <Button
          variant="icon"
          onClick={() => void closeWindow()}
          title="Close the Settings window"
          aria-label="Close the Settings window"
        >
          ✕
        </Button>
      </header>

      {(offlinePreview || error) && (
        <div className="ui-notice-stack">
          {offlinePreview && (
            <Toast variant="warning" title="Offline preview">
              The Tauri backend is not connected, so changes are not persisted.
            </Toast>
          )}
          {error && (
            <Toast variant="danger" title="Settings error" onDismiss={() => setError(null)}>
              {error}
            </Toast>
          )}
        </div>
      )}

      <Card className="settings-window__body ui-scroll" padding="md">
        {/* Keyed on the deep-linked section so a nav event remounts onto that pane. */}
        <SettingsModal
          key={tab}
          settings={settings}
          theme={theme}
          initialTab={tab}
          saving={saving}
          onChange={(patch) => void applySettings(patch)}
        />
      </Card>

      <Card className="settings-window__foot ui-cluster ui-cluster--wrap" padding="sm">
        <span className="ui-fill ui-hint">
          {settings.updated_epoch_secs > 0
            ? `Saved ${relativeTime(settings.updated_epoch_secs)} · ${formatFullEpochSecs(
                settings.updated_epoch_secs,
              )}`
            : "No settings saved yet — defaults in effect."}
        </span>
        <Button variant="primary" onClick={() => void closeWindow()} disabled={saving}>
          Done
        </Button>
      </Card>
    </div>
  );
}
