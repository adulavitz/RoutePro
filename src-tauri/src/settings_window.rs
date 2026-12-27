// src-tauri/src/settings_window.rs
// Native Settings window: a genuine, independent OS-level webview window.
//
// Settings is not an in-DOM overlay.  The dashboard gear asks this module to spawn a real
// window (own taskbar entry, freely movable past the main window's edges, closable without
// touching the dashboard).  Window creation, geometry, theming and lifecycle stay in Rust
// (Rule 1); the front end only triggers them over IPC.
//
// `src/main.tsx` routes the single bundle with two independent keys: the webview label
// (`settings`, set here) and the `?view=settings` marker appended to the URL by this module.

use std::sync::Mutex;

#[cfg(debug_assertions)]
use tauri::WindowEvent;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};

use crate::settings::AppSettings;
use crate::AppState;

/// Label of the independent Settings window — the first `src/main.tsx` routing key.
pub const SETTINGS_WINDOW: &str = "settings";
/// URL given to the Settings webview: the shared `index.html` plus the `?view=settings`
/// marker that `src/main.tsx` reads as its second routing key.
///
/// Asset-safe by construction, so the marker can never produce a blank window: `WebviewUrl::App`
/// is resolved with `Url::join`, which keeps the marker as a query string, and the asset
/// protocol handlers ignore queries entirely — the dev proxy resolves it to
/// `http://localhost:1420/index.html?view=settings` while the packaged handler reads the URI
/// path only.  The very same `index.html` is served either way.
const SETTINGS_VIEW_URL: &str = "index.html?view=settings";
/// Event pushed to an already-open Settings window when the gear is clicked again.
const NAV_EVENT: &str = "settings:nav";
/// Native title-bar text for the floating window.
const WINDOW_TITLE: &str = "Settings — Tauri Master Template";
/// Default geometry: a compact utility window that fits the tab rail plus the panes.
const WINDOW_WIDTH: f64 = 800.0;
const WINDOW_HEIGHT: f64 = 600.0;
/// Below this the tab rail and the panes start to fight over the width.
const WINDOW_MIN_WIDTH: f64 = 660.0;
const WINDOW_MIN_HEIGHT: f64 = 460.0;
/// Section the window opens on when the caller does not ask for one.
const DEFAULT_TAB: &str = "appearance";
/// Sections mirrored by `SettingsTab` in `src/components/settings/tabs.ts`.
///
/// The `help` section is now `support` (the pane is the operator-facing logging surface).  A
/// stale `help` deep-link is not an error: `normalized_tab` falls back to the default section,
/// which is exactly the honest behaviour for a target this build no longer has.
const TABS: [&str; 7] = [
    "appearance",
    "alerts",
    "vessel",
    "tools",
    "tray",
    "support",
    "about",
];

/// Section requested by the most recent `open_settings_window` call.
///
/// A freshly created webview cannot receive an emitted event: the event fires while the page is
/// still loading, so its listener does not exist yet and the deep-link would be lost.  The
/// target is therefore parked here and the new window pulls it once on mount
/// (`get_settings_nav_target`), while an already-open window is pushed the same target through
/// `NAV_EVENT`.
static PENDING_TAB: Mutex<Option<String>> = Mutex::new(None);

/// Keeps a deep-link honest: unknown input falls back to the default section, so a bad caller
/// can never point the window at a tab that does not exist.
fn normalized_tab(requested: Option<&str>) -> &'static str {
    match requested {
        Some(tab) => TABS
            .iter()
            .copied()
            .find(|known| *known == tab)
            .unwrap_or(DEFAULT_TAB),
        None => DEFAULT_TAB,
    }
}

/// Persisted theme, so the new window's native chrome (title bar, frame) matches the in-app
/// theme from the first paint instead of flashing the OS default.
fn native_theme(settings: &AppSettings) -> tauri::Theme {
    if settings.theme == "light" {
        tauri::Theme::Light
    } else {
        tauri::Theme::Dark
    }
}

/// Opens — or re-focuses — the independent Settings window.
///
/// Idempotent: a second click on the dashboard gear brings the existing window forward and
/// re-targets the requested section rather than spawning a duplicate.
///
/// This command is `async` on purpose.  A synchronous command runs its body on the main thread
/// *inside the triggering webview's IPC callback*, so creating a second WebView2 controller
/// there starts a nested UI-thread operation while the window message pump is busy — the class
/// of Windows failure that yields a blank/white webview and a frozen frame.  Off the main
/// thread, the builder marshals window creation into the event loop the normal way instead.
#[tauri::command]
pub async fn open_settings_window(
    app: AppHandle,
    state: State<'_, AppState>,
    tab: Option<String>,
) -> Result<(), String> {
    let target = normalized_tab(tab.as_deref());
    #[cfg(debug_assertions)]
    eprintln!("[settings] open_settings_window -> target={target}");
    if let Ok(mut pending) = PENDING_TAB.lock() {
        *pending = Some(target.to_string());
    }

    if let Some(existing) = app.get_webview_window(SETTINGS_WINDOW) {
        #[cfg(debug_assertions)]
        eprintln!("[settings] re-focusing existing window");
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        // Already loaded, so it can react to the section change immediately.
        let _ = app.emit_to(SETTINGS_WINDOW, NAV_EVENT, target);
        return Ok(());
    }

    let theme = {
        let settings = state.settings.lock().map_err(|e| e.to_string())?;
        native_theme(&settings)
    };

    // The label routes the bundle to the Settings page; the URL marker is the second,
    // independent signal (see SETTINGS_VIEW_URL) so the entry point cannot silently regress
    // into a blank window if the label ever changes.
    // The `window` binding is only consumed by the `#[cfg(debug_assertions)]` event tracer and
    // label trace below, so release builds would warn about an unused variable without this.
    #[cfg_attr(not(debug_assertions), allow(unused_variables))]
    let window = WebviewWindowBuilder::new(
        &app,
        SETTINGS_WINDOW,
        WebviewUrl::App(SETTINGS_VIEW_URL.into()),
    )
    .title(WINDOW_TITLE)
    .inner_size(WINDOW_WIDTH, WINDOW_HEIGHT)
    .min_inner_size(WINDOW_MIN_WIDTH, WINDOW_MIN_HEIGHT)
    .resizable(true)
    .maximizable(true)
    .minimizable(true)
    .closable(true)
    .decorations(true)
    .shadow(true)
    // Deliberately no parent: this is a first-class desktop window that floats on its own, can
    // be dragged beyond the main window's bounds and keeps its own taskbar entry, instead of a
    // child dialog locked above the dashboard.
    .skip_taskbar(false)
    .always_on_top(false)
    .theme(Some(theme))
    .center()
    .focused(true)
    .build()
    .map_err(|e| format!("could not open the Settings window: {e}"))?;

    // Lifecycle hardening: the OS close button must always close this window (unlike the main
    // window, which may later gain a close-to-tray rule).  This handler only traces the event
    // for the dev smoke test — it never calls `api.prevent_close()`.
    #[cfg(debug_assertions)]
    window.on_window_event(|event| match event {
        WindowEvent::CloseRequested { .. } => {
            eprintln!("[settings] close requested (not prevented)")
        }
        WindowEvent::Destroyed => eprintln!("[settings] window destroyed"),
        _ => {}
    });

    #[cfg(debug_assertions)]
    eprintln!("[settings] window built: label={}", window.label());

    Ok(())
}

/// Section requested by the most recent `open_settings_window` call (see `PENDING_TAB`).
/// Async for the same main-thread reason as `open_settings_window`: it is consumed by the
/// settings page on mount and must never run inside a webview IPC callback in the UI thread.
#[tauri::command]
pub async fn get_settings_nav_target() -> Result<Option<String>, String> {
    Ok(PENDING_TAB
        .lock()
        .map_err(|e| e.to_string())?
        .clone())
}

/// Closes the Settings window from its own front end (Done button / header ✕).
///
/// Async so `window.close()` is dispatched to the event loop instead of destroying the very
/// webview whose IPC callback is on the stack (a Windows WebView2 re-entrancy hazard that
/// manifests as a hung/crashed close).  Idempotent: closing an already-closed window (e.g. the
/// OS ✕ was used first) is a no-op.
#[tauri::command]
pub async fn close_settings_window(app: AppHandle) -> Result<(), String> {
    match app.get_webview_window(SETTINGS_WINDOW) {
        Some(window) => {
            #[cfg(debug_assertions)]
            eprintln!("[settings] close_settings_window: closing window");
            window.close().map_err(|e| e.to_string())
        }
        None => Ok(()),
    }
}
