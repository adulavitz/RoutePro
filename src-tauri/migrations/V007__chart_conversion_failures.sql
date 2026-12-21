-- V007__chart_conversion_failures.sql — what a finished update bisect learned about one cell.
--
-- A conversion that hits the watchdog is diagnosed by re-running the base `.000` alone and then
-- each update prefix (`.001`, `.002` …).  The verdict is durable knowledge about the DATA, not
-- about a file, so it lives here beside the catalog and is keyed by (entry_id, revision): a new
-- catalog revision is a new key and never inherits an old verdict, and a successful conversion
-- clears the row.
--
-- `state` is the bisect's terminal state:
--   'unconvertible-base'  the `.000` alone hung or failed — the cell itself cannot be converted
--   'bad-update'          the base converted; `bad_update` is the first update that did not
--   'transient'           the base alone converted and there were no update files to bisect
--   'inconclusive'        more updates than the bisect probes, or an unreadable bundle
-- Nothing in V001–V006 is edited (Rule 11).
CREATE TABLE chart_conversion_failures (
    entry_id              TEXT    NOT NULL CHECK (length(trim(entry_id)) > 0),
    revision              TEXT    NOT NULL DEFAULT '',
    state                 TEXT    NOT NULL CHECK (length(trim(state)) > 0),
    bad_update            TEXT    NOT NULL DEFAULT '',
    last_good             TEXT    NOT NULL DEFAULT '',
    reason                TEXT    NOT NULL DEFAULT '',
    timed_out             INTEGER NOT NULL DEFAULT 0,
    detected_epoch_secs   INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (entry_id, revision)
);
