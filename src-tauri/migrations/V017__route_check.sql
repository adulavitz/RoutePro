-- V017__route_check.sql — Phase 4a of the Route Check: settings, the latest scan snapshot, acks.
--
-- Three tables, one concern each:
--
--   1. `route_check_settings` — a SINGLETON (`CHECK (id = 1)`, like `vessel_info`): the operator's
--      minimum UKC allowance (metres) and the corridor XTD fallback (nautical miles) a leg with no
--      per-leg XTD uses.  Both are check criteria, recorded with every scan — never read from a
--      default constant at display time.  The migration seeds the one row; every save is an UPSERT.
--
--   2. `route_check_scans` — ONE snapshot row per route: the latest check result.  `findings_json`
--      / `notes_json` are a DERIVED snapshot (replaced in one transaction with the scan that
--      produced it), never a source of truth; `phase` names what was checked
--      (`geometry` today; `geometry+chart` is Phase 4b's value) and `archive_id` /
--      `chart_fingerprint` are reserved for that phase's staleness key.
--
--   3. `route_check_acks` — the operator's "acknowledged / intentionally ignored" answers, keyed
--      by the deterministic finding key (`v1:<rule_set_version>:<code>:<subject>`).  An ack
--      survives a rescan while its finding still exists and is PRUNED by the same transaction the
--      moment the finding resolves — so a returning hazard is a fresh, unacknowledged finding.
--
-- Timestamps are i64 epoch seconds (Rule 3).  `ON DELETE CASCADE` on both child tables is what
-- removes a deleted route's scan and acks.  Nothing in V001–V016 is edited (Rule 11);
-- `PRAGMA foreign_keys` stays owned by `db::configure()`.
CREATE TABLE route_check_settings (
    id                  INTEGER PRIMARY KEY CHECK (id = 1),
    min_ukc_m           REAL NOT NULL DEFAULT 0.6  CHECK (min_ukc_m >= 0 AND min_ukc_m <= 50),
    default_xtd_nm      REAL NOT NULL DEFAULT 0.5  CHECK (default_xtd_nm >= 0 AND default_xtd_nm <= 100),
    updated_epoch_secs  INTEGER NOT NULL DEFAULT (unixepoch())
);

INSERT INTO route_check_settings (id) VALUES (1);

CREATE TABLE route_check_scans (
    route_id            INTEGER PRIMARY KEY REFERENCES routes(id) ON DELETE CASCADE,
    scanned_epoch_secs  INTEGER NOT NULL,
    phase               TEXT    NOT NULL CHECK (phase IN ('geometry', 'geometry+chart')),
    rule_set_version    INTEGER NOT NULL CHECK (rule_set_version >= 1),
    archive_id          TEXT    NOT NULL DEFAULT '',
    draft_m             REAL    CHECK (draft_m IS NULL OR (draft_m >= 0 AND draft_m <= 100)),
    min_ukc_m           REAL    NOT NULL CHECK (min_ukc_m >= 0 AND min_ukc_m <= 50),
    safety_contour_m    REAL    NOT NULL CHECK (safety_contour_m >= 0 AND safety_contour_m <= 500),
    default_xtd_nm      REAL    NOT NULL CHECK (default_xtd_nm >= 0 AND default_xtd_nm <= 100),
    calc_method         TEXT    NOT NULL DEFAULT '',
    chart_fingerprint   TEXT    NOT NULL DEFAULT '',
    findings_json       TEXT    NOT NULL DEFAULT '[]',
    notes_json          TEXT    NOT NULL DEFAULT '[]'
);

CREATE TABLE route_check_acks (
    route_id            INTEGER NOT NULL REFERENCES routes(id) ON DELETE CASCADE,
    finding_key         TEXT    NOT NULL,
    note                TEXT    NOT NULL DEFAULT '' CHECK (length(note) <= 500),
    acked_epoch_secs    INTEGER NOT NULL DEFAULT (unixepoch()),
    PRIMARY KEY (route_id, finding_key)
);
