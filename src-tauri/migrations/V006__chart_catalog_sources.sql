-- V006__chart_catalog_sources.sql — a multi-source chart catalog (local manifest + NOAA ENC).
--
-- V005 stored ONE imported catalog (id = 1) and one entry table keyed by entry_id alone, which
-- could not represent the local-file manifest and a remote adapter's catalog side by side.  V006
-- rebuilds the catalog as per-source meta + entries keyed (source_id, entry_id) and carries the
-- adapter metadata the UI needs: US state codes, NOAA revision (edition.update), update date,
-- status, and the payload form (`.pmtiles` archive vs S-57 ENC exchange-set zip).
--
-- Nothing in V004/V005 is edited (Rule 11).  Existing rows migrate to source_id = 'local-file' and
-- keep their entry_id, so chart_archives.catalog_entry_id keeps joining.
CREATE TABLE chart_catalog_sources (
    source_id             TEXT    PRIMARY KEY CHECK (length(trim(source_id)) > 0),
    catalog_id            TEXT    NOT NULL DEFAULT '',
    title                 TEXT    NOT NULL DEFAULT '',
    issued_epoch_secs     INTEGER NOT NULL DEFAULT 0,
    retrieved_epoch_secs  INTEGER NOT NULL DEFAULT 0,
    source_file_name      TEXT    NOT NULL DEFAULT '',
    source_root           TEXT    NOT NULL DEFAULT '',
    source_url            TEXT    NOT NULL DEFAULT ''
);

INSERT INTO chart_catalog_sources
    (source_id, catalog_id, title, issued_epoch_secs, retrieved_epoch_secs,
     source_file_name, source_root, source_url)
SELECT 'local-file', catalog_id, title, issued_epoch_secs, imported_epoch_secs,
       source_file_name, source_root, ''
FROM chart_catalog;

CREATE TABLE chart_catalog_entries_v6 (
    source_id                 TEXT    NOT NULL DEFAULT 'local-file',
    entry_id                  TEXT    NOT NULL CHECK (length(trim(entry_id)) > 0),
    kind                      TEXT    NOT NULL DEFAULT 's57-pmtiles',
    title                     TEXT    NOT NULL CHECK (length(trim(title)) > 0),
    region                    TEXT    NOT NULL DEFAULT '',
    states                    TEXT    NOT NULL DEFAULT '',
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
    source_revision           TEXT    NOT NULL DEFAULT '',
    source_updated_epoch_secs INTEGER NOT NULL DEFAULT 0,
    source_status             TEXT    NOT NULL DEFAULT '',
    payload_form              TEXT    NOT NULL DEFAULT 'pmtiles',
    catalog_issued_epoch_secs INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (source_id, entry_id)
);

INSERT INTO chart_catalog_entries_v6
    (source_id, entry_id, kind, title, region, states, scale_band,
     min_longitude, min_latitude, max_longitude, max_latitude,
     min_zoom, max_zoom, bytes, sha256, source_kind, source_ref,
     source_revision, source_updated_epoch_secs, source_status, payload_form,
     catalog_issued_epoch_secs)
SELECT 'local-file', entry_id, kind, title, region, '', scale_band,
       min_longitude, min_latitude, max_longitude, max_latitude,
       min_zoom, max_zoom, bytes, sha256, source_kind, source_ref,
       '', 0, '', 'pmtiles', catalog_issued_epoch_secs
FROM chart_catalog_entries;

DROP TABLE chart_catalog_entries;
ALTER TABLE chart_catalog_entries_v6 RENAME TO chart_catalog_entries;
DROP TABLE chart_catalog;

CREATE INDEX chart_catalog_entries_region ON chart_catalog_entries (region);
CREATE INDEX chart_catalog_entries_scale_band ON chart_catalog_entries (scale_band);
CREATE INDEX chart_catalog_entries_source_kind ON chart_catalog_entries (source_id, kind);

-- Revision-based update detection for sources that publish no checksum (NOAA `edtn.updn`).
ALTER TABLE chart_archives ADD COLUMN source_revision TEXT NOT NULL DEFAULT '';

-- Acquired source bundles (S-57 exchange-set zips) — provenance for the conversion boundary.
-- Never a chart archive: `bundle_rel_path` is relative to the charts root and re-validated on use.
CREATE TABLE chart_bundles (
    entry_id              TEXT    PRIMARY KEY,
    source_id             TEXT    NOT NULL DEFAULT '',
    revision              TEXT    NOT NULL DEFAULT '',
    bundle_sha256         TEXT    NOT NULL DEFAULT '',
    bundle_bytes          INTEGER NOT NULL DEFAULT 0 CHECK (bundle_bytes >= 0),
    bundle_rel_path       TEXT    NOT NULL DEFAULT '',
    downloaded_epoch_secs INTEGER NOT NULL DEFAULT 0
);
