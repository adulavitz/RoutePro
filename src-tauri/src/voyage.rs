// src-tauri/src/voyage.rs
// The voyage: the operational BRM dossier created from a route (V013).
//
// A voyage is NOT a second copy of the route.  It REFERENCES one (`route_id`, ON DELETE RESTRICT),
// remembers the route's fingerprint at creation/last acknowledge (`route_fingerprint`) so an open
// voyage can show a non-blocking "the route changed" notice, and carries the passage data: ETD,
// ETA, time zones, expected drafts and notes.  Closing a voyage (`close_voyage`) bakes a
// hardcopy-ready PDF audit snapshot into the data root and archives the row — the dossier is
// frozen behind that PDF and refuses further edits; the PDF's relative path, byte count and
// SHA-256 are recorded on the row.  Closing never clones waypoints: the route stays the one
// geometry, the PDF is the frozen record.
//
// Rule 11 owns the shape (rows in SQLite, records over the bridge); Rule 3 the clock (timestamps
// stamped here).  Every write answers with the row read back; nothing here logs a field value
// beyond the voyage's name, id and stamp.

use std::fs;
use std::sync::Arc;

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::State;

use crate::db::{self, Db};
use crate::report::{self, ReportMeta, ReportOrientation, ReportSpec};
use crate::route::{
    self, bounded_draft, bounded_text, valid_tz, Route, RouteDraft, RouteWaypoint, MAX_FIELD_CHARS,
    MAX_NOTES_CHARS, MAX_TZ_CHARS,
};
use crate::settings::get_current_epoch_secs;
use crate::vessel;

/// The latest plausible planned ETD/ETA (2100-01-01T00:00:00Z, epoch seconds).  A larger value is
/// a millisecond timestamp sent where seconds were expected.
const MAX_PLANNED_EPOCH_SECS: i64 = 4_102_444_800;

/// Subdirectory of the data root that holds baked voyage audit PDFs (relative in the row).
const AUDIT_DIR: &str = "voyages";

/// One voyage dossier — the mirror in `src/types.ts` is field-for-field (Rule 11).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Voyage {
    pub id: i64,
    /// The route this voyage was created from (`route_delete` refuses while a voyage uses it).
    pub route_id: i64,
    /// The route's fingerprint when this voyage was created or last acknowledged (or updated).
    pub route_fingerprint: String,
    pub name: String,
    /// One of `draft`, `active`, `archived`.
    pub status: String,
    pub departure_port: String,
    pub destination_port: String,
    /// i64 epoch seconds; `0` = not planned.
    pub planned_etd_epoch_secs: i64,
    /// i64 epoch seconds; `0` = not planned.
    pub planned_eta_epoch_secs: i64,
    /// IANA identifiers as recorded; `''` = not stated.
    pub departure_tz: String,
    pub arrival_tz: String,
    /// Expected drafts of the passage, in metres; `None` = "not recorded" (NULL).
    pub fore_draft_m: Option<f64>,
    pub aft_draft_m: Option<f64>,
    pub mean_draft_m: Option<f64>,
    pub lightest_draft_m: Option<f64>,
    pub notes: String,
    /// Squat / UKC narrative beside the expected drafts (V016); `''` = not stated.
    pub squat_ukc_notes: String,
    /// Passage-briefing blocks (V016): pilotage, weather, tides & currents, VTS / contingency.
    pub pilotage_notes: String,
    pub weather_notes: String,
    pub tides_currents_notes: String,
    pub vts_contingency_notes: String,
    pub created_epoch_secs: i64,
    pub updated_epoch_secs: i64,
    /// The baked audit snapshot (relative to the data root, `/`-separated); `''` until closed.
    pub audit_pdf_relative_path: String,
    pub audit_pdf_bytes: i64,
    pub audit_pdf_sha256: String,
    /// Epoch seconds the voyage was closed; `0` = still open.
    pub closed_epoch_secs: i64,
    /// The voyage that replaced this one (Copy Voyage); `None` = no supersession (V014).
    pub superseded_by_voyage_id: Option<i64>,
    /// Epoch seconds the operator last answered "Keep Open" to the stale-voyage scan; `0` = never.
    pub stale_ack_epoch_secs: i64,
}

/// The editable half of a voyage — the input for `voyage_create` and `voyage_update`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct VoyageDraft {
    pub route_id: i64,
    pub name: String,
    pub departure_port: String,
    pub destination_port: String,
    pub planned_etd_epoch_secs: i64,
    pub planned_eta_epoch_secs: i64,
    pub departure_tz: String,
    pub arrival_tz: String,
    pub fore_draft_m: Option<f64>,
    pub aft_draft_m: Option<f64>,
    pub mean_draft_m: Option<f64>,
    pub lightest_draft_m: Option<f64>,
    pub notes: String,
    pub squat_ukc_notes: String,
    pub pilotage_notes: String,
    pub weather_notes: String,
    pub tides_currents_notes: String,
    pub vts_contingency_notes: String,
}

/// One row of `voyage_list`: the dossier header plus its route's name.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct VoyageSummary {
    pub id: i64,
    pub route_id: i64,
    pub route_name: String,
    pub name: String,
    pub status: String,
    pub departure_port: String,
    pub destination_port: String,
    pub planned_etd_epoch_secs: i64,
    pub updated_epoch_secs: i64,
    /// Epoch seconds the operator last answered "Keep Open" to the stale scan; `0` = never (V014).
    pub stale_ack_epoch_secs: i64,
    /// Epoch seconds the voyage was closed; `0` = still open.
    pub closed_epoch_secs: i64,
    /// The baked audit snapshot (relative to the data root); `""` until closed.
    pub audit_pdf_relative_path: String,
    /// The voyage that replaced this one (Copy Voyage); `None` = no supersession (V014).
    pub superseded_by_voyage_id: Option<i64>,
}

/// The dossier plus the route's name and its CURRENT fingerprint — the view compares
/// `route_fingerprint` with `voyage.route_fingerprint` to raise the route-changed notice.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct VoyageDetail {
    pub voyage: Voyage,
    pub route_name: String,
    pub route_fingerprint: String,
}

impl VoyageDraft {
    /// Trims every field and refuses what cannot describe a voyage — the trust boundary.
    pub(crate) fn normalized(self) -> Result<Self, String> {
        let trimmed = Self {
            route_id: self.route_id,
            name: self.name.trim().to_string(),
            departure_port: self.departure_port.trim().to_string(),
            destination_port: self.destination_port.trim().to_string(),
            planned_etd_epoch_secs: self.planned_etd_epoch_secs,
            planned_eta_epoch_secs: self.planned_eta_epoch_secs,
            departure_tz: self.departure_tz.trim().to_string(),
            arrival_tz: self.arrival_tz.trim().to_string(),
            fore_draft_m: self.fore_draft_m,
            aft_draft_m: self.aft_draft_m,
            mean_draft_m: self.mean_draft_m,
            lightest_draft_m: self.lightest_draft_m,
            notes: self.notes.trim().to_string(),
            squat_ukc_notes: self.squat_ukc_notes.trim().to_string(),
            pilotage_notes: self.pilotage_notes.trim().to_string(),
            weather_notes: self.weather_notes.trim().to_string(),
            tides_currents_notes: self.tides_currents_notes.trim().to_string(),
            vts_contingency_notes: self.vts_contingency_notes.trim().to_string(),
        };

        if trimmed.route_id <= 0 {
            return Err("a voyage needs a route — pick one from Routes".to_string());
        }
        if trimmed.name.is_empty() {
            return Err("a voyage name is required".to_string());
        }
        bounded_text("voyage name", &trimmed.name, MAX_FIELD_CHARS)?;
        bounded_text("departure port", &trimmed.departure_port, MAX_FIELD_CHARS)?;
        bounded_text("destination port", &trimmed.destination_port, MAX_FIELD_CHARS)?;
        bounded_text("notes", &trimmed.notes, MAX_NOTES_CHARS)?;
        bounded_text("squat / UKC notes", &trimmed.squat_ukc_notes, MAX_NOTES_CHARS)?;
        bounded_text("pilotage notes", &trimmed.pilotage_notes, MAX_NOTES_CHARS)?;
        bounded_text("weather notes", &trimmed.weather_notes, MAX_NOTES_CHARS)?;
        bounded_text(
            "tides & currents notes",
            &trimmed.tides_currents_notes,
            MAX_NOTES_CHARS,
        )?;
        bounded_text(
            "VTS / contingency notes",
            &trimmed.vts_contingency_notes,
            MAX_NOTES_CHARS,
        )?;

        for (label, value) in [
            ("planned ETD", trimmed.planned_etd_epoch_secs),
            ("planned ETA", trimmed.planned_eta_epoch_secs),
        ] {
            if value < 0 {
                return Err(format!("the {label} cannot be negative (read {value})"));
            }
            if value > MAX_PLANNED_EPOCH_SECS {
                return Err(format!(
                    "the {label} is {value}; an epoch in seconds is at most {MAX_PLANNED_EPOCH_SECS} (year 2100) — a larger value looks like milliseconds"
                ));
            }
        }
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

const VOYAGE_COLUMNS: &str = "id, route_id, route_fingerprint, name, status, departure_port, \
    destination_port, planned_etd_epoch_secs, planned_eta_epoch_secs, departure_tz, arrival_tz, \
    fore_draft_m, aft_draft_m, mean_draft_m, lightest_draft_m, notes, created_epoch_secs, \
    updated_epoch_secs, audit_pdf_relative_path, audit_pdf_bytes, audit_pdf_sha256, \
    closed_epoch_secs, superseded_by_voyage_id, stale_ack_epoch_secs, squat_ukc_notes, \
    pilotage_notes, weather_notes, tides_currents_notes, vts_contingency_notes";

fn voyage_from_row(row: &Row<'_>) -> rusqlite::Result<Voyage> {
    Ok(Voyage {
        id: row.get(0)?,
        route_id: row.get(1)?,
        route_fingerprint: row.get(2)?,
        name: row.get(3)?,
        status: row.get(4)?,
        departure_port: row.get(5)?,
        destination_port: row.get(6)?,
        planned_etd_epoch_secs: row.get(7)?,
        planned_eta_epoch_secs: row.get(8)?,
        departure_tz: row.get(9)?,
        arrival_tz: row.get(10)?,
        fore_draft_m: row.get(11)?,
        aft_draft_m: row.get(12)?,
        mean_draft_m: row.get(13)?,
        lightest_draft_m: row.get(14)?,
        notes: row.get(15)?,
        created_epoch_secs: row.get(16)?,
        updated_epoch_secs: row.get(17)?,
        audit_pdf_relative_path: row.get(18)?,
        audit_pdf_bytes: row.get(19)?,
        audit_pdf_sha256: row.get(20)?,
        closed_epoch_secs: row.get(21)?,
        superseded_by_voyage_id: row.get(22)?,
        stale_ack_epoch_secs: row.get(23)?,
        squat_ukc_notes: row.get(24)?,
        pilotage_notes: row.get(25)?,
        weather_notes: row.get(26)?,
        tides_currents_notes: row.get(27)?,
        vts_contingency_notes: row.get(28)?,
    })
}

/// The one read of a voyage, or `None` when the id does not exist.
fn read_voyage(conn: &Connection, id: i64) -> rusqlite::Result<Option<Voyage>> {
    conn.query_row(
        &format!("SELECT {VOYAGE_COLUMNS} FROM voyages WHERE id = ?1"),
        params![id],
        voyage_from_row,
    )
    .optional()
}

/// The list query: every voyage, newest-touched first, with its route's name.
fn list_voyages_in(conn: &Connection) -> rusqlite::Result<Vec<VoyageSummary>> {
    let mut statement = conn.prepare(
        "SELECT v.id, v.route_id, COALESCE(r.name, ''), v.name, v.status, v.departure_port, \
                v.destination_port, v.planned_etd_epoch_secs, v.updated_epoch_secs, \
                v.stale_ack_epoch_secs, v.closed_epoch_secs, v.audit_pdf_relative_path, \
                v.superseded_by_voyage_id \
           FROM voyages v \
           LEFT JOIN routes r ON r.id = v.route_id \
          ORDER BY v.updated_epoch_secs DESC, v.id DESC",
    )?;
    let rows = statement.query_map([], |row| {
        Ok(VoyageSummary {
            id: row.get(0)?,
            route_id: row.get(1)?,
            route_name: row.get(2)?,
            name: row.get(3)?,
            status: row.get(4)?,
            departure_port: row.get(5)?,
            destination_port: row.get(6)?,
            planned_etd_epoch_secs: row.get(7)?,
            updated_epoch_secs: row.get(8)?,
            stale_ack_epoch_secs: row.get(9)?,
            closed_epoch_secs: row.get(10)?,
            audit_pdf_relative_path: row.get(11)?,
            superseded_by_voyage_id: row.get(12)?,
        })
    })?;
    rows.collect()
}

/// Inserts one voyage and answers with its id; `created` and `updated` are both `now`.
fn insert_voyage(
    conn: &Connection,
    draft: &VoyageDraft,
    fingerprint: &str,
    now: i64,
) -> rusqlite::Result<i64> {
    conn.execute(
        "INSERT INTO voyages (route_id, route_fingerprint, name, departure_port, destination_port, \
                              planned_etd_epoch_secs, planned_eta_epoch_secs, departure_tz, \
                              arrival_tz, fore_draft_m, aft_draft_m, mean_draft_m, \
                              lightest_draft_m, notes, squat_ukc_notes, pilotage_notes, \
                              weather_notes, tides_currents_notes, vts_contingency_notes, \
                              created_epoch_secs, updated_epoch_secs) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, \
                 ?18, ?19, ?20, ?20)",
        params![
            draft.route_id,
            fingerprint,
            draft.name,
            draft.departure_port,
            draft.destination_port,
            draft.planned_etd_epoch_secs,
            draft.planned_eta_epoch_secs,
            draft.departure_tz,
            draft.arrival_tz,
            draft.fore_draft_m,
            draft.aft_draft_m,
            draft.mean_draft_m,
            draft.lightest_draft_m,
            draft.notes,
            draft.squat_ukc_notes,
            draft.pilotage_notes,
            draft.weather_notes,
            draft.tides_currents_notes,
            draft.vts_contingency_notes,
            now,
        ],
    )?;
    Ok(conn.last_insert_rowid())
}

/// Overwrites one voyage's editable fields and re-baselines the route fingerprint (the operator
/// is looking at the voyage, so an explicit save accepts the route as it stands).  Never touches
/// an archived row: `false` when the id does not exist OR the voyage is frozen.
fn update_voyage(
    conn: &Connection,
    id: i64,
    draft: &VoyageDraft,
    fingerprint: &str,
    now: i64,
) -> rusqlite::Result<bool> {
    let changed = conn.execute(
        "UPDATE voyages \
            SET route_id = ?1, route_fingerprint = ?2, name = ?3, departure_port = ?4, \
                destination_port = ?5, planned_etd_epoch_secs = ?6, planned_eta_epoch_secs = ?7, \
                departure_tz = ?8, arrival_tz = ?9, fore_draft_m = ?10, aft_draft_m = ?11, \
                mean_draft_m = ?12, lightest_draft_m = ?13, notes = ?14, squat_ukc_notes = ?15, \
                pilotage_notes = ?16, weather_notes = ?17, tides_currents_notes = ?18, \
                vts_contingency_notes = ?19, updated_epoch_secs = ?20 \
          WHERE id = ?21 AND status <> 'archived'",
        params![
            draft.route_id,
            fingerprint,
            draft.name,
            draft.departure_port,
            draft.destination_port,
            draft.planned_etd_epoch_secs,
            draft.planned_eta_epoch_secs,
            draft.departure_tz,
            draft.arrival_tz,
            draft.fore_draft_m,
            draft.aft_draft_m,
            draft.mean_draft_m,
            draft.lightest_draft_m,
            draft.notes,
            draft.squat_ukc_notes,
            draft.pilotage_notes,
            draft.weather_notes,
            draft.tides_currents_notes,
            draft.vts_contingency_notes,
            now,
            id,
        ],
    )?;
    Ok(changed > 0)
}

/// Deletes one voyage; `false` when the id did not exist.  The row goes; a baked audit PDF stays
/// on disk as the record.
fn delete_voyage_in(conn: &Connection, id: i64) -> rusqlite::Result<bool> {
    let removed = conn.execute("DELETE FROM voyages WHERE id = ?1", params![id])?;
    Ok(removed > 0)
}

/// The route's current fingerprint, refusing a route that does not exist.
fn current_fingerprint(conn: &Connection, route_id: i64) -> Result<String, String> {
    let route_row = route::read_route(conn, route_id)
        .map_err(|err| format!("the route could not be read ({err})"))?
        .ok_or_else(|| format!("route {route_id} does not exist"))?;
    let waypoints = route::read_waypoints(conn, route_id)
        .map_err(|err| format!("the route's waypoints could not be read ({err})"))?;
    Ok(route::route_fingerprint(&route_row, &waypoints))
}

/// The stored voyages, newest-touched first (with each route's name).
pub(crate) fn list_voyages(db: &Db) -> Result<Vec<VoyageSummary>, String> {
    db.with_conn("list voyages", |conn| list_voyages_in(conn))
}

/// One voyage with its route's name and the route's CURRENT fingerprint.
pub(crate) fn load_voyage_detail(db: &Db, id: i64) -> Result<Option<VoyageDetail>, String> {
    db.with_conn(
        "load voyage detail",
        |conn| -> Result<Option<VoyageDetail>, String> {
            let Some(voyage) = read_voyage(conn, id).map_err(|err| err.to_string())? else {
                return Ok(None);
            };
            let route_row =
                route::read_route(conn, voyage.route_id).map_err(|err| err.to_string())?;
            let waypoints =
                route::read_waypoints(conn, voyage.route_id).map_err(|err| err.to_string())?;
            let route_name = route_row
                .as_ref()
                .map(|row| row.name.clone())
                .unwrap_or_default();
            let route_fingerprint = route_row
                .as_ref()
                .map(|row| route::route_fingerprint(row, &waypoints))
                .unwrap_or_default();
            Ok(Some(VoyageDetail {
                voyage,
                route_name,
                route_fingerprint,
            }))
        },
    )
}

/// Writes one voyage from a route and answers with the row as it was stored.  The stored
/// fingerprint is the route's fingerprint at creation.
pub(crate) fn create_voyage(db: &Db, draft: &VoyageDraft) -> Result<Voyage, String> {
    db.with_conn("create voyage", |conn| -> Result<Option<Voyage>, String> {
        let fingerprint = current_fingerprint(conn, draft.route_id)?;
        let now = get_current_epoch_secs();
        let id = insert_voyage(conn, draft, &fingerprint, now).map_err(|err| err.to_string())?;
        read_voyage(conn, id).map_err(|err| err.to_string())
    })?
    .ok_or_else(|| "the voyage could not be read back after it was created".to_string())
}

/// Overwrites one open voyage's editable fields; an archived voyage is frozen and refused.
pub(crate) fn update_voyage_record(db: &Db, id: i64, draft: &VoyageDraft) -> Result<Voyage, String> {
    db.with_conn("update voyage", |conn| -> Result<Option<Voyage>, String> {
        let existing = read_voyage(conn, id)
            .map_err(|err| err.to_string())?
            .ok_or_else(|| format!("voyage {id} does not exist"))?;
        if existing.status == "archived" {
            return Err(format!(
                "voyage {id} is archived — its audit snapshot is frozen"
            ));
        }
        let fingerprint = current_fingerprint(conn, draft.route_id)?;
        let changed = update_voyage(conn, id, draft, &fingerprint, get_current_epoch_secs())
            .map_err(|err| err.to_string())?;
        if !changed {
            return Err(format!(
                "voyage {id} is archived — its audit snapshot is frozen"
            ));
        }
        read_voyage(conn, id).map_err(|err| err.to_string())
    })?
    .ok_or_else(|| "the voyage could not be read back after it was updated".to_string())
}

/// Deletes one voyage; `false` when the id did not exist.
pub(crate) fn delete_voyage(db: &Db, id: i64) -> Result<bool, String> {
    db.with_conn("delete voyage", |conn| delete_voyage_in(conn, id))
}

/// Re-baselines an open voyage onto its route's current fingerprint (the "Accept changes" action
/// of the route-changed notice).  An archived voyage is frozen and refused.
pub(crate) fn acknowledge_route_change(db: &Db, id: i64) -> Result<Voyage, String> {
    db.with_conn(
        "acknowledge route change",
        |conn| -> Result<Option<Voyage>, String> {
            let existing = read_voyage(conn, id)
                .map_err(|err| err.to_string())?
                .ok_or_else(|| format!("voyage {id} does not exist"))?;
            if existing.status == "archived" {
                return Err(format!(
                    "voyage {id} is archived — its audit snapshot is frozen"
                ));
            }
            let fingerprint = current_fingerprint(conn, existing.route_id)?;
            let changed = conn
                .execute(
                    "UPDATE voyages SET route_fingerprint = ?1, updated_epoch_secs = ?2 \
                      WHERE id = ?3 AND status <> 'archived'",
                    params![fingerprint, get_current_epoch_secs(), id],
                )
                .map_err(|err| err.to_string())?;
            if changed == 0 {
                return Err(format!(
                    "voyage {id} is archived — its audit snapshot is frozen"
                ));
            }
            read_voyage(conn, id).map_err(|err| err.to_string())
        },
    )?
    .ok_or_else(|| "the voyage could not be read back after it was acknowledged".to_string())
}

/// Civil date from days since the Unix epoch (Howard Hinnant's algorithm — no dependency).
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let year = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let month = (if mp < 10 { mp + 3 } else { mp - 9 }) as u32;
    (year + i64::from(month <= 2), month, day)
}

/// `YYYY-MM-DD HH:MM UTC`, or `not recorded` for the zero sentinel.
pub(crate) fn format_utc(epoch: i64) -> String {
    if epoch <= 0 {
        return "not recorded".to_string();
    }
    let days = epoch.div_euclid(86_400);
    let secs = epoch.rem_euclid(86_400);
    let (year, month, day) = civil_from_days(days);
    format!(
        "{year:04}-{month:02}-{day:02} {:02}:{:02} UTC",
        secs / 3_600,
        (secs % 3_600) / 60
    )
}

/// Lowercase hex SHA-256 of the PDF bytes (what the row records as the snapshot's identity).
fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(digest.len() * 2);
    for byte in digest {
        hex.push_str(&format!("{byte:02x}"));
    }
    hex
}

/// `12.5 m`, or `not recorded` — a NULL draft never prints as a fabricated zero.
fn measurement_text(value: Option<f64>, unit: &str) -> String {
    match value {
        Some(number) => format!("{number}{unit}"),
        None => "not recorded".to_string(),
    }
}

/// The hardcopy audit snapshot: header facts, the waypoint list with its overrides, the notes.
/// Derived leg figures are computed on the fly elsewhere and are deliberately not baked — the
/// snapshot shows the stored inputs the voyage was closed on.
fn audit_spec(
    voyage: &Voyage,
    route_row: &Route,
    waypoints: &[RouteWaypoint],
    vessel_rows: Vec<ReportMeta>,
    closed_epoch_secs: i64,
    superseded_by: Option<(i64, String)>,
) -> ReportSpec {
    let mut metadata = vessel_rows;
    metadata.extend([
        ReportMeta { label: "Voyage".to_string(), value: voyage.name.clone() },
        ReportMeta { label: "Route".to_string(), value: route_row.name.clone() },
        ReportMeta { label: "Calculation".to_string(), value: route_row.default_calc_method.clone() },
        ReportMeta { label: "Route speed (kn)".to_string(), value: measurement_text(route_row.planned_speed_kn, "") },
        ReportMeta { label: "Departure port".to_string(), value: if voyage.departure_port.is_empty() { "not recorded".to_string() } else { voyage.departure_port.clone() } },
        ReportMeta { label: "Destination port".to_string(), value: if voyage.destination_port.is_empty() { "not recorded".to_string() } else { voyage.destination_port.clone() } },
        ReportMeta { label: "ETD (UTC)".to_string(), value: format_utc(voyage.planned_etd_epoch_secs) },
        ReportMeta { label: "ETA (UTC)".to_string(), value: format_utc(voyage.planned_eta_epoch_secs) },
        ReportMeta { label: "Departure TZ".to_string(), value: if voyage.departure_tz.is_empty() { "not stated".to_string() } else { voyage.departure_tz.clone() } },
        ReportMeta { label: "Arrival TZ".to_string(), value: if voyage.arrival_tz.is_empty() { "not stated".to_string() } else { voyage.arrival_tz.clone() } },
        ReportMeta { label: "Draft (fore)".to_string(), value: measurement_text(voyage.fore_draft_m, " m") },
        ReportMeta { label: "Draft (aft)".to_string(), value: measurement_text(voyage.aft_draft_m, " m") },
        ReportMeta { label: "Draft (mean)".to_string(), value: measurement_text(voyage.mean_draft_m, " m") },
        ReportMeta { label: "Draft (lightest)".to_string(), value: measurement_text(voyage.lightest_draft_m, " m") },
        ReportMeta { label: "Closed (UTC)".to_string(), value: format_utc(closed_epoch_secs) },
    ]);
    // The snapshot names its successor: Copy Voyage stamps the pointer BEFORE this render, so the
    // frozen record itself says which voyage replaced it (V014).
    if let Some((copy_id, copy_name)) = &superseded_by {
        metadata.push(ReportMeta {
            label: "Superseded by".to_string(),
            value: format!("voyage {copy_id} — {copy_name}"),
        });
    }

    let mut body = vec![format!("Waypoints ({}):", waypoints.len()), String::new()];
    for waypoint in waypoints {
        let name = if waypoint.name.is_empty() { "—" } else { waypoint.name.as_str() };
        let mut line = format!(
            "W{}  {}  {:.4}, {:.4}",
            waypoint.seq_order + 1,
            name,
            waypoint.lat,
            waypoint.lon
        );
        let mut extra: Vec<String> = Vec::new();
        if let Some(speed) = waypoint.leg_speed_kn {
            extra.push(format!("speed {speed} kn"));
        }
        if let Some(radius) = waypoint.turn_radius_nm {
            extra.push(format!("turn radius {radius} nm"));
        }
        if let Some(x) = waypoint.xtd_port_nm {
            extra.push(format!("XTD port {x} nm"));
        }
        if let Some(x) = waypoint.xtd_stbd_nm {
            extra.push(format!("XTD stbd {x} nm"));
        }
        if waypoint.radius_circle {
            extra.push("radius circle".to_string());
        }
        if !waypoint.chart_ref.is_empty() {
            extra.push(format!("chart {}", waypoint.chart_ref));
        }
        if !extra.is_empty() {
            line.push_str("  (");
            line.push_str(&extra.join(", "));
            line.push(')');
        }
        body.push(line);
    }
    if !voyage.notes.is_empty() {
        body.push(String::new());
        body.push(format!("Notes: {}", voyage.notes));
    }
    // The BRM narrative rides in the snapshot too: it is part of the record the voyage was
    // closed on, and an archived row is frozen behind this document (V016).
    for (label, value) in [
        ("Squat / UKC", &voyage.squat_ukc_notes),
        ("Pilotage", &voyage.pilotage_notes),
        ("Weather", &voyage.weather_notes),
        ("Tides & currents", &voyage.tides_currents_notes),
        ("VTS / contingency", &voyage.vts_contingency_notes),
    ] {
        if !value.is_empty() {
            body.push(String::new());
            body.push(format!("{label}: {value}"));
        }
    }

    ReportSpec {
        orientation: ReportOrientation::Portrait,
        title: format!("Voyage audit — {}", voyage.name),
        subtitle: Some(format!("Route: {}", route_row.name)),
        metadata,
        body,
        footer: Some(format!("Voyage {} — audit snapshot", voyage.id)),
    }
}

/// Closes a voyage: renders the hardcopy audit PDF, writes it under the data root, records its
/// relative path/bytes/SHA-256 and the close stamp, and archives the row.
///
/// The file is written before the row update; a failed update removes the file again, so either
/// the voyage is archived with its snapshot on disk, or nothing changed (Rule 11 §6).  A PDF
/// render or write failure refuses the close — nothing is archived without its snapshot.
pub(crate) fn close_voyage_record(db: &Db, id: i64) -> Result<Voyage, String> {
    // 1) Read the dossier, the route and the waypoints together (short lock).
    let (voyage, route_row, waypoints, superseded_by) = db.with_conn(
        "read voyage for close",
        |conn| -> Result<(Voyage, Route, Vec<RouteWaypoint>, Option<(i64, String)>), String> {
            let voyage = read_voyage(conn, id)
                .map_err(|err| err.to_string())?
                .ok_or_else(|| format!("voyage {id} does not exist"))?;
            if voyage.status == "archived" {
                return Err(format!("voyage {id} is already archived"));
            }
            let route_row = route::read_route(conn, voyage.route_id)
                .map_err(|err| err.to_string())?
                .ok_or_else(|| format!("route {} does not exist", voyage.route_id))?;
            let waypoints =
                route::read_waypoints(conn, voyage.route_id).map_err(|err| err.to_string())?;
            let superseded_by = match voyage.superseded_by_voyage_id {
                Some(copy_id) => read_voyage(conn, copy_id)
                    .map_err(|err| err.to_string())?
                    .map(|copy| (copy.id, copy.name)),
                None => None,
            };
            Ok((voyage, route_row, waypoints, superseded_by))
        },
    )?;

    // 2) Compose and render the audit snapshot (no lock held while rendering or writing).
    let vessel_rows = match vessel::load_vessel_info(db) {
        Ok(Some(record)) => record
            .report_rows()
            .into_iter()
            .map(|(label, value)| ReportMeta {
                label: label.to_string(),
                value,
            })
            .collect(),
        Ok(None) => Vec::new(),
        Err(reason) => {
            log::warn!(
                "voyage: the vessel record could not be read ({reason}); the audit PDF goes out without it"
            );
            Vec::new()
        }
    };
    let closed = get_current_epoch_secs();
    let spec = audit_spec(&voyage, &route_row, &waypoints, vessel_rows, closed, superseded_by);
    let rendered = report::render(&spec)?;

    let relative = format!(
        "{AUDIT_DIR}/{}/voyage-{id}-audit-{closed}.pdf",
        voyage.route_id
    );
    let target = db.data_root().join(&relative);
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|err| {
            format!(
                "the audit folder {} could not be created ({err})",
                parent.display()
            )
        })?;
    }
    fs::write(&target, &rendered.bytes)
        .map_err(|err| format!("{} could not be written ({err})", target.display()))?;
    if let Err(err) = db::flush_to_disk(&target) {
        log::warn!(
            "voyage: the audit PDF {} could not be flushed to disk ({err})",
            target.display()
        );
    }
    let sha = sha256_hex(&rendered.bytes);
    let bytes = rendered.bytes.len() as i64;

    // 3) Archive the row; a failure removes the file again (compensable write).
    let updated = db.with_conn("close voyage", |conn| -> Result<Option<Voyage>, String> {
        let changed = conn
            .execute(
                "UPDATE voyages SET status = 'archived', audit_pdf_relative_path = ?1, \
                                    audit_pdf_bytes = ?2, audit_pdf_sha256 = ?3, \
                                    closed_epoch_secs = ?4, updated_epoch_secs = ?4 \
                  WHERE id = ?5 AND status <> 'archived'",
                params![relative, bytes, sha, closed, id],
            )
            .map_err(|err| err.to_string())?;
        if changed == 0 {
            return Err(format!("voyage {id} is already archived"));
        }
        read_voyage(conn, id).map_err(|err| err.to_string())
    });

    match updated {
        Ok(Some(stored)) => {
            log::info!(
                "voyage: closed id {id} — audit PDF {relative} ({bytes} bytes, sha {})",
                stored.audit_pdf_sha256
            );
            Ok(stored)
        }
        Ok(None) => {
            if let Err(err) = fs::remove_file(&target) {
                log::warn!(
                    "voyage: the orphaned audit PDF {} could not be removed ({err})",
                    target.display()
                );
            }
            Err("the voyage could not be read back after closing".to_string())
        }
        Err(err) => {
            if let Err(remove_err) = fs::remove_file(&target) {
                log::warn!(
                    "voyage: the orphaned audit PDF {} could not be removed ({remove_err})",
                    target.display()
                );
            }
            Err(err)
        }
    }
}

/// Keeps a stale voyage open: stamps `stale_ack_epoch_secs` so the scan stops flagging it until a
/// new staleness trigger passes.  Deliberately does NOT move `updated_epoch_secs` — keeping a
/// voyage open is not editing it, so it must not reset the idle clock the scan reads.  An archived
/// voyage is frozen and refused.
pub(crate) fn acknowledge_stale_voyage(db: &Db, id: i64) -> Result<Voyage, String> {
    db.with_conn(
        "acknowledge stale voyage",
        |conn| -> Result<Option<Voyage>, String> {
            let existing = read_voyage(conn, id)
                .map_err(|err| err.to_string())?
                .ok_or_else(|| format!("voyage {id} does not exist"))?;
            if existing.status == "archived" {
                return Err(format!(
                    "voyage {id} is archived — its audit snapshot is frozen"
                ));
            }
            let changed = conn
                .execute(
                    "UPDATE voyages SET stale_ack_epoch_secs = ?1 \
                      WHERE id = ?2 AND status <> 'archived'",
                    params![get_current_epoch_secs(), id],
                )
                .map_err(|err| err.to_string())?;
            if changed == 0 {
                return Err(format!(
                    "voyage {id} is archived — its audit snapshot is frozen"
                ));
            }
            read_voyage(conn, id).map_err(|err| err.to_string())
        },
    )?
    .ok_or_else(|| "the voyage could not be read back after it was kept open".to_string())
}

/// Opens a voyage's baked audit PDF with the OS default handler.
///
/// The command takes the voyage **id**, never a path (Rule 11 §5): the relative path is read from
/// the row, re-validated lexically (`file_ops::safe_relative_path`) and then resolved against the
/// data root with a canonical containment check, so a hand-edited row cannot turn this into "open
/// any file on this machine".  The OS action runs through the opener plugin's Rust API — no
/// `opener:allow-open-path` permission and no filesystem scope.
pub(crate) fn open_audit_pdf(db: &Db, id: i64) -> Result<(), String> {
    let voyage = db
        .with_conn(
            "read voyage for audit pdf",
            |conn| -> Result<Option<Voyage>, String> {
                read_voyage(conn, id).map_err(|err| err.to_string())
            },
        )?
        .ok_or_else(|| format!("voyage {id} does not exist"))?;
    if voyage.audit_pdf_relative_path.is_empty() {
        return Err(format!(
            "voyage {id} has no audit PDF yet — close the voyage first"
        ));
    }
    let relative = crate::file_ops::safe_relative_path(&voyage.audit_pdf_relative_path)?;
    let root = db.data_root();
    let target = root.join(&relative);
    let canonical_root = fs::canonicalize(root).map_err(|err| {
        format!(
            "the data folder {} could not be resolved ({err})",
            root.display()
        )
    })?;
    let canonical_target = fs::canonicalize(&target).map_err(|err| {
        format!(
            "the audit PDF {} could not be found ({err})",
            target.display()
        )
    })?;
    if !canonical_target.starts_with(&canonical_root) {
        return Err(format!(
            "the audit PDF {} resolves outside the data folder — refusing to open it",
            target.display()
        ));
    }
    match tauri_plugin_opener::open_path(&canonical_target, None::<&str>) {
        Ok(()) => {
            log::info!("voyage: opened audit PDF {}", canonical_target.display());
            Ok(())
        }
        Err(err) => {
            log::error!(
                "voyage: audit PDF {} could not be opened ({err})",
                canonical_target.display()
            );
            Err(format!("the audit PDF could not be opened ({err})"))
        }
    }
}

/// The answer to the Copy Voyage action: the new voyage that was persisted, and the original as it
/// now stands (archived, superseded by the copy).
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct VoyageCopyResult {
    pub copy: Voyage,
    pub original: Voyage,
}

/// The name a copy takes — `"<name> (copy)"`, trimmed to the field cap (the
/// `duplicate_route_record` convention).
fn copy_name(name: &str) -> String {
    let suffix = " (copy)";
    let room = MAX_FIELD_CHARS.saturating_sub(suffix.chars().count());
    let base: String = name.chars().take(room).collect();
    format!("{}{suffix}", base.trim_end())
}

/// Copy Voyage: persist the new voyage FIRST, then close/archive the original with its audit PDF.
///
/// The ordering is the design (Rule 11 §6): a validation or insert failure in step 1 leaves nothing
/// behind, so a failed copy never strands the operator with a half-done pair.  Step 1 also stamps
/// `superseded_by_voyage_id` on the original, which is what lets the baked PDF name its successor
/// even though the original is frozen from then on.  If the close fails (a PDF render or write
/// refusal) the copy is already a real row — that is reported in the failure sentence so the
/// operator knows exactly where things stand and can retry `Close voyage`.
///
/// The copy is an UNPLANNED new voyage: same route (re-baselined onto the route's current
/// fingerprint, so it starts without a false route-changed notice), same ports / zones / drafts /
/// notes, `status = 'draft'`, and ETD/ETA cleared to `0` — copying a past ETD would make the copy
/// stale the second it exists.
pub(crate) fn copy_voyage_record(db: &Db, id: i64) -> Result<VoyageCopyResult, String> {
    let copy_id = db.with_conn("copy voyage", |conn| -> Result<i64, String> {
        let tx = conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|err| format!("the copy transaction could not begin ({err})"))?;
        let original = read_voyage(&tx, id)
            .map_err(|err| err.to_string())?
            .ok_or_else(|| format!("voyage {id} does not exist"))?;
        if original.status == "archived" {
            return Err(format!(
                "voyage {id} is already archived — its audit snapshot is frozen, so there is nothing to supersede"
            ));
        }
        let draft = VoyageDraft {
            route_id: original.route_id,
            name: copy_name(&original.name),
            departure_port: original.departure_port.clone(),
            destination_port: original.destination_port.clone(),
            planned_etd_epoch_secs: 0,
            planned_eta_epoch_secs: 0,
            departure_tz: original.departure_tz.clone(),
            arrival_tz: original.arrival_tz.clone(),
            fore_draft_m: original.fore_draft_m,
            aft_draft_m: original.aft_draft_m,
            mean_draft_m: original.mean_draft_m,
            lightest_draft_m: original.lightest_draft_m,
            notes: original.notes.clone(),
            squat_ukc_notes: original.squat_ukc_notes.clone(),
            pilotage_notes: original.pilotage_notes.clone(),
            weather_notes: original.weather_notes.clone(),
            tides_currents_notes: original.tides_currents_notes.clone(),
            vts_contingency_notes: original.vts_contingency_notes.clone(),
        }
        .normalized()?;
        let fingerprint = current_fingerprint(&tx, draft.route_id)?;
        let copy_id = insert_voyage(&tx, &draft, &fingerprint, get_current_epoch_secs())
            .map_err(|err| format!("the copy could not be created ({err})"))?;
        tx.execute(
            "UPDATE voyages SET superseded_by_voyage_id = ?1 WHERE id = ?2",
            params![copy_id, id],
        )
        .map_err(|err| format!("the supersession could not be recorded ({err})"))?;
        tx.commit()
            .map_err(|err| format!("the copy transaction could not be committed ({err})"))?;
        Ok(copy_id)
    })?;

    match close_voyage_record(db, id) {
        Ok(original) => {
            let copy = db
                .with_conn("read voyage copy", |conn| -> Result<Option<Voyage>, String> {
                    read_voyage(conn, copy_id).map_err(|err| err.to_string())
                })?
                .ok_or_else(|| "the copy could not be read back after it was created".to_string())?;
            log::info!("voyage: copied id {id} -> id {} (original archived)", copy.id);
            Ok(VoyageCopyResult { copy, original })
        }
        Err(reason) => Err(format!(
            "the copy was created (voyage {copy_id}), but the original voyage {id} could not be closed: {reason} — close it from Voyage Details"
        )),
    }
}

/// The answer to the shared-route fork: the new route and, when a voyage was bound, that voyage as
/// it now stands (re-pointed at the fork and re-baselined onto its fingerprint).
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct RouteVoyageFork {
    pub route: Route,
    pub voyage: Option<Voyage>,
}

/// Fork a route from an edited draft and (optionally) bind one voyage to the fork — one
/// `BEGIN IMMEDIATE` transaction, so a refusal leaves neither a route nor a re-pointed voyage.
///
/// This is the "Save as new route & bind here" answer to the shared-route prompt: it never happens
/// silently, it never duplicates the route header without its waypoints, and the bound voyage's
/// `route_fingerprint` is re-baselined so a deliberate fork raises no route-changed notice.
pub(crate) fn fork_route_for_voyage(
    db: &Db,
    voyage_id: Option<i64>,
    draft: &RouteDraft,
    inputs: Vec<route::RouteWaypointInput>,
) -> Result<RouteVoyageFork, String> {
    let normalized = route::validate_waypoint_list(inputs)?;
    db.with_conn(
        "fork route",
        |conn| -> Result<RouteVoyageFork, String> {
            let tx = conn
                .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
                .map_err(|err| format!("the fork transaction could not begin ({err})"))?;
            if let Some(id) = voyage_id {
                let voyage = read_voyage(&tx, id)
                    .map_err(|err| err.to_string())?
                    .ok_or_else(|| format!("voyage {id} does not exist"))?;
                if voyage.status == "archived" {
                    return Err(format!(
                        "voyage {id} is archived — its audit snapshot is frozen"
                    ));
                }
            }
            let now = get_current_epoch_secs();
            // A fork is a working route, exactly as a duplicate is: the template flag is not
            // inherited, so a template cannot silently spawn template forks.
            let working = RouteDraft {
                is_template: false,
                ..draft.clone()
            };
            let route_id = route::insert_route(&tx, &working, now)
                .map_err(|err| format!("the route could not be created ({err})"))?;
            route::write_waypoints_in(&tx, route_id, &normalized)?;
            let route_row = route::read_route(&tx, route_id)
                .map_err(|err| format!("the route could not be read back ({err})"))?
                .ok_or_else(|| "the fork could not be read back".to_string())?;
            let waypoints = route::read_waypoints(&tx, route_id)
                .map_err(|err| format!("the fork's waypoints could not be read back ({err})"))?;
            let fingerprint = route::route_fingerprint(&route_row, &waypoints);
            let voyage = match voyage_id {
                Some(id) => {
                    let changed = tx
                        .execute(
                            "UPDATE voyages SET route_id = ?1, route_fingerprint = ?2, \
                                                updated_epoch_secs = ?3 \
                              WHERE id = ?4 AND status <> 'archived'",
                            params![route_id, fingerprint, now, id],
                        )
                        .map_err(|err| format!("the voyage could not be re-pointed ({err})"))?;
                    if changed == 0 {
                        return Err(format!(
                            "voyage {id} is archived — its audit snapshot is frozen"
                        ));
                    }
                    read_voyage(&tx, id).map_err(|err| err.to_string())?
                }
                None => None,
            };
            tx.commit()
                .map_err(|err| format!("the fork transaction could not be committed ({err})"))?;
            Ok(RouteVoyageFork {
                route: route_row,
                voyage,
            })
        },
    )
}

/// The stored voyages, newest-touched first (with each route's name).
#[tauri::command]
pub async fn voyage_list(db: State<'_, Arc<Db>>) -> Result<Vec<VoyageSummary>, String> {
    let db = Arc::clone(&db);
    list_voyages(&db)
}

/// One voyage with its route's name and current fingerprint, or `null` when the id is unknown.
#[tauri::command]
pub async fn voyage_get(db: State<'_, Arc<Db>>, id: i64) -> Result<Option<VoyageDetail>, String> {
    let db = Arc::clone(&db);
    load_voyage_detail(&db, id)
}

/// Creates a voyage from a route's draft and answers with the row as stored.
#[tauri::command]
pub async fn voyage_create(db: State<'_, Arc<Db>>, draft: VoyageDraft) -> Result<Voyage, String> {
    let draft = draft.normalized()?;
    let db = Arc::clone(&db);
    let stored = create_voyage(&db, &draft)?;
    log::info!(
        "voyage: created \"{}\" (id {}, route {})",
        stored.name,
        stored.id,
        stored.route_id
    );
    Ok(stored)
}

/// Overwrites an open voyage's editable fields and re-baselines its route fingerprint.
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

/// Deletes a voyage row (a baked audit PDF stays on disk); `false` when the id was already gone.
#[tauri::command]
pub async fn voyage_delete(db: State<'_, Arc<Db>>, id: i64) -> Result<bool, String> {
    let db = Arc::clone(&db);
    let removed = delete_voyage(&db, id)?;
    if removed {
        log::info!("voyage: deleted id {id}");
    }
    Ok(removed)
}

/// Accepts the route's current fingerprint for an open voyage (the notice's "Accept changes").
#[tauri::command]
pub async fn voyage_acknowledge_route(db: State<'_, Arc<Db>>, id: i64) -> Result<Voyage, String> {
    let db = Arc::clone(&db);
    let stored = acknowledge_route_change(&db, id)?;
    log::info!(
        "voyage: acknowledged route change for id {id} (fingerprint {})",
        stored.route_fingerprint
    );
    Ok(stored)
}

/// Closes a voyage: bakes its audit PDF into the data root and archives the row.
#[tauri::command]
pub async fn close_voyage(db: State<'_, Arc<Db>>, id: i64) -> Result<Voyage, String> {
    let db = Arc::clone(&db);
    close_voyage_record(&db, id)
}

/// Opens a voyage's baked audit PDF with the OS default handler (the id, never a path — the
/// relative path is re-validated in Rust, Rule 11 §5).
#[tauri::command]
pub async fn voyage_open_audit_pdf(db: State<'_, Arc<Db>>, id: i64) -> Result<(), String> {
    let db = Arc::clone(&db);
    open_audit_pdf(&db, id)
}

/// Keeps a stale voyage open: stamps the stale acknowledgement so the scan stops flagging it.
#[tauri::command]
pub async fn voyage_stale_ack(db: State<'_, Arc<Db>>, id: i64) -> Result<Voyage, String> {
    let db = Arc::clone(&db);
    let stored = acknowledge_stale_voyage(&db, id)?;
    log::info!(
        "voyage: kept open id {id} (stale ack epoch {})",
        stored.stale_ack_epoch_secs
    );
    Ok(stored)
}

/// Copy Voyage: persists the copy first, then closes/archives the original and records the
/// supersession link.
#[tauri::command]
pub async fn voyage_copy(db: State<'_, Arc<Db>>, id: i64) -> Result<VoyageCopyResult, String> {
    let db = Arc::clone(&db);
    copy_voyage_record(&db, id)
}

/// Forks a route from an edited draft and optionally binds one voyage to the fork (the shared-route
/// prompt's "Save as new route & bind here").
#[tauri::command(rename_all = "camelCase")]
pub async fn voyage_fork_route(
    db: State<'_, Arc<Db>>,
    voyage_id: Option<i64>,
    draft: RouteDraft,
    waypoints: Vec<route::RouteWaypointInput>,
) -> Result<RouteVoyageFork, String> {
    let draft = draft.normalized()?;
    let db = Arc::clone(&db);
    let fork = fork_route_for_voyage(&db, voyage_id, &draft, waypoints)?;
    log::info!(
        "route: forked \"{}\" (id {}){}",
        fork.route.name,
        fork.route.id,
        match &fork.voyage {
            Some(voyage) => format!(", bound to voyage {}", voyage.id),
            None => String::new(),
        }
    );
    Ok(fork)
}


#[cfg(test)]
mod tests {
    use super::*;
    use crate::route::{
        load_route_detail, replace_route_waypoints, RouteDraft, RouteWaypointInput,
    };
    use std::path::PathBuf;
    use std::time::SystemTime;

    fn test_connection() -> Connection {
        let mut conn = Connection::open_in_memory().expect("in-memory database");
        crate::db::configure(&conn).expect("configuration");
        crate::db::apply_migrations(&mut conn).expect("migrations");
        conn
    }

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
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn route_draft(name: &str) -> RouteDraft {
        RouteDraft {
            name: name.to_string(),
            default_calc_method: "great_circle".to_string(),
            default_wp_symbol: "wp_circle".to_string(),
            planned_speed_kn: Some(12.5),
            departure_tz: "Europe/Malta".to_string(),
            is_template: false,
            notes: String::new(),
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
            stop_kind: String::new(),
            hold_hours: None,
            symbol: String::new(),
        }
    }

    fn voyage_draft(route_id: i64, name: &str) -> VoyageDraft {
        VoyageDraft {
            route_id,
            name: name.to_string(),
            departure_port: "Valletta".to_string(),
            destination_port: "Marsaxlokk".to_string(),
            planned_etd_epoch_secs: 1_800_000_000,
            planned_eta_epoch_secs: 1_800_003_600,
            departure_tz: "Europe/Malta".to_string(),
            arrival_tz: "Europe/Malta".to_string(),
            fore_draft_m: Some(5.2),
            aft_draft_m: Some(5.6),
            mean_draft_m: Some(5.4),
            lightest_draft_m: Some(5.1),
            notes: "Weather window: Thursday.".to_string(),
            squat_ukc_notes: String::new(),
            pilotage_notes: String::new(),
            weather_notes: String::new(),
            tides_currents_notes: String::new(),
            vts_contingency_notes: String::new(),
        }
    }

    #[test]
    fn format_utc_renders_a_known_instant_and_the_zero_sentinel() {
        assert_eq!(format_utc(1_800_000_000), "2027-01-15 08:00 UTC");
        assert_eq!(format_utc(0), "not recorded");
    }

    #[test]
    fn a_voyage_tracks_the_route_fingerprint_and_acknowledges_a_change() {
        let scratch = Scratch::new("fp");
        let db = Db::open(scratch.path()).expect("open");
        let route_row = route::create_route(&db, &route_draft("Passage").normalized().expect("normalized"))
            .expect("route");
        replace_route_waypoints(
            &db,
            route_row.id,
            vec![waypoint("Start", 35.9, 14.5), waypoint("End", 36.1, 14.7)],
        )
        .expect("waypoints");

        let voyage = create_voyage(&db, &voyage_draft(route_row.id, "Voyage one"))
            .expect("create voyage");
        let detail = load_voyage_detail(&db, voyage.id).expect("detail").expect("a voyage");
        assert_eq!(
            detail.voyage.route_fingerprint, detail.route_fingerprint,
            "a fresh voyage matches its route's current fingerprint"
        );
        assert_eq!(detail.route_name, "Passage");

        // Editing the route moves the fingerprint: the notice condition becomes true.
        replace_route_waypoints(
            &db,
            route_row.id,
            vec![waypoint("Start", 35.9, 14.5), waypoint("End", 36.2, 14.8)],
        )
        .expect("moved waypoint");
        let changed = load_voyage_detail(&db, voyage.id).expect("detail").expect("a voyage");
        assert_ne!(
            changed.voyage.route_fingerprint, changed.route_fingerprint,
            "a route edit must diverge from the voyage's stored fingerprint"
        );

        // Acknowledge re-baselines.
        let acknowledged = acknowledge_route_change(&db, voyage.id).expect("acknowledge");
        let after = load_voyage_detail(&db, voyage.id).expect("detail").expect("a voyage");
        assert_eq!(acknowledged.route_fingerprint, after.route_fingerprint);
        assert_eq!(after.voyage.route_fingerprint, after.route_fingerprint);
    }

    #[test]
    fn closing_bakes_the_audit_pdf_and_freezes_the_voyage() {
        let scratch = Scratch::new("close");
        let db = Db::open(scratch.path()).expect("open");
        let route_row = route::create_route(&db, &route_draft("Passage").normalized().expect("normalized"))
            .expect("route");
        replace_route_waypoints(
            &db,
            route_row.id,
            vec![waypoint("Start", 35.9, 14.5), waypoint("End", 36.1, 14.7)],
        )
        .expect("waypoints");
        let voyage = create_voyage(&db, &voyage_draft(route_row.id, "Voyage one"))
            .expect("create voyage");

        let closed = close_voyage_record(&db, voyage.id).expect("close");
        assert_eq!(closed.status, "archived");
        assert!(closed.closed_epoch_secs > 1_600_000_000);
        assert!(
            closed.audit_pdf_relative_path.starts_with("voyages/"),
            "the audit path is relative to the data root: {}",
            closed.audit_pdf_relative_path
        );
        assert!(closed.audit_pdf_relative_path.ends_with(".pdf"));
        assert!(closed.audit_pdf_bytes > 0);
        assert_eq!(closed.audit_pdf_sha256.len(), 64);
        let on_disk = scratch.path().join(&closed.audit_pdf_relative_path);
        assert!(on_disk.exists(), "the audit PDF must exist on disk");
        assert_eq!(
            fs::metadata(&on_disk).expect("metadata").len(),
            closed.audit_pdf_bytes as u64
        );
        // The PDF magic bytes prove a real document was written.
        let bytes = fs::read(&on_disk).expect("read pdf");
        assert!(bytes.starts_with(b"%PDF-"));

        // The archived voyage is frozen: updates, acknowledges and a second close are refused.
        let refused = update_voyage_record(&db, voyage.id, &voyage_draft(route_row.id, "Renamed"))
            .expect_err("an archived voyage must refuse an update");
        assert!(refused.contains("archived"), "{refused}");
        assert!(acknowledge_route_change(&db, voyage.id).is_err());
        let again = close_voyage_record(&db, voyage.id).expect_err("a second close must be refused");
        assert!(again.contains("already archived"), "{again}");
    }

    #[test]
    fn copying_a_voyage_persists_the_copy_then_archives_the_original() {
        let scratch = Scratch::new("copy");
        let db = Db::open(scratch.path()).expect("open");
        let route_row = route::create_route(&db, &route_draft("Passage").normalized().expect("normalized"))
            .expect("route");
        replace_route_waypoints(
            &db,
            route_row.id,
            vec![waypoint("Start", 35.9, 14.5), waypoint("End", 36.1, 14.7)],
        )
        .expect("waypoints");
        let original = create_voyage(&db, &voyage_draft(route_row.id, "Voyage one"))
            .expect("create voyage");

        let result = copy_voyage_record(&db, original.id).expect("copy");
        // The copy is a persisted, unplanned draft that keeps the passage data and its own identity.
        assert_ne!(result.copy.id, original.id);
        assert_eq!(result.copy.name, "Voyage one (copy)");
        assert_eq!(result.copy.status, "draft");
        assert_eq!(result.copy.route_id, route_row.id);
        assert_eq!(result.copy.planned_etd_epoch_secs, 0);
        assert_eq!(result.copy.planned_eta_epoch_secs, 0);
        assert_eq!(result.copy.departure_port, "Valletta");
        assert_eq!(result.copy.notes, "Weather window: Thursday.");
        assert_eq!(result.copy.audit_pdf_relative_path, "");
        let detail = load_voyage_detail(&db, result.copy.id).expect("detail").expect("a voyage");
        assert_eq!(
            detail.voyage.route_fingerprint, detail.route_fingerprint,
            "the copy is re-baselined onto the route's current fingerprint"
        );

        // The original is archived with its audit PDF and points at its successor.
        assert_eq!(result.original.status, "archived");
        assert_eq!(result.original.superseded_by_voyage_id, Some(result.copy.id));
        assert!(result.original.audit_pdf_relative_path.starts_with("voyages/"));
        assert!(result.original.audit_pdf_bytes > 0);
        let on_disk = scratch.path().join(&result.original.audit_pdf_relative_path);
        assert!(on_disk.exists(), "the original's audit PDF must exist on disk");

        // A copy of an archived voyage is refused — there is nothing left to supersede.
        let refused = copy_voyage_record(&db, original.id)
            .expect_err("an archived voyage must refuse a copy");
        assert!(refused.contains("already archived"), "{refused}");
    }

    #[test]
    fn the_audit_spec_names_the_superseding_copy() {
        let scratch = Scratch::new("spec");
        let db = Db::open(scratch.path()).expect("open");
        let route_row = route::create_route(&db, &route_draft("Passage").normalized().expect("normalized"))
            .expect("route");
        replace_route_waypoints(&db, route_row.id, vec![waypoint("Start", 35.9, 14.5)])
            .expect("waypoints");
        let voyage = create_voyage(&db, &voyage_draft(route_row.id, "Voyage one"))
            .expect("create voyage");
        let waypoints = load_route_detail(&db, route_row.id)
            .expect("detail")
            .expect("a route")
            .waypoints;

        let plain = audit_spec(&voyage, &route_row, &waypoints, Vec::new(), 1_800_000_000, None);
        assert!(
            !plain.metadata.iter().any(|row| row.label == "Superseded by"),
            "an ordinary close must not claim a successor"
        );
        let superseded = audit_spec(
            &voyage,
            &route_row,
            &waypoints,
            Vec::new(),
            1_800_000_000,
            Some((9, "Voyage one (copy)".to_string())),
        );
        let row = superseded
            .metadata
            .iter()
            .find(|row| row.label == "Superseded by")
            .expect("the snapshot names its successor");
        assert_eq!(row.value, "voyage 9 — Voyage one (copy)");
    }

    #[test]
    fn forking_a_route_rebinds_one_voyage_atomically() {
        let scratch = Scratch::new("fork");
        let db = Db::open(scratch.path()).expect("open");
        let route_row = route::create_route(&db, &route_draft("Passage").normalized().expect("normalized"))
            .expect("route");
        replace_route_waypoints(
            &db,
            route_row.id,
            vec![waypoint("Start", 35.9, 14.5), waypoint("End", 36.1, 14.7)],
        )
        .expect("waypoints");
        let bound = create_voyage(&db, &voyage_draft(route_row.id, "Voyage one"))
            .expect("bound voyage");
        let other = create_voyage(&db, &voyage_draft(route_row.id, "Voyage two"))
            .expect("other voyage");

        let fork_draft = RouteDraft {
            name: "Passage (copy)".to_string(),
            is_template: true, // a fork is a working route — the fork never makes it a template
            ..route_draft("Passage")
        };
        let fork = fork_route_for_voyage(
            &db,
            Some(bound.id),
            &fork_draft,
            vec![waypoint("Start", 35.9, 14.5), waypoint("End", 36.2, 14.8)],
        )
        .expect("fork");
        assert_ne!(fork.route.id, route_row.id);
        assert_eq!(fork.route.name, "Passage (copy)");
        assert!(!fork.route.is_template, "a fork is a working route");
        let fork_waypoints = load_route_detail(&db, fork.route.id)
            .expect("detail")
            .expect("a route")
            .waypoints;
        assert_eq!(fork_waypoints.len(), 2);
        assert_eq!(fork_waypoints[1].lat, 36.2);

        let rebound = fork.voyage.expect("the bound voyage came back");
        assert_eq!(rebound.id, bound.id);
        assert_eq!(rebound.route_id, fork.route.id);
        let detail = load_voyage_detail(&db, bound.id).expect("detail").expect("voyage");
        assert_eq!(
            detail.voyage.route_fingerprint, detail.route_fingerprint,
            "a deliberate fork must not raise a false route-changed notice"
        );
        // The other voyage keeps the original route.
        let untouched = load_voyage_detail(&db, other.id).expect("detail").expect("voyage");
        assert_eq!(untouched.voyage.route_id, route_row.id);

        // Without a voyage there is still a route and no binding.
        let free = fork_route_for_voyage(
            &db,
            None,
            &fork_draft,
            vec![waypoint("Start", 35.9, 14.5)],
        )
        .expect("unbound fork");
        assert!(free.voyage.is_none());

        // A bad waypoint refuses the whole fork — no route, no re-pointed voyage.
        let refused = fork_route_for_voyage(
            &db,
            Some(other.id),
            &fork_draft,
            vec![waypoint("Off sphere", 91.0, 14.5)],
        )
        .expect_err("an off-sphere waypoint must be refused");
        assert!(refused.contains("waypoint 1"), "{refused}");
        let unchanged = load_voyage_detail(&db, other.id).expect("detail").expect("voyage");
        assert_eq!(unchanged.voyage.route_id, route_row.id);

        // An archived voyage is frozen and refused.
        close_voyage_record(&db, other.id).expect("close other");
        let frozen = fork_route_for_voyage(
            &db,
            Some(other.id),
            &fork_draft,
            vec![waypoint("Start", 35.9, 14.5)],
        )
        .expect_err("an archived voyage must refuse a fork");
        assert!(frozen.contains("archived"), "{frozen}");
    }

    #[test]
    fn keeping_a_stale_voyage_open_stamps_the_ack_and_refuses_an_archived_one() {
        let scratch = Scratch::new("stale");
        let db = Db::open(scratch.path()).expect("open");
        let route_row = route::create_route(&db, &route_draft("Passage").normalized().expect("normalized"))
            .expect("route");
        replace_route_waypoints(&db, route_row.id, vec![waypoint("Start", 35.9, 14.5)])
            .expect("waypoints");
        let voyage = create_voyage(&db, &voyage_draft(route_row.id, "Voyage one"))
            .expect("create voyage");
        assert_eq!(voyage.stale_ack_epoch_secs, 0);

        let kept = acknowledge_stale_voyage(&db, voyage.id).expect("keep open");
        assert!(kept.stale_ack_epoch_secs > 1_600_000_000);
        assert_eq!(
            kept.updated_epoch_secs, voyage.updated_epoch_secs,
            "keeping a voyage open must not reset the idle clock"
        );

        close_voyage_record(&db, voyage.id).expect("close");
        let refused = acknowledge_stale_voyage(&db, voyage.id)
            .expect_err("an archived voyage is frozen");
        assert!(refused.contains("archived"), "{refused}");
    }

    #[test]
    fn opening_an_audit_pdf_requires_a_baked_snapshot() {
        let scratch = Scratch::new("openpdf");
        let db = Db::open(scratch.path()).expect("open");
        let route_row = route::create_route(&db, &route_draft("Passage").normalized().expect("normalized"))
            .expect("route");
        replace_route_waypoints(&db, route_row.id, vec![waypoint("Start", 35.9, 14.5)])
            .expect("waypoints");
        let voyage = create_voyage(&db, &voyage_draft(route_row.id, "Voyage one"))
            .expect("create voyage");

        // An open voyage has no snapshot yet: the refusal names the action, not a bare error.
        let refused = open_audit_pdf(&db, voyage.id).expect_err("no PDF yet");
        assert!(refused.contains("no audit PDF yet"), "{refused}");
        assert!(open_audit_pdf(&db, 999).expect_err("unknown id").contains("does not exist"));

        // A row whose stored path escapes the data root is refused before the OS is asked anything.
        close_voyage_record(&db, voyage.id).expect("close");
        db.with_conn("tamper path", |conn| -> rusqlite::Result<usize> {
            conn.execute(
                "UPDATE voyages SET audit_pdf_relative_path = '../escape.pdf' WHERE id = ?1",
                params![voyage.id],
            )
        })
        .expect("tamper");
        let escaped = open_audit_pdf(&db, voyage.id).expect_err("an escaping path must be refused");
        assert!(
            escaped.contains("component") || escaped.contains("absolute"),
            "{escaped}"
        );
    }

    #[test]
    fn a_voyage_needs_an_existing_route_and_a_name() {
        let scratch = Scratch::new("need");
        let db = Db::open(scratch.path()).expect("open");
        let missing = create_voyage(&db, &voyage_draft(999, "Voyage one"))
            .expect_err("a missing route must be refused");
        assert!(missing.contains("route 999 does not exist"), "{missing}");

        let blank = VoyageDraft {
            name: "  ".to_string(),
            ..voyage_draft(1, "x")
        }
        .normalized()
        .expect_err("a nameless voyage must be refused");
        assert!(blank.contains("voyage name is required"), "{blank}");

        let no_route = VoyageDraft {
            route_id: 0,
            ..voyage_draft(1, "x")
        }
        .normalized()
        .expect_err("a voyage without a route must be refused");
        assert!(no_route.contains("needs a route"), "{no_route}");

        let millis = VoyageDraft {
            planned_etd_epoch_secs: 1_800_000_000_000,
            ..voyage_draft(1, "x")
        }
        .normalized()
        .expect_err("a millisecond epoch must be refused");
        assert!(millis.contains("milliseconds"), "{millis}");

        let conn = test_connection();
        assert!(conn
            .execute("INSERT INTO voyages (route_id, name) VALUES (999, 'orphan')", [])
            .is_err());
    }
}
