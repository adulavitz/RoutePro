import { useEffect, useState, type ReactNode } from "react";
import { APP_INFO } from "../appInfo";
import offshoreVessels from "../assets/offshore-vessels.jpeg";
import {
  composeDiagnosticsText,
  copyDiagnostics,
  emailDiagnostics,
  loadLogInfo,
  openLogDirectory,
  type LogInfo,
} from "../diagnostics";
import { pickDirectory, saveTextFile } from "../fileOps";
import { formatBytes, formatFullEpochSecs, relativeTime } from "../format";
import { isTauriRuntime } from "../ipc";
import {
  describeRuntimeOrigin,
  loadRuntimeOrigin,
  type RuntimeOrigin,
} from "../localHost";
import type { AppSettings, Theme } from "../types";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Switch,
  ToastRegion,
  Toggle,
  ToggleList,
  useToasts,
} from "./ui";

/**
 * Sections mirrored by `TABS` in `src-tauri/src/settings_window.rs` — a deep-link target that is
 * not in this list is normalized to "appearance" on the Rust side before it reaches the UI.
 */
export type SettingsTab = "appearance" | "alerts" | "tray" | "help" | "about";

/** Ordered exactly like the Rust `TABS` constant so the rail never disagrees with validation. */
export const TABS: SettingsTab[] = ["appearance", "alerts", "tray", "help", "about"];

const TAB_LABELS: Record<SettingsTab, string> = {
  appearance: "Appearance",
  alerts: "Alerts",
  tray: "Tray & Startup",
  help: "Help",
  about: "About",
};

interface SettingsModalProps {
  /** Current record — Rust stays the single source of truth. */
  settings: AppSettings;
  /** Resolved theme, so the Appearance pane can highlight the active choice. */
  theme: Theme;
  /**
   * Section to land on.  The parent keys this component on the value (see
   * `src/SettingsWindow.tsx`), so a `settings:nav` deep-link remounts onto the new pane.
   */
  initialTab?: SettingsTab;
  /** Emits a partial patch; the parent merges it and routes it through `apply_settings`. */
  onChange: (patch: Partial<AppSettings>) => void;
  /** Disables the controls while a save is in flight. */
  saving?: boolean;
}

/** Props shared by every pane. */
interface PaneProps {
  settings: AppSettings;
  onChange: (patch: Partial<AppSettings>) => void;
  saving: boolean;
}

/** Heading pair for a pane — the same `CardHeader` the rest of the product uses. */
function PaneHead({ title, subtitle }: { title: string; subtitle: string }) {
  return <CardHeader title={title} subtitle={subtitle} />;
}

function AppearancePane({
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

function AlertsPane({ settings, onChange, saving }: PaneProps) {
  return (
    <>
      <PaneHead
        title="Alerts"
        subtitle="Which events are allowed to produce an audible cue."
      />
      {/* "Switch 12" — one framed stack of compact rows for the whole group. */}
      <ToggleList label="Audible alert cues">
        <Toggle
          title="Audible alerts"
          description="Master switch for every audible cue."
          checked={settings.alerts_enabled}
          disabled={saving}
          onChange={(next) => onChange({ alerts_enabled: next })}
        />
        <Toggle
          title="Provider switch"
          description="Play a cue when the active source changes."
          checked={settings.alert_provider_switch}
          disabled={!settings.alerts_enabled || saving}
          onChange={(next) => onChange({ alert_provider_switch: next })}
        />
        <Toggle
          title="Link loss"
          description="Play a cue when the link-drop threshold is crossed."
          checked={settings.alert_link_loss}
          disabled={!settings.alerts_enabled || saving}
          onChange={(next) => onChange({ alert_link_loss: next })}
        />
        <Toggle
          title="Link restored"
          description="Play a cue when connectivity returns after a link loss."
          checked={settings.alert_link_restore}
          disabled={!settings.alerts_enabled || saving}
          onChange={(next) => onChange({ alert_link_restore: next })}
        />
      </ToggleList>
    </>
  );
}

function TrayPane({ settings, onChange, saving }: PaneProps) {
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

/** The support actions the Help pane offers. */
type SupportAction = "copy" | "mail" | "open" | "export";

/** Acknowledgement title per support action. */
const SUPPORT_TITLES: Record<SupportAction, string> = {
  copy: "Diagnostics copied",
  mail: "Mail client opened",
  open: "Log folder",
  export: "Diagnostics exported",
};

/** Success copy per support action — each names the next step. */
const SUPPORT_DONE: Record<SupportAction, string> = {
  copy: "The full report is on your clipboard — paste it into the support request.",
  mail: "Your mail client opened with the report pre-filled; the log file is one click away.",
  open: "The log folder is open in your file manager.",
  export: "The report was written to the folder you chose.",
};

/**
 * Help — how this template is wired, plus the diagnostic support surface (Rule 8).
 *
 * The support card is the operator-facing half of the logging subsystem: it reports where the
 * persistent log lives, how big it is and when it last changed, and offers the three ways to get
 * it to a human — clipboard, prefilled mail, open the folder.  Every value comes from Rust over
 * `get_log_info`; this pane never inspects the filesystem itself (Rule 1).
 */
function HelpPane() {
  const [info, setInfo] = useState<LogInfo | null>(null);
  const [origin, setOrigin] = useState<RuntimeOrigin | null>(null);
  const [busy, setBusy] = useState<SupportAction | null>(null);
  const { toasts, push, dismiss } = useToasts();
  // Resolved once: without the bridge there is no log to read and no OS action to take.
  const online = isTauriRuntime();

  useEffect(() => {
    let disposed = false;
    void loadLogInfo().then((loaded) => {
      if (!disposed) setInfo(loaded);
    });
    // Rule 9: which origin — and therefore which port — this window is really on.  The
    // value comes from the live webview URL in Rust, so it is evidence rather than a
    // restatement of configuration.
    void loadRuntimeOrigin().then((loaded) => {
      if (!disposed) setOrigin(loaded);
    });
    return () => {
      disposed = true;
    };
  }, []);

  /**
   * Writes the same report the copy and mail actions send to a file the operator picks.
   *
   * This is the Help pane's use of the centralized disk surface (Rule 2): a folder from
   * the *native* picker and a file *name*, with the join performed in Rust — no path
   * string is ever concatenated on this side.  The name carries the newest record's own
   * epoch-second stamp (Rule 3) rather than a clock read here, so the file is named
   * after the record it contains.
   */
  async function exportReport(): Promise<void> {
    const folder = await pickDirectory({ title: "Choose a folder for the diagnostics report" });
    if (!folder.ok) {
      push({
        variant: "danger",
        title: SUPPORT_TITLES.export,
        message: folder.reason ?? "A folder could not be chosen, so nothing was written.",
        durationMs: 0,
      });
      return;
    }
    // A dismissed dialog is not a failure: nothing to write, and nothing to announce.
    if (folder.cancelled || !folder.path) return;

    const loaded = await loadLogInfo();
    setInfo(loaded);
    const text = composeDiagnosticsText(loaded);
    if (text.length === 0) {
      push({
        variant: "warning",
        title: SUPPORT_TITLES.export,
        message: "There is nothing to export yet — no diagnostic record exists.",
        durationMs: 0,
      });
      return;
    }

    const stamp = loaded?.latest_epoch_secs ?? 0;
    const saved = await saveTextFile(
      folder.path,
      `diagnostics-${stamp > 0 ? stamp : "no-record"}.log`,
      text,
    );
    push({
      variant: saved.ok ? "success" : "danger",
      title: SUPPORT_TITLES.export,
      message: saved.ok
        ? `Written to ${saved.path}.`
        : saved.reason ?? "The report could not be written.",
      durationMs: saved.ok ? undefined : 0,
    });
  }

  /** Runs one support action, acknowledges the outcome, then refreshes the metadata. */
  async function run(action: SupportAction): Promise<void> {
    setBusy(action);
    try {
      // Export carries its own acknowledgements (it names the file it wrote).
      if (action === "export") {
        await exportReport();
        return;
      }
      const attempt =
        action === "copy"
          ? await copyDiagnostics()
          : action === "mail"
            ? await emailDiagnostics()
            : await openLogDirectory();
      push({
        variant: attempt.ok ? "success" : "danger",
        title: SUPPORT_TITLES[action],
        message: attempt.ok
          ? SUPPORT_DONE[action]
          : attempt.reason ?? "The action did not complete.",
        // A failure stays on screen until dismissed; a success acknowledges itself.
        durationMs: attempt.ok ? undefined : 0,
      });
      // Copying and mailing both add records, so the size and stamp are refreshed either way.
      setInfo(await loadLogInfo());
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PaneHead title="Help" subtitle="How this template is wired." />
      <p className="ui-hint">
        Settings runs in its own native window, spawned on demand by{" "}
        <code>open_settings_window</code> in <code>src-tauri/src/settings_window.rs</code>. The
        dashboard never hosts a dialog: it only asks Rust for the window, and Rust owns its
        geometry, theme and lifecycle (Rule 1).
      </p>
      <p className="ui-hint">
        Every value here is persisted by Rust to <code>settings.json</code> in the platform
        app-data directory with an i64 epoch-second stamp, and every change is broadcast back to
        the dashboard over the <code>settings:changed</code> event so the two windows can never
        drift apart.
      </p>
      <p className="ui-hint">
        The front end reaches the backend only through <code>safeInvoke</code> /{" "}
        <code>safeListen</code> in <code>src/ipc.ts</code>: with no Tauri bridge the window shows
        the amber offline banner and falls back to defaults instead of crashing.
      </p>
      <p className="ui-hint">
        Every control on these panes is a Watermelon UI component (<code>Switch</code>,{" "}
        <code>Toggle</code>, <code>Button</code>, <code>Badge</code>, <code>Card</code>) fed by
        the design tokens in <code>src/styles/theme.css</code> — that is Rule 7, so a new
        preference inherits the maritime dark theme instead of restating it.
      </p>

      {/* Rule 8 — the support surface: where the record lives, and the three ways to send it.
          `ui-stack` spaces the label / copy / rows / actions inside the card. */}
      <Card className="ui-stack" variant="sunken" padding="md">
        <span className="ui-label">Diagnostics &amp; support</span>
        <p className="ui-hint">
          Every window writes to the same persistent log in the OS application log directory, so a
          fault that has already scrolled off the console is still recoverable from a support
          request.
        </p>
        <div className="ui-stack ui-stack--tight about__rows">
          <DefRow label="Log folder" value={info ? info.dir : "unavailable"} />
          <DefRow
            label="Log files"
            value={info ? `${info.files.length} · ${formatBytes(info.total_bytes)}` : "—"}
          />
          <DefRow
            label="Newest record"
            value={
              info && info.latest_epoch_secs > 0
                ? `${relativeTime(info.latest_epoch_secs)} · ${formatFullEpochSecs(
                    info.latest_epoch_secs,
                  )}`
                : "no record yet"
            }
          />
          {/* Rule 9: the origin this window is genuinely running on, read from the live
              webview URL — so the allocated dev port is visible here rather than only
              in a terminal, and a mismatched or dead port is named in words. */}
          <DefRow label="Runtime origin" value={describeRuntimeOrigin(origin)} />
        </div>
        <div className="ui-cluster ui-cluster--wrap">
          <Button
            variant="primary"
            size="sm"
            disabled={busy !== null || !online}
            onClick={() => void run("mail")}
          >
            Email diagnostics
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={busy !== null}
            onClick={() => void run("copy")}
          >
            Copy diagnostics
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={busy !== null || !online}
            onClick={() => void run("open")}
          >
            Open log folder
          </Button>
          {/* The disk surface in use (Rule 2): a folder from the native picker, a file
              name, and the join performed in Rust. */}
          <Button
            variant="secondary"
            size="sm"
            disabled={busy !== null || !online}
            onClick={() => void run("export")}
          >
            Export report to file…
          </Button>
        </div>
        <p className="ui-hint">
          {online
            ? "The mail is pre-filled with the build identity, the file list and the newest records; copy places the full report on the clipboard, and export writes it into a folder you choose."
            : "The Tauri backend is not connected, so the folder cannot be opened and no mail can be sent — copying still works."}
        </p>
      </Card>

      {/* Transient acknowledgements for the support actions above. */}
      <ToastRegion toasts={toasts} onDismiss={dismiss} />
    </>
  );
}

/** One `ui-defrow` label/value pair — the metadata presentation used by About. */
function DefRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="ui-defrow">
      <span className="ui-defrow__label">{label}</span>
      <span className="ui-defrow__value">{value}</span>
    </div>
  );
}

/**
 * About — application identity on the left, the offshore-vessels visual on the right.
 *
 * The top band is the split layout: ≈25% of the window's height, two equal columns. The left
 * column carries the dynamic `About <name>` heading, a one-line build/storage summary and the
 * version metadata; the right column carries `src/assets/offshore-vessels.jpeg`, imported
 * through Vite so the URL is fingerprinted and emitted **relative** for the packaged asset
 * protocol. Everything below the band is the build & storage detail, so the pane answers both
 * "what is this" and "where does it keep its state".
 *
 * Every identity string comes from `src/appInfo.ts` (build configuration) — this file holds no
 * product name, version or identifier literal, so the pane cannot drift from the shipped build.
 */
function AboutPane({ settings }: { settings: AppSettings }) {
  // Version metadata — straight from configuration/package references.
  const versionRows: Array<[string, ReactNode]> = [
    ["Version", APP_INFO.version],
    ["Package", APP_INFO.packageName],
    ["Bundle ID", APP_INFO.identifier],
  ];

  const detailRows: Array<[string, ReactNode]> = [
    ["Shell", APP_INFO.shell],
    ["Persistence", "Rust-owned settings.json"],
    ["Settings file", "<app data dir>/settings.json"],
    ["Runtime", "Native webview — WebView2 on Windows, WebKit on macOS/Linux"],
    [
      "Last saved",
      settings.updated_epoch_secs > 0
        ? `${relativeTime(settings.updated_epoch_secs)} · ${formatFullEpochSecs(
            settings.updated_epoch_secs,
          )}`
        : "no save yet",
    ],
  ];

  return (
    <>
      {/* Top band: ≈25% of the window height, identity left / visual right. */}
      <div className="about__split">
        <div className="about__detail">
          <CardHeader
            title={`About ${APP_INFO.displayName}`}
            subtitle="Native Tauri build — the webview renders, the Rust backend owns every file and preference."
          />
          <div className="ui-stack ui-stack--tight">
            {versionRows.map(([label, value]) => (
              <DefRow key={label} label={label} value={value} />
            ))}
          </div>
        </div>
        <div className="about__visual">
          <img
            className="about__image"
            src={offshoreVessels}
            alt="Offshore support vessels under way at sea."
            decoding="async"
          />
        </div>
      </div>

      <Card variant="sunken" padding="md">
        <span className="ui-label">Build & storage</span>
        <div className="ui-stack ui-stack--tight about__rows">
          {detailRows.map(([label, value]) => (
            <DefRow key={label} label={label} value={value} />
          ))}
        </div>
      </Card>

      <p className="ui-hint">
        The name, version and bundle identifier above are read at build time from{" "}
        <code>tauri.conf.json</code> and <code>package.json</code> — the same fields the native
        window and the installer use, so this pane cannot drift from the shipped build.
      </p>
    </>
  );
}

/**
 * Content-only Settings surface, hosted inside the independent native window
 * (`src/SettingsWindow.tsx`).  It carries no overlay or self-closing chrome — the window frame
 * provides those.
 */
export function SettingsModal({
  settings,
  theme,
  initialTab = "appearance",
  onChange,
  saving = false,
}: SettingsModalProps) {
  // Local rail state, seeded from the deep-link target.  The parent keys this component on the
  // same value, so a `settings:nav` event remounts it with a fresh initial tab.
  const [tab, setTab] = useState<SettingsTab>(initialTab);

  return (
    <div className="settings-modal">
      <nav className="settings-modal__rail" role="tablist" aria-label="Settings sections">
        {TABS.map((entry) => (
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
      </nav>

      <section
        className="settings-modal__pane"
        role="tabpanel"
        id={`settings-pane-${tab}`}
        aria-labelledby={`settings-tab-${tab}`}
      >
        {tab === "appearance" && (
          <AppearancePane theme={theme} onChange={onChange} saving={saving} />
        )}
        {tab === "alerts" && (
          <AlertsPane settings={settings} onChange={onChange} saving={saving} />
        )}
        {tab === "tray" && <TrayPane settings={settings} onChange={onChange} saving={saving} />}
        {tab === "help" && <HelpPane />}
        {tab === "about" && <AboutPane settings={settings} />}
      </section>
    </div>
  );
}

export default SettingsModal;
