// src-tauri/src/route_export_kml.rs
// Route export: the KML 2.2 document the export dialog writes (Rules 1, 2 and 11).
//
// What a KML file is here: two folders inside one `<Document>` — **Waypoints**, a `<Placemark>` pin
// (`<Point>`) per waypoint with its name and a balloon description, and **Route**, one `<Placemark>`
// carrying a tessellated `<LineString>` that joins the waypoints in the route's order.
//
// Five decisions are load-bearing:
//
//   * **KML coordinates are `lon,lat`** — longitude first, the opposite of GPX's `lat` / `lon`
//     attributes and of every table in this application.  The pair is built once, as
//     `(lon, lat)`, and that tuple is the only place the order is written.
//   * **Rust composes and writes the document** from a typed spec, through the same plumbing every
//     export format uses (`save_export_path`, `suggested_file_name`, `write_export_at`, `coordinate`,
//     `xml_text` in `route_export.rs`) — no KML text, no path crosses the bridge.
//   * **A coordinate that is not a place refuses BEFORE the save dialog opens**, naming the
//     waypoint — the same refusal GPX gives, from the same `coordinate` helper.
//   * **A balloon line is printed only when the record carries its fact**: the first waypoint has
//     no leg, so its description has no Course / Distance / Speed line at all — never `Distance: —`
//     and never a fabricated zero.  The description is plain text (no HTML), one `Label: value`
//     line per fact.
//   * **No altitude**: KML's third coordinate value is optional and a waypoint records no height —
//     writing `,0` would be an invented elevation.  A route with fewer than two waypoints has no
//     `<LineString>` (a track needs two points) but keeps its waypoint pins.

use serde::Deserialize;
use tauri::AppHandle;

use crate::route_export::{
    coordinate, save_export_path, suggested_file_name, write_export_at, xml_text, RouteExportOutcome,
};

/// The KML 2.2 namespace every document declares.
const KML_NAMESPACE: &str = "http://www.opengis.net/kml/2.2";

/// One waypoint as the KML document states it.
///
/// The balloon facts are the caller's own formatted strings (`src/routeReport.ts` /
/// `src/routeExport.ts` format them once); a fact the record does not carry is `None`, and its
/// line is left out of the description rather than printed empty.
#[derive(Deserialize, Clone, Debug)]
pub struct RouteKmlWaypoint {
    /// The waypoint's name; empty prints no `<name>` element.
    pub name: String,
    /// The position line (`29°07.600′N, 090°13.010′W`), or `None`.
    pub position: Option<String>,
    /// The leg INTO this waypoint — the first waypoint has no leg, so all three are `None` there.
    pub course: Option<String>,
    pub distance: Option<String>,
    pub speed: Option<String>,
    /// The BRM line (stop, hold, notes), or `None` when nothing is recorded.
    pub brm: Option<String>,
    /// The waypoint's own fix, in degrees.
    pub lat: f64,
    pub lon: f64,
}

/// What a caller sends for one KML export — the whole document, minus its serialisation.
#[derive(Deserialize, Clone, Debug)]
pub struct RouteExportKmlSpec {
    /// The route's name: the `<Document>` and route `<Placemark>` names, and the save dialog's
    /// suggested file name.
    pub route_name: String,
    pub waypoints: Vec<RouteKmlWaypoint>,
}

/// The balloon text: one `Label: value` line per fact the record carries.
///
/// A fact the record does not carry prints NO line — the first waypoint has no incoming leg, so it
/// has no Course / Distance / Speed line at all, never a placeholder and never a fabricated zero.
fn description(waypoint: &RouteKmlWaypoint) -> String {
    let facts: [(&str, &Option<String>); 5] = [
        ("Position", &waypoint.position),
        ("Course", &waypoint.course),
        ("Distance", &waypoint.distance),
        ("Speed", &waypoint.speed),
        ("BRM", &waypoint.brm),
    ];
    let mut lines: Vec<String> = Vec::new();
    for (label, value) in facts {
        if let Some(text) = value.as_deref().map(str::trim) {
            if !text.is_empty() {
                lines.push(format!("{label}: {text}"));
            }
        }
    }
    lines.join("\n")
}

/// One waypoint pin: `<Placemark>` with its name, its description and a `<Point>`.
///
/// `coordinates` is the `(lon, lat)` pair the caller already validated and formatted.
fn push_waypoint_pin(
    xml: &mut String,
    indent: &str,
    waypoint: &RouteKmlWaypoint,
    coordinates: &(String, String),
) {
    xml.push_str(&format!("{indent}<Placemark>\n"));
    let name = waypoint.name.trim();
    if !name.is_empty() {
        xml.push_str(&format!("{indent}  <name>{}</name>\n", xml_text(name)));
    }
    let balloon = description(waypoint);
    if !balloon.is_empty() {
        xml.push_str(&format!(
            "{indent}  <description>{}</description>\n",
            xml_text(&balloon)
        ));
    }
    xml.push_str(&format!("{indent}  <Point>\n"));
    xml.push_str(&format!(
        "{indent}    <coordinates>{},{}</coordinates>\n",
        coordinates.0, coordinates.1
    ));
    xml.push_str(&format!("{indent}  </Point>\n"));
    xml.push_str(&format!("{indent}</Placemark>\n"));
}

/// The whole KML 2.2 document: declaration, `<kml>` with the KML namespace, one `<Document>` named
/// after the route, the **Waypoints** folder of pins, and — when the route has at least two
/// waypoints — the **Route** folder with the tessellated `<LineString>`.
///
/// Every position is validated and formatted **first**, so an unusable fix refuses before a single
/// element is written (and before the command opens the save dialog).
pub fn compose_kml(spec: &RouteExportKmlSpec) -> Result<String, String> {
    // The one place KML's `lon,lat` order is written: the pair is built as (lon, lat) here.
    let mut positions: Vec<(String, String)> = Vec::with_capacity(spec.waypoints.len());
    for (index, waypoint) in spec.waypoints.iter().enumerate() {
        let lon = coordinate(waypoint.lon, false, index)?;
        let lat = coordinate(waypoint.lat, true, index)?;
        positions.push((lon, lat));
    }
    let name = spec.route_name.trim();
    let mut xml = String::new();
    xml.push_str("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n");
    xml.push_str(&format!("<kml xmlns=\"{KML_NAMESPACE}\">\n"));
    xml.push_str("  <Document>\n");
    if !name.is_empty() {
        xml.push_str(&format!("    <name>{}</name>\n", xml_text(name)));
    }
    xml.push_str("    <Folder>\n      <name>Waypoints</name>\n");
    for (index, waypoint) in spec.waypoints.iter().enumerate() {
        push_waypoint_pin(&mut xml, "      ", waypoint, &positions[index]);
    }
    xml.push_str("    </Folder>\n");
    if spec.waypoints.len() >= 2 {
        xml.push_str("    <Folder>\n      <name>Route</name>\n      <Placemark>\n");
        if !name.is_empty() {
            xml.push_str(&format!("        <name>{}</name>\n", xml_text(name)));
        }
        xml.push_str("        <LineString>\n");
        xml.push_str("          <tessellate>1</tessellate>\n");
        xml.push_str("          <coordinates>");
        for (index, (lon, lat)) in positions.iter().enumerate() {
            if index > 0 {
                xml.push(' ');
            }
            xml.push_str(lon);
            xml.push(',');
            xml.push_str(lat);
        }
        xml.push_str("</coordinates>\n");
        xml.push_str("        </LineString>\n      </Placemark>\n    </Folder>\n");
    }
    xml.push_str("  </Document>\n</kml>\n");
    Ok(xml)
}

/// Exports a route as a KML 2.2 file the operator chooses in the native save dialog.
///
/// The document is composed **first**: an unusable spec refuses before a dialog is opened.  The
/// command launches nothing — the export dialog offers an opt-in "Open in Google Earth" action
/// beside its saved confirmation (`google_earth::open_in_google_earth`).
///
/// `Ok(None)` is a cancelled dialog — a normal thing to do, never an error (see
/// `route_export::save_export_path`).
#[tauri::command(rename_all = "camelCase")]
pub async fn export_route_kml(
    app: AppHandle,
    spec: RouteExportKmlSpec,
) -> Result<Option<RouteExportOutcome>, String> {
    let document = compose_kml(&spec)?;
    let suggested = suggested_file_name(&spec.route_name, "kml");
    let Some(target) = save_export_path(
        app,
        "Export route as KML",
        "Google Earth KML",
        "kml",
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
        "kml",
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
            let path = std::env::temp_dir().join(format!("tmt-kml-{label}-{unique}"));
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

    /// The first waypoint: no incoming leg, so only the position line exists.
    fn first_waypoint() -> RouteKmlWaypoint {
        RouteKmlWaypoint {
            name: "Start".to_string(),
            position: Some("29\u{00b0}07.600\u{2032}N, 090\u{00b0}13.010\u{2032}W".to_string()),
            course: None,
            distance: None,
            speed: None,
            brm: None,
            lat: 29.0 + 7.6 / 60.0,
            lon: -(90.0 + 13.01 / 60.0),
        }
    }

    /// The second waypoint: every leg fact and a BRM line.
    fn second_waypoint() -> RouteKmlWaypoint {
        RouteKmlWaypoint {
            name: "Mid".to_string(),
            position: Some("30\u{00b0}00.000\u{2032}N, 090\u{00b0}00.000\u{2032}W".to_string()),
            course: Some("168\u{00b0} T".to_string()),
            distance: Some("3.212 NM".to_string()),
            speed: Some("8.0 Kts".to_string()),
            brm: Some("Pilot \u{00b7} hold 12 h \u{00b7} Report to VTS".to_string()),
            lat: 30.0,
            lon: -90.0,
        }
    }

    /// The third waypoint: leg facts, no BRM line.
    fn third_waypoint() -> RouteKmlWaypoint {
        RouteKmlWaypoint {
            name: "End".to_string(),
            position: Some("31\u{00b0}00.000\u{2032}N, 089\u{00b0}30.000\u{2032}W".to_string()),
            course: Some("170\u{00b0} T".to_string()),
            distance: Some("65.000 NM".to_string()),
            speed: Some("8.0 Kts".to_string()),
            brm: None,
            lat: 31.0,
            lon: -89.5,
        }
    }

    fn spec() -> RouteExportKmlSpec {
        RouteExportKmlSpec {
            route_name: "Passage".to_string(),
            waypoints: vec![first_waypoint(), second_waypoint(), third_waypoint()],
        }
    }

    #[test]
    fn the_document_is_kml_22_with_two_folders() {
        let document = compose_kml(&spec()).expect("document");
        assert!(
            document.starts_with(
                "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<kml xmlns=\"http://www.opengis.net/kml/2.2\">\n"
            ),
            "the declaration and the KML 2.2 root must open the file"
        );
        assert!(document.contains("    <name>Passage</name>\n"));
        assert_eq!(document.matches("<Folder>").count(), 2);
        assert_eq!(document.matches("</Folder>").count(), 2);
        assert!(document.contains("<name>Waypoints</name>"));
        assert!(document.contains("<name>Route</name>"));
        assert_eq!(
            document.matches("<Placemark>").count(),
            4,
            "three waypoint pins plus the track's placemark"
        );
        assert_eq!(document.matches("<Point>").count(), 3);
        assert_eq!(document.matches("<LineString>").count(), 1);
        assert!(document.contains("<tessellate>1</tessellate>"));
        assert!(document.ends_with("</kml>\n"));
        assert!(
            document.find("<Point>") < document.find("<LineString>"),
            "the Waypoints folder comes before the Route folder"
        );
        assert!(
            document.find("<name>Waypoints</name>") < document.find("<name>Route</name>")
        );
    }

    #[test]
    fn coordinates_are_written_lon_lat() {
        let document = compose_kml(&spec()).expect("document");
        assert!(document.contains("<coordinates>-90.216833,29.126667</coordinates>"));
        assert!(document.contains("<coordinates>-90.000000,30.000000</coordinates>"));
        assert!(document.contains("<coordinates>-89.500000,31.000000</coordinates>"));
        assert!(
            document.contains(
                "<coordinates>-90.216833,29.126667 -90.000000,30.000000 -89.500000,31.000000</coordinates>"
            ),
            "the track must join the waypoints in the route's order, longitude first: {document}"
        );
        // A latitude-first pair would put the western longitude in the second slot.
        assert!(!document.contains("29.126667,-90.216833"));
    }

    #[test]
    fn names_and_descriptions_are_escaped() {
        let mut export = spec();
        export.route_name = "Rock & <Roll>".to_string();
        export.waypoints[1].name = "A \"B\" 'C'".to_string();
        export.waypoints[1].brm = Some("a < b & c > d".to_string());
        let document = compose_kml(&export).expect("document");
        assert!(document.contains("<name>Rock &amp; &lt;Roll&gt;</name>"));
        assert!(document.contains("<name>A &quot;B&quot; &apos;C&apos;</name>"));
        assert!(document.contains("BRM: a &lt; b &amp; c &gt; d</description>"));
        assert!(
            !document.contains("<Roll>"),
            "an unescaped tag would make the document invalid"
        );
        // The control characters XML 1.0 cannot carry are dropped, not written.
        export.waypoints[0].name = "Start\u{0007} point".to_string();
        let cleaned = compose_kml(&export).expect("document");
        assert!(cleaned.contains("<name>Start point</name>"));
        assert!(!cleaned.contains('\u{0007}'));
    }

    #[test]
    fn a_waypoint_with_no_leg_prints_no_leg_line() {
        let document = compose_kml(&spec()).expect("document");
        let start = document.find("Position: 29").expect("the first position line");
        let open = document[..start].rfind("<description>").expect("description open");
        let close = start
            + document[start..]
                .find("</description>")
                .expect("description close");
        let balloon = &document[open..close];
        assert!(balloon.contains("Position: 29\u{00b0}07.600\u{2032}N, 090\u{00b0}13.010\u{2032}W"));
        for absent in ["Course", "Distance", "Speed", "BRM", "\u{2014}"] {
            assert!(
                !balloon.contains(absent),
                "a fact the record does not carry prints no line ({absent}): {balloon}"
            );
        }
    }

    #[test]
    fn the_balloon_lists_only_the_facts_the_record_carries() {
        let document = compose_kml(&spec()).expect("document");
        let expected = "Position: 30\u{00b0}00.000\u{2032}N, 090\u{00b0}00.000\u{2032}W\nCourse: 168\u{00b0} T\nDistance: 3.212 NM\nSpeed: 8.0 Kts\nBRM: Pilot \u{00b7} hold 12 h \u{00b7} Report to VTS";
        assert!(document.contains(expected), "{document}");
        // The last waypoint has leg facts but no BRM line.
        assert!(document.contains(
            "Position: 31\u{00b0}00.000\u{2032}N, 089\u{00b0}30.000\u{2032}W\nCourse: 170\u{00b0} T\nDistance: 65.000 NM\nSpeed: 8.0 Kts</description>"
        ));
        assert!(!document.contains("BRM: \n"));
    }

    #[test]
    fn a_route_under_two_waypoints_has_no_track() {
        let mut export = spec();
        export.waypoints.truncate(1);
        let single = compose_kml(&export).expect("document");
        assert!(!single.contains("<LineString>"));
        assert!(!single.contains("<name>Route</name>"));
        assert_eq!(single.matches("<Point>").count(), 1);
        assert_eq!(single.matches("<Folder>").count(), 1);

        export.waypoints.push(second_waypoint());
        let pair = compose_kml(&export).expect("document");
        assert_eq!(pair.matches("<LineString>").count(), 1);
        assert_eq!(pair.matches("<Folder>").count(), 2);
    }

    #[test]
    fn an_unnamed_route_and_waypoint_omit_their_name_elements() {
        let mut export = spec();
        export.route_name = "   ".to_string();
        export.waypoints[0].name = "  ".to_string();
        export.waypoints[0].position = None;
        let document = compose_kml(&export).expect("document");
        assert!(
            !document.contains("<Document>\n    <name>"),
            "an unnamed route prints no Document name"
        );
        assert!(
            document.contains("<Placemark>\n        <Point>\n"),
            "a pin with nothing recorded prints neither <name> nor <description>: {document}"
        );
        assert!(!document.contains("<description></description>"));
        assert!(!document.contains("<name></name>"));
    }

    #[test]
    fn an_unusable_coordinate_refuses_before_anything_is_written() {
        let mut export = spec();
        export.waypoints[1].lat = 91.0;
        let refusal = compose_kml(&export).expect_err("a latitude past the pole is refused");
        assert!(refusal.contains("waypoint 2"), "{refusal}");
        assert!(refusal.contains("latitude"), "{refusal}");

        export.waypoints[1].lat = 30.0;
        export.waypoints[2].lon = f64::NAN;
        let refusal = compose_kml(&export).expect_err("a NaN longitude is refused");
        assert!(refusal.contains("waypoint 3"), "{refusal}");
        assert!(refusal.contains("longitude"), "{refusal}");
    }

    #[test]
    fn the_written_file_is_the_document() {
        let scratch = Scratch::new("write");
        let target = scratch.path().join("Passage.kml");
        let document = compose_kml(&spec()).expect("document");
        let outcome =
            write_export_at(&target, document.as_bytes(), 3, "kml").expect("written file");
        let on_disk = fs::read(&target).expect("read back");
        assert_eq!(on_disk, document.as_bytes());
        assert_eq!(outcome.path, target.to_string_lossy());
        assert_eq!(outcome.bytes, on_disk.len() as u64);
        assert_eq!(outcome.rows, 3);
        assert!(String::from_utf8_lossy(&on_disk).starts_with("<?xml version=\"1.0\""));
    }
}

