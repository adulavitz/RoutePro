// src-tauri/src/chart_source_noaa.rs
// NOAA ENC Product Catalog parser — PURE: it takes the XML text and returns validated catalog
// entries.  No network, no SQL, no filesystem, so the whole parse/validate matrix runs under
// `cargo test --lib`.
//
// The document is `https://charts.noaa.gov/ENCs/ENCProdCat.xml` (~10.5 MB, root
// `EncProductCatalog`, `Header` + `cell` records; measured 2026-12-19: 7,238 cells, 7,114 Active,
// 124 Cancelled).  NOAA publishes sizes and dates but NO checksum, so an entry's `sha256` stays
// empty and the downloader records a hash for provenance rather than claiming upstream verification.
//
// Rules:
//   * One bad Active record refuses the whole import (all-or-nothing, like the manifest parser).
//   * `Cancelled` (or any non-Active) cells are skipped and COUNTED, never offered.
//   * A `zipfile_location` must be https on a NOAA host and name exactly `/ENCs/<name>.zip` — a
//     tampered catalog cannot point the downloader at another origin.
//   * `kind` normalises to the existing vocabulary (`s57-pmtiles`); `payload_form` is the
//     orthogonal `s57-enc-zip`; `source_revision` is NOAA's `edtn.updn`.

use std::collections::HashSet;
use std::fs;
use std::io::Read;
use std::path::Path;

use quick_xml::events::Event;
use quick_xml::Reader;

use crate::chart::ChartBounds;
use crate::chart_download::{
    build_progress, download_to_file, DownloadFailure, ProgressMetrics,
};
use crate::chart_inventory::{BundleRow, CatalogEntryRow, CatalogSourceRow};
use crate::chart_manifest::{CatalogEntryDraft, DEFAULT_KIND};
use crate::chart_source::{
    civil_date_to_epoch_secs, https_host_and_path, noaa_host_allowed, rfc3339_utc_to_epoch_secs,
    safe_component, AcquireContext,
};
use crate::settings::get_current_epoch_secs;

/// The explicit NOAA catalog endpoint the refresh command fetches.
pub const NOAA_CATALOG_URL: &str = "https://charts.noaa.gov/ENCs/ENCProdCat.xml";
pub const NOAA_SOURCE_ID: &str = "noaa-enc";
/// Ceiling for the catalog response (measured 10.5 MB; 32 MiB leaves headroom, not a free pass).
pub const MAX_CATALOG_BYTES: u64 = 32 * 1024 * 1024;
const MAX_CELLS: usize = 20_000;
/// Dataset zoom span of an archive produced by `scripts/chart-pipeline/convert-enc.mjs`.
const MIN_ZOOM: u8 = 9;
const MAX_ZOOM: u8 = 15;

/// The parsed catalog: source metadata + normalised entries + honest skip counts.
#[derive(Clone, Debug, PartialEq)]
pub struct NoaaCatalogDraft {
    pub catalog_id: String,
    pub title: String,
    pub issued_epoch_secs: i64,
    pub entries: Vec<CatalogEntryDraft>,
    pub skipped_cancelled: usize,
    pub skipped_other_status: usize,
    /// Active cells skipped because their `<cov>` polygon was missing, non-finite, empty or
    /// outside the world — per-cell, so one bad NOAA record cannot abort the whole import.
    pub skipped_no_coverage: usize,
}

#[derive(Default)]
struct CellBuilder {
    name: Option<String>,
    lname: Option<String>,
    cscale: Option<u32>,
    status: Option<String>,
    edtn: Option<i64>,
    updn: Option<i64>,
    uadt: Option<String>,
    isdt: Option<String>,
    zipfile_location: Option<String>,
    zipfile_size: Option<u64>,
    states: Vec<String>,
    regions: Vec<String>,
    min_lon: Option<f64>,
    max_lon: Option<f64>,
    min_lat: Option<f64>,
    max_lat: Option<f64>,
    pending_lat: Option<f64>,
    pending_lon: Option<f64>,
    coverage_invalid: bool,
}

impl CellBuilder {
    fn add_vertex(&mut self, lat: f64, lon: f64) {
        self.min_lat = Some(self.min_lat.map_or(lat, |value| value.min(lat)));
        self.max_lat = Some(self.max_lat.map_or(lat, |value| value.max(lat)));
        self.min_lon = Some(self.min_lon.map_or(lon, |value| value.min(lon)));
        self.max_lon = Some(self.max_lon.map_or(lon, |value| value.max(lon)));
    }
}

fn text_of(raw: &str) -> Result<String, String> {
    quick_xml::escape::unescape(raw)
        .map(|value| value.into_owned())
        .map_err(|err| format!("the catalog contains an invalid XML entity ({err})"))
}

fn path_is(stack: &[String], parts: &[&str]) -> bool {
    stack.len() == parts.len() && stack.iter().zip(parts).all(|(name, want)| name == want)
}

/// NOAA cell names are short uppercase alphanumerics (measured: 8 characters, e.g. `US5HOUCH`).
fn valid_cell_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 32
        && name
            .chars()
            .all(|ch| ch.is_ascii_uppercase() || ch.is_ascii_digit())
}

/// NOAA usage band is the third character of the cell name (1 overview … 6 berthing); an
/// unrecognised character yields an empty band rather than a guess.
fn scale_band_for(name: &str) -> String {
    match name.as_bytes().get(2).copied() {
        Some(b'1') => "overview",
        Some(b'2') => "general",
        Some(b'3') => "coastal",
        Some(b'4') => "approach",
        Some(b'5') => "harbour",
        Some(b'6') => "berthing",
        _ => "",
    }
    .to_string()
}

/// Validates that a cell's zip URL is https on a NOAA host and is exactly `/ENCs/<name>.zip`.
pub fn validate_noaa_cell_url(url: &str, cell_name: &str) -> Result<(), String> {
    let (host, path) = https_host_and_path(url)?;
    if !noaa_host_allowed(&host) {
        return Err(format!(
            "the catalog zip URL host \"{host}\" is not a NOAA ENC host"
        ));
    }
    let expected = format!("/ENCs/{cell_name}.zip");
    if path != expected {
        return Err(format!(
            "the catalog zip URL path \"{path}\" does not match \"{expected}\""
        ));
    }
    Ok(())
}

fn parse_num<T: std::str::FromStr>(value: &str, field: &str) -> Result<T, String> {
    value
        .trim()
        .parse::<T>()
        .map_err(|_| format!("the catalog field <{field}> is not a number (\"{value}\")"))
}

fn dedupe(values: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for value in values {
        let trimmed = value.trim();
        if !trimmed.is_empty() && !out.iter().any(|existing| existing == trimmed) {
            out.push(trimmed.to_string());
        }
    }
    out
}

fn apply_text(
    stack: &[String],
    value: &str,
    header_title: &mut Option<String>,
    dt_valid: &mut Option<String>,
    cell: Option<&mut CellBuilder>,
) -> Result<(), String> {
    if stack.len() < 3 || stack.first().map(String::as_str) != Some("EncProductCatalog") {
        return Ok(());
    }
    if path_is(stack, &["EncProductCatalog", "Header", "title"]) {
        *header_title = Some(value.to_string());
        return Ok(());
    }
    if path_is(stack, &["EncProductCatalog", "Header", "dt_valid"]) {
        *dt_valid = Some(value.to_string());
        return Ok(());
    }
    let Some(cell) = cell else {
        return Ok(());
    };
    if stack.len() == 3 && stack[1] == "cell" {
        match stack[2].as_str() {
            "name" => cell.name = Some(value.to_string()),
            "lname" => cell.lname = Some(value.to_string()),
            "status" => cell.status = Some(value.to_string()),
            "zipfile_location" => cell.zipfile_location = Some(value.to_string()),
            "cscale" => cell.cscale = Some(parse_num::<u32>(value, "cscale")?),
            "edtn" => cell.edtn = Some(parse_num::<i64>(value, "edtn")?),
            "updn" => cell.updn = Some(parse_num::<i64>(value, "updn")?),
            "zipfile_size" => cell.zipfile_size = Some(parse_num::<u64>(value, "zipfile_size")?),
            "uadt" => cell.uadt = Some(value.to_string()),
            "isdt" => cell.isdt = Some(value.to_string()),
            _ => {}
        }
        return Ok(());
    }
    if stack.len() == 4 && stack[1] == "cell" {
        match (stack[2].as_str(), stack[3].as_str()) {
            ("states", "state") => cell.states.push(value.to_string()),
            ("regions", "region") => cell.regions.push(value.to_string()),
            _ => {}
        }
        return Ok(());
    }
    if stack.len() == 6
        && stack[1] == "cell"
        && stack[2] == "cov"
        && stack[3] == "panel"
        && stack[4] == "vertex"
    {
        match stack[5].as_str() {
            "lat" => cell.pending_lat = Some(parse_num::<f64>(value, "lat")?),
            "long" => cell.pending_lon = Some(parse_num::<f64>(value, "long")?),
            _ => return Ok(()),
        }
        if let (Some(lat), Some(lon)) = (cell.pending_lat, cell.pending_lon) {
            if !lat.is_finite() || !lon.is_finite() {
                // A non-finite vertex is a per-cell coverage defect; finalize_cell skips the cell
                // (and counts it) instead of aborting the whole catalog import.
                cell.coverage_invalid = true;
            } else {
                cell.add_vertex(lat, lon);
            }
            cell.pending_lat = None;
            cell.pending_lon = None;
        }
    }
    Ok(())
}


fn finalize_cell(
    cell: CellBuilder,
    skipped_cancelled: &mut usize,
    skipped_other_status: &mut usize,
    skipped_no_coverage: &mut usize,
    seen: &mut HashSet<String>,
) -> Result<Option<CatalogEntryDraft>, String> {
    let status = cell.status.clone().unwrap_or_default();
    if status.eq_ignore_ascii_case("Cancelled") {
        *skipped_cancelled += 1;
        return Ok(None);
    }
    if !status.eq_ignore_ascii_case("Active") {
        *skipped_other_status += 1;
        return Ok(None);
    }
    let name = cell
        .name
        .clone()
        .filter(|value| valid_cell_name(value))
        .ok_or_else(|| "an Active cell has no valid <name>".to_string())?;
    let label = format!("cell {name}");
    if !seen.insert(name.clone()) {
        return Err(format!("duplicate cell name \"{name}\" in the catalog"));
    }
    if cell.cscale == Some(0) {
        return Err(format!("{label} states cscale 0"));
    }
    let url = cell
        .zipfile_location
        .clone()
        .ok_or_else(|| format!("{label} has no zipfile_location"))?;
    validate_noaa_cell_url(&url, &name).map_err(|err| format!("{label}: {err}"))?;
    let size = cell
        .zipfile_size
        .ok_or_else(|| format!("{label} has no zipfile_size"))?;
    if size == 0 {
        return Err(format!("{label} states a zero zipfile_size"));
    }
    if cell.coverage_invalid {
        log::warn!("chart: NOAA cell {name} skipped — non-finite coverage vertex");
        *skipped_no_coverage += 1;
        return Ok(None);
    }
    let (Some(min_lon), Some(max_lon), Some(min_lat), Some(max_lat)) =
        (cell.min_lon, cell.max_lon, cell.min_lat, cell.max_lat)
    else {
        log::warn!(
            "chart: NOAA cell {name} skipped — no coverage polygon (<cov>) to derive bounds from"
        );
        *skipped_no_coverage += 1;
        return Ok(None);
    };
    if ![min_lon, max_lon, min_lat, max_lat]
        .iter()
        .all(|value| value.is_finite())
    {
        log::warn!("chart: NOAA cell {name} skipped — non-finite coverage bound");
        *skipped_no_coverage += 1;
        return Ok(None);
    }
    if min_lon < -180.0 || max_lon > 180.0 || min_lat < -90.0 || max_lat > 90.0 {
        log::warn!(
            "chart: NOAA cell {name} skipped — coverage [{min_lon}, {min_lat}, {max_lon}, {max_lat}] is outside the world"
        );
        *skipped_no_coverage += 1;
        return Ok(None);
    }
    if min_lon >= max_lon || min_lat >= max_lat {
        log::warn!("chart: NOAA cell {name} skipped — empty coverage bounding box");
        *skipped_no_coverage += 1;
        return Ok(None);
    }
    let title = cell
        .lname
        .clone()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| name.clone());
    let revision = match (cell.edtn, cell.updn) {
        (Some(edition), Some(update)) => format!("{edition}.{update}"),
        _ => String::new(),
    };
    let updated = match cell.uadt.as_deref() {
        Some(value) if !value.trim().is_empty() => civil_date_to_epoch_secs(value)
            .map_err(|err| format!("{label} uadt: {err}"))?,
        _ => 0,
    };
    let issued = match cell.isdt.as_deref() {
        Some(value) if !value.trim().is_empty() => civil_date_to_epoch_secs(value)
            .map_err(|err| format!("{label} isdt: {err}"))?,
        _ => 0,
    };
    let states = dedupe(&cell.states)
        .into_iter()
        .map(|value| value.to_ascii_uppercase())
        .collect();
    let regions = dedupe(&cell.regions);
    Ok(Some(CatalogEntryDraft {
        entry_id: format!("{NOAA_SOURCE_ID}:{name}"),
        kind: DEFAULT_KIND.to_string(),
        title: title.trim().to_string(),
        region: regions.join(","),
        states,
        scale_band: scale_band_for(&name),
        bounds: ChartBounds {
            min_longitude: min_lon,
            min_latitude: min_lat,
            max_longitude: max_lon,
            max_latitude: max_lat,
        },
        min_zoom: MIN_ZOOM,
        max_zoom: MAX_ZOOM,
        bytes: Some(size),
        sha256: String::new(),
        source_kind: NOAA_SOURCE_ID.to_string(),
        source_ref: url,
        source_revision: revision,
        source_updated_epoch_secs: updated,
        source_status: status.trim().to_string(),
        payload_form: "s57-enc-zip".to_string(),
        catalog_issued_epoch_secs: issued,
    }))
}

/// Parses and validates NOAA's `ENCProdCat.xml` text.
pub fn parse_catalog(xml: &str) -> Result<NoaaCatalogDraft, String> {
    if xml.len() as u64 > MAX_CATALOG_BYTES {
        return Err(format!(
            "the NOAA catalog is {} bytes — larger than the {MAX_CATALOG_BYTES} byte ceiling",
            xml.len()
        ));
    }
    let mut reader = Reader::from_str(xml);
    let mut stack: Vec<String> = Vec::new();
    let mut header_title: Option<String> = None;
    let mut dt_valid: Option<String> = None;
    let mut cell: Option<CellBuilder> = None;
    let mut entries: Vec<CatalogEntryDraft> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let mut skipped_cancelled = 0_usize;
    let mut skipped_other_status = 0_usize;
    let mut skipped_no_coverage = 0_usize;
    let mut root_ok = false;
    let mut cell_count = 0_usize;

    loop {
        let event = reader
            .read_event()
            .map_err(|err| format!("the NOAA catalog is not well-formed XML ({err})"))?;
        match event {
            Event::Start(start) => {
                let name = start.name().as_ref().to_string();
                if stack.is_empty() {
                    if name != "EncProductCatalog" {
                        return Err(format!(
                            "the NOAA catalog root element is \"{name}\", not EncProductCatalog"
                        ));
                    }
                    root_ok = true;
                }
                if name == "cell" {
                    cell_count += 1;
                    if cell_count > MAX_CELLS {
                        return Err(format!(
                            "the NOAA catalog lists more than {MAX_CELLS} cells"
                        ));
                    }
                    cell = Some(CellBuilder::default());
                }
                stack.push(name);
            }
            Event::End(end) => {
                let name = end.name().as_ref().to_string();
                stack.pop();
                if name == "cell" {
                    if let Some(builder) = cell.take() {
                        if let Some(entry) = finalize_cell(
                            builder,
                            &mut skipped_cancelled,
                            &mut skipped_other_status,
                            &mut skipped_no_coverage,
                            &mut seen,
                        )? {
                            entries.push(entry);
                        }
                    }
                }
            }
            Event::Text(text) => {
                let value = text_of(text.as_ref())?;
                let trimmed = value.trim();
                if !trimmed.is_empty() {
                    apply_text(
                        &stack,
                        trimmed,
                        &mut header_title,
                        &mut dt_valid,
                        cell.as_mut(),
                    )?;
                }
            }
            Event::CData(data) => {
                let value = data.as_ref().to_string();
                let trimmed = value.trim();
                if !trimmed.is_empty() {
                    apply_text(
                        &stack,
                        trimmed,
                        &mut header_title,
                        &mut dt_valid,
                        cell.as_mut(),
                    )?;
                }
            }
            Event::Eof => break,
            _ => {}
        }
    }

    if !root_ok {
        return Err("the NOAA catalog has no EncProductCatalog root element".to_string());
    }
    if !stack.is_empty() {
        return Err("the NOAA catalog ended inside an unclosed element".to_string());
    }
    let dt = dt_valid
        .ok_or_else(|| "the NOAA catalog header has no dt_valid timestamp".to_string())?;
    let issued_epoch_secs = rfc3339_utc_to_epoch_secs(&dt)
        .map_err(|err| format!("the NOAA catalog header dt_valid: {err}"))?;
    if entries.is_empty() {
        return Err(
            "the NOAA catalog lists no Active ENC cells with usable coverage".to_string(),
        );
    }
    Ok(NoaaCatalogDraft {
        catalog_id: NOAA_SOURCE_ID.to_string(),
        title: header_title
            .filter(|value| !value.trim().is_empty())
            .unwrap_or_else(|| "NOAA ENC Product Catalog".to_string()),
        issued_epoch_secs,
        entries,
        skipped_cancelled,
        skipped_other_status,
        skipped_no_coverage,
    })
}

/// Ceilings for one extracted NOAA exchange-set bundle.
const MAX_BUNDLE_ENTRIES: usize = 512;
const MAX_BUNDLE_UNCOMPRESSED_BYTES: u64 = 256 * 1024 * 1024;

fn emit_phase(
    ctx: &AcquireContext<'_>,
    entry: &CatalogEntryRow,
    phase: &str,
    bytes: u64,
    total: Option<u64>,
) {
    (ctx.emit)(build_progress(
        ctx.job_id,
        Some(&entry.entry_id),
        phase,
        ctx.entry_index,
        ctx.entry_count,
        bytes,
        total,
        ProgressMetrics {
            bytes_remaining: total.map(|value| value.saturating_sub(bytes)),
            eta_seconds: None,
            bytes_per_second: None,
        },
    ));
}

fn discard_path(path: &Path) {
    if !path.exists() {
        return;
    }
    let removed = if path.is_dir() {
        fs::remove_dir_all(path)
    } else {
        fs::remove_file(path)
    };
    if let Err(err) = removed {
        log::warn!(
            "chart: the NOAA staging path {} could not be removed ({err})",
            path.display()
        );
    }
}

/// Downloads, verifies and extracts one NOAA ENC exchange-set zip into
/// `<charts>/sources/noaa/<CELL>/<revision>/` and returns its bundle record.
///
/// Everything lands in `.staging` first; the verified bundle replaces the previous revision only
/// after a complete extraction.  A cancelled or failed download leaves no partial file and no
/// bundle directory behind.
pub fn acquire_enc_bundle(
    _source: &CatalogSourceRow,
    entry: &CatalogEntryRow,
    ctx: &AcquireContext<'_>,
) -> Result<BundleRow, String> {
    let cell = entry
        .entry_id
        .strip_prefix("noaa-enc:")
        .ok_or_else(|| format!("entry {} is not a NOAA ENC cell", entry.entry_id))?;
    if !valid_cell_name(cell) {
        return Err(format!("NOAA cell name \"{cell}\" is not valid"));
    }
    validate_noaa_cell_url(&entry.source_ref, cell)?;
    let revision_label = if entry.source_revision.trim().is_empty() {
        "unversioned"
    } else {
        entry.source_revision.trim()
    };
    let revision = safe_component(revision_label)?;
    let cell_component = safe_component(cell)?;
    let job_tag = safe_component(ctx.job_id)?;
    let staging_root = ctx.charts_root.join(".staging");
    fs::create_dir_all(&staging_root).map_err(|err| {
        format!(
            "the staging folder {} could not be created ({err})",
            staging_root.display()
        )
    })?;
    let part = staging_root.join(format!("noaa-{job_tag}-{}.part", ctx.entry_index));
    let extract_stage = staging_root.join(format!(
        "noaa-{job_tag}-{}-extract",
        ctx.entry_index
    ));
    discard_path(&extract_stage);

    let downloaded = match download_to_file(
        &entry.source_ref,
        &part,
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
            discard_path(&part);
            return Err("cancelled by operator".to_string());
        }
        Err(DownloadFailure::Failed(reason)) => {
            discard_path(&part);
            return Err(reason);
        }
    };

    emit_phase(
        ctx,
        entry,
        "verify",
        downloaded.bytes,
        Some(downloaded.bytes),
    );
    if let Err(reason) = extract_bundle(&part, &extract_stage, cell, ctx.cancel) {
        discard_path(&extract_stage);
        discard_path(&part);
        return Err(reason);
    }
    emit_phase(
        ctx,
        entry,
        "extract",
        downloaded.bytes,
        Some(downloaded.bytes),
    );
    let cell_dir = extract_stage.join("ENC_ROOT").join(cell);
    if !contains_base_cell_file(&cell_dir, cell) {
        discard_path(&extract_stage);
        discard_path(&part);
        return Err(format!(
            "the NOAA bundle for {cell} contains no {cell}.000 cell file"
        ));
    }
    let final_dir = ctx
        .charts_root
        .join("sources")
        .join("noaa")
        .join(&cell_component)
        .join(&revision);
    if let Some(parent) = final_dir.parent() {
        fs::create_dir_all(parent).map_err(|err| {
            format!(
                "the NOAA source folder {} could not be created ({err})",
                parent.display()
            )
        })?;
    }
    if final_dir.exists() {
        fs::remove_dir_all(&final_dir).map_err(|err| {
            format!(
                "the previous NOAA bundle {} could not be replaced ({err})",
                final_dir.display()
            )
        })?;
    }
    if let Err(err) = fs::rename(&extract_stage, &final_dir) {
        discard_path(&extract_stage);
        discard_path(&part);
        return Err(format!(
            "the extracted NOAA bundle could not be moved into place ({err})"
        ));
    }
    let zip_final = final_dir.join("bundle.zip");
    if let Err(err) = fs::rename(&part, &zip_final) {
        discard_path(&part);
        return Err(format!(
            "the verified NOAA bundle could not be kept beside its extraction ({err})"
        ));
    }
    let bundle_rel_path = format!("sources/noaa/{cell_component}/{revision}/bundle.zip");
    Ok(BundleRow {
        entry_id: entry.entry_id.clone(),
        source_id: NOAA_SOURCE_ID.to_string(),
        revision: entry.source_revision.trim().to_string(),
        bundle_sha256: downloaded.sha256,
        bundle_bytes: downloaded.bytes,
        bundle_rel_path,
        downloaded_epoch_secs: get_current_epoch_secs(),
    })
}


/// Extracts a NOAA exchange-set zip into `dest_dir`.  Only members under `ENC_ROOT/<cell>/`
/// (plus the two directory entries themselves) are extracted; regular bundle-root metadata files
/// directly under `ENC_ROOT/` (exact depth 2: `.txt` files such as `ENC_ROOT/README.TXT` /
/// `ENC_ROOT/USERAGREEMENT.TXT`, or `ENC_ROOT/CATALOG.031`, case-insensitive) are skipped without
/// extracting.  Traversal names, backslashes, symlinks, directories posing as root metadata,
/// other roots, an oversize entry count and an oversize uncompressed total are refused.  Checks
/// `cancel` between members.
pub fn extract_bundle(
    zip_path: &Path,
    dest_dir: &Path,
    cell: &str,
    cancel: &crate::chart_download::CancelFlag,
) -> Result<(), String> {
    let file = fs::File::open(zip_path)
        .map_err(|err| format!("the NOAA bundle {} could not be opened ({err})", zip_path.display()))?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|err| format!("the NOAA bundle is not a readable zip ({err})"))?;
    if archive.len() == 0 {
        return Err("the NOAA bundle is empty".to_string());
    }
    if archive.len() > MAX_BUNDLE_ENTRIES {
        return Err(format!(
            "the NOAA bundle has {} entries — more than the {MAX_BUNDLE_ENTRIES} this build accepts",
            archive.len()
        ));
    }
    let cell_root = format!("ENC_ROOT/{cell}");
    fs::create_dir_all(dest_dir).map_err(|err| {
        format!(
            "the extraction folder {} could not be created ({err})",
            dest_dir.display()
        )
    })?;
    let mut total_written: u64 = 0;
    for index in 0..archive.len() {
        if cancel.is_cancelled() {
            return Err("cancelled by operator".to_string());
        }
        let mut member = archive
            .by_index(index)
            .map_err(|err| format!("the NOAA bundle member {index} could not be read ({err})"))?;
        let name = member
            .name()
            .map_err(|err| format!("the NOAA bundle member {index} has an unreadable name ({err})"))?
            .into_owned();
        if name.contains('\\') {
            return Err(format!(
                "the NOAA bundle member \"{name}\" contains a backslash — refusing the archive"
            ));
        }
        if name.split('/').any(|part| part == ".." || part == ".") {
            return Err(format!(
                "the NOAA bundle member \"{name}\" contains a traversal segment — refusing the archive"
            ));
        }
        let trimmed = name.trim_end_matches('/');
        let cell_prefix = format!("{cell_root}/");
        let is_cell_member =
            trimmed == "ENC_ROOT" || trimmed == cell_root || trimmed.starts_with(&cell_prefix);
        // Bundle-root metadata (`ENC_ROOT/<filename>` at exact depth 2): `.txt` files NOAA ships
        // beside the cell (README.TXT, USERAGREEMENT.TXT, …) and the exchange-set CATALOG.031 are
        // ignored — never extracted — while staying subject to the traversal/backslash/symlink/
        // directory checks.
        let root_metadata_file = {
            let parts: Vec<&str> = trimmed.split('/').collect();
            let is_root_filename = parts.len() == 2 && parts[0] == "ENC_ROOT";
            let is_txt = parts.len() == 2
                && parts[1].len() > 4
                && parts[1].to_ascii_lowercase().ends_with(".txt");
            let is_catalog = parts.len() == 2 && parts[1].eq_ignore_ascii_case("CATALOG.031");
            is_root_filename && (is_txt || is_catalog)
        };
        if !is_cell_member && !root_metadata_file {
            return Err(format!(
                "the NOAA bundle member \"{name}\" is outside ENC_ROOT/{cell}/ and is not a bundle-root metadata file — refusing the archive"
            ));
        }
        if let Some(mode) = member.unix_mode() {
            if mode & 0o170000 == 0o120000 {
                return Err(format!(
                    "the NOAA bundle member \"{name}\" is a symbolic link — refusing the archive"
                ));
            }
        }
        if root_metadata_file {
            if member.is_dir() {
                return Err(format!(
                    "the NOAA bundle metadata entry \"{name}\" must be a file, not a directory"
                ));
            }
            log::debug!("chart: skipped NOAA bundle-root metadata file {name} (not extracted)");
            continue;
        }
        let relative = member.enclosed_name().ok_or_else(|| {
            format!("the NOAA bundle member \"{name}\" escapes the extraction root")
        })?;
        let destination = dest_dir.join(&relative);
        if member.is_dir() {
            fs::create_dir_all(&destination).map_err(|err| {
                format!(
                    "the NOAA bundle folder {} could not be created ({err})",
                    destination.display()
                )
            })?;
            continue;
        }
        let announced = member.size();
        if total_written.saturating_add(announced) > MAX_BUNDLE_UNCOMPRESSED_BYTES {
            return Err(format!(
                "the NOAA bundle expands past the {MAX_BUNDLE_UNCOMPRESSED_BYTES} byte ceiling — refusing the archive"
            ));
        }
        if let Some(parent) = destination.parent() {
            fs::create_dir_all(parent).map_err(|err| {
                format!(
                    "the NOAA bundle folder {} could not be created ({err})",
                    parent.display()
                )
            })?;
        }
        let mut out = fs::File::create(&destination).map_err(|err| {
            format!(
                "the NOAA bundle member {name} could not be written ({err})"
            )
        })?;
        let remaining_cap = MAX_BUNDLE_UNCOMPRESSED_BYTES.saturating_sub(total_written);
        let mut limited = (&mut member).take(remaining_cap.saturating_add(1));
        let written = std::io::copy(&mut limited, &mut out).map_err(|err| {
            format!("the NOAA bundle member {name} could not be extracted ({err})")
        })?;
        total_written = total_written.saturating_add(written);
        if total_written > MAX_BUNDLE_UNCOMPRESSED_BYTES {
            return Err(format!(
                "the NOAA bundle expands past the {MAX_BUNDLE_UNCOMPRESSED_BYTES} byte ceiling — refusing the archive"
            ));
        }
    }
    if total_written == 0 {
        return Err("the NOAA bundle contains no files".to_string());
    }
    Ok(())
}

/// Whether `<dir>` (recursively) holds the cell's `<CELL>.000` base file.
fn contains_base_cell_file(dir: &Path, cell: &str) -> bool {
    let wanted = format!("{}.000", cell.to_ascii_uppercase());
    let mut stack = vec![dir.to_path_buf()];
    while let Some(current) = stack.pop() {
        let Ok(entries) = fs::read_dir(&current) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                stack.push(path);
            } else if entry
                .file_name()
                .to_string_lossy()
                .eq_ignore_ascii_case(&wanted)
            {
                return true;
            }
        }
    }
    false
}


#[cfg(test)]
mod tests {
    use super::*;

    const CATALOG_HEAD: &str = r#"<?xml version="1.0" encoding="UTF-8" ?>
<EncProductCatalog>
  <Header>
    <title>ENC Product Catalog</title>
    <date_created>2026-12-19</date_created>
    <dt_valid>2026-12-19T05:57:54Z</dt_valid>
  </Header>"#;

    fn active_cell(name: &str) -> String {
        format!(
            r#"  <cell>
    <name>{name}</name>
    <lname>Texas - Houston Ship Channel</lname>
    <cscale>22000</cscale>
    <status>Active</status>
    <coast_guard_districts><coast_guard_district>8</coast_guard_district></coast_guard_districts>
    <states><state>TX</state><state>LA</state></states>
    <regions><region>17</region></regions>
    <zipfile_location>https://www.charts.noaa.gov/ENCs/{name}.zip</zipfile_location>
    <zipfile_datetime>20261219_005204</zipfile_datetime>
    <zipfile_datetime_iso8601>2026-12-19T05:52:04Z</zipfile_datetime_iso8601>
    <zipfile_size>71062</zipfile_size>
    <edtn>6</edtn>
    <updn>2</updn>
    <uadt>2026-08-17</uadt>
    <isdt>2026-08-17</isdt>
    <cov><panel><panel_no>1</panel_no><type>E</type>
      <vertex><lat>29.4</lat><long>-95.2</long></vertex>
      <vertex><lat>29.9</lat><long>-94.7</long></vertex>
      <vertex><lat>29.5</lat><long>-94.6</long></vertex>
    </panel></cov>
  </cell>"#
        )
    }

    fn cancelled_cell(name: &str) -> String {
        format!(
            r#"  <cell>
    <name>{name}</name>
    <lname>Old cell</lname>
    <status>Cancelled</status>
    <zipfile_location>https://www.charts.noaa.gov/ENCs/{name}.zip</zipfile_location>
    <zipfile_size>100</zipfile_size>
  </cell>"#
        )
    }

    fn catalog(body: &str) -> String {
        format!("{CATALOG_HEAD}\n{body}\n</EncProductCatalog>")
    }

    #[test]
    fn a_valid_catalog_normalises_cells_and_skips_cancelled_ones() {
        let xml = catalog(&format!(
            "{}\n{}",
            active_cell("US5HOUCH"),
            cancelled_cell("US1OLDAA")
        ));
        let draft = parse_catalog(&xml).expect("valid catalog");
        assert_eq!(draft.catalog_id, "noaa-enc");
        assert_eq!(draft.title, "ENC Product Catalog");
        assert_eq!(draft.skipped_cancelled, 1);
        assert_eq!(draft.skipped_other_status, 0);
        assert_eq!(draft.skipped_no_coverage, 0);
        assert_eq!(draft.entries.len(), 1);
        let entry = &draft.entries[0];
        assert_eq!(entry.entry_id, "noaa-enc:US5HOUCH");
        assert_eq!(entry.kind, "s57-pmtiles");
        assert_eq!(entry.payload_form, "s57-enc-zip");
        assert_eq!(entry.source_kind, "noaa-enc");
        assert_eq!(entry.title, "Texas - Houston Ship Channel");
        assert_eq!(entry.region, "17");
        assert_eq!(entry.states, vec!["TX".to_string(), "LA".to_string()]);
        assert_eq!(entry.scale_band, "harbour");
        assert_eq!(entry.source_revision, "6.2");
        assert_eq!(entry.source_status, "Active");
        assert_eq!(entry.bytes, Some(71062));
        assert!(entry.sha256.is_empty(), "NOAA publishes no checksum");
        assert_eq!(entry.min_zoom, 9);
        assert_eq!(entry.max_zoom, 15);
        assert_eq!(entry.source_ref, "https://www.charts.noaa.gov/ENCs/US5HOUCH.zip");
        assert!((entry.bounds.min_longitude + 95.2).abs() < 1e-9);
        assert!((entry.bounds.max_latitude - 29.9).abs() < 1e-9);
        assert!(entry.catalog_issued_epoch_secs > 0);
        assert!(entry.source_updated_epoch_secs > 0);
    }

    #[test]
    fn a_bad_url_host_or_mismatched_cell_name_refuses_the_import() {
        let bad_host = catalog(&active_cell("US5HOUCH"))
            .replace("www.charts.noaa.gov", "evil.example");
        let err = parse_catalog(&bad_host).expect_err("host");
        assert!(err.contains("not a NOAA ENC host"), "{err}");

        let mismatch = catalog(&active_cell("US5HOUCH"))
            .replace("ENCs/US5HOUCH.zip", "ENCs/US5OTHER.zip");
        let err = parse_catalog(&mismatch).expect_err("mismatch");
        assert!(err.contains("does not match"), "{err}");
    }

    #[test]
    fn a_missing_root_or_header_date_is_refused() {
        let err = parse_catalog("<OtherCatalog></OtherCatalog>").expect_err("root");
        assert!(err.contains("root element"), "{err}");

        let no_date = catalog(&active_cell("US5HOUCH"))
            .replace("<dt_valid>2026-12-19T05:57:54Z</dt_valid>", "");
        let err = parse_catalog(&no_date).expect_err("dt_valid");
        assert!(err.contains("dt_valid"), "{err}");
    }

    #[test]
    fn a_cell_with_out_of_range_coverage_is_skipped_beside_a_valid_cell() {
        let out_of_range = active_cell("US1GLBCR").replace("<long>-95.2</long>", "<long>200.0</long>");
        let xml = catalog(&format!("{}\n{}", out_of_range, active_cell("US5HOUCH")));
        let draft = parse_catalog(&xml).expect("catalog still imports");
        assert_eq!(draft.skipped_no_coverage, 1);
        assert_eq!(draft.entries.len(), 1);
        assert_eq!(draft.entries[0].entry_id, "noaa-enc:US5HOUCH");

        let no_cov = active_cell("US1GLBCA")
            .replace("<cov>", "<x>")
            .replace("</cov>", "</x>");
        let xml = catalog(&format!("{}\n{}", no_cov, active_cell("US5HOUCH")));
        let draft = parse_catalog(&xml).expect("missing coverage skips the cell");
        assert_eq!(draft.skipped_no_coverage, 1);
        assert_eq!(draft.entries.len(), 1);

        // A catalog whose only Active cell is unusable still refuses — with a named reason.
        let only_bad = catalog(&out_of_range);
        let err = parse_catalog(&only_bad).expect_err("no usable cell");
        assert!(err.contains("no Active ENC cells"), "{err}");
    }

    #[test]
    fn duplicate_cells_and_empty_catalogs_are_refused() {
        let dup = catalog(&format!("{}\n{}", active_cell("US5HOUCH"), active_cell("US5HOUCH")));
        let err = parse_catalog(&dup).expect_err("duplicate");
        assert!(err.contains("duplicate cell name"), "{err}");

        let empty = catalog(&cancelled_cell("US1OLDAA"));
        let err = parse_catalog(&empty).expect_err("no active cells");
        assert!(err.contains("no Active ENC cells"), "{err}");

        let malformed = format!("{CATALOG_HEAD}");
        assert!(parse_catalog(&malformed).is_err());
    }

    #[test]
    fn scale_bands_come_from_the_cell_name_character() {
        assert_eq!(scale_band_for("US5HOUCH"), "harbour");
        assert_eq!(scale_band_for("US4TX1MK"), "approach");
        assert_eq!(scale_band_for("US3LA1BC"), "coastal");
        assert_eq!(scale_band_for("US2GOACB"), "general");
        assert_eq!(scale_band_for("US1EEZ1M"), "overview");
        assert_eq!(scale_band_for("US6QQQQQ"), "berthing");
        assert_eq!(scale_band_for("USXQQQQQ"), "");
    }
    fn write_test_zip(path: &Path, entries: &[(&str, &[u8])]) {
        let file = fs::File::create(path).expect("zip file");
        let mut writer = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default();
        for (name, bytes) in entries {
            writer.start_file(*name, options).expect("zip entry");
            std::io::Write::write_all(&mut writer, bytes).expect("zip write");
        }
        writer.finish().expect("zip finish");
    }

    #[test]
    fn extracting_a_bundle_accepts_only_the_cells_exchange_set() {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|elapsed| elapsed.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("tmt-zip-{unique}"));
        fs::create_dir_all(&dir).expect("tmp");
        let cancel = crate::chart_download::CancelFlag::new();

        let good = dir.join("good.zip");
        write_test_zip(
            &good,
            &[
                ("ENC_ROOT/README.TXT", b"NOAA exchange set readme"),
                ("ENC_ROOT/CATALOG.031", b"root exchange catalog"),
                ("ENC_ROOT/US5HOUCH/US5HOUCH.000", b"cell"),
                ("ENC_ROOT/US5HOUCH/US5HOUCH.001", b"update"),
                ("ENC_ROOT/US5HOUCH/CATALOG.031", b"catalog"),
            ],
        );
        let out = dir.join("out");
        extract_bundle(&good, &out, "US5HOUCH", &cancel).expect("extract");
        assert!(out.join("ENC_ROOT/US5HOUCH/US5HOUCH.000").is_file());
        assert!(out.join("ENC_ROOT/US5HOUCH/CATALOG.031").is_file());
        assert!(
            !out.join("ENC_ROOT/README.TXT").exists(),
            "bundle-root text metadata is skipped, not extracted"
        );
        assert!(
            !out.join("ENC_ROOT/CATALOG.031").exists(),
            "bundle-root CATALOG.031 is skipped, not extracted"
        );
        assert!(contains_base_cell_file(
            &out.join("ENC_ROOT").join("US5HOUCH"),
            "US5HOUCH"
        ));

        let wrong_cell = dir.join("wrong.zip");
        write_test_zip(
            &wrong_cell,
            &[("ENC_ROOT/US5OTHER/US5OTHER.000", b"cell")],
        );
        assert!(extract_bundle(&wrong_cell, &dir.join("out2"), "US5HOUCH", &cancel).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn bundle_root_metadata_files_are_skipped_while_escapes_are_refused() {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|elapsed| elapsed.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("tmt-zip-readme-{unique}"));
        fs::create_dir_all(&dir).expect("tmp");
        let cancel = crate::chart_download::CancelFlag::new();

        let good = dir.join("with-root-metadata.zip");
        write_test_zip(
            &good,
            &[
                ("ENC_ROOT/README.TXT", b"NOAA exchange set readme"),
                ("ENC_ROOT/USERAGREEMENT.TXT", b"user agreement"),
                ("ENC_ROOT/CATALOG.031", b"root exchange catalog"),
                ("ENC_ROOT/US5HOUCH/US5HOUCH.000", b"cell"),
            ],
        );
        let out = dir.join("out");
        extract_bundle(&good, &out, "US5HOUCH", &cancel)
            .expect("bundle-root metadata files beside the cell are accepted");
        assert!(
            !out.join("ENC_ROOT/README.TXT").exists(),
            "README.TXT is skipped, not extracted"
        );
        assert!(
            !out.join("ENC_ROOT/USERAGREEMENT.TXT").exists(),
            "USERAGREEMENT.TXT is skipped, not extracted"
        );
        assert!(
            !out.join("ENC_ROOT/CATALOG.031").exists(),
            "CATALOG.031 at the bundle root is skipped, not extracted"
        );
        assert!(out.join("ENC_ROOT/US5HOUCH/US5HOUCH.000").is_file());

        // Nested, non-.txt and depth-1 root files are still refused.
        let other_readme = dir.join("other-readme.zip");
        write_test_zip(&other_readme, &[("ENC_ROOT/OTHER/README.TXT", b"x")]);
        assert!(
            extract_bundle(&other_readme, &dir.join("out-readme"), "US5HOUCH", &cancel).is_err()
        );
        let root_escape = dir.join("root-escape.zip");
        write_test_zip(&root_escape, &[("README.TXT", b"x")]);
        assert!(
            extract_bundle(&root_escape, &dir.join("out-root"), "US5HOUCH", &cancel).is_err()
        );
        let non_text = dir.join("foo-exe.zip");
        write_test_zip(&non_text, &[("ENC_ROOT/foo.exe", b"x")]);
        assert!(extract_bundle(&non_text, &dir.join("out-exe"), "US5HOUCH", &cancel).is_err());

        // Traversal is refused in cell paths and in the bundle-root path alike.
        let traversal = dir.join("traversal.zip");
        write_test_zip(&traversal, &[("ENC_ROOT/US5HOUCH/../../evil.txt", b"x")]);
        assert!(extract_bundle(&traversal, &dir.join("out3"), "US5HOUCH", &cancel).is_err());
        let readme_traversal = dir.join("readme-traversal.zip");
        write_test_zip(&readme_traversal, &[("ENC_ROOT/../README.TXT", b"x")]);
        assert!(
            extract_bundle(&readme_traversal, &dir.join("out4"), "US5HOUCH", &cancel).is_err()
        );
        let _ = fs::remove_dir_all(&dir);
    }
}

