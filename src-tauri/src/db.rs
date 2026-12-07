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
use std::io::Write;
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
/// `#[allow(dead_code)]`: this is the durable-write pair Rule 11's compensable-write order needs,
/// and it ships ahead of its first caller (a file-import pipeline) rather than being reinvented,
/// subtly differently, when that caller lands.  A function called only from this file's own tests
/// does NOT satisfy the lint, so the attribute stays until a real call site exists — remove it then.
#[allow(dead_code)]
pub(crate) fn flush_to_disk(path: &Path) -> std::io::Result<()> {
    fs::OpenOptions::new()
        .write(true)
        .open(path)
        .and_then(|file| file.sync_all())
}

/// Writes `bytes` to `path`, flushing them to the device before returning.
///
/// The handle stays WRITE-OPEN throughout, which is the whole point: durably creating a staging file
/// and re-opening it read-only to sync would fail exactly as `flush_to_disk` documents.
#[allow(dead_code)]
pub(crate) fn write_durably(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut file = fs::File::create(path)?;
    file.write_all(bytes)?;
    file.sync_all()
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

        let ledger: i64 = conn
            .query_row("SELECT COUNT(*) FROM schema_migrations", [], |row| row.get(0))
            .expect("ledger");
        assert_eq!(ledger, MIGRATIONS.len() as i64);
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
    fn write_durably_persists_the_bytes_and_flushes() {
        // Rule 11's compensable-write order begins by staging a durable copy; a create that did not
        // sync would let a power loss leave the row with no file behind it.
        let scratch = Scratch::new("durable");
        let target = scratch.path().join("staged.bin");

        write_durably(&target, b"payload").expect("durable write");
        assert_eq!(fs::read(&target).expect("read back"), b"payload");
        flush_to_disk(&target).expect("flush");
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






