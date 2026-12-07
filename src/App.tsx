import { useEffect, useRef, useState } from "react";
import { AppStatusBar } from "./components/AppStatusBar";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { MainHeader } from "./components/MainHeader";
import type { SettingsTab } from "./components/settings";
import { Badge, Button, Card, Toast, ToastRegion, useToasts } from "./components/ui";
import { openDocsWindow } from "./docsWindow";
import { isTauriRuntime, safeInvoke, safeListen } from "./ipc";
import { DEFAULT_MODE } from "./modes";
import { StatusProvider, statusMessage, useStatusActions } from "./status";
import { applyTheme, loadTheme } from "./theme";
import { DEFAULT_SETTINGS, type AppSettings, type Theme } from "./types";

/** Event Rust broadcasts after a successful save (see src-tauri/src/lib.rs). */
const SETTINGS_EVENT = "settings:changed";

/**
 * Dashboard window body — the Settings *trigger*.
 *
 * Settings lives in its own independent native window (`open_settings_window`), so this
 * component keeps no dialog state: the gear requests the window and the header theme toggle
 * writes straight through `apply_settings`.  A `settings:changed` broadcast keeps this window's
 * state and theme from drifting away from the independent window's saves.
 *
 * Rule 7: the view is composed exclusively from Watermelon UI components — `Card` for the hero
 * panel, `Badge` for the stack chips, `Button` for the primary action and `Toast` /
 * `ToastRegion` for every notice — and `src/App.css` supplies layout classes only.
 */
function Dashboard() {
  const { postIdle } = useStatusActions();
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [theme, setTheme] = useState<Theme>(loadTheme());
  const [error, setError] = useState<string | null>(null);
  // Resolved once: without the Tauri bridge this dashboard loads DEFAULT_SETTINGS and banners
  // it, so it stays usable instead of throwing on every command it issues.
  const [offlinePreview] = useState(() => !isTauriRuntime());
  // Transient acknowledgements (the corner Toast region).
  const { toasts, push, dismiss } = useToasts();
  // Latest settings for callbacks that outlive a render.
  const settingsRef = useRef(settings);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  // Publish the bar's steady state.  `postIdle` merges only while the centre is idle, so a
  // transient step posted by another surface is never overwritten mid-way.
  useEffect(() => {
    postIdle({
      center: offlinePreview
        ? statusMessage("warning", "Offline preview — the Tauri backend is not connected.")
        : statusMessage("ready", "Ready."),
      left: offlinePreview ? [{ id: "offline", label: "No backend", variant: "warning" }] : [],
      right: [{ id: "theme", label: "Theme", value: theme }],
    });
  }, [offlinePreview, postIdle, theme]);

  // Initial load plus the cross-window consistency channel.
  useEffect(() => {
    void safeInvoke<AppSettings>("get_settings", {}, DEFAULT_SETTINGS, (message) =>
      setError(`Settings unavailable: ${message}`),
    ).then((loaded) => {
      setSettings(loaded);
      settingsRef.current = loaded;
      setTheme(loaded.theme);
    });

    let disposed = false;
    let unlisten: (() => void) | undefined;
    void safeListen<AppSettings>(SETTINGS_EVENT, (event) => {
      setSettings(event.payload);
      settingsRef.current = event.payload;
      setTheme(event.payload.theme);
    }).then((off) => {
      if (disposed) off();
      else unlisten = off;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  /**
   * Persists a dashboard-originated change (the header theme toggle).  `apply_settings` takes
   * the whole record and the i64 `updated_epoch_secs` stamp lives in Rust (Rule 3), so the patch
   * is merged onto the latest known settings and the authoritative reply is adopted.
   */
  async function saveSettings(patch: Partial<AppSettings>): Promise<void> {
    const merged: AppSettings = { ...settingsRef.current, ...patch };
    const saved = await safeInvoke<AppSettings>(
      "apply_settings",
      { settings: merged },
      merged,
      (message) => setError(`Settings could not be saved: ${message}`),
    );
    setSettings(saved);
    settingsRef.current = saved;
    setTheme(saved.theme);
    // Confirmed, persisted change gets a transient acknowledgement.  The offline preview has
    // nothing to confirm (nothing was written), so it stays silent there — the amber notice
    // already explains why.
    if (!offlinePreview) {
      push({ variant: "success", title: "Preferences saved", message: `Theme: ${saved.theme}.` });
    }
  }

  /**
   * Opens — or re-focuses — the standalone Settings window.
   *
   * Settings is a genuine independent OS window created by Rust
   * (`src-tauri/src/settings_window.rs`), so the dashboard only requests it; there is no in-DOM
   * dialog left to host, and a second click brings the existing window forward — re-targeted to
   * the requested section — instead of spawning a duplicate.
   */
  function openSettings(tab: SettingsTab = "appearance"): void {
    void safeInvoke("open_settings_window", { tab }, null, (message) =>
      setError(`Settings window unavailable: ${message}`),
    );
  }

  /**
   * Opens the embedded documentation window.
   *
   * Rust creates the window and the site it shows is compiled into this binary, so
   * there is nothing to fetch and no server to wait for — but the request can still
   * fail (a denied capability, a missing bundle in a hand-rolled dev loop), and a
   * button that silently does nothing is worse than one that says why.  A failure is
   * therefore acknowledged in the corner region and **stays** there.
   */
  function openDocs(): void {
    void openDocsWindow("user-help").then((attempt) => {
      if (!attempt.ok) {
        push({
          variant: "danger",
          title: "Documentation",
          message: attempt.reason ?? "The documentation window could not be opened.",
          durationMs: 0,
        });
      }
    });
  }

  return (
    <ErrorBoundary label="Dashboard">
      <div className="app">
        <MainHeader
          title="Tauri Master Template Workspace"
          onOpenSettings={() => openSettings("appearance")}
          onOpenDocs={openDocs}
          onToggleTheme={() => void saveSettings({ theme: theme === "dark" ? "light" : "dark" })}
          isDarkMode={theme === "dark"}
        />

        {(offlinePreview || error) && (
          <div className="ui-notice-stack ui-notice-stack--page">
            {offlinePreview && (
              <Toast variant="warning" title="Offline preview">
                The Tauri backend is not connected, so the Settings window cannot be opened and
                changes are not persisted.
              </Toast>
            )}
            {error && (
              <Toast variant="danger" title="Settings error" onDismiss={() => setError(null)}>
                {error}
              </Toast>
            )}
          </div>
        )}

        <main className="workspace">
          <Card className="hero" padding="lg">
            <span className="hero__mark" aria-hidden="true">
              ⚓
            </span>
            <h2 className="ui-section-title ui-section-title--hero">Engineering Playbook Ready</h2>
            <div className="hero__badges ui-cluster ui-cluster--wrap ui-cluster--center">
              <Badge variant="info">Tauri v2</Badge>
              <Badge variant="info">React 19</Badge>
              <Badge variant="neutral">TypeScript</Badge>
              <Badge variant="success">Watermelon UI</Badge>
            </div>
            <p className="hero__copy">
              Your Tauri v2 master template is initialized with strict guardrails, automated Cline
              agent rules, a guarded IPC bridge, a labelled error boundary, a curated UI component
              set, and a tabbed Settings surface hosted in its own independent native window.
            </p>
            <Button variant="primary" radius="lg" onClick={() => openSettings("appearance")}>
              Open Application Settings
            </Button>
          </Card>
        </main>

        {/* The persistent footer: environment flags, the live status and the active mode. */}
        <AppStatusBar mode={DEFAULT_MODE} />

        {/* Transient acknowledgements only — persistent notices stay inline above. */}
        <ToastRegion toasts={toasts} onDismiss={dismiss} />
      </div>
    </ErrorBoundary>
  );
}

/**
 * Mounts the status provider once, unconditionally, and renders the dashboard inside it.
 *
 * The provider is the only reason this wrapper exists: `useStatusActions` throws rather than
 * degrading into a bar that never updates, so the tree has exactly one owner of that state.
 */
export function App() {
  return (
    <StatusProvider>
      <Dashboard />
    </StatusProvider>
  );
}

export default App;

