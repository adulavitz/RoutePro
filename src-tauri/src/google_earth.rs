// src-tauri/src/google_earth.rs
// Google Earth detection and the opt-in launch seam (the `.kml` "Open in Google Earth" prompt).
//
// Nothing here runs on its own: `detect_google_earth` is a probe, and `open_in_google_earth` is
// reached only when the operator asks for it — a launch is never automatic.  The probe is a fixed
// candidate list (the standard install locations) and then `PATH`; the platform shape lives in
// `platform_probe`, while `probe_google_earth` is the pure half a test can state a filesystem for.
//
// The document is handed over as ONE process argument: `Command::new(executable).arg(document)`.
// There is no shell, so nothing is quoted, nothing is interpolated and no route name can reach a
// command line.  The path is validated first (absolute, a real file, `.kml` or `.kmz`) — this
// command opens a placemark document, never an arbitrary path.

use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use crate::file_ops;

/// One platform's probe: full candidate paths in order, then the directories to search.
struct GoogleEarthProbe {
    /// Absolute candidate executables, in probe order.
    direct: Vec<PathBuf>,
    /// `PATH` entries searched for the executable names below.
    path_dirs: Vec<PathBuf>,
    /// Executable file names, in probe order.
    names: Vec<&'static str>,
}

/// The first candidate `exists` accepts — the pure half of the probe, so a test states the
/// filesystem instead of standing one up.
fn probe_google_earth(probe: &GoogleEarthProbe, exists: &dyn Fn(&Path) -> bool) -> Option<PathBuf> {
    if let Some(found) = probe.direct.iter().find(|candidate| exists(candidate)) {
        return Some(found.clone());
    }
    for directory in &probe.path_dirs {
        for name in &probe.names {
            let candidate = directory.join(name);
            if exists(&candidate) {
                return Some(candidate);
            }
        }
    }
    None
}

/// The `PATH` entries, in order.  An unset or empty `PATH` is an empty list, never a panic.
fn env_path_dirs() -> Vec<PathBuf> {
    env::var_os("PATH")
        .map(|value| env::split_paths(&value).collect())
        .unwrap_or_default()
}

/// Windows: the two `Program Files` roots, then `PATH`.
///
/// The install path is the one Google Earth Pro has shipped to since 2013 —
/// `Google\Google Earth Pro\client\googleearth.exe` under either root.
#[cfg(target_os = "windows")]
fn platform_probe() -> GoogleEarthProbe {
    let relative = Path::new("Google")
        .join("Google Earth Pro")
        .join("client")
        .join("googleearth.exe");
    let mut direct = Vec::new();
    for variable in ["ProgramFiles", "ProgramFiles(x86)"] {
        if let Some(root) = env::var_os(variable) {
            let root = PathBuf::from(root);
            if !root.as_os_str().is_empty() {
                direct.push(root.join(&relative));
            }
        }
    }
    GoogleEarthProbe {
        direct,
        path_dirs: env_path_dirs(),
        names: vec!["googleearth.exe"],
    }
}

/// Linux: the distribution packages put the launcher on `PATH`.
#[cfg(target_os = "linux")]
fn platform_probe() -> GoogleEarthProbe {
    GoogleEarthProbe {
        direct: Vec::new(),
        path_dirs: env_path_dirs(),
        names: vec!["google-earth-pro", "google-earth"],
    }
}

/// Anywhere else: nothing is probed, so the answer is honestly "not found".
#[cfg(not(any(target_os = "windows", target_os = "linux")))]
fn platform_probe() -> GoogleEarthProbe {
    // shortcut: macOS is not probed (Google Earth Pro lives inside an .app bundle there);
    // upgrade when a macOS build needs the launch seam.
    GoogleEarthProbe {
        direct: Vec::new(),
        path_dirs: Vec::new(),
        names: Vec::new(),
    }
}

/// The installed Google Earth executable, or `None` when the probe finds nothing.
pub fn google_earth_executable() -> Option<PathBuf> {
    probe_google_earth(&platform_probe(), &|candidate| candidate.is_file())
}

/// Reports where Google Earth is installed, or `None` — the KML option's "is the prompt worth
/// offering" question.  Never launches anything.
#[tauri::command]
pub async fn detect_google_earth() -> Result<Option<String>, String> {
    match google_earth_executable() {
        Some(path) => {
            log::info!("google_earth: found {}", path.display());
            Ok(Some(path.to_string_lossy().into_owned()))
        }
        None => {
            log::debug!("google_earth: no Google Earth installation was found");
            Ok(None)
        }
    }
}

/// Opens a `.kml` / `.kmz` document in Google Earth, on the operator's request.
///
/// The path is validated (absolute, a real file, a placemark document) before anything is
/// launched, and the document is passed as a single argument to a directly spawned process — no
/// shell, no command string.  Answers with the executable that was used, so the caller can say
/// which one ran (temporary installations and per-user installs both exist in the wild).
#[tauri::command(rename_all = "camelCase")]
pub async fn open_in_google_earth(path: String) -> Result<String, String> {
    let document = file_ops::absolute_path(&path)?;
    validate_document(&document)?;
    let executable = google_earth_executable().ok_or_else(|| {
        log::warn!("google_earth: open requested but no installation was found");
        "Google Earth is not installed — nothing was launched".to_string()
    })?;
    launch(&executable, &document)?;
    Ok(executable.to_string_lossy().into_owned())
}

/// A document Google Earth can open: a real file with a `.kml` or `.kmz` extension.
///
/// The extension check is part of the boundary, not a nicety: this command hands a path to a third
/// party program, and "a placemark document" is the only thing it should ever hand over.  Every
/// refusal is recorded before it is returned (Rule 8), so a launch that never happened leaves a
/// reason in the log as well as in the dialog.
fn validate_document(target: &Path) -> Result<(), String> {
    let metadata = fs::metadata(target).map_err(|err| {
        log::warn!("google_earth: {} is unreadable ({err})", target.display());
        format!("{} could not be read ({err})", target.display())
    })?;
    if !metadata.is_file() {
        log::warn!("google_earth: {} is not a file", target.display());
        return Err(format!("{} is not a file", target.display()));
    }
    let extension = target
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if extension != "kml" && extension != "kmz" {
        log::warn!(
            "google_earth: {} is not a .kml or .kmz document",
            target.display()
        );
        return Err(format!(
            "{} is not a .kml or .kmz document — Google Earth opens placemark files only",
            target.display()
        ));
    }
    Ok(())
}

/// Starts Google Earth with the document as its one argument.
///
/// `Command` starts the executable directly — no shell parses the path, so a space or a quote in a
/// route's name cannot become a second argument.  The child is deliberately not waited on: the
/// operator closes Google Earth when they are done with it.
fn launch(executable: &Path, document: &Path) -> Result<(), String> {
    match Command::new(executable).arg(document).spawn() {
        Ok(_child) => {
            log::info!(
                "google_earth: launched {} with {}",
                executable.display(),
                document.display()
            );
            Ok(())
        }
        Err(err) => {
            log::error!(
                "google_earth: {} could not be launched ({err})",
                executable.display()
            );
            Err(format!("{} could not be started ({err})", executable.display()))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::SystemTime;

    /// A unique scratch directory for one test, removed when the test ends.
    struct Scratch(PathBuf);

    impl Scratch {
        fn new(label: &str) -> Self {
            let unique = SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .map(|elapsed| elapsed.as_nanos())
                .unwrap_or(0);
            let path = std::env::temp_dir().join(format!("tmt-earth-{label}-{unique}"));
            fs::create_dir_all(&path).expect("scratch directory");
            Self(path)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            // Benign by construction: a temporary directory the OS would reclaim anyway, and a
            // failure to remove it cannot affect any assertion.
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    /// A probe over the given candidates and `PATH` entries, answering from `present`.
    fn probe(
        direct: &[PathBuf],
        path_dirs: &[PathBuf],
        names: &[&'static str],
        present: &[PathBuf],
    ) -> Option<PathBuf> {
        let probe = GoogleEarthProbe {
            direct: direct.to_vec(),
            path_dirs: path_dirs.to_vec(),
            names: names.to_vec(),
        };
        super::probe_google_earth(&probe, &|candidate| present.contains(&candidate.to_path_buf()))
    }

    /// The standard Windows install, built the way `platform_probe` builds the candidate.
    fn windows_install() -> PathBuf {
        Path::new("C:/Program Files")
            .join("Google")
            .join("Google Earth Pro")
            .join("client")
            .join("googleearth.exe")
    }

    #[test]
    fn the_standard_install_path_wins_over_path() {
        let install = windows_install();
        let on_path = Path::new("C:/tools").join("googleearth.exe");
        let found = probe(
            &[install.clone()],
            &[Path::new("C:/tools").to_path_buf()],
            &["googleearth.exe"],
            &[install.clone(), on_path],
        );
        assert_eq!(found, Some(install));
    }

    #[test]
    fn a_path_install_is_the_fallback() {
        let on_path = Path::new("C:/tools").join("googleearth.exe");
        let found = probe(
            &[windows_install()],
            &[Path::new("C:/tools").to_path_buf()],
            &["googleearth.exe"],
            &[on_path.clone()],
        );
        assert_eq!(found, Some(on_path));
    }

    #[test]
    fn nothing_installed_answers_none() {
        let found = probe(
            &[Path::new("D:/nowhere").join("googleearth.exe")],
            &[Path::new("C:/tools").to_path_buf()],
            &["googleearth.exe", "google-earth"],
            &[],
        );
        assert_eq!(found, None);
    }

    #[test]
    fn the_linux_launcher_names_are_probed_in_order() {
        let first = Path::new("/usr/bin").join("google-earth-pro");
        let second = Path::new("/usr/bin").join("google-earth");
        let found = probe(
            &[],
            &[Path::new("/usr/bin").to_path_buf()],
            &["google-earth-pro", "google-earth"],
            &[second.clone()],
        );
        assert_eq!(found, Some(second));
        let found_first = probe(
            &[],
            &[Path::new("/usr/bin").to_path_buf()],
            &["google-earth-pro", "google-earth"],
            &[first.clone(), Path::new("/usr/bin").join("google-earth")],
        );
        assert_eq!(found_first, Some(first));
    }

    #[test]
    fn only_a_real_kml_or_kmz_file_is_launchable() {
        let scratch = Scratch::new("document");
        let kml = scratch.path().join("route.kml");
        let kmz = scratch.path().join("route.KMZ");
        let text = scratch.path().join("route.txt");
        let folder = scratch.path().join("docs.kml");
        fs::write(&kml, b"<kml/>").expect("kml");
        fs::write(&kmz, b"PK").expect("kmz");
        fs::write(&text, b"not a placemark").expect("txt");
        fs::create_dir_all(&folder).expect("folder");

        assert!(validate_document(&kml).is_ok());
        assert!(validate_document(&kmz).is_ok(), "the check is case-insensitive");
        assert!(
            validate_document(&text).is_err(),
            "a .txt document is not a placemark document"
        );
        assert!(
            validate_document(&folder).is_err(),
            "a folder called .kml is not a file"
        );
        assert!(
            validate_document(&scratch.path().join("missing.kml")).is_err(),
            "a path that does not exist cannot be opened"
        );
    }
}


