// src-tauri/src/route_export.rs
// Route export: the RFC-4180 CSV the route export dialog writes (Rules 1, 2 and 11), plus the
// plumbing every export format shares — the sanitised suggested file name, the native save dialog,
// the one writer that records the file, the XML escaper and the coordinate rule (`save_export_path`
// / `write_export_at` / `suggested_file_name` / `xml_text` / `coordinate`).  The GPX writer
// (`route_export_gpx.rs`) and the KML writer (`route_export_kml.rs`) ask this module for all of
// them, so no format can grow a second dialog, a second naming rule or a second escaper.
//
// Three decisions are load-bearing:
//
//   * **The file is composed AND written here.**  The webview hands over a typed spec — the display
//     strings it already formatted (`src/routeReport.ts`, one formatter for the screen and the
//     sheet) plus the raw numbers — and Rust decides the columns, the quoting, the byte-order mark
//     and the file itself.  No CSV text, no path and no file handle crosses the bridge.
//
//   * **The numeric columns are formatted here, at fixed decimals.**  A spreadsheet formula needs a
//     number cell, and a number cell has exactly one shape: `lat_deg` / `lon_deg` at 6 decimals,
//     the distances at 3 (the same 3 the waypoint card prints and `routeLegs` sums into
//     `cumulativeNm`), speeds / minutes / course at 1, a clearance at 2.  A value the record does
//     not carry prints an EMPTY cell — never a fabricated `0`, which a spreadsheet would happily
//     sum into a wrong total.
//
//   * **Text that a spreadsheet would evaluate as a formula is neutralised** with a leading
//     apostrophe (the standard CSV-injection guard).  A waypoint's name is data, never a command —
//     and the guard is applied to text cells only, so a negative longitude stays a number.
//
// The save dialog is the plugin's *Rust* API (`app.dialog().file().blocking_save_file()`), so no
// `dialog:*` permission joins the capability — the same rule `file_ops::pick_file` follows.

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

/// The UTF-8 byte-order mark Excel on Windows needs in order to read `°` and `′` as UTF-8 rather
/// than as the system code page.  Written only when the spec asks for it.
pub const UTF8_BOM: [u8; 3] = [0xEF, 0xBB, 0xBF];

/// RFC 4180's record separator.
const CSV_EOL: &str = "\r\n";

/// Decimal places for the numeric columns — the one place each is decided.  The XML writers take
/// their coordinates through [`coordinate`], which prints them at this same rule.
const DECIMALS_COORD: usize = 6;
const DECIMALS_COURSE: usize = 1;
/// 3 decimals, the same reading the waypoint card prints and `cumulativeNm` accumulates.
const DECIMALS_DISTANCE: usize = 3;
const DECIMALS_SPEED: usize = 1;
const DECIMALS_MINUTES: usize = 1;
const DECIMALS_CLEARANCE: usize = 2;

/// The longest stem the suggested file name may keep, in characters.
const MAX_FILE_STEM_CHARS: usize = 80;

/// The columns of the Summary scope: the display strings the Route Report prints.
const SUMMARY_COLUMNS: [&str; 9] = [
    "wpt_no",
    "name",
    "latitude",
    "longitude",
    "course",
    "distance",
    "speed",
    "leg_time",
    "accum_dist",
];

/// The columns of the Detailed scope: Summary plus the corridor and BRM facts.
const DETAILED_COLUMNS: [&str; 14] = [
    "wpt_no",
    "name",
    "latitude",
    "longitude",
    "course",
    "distance",
    "speed",
    "leg_time",
    "xtd_port",
    "xtd_stbd",
    "turn_radius",
    "symbol",
    "accum_dist",
    "brm_notes",
];

/// The formula-ready numeric columns every scope appends when the caller asks for them.
const NUMERIC_LEG_COLUMNS: [&str; 7] = [
    "lat_deg",
    "lon_deg",
    "course_deg",
    "leg_dist_nm",
    "accum_dist_nm",
    "speed_kts",
    "leg_minutes",
];

/// The formula-ready clearance columns — Detailed only, where XTD and the turn radius are printed.
const NUMERIC_CLEARANCE_COLUMNS: [&str; 3] = ["xtd_port_nm", "xtd_stbd_nm", "turn_radius_nm"];

/// Which rows the export carries — the spreadsheet summary, or the detailed corridor + BRM sheet.
#[derive(Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum RouteExportScope {
    Summary,
    Detailed,
}

impl RouteExportScope {
    /// The scope's own name, for a log record (never for the file).
    fn key(self) -> &'static str {
        match self {
            RouteExportScope::Summary => "summary",
            RouteExportScope::Detailed => "detailed",
        }
    }
}

/// One waypoint row of a CSV export.
///
/// The display strings are the ones `src/routeReport.ts` already formatted (one implementation for
/// the preview, the printed sheet and the export); the numeric fields are the raw values the
/// formula-ready columns print, `None` when the record does not carry one.
#[derive(Deserialize, Clone, Debug)]
pub struct RouteExportRow {
    /// `01` .. — the printed waypoint number.
    pub wpt_no: String,
    pub name: String,
    pub latitude: String,
    pub longitude: String,
    pub course: String,
    pub distance: String,
    pub speed: String,
    pub leg_time: String,
    pub accum_distance: String,
    pub xtd_port: String,
    pub xtd_stbd: String,
    pub turn_radius: String,
    pub symbol: String,
    pub brm_notes: String,
    /// The waypoint's own fix, in degrees.
    pub lat_deg: f64,
    pub lon_deg: f64,
    /// Initial true course of the leg INTO this waypoint (the first waypoint has none).
    pub course_deg: Option<f64>,
    pub leg_dist_nm: Option<f64>,
    /// Cumulative distance through the leg into this waypoint — `routeLegs`' own sum.
    pub accum_dist_nm: Option<f64>,
    pub speed_kts: Option<f64>,
    pub leg_minutes: Option<f64>,
    pub xtd_port_nm: Option<f64>,
    pub xtd_stbd_nm: Option<f64>,
    pub turn_radius_nm: Option<f64>,
}

/// What a caller sends for one CSV export — the whole file, minus its serialisation.
#[derive(Deserialize, Clone, Debug)]
pub struct RouteExportSpec {
    /// The route's name: the save dialog's suggested file name comes from it.
    pub route_name: String,
    pub scope: RouteExportScope,
    /// Append the formula-ready numeric columns beside the display strings.
    pub formula_numeric: bool,
    /// Prefix the file with [`UTF8_BOM`].
    pub utf8_bom: bool,
    pub rows: Vec<RouteExportRow>,
}

/// What the caller gets back: where the file is and what was written.
#[derive(Serialize)]
pub struct RouteExportOutcome {
    /// Absolute path of the written file.
    pub path: String,
    /// Bytes on disk, including the byte-order mark when one was written.
    pub bytes: u64,
    /// Waypoint records written (a CSV header row is not one).
    pub rows: u32,
}

/// The header row for a scope, with the numeric columns appended when they were asked for.
fn columns(scope: RouteExportScope, formula_numeric: bool) -> Vec<&'static str> {
    let mut header = match scope {
        RouteExportScope::Summary => SUMMARY_COLUMNS.to_vec(),
        RouteExportScope::Detailed => DETAILED_COLUMNS.to_vec(),
    };
    if formula_numeric {
        header.extend_from_slice(&NUMERIC_LEG_COLUMNS);
        if scope == RouteExportScope::Detailed {
            header.extend_from_slice(&NUMERIC_CLEARANCE_COLUMNS);
        }
    }
    header
}

/// Text a spreadsheet would evaluate as a formula gets a leading apostrophe.
///
/// A waypoint name or a note is DATA: `=HYPERLINK(...)` in a cell is a command the operator never
/// typed.  Only text cells pass through here — a numeric cell carrying `-90.000000` must stay a
/// number, which is why the guard is not inside `csv_field`.
fn guard_text(value: &str) -> String {
    match value.chars().next() {
        Some(first) if matches!(first, '=' | '+' | '-' | '@' | '\t' | '\r') => format!("'{value}"),
        _ => value.to_string(),
    }
}

/// One RFC-4180 field: quoted when it carries a comma, a quote or a line break, with every quote
/// doubled.  Everything else is written as it stands.
fn csv_field(value: &str) -> String {
    if value.contains([',', '"', '\r', '\n']) {
        format!("\"{}\"", value.replace('"', "\"\""))
    } else {
        value.to_string()
    }
}

/// Fixed-decimal numeric cell.
///
/// `None`, `NaN` and the infinities print an EMPTY field: a leg that cannot be computed has no
/// number, and a fabricated `0` is the one wrong answer a spreadsheet would silently sum.
fn numeric_field(value: Option<f64>, decimals: usize) -> String {
    match value {
        Some(number) if number.is_finite() => format!("{number:.decimals$}"),
        _ => String::new(),
    }
}

/// XML escaping: the five predefined entities, and the C0 control characters XML 1.0 cannot carry
/// at all (tab, LF and CR stay — they are legal).
///
/// One function for node text and attribute values both: `"` and `'` are escaped here too, so a
/// `creator` or a waypoint name cannot close an attribute it was quoted into.  `pub(crate)`: the
/// GPX and KML writers (`route_export_gpx`, `route_export_kml`) share this one escaper.
pub(crate) fn xml_text(value: &str) -> String {
    let mut escaped = String::with_capacity(value.len());
    for character in value.chars() {
        match character {
            '&' => escaped.push_str("&amp;"),
            '<' => escaped.push_str("&lt;"),
            '>' => escaped.push_str("&gt;"),
            '"' => escaped.push_str("&quot;"),
            '\'' => escaped.push_str("&apos;"),
            '\t' | '\n' | '\r' => escaped.push(character),
            other if other.is_control() => {}
            other => escaped.push(other),
        }
    }
    escaped
}

/// A coordinate a placemark document accepts, printed at [`DECIMALS_COORD`] decimals — or the
/// sentence that names the waypoint which has no usable position.
///
/// `latitude` selects the range (90° or 180°) and the word the refusal uses.  Both XML writers
/// ask this before they emit anything, so an unusable position refuses **before** the save dialog
/// opens and the two formats can never disagree about what a usable fix is.
pub(crate) fn coordinate(value: f64, latitude: bool, index: usize) -> Result<String, String> {
    let (limit, label) = if latitude {
        (90.0, "latitude")
    } else {
        (180.0, "longitude")
    };
    if !value.is_finite() || value.abs() > limit {
        return Err(format!(
            "waypoint {} has no usable {label} (read {value})",
            index + 1
        ));
    }
    Ok(numeric_field(Some(value), DECIMALS_COORD))
}

/// The cells of one row, in exactly the order [`columns`] prints them.
fn row_cells(scope: RouteExportScope, formula_numeric: bool, row: &RouteExportRow) -> Vec<String> {
    let mut cells: Vec<String> = vec![
        guard_text(&row.wpt_no),
        guard_text(&row.name),
        guard_text(&row.latitude),
        guard_text(&row.longitude),
        guard_text(&row.course),
        guard_text(&row.distance),
        guard_text(&row.speed),
        guard_text(&row.leg_time),
    ];
    if scope == RouteExportScope::Detailed {
        cells.push(guard_text(&row.xtd_port));
        cells.push(guard_text(&row.xtd_stbd));
        cells.push(guard_text(&row.turn_radius));
        cells.push(guard_text(&row.symbol));
    }
    cells.push(guard_text(&row.accum_distance));
    if scope == RouteExportScope::Detailed {
        cells.push(guard_text(&row.brm_notes));
    }
    if formula_numeric {
        cells.push(numeric_field(Some(row.lat_deg), DECIMALS_COORD));
        cells.push(numeric_field(Some(row.lon_deg), DECIMALS_COORD));
        cells.push(numeric_field(row.course_deg, DECIMALS_COURSE));
        cells.push(numeric_field(row.leg_dist_nm, DECIMALS_DISTANCE));
        cells.push(numeric_field(row.accum_dist_nm, DECIMALS_DISTANCE));
        cells.push(numeric_field(row.speed_kts, DECIMALS_SPEED));
        cells.push(numeric_field(row.leg_minutes, DECIMALS_MINUTES));
        if scope == RouteExportScope::Detailed {
            cells.push(numeric_field(row.xtd_port_nm, DECIMALS_CLEARANCE));
            cells.push(numeric_field(row.xtd_stbd_nm, DECIMALS_CLEARANCE));
            cells.push(numeric_field(row.turn_radius_nm, DECIMALS_CLEARANCE));
        }
    }
    cells
}

/// One record line: every cell escaped, joined with commas, ended with CRLF.
fn csv_line(cells: &[String]) -> String {
    let joined = cells
        .iter()
        .map(|cell| csv_field(cell))
        .collect::<Vec<_>>()
        .join(",");
    format!("{joined}{CSV_EOL}")
}

/// The whole CSV text: a header row, then one row per waypoint.  No BOM — that is bytes, and
/// [`csv_bytes`] applies it.
pub fn compose_csv(spec: &RouteExportSpec) -> String {
    let header = columns(spec.scope, spec.formula_numeric)
        .iter()
        .map(|name| name.to_string())
        .collect::<Vec<_>>();
    let mut text = csv_line(&header);
    for row in &spec.rows {
        text.push_str(&csv_line(&row_cells(
            spec.scope,
            spec.formula_numeric,
            row,
        )));
    }
    text
}

/// The bytes written to disk: an optional UTF-8 BOM followed by the CSV text.
pub fn csv_bytes(spec: &RouteExportSpec) -> Vec<u8> {
    let text = compose_csv(spec);
    let mut bytes = Vec::with_capacity(text.len() + UTF8_BOM.len());
    if spec.utf8_bom {
        bytes.extend_from_slice(&UTF8_BOM);
    }
    bytes.extend_from_slice(text.as_bytes());
    bytes
}

/// The save dialog's suggested file name for a route: its name reduced to safe characters, the
/// format's own extension, and `route-export.<extension>` when nothing usable is left.
///
/// Windows drops a trailing dot or space and refuses a reserved device name, so both are resolved
/// here rather than leaving a save dialog to rename the file silently.  `pub(crate)` because every
/// route export format asks this same function for its suggestion.
pub(crate) fn suggested_file_name(route_name: &str, extension: &str) -> String {
    let mut mapped = String::new();
    for character in route_name.trim().chars() {
        let safe = if character.is_alphanumeric() || matches!(character, '-' | '_') {
            character
        } else {
            '_'
        };
        // Collapse the runs of separators a punctuation-heavy name produces.
        if safe == '_' && mapped.ends_with('_') {
            continue;
        }
        mapped.push(safe);
    }
    let stem: String = mapped
        .trim_matches('_')
        .chars()
        .take(MAX_FILE_STEM_CHARS)
        .collect();
    if stem.is_empty() {
        return format!("route-export.{extension}");
    }
    let stem = if is_reserved_device_name(&stem) {
        format!("route-{stem}")
    } else {
        stem
    };
    format!("{stem}.{extension}")
}

/// The Windows device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1`-`COM9`, `LPT1`-`LPT9`) — reserved
/// with any extension, so a route called `con` cannot become `con.csv`.
fn is_reserved_device_name(stem: &str) -> bool {
    let upper = stem.to_ascii_uppercase();
    if matches!(upper.as_str(), "CON" | "PRN" | "AUX" | "NUL") {
        return true;
    }
    let bytes = upper.as_bytes();
    bytes.len() == 4
        && (upper.starts_with("COM") || upper.starts_with("LPT"))
        && bytes[3].is_ascii_digit()
}

/// The save dialog returns whatever the operator typed: a name with no extension gets the format's
/// own one, so the file opens as the document it is instead of as an untyped file.
fn ensure_extension(path: PathBuf, extension: &str) -> PathBuf {
    if path.extension().is_none() {
        return path.with_extension(extension);
    }
    path
}

/// The native save-dialog flow every route export format shares: a suggested name, the operator's
/// choice, and the format's extension forced on the answer.
///
/// `Ok(None)` means the dialog was cancelled — a normal thing to do, and deliberately not an error
/// (the same contract `pick_directory` / `pick_file` keep).  The dialog runs on a blocking task:
/// a blocking OS call must not stall the runtime's worker, and on Windows it must not be opened
/// inside the webview's IPC callback.
pub(crate) async fn save_export_path(
    app: AppHandle,
    title: &'static str,
    filter_name: &'static str,
    extension: &'static str,
    suggested: String,
) -> Result<Option<PathBuf>, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title(title)
            .add_filter(filter_name, &[extension])
            .set_file_name(suggested)
            .blocking_save_file()
    })
    .await
    .map_err(|err| format!("the save dialog could not be shown ({err})"))?;

    let Some(selection) = picked else {
        log::debug!("route_export: save dialog cancelled");
        return Ok(None);
    };
    let chosen = selection
        .into_path()
        .map_err(|err| format!("the chosen file name could not be resolved ({err})"))?;
    Ok(Some(ensure_extension(chosen, extension)))
}

/// The one place a route export file is written and recorded, for every format.
///
/// `rows` is the count of waypoint records the file carries (the CSV header line is not one), and
/// `format` is the short name the log record and the caller's report both use.
pub(crate) fn write_export_at(
    target: &Path,
    bytes: &[u8],
    rows: u32,
    format: &str,
) -> Result<RouteExportOutcome, String> {
    fs::write(target, bytes).map_err(|err| {
        log::error!(
            "route_export: {} could not be written ({err})",
            target.display()
        );
        format!("{} could not be written ({err})", target.display())
    })?;
    log::info!(
        "route_export: wrote {} ({format}, {rows} waypoint row(s), {} bytes)",
        target.display(),
        bytes.len()
    );
    Ok(RouteExportOutcome {
        path: target.to_string_lossy().into_owned(),
        bytes: bytes.len() as u64,
        rows,
    })
}

/// The CSV write half of the command, split out so a test exercises the exact bytes a command
/// writes.
fn write_csv_at(target: &Path, spec: &RouteExportSpec) -> Result<RouteExportOutcome, String> {
    let bytes = csv_bytes(spec);
    log::debug!(
        "route_export: csv scope={}, formula_numeric={}, bom={}",
        spec.scope.key(),
        spec.formula_numeric,
        spec.utf8_bom
    );
    write_export_at(target, &bytes, spec.rows.len() as u32, "csv")
}

/// Exports a route as a CSV file the operator chooses in the native save dialog.
///
/// `Ok(None)` means the dialog was cancelled (see [`save_export_path`]).
#[tauri::command(rename_all = "camelCase")]
pub async fn export_route_csv(
    app: AppHandle,
    spec: RouteExportSpec,
) -> Result<Option<RouteExportOutcome>, String> {
    let suggested = suggested_file_name(&spec.route_name, "csv");
    let Some(target) = save_export_path(
        app,
        "Export route as CSV",
        "CSV spreadsheet",
        "csv",
        suggested,
    )
    .await?
    else {
        return Ok(None);
    };
    write_csv_at(&target, &spec).map(Some)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::SystemTime;

    /// A unique scratch directory for one test, removed when the test ends.
    struct Scratch(PathBuf);

    impl Scratch {
        fn new(label: &str) -> Self {
            let unique = SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .map(|elapsed| elapsed.as_nanos())
                .unwrap_or(0);
            let path = std::env::temp_dir().join(format!("tmt-export-{label}-{unique}"));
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

    /// A first waypoint: no incoming leg, so every leg value is missing.
    fn first_row() -> RouteExportRow {
        RouteExportRow {
            wpt_no: "01".to_string(),
            name: "Start".to_string(),
            latitude: "29\u{00b0}07.600\u{2032}N".to_string(),
            longitude: "090\u{00b0}13.010\u{2032}W".to_string(),
            course: "\u{2014}".to_string(),
            distance: "\u{2014}".to_string(),
            speed: "\u{2014}".to_string(),
            leg_time: "\u{2014}".to_string(),
            accum_distance: "\u{2014}".to_string(),
            xtd_port: "\u{2014}".to_string(),
            xtd_stbd: "\u{2014}".to_string(),
            turn_radius: "\u{2014}".to_string(),
            symbol: "\u{25cf} wp_circle".to_string(),
            brm_notes: "\u{2014}".to_string(),
            lat_deg: 29.0 + 7.6 / 60.0,
            lon_deg: -(90.0 + 13.01 / 60.0),
            course_deg: None,
            leg_dist_nm: None,
            accum_dist_nm: None,
            speed_kts: None,
            leg_minutes: None,
            xtd_port_nm: None,
            xtd_stbd_nm: None,
            turn_radius_nm: None,
        }
    }

    /// A second waypoint with every leg value computed.
    fn second_row() -> RouteExportRow {
        RouteExportRow {
            wpt_no: "02".to_string(),
            name: "Mid".to_string(),
            latitude: "30\u{00b0}00.000\u{2032}N".to_string(),
            longitude: "090\u{00b0}00.000\u{2032}W".to_string(),
            course: "168\u{00b0} T".to_string(),
            distance: "3.212 NM".to_string(),
            speed: "8.0 Kts".to_string(),
            leg_time: "0 h 24 m".to_string(),
            accum_distance: "3.212 NM".to_string(),
            xtd_port: "0.50 NM".to_string(),
            xtd_stbd: "0.75 NM".to_string(),
            turn_radius: "0.10 NM".to_string(),
            symbol: "\u{25c6} wp_diamond".to_string(),
            brm_notes: "Pilot \u{00b7} hold 12 h \u{00b7} Report to VTS".to_string(),
            lat_deg: 30.0,
            lon_deg: -90.0,
            course_deg: Some(167.64),
            leg_dist_nm: Some(3.2124),
            accum_dist_nm: Some(3.2124),
            speed_kts: Some(8.0),
            leg_minutes: Some(24.093),
            xtd_port_nm: Some(0.5),
            xtd_stbd_nm: Some(0.75),
            turn_radius_nm: Some(0.1),
        }
    }

    fn spec(scope: RouteExportScope, formula_numeric: bool, utf8_bom: bool) -> RouteExportSpec {
        RouteExportSpec {
            route_name: "Passage".to_string(),
            scope,
            formula_numeric,
            utf8_bom,
            rows: vec![first_row(), second_row()],
        }
    }

    /// The CSV text split into its record lines (the trailing CRLF dropped).
    fn lines_of(text: &str) -> Vec<&str> {
        text.trim_end_matches(CSV_EOL).split(CSV_EOL).collect()
    }

    #[test]
    fn a_field_is_quoted_only_when_rfc4180_requires_it() {
        assert_eq!(csv_field("plain"), "plain");
        assert_eq!(csv_field("3.212 NM"), "3.212 NM");
        assert_eq!(csv_field("a,b"), "\"a,b\"");
        assert_eq!(csv_field("he said \"hi\""), "\"he said \"\"hi\"\"\"");
        assert_eq!(csv_field("line\nbreak"), "\"line\nbreak\"");
        assert_eq!(csv_field("carriage\rreturn"), "\"carriage\rreturn\"");
        // A negative number is a number, never text: numeric cells bypass `guard_text` entirely,
        // so a western longitude reaches the file with its minus sign intact.
        assert_eq!(numeric_field(Some(-90.216833), DECIMALS_COORD), "-90.216833");
    }

    #[test]
    fn a_text_cell_that_looks_like_a_formula_is_neutralised() {
        assert_eq!(
            guard_text("=HYPERLINK(\"http://x\")"),
            "'=HYPERLINK(\"http://x\")"
        );
        assert_eq!(guard_text("+1"), "'+1");
        assert_eq!(guard_text("-1"), "'-1");
        assert_eq!(guard_text("@SUM(A1)"), "'@SUM(A1)");
        assert_eq!(guard_text("Start"), "Start");
        assert_eq!(guard_text("\u{2014}"), "\u{2014}");
        // The guard lands on the cell, so RFC-4180 quoting still applies on top of it.
        let mut row = second_row();
        row.name = "=a,b".to_string();
        let mut export = spec(RouteExportScope::Summary, false, false);
        export.rows = vec![row];
        let text = compose_csv(&export);
        assert!(
            text.contains("\"'=a,b\""),
            "an injected comma must still be quoted: {text}"
        );
    }

    #[test]
    fn a_comma_or_quote_in_a_name_survives_a_round_trip() {
        let mut export = spec(RouteExportScope::Summary, false, false);
        export.rows[1].name = "Mid, \"Point\" B".to_string();
        let text = compose_csv(&export);
        let lines = lines_of(&text);
        assert_eq!(lines.len(), 3, "a header plus one line per waypoint");
        assert!(
            lines[2].contains("\"Mid, \"\"Point\"\" B\""),
            "the quoted name must be escaped: {}",
            lines[2]
        );
        assert_eq!(
            lines[1].split(',').count(),
            lines[0].split(',').count(),
            "the comma in the name must not add a column"
        );
    }

    #[test]
    fn the_first_waypoint_prints_empty_numeric_leg_values() {
        let text = compose_csv(&spec(RouteExportScope::Summary, true, false));
        let lines = lines_of(&text);
        // Summary + numeric: nine display columns, then the seven numeric ones.
        let cells: Vec<&str> = lines[1].split(',').collect();
        assert_eq!(cells.len(), 16);
        assert_eq!(cells[0], "01");
        assert_eq!(cells[4], "\u{2014}", "no incoming leg prints the placeholder");
        assert_eq!(cells[8], "\u{2014}");
        assert_eq!(cells[9], "29.126667", "a real coordinate is still a number");
        assert_eq!(cells[10], "-90.216833");
        for (offset, cell) in cells[11..16].iter().enumerate() {
            assert_eq!(
                *cell, "",
                "a missing leg value prints an empty cell (numeric column {offset})"
            );
        }
    }

    #[test]
    fn the_utf8_bom_leads_the_bytes_when_it_is_asked_for() {
        let with_bom = csv_bytes(&spec(RouteExportScope::Summary, false, true));
        assert_eq!(
            &with_bom[..UTF8_BOM.len()],
            &UTF8_BOM,
            "the BOM must be the first three bytes"
        );
        let without_bom = csv_bytes(&spec(RouteExportScope::Summary, false, false));
        assert!(
            !without_bom.starts_with(&UTF8_BOM),
            "no BOM when the option is off"
        );
        assert_eq!(
            &with_bom[UTF8_BOM.len()..],
            &without_bom[..],
            "the BOM changes the prefix and nothing else"
        );
        let text = String::from_utf8(with_bom[UTF8_BOM.len()..].to_vec()).expect("utf-8");
        assert!(
            text.contains("29\u{00b0}07.600\u{2032}N"),
            "the degree sign and prime must survive as UTF-8"
        );
    }

    #[test]
    fn the_formula_ready_numeric_columns_are_named_and_filled() {
        let text = compose_csv(&spec(RouteExportScope::Summary, true, false));
        let lines = lines_of(&text);
        let header: Vec<&str> = lines[0].split(',').collect();
        assert_eq!(
            header[9..].to_vec(),
            vec![
                "lat_deg",
                "lon_deg",
                "course_deg",
                "leg_dist_nm",
                "accum_dist_nm",
                "speed_kts",
                "leg_minutes"
            ]
        );
        let cells: Vec<&str> = lines[2].split(',').collect();
        assert_eq!(
            cells[11..16].to_vec(),
            vec!["167.6", "3.212", "3.212", "8.0", "24.1"],
            "course, distance, accumulator, speed and minutes are numbers a formula can read"
        );

        // Detailed appends the three clearance columns after the shared numeric group.
        let detailed = compose_csv(&spec(RouteExportScope::Detailed, true, false));
        let detailed_lines = lines_of(&detailed);
        let detailed_header: Vec<&str> = detailed_lines[0].split(',').collect();
        assert_eq!(detailed_header.len(), 24);
        assert_eq!(
            detailed_header[21..].to_vec(),
            vec!["xtd_port_nm", "xtd_stbd_nm", "turn_radius_nm"]
        );
        let detailed_cells: Vec<&str> = detailed_lines[2].split(',').collect();
        assert_eq!(detailed_cells[21..].to_vec(), vec!["0.50", "0.75", "0.10"]);
    }

    #[test]
    fn no_numeric_columns_appear_unless_they_are_asked_for() {
        let summary = compose_csv(&spec(RouteExportScope::Summary, false, false));
        let header: Vec<&str> = lines_of(&summary)[0].split(',').collect();
        assert_eq!(header.len(), 9);
        assert!(!header.contains(&"lat_deg"));
        assert!(!summary.contains("167.6"));

        let detailed = compose_csv(&spec(RouteExportScope::Detailed, false, false));
        let detailed_header: Vec<&str> = lines_of(&detailed)[0].split(',').collect();
        assert_eq!(
            detailed_header,
            vec![
                "wpt_no",
                "name",
                "latitude",
                "longitude",
                "course",
                "distance",
                "speed",
                "leg_time",
                "xtd_port",
                "xtd_stbd",
                "turn_radius",
                "symbol",
                "accum_dist",
                "brm_notes"
            ]
        );
    }

    #[test]
    fn every_row_carries_exactly_the_columns_the_header_prints() {
        for scope in [RouteExportScope::Summary, RouteExportScope::Detailed] {
            for formula_numeric in [false, true] {
                let expected = columns(scope, formula_numeric).len();
                assert_eq!(
                    row_cells(scope, formula_numeric, &first_row()).len(),
                    expected,
                    "row width must match the header for {scope:?} / numeric={formula_numeric}"
                );
                assert_eq!(
                    row_cells(scope, formula_numeric, &second_row()).len(),
                    expected
                );
                let text = compose_csv(&spec(scope, formula_numeric, false));
                let lines = lines_of(&text);
                assert_eq!(lines.len(), 3, "a header plus one line per waypoint");
                assert_eq!(lines[0].split(',').count(), expected);
            }
        }
        assert_eq!(columns(RouteExportScope::Summary, true).len(), 16);
        assert_eq!(columns(RouteExportScope::Detailed, true).len(), 24);
    }

    #[test]
    fn a_distance_formats_to_the_three_decimals_the_cumulative_sum_uses() {
        assert_eq!(numeric_field(Some(3.2124), DECIMALS_DISTANCE), "3.212");
        assert_eq!(numeric_field(Some(3.2126), DECIMALS_DISTANCE), "3.213");
        assert_eq!(numeric_field(Some(12.0), DECIMALS_DISTANCE), "12.000");
        // A measured zero leg is a real zero and must print as one.
        assert_eq!(numeric_field(Some(0.0), DECIMALS_DISTANCE), "0.000");
        // A value the record does not carry is empty, never a fabricated zero.
        assert_eq!(numeric_field(None, DECIMALS_DISTANCE), "");
        assert_eq!(numeric_field(Some(f64::NAN), DECIMALS_DISTANCE), "");
        assert_eq!(numeric_field(Some(f64::INFINITY), DECIMALS_DISTANCE), "");
    }

    #[test]
    fn the_written_file_is_the_csv_bytes_with_the_bom() {
        let scratch = Scratch::new("write");
        let target = scratch.path().join("Passage.csv");
        let outcome =
            write_csv_at(&target, &spec(RouteExportScope::Summary, true, true)).expect("written");
        let on_disk = fs::read(&target).expect("read back");
        assert_eq!(outcome.path, target.to_string_lossy());
        assert_eq!(outcome.bytes, on_disk.len() as u64);
        assert_eq!(outcome.rows, 2);
        assert_eq!(&on_disk[..UTF8_BOM.len()], &UTF8_BOM);
        assert_eq!(
            on_disk,
            csv_bytes(&spec(RouteExportScope::Summary, true, true))
        );
    }

    #[test]
    fn a_suggested_file_name_is_a_single_safe_component() {
        assert_eq!(suggested_file_name("Passage", "csv"), "Passage.csv");
        assert_eq!(
            suggested_file_name("  Nord / South 2  ", "csv"),
            "Nord_South_2.csv"
        );
        assert_eq!(suggested_file_name("a:b*c?d", "csv"), "a_b_c_d.csv");
        assert_eq!(suggested_file_name("..", "csv"), "route-export.csv");
        assert_eq!(suggested_file_name("", "csv"), "route-export.csv");
        assert_eq!(suggested_file_name("con", "csv"), "route-con.csv");
        assert_eq!(suggested_file_name("LPT1", "csv"), "route-LPT1.csv");
        assert_eq!(suggested_file_name("COM7", "csv"), "route-COM7.csv");
        assert_eq!(suggested_file_name("Constant", "csv"), "Constant.csv");
        // The same stem serves every export format — only the extension changes.
        assert_eq!(suggested_file_name("Passage", "gpx"), "Passage.gpx");
        assert_eq!(suggested_file_name("con", "gpx"), "route-con.gpx");
        assert_eq!(suggested_file_name("", "gpx"), "route-export.gpx");
    }

    #[test]
    fn a_chosen_name_without_an_extension_gets_the_formats_own() {
        assert_eq!(
            ensure_extension(PathBuf::from("exports").join("Passage"), "csv"),
            PathBuf::from("exports").join("Passage.csv")
        );
        assert_eq!(
            ensure_extension(PathBuf::from("exports").join("Passage.csv"), "csv"),
            PathBuf::from("exports").join("Passage.csv")
        );
        assert_eq!(
            ensure_extension(PathBuf::from("exports").join("Passage"), "gpx"),
            PathBuf::from("exports").join("Passage.gpx")
        );
    }
}
