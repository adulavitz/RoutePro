// src-tauri/src/docs_window.rs
// The embedded documentation window — a static Docusaurus site compiled into the
// binary, opened in its own independent native window.
//
// No server is involved, and that is the point: `npm run build` copies
// `docs-site/build/**` into `public/docs`, Vite copies `public/docs` into
// `dist/docs`, and Tauri embeds `dist/` into the executable.  The window is then
// loaded through Tauri's own asset handler, which works with the network cable
// unplugged (Rule 6: no external browser, no auxiliary server, no port).
//
// Why the URL keeps its trailing slash (`docs/`, not `docs/index.html`):
// `AppManager::get_asset` strips a trailing `/` and resolves the request as
// `path` → `path.html` → `path/index.html`, so `docs/` serves `docs/index.html`
// **while the browser's pathname stays `/docs/`** — the exact route Docusaurus's
// client router expects.  Loading `docs/index.html` directly would change the
// pathname and render the site's own 404 page.  See
// `docs-site/docs/technical/guides/embedding-documentation.md`.

use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder};

use crate::settings::AppSettings;
use crate::window_theme;
use crate::AppState;

/// Label of the documentation window.  Listed in `capabilities/default.json`, and
/// never declared in `app.windows` (Rule 6: runtime spawning only).
pub const DOCS_WINDOW: &str = "docs";
/// Site root inside the asset tree, with the trailing slash the resolver needs.
const DOCS_ROOT: &str = "docs/";
/// Default geometry: wide enough for a sidebar plus a readable measure.
const WINDOW_WIDTH: f64 = 1040.0;
const WINDOW_HEIGHT: f64 = 760.0;
const WINDOW_MIN_WIDTH: f64 = 720.0;
const WINDOW_MIN_HEIGHT: f64 = 520.0;

/// The two documentation paths this site ships, mirroring the `routeBasePath`
/// trees in `docs-site/sidebars.ts`.  A caller-supplied topic is validated against
/// this list, so a bad value can never point the window at a route that does not
/// exist.
const TOPICS: [&str; 2] = ["user-help", "technical"];

/// Keeps a deep link honest: an unknown topic resolves to the site root.
fn normalized_topic(requested: Option<&str>) -> Option<&'static str> {
    requested.and_then(|topic| TOPICS.iter().copied().find(|known| *known == topic))
}

/// Relative application URL for a topic, or the site root.
fn docs_route(topic: Option<&str>) -> String {
    match topic {
        Some(topic) => format!("{DOCS_ROOT}{topic}/"),
        None => DOCS_ROOT.to_string(),
    }
}

/// Documentation title, derived from configuration rather than typed in by hand
/// (`productName` in `tauri.conf.json`, falling back to the package name).
fn window_title(app: &AppHandle) -> String {
    let product = app
        .config()
        .product_name
        .clone()
        .unwrap_or_else(|| app.package_info().name.clone());
    format!("Documentation — {product}")
}

/// Persisted theme, so the new window's native chrome matches the app from the
/// first paint instead of flashing the OS default.
fn native_theme(settings: &AppSettings) -> tauri::Theme {
    window_theme(settings)
}

/// Opens — or re-focuses — the embedded documentation window.
///
/// Async for the same reason as every window-lifecycle command in this template: a
/// synchronous command body runs on the Win32 UI thread inside the calling
/// webview's WebView2 IPC callback, where creating a second webview controller
/// presents as a white, never-painted window with frozen frame chrome.
///
/// There is no "pull the requested route on mount" handshake here, unlike the
/// Settings window (`PENDING_TAB`): the page in this window is the Docusaurus bundle
/// itself, which makes no IPC calls, so it cannot ask for anything.  A new window is
/// therefore *built* with its route, and an already-open one is **navigated** by this
/// command — both through Tauri's own APIs, neither requiring cooperation from the
/// page.
#[tauri::command]
pub async fn open_docs_window(
    app: AppHandle,
    state: State<'_, AppState>,
    topic: Option<String>,
) -> Result<(), String> {
    let requested = normalized_topic(topic.as_deref());

    if let Some(window) = app.get_webview_window(DOCS_WINDOW) {
        // Already open: re-target it when a specific path was asked for, then bring
        // it forward.
        if let Some(topic) = requested {
            if let Ok(mut target) = window.url() {
                let route = format!("/{DOCS_ROOT}{topic}/");
                if target.path() != route {
                    target.set_path(&route);
                    target.set_query(None);
                    target.set_fragment(None);
                    match window.navigate(target) {
                        Ok(()) => log::info!("docs: the open window re-targeted to {route}"),
                        Err(err) => log::warn!(
                            "docs: the open window could not navigate to {route} ({err})"
                        ),
                    }
                }
            }
        }
        window.set_focus().map_err(|e| e.to_string())?;
        return Ok(());
    }

    let theme = {
        let settings = state.settings.lock().map_err(|e| e.to_string())?;
        native_theme(&settings)
    };

    let route = docs_route(requested);
    let window =
        WebviewWindowBuilder::new(&app, DOCS_WINDOW, WebviewUrl::App(route.clone().into()))
            .title(window_title(&app))
            .inner_size(WINDOW_WIDTH, WINDOW_HEIGHT)
            .min_inner_size(WINDOW_MIN_WIDTH, WINDOW_MIN_HEIGHT)
            .resizable(true)
            .maximizable(true)
            .minimizable(true)
            .closable(true)
            .decorations(true)
            .shadow(true)
            // Deliberately no parent: an independent window with its own taskbar
            // entry, like Settings.  A documentation pane locked above the dashboard
            // would be useless on the second screen this product is often run with.
            .skip_taskbar(false)
            .always_on_top(false)
            .theme(Some(theme))
            .center()
            .focused(true)
            .build()
            .map_err(|e| format!("could not open the documentation window: {e}"))?;

    log::info!("docs: window opened at {route} (label {})", window.label());
    Ok(())
}

/// Closes the documentation window; idempotent, so closing one the OS ✕ already
/// closed is a no-op rather than an error.
#[tauri::command]
pub async fn close_docs_window(app: AppHandle) -> Result<(), String> {
    match app.get_webview_window(DOCS_WINDOW) {
        Some(window) => {
            log::info!("docs: window closing");
            window.close().map_err(|e| e.to_string())
        }
        None => Ok(()),
    }
}
