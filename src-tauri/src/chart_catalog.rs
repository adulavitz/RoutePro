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

use std::collections::HashSet;

use serde::{Deserialize, Serialize};

use crate::chart::ChartBounds;
use crate::chart_inventory::{ArchiveRow, CatalogEntryRow, CatalogSnapshot};
use crate::chart_manifest::{installability, source_support};

/// The imported catalog's identity — never the source folder (Rust-only).
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ChartCatalogSummary {
    pub catalog_id: String,
    pub title: String,
    pub issued_epoch_secs: i64,
    pub imported_epoch_secs: i64,
    pub source_file_name: String,
    pub entry_count: usize,
}

/// The filter the catalog view accepts; every field optional, values bound by the caller's choice.
#[derive(Deserialize, Clone, Debug, Default, PartialEq)]
pub struct ChartCatalogFilter {
    pub region: Option<String>,
    pub scale_band: Option<String>,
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
    pub kind: String,
    pub kind_installable: bool,
    pub kind_reason: Option<String>,
    pub title: String,
    pub region: String,
    pub scale_band: String,
    pub bounds: ChartBounds,
    pub min_zoom: u8,
    pub max_zoom: u8,
    /// `null` when the manifest did not state a size.
    pub bytes: Option<u64>,
    pub has_checksum: bool,
    pub source_kind: String,
    pub catalog_issued_epoch_secs: i64,
    /// `null` when no issue date was recorded (never a computed 0-day age).
    pub age_days: Option<i64>,
    /// `not-installed` | `installed` | `update-available`.
    pub install_state: String,
    pub installed_archive_id: Option<String>,
    pub installed_epoch_secs: Option<i64>,
    pub installed_is_active: bool,
}

/// Distinct facet values for the filter controls (computed over the unfiltered catalog).
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct ChartCatalogFacets {
    pub regions: Vec<String>,
    pub scale_bands: Vec<String>,
}

/// Everything one catalog query answers, including the clock and threshold the ages used.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ChartCatalogView {
    pub catalog: Option<ChartCatalogSummary>,
    pub entries: Vec<ChartCatalogEntryInfo>,
    pub facets: ChartCatalogFacets,
    pub stale_after_days: i64,
    pub now_epoch_secs: i64,
}

/// One catalog entry that installing would overwrite (a different payload for the same entry).
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ChartInstallOverwrite {
    pub entry_id: String,
    pub title: String,
    pub existing_archive_id: String,
    pub existing_title: String,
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
    /// Entries that would actually be installed (skips and blocked excluded).
    pub install_count: usize,
    /// Sum of the stated sizes for entries that would be installed; `null` when none stated one.
    pub approx_bytes: Option<u64>,
    pub bytes_known_entries: usize,
    pub bytes_unknown_entries: usize,
    pub overwrites: Vec<ChartInstallOverwrite>,
    pub already_installed: Vec<ChartInstallSkip>,
    pub blocked: Vec<ChartInstallRefusal>,
}

/// One entry that was installed (or overwritten) by a run.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ChartInstalledEntry {
    pub entry_id: String,
    pub archive_id: String,
    pub title: String,
    pub activated: bool,
}

/// The result of one multi-entry install run — partial success is reported per entry.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ChartInstallOutcome {
    pub installed: Vec<ChartInstalledEntry>,
    pub skipped: Vec<ChartInstallSkip>,
    pub failed: Vec<ChartInstallRefusal>,
    pub active_archive_id: Option<String>,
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

/// Whether an entry is installed, an update is available, or nothing is installed for it.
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
                "update-available"
            } else {
                "installed"
            }
        }
    }
}

/// The summary record for an imported catalog.
pub fn summary_from(snapshot: &CatalogSnapshot) -> ChartCatalogSummary {
    ChartCatalogSummary {
        catalog_id: snapshot.meta.catalog_id.clone(),
        title: snapshot.meta.title.clone(),
        issued_epoch_secs: snapshot.meta.issued_epoch_secs,
        imported_epoch_secs: snapshot.meta.imported_epoch_secs,
        source_file_name: snapshot.meta.source_file_name.clone(),
        entry_count: snapshot.entries.len(),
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

/// Builds one catalog view: facets from the whole catalog, rows filtered by the operator's choices.
pub fn build_view(
    snapshot: Option<CatalogSnapshot>,
    archives: &[ArchiveRow],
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
            catalog: None,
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
    };
    let region_filter = filter
        .region
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let scale_filter = filter
        .scale_band
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());

    let mut entries = Vec::new();
    for entry in &snapshot.entries {
        if region_filter.is_some_and(|region| entry.region != region) {
            continue;
        }
        if scale_filter.is_some_and(|band| entry.scale_band != band) {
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
        if filter.stale_only.unwrap_or(false) && !age.is_some_and(|days| days > stale_after_days) {
            continue;
        }
        let kind_reason = installability(&entry.kind).err();
        entries.push(ChartCatalogEntryInfo {
            entry_id: entry.entry_id.clone(),
            kind: entry.kind.clone(),
            kind_installable: kind_reason.is_none(),
            kind_reason,
            title: entry.title.clone(),
            region: entry.region.clone(),
            scale_band: entry.scale_band.clone(),
            bounds: entry.bounds.clone(),
            min_zoom: entry.min_zoom,
            max_zoom: entry.max_zoom,
            bytes: entry.bytes,
            has_checksum: !entry.sha256.trim().is_empty(),
            source_kind: entry.source_kind.clone(),
            catalog_issued_epoch_secs: entry.catalog_issued_epoch_secs,
            age_days: age,
            install_state: state.to_string(),
            installed_archive_id: installed.map(|row| row.archive_id.clone()),
            installed_epoch_secs: installed.map(|row| row.installed_epoch_secs),
            installed_is_active: installed.is_some_and(|row| row.is_active),
        });
    }
    Ok(ChartCatalogView {
        catalog: Some(summary_from(&snapshot)),
        entries,
        facets,
        stale_after_days,
        now_epoch_secs,
    })
}

/// The dry-run summary for a selection — the same classification the install then follows.
pub fn plan_install(
    entries: &[CatalogEntryRow],
    archives: &[ArchiveRow],
    entry_ids: &[String],
) -> ChartInstallPlan {
    let mut seen: HashSet<String> = HashSet::new();
    let mut requested = 0_usize;
    let mut installable = 0_usize;
    let mut install_count = 0_usize;
    let mut bytes_sum = 0_u64;
    let mut bytes_known = 0_usize;
    let mut bytes_unknown = 0_usize;
    let mut overwrites = Vec::new();
    let mut already_installed = Vec::new();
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
        if let Err(reason) = source_support(&entry.source_kind) {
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
        match installed {
            Some(row) if install_state_for(entry, Some(row)) == "installed" => {
                already_installed.push(ChartInstallSkip {
                    entry_id: entry.entry_id.clone(),
                    title: entry.title.clone(),
                    archive_id: row.archive_id.clone(),
                    reason: "already installed".to_string(),
                });
            }
            Some(row) => {
                overwrites.push(ChartInstallOverwrite {
                    entry_id: entry.entry_id.clone(),
                    title: entry.title.clone(),
                    existing_archive_id: row.archive_id.clone(),
                    existing_title: row.title.clone(),
                });
                install_count += 1;
                match entry.bytes {
                    Some(bytes) => {
                        bytes_sum += bytes;
                        bytes_known += 1;
                    }
                    None => bytes_unknown += 1,
                }
            }
            None => {
                install_count += 1;
                match entry.bytes {
                    Some(bytes) => {
                        bytes_sum += bytes;
                        bytes_known += 1;
                    }
                    None => bytes_unknown += 1,
                }
            }
        }
    }

    ChartInstallPlan {
        requested,
        installable,
        install_count,
        approx_bytes: if bytes_known > 0 { Some(bytes_sum) } else { None },
        bytes_known_entries: bytes_known,
        bytes_unknown_entries: bytes_unknown,
        overwrites,
        already_installed,
        blocked,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chart_inventory::CatalogMetaRow;

    const NOW: i64 = 1_800_000_000;
    const DAY: i64 = 86_400;

    fn entry(id: &str, kind: &str) -> CatalogEntryRow {
        CatalogEntryRow {
            entry_id: id.to_string(),
            kind: kind.to_string(),
            title: format!("Chart {id}"),
            region: "West".to_string(),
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
        }
    }

    fn snapshot(entries: Vec<CatalogEntryRow>) -> CatalogSnapshot {
        CatalogSnapshot {
            meta: CatalogMetaRow {
                catalog_id: "cat".to_string(),
                title: "Catalog".to_string(),
                issued_epoch_secs: NOW - 30 * DAY,
                imported_epoch_secs: NOW - DAY,
                source_file_name: "catalog.json".to_string(),
                source_root: "/tmp/catalog".to_string(),
            },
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
    fn a_missing_catalog_answers_an_empty_view_not_an_error() {
        let view = build_view(None, &[], &ChartCatalogFilter::default(), 180, NOW).expect("view");
        assert!(view.catalog.is_none());
        assert!(view.entries.is_empty());
        assert_eq!(view.stale_after_days, 180);
        assert_eq!(view.now_epoch_secs, NOW);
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

        let all = build_view(Some(catalog.clone()), &archives, &ChartCatalogFilter::default(), 180, NOW)
            .expect("all");
        assert_eq!(all.entries.len(), 3);
        assert_eq!(all.facets.regions, vec!["East".to_string(), "West".to_string()]);
        assert_eq!(
            all.facets.scale_bands,
            vec!["approach".to_string(), "harbour".to_string()]
        );
        let a_info = all.entries.iter().find(|info| info.entry_id == "a").expect("a");
        assert_eq!(a_info.install_state, "update-available");
        assert_eq!(a_info.age_days, Some(200));
        let c_info = all.entries.iter().find(|info| info.entry_id == "c").expect("c");
        assert!(!c_info.kind_installable, "reserved kinds are listed but not installable");

        let region = ChartCatalogFilter {
            region: Some("West".to_string()),
            ..Default::default()
        };
        let west = build_view(Some(catalog.clone()), &archives, &region, 180, NOW).expect("west");
        assert_eq!(west.entries.len(), 2);
        assert_eq!(west.facets.regions.len(), 2, "facets stay unfiltered");

        let band = ChartCatalogFilter {
            scale_band: Some("approach".to_string()),
            ..Default::default()
        };
        let approach = build_view(Some(catalog.clone()), &archives, &band, 180, NOW).expect("band");
        assert_eq!(approach.entries.len(), 2);

        let installed = ChartCatalogFilter {
            install_status: Some("installed".to_string()),
            ..Default::default()
        };
        let inst = build_view(Some(catalog.clone()), &archives, &installed, 180, NOW).expect("inst");
        assert_eq!(inst.entries.len(), 1);
        assert_eq!(inst.entries[0].entry_id, "a");

        let not_installed = ChartCatalogFilter {
            install_status: Some("not-installed".to_string()),
            ..Default::default()
        };
        let uninst = build_view(Some(catalog.clone()), &archives, &not_installed, 180, NOW)
            .expect("uninst");
        assert_eq!(uninst.entries.len(), 2);

        let stale = ChartCatalogFilter {
            stale_only: Some(true),
            ..Default::default()
        };
        let old = build_view(Some(catalog.clone()), &archives, &stale, 180, NOW).expect("stale");
        assert_eq!(old.entries.len(), 2, "a (200d) and c (400d) exceed 180 days");
        let too_long = build_view(Some(catalog.clone()), &archives, &stale, 0, NOW);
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
        let hit = build_view(Some(catalog.clone()), &archives, &inside, 180, NOW).expect("hit");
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
        let miss = build_view(Some(catalog), &archives, &far, 180, NOW).expect("miss");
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
        let plan = plan_install(&entries, &archives, &ids);

        assert_eq!(plan.requested, 6, "duplicate ids count once");
        assert_eq!(plan.blocked.len(), 3);
        assert!(plan.blocked.iter().any(|item| item.entry_id == "b" && item.reason.contains("reserved")));
        assert!(plan.blocked.iter().any(|item| item.entry_id == "c" && item.reason.contains("not enabled")));
        assert!(plan.blocked.iter().any(|item| item.entry_id == "missing"));
        assert_eq!(plan.installable, 3, "a, e and d pass the kind/source checks");
        assert_eq!(plan.install_count, 2, "a is an overwrite and d is new; e is already installed");
        assert_eq!(plan.already_installed.len(), 1);
        assert_eq!(plan.already_installed[0].entry_id, "e");
        assert_eq!(plan.overwrites.len(), 1);
        assert_eq!(plan.overwrites[0].existing_archive_id, "aaaa");
        assert_eq!(plan.approx_bytes, Some(1000));
        assert_eq!(plan.bytes_known_entries, 1);
        assert_eq!(plan.bytes_unknown_entries, 1, "d states no size");

        let none_stated: Vec<String> = vec!["d".to_string()];
        let plan = plan_install(&entries, &archives, &none_stated);
        assert_eq!(plan.approx_bytes, None, "no stated size is null, never a fabricated 0");
    }
}






