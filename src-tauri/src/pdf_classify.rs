// src-tauri/src/pdf_classify.rs
// PDF classification — the question a text extractor cannot answer.
//
// Reading a PDF's text layer tells you what the document *says*.  This module answers a different,
// coarser question the caller needs before trusting any extracted value: **is this document
// text-based, scanned, image-based or mixed — and which pages are the ones carrying no text?**
//
// A text extractor cannot tell a scan from a deliberately blank page: both come back as the empty
// string, and a caller can only report "no text" for the document as a whole.  `pdf-inspector` samples
// each page's content stream for text operators (Tj/TJ) and image XObjects instead, so a scan is
// reported as a *measured* fact with a per-page map — `scan_pages` — rather than inferred from "the
// extractor came back with nothing".  That per-page map is the whole point: a 40-page binder with a
// scanned cover is a different problem from a fully scanned document.
//
// Two rules shape everything below:
//
//   * **Classification is advisory, never a record.**  Nothing here writes to the database or refuses
//     an import.  It returns a description the caller may act on, exactly as a reader is told "pages
//     3 and 4 are images" and decides what to do about it.
//
//   * **Absence is honest (Rule 8).**  A failure to classify returns an `Err` that the caller logs
//     and surfaces as a notice; it is never reported as `text_based` by omission.  Every string here
//     is one a user can read without a decoder ring.

use std::path::Path;

use serde::Serialize;

/// The classified shape of one PDF, as a review surface renders it.
///
/// This is a *projection* of `pdf_inspector::PdfTypeResult` narrowed to what a caller needs and made
/// serializable for the IPC bridge (Rule 2: the webview receives records, never a foreign crate's
/// internal types).  `pdf_type` is a lowercase token so it matches the `snake_case` field convention
/// the rest of the bridge keeps; `confidence` and the counts are exactly the values the detector
/// measured, not re-derived here.
#[derive(Debug, Clone, Serialize)]
pub struct PdfClassification {
    /// `"text_based"` | `"scanned"` | `"image_based"` | `"mixed"` — the detected type.
    pub pdf_type: String,
    /// The detector's own confidence in `pdf_type`, 0.0–1.0.
    pub confidence: f32,
    /// Pages in the document (read from the file, not estimated).
    pub page_count: u32,
    /// Pages the detector found carrying a usable text layer.
    pub pages_with_text: u32,
    /// 1-based page numbers the detector flagged as needing OCR — the per-page scan map.  Empty for
    /// a cleanly text-based document; contiguous `1..=page_count` for a fully scanned one.
    pub scan_pages: Vec<u32>,
    /// The detector's own recommendation, carried through unchanged.
    pub ocr_recommended: bool,
    /// Reader-facing caveats derived from the classification (never a raw reason code alone).
    pub notices: Vec<String>,
}

/// Classify the PDF at `path` — the front door, and the reason this module is reachable at all.
///
/// The path is validated by `file_ops::absolute_path` and the classification runs on the blocking
/// pool: `pdf-inspector` parses the whole document, and an async command body must not stall the
/// runtime's worker for the duration of a large file.
///
/// Advisory by design: a caller renders the result (or the refusal) and decides what to do.  A
/// failure is returned with its reason, never as a `text_based` default (Rule 8).
#[tauri::command(rename_all = "camelCase")]
pub async fn classify_pdf(path: String) -> Result<PdfClassification, String> {
    let target = crate::file_ops::absolute_path(&path)?;
    tauri::async_runtime::spawn_blocking(move || classify(&target))
        .await
        .map_err(|err| format!("the classification task did not complete ({err})"))?
}

/// Classify the PDF at `path`, returning the caller-ready projection or a human-readable reason.
///
/// The reason string is deliberately the caller-facing sentence (Rule 8): a caller logs it and folds
/// it into its own notices rather than swallowing it, and it never claims a type.
pub fn classify(path: &Path) -> Result<PdfClassification, String> {
    let detected = pdf_inspector::detect_pdf_type(path).map_err(|err| {
        // `PdfError`'s Display already names the cause ("not a PDF", an I/O error, …); prefixing it
        // with the file keeps the record unambiguous in a log with several documents in flight.
        format!("could not classify {}: {err}", path.display())
    })?;

    let pdf_type = match detected.pdf_type {
        pdf_inspector::PdfType::TextBased => "text_based",
        pdf_inspector::PdfType::Scanned => "scanned",
        pdf_inspector::PdfType::ImageBased => "image_based",
        pdf_inspector::PdfType::Mixed => "mixed",
    }
    .to_string();

    let mut scan_pages = detected.pages_needing_ocr.clone();
    scan_pages.sort_unstable();
    scan_pages.dedup();

    let notices = build_notices(&pdf_type, detected.page_count, &scan_pages);

    log::debug!(
        "pdf: classified {} as {pdf_type} (confidence {:.2}, {} scan page(s) of {})",
        path.display(),
        detected.confidence,
        scan_pages.len(),
        detected.page_count
    );

    Ok(PdfClassification {
        pdf_type,
        confidence: detected.confidence,
        page_count: detected.page_count,
        pages_with_text: detected.pages_with_text,
        scan_pages,
        ocr_recommended: detected.ocr_recommended,
        notices,
    })
}

/// The reader-facing sentences derived from a classification — never a bare type token.
///
/// A text-based document earns no notice: there is nothing degraded to report, and a notice on every
/// clean document trains a reader to ignore notices.  The three degraded shapes each say *how much*
/// of the document is affected, because "one page" and "all forty" call for different work.
fn build_notices(pdf_type: &str, page_count: u32, scan_pages: &[u32]) -> Vec<String> {
    let scanned = scan_pages.len();
    match pdf_type {
        "scanned" => vec![format!(
            "This document has no text layer on any page ({scanned} of {page_count}); text \
             extraction is substantially degraded and every value needs manual confirmation."
        )],
        "image_based" => vec![format!(
            "This document is mostly images with little extractable text ({scanned} of {page_count} \
             pages need OCR); treat any extracted values as candidates, not results."
        )],
        "mixed" => vec![format!(
            "This document mixes text and scanned pages ({scanned} of {page_count} pages have no \
             text layer, listed in scan_pages); values read from those pages are unreliable."
        )],
        // `text_based` and any unforeseen token: no invented notice.
        _ => Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    /// A unique scratch directory per test, removed when it ends — the same hygiene the database
    /// tests keep.
    struct Scratch(PathBuf);

    impl Scratch {
        fn new(label: &str) -> Self {
            let unique = format!(
                "tmt-classify-{label}-{}-{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|elapsed| elapsed.subsec_nanos())
                    .unwrap_or(0)
            );
            let path = std::env::temp_dir().join(unique);
            fs::create_dir_all(&path).expect("scratch dir");
            Self(path)
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    /// A real, parseable PDF with a genuine text layer: one Helvetica page drawn with `Tj`
    /// operators, so the detector sees the text operators it classifies on.
    ///
    /// Written through `lopdf` rather than by hand: a hand-assembled xref table is the kind of
    /// fixture that silently stops being a valid PDF, and then a green test proves nothing.
    fn write_text_pdf(dir: &Path, name: &str, lines: &[&str]) -> PathBuf {
        use lopdf::{dictionary, Document, Object, Stream};
        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let font_id = doc.add_object(dictionary! {
            "Type" => "Font",
            "Subtype" => "Type1",
            "BaseFont" => "Helvetica",
            "Encoding" => "WinAnsiEncoding",
        });
        let resources_id = doc.add_object(dictionary! {
            "Font" => dictionary! { "F1" => font_id },
        });
        let mut content = String::from("BT /F1 12 Tf 72 720 Td ");
        for (index, line) in lines.iter().enumerate() {
            if index > 0 {
                content.push_str("0 -16 Td ");
            }
            let escaped = line
                .replace('\\', "\\\\")
                .replace('(', "\\(")
                .replace(')', "\\)");
            content.push_str(&format!("({escaped}) Tj "));
        }
        content.push_str("ET");
        let content_id = doc.add_object(Stream::new(dictionary! {}, content.into_bytes()));
        let page_id = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), 612.into(), 792.into()],
            "Resources" => resources_id,
            "Contents" => content_id,
        });
        let pages_dict = dictionary! {
            "Type" => "Pages",
            "Kids" => vec![Object::Reference(page_id)],
            "Count" => 1,
        };
        doc.objects.insert(pages_id, Object::Dictionary(pages_dict));
        let catalog_id = doc.add_object(dictionary! {
            "Type" => "Catalog",
            "Pages" => pages_id,
        });
        doc.trailer.set("Root", catalog_id);
        let path = dir.join(name);
        doc.save(&path).expect("save text pdf");
        path
    }

    /// A real, parseable PDF with **no** text operators and **no** images: a page whose content
    /// stream draws nothing.  The detector reads `total_text_ops == 0` and returns `Scanned`.
    fn write_blank_pdf(dir: &Path, name: &str) -> PathBuf {
        use lopdf::{dictionary, Document, Object, Stream};
        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let content_id = doc.add_object(Stream::new(dictionary! {}, Vec::new()));
        let page_id = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), 612.into(), 792.into()],
            "Contents" => content_id,
        });
        let pages_dict = dictionary! {
            "Type" => "Pages",
            "Kids" => vec![Object::Reference(page_id)],
            "Count" => 1,
        };
        doc.objects.insert(pages_id, Object::Dictionary(pages_dict));
        let catalog_id = doc.add_object(dictionary! {
            "Type" => "Catalog",
            "Pages" => pages_id,
        });
        doc.trailer.set("Root", catalog_id);
        let path = dir.join(name);
        doc.save(&path).expect("save blank pdf");
        path
    }

    #[test]
    fn a_text_pdf_classifies_as_text_based_with_no_scan_pages() {
        let scratch = Scratch::new("text");
        let path = write_text_pdf(
            &scratch.0,
            "report.pdf",
            &[
                "QUARTERLY OPERATIONS REPORT",
                "Owner: Example Holdings Ltd",
                "Reference: Q3-2026",
                "Total logged: 1,204",
            ],
        );

        let result = classify(&path).expect("classify text pdf");
        assert_eq!(result.pdf_type, "text_based");
        assert_eq!(result.page_count, 1);
        assert!(
            result.scan_pages.is_empty(),
            "a text document should carry no scan pages: {:?}",
            result.scan_pages
        );
        assert!(
            result.notices.is_empty(),
            "a clean text document earns no notice: {:?}",
            result.notices
        );
    }

    #[test]
    fn a_page_with_no_text_layer_classifies_as_scanned_with_a_notice() {
        let scratch = Scratch::new("scan");
        let path = write_blank_pdf(&scratch.0, "scan.pdf");

        let result = classify(&path).expect("classify blank pdf");
        assert_eq!(result.pdf_type, "scanned");
        assert!(result.ocr_recommended, "a scanned document must recommend OCR");
        assert!(
            !result.notices.is_empty(),
            "a degraded document must say so in a notice"
        );
        assert!(
            result.notices[0].contains("no text layer"),
            "the notice should name the degradation: {:?}",
            result.notices
        );
    }

    #[test]
    fn a_truncated_or_missing_file_is_an_error_not_a_type() {
        let scratch = Scratch::new("truncated");
        let path = scratch.0.join("missing.pdf");
        // The path does not exist: classification must refuse with a reason, never invent a type.
        let err = classify(&path).expect_err("a missing file must not classify");
        assert!(
            err.contains("could not classify"),
            "the reason should name the operation: {err}"
        );

        // A file that exists but is not a PDF must be refused the same way — the failure mode a
        // caller is most likely to hit, since a picker can return anything.
        let not_pdf = scratch.0.join("notes.pdf");
        fs::write(&not_pdf, b"this is not a PDF at all").expect("write non-pdf");
        let err = classify(&not_pdf).expect_err("a non-PDF must not classify");
        assert!(
            err.contains("could not classify"),
            "the reason should name the operation: {err}"
        );
    }
}



