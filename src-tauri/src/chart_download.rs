// src-tauri/src/chart_download.rs
// The single network module (Rule 12 keeps it in one place): a blocking HTTP client with an
// explicit timeout, a limited redirect policy and a hard response ceiling.  Every URL is
// re-validated against the NOAA host allowlist before the request and again on the final URL after
// redirects, so a hostile redirect cannot leave the allowed origin.
//
// Payload downloads stream to disk in 64 KiB chunks, hash while they write, and emit
// `chart:download-progress` samples carrying measured bytes, an honest remaining count and an ETA
// that stays `null` until at least two throughput samples span at least one second.  A
// `CancelFlag` is checked between chunks; a cancelled download removes its partial file.
//
// The webview never fetches (Rules 1/2/6): the CSP stays `connect-src ipc: http://ipc.localhost`.
// `check:catalog` asserts that no other chart module names a network crate.

use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use reqwest::blocking::Client;
use reqwest::header::ACCEPT;
use reqwest::redirect::Policy;
use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::chart_source::{https_host_and_path, noaa_host_allowed, NOAA_ENC_HOSTS};

const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(120);
const CHUNK_BYTES: usize = 64 * 1024;
const PROGRESS_INTERVAL: Duration = Duration::from_millis(150);
/// Fallback contact for the User-Agent when neither build variable is set.  The tile host refuses
/// a request whose agent does not identify its project WITH a contact
/// (`browser_user_agent_without_browser_headers`), so the agent always carries one.
const FALLBACK_CONTACT: &str = "https://github.com/adulavitz/routepro";
/// How much of an error response body is quoted in the failure sentence.
const BODY_PREFIX_CHARS: usize = 200;
/// Hard cap on how much of a FAILING response body is ever read.  A hostile or misconfigured
/// server must not be able to turn an HTTP error into an unbounded allocation.
const BODY_READ_LIMIT_BYTES: u64 = 4096;

/// The contact the User-Agent names: `TMT_HTTP_CONTACT` when the build sets it, else
/// `TMT_SUPPORT_EMAIL`, else the project URL.  A blank value falls through to the next source —
/// the agent never goes out with an empty contact.
pub fn http_contact() -> &'static str {
    let candidate = option_env!("TMT_HTTP_CONTACT")
        .or(option_env!("TMT_SUPPORT_EMAIL"))
        .unwrap_or("");
    let trimmed = candidate.trim();
    if trimmed.is_empty() {
        FALLBACK_CONTACT
    } else {
        trimmed
    }
}

/// The User-Agent every request sends: `routepro-tile-sandbox/<version> (<contact>)`.
pub fn user_agent() -> String {
    format!("routepro-tile-sandbox/{} ({})", env!("CARGO_PKG_VERSION"), http_contact())
}

/// One line of an error response body, for the failure sentence — a bare "HTTP 403" hides the
/// server's own reason (`browser_user_agent_without_browser_headers`, for one).
fn body_note(body: &str) -> String {
    let flattened: String = body
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(BODY_PREFIX_CHARS)
        .collect();
    if flattened.is_empty() {
        String::new()
    } else {
        format!(" — the server said: {flattened}")
    }
}

/// Reads at most [`BODY_READ_LIMIT_BYTES`] of a failing response body (bounded on purpose — see
/// the constant).  A read error is recorded and the sentence still carries the status code.
fn read_error_body(response: reqwest::blocking::Response) -> String {
    let mut body = String::new();
    if let Err(err) = response.take(BODY_READ_LIMIT_BYTES).read_to_string(&mut body) {
        log::debug!("chart: the error response body could not be read ({err})");
    }
    body
}

/// A cooperative cancellation flag shared between the job registry and a running download.
#[derive(Clone, Default)]
pub struct CancelFlag {
    flag: Arc<AtomicBool>,
}

impl CancelFlag {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn cancel(&self) {
        self.flag.store(true, Ordering::SeqCst);
    }

    pub fn is_cancelled(&self) -> bool {
        self.flag.load(Ordering::SeqCst)
    }
}

/// A job id is caller-supplied; it is only ever used as a map key, but it is still bounded and
/// character-checked so a malformed id cannot grow the registry.
pub fn valid_job_id(job_id: &str) -> bool {
    !job_id.is_empty()
        && job_id.len() <= 64
        && job_id
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '-')
}

/// The in-flight install/download jobs and their cancel flags (managed by Tauri as `Arc<ChartJobs>`).
#[derive(Default)]
pub struct ChartJobs {
    tokens: Mutex<HashMap<String, CancelFlag>>,
}

impl ChartJobs {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn begin(&self, job_id: &str) -> Result<CancelFlag, String> {
        if !valid_job_id(job_id) {
            return Err(format!(
                "job id \"{job_id}\" must be 1–64 characters of letters, digits, '_' or '-'"
            ));
        }
        let mut tokens = self
            .tokens
            .lock()
            .map_err(|_| "the chart job registry is unavailable".to_string())?;
        if tokens.contains_key(job_id) {
            return Err(format!("a chart job with id \"{job_id}\" is already running"));
        }
        let flag = CancelFlag::new();
        tokens.insert(job_id.to_string(), flag.clone());
        Ok(flag)
    }

    pub fn cancel(&self, job_id: &str) -> Result<bool, String> {
        if !valid_job_id(job_id) {
            return Err(format!("job id \"{job_id}\" is not valid"));
        }
        let tokens = self
            .tokens
            .lock()
            .map_err(|_| "the chart job registry is unavailable".to_string())?;
        match tokens.get(job_id) {
            Some(flag) => {
                flag.cancel();
                Ok(true)
            }
            None => Ok(false),
        }
    }

    pub fn finish(&self, job_id: &str) {
        if let Ok(mut tokens) = self.tokens.lock() {
            tokens.remove(job_id);
        }
    }

    /// Cancels every in-flight job and answers with the ids it flagged, sorted.  The pipeline flush
    /// cancels through the same flag a Cancel press flips, so each runner runs its own teardown
    /// (child-tree termination + staging sweep) instead of anything killing a process from outside.
    pub fn cancel_all(&self) -> Vec<String> {
        let tokens = match self.tokens.lock() {
            Ok(tokens) => tokens,
            Err(err) => {
                log::error!(
                    "chart: the job registry lock was poisoned, so no active job could be cancelled ({err})"
                );
                return Vec::new();
            }
        };
        let mut ids: Vec<String> = tokens.keys().cloned().collect();
        ids.sort();
        for flag in tokens.values() {
            flag.cancel();
        }
        ids
    }
}

/// One progress sample emitted over `chart:download-progress` (mirrored in `src/types.ts`).
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ChartDownloadProgress {
    pub job_id: String,
    /// `None` while the catalog XML itself is being fetched.
    pub entry_id: Option<String>,
    /// `catalog` | `download` | `verify` | `extract` | `install` | `done` | `cancelled` | `failed`
    pub phase: String,
    pub entry_index: usize,
    pub entry_count: usize,
    pub bytes_downloaded: u64,
    /// `None` when neither the catalog nor the server stated a size — never a fabricated total.
    pub total_bytes: Option<u64>,
    pub bytes_remaining: Option<u64>,
    /// `None` until at least two throughput samples span at least one second.
    pub eta_seconds: Option<u64>,
    pub bytes_per_second: Option<u64>,
}

/// Measured progress derivatives for one sample.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ProgressMetrics {
    pub bytes_remaining: Option<u64>,
    pub eta_seconds: Option<u64>,
    pub bytes_per_second: Option<u64>,
}

/// A small throughput estimator: EWMA over chunk samples, with an honest `None` ETA until it has
/// enough evidence.  Kept pure over `elapsed_secs` so it is unit-testable without sleeping.
#[derive(Debug, Clone, Default)]
pub struct EtaState {
    last_bytes: u64,
    last_secs: f64,
    samples: u32,
    ewma_bps: Option<f64>,
}

impl EtaState {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn observe(&mut self, bytes: u64, total: Option<u64>, elapsed_secs: f64) -> ProgressMetrics {
        let bytes_remaining = total.map(|value| value.saturating_sub(bytes));
        let delta_secs = (elapsed_secs - self.last_secs).max(0.0);
        let delta_bytes = bytes.saturating_sub(self.last_bytes);
        if delta_secs >= 0.2 && delta_bytes > 0 {
            let instantaneous = delta_bytes as f64 / delta_secs;
            self.ewma_bps = Some(match self.ewma_bps {
                Some(previous) => previous * 0.7 + instantaneous * 0.3,
                None => instantaneous,
            });
            self.samples += 1;
        }
        self.last_bytes = bytes;
        if elapsed_secs > self.last_secs {
            self.last_secs = elapsed_secs;
        }
        let bytes_per_second = self
            .ewma_bps
            .filter(|value| value.is_finite() && *value > 0.0);
        let eta_seconds = match (bytes_remaining, bytes_per_second) {
            (Some(remaining), Some(bps)) if self.samples >= 2 && elapsed_secs >= 1.0 => {
                Some(((remaining as f64 / bps).ceil() as u64).max(0))
            }
            _ => None,
        };
        ProgressMetrics {
            bytes_remaining,
            eta_seconds,
            bytes_per_second: bytes_per_second.map(|value| value.round() as u64),
        }
    }
}

/// Builds one progress record for an event.
pub fn build_progress(
    job_id: &str,
    entry_id: Option<&str>,
    phase: &str,
    entry_index: usize,
    entry_count: usize,
    bytes_downloaded: u64,
    total_bytes: Option<u64>,
    metrics: ProgressMetrics,
) -> ChartDownloadProgress {
    ChartDownloadProgress {
        job_id: job_id.to_string(),
        entry_id: entry_id.map(str::to_string),
        phase: phase.to_string(),
        entry_index,
        entry_count,
        bytes_downloaded,
        total_bytes,
        bytes_remaining: metrics.bytes_remaining,
        eta_seconds: metrics.eta_seconds,
        bytes_per_second: metrics.bytes_per_second,
    }
}

fn client() -> Result<Client, String> {
    Client::builder()
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(REQUEST_TIMEOUT)
        .redirect(Policy::limited(3))
        .user_agent(user_agent())
        .build()
        .map_err(|err| format!("the HTTP client could not be configured ({err})"))
}

/// Refuses any URL that is not https on one of `hosts` — the allowlist belongs to the source
/// adapter that owns the URL, so a catalog can never redirect the downloader to another origin.
pub fn enforce_url(hosts: &[&str], url: &str) -> Result<(), String> {
    let (host, _) = https_host_and_path(url)?;
    if !hosts.contains(&host.as_str()) {
        return Err(format!(
            "the URL host \"{host}\" is not an allowed chart host ({})",
            hosts.join(", ")
        ));
    }
    Ok(())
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

/// Fetches a text document with a hard byte ceiling and a caller-supplied host allowlist.
///
/// The allowlist is re-checked on the FINAL URL after redirects, so a redirect cannot leave the
/// allowed origin.  A non-success answer quotes the response body (bounded), because the server's
/// own sentence — a user-agent rejection, for one — is the diagnosable part of the failure.
pub fn fetch_text_capped_for(
    hosts: &[&str],
    url: &str,
    max_bytes: u64,
    accept: &str,
) -> Result<String, String> {
    enforce_url(hosts, url)?;
    let client = client()?;
    let response = client
        .get(url)
        .header(ACCEPT, accept)
        .send()
        .map_err(|err| format!("the request to {url} failed ({err})"))?;
    let status = response.status();
    if !status.is_success() {
        let body = read_error_body(response);
        return Err(format!(
            "the server answered HTTP {} for {url}{}",
            status.as_u16(),
            body_note(&body)
        ));
    }
    let final_url = response.url().to_string();
    enforce_url(hosts, &final_url).map_err(|err| format!("the request redirected: {err}"))?;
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

/// Fetches a text document with a hard byte ceiling and NOAA-host enforcement.
pub fn fetch_text_capped(url: &str, max_bytes: u64) -> Result<String, String> {
    enforce_noaa_url(url)?;
    fetch_text_capped_for(&NOAA_ENC_HOSTS, url, max_bytes, "application/xml")
}

/// Why a payload download did not produce a verified file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DownloadFailure {
    Cancelled,
    Failed(String),
}

/// What a completed download measured.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DownloadedFile {
    pub bytes: u64,
    pub sha256: String,
    pub total_bytes: Option<u64>,
}

fn discard_partial(path: &Path) {
    match std::fs::remove_file(path) {
        Ok(()) => {}
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
        Err(err) => log::warn!(
            "chart: the partial download {} could not be removed ({err})",
            path.display()
        ),
    }
}

fn progress_for(
    job_id: &str,
    entry_id: &str,
    entry_index: usize,
    entry_count: usize,
    bytes: u64,
    total: Option<u64>,
    metrics: ProgressMetrics,
) -> ChartDownloadProgress {
    build_progress(
        job_id,
        Some(entry_id),
        "download",
        entry_index,
        entry_count,
        bytes,
        total,
        metrics,
    )
}

/// Streams `url` into `dest`, hashing while it writes and emitting throttled progress samples.
///
/// Honesty rules: a stated size and a `Content-Length` that disagree refuse the download before
/// the body; an unknown total leaves `total_bytes` / `bytes_remaining` / `eta_seconds` null; the
/// ETA stays null until the estimator has two samples over at least a second.  `hosts` is the
/// caller's allowlist (NOAA for the ENC zips, OpenWaters for the pre-baked archives) and is
/// re-checked on the final URL after redirects.
#[allow(clippy::too_many_arguments)]
pub fn download_to_file_for(
    hosts: &[&str],
    url: &str,
    dest: &Path,
    expected_bytes: Option<u64>,
    job_id: &str,
    entry_id: &str,
    entry_index: usize,
    entry_count: usize,
    cancel: &CancelFlag,
    emit: &dyn Fn(ChartDownloadProgress),
) -> Result<DownloadedFile, DownloadFailure> {
    let fail = |message: String| DownloadFailure::Failed(message);
    enforce_url(hosts, url).map_err(fail)?;
    if cancel.is_cancelled() {
        return Err(DownloadFailure::Cancelled);
    }
    let client = client().map_err(fail)?;
    let mut response = client
        .get(url)
        .header(ACCEPT, "application/vnd.pmtiles, application/zip, */*")
        .send()
        .map_err(|err| fail(format!("the request to {url} failed ({err})")))?;
    let status = response.status();
    if !status.is_success() {
        return Err(fail(format!(
            "the server answered HTTP {} for {url}{}",
            status.as_u16(),
            body_note(&read_error_body(response))
        )));
    }
    let final_url = response.url().to_string();
    enforce_url(hosts, &final_url).map_err(|err| fail(format!("the request redirected: {err}")))?;
    let content_length = response.content_length();
    if let (Some(expected), Some(actual)) = (expected_bytes, content_length) {
        if expected != actual {
            return Err(fail(format!(
                "the catalog states {expected} byte(s) but the server reports {actual} — refresh the catalog"
            )));
        }
    }
    let total = expected_bytes.or(content_length);
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent).map_err(|err| {
            fail(format!(
                "the staging folder {} could not be created ({err})",
                parent.display()
            ))
        })?;
    }
    let mut file = File::create(dest).map_err(|err| {
        fail(format!(
            "the download file {} could not be created ({err})",
            dest.display()
        ))
    })?;
    let started = Instant::now();
    let mut tracker = EtaState::new();
    let mut hasher = Sha256::new();
    let mut buffer = vec![0_u8; CHUNK_BYTES];
    let mut bytes: u64 = 0;
    let mut last_emit = Instant::now();
    let initial = tracker.observe(0, total, 0.0);
    emit(progress_for(
        job_id, entry_id, entry_index, entry_count, 0, total, initial,
    ));

    loop {
        if cancel.is_cancelled() {
            drop(file);
            discard_partial(dest);
            return Err(DownloadFailure::Cancelled);
        }
        let read = match response.read(&mut buffer) {
            Ok(0) => break,
            Ok(read) => read,
            Err(err) => {
                drop(file);
                discard_partial(dest);
                return Err(fail(format!("the download stream failed ({err})")));
            }
        };
        if let Some(limit) = total {
            if bytes + read as u64 > limit {
                drop(file);
                discard_partial(dest);
                return Err(fail(format!(
                    "the server sent more than the stated {limit} byte(s) — refusing the file"
                )));
            }
        }
        if let Err(err) = file.write_all(&buffer[..read]) {
            drop(file);
            discard_partial(dest);
            return Err(fail(format!("the download could not be written ({err})")));
        }
        hasher.update(&buffer[..read]);
        bytes += read as u64;
        let metrics = tracker.observe(bytes, total, started.elapsed().as_secs_f64());
        if last_emit.elapsed() >= PROGRESS_INTERVAL {
            emit(progress_for(
                job_id, entry_id, entry_index, entry_count, bytes, total, metrics,
            ));
            last_emit = Instant::now();
        }
    }
    if cancel.is_cancelled() {
        drop(file);
        discard_partial(dest);
        return Err(DownloadFailure::Cancelled);
    }
    if let Some(expected) = expected_bytes {
        if bytes != expected {
            drop(file);
            discard_partial(dest);
            return Err(fail(format!(
                "the download is {bytes} byte(s) but the catalog states {expected} byte(s)"
            )));
        }
    }
    if let Err(err) = file.flush().and_then(|()| file.sync_all()) {
        drop(file);
        discard_partial(dest);
        return Err(fail(format!(
            "the downloaded file {} could not be flushed to disk ({err})",
            dest.display()
        )));
    }
    drop(file);
    let metrics = tracker.observe(bytes, total, started.elapsed().as_secs_f64());
    emit(progress_for(
        job_id, entry_id, entry_index, entry_count, bytes, total, metrics,
    ));
    let digest = hasher.finalize();
    let mut sha256 = String::with_capacity(digest.len() * 2);
    for byte in digest {
        sha256.push_str(&format!("{byte:02x}"));
    }
    Ok(DownloadedFile {
        bytes,
        sha256,
        total_bytes: total,
    })
}

/// Streams a NOAA ENC payload into `dest` — the NOAA-host-enforced wrapper the ENC adapter calls.
pub fn download_to_file(
    url: &str,
    dest: &Path,
    expected_bytes: Option<u64>,
    job_id: &str,
    entry_id: &str,
    entry_index: usize,
    entry_count: usize,
    cancel: &CancelFlag,
    emit: &dyn Fn(ChartDownloadProgress),
) -> Result<DownloadedFile, DownloadFailure> {
    enforce_noaa_url(url).map_err(DownloadFailure::Failed)?;
    download_to_file_for(
        &NOAA_ENC_HOSTS,
        url,
        dest,
        expected_bytes,
        job_id,
        entry_id,
        entry_index,
        entry_count,
        cancel,
        emit,
    )
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn eta_stays_null_until_two_samples_span_one_second() {
        let mut eta = EtaState::new();
        let start = eta.observe(0, Some(1000), 0.0);
        assert_eq!(start.bytes_remaining, Some(1000));
        assert_eq!(start.eta_seconds, None);

        let first = eta.observe(200, Some(1000), 0.3);
        assert_eq!(first.eta_seconds, None, "one sample is not a rate");
        let second = eta.observe(400, Some(1000), 0.6);
        assert_eq!(second.eta_seconds, None, "less than a second of evidence");
        let third = eta.observe(800, Some(1000), 1.0);
        assert_eq!(third.bytes_remaining, Some(200));
        assert!(third.eta_seconds.is_some(), "two samples over 1 s give an ETA");

        let unknown = eta.observe(900, None, 1.4);
        assert_eq!(unknown.bytes_remaining, None, "no total, no remaining count");
        assert_eq!(unknown.eta_seconds, None, "no total, no ETA");
    }

    #[test]
    fn a_job_registry_validates_ids_refuses_duplicates_and_cancels() {
        let jobs = ChartJobs::new();
        assert!(jobs.begin("bad id").is_err());
        assert!(jobs.begin("").is_err());
        let flag = jobs.begin("job-1").expect("first job");
        assert!(!flag.is_cancelled());
        assert!(jobs.begin("job-1").is_err(), "duplicate id refused");
        assert!(jobs.cancel("job-1").expect("cancel"));
        assert!(flag.is_cancelled(), "the running job sees the cancel flag");
        assert!(!jobs.cancel("missing").expect("unknown"));
        jobs.finish("job-1");
        assert!(!jobs.cancel("job-1").expect("finished"));
        assert!(jobs.begin("job-1").is_ok(), "an id is reusable after finish");
    }

    #[test]
    fn a_progress_record_carries_the_measured_numbers_only() {
        let record = build_progress(
            "job-1",
            Some("noaa-enc:US5HOUCH"),
            "download",
            0,
            2,
            1024,
            Some(4096),
            ProgressMetrics {
                bytes_remaining: Some(3072),
                eta_seconds: None,
                bytes_per_second: Some(512),
            },
        );
        assert_eq!(record.phase, "download");
        assert_eq!(record.entry_id.as_deref(), Some("noaa-enc:US5HOUCH"));
        assert_eq!(record.total_bytes, Some(4096));
        assert_eq!(record.bytes_remaining, Some(3072));
        assert_eq!(record.eta_seconds, None);
    }

    #[test]
    fn the_user_agent_always_identifies_the_project_with_a_contact() {
        let agent = user_agent();
        assert!(agent.starts_with("routepro-tile-sandbox/"), "{agent}");
        assert!(
            agent.contains(" (") && agent.ends_with(')'),
            "the contact must be present — the tile host refuses an agent without one ({agent})"
        );
        assert!(
            !http_contact().trim().is_empty(),
            "the contact never resolves to a blank string"
        );
    }

    #[test]
    fn a_refusal_quotes_the_servers_own_reason_on_one_bounded_line() {
        let note = body_note("browser_user_agent_without_browser_headers\n\n  please send a UA ");
        assert!(note.contains("browser_user_agent_without_browser_headers"), "{note}");
        assert!(!note.contains('\n'), "the note stays one line: {note}");
        assert!(body_note("   ").is_empty(), "an empty body adds nothing");
        let long = body_note(&"x".repeat(1000));
        assert!(
            long.chars().count() < 260,
            "the quoted body stays bounded ({})",
            long.chars().count()
        );
    }

    #[test]
    fn a_host_allowlist_is_the_callers_and_a_foreign_host_is_refused() {
        assert!(enforce_url(&["tiles.openwaters.io"], "https://tiles.openwaters.io/charts/catalog.json").is_ok());
        let foreign = enforce_url(&["tiles.openwaters.io"], "https://charts.noaa.gov/ENCs/a.zip")
            .expect_err("NOAA is not the OpenWaters host");
        assert!(foreign.contains("not an allowed chart host"), "{foreign}");
        assert!(enforce_noaa_url("https://charts.noaa.gov/ENCs/a.zip").is_ok());
        assert!(enforce_noaa_url("https://tiles.openwaters.io/x.pmtiles").is_err());
    }
}
