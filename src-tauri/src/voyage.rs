// src-tauri/src/voyage.rs
// The voyage plan: a named passage, its ordered waypoint list and the per-leg overrides (V011).
//
// Rule 11 owns the shape — records live in SQLite, are written and read in Rust, and reach the
// webview only as JSON over the guarded bridge.  Rule 3 owns the clock: `created_epoch_secs` and
// `updated_epoch_secs` are i64 epoch seconds stamped HERE, never a value the front end sends.
//
// Four decisions are load-bearing:
//
//   * **Derived values are never stored.**  A leg's true course, its distance, the cumulative
//     passage distance, the elapsed time at the planned speed and the ETA are computed on the fly
//     in `src/voyage.ts`.  This module stores the INPUTS (positions, speeds, the planned ETD) so a
//     moved waypoint can never leave a stale derivation behind.
//
//   * **The waypoint list is replaced whole.**  `voyage_waypoints_replace` deletes the voyage's
//     rows and inserts the new list inside one `BEGIN IMMEDIATE` transaction, with `seq_order`
//     assigned from ARRAY POSITION (0..n-1) — the webview never sends an order, so a gap or a
//     duplicate is unrepresentable, and a failure halfway leaves the previous list intact.  The
//     schema's `UNIQUE (voyage_id, seq_order)` is the second guard behind that discipline.
//
//   * **Validation happens before the write.**  `VoyageDraft::normalized()` and
//     `VoyageWaypointInput::normalized()` trim every field, refuse a blank name, a status outside
//     the vocabulary, a speed outside (0, 60] kn, a coordinate off the sphere and an epoch that
//     looks like milliseconds.  The schema repeats the rules, because "the caller remembered to
//     validate" is not a guarantee.  `NULL` stays "not stated" — never a fabricated zero.
//
//   * **A write answers with what it stored,** read back from the rows.  The webview then shows
//     what is actually in the database instead of what it hoped it wrote.
//
// Nothing here logs a field value beyond the voyage's name, id and stamp: a free-text note can
// carry something private, and a log is a support artefact that gets mailed.

use std::sync::Arc;

use rusqlite::{params, Connection, OptionalExtension, Row, TransactionBehavior};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::db::Db;
use crate::settings::get_current_epoch_secs;

/// The one status vocabulary — mirrored by the schema's `CHECK` and by `VoyageStatus` in
/// `src/types.ts`.
const VOYAGE_STATUSES: [&str; 3] = ["draft", "active", "archived"];

/// Longest a single identity field (voyage or waypoint name, port, chart reference) may be —
/// the V003 vessel convention.
const MAX_FIELD_CHARS: usize = 120;

/// Notes are free text, so they get room — but still a bound.
const MAX_NOTES_CHARS: usize = 4_000;

/// The widest a planned or per-leg speed may be, in knots.  A faster number is a typo, not a
/// passage; zero is refused outright because it would divide an elapsed time by nothing.
const MAX_SPEED_KN: f64 = 60.0;

/// The widest an XTD or turn radius may be, in nautical miles.
const MAX_CLEARANCE_NM: f64 = 1_000.0;

/// The most waypoints one voyage may carry — a guard against a pasted document becoming a list
/// nobody can render or measure.
const MAX_WAYPOINTS: usize = 1_000;

/// The latest plausible planned ETD (2100-01-01T00:00:00Z, epoch seconds).  A larger value is a
/// millisecond timestamp sent where seconds were expected, and refusing it is the only way that
/// mistake surfaces instead of silently landing in the year 58000.
const MAX_PLANNED_EPOCH_SECS: i64 = 4_102_444_800;

/// The leg-calculation vocabulary (V012) — mirrored by the schema CHECK and `VoyageCalcMethod` in
/// `src/types.ts`.
const CALC_METHODS: [&str; 3] = ["mercator", "great_circle", "composite_gc"];

/// Longest an IANA time-zone identifier may be (`America/Argentina/Buenos_Aires` is 32).
const MAX_TZ_CHARS: usize = 64;

/// Longest a waypoint-symbol id may be.
const MAX_SYMBOL_CHARS: usize = 64;

/// The deepest a draft may be, in metres (twice the deepest ship ever afloat).
const MAX_DRAFT_M: f64 = 100.0;

/// One voyage record — the mirror in `src/types.ts` is field-for-field (Rule 11).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Voyage {
    pub id: i64,
    pub name: String,
    /// Reserved for a future `vessels` table; `None` when the voyage names no vessel.
    pub vessel_id: Option<i64>,
    pub departure_port: String,
    pub destination_port: String,
    /// i64 epoch seconds; `0` = an ETD that has not been planned.
    pub planned_etd_epoch_secs: i64,
    /// Default speed for legs that carry no override; `None` = not stated.
    pub planned_speed_kn: Option<f64>,
    /// One of `draft`, `active`, `archived`.
    pub status: String,
    pub notes: String,
    /// Epoch seconds of the first save (Rule 3).  Stamped in Rust and preserved by every update.
    pub created_epoch_secs: i64,
    /// Epoch seconds of the last save (Rule 3).  Stamped in Rust.
    pub updated_epoch_secs: i64,
    /// V012 — the voyage's default leg-calculation method (`mercator` | `great_circle` |
    /// `composite_gc`).
    pub default_calc_method: String,
    /// V012 — the waypoint symbol default; `''` = not stated (the renderer's standard symbol).
    pub default_wp_symbol: String,
    /// V012 — IANA time-zone identifiers as recorded; `''` = not stated.
    pub departure_tz: String,
    pub arrival_tz: String,
    /// V012 — expected drafts of the passage, in metres; `None` = "not recorded" (NULL).
    pub fore_draft_m: Option<f64>,
    pub aft_draft_m: Option<f64>,
    pub mean_draft_m: Option<f64>,
    pub lightest_draft_m: Option<f64>,
}

/// The editable half of a voyage — the input for `voyage_create` and `voyage_update`.
///
/// No `id` (an update carries its id as a command argument) and no timestamps (Rust owns the
/// clock, Rule 3).
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct VoyageDraft {
    pub name: String,
    pub vessel_id: Option<i64>,
    pub departure_port: String,
    pub destination_port: String,
    pub planned_etd_epoch_secs: i64,
    pub planned_speed_kn: Option<f64>,
    pub status: String,
    pub notes: String,
    /// V012 — defaults and expected drafts; see `Voyage` for the bounds.
    pub default_calc_method: String,
    pub default_wp_symbol: String,
    pub departure_tz: String,
    pub arrival_tz: String,
    pub fore_draft_m: Option<f64>,
    pub aft_draft_m: Option<f64>,
    pub mean_draft_m: Option<f64>,
    pub lightest_draft_m: Option<f64>,
}

/// One row of `voyage_list`: the header plus the measured waypoint count.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct VoyageSummary {
    pub id: i64,
    pub name: String,
    pub status: String,
    pub departure_port: String,
    pub destination_port: String,
    pub planned_etd_epoch_secs: i64,
    pub planned_speed_kn: Option<f64>,
    /// `COUNT(*)` of the voyage's waypoints — measured, not assumed.
    pub waypoint_count: i64,
    pub updated_epoch_secs: i64,
}

/// One ordered waypoint — a fix plus the optional leg overrides that shape the leg INTO it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct VoyageWaypoint {
    pub id: i64,
    pub voyage_id: i64,
    /// 0-based position in the voyage's list, contiguous from 0 (assigned by Rust).
    pub seq_order: i64,
    pub name: String,
    pub lat: f64,
    pub lon: f64,
    /// Speed override for the leg ending at this waypoint; `None` = use the voyage default.
    pub leg_speed_kn: Option<f64>,
    /// Stored for a later wheel-over calculation; not used in the M1 leg maths.
    pub turn_radius_nm: Option<f64>,
    pub xtd_port_nm: Option<f64>,
    pub xtd_stbd_nm: Option<f64>,
    pub chart_ref: String,
    pub notes: String,
}

/// A waypoint as `voyage_waypoints_replace` accepts it — no `id`, no `voyage_id`, no `seq_order`
/// (the array position IS the order, assigned by Rust).
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct VoyageWaypointInput {
    pub name: String,
    pub lat: f64,
    pub lon: f64,
    pub leg_speed_kn: Option<f64>,
    pub turn_radius_nm: Option<f64>,
    pub xtd_port_nm: Option<f64>,
    pub xtd_stbd_nm: Option<f64>,
    pub chart_ref: String,
    pub notes: String,
}

/// The voyage plus its ordered waypoints — what `voyage_get` answers.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct VoyageDetail {
    pub voyage: Voyage,
    pub waypoints: Vec<VoyageWaypoint>,
}

/// Refuses a speed that is not a finite number in `(0, 60]` knots; `None` is "not stated".
fn bounded_speed(label: &str, value: Option<f64>) -> Result<Option<f64>, String> {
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
fn bounded_clearance_nm(label: &str, value: Option<f64>) -> Result<Option<f64>, String> {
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
fn bounded_text(label: &str, value: &str, limit: usize) -> Result<(), String> {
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
fn valid_tz(value: &str) -> bool {
    value.is_empty()
        || (value.chars().count() <= MAX_TZ_CHARS
            && value
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '+' | '-' | '/')))
}

/// Refuses a draft that is not a finite number in `[0, 100]` metres; `None` is "not recorded".
fn bounded_draft(label: &str, value: Option<f64>) -> Result<Option<f64>, String> {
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

impl VoyageDraft {
    /// Trims every field and refuses what cannot describe a voyage — the trust boundary.
    ///
    /// Every refusal names the field so the operator can act on it instead of guessing which
    /// entry was refused.
    fn normalized(self) -> Result<Self, String> {
        let mut trimmed = Self {
            name: self.name.trim().to_string(),
            vessel_id: self.vessel_id,
            departure_port: self.departure_port.trim().to_string(),
            destination_port: self.destination_port.trim().to_string(),
            planned_etd_epoch_secs: self.planned_etd_epoch_secs,
            planned_speed_kn: self.planned_speed_kn,
            status: self.status.trim().to_string(),
            notes: self.notes.trim().to_string(),
            default_calc_method: self.default_calc_method.trim().to_string(),
            default_wp_symbol: self.default_wp_symbol.trim().to_string(),
            departure_tz: self.departure_tz.trim().to_string(),
            arrival_tz: self.arrival_tz.trim().to_string(),
            fore_draft_m: self.fore_draft_m,
            aft_draft_m: self.aft_draft_m,
            mean_draft_m: self.mean_draft_m,
            lightest_draft_m: self.lightest_draft_m,
        };

        if trimmed.name.is_empty() {
            return Err("a voyage name is required".to_string());
        }
        bounded_text("voyage name", &trimmed.name, MAX_FIELD_CHARS)?;
        bounded_text("departure port", &trimmed.departure_port, MAX_FIELD_CHARS)?;
        bounded_text("destination port", &trimmed.destination_port, MAX_FIELD_CHARS)?;
        bounded_text("notes", &trimmed.notes, MAX_NOTES_CHARS)?;

        if !VOYAGE_STATUSES.contains(&trimmed.status.as_str()) {
            return Err(format!(
                "the voyage status must be one of draft, active or archived (read \"{}\")",
                trimmed.status
            ));
        }

        let etd = trimmed.planned_etd_epoch_secs;
        if etd < 0 {
            return Err(format!(
                "the planned ETD cannot be negative (read {etd})"
            ));
        }
        if etd > MAX_PLANNED_EPOCH_SECS {
            return Err(format!(
                "the planned ETD is {etd}; an epoch in seconds is at most {MAX_PLANNED_EPOCH_SECS} (year 2100) — a larger value looks like milliseconds"
            ));
        }

        bounded_speed("planned speed", trimmed.planned_speed_kn)?;

        // V012 — the voyage-level defaults.  An absent method means the schema default (`mercator`)
        // so a draft built from `VoyageDraft::default()` is valid; anything else must be one of the
        // three vocabulary values.
        if trimmed.default_calc_method.is_empty() {
            trimmed.default_calc_method = CALC_METHODS[0].to_string();
        }
        if !CALC_METHODS.contains(&trimmed.default_calc_method.as_str()) {
            return Err(format!(
                "the calculation method must be one of mercator, great_circle or composite_gc (read \"{}\")",
                trimmed.default_calc_method
            ));
        }
        bounded_text("waypoint symbol", &trimmed.default_wp_symbol, MAX_SYMBOL_CHARS)?;
        for (label, value) in [
            ("departure time zone", &trimmed.departure_tz),
            ("arrival time zone", &trimmed.arrival_tz),
        ] {
            if !valid_tz(value) {
                return Err(format!(
                    "the {label} must be an IANA identifier of at most {MAX_TZ_CHARS} characters (letters, digits, _ + - /) — read \"{value}\""
                ));
            }
        }
        bounded_draft("fore draft", trimmed.fore_draft_m)?;
        bounded_draft("aft draft", trimmed.aft_draft_m)?;
        bounded_draft("mean draft", trimmed.mean_draft_m)?;
        bounded_draft("lightest draft", trimmed.lightest_draft_m)?;

        Ok(trimmed)
    }
}

impl VoyageWaypointInput {
    /// Trims every field and refuses a fix off the sphere or a value outside its band.
    fn normalized(self) -> Result<Self, String> {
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

const VOYAGE_COLUMNS: &str = "id, name, vessel_id, departure_port, destination_port, \
    planned_etd_epoch_secs, planned_speed_kn, status, notes, created_epoch_secs, updated_epoch_secs, \
    default_calc_method, default_wp_symbol, departure_tz, arrival_tz, \
    fore_draft_m, aft_draft_m, mean_draft_m, lightest_draft_m";

const WAYPOINT_COLUMNS: &str = "id, voyage_id, seq_order, name, lat, lon, leg_speed_kn, \
    turn_radius_nm, xtd_port_nm, xtd_stbd_nm, chart_ref, notes";

fn voyage_from_row(row: &Row<'_>) -> rusqlite::Result<Voyage> {
    Ok(Voyage {
        id: row.get(0)?,
        name: row.get(1)?,
        vessel_id: row.get(2)?,
        departure_port: row.get(3)?,
        destination_port: row.get(4)?,
        planned_etd_epoch_secs: row.get(5)?,
        planned_speed_kn: row.get(6)?,
        status: row.get(7)?,
        notes: row.get(8)?,
        created_epoch_secs: row.get(9)?,
        updated_epoch_secs: row.get(10)?,
        default_calc_method: row.get(11)?,
        default_wp_symbol: row.get(12)?,
        departure_tz: row.get(13)?,
        arrival_tz: row.get(14)?,
        fore_draft_m: row.get(15)?,
        aft_draft_m: row.get(16)?,
        mean_draft_m: row.get(17)?,
        lightest_draft_m: row.get(18)?,
    })
}

fn waypoint_from_row(row: &Row<'_>) -> rusqlite::Result<VoyageWaypoint> {
    Ok(VoyageWaypoint {
        id: row.get(0)?,
        voyage_id: row.get(1)?,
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
    })
}

/// The one read of a voyage header, or `None` when the id does not exist.
fn read_voyage(conn: &Connection, id: i64) -> rusqlite::Result<Option<Voyage>> {
    conn.query_row(
        &format!("SELECT {VOYAGE_COLUMNS} FROM voyages WHERE id = ?1"),
        params![id],
        voyage_from_row,
    )
    .optional()
}

/// One voyage's waypoints in their stored order (`seq_order`, then `id` as a deterministic tie).
fn read_waypoints(conn: &Connection, voyage_id: i64) -> rusqlite::Result<Vec<VoyageWaypoint>> {
    let mut statement = conn.prepare(&format!(
        "SELECT {WAYPOINT_COLUMNS} FROM voyage_waypoints WHERE voyage_id = ?1 \
         ORDER BY seq_order ASC, id ASC"
    ))?;
    let rows = statement.query_map(params![voyage_id], waypoint_from_row)?;
    rows.collect()
}

/// The list query: every voyage, newest-touched first, with its measured waypoint count.
fn list_voyages_in(conn: &Connection) -> rusqlite::Result<Vec<VoyageSummary>> {
    let mut statement = conn.prepare(
        "SELECT v.id, v.name, v.status, v.departure_port, v.destination_port, \
                v.planned_etd_epoch_secs, v.planned_speed_kn, \
                (SELECT COUNT(*) FROM voyage_waypoints w WHERE w.voyage_id = v.id), \
                v.updated_epoch_secs \
           FROM voyages v \
          ORDER BY v.updated_epoch_secs DESC, v.id DESC",
    )?;
    let rows = statement.query_map([], |row| {
        Ok(VoyageSummary {
            id: row.get(0)?,
            name: row.get(1)?,
            status: row.get(2)?,
            departure_port: row.get(3)?,
            destination_port: row.get(4)?,
            planned_etd_epoch_secs: row.get(5)?,
            planned_speed_kn: row.get(6)?,
            waypoint_count: row.get(7)?,
            updated_epoch_secs: row.get(8)?,
        })
    })?;
    rows.collect()
}

/// Inserts one voyage and answers with its id; `created` and `updated` are both `now`.
fn insert_voyage(conn: &Connection, draft: &VoyageDraft, now: i64) -> rusqlite::Result<i64> {
    conn.execute(
        "INSERT INTO voyages (name, vessel_id, departure_port, destination_port, \
                              planned_etd_epoch_secs, planned_speed_kn, status, notes, \
                              default_calc_method, default_wp_symbol, departure_tz, arrival_tz, \
                              fore_draft_m, aft_draft_m, mean_draft_m, lightest_draft_m, \
                              created_epoch_secs, updated_epoch_secs) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?17)",
        params![
            draft.name,
            draft.vessel_id,
            draft.departure_port,
            draft.destination_port,
            draft.planned_etd_epoch_secs,
            draft.planned_speed_kn,
            draft.status,
            draft.notes,
            draft.default_calc_method,
            draft.default_wp_symbol,
            draft.departure_tz,
            draft.arrival_tz,
            draft.fore_draft_m,
            draft.aft_draft_m,
            draft.mean_draft_m,
            draft.lightest_draft_m,
            now,
        ],
    )?;
    Ok(conn.last_insert_rowid())
}

/// Overwrites one voyage's editable fields; `created_epoch_secs` is never touched.  `false` when
/// the id does not exist.
fn update_voyage(
    conn: &Connection,
    id: i64,
    draft: &VoyageDraft,
    now: i64,
) -> rusqlite::Result<bool> {
    let changed = conn.execute(
        "UPDATE voyages \
            SET name = ?1, vessel_id = ?2, departure_port = ?3, destination_port = ?4, \
                planned_etd_epoch_secs = ?5, planned_speed_kn = ?6, status = ?7, notes = ?8, \
                default_calc_method = ?9, default_wp_symbol = ?10, departure_tz = ?11, \
                arrival_tz = ?12, fore_draft_m = ?13, aft_draft_m = ?14, mean_draft_m = ?15, \
                lightest_draft_m = ?16, updated_epoch_secs = ?17 \
          WHERE id = ?18",
        params![
            draft.name,
            draft.vessel_id,
            draft.departure_port,
            draft.destination_port,
            draft.planned_etd_epoch_secs,
            draft.planned_speed_kn,
            draft.status,
            draft.notes,
            draft.default_calc_method,
            draft.default_wp_symbol,
            draft.departure_tz,
            draft.arrival_tz,
            draft.fore_draft_m,
            draft.aft_draft_m,
            draft.mean_draft_m,
            draft.lightest_draft_m,
            now,
            id,
        ],
    )?;
    Ok(changed > 0)
}

/// Deletes one voyage (its waypoints go with it through `ON DELETE CASCADE`); `false` when the
/// id did not exist.
fn delete_voyage_in(conn: &Connection, id: i64) -> rusqlite::Result<bool> {
    let removed = conn.execute("DELETE FROM voyages WHERE id = ?1", params![id])?;
    Ok(removed > 0)
}

/// Replaces one voyage's waypoint list inside a single `BEGIN IMMEDIATE` transaction.
///
/// Order is assigned HERE from array position (0..n-1) — the caller cannot express a gap or a
/// duplicate.  The delete and the inserts commit together or not at all, so a failure halfway
/// (an INSERT a `CHECK` refuses, a constraint, a kill) leaves the previous list intact.  The
/// voyage's `updated_epoch_secs` moves in the same transaction because its content changed.
fn write_waypoints_tx(
    conn: &mut Connection,
    voyage_id: i64,
    inputs: &[VoyageWaypointInput],
) -> Result<Vec<VoyageWaypoint>, String> {
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|err| format!("the waypoint transaction could not begin ({err})"))?;

    let exists: Option<i64> = tx
        .query_row(
            "SELECT id FROM voyages WHERE id = ?1",
            params![voyage_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|err| format!("the voyage could not be looked up ({err})"))?;
    if exists.is_none() {
        return Err(format!("voyage {voyage_id} does not exist"));
    }

    tx.execute(
        "DELETE FROM voyage_waypoints WHERE voyage_id = ?1",
        params![voyage_id],
    )
    .map_err(|err| format!("the previous waypoints could not be cleared ({err})"))?;

    {
        let mut insert = tx
            .prepare(
                "INSERT INTO voyage_waypoints (voyage_id, seq_order, name, lat, lon, leg_speed_kn, \
                                               turn_radius_nm, xtd_port_nm, xtd_stbd_nm, \
                                               chart_ref, notes) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            )
            .map_err(|err| format!("the waypoint insert could not be prepared ({err})"))?;
        for (index, waypoint) in inputs.iter().enumerate() {
            insert
                .execute(params![
                    voyage_id,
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
                ])
                .map_err(|err| format!("waypoint {} could not be stored ({err})", index + 1))?;
        }
    }

    tx.execute(
        "UPDATE voyages SET updated_epoch_secs = ?1 WHERE id = ?2",
        params![get_current_epoch_secs(), voyage_id],
    )
    .map_err(|err| format!("the voyage stamp could not be moved ({err})"))?;

    let stored = read_waypoints(&tx, voyage_id)
        .map_err(|err| format!("the waypoints could not be read back ({err})"))?;
    tx.commit()
        .map_err(|err| format!("the waypoint transaction could not be committed ({err})"))?;
    Ok(stored)
}

/// The stored voyages, newest-touched first.
pub(crate) fn list_voyages(db: &Db) -> Result<Vec<VoyageSummary>, String> {
    db.with_conn("list voyages", |conn| list_voyages_in(conn))
}

/// One voyage with its ordered waypoints, or `None` when the id does not exist.
pub(crate) fn load_voyage_detail(db: &Db, id: i64) -> Result<Option<VoyageDetail>, String> {
    db.with_conn(
        "load voyage detail",
        |conn| -> rusqlite::Result<Option<VoyageDetail>> {
            let Some(voyage) = read_voyage(conn, id)? else {
                return Ok(None);
            };
            let waypoints = read_waypoints(conn, id)?;
            Ok(Some(VoyageDetail { voyage, waypoints }))
        },
    )
}

/// Writes one voyage and answers with the row as it was stored.
pub(crate) fn create_voyage(db: &Db, draft: &VoyageDraft) -> Result<Voyage, String> {
    db.with_conn(
        "create voyage",
        |conn| -> rusqlite::Result<Option<Voyage>> {
            let id = insert_voyage(conn, draft, get_current_epoch_secs())?;
            read_voyage(conn, id)
        },
    )?
    .ok_or_else(|| "the voyage record could not be read back after it was created".to_string())
}

/// Overwrites one voyage's editable fields and answers with the row as it was stored.
pub(crate) fn update_voyage_record(db: &Db, id: i64, draft: &VoyageDraft) -> Result<Voyage, String> {
    db.with_conn(
        "update voyage",
        |conn| -> rusqlite::Result<Option<Voyage>> {
            let changed = update_voyage(conn, id, draft, get_current_epoch_secs())?;
            if !changed {
                return Ok(None);
            }
            read_voyage(conn, id)
        },
    )?
    .ok_or_else(|| format!("voyage {id} does not exist"))
}

/// Deletes one voyage; `false` when the id did not exist.
pub(crate) fn delete_voyage(db: &Db, id: i64) -> Result<bool, String> {
    db.with_conn("delete voyage", |conn| delete_voyage_in(conn, id))
}

/// Validates the whole list, then replaces the voyage's waypoints atomically and answers with
/// the stored list (ordered, with the ids and `seq_order` the database actually holds).
pub(crate) fn replace_voyage_waypoints(
    db: &Db,
    voyage_id: i64,
    inputs: Vec<VoyageWaypointInput>,
) -> Result<Vec<VoyageWaypoint>, String> {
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
    db.with_conn("replace voyage waypoints", |conn| {
        write_waypoints_tx(conn, voyage_id, &normalized)
    })
}

/// The stored voyages, newest-touched first (ids, names, statuses and measured waypoint counts).
#[tauri::command]
pub async fn voyage_list(db: State<'_, Arc<Db>>) -> Result<Vec<VoyageSummary>, String> {
    let db = Arc::clone(&db);
    list_voyages(&db)
}

/// One voyage with its ordered waypoints, or `null` when the id does not exist.
///
/// Async for the same reason every relational command here is: a synchronous body would run the
/// reads on the UI thread inside the calling webview's IPC callback.
#[tauri::command]
pub async fn voyage_get(db: State<'_, Arc<Db>>, id: i64) -> Result<Option<VoyageDetail>, String> {
    let db = Arc::clone(&db);
    load_voyage_detail(&db, id)
}

/// Creates a voyage from its draft, stamps `created`/`updated` and answers with what was stored.
#[tauri::command]
pub async fn voyage_create(db: State<'_, Arc<Db>>, draft: VoyageDraft) -> Result<Voyage, String> {
    let draft = draft.normalized()?;
    let db = Arc::clone(&db);
    let stored = create_voyage(&db, &draft)?;
    log::info!(
        "voyage: created \"{}\" (id {}, epoch {})",
        stored.name,
        stored.id,
        stored.updated_epoch_secs
    );
    Ok(stored)
}

/// Overwrites a voyage's editable fields, re-stamps `updated` (never `created`) and answers with
/// what was stored.  A missing id is a refusal naming the id.
#[tauri::command]
pub async fn voyage_update(
    db: State<'_, Arc<Db>>,
    id: i64,
    draft: VoyageDraft,
) -> Result<Voyage, String> {
    let draft = draft.normalized()?;
    let db = Arc::clone(&db);
    let stored = update_voyage_record(&db, id, &draft)?;
    log::info!(
        "voyage: updated \"{}\" (id {}, epoch {})",
        stored.name,
        stored.id,
        stored.updated_epoch_secs
    );
    Ok(stored)
}

/// Deletes a voyage and its waypoints (`ON DELETE CASCADE`); `false` when the id did not exist.
#[tauri::command]
pub async fn voyage_delete(db: State<'_, Arc<Db>>, id: i64) -> Result<bool, String> {
    let db = Arc::clone(&db);
    let removed = delete_voyage(&db, id)?;
    if removed {
        log::info!("voyage: deleted id {id}");
    }
    Ok(removed)
}

/// Replaces a voyage's whole waypoint list in one transaction and answers with the stored list.
///
/// `rename_all = "camelCase"` is stated explicitly because the argument is multi-word: the
/// webview sends `voyageId` and it arrives here as `voyage_id` (the `file_ops.rs` convention).
#[tauri::command(rename_all = "camelCase")]
pub async fn voyage_waypoints_replace(
    db: State<'_, Arc<Db>>,
    voyage_id: i64,
    waypoints: Vec<VoyageWaypointInput>,
) -> Result<Vec<VoyageWaypoint>, String> {
    let db = Arc::clone(&db);
    let stored = replace_voyage_waypoints(&db, voyage_id, waypoints)?;
    log::info!(
        "voyage: replaced waypoints for id {voyage_id} ({} waypoints)",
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

    /// A configured, migrated in-memory database — the same pragmas and the same V001–V011 files
    /// the application applies, so a test cannot pass against a schema the shipped build lacks.
    fn test_connection() -> Connection {
        let mut conn = Connection::open_in_memory().expect("in-memory database");
        crate::db::configure(&conn).expect("configuration");
        crate::db::apply_migrations(&mut conn).expect("migrations");
        conn
    }

    fn draft(name: &str) -> VoyageDraft {
        VoyageDraft {
            name: name.to_string(),
            vessel_id: None,
            departure_port: "Valletta".to_string(),
            destination_port: "Marsaxlokk".to_string(),
            planned_etd_epoch_secs: 1_800_000_000,
            planned_speed_kn: Some(12.5),
            status: "draft".to_string(),
            notes: "Weather window: Thursday.".to_string(),
            default_calc_method: "great_circle".to_string(),
            default_wp_symbol: "wp_circle".to_string(),
            departure_tz: "Europe/Malta".to_string(),
            arrival_tz: "Europe/Rome".to_string(),
            fore_draft_m: Some(5.2),
            aft_draft_m: Some(5.6),
            mean_draft_m: Some(5.4),
            lightest_draft_m: Some(5.1),
        }
    }

    fn waypoint(name: &str, lat: f64, lon: f64) -> VoyageWaypointInput {
        VoyageWaypointInput {
            name: name.to_string(),
            lat,
            lon,
            leg_speed_kn: None,
            turn_radius_nm: None,
            xtd_port_nm: None,
            xtd_stbd_nm: None,
            chart_ref: String::new(),
            notes: String::new(),
        }
    }

    /// A unique scratch directory for one end-to-end test, removed when the test ends.
    struct Scratch(PathBuf);

    impl Scratch {
        fn new(label: &str) -> Self {
            let unique = SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|elapsed| elapsed.as_nanos())
                .unwrap_or(0);
            let path = std::env::temp_dir().join(format!("rp-voyage-{label}-{unique}"));
            fs::create_dir_all(&path).expect("scratch directory");
            Self(path)
        }

        fn path(&self) -> &std::path::Path {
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

    #[test]
    fn a_voyage_round_trips_through_the_table() {
        let conn = test_connection();
        let stored_draft = draft("MV Example passage").normalized().expect("normalized");
        let id = insert_voyage(&conn, &stored_draft, 1_800_000_100).expect("insert");

        let read_back = read_voyage(&conn, id).expect("read").expect("a row");
        assert_eq!(read_back.id, id);
        assert_eq!(read_back.name, "MV Example passage");
        assert_eq!(read_back.departure_port, "Valletta");
        assert_eq!(read_back.planned_etd_epoch_secs, 1_800_000_000);
        assert_eq!(read_back.planned_speed_kn, Some(12.5));
        assert_eq!(read_back.status, "draft");
        assert_eq!(read_back.created_epoch_secs, 1_800_000_100);
        assert_eq!(read_back.updated_epoch_secs, 1_800_000_100);
    }

    #[test]
    fn an_unstated_measurement_stays_null_never_zero() {
        let conn = test_connection();
        let sparse = VoyageDraft {
            name: "Unplanned".to_string(),
            planned_speed_kn: None,
            vessel_id: None,
            planned_etd_epoch_secs: 0,
            status: "draft".to_string(),
            ..VoyageDraft::default()
        }
        .normalized()
        .expect("normalized");
        let id = insert_voyage(&conn, &sparse, 1_700_000_000).expect("insert");
        let read_back = read_voyage(&conn, id).expect("read").expect("a row");

        // "Not stated" and "zero" are different facts (Rule 11) — a NULL stays NULL, a zero ETD
        // stays the documented "ETD not planned" sentinel.
        assert_eq!(read_back.planned_speed_kn, None);
        assert_eq!(read_back.vessel_id, None);
        assert_eq!(read_back.planned_etd_epoch_secs, 0);
    }

    #[test]
    fn update_preserves_created_and_moves_updated() {
        let conn = test_connection();
        let id = insert_voyage(&conn, &draft("First name"), 1_800_000_000).expect("insert");

        let changed = draft("Second name").normalized().expect("normalized");
        assert!(update_voyage(&conn, id, &changed, 1_800_000_500).expect("update"));

        let read_back = read_voyage(&conn, id).expect("read").expect("a row");
        assert_eq!(read_back.name, "Second name");
        assert_eq!(read_back.created_epoch_secs, 1_800_000_000);
        assert_eq!(read_back.updated_epoch_secs, 1_800_000_500);

        // An id that does not exist changes nothing and says so.
        assert!(!update_voyage(&conn, 999, &changed, 1_800_000_600).expect("update"));
    }

    #[test]
    fn list_reports_the_newest_updated_first_with_measured_counts() {
        let mut conn = test_connection();
        let older = insert_voyage(&conn, &draft("Older"), 1_800_000_000).expect("insert");
        let newer = insert_voyage(&conn, &draft("Newer"), 1_800_000_100).expect("insert");
        write_waypoints_tx(
            &mut conn,
            newer,
            &[waypoint("WP1", 35.9, 14.5), waypoint("WP2", 36.0, 14.6)],
        )
        .expect("waypoints");
        // The replace moved `newer.updated_epoch_secs` to "now"; pin an explicit order so the
        // assertion is about the query, not the clock.
        conn.execute(
            "UPDATE voyages SET updated_epoch_secs = 1_800_000_200 WHERE id = ?1",
            params![newer],
        )
        .expect("stamp");

        let listed = list_voyages_in(&conn).expect("list");
        assert_eq!(listed.len(), 2);
        assert_eq!(listed[0].id, newer, "the newest-touched voyage is first");
        assert_eq!(listed[0].waypoint_count, 2, "the count is measured");
        assert_eq!(listed[1].id, older);
        assert_eq!(listed[1].waypoint_count, 0);
    }

    #[test]
    fn waypoint_replace_assigns_seq_order_from_array_position() {
        let mut conn = test_connection();
        let id = insert_voyage(&conn, &draft("Passage"), 1_800_000_000).expect("insert");

        let inputs = vec![
            waypoint("Start", 35.9, 14.5),
            waypoint("Mid", 36.0, 14.6),
            waypoint("End", 36.1, 14.7),
        ];
        let stored = write_waypoints_tx(&mut conn, id, &inputs).expect("replace");

        assert_eq!(stored.len(), 3);
        for (index, row) in stored.iter().enumerate() {
            assert_eq!(row.seq_order, index as i64, "seq_order is the array position");
            assert_eq!(row.voyage_id, id);
        }
        assert_eq!(
            stored.iter().map(|row| row.name.as_str()).collect::<Vec<_>>(),
            vec!["Start", "Mid", "End"]
        );

        let read_back = read_waypoints(&conn, id).expect("read");
        assert_eq!(read_back, stored, "the answer is the stored row set");

        // The replace moved the voyage's stamp off the inserted fixture value (its content changed).
        let voyage = read_voyage(&conn, id).expect("read").expect("a row");
        assert!(
            voyage.updated_epoch_secs > 1_600_000_000 && voyage.updated_epoch_secs != 1_800_000_000,
            "the replace must stamp the voyage from the real clock, got {}",
            voyage.updated_epoch_secs
        );
    }

    #[test]
    fn a_reorder_rewrites_the_list_atomically() {
        let mut conn = test_connection();
        let id = insert_voyage(&conn, &draft("Passage"), 1_800_000_000).expect("insert");
        write_waypoints_tx(
            &mut conn,
            id,
            &[
                waypoint("A", 35.9, 14.5),
                waypoint("B", 36.0, 14.6),
                waypoint("C", 36.1, 14.7),
            ],
        )
        .expect("first replace");

        let reordered = write_waypoints_tx(
            &mut conn,
            id,
            &[
                waypoint("C", 36.1, 14.7),
                waypoint("B", 36.0, 14.6),
                waypoint("A", 35.9, 14.5),
            ],
        )
        .expect("reorder");

        assert_eq!(
            reordered.iter().map(|row| row.name.as_str()).collect::<Vec<_>>(),
            vec!["C", "B", "A"],
            "the second replace is the new order, with no duplicates left behind"
        );
        assert_eq!(
            reordered.iter().map(|row| row.seq_order).collect::<Vec<_>>(),
            vec![0, 1, 2]
        );
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM voyage_waypoints", [], |row| row.get(0))
            .expect("count");
        assert_eq!(count, 3, "a reorder must not accumulate rows");
    }

    #[test]
    fn an_empty_list_clears_the_waypoints() {
        let mut conn = test_connection();
        let id = insert_voyage(&conn, &draft("Passage"), 1_800_000_000).expect("insert");
        write_waypoints_tx(&mut conn, id, &[waypoint("A", 35.9, 14.5)]).expect("replace");
        let cleared = write_waypoints_tx(&mut conn, id, &[]).expect("clear");
        assert!(cleared.is_empty());
        assert!(read_waypoints(&conn, id).expect("read").is_empty());
    }

    #[test]
    fn a_failing_insert_rolls_the_whole_replace_back() {
        let mut conn = test_connection();
        let id = insert_voyage(&conn, &draft("Passage"), 1_800_000_000).expect("insert");
        write_waypoints_tx(&mut conn, id, &[waypoint("A", 35.9, 14.5), waypoint("B", 36.0, 14.6)])
            .expect("seed");

        // Bypass `normalized()` deliberately: this is what a caller that forgot validation would
        // send.  The schema's `CHECK (lat >= -90 …)` refuses the second row AFTER the DELETE has
        // already run, and the transaction must put the previous list back intact.
        let broken = vec![waypoint("C", 36.1, 14.7), waypoint("Off sphere", 91.0, 14.5)];
        let err = write_waypoints_tx(&mut conn, id, &broken)
            .expect_err("a latitude of 91 must be refused by the schema");
        assert!(err.contains("waypoint 2"), "unexpected message: {err}");

        let survivors = read_waypoints(&conn, id).expect("read");
        assert_eq!(
            survivors.iter().map(|row| row.name.as_str()).collect::<Vec<_>>(),
            vec!["A", "B"],
            "a failed replace must leave the previous waypoint list intact"
        );
    }

    #[test]
    fn an_unknown_voyage_cannot_take_waypoints() {
        let mut conn = test_connection();
        let err = write_waypoints_tx(&mut conn, 999, &[waypoint("A", 35.9, 14.5)])
            .expect_err("a missing voyage must be refused");
        assert!(err.contains("voyage 999 does not exist"), "unexpected message: {err}");
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM voyage_waypoints", [], |row| row.get(0))
            .expect("count");
        assert_eq!(count, 0, "a refused replace writes nothing");
    }

    #[test]
    fn no_derived_columns_are_stored() {
        // Rule 11: the database keeps the INPUTS only.  Course, distance, cumulative totals,
        // elapsed time and ETA are computed on the fly by `src/voyage.ts`; a stored derivation
        // would drift the moment a waypoint moved.
        let conn = test_connection();
        for (table, forbidden) in [
            (
                "voyages",
                ["distance", "cumulative", "elapsed", "course", "eta", "total"],
            ),
            (
                "voyage_waypoints",
                ["distance", "cumulative", "elapsed", "course", "eta", "total"],
            ),
        ] {
            let mut statement = conn
                .prepare(&format!("SELECT name FROM pragma_table_info('{table}')"))
                .expect("pragma");
            let columns: Vec<String> = statement
                .query_map([], |row| row.get(0))
                .expect("columns")
                .collect::<rusqlite::Result<Vec<String>>>()
                .expect("names");
            for column in &columns {
                for word in forbidden {
                    assert!(
                        !column.to_ascii_lowercase().contains(word),
                        "{table}.{column} looks like a stored derived value ({word})"
                    );
                }
            }
        }
    }

    #[test]
    fn the_schema_refuses_bad_rows_behind_normalized() {
        let conn = test_connection();
        let id = insert_voyage(&conn, &draft("Passage"), 1_800_000_000).expect("insert");

        // A blank name (the second guard behind `VoyageDraft::normalized`).
        assert!(conn
            .execute(
                "INSERT INTO voyages (name) VALUES ('   ')",
                [],
            )
            .is_err());

        // A status outside the vocabulary.
        assert!(conn
            .execute(
                "UPDATE voyages SET status = 'planned' WHERE id = ?1",
                params![id],
            )
            .is_err());

        // A speed outside (0, 60] kn.
        assert!(conn
            .execute(
                "UPDATE voyages SET planned_speed_kn = 0 WHERE id = ?1",
                params![id],
            )
            .is_err());
        assert!(conn
            .execute(
                "UPDATE voyages SET planned_speed_kn = 61 WHERE id = ?1",
                params![id],
            )
            .is_err());

        // A waypoint off the sphere, and a duplicate (voyage_id, seq_order).
        assert!(conn
            .execute(
                "INSERT INTO voyage_waypoints (voyage_id, seq_order, lat, lon) VALUES (?1, 0, 91, 14)",
                params![id],
            )
            .is_err());
        assert!(conn
            .execute(
                "INSERT INTO voyage_waypoints (voyage_id, seq_order, lat, lon) VALUES (?1, 0, 35.9, 14.5)",
                params![id],
            )
            .is_ok());
        assert!(conn
            .execute(
                "INSERT INTO voyage_waypoints (voyage_id, seq_order, lat, lon) VALUES (?1, 0, 36.0, 14.6)",
                params![id],
            )
            .is_err());
    }

    #[test]
    fn delete_cascades_to_the_waypoints() {
        let mut conn = test_connection();
        let id = insert_voyage(&conn, &draft("Passage"), 1_800_000_000).expect("insert");
        write_waypoints_tx(&mut conn, id, &[waypoint("A", 35.9, 14.5), waypoint("B", 36.0, 14.6)])
            .expect("seed");

        // `configure()` enabled `foreign_keys` — the cascade is real, not decorative.
        assert!(delete_voyage_in(&conn, id).expect("delete"));
        let orphans: i64 = conn
            .query_row("SELECT COUNT(*) FROM voyage_waypoints", [], |row| row.get(0))
            .expect("count");
        assert_eq!(orphans, 0, "deleting a voyage must remove its waypoints");
        assert!(read_voyage(&conn, id).expect("read").is_none());
        assert!(
            !delete_voyage_in(&conn, id).expect("second delete"),
            "deleting a missing voyage answers false, not an error"
        );
    }

    #[test]
    fn a_blank_name_is_refused_and_names_the_field() {
        let err = VoyageDraft {
            name: "   ".to_string(),
            status: "draft".to_string(),
            ..VoyageDraft::default()
        }
        .normalized()
        .expect_err("a nameless voyage must be refused");
        assert!(err.contains("name is required"), "unexpected message: {err}");

        let long_port = VoyageDraft {
            name: "MV Example".to_string(),
            departure_port: "X".repeat(MAX_FIELD_CHARS + 1),
            status: "draft".to_string(),
            ..VoyageDraft::default()
        }
        .normalized()
        .expect_err("an over-long port must be refused");
        assert!(
            long_port.contains("departure port"),
            "the refusal must name the field: {long_port}"
        );
    }

    #[test]
    fn impossible_values_are_refused_and_name_the_field() {
        let refused_status = VoyageDraft {
            name: "MV Example".to_string(),
            status: "planned".to_string(),
            ..VoyageDraft::default()
        }
        .normalized()
        .expect_err("a status outside the vocabulary must be refused");
        assert!(refused_status.contains("status"), "unexpected: {refused_status}");

        let zero_speed = VoyageDraft {
            name: "MV Example".to_string(),
            status: "draft".to_string(),
            planned_speed_kn: Some(0.0),
            ..VoyageDraft::default()
        }
        .normalized()
        .expect_err("a zero speed has no arrival time");
        assert!(
            zero_speed.contains("planned speed"),
            "unexpected message: {zero_speed}"
        );

        let too_fast = VoyageDraft {
            name: "MV Example".to_string(),
            status: "draft".to_string(),
            planned_speed_kn: Some(MAX_SPEED_KN + 1.0),
            ..VoyageDraft::default()
        }
        .normalized()
        .expect_err("a 61 kn passage is a typo");
        assert!(too_fast.contains("planned speed"), "unexpected: {too_fast}");

        let nan_speed = VoyageDraft {
            name: "MV Example".to_string(),
            status: "draft".to_string(),
            planned_speed_kn: Some(f64::NAN),
            ..VoyageDraft::default()
        }
        .normalized()
        .expect_err("NaN is not a speed");
        assert!(nan_speed.contains("planned speed"), "unexpected: {nan_speed}");

        // A 13-digit millisecond epoch must not silently land in the year 58000.
        let millis = VoyageDraft {
            name: "MV Example".to_string(),
            status: "draft".to_string(),
            planned_etd_epoch_secs: 1_800_000_000_000,
            ..VoyageDraft::default()
        }
        .normalized()
        .expect_err("a millisecond epoch must be refused");
        assert!(millis.contains("milliseconds"), "unexpected: {millis}");

        let negative_etd = VoyageDraft {
            name: "MV Example".to_string(),
            status: "draft".to_string(),
            planned_etd_epoch_secs: -5,
            ..VoyageDraft::default()
        }
        .normalized()
        .expect_err("a negative ETD must be refused");
        assert!(negative_etd.contains("ETD"), "unexpected: {negative_etd}");

        // Waypoint values: the sphere, the speed band and the clearance floor.
        let off_sphere = VoyageWaypointInput {
            lat: 91.0,
            ..waypoint("W", 0.0, 0.0)
        }
        .normalized()
        .expect_err("a latitude of 91 is off the sphere");
        assert!(off_sphere.contains("latitude"), "unexpected: {off_sphere}");

        let off_globe = VoyageWaypointInput {
            lon: 181.0,
            ..waypoint("W", 0.0, 0.0)
        }
        .normalized()
        .expect_err("a longitude of 181 is off the sphere");
        assert!(off_globe.contains("longitude"), "unexpected: {off_globe}");

        let negative_xtd = VoyageWaypointInput {
            xtd_port_nm: Some(-0.5),
            ..waypoint("W", 35.9, 14.5)
        }
        .normalized()
        .expect_err("a negative XTD is not a clearance");
        assert!(negative_xtd.contains("port XTD"), "unexpected: {negative_xtd}");

        let leg_speed = VoyageWaypointInput {
            leg_speed_kn: Some(f64::INFINITY),
            ..waypoint("W", 35.9, 14.5)
        }
        .normalized()
        .expect_err("an infinite leg speed is not a speed");
        assert!(leg_speed.contains("leg speed"), "unexpected: {leg_speed}");
    }

    #[test]
    fn valid_values_are_trimmed() {
        let normalized = VoyageDraft {
            name: "  MV Example  ".to_string(),
            departure_port: " Valletta ".to_string(),
            status: " draft ".to_string(),
            notes: "  note  ".to_string(),
            ..draft("x")
        }
        .normalized()
        .expect("normalized");
        assert_eq!(normalized.name, "MV Example");
        assert_eq!(normalized.departure_port, "Valletta");
        assert_eq!(normalized.status, "draft");
        assert_eq!(normalized.notes, "note");

        let fix = VoyageWaypointInput {
            name: "  WP1  ".to_string(),
            chart_ref: " 1234 ".to_string(),
            ..waypoint("x", 35.9, 14.5)
        }
        .normalized()
        .expect("normalized");
        assert_eq!(fix.name, "WP1");
        assert_eq!(fix.chart_ref, "1234");
    }

    #[test]
    fn the_whole_crud_path_works_through_the_database_handle() {
        let scratch = Scratch::new("crud");
        let db = Db::open(scratch.path()).expect("open");

        let created = create_voyage(&db, &draft("Passage one").normalized().expect("normalized"))
            .expect("create");
        assert!(created.id > 0);
        assert!(created.created_epoch_secs > 1_600_000_000);

        let listed = list_voyages(&db).expect("list");
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].waypoint_count, 0);

        let stored = replace_voyage_waypoints(
            &db,
            created.id,
            vec![waypoint("Start", 35.9, 14.5), waypoint("End", 36.1, 14.7)],
        )
        .expect("replace");
        assert_eq!(stored.len(), 2);

        let detail = load_voyage_detail(&db, created.id)
            .expect("detail")
            .expect("a voyage");
        assert_eq!(detail.voyage.name, "Passage one");
        assert_eq!(detail.waypoints.len(), 2);
        assert_eq!(detail.waypoints[1].name, "End");

        let updated = update_voyage_record(
            &db,
            created.id,
            &VoyageDraft {
                name: "Passage renamed".to_string(),
                status: "active".to_string(),
                ..draft("x").normalized().expect("normalized")
            },
        )
        .expect("update");
        assert_eq!(updated.name, "Passage renamed");
        assert_eq!(updated.status, "active");
        assert_eq!(updated.created_epoch_secs, created.created_epoch_secs);

        assert!(load_voyage_detail(&db, 999).expect("detail").is_none());
        assert!(delete_voyage(&db, created.id).expect("delete"));
        assert!(!delete_voyage(&db, created.id).expect("second delete"));
        assert!(list_voyages(&db).expect("list").is_empty());
        assert!(
            load_voyage_detail(&db, created.id).expect("detail").is_none(),
            "the cascade removed the waypoints with the voyage"
        );
    }

    #[test]
    fn v012_defaults_and_expected_drafts_round_trip() {
        let conn = test_connection();
        let stored_draft = draft("V012 passage").normalized().expect("normalized");
        let id = insert_voyage(&conn, &stored_draft, 1_800_000_000).expect("insert");
        let read_back = read_voyage(&conn, id).expect("read").expect("a row");

        assert_eq!(read_back.default_calc_method, "great_circle");
        assert_eq!(read_back.default_wp_symbol, "wp_circle");
        assert_eq!(read_back.departure_tz, "Europe/Malta");
        assert_eq!(read_back.arrival_tz, "Europe/Rome");
        assert_eq!(read_back.fore_draft_m, Some(5.2));
        assert_eq!(read_back.aft_draft_m, Some(5.6));
        assert_eq!(read_back.mean_draft_m, Some(5.4));
        assert_eq!(read_back.lightest_draft_m, Some(5.1));
    }

    #[test]
    fn v012_defaults_refuse_bad_values_and_name_the_field() {
        // An absent method takes the schema default (mercator).
        let absent = VoyageDraft {
            name: "MV Example".to_string(),
            status: "draft".to_string(),
            ..VoyageDraft::default()
        }
        .normalized()
        .expect("an absent method defaults to mercator");
        assert_eq!(absent.default_calc_method, "mercator");

        let bad_method = VoyageDraft {
            default_calc_method: "rhumb".to_string(),
            ..draft("x")
        }
        .normalized()
        .expect_err("a method outside the vocabulary must be refused");
        assert!(
            bad_method.contains("calculation method"),
            "unexpected message: {bad_method}"
        );

        let bad_tz = VoyageDraft {
            arrival_tz: "Europe Malta".to_string(),
            ..draft("x")
        }
        .normalized()
        .expect_err("a time zone with a space is not an IANA identifier");
        assert!(
            bad_tz.contains("arrival time zone"),
            "unexpected message: {bad_tz}"
        );

        let long_tz = VoyageDraft {
            departure_tz: "A".repeat(MAX_TZ_CHARS + 1),
            ..draft("x")
        }
        .normalized()
        .expect_err("an over-long time zone must be refused");
        assert!(
            long_tz.contains("departure time zone"),
            "unexpected message: {long_tz}"
        );

        let long_symbol = VoyageDraft {
            default_wp_symbol: "W".repeat(MAX_SYMBOL_CHARS + 1),
            ..draft("x")
        }
        .normalized()
        .expect_err("an over-long waypoint symbol must be refused");
        assert!(
            long_symbol.contains("waypoint symbol"),
            "unexpected message: {long_symbol}"
        );

        let negative_draft = VoyageDraft {
            fore_draft_m: Some(-1.0),
            ..draft("x")
        }
        .normalized()
        .expect_err("a negative draft is not a draft");
        assert!(
            negative_draft.contains("fore draft"),
            "unexpected message: {negative_draft}"
        );

        let deep_draft = VoyageDraft {
            lightest_draft_m: Some(MAX_DRAFT_M + 1.0),
            ..draft("x")
        }
        .normalized()
        .expect_err("a 101 m draft is a typo");
        assert!(
            deep_draft.contains("lightest draft"),
            "unexpected message: {deep_draft}"
        );

        let nan_draft = VoyageDraft {
            mean_draft_m: Some(f64::NAN),
            ..draft("x")
        }
        .normalized()
        .expect_err("NaN is not a draft");
        assert!(
            nan_draft.contains("mean draft"),
            "unexpected message: {nan_draft}"
        );
    }

    #[test]
    fn the_schema_refuses_an_unknown_calc_method_and_a_negative_draft() {
        let conn = test_connection();
        let id = insert_voyage(&conn, &draft("Passage"), 1_800_000_000).expect("insert");
        assert!(conn
            .execute(
                "UPDATE voyages SET default_calc_method = 'rhumb' WHERE id = ?1",
                params![id],
            )
            .is_err());
        assert!(conn
            .execute(
                "UPDATE voyages SET fore_draft_m = -1 WHERE id = ?1",
                params![id],
            )
            .is_err());
        assert!(conn
            .execute(
                "UPDATE voyages SET fore_draft_m = 101 WHERE id = ?1",
                params![id],
            )
            .is_err());
    }
}










