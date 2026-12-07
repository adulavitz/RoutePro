-- V001__initial_schema.sql — the template's first schema version, and a PLACEHOLDER.
--
-- Two things to know before editing this file:
--
--   1. `schema_migrations` is NOT declared here.  The migration runner in `src-tauri/src/db.rs`
--      creates it before any migration is applied, so it already exists at version 1 and this file
--      must not redefine it — two definitions of one table is exactly the drift Rule 11 forbids.
--      The runner is the single owner; this comment is the only place the file may mention it.
--
--   2. **V001 is frozen.**  Every database that exists applied it byte-for-byte, so a change
--      belongs in a new `V002__*.sql` registered in `MIGRATIONS` — never an edit here.
--
-- A fork replaces this placeholder the same way: delete `example_records` in V002 and create the
-- real schema beside it.  Editing this file instead would leave two kinds of database claiming the
-- same version.
--
-- Note there is deliberately no `PRAGMA foreign_keys = ON;` line: it is per-connection, is not
-- stored in the database file, and is silently ignored inside the transaction that applies a
-- migration.  `db::configure()` sets it on every connection, which is the only place it works.

-- The one placeholder table.  It exists to demonstrate the shape Rule 11 requires, not to hold
-- application data: an AUTOINCREMENT primary key, a NOT NULL text column, and a timestamp written
-- with `unixepoch()` as INTEGER epoch seconds (Rule 3 — never a date string, never a TEXT
-- timestamp, because a date string would then have to be projected back to `i64` for the bridge).
CREATE TABLE example_records (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    title      TEXT    NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

-- An index the placeholder earns: a list ordered newest-first is the first query any fork writes.
CREATE INDEX idx_example_records_created_at ON example_records (created_at DESC);
