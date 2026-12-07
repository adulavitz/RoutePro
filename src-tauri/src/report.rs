// src-tauri/src/report.rs
// The report layout engine: a `ReportSpec` in, PDF bytes out.
//
// PURE, like `units.rs`: no Tauri state, no database, no filesystem, no logging.  That is what lets
// the layout be tested without a runtime — and it is why `report_api.rs` owns the command, the
// vessel lookup and the write, exactly as `units_api.rs` sits over `units.rs`.
//
// What it draws, in the order a reader sees it:
//
//   * a header — title, optional subtitle and the caller's metadata rows — on the FIRST page;
//   * body paragraphs, word-wrapped and flowed across as many pages as they need;
//   * a footer on EVERY page: the caller's line on the left, `Page N of M` on the right.
//
// Orientation is a page size, not a second layout: portrait is A4 210 x 297 mm, landscape is the
// same sheet turned, and every other measurement is derived from the margin and the content width.

use std::fmt::Write as _;

use lopdf::{dictionary, Dictionary, Document, Object, Stream};
use serde::Deserialize;

/// A4 portrait in PostScript points (210 x 297 mm).  Landscape is the same sheet turned.
const A4_WIDTH: f32 = 595.28;
const A4_HEIGHT: f32 = 841.89;

/// Page margin on every edge.
const MARGIN: f32 = 48.0;

/// Room reserved under the body so the footer never collides with the last line.
const FOOTER_ZONE: f32 = 28.0;

const TITLE_SIZE: f32 = 18.0;
const TITLE_LEADING: f32 = 22.0;
const SUBTITLE_SIZE: f32 = 10.5;
const SUBTITLE_LEADING: f32 = 14.0;
const META_SIZE: f32 = 9.0;
const META_LEADING: f32 = 13.0;
const BODY_SIZE: f32 = 10.0;
const BODY_LEADING: f32 = 14.0;
const FOOTER_SIZE: f32 = 8.0;

/// Breathing room between the header block and the first body line.
const HEADER_GAP: f32 = 14.0;

// shortcut: every glyph is measured at 0.5 em.  Exact widths need the font's own metric table, and
// this template embeds no font — the cost is a slightly conservative wrap and a right-aligned page
// number that can sit a few points off its edge.  Upgrade when a caller needs edge-exact alignment
// (embed a face and read its `/Widths`).
const AVG_CHAR_WIDTH_EM: f32 = 0.5;

/// A sheet orientation.  Serialized lowercase, so `"landscape"` over the bridge means landscape.
#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ReportOrientation {
    Portrait,
    Landscape,
}

impl ReportOrientation {
    /// The page box, `(width, height)`, in points.
    fn page_size(self) -> (f32, f32) {
        match self {
            Self::Portrait => (A4_WIDTH, A4_HEIGHT),
            Self::Landscape => (A4_HEIGHT, A4_WIDTH),
        }
    }

    /// The machine key a caller reads back (`"portrait"` / `"landscape"`).
    pub fn key(self) -> &'static str {
        match self {
            Self::Portrait => "portrait",
            Self::Landscape => "landscape",
        }
    }
}

/// One `label: value` row in the header block — the caller's metadata placeholders, plus whatever
/// the vessel contributes (wired in `report_api.rs`, never here).
#[derive(Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct ReportMeta {
    pub label: String,
    pub value: String,
}

/// Everything one report is made of.
///
/// The front end supplies the copy; this module decides where it lands.  `body` holds paragraphs —
/// an empty entry is a deliberate blank line, and a paragraph longer than the line is wrapped, never
/// clipped.
#[derive(Deserialize, Clone, Debug)]
pub struct ReportSpec {
    pub orientation: ReportOrientation,
    pub title: String,
    #[serde(default)]
    pub subtitle: Option<String>,
    #[serde(default)]
    pub metadata: Vec<ReportMeta>,
    #[serde(default)]
    pub body: Vec<String>,
    /// Printed at the left of every footer — a document reference, a station, a shift.
    #[serde(default)]
    pub footer: Option<String>,
}

/// One positioned piece of text, in points from the page's bottom-left corner.
struct Run {
    x: f32,
    y: f32,
    size: f32,
    bold: bool,
    text: String,
}

/// A rendered report: the bytes plus the page count the layout produced.
///
/// The count is returned rather than re-derived: it is a layout fact, and a caller that parsed the
/// PDF to count pages would be doing this module's work twice.
pub struct RenderedReport {
    pub bytes: Vec<u8>,
    pub pages: u32,
}

/// How many characters fit across `width` at `size`.
fn max_chars(width: f32, size: f32) -> usize {
    ((width / (size * AVG_CHAR_WIDTH_EM)).floor() as usize).max(8)
}

/// Estimated advance width of `text` at `size` (see `AVG_CHAR_WIDTH_EM`).
fn text_width(text: &str, size: f32) -> f32 {
    text.chars().count() as f32 * size * AVG_CHAR_WIDTH_EM
}

/// Splits `text` into lines no longer than `max_chars`, breaking on spaces.
///
/// A single word longer than the whole line is hard-split rather than dropped: a report that hides
/// part of a title because one token was long is worse than one that breaks the token.
fn wrap(text: &str, max_chars: usize) -> Vec<String> {
    let mut lines: Vec<String> = Vec::new();
    let mut current = String::new();

    for word in text.split_whitespace() {
        if word.chars().count() > max_chars {
            if !current.is_empty() {
                lines.push(std::mem::take(&mut current));
            }
            let mut rest: Vec<char> = word.chars().collect();
            while rest.len() > max_chars {
                let tail: Vec<char> = rest.split_off(max_chars);
                lines.push(rest.into_iter().collect());
                rest = tail;
            }
            current = rest.into_iter().collect();
            continue;
        }

        if current.is_empty() {
            current.push_str(word);
        } else if current.chars().count() + 1 + word.chars().count() <= max_chars {
            current.push(' ');
            current.push_str(word);
        } else {
            lines.push(std::mem::take(&mut current));
            current.push_str(word);
        }
    }

    if !current.is_empty() {
        lines.push(current);
    }
    if lines.is_empty() {
        // An intentionally blank paragraph is still a line on the page.
        lines.push(String::new());
    }
    lines
}

/// Lays the report out: one `Vec<Run>` per page, every coordinate absolute.
///
/// Three passes in one function — the header is placed to learn where the body may start, the body
/// is sliced into pages, and only then can the footer say `Page N of M`, because only then is `M`
/// known.
fn layout(spec: &ReportSpec) -> Vec<Vec<Run>> {
    let (width, height) = spec.orientation.page_size();
    let content_width = width - MARGIN * 2.0;
    let bottom = MARGIN + FOOTER_ZONE;

    // ---- header: page one only.  A running header on every page would repeat the whole identity
    // block over the body it is introducing.
    let mut header: Vec<Run> = Vec::new();
    let mut cursor = height - MARGIN - TITLE_LEADING;

    let title = match spec.title.trim() {
        "" => "Report",
        title => title,
    };
    for line in wrap(title, max_chars(content_width, TITLE_SIZE)) {
        header.push(Run {
            x: MARGIN,
            y: cursor,
            size: TITLE_SIZE,
            bold: true,
            text: line,
        });
        cursor -= TITLE_LEADING;
    }

    if let Some(subtitle) = spec
        .subtitle
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        cursor -= 2.0;
        for line in wrap(subtitle, max_chars(content_width, SUBTITLE_SIZE)) {
            header.push(Run {
                x: MARGIN,
                y: cursor,
                size: SUBTITLE_SIZE,
                bold: false,
                text: line,
            });
            cursor -= SUBTITLE_LEADING;
        }
    }

    if !spec.metadata.is_empty() {
        cursor -= 4.0;
        for row in &spec.metadata {
            let label = row.label.trim();
            let value = row.value.trim();
            if label.is_empty() && value.is_empty() {
                continue;
            }
            let text = match (label.is_empty(), value.is_empty()) {
                (true, _) => value.to_string(),
                (_, true) => label.to_string(),
                _ => format!("{label}: {value}"),
            };
            for line in wrap(&text, max_chars(content_width, META_SIZE)) {
                header.push(Run {
                    x: MARGIN,
                    y: cursor,
                    size: META_SIZE,
                    bold: false,
                    text: line,
                });
                cursor -= META_LEADING;
            }
        }
    }

    // ---- body: paragraphs in, wrapped lines out
    let mut body_lines: Vec<String> = Vec::new();
    for paragraph in &spec.body {
        if paragraph.trim().is_empty() {
            body_lines.push(String::new());
        } else {
            body_lines.extend(wrap(paragraph, max_chars(content_width, BODY_SIZE)));
        }
    }

    // ---- pagination
    let mut pages: Vec<Vec<Run>> = Vec::new();
    let mut index = 0;
    let mut first = true;
    loop {
        let mut page: Vec<Run> = Vec::new();
        let mut line_cursor = if first {
            page.append(&mut header);
            cursor - HEADER_GAP
        } else {
            height - MARGIN - BODY_LEADING
        };

        // `placed == 0` guarantees progress: without it, a header that consumed the whole page would
        // leave a loop that can never consume a line.
        let mut placed = 0;
        while index < body_lines.len() && (placed == 0 || line_cursor > bottom) {
            page.push(Run {
                x: MARGIN,
                y: line_cursor,
                size: BODY_SIZE,
                bold: false,
                text: std::mem::take(&mut body_lines[index]),
            });
            index += 1;
            placed += 1;
            line_cursor -= BODY_LEADING;
        }

        pages.push(page);
        first = false;
        if index >= body_lines.len() {
            break;
        }
    }

    // ---- footer: the one element that needs the total, so it is written last
    let total = pages.len();
    for (number, page) in pages.iter_mut().enumerate() {
        let label = format!("Page {} of {total}", number + 1);
        page.push(Run {
            x: width - MARGIN - text_width(&label, FOOTER_SIZE),
            y: MARGIN,
            size: FOOTER_SIZE,
            bold: false,
            text: label,
        });
        if let Some(footer) = spec
            .footer
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            page.push(Run {
                x: MARGIN,
                y: MARGIN,
                size: FOOTER_SIZE,
                bold: false,
                text: footer.to_string(),
            });
        }
    }

    pages
}

/// Escapes one run of text for a PDF literal string.
///
/// `(`, `)` and `\` are the string delimiters and the escape character, so they must be escaped or
/// the content stream ends early.  Anything outside printable ASCII becomes `?`:
// shortcut: no font is embedded, so a non-ASCII glyph would render as whatever the viewer
// substitutes; replacing it is honest and keeps the file valid.  Upgrade with an embedded face and
// a real encoding when a caller needs accented or non-Latin copy.
fn escape_text(text: &str) -> String {
    let mut escaped = String::with_capacity(text.len() + 8);
    for character in text.chars() {
        match character {
            '\\' => escaped.push_str("\\\\"),
            '(' => escaped.push_str("\\("),
            ')' => escaped.push_str("\\)"),
            '\t' => escaped.push(' '),
            character if (' '..='~').contains(&character) => escaped.push(character),
            _ => escaped.push('?'),
        }
    }
    escaped
}

/// One page's content stream: every run positioned absolutely, one text object per run.
///
/// `Tm` per run rather than a relative `Td` walk: a page is a list of independent placements, and
/// absolute positioning means a line can be added without re-deriving every coordinate after it.
fn content_of(runs: &[Run]) -> String {
    let mut content = String::new();
    for run in runs {
        let font = if run.bold { "F2" } else { "F1" };
        // Writing into a String cannot fail; the result is discarded deliberately.
        let _ = writeln!(
            content,
            "BT\n/{font} {size} Tf\n1 0 0 1 {x:.2} {y:.2} Tm\n({text}) Tj\nET",
            size = run.size,
            x = run.x,
            y = run.y,
            text = escape_text(&run.text),
        );
    }
    content
}

/// Lays the report out and encodes it as a PDF.
///
/// One page object per laid-out page, two base-14 fonts shared by all of them, and the page tree and
/// catalog a reader needs to open the file.  Nothing is compressed: a report is a handful of pages,
/// and a plain content stream is what makes `cargo test --lib` able to read the text back out.
pub fn render(spec: &ReportSpec) -> Result<RenderedReport, String> {
    let pages = layout(spec);
    let (width, height) = spec.orientation.page_size();

    let mut doc = Document::with_version("1.7");
    let pages_id = doc.new_object_id();
    let font_regular = doc.add_object(dictionary! {
        "Type" => "Font",
        "Subtype" => "Type1",
        "BaseFont" => "Helvetica",
        "Encoding" => "WinAnsiEncoding",
    });
    let font_bold = doc.add_object(dictionary! {
        "Type" => "Font",
        "Subtype" => "Type1",
        "BaseFont" => "Helvetica-Bold",
        "Encoding" => "WinAnsiEncoding",
    });

    let mut fonts = Dictionary::new();
    fonts.set("F1", font_regular);
    fonts.set("F2", font_bold);
    let mut resources = Dictionary::new();
    resources.set("Font", Object::Dictionary(fonts));

    let mut kids: Vec<Object> = Vec::with_capacity(pages.len());
    for runs in &pages {
        let content_id = doc.add_object(Stream::new(
            Dictionary::new(),
            content_of(runs).into_bytes(),
        ));

        let mut page = Dictionary::new();
        page.set("Type", "Page");
        page.set("Parent", pages_id);
        page.set(
            "MediaBox",
            Object::Array(vec![
                Object::Real(0.0),
                Object::Real(0.0),
                Object::Real(width),
                Object::Real(height),
            ]),
        );
        page.set("Resources", Object::Dictionary(resources.clone()));
        page.set("Contents", content_id);
        kids.push(Object::Reference(doc.add_object(Object::Dictionary(page))));
    }

    let count = kids.len() as i64;
    let mut pages_dict = Dictionary::new();
    pages_dict.set("Type", "Pages");
    pages_dict.set("Kids", Object::Array(kids));
    pages_dict.set("Count", Object::Integer(count));
    doc.objects
        .insert(pages_id, Object::Dictionary(pages_dict));

    let catalog_id = doc.add_object(dictionary! {
        "Type" => "Catalog",
        "Pages" => pages_id,
    });
    doc.trailer.set("Root", catalog_id);

    let mut bytes = Vec::new();
    doc.save_to(&mut bytes)
        .map_err(|err| format!("the report PDF could not be encoded ({err})"))?;

    Ok(RenderedReport {
        bytes,
        pages: count as u32,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec(orientation: ReportOrientation) -> ReportSpec {
        ReportSpec {
            orientation,
            title: "Vessel summary".to_string(),
            subtitle: Some("Weekly operations".to_string()),
            metadata: vec![ReportMeta {
                label: "Vessel".to_string(),
                value: "MV Example".to_string(),
            }],
            body: vec!["The deck crane was inspected on Tuesday.".to_string()],
            footer: Some("TMT-REPORT".to_string()),
        }
    }

    /// The first page's `MediaBox`, read out of the written bytes as `(width, height)`.
    fn media_box(bytes: &[u8]) -> (f32, f32) {
        let doc = Document::load_mem(bytes).expect("the written PDF parses");
        let page_id = *doc.get_pages().values().next().expect("a page");
        let page = doc.get_object(page_id).expect("the page object");
        let Object::Dictionary(page) = page else {
            panic!("a page must be a dictionary");
        };
        let Ok(Object::Array(edges)) = page.get(b"MediaBox") else {
            panic!("MediaBox must be an array");
        };
        let numbers: Vec<f32> = edges
            .iter()
            .map(|edge| match edge {
                Object::Real(value) => *value,
                Object::Integer(value) => *value as f32,
                _ => panic!("MediaBox entries must be numbers"),
            })
            .collect();
        (numbers[2], numbers[3])
    }

    /// Every page's content stream, decoded as text.
    fn page_texts(bytes: &[u8]) -> Vec<String> {
        let doc = Document::load_mem(bytes).expect("the written PDF parses");
        doc.get_pages()
            .values()
            .map(|id| String::from_utf8_lossy(&doc.get_page_content(*id)).into_owned())
            .collect()
    }

    #[test]
    fn orientation_changes_the_page_box_and_nothing_else() {
        let portrait = render(&spec(ReportOrientation::Portrait)).expect("portrait");
        let landscape = render(&spec(ReportOrientation::Landscape)).expect("landscape");

        assert_eq!(portrait.pages, 1);
        assert_eq!(landscape.pages, 1);

        let (portrait_width, portrait_height) = media_box(&portrait.bytes);
        assert!((portrait_width - A4_WIDTH).abs() < 0.5, "got {portrait_width}");
        assert!((portrait_height - A4_HEIGHT).abs() < 0.5, "got {portrait_height}");

        // Landscape is the same sheet turned, not a smaller one.
        let (landscape_width, landscape_height) = media_box(&landscape.bytes);
        assert!((landscape_width - A4_HEIGHT).abs() < 0.5, "got {landscape_width}");
        assert!((landscape_height - A4_WIDTH).abs() < 0.5, "got {landscape_height}");

        assert_eq!(ReportOrientation::Portrait.key(), "portrait");
        assert_eq!(ReportOrientation::Landscape.key(), "landscape");
    }

    #[test]
    fn the_footer_numbers_every_page_of_a_long_body() {
        let mut long = spec(ReportOrientation::Portrait);
        long.body = (1..=120).map(|index| format!("Line {index} of the body.")).collect();

        let rendered = render(&long).expect("rendered");
        assert!(rendered.pages > 1, "120 lines must overflow one page");

        let pages = page_texts(&rendered.bytes);
        assert_eq!(pages.len() as u32, rendered.pages);
        for (index, content) in pages.iter().enumerate() {
            let expected = format!("Page {} of {}", index + 1, rendered.pages);
            assert!(content.contains(&expected), "page {} lacks \"{expected}\"", index + 1);
        }
        // The header lands on the first page only; the footer on all of them.
        assert!(pages[0].contains("Vessel summary"));
        assert!(pages[0].contains("Vessel: MV Example"));
        assert!(pages[0].contains("TMT-REPORT"));
        assert!(pages[rendered.pages as usize - 1].contains("Line 120 of the body."));
    }

    #[test]
    fn a_title_is_escaped_before_it_enters_a_content_stream() {
        let mut awkward = spec(ReportOrientation::Portrait);
        awkward.title = "Report (draft) \\ final".to_string();

        let rendered = render(&awkward).expect("rendered");
        let content = page_texts(&rendered.bytes).remove(0);
        assert!(
            content.contains(r"(Report \(draft\) \\ final) Tj"),
            "the parentheses and the backslash must be escaped: {content}"
        );
    }

    #[test]
    fn an_empty_body_still_produces_one_numbered_page() {
        let mut empty = spec(ReportOrientation::Landscape);
        empty.body.clear();

        let rendered = render(&empty).expect("rendered");
        assert_eq!(rendered.pages, 1);
        assert!(page_texts(&rendered.bytes)[0].contains("Page 1 of 1"));
    }

    #[test]
    fn a_word_longer_than_the_line_is_split_rather_than_dropped() {
        let lines = wrap(&"x".repeat(25), 10);
        assert!(lines.iter().all(|line| line.chars().count() <= 10));
        assert_eq!(lines.concat().chars().count(), 25, "no character may be lost");

        let wrapped = wrap("one two three four", 7);
        assert_eq!(wrapped, vec!["one two", "three", "four"]);
    }
}
