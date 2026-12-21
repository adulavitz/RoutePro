// src-tauri/src/chart_catalog.rs
// The catalog's view model and its pure derivations: age, install state, filtering and the
// dry-run install plan.  No Tauri, no SQL, no filesystem — the rows come from
// `chart_inventory.rs`, and `chart_catalog_api.rs` turns these records into commands.
//
// Two honesty rules decide most of this file:
//
//   * **Never a fabricated value.**  An unstated size is `null`; an unstated issue date is 0 and
//     answers `age_days: null`; `update-available` needs BOTH a manifest checksum and a stored
//     checksum to differ (otherwise the state is simply `installed`).
//
//   * **The dry-run is the same computation the install follows.**  `plan_install` and the store
//     share `install_state_for`, so the summary an operator reviews cannot disagree with what the
//     install then does.

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::chart::ChartBounds;
use crate::chart_inventory::{
    ArchiveRow, CatalogEntryRow, CatalogSnapshot, CatalogSourceRow, ConversionFailureRow,
};
use crate::chart_manifest::installability;
use crate::chart_source::{adapter_for, source_support, SOURCE_ADAPTERS};

/// One catalog source's identity as the UI sees it — drives the header actions and filters.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ChartCatalogSourceInfo {
    pub source_id: String,
    pub display_name: String,
    pub catalog_id: String,
    pub title: String,
    pub issued_epoch_secs: i64,
    pub retrieved_epoch_secs: i64,
    pub source_file_name: String,
    pub entry_count: usize,
    /// The adapter can pull/parse a catalog feed on explicit operator request.
    pub refreshable: bool,
}

/// The result of one catalog import / refresh — the source's own identity only.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ChartCatalogSummary {
    pub source_id: String,
    pub catalog_id: String,
    pub title: String,
    pub issued_epoch_secs: i64,
    pub retrieved_epoch_secs: i64,
    pub source_file_name: String,
    pub entry_count: usize,
}

/// The filter the catalog view accepts; every field optional, values bound by the caller's choice.
#[derive(Deserialize, Clone, Debug, Default, PartialEq)]
pub struct ChartCatalogFilter {
    pub region: Option<String>,
    /// Matches one of the entry's state codes (case-insensitive, e.g. `TX`).
    pub state: Option<String>,
    pub scale_band: Option<String>,
    /// One of `KNOWN_KINDS` (the chart content class).
    pub kind: Option<String>,
    /// One of `SOURCE_KINDS` (`local-file`, `noaa-enc`).
    pub source_id: Option<String>,
    /// `all` (default) | `installed` | `not-installed`.
    pub install_status: Option<String>,
    pub stale_only: Option<bool>,
    /// Intersects the entry's bounding box (the map view captured by the operator).
    pub bounds: Option<ChartBounds>,
}

/// One catalog entry as the UI sees it, joined against the inventory.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ChartCatalogEntryInfo {
    pub entry_id: String,
    pub source_id: String,
    pub kind: String,
    pub kind_installable: bool,
    pub kind_reason: Option<String>,
    /// Whether this build can acquire/install the entry's source kind + payload form.
    pub source_supported: bool,
    pub source_reason: Option<String>,
    pub title: String,
    pub region: String,
    /// US state / area codes carried by the source.
    pub states: Vec<String>,
    pub scale_band: String,
    pub bounds: ChartBounds,
    pub min_zoom: u8,
    pub max_zoom: u8,
    /// `null` when the manifest did not state a size.
    pub bytes: Option<u64>,
    pub has_checksum: bool,
    pub source_kind: String,
    pub payload_form: String,
    pub source_revision: String,
    pub source_updated_epoch_secs: i64,
    pub source_status: String,
    pub catalog_issued_epoch_secs: i64,
    /// `null` when no issue date was recorded (never a computed 0-day age).
    pub age_days: Option<i64>,
    /// Age-based staleness only (`stale_state`): the catalog issue date is older than the enabled
    /// threshold.  A newer published edition is `install_state == "update-available"` — a separate
    /// fact from a different source (checksum / adapter revision), never conflated with age.
    pub stale: bool,
    /// `not-installed` | `installed` | `update-available`.
    pub install_state: String,
    /// `not-required` | `not-downloaded` | `downloaded` | `stale` (the source bundle cache).
    pub download_state: String,
    /// `not-required` | `pending` | `ready` (a matching converted `.pmtiles` receipt).
    pub conversion_state: String,
    /// What a finished update bisect learned about this cell at its current revision (V007), or
    /// `null`.  An `unconvertible-base` entry is not planned for conversion again.
    pub conversion_failure: Option<ChartConversionFailureInfo>,
    pub installed_archive_id: Option<String>,
    pub installed_epoch_secs: Option<i64>,
    pub installed_is_active: bool,
}

/// A recorded conversion verdict for one cell — `ConversionFailureRow` in `chart_inventory.rs`
/// (V007), joined to the entry by its catalog revision.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ChartConversionFailureInfo {
    /// `unconvertible-base` | `bad-update` | `transient` | `inconclusive`.
    pub state: String,
    pub bad_update: String,
    pub last_good: String,
    pub reason: String,
    pub timed_out: bool,
    /// Parked in the Plan B holding pen: the pipeline planner skips the cell until it is released.
    pub holding_pen: bool,
    pub detected_epoch_secs: i64,
}

/// What the store knows about acquired bundles, converted receipts and recorded verdicts for this
/// view/plan.
#[derive(Default, Clone, Debug)]
pub struct CatalogAvailability {
    /// Entry ids whose acquired bundle matches the catalog revision.
    pub bundle_current: HashSet<String>,
    /// Entry ids with any acquired bundle recorded (current or stale).
    pub bundles_present: HashSet<String>,
    /// Entry ids with a conversion receipt whose revision matches the catalog entry.
    pub conversion_ready: HashSet<String>,
    /// Recorded bisect verdicts, keyed by entry id (the revision is matched in `build_view`).
    pub conversion_failures: HashMap<String, ConversionFailureRow>,
}

/// Distinct facet values for the filter controls (computed over the unfiltered catalog).
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct ChartCatalogFacets {
    pub regions: Vec<String>,
    pub scale_bands: Vec<String>,
    pub states: Vec<String>,
    pub kinds: Vec<String>,
}

/// Everything one catalog query answers, including the clock and threshold the ages used.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ChartCatalogView {
    pub sources: Vec<ChartCatalogSourceInfo>,
    pub entries: Vec<ChartCatalogEntryInfo>,
    pub facets: ChartCatalogFacets,
    pub stale_after_days: i64,
    pub now_epoch_secs: i64,
}

/// One catalog entry that installing would overwrite (a selected row whose entry already has an
/// installed archive).
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ChartInstallOverwrite {
    pub entry_id: String,
    pub title: String,
    pub existing_archive_id: String,
    pub existing_title: String,
    /// `update` (revision/checksum differs) or `reinstall` (same identity, explicit overwrite).
    pub reason: String,
}

/// One requested entry that will not be installed, with the reason.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ChartInstallSkip {
    pub entry_id: String,
    pub title: String,
    pub archive_id: String,
    pub reason: String,
}

/// One blocked or failed entry, with the reason.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ChartInstallRefusal {
    pub entry_id: String,
    pub title: String,
    pub reason: String,
}

/// The dry-run summary for a selection — never writes anything.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ChartInstallPlan {
    pub requested: usize,
    /// Requested entries that pass the kind/source checks (installed or not).
    pub installable: usize,
    /// Entries that would be installed/overwritten in this run.
    pub install_count: usize,
    /// Entries whose source bundle would be downloaded first.
    pub download_count: usize,
    /// Selected remote entries that would download but have no matching converted PMTiles yet.
    pub conversion_pending: Vec<ChartInstallRefusal>,
    /// Sum of stated sizes for entries that would download or install locally; `null` when none.
    pub approx_bytes: Option<u64>,
    pub bytes_known_entries: usize,
    pub bytes_unknown_entries: usize,
    pub overwrites: Vec<ChartInstallOverwrite>,
    pub blocked: Vec<ChartInstallRefusal>,
}

/// One entry that was installed (or overwritten) by a run.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ChartInstalledEntry {
    pub entry_id: String,
    pub archive_id: String,
    pub title: String,
    pub activated: bool,
    pub overwrote: bool,
}

/// The result of one multi-entry install run — partial success is reported per entry.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ChartInstallOutcome {
    pub installed: Vec<ChartInstalledEntry>,
    pub skipped: Vec<ChartInstallSkip>,
    pub failed: Vec<ChartInstallRefusal>,
    /// Remote entries whose bundle was acquired but whose converted PMTiles is not ready yet.
    pub pending_conversion: Vec<ChartInstallRefusal>,
    /// Entries abandoned because the operator cancelled the job.
    pub cancelled: Vec<ChartInstallSkip>,
    pub active_archive_id: Option<String>,
    /// Entry ids this run leaves purge-eligible: failed, skipped or cancelled — never installed and
    /// never `pending_conversion` (those still need their source bundle).
    pub purge_eligible: Vec<String>,
}

/// Whole days since an issue date, or `None` when no date was recorded (0 = not recorded).
///
/// A date in the future yields a negative age rather than being hidden: clock skew or a
/// mistaken manifest is worth showing, not silently clamping to zero.
pub fn age_days(issued_epoch_secs: i64, now_epoch_secs: i64) -> Option<i64> {
    if issued_epoch_secs <= 0 {
        return None;
    }
    Some((now_epoch_secs - issued_epoch_secs).div_euclid(86_400))
}

/// Whether an age counts as stale against a threshold — **the** definition of `stale`.
///
/// Stale is age-only: the catalog issue date is more than `threshold_days` old.  A newer
/// published edition is `install_state_for`'s `update-available` (checksum or revision drift),
/// a separate fact; the two are never merged.  `0` disables the flag, an unrecorded issue date
/// (`None`) is never stale, and the boundary is strictly greater than (`age == threshold` is not
/// stale).  Shared by the `stale_only` filter and the published `stale` field so Rust and the UI
/// cannot drift.
pub fn stale_state(age_days: Option<i64>, threshold_days: i64) -> bool {
    matches!(age_days, Some(days) if threshold_days > 0 && days > threshold_days)
}

/// Whether an entry is installed, an update is available, or nothing is installed for it.
///
/// Two identity signals, both honest: a checksum pair when both sides carry a hash (local
/// manifests), otherwise the adapter revision when both sides carry one (NOAA `edtn.updn`).  When
/// neither side has a comparable identity the entry is simply `installed` — never invent a diff.
pub fn install_state_for(entry: &CatalogEntryRow, installed: Option<&ArchiveRow>) -> &'static str {
    match installed {
        None => "not-installed",
        Some(row) => {
            let manifest_hash = entry.sha256.trim();
            let stored_hash = row.payload_sha256.trim();
            if !manifest_hash.is_empty()
                && !stored_hash.is_empty()
                && !manifest_hash.eq_ignore_ascii_case(stored_hash)
            {
                return "update-available";
            }
            let entry_revision = entry.source_revision.trim();
            let stored_revision = row.source_revision.trim();
            if !entry_revision.is_empty()
                && !stored_revision.is_empty()
                && !entry_revision.eq_ignore_ascii_case(stored_revision)
            {
                return "update-available";
            }
            "installed"
        }
    }
}

/// The summary record for one catalog source after an import/refresh.
pub fn summary_from(source: &CatalogSourceRow, entry_count: usize) -> ChartCatalogSummary {
    ChartCatalogSummary {
        source_id: source.source_id.clone(),
        catalog_id: source.catalog_id.clone(),
        title: source.title.clone(),
        issued_epoch_secs: source.issued_epoch_secs,
        retrieved_epoch_secs: source.retrieved_epoch_secs,
        source_file_name: source.source_file_name.clone(),
        entry_count,
    }
}

fn bounds_intersect(a: &ChartBounds, b: &ChartBounds) -> bool {
    a.min_longitude <= b.max_longitude
        && a.max_longitude >= b.min_longitude
        && a.min_latitude <= b.max_latitude
        && a.max_latitude >= b.min_latitude
}

fn distinct_sorted(values: impl Iterator<Item = String>) -> Vec<String> {
    let set: HashSet<String> = values.filter(|value| !value.is_empty()).collect();
    let mut list: Vec<String> = set.into_iter().collect();
    list.sort_by(|a, b| a.to_lowercase().cmp(&b.to_lowercase()).then_with(|| a.cmp(b)));
    list
}

/// The catalog sources the UI sees: every registered adapter (so a refreshable source such as
/// `noaa-enc` can be checked before its first catalog row exists) merged with any stored source
/// row, plus stored rows whose adapter is unknown so nothing disappears silently.
fn registered_sources(snapshot: Option<&CatalogSnapshot>) -> Vec<ChartCatalogSourceInfo> {
    let snapshot_sources: &[CatalogSourceRow] = snapshot
        .map(|value| value.sources.as_slice())
        .unwrap_or(&[]);
    let count_entries = |source_id: &str| -> usize {
        snapshot
            .map(|value| {
                value
                    .entries
                    .iter()
                    .filter(|entry| entry.source_id == source_id)
                    .count()
            })
            .unwrap_or(0)
    };
    let mut sources: Vec<ChartCatalogSourceInfo> = Vec::new();
    for adapter in SOURCE_ADAPTERS.iter().copied() {
        let row = snapshot_sources
            .iter()
            .find(|row| row.source_id == adapter.id());
        sources.push(ChartCatalogSourceInfo {
            source_id: adapter.id().to_string(),
            display_name: adapter.display_name().to_string(),
            catalog_id: row.map(|value| value.catalog_id.clone()).unwrap_or_default(),
            title: row.map(|value| value.title.clone()).unwrap_or_default(),
            issued_epoch_secs: row.map(|value| value.issued_epoch_secs).unwrap_or(0),
            retrieved_epoch_secs: row.map(|value| value.retrieved_epoch_secs).unwrap_or(0),
            source_file_name: row
                .map(|value| value.source_file_name.clone())
                .unwrap_or_default(),
            entry_count: count_entries(adapter.id()),
            refreshable: adapter.capabilities().refresh_catalog,
        });
    }
    for row in snapshot_sources {
        if adapter_for(&row.source_id).is_some() {
            continue;
        }
        sources.push(ChartCatalogSourceInfo {
            source_id: row.source_id.clone(),
            display_name: row.source_id.clone(),
            catalog_id: row.catalog_id.clone(),
            title: row.title.clone(),
            issued_epoch_secs: row.issued_epoch_secs,
            retrieved_epoch_secs: row.retrieved_epoch_secs,
            source_file_name: row.source_file_name.clone(),
            entry_count: count_entries(&row.source_id),
            refreshable: false,
        });
    }
    sources
}

/// Builds one catalog view: facets from the whole catalog, rows filtered by the operator's choices.
pub fn build_view(
    snapshot: Option<CatalogSnapshot>,
    archives: &[ArchiveRow],
    availability: &CatalogAvailability,
    filter: &ChartCatalogFilter,
    stale_after_days: i64,
    now_epoch_secs: i64,
) -> Result<ChartCatalogView, String> {
    if stale_after_days < 0 {
        return Err("the staleness threshold cannot be negative".to_string());
    }
    let status = filter.install_status.as_deref().unwrap_or("all").trim();
    if !matches!(status, "all" | "installed" | "not-installed") {
        return Err(format!(
            "install_status \"{status}\" is not one of all, installed, not-installed"
        ));
    }
    if filter.stale_only.unwrap_or(false) && stale_after_days == 0 {
        return Err("stale-only filtering needs a staleness threshold above 0".to_string());
    }
    let Some(snapshot) = snapshot else {
        return Ok(ChartCatalogView {
            sources: registered_sources(None),
            entries: Vec::new(),
            facets: ChartCatalogFacets::default(),
            stale_after_days,
            now_epoch_secs,
        });
    };
    let facets = ChartCatalogFacets {
        regions: distinct_sorted(snapshot.entries.iter().map(|entry| entry.region.clone())),
        scale_bands: distinct_sorted(
            snapshot
                .entries
                .iter()
                .map(|entry| entry.scale_band.clone()),
        ),
        states: distinct_sorted(
            snapshot
                .entries
                .iter()
                .flat_map(|entry| entry.states.iter().cloned()),
        ),
        kinds: distinct_sorted(snapshot.entries.iter().map(|entry| entry.kind.clone())),
    };
    let sources = registered_sources(Some(&snapshot));

    let text_filter = |value: Option<&str>| -> Option<String> {
        value
            .map(str::trim)
            .filter(|trimmed| !trimmed.is_empty())
            .map(str::to_string)
    };
    let region_filter = text_filter(filter.region.as_deref());
    let state_filter = text_filter(filter.state.as_deref()).map(|value| value.to_ascii_uppercase());
    let scale_filter = text_filter(filter.scale_band.as_deref());
    let kind_filter = text_filter(filter.kind.as_deref());
    let source_filter = text_filter(filter.source_id.as_deref());

    let mut entries = Vec::new();
    for entry in &snapshot.entries {
        if region_filter
            .as_deref()
            .is_some_and(|region| entry.region != region)
        {
            continue;
        }
        if state_filter.as_ref().is_some_and(|state| {
            !entry
                .states
                .iter()
                .any(|value| value.eq_ignore_ascii_case(state))
        }) {
            continue;
        }
        if scale_filter
            .as_deref()
            .is_some_and(|band| entry.scale_band != band)
        {
            continue;
        }
        if kind_filter
            .as_deref()
            .is_some_and(|kind| entry.kind != kind)
        {
            continue;
        }
        if source_filter
            .as_ref()
            .is_some_and(|source| &entry.source_id != source)
        {
            continue;
        }
        if filter
            .bounds
            .as_ref()
            .is_some_and(|view| !bounds_intersect(&entry.bounds, view))
        {
            continue;
        }
        let installed = archives
            .iter()
            .find(|row| !entry.entry_id.is_empty() && row.catalog_entry_id == entry.entry_id);
        let state = install_state_for(entry, installed);
        if status == "installed" && state == "not-installed" {
            continue;
        }
        if status == "not-installed" && state != "not-installed" {
            continue;
        }
        let age = age_days(entry.catalog_issued_epoch_secs, now_epoch_secs);
        let stale = stale_state(age, stale_after_days);
        if filter.stale_only.unwrap_or(false) && !stale {
            continue;
        }
        let kind_reason = installability(&entry.kind).err();
        let source_reason = source_support(&entry.source_kind, &entry.payload_form).err();
        let is_remote = entry.source_kind != "local-file";
        let download_state = if !is_remote {
            "not-required"
        } else if availability.bundle_current.contains(&entry.entry_id) {
            "downloaded"
        } else if availability.bundles_present.contains(&entry.entry_id) {
            "stale"
        } else {
            "not-downloaded"
        };
        let conversion_state = if !is_remote || entry.payload_form != "s57-enc-zip" {
            "not-required"
        } else if availability.conversion_ready.contains(&entry.entry_id) {
            "ready"
        } else {
            "pending"
        };
        let conversion_failure = availability
            .conversion_failures
            .get(&entry.entry_id)
            .filter(|row| row.revision.trim() == entry.source_revision.trim())
            .map(|row| ChartConversionFailureInfo {
                state: row.state.clone(),
                bad_update: row.bad_update.clone(),
                last_good: row.last_good.clone(),
                reason: row.reason.clone(),
                timed_out: row.timed_out,
                holding_pen: row.holding_pen,
                detected_epoch_secs: row.detected_epoch_secs,
            });
        entries.push(ChartCatalogEntryInfo {
            entry_id: entry.entry_id.clone(),
            source_id: entry.source_id.clone(),
            kind: entry.kind.clone(),
            kind_installable: kind_reason.is_none(),
            kind_reason,
            source_supported: source_reason.is_none(),
            source_reason,
            title: entry.title.clone(),
            region: entry.region.clone(),
            states: entry.states.clone(),
            scale_band: entry.scale_band.clone(),
            bounds: entry.bounds.clone(),
            min_zoom: entry.min_zoom,
            max_zoom: entry.max_zoom,
            bytes: entry.bytes,
            has_checksum: !entry.sha256.trim().is_empty(),
            source_kind: entry.source_kind.clone(),
            payload_form: entry.payload_form.clone(),
            source_revision: entry.source_revision.clone(),
            source_updated_epoch_secs: entry.source_updated_epoch_secs,
            source_status: entry.source_status.clone(),
            catalog_issued_epoch_secs: entry.catalog_issued_epoch_secs,
            age_days: age,
            stale,
            install_state: state.to_string(),
            download_state: download_state.to_string(),
            conversion_state: conversion_state.to_string(),
            conversion_failure,
            installed_archive_id: installed.map(|row| row.archive_id.clone()),
            installed_epoch_secs: installed.map(|row| row.installed_epoch_secs),
            installed_is_active: installed.is_some_and(|row| row.is_active),
        });
    }
    Ok(ChartCatalogView {
        sources,
        entries,
        facets,
        stale_after_days,
        now_epoch_secs,
    })
}

/// The dry-run summary for a selection — the same classification the install then follows.
///
/// Selecting a row that is already installed is an explicit **overwrite** (`reinstall` when the
/// identity matches, `update` when it differs).  A remote (`noaa-enc`) entry whose conversion
/// receipt is not ready is classified as `conversion_pending` — it still downloads its source
/// bundle, and the outcome says so per entry instead of silently skipping it.
pub fn plan_install(
    entries: &[CatalogEntryRow],
    archives: &[ArchiveRow],
    entry_ids: &[String],
    availability: &CatalogAvailability,
) -> ChartInstallPlan {
    let mut seen: HashSet<String> = HashSet::new();
    let mut requested = 0_usize;
    let mut installable = 0_usize;
    let mut install_count = 0_usize;
    let mut download_count = 0_usize;
    let mut bytes_sum = 0_u64;
    let mut bytes_known = 0_usize;
    let mut bytes_unknown = 0_usize;
    let mut overwrites = Vec::new();
    let mut conversion_pending = Vec::new();
    let mut blocked = Vec::new();

    for entry_id in entry_ids {
        if !seen.insert(entry_id.clone()) {
            continue;
        }
        requested += 1;
        let Some(entry) = entries.iter().find(|entry| &entry.entry_id == entry_id) else {
            blocked.push(ChartInstallRefusal {
                entry_id: entry_id.clone(),
                title: String::new(),
                reason: format!("entry \"{entry_id}\" is not in the imported catalog"),
            });
            continue;
        };
        if let Err(reason) = installability(&entry.kind) {
            blocked.push(ChartInstallRefusal {
                entry_id: entry.entry_id.clone(),
                title: entry.title.clone(),
                reason,
            });
            continue;
        }
        if let Err(reason) = source_support(&entry.source_kind, &entry.payload_form) {
            blocked.push(ChartInstallRefusal {
                entry_id: entry.entry_id.clone(),
                title: entry.title.clone(),
                reason,
            });
            continue;
        }
        installable += 1;
        let installed = archives
            .iter()
            .find(|row| row.catalog_entry_id == entry.entry_id);
        if let Some(row) = installed {
            let reason = if install_state_for(entry, Some(row)) == "update-available" {
                "update"
            } else {
                "reinstall"
            };
            overwrites.push(ChartInstallOverwrite {
                entry_id: entry.entry_id.clone(),
                title: entry.title.clone(),
                existing_archive_id: row.archive_id.clone(),
                existing_title: row.title.clone(),
                reason: reason.to_string(),
            });
        }
        let is_remote = entry.source_kind != "local-file";
        // Only an S-57 exchange-set zip needs the conversion step; a remote entry that already
        // delivers a finished `.pmtiles` (the OpenWaters catalog) is installed directly.
        let conversion_required = entry.payload_form == "s57-enc-zip";
        let bundle_current =
            !is_remote || availability.bundle_current.contains(&entry.entry_id);
        let conversion_ready = !is_remote
            || !conversion_required
            || availability.conversion_ready.contains(&entry.entry_id);
        if is_remote && !bundle_current {
            download_count += 1;
        }
        let revision_label = if entry.source_revision.trim().is_empty() {
            "unversioned"
        } else {
            entry.source_revision.trim()
        };
        if !conversion_ready {
            conversion_pending.push(ChartInstallRefusal {
                entry_id: entry.entry_id.clone(),
                title: entry.title.clone(),
                reason: format!(
                    "the S-57 bundle will be downloaded, but no converted PMTiles for revision {revision_label} exists yet — run scripts/chart-pipeline/convert-enc.mjs for this entry",
                ),
            });
        } else {
            install_count += 1;
        }
        let counts_bytes = if is_remote { !bundle_current } else { true };
        if counts_bytes {
            match entry.bytes {
                Some(bytes) => {
                    bytes_sum += bytes;
                    bytes_known += 1;
                }
                None => bytes_unknown += 1,
            }
        }
    }

    ChartInstallPlan {
        requested,
        installable,
        install_count,
        download_count,
        conversion_pending,
        approx_bytes: if bytes_known > 0 { Some(bytes_sum) } else { None },
        bytes_known_entries: bytes_known,
        bytes_unknown_entries: bytes_unknown,
        overwrites,
        blocked,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chart_inventory::CatalogSourceRow;

    const NOW: i64 = 1_800_000_000;
    const DAY: i64 = 86_400;

    fn entry(id: &str, kind: &str) -> CatalogEntryRow {
        CatalogEntryRow {
            source_id: "local-file".to_string(),
            entry_id: id.to_string(),
            kind: kind.to_string(),
            title: format!("Chart {id}"),
            region: "West".to_string(),
            states: vec!["CA".to_string()],
            scale_band: "harbour".to_string(),
            bounds: ChartBounds {
                min_longitude: -119.1,
                min_latitude: 33.3,
                max_longitude: -118.8,
                max_latitude: 33.6,
            },
            min_zoom: 9,
            max_zoom: 15,
            bytes: Some(1000),
            sha256: String::new(),
            source_kind: "local-file".to_string(),
            source_ref: format!("payloads/{id}.pmtiles"),
            source_revision: String::new(),
            source_updated_epoch_secs: 0,
            source_status: String::new(),
            payload_form: "pmtiles".to_string(),
            catalog_issued_epoch_secs: NOW - 30 * DAY,
        }
    }

    fn archive(id: &str, entry_id: &str) -> ArchiveRow {
        ArchiveRow {
            archive_id: id.to_string(),
            kind: "s57-pmtiles".to_string(),
            file_name: format!("chart-{id}.pmtiles"),
            title: format!("Installed {id}"),
            catalog_entry_id: entry_id.to_string(),
            catalog_issued_epoch_secs: NOW - 30 * DAY,
            installed_epoch_secs: NOW - 10 * DAY,
            bytes: 1000,
            payload_sha256: String::new(),
            min_zoom: 9,
            max_zoom: 15,
            bounds: entry("x", "s57-pmtiles").bounds,
            is_active: false,
            source_revision: String::new(),
            band: String::new(),
        }
    }

    fn snapshot(entries: Vec<CatalogEntryRow>) -> CatalogSnapshot {
        CatalogSnapshot {
            sources: vec![CatalogSourceRow {
                source_id: "local-file".to_string(),
                catalog_id: "cat".to_string(),
                title: "Catalog".to_string(),
                issued_epoch_secs: NOW - 30 * DAY,
                retrieved_epoch_secs: NOW - DAY,
                source_file_name: "catalog.json".to_string(),
                source_root: "/tmp/catalog".to_string(),
                source_url: String::new(),
            }],
            entries,
        }
    }

    #[test]
    fn age_days_is_null_for_an_unrecorded_date_and_negative_for_a_future_one() {
        assert_eq!(age_days(0, NOW), None);
        assert_eq!(age_days(NOW - 10 * DAY, NOW), Some(10));
        assert_eq!(age_days(NOW + 2 * DAY, NOW), Some(-2));
    }

    #[test]
    fn stale_state_is_age_only_and_bounded() {
        // Never stale without a recorded issue date, or when the flag is disabled (0 or less).
        assert!(!stale_state(None, 180), "an unrecorded issue date is never stale");
        assert!(!stale_state(Some(500), 0), "threshold 0 disables the stale flag");
        assert!(!stale_state(Some(500), -1), "a negative threshold cannot enable staleness");
        // Strict boundary: the threshold day itself is not stale; one day past it is.
        assert!(!stale_state(Some(180), 180), "age == threshold is not stale");
        assert!(stale_state(Some(181), 180), "age > threshold is stale");
        assert!(!stale_state(Some(0), 180));
        assert!(!stale_state(Some(-2), 180), "a future issue date is not stale");
        assert!(stale_state(Some(181), 1));
    }

    #[test]
    fn update_available_needs_both_checksums_to_differ() {
        let mut catalog_entry = entry("a", "s57-pmtiles");
        let mut installed = archive("aaaa", "a");

        assert_eq!(install_state_for(&catalog_entry, Some(&installed)), "installed");
        catalog_entry.sha256 = "a".repeat(64);
        installed.payload_sha256 = "b".repeat(64);
        assert_eq!(
            install_state_for(&catalog_entry, Some(&installed)),
            "update-available"
        );
        installed.payload_sha256 = "a".repeat(64);
        assert_eq!(install_state_for(&catalog_entry, Some(&installed)), "installed");
    }

    #[test]
    fn a_revision_difference_is_an_update_when_no_checksum_is_published() {
        let mut catalog_entry = entry("noaa-enc:US5HOUCH", "s57-pmtiles");
        catalog_entry.source_revision = "6.2".to_string();
        let mut installed = archive("aaaa", "noaa-enc:US5HOUCH");
        installed.source_revision = "6.1".to_string();
        assert_eq!(
            install_state_for(&catalog_entry, Some(&installed)),
            "update-available"
        );
        installed.source_revision = "6.2".to_string();
        assert_eq!(install_state_for(&catalog_entry, Some(&installed)), "installed");
        installed.source_revision = String::new();
        assert_eq!(
            install_state_for(&catalog_entry, Some(&installed)),
            "installed",
            "one empty revision is not a comparable identity"
        );
    }

    #[test]
    fn a_missing_catalog_answers_an_empty_view_with_every_registered_source() {
        let view = build_view(None, &[], &CatalogAvailability::default(), &ChartCatalogFilter::default(), 180, NOW).expect("view");
        assert_eq!(view.entries.len(), 0);
        assert_eq!(view.stale_after_days, 180);
        assert_eq!(view.now_epoch_secs, NOW);
        assert_eq!(view.sources.len(), SOURCE_ADAPTERS.len());
        let noaa = view
            .sources
            .iter()
            .find(|source| source.source_id == "noaa-enc")
            .expect("the NOAA adapter is listed before its first catalog fetch");
        assert!(noaa.refreshable, "NOAA ENC must be refreshable with zero rows");
        assert_eq!(noaa.entry_count, 0);
        assert!(noaa.title.is_empty());
        let local = view
            .sources
            .iter()
            .find(|source| source.source_id == "local-file")
            .expect("the local-file adapter is listed");
        assert!(!local.refreshable);
    }

    #[test]
    fn the_view_filters_by_region_scale_status_age_and_bounds_with_unfiltered_facets() {
        let mut a = entry("a", "s57-pmtiles");
        a.sha256 = "a".repeat(64);
        a.catalog_issued_epoch_secs = NOW - 200 * DAY;
        let mut b = entry("b", "s57-pmtiles");
        b.region = "East".to_string();
        b.scale_band = "approach".to_string();
        b.catalog_issued_epoch_secs = NOW - 10 * DAY;
        let mut c = entry("c", "raster-tiles");
        c.scale_band = "approach".to_string();
        c.catalog_issued_epoch_secs = NOW - 400 * DAY;
        let mut installed_a = archive("aaaa", "a");
        installed_a.payload_sha256 = "b".repeat(64);

        let catalog = snapshot(vec![a, b, c]);
        let archives = vec![installed_a];

        let all = build_view(Some(catalog.clone()), &archives, &CatalogAvailability::default(), &ChartCatalogFilter::default(), 180, NOW)
            .expect("all");
        assert_eq!(all.entries.len(), 3);
        assert_eq!(all.facets.regions, vec!["East".to_string(), "West".to_string()]);
        let local = all
            .sources
            .iter()
            .find(|source| source.source_id == "local-file")
            .expect("local source");
        assert_eq!(local.entry_count, 3);
        let noaa = all
            .sources
            .iter()
            .find(|source| source.source_id == "noaa-enc")
            .expect("registered NOAA adapter merged into the source list");
        assert!(noaa.refreshable);
        assert_eq!(noaa.entry_count, 0, "no NOAA rows exist yet");
        assert!(noaa.title.is_empty());
        assert_eq!(
            all.facets.scale_bands,
            vec!["approach".to_string(), "harbour".to_string()]
        );
        let a_info = all.entries.iter().find(|info| info.entry_id == "a").expect("a");
        assert_eq!(a_info.install_state, "update-available");
        assert_eq!(a_info.age_days, Some(200));
        assert!(a_info.stale, "200 days at a 180-day threshold is stale (age only)");
        let b_info = all.entries.iter().find(|info| info.entry_id == "b").expect("b");
        assert_eq!(b_info.age_days, Some(10));
        assert!(!b_info.stale, "10 days at a 180-day threshold is not stale");
        let c_info = all.entries.iter().find(|info| info.entry_id == "c").expect("c");
        assert!(!c_info.kind_installable, "reserved kinds are listed but not installable");
        assert!(c_info.stale, "400 days is stale regardless of install state");

        let region = ChartCatalogFilter {
            region: Some("West".to_string()),
            ..Default::default()
        };
        let west = build_view(Some(catalog.clone()), &archives, &CatalogAvailability::default(), &region, 180, NOW).expect("west");
        assert_eq!(west.entries.len(), 2);
        assert_eq!(west.facets.regions.len(), 2, "facets stay unfiltered");

        let band = ChartCatalogFilter {
            scale_band: Some("approach".to_string()),
            ..Default::default()
        };
        let approach = build_view(Some(catalog.clone()), &archives, &CatalogAvailability::default(), &band, 180, NOW).expect("band");
        assert_eq!(approach.entries.len(), 2);

        let installed = ChartCatalogFilter {
            install_status: Some("installed".to_string()),
            ..Default::default()
        };
        let inst = build_view(Some(catalog.clone()), &archives, &CatalogAvailability::default(), &installed, 180, NOW).expect("inst");
        assert_eq!(inst.entries.len(), 1);
        assert_eq!(inst.entries[0].entry_id, "a");

        let not_installed = ChartCatalogFilter {
            install_status: Some("not-installed".to_string()),
            ..Default::default()
        };
        let uninst = build_view(Some(catalog.clone()), &archives, &CatalogAvailability::default(), &not_installed, 180, NOW)
            .expect("uninst");
        assert_eq!(uninst.entries.len(), 2);

        let stale = ChartCatalogFilter {
            stale_only: Some(true),
            ..Default::default()
        };
        let old = build_view(Some(catalog.clone()), &archives, &CatalogAvailability::default(), &stale, 180, NOW).expect("stale");
        assert_eq!(old.entries.len(), 2, "a (200d) and c (400d) exceed 180 days");
        let too_long = build_view(Some(catalog.clone()), &archives, &CatalogAvailability::default(), &stale, 0, NOW);
        assert!(too_long.is_err(), "stale-only with a disabled threshold must be refused");

        let inside = ChartCatalogFilter {
            bounds: Some(ChartBounds {
                min_longitude: -119.5,
                min_latitude: 33.0,
                max_longitude: -118.5,
                max_latitude: 34.0,
            }),
            ..Default::default()
        };
        let hit = build_view(Some(catalog.clone()), &archives, &CatalogAvailability::default(), &inside, 180, NOW).expect("hit");
        assert_eq!(hit.entries.len(), 3);

        let far = ChartCatalogFilter {
            bounds: Some(ChartBounds {
                min_longitude: 10.0,
                min_latitude: 10.0,
                max_longitude: 11.0,
                max_latitude: 11.0,
            }),
            ..Default::default()
        };
        let miss = build_view(Some(catalog), &archives, &CatalogAvailability::default(), &far, 180, NOW).expect("miss");
        assert!(miss.entries.is_empty());
    }

    #[test]
    fn the_dry_run_plan_counts_overwrites_skips_blocked_and_honest_sizes() {
        let mut a = entry("a", "s57-pmtiles");
        a.sha256 = "a".repeat(64);
        let e = entry("e", "s57-pmtiles");
        let b = entry("b", "raster-tiles");
        let mut c = entry("c", "s57-pmtiles");
        c.source_kind = "url".to_string();
        let mut d = entry("d", "s57-pmtiles");
        d.bytes = None;
        let mut installed_a = archive("aaaa", "a");
        installed_a.payload_sha256 = "b".repeat(64);
        let installed_e = archive("eeee", "e");

        let entries = vec![a, e, b, c, d];
        let archives = vec![installed_a, installed_e];
        let ids = ["a", "e", "b", "c", "d", "a", "missing"]
            .iter()
            .map(|id| id.to_string())
            .collect::<Vec<_>>();
        let plan = plan_install(&entries, &archives, &ids, &CatalogAvailability::default());

        assert_eq!(plan.requested, 6, "duplicate ids count once");
        assert_eq!(plan.blocked.len(), 3);
        assert!(plan.blocked.iter().any(|item| item.entry_id == "b" && item.reason.contains("reserved")));
        assert!(plan.blocked.iter().any(|item| item.entry_id == "c" && item.reason.contains("not enabled")));
        assert!(plan.blocked.iter().any(|item| item.entry_id == "missing"));
        assert_eq!(plan.installable, 3, "a, e and d pass the kind/source checks");
        assert_eq!(
            plan.install_count, 3,
            "a is an overwrite, e a reinstall, d is new — selecting an installed row is explicit"
        );
        assert_eq!(plan.download_count, 0, "local-file entries download nothing");
        assert!(plan.conversion_pending.is_empty());
        assert_eq!(plan.overwrites.len(), 2);
        assert_eq!(plan.overwrites[0].existing_archive_id, "aaaa");
        assert_eq!(plan.overwrites[0].reason, "update");
        assert_eq!(plan.overwrites[1].entry_id, "e");
        assert_eq!(plan.overwrites[1].reason, "reinstall");
        assert_eq!(plan.approx_bytes, Some(2000));
        assert_eq!(plan.bytes_known_entries, 2);
        assert_eq!(plan.bytes_unknown_entries, 1, "d states no size");

        let none_stated: Vec<String> = vec!["d".to_string()];
        let plan = plan_install(&entries, &archives, &none_stated, &CatalogAvailability::default());
        assert_eq!(plan.approx_bytes, None, "no stated size is null, never a fabricated 0");
    }

    #[test]
    fn a_noaa_entry_downloads_and_is_conversion_pending_without_a_receipt() {
        let mut noaa = entry("noaa-enc:US5HOUCH", "s57-pmtiles");
        noaa.source_id = "noaa-enc".to_string();
        noaa.source_kind = "noaa-enc".to_string();
        noaa.payload_form = "s57-enc-zip".to_string();
        noaa.source_revision = "6.0".to_string();
        noaa.sha256 = String::new();
        let entries = vec![noaa];
        let ids = vec!["noaa-enc:US5HOUCH".to_string()];

        let pending = plan_install(
            &entries,
            &[],
            &ids,
            &CatalogAvailability::default(),
        );
        assert_eq!(pending.install_count, 0);
        assert_eq!(pending.download_count, 1);
        assert_eq!(pending.conversion_pending.len(), 1);
        assert!(pending.conversion_pending[0].reason.contains("6.0"));

        let mut availability = CatalogAvailability::default();
        availability.bundle_current.insert("noaa-enc:US5HOUCH".to_string());
        availability.conversion_ready.insert("noaa-enc:US5HOUCH".to_string());
        let ready = plan_install(&entries, &[], &ids, &availability);
        assert_eq!(ready.install_count, 1);
        assert_eq!(ready.download_count, 0, "a current bundle is not downloaded again");
        assert!(ready.conversion_pending.is_empty());
    }

    #[test]
    fn an_openwaters_pmtiles_entry_downloads_and_installs_with_no_conversion_step() {
        let mut openwaters = entry("openwaters-enc:US3LA1CD", "s57-pmtiles");
        openwaters.source_id = "openwaters-enc".to_string();
        openwaters.source_kind = "openwaters-enc".to_string();
        openwaters.payload_form = "pmtiles".to_string();
        openwaters.source_revision = "2.2".to_string();
        openwaters.scale_band = "coastal".to_string();
        openwaters.source_ref =
            "https://tiles.openwaters.io/charts/noaa-enc/US3LA1CD/US3LA1CD.pmtiles".to_string();
        let entries = vec![openwaters];
        let ids = vec!["openwaters-enc:US3LA1CD".to_string()];

        // Nothing cached: the payload is downloaded AND installable — no receipt is ever waited on.
        let plan = plan_install(&entries, &[], &ids, &CatalogAvailability::default());
        assert_eq!(plan.install_count, 1, "a finished .pmtiles needs no conversion");
        assert_eq!(plan.download_count, 1);
        assert!(plan.conversion_pending.is_empty(), "a pre-baked archive is never conversion-pending");

        let mut availability = CatalogAvailability::default();
        availability.bundle_current.insert("openwaters-enc:US3LA1CD".to_string());
        let cached = plan_install(&entries, &[], &ids, &availability);
        assert_eq!(cached.install_count, 1);
        assert_eq!(cached.download_count, 0, "a cached payload is not downloaded again");
        assert!(cached.conversion_pending.is_empty());

        // The view says the same thing the plan does.
        let snapshot = CatalogSnapshot {
            sources: vec![CatalogSourceRow {
                source_id: "openwaters-enc".to_string(),
                catalog_id: "openwaters-noaa-enc".to_string(),
                title: "NOAA ENC".to_string(),
                issued_epoch_secs: NOW - 30 * DAY,
                retrieved_epoch_secs: NOW - DAY,
                source_file_name: "catalog.json".to_string(),
                source_root: String::new(),
                source_url: "https://tiles.openwaters.io/charts/catalog.json".to_string(),
            }],
            entries: entries.clone(),
        };
        let view = build_view(
            Some(snapshot),
            &[],
            &availability,
            &ChartCatalogFilter::default(),
            180,
            NOW,
        )
        .expect("view");
        assert_eq!(view.entries[0].conversion_state, "not-required");
        assert_eq!(view.entries[0].download_state, "downloaded");
        assert_eq!(view.entries[0].source_supported, true);
    }
}






