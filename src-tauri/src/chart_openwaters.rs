// src-tauri/src/chart_openwaters.rs
// The OpenWaters pre-baked NOAA ENC catalog: its document chain, its per-cell offer, and the
// payload a cell installs from.
//
// Three documents, each link resolved against the document that carries it:
//
//   https://tiles.openwaters.io/charts/catalog.json   STAC Catalog (`ow:generated`, links[rel=child])
//   …/noaa-enc/collection.json                        Collection   (links[rel=items])
//   …/noaa-enc/items.json                             FeatureCollection — one feature per ENC cell
//
// A feature is a finished, self-describing PMTiles archive: `assets.pmtiles.href`, `file:size`
// and `file:checksum` (plain SHA-256 hex) are published BEFORE the download, so the install path
// is the existing one — acquire, verify, stage, commit — with no conversion boundary at all.
//
// What this module refuses, and why:
//
//   * **A URL outside the OpenWaters host.**  The items document is remote input; a tampered
//     catalog must not be able to point the downloader at another origin, so every payload href
//     (and every link in the chain) is validated before it is stored or fetched.
//   * **A payload with no verifiable identity.**  A cell whose `file:checksum` is absent or not
//     64 hex characters, or whose `file:size` is absent or zero, is skipped and counted — never
//     installed unverified.
//   * **A cell name or revision that is unsafe in a path.**  Both become folder components under
//     `<charts>/sources/openwaters/`, so both are checked with `safe_component` first.
//
// Pure parts (`parse_catalog`, `validate_cell_url`, `resolve_link`, `payload_rel_path`) carry the
// tests; the two network-touching functions go through `chart_download`, which is the only module
// in this crate that opens a connection.

use std::path::{Path, PathBuf};

use serde_json::Value;

use crate::chart::ChartBounds;
use crate::chart_acquire;
use crate::chart_band;
use crate::chart_download::{self, DownloadFailure};
use crate::chart_inventory::{BundleRow, CatalogEntryRow, CatalogSourceRow};
use crate::chart_manifest::{CatalogEntryDraft, DEFAULT_KIND, DEFAULT_PAYLOAD_FORM};
use crate::chart_source::{
    civil_date_to_epoch_secs, https_host_and_path, rfc3339_utc_to_epoch_secs, safe_component,
    AcquireContext, ResolvedPayload,
};
use crate::settings::get_current_epoch_secs;

/// The catalog source id this adapter registers under (`chart_source::SOURCE_ADAPTERS`).
pub const OPENWATERS_SOURCE_ID: &str = "openwaters-enc";
/// The catalog root — a STAC Catalog whose `child` link is the NOAA ENC collection.
pub const OPENWATERS_CATALOG_URL: &str = "https://tiles.openwaters.io/charts/catalog.json";
/// The only host a catalog link, a payload or a redirect may name.
pub const OPENWATERS_HOSTS: [&str; 1] = ["tiles.openwaters.io"];
/// Ceiling for the root catalog or the collection document.
pub const MAX_CATALOG_BYTES: u64 = 4 * 1024 * 1024;
/// Ceiling for `items.json` — 7,114 cells measured at 6.3 MB minified.
pub const MAX_ITEMS_BYTES: u64 = 64 * 1024 * 1024;
/// A catalog of twenty thousand cells is already far past any chart library.
const MAX_CELLS: usize = 20_000;
const ACCEPT_JSON: &str = "application/json";
const ACCEPT_ITEMS: &str = "application/geo+json";

/// The validated catalog, ready for `chart_inventory::replace_catalog_for_source`, plus what the
/// parse skipped so the refresh line states it (Rule 8 — a skip is a fact, not a silence).
#[derive(Clone, Debug, PartialEq)]
pub struct OpenWatersDraft {
    pub catalog_id: String,
    pub title: String,
    pub issued_epoch_secs: i64,
    /// The `items.json` URL the chain resolved to — recorded for the support surface.
    pub items_url: String,
    pub entries: Vec<CatalogEntryDraft>,
    /// Offers with no baked PMTiles asset.
    pub skipped_no_asset: usize,
    /// Offers whose id, bbox or cell name was unusable.
    pub skipped_no_coverage: usize,
    /// Offers with no usable payload size or SHA-256.
    pub skipped_unverifiable: usize,
}

/// Refuses any URL that is not https on the OpenWaters chart host.
pub fn validate_cell_url(url: &str) -> Result<(), String> {
    let (host, _) = https_host_and_path(url)?;
    if !OPENWATERS_HOSTS.contains(&host.as_str()) {
        return Err(format!(
            "the URL host \"{host}\" is not the OpenWaters chart host ({})",
            OPENWATERS_HOSTS.join(", ")
        ));
    }
    Ok(())
}

/// Resolves one `links[rel]` entry of `doc` against `base`, and validates the result.
///
/// Catalog links are relative to the document that carries them, so the last path segment of
/// `base` is replaced for a plain relative href and a leading `/` re-roots onto `base`'s host.
/// The resolved URL must still be https on the OpenWaters host.
pub fn resolve_link(doc: &Value, rel: &str, base: &str) -> Result<String, String> {
    let links = doc
        .get("links")
        .and_then(Value::as_array)
        .ok_or_else(|| format!("{base} carries no links array"))?;
    let href = links
        .iter()
        .find(|link| link.get("rel").and_then(Value::as_str) == Some(rel))
        .and_then(|link| link.get("href").and_then(Value::as_str))
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| format!("{base} has no rel=\"{rel}\" link"))?;
    let resolved = if href.starts_with("https://") {
        href.to_string()
    } else if let Some(rest) = href.strip_prefix('/') {
        let (host, _) = https_host_and_path(base)?;
        format!("https://{host}/{rest}")
    } else {
        let prefix = base.rsplit_once('/').map(|(head, _)| head).unwrap_or(base);
        format!("{prefix}/{}", href.trim_start_matches("./"))
    };
    validate_cell_url(&resolved)?;
    Ok(resolved)
}

/// `[min_lon, min_lat, max_lon, max_lat]` from a feature, validated.  `None` for anything that is
/// not a four-number, finite, in-world, non-inverted box.
fn bounds_from_feature(feature: &Value) -> Option<ChartBounds> {
    let bbox = feature.get("bbox")?.as_array()?;
    if bbox.len() != 4 {
        return None;
    }
    let mut values = [0_f64; 4];
    for (slot, raw) in values.iter_mut().zip(bbox.iter()) {
        *slot = raw.as_f64()?;
    }
    let [min_longitude, min_latitude, max_longitude, max_latitude] = values;
    if !values.iter().all(|value| value.is_finite()) {
        return None;
    }
    if min_longitude < -180.0
        || max_longitude > 180.0
        || min_latitude < -90.0
        || max_latitude > 90.0
    {
        return None;
    }
    if min_longitude >= max_longitude || min_latitude >= max_latitude {
        return None;
    }
    Some(ChartBounds {
        min_longitude,
        min_latitude,
        max_longitude,
        max_latitude,
    })
}

/// The `region:` and `state:` values a cell's `enc:tags` carries.
fn tags_of(properties: Option<&Value>) -> (String, Vec<String>) {
    let mut region = String::new();
    let mut states: Vec<String> = Vec::new();
    let Some(tags) = properties
        .and_then(|value| value.get("enc:tags"))
        .and_then(Value::as_array)
    else {
        return (region, states);
    };
    for tag in tags.iter().filter_map(Value::as_str) {
        if let Some(value) = tag.strip_prefix("region:") {
            if region.is_empty() {
                region = value.trim().to_string();
            }
        } else if let Some(value) = tag.strip_prefix("state:") {
            let cleaned = value.trim().to_ascii_uppercase();
            if !cleaned.is_empty() && !states.contains(&cleaned) {
                states.push(cleaned);
            }
        }
    }
    (region, states)
}

/// A checksum is usable only as 64 hexadecimal characters — anything else is not verified data.
fn usable_sha256(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.len() == 64 && trimmed.chars().all(|ch| ch.is_ascii_hexdigit()) {
        Some(trimmed.to_ascii_lowercase())
    } else {
        None
    }
}

/// What one feature contributes, or why it contributes nothing.
enum Offer {
    Entry(Box<CatalogEntryDraft>),
    NoAsset,
    NoCoverage,
    Unverifiable,
}

/// Folds one feature into a catalog entry.  `Err` is reserved for a payload URL that leaves the
/// OpenWaters host — a tampered catalog refuses the whole document rather than dropping one cell.
fn entry_from_feature(feature: &Value, catalog_issued_epoch_secs: i64) -> Result<Offer, String> {
    let id = feature
        .get("id")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or_default();
    if id.is_empty() || safe_component(id).is_err() {
        log::warn!("chart: OpenWaters item with an unusable cell id skipped");
        return Ok(Offer::NoCoverage);
    }
    let asset = feature.get("assets").and_then(|value| value.get("pmtiles"));
    let href = match asset
        .and_then(|value| value.get("href"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        Some(href) => href,
        None => {
            log::info!("chart: OpenWaters cell {id} skipped — the catalog offers no pre-baked PMTiles asset");
            return Ok(Offer::NoAsset);
        }
    };
    validate_cell_url(href).map_err(|err| format!("cell {id}: {err}"))?;
    let Some(bounds) = bounds_from_feature(feature) else {
        log::warn!("chart: OpenWaters cell {id} skipped — its bbox is missing, non-finite or outside the world");
        return Ok(Offer::NoCoverage);
    };
    let Some(sha256) = asset
        .and_then(|value| value.get("file:checksum"))
        .and_then(Value::as_str)
        .and_then(usable_sha256)
    else {
        log::warn!("chart: OpenWaters cell {id} skipped — the catalog states no usable SHA-256 for its payload");
        return Ok(Offer::Unverifiable);
    };
    let Some(bytes) = asset
        .and_then(|value| value.get("file:size"))
        .and_then(Value::as_u64)
        .filter(|value| *value > 0)
    else {
        log::warn!("chart: OpenWaters cell {id} skipped — the catalog states no usable payload size");
        return Ok(Offer::Unverifiable);
    };

    let properties = feature.get("properties");
    let text = |key: &str| -> String {
        properties
            .and_then(|value| value.get(key))
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or_default()
            .to_string()
    };
    let stated_title = text("title");
    let title = if stated_title.is_empty() {
        id.to_string()
    } else {
        stated_title
    };
    let band = chart_band::normalise_band(&text("enc:band"));
    let (min_zoom, max_zoom) = chart_band::offer_zoom_range(&band);
    let edition = properties
        .and_then(|value| value.get("enc:edition"))
        .and_then(Value::as_i64)
        .unwrap_or(0)
        .max(0);
    let update = properties
        .and_then(|value| value.get("enc:update"))
        .and_then(Value::as_i64)
        .unwrap_or(0)
        .max(0);
    let issued = text("enc:issued");
    let source_updated_epoch_secs = if issued.is_empty() {
        0
    } else {
        match civil_date_to_epoch_secs(&issued) {
            Ok(value) => value,
            Err(err) => {
                log::warn!("chart: OpenWaters cell {id} has no usable issue date ({err}) — recorded as not stated");
                0
            }
        }
    };
    let (region, states) = tags_of(properties);

    Ok(Offer::Entry(Box::new(CatalogEntryDraft {
        entry_id: format!("{OPENWATERS_SOURCE_ID}:{id}"),
        kind: DEFAULT_KIND.to_string(),
        title,
        region,
        states,
        scale_band: band,
        bounds,
        min_zoom,
        max_zoom,
        bytes: Some(bytes),
        sha256,
        source_kind: OPENWATERS_SOURCE_ID.to_string(),
        source_ref: href.to_string(),
        // `edition.update` — the same revision identity shape the NOAA adapter records.
        source_revision: format!("{edition}.{update}"),
        source_updated_epoch_secs,
        source_status: "Published".to_string(),
        payload_form: DEFAULT_PAYLOAD_FORM.to_string(),
        catalog_issued_epoch_secs,
    })))
}

/// Parses and validates the three catalog documents into catalog entries.
///
/// `items_url` is the URL the `items` link resolved to (recorded for the support surface).  A cell
/// that cannot be installed is skipped and counted; a structural fault (wrong document type, a
/// link off the OpenWaters host, an oversized or empty catalog) is an error.
pub fn parse_catalog(
    catalog_json: &str,
    collection_json: &str,
    items_json: &str,
    items_url: &str,
) -> Result<OpenWatersDraft, String> {
    let catalog: Value = serde_json::from_str(catalog_json)
        .map_err(|err| format!("catalog.json is not valid JSON ({err})"))?;
    if catalog.get("type").and_then(Value::as_str) != Some("Catalog") {
        return Err(
            "catalog.json is not an OpenWaters catalog document (its type is not \"Catalog\")"
                .to_string(),
        );
    }
    let collection: Value = serde_json::from_str(collection_json)
        .map_err(|err| format!("the OpenWaters collection document is not valid JSON ({err})"))?;
    let collection_id = collection
        .get("id")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or_default();
    if collection_id.is_empty() || safe_component(collection_id).is_err() {
        return Err("the OpenWaters collection document names no usable collection id".to_string());
    }
    let items: Value = serde_json::from_str(items_json)
        .map_err(|err| format!("items.json is not valid JSON ({err})"))?;
    if items.get("type").and_then(Value::as_str) != Some("FeatureCollection") {
        return Err("items.json is not a STAC FeatureCollection".to_string());
    }
    let features = items
        .get("features")
        .and_then(Value::as_array)
        .ok_or_else(|| "items.json carries no features array".to_string())?;
    if features.len() > MAX_CELLS {
        return Err(format!(
            "items.json lists {} cell(s) — more than the {MAX_CELLS} this build accepts",
            features.len()
        ));
    }
    let catalog_issued_epoch_secs = match catalog
        .get("ow:generated")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        Some(raw) => rfc3339_utc_to_epoch_secs(raw)
            .map_err(|err| format!("catalog.json ow:generated is not usable ({err})"))?,
        None => 0,
    };

    let mut entries = Vec::with_capacity(features.len());
    let mut skipped_no_asset = 0_usize;
    let mut skipped_no_coverage = 0_usize;
    let mut skipped_unverifiable = 0_usize;
    for feature in features {
        match entry_from_feature(feature, catalog_issued_epoch_secs)? {
            Offer::Entry(entry) => entries.push(*entry),
            Offer::NoAsset => skipped_no_asset += 1,
            Offer::NoCoverage => skipped_no_coverage += 1,
            Offer::Unverifiable => skipped_unverifiable += 1,
        }
    }
    if entries.is_empty() {
        return Err(format!(
            "items.json lists no installable cell — {skipped_no_asset} without a baked asset, \
             {skipped_no_coverage} without usable coverage, {skipped_unverifiable} without a \
             verifiable payload"
        ));
    }
    let title = collection
        .get("title")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| format!("OpenWaters {collection_id} (pre-baked NOAA ENC)"));

    Ok(OpenWatersDraft {
        catalog_id: format!("openwaters-{collection_id}"),
        title,
        issued_epoch_secs: catalog_issued_epoch_secs,
        items_url: items_url.to_string(),
        entries,
        skipped_no_asset,
        skipped_no_coverage,
        skipped_unverifiable,
    })
}

/// Fetches the three catalog documents and parses them — the one explicit operator-triggered
/// refresh of the OpenWaters source.  Nothing here runs on a timer.
pub fn fetch_catalog() -> Result<OpenWatersDraft, String> {
    let catalog_json = chart_download::fetch_text_capped_for(
        &OPENWATERS_HOSTS,
        OPENWATERS_CATALOG_URL,
        MAX_CATALOG_BYTES,
        ACCEPT_JSON,
    )?;
    let catalog: Value = serde_json::from_str(&catalog_json)
        .map_err(|err| format!("catalog.json is not valid JSON ({err})"))?;
    let collection_url = resolve_link(&catalog, "child", OPENWATERS_CATALOG_URL)?;
    let collection_json = chart_download::fetch_text_capped_for(
        &OPENWATERS_HOSTS,
        &collection_url,
        MAX_CATALOG_BYTES,
        ACCEPT_JSON,
    )?;
    let collection: Value = serde_json::from_str(&collection_json)
        .map_err(|err| format!("the OpenWaters collection document is not valid JSON ({err})"))?;
    let items_url = resolve_link(&collection, "items", &collection_url)?;
    let items_json =
        chart_download::fetch_text_capped_for(&OPENWATERS_HOSTS, &items_url, MAX_ITEMS_BYTES, ACCEPT_ITEMS)?;
    log::info!("chart: OpenWaters catalog chain resolved — {items_url}");
    parse_catalog(&catalog_json, &collection_json, &items_json, &items_url)
}

/// The charts-relative payload path for one cell: exactly the five safe components
/// `chart_pipeline::guarded_bundle_dir` accepts, so a flushed source bundle can remove it and an
/// installed archive name never matches it.
pub fn payload_rel_path(cell: &str, revision: &str) -> Result<String, String> {
    let cell_component = safe_component(cell)?;
    let revision_component = safe_component(revision)?;
    Ok(format!(
        "sources/openwaters/{cell_component}/{revision_component}/{cell_component}.pmtiles"
    ))
}

/// The cell and revision components of a catalog entry, validated for use in a path.
fn identity_from_entry(entry: &CatalogEntryRow) -> Result<(String, String), String> {
    let cell = entry
        .entry_id
        .strip_prefix("openwaters-enc:")
        .ok_or_else(|| format!("entry {} is not an OpenWaters cell", entry.entry_id))?;
    let cell_component = safe_component(cell)?;
    let revision = entry.source_revision.trim();
    if revision.is_empty() {
        return Err(format!(
            "catalog entry {} has no revision recorded — refresh the catalog",
            entry.entry_id
        ));
    }
    let revision_component = safe_component(revision)?;
    Ok((cell_component, revision_component))
}

fn payload_path(charts_root: &Path, cell_component: &str, revision_component: &str) -> PathBuf {
    charts_root
        .join("sources")
        .join("openwaters")
        .join(cell_component)
        .join(revision_component)
        .join(format!("{cell_component}.pmtiles"))
}

fn bundle_row(
    entry: &CatalogEntryRow,
    revision: &str,
    bundle_rel_path: String,
    sha256: &str,
    bytes: u64,
) -> BundleRow {
    BundleRow {
        entry_id: entry.entry_id.clone(),
        source_id: OPENWATERS_SOURCE_ID.to_string(),
        revision: revision.to_string(),
        bundle_sha256: sha256.to_string(),
        bundle_bytes: bytes,
        bundle_rel_path,
        downloaded_epoch_secs: get_current_epoch_secs(),
    }
}

/// Acquires one cell's pre-baked `.pmtiles` into the managed source cache, verifying its size and
/// SHA-256 against the catalog offer before anything may install from it.
///
/// A cached copy that still verifies is reused, so a retry or a second band selection never
/// re-downloads an archive the catalog already promised is immutable.
pub fn acquire_payload(
    _source: &CatalogSourceRow,
    entry: &CatalogEntryRow,
    ctx: &AcquireContext<'_>,
) -> Result<BundleRow, String> {
    let (cell_component, revision_component) = identity_from_entry(entry)?;
    validate_cell_url(&entry.source_ref)?;
    let rel_path = payload_rel_path(&cell_component, &revision_component)?;
    let dest = payload_path(ctx.charts_root, &cell_component, &revision_component);
    if dest.is_file() {
        match chart_acquire::verify_payload(&dest, &entry.sha256, entry.bytes) {
            Ok(verification) => {
                log::debug!(
                    "chart: reusing the cached OpenWaters payload for {} ({} bytes)",
                    entry.entry_id,
                    verification.bytes
                );
                return Ok(bundle_row(
                    entry,
                    &revision_component,
                    rel_path,
                    &verification.sha256,
                    verification.bytes,
                ));
            }
            Err(err) => {
                log::warn!(
                    "chart: the cached OpenWaters payload for {} no longer verifies ({err}) — downloading it again",
                    entry.entry_id
                );
                chart_acquire::remove_staged(&dest);
            }
        }
    }
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent).map_err(|err| {
            format!(
                "the payload folder {} could not be created ({err})",
                parent.display()
            )
        })?;
    }
    let downloaded = match chart_download::download_to_file_for(
        &OPENWATERS_HOSTS,
        &entry.source_ref,
        &dest,
        entry.bytes,
        ctx.job_id,
        &entry.entry_id,
        ctx.entry_index,
        ctx.entry_count,
        ctx.cancel,
        ctx.emit,
    ) {
        Ok(value) => value,
        Err(DownloadFailure::Cancelled) => {
            chart_acquire::remove_staged(&dest);
            return Err("cancelled by operator".to_string());
        }
        Err(DownloadFailure::Failed(reason)) => {
            chart_acquire::remove_staged(&dest);
            return Err(reason);
        }
    };
    let verification = match chart_acquire::verify_payload(&dest, &entry.sha256, entry.bytes) {
        Ok(value) => value,
        Err(reason) => {
            chart_acquire::remove_staged(&dest);
            return Err(reason);
        }
    };
    let prefix: String = verification.sha256.chars().take(16).collect();
    log::info!(
        "chart: downloaded the OpenWaters payload for {} ({} bytes in {} byte(s) of transfer, sha256 {prefix}…, checksum verified: {})",
        entry.entry_id,
        verification.bytes,
        downloaded.bytes,
        verification.checksum_verified
    );
    Ok(bundle_row(
        entry,
        &revision_component,
        rel_path,
        &verification.sha256,
        verification.bytes,
    ))
}

/// The installable payload for an entry: the verified file the adapter cached under
/// `<charts>/sources/openwaters/`.  Re-hashed on every resolve, so a file edited between download
/// and install is refused rather than served.
pub fn resolve_cached_payload(
    charts_root: &Path,
    entry: &CatalogEntryRow,
) -> Result<ResolvedPayload, String> {
    let (cell_component, revision_component) = identity_from_entry(entry)?;
    let path = payload_path(charts_root, &cell_component, &revision_component);
    if !path.is_file() {
        return Err(format!(
            "the OpenWaters payload for {} has not been downloaded yet — install the entry to fetch it",
            entry.entry_id
        ));
    }
    let verification = chart_acquire::verify_payload(&path, &entry.sha256, entry.bytes)?;
    Ok(ResolvedPayload {
        path,
        expected_sha256: verification.sha256,
        expected_bytes: Some(verification.bytes),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const CATALOG: &str = r#"{"type":"Catalog","ow:version":"0.1.0","ow:generated":"2026-10-19T15:48:11Z","links":[{"rel":"child","href":"./noaa-enc/collection.json"}]}"#;
    const COLLECTION: &str = r#"{"id":"noaa-enc","title":"NOAA ENC","links":[{"rel":"items","href":"./items.json"}]}"#;
    const ITEMS_URL: &str = "https://tiles.openwaters.io/charts/noaa-enc/items.json";
    const SHA: &str = "3fb987ec8f4e4c009c0133dc89964fa26fb6fb2ac1025ff79676a8f46b6e2415";

    fn feature(id: &str, checksum: &str, size: u64) -> Value {
        json!({
            "type": "Feature",
            "id": id,
            "bbox": [-90.0, 28.8, -88.8, 30.0],
            "properties": {
                "title": "Approaches to Mississippi River and Gulf of America",
                "enc:band": "coastal",
                "enc:scale": 180000,
                "enc:edition": 2,
                "enc:update": 2,
                "enc:issued": "2026-09-30",
                "enc:tags": ["cgd:8", "state:LA", "region:17"]
            },
            "assets": {
                "pmtiles": {
                    "href": format!("https://tiles.openwaters.io/charts/noaa-enc/{id}/{id}.pmtiles"),
                    "file:size": size,
                    "file:checksum": checksum
                }
            }
        })
    }

    fn items(features: Vec<Value>) -> String {
        json!({ "type": "FeatureCollection", "features": features }).to_string()
    }

    #[test]
    fn a_cell_feature_maps_every_field_the_install_needs() {
        let draft = parse_catalog(
            CATALOG,
            COLLECTION,
            &items(vec![feature("US3LA1CD", SHA, 865_319)]),
            ITEMS_URL,
        )
        .expect("a valid catalog");
        assert_eq!(draft.catalog_id, "openwaters-noaa-enc");
        assert_eq!(draft.title, "NOAA ENC");
        assert_eq!(draft.items_url, ITEMS_URL);
        // 2026-10-19T15:48:11Z — the date, plus the time of day the timestamp carries.
        assert_eq!(draft.issued_epoch_secs, 1_792_368_000 + 56_891);
        assert_eq!(draft.skipped_no_asset, 0);
        assert_eq!(draft.skipped_no_coverage, 0);
        assert_eq!(draft.skipped_unverifiable, 0);

        let entry = &draft.entries[0];
        assert_eq!(entry.entry_id, "openwaters-enc:US3LA1CD");
        assert_eq!(entry.kind, "s57-pmtiles");
        assert_eq!(entry.payload_form, "pmtiles");
        assert_eq!(entry.source_kind, "openwaters-enc");
        assert_eq!(entry.title, "Approaches to Mississippi River and Gulf of America");
        assert_eq!(entry.region, "17");
        assert_eq!(entry.states, vec!["LA".to_string()]);
        assert_eq!(entry.scale_band, "coastal");
        assert_eq!(entry.bounds.min_longitude, -90.0);
        assert_eq!(entry.bounds.max_latitude, 30.0);
        // The band's offer range carries the policy's one-zoom floor grace (coastal 10 → 9).
        assert_eq!((entry.min_zoom, entry.max_zoom), (9, 12));
        assert_eq!(entry.bytes, Some(865_319));
        assert_eq!(entry.sha256, SHA);
        assert_eq!(entry.source_revision, "2.2");
        assert_eq!(entry.source_updated_epoch_secs, 1_790_726_400);
        assert_eq!(entry.source_status, "Published");
        assert_eq!(entry.catalog_issued_epoch_secs, draft.issued_epoch_secs);
        assert_eq!(
            entry.source_ref,
            "https://tiles.openwaters.io/charts/noaa-enc/US3LA1CD/US3LA1CD.pmtiles"
        );
    }

    #[test]
    fn the_american_harbor_band_is_folded_onto_the_noaa_spelling() {
        let mut harbour = feature("US5PLQII", SHA, 1_012_058);
        harbour["properties"]["enc:band"] = json!("harbor");
        let draft = parse_catalog(CATALOG, COLLECTION, &items(vec![harbour]), ITEMS_URL)
            .expect("a valid catalog");
        assert_eq!(draft.entries[0].scale_band, "harbour");
        assert_eq!(
            (draft.entries[0].min_zoom, draft.entries[0].max_zoom),
            (13, 16)
        );
    }

    #[test]
    fn a_payload_off_the_host_or_through_a_traversal_refuses_the_whole_document() {
        let mut foreign = feature("US3LA1CD", SHA, 1000);
        foreign["assets"]["pmtiles"]["href"] = json!("https://evil.test/US3LA1CD.pmtiles");
        let err = parse_catalog(CATALOG, COLLECTION, &items(vec![foreign]), ITEMS_URL)
            .expect_err("a foreign host is a tampered catalog");
        assert!(err.contains("not the OpenWaters chart host"), "{err}");

        let mut traversal = feature("US3LA1CD", SHA, 1000);
        traversal["assets"]["pmtiles"]["href"] =
            json!("https://tiles.openwaters.io/charts/../../secret.pmtiles");
        assert!(parse_catalog(CATALOG, COLLECTION, &items(vec![traversal]), ITEMS_URL).is_err());

        let mut insecure = feature("US3LA1CD", SHA, 1000);
        insecure["assets"]["pmtiles"]["href"] = json!("http://tiles.openwaters.io/x.pmtiles");
        assert!(parse_catalog(CATALOG, COLLECTION, &items(vec![insecure]), ITEMS_URL).is_err());
    }

    #[test]
    fn a_cell_without_a_usable_checksum_or_size_is_skipped_and_counted() {
        let draft = parse_catalog(
            CATALOG,
            COLLECTION,
            &items(vec![
                feature("US3LA1CD", "", 865_319),
                feature("US4LA1EO", "abc123", 1_092_737),
                feature("US5PLQII", SHA, 0),
                feature("US4LA1AA", SHA, 1000),
            ]),
            ITEMS_URL,
        )
        .expect("one installable cell survives");
        assert_eq!(draft.entries.len(), 1);
        assert_eq!(draft.entries[0].entry_id, "openwaters-enc:US4LA1AA");
        assert_eq!(draft.skipped_unverifiable, 3);

        let err = parse_catalog(
            CATALOG,
            COLLECTION,
            &items(vec![feature("US3LA1CD", "", 1)]),
            ITEMS_URL,
        )
        .expect_err("no usable cell");
        assert!(err.contains("no installable cell"), "{err}");
    }

    #[test]
    fn a_cell_without_a_baked_asset_or_with_an_impossible_bbox_is_skipped() {
        let mut no_asset = feature("US2GOADC", SHA, 500);
        no_asset["assets"] = json!({});
        let mut inverted = feature("US1GLBCF", SHA, 500);
        inverted["bbox"] = json!([-88.0, 30.0, -90.0, 28.0]);
        let draft = parse_catalog(
            CATALOG,
            COLLECTION,
            &items(vec![no_asset, inverted, feature("US3LA1CD", SHA, 10)]),
            ITEMS_URL,
        )
        .expect("one installable cell survives");
        assert_eq!(draft.entries.len(), 1);
        assert_eq!(draft.skipped_no_asset, 1);
        assert_eq!(draft.skipped_no_coverage, 1);
    }

    #[test]
    fn a_catalog_beyond_the_cell_ceiling_is_refused() {
        let many: Vec<Value> = (0..=MAX_CELLS)
            .map(|index| json!({ "id": format!("C{index}") }))
            .collect();
        let err = parse_catalog(CATALOG, COLLECTION, &items(many), ITEMS_URL)
            .expect_err("over the ceiling");
        assert!(err.contains("more than the"), "{err}");
    }

    #[test]
    fn a_document_of_the_wrong_type_is_refused() {
        let err = parse_catalog(
            r#"{"type":"Feature"}"#,
            COLLECTION,
            &items(vec![feature("US3LA1CD", SHA, 1)]),
            ITEMS_URL,
        )
        .expect_err("wrong catalog type");
        assert!(err.contains("not an OpenWaters catalog document"), "{err}");

        let err = parse_catalog(
            CATALOG,
            COLLECTION,
            r#"{"type":"Feature","features":[]}"#,
            ITEMS_URL,
        )
        .expect_err("wrong items type");
        assert!(err.contains("not a STAC FeatureCollection"), "{err}");
    }

    #[test]
    fn links_resolve_against_the_document_that_carries_them_and_stay_on_the_host() {
        let catalog: Value = serde_json::from_str(CATALOG).expect("catalog json");
        assert_eq!(
            resolve_link(&catalog, "child", OPENWATERS_CATALOG_URL).expect("child link"),
            "https://tiles.openwaters.io/charts/noaa-enc/collection.json"
        );
        let collection: Value = serde_json::from_str(COLLECTION).expect("collection json");
        assert_eq!(
            resolve_link(
                &collection,
                "items",
                "https://tiles.openwaters.io/charts/noaa-enc/collection.json"
            )
            .expect("items link"),
            ITEMS_URL
        );
        let rooted = json!({ "links": [{ "rel": "items", "href": "/charts/other/items.json" }] });
        assert_eq!(
            resolve_link(&rooted, "items", OPENWATERS_CATALOG_URL).expect("root-relative link"),
            "https://tiles.openwaters.io/charts/other/items.json"
        );
        let foreign = json!({ "links": [{ "rel": "items", "href": "https://evil.test/items.json" }] });
        assert!(
            resolve_link(&foreign, "items", OPENWATERS_CATALOG_URL).is_err(),
            "a foreign link is refused"
        );
        assert!(
            resolve_link(&rooted, "child", OPENWATERS_CATALOG_URL).is_err(),
            "a missing rel is an error, not a guess"
        );
    }

    #[test]
    fn the_payload_path_is_one_the_pipeline_flush_guard_accepts() {
        let rel = payload_rel_path("US3LA1CD", "2.2").expect("rel path");
        assert_eq!(rel, "sources/openwaters/US3LA1CD/2.2/US3LA1CD.pmtiles");
        let dir = crate::chart_pipeline::guarded_bundle_dir(Path::new("C:/charts"), &rel)
            .expect("the flush guard accepts the payload path");
        assert!(dir.ends_with("2.2"), "the guarded directory is the revision folder");

        assert!(payload_rel_path("../evil", "2.2").is_err());
        assert!(payload_rel_path("US3LA1CD", "../2.2").is_err());
        assert!(payload_rel_path("US3LA1CD", "").is_err());
        assert!(payload_rel_path("US/3LA", "2.2").is_err());
    }

    fn sample_entry(source_id: &str, entry_id: &str) -> CatalogEntryRow {
        CatalogEntryRow {
            source_id: source_id.to_string(),
            entry_id: entry_id.to_string(),
            kind: DEFAULT_KIND.to_string(),
            title: "Approaches to Mississippi River".to_string(),
            region: "17".to_string(),
            states: vec!["LA".to_string()],
            scale_band: "coastal".to_string(),
            bounds: ChartBounds {
                min_longitude: -90.0,
                min_latitude: 28.8,
                max_longitude: -88.8,
                max_latitude: 30.0,
            },
            min_zoom: 10,
            max_zoom: 12,
            bytes: Some(1000),
            sha256: SHA.to_string(),
            source_kind: OPENWATERS_SOURCE_ID.to_string(),
            source_ref:
                "https://tiles.openwaters.io/charts/noaa-enc/US3LA1CD/US3LA1CD.pmtiles".to_string(),
            source_revision: "2.2".to_string(),
            source_updated_epoch_secs: 0,
            source_status: "Published".to_string(),
            payload_form: "pmtiles".to_string(),
            catalog_issued_epoch_secs: 0,
        }
    }

    #[test]
    fn only_an_openwaters_cell_with_a_revision_can_be_acquired_or_resolved() {
        let entry = sample_entry(OPENWATERS_SOURCE_ID, "openwaters-enc:US3LA1CD");
        assert!(identity_from_entry(&entry).is_ok());

        let mut no_revision = entry.clone();
        no_revision.source_revision = "  ".to_string();
        assert!(
            identity_from_entry(&no_revision).is_err(),
            "a missing revision is refused"
        );

        let other = sample_entry("noaa-enc", "noaa-enc:US3LA1CD");
        assert!(
            identity_from_entry(&other).is_err(),
            "another adapter's entry is refused"
        );

        let missing = resolve_cached_payload(Path::new("C:/no-such-charts-root"), &entry)
            .expect_err("nothing is cached yet");
        assert!(missing.contains("has not been downloaded yet"), "{missing}");
    }
}
