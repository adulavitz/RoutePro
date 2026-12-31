-- V019__route_check_categories.sql — the six per-category Route Check toggles on the settings singleton.
--
-- V017 and V018 are frozen — every database that ran them applied them byte-for-byte — so the
-- category toggles arrive here as additive columns: one 0/1 flag per check category, in the fixed
-- order geometry, speeds, xtd, depths, hazards, restrictions.  `1` (the default) means the category
-- is checked; `0` means its rules are skipped, its chart layers are never read, the scan notes say
-- "Not checked: …" and the enabled mask is part of the chart fingerprint.  Existing rows take `1`
-- on every column: an upgraded database keeps checking everything it checked before.
--
-- Nothing in V001–V018 is edited (Rule 11); `db::configure()` still owns `PRAGMA foreign_keys`.
ALTER TABLE route_check_settings ADD COLUMN check_geometry INTEGER NOT NULL DEFAULT 1 CHECK (check_geometry IN (0, 1));
ALTER TABLE route_check_settings ADD COLUMN check_speeds INTEGER NOT NULL DEFAULT 1 CHECK (check_speeds IN (0, 1));
ALTER TABLE route_check_settings ADD COLUMN check_xtd INTEGER NOT NULL DEFAULT 1 CHECK (check_xtd IN (0, 1));
ALTER TABLE route_check_settings ADD COLUMN check_depths INTEGER NOT NULL DEFAULT 1 CHECK (check_depths IN (0, 1));
ALTER TABLE route_check_settings ADD COLUMN check_hazards INTEGER NOT NULL DEFAULT 1 CHECK (check_hazards IN (0, 1));
ALTER TABLE route_check_settings ADD COLUMN check_restrictions INTEGER NOT NULL DEFAULT 1 CHECK (check_restrictions IN (0, 1));
