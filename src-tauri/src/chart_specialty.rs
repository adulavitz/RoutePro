// src-tauri/src/chart_specialty.rs
// Staged specialty overlay ingest (BOEM lease blocks, USACE survey): sniff a baked PMTiles file,
// stage it under the charts staging tree, verify the staged copy, commit it as an INACTIVE overlay
// inventory row and write its receipt.  No SQLite migration — the kind column and the direct-install
// convention (`catalog_entry_id = ''`) already exist; no conversion runs in this slice.
//
// The four stages, in order (each one aborts the whole ingest before any store write):
//
//   1. **Sniff & hash.**  Container by magic bytes (PMTiles, GeoJSON, GeoPackage, Shapefile), then
//      `ChartArchive::open` for header/metadata/tile validation, then the overlay-kind
//      classification — the archive's own `vector_layers` ids and an explicit `overlay_kind` /
//      `kind` metadata declaration, reconciled with the operator's explicit kind (which can only
//      agree or refuse).  `source_sha256` is the operator file's identity.
//   2. **Isolated staging.**  `.staging/convert-specialty-<archive_id>/overlay.pmtiles` through
//      `chart_acquire::stage_copy`; the copy is re-hashed and must match `source_sha256`.  The
//      `convert-` folder prefix is what the existing pipeline flush claims (no flush change).
//   3. **Verification gate.**  `ChartArchive::open` on the staged copy (header, finite bounds,
//      zoom range, non-empty `vector_layers`, centre-tile read), the adapter `sourceLayer` must be
//      one of them (the overlay style draws that layer), and `output_sha256` is the staged copy's
//      hash — the bytes that will be served.
//   4. **Atomic commit.**  `ChartStore::commit_specialty`: one transaction for the row + the rename,
//      `is_active = 0` always, and any previous archive of the same overlay kind superseded (its
//      file retired to `.obsolete`).  The receipt lands at `charts/specialty/<archive_id>.json`.
//
// SHA-256 proves identity and integrity, never semantic quality: the header, bounds, zoom range,
// vector layers and a real tile read are the structural checks and are never replaced by a hash.
//
// Pure classification runs under `cargo test --lib` without a file; the orchestration reuses
// `chart_acquire`, `ChartArchive::open` and the store — one reader, one staging path, one commit.

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::chart::{self, ChartArchive, ChartBounds};
use crate::chart_acquire;
use crate::chart_manifest::{is_overlay_kind, KNOWN_KINDS, OVERLAY_KINDS};
use crate::chart_store::{ChartStore, StagedSpecialty, STAGING_DIR};
use crate::file_ops;
use crate::settings::get_current_epoch_secs;

/// The staging folder prefix: `convert-` is the prefix `chart_pipeline::flush` claims, and the
/// start-up staging sweep removes anything older than an hour either way.
pub const SPECIALTY_STAGING_PREFIX: &str = "convert-specialty-";

/// The receipt folder inside the charts root (`charts/specialty/<archive_id>.json`).
pub const SPECIALTY_RECEIPTS_DIR: &str = "specialty";

/// The receipt schema this build writes and reads.
pub const RECEIPT_SCHEMA_VERSION: i64 = 1;

/// The source-layer each overlay kind's tiles carry — mirrors `CHART_OVERLAY_ADAPTERS.sourceLayer`
/// in `src/chartOverlays.ts` (the `check:catalog` gate asserts the two lists agree).
pub const OVERLAY_SOURCE_LAYERS: [(&str, &str); 2] = [
    ("boem-blocks", "boem_blocks"),
    ("usace-survey", "usace_survey"),
];

/// The refusal codes a sniff / ingest outcome carries.
pub const REFUSAL_UNRECOGNISED: &str = "unrecognised";
pub const REFUSAL_BAKE_REQUIRED: &str = "bake-required";
pub const REFUSAL_KIND_MISMATCH: &str = "kind-mismatch";
pub const REFUSAL_AMBIGUOUS: &str = "ambiguous";

/// What evidenced the overlay kind: an explicit metadata declaration or the vector-layer ids.
const DECLARED_BY_METADATA: &str = "metadata-kind";
const DECLARED_BY_LAYER: &str = "vector-layer";

/// The source-layer an overlay kind draws, when the policy names it.
pub fn overlay_source_layer(kind: &str) -> Option<&'static str> {
    OVERLAY_SOURCE_LAYERS
        .iter()
        .find(|(name, _)| *name == kind)
        .map(|(_, layer)| *layer)
}

/// A measured refusal: `code` names the reason family, `reason` the sentence a human acts on.
#[derive(Clone, Debug, PartialEq)]
pub struct SpecialtyRefusal {
    pub code: &'static str,
    pub reason: String,
}

impl SpecialtyRefusal {
    fn unrecognised(reason: impl Into<String>) -> Self {
        Self { code: REFUSAL_UNRECOGNISED, reason: reason.into() }
    }

    fn bake_required(reason: impl Into<String>) -> Self {
        Self { code: REFUSAL_BAKE_REQUIRED, reason: reason.into() }
    }

    fn kind_mismatch(reason: impl Into<String>) -> Self {
        Self { code: REFUSAL_KIND_MISMATCH, reason: reason.into() }
    }

    fn ambiguous(reason: impl Into<String>) -> Self {
        Self { code: REFUSAL_AMBIGUOUS, reason: reason.into() }
    }
}

/// The overlay kind one file's metadata and vector layers evidence, with what evidenced it.
#[derive(Clone, Debug, PartialEq)]
pub struct OverlayClassification {
    pub kind: String,
    pub evidence: &'static str,
}

/// The classified kind of one baked overlay archive — pure, so the whole matrix runs without a
/// file.  Detection reads the archive's own evidence (`vector_layers` ids matching an adapter
/// source-layer, and an explicit `overlay_kind` / `kind` metadata declaration); the operator's
/// explicit choice never adds a kind the file cannot show — it agrees or refuses the contradiction.
pub fn classify_overlay_kind(
    explicit: Option<&str>,
    metadata_overlay_kind: Option<&str>,
    metadata_kind: Option<&str>,
    vector_layers: &[String],
) -> Result<OverlayClassification, SpecialtyRefusal> {
    let wanted = explicit.map(str::trim).filter(|value| !value.is_empty());
    if let Some(kind) = wanted {
        if !is_overlay_kind(kind) {
            return Err(SpecialtyRefusal::kind_mismatch(format!(
                "kind \"{kind}\" is not a specialty overlay kind — expected {}",
                OVERLAY_KINDS.join(" or ")
            )));
        }
    }
    // The declared kind: `overlay_kind` is this feature's own contract (strict); `kind` counts
    // only when it names a vocabulary value — an unknown `kind` string is ignored, and a known
    // non-overlay kind is refused by name.
    let declared = metadata_overlay_kind
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(|value| {
            if is_overlay_kind(value) {
                Ok(Some(value))
            } else {
                Err(SpecialtyRefusal::unrecognised(format!(
                    "the archive metadata declares overlay_kind \"{value}\" — expected {}",
                    OVERLAY_KINDS.join(" or ")
                )))
            }
        })
        .transpose()?
        .flatten();
    let declared = match declared {
        Some(value) => Some(value),
        None => match metadata_kind.map(str::trim).filter(|value| !value.is_empty()) {
            Some(value) if is_overlay_kind(value) => Some(value),
            Some(value) if KNOWN_KINDS.contains(&value) => {
                return Err(SpecialtyRefusal::unrecognised(format!(
                    "the archive metadata declares kind \"{value}\" — that is not a specialty overlay kind"
                )))
            }
            _ => None,
        },
    };
    let layer_kinds: Vec<&str> = OVERLAY_SOURCE_LAYERS
        .iter()
        .filter(|(_, layer)| vector_layers.iter().any(|name| name == layer))
        .map(|(kind, _)| *kind)
        .collect();
    let layer_kind = match layer_kinds.len() {
        0 => None,
        1 => Some(layer_kinds[0]),
        _ => {
            return Err(SpecialtyRefusal::ambiguous(
                "the archive carries both boem_blocks and usace_survey vector layers — it is not a single overlay kind".to_string(),
            ))
        }
    };
    let carried = || {
        if vector_layers.is_empty() {
            "none".to_string()
        } else {
            vector_layers.join(", ")
        }
    };
    let (kind, evidence) = match (declared, layer_kind) {
        (Some(declared), Some(from_layers)) if declared != from_layers => {
            return Err(SpecialtyRefusal::kind_mismatch(format!(
                "the archive metadata declares {declared} while its vector layers match {from_layers} — the archive contradicts itself"
            )));
        }
        (Some(declared), _) => (declared, DECLARED_BY_METADATA),
        (None, Some(from_layers)) => (from_layers, DECLARED_BY_LAYER),
        (None, None) => {
            return Err(SpecialtyRefusal::unrecognised(format!(
                "the archive carries no boem_blocks / usace_survey vector layer and declares no overlay kind (it carries: {})",
                carried()
            )));
        }
    };
    let Some(layer) = overlay_source_layer(kind) else {
        return Err(SpecialtyRefusal::unrecognised(format!(
            "overlay kind \"{kind}\" has no source layer in this build"
        )));
    };
    if !vector_layers.iter().any(|name| name == layer) {
        return Err(SpecialtyRefusal::unrecognised(format!(
            "the archive declares {kind} but carries no {layer} vector layer (it carries: {}) — the overlay style draws that layer",
            carried()
        )));
    }
    if let Some(wanted_value) = wanted {
        if wanted_value != kind {
            return Err(SpecialtyRefusal::kind_mismatch(format!(
                "the file is a {kind} archive, not {wanted_value} — pick the matching kind or reset the selector to auto"
            )));
        }
    }
    Ok(OverlayClassification { kind: kind.to_string(), evidence })
}

/// What one sniffed file is: everything the operator sees before pressing Import, plus the flag
/// that says whether it may be ingested (`status == "ready"`).
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct SpecialtySniff {
    /// `"ready"` or `"refused"` — never a third state guessed.
    pub status: String,
    /// `""` when ready, else `unrecognised` | `bake-required` | `kind-mismatch` | `ambiguous`.
    pub code: String,
    /// The measured reason when refused; empty when ready.
    pub reason: String,
    /// The bare source file name — never an absolute path (Rule 11 §5).
    pub file_name: String,
    /// `pmtiles` | `geojson` | `geopackage` | `shapefile` | `unknown`.
    pub container: String,
    /// The agreed overlay kind when ready; empty when refused.
    pub kind: String,
    /// What evidenced the kind: `metadata-kind` | `vector-layer`; empty when refused.
    pub kind_source: String,
    pub archive_id: String,
    pub title: String,
    pub tile_type: String,
    pub vector_layers: Vec<String>,
    pub min_zoom: u8,
    pub max_zoom: u8,
    pub bounds: ChartBounds,
    pub bytes: u64,
    pub source_sha256: String,
}

/// What one ingest did: installed, already installed (identical bytes), or refused before any write.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct SpecialtyIngestOutcome {
    /// `"installed"` | `"already-installed"` | `"refused"`.
    pub status: String,
    /// `""` unless refused — the refusal's reason family.
    pub code: String,
    pub reason: String,
    pub kind: String,
    pub archive_id: String,
    pub title: String,
    pub bytes: u64,
    pub source_sha256: String,
    pub output_sha256: String,
    pub detected_by: String,
    /// The superseded archives of the same overlay kind (their files are retired to `.obsolete`).
    pub replaced_archive_ids: Vec<String>,
    pub receipt_written: bool,
    /// Always `false`: a specialty overlay archive is never the active chart.
    pub activated: bool,
}

/// The provenance receipt beside the specialty storage folder: `charts/specialty/<archive_id>.json`.
/// The inventory row stays the truth; the receipt records where the archive came from and the two
/// hashes (the operator's source file and the bytes served).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SpecialtyReceipt {
    pub schema_version: i64,
    pub kind: String,
    pub archive_id: String,
    pub title: String,
    /// The bare source file name — never the absolute path (Rule 11 §5).
    pub source_file_name: String,
    pub source_sha256: String,
    pub output_sha256: String,
    pub output_bytes: u64,
    /// `metadata-kind` or `vector-layer` — what evidenced the kind.
    pub detected_by: String,
    /// `pass-through` — the staged copy is the archive; a future bake names its builder here.
    pub tool: String,
    pub tile_type: String,
    pub min_zoom: u8,
    pub max_zoom: u8,
    pub built_epoch_secs: i64,
}

/// Where one archive's receipt lives inside the charts root.
pub fn receipt_path(charts_root: &Path, archive_id: &str) -> PathBuf {
    charts_root
        .join(SPECIALTY_RECEIPTS_DIR)
        .join(format!("{archive_id}.json"))
}

fn is_sha256_hex(value: &str) -> bool {
    value.len() == 64 && value.chars().all(|character| character.is_ascii_hexdigit())
}

/// Validates a receipt's shape — the same rules the writer guarantees, so a hand-edited file is caught.
pub fn validate_receipt(receipt: &SpecialtyReceipt) -> Result<(), String> {
    if receipt.schema_version != RECEIPT_SCHEMA_VERSION {
        return Err(format!(
            "unsupported specialty receipt schema_version {} — this build reads version {RECEIPT_SCHEMA_VERSION}",
            receipt.schema_version
        ));
    }
    if !is_overlay_kind(&receipt.kind) {
        return Err(format!(
            "the specialty receipt names kind \"{}\" — not a specialty overlay kind",
            receipt.kind
        ));
    }
    if receipt.archive_id.trim().is_empty() {
        return Err("the specialty receipt names no archive_id".to_string());
    }
    if !is_sha256_hex(&receipt.source_sha256) {
        return Err("the specialty receipt source_sha256 must be 64 hexadecimal characters".to_string());
    }
    if !is_sha256_hex(&receipt.output_sha256) {
        return Err("the specialty receipt output_sha256 must be 64 hexadecimal characters".to_string());
    }
    if receipt.output_bytes == 0 {
        return Err("the specialty receipt states a zero archive size".to_string());
    }
    if receipt.built_epoch_secs < 0 {
        return Err("the specialty receipt built_epoch_secs must not be negative".to_string());
    }
    Ok(())
}

/// Writes one receipt through a `.part` sibling and a rename, so a reader never sees half a file.
fn write_receipt(charts_root: &Path, receipt: &SpecialtyReceipt) -> Result<PathBuf, String> {
    validate_receipt(receipt)?;
    let path = receipt_path(charts_root, &receipt.archive_id);
    let dir = charts_root.join(SPECIALTY_RECEIPTS_DIR);
    fs::create_dir_all(&dir).map_err(|err| {
        format!(
            "the specialty receipt folder {} could not be created ({err})",
            dir.display()
        )
    })?;
    let body = serde_json::to_string_pretty(receipt)
        .map_err(|err| format!("the specialty receipt could not be serialised ({err})"))?;
    let staged = dir.join(format!("{}.json.part", receipt.archive_id));
    if let Err(err) = fs::write(&staged, body.as_bytes()) {
        return Err(format!("the specialty receipt could not be written ({err})"));
    }
    if let Err(err) = fs::rename(&staged, &path) {
        let _ = fs::remove_file(&staged);
        return Err(format!(
            "the specialty receipt could not be published to {} ({err})",
            path.display()
        ));
    }
    Ok(path)
}

/// The container a file looks like from its first bytes alone.  Recognising the un-baked kinds by
/// name is what lets the refusal say "convert this source" instead of "unrecognised".
fn sniff_container(path: &Path) -> Result<&'static str, String> {
    let mut file = fs::File::open(path)
        .map_err(|err| format!("the file could not be opened ({err})"))?;
    let mut head = [0_u8; 512];
    let read = file
        .read(&mut head)
        .map_err(|err| format!("the file could not be read ({err})"))?;
    let bytes = &head[..read];
    if bytes.starts_with(b"PMTiles") {
        return Ok("pmtiles");
    }
    if bytes.starts_with(b"SQLite format 3\0") {
        return Ok("geopackage");
    }
    if bytes.starts_with(&[0x00, 0x00, 0x27, 0x0a]) {
        return Ok("shapefile");
    }
    let text = String::from_utf8_lossy(bytes);
    if text.trim_start().starts_with('{') && text.contains("\"FeatureCollection\"") {
        return Ok("geojson");
    }
    Ok("unknown")
}

/// One string field of the archive metadata JSON, when it is a non-empty string.  Shared with the
/// store, whose picked-file path classifies an archive before it may become the active chart.
pub(crate) fn metadata_text(metadata_json: &str, key: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(metadata_json).ok()?;
    let text = value.get(key)?.as_str()?.trim();
    if text.is_empty() {
        None
    } else {
        Some(text.to_string())
    }
}

fn refused_sniff(file_name: String, container: &str, refusal: SpecialtyRefusal) -> SpecialtySniff {
    SpecialtySniff {
        status: "refused".to_string(),
        code: refusal.code.to_string(),
        reason: refusal.reason,
        file_name,
        container: container.to_string(),
        kind: String::new(),
        kind_source: String::new(),
        archive_id: String::new(),
        title: String::new(),
        tile_type: String::new(),
        vector_layers: Vec::new(),
        min_zoom: 0,
        max_zoom: 0,
        bounds: ChartBounds {
            min_longitude: 0.0,
            min_latitude: 0.0,
            max_longitude: 0.0,
            max_latitude: 0.0,
        },
        bytes: 0,
        source_sha256: String::new(),
    }
}

fn refused_outcome(sniff: &SpecialtySniff) -> SpecialtyIngestOutcome {
    SpecialtyIngestOutcome {
        status: "refused".to_string(),
        code: sniff.code.clone(),
        reason: sniff.reason.clone(),
        kind: sniff.kind.clone(),
        archive_id: sniff.archive_id.clone(),
        title: String::new(),
        bytes: sniff.bytes,
        source_sha256: sniff.source_sha256.clone(),
        output_sha256: String::new(),
        detected_by: sniff.kind_source.clone(),
        replaced_archive_ids: Vec::new(),
        receipt_written: false,
        activated: false,
    }
}

/// Reads a dropped or picked file and says whether it is an installable specialty overlay archive.
/// Read-only: nothing is written and no job is started — a refusal is a measured outcome, never a
/// store write.  `requested_kind` is the operator's explicit choice (it can only agree or refuse).
pub fn sniff_specialty(
    path: &str,
    requested_kind: Option<&str>,
) -> Result<SpecialtySniff, String> {
    let source = file_ops::absolute_path(path)?;
    let metadata = fs::metadata(&source)
        .map_err(|err| format!("the chosen file could not be inspected ({err})"))?;
    if !metadata.is_file() {
        return Err("the chosen path is not a file — pick a .pmtiles overlay archive".to_string());
    }
    let file_name = source
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let container = sniff_container(&source)?;
    if container != "pmtiles" {
        let refusal = match container {
            "geojson" | "geopackage" | "shapefile" => SpecialtyRefusal::bake_required(format!(
                "this is a {container} source, not a baked PMTiles archive — convert it to PMTiles with a boem_blocks or usace_survey vector layer first; this build ingests already-baked .pmtiles overlays only"
            )),
            _ => SpecialtyRefusal::unrecognised(
                "unrecognised file type — this is not a PMTiles archive".to_string(),
            ),
        };
        log::warn!(
            "chart: specialty sniff refused {file_name} ({}) — {}",
            refusal.code,
            refusal.reason
        );
        return Ok(refused_sniff(file_name, container, refusal));
    }
    let bytes = metadata.len();
    if bytes == 0 {
        let refusal = SpecialtyRefusal::unrecognised("the file is empty (0 bytes)".to_string());
        log::warn!("chart: specialty sniff refused {file_name} ({}) — {}", refusal.code, refusal.reason);
        return Ok(refused_sniff(file_name, container, refusal));
    }
    let archive = match ChartArchive::open(&source) {
        Ok(archive) => archive,
        Err(reason) => {
            let refusal = SpecialtyRefusal::unrecognised(format!("unrecognised file type — {reason}"));
            log::warn!(
                "chart: specialty sniff refused {file_name} ({}) — {}",
                refusal.code,
                refusal.reason
            );
            return Ok(refused_sniff(file_name, container, refusal));
        }
    };
    let info = archive.info();
    let metadata_json = chart::read_metadata(&source).unwrap_or_default();
    let metadata_overlay_kind = metadata_text(&metadata_json, "overlay_kind");
    let metadata_kind = metadata_text(&metadata_json, "kind");
    match classify_overlay_kind(
        requested_kind,
        metadata_overlay_kind.as_deref(),
        metadata_kind.as_deref(),
        &info.vector_layers,
    ) {
        Ok(classification) => {
            let source_sha256 = chart_acquire::sha256_file(&source)?;
            Ok(SpecialtySniff {
                status: "ready".to_string(),
                code: String::new(),
                reason: String::new(),
                file_name,
                container: container.to_string(),
                kind: classification.kind,
                kind_source: classification.evidence.to_string(),
                archive_id: info.archive_id.clone(),
                title: info.title.clone(),
                tile_type: info.tile_type.clone(),
                vector_layers: info.vector_layers.clone(),
                min_zoom: info.min_zoom,
                max_zoom: info.max_zoom,
                bounds: info.bounds.clone(),
                bytes,
                source_sha256,
            })
        }
        Err(refusal) => {
            log::warn!(
                "chart: specialty sniff refused {file_name} ({}) — {}",
                refusal.code,
                refusal.reason
            );
            Ok(refused_sniff(file_name, container, refusal))
        }
    }
}

/// Digest one ingest: stage the operator's baked file under `.staging/convert-specialty-<id>/`,
/// verify the staged copy, commit it as an INACTIVE overlay row (`ChartStore::commit_specialty`)
/// and write its receipt.  Any refusal returns an outcome with `status` and **zero** store writes;
/// `Err` is reserved for a real failure (an unreadable file, a staging error, a store error).
pub fn ingest_specialty(
    store: &ChartStore,
    path: &str,
    requested_kind: Option<&str>,
) -> Result<SpecialtyIngestOutcome, String> {
    let sniff = sniff_specialty(path, requested_kind)?;
    if sniff.status != "ready" {
        return Ok(refused_outcome(&sniff));
    }
    let source = file_ops::absolute_path(path)?;
    let archive_id = sniff.archive_id.clone();
    let staging_dir = store
        .root()
        .join(STAGING_DIR)
        .join(format!("{SPECIALTY_STAGING_PREFIX}{archive_id}"));
    if staging_dir.exists() {
        // A leftover from a crashed run; the sweep would take it after an hour — remove it now.
        log::warn!(
            "chart: removing the leftover specialty staging folder {}",
            staging_dir.display()
        );
        crate::chart_store::discard_staging_dir(&staging_dir);
    }
    if let Err(err) = fs::create_dir_all(&staging_dir) {
        return Err(format!(
            "the specialty staging folder could not be created ({err})"
        ));
    }
    let staged = staging_dir.join("overlay.pmtiles");
    // Stage 2: the copy, then proof the copy is the file the sniffer hashed.
    if let Err(err) = chart_acquire::stage_copy(&source, &staged) {
        crate::chart_store::discard_staging_dir(&staging_dir);
        return Err(err);
    }
    let staged_sha = match chart_acquire::sha256_file(&staged) {
        Ok(sha) => sha,
        Err(err) => {
            crate::chart_store::discard_staging_dir(&staging_dir);
            return Err(err);
        }
    };
    if !staged_sha.eq_ignore_ascii_case(&sniff.source_sha256) {
        crate::chart_store::discard_staging_dir(&staging_dir);
        return Err(format!(
            "the staged copy does not match the source file (expected {}, measured {staged_sha}) — nothing was installed",
            sniff.source_sha256
        ));
    }
    // Stage 3: the verification gate runs on the copy that will be committed.
    let verified = match ChartArchive::open(&staged) {
        Ok(archive) => archive,
        Err(reason) => {
            crate::chart_store::discard_staging_dir(&staging_dir);
            return Err(format!(
                "the staged copy did not verify ({reason}) — nothing was installed"
            ));
        }
    };
    let info = verified.info().clone();
    if info.archive_id != archive_id {
        crate::chart_store::discard_staging_dir(&staging_dir);
        return Err("the staged copy is not the archive the sniffer read — nothing was installed".to_string());
    }
    let layer = overlay_source_layer(&sniff.kind).unwrap_or_default();
    if !info.vector_layers.iter().any(|name| name == layer) {
        crate::chart_store::discard_staging_dir(&staging_dir);
        let mut refused = refused_outcome(&sniff);
        refused.code = REFUSAL_UNRECOGNISED.to_string();
        refused.reason = format!(
            "the staged copy carries no {layer} vector layer — nothing was installed"
        );
        return Ok(refused);
    }
    let output_sha256 = staged_sha;
    let file_name = format!("chart-{archive_id}.pmtiles");
    let final_path = store.root().join(&file_name);
    // Stage 4: the atomic commit.  The store refuses a non-overlay kind and never touches is_active.
    let committed = match store.commit_specialty(StagedSpecialty {
        staged,
        final_path,
        file_name,
        kind: sniff.kind.clone(),
        info,
        payload_sha256: output_sha256.clone(),
    }) {
        Ok(committed) => committed,
        Err(err) => {
            crate::chart_store::discard_staging_dir(&staging_dir);
            return Err(err);
        }
    };
    // The receipt is provenance: written after the commit, and its failure is recorded without
    // rolling the install back (the inventory row is the truth).
    let receipt = SpecialtyReceipt {
        schema_version: RECEIPT_SCHEMA_VERSION,
        kind: sniff.kind.clone(),
        archive_id: archive_id.clone(),
        title: committed.info.title.clone(),
        source_file_name: sniff.file_name.clone(),
        source_sha256: sniff.source_sha256.clone(),
        output_sha256: output_sha256.clone(),
        output_bytes: committed.info.bytes.max(1),
        detected_by: sniff.kind_source.clone(),
        tool: "pass-through".to_string(),
        tile_type: sniff.tile_type.clone(),
        min_zoom: sniff.min_zoom,
        max_zoom: sniff.max_zoom,
        built_epoch_secs: get_current_epoch_secs(),
    };
    let receipt_written = if committed.already_installed {
        receipt_path(store.root(), &archive_id).is_file()
    } else {
        match write_receipt(store.root(), &receipt) {
            Ok(path) => {
                log::info!("chart: specialty receipt written to {}", path.display());
                true
            }
            Err(err) => {
                log::warn!(
                    "chart: specialty overlay {archive_id} is installed but its receipt was not written ({err})"
                );
                false
            }
        }
    };
    let status = if committed.already_installed {
        "already-installed"
    } else {
        "installed"
    };
    let reason = if committed.already_installed {
        format!(
            "archive {archive_id} is already installed as {} — nothing was written",
            sniff.kind
        )
    } else {
        String::new()
    };
    log::info!("chart: specialty ingest {status} {} archive {archive_id}", sniff.kind);
    Ok(SpecialtyIngestOutcome {
        status: status.to_string(),
        code: String::new(),
        reason,
        kind: sniff.kind.clone(),
        archive_id,
        title: committed.info.title.clone(),
        bytes: committed.info.bytes,
        source_sha256: sniff.source_sha256,
        output_sha256,
        detected_by: sniff.kind_source,
        replaced_archive_ids: committed.replaced_archive_ids,
        receipt_written,
        activated: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::time::{SystemTime, UNIX_EPOCH};

    use pmtiles::TileType;

    use crate::chart::tests::{write_fixture, CENTRE_TILE, METADATA, WRAPPED_TILE};
    use crate::chart_store::ChartStore;
    use crate::db::Db;

    struct Scratch(PathBuf);

    impl Scratch {
        fn new(label: &str) -> Self {
            let unique = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|elapsed| elapsed.as_nanos())
                .unwrap_or(0);
            let path = std::env::temp_dir().join(format!("tmt-specialty-{label}-{unique}"));
            fs::create_dir_all(&path).expect("scratch directory");
            Self(path)
        }

        fn join(&self, name: &str) -> PathBuf {
            self.0.join(name)
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn open_store(scratch: &Scratch) -> ChartStore {
        let db = Arc::new(Db::open(&scratch.0).expect("db"));
        ChartStore::open(scratch.join("charts"), db)
    }

    fn layers(names: &[&str]) -> Vec<String> {
        names.iter().map(|name| name.to_string()).collect()
    }

    /// One baked overlay archive: an MVT PMTiles file whose metadata names the adapter source layer.
    fn overlay_file(scratch: &Scratch, name: &str, kind: &str, tile: &[u8]) -> PathBuf {
        let layer = overlay_source_layer(kind).expect("source layer");
        let metadata = format!(
            r#"{{"name":"{kind} Gulf","vector_layers":[{{"id":"{layer}","minzoom":0,"maxzoom":2}}]}}"#
        );
        let path = scratch.join(name);
        write_fixture(&path, TileType::Mvt, &metadata, &[(1, 1, 1, tile)], None);
        path
    }

    /// An ordinary S-57 chart fixture, so the "never the active chart" invariants have a real
    /// active archive to leave untouched.
    fn chart_file(scratch: &Scratch) -> PathBuf {
        let path = scratch.join("chart.pmtiles");
        write_fixture(&path, TileType::Mvt, METADATA, &[(1, 1, 1, CENTRE_TILE)], None);
        path
    }

    fn path_text(path: &Path) -> String {
        path.to_string_lossy().into_owned()
    }

    #[test]
    fn classification_reads_the_vector_layers_and_honours_the_explicit_choice() {
        let boem = classify_overlay_kind(None, None, None, &layers(&["boem_blocks", "extra"]))
            .expect("vector layer evidence");
        assert_eq!(boem.kind, "boem-blocks");
        assert_eq!(boem.evidence, "vector-layer");

        assert_eq!(
            classify_overlay_kind(Some("usace-survey"), None, None, &layers(&["usace_survey"]))
                .expect("explicit agrees")
                .kind,
            "usace-survey"
        );
        let declared = classify_overlay_kind(None, Some("usace-survey"), None, &layers(&["usace_survey"]))
            .expect("metadata overlay_kind evidence");
        assert_eq!(declared.kind, "usace-survey");
        assert_eq!(declared.evidence, "metadata-kind");
        assert_eq!(
            classify_overlay_kind(None, None, Some("boem-blocks"), &layers(&["boem_blocks"]))
                .expect("metadata kind evidence")
                .kind,
            "boem-blocks"
        );

        let mismatch = classify_overlay_kind(Some("usace-survey"), None, None, &layers(&["boem_blocks"]))
            .expect_err("an explicit kind never overrides the file");
        assert_eq!(mismatch.code, REFUSAL_KIND_MISMATCH);
        assert!(mismatch.reason.contains("boem-blocks") && mismatch.reason.contains("usace-survey"), "{}", mismatch.reason);

        let both = classify_overlay_kind(None, None, None, &layers(&["boem_blocks", "usace_survey"]))
            .expect_err("both layers is ambiguous");
        assert_eq!(both.code, REFUSAL_AMBIGUOUS);

        let unknown = classify_overlay_kind(None, None, None, &layers(&["land", "depare"]))
            .expect_err("no overlay evidence");
        assert_eq!(unknown.code, REFUSAL_UNRECOGNISED);
        assert!(unknown.reason.contains("land, depare"), "{}", unknown.reason);

        let chart_kind = classify_overlay_kind(None, None, Some("s57-pmtiles"), &layers(&["boem_blocks"]))
            .expect_err("a known non-overlay kind is refused by name");
        assert_eq!(chart_kind.code, REFUSAL_UNRECOGNISED);
        assert!(chart_kind.reason.contains("s57-pmtiles"), "{}", chart_kind.reason);

        let bad_overlay = classify_overlay_kind(None, Some("lease-blocks"), None, &layers(&["boem_blocks"]))
            .expect_err("an unknown overlay_kind contract value is refused");
        assert_eq!(bad_overlay.code, REFUSAL_UNRECOGNISED);

        let self_contradiction = classify_overlay_kind(None, Some("boem-blocks"), None, &layers(&["usace_survey"]))
            .expect_err("metadata kind vs vector layer contradiction");
        assert_eq!(self_contradiction.code, REFUSAL_KIND_MISMATCH);

        let declared_without_layer = classify_overlay_kind(None, Some("boem-blocks"), None, &layers(&["land"]))
            .expect_err("a kind without its source layer cannot be drawn");
        assert_eq!(declared_without_layer.code, REFUSAL_UNRECOGNISED);
        assert!(declared_without_layer.reason.contains("boem_blocks"), "{}", declared_without_layer.reason);

        let not_a_kind = classify_overlay_kind(Some("raster-tiles"), None, None, &layers(&["boem_blocks"]))
            .expect_err("an explicit non-overlay kind is refused");
        assert_eq!(not_a_kind.code, REFUSAL_KIND_MISMATCH);
    }

    #[test]
    fn the_sniffer_classifies_baked_overlay_archives_and_hashes_them() {
        let scratch = Scratch::new("sniff");
        let boem = overlay_file(&scratch, "blocks.pmtiles", "boem-blocks", CENTRE_TILE);
        let sniff = sniff_specialty(&path_text(&boem), None).expect("sniff");
        assert_eq!(sniff.status, "ready");
        assert_eq!(sniff.code, "");
        assert_eq!(sniff.container, "pmtiles");
        assert_eq!(sniff.kind, "boem-blocks");
        assert_eq!(sniff.kind_source, "vector-layer");
        assert_eq!(sniff.tile_type, "mvt");
        assert_eq!(sniff.vector_layers, layers(&["boem_blocks"]));
        assert_eq!(sniff.file_name, "blocks.pmtiles");
        assert!(!sniff.archive_id.is_empty());
        assert_eq!(
            sniff.source_sha256,
            chart_acquire::sha256_file(&boem).expect("sha")
        );
        assert_eq!(sniff.bytes, fs::metadata(&boem).expect("meta").len());

        let usace = overlay_file(&scratch, "surveys.pmtiles", "usace-survey", WRAPPED_TILE);
        assert_eq!(
            sniff_specialty(&path_text(&usace), None).expect("sniff").kind,
            "usace-survey"
        );
        assert_eq!(
            sniff_specialty(&path_text(&usace), Some("usace-survey")).expect("explicit agrees").status,
            "ready"
        );
        let mismatch = sniff_specialty(&path_text(&usace), Some("boem-blocks")).expect("sniff");
        assert_eq!(mismatch.status, "refused");
        assert_eq!(mismatch.code, REFUSAL_KIND_MISMATCH);
    }

    #[test]
    fn the_sniffer_refuses_unbaked_and_unrelated_sources_without_writing() {
        let scratch = Scratch::new("refuse");
        let store = open_store(&scratch);

        let geojson = scratch.join("blocks.geojson");
        fs::write(&geojson, r#"{"type":"FeatureCollection","features":[]}"#).expect("geojson");
        let sniff = sniff_specialty(&path_text(&geojson), None).expect("sniff");
        assert_eq!(sniff.status, "refused");
        assert_eq!(sniff.code, REFUSAL_BAKE_REQUIRED);
        assert_eq!(sniff.container, "geojson");
        assert_eq!(
            ingest_specialty(&store, &path_text(&geojson), None).expect("ingest").status,
            "refused"
        );

        let gpkg = scratch.join("blocks.gpkg");
        fs::write(&gpkg, b"SQLite format 3\0rest of the database").expect("gpkg");
        assert_eq!(
            sniff_specialty(&path_text(&gpkg), None).expect("sniff").container,
            "geopackage"
        );
        assert_eq!(
            sniff_specialty(&path_text(&gpkg), None).expect("sniff").code,
            REFUSAL_BAKE_REQUIRED
        );

        let shp = scratch.join("blocks.shp");
        fs::write(&shp, [0x00_u8, 0x00, 0x27, 0x0a, 0, 0, 0, 0]).expect("shp");
        assert_eq!(
            sniff_specialty(&path_text(&shp), None).expect("sniff").code,
            REFUSAL_BAKE_REQUIRED
        );

        let junk = scratch.join("notes.txt");
        fs::write(&junk, b"just some text, not an archive").expect("junk");
        let sniff = sniff_specialty(&path_text(&junk), None).expect("sniff");
        assert_eq!(sniff.code, REFUSAL_UNRECOGNISED);
        assert_eq!(sniff.container, "unknown");

        // A valid PMTiles that is not an overlay: a chart archive has depare/soundg layers only.
        let chart = chart_file(&scratch);
        let sniff = sniff_specialty(&path_text(&chart), None).expect("sniff");
        assert_eq!(sniff.status, "refused");
        assert_eq!(sniff.code, REFUSAL_UNRECOGNISED);
        assert_eq!(sniff.container, "pmtiles");
        let outcome = ingest_specialty(&store, &path_text(&chart), None).expect("ingest");
        assert_eq!(outcome.status, "refused");
        assert!(!outcome.receipt_written);

        // Every refusal above wrote nothing.
        assert!(store.status().coverage.is_empty());
        assert!(store.root().join(".staging").read_dir().map(|mut d| d.next().is_none()).unwrap_or(true));
        assert!(!store.root().join(SPECIALTY_RECEIPTS_DIR).exists());
    }

    #[test]
    fn ingesting_a_baked_overlay_archive_installs_it_inactive_with_a_receipt() {
        let scratch = Scratch::new("happy");
        let store = open_store(&scratch);
        let chart = store.activate_external(&chart_file(&scratch)).expect("active chart");
        let source = overlay_file(&scratch, "blocks.pmtiles", "boem-blocks", WRAPPED_TILE);

        let outcome = ingest_specialty(&store, &path_text(&source), None).expect("ingest");
        assert_eq!(outcome.status, "installed");
        assert_eq!(outcome.kind, "boem-blocks");
        assert_eq!(outcome.detected_by, "vector-layer");
        assert!(outcome.receipt_written);
        assert!(!outcome.activated, "a specialty overlay archive is never the active chart");
        assert!(outcome.replaced_archive_ids.is_empty());
        assert_eq!(outcome.output_sha256, outcome.source_sha256, "pass-through: the staged copy is the archive");

        // The active chart is untouched and the overlay is an inactive inventory row.
        let status = store.status();
        assert_eq!(status.active.as_ref().expect("active chart").archive_id, chart.archive_id);
        assert_eq!(status.coverage.len(), 2);
        let overlay_row = status
            .coverage
            .iter()
            .find(|row| row.archive_id == outcome.archive_id)
            .expect("overlay coverage row");
        assert_eq!(overlay_row.kind, "boem-blocks");
        assert!(!overlay_row.is_active);
        let row = crate::chart_inventory::read_archive(store.db(), &outcome.archive_id)
            .expect("read row")
            .expect("inventory row");
        assert_eq!(row.catalog_entry_id, "", "a specialty ingest is a direct install");
        assert_eq!(row.payload_sha256, outcome.output_sha256);
        assert_eq!(row.file_name, format!("chart-{}.pmtiles", outcome.archive_id));
        assert!(store.root().join(&row.file_name).is_file());
        assert!(store.activate_installed(&outcome.archive_id).is_err(), "an overlay row cannot become the active chart");

        // The receipt is beside the archive, validated, and records the provenance.
        let receipt_path = receipt_path(store.root(), &outcome.archive_id);
        assert!(receipt_path.is_file());
        let receipt: SpecialtyReceipt =
            serde_json::from_str(&fs::read_to_string(&receipt_path).expect("receipt")).expect("receipt json");
        validate_receipt(&receipt).expect("valid receipt");
        assert_eq!(receipt.kind, "boem-blocks");
        assert_eq!(receipt.archive_id, outcome.archive_id);
        assert_eq!(receipt.source_file_name, "blocks.pmtiles");
        assert_eq!(receipt.source_sha256, outcome.source_sha256);
        assert_eq!(receipt.output_sha256, outcome.output_sha256);
        assert_eq!(receipt.tool, "pass-through");
        assert_eq!(receipt.detected_by, "vector-layer");

        // The staging folder was cleaned up.
        let staging = store
            .root()
            .join(STAGING_DIR)
            .join(format!("{SPECIALTY_STAGING_PREFIX}{}", outcome.archive_id));
        assert!(!staging.exists(), "the specialty staging folder is removed after the commit");
    }

    #[test]
    fn ingesting_the_same_archive_again_answers_already_installed_without_writing() {
        let scratch = Scratch::new("twice");
        let store = open_store(&scratch);
        let source = overlay_file(&scratch, "blocks.pmtiles", "boem-blocks", CENTRE_TILE);
        let first = ingest_specialty(&store, &path_text(&source), None).expect("first");
        assert_eq!(first.status, "installed");
        let second = ingest_specialty(&store, &path_text(&source), None).expect("second");
        assert_eq!(second.status, "already-installed");
        assert_eq!(second.archive_id, first.archive_id);
        assert!(second.reason.contains("already installed"), "{}", second.reason);
        assert!(second.replaced_archive_ids.is_empty());
        assert!(second.receipt_written, "the first run wrote the receipt");
        assert_eq!(store.status().coverage.len(), 1);
        assert!(store.status().active.is_none(), "no chart was ever active here");
    }

    #[test]
    fn a_new_regional_archive_replaces_the_previous_one_of_the_same_kind() {
        let scratch = Scratch::new("replace");
        let store = open_store(&scratch);
        let chart = store.activate_external(&chart_file(&scratch)).expect("active chart");
        let older = overlay_file(&scratch, "gulf-2025.pmtiles", "boem-blocks", CENTRE_TILE);
        let newer = overlay_file(&scratch, "gulf-2026.pmtiles", "boem-blocks", WRAPPED_TILE);
        let first = ingest_specialty(&store, &path_text(&older), None).expect("older");
        assert_eq!(first.status, "installed");
        let second = ingest_specialty(&store, &path_text(&newer), None).expect("newer");
        assert_eq!(second.status, "installed");
        assert_ne!(second.archive_id, first.archive_id);
        assert_eq!(second.replaced_archive_ids, vec![first.archive_id.clone()]);

        let status = store.status();
        assert_eq!(status.coverage.len(), 2, "the chart plus one boem archive");
        assert!(status.coverage.iter().all(|row| row.archive_id != first.archive_id));
        assert!(crate::chart_inventory::read_archive(store.db(), &first.archive_id)
            .expect("read")
            .is_none());
        assert_eq!(status.active.as_ref().expect("active").archive_id, chart.archive_id);

        // The superseded file was retired into .obsolete, the new one is in place.
        let retired = store.root().join(".obsolete").join(format!("chart-{}.pmtiles", first.archive_id));
        assert!(retired.is_file(), "the superseded overlay file is retired to .obsolete");
        assert!(!store.root().join(format!("chart-{}.pmtiles", first.archive_id)).exists());
        assert!(store.root().join(format!("chart-{}.pmtiles", second.archive_id)).is_file());

        // A second kind does not disturb the first: both overlays coexist.
        let usace = overlay_file(&scratch, "usace.pmtiles", "usace-survey", WRAPPED_TILE);
        let third = ingest_specialty(&store, &path_text(&usace), None).expect("usace");
        assert_eq!(third.status, "installed");
        assert!(third.replaced_archive_ids.is_empty(), "a different kind never supersedes");
        assert_eq!(store.status().coverage.len(), 3);
    }
}
