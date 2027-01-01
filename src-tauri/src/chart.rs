// src-tauri/src/chart.rs
// Pure PMTiles archive reader — no Tauri, no filesystem policy, no UI.
//
// This module answers exactly two questions: *is this file a chart archive this build can serve?*
// and *what are the bytes of tile z/x/y?*  Where the archive lives, when it is swapped, and how a
// tile reaches the webview belong to `chart_store.rs` / `chart_api.rs`; keeping them out of here is
// what lets the whole validation matrix be tested against a synthesized archive with `cargo test`.
//
// Four decisions are load-bearing:
//
//   * **Validate at open, not per tile.**  An archive that opens has passed magic, version, tile
//     type, compression, bounds, zoom range, metadata and a real centre-tile read.  A tile request
//     then either finds bytes or finds nothing — it never re-negotiates the format.
//
//   * **Refusals name the reason.**  Brotli/zstd tiles (the `brotli`/`zstd` crate features are off)
//     and any tile type other than Mapbox Vector Tiles (`0x01`) and MapLibre Vector Tiles (`0x06`)
//     are refused at open with a sentence, because the alternative is a blank map with no
//     explanation (Rule 8).  The tile type is read from the HEADER, never from the metadata —
//     pre-baked archives declare `format: "pbf"` in metadata while the header correctly says MLT.
//
//   * **`Missing` is not an error.**  A valid archive simply has no entry for most coordinates; that
//     is an empty ocean, and MapLibre renders a zero-length tile silently.  Only a *failure* is an
//     `Err`.
//
//   * **Identity decompression is asserted.**  MapLibre's protocol handler expects an uncompressed
//     PBF; the reader calls the crate's `get_tile_decompressed` and then refuses a result that still
//     carries the gzip magic — a silent regression there would surface as "no vector tiles load".
//
// The archive identity (`archive_id`) is derived from the archive's own bytes and length, so a swap
// to a different archive is guaranteed a different id — which is what makes the tile URL a cache key.

use std::fs::File;
use std::io::Read as _;
use std::path::Path;

use pmtiles::{Compression, PmTilesReader, TileCoord, TileType};
use serde::{Deserialize, Serialize};

/// Gzip's first two bytes.  A tile delivered to MapLibre must never start with them.
const GZIP_MAGIC: [u8; 2] = [0x1f, 0x8b];

/// Bytes of the archive hashed into `archive_id`.  The header and the root directory live in the
/// first few kilobytes, so 64 KiB distinguishes any two archives that differ in structure, and the
/// file length is hashed alongside it.
const IDENTITY_PREFIX_BYTES: usize = 64 * 1024;

/// Highest zoom a PMTiles v3 archive may address.
const MAX_SUPPORTED_ZOOM: u8 = 22;

/// Geographic extent of an archive, as the header records it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct ChartBounds {
    pub min_longitude: f64,
    pub min_latitude: f64,
    pub max_longitude: f64,
    pub max_latitude: f64,
}

/// The answer to one tile request.
#[derive(Debug, PartialEq, Eq)]
pub enum TileLookup {
    /// Uncompressed MVT bytes for this coordinate.
    Found(Vec<u8>),
    /// The archive is valid and has no entry for this coordinate — an empty tile, not a failure.
    Missing,
}

/// One vector layer's own zoom band, as the archive metadata records it (`vector_layers[].minzoom`
/// and `maxzoom` — the per-layer zoom staggering the converter writes).  Mirrored in
/// `src/types.ts` (Rule 11).
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ChartLayerZoom {
    pub id: String,
    pub min_zoom: u8,
    pub max_zoom: u8,
}

/// Everything the front end may know about an open archive.
///
/// Mirrored field for field in `src/types.ts` (Rule 11).  There is no path here on purpose: the
/// webview names an archive by `archive_id`, never by a filesystem location, and Rust resolves the
/// file itself.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ChartArchiveInfo {
    /// Content-derived identity (see the module header) — the cache key in the tile URL.
    pub archive_id: String,
    /// The archive's file name only (no directory), for a human-readable record.
    pub file_name: String,
    /// Size on disk, measured.
    pub bytes: u64,
    /// Tileset name from the metadata (`name`, falling back to `description`).  The store's
    /// outward records (`status`, the activate commands) replace it with the inventory title —
    /// the catalog title stored at install — because a pre-baked archive calls itself
    /// "chartplotter"; `display_title` in `chart_store.rs` is that one rule.
    pub title: String,
    pub min_zoom: u8,
    pub max_zoom: u8,
    pub bounds: ChartBounds,
    pub center_longitude: f64,
    pub center_latitude: f64,
    pub center_zoom: u8,
    /// Always `"mvt"` or `"mlt"` — read from the archive HEADER (the metadata's `format` is not
    /// trusted: pre-baked archives declare `"pbf"` on MLT tiles).  The renderer must send the
    /// matching vector-source `encoding`.
    pub tile_type: String,
    /// Compression the archive actually stores tiles with (`"gzip"` or `"none"`), read from the
    /// header rather than assumed.
    pub archive_tile_compression: String,
    /// Content type derived from `tile_type` (`TileType::Mvt.content_type()`), not hardcoded.
    pub content_type: String,
    /// Encoding the tiles are DELIVERED in: always `"identity"`, because the reader decompresses.
    pub content_encoding: String,
    /// Whether the archive is clustered (a swap-friendly layout, and a precondition of
    /// `pmtiles extract`).
    pub clustered: bool,
    /// Vector layer names from the metadata, in the archive's own order.
    pub vector_layers: Vec<String>,
    /// Per-layer zoom bands in the same order as `vector_layers` — the metadata's own
    /// `minzoom`/`maxzoom`, falling back to the archive header's range when an older archive
    /// records none (never a fabricated 0).
    pub vector_layer_zoom: Vec<ChartLayerZoom>,
    /// True when the archive carries a `soundg` layer with a `DEPTH` field — a measured fact about
    /// what the style may reference.
    pub has_soundings: bool,
    /// The resolved **sounding datum**: the cell's own metadata statement (`archive`), the datum the
    /// archive's own tiles state (`tile`), an overlapping installed chart's datum (`inferred`), an
    /// operator note (`manual`), or empty with provenance `none` — never a guess (Rule 8).
    ///
    /// Precedence is `archive` → `tile` → `inferred` → `manual` → `none`: the operator's note is
    /// the last resort, not an override of something the archive actually states.
    pub sounding_datum: String,
    pub vertical_datum: String,
    /// Which tier produced `sounding_datum` — `archive` | `tile` | `inferred` | `manual` | `none`.
    pub datum_provenance: String,
    /// True when the overlapping charts disagreed with the datum that was chosen — the value is one
    /// of several and the panel must say so rather than presenting it as the only candidate.
    pub datum_conflict: bool,
    /// One ready-to-show sentence naming the provenance, the source archive(s) and any conflict —
    /// the status bar's tooltip and the Route Check note both print it, so the two can never
    /// disagree.  Empty when the archive's own metadata states the datum (nothing to explain).
    pub datum_notice: String,
    /// The cell's compilation scale from `coverage.cscl` (1:N), or `0` when the metadata records
    /// none — the closest-scale tie-break for `inferred` inheritance.
    pub cscl: u32,
    /// The usage band the archive's OWN metadata records (`coverage.band`, 1 overview … 6
    /// berthing, named through `chart_band::band_name_from_number`).  Empty when the metadata
    /// carries none — never a guessed band.
    pub band: String,
    /// Addressed tile count from the header, when the writer recorded it.
    pub addressed_tiles: Option<u64>,
}

/// The datum provenance vocabulary — mirrors `DatumProvenance` in `src/types.ts`.
pub const DATUM_FROM_ARCHIVE: &str = "archive";
pub const DATUM_FROM_TILE: &str = "tile";
pub const DATUM_INFERRED: &str = "inferred";
pub const DATUM_MANUAL: &str = "manual";
pub const DATUM_NONE: &str = "none";

/// The datum record a consumer that cannot reach the store works from (the Route Check scanner and
/// the chart fingerprint): the value, its provenance, the conflict flag and the explanation.
#[derive(Serialize, Clone, Debug, PartialEq, Default)]
pub struct ArchiveDatum {
    pub sounding_datum: String,
    pub vertical_datum: String,
    pub provenance: String,
    pub conflict: bool,
    pub notice: String,
}

impl ChartArchiveInfo {
    /// This archive's datum record.
    pub fn datum(&self) -> ArchiveDatum {
        ArchiveDatum {
            sounding_datum: self.sounding_datum.clone(),
            vertical_datum: self.vertical_datum.clone(),
            provenance: if self.datum_provenance.is_empty() {
                DATUM_NONE.to_string()
            } else {
                self.datum_provenance.clone()
            },
            conflict: self.datum_conflict,
            notice: self.datum_notice.clone(),
        }
    }

    /// True when the archive itself states the datum (metadata or its own tiles) — the tiers that
    /// need no explanation and no warning tint.
    pub fn states_its_own_datum(&self) -> bool {
        matches!(
            self.datum_provenance.as_str(),
            DATUM_FROM_ARCHIVE | DATUM_FROM_TILE
        )
    }
}

/// An archive that has been opened and validated.
pub struct ChartArchive {
    reader: PmTilesReader<File>,
    info: ChartArchiveInfo,
    /// How many `M_SDAT` meta features the probe of the centre tile saw — kept out of
    /// `ChartArchiveInfo` (it never crosses the bridge) and read by the datum trace, which is how
    /// "this cell states no datum" is told apart from "the `M_SDAT` match found nothing".
    datum_hits: usize,
}

impl ChartArchive {
    /// Opens and validates an archive, or refuses with a reason a human can act on.
    ///
    /// The archive is read through the crate's synchronous `File` backend (positioned reads, no
    /// async runtime — `pmtiles`' default features are off), so this never touches tokio.
    pub fn open(path: &Path) -> Result<Self, String> {
        let reader = PmTilesReader::new_with_path(path).map_err(describe_open_error)?;
        let header = reader.get_header();

        if header.spec_version() != 3 {
            return Err(format!(
                "unsupported PMTiles spec version {} — this build reads v3 only",
                header.spec_version()
            ));
        }
        if header.tile_type != TileType::Mvt && header.tile_type != TileType::Mlt {
            return Err(format!(
                "tile type \"{}\" is not supported — this build serves Mapbox Vector Tiles (MVT) \
                 and MapLibre Vector Tiles (MLT) only",
                header.tile_type.content_type()
            ));
        }
        match header.tile_compression {
            Compression::None | Compression::Gzip => {}
            other => {
                return Err(format!(
                    "tiles are stored with {other:?} compression, which this build cannot \
                     decompress (it supports none and gzip) — re-tile the archive with gzip or no \
                     compression"
                ));
            }
        }
        let bounds = ChartBounds {
            min_longitude: header.min_longitude,
            min_latitude: header.min_latitude,
            max_longitude: header.max_longitude,
            max_latitude: header.max_latitude,
        };
        if !bounds_sane(&bounds) {
            return Err(format!(
                "the archive header declares impossible bounds ({}, {}) - ({}, {})",
                bounds.min_longitude,
                bounds.min_latitude,
                bounds.max_longitude,
                bounds.max_latitude
            ));
        }
        if header.min_zoom > header.max_zoom || header.max_zoom > MAX_SUPPORTED_ZOOM {
            return Err(format!(
                "the archive declares zoom range {}-{}, which is not a valid range up to \
                 {MAX_SUPPORTED_ZOOM}",
                header.min_zoom, header.max_zoom
            ));
        }

        let metadata = parse_metadata(&reader.get_metadata().map_err(|err| {
            format!("the archive metadata could not be read ({err}) — the archive is incomplete")
        })?)?;
        if metadata.vector_layers.is_empty() {
            return Err(
                "the archive metadata lists no vector layers — there is nothing for a style to \
                 reference"
                    .to_string(),
            );
        }
        if header.tile_type == TileType::Mlt && metadata.declared_format == "pbf" {
            log::warn!(
                "chart: the metadata of {} says format \"pbf\" while the header says MLT — the \
                 header wins; the renderer sends encoding \"mlt\"",
                path.display()
            );
        }

        let bytes = std::fs::metadata(path)
            .map_err(|err| format!("{} could not be measured ({err})", path.display()))?
            .len();
        let archive_id = archive_identity(path, bytes, &metadata.title)?;
        let vector_layer_zoom: Vec<ChartLayerZoom> = metadata
            .vector_layers
            .iter()
            .zip(metadata.layer_zoom.iter())
            .map(|(id, zoom)| {
                let (min_zoom, max_zoom) = zoom.unwrap_or((header.min_zoom, header.max_zoom));
                ChartLayerZoom {
                    id: id.clone(),
                    min_zoom,
                    max_zoom,
                }
            })
            .collect();

        let info = ChartArchiveInfo {
            archive_id,
            file_name: path
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_default(),
            bytes,
            title: metadata.title,
            min_zoom: header.min_zoom,
            max_zoom: header.max_zoom,
            bounds,
            center_longitude: header.center_longitude,
            center_latitude: header.center_latitude,
            center_zoom: header.center_zoom,
            tile_type: tile_type_label(header.tile_type),
            archive_tile_compression: match header.tile_compression {
                Compression::Gzip => "gzip",
                Compression::None => "none",
                _ => "unknown",
            }
            .to_string(),
            content_type: header.tile_type.content_type().to_string(),
            content_encoding: "identity".to_string(),
            clustered: header.clustered(),
            vector_layers: metadata.vector_layers,
            vector_layer_zoom,
            has_soundings: metadata.has_soundings,
            sounding_datum: metadata.sounding_datum.clone(),
            vertical_datum: metadata.vertical_datum.clone(),
            datum_provenance: if metadata.sounding_datum.trim().is_empty() {
                DATUM_NONE
            } else {
                DATUM_FROM_ARCHIVE
            }
            .to_string(),
            datum_conflict: false,
            datum_notice: String::new(),
            cscl: metadata.cscl,
            band: metadata
                .band_number
                .map(crate::chart_band::band_name_from_number)
                .unwrap_or_default()
                .to_string(),
            addressed_tiles: header.n_addressed_tiles().map(|count| count.get()),
        };

        let mut archive = Self {
            reader,
            info,
            datum_hits: 0,
        };
        let centre = archive.probe_centre()?;
        // A2: the archive's own tiles may state the datum its metadata omits — the pre-baked MLT
        // cells carry `M_SDAT` meta features (`s57.INFORM` / `VERDAT`).  Read from the tile the
        // centre probe already fetched, so an archive whose metadata states the datum costs nothing.
        if archive.info.datum_provenance == DATUM_NONE {
            if let Some(found) = centre
                .as_deref()
                .and_then(|tile| datum_from_tile(tile, &archive.info.tile_type))
            {
                archive.datum_hits = found.msdat_features;
                if !found.sounding_datum.is_empty() || !found.vertical_datum.is_empty() {
                    log::info!(
                        "chart: {} states its sounding datum in its own tiles ({}; {} M_SDAT feature(s) in the centre tile); the metadata records none",
                        archive.info.archive_id,
                        if found.sounding_datum.is_empty() {
                            &found.vertical_datum
                        } else {
                            &found.sounding_datum
                        },
                        found.msdat_features
                    );
                    archive.info.sounding_datum = found.sounding_datum;
                    archive.info.vertical_datum = found.vertical_datum;
                    archive.info.datum_provenance = DATUM_FROM_TILE.to_string();
                }
            }
        }
        Ok(archive)
    }

    /// The validated record for this archive.
    pub fn info(&self) -> &ChartArchiveInfo {
        &self.info
    }

    /// How many `M_SDAT` meta features the centre-tile probe saw (0 when the probe ran and found
    /// none, or when the metadata already stated the datum) — the diagnostic count behind a
    /// `none`/`inferred` datum.
    pub fn probe_datum_hits(&self) -> usize {
        self.datum_hits
    }

    /// Uncompressed tile bytes for `z/x/y`, or `Missing` when the archive has no such entry.
    ///
    /// A coordinate outside the archive's own zoom range is `Err`, not `Missing`: MapLibre should
    /// never ask, and a request that does means the style and the archive disagree about the range.
    pub fn tile(&self, z: u8, x: u32, y: u32) -> Result<TileLookup, String> {
        if z < self.info.min_zoom || z > self.info.max_zoom {
            return Err(format!(
                "zoom {z} is outside this archive's range {}-{}",
                self.info.min_zoom, self.info.max_zoom
            ));
        }
        let coord = TileCoord::new(z, x, y)
            .map_err(|err| format!("tile coordinate {z}/{x}/{y} is not addressable ({err})"))?;
        match self.reader.get_tile_decompressed(coord) {
            Ok(Some(bytes)) => {
                let tile = bytes.to_vec();
                if tile.starts_with(&GZIP_MAGIC) {
                    return Err(format!(
                        "tile {z}/{x}/{y} came back still gzip-compressed — refusing to hand a \
                         compressed payload to the renderer"
                    ));
                }
                Ok(TileLookup::Found(tile))
            }
            Ok(None) => Ok(TileLookup::Missing),
            Err(err) => Err(format!("tile {z}/{x}/{y} could not be read ({err})")),
        }
    }

    /// Reads and decompresses one tile at the archive's declared centre.
    ///
    /// This is the open-time proof that the archive answers at all: a header can be valid while the
    /// directory or the tile data is truncated, and that archive would otherwise fail later as a
    /// blank map.  The centre tile can legitimately be empty in a sparse archive, so the declared
    /// centre zoom, the minimum and the maximum zoom are all tried before refusing.
    /// Returns the probed tile's bytes, so the caller can read the archive's own `M_SDAT` datum
    /// (A2) from the tile this proof already fetched instead of reading a second one.
    fn probe_centre(&self) -> Result<Option<Vec<u8>>, String> {
        let mut last_error: Option<String> = None;
        for zoom in [self.info.center_zoom, self.info.min_zoom, self.info.max_zoom] {
            if zoom < self.info.min_zoom || zoom > self.info.max_zoom {
                continue;
            }
            let (x, y) = lon_lat_to_tile(self.info.center_longitude, self.info.center_latitude, zoom);
            match self.tile(zoom, x, y) {
                Ok(TileLookup::Found(tile)) => {
                    log::debug!(
                        "chart: {} answered a centre tile at z{zoom} ({x}/{y}), {} bytes",
                        self.info.archive_id,
                        tile.len()
                    );
                    return Ok(Some(tile));
                }
                Ok(TileLookup::Missing) => continue,
                Err(err) => last_error = Some(err),
            }
        }
        Err(match last_error {
            Some(err) => format!("the archive centre could not be read ({err})"),
            None => "the archive answered no tile at its own centre — it looks truncated or empty"
                .to_string(),
        })
    }
}

/// What the probed tile said about the datum: the datum it states (empty when the `M_SDAT` features
/// carry no `INFORM` / `VERDAT`) and **how many** `M_SDAT` meta features the tile held — the count
/// that separates "this cell states no datum" from "the match never ran".
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct TileDatum {
    pub sounding_datum: String,
    pub vertical_datum: String,
    pub msdat_features: usize,
}

/// Reads the sounding datum an archive's **own tiles** state (A2), from the `M_SDAT` meta features
/// the pre-baked MLT cells bake in: `s57.INFORM` is the cell's datum statement
/// (`"Mean Low Gulf (MLG)"`), `VERDAT` its raw S-57 vertical-datum code.  `VERDAT` is reported as
/// the code (`"VERDAT 24"`) rather than a guessed name, and the metadata is the preferred source —
/// this is only consulted when the metadata records no datum.  A tile that will not decode, or a
/// non-MLT tile, answers `None` (never a default); a tile with `M_SDAT` features but no `INFORM`
/// answers `Some` with empty datum text and a non-zero count, so the log can say which it was.
pub(crate) fn datum_from_tile(tile: &[u8], tile_type: &str) -> Option<TileDatum> {
    if crate::chart_feature::ChartFormat::from_tile_type(tile_type)
        != Some(crate::chart_feature::ChartFormat::Mlt)
    {
        return None;
    }
    let decoded = match crate::mlt::decode_tile(tile) {
        Ok(decoded) => decoded,
        Err(err) => {
            log::debug!(
                "chart: the centre tile could not be decoded for an M_SDAT datum ({})",
                err.reason
            );
            return None;
        }
    };
    let mut found = TileDatum {
        sounding_datum: String::new(),
        vertical_datum: String::new(),
        msdat_features: 0,
    };
    for layer in &decoded.layers {
        for feature in &layer.features {
            if !feature
                .class
                .as_deref()
                .is_some_and(|class| class.eq_ignore_ascii_case("M_SDAT"))
            {
                continue;
            }
            found.msdat_features += 1;
            if !found.sounding_datum.is_empty() || !found.vertical_datum.is_empty() {
                continue;
            }
            found.sounding_datum = feature
                .text_entry(&["INFORM"])
                .map(|(_, value)| value)
                .unwrap_or_default();
            found.vertical_datum = feature
                .text_entry(&["VERDAT"])
                .map(|(_, value)| format!("VERDAT {value}"))
                .unwrap_or_default();
        }
    }
    Some(found)
}

/// The tile-type label of a header's tile type: `"mlt"` or `"mvt"` (the two this build serves),
/// else the type's own content type so a reserved type is named honestly rather than mislabelled.
fn tile_type_label(tile_type: TileType) -> String {
    match tile_type {
        TileType::Mlt => "mlt".to_string(),
        TileType::Mvt => "mvt".to_string(),
        other => other.content_type().to_string(),
    }
}

/// The tier an archive stores its tiles as (`"mlt"` | `"mvt"`), read from its header alone.
///
/// The store's coverage rows carry this so the front end can select a coarser MLT backdrop
/// underlay from the installed set without opening every archive; `ChartArchive::open` stays the
/// one place an archive is validated for serving.  An unreadable or malformed file answers `Err`
/// with the reason (Rule 8) — never a guessed tier.
pub fn read_tile_type(path: &Path) -> Result<String, String> {
    let reader = PmTilesReader::new_with_path(path).map_err(describe_open_error)?;
    Ok(tile_type_label(reader.get_header().tile_type))
}

/// The archive's raw metadata JSON, read without validating the whole archive.
///
/// The specialty overlay sniffer reads a file's declared `overlay_kind` / `kind` and its
/// `vector_layers` before deciding anything about it; `ChartArchive::open` remains the one place
/// an archive is validated for serving.  An unreadable container answers `Err` with the reason.
pub fn read_metadata(path: &Path) -> Result<String, String> {
    let reader = PmTilesReader::new_with_path(path).map_err(describe_open_error)?;
    reader.get_metadata().map_err(|err| {
        format!("the archive metadata could not be read ({err}) — the archive is incomplete")
    })
}

/// Turns an open failure into a sentence that says what is wrong with the file.
fn describe_open_error(err: pmtiles::PmtError) -> String {
    use pmtiles::PmtError;
    match err {
        PmtError::InvalidMagicNumber => {
            "this is not a PMTiles archive (no PMTiles magic number in its header)".to_string()
        }
        PmtError::UnsupportedPmTilesVersion => {
            "this file declares a PMTiles version this build does not read (v3 only)".to_string()
        }
        PmtError::Reading(io) => format!("the archive could not be read ({io})"),
        other => format!("the archive is not usable ({other})"),
    }
}

/// A header's bounds must be an ordered, in-range box.
fn bounds_sane(bounds: &ChartBounds) -> bool {
    let in_lon = |value: f64| value.is_finite() && (-180.0..=180.0).contains(&value);
    let in_lat = |value: f64| value.is_finite() && (-85.051_129..=85.051_129).contains(&value);
    in_lon(bounds.min_longitude)
        && in_lon(bounds.max_longitude)
        && in_lat(bounds.min_latitude)
        && in_lat(bounds.max_latitude)
        && bounds.min_longitude < bounds.max_longitude
        && bounds.min_latitude < bounds.max_latitude
}

/// Web-Mercator tile coordinate for a longitude/latitude at `zoom` — the inverse of what the
/// renderer does, so the open-time probe asks for the tile the map will ask for first.
fn lon_lat_to_tile(longitude: f64, latitude: f64, zoom: u8) -> (u32, u32) {
    let n = 2f64.powi(i32::from(zoom));
    let x = (((longitude + 180.0) / 360.0) * n).floor();
    let lat_radians = latitude.to_radians();
    let y = ((1.0 - (lat_radians.tan() + 1.0 / lat_radians.cos()).ln() / std::f64::consts::PI)
        / 2.0
        * n)
        .floor();
    let max = (n as u32).saturating_sub(1);
    (
        x.clamp(0.0, f64::from(max)) as u32,
        y.clamp(0.0, f64::from(max)) as u32,
    )
}

/// FNV-1a (64-bit) — a content identity with no dependency and no platform variance.
fn fnv1a64(seed: u64, bytes: &[u8]) -> u64 {
    let mut hash = seed;
    for byte in bytes {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x1000_0000_01b3);
    }
    hash
}

/// Content-derived identity: length + the first 64 KiB + the title.
///
/// Two archives that differ in structure cannot share an id, which is what makes `archive_id` a
/// cache key the renderer can trust across a swap.
fn archive_identity(path: &Path, bytes: u64, title: &str) -> Result<String, String> {
    let file = File::open(path).map_err(|err| {
        format!(
            "{} could not be opened for identification ({err})",
            path.display()
        )
    })?;
    let mut prefix = Vec::with_capacity(IDENTITY_PREFIX_BYTES);
    // `take(..).read_to_end(..)` rather than one `read`: a single `read` is allowed to return fewer
    // bytes than asked for, and a short read would give the OLD hash — a different cache key for
    // the same file on the next launch.
    file.take(IDENTITY_PREFIX_BYTES as u64)
        .read_to_end(&mut prefix)
        .map_err(|err| {
            format!(
                "{} could not be read for identification ({err})",
                path.display()
            )
        })?;
    let mut hash = fnv1a64(0xcbf2_9ce4_8422_2325, &bytes.to_le_bytes());
    hash = fnv1a64(hash, &prefix);
    hash = fnv1a64(hash, title.as_bytes());
    Ok(format!("{hash:016x}"))
}

/// Metadata facts the reader and the style both rely on.
#[derive(Debug, Default)]
struct ChartMetadata {
    title: String,
    vector_layers: Vec<String>,
    /// Per-layer zoom bands aligned with `vector_layers`; `None` when the metadata records none.
    layer_zoom: Vec<Option<(u8, u8)>>,
    has_soundings: bool,
    sounding_datum: String,
    vertical_datum: String,
    /// The metadata's own `format` string.  Advisory only — the archive HEADER decides the tile
    /// type, and the two disagree on pre-baked MLT archives (`format: "pbf"`).
    declared_format: String,
    /// `coverage.band` (1 … 6), when the metadata records one.  Empty/`None` stays honest.
    band_number: Option<u8>,
    /// `coverage.cscl` — the cell's compilation scale (1:N); `0` when the metadata records none.
    cscl: u32,
}

/// Reads one `vector_layers[]` entry's own zoom band (`minzoom`/`maxzoom`, JSON numbers).
///
/// Returns `None` when either value is absent or the band is unusable after clamping to
/// `MAX_SUPPORTED_ZOOM` (`min > max`) — the caller then falls back to the archive header's range in
/// `ChartArchive::open`, so an older archive keeps a real band instead of a fabricated 0.  A
/// malformed band is recorded (Rule 8), never silently coerced.
fn parse_layer_zoom(layer: &serde_json::Value, name: &str) -> Option<(u8, u8)> {
    let raw_min = layer.get("minzoom").and_then(|value| value.as_u64());
    let raw_max = layer.get("maxzoom").and_then(|value| value.as_u64());
    let (Some(raw_min), Some(raw_max)) = (raw_min, raw_max) else {
        return None;
    };
    let max_supported = u64::from(MAX_SUPPORTED_ZOOM);
    let min_zoom = raw_min.min(max_supported) as u8;
    let max_zoom = raw_max.min(max_supported) as u8;
    if min_zoom > max_zoom {
        log::warn!(
            "chart: layer {name} declares zoom {raw_min}-{raw_max} (clamped {min_zoom}-{max_zoom}) — falling back to the archive range"
        );
        return None;
    }
    Some((min_zoom, max_zoom))
}

/// Parses the archive's JSON metadata, refusing anything without a layer list.
fn parse_metadata(raw: &str) -> Result<ChartMetadata, String> {
    let value: serde_json::Value = serde_json::from_str(raw)
        .map_err(|err| format!("the archive metadata is not valid JSON ({err})"))?;
    let layers = value
        .get("vector_layers")
        .and_then(|layers| layers.as_array())
        .ok_or_else(|| "the archive metadata has no vector_layers array".to_string())?;

    let mut names = Vec::with_capacity(layers.len());
    let mut layer_zoom: Vec<Option<(u8, u8)>> = Vec::with_capacity(layers.len());
    let mut has_soundings = false;
    for layer in layers {
        let Some(name) = layer.get("id").and_then(|id| id.as_str()) else {
            continue;
        };
        names.push(name.to_string());
        layer_zoom.push(parse_layer_zoom(layer, name));
        if (name == "soundg" && layer.get("fields").and_then(|f| f.get("DEPTH")).is_some())
            || name == "soundings"
        {
            has_soundings = true;
        }
    }

    let text = |key: &str| -> String {
        value
            .get(key)
            .and_then(|entry| entry.as_str())
            .unwrap_or_default()
            .trim()
            .to_string()
    };
    let title = {
        let name = text("name");
        let description = text("description");
        if !name.is_empty() {
            name
        } else if !description.is_empty() {
            description
        } else {
            "chart archive".to_string()
        }
    };

    Ok(ChartMetadata {
        title,
        vector_layers: names,
        layer_zoom,
        has_soundings,
        sounding_datum: text("sounding_datum"),
        vertical_datum: text("vertical_datum"),
        declared_format: text("format").to_ascii_lowercase(),
        band_number: value
            .get("coverage")
            .and_then(|coverage| coverage.get("band"))
            .and_then(|band| band.as_u64())
            .filter(|band| (1..=6).contains(band))
            .map(|band| band as u8),
        cscl: value
            .get("coverage")
            .and_then(|coverage| coverage.get("cscl"))
            .and_then(|cscl| cscl.as_u64())
            .filter(|cscl| *cscl > 0 && *cscl <= u64::from(u32::MAX))
            .map(|cscl| cscl as u32)
            .unwrap_or(0),
    })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::fs::{self, File};
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    use pmtiles::PmTilesWriter;

    /// Metadata with two layers, one of them carrying `DEPTH` on `soundg` (no per-layer zooms).
    pub(crate) const METADATA: &str = r#"{"name":"Test chart","vector_layers":[
        {"id":"depare","fields":{"DRVAL1":"Number"}},
        {"id":"soundg","fields":{"DEPTH":"Number"}}]}"#;

    /// Metadata recording per-layer zoom bands the way GDAL's PMTiles writer emits them, plus one
    /// layer without a band and one malformed pair to exercise the header fallback.
    const METADATA_LAYER_ZOOM: &str = r#"{"name":"Zoomed chart","vector_layers":[
        {"id":"depare","minzoom":0,"maxzoom":2,"fields":{"DRVAL1":"Number"}},
        {"id":"soundg","minzoom":1,"maxzoom":2,"fields":{"DEPTH":"Number"}},
        {"id":"lights","minzoom":2,"maxzoom":5,"fields":{}},
        {"id":"obstrn","minzoom":1,"fields":{}},
        {"id":"fairwy","minzoom":2,"maxzoom":1,"fields":{}}]}"#;

    pub(crate) const CENTRE_TILE: &[u8] = b"MVT-CENTRE-TILE-BYTES";
    pub(crate) const WRAPPED_TILE: &[u8] = b"MVT-WRAPPED-TILE-BYTES";
    const LEAF_TILE: &[u8] = b"MVT-LEAF-TILE-BYTES";

    /// A unique scratch directory for one test, removed when it ends (same shape as `db.rs`).
    struct Scratch(PathBuf);

    impl Scratch {
        fn new(label: &str) -> Self {
            let unique = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|elapsed| elapsed.as_nanos())
                .unwrap_or(0);
            let path = std::env::temp_dir().join(format!("tmt-chart-{label}-{unique}"));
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

    /// Writes a real PMTiles archive through the crate's `write` feature.
    ///
    /// A hand-assembled fixture would be the class of test data that silently stops being a valid
    /// archive; the writer is the same implementation that produced the sandbox archive.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn write_fixture(
        path: &Path,
        tile_type: TileType,
        metadata: &str,
        tiles: &[(u8, u32, u32, &[u8])],
        precompressed: Option<Compression>,
    ) {
        let writer = PmTilesWriter::new(tile_type)
            .min_zoom(0)
            .max_zoom(2)
            .bounds(-1.0, -1.0, 1.0, 1.0)
            .center(0.0, 0.0)
            .center_zoom(1)
            .metadata(metadata);
        let writer = match precompressed {
            Some(compression) => writer.precompressed(compression),
            None => writer,
        };
        let mut stream = writer
            .create(File::create(path).expect("fixture file"))
            .expect("writer");
        for (z, x, y, bytes) in tiles {
            stream
                .add_tile(TileCoord::new(*z, *x, *y).expect("coordinate"), bytes)
                .expect("tile added");
        }
        stream.finalize().expect("archive finalized");
    }

    /// The standard fixture: z0-2, centre (0,0) at z1 — whose tile is `1/1/1`.
    fn standard_archive(scratch: &Scratch) -> PathBuf {
        let path = scratch.join("standard.pmtiles");
        write_fixture(
            &path,
            TileType::Mvt,
            METADATA,
            &[
                (1, 1, 1, CENTRE_TILE),
                (1, 0, 0, WRAPPED_TILE),
                (2, 2, 2, LEAF_TILE),
            ],
            None,
        );
        path
    }

    /// Opens a path that must be refused.  (`ChartArchive` is not `Debug` — it owns a live file
    /// backend — so this is the refusal assert, not `expect_err`.)
    fn refusal(path: &Path) -> String {
        match ChartArchive::open(path) {
            Ok(_) => panic!("{} should have been refused", path.display()),
            Err(err) => err,
        }
    }

    #[test]
    fn opens_and_reads_the_header_and_metadata() {
        let scratch = Scratch::new("header");
        let path = standard_archive(&scratch);
        let archive = ChartArchive::open(&path).expect("archive opens");
        let info = archive.info();

        assert_eq!(info.min_zoom, 0);
        assert_eq!(info.max_zoom, 2);
        assert_eq!(info.tile_type, "mvt");
        assert_eq!(info.archive_tile_compression, "gzip");
        assert_eq!(info.content_encoding, "identity");
        assert_eq!(info.content_type, "application/vnd.mapbox-vector-tile");
        assert_eq!(info.title, "Test chart");
        assert_eq!(info.vector_layers, vec!["depare".to_string(), "soundg".to_string()]);
        assert_eq!(
            info.vector_layer_zoom,
            vec![
                ChartLayerZoom {
                    id: "depare".to_string(),
                    min_zoom: 0,
                    max_zoom: 2,
                },
                ChartLayerZoom {
                    id: "soundg".to_string(),
                    min_zoom: 0,
                    max_zoom: 2,
                },
            ],
            "metadata without per-layer zooms falls back to the archive header range"
        );
        assert!(info.has_soundings, "soundg.DEPTH makes the archive soundings-bearing");
        assert_eq!(info.file_name, "standard.pmtiles");
        assert_eq!(info.archive_id.len(), 16);
        assert!(info.bytes > 0);
        // The fixture's metadata records no datum, and the reader must not invent one.
        assert!(info.sounding_datum.is_empty());
        assert!(info.vertical_datum.is_empty());
        // No `coverage.band` in the fixture metadata — the band stays empty, never guessed.
        assert!(info.band.is_empty());
    }

    /// A pre-baked MLT archive as `openwaters.io` publishes it: `format: "pbf"` in the metadata
    /// (the header is the truth), the seven tile57 source-layers, empty `fields`, and a
    /// `coverage` object carrying the usage band.
    const METADATA_MLT: &str = r#"{"name":"chartplotter","format":"pbf","vector_layers":[
        {"id":"areas","fields":{}},{"id":"area_patterns","fields":{}},{"id":"lines","fields":{}},
        {"id":"point_symbols","fields":{}},{"id":"soundings","fields":{}},{"id":"text","fields":{}},
        {"id":"pick_areas","fields":{}}],"coverage":{"v":1,"name":"US3LA1CD","date":"20260930","cscl":180000,"band":3}}"#;

    #[test]
    fn an_mlt_archive_opens_and_reports_its_own_tile_type_and_band() {
        let scratch = Scratch::new("mlt");
        let path = scratch.join("mlt.pmtiles");
        write_fixture(
            &path,
            TileType::Mlt,
            METADATA_MLT,
            &[(1, 1, 1, CENTRE_TILE)],
            None,
        );
        let archive = ChartArchive::open(&path).expect("an MLT archive opens");
        let info = archive.info();

        assert_eq!(info.tile_type, "mlt", "the tile type comes from the header, not metadata");
        assert_eq!(info.content_type, "application/vnd.maplibre-vector-tile");
        // The writer's default for MLT is no compression, so the header says "none" — read from
        // the header, not assumed.  Decompression itself is tile-type independent (MVT fixtures
        // exercise the gzip path; the pre-baked archives are gzip and take the same code path).
        assert_eq!(info.archive_tile_compression, "none");
        assert_eq!(info.content_encoding, "identity", "the reader still decompresses");
        assert!(info.has_soundings, "a `soundings` layer is soundings-bearing");
        assert_eq!(info.band, "coastal", "coverage.band 3 names the coastal usage band");
        assert_eq!(info.title, "chartplotter", "the archive's own name is reported as it is");
        assert_eq!(
            info.vector_layers.len(),
            7,
            "every tile57 source-layer is listed"
        );
        // The centre probe still reads a tile — an MLT archive is validated the same way.
        match archive.tile(1, 1, 1).expect("tile read") {
            TileLookup::Found(bytes) => assert_eq!(bytes, CENTRE_TILE),
            TileLookup::Missing => panic!("the fixture tile must be found"),
        }
    }

    #[test]
    fn the_tile_type_is_read_from_the_header_alone() {
        let scratch = Scratch::new("tile-type");
        let mlt_path = scratch.join("tier-mlt.pmtiles");
        write_fixture(&mlt_path, TileType::Mlt, METADATA_MLT, &[(1, 1, 1, CENTRE_TILE)], None);
        let mvt_path = scratch.join("tier-mvt.pmtiles");
        write_fixture(&mvt_path, TileType::Mvt, METADATA, &[(1, 1, 1, CENTRE_TILE)], None);

        assert_eq!(read_tile_type(&mlt_path).expect("MLT header"), "mlt");
        assert_eq!(read_tile_type(&mvt_path).expect("MVT header"), "mvt");
        let missing = read_tile_type(&scratch.join("missing.pmtiles"));
        assert!(
            missing.is_err(),
            "a missing file is an Err with a reason, never a guessed tier"
        );
    }

    #[test]
    fn per_layer_zoom_comes_from_metadata_and_falls_back_to_the_header() {
        let scratch = Scratch::new("layer-zoom");
        let path = scratch.join("layer-zoom.pmtiles");
        write_fixture(
            &path,
            TileType::Mvt,
            METADATA_LAYER_ZOOM,
            &[(1, 1, 1, CENTRE_TILE)],
            None,
        );
        let archive = ChartArchive::open(&path).expect("archive opens");
        let info = archive.info();

        assert_eq!(
            info.vector_layer_zoom,
            vec![
                ChartLayerZoom {
                    id: "depare".to_string(),
                    min_zoom: 0,
                    max_zoom: 2,
                },
                ChartLayerZoom {
                    id: "soundg".to_string(),
                    min_zoom: 1,
                    max_zoom: 2,
                },
                ChartLayerZoom {
                    id: "lights".to_string(),
                    min_zoom: 2,
                    max_zoom: 5,
                },
                ChartLayerZoom {
                    id: "obstrn".to_string(),
                    min_zoom: 0,
                    max_zoom: 2,
                },
                ChartLayerZoom {
                    id: "fairwy".to_string(),
                    min_zoom: 0,
                    max_zoom: 2,
                },
            ],
            "recorded bands are kept; a missing or inverted band falls back to the header range"
        );
    }

    #[test]
    fn found_tile_is_delivered_uncompressed() {
        let scratch = Scratch::new("found");
        let path = standard_archive(&scratch);
        let archive = ChartArchive::open(&path).expect("archive opens");

        let tile = archive.tile(1, 1, 1).expect("tile read");
        match tile {
            TileLookup::Found(bytes) => {
                assert_eq!(bytes, CENTRE_TILE, "bytes survive the round trip through the writer");
                assert!(
                    !bytes.starts_with(&GZIP_MAGIC),
                    "identity decompression: the delivered tile must not still be gzipped"
                );
            }
            TileLookup::Missing => panic!("the fixture has a tile at 1/1/1"),
        }
    }

    #[test]
    fn absent_coordinate_is_missing_not_an_error() {
        let scratch = Scratch::new("missing");
        let path = standard_archive(&scratch);
        let archive = ChartArchive::open(&path).expect("archive opens");

        assert_eq!(
            archive.tile(1, 0, 1).expect("missing is not an error"),
            TileLookup::Missing
        );
    }

    #[test]
    fn adjacent_tiles_are_served_independently() {
        let scratch = Scratch::new("adjacent");
        let path = scratch.join("adjacent.pmtiles");
        write_fixture(
            &path,
            TileType::Mvt,
            METADATA,
            &[
                (1, 0, 1, CENTRE_TILE),
                (1, 1, 1, WRAPPED_TILE),
                (1, 1, 0, LEAF_TILE),
            ],
            None,
        );
        let archive = ChartArchive::open(&path).expect("archive opens");

        // Adjacent coordinates in the same zoom level answer with their own bytes; the missing
        // neighbour is a `Missing` tile, never an error and never another tile's data.
        assert_eq!(
            archive.tile(1, 0, 1).expect("tile read"),
            TileLookup::Found(CENTRE_TILE.to_vec())
        );
        assert_eq!(
            archive.tile(1, 1, 1).expect("tile read"),
            TileLookup::Found(WRAPPED_TILE.to_vec())
        );
        assert_eq!(
            archive.tile(1, 1, 0).expect("tile read"),
            TileLookup::Found(LEAF_TILE.to_vec())
        );
        assert_eq!(
            archive.tile(1, 0, 0).expect("tile read"),
            TileLookup::Missing
        );
    }

    #[test]
    fn zoom_outside_the_archive_range_is_refused() {
        let scratch = Scratch::new("zoom");
        let path = standard_archive(&scratch);
        let archive = ChartArchive::open(&path).expect("archive opens");

        let err = archive.tile(3, 0, 0).expect_err("z3 is outside 0-2");
        assert!(err.contains("outside this archive's range"), "{err}");
    }

    #[test]
    fn refuses_a_file_that_is_not_a_pmtiles_archive() {
        let scratch = Scratch::new("magic");
        let path = scratch.join("not-an-archive.pmtiles");
        fs::write(&path, b"not an archive at all").expect("scratch file");

        let err = refusal(&path);
        assert!(err.contains("not a PMTiles archive"), "{err}");
    }

    #[test]
    fn an_mlt_archive_is_accepted_and_any_other_tile_type_is_still_refused() {
        let scratch = Scratch::new("mlt");
        let path = scratch.join("mlt.pmtiles");
        write_fixture(&path, TileType::Mlt, METADATA, &[(1, 1, 1, CENTRE_TILE)], None);
        let archive = ChartArchive::open(&path).expect("an MLT archive opens");
        assert_eq!(archive.info().tile_type, "mlt");

        let unknown = scratch.join("unknown.pmtiles");
        write_fixture(
            &unknown,
            TileType::Unknown,
            METADATA,
            &[(1, 1, 1, CENTRE_TILE)],
            None,
        );
        let err = refusal(&unknown);
        assert!(err.contains("not supported"), "{err}");
        assert!(err.contains("MLT"), "the refusal names what IS supported: {err}");
    }

    #[test]
    fn refuses_an_archive_whose_tiles_use_unsupported_compression() {
        let scratch = Scratch::new("brotli");
        let path = scratch.join("brotli.pmtiles");
        write_fixture(
            &path,
            TileType::Mvt,
            METADATA,
            &[(1, 1, 1, CENTRE_TILE)],
            Some(Compression::Brotli),
        );

        let err = refusal(&path);
        assert!(err.contains("Brotli"), "the refusal names the compression: {err}");
    }

    #[test]
    fn refuses_an_archive_with_no_vector_layers() {
        let scratch = Scratch::new("layers");
        let path = scratch.join("no-layers.pmtiles");
        write_fixture(&path, TileType::Mvt, "{}", &[(1, 1, 1, CENTRE_TILE)], None);

        let err = refusal(&path);
        assert!(err.contains("no vector_layers"), "{err}");
    }

    #[test]
    fn identity_changes_when_the_archive_content_changes() {
        let scratch = Scratch::new("identity");
        let first = scratch.join("first.pmtiles");
        let second = scratch.join("second.pmtiles");
        write_fixture(&first, TileType::Mvt, METADATA, &[(1, 1, 1, CENTRE_TILE)], None);
        write_fixture(&second, TileType::Mvt, METADATA, &[(1, 1, 1, WRAPPED_TILE)], None);

        let first_id = ChartArchive::open(&first).expect("opens").info().archive_id.clone();
        let second_id = ChartArchive::open(&second).expect("opens").info().archive_id.clone();
        assert_ne!(first_id, second_id, "a swap to different content must change the cache key");

        // The same file opened twice keeps its identity — it is derived from content, not time.
        let again = ChartArchive::open(&first).expect("opens").info().archive_id.clone();
        assert_eq!(first_id, again);
    }

    #[test]
    fn tile_coordinates_match_web_mercator() {
        // Cross-checked against the JavaScript gate: the centre of the sandbox archive,
        // (-118.95, 33.45), is tile 1389/3287 at z13 (validated by `validate-archive.mjs`).
        assert_eq!(lon_lat_to_tile(-118.95, 33.45, 13), (1389, 3287));
        assert_eq!(lon_lat_to_tile(-180.0, 85.0, 0), (0, 0));
    }

    /// Opt-in gate against the real sandbox archive (never a committed fixture: the archive is
    /// rebuilt from the NOAA cells by `scripts/chart-pipeline/convert-enc.mjs`).
    ///
    /// `RP_CHART_ARCHIVE=<path> cargo test --lib -- --ignored sandbox_archive`
    #[test]
    #[ignore = "needs RP_CHART_ARCHIVE to point at a real .pmtiles archive"]
    fn sandbox_archive_opens_and_serves_a_real_tile() {
        let path = std::env::var("RP_CHART_ARCHIVE").expect("RP_CHART_ARCHIVE must be set");
        let archive = ChartArchive::open(Path::new(&path)).expect("the sandbox archive opens");
        let info = archive.info();

        assert_eq!(info.tile_type, "mvt");
        assert_eq!(info.archive_tile_compression, "gzip");
        assert!(info.clustered);
        assert_eq!(info.min_zoom, 9);
        assert_eq!(info.max_zoom, 15);
        assert!(info.has_soundings, "the tiled whitelist carries soundg.DEPTH");
        assert_eq!(info.archive_id.len(), 16);

        // The centre tile at z13 was decoded by `validate-archive.mjs` to 33 features.
        let (x, y) = lon_lat_to_tile(info.center_longitude, info.center_latitude, 13);
        match archive.tile(13, x, y).expect("centre tile read") {
            TileLookup::Found(bytes) => {
                assert!(!bytes.is_empty(), "the centre tile has bytes");
                assert!(
                    !bytes.starts_with(&GZIP_MAGIC),
                    "identity decompression on the real archive"
                );
            }
            TileLookup::Missing => panic!("the sandbox archive has a tile at its centre"),
        }
    }

    /// Opt-in stitching gate against the real sandbox archive: every tile intersecting the harbor
    /// cell's extent at z13 and z14 must be present — the adjacent-tile claim measured in JS by
    /// `validate-archive.mjs`, repeated through the Rust reader the app actually serves tiles with.
    ///
    /// `RP_CHART_ARCHIVE=<path> cargo test --lib -- --ignored sandbox_archive`
    #[test]
    #[ignore = "needs RP_CHART_ARCHIVE to point at a real .pmtiles archive"]
    fn sandbox_archive_serves_every_tile_over_the_harbour_cell() {
        let path = std::env::var("RP_CHART_ARCHIVE").expect("RP_CHART_ARCHIVE must be set");
        let archive = ChartArchive::open(Path::new(&path)).expect("the sandbox archive opens");

        // US5CA1LC extent (harbor, usage band 5) — inside US4CA1ER's approach extent.
        let (west, south, east, north) = (-119.1, 33.45, -119.025, 33.525);
        for (zoom, expected_tiles) in [(13u8, 9usize), (14u8, 25usize)] {
            let (x0, y0) = lon_lat_to_tile(west, north, zoom);
            let (x1, y1) = lon_lat_to_tile(east, south, zoom);
            let mut found = 0usize;
            let mut bytes = 0usize;
            for x in x0..=x1 {
                for y in y0..=y1 {
                    match archive.tile(zoom, x, y).expect("tile read") {
                        TileLookup::Found(tile) => {
                            assert!(!tile.is_empty(), "z{zoom}/{x}/{y} has bytes");
                            found += 1;
                            bytes += tile.len();
                        }
                        TileLookup::Missing => {
                            panic!("z{zoom}/{x}/{y} is inside the harbor cell but is missing")
                        }
                    }
                }
            }
            assert_eq!(found, expected_tiles, "z{zoom} tile count over US5CA1LC");
            assert!(bytes > 0, "z{zoom} served bytes");
        }
    }

    #[test]
    fn a_datum_is_read_from_the_archives_own_m_sdat_tile_feature() {
        // A2: the pre-baked MLT cells state their datum in an `M_SDAT` meta feature — `s57.INFORM`
        // is the cell's statement, `VERDAT` its raw S-57 code.  The metadata records none, so this
        // is the only tier that can answer.
        let datum = crate::mlt::tests::point_layer(
            "point_symbols",
            &[(2048, 0)],
            "M_SDAT",
            None,
            Some("{\"INFORM\":\"Mean Low Gulf (MLG)\",\"VERDAT\":\"24\"}"),
        );
        let tile = crate::mlt::tests::tile(&[datum]);
        let found = datum_from_tile(&tile, "mlt").expect("the tile decodes");
        assert_eq!(
            (found.sounding_datum.as_str(), found.vertical_datum.as_str()),
            ("Mean Low Gulf (MLG)", "VERDAT 24"),
            "the tile's own datum is read, with the raw VERDAT code named as a code"
        );
        assert_eq!(found.msdat_features, 1, "the M_SDAT feature was matched");
        // A tile with no M_SDAT feature, an unreadable tile, and an MVT tile: the first still
        // decodes and reports a zero count, the others answer None — never a default datum.
        let soundings = crate::mlt::tests::point_layer(
            "soundings",
            &[(2048, 0)],
            "SOUNDG",
            Some(&[4.0]),
            None,
        );
        let plain = crate::mlt::tests::tile(&[soundings]);
        let empty = datum_from_tile(&plain, "mlt").expect("the plain tile decodes");
        assert_eq!(empty.msdat_features, 0, "no M_SDAT feature, and the count says so");
        assert!(empty.sounding_datum.is_empty());
        assert_eq!(
            datum_from_tile(&tile, "mvt"),
            None,
            "MVT has no M_SDAT convention here"
        );
        assert_eq!(datum_from_tile(&[0xde, 0xad, 0xbe, 0xef], "mlt"), None);
    }
}

