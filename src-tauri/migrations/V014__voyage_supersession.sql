-- V014__voyage_supersession.sql — who superseded a voyage, and when a stale voyage was kept open.
--
-- Two additive columns on the V013 dossier table, each answering a question the Routes & Voyages
-- workflow asks and could not otherwise record:
--
--   1. `superseded_by_voyage_id` — the voyage that replaced this one (the Copy Voyage action).
--      NULL = no supersession.  `ON DELETE SET NULL`: deleting the copy must not be blocked and
--      must not leave a dangling id — the original still owns its audit PDF either way.
--   2. `stale_ack_epoch_secs` — the last time the operator answered "Keep Open" to the stale-voyage
--      scan (Rule 3: i64 epoch seconds, `0` = never kept open).  It is deliberately separate from
--      `updated_epoch_secs`: keeping a voyage open is not editing its dossier, so it must not
--      reset the idle clock the scan reads.
--
-- Both columns are nullable / defaulted, so existing rows read back as NULL / 0 and nothing in
-- V001–V013 is edited (Rule 11).  `PRAGMA foreign_keys` stays owned by `db::configure()`.
ALTER TABLE voyages ADD COLUMN superseded_by_voyage_id INTEGER REFERENCES voyages(id) ON DELETE SET NULL;
ALTER TABLE voyages ADD COLUMN stale_ack_epoch_secs INTEGER NOT NULL DEFAULT 0
    CHECK (stale_ack_epoch_secs >= 0);
