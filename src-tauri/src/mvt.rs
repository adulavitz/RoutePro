// src-tauri/src/mvt.rs
// A dependency-free Mapbox Vector Tile (MVT 2.1) decoder for the chart-backed Route Check (Phase 4b).
//
// The converted-NOAA chart archives (`TileType::Mvt`) store protobuf-encoded vector tiles; this
// crate carries no protobuf/MVT dependency (`Cargo.toml` stays untouched), so the decoder here reads
// just what the scanner needs: each layer's name/extent, every feature's properties and its
// geometry in tile coordinates, with rings and parts preserved.
//
// Four decisions are load-bearing:
//
//   * **Features are decoded in a SECOND pass over the layer message.**  The MVT wire order writes
//     the `features` field (2) BEFORE the `keys` (3) and `values` (4) tables, so decoding feature
//     attributes inline indexes empty tables and silently yields `{}` for every feature
//     (`memory-bank/mistakes.md` §19).  The layer pass collects the tables first, then decodes the
//     buffered feature blobs.
//   * **Geometry command semantics are preserved.**  MoveTo (1) opens a point set / line / ring;
//     LineTo (2) extends the current part; ClosePath (7) closes a polygon ring — the closing point
//     is implicit (the first ring point is NOT repeated in the data), so a ring keeps exactly the
//     points the encoder wrote.  A linestring's parts are kept separate; a polygon's rings are
//     kept as one flat, ordered ring list per feature (an even-odd point test across the rings is
//     correct with or without hole grouping).
//   * **Depth attributes may be numbers OR numeric strings.**  `DEPTH`, `VALSOU`, `DRVAL1` and
//     `VALDCO` arrive as a `Number` in the converted archives and occasionally as a numeric string
//     in a hand-made archive; `MvtValue::as_f64` accepts both and refuses anything non-finite.
//   * **Hard caps refuse with a reason.**  A malformed or hostile tile must be a sentence back to
//     the scanner (which records the truncation), never an unbounded allocation: layer count,
//     features per layer, keys/values per layer, points per feature and string length are all
//     bounded.  `decode_tile` never panics on a truncated buffer.

use std::collections::BTreeMap;

use crate::chart_feature::{
    ChartFeature, ChartFormat, ChartGeometry, ChartLayer, ChartValue, DecodedTile,
};

/// Most layers one tile may carry.
pub(crate) const MAX_LAYERS: usize = 64;
/// Most features one layer may carry.
pub(crate) const MAX_FEATURES_PER_LAYER: usize = 20_000;
/// Most keys / values one layer's tables may carry.
pub(crate) const MAX_TABLE_ENTRIES: usize = 65_536;
/// Most points one feature's geometry may carry (across every part and ring).
pub(crate) const MAX_GEOMETRY_POINTS: usize = 50_000;
/// Longest string value the decoder accepts (bytes).
pub(crate) const MAX_STRING_BYTES: usize = 4_096;

/// One MVT `Value` — the numeric variants are collapsed to `f64`, which is exact for a chart depth
/// and for every attribute this scanner reads.
#[derive(Clone, Debug, PartialEq)]
pub enum MvtValue {
    String(String),
    Number(f64),
    Bool(bool),
}

impl MvtValue {
    /// A numeric reading of the value: a finite number, or a numeric string trimmed — anything
    /// else (`NaN`, text, a bool) is `None`, never a fabricated zero.
    #[cfg(test)]
    pub fn as_f64(&self) -> Option<f64> {
        match self {
            MvtValue::Number(value) => value.is_finite().then_some(*value),
            MvtValue::String(text) => text
                .trim()
                .parse::<f64>()
                .ok()
                .filter(|value| value.is_finite()),
            MvtValue::Bool(_) => None,
        }
    }
}

/// One feature's geometry in tile coordinates (integer pixels against the layer's `extent`).
#[derive(Clone, Debug, PartialEq)]
pub enum MvtGeometry {
    /// Every point of the feature (a multi-point MoveTo included).
    Points(Vec<(i32, i32)>),
    /// One entry per MoveTo part — a multi-part line stays multi-part.
    Lines(Vec<Vec<(i32, i32)>>),
    /// Every ring of the feature, in order; each ring's closing point is implicit, never repeated.
    Polygons(Vec<Vec<(i32, i32)>>),
    /// A feature the decoder could not classify or that carried no coordinates.
    Empty,
}

/// One decoded feature: its property bag (key-ordered, so a scan is deterministic) and geometry.
#[derive(Clone, Debug, PartialEq)]
pub struct MvtFeature {
    pub properties: BTreeMap<String, MvtValue>,
    pub geometry: MvtGeometry,
}

impl MvtFeature {
    /// The first property among `names` (case-insensitive) that reads as a finite number.
    ///
    /// The converted archives name the attributes in S-57 upper case (`DEPTH`, `VALSOU`,
    /// `DRVAL1`, `VALDCO`); matching case-insensitively means a lower-case hand-made tile reads the
    /// same way and the scanner never has to spell the same name twice.
    #[cfg(test)]
    pub fn numeric(&self, names: &[&str]) -> Option<f64> {
        for name in names {
            for (key, value) in &self.properties {
                if key.eq_ignore_ascii_case(name) {
                    if let Some(number) = value.as_f64() {
                        return Some(number);
                    }
                }
            }
        }
        None
    }

    /// The first property among `names` (case-insensitive) as text, trimmed; `None` when absent.
    pub fn text(&self, names: &[&str]) -> Option<String> {
        for name in names {
            for (key, value) in &self.properties {
                if key.eq_ignore_ascii_case(name) {
                    if let MvtValue::String(text) = value {
                        let trimmed = text.trim();
                        if !trimmed.is_empty() {
                            return Some(trimmed.to_string());
                        }
                    }
                }
            }
        }
        None
    }
}

/// One decoded layer: its name, coordinate extent (4096 when the tile does not state one) and
/// features in wire order.
#[derive(Clone, Debug, PartialEq)]
pub struct MvtLayer {
    pub name: String,
    pub extent: u32,
    pub features: Vec<MvtFeature>,
}

/// One decoded tile — every layer it carries.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct MvtTile {
    pub layers: Vec<MvtLayer>,
}

impl MvtTile {
    /// The first layer with this exact name, if the tile carries one.  The scanner walks `layers`
    /// directly (it needs each layer's extent beside its features), so this accessor serves tests.
    #[cfg(test)]
    pub fn layer(&self, name: &str) -> Option<&MvtLayer> {
        self.layers.iter().find(|layer| layer.name == name)
    }
}

/* ------------------------------------------------------------------ protobuf -- */

/// Reads one base-128 varint; refuses a value that runs past the buffer or is longer than 10 bytes
/// (a u64 varint cannot be longer), so a truncated tile is an error, never a panic.
fn read_varint(bytes: &[u8], pos: &mut usize) -> Result<u64, String> {
    let mut value: u64 = 0;
    let mut shift: u32 = 0;
    for index in 0..10 {
        let byte = *bytes
            .get(*pos)
            .ok_or_else(|| "a varint runs past the end of the message".to_string())?;
        *pos += 1;
        if index == 9 && byte > 1 {
            return Err("a varint exceeds u64".to_string());
        }
        value |= u64::from(byte & 0x7f) << shift;
        if byte & 0x80 == 0 {
            return Ok(value);
        }
        shift += 7;
    }
    Err("a varint is longer than 10 bytes".to_string())
}

/// A protobuf tag as `(field number, wire type)`.
fn read_tag(bytes: &[u8], pos: &mut usize) -> Result<(u64, u64), String> {
    let tag = read_varint(bytes, pos)?;
    Ok((tag >> 3, tag & 0x7))
}

/// One length-delimited field's payload, bounds-checked.
fn read_len_bytes<'a>(bytes: &'a [u8], pos: &mut usize) -> Result<&'a [u8], String> {
    let length = read_varint(bytes, pos)?;
    let length = usize::try_from(length).map_err(|_| "a field length exceeds usize".to_string())?;
    let end = pos
        .checked_add(length)
        .ok_or_else(|| "a field length overflows the buffer position".to_string())?;
    if end > bytes.len() {
        return Err("a length-delimited field runs past the end of the message".to_string());
    }
    let slice = &bytes[*pos..end];
    *pos = end;
    Ok(slice)
}

/// Advances a fixed-width field (wire type 1 = 8 bytes, wire type 5 = 4 bytes).
fn advance(bytes: &[u8], pos: &mut usize, width: usize) -> Result<(), String> {
    let end = pos
        .checked_add(width)
        .ok_or_else(|| "a fixed-width field overflows the buffer position".to_string())?;
    if end > bytes.len() {
        return Err("a fixed-width field runs past the end of the message".to_string());
    }
    *pos = end;
    Ok(())
}

/// Skips one field this decoder does not read, by wire type; an unknown wire type is an error.
fn skip_field(bytes: &[u8], pos: &mut usize, wire: u64) -> Result<(), String> {
    match wire {
        0 => {
            read_varint(bytes, pos)?;
            Ok(())
        }
        1 => advance(bytes, pos, 8),
        2 => {
            read_len_bytes(bytes, pos)?;
            Ok(())
        }
        5 => advance(bytes, pos, 4),
        other => Err(format!("unsupported protobuf wire type {other}")),
    }
}

/// Zigzag-decodes a signed delta (`(n >> 1) ^ -(n & 1)`).
fn zigzag(value: i64) -> i64 {
    (value >> 1) ^ -(value & 1)
}

/// One MVT `Value` message (`string_value` … `bool_value`); an empty or unknown value is an error
/// naming the gap rather than a silently absent attribute.
fn decode_value(bytes: &[u8]) -> Result<MvtValue, String> {
    let mut pos = 0usize;
    while pos < bytes.len() {
        let (field, wire) = read_tag(bytes, &mut pos)?;
        match (field, wire) {
            (1, 2) => {
                let raw = read_len_bytes(bytes, &mut pos)?;
                if raw.len() > MAX_STRING_BYTES {
                    return Err(format!(
                        "an MVT string value is {} bytes; the limit is {MAX_STRING_BYTES}",
                        raw.len()
                    ));
                }
                return Ok(MvtValue::String(String::from_utf8_lossy(raw).into_owned()));
            }
            (2, 5) => {
                let end = pos + 4;
                if end > bytes.len() {
                    return Err("a float value runs past the end of the message".to_string());
                }
                let mut raw = [0u8; 4];
                raw.copy_from_slice(&bytes[pos..end]);
                return Ok(MvtValue::Number(f64::from(f32::from_le_bytes(raw))));
            }
            (3, 1) => {
                let end = pos + 8;
                if end > bytes.len() {
                    return Err("a double value runs past the end of the message".to_string());
                }
                let mut raw = [0u8; 8];
                raw.copy_from_slice(&bytes[pos..end]);
                return Ok(MvtValue::Number(f64::from_le_bytes(raw)));
            }
            (4, 0) => {
                let value = read_varint(bytes, &mut pos)? as i64;
                return Ok(MvtValue::Number(value as f64));
            }
            (5, 0) => {
                let value = read_varint(bytes, &mut pos)?;
                return Ok(MvtValue::Number(value as f64));
            }
            (6, 0) => {
                let value = zigzag(read_varint(bytes, &mut pos)? as i64);
                return Ok(MvtValue::Number(value as f64));
            }
            (7, 0) => {
                let value = read_varint(bytes, &mut pos)?;
                return Ok(MvtValue::Bool(value != 0));
            }
            (_, wire) => skip_field(bytes, &mut pos, wire)?,
        }
    }
    Err("an MVT value carries no value field".to_string())
}

/// One packed list of u32 values (a `tags` / `geometry` field payload).
fn read_packed_u32(bytes: &[u8]) -> Result<Vec<u32>, String> {
    let mut values: Vec<u32> = Vec::new();
    let mut pos = 0usize;
    while pos < bytes.len() {
        let value = read_varint(bytes, &mut pos)?;
        values.push(u32::try_from(value).map_err(|_| "a packed value exceeds u32".to_string())?);
    }
    Ok(values)
}

/// Appends one `uint32` list field to `out`: packed (wire 2, the spec's form) or a single varint
/// (wire 0, which a hand-made tile may use).
fn read_u32_list(
    bytes: &[u8],
    pos: &mut usize,
    wire: u64,
    out: &mut Vec<u32>,
) -> Result<(), String> {
    match wire {
        0 => {
            let value = read_varint(bytes, pos)?;
            out.push(u32::try_from(value).map_err(|_| "a value exceeds u32".to_string())?);
            Ok(())
        }
        2 => {
            let payload = read_len_bytes(bytes, pos)?;
            out.extend(read_packed_u32(payload)?);
            Ok(())
        }
        other => Err(format!("a uint32 list arrived with wire type {other}")),
    }
}

/// One feature message: `tags` (field 2) index the layer's key/value tables, `type` (field 3) picks
/// the geometry kind, `geometry` (field 4) is the command stream.
fn decode_feature(bytes: &[u8], keys: &[String], values: &[MvtValue]) -> Result<MvtFeature, String> {
    let mut pos = 0usize;
    let mut tags: Vec<u32> = Vec::new();
    let mut geometry: Vec<u32> = Vec::new();
    let mut geometry_type: u64 = 0;
    while pos < bytes.len() {
        let (field, wire) = read_tag(bytes, &mut pos)?;
        match field {
            2 => read_u32_list(bytes, &mut pos, wire, &mut tags)?,
            3 => {
                if wire != 0 {
                    return Err("a feature geometry type must be a varint".to_string());
                }
                geometry_type = read_varint(bytes, &mut pos)?;
            }
            4 => read_u32_list(bytes, &mut pos, wire, &mut geometry)?,
            _ => skip_field(bytes, &mut pos, wire)?,
        }
    }
    let mut properties: BTreeMap<String, MvtValue> = BTreeMap::new();
    let mut index = 0usize;
    while index + 1 < tags.len() {
        let key = keys.get(tags[index] as usize);
        let value = values.get(tags[index + 1] as usize);
        if let (Some(key), Some(value)) = (key, value) {
            properties.insert(key.clone(), value.clone());
        }
        index += 2;
    }
    let geometry = decode_geometry(geometry_type, &geometry)?;
    Ok(MvtFeature {
        properties,
        geometry,
    })
}

/// Reads one geometry delta pair and advances `cursor`: the zigzag deltas accumulate into `x`/`y`,
/// and the whole feature's point count is bounded by `MAX_GEOMETRY_POINTS`.
fn next_geometry_point(
    commands: &[u32],
    cursor: &mut usize,
    x: &mut i64,
    y: &mut i64,
    total: &mut usize,
) -> Result<(i32, i32), String> {
    let dx = *commands
        .get(*cursor)
        .ok_or_else(|| "an MVT geometry command runs past its parameters".to_string())?;
    let dy = *commands
        .get(*cursor + 1)
        .ok_or_else(|| "an MVT geometry command runs past its parameters".to_string())?;
    *cursor += 2;
    *x += zigzag(i64::from(dx));
    *y += zigzag(i64::from(dy));
    *total += 1;
    if *total > MAX_GEOMETRY_POINTS {
        return Err(format!(
            "a feature geometry exceeds {MAX_GEOMETRY_POINTS} points"
        ));
    }
    let px = i32::try_from(*x).map_err(|_| "an MVT geometry coordinate is out of range".to_string())?;
    let py = i32::try_from(*y).map_err(|_| "an MVT geometry coordinate is out of range".to_string())?;
    Ok((px, py))
}

/// The geometry command stream: MoveTo (1) opens a point set / line / ring, LineTo (2) extends
/// the current part, ClosePath (7) closes a polygon ring (the closing point is implicit and is
/// NOT duplicated in the ring's points).
fn decode_geometry(geometry_type: u64, commands: &[u32]) -> Result<MvtGeometry, String> {
    let mut cursor = 0usize;
    let mut x: i64 = 0;
    let mut y: i64 = 0;
    let mut total = 0usize;
    let mut points: Vec<(i32, i32)> = Vec::new();
    let mut parts: Vec<Vec<(i32, i32)>> = Vec::new();
    let mut current: Vec<(i32, i32)> = Vec::new();
    while cursor < commands.len() {
        let command = commands[cursor];
        cursor += 1;
        let id = command & 0x7;
        let count = (command >> 3) as usize;
        match id {
            1 => {
                // MoveTo: a new part (line / ring) begins.  For a linestring a multi-point MoveTo
                // starts one part per point, per the spec's "each MoveTo begins a sequence".
                if geometry_type == 2 || geometry_type == 3 {
                    if !current.is_empty() {
                        parts.push(std::mem::take(&mut current));
                    }
                }
                for _ in 0..count {
                    let point =
                        next_geometry_point(commands, &mut cursor, &mut x, &mut y, &mut total)?;
                    match geometry_type {
                        1 => points.push(point),
                        2 => {
                            if !current.is_empty() {
                                parts.push(std::mem::take(&mut current));
                            }
                            current.push(point);
                        }
                        3 => current.push(point),
                        _ => {}
                    }
                }
            }
            2 => {
                if geometry_type == 1 {
                    return Err("a point feature carries a LineTo".to_string());
                }
                for _ in 0..count {
                    let point =
                        next_geometry_point(commands, &mut cursor, &mut x, &mut y, &mut total)?;
                    if geometry_type == 2 || geometry_type == 3 {
                        current.push(point);
                    }
                }
            }
            7 => {
                if geometry_type == 3 && !current.is_empty() {
                    parts.push(std::mem::take(&mut current));
                }
            }
            other => return Err(format!("unsupported MVT geometry command {other}")),
        }
    }
    if (geometry_type == 2 || geometry_type == 3) && !current.is_empty() {
        parts.push(current);
    }
    match geometry_type {
        1 => {
            if points.is_empty() {
                Ok(MvtGeometry::Empty)
            } else {
                Ok(MvtGeometry::Points(points))
            }
        }
        2 => {
            if parts.is_empty() {
                Ok(MvtGeometry::Empty)
            } else {
                Ok(MvtGeometry::Lines(parts))
            }
        }
        3 => {
            let rings: Vec<Vec<(i32, i32)>> =
                parts.into_iter().filter(|ring| ring.len() >= 3).collect();
            if rings.is_empty() {
                Ok(MvtGeometry::Empty)
            } else {
                Ok(MvtGeometry::Polygons(rings))
            }
        }
        _ => Ok(MvtGeometry::Empty),
    }
}

/// One layer message: name (1), features (2), keys (3), values (4), extent (5).  The feature blobs
/// are buffered and decoded AFTER the whole layer walk — the wire order puts `features` before the
/// `keys`/`values` tables, and decoding inline would read empty tables (`mistakes.md` §19).
fn decode_layer(bytes: &[u8]) -> Result<MvtLayer, String> {
    let mut pos = 0usize;
    let mut name = String::new();
    let mut extent: u32 = 4096;
    let mut keys: Vec<String> = Vec::new();
    let mut values: Vec<MvtValue> = Vec::new();
    let mut feature_blobs: Vec<&[u8]> = Vec::new();
    while pos < bytes.len() {
        let (field, wire) = read_tag(bytes, &mut pos)?;
        match (field, wire) {
            (1, 2) => {
                let raw = read_len_bytes(bytes, &mut pos)?;
                if raw.len() > MAX_STRING_BYTES {
                    return Err(format!(
                        "an MVT layer name is {} bytes; the limit is {MAX_STRING_BYTES}",
                        raw.len()
                    ));
                }
                name = String::from_utf8_lossy(raw).into_owned();
            }
            (2, 2) => {
                let blob = read_len_bytes(bytes, &mut pos)?;
                if feature_blobs.len() >= MAX_FEATURES_PER_LAYER {
                    return Err(format!(
                        "a layer carries more than {MAX_FEATURES_PER_LAYER} features"
                    ));
                }
                feature_blobs.push(blob);
            }
            (3, 2) => {
                let raw = read_len_bytes(bytes, &mut pos)?;
                if keys.len() >= MAX_TABLE_ENTRIES {
                    return Err(format!(
                        "a layer carries more than {MAX_TABLE_ENTRIES} keys"
                    ));
                }
                if raw.len() > MAX_STRING_BYTES {
                    return Err(format!(
                        "an MVT key is {} bytes; the limit is {MAX_STRING_BYTES}",
                        raw.len()
                    ));
                }
                keys.push(String::from_utf8_lossy(raw).into_owned());
            }
            (4, 2) => {
                let blob = read_len_bytes(bytes, &mut pos)?;
                if values.len() >= MAX_TABLE_ENTRIES {
                    return Err(format!(
                        "a layer carries more than {MAX_TABLE_ENTRIES} values"
                    ));
                }
                values.push(decode_value(blob)?);
            }
            (5, 0) => {
                let raw = read_varint(bytes, &mut pos)?;
                let parsed = u32::try_from(raw)
                    .map_err(|_| "a layer extent exceeds u32".to_string())?;
                if parsed == 0 {
                    return Err("a layer extent of 0 is not addressable".to_string());
                }
                extent = parsed;
            }
            (_, wire) => skip_field(bytes, &mut pos, wire)?,
        }
    }
    if name.is_empty() {
        return Err("an MVT layer carries no name".to_string());
    }
    let mut features = Vec::with_capacity(feature_blobs.len());
    for blob in feature_blobs {
        features.push(decode_feature(blob, &keys, &values)?);
    }
    Ok(MvtLayer {
        name,
        extent,
        features,
    })
}

/// Decodes one **uncompressed** MVT tile into its layers.  Every refusal names the defect (a
/// truncated buffer, an unknown wire type, a cap), so the scanner can record why a tile was not
/// screened instead of treating it as empty water.
pub(crate) fn decode_tile(bytes: &[u8]) -> Result<MvtTile, String> {
    let mut pos = 0usize;
    let mut layers: Vec<MvtLayer> = Vec::new();
    while pos < bytes.len() {
        let (field, wire) = read_tag(bytes, &mut pos)?;
        if field == 3 && wire == 2 {
            if layers.len() >= MAX_LAYERS {
                return Err(format!(
                    "a tile carries more than {MAX_LAYERS} layers"
                ));
            }
            let blob = read_len_bytes(bytes, &mut pos)?;
            layers.push(decode_layer(blob)?);
        } else if field == 3 {
            return Err(format!("a layer field arrived with wire type {wire}"));
        } else {
            skip_field(bytes, &mut pos, wire)?;
        }
    }
    Ok(MvtTile { layers })
}

/// Decodes one MVT tile into the shared Phase 4b contract.
///
/// The wire-format types above stay untouched so the MVT decoder's own tests keep exercising the
/// exact protobuf shape; this adapter is the one place the scanner sees MVT features.
pub(crate) fn decode_chart_tile(bytes: &[u8]) -> Result<DecodedTile, String> {
    let tile = decode_tile(bytes)?;
    let layers = tile
        .layers
        .into_iter()
        .map(|layer| {
            let features = layer
                .features
                .into_iter()
                .map(|feature| {
                    let class = feature.text(&["CLASS", "class"]);
                    let properties = feature
                        .properties
                        .into_iter()
                        .filter_map(|(key, value)| match value {
                            MvtValue::String(text) => Some((key, ChartValue::String(text))),
                            MvtValue::Number(number) => number
                                .is_finite()
                                .then_some((key, ChartValue::Number(number))),
                            MvtValue::Bool(flag) => Some((key, ChartValue::Bool(flag))),
                        })
                        .collect();
                    let geometry = match feature.geometry {
                        MvtGeometry::Points(points) => ChartGeometry::Points(points),
                        MvtGeometry::Lines(lines) => ChartGeometry::Lines(lines),
                        MvtGeometry::Polygons(rings) => ChartGeometry::Polygons(rings),
                        MvtGeometry::Empty => ChartGeometry::Empty,
                    };
                    ChartFeature::new(layer.name.clone(), class, properties, geometry)
                })
                .collect();
            ChartLayer {
                name: layer.name,
                extent: layer.extent,
                features,
            }
        })
        .collect();
    Ok(DecodedTile {
        format: ChartFormat::Mvt,
        layers,
        gaps: Vec::new(),
    })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /* -- a minimal MVT encoder: the tests build real wire bytes, so the decoder is exercised on the
       same encoding a converted archive carries. -- */

    pub(crate) fn varint(mut value: u64, out: &mut Vec<u8>) {
        loop {
            let byte = (value & 0x7f) as u8;
            value >>= 7;
            if value == 0 {
                out.push(byte);
                break;
            }
            out.push(byte | 0x80);
        }
    }

    pub(crate) fn zigzag_encode(value: i32) -> u64 {
        u64::from(((value << 1) ^ (value >> 31)) as u32)
    }

    pub(crate) fn put_tag(field: u32, wire: u32, out: &mut Vec<u8>) {
        varint(u64::from((field << 3) | wire), out);
    }

    pub(crate) fn put_varint_field(field: u32, value: u64, out: &mut Vec<u8>) {
        put_tag(field, 0, out);
        varint(value, out);
    }

    pub(crate) fn put_bytes(field: u32, bytes: &[u8], out: &mut Vec<u8>) {
        put_tag(field, 2, out);
        varint(bytes.len() as u64, out);
        out.extend_from_slice(bytes);
    }

    pub(crate) fn packed(values: &[u32]) -> Vec<u8> {
        let mut out = Vec::new();
        for value in values {
            varint(u64::from(*value), &mut out);
        }
        out
    }

    pub(crate) fn string_value(text: &str) -> Vec<u8> {
        let mut out = Vec::new();
        put_bytes(1, text.as_bytes(), &mut out);
        out
    }

    pub(crate) fn double_value(value: f64) -> Vec<u8> {
        let mut out = Vec::new();
        put_tag(3, 1, &mut out);
        out.extend_from_slice(&value.to_le_bytes());
        out
    }

    pub(crate) fn bool_value(value: bool) -> Vec<u8> {
        let mut out = Vec::new();
        put_varint_field(7, u64::from(value), &mut out);
        out
    }

    pub(crate) fn feature(geometry_type: u32, tags: &[u32], commands: &[u32]) -> Vec<u8> {
        let mut out = Vec::new();
        if !tags.is_empty() {
            put_bytes(2, &packed(tags), &mut out);
        }
        put_varint_field(3, u64::from(geometry_type), &mut out);
        put_bytes(4, &packed(commands), &mut out);
        out
    }

    /// A layer encoded with its **features first** — the MVT wire order that trips an inline decoder.
    pub(crate) fn layer(name: &str, extent: u32, keys: &[&str], values: &[Vec<u8>], features: &[Vec<u8>]) -> Vec<u8> {
        let mut out = Vec::new();
        put_bytes(1, name.as_bytes(), &mut out);
        for blob in features {
            put_bytes(2, blob, &mut out);
        }
        for key in keys {
            put_bytes(3, key.as_bytes(), &mut out);
        }
        for value in values {
            put_bytes(4, value, &mut out);
        }
        put_varint_field(5, u64::from(extent), &mut out);
        out
    }

    pub(crate) fn tile(layers: &[Vec<u8>]) -> Vec<u8> {
        let mut out = Vec::new();
        for blob in layers {
            put_bytes(3, blob, &mut out);
        }
        out
    }

    pub(crate) const MOVE_TO: u32 = 1;
    pub(crate) const LINE_TO: u32 = 2;
    pub(crate) const CLOSE_PATH: u32 = 7;

    pub(crate) fn command(id: u32, count: u32) -> u32 {
        (count << 3) | id
    }

    pub(crate) fn move_to(deltas: &[(i32, i32)]) -> Vec<u32> {
        let mut out = vec![command(MOVE_TO, deltas.len() as u32)];
        for (dx, dy) in deltas {
            out.push(zigzag_encode(*dx) as u32);
            out.push(zigzag_encode(*dy) as u32);
        }
        out
    }

    pub(crate) fn line_to(deltas: &[(i32, i32)]) -> Vec<u32> {
        let mut out = vec![command(LINE_TO, deltas.len() as u32)];
        for (dx, dy) in deltas {
            out.push(zigzag_encode(*dx) as u32);
            out.push(zigzag_encode(*dy) as u32);
        }
        out
    }

    pub(crate) fn close_path() -> Vec<u32> {
        vec![command(CLOSE_PATH, 1)]
    }

    pub(crate) fn geometry(parts: &[Vec<u32>]) -> Vec<u32> {
        parts.iter().flatten().copied().collect()
    }

    #[test]
    fn a_tile_decodes_layers_features_and_numeric_and_text_properties() {
        let soundg = layer(
            "soundg",
            4096,
            &["DEPTH", "DRY", "NOTE"],
            &[double_value(7.5), bool_value(true), string_value("6.4")],
            &[
                feature(1, &[0, 0, 1, 1], &geometry(&[move_to(&[(10, 20)])])),
                feature(1, &[0, 2], &geometry(&[move_to(&[(30, 40)])])),
            ],
        );
        let decoded = decode_tile(&tile(&[soundg])).expect("tile decodes");
        assert_eq!(decoded.layers.len(), 1);
        let layer = decoded.layer("soundg").expect("the soundg layer");
        assert_eq!(layer.extent, 4096);
        assert_eq!(layer.features.len(), 2);

        let first = &layer.features[0];
        assert_eq!(first.numeric(&["depth"]), Some(7.5), "a number reads case-insensitively");
        assert_eq!(first.numeric(&["DEPTH"]), Some(7.5));
        assert_eq!(first.properties.get("DEPTH"), Some(&MvtValue::Number(7.5)));
        assert_eq!(first.properties.get("DRY"), Some(&MvtValue::Bool(true)));
        assert_eq!(first.numeric(&["DRY"]), None, "a bool is never a depth");
        assert_eq!(first.geometry, MvtGeometry::Points(vec![(10, 20)]));

        let second = &layer.features[1];
        assert_eq!(second.numeric(&["depth"]), Some(6.4), "a numeric string reads as a number");
        assert_eq!(second.text(&["depth"]), Some("6.4".to_string()));
        assert_eq!(second.numeric(&["missing"]), None);
        assert!(decoded.layer("depare").is_none());
    }

    #[test]
    fn features_precede_keys_and_values_in_the_wire_order_and_still_decode() {
        // The layer encoder writes the feature blob (field 2) BEFORE the key (3) and value (4)
        // tables — the MVT wire order.  Assert the order, then assert the attributes resolve: an
        // inline decoder would answer `{}` here (`mistakes.md` §19).
        let raw = layer(
            "soundg",
            4096,
            &["DEPTH"],
            &[double_value(9.5)],
            &[feature(1, &[0, 0], &geometry(&[move_to(&[(1, 2)])]))],
        );
        let feature_tag = raw.iter().position(|byte| *byte == 0x12).expect("a features tag");
        let key_tag = raw.iter().position(|byte| *byte == 0x1a).expect("a keys tag");
        // The feature's own geometry field tag is also 0x22; the layer's `values` field is the LAST
        // 0x22 (nothing after it carries that byte), so rposition finds the layer's table.
        let value_tag = raw.iter().rposition(|byte| *byte == 0x22).expect("a values tag");
        assert!(
            feature_tag < key_tag && key_tag < value_tag,
            "the fixture must encode features before keys and values"
        );

        let decoded = decode_tile(&tile(&[raw])).expect("tile decodes");
        let feature = &decoded.layer("soundg").expect("layer").features[0];
        assert_eq!(feature.numeric(&["DEPTH"]), Some(9.5));
        assert_eq!(feature.properties.len(), 1);
    }

    #[test]
    fn polygon_rings_preserve_close_path_semantics_and_holes() {
        // Exterior ring (0,0) → (10,0) → (10,10) → (0,10); hole ring (2,2) → (6,2) → (6,6) →
        // (2,6).  ClosePath closes each ring implicitly — a ring must not repeat its first point.
        let commands = geometry(&[
            move_to(&[(0, 0)]),
            line_to(&[(10, 0), (0, 10), (-10, 0)]),
            close_path(),
            move_to(&[(2, -8)]),
            line_to(&[(4, 0), (0, 4), (-4, 0)]),
            close_path(),
        ]);
        let depare = layer(
            "depare",
            4096,
            &["DRVAL1"],
            &[double_value(5.0)],
            &[feature(3, &[0, 0], &commands)],
        );
        let decoded = decode_tile(&tile(&[depare])).expect("tile decodes");
        let feature = &decoded.layer("depare").expect("layer").features[0];
        assert_eq!(feature.numeric(&["DRVAL1"]), Some(5.0));
        match &feature.geometry {
            MvtGeometry::Polygons(rings) => {
                assert_eq!(rings.len(), 2, "two rings — exterior and hole");
                assert_eq!(rings[0], vec![(0, 0), (10, 0), (10, 10), (0, 10)]);
                assert_eq!(rings[0].len(), 4, "ClosePath must not duplicate the first point");
                assert_eq!(rings[1], vec![(2, 2), (6, 2), (6, 6), (2, 6)]);
            }
            other => panic!("expected polygons, got {other:?}"),
        }
    }

    #[test]
    fn linestrings_keep_their_parts_and_a_multipoint_keeps_every_point() {
        // Cursor starts (0,0): part one to (5,0); the second MoveTo is a DELTA back to (0,10),
        // then LineTo (5,0) reaches (5,10).
        let lines = geometry(&[
            move_to(&[(0, 0)]),
            line_to(&[(5, 0)]),
            move_to(&[(-5, 10)]),
            line_to(&[(5, 0)]),
        ]);
        let depcnt = layer(
            "depcnt",
            4096,
            &["VALDCO"],
            &[double_value(10.0)],
            &[feature(2, &[0, 0], &lines)],
        );
        let decoded = decode_tile(&tile(&[depcnt])).expect("tile decodes");
        let layer_feature = &decoded.layer("depcnt").expect("layer").features[0];
        assert_eq!(layer_feature.numeric(&["VALDCO"]), Some(10.0));
        match &layer_feature.geometry {
            MvtGeometry::Lines(parts) => {
                assert_eq!(parts.len(), 2, "two MoveTo parts stay two parts");
                assert_eq!(parts[0], vec![(0, 0), (5, 0)]);
                assert_eq!(parts[1], vec![(0, 10), (5, 10)]);
            }
            other => panic!("expected lines, got {other:?}"),
        }

        // A single MoveTo with two point pairs is a multi-point feature.
        let points = feature(1, &[], &geometry(&[move_to(&[(3, 4), (5, 6)])]));
        let trk = layer("soundg", 4096, &[], &[], &[points]);
        let decoded = decode_tile(&tile(&[trk])).expect("tile decodes");
        assert_eq!(
            decoded.layer("soundg").expect("layer").features[0].geometry,
            MvtGeometry::Points(vec![(3, 4), (8, 10)])
        );
    }

    #[test]
    fn out_of_range_tags_are_skipped_and_a_short_ring_is_dropped() {
        // Tags: (key0=DEPTH, val0=3.0), (key7 missing → skipped), one trailing odd tag ignored.
        let tagged = layer(
            "soundg",
            4096,
            &["DEPTH"],
            &[double_value(3.0)],
            &[feature(1, &[0, 0, 7, 9, 1], &geometry(&[move_to(&[(1, 1)])]))],
        );
        let decoded = decode_tile(&tile(&[tagged])).expect("tile decodes");
        let hit = &decoded.layer("soundg").expect("layer").features[0];
        assert_eq!(hit.numeric(&["DEPTH"]), Some(3.0));
        assert_eq!(hit.properties.len(), 1);

        // A polygon ring with only two points cannot enclose an area — the feature reads as Empty
        // rather than a degenerate ring a point test would silently reject.
        let sliver = layer(
            "depare",
            4096,
            &["DRVAL1"],
            &[double_value(5.0)],
            &[feature(
                3,
                &[0, 0],
                &geometry(&[move_to(&[(0, 0)]), line_to(&[(4, 0)]), close_path()]),
            )],
        );
        let decoded = decode_tile(&tile(&[sliver])).expect("tile decodes");
        assert_eq!(
            decoded.layer("depare").expect("layer").features[0].geometry,
            MvtGeometry::Empty
        );
    }

    #[test]
    fn hard_caps_malformed_buffers_and_unknown_fields_refuse_with_a_reason() {
        // Hard cap: one layer more than the decoder allows.
        let empty = layer("a", 4096, &[], &[], &[]);
        let mut many_layers = Vec::new();
        for _ in 0..=MAX_LAYERS {
            put_bytes(3, &empty, &mut many_layers);
        }
        let err = decode_tile(&many_layers).expect_err("layer cap");
        assert!(err.contains("more than 64 layers"), "{err}");

        // Hard cap: a string value over the byte limit.
        let long = "x".repeat(MAX_STRING_BYTES + 1);
        let big = layer("s", 4096, &[], &[string_value(&long)], &[]);
        let err = decode_tile(&tile(&[big])).expect_err("string cap");
        assert!(err.contains("limit is 4096"), "{err}");

        // Truncated varint (field 3, wire 2, length varint with the continuation bit set at EOF).
        let err = decode_tile(&[0x1a, 0x80]).expect_err("truncated varint");
        assert!(err.contains("varint runs past the end"), "{err}");

        // Unknown wire type on the layer field.
        let err = decode_tile(&[0x1b]).expect_err("wire type");
        assert!(err.contains("wire type 3"), "{err}");

        // A field the decoder does not read is skipped by wire type (here a varint field 99).
        let mut skipped = Vec::new();
        put_varint_field(99, 7, &mut skipped);
        let ok = layer(
            "s",
            4096,
            &[],
            &[],
            &[feature(1, &[], &geometry(&[move_to(&[(0, 0)])]))],
        );
        put_bytes(3, &ok, &mut skipped);
        assert_eq!(decode_tile(&skipped).expect("skips unknown fields").layers.len(), 1);

        // An unknown geometry command, a geometry that runs past its parameters, and a point
        // feature carrying a LineTo.
        let bad_commands = vec![command(5, 1), 0, 0];
        let bad = layer("s", 4096, &[], &[], &[feature(1, &[], &bad_commands)]);
        let err = decode_tile(&tile(&[bad])).expect_err("unknown command");
        assert!(err.contains("geometry command 5"), "{err}");

        let short = layer("s", 4096, &[], &[], &[feature(1, &[], &[command(MOVE_TO, 1), 0])]);
        let err = decode_tile(&tile(&[short])).expect_err("short geometry");
        assert!(err.contains("runs past its parameters"), "{err}");

        let point_line = layer(
            "s",
            4096,
            &[],
            &[],
            &[feature(1, &[], &geometry(&[move_to(&[(0, 0)]), line_to(&[(1, 1)])]))],
        );
        let err = decode_tile(&tile(&[point_line])).expect_err("point LineTo");
        assert!(err.contains("carries a LineTo"), "{err}");

        // A layer with no name, a value with no value field, and a zero extent.
        let nameless = layer("", 4096, &[], &[], &[]);
        let err = decode_tile(&tile(&[nameless])).expect_err("nameless layer");
        assert!(err.contains("carries no name"), "{err}");
        let err = decode_value(&[]).expect_err("empty value");
        assert!(err.contains("no value field"), "{err}");
        let zero_extent = layer("s", 0, &[], &[], &[]);
        let err = decode_tile(&tile(&[zero_extent])).expect_err("zero extent");
        assert!(err.contains("extent of 0"), "{err}");

        // An unknown geometry type decodes as Empty — never a panic.
        let untyped = layer(
            "s",
            4096,
            &[],
            &[],
            &[feature(9, &[], &geometry(&[move_to(&[(0, 0)])]))],
        );
        let decoded = decode_tile(&tile(&[untyped])).expect("unknown type reads Empty");
        assert_eq!(
            decoded.layer("s").expect("layer").features[0].geometry,
            MvtGeometry::Empty
        );
    }
}








