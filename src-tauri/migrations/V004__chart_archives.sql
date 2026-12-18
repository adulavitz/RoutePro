-- V004__chart_archives.sql — the installed-archive inventory and the active flag.
--
-- The exit for the sandbox's gate-scoped Rule 11 exception: during the PoC the active archive was
-- named by `charts/active.json` so a failed gate left no schema residue. The gate passed, so the
-- pointer moves into SQLite and `active.json` is read once (legacy migration) and never written
-- again. Activation flips `is_active` and never retires another installed archive; only an
-- overwrite/replacement retires the superseded file.
--
-- `kind` is a discriminator, not a closed CHECK: `chart_manifest::KNOWN_KINDS` owns the vocabulary
-- (`s57-pmtiles` installable now; `raster-tiles`, `bathymetry`, `radar` reserved), so adding a
-- kind later needs no table rebuild.
--
-- Timestamps are i64 epoch seconds (Rule 3); `catalog_issued_epoch_secs = 0` means the manifest
-- recorded no issue time. `file_name` is one file name inside `<app_local_data>/charts/`,
-- composed in Rust and never a path from the webview (Rule 11 §5).
CREATE TABLE chart_archives (
    archive_id                TEXT    PRIMARY KEY,
    kind                      TEXT    NOT NULL DEFAULT 's57-pmtiles',
    file_name                 TEXT    NOT NULL UNIQUE,
    title                     TEXT    NOT NULL,
    catalog_entry_id          TEXT    NOT NULL DEFAULT '',
    catalog_issued_epoch_secs INTEGER NOT NULL DEFAULT 0,
    installed_epoch_secs      INTEGER NOT NULL DEFAULT (unixepoch()),
    bytes                     INTEGER NOT NULL CHECK (bytes > 0),
    payload_sha256            TEXT    NOT NULL DEFAULT '',
    min_zoom                  INTEGER NOT NULL,
    max_zoom                  INTEGER NOT NULL,
    min_longitude             REAL    NOT NULL,
    min_latitude              REAL    NOT NULL,
    max_longitude             REAL    NOT NULL,
    max_latitude              REAL    NOT NULL,
    is_active                 INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0, 1))
);

-- At most one active archive, enforced by the schema rather than by convention.
CREATE UNIQUE INDEX chart_archives_one_active
    ON chart_archives (is_active) WHERE is_active = 1;

-- A catalog entry maps to at most one installed archive; direct file installs carry '' and are
-- exempt, so several catalog-less archives may coexist.
CREATE UNIQUE INDEX chart_archives_one_per_entry
    ON chart_archives (catalog_entry_id) WHERE catalog_entry_id <> '';
