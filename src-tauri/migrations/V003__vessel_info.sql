-- V003__vessel_info.sql — the identity of the vessel this installation works on.
--
-- ONE ROW, deliberately.  An installation represents one vessel, so the singleton is enforced by
-- the schema (`CHECK (id = 1)`) rather than by convention: two "current" vessels would leave a
-- report unable to say which one it was headed with.  A second vessel is a second installation —
-- or, later, a `vessels` table plus a foreign key from whatever points at it — never a second row
-- here.
--
-- Why this is a table and not a field group in `settings.json` (Rule 11): a vessel is a RECORD.  It
-- is queried, it is printed on every report header, and future documents reference it.  Preferences
-- are the dozen scalars read once at boot; this is the thing the application is about.
--
-- Four constraints are load-bearing:
--
--   1. `id = 1` — the singleton, or a save would silently create a second vessel.
--   2. `length(trim(name)) > 0` — the second guard behind `vessel::VesselInfo::normalized()`, which
--      refuses a blank name before it reaches SQL.  A nameless vessel is not a vessel.
--   3. Every optional column is `NOT NULL DEFAULT ''`, so "not recorded" is the empty string and
--      never a NULL the bridge would have to interpret (Rule 11: no fabricated value, no missing
--      one either).
--   4. `updated_epoch_secs` is INTEGER epoch seconds (Rule 3), stamped by Rust on save and defaulted
--      by SQLite for a row written by anything else.
--
-- There is deliberately no `PRAGMA foreign_keys` line: it is per-connection, is not persisted, and is
-- a no-op inside the transaction that applies a migration — `db::configure()` owns it.
CREATE TABLE vessel_info (
    id                 INTEGER PRIMARY KEY CHECK (id = 1),
    name               TEXT    NOT NULL CHECK (length(trim(name)) > 0),
    imo_number         TEXT    NOT NULL DEFAULT '',
    call_sign          TEXT    NOT NULL DEFAULT '',
    flag               TEXT    NOT NULL DEFAULT '',
    port_of_registry   TEXT    NOT NULL DEFAULT '',
    owner_operator     TEXT    NOT NULL DEFAULT '',
    vessel_type        TEXT    NOT NULL DEFAULT '',
    notes              TEXT    NOT NULL DEFAULT '',
    updated_epoch_secs INTEGER NOT NULL DEFAULT (unixepoch())
);
