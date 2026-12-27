-- V012__voyage_plan_defaults.sql — the voyage-level defaults deferred out of V011.
--
-- V011 carries the voyage header (name, ports, planned ETD and speed, status, notes) and the
-- ordered waypoint list.  This addendum adds what the Route Setup / Editor needs before any UI is
-- built on the contract:
--
--   1. `default_calc_method` — the voyage's default leg-calculation method, one of the three
--      vocabulary values `mercator` | `great_circle` | `composite_gc` (mirrored by
--      `CALC_METHODS` in `src-tauri/src/voyage.rs` and `VOYAGE_CALC_METHODS` in `src/voyage.ts`).
--      The CHECK repeats the Rust rule, as every vocabulary in this schema does.
--   2. `default_wp_symbol` — the waypoint symbol default for the route editor; `''` = "not stated"
--      (the renderer's standard waypoint symbol).
--   3. `departure_tz` / `arrival_tz` — IANA time-zone identifiers (e.g. `Europe/Malta`,
--      `America/Argentina/Buenos_Aires`); `''` = not stated.  Shape-validated in Rust — there is no
--      time-zone database in the Rust crate or the webview, so the identifier is stored verbatim.
--   4. `fore_draft_m` / `aft_draft_m` / `mean_draft_m` / `lightest_draft_m` — the expected drafts of
--      the passage, nullable REAL.  NULL is "not recorded" and stays NULL — never a fabricated
--      zero (Rule 11), because a 0 m draft and an unrecorded one are different facts.  Air draft
--      stays derived (`vessel_info.height_m − lightest_draft_m`) and is never stored here.
--
-- SQLite allows `ALTER TABLE … ADD COLUMN` with a column CHECK; a NOT NULL column needs a
-- non-null default, which every text column here carries.  Existing rows therefore read back as
-- `mercator`, `''`, `''`, `''` and NULL drafts.  Nothing in V001–V011 is edited (Rule 11), and
-- there is deliberately no `PRAGMA foreign_keys` line — `db::configure()` owns it.
ALTER TABLE voyages ADD COLUMN default_calc_method TEXT NOT NULL DEFAULT 'mercator'
    CHECK (default_calc_method IN ('mercator', 'great_circle', 'composite_gc'));
ALTER TABLE voyages ADD COLUMN default_wp_symbol TEXT NOT NULL DEFAULT '';
ALTER TABLE voyages ADD COLUMN departure_tz TEXT NOT NULL DEFAULT '';
ALTER TABLE voyages ADD COLUMN arrival_tz TEXT NOT NULL DEFAULT '';
ALTER TABLE voyages ADD COLUMN fore_draft_m REAL
    CHECK (fore_draft_m IS NULL OR (fore_draft_m >= 0 AND fore_draft_m <= 100));
ALTER TABLE voyages ADD COLUMN aft_draft_m REAL
    CHECK (aft_draft_m IS NULL OR (aft_draft_m >= 0 AND aft_draft_m <= 100));
ALTER TABLE voyages ADD COLUMN mean_draft_m REAL
    CHECK (mean_draft_m IS NULL OR (mean_draft_m >= 0 AND mean_draft_m <= 100));
ALTER TABLE voyages ADD COLUMN lightest_draft_m REAL
    CHECK (lightest_draft_m IS NULL OR (lightest_draft_m >= 0 AND lightest_draft_m <= 100));
