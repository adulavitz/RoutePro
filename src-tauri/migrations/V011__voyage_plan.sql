-- V011__voyage_plan.sql — a voyage (named passage) and its ordered waypoint list.
--
-- Two tables, one hierarchy: `voyages` is the record a list shows, `voyage_waypoints` is the
-- ordered list of fixes the chart overlay draws.  Every DERIVED number the voyage surface reads —
-- the true course of a leg, its distance, the cumulative passage distance, the elapsed time at the
-- planned speed and the ETA — is computed on the fly from these inputs (src/voyage.ts) and is
-- deliberately NOT stored: a stored derivation is a second source of truth that drifts the moment
-- a waypoint moves.
--
-- What the constraints pin (each repeats a rule Rust's `normalized()` already refuses, because
-- "the caller remembered to validate" is not a guarantee):
--
--   1. `length(trim(name)) > 0` — a nameless voyage is not a voyage (the V003 vessel convention).
--   2. `status IN ('draft', 'active', 'archived')` — the one status vocabulary, mirrored in
--      `VOYAGE_STATUSES` in `src-tauri/src/voyage.rs` and `src/types.ts`.
--   3. `lat` / `lon` ranges — a coordinate outside the sphere cannot be plotted or measured.
--   4. Speed band `(0, 60]` kn and non-negative clearance distances — `NULL` is "not stated",
--      never a fabricated zero (Rule 11), and a zero speed would divide an elapsed time by nothing.
--   5. `UNIQUE (voyage_id, seq_order)` — deterministic leg order straight from the schema.  The
--      replace transaction deletes the voyage's rows before inserting, so uniqueness never blocks
--      a reorder, and `seq_order` is assigned by Rust from array position (0..n-1) so a gap or a
--      duplicate is unrepresentable.
--   6. `ON DELETE CASCADE` on `voyage_id` — deleting a voyage removes its waypoints in the same
--      statement.  This is real because `db::configure()` sets `PRAGMA foreign_keys = ON` on
--      every connection (per connection, a no-op inside a transaction — never set here).
--
-- Timestamps are i64 epoch seconds (Rule 3).  `planned_etd_epoch_secs = 0` means the ETD has not
-- been planned (the V004 `catalog_issued_epoch_secs = 0` sentinel).  `vessel_id` is reserved and
-- nullable with no foreign key: `vessel_info` is a singleton, not a `vessels` table, and a voyage
-- does not require a vessel record yet.
CREATE TABLE voyages (
    id                     INTEGER PRIMARY KEY,
    name                   TEXT    NOT NULL CHECK (length(trim(name)) > 0),
    vessel_id              INTEGER,
    departure_port         TEXT    NOT NULL DEFAULT '',
    destination_port       TEXT    NOT NULL DEFAULT '',
    planned_etd_epoch_secs INTEGER NOT NULL DEFAULT 0,
    planned_speed_kn       REAL    CHECK (planned_speed_kn IS NULL
                                          OR (planned_speed_kn > 0 AND planned_speed_kn <= 60)),
    status                 TEXT    NOT NULL DEFAULT 'draft'
                                   CHECK (status IN ('draft', 'active', 'archived')),
    notes                  TEXT    NOT NULL DEFAULT '',
    created_epoch_secs     INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_epoch_secs     INTEGER NOT NULL DEFAULT (unixepoch())
);

-- `voyage_list` reads the newest-touched first; the index makes that ordering the stored order.
CREATE INDEX voyages_by_updated ON voyages (updated_epoch_secs DESC, id DESC);

CREATE TABLE voyage_waypoints (
    id             INTEGER PRIMARY KEY,
    voyage_id      INTEGER NOT NULL REFERENCES voyages(id) ON DELETE CASCADE,
    seq_order      INTEGER NOT NULL CHECK (seq_order >= 0),
    name           TEXT    NOT NULL DEFAULT '',
    lat            REAL    NOT NULL CHECK (lat >= -90  AND lat <= 90),
    lon            REAL    NOT NULL CHECK (lon >= -180 AND lon <= 180),
    leg_speed_kn   REAL    CHECK (leg_speed_kn IS NULL OR (leg_speed_kn > 0 AND leg_speed_kn <= 60)),
    turn_radius_nm REAL    CHECK (turn_radius_nm IS NULL OR turn_radius_nm >= 0),
    xtd_port_nm    REAL    CHECK (xtd_port_nm IS NULL OR xtd_port_nm >= 0),
    xtd_stbd_nm    REAL    CHECK (xtd_stbd_nm IS NULL OR xtd_stbd_nm >= 0),
    chart_ref      TEXT    NOT NULL DEFAULT '',
    notes          TEXT    NOT NULL DEFAULT ''
);

-- Deterministic ordering: one row per (voyage, position).
CREATE UNIQUE INDEX voyage_waypoints_order ON voyage_waypoints (voyage_id, seq_order);
