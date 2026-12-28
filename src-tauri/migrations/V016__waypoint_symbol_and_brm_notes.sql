-- V016__waypoint_symbol_and_brm_notes.sql — the property-sheet fields the Route-Build workflow edits.
--
-- Two additive groups, both text with the `''` "not stated" default the schema uses everywhere:
--
--   1. `route_waypoints.symbol` — a per-waypoint chart symbol (a `WAYPOINT_SYMBOLS` id), so one
--      leg can be marked differently from the route default (`routes.default_wp_symbol`).  It is
--      DISPLAY-ONLY and therefore excluded from the route fingerprint (like `notes`): changing a
--      glyph is not a passage change and must not raise the voyage's route-changed notice.
--   2. The voyage dossier's BRM narrative: `squat_ukc_notes` sits beside the expected drafts, and
--      `pilotage_notes` / `weather_notes` / `tides_currents_notes` / `vts_contingency_notes` are
--      the four passage-briefing blocks.  Free text, bounded in Rust (`MAX_NOTES_CHARS`).
--
-- Nothing in V001–V015 is edited (Rule 11); `PRAGMA foreign_keys` stays owned by `db::configure()`.
ALTER TABLE route_waypoints ADD COLUMN symbol TEXT NOT NULL DEFAULT '';
ALTER TABLE voyages ADD COLUMN squat_ukc_notes TEXT NOT NULL DEFAULT '';
ALTER TABLE voyages ADD COLUMN pilotage_notes TEXT NOT NULL DEFAULT '';
ALTER TABLE voyages ADD COLUMN weather_notes TEXT NOT NULL DEFAULT '';
ALTER TABLE voyages ADD COLUMN tides_currents_notes TEXT NOT NULL DEFAULT '';
ALTER TABLE voyages ADD COLUMN vts_contingency_notes TEXT NOT NULL DEFAULT '';
