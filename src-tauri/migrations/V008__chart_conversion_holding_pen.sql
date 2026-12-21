-- V008__chart_conversion_holding_pen.sql — the Plan B holding pen for cells the converter cannot finish.
--
-- A cell whose conversion hit the watchdog (quiet/no-growth or the hard ceiling), or whose base
-- `.000` alone hangs (bisect verdict `unconvertible-base`), is parked here instead of being retried
-- by every batch run.  A held cell is excluded from the pipeline planner by default and listed
-- separately ("Plan B / Quarantined"), where an operator can release it or run a sidecar probe.
-- The hold is a fact about the DATA, keyed by (entry_id, revision) like V007; an installed
-- `.pmtiles` and its converted receipt are never touched by a hold or a release.
-- Nothing in V001–V007 is edited (Rule 11).
ALTER TABLE chart_conversion_failures ADD COLUMN holding_pen INTEGER NOT NULL DEFAULT 0;
