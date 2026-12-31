// src-tauri/src/mlt.rs
// Pure Rust MapLibre Tile (MLT) decoder for the Phase 4b chart screen.
//
// MLT is not protobuf: a tile is a sequence of length-prefixed blocks, a tag-1 block carries
// embedded layer metadata plus columnar feature streams.  This decoder reads the surface the
// scanner needs (layer name/extent, geometry, class, s57 and the numeric depth fields) and skips
// every other column by its declared stream lengths.  Guardrails mirror `mvt.rs`: caps refuse with
// a sentence, no production path unwraps, and a layer that meets an unsupported encoding or a
// damaged stream is dropped whole with a `DecodeGap`, never returned as a partial feature table.
//
// Measured corpus (331 installed MLT archives, one tile each): FlatGeometryVector /
// ConstGeometryVector, string dictionary/plain, int32/float/double flat/const.  FSST strings and
// GPU/tessellated geometry are recognised and refused explicitly.

use std::collections::BTreeMap;

use crate::chart_feature::{
    ChartFeature, ChartFormat, ChartGeometry, ChartLayer, ChartValue, DecodeGap, DecodeGapKind,
    DecodedTile,
};

pub(crate) const MAX_MLT_BLOCKS: usize = 64;
pub(crate) const MAX_MLT_FEATURES: usize = 20_000;
pub(crate) const MAX_MLT_GEOMETRY_POINTS: usize = 50_000;
pub(crate) const MAX_MLT_STRING_BYTES: usize = 4_096;
pub(crate) const MAX_MLT_COLUMNS: usize = 256;
pub(crate) const MAX_MLT_STREAMS: usize = 32;
pub(crate) const MAX_MLT_STREAM_VALUES: usize = 2_000_000;
pub(crate) const MAX_MLT_TILE_BYTES: usize = 16 * 1024 * 1024;

const FASTPFOR_PAGE_SIZE: usize = 65_536;
const FASTPFOR_BLOCK_SIZE: usize = 256;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum MltErrorKind {
    FormatUnsupported,
    Malformed,
    Cap,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct MltError {
    pub kind: MltErrorKind,
    pub reason: String,
}

impl MltError {
    fn format(reason: impl Into<String>) -> Self {
        Self { kind: MltErrorKind::FormatUnsupported, reason: reason.into() }
    }
    fn malformed(reason: impl Into<String>) -> Self {
        Self { kind: MltErrorKind::Malformed, reason: reason.into() }
    }
    fn cap(reason: impl Into<String>) -> Self {
        Self { kind: MltErrorKind::Cap, reason: reason.into() }
    }
}

struct Reader<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn new(bytes: &'a [u8]) -> Self {
        Self { bytes, pos: 0 }
    }
    fn remaining(&self) -> usize {
        self.bytes.len().saturating_sub(self.pos)
    }
    fn read_u8(&mut self) -> Result<u8, MltError> {
        let byte = *self.bytes.get(self.pos)
            .ok_or_else(|| MltError::malformed("an MLT field runs past the end of the block"))?;
        self.pos += 1;
        Ok(byte)
    }
    fn read_varint(&mut self) -> Result<u64, MltError> {
        let mut value: u64 = 0;
        let mut shift: u32 = 0;
        for index in 0..10 {
            let byte = self.read_u8()?;
            if index == 9 && byte > 1 {
                return Err(MltError::malformed("an MLT varint exceeds u64"));
            }
            value |= u64::from(byte & 0x7f) << shift;
            if byte & 0x80 == 0 {
                return Ok(value);
            }
            shift += 7;
        }
        Err(MltError::malformed("an MLT varint is longer than 10 bytes"))
    }
    fn read_usize(&mut self) -> Result<usize, MltError> {
        usize::try_from(self.read_varint()?)
            .map_err(|_| MltError::malformed("an MLT varint exceeds the platform usize"))
    }
    fn read_bytes(&mut self, length: usize) -> Result<&'a [u8], MltError> {
        let end = self.pos.checked_add(length)
            .ok_or_else(|| MltError::malformed("an MLT length overflows the block position"))?;
        let slice = self.bytes.get(self.pos..end)
            .ok_or_else(|| MltError::malformed("a length-delimited MLT field runs past the block"))?;
        self.pos = end;
        Ok(slice)
    }
    fn read_string(&mut self) -> Result<String, MltError> {
        let length = self.read_usize()?;
        if length > MAX_MLT_STRING_BYTES {
            return Err(MltError::cap(format!(
                "an MLT string is {length} bytes; the limit is {MAX_MLT_STRING_BYTES}"
            )));
        }
        Ok(String::from_utf8_lossy(self.read_bytes(length)?).into_owned())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct StreamMeta {
    phys: u8,
    sub: u8,
    llt1: u8,
    llt2: u8,
    plt: u8,
    num_values: usize,
    byte_length: usize,
    decompressed_count: usize,
    runs: usize,
    num_rle_values: usize,
    num_bits: u32,
    coordinate_shift: i32,
}

const PHYS_PRESENT: u8 = 0;
const PHYS_DATA: u8 = 1;
const PHYS_OFFSET: u8 = 2;
const PHYS_LENGTH: u8 = 3;
const LLT_NONE: u8 = 0;
const LLT_DELTA: u8 = 1;
const LLT_COMPONENTWISE_DELTA: u8 = 2;
const LLT_RLE: u8 = 3;
const LLT_MORTON: u8 = 4;
const PLT_NONE: u8 = 0;
const PLT_FAST_PFOR: u8 = 1;
const PLT_VARINT: u8 = 2;
const DICT_NONE: u8 = 0;
const DICT_SINGLE: u8 = 1;
const DICT_SHARED: u8 = 2;
const DICT_VERTEX: u8 = 3;
const DICT_MORTON: u8 = 4;
const DICT_FSST: u8 = 5;
const OFFSET_VERTEX: u8 = 0;
const OFFSET_INDEX: u8 = 1;
const LENGTH_VAR_BINARY: u8 = 0;
const LENGTH_GEOMETRIES: u8 = 1;
const LENGTH_PARTS: u8 = 2;
const LENGTH_RINGS: u8 = 3;
const LENGTH_TRIANGLES: u8 = 4;
const LENGTH_SYMBOL: u8 = 5;
const LENGTH_DICTIONARY: u8 = 6;

fn read_stream_meta(reader: &mut Reader<'_>) -> Result<StreamMeta, MltError> {
    let stream_type = reader.read_u8()?;
    let phys = stream_type >> 4;
    let sub = stream_type & 0x0f;
    if phys > PHYS_LENGTH {
        return Err(MltError::malformed(format!(
            "an MLT stream has unknown physical type {phys}"
        )));
    }
    let encodings = reader.read_u8()?;
    let llt1 = encodings >> 5;
    let llt2 = (encodings >> 2) & 0x7;
    let plt = encodings & 0x3;
    if llt1 > LLT_MORTON || llt2 > LLT_MORTON || plt > PLT_VARINT {
        return Err(MltError::malformed(format!(
            "an MLT stream has an unknown encoding tuple ({llt1}, {llt2}, {plt})"
        )));
    }
    let num_values = reader.read_usize()?;
    let byte_length = reader.read_usize()?;
    if num_values > MAX_MLT_STREAM_VALUES {
        return Err(MltError::cap(format!(
            "an MLT stream declares {num_values} values; the limit is {MAX_MLT_STREAM_VALUES}"
        )));
    }
    let mut meta = StreamMeta {
        phys,
        sub,
        llt1,
        llt2,
        plt,
        num_values,
        byte_length,
        decompressed_count: num_values,
        runs: 0,
        num_rle_values: num_values,
        num_bits: 0,
        coordinate_shift: 0,
    };
    if llt1 == LLT_MORTON {
        meta.num_bits = u32::try_from(reader.read_varint()?)
            .map_err(|_| MltError::malformed("an MLT Morton bit count exceeds u32"))?;
        let shift = i64::try_from(reader.read_varint()?)
            .map_err(|_| MltError::malformed("an MLT Morton shift exceeds i64"))?;
        meta.coordinate_shift = i32::try_from(shift)
            .map_err(|_| MltError::malformed("an MLT Morton shift exceeds i32"))?;
    } else if (llt1 == LLT_RLE || llt2 == LLT_RLE) && plt != PLT_NONE {
        meta.runs = reader.read_usize()?;
        meta.num_rle_values = reader.read_usize()?;
        meta.decompressed_count = meta.num_rle_values;
    }
    Ok(meta)
}

fn take_stream<'a>(reader: &mut Reader<'a>) -> Result<(StreamMeta, &'a [u8]), MltError> {
    let meta = read_stream_meta(reader)?;
    let payload = reader.read_bytes(meta.byte_length)?;
    Ok((meta, payload))
}

fn take_stream_vec(reader: &mut Reader<'_>) -> Result<(StreamMeta, Vec<u8>), MltError> {
    let (meta, payload) = take_stream(reader)?;
    Ok((meta, payload.to_vec()))
}


/* -------------------------------------------------------------- integer codecs -- */

fn zigzag_i32(value: u32) -> i32 {
    ((value >> 1) as i32) ^ -((value & 1) as i32)
}

fn read_varint_u32_slice(bytes: &[u8], pos: &mut usize) -> Result<u32, MltError> {
    let mut value: u64 = 0;
    for index in 0..5 {
        let byte = *bytes
            .get(*pos)
            .ok_or_else(|| MltError::malformed("an MLT varint runs past the stream"))?;
        *pos += 1;
        value |= u64::from(byte & 0x7f) << (7 * index);
        if byte & 0x80 == 0 {
            return u32::try_from(value)
                .map_err(|_| MltError::malformed("an MLT varint exceeds u32"));
        }
    }
    Err(MltError::malformed("an MLT u32 varint is longer than 5 bytes"))
}

fn decode_varint_values(bytes: &[u8], count: usize) -> Result<Vec<u32>, MltError> {
    let mut pos = 0usize;
    let mut values = Vec::with_capacity(count.min(MAX_MLT_STREAM_VALUES));
    for _ in 0..count {
        values.push(read_varint_u32_slice(bytes, &mut pos)?);
    }
    Ok(values)
}

fn decode_uint32_le(bytes: &[u8], count: usize) -> Result<Vec<u32>, MltError> {
    let needed = count
        .checked_mul(4)
        .ok_or_else(|| MltError::cap("an MLT uint32 stream length overflows"))?;
    if bytes.len() < needed {
        return Err(MltError::malformed("an MLT uint32 stream runs past its payload"));
    }
    let mut values = Vec::with_capacity(count);
    for index in 0..count {
        let base = index * 4;
        values.push(u32::from_le_bytes([
            bytes[base],
            bytes[base + 1],
            bytes[base + 2],
            bytes[base + 3],
        ]));
    }
    Ok(values)
}

fn decode_float_le(bytes: &[u8], count: usize) -> Result<Vec<f64>, MltError> {
    let needed = count
        .checked_mul(4)
        .ok_or_else(|| MltError::cap("an MLT float stream length overflows"))?;
    if bytes.len() < needed {
        return Err(MltError::malformed("an MLT float stream runs past its payload"));
    }
    let mut values = Vec::with_capacity(count);
    for index in 0..count {
        let base = index * 4;
        let value = f32::from_le_bytes([
            bytes[base],
            bytes[base + 1],
            bytes[base + 2],
            bytes[base + 3],
        ]);
        values.push(f64::from(value));
    }
    Ok(values)
}

fn decode_double_le(bytes: &[u8], count: usize) -> Result<Vec<f64>, MltError> {
    let needed = count
        .checked_mul(8)
        .ok_or_else(|| MltError::cap("an MLT double stream length overflows"))?;
    if bytes.len() < needed {
        return Err(MltError::malformed("an MLT double stream runs past its payload"));
    }
    let mut values = Vec::with_capacity(count);
    for index in 0..count {
        let base = index * 8;
        let mut raw = [0u8; 8];
        raw.copy_from_slice(&bytes[base..base + 8]);
        values.push(f64::from_le_bytes(raw));
    }
    Ok(values)
}

fn inverse_delta(values: &mut [u32]) {
    let mut previous = 0u32;
    for value in values.iter_mut() {
        *value = value.wrapping_add(previous);
        previous = *value;
    }
}

fn fast_inverse_delta(values: &mut [u32]) {
    if values.is_empty() {
        return;
    }
    let mut previous = values[0];
    for value in values.iter_mut().skip(1) {
        *value = value.wrapping_add(previous);
        previous = *value;
    }
}

fn zigzag_delta_i32(values: &[u32]) -> Vec<i32> {
    let mut decoded = Vec::with_capacity(values.len());
    let mut previous = 0i32;
    for (index, value) in values.iter().enumerate() {
        let delta = zigzag_i32(*value);
        previous = if index == 0 {
            delta
        } else {
            previous.wrapping_add(delta)
        };
        decoded.push(previous);
    }
    decoded
}

fn unsigned_zigzag_delta_i32(values: &[u32]) -> Vec<u32> {
    let mut decoded = Vec::with_capacity(values.len());
    let mut previous = 0u32;
    for (index, value) in values.iter().enumerate() {
        let delta = zigzag_i32(*value) as u32;
        previous = if index == 0 {
            delta
        } else {
            previous.wrapping_add(delta)
        };
        decoded.push(previous);
    }
    decoded
}

fn componentwise_delta_i32(values: &[u32]) -> Vec<i32> {
    let mut decoded = Vec::with_capacity(values.len());
    if values.len() < 2 {
        return values.iter().map(|value| zigzag_i32(*value)).collect();
    }
    decoded.push(zigzag_i32(values[0]));
    decoded.push(zigzag_i32(values[1]));
    let mut index = 2usize;
    while index + 1 < values.len() {
        let x = decoded[index - 2].wrapping_add(zigzag_i32(values[index]));
        let y = decoded[index - 1].wrapping_add(zigzag_i32(values[index + 1]));
        decoded.push(x);
        decoded.push(y);
        index += 2;
    }
    decoded
}

fn componentwise_delta_u32(values: &[u32]) -> Vec<u32> {
    componentwise_delta_i32(values)
        .into_iter()
        .map(|value| value as u32)
        .collect()
}


fn unsigned_rle(values: &[u32], runs: usize, total: usize) -> Result<Vec<u32>, MltError> {
    if runs == 0 || runs.saturating_mul(2) > values.len() {
        return Err(MltError::malformed("an MLT RLE stream has invalid run metadata"));
    }
    if total > MAX_MLT_STREAM_VALUES {
        return Err(MltError::cap("an MLT RLE stream expands past the value cap"));
    }
    let mut decoded = Vec::with_capacity(total);
    for index in 0..runs {
        let length = values[index] as usize;
        let value = values[index + runs];
        if decoded.len().saturating_add(length) > MAX_MLT_STREAM_VALUES {
            return Err(MltError::cap("an MLT RLE run expands past the value cap"));
        }
        decoded.extend(std::iter::repeat(value).take(length));
    }
    Ok(decoded)
}

fn zigzag_rle_i32(values: &[u32], runs: usize, total: usize) -> Result<Vec<i32>, MltError> {
    let raw = unsigned_rle(values, runs, total)?;
    Ok(raw.into_iter().map(zigzag_i32).collect())
}

fn delta_rle_i32(values: &[u32], runs: usize, total: usize) -> Result<Vec<i32>, MltError> {
    if runs == 0 || runs.saturating_mul(2) > values.len() {
        return Err(MltError::malformed("an MLT delta-RLE stream has invalid run metadata"));
    }
    let mut decoded = Vec::with_capacity(total.min(MAX_MLT_STREAM_VALUES));
    let mut previous = 0i32;
    for index in 0..runs {
        let length = values[index] as usize;
        let delta = zigzag_i32(values[index + runs]);
        if decoded.len().saturating_add(length) > MAX_MLT_STREAM_VALUES {
            return Err(MltError::cap("an MLT delta-RLE run expands past the value cap"));
        }
        for _ in 0..length {
            previous = previous.wrapping_add(delta);
            decoded.push(previous);
        }
    }
    Ok(decoded)
}

fn zigzag_rle_delta_i32(values: &[u32], runs: usize, total: usize) -> Result<Vec<u32>, MltError> {
    let mut decoded = Vec::with_capacity(total.min(MAX_MLT_STREAM_VALUES).saturating_add(1));
    decoded.push(0u32);
    let mut previous = 0i32;
    for index in 0..runs {
        if index * 2 + 1 >= values.len() {
            return Err(MltError::malformed("an MLT RLE-delta stream is truncated"));
        }
        let length = values[index] as usize;
        let delta = zigzag_i32(values[runs + index]);
        if decoded.len().saturating_add(length) > MAX_MLT_STREAM_VALUES {
            return Err(MltError::cap("an MLT RLE-delta run expands past the value cap"));
        }
        for _ in 0..length {
            previous = previous.wrapping_add(delta);
            decoded.push(previous as u32);
        }
    }
    Ok(decoded)
}

fn rle_delta_i32(values: &[u32], runs: usize, total: usize) -> Result<Vec<u32>, MltError> {
    let mut decoded = Vec::with_capacity(total.min(MAX_MLT_STREAM_VALUES).saturating_add(1));
    decoded.push(0u32);
    let mut previous = 0i32;
    for index in 0..runs {
        if index * 2 + 1 >= values.len() {
            return Err(MltError::malformed("an MLT RLE-delta stream is truncated"));
        }
        let length = values[index] as usize;
        let value = values[runs + index] as i32;
        if decoded.len().saturating_add(length) > MAX_MLT_STREAM_VALUES {
            return Err(MltError::cap("an MLT RLE-delta run expands past the value cap"));
        }
        for _ in 0..length {
            previous = previous.wrapping_add(value);
            decoded.push(previous as u32);
        }
    }
    Ok(decoded)
}


fn delta_of_delta_i32(values: &[u32]) -> Vec<u32> {
    let mut decoded = Vec::with_capacity(values.len() + 1);
    decoded.push(0u32);
    if values.is_empty() {
        return decoded;
    }
    let first = zigzag_i32(values[0]);
    decoded.push(first as u32);
    let mut delta_sum = first;
    for value in values.iter().skip(1) {
        delta_sum = delta_sum.wrapping_add(zigzag_i32(*value));
        let previous = *decoded.last().unwrap_or(&0) as i32;
        decoded.push(previous.wrapping_add(delta_sum) as u32);
    }
    decoded
}

fn length_stream_to_offsets(meta: &StreamMeta, values: Vec<u32>) -> Result<Vec<u32>, MltError> {
    match (meta.llt1, meta.llt2) {
        (LLT_DELTA, LLT_NONE) => Ok(delta_of_delta_i32(&values)),
        (LLT_RLE, LLT_NONE) => rle_delta_i32(&values, meta.runs, meta.num_rle_values),
        (LLT_NONE, LLT_NONE) => {
            let mut offsets = values;
            inverse_delta(&mut offsets);
            let mut result = Vec::with_capacity(offsets.len() + 1);
            result.push(0u32);
            result.extend(offsets);
            Ok(result)
        }
        (LLT_DELTA, LLT_RLE) => {
            let mut decoded = zigzag_rle_delta_i32(&values, meta.runs, meta.num_rle_values)?;
            fast_inverse_delta(&mut decoded);
            Ok(decoded)
        }
        _ => Err(MltError::malformed(
            "an MLT length stream uses an unsupported logical combination",
        )),
    }
}

fn decode_boolean_rle(
    bytes: &[u8],
    num_booleans: usize,
    byte_length: usize,
) -> Result<Vec<u8>, MltError> {
    if byte_length > bytes.len() {
        return Err(MltError::malformed("an MLT boolean stream runs past its payload"));
    }
    let num_bytes = num_booleans.saturating_add(7) / 8;
    if num_bytes > MAX_MLT_STREAM_VALUES {
        return Err(MltError::cap("an MLT boolean stream is too large"));
    }
    let mut values = vec![0u8; num_bytes];
    let mut pos = 0usize;
    let mut offset = 0usize;
    while offset < num_bytes && pos < byte_length {
        let header = bytes[pos];
        pos += 1;
        if header <= 0x7f {
            if pos >= byte_length {
                return Err(MltError::malformed("an MLT boolean RLE run is truncated"));
            }
            let run = usize::from(header) + 3;
            let value = bytes[pos];
            pos += 1;
            let end = (offset + run).min(num_bytes);
            values[offset..end].fill(value);
            offset = end;
        } else {
            let literals = 256 - usize::from(header);
            for _ in 0..literals {
                if offset >= num_bytes {
                    break;
                }
                if pos >= byte_length {
                    return Err(MltError::malformed(
                        "an MLT boolean RLE literal run is truncated",
                    ));
                }
                values[offset] = bytes[pos];
                pos += 1;
                offset += 1;
            }
        }
    }
    if offset < num_bytes {
        return Err(MltError::malformed(
            "an MLT boolean RLE stream ended before the declared values",
        ));
    }
    Ok(values)
}

fn bit_set(bits: &[u8], index: usize) -> bool {
    bits.get(index / 8)
        .map(|byte| (byte >> (index % 8)) & 1 == 1)
        .unwrap_or(false)
}

fn unpack_nullable<T: Clone>(
    compact: &[T],
    present: Option<&[u8]>,
    size: usize,
    default: T,
) -> Result<Vec<T>, MltError> {
    match present {
        None => Ok(compact.to_vec()),
        Some(bits) => {
            let mut result = Vec::with_capacity(size);
            let mut counter = 0usize;
            for index in 0..size {
                if bit_set(bits, index) {
                    let value = compact
                        .get(counter)
                        .ok_or_else(|| MltError::malformed("a nullable MLT column is short"))?;
                    result.push(value.clone());
                    counter += 1;
                } else {
                    result.push(default.clone());
                }
            }
            Ok(result)
        }
    }
}


/* --------------------------------------------------------------- FastPFOR -- */

fn decode_fastpfor(payload: &[u8], num_values: usize) -> Result<Vec<u32>, MltError> {
    if payload.len() % 4 != 0 {
        return Err(MltError::malformed(
            "FastPFOR payload length is not a multiple of four bytes",
        ));
    }
    if num_values == 0 {
        return Ok(Vec::new());
    }
    if num_values > payload.len().saturating_mul(4_096) {
        return Err(MltError::cap("FastPFOR value count exceeds the payload bound"));
    }
    let mut words = Vec::with_capacity(payload.len() / 4);
    for chunk in payload.chunks_exact(4) {
        words.push(u32::from_be_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]));
    }
    decode_fastpfor_words(&words, num_values)
}

fn decode_fastpfor_words(words: &[u32], num_values: usize) -> Result<Vec<u32>, MltError> {
    let aligned = num_values - (num_values % FASTPFOR_BLOCK_SIZE);
    if words.is_empty() {
        return Ok(vec![0u32; num_values]);
    }
    if words[0] as usize != aligned {
        return Err(MltError::malformed(format!(
            "FastPFOR alignedLength {} does not match {} values",
            words[0], num_values
        )));
    }
    let mut out = vec![0u32; num_values];
    let mut in_pos = 1usize;
    let mut out_pos = 0usize;
    while out_pos < aligned {
        let this_size = FASTPFOR_PAGE_SIZE.min(aligned - out_pos);
        let next = decode_fastpfor_page(words, &mut out, in_pos, out_pos, this_size)?;
        if next <= in_pos {
            return Err(MltError::malformed("FastPFOR page consumed no input"));
        }
        in_pos = next;
        out_pos += this_size;
    }
    decode_fastpfor_vbyte(words, in_pos, &mut out, aligned, num_values - aligned)?;
    Ok(out)
}

fn decode_fastpfor_page(
    words: &[u32],
    out: &mut [u32],
    in_pos: usize,
    out_pos: usize,
    this_size: usize,
) -> Result<usize, MltError> {
    if in_pos >= words.len() {
        return Err(MltError::malformed("FastPFOR page starts past the encoded words"));
    }
    let where_meta = words[in_pos] as i32;
    if where_meta <= 0 || in_pos.saturating_add(where_meta as usize) >= words.len() {
        return Err(MltError::malformed(format!(
            "FastPFOR invalid whereMeta {where_meta}"
        )));
    }
    let packed_start = in_pos + 1;
    let packed_end = in_pos + where_meta as usize;
    let byte_size = words[packed_end] as usize;
    let meta_ints = byte_size
        .checked_add(3)
        .ok_or_else(|| MltError::cap("a FastPFOR byte container length overflows"))?
        / 4;
    let byte_start = packed_end + 1;
    let bitmap_pos = byte_start.saturating_add(meta_ints);
    if bitmap_pos >= words.len() {
        return Err(MltError::malformed("FastPFOR byte container runs past the encoded words"));
    }
    let mut byte_container = vec![0u8; byte_size];
    for index in 0..meta_ints {
        let word = words[byte_start + index];
        for byte in 0..4 {
            let position = index * 4 + byte;
            if position < byte_size {
                byte_container[position] = ((word >> (byte * 8)) & 0xff) as u8;
            }
        }
    }
    let mut exception_streams = vec![Vec::new(); 33];
    let mut exception_sizes = vec![0usize; 33];
    let in_except = unpack_exception_streams(
        words,
        bitmap_pos,
        &mut exception_streams,
        &mut exception_sizes,
    )?;
    let blocks = this_size / FASTPFOR_BLOCK_SIZE;
    let mut byte_pos = 0usize;
    let mut tmp_in = packed_start;
    let mut exception_pointers = vec![0usize; 33];


    for run in 0..blocks {
        let header = byte_container.get(byte_pos..byte_pos + 2).ok_or_else(|| {
            MltError::malformed("FastPFOR block header runs past the byte container")
        })?;
        byte_pos += 2;
        let bit_width = u32::from(header[0]);
        let exception_count = usize::from(header[1]);
        if bit_width > 32 {
            return Err(MltError::malformed(format!(
                "FastPFOR block bit width {bit_width} exceeds 32"
            )));
        }
        let block_out = out_pos + run * FASTPFOR_BLOCK_SIZE;
        if bit_width == 0 {
            out[block_out..block_out + FASTPFOR_BLOCK_SIZE].fill(0);
        } else if bit_width == 32 {
            if tmp_in + FASTPFOR_BLOCK_SIZE > words.len() {
                return Err(MltError::malformed("FastPFOR packed block runs past the words"));
            }
            out[block_out..block_out + FASTPFOR_BLOCK_SIZE]
                .copy_from_slice(&words[tmp_in..tmp_in + FASTPFOR_BLOCK_SIZE]);
            tmp_in += FASTPFOR_BLOCK_SIZE;
        } else {
            for index in 0..FASTPFOR_BLOCK_SIZE {
                out[block_out + index] =
                    read_bits(words, tmp_in, index as usize * bit_width as usize, bit_width)?;
            }
            tmp_in += (FASTPFOR_BLOCK_SIZE * bit_width as usize) / 32;
        }
        if exception_count > 0 {
            let max_bits = *byte_container.get(byte_pos).ok_or_else(|| {
                MltError::malformed("FastPFOR exception header runs past the byte container")
            })?;
            byte_pos += 1;
            let max_bits = u32::from(max_bits);
            if max_bits < bit_width || max_bits > 32 {
                return Err(MltError::malformed(format!(
                    "FastPFOR invalid maxBits {max_bits} for bit width {bit_width}"
                )));
            }
            let exception_bit_width = (max_bits - bit_width) as usize;
            if exception_bit_width == 0 || exception_bit_width > 32 {
                return Err(MltError::malformed("FastPFOR invalid exception bit width"));
            }
            if byte_pos + exception_count > byte_container.len() {
                return Err(MltError::malformed(
                    "FastPFOR exception positions run past the byte container",
                ));
            }
            let stream = exception_streams
                .get(exception_bit_width)
                .ok_or_else(|| MltError::malformed("FastPFOR exception stream is missing"))?;
            let size = exception_sizes[exception_bit_width];
            let pointer = exception_pointers[exception_bit_width];
            if pointer + exception_count > size {
                return Err(MltError::malformed("FastPFOR exception stream overflow"));
            }
            for k in 0..exception_count {
                let position = usize::from(byte_container[byte_pos]);
                byte_pos += 1;
                let value = stream[pointer + k];
                if position >= FASTPFOR_BLOCK_SIZE {
                    return Err(MltError::malformed("FastPFOR exception position exceeds block"));
                }
                out[block_out + position] |= value << bit_width;
            }
            exception_pointers[exception_bit_width] = pointer + exception_count;
        }
    }
    if tmp_in != packed_end {
        return Err(MltError::malformed(format!(
            "FastPFOR packed region ended at {tmp_in}, expected {packed_end}"
        )));
    }
    Ok(in_except)
}


fn read_bits(
    words: &[u32],
    base_word: usize,
    bit_position: usize,
    width: u32,
) -> Result<u32, MltError> {
    if width == 0 {
        return Ok(0);
    }
    if width > 32 {
        return Err(MltError::malformed("FastPFOR bit width exceeds 32"));
    }
    let word_index = base_word + bit_position / 32;
    let offset = (bit_position % 32) as u32;
    let word = *words
        .get(word_index)
        .ok_or_else(|| MltError::malformed("FastPFOR bit stream runs past the words"))?;
    let mask = if width == 32 { u32::MAX } else { (1u32 << width) - 1 };
    if offset + width <= 32 {
        return Ok((word >> offset) & mask);
    }
    let low_bits = 32 - offset;
    let low = word >> offset;
    let next = *words
        .get(word_index + 1)
        .ok_or_else(|| MltError::malformed("FastPFOR bit stream crosses past the words"))?;
    let high = next & ((1u32 << (width - low_bits)) - 1);
    Ok((low | (high << low_bits)) & mask)
}

fn unpack_exception_streams(
    words: &[u32],
    in_except: usize,
    streams: &mut [Vec<u32>],
    sizes: &mut [usize],
) -> Result<usize, MltError> {
    let bitmap = *words
        .get(in_except)
        .ok_or_else(|| MltError::malformed("FastPFOR exception bitmap is missing"))?;
    let mut index = in_except + 1;
    for bit_width in 2usize..=32 {
        if (bitmap >> (bit_width - 1)) & 1 == 0 {
            continue;
        }
        let size = *words
            .get(index)
            .ok_or_else(|| MltError::malformed("FastPFOR exception stream header is missing"))?
            as usize;
        index += 1;
        if size > FASTPFOR_PAGE_SIZE {
            return Err(MltError::cap("FastPFOR exception stream exceeds the page size"));
        }
        let words_needed = (size.saturating_mul(bit_width) + 31) / 32;
        if index.saturating_add(words_needed) > words.len() {
            return Err(MltError::malformed("FastPFOR exception stream runs past the words"));
        }
        let mut stream = vec![0u32; size];
        for value_index in 0..size {
            stream[value_index] =
                read_bits(words, index, value_index * bit_width, bit_width as u32)?;
        }
        sizes[bit_width] = size;
        streams[bit_width] = stream;
        index += words_needed;
    }
    Ok(index)
}

fn decode_fastpfor_vbyte(
    words: &[u32],
    in_pos: usize,
    out: &mut [u32],
    out_pos: usize,
    expected: usize,
) -> Result<(), MltError> {
    let mut count = 0usize;
    let mut accumulator: u32 = 0;
    let mut shift = 0u32;
    for word in words.iter().skip(in_pos) {
        for byte_offset in (0..32).step_by(8) {
            let byte = ((word >> byte_offset) & 0xff) as u32;
            accumulator |= (byte & 0x7f).wrapping_shl(shift);
            if byte & 0x80 != 0 {
                if count < expected {
                    out[out_pos + count] = accumulator;
                }
                count += 1;
                accumulator = 0;
                shift = 0;
            } else {
                shift += 7;
                if shift > 28 {
                    return Err(MltError::malformed("FastPFOR VByte value is unterminated"));
                }
            }
        }
    }
    if count < expected {
        return Err(MltError::malformed(format!(
            "FastPFOR VByte tail holds {count} values, expected {expected}"
        )));
    }
    Ok(())
}


/* ---------------------------------------------------------- stream decoders -- */

fn decode_physical(meta: &StreamMeta, payload: &[u8]) -> Result<Vec<u32>, MltError> {
    match meta.plt {
        PLT_FAST_PFOR => decode_fastpfor(payload, meta.num_values),
        PLT_VARINT => decode_varint_values(payload, meta.num_values),
        PLT_NONE => decode_uint32_le(payload, meta.num_values),
        other => Err(MltError::malformed(format!(
            "an MLT stream uses unknown physical technique {other}"
        ))),
    }
}

fn decode_unsigned_stream(
    meta: &StreamMeta,
    payload: &[u8],
    present: Option<&[u8]>,
    feature_count: usize,
) -> Result<Vec<u32>, MltError> {
    let values = decode_physical(meta, payload)?;
    let decoded = match meta.llt1 {
        LLT_DELTA => {
            if meta.llt2 == LLT_RLE {
                let raw = unsigned_rle(&values, meta.runs, meta.num_rle_values)?;
                unsigned_zigzag_delta_i32(&raw)
            } else {
                unsigned_zigzag_delta_i32(&values)
            }
        }
        LLT_RLE => unsigned_rle(&values, meta.runs, meta.num_rle_values)?,
        LLT_MORTON => {
            let mut values = values;
            fast_inverse_delta(&mut values);
            values
        }
        LLT_COMPONENTWISE_DELTA => componentwise_delta_u32(&values),
        LLT_NONE => values,
        other => {
            return Err(MltError::malformed(format!(
                "an MLT stream uses unknown logical technique {other}"
            )))
        }
    };
    if let Some(bits) = present {
        unpack_nullable(&decoded, Some(bits), feature_count, 0u32)
    } else {
        Ok(decoded)
    }
}

fn decode_signed_stream(
    meta: &StreamMeta,
    payload: &[u8],
    present: Option<&[u8]>,
    feature_count: usize,
) -> Result<Vec<i32>, MltError> {
    let values = decode_physical(meta, payload)?;
    let decoded = match meta.llt1 {
        LLT_DELTA => {
            if meta.llt2 == LLT_RLE {
                if present.is_none() {
                    delta_rle_i32(&values, meta.runs, meta.num_rle_values)?
                } else {
                    let raw = unsigned_rle(&values, meta.runs, meta.num_rle_values)?;
                    zigzag_delta_i32(&raw)
                }
            } else {
                zigzag_delta_i32(&values)
            }
        }
        LLT_RLE => zigzag_rle_i32(&values, meta.runs, meta.num_rle_values)?,
        LLT_MORTON => {
            let mut values = values;
            fast_inverse_delta(&mut values);
            values.into_iter().map(|value| value as i32).collect()
        }
        LLT_COMPONENTWISE_DELTA => componentwise_delta_i32(&values),
        LLT_NONE => values.into_iter().map(zigzag_i32).collect(),
        other => {
            return Err(MltError::malformed(format!(
                "an MLT stream uses unknown logical technique {other}"
            )))
        }
    };
    if let Some(bits) = present {
        unpack_nullable(&decoded, Some(bits), feature_count, 0i32)
    } else {
        Ok(decoded)
    }
}

fn decode_unsigned_const(meta: &StreamMeta, payload: &[u8]) -> Result<u32, MltError> {
    let values = decode_physical(meta, payload)?;
    if values.len() == 1 {
        return Ok(if meta.llt1 == LLT_DELTA {
            zigzag_i32(values[0]) as u32
        } else {
            values[0]
        });
    }
    values
        .get(1)
        .copied()
        .ok_or_else(|| MltError::malformed("an MLT constant stream carries no value"))
}

fn decode_signed_const(meta: &StreamMeta, payload: &[u8]) -> Result<i32, MltError> {
    let values = decode_physical(meta, payload)?;
    if values.len() == 1 {
        return Ok(zigzag_i32(values[0]));
    }
    values
        .get(1)
        .copied()
        .map(zigzag_i32)
        .ok_or_else(|| MltError::malformed("an MLT constant stream carries no value"))
}

fn is_const_stream(meta: &StreamMeta) -> bool {
    (meta.llt1 == LLT_RLE && meta.runs == 1) || meta.num_values == 1
}

fn is_sequence_stream(meta: &StreamMeta, num_features: usize) -> bool {
    meta.llt1 == LLT_DELTA
        && meta.llt2 == LLT_RLE
        && meta.runs == 1
        && meta.num_rle_values == num_features
}

fn decode_sequence(meta: &StreamMeta, payload: &[u8]) -> Result<(i32, i32), MltError> {
    let values = decode_physical(meta, payload)?;
    if values.len() == 2 {
        let value = zigzag_i32(values[1]);
        return Ok((value, value));
    }
    if values.len() >= 4 {
        return Ok((zigzag_i32(values[2]), zigzag_i32(values[3])));
    }
    Err(MltError::malformed("an MLT sequence stream carries no base/delta"))
}


/* --------------------------------------------------------- column metadata -- */

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ScalarType {
    Bool,
    Int32,
    Uint32,
    Int64,
    Uint64,
    Float,
    Double,
    String,
    Other,
}

#[derive(Clone, Debug)]
enum ColumnKind {
    Id { nullable: bool },
    Geometry,
    Scalar { scalar: ScalarType, nullable: bool },
    Complex,
}

#[derive(Clone, Debug)]
struct Column {
    name: String,
    kind: ColumnKind,
}

fn scalar_type_for(code: u32) -> ScalarType {
    match (code.saturating_sub(10)) / 2 {
        0 => ScalarType::Bool,
        1 | 2 => ScalarType::Other,
        3 => ScalarType::Int32,
        4 => ScalarType::Uint32,
        5 => ScalarType::Int64,
        6 => ScalarType::Uint64,
        7 => ScalarType::Float,
        8 => ScalarType::Double,
        9 => ScalarType::String,
        _ => ScalarType::Other,
    }
}

fn skip_field_meta(reader: &mut Reader<'_>, depth: usize) -> Result<(), MltError> {
    if depth > 8 {
        return Err(MltError::cap("MLT complex column metadata nests too deeply"));
    }
    let type_code = u32::try_from(reader.read_varint()?)
        .map_err(|_| MltError::malformed("an MLT field type code exceeds u32"))?;
    let _name = reader.read_string()?;
    if type_code == 30 || type_code == 31 {
        let children = reader.read_usize()?;
        if children > MAX_MLT_COLUMNS {
            return Err(MltError::cap("an MLT struct declares too many child fields"));
        }
        for _ in 0..children {
            skip_field_meta(reader, depth + 1)?;
        }
    }
    Ok(())
}

fn read_columns(reader: &mut Reader<'_>) -> Result<Vec<Column>, MltError> {
    let count = reader.read_usize()?;
    if count > MAX_MLT_COLUMNS {
        return Err(MltError::cap(format!(
            "an MLT layer declares {count} columns; the limit is {MAX_MLT_COLUMNS}"
        )));
    }
    let mut columns = Vec::with_capacity(count);
    for _ in 0..count {
        let type_code = u32::try_from(reader.read_varint()?)
            .map_err(|_| MltError::malformed("an MLT column type code exceeds u32"))?;
        let column = match type_code {
            0..=3 => Column {
                name: "id".to_string(),
                kind: ColumnKind::Id {
                    nullable: type_code & 1 == 1,
                },
            },
            4 => Column {
                name: "geometry".to_string(),
                kind: ColumnKind::Geometry,
            },
            10..=29 => {
                let name = reader.read_string()?;
                let scalar = scalar_type_for(type_code);
                Column {
                    name,
                    kind: ColumnKind::Scalar {
                        scalar,
                        nullable: type_code & 1 == 1,
                    },
                }
            }
            30 | 31 => {
                let name = reader.read_string()?;
                let children = reader.read_usize()?;
                if children > MAX_MLT_COLUMNS {
                    return Err(MltError::cap("an MLT complex column declares too many children"));
                }
                for _ in 0..children {
                    skip_field_meta(reader, 1)?;
                }
                Column {
                    name,
                    kind: ColumnKind::Complex,
                }
            }
            other => {
                return Err(MltError::malformed(format!(
                    "an MLT column has unsupported type code {other}"
                )))
            }
        };
        columns.push(column);
    }
    Ok(columns)
}


/* ------------------------------------------------------------- properties -- */

type StreamList = Vec<(StreamMeta, Vec<u8>)>;

fn decode_string_column(
    streams: &StreamList,
    num_features: usize,
) -> Result<Vec<Option<String>>, MltError> {
    let mut present: Option<Vec<u8>> = None;
    let mut offset_stream: Option<Vec<u32>> = None;
    let mut dictionary_offsets: Option<Vec<u32>> = None;
    let mut plain_offsets: Option<Vec<u32>> = None;
    let mut dictionary_data: Option<&[u8]> = None;
    let mut plain_data: Option<&[u8]> = None;

    for (meta, payload) in streams {
        match meta.phys {
            PHYS_PRESENT => {
                present = Some(decode_boolean_rle(payload, meta.num_values, meta.byte_length)?);
            }
            PHYS_OFFSET => {
                offset_stream = Some(decode_unsigned_stream(
                    meta,
                    payload,
                    present.as_deref(),
                    num_features,
                )?);
            }
            PHYS_LENGTH => {
                let values = decode_physical(meta, payload)?;
                let offsets = length_stream_to_offsets(meta, values)?;
                match meta.sub {
                    LENGTH_DICTIONARY => dictionary_offsets = Some(offsets),
                    LENGTH_SYMBOL => return Err(MltError::malformed(
                        "an MLT FSST symbol-length stream is not supported",
                    )),
                    LENGTH_VAR_BINARY => plain_offsets = Some(offsets),
                    _ => {}
                }
            }
            PHYS_DATA => match meta.sub {
                DICT_FSST => {
                    return Err(MltError::malformed(
                        "an MLT FSST string stream is not supported by this decoder",
                    ))
                }
                DICT_SINGLE | DICT_SHARED => dictionary_data = Some(payload),
                DICT_NONE => plain_data = Some(payload),
                _ => {}
            },
            _ => {}
        }
    }

    if let Some(data) = dictionary_data {
        let offsets = dictionary_offsets.ok_or_else(|| {
            MltError::malformed("an MLT dictionary string column has no dictionary lengths")
        })?;
        let indexes = offset_stream.as_deref();
        let mut result = Vec::with_capacity(num_features);
        let mut counter = 0usize;
        for index in 0..num_features {
            if let Some(bits) = present.as_deref() {
                if !bit_set(bits, index) {
                    result.push(None);
                    continue;
                }
            }
            let dictionary_index = if let Some(indexes) = indexes {
                *indexes.get(index).ok_or_else(|| {
                    MltError::malformed("an MLT string index stream is short")
                })? as usize
            } else {
                counter
            };
            counter += 1;
            let start = *offsets.get(dictionary_index).ok_or_else(|| {
                MltError::malformed("an MLT dictionary index is out of range")
            })? as usize;
            let end = *offsets.get(dictionary_index + 1).ok_or_else(|| {
                MltError::malformed("an MLT dictionary length is missing")
            })? as usize;
            if end < start || end > data.len() {
                return Err(MltError::malformed("an MLT dictionary string runs past its data"));
            }
            if end - start > MAX_MLT_STRING_BYTES {
                return Err(MltError::cap("an MLT string value exceeds the byte limit"));
            }
            result.push(Some(String::from_utf8_lossy(&data[start..end]).into_owned()));
        }
        return Ok(result);
    }

    if let (Some(data), Some(offsets)) = (plain_data, plain_offsets) {
        let indexes = offset_stream.as_deref();
        let mut result = Vec::with_capacity(num_features);
        let mut counter = 0usize;
        for index in 0..num_features {
            if let Some(bits) = present.as_deref() {
                if !bit_set(bits, index) {
                    result.push(None);
                    continue;
                }
            }
            let value_index = if let Some(indexes) = indexes {
                *indexes.get(index).ok_or_else(|| {
                    MltError::malformed("an MLT plain string index stream is short")
                })? as usize
            } else {
                counter
            };
            counter += 1;
            let start = *offsets.get(value_index).ok_or_else(|| {
                MltError::malformed("an MLT plain string index is out of range")
            })? as usize;
            let end = *offsets.get(value_index + 1).ok_or_else(|| {
                MltError::malformed("an MLT plain string length is missing")
            })? as usize;
            if end < start || end > data.len() {
                return Err(MltError::malformed("an MLT plain string runs past its data"));
            }
            if end - start > MAX_MLT_STRING_BYTES {
                return Err(MltError::cap("an MLT string value exceeds the byte limit"));
            }
            result.push(Some(String::from_utf8_lossy(&data[start..end]).into_owned()));
        }
        return Ok(result);
    }

    Err(MltError::malformed(
        "an MLT string column carries neither dictionary nor plain data",
    ))
}


fn present_options<T: Clone>(
    values: Vec<T>,
    present: Option<&[u8]>,
    num_features: usize,
) -> Vec<Option<T>> {
    match present {
        None => values.into_iter().take(num_features).map(Some).collect(),
        Some(bits) => {
            let mut result = Vec::with_capacity(num_features);
            for index in 0..num_features {
                if bit_set(bits, index) {
                    result.push(values.get(index).cloned());
                } else {
                    result.push(None);
                }
            }
            result
        }
    }
}

fn decode_numeric_column(
    scalar: ScalarType,
    nullable: bool,
    streams: &StreamList,
    num_features: usize,
) -> Result<Vec<Option<f64>>, MltError> {
    let mut stream_index = 0usize;
    let present = if nullable {
        let (meta, payload) = streams.first().ok_or_else(|| {
            MltError::malformed("a nullable MLT column has no presence stream")
        })?;
        if meta.phys != PHYS_PRESENT {
            return Err(MltError::malformed(
                "a nullable MLT column does not start with a presence stream",
            ));
        }
        stream_index = 1;
        Some(decode_boolean_rle(payload, meta.num_values, meta.byte_length)?)
    } else {
        None
    };
    let (meta, payload) = streams.get(stream_index).ok_or_else(|| {
        MltError::malformed("an MLT property column has no data stream")
    })?;
    match scalar {
        ScalarType::Float => {
            let raw = decode_float_le(payload, meta.num_values)?;
            if present.is_none() && raw.len() < num_features {
                return Err(MltError::malformed(
                    "an MLT float column is shorter than the feature count",
                ));
            }
            let expanded = unpack_nullable(&raw, present.as_deref(), num_features, 0.0)?;
            Ok(present_options(expanded, present.as_deref(), num_features))
        }
        ScalarType::Double => {
            let raw = decode_double_le(payload, meta.num_values)?;
            if present.is_none() && raw.len() < num_features {
                return Err(MltError::malformed(
                    "an MLT double column is shorter than the feature count",
                ));
            }
            let expanded = unpack_nullable(&raw, present.as_deref(), num_features, 0.0)?;
            Ok(present_options(expanded, present.as_deref(), num_features))
        }
        ScalarType::Int32 | ScalarType::Uint32 => {
            let signed = scalar == ScalarType::Int32;
            if is_const_stream(meta) {
                let value = if signed {
                    decode_signed_const(meta, payload)? as f64
                } else {
                    decode_unsigned_const(meta, payload)? as f64
                };
                let mut result = Vec::with_capacity(num_features);
                for index in 0..num_features {
                    if present.as_deref().map(|bits| bit_set(bits, index)).unwrap_or(true) {
                        result.push(Some(value));
                    } else {
                        result.push(None);
                    }
                }
                return Ok(result);
            }
            if is_sequence_stream(meta, num_features) {
                let (base, delta) = decode_sequence(meta, payload)?;
                let mut result = Vec::with_capacity(num_features);
                for index in 0..num_features {
                    if present.as_deref().map(|bits| bit_set(bits, index)).unwrap_or(true) {
                        result.push(Some(base.wrapping_add((index as i32).wrapping_mul(delta)) as f64));
                    } else {
                        result.push(None);
                    }
                }
                return Ok(result);
            }
            if signed {
                let values = decode_signed_stream(meta, payload, present.as_deref(), num_features)?;
                if present.is_none() && values.len() < num_features {
                    return Err(MltError::malformed(
                        "an MLT int column is shorter than the feature count",
                    ));
                }
                Ok(present_options(values.into_iter().map(|value| value as f64).collect(), present.as_deref(), num_features))
            } else {
                let values = decode_unsigned_stream(meta, payload, present.as_deref(), num_features)?;
                if present.is_none() && values.len() < num_features {
                    return Err(MltError::malformed(
                        "an MLT uint column is shorter than the feature count",
                    ));
                }
                Ok(present_options(values.into_iter().map(|value| value as f64).collect(), present.as_deref(), num_features))
            }
        }
        ScalarType::Bool | ScalarType::Int64 | ScalarType::Uint64 | ScalarType::String | ScalarType::Other => {
            Err(MltError::malformed(
                "an MLT property column uses a type this decoder does not decode",
            ))
        }
    }
}


/* --------------------------------------------------------------- geometry -- */

enum VertexBuffer {
    Signed(Vec<i32>),
    Unsigned(Vec<u32>),
}

struct GeometryVector {
    geometry_types: Vec<u32>,
    geometry_offsets: Option<Vec<u32>>,
    part_offsets: Option<Vec<u32>>,
    ring_offsets: Option<Vec<u32>>,
    vertex_offsets: Option<Vec<u32>>,
    vertex_buffer: VertexBuffer,
    morton: Option<(u32, i32)>,
}

impl GeometryVector {
    fn non_offset(&self) -> bool {
        self.vertex_offsets.as_ref().map(|v| v.is_empty()).unwrap_or(true)
    }
    fn contains_polygon(&self) -> bool {
        self.geometry_types.iter().any(|kind| *kind == 2 || *kind == 5)
    }
}

fn decode_geometry_column(
    reader: &mut Reader<'_>,
    num_streams: usize,
    hint_features: usize,
) -> Result<(Vec<ChartGeometry>, usize), MltError> {
    if num_streams == 0 || num_streams > MAX_MLT_STREAMS {
        return Err(MltError::malformed("an MLT geometry column has an invalid stream count"));
    }
    let (type_meta, type_payload) = take_stream(reader)?;
    let const_stream = is_const_stream(&type_meta);
    let geometry_types = if const_stream {
        let geometry_type = decode_unsigned_const(&type_meta, type_payload)?;
        let count = if hint_features > 0 { hint_features } else { type_meta.decompressed_count };
        if count > MAX_MLT_FEATURES {
            return Err(MltError::cap("an MLT layer carries too many features"));
        }
        vec![geometry_type; count]
    } else {
        let types = decode_unsigned_stream(&type_meta, type_payload, None, 0)?;
        if types.len() > MAX_MLT_FEATURES {
            return Err(MltError::cap("an MLT layer carries too many features"));
        }
        types
    };
    let num_features = geometry_types.len();

    let mut geometry_offsets: Option<Vec<u32>> = None;
    let mut part_offsets: Option<Vec<u32>> = None;
    let mut ring_offsets: Option<Vec<u32>> = None;
    let mut geometry_lengths: Option<Vec<u32>> = None;
    let mut part_lengths: Option<Vec<u32>> = None;
    let mut ring_lengths: Option<Vec<u32>> = None;
    let mut vertex_offsets: Option<Vec<u32>> = None;
    let mut vertex_buffer: Option<VertexBuffer> = None;
    let mut morton: Option<(u32, i32)> = None;
    let mut saw_index = false;

    for _ in 0..num_streams.saturating_sub(1) {
        let (meta, payload) = take_stream(reader)?;
        match meta.phys {
            PHYS_LENGTH => match meta.sub {
                LENGTH_GEOMETRIES | LENGTH_PARTS | LENGTH_RINGS => {
                    if const_stream {
                        let values = decode_physical(&meta, payload)?;
                        let offsets = length_stream_to_offsets(&meta, values)?;
                        match meta.sub {
                            LENGTH_GEOMETRIES => geometry_offsets = Some(offsets),
                            LENGTH_PARTS => part_offsets = Some(offsets),
                            _ => ring_offsets = Some(offsets),
                        }
                    } else {
                        let values = decode_unsigned_stream(&meta, payload, None, 0)?;
                        match meta.sub {
                            LENGTH_GEOMETRIES => geometry_lengths = Some(values),
                            LENGTH_PARTS => part_lengths = Some(values),
                            _ => ring_lengths = Some(values),
                        }
                    }
                }
                LENGTH_TRIANGLES => {
                    return Err(MltError::malformed(
                        "an MLT tessellated geometry stream is not supported",
                    ));
                }
                _ => {}
            },
            PHYS_OFFSET => match meta.sub {
                OFFSET_VERTEX => {
                    vertex_offsets = Some(decode_unsigned_stream(&meta, payload, None, 0)?);
                }
                OFFSET_INDEX => saw_index = true,
                _ => {}
            },
            PHYS_DATA => match meta.sub {
                DICT_VERTEX => {
                    let signed = decode_signed_stream(&meta, payload, None, 0)?;
                    vertex_buffer = Some(VertexBuffer::Signed(signed));
                }
                DICT_MORTON => {
                    morton = Some((meta.num_bits, meta.coordinate_shift));
                    let unsigned = decode_unsigned_stream(&meta, payload, None, 0)?;
                    vertex_buffer = Some(VertexBuffer::Unsigned(unsigned));
                }
                _ => {}
            },
            _ => {}
        }
    }
    if saw_index {
        return Err(MltError::malformed(
            "an MLT GPU/tessellated geometry vector is not supported",
        ));
    }


    if !const_stream {
        if let Some(lengths) = geometry_lengths.as_deref() {
            geometry_offsets = Some(decode_root_length_stream(&geometry_types, lengths, 2)?);
            if let (Some(parts), Some(rings)) = (part_lengths.as_deref(), ring_lengths.as_deref()) {
                let parts_offsets = decode_level1_length_stream(
                    &geometry_types,
                    geometry_offsets.as_deref().unwrap_or(&[]),
                    parts,
                    false,
                )?;
                let rings_offsets = decode_level2_length_stream(
                    &geometry_types,
                    geometry_offsets.as_deref().unwrap_or(&[]),
                    &parts_offsets,
                    rings,
                )?;
                part_offsets = Some(parts_offsets);
                ring_offsets = Some(rings_offsets);
            } else if let Some(parts) = part_lengths.as_deref() {
                part_offsets = Some(decode_level1_without_ring_length_stream(
                    &geometry_types,
                    geometry_offsets.as_deref().unwrap_or(&[]),
                    parts,
                )?);
            }
        } else if let (Some(parts), Some(rings)) = (part_lengths.as_deref(), ring_lengths.as_deref()) {
            let parts_offsets = decode_root_length_stream(&geometry_types, parts, 1)?;
            let rings_offsets =
                decode_level1_length_stream(&geometry_types, &parts_offsets, rings, true)?;
            part_offsets = Some(parts_offsets);
            ring_offsets = Some(rings_offsets);
        } else if let Some(parts) = part_lengths.as_deref() {
            part_offsets = Some(decode_root_length_stream(&geometry_types, parts, 0)?);
        }
    }
    let Some(vertex_buffer) = vertex_buffer else {
        return Err(MltError::malformed("an MLT geometry column carries no vertex buffer"));
    };
    let vector = GeometryVector {
        geometry_types,
        geometry_offsets,
        part_offsets,
        ring_offsets,
        vertex_offsets,
        vertex_buffer,
        morton,
    };
    let geometries = convert_geometry_vector(&vector)?;
    Ok((geometries, num_features))
}

fn decode_root_length_stream(
    geometry_types: &[u32],
    lengths: &[u32],
    buffer_id: u32,
) -> Result<Vec<u32>, MltError> {
    let mut offsets = Vec::with_capacity(geometry_types.len() + 1);
    offsets.push(0u32);
    let mut previous = 0u32;
    let mut counter = 0usize;
    for geometry_type in geometry_types {
        let length = if *geometry_type > buffer_id {
            let value = *lengths.get(counter).ok_or_else(|| {
                MltError::malformed("an MLT geometry length stream is short")
            })?;
            counter += 1;
            value
        } else {
            1
        };
        previous = previous.saturating_add(length);
        offsets.push(previous);
    }
    Ok(offsets)
}

fn decode_level1_length_stream(
    geometry_types: &[u32],
    root_offsets: &[u32],
    lengths: &[u32],
    is_line_string_present: bool,
) -> Result<Vec<u32>, MltError> {
    let total = *root_offsets.last().ok_or_else(|| {
        MltError::malformed("an MLT geometry offset buffer is empty")
    })? as usize;
    let mut offsets = vec![0u32; total.saturating_add(1)];
    let mut previous = 0u32;
    let mut offset_counter = 1usize;
    let mut length_counter = 0usize;
    for (index, geometry_type) in geometry_types.iter().enumerate() {
        let num_geometries = root_offsets
            .get(index + 1)
            .copied()
            .unwrap_or(0)
            .saturating_sub(root_offsets.get(index).copied().unwrap_or(0)) as usize;
        let has_length = *geometry_type == 5
            || *geometry_type == 2
            || (is_line_string_present && (*geometry_type == 4 || *geometry_type == 1));
        if has_length {
            for _ in 0..num_geometries {
                let length = *lengths.get(length_counter).ok_or_else(|| {
                    MltError::malformed("an MLT part length stream is short")
                })?;
                length_counter += 1;
                previous = previous.saturating_add(length);
                if offset_counter >= offsets.len() {
                    return Err(MltError::malformed("an MLT part offset buffer overflows"));
                }
                offsets[offset_counter] = previous;
                offset_counter += 1;
            }
        } else {
            for _ in 0..num_geometries {
                previous = previous.saturating_add(1);
                if offset_counter >= offsets.len() {
                    return Err(MltError::malformed("an MLT part offset buffer overflows"));
                }
                offsets[offset_counter] = previous;
                offset_counter += 1;
            }
        }
    }
    Ok(offsets)
}


fn decode_level1_without_ring_length_stream(
    geometry_types: &[u32],
    root_offsets: &[u32],
    lengths: &[u32],
) -> Result<Vec<u32>, MltError> {
    let total = *root_offsets.last().ok_or_else(|| {
        MltError::malformed("an MLT geometry offset buffer is empty")
    })? as usize;
    let mut offsets = vec![0u32; total.saturating_add(1)];
    let mut previous = 0u32;
    let mut offset_counter = 1usize;
    let mut length_counter = 0usize;
    for (index, geometry_type) in geometry_types.iter().enumerate() {
        let num_geometries = root_offsets
            .get(index + 1)
            .copied()
            .unwrap_or(0)
            .saturating_sub(root_offsets.get(index).copied().unwrap_or(0)) as usize;
        if *geometry_type == 4 || *geometry_type == 1 {
            for _ in 0..num_geometries {
                let length = *lengths.get(length_counter).ok_or_else(|| {
                    MltError::malformed("an MLT part length stream is short")
                })?;
                length_counter += 1;
                previous = previous.saturating_add(length);
                if offset_counter >= offsets.len() {
                    return Err(MltError::malformed("an MLT part offset buffer overflows"));
                }
                offsets[offset_counter] = previous;
                offset_counter += 1;
            }
        } else {
            for _ in 0..num_geometries {
                previous = previous.saturating_add(1);
                if offset_counter >= offsets.len() {
                    return Err(MltError::malformed("an MLT part offset buffer overflows"));
                }
                offsets[offset_counter] = previous;
                offset_counter += 1;
            }
        }
    }
    Ok(offsets)
}

fn decode_level2_length_stream(
    geometry_types: &[u32],
    root_offsets: &[u32],
    level1_offsets: &[u32],
    lengths: &[u32],
) -> Result<Vec<u32>, MltError> {
    let total = *level1_offsets.last().ok_or_else(|| {
        MltError::malformed("an MLT part offset buffer is empty")
    })? as usize;
    let mut offsets = vec![0u32; total.saturating_add(1)];
    let mut previous = 0u32;
    let mut level1_counter = 1usize;
    let mut offset_counter = 1usize;
    let mut length_counter = 0usize;
    for (index, geometry_type) in geometry_types.iter().enumerate() {
        let num_geometries = root_offsets
            .get(index + 1)
            .copied()
            .unwrap_or(0)
            .saturating_sub(root_offsets.get(index).copied().unwrap_or(0)) as usize;
        if *geometry_type != 0 && *geometry_type != 3 {
            for _ in 0..num_geometries {
                let num_parts = level1_offsets
                    .get(level1_counter)
                    .copied()
                    .unwrap_or(0)
                    .saturating_sub(level1_offsets.get(level1_counter.saturating_sub(1)).copied().unwrap_or(0))
                    as usize;
                level1_counter += 1;
                for _ in 0..num_parts {
                    let length = *lengths.get(length_counter).ok_or_else(|| {
                        MltError::malformed("an MLT ring length stream is short")
                    })?;
                    length_counter += 1;
                    previous = previous.saturating_add(length);
                    if offset_counter >= offsets.len() {
                        return Err(MltError::malformed("an MLT ring offset buffer overflows"));
                    }
                    offsets[offset_counter] = previous;
                    offset_counter += 1;
                }
            }
        } else {
            for _ in 0..num_geometries {
                previous = previous.saturating_add(1);
                if offset_counter >= offsets.len() {
                    return Err(MltError::malformed("an MLT ring offset buffer overflows"));
                }
                offsets[offset_counter] = previous;
                offset_counter += 1;
                level1_counter += 1;
            }
        }
    }
    Ok(offsets)
}


fn offset_span(offsets: &Option<Vec<u32>>, index: usize, name: &str) -> Result<usize, MltError> {
    let values = offsets
        .as_ref()
        .ok_or_else(|| MltError::malformed(format!("an MLT geometry has no {name} offsets")))?;
    if index == 0 || index >= values.len() {
        return Err(MltError::malformed(format!("an MLT {name} offset is missing")));
    }
    values[index]
        .checked_sub(values[index - 1])
        .map(|span| span as usize)
        .ok_or_else(|| MltError::malformed(format!("an MLT {name} offset decreases")))
}

fn decode_morton(code: u32, num_bits: u32, shift: i32) -> Result<(i32, i32), MltError> {
    if num_bits > 31 {
        return Err(MltError::malformed("an MLT Morton bit count exceeds 31"));
    }
    let mut x: u64 = 0;
    let mut y: u64 = 0;
    for index in 0..num_bits as usize {
        let bits = u64::from(code);
        x |= ((bits >> (2 * index)) & 1) << index;
        y |= ((bits >> (2 * index + 1)) & 1) << index;
    }
    let shift = i64::from(shift);
    let x = i64::try_from(x).unwrap_or(i64::MAX).saturating_sub(shift);
    let y = i64::try_from(y).unwrap_or(i64::MAX).saturating_sub(shift);
    let x = i32::try_from(x).map_err(|_| MltError::malformed("an MLT Morton x is out of range"))?;
    let y = i32::try_from(y).map_err(|_| MltError::malformed("an MLT Morton y is out of range"))?;
    Ok((x, y))
}

fn vertex_pair(buffer: &VertexBuffer, index: usize) -> Result<(i64, i64), MltError> {
    match buffer {
        VertexBuffer::Signed(values) => {
            let x = *values.get(index).ok_or_else(|| {
                MltError::malformed("an MLT vertex buffer is short")
            })?;
            let y = *values.get(index + 1).ok_or_else(|| {
                MltError::malformed("an MLT vertex buffer is short")
            })?;
            Ok((i64::from(x), i64::from(y)))
        }
        VertexBuffer::Unsigned(values) => {
            let x = *values.get(index).ok_or_else(|| {
                MltError::malformed("an MLT vertex buffer is short")
            })?;
            let y = *values.get(index + 1).ok_or_else(|| {
                MltError::malformed("an MLT vertex buffer is short")
            })?;
            Ok((i64::from(x), i64::from(y)))
        }
    }
}

fn take_vertices(
    vector: &GeometryVector,
    count: usize,
    vertex_buffer_offset: &mut usize,
    vertex_offsets_offset: &mut usize,
) -> Result<Vec<(i32, i32)>, MltError> {
    if count > MAX_MLT_GEOMETRY_POINTS {
        return Err(MltError::cap("an MLT feature exceeds the geometry point cap"));
    }
    let mut vertices = Vec::with_capacity(count);
    if vector.non_offset() {
        for _ in 0..count {
            if let Some((num_bits, shift)) = vector.morton {
                let code = match &vector.vertex_buffer {
                    VertexBuffer::Unsigned(values) => *values.get(*vertex_buffer_offset).ok_or_else(|| {
                        MltError::malformed("an MLT Morton vertex buffer is short")
                    })?,
                    VertexBuffer::Signed(values) => *values.get(*vertex_buffer_offset).ok_or_else(|| {
                        MltError::malformed("an MLT Morton vertex buffer is short")
                    })? as u32,
                };
                *vertex_buffer_offset += 1;
                vertices.push(decode_morton(code, num_bits, shift)?);
            } else {
                let (x, y) = vertex_pair(&vector.vertex_buffer, *vertex_buffer_offset)?;
                *vertex_buffer_offset += 2;
                vertices.push((
                    i32::try_from(x).map_err(|_| MltError::malformed("an MLT vertex is out of range"))?,
                    i32::try_from(y).map_err(|_| MltError::malformed("an MLT vertex is out of range"))?,
                ));
            }
        }
        return Ok(vertices);
    }
    let offsets = vector.vertex_offsets.as_ref().ok_or_else(|| {
        MltError::malformed("an MLT vertex offset buffer is missing")
    })?;
    for _ in 0..count {
        let offset = *offsets.get(*vertex_offsets_offset).ok_or_else(|| {
            MltError::malformed("an MLT vertex offset buffer is short")
        })? as usize;
        *vertex_offsets_offset += 1;
        if let Some((num_bits, shift)) = vector.morton {
            let code = match &vector.vertex_buffer {
                VertexBuffer::Unsigned(values) => *values.get(offset).ok_or_else(|| {
                    MltError::malformed("an MLT Morton vertex is missing")
                })?,
                VertexBuffer::Signed(values) => *values.get(offset).ok_or_else(|| {
                    MltError::malformed("an MLT Morton vertex is missing")
                })? as u32,
            };
            vertices.push(decode_morton(code, num_bits, shift)?);
        } else {
            let (x, y) = vertex_pair(&vector.vertex_buffer, offset.saturating_mul(2))?;
            vertices.push((
                i32::try_from(x).map_err(|_| MltError::malformed("an MLT vertex is out of range"))?,
                i32::try_from(y).map_err(|_| MltError::malformed("an MLT vertex is out of range"))?,
            ));
        }
    }
    Ok(vertices)
}


fn convert_geometry_vector(vector: &GeometryVector) -> Result<Vec<ChartGeometry>, MltError> {
    let mut result = Vec::with_capacity(vector.geometry_types.len());
    let mut geometry_counter = 1usize;
    let mut part_counter = 1usize;
    let mut ring_counter = 1usize;
    let mut vertex_buffer_offset = 0usize;
    let mut vertex_offsets_offset = 0usize;
    let contains_polygon = vector.contains_polygon();

    for geometry_type in &vector.geometry_types {
        let geometry = match *geometry_type {
            0 => {
                let mut vertices = take_vertices(
                    vector,
                    1,
                    &mut vertex_buffer_offset,
                    &mut vertex_offsets_offset,
                )?;
                let point = vertices.pop().unwrap_or((0, 0));
                if vector.geometry_offsets.is_some() {
                    geometry_counter += 1;
                }
                if vector.part_offsets.is_some() {
                    part_counter += 1;
                }
                if vector.ring_offsets.is_some() {
                    ring_counter += 1;
                }
                ChartGeometry::Points(vec![point])
            }
            3 => {
                let num_points =
                    offset_span(&vector.geometry_offsets, geometry_counter, "geometry")?;
                geometry_counter += 1;
                let points = take_vertices(
                    vector,
                    num_points,
                    &mut vertex_buffer_offset,
                    &mut vertex_offsets_offset,
                )?;
                part_counter += num_points;
                ring_counter += num_points;
                ChartGeometry::Points(points)
            }
            1 => {
                let num_vertices = if contains_polygon {
                    let value = offset_span(&vector.ring_offsets, ring_counter, "ring")?;
                    ring_counter += 1;
                    value
                } else {
                    offset_span(&vector.part_offsets, part_counter, "part")?
                };
                part_counter += 1;
                let vertices = take_vertices(
                    vector,
                    num_vertices,
                    &mut vertex_buffer_offset,
                    &mut vertex_offsets_offset,
                )?;
                if vector.geometry_offsets.is_some() {
                    geometry_counter += 1;
                }
                ChartGeometry::Lines(vec![vertices])
            }
            4 => {
                let num_lines =
                    offset_span(&vector.geometry_offsets, geometry_counter, "geometry")?;
                geometry_counter += 1;
                let mut lines = Vec::with_capacity(num_lines);
                for _ in 0..num_lines {
                    let num_vertices = if contains_polygon {
                        let value = offset_span(&vector.ring_offsets, ring_counter, "ring")?;
                        ring_counter += 1;
                        value
                    } else {
                        offset_span(&vector.part_offsets, part_counter, "part")?
                    };
                    part_counter += 1;
                    lines.push(take_vertices(
                        vector,
                        num_vertices,
                        &mut vertex_buffer_offset,
                        &mut vertex_offsets_offset,
                    )?);
                }
                ChartGeometry::Lines(lines)
            }


            2 => {
                let num_rings = offset_span(&vector.part_offsets, part_counter, "part")?;
                part_counter += 1;
                if num_rings == 0 {
                    return Err(MltError::malformed("an MLT polygon has no rings"));
                }
                let mut rings = Vec::new();
                for _ in 0..num_rings {
                    let num_vertices = offset_span(&vector.ring_offsets, ring_counter, "ring")?;
                    ring_counter += 1;
                    let vertices = take_vertices(
                        vector,
                        num_vertices,
                        &mut vertex_buffer_offset,
                        &mut vertex_offsets_offset,
                    )?;
                    if vertices.len() >= 3 {
                        rings.push(vertices);
                    }
                }
                if vector.geometry_offsets.is_some() {
                    geometry_counter += 1;
                }
                if rings.is_empty() {
                    ChartGeometry::Empty
                } else {
                    ChartGeometry::Polygons(rings)
                }
            }
            5 => {
                let num_polygons =
                    offset_span(&vector.geometry_offsets, geometry_counter, "geometry")?;
                geometry_counter += 1;
                let mut rings = Vec::new();
                for _ in 0..num_polygons {
                    let num_rings = offset_span(&vector.part_offsets, part_counter, "part")?;
                    part_counter += 1;
                    if num_rings == 0 {
                        return Err(MltError::malformed("an MLT polygon has no rings"));
                    }
                    for _ in 0..num_rings {
                        let num_vertices =
                            offset_span(&vector.ring_offsets, ring_counter, "ring")?;
                        ring_counter += 1;
                        let vertices = take_vertices(
                            vector,
                            num_vertices,
                            &mut vertex_buffer_offset,
                            &mut vertex_offsets_offset,
                        )?;
                        if vertices.len() >= 3 {
                            rings.push(vertices);
                        }
                    }
                }
                if rings.is_empty() {
                    ChartGeometry::Empty
                } else {
                    ChartGeometry::Polygons(rings)
                }
            }
            other => {
                return Err(MltError::malformed(format!(
                    "an MLT feature has unsupported geometry type {other}"
                )))
            }
        };
        result.push(geometry);
    }
    Ok(result)
}


/* ------------------------------------------------------------------ layers -- */

struct LayerOutcome {
    layer: Option<ChartLayer>,
    gap: Option<DecodeGap>,
}

/// Decodes one uncompressed MLT tile into the shared contract.  Block framing errors refuse the
/// tile; a damaged layer is isolated as a `DecodeGap` so other layers in the same tile survive.
pub(crate) fn decode_tile(bytes: &[u8]) -> Result<DecodedTile, MltError> {
    if bytes.len() > MAX_MLT_TILE_BYTES {
        return Err(MltError::cap(format!(
            "an MLT tile is {} bytes; the limit is {MAX_MLT_TILE_BYTES}",
            bytes.len()
        )));
    }
    if bytes.is_empty() || (bytes.len() == 1 && bytes[0] == 0) {
        return Ok(DecodedTile::empty(ChartFormat::Mlt));
    }
    let mut reader = Reader::new(bytes);
    let mut layers = Vec::new();
    let mut gaps = Vec::new();
    let mut blocks = 0usize;
    let mut saw_layer_block = false;
    while reader.remaining() > 0 {
        if blocks >= MAX_MLT_BLOCKS {
            return Err(MltError::cap(format!(
                "an MLT tile carries more than {MAX_MLT_BLOCKS} blocks"
            )));
        }
        let block_length = reader.read_usize()?;
        if block_length == 0 {
            return Err(MltError::malformed("an MLT block has zero length"));
        }
        let block_end = reader
            .pos
            .checked_add(block_length)
            .ok_or_else(|| MltError::malformed("an MLT block length overflows"))?;
        if block_end > bytes.len() {
            return Err(MltError::malformed("an MLT block runs past the end of the tile"));
        }
        let block = &bytes[reader.pos..block_end];
        reader.pos = block_end;
        blocks += 1;
        let mut block_reader = Reader::new(block);
        let tag = block_reader.read_varint()?;
        if tag != 1 {
            gaps.push(DecodeGap::new(
                "tile",
                DecodeGapKind::UnsupportedBlock,
                format!("an MLT block uses unsupported tag {tag}"),
            ));
            continue;
        }
        saw_layer_block = true;
        let outcome = decode_layer(&mut block_reader);
        if let Some(layer) = outcome.layer {
            layers.push(layer);
        }
        if let Some(gap) = outcome.gap {
            gaps.push(gap);
        }
    }
    if !saw_layer_block {
        return Err(MltError::format(
            "an MLT tile carries no tag-1 layer block",
        ));
    }
    Ok(DecodedTile {
        format: ChartFormat::Mlt,
        layers,
        gaps,
    })
}

fn decode_layer(reader: &mut Reader<'_>) -> LayerOutcome {
    let name = match reader.read_string() {
        Ok(name) if !name.is_empty() => name,
        Ok(_) => {
            return LayerOutcome {
                layer: None,
                gap: Some(DecodeGap::new(
                    "unknown",
                    DecodeGapKind::MalformedLayer,
                    "an MLT layer carries no name",
                )),
            }
        }
        Err(err) => {
            return LayerOutcome {
                layer: None,
                gap: Some(DecodeGap::new("unknown", DecodeGapKind::MalformedLayer, err.reason)),
            }
        }
    };
    match decode_layer_body(name.clone(), reader) {
        Ok(layer) => LayerOutcome {
            layer: Some(layer),
            gap: None,
        },
        Err(err) => {
            let kind = match err.kind {
                MltErrorKind::Cap => DecodeGapKind::Cap,
                _ if err.reason.contains("geometry")
                    && (err.reason.contains("not supported")
                        || err.reason.contains("tessellated")
                        || err.reason.contains("GPU")) =>
                {
                    DecodeGapKind::UnsupportedGeometry
                }
                _ if err.reason.contains("not supported") => {
                    DecodeGapKind::UnsupportedEncoding
                }
                _ if err.reason.contains("no `class` column")
                    || err.reason.contains("no geometry column") =>
                {
                    DecodeGapKind::MissingRequiredColumn
                }
                _ => DecodeGapKind::MalformedLayer,
            };
            LayerOutcome {
                layer: None,
                gap: Some(DecodeGap::new(name, kind, err.reason)),
            }
        }
    }
}


struct PendingColumn {
    name: String,
    scalar: ScalarType,
    nullable: bool,
    streams: StreamList,
}

fn needed_property(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        "class" | "s57" | "depth" | "drval1" | "drval2" | "valdco"
    )
}

fn decode_layer_body(name: String, reader: &mut Reader<'_>) -> Result<ChartLayer, MltError> {
    let extent_usize = reader.read_usize()?;
    if extent_usize == 0 || extent_usize > 1_000_000 {
        return Err(MltError::malformed(format!(
            "an MLT layer extent {extent_usize} is not addressable"
        )));
    }
    let columns = read_columns(reader)?;
    if columns.iter().any(|column| matches!(column.kind, ColumnKind::Complex)) {
        return Err(MltError::malformed(
            "an MLT complex/struct property column is not supported by this decoder",
        ));
    }

    let mut geometry: Option<Vec<ChartGeometry>> = None;
    let mut feature_count = 0usize;
    let mut pending: Vec<PendingColumn> = Vec::new();
    let mut has_class = false;

    for column in columns {
        match column.kind {
            ColumnKind::Id { nullable } => {
                if nullable {
                    let (present, _) = take_stream(reader)?;
                    if feature_count == 0 {
                        feature_count = present.num_values;
                    }
                }
                let (data, _) = take_stream(reader)?;
                if feature_count == 0 {
                    feature_count = data.decompressed_count;
                }
            }
            ColumnKind::Geometry => {
                let stream_count = reader.read_usize()?;
                if stream_count > MAX_MLT_STREAMS {
                    return Err(MltError::cap("an MLT geometry column declares too many streams"));
                }
                let (geometries, count) =
                    decode_geometry_column(reader, stream_count, feature_count)?;
                if feature_count == 0 {
                    feature_count = count;
                } else if feature_count != count {
                    return Err(MltError::malformed(
                        "an MLT layer's id and geometry counts disagree",
                    ));
                }
                geometry = Some(geometries);
            }
            ColumnKind::Scalar { scalar, nullable } => {
                let is_class = column.name.eq_ignore_ascii_case("class");
                if is_class {
                    has_class = true;
                }
                let needed = needed_property(&column.name);
                let mut streams: StreamList = Vec::new();
                if scalar == ScalarType::String {
                    let stream_count = reader.read_usize()?;
                    if stream_count > MAX_MLT_STREAMS {
                        return Err(MltError::cap(
                            "an MLT string column declares too many streams",
                        ));
                    }
                    for _ in 0..stream_count {
                        streams.push(take_stream_vec(reader)?);
                    }
                } else {
                    if nullable {
                        streams.push(take_stream_vec(reader)?);
                    }
                    streams.push(take_stream_vec(reader)?);
                }
                if needed {
                    pending.push(PendingColumn {
                        name: column.name,
                        scalar,
                        nullable,
                        streams,
                    });
                }
            }
            ColumnKind::Complex => {
                return Err(MltError::malformed(
                    "an MLT complex/struct property column is not supported by this decoder",
                ))
            }
        }
    }

    if !has_class {
        return Err(MltError::malformed("an MLT layer carries no `class` column"));
    }
    if feature_count > MAX_MLT_FEATURES {
        return Err(MltError::cap("an MLT layer carries too many features"));
    }
    let geometry = geometry
        .ok_or_else(|| MltError::malformed("an MLT layer carries no geometry column"))?;
    if geometry.len() != feature_count {
        return Err(MltError::malformed(
            "an MLT geometry column does not match the feature count",
        ));
    }


    let mut property_maps: Vec<BTreeMap<String, ChartValue>> =
        vec![BTreeMap::new(); feature_count];
    for column in pending {
        if column.scalar == ScalarType::String {
            let values = decode_string_column(&column.streams, feature_count)?;
            for (index, value) in values.into_iter().enumerate() {
                if let Some(value) = value {
                    property_maps[index].insert(column.name.clone(), ChartValue::String(value));
                }
            }
        } else {
            let values = decode_numeric_column(
                column.scalar,
                column.nullable,
                &column.streams,
                feature_count,
            )?;
            for (index, value) in values.into_iter().enumerate() {
                if let Some(value) = value {
                    property_maps[index].insert(column.name.clone(), ChartValue::Number(value));
                }
            }
        }
    }

    let mut features = Vec::with_capacity(feature_count);
    for (index, geometry) in geometry.into_iter().enumerate() {
        let properties = std::mem::take(&mut property_maps[index]);
        let class = properties
            .iter()
            .find(|(key, _)| key.eq_ignore_ascii_case("class"))
            .and_then(|(_, value)| value.as_text())
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty());
        let feature = ChartFeature::new(name.clone(), class, properties, geometry);
        if feature.geometry != ChartGeometry::Empty {
            features.push(feature);
        }
    }

    Ok(ChartLayer {
        name,
        extent: u32::try_from(extent_usize)
            .map_err(|_| MltError::malformed("an MLT layer extent exceeds u32"))?,
        features,
    })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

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

    fn put_string(text: &str, out: &mut Vec<u8>) {
        varint(text.len() as u64, out);
        out.extend_from_slice(text.as_bytes());
    }

    fn zigzag(value: i32) -> u64 {
        u64::from(((value << 1) ^ (value >> 31)) as u32)
    }

    fn stream(
        out: &mut Vec<u8>,
        phys: u8,
        sub: u8,
        llt1: u8,
        plt: u8,
        num_values: usize,
        payload: &[u8],
    ) {
        out.push((phys << 4) | (sub & 0x0f));
        out.push((llt1 << 5) | (plt & 0x03));
        varint(num_values as u64, out);
        varint(payload.len() as u64, out);
        out.extend_from_slice(payload);
    }

    fn string_column(out: &mut Vec<u8>, values: &[String]) {
        varint(2, out);
        let mut lengths = Vec::new();
        let mut previous = 0usize;
        for value in values {
            let delta = (value.len() as i64 - previous as i64) as u32;
            varint(u64::from(delta), &mut lengths);
            previous = value.len();
        }
        stream(
            out,
            PHYS_LENGTH,
            LENGTH_VAR_BINARY,
            LLT_NONE,
            PLT_VARINT,
            values.len(),
            &lengths,
        );
        let mut data = Vec::new();
        for value in values {
            data.extend_from_slice(value.as_bytes());
        }
        stream(out, PHYS_DATA, DICT_NONE, LLT_NONE, PLT_VARINT, values.len(), &data);
    }

    fn numeric_column(out: &mut Vec<u8>, values: &[f64]) {
        let mut data = Vec::new();
        for value in values {
            data.extend_from_slice(&value.to_le_bytes());
        }
        stream(out, PHYS_DATA, DICT_NONE, LLT_NONE, PLT_NONE, values.len(), &data);
    }


    /// A complete one-block tile with a point layer carrying `class`, optional `depth` and
    /// optional `s57`.  The scanner tests reuse this encoder.
    pub(crate) fn point_layer(
        name: &str,
        points: &[(i32, i32)],
        class: &str,
        depth: Option<&[f64]>,
        s57: Option<&str>,
    ) -> Vec<u8> {
        let mut block = Vec::new();
        varint(1, &mut block);
        put_string(name, &mut block);
        varint(4096, &mut block);
        let mut column_count = 2usize;
        if depth.is_some() {
            column_count += 1;
        }
        if s57.is_some() {
            column_count += 1;
        }
        varint(column_count as u64, &mut block);
        varint(4, &mut block);
        varint(28, &mut block);
        put_string("class", &mut block);
        if depth.is_some() {
            varint(26, &mut block);
            put_string("depth", &mut block);
        }
        if s57.is_some() {
            varint(28, &mut block);
            put_string("s57", &mut block);
        }
        let mut types = Vec::new();
        for _ in points {
            varint(0, &mut types);
        }
        varint(2, &mut block);
        stream(&mut block, PHYS_DATA, DICT_NONE, LLT_NONE, PLT_VARINT, points.len(), &types);
        let mut vertices = Vec::new();
        for (x, y) in points {
            varint(zigzag(*x), &mut vertices);
            varint(zigzag(*y), &mut vertices);
        }
        stream(
            &mut block,
            PHYS_DATA,
            DICT_VERTEX,
            LLT_NONE,
            PLT_VARINT,
            points.len() * 2,
            &vertices,
        );
        let classes = vec![class.to_string(); points.len()];
        string_column(&mut block, &classes);
        if let Some(depth) = depth {
            numeric_column(&mut block, depth);
        }
        if let Some(s57) = s57 {
            string_column(&mut block, &vec![s57.to_string(); points.len()]);
        }
        let mut tile = Vec::new();
        varint(block.len() as u64, &mut tile);
        tile.extend_from_slice(&block);
        tile
    }

    pub(crate) fn tile(blocks: &[Vec<u8>]) -> Vec<u8> {
        let mut out = Vec::new();
        for block in blocks {
            out.extend_from_slice(block);
        }
        out
    }

    #[test]
    fn a_synthetic_point_layer_decodes_class_strings_and_depths() {
        let mut block = Vec::new();
        varint(1, &mut block);
        put_string("soundings", &mut block);
        varint(4096, &mut block);
        varint(4, &mut block);
        varint(4, &mut block);
        varint(28, &mut block);
        put_string("class", &mut block);
        varint(26, &mut block);
        put_string("depth", &mut block);
        varint(28, &mut block);
        put_string("s57", &mut block);
        let mut types = Vec::new();
        varint(0, &mut types);
        varint(2, &mut block);
        stream(&mut block, PHYS_DATA, DICT_NONE, LLT_NONE, PLT_VARINT, 1, &types);
        let mut vertices = Vec::new();
        varint(zigzag(10), &mut vertices);
        varint(zigzag(20), &mut vertices);
        stream(&mut block, PHYS_DATA, DICT_VERTEX, LLT_NONE, PLT_VARINT, 2, &vertices);
        string_column(&mut block, &["SOUNDG".to_string()]);
        numeric_column(&mut block, &[7.5]);
        string_column(
            &mut block,
            &["{\"VALSOU\":\"7.5\",\"CATOBS\":\"5\"}".to_string()],
        );
        let mut tile_bytes = Vec::new();
        varint(block.len() as u64, &mut tile_bytes);
        tile_bytes.extend_from_slice(&block);

        let decoded = decode_tile(&tile_bytes).expect("synthetic tile decodes");
        let layer = decoded.layer("soundings").expect("soundings layer");
        assert_eq!(layer.extent, 4096);
        assert_eq!(layer.features.len(), 1);
        let feature = &layer.features[0];
        assert_eq!(feature.class.as_deref(), Some("SOUNDG"));
        assert_eq!(feature.numeric(&["depth"]), Some(7.5));
        assert_eq!(feature.numeric(&["VALSOU"]), Some(7.5));
        assert_eq!(
            feature.text_entry(&["CATOBS"]).map(|(_, value)| value).as_deref(),
            Some("5")
        );
        assert_eq!(feature.geometry, ChartGeometry::Points(vec![(10, 20)]));
        assert!(decoded.gaps.is_empty(), "{:?}", decoded.gaps);
    }

    #[test]
    fn an_empty_tile_and_an_unsupported_block_are_handled_honestly() {
        let empty = decode_tile(&[0]).expect("empty tile");
        assert!(empty.layers.is_empty());
        let err = decode_tile(&[1, 2]).expect_err("tag 2 only");
        assert_eq!(err.kind, MltErrorKind::FormatUnsupported);
        let zero = decode_tile(&[0, 1]).expect_err("zero-length block");
        assert_eq!(zero.kind, MltErrorKind::Malformed);
        let truncated = decode_tile(&[5, 1]).expect_err("block overrun");
        assert_eq!(truncated.kind, MltErrorKind::Malformed);
    }

    #[test]
    fn a_partial_tile_keeps_the_good_layer_and_records_the_bad_block() {
        let good = point_layer("soundings", &[(10, 20)], "SOUNDG", Some(&[7.5]), None);
        let mut bad = Vec::new();
        varint(1, &mut bad);
        varint(2, &mut bad);
        let decoded = decode_tile(&tile(&[good, bad])).expect("partial tile");
        assert_eq!(decoded.layers.len(), 1);
        assert_eq!(decoded.layers[0].name, "soundings");
        assert_eq!(decoded.gaps.len(), 1);
        assert_eq!(decoded.gaps[0].kind, DecodeGapKind::UnsupportedBlock);
    }

    #[test]
    fn malformed_varints_and_truncated_boolean_rle_are_refused() {
        let bytes = [0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x02];
        assert!(Reader::new(&bytes).read_varint().is_err());
        assert!(decode_boolean_rle(&[], 8, 0).is_err());
        assert!(decode_boolean_rle(&[0x00], 8, 1).is_err());
    }

    #[test]
    fn a_short_numeric_column_is_a_gap_not_a_silent_omission() {
        let block = point_layer(
            "soundings",
            &[(10, 20), (30, 40)],
            "SOUNDG",
            Some(&[7.5]),
            None,
        );
        let decoded = decode_tile(&block).expect("tile framing stays readable");
        assert!(decoded.layers.is_empty());
        assert_eq!(decoded.gaps.len(), 1);
        assert_eq!(decoded.gaps[0].kind, DecodeGapKind::MalformedLayer);
    }
}

