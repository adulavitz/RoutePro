-- V013__routes_and_voyages.sql — the Routes / Voyages split.
--
-- Until V012 one table held both jobs: a "voyage" carried the route geometry (its ordered waypoint
-- list), the route defaults (calc method, waypoint symbol, planned speed, departure TZ) AND the
-- operational header (ETD, ports, drafts, notes).  V013 separates the two products the operator
-- actually works with:
--
--   * `routes` + `route_waypoints` — the REUSABLE planning product.  Mutable, duplicable,
--     flag-able as a template.  A route owns the defaults a leg calculation needs and the ordered
--     geometry; it is never an audit record.
--   * `voyages` — the non-reusable operational dossier.  A voyage REFERENCES a route
--     (`route_id`, ON DELETE RESTRICT — a route in use cannot be deleted), remembers the
--     route's fingerprint at creation/last acknowledge (`route_fingerprint`, so a route edited
--     afterwards can raise the non-blocking "route changed" notice), carries the passage data
--     (ETD/ETA, time zones, expected drafts, notes) and, when CLOSED, the metadata of its baked
--     hardcopy PDF audit snapshot (`audit_pdf_*`, `closed_epoch_secs`).  Closing never clones the
--     route's waypoints into SQLite — the PDF is the frozen record (Rule 11 §5: the stored path
--     is relative to the data root, `/`-separated, and re-validated on use).
--
-- Migration of the V011/V012 rows: every existing row becomes a ROUTE (that is what the old
-- table really modelled — geometry + defaults), keeping its id, and its waypoints move to
-- `route_waypoints` with the same ids and `seq_order`.  `radius_circle` (the waypoint's radius
-- circle on the chart) is new and defaults to 0.  The old tables are dropped and the new
-- `voyages` dossier table starts empty — pre-release data has no voyages to lose, and inventing
-- voyage rows from routes would fabricate ETD/ETA facts nobody recorded.
--
-- Nothing in V001–V012 is edited (Rule 11).  `PRAGMA foreign_keys` stays owned by
-- `db::configure()` (per connection, a no-op inside a transaction).
CREATE TABLE routes (
    id                  INTEGER PRIMARY KEY,
    name                TEXT    NOT NULL CHECK (length(trim(name)) > 0),
    default_calc_method TEXT    NOT NULL DEFAULT 'mercator'
                                CHECK (default_calc_method IN ('mercator', 'great_circle', 'composite_gc')),
    default_wp_symbol   TEXT    NOT NULL DEFAULT '',
    planned_speed_kn    REAL    CHECK (planned_speed_kn IS NULL
                                       OR (planned_speed_kn > 0 AND planned_speed_kn <= 60)),
    departure_tz        TEXT    NOT NULL DEFAULT '',
    is_template         INTEGER NOT NULL DEFAULT 0 CHECK (is_template IN (0, 1)),
    notes               TEXT    NOT NULL DEFAULT '',
    created_epoch_secs  INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_epoch_secs  INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX routes_by_updated ON routes (updated_epoch_secs DESC, id DESC);

CREATE TABLE route_waypoints (
    id             INTEGER PRIMARY KEY,
    route_id       INTEGER NOT NULL REFERENCES routes(id) ON DELETE CASCADE,
    seq_order      INTEGER NOT NULL CHECK (seq_order >= 0),
    name           TEXT    NOT NULL DEFAULT '',
    lat            REAL    NOT NULL CHECK (lat >= -90  AND lat <= 90),
    lon            REAL    NOT NULL CHECK (lon >= -180 AND lon <= 180),
    leg_speed_kn   REAL    CHECK (leg_speed_kn IS NULL OR (leg_speed_kn > 0 AND leg_speed_kn <= 60)),
    turn_radius_nm REAL    CHECK (turn_radius_nm IS NULL OR turn_radius_nm >= 0),
    xtd_port_nm    REAL    CHECK (xtd_port_nm IS NULL OR xtd_port_nm >= 0),
    xtd_stbd_nm    REAL    CHECK (xtd_stbd_nm IS NULL OR xtd_stbd_nm >= 0),
    chart_ref      TEXT    NOT NULL DEFAULT '',
    notes          TEXT    NOT NULL DEFAULT '',
    radius_circle  INTEGER NOT NULL DEFAULT 0 CHECK (radius_circle IN (0, 1))
);

CREATE UNIQUE INDEX route_waypoints_order ON route_waypoints (route_id, seq_order);

-- The V011/V012 rows become the reusable routes (ids, order and defaults preserved).
INSERT INTO routes (id, name, default_calc_method, default_wp_symbol, planned_speed_kn,
                    departure_tz, is_template, notes, created_epoch_secs, updated_epoch_secs)
SELECT id, name, default_calc_method, default_wp_symbol, planned_speed_kn,
       departure_tz, 0, notes, created_epoch_secs, updated_epoch_secs
  FROM voyages;

INSERT INTO route_waypoints (id, route_id, seq_order, name, lat, lon, leg_speed_kn,
                             turn_radius_nm, xtd_port_nm, xtd_stbd_nm, chart_ref, notes,
                             radius_circle)
SELECT id, voyage_id, seq_order, name, lat, lon, leg_speed_kn,
       turn_radius_nm, xtd_port_nm, xtd_stbd_nm, chart_ref, notes, 0
  FROM voyage_waypoints;

DROP TABLE voyage_waypoints;
DROP TABLE voyages;

-- The operational BRM dossier: references a route, remembers the route fingerprint and, once
-- closed, the baked PDF audit snapshot.
CREATE TABLE voyages (
    id                      INTEGER PRIMARY KEY,
    route_id                INTEGER NOT NULL REFERENCES routes(id) ON DELETE RESTRICT,
    route_fingerprint       TEXT    NOT NULL DEFAULT '',
    name                    TEXT    NOT NULL CHECK (length(trim(name)) > 0),
    status                  TEXT    NOT NULL DEFAULT 'draft'
                                    CHECK (status IN ('draft', 'active', 'archived')),
    departure_port          TEXT    NOT NULL DEFAULT '',
    destination_port        TEXT    NOT NULL DEFAULT '',
    planned_etd_epoch_secs  INTEGER NOT NULL DEFAULT 0,
    planned_eta_epoch_secs  INTEGER NOT NULL DEFAULT 0,
    departure_tz            TEXT    NOT NULL DEFAULT '',
    arrival_tz              TEXT    NOT NULL DEFAULT '',
    fore_draft_m            REAL    CHECK (fore_draft_m IS NULL OR (fore_draft_m >= 0 AND fore_draft_m <= 100)),
    aft_draft_m             REAL    CHECK (aft_draft_m IS NULL OR (aft_draft_m >= 0 AND aft_draft_m <= 100)),
    mean_draft_m            REAL    CHECK (mean_draft_m IS NULL OR (mean_draft_m >= 0 AND mean_draft_m <= 100)),
    lightest_draft_m        REAL    CHECK (lightest_draft_m IS NULL OR (lightest_draft_m >= 0 AND lightest_draft_m <= 100)),
    notes                   TEXT    NOT NULL DEFAULT '',
    created_epoch_secs      INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_epoch_secs      INTEGER NOT NULL DEFAULT (unixepoch()),
    audit_pdf_relative_path TEXT    NOT NULL DEFAULT '',
    audit_pdf_bytes         INTEGER NOT NULL DEFAULT 0 CHECK (audit_pdf_bytes >= 0),
    audit_pdf_sha256        TEXT    NOT NULL DEFAULT '',
    closed_epoch_secs       INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX voyages_by_updated ON voyages (updated_epoch_secs DESC, id DESC);
CREATE INDEX voyages_by_route ON voyages (route_id, id);

