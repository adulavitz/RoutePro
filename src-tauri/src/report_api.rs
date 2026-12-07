// src-tauri/src/report_api.rs
// The IPC surface over `report.rs`: one command, plus the two rules that surround writing a file.
//
// `report.rs` owns the page layout and nothing else.  Everything that touches the outside world
// lives here — the same split `units_api.rs` holds over `units.rs`.
//
// Three decisions are load-bearing:
//
//   * **The vessel rows are read here, from the row the database holds.**  A caller that sent its own
//     copy of the vessel could send a stale one; the report then contradicts the screen it was
//     generated from.  A caller-supplied row with the same label wins (no duplicate line), and a
//     vessel field that was never recorded is omitted rather than printed blank.
//
//   * **The directory and the file name are composed in Rust.**  `<local data dir>/reports/
//     report-<epoch>.pdf` — no path crosses the bridge, so there is no path to validate and no
//     traversal surface to reason about (Rule 11's path rule, in its strongest form).  The name
//     carries the record's own epoch stamp (Rule 3), and an existing file is never overwritten.
//
//   * **A failed vessel read does not fail the report.**  The reason is recorded (Rule 8) and the
//     report goes out without the vessel block: a support document is more useful than a refusal.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::Serialize;
use tauri::State;

use crate::db::Db;
use crate::report::{self, ReportMeta, ReportSpec};
use crate::settings::get_current_epoch_secs;
use crate::vessel;

/// Subdirectory of the application's local data root that holds generated reports.
pub const REPORTS_DIR: &str = "reports";

/// What a caller gets back: where the file is, how big it is, and what the layout decided.
///
/// A path and three measurements, never the bytes — the webview never holds a document (Rule 1).
/// The caller reveals the file with `openPath` from `src/fileOps.ts`.
#[derive(Serialize)]
pub struct ReportOutcome {
    /// Absolute path of the written PDF.
    pub path: String,
    /// Bytes on disk, measured from the value that was written.
    pub bytes: u64,
    /// Pages the layout produced.
    pub pages: u32,
    /// `"portrait"` or `"landscape"` — echoed so a caller's UI cannot disagree with the file.
    pub orientation: String,
}

/// The vessel's own header rows, minus any label the caller already supplied.
///
/// `supplied` is compared case-insensitively and trimmed: `"IMO number"` and `"imo number "` are the
/// same label to a reader, so they must be the same label here.
fn vessel_rows(record: &vessel::VesselInfo, supplied: &[ReportMeta]) -> Vec<ReportMeta> {
    let taken: Vec<String> = supplied
        .iter()
        .map(|row| row.label.trim().to_lowercase())
        .collect();
    record
        .report_rows()
        .into_iter()
        .filter(|(label, _)| !taken.contains(&label.to_lowercase()))
        .map(|(label, value)| ReportMeta {
            label: label.to_string(),
            value,
        })
        .collect()
}

/// Generates a report PDF and answers with where it landed.
#[tauri::command]
pub async fn generate_report_pdf(
    db: State<'_, Arc<Db>>,
    spec: ReportSpec,
) -> Result<ReportOutcome, String> {
    let db = Arc::clone(&db);
    write_report(&db, spec)
}

/// The implementation, split out so the tests exercise the exact path a command takes.
fn write_report(db: &Db, mut spec: ReportSpec) -> Result<ReportOutcome, String> {
    match vessel::load_vessel_info(db) {
        Ok(Some(record)) => {
            let mut rows = vessel_rows(&record, &spec.metadata);
            rows.append(&mut spec.metadata);
            spec.metadata = rows;
        }
        Ok(None) => {}
        Err(reason) => log::warn!(
            "report: the vessel record could not be read ({reason}); the report goes out without it"
        ),
    }

    let rendered = report::render(&spec)?;

    let directory = db.data_root().join(REPORTS_DIR);
    fs::create_dir_all(&directory).map_err(|err| {
        format!(
            "the reports folder {} could not be created ({err})",
            directory.display()
        )
    })?;
    let target = available_path(&directory, get_current_epoch_secs());
    fs::write(&target, &rendered.bytes)
        .map_err(|err| format!("{} could not be written ({err})", target.display()))?;

    log::info!(
        "report: wrote {} ({} page(s), {} bytes, {})",
        target.display(),
        rendered.pages,
        rendered.bytes.len(),
        spec.orientation.key()
    );

    Ok(ReportOutcome {
        path: target.to_string_lossy().into_owned(),
        bytes: rendered.bytes.len() as u64,
        pages: rendered.pages,
        orientation: spec.orientation.key().to_string(),
    })
}

/// `report-<epoch>.pdf`, with a suffix when that second already has one.
///
/// Two reports in the same second is not an error, and the second must not overwrite the first: the
/// operator may have already sent it.
fn available_path(directory: &Path, epoch: i64) -> PathBuf {
    let base = format!("report-{epoch}");
    let mut candidate = directory.join(format!("{base}.pdf"));
    let mut suffix = 2;
    while candidate.exists() {
        candidate = directory.join(format!("{base}-{suffix}.pdf"));
        suffix += 1;
    }
    candidate
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::SystemTime;

    /// A unique scratch directory holding a real `Db`, removed when the test ends.
    ///
    /// The report is written through `Db::data_root()`, so this is the only harness that exercises
    /// the location rule rather than asserting it.
    struct Scratch(PathBuf);

    impl Scratch {
        fn new(label: &str) -> Self {
            let unique = SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|elapsed| elapsed.as_nanos())
                .unwrap_or(0);
            let path = std::env::temp_dir().join(format!("tmt-report-{label}-{unique}"));
            fs::create_dir_all(&path).expect("scratch directory");
            Self(path)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            // Benign by construction: a temporary directory the OS would reclaim anyway, and a
            // failure to remove it cannot affect any assertion.
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn spec() -> ReportSpec {
        ReportSpec {
            orientation: report::ReportOrientation::Portrait,
            title: "Vessel summary".to_string(),
            subtitle: Some("Weekly operations".to_string()),
            metadata: vec![ReportMeta {
                label: "Station".to_string(),
                value: "Aberdeen".to_string(),
            }],
            body: vec!["The deck crane was inspected on Tuesday.".to_string()],
            footer: Some("TMT-REPORT".to_string()),
        }
    }

    fn record(name: &str) -> vessel::VesselInfo {
        vessel::VesselInfo {
            name: name.to_string(),
            imo_number: "9123456".to_string(),
            ..vessel::VesselInfo::default()
        }
    }

    fn content_of(path: &str) -> String {
        String::from_utf8_lossy(&fs::read(path).expect("written report")).into_owned()
    }

    #[test]
    fn a_report_lands_in_the_reports_folder_as_a_parsable_pdf() {
        let scratch = Scratch::new("landing");
        let db = Db::open(scratch.path()).expect("open");

        let outcome = write_report(&db, spec()).expect("report");
        let path = Path::new(&outcome.path);

        assert!(
            path.starts_with(db.data_root().join(REPORTS_DIR)),
            "the report must land under the data root's reports folder, got {}",
            path.display()
        );
        assert_eq!(outcome.orientation, "portrait");
        assert_eq!(
            fs::metadata(path).expect("metadata").len(),
            outcome.bytes,
            "the reported size must be the size on disk"
        );

        // The bytes are a real document, not a buffer that happens to start with %PDF.
        let doc = lopdf::Document::load_mem(&fs::read(path).expect("read")).expect("parses");
        assert_eq!(doc.get_pages().len() as u32, outcome.pages);
        assert_eq!(outcome.pages, 1);
    }

    #[test]
    fn a_recorded_vessel_joins_the_header() {
        let scratch = Scratch::new("vessel");
        let db = Db::open(scratch.path()).expect("open");
        vessel::write_vessel_info(&db, &record("MV Example")).expect("vessel");

        let outcome = write_report(&db, spec()).expect("report");
        let content = content_of(&outcome.path);

        assert!(content.contains("Vessel: MV Example"), "the name must be in the header");
        assert!(content.contains("IMO number: 9123456"));
        // The caller's own row survives beside them.
        assert!(content.contains("Station: Aberdeen"));
    }

    #[test]
    fn a_caller_supplied_row_wins_over_the_same_vessel_row() {
        let scratch = Scratch::new("dedupe");
        let db = Db::open(scratch.path()).expect("open");
        vessel::write_vessel_info(&db, &record("MV Example")).expect("vessel");

        let mut supplied = spec();
        supplied.metadata = vec![ReportMeta {
            label: "vessel ".to_string(),
            value: "Caller supplied".to_string(),
        }];

        let outcome = write_report(&db, supplied).expect("report");
        let content = content_of(&outcome.path);

        // The caller's label is echoed as it was supplied; only the *value* draw is decided here.
        assert!(content.contains("vessel: Caller supplied"));
        assert!(
            !content.contains("MV Example"),
            "one label must not print twice: {content}"
        );
    }

    #[test]
    fn a_second_report_in_the_same_second_is_not_overwritten() {
        let scratch = Scratch::new("collision");
        let directory = scratch.path().join(REPORTS_DIR);
        fs::create_dir_all(&directory).expect("reports folder");

        let first = available_path(&directory, 1_700_000_000);
        assert_eq!(first.file_name().expect("name"), "report-1700000000.pdf");
        fs::write(&first, b"%PDF-1.7 first").expect("first file");

        let second = available_path(&directory, 1_700_000_000);
        assert_eq!(second.file_name().expect("name"), "report-1700000000-2.pdf");
        assert_eq!(
            fs::read(&first).expect("first still there"),
            b"%PDF-1.7 first",
            "the earlier report must be untouched"
        );
    }
}
