-- V015__waypoint_stops.sql — the multi-stop passage seam.
--
-- A waypoint could already carry the leg overrides that shape the leg INTO it; it could not say
-- *what the stop is* or *how long the vessel stays*.  Two additive columns:
--
--   1. `stop_kind` — the stop vocabulary: `''` = a transit fix (no stop, the default), then
--      `waypoint` (planned stop), `pilot` (pilot boarding), `anchorage`, `port`, `canal` (transit).
--      The CHECK repeats `STOP_KINDS` in `src-tauri/src/route.rs`, as every vocabulary in this
--      schema does.
--   2. `hold_hours` — the loiter / hold duration at the stop, in hours.  NULL is "not stated" and
--      stays NULL (never a fabricated zero, Rule 11); the 0–720 h band is the Rust bound (30 days).
--
-- Neither column is a derived figure: the ETA arithmetic that consumes `hold_hours` lives in
-- `routeLegs` (`src/route.ts`) and is computed on the fly.  Both columns join the route
-- fingerprint only when they are in use — `fingerprint_text` emits the V013 `v1` text for legacy
-- rows and `v2` once any waypoint carries a stop or a hold, so the existing routes' fingerprints
-- do not move.  V001–V014 are untouched (Rule 11).
ALTER TABLE route_waypoints ADD COLUMN stop_kind TEXT NOT NULL DEFAULT ''
    CHECK (stop_kind IN ('', 'waypoint', 'pilot', 'anchorage', 'port', 'canal'));
ALTER TABLE route_waypoints ADD COLUMN hold_hours REAL
    CHECK (hold_hours IS NULL OR (hold_hours >= 0 AND hold_hours <= 720));
