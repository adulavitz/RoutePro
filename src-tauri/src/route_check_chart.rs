// src-tauri/src/route_check_chart.rs
// Phase 4b of the Route Check: chart-backed depth / sounding & hazard screening.
//
// Pure geometry + MVT tile evaluation over the ACTIVE chart archive's snapshot; no SQL, no IPC, no
// filesystem of its own.  `route_check.rs` supplies the route, the criteria and the tile source and
// persists what this module answers.
//
// Six decisions are load-bearing:
//
//   * **The corridor is a leg rectangle in a local plane.**  Each leg builds a plane
//     (equirectangular around its FROM fix, nm units) in which the corridor is the rectangle
//     `along ∈ [0, length]`, `cross-track ∈ [−stbd, +port]` (port-positive), with the target
//     waypoint at `(length, 0)` — so the turn-radius disk is a circle there, not a special case.
//     Vertices, segments and centreline samples are tested in that plane; the inverse mapping turns
//     a clipped point back into a fix for the finding's focus position.  Antimeridian-safe: the
//     longitude delta is wrapped into (−180, 180], and tile enumeration emits two longitude ranges
//     when a leg crosses ±180°.
//   * **Aggregate per leg, key per hazard.**  Depth findings (`depth-below-keel`,
//     `safety-contour-breach`, `corridor-over-land`, `leg-outside-chart`) are ONE finding per leg
//     carrying the worst measurement — a corridor does not raise a finding per sounding.  Feature
//     hazards (`obstruction-in-corridor`, `wreck-in-corridor`, `restricted-area-in-corridor`,
//     `utility-in-corridor`) are one finding per feature, keyed by its charted position
//     (`<layer>:<lat5>,<lon5>`), so the same hazard in the same spot is never counted twice.
//   * **Every 4b key carries the archive id.**  A swapped chart is a different finding set — the
//     chart fingerprint changes, stale findings are dropped and a re-run is asked for.
//   * **MLT is refused honestly.**  A pre-baked MLT archive is not decoded:
//     `chart-format-unsupported` is the finding and zero depth findings are raised from it.  The
//     same honesty governs a missing archive, a missing soundings layer, an unrecorded sounding
//     datum, a missing vessel draft, legs outside coverage and a scan that hit a budget
//     (`scan-truncated`) — never a silent pass.
//   * **Budgets are hard and reported.**  Tiles read, nautical miles screened, legs screened,
//     features evaluated per tile and findings emitted are all bounded; hitting a bound emits
//     `scan-truncated` naming what was not screened.
//   * **A clean chart scan is not a clearance.**  Zero findings mean "no finding raised by the
//     chart data read"; the notes always carry the chart identity, its tile type and its sounding
//     datum (or that the archive records none).
//   * **Coverage is measured from the archive, not from its metadata rectangle.**
//     `leg-outside-chart` compares the corridor's own (unpadded) tiles at the scan zoom with the
//     tiles the archive answered: an edge tile carries data past the declared bounds, and a
//     multi-cell archive's bounds box can cover water it never tiled.  The declared bounds are only
//     the fallback for a scan that read no tile at all.

use crate::chart::{ChartArchive, ChartArchiveInfo};
use crate::chart::TileLookup;
use crate::chart_feature::{ChartFeature, ChartFormat, ChartGeometry, DecodedTile};
use crate::mlt::decode_tile as decode_mlt_tile;
use crate::mvt::decode_chart_tile;
use crate::route::{great_circle_nm, rhumb_line_nm, valid_coordinate, Route, RouteWaypoint};
use crate::route_check_rules::{
    code_enabled, finding_key, geometry_method, sort_findings, CheckCategory, RouteCheckCategories,
    RouteCheckFinding, RouteCheckMetric, ZERO_LEG_NM,
};
use std::sync::Arc;

/// Hard budgets of one chart scan.  Hitting any of them emits `scan-truncated`.
pub(crate) const MAX_SCAN_TILES: usize = 256;
pub(crate) const MAX_SCAN_NM: f64 = 250.0;
pub(crate) const MAX_SCREENED_LEGS: usize = 150;
pub(crate) const MAX_FEATURES_PER_TILE: usize = 5_000;
pub(crate) const MAX_CHART_FINDINGS: usize = 60;

/// Spacing of the corridor centreline samples that prove a polygon covers the corridor (nm).
const CORRIDOR_SAMPLE_NM: f64 = 0.1;
/// Most centreline samples one leg may carry.
const MAX_SAMPLES_PER_LEG: usize = 3_000;
/// The S-52 safety-contour comparison tolerance (metres) — the same 0.05 m the chart style uses.
const SAFETY_CONTOUR_TOLERANCE_M: f64 = 0.05;
/// Nautical miles per degree of latitude (mean Earth radius 6 371 008.8 m ÷ 1 852 m per nm · π/180).
const NM_PER_DEGREE_LAT: f64 = 60.0405;
/// Corridor rectangle tolerance (nm) — a vertex exactly on the corridor edge is inside it.
const CORRIDOR_EPSILON_NM: f64 = 1e-6;

/// The MVT layers the screen reads.  Names are the converted archives' own layer ids.
const LAYER_SOUNDG: &str = "soundg";
const LAYER_DEPARE: &str = "depare";
const LAYER_DEPCNT: &str = "depcnt";
const LAYER_LNDARE: &str = "lndare";
const LAYER_OBSTRN: &str = "obstrn";
const LAYER_UWTROC: &str = "uwtroc";
const LAYER_WRECKS: &str = "wrecks";
const LAYER_RESARE: &str = "resare";
const LAYER_PIPARE: &str = "pipare";
const LAYER_PIPSOL: &str = "pipsol";

/// Every layer whose `min_zoom` decides the scan zoom.
const SCAN_LAYERS: [&str; 10] = [
    LAYER_SOUNDG,
    LAYER_DEPARE,
    LAYER_DEPCNT,
    LAYER_LNDARE,
    LAYER_OBSTRN,
    LAYER_UWTROC,
    LAYER_WRECKS,
    LAYER_RESARE,
    LAYER_PIPARE,
    LAYER_PIPSOL,
];

/// Every Phase 4b rule code.  `route_check.rs` uses this set to keep stored chart findings only
/// while the chart fingerprint still matches, and to drop them otherwise.
pub(crate) const CHART_CODES: [&str; 14] = [
    "chart-no-archive",
    "chart-format-unsupported",
    "chart-no-soundings",
    "chart-datum-unrecorded",
    "vessel-draft-unset",
    "leg-outside-chart",
    "corridor-over-land",
    "depth-below-keel",
    "safety-contour-breach",
    "obstruction-in-corridor",
    "wreck-in-corridor",
    "restricted-area-in-corridor",
    "utility-in-corridor",
    "scan-truncated",
];

/// Whether a finding code belongs to Phase 4b (the chart-backed screen).
pub(crate) fn is_chart_code(code: &str) -> bool {
    CHART_CODES.contains(&code)
}

/// Where the scan reads tiles from — the active archive in production, a synthetic map in tests.
pub(crate) trait TileSource: Send + Sync {
    fn info(&self) -> &ChartArchiveInfo;
    /// `Ok(Some(bytes))` for a tile, `Ok(None)` when the archive has no entry there, `Err(reason)`
    /// when the tile could not be read (the scan records the truncation, never a silent pass).
    fn tile(&self, z: u8, x: u32, y: u32) -> Result<Option<Vec<u8>>, String>;
}

/// The production source: the active archive snapshot the store hands out.  The scan reads the same
/// decompressed tiles the renderer serves, through the archive's own `tile` reader.
pub(crate) struct ArchiveTiles(pub(crate) Arc<ChartArchive>);

impl TileSource for ArchiveTiles {
    fn info(&self) -> &ChartArchiveInfo {
        self.0.info()
    }

    fn tile(&self, z: u8, x: u32, y: u32) -> Result<Option<Vec<u8>>, String> {
        match self.0.tile(z, x, y)? {
            TileLookup::Found(bytes) => Ok(Some(bytes)),
            TileLookup::Missing => Ok(None),
        }
    }
}

/// What one chart scan reads: the stored route, the criteria Phase 4a recorded plus the vessel's
/// draft (or `None` = not recorded).
pub(crate) struct ChartScanInput<'a> {
    pub route: &'a Route,
    pub waypoints: &'a [RouteWaypoint],
    pub default_xtd_nm: f64,
    pub min_ukc_m: f64,
    pub safety_contour_m: f64,
    pub draft_m: Option<f64>,
    /// The operator's category toggles — a disabled chart category's layers are never read and its
    /// findings are never raised (the caller's notes say "Not checked: …").
    pub categories: RouteCheckCategories,
    /// The archive's **resolved** sounding datum and where it came from (the store settled the
    /// `archive` → `tile` → `inferred` → `manual` → `none` tiers).  Passed in rather than read off
    /// `TileSource::info()` because two tiers — overlap inheritance and an operator note — need the
    /// inventory and the database, which a tile source has no access to.
    pub datum: crate::chart::ArchiveDatum,
}

/// What one chart scan answers: the 4b findings (sorted), the chart summary notes, the archive
/// identity the fingerprint is built from, and the measured scan counts.
pub(crate) struct ChartScanOutcome {
    pub findings: Vec<RouteCheckFinding>,
    pub notes: Vec<String>,
    pub archive_id: String,
    pub chart_format: String,
    pub tiles_read: usize,
    pub legs_screened: usize,
    /// The resolved sounding datum the scan used and the tier that produced it — echoed back so the
    /// caller can build the chart fingerprint without resolving the datum a second time.
    pub datum: String,
    pub datum_provenance: String,
}

/// One 4b finding under construction — the same field shape the 4a drafts build, with the subject
/// tag spelled explicitly because 4b subjects carry the archive id and a hazard position.
struct ChartDraft {
    code: &'static str,
    severity: &'static str,
    scope: &'static str,
    subject_index: Option<i64>,
    subject: String,
    position: Option<(f64, f64)>,
    title: String,
    detail: String,
    measured: Vec<RouteCheckMetric>,
}

impl ChartDraft {
    fn into_finding(self) -> RouteCheckFinding {
        RouteCheckFinding {
            key: finding_key(self.code, &self.subject),
            code: self.code.to_string(),
            severity: self.severity.to_string(),
            scope: self.scope.to_string(),
            subject_index: self.subject_index,
            latitude: self.position.map(|(lat, _)| lat),
            longitude: self.position.map(|(_, lon)| lon),
            title: self.title,
            detail: self.detail,
            measured: self.measured,
            acknowledged: false,
            ack_note: String::new(),
            ack_epoch_secs: 0,
        }
    }
}

/// The measured-value convention for 4b: a label ending `_m` carries a bare metre number as text
/// (the webview converts it to the operator's depth unit — `formatCheckMetric` in
/// `src/routeCheck.ts`); every other label is already display text.
fn metric(label: &str, value: String) -> RouteCheckMetric {
    RouteCheckMetric {
        label: label.to_string(),
        value,
    }
}

fn metres(value: f64) -> String {
    format!("{value:.1}")
}

/// The chart's other record values are plain text.
fn nm_metric(value: f64) -> String {
    format!("{value:.3} nm")
}

/// A fix as the panel prints it — `29.84731°N 90.12345°W`, five decimals (≈ 1 m, the precision the
/// finding key carries).  It is the position the finding is about: a point mark's own charted fix,
/// the point where the corridor meets an area or line, a leg's midpoint for a coverage finding.  The
/// operator needs it to judge a finding on the chart — a `point_symbols` mark has no name of its own,
/// so the coordinate is the only way back to it.
fn position_text(lat: f64, lon: f64) -> String {
    let north_south = if lat < 0.0 { 'S' } else { 'N' };
    let east_west = if lon < 0.0 { 'W' } else { 'E' };
    format!(
        "{:.5}°{} {:.5}°{}",
        lat.abs(),
        north_south,
        lon.abs(),
        east_west
    )
}

/// Which category a scanned MVT layer belongs to — `None` for a layer the screen never reads.
fn layer_category(name: &str) -> Option<CheckCategory> {
    match name {
        LAYER_SOUNDG | LAYER_DEPARE | LAYER_DEPCNT => Some(CheckCategory::Depths),
        LAYER_LNDARE | LAYER_OBSTRN | LAYER_UWTROC | LAYER_WRECKS => Some(CheckCategory::Hazards),
        LAYER_RESARE | LAYER_PIPARE | LAYER_PIPSOL => Some(CheckCategory::Restrictions),
        _ => None,
    }
}

/// Whether a layer is in an enabled category — a disabled category's layers are never read.
fn layer_enabled(name: &str, categories: &RouteCheckCategories) -> bool {
    match layer_category(name) {
        None => false,
        Some(CheckCategory::Depths) => categories.depths,
        Some(CheckCategory::Hazards) => categories.hazards,
        Some(CheckCategory::Restrictions) => categories.restrictions,
        Some(_) => false,
    }
}

/// The zoom the screen reads: the highest `min_zoom` among the ENABLED scanned layers the archive
/// declares (so every one of them is present at that zoom), clamped to the archive's own range.
fn scan_zoom(info: &ChartArchiveInfo, categories: &RouteCheckCategories) -> u8 {
    let mut wanted = info.min_zoom;
    for layer in SCAN_LAYERS {
        if !layer_enabled(layer, categories) {
            continue;
        }
        if !info.vector_layers.iter().any(|name| name == layer) {
            continue;
        }
        if let Some(zoom) = info.vector_layer_zoom.iter().find(|zoom| zoom.id == layer) {
            wanted = wanted.max(zoom.min_zoom);
        }
    }
    wanted.clamp(info.min_zoom, info.max_zoom)
}

/// The zoom an MLT scan reads: the usage-band detail floor (the same policy the renderer uses),
/// with the style's documented default floor when the archive records no band.  Pre-baked MLT
/// archives declare `min_zoom = 0` while baking the cell's detail into low-zoom tiles; reading at
/// that header value would screen a whole-cell tile into the per-tile feature budget.
fn mlt_scan_zoom(info: &ChartArchiveInfo) -> u8 {
    let band_floor = crate::chart_band::effective_min_zoom(&info.band, info.min_zoom, info.max_zoom);
    let wanted = if info.min_zoom == 0 && band_floor == 0 {
        info.max_zoom.min(11)
    } else {
        band_floor
    };
    wanted.clamp(info.min_zoom, info.max_zoom)
}

/// The screen roles one feature can play.  A mixed MLT feature — a `soundings` record whose class
/// is `OBSTRN` — plays two roles at once, so the resolver returns a list, never a single branch.
#[derive(Clone, Copy)]
enum Role {
    Sounding,
    DepthArea,
    Contour,
    Land,
    Obstruction,
    Wreck,
    Restricted,
    Utility,
}

impl Role {
    fn category(self) -> CheckCategory {
        match self {
            Role::Sounding | Role::DepthArea | Role::Contour => CheckCategory::Depths,
            Role::Land | Role::Obstruction | Role::Wreck => CheckCategory::Hazards,
            Role::Restricted | Role::Utility => CheckCategory::Restrictions,
        }
    }
}

const MLT_RESTRICTED_CLASSES: [&str; 5] = ["RESARE", "CTNARE", "DMPGRD", "CTSARE", "MIPARE"];
const MLT_UTILITY_CLASSES: [&str; 5] = ["PIPSOL", "PIPARE", "CBLSUB", "CBLOHD", "CBLARE"];
const MLT_SCANNED_LAYERS: [&str; 4] = ["soundings", "areas", "lines", "point_symbols"];

fn class_is(class: &str, names: &[&str]) -> bool {
    names.iter().any(|name| class.eq_ignore_ascii_case(name))
}

/// A clean feature-class label for the measured facts: raw numeric S-57 codes keep their attribute
/// key (`CATOBS 5`, never a guessed name) and an MLT top-level class encloses its attribute.
fn class_metric_label(feature: &ChartFeature, attributes: &[&str]) -> Option<String> {
    let attribute = feature.text_entry(attributes).map(|(key, value)| {
        if value.parse::<i64>().is_ok() {
            format!("{key} {value}")
        } else {
            value
        }
    });
    match (feature.class.as_deref(), attribute) {
        (Some(class), Some(attribute)) => {
            if attribute.eq_ignore_ascii_case(class)
                || attribute
                    .to_ascii_uppercase()
                    .starts_with(&format!("{} ", class.to_ascii_uppercase()))
            {
                Some(attribute)
            } else {
                Some(format!("{class} ({attribute})"))
            }
        }
        (Some(class), None) => Some(class.to_string()),
        (None, Some(attribute)) => Some(attribute),
        (None, None) => None,
    }
}

/// Resolves the 4b roles from the decoded feature's source layer/class/geometry.  MVT keeps its
/// layer-per-class vocabulary; MLT is class-driven because one coarse layer mixes many S-57
/// classes and the same class can appear on several layers.
fn feature_roles(feature: &ChartFeature, format: ChartFormat) -> Vec<Role> {
    match format {
        ChartFormat::Mvt => match feature.source_layer.as_str() {
            LAYER_SOUNDG => vec![Role::Sounding],
            LAYER_DEPARE => vec![Role::DepthArea],
            LAYER_DEPCNT => vec![Role::Contour],
            LAYER_LNDARE => vec![Role::Land],
            LAYER_OBSTRN | LAYER_UWTROC => vec![Role::Obstruction],
            LAYER_WRECKS => vec![Role::Wreck],
            LAYER_RESARE => vec![Role::Restricted],
            LAYER_PIPARE | LAYER_PIPSOL => vec![Role::Utility],
            _ => Vec::new(),
        },
        ChartFormat::Mlt => {
            let class = feature.class.as_deref().unwrap_or("").to_ascii_uppercase();
            let layer = feature.source_layer.as_str();
            let is_point = matches!(feature.geometry, ChartGeometry::Points(_));
            let is_line = matches!(feature.geometry, ChartGeometry::Lines(_));
            let is_polygon = matches!(feature.geometry, ChartGeometry::Polygons(_));
            let mut roles = Vec::new();
            let hazard = class_is(&class, &["OBSTRN", "UWTROC"]);
            let wreck = class_is(&class, &["WRECKS"]);
            let restricted = class_is(&class, &MLT_RESTRICTED_CLASSES);
            let utility = class_is(&class, &MLT_UTILITY_CLASSES);
            match layer {
                "soundings" => {
                    if is_point && class_is(&class, &["SOUNDG"]) {
                        roles.push(Role::Sounding);
                    } else if is_point && hazard {
                        roles.push(Role::Sounding);
                        roles.push(Role::Obstruction);
                    } else if is_point && wreck {
                        roles.push(Role::Sounding);
                        roles.push(Role::Wreck);
                    }
                }
                "areas" => {
                    if is_polygon && class_is(&class, &["DEPARE"]) {
                        roles.push(Role::DepthArea);
                    } else if is_polygon && class_is(&class, &["LNDARE"]) {
                        roles.push(Role::Land);
                    } else if hazard {
                        roles.push(Role::Obstruction);
                    } else if wreck {
                        roles.push(Role::Wreck);
                    } else if restricted {
                        roles.push(Role::Restricted);
                    } else if utility {
                        roles.push(Role::Utility);
                    }
                }
                "lines" => {
                    if is_line && class_is(&class, &["DEPCNT"]) {
                        roles.push(Role::Contour);
                    } else if hazard {
                        roles.push(Role::Obstruction);
                    } else if wreck {
                        roles.push(Role::Wreck);
                    } else if restricted {
                        roles.push(Role::Restricted);
                    } else if utility {
                        roles.push(Role::Utility);
                    }
                }
                "point_symbols" => {
                    if is_point && hazard {
                        roles.push(Role::Obstruction);
                    } else if is_point && wreck {
                        roles.push(Role::Wreck);
                    } else if is_point && restricted {
                        roles.push(Role::Restricted);
                    } else if is_point && utility {
                        roles.push(Role::Utility);
                    }
                }
                _ => {}
            }
            roles
        }
    }
}

/// The finding-key layer token.  MVT keeps its existing layer name (stored keys stay valid); an
/// MLT coarse layer is qualified by its class so two classes at the same charted position cannot
/// collapse into one key.
fn feature_key_layer(feature: &ChartFeature, format: ChartFormat) -> String {
    match format {
        ChartFormat::Mvt => feature.source_layer.clone(),
        ChartFormat::Mlt => {
            format!("mlt/{}/{}", feature.source_layer, feature.class_key())
        }
    }
}

fn is_mlt_scanned_layer(name: &str) -> bool {
    MLT_SCANNED_LAYERS.iter().any(|layer| *layer == name)
}

fn category_enabled(categories: &RouteCheckCategories, category: CheckCategory) -> bool {
    match category {
        CheckCategory::Depths => categories.depths,
        CheckCategory::Hazards => categories.hazards,
        CheckCategory::Restrictions => categories.restrictions,
        _ => false,
    }
}

/* ------------------------------------------------------------------ geometry -- */

/// One leg's corridor plane: origin at the FROM fix, `dir` the unit vector to the TO fix in local
/// east/north nm coordinates, `length` the planar leg length.  Cross-track is PORT-POSITIVE, so
/// the corridor rectangle is `along ∈ [0, length]` and `xte ∈ [−stbd, +port]`; the target waypoint
/// sits at `(length, 0)` and its turn-radius disk is a circle centred there.
#[derive(Clone, Copy)]
struct LegPlane {
    lat0: f64,
    lon0: f64,
    nm_per_degree_lon: f64,
    dir_x: f64,
    dir_y: f64,
    length: f64,
    port: f64,
    stbd: f64,
}

/// Wrap a longitude difference into `(−180, 180]`.
fn relative_lon(lon: f64, origin: f64) -> f64 {
    let mut delta = lon - origin;
    if delta > 180.0 {
        delta -= 360.0;
    }
    if delta <= -180.0 {
        delta += 360.0;
    }
    delta
}

/// Wrap a longitude into `[-180, 180)`.
fn normalise_lon(lon: f64) -> f64 {
    let mut value = ((lon + 180.0) % 360.0 + 360.0) % 360.0 - 180.0;
    if value >= 180.0 {
        value -= 360.0;
    }
    value
}

impl LegPlane {
    fn new(from: (f64, f64), to: (f64, f64), port: f64, stbd: f64) -> Option<Self> {
        let cos_lat = from.0.to_radians().cos().abs().max(1e-6);
        let nm_per_degree_lon = NM_PER_DEGREE_LAT * cos_lat;
        let delta_lon = relative_lon(to.1, from.1);
        let dx = delta_lon * nm_per_degree_lon;
        let dy = (to.0 - from.0) * NM_PER_DEGREE_LAT;
        let length = (dx * dx + dy * dy).sqrt();
        if !(length.is_finite() && length > 0.0) {
            return None;
        }
        Some(Self {
            lat0: from.0,
            lon0: from.1,
            nm_per_degree_lon,
            dir_x: dx / length,
            dir_y: dy / length,
            length,
            port: port.max(0.0),
            stbd: stbd.max(0.0),
        })
    }

    /// `(along, cross-track)` in nm for a fix — cross-track is positive to PORT.
    fn along_xte(&self, lat: f64, lon: f64) -> (f64, f64) {
        let px = relative_lon(lon, self.lon0) * self.nm_per_degree_lon;
        let py = (lat - self.lat0) * NM_PER_DEGREE_LAT;
        let along = px * self.dir_x + py * self.dir_y;
        let xte = self.dir_x * py - self.dir_y * px;
        (along, xte)
    }

    /// The fix of an `(along, cross-track)` pair — the inverse of `along_xte`.
    fn fix(&self, along: f64, xte: f64) -> (f64, f64) {
        let px = along * self.dir_x - xte * self.dir_y;
        let py = along * self.dir_y + xte * self.dir_x;
        let lat = self.lat0 + py / NM_PER_DEGREE_LAT;
        let lon = normalise_lon(self.lon0 + px / self.nm_per_degree_lon);
        (lat, lon)
    }

    fn in_corridor(&self, along: f64, xte: f64) -> bool {
        along >= -CORRIDOR_EPSILON_NM
            && along <= self.length + CORRIDOR_EPSILON_NM
            && xte >= -self.stbd - CORRIDOR_EPSILON_NM
            && xte <= self.port + CORRIDOR_EPSILON_NM
    }

    /// Distance from the plane's turn disk centre `(length, 0)` in nm.
    fn disk_distance(&self, along: f64, xte: f64) -> f64 {
        let da = along - self.length;
        (da * da + xte * xte).sqrt()
    }

    /// The leg's centreline samples (endpoints included) — the points that prove a depth area or
    /// land polygon covers the corridor even when no vertex or edge enters it.
    fn samples(&self) -> Vec<(f64, f64)> {
        let steps = ((self.length / CORRIDOR_SAMPLE_NM).ceil() as usize).clamp(1, MAX_SAMPLES_PER_LEG);
        (0..=steps)
            .map(|step| {
                let along = self.length * (step as f64) / (steps as f64);
                self.fix(along, 0.0)
            })
            .collect()
    }
}

/// One feature vertex projected into a leg plane: its plane coordinates and its fix.
#[derive(Clone, Copy)]
struct PlaneVertex {
    along: f64,
    xte: f64,
    lat: f64,
    lon: f64,
}

/// Tile-pixel → fix: the inverse of the archive's Web-Mercator tiling.
#[derive(Clone, Copy)]
struct TileTransform {
    z: u8,
    x: u32,
    y: u32,
    extent: u32,
}

impl TileTransform {
    fn to_fix(&self, px: i32, py: i32) -> (f64, f64) {
        let n = 2f64.powi(i32::from(self.z));
        let world_x = f64::from(self.x) + f64::from(px) / f64::from(self.extent);
        let world_y = f64::from(self.y) + f64::from(py) / f64::from(self.extent);
        let lon = world_x / n * 360.0 - 180.0;
        let mercator = std::f64::consts::PI * (1.0 - 2.0 * world_y / n);
        let lat = mercator.sinh().atan().to_degrees();
        (lat, lon)
    }
}

/// Projects one geometry's pixel points into the leg plane (converting each fix once).
fn project_points(
    plane: &LegPlane,
    transform: &TileTransform,
    points: &[(i32, i32)],
) -> Vec<PlaneVertex> {
    points
        .iter()
        .map(|(px, py)| {
            let (lat, lon) = transform.to_fix(*px, *py);
            let (along, xte) = plane.along_xte(lat, lon);
            PlaneVertex {
                along,
                xte,
                lat,
                lon,
            }
        })
        .collect()
}

/// Liang–Barsky segment-vs-corridor-rectangle clip: the clipped midpoint in plane coordinates when
/// the segment touches the rectangle.  Linear in the plane, so an edge that crosses the corridor
/// without a vertex inside it is detected exactly.
fn clip_segment_to_corridor(
    a1: f64,
    x1: f64,
    a2: f64,
    x2: f64,
    along_max: f64,
    x_min: f64,
    x_max: f64,
) -> Option<(f64, f64)> {
    let da = a2 - a1;
    let dx = x2 - x1;
    let mut t0 = 0.0f64;
    let mut t1 = 1.0f64;
    for (p, q) in [
        (-da, a1),
        (da, along_max - a1),
        (-dx, x1 - x_min),
        (dx, x_max - x1),
    ] {
        if p == 0.0 {
            if q < 0.0 {
                return None;
            }
            continue;
        }
        let r = q / p;
        if p < 0.0 {
            if r > t1 {
                return None;
            }
            t0 = t0.max(r);
        } else {
            if r < t0 {
                return None;
            }
            t1 = t1.min(r);
        }
    }
    if t0 > t1 {
        return None;
    }
    let t = (t0 + t1) / 2.0;
    Some((a1 + da * t, x1 + dx * t))
}

/// The closest point on a segment to a circle centre, when the segment passes within `radius`.
fn segment_disk_point(
    a1: f64,
    x1: f64,
    a2: f64,
    x2: f64,
    centre_along: f64,
    centre_xte: f64,
    radius: f64,
) -> Option<(f64, f64)> {
    let da = a2 - a1;
    let dx = x2 - x1;
    let length_sq = da * da + dx * dx;
    let t = if length_sq <= f64::EPSILON {
        0.0
    } else {
        (((centre_along - a1) * da + (centre_xte - x1) * dx) / length_sq).clamp(0.0, 1.0)
    };
    let along = a1 + da * t;
    let xte = x1 + dx * t;
    let d_along = along - centre_along;
    let d_xte = xte - centre_xte;
    (d_along * d_along + d_xte * d_xte <= radius * radius).then_some((along, xte))
}

/// Even-odd ray casting across a feature's rings (a hole ring or a disjoint exterior ring toggles
/// containment) — in fix space, where `lat` is the ray axis.  Longitudes are unwrapped around each
/// ring's first vertex so a polygon crossing ±180° stays one contiguous ring instead of two edges
/// on opposite sides of the map.
fn point_in_rings(rings: &[Vec<PlaneVertex>], lat: f64, lon: f64) -> bool {
    let mut inside = false;
    for ring in rings {
        let count = ring.len();
        if count < 3 {
            continue;
        }
        let Some(reference_lon) = ring.first().map(|vertex| vertex.lon) else {
            continue;
        };
        let sample_lon = relative_lon(lon, reference_lon);
        for index in 0..count {
            let a = &ring[index];
            let b = &ring[(index + 1) % count];
            if (a.lat > lat) != (b.lat > lat) {
                let t = (lat - a.lat) / (b.lat - a.lat);
                let a_lon = relative_lon(a.lon, reference_lon);
                let b_lon = relative_lon(b.lon, reference_lon);
                let crossing_lon = a_lon + t * (b_lon - a_lon);
                if crossing_lon > sample_lon {
                    inside = !inside;
                }
            }
        }
    }
    inside
}

/* -------------------------------------------------- corridor bounds & tiles -- */

/// Longitude/latitude padding on a corridor's bounding box when it is turned into the **tile read
/// set** (degrees ≈ 0.6 nm), so a fix that rounds to the edge of a tile still asks for that tile.
/// It is deliberately never part of a coverage decision: 0.6 nm of pad on the declared bounds turned
/// a route running along the chart's edge into a "part of leg outside" warning.
const CORRIDOR_BBOX_PAD_DEG: f64 = 0.01;

/// What the coverage pass measured across every leg — the facts the scan notes report, so a
/// `leg-outside-chart` finding can be judged from the panel without re-running the scan.
#[derive(Default)]
struct CoverageTally {
    legs_outside: usize,
    tiles_required: usize,
    tiles_missing: usize,
}

/// A corridor's bounding box in fix space, with its longitude span as one or two ranges in
/// [-180, 180] (two when the corridor crosses the antimeridian).
struct CorridorBounds {
    lat_min: f64,
    lat_max: f64,
    lon_ranges: Vec<(f64, f64)>,
}

/// The corridor's bounding box, padded by `pad_deg` on every side.  `CORRIDOR_BBOX_PAD_DEG` is the
/// tile-read pad; `0.0` is the exact box a coverage decision is made against.
fn corridor_bounds(plane: &LegPlane, turn_radius: Option<f64>, pad_deg: f64) -> CorridorBounds {
    let pad = pad_deg.max(0.0);
    let radius = turn_radius.unwrap_or(0.0).max(0.0);
    let along_max = plane.length + radius;
    let xte_min = -plane.stbd.max(radius);
    let xte_max = plane.port.max(radius);
    let mut lat_min = f64::INFINITY;
    let mut lat_max = f64::NEG_INFINITY;
    let mut lon_min = f64::INFINITY;
    let mut lon_max = f64::NEG_INFINITY;
    for along in [0.0, along_max] {
        for xte in [xte_min, xte_max] {
            let (lat, lon) = plane.fix(along, xte);
            let delta = relative_lon(lon, plane.lon0);
            lat_min = lat_min.min(lat);
            lat_max = lat_max.max(lat);
            lon_min = lon_min.min(delta);
            lon_max = lon_max.max(delta);
        }
    }
    let lat_min = (lat_min - pad).max(-85.051_128_78);
    let lat_max = (lat_max + pad).min(85.051_128_78);
    let start = normalise_lon(plane.lon0 + lon_min - pad);
    let span = (lon_max - lon_min) + 2.0 * pad;
    let lon_ranges = if span >= 360.0 {
        vec![(-180.0, 180.0)]
    } else if start + span <= 180.0 {
        vec![(start, start + span)]
    } else {
        vec![(start, 180.0), (-180.0, start + span - 360.0)]
    };
    CorridorBounds {
        lat_min,
        lat_max,
        lon_ranges,
    }
}

/// Whether the corridor is fully inside the archive's declared bounds.
fn corridor_inside_bounds(info: &ChartArchiveInfo, corridor: &CorridorBounds) -> bool {
    let bounds = &info.bounds;
    corridor.lat_min >= bounds.min_latitude
        && corridor.lat_max <= bounds.max_latitude
        && corridor
            .lon_ranges
            .iter()
            .all(|(min, max)| *min >= bounds.min_longitude && *max <= bounds.max_longitude)
}

/// Whether any part of the corridor overlaps the archive's declared bounds.
fn corridor_overlaps_bounds(info: &ChartArchiveInfo, corridor: &CorridorBounds) -> bool {
    let bounds = &info.bounds;
    if corridor.lat_max < bounds.min_latitude || corridor.lat_min > bounds.max_latitude {
        return false;
    }
    corridor
        .lon_ranges
        .iter()
        .any(|(min, max)| *max >= bounds.min_longitude && *min <= bounds.max_longitude)
}

fn lon_to_tile_x(lon: f64, zoom: u8) -> u32 {
    let n = 2f64.powi(i32::from(zoom));
    (((lon + 180.0) / 360.0) * n)
        .floor()
        .clamp(0.0, n - 1.0) as u32
}

fn lat_to_tile_y(lat: f64, zoom: u8) -> u32 {
    let n = 2f64.powi(i32::from(zoom));
    let lat = lat.clamp(-85.051_128_78, 85.051_128_78);
    let radians = lat.to_radians();
    let y = ((1.0 - (radians.tan() + 1.0 / radians.cos()).ln() / std::f64::consts::PI) / 2.0 * n)
        .floor();
    y.clamp(0.0, n - 1.0) as u32
}

/// Adds every tile a corridor touches at `zoom` to the scan's tile set (deterministic order).
fn corridor_tiles(
    corridor: &CorridorBounds,
    zoom: u8,
    out: &mut std::collections::BTreeSet<(u8, u32, u32)>,
) {
    let y_min = lat_to_tile_y(corridor.lat_max, zoom);
    let y_max = lat_to_tile_y(corridor.lat_min, zoom);
    for (min_lon, max_lon) in &corridor.lon_ranges {
        let x_min = lon_to_tile_x(*min_lon, zoom);
        let x_max = lon_to_tile_x(*max_lon, zoom);
        for x in x_min..=x_max {
            for y in y_min..=y_max {
                out.insert((zoom, x, y));
            }
        }
    }
}

/// The tiles a corridor itself needs at `zoom` — its **unpadded** box.  This is the coverage question
/// (`leg-outside-chart`): the padded read set deliberately asks for a neighbouring tile the corridor
/// never enters, so it cannot decide whether the corridor is on the chart.
fn corridor_required_tiles(corridor: &CorridorBounds, zoom: u8) -> Vec<(u8, u32, u32)> {
    let mut set = std::collections::BTreeSet::new();
    corridor_tiles(corridor, zoom, &mut set);
    set.into_iter().collect()
}

/* ------------------------------------------------------- feature-vs-corridor -- */

/// Whether a projected vertex lies in the corridor rectangle or in the turn disk.
fn vertex_hit(plane: &LegPlane, turn_radius: Option<f64>, vertex: &PlaneVertex) -> bool {
    if plane.in_corridor(vertex.along, vertex.xte) {
        return true;
    }
    match turn_radius {
        Some(radius) => plane.disk_distance(vertex.along, vertex.xte) <= radius,
        None => false,
    }
}

/// The first hit of a segment against the corridor rectangle or the turn disk, as a fix.
fn segment_hit(
    plane: &LegPlane,
    turn_radius: Option<f64>,
    a: &PlaneVertex,
    b: &PlaneVertex,
) -> Option<(f64, f64)> {
    if let Some((along, xte)) = clip_segment_to_corridor(
        a.along, a.xte, b.along, b.xte, plane.length, -plane.stbd, plane.port,
    ) {
        return Some(plane.fix(along, xte));
    }
    if let Some(radius) = turn_radius {
        if let Some((along, xte)) =
            segment_disk_point(a.along, a.xte, b.along, b.xte, plane.length, 0.0, radius)
        {
            return Some(plane.fix(along, xte));
        }
    }
    None
}

/// The first hit of a polyline (a line part, or a polygon ring when `closed`) — a vertex inside,
/// then an edge that crosses without one.
fn polyline_hit(
    plane: &LegPlane,
    turn_radius: Option<f64>,
    vertices: &[PlaneVertex],
    closed: bool,
) -> Option<(f64, f64)> {
    for vertex in vertices {
        if vertex_hit(plane, turn_radius, vertex) {
            return Some((vertex.lat, vertex.lon));
        }
    }
    for pair in vertices.windows(2) {
        if let Some(hit) = segment_hit(plane, turn_radius, &pair[0], &pair[1]) {
            return Some(hit);
        }
    }
    if closed && vertices.len() >= 3 {
        if let Some(hit) = segment_hit(plane, turn_radius, &vertices[vertices.len() - 1], &vertices[0])
        {
            return Some(hit);
        }
    }
    None
}

/// The corridor test for one feature geometry against one leg, as a hit fix: any point / vertex /
/// edge touching the corridor or turn disk, plus — for a polygon — the leg's centreline samples
/// inside the feature (a corridor wholly inside a large area has no vertex or edge to hit).
fn geometry_hits_corridor(
    plane: &LegPlane,
    turn_radius: Option<f64>,
    samples: &[(f64, f64)],
    geometry: &ChartGeometry,
    transform: &TileTransform,
) -> Option<(f64, f64)> {
    match geometry {
        ChartGeometry::Points(points) => points.iter().find_map(|(px, py)| {
            let (lat, lon) = transform.to_fix(*px, *py);
            let (along, xte) = plane.along_xte(lat, lon);
            vertex_hit(
                plane,
                turn_radius,
                &PlaneVertex {
                    along,
                    xte,
                    lat,
                    lon,
                },
            )
            .then_some((lat, lon))
        }),
        ChartGeometry::Lines(lines) => lines.iter().find_map(|line| {
            let vertices = project_points(plane, transform, line);
            polyline_hit(plane, turn_radius, &vertices, false)
        }),
        ChartGeometry::Polygons(rings) => {
            let mut projected: Vec<Vec<PlaneVertex>> = Vec::with_capacity(rings.len());
            for ring in rings {
                let vertices = project_points(plane, transform, ring);
                if let Some(hit) = polyline_hit(plane, turn_radius, &vertices, true) {
                    return Some(hit);
                }
                projected.push(vertices);
            }
            samples
                .iter()
                .find(|(lat, lon)| point_in_rings(&projected, *lat, *lon))
                .copied()
        }
        ChartGeometry::Empty => None,
    }
}

/* ------------------------------------------------------------------- the scan -- */

/// One observed depth reading inside a corridor.
#[derive(Clone, Copy)]
struct DepthObservation {
    depth_m: f64,
    lat: f64,
    lon: f64,
    source: &'static str,
}

/// Which accumulator a reading belongs to.
#[derive(Clone, Copy)]
enum DepthSlot {
    Sounding,
    DepthArea,
    Contour,
}

impl DepthSlot {
    fn source(self) -> &'static str {
        match self {
            DepthSlot::Sounding => "sounding",
            DepthSlot::DepthArea => "depth area",
            DepthSlot::Contour => "contour",
        }
    }
}

/// One screenable leg: its plane, its turn disk, its centreline samples and everything observed in
/// its corridor.  Every `worst_*` field keeps the LOWEST reading — the controlling depth.
struct LegScan {
    index: usize,
    plane: LegPlane,
    turn_radius: Option<f64>,
    samples: Vec<(f64, f64)>,
    /// The leg's geodesic length in nm (the budget and the reported distance use this).
    distance_nm: f64,
    worst_sounding: Option<DepthObservation>,
    worst_depth_area: Option<DepthObservation>,
    worst_contour: Option<DepthObservation>,
    land: Option<(f64, f64)>,
}

impl LegScan {
    fn record(&mut self, slot: DepthSlot, depth_m: f64, lat: f64, lon: f64) {
        let observation = DepthObservation {
            depth_m,
            lat,
            lon,
            source: slot.source(),
        };
        let target = match slot {
            DepthSlot::Sounding => &mut self.worst_sounding,
            DepthSlot::DepthArea => &mut self.worst_depth_area,
            DepthSlot::Contour => &mut self.worst_contour,
        };
        match target {
            Some(current) if current.depth_m <= depth_m => {}
            _ => *target = Some(observation),
        }
    }
}

/// The scan's running state: the findings (deduplicated by key), the first truncation reason and
/// the archive identity every key carries.
struct ScanState {
    archive_id: String,
    truncation: Option<String>,
    findings: Vec<RouteCheckFinding>,
    seen: std::collections::BTreeSet<String>,
    /// Screen-role features that carry no coordinates at all.  Such a feature cannot be placed in
    /// a corridor, so no finding can name it or show it on the chart — the count is reported in the
    /// notes instead of being silently skipped.
    unlocated: usize,
}

impl ScanState {
    fn new(archive_id: &str) -> Self {
        Self {
            archive_id: archive_id.to_string(),
            truncation: None,
            findings: Vec::new(),
            seen: std::collections::BTreeSet::new(),
            unlocated: 0,
        }
    }

    /// Records the first reason a part of the scan could not be screened — never overwritten by a
    /// later one, so the finding names the FIRST boundary the scan hit.
    fn truncate(&mut self, reason: String) {
        if self.truncation.is_none() {
            self.truncation = Some(reason);
        }
    }

    fn push(&mut self, draft: ChartDraft) {
        let finding = draft.into_finding();
        if self.seen.insert(finding.key.clone()) {
            self.findings.push(finding);
        }
    }

    /// A feature hazard — capped so one dense area cannot exhaust the finding budget.
    fn push_feature(&mut self, draft: ChartDraft) {
        if self.findings.len() >= MAX_CHART_FINDINGS.saturating_sub(1) {
            self.truncate(format!(
                "the finding limit ({MAX_CHART_FINDINGS}) was reached — further hazard features in the corridor were not reported"
            ));
            return;
        }
        self.push(draft);
    }
}

fn route_draft(
    code: &'static str,
    severity: &'static str,
    subject: String,
    position: Option<(f64, f64)>,
    title: String,
    detail: String,
) -> ChartDraft {
    ChartDraft {
        code,
        severity,
        scope: "route",
        subject_index: None,
        subject,
        position,
        title,
        detail,
        measured: Vec::new(),
    }
}

fn leg_draft(
    code: &'static str,
    severity: &'static str,
    leg: usize,
    archive_id: &str,
    position: Option<(f64, f64)>,
    title: String,
    detail: String,
) -> ChartDraft {
    ChartDraft {
        code,
        severity,
        scope: "leg",
        subject_index: Some(leg as i64),
        subject: format!("leg:{leg}@{archive_id}"),
        position,
        title,
        detail,
        measured: Vec::new(),
    }
}

/// A hazard feature's finding: leg-scoped, keyed by the layer and the charted position (5 decimal
/// places ≈ 1 m) so the same feature is one finding however many tiles or legs saw it.
fn feature_draft(
    code: &'static str,
    severity: &'static str,
    leg: usize,
    archive_id: &str,
    layer: &str,
    hit: (f64, f64),
    title: String,
    detail: String,
) -> ChartDraft {
    ChartDraft {
        code,
        severity,
        scope: "leg",
        subject_index: Some(leg as i64),
        subject: format!("leg:{leg}@{archive_id}:{layer}:{:.5},{:.5}", hit.0, hit.1),
        position: Some(hit),
        title,
        detail,
        measured: Vec::new(),
    }
}

/// Screens one obstruction / wreck feature: a hazard when its recorded depth (VALSOU) is unknown
/// (critical), below the vessel draft (critical) or inside the UKC margin (warning).  A recorded
/// depth at or above the requirement raises nothing; with no draft recorded the comparison is not
/// possible and the `vessel-draft-unset` finding already names that gap.
#[allow(clippy::too_many_arguments)]
fn evaluate_depth_hazard(
    feature: &ChartFeature,
    code: &'static str,
    title_noun: &str,
    layer_name: &str,
    key_layer: &str,
    legs: &mut [LegScan],
    state: &mut ScanState,
    input: &ChartScanInput<'_>,
    transform: &TileTransform,
) {
    let archive_id = state.archive_id.clone();
    let recorded = feature
        .numeric(&["VALSOU"])
        .or_else(|| feature.numeric(&["depth"]).filter(|_| feature.source_layer == "soundings"));
    let class = class_metric_label(feature, &["CATOBS", "CATOBJ", "CATWRK", "OBJNAM"]);
    let (severity, reason) = match recorded {
        Some(depth) => match input.draft_m {
            Some(draft) => {
                let required = draft + input.min_ukc_m;
                if depth < draft {
                    (
                        "critical",
                        format!(
                            "its recorded depth ({:.1} m) is below the vessel's draft ({:.1} m)",
                            depth, draft
                        ),
                    )
                } else if depth < required {
                    (
                        "warning",
                        format!(
                            "its recorded depth ({:.1} m) is inside the vessel's required {:.1} m (draft {:.1} m + minimum UKC {:.1} m)",
                            depth, required, draft, input.min_ukc_m
                        ),
                    )
                } else {
                    return;
                }
            }
            None => return,
        },
        None => (
            "critical",
            "its depth over the feature is not recorded (no VALSOU)".to_string(),
        ),
    };
    let feature_text = match &class {
        Some(value) => format!("`{layer_name}`, class {value}"),
        None => format!("`{layer_name}`"),
    };
    for leg in legs.iter_mut() {
        let hit = geometry_hits_corridor(
            &leg.plane,
            leg.turn_radius,
            &leg.samples,
            &feature.geometry,
            transform,
        );
        let Some(hit) = hit else { continue };
        let mut draft = feature_draft(
            code,
            severity,
            leg.index,
            &archive_id,
            key_layer,
            hit,
            format!("{title_noun} in the corridor on leg {}", leg.index + 1),
            format!(
                "A charted {feature_text} feature lies inside the corridor of leg {} — {reason}.",
                leg.index + 1
            ),
        );
        draft.measured.push(metric("layer", layer_name.to_string()));
        if let Some(value) = &class {
            draft.measured.push(metric("feature_class", value.clone()));
        }
        draft
            .measured
            .push(metric("charted_position", position_text(hit.0, hit.1)));
        if let Some(depth) = recorded {
            draft.measured.push(metric("val_sou_m", metres(depth)));
        }
        if let Some(draft_m) = input.draft_m {
            draft
                .measured
                .push(metric("required_depth_m", metres(draft_m + input.min_ukc_m)));
            draft.measured.push(metric("draft_m", metres(draft_m)));
            draft.measured.push(metric("min_ukc_m", metres(input.min_ukc_m)));
        }
        state.push_feature(draft);
    }
}

/// Screens one restricted-area / utility feature: a finding per leg the geometry touches.
#[allow(clippy::too_many_arguments)]
fn evaluate_area_hazard(
    feature: &ChartFeature,
    code: &'static str,
    severity: &'static str,
    title_noun: &str,
    layer_name: &str,
    key_layer: &str,
    class_attributes: &[&str],
    reason: &str,
    legs: &mut [LegScan],
    state: &mut ScanState,
    transform: &TileTransform,
) {
    let archive_id = state.archive_id.clone();
    let class = class_metric_label(feature, class_attributes);
    for leg in legs.iter_mut() {
        let hit = geometry_hits_corridor(
            &leg.plane,
            leg.turn_radius,
            &leg.samples,
            &feature.geometry,
            transform,
        );
        let Some(hit) = hit else { continue };
        let mut draft = feature_draft(
            code,
            severity,
            leg.index,
            &archive_id,
            key_layer,
            hit,
            format!("{title_noun} in the corridor on leg {}", leg.index + 1),
            format!(
                "A charted `{layer_name}` feature lies inside the corridor of leg {} — {reason}.",
                leg.index + 1
            ),
        );
        draft.measured.push(metric("layer", layer_name.to_string()));
        if let Some(value) = &class {
            draft.measured.push(metric("feature_class", value.clone()));
        }
        draft
            .measured
            .push(metric("charted_position", position_text(hit.0, hit.1)));
        state.push_feature(draft);
    }
}

/// Evaluates one decoded tile against every screenable leg.  Only the screened layers are read;
/// the per-tile feature budget becomes a truncation rather than a silent drop.
fn evaluate_tile(
    tile: &DecodedTile,
    format: ChartFormat,
    z: u8,
    x: u32,
    y: u32,
    legs: &mut [LegScan],
    state: &mut ScanState,
    input: &ChartScanInput<'_>,
) {
    let mut evaluated = 0usize;
    for layer in &tile.layers {
        let name = layer.name.as_str();
        let transform = TileTransform {
            z,
            x,
            y,
            extent: layer.extent,
        };
        for feature in &layer.features {
            let roles: Vec<Role> = feature_roles(feature, format)
                .into_iter()
                .filter(|role| category_enabled(&input.categories, role.category()))
                .collect();
            if roles.is_empty() {
                if format == ChartFormat::Mlt
                    && is_mlt_scanned_layer(name)
                    && feature.class.is_none()
                {
                    state.truncate(format!(
                        "tile {z}/{x}/{y} carries an unclassified MLT feature in `{name}` — it was not screened"
                    ));
                }
                continue;
            }
            evaluated += 1;
            if evaluated > MAX_FEATURES_PER_TILE {
                state.truncate(format!(
                    "tile {z}/{x}/{y} carries more than {MAX_FEATURES_PER_TILE} screened features — the rest of the tile was not read"
                ));
                return;
            }
            // A feature that plays a screen role but carries no coordinates cannot be tested against
            // any corridor: it is counted for the notes rather than dropped without a word.
            if matches!(feature.geometry, ChartGeometry::Empty) {
                state.unlocated += 1;
                continue;
            }
            let key_layer = feature_key_layer(feature, format);
            for role in roles {
                match role {
                Role::Sounding => {
                    let depth = match format {
                        ChartFormat::Mvt => feature.numeric(&["DEPTH"]),
                        ChartFormat::Mlt => feature
                            .numeric(&["depth"])
                            .or_else(|| feature.numeric(&["VALSOU"])),
                    };
                    let Some(depth) = depth else {
                        continue;
                    };
                    for leg in legs.iter_mut() {
                        let hit = geometry_hits_corridor(
                            &leg.plane,
                            leg.turn_radius,
                            &leg.samples,
                            &feature.geometry,
                            &transform,
                        );
                        if let Some(hit) = hit {
                            leg.record(DepthSlot::Sounding, depth, hit.0, hit.1);
                        }
                    }
                }
                Role::DepthArea => {
                    let Some(depth) = feature.numeric(&["DRVAL1"]) else {
                        continue;
                    };
                    for leg in legs.iter_mut() {
                        let hit = geometry_hits_corridor(
                            &leg.plane,
                            leg.turn_radius,
                            &leg.samples,
                            &feature.geometry,
                            &transform,
                        );
                        if let Some(hit) = hit {
                            leg.record(DepthSlot::DepthArea, depth, hit.0, hit.1);
                        }
                    }
                }
                Role::Contour => {
                    let Some(depth) = feature.numeric(&["VALDCO"]) else {
                        continue;
                    };
                    for leg in legs.iter_mut() {
                        let hit = geometry_hits_corridor(
                            &leg.plane,
                            leg.turn_radius,
                            &leg.samples,
                            &feature.geometry,
                            &transform,
                        );
                        if let Some(hit) = hit {
                            leg.record(DepthSlot::Contour, depth, hit.0, hit.1);
                        }
                    }
                }
                Role::Land => {
                    for leg in legs.iter_mut() {
                        if leg.land.is_some() {
                            continue;
                        }
                        let hit = geometry_hits_corridor(
                            &leg.plane,
                            leg.turn_radius,
                            &leg.samples,
                            &feature.geometry,
                            &transform,
                        );
                        if let Some(hit) = hit {
                            leg.land = Some(hit);
                        }
                    }
                }
                Role::Obstruction => evaluate_depth_hazard(
                    feature,
                    "obstruction-in-corridor",
                    "Obstruction",
                    name,
                    &key_layer,
                    legs,
                    state,
                    input,
                    &transform,
                ),
                Role::Wreck => evaluate_depth_hazard(
                    feature,
                    "wreck-in-corridor",
                    "Wreck",
                    name,
                    &key_layer,
                    legs,
                    state,
                    input,
                    &transform,
                ),
                Role::Restricted => evaluate_area_hazard(
                    feature,
                    "restricted-area-in-corridor",
                    "warning",
                    "Restricted area",
                    name,
                    &key_layer,
                    &["CATREA", "OBJNAM"],
                    "the chart marks it as a restricted area",
                    legs,
                    state,
                    &transform,
                ),
                Role::Utility => evaluate_area_hazard(
                    feature,
                    "utility-in-corridor",
                    "info",
                    "Submarine utility",
                    name,
                    &key_layer,
                    &["CATPIP", "CATCBL", "OBJNAM"],
                    "it is a charted pipeline or cable feature",
                    legs,
                    state,
                    &transform,
                ),
            }
        }
    }
}
}

/// The per-leg aggregate findings: depth below keel, safety-contour breach, corridor over land.
/// One finding per leg carrying the worst measurement — the key is the leg and the archive.
fn emit_leg_findings(
    state: &mut ScanState,
    legs: &[LegScan],
    archive_id: &str,
    input: &ChartScanInput<'_>,
) {
    let safety = input.safety_contour_m;
    for leg in legs {
        let leg_number = leg.index + 1;
        // A disabled category raises nothing — the caller's notes say "Not checked: …".
        let depths_on = input.categories.depths;
        let hazards_on = input.categories.hazards;

        if let Some(draft_m) = input.draft_m.filter(|_| depths_on) {
            let required = draft_m + input.min_ukc_m;
            let worst = match (leg.worst_sounding, leg.worst_depth_area) {
                (Some(sounding), Some(area)) => {
                    if area.depth_m < sounding.depth_m {
                        Some(area)
                    } else {
                        Some(sounding)
                    }
                }
                (Some(sounding), None) => Some(sounding),
                (None, Some(area)) => Some(area),
                (None, None) => None,
            };
            if let Some(observation) = worst.filter(|observation| observation.depth_m < required) {
                let (severity, title) = if observation.depth_m < draft_m {
                    (
                        "critical",
                        format!("Charted depth below the keel on leg {leg_number}"),
                    )
                } else {
                    (
                        "warning",
                        format!("Charted depth inside the UKC margin on leg {leg_number}"),
                    )
                };
                let mut draft = leg_draft(
                    "depth-below-keel",
                    severity,
                    leg.index,
                    archive_id,
                    Some((observation.lat, observation.lon)),
                    title,
                    format!(
                        "The shallowest charted depth in the corridor is {:.1} m ({}), below the vessel's required {:.1} m (draft {:.1} m + minimum UKC {:.1} m).",
                        observation.depth_m, observation.source, required, draft_m, input.min_ukc_m
                    ),
                );
                draft
                    .measured
                    .push(metric("depth_m", metres(observation.depth_m)));
                draft
                    .measured
                    .push(metric("required_depth_m", metres(required)));
                draft
                    .measured
                    .push(metric("charted_position", position_text(observation.lat, observation.lon)));
                draft.measured.push(metric("draft_m", metres(draft_m)));
                draft
                    .measured
                    .push(metric("min_ukc_m", metres(input.min_ukc_m)));
                draft
                    .measured
                    .push(metric("source", observation.source.to_string()));
                state.push(draft);
            }
        }

        let contour_breach = leg
            .worst_contour
            .filter(|observation| depths_on && observation.depth_m <= safety + SAFETY_CONTOUR_TOLERANCE_M);
        let area_breach = leg
            .worst_depth_area
            .filter(|observation| depths_on && observation.depth_m < safety - SAFETY_CONTOUR_TOLERANCE_M);
        let breach = match (contour_breach, area_breach) {
            (Some(contour), Some(area)) => {
                if area.depth_m < contour.depth_m {
                    Some(area)
                } else {
                    Some(contour)
                }
            }
            (Some(contour), None) => Some(contour),
            (None, Some(area)) => Some(area),
            (None, None) => None,
        };
        if let Some(observation) = breach {
            let mut draft = leg_draft(
                "safety-contour-breach",
                "warning",
                leg.index,
                archive_id,
                Some((observation.lat, observation.lon)),
                format!("Leg {leg_number} corridor breaches the safety contour"),
                format!(
                    "A charted {} reads {:.1} m inside the corridor — shallower than the {:.1} m safety contour.",
                    observation.source, observation.depth_m, safety
                ),
            );
            draft
                .measured
                .push(metric("contour_m", metres(observation.depth_m)));
            draft
                .measured
                .push(metric("safety_contour_m", metres(safety)));
            draft
                .measured
                .push(metric("charted_position", position_text(observation.lat, observation.lon)));
            draft
                .measured
                .push(metric("source", observation.source.to_string()));
            state.push(draft);
        }

        if let Some(land) = leg.land.filter(|_| hazards_on) {
            let mut draft = leg_draft(
                "corridor-over-land",
                "critical",
                leg.index,
                archive_id,
                Some(land),
                format!("Leg {leg_number} corridor crosses charted land"),
                format!(
                    "A charted land area (`lndare`) lies inside the corridor of leg {leg_number}."
                ),
            );
            draft
                .measured
                .push(metric("charted_position", position_text(land.0, land.1)));
            state.push(draft);
        }
    }
}

/* ------------------------------------------------------------------ the entry -- */

/// Runs the Phase 4b screen: archive-level checks, leg corridors, the tile read and the per-leg
/// aggregate findings.  `source: None` means no archive is active — a finding, never an empty pass.
pub(crate) fn scan_chart(
    source: Option<&dyn TileSource>,
    input: &ChartScanInput<'_>,
) -> ChartScanOutcome {
    let Some(source) = source else {
        let finding = route_draft(
            "chart-no-archive",
            "warning",
            "archive:none".to_string(),
            None,
            "No chart archive is active".to_string(),
            "No installed chart archive is active, so the corridor could not be screened against charted depths or hazards. Install or activate a chart, then run the chart scan again.".to_string(),
        );
        return ChartScanOutcome {
            findings: vec![finding.into_finding()],
            notes: vec![
                "No chart archive is active — no tile was read and no depth finding could be raised."
                    .to_string(),
            ],
            archive_id: String::new(),
            chart_format: String::new(),
            tiles_read: 0,
            legs_screened: 0,
            datum: input.datum.sounding_datum.clone(),
            datum_provenance: input.datum.provenance.clone(),
        };
    };

    let info = source.info();
    let archive_id = info.archive_id.clone();
    let format = ChartFormat::from_tile_type(&info.tile_type);
    let chart_format = format
        .map(|value| value.fingerprint_token())
        .unwrap_or_else(|| info.tile_type.clone());
    // With every chart category switched off the scan reads no tile at all — the caller's notes say
    // "Not checked: …" and only the archive-level scope findings are reported.
    let any_chart = input.categories.any_chart();
    let mut state = ScanState::new(&archive_id);

    /* --------------------------------------------------------- archive-level -- */

    if format.is_none() {
        let mut draft = route_draft(
            "chart-format-unsupported",
            "warning",
            format!("archive:{archive_id}"),
            None,
            "Chart tiles could not be decoded — depth screening skipped".to_string(),
            format!(
                "The active archive \"{}\" declares tile type `{}`, which this build does not decode. No depth or hazard finding was raised from it.",
                info.title, info.tile_type
            ),
        );
        draft.measured.push(metric("archive_title", info.title.clone()));
        draft
            .measured
            .push(metric("tile_type", info.tile_type.clone()));
        state.push(draft);
    }
    if !info.has_soundings {
        state.push(route_draft(
            "chart-no-soundings",
            "info",
            format!("archive:{archive_id}"),
            None,
            "Chart carries no soundings layer".to_string(),
            format!(
                "The active archive \"{}\" declares no soundings layer with a depth attribute — depth screening can only use depth areas (DRVAL1) and contour lines (VALDCO).",
                info.title
            ),
        ));
    }
    // The datum the scan read with — resolved by the store across `archive` → `tile` → `inferred` →
    // `manual` → `none`.  The finding stays honest in every tier: an inferred or operator-stated
    // datum is **not** something the cell self-reported, so the finding is still raised and says
    // exactly which tier produced the value (and whether the neighbours disagree).
    if !input.datum.provenance.eq(crate::chart::DATUM_FROM_ARCHIVE)
        && !input.datum.provenance.eq(crate::chart::DATUM_FROM_TILE)
        && input.datum.sounding_datum.trim().is_empty()
    {
        state.push(route_draft(
            "chart-datum-unrecorded",
            "info",
            format!("archive:{archive_id}"),
            None,
            "Sounding datum is not recorded".to_string(),
            format!(
                "The active archive \"{}\" records no sounding datum in its metadata or its own tiles, and no overlapping chart or operator note states one — the depths read here are the chart's own, and a clearance figure is only relative to that unstated datum.",
                info.title
            ),
        ));
    } else if input.datum.provenance != crate::chart::DATUM_FROM_ARCHIVE
        && input.datum.provenance != crate::chart::DATUM_FROM_TILE
    {
        let operator_stated = input.datum.provenance == crate::chart::DATUM_MANUAL;
        let title = if operator_stated {
            "Sounding datum is operator-stated, not in the archive"
        } else if input.datum.conflict {
            "Sounding datum is inferred — overlapping charts disagree"
        } else {
            "Sounding datum is inferred from a neighbouring chart"
        };
        let mut draft = route_draft(
            "chart-datum-unrecorded",
            "info",
            format!("archive:{archive_id}"),
            None,
            title.to_string(),
            format!(
                "The active archive \"{}\" records no sounding datum in its metadata or its own tiles. {} The depths read here are relative to that stated datum, not to one this cell reported.",
                info.title,
                if input.datum.notice.trim().is_empty() {
                    format!(
                        "The scan used \"{}\".",
                        input.datum.sounding_datum.trim()
                    )
                } else {
                    input.datum.notice.trim().to_string()
                }
            ),
        );
        draft
            .measured
            .push(metric("datum", input.datum.sounding_datum.trim().to_string()));
        draft
            .measured
            .push(metric("datum_provenance", input.datum.provenance.clone()));
        if input.datum.conflict {
            draft.measured.push(metric("datum_conflict", "yes".to_string()));
        }
        state.push(draft);
    }
    if input.draft_m.is_none() {
        let mut draft = route_draft(
            "vessel-draft-unset",
            "warning",
            "route".to_string(),
            None,
            "Vessel draft is not recorded".to_string(),
            "No deep draft is recorded on the vessel record — the depth-below-keel rule was not evaluated. Record the draft in Vessel & Resources → Vessel and run the chart scan again."
                .to_string(),
        );
        draft
            .measured
            .push(metric("min_ukc_m", metres(input.min_ukc_m)));
        state.push(draft);
    }

    /* ------------------------------------------------------------ leg planes -- */

    let mut ordered: Vec<&RouteWaypoint> = input.waypoints.iter().collect();
    ordered.sort_by_key(|waypoint| waypoint.seq_order);
    let count = ordered.len();
    let method = geometry_method(&input.route.default_calc_method);
    let mut legs: Vec<LegScan> = Vec::new();
    let mut scanned_nm = 0.0f64;
    if count >= 2 && any_chart {
        for leg in 0..count - 1 {
            if legs.len() >= MAX_SCREENED_LEGS {
                state.truncate(format!(
                    "the leg budget ({MAX_SCREENED_LEGS} legs) was reached — leg {} onward was not screened",
                    leg + 1
                ));
                break;
            }
            let from = ordered[leg];
            let to = ordered[leg + 1];
            if !valid_coordinate(from.lat, from.lon) || !valid_coordinate(to.lat, to.lon) {
                // An unusable fix is a 4a critical; there is no corridor to build for it.
                continue;
            }
            let distance = if method == "mercator" {
                rhumb_line_nm((from.lat, from.lon), (to.lat, to.lon))
            } else {
                great_circle_nm((from.lat, from.lon), (to.lat, to.lon))
            };
            let Some(distance) = distance.filter(|value| value.is_finite() && *value > ZERO_LEG_NM)
            else {
                continue;
            };
            if scanned_nm + distance > MAX_SCAN_NM {
                state.truncate(format!(
                    "the scan budget ({MAX_SCAN_NM:.0} nm) was reached — leg {} onward was not screened",
                    leg + 1
                ));
                break;
            }
            let port = to.xtd_port_nm.unwrap_or(input.default_xtd_nm);
            let stbd = to.xtd_stbd_nm.unwrap_or(input.default_xtd_nm);
            let Some(plane) = LegPlane::new((from.lat, from.lon), (to.lat, to.lon), port, stbd)
            else {
                continue;
            };
            scanned_nm += distance;
            // The turn disk belongs to the leg INTO an interior waypoint (its TARGET), so a turn is
            // screened once — on the incoming leg — exactly as the 4a turn rules read the target.
            let turn_radius = if leg + 2 < count {
                to.turn_radius_nm
                    .filter(|radius| radius.is_finite() && *radius > 0.0)
            } else {
                None
            };
            let samples = plane.samples();
            legs.push(LegScan {
                index: leg,
                plane,
                turn_radius,
                samples,
                distance_nm: distance,
                worst_sounding: None,
                worst_depth_area: None,
                worst_contour: None,
                land: None,
            });
        }
    }

    /* ------------------------------------------------------------- tile read -- */

    let mut tiles_read = 0usize;
    let mut mlt_decoded_any = false;
    let mut mlt_format_failure: Option<String> = None;
    let mut mlt_failure_tile: Option<String> = None;
    // The archive's own answer at the scan zoom: the tiles it holds and the tiles it does not.  This
    // is the measured coverage `leg-outside-chart` is decided from — the metadata rectangle is only
    // the fallback for a scan that read no tile at all.
    let mut tiles_held: std::collections::BTreeSet<(u8, u32, u32)> =
        std::collections::BTreeSet::new();
    let mut tiles_absent: std::collections::BTreeSet<(u8, u32, u32)> =
        std::collections::BTreeSet::new();
    let mut coverage_zoom: Option<u8> = None;
    if format.is_some() && any_chart && !legs.is_empty() {
        let zoom = match format {
            Some(ChartFormat::Mvt) => scan_zoom(info, &input.categories),
            Some(ChartFormat::Mlt) => mlt_scan_zoom(info),
            None => info.min_zoom,
        };
        coverage_zoom = Some(zoom);
        let mut tile_set: std::collections::BTreeSet<(u8, u32, u32)> =
            std::collections::BTreeSet::new();
        for leg in &legs {
            let corridor = corridor_bounds(&leg.plane, leg.turn_radius, CORRIDOR_BBOX_PAD_DEG);
            corridor_tiles(&corridor, zoom, &mut tile_set);
        }
        let mut tiles: Vec<(u8, u32, u32)> = tile_set.into_iter().collect();
        if tiles.len() > MAX_SCAN_TILES {
            let skipped = tiles.len() - MAX_SCAN_TILES;
            tiles.truncate(MAX_SCAN_TILES);
            state.truncate(format!(
                "the tile budget ({MAX_SCAN_TILES} tiles) was reached — {skipped} corridor tile(s) were not read"
            ));
        }
        for (z, x, y) in tiles {
            tiles_read += 1;
            let bytes = match source.tile(z, x, y) {
                Ok(Some(bytes)) => {
                    tiles_held.insert((z, x, y));
                    bytes
                }
                Ok(None) => {
                    tiles_absent.insert((z, x, y));
                    continue;
                }
                Err(err) => {
                    state.truncate(format!("tile {z}/{x}/{y} could not be read ({err})"));
                    continue;
                }
            };
            let decoded = match format {
                Some(ChartFormat::Mvt) => match decode_chart_tile(&bytes) {
                    Ok(decoded) => decoded,
                    Err(err) => {
                        state.truncate(format!("tile {z}/{x}/{y} could not be decoded ({err})"));
                        continue;
                    }
                },
                Some(ChartFormat::Mlt) => match decode_mlt_tile(&bytes) {
                    Ok(decoded) => {
                        mlt_decoded_any = true;
                        for gap in &decoded.gaps {
                            state.truncate(format!(
                                "tile {z}/{x}/{y} layer `{}`: {} ({})",
                                gap.layer,
                                gap.reason,
                                gap.kind.label()
                            ));
                        }
                        decoded
                    }
                    Err(err) => {
                        if err.kind == crate::mlt::MltErrorKind::FormatUnsupported {
                            mlt_format_failure = Some(err.reason);
                            mlt_failure_tile = Some(format!("{z}/{x}/{y}"));
                        } else {
                            state.truncate(format!(
                                "tile {z}/{x}/{y} could not be decoded ({})",
                                err.reason
                            ));
                        }
                        continue;
                    }
                },
                None => continue,
            };
            let tile_format = decoded.format;
            evaluate_tile(&decoded, tile_format, z, x, y, &mut legs, &mut state, input);
        }
    }

    if format == Some(ChartFormat::Mlt) {
        if !mlt_decoded_any {
            if let Some(reason) = &mlt_format_failure {
                let mut draft = route_draft(
                    "chart-format-unsupported",
                    "warning",
                    format!("archive:{archive_id}"),
                    None,
                    "Chart tiles could not be decoded — depth screening skipped".to_string(),
                    format!(
                        "The active archive \"{}\" is a pre-baked MLT archive whose tiles the MLT decoder could not read ({}). No depth or hazard finding was raised from it.",
                        info.title, reason
                    ),
                );
                draft.measured.push(metric("archive_title", info.title.clone()));
                draft
                    .measured
                    .push(metric("tile_type", info.tile_type.clone()));
                state.push(draft);
            }
        } else if let Some(failure_tile) = mlt_failure_tile {
            state.truncate(format!(
                "tile {failure_tile} could not be decoded ({})",
                mlt_format_failure
                    .as_deref()
                    .unwrap_or("unsupported MLT format")
            ));
        }
    }

    /* ---------------------------------------------- coverage, measured from the archive -- */

    // `leg-outside-chart` is decided against the tiles the archive actually holds at the scan zoom.
    // The declared bounds are metadata: an edge tile carries data past them (a route running along
    // the chart's edge is on the chart), and a multi-cell archive's bounds box can cover water it
    // never tiled.  The bounds stay the fallback for a scan that read no tile at all — an
    // unsupported format, or every chart category switched off.
    let mut coverage = CoverageTally::default();
    for leg in &legs {
        // The unpadded box: `CORRIDOR_BBOX_PAD_DEG` belongs to the tile read, never to coverage.
        let corridor = corridor_bounds(&leg.plane, leg.turn_radius, 0.0);
        let midpoint = leg.plane.fix(leg.plane.length / 2.0, 0.0);
        let leg_number = leg.index + 1;
        let mut draft = if let Some(zoom) = coverage_zoom {
            let required = corridor_required_tiles(&corridor, zoom);
            let held = required
                .iter()
                .filter(|tile| tiles_held.contains(*tile))
                .count();
            // The tally covers every leg — a scan where the archive holds everything must still
            // report how many corridor tiles the screen asked for, or "0 needed" would read as
            // "nothing was checked".
            coverage.tiles_required += required.len();
            coverage.tiles_missing += required.len() - held;
            if held == required.len() {
                continue;
            }
            coverage.legs_outside += 1;
            let absent = required
                .iter()
                .filter(|tile| tiles_absent.contains(*tile))
                .count();
            let unread = required.len() - held - absent;
            let (title, detail) = if held == 0 {
                // An unread tile is an interrupted scan (`scan-truncated` names it), not a leg lying
                // off the chart — the title must not claim the archive lacks a tile nobody opened.
                let title = if absent == required.len() {
                    format!("Leg {leg_number} lies outside the chart's coverage")
                } else {
                    format!("Leg {leg_number} was not screened — its corridor tile(s) were not read")
                };
                (
                    title,
                    format!(
                        "The corridor of leg {leg_number} needs {} tile(s) at z{zoom} and none of them were read from chart \"{}\" ({absent} not in the archive, {unread} not read) — it was not screened for depths or hazards.",
                        required.len(),
                        info.title
                    ),
                )
            } else {
                (
                    format!("Part of leg {leg_number} lies outside the chart's coverage"),
                    format!(
                        "The corridor of leg {leg_number} needs {} tile(s) at z{zoom}; {held} of them were read from chart \"{}\" ({absent} not in the archive, {unread} not read) — the part outside the archive was not screened for depths or hazards.",
                        required.len(),
                        info.title
                    ),
                )
            };
            let mut draft = leg_draft(
                "leg-outside-chart",
                "warning",
                leg.index,
                &archive_id,
                Some(midpoint),
                title,
                detail,
            );
            draft
                .measured
                .push(metric("leg_distance", nm_metric(leg.distance_nm)));
            draft
                .measured
                .push(metric("tiles_required", required.len().to_string()));
            draft
                .measured
                .push(metric("tiles_missing", (required.len() - held).to_string()));
            draft.measured.push(metric("scan_zoom", zoom.to_string()));
            draft
        } else {
            if corridor_inside_bounds(info, &corridor) {
                continue;
            }
            let (title, detail) = if corridor_overlaps_bounds(info, &corridor) {
                (
                    format!("Part of leg {leg_number} lies outside the chart's coverage"),
                    format!(
                        "The corridor of leg {leg_number} extends past the bounds of chart \"{}\" — the part outside the chart was not screened for depths or hazards.",
                        info.title
                    ),
                )
            } else {
                (
                    format!("Leg {leg_number} lies outside the chart's coverage"),
                    format!(
                        "The corridor of leg {leg_number} lies wholly outside the bounds of chart \"{}\" — it was not screened for depths or hazards.",
                        info.title
                    ),
                )
            };
            let mut draft = leg_draft(
                "leg-outside-chart",
                "warning",
                leg.index,
                &archive_id,
                Some(midpoint),
                title,
                detail,
            );
            draft
                .measured
                .push(metric("leg_distance", nm_metric(leg.distance_nm)));
            draft
        };
        draft
            .measured
            .push(metric("charted_position", position_text(midpoint.0, midpoint.1)));
        state.push(draft);
    }

    /* -------------------------------------------------- per-leg aggregate findings -- */

    emit_leg_findings(&mut state, &legs, &archive_id, input);

    /* ---------------------------------------------------------- finalise & notes -- */

    let legs_screened = if format.is_some()
        && any_chart
        && (format != Some(ChartFormat::Mlt) || mlt_decoded_any)
    {
        legs.len()
    } else {
        0
    };
    let mut truncation = state.truncation.take();
    let mut findings = std::mem::take(&mut state.findings);
    // Defence in depth: a finding whose category is switched off is dropped even if a rule path
    // missed its own gate (the always-on scope codes survive every toggle).
    findings.retain(|finding| code_enabled(&input.categories, &finding.code));
    sort_findings(&mut findings);
    if truncation.is_none() && findings.len() >= MAX_CHART_FINDINGS {
        truncation = Some(format!(
            "the finding limit ({MAX_CHART_FINDINGS}) was reached — some findings were not reported"
        ));
    }
    if let Some(reason) = &truncation {
        findings.truncate(MAX_CHART_FINDINGS.saturating_sub(1));
        let mut draft = route_draft(
            "scan-truncated",
            "warning",
            format!("scan:{archive_id}"),
            None,
            "Chart scan was truncated".to_string(),
            format!("{reason} — the chart data outside what was read was not screened."),
        );
        draft
            .measured
            .push(metric("tiles_read", tiles_read.to_string()));
        findings.push(draft.into_finding());
        sort_findings(&mut findings);
    }

    let datum = input.datum.sounding_datum.trim();
    let datum_text = if datum.is_empty() {
        "not recorded by the archive".to_string()
    } else if input.datum.provenance == crate::chart::DATUM_FROM_ARCHIVE
        || input.datum.provenance == crate::chart::DATUM_FROM_TILE
    {
        format!("\"{datum}\"")
    } else {
        format!(
            "\"{datum}\" ({}, not stated by this cell)",
            if input.datum.provenance == crate::chart::DATUM_MANUAL {
                "operator-stated"
            } else if input.datum.conflict {
                "inferred; overlapping charts disagree"
            } else {
                "inferred"
            }
        )
    };
    let mut notes = Vec::new();
    match format {
        Some(ChartFormat::Mvt) => notes.push(match coverage_zoom {
            Some(zoom) => format!(
                "Chart \"{}\" ({}) — {} tile(s) read, {} leg(s) screened at z{zoom}.",
                info.title,
                info.tile_type,
                tiles_read,
                legs.len()
            ),
            None => format!(
                "Chart \"{}\" ({}) — {} tile(s) read, no leg was screened.",
                info.title, info.tile_type, tiles_read
            ),
        }),
        Some(ChartFormat::Mlt) => {
            if !mlt_decoded_any {
                if let Some(reason) = &mlt_format_failure {
                    notes.push(format!(
                        "Chart \"{}\" is a pre-baked MLT archive whose tiles could not be decoded ({}); no tile was screened.",
                        info.title, reason
                    ));
                } else {
                    notes.push(format!(
                        "Chart \"{}\" (mlt, decoder {}) — {} tile(s) read, no tile answered the corridor.",
                        info.title,
                        crate::chart_feature::MLT_DECODER_VERSION,
                        tiles_read
                    ));
                }
            } else {
                notes.push(format!(
                    "Chart \"{}\" (mlt, decoder {}) — {} tile(s) read, {} leg(s) screened at z{} ({}).",
                    info.title,
                    crate::chart_feature::MLT_DECODER_VERSION,
                    tiles_read,
                    legs_screened,
                    mlt_scan_zoom(info),
                    if info.band.trim().is_empty() { "band not recorded" } else { info.band.trim() }
                ));
                notes.push(
                    "MLT tiles are pre-baked and generalised for their usage band; the screen reads the band-floor tile. Display category, SCAMIN and renderer toggles are not applied."
                        .to_string(),
                );
            }
        }
        None => notes.push(format!(
            "Chart \"{}\" — tile type `{}` was not decoded; no tile was read.",
            info.title, info.tile_type
        )),
    }
    notes.push(match input.datum.notice.trim() {
        // The notice names the provenance, the source archive(s) and any disagreement — carried into
        // the note verbatim so the panel, its tooltip and the status bar all state the same facts.
        "" => format!("Sounding datum: {datum_text}."),
        notice => format!("Sounding datum: {datum_text} — {notice}"),
    });
    // The coverage facts behind any `leg-outside-chart` finding: the zoom the screen read, how many
    // corridor tiles it needed, how many the archive does not hold, and the rectangle the archive
    // *declares*.  Without these a "leg lies outside the chart" finding cannot be told from a scan
    // that simply read the wrong zoom, and the operator had to guess.
    if let Some(zoom) = coverage_zoom {
        notes.push(format!(
            "Coverage at z{zoom} (archive z{}–z{}, {}): {} corridor tile(s) needed, {} not held by the archive, {} leg(s) affected. Declared bounds: lat {:.4}…{:.4}, lon {:.4}…{:.4}.",
            info.min_zoom,
            info.max_zoom,
            if info.band.trim().is_empty() {
                "band not recorded"
            } else {
                info.band.trim()
            },
            coverage.tiles_required,
            coverage.tiles_missing,
            coverage.legs_outside,
            info.bounds.min_latitude,
            info.bounds.max_latitude,
            info.bounds.min_longitude,
            info.bounds.max_longitude
        ));
    }
    if state.unlocated > 0 {
        notes.push(format!(
            "{} chart feature(s) matched a screen role but carry no coordinates — no position could be named for them, so they were not tested against the corridor.",
            state.unlocated
        ));
    }
    if let Some(reason) = &truncation {
        notes.push(format!("The chart scan was truncated: {reason}."));
    }

    ChartScanOutcome {
        findings,
        notes,
        archive_id,
        chart_format,
        tiles_read,
        legs_screened,
        datum: input.datum.sounding_datum.clone(),
        datum_provenance: input.datum.provenance.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    use crate::chart::{ChartBounds, ChartLayerZoom};
    use crate::mlt::tests as mlt_enc;
    use crate::mvt::tests as enc;

    /// One synthetic chart archive: its info record and a z0 tile map.
    struct FakeChart {
        info: ChartArchiveInfo,
        tiles: HashMap<(u8, u32, u32), Vec<u8>>,
    }

    impl FakeChart {
        fn new(info: ChartArchiveInfo, tile: Option<Vec<u8>>) -> Self {
            let mut tiles = HashMap::new();
            if let Some(bytes) = tile {
                tiles.insert((0, 0, 0), bytes);
            }
            Self { info, tiles }
        }

        /// An archive that answers exactly `coords` — the coverage picture a real archive has.
        fn with_tiles(info: ChartArchiveInfo, coords: &[(u8, u32, u32)], tile: Vec<u8>) -> Self {
            let mut tiles = HashMap::new();
            for coord in coords {
                tiles.insert(*coord, tile.clone());
            }
            Self { info, tiles }
        }
    }

    impl TileSource for FakeChart {
        fn info(&self) -> &ChartArchiveInfo {
            &self.info
        }

        fn tile(&self, z: u8, x: u32, y: u32) -> Result<Option<Vec<u8>>, String> {
            Ok(self.tiles.get(&(z, x, y)).cloned())
        }
    }

    /// A `ChartArchiveInfo` fixture: one zoom (z0), the given layers, the given bounds.
    fn chart_info(
        tile_type: &str,
        layers: &[(&str, u8)],
        bounds: ChartBounds,
        has_soundings: bool,
        datum: &str,
    ) -> ChartArchiveInfo {
        ChartArchiveInfo {
            archive_id: "arch0001".to_string(),
            file_name: "fixture.pmtiles".to_string(),
            bytes: 1,
            title: "Fixture chart".to_string(),
            min_zoom: 0,
            max_zoom: 0,
            bounds,
            center_longitude: 0.0,
            center_latitude: 0.0,
            center_zoom: 0,
            tile_type: tile_type.to_string(),
            archive_tile_compression: "none".to_string(),
            content_type: "application/vnd.mapbox-vector-tile".to_string(),
            content_encoding: "identity".to_string(),
            clustered: true,
            vector_layers: layers.iter().map(|(name, _)| name.to_string()).collect(),
            vector_layer_zoom: layers
                .iter()
                .map(|(name, min_zoom)| ChartLayerZoom {
                    id: name.to_string(),
                    min_zoom: *min_zoom,
                    max_zoom: 0,
                })
                .collect(),
            has_soundings,
            sounding_datum: datum.to_string(),
            vertical_datum: String::new(),
            datum_provenance: if datum.trim().is_empty() {
                crate::chart::DATUM_NONE.to_string()
            } else {
                crate::chart::DATUM_FROM_ARCHIVE.to_string()
            },
            datum_conflict: false,
            datum_notice: String::new(),
            cscl: 0,
            band: String::new(),
            addressed_tiles: None,
        }
    }

    fn world_bounds() -> ChartBounds {
        ChartBounds {
            min_longitude: -10.0,
            min_latitude: -10.0,
            max_longitude: 10.0,
            max_latitude: 10.0,
        }
    }

    /// The fixture archive every depth test uses: z0, soundings-bearing, a recorded datum, every
    /// layer the screen reads.
    fn mvt_info() -> ChartArchiveInfo {
        chart_info(
            "mvt",
            &[
                ("soundg", 0),
                ("depare", 0),
                ("depcnt", 0),
                ("lndare", 0),
                ("obstrn", 0),
                ("uwtroc", 0),
                ("wrecks", 0),
                ("resare", 0),
                ("pipare", 0),
                ("pipsol", 0),
            ],
            world_bounds(),
            true,
            "MHWS",
        )
    }

    /// Tile pixel for a fix in the single z0 tile (extent 4096) — the inverse of the scanner's
    /// `TileTransform::to_fix`.
    fn pixel(lat: f64, lon: f64) -> (i32, i32) {
        let n = 4096f64;
        let x = ((lon + 180.0) / 360.0 * n).round() as i32;
        let radians = lat.to_radians();
        let y = ((1.0 - (radians.tan() + 1.0 / radians.cos()).ln() / std::f64::consts::PI) / 2.0 * n)
            .round() as i32;
        (x, y)
    }

    /// Builds one feature's command stream from fixes, tracking the MVT cursor across parts.
    struct Geom {
        cursor: (i32, i32),
        commands: Vec<u32>,
    }

    impl Geom {
        fn new() -> Self {
            Self {
                cursor: (0, 0),
                commands: Vec::new(),
            }
        }

        fn start(&mut self, at: (i32, i32)) {
            let delta = (at.0 - self.cursor.0, at.1 - self.cursor.1);
            self.commands.extend(enc::move_to(&[delta]));
            self.cursor = at;
        }

        fn extend(&mut self, points: &[(i32, i32)]) {
            let mut deltas = Vec::new();
            for point in points {
                deltas.push((point.0 - self.cursor.0, point.1 - self.cursor.1));
                self.cursor = *point;
            }
            self.commands.extend(enc::line_to(&deltas));
        }

        fn close(&mut self) {
            self.commands.extend(enc::close_path());
        }
    }

    fn point_at(lat: f64, lon: f64) -> Vec<u32> {
        enc::move_to(&[pixel(lat, lon)])
    }

    /// A closed ring through fixes (ClosePath closes it implicitly — the first point is not
    /// repeated).
    fn area_at(rings: &[&[(f64, f64)]]) -> Vec<u32> {
        let mut geom = Geom::new();
        for ring in rings {
            let pixels: Vec<(i32, i32)> = ring.iter().map(|(lat, lon)| pixel(*lat, *lon)).collect();
            let (first, rest) = pixels.split_first().expect("a ring has points");
            geom.start(*first);
            geom.extend(rest);
            geom.close();
        }
        geom.commands
    }

    fn line_at(points: &[(f64, f64)]) -> Vec<u32> {
        let mut geom = Geom::new();
        let pixels: Vec<(i32, i32)> = points.iter().map(|(lat, lon)| pixel(*lat, *lon)).collect();
        let (first, rest) = pixels.split_first().expect("a line has points");
        geom.start(*first);
        geom.extend(rest);
        geom.commands
    }

    /// A one-attribute numeric layer: `features` are `(value, geometry commands)`; feature `i`
    /// carries the tag pair `(key 0, value i)`.
    fn numeric_layer(
        name: &str,
        attribute: &str,
        geometry_type: u32,
        features: &[(f64, Vec<u32>)],
    ) -> Vec<u8> {
        let values: Vec<Vec<u8>> = features
            .iter()
            .map(|(value, _)| enc::double_value(*value))
            .collect();
        let encoded: Vec<Vec<u8>> = features
            .iter()
            .enumerate()
            .map(|(index, (_, commands))| enc::feature(geometry_type, &[0, index as u32], commands))
            .collect();
        enc::layer(name, 4096, &[attribute], &values, &encoded)
    }

    /// An attribute-less layer (land, restricted areas, utilities): no tags on any feature.
    fn bare_layer(name: &str, geometry_type: u32, features: &[Vec<u32>]) -> Vec<u8> {
        let encoded: Vec<Vec<u8>> = features
            .iter()
            .map(|commands| enc::feature(geometry_type, &[], commands))
            .collect();
        enc::layer(name, 4096, &[], &[], &encoded)
    }

    fn route_fixture(method: &str) -> Route {
        Route {
            id: 1,
            name: "Passage".to_string(),
            default_calc_method: method.to_string(),
            default_wp_symbol: "wp_circle".to_string(),
            planned_speed_kn: Some(12.0),
            departure_tz: String::new(),
            is_template: false,
            notes: String::new(),
            created_epoch_secs: 0,
            updated_epoch_secs: 0,
        }
    }

    fn waypoint_fixture(seq: i64, lat: f64, lon: f64) -> RouteWaypoint {
        RouteWaypoint {
            id: seq + 1,
            route_id: 1,
            seq_order: seq,
            name: format!("WP{}", seq + 1),
            lat,
            lon,
            leg_speed_kn: Some(12.0),
            turn_radius_nm: None,
            xtd_port_nm: Some(0.5),
            xtd_stbd_nm: Some(0.5),
            chart_ref: String::new(),
            notes: String::new(),
            radius_circle: false,
            stop_kind: String::new(),
            hold_hours: None,
            symbol: String::new(),
        }
    }

    /// A north-bound 30 nm fixture leg from (0, 0) to (0.5, 0) with a 0.5 nm corridor each side.
    fn north_leg() -> (Route, Vec<RouteWaypoint>) {
        let route = route_fixture("great_circle");
        let waypoints = vec![
            waypoint_fixture(0, 0.0, 0.0),
            waypoint_fixture(1, 0.5, 0.0),
        ];
        (route, waypoints)
    }

    fn scan(
        info: ChartArchiveInfo,
        tile: Option<Vec<u8>>,
        route: &Route,
        waypoints: &[RouteWaypoint],
        draft_m: Option<f64>,
        safety_contour_m: f64,
    ) -> ChartScanOutcome {
        scan_categories(
            info,
            tile,
            route,
            waypoints,
            draft_m,
            safety_contour_m,
            RouteCheckCategories::default(),
        )
    }

    fn scan_categories(
        info: ChartArchiveInfo,
        tile: Option<Vec<u8>>,
        route: &Route,
        waypoints: &[RouteWaypoint],
        draft_m: Option<f64>,
        safety_contour_m: f64,
        categories: RouteCheckCategories,
    ) -> ChartScanOutcome {
        let datum = info.datum();
        let chart = FakeChart::new(info, tile);
        let input = ChartScanInput {
            route,
            waypoints,
            default_xtd_nm: 0.5,
            min_ukc_m: 0.6,
            safety_contour_m,
            draft_m,
            categories,
            datum,
        };
        scan_chart(Some(&chart), &input)
    }

    /// A scan over an archive that answers exactly `coords` — the coverage a real archive has.
    fn scan_tiles(
        info: ChartArchiveInfo,
        coords: &[(u8, u32, u32)],
        tile: Vec<u8>,
        route: &Route,
        waypoints: &[RouteWaypoint],
        draft_m: Option<f64>,
        safety_contour_m: f64,
    ) -> ChartScanOutcome {
        let datum = info.datum();
        let chart = FakeChart::with_tiles(info, coords, tile);
        let input = ChartScanInput {
            route,
            waypoints,
            default_xtd_nm: 0.5,
            min_ukc_m: 0.6,
            safety_contour_m,
            draft_m,
            categories: RouteCheckCategories::default(),
            datum,
        };
        scan_chart(Some(&chart), &input)
    }

    fn codes(outcome: &ChartScanOutcome) -> Vec<String> {
        outcome.findings.iter().map(|f| f.code.clone()).collect()
    }

    fn finding<'a>(outcome: &'a ChartScanOutcome, code: &str) -> &'a RouteCheckFinding {
        outcome
            .findings
            .iter()
            .find(|f| f.code == code)
            .unwrap_or_else(|| panic!("expected a {code} finding; got {:?}", codes(outcome)))
    }

    fn metric_value<'a>(finding: &'a RouteCheckFinding, label: &str) -> &'a str {
        finding
            .measured
            .iter()
            .find(|m| m.label == label)
            .unwrap_or_else(|| panic!("expected a {label} measurement"))
            .value
            .as_str()
    }

    #[test]
    fn soundings_in_the_corridor_raise_depth_below_keel_by_severity() {
        let (route, waypoints) = north_leg();
        let tile = enc::tile(&[numeric_layer(
            "soundg",
            "DEPTH",
            1,
            &[
                (6.0, point_at(0.25, 0.0)),  // below the 6.4 m draft → critical
                (20.0, point_at(0.10, 0.0)), // deep
            ],
        )]);
        let outcome = scan(mvt_info(), Some(tile), &route, &waypoints, Some(6.4), 10.0);
        assert_eq!(outcome.tiles_read, 1);
        assert_eq!(outcome.legs_screened, 1);
        assert_eq!(outcome.archive_id, "arch0001");

        let shallow = finding(&outcome, "depth-below-keel");
        assert_eq!(shallow.severity, "critical");
        assert_eq!(shallow.key, "v1:1:depth-below-keel:leg:0@arch0001");
        assert_eq!(metric_value(shallow, "depth_m"), "6.0");
        assert_eq!(metric_value(shallow, "required_depth_m"), "7.0");
        assert_eq!(metric_value(shallow, "draft_m"), "6.4");
        assert_eq!(metric_value(shallow, "source"), "sounding");
        assert_eq!(
            outcome
                .findings
                .iter()
                .filter(|f| f.code == "depth-below-keel")
                .count(),
            1,
            "one finding per leg, carrying the shallowest sounding — never one per sounding"
        );
        assert!(!codes(&outcome).contains(&"safety-contour-breach".to_string()));
        assert!(
            outcome.notes.iter().any(|note| note.contains(
                "Chart \"Fixture chart\" (mvt) — 1 tile(s) read, 1 leg(s) screened at z0."
            )),
            "{:?}",
            outcome.notes
        );
        assert!(
            outcome.notes.iter().any(|note| note
                .contains("Coverage at z0 (archive z0–z0, band not recorded): 1 corridor tile(s) needed, 0 not held by the archive, 0 leg(s) affected.")),
            "the coverage note names the zoom, the tally and the declared bounds: {:?}",
            outcome.notes
        );
        assert!(
            outcome
                .notes
                .iter()
                .any(|note| note.contains("Sounding datum: \"MHWS\"")),
            "{:?}",
            outcome.notes
        );

        // 6.9 m is above the draft but inside the 7.0 m requirement → warning.
        let tile = enc::tile(&[numeric_layer(
            "soundg",
            "DEPTH",
            1,
            &[(6.9, point_at(0.25, 0.0))],
        )]);
        let outcome = scan(mvt_info(), Some(tile), &route, &waypoints, Some(6.4), 10.0);
        let margin = finding(&outcome, "depth-below-keel");
        assert_eq!(margin.severity, "warning");
        assert_eq!(metric_value(margin, "depth_m"), "6.9");

        // 20 m raises no finding at all — an empty list is the honest "no finding raised by the
        // chart data read", never a statement of safety.
        let tile = enc::tile(&[numeric_layer(
            "soundg",
            "DEPTH",
            1,
            &[(20.0, point_at(0.25, 0.0))],
        )]);
        let outcome = scan(mvt_info(), Some(tile), &route, &waypoints, Some(6.4), 10.0);
        assert_eq!(outcome.findings, Vec::new(), "{:?}", codes(&outcome));
    }

    #[test]
    fn a_sounding_beside_the_corridor_is_not_this_legs_finding() {
        let (route, waypoints) = north_leg();
        // 0.05° of longitude at the equator is ≈ 3 nm — far outside the 0.5 nm corridor.
        let off = enc::tile(&[numeric_layer(
            "soundg",
            "DEPTH",
            1,
            &[(2.0, point_at(0.25, 0.05))],
        )]);
        let outcome = scan(mvt_info(), Some(off), &route, &waypoints, Some(6.4), 10.0);
        assert!(
            !codes(&outcome).contains(&"depth-below-keel".to_string()),
            "{:?}",
            codes(&outcome)
        );
        // The same sounding inside the corridor IS the leg's finding — proving the off-corridor
        // answer is a real distance test, not a disabled rule.
        let inside = enc::tile(&[numeric_layer(
            "soundg",
            "DEPTH",
            1,
            &[(2.0, point_at(0.25, 0.0))],
        )]);
        let outcome = scan(mvt_info(), Some(inside), &route, &waypoints, Some(6.4), 10.0);
        assert!(
            codes(&outcome).contains(&"depth-below-keel".to_string()),
            "{:?}",
            codes(&outcome)
        );
    }

    #[test]
    fn a_shallow_depth_area_sets_the_controlling_depth_and_breaches_the_safety_contour() {
        let (route, waypoints) = north_leg();
        // A depth area covering the whole corridor with DRVAL1 4.0 m.  Its vertices are at ±1° —
        // far outside the corridor — so the containment proof is the leg's centreline samples.
        let tile = enc::tile(&[numeric_layer(
            "depare",
            "DRVAL1",
            3,
            &[(
                4.0,
                area_at(&[&[(1.0, -1.0), (1.0, 1.0), (-1.0, 1.0), (-1.0, -1.0)]]),
            )],
        )]);
        let outcome = scan(mvt_info(), Some(tile), &route, &waypoints, Some(6.4), 10.0);
        let depth = finding(&outcome, "depth-below-keel");
        assert_eq!(depth.severity, "critical");
        assert_eq!(metric_value(depth, "source"), "depth area");
        assert_eq!(metric_value(depth, "depth_m"), "4.0");
        // A depth area inside the safety contour also raises the operator's safety-contour finding.
        let breach = finding(&outcome, "safety-contour-breach");
        assert_eq!(breach.severity, "warning");
        assert_eq!(breach.key, "v1:1:safety-contour-breach:leg:0@arch0001");
        assert_eq!(metric_value(breach, "contour_m"), "4.0");
        assert_eq!(metric_value(breach, "safety_contour_m"), "10.0");
        assert_eq!(metric_value(breach, "source"), "depth area");
    }

    #[test]
    fn a_contour_line_crossing_the_corridor_is_found_and_compared_with_the_safety_contour() {
        let (route, waypoints) = north_leg();
        // A contour line west→east at lat 0.3 — both vertices far outside the corridor, so only the
        // segment clip can find it.
        let contour = |value: f64| {
            enc::tile(&[numeric_layer(
                "depcnt",
                "VALDCO",
                2,
                &[(value, line_at(&[(0.3, -1.0), (0.3, 1.0)]))],
            )])
        };
        let info = || chart_info("mvt", &[("depcnt", 0)], world_bounds(), false, "");
        let outcome = scan(info(), Some(contour(10.0)), &route, &waypoints, Some(6.4), 10.0);
        let breach = finding(&outcome, "safety-contour-breach");
        assert_eq!(breach.severity, "warning");
        assert_eq!(metric_value(breach, "contour_m"), "10.0");
        assert_eq!(metric_value(breach, "source"), "contour");
        // No sounding or depth-area observation exists → no depth-below-keel finding, and the
        // missing soundings layer and datum are named instead of silently passing.
        assert!(!codes(&outcome).contains(&"depth-below-keel".to_string()));
        assert!(codes(&outcome).contains(&"chart-no-soundings".to_string()));
        assert!(codes(&outcome).contains(&"chart-datum-unrecorded".to_string()));

        // A contour deeper than the safety contour is not a breach.
        let outcome = scan(info(), Some(contour(20.0)), &route, &waypoints, Some(6.4), 10.0);
        assert!(
            !codes(&outcome).contains(&"safety-contour-breach".to_string()),
            "{:?}",
            codes(&outcome)
        );
    }

    #[test]
    fn land_obstructions_wrecks_restricted_areas_and_utilities_raise_their_own_findings() {
        let (route, waypoints) = north_leg();
        // Land: a polygon spanning the corridor whose vertices are outside it (edge clip path).
        let land = bare_layer(
            "lndare",
            3,
            &[area_at(&[&[
                (0.20, -0.05),
                (0.20, 0.05),
                (0.22, 0.05),
                (0.22, -0.05),
            ]])],
        );
        // Obstructions: no VALSOU → critical; VALSOU 6.8 → warning; VALSOU 20 → not raised;
        // VALSOU 5.5 → critical.  The four fixes are placed several z0 pixels apart (one pixel is
        // ≈ 0.09° of latitude) so each is its own position-keyed finding.
        let obstructions = enc::layer(
            "obstrn",
            4096,
            &["VALSOU", "CATOBJ"],
            &[
                enc::double_value(6.8),
                enc::double_value(20.0),
                enc::double_value(5.5),
                enc::string_value("Obstruction"),
            ],
            &[
                enc::feature(1, &[], &point_at(0.02, 0.0)),
                enc::feature(1, &[0, 0, 1, 3], &point_at(0.15, 0.0)),
                enc::feature(1, &[0, 1], &point_at(0.30, 0.0)),
                enc::feature(1, &[0, 2], &point_at(0.45, 0.0)),
            ],
        );
        let wrecks = bare_layer("wrecks", 1, &[point_at(0.33, 0.0)]);
        let restricted = bare_layer(
            "resare",
            3,
            &[area_at(&[&[
                (0.35, -0.05),
                (0.35, 0.05),
                (0.40, 0.05),
                (0.40, -0.05),
            ]])],
        );
        let pipelines = bare_layer("pipsol", 1, &[point_at(0.45, 0.0)]);
        let tile = enc::tile(&[land, obstructions, wrecks, restricted, pipelines]);

        let outcome = scan(mvt_info(), Some(tile), &route, &waypoints, Some(6.4), 10.0);
        let land_finding = finding(&outcome, "corridor-over-land");
        assert_eq!(land_finding.severity, "critical");
        assert_eq!(land_finding.key, "v1:1:corridor-over-land:leg:0@arch0001");

        let obstructions_found: Vec<&RouteCheckFinding> = outcome
            .findings
            .iter()
            .filter(|f| f.code == "obstruction-in-corridor")
            .collect();
        assert_eq!(obstructions_found.len(), 3, "{:?}", codes(&outcome));
        assert_eq!(
            obstructions_found
                .iter()
                .filter(|f| f.severity == "critical")
                .count(),
            2
        );
        assert_eq!(
            obstructions_found
                .iter()
                .filter(|f| f.severity == "warning")
                .count(),
            1
        );
        let warning = obstructions_found
            .iter()
            .find(|f| f.severity == "warning")
            .expect("the 6.8 m obstruction is a warning");
        assert_eq!(metric_value(warning, "val_sou_m"), "6.8");
        assert_eq!(metric_value(warning, "feature_class"), "Obstruction");
        let unknown = obstructions_found
            .iter()
            .find(|f| {
                f.severity == "critical" && !f.measured.iter().any(|m| m.label == "val_sou_m")
            })
            .expect("an obstruction with no VALSOU is critical");
        assert!(unknown.detail.contains("not recorded"), "{}", unknown.detail);
        assert!(unknown.key.contains(":obstrn:"), "{}", unknown.key);
        // A recorded depth at or above the requirement is not raised (20 m above).
        assert_eq!(obstructions_found.len(), 3);

        let wreck = finding(&outcome, "wreck-in-corridor");
        assert_eq!(wreck.severity, "critical");
        assert!(wreck.key.contains(":wrecks:"), "{}", wreck.key);
        let area = finding(&outcome, "restricted-area-in-corridor");
        assert_eq!(area.severity, "warning");
        assert!(area.key.contains(":resare:"), "{}", area.key);
        let utility = finding(&outcome, "utility-in-corridor");
        assert_eq!(utility.severity, "info");
        assert_eq!(metric_value(utility, "layer"), "pipsol");
        // Every feature finding is leg-scoped and position-keyed, so two hazards in one corridor
        // are two findings and the same hazard is never counted twice.
        for feature in &obstructions_found {
            assert_eq!(feature.scope, "leg");
            assert_eq!(feature.subject_index, Some(0));
            assert!(feature.latitude.is_some() && feature.longitude.is_some());
        }
    }

    #[test]
    fn an_mlt_format_failure_and_a_missing_archive_are_refused_honestly() {
        let (route, waypoints) = north_leg();
        // MLT bytes with no tag-1 layer block: the format finding, zero depth findings.
        let mlt = chart_info("mlt", &[("soundings", 0)], world_bounds(), true, "MLLW");
        let tile = vec![1, 2];
        let outcome = scan(mlt, Some(tile), &route, &waypoints, Some(6.4), 10.0);
        assert_eq!(outcome.tiles_read, 1, "the tile was attempted");
        assert_eq!(outcome.legs_screened, 0);
        assert_eq!(codes(&outcome), vec!["chart-format-unsupported".to_string()]);
        let format = finding(&outcome, "chart-format-unsupported");
        assert_eq!(format.severity, "warning");
        assert_eq!(format.key, "v1:1:chart-format-unsupported:archive:arch0001");
        assert_eq!(metric_value(format, "tile_type"), "mlt");
        assert!(
            format.detail.contains("pre-baked MLT archive"),
            "{}",
            format.detail
        );

        // No archive at all: a finding, not an empty pass.
        let input = ChartScanInput {
            route: &route,
            waypoints: &waypoints,
            default_xtd_nm: 0.5,
            min_ukc_m: 0.6,
            safety_contour_m: 10.0,
            draft_m: Some(6.4),
            categories: RouteCheckCategories::default(),
            datum: crate::chart::ArchiveDatum::default(),
        };
        let outcome = scan_chart(None, &input);
        assert_eq!(codes(&outcome), vec!["chart-no-archive".to_string()]);
        assert_eq!(outcome.findings[0].key, "v1:1:chart-no-archive:archive:none");
        assert_eq!(outcome.findings[0].severity, "warning");
        assert_eq!(outcome.archive_id, "");
        assert_eq!(outcome.tiles_read, 0);
        assert!(
            outcome.notes[0].contains("No chart archive is active"),
            "{:?}",
            outcome.notes
        );
    }

    #[test]
    fn mlt_soundings_and_class_roles_feed_the_same_checks() {
        let (route, waypoints) = north_leg();
        let mlt = chart_info(
            "mlt",
            &[("soundings", 0), ("point_symbols", 0)],
            world_bounds(),
            true,
            "MLLW",
        );
        let soundings = mlt_enc::point_layer(
            "soundings",
            &[pixel(0.25, 0.0)],
            "SOUNDG",
            Some(&[2.0]),
            None,
        );
        let obstruction = mlt_enc::point_layer(
            "point_symbols",
            &[pixel(0.20, 0.0)],
            "OBSTRN",
            None,
            Some("{\"VALSOU\":\"2.5\",\"CATOBS\":\"5\"}"),
        );
        let tile = mlt_enc::tile(&[soundings, obstruction]);
        let outcome = scan(mlt, Some(tile), &route, &waypoints, Some(6.4), 10.0);
        assert_eq!(outcome.tiles_read, 1);
        assert_eq!(outcome.legs_screened, 1);
        assert_eq!(outcome.chart_format, "mlt-d1");
        assert!(!codes(&outcome).contains(&"chart-format-unsupported".to_string()));
        let depth = finding(&outcome, "depth-below-keel");
        assert_eq!(metric_value(depth, "depth_m"), "2.0");
        let obstruction = finding(&outcome, "obstruction-in-corridor");
        assert_eq!(obstruction.severity, "critical");
        assert_eq!(metric_value(obstruction, "val_sou_m"), "2.5");
        assert_eq!(
            metric_value(obstruction, "feature_class"),
            "OBSTRN (CATOBS 5)"
        );
        assert!(
            obstruction.key.contains("mlt/point_symbols/OBSTRN"),
            "{}",
            obstruction.key
        );
        assert!(
            metric_value(obstruction, "charted_position").contains('°')
                && obstruction.latitude.is_some()
                && obstruction.longitude.is_some(),
            "a hazard finding carries the exact charted position the operator can zoom to: {:?}",
            obstruction.measured
        );
        assert!(
            outcome
                .notes
                .iter()
                .any(|note| note.contains("pre-baked and generalised")),
            "{:?}",
            outcome.notes
        );
    }

    #[test]
    fn a_missing_draft_soundings_layer_and_datum_are_named_not_assumed() {
        let (route, waypoints) = north_leg();
        // A soundings-less archive with no recorded datum, no vessel draft and no tile stored.
        let info = chart_info("mvt", &[("depare", 0)], world_bounds(), false, "");
        let outcome = scan(info, None, &route, &waypoints, None, 10.0);
        assert_eq!(
            outcome.tiles_read, 1,
            "the corridor tile was requested even though the archive has no entry"
        );
        let mut found = codes(&outcome);
        found.sort();
        assert_eq!(
            found,
            vec![
                "chart-datum-unrecorded".to_string(),
                "chart-no-soundings".to_string(),
                "leg-outside-chart".to_string(),
                "vessel-draft-unset".to_string()
            ]
        );
        let draft = finding(&outcome, "vessel-draft-unset");
        assert_eq!(draft.severity, "warning");
        assert_eq!(draft.key, "v1:1:vessel-draft-unset:route");
        assert_eq!(finding(&outcome, "chart-datum-unrecorded").severity, "info");
        assert_eq!(finding(&outcome, "chart-no-soundings").severity, "info");
        assert!(
            outcome
                .notes
                .iter()
                .any(|note| note.contains("Sounding datum: not recorded by the archive.")),
            "{:?}",
            outcome.notes
        );
        // With no draft the depth rule was not evaluated — never a silent pass.
        assert!(!codes(&outcome).contains(&"depth-below-keel".to_string()));
    }

    #[test]
    fn legs_outside_coverage_and_the_scan_budget_are_reported() {
        let (route, waypoints) = north_leg();
        // A chart covering only the equator strip with no tile at the scan zoom: the 30 nm north
        // leg leaves it, and the archive holds none of the corridor's tiles.
        let strip = ChartBounds {
            min_longitude: -1.0,
            min_latitude: -0.2,
            max_longitude: 1.0,
            max_latitude: 0.2,
        };
        let info = chart_info("mvt", &[("soundg", 0)], strip.clone(), true, "MHWS");
        let outcome = scan(info, None, &route, &waypoints, Some(6.4), 10.0);
        let outside = finding(&outcome, "leg-outside-chart");
        assert_eq!(outside.severity, "warning");
        assert_eq!(outside.key, "v1:1:leg-outside-chart:leg:0@arch0001");
        assert!(
            outside
                .title
                .starts_with("Leg 1 lies outside the chart's coverage"),
            "{}",
            outside.title
        );
        assert_eq!(metric_value(outside, "leg_distance"), "30.020 nm");
        assert_eq!(metric_value(outside, "tiles_required"), "1");
        assert_eq!(metric_value(outside, "tiles_missing"), "1");
        assert_eq!(metric_value(outside, "charted_position"), "0.25000°N 0.00000°E");

        // A chart that holds one of the corridor's four z8 tiles: part of the leg is off the archive.
        let mut partial = chart_info("mvt", &[("soundg", 8)], strip.clone(), true, "MHWS");
        partial.max_zoom = 8;
        let outcome = scan_tiles(
            partial,
            &[(8, 128, 128)],
            enc::tile(&[]),
            &route,
            &waypoints,
            Some(6.4),
            10.0,
        );
        let outside = finding(&outcome, "leg-outside-chart");
        assert!(
            outside.title.starts_with("Part of leg 1"),
            "{}",
            outside.title
        );
        assert_eq!(metric_value(outside, "tiles_required"), "4");
        assert_eq!(metric_value(outside, "tiles_missing"), "3");
        assert!(
            outside.detail.contains("1 of them were read"),
            "the detail names the tiles the archive answered: {}",
            outside.detail
        );

        // A corridor past the declared bounds but inside the tiles the archive really holds is on
        // the chart: the metadata rectangle never invents a finding on its own.
        let mut covered = chart_info("mvt", &[("soundg", 8)], strip, true, "MHWS");
        covered.max_zoom = 8;
        let outcome = scan_tiles(
            covered,
            &[(8, 127, 127), (8, 127, 128), (8, 128, 127), (8, 128, 128)],
            enc::tile(&[]),
            &route,
            &waypoints,
            Some(6.4),
            10.0,
        );
        assert!(
            !codes(&outcome).contains(&"leg-outside-chart".to_string()),
            "a leg the archive's own tiles cover raises no coverage finding: {:?}",
            codes(&outcome)
        );

        // No tile was read at all (an unsupported format): the declared bounds are the fallback.
        let away = ChartBounds {
            min_longitude: 4.0,
            min_latitude: 4.0,
            max_longitude: 5.0,
            max_latitude: 5.0,
        };
        let info = chart_info("shapefile", &[("soundg", 0)], away, true, "MHWS");
        let outcome = scan(info, None, &route, &waypoints, Some(6.4), 10.0);
        assert!(
            finding(&outcome, "leg-outside-chart")
                .title
                .starts_with("Leg 1 lies outside the chart's coverage"),
            "{}",
            finding(&outcome, "leg-outside-chart").title
        );

        // A 300 nm leg exceeds the 250 nm scan budget: scan-truncated names the first unscreened
        // leg and no depth findings are claimed from legs that were never read.
        let route = route_fixture("great_circle");
        let waypoints = vec![waypoint_fixture(0, 0.0, 0.0), waypoint_fixture(1, 5.0, 0.0)];
        let outcome = scan(mvt_info(), None, &route, &waypoints, Some(6.4), 10.0);
        let truncated = finding(&outcome, "scan-truncated");
        assert_eq!(truncated.severity, "warning");
        assert_eq!(truncated.key, "v1:1:scan-truncated:scan:arch0001");
        assert!(
            truncated.detail.contains("leg 1 onward was not screened"),
            "{}",
            truncated.detail
        );
        assert_eq!(outcome.legs_screened, 0);
        assert_eq!(outcome.tiles_read, 0);
        assert!(!codes(&outcome).contains(&"depth-below-keel".to_string()));
        assert!(
            outcome
                .notes
                .iter()
                .any(|note| note.contains("The chart scan was truncated")),
            "{:?}",
            outcome.notes
        );
    }

    #[test]
    fn the_turn_disk_widens_the_corridor_at_an_interior_waypoint() {
        let route = route_fixture("great_circle");
        let middle = |radius: Option<f64>| {
            let mut waypoint = waypoint_fixture(1, 0.5, 0.0);
            waypoint.turn_radius_nm = radius;
            waypoint
        };
        // A sounding 0.8 nm BEYOND the turn's waypoint on the incoming leg's extended centreline —
        // outside that leg's rectangle, inside a 2 nm turn disk at its target.  (At z0 one pixel is
        // ≈ 0.09° of latitude, so the encoded fix lands ≈ 1.6 nm past the waypoint.)
        let beyond = 0.5 + 0.8 / NM_PER_DEGREE_LAT;
        let tile = || {
            enc::tile(&[numeric_layer(
                "soundg",
                "DEPTH",
                1,
                &[(3.0, point_at(beyond, 0.0))],
            )])
        };
        let with_radius = vec![
            waypoint_fixture(0, 0.0, 0.0),
            middle(Some(2.0)),
            waypoint_fixture(2, 0.52, 0.5),
        ];
        let outcome = scan(
            mvt_info(),
            Some(tile()),
            &route,
            &with_radius,
            Some(6.4),
            10.0,
        );
        let shallow = finding(&outcome, "depth-below-keel");
        assert_eq!(shallow.severity, "critical");
        assert_eq!(shallow.key, "v1:1:depth-below-keel:leg:0@arch0001");

        // Without the radius the same sounding is outside every corridor.
        let without_radius = vec![
            waypoint_fixture(0, 0.0, 0.0),
            middle(None),
            waypoint_fixture(2, 0.52, 0.5),
        ];
        let outcome = scan(
            mvt_info(),
            Some(tile()),
            &route,
            &without_radius,
            Some(6.4),
            10.0,
        );
        assert!(
            !codes(&outcome).contains(&"depth-below-keel".to_string()),
            "{:?}",
            codes(&outcome)
        );
    }

    #[test]
    fn the_corridor_plane_wraps_the_antimeridian_and_the_helpers_clip_edges() {
        let plane = LegPlane::new((0.0, 179.9), (0.0, -179.9), 0.5, 0.5).expect("a plane");
        // 0.2° of longitude at the equator ≈ 12 nm, and the 180° meridian is mid-leg.
        assert!(
            (plane.length - 0.2 * NM_PER_DEGREE_LAT).abs() < 1e-6,
            "{}",
            plane.length
        );
        let (along, xte) = plane.along_xte(0.0, 180.0);
        assert!((along - plane.length / 2.0).abs() < 1e-6, "{along}");
        assert!(xte.abs() < 1e-6, "{xte}");
        let corridor = corridor_bounds(&plane, None, CORRIDOR_BBOX_PAD_DEG);
        assert_eq!(
            corridor.lon_ranges.len(),
            2,
            "a corridor crossing ±180° asks for two longitude ranges"
        );
        assert!(
            corridor.lon_ranges[0].1 == 180.0 && corridor.lon_ranges[1].0 == -180.0,
            "{:?}",
            corridor.lon_ranges
        );
        let mut tiles = std::collections::BTreeSet::new();
        corridor_tiles(&corridor, 0, &mut tiles);
        assert_eq!(tiles.len(), 1, "at z0 the wrapped corridor touches the world tile");
        let (lat, lon) = plane.fix(plane.length / 2.0, 0.0);
        assert!(lat.abs() < 1e-9, "{lat}");
        assert!(lon.abs() > 179.9, "the inverse stays on the wrapped side: {lon}");

        // A segment west→east across the middle of a 1 nm corridor intersects it at its centre.
        let hit = clip_segment_to_corridor(0.5, 5.0, 0.5, -5.0, 1.0, -0.5, 0.5).expect("crossing");
        assert!((hit.0 - 0.5).abs() < 1e-9 && hit.1.abs() < 1e-9, "{hit:?}");
        // A segment entirely beside the corridor does not.
        assert!(clip_segment_to_corridor(0.5, 2.0, 0.5, 3.0, 1.0, -0.5, 0.5).is_none());
        // The disk helper answers a segment within the radius and not one beyond it.
        let hit = segment_disk_point(-2.0, 0.6, 2.0, 0.6, 0.0, 0.0, 1.0).expect("inside the disk");
        assert!(hit.0.abs() < 1e-9 && (hit.1 - 0.6).abs() < 1e-9, "{hit:?}");
        assert!(segment_disk_point(-2.0, 1.6, 2.0, 1.6, 0.0, 0.0, 1.0).is_none());
    }

    #[test]
    fn point_in_rings_unwraps_a_polygon_across_the_antimeridian() {
        let ring = vec![
            PlaneVertex { along: 0.0, xte: 0.0, lat: 0.1, lon: 179.0 },
            PlaneVertex { along: 0.0, xte: 0.0, lat: 0.1, lon: -179.0 },
            PlaneVertex { along: 0.0, xte: 0.0, lat: -0.1, lon: -179.0 },
            PlaneVertex { along: 0.0, xte: 0.0, lat: -0.1, lon: 179.0 },
        ];
        assert!(point_in_rings(&[ring.clone()], 0.0, 180.0));
        assert!(point_in_rings(&[ring.clone()], 0.0, -179.95));
        assert!(
            !point_in_rings(&[ring], 0.0, 0.0),
            "a wrapped strip is not the whole world"
        );
    }

    #[test]
    fn the_scan_zoom_is_the_highest_declared_scanned_layer_clamped_to_the_archive() {
        let mut info = mvt_info();
        info.max_zoom = 15;
        info.vector_layer_zoom = vec![
            ChartLayerZoom {
                id: "depare".to_string(),
                min_zoom: 9,
                max_zoom: 15,
            },
            ChartLayerZoom {
                id: "soundg".to_string(),
                min_zoom: 13,
                max_zoom: 15,
            },
            ChartLayerZoom {
                id: "obstrn".to_string(),
                min_zoom: 11,
                max_zoom: 15,
            },
            // A layer the screen does not read must not widen the zoom.
            ChartLayerZoom {
                id: "lights".to_string(),
                min_zoom: 20,
                max_zoom: 22,
            },
        ];
        let all_on = RouteCheckCategories::default();
        assert_eq!(
            scan_zoom(&info, &all_on),
            13,
            "the highest declared SCANNED layer's min_zoom"
        );
        // A disabled category's layers never widen the zoom: with Depths off, the 13–15 `soundg` no
        // longer counts and the highest remaining scanned layer (`obstrn`, 11) decides it.
        assert_eq!(
            scan_zoom(
                &info,
                &RouteCheckCategories {
                    depths: false,
                    ..Default::default()
                }
            ),
            11,
            "a disabled category's layers are ignored by scan_zoom"
        );
        // Clamped to the archive's own range.
        info.max_zoom = 11;
        assert_eq!(scan_zoom(&info, &all_on), 11);
    }

    #[test]
    fn disabled_chart_categories_skip_layers_and_findings() {
        let (route, waypoints) = north_leg();
        // One tile carrying a shallow sounding (depths), land over the corridor (hazards) and a
        // restricted area (restrictions).
        let tile = || {
            enc::tile(&[
                numeric_layer("soundg", "DEPTH", 1, &[(3.0, point_at(0.25, 0.0))]),
                bare_layer(
                    "lndare",
                    3,
                    &[area_at(&[&[
                        (0.20, -0.05),
                        (0.20, 0.05),
                        (0.22, 0.05),
                        (0.22, -0.05),
                    ]])],
                ),
                bare_layer(
                    "resare",
                    3,
                    &[area_at(&[&[
                        (0.35, -0.05),
                        (0.35, 0.05),
                        (0.40, 0.05),
                        (0.40, -0.05),
                    ]])],
                ),
            ])
        };
        let all_on = scan(mvt_info(), Some(tile()), &route, &waypoints, Some(6.4), 10.0);
        assert!(
            codes(&all_on).contains(&"depth-below-keel".to_string())
                && codes(&all_on).contains(&"corridor-over-land".to_string())
                && codes(&all_on).contains(&"restricted-area-in-corridor".to_string()),
            "{:?}",
            codes(&all_on)
        );

        // Depths off: the soundg layer is never read → no depth finding; hazards + restrictions stay.
        let depths_off = scan_categories(
            mvt_info(),
            Some(tile()),
            &route,
            &waypoints,
            Some(6.4),
            10.0,
            RouteCheckCategories {
                depths: false,
                ..Default::default()
            },
        );
        assert!(
            !codes(&depths_off).contains(&"depth-below-keel".to_string()),
            "{:?}",
            codes(&depths_off)
        );
        assert!(codes(&depths_off).contains(&"corridor-over-land".to_string()));
        assert!(codes(&depths_off).contains(&"restricted-area-in-corridor".to_string()));
        assert_eq!(depths_off.tiles_read, 1, "a remaining chart category still reads the tile");

        // Hazards and restrictions off: only the depth finding remains.
        let chart_partial = scan_categories(
            mvt_info(),
            Some(tile()),
            &route,
            &waypoints,
            Some(6.4),
            10.0,
            RouteCheckCategories {
                hazards: false,
                restrictions: false,
                ..Default::default()
            },
        );
        assert!(
            codes(&chart_partial).contains(&"depth-below-keel".to_string()),
            "{:?}",
            codes(&chart_partial)
        );
        assert!(!codes(&chart_partial).contains(&"corridor-over-land".to_string()));
        assert!(!codes(&chart_partial).contains(&"restricted-area-in-corridor".to_string()));

        // Every chart category off: no tile is read, no leg is screened and nothing is raised.
        let chart_off = scan_categories(
            mvt_info(),
            Some(tile()),
            &route,
            &waypoints,
            Some(6.4),
            10.0,
            RouteCheckCategories {
                depths: false,
                hazards: false,
                restrictions: false,
                ..Default::default()
            },
        );
        assert_eq!(chart_off.tiles_read, 0, "no tile is read with every chart category off");
        assert_eq!(chart_off.legs_screened, 0);
        assert_eq!(chart_off.findings, Vec::new(), "{:?}", codes(&chart_off));
    }
}




















