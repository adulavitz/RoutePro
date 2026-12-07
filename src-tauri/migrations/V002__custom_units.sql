-- V002__custom_units.sql — operator-registered units, layered over the static catalogue.
--
-- The catalogue itself is CODE (`src-tauri/src/units.rs`): 186 units whose factors are derived from
-- exact definitions, so they must not be edited at runtime.  This table is only the overlay — the
-- handful of units an installation brings with it ("our barrel is 238 litres", a gauge pressure with
-- a shifted zero) which `UnitRegistry` layers on top.
--
-- Three constraints are load-bearing:
--
--   1. `id` is PRIMARY KEY, because registration refuses a duplicate: the registry folds case and
--      separators before comparing, so `HOGSHEAD` and `hogshead` must not both exist.
--   2. `factor > 0` is a CHECK, mirroring what `UnitRegistry::register` accepts.  A zero or negative
--      factor would make a conversion invert or vanish, which is a wrong number rather than a refusal.
--   3. `dimension` holds `Dimension::key()` ('volume', 'mass_concentration', …) — a machine key, not
--      the display label, so rewording a label can never re-label a stored row.
--
-- `created_at` is INTEGER epoch seconds filled by `unixepoch()` (Rule 3).  There is deliberately no
-- `PRAGMA foreign_keys` line: it is per-connection and ignored inside the transaction that applies a
-- migration — `db::configure()` owns it.
CREATE TABLE custom_units (
    id         TEXT    PRIMARY KEY,
    symbol     TEXT    NOT NULL DEFAULT '',
    dimension  TEXT    NOT NULL,
    factor     REAL    NOT NULL CHECK (factor > 0),
    offset     REAL    NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

-- The list order a picker reads: newest definition first, which is also what a "what did I add?"
-- review wants.
CREATE INDEX idx_custom_units_created_at ON custom_units (created_at DESC);
