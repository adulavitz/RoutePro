// src-tauri/src/route.rs
// The route: the reusable planning product — defaults and an ordered waypoint list (V013).
//
// A route is mutable and duplicable and is never an audit record: a voyage REFERENCES one
// (`route_id`, ON DELETE RESTRICT) and compares a fingerprint of it to notice a change.  The
// validators and bounds here are the shared vocabulary for the whole routing domain — `voyage.rs`
// imports them for the dossier fields (text, time zones, drafts) so both tables refuse the same
// values with the same sentences.
//
// Rule 11 owns the shape: records live in SQLite, the webview receives records and never
// statements; Rule 3 the clock: timestamps are stamped here.  Every write answers with the rows
// read back.

use std::sync::Arc;

use rusqlite::{params, Connection, OptionalExtension, Row, TransactionBehavior};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::db::Db;
use crate::settings::get_current_epoch_secs;

/// The leg-calculation vocabulary — mirrored by the schema CHECK and `VoyageCalcMethod` in
/// `src/types.ts`.
pub(crate) const CALC_METHODS: [&str; 3] = ["mercator", "great_circle", "composite_gc"];

/// Longest a single identity field (route / waypoint name, port, chart reference) may be.
pub(crate) const MAX_FIELD_CHARS: usize = 120;

/// Notes are free text, so they get room — but still a bound.
pub(crate) const MAX_NOTES_CHARS: usize = 4_000;

/// The widest a planned or per-leg speed may be, in knots.  Zero is refused outright: it would
/// divide an elapsed time by nothing.
pub(crate) const MAX_SPEED_KN: f64 = 60.0;

/// The widest an XTD or turn radius may be, in nautical miles.
pub(crate) const MAX_CLEARANCE_NM: f64 = 1_000.0;

/// The most waypoints one route may carry.
pub(crate) const MAX_WAYPOINTS: usize = 1_000;

/// Longest an IANA time-zone identifier may be (`America/Argentina/Buenos_Aires` is 32).
pub(crate) const MAX_TZ_CHARS: usize = 64;

/// Longest a waypoint-symbol id may be.
pub(crate) const MAX_SYMBOL_CHARS: usize = 64;

/// The deepest a draft may be, in metres (twice the deepest ship ever afloat).
pub(crate) const MAX_DRAFT_M: f64 = 100.0;

/// Refuses a speed that is not a finite number in `(0, 60]` knots; `None` is "not stated".
pub(crate) fn bounded_speed(label: &str, value: Option<f64>) -> Result<Option<f64>, String> {
    let Some(value) = value else {
        return Ok(None);
    };
    if !value.is_finite() {
        return Err(format!("the {label} must be a number"));
    }
    if value <= 0.0 {
        return Err(format!(
            "the {label} must be greater than 0 (read {value}) — a zero speed has no arrival time"
        ));
    }
    if value > MAX_SPEED_KN {
        return Err(format!(
            "the {label} is {value} kn; the limit is {MAX_SPEED_KN}"
        ));
    }
    Ok(Some(value))
}

/// Refuses a clearance distance that is not a finite number in `[0, 1000]` nm; `None` is unstated.
pub(crate) fn bounded_clearance_nm(label: &str, value: Option<f64>) -> Result<Option<f64>, String> {
    let Some(value) = value else {
        return Ok(None);
    };
    if !value.is_finite() {
        return Err(format!("the {label} must be a number"));
    }
    if value < 0.0 {
        return Err(format!("the {label} cannot be negative (read {value})"));
    }
    if value > MAX_CLEARANCE_NM {
        return Err(format!(
            "the {label} is {value} nm; the limit is {MAX_CLEARANCE_NM}"
        ));
    }
    Ok(Some(value))
}

/// Refuses a text field longer than `limit` characters, naming the field and the count.
pub(crate) fn bounded_text(label: &str, value: &str, limit: usize) -> Result<(), String> {
    let characters = value.chars().count();
    if characters > limit {
        return Err(format!(
            "the {label} is {characters} characters; the limit is {limit}"
        ));
    }
    Ok(())
}

/// Whether an IANA time-zone identifier has a plausible shape — empty ("not stated") or up to 64
/// characters of `A–Z a–z 0–9 _ + - /` (e.g. `Europe/Malta`, `Etc/GMT+3`).  There is no time-zone
/// database in this crate, so the identifier is shape-checked and stored verbatim.
pub(crate) fn valid_tz(value: &str) -> bool {
    value.is_empty()
        || (value.chars().count() <= MAX_TZ_CHARS
            && value
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '+' | '-' | '/')))
}

/// Refuses a draft that is not a finite number in `[0, 100]` metres; `None` is "not recorded".
pub(crate) fn bounded_draft(label: &str, value: Option<f64>) -> Result<Option<f64>, String> {
    let Some(value) = value else {
        return Ok(None);
    };
    if !value.is_finite() {
        return Err(format!("the {label} must be a number"));
    }
    if value < 0.0 {
        return Err(format!("the {label} cannot be negative (read {value})"));
    }
    if value > MAX_DRAFT_M {
        return Err(format!(
            "the {label} is {value} m; the limit is {MAX_DRAFT_M}"
        ));
    }
    Ok(Some(value))
}

/// One route — the mirror in `src/types.ts` is field-for-field (Rule 11).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Route {
    pub id: i64,
    pub name: String,
    /// `mercator` | `great_circle` | `composite_gc` (default `mercator`).
    pub default_calc_method: String,
    /// Waypoint symbol default; `''` = not stated.
    pub default_wp_symbol: String,
    /// Speed a leg without an override is calculated with; `None` = not stated.
    pub planned_speed_kn: Option<f64>,
    /// IANA identifier for the route's departure time zone; `''` = not stated.
    pub departure_tz: String,
    /// A template route is a reusable starting point, not a passage being planned.
    pub is_template: bool,
    pub notes: String,
    pub created_epoch_secs: i64,
    pub updated_epoch_secs: i64,
}

/// The editable half of a route — the input for `route_create` and `route_update`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct RouteDraft {
    pub name: String,
    pub default_calc_method: String,
    pub default_wp_symbol: String,
    pub planned_speed_kn: Option<f64>,
    pub departure_tz: String,
    pub is_template: bool,
    pub notes: String,
}

/// One row of `route_list`: the header plus the measured waypoint count.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct RouteSummary {
    pub id: i64,
    pub name: String,
    pub default_calc_method: String,
    pub default_wp_symbol: String,
    pub planned_speed_kn: Option<f64>,
    pub is_template: bool,
    /// `COUNT(*)` of the route's waypoints — measured, not assumed.
    pub waypoint_count: i64,
    pub updated_epoch_secs: i64,
}

/// One ordered route waypoint — a fix plus the optional leg overrides that shape the leg INTO it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct RouteWaypoint {
    pub id: i64,
    pub route_id: i64,
    /// 0-based position in the route's list, contiguous from 0 (assigned by Rust).
    pub seq_order: i64,
    pub name: String,
    pub lat: f64,
    pub lon: f64,
    /// Speed override for the leg ending at this waypoint; `None` = use the route default.
    pub leg_speed_kn: Option<f64>,
    pub turn_radius_nm: Option<f64>,
    pub xtd_port_nm: Option<f64>,
    pub xtd_stbd_nm: Option<f64>,
    pub chart_ref: String,
    pub notes: String,
    /// Draw the waypoint's radius circle (`turn_radius_nm`) on the chart.
    pub radius_circle: bool,
}

/// A waypoint as `route_waypoints_replace` accepts it — no `id`, no `route_id`, no `seq_order`
/// (the array position IS the order, assigned by Rust).
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct RouteWaypointInput {
    pub name: String,
    pub lat: f64,
    pub lon: f64,
    pub leg_speed_kn: Option<f64>,
    pub turn_radius_nm: Option<f64>,
    pub xtd_port_nm: Option<f64>,
    pub xtd_stbd_nm: Option<f64>,
    pub chart_ref: String,
    pub notes: String,
    #[serde(default)]
    pub radius_circle: bool,
}

/// The route plus its ordered waypoints — what `route_get` answers.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct RouteDetail {
    pub route: Route,
    pub waypoints: Vec<RouteWaypoint>,
}

impl RouteDraft {
    /// Trims every field and refuses what cannot describe a route — the trust boundary.  An
    /// empty calc method takes the schema default (`mercator`).
    pub(crate) fn normalized(self) -> Result<Self, String> {
        let mut trimmed = Self {
            name: self.name.trim().to_string(),
            default_calc_method: self.default_calc_method.trim().to_string(),
            default_wp_symbol: self.default_wp_symbol.trim().to_string(),
            planned_speed_kn: self.planned_speed_kn,
            departure_tz: self.departure_tz.trim().to_string(),
            is_template: self.is_template,
            notes: self.notes.trim().to_string(),
        };

        if trimmed.name.is_empty() {
            return Err("a route name is required".to_string());
        }
        bounded_text("route name", &trimmed.name, MAX_FIELD_CHARS)?;
        bounded_text("notes", &trimmed.notes, MAX_NOTES_CHARS)?;
        bounded_text("waypoint symbol", &trimmed.default_wp_symbol, MAX_SYMBOL_CHARS)?;
        if trimmed.default_calc_method.is_empty() {
            trimmed.default_calc_method = CALC_METHODS[0].to_string();
        }
        if !CALC_METHODS.contains(&trimmed.default_calc_method.as_str()) {
            return Err(format!(
                "the calculation method must be one of mercator, great_circle or composite_gc (read \"{}\")",
                trimmed.default_calc_method
            ));
        }
        if !valid_tz(&trimmed.departure_tz) {
            return Err(format!(
                "the departure time zone must be an IANA identifier of at most {MAX_TZ_CHARS} characters (letters, digits, _ + - /) — read \"{}\"",
                trimmed.departure_tz
            ));
        }
        bounded_speed("planned speed", trimmed.planned_speed_kn)?;

        Ok(trimmed)
    }
}

impl RouteWaypointInput {
    /// Trims every field and refuses a fix off the sphere or a value outside its band.
    pub(crate) fn normalized(self) -> Result<Self, String> {
        let trimmed = Self {
            name: self.name.trim().to_string(),
            lat: self.lat,
            lon: self.lon,
            leg_speed_kn: self.leg_speed_kn,
            turn_radius_nm: self.turn_radius_nm,
            xtd_port_nm: self.xtd_port_nm,
            xtd_stbd_nm: self.xtd_stbd_nm,
            chart_ref: self.chart_ref.trim().to_string(),
            notes: self.notes.trim().to_string(),
            radius_circle: self.radius_circle,
        };

        bounded_text("waypoint name", &trimmed.name, MAX_FIELD_CHARS)?;
        bounded_text("chart reference", &trimmed.chart_ref, MAX_FIELD_CHARS)?;
        bounded_text("waypoint notes", &trimmed.notes, MAX_NOTES_CHARS)?;

        if !trimmed.lat.is_finite() || trimmed.lat < -90.0 || trimmed.lat > 90.0 {
            return Err(format!(
                "the latitude must be a number between -90 and 90 (read {})",
                trimmed.lat
            ));
        }
        if !trimmed.lon.is_finite() || trimmed.lon < -180.0 || trimmed.lon > 180.0 {
            return Err(format!(
                "the longitude must be a number between -180 and 180 (read {})",
                trimmed.lon
            ));
        }

        bounded_speed("leg speed", trimmed.leg_speed_kn)?;
        bounded_clearance_nm("turn radius", trimmed.turn_radius_nm)?;
        bounded_clearance_nm("port XTD", trimmed.xtd_port_nm)?;
        bounded_clearance_nm("starboard XTD", trimmed.xtd_stbd_nm)?;

        Ok(trimmed)
    }
}

/// FNV-1a 32-bit hex — the same hash `routeFingerprint` in `src/route.ts` computes; both sides
/// are pinned to one golden vector by their tests so the voyage notice can never disagree with
/// the stored fingerprint.
fn fnv1a_hex(text: &str) -> String {
    let mut hash: u32 = 0x811c_9dc5;
    for byte in text.as_bytes() {
        hash ^= u32::from(*byte);
        hash = hash.wrapping_mul(0x0100_0193);
    }
    format!("{hash:08x}")
}

/// The canonical text the fingerprint hashes: the route's defaults, then every waypoint in its
/// stored order.  Free-text notes are excluded so editing a note never raises the voyage notice,
/// and a `None` number is the empty field (never a fabricated zero).
fn fingerprint_text(route: &Route, waypoints: &[RouteWaypoint]) -> String {
    let number = |value: Option<f64>| value.map(|v| format!("{v}")).unwrap_or_default();
    let mut text = format!(
        "v1|{}|{}|{}|{}|{}",
        route.default_calc_method,
        route.default_wp_symbol,
        number(route.planned_speed_kn),
        route.departure_tz,
        route.name
    );
    for waypoint in waypoints {
        text.push('\n');
        text.push_str(&format!(
            "{}|{}|{}|{}|{}|{}|{}|{}|{}|{}",
            waypoint.seq_order,
            waypoint.name,
            waypoint.lat,
            waypoint.lon,
            number(waypoint.leg_speed_kn),
            number(waypoint.turn_radius_nm),
            number(waypoint.xtd_port_nm),
            number(waypoint.xtd_stbd_nm),
            waypoint.chart_ref,
            if waypoint.radius_circle { "1" } else { "0" },
        ));
    }
    text
}

/// The route's change-detector fingerprint for the voyage notice.
pub(crate) fn route_fingerprint(route: &Route, waypoints: &[RouteWaypoint]) -> String {
    fnv1a_hex(&fingerprint_text(route, waypoints))
}

const ROUTE_COLUMNS: &str = "id, name, default_calc_method, default_wp_symbol, planned_speed_kn, \
    departure_tz, is_template, notes, created_epoch_secs, updated_epoch_secs";

const WAYPOINT_COLUMNS: &str = "id, route_id, seq_order, name, lat, lon, leg_speed_kn, \
    turn_radius_nm, xtd_port_nm, xtd_stbd_nm, chart_ref, notes, radius_circle";

fn route_from_row(row: &Row<'_>) -> rusqlite::Result<Route> {
    Ok(Route {
        id: row.get(0)?,
        name: row.get(1)?,
        default_calc_method: row.get(2)?,
        default_wp_symbol: row.get(3)?,
        planned_speed_kn: row.get(4)?,
        departure_tz: row.get(5)?,
        is_template: row.get::<_, i64>(6)? != 0,
        notes: row.get(7)?,
        created_epoch_secs: row.get(8)?,
        updated_epoch_secs: row.get(9)?,
    })
}

fn waypoint_from_row(row: &Row<'_>) -> rusqlite::Result<RouteWaypoint> {
    Ok(RouteWaypoint {
        id: row.get(0)?,
        route_id: row.get(1)?,
        seq_order: row.get(2)?,
        name: row.get(3)?,
        lat: row.get(4)?,
        lon: row.get(5)?,
        leg_speed_kn: row.get(6)?,
        turn_radius_nm: row.get(7)?,
        xtd_port_nm: row.get(8)?,
        xtd_stbd_nm: row.get(9)?,
        chart_ref: row.get(10)?,
        notes: row.get(11)?,
        radius_circle: row.get::<_, i64>(12)? != 0,
    })
}

/// The one read of a route header, or `None` when the id does not exist.
pub(crate) fn read_route(conn: &Connection, id: i64) -> rusqlite::Result<Option<Route>> {
    conn.query_row(
        &format!("SELECT {ROUTE_COLUMNS} FROM routes WHERE id = ?1"),
        params![id],
        route_from_row,
    )
    .optional()
}

/// One route's waypoints in their stored order (`seq_order`, then `id` as a deterministic tie).
pub(crate) fn read_waypoints(conn: &Connection, route_id: i64) -> rusqlite::Result<Vec<RouteWaypoint>> {
    let mut statement = conn.prepare(&format!(
        "SELECT {WAYPOINT_COLUMNS} FROM route_waypoints WHERE route_id = ?1 \
         ORDER BY seq_order ASC, id ASC"
    ))?;
    let rows = statement.query_map(params![route_id], waypoint_from_row)?;
    rows.collect()
}

/// The list query: every route, newest-touched first, with its measured waypoint count.
fn list_routes_in(conn: &Connection) -> rusqlite::Result<Vec<RouteSummary>> {
    let mut statement = conn.prepare(
        "SELECT r.id, r.name, r.default_calc_method, r.default_wp_symbol, r.planned_speed_kn, \
                r.is_template, \
                (SELECT COUNT(*) FROM route_waypoints w WHERE w.route_id = r.id), \
                r.updated_epoch_secs \
           FROM routes r \
          ORDER BY r.updated_epoch_secs DESC, r.id DESC",
    )?;
    let rows = statement.query_map([], |row| {
        Ok(RouteSummary {
            id: row.get(0)?,
            name: row.get(1)?,
            default_calc_method: row.get(2)?,
            default_wp_symbol: row.get(3)?,
            planned_speed_kn: row.get(4)?,
            is_template: row.get::<_, i64>(5)? != 0,
            waypoint_count: row.get(6)?,
            updated_epoch_secs: row.get(7)?,
        })
    })?;
    rows.collect()
}

/// Inserts one route and answers with its id; `created` and `updated` are both `now`.
fn insert_route(conn: &Connection, draft: &RouteDraft, now: i64) -> rusqlite::Result<i64> {
    conn.execute(
        "INSERT INTO routes (name, default_calc_method, default_wp_symbol, planned_speed_kn, \
                             departure_tz, is_template, notes, created_epoch_secs, updated_epoch_secs) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)",
        params![
            draft.name,
            draft.default_calc_method,
            draft.default_wp_symbol,
            draft.planned_speed_kn,
            draft.departure_tz,
            i64::from(draft.is_template),
            draft.notes,
            now,
        ],
    )?;
    Ok(conn.last_insert_rowid())
}

/// Overwrites one route's editable fields; `created_epoch_secs` is never touched.  `false` when
/// the id does not exist.
fn update_route(
    conn: &Connection,
    id: i64,
    draft: &RouteDraft,
    now: i64,
) -> rusqlite::Result<bool> {
    let changed = conn.execute(
        "UPDATE routes \
            SET name = ?1, default_calc_method = ?2, default_wp_symbol = ?3, \
                planned_speed_kn = ?4, departure_tz = ?5, is_template = ?6, notes = ?7, \
                updated_epoch_secs = ?8 \
          WHERE id = ?9",
        params![
            draft.name,
            draft.default_calc_method,
            draft.default_wp_symbol,
            draft.planned_speed_kn,
            draft.departure_tz,
            i64::from(draft.is_template),
            draft.notes,
            now,
            id,
        ],
    )?;
    Ok(changed > 0)
}

/// Deletes one route (its waypoints cascade) unless a voyage references it; a refusal names the
/// count.  `false` when the id did not exist.
fn delete_route_in(conn: &Connection, id: i64) -> Result<bool, String> {
    let used: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM voyages WHERE route_id = ?1",
            params![id],
            |row| row.get(0),
        )
        .map_err(|err| format!("the route's voyages could not be counted ({err})"))?;
    if used > 0 {
        return Err(format!(
            "route {id} is used by {used} voyage(s) — delete the voyage(s) first"
        ));
    }
    let removed = conn
        .execute("DELETE FROM routes WHERE id = ?1", params![id])
        .map_err(|err| format!("the route could not be deleted ({err})"))?;
    Ok(removed > 0)
}

/// Replaces one route's waypoint list inside a single `BEGIN IMMEDIATE` transaction.
///
/// Order is assigned HERE from array position (0..n-1); the delete and the inserts commit together
/// or not at all, and the route's `updated_epoch_secs` moves in the same transaction because its
/// content changed.
fn write_waypoints_tx(
    conn: &mut Connection,
    route_id: i64,
    inputs: &[RouteWaypointInput],
) -> Result<Vec<RouteWaypoint>, String> {
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|err| format!("the waypoint transaction could not begin ({err})"))?;

    let exists: Option<i64> = tx
        .query_row("SELECT id FROM routes WHERE id = ?1", params![route_id], |row| {
            row.get(0)
        })
        .optional()
        .map_err(|err| format!("the route could not be looked up ({err})"))?;
    if exists.is_none() {
        return Err(format!("route {route_id} does not exist"));
    }

    tx.execute("DELETE FROM route_waypoints WHERE route_id = ?1", params![route_id])
        .map_err(|err| format!("the previous waypoints could not be cleared ({err})"))?;

    {
        let mut insert = tx
            .prepare(
                "INSERT INTO route_waypoints (route_id, seq_order, name, lat, lon, leg_speed_kn, \
                                              turn_radius_nm, xtd_port_nm, xtd_stbd_nm, \
                                              chart_ref, notes, radius_circle) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            )
            .map_err(|err| format!("the waypoint insert could not be prepared ({err})"))?;
        for (index, waypoint) in inputs.iter().enumerate() {
            insert
                .execute(params![
                    route_id,
                    index as i64,
                    waypoint.name,
                    waypoint.lat,
                    waypoint.lon,
                    waypoint.leg_speed_kn,
                    waypoint.turn_radius_nm,
                    waypoint.xtd_port_nm,
                    waypoint.xtd_stbd_nm,
                    waypoint.chart_ref,
                    waypoint.notes,
                    i64::from(waypoint.radius_circle),
                ])
                .map_err(|err| format!("waypoint {} could not be stored ({err})", index + 1))?;
        }
    }

    tx.execute(
        "UPDATE routes SET updated_epoch_secs = ?1 WHERE id = ?2",
        params![get_current_epoch_secs(), route_id],
    )
    .map_err(|err| format!("the route stamp could not be moved ({err})"))?;

    let stored = read_waypoints(&tx, route_id)
        .map_err(|err| format!("the waypoints could not be read back ({err})"))?;
    tx.commit()
        .map_err(|err| format!("the waypoint transaction could not be committed ({err})"))?;
    Ok(stored)
}

/// The stored routes, newest-touched first.
pub(crate) fn list_routes(db: &Db) -> Result<Vec<RouteSummary>, String> {
    db.with_conn("list routes", |conn| list_routes_in(conn))
}

/// One route with its ordered waypoints, or `None` when the id does not exist.
pub(crate) fn load_route_detail(db: &Db, id: i64) -> Result<Option<RouteDetail>, String> {
    db.with_conn(
        "load route detail",
        |conn| -> rusqlite::Result<Option<RouteDetail>> {
            let Some(route) = read_route(conn, id)? else {
                return Ok(None);
            };
            let waypoints = read_waypoints(conn, id)?;
            Ok(Some(RouteDetail { route, waypoints }))
        },
    )
}

/// Writes one route and answers with the row as it was stored.
pub(crate) fn create_route(db: &Db, draft: &RouteDraft) -> Result<Route, String> {
    db.with_conn(
        "create route",
        |conn| -> rusqlite::Result<Option<Route>> {
            let id = insert_route(conn, draft, get_current_epoch_secs())?;
            read_route(conn, id)
        },
    )?
    .ok_or_else(|| "the route could not be read back after it was created".to_string())
}

/// Overwrites one route's editable fields and answers with the row as it was stored.
pub(crate) fn update_route_record(db: &Db, id: i64, draft: &RouteDraft) -> Result<Route, String> {
    db.with_conn(
        "update route",
        |conn| -> rusqlite::Result<Option<Route>> {
            let changed = update_route(conn, id, draft, get_current_epoch_secs())?;
            if !changed {
                return Ok(None);
            }
            read_route(conn, id)
        },
    )?
    .ok_or_else(|| format!("route {id} does not exist"))
}

/// Deletes one route; `false` when the id did not exist, an error when a voyage still uses it.
pub(crate) fn delete_route(db: &Db, id: i64) -> Result<bool, String> {
    db.with_conn("delete route", |conn| delete_route_in(conn, id))
}

/// Copies one route and its ordered waypoints in one transaction (`"<name> (copy)"`, not a
/// template — a copy is a working route).  The answer is the stored copy.
pub(crate) fn duplicate_route_record(db: &Db, id: i64) -> Result<Route, String> {
    db.with_conn(
        "duplicate route",
        |conn| -> Result<Option<Route>, String> {
            let tx = conn
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(|err| format!("the duplicate transaction could not begin ({err})"))?;
            let source = read_route(&tx, id)
                .map_err(|err| format!("the route could not be read ({err})"))?
                .ok_or_else(|| format!("route {id} does not exist"))?;
            let suffix = " (copy)";
            let room = MAX_FIELD_CHARS.saturating_sub(suffix.chars().count());
            let base: String = source.name.chars().take(room).collect();
            let draft = RouteDraft {
                name: format!("{}{suffix}", base.trim_end()),
                default_calc_method: source.default_calc_method.clone(),
                default_wp_symbol: source.default_wp_symbol.clone(),
                planned_speed_kn: source.planned_speed_kn,
                departure_tz: source.departure_tz.clone(),
                is_template: false,
                notes: source.notes.clone(),
            };
            let copy_id = insert_route(&tx, &draft, get_current_epoch_secs())
                .map_err(|err| format!("the copy could not be created ({err})"))?;
            let waypoints = read_waypoints(&tx, id)
                .map_err(|err| format!("the waypoints could not be read ({err})"))?;
            for waypoint in &waypoints {
                tx.execute(
                    "INSERT INTO route_waypoints (route_id, seq_order, name, lat, lon, leg_speed_kn, \
                                                  turn_radius_nm, xtd_port_nm, xtd_stbd_nm, \
                                                  chart_ref, notes, radius_circle) \
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
                    params![
                        copy_id,
                        waypoint.seq_order,
                        waypoint.name,
                        waypoint.lat,
                        waypoint.lon,
                        waypoint.leg_speed_kn,
                        waypoint.turn_radius_nm,
                        waypoint.xtd_port_nm,
                        waypoint.xtd_stbd_nm,
                        waypoint.chart_ref,
                        waypoint.notes,
                        i64::from(waypoint.radius_circle),
                    ],
                )
                .map_err(|err| format!("a copied waypoint could not be stored ({err})"))?;
            }
            let stored = read_route(&tx, copy_id)
                .map_err(|err| format!("the copy could not be read back ({err})"))?;
            tx.commit()
                .map_err(|err| format!("the duplicate transaction could not be committed ({err})"))?;
            Ok(stored)
        },
    )?
    .ok_or_else(|| "the copied route could not be read back".to_string())
}

/// Validates the whole list, then replaces the route's waypoints atomically and answers with the
/// stored list.
pub(crate) fn replace_route_waypoints(
    db: &Db,
    route_id: i64,
    inputs: Vec<RouteWaypointInput>,
) -> Result<Vec<RouteWaypoint>, String> {
    if inputs.len() > MAX_WAYPOINTS {
        return Err(format!(
            "the waypoint list has {} entries; the limit is {MAX_WAYPOINTS}",
            inputs.len()
        ));
    }
    let mut normalized = Vec::with_capacity(inputs.len());
    for (index, input) in inputs.into_iter().enumerate() {
        normalized.push(
            input
                .normalized()
                .map_err(|err| format!("waypoint {}: {err}", index + 1))?,
        );
    }
    db.with_conn("replace route waypoints", |conn| {
        write_waypoints_tx(conn, route_id, &normalized)
    })
}

/// The stored routes, newest-touched first (ids, names, defaults and measured waypoint counts).
#[tauri::command]
pub async fn route_list(db: State<'_, Arc<Db>>) -> Result<Vec<RouteSummary>, String> {
    let db = Arc::clone(&db);
    list_routes(&db)
}

/// One route with its ordered waypoints, or `null` when the id does not exist.
#[tauri::command]
pub async fn route_get(db: State<'_, Arc<Db>>, id: i64) -> Result<Option<RouteDetail>, String> {
    let db = Arc::clone(&db);
    load_route_detail(&db, id)
}

/// Creates a route from its draft and answers with what was stored.
#[tauri::command]
pub async fn route_create(db: State<'_, Arc<Db>>, draft: RouteDraft) -> Result<Route, String> {
    let draft = draft.normalized()?;
    let db = Arc::clone(&db);
    let stored = create_route(&db, &draft)?;
    log::info!(
        "route: created \"{}\" (id {}, epoch {})",
        stored.name,
        stored.id,
        stored.updated_epoch_secs
    );
    Ok(stored)
}

/// Overwrites a route's editable fields, re-stamps `updated` and answers with what was stored.
#[tauri::command]
pub async fn route_update(
    db: State<'_, Arc<Db>>,
    id: i64,
    draft: RouteDraft,
) -> Result<Route, String> {
    let draft = draft.normalized()?;
    let db = Arc::clone(&db);
    let stored = update_route_record(&db, id, &draft)?;
    log::info!(
        "route: updated \"{}\" (id {}, epoch {})",
        stored.name,
        stored.id,
        stored.updated_epoch_secs
    );
    Ok(stored)
}

/// Deletes a route and its waypoints; refuses while a voyage references it.
#[tauri::command]
pub async fn route_delete(db: State<'_, Arc<Db>>, id: i64) -> Result<bool, String> {
    let db = Arc::clone(&db);
    let removed = delete_route(&db, id)?;
    if removed {
        log::info!("route: deleted id {id}");
    }
    Ok(removed)
}

/// Duplicates a route (header + ordered waypoints) as a new working route.
#[tauri::command]
pub async fn route_duplicate(db: State<'_, Arc<Db>>, id: i64) -> Result<Route, String> {
    let db = Arc::clone(&db);
    let copy = duplicate_route_record(&db, id)?;
    log::info!(
        "route: duplicated id {id} -> \"{}\" (id {})",
        copy.name,
        copy.id
    );
    Ok(copy)
}

/// Replaces a route's whole waypoint list in one transaction and answers with the stored list.
#[tauri::command(rename_all = "camelCase")]
pub async fn route_waypoints_replace(
    db: State<'_, Arc<Db>>,
    route_id: i64,
    waypoints: Vec<RouteWaypointInput>,
) -> Result<Vec<RouteWaypoint>, String> {
    let db = Arc::clone(&db);
    let stored = replace_route_waypoints(&db, route_id, waypoints)?;
    log::info!(
        "route: replaced waypoints for id {route_id} ({} waypoints)",
        stored.len()
    );
    Ok(stored)
}


#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;
    use std::time::SystemTime;

    /// A configured, migrated in-memory database — the same pragmas and files the app applies.
    fn test_connection() -> Connection {
        let mut conn = Connection::open_in_memory().expect("in-memory database");
        crate::db::configure(&conn).expect("configuration");
        crate::db::apply_migrations(&mut conn).expect("migrations");
        conn
    }

    /// A unique scratch directory for one Db-level test, removed when the test ends.
    struct Scratch(PathBuf);

    impl Scratch {
        fn new(label: &str) -> Self {
            let unique = SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|elapsed| elapsed.as_nanos())
                .unwrap_or(0);
            let path = std::env::temp_dir().join(format!("rp-route-{label}-{unique}"));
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

    fn draft(name: &str) -> RouteDraft {
        RouteDraft {
            name: name.to_string(),
            default_calc_method: "great_circle".to_string(),
            default_wp_symbol: "wp_circle".to_string(),
            planned_speed_kn: Some(12.5),
            departure_tz: "Europe/Malta".to_string(),
            is_template: false,
            notes: "Seasonal run.".to_string(),
        }
    }

    fn waypoint(name: &str, lat: f64, lon: f64) -> RouteWaypointInput {
        RouteWaypointInput {
            name: name.to_string(),
            lat,
            lon,
            leg_speed_kn: None,
            turn_radius_nm: None,
            xtd_port_nm: None,
            xtd_stbd_nm: None,
            chart_ref: String::new(),
            notes: String::new(),
            radius_circle: false,
        }
    }

    #[test]
    fn the_fingerprint_matches_the_shared_golden_vector() {
        // The exact fixture `check:voyage` pins on the TypeScript side (routeFingerprint) — one
        // canonical text, one FNV-1a hash, one golden value in both languages.
        let route = Route {
            id: 1,
            name: "Passage one".to_string(),
            default_calc_method: "great_circle".to_string(),
            default_wp_symbol: "wp_circle".to_string(),
            planned_speed_kn: Some(12.5),
            departure_tz: "Europe/Malta".to_string(),
            is_template: false,
            notes: String::new(),
            created_epoch_secs: 0,
            updated_epoch_secs: 0,
        };
        let waypoints = vec![
            RouteWaypoint {
                id: 1,
                route_id: 1,
                seq_order: 0,
                name: "Start".to_string(),
                lat: 35.9,
                lon: 14.5,
                leg_speed_kn: Some(8.0),
                turn_radius_nm: None,
                xtd_port_nm: None,
                xtd_stbd_nm: None,
                chart_ref: String::new(),
                notes: String::new(),
                radius_circle: false,
            },
            RouteWaypoint {
                id: 2,
                route_id: 1,
                seq_order: 1,
                name: "End".to_string(),
                lat: 36.1,
                lon: 14.7,
                leg_speed_kn: None,
                turn_radius_nm: Some(0.3),
                xtd_port_nm: Some(1.5),
                xtd_stbd_nm: Some(2.0),
                chart_ref: "101".to_string(),
                notes: String::new(),
                radius_circle: true,
            },
        ];
        assert_eq!(route_fingerprint(&route, &waypoints), "b6ae79dd");

        // Notes are excluded from the fingerprint (a note edit never raises the voyage notice).
        let mut noted = route.clone();
        noted.notes = "a longer note".to_string();
        assert_eq!(route_fingerprint(&noted, &waypoints), "b6ae79dd");
        // Moving a waypoint changes it.
        let mut moved = waypoints.clone();
        moved[0].lat = 35.91;
        assert_ne!(route_fingerprint(&route, &moved), "b6ae79dd");
    }

    #[test]
    fn a_route_round_trips_and_updates_keep_created() {
        let conn = test_connection();
        let id = insert_route(&conn, &draft("Passage one").normalized().expect("normalized"), 1_800_000_000)
            .expect("insert");
        let read_back = read_route(&conn, id).expect("read").expect("a row");
        assert_eq!(read_back.name, "Passage one");
        assert_eq!(read_back.default_calc_method, "great_circle");
        assert_eq!(read_back.default_wp_symbol, "wp_circle");
        assert_eq!(read_back.planned_speed_kn, Some(12.5));
        assert_eq!(read_back.departure_tz, "Europe/Malta");
        assert!(!read_back.is_template);

        let changed = draft("Renamed").normalized().expect("normalized");
        assert!(update_route(&conn, id, &changed, 1_800_000_500).expect("update"));
        let after = read_route(&conn, id).expect("read").expect("a row");
        assert_eq!(after.name, "Renamed");
        assert_eq!(after.created_epoch_secs, 1_800_000_000);
        assert_eq!(after.updated_epoch_secs, 1_800_000_500);
    }

    #[test]
    fn replace_assigns_seq_order_and_a_reorder_is_atomic() {
        let mut conn = test_connection();
        let id = insert_route(&conn, &draft("Passage").normalized().expect("normalized"), 1_800_000_000)
            .expect("insert");
        let stored = write_waypoints_tx(
            &mut conn,
            id,
            &[waypoint("A", 35.9, 14.5), waypoint("B", 36.0, 14.6), waypoint("C", 36.1, 14.7)],
        )
        .expect("first replace");
        assert_eq!(
            stored.iter().map(|row| row.seq_order).collect::<Vec<_>>(),
            vec![0, 1, 2]
        );
        let reordered = write_waypoints_tx(
            &mut conn,
            id,
            &[waypoint("C", 36.1, 14.7), waypoint("B", 36.0, 14.6), waypoint("A", 35.9, 14.5)],
        )
        .expect("reorder");
        assert_eq!(
            reordered.iter().map(|row| row.name.as_str()).collect::<Vec<_>>(),
            vec!["C", "B", "A"]
        );
        // A failing insert (off-sphere latitude) rolls the delete back.
        let broken = vec![waypoint("X", 36.2, 14.8), waypoint("Off sphere", 91.0, 14.5)];
        assert!(write_waypoints_tx(&mut conn, id, &broken).is_err());
        let survivors = read_waypoints(&conn, id).expect("read");
        assert_eq!(
            survivors.iter().map(|row| row.name.as_str()).collect::<Vec<_>>(),
            vec!["C", "B", "A"]
        );
    }

    #[test]
    fn a_blank_name_and_a_bad_method_are_refused_behind_normalized() {
        let blank = RouteDraft {
            name: "  ".to_string(),
            ..draft("x")
        }
        .normalized()
        .expect_err("a nameless route must be refused");
        assert!(blank.contains("route name is required"), "{blank}");

        let method = RouteDraft {
            default_calc_method: "rhumb".to_string(),
            ..draft("x")
        }
        .normalized()
        .expect_err("a method outside the vocabulary must be refused");
        assert!(method.contains("calculation method"), "{method}");

        let tz = RouteDraft {
            departure_tz: "Europe Malta".to_string(),
            ..draft("x")
        }
        .normalized()
        .expect_err("a malformed time zone must be refused");
        assert!(tz.contains("departure time zone"), "{tz}");

        let conn = test_connection();
        assert!(conn
            .execute("INSERT INTO routes (name) VALUES ('   ')", [])
            .is_err());
        assert!(conn
            .execute("INSERT INTO routes (name, default_calc_method) VALUES ('x', 'rhumb')", [])
            .is_err());
    }

    #[test]
    fn duplicate_copies_the_route_and_its_waypoints() {
        let scratch = Scratch::new("dup");
        let db = Db::open(scratch.path()).expect("open");
        let source = create_route(&db, &draft("Template run").normalized().expect("normalized"))
            .expect("create");
        replace_route_waypoints(
            &db,
            source.id,
            vec![
                RouteWaypointInput {
                    radius_circle: true,
                    turn_radius_nm: Some(0.4),
                    ..waypoint("Start", 35.9, 14.5)
                },
                waypoint("End", 36.1, 14.7),
            ],
        )
        .expect("waypoints");

        let copy = duplicate_route_record(&db, source.id).expect("duplicate");
        assert_ne!(copy.id, source.id);
        assert_eq!(copy.name, "Template run (copy)");
        let copy_detail = load_route_detail(&db, copy.id).expect("read").expect("a route");
        assert_eq!(copy_detail.waypoints.len(), 2);
        assert_eq!(copy_detail.waypoints[0].name, "Start");
        assert!(copy_detail.waypoints[0].radius_circle);
        assert_eq!(copy_detail.waypoints[1].seq_order, 1);
        // The source is untouched.
        let source_detail = load_route_detail(&db, source.id).expect("read").expect("a route");
        assert_eq!(source_detail.route.name, "Template run");
    }

    #[test]
    fn delete_refuses_a_route_a_voyage_still_uses() {
        let scratch = Scratch::new("del");
        let db = Db::open(scratch.path()).expect("open");
        let route = create_route(&db, &draft("Passage").normalized().expect("normalized"))
            .expect("create");
        db.with_conn("seed voyage", |conn| -> rusqlite::Result<usize> {
            conn.execute(
                "INSERT INTO voyages (route_id, name) VALUES (?1, 'Voyage one')",
                params![route.id],
            )
        })
        .expect("seed voyage");

        let refused = delete_route(&db, route.id).expect_err("a route in use must be refused");
        assert!(refused.contains("used by 1 voyage"), "{refused}");

        db.with_conn("drop voyage", |conn| -> rusqlite::Result<usize> {
            conn.execute("DELETE FROM voyages WHERE route_id = ?1", params![route.id])
        })
        .expect("drop voyage");
        assert!(delete_route(&db, route.id).expect("delete"));
        assert!(!delete_route(&db, route.id).expect("second delete"));
    }
}










