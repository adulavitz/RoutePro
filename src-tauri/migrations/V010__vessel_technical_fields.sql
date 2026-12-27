-- V010__vessel_technical_fields.sql — the vessel record's technical fields.
--
-- V003 holds the identity a report header prints (name, IMO, call sign, flag, port of registry,
-- owner / operator, type, notes).  This migration adds what the operational calculations need:
-- compliance numbers (MMSI, tonnages), the hull dimensions and clearance (LOA, LBP, breadth, deep
-- draft, height), and the propulsion / hydrostatic basis (engine and generator types, fuel grade,
-- daily generator consumption, activity mode, block coefficient and its reference draft).
--
-- Two safe-default rules keep every existing row valid:
--
--   1. Text columns are `NOT NULL DEFAULT ''` — "not recorded" is the empty string, the same
--      convention V003 established, so no NULL has to be interpreted on the way out.
--   2. Measurements are nullable REAL.  A measurement that was never entered is NULL — never a
--      fabricated zero (Rule 11), because a 0 m draft and an unrecorded draft are different facts
--      and only one of them is safe to compute with.
--
-- Nothing in V001–V009 is edited (Rule 11).  There is deliberately no `PRAGMA foreign_keys` line:
-- `db::configure()` owns it (per connection, a no-op inside a transaction).
ALTER TABLE vessel_info ADD COLUMN mmsi                               TEXT NOT NULL DEFAULT '';
ALTER TABLE vessel_info ADD COLUMN gross_tonnage                      REAL;
ALTER TABLE vessel_info ADD COLUMN net_tonnage                        REAL;
ALTER TABLE vessel_info ADD COLUMN gross_registered_tonnage           REAL;
ALTER TABLE vessel_info ADD COLUMN deadweight_tonnage                 REAL;
ALTER TABLE vessel_info ADD COLUMN length_overall_m                   REAL;
ALTER TABLE vessel_info ADD COLUMN length_between_perpendiculars_m    REAL;
ALTER TABLE vessel_info ADD COLUMN breadth_m                          REAL;
ALTER TABLE vessel_info ADD COLUMN deep_draft_m                       REAL;
ALTER TABLE vessel_info ADD COLUMN height_m                           REAL;
ALTER TABLE vessel_info ADD COLUMN main_engine_type                   TEXT NOT NULL DEFAULT '';
ALTER TABLE vessel_info ADD COLUMN fuel_grade                         TEXT NOT NULL DEFAULT '';
ALTER TABLE vessel_info ADD COLUMN generator_type                     TEXT NOT NULL DEFAULT '';
ALTER TABLE vessel_info ADD COLUMN daily_generator_consumption_l      REAL;
ALTER TABLE vessel_info ADD COLUMN ops_mode                           TEXT NOT NULL DEFAULT '';
ALTER TABLE vessel_info ADD COLUMN block_coefficient                  REAL;
ALTER TABLE vessel_info ADD COLUMN block_coefficient_reference_draft_m REAL;
