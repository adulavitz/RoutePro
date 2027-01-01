-- V020__chart_archive_notes.sql
--
-- The **operator's** datum note for one installed chart archive (Tier B of the sounding-datum
-- capture design): the last-resort tier, used only when the archive's own metadata, its own tiles
-- (`M_SDAT`) and every overlapping installed chart state no datum at all.
--
-- Three rules the schema encodes rather than documents:
--
--   * **Keyed by the archive's content-derived id, never by its title.**  Two archives can call
--     themselves "chartplotter", and a re-installed cell keeps its id only if the bytes match —
--     so a note can never be inherited by a different chart.
--   * **Empty by default.**  A note exists only because a human typed one; there is no seeded row
--     and no default datum (never a silent MLLW).
--   * **A note is a statement, not a measurement.**  `sounding_datum` here is displayed as
--     "operator-stated, not in the archive" and is carried into the chart fingerprint as the
--     `manual` provenance — the app never presents it as something the chart recorded.
CREATE TABLE chart_archive_notes (
    archive_id TEXT PRIMARY KEY NOT NULL,
    sounding_datum TEXT NOT NULL DEFAULT '',
    vertical_datum TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    updated_epoch_secs INTEGER NOT NULL DEFAULT (unixepoch())
);
