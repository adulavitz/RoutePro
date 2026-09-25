// src-tauri/src/local_host.rs
// Which origin this build is actually running on, and the port it is answering on.
//
// Both jobs in this module exist for the same failure: a native window that never
// loads because the thing it was told to load *from* is not there.
//
//   1. `get_runtime_origin` reports, for the window that asks, the origin it is
//      loaded from and whether that origin is still answering.  The value is read
//      from the LIVE webview URL, not from configuration — so in a development build
//      it is the proof that the dynamically allocated dev port (`scripts/dev-port.mjs`
//      → `npm run tauri:dev`) is the one the application actually reached, and that
//      the configured `build.devUrl` agrees with it.
//   2. `spawn_dev_server_check` probes that dev URL once at start-up, in a development
//      build only, and records the outcome (Rule 8).  A dev server that moved ports
//      then becomes a log line naming the port instead of a white window nobody can
//      explain.
//
// MASTER_GUARDRAILS.md Rule 9: this module is also the only sanctioned place to
// obtain a port for a new listener — bind `("127.0.0.1", 0)` and let the operating
// system assign an ephemeral one.  This template needs no listening socket at all
// (the documentation is served by Tauri's asset protocol), so nothing here falls
// back to a fixed port: a "just in case" default would reintroduce exactly the
// collision the rule exists to prevent.

use std::net::{TcpStream, ToSocketAddrs};
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, WebviewWindow};

/// A loopback probe either answers immediately or is not going to.
const PROBE_TIMEOUT: Duration = Duration::from_millis(400);

/// What the calling window is actually running on.
#[derive(Serialize)]
pub struct RuntimeOrigin {
    /// Scheme + host + port the window loaded from, e.g. `http://localhost:1421`.
    pub origin: String,
    /// The full loaded URL, query string included.
    pub url: String,
    /// `"dev-server"` in development, `"asset-protocol"` in a packaged build.
    pub kind: String,
    /// Port in use, when the origin has one.
    pub port: Option<u16>,
    /// `build.devUrl` from configuration, shown beside `origin` so a mismatch is
    /// visible instead of inferred.
    pub configured_dev_url: Option<String>,
    /// Dev-server only: is something still listening on that port?
    pub listening: Option<bool>,
}

/// Blocking TCP connect with a short timeout — deliberately not an HTTP request.
///
/// The question is only "is the port open?", and answering it without an HTTP client
/// keeps this module dependency-free.  A socket that is open but not a dev server is
/// a different problem; the log line still names the port the runtime expected.
pub fn probe_blocking(host: &str, port: u16) -> bool {
    let target = format!("{host}:{port}");
    let Ok(addresses) = target.to_socket_addrs() else {
        return false;
    };
    addresses
        .into_iter()
        .any(|address| TcpStream::connect_timeout(&address, PROBE_TIMEOUT).is_ok())
}

/// `probe_blocking` on the blocking pool, so no async worker is held for up to
/// `PROBE_TIMEOUT` while the OS resolves a loopback connect.
async fn probe(host: String, port: u16) -> bool {
    tauri::async_runtime::spawn_blocking(move || probe_blocking(&host, port))
        .await
        .unwrap_or(false)
}

/// Classifies a loaded URL by its scheme and host.
///
/// Tauri serves the embedded front end over `tauri://localhost` on macOS/Linux and
/// `http://tauri.localhost` on Windows, so both shapes are the asset protocol; a
/// real host with a port is a dev server.
fn kind_of(scheme: &str, host: Option<&str>) -> &'static str {
    match (scheme, host) {
        ("tauri", _) => "asset-protocol",
        (_, Some("tauri.localhost")) => "asset-protocol",
        _ => "dev-server",
    }
}

/// Reports the origin the calling window is loaded from, plus whether anything is
/// still answering there.
///
/// `WebviewWindow` as a command parameter gives the command the caller's own
/// window, so `url()` is the *actual* loaded URL rather than a reconstruction — the
/// only honest source for "which port am I on?".
#[tauri::command]
pub async fn get_runtime_origin(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<RuntimeOrigin, String> {
    let loaded = window
        .url()
        .map_err(|err| format!("this window's URL could not be read ({err})"))?;
    let kind = kind_of(loaded.scheme(), loaded.host_str());
    let port = loaded.port();
    let listening = match (kind, loaded.host_str(), port) {
        ("dev-server", Some(host), Some(port)) => Some(probe(host.to_string(), port).await),
        _ => None,
    };

    Ok(RuntimeOrigin {
        origin: loaded.origin().ascii_serialization(),
        url: loaded.as_str().to_string(),
        kind: kind.to_string(),
        port,
        configured_dev_url: app
            .config()
            .build
            .dev_url
            .as_ref()
            .map(|url| url.to_string()),
        listening,
    })
}

/// Records whether the configured dev server is actually answering (Rule 8).
///
/// Called once from `setup` in a development build.  The work happens on a plain OS
/// thread: it is a short blocking connect, it must never touch the UI thread, and it
/// must never delay start-up.  Nothing is logged in a packaged build — there is no
/// dev server to reach, and a warning about a port that is *supposed* to be asleep
/// would train the reader to ignore the line that matters.
pub fn spawn_dev_server_check(origin: String, host: String, port: u16, development_build: bool) {
    if !development_build {
        return;
    }
    std::thread::spawn(move || {
        if probe_blocking(&host, port) {
            log::info!("dev server reachable at {host}:{port} (window origin {origin})");
        } else {
            // This is the "blank window" signature: the runtime is pointed at a port
            // that nothing is serving.  Name the port, and name the fix.
            log::warn!(
                "nothing is listening on {host}:{port} — the window will not load. \
                 Expected origin {origin}; start the dev server with `npm run tauri:dev`, \
                 which allocates a free port and pins it into build.devUrl."
            );
        }
    });
}
