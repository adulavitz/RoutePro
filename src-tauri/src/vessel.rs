// src-tauri/src/vessel.rs
// The vessel record: the identity of the asset this installation works on (V003 + V010).
//
// Rule 11 owns the shape — a record lives in SQLite, is written and read in Rust, and reaches the
// webview only as JSON over the guarded bridge.  Rule 3 owns the clock: `updated_epoch_secs` is i64
// epoch seconds stamped HERE, never a value the front end sends.
//
// Three decisions are load-bearing:
//
//   * **One row.**  `vessel_info.id` is `CHECK (id = 1)`, and the save below is an UPSERT on that
//     row.  A second vessel is a second installation, not a second row that a report would have to
//     choose between.
//
//   * **Validation happens before the write.**  `normalized()` trims every field, refuses a blank
//     name and bounds each one, so a pasted 10 MB note is a sentence back to the caller rather than
//     a row nobody can render.  The schema repeats the name rule, because "the caller remembered to
//     validate" is not a guarantee.  V010's measurements are `Option<f64>`: `None` is "not
//     recorded" and stays NULL in the row — never a fabricated zero (Rule 11), because a 0 m draft
//     and an unrecorded draft are different facts.
//
//   * **A save answers with the record it stored,** read back from the row.  The webview then shows
//     what is actually in the database instead of what it hoped it wrote.
//
// Nothing here logs a field value: a vessel name is not a secret, but a free-text note can carry
// one, and a log is a support artefact that gets mailed.  The save records the name and the stamp
// only.

use std::sync::Arc;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};

use crate::db::Db;
use crate::settings::get_current_epoch_secs;

/// Broadcast after a successful save, so another window showing the record (a splash, a report
/// preview) folds the authoritative value instead of keeping a stale copy — the same contract
/// `settings:changed` has (`src-tauri/src/lib.rs`).
pub const VESSEL_EVENT: &str = "vessel:changed";

/// Longest a single identity field may be.  Long enough for a registered owner's full name, short
/// enough that a field still fits one line of a report header.
const MAX_FIELD_CHARS: usize = 120;

/// Notes are free text, so they get room — but still a bound, because an unbounded TEXT column is a
/// place to paste a whole document into.
const MAX_NOTES_CHARS: usize = 4_000;

/// The widest a tonnage may be, in tonnes — beyond this a number is a typo, not a vessel.
const MAX_TONNAGE_T: f64 = 2_000_000.0;

/// The widest a hull dimension may be, in metres (twice the longest ship ever built).
const MAX_DIMENSION_M: f64 = 1_000.0;

/// The widest a daily generator consumption may be, in litres per day.
const MAX_DAILY_FUEL_L: f64 = 1_000_000.0;

/// The vessel record — the mirror in `src/types.ts` is field-for-field (Rule 11).
///
/// V003 holds the identity a report header prints; V010 adds the compliance numbers, the hull
/// dimensions and the propulsion / hydrostatic basis.  Every measurement is `Option<f64>`: `None`
/// is "not recorded" (NULL in the row), and a value is always finite, non-negative and bounded
/// because `normalized()` refused anything else before the write.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct VesselInfo {
    /// The vessel's name.  Required: it is the one field that makes the record meaningful.
    pub name: String,
    /// IMO number as recorded — kept as text, because a number formatted for reading is what a
    /// report prints.
    pub imo_number: String,
    pub call_sign: String,
    pub flag: String,
    pub port_of_registry: String,
    /// Owner / operator / manager, as the installation's paperwork writes it.
    pub owner_operator: String,
    pub vessel_type: String,
    pub notes: String,
    /// Maritime Mobile Service Identity, as recorded (nine digits; kept as text so leading zeros
    /// survive).
    pub mmsi: String,
    /// Gross tonnage (GT) and net tonnage (NT) — the dimensionless GT / NT measures.
    pub gross_tonnage: Option<f64>,
    pub net_tonnage: Option<f64>,
    /// Gross registered tonnage — the legacy measure, kept beside GT because older paperwork and
    /// port forms still quote it.
    pub gross_registered_tonnage: Option<f64>,
    /// Deadweight tonnage (DWT) — the weight the vessel may carry.
    pub deadweight_tonnage: Option<f64>,
    /// Length overall (LOA) — the navigation dimension, in metres.
    pub length_overall_m: Option<f64>,
    /// Length between perpendiculars (LBP) — the stability / hydrostatic dimension, in metres.
    pub length_between_perpendiculars_m: Option<f64>,
    pub breadth_m: Option<f64>,
    /// Deep draft, in metres.  The volatile fore / aft / mean / lightest drafts belong to a voyage
    /// plan, not to the vessel record.
    pub deep_draft_m: Option<f64>,
    /// Top of mast above the keel, in metres.  Air draft is derived (height − lightest draft) and
    /// is deliberately not stored here.
    pub height_m: Option<f64>,
    pub main_engine_type: String,
    pub fuel_grade: String,
    pub generator_type: String,
    /// Daily generator consumption, in litres per day.
    pub daily_generator_consumption_l: Option<f64>,
    /// The vessel activity / operations mode basis, as the operator states it (transit, DP,
    /// standby in port, …).  Free text on purpose: the list is open-ended.
    pub ops_mode: String,
    /// Block coefficient (Cb) — a manual input for squat calculations, 0 < Cb ≤ 1.
    pub block_coefficient: Option<f64>,
    /// The draft the block coefficient was quoted at, in metres.
    pub block_coefficient_reference_draft_m: Option<f64>,
    /// Epoch seconds of the last successful save (Rule 3).  Stamped in Rust.
    pub updated_epoch_secs: i64,
}

impl VesselInfo {
    /// Trims every field, refuses a blank name and bounds each field.
    ///
    /// This is the trust boundary: the webview supplies the record and Rust decides what a vessel
    /// is.  Every refusal names the field, so the operator can act on it instead of guessing which
    /// entry was too long.
    fn normalized(self) -> Result<Self, String> {
        let trimmed = Self {
            name: self.name.trim().to_string(),
            imo_number: self.imo_number.trim().to_string(),
            call_sign: self.call_sign.trim().to_string(),
            flag: self.flag.trim().to_string(),
            port_of_registry: self.port_of_registry.trim().to_string(),
            owner_operator: self.owner_operator.trim().to_string(),
            vessel_type: self.vessel_type.trim().to_string(),
            notes: self.notes.trim().to_string(),
            mmsi: self.mmsi.trim().to_string(),
            gross_tonnage: self.gross_tonnage,
            net_tonnage: self.net_tonnage,
            gross_registered_tonnage: self.gross_registered_tonnage,
            deadweight_tonnage: self.deadweight_tonnage,
            length_overall_m: self.length_overall_m,
            length_between_perpendiculars_m: self.length_between_perpendiculars_m,
            breadth_m: self.breadth_m,
            deep_draft_m: self.deep_draft_m,
            height_m: self.height_m,
            main_engine_type: self.main_engine_type.trim().to_string(),
            fuel_grade: self.fuel_grade.trim().to_string(),
            generator_type: self.generator_type.trim().to_string(),
            daily_generator_consumption_l: self.daily_generator_consumption_l,
            ops_mode: self.ops_mode.trim().to_string(),
            block_coefficient: self.block_coefficient,
            block_coefficient_reference_draft_m: self.block_coefficient_reference_draft_m,
            updated_epoch_secs: self.updated_epoch_secs,
        };

        if trimmed.name.is_empty() {
            return Err("a vessel name is required".to_string());
        }

        let fields: [(&str, &String); 12] = [
            ("name", &trimmed.name),
            ("IMO number", &trimmed.imo_number),
            ("MMSI", &trimmed.mmsi),
            ("call sign", &trimmed.call_sign),
            ("flag", &trimmed.flag),
            ("port of registry", &trimmed.port_of_registry),
            ("owner / operator", &trimmed.owner_operator),
            ("vessel type", &trimmed.vessel_type),
            ("main engine type", &trimmed.main_engine_type),
            ("fuel grade", &trimmed.fuel_grade),
            ("generator type", &trimmed.generator_type),
            ("activity / ops mode", &trimmed.ops_mode),
        ];
        for (label, value) in fields {
            let characters = value.chars().count();
            if characters > MAX_FIELD_CHARS {
                return Err(format!(
                    "the {label} is {characters} characters; the limit is {MAX_FIELD_CHARS}"
                ));
            }
        }
        let notes = trimmed.notes.chars().count();
        if notes > MAX_NOTES_CHARS {
            return Err(format!(
                "the notes are {notes} characters; the limit is {MAX_NOTES_CHARS}"
            ));
        }

        // Measurements: `None` is "not recorded" and always valid; a number must be finite,
        // non-negative and inside its own bound.
        let measurements: [(&str, Option<f64>, f64); 11] = [
            ("gross tonnage (GT)", trimmed.gross_tonnage, MAX_TONNAGE_T),
            ("net tonnage (NT)", trimmed.net_tonnage, MAX_TONNAGE_T),
            (
                "gross registered tonnage (GRT)",
                trimmed.gross_registered_tonnage,
                MAX_TONNAGE_T,
            ),
            (
                "deadweight tonnage (DWT)",
                trimmed.deadweight_tonnage,
                MAX_TONNAGE_T,
            ),
            (
                "length overall (LOA)",
                trimmed.length_overall_m,
                MAX_DIMENSION_M,
            ),
            (
                "length between perpendiculars (LBP)",
                trimmed.length_between_perpendiculars_m,
                MAX_DIMENSION_M,
            ),
            ("breadth", trimmed.breadth_m, MAX_DIMENSION_M),
            ("deep draft", trimmed.deep_draft_m, MAX_DIMENSION_M),
            ("height", trimmed.height_m, MAX_DIMENSION_M),
            (
                "daily generator consumption",
                trimmed.daily_generator_consumption_l,
                MAX_DAILY_FUEL_L,
            ),
            (
                "block coefficient reference draft",
                trimmed.block_coefficient_reference_draft_m,
                MAX_DIMENSION_M,
            ),
        ];
        for (label, value, max) in measurements {
            bounded_measurement(label, value, max)?;
        }
        // Cb has both a floor and a ceiling: a coefficient outside (0, 1] does not describe a hull.
        if let Some(cb) = trimmed.block_coefficient {
            if !cb.is_finite() || cb <= 0.0 || cb > 1.0 {
                return Err(format!(
                    "the block coefficient (Cb) must be greater than 0 and at most 1 (read {cb}) — a ship's Cb sits between roughly 0.5 and 0.9"
                ));
            }
        }

        Ok(trimmed)
    }

    /// Stamps the save time.  The clock is read here — the webview never tells this module what
    /// time it is (Rule 3).
    fn stamped(mut self) -> Self {
        self.updated_epoch_secs = get_current_epoch_secs();
        self
    }

    /// The non-empty identity fields, in the order a report header prints them.
    ///
    /// An empty field is omitted rather than printed as a blank label: "when available" is the
    /// contract the report header keeps (`src-tauri/src/report_api.rs`).
    pub(crate) fn report_rows(&self) -> Vec<(&'static str, String)> {
        let fields: [(&'static str, &String); 7] = [
            ("Vessel", &self.name),
            ("IMO number", &self.imo_number),
            ("Call sign", &self.call_sign),
            ("Flag", &self.flag),
            ("Port of registry", &self.port_of_registry),
            ("Owner / operator", &self.owner_operator),
            ("Type", &self.vessel_type),
        ];
        fields
            .into_iter()
            .filter(|(_, value)| !value.is_empty())
            .map(|(label, value)| (label, value.clone()))
            .collect()
    }
}

/// Bounds one optional measurement.  `None` is "not recorded" and always acceptable; `Some` must
/// be a finite, non-negative number inside `max`, or the refusal names the field.
fn bounded_measurement(label: &str, value: Option<f64>, max: f64) -> Result<(), String> {
    let Some(value) = value else {
        return Ok(());
    };
    if !value.is_finite() {
        return Err(format!("the {label} must be a number"));
    }
    if value < 0.0 {
        return Err(format!("the {label} cannot be negative (read {value})"));
    }
    if value > max {
        return Err(format!("the {label} is {value}; the limit is {max}"));
    }
    Ok(())
}

/// The stored record, or `None` when this installation has not been set up yet.
///
/// An absent record is not a failure: a fresh installation has none, and the caller says so in
/// words rather than rendering an empty vessel (Rule 8).
pub(crate) fn load_vessel_info(db: &Db) -> Result<Option<VesselInfo>, String> {
    // The closure takes `&mut Connection` (what `with_conn` hands out) and reborrows it immutably
    // for the read, so the one statement serves both callers.
    db.with_conn("load vessel info", |conn| read_vessel_info(conn))
}

/// Writes `record` over the singleton row and answers with the record as it was stored.
pub(crate) fn write_vessel_info(db: &Db, record: &VesselInfo) -> Result<VesselInfo, String> {
    db.with_conn(
        "save vessel info",
        |conn| -> rusqlite::Result<Option<VesselInfo>> {
            upsert_vessel_info(conn, record)?;
            read_vessel_info(conn)
        },
    )?
    .ok_or_else(|| "the vessel record could not be read back after it was saved".to_string())
}

/// The single statement behind every save: one row, replaced in place.
///
/// `ON CONFLICT(id) DO UPDATE` rather than a read-then-branch, so the row is written once and two
/// saves racing each other cannot both decide they were the first.
fn upsert_vessel_info(conn: &Connection, record: &VesselInfo) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO vessel_info (
             id, name, imo_number, call_sign, flag, port_of_registry,
             owner_operator, vessel_type, notes, mmsi,
             gross_tonnage, net_tonnage, gross_registered_tonnage, deadweight_tonnage,
             length_overall_m, length_between_perpendiculars_m, breadth_m, deep_draft_m, height_m,
             main_engine_type, fuel_grade, generator_type, daily_generator_consumption_l, ops_mode,
             block_coefficient, block_coefficient_reference_draft_m, updated_epoch_secs
         ) VALUES (
             1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18,
             ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26
         )
         ON CONFLICT(id) DO UPDATE SET
             name                                 = excluded.name,
             imo_number                           = excluded.imo_number,
             call_sign                            = excluded.call_sign,
             flag                                 = excluded.flag,
             port_of_registry                     = excluded.port_of_registry,
             owner_operator                       = excluded.owner_operator,
             vessel_type                          = excluded.vessel_type,
             notes                                = excluded.notes,
             mmsi                                 = excluded.mmsi,
             gross_tonnage                        = excluded.gross_tonnage,
             net_tonnage                          = excluded.net_tonnage,
             gross_registered_tonnage             = excluded.gross_registered_tonnage,
             deadweight_tonnage                   = excluded.deadweight_tonnage,
             length_overall_m                     = excluded.length_overall_m,
             length_between_perpendiculars_m      = excluded.length_between_perpendiculars_m,
             breadth_m                            = excluded.breadth_m,
             deep_draft_m                         = excluded.deep_draft_m,
             height_m                             = excluded.height_m,
             main_engine_type                     = excluded.main_engine_type,
             fuel_grade                           = excluded.fuel_grade,
             generator_type                       = excluded.generator_type,
             daily_generator_consumption_l        = excluded.daily_generator_consumption_l,
             ops_mode                             = excluded.ops_mode,
             block_coefficient                    = excluded.block_coefficient,
             block_coefficient_reference_draft_m  = excluded.block_coefficient_reference_draft_m,
             updated_epoch_secs                   = excluded.updated_epoch_secs",
        params![
            record.name,
            record.imo_number,
            record.call_sign,
            record.flag,
            record.port_of_registry,
            record.owner_operator,
            record.vessel_type,
            record.notes,
            record.mmsi,
            record.gross_tonnage,
            record.net_tonnage,
            record.gross_registered_tonnage,
            record.deadweight_tonnage,
            record.length_overall_m,
            record.length_between_perpendiculars_m,
            record.breadth_m,
            record.deep_draft_m,
            record.height_m,
            record.main_engine_type,
            record.fuel_grade,
            record.generator_type,
            record.daily_generator_consumption_l,
            record.ops_mode,
            record.block_coefficient,
            record.block_coefficient_reference_draft_m,
            record.updated_epoch_secs
        ],
    )?;
    Ok(())
}

/// The one read behind `get_vessel_info`, the save's read-back and the report header.
pub(crate) fn read_vessel_info(conn: &Connection) -> rusqlite::Result<Option<VesselInfo>> {
    conn.query_row(
        "SELECT name, imo_number, call_sign, flag, port_of_registry,
                owner_operator, vessel_type, notes, mmsi,
                gross_tonnage, net_tonnage, gross_registered_tonnage, deadweight_tonnage,
                length_overall_m, length_between_perpendiculars_m, breadth_m, deep_draft_m, height_m,
                main_engine_type, fuel_grade, generator_type, daily_generator_consumption_l,
                ops_mode, block_coefficient, block_coefficient_reference_draft_m,
                updated_epoch_secs
           FROM vessel_info
          WHERE id = 1",
        [],
        |row| {
            Ok(VesselInfo {
                name: row.get(0)?,
                imo_number: row.get(1)?,
                call_sign: row.get(2)?,
                flag: row.get(3)?,
                port_of_registry: row.get(4)?,
                owner_operator: row.get(5)?,
                vessel_type: row.get(6)?,
                notes: row.get(7)?,
                mmsi: row.get(8)?,
                gross_tonnage: row.get(9)?,
                net_tonnage: row.get(10)?,
                gross_registered_tonnage: row.get(11)?,
                deadweight_tonnage: row.get(12)?,
                length_overall_m: row.get(13)?,
                length_between_perpendiculars_m: row.get(14)?,
                breadth_m: row.get(15)?,
                deep_draft_m: row.get(16)?,
                height_m: row.get(17)?,
                main_engine_type: row.get(18)?,
                fuel_grade: row.get(19)?,
                generator_type: row.get(20)?,
                daily_generator_consumption_l: row.get(21)?,
                ops_mode: row.get(22)?,
                block_coefficient: row.get(23)?,
                block_coefficient_reference_draft_m: row.get(24)?,
                updated_epoch_secs: row.get(25)?,
            })
        },
    )
    .optional()
}

/// The stored vessel record, or `null` when none has been saved yet.
///
/// Async for the same reason every relational command here is: a synchronous body would run the read
/// on the UI thread inside the calling webview's IPC callback.
#[tauri::command]
pub async fn get_vessel_info(db: State<'_, Arc<Db>>) -> Result<Option<VesselInfo>, String> {
    let db = Arc::clone(&db);
    load_vessel_info(&db)
}

/// Saves the record, stamps it, broadcasts `vessel:changed` and answers with what was stored.
#[tauri::command]
pub async fn save_vessel_info(
    app: AppHandle,
    db: State<'_, Arc<Db>>,
    vessel: VesselInfo,
) -> Result<VesselInfo, String> {
    let record = vessel.normalized()?.stamped();
    let db = Arc::clone(&db);
    let stored = write_vessel_info(&db, &record)?;

    // The save itself succeeded; a window with no listener is not an error, and the record carries
    // nothing the serializer can refuse.
    let _ = app.emit(VESSEL_EVENT, &stored);
    log::info!(
        "vessel: saved \"{}\" (epoch {})",
        stored.name,
        stored.updated_epoch_secs
    );
    Ok(stored)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A configured, migrated in-memory database: the same pragmas and the same V001–V003 files the
    /// application applies, so a test cannot pass against a schema the shipped build does not have.
    fn test_connection() -> Connection {
        let mut conn = Connection::open_in_memory().expect("in-memory database");
        crate::db::configure(&conn).expect("configuration");
        crate::db::apply_migrations(&mut conn).expect("migrations");
        conn
    }

    fn record(name: &str) -> VesselInfo {
        VesselInfo {
            name: name.to_string(),
            imo_number: "9123456".to_string(),
            call_sign: "9HAA9".to_string(),
            flag: "Malta".to_string(),
            port_of_registry: "Valletta".to_string(),
            owner_operator: "Example Shipping Ltd".to_string(),
            vessel_type: "Offshore support vessel".to_string(),
            notes: "Chartered through Q2.".to_string(),
            mmsi: "215123456".to_string(),
            gross_tonnage: Some(3_456.0),
            net_tonnage: Some(1_035.5),
            gross_registered_tonnage: Some(3_100.0),
            deadweight_tonnage: Some(4_200.75),
            length_overall_m: Some(78.5),
            length_between_perpendiculars_m: Some(71.25),
            breadth_m: Some(18.0),
            deep_draft_m: Some(6.4),
            height_m: Some(32.5),
            main_engine_type: "8-cylinder medium-speed diesel".to_string(),
            fuel_grade: "MGO / DMA".to_string(),
            generator_type: "3 × 800 kW diesel generator".to_string(),
            daily_generator_consumption_l: Some(2_400.5),
            ops_mode: "DP".to_string(),
            block_coefficient: Some(0.82),
            block_coefficient_reference_draft_m: Some(6.2),
            updated_epoch_secs: 0,
        }
    }

    #[test]
    fn a_saved_record_round_trips_through_the_singleton_row() {
        let conn = test_connection();
        let stored = record("MV Example").stamped();
        assert!(
            stored.updated_epoch_secs > 1_600_000_000,
            "the stamp must be a real epoch, got {}",
            stored.updated_epoch_secs
        );

        upsert_vessel_info(&conn, &stored).expect("insert");
        let read_back = read_vessel_info(&conn).expect("read").expect("a row");

        // Every field survives: the record is the row, and nothing is derived on the way out.
        assert_eq!(read_back, stored);
    }

    #[test]
    fn a_second_save_replaces_the_first_record() {
        let conn = test_connection();
        upsert_vessel_info(&conn, &record("MV First")).expect("first");
        upsert_vessel_info(&conn, &record("MV Second")).expect("second");

        let rows: i64 = conn
            .query_row("SELECT COUNT(*) FROM vessel_info", [], |row| row.get(0))
            .expect("count");
        assert_eq!(rows, 1, "the singleton must never become two rows");
        assert_eq!(
            read_vessel_info(&conn).expect("read").expect("a row").name,
            "MV Second"
        );
    }

    #[test]
    fn an_untouched_database_reports_no_vessel() {
        let conn = test_connection();
        assert!(
            read_vessel_info(&conn).expect("read").is_none(),
            "a fresh installation has no vessel record — an absence, not an empty vessel"
        );
    }

    #[test]
    fn a_blank_name_is_refused_before_it_reaches_the_schema() {
        let err = VesselInfo {
            name: "   ".to_string(),
            ..VesselInfo::default()
        }
        .normalized()
        .expect_err("a nameless vessel must be refused");
        assert!(err.contains("name is required"), "unexpected message: {err}");

        // And the schema is the second guard behind that refusal.
        let conn = test_connection();
        let blank = VesselInfo {
            name: String::new(),
            ..record("x")
        };
        assert!(
            upsert_vessel_info(&conn, &blank).is_err(),
            "the CHECK must refuse a blank name"
        );
    }

    #[test]
    fn an_over_long_field_names_itself() {
        let err = VesselInfo {
            name: "MV Example".to_string(),
            call_sign: "X".repeat(MAX_FIELD_CHARS + 1),
            ..VesselInfo::default()
        }
        .normalized()
        .expect_err("an over-long field must be refused");
        assert!(
            err.contains("call sign"),
            "the refusal must name the field: {err}"
        );
    }

    #[test]
    fn fields_are_trimmed_and_empty_ones_are_omitted_from_a_report_header() {
        let normalized = VesselInfo {
            name: "  MV Example  ".to_string(),
            imo_number: " 9123456 ".to_string(),
            call_sign: "   ".to_string(),
            ..VesselInfo::default()
        }
        .normalized()
        .expect("normalized");

        assert_eq!(normalized.name, "MV Example");
        assert_eq!(normalized.imo_number, "9123456");

        assert_eq!(
            normalized.report_rows(),
            vec![
                ("Vessel", "MV Example".to_string()),
                ("IMO number", "9123456".to_string()),
            ],
            "an unrecorded field must be omitted, never printed blank"
        );
    }

    #[test]
    fn an_unrecorded_measurement_stays_unrecorded_in_the_row() {
        let conn = test_connection();
        let sparse = VesselInfo {
            name: "MV Sparse".to_string(),
            ..VesselInfo::default()
        };
        upsert_vessel_info(&conn, &sparse).expect("insert");
        let read_back = read_vessel_info(&conn).expect("read").expect("a row");

        // A measurement never entered is NULL — reading it back must not turn it into 0, because
        // "not recorded" and "zero draft" are different facts (Rule 11).
        assert_eq!(read_back.length_overall_m, None);
        assert_eq!(read_back.block_coefficient, None);
        assert_eq!(read_back.mmsi, "");
    }

    #[test]
    fn impossible_measurements_are_refused_and_name_the_field() {
        let negative = VesselInfo {
            name: "MV Example".to_string(),
            deep_draft_m: Some(-1.5),
            ..VesselInfo::default()
        }
        .normalized()
        .expect_err("a negative draft is not a vessel");
        assert!(negative.contains("deep draft"), "unexpected message: {negative}");

        let absurd = VesselInfo {
            name: "MV Example".to_string(),
            length_overall_m: Some(MAX_DIMENSION_M + 1.0),
            ..VesselInfo::default()
        }
        .normalized()
        .expect_err("a 1 km ship is a typo");
        assert!(
            absurd.contains("length overall (LOA)"),
            "unexpected message: {absurd}"
        );

        let not_a_number = VesselInfo {
            name: "MV Example".to_string(),
            gross_tonnage: Some(f64::NAN),
            ..VesselInfo::default()
        }
        .normalized()
        .expect_err("NaN is not a tonnage");
        assert!(
            not_a_number.contains("gross tonnage (GT)"),
            "unexpected message: {not_a_number}"
        );

        // Cb has a floor and a ceiling: 0, above 1 and NaN are all refused.
        for cb in [0.0, 1.2, f64::NAN] {
            let refused = VesselInfo {
                name: "MV Example".to_string(),
                block_coefficient: Some(cb),
                ..VesselInfo::default()
            }
            .normalized()
            .expect_err("Cb outside (0, 1] must be refused");
            assert!(
                refused.contains("block coefficient"),
                "unexpected message for {cb}: {refused}"
            );
        }

        // 0.82 (the record's own value) is accepted, and an absent measurement never fails.
        VesselInfo {
            name: "MV Example".to_string(),
            block_coefficient: Some(0.82),
            ..VesselInfo::default()
        }
        .normalized()
        .expect("a real block coefficient is accepted");
    }
}
