import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  AboutPane,
  AlertsPane,
  AppearancePane,
  DEFAULT_TAB,
  SupportPane,
  TAB_GROUPS,
  TAB_LABELS,
  TABS,
  TrayPane,
  VesselPane,
  type SettingsTab,
} from "./components/settings";
import { Badge, Button, Card, Toast } from "./components/ui";
import { formatFullEpochSecs, relativeTime } from "./format";
import { isTauriRuntime, safeInvoke, safeListen } from "./ipc";
import { applyTheme, loadTheme } from "./theme";
import { DEFAULT_SETTINGS, type AppSettings, type Theme } from "./types";
import { VesselProvider } from "./vessel";

/** Event pushed by `open_settings_window` when the dashboard gear is clicked again. */
const NAV_EVENT = "settings:nav";

/** Keeps a deep-linked section honest: unknown input falls back to the default section. */
function toSettingsTab(value: string | null | undefined): SettingsTab {
  return TABS.find((tab) => tab === value) ?? DEFAULT_TAB;
}

/**
 * Standalone page for the native Settings window (`index.html` labelled `settings`).
 *
 * This file is the *surface only*: the rail, the routing between panes and the window chrome.  Each
 * concern lives in its own pane under `components/settings/` (one file per section, reached through
 * a barrel), so a section is a file — never another block in a modal that keeps growing.  That is
 * the structure `.cline/rules/ui-standards.md` §4c prescribes, and it is why `SettingsModal.tsx` no
 * longer exists: a single component cannot be "one concern per file".
 *
 * The window loads the persisted record, writes every change straight back through
 * `apply_settings` (Rust stays the single source of truth) and closes itself through
 * `close_settings_window`.  It mirrors the dashboard's conventions — i64 epoch stamps formatted by
 * `./format.ts`, failures surfaced through a `Toast`, no direct file access (Rule 1).
 *
 * Rule 7: the frame is `Card` surfaces laid out by `src/App.css`, the rail entries are `Button`s in
 * their `current` (navigation) state, the status chip is a `Badge` and the notices are inline
 * `Toast`s — no raw styled control lives here.
 */
export default function SettingsWindow() {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [theme, setTheme] = useState<Theme>(loadTheme());
  const [tab, setTab] = useState<SettingsTab>(DEFAULT_TAB);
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

  /** One pane per section — the whole routing table, in one readable place. */
  function renderPane(): ReactNode {
    switch (tab) {
      case "appearance":
        return (
          <AppearancePane
            theme={theme}
            chartScheme={settings.chart_scheme}
            staleAfterDays={settings.chart_stale_after_days}
            conversionAuto={settings.chart_conversion_auto}
            zoomControls={settings.chart_zoom_controls}
            distanceUnit={settings.units_distance}
            depthUnit={settings.units_depth}
            speedUnit={settings.units_speed}
            roundSoundings={settings.round_soundings}
            onChange={(patch) => void applySettings(patch)}
            saving={saving}
          />
        );
      case "alerts":
        return (
          <AlertsPane settings={settings} onChange={(p) => void applySettings(p)} saving={saving} />
        );
      case "vessel":
        // The provider wraps this route only: the pane is the surface that reads the record, and
        // remounting per visit re-reads it instead of keeping a copy a save elsewhere would stale.
        return (
          <VesselProvider>
            <VesselPane />
          </VesselProvider>
        );
      case "tray":
        return (
          <TrayPane settings={settings} onChange={(p) => void applySettings(p)} saving={saving} />
        );
      case "support":
        return <SupportPane />;
      case "about":
        return <AboutPane settings={settings} />;
    }
  }

  return (
    <div className="settings-window">
      <header className="settings-window__head">
        <div className="settings-window__heading">
          <h1 className="ui-section-title ui-section-title--hero">Settings</h1>
          <p className="ui-section-sub">
            Appearance, alerts, the vessel record and tray behaviour for this workstation.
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

      <Card className="settings-window__body" padding="md">
        <div className="settings-window__split">
          <nav className="settings-window__rail" role="tablist" aria-label="Settings sections">
            {TAB_GROUPS.map((group) => (
              <div className="settings-window__group" key={group.label ?? "leading"}>
                {group.label ? (
                  <span className="settings-window__group-label">{group.label}</span>
                ) : null}
                {group.tabs.map((entry) => (
                  <Button
                    key={entry}
                    role="tab"
                    id={`settings-tab-${entry}`}
                    variant="ghost"
                    align="start"
                    block
                    active={entry === tab}
                    aria-selected={entry === tab}
                    aria-controls={`settings-pane-${entry}`}
                    onClick={() => setTab(entry)}
                  >
                    {TAB_LABELS[entry]}
                  </Button>
                ))}
              </div>
            ))}
          </nav>

          <section
            className="settings-window__pane ui-scroll"
            role="tabpanel"
            id={`settings-pane-${tab}`}
            aria-labelledby={`settings-tab-${tab}`}
          >
            {/* Keyed on the section so a deep-link remounts the pane and re-runs its own load. */}
            <div className="ui-stack" key={tab}>
              {renderPane()}
            </div>
          </section>
        </div>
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

