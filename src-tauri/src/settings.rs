// src-tauri/src/settings.rs
// User preference store backing the independent native Settings window.
//
// Persistence stays in Rust (Rule 1) and every timestamp is i64 Unix epoch seconds (Rule 3).
// File location: `<app data dir>/settings.json`, resolved from Tauri's own path resolver so no
// extra crate is required and the directory follows the bundle identifier.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// Accepted theme identifiers — mirrors the `[data-theme]` selector in `src/App.css`.
pub const THEMES: [&str; 2] = ["dark", "light"];
/// Settings file name inside the app data directory.
pub const SETTINGS_FILE_NAME: &str = "settings.json";

/// Unix epoch seconds (`i64`) — the only timestamp shape allowed across the IPC boundary.
pub fn get_current_epoch_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|delta| delta.as_secs() as i64)
        .unwrap_or(0)
}

/// Everything the Settings window can change.
///
/// Container-level `#[serde(default)]` means an older or partial `settings.json` still
/// deserializes (missing keys fall back to `Default`) instead of failing the whole load.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AppSettings {
    /// "dark" | "light" — also drives both windows' native chrome.
    pub theme: String,
    /// Master switch for every audible cue.
    pub alerts_enabled: bool,
    /// Cue on a provider swap.
    pub alert_provider_switch: bool,
    /// Cue when the link-drop threshold is crossed.
    pub alert_link_loss: bool,
    /// Cue when connectivity returns after a link loss.
    pub alert_link_restore: bool,
    /// Show the system tray icon (the tray module is not wired yet in this template).
    pub tray_enabled: bool,
    /// Closing the dashboard hides it to the tray instead of exiting.
    pub close_to_tray: bool,
    /// Launch with the window hidden (tray icon only) — applies on next start.
    pub start_minimized: bool,
    /// Launch automatically at OS login.
    pub launch_on_startup: bool,
    /// Epoch seconds of the last successful save (Rule 3).
    pub updated_epoch_secs: i64,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme: "dark".to_string(),
            alerts_enabled: true,
            alert_provider_switch: true,
            alert_link_loss: true,
            alert_link_restore: false,
            tray_enabled: true,
            close_to_tray: false,
            start_minimized: false,
            launch_on_startup: true,
            updated_epoch_secs: 0,
        }
    }
}

impl AppSettings {
    /// `settings.json` inside the platform app-data directory.
    pub fn settings_file_path(dir: &Path) -> PathBuf {
        dir.join(SETTINGS_FILE_NAME)
    }

    /// Reads the persisted record, falling back to defaults when the file is absent,
    /// unreadable or corrupt.
    ///
    /// Rule 8: every non-nominal outcome is recorded.  The fallback keeps the app usable, but a
    /// silent one turns "my preferences reset themselves" into an undiagnosable support call.
    /// `log` records are no-ops until the log plugin's logger is installed, so this stays safe
    /// during the very first setup pass.
    pub fn load(dir: &Path) -> Self {
        let path = Self::settings_file_path(dir);
        match fs::read_to_string(&path) {
            Ok(content) => match serde_json::from_str::<AppSettings>(&content) {
                Ok(settings) => {
                    log::debug!("settings loaded from {}", path.display());
                    return settings.normalized();
                }
                Err(err) => log::warn!(
                    "settings file {} is not valid JSON ({err}) - using defaults",
                    path.display()
                ),
            },
            // Absent is the normal first run; anything else is worth recording.
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                log::debug!("no settings file yet at {} - using defaults", path.display())
            }
            Err(err) => log::warn!(
                "settings file {} could not be read ({err}) - using defaults",
                path.display()
            ),
        }
        Self::default()
    }

    /// Clamps ranges and rejects unknown identifiers, so the front end can trust the payload it
    /// receives back from `apply_settings`.
    pub fn normalized(mut self) -> Self {
        if !THEMES.contains(&self.theme.as_str()) {
            self.theme = "dark".to_string();
        }
        // A hidden window is only reachable through the tray, so the two flags must stay
        // coherent: no tray icon means no start-hidden launch.
        if !self.tray_enabled {
            self.start_minimized = false;
        }
        self
    }

    /// Stamps the save time (i64 epoch seconds, Rule 3).
    pub fn stamped(mut self) -> Self {
        self.updated_epoch_secs = get_current_epoch_secs();
        self
    }

    /// Persists to `settings.json`, creating the app data directory when needed.
    ///
    /// Rule 8: a failed write is *recorded*, never swallowed.  The previous revision discarded
    /// every `Result` here, so a full disk or a permission change silently lost the preference
    /// change and the UI reported success.
    pub fn save(&self, dir: &Path) {
        let path = Self::settings_file_path(dir);
        let content = match serde_json::to_string_pretty(self) {
            Ok(content) => content,
            Err(err) => {
                log::error!("settings could not be serialized ({err})");
                return;
            }
        };
        if let Err(err) = fs::create_dir_all(dir) {
            log::error!(
                "settings directory {} could not be created ({err})",
                dir.display()
            );
            return;
        }
        match fs::write(&path, content) {
            Ok(()) => log::debug!("settings written to {}", path.display()),
            Err(err) => log::error!("settings file {} could not be written ({err})", path.display()),
        }
    }
}
