// src-tauri/src/chart_source.rs
// The chart-source adapter seam: one place that knows which catalog/inventory sources exist, what
// each can do, and how a source kind + payload form is validated.  Pure on purpose — no Tauri, no
// SQL, no filesystem, no network — so the vocabulary and the date/URL rules are unit-testable.
//
// Two adapters exist today:
//
//   * `local-file` — the operator-picked JSON manifest whose payloads sit beside it (Phase 13B).
//   * `noaa-enc`   — NOAA's public ENC Product Catalog; its payload is an S-57 exchange-set `.zip`
//                    (`payload_form = "s57-enc-zip"`), never a PMTiles archive.
//
// A future agency (CHS, UKHO, a custom mirror) adds an adapter here and a `source_kind` value; the
// catalog table stores `source_kind` as text with no SQL CHECK, so no rebuild is needed.

use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

use crate::chart_download::{CancelFlag, ChartDownloadProgress};
use crate::chart_inventory::{BundleRow, CatalogEntryRow, CatalogSourceRow};
use crate::chart_manifest::{PAYLOAD_FORMS, SOURCE_KINDS};

/// Everything an adapter needs while acquiring one entry's payload (progress + cancellation).
pub struct AcquireContext<'a> {
    pub charts_root: &'a Path,
    pub job_id: &'a str,
    pub entry_index: usize,
    pub entry_count: usize,
    pub cancel: &'a CancelFlag,
    pub emit: &'a dyn Fn(ChartDownloadProgress),
}

/// What a source adapter can do.  The modal renders its actions from these capabilities rather
/// than hardcoding an agency name.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SourceCapabilities {
    /// The adapter can pull and parse a catalog feed on explicit operator request.
    pub refresh_catalog: bool,
    /// The adapter can download a payload over the network.
    pub download_payload: bool,
}

/// The installable file an adapter resolved for one entry, with the identity to verify after the
/// file is copied into staging.
#[derive(Clone, Debug)]
pub struct ResolvedPayload {
    pub path: PathBuf,
    pub expected_sha256: String,
    pub expected_bytes: Option<u64>,
}

/// One catalog source implementation.  Payload methods have honest defaults so a source with no
/// downloader (a local manifest) needs only its identity and resolver.
pub trait ChartSourceAdapter: Send + Sync {
    fn id(&self) -> &'static str;
    fn display_name(&self) -> &'static str;
    fn capabilities(&self) -> SourceCapabilities;

    /// Acquires the entry's source payload into the managed cache when the source needs it.
    /// Returns the bundle record written for a remote acquisition, or `None` when nothing was
    /// downloaded (local-file reads beside the manifest).
    fn acquire_payload(
        &self,
        _source: &CatalogSourceRow,
        _entry: &CatalogEntryRow,
        _ctx: &AcquireContext<'_>,
    ) -> Result<Option<BundleRow>, String> {
        Ok(None)
    }

    /// Resolves the installable `.pmtiles` file for an entry (a manifest-relative payload for
    /// `local-file`, or the conversion receipt's archive for `noaa-enc`).
    fn resolve_installable(
        &self,
        _source: &CatalogSourceRow,
        _entry: &CatalogEntryRow,
        _charts_root: &Path,
    ) -> Result<ResolvedPayload, String> {
        Err(format!(
            "source \"{}\" has no installable payload resolver",
            self.id()
        ))
    }
}

pub struct LocalFileAdapter;

impl ChartSourceAdapter for LocalFileAdapter {
    fn id(&self) -> &'static str {
        "local-file"
    }

    fn display_name(&self) -> &'static str {
        "Local manifest"
    }

    fn capabilities(&self) -> SourceCapabilities {
        SourceCapabilities {
            refresh_catalog: false,
            download_payload: false,
        }
    }

    fn resolve_installable(
        &self,
        source: &CatalogSourceRow,
        entry: &CatalogEntryRow,
        _charts_root: &Path,
    ) -> Result<ResolvedPayload, String> {
        if source.source_root.trim().is_empty() {
            return Err(
                "the catalog has no source folder recorded — re-import the manifest".to_string(),
            );
        }
        let path =
            crate::chart_acquire::resolve_local_source(Path::new(&source.source_root), &entry.source_ref)?;
        Ok(ResolvedPayload {
            path,
            expected_sha256: entry.sha256.clone(),
            expected_bytes: entry.bytes,
        })
    }
}

pub struct NoaaEncAdapter;

impl ChartSourceAdapter for NoaaEncAdapter {
    fn id(&self) -> &'static str {
        "noaa-enc"
    }

    fn display_name(&self) -> &'static str {
        "NOAA ENC"
    }

    fn capabilities(&self) -> SourceCapabilities {
        SourceCapabilities {
            refresh_catalog: true,
            download_payload: true,
        }
    }

    fn acquire_payload(
        &self,
        source: &CatalogSourceRow,
        entry: &CatalogEntryRow,
        ctx: &AcquireContext<'_>,
    ) -> Result<Option<BundleRow>, String> {
        crate::chart_source_noaa::acquire_enc_bundle(source, entry, ctx).map(Some)
    }

    fn resolve_installable(
        &self,
        _source: &CatalogSourceRow,
        entry: &CatalogEntryRow,
        charts_root: &Path,
    ) -> Result<ResolvedPayload, String> {
        let (path, receipt) =
            crate::chart_acquire::resolve_converted_archive(charts_root, entry)?;
        Ok(ResolvedPayload {
            path,
            expected_sha256: receipt.archive_sha256,
            expected_bytes: Some(receipt.archive_bytes),
        })
    }
}

/// Every registered adapter, in display order.
pub static SOURCE_ADAPTERS: [&dyn ChartSourceAdapter; 3] = [
    &LocalFileAdapter,
    &NoaaEncAdapter,
    &OpenWatersAdapter,
];

/// The OpenWaters pre-baked NOAA ENC catalog (`chart_openwaters.rs`): a finished, immutable
/// `.pmtiles` per cell with a published size and SHA-256 — acquired into the source cache and
/// installed with no conversion boundary at all.
pub struct OpenWatersAdapter;

impl ChartSourceAdapter for OpenWatersAdapter {
    fn id(&self) -> &'static str {
        crate::chart_openwaters::OPENWATERS_SOURCE_ID
    }

    fn display_name(&self) -> &'static str {
        "OpenWaters NOAA ENC"
    }

    fn capabilities(&self) -> SourceCapabilities {
        SourceCapabilities {
            refresh_catalog: true,
            download_payload: true,
        }
    }

    fn acquire_payload(
        &self,
        source: &CatalogSourceRow,
        entry: &CatalogEntryRow,
        ctx: &AcquireContext<'_>,
    ) -> Result<Option<BundleRow>, String> {
        crate::chart_openwaters::acquire_payload(source, entry, ctx).map(Some)
    }

    fn resolve_installable(
        &self,
        _source: &CatalogSourceRow,
        entry: &CatalogEntryRow,
        charts_root: &Path,
    ) -> Result<ResolvedPayload, String> {
        crate::chart_openwaters::resolve_cached_payload(charts_root, entry)
    }
}

/// The adapter for a stored `source_kind`, when one is registered.
pub fn adapter_for(source_kind: &str) -> Option<&'static dyn ChartSourceAdapter> {
    SOURCE_ADAPTERS
        .iter()
        .copied()
        .find(|adapter| adapter.id() == source_kind)
}

/// Whether this build can acquire/install an entry with this source kind and payload form.
///
/// The three answers are deliberately distinct: an unknown source, a reserved `url`, and a known
/// adapter whose downloader is not enabled all get their own sentence.
pub fn source_support(source_kind: &str, payload_form: &str) -> Result<(), String> {
    if !PAYLOAD_FORMS.contains(&payload_form) {
        return Err(format!(
            "payload form \"{payload_form}\" is not recognised (expected {})",
            PAYLOAD_FORMS.join(", ")
        ));
    }
    let Some(adapter) = adapter_for(source_kind) else {
        if source_kind == "url" {
            return Err(
                "remote sources are not enabled in this build — place the payload beside the \
                 manifest (source kind \"url\" is reserved)"
                    .to_string(),
            );
        }
        return Err(format!(
            "source kind \"{source_kind}\" is not recognised (expected {})",
            SOURCE_KINDS.join(", ")
        ));
    };
    if payload_form == "s57-enc-zip" && adapter.id() != "noaa-enc" {
        return Err(format!(
            "source \"{}\" cannot deliver payload form \"s57-enc-zip\"",
            adapter.id()
        ));
    }
    if payload_form == "pmtiles" && adapter.id() == "noaa-enc" {
        return Err(
            "NOAA ENC entries carry an S-57 exchange set (s57-enc-zip), not a PMTiles archive"
                .to_string(),
        );
    }
    if adapter.id() != "local-file" && !adapter.capabilities().download_payload {
        return Err(format!(
            "source \"{}\" cannot download payloads in this build",
            adapter.id()
        ));
    }
    Ok(())
}

/// Hosts NOAA's ENC catalog and cell zips are allowed to name.  A tampered catalog must not be
/// able to point the downloader at another origin.
pub const NOAA_ENC_HOSTS: [&str; 2] = ["charts.noaa.gov", "www.charts.noaa.gov"];

/// Splits an `https://` URL into (lowercase host, path), refusing a query or fragment.
///
/// Hand-rolled on purpose: the only URLs this build parses are NOAA's, the rules are three lines,
/// and a parser with no hidden normalisation is easy to test.
pub fn https_host_and_path(url: &str) -> Result<(String, String), String> {
    let rest = url
        .strip_prefix("https://")
        .ok_or_else(|| "must start with https://".to_string())?;
    if rest.contains('?') || rest.contains('#') {
        return Err("must not carry a query or fragment".to_string());
    }
    let (host, path) = match rest.find('/') {
        Some(index) => (&rest[..index], &rest[index..]),
        None => (rest, ""),
    };
    if host.is_empty() || host.contains('@') || host.contains('\\') {
        return Err("has no valid host".to_string());
    }
    if path.contains('\\') || path.contains("..") {
        return Err("has an invalid path".to_string());
    }
    Ok((host.to_ascii_lowercase(), path.to_string()))
}

/// Whether a host may serve NOAA ENC catalog/cell data.
pub fn noaa_host_allowed(host: &str) -> bool {
    NOAA_ENC_HOSTS.contains(&host)
}

/// Days since 1970-01-01 for a proleptic Gregorian civil date (Howard Hinnant's algorithm).
fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = if year >= 0 { year } else { year - 399 } / 400;
    let year_of_era = year - era * 400;
    let day_of_year = (153 * (month + if month > 2 { -3 } else { 9 }) + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    era * 146_097 + day_of_era - 719_468
}

fn is_leap_year(year: i64) -> bool {
    (year % 4 == 0 && year % 100 != 0) || year % 400 == 0
}

fn days_in_month(year: i64, month: i64) -> i64 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if is_leap_year(year) => 29,
        2 => 28,
        _ => 0,
    }
}

/// Parses a strict `YYYY-MM-DD` date to UTC midnight epoch seconds.
pub fn civil_date_to_epoch_secs(text: &str) -> Result<i64, String> {
    let trimmed = text.trim();
    let parts: Vec<&str> = trimmed.split('-').collect();
    if parts.len() != 3 || parts[0].len() != 4 || parts[1].len() != 2 || parts[2].len() != 2 {
        return Err(format!("date \"{trimmed}\" is not YYYY-MM-DD"));
    }
    let year: i64 = parts[0]
        .parse()
        .map_err(|_| format!("date \"{trimmed}\" has an invalid year"))?;
    let month: i64 = parts[1]
        .parse()
        .map_err(|_| format!("date \"{trimmed}\" has an invalid month"))?;
    let day: i64 = parts[2]
        .parse()
        .map_err(|_| format!("date \"{trimmed}\" has an invalid day"))?;
    if !(1..=12).contains(&month) || day < 1 || day > days_in_month(year, month) {
        return Err(format!("date \"{trimmed}\" is not a real calendar date"));
    }
    Ok(days_from_civil(year, month, day) * 86_400)
}

/// Parses NOAA's `YYYY-MM-DDTHH:MM:SSZ` catalog timestamp to epoch seconds.
pub fn rfc3339_utc_to_epoch_secs(text: &str) -> Result<i64, String> {
    let trimmed = text.trim();
    let (date, time) = trimmed
        .split_once('T')
        .ok_or_else(|| format!("timestamp \"{trimmed}\" is not YYYY-MM-DDTHH:MM:SSZ"))?;
    let time = time
        .strip_suffix('Z')
        .ok_or_else(|| format!("timestamp \"{trimmed}\" must be UTC (end with Z)"))?;
    let time_parts: Vec<&str> = time.split(':').collect();
    if time_parts.len() != 3
        || time_parts[0].len() != 2
        || time_parts[1].len() != 2
        || time_parts[2].len() != 2
    {
        return Err(format!("timestamp \"{trimmed}\" has an invalid time"));
    }
    let hours: i64 = time_parts[0]
        .parse()
        .map_err(|_| format!("timestamp \"{trimmed}\" has an invalid hour"))?;
    let minutes: i64 = time_parts[1]
        .parse()
        .map_err(|_| format!("timestamp \"{trimmed}\" has an invalid minute"))?;
    let seconds: i64 = time_parts[2]
        .parse()
        .map_err(|_| format!("timestamp \"{trimmed}\" has an invalid second"))?;
    if hours > 23 || minutes > 59 || seconds > 59 {
        return Err(format!("timestamp \"{trimmed}\" is out of range"));
    }
    Ok(civil_date_to_epoch_secs(date)? + hours * 3600 + minutes * 60 + seconds)
}

/// A single safe path component for a managed folder name: ASCII alphanumeric plus `.`, `-`, `_`,
/// non-empty, at most 64 characters, and never `.`/`..`.
pub fn safe_component(value: &str) -> Result<String, String> {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.len() > 64 {
        return Err("a bundle folder component must be 1–64 characters".to_string());
    }
    if trimmed == "." || trimmed == ".." {
        return Err("a bundle folder component must not be a relative path".to_string());
    }
    if !trimmed
        .chars()
        .all(|ch| ch.is_ascii_alphanumeric() || ch == '.' || ch == '-' || ch == '_')
    {
        return Err(format!(
            "\"{trimmed}\" contains a character that is not safe in a folder name"
        ));
    }
    Ok(trimmed.to_string())
}

/// A deterministic, filesystem-safe key for an entry id: the id with unsafe characters replaced by
/// `_`, plus the first 8 hex characters of SHA-256(entry id) so two ids that sanitise alike cannot
/// collide.  The converter script computes the same key (`node:crypto`).
pub fn entry_key(entry_id: &str) -> Result<String, String> {
    if entry_id.trim().is_empty() || entry_id.len() > 128 {
        return Err("an entry id must be 1–128 characters to derive a file key".to_string());
    }
    let sanitised: String = entry_id
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '.' || ch == '-' || ch == '_' {
                ch
            } else {
                '_'
            }
        })
        .collect();
    let digest = Sha256::digest(entry_id.as_bytes());
    let mut suffix = String::with_capacity(8);
    for byte in digest.iter().take(4) {
        suffix.push_str(&format!("{byte:02x}"));
    }
    Ok(format!("{sanitised}_{suffix}"))
}

/// The managed inbox where a converted `.pmtiles` plus its receipt are read from.
pub fn converted_inbox(charts_root: &Path) -> PathBuf {
    charts_root.join("converted")
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn source_support_distinguishes_unknown_reserved_and_disabled() {
        assert!(source_support("local-file", "pmtiles").is_ok());
        let url = source_support("url", "pmtiles").expect_err("url is reserved");
        assert!(url.contains("reserved"), "{url}");
        let unknown = source_support("other", "pmtiles").expect_err("unknown source");
        assert!(unknown.contains("not recognised"), "{unknown}");
        let bad_form = source_support("local-file", "zip").expect_err("unknown form");
        assert!(bad_form.contains("payload form"), "{bad_form}");
        let mismatch = source_support("local-file", "s57-enc-zip").expect_err("form/source mismatch");
        assert!(mismatch.contains("cannot deliver"), "{mismatch}");
        assert!(source_support("noaa-enc", "s57-enc-zip").is_ok());
        let noaa_wrong_form = source_support("noaa-enc", "pmtiles").expect_err("noaa is not pmtiles");
        assert!(noaa_wrong_form.contains("S-57 exchange set"), "{noaa_wrong_form}");
    }

    #[test]
    fn entry_keys_and_components_are_deterministic_and_safe() {
        let key = entry_key("noaa-enc:US5HOUCH").expect("key");
        assert!(key.starts_with("noaa-enc_US5HOUCH_"));
        assert_eq!(key.len(), "noaa-enc_US5HOUCH_".len() + 8);
        assert_eq!(key, entry_key("noaa-enc:US5HOUCH").expect("same key"));
        assert_ne!(key, entry_key("noaa-enc:US5HOUCH2").expect("different key"));
        assert!(entry_key("").is_err());
        assert!(safe_component("6.0").is_ok());
        assert!(safe_component("..").is_err());
        assert!(safe_component("a/b").is_err());
        assert!(safe_component("").is_err());
    }

    #[test]
    fn https_urls_are_split_and_restricted() {
        let (host, path) =
            https_host_and_path("https://www.charts.noaa.gov/ENCs/US5HOUCH.zip").expect("url");
        assert_eq!(host, "www.charts.noaa.gov");
        assert_eq!(path, "/ENCs/US5HOUCH.zip");
        assert!(noaa_host_allowed(&host));

        assert!(https_host_and_path("http://www.charts.noaa.gov/ENCs/US5HOUCH.zip").is_err());
        let (evil_host, _) =
            https_host_and_path("https://evil.test/ENCs/US5HOUCH.zip").expect("parsed");
        assert!(!noaa_host_allowed(&evil_host));
        assert!(https_host_and_path("https://charts.noaa.gov/ENCs/a.zip?x=1").is_err());
        assert!(https_host_and_path("https://charts.noaa.gov/ENCs/../a.zip").is_err());
        assert!(https_host_and_path("https://user@charts.noaa.gov/a.zip").is_err());
    }

    #[test]
    fn dates_and_timestamps_convert_to_epoch_seconds() {
        assert_eq!(civil_date_to_epoch_secs("1970-01-01").expect("epoch"), 0);
        assert_eq!(
            civil_date_to_epoch_secs("2026-12-19").expect("date"),
            1_797_638_400
        );
        assert_eq!(
            rfc3339_utc_to_epoch_secs("2026-12-19T05:57:54Z").expect("timestamp"),
            1_797_638_400 + 5 * 3600 + 57 * 60 + 54
        );
        assert!(civil_date_to_epoch_secs("2025-02-29").is_err(), "2025 is not a leap year");
        assert!(civil_date_to_epoch_secs("2024-02-29").is_ok());
        assert!(rfc3339_utc_to_epoch_secs("2026-12-19T24:00:00Z").is_err());
        assert!(rfc3339_utc_to_epoch_secs("2026-12-19 05:57:54").is_err());
    }
}
