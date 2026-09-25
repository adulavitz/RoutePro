// src-tauri/src/diagnostics.rs
// Support bundle: the OS log directory this build writes to, the records inside it, and the
// native actions that put a diagnostic report in front of a human.
//
// Rule 1: Rust owns every file read — the front end never opens a log file.  It asks for a
// prepared report over IPC (`get_log_info`) and for the OS-level action (`open_log_directory`,
// `open_diagnostics_mail`).  Rule 3: every timestamp leaving here is i64 epoch seconds.
//
// Why the OS actions live in Rust instead of `@tauri-apps/plugin-opener`'s IPC commands: those
// are scope-gated by the capability, so a `mailto:` target would need a widened URL scope and a
// matching `opener:allow-open-url` entry.  Calling the plugin's Rust API keeps the front end's
// IPC surface at exactly three commands and adds no permission.

use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::time::UNIX_EPOCH;

use serde::Serialize;
use tauri::{AppHandle, State};

use crate::AppState;

/// File stem configured on the `LogDir` target in `lib.rs`; the plugin appends `.log`.
pub const LOG_FILE_STEM: &str = "tauri-master-template";
/// Extension that identifies a record, rotated or current.  Matching on it (rather than on the
/// plugin's rotation naming scheme) keeps this module independent of that scheme.
const LOG_EXTENSION: &str = "log";
/// Bytes read from the end of the newest record.  A log file is allowed to be megabytes; the
/// operator needs the tail, not the whole history.
const REPORT_TAIL_BYTES: u64 = 48 * 1024;
/// Lines of that tail kept in the report.
const REPORT_TAIL_LINES: usize = 80;
/// `mailto:` receives the report as a URL, and long URLs are silently truncated by some mail
/// clients.  The mail therefore carries the identity, the file list and a short tail, while the
/// complete record stays on disk one click away ("Open log folder").
const MAIL_TAIL_CHARS: usize = 1_200;
/// Cap for the caller-supplied "what happened" line in a mail body.
const MAIL_CONTEXT_CHARS: usize = 400;

/// One log file in the log directory.
#[derive(Serialize, Clone)]
pub struct LogFileInfo {
    /// File name including extension (e.g. `tauri-master-template.log`).
    pub name: String,
    pub bytes: u64,
    /// Last modification time, i64 epoch seconds (Rule 3).
    pub modified_epoch_secs: i64,
}

/// Everything the support surface needs to know about this installation's diagnostic log.
#[derive(Serialize)]
pub struct LogInfo {
    /// Absolute path of the platform log directory (`TargetKind::LogDir`).
    pub dir: String,
    /// False until the logger has written its first record (a fresh install).
    pub exists: bool,
    /// Log files, newest first.
    pub files: Vec<LogFileInfo>,
    /// Total bytes across every log file.
    pub total_bytes: u64,
    /// Timestamp of the newest record, or 0 when nothing has been written yet (Rule 3).
    pub latest_epoch_secs: i64,
    /// Ready-to-paste report: build identity, storage and the tail of the newest record.
    pub report: String,
}


/// Reads the log directory.  Never fails: an absent or unreadable directory is reported as an
/// empty scan, because a diagnostics surface that cannot describe an empty log is useless
/// exactly when it is needed.
fn scan(log_dir: &Path) -> LogScan {
    let mut files: Vec<LogFileInfo> = Vec::new();

    if let Ok(entries) = fs::read_dir(log_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|ext| ext.to_str()) != Some(LOG_EXTENSION) {
                continue;
            }
            let Ok(metadata) = entry.metadata() else { continue };
            if !metadata.is_file() {
                continue;
            }
            files.push(LogFileInfo {
                name: entry.file_name().to_string_lossy().into_owned(),
                bytes: metadata.len(),
                modified_epoch_secs: metadata
                    .modified()
                    .ok()
                    .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                    .map(|delta| delta.as_secs() as i64)
                    .unwrap_or(0),
            });
        }
    }

    // Newest first: the most recent record is the one a support request is about.
    files.sort_by(|a, b| b.modified_epoch_secs.cmp(&a.modified_epoch_secs));

    let tail = files
        .first()
        .map(|file| read_tail(&log_dir.join(&file.name)))
        .unwrap_or_default();

    LogScan {
        total_bytes: files.iter().map(|file| file.bytes).sum(),
        latest_epoch_secs: files.first().map(|file| file.modified_epoch_secs).unwrap_or(0),
        tail,
        files,
    }
}

/// Last `REPORT_TAIL_LINES` lines of a log file, reading at most `REPORT_TAIL_BYTES` from its end.
///
/// The first line of a mid-file read is dropped: the seek lands inside it, so keeping it would
/// open the report with a truncated timestamp.  Bytes are decoded lossily, so a record caught
/// mid-write can never fail the whole request.
fn read_tail(path: &Path) -> String {
    let Ok(mut file) = File::open(path) else {
        return String::new();
    };
    let len = file.metadata().map(|meta| meta.len()).unwrap_or(0);
    let start = len.saturating_sub(REPORT_TAIL_BYTES);
    if start > 0 && file.seek(SeekFrom::Start(start)).is_err() {
        return String::new();
    }

    let mut bytes = Vec::new();
    if file.read_to_end(&mut bytes).is_err() {
        return String::new();
    }
    let buffer = String::from_utf8_lossy(&bytes);

    let mut lines: Vec<&str> = buffer.lines().collect();
    if start > 0 && !lines.is_empty() {
        lines.remove(0);
    }
    let first = lines.len().saturating_sub(REPORT_TAIL_LINES);
    lines[first..].join("\n")
}

/// Header shared by every report: which build produced the log and where it lives.  Identity
/// comes from the compiled package metadata, never from a literal in this module.
fn report_header(app: &AppHandle, log_dir: &Path) -> String {
    let package = app.package_info();
    format!(
        "{} {} — support report\nOS: {} ({})\nLog folder: {}",
        package.name,
        package.version,
        std::env::consts::OS,
        std::env::consts::ARCH,
        log_dir.display(),
    )
}

/// Char-safe truncation — never slices a multi-byte character in half.
fn truncate_chars(value: &str, max_chars: usize) -> String {
    if value.chars().count() <= max_chars {
        return value.to_string();
    }
    let kept: String = value.chars().take(max_chars).collect();
    format!("{kept}\n… (truncated)")
}

/// Full report handed to the clipboard: identity, storage and the tail of the newest record.
fn build_report(app: &AppHandle, log_dir: &Path, scan: &LogScan) -> String {
    let mut report = report_header(app, log_dir);
    report.push_str(&format!(
        "\nLog files: {} ({} bytes total)",
        scan.files.len(),
        scan.total_bytes
    ));
    for file in &scan.files {
        report.push_str(&format!(
            "\n  - {} ({} bytes, modified {})",
            file.name, file.bytes, file.modified_epoch_secs
        ));
    }

    if scan.tail.is_empty() {
        report.push_str("\n\nNo log records yet.");
    } else {
        report.push_str("\n\n--- newest record (tail) ---\n");
        report.push_str(&scan.tail);
    }
    report
}

/// Recipient of the prefilled support mail.
///
/// Empty by default, because this repository is a *template*: a hardcoded address here would
/// route every downstream product's diagnostics to a stranger.  An empty recipient makes the mail
/// client open with a blank *To:* that the operator fills in; a fork pins its own address at
/// build time with `TMT_SUPPORT_EMAIL=support@example.com`.
fn support_email() -> String {
    option_env!("TMT_SUPPORT_EMAIL")
        .unwrap_or_default()
        .trim()
        .to_string()
}

/// RFC 3986 percent-encoding for a `mailto:` query value.
///
/// The body is a URL query parameter, so an unencoded `&`, `#` or bare newline would truncate the
/// message or inject extra headers.  Every byte outside the unreserved set is encoded, which
/// covers the CRLF of a stack trace.  No `percent-encoding` crate is pulled in for one call site.
fn percent_encode(value: &str) -> String {
    let mut encoded = String::with_capacity(value.len());
    for byte in value.as_bytes() {
        let unreserved = byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~');
        if unreserved {
            encoded.push(*byte as char);
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    encoded
}

/// `mailto:` URL carrying the identity, the file list, the caller's note and a capped tail.
fn build_mail_url(app: &AppHandle, log_dir: &Path, context: Option<&str>) -> String {
    let found = scan(log_dir);
    let package = app.package_info();

    let mut body = report_header(app, log_dir);
    if let Some(context) = context {
        let trimmed = context.trim();
        if !trimmed.is_empty() {
            body.push_str("\n\nWhat happened:\n");
            body.push_str(&truncate_chars(trimmed, MAIL_CONTEXT_CHARS));
        }
    }
    body.push_str(&format!(
        "\n\nLog files: {} ({} bytes total)\nThe attached/full record lives in the folder above.",
        found.files.len(),
        found.total_bytes
    ));
    body.push_str("\n\n--- newest record (tail) ---\n");
    body.push_str(&truncate_chars(&found.tail, MAIL_TAIL_CHARS));

    let subject = format!("Support report: {} {}", package.name, package.version);
    format!(
        "mailto:{}?subject={}&body={}",
        support_email(),
        percent_encode(&subject),
        percent_encode(&body)
    )
}

/// Reads the diagnostic-log state for the support surface (Settings → Help, the crash card).
///
/// Async for the same reason as every window command in this template: the directory scan and
/// the tail read are file I/O, and a synchronous command body would run them on the UI thread
/// inside the calling webview's IPC callback.
#[tauri::command]
pub async fn get_log_info(app: AppHandle, state: State<'_, AppState>) -> Result<LogInfo, String> {
    let log_dir = state.log_dir.clone();
    let found = scan(&log_dir);
    Ok(LogInfo {
        dir: log_dir.to_string_lossy().into_owned(),
        exists: log_dir.is_dir(),
        report: build_report(&app, &log_dir, &found),
        files: found.files,
        total_bytes: found.total_bytes,
        latest_epoch_secs: found.latest_epoch_secs,
    })
}

/// Opens the log directory in the OS file manager.
///
/// Rust-side `open_path` (the plugin's Rust API, not its scope-gated IPC command): no capability
/// scope is involved and the OS call never runs in a webview callback.  The directory is created
/// first when the logger has not written a record yet, so the button always lands somewhere.
#[tauri::command]
pub async fn open_log_directory(state: State<'_, AppState>) -> Result<(), String> {
    let log_dir = state.log_dir.clone();
    if !log_dir.is_dir() {
        fs::create_dir_all(&log_dir)
            .map_err(|e| format!("could not create {}: {e}", log_dir.display()))?;
    }
    tauri_plugin_opener::open_path(&log_dir, None::<&str>)
        .map_err(|e| format!("could not open {}: {e}", log_dir.display()))
}

/// Opens the default mail client with a prefilled support report.
///
/// The URL is deliberately *not* logged: it embeds the report body.
#[tauri::command]
pub async fn open_diagnostics_mail(
    app: AppHandle,
    state: State<'_, AppState>,
    context: Option<String>,
) -> Result<(), String> {
    let url = build_mail_url(&app, &state.log_dir, context.as_deref());
    log::info!("support: opening a prefilled diagnostics mail");
    tauri_plugin_opener::open_url(url.as_str(), None::<&str>)
        .map_err(|e| format!("could not open the mail client: {e}"))
}

/// One directory scan — shared by the report and the mail body so a file is never read twice.
struct LogScan {
    files: Vec<LogFileInfo>,
    total_bytes: u64,
    latest_epoch_secs: i64,
    tail: String,
}
