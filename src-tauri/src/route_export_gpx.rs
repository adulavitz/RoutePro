// src-tauri/src/route_export_gpx.rs
// Route export: the GPX 1.1 document the export dialog writes (Rules 1, 2 and 11).
//
// What a GPX file is here: every waypoint appears **twice on purpose** — as a `<wpt>` placemark
// (the list a GPS unit imports) and as a `<rtept>` inside one `<rte>` (the ordered route it
// navigates), both in the route's own sequence.  The route's name names the document and the
// route; the waypoint's BRM line (stop, hold, notes) is its `<cmt>`.
//
// Five decisions are load-bearing:
//
//   * **Rust composes and writes the document** from a typed spec — no XML crosses the bridge, and
//     the save dialog, the suggested file name and the writer are `route_export`'s (`save_export_path`,
//     `suggested_file_name`, `write_export_at`), so a second format cannot grow a second dialog.
//   * **Everything textual is escaped** — the five predefined entities, on node text and attribute
//     values alike — and the C0 control characters XML 1.0 cannot carry at all are dropped.
//   * **An empty value is omitted, never written empty**: a waypoint with no name has no `<name>`,
//     and nothing recorded on the BRM line means no `<cmt>`.  A GPS unit reading `<name></name>`
//     shows a blank entry the operator never typed.
//   * **A coordinate that is not a place refuses the export before the save dialog** — the operator
//     is never asked for a file name for a document that cannot be written.
//   * **No `<sym>`**: the waypoint-symbol vocabulary (`wp_circle` …) is RoutePro's own, and mapping
//     it onto GPX's free-text symbol names is a decision nobody has made — inventing one would put
//     a fabricated fact in a file a chart plotter reads.

use serde::Deserialize;
use tauri::AppHandle;

use crate::route_export::{
    coordinate, save_export_path, suggested_file_name, write_export_at, xml_text, RouteExportOutcome,
};

/// One waypoint as the GPX document states it — its position, its name and its BRM comment.
#[derive(Deserialize, Clone, Debug)]
pub struct RouteGpxWaypoint {
    /// The waypoint's name; empty prints no `<name>` element.
    pub name: String,
    /// The BRM line (stop, hold, notes); empty prints no `<cmt>` element.
    pub comment: String,
    /// The waypoint's own fix, in degrees.
    pub lat: f64,
    pub lon: f64,
}

/// What a caller sends for one GPX export — the whole document, minus its serialisation.
#[derive(Deserialize, Clone, Debug)]
pub struct RouteExportGpxSpec {
    /// The route's name: the `<metadata>` / `<rte>` name and the save dialog's suggested file name.
    pub route_name: String,
    /// The `creator` attribute GPX 1.1 requires — the application identity, supplied by the caller.
    pub creator: String,
    pub waypoints: Vec<RouteGpxWaypoint>,
}

/// One `<wpt>` / `<rtept>` element: the position on the element, then the optional `<name>` and
/// `<cmt>` in the order the GPX 1.1 schema fixes.
fn push_waypoint(
    xml: &mut String,
    tag: &str,
    indent: &str,
    index: usize,
    waypoint: &RouteGpxWaypoint,
) -> Result<(), String> {
    let lat = coordinate(waypoint.lat, true, index)?;
    let lon = coordinate(waypoint.lon, false, index)?;
    xml.push_str(&format!("{indent}<{tag} lat=\"{lat}\" lon=\"{lon}\">\n"));
    let name = waypoint.name.trim();
    if !name.is_empty() {
        xml.push_str(&format!("{indent}  <name>{}</name>\n", xml_text(name)));
    }
    let comment = waypoint.comment.trim();
    if !comment.is_empty() {
        xml.push_str(&format!("{indent}  <cmt>{}</cmt>\n", xml_text(comment)));
    }
    xml.push_str(&format!("{indent}</{tag}>\n"));
    Ok(())
}

/// The whole GPX 1.1 document: declaration, `<gpx>` root with its namespace, an optional
/// `<metadata>` name, one `<wpt>` per waypoint, then the `<rte>` with the same waypoints as
/// `<rtept>` in the same order.
///
/// A refusal (an empty `creator`, an unusable coordinate) is returned here, so the command can
/// refuse before it opens the save dialog.
pub fn compose_gpx(spec: &RouteExportGpxSpec) -> Result<String, String> {
    let creator = spec.creator.trim();
    if creator.is_empty() {
        return Err("a GPX document needs a creator — the writer was given none".to_string());
    }
    let name = spec.route_name.trim();
    let mut xml = String::new();
    xml.push_str("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n");
    xml.push_str("<gpx version=\"1.1\" creator=\"");
    xml.push_str(&xml_text(creator));
    xml.push_str("\" xmlns=\"http://www.topografix.com/GPX/1/1\"");
    xml.push_str(" xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\"");
    xml.push_str(
        " xsi:schemaLocation=\"http://www.topografix.com/GPX/1/1 \
         http://www.topografix.com/GPX/1/1/gpx.xsd\">\n",
    );
    if !name.is_empty() {
        xml.push_str("  <metadata>\n");
        xml.push_str(&format!("    <name>{}</name>\n", xml_text(name)));
        xml.push_str("  </metadata>\n");
    }
    for (index, waypoint) in spec.waypoints.iter().enumerate() {
        push_waypoint(&mut xml, "wpt", "  ", index, waypoint)?;
    }
    xml.push_str("  <rte>\n");
    if !name.is_empty() {
        xml.push_str(&format!("    <name>{}</name>\n", xml_text(name)));
    }
    for (index, waypoint) in spec.waypoints.iter().enumerate() {
        push_waypoint(&mut xml, "rtept", "    ", index, waypoint)?;
    }
    xml.push_str("  </rte>\n</gpx>\n");
    Ok(xml)
}

/// Exports a route as a GPX 1.1 file the operator chooses in the native save dialog.
///
/// The document is composed **first**: an unusable spec refuses before a dialog is opened, so the
/// operator is never asked for a file name for a document that cannot be written.  `Ok(None)` is a
/// cancelled dialog — a normal thing to do, never an error (see `route_export::save_export_path`).
#[tauri::command(rename_all = "camelCase")]
pub async fn export_route_gpx(
    app: AppHandle,
    spec: RouteExportGpxSpec,
) -> Result<Option<RouteExportOutcome>, String> {
    let document = compose_gpx(&spec)?;
    let suggested = suggested_file_name(&spec.route_name, "gpx");
    let Some(target) = save_export_path(
        app,
        "Export route as GPX",
        "GPX track file",
        "gpx",
        suggested,
    )
    .await?
    else {
        return Ok(None);
    };
    write_export_at(
        &target,
        document.as_bytes(),
        spec.waypoints.len() as u32,
        "gpx",
    )
    .map(Some)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::time::SystemTime;

    /// A unique scratch directory for one test, removed when the test ends.
    struct Scratch(PathBuf);

    impl Scratch {
        fn new(label: &str) -> Self {
            let unique = SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .map(|elapsed| elapsed.as_nanos())
                .unwrap_or(0);
            let path = std::env::temp_dir().join(format!("tmt-gpx-{label}-{unique}"));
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

    fn waypoint(name: &str, comment: &str, lat: f64, lon: f64) -> RouteGpxWaypoint {
        RouteGpxWaypoint {
            name: name.to_string(),
            comment: comment.to_string(),
            lat,
            lon,
        }
    }

    /// A three-waypoint passage: no comment on the first and last, a full BRM line on the middle.
    fn spec() -> RouteExportGpxSpec {
        RouteExportGpxSpec {
            route_name: "Passage".to_string(),
            creator: "RoutePro 0.1.0".to_string(),
            waypoints: vec![
                waypoint("Start", "", 29.0 + 7.6 / 60.0, -(90.0 + 13.01 / 60.0)),
                waypoint("Mid", "Pilot \u{00b7} hold 12 h \u{00b7} Report to VTS", 30.0, -90.0),
                waypoint("End", "", 31.0, -89.5),
            ],
        }
    }

    #[test]
    fn the_document_is_gpx_11_with_the_declaration_and_the_namespace() {
        let document = compose_gpx(&spec()).expect("document");
        assert!(
            document.starts_with("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<gpx version=\"1.1\""),
            "the declaration and the root must open the file"
        );
        assert!(document.contains("creator=\"RoutePro 0.1.0\""));
        assert!(document.contains("xmlns=\"http://www.topografix.com/GPX/1/1\""));
        assert!(document.contains("xsi:schemaLocation=\"http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd\""));
        assert!(document.contains("  <metadata>\n    <name>Passage</name>\n  </metadata>\n"));
        assert!(document.ends_with("</gpx>\n"));
        // Every element opened is closed, in order: <wpt> … </wpt>, <rtept> … </rtept>, <rte>.
        assert_eq!(
            document.matches("<wpt ").count(),
            document.matches("</wpt>").count()
        );
        assert_eq!(
            document.matches("<rtept ").count(),
            document.matches("</rtept>").count()
        );
        assert_eq!(document.matches("<rte>").count(), 1);
        assert_eq!(document.matches("</rte>").count(), 1);
    }

    #[test]
    fn text_and_attributes_are_escaped() {
        let mut export = spec();
        export.creator = "RoutePro & \"Co\" <beta>".to_string();
        export.waypoints[1].name = "Rock & <Roll> \"quoted\" 'single'".to_string();
        export.waypoints[1].comment = "a < b & c > d".to_string();
        let document = compose_gpx(&export).expect("document");
        assert!(
            document.contains("creator=\"RoutePro &amp; &quot;Co&quot; &lt;beta&gt;\""),
            "the creator attribute must not be able to close its own quotes"
        );
        assert!(document.contains(
            "<name>Rock &amp; &lt;Roll&gt; &quot;quoted&quot; &apos;single&apos;</name>"
        ));
        assert!(document.contains("<cmt>a &lt; b &amp; c &gt; d</cmt>"));
        assert!(
            !document.contains("<Roll>"),
            "an unescaped tag would make the document invalid"
        );
    }

    #[test]
    fn control_characters_xml_cannot_carry_are_dropped() {
        let mut export = spec();
        export.waypoints[0].name = "Start\u{0007}\u{0001} point".to_string();
        let document = compose_gpx(&export).expect("document");
        assert!(document.contains("<name>Start point</name>"));
        assert!(!document.contains('\u{0007}'));
        assert!(!document.contains('\u{0001}'));
        // Tab and newline are legal in XML text and stay.
        export.waypoints[0].name = "Start\tpoint".to_string();
        let kept = compose_gpx(&export).expect("document");
        assert!(kept.contains("<name>Start\tpoint</name>"));
    }

    #[test]
    fn empty_values_are_omitted_rather_than_written_empty() {
        let mut export = spec();
        export.route_name = "   ".to_string();
        export.waypoints[0].name = "  ".to_string();
        export.waypoints[0].comment = "\t".to_string();
        let document = compose_gpx(&export).expect("document");
        assert!(
            !document.contains("<metadata>"),
            "an unnamed route prints no metadata block"
        );
        assert!(
            document.contains("  <wpt lat=\"29.126667\" lon=\"-90.216833\">\n  </wpt>\n"),
            "a waypoint with nothing recorded prints neither <name> nor <cmt>: {document}"
        );
        assert!(
            document.contains("  <rte>\n  "),
            "the route element opens straight into its first <rtept> when it has no name"
        );
        // The other waypoints keep their own name and comment.
        assert!(document.contains("    <name>Mid</name>\n"));
    }

    #[test]
    fn every_waypoint_is_a_wpt_and_an_ordered_rtept() {
        let document = compose_gpx(&spec()).expect("document");
        assert_eq!(document.matches("<wpt ").count(), 3);
        assert_eq!(document.matches("<rtept ").count(), 3);
        // The <rtept> sequence is the route's own order: Start, Mid, End.
        let route = &document[document.find("<rte>").expect("a route element")..];
        let first = route.find("29.126667").expect("waypoint 1");
        let second = route.find("30.000000").expect("waypoint 2");
        let third = route.find("31.000000").expect("waypoint 3");
        assert!(
            first < second && second < third,
            "the <rtept> order must match the route order: {route}"
        );
        // The placemark list is in the same order as the route.
        let placemarks = &document[..document.find("<rte>").expect("a route element")];
        assert!(
            placemarks.find("29.126667").expect("wpt 1")
                < placemarks.find("30.000000").expect("wpt 2")
                && placemarks.find("30.000000").expect("wpt 2")
                    < placemarks.find("31.000000").expect("wpt 3")
        );
    }

    #[test]
    fn the_brm_line_is_the_cmt_element_and_nothing_is_invented() {
        let document = compose_gpx(&spec()).expect("document");
        assert_eq!(
            document.matches("<cmt>").count(),
            2,
            "one <cmt> for the waypoint and one for its <rtept> — the others record nothing"
        );
        assert!(document.contains(
            "<cmt>Pilot \u{00b7} hold 12 h \u{00b7} Report to VTS</cmt>"
        ));
        assert!(!document.contains("<cmt></cmt>"));
    }

    #[test]
    fn an_unusable_coordinate_refuses_before_anything_is_written() {
        let mut export = spec();
        export.waypoints[1].lat = 91.0;
        let refusal = compose_gpx(&export).expect_err("a latitude past the pole is refused");
        assert!(refusal.contains("waypoint 2"), "{refusal}");
        assert!(refusal.contains("latitude"), "{refusal}");

        export.waypoints[1].lat = 30.0;
        export.waypoints[2].lon = f64::NAN;
        let refusal = compose_gpx(&export).expect_err("a NaN longitude is refused");
        assert!(refusal.contains("waypoint 3"), "{refusal}");
        assert!(refusal.contains("longitude"), "{refusal}");
    }

    #[test]
    fn a_missing_creator_refuses() {
        let mut export = spec();
        export.creator = "   ".to_string();
        let refusal = compose_gpx(&export).expect_err("GPX 1.1 requires a creator");
        assert!(refusal.contains("creator"), "{refusal}");
        assert!(
            compose_gpx(&export).is_err(),
            "no document is produced without a creator"
        );
    }

    #[test]
    fn the_written_file_is_the_document() {
        let scratch = Scratch::new("write");
        let target = scratch.path().join("Passage.gpx");
        let document = compose_gpx(&spec()).expect("document");
        let outcome =
            write_export_at(&target, document.as_bytes(), 3, "gpx").expect("written file");
        let on_disk = fs::read(&target).expect("read back");
        assert_eq!(on_disk, document.as_bytes());
        assert_eq!(outcome.path, target.to_string_lossy());
        assert_eq!(outcome.bytes, on_disk.len() as u64);
        assert_eq!(outcome.rows, 3);
        assert!(String::from_utf8_lossy(&on_disk).starts_with("<?xml version=\"1.0\""));
    }
}
