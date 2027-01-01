// src-tauri/src/chart_inventory.rs
// All SQL for the chart catalog and the installed-archive inventory (V004 + V005).  Rule 11: the
// webview never sees a statement, a table name or a path — it asks for records over the guarded
// bridge, and every statement here binds its parameters.
//
// Three shapes live here, one per table: the catalog meta + entries (an imported OFFER, replaced
// wholesale), and the installed archives (the INVENTORY + the single `is_active` flag).  Pure
// derivation (age, install state, filtering, dry-run planning) lives in `chart_catalog.rs`.

use rusqlite::{params, OptionalExtension, Row, Transaction, TransactionBehavior};

use crate::chart::ChartBounds;
use crate::chart_manifest::CatalogEntryDraft;
use crate::db::Db;

/// One catalog source's meta row (one per adapter that has supplied a catalog).
#[derive(Clone, Debug, PartialEq)]
pub struct CatalogSourceRow {
    pub source_id: String,
    pub catalog_id: String,
    pub title: String,
    pub issued_epoch_secs: i64,
    pub retrieved_epoch_secs: i64,
    pub source_file_name: String,
    /// Absolute folder a local manifest was picked from — held in Rust only, never sent over IPC.
    pub source_root: String,
    pub source_url: String,
}

/// One catalog entry row (V006: keyed by `(source_id, entry_id)`).
#[derive(Clone, Debug, PartialEq)]
pub struct CatalogEntryRow {
    pub source_id: String,
    pub entry_id: String,
    pub kind: String,
    pub title: String,
    pub region: String,
    pub states: Vec<String>,
    pub scale_band: String,
    pub bounds: ChartBounds,
    pub min_zoom: u8,
    pub max_zoom: u8,
    pub bytes: Option<u64>,
    pub sha256: String,
    pub source_kind: String,
    pub source_ref: String,
    pub source_revision: String,
    pub source_updated_epoch_secs: i64,
    pub source_status: String,
    pub payload_form: String,
    pub catalog_issued_epoch_secs: i64,
}

/// The catalog as read back: every source's meta plus every entry, ordered by title then id.
#[derive(Clone, Debug, PartialEq)]
pub struct CatalogSnapshot {
    pub sources: Vec<CatalogSourceRow>,
    pub entries: Vec<CatalogEntryRow>,
}

/// One installed archive's inventory row — the record the active flag lives on.
#[derive(Clone, Debug, PartialEq)]
pub struct ArchiveRow {
    pub archive_id: String,
    pub kind: String,
    pub file_name: String,
    pub title: String,
    pub catalog_entry_id: String,
    pub catalog_issued_epoch_secs: i64,
    pub installed_epoch_secs: i64,
    pub bytes: u64,
    pub payload_sha256: String,
    pub min_zoom: u8,
    pub max_zoom: u8,
    pub bounds: ChartBounds,
    pub is_active: bool,
    /// Adapter revision identity carried at install (`edtn.updn` for NOAA; empty for a checksum join).
    pub source_revision: String,
    /// The usage band the chart was installed as (`chart_band` vocabulary); empty when not
    /// recorded — a directly picked file, or a row installed before V009.
    pub band: String,
}

/// State codes are stored as a comma-separated list; empty string means none recorded.
fn join_states(states: &[String]) -> String {
    let mut seen: Vec<String> = Vec::new();
    for state in states {
        let cleaned = state.trim().to_ascii_uppercase();
        if !cleaned.is_empty() && !seen.contains(&cleaned) {
            seen.push(cleaned);
        }
    }
    seen.join(",")
}

fn split_states(stored: &str) -> Vec<String> {
    stored
        .split(',')
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .collect()
}

fn archive_from_row(row: &Row<'_>) -> rusqlite::Result<ArchiveRow> {
    Ok(ArchiveRow {
        archive_id: row.get(0)?,
        kind: row.get(1)?,
        file_name: row.get(2)?,
        title: row.get(3)?,
        catalog_entry_id: row.get(4)?,
        catalog_issued_epoch_secs: row.get(5)?,
        installed_epoch_secs: row.get(6)?,
        bytes: row.get::<_, i64>(7)?.max(0) as u64,
        payload_sha256: row.get(8)?,
        min_zoom: row.get(9)?,
        max_zoom: row.get(10)?,
        bounds: ChartBounds {
            min_longitude: row.get(11)?,
            min_latitude: row.get(12)?,
            max_longitude: row.get(13)?,
            max_latitude: row.get(14)?,
        },
        is_active: row.get::<_, i64>(15)? != 0,
        source_revision: row.get(16)?,
        band: row.get(17)?,
    })
}

const ARCHIVE_COLUMNS: &str = "archive_id, kind, file_name, title, catalog_entry_id, \
    catalog_issued_epoch_secs, installed_epoch_secs, bytes, payload_sha256, min_zoom, max_zoom, \
    min_longitude, min_latitude, max_longitude, max_latitude, is_active, source_revision, band";

fn source_from_row(row: &Row<'_>) -> rusqlite::Result<CatalogSourceRow> {
    Ok(CatalogSourceRow {
        source_id: row.get(0)?,
        catalog_id: row.get(1)?,
        title: row.get(2)?,
        issued_epoch_secs: row.get(3)?,
        retrieved_epoch_secs: row.get(4)?,
        source_file_name: row.get(5)?,
        source_root: row.get(6)?,
        source_url: row.get(7)?,
    })
}

/// Replaces ONE source's catalog (meta + entries) in one transaction — all-or-nothing.
///
/// Other sources' rows are untouched, so the local manifest and the NOAA ENC catalog coexist.
pub fn replace_catalog_for_source(
    db: &Db,
    source: &CatalogSourceRow,
    entries: &[CatalogEntryDraft],
) -> Result<usize, String> {
    db.with_conn("chart catalog import", |conn| -> Result<usize, rusqlite::Error> {
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute(
            "DELETE FROM chart_catalog_entries WHERE source_id = ?1",
            params![source.source_id],
        )?;
        tx.execute(
            "INSERT INTO chart_catalog_sources
                 (source_id, catalog_id, title, issued_epoch_secs, retrieved_epoch_secs,
                  source_file_name, source_root, source_url)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(source_id) DO UPDATE SET
                 catalog_id = excluded.catalog_id,
                 title = excluded.title,
                 issued_epoch_secs = excluded.issued_epoch_secs,
                 retrieved_epoch_secs = excluded.retrieved_epoch_secs,
                 source_file_name = excluded.source_file_name,
                 source_root = excluded.source_root,
                 source_url = excluded.source_url",
            params![
                source.source_id,
                source.catalog_id,
                source.title,
                source.issued_epoch_secs,
                source.retrieved_epoch_secs,
                source.source_file_name,
                source.source_root,
                source.source_url,
            ],
        )?;
        for entry in entries {
            tx.execute(
                "INSERT INTO chart_catalog_entries
                     (source_id, entry_id, kind, title, region, states, scale_band,
                      min_longitude, min_latitude, max_longitude, max_latitude,
                      min_zoom, max_zoom, bytes, sha256, source_kind, source_ref,
                      source_revision, source_updated_epoch_secs, source_status, payload_form,
                      catalog_issued_epoch_secs)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15,
                         ?16, ?17, ?18, ?19, ?20, ?21, ?22)",
                params![
                    source.source_id,
                    entry.entry_id,
                    entry.kind,
                    entry.title,
                    entry.region,
                    join_states(&entry.states),
                    entry.scale_band,
                    entry.bounds.min_longitude,
                    entry.bounds.min_latitude,
                    entry.bounds.max_longitude,
                    entry.bounds.max_latitude,
                    entry.min_zoom,
                    entry.max_zoom,
                    entry.bytes.map(|value| value as i64),
                    entry.sha256,
                    entry.source_kind,
                    entry.source_ref,
                    entry.source_revision,
                    entry.source_updated_epoch_secs,
                    entry.source_status,
                    entry.payload_form,
                    entry.catalog_issued_epoch_secs,
                ],
            )?;
        }
        tx.commit()?;
        Ok(entries.len())
    })
}

fn entry_from_row(row: &Row<'_>) -> rusqlite::Result<CatalogEntryRow> {
    let states: String = row.get(5)?;
    Ok(CatalogEntryRow {
        source_id: row.get(0)?,
        entry_id: row.get(1)?,
        kind: row.get(2)?,
        title: row.get(3)?,
        region: row.get(4)?,
        states: split_states(&states),
        scale_band: row.get(6)?,
        bounds: ChartBounds {
            min_longitude: row.get(7)?,
            min_latitude: row.get(8)?,
            max_longitude: row.get(9)?,
            max_latitude: row.get(10)?,
        },
        min_zoom: row.get(11)?,
        max_zoom: row.get(12)?,
        bytes: row.get::<_, Option<i64>>(13)?.map(|value| value.max(0) as u64),
        sha256: row.get(14)?,
        source_kind: row.get(15)?,
        source_ref: row.get(16)?,
        source_revision: row.get(17)?,
        source_updated_epoch_secs: row.get(18)?,
        source_status: row.get(19)?,
        payload_form: row.get(20)?,
        catalog_issued_epoch_secs: row.get(21)?,
    })
}

/// Reads every catalog source and every entry, or `None` when no source has been imported yet.
///
/// Both statements run inside one deferred read transaction on one connection, so a concurrent
/// import can never hand a caller new meta with old entries (or the reverse).
pub fn read_catalog(db: &Db) -> Result<Option<CatalogSnapshot>, String> {
    db.with_conn(
        "chart catalog read",
        |conn| -> Result<Option<CatalogSnapshot>, String> {
            let tx = conn
                .transaction_with_behavior(TransactionBehavior::Deferred)
                .map_err(|err| format!("the catalog read could not begin ({err})"))?;
            let sources = {
                let mut statement = tx
                    .prepare(
                        "SELECT source_id, catalog_id, title, issued_epoch_secs, retrieved_epoch_secs,
                                source_file_name, source_root, source_url
                         FROM chart_catalog_sources
                         ORDER BY source_id",
                    )
                    .map_err(|err| err.to_string())?;
                let rows = statement
                    .query_map([], source_from_row)
                    .map_err(|err| err.to_string())?;
                rows.collect::<rusqlite::Result<Vec<_>>>()
                    .map_err(|err| err.to_string())?
            };
            if sources.is_empty() {
                return Ok(None);
            }
            let entries = {
                let mut statement = tx
                    .prepare(
                        "SELECT source_id, entry_id, kind, title, region, states, scale_band,
                                min_longitude, min_latitude, max_longitude, max_latitude,
                                min_zoom, max_zoom, bytes, sha256, source_kind, source_ref,
                                source_revision, source_updated_epoch_secs, source_status,
                                payload_form, catalog_issued_epoch_secs
                         FROM chart_catalog_entries
                         ORDER BY title COLLATE NOCASE, entry_id",
                    )
                    .map_err(|err| err.to_string())?;
                let rows = statement
                    .query_map([], entry_from_row)
                    .map_err(|err| err.to_string())?;
                rows.collect::<rusqlite::Result<Vec<_>>>()
                    .map_err(|err| err.to_string())?
            };
            Ok(Some(CatalogSnapshot { sources, entries }))
        },
    )
}

/// One acquired source bundle's record (V006 `chart_bundles`) — provenance for the conversion
/// boundary, never a chart archive.
#[derive(Clone, Debug, PartialEq)]
pub struct BundleRow {
    pub entry_id: String,
    pub source_id: String,
    pub revision: String,
    pub bundle_sha256: String,
    pub bundle_bytes: u64,
    pub bundle_rel_path: String,
    pub downloaded_epoch_secs: i64,
}

/// The one acquired bundle for an entry, when present.
pub fn read_bundle(db: &Db, entry_id: &str) -> Result<Option<BundleRow>, String> {
    db.with_conn("chart bundle read", |conn| -> rusqlite::Result<Option<BundleRow>> {
        conn.query_row(
            "SELECT entry_id, source_id, revision, bundle_sha256, bundle_bytes,
                    bundle_rel_path, downloaded_epoch_secs
             FROM chart_bundles WHERE entry_id = ?1",
            params![entry_id],
            |row| {
                Ok(BundleRow {
                    entry_id: row.get(0)?,
                    source_id: row.get(1)?,
                    revision: row.get(2)?,
                    bundle_sha256: row.get(3)?,
                    bundle_bytes: row.get::<_, i64>(4)?.max(0) as u64,
                    bundle_rel_path: row.get(5)?,
                    downloaded_epoch_secs: row.get(6)?,
                })
            },
        )
        .optional()
    })
}

/// Every acquired bundle, keyed by entry id.
pub fn list_bundles(db: &Db) -> Result<Vec<BundleRow>, String> {
    db.with_conn("chart bundle list", |conn| -> rusqlite::Result<Vec<BundleRow>> {
        let mut statement = conn.prepare(
            "SELECT entry_id, source_id, revision, bundle_sha256, bundle_bytes,
                    bundle_rel_path, downloaded_epoch_secs
             FROM chart_bundles",
        )?;
        let rows = statement.query_map([], |row| {
            Ok(BundleRow {
                entry_id: row.get(0)?,
                source_id: row.get(1)?,
                revision: row.get(2)?,
                bundle_sha256: row.get(3)?,
                bundle_bytes: row.get::<_, i64>(4)?.max(0) as u64,
                bundle_rel_path: row.get(5)?,
                downloaded_epoch_secs: row.get(6)?,
            })
        })?;
        rows.collect()
    })
}

/// Records (or replaces) the acquired bundle for one entry.
pub fn upsert_bundle(db: &Db, row: &BundleRow) -> Result<(), String> {
    db.with_conn("chart bundle write", |conn| -> rusqlite::Result<()> {
        conn.execute(
            "INSERT INTO chart_bundles
                 (entry_id, source_id, revision, bundle_sha256, bundle_bytes,
                  bundle_rel_path, downloaded_epoch_secs)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(entry_id) DO UPDATE SET
                 source_id = excluded.source_id,
                 revision = excluded.revision,
                 bundle_sha256 = excluded.bundle_sha256,
                 bundle_bytes = excluded.bundle_bytes,
                 bundle_rel_path = excluded.bundle_rel_path,
                 downloaded_epoch_secs = excluded.downloaded_epoch_secs",
            params![
                row.entry_id,
                row.source_id,
                row.revision,
                row.bundle_sha256,
                row.bundle_bytes,
                row.bundle_rel_path,
                row.downloaded_epoch_secs,
            ],
        )?;
        Ok(())
    })
}

/// Removes one entry's acquired-bundle record — the purge that follows deleting its folder.  The
/// answer is whether a row existed; a missing row is not an error.
pub fn delete_bundle(db: &Db, entry_id: &str) -> Result<bool, String> {
    db.with_conn("chart bundle delete", |conn| -> rusqlite::Result<bool> {
        let removed = conn.execute(
            "DELETE FROM chart_bundles WHERE entry_id = ?1",
            params![entry_id],
        )?;
        Ok(removed > 0)
    })
}

/// One finished update bisect's verdict for a cell (V007 `chart_conversion_failures`).
#[derive(Clone, Debug, PartialEq)]
pub struct ConversionFailureRow {
    pub entry_id: String,
    /// The catalog revision the verdict was reached at — a new revision is a new key.
    pub revision: String,
    /// `unconvertible-base` | `bad-update` | `transient` | `inconclusive`.
    pub state: String,
    pub bad_update: String,
    pub last_good: String,
    pub reason: String,
    pub timed_out: bool,
    /// Parked in the Plan B holding pen: the pipeline planner skips the cell until an operator
    /// releases it (V008).
    pub holding_pen: bool,
    pub detected_epoch_secs: i64,
}

const CONVERSION_FAILURE_COLUMNS: &str = "entry_id, revision, state, bad_update, last_good, \
    reason, timed_out, holding_pen, detected_epoch_secs";

fn conversion_failure_from_row(row: &Row<'_>) -> rusqlite::Result<ConversionFailureRow> {
    Ok(ConversionFailureRow {
        entry_id: row.get(0)?,
        revision: row.get(1)?,
        state: row.get(2)?,
        bad_update: row.get(3)?,
        last_good: row.get(4)?,
        reason: row.get(5)?,
        timed_out: row.get::<_, i64>(6)? != 0,
        holding_pen: row.get::<_, i64>(7)? != 0,
        detected_epoch_secs: row.get(8)?,
    })
}

/// Records (or replaces) the bisect verdict for one entry at one catalog revision.
pub fn record_conversion_failure(db: &Db, row: &ConversionFailureRow) -> Result<(), String> {
    db.with_conn("chart conversion failure write", |conn| -> rusqlite::Result<()> {
        conn.execute(
            "INSERT INTO chart_conversion_failures
                 (entry_id, revision, state, bad_update, last_good, reason, timed_out,
                  holding_pen, detected_epoch_secs)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(entry_id, revision) DO UPDATE SET
                 state = excluded.state,
                 bad_update = excluded.bad_update,
                 last_good = excluded.last_good,
                 reason = excluded.reason,
                 timed_out = excluded.timed_out,
                 holding_pen = excluded.holding_pen,
                 detected_epoch_secs = excluded.detected_epoch_secs",
            params![
                row.entry_id,
                row.revision,
                row.state,
                row.bad_update,
                row.last_good,
                row.reason,
                if row.timed_out { 1 } else { 0 },
                if row.holding_pen { 1 } else { 0 },
                row.detected_epoch_secs,
            ],
        )?;
        Ok(())
    })
}

/// Every recorded verdict, ordered by entry id then revision.
pub fn list_conversion_failures(db: &Db) -> Result<Vec<ConversionFailureRow>, String> {
    let sql = format!(
        "SELECT {CONVERSION_FAILURE_COLUMNS} FROM chart_conversion_failures \
         ORDER BY entry_id, revision"
    );
    db.with_conn(
        "chart conversion failure list",
        |conn| -> rusqlite::Result<Vec<ConversionFailureRow>> {
            let mut statement = conn.prepare(&sql)?;
            let rows = statement.query_map([], conversion_failure_from_row)?;
            rows.collect()
        },
    )
}

/// Releases one entry from the Plan B holding pen: every recorded verdict for the entry is removed,
/// so the pipeline planner offers the cell again.  Answers how many rows were removed; nothing on
/// disk is touched (installed archives and converted receipts are not candidates).
pub fn clear_conversion_failures_for_entry(db: &Db, entry_id: &str) -> Result<usize, String> {
    db.with_conn(
        "chart conversion holding pen release",
        |conn| -> rusqlite::Result<usize> {
            conn.execute(
                "DELETE FROM chart_conversion_failures WHERE entry_id = ?1",
                params![entry_id],
            )
        },
    )
}

/// Clears one entry's verdict for a revision (a successful conversion calls this); `true` when a
/// row existed.
pub fn clear_conversion_failure(
    db: &Db,
    entry_id: &str,
    revision: &str,
) -> Result<bool, String> {
    db.with_conn(
        "chart conversion failure clear",
        |conn| -> rusqlite::Result<bool> {
            let removed = conn.execute(
                "DELETE FROM chart_conversion_failures WHERE entry_id = ?1 AND revision = ?2",
                params![entry_id, revision],
            )?;
            Ok(removed > 0)
        },
    )
}

/// Every installed archive, ordered by title then id.
pub fn list_archives(db: &Db) -> Result<Vec<ArchiveRow>, String> {
    db.with_conn("chart inventory read", |conn| -> rusqlite::Result<Vec<ArchiveRow>> {
        let sql = format!(
            "SELECT {ARCHIVE_COLUMNS} FROM chart_archives ORDER BY title COLLATE NOCASE, archive_id"
        );
        let mut statement = conn.prepare(&sql)?;
        let rows = statement.query_map([], archive_from_row)?;
        rows.collect()
    })
}

/// One installed archive by id.
pub fn read_archive(db: &Db, archive_id: &str) -> Result<Option<ArchiveRow>, String> {
    db.with_conn(
        "chart archive read",
        |conn| -> rusqlite::Result<Option<ArchiveRow>> {
            let sql = format!("SELECT {ARCHIVE_COLUMNS} FROM chart_archives WHERE archive_id = ?1");
            conn.query_row(&sql, params![archive_id], archive_from_row)
                .optional()
        },
    )
}

/// One archive's **operator datum note** (V020 `chart_archive_notes`) — Tier B of the sounding-datum
/// capture design, and the last resort: it is consulted only when neither the archive itself
/// (metadata, or its own `M_SDAT` tiles) nor any overlapping installed chart states a datum.
///
/// Keyed by the archive's content-derived id, so a re-installed or swapped chart can never inherit
/// somebody else's note.  A row exists only because a human wrote one — there is no default, and
/// nothing in this build pre-fills it (`MLLW` is never assumed).  The write path is the documented
/// contract of V020; the editing surface is deliberately not wired yet, so a note is displayed as
/// *operator-stated, not in the archive* and never presented as something the chart recorded.
pub struct ArchiveDatumNote {
    pub sounding_datum: String,
    pub vertical_datum: String,
    pub note: String,
    pub updated_epoch_secs: i64,
}

/// Reads one archive's operator datum note, or `None` when none was written.
pub fn read_archive_note(db: &Db, archive_id: &str) -> Result<Option<ArchiveDatumNote>, String> {
    db.with_conn(
        "chart archive note read",
        |conn| -> rusqlite::Result<Option<ArchiveDatumNote>> {
            conn.query_row(
                "SELECT sounding_datum, vertical_datum, note, updated_epoch_secs
                   FROM chart_archive_notes WHERE archive_id = ?1",
                params![archive_id],
                |row| {
                    Ok(ArchiveDatumNote {
                        sounding_datum: row.get(0)?,
                        vertical_datum: row.get(1)?,
                        note: row.get(2)?,
                        updated_epoch_secs: row.get(3)?,
                    })
                },
            )
            .optional()
        },
    )
}

/// The installed archive a catalog entry currently maps to, if any.
pub fn archive_by_catalog_entry(db: &Db, entry_id: &str) -> Result<Option<ArchiveRow>, String> {
    if entry_id.is_empty() {
        return Ok(None);
    }
    db.with_conn(
        "chart archive by entry read",
        |conn| -> rusqlite::Result<Option<ArchiveRow>> {
            let sql =
                format!("SELECT {ARCHIVE_COLUMNS} FROM chart_archives WHERE catalog_entry_id = ?1");
            conn.query_row(&sql, params![entry_id], archive_from_row)
                .optional()
        },
    )
}

/// The active archive's row, when one is marked active.
pub fn active_archive(db: &Db) -> Result<Option<ArchiveRow>, String> {
    db.with_conn(
        "chart active archive read",
        |conn| -> rusqlite::Result<Option<ArchiveRow>> {
            let sql = format!("SELECT {ARCHIVE_COLUMNS} FROM chart_archives WHERE is_active = 1");
            conn.query_row(&sql, [], archive_from_row).optional()
        },
    )
}

/// Whether any archive has been installed (the legacy pointer migration runs only when empty).
pub fn inventory_is_empty(db: &Db) -> Result<bool, String> {
    let count: i64 = db.with_conn("chart inventory count", |conn| {
        conn.query_row("SELECT COUNT(*) FROM chart_archives", [], |row| row.get(0))
    })?;
    Ok(count == 0)
}

/// Inserts the legacy `active.json` record once — a no-op when the inventory already has a row.
pub fn seed_archive(db: &Db, row: &ArchiveRow) -> Result<bool, String> {
    with_immediate(db, "chart legacy pointer migration", |tx| -> rusqlite::Result<bool> {
        let count: i64 = tx.query_row("SELECT COUNT(*) FROM chart_archives", [], |r| r.get(0))?;
        if count > 0 {
            return Ok(false);
        }
        insert_archive_tx(tx, row)?;
        Ok(true)
    })
}

/// Runs `f` inside one `BEGIN IMMEDIATE` transaction; a returned `Err` or a failed commit rolls
/// the whole change back.  Every multi-step install uses this so a row and a file can never
/// disagree (Rule 11 §6).
pub fn with_immediate<T, E>(
    db: &Db,
    operation: &str,
    f: impl FnOnce(&Transaction<'_>) -> Result<T, E>,
) -> Result<T, String>
where
    E: std::fmt::Display,
{
    db.with_conn(operation, |conn| -> Result<T, String> {
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| format!("the transaction could not begin ({err})"))?;
        let value = f(&tx).map_err(|err| err.to_string())?;
        tx.commit()
            .map_err(|err| format!("the transaction could not be committed ({err})"))?;
        Ok(value)
    })
}

/// Inserts or updates one inventory row inside a caller-owned transaction.
///
/// `ON CONFLICT(archive_id)` — deliberately NOT `INSERT OR REPLACE`: SQLite's REPLACE resolves a
/// unique-index conflict by DELETING the conflicting row, so replacing an active archive would
/// silently delete whichever other archive held the active flag instead of refusing.  An upsert on
/// the primary key keeps the partial active-index a real constraint.
pub fn insert_archive_tx(tx: &Transaction<'_>, row: &ArchiveRow) -> rusqlite::Result<()> {
    tx.execute(
        "INSERT INTO chart_archives
             (archive_id, kind, file_name, title, catalog_entry_id, catalog_issued_epoch_secs,
              installed_epoch_secs, bytes, payload_sha256, min_zoom, max_zoom,
              min_longitude, min_latitude, max_longitude, max_latitude, is_active,
              source_revision, band)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)
         ON CONFLICT(archive_id) DO UPDATE SET
             kind = excluded.kind,
             file_name = excluded.file_name,
             title = excluded.title,
             catalog_entry_id = excluded.catalog_entry_id,
             catalog_issued_epoch_secs = excluded.catalog_issued_epoch_secs,
             installed_epoch_secs = excluded.installed_epoch_secs,
             bytes = excluded.bytes,
             payload_sha256 = excluded.payload_sha256,
             min_zoom = excluded.min_zoom,
             max_zoom = excluded.max_zoom,
             min_longitude = excluded.min_longitude,
             min_latitude = excluded.min_latitude,
             max_longitude = excluded.max_longitude,
             max_latitude = excluded.max_latitude,
             is_active = excluded.is_active,
             source_revision = excluded.source_revision,
             band = excluded.band",
        params![
            row.archive_id,
            row.kind,
            row.file_name,
            row.title,
            row.catalog_entry_id,
            row.catalog_issued_epoch_secs,
            row.installed_epoch_secs,
            row.bytes as i64,
            row.payload_sha256,
            row.min_zoom,
            row.max_zoom,
            row.bounds.min_longitude,
            row.bounds.min_latitude,
            row.bounds.max_longitude,
            row.bounds.max_latitude,
            if row.is_active { 1_i64 } else { 0_i64 },
            row.source_revision,
            row.band,
        ],
    )?;
    Ok(())
}

/// Removes one inventory row inside a caller-owned transaction.
pub fn delete_archive_tx(tx: &Transaction<'_>, archive_id: &str) -> rusqlite::Result<()> {
    tx.execute(
        "DELETE FROM chart_archives WHERE archive_id = ?1",
        params![archive_id],
    )?;
    Ok(())
}

/// Clears the active flag (the partial unique index admits only one active row).
pub fn clear_active_tx(tx: &Transaction<'_>) -> rusqlite::Result<()> {
    tx.execute("UPDATE chart_archives SET is_active = 0 WHERE is_active = 1", [])?;
    Ok(())
}

/// Marks one archive active inside a caller-owned transaction (call `clear_active_tx` first).
pub fn set_active_tx(tx: &Transaction<'_>, archive_id: &str) -> rusqlite::Result<()> {
    tx.execute(
        "UPDATE chart_archives SET is_active = 1 WHERE archive_id = ?1",
        params![archive_id],
    )?;
    Ok(())
}

/// Flips the single active flag in one transaction.
pub fn set_active(db: &Db, archive_id: &str) -> Result<(), String> {
    with_immediate(db, "chart activation", |tx| -> rusqlite::Result<()> {
        clear_active_tx(tx)?;
        set_active_tx(tx, archive_id)?;
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    struct Scratch(PathBuf);

    impl Scratch {
        fn new(label: &str) -> Self {
            let unique = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|elapsed| elapsed.as_nanos())
                .unwrap_or(0);
            let path = std::env::temp_dir().join(format!("tmt-inv-{label}-{unique}"));
            fs::create_dir_all(&path).expect("scratch directory");
            Self(path)
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn entry(id: &str, kind: &str, bytes: Option<u64>) -> CatalogEntryDraft {
        CatalogEntryDraft {
            entry_id: id.to_string(),
            kind: kind.to_string(),
            title: format!("Chart {id}"),
            region: "West".to_string(),
            states: vec!["CA".to_string()],
            scale_band: "harbour".to_string(),
            bounds: ChartBounds {
                min_longitude: -119.1,
                min_latitude: 33.3,
                max_longitude: -118.8,
                max_latitude: 33.6,
            },
            min_zoom: 9,
            max_zoom: 15,
            bytes,
            sha256: String::new(),
            source_kind: "local-file".to_string(),
            source_ref: format!("payloads/{id}.pmtiles"),
            source_revision: String::new(),
            source_updated_epoch_secs: 0,
            source_status: String::new(),
            payload_form: "pmtiles".to_string(),
            catalog_issued_epoch_secs: 1_700_000_000,
        }
    }

    fn source(source_id: &str) -> CatalogSourceRow {
        CatalogSourceRow {
            source_id: source_id.to_string(),
            catalog_id: "test".to_string(),
            title: "Test catalog".to_string(),
            issued_epoch_secs: 1_700_000_000,
            retrieved_epoch_secs: 1_700_000_100,
            source_file_name: "catalog.json".to_string(),
            source_root: "/tmp/catalog".to_string(),
            source_url: String::new(),
        }
    }

    fn archive(id: &str, entry_id: &str, active: bool) -> ArchiveRow {
        ArchiveRow {
            archive_id: id.to_string(),
            kind: "s57-pmtiles".to_string(),
            file_name: format!("chart-{id}.pmtiles"),
            title: format!("Installed {id}"),
            catalog_entry_id: entry_id.to_string(),
            catalog_issued_epoch_secs: 1_700_000_000,
            installed_epoch_secs: 1_700_000_200,
            bytes: 1234,
            payload_sha256: String::new(),
            min_zoom: 9,
            max_zoom: 15,
            bounds: entry("x", "s57-pmtiles", None).bounds,
            is_active: active,
            source_revision: String::new(),
            band: String::new(),
        }
    }

    #[test]
    fn a_catalog_round_trips_and_a_source_reimport_replaces_only_its_own_rows() {
        let scratch = Scratch::new("catalog");
        let db = Db::open(&scratch.0).expect("db");
        assert!(read_catalog(&db).expect("read").is_none());

        let count = replace_catalog_for_source(
            &db,
            &source("local-file"),
            &[entry("a", "s57-pmtiles", Some(100))],
        )
        .expect("import");
        assert_eq!(count, 1);
        let snapshot = read_catalog(&db).expect("read").expect("catalog present");
        assert_eq!(snapshot.sources.len(), 1);
        assert_eq!(snapshot.sources[0].catalog_id, "test");
        assert_eq!(snapshot.entries.len(), 1);
        assert_eq!(snapshot.entries[0].source_id, "local-file");
        assert_eq!(snapshot.entries[0].states, vec!["CA".to_string()]);
        assert_eq!(snapshot.entries[0].bytes, Some(100));
        assert_eq!(snapshot.entries[0].source_ref, "payloads/a.pmtiles");

        // A second source coexists; replacing local-file again leaves it untouched.
        replace_catalog_for_source(
            &db,
            &source("noaa-enc"),
            &[entry("noaa-enc:US5HOUCH", "s57-pmtiles", None)],
        )
        .expect("noaa import");
        replace_catalog_for_source(&db, &source("local-file"), &[])
            .expect("clear local");
        let snapshot = read_catalog(&db).expect("read").expect("catalog present");
        assert_eq!(snapshot.sources.len(), 2);
        assert_eq!(snapshot.entries.len(), 1);
        assert_eq!(snapshot.entries[0].source_id, "noaa-enc");
        assert_eq!(snapshot.entries[0].bytes, None, "a null size stays null");

        replace_catalog_for_source(
            &db,
            &source("local-file"),
            &[
                entry("b", "s57-pmtiles", None),
                entry("c", "s57-pmtiles", None),
            ],
        )
        .expect("replace");
        let snapshot = read_catalog(&db).expect("read").expect("catalog present");
        assert_eq!(snapshot.entries.len(), 3);
    }

    #[test]
    fn inventory_rows_round_trip_and_activation_flips_one_flag_at_a_time() {
        let scratch = Scratch::new("inventory");
        let db = Db::open(&scratch.0).expect("db");
        assert!(inventory_is_empty(&db).expect("empty"));

        with_immediate(&db, "seed", |tx| -> rusqlite::Result<()> {
            insert_archive_tx(tx, &archive("aaaa", "e1", true))?;
            insert_archive_tx(tx, &archive("bbbb", "e2", false))?;
            Ok(())
        })
        .expect("seed");

        let rows = list_archives(&db).expect("list");
        assert_eq!(rows.len(), 2);
        let active = active_archive(&db).expect("active").expect("one active");
        assert_eq!(active.archive_id, "aaaa");
        assert_eq!(read_archive(&db, "bbbb").expect("read").expect("row").catalog_entry_id, "e2");
        assert_eq!(
            archive_by_catalog_entry(&db, "e2").expect("by entry").expect("row").archive_id,
            "bbbb"
        );

        set_active(&db, "bbbb").expect("activate");
        let rows = list_archives(&db).expect("list");
        assert_eq!(rows.iter().filter(|row| row.is_active).count(), 1);
        assert_eq!(active_archive(&db).expect("active").expect("one").archive_id, "bbbb");
    }

    #[test]
    fn the_schema_refuses_two_active_rows_and_two_rows_for_one_catalog_entry() {
        let scratch = Scratch::new("indexes");
        let db = Db::open(&scratch.0).expect("db");
        with_immediate(&db, "first", |tx| insert_archive_tx(tx, &archive("aaaa", "e1", true)))
            .expect("first");

        let second_active = with_immediate(&db, "second", |tx| {
            insert_archive_tx(tx, &archive("bbbb", "e2", true))
        });
        assert!(
            second_active.is_err(),
            "the partial unique index must refuse a second active archive"
        );

        let duplicate_entry = with_immediate(&db, "third", |tx| {
            insert_archive_tx(tx, &archive("cccc", "e1", false))
        });
        assert!(
            duplicate_entry.is_err(),
            "one catalog entry must map to at most one installed archive"
        );
    }

    #[test]
    fn legacy_seed_runs_once_and_never_overwrites_an_inventory() {
        let scratch = Scratch::new("seed");
        let db = Db::open(&scratch.0).expect("db");
        assert!(seed_archive(&db, &archive("aaaa", "", true)).expect("first seed"));
        assert!(!seed_archive(&db, &archive("bbbb", "", true)).expect("second seed"));
        assert_eq!(list_archives(&db).expect("list").len(), 1);
    }

    #[test]
    fn conversion_failure_marks_are_keyed_by_revision_and_cleared_on_success() {
        let scratch = Scratch::new("conversion-failure");
        let db = Db::open(&scratch.0).expect("db");
        let marker = |entry_id: &str, revision: &str, state: &str| ConversionFailureRow {
            entry_id: entry_id.to_string(),
            revision: revision.to_string(),
            state: state.to_string(),
            bad_update: "US5HOUCH.002".to_string(),
            last_good: "US5HOUCH.001".to_string(),
            reason: "no staging growth for 200s".to_string(),
            timed_out: true,
            holding_pen: true,
            detected_epoch_secs: 1_700_000_500,
        };
        record_conversion_failure(&db, &marker("noaa-enc:US5HOUCH", "6.0", "bad-update"))
            .expect("record");
        let rows = list_conversion_failures(&db).expect("list");
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].state, "bad-update");
        assert_eq!(rows[0].bad_update, "US5HOUCH.002");
        assert!(rows[0].timed_out, "the timed-out flag round-trips");
        assert!(rows[0].holding_pen, "the Plan B holding-pen flag round-trips");

        record_conversion_failure(&db, &marker("noaa-enc:US5HOUCH", "7.0", "unconvertible-base"))
            .expect("record second revision");
        let rows = list_conversion_failures(&db).expect("list");
        assert_eq!(
            rows.len(),
            2,
            "both revisions are kept, keyed (entry_id, revision)"
        );
        assert_eq!(rows[0].revision, "6.0");
        assert_eq!(rows[1].revision, "7.0");
        assert_eq!(rows[1].state, "unconvertible-base");

        // Re-recording the same key replaces the verdict rather than duplicating it.
        record_conversion_failure(&db, &marker("noaa-enc:US5HOUCH", "6.0", "transient"))
            .expect("replace");
        let rows = list_conversion_failures(&db).expect("list");
        assert_eq!(rows.len(), 2, "the same key replaces, never duplicates");
        assert_eq!(rows[0].state, "transient");

        assert!(
            clear_conversion_failure(&db, "noaa-enc:US5HOUCH", "6.0").expect("clear"),
            "clearing an existing verdict reports true"
        );
        assert!(!clear_conversion_failure(&db, "noaa-enc:US5HOUCH", "6.0").expect("clear again"));
        let rows = list_conversion_failures(&db).expect("list");
        assert_eq!(rows.len(), 1, "clearing one revision leaves the other in place");
        assert_eq!(rows[0].revision, "7.0");

        // The holding-pen release drops every revision the entry has, and nothing else.
        record_conversion_failure(&db, &marker("noaa-enc:US5HOUCH", "6.0", "watchdog-timeout"))
            .expect("record second revision");
        record_conversion_failure(&db, &marker("noaa-enc:US5OTHER", "6.0", "watchdog-timeout"))
            .expect("record another entry");
        assert_eq!(
            clear_conversion_failures_for_entry(&db, "noaa-enc:US5HOUCH").expect("release"),
            2,
            "both revisions of the released entry go"
        );
        let rows = list_conversion_failures(&db).expect("list");
        assert_eq!(rows.len(), 1, "another entry's hold is untouched");
        assert_eq!(rows[0].entry_id, "noaa-enc:US5OTHER");
        assert_eq!(
            clear_conversion_failures_for_entry(&db, "noaa-enc:US5HOUCH").expect("release again"),
            0
        );
    }
}




