// src-tauri/src/chart_acquire.rs
// Acquiring one catalog payload: resolve a manifest-relative source inside the manifest folder,
// copy it into the charts staging area, and verify what landed before anyone trusts it.
//
// Pure enough to test against a scratch directory (no Tauri, no SQL): the install pipeline in
// `chart_store.rs` owns the transaction and the rename; this module owns the three checks that
// decide whether a payload is allowed to reach that point:
//
//   * **Containment.**  `source_ref` is lexical-checked by `file_ops::safe_relative_path`, joined
//     to the picker-supplied manifest folder, canonicalised and required to stay inside it — a
//     hand-edited manifest cannot point a local install at a file elsewhere on the machine.
//
//   * **Size, then checksum.**  A stated byte count must match the copy; a stated SHA-256 must
//     match the computed one.  An absent checksum is recorded as unverified, never reported as
//     verified (Rule 8).
//
//   * **The copy is what gets validated.**  `ChartArchive::open` runs on the staged file, not the
//     source, so a file that changed mid-copy cannot be installed.

use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

use crate::chart_manifest::MAX_MANIFEST_BYTES;
use crate::db::flush_to_disk;
use crate::file_ops::safe_relative_path;

const HASH_CHUNK_BYTES: usize = 64 * 1024;

/// What verification measured, plus whether a manifest checksum was actually checked.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PayloadVerification {
    pub sha256: String,
    pub bytes: u64,
    pub checksum_verified: bool,
}

/// Reads a manifest file with a hard size ceiling and names the size when it refuses.
pub fn read_manifest_text(path: &Path) -> Result<String, String> {
    let metadata = fs::metadata(path)
        .map_err(|err| format!("the manifest {} could not be read ({err})", path.display()))?;
    if metadata.len() > MAX_MANIFEST_BYTES {
        return Err(format!(
            "the manifest is {} bytes — larger than the {} byte ceiling for a lightweight catalog",
            metadata.len(),
            MAX_MANIFEST_BYTES
        ));
    }
    fs::read_to_string(path)
        .map_err(|err| format!("the manifest {} is not readable UTF-8 text ({err})", path.display()))
}

/// Lowercase hex SHA-256 of a file, streamed in 64 KiB chunks.
pub fn sha256_file(path: &Path) -> Result<String, String> {
    let mut file = File::open(path)
        .map_err(|err| format!("{} could not be opened for checksum ({err})", path.display()))?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; HASH_CHUNK_BYTES];
    loop {
        let read = file
            .read(&mut buffer)
            .map_err(|err| format!("{} could not be read for checksum ({err})", path.display()))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(digest.len() * 2);
    for byte in digest {
        hex.push_str(&format!("{byte:02x}"));
    }
    Ok(hex)
}

/// Resolves a manifest-relative `source_ref` inside the manifest's own folder.
pub fn resolve_local_source(root: &Path, source_ref: &str) -> Result<PathBuf, String> {
    let relative = safe_relative_path(source_ref)
        .map_err(|err| format!("\"{source_ref}\" is not a safe relative path ({err})"))?;
    let root_canon = fs::canonicalize(root).map_err(|err| {
        format!(
            "the manifest folder {} could not be resolved ({err})",
            root.display()
        )
    })?;
    let candidate = root_canon.join(&relative);
    let resolved = fs::canonicalize(&candidate).map_err(|err| {
        format!("the payload \"{source_ref}\" could not be found beside the manifest ({err})")
    })?;
    if !resolved.starts_with(&root_canon) {
        return Err(format!("\"{source_ref}\" resolves outside the manifest folder"));
    }
    if !resolved.is_file() {
        return Err(format!("\"{source_ref}\" is not a file"));
    }
    Ok(resolved)
}

/// Checks the staged copy against the manifest's stated size and checksum.
pub fn verify_payload(
    path: &Path,
    expected_sha256: &str,
    expected_bytes: Option<u64>,
) -> Result<PayloadVerification, String> {
    let bytes = fs::metadata(path)
        .map_err(|err| format!("{} could not be measured ({err})", path.display()))?
        .len();
    if let Some(expected) = expected_bytes {
        if expected != bytes {
            return Err(format!(
                "the payload is {bytes} byte(s) but the manifest states {expected} byte(s)"
            ));
        }
    }
    let sha256 = sha256_file(path)?;
    let expected = expected_sha256.trim();
    let checksum_verified = if expected.is_empty() {
        false
    } else {
        if !sha256.eq_ignore_ascii_case(expected) {
            return Err(format!(
                "the payload checksum does not match the manifest (expected {expected}, measured {sha256})"
            ));
        }
        true
    };
    Ok(PayloadVerification {
        sha256,
        bytes,
        checksum_verified,
    })
}

/// Copies `source` into the staging path and flushes it; a failed copy removes its partial file.
pub fn stage_copy(source: &Path, staged: &Path) -> Result<(), String> {
    if let Some(parent) = staged.parent() {
        fs::create_dir_all(parent).map_err(|err| {
            format!(
                "the staging directory {} could not be created ({err})",
                parent.display()
            )
        })?;
    }
    if let Err(err) = fs::copy(source, staged) {
        remove_staged(staged);
        return Err(format!(
            "{} could not be copied into staging ({err})",
            source.display()
        ));
    }
    if let Err(err) = flush_to_disk(staged) {
        remove_staged(staged);
        return Err(format!(
            "the staged copy {} could not be flushed to disk ({err})",
            staged.display()
        ));
    }
    Ok(())
}

/// Best-effort removal of a staged file, recorded rather than swallowed silently.
pub fn remove_staged(path: &Path) {
    if !path.exists() {
        return;
    }
    match fs::remove_file(path) {
        Ok(()) => log::debug!("chart: removed the staged copy {}", path.display()),
        Err(err) => log::warn!(
            "chart: the staged copy {} could not be removed ({err})",
            path.display()
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    struct Scratch(PathBuf);

    impl Scratch {
        fn new(label: &str) -> Self {
            let unique = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|elapsed| elapsed.as_nanos())
                .unwrap_or(0);
            let path = std::env::temp_dir().join(format!("tmt-acq-{label}-{unique}"));
            fs::create_dir_all(&path).expect("scratch directory");
            Self(path)
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    const ABC_SHA256: &str = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

    #[test]
    fn sha256_matches_the_known_digest_of_abc() {
        let scratch = Scratch::new("hash");
        let file = scratch.0.join("abc.bin");
        fs::write(&file, b"abc").expect("write");
        assert_eq!(sha256_file(&file).expect("hash"), ABC_SHA256);
    }

    #[test]
    fn verification_checks_size_and_checksum_and_reports_an_absent_checksum_honestly() {
        let scratch = Scratch::new("verify");
        let file = scratch.0.join("abc.bin");
        fs::write(&file, b"abc").expect("write");

        let unverified = verify_payload(&file, "", Some(3)).expect("size matches");
        assert_eq!(unverified.sha256, ABC_SHA256);
        assert_eq!(unverified.bytes, 3);
        assert!(!unverified.checksum_verified, "no checksum stated is not verified");

        let verified = verify_payload(&file, ABC_SHA256, Some(3)).expect("checksum matches");
        assert!(verified.checksum_verified);

        let wrong_size = verify_payload(&file, ABC_SHA256, Some(4)).expect_err("size mismatch");
        assert!(wrong_size.contains("states 4 byte(s)"), "{wrong_size}");

        let wrong_hash = verify_payload(&file, &"0".repeat(64), None).expect_err("hash mismatch");
        assert!(wrong_hash.contains("checksum does not match"), "{wrong_hash}");
    }

    #[test]
    fn a_source_ref_is_resolved_inside_the_manifest_folder_only() {
        let scratch = Scratch::new("source");
        let payloads = scratch.0.join("payloads");
        fs::create_dir_all(&payloads).expect("payloads");
        let file = payloads.join("a.pmtiles");
        fs::write(&file, b"payload").expect("payload file");

        let resolved = resolve_local_source(&scratch.0, "payloads/a.pmtiles").expect("resolved");
        assert_eq!(resolved, fs::canonicalize(&file).expect("canonical"));

        assert!(resolve_local_source(&scratch.0, "../outside.pmtiles").is_err());
        assert!(resolve_local_source(&scratch.0, "payloads/missing.pmtiles").is_err());
    }

    #[test]
    fn staging_copies_and_flushes_and_a_missing_source_leaves_no_partial_file() {
        let scratch = Scratch::new("stage");
        let source = scratch.0.join("source.bin");
        fs::write(&source, b"payload").expect("write");
        let staged = scratch.0.join(".staging").join("copy.part");
        stage_copy(&source, &staged).expect("stage");
        assert_eq!(fs::read(&staged).expect("read back"), b"payload");

        let missing = scratch.0.join("absent.bin");
        let failed = scratch.0.join(".staging").join("failed.part");
        assert!(stage_copy(&missing, &failed).is_err());
        assert!(!failed.exists(), "a failed copy must not leave a partial file");
    }
}

