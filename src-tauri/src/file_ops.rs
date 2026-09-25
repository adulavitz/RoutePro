// src-tauri/src/file_ops.rs
// The single disk surface of this application.
//
// MASTER_GUARDRAILS.md Rule 2: the front end never reads, writes, creates or
// reveals a file itself — it asks these commands.  `src/fileOps.ts` is the matching
// front-end wrapper, and it is the only module a view may import for disk work.
//
// Two decisions are load-bearing here:
//
//   1. Every path is composed and validated in RUST.  The caller hands over a
//      directory and a file name (or a path it obtained from the folder picker),
//      never a concatenated string, so no view ever has to know a path separator
//      or a platform's reserved characters.
//   2. The OS dialogs and the file manager are reached through the plugins' *Rust*
//      APIs (`app.dialog()`, `tauri_plugin_opener::open_path`), not their IPC
//      commands.  Those commands are scope-gated by the capability, so calling
//      them from here would put a filesystem scope into `capabilities/default.json`
//      for operations that are already brokered by this module.  The front end's
//      IPC surface therefore stays exactly the commands below.
//
// Rule 8 applies to every branch: an operation that fails records the reason (and
// the reason travels back to the caller), and a cancel is reported as a cancel —
// never as a silent success.  File *contents* are never logged.
//
// Argument names travel in camelCase: that is `#[tauri::command]`'s default
// (`rename_all = "camelCase"`), so `src/fileOps.ts` sends `fileName` and it arrives
// here as `file_name`.  The attribute is stated explicitly on the multi-word
// commands below so the wire contract is visible at the definition instead of being
// an implicit default a reader has to know.

use std::fs;
use std::path::PathBuf;

use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

/// Ceiling for `read_text_file` when the caller does not specify one.  A webview is
/// not a text editor: a 300 MB log would be marshalled across IPC, parsed by
/// JavaScript and then held in memory, so the read is capped and the caller is told
/// the size instead.
const DEFAULT_READ_LIMIT_BYTES: u64 = 4 * 1024 * 1024;

/// Rejects anything that is not an absolute path.
///
/// A relative path resolves against the process working directory, which differs
/// between `tauri dev`, an installed application launched from a shortcut, and a
/// packaged app started by the OS.  Guessing is exactly how a "saved successfully"
/// turns into a file nobody can find.
fn absolute_path(path: &str) -> Result<PathBuf, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("no path was given".to_string());
    }
    let candidate = PathBuf::from(trimmed);
    if !candidate.is_absolute() {
        return Err(format!(
            "\"{trimmed}\" is not an absolute path — a relative path would resolve against the \
             process working directory, which changes between dev and an installed build"
        ));
    }
    Ok(candidate)
}

/// Validates a single file name and returns it trimmed.
///
/// The name is composed with the directory by the *backend* (`Path::join`), so this
/// is the boundary that keeps a caller-supplied name from becoming a path.
fn valid_file_name(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("no file name was given".to_string());
    }
    if trimmed == "." || trimmed == ".." {
        return Err(format!("\"{trimmed}\" is a directory reference, not a file name"));
    }
    if trimmed.contains(['/', '\\']) {
        return Err(format!(
            "\"{trimmed}\" contains a path separator — file names are a single component; pass \
             the folder in the directory argument instead"
        ));
    }
    if let Some(illegal) = trimmed
        .chars()
        .find(|c| matches!(c, ':' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control())
    {
        return Err(format!(
            "\"{trimmed}\" contains {illegal:?}, which is not permitted in a file name"
        ));
    }
    // Windows silently drops a trailing dot or space, so "report." and "report "
    // would both create "report" — a name the caller never asked for.
    if trimmed.ends_with(['.', ' ']) {
        return Err(format!(
            "\"{trimmed}\" ends with a dot or a space, which the filesystem would drop"
        ));
    }
    Ok(trimmed.to_string())
}

/// Reads a UTF-8 text file, refusing anything above the size cap.
#[tauri::command(rename_all = "camelCase")]
pub async fn read_text_file(path: String, max_bytes: Option<u64>) -> Result<String, String> {
    let resolved = absolute_path(&path)?;
    let metadata = fs::metadata(&resolved).map_err(|err| {
        log::warn!("file_ops: {} is unreadable ({err})", resolved.display());
        format!("{} could not be read ({err})", resolved.display())
    })?;
    if !metadata.is_file() {
        return Err(format!("{} is not a file", resolved.display()));
    }
    let limit = max_bytes.unwrap_or(DEFAULT_READ_LIMIT_BYTES);
    if limit > 0 && metadata.len() > limit {
        return Err(format!(
            "{} is {} bytes, which is above the {} byte read limit",
            resolved.display(),
            metadata.len(),
            limit
        ));
    }
    match fs::read_to_string(&resolved) {
        Ok(contents) => {
            log::info!(
                "file_ops: read {} ({} bytes)",
                resolved.display(),
                metadata.len()
            );
            Ok(contents)
        }
        Err(err) => {
            // The commonest cause is a binary file; say so rather than leaking a
            // bare "stream did not contain valid UTF-8".
            log::warn!("file_ops: {} is not readable text ({err})", resolved.display());
            Err(format!(
                "{} is not readable as UTF-8 text ({err})",
                resolved.display()
            ))
        }
    }
}

/// Writes text into `directory/file_name`, creating the directory when needed, and
/// returns the absolute path that was written.
#[tauri::command(rename_all = "camelCase")]
pub async fn save_text_file(
    directory: String,
    file_name: String,
    contents: String,
) -> Result<String, String> {
    let dir = absolute_path(&directory)?;
    let name = valid_file_name(&file_name)?;
    fs::create_dir_all(&dir)
        .map_err(|err| format!("the folder {} could not be created ({err})", dir.display()))?;
    let target = dir.join(&name);
    let bytes = contents.len();
    match fs::write(&target, contents) {
        Ok(()) => {
            log::info!("file_ops: wrote {} ({bytes} bytes)", target.display());
            Ok(target.to_string_lossy().into_owned())
        }
        Err(err) => {
            log::error!("file_ops: {} could not be written ({err})", target.display());
            Err(format!("{} could not be written ({err})", target.display()))
        }
    }
}

/// Creates a **new, empty (or seeded) file** inside `directory`, and returns its
/// absolute path.
///
/// Deliberately not an alias for `save_text_file`: this one fails when the target
/// already exists.  "Create" that silently overwrites a file an operator already had
/// is a data-loss bug wearing a friendly name, and the caller needs to be able to
/// tell the two operations apart.
#[tauri::command(rename_all = "camelCase")]
pub async fn create_file(
    directory: String,
    file_name: String,
    contents: Option<String>,
) -> Result<String, String> {
    let dir = absolute_path(&directory)?;
    let name = valid_file_name(&file_name)?;
    fs::create_dir_all(&dir)
        .map_err(|err| format!("the folder {} could not be created ({err})", dir.display()))?;
    let target = dir.join(&name);
    if target.exists() {
        log::warn!(
            "file_ops: create_file refused to overwrite {}",
            target.display()
        );
        return Err(format!("{} already exists", target.display()));
    }
    let seed = contents.unwrap_or_default();
    match fs::write(&target, seed) {
        Ok(()) => {
            log::info!("file_ops: created {}", target.display());
            Ok(target.to_string_lossy().into_owned())
        }
        Err(err) => {
            log::error!("file_ops: {} could not be created ({err})", target.display());
            Err(format!("{} could not be created ({err})", target.display()))
        }
    }
}

/// Creates a folder (with any missing parent) and returns its absolute path.
///
/// Also refuses an existing path, and for the same reason as `create_file`: a
/// folder that was already there means the caller's assumption was wrong, and a
/// cheerful `Ok` would hide that.
#[tauri::command]
pub async fn create_folder(path: String) -> Result<String, String> {
    let target = absolute_path(&path)?;
    if target.exists() {
        log::warn!("file_ops: create_folder refused {}", target.display());
        return Err(format!("{} already exists", target.display()));
    }
    match fs::create_dir_all(&target) {
        Ok(()) => {
            log::info!("file_ops: created folder {}", target.display());
            Ok(target.to_string_lossy().into_owned())
        }
        Err(err) => {
            log::error!(
                "file_ops: folder {} could not be created ({err})",
                target.display()
            );
            Err(format!("{} could not be created ({err})", target.display()))
        }
    }
}

/// True when the path exists (file or folder).
///
/// A missing path is an answer, not a failure; an *unreadable* one is a failure and
/// is reported as such, because "does not exist" and "I was not allowed to look"
/// lead an operator to different conclusions.
#[tauri::command]
pub async fn path_exists(path: String) -> Result<bool, String> {
    let target = absolute_path(&path)?;
    match fs::metadata(&target) {
        Ok(_) => Ok(true),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(err) => {
            log::warn!(
                "file_ops: {} could not be checked ({err})",
                target.display()
            );
            Err(format!("{} could not be checked ({err})", target.display()))
        }
    }
}

/// Opens a path with the operating system's default handler (the shell on Windows,
/// `open` on macOS, `xdg-open` on Linux).
///
/// Uses the opener plugin's Rust API, so no `opener:allow-open-path` permission and
/// no filesystem scope are involved — the capability stays as small as it is.
#[tauri::command]
pub async fn open_path_with_default_app(path: String) -> Result<(), String> {
    let target = absolute_path(&path)?;
    if !target.exists() {
        log::warn!("file_ops: {} does not exist", target.display());
        return Err(format!("{} does not exist", target.display()));
    }
    match tauri_plugin_opener::open_path(&target, None::<&str>) {
        Ok(()) => {
            log::info!("file_ops: opened {}", target.display());
            Ok(())
        }
        Err(err) => {
            log::error!("file_ops: {} could not be opened ({err})", target.display());
            Err(format!("{} could not be opened ({err})", target.display()))
        }
    }
}

/// Native folder picker.  `Ok(None)` means the operator cancelled the dialog.
///
/// Cancel is deliberately not an error: an empty folder is a valid answer and a
/// dismissive click is a normal thing to do, so the caller shows nothing rather
/// than a red "the operation failed" banner.
///
/// The dialog is shown through the plugin's Rust API (`app.dialog()`) — no
/// `dialog:allow-open` permission is granted, and the front end never learns how
/// the dialog is implemented.  `blocking_pick_folder` is a blocking OS call, so it
/// runs on a blocking task: an async command body must not stall the runtime's
/// worker (and on Windows the dialog must not be opened inside the webview's IPC
/// callback).
#[tauri::command(rename_all = "camelCase")]
pub async fn pick_directory(
    app: AppHandle,
    title: Option<String>,
    initial_directory: Option<String>,
) -> Result<Option<String>, String> {
    let start = match initial_directory {
        Some(directory) => Some(absolute_path(&directory)?),
        None => None,
    };

    let picked = tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = app.dialog().file();
        if let Some(title) = title {
            dialog = dialog.set_title(title);
        }
        if let Some(start) = start {
            dialog = dialog.set_directory(start);
        }
        dialog.blocking_pick_folder()
    })
    .await
    .map_err(|err| format!("the folder dialog could not be shown ({err})"))?;

    match picked {
        Some(selection) => {
            let path = selection
                .into_path()
                .map_err(|err| format!("the selected folder could not be resolved ({err})"))?;
            log::info!("file_ops: folder picked {}", path.display());
            Ok(Some(path.to_string_lossy().into_owned()))
        }
        None => {
            log::debug!("file_ops: folder picker cancelled");
            Ok(None)
        }
    }
}
