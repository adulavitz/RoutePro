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

use crate::chart_manifest::{PAYLOAD_FORMS, SOURCE_KINDS};

/// What a source adapter can do.  The modal renders its actions from these capabilities rather
/// than hardcoding an agency name.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SourceCapabilities {
    /// The adapter can pull and parse a catalog feed on explicit operator request.
    pub refresh_catalog: bool,
    /// The adapter can download a payload over the network.
    pub download_payload: bool,
}

/// One catalog source implementation.  The methods each adapter needs at execution time are added
/// alongside the code that calls them; this trait is the stable identity/capability contract.
pub trait ChartSourceAdapter: Send + Sync {
    fn id(&self) -> &'static str;
    fn display_name(&self) -> &'static str;
    fn capabilities(&self) -> SourceCapabilities;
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
            // Flipped true by the downloader; until then NOAA rows are catalogued and honestly
            // named as not installable.
            download_payload: false,
        }
    }
}

/// Every registered adapter, in display order.
pub static SOURCE_ADAPTERS: [&dyn ChartSourceAdapter; 2] = [&LocalFileAdapter, &NoaaEncAdapter];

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
    if !adapter.capabilities().download_payload && adapter.id() == "noaa-enc" {
        return Err(
            "NOAA ENC payload download is not enabled in this build — the catalog can be refreshed \
             and its rows are catalogued, not installed"
                .to_string(),
        );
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
        let disabled = source_support("noaa-enc", "s57-enc-zip").expect_err("catalog only in this build");
        assert!(disabled.contains("not enabled in this build"), "{disabled}");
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
