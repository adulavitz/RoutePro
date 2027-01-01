// src-tauri/src/route_check.rs
// The Route Check: the SQLite snapshot and the IPC surface (V017) — Phase 4a (geometry & voyage
// parameters) and Phase 4b (the chart-backed depth / sounding & hazard screen).
//
// Rule 11 owns the shape: the settings singleton, the latest scan snapshot and the operator's
// acknowledgements live in SQLite, are read and written in Rust, and reach the webview only as
// JSON records over the guarded bridge.  Rule 3 owns the clock: every timestamp is i64 epoch
// seconds stamped HERE.
//
// Four decisions are load-bearing:
//
//   * **The scan snapshot is derived and replaced atomically.**  `route_check_scans` keeps one row
//     per route; a scan overwrites it and, in the SAME `BEGIN IMMEDIATE` transaction, prunes the
//     acknowledgements whose finding key is no longer in the new finding set — so a resolved
//     finding clears its ack automatically and a returning hazard is a fresh, unacknowledged
//     finding.  `cleared_acks` reports how many were pruned.
//   * **A 4a rescan never silently keeps a stale chart screen.**  A stored Phase 4b result is kept
//     across an automatic 4a rescan only while its `chart_fingerprint` (route fingerprint +
//     archive id + criteria + rule-set version) still matches; the moment it does not, the stored
//     4b findings are dropped, their acks are pruned in the same transaction and `chart_stale` is
//     set so the panel asks for the chart scan to be run again.
//   * **An acknowledgement is per finding key, never per "everything".**  `route_check_ack` refuses
//     a key that is not in the current scan (you cannot acknowledge what is not there), trims the
//     optional note and bounds it at 500 characters.  The note is a record for the operator, so it
//     is never written to the log.
//   * **The criteria are recorded, not assumed.**  Every scan stores the inputs it evaluated —
//     the vessel's deep draft (or NULL "not recorded"), the minimum UKC, the safety contour, the
//     corridor XTD fallback, the resolved-against calc method and the rule-set version — so a
//     finding can be reconstructed after either number has moved.
//
// The geometry rules are `route_check_rules.rs` (pure, unit-tested); the chart screen is
// `route_check_chart.rs` + `mvt.rs` (pure over a tile source); this module reads the rows, runs the
// engine, reads the active archive's snapshot and persists the answer.

use std::collections::HashMap;
use std::sync::Arc;

use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::Serialize;
use tauri::State;

use crate::chart_store::ChartStore;
use crate::db::Db;
use crate::route::{self, Route, RouteWaypoint};
use crate::route_check_chart::{
    is_chart_code, scan_chart, ArchiveTiles, ChartScanInput, TileSource,
};
use crate::route_check_rules::{
    evaluate_geometry, sort_findings, RouteCheckCategories, RouteCheckFinding, RouteCheckInput,
    MAX_DEFAULT_XTD_NM, MAX_MIN_UKC_M, MAX_SAFETY_CONTOUR_M, RULE_SET_VERSION,
};
use crate::settings::get_current_epoch_secs;
use crate::vessel;

/// Longest acknowledgement note, in characters — mirrors the V017 `length(note) <= 500` CHECK.
const MAX_ACK_NOTE_CHARS: usize = 500;

/// The honest scope note every Phase 4a scan carries: the chart-backed depth screening (4b) has
/// not run, so a clean geometry result says nothing about depth or hazards.
const PHASE_4A_NOTE: &str =
    "Geometry and voyage-parameter check only — chart-backed depth screening (Phase 4b) is not part of this scan.";

/// The honest scope note a chart scan carries: a scan without findings is not a clearance.
const CHART_SCOPE_NOTE: &str =
    "Geometry and chart-backed screening (depth, contours and hazards) — no finding is not a clearance: chart depths are generalised and relative to the chart's own sounding datum.";

/// What one scan evaluated — the criteria a finding can be reconstructed from (Rule 11: a mirror in
/// `src/types.ts`, snake_case field for field).
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct RouteCheckCriteria {
    /// The vessel record's `deep_draft_m`; `None` = not recorded (never a fabricated zero).
    pub draft_m: Option<f64>,
    pub min_ukc_m: f64,
    pub safety_contour_m: f64,
    pub default_xtd_nm: f64,
    /// The route's stored calculation method (empty resolved to the schema default, `mercator`).
    pub calc_method: String,
    pub rule_set_version: i64,
}

/// The counts the panel prints — measured from the finding list, never assumed.
#[derive(Serialize, Clone, Debug, PartialEq, Default)]
pub struct RouteCheckCounts {
    pub total: i64,
    pub critical: i64,
    pub warning: i64,
    pub info: i64,
    pub acknowledged: i64,
    /// Findings without an acknowledgement (`total - acknowledged`).
    pub unresolved: i64,
    /// Acknowledgements pruned by the scan that wrote this snapshot (0 when the snapshot is read).
    pub cleared_acks: i64,
}

/// One route's latest scan result, with the acknowledgements already joined in.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct RouteCheckScanView {
    pub route_id: i64,
    pub scanned_epoch_secs: i64,
    /// `geometry` (4a only) or `geometry+chart` (4a + the Phase 4b chart screen).
    pub phase: String,
    /// The active chart archive the stored chart screen read (`""` when none, or 4a only).
    pub archive_id: String,
    /// True when a stored chart screen no longer matches the route, the criteria or the active
    /// archive — or was dropped by a 4a rescan.  The panel asks for the chart scan to be re-run.
    pub chart_scan_stale: bool,
    /// The fingerprint of everything the stored chart screen depended on (`""` when none).
    pub chart_scan_fingerprint: String,
    pub criteria: RouteCheckCriteria,
    pub findings: Vec<RouteCheckFinding>,
    pub counts: RouteCheckCounts,
    pub notes: Vec<String>,
}

/// The settings singleton — the two operator criteria, the six per-category check toggles (V019)
/// and the save stamp.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct RouteCheckSettings {
    pub min_ukc_m: f64,
    pub default_xtd_nm: f64,
    /// The six per-category check toggles (V019): a disabled category's rules are skipped, its
    /// layers are never read, and the scan notes say "Not checked: …".
    pub categories: RouteCheckCategories,
    pub updated_epoch_secs: i64,
}

/// Everything one command answers: the stored scan (when one exists) and the current settings.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct RouteCheckState {
    pub scan: Option<RouteCheckScanView>,
    pub settings: RouteCheckSettings,
}

/// A stored snapshot as the row carries it (before the acks are joined).
struct StoredScan {
    scanned_epoch_secs: i64,
    phase: String,
    archive_id: String,
    chart_fingerprint: String,
    chart_stale: bool,
    criteria: RouteCheckCriteria,
    findings: Vec<RouteCheckFinding>,
    notes: Vec<String>,
}

/// The active archive as the chart fingerprint sees it: which archive, which decode format and which
/// **sounding datum** (value plus provenance).  Kept in one value so a caller can never pair a datum
/// with the wrong archive.
#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct ChartIdentity {
    pub archive_id: String,
    pub format: String,
    /// `<datum>~<provenance>` — the resolved value (or empty) and the tier that produced it, so
    /// installing a neighbouring chart or writing an operator note changes the fingerprint and a
    /// stored chart screen goes stale on its own.
    pub datum: String,
}

/// The fingerprint of everything a stored chart screen depended on: the route + waypoint
/// fingerprint (`route::route_fingerprint` — the same one voyages compare), the active archive id,
/// the scan criteria, the enabled-category mask, the decode format token (`mvt` / `mlt-d1`) and the
/// resolved sounding datum with its provenance — so a route edit, a criteria change, an archive
/// swap, a category toggle, a decoder change or a changed datum (an inferred neighbour appearing or
/// disappearing, an operator note) makes the stored chart findings stale.  The value is stored
/// verbatim (`chart_fingerprint`), never hashed: it is compared for equality only, and a readable
/// value makes a stored row diagnosable.
pub(crate) fn chart_fingerprint(
    route: &Route,
    waypoints: &[RouteWaypoint],
    identity: &ChartIdentity,
    criteria: &RouteCheckCriteria,
    categories: &RouteCheckCategories,
) -> String {
    let draft = match criteria.draft_m {
        Some(value) => format!("{value}"),
        None => String::new(),
    };
    format!(
        "v{}|{}|{}|{}|{}|{}|{}|{}|{}|{}",
        criteria.rule_set_version,
        route::route_fingerprint(route, waypoints),
        identity.archive_id,
        draft,
        criteria.min_ukc_m,
        criteria.safety_contour_m,
        criteria.default_xtd_nm,
        categories.mask(),
        identity.format,
        identity.datum
    )
}

/// The note a scan carries when categories are switched off — a scan must never imply that an
/// unchecked category was cleared.  `None` when every category is on.
fn unchecked_note(categories: &RouteCheckCategories) -> Option<String> {
    let labels = categories.disabled_labels();
    if labels.is_empty() {
        return None;
    }
    Some(format!(
        "Not checked: {} — switched off in the Route Check category toggles.",
        labels.join(", ")
    ))
}

/// Bounds one numeric criterion: finite, non-negative and inside `max`, or a refusal naming it.
fn bounded(label: &str, value: f64, max: f64) -> Result<f64, String> {
    if !value.is_finite() {
        return Err(format!("the {label} must be a number"));
    }
    if value < 0.0 {
        return Err(format!("the {label} cannot be negative (read {value})"));
    }
    if value > max {
        return Err(format!("the {label} is {value}; the limit is {max}"));
    }
    Ok(value)
}

/// The settings singleton's row, or `None` when V017's seed is missing.
fn read_settings(conn: &Connection) -> rusqlite::Result<Option<RouteCheckSettings>> {
    conn.query_row(
        "SELECT min_ukc_m, default_xtd_nm, check_geometry, check_speeds, check_xtd,
                check_depths, check_hazards, check_restrictions, updated_epoch_secs
           FROM route_check_settings
          WHERE id = 1",
        [],
        |row| {
            Ok(RouteCheckSettings {
                min_ukc_m: row.get(0)?,
                default_xtd_nm: row.get(1)?,
                categories: RouteCheckCategories {
                    geometry: row.get::<_, i64>(2)? != 0,
                    speeds: row.get::<_, i64>(3)? != 0,
                    xtd: row.get::<_, i64>(4)? != 0,
                    depths: row.get::<_, i64>(5)? != 0,
                    hazards: row.get::<_, i64>(6)? != 0,
                    restrictions: row.get::<_, i64>(7)? != 0,
                },
                updated_epoch_secs: row.get(8)?,
            })
        },
    )
    .optional()
}

/// The current check settings.
pub(crate) fn load_settings(db: &Db) -> Result<RouteCheckSettings, String> {
    db.with_conn("load route check settings", |conn| read_settings(conn))?
        .ok_or_else(|| {
            "the route-check settings row is missing — V017 seeds it at migration".to_string()
        })
}

/// Validates and writes the two criteria and the six category toggles, then answers with the row
/// as it was stored.
pub(crate) fn save_settings(
    db: &Db,
    min_ukc_m: f64,
    default_xtd_nm: f64,
    categories: RouteCheckCategories,
) -> Result<RouteCheckSettings, String> {
    let ukc = bounded("minimum UKC (m)", min_ukc_m, MAX_MIN_UKC_M)?;
    let xtd = bounded("default XTD (nm)", default_xtd_nm, MAX_DEFAULT_XTD_NM)?;
    let now = get_current_epoch_secs();
    db.with_conn(
        "save route check settings",
        |conn| -> rusqlite::Result<Option<RouteCheckSettings>> {
            conn.execute(
                "INSERT INTO route_check_settings (
                     id, min_ukc_m, default_xtd_nm, check_geometry, check_speeds, check_xtd,
                     check_depths, check_hazards, check_restrictions, updated_epoch_secs
                 ) VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                 ON CONFLICT(id) DO UPDATE SET
                     min_ukc_m          = excluded.min_ukc_m,
                     default_xtd_nm     = excluded.default_xtd_nm,
                     check_geometry     = excluded.check_geometry,
                     check_speeds       = excluded.check_speeds,
                     check_xtd          = excluded.check_xtd,
                     check_depths       = excluded.check_depths,
                     check_hazards      = excluded.check_hazards,
                     check_restrictions = excluded.check_restrictions,
                     updated_epoch_secs = excluded.updated_epoch_secs",
                params![
                    ukc,
                    xtd,
                    i64::from(categories.geometry),
                    i64::from(categories.speeds),
                    i64::from(categories.xtd),
                    i64::from(categories.depths),
                    i64::from(categories.hazards),
                    i64::from(categories.restrictions),
                    now
                ],
            )?;
            read_settings(conn)
        },
    )?
    .ok_or_else(|| {
        "the route-check settings could not be read back after they were saved".to_string()
    })
}

/// One row of `route_check_scans` before the JSON columns are parsed.
struct ScanRow {
    scanned_epoch_secs: i64,
    phase: String,
    archive_id: String,
    chart_fingerprint: String,
    chart_stale: bool,
    criteria: RouteCheckCriteria,
    findings_json: String,
    notes_json: String,
}

/// One route's stored snapshot, parsed — `None` when no scan has been stored yet.  A row that
/// cannot be parsed is an error naming the re-run, never an empty finding list (Rule 8).
fn read_scan(conn: &Connection, route_id: i64) -> Result<Option<StoredScan>, String> {
    let row = conn
        .query_row(
            "SELECT scanned_epoch_secs, phase, rule_set_version, draft_m, min_ukc_m,
                    safety_contour_m, default_xtd_nm, calc_method, archive_id, chart_fingerprint,
                    chart_stale, findings_json, notes_json
               FROM route_check_scans
              WHERE route_id = ?1",
            params![route_id],
            |row| {
                Ok(ScanRow {
                    scanned_epoch_secs: row.get(0)?,
                    phase: row.get(1)?,
                    criteria: RouteCheckCriteria {
                        rule_set_version: row.get(2)?,
                        draft_m: row.get(3)?,
                        min_ukc_m: row.get(4)?,
                        safety_contour_m: row.get(5)?,
                        default_xtd_nm: row.get(6)?,
                        calc_method: row.get(7)?,
                    },
                    archive_id: row.get(8)?,
                    chart_fingerprint: row.get(9)?,
                    chart_stale: row.get::<_, i64>(10)? != 0,
                    findings_json: row.get(11)?,
                    notes_json: row.get(12)?,
                })
            },
        )
        .optional()
        .map_err(|err| format!("the route-check result could not be read ({err})"))?;
    let Some(row) = row else {
        return Ok(None);
    };
    let findings: Vec<RouteCheckFinding> = serde_json::from_str(&row.findings_json).map_err(|err| {
        format!("the stored route-check findings could not be parsed ({err}) — re-run the check")
    })?;
    let notes: Vec<String> = serde_json::from_str(&row.notes_json).map_err(|err| {
        format!("the stored route-check notes could not be parsed ({err}) — re-run the check")
    })?;
    Ok(Some(StoredScan {
        scanned_epoch_secs: row.scanned_epoch_secs,
        phase: row.phase,
        archive_id: row.archive_id,
        chart_fingerprint: row.chart_fingerprint,
        chart_stale: row.chart_stale,
        criteria: row.criteria,
        findings,
        notes,
    }))
}

/// Every acknowledgement for one route, keyed by finding key: `(note, acked_epoch_secs)`.
fn read_acks(conn: &Connection, route_id: i64) -> rusqlite::Result<HashMap<String, (String, i64)>> {
    let mut statement = conn.prepare(
        "SELECT finding_key, note, acked_epoch_secs
           FROM route_check_acks
          WHERE route_id = ?1",
    )?;
    let rows = statement.query_map(params![route_id], |row| {
        Ok((
            row.get::<_, String>(0)?,
            (row.get::<_, String>(1)?, row.get::<_, i64>(2)?),
        ))
    })?;
    let mut acks = HashMap::new();
    for row in rows {
        let (key, value) = row?;
        acks.insert(key, value);
    }
    Ok(acks)
}

/// The counts of one finding list — measured, never assumed.
fn count_findings(findings: &[RouteCheckFinding]) -> RouteCheckCounts {
    let total = findings.len() as i64;
    let acknowledged = findings
        .iter()
        .filter(|finding| finding.acknowledged)
        .count() as i64;
    RouteCheckCounts {
        total,
        critical: findings
            .iter()
            .filter(|finding| finding.severity == "critical")
            .count() as i64,
        warning: findings
            .iter()
            .filter(|finding| finding.severity == "warning")
            .count() as i64,
        info: findings
            .iter()
            .filter(|finding| finding.severity == "info")
            .count() as i64,
        acknowledged,
        unresolved: total - acknowledged,
        cleared_acks: 0,
    }
}

/// Joins the acknowledgements onto a stored snapshot, drops a stale chart screen virtually (a
/// stored `geometry+chart` snapshot whose fingerprint no longer matches the current route, criteria
/// and active archive is shown as its 4a findings only, flagged stale) and measures the counts.
fn compose_scan(
    route_id: i64,
    stored: StoredScan,
    acks: &HashMap<String, (String, i64)>,
    current_fingerprint: &str,
) -> RouteCheckScanView {
    let chart_mismatch =
        stored.phase == "geometry+chart" && stored.chart_fingerprint != current_fingerprint;
    let findings: Vec<RouteCheckFinding> = stored
        .findings
        .into_iter()
        .filter(|finding| !(chart_mismatch && is_chart_code(&finding.code)))
        .map(|mut finding| {
            if let Some((note, epoch)) = acks.get(&finding.key) {
                finding.acknowledged = true;
                finding.ack_note = note.clone();
                finding.ack_epoch_secs = *epoch;
            }
            finding
        })
        .collect();
    let counts = count_findings(&findings);
    RouteCheckScanView {
        route_id,
        scanned_epoch_secs: stored.scanned_epoch_secs,
        phase: if chart_mismatch {
            "geometry".to_string()
        } else {
            stored.phase
        },
        archive_id: if chart_mismatch {
            String::new()
        } else {
            stored.archive_id
        },
        chart_scan_stale: stored.chart_stale || chart_mismatch,
        chart_scan_fingerprint: if chart_mismatch {
            String::new()
        } else {
            stored.chart_fingerprint
        },
        criteria: stored.criteria,
        findings,
        counts,
        notes: stored.notes,
    }
}

/// Replaces one route's snapshot AND prunes the acknowledgements whose finding no longer exists —
/// one `BEGIN IMMEDIATE` transaction, so the snapshot and the ack set can never disagree.  Answers
/// the number of acknowledgements pruned.
fn write_scan_in_tx(
    tx: &rusqlite::Transaction<'_>,
    scan: &RouteCheckScanView,
) -> Result<i64, String> {
    let findings_json = serde_json::to_string(&scan.findings)
        .map_err(|err| format!("the findings could not be serialised ({err})"))?;
    let notes_json =
        serde_json::to_string(&scan.notes).map_err(|err| format!("the notes could not be serialised ({err})"))?;
    tx.execute(
        "INSERT INTO route_check_scans (
             route_id, scanned_epoch_secs, phase, rule_set_version, archive_id, draft_m,
             min_ukc_m, safety_contour_m, default_xtd_nm, calc_method, chart_fingerprint,
             chart_stale, findings_json, notes_json
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
         ON CONFLICT(route_id) DO UPDATE SET
             scanned_epoch_secs = excluded.scanned_epoch_secs,
             phase              = excluded.phase,
             rule_set_version   = excluded.rule_set_version,
             archive_id         = excluded.archive_id,
             draft_m            = excluded.draft_m,
             min_ukc_m          = excluded.min_ukc_m,
             safety_contour_m   = excluded.safety_contour_m,
             default_xtd_nm     = excluded.default_xtd_nm,
             calc_method        = excluded.calc_method,
             chart_fingerprint  = excluded.chart_fingerprint,
             chart_stale        = excluded.chart_stale,
             findings_json      = excluded.findings_json,
             notes_json         = excluded.notes_json",
        params![
            scan.route_id,
            scan.scanned_epoch_secs,
            scan.phase,
            scan.criteria.rule_set_version,
            scan.archive_id,
            scan.criteria.draft_m,
            scan.criteria.min_ukc_m,
            scan.criteria.safety_contour_m,
            scan.criteria.default_xtd_nm,
            scan.criteria.calc_method,
            scan.chart_scan_fingerprint,
            i64::from(scan.chart_scan_stale),
            findings_json,
            notes_json,
        ],
    )
    .map_err(|err| format!("the route-check result could not be stored ({err})"))?;

    // A resolved finding's acknowledgement goes with it: a returning hazard must be a fresh,
    // unacknowledged finding, never one hidden by an old answer.
    let keys: Vec<&str> = scan
        .findings
        .iter()
        .map(|finding| finding.key.as_str())
        .collect();
    let cleared = if keys.is_empty() {
        tx.execute(
            "DELETE FROM route_check_acks WHERE route_id = ?1",
            params![scan.route_id],
        )
        .map_err(|err| format!("the stale acknowledgements could not be cleared ({err})"))?
    } else {
        let placeholders = (0..keys.len())
            .map(|index| format!("?{}", index + 2))
            .collect::<Vec<_>>()
            .join(", ");
        let sql = format!(
            "DELETE FROM route_check_acks WHERE route_id = ?1 AND finding_key NOT IN ({placeholders})"
        );
        let mut values: Vec<&dyn rusqlite::ToSql> = Vec::with_capacity(keys.len() + 1);
        values.push(&scan.route_id);
        for key in &keys {
            values.push(key);
        }
        tx.execute(&sql, rusqlite::params_from_iter(values))
            .map_err(|err| format!("the stale acknowledgements could not be cleared ({err})"))?
    };
    Ok(cleared as i64)
}

/// The fingerprint the rows in `conn` WOULD produce right now for this route and archive.  Reads
/// the CURRENT route, settings and vessel draft — never the stored snapshot's criteria — so a
/// changed UKC / XTD / draft / category mask / rule-set version actually marks a stored chart
/// screen stale.  The safety contour is only known when a command supplies it, so callers reading
/// a stored screen pass that screen's stored value.
fn recomputed_chart_fingerprint(
    conn: &Connection,
    route_id: i64,
    identity: &ChartIdentity,
    safety_contour_m: f64,
) -> Result<Option<String>, String> {
    let route_record = route::read_route(conn, route_id)
        .map_err(|err| format!("the route could not be read for the chart check ({err})"))?;
    let Some(route_record) = route_record else {
        return Ok(None);
    };
    let waypoints = route::read_waypoints(conn, route_id)
        .map_err(|err| format!("the route waypoints could not be read for the chart check ({err})"))?;
    let settings = read_settings(conn)
        .map_err(|err| format!("the route-check settings could not be read ({err})"))?
        .ok_or_else(|| {
            "the route-check settings row is missing — V017 seeds it at migration".to_string()
        })?;
    let draft_m = vessel::read_vessel_info(conn)
        .map_err(|err| format!("the vessel record could not be read for the chart check ({err})"))?
        .and_then(|vessel| vessel.deep_draft_m);
    let stored_method = route_record.default_calc_method.trim();
    let calc_method = if stored_method.is_empty() {
        "mercator".to_string()
    } else {
        stored_method.to_string()
    };
    let criteria = RouteCheckCriteria {
        draft_m,
        min_ukc_m: settings.min_ukc_m,
        safety_contour_m,
        default_xtd_nm: settings.default_xtd_nm,
        calc_method,
        rule_set_version: RULE_SET_VERSION,
    };
    Ok(Some(chart_fingerprint(
        &route_record,
        &waypoints,
        identity,
        &criteria,
        &settings.categories,
    )))
}

/// The fingerprint a stored chart screen WOULD have if recomputed right now from the rows in `conn`
/// — the comparison that says whether the stored 4b findings are still current.  `Ok("")` when no
/// chart screen is stored (a 4a-only snapshot has no chart findings to go stale).  The enabled
/// category mask and the current criteria are part of the fingerprint, so toggling a category or
/// changing a criterion makes a stored chart screen stale at once.
fn current_chart_fingerprint(
    conn: &Connection,
    route_id: i64,
    stored: &StoredScan,
    identity: &ChartIdentity,
) -> Result<String, String> {
    if stored.phase != "geometry+chart" {
        return Ok(String::new());
    }
    Ok(
        recomputed_chart_fingerprint(conn, route_id, identity, stored.criteria.safety_contour_m)?
            .unwrap_or_default(),
    )
}

/// The stored scan (with the acks joined) and the current settings — `scan: None` when this route
/// has never been checked.  `current_archive_id` is the active chart archive right now (empty when
/// none): a stored chart screen is compared against it, so an archive swap shows as stale at once.
pub(crate) fn load_route_check(
    db: &Db,
    route_id: i64,
    identity: &ChartIdentity,
) -> Result<RouteCheckState, String> {
    let settings = load_settings(db)?;
    let scan = db.with_conn(
        "load route check",
        |conn| -> Result<Option<RouteCheckScanView>, String> {
            let Some(stored) = read_scan(conn, route_id)? else {
                return Ok(None);
            };
            let acks = read_acks(conn, route_id).map_err(|err| {
                format!("the route-check acknowledgements could not be read ({err})")
            })?;
            let current = current_chart_fingerprint(conn, route_id, &stored, identity)?;
            Ok(Some(compose_scan(route_id, stored, &acks, &current)))
        },
    )?;
    Ok(RouteCheckState { scan, settings })
}

/// Runs the Phase 4a rules over the stored route, writes the snapshot (pruning stale acks in the
/// same transaction) and answers the new state with `cleared_acks` filled in.
///
/// A stored chart screen is KEPT while its fingerprint still matches the current route, criteria and
/// active archive (`chart_scan_fingerprint` untouched, phase stays `geometry+chart`); otherwise it
/// is dropped — its findings leave the snapshot, its acks are pruned by the same transaction and
/// `chart_scan_stale` asks the operator to re-run the chart scan.
pub(crate) fn run_route_check(
    db: &Db,
    route_id: i64,
    safety_contour_m: f64,
    identity: &ChartIdentity,
) -> Result<RouteCheckState, String> {
    let safety = bounded("safety contour (m)", safety_contour_m, MAX_SAFETY_CONTOUR_M)?;
    let detail = route::load_route_detail(db, route_id)?
        .ok_or_else(|| format!("route {route_id} does not exist"))?;
    let settings = load_settings(db)?;
    let draft_m = vessel::load_vessel_info(db)?.and_then(|vessel| vessel.deep_draft_m);
    let stored_method = detail.route.default_calc_method.trim();
    let calc_method = if stored_method.is_empty() {
        "mercator".to_string()
    } else {
        stored_method.to_string()
    };
    let geometry_findings = evaluate_geometry(&RouteCheckInput {
        route: &detail.route,
        waypoints: &detail.waypoints,
        default_xtd_nm: settings.default_xtd_nm,
        categories: settings.categories,
    });
    let criteria = RouteCheckCriteria {
        draft_m,
        min_ukc_m: settings.min_ukc_m,
        safety_contour_m: safety,
        default_xtd_nm: settings.default_xtd_nm,
        calc_method,
        rule_set_version: RULE_SET_VERSION,
    };
    let fingerprint = chart_fingerprint(
        &detail.route,
        &detail.waypoints,
        identity,
        &criteria,
        &settings.categories,
    );
    // A disabled category is always named in the notes — a scan never implies it was cleared.
    let mut plain_notes = vec![PHASE_4A_NOTE.to_string()];
    if let Some(note) = unchecked_note(&settings.categories) {
        plain_notes.push(note);
    }
    // Read the stored snapshot and write the replacement inside ONE `BEGIN IMMEDIATE`
    // transaction: a chart scan that commits between a separate read and write cannot be dropped
    // by a rescan that started before it.
    let cleared = db.with_conn(
        "write route check",
        |conn| -> Result<i64, String> {
            let tx = conn
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(|err| format!("the route-check transaction could not begin ({err})"))?;
            let current = recomputed_chart_fingerprint(&tx, route_id, identity, safety)?;
            if current.as_deref() != Some(fingerprint.as_str()) {
                return Err(
                    "the route, the check criteria or the vessel changed while the check was running — run the check again"
                        .to_string(),
                );
            }
            let stored = read_scan(&tx, route_id)?;
            let view = match stored {
                Some(scan) if scan.phase == "geometry+chart" && scan.chart_fingerprint == fingerprint => {
                    let mut findings = geometry_findings;
                    findings.extend(
                        scan.findings
                            .into_iter()
                            .filter(|finding| is_chart_code(&finding.code)),
                    );
                    sort_findings(&mut findings);
                    RouteCheckScanView {
                        route_id,
                        scanned_epoch_secs: get_current_epoch_secs(),
                        phase: "geometry+chart".to_string(),
                        archive_id: scan.archive_id,
                        chart_scan_stale: false,
                        chart_scan_fingerprint: scan.chart_fingerprint,
                        criteria,
                        counts: count_findings(&findings),
                        findings,
                        notes: scan.notes,
                    }
                }
                Some(scan) => {
                    let stale = if scan.phase == "geometry+chart" {
                        true
                    } else {
                        scan.chart_stale
                    };
                    let findings = geometry_findings;
                    RouteCheckScanView {
                        route_id,
                        scanned_epoch_secs: get_current_epoch_secs(),
                        phase: "geometry".to_string(),
                        archive_id: String::new(),
                        chart_scan_stale: stale,
                        chart_scan_fingerprint: String::new(),
                        criteria,
                        counts: count_findings(&findings),
                        findings,
                        notes: plain_notes,
                    }
                }
                None => {
                    let findings = geometry_findings;
                    RouteCheckScanView {
                        route_id,
                        scanned_epoch_secs: get_current_epoch_secs(),
                        phase: "geometry".to_string(),
                        archive_id: String::new(),
                        chart_scan_stale: false,
                        chart_scan_fingerprint: String::new(),
                        criteria,
                        counts: count_findings(&findings),
                        findings,
                        notes: plain_notes,
                    }
                }
            };
            let cleared = write_scan_in_tx(&tx, &view)?;
            tx.commit()
                .map_err(|err| format!("the route-check transaction could not be committed ({err})"))?;
            Ok(cleared)
        },
    )?;
    let mut state = load_route_check(db, route_id, identity)?;
    if let Some(scan) = state.scan.as_mut() {
        scan.counts.cleared_acks = cleared;
    }
    Ok(state)
}

/// The active archive as the fingerprint sees it right now: its id, its decode-format token and its
/// **resolved sounding datum with its provenance** (the tiers settled by the store).  An absent
/// archive carries the same `~none` datum token a no-archive scan produces, so the stored screen
/// and the recomputed one agree.
fn active_chart_identity(store: &ChartStore) -> ChartIdentity {
    let Some(info) = store.resolved_snapshot() else {
        return ChartIdentity {
            datum: datum_token("", crate::chart::DATUM_NONE),
            ..ChartIdentity::default()
        };
    };
    let format = crate::chart_feature::ChartFormat::from_tile_type(&info.tile_type)
        .map(|format| format.fingerprint_token())
        .unwrap_or_else(|| info.tile_type.clone());
    ChartIdentity {
        archive_id: info.archive_id.clone(),
        format,
        datum: datum_token(&info.sounding_datum, &info.datum_provenance),
    }
}

/// The fingerprint's datum part: the resolved value and the tier that produced it — `<value>~<tier>`,
/// `~none` when nothing states one.  An empty provenance is read as `none`, never as a blank part.
fn datum_token(value: &str, provenance: &str) -> String {
    let tier = if provenance.is_empty() {
        crate::chart::DATUM_NONE
    } else {
        provenance
    };
    format!("{}~{}", value.trim(), tier)
}

/// Runs the Phase 4a rules AND the Phase 4b chart screen over the active archive's snapshot, writes
/// the combined snapshot (pruning stale acks in one transaction) and answers the new state.
///
/// Blocking file I/O lives here (the archive's tile reads); the command calls this inside
/// `spawn_blocking`, never on the async runtime's worker thread.  The scan reads the archive through
/// ONE snapshot — never `installed_tile` / `routed_tile`, which serve the renderer.
pub(crate) fn run_chart_check(
    db: &Db,
    store: &ChartStore,
    route_id: i64,
    safety_contour_m: f64,
) -> Result<RouteCheckState, String> {
    let safety = bounded("safety contour (m)", safety_contour_m, MAX_SAFETY_CONTOUR_M)?;
    let detail = route::load_route_detail(db, route_id)?
        .ok_or_else(|| format!("route {route_id} does not exist"))?;
    let settings = load_settings(db)?;
    let draft_m = vessel::load_vessel_info(db)?.and_then(|vessel| vessel.deep_draft_m);
    let stored_method = detail.route.default_calc_method.trim();
    let calc_method = if stored_method.is_empty() {
        "mercator".to_string()
    } else {
        stored_method.to_string()
    };
    let criteria = RouteCheckCriteria {
        draft_m,
        min_ukc_m: settings.min_ukc_m,
        safety_contour_m: safety,
        default_xtd_nm: settings.default_xtd_nm,
        calc_method,
        rule_set_version: RULE_SET_VERSION,
    };
    let mut findings = evaluate_geometry(&RouteCheckInput {
        route: &detail.route,
        waypoints: &detail.waypoints,
        default_xtd_nm: settings.default_xtd_nm,
        categories: settings.categories,
    });
    let snapshot = store.snapshot();
    // The datum the scan reads with is the store's resolved one (archive → tile → inferred →
    // manual → none) — the inventory and the operator notes are not visible to a bare tile source.
    let datum = store
        .resolved_snapshot()
        .map(|info| info.datum())
        .unwrap_or_default();
    let outcome = {
        let tiles = snapshot
            .as_ref()
            .map(|archive| ArchiveTiles(Arc::clone(archive)));
        let source: Option<&dyn TileSource> = tiles.as_ref().map(|tiles| tiles as &dyn TileSource);
        scan_chart(
            source,
            &ChartScanInput {
                route: &detail.route,
                waypoints: &detail.waypoints,
                default_xtd_nm: settings.default_xtd_nm,
                min_ukc_m: settings.min_ukc_m,
                safety_contour_m: safety,
                draft_m,
                categories: settings.categories,
                datum,
            },
        )
    };
    findings.extend(outcome.findings);
    sort_findings(&mut findings);
    let identity = ChartIdentity {
        archive_id: outcome.archive_id.clone(),
        format: outcome.chart_format.clone(),
        datum: datum_token(&outcome.datum, &outcome.datum_provenance),
    };
    let fingerprint = chart_fingerprint(
        &detail.route,
        &detail.waypoints,
        &identity,
        &criteria,
        &settings.categories,
    );
    let mut notes = Vec::with_capacity(2 + outcome.notes.len());
    notes.push(CHART_SCOPE_NOTE.to_string());
    // A disabled category is always named in the notes — a scan never implies it was cleared.
    if let Some(note) = unchecked_note(&settings.categories) {
        notes.push(note);
    }
    notes.extend(outcome.notes);
    log::info!(
        "route-check: chart scan for route {route_id} — archive \"{}\" ({}), {} tile(s) read, {} leg(s) screened",
        outcome.archive_id,
        outcome.chart_format,
        outcome.tiles_read,
        outcome.legs_screened
    );
    // Resolved OUTSIDE the transaction: the datum tiers read the inventory and the operator notes
    // through the shared connection, which the transaction below has already locked.
    let current_identity = active_chart_identity(store);
    let cleared = db.with_conn(
        "write route check",
        |conn| -> Result<i64, String> {
            let tx = conn
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(|err| format!("the route-check transaction could not begin ({err})"))?;
            // The scan read tiles outside the DB lock.  Refuse to publish a result whose route,
            // criteria or active chart changed while it was running: stale geometry findings must
            // never overwrite the newer state, and a stale chart screen must not look current.
            let current = recomputed_chart_fingerprint(&tx, route_id, &current_identity, safety)?;
            if current.as_deref() != Some(fingerprint.as_str()) {
                return Err(
                    "the route, the check criteria or the active chart changed while the chart scan was running — run the scan again"
                        .to_string(),
                );
            }
            let view = RouteCheckScanView {
                route_id,
                scanned_epoch_secs: get_current_epoch_secs(),
                phase: "geometry+chart".to_string(),
                archive_id: outcome.archive_id,
                chart_scan_stale: false,
                chart_scan_fingerprint: fingerprint,
                criteria,
                counts: count_findings(&findings),
                findings,
                notes,
            };
            let cleared = write_scan_in_tx(&tx, &view)?;
            tx.commit().map_err(|err| {
                format!("the route-check transaction could not be committed ({err})")
            })?;
            Ok(cleared)
        },
    )?;
    let identity = active_chart_identity(store);
    let mut state = load_route_check(db, route_id, &identity)?;
    if let Some(scan) = state.scan.as_mut() {
        scan.counts.cleared_acks = cleared;
    }
    Ok(state)
}

/// Acknowledges one finding of the CURRENT scan — refuses a key the scan does not carry, trims the
/// optional note and bounds it at `MAX_ACK_NOTE_CHARS` characters.
pub(crate) fn acknowledge_finding(
    db: &Db,
    route_id: i64,
    key: &str,
    note: &str,
    identity: &ChartIdentity,
) -> Result<RouteCheckState, String> {
    let finding_key = key.trim();
    if finding_key.is_empty() {
        return Err("a finding key is required".to_string());
    }
    let trimmed = note.trim();
    let characters = trimmed.chars().count();
    if characters > MAX_ACK_NOTE_CHARS {
        return Err(format!(
            "the acknowledgement note is {characters} characters; the limit is {MAX_ACK_NOTE_CHARS}"
        ));
    }
    let now = get_current_epoch_secs();
    db.with_conn(
        "acknowledge route-check finding",
        |conn| -> Result<(), String> {
            let stored = read_scan(conn, route_id)?.ok_or_else(|| {
                format!("route {route_id} has no route-check result yet — run the check first")
            })?;
            // A stale chart screen is not part of the current result: its keys cannot be
            // acknowledged until the chart scan is run again.
            let current = current_chart_fingerprint(conn, route_id, &stored, identity)?;
            let chart_mismatch =
                stored.phase == "geometry+chart" && stored.chart_fingerprint != current;
            let present = stored.findings.iter().any(|finding| {
                finding.key == finding_key
                    && !(chart_mismatch && is_chart_code(&finding.code))
            });
            if !present {
                return Err(format!(
                    "finding {finding_key} is not in the current route-check result"
                ));
            }
            conn.execute(
                "INSERT INTO route_check_acks (route_id, finding_key, note, acked_epoch_secs)
                 VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(route_id, finding_key) DO UPDATE SET
                     note             = excluded.note,
                     acked_epoch_secs = excluded.acked_epoch_secs",
                params![route_id, finding_key, trimmed, now],
            )
            .map_err(|err| format!("the acknowledgement could not be stored ({err})"))?;
            Ok(())
        },
    )?;
    load_route_check(db, route_id, identity)
}

/// Removes one acknowledgement (idempotent: un-acknowledging an absent key is not an error).
pub(crate) fn unacknowledge_finding(
    db: &Db,
    route_id: i64,
    key: &str,
    identity: &ChartIdentity,
) -> Result<RouteCheckState, String> {
    let finding_key = key.trim();
    db.with_conn(
        "un-acknowledge route-check finding",
        |conn| -> Result<(), String> {
            conn.execute(
                "DELETE FROM route_check_acks WHERE route_id = ?1 AND finding_key = ?2",
                params![route_id, finding_key],
            )
            .map_err(|err| format!("the acknowledgement could not be removed ({err})"))?;
            Ok(())
        },
    )?;
    load_route_check(db, route_id, identity)
}

/// The stored check result (when one exists) and the current settings for one route.
#[tauri::command(rename_all = "camelCase")]
pub async fn route_check_get(
    db: State<'_, Arc<Db>>,
    store: State<'_, Arc<ChartStore>>,
    route_id: i64,
) -> Result<RouteCheckState, String> {
    let db = Arc::clone(&db);
    let identity = active_chart_identity(&store);
    load_route_check(&db, route_id, &identity)
}

/// Runs the Phase 4a check (geometry & voyage parameters) and answers with the persisted snapshot.
///
/// `safetyContourM` is the operator's S-52 safety contour (Charts → Depths & Bathymetry); it is
/// recorded as a criterion and bounded here, never trusted from the webview.  A stored Phase 4b
/// chart screen survives this rescan only while its fingerprint still matches.
#[tauri::command(rename_all = "camelCase")]
pub async fn route_check_run(
    db: State<'_, Arc<Db>>,
    store: State<'_, Arc<ChartStore>>,
    route_id: i64,
    safety_contour_m: f64,
) -> Result<RouteCheckState, String> {
    let db = Arc::clone(&db);
    let identity = active_chart_identity(&store);
    let state = run_route_check(&db, route_id, safety_contour_m, &identity)?;
    if let Some(scan) = &state.scan {
        log::info!(
            "route-check: route {route_id} — {} finding(s) (critical {}, warning {}, info {}), phase {}, {} acknowledgement(s) cleared, chart screen stale {}",
            scan.counts.total,
            scan.counts.critical,
            scan.counts.warning,
            scan.counts.info,
            scan.phase,
            scan.counts.cleared_acks,
            scan.chart_scan_stale
        );
    }
    Ok(state)
}

/// Runs the Phase 4b chart-backed screen (depth, contours and hazards) on top of the 4a check and
/// answers with the persisted snapshot.
///
/// The scan reads the archive snapshot and its tiles (blocking file I/O), so it runs inside
/// `spawn_blocking`.  `safetyContourM` is bounded here, never trusted from the webview.
#[tauri::command(rename_all = "camelCase")]
pub async fn route_check_run_chart(
    db: State<'_, Arc<Db>>,
    store: State<'_, Arc<ChartStore>>,
    route_id: i64,
    safety_contour_m: f64,
) -> Result<RouteCheckState, String> {
    let db = Arc::clone(&db);
    let store = Arc::clone(&store);
    let task = tauri::async_runtime::spawn_blocking(move || {
        run_chart_check(&db, &store, route_id, safety_contour_m)
    });
    let state = task
        .await
        .map_err(|err| format!("the chart scan could not be run ({err})"))??;
    if let Some(scan) = &state.scan {
        log::info!(
            "route-check: route {route_id} chart scan — {} finding(s) (critical {}, warning {}, info {}), archive \"{}\", {} acknowledgement(s) cleared",
            scan.counts.total,
            scan.counts.critical,
            scan.counts.warning,
            scan.counts.info,
            scan.archive_id,
            scan.counts.cleared_acks
        );
    }
    Ok(state)
}

/// Acknowledges one finding by key, with an optional note — the key must exist in the current scan.
#[tauri::command(rename_all = "camelCase")]
pub async fn route_check_ack(
    db: State<'_, Arc<Db>>,
    store: State<'_, Arc<ChartStore>>,
    route_id: i64,
    key: String,
    note: String,
) -> Result<RouteCheckState, String> {
    let db = Arc::clone(&db);
    let identity = active_chart_identity(&store);
    let state = acknowledge_finding(&db, route_id, &key, &note, &identity)?;
    // The note is an operator record: the log names the finding, never the note's text.
    log::info!("route-check: acknowledged {key} on route {route_id}");
    Ok(state)
}

/// Removes one acknowledgement by key (idempotent — an absent key is not an error).
#[tauri::command(rename_all = "camelCase")]
pub async fn route_check_unack(
    db: State<'_, Arc<Db>>,
    store: State<'_, Arc<ChartStore>>,
    route_id: i64,
    key: String,
) -> Result<RouteCheckState, String> {
    let db = Arc::clone(&db);
    let identity = active_chart_identity(&store);
    let state = unacknowledge_finding(&db, route_id, &key, &identity)?;
    log::info!("route-check: un-acknowledged {key} on route {route_id}");
    Ok(state)
}

/// The current route-check settings (minimum UKC, the corridor XTD fallback and the six category
/// toggles).
#[tauri::command]
pub async fn route_check_get_settings(
    db: State<'_, Arc<Db>>,
) -> Result<RouteCheckSettings, String> {
    let db = Arc::clone(&db);
    load_settings(&db)
}

/// Validates and saves the two check criteria and the six category toggles, and answers with the
/// row that was stored.
#[tauri::command(rename_all = "camelCase")]
pub async fn route_check_save_settings(
    db: State<'_, Arc<Db>>,
    min_ukc_m: f64,
    default_xtd_nm: f64,
    categories: RouteCheckCategories,
) -> Result<RouteCheckSettings, String> {
    let db = Arc::clone(&db);
    let stored = save_settings(&db, min_ukc_m, default_xtd_nm, categories)?;
    log::info!(
        "route-check: settings saved — min UKC {} m, default XTD {} nm (epoch {})",
        stored.min_ukc_m,
        stored.default_xtd_nm,
        stored.updated_epoch_secs
    );
    Ok(stored)
}





#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;
    use std::time::SystemTime;

    use crate::route::{create_route, replace_route_waypoints, RouteDraft, RouteWaypointInput};
    use crate::vessel::{write_vessel_info, VesselInfo};

    struct Scratch(PathBuf);

    impl Scratch {
        fn new(label: &str) -> Self {
            let unique = SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .map(|elapsed| elapsed.as_nanos())
                .unwrap_or(0);
            let path = std::env::temp_dir().join(format!("rp-route-check-{label}-{unique}"));
            fs::create_dir_all(&path).expect("scratch directory");
            Self(path)
        }

        fn path(&self) -> &std::path::Path {
            &self.0
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    /// The archive identity a test passes: an archive id, a decode token and the `~none` datum part
    /// the store produces for an archive that states no datum.  A test that cares about the datum
    /// part builds the `ChartIdentity` itself.
    fn identity(archive_id: &str, format: &str) -> ChartIdentity {
        ChartIdentity {
            archive_id: archive_id.to_string(),
            format: format.to_string(),
            datum: datum_token("", crate::chart::DATUM_NONE),
        }
    }

    fn draft(name: &str, speed: Option<f64>) -> RouteDraft {
        RouteDraft {
            name: name.to_string(),
            default_calc_method: "great_circle".to_string(),
            default_wp_symbol: "wp_circle".to_string(),
            planned_speed_kn: speed,
            departure_tz: String::new(),
            is_template: false,
            notes: String::new(),
        }
    }

    fn waypoint(name: &str, lat: f64, lon: f64) -> RouteWaypointInput {
        RouteWaypointInput {
            name: name.to_string(),
            lat,
            lon,
            xtd_port_nm: Some(0.5),
            xtd_stbd_nm: Some(0.5),
            ..Default::default()
        }
    }

    /// A route with two ~60 nm legs-related fixed points and a corridor on the leg's target.
    fn seeded_route(db: &Db, speed: Option<f64>, leg_speed: Option<f64>) -> i64 {
        let route = create_route(db, &draft("Passage", speed)).expect("create route");
        let mut target = waypoint("End", 1.0, 0.0);
        target.leg_speed_kn = leg_speed;
        replace_route_waypoints(db, route.id, vec![waypoint("Start", 0.0, 0.0), target])
            .expect("replace waypoints");
        route.id
    }

    #[test]
    fn a_scan_records_the_phase_note_and_the_criteria() {
        let scratch = Scratch::new("criteria");
        let db = Db::open(scratch.path()).expect("open");
        let id = seeded_route(&db, Some(12.0), None);
        write_vessel_info(
            &db,
            &VesselInfo {
                name: "MV Example".to_string(),
                deep_draft_m: Some(6.4),
                ..VesselInfo::default()
            },
        )
        .expect("seed vessel");

        let state = run_route_check(&db, id, 10.0, &identity("", "")).expect("run");
        let scan = state.scan.expect("a scan");
        assert_eq!(scan.route_id, id);
        assert_eq!(scan.phase, "geometry");
        assert!(scan.scanned_epoch_secs > 1_600_000_000);
        assert_eq!(scan.criteria.draft_m, Some(6.4));
        assert_eq!(scan.criteria.min_ukc_m, 0.6);
        assert_eq!(scan.criteria.safety_contour_m, 10.0);
        assert_eq!(scan.criteria.default_xtd_nm, 0.5);
        assert_eq!(scan.criteria.calc_method, "great_circle");
        assert_eq!(scan.criteria.rule_set_version, RULE_SET_VERSION);
        assert_eq!(scan.notes, vec![PHASE_4A_NOTE.to_string()]);
        // The route's leg speed was unset but the route default (12 kn) is usable; every XTD side
        // is stated — nothing to report.
        assert_eq!(scan.findings, Vec::new());
        assert_eq!(scan.counts.total, 0);
        assert_eq!(scan.counts.cleared_acks, 0);
        // A second read answers the same stored snapshot.
        let again = load_route_check(&db, id, &identity("", "")).expect("load");
        assert_eq!(again.scan.expect("a scan").findings, scan.findings);
    }

    #[test]
    fn the_draft_criterion_stays_null_when_no_vessel_draft_is_recorded() {
        let scratch = Scratch::new("nodraft");
        let db = Db::open(scratch.path()).expect("open");
        let id = seeded_route(&db, Some(12.0), None);
        let state = run_route_check(&db, id, 10.0, &identity("", "")).expect("run");
        assert_eq!(state.scan.expect("a scan").criteria.draft_m, None);
    }


    #[test]
    fn an_ack_survives_a_rescan_and_clears_when_the_finding_resolves() {
        let scratch = Scratch::new("lifecycle");
        let db = Db::open(scratch.path()).expect("open");
        // No route speed and no leg override → the leg has no speed: one warning.
        let id = seeded_route(&db, None, None);
        let checked = run_route_check(&db, id, 10.0, &identity("", "")).expect("run");
        let scan = checked.scan.expect("a scan");
        assert_eq!(scan.counts.total, 1);
        assert_eq!(scan.counts.warning, 1);
        assert_eq!(scan.counts.unresolved, 1);
        assert_eq!(scan.findings[0].key, "v1:1:speed-unset:leg:0");
        assert!(!scan.findings[0].acknowledged);

        // Acknowledge it with a trimmed note.
        let acked = acknowledge_finding(&db, id, "v1:1:speed-unset:leg:0", "  Known: engine trial  ", &identity("", "")).expect("ack");
        let scan = acked.scan.expect("a scan");
        assert!(scan.findings[0].acknowledged);
        assert_eq!(scan.findings[0].ack_note, "Known: engine trial");
        assert!(scan.findings[0].ack_epoch_secs > 1_600_000_000);
        assert_eq!(scan.counts.acknowledged, 1);
        assert_eq!(scan.counts.unresolved, 0);

        // A rescan with nothing changed keeps the finding AND its acknowledgement.
        let rescanned = run_route_check(&db, id, 10.0, &identity("", "")).expect("rescan");
        let scan = rescanned.scan.expect("a scan");
        assert_eq!(scan.counts.cleared_acks, 0);
        assert!(scan.findings[0].acknowledged);
        assert_eq!(scan.findings[0].ack_note, "Known: engine trial");

        // Fix the route (state the leg speed) → the finding is gone and the ack is pruned in the
        // same transaction.
        let detail = route::load_route_detail(&db, id).expect("detail").expect("a route");
        let target = RouteWaypointInput {
            name: detail.waypoints[1].name.clone(),
            lat: detail.waypoints[1].lat,
            lon: detail.waypoints[1].lon,
            leg_speed_kn: Some(12.0),
            xtd_port_nm: detail.waypoints[1].xtd_port_nm,
            xtd_stbd_nm: detail.waypoints[1].xtd_stbd_nm,
            ..Default::default()
        };
        replace_route_waypoints(&db, id, vec![waypoint("Start", 0.0, 0.0), target])
            .expect("fix waypoints");
        let fixed = run_route_check(&db, id, 10.0, &identity("", "")).expect("run after fix");
        let scan = fixed.scan.expect("a scan");
        assert_eq!(scan.findings, Vec::new());
        assert_eq!(scan.counts.total, 0);
        assert_eq!(scan.counts.cleared_acks, 1, "the resolved finding's ack must be pruned");
        let acks: i64 = db
            .with_conn("count acks", |conn| -> rusqlite::Result<i64> {
                conn.query_row(
                    "SELECT COUNT(*) FROM route_check_acks WHERE route_id = ?1",
                    params![id],
                    |row| row.get(0),
                )
            })
            .expect("count");
        assert_eq!(acks, 0);
    }

    #[test]
    fn an_unknown_key_is_refused_and_the_note_is_bounded() {
        let scratch = Scratch::new("refusal");
        let db = Db::open(scratch.path()).expect("open");
        let id = seeded_route(&db, None, None);
        // Before any scan the scan does not exist yet.
        let early = acknowledge_finding(&db, id, "v1:1:speed-unset:leg:0", "", &identity("", "")).expect_err("no scan yet");
        assert!(early.contains("has no route-check result yet"), "{early}");
        run_route_check(&db, id, 10.0, &identity("", "")).expect("run");

        let unknown = acknowledge_finding(&db, id, "v1:1:made-up:route", "", &identity("", "")).expect_err("unknown key");
        assert!(unknown.contains("is not in the current route-check result"), "{unknown}");
        let blank = acknowledge_finding(&db, id, "   ", "", &identity("", "")).expect_err("blank key");
        assert!(blank.contains("finding key is required"), "{blank}");

        let long = acknowledge_finding(&db, id, "v1:1:speed-unset:leg:0", &"x".repeat(501), &identity("", ""))
            .expect_err("long note");
        assert!(long.contains("limit is 500"), "{long}");

        let acked = acknowledge_finding(&db, id, "v1:1:speed-unset:leg:0", "", &identity("", "")).expect("ack without a note");
        assert_eq!(acked.scan.expect("scan").findings[0].ack_note, "");
    }

    #[test]
    fn unacknowledge_removes_the_ack_and_is_idempotent() {
        let scratch = Scratch::new("unack");
        let db = Db::open(scratch.path()).expect("open");
        let id = seeded_route(&db, None, None);
        run_route_check(&db, id, 10.0, &identity("", "")).expect("run");
        acknowledge_finding(&db, id, "v1:1:speed-unset:leg:0", "note", &identity("", "")).expect("ack");
        let cleared = unacknowledge_finding(&db, id, "v1:1:speed-unset:leg:0", &identity("", "")).expect("unack");
        let scan = cleared.scan.expect("scan");
        assert!(!scan.findings[0].acknowledged);
        assert_eq!(scan.counts.acknowledged, 0);
        assert_eq!(scan.counts.unresolved, 1);
        // A second unacknowledge (nothing left) is not an error.
        let again = unacknowledge_finding(&db, id, "v1:1:speed-unset:leg:0", &identity("", "")).expect("idempotent");
        assert_eq!(again.scan.expect("scan").counts.total, 1);
    }


    #[test]
    fn settings_round_trip_and_bounds_are_refused() {
        let scratch = Scratch::new("settings");
        let db = Db::open(scratch.path()).expect("open");
        let defaults = load_settings(&db).expect("seeded settings");
        assert_eq!(defaults.min_ukc_m, 0.6);
        assert_eq!(defaults.default_xtd_nm, 0.5);

        let stored = save_settings(&db, 1.25, 0.8, RouteCheckCategories::default()).expect("save");
        assert_eq!(stored.min_ukc_m, 1.25);
        assert_eq!(stored.default_xtd_nm, 0.8);
        assert!(stored.updated_epoch_secs > 1_600_000_000);
        assert_eq!(load_settings(&db).expect("reload"), stored);

        // One row only — the save is an UPSERT on the singleton.
        let rows: i64 = db
            .with_conn("count settings", |conn| -> rusqlite::Result<i64> {
                conn.query_row("SELECT COUNT(*) FROM route_check_settings", [], |row| row.get(0))
            })
            .expect("count");
        assert_eq!(rows, 1);

        // Out-of-range and non-finite criteria are refused by name.
        for (ukc, xtd, needle) in [
            (-0.1, 0.5, "minimum UKC"),
            (50.1, 0.5, "minimum UKC"),
            (0.6, -1.0, "default XTD"),
            (0.6, 100.1, "default XTD"),
            (f64::NAN, 0.5, "minimum UKC"),
            (0.6, f64::INFINITY, "default XTD"),
        ] {
            let refused = save_settings(&db, ukc, xtd, RouteCheckCategories::default()).expect_err("out-of-range criteria");
            assert!(refused.contains(needle), "{refused}");
        }
        // The refused saves never touched the stored row.
        assert_eq!(load_settings(&db).expect("reload").min_ukc_m, 1.25);

        // The safety contour argument of a scan is bounded the same way.
        let id = seeded_route(&db, Some(12.0), None);
        let refused = run_route_check(&db, id, 500.1, &identity("", "")).expect_err("out-of-range contour");
        assert!(refused.contains("safety contour"), "{refused}");
        let refused = run_route_check(&db, id, f64::NAN, &identity("", "")).expect_err("non-finite contour");
        assert!(refused.contains("safety contour"), "{refused}");
        // The default XTD saved above is what the scan records AND applies.
        let state = run_route_check(&db, id, 10.0, &identity("", "")).expect("run");
        let scan = state.scan.expect("a scan");
        assert_eq!(scan.criteria.default_xtd_nm, 0.8);
        assert_eq!(scan.criteria.min_ukc_m, 1.25);
    }

    #[test]
    fn a_missing_route_is_refused_and_a_never_scanned_route_reads_null() {
        let scratch = Scratch::new("missing");
        let db = Db::open(scratch.path()).expect("open");
        let refused = run_route_check(&db, 999, 10.0, &identity("", "")).expect_err("no such route");
        assert!(refused.contains("route 999 does not exist"), "{refused}");

        // A route with no stored scan answers `scan: null` plus the live settings — never an
        // empty success.
        let id = seeded_route(&db, Some(12.0), None);
        let state = load_route_check(&db, id, &identity("", "")).expect("load");
        assert!(state.scan.is_none());
        assert_eq!(state.settings.min_ukc_m, 0.6);
    }

    /* -------------------------------------------------------------------- Phase 4b -- */

    /// A z0 MVT tile carrying one sounding at `lat` on the 0° meridian.
    fn sounding_tile(depth_m: f64, lat: f64) -> Vec<u8> {
        use crate::mvt::tests as enc;
        let extent = 4096f64;
        let px = (extent * 0.5) as i32;
        let radians = lat.to_radians();
        let py = ((1.0
            - (radians.tan() + 1.0 / radians.cos()).ln() / std::f64::consts::PI)
            / 2.0
            * extent)
            .round() as i32;
        let feature = enc::feature(1, &[0, 0], &enc::move_to(&[(px, py)]));
        let layer = enc::layer(
            "soundg",
            extent as u32,
            &["DEPTH"],
            &[enc::double_value(depth_m)],
            &[feature],
        );
        enc::tile(&[layer])
    }

    /// A chart store over `db` with a one-tile MVT fixture archive activated: the fixture's header
    /// covers z0–2 around (0, 0) with bounds ±1°, and its z0 tile carries one 6.0 m sounding at
    /// lat 0.25° — inside `seeded_route`'s 60 nm corridor.
    fn store_with_chart(db: Arc<Db>, scratch: &Scratch) -> (ChartStore, String) {
        use crate::chart::tests::{write_fixture, CENTRE_TILE, METADATA};
        use pmtiles::TileType;

        let store = ChartStore::open(scratch.path().join("charts"), Arc::clone(&db));
        let path = scratch.path().join("fixture.pmtiles");
        let tile = sounding_tile(6.0, 0.25);
        write_fixture(
            &path,
            TileType::Mvt,
            METADATA,
            &[(0, 0, 0, &tile), (1, 1, 1, CENTRE_TILE)],
            None,
        );
        let info = store
            .activate_external(&path)
            .expect("the fixture chart activates");
        (store, info.archive_id)
    }

    fn seed_draft(db: &Db) {
        write_vessel_info(
            db,
            &VesselInfo {
                name: "MV Example".to_string(),
                deep_draft_m: Some(6.4),
                ..VesselInfo::default()
            },
        )
        .expect("seed vessel");
    }

    #[test]
    fn a_chart_scan_persists_its_fingerprint_and_survives_a_matching_rescan() {
        let scratch = Scratch::new("chart-keep");
        let db = Arc::new(Db::open(scratch.path()).expect("open"));
        let (store, archive_id) = store_with_chart(Arc::clone(&db), &scratch);
        let id = seeded_route(&db, Some(12.0), None);
        seed_draft(&db);

        let state = run_chart_check(&db, &store, id, 10.0).expect("chart scan");
        let scan = state.scan.expect("a scan");
        assert_eq!(scan.phase, "geometry+chart");
        assert_eq!(scan.archive_id, archive_id);
        assert!(!scan.chart_scan_stale);
        assert!(!scan.chart_scan_fingerprint.is_empty());
        assert_eq!(
            scan.findings
                .iter()
                .filter(|f| f.code == "depth-below-keel")
                .count(),
            1,
            "{:?}",
            scan.findings.iter().map(|f| &f.code).collect::<Vec<_>>()
        );
        let depth = scan
            .findings
            .iter()
            .find(|f| f.code == "depth-below-keel")
            .expect("a depth finding");
        assert!(
            depth.key.starts_with("v1:1:depth-below-keel:leg:0@"),
            "{}",
            depth.key
        );
        assert_eq!(depth.severity, "critical");
        assert!(scan.notes[0].contains("not a clearance"), "{:?}", scan.notes);
        assert!(
            scan.notes
                .iter()
                .any(|note| note.contains("Chart \"Test chart\" (mvt)")),
            "{:?}",
            scan.notes
        );
        let key = depth.key.clone();

        // Acknowledge the chart finding, then run an unchanged 4a rescan: the chart screen is KEPT
        // (phase stays geometry+chart) and the acknowledgement survives.
        let acked = acknowledge_finding(&db, id, &key, "shoal noted", &identity(&archive_id, "mvt")).expect("ack");
        assert!(acked
            .scan
            .expect("a scan")
            .findings
            .iter()
            .any(|f| f.key == key && f.acknowledged));
        let rescanned = run_route_check(&db, id, 10.0, &identity(&archive_id, "mvt")).expect("rescan");
        let scan = rescanned.scan.expect("a scan");
        assert_eq!(scan.phase, "geometry+chart");
        assert_eq!(scan.counts.cleared_acks, 0);
        assert!(!scan.chart_scan_stale);
        assert!(scan
            .findings
            .iter()
            .any(|f| f.key == key && f.acknowledged && f.ack_note == "shoal noted"));
    }

    #[test]
    fn a_route_edit_drops_the_chart_findings_and_their_acks_and_flags_the_scan_stale() {
        let scratch = Scratch::new("chart-stale");
        let db = Arc::new(Db::open(scratch.path()).expect("open"));
        let (store, archive_id) = store_with_chart(Arc::clone(&db), &scratch);
        let id = seeded_route(&db, Some(12.0), None);
        seed_draft(&db);

        let scan = run_chart_check(&db, &store, id, 10.0)
            .expect("chart scan")
            .scan
            .expect("a scan");
        let key = scan
            .findings
            .iter()
            .find(|f| f.code == "depth-below-keel")
            .expect("a depth finding")
            .key
            .clone();
        acknowledge_finding(&db, id, &key, "note", &identity(&archive_id, "mvt")).expect("ack");

        // Move the target waypoint: the route fingerprint changes, so the stored chart screen no
        // longer matches.
        let detail = route::load_route_detail(&db, id)
            .expect("detail")
            .expect("a route");
        let target = RouteWaypointInput {
            name: detail.waypoints[1].name.clone(),
            lat: 0.9,
            lon: detail.waypoints[1].lon,
            leg_speed_kn: detail.waypoints[1].leg_speed_kn,
            xtd_port_nm: detail.waypoints[1].xtd_port_nm,
            xtd_stbd_nm: detail.waypoints[1].xtd_stbd_nm,
            ..Default::default()
        };
        replace_route_waypoints(&db, id, vec![waypoint("Start", 0.0, 0.0), target]).expect("edit");

        let rescanned = run_route_check(&db, id, 10.0, &identity(&archive_id, "mvt")).expect("rescan");
        let scan = rescanned.scan.expect("a scan");
        assert_eq!(scan.phase, "geometry");
        assert!(scan.chart_scan_stale, "the dropped chart screen is flagged stale");
        assert_eq!(scan.chart_scan_fingerprint, "");
        assert_eq!(scan.archive_id, "");
        assert!(
            !scan.findings.iter().any(|f| is_chart_code(&f.code)),
            "{:?}",
            scan.findings.iter().map(|f| &f.code).collect::<Vec<_>>()
        );
        assert_eq!(
            scan.counts.cleared_acks, 1,
            "the dropped chart finding's ack is pruned in the same transaction"
        );
        let acks: i64 = db
            .with_conn("count acks", |conn| -> rusqlite::Result<i64> {
                conn.query_row(
                    "SELECT COUNT(*) FROM route_check_acks WHERE route_id = ?1",
                    params![id],
                    |row| row.get(0),
                )
            })
            .expect("count");
        assert_eq!(acks, 0);
        assert_eq!(scan.notes, vec![PHASE_4A_NOTE.to_string()]);

        // Re-running the chart scan publishes a fresh, unacknowledged finding and clears the flag.
        let scan = run_chart_check(&db, &store, id, 10.0)
            .expect("chart scan again")
            .scan
            .expect("a scan");
        assert_eq!(scan.phase, "geometry+chart");
        assert!(!scan.chart_scan_stale);
        let depth = scan
            .findings
            .iter()
            .find(|f| f.code == "depth-below-keel")
            .expect("the shoal is still in the corridor");
        assert!(!depth.acknowledged, "a returning hazard is a fresh finding");
    }

    #[test]
    fn an_archive_swap_marks_a_stored_chart_screen_stale_and_its_keys_unacknowledgeable() {
        let scratch = Scratch::new("chart-swap");
        let db = Arc::new(Db::open(scratch.path()).expect("open"));
        let (store, archive_id) = store_with_chart(Arc::clone(&db), &scratch);
        let id = seeded_route(&db, Some(12.0), None);
        seed_draft(&db);
        let scan = run_chart_check(&db, &store, id, 10.0)
            .expect("chart scan")
            .scan
            .expect("a scan");
        let key = scan
            .findings
            .iter()
            .find(|f| f.code == "depth-below-keel")
            .expect("a depth finding")
            .key
            .clone();

        // The same archive active: the stored chart screen is current.
        let same = load_route_check(&db, id, &identity(&archive_id, "mvt"))
            .expect("load")
            .scan
            .expect("a scan");
        assert!(!same.chart_scan_stale);
        assert!(same.findings.iter().any(|f| f.key == key));

        // Another archive active: the chart findings are hidden, the scan reads as stale and the
        // hidden key cannot be acknowledged.
        let swapped = load_route_check(&db, id, &identity("anotherarchive000", "mvt"))
            .expect("load")
            .scan
            .expect("a scan");
        assert!(swapped.chart_scan_stale);
        assert_eq!(swapped.phase, "geometry");
        assert_eq!(swapped.chart_scan_fingerprint, "");
        assert!(!swapped.findings.iter().any(|f| f.key == key));
        let refused = acknowledge_finding(&db, id, &key, "", &identity("anotherarchive000", "mvt"))
            .expect_err("a stale chart key");
        assert!(
            refused.contains("is not in the current route-check result"),
            "{refused}"
        );
    }

    #[test]
    fn changed_criteria_or_vessel_draft_marks_a_stored_chart_screen_stale() {
        let scratch = Scratch::new("chart-criteria-stale");
        let db = Arc::new(Db::open(scratch.path()).expect("open"));
        let (store, archive_id) = store_with_chart(Arc::clone(&db), &scratch);
        let id = seeded_route(&db, Some(12.0), None);
        seed_draft(&db);

        let scan = run_chart_check(&db, &store, id, 10.0)
            .expect("chart scan")
            .scan
            .expect("a scan");
        let key = scan
            .findings
            .iter()
            .find(|f| f.code == "depth-below-keel")
            .expect("a depth finding")
            .key
            .clone();

        // A changed UKC criterion is part of the 9-part fingerprint: the stored screen is stale
        // immediately, without waiting for a separate 4a rescan to notice.
        save_settings(&db, 1.25, 0.5, RouteCheckCategories::default()).expect("save settings");
        let view = load_route_check(&db, id, &identity(&archive_id, "mvt"))
            .expect("load")
            .scan
            .expect("a scan");
        assert!(view.chart_scan_stale);
        assert_eq!(view.phase, "geometry");
        assert!(!view.findings.iter().any(|f| f.key == key));
        assert!(acknowledge_finding(&db, id, &key, "", &identity(&archive_id, "mvt")).is_err());

        // Re-scan under the new criteria, then change the vessel draft: that too changes the
        // current fingerprint at load time.
        let scan = run_chart_check(&db, &store, id, 10.0)
            .expect("chart scan")
            .scan
            .expect("a scan");
        let key = scan
            .findings
            .iter()
            .find(|f| f.code == "depth-below-keel")
            .expect("a depth finding")
            .key
            .clone();
        write_vessel_info(
            &db,
            &VesselInfo {
                name: "MV Example".to_string(),
                deep_draft_m: Some(7.5),
                ..VesselInfo::default()
            },
        )
        .expect("change draft");
        let view = load_route_check(&db, id, &identity(&archive_id, "mvt"))
            .expect("load")
            .scan
            .expect("a scan");
        assert!(view.chart_scan_stale);
        assert!(!view.findings.iter().any(|f| f.key == key));
    }

    #[test]
    fn the_chart_fingerprint_covers_route_criteria_and_archive() {
        let scratch = Scratch::new("fingerprint");
        let db = Db::open(scratch.path()).expect("open");
        let id = seeded_route(&db, Some(12.0), None);
        let detail = route::load_route_detail(&db, id)
            .expect("detail")
            .expect("a route");
        let criteria = RouteCheckCriteria {
            draft_m: Some(6.4),
            min_ukc_m: 0.6,
            safety_contour_m: 10.0,
            default_xtd_nm: 0.5,
            calc_method: "great_circle".to_string(),
            rule_set_version: RULE_SET_VERSION,
        };
        let categories = RouteCheckCategories::default();
        let base = chart_fingerprint(&detail.route, &detail.waypoints, &identity("archive-a", "mvt"), &criteria, &categories);
        assert_eq!(
            base,
            chart_fingerprint(&detail.route, &detail.waypoints, &identity("archive-a", "mvt"), &criteria, &categories),
            "deterministic"
        );
        assert_ne!(
            base,
            chart_fingerprint(&detail.route, &detail.waypoints, &identity("archive-b", "mvt"), &criteria, &categories),
            "an archive swap changes the fingerprint"
        );
        assert_ne!(
            base,
            chart_fingerprint(&detail.route, &detail.waypoints, &identity("archive-a", "mlt-d1"), &criteria, &categories),
            "the decode format distinguishes an MVT screen from an MLT screen"
        );
        let mut shallower = criteria.clone();
        shallower.draft_m = Some(5.0);
        assert_ne!(
            base,
            chart_fingerprint(&detail.route, &detail.waypoints, &identity("archive-a", "mvt"), &shallower, &categories),
            "a draft change changes the fingerprint"
        );
        let mut wider = criteria.clone();
        wider.min_ukc_m = 1.0;
        assert_ne!(
            base,
            chart_fingerprint(&detail.route, &detail.waypoints, &identity("archive-a", "mvt"), &wider, &categories)
        );
        let mut other_route = detail.route.clone();
        other_route.planned_speed_kn = Some(14.0);
        assert_ne!(
            base,
            chart_fingerprint(&other_route, &detail.waypoints, &identity("archive-a", "mvt"), &criteria, &categories),
            "a route edit changes the fingerprint"
        );
        // The sounding datum — its value AND its provenance — is part of the fingerprint: an
        // inferred neighbour appearing, or an operator note replacing it, marks a stored screen
        // stale at once.
        let inferred = ChartIdentity {
            archive_id: "archive-a".to_string(),
            format: "mvt".to_string(),
            datum: "Mean Low Gulf (MLG)~inferred".to_string(),
        };
        let inferred_fp = chart_fingerprint(
            &detail.route,
            &detail.waypoints,
            &inferred,
            &criteria,
            &categories,
        );
        assert_ne!(
            base, inferred_fp,
            "an inferred datum changes the fingerprint"
        );
        let manual = ChartIdentity {
            datum: "Mean Low Gulf (MLG)~manual".to_string(),
            ..inferred.clone()
        };
        assert_ne!(
            inferred_fp,
            chart_fingerprint(&detail.route, &detail.waypoints, &manual, &criteria, &categories),
            "the provenance alone distinguishes an operator note from an inferred datum"
        );
    }

    #[test]
    fn a_chart_scan_with_no_active_archive_records_the_no_archive_finding() {
        let scratch = Scratch::new("chart-none");
        let db = Arc::new(Db::open(scratch.path()).expect("open"));
        let store = ChartStore::open(scratch.path().join("charts"), Arc::clone(&db));
        let id = seeded_route(&db, Some(12.0), None);
        seed_draft(&db);
        let state = run_chart_check(&db, &store, id, 10.0).expect("chart scan");
        let scan = state.scan.expect("a scan");
        assert_eq!(scan.phase, "geometry+chart");
        assert_eq!(scan.archive_id, "");
        assert!(
            scan.findings
                .iter()
                .any(|f| f.key == "v1:1:chart-no-archive:archive:none"),
            "{:?}",
            scan.findings.iter().map(|f| &f.key).collect::<Vec<_>>()
        );
        assert!(
            scan.notes
                .iter()
                .any(|note| note.contains("No chart archive is active")),
            "{:?}",
            scan.notes
        );
        assert!(scan.notes[0].contains("not a clearance"), "{:?}", scan.notes);
    }

    #[test]
    fn disabled_categories_are_recorded_in_the_notes_and_invalidate_a_stored_chart_scan() {
        let scratch = Scratch::new("chart-categories");
        let db = Arc::new(Db::open(scratch.path()).expect("open"));
        let (store, archive_id) = store_with_chart(Arc::clone(&db), &scratch);
        // No planned speed and no leg overrides: the route trips the Speeds category.
        let id = seeded_route(&db, None, None);
        seed_draft(&db);

        // Everything on: both findings are raised, the shoal is acknowledged, no "Not checked" note.
        let scan = run_chart_check(&db, &store, id, 10.0)
            .expect("chart scan")
            .scan
            .expect("a scan");
        assert!(scan.findings.iter().any(|f| f.code == "speed-unset"));
        let shoal = scan
            .findings
            .iter()
            .find(|f| f.code == "depth-below-keel")
            .expect("a depth finding")
            .key
            .clone();
        assert!(
            !scan.notes.iter().any(|note| note.starts_with("Not checked:")),
            "{:?}",
            scan.notes
        );
        acknowledge_finding(&db, id, &shoal, "checked", &identity(&archive_id, "mvt")).expect("ack");

        // Toggle Depths off: the mask is part of the chart fingerprint, so the stored chart screen
        // reads stale AT ONCE (before any rescan) and its 4b findings are hidden.
        let depths_off = RouteCheckCategories {
            depths: false,
            ..Default::default()
        };
        save_settings(&db, 0.6, 0.5, depths_off).expect("save categories");
        assert_eq!(
            load_settings(&db).expect("reload").categories,
            depths_off
        );
        let view = load_route_check(&db, id, &identity(&archive_id, "mvt"))
            .expect("load")
            .scan
            .expect("a scan");
        assert!(view.chart_scan_stale);
        assert!(!view
            .findings
            .iter()
            .any(|f| f.code == "depth-below-keel"));
        // The stale chart key can no longer be acknowledged.
        assert!(acknowledge_finding(&db, id, &shoal, "", &identity(&archive_id, "mvt")).is_err());

        // The automatic 4a rescan persists the drop, prunes the chart ack and records the category
        // that was not checked.
        let rescanned = run_route_check(&db, id, 10.0, &identity(&archive_id, "mvt"))
            .expect("rescan")
            .scan
            .expect("a scan");
        assert_eq!(rescanned.phase, "geometry");
        assert!(rescanned.chart_scan_stale);
        assert_eq!(rescanned.counts.cleared_acks, 1);
        assert!(!rescanned
            .findings
            .iter()
            .any(|f| f.code == "depth-below-keel"));
        assert!(rescanned.findings.iter().any(|f| f.code == "speed-unset"));
        let unchecked_depths =
            "Not checked: Depths & Contours — switched off in the Route Check category toggles.";
        assert!(
            rescanned.notes.iter().any(|note| note == unchecked_depths),
            "{:?}",
            rescanned.notes
        );

        // A fresh chart scan under the new mask raises no depth finding, keeps the speed finding and
        // records the note again.
        let scan = run_chart_check(&db, &store, id, 10.0)
            .expect("chart scan")
            .scan
            .expect("a scan");
        assert_eq!(scan.phase, "geometry+chart");
        assert!(!scan.chart_scan_stale);
        assert!(!scan.findings.iter().any(|f| f.code == "depth-below-keel"));
        assert!(scan.findings.iter().any(|f| f.code == "speed-unset"));
        assert!(
            scan.notes.iter().any(|note| note == unchecked_depths),
            "{:?}",
            scan.notes
        );

        // Speeds off instead: the speed finding disappears, the depth finding comes back — and the
        // note names Speeds.
        save_settings(
            &db,
            0.6,
            0.5,
            RouteCheckCategories {
                speeds: false,
                ..Default::default()
            },
        )
        .expect("save categories");
        let scan = run_chart_check(&db, &store, id, 10.0)
            .expect("chart scan")
            .scan
            .expect("a scan");
        assert!(
            !scan.findings.iter().any(|f| f.code == "speed-unset"),
            "{:?}",
            scan.findings.iter().map(|f| &f.code).collect::<Vec<_>>()
        );
        assert!(scan.findings.iter().any(|f| f.code == "depth-below-keel"));
        assert!(
            scan.notes.iter().any(|note| note
                == "Not checked: Speeds — switched off in the Route Check category toggles."),
            "{:?}",
            scan.notes
        );
    }
}





