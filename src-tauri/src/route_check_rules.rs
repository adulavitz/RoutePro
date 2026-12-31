// src-tauri/src/route_check_rules.rs
// Phase 4a of the Route Check: the **geometry & voyage-parameter** rule engine — pure maths over a
// stored route, its ordered waypoints and the operator's corridor fallback.  No SQL, no chart tile,
// no filesystem: the caller (`route_check.rs`) reads the rows and persists the findings.
//
// Four rules make the findings safe to persist and acknowledge:
//
//   * **Deterministic keys.**  `v1:<RULE_SET_VERSION>:<code>:<subject>` — `route`, `wp:<i>` (0-based
//     seq order) or `leg:<k>` (0-based, the leg FROM waypoint `k`, matching `RouteLeg.index` in
//     `src/route.ts`).  The same route + criteria produce the same key set on every scan, so an
//     acknowledgement survives a rescan; a rule whose meaning changes bumps `RULE_SET_VERSION` and
//     the old acks stop matching instead of masking a new finding.
//   * **Leg fields belong to the leg INTO the target waypoint** — `leg_speed_kn`, `xtd_port_nm`,
//     `xtd_stbd_nm` and the turn radius are read from `waypoints[k + 1]`, exactly as `routeLegs`
//     reads the speed override and `reverseRouteWaypoints` moves them with the leg.
//   * **One leg geometry.**  Distances and courses come from `route.rs` (`great_circle_nm`,
//     `rhumb_line_nm`, `leg_course_deg`) — the same functions the route list's total uses — so the
//     check and the waypoint cards cannot disagree; `check:voyage` pins the two sides to one
//     golden vector.
//   * **No fabricated zero, no NaN.**  A value the record does not carry is omitted or named
//     "not stated" in the detail sentence; a non-finite angle never reaches a `tan`/`atan2`.
//
// `composite_gc` keeps `routeLegs`' documented shortcut (the spherical leg maths) — one geometry
// model, inherited on purpose.

use serde::{Deserialize, Serialize};

use crate::route::{
    great_circle_nm, leg_course_deg, rhumb_line_nm, valid_coordinate, Route, RouteWaypoint,
    MAX_SPEED_KN,
};

/// The rule-set version — part of every finding key, so changing a rule's meaning invalidates old
/// acknowledgements instead of keeping them silently.
pub(crate) const RULE_SET_VERSION: i64 = 1;

/// A leg shorter than this is "zero length" (0.001 nm ≈ 1.9 m — below any charted fix resolution).
pub(crate) const ZERO_LEG_NM: f64 = 0.001;

/// A course change at a waypoint at or beyond this angle is flagged `turn-sharp` (degrees).
pub(crate) const SHARP_TURN_DEG: f64 = 120.0;

/// A leg longer than this is flagged `leg-extreme-long` (nautical miles).
pub(crate) const LONG_LEG_NM: f64 = 200.0;

/// The accepted bands for the check's criteria — the same numbers V017's CHECKs enforce and the
/// commands validate against before a write.
pub(crate) const MAX_MIN_UKC_M: f64 = 50.0;
pub(crate) const MAX_DEFAULT_XTD_NM: f64 = 100.0;
pub(crate) const MAX_SAFETY_CONTOUR_M: f64 = 500.0;

/// The six check categories — three geometry (Phase 4a) and three chart (Phase 4b).  Persisted on
/// the settings singleton (V019) and carried into every scan: a disabled category's rules are
/// skipped in Rust, its layers are never read, the scan notes say "Not checked: …" and the enabled
/// mask is part of the chart fingerprint (toggling a category makes a stored chart screen stale).
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub struct RouteCheckCategories {
    pub geometry: bool,
    pub speeds: bool,
    pub xtd: bool,
    pub depths: bool,
    pub hazards: bool,
    pub restrictions: bool,
}

impl Default for RouteCheckCategories {
    fn default() -> Self {
        Self {
            geometry: true,
            speeds: true,
            xtd: true,
            depths: true,
            hazards: true,
            restrictions: true,
        }
    }
}

/// The printed names of the six categories — the order the settings columns, the fingerprint mask
/// and the "Not checked: …" note all use.  Mirrored by `ROUTE_CHECK_CATEGORY_OPTIONS` in
/// `src/routeCheck.ts` (`check:voyage` pins the labels on both sides).
pub(crate) const CATEGORY_LABELS: [(&str, &str); 6] = [
    ("geometry", "Geometry & Turns"),
    ("speeds", "Speeds"),
    ("xtd", "XTD & Corridor"),
    ("depths", "Depths & Contours"),
    ("hazards", "Hazards (Land / Obstructions / Wrecks)"),
    ("restrictions", "Restricted Areas / Utilities"),
];

impl RouteCheckCategories {
    /// `1`/`0` per category in the fixed column order `geometry, speeds, xtd, depths, hazards,
    /// restrictions` — what the chart fingerprint records.
    pub(crate) fn mask(&self) -> String {
        format!(
            "{}{}{}{}{}{}",
            flag(self.geometry),
            flag(self.speeds),
            flag(self.xtd),
            flag(self.depths),
            flag(self.hazards),
            flag(self.restrictions)
        )
    }

    /// Whether any chart (Phase 4b) category is enabled — the tile read and the coverage finding
    /// only run when one is.
    pub(crate) fn any_chart(&self) -> bool {
        self.depths || self.hazards || self.restrictions
    }

    /// The printed names of the categories switched OFF, in the fixed order.
    pub(crate) fn disabled_labels(&self) -> Vec<&'static str> {
        let mut labels = Vec::new();
        for (key, label) in CATEGORY_LABELS {
            let enabled = match key {
                "geometry" => self.geometry,
                "speeds" => self.speeds,
                "xtd" => self.xtd,
                "depths" => self.depths,
                "hazards" => self.hazards,
                _ => self.restrictions,
            };
            if !enabled {
                labels.push(label);
            }
        }
        labels
    }
}

fn flag(value: bool) -> char {
    if value {
        '1'
    } else {
        '0'
    }
}

/// One measured value beside a finding, already formatted for display (chart units: nm, kn, °).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct RouteCheckMetric {
    pub label: String,
    pub value: String,
}

/// One finding — the mirror in `src/types.ts` is field-for-field (Rule 11).
///
/// `acknowledged` / `ack_note` / `ack_epoch_secs` are joined from `route_check_acks` when the scan
/// is read; the stored snapshot carries the defaults, never an ack.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct RouteCheckFinding {
    /// `v1:<RULE_SET_VERSION>:<code>:<subject>` — stable across rescans while the finding exists.
    pub key: String,
    /// The rule that produced it (e.g. `turn-sharp`).
    pub code: String,
    /// `critical` | `warning` | `info`.
    pub severity: String,
    /// `route` | `waypoint` | `leg`.
    pub scope: String,
    /// 0-based seq index of the waypoint / leg subject (the leg's FROM waypoint), `None` for route.
    pub subject_index: Option<i64>,
    /// The focus point for click-to-focus — the waypoint fix or the leg midpoint; `None` when the
    /// finding has no usable position (never a fabricated coordinate).
    pub latitude: Option<f64>,
    pub longitude: Option<f64>,
    pub title: String,
    pub detail: String,
    pub measured: Vec<RouteCheckMetric>,
    #[serde(default)]
    pub acknowledged: bool,
    #[serde(default)]
    pub ack_note: String,
    #[serde(default)]
    pub ack_epoch_secs: i64,
}

/// What one scan evaluates: the stored route, its ordered waypoints, the corridor fallback and the
/// enabled check categories.
pub(crate) struct RouteCheckInput<'a> {
    pub route: &'a Route,
    pub waypoints: &'a [RouteWaypoint],
    /// `route_check_settings.default_xtd_nm` — what a leg with no per-leg XTD side uses.
    pub default_xtd_nm: f64,
    /// The operator's category toggles — a rule whose category is off is skipped.
    pub categories: RouteCheckCategories,
}

/// The deterministic finding key: `v1:<rule_set_version>:<code>:<subject>`.
pub(crate) fn finding_key(code: &str, subject: &str) -> String {
    format!("v1:{RULE_SET_VERSION}:{code}:{subject}")
}

/// Which category owns a rule code.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum CheckCategory {
    Geometry,
    Speeds,
    Xtd,
    Depths,
    Hazards,
    Restrictions,
}

/// The category a rule code belongs to — `None` for the chart screen's always-on scope codes
/// (`chart-no-archive`, `chart-format-unsupported`, `chart-no-soundings`, `chart-datum-unrecorded`,
/// `vessel-draft-unset`, `leg-outside-chart`, `scan-truncated`), which describe the scan itself and
/// are never switched off.
pub(crate) fn code_category(code: &str) -> Option<CheckCategory> {
    match code {
        "route-too-short" | "template-route" | "invalid-fix" | "duplicate-waypoint"
        | "hold-without-stop" | "leg-zero-length" | "leg-uncomputable" | "leg-extreme-long"
        | "turn-sharp" | "turn-radius-unset" | "turn-tight" => Some(CheckCategory::Geometry),
        "speed-unset" | "speed-invalid" => Some(CheckCategory::Speeds),
        "xtd-unset" | "xtd-defaulted-side" | "corridor-zero" | "corridor-wider-than-leg" => {
            Some(CheckCategory::Xtd)
        }
        "depth-below-keel" | "safety-contour-breach" => Some(CheckCategory::Depths),
        "corridor-over-land" | "obstruction-in-corridor" | "wreck-in-corridor" => {
            Some(CheckCategory::Hazards)
        }
        "restricted-area-in-corridor" | "utility-in-corridor" => Some(CheckCategory::Restrictions),
        _ => None,
    }
}

/// Whether a rule code's category is enabled — always true for the always-on scope codes.
pub(crate) fn code_enabled(categories: &RouteCheckCategories, code: &str) -> bool {
    match code_category(code) {
        None => true,
        Some(CheckCategory::Geometry) => categories.geometry,
        Some(CheckCategory::Speeds) => categories.speeds,
        Some(CheckCategory::Xtd) => categories.xtd,
        Some(CheckCategory::Depths) => categories.depths,
        Some(CheckCategory::Hazards) => categories.hazards,
        Some(CheckCategory::Restrictions) => categories.restrictions,
    }
}

/// Which leg geometry a stored calc method selects: `mercator` is the rhumb line; `great_circle`
/// and `composite_gc` (the documented `routeLegs` shortcut) are the spherical one.
pub(crate) fn geometry_method(method: &str) -> &'static str {
    if method == "mercator" {
        "mercator"
    } else {
        "great_circle"
    }
}

/// Whether a stored speed can divide a leg — finite and inside `(0, MAX_SPEED_KN]` (the mirror of
/// `usableSpeed` in `src/route.ts`; anything else is treated as not stated).
fn usable_speed(value: f64) -> bool {
    value.is_finite() && value > 0.0 && value <= MAX_SPEED_KN
}

/// The signed course change at a waypoint: the outgoing course minus the incoming one, wrapped to
/// `(−180, 180]`, so a turn across north (350° → 010°) is `+20°`, never `−340°`.
pub(crate) fn turn_delta_deg(in_course: f64, out_course: f64) -> f64 {
    (((out_course - in_course) + 540.0) % 360.0) - 180.0
}

/// The midpoint of a leg's two fixes, with the longitude delta wrapped so a leg across the
/// antimeridian still yields a fix inside `[-180, 180]`.
fn leg_midpoint(from: (f64, f64), to: (f64, f64)) -> (f64, f64) {
    let mut delta_lon = to.1 - from.1;
    if delta_lon > 180.0 {
        delta_lon -= 360.0;
    }
    if delta_lon < -180.0 {
        delta_lon += 360.0;
    }
    let mut lon = from.1 + delta_lon / 2.0;
    if lon > 180.0 {
        lon -= 360.0;
    }
    if lon < -180.0 {
        lon += 360.0;
    }
    ((from.0 + to.0) / 2.0, lon)
}

fn metric(label: &str, value: String) -> RouteCheckMetric {
    RouteCheckMetric {
        label: label.to_string(),
        value,
    }
}

/// Three decimals + unit — the route card's distance precision.
fn nm3(value: f64) -> String {
    format!("{value:.3} nm")
}

/// Two decimals + unit — the clearance precision (`formatRouteClearance`).
fn nm2(value: f64) -> String {
    format!("{value:.2} nm")
}

fn severity_rank(severity: &str) -> u8 {
    match severity {
        "critical" => 0,
        "warning" => 1,
        _ => 2,
    }
}

fn scope_rank(scope: &str) -> u8 {
    match scope {
        "route" => 0,
        "waypoint" => 1,
        _ => 2,
    }
}

/// One finding under construction — the key, the subject tag and the position are derived from
/// the rule code and its subject, so no rule can spell a key differently from the others.
struct Draft<'a> {
    code: &'a str,
    severity: &'a str,
    scope: &'a str,
    subject_index: Option<usize>,
    subject: String,
    position: Option<(f64, f64)>,
    title: String,
    detail: String,
    measured: Vec<RouteCheckMetric>,
}

impl Draft<'_> {
    fn into_finding(self) -> RouteCheckFinding {
        RouteCheckFinding {
            key: finding_key(self.code, &self.subject),
            code: self.code.to_string(),
            severity: self.severity.to_string(),
            scope: self.scope.to_string(),
            subject_index: self.subject_index.map(|index| index as i64),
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

fn route_draft(
    code: &'static str,
    severity: &'static str,
    title: String,
    detail: String,
) -> Draft<'static> {
    Draft {
        code,
        severity,
        scope: "route",
        subject_index: None,
        subject: "route".to_string(),
        position: None,
        title,
        detail,
        measured: Vec::new(),
    }
}

fn waypoint_draft(
    code: &'static str,
    severity: &'static str,
    index: usize,
    position: Option<(f64, f64)>,
    title: String,
    detail: String,
) -> Draft<'static> {
    Draft {
        code,
        severity,
        scope: "waypoint",
        subject_index: Some(index),
        subject: format!("wp:{index}"),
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
    position: Option<(f64, f64)>,
    title: String,
    detail: String,
) -> Draft<'static> {
    Draft {
        code,
        severity,
        scope: "leg",
        subject_index: Some(leg),
        subject: format!("leg:{leg}"),
        position,
        title,
        detail,
        measured: Vec::new(),
    }
}

/// One leg's geometry, computed once and shared by the corridor and turn rules.
struct LegFacts {
    distance: Option<f64>,
    course: Option<f64>,
}

/// Evaluates the Phase 4a rules and answers the findings in a deterministic order:
/// severity (critical → info), then scope (route → waypoint → leg), then subject index, then key.
pub(crate) fn evaluate_geometry(input: &RouteCheckInput<'_>) -> Vec<RouteCheckFinding> {
    let route = input.route;
    let mut ordered: Vec<&RouteWaypoint> = input.waypoints.iter().collect();
    // `seq_order` is the stored order; sorting defensively matches `routeLegs` (a draft array in
    // any order yields the same legs).
    ordered.sort_by_key(|waypoint| waypoint.seq_order);
    let count = ordered.len();
    let valid: Vec<bool> = ordered
        .iter()
        .map(|waypoint| valid_coordinate(waypoint.lat, waypoint.lon))
        .collect();
    let method = geometry_method(&route.default_calc_method);
    let default_xtd = input.default_xtd_nm;
    let mut drafts: Vec<Draft<'static>> = Vec::new();

    /* ---------------------------------------------------------------- route scope -- */

    if count < 2 {
        let mut draft = route_draft(
            "route-too-short",
            "critical",
            "Route has fewer than two waypoints".to_string(),
            "A route needs at least two waypoints before its legs, turns or corridors can be checked."
                .to_string(),
        );
        draft.measured.push(metric("waypoints", count.to_string()));
        drafts.push(draft);
    }

    if route.is_template {
        drafts.push(route_draft(
            "template-route",
            "info",
            "This route is a template".to_string(),
            "A template is a reusable starting point, not a passage being planned — check the working route instead."
                .to_string(),
        ));
    }

    if let Some(planned) = route.planned_speed_kn {
        if !usable_speed(planned) {
            let mut draft = route_draft(
                "speed-invalid",
                "warning",
                "Route planned speed is unusable".to_string(),
                format!(
                    "The planned speed is {planned} kn — outside the 0–{MAX_SPEED_KN} kn band, so it is treated as not stated."
                ),
            );
            draft
                .measured
                .push(metric("planned_speed_kn", format!("{planned} kn")));
            drafts.push(draft);
        }
    }

    /* ----------------------------------------------------------- waypoint scope -- */

    for (index, waypoint) in ordered.iter().enumerate() {
        if !valid[index] {
            let mut draft = waypoint_draft(
                "invalid-fix",
                "critical",
                index,
                None,
                format!("Waypoint {} has no usable position", index + 1),
                format!(
                    "The fix is off the sphere (latitude {}, longitude {}) — the legs through it cannot be checked.",
                    waypoint.lat, waypoint.lon
                ),
            );
            draft.measured.push(metric("latitude", waypoint.lat.to_string()));
            draft.measured.push(metric("longitude", waypoint.lon.to_string()));
            drafts.push(draft);
        }
        if let Some(hold) = waypoint.hold_hours {
            if hold > 0.0 && waypoint.stop_kind.trim().is_empty() {
                let position = if valid[index] {
                    Some((waypoint.lat, waypoint.lon))
                } else {
                    None
                };
                let mut draft = waypoint_draft(
                    "hold-without-stop",
                    "info",
                    index,
                    position,
                    format!("Waypoint {} has a hold but no stop", index + 1),
                    format!(
                        "A hold of {hold} h is recorded while the stop kind is empty — the passage time includes it."
                    ),
                );
                draft.measured.push(metric("hold_hours", format!("{hold} h")));
                drafts.push(draft);
            }
        }
    }

    // Revisited fixes: a non-adjacent pair of waypoints at the same position.  One finding per
    // duplicated waypoint, naming the first earlier waypoint it repeats.
    for index in 0..count {
        if !valid[index] {
            continue;
        }
        for earlier in 0..index.saturating_sub(1) {
            if !valid[earlier] {
                continue;
            }
            let distance = great_circle_nm(
                (ordered[earlier].lat, ordered[earlier].lon),
                (ordered[index].lat, ordered[index].lon),
            );
            if let Some(distance) = distance.filter(|value| *value <= ZERO_LEG_NM) {
                let mut draft = waypoint_draft(
                    "duplicate-waypoint",
                    "warning",
                    index,
                    Some((ordered[index].lat, ordered[index].lon)),
                    format!("Waypoint {} duplicates waypoint {}", index + 1, earlier + 1),
                    format!(
                        "Both fixes sit at the same position ({} apart) — the route revisits the same spot.",
                        nm3(distance)
                    ),
                );
                draft.measured.push(metric("distance", nm3(distance)));
                draft.measured.push(metric("duplicates_waypoint", (earlier + 1).to_string()));
                drafts.push(draft);
                break;
            }
        }
    }

    /* ---------------------------------------------------------------- leg scope -- */

    let legs: Vec<LegFacts> = (0..count.saturating_sub(1))
        .map(|leg| {
            if !valid[leg] || !valid[leg + 1] {
                return LegFacts {
                    distance: None,
                    course: None,
                };
            }
            let from = (ordered[leg].lat, ordered[leg].lon);
            let to = (ordered[leg + 1].lat, ordered[leg + 1].lon);
            let distance = if method == "mercator" {
                rhumb_line_nm(from, to)
            } else {
                great_circle_nm(from, to)
            };
            LegFacts {
                distance,
                course: leg_course_deg(method, from, to),
            }
        })
        .collect();

    let usable_default = route.planned_speed_kn.filter(|value| usable_speed(*value));

    for leg in 0..legs.len() {
        let from = ordered[leg];
        let to = ordered[leg + 1];
        let geometry_valid = valid[leg] && valid[leg + 1];
        let position = if geometry_valid {
            Some(leg_midpoint((from.lat, from.lon), (to.lat, to.lon)))
        } else {
            None
        };
        let facts = &legs[leg];

        // Zero-length / uncomputable legs.  A coincident pair has distance 0 and no course; it is
        // a zero-length leg, not an uncomputable one.
        if geometry_valid {
            if let Some(distance) = facts.distance.filter(|value| *value < ZERO_LEG_NM) {
                let mut draft = leg_draft(
                    "leg-zero-length",
                    "critical",
                    leg,
                    position,
                    format!("Leg {} has zero length", leg + 1),
                    format!(
                        "Waypoints {} and {} are coincident ({} apart) — the leg has no course and no corridor.",
                        leg + 1,
                        leg + 2,
                        nm3(distance)
                    ),
                );
                draft.measured.push(metric("distance", nm3(distance)));
                drafts.push(draft);
            } else if facts.distance.is_none() || facts.course.is_none() {
                drafts.push(leg_draft(
                    "leg-uncomputable",
                    "critical",
                    leg,
                    position,
                    format!("Leg {} cannot be computed", leg + 1),
                    format!(
                        "Waypoints {} and {} both carry a position, yet no distance or course could be derived — the leg maths refused it.",
                        leg + 1,
                        leg + 2
                    ),
                ));
            }
        }

        // Speed: the leg override (read from the TARGET waypoint) then the route default.
        let override_value = to.leg_speed_kn;
        if let Some(value) = override_value {
            if !usable_speed(value) {
                let mut draft = leg_draft(
                    "speed-invalid",
                    "warning",
                    leg,
                    position,
                    format!("Leg {} speed is unusable", leg + 1),
                    format!(
                        "The leg speed is {value} kn — outside the 0–{MAX_SPEED_KN} kn band, so it is treated as not stated."
                    ),
                );
                draft.measured.push(metric("leg_speed_kn", format!("{value} kn")));
                drafts.push(draft);
            }
        }
        let override_ok = override_value.filter(|value| usable_speed(*value));
        if override_ok.is_none() && usable_default.is_none() {
            drafts.push(leg_draft(
                "speed-unset",
                "warning",
                leg,
                position,
                format!("Leg {} has no speed", leg + 1),
                "Neither the leg speed override nor the route planned speed is usable — elapsed time and ETA are unknown."
                    .to_string(),
            ));
        }

        // Corridor: the XTD port / stbd read from the TARGET waypoint (the leg's own fields).
        let port = to.xtd_port_nm;
        let stbd = to.xtd_stbd_nm;
        match (port, stbd) {
            (None, None) => {
                let mut draft = leg_draft(
                    "xtd-unset",
                    "warning",
                    leg,
                    position,
                    format!("Leg {} XTD is not set", leg + 1),
                    format!(
                        "Port and starboard XTD are both empty — the corridor defaults to {} each side.",
                        nm2(default_xtd)
                    ),
                );
                draft.measured.push(metric("default_xtd_nm", nm2(default_xtd)));
                drafts.push(draft);
            }
            (None, Some(starboard)) => {
                let mut draft = leg_draft(
                    "xtd-defaulted-side",
                    "info",
                    leg,
                    position,
                    format!("Leg {} port XTD is not set", leg + 1),
                    format!(
                        "Starboard XTD is {}; port XTD is empty and defaults to {}.",
                        nm2(starboard),
                        nm2(default_xtd)
                    ),
                );
                draft.measured.push(metric("xtd_stbd_nm", nm2(starboard)));
                draft.measured.push(metric("default_xtd_nm", nm2(default_xtd)));
                drafts.push(draft);
            }
            (Some(port_value), None) => {
                let mut draft = leg_draft(
                    "xtd-defaulted-side",
                    "info",
                    leg,
                    position,
                    format!("Leg {} starboard XTD is not set", leg + 1),
                    format!(
                        "Port XTD is {}; starboard XTD is empty and defaults to {}.",
                        nm2(port_value),
                        nm2(default_xtd)
                    ),
                );
                draft.measured.push(metric("xtd_port_nm", nm2(port_value)));
                draft.measured.push(metric("default_xtd_nm", nm2(default_xtd)));
                drafts.push(draft);
            }
            (Some(port_value), Some(starboard)) => {
                if port_value == 0.0 && starboard == 0.0 {
                    let mut draft = leg_draft(
                        "corridor-zero",
                        "warning",
                        leg,
                        position,
                        format!("Leg {} has a zero corridor", leg + 1),
                        "Port and starboard XTD are both 0 nm — the corridor has no width.".to_string(),
                    );
                    draft.measured.push(metric("xtd_port_nm", nm2(port_value)));
                    draft.measured.push(metric("xtd_stbd_nm", nm2(starboard)));
                    drafts.push(draft);
                }
            }
        }

        let effective_port = port.unwrap_or(default_xtd);
        let effective_stbd = stbd.unwrap_or(default_xtd);

        if let Some(distance) = facts.distance.filter(|value| *value > ZERO_LEG_NM) {
            let wider = effective_port.max(effective_stbd);
            if wider.is_finite() && wider >= distance {
                let mut draft = leg_draft(
                    "corridor-wider-than-leg",
                    "info",
                    leg,
                    position,
                    format!("Leg {} corridor is wider than the leg", leg + 1),
                    format!(
                        "The wider XTD ({}) is at least the leg distance ({}).",
                        nm2(wider),
                        nm3(distance)
                    ),
                );
                draft.measured.push(metric("xtd_port_nm", nm2(effective_port)));
                draft.measured.push(metric("xtd_stbd_nm", nm2(effective_stbd)));
                draft.measured.push(metric("leg_distance", nm3(distance)));
                drafts.push(draft);
            }

            if distance > LONG_LEG_NM {
                let mut draft = leg_draft(
                    "leg-extreme-long",
                    "info",
                    leg,
                    position,
                    format!("Leg {} is unusually long", leg + 1),
                    format!(
                        "{} — charted detail is sparse along a leg this long, and the chart scan may not cover it.",
                        nm3(distance)
                    ),
                );
                draft.measured.push(metric("leg_distance", nm3(distance)));
                drafts.push(draft);
            }
        }
    }







    /* ------------------------------------------------------------- turn scope -- */

    for index in 1..count.saturating_sub(1) {
        let (Some(in_course), Some(out_course)) = (legs[index - 1].course, legs[index].course)
        else {
            continue;
        };
        let waypoint = ordered[index];
        let position = Some((waypoint.lat, waypoint.lon));
        let delta = turn_delta_deg(in_course, out_course);
        let abs_delta = delta.abs();

        if abs_delta >= SHARP_TURN_DEG {
            let mut draft = waypoint_draft(
                "turn-sharp",
                "warning",
                index,
                position,
                format!("Sharp course change at waypoint {}", index + 1),
                format!(
                    "The course changes by {abs_delta:.1}° ({in_course:.1}° → {out_course:.1}°)."
                ),
            );
            draft
                .measured
                .push(metric("course_change_deg", format!("{abs_delta:.1}°")));
            draft.measured.push(metric("course_in", format!("{in_course:.1}°")));
            draft.measured.push(metric("course_out", format!("{out_course:.1}°")));
            drafts.push(draft);

            if waypoint.turn_radius_nm.is_none() {
                let mut draft = waypoint_draft(
                    "turn-radius-unset",
                    "info",
                    index,
                    position,
                    format!("Turn radius is not set at waypoint {}", index + 1),
                    format!(
                        "A {abs_delta:.1}° turn has no turn radius recorded — the swing cannot be estimated."
                    ),
                );
                draft
                    .measured
                    .push(metric("course_change_deg", format!("{abs_delta:.1}°")));
                drafts.push(draft);
            }
        }

        if let Some(radius) = waypoint.turn_radius_nm {
            if radius.is_finite() && radius > 0.0 && abs_delta > 0.0 {
                // Tangent length of a circular fillet: T = R · tan(Δ / 2).
                let tangent = radius * (abs_delta.to_radians() / 2.0).tan();
                if tangent.is_finite() {
                    if let (Some(leg_in), Some(leg_out)) =
                        (legs[index - 1].distance, legs[index].distance)
                    {
                        if tangent > leg_in || tangent > leg_out {
                            let mut draft = waypoint_draft(
                                "turn-tight",
                                "warning",
                                index,
                                position,
                                format!("Turn radius does not fit at waypoint {}", index + 1),
                                format!(
                                    "A {abs_delta:.1}° turn with radius {} needs {} of straight leg; the adjacent legs are {} and {}.",
                                    nm2(radius),
                                    nm2(tangent),
                                    nm3(leg_in),
                                    nm3(leg_out)
                                ),
                            );
                            draft
                                .measured
                                .push(metric("course_change_deg", format!("{abs_delta:.1}°")));
                            draft.measured.push(metric("turn_radius", nm2(radius)));
                            draft.measured.push(metric("tangent", nm2(tangent)));
                            draft.measured.push(metric("leg_in", nm3(leg_in)));
                            draft.measured.push(metric("leg_out", nm3(leg_out)));
                            drafts.push(draft);
                        }
                    }
                }
            }
        }
    }

    // A rule whose category is switched off is skipped here — and the scan notes say
    // "Not checked: …" so a scan never implies an unchecked category was cleared.
    drafts.retain(|draft| code_enabled(&input.categories, draft.code));
    let mut findings: Vec<RouteCheckFinding> = drafts.into_iter().map(Draft::into_finding).collect();
    sort_findings(&mut findings);
    findings
}

/// The ONE deterministic finding order the whole check uses — severity (critical → info), then
/// scope (route → waypoint → leg), then subject index, then the finding key.  Phase 4b's chart
/// findings are merged into the same list, so both phases must sort by the same comparator.
pub(crate) fn sort_findings(findings: &mut [RouteCheckFinding]) {
    findings.sort_by(|a, b| {
        (
            severity_rank(&a.severity),
            scope_rank(&a.scope),
            a.subject_index.unwrap_or(-1),
            a.key.as_str(),
        )
            .cmp(&(
                severity_rank(&b.severity),
                scope_rank(&b.scope),
                b.subject_index.unwrap_or(-1),
                b.key.as_str(),
            ))
    });
}


#[cfg(test)]
mod tests {
    use super::*;

    fn route(method: &str, speed: Option<f64>) -> Route {
        Route {
            id: 1,
            name: "Passage".to_string(),
            default_calc_method: method.to_string(),
            default_wp_symbol: "wp_circle".to_string(),
            planned_speed_kn: speed,
            departure_tz: String::new(),
            is_template: false,
            notes: String::new(),
            created_epoch_secs: 0,
            updated_epoch_secs: 0,
        }
    }

    fn waypoint(seq: i64, lat: f64, lon: f64) -> RouteWaypoint {
        RouteWaypoint {
            id: seq + 1,
            route_id: 1,
            seq_order: seq,
            name: format!("WP{}", seq + 1),
            lat,
            lon,
            leg_speed_kn: None,
            turn_radius_nm: None,
            xtd_port_nm: None,
            xtd_stbd_nm: None,
            chart_ref: String::new(),
            notes: String::new(),
            radius_circle: false,
            stop_kind: String::new(),
            hold_hours: None,
            symbol: String::new(),
        }
    }

    fn evaluate(route: &Route, waypoints: &[RouteWaypoint]) -> Vec<RouteCheckFinding> {
        evaluate_with(route, waypoints, RouteCheckCategories::default())
    }

    fn evaluate_with(
        route: &Route,
        waypoints: &[RouteWaypoint],
        categories: RouteCheckCategories,
    ) -> Vec<RouteCheckFinding> {
        evaluate_geometry(&RouteCheckInput {
            route,
            waypoints,
            default_xtd_nm: 0.5,
            categories,
        })
    }

    fn codes(findings: &[RouteCheckFinding]) -> Vec<String> {
        findings.iter().map(|finding| finding.key.clone()).collect()
    }

    fn has(findings: &[RouteCheckFinding], code: &str) -> bool {
        findings.iter().any(|finding| finding.code == code)
    }

    fn finding<'a>(findings: &'a [RouteCheckFinding], code: &str) -> &'a RouteCheckFinding {
        findings
            .iter()
            .find(|finding| finding.code == code)
            .unwrap_or_else(|| panic!("expected a {code} finding; got {:?}", codes(findings)))
    }

    /// A fully-stated corridor for one leg: speed override, both XTD sides.
    fn complete(waypoint: &mut RouteWaypoint) {
        waypoint.leg_speed_kn = Some(12.0);
        waypoint.xtd_port_nm = Some(0.5);
        waypoint.xtd_stbd_nm = Some(0.5);
    }

    /// A clean three-waypoint route: two ~60 nm legs due north, every field stated.
    fn clean_route() -> (Route, Vec<RouteWaypoint>) {
        let mut middle = waypoint(1, 1.0, 0.0);
        complete(&mut middle);
        let mut end = waypoint(2, 2.0, 0.0);
        complete(&mut end);
        (
            route("great_circle", Some(12.0)),
            vec![waypoint(0, 0.0, 0.0), middle, end],
        )
    }

    #[test]
    fn a_clean_route_raises_no_finding() {
        let (route, waypoints) = clean_route();
        assert_eq!(evaluate(&route, &waypoints), Vec::new());
    }

    #[test]
    fn a_route_under_two_waypoints_is_critical_and_says_why() {
        let route = route("great_circle", Some(12.0));
        for waypoints in [vec![], vec![waypoint(0, 0.0, 0.0)]] {
            let findings = evaluate(&route, &waypoints);
            let short = finding(&findings, "route-too-short");
            assert_eq!(short.severity, "critical");
            assert_eq!(short.key, "v1:1:route-too-short:route");
            assert_eq!(short.scope, "route");
            assert_eq!(short.subject_index, None);
            assert!(
                short.detail.contains("at least two waypoints"),
                "{}",
                short.detail
            );
        }
    }

    #[test]
    fn a_coincident_pair_is_a_zero_length_leg_not_an_uncomputable_one() {
        let (route, _) = clean_route();
        let mut second = waypoint(1, 0.0, 0.0);
        complete(&mut second);
        let findings = evaluate(&route, &[waypoint(0, 0.0, 0.0), second]);
        let zero = finding(&findings, "leg-zero-length");
        assert_eq!(zero.severity, "critical");
        assert_eq!(zero.key, "v1:1:leg-zero-length:leg:0");
        assert_eq!(zero.scope, "leg");
        assert_eq!(zero.subject_index, Some(0));
        assert!(!has(&findings, "leg-uncomputable"));
        // The midpoint focus of a coincident leg is the fix itself.
        assert_eq!(zero.latitude, Some(0.0));
        assert_eq!(zero.longitude, Some(0.0));
    }

    #[test]
    fn an_off_sphere_fix_is_flagged_and_its_leg_is_not_guessed() {
        let (route, _) = clean_route();
        let mut second = waypoint(1, 1.0, 0.0);
        complete(&mut second);
        let findings = evaluate(&route, &[waypoint(0, 91.0, 0.0), second]);
        let invalid = finding(&findings, "invalid-fix");
        assert_eq!(invalid.severity, "critical");
        assert_eq!(invalid.key, "v1:1:invalid-fix:wp:0");
        assert_eq!(invalid.latitude, None, "an unusable fix has no focus coordinate");
        assert!(!has(&findings, "leg-zero-length"));
        assert!(!has(&findings, "leg-uncomputable"));
    }


    #[test]
    fn a_non_adjacent_repeat_is_a_duplicate_waypoint() {
        let (route, _) = clean_route();
        let mut middle = waypoint(1, 1.0, 0.0);
        complete(&mut middle);
        let mut back = waypoint(2, 0.0, 0.0);
        complete(&mut back);
        let findings = evaluate(&route, &[waypoint(0, 0.0, 0.0), middle, back]);
        let duplicate = finding(&findings, "duplicate-waypoint");
        assert_eq!(duplicate.severity, "warning");
        assert_eq!(duplicate.key, "v1:1:duplicate-waypoint:wp:2");
        assert!(
            duplicate.title.contains("duplicates waypoint 1"),
            "{}",
            duplicate.title
        );
        // Adjacent coincidence is a zero-length leg, never a duplicate waypoint.
        let mut same = waypoint(1, 0.0, 0.0);
        complete(&mut same);
        let adjacent = evaluate(&route, &[waypoint(0, 0.0, 0.0), same]);
        assert!(!has(&adjacent, "duplicate-waypoint"));
        assert!(has(&adjacent, "leg-zero-length"));
    }

    #[test]
    fn an_unset_speed_and_an_unusable_speed_are_separate_findings() {
        let (mut route, mut waypoints) = clean_route();
        route.planned_speed_kn = None;
        waypoints[1].leg_speed_kn = None;
        let findings = evaluate(&route, &waypoints);
        let unset = finding(&findings, "speed-unset");
        assert_eq!(unset.severity, "warning");
        assert_eq!(unset.key, "v1:1:speed-unset:leg:0");
        // The second leg still carries its own override → exactly one speed-unset.
        assert_eq!(
            findings
                .iter()
                .filter(|finding| finding.code == "speed-unset")
                .count(),
            1
        );

        // A stored zero override is not usable: it falls back to the route default (also unusable
        // here), and the unusable value is reported on its own leg.
        let (mut route, mut waypoints) = clean_route();
        route.planned_speed_kn = None;
        waypoints[1].leg_speed_kn = Some(0.0);
        let findings = evaluate(&route, &waypoints);
        let invalid = finding(&findings, "speed-invalid");
        assert_eq!(invalid.key, "v1:1:speed-invalid:leg:0");
        assert!(findings
            .iter()
            .any(|finding| finding.code == "speed-unset" && finding.subject_index == Some(0)));

        // A route-level unusable default is one route-scoped finding.
        let (mut route, waypoints) = clean_route();
        route.planned_speed_kn = Some(75.0);
        let findings = evaluate(&route, &waypoints);
        assert!(findings
            .iter()
            .any(|finding| finding.code == "speed-invalid"
                && finding.key == "v1:1:speed-invalid:route"));
    }

    #[test]
    fn xtd_is_read_from_the_target_waypoint_and_defaults_are_reported() {
        let (route, mut waypoints) = clean_route();
        // The SOURCE waypoint carries no XTD while the TARGET carries both sides: the leg into
        // waypoint 1 must not be flagged (leg fields belong to the target waypoint).
        waypoints[0].xtd_port_nm = None;
        waypoints[0].xtd_stbd_nm = None;
        let findings = evaluate(&route, &waypoints);
        assert!(
            !findings
                .iter()
                .any(|finding| finding.subject_index == Some(0)
                    && finding.code.starts_with("xtd")),
            "{:?}",
            codes(&findings)
        );

        // Clearing the TARGET's port side defaults exactly the port side of leg 0.
        let (route, mut waypoints) = clean_route();
        waypoints[1].xtd_port_nm = None;
        let findings = evaluate(&route, &waypoints);
        let defaulted = finding(&findings, "xtd-defaulted-side");
        assert_eq!(defaulted.severity, "info");
        assert_eq!(defaulted.key, "v1:1:xtd-defaulted-side:leg:0");
        assert!(defaulted.title.contains("port XTD"), "{}", defaulted.title);

        // Both sides unset → a warning naming the default corridor.
        let (route, mut waypoints) = clean_route();
        waypoints[1].xtd_port_nm = None;
        waypoints[1].xtd_stbd_nm = None;
        let findings = evaluate(&route, &waypoints);
        let unset = finding(&findings, "xtd-unset");
        assert_eq!(unset.severity, "warning");
        assert!(unset.detail.contains("0.50 nm"), "{}", unset.detail);

        // Explicit zeros → a warning: the corridor has no width.
        let (route, mut waypoints) = clean_route();
        waypoints[1].xtd_port_nm = Some(0.0);
        waypoints[1].xtd_stbd_nm = Some(0.0);
        assert!(has(&evaluate(&route, &waypoints), "corridor-zero"));

        // A corridor wider than the leg is an advisory.
        let (route, mut waypoints) = clean_route();
        waypoints[1].xtd_port_nm = Some(80.0);
        waypoints[1].xtd_stbd_nm = Some(0.5);
        let findings = evaluate(&route, &waypoints);
        let wide = finding(&findings, "corridor-wider-than-leg");
        assert_eq!(wide.severity, "info");
        assert_eq!(wide.key, "v1:1:corridor-wider-than-leg:leg:0");
    }

    #[test]
    fn the_turn_delta_wraps_across_north() {
        assert!((turn_delta_deg(350.0, 10.0) - 20.0).abs() < 1e-9);
        assert!((turn_delta_deg(10.0, 350.0) + 20.0).abs() < 1e-9);
        assert!((turn_delta_deg(355.0, 5.0) - 10.0).abs() < 1e-9);
        assert!((turn_delta_deg(0.0, 359.0) + 1.0).abs() < 1e-9);
        assert!(turn_delta_deg(0.0, 0.0).abs() < 1e-9);
        assert!((turn_delta_deg(90.0, 270.0).abs() - 180.0).abs() < 1e-9);
        assert!((turn_delta_deg(0.0, 200.0) + 160.0).abs() < 1e-9);
    }


    #[test]
    fn a_sharp_turn_fires_on_the_wrapped_angle_and_a_missing_radius_is_noted() {
        // (0,0) → (1,0) is due north (course 000°); (1,0) → (0,-1) turns through ~225° — a 135°
        // change across the cardinal wrap, well past SHARP_TURN_DEG.
        let (route, _) = clean_route();
        let mut middle = waypoint(1, 1.0, 0.0);
        complete(&mut middle);
        let mut end = waypoint(2, 0.0, -1.0);
        complete(&mut end);
        let findings = evaluate(&route, &[waypoint(0, 0.0, 0.0), middle, end]);
        let sharp = finding(&findings, "turn-sharp");
        assert_eq!(sharp.severity, "warning");
        assert_eq!(sharp.key, "v1:1:turn-sharp:wp:1");
        assert_eq!(sharp.scope, "waypoint");
        assert_eq!(sharp.subject_index, Some(1));
        assert!((sharp.latitude.unwrap() - 1.0).abs() < 1e-9);
        assert!((sharp.longitude.unwrap()).abs() < 1e-9);
        let change: f64 = sharp
            .measured
            .iter()
            .find(|measured| measured.label == "course_change_deg")
            .expect("measured change")
            .value
            .trim_end_matches('°')
            .parse()
            .expect("numeric change");
        assert!((change - 135.0).abs() < 0.05, "change {change}");
        let unset = finding(&findings, "turn-radius-unset");
        assert_eq!(unset.severity, "info");
        assert_eq!(unset.key, "v1:1:turn-radius-unset:wp:1");

        // A turn below the threshold raises neither finding.
        let mut gentle = waypoint(1, 1.0, -0.03);
        complete(&mut gentle);
        let mut end = waypoint(2, 2.0, -0.06);
        complete(&mut end);
        let gentle_findings = evaluate(&route, &[waypoint(0, 0.0, 0.0), gentle, end]);
        assert!(!has(&gentle_findings, "turn-sharp"));
        assert!(!has(&gentle_findings, "turn-radius-unset"));
    }

    #[test]
    fn a_turn_radius_that_does_not_fit_the_adjacent_leg_is_a_tight_turn() {
        // The 135° turn with a 50 nm fillet needs tan(67.5°) × 50 ≈ 120.7 nm of straight leg; the
        // incoming leg is ~60 nm, so the radius cannot fit.
        let (route, _) = clean_route();
        let mut middle = waypoint(1, 1.0, 0.0);
        complete(&mut middle);
        middle.turn_radius_nm = Some(50.0);
        let mut end = waypoint(2, 0.0, -1.0);
        complete(&mut end);
        let findings = evaluate(&route, &[waypoint(0, 0.0, 0.0), middle, end]);
        let tight = finding(&findings, "turn-tight");
        assert_eq!(tight.severity, "warning");
        assert_eq!(tight.key, "v1:1:turn-tight:wp:1");
        assert!(
            !has(&findings, "turn-radius-unset"),
            "a set radius is not missing"
        );

        // The same turn with a small radius fits the legs.
        let (route, _) = clean_route();
        let mut middle = waypoint(1, 1.0, 0.0);
        complete(&mut middle);
        middle.turn_radius_nm = Some(0.1);
        let mut end = waypoint(2, 0.0, -1.0);
        complete(&mut end);
        let small = evaluate(&route, &[waypoint(0, 0.0, 0.0), middle, end]);
        assert!(!has(&small, "turn-tight"), "{:?}", codes(&small));
    }

    #[test]
    fn an_extreme_leg_and_a_template_are_advisories() {
        let mut template_route = route("great_circle", Some(12.0));
        template_route.is_template = true;
        // ≈ 250 nm along the equator: 4.166° of longitude at 0° latitude.
        let mut second = waypoint(1, 0.0, 4.166);
        complete(&mut second);
        let findings = evaluate(&template_route, &[waypoint(0, 0.0, 0.0), second]);
        let long = finding(&findings, "leg-extreme-long");
        assert_eq!(long.severity, "info");
        assert_eq!(long.key, "v1:1:leg-extreme-long:leg:0");
        assert!(has(&findings, "template-route"));
        assert_eq!(
            finding(&findings, "template-route").key,
            "v1:1:template-route:route"
        );
    }

    #[test]
    fn a_hold_without_a_stop_is_noted() {
        let (route, mut waypoints) = clean_route();
        waypoints[1].hold_hours = Some(12.0);
        let findings = evaluate(&route, &waypoints);
        let hold = finding(&findings, "hold-without-stop");
        assert_eq!(hold.severity, "info");
        assert_eq!(hold.key, "v1:1:hold-without-stop:wp:1");
        // A stop kind silences it.
        waypoints[1].stop_kind = "pilot".to_string();
        assert!(!has(&evaluate(&route, &waypoints), "hold-without-stop"));
    }


    #[test]
    fn keys_are_deterministic_and_order_is_severity_then_scope_then_index() {
        let (mut route, mut waypoints) = clean_route();
        route.planned_speed_kn = None;
        for waypoint in &mut waypoints {
            waypoint.leg_speed_kn = None;
            waypoint.xtd_port_nm = None;
            waypoint.xtd_stbd_nm = None;
        }
        let first = evaluate(&route, &waypoints);
        let second = evaluate(&route, &waypoints);
        assert_eq!(
            first, second,
            "the same input yields the same list — same keys, same order"
        );
        for finding in &first {
            assert!(finding.key.starts_with("v1:1:"), "{}", finding.key);
        }
        // Severity order: every warning precedes every info.
        let last_warning = first.iter().rposition(|f| f.severity == "warning");
        let first_info = first.iter().position(|f| f.severity == "info");
        if let (Some(warning), Some(info)) = (last_warning, first_info) {
            assert!(warning < info, "{:?}", codes(&first));
        }
        // The key grammar is fixed: `v1:<rule_set_version>:<code>:<subject>`.
        assert_eq!(finding_key("turn-sharp", "wp:1"), "v1:1:turn-sharp:wp:1");
        assert_eq!(finding_key("speed-unset", "leg:0"), "v1:1:speed-unset:leg:0");
        assert_eq!(finding_key("template-route", "route"), "v1:1:template-route:route");
        assert_ne!(
            finding_key("turn-sharp", "wp:1"),
            format!("v1:{}:turn-sharp:wp:1", RULE_SET_VERSION + 1)
        );
    }

    #[test]
    fn geometry_matches_the_shared_route_legs_parity_vector() {
        // The exact numbers `check:voyage` pins for `routeLegs` (great_circle) over the same three
        // fixes — one geometry model on both sides of the bridge.
        let route = route("great_circle", Some(12.0));
        let waypoints = vec![
            waypoint(0, 35.9, 14.5),
            waypoint(1, 36.0, 14.6),
            waypoint(2, 36.1, 14.7),
        ];
        let first = great_circle_nm((35.9, 14.5), (36.0, 14.6)).expect("leg 0 distance");
        assert!((first - 7.724_811_613_965_532_5).abs() < 1e-9, "{first}");
        let first_course =
            leg_course_deg("great_circle", (35.9, 14.5), (36.0, 14.6)).expect("leg 0 course");
        assert!(
            (first_course - 38.961_852_057_096_053).abs() < 1e-9,
            "{first_course}"
        );
        let second = great_circle_nm((36.0, 14.6), (36.1, 14.7)).expect("leg 1 distance");
        assert!((second - 7.720_937_575_494_214_2).abs() < 1e-9, "{second}");
        let second_course =
            leg_course_deg("great_circle", (36.0, 14.6), (36.1, 14.7)).expect("leg 1 course");
        assert!(
            (second_course - 38.926_255_171_087_348).abs() < 1e-9,
            "{second_course}"
        );

        // The check engine agrees with the same maths: both legs are computable and neither is
        // zero length or uncomputable.
        let findings = evaluate(&route, &waypoints);
        assert!(!has(&findings, "leg-zero-length"));
        assert!(!has(&findings, "leg-uncomputable"));

        // Mercator: the due-east rhumb course is 090° and the rhumb run is longer than the sphere.
        let rhumb = rhumb_line_nm((35.9, 14.5), (35.9, 14.6)).expect("rhumb east");
        let great = great_circle_nm((35.9, 14.5), (35.9, 14.6)).expect("great-circle east");
        assert!(rhumb > great, "{rhumb} vs {great}");
        let rhumb_course =
            leg_course_deg("mercator", (35.9, 14.5), (35.9, 14.6)).expect("rhumb course");
        assert!((rhumb_course - 90.0).abs() < 1e-9, "{rhumb_course}");
        let due_north = leg_course_deg("mercator", (35.9, 14.5), (36.0, 14.5)).expect("north");
        assert!(due_north.abs() < 1e-9, "{due_north}");

        // Coincident fixes have no course on either geometry; off-sphere fixes have none at all.
        assert_eq!(leg_course_deg("great_circle", (1.0, 1.0), (1.0, 1.0)), None);
        assert_eq!(leg_course_deg("mercator", (1.0, 1.0), (1.0, 1.0)), None);
        assert_eq!(leg_course_deg("great_circle", (91.0, 0.0), (0.0, 0.0)), None);
        assert_eq!(leg_course_deg("mercator", (0.0, 181.0), (0.0, 0.0)), None);
    }

    #[test]
    fn waypoints_are_sorted_by_seq_order_before_any_rule_runs() {
        let (route, waypoints) = clean_route();
        let mut shuffled = waypoints.clone();
        shuffled.reverse();
        assert_eq!(evaluate(&route, &shuffled), evaluate(&route, &waypoints));
    }

    #[test]
    fn disabled_categories_skip_their_rules_and_keep_the_rest() {
        // A route that trips three categories at once: unset speeds and XTD on both legs plus the
        // clean route's 135° turn at waypoint 1 (sharp, radius unset).
        let route = route("great_circle", None);
        let mut middle = waypoint(1, 1.0, 0.0);
        let mut end = waypoint(2, 0.0, -1.0);
        for waypoint in [&mut middle, &mut end] {
            waypoint.leg_speed_kn = None;
            waypoint.xtd_port_nm = None;
            waypoint.xtd_stbd_nm = None;
        }
        let waypoints = vec![waypoint(0, 0.0, 0.0), middle, end];
        let all = evaluate(&route, &waypoints);
        assert!(
            has(&all, "speed-unset") && has(&all, "xtd-unset") && has(&all, "turn-sharp"),
            "{:?}",
            codes(&all)
        );

        // Speeds off: no speed-* code survives; turns and XTD stay.
        let no_speeds = evaluate_with(
            &route,
            &waypoints,
            RouteCheckCategories {
                speeds: false,
                ..Default::default()
            },
        );
        assert!(
            !no_speeds
                .iter()
                .any(|finding| finding.code.starts_with("speed-")),
            "{:?}",
            codes(&no_speeds)
        );
        assert!(has(&no_speeds, "xtd-unset") && has(&no_speeds, "turn-sharp"));

        // XTD off: no xtd-* / corridor-* code survives; speeds and turns stay.
        let no_xtd = evaluate_with(
            &route,
            &waypoints,
            RouteCheckCategories {
                xtd: false,
                ..Default::default()
            },
        );
        assert!(
            !no_xtd.iter().any(|finding| {
                finding.code.starts_with("xtd-") || finding.code.starts_with("corridor-")
            }),
            "{:?}",
            codes(&no_xtd)
        );
        assert!(has(&no_xtd, "speed-unset") && has(&no_xtd, "turn-sharp"));

        // Geometry & Turns off: only the speeds and XTD findings remain.
        let no_geometry = evaluate_with(
            &route,
            &waypoints,
            RouteCheckCategories {
                geometry: false,
                ..Default::default()
            },
        );
        assert!(
            no_geometry.iter().all(|finding| {
                finding.code.starts_with("speed-") || finding.code.starts_with("xtd-")
            }),
            "{:?}",
            codes(&no_geometry)
        );
        assert!(has(&no_geometry, "speed-unset") && has(&no_geometry, "xtd-unset"));

        // A category-off rule cannot fire even when it would be the only finding: the structural
        // `route-too-short` critical belongs to Geometry & Turns.
        let short = evaluate_with(
            &route,
            &[],
            RouteCheckCategories {
                geometry: false,
                ..Default::default()
            },
        );
        assert!(!has(&short, "route-too-short"));
        assert!(has(&evaluate(&route, &[]), "route-too-short"));
    }

    #[test]
    fn category_toggles_cover_every_rule_code() {
        let all_off = RouteCheckCategories {
            geometry: false,
            speeds: false,
            xtd: false,
            depths: false,
            hazards: false,
            restrictions: false,
        };
        let category_codes = [
            "route-too-short",
            "template-route",
            "invalid-fix",
            "duplicate-waypoint",
            "hold-without-stop",
            "leg-zero-length",
            "leg-uncomputable",
            "leg-extreme-long",
            "turn-sharp",
            "turn-radius-unset",
            "turn-tight",
            "speed-unset",
            "speed-invalid",
            "xtd-unset",
            "xtd-defaulted-side",
            "corridor-zero",
            "corridor-wider-than-leg",
            "depth-below-keel",
            "safety-contour-breach",
            "corridor-over-land",
            "obstruction-in-corridor",
            "wreck-in-corridor",
            "restricted-area-in-corridor",
            "utility-in-corridor",
        ];
        for code in category_codes {
            assert!(
                code_category(code).is_some(),
                "{code} must belong to a category"
            );
            assert!(
                !code_enabled(&all_off, code),
                "{code} must be skipped when its category is off"
            );
        }
        let scope_codes = [
            "chart-no-archive",
            "chart-format-unsupported",
            "chart-no-soundings",
            "chart-datum-unrecorded",
            "vessel-draft-unset",
            "leg-outside-chart",
            "scan-truncated",
        ];
        for code in scope_codes {
            assert!(
                code_category(code).is_none(),
                "{code} is an always-on scope code"
            );
            assert!(code_enabled(&all_off, code), "{code} must survive every toggle");
        }
        // Mask and labels follow the fixed order; the default is all-enabled; the chart half alone
        // decides `any_chart`.
        let default = RouteCheckCategories::default();
        assert_eq!(default.mask(), "111111");
        assert!(default.disabled_labels().is_empty());
        assert!(default.any_chart());
        assert_eq!(all_off.mask(), "000000");
        assert!(!all_off.any_chart());
        assert_eq!(
            RouteCheckCategories {
                speeds: false,
                ..Default::default()
            }
            .disabled_labels(),
            vec!["Speeds"]
        );
        let chart_off = RouteCheckCategories {
            depths: false,
            hazards: false,
            restrictions: false,
            ..Default::default()
        };
        assert_eq!(
            chart_off.disabled_labels(),
            vec![
                "Depths & Contours",
                "Hazards (Land / Obstructions / Wrecks)",
                "Restricted Areas / Utilities"
            ]
        );
        assert!(!chart_off.any_chart());
    }
}



