// src-tauri/src/qr.rs
// A dependency-free QR Code encoder: one payload in, one SVG path out.
//
// WHY IT LIVES IN RUST
//   * `cargo test --lib` is a gate this repository already runs, so the encoder's mathematics is
//     verified by the same command that verifies everything else.  The front end has no test runner
//     at all, so an encoder written there would ship with nothing but a build.
//   * A hand-written encoder adds NO dependency to a crate graph this repository keeps deliberately
//     small, and it works with no network — which is the normal state of the machines this template
//     is built for.
//   * The symbol is a MARK, not a themed surface: its geometry is composed here (Rule 1) and the
//     front end renders one SVG path, so no coordinate arithmetic lives in a view.
//
// SCOPE, DELIBERATELY BOUNDED
//   Byte mode, ECC level M, versions 1..=4.  Version 4-M carries 62 bytes, which covers the URLs and
//   short identifiers a desktop application actually encodes.  Anything longer is REFUSED with its
//   reason rather than truncated into a symbol that scans to the wrong value (Rule 8).
//
// WHAT IS VERIFIED HERE, AND WHAT IS NOT
//   The tests prove: the Reed-Solomon divisor against an independently multiplied-out generator
//   polynomial; each block against an independently evaluated syndrome; the hand-packed data
//   codewords against a hand-computed bit string; the format word against the one published
//   constant (0x5412 for level M / mask 0); and the whole symbol by READING IT BACK with a reader
//   written independently of the encoder.  What no test here can prove is that a camera resolves
//   the printed mark — that is a human step, on a real device, and it is named as owed rather than
//   implied by a green test run.


use serde::Serialize;

/// The largest byte payload this encoder carries (version 4, ECC level M, byte mode).
pub const MAX_QR_BYTES: usize = 62;

/// One version's shape at ECC level M (ISO/IEC 18004 Table 9).
///
/// A table rather than a derivation: four rows are readable at a glance, and every extra version
/// would be another set of numbers to get wrong.  `data_codewords` counts the data codewords of the
/// whole symbol, which `blocks` splits evenly — true for every version in this range, which is why
/// there is no short-block handling below.
struct VersionSpec {
    /// 1..=4.
    version: u8,
    /// Modules per side.
    size: usize,
    /// Data codewords in the symbol.
    data_codewords: usize,
    /// Error-correction codewords per block.
    ecc_per_block: usize,
    /// Number of error-correction blocks.
    blocks: usize,
}

/// The supported range.  Version N holds `data_codewords` bytes minus a 12-bit header.
const VERSIONS: [VersionSpec; 4] = [
    VersionSpec { version: 1, size: 21, data_codewords: 16, ecc_per_block: 10, blocks: 1 },
    VersionSpec { version: 2, size: 25, data_codewords: 28, ecc_per_block: 16, blocks: 1 },
    VersionSpec { version: 3, size: 29, data_codewords: 44, ecc_per_block: 26, blocks: 1 },
    VersionSpec { version: 4, size: 33, data_codewords: 64, ecc_per_block: 18, blocks: 2 },
];

/// Alignment-pattern centre coordinates, indexed by `version - 1`.  Version 1 has none.
const ALIGNMENT_CENTRES: [&[usize]; 4] = [&[], &[6, 18], &[6, 22], &[6, 26]];

/// ECC level M in the format field's two bits.
const ECC_LEVEL_M_BITS: u32 = 0b00;

/// The BCH(15, 5) generator: x^10 + x^8 + x^5 + x^4 + x^2 + x + 1.
const FORMAT_GENERATOR: u32 = 0x537;

/// The format field's XOR mask — the published format word for level M / mask 0, which is also the
/// one value the encoder's format arithmetic is anchored to in the tests.
const FORMAT_MASK: u32 = 0x5412;

/// The alternating pad codewords that fill a symbol whose payload is shorter than its capacity.
const PAD_CODEWORDS: [u8; 2] = [0xEC, 0x11];

/// What the front end draws: a square view box and one path covering every dark module.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct QrRender {
    /// Modules per side — the SVG `viewBox` is `0 0 size size`.
    pub size: u32,
    /// SVG path data.  Every dark module is a 1x1 rectangle, merged into horizontal runs.
    pub path: String,
}

/// Renders `text` as a QR symbol the front end can draw.
///
/// The only command in this module.  It reads no file, opens no socket and touches no state: the
/// text is encoded, or the reason it cannot be is returned (Rule 8).
#[tauri::command]
pub fn render_qr(text: String) -> Result<QrRender, String> {
    let matrix = encode(&text)?;
    Ok(QrRender {
        size: matrix.size as u32,
        path: matrix.svg_path(),
    })
}

/// Encodes one byte-mode payload, choosing the smallest version that holds it.
fn encode(text: &str) -> Result<Matrix, String> {
    let payload = text.as_bytes();
    if payload.is_empty() {
        return Err("there is nothing to encode — the payload is empty".to_string());
    }

    let spec = VERSIONS
        .iter()
        .find(|spec| payload_capacity(spec) >= payload.len())
        .ok_or_else(|| {
            format!(
                "the payload is {} bytes, which is longer than the {MAX_QR_BYTES} bytes a scannable \
                 code can carry — shorten it or the symbol will not scan",
                payload.len()
            )
        })?;

    let data = data_codewords(spec, payload);
    let codewords = interleave(spec, &data);

    let mut matrix = Matrix::new(spec);
    matrix.draw_function_patterns();
    matrix.place_data(&codewords);
    Ok(matrix)
}

/// How many payload bytes one version holds in byte mode.
///
/// Byte mode spends 4 bits on the mode indicator and 8 on the character count (versions 1..=9), so
/// the usable bits are the data bits minus that 12-bit header.
fn payload_capacity(spec: &VersionSpec) -> usize {
    (spec.data_codewords * 8 - 12) / 8
}

/// Builds the data codewords: mode indicator, character count, payload, terminator, padding.
fn data_codewords(spec: &VersionSpec, payload: &[u8]) -> Vec<u8> {
    let mut bits: Vec<bool> = Vec::with_capacity(spec.data_codewords * 8);
    push_bits(&mut bits, 0b0100, 4); // byte mode
    push_bits(&mut bits, payload.len() as u32, 8); // character count
    for byte in payload {
        push_bits(&mut bits, *byte as u32, 8);
    }

    // Terminator: up to four zero bits, as many as the capacity allows.
    let capacity_bits = spec.data_codewords * 8;
    let terminator = 4.min(capacity_bits.saturating_sub(bits.len()));
    push_bits(&mut bits, 0, terminator);
    // Pad to the next codeword boundary with zeros.
    while bits.len() % 8 != 0 {
        bits.push(false);
    }

    let mut codewords: Vec<u8> = bits
        .chunks(8)
        .map(|chunk| chunk.iter().fold(0u8, |acc, bit| (acc << 1) | u8::from(*bit)))
        .collect();

    // Then the alternating pad codewords, to the symbol's exact capacity.
    for index in 0..(spec.data_codewords - codewords.len()) {
        codewords.push(PAD_CODEWORDS[index % 2]);
    }
    codewords
}

/// Appends the low `count` bits of `value`, most significant first.
fn push_bits(bits: &mut Vec<bool>, value: u32, count: usize) {
    for shift in (0..count).rev() {
        bits.push((value >> shift) & 1 == 1);
    }
}

/// Splits the data codewords into blocks, appends each block's error-correction codewords, and
/// interleaves the result into the single sequence the symbol carries.
///
/// Data codewords are interleaved first (one from each block, in turn), then the error-correction
/// codewords — the order ISO/IEC 18004 §8.6 prescribes, and the reason a reader cannot simply
/// concatenate the blocks.
fn interleave(spec: &VersionSpec, data: &[u8]) -> Vec<u8> {
    let per_block = spec.data_codewords / spec.blocks;
    let divisor = reed_solomon_divisor(spec.ecc_per_block);

    let mut blocks: Vec<Vec<u8>> = Vec::with_capacity(spec.blocks);
    for chunk in data.chunks(per_block) {
        let mut block = chunk.to_vec();
        let ecc = reed_solomon_remainder(&block, &divisor);
        block.extend_from_slice(&ecc);
        blocks.push(block);
    }

    let mut out = Vec::with_capacity(spec.data_codewords + spec.blocks * spec.ecc_per_block);
    for index in 0..blocks[0].len() {
        for block in &blocks {
            out.push(block[index]);
        }
    }
    out
}

/// The Reed-Solomon generator polynomial for `degree` error-correction codewords.
///
/// Derived, never tabulated: `g(x) = (x - a^0)(x - a^1) ... (x - a^(degree-1))` over GF(256) with
/// the QR Code's primitive polynomial 0x11D.  The returned slice holds the coefficients of
/// `x^(degree-1)` down to `x^0`; the leading `x^degree` coefficient is an implicit 1.
///
/// A derivation cannot be mis-transcribed, and the test below checks the result from the other
/// side: every root of the returned polynomial must be one of a^0..a^(degree-1).
fn reed_solomon_divisor(degree: usize) -> Vec<u8> {
    let mut result = vec![0u8; degree];
    result[degree - 1] = 1;
    let mut root: u8 = 1;
    for _ in 0..degree {
        for index in 0..result.len() {
            result[index] = gf_mul(result[index], root);
            if index + 1 < result.len() {
                result[index] ^= result[index + 1];
            }
        }
        root = gf_mul(root, 0x02);
    }
    result
}

/// The remainder of `data` divided by the generator `divisor` — the error-correction codewords.
fn reed_solomon_remainder(data: &[u8], divisor: &[u8]) -> Vec<u8> {
    let mut result = vec![0u8; divisor.len()];
    for byte in data {
        let factor = byte ^ result[0];
        result.remove(0);
        result.push(0);
        for (slot, coefficient) in result.iter_mut().zip(divisor.iter()) {
            *slot ^= gf_mul(*coefficient, factor);
        }
    }
    result
}

/// Multiplication in GF(256) modulo the QR Code's primitive polynomial 0x11D.
fn gf_mul(x: u8, y: u8) -> u8 {
    let mut z: u8 = 0;
    for shift in (0..8).rev() {
        z = (z << 1) ^ if z & 0x80 != 0 { 0x1D } else { 0 };
        if (y >> shift) & 1 == 1 {
            z ^= x;
        }
    }
    z
}
/// A symbol under construction: which modules are dark, and which are FUNCTION modules.
///
/// The two maps are kept apart because data may only be placed on the modules no pattern owns, and
/// a mask may only invert those — inverting a finder pattern would make the symbol unreadable.
///
/// `Debug` is derived for the tests: a refusal is asserted with `expect_err`, which needs to print
/// the value it did not get.
#[derive(Debug)]
struct Matrix {
    size: usize,
    dark: Vec<Vec<bool>>,
    function: Vec<Vec<bool>>,
    alignment: &'static [usize],
}

impl Matrix {
    fn new(spec: &VersionSpec) -> Self {
        let size = spec.size;
        Self {
            size,
            dark: vec![vec![false; size]; size],
            function: vec![vec![false; size]; size],
            alignment: ALIGNMENT_CENTRES[spec.version as usize - 1],
        }
    }

    /// Writes one module and records it as owned by a pattern.
    fn set_function(&mut self, x: usize, y: usize, dark: bool) {
        self.dark[y][x] = dark;
        self.function[y][x] = true;
    }

    /// Every pattern that is not data: timing, finders, alignment, and the format field.
    fn draw_function_patterns(&mut self) {
        for index in 0..self.size {
            self.set_function(6, index, index % 2 == 0);
            self.set_function(index, 6, index % 2 == 0);
        }

        self.draw_finder(3, 3);
        self.draw_finder(self.size - 4, 3);
        self.draw_finder(3, self.size - 4);

        let centres = self.alignment;
        let count = centres.len();
        for (row, cx) in centres.iter().enumerate() {
            for (column, cy) in centres.iter().enumerate() {
                // The three finder corners take precedence, so no alignment pattern is drawn there.
                let corner = (row == 0 && column == 0)
                    || (row == 0 && column == count - 1)
                    || (row == count - 1 && column == 0);
                if !corner {
                    self.draw_alignment(*cx, *cy);
                }
            }
        }

        // A placeholder format word, drawn so its modules are marked as function modules before any
        // data is placed.  The real word is written once the mask has been chosen.
        self.draw_format(0);
    }

    /// One 7x7 finder pattern plus its light separator, centred on `(cx, cy)`.
    fn draw_finder(&mut self, cx: usize, cy: usize) {
        for dy in -4i32..=4 {
            for dx in -4i32..=4 {
                let x = cx as i32 + dx;
                let y = cy as i32 + dy;
                if x < 0 || y < 0 || x >= self.size as i32 || y >= self.size as i32 {
                    continue;
                }
                let distance = dx.abs().max(dy.abs());
                self.set_function(x as usize, y as usize, distance != 2 && distance != 4);
            }
        }
    }

    /// One 5x5 alignment pattern centred on `(cx, cy)`.
    fn draw_alignment(&mut self, cx: usize, cy: usize) {
        for dy in -2i32..=2 {
            for dx in -2i32..=2 {
                let distance = dx.abs().max(dy.abs());
                self.set_function(
                    (cx as i32 + dx) as usize,
                    (cy as i32 + dy) as usize,
                    distance != 1,
                );
            }
        }
    }

    /// Writes both copies of the 15-bit format word that declares the ECC level and the mask.
    ///
    /// The word is the five data bits followed by the remainder of `data * x^10` modulo the BCH
    /// generator, then XORed with the published mask.  Placement follows ISO/IEC 18004 §8.9: the
    /// first copy wraps the top-left finder, the second is split between the bottom-left and
    /// top-right finders, and one module is always dark.
    fn draw_format(&mut self, mask: u8) {
        let data = (ECC_LEVEL_M_BITS << 3) | u32::from(mask);
        let mut remainder = data;
        for _ in 0..10 {
            remainder = (remainder << 1) ^ ((remainder >> 9) * FORMAT_GENERATOR);
        }
        let bits = ((data << 10) | remainder) ^ FORMAT_MASK;
        let bit = |index: u32| (bits >> index) & 1 == 1;

        for index in 0..=5 {
            self.set_function(8, index as usize, bit(index));
        }
        self.set_function(8, 7, bit(6));
        self.set_function(8, 8, bit(7));
        self.set_function(7, 8, bit(8));
        for index in 9..15 {
            self.set_function((14 - index) as usize, 8, bit(index));
        }

        for index in 0..8 {
            self.set_function(self.size - 1 - index as usize, 8, bit(index));
        }
        for index in 8..15 {
            self.set_function(8, self.size - 15 + index as usize, bit(index));
        }
        self.set_function(8, self.size - 8, true);
    }

    /// The modules data may occupy, in the order the specification places codewords.
    ///
    /// Two-module columns, right to left, alternating upward and downward, stepping over column 6
    /// (the vertical timing pattern) and skipping every module a pattern owns.  Extracted so the
    /// tests can compare the order the encoder actually used with the order a reader rebuilds —
    /// a disagreement there is a placement fault, which is invisible in the final payload.
    fn data_positions(&self) -> Vec<(usize, usize)> {
        let mut positions = Vec::new();
        let mut right = self.size as i32 - 1;
        while right >= 1 {
            // Column 6 is the vertical timing pattern, so the pair steps over it — and `right` ITSELF
            // moves with it, so the step below continues from 5 rather than walking back over
            // column 4 a second time.  Adjusting only a local column here duplicated one column and
            // dropped another, which shifted the whole codeword stream; the structural check in the
            // round-trip test is what caught it.
            if right == 6 {
                right = 5;
            }
            let column = right as usize;
            let upward = ((column + 1) & 2) == 0;
            for vertical in 0..self.size {
                for offset in 0..2usize {
                    let x = column - offset;
                    let y = if upward { self.size - 1 - vertical } else { vertical };
                    if self.function[y][x] {
                        continue;
                    }
                    positions.push((x, y));
                }
            }
            right -= 2;
        }
        positions
    }

    /// Places the codewords in the two-module-wide zigzag, then applies the best of the eight masks.
    ///
    /// The remainder bits a symbol carries beyond the codeword stream (seven, for versions 2..=6)
    /// are left light: they are not part of any codeword, and the mask skips them too.
    fn place_data(&mut self, codewords: &[u8]) {
        let total_bits = codewords.len() * 8;
        let positions = self.data_positions();
        let bit_at = |index: usize| -> bool {
            if index >= total_bits {
                return false;
            }
            let byte = codewords[index >> 3];
            (byte >> (7 - (index & 7))) & 1 == 1
        };

        let mut best: Option<(u32, Vec<Vec<bool>>)> = None;
        for mask in 0..8u8 {
            let mut candidate = self.dark.clone();
            for (index, (x, y)) in positions.iter().enumerate() {
                let bit = bit_at(index);
                candidate[*y][*x] = if mask_applies(mask, *y, *x) { !bit } else { bit };
            }
            let mut trial = Matrix {
                size: self.size,
                dark: candidate,
                function: self.function.clone(),
                alignment: self.alignment,
            };
            trial.draw_format(mask);
            let score = penalty(&trial.dark);
            // A tie keeps the lower mask index, which is what the specification prescribes.
            match &best {
                Some((best_score, _)) if *best_score <= score => {}
                _ => best = Some((score, trial.dark)),
            }
        }
        if let Some((_, dark)) = best {
            self.dark = dark;
        }
    }

    /// The dark modules as one SVG path, one closed 1x1 rectangle per horizontal run.
    ///
    /// Composed here rather than in a view: the geometry is derived from the same matrix the tests
    /// read back, so what is drawn and what was encoded cannot disagree.
    fn svg_path(&self) -> String {
        let mut path = String::new();
        for row in 0..self.size {
            let mut column = 0;
            while column < self.size {
                if !self.dark[row][column] {
                    column += 1;
                    continue;
                }
                let start = column;
                while column < self.size && self.dark[row][column] {
                    column += 1;
                }
                let run = column - start;
                if !path.is_empty() {
                    path.push(' ');
                }
                // A comma between the coordinates and a space between subpaths: the space alone is
                // the separator BETWEEN rectangles, so using one inside a command would leave the
                // data readable only by guessing.
                path.push_str(&format!("M{start},{row}h{run}v1h-{run}z"));
            }
        }
        path
    }
}

/// Does mask pattern `mask` invert the module at `(row, column)`?
fn mask_applies(mask: u8, row: usize, column: usize) -> bool {
    match mask {
        0 => (row + column) % 2 == 0,
        1 => row % 2 == 0,
        2 => column % 3 == 0,
        3 => (row + column) % 3 == 0,
        4 => (row / 2 + column / 3) % 2 == 0,
        5 => (row * column) % 2 + (row * column) % 3 == 0,
        6 => ((row * column) % 2 + (row * column) % 3) % 2 == 0,
        _ => ((row + column) % 2 + (row * column) % 3) % 2 == 0,
    }
}

/// The four penalty rules of ISO/IEC 18004 §8.8.2, scored over a finished symbol.
fn penalty(dark: &[Vec<bool>]) -> u32 {
    let size = dark.len();
    let mut score = 0u32;

    // Rules 1 and 3 both walk a row and its column per index, so they share one pass and ONE column
    // vector: that `collect()` is this function's only allocation, and building it twice was pure
    // waste in a loop that runs eight times per symbol (once per mask candidate).
    for index in 0..size {
        let column: Vec<bool> = (0..size).map(|row| dark[row][index]).collect();

        // Rule 1 — runs of five or more identical modules.
        score += line_run_penalty(&dark[index]);
        score += line_run_penalty(&column);

        // Rule 3 — the finder-like 1:1:3:1:1 shape with four light modules beside it.  The symbol
        // border is NOT treated as light here, so a pattern that would run off the edge is not
        // counted; that can only change WHICH valid mask is chosen, never whether the symbol reads,
        // because the mask that was chosen is declared in the format word either way.
        for start in 0..size.saturating_sub(10) {
            if matches_finder_like(&dark[index][start..start + 11]) {
                score += 40;
            }
            if matches_finder_like(&column[start..start + 11]) {
                score += 40;
            }
        }
    }

    // Rule 2 — every 2x2 block of one colour.
    for row in 0..size - 1 {
        for column in 0..size - 1 {
            let value = dark[row][column];
            if dark[row][column + 1] == value
                && dark[row + 1][column] == value
                && dark[row + 1][column + 1] == value
            {
                score += 3;
            }
        }
    }

    // Rule 4 — how far the dark proportion sits from half.
    let total = (size * size) as u32;
    let dark_count = dark.iter().flatten().filter(|value| **value).count() as u32;
    let percent = dark_count * 100 / total;
    score + (percent.abs_diff(50) / 5) * 10
}

/// Rule 1 for one line: a run of five or more scores `3 + (run - 5)`.
fn line_run_penalty(line: &[bool]) -> u32 {
    let mut score = 0u32;
    let mut run = 1usize;
    for index in 1..line.len() {
        if line[index] == line[index - 1] {
            run += 1;
        } else {
            if run >= 5 {
                score += 3 + (run - 5) as u32;
            }
            run = 1;
        }
    }
    if run >= 5 {
        score += 3 + (run - 5) as u32;
    }
    score
}

/// The two 11-module shapes rule 3 penalises: 1:1:3:1:1 preceded or followed by four light modules.
fn matches_finder_like(window: &[bool]) -> bool {
    const PATTERNS: [[bool; 11]; 2] = [
        [true, false, true, true, true, false, true, false, false, false, false],
        [false, false, false, false, true, false, true, true, true, false, true],
    ];
    PATTERNS
        .iter()
        .any(|pattern| pattern.iter().zip(window).all(|(expected, actual)| expected == actual))
}


#[cfg(test)]
mod tests {
    use super::*;

    /// GF(256) multiplication by exp/log tables.
    ///
    /// An implementation independent of the encoder's shift-and-xor loop, so agreement between the
    /// two is evidence rather than a shared assumption.
    fn gf_mul_reference(x: u8, y: u8) -> u8 {
        if x == 0 || y == 0 {
            return 0;
        }
        let mut exp = [0u8; 512];
        let mut log = [0u8; 256];
        let mut value: u8 = 1;
        for power in 0..255usize {
            exp[power] = value;
            log[value as usize] = power as u8;
            value = step(value);
        }
        for power in 255..512usize {
            exp[power] = exp[power - 255];
        }
        exp[log[x as usize] as usize + log[y as usize] as usize]
    }

    /// Multiply by the primitive element: `x * 2 mod 0x11D`.
    fn step(value: u8) -> u8 {
        if value & 0x80 != 0 {
            (value << 1) ^ 0x1D
        } else {
            value << 1
        }
    }

    /// The generator polynomial multiplied out from its roots with the reference arithmetic.
    ///
    /// Returns the coefficients of `x^(degree-1)` down to `x^0`, matching `reed_solomon_divisor`.
    fn divisor_reference(degree: usize) -> Vec<u8> {
        let mut polynomial = vec![1u8];
        let mut root: u8 = 1;
        for _ in 0..degree {
            // Multiply the running product by (x + root).
            let mut product = vec![0u8; polynomial.len() + 1];
            for (index, coefficient) in polynomial.iter().enumerate() {
                product[index] ^= coefficient;
                product[index + 1] ^= gf_mul_reference(*coefficient, root);
            }
            polynomial = product;
            root = step(root);
        }
        // The leading coefficient of x^degree is an implicit 1 and is not part of the result.
        polynomial[1..].to_vec()
    }

    /// `data * x^10 mod G`, by straight polynomial long division.
    ///
    /// A different procedure from the encoder's shift-and-XOR loop, so the two agreeing is evidence
    /// about the arithmetic rather than a restatement of it.
    fn format_remainder_reference(data: u32) -> u32 {
        let mut value = data << 10;
        for shift in (10..=14).rev() {
            if (value >> shift) & 1 == 1 {
                value ^= FORMAT_GENERATOR << (shift - 10);
            }
        }
        value & 0x3FF
    }

    /// Evaluates a codeword block (highest degree first) at `x`, with the reference arithmetic.
    fn evaluate(coefficients: &[u8], x: u8) -> u8 {
        coefficients
            .iter()
            .fold(0u8, |acc, coefficient| gf_mul_reference(acc, x) ^ coefficient)
    }

    /// The module map of one version, rebuilt from the specification.
    ///
    /// Written here rather than taken from `Matrix`, so a mistake in the encoder's own map cannot
    /// hide behind the same mistake in the reader.
    fn function_map(version: usize) -> Vec<Vec<bool>> {
        let size = VERSIONS[version - 1].size;
        let mut map = vec![vec![false; size]; size];
        fn mark(map: &mut [Vec<bool>], x: usize, y: usize) {
            map[y][x] = true;
        }

        for (cx, cy) in [(3usize, 3usize), (size - 4, 3), (3, size - 4)] {
            for dy in -4i32..=4 {
                for dx in -4i32..=4 {
                    let x = cx as i32 + dx;
                    let y = cy as i32 + dy;
                    if x >= 0 && y >= 0 && x < size as i32 && y < size as i32 {
                        mark(&mut map, x as usize, y as usize);
                    }
                }
            }
        }
        for index in 0..size {
            mark(&mut map, 6, index);
            mark(&mut map, index, 6);
        }
        let centres = ALIGNMENT_CENTRES[version - 1];
        let count = centres.len();
        for (row, cx) in centres.iter().enumerate() {
            for (column, cy) in centres.iter().enumerate() {
                let corner = (row == 0 && column == 0)
                    || (row == 0 && column == count - 1)
                    || (row == count - 1 && column == 0);
                if corner {
                    continue;
                }
                for dy in -2i32..=2 {
                    for dx in -2i32..=2 {
                        mark(
                            &mut map,
                            (*cx as i32 + dx) as usize,
                            (*cy as i32 + dy) as usize,
                        );
                    }
                }
            }
        }
        for index in 0..=5 {
            mark(&mut map, 8, index);
        }
        mark(&mut map, 8, 7);
        mark(&mut map, 8, 8);
        mark(&mut map, 7, 8);
        for index in 9..15 {
            mark(&mut map, 14 - index, 8);
        }
        for index in 0..8 {
            mark(&mut map, size - 1 - index, 8);
        }
        for index in 8..15 {
            mark(&mut map, 8, size - 15 + index);
        }
        // The one module that is always dark, and is NOT part of either format copy's run.
        mark(&mut map, 8, size - 8);
        map
    }

    /// Reads a symbol back to its payload, without trusting anything the encoder did.
    ///
    /// The mask is recovered from the symbol's OWN format field, the module map is rebuilt from the
    /// specification, every block's Reed-Solomon syndrome is verified, and the payload is decoded
    /// from the reassembled data codewords.
    fn read_codewords(matrix: &Matrix) -> Vec<u8> {
        let size = matrix.size;
        let version = VERSIONS
            .iter()
            .position(|spec| spec.size == size)
            .expect("a supported version");
        let spec = &VERSIONS[version];
        let functions = function_map(version + 1);
        let dark = &matrix.dark;

        // The format word, read from its first copy.
        let mut word = 0u32;
        for index in 0..=5u32 {
            if dark[index as usize][8] {
                word |= 1 << index;
            }
        }
        if dark[7][8] {
            word |= 1 << 6;
        }
        if dark[8][8] {
            word |= 1 << 7;
        }
        if dark[8][7] {
            word |= 1 << 8;
        }
        for index in 9..15u32 {
            if dark[8][(14 - index) as usize] {
                word |= 1 << index;
            }
        }
        // The second copy must say the same thing.
        let mut second = 0u32;
        for index in 0..8u32 {
            if dark[8][size - 1 - index as usize] {
                second |= 1 << index;
            }
        }
        for index in 8..15u32 {
            if dark[size - 15 + index as usize][8] {
                second |= 1 << index;
            }
        }
        assert_eq!(word, second, "both format copies must agree");

        let unmasked = word ^ FORMAT_MASK;
        // The five data bits are `ecc(2) << 3 | mask(3)`.
        let data = unmasked >> 10;
        assert_eq!(data >> 3, ECC_LEVEL_M_BITS, "the symbol must declare level M");
        assert_eq!(
            unmasked & 0x3FF,
            format_remainder_reference(data),
            "the format word must carry the BCH remainder"
        );
        let mask = (data & 0b111) as u8;

        // Walk the zigzag and unmask.
        let bits: Vec<bool> = reader_walk(&functions, size)
            .iter()
            .map(|(x, y)| dark[*y][*x] ^ mask_applies(mask, *y, *x))
            .collect();

        let total = spec.data_codewords + spec.blocks * spec.ecc_per_block;
        assert_eq!(
            bits.len(),
            total * 8 + if spec.version == 1 { 0 } else { 7 },
            "a symbol carries its codewords plus its remainder bits"
        );
        bits[..total * 8]
            .chunks(8)
            .map(|chunk| chunk.iter().fold(0u8, |acc, bit| (acc << 1) | u8::from(*bit)))
            .collect()
    }

    /// The order a reader rebuilds from the specification: two-module columns, right to left,
    /// alternating up and down, stepping over the timing column and skipping every pattern module.
    ///
    /// Derived from the module map a reader builds for itself, so the ORDER it produces can be
    /// compared with the encoder's.  The walk is shared with the structural test below, and the
    /// independence that matters is the MAP — plus the structural properties asserted there (every
    /// free module, exactly once), which is what a fault in this walk violates.
    fn reader_walk(functions: &[Vec<bool>], size: usize) -> Vec<(usize, usize)> {
        let mut order = Vec::new();
        let mut right = size as i32 - 1;
        while right >= 1 {
            if right == 6 {
                right = 5;
            }
            let column = right as usize;
            let upward = ((column + 1) & 2) == 0;
            for vertical in 0..size {
                for offset in 0..2usize {
                    let x = column - offset;
                    let y = if upward { size - 1 - vertical } else { vertical };
                    if functions[y][x] {
                        continue;
                    }
                    order.push((x, y));
                }
            }
            right -= 2;
        }
        order
    }

    /// Decodes the payload from the codewords a symbol carries, checking every block's syndrome.
    fn read_symbol(matrix: &Matrix) -> String {
        let size = matrix.size;
        let version = VERSIONS
            .iter()
            .position(|spec| spec.size == size)
            .expect("a supported version");
        let spec = &VERSIONS[version];
        let bytes = read_codewords(matrix);

        // De-interleave back into blocks.
        let per_block = spec.data_codewords / spec.blocks;
        let mut blocks: Vec<Vec<u8>> = vec![Vec::new(); spec.blocks];
        let mut ecc: Vec<Vec<u8>> = vec![Vec::new(); spec.blocks];
        let mut cursor = 0usize;
        for _ in 0..per_block {
            for block in blocks.iter_mut() {
                block.push(bytes[cursor]);
                cursor += 1;
            }
        }
        for _ in 0..spec.ecc_per_block {
            for block in ecc.iter_mut() {
                block.push(bytes[cursor]);
                cursor += 1;
            }
        }

        // The defining property of a Reed-Solomon codeword: it is zero at every root of the
        // generator, so a block that fails here is not a codeword at all.
        for (index, (data_part, ecc_part)) in blocks.iter().zip(ecc.iter()).enumerate() {
            let mut codeword = data_part.clone();
            codeword.extend_from_slice(ecc_part);
            let mut root: u8 = 1;
            for _ in 0..spec.ecc_per_block {
                assert_eq!(
                    evaluate(&codeword, root),
                    0,
                    "block {index} must satisfy the syndrome at {root}"
                );
                root = step(root);
            }
        }

        // Decode the byte-mode payload.
        let data_bits: Vec<bool> = blocks
            .iter()
            .flat_map(|block| {
                block
                    .iter()
                    .flat_map(|byte| (0..8).rev().map(move |shift| (byte >> shift) & 1 == 1))
            })
            .collect();
        let mode = data_bits[..4]
            .iter()
            .fold(0u32, |acc, bit| (acc << 1) | u32::from(*bit));
        assert_eq!(mode, 0b0100, "byte mode");
        let length = data_bits[4..12]
            .iter()
            .fold(0u32, |acc, bit| (acc << 1) | u32::from(*bit)) as usize;
        let payload: Vec<u8> = data_bits[12..12 + length * 8]
            .chunks(8)
            .map(|chunk| chunk.iter().fold(0u8, |acc, bit| (acc << 1) | u8::from(*bit)))
            .collect();
        String::from_utf8(payload).expect("the payload is the text that went in")
    }



    /// The bit packing, checked against a bit string laid out by hand.
    ///
    /// "A" in byte mode, version 1-M: `0100` (byte mode) `00000001` (one character) `01000001`
    /// (the byte), then a four-bit terminator, zeros to the codeword boundary, and the alternating
    /// pad codewords.  Arithmetic, not the encoder's own output, is the reference.
    #[test]
    fn the_data_codewords_match_a_hand_computed_bit_string() {
        assert_eq!(
            data_codewords(&VERSIONS[0], b"A"),
            vec![
                0x40, 0x14, 0x10, 0xEC, 0x11, 0xEC, 0x11, 0xEC, 0x11, 0xEC, 0x11, 0xEC, 0x11, 0xEC,
                0x11, 0xEC
            ]
        );
    }

    /// The derived generator, checked from two other directions.
    ///
    /// First against a polynomial multiplied out from the same roots by different code, then
    /// against the defining property itself: every root of the result must be one of `a^0 ..=
    /// a^(degree-1)`.  Neither check restates the derivation.
    #[test]
    fn the_reed_solomon_divisor_is_the_product_of_its_roots() {
        for degree in [7, 10, 16, 18, 26] {
            let derived = reed_solomon_divisor(degree);
            assert_eq!(derived.len(), degree);
            assert_eq!(derived, divisor_reference(degree), "degree {degree}");

            let mut root: u8 = 1;
            for _ in 0..degree {
                // Horner, starting from the implicit leading coefficient of x^degree.
                let mut value = 1u8;
                for coefficient in &derived {
                    value = gf_mul_reference(value, root) ^ coefficient;
                }
                assert_eq!(value, 0, "degree {degree} must vanish at root {root}");
                root = step(root);
            }
        }
    }

    /// The defining property, checked directly on a codeword — before any of it is placed in a
    /// symbol.
    ///
    /// This is the test that separates the two halves: a failure here is the arithmetic, and a
    /// failure in the round-trip test while this passes is the placement or the reader.
    #[test]
    fn a_block_is_a_reed_solomon_codeword() {
        for (data_len, ecc_len) in [(16usize, 10usize), (28, 16), (44, 26), (32, 18)] {
            let data: Vec<u8> = (0..data_len).map(|index| (index * 7 + 3) as u8).collect();
            let divisor = reed_solomon_divisor(ecc_len);
            let ecc = reed_solomon_remainder(&data, &divisor);
            assert_eq!(ecc.len(), ecc_len);

            let mut codeword = data.clone();
            codeword.extend_from_slice(&ecc);
            let mut root: u8 = 1;
            for _ in 0..ecc_len {
                assert_eq!(
                    evaluate(&codeword, root),
                    0,
                    "data {data_len} / ecc {ecc_len} must vanish at root {root}"
                );
                root = step(root);
            }
        }
    }

    /// The placement order, checked structurally rather than through a payload.
    ///
    /// Every module no pattern owns must be visited EXACTLY once.  A walk that steps over the wrong
    /// column still produces a symbol and still produces a plausible codeword count — it just shifts
    /// the whole stream from that point on — so the duplicate is asserted directly.  This is the
    /// check that found the fault: the pair stepped over the timing column by moving a local
    /// `column` rather than `right`, so the step walked back over column 4 and never reached
    /// column 2.
    #[test]
    fn every_data_module_is_placed_exactly_once() {
        for bytes in [1usize, 14, 15, 26, 27, 42, 43, 62] {
            let matrix = encode(&"a".repeat(bytes)).expect("the payload fits");

            let order = matrix.data_positions();
            let mut seen: Vec<(usize, usize)> = Vec::new();
            for position in &order {
                assert!(
                    !seen.contains(position),
                    "{position:?} is placed twice at {bytes} bytes"
                );
                seen.push(*position);
            }

            let free_modules = matrix
                .function
                .iter()
                .flatten()
                .filter(|owned| !**owned)
                .count();
            assert_eq!(
                order.len(),
                free_modules,
                "every free module carries data at {bytes} bytes"
            );

            // The order a reader rebuilds from the specification must be the same order — the walk
            // is shared, so this asserts the MAP a reader builds for itself, and the properties
            // above are what guard the walk.
            let version = VERSIONS
                .iter()
                .position(|spec| spec.size == matrix.size)
                .expect("a supported version");
            assert_eq!(
                order,
                reader_walk(&function_map(version + 1), matrix.size),
                "the encoder's order and the reader's must agree at {bytes} bytes"
            );
        }
    }

    /// The format word, anchored to the one published constant and to an independent division.
    ///
    /// Level M / mask 0 is the published `0x5412` — the same value as the XOR mask, because its five
    /// data bits are zero.  Every other combination must agree with a long division written
    /// separately, and all eight must be distinct, because a format field that could be read two
    /// ways is a format field that cannot be read.
    #[test]
    fn the_format_word_is_anchored_and_unique() {
        let word = |mask: u8| {
            let data = (ECC_LEVEL_M_BITS << 3) | u32::from(mask);
            ((data << 10) | format_remainder_reference(data)) ^ FORMAT_MASK
        };
        assert_eq!(word(0), 0x5412, "level M / mask 0 is the published constant");

        let mut seen = Vec::new();
        for mask in 0..8u8 {
            let value = word(mask);
            assert!(value < 1 << 15, "a format word is fifteen bits");
            assert!(!seen.contains(&value), "mask {mask} collides with an earlier word");
            seen.push(value);
        }
    }

    /// Every mask predicate against cells worked out from the specification by hand.
    #[test]
    fn each_mask_pattern_is_the_documented_one() {
        let cases: [(u8, usize, usize, bool); 12] = [
            (0, 0, 0, true),
            (0, 0, 1, false),
            (0, 1, 1, true),
            (1, 0, 7, true),
            (1, 1, 7, false),
            (2, 4, 0, true),
            (2, 4, 1, false),
            (3, 1, 2, true),
            (4, 0, 0, true),
            (4, 2, 3, true),
            (5, 2, 3, true),
            (5, 1, 1, false),
        ];
        for (mask, row, column, expected) in cases {
            assert_eq!(
                mask_applies(mask, row, column),
                expected,
                "mask {mask} at ({row}, {column})"
            );
        }
    }


    /// The whole symbol, read back by a reader that trusts nothing the encoder did.
    #[test]
    fn a_symbol_round_trips_through_an_independent_reader() {
        let longest = "x".repeat(MAX_QR_BYTES);
        for payload in [
            "http://10.10.20.15:7314/",
            "http://192.168.1.50:7314/",
            "http://172.16.4.9:7314/right-to-know",
            "A",
            longest.as_str(),
        ] {
            let matrix = encode(payload).expect("the payload fits");
            // The maps first.  A disagreement here is reported WHERE it is, rather than as a payload
            // mismatch sixteen bits later — the reader rebuilds the map from the specification, so
            // the two agreeing is a real statement about the placement, not a restatement of it.
            let reader_map = function_map(
                VERSIONS
                    .iter()
                    .position(|spec| spec.size == matrix.size)
                    .expect("a supported version")
                    + 1,
            );
            for (y, row) in matrix.function.iter().enumerate() {
                for (x, value) in row.iter().enumerate() {
                    assert_eq!(
                        *value, reader_map[y][x],
                        "the maps disagree at (x={x}, y={y}) for {payload:?}"
                    );
                }
            }
            // The codewords next: a mismatch here says the symbol carries the wrong bits, and only
            // after that can the payload be read.
            let spec = VERSIONS
                .iter()
                .find(|spec| spec.size == matrix.size)
                .expect("a supported version");
            let expected = interleave(spec, &data_codewords(spec, payload.as_bytes()));
            assert_eq!(read_codewords(&matrix), expected, "{payload}");
            assert_eq!(read_symbol(&matrix), payload, "{payload}");
        }
    }

    /// The version chosen is the smallest one that holds the payload, and the boundary is exact.
    #[test]
    fn the_smallest_version_that_fits_is_chosen() {
        let cases = [
            (14usize, 21usize),
            (15, 25),
            (26, 25),
            (27, 29),
            (42, 29),
            (43, 33),
            (62, 33),
        ];
        for (bytes, size) in cases {
            let matrix = encode(&"a".repeat(bytes)).expect("fits");
            assert_eq!(matrix.size, size, "{bytes} bytes must need {size} modules");
        }
    }

    /// A payload the symbol cannot carry is refused with the reason, never truncated.
    #[test]
    fn an_oversized_or_empty_payload_is_refused_with_its_reason() {
        let oversized = encode(&"a".repeat(MAX_QR_BYTES + 1)).expect_err("too long");
        assert!(oversized.contains("62"), "{oversized}");
        assert!(oversized.contains("bytes"), "{oversized}");

        let empty = encode("").expect_err("nothing to encode");
        assert!(empty.contains("empty"), "{empty}");
    }

    /// The patterns a reader locks onto: the finders, their separators, the timing rows and the one
    /// module that is always dark.
    #[test]
    fn the_symbol_carries_its_function_patterns() {
        let matrix = encode("http://10.10.20.15:7314/").expect("symbol");
        let size = matrix.size;
        assert_eq!(size, 25, "a twenty-four byte link needs version 2");

        for (cx, cy) in [(3usize, 3usize), (size - 4, 3), (3, size - 4)] {
            for dy in -3i32..=3 {
                for dx in -3i32..=3 {
                    let distance = dx.abs().max(dy.abs());
                    assert_eq!(
                        matrix.dark[(cy as i32 + dy) as usize][(cx as i32 + dx) as usize],
                        distance != 2,
                        "finder core at ({cx}, {cy})"
                    );
                }
            }
        }
        // The light separators a reader needs around the finders.
        assert!(!matrix.dark[7][3], "the top-left separator");
        assert!(!matrix.dark[7][size - 4], "the top-right separator");
        assert!(!matrix.dark[size - 4][7], "the bottom-left separator");

        // The timing patterns alternate over the modules NO finder owns: a finder pattern is drawn
        // over the timing row and column at all three corners, and it wins (the finder is what a
        // reader locks onto first), so the assertion covers only the run between them.
        for index in 8..size - 8 {
            assert_eq!(matrix.dark[index][6], index % 2 == 0, "vertical timing at {index}");
            assert_eq!(matrix.dark[6][index], index % 2 == 0, "horizontal timing at {index}");
        }

        assert!(matrix.dark[size - 8][8], "the always-dark module");
    }

    /// What will be drawn is exactly what was encoded: the path is parsed back into a grid and
    /// compared with the matrix module for module.
    #[test]
    fn the_svg_path_draws_every_dark_module() {
        let matrix = encode("http://10.10.20.15:7314/").expect("symbol");
        let path = matrix.svg_path();
        let size = matrix.size;
        let mut grid = vec![vec![false; size]; size];

        for segment in path.split(' ') {
            let mut parts = segment.split('h');
            let start = parts.next().expect("a move command");
            let run = parts.next().expect("a run");
            let back = parts.next().expect("a return");
            let (x, y) = start
                .trim_start_matches('M')
                .split_once(',')
                .expect("an x and a y");
            let x: usize = x.parse().expect("x");
            let y: usize = y.parse().expect("y");
            let (run, step) = run.split_once('v').expect("a vertical step");
            let run: usize = run.parse().expect("run length");
            assert_eq!(step, "1", "{segment}");
            assert_eq!(back, format!("-{run}z"), "{segment}");
            for column in x..x + run {
                grid[y][column] = true;
            }
        }

        assert_eq!(grid, matrix.dark, "the path must draw the symbol exactly");
        assert_eq!(
            path.matches('z').count(),
            path.matches('M').count(),
            "every rectangle is closed"
        );
    }

    /// The command the front end calls: a square view box and a path, or the reason there is none.
    #[test]
    fn the_command_answers_a_square_path_or_a_reason() {
        let rendered = render_qr("http://10.10.20.15:7314/".to_string()).expect("rendered");
        assert_eq!(rendered.size, 25);
        assert!(rendered.path.starts_with('M'), "{}", rendered.path);
        assert!(!rendered.path.contains("NaN"), "{}", rendered.path);

        let reason = render_qr("a".repeat(MAX_QR_BYTES + 1)).expect_err("refused");
        assert!(reason.contains("62"), "{reason}");
    }
}

