// src-tauri/src/chart_glyphs.rs
// The embedded font range MapLibre may ask for, and the contract for every range it may not.
//
// Label layers make MapLibre fetch `<glyphs>/{fontstack}/{range}.pbf` — one PBF per 256 code points
// per font stack.  With no glyphs URL configured, or one that 404s, labels silently disappear or,
// worse, every exotic character becomes a tile error and an amber banner.  Three decisions:
//
//   * **One stack, embedded.**  `Noto Sans Regular` code points U+0000–U+00FF cover Latin text and
//     digits, ship inside the binary (`include_bytes!`), and need no file, no asset protocol and no
//     network.  The file is Noto Sans Regular (SIL Open Font License 1.1); provenance is recorded in
//     `tile-sandbox-eval/README.md`.
//
//   * **A range this build does not hold is an EMPTY answer, not an error.**  MapLibre renders a
//     missing glyph as blank; throwing instead turns one uncommon character in an `OBJNAM` into a
//     tile-error storm.  Only a malformed range or an unknown font stack is refused, because those
//     mean the style is wrong rather than the data.
//
//   * **The range is validated, never interpolated.**  `z-x-y`-style input reaches a Rust function
//     that accepts only `<digits>-<digits>` within the Unicode range, so the handler cannot be used
//     to name a file.

/// The only font stack this build carries glyphs for — the name a style's `text-font` must use.
pub const FONTSTACK: &str = "Noto Sans Regular";

/// Noto Sans Regular, code points U+0000–U+00FF, as a MapLibre glyph PBF.
const NOTO_SANS_0_255: &[u8] = include_bytes!("../assets/glyphs/noto-sans-regular-0-255.pbf");

/// Highest code point a glyph range may name.
const MAX_CODE_POINT: u32 = 0x10_FFFF;

/// Answers the glyph PBF for one range of one font stack.
///
/// Returns the embedded bytes for the held range, an empty vector for any other well-formed range,
/// and `Err` for a malformed range or an unknown font stack.
pub fn glyphs(fontstack: &str, range: &str) -> Result<Vec<u8>, String> {
    if fontstack.trim() != FONTSTACK {
        return Err(format!(
            "this build carries glyphs only for the font stack \"{FONTSTACK}\" (asked for \"{}\")",
            fontstack.trim()
        ));
    }
    let (start, end) = parse_range(range)?;
    if start == 0 && end == 255 {
        Ok(NOTO_SANS_0_255.to_vec())
    } else {
        // A held-but-empty answer: the range is valid, this build simply has no glyphs for it.
        Ok(Vec::new())
    }
}

/// Parses `<start>-<end>`, refusing anything that is not two ascending code points.
fn parse_range(range: &str) -> Result<(u32, u32), String> {
    let trimmed = range.trim();
    let Some((start, end)) = trimmed.split_once('-') else {
        return Err(format!(
            "\"{trimmed}\" is not a glyph range — expected the form <start>-<end>, e.g. 0-255"
        ));
    };
    let parse = |part: &str| -> Result<u32, String> {
        if part.is_empty() || !part.bytes().all(|byte| byte.is_ascii_digit()) {
            return Err(format!(
                "\"{trimmed}\" is not a glyph range — \"{part}\" is not a number"
            ));
        }
        part.parse::<u32>()
            .map_err(|err| format!("\"{trimmed}\" is not a glyph range ({err})"))
    };
    let start = parse(start)?;
    let end = parse(end)?;
    if start > end || end > MAX_CODE_POINT {
        return Err(format!(
            "\"{trimmed}\" is not a glyph range — a range must ascend and stay below U+{MAX_CODE_POINT:X}"
        ));
    }
    Ok((start, end))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_held_range_is_the_embedded_font() {
        let bytes = glyphs(FONTSTACK, "0-255").expect("the held range");
        assert_eq!(bytes.len(), NOTO_SANS_0_255.len());
        assert!(!bytes.is_empty(), "the embedded range must not be empty");
    }

    #[test]
    fn an_unheld_range_answers_empty_rather_than_failing() {
        let bytes = glyphs(FONTSTACK, "256-511").expect("a valid but unheld range");
        assert!(bytes.is_empty(), "an unheld range renders as blank, not as an error");
    }

    #[test]
    fn a_range_that_is_not_a_range_is_refused() {
        for bad in ["0-255.pbf", "abc", "10-5", "", "0-", "-255", "0-255-9", "0-99999999"] {
            let result = glyphs(FONTSTACK, bad);
            assert!(result.is_err(), "{bad:?} should be refused");
        }
    }

    #[test]
    fn another_font_stack_is_refused() {
        let err = glyphs("Open Sans Bold", "0-255").expect_err("unknown stack");
        assert!(err.contains("Noto Sans Regular"), "{err}");
    }
}
