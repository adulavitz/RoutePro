// src-tauri/src/vessel.rs
// The vessel record: the identity of the asset this installation works on (V003).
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
//     validate" is not a guarantee.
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

/// The vessel record — the mirror in `src/types.ts` is field-for-field (Rule 11).
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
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
            updated_epoch_secs: self.updated_epoch_secs,
        };

        if trimmed.name.is_empty() {
            return Err("a vessel name is required".to_string());
        }

        let fields: [(&str, &String); 7] = [
            ("name", &trimmed.name),
            ("IMO number", &trimmed.imo_number),
            ("call sign", &trimmed.call_sign),
            ("flag", &trimmed.flag),
            ("port of registry", &trimmed.port_of_registry),
            ("owner / operator", &trimmed.owner_operator),
            ("vessel type", &trimmed.vessel_type),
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
             owner_operator, vessel_type, notes, updated_epoch_secs
         ) VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(id) DO UPDATE SET
             name               = excluded.name,
             imo_number         = excluded.imo_number,
             call_sign          = excluded.call_sign,
             flag               = excluded.flag,
             port_of_registry   = excluded.port_of_registry,
             owner_operator     = excluded.owner_operator,
             vessel_type        = excluded.vessel_type,
             notes              = excluded.notes,
             updated_epoch_secs = excluded.updated_epoch_secs",
        params![
            record.name,
            record.imo_number,
            record.call_sign,
            record.flag,
            record.port_of_registry,
            record.owner_operator,
            record.vessel_type,
            record.notes,
            record.updated_epoch_secs
        ],
    )?;
    Ok(())
}

/// The one read behind `get_vessel_info`, the save's read-back and the report header.
fn read_vessel_info(conn: &Connection) -> rusqlite::Result<Option<VesselInfo>> {
    conn.query_row(
        "SELECT name, imo_number, call_sign, flag, port_of_registry,
                owner_operator, vessel_type, notes, updated_epoch_secs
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
                updated_epoch_secs: row.get(8)?,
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
}
