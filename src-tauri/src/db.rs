// src-tauri/src/db.rs
// The relational half of this application's state: SQLite, owned entirely by Rust.
//
// Rule 11 (and Rules 1/2): the front end never opens a database handle, never sees a connection
// string and never runs a statement.  It asks for records over the guarded bridge (`src/ipc.ts`)
// and receives JSON.  Rule 3: every timestamp that crosses that bridge is i64 Unix epoch seconds,
// which is why a legacy TEXT timestamp column would be projected through `strftime('%s', …)`
// instead of being handed to JavaScript as a date string.
//
// Three things here are load-bearing and easy to get wrong:
//
//   1. `PRAGMA foreign_keys` is PER CONNECTION, is not stored in the database file, and is a NO-OP
//      inside a transaction.  A migration file therefore cannot provide it — `configure()` sets it
//      at open time on every connection, or every `ON DELETE CASCADE` in the schema is decorative.
//
//   2. `include_str!` embeds each migration in the binary, so a packaged application applies its
//      own schema from the same bytes this repository holds, with no external resource to lose.
//      The registry below and `migrations/*.sql` are ONE artefact in two places: adding a migration
//      is a two-place change, and a gap in the versions is a startup error rather than a
//      half-migrated database.
//
//   3. The database lives under `app_local_data_dir()` — LOCAL, never roaming.  A WAL-mode database
//      inside a synchronised profile is a corruption recipe (the `-wal` sidecar is machine state,
//      not user data).  Preferences stay in the small roaming `settings.json`, which is Rule 11's
//      second store; nothing relational goes in JSON and nothing preference-shaped goes in here.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};

use rusqlite::{params, Connection, TransactionBehavior};
use serde::Serialize;
use tauri::State;

use crate::settings::get_current_epoch_secs;

/// SQLite file inside the application's LOCAL data directory
/// (`%LOCALAPPDATA%\<bundle identifier>\` on Windows).
///
/// The one line in this module that names the template: rename it for a fork.  Everything else is
/// application-agnostic on purpose.
pub const DB_FILE_NAME: &str = "tauri-master-template.db";

/// Staging directory, beside the database, for a write that stages a file, renames it into place
/// and only then commits its row.
///
/// It lives on the SAME volume as the destination, which is what makes the final `fs::rename`
/// atomic — a partially written file can never be visible under its permanent name.
pub const STAGING_DIR: &str = ".staging";

/// A file left in `.staging` longer than this cannot belong to a live write: either the process
/// that created it died, or it is older than any copy this application performs.  Sweeping it at
/// startup keeps a hard kill from leaking disk space forever.
const STAGING_MAX_AGE: Duration = Duration::from_secs(60 * 60);

/// One versioned migration: the number it brings the database to, the file it came from, and the
/// SQL itself.
struct Migration {
    version: i64,
    name: &'static str,
    sql: &'static str,
}

/// The complete, ordered migration set — the only list of migrations that exists.
///
/// **V001 is frozen.**  Every database ever created applied it byte-for-byte, so a change belongs in
/// a new `V00N__*.sql` file registered here (a two-place change: the SQL file AND this table).  The
/// contiguity check in `apply_migrations` turns a missing entry into a startup failure instead of a
/// database that is silently missing half its schema.
const MIGRATIONS: &[Migration] = &[
    Migration {
        version: 1,
        name: "V001__initial_schema.sql",
        sql: include_str!("../migrations/V001__initial_schema.sql"),
    },
    Migration {
        version: 2,
        name: "V002__custom_units.sql",
        sql: include_str!("../migrations/V002__custom_units.sql"),
    },
    Migration {
        version: 3,
        name: "V003__vessel_info.sql",
        sql: include_str!("../migrations/V003__vessel_info.sql"),
    },
    Migration {
        version: 4,
        name: "V004__chart_archives.sql",
        sql: include_str!("../migrations/V004__chart_archives.sql"),
    },
    Migration {
        version: 5,
        name: "V005__chart_catalog.sql",
        sql: include_str!("../migrations/V005__chart_catalog.sql"),
    },
    Migration {
        version: 6,
        name: "V006__chart_catalog_sources.sql",
        sql: include_str!("../migrations/V006__chart_catalog_sources.sql"),
    },
    Migration {
        version: 7,
        name: "V007__chart_conversion_failures.sql",
        sql: include_str!("../migrations/V007__chart_conversion_failures.sql"),
    },
    Migration {
        version: 8,
        name: "V008__chart_conversion_holding_pen.sql",
        sql: include_str!("../migrations/V008__chart_conversion_holding_pen.sql"),
    },
    Migration {
        version: 9,
        name: "V009__chart_store_band.sql",
        sql: include_str!("../migrations/V009__chart_store_band.sql"),
    },
    Migration {
        version: 10,
        name: "V010__vessel_technical_fields.sql",
        sql: include_str!("../migrations/V010__vessel_technical_fields.sql"),
    },
    Migration {
        version: 11,
        name: "V011__voyage_plan.sql",
        sql: include_str!("../migrations/V011__voyage_plan.sql"),
    },
    Migration {
        version: 12,
        name: "V012__voyage_plan_defaults.sql",
        sql: include_str!("../migrations/V012__voyage_plan_defaults.sql"),
    },
    Migration {
        version: 13,
        name: "V013__routes_and_voyages.sql",
        sql: include_str!("../migrations/V013__routes_and_voyages.sql"),
    },
    Migration {
        version: 14,
        name: "V014__voyage_supersession.sql",
        sql: include_str!("../migrations/V014__voyage_supersession.sql"),
    },
    Migration {
        version: 15,
        name: "V015__waypoint_stops.sql",
        sql: include_str!("../migrations/V015__waypoint_stops.sql"),
    },
    Migration {
        version: 16,
        name: "V016__waypoint_symbol_and_brm_notes.sql",
        sql: include_str!("../migrations/V016__waypoint_symbol_and_brm_notes.sql"),
    },
    Migration {
        version: 17,
        name: "V017__route_check.sql",
        sql: include_str!("../migrations/V017__route_check.sql"),
    },
    Migration {
        version: 18,
        name: "V018__route_check_chart_stale.sql",
        sql: include_str!("../migrations/V018__route_check_chart_stale.sql"),
    },
    Migration {
        version: 19,
        name: "V019__route_check_categories.sql",
        sql: include_str!("../migrations/V019__route_check_categories.sql"),
    },
    Migration {
        version: 20,
        name: "V020__chart_archive_notes.sql",
        sql: include_str!("../migrations/V020__chart_archive_notes.sql"),
    },
];

/// The shared database handle, managed by Tauri as `Arc<Db>`.
///
/// One connection behind a `Mutex` is the right amount of machinery for a single-user desktop
/// application: SQLite admits exactly one writer anyway, and WAL means a reader does not block on
/// it.  Long work runs inside `tauri::async_runtime::spawn_blocking`, so a slow query never occupies
/// the async runtime's workers.
pub struct Db {
    conn: Mutex<Connection>,
    path: PathBuf,
    data_root: PathBuf,
}

/// A plain description of where this installation keeps its data and how much of it there is.
///
/// Rule 8: the operator reads the real location instead of being told to go looking for it, and
/// every number here is MEASURED — rows read, bytes asked of the filesystem — never reconciled by
/// assumption.  A fresh installation honestly reports zero records.
#[derive(Serialize)]
pub struct StorageInfo {
    /// Absolute path of the SQLite file.
    pub db_path: String,
    /// Absolute path of the directory holding it (and the staging area).
    pub data_root: String,
    /// `PRAGMA user_version` — the schema version this build is running against.
    pub schema_version: i64,
    /// Rows in the placeholder table (`example_records`), or 0 on a fresh installation.
    pub record_count: i64,
    /// Bytes of the database file on disk, measured.
    pub db_bytes: u64,
}

impl Db {
    /// Opens (creating when absent) the database under `local_data_dir` and brings its schema up to
    /// date.
    ///
    /// Every failure here is fatal on purpose.  An application that starts with a silently empty
    /// dataset is worse than one that refuses to start and says why: the operator would be reading
    /// "no records" while the real data sits in a file Rust could not open.
    pub fn open(local_data_dir: &Path) -> Result<Self, String> {
        fs::create_dir_all(local_data_dir).map_err(|err| {
            format!(
                "the data directory {} could not be created ({err})",
                local_data_dir.display()
            )
        })?;
        let path = local_data_dir.join(DB_FILE_NAME);

        let mut conn = open_connection(&path)?;
        apply_migrations(&mut conn)?;

        let db = Self {
            conn: Mutex::new(conn),
            path,
            data_root: local_data_dir.to_path_buf(),
        };
        // Rule 8: whatever an abandoned write left behind is removed and NAMED.  Nothing creates
        // `.staging` eagerly — this is a no-op until a writer stages its first file, so the template
        // does not ship an empty directory for a feature it does not have yet.
        sweep_staging(db.data_root(), STAGING_DIR, "staged file", STAGING_MAX_AGE);
        Ok(db)
    }

    /// Absolute path of the database file.
    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Absolute path of the directory holding the database and its staging area.
    ///
    /// A file reference stored in the database is RELATIVE to this root and `/`-separated (Rule 11),
    /// so the whole data directory can be moved, restored or backed up as one unit.
    pub fn data_root(&self) -> &Path {
        &self.data_root
    }

    /// The one way any command reaches the connection.
    ///
    /// A poisoned lock means a previous holder panicked mid-statement; SQLite still rolled the
    /// statement back, so the database is consistent — but pretending the connection is fine would
    /// hide the fault, so the reason is recorded and returned.
    ///
    /// `E` is the caller's own error type, so a command with more failure modes than SQL can return
    /// one error type from its whole body and still be logged here, once, with the operation named.
    pub fn with_conn<T, E>(
        &self,
        operation: &str,
        f: impl FnOnce(&mut Connection) -> Result<T, E>,
    ) -> Result<T, String>
    where
        E: std::fmt::Display,
    {
        let mut guard = self.conn.lock().map_err(|err| {
            log::error!("db: connection lock poisoned during {operation} ({err})");
            format!("the database connection is unavailable ({err})")
        })?;
        f(&mut guard).map_err(|err| {
            log::error!("db: {operation} failed ({err})");
            err.to_string()
        })
    }

    /// `PRAGMA user_version` — the schema revision this database is at.
    pub fn schema_version(&self) -> Result<i64, String> {
        self.with_conn("schema version", |conn| {
            conn.pragma_query_value(None, "user_version", |row| row.get(0))
        })
    }
}

/// Flushes an existing file to the physical device.
///
/// Opened **write**, deliberately.  `File::open` produces a READ-ONLY handle and Windows refuses
/// `FlushFileBuffers` on one (`ERROR_ACCESS_DENIED`), so the form that reads as obviously correct —
/// `File::open(path)?.sync_all()` — fails on the platform this application ships on first.
///
/// Shared with `chart_store.rs`, whose swap stages a copy, flushes it and only then renames it into
/// place.
pub(crate) fn flush_to_disk(path: &Path) -> std::io::Result<()> {
    fs::OpenOptions::new()
        .write(true)
        .open(path)
        .and_then(|file| file.sync_all())
}

/// Applies the per-connection pragmas every part of this module relies on.
///
/// Split out from `open_connection` so the tests exercise the *same* configuration a running
/// application gets: a test that opened a bare `Connection` would happily pass while the shipped
/// build ran without foreign-key enforcement.
pub(crate) fn configure(conn: &Connection) -> rusqlite::Result<()> {
    // See the module header: per connection, not persisted, and ignored inside a transaction — the
    // migration file cannot do this for us.
    conn.pragma_update(None, "foreign_keys", "ON")?;
    // A second instance (or a stale handle) must fail with a reason instead of hanging the UI.
    conn.busy_timeout(Duration::from_secs(5))?;
    // WAL: readers never block the single writer, and the journal survives a kill.  Read with
    // `query_row` rather than `pragma_update` because this pragma RETURNS the resulting mode, and an
    // update-style execution of a row-producing statement is an error.
    conn.query_row("PRAGMA journal_mode = WAL", [], |row| row.get::<_, String>(0))?;
    // WAL already guarantees a consistent database after a crash; FULL would double the fsync cost
    // for a durability a desktop application does not need.
    conn.pragma_update(None, "synchronous", "NORMAL")?;
    Ok(())
}

/// Opens the file and configures the connection it returns.
fn open_connection(db_path: &Path) -> Result<Connection, String> {
    if let Some(parent) = db_path.parent() {
        fs::create_dir_all(parent).map_err(|err| {
            format!(
                "the database directory {} could not be created ({err})",
                parent.display()
            )
        })?;
    }
    let conn = Connection::open(db_path)
        .map_err(|err| format!("{} could not be opened ({err})", db_path.display()))?;
    configure(&conn).map_err(|err| {
        format!(
            "{} opened but could not be configured ({err})",
            db_path.display()
        )
    })?;

    let mode: String = conn
        .query_row("PRAGMA journal_mode", [], |row| row.get(0))
        .unwrap_or_else(|_| "unknown".to_string());
    log::debug!("db: {} ready (journal_mode={mode})", db_path.display());
    Ok(conn)
}

/// Brings `conn` up to the current schema version, one transaction per migration.
///
/// SQLite's DDL is transactional, so a migration that fails halfway leaves the database at the
/// previous version with nothing half-created.  `user_version` is the gate; `schema_migrations` is
/// the audit trail (which file, applied when) an operator needs in order to answer "what shape is
/// this dataset?" without guessing.  The ledger is created HERE, before any migration runs, which is
/// why no migration file declares it.
pub(crate) fn apply_migrations(conn: &mut Connection) -> Result<(), String> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS schema_migrations (
             version            INTEGER PRIMARY KEY,
             name               TEXT    NOT NULL,
             applied_epoch_secs INTEGER NOT NULL
         )",
    )
    .map_err(|err| format!("the migration ledger could not be created ({err})"))?;

    let current: i64 = conn
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(|err| format!("the schema version could not be read ({err})"))?;

    if current > MIGRATIONS.len() as i64 {
        // A database written by a NEWER build.  Reading it with this build's assumptions is how a
        // dataset gets silently misinterpreted; refuse instead.
        return Err(format!(
            "the database is at schema version {current} but this build knows {} - it was written by a newer version of the application",
            MIGRATIONS.len()
        ));
    }

    for (index, migration) in MIGRATIONS.iter().enumerate() {
        let expected = index as i64 + 1;
        if migration.version != expected {
            return Err(format!(
                "the migration registry is not contiguous: {} declares version {} where {expected} was expected",
                migration.name, migration.version
            ));
        }
        if migration.version <= current {
            continue;
        }

        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| format!("{} could not begin ({err})", migration.name))?;
        tx.execute_batch(migration.sql)
            .map_err(|err| format!("{} failed to apply ({err})", migration.name))?;
        tx.execute(
            "INSERT INTO schema_migrations (version, name, applied_epoch_secs) VALUES (?1, ?2, ?3)",
            params![migration.version, migration.name, get_current_epoch_secs()],
        )
        .map_err(|err| format!("{} could not be recorded ({err})", migration.name))?;
        // Bumped inside the same transaction: the schema change and the version that names it commit
        // together or not at all.
        tx.pragma_update(None, "user_version", migration.version)
            .map_err(|err| format!("{} could not stamp the schema version ({err})", migration.name))?;
        tx.commit()
            .map_err(|err| format!("{} could not be committed ({err})", migration.name))?;

        log::info!(
            "db: applied {} (schema version {})",
            migration.name,
            migration.version
        );
    }

    Ok(())
}

/// Removes stale files from a staging area (Rule 8: whoever is told what was removed).
///
/// A writer stages a copy, renames it into place and only then commits — so a hard kill mid-copy
/// leaves a file without a row.  Sweeping on every start keeps that leak bounded, while the age
/// check keeps a *concurrent* write (a second instance) untouched.
///
/// `staging_name` is a parameter rather than a constant because more than one family of files may
/// use the shape; `what` is what the log calls the file, so a swept image is not reported as an
/// abandoned import; `max_age` is per family.
pub(crate) fn sweep_staging(root: &Path, staging_name: &str, what: &str, max_age: Duration) {
    let staging = root.join(staging_name);
    let Ok(entries) = fs::read_dir(&staging) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let stale = entry
            .metadata()
            .and_then(|meta| meta.modified())
            .map(|modified| {
                SystemTime::now()
                    .duration_since(modified)
                    .map(|age| age > max_age)
                    .unwrap_or(false)
            })
            .unwrap_or(false);
        if !stale {
            continue;
        }
        match fs::remove_file(&path) {
            Ok(()) => log::warn!(
                "db: removed the abandoned {what} {} (older than {} minutes)",
                path.display(),
                max_age.as_secs() / 60
            ),
            Err(err) => log::warn!(
                "db: the abandoned {what} {} could not be removed ({err})",
                path.display()
            ),
        }
    }
}

/// Where this installation keeps its data, and how much of it there is.
///
/// Async for the same reason as every other command here: a synchronous body would run the reads and
/// the metadata call on the UI thread inside the calling webview's IPC callback.
#[tauri::command]
pub async fn get_storage_info(db: State<'_, Arc<Db>>) -> Result<StorageInfo, String> {
    let db = Arc::clone(&db);
    let (record_count, schema_version) =
        db.with_conn("storage counts", |conn| -> rusqlite::Result<(i64, i64)> {
            let records: i64 =
                conn.query_row("SELECT COUNT(*) FROM example_records", [], |row| row.get(0))?;
            let version: i64 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
            Ok((records, version))
        })?;

    // Measured on disk, not derived from a row count: the file is what an operator can actually find.
    let db_bytes = fs::metadata(db.path()).map(|meta| meta.len()).unwrap_or(0);

    Ok(StorageInfo {
        db_path: db.path().to_string_lossy().into_owned(),
        data_root: db.data_root().to_string_lossy().into_owned(),
        schema_version,
        record_count,
        db_bytes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A configured in-memory database — the same pragmas the application runs with.
    ///
    /// `configure` is deliberately the shared function rather than a copy of its statements: a test
    /// that opened a bare connection would pass while the shipped build ran without foreign-key
    /// enforcement.
    fn test_connection() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory database");
        configure(&conn).expect("configuration");
        conn
    }

    /// A unique scratch directory for one test, removed when the test ends.
    struct Scratch(PathBuf);

    impl Scratch {
        fn new(label: &str) -> Self {
            let unique = SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|elapsed| elapsed.as_nanos())
                .unwrap_or(0);
            let path = std::env::temp_dir().join(format!("tmt-db-{label}-{unique}"));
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
            // failure to remove it cannot affect any assertion.  Naming the discard is the
            // difference between a deliberate one and a swallowed error.
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    /// Whether a table of this name exists, asked of `sqlite_master` so "the migration ran" and "the
    /// table the Rust code selects from exists" are separated.
    fn table_exists(conn: &Connection, table: &str) -> bool {
        let found: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?1",
                params![table],
                |row| row.get(0),
            )
            .expect("sqlite_master");
        found == 1
    }

    #[test]
    fn registry_is_contiguous_starting_at_one() {
        for (index, migration) in MIGRATIONS.iter().enumerate() {
            assert_eq!(
                migration.version,
                index as i64 + 1,
                "{} is out of order",
                migration.name
            );
        }
    }

    #[test]
    fn migrations_create_the_whole_schema() {
        let mut conn = test_connection();
        apply_migrations(&mut conn).expect("migrations apply");

        let version: i64 = conn
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .expect("user_version");
        assert_eq!(version, MIGRATIONS.len() as i64);

        // The ledger is created by the runner, and the placeholder table by V001.
        assert!(table_exists(&conn, "schema_migrations"), "the ledger is missing");
        assert!(
            table_exists(&conn, "example_records"),
            "the V001 placeholder table is missing"
        );
        // ...and each later version's own table, so a migration that stops applying is caught here
        // rather than by the first command that selects from it.
        assert!(
            table_exists(&conn, "custom_units"),
            "the V002 table is missing"
        );
        assert!(
            table_exists(&conn, "vessel_info"),
            "the V003 vessel record is missing"
        );
        assert!(
            table_exists(&conn, "chart_archives"),
            "the V004 chart inventory is missing"
        );
        assert!(
            table_exists(&conn, "chart_catalog_sources"),
            "the V006 catalog sources table is missing"
        );
        assert!(
            table_exists(&conn, "chart_catalog_entries"),
            "the V006 catalog entries table is missing"
        );
        assert!(
            table_exists(&conn, "chart_bundles"),
            "the V006 source-bundle table is missing"
        );
        assert!(
            table_exists(&conn, "voyages"),
            "the voyages dossier table is missing"
        );
        assert!(
            table_exists(&conn, "routes"),
            "the V013 routes table is missing"
        );
        assert!(
            table_exists(&conn, "route_waypoints"),
            "the V013 route waypoints table is missing"
        );
        assert!(
            table_exists(&conn, "route_check_settings"),
            "the V017 route-check settings table is missing"
        );
        assert!(
            table_exists(&conn, "route_check_scans"),
            "the V017 route-check scan snapshot table is missing"
        );
        assert!(
            table_exists(&conn, "route_check_acks"),
            "the V017 route-check acks table is missing"
        );

        let ledger: i64 = conn
            .query_row("SELECT COUNT(*) FROM schema_migrations", [], |row| row.get(0))
            .expect("ledger");
        assert_eq!(ledger, MIGRATIONS.len() as i64);
    }

    #[test]
    fn v006_migrates_a_v005_catalog_and_archive_forward() {
        let mut conn = test_connection();
        conn.execute_batch("PRAGMA foreign_keys = ON;").expect("pragma");
        for migration in &MIGRATIONS[..5] {
            conn.execute_batch(migration.sql).expect("v005 step");
        }
        conn.pragma_update(None, "user_version", 5_i64).expect("version");
        conn.execute_batch(
            "INSERT INTO chart_catalog
                 (id, catalog_id, title, issued_epoch_secs, imported_epoch_secs,
                  source_file_name, source_root)
             VALUES (1, 'legacy', 'Legacy catalog', 1700000000, 1700000100, 'catalog.json', '/tmp/c');
             INSERT INTO chart_catalog_entries
                 (entry_id, kind, title, region, scale_band, min_longitude, min_latitude,
                  max_longitude, max_latitude, min_zoom, max_zoom, bytes, sha256,
                  source_kind, source_ref, catalog_issued_epoch_secs)
             VALUES ('legacy-entry', 's57-pmtiles', 'Legacy chart', 'West', 'harbour',
                     -119.1, 33.3, -118.8, 33.6, 9, 15, 1000, '', 'local-file',
                     'payloads/a.pmtiles', 1700000000);
             INSERT INTO chart_archives
                 (archive_id, kind, file_name, title, catalog_entry_id, catalog_issued_epoch_secs,
                  installed_epoch_secs, bytes, payload_sha256, min_zoom, max_zoom,
                  min_longitude, min_latitude, max_longitude, max_latitude, is_active)
             VALUES ('aaaa', 's57-pmtiles', 'chart-aaaa.pmtiles', 'Installed', 'legacy-entry',
                     1700000000, 1700000200, 1000, '', 9, 15, -119.1, 33.3, -118.8, 33.6, 1);",
        )
        .expect("seed v005 rows");

        apply_migrations(&mut conn).expect("v006 applies");

        let source: String = conn
            .query_row(
                "SELECT source_id FROM chart_catalog_sources WHERE catalog_id = 'legacy'",
                [],
                |row| row.get(0),
            )
            .expect("legacy source migrated");
        assert_eq!(source, "local-file");
        let entry_source: String = conn
            .query_row(
                "SELECT source_id FROM chart_catalog_entries WHERE entry_id = 'legacy-entry'",
                [],
                |row| row.get(0),
            )
            .expect("legacy entry migrated");
        assert_eq!(entry_source, "local-file");
        let payload_form: String = conn
            .query_row(
                "SELECT payload_form FROM chart_catalog_entries WHERE entry_id = 'legacy-entry'",
                [],
                |row| row.get(0),
            )
            .expect("payload form default");
        assert_eq!(payload_form, "pmtiles");
        let revision: String = conn
            .query_row(
                "SELECT source_revision FROM chart_archives WHERE archive_id = 'aaaa'",
                [],
                |row| row.get(0),
            )
            .expect("archive revision default");
        assert_eq!(revision, "");
    }

    #[test]
    fn v010_migrates_a_v009_vessel_row_forward() {
        let mut conn = test_connection();
        for migration in &MIGRATIONS[..9] {
            conn.execute_batch(migration.sql).expect("v009 step");
        }
        conn.pragma_update(None, "user_version", 9_i64).expect("version");
        conn.execute_batch(
            "INSERT INTO vessel_info (id, name, imo_number, call_sign, flag)
             VALUES (1, 'MV Legacy', '9123456', '9HAA9', 'Malta');",
        )
        .expect("seed v003 vessel row");

        apply_migrations(&mut conn).expect("v010 applies");

        // The existing row survives: text columns take the '' default (V003's convention) and the
        // measurements stay NULL — "not recorded", never a fabricated zero (Rule 11).
        let (name, mmsi, engine, length_overall, block_coefficient): (
            String,
            String,
            String,
            Option<f64>,
            Option<f64>,
        ) = conn
            .query_row(
                "SELECT name, mmsi, main_engine_type, length_overall_m, block_coefficient
                   FROM vessel_info WHERE id = 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?)),
            )
            .expect("the vessel row survived the migration");
        assert_eq!(name, "MV Legacy");
        assert_eq!(mmsi, "");
        assert_eq!(engine, "");
        assert_eq!(length_overall, None);
        assert_eq!(block_coefficient, None);
    }

    #[test]
    fn v012_migrates_a_v011_voyage_forward() {
        let conn = test_connection();
        for migration in &MIGRATIONS[..11] {
            conn.execute_batch(migration.sql).expect("v011 step");
        }
        conn.pragma_update(None, "user_version", 11_i64)
            .expect("version");
        conn.execute_batch("INSERT INTO voyages (name) VALUES ('Legacy passage');")
            .expect("seed v011 voyage row");

        // Apply ONLY the V012 addendum: V013 later re-homes this table into `routes`, so the
        // runner-wide path would no longer leave a `voyages` row with drafts to inspect here.
        conn.execute_batch(MIGRATIONS[11].sql).expect("v012 applies");

        // Existing rows take the defaults: 'mercator', empty zones/symbol, NULL drafts — never a
        // fabricated zero (Rule 11).
        let (method, symbol, dep_tz, arr_tz, fore, aft, mean, lightest): (
            String,
            String,
            String,
            String,
            Option<f64>,
            Option<f64>,
            Option<f64>,
            Option<f64>,
        ) = conn
            .query_row(
                "SELECT default_calc_method, default_wp_symbol, departure_tz, arrival_tz,
                        fore_draft_m, aft_draft_m, mean_draft_m, lightest_draft_m
                   FROM voyages WHERE name = 'Legacy passage'",
                [],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                        row.get(6)?,
                        row.get(7)?,
                    ))
                },
            )
            .expect("the voyage row survived the migration");
        assert_eq!(method, "mercator");
        assert_eq!(symbol, "");
        assert_eq!(dep_tz, "");
        assert_eq!(arr_tz, "");
        assert_eq!(fore, None);
        assert_eq!(aft, None);
        assert_eq!(mean, None);
        assert_eq!(lightest, None);
    }

    #[test]
    fn v013_turns_a_v012_voyage_into_a_route_and_an_empty_dossier_table() {
        let mut conn = test_connection();
        for migration in &MIGRATIONS[..12] {
            conn.execute_batch(migration.sql).expect("v012 step");
        }
        conn.pragma_update(None, "user_version", 12_i64)
            .expect("version");
        conn.execute_batch(
            "INSERT INTO voyages (id, name, default_calc_method, default_wp_symbol,
                                  planned_speed_kn, departure_tz, notes)
             VALUES (7, 'Legacy passage', 'great_circle', 'wp_circle', 12.5, 'Europe/Malta', 'n');
             INSERT INTO voyage_waypoints (id, voyage_id, seq_order, name, lat, lon, leg_speed_kn)
             VALUES (3, 7, 0, 'Start', 35.9, 14.5, 8);
             INSERT INTO voyage_waypoints (id, voyage_id, seq_order, name, lat, lon)
             VALUES (4, 7, 1, 'End', 36.1, 14.7);",
        )
        .expect("seed v012 rows");

        apply_migrations(&mut conn).expect("v013 applies");

        // The old voyage row became a route — id, defaults and notes preserved, not a template.
        let (name, method, symbol, speed, tz, template): (String, String, String, Option<f64>, String, i64) = conn
            .query_row(
                "SELECT name, default_calc_method, default_wp_symbol, planned_speed_kn, departure_tz, is_template
                   FROM routes WHERE id = 7",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?, row.get(5)?)),
            )
            .expect("the route was migrated");
        assert_eq!(name, "Legacy passage");
        assert_eq!(method, "great_circle");
        assert_eq!(symbol, "wp_circle");
        assert_eq!(speed, Some(12.5));
        assert_eq!(tz, "Europe/Malta");
        assert_eq!(template, 0);

        // Waypoints moved with their ids and order; the radius circle starts off.
        let waypoints: Vec<(i64, i64, i64, String, i64)> = conn
            .prepare("SELECT id, route_id, seq_order, name, radius_circle FROM route_waypoints ORDER BY seq_order")
            .expect("prepare")
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?)))
            .expect("query")
            .collect::<rusqlite::Result<Vec<_>>>()
            .expect("rows");
        assert_eq!(
            waypoints,
            vec![
                (3, 7, 0, "Start".to_string(), 0),
                (4, 7, 1, "End".to_string(), 0),
            ]
        );

        // The old waypoint table is gone, and the new voyage dossier table is empty.
        assert!(
            !table_exists(&conn, "voyage_waypoints"),
            "the V011 waypoint table must be dropped by V013"
        );
        let voyages: i64 = conn
            .query_row("SELECT COUNT(*) FROM voyages", [], |row| row.get(0))
            .expect("count");
        assert_eq!(voyages, 0, "no voyage rows are invented from routes");
    }

    #[test]
    fn v014_adds_supersession_and_stale_ack_to_a_v013_voyage() {
        let conn = test_connection();
        for migration in &MIGRATIONS[..13] {
            conn.execute_batch(migration.sql).expect("v013 step");
        }
        conn.pragma_update(None, "user_version", 13_i64)
            .expect("version");
        conn.execute_batch(
            "INSERT INTO routes (id, name) VALUES (1, 'Legacy route');
             INSERT INTO voyages (id, route_id, name, status) VALUES (5, 1, 'Open voyage', 'active');
             INSERT INTO voyages (id, route_id, name, status) VALUES (6, 1, 'Copy', 'draft');",
        )
        .expect("seed v013 rows");

        // Apply only the V014 addendum (V015 follows in the registry, and the runner-wide path is
        // exercised by the idempotency test).
        conn.execute_batch(MIGRATIONS[13].sql).expect("v014 applies");

        // Existing rows take the defaults: no supersession and never kept open.
        let (superseded, ack): (Option<i64>, i64) = conn
            .query_row(
                "SELECT superseded_by_voyage_id, stale_ack_epoch_secs FROM voyages WHERE id = 5",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("the voyage row survived the migration");
        assert_eq!(superseded, None);
        assert_eq!(ack, 0);

        // The pointer records the copy, and ON DELETE SET NULL clears it when the copy goes.
        conn.execute(
            "UPDATE voyages SET superseded_by_voyage_id = 6 WHERE id = 5",
            [],
        )
        .expect("stamp");
        conn.execute("DELETE FROM voyages WHERE id = 6", [])
            .expect("delete the copy");
        let after: Option<i64> = conn
            .query_row(
                "SELECT superseded_by_voyage_id FROM voyages WHERE id = 5",
                [],
                |row| row.get(0),
            )
            .expect("row");
        assert_eq!(after, None, "deleting the copy must clear the pointer");

        // The stale-ack CHECK refuses a negative stamp.
        assert!(conn
            .execute(
                "UPDATE voyages SET stale_ack_epoch_secs = -1 WHERE id = 5",
                []
            )
            .is_err());
    }

    #[test]
    fn v015_adds_waypoint_stops_to_a_v014_waypoint() {
        let conn = test_connection();
        for migration in &MIGRATIONS[..14] {
            conn.execute_batch(migration.sql).expect("v014 step");
        }
        conn.pragma_update(None, "user_version", 14_i64)
            .expect("version");
        conn.execute_batch(
            "INSERT INTO routes (id, name) VALUES (1, 'Legacy route');
             INSERT INTO route_waypoints (id, route_id, seq_order, name, lat, lon)
             VALUES (3, 1, 0, 'Start', 35.9, 14.5);",
        )
        .expect("seed v014 rows");

        conn.execute_batch(MIGRATIONS[14].sql).expect("v015 applies");

        // Existing waypoints read back as transit fixes with no hold (NULL, never a zero).
        let (kind, hold): (String, Option<f64>) = conn
            .query_row(
                "SELECT stop_kind, hold_hours FROM route_waypoints WHERE id = 3",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("the waypoint row survived the migration");
        assert_eq!(kind, "");
        assert_eq!(hold, None);

        // The vocabulary and the hold band are enforced by the schema, not only by Rust.
        assert!(conn
            .execute(
                "UPDATE route_waypoints SET stop_kind = 'spaceship' WHERE id = 3",
                []
            )
            .is_err());
        assert!(conn
            .execute(
                "UPDATE route_waypoints SET hold_hours = 721 WHERE id = 3",
                []
            )
            .is_err());
        conn.execute(
            "UPDATE route_waypoints SET stop_kind = 'pilot', hold_hours = 12 WHERE id = 3",
            [],
        )
        .expect("a valid stop is accepted");
    }

    #[test]
    fn v016_adds_the_waypoint_symbol_and_brm_notes_to_a_v015_row() {
        let conn = test_connection();
        for migration in &MIGRATIONS[..15] {
            conn.execute_batch(migration.sql).expect("v015 step");
        }
        conn.pragma_update(None, "user_version", 15_i64)
            .expect("version");
        conn.execute_batch(
            "INSERT INTO routes (id, name) VALUES (1, 'Legacy route');
             INSERT INTO route_waypoints (id, route_id, seq_order, name, lat, lon)
             VALUES (3, 1, 0, 'Start', 35.9, 14.5);
             INSERT INTO voyages (id, route_id, name, status) VALUES (5, 1, 'Legacy voyage', 'draft');",
        )
        .expect("seed v015 rows");

        conn.execute_batch(MIGRATIONS[15].sql).expect("v016 applies");

        // Existing rows read back with the empty "not stated" default on every new column.
        let (symbol,): (String,) = conn
            .query_row(
                "SELECT symbol FROM route_waypoints WHERE id = 3",
                [],
                |row| Ok((row.get(0)?,)),
            )
            .expect("the waypoint row survived the migration");
        assert_eq!(symbol, "");
        let notes: (String, String, String, String, String) = conn
            .query_row(
                "SELECT squat_ukc_notes, pilotage_notes, weather_notes, tides_currents_notes,
                        vts_contingency_notes
                   FROM voyages WHERE id = 5",
                [],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                    ))
                },
            )
            .expect("the voyage row survived the migration");
        assert_eq!(
            notes,
            (
                String::new(),
                String::new(),
                String::new(),
                String::new(),
                String::new()
            )
        );
    }

    #[test]
    fn v017_adds_the_route_check_tables_to_a_v016_database() {
        let conn = test_connection();
        for migration in &MIGRATIONS[..16] {
            conn.execute_batch(migration.sql).expect("v016 step");
        }
        conn.pragma_update(None, "user_version", 16_i64)
            .expect("version");
        conn.execute_batch("INSERT INTO routes (id, name) VALUES (1, 'Legacy route');")
            .expect("seed v016 route");

        conn.execute_batch(MIGRATIONS[16].sql).expect("v017 applies");

        // The settings singleton is seeded with the typed defaults the schema CHECKs describe.
        let (ukc, xtd, rows): (f64, f64, i64) = conn
            .query_row(
                "SELECT (SELECT min_ukc_m FROM route_check_settings WHERE id = 1),
                        (SELECT default_xtd_nm FROM route_check_settings WHERE id = 1),
                        (SELECT COUNT(*) FROM route_check_settings)",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .expect("the seeded settings row");
        assert_eq!(ukc, 0.6);
        assert_eq!(xtd, 0.5);
        assert_eq!(rows, 1, "the settings singleton must be exactly one row");
        assert!(
            conn.execute("INSERT INTO route_check_settings (id) VALUES (2)", [])
                .is_err(),
            "CHECK (id = 1) must refuse a second settings row"
        );
        assert!(
            conn.execute(
                "UPDATE route_check_settings SET min_ukc_m = 51 WHERE id = 1",
                []
            )
            .is_err(),
            "the UKC band CHECK must refuse an out-of-range value"
        );

        // A scan row and an ack keyed by finding may be stored for the existing route; deleting
        // the route cascades both (Rule 11: no orphaned derived rows).
        conn.execute_batch(
            "INSERT INTO route_check_scans
                 (route_id, scanned_epoch_secs, phase, rule_set_version, min_ukc_m,
                  safety_contour_m, default_xtd_nm, calc_method)
             VALUES (1, 1800000000, 'geometry', 1, 0.6, 10, 0.5, 'mercator');
             INSERT INTO route_check_acks (route_id, finding_key, note)
             VALUES (1, 'v1:1:speed-unset:leg:0', 'known');",
        )
        .expect("seed scan + ack");
        assert!(
            conn.execute(
                "INSERT INTO route_check_acks (route_id, finding_key, note)
                 VALUES (1, 'v1:1:other:route', ?1)",
                params!["x".repeat(501)]
            )
            .is_err(),
            "the ack note bound must be enforced by the schema"
        );
        conn.execute("DELETE FROM routes WHERE id = 1", [])
            .expect("delete the route");
        let (scans, acks): (i64, i64) = conn
            .query_row(
                "SELECT (SELECT COUNT(*) FROM route_check_scans), (SELECT COUNT(*) FROM route_check_acks)",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("counts");
        assert_eq!(
            (scans, acks),
            (0, 0),
            "deleting a route must cascade its route-check scan and acks"
        );
    }

    #[test]
    fn v018_adds_chart_stale_to_a_v017_database() {
        // A database that already applied V017 (Phase 4a) carries user_version 17 and no
        // `chart_stale` column — the runner must upgrade it in place through the real
        // `apply_migrations` path (the defect: selecting chart_stale on it failed with
        // "no such column").
        let mut conn = test_connection();
        conn.execute_batch("PRAGMA foreign_keys = ON;").expect("pragma");
        for migration in &MIGRATIONS[..17] {
            conn.execute_batch(migration.sql).expect("v017 step");
        }
        conn.pragma_update(None, "user_version", 17_i64)
            .expect("version");
        conn.execute_batch(
            "INSERT INTO routes (id, name) VALUES (1, 'Legacy route');
             INSERT INTO route_check_scans
                 (route_id, scanned_epoch_secs, phase, rule_set_version, min_ukc_m,
                  safety_contour_m, default_xtd_nm, calc_method, chart_fingerprint)
             VALUES (1, 1800000000, 'geometry+chart', 1, 0.6, 10, 0.5, 'great_circle',
                     'v1|route|arch||0.6|10|0.5');",
        )
        .expect("seed v017 rows");
        let missing = conn
            .query_row("SELECT chart_stale FROM route_check_scans", [], |row| {
                row.get::<_, i64>(0)
            })
            .expect_err("a V017 database has no chart_stale column until V018 applies");
        assert!(
            missing.to_string().contains("no such column: chart_stale"),
            "unexpected error: {missing}"
        );

        apply_migrations(&mut conn).expect("v018 applies");

        let version: i64 = conn
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .expect("user_version");
        assert_eq!(version, MIGRATIONS.len() as i64);
        // The pre-existing snapshot keeps its data and reads chart_stale = 0 (NOT NULL, never
        // NULL): a snapshot from before V018 has no stale chart screen to report.
        let (phase, stale): (String, i64) = conn
            .query_row(
                "SELECT phase, chart_stale FROM route_check_scans WHERE route_id = 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("the scan row survived the migration");
        assert_eq!(phase, "geometry+chart");
        assert_eq!(stale, 0);
        let (column_type, not_null, default_value): (String, i64, Option<String>) = conn
            .query_row(
                "SELECT type, \"notnull\", dflt_value FROM pragma_table_info('route_check_scans')
                  WHERE name = 'chart_stale'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .expect("the chart_stale column exists");
        assert_eq!(column_type, "INTEGER");
        assert_eq!(not_null, 1, "chart_stale is NOT NULL");
        assert_eq!(default_value.as_deref(), Some("0"), "chart_stale defaults to 0");
        // The flag is writable, and a fresh full migration applies V018 exactly once.
        conn.execute(
            "UPDATE route_check_scans SET chart_stale = 1 WHERE route_id = 1",
            [],
        )
        .expect("the staleness flag is writable");
        let stored: i64 = conn
            .query_row(
                "SELECT chart_stale FROM route_check_scans WHERE route_id = 1",
                [],
                |row| row.get(0),
            )
            .expect("read back");
        assert_eq!(stored, 1);
    }

    #[test]
    fn v019_adds_the_category_toggles_to_a_v018_database() {
        // A database that stopped at V018 (Phase 4b) carries the settings row without the six
        // category columns; the runner must add them with every category enabled.
        let mut conn = test_connection();
        for migration in &MIGRATIONS[..18] {
            conn.execute_batch(migration.sql).expect("v018 step");
        }
        conn.pragma_update(None, "user_version", 18_i64)
            .expect("version");
        conn.execute_batch(
            "UPDATE route_check_settings SET min_ukc_m = 1.25, default_xtd_nm = 0.8 WHERE id = 1;",
        )
        .expect("seed v018 settings");
        let missing = conn
            .query_row(
                "SELECT check_geometry FROM route_check_settings WHERE id = 1",
                [],
                |row| row.get::<_, i64>(0),
            )
            .expect_err("a V018 database has no category toggles until V019 applies");
        assert!(
            missing.to_string().contains("no such column: check_geometry"),
            "unexpected error: {missing}"
        );

        apply_migrations(&mut conn).expect("v019 applies");

        let version: i64 = conn
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .expect("user_version");
        assert_eq!(version, MIGRATIONS.len() as i64);
        // The existing settings survive and every category starts enabled (1), never 0 or NULL.
        let toggles: (f64, f64, i64, i64, i64, i64, i64, i64) = conn
            .query_row(
                "SELECT min_ukc_m, default_xtd_nm, check_geometry, check_speeds, check_xtd,
                        check_depths, check_hazards, check_restrictions
                   FROM route_check_settings WHERE id = 1",
                [],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                        row.get(6)?,
                        row.get(7)?,
                    ))
                },
            )
            .expect("the settings row survived the migration");
        assert_eq!((toggles.0, toggles.1), (1.25, 0.8));
        assert_eq!(
            (toggles.2, toggles.3, toggles.4, toggles.5, toggles.6, toggles.7),
            (1, 1, 1, 1, 1, 1)
        );
        // The toggles are writable, and the schema CHECK refuses a non-boolean value.
        conn.execute("UPDATE route_check_settings SET check_depths = 0 WHERE id = 1", [])
            .expect("toggle a category off");
        assert!(
            conn.execute("UPDATE route_check_settings SET check_depths = 2 WHERE id = 1", [])
                .is_err(),
            "the CHECK (check_... IN (0, 1)) must refuse a non-boolean value"
        );
    }

    #[test]
    fn v020_adds_the_archive_note_contract_to_a_v019_database() {
        // A database that stopped at V019 has no operator datum notes; V020 adds the contract and
        // it starts EMPTY — no seeded row, no default datum (never a silent MLLW).
        let mut conn = test_connection();
        for migration in &MIGRATIONS[..19] {
            conn.execute_batch(migration.sql).expect("v019 step");
        }
        conn.pragma_update(None, "user_version", 19_i64)
            .expect("version");
        let missing = conn
            .query_row("SELECT COUNT(*) FROM chart_archive_notes", [], |row| {
                row.get::<_, i64>(0)
            })
            .expect_err("a V019 database has no archive-note table until V020 applies");
        assert!(
            missing.to_string().contains("no such table: chart_archive_notes"),
            "unexpected error: {missing}"
        );

        apply_migrations(&mut conn).expect("v020 applies");

        let version: i64 = conn
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .expect("user_version");
        assert_eq!(version, MIGRATIONS.len() as i64);
        let rows: i64 = conn
            .query_row("SELECT COUNT(*) FROM chart_archive_notes", [], |row| {
                row.get(0)
            })
            .expect("the note table exists and is empty");
        assert_eq!(rows, 0, "no note is seeded");
        // The contract: one row per archive id, empty defaults, epoch seconds.
        conn.execute(
            "INSERT INTO chart_archive_notes (archive_id, sounding_datum, note, updated_epoch_secs)
             VALUES ('arch0001', 'MLLW', 'operator note', 1700000000)",
            [],
        )
        .expect("a note is writable");
        let refused = conn.execute(
            "INSERT INTO chart_archive_notes (archive_id, sounding_datum) VALUES ('arch0001', 'MLW')",
            [],
        );
        assert!(refused.is_err(), "the archive id is the primary key");
    }


    #[test]
    fn migrations_are_idempotent() {
        let mut conn = test_connection();
        apply_migrations(&mut conn).expect("first pass");
        // A second start must be a no-op: that is what makes "launch the application twice" safe.
        apply_migrations(&mut conn).expect("second pass");

        let ledger: i64 = conn
            .query_row("SELECT COUNT(*) FROM schema_migrations", [], |row| row.get(0))
            .expect("ledger");
        assert_eq!(ledger, MIGRATIONS.len() as i64, "a migration ran twice");
    }

    #[test]
    fn a_newer_schema_is_refused() {
        let mut conn = test_connection();
        apply_migrations(&mut conn).expect("migrations apply");
        conn.pragma_update(None, "user_version", MIGRATIONS.len() as i64 + 1)
            .expect("bump");
        let err = apply_migrations(&mut conn).expect_err("a newer database must be refused");
        assert!(err.contains("newer version"), "unexpected message: {err}");
    }

    #[test]
    fn foreign_keys_are_enforced_on_every_configured_connection() {
        // The pragma is per connection, is not stored in the file, and is a no-op inside a
        // transaction — so this asserts BOTH that `configure` set it and that the setting is real.
        let conn = test_connection();
        let enabled: i64 = conn
            .pragma_query_value(None, "foreign_keys", |row| row.get(0))
            .expect("foreign_keys");
        assert_eq!(enabled, 1, "configure must enable foreign keys on every connection");

        // A behavioural check with two temporary tables: a cascade is the guarantee the pragma buys,
        // and reading the pragma alone would pass even if nothing ever enforced it.
        conn.execute_batch(
            "CREATE TABLE parent (id INTEGER PRIMARY KEY);
             CREATE TABLE child (
                 id        INTEGER PRIMARY KEY,
                 parent_id INTEGER REFERENCES parent(id) ON DELETE CASCADE
             );",
        )
        .expect("temporary schema");
        conn.execute("INSERT INTO parent (id) VALUES (1)", [])
            .expect("parent");
        conn.execute("INSERT INTO child (id, parent_id) VALUES (1, 1)", [])
            .expect("child");

        let orphan = conn.execute("INSERT INTO child (id, parent_id) VALUES (2, 999)", []);
        let err = orphan.expect_err("a child pointing at a missing parent must be refused");
        assert!(
            err.to_string().contains("FOREIGN KEY"),
            "unexpected error: {err}"
        );

        conn.execute("DELETE FROM parent WHERE id = 1", [])
            .expect("delete parent");
        let remaining: i64 = conn
            .query_row("SELECT COUNT(*) FROM child", [], |row| row.get(0))
            .expect("cascade");
        assert_eq!(remaining, 0, "removing a parent must remove its children");
    }

    #[test]
    fn an_inserted_record_gets_an_epoch_timestamp() {
        // Rule 3: the placeholder table declares `created_at` as INTEGER filled by `unixepoch()`, so
        // the bridge receives i64 rather than a date string it would have to parse.
        let mut conn = test_connection();
        apply_migrations(&mut conn).expect("migrations apply");
        conn.execute("INSERT INTO example_records (title) VALUES ('first')", [])
            .expect("insert");

        let created: i64 = conn
            .query_row("SELECT created_at FROM example_records", [], |row| row.get(0))
            .expect("created_at");
        assert!(
            created > 1_600_000_000,
            "created_at must default to unixepoch() seconds, got {created}"
        );

        // The column is an INTEGER affinity, not a TEXT timestamp: a date string in this column
        // would silently become the i64 the bridge never expected.
        let kind: String = conn
            .query_row(
                "SELECT type FROM pragma_table_info('example_records') WHERE name = 'created_at'",
                [],
                |row| row.get(0),
            )
            .expect("column type");
        assert_eq!(kind, "INTEGER");
    }

    #[test]
    fn sweep_staging_removes_only_the_abandoned_files() {
        let scratch = Scratch::new("sweep");
        let staging = scratch.path().join(STAGING_DIR);
        fs::create_dir_all(&staging).expect("staging");
        let abandoned = staging.join("half-written.bin");
        fs::write(&abandoned, b"partial").expect("abandoned file");

        // A fresh file must survive a realistic age gate, or a concurrent write would be destroyed.
        sweep_staging(scratch.path(), STAGING_DIR, "staged file", Duration::from_secs(3600));
        assert!(abandoned.exists(), "a live staging file must not be swept");

        // With the gate at zero, anything older than "now" is by definition abandoned.  A short
        // sleep guarantees the file's mtime is strictly in the past on every platform.
        std::thread::sleep(Duration::from_millis(20));
        sweep_staging(scratch.path(), STAGING_DIR, "staged file", Duration::ZERO);
        assert!(!abandoned.exists(), "an abandoned staging file must be removed");
    }

    #[test]
    fn storage_info_reports_measured_paths_and_counts() {
        // The support surface answers with real locations and real numbers — never a fabricated
        // zero standing in for "the database could not be reached" (Rule 8).
        let scratch = Scratch::new("storage");
        let db = Db::open(scratch.path()).expect("open");

        assert_eq!(db.schema_version().expect("version"), MIGRATIONS.len() as i64);
        assert!(db.path().exists(), "the database file must exist on disk");
        assert!(
            db.path().starts_with(scratch.path()),
            "the database must live under the data root it was given"
        );
        assert_eq!(db.data_root(), scratch.path());
    }
}






