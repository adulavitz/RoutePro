import React from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
// Order matters, and it is the dependency order of the design system:
//   1. the token sheet — every value downstream consumes
//   2. the curated component set
//   3. the application layout classes
import "./styles/theme.css";
import "./components/ui/ui.css";
import "./App.css";
import App from "./App";
import SettingsWindow from "./SettingsWindow";
import ErrorBoundary from "./components/ErrorBoundary";
import { isTauriRuntime } from "./ipc";
import { logError, logInfo } from "./logging";
import { applyTheme, loadTheme } from "./theme";

/** Id of the fixed diagnostic overlay appended by the handlers below. */
const FAULT_OVERLAY_ID = "runtime-fault-overlay";

/**
 * Reports an uncaught fault **without touching `#root`**.
 *
 * Replacing `document.getElementById("root").innerHTML` unmounted the whole React tree: a
 * recoverable error was converted into a permanently blank window (`body` keeps its dark
 * background, so the operator sees an empty dark-blue screen).  The overlay is appended to
 * `document.body` instead, so the app stays on screen and usable under whatever fault is being
 * diagnosed.  Error text is assigned through `textContent` (never interpolated into
 * `innerHTML`) so a fault message can never become markup.
 *
 * Rule 8: the same fault is written to the persistent log file through the guarded logging bridge,
 * so a fault that no console is watching still reaches a support request.
 */
function reportRuntimeFault(heading: string, detail: string): void {
  console.error(`[fault] ${heading}: ${detail}`);
  logError(`[fault] ${heading}: ${detail}`);
  let overlay = document.getElementById(FAULT_OVERLAY_ID);
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = FAULT_OVERLAY_ID;
    overlay.setAttribute("role", "alert");
    // Documented exception to Rule 7's "no inline styles": this overlay has to
    // render when the fault being reported *is* a failed asset/CSS load, so it
    // cannot depend on the token sheet resolving.  The literals below are the
    // dark-theme token values from src/styles/theme.css (--surface-card,
    // --radius-md, --danger) kept in sync by hand — nothing else in the app
    // declares a raw colour.
    overlay.style.cssText = [
      "position:fixed",
      "right:12px",
      "bottom:12px",
      "z-index:9000",
      "max-width:min(560px, 90vw)",
      "max-height:45vh",
      "overflow:auto",
      "padding:12px 14px",
      "border:1px solid #f87171",
      "border-radius:8px",
      "background:#1e293b",
      "color:#fca5a5",
      "font:12px/1.5 'Segoe UI', monospace",
      "box-shadow:0 8px 24px rgba(2, 8, 23, 0.6)",
    ].join(";");
    document.body.appendChild(overlay);
  }

  overlay.textContent = "";
  const title = document.createElement("strong");
  title.textContent = heading;
  const stack = document.createElement("pre");
  stack.style.cssText = "margin:8px 0 0; white-space:pre-wrap; color:#f87171";
  stack.textContent = detail;
  overlay.append(title, stack);
}

// Global listeners to surface unhandled runtime errors and promise rejections on-screen.
window.addEventListener("error", (event) => {
  reportRuntimeFault(
    "Runtime error",
    event.error?.stack || event.message || "Unknown error",
  );
});

window.addEventListener("unhandledrejection", (event) => {
  const reason: unknown = event.reason;
  reportRuntimeFault(
    "Unhandled promise rejection",
    reason instanceof Error ? reason.stack || reason.message : String(reason),
  );
});

// Announce a bridge-less start once, so a plain-browser preview is explainable from the console
// rather than looking like a broken backend (see ./ipc.ts — every command then uses a fallback).
if (!isTauriRuntime()) {
  console.info(
    "[bridge] Tauri backend not connected — offline preview: settings fall back to safe defaults.",
  );
}

/**
 * One bundle, two native windows.  `src-tauri/src/settings_window.rs` labels the Settings
 * webview `settings` and opens it with the `?view=settings` URL marker; the dashboard keeps the
 * label Tauri assigns in `tauri.conf.json` (`main`) and is opened at the bare URL.  The global
 * stylesheet is imported here so both windows are themed.
 */
const SETTINGS_WINDOW_LABEL = "settings";
const SETTINGS_VIEW_MARKER = "settings";

/** Two independent routing keys, either of which selects the standalone Settings page. */
function isSettingsView(): boolean {
  if (new URLSearchParams(window.location.search).get("view") === SETTINGS_VIEW_MARKER) {
    return true;
  }
  if (window.location.hash.replace(/^#\/?/, "") === SETTINGS_VIEW_MARKER) {
    return true;
  }
  try {
    return getCurrentWindow().label === SETTINGS_WINDOW_LABEL;
  } catch {
    return false;
  }
}

const rootElement = document.getElementById("root");
if (!rootElement) {
  // Literal palette on purpose: this runs precisely when the bundle's own CSS
  // may have failed to load (see the Rule 7 exception above).
  document.body.style.cssText =
    "margin:0;padding:24px;background:#0f172a;color:#e2e8f0;font:13px 'Segoe UI',sans-serif";
  document.body.textContent = 'Error: <div id="root"> was not found in index.html.';
  throw new Error('<div id="root"> not found — the HTML entry is missing its mount point.');
}

/** Resolved once: the label drives both the view and the error-boundary heading. */
const settingsView = isSettingsView();

/**
 * Paint the cached theme before React's first commit.
 *
 * Both windows re-apply the theme from their own effect once the persisted settings arrive (the
 * settings file is the source of truth), but that is a full frame too late: `documentElement`
 * still has no `data-theme`, so a light-mode operator sees the dark palette — including the
 * dark-first body colours in index.html — flash before the sheet flips.  `loadTheme()` reads the
 * same cache `useState(loadTheme())` does, so nothing here can disagree with the later effect.
 */
applyTheme(loadTheme());

// Rule 8: anchor this session in the log file — which window opened, on which URL, and whether
// the native bridge is present.  A support request then never has to guess at the surface or the
// build mode it came from.
logInfo(
  `${settingsView ? "settings" : "dashboard"} window booted — ${window.location.href}${
    isTauriRuntime() ? "" : " (no Tauri bridge: offline preview)"
  }`,
);

try {
  ReactDOM.createRoot(rootElement).render(
    <React.StrictMode>
      <ErrorBoundary label={settingsView ? "Settings" : "Dashboard"}>
        {settingsView ? <SettingsWindow /> : <App />}
      </ErrorBoundary>
    </React.StrictMode>,
  );
} catch (err: unknown) {
  // A synchronous failure here means React itself could not mount; keep it on-screen but do not
  // blank the window (the boundary above covers everything that fails after mount).
  reportRuntimeFault(
    "React mount exception",
    err instanceof Error ? err.stack || err.message : String(err),
  );
}
