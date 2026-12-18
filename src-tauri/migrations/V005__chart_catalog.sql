-- V005__chart_catalog.sql — the imported chart catalog (an offer, not an install).
--
-- One imported catalog at a time in v1: a new manifest replaces the meta row and every entry in
-- one transaction (no partial catalog). The catalog is separate from the chart payloads and is
-- never refreshed on a timer — importing a manifest is an explicit operator action.
--
-- `source_ref` is relative to `source_root` (the operator-picked manifest folder, stored and used
-- only in Rust and never sent over IPC) and re-validated on every acquisition (Rule 11 §5).
-- `bytes` is NULL when the manifest did not state a size — never a fabricated zero.
-- `catalog_issued_epoch_secs` is the effective issue time (entry override, else manifest-level,
-- else 0 = not recorded).
CREATE TABLE chart_catalog (
    id                  INTEGER PRIMARY KEY CHECK (id = 1),
    catalog_id          TEXT    NOT NULL CHECK (length(trim(catalog_id)) > 0),
    title               TEXT    NOT NULL DEFAULT '',
    issued_epoch_secs   INTEGER NOT NULL DEFAULT 0,
    imported_epoch_secs INTEGER NOT NULL DEFAULT (unixepoch()),
    source_file_name    TEXT    NOT NULL DEFAULT '',
    source_root         TEXT    NOT NULL DEFAULT ''
);

CREATE TABLE chart_catalog_entries (
    entry_id                  TEXT    PRIMARY KEY CHECK (length(trim(entry_id)) > 0),
    kind                      TEXT    NOT NULL DEFAULT 's57-pmtiles',
    title                     TEXT    NOT NULL CHECK (length(trim(title)) > 0),
    region                    TEXT    NOT NULL DEFAULT '',
    scale_band                TEXT    NOT NULL DEFAULT '',
    min_longitude             REAL    NOT NULL,
    min_latitude              REAL    NOT NULL,
    max_longitude             REAL    NOT NULL,
    max_latitude              REAL    NOT NULL,
    min_zoom                  INTEGER NOT NULL,
    max_zoom                  INTEGER NOT NULL,
    bytes                     INTEGER CHECK (bytes IS NULL OR bytes > 0),
    sha256                    TEXT    NOT NULL DEFAULT '',
    source_kind               TEXT    NOT NULL DEFAULT 'local-file',
    source_ref                TEXT    NOT NULL DEFAULT '',
    catalog_issued_epoch_secs INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX chart_catalog_entries_region ON chart_catalog_entries (region);
CREATE INDEX chart_catalog_entries_scale_band ON chart_catalog_entries (scale_band);
