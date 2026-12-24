// src-tauri/src/chart_manifest.rs
// The chart catalog manifest: a small local JSON document, validated in Rust before a single row is
// written.  Pure on purpose — no Tauri, no SQL, no filesystem read — so the whole validation matrix
// runs under `cargo test --lib`.
//
// Four rules the format obeys:
//
//   * **One bad entry refuses the whole manifest.**  Validating every entry before the import
//     transaction keeps the catalog all-or-nothing; a half-imported catalog would show an operator
//     charts that are not really offered, with no way to tell which half arrived.
//
//   * **`kind` is a vocabulary, not a closed table check.**  `KNOWN_KINDS` owns the names; v1
//     installs `s57-pmtiles` only and accepts the reserved kinds into the catalog so the
//     discriminator is exercised (they are blocked at preview/install with a named reason).  An
//     unknown kind is refused at import because nothing could ever act on it.
//
//   * **Paths are relative and re-validated.**  A `local-file` `source_ref` must pass the shared
//     lexical check (`file_ops::safe_relative_path`); the canonical containment check belongs to
//     `chart_acquire`, which knows the manifest root.  A `url` source is accepted into the schema
//     as reserved and is never fetched in v1.
//
//   * **Timestamps are i64 epoch seconds (Rule 3).**  The effective issue time is the entry's own
//     (else the manifest-level one, else 0 = not recorded) so a query needs no fallback logic.

use std::collections::HashSet;

use serde::Deserialize;

use crate::chart::ChartBounds;
use crate::file_ops::safe_relative_path;

/// Every chart kind this build recognises.  Mirrored as `ChartKind` in `src/types.ts` — the
/// `check:catalog` gate asserts the two lists agree.
///
/// `s57-pmtiles` is the chart archive the catalog installs; `raster-tiles`, `bathymetry` and
/// `radar` are reserved display tiers (catalog-only — refused at install with the kind named).
/// `boem-blocks` (BOEM oil-and-gas lease blocks) and `usace-survey` (USACE hydrographic survey
/// sheets) are the **specialty overlay** kinds: they are installable through the ordinary
/// catalog / file flow, and an installed archive of either is drawn above the chart through the
/// overlay adapter seam (`src/chartOverlays.ts`) — never as the active chart archive.
pub const KNOWN_KINDS: [&str; 6] = [
    "s57-pmtiles",
    "raster-tiles",
    "bathymetry",
    "radar",
    "boem-blocks",
    "usace-survey",
];
/// The kinds this build can install: the S-57 chart archive and the two specialty overlay
/// archives.  The remaining `KNOWN_KINDS` (`raster-tiles`, `bathymetry`, `radar`) enter the
/// catalog and are refused at install with the kind named.
pub const INSTALLABLE_KINDS: [&str; 3] = ["s57-pmtiles", "boem-blocks", "usace-survey"];
/// The specialty **overlay** kinds (a subset of `INSTALLABLE_KINDS`): an installed archive of one
/// is drawn above the chart through the overlay adapter seam and is **never** the active chart
/// archive — the store refuses to activate one and the store never marks one active on install.
pub const OVERLAY_KINDS: [&str; 2] = ["boem-blocks", "usace-survey"];
/// The two roles an installed archive can play.  Mirrored as `ChartRole` in `src/types.ts`.
///
/// A **navigation** chart owns the map: framing, zoom bounds, the scale lock and the viewport
/// auto-switch are its alone.  An **overlay** archive (BOEM lease blocks, USACE survey) is drawn
/// above the navigation chart and never takes part in viewport control.  The role is derived once
/// from the archive's `kind` (`chart_role_for`) and published on `ChartCoverage.role` /
/// `ChartStatus.active_role` — every guard keys off that field, never off a kind or an id.
pub const CHART_ROLES: [&str; 2] = ["navigation", "overlay"];
/// Default when a manifest entry omits `kind`.
pub const DEFAULT_KIND: &str = "s57-pmtiles";
/// Every catalog source kind this build recognises (mirrored as `ChartSourceId` in `src/types.ts`).
/// `local-file` is the operator-picked manifest; `noaa-enc` is the remote NOAA ENC adapter
/// (S-57 exchange-set zips, converted in the pipeline); `openwaters-enc` is the OpenWaters
/// pre-baked NOAA ENC catalog (finished `.pmtiles` archives, installed with no conversion);
/// `url` stays reserved for a future generic remote manifest.
pub const SOURCE_KINDS: [&str; 4] = ["local-file", "noaa-enc", "openwaters-enc", "url"];
/// Source kinds a local manifest DOCUMENT may declare (the adapter seam owns the rest).
pub const MANIFEST_SOURCE_KINDS: [&str; 2] = ["local-file", "url"];
/// How an entry's payload is delivered: a finished PMTiles archive, or an S-57 exchange-set zip
/// that must be converted before it can be installed.  Mirrored as `ChartPayloadForm`.
pub const PAYLOAD_FORMS: [&str; 2] = ["pmtiles", "s57-enc-zip"];
/// Default payload form for a manifest entry.
pub const DEFAULT_PAYLOAD_FORM: &str = "pmtiles";
/// Ceiling for one manifest document; a catalog is a lightweight offer list, not a payload.
pub const MAX_MANIFEST_BYTES: u64 = 4 * 1024 * 1024;
/// Highest PMTiles zoom this reader supports (mirrors `MAX_SUPPORTED_ZOOM` in `chart.rs`).
const MAX_ZOOM: u8 = 22;
/// A catalog of ten thousand entries is already far past any shipboard workbook.
const MAX_ENTRIES: usize = 10_000;

/// The validated manifest, ready for `chart_inventory::replace_catalog`.
#[derive(Clone, Debug, PartialEq)]
pub struct ManifestDraft {
    pub catalog_id: String,
    pub title: String,
    pub issued_epoch_secs: i64,
    pub entries: Vec<CatalogEntryDraft>,
}

/// One validated catalog entry, with the effective issue time already resolved.
#[derive(Clone, Debug, PartialEq)]
pub struct CatalogEntryDraft {
    pub entry_id: String,
    pub kind: String,
    pub title: String,
    pub region: String,
    /// US state / area codes carried by the source (empty for a local manifest).
    pub states: Vec<String>,
    pub scale_band: String,
    pub bounds: ChartBounds,
    pub min_zoom: u8,
    pub max_zoom: u8,
    pub bytes: Option<u64>,
    pub sha256: String,
    pub source_kind: String,
    pub source_ref: String,
    /// Adapter-defined revision identity for update detection without a checksum (`edtn.updn`).
    pub source_revision: String,
    /// Epoch seconds the source last updated the chart (0 = not recorded).
    pub source_updated_epoch_secs: i64,
    /// Source status string (e.g. NOAA `Active`); empty when the source has none.
    pub source_status: String,
    /// `pmtiles` or `s57-enc-zip` (see `PAYLOAD_FORMS`).
    pub payload_form: String,
    pub catalog_issued_epoch_secs: i64,
}

#[derive(Deserialize)]
struct ManifestDoc {
    schema_version: u32,
    catalog_id: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    issued_epoch_secs: i64,
    entries: Vec<EntryDoc>,
}

#[derive(Deserialize)]
struct EntryDoc {
    entry_id: String,
    #[serde(default)]
    kind: Option<String>,
    title: String,
    #[serde(default)]
    region: String,
    #[serde(default)]
    scale_band: String,
    min_longitude: f64,
    min_latitude: f64,
    max_longitude: f64,
    max_latitude: f64,
    min_zoom: u8,
    max_zoom: u8,
    #[serde(default)]
    bytes: Option<u64>,
    #[serde(default)]
    sha256: String,
    #[serde(default)]
    source_kind: Option<String>,
    source_ref: String,
    #[serde(default)]
    issued_epoch_secs: Option<i64>,
}

/// Whether a kind may be installed by this build; a reserved kind answers with the reason.
pub fn installability(kind: &str) -> Result<(), String> {
    if INSTALLABLE_KINDS.contains(&kind) {
        return Ok(());
    }
    if KNOWN_KINDS.contains(&kind) {
        return Err(format!(
            "kind \"{kind}\" is reserved — this build installs {} only",
            INSTALLABLE_KINDS.join(", ")
        ));
    }
    Err(format!("kind \"{kind}\" is not a recognised chart kind"))
}

/// Whether an installed archive of `kind` is a specialty **overlay** rather than a chart: it is
/// drawn above the chart by the overlay adapter seam and never becomes the active chart archive.
pub fn is_overlay_kind(kind: &str) -> bool {
    OVERLAY_KINDS.contains(&kind)
}

/// The role an installed archive of `kind` plays — the single derivation behind
/// `ChartCoverage.role` and `ChartStatus.active_role` (`CHART_ROLES`).  An overlay kind is
/// `"overlay"`; every other kind (a chart, a reserved tier, an unknown string) is `"navigation"`,
/// so an unrecognised kind is never mistaken for an overlay.
pub fn chart_role_for(kind: &str) -> &'static str {
    if is_overlay_kind(kind) {
        CHART_ROLES[1]
    } else {
        CHART_ROLES[0]
    }
}

/// Whether a source kind can be acquired by this build.  `url` is a reserved schema value only.
///
/// (Superseded by `chart_source::source_support`, which also validates the payload form and the
/// adapter's download capability.)


/// Trims and bounds a text field; refuses control characters and (when required) an empty value.
fn clean_text(value: &str, what: &str, max: usize, required: bool) -> Result<String, String> {
    let trimmed = value.trim();
    if required && trimmed.is_empty() {
        return Err(format!("{what} must not be empty"));
    }
    if trimmed.chars().count() > max {
        return Err(format!("{what} is longer than {max} character(s)"));
    }
    if trimmed.chars().any(char::is_control) {
        return Err(format!("{what} contains a control character"));
    }
    Ok(trimmed.to_string())
}

/// Normalises a SHA-256 to lowercase hex, refusing anything that is not 64 hex characters.
fn clean_sha256(raw: &str, what: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    if trimmed.len() != 64 || !trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(format!(
            "{what} must be 64 hexadecimal characters when recorded"
        ));
    }
    Ok(trimmed.to_ascii_lowercase())
}

/// Parses and validates a manifest document (already read from disk, capped by the caller).
pub fn parse_manifest(raw: &str) -> Result<ManifestDraft, String> {
    let doc: ManifestDoc = serde_json::from_str(raw)
        .map_err(|err| format!("the manifest is not valid JSON for schema version 1 ({err})"))?;
    if doc.schema_version != 1 {
        return Err(format!(
            "unsupported manifest schema_version {} — this build reads version 1",
            doc.schema_version
        ));
    }
    let catalog_id = clean_text(&doc.catalog_id, "catalog_id", 128, true)?;
    let title = clean_text(&doc.title, "title", 200, false)?;
    if doc.issued_epoch_secs < 0 {
        return Err("issued_epoch_secs must not be negative".to_string());
    }
    if doc.entries.is_empty() {
        return Err("the manifest lists no entries".to_string());
    }
    if doc.entries.len() > MAX_ENTRIES {
        return Err(format!(
            "the manifest lists {} entries — more than the {MAX_ENTRIES} this build accepts",
            doc.entries.len()
        ));
    }

    let mut seen: HashSet<String> = HashSet::with_capacity(doc.entries.len());
    let mut entries = Vec::with_capacity(doc.entries.len());
    for (index, entry) in doc.entries.iter().enumerate() {
        let label = format!("entries[{index}]");
        let entry_id = clean_text(&entry.entry_id, &format!("{label}.entry_id"), 128, true)?;
        if !seen.insert(entry_id.clone()) {
            return Err(format!("duplicate entry_id \"{entry_id}\""));
        }
        let label = format!("entries[{index}] ({entry_id})");

        let kind = match entry.kind.as_deref() {
            Some(raw_kind) => {
                let normalised = raw_kind.trim().to_ascii_lowercase();
                if normalised.is_empty() {
                    DEFAULT_KIND.to_string()
                } else if KNOWN_KINDS.contains(&normalised.as_str()) {
                    normalised
                } else {
                    return Err(format!(
                        "{label}.kind \"{normalised}\" is not a recognised chart kind ({})",
                        KNOWN_KINDS.join(", ")
                    ));
                }
            }
            None => DEFAULT_KIND.to_string(),
        };
        let title = clean_text(&entry.title, &format!("{label}.title"), 200, true)?;
        let region = clean_text(&entry.region, &format!("{label}.region"), 64, false)?;
        let scale_band = clean_text(
            &entry.scale_band,
            &format!("{label}.scale_band"),
            64,
            false,
        )?;

        let bounds = ChartBounds {
            min_longitude: entry.min_longitude,
            min_latitude: entry.min_latitude,
            max_longitude: entry.max_longitude,
            max_latitude: entry.max_latitude,
        };
        if !bounds.min_longitude.is_finite()
            || !bounds.min_latitude.is_finite()
            || !bounds.max_longitude.is_finite()
            || !bounds.max_latitude.is_finite()
        {
            return Err(format!("{label} has a non-finite bound"));
        }
        if bounds.min_longitude < -180.0
            || bounds.max_longitude > 180.0
            || bounds.min_latitude < -90.0
            || bounds.max_latitude > 90.0
        {
            return Err(format!(
                "{label} has bounds outside the world (-180..180, -90..90)"
            ));
        }
        if bounds.min_longitude >= bounds.max_longitude
            || bounds.min_latitude >= bounds.max_latitude
        {
            return Err(format!("{label} has an empty or inverted bounding box"));
        }

        if entry.min_zoom > entry.max_zoom || entry.max_zoom > MAX_ZOOM {
            return Err(format!(
                "{label} declares zoom range {}-{}, which is not a valid range up to {MAX_ZOOM}",
                entry.min_zoom, entry.max_zoom
            ));
        }
        if entry.bytes == Some(0) {
            return Err(format!("{label}.bytes must be greater than zero when stated"));
        }
        let sha256 = clean_sha256(&entry.sha256, &format!("{label}.sha256"))?;

        let source_kind = match entry.source_kind.as_deref() {
            Some(raw_kind) => {
                let normalised = raw_kind.trim().to_ascii_lowercase();
                if normalised.is_empty() {
                    "local-file".to_string()
                } else if MANIFEST_SOURCE_KINDS.contains(&normalised.as_str()) {
                    normalised
                } else {
                    return Err(format!(
                        "{label}.source_kind \"{normalised}\" is not recognised (expected local-file or url)"
                    ));
                }
            }
            None => "local-file".to_string(),
        };
        let source_ref = clean_text(&entry.source_ref, &format!("{label}.source_ref"), 2048, true)?;
        if source_kind == "local-file" {
            safe_relative_path(&source_ref)
                .map_err(|err| format!("{label}.source_ref is not a safe relative path ({err})"))?;
        } else if !source_ref.starts_with("https://") {
            return Err(format!(
                "{label}.source_ref must start with https:// for a url source"
            ));
        }

        let entry_issued = entry.issued_epoch_secs.unwrap_or(doc.issued_epoch_secs);
        if entry_issued < 0 {
            return Err(format!("{label}.issued_epoch_secs must not be negative"));
        }

        entries.push(CatalogEntryDraft {
            entry_id,
            kind,
            title,
            region,
            states: Vec::new(),
            scale_band,
            bounds,
            min_zoom: entry.min_zoom,
            max_zoom: entry.max_zoom,
            bytes: entry.bytes,
            sha256,
            source_kind,
            source_ref,
            source_revision: String::new(),
            source_updated_epoch_secs: 0,
            source_status: String::new(),
            payload_form: DEFAULT_PAYLOAD_FORM.to_string(),
            catalog_issued_epoch_secs: entry_issued,
        });
    }

    Ok(ManifestDraft {
        catalog_id,
        title,
        issued_epoch_secs: doc.issued_epoch_secs,
        entries,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const SHA_A: &str = "2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae";

    fn entry_json(entry_id: &str, extra: &str) -> String {
        format!(
            r#"{{"entry_id":"{entry_id}","title":"Chart {entry_id}",
               "min_longitude":-119.1,"min_latitude":33.3,
               "max_longitude":-118.8,"max_latitude":33.6,
               "min_zoom":9,"max_zoom":15,"source_ref":"payloads/{entry_id}.pmtiles"{extra}}}"#
        )
    }

    fn manifest(entries: &[String]) -> String {
        format!(
            r#"{{"schema_version":1,"catalog_id":"test-catalog","title":"Test Catalog",
               "issued_epoch_secs":1766016000,"entries":[{}]}}"#,
            entries.join(",")
        )
    }

    #[test]
    fn parses_a_valid_manifest_with_defaults() {
        let raw = manifest(&[entry_json("s57-a", "")]);
        let draft = parse_manifest(&raw).expect("valid manifest");
        assert_eq!(draft.catalog_id, "test-catalog");
        assert_eq!(draft.entries.len(), 1);
        let entry = &draft.entries[0];
        assert_eq!(entry.kind, "s57-pmtiles");
        assert_eq!(entry.source_kind, "local-file");
        assert_eq!(entry.catalog_issued_epoch_secs, 1_766_016_000);
        assert_eq!(entry.sha256, "");
        assert!(entry.bytes.is_none());
    }

    #[test]
    fn an_entry_issue_time_overrides_the_manifest_value() {
        let raw = manifest(&[entry_json(
            "s57-a",
            r#","issued_epoch_secs":1700000000"#,
        )]);
        let draft = parse_manifest(&raw).expect("valid manifest");
        assert_eq!(draft.entries[0].catalog_issued_epoch_secs, 1_700_000_000);
    }

    #[test]
    fn sha256_is_normalised_to_lowercase_and_malformed_values_are_refused() {
        let upper = SHA_A.to_ascii_uppercase();
        let ok = manifest(&[entry_json("s57-a", &format!(r#","sha256":"{upper}""#))]);
        let draft = parse_manifest(&ok).expect("uppercase hex is valid");
        assert_eq!(draft.entries[0].sha256, SHA_A);

        let bad = manifest(&[entry_json("s57-a", r#","sha256":"abc123""#)]);
        let err = parse_manifest(&bad).expect_err("short hash must be refused");
        assert!(err.contains("64 hexadecimal"), "{err}");
    }

    #[test]
    fn an_unknown_schema_version_is_refused() {
        let raw = manifest(&[entry_json("s57-a", "")])
            .replace("schema_version\":1", "schema_version\":2");
        let err = parse_manifest(&raw).expect_err("v2 must be refused");
        assert!(err.contains("schema_version 2"), "{err}");
    }

    #[test]
    fn an_unknown_kind_is_refused_but_reserved_kinds_are_accepted() {
        let reserved = manifest(&[entry_json("r1", r#","kind":"raster-tiles""#)]);
        let draft = parse_manifest(&reserved).expect("reserved kinds are part of the vocabulary");
        assert_eq!(draft.entries[0].kind, "raster-tiles");
        assert!(installability("raster-tiles").is_err());
        assert!(installability("s57-pmtiles").is_ok());

        let unknown = manifest(&[entry_json("u1", r#","kind":"sonar""#)]);
        let err = parse_manifest(&unknown).expect_err("unknown kind must be refused");
        assert!(err.contains("not a recognised chart kind"), "{err}");
    }

    #[test]
    fn specialty_overlay_kinds_are_installable_and_never_a_chart() {
        // `boem-blocks` and `usace-survey` are part of the vocabulary, in `INSTALLABLE_KINDS`, and
        // marked as overlay kinds: the ordinary catalog / file flow installs them, an installed
        // archive draws above the chart through the overlay adapter seam, and neither can become
        // the active chart archive.
        for kind in ["boem-blocks", "usace-survey"] {
            assert!(KNOWN_KINDS.contains(&kind), "{kind} must be a known kind");
            assert!(OVERLAY_KINDS.contains(&kind), "{kind} is an overlay kind");
            assert!(installability(kind).is_ok(), "{kind} installs through the ordinary flow");
            assert!(is_overlay_kind(kind), "{kind} is never the active chart");
            let raw = manifest(&[entry_json("o1", &format!(r#","kind":"{kind}""#))]);
            let draft = parse_manifest(&raw).expect("overlay kinds parse into the catalog");
            assert_eq!(draft.entries[0].kind, kind);
        }
        assert!(!is_overlay_kind("s57-pmtiles"), "the chart archive is not an overlay");
        assert_eq!(INSTALLABLE_KINDS, ["s57-pmtiles", "boem-blocks", "usace-survey"]);
        assert_eq!(KNOWN_KINDS.len(), 6, "the vocabulary stays at six kinds");
        // The display tiers stay reserved: the refusal names the kind and what IS installable.
        let err = installability("radar").expect_err("reserved display tiers are refused");
        assert!(err.contains("radar") && err.contains("reserved"), "{err}");
        assert!(err.contains("boem-blocks"), "the refusal names the installable kinds: {err}");
    }

    #[test]
    fn the_chart_role_is_derived_from_the_kind_alone() {
        // One derivation: the overlay kinds are `"overlay"` and every other kind is
        // `"navigation"` — an unknown string is never mistaken for an overlay.
        assert_eq!(CHART_ROLES, ["navigation", "overlay"]);
        for kind in OVERLAY_KINDS {
            assert_eq!(chart_role_for(kind), "overlay", "{kind} is drawn above the chart");
        }
        for kind in KNOWN_KINDS.iter().filter(|kind| !OVERLAY_KINDS.contains(kind)) {
            assert_eq!(chart_role_for(kind), "navigation", "{kind} is a navigation chart");
        }
        assert_eq!(chart_role_for("s57-pmtiles"), "navigation");
        assert_eq!(chart_role_for("not-a-kind"), "navigation", "an unknown kind is never an overlay");
    }

    #[test]
    fn duplicate_entry_ids_and_empty_entries_are_refused() {
        let dup = manifest(&[entry_json("same", ""), entry_json("same", "")]);
        let err = parse_manifest(&dup).expect_err("duplicate ids must be refused");
        assert!(err.contains("duplicate entry_id"), "{err}");

        let empty = manifest(&[]);
        let err = parse_manifest(&empty).expect_err("empty catalog must be refused");
        assert!(err.contains("no entries"), "{err}");
    }

    #[test]
    fn impossible_bounds_and_zoom_ranges_are_refused() {
        let inverted = manifest(&[entry_json("a", "")])
            .replace("\"min_longitude\":-119.1", "\"min_longitude\":-118.0");
        let err = parse_manifest(&inverted).expect_err("inverted bounds must be refused");
        assert!(err.contains("empty or inverted"), "{err}");

        let zoom = manifest(&[entry_json("a", "")]).replace("\"max_zoom\":15", "\"max_zoom\":99");
        let err = parse_manifest(&zoom).expect_err("zoom above 22 must be refused");
        assert!(err.contains("zoom range"), "{err}");
    }

    #[test]
    fn a_local_source_ref_must_be_a_safe_relative_path() {
        let traversal = manifest(&[entry_json("a", "")
            .replace("payloads/a.pmtiles", "../secret.pmtiles")]);
        assert!(parse_manifest(&traversal).is_err());

        let absolute = manifest(&[entry_json("a", "")
            .replace("payloads/a.pmtiles", "C:/secret.pmtiles")]);
        assert!(parse_manifest(&absolute).is_err());

        let windows_sep = manifest(&[entry_json("a", "")
            .replace("payloads/a.pmtiles", "payloads\\\\a.pmtiles")]);
        assert!(parse_manifest(&windows_sep).is_err());
    }

    #[test]
    fn a_url_source_is_accepted_by_the_schema_but_refused_by_source_support() {
        let raw = manifest(&[entry_json("a", r#","source_kind":"url""#)
            .replace("payloads/a.pmtiles", "https://example.test/a.pmtiles")]);
        let draft = parse_manifest(&raw).expect("url is part of the reserved schema");
        assert_eq!(draft.entries[0].source_kind, "url");
        assert_eq!(draft.entries[0].payload_form, "pmtiles");
        let err = crate::chart_source::source_support("url", "pmtiles")
            .expect_err("url is reserved in v1");
        assert!(err.contains("not enabled in this build"), "{err}");

        let insecure = manifest(&[entry_json("a", r#","source_kind":"url""#)
            .replace("payloads/a.pmtiles", "http://example.test/a.pmtiles")]);
        assert!(
            parse_manifest(&insecure).is_err(),
            "only https is accepted for url"
        );
    }

    #[test]
    fn malformed_json_names_the_fault_instead_of_panicking() {
        let err = parse_manifest("{ not json").expect_err("malformed JSON");
        assert!(err.contains("not valid JSON"), "{err}");
    }
}





