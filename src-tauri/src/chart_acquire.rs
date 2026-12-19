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

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::chart_inventory::CatalogEntryRow;
use crate::chart_manifest::MAX_MANIFEST_BYTES;
use crate::chart_source::{converted_inbox, entry_key};
use crate::db::flush_to_disk;
use crate::file_ops::safe_relative_path;

const HASH_CHUNK_BYTES: usize = 64 * 1024;
/// Ceiling for a conversion receipt JSON document.
pub const MAX_RECEIPT_BYTES: u64 = 64 * 1024;
/// Prefix of the "no converted archive yet" refusal — the store maps it to `pending_conversion`
/// rather than a failure (the S-57 bundle download itself succeeded).
pub const NO_RECEIPT_PREFIX: &str = "no converted tile archive";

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

/// The receipt written by `scripts/chart-pipeline/convert-enc.mjs` beside a converted `.pmtiles`.
///
/// It is the handoff across the S-57 conversion boundary: the app never runs GDAL, it verifies
/// what the pipeline produced and that it matches the catalog entry's identity.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct ConversionReceipt {
    pub schema_version: u32,
    pub entry_id: String,
    pub cell: String,
    pub revision: String,
    pub archive_sha256: String,
    pub archive_bytes: u64,
    #[serde(default)]
    pub cells: Vec<String>,
    pub built_epoch_secs: i64,
}

fn is_sha256_hex(value: &str) -> bool {
    value.len() == 64 && value.chars().all(|ch| ch.is_ascii_hexdigit())
}

/// Reads a receipt JSON document with a hard size ceiling.
pub fn read_receipt(path: &Path) -> Result<ConversionReceipt, String> {
    let metadata = fs::metadata(path)
        .map_err(|err| format!("the conversion receipt could not be read ({err})"))?;
    if metadata.len() > MAX_RECEIPT_BYTES {
        return Err(format!(
            "the conversion receipt is {} byte(s) — larger than the {MAX_RECEIPT_BYTES} byte ceiling",
            metadata.len()
        ));
    }
    let raw = fs::read_to_string(path)
        .map_err(|err| format!("the conversion receipt is not readable UTF-8 text ({err})"))?;
    serde_json::from_str(&raw)
        .map_err(|err| format!("the conversion receipt is not valid JSON ({err})"))
}

/// Validates a receipt against the catalog entry it claims to satisfy.
pub fn validate_receipt(receipt: &ConversionReceipt, entry: &CatalogEntryRow) -> Result<(), String> {
    if receipt.schema_version != 1 {
        return Err(format!(
            "unsupported conversion receipt schema_version {} — this build reads version 1",
            receipt.schema_version
        ));
    }
    if receipt.entry_id != entry.entry_id {
        return Err(format!(
            "the conversion receipt names entry \"{}\", not \"{}\"",
            receipt.entry_id, entry.entry_id
        ));
    }
    let expected_revision = entry.source_revision.trim();
    if !expected_revision.is_empty() && receipt.revision != expected_revision {
        return Err(format!(
            "the converted archive is for revision {} but the catalog lists {expected_revision} — rebuild it",
            receipt.revision
        ));
    }
    if let Some(cell) = entry.entry_id.strip_prefix("noaa-enc:") {
        let matches_cell = receipt.cell == cell || receipt.cells.iter().any(|value| value == cell);
        if !matches_cell {
            return Err(format!(
                "the conversion receipt does not include cell {cell} (it names \"{}\")",
                receipt.cell
            ));
        }
    }
    if receipt.archive_bytes == 0 {
        return Err("the conversion receipt states a zero archive size".to_string());
    }
    if !is_sha256_hex(&receipt.archive_sha256) {
        return Err(
            "the conversion receipt archive_sha256 must be 64 hexadecimal characters".to_string(),
        );
    }
    if receipt.built_epoch_secs < 0 {
        return Err("the conversion receipt built_epoch_secs must not be negative".to_string());
    }
    Ok(())
}

/// Resolves the converted `.pmtiles` for an entry from `<charts>/converted/<key>.{json,pmtiles}`,
/// validating the receipt identity and re-hashing the archive before handing its path back.
pub fn resolve_converted_archive(
    charts_root: &Path,
    entry: &CatalogEntryRow,
) -> Result<(PathBuf, ConversionReceipt), String> {
    let key = entry_key(&entry.entry_id)?;
    let inbox = converted_inbox(charts_root);
    let receipt_path = inbox.join(format!("{key}.json"));
    let archive_path = inbox.join(format!("{key}.pmtiles"));
    if !receipt_path.is_file() {
        let revision = if entry.source_revision.trim().is_empty() {
            "<revision>"
        } else {
            entry.source_revision.trim()
        };
        return Err(format!(
            "{NO_RECEIPT_PREFIX} for {} at revision {revision} — run scripts/chart-pipeline/convert-enc.mjs with --entry-id {} --revision {revision} into the converted inbox (see the Charts hint for the path)",
            entry.entry_id, entry.entry_id
        ));
    }
    let receipt = read_receipt(&receipt_path)?;
    validate_receipt(&receipt, entry)?;
    if !archive_path.is_file() {
        return Err(format!(
            "the conversion receipt for {} exists but its .pmtiles archive is missing",
            entry.entry_id
        ));
    }
    verify_payload(&archive_path, &receipt.archive_sha256, Some(receipt.archive_bytes))?;
    Ok((archive_path, receipt))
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
    fn receipt_entry() -> CatalogEntryRow {
        CatalogEntryRow {
            source_id: "noaa-enc".to_string(),
            entry_id: "noaa-enc:US5HOUCH".to_string(),
            kind: "s57-pmtiles".to_string(),
            title: "Houston".to_string(),
            region: "17".to_string(),
            states: vec!["TX".to_string()],
            scale_band: "harbour".to_string(),
            bounds: crate::chart::ChartBounds {
                min_longitude: -95.2,
                min_latitude: 29.4,
                max_longitude: -94.6,
                max_latitude: 29.9,
            },
            min_zoom: 9,
            max_zoom: 15,
            bytes: Some(1000),
            sha256: String::new(),
            source_kind: "noaa-enc".to_string(),
            source_ref: "https://www.charts.noaa.gov/ENCs/US5HOUCH.zip".to_string(),
            source_revision: "6.0".to_string(),
            source_updated_epoch_secs: 0,
            source_status: "Active".to_string(),
            payload_form: "s57-enc-zip".to_string(),
            catalog_issued_epoch_secs: 100,
        }
    }

    #[test]
    fn a_conversion_receipt_must_match_the_entry_and_the_archive_hash() {
        let scratch = Scratch::new("receipt");
        let charts = scratch.0.join("charts");
        let inbox = charts.join("converted");
        fs::create_dir_all(&inbox).expect("inbox");
        let entry = receipt_entry();
        let key = entry_key(&entry.entry_id).expect("key");
        let archive_path = inbox.join(format!("{key}.pmtiles"));
        fs::write(&archive_path, b"archive-bytes").expect("archive");
        let sha = sha256_file(&archive_path).expect("sha");
        let bytes = fs::metadata(&archive_path).expect("meta").len();
        let mut receipt = ConversionReceipt {
            schema_version: 1,
            entry_id: entry.entry_id.clone(),
            cell: "US5HOUCH".to_string(),
            revision: "6.0".to_string(),
            archive_sha256: sha,
            archive_bytes: bytes,
            cells: vec!["US5HOUCH".to_string()],
            built_epoch_secs: 100,
        };
        validate_receipt(&receipt, &entry).expect("valid receipt");
        let receipt_path = inbox.join(format!("{key}.json"));
        fs::write(&receipt_path, serde_json::to_string(&receipt).expect("json")).expect("receipt");
        let (resolved, read_back) = resolve_converted_archive(&charts, &entry).expect("resolved");
        assert_eq!(resolved, archive_path);
        assert_eq!(read_back, receipt);

        receipt.revision = "5.0".to_string();
        assert!(validate_receipt(&receipt, &entry).is_err(), "stale revision refused");
        receipt.revision = "6.0".to_string();
        receipt.archive_sha256 = "0".repeat(64);
        assert!(validate_receipt(&receipt, &entry).is_ok());
        fs::write(&receipt_path, serde_json::to_string(&receipt).expect("json")).expect("receipt");
        let err = resolve_converted_archive(&charts, &entry).expect_err("hash mismatch");
        assert!(err.contains("checksum does not match"), "{err}");
    }
}

