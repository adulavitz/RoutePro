// src-tauri/src/chart_download.rs
// The single network module (Rule 12 keeps it in one place): a blocking HTTP client with an
// explicit timeout, a limited redirect policy and a hard response ceiling.  Every URL is
// re-validated against the NOAA host allowlist before the request and again on the final URL after
// redirects, so a hostile redirect cannot leave the allowed origin.
//
// The webview never fetches (Rules 1/2/6): the CSP stays `connect-src ipc: http://ipc.localhost`.
// `check:catalog` asserts that no other chart module names a network crate.

use std::io::Read;
use std::time::Duration;

use reqwest::blocking::Client;
use reqwest::redirect::Policy;

use crate::chart_source::{https_host_and_path, noaa_host_allowed};

const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(120);
const USER_AGENT: &str = concat!("routepro-tile-sandbox/", env!("CARGO_PKG_VERSION"));

fn client() -> Result<Client, String> {
    Client::builder()
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(REQUEST_TIMEOUT)
        .redirect(Policy::limited(3))
        .user_agent(USER_AGENT)
        .build()
        .map_err(|err| format!("the HTTP client could not be configured ({err})"))
}

/// Refuses any URL that is not https on a NOAA ENC host.
pub fn enforce_noaa_url(url: &str) -> Result<(), String> {
    let (host, _) = https_host_and_path(url)?;
    if !noaa_host_allowed(&host) {
        return Err(format!(
            "the URL host \"{host}\" is not a NOAA ENC host (charts.noaa.gov / www.charts.noaa.gov)"
        ));
    }
    Ok(())
}

/// Fetches a text document with a hard byte ceiling and NOAA-host enforcement.
///
/// Refuses before reading the body when `Content-Length` already exceeds the ceiling, and refuses
/// while reading when a server omits the header and streams past it.
pub fn fetch_text_capped(url: &str, max_bytes: u64) -> Result<String, String> {
    enforce_noaa_url(url)?;
    let client = client()?;
    let response = client
        .get(url)
        .send()
        .map_err(|err| format!("the request to {url} failed ({err})"))?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!(
            "the server answered HTTP {} for {url}",
            status.as_u16()
        ));
    }
    let final_url = response.url().to_string();
    enforce_noaa_url(&final_url).map_err(|err| format!("the request redirected: {err}"))?;
    if let Some(length) = response.content_length() {
        if length > max_bytes {
            return Err(format!(
                "the response states {length} bytes — larger than the {max_bytes} byte ceiling"
            ));
        }
    }
    let mut body = Vec::new();
    let mut limited = response.take(max_bytes.saturating_add(1));
    limited
        .read_to_end(&mut body)
        .map_err(|err| format!("the response body could not be read ({err})"))?;
    if body.len() as u64 > max_bytes {
        return Err(format!(
            "the response exceeded the {max_bytes} byte ceiling"
        ));
    }
    String::from_utf8(body).map_err(|err| format!("the response is not UTF-8 text ({err})"))
}
