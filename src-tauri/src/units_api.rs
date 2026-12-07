// src-tauri/src/units_api.rs
// The IPC surface over `units.rs`: the wire records, the registry's lifetime and four commands.
//
// `units.rs` is deliberately PURE ARITHMETIC — no I/O, no database, no IPC, no logging — and it
// stays that way.  Everything that touches the outside world lives here, so the conversion math can
// be tested (and reused) without a Tauri runtime, a database or a log sink:
//
//   * `get_unit_catalog`     — the dimensions and units a picker offers, custom units included.
//   * `convert_unit`         — one conversion, optionally bridged volume <-> mass at a density.
//   * `density_readings`     — SG in, PPG and API gravity out (the field's three density figures).
//   * `register_custom_unit` — validate, persist, then make visible; answers with the new catalog.
//
// Three decisions are load-bearing:
//
//   * **The registry is loaded once at startup and written through.**  Registration persists the
//     row FIRST and only then updates the in-memory overlay, so a refused write leaves the running
//     application unchanged; and a row that no longer validates (a hand-edited factor, a name that
//     now shadows a catalogue unit) is refused and NAMED at load instead of quietly disappearing or
//     quietly changing what an existing spelling means.
//
//   * **A volume and a mass are only bridged when a specific gravity is supplied.**  Every other
//     cross-dimension request is the refusal `units.rs` already produces.  The bridge is
//     composition — `bbl -> weight_pounds -> lb` and its inverse — so no constant is retyped here.
//
//   * **The answer's `display` is composed in Rust.**  A quantity formatted in the view would be a
//     second digit policy (the QR symbol and the diagnostics report are composed here for the same
//     reason), and `format_quantity` is unit-tested rather than eyeballed.
//
// Nothing here logs a conversion: a refusal is an operator's typo, not a fault, and a debug record
// per keystroke would bury the lines that matter.  Registration and the startup load DO record,
// because they change what a stored spelling means.

use std::sync::{Arc, Mutex};

use rusqlite::{params, Connection};
use serde::Serialize;
use tauri::State;

use crate::db::Db;
use crate::units::{self, CustomUnit, Dimension, UnitRegistry};

/// One selectable unit.  `custom` tells a picker which rows the operator brought with them.
#[derive(Serialize)]
pub struct UnitOption {
    /// Canonical identifier — what a conversion is asked for.
    pub id: String,
    /// Printed form.  Falls back to `id` when a definition carries no symbol, so a picker can never
    /// render a blank row.
    pub symbol: String,
    /// True for a unit registered through `register_custom_unit` (it lives in `custom_units`).
    pub custom: bool,
}

/// One physical dimension and the units that convert within it.
#[derive(Serialize)]
pub struct UnitDimension {
    /// `units::Dimension::key()` — the machine key a stored row carries.
    pub id: String,
    /// Reader-facing label ("Mass concentration").
    pub label: String,
    /// Printed form of the dimension's base unit; a custom unit's factor is defined against it.
    pub base_symbol: String,
    pub units: Vec<UnitOption>,
}

/// Every dimension this build knows, each with its catalogue units followed by any custom ones.
#[derive(Serialize)]
pub struct UnitCatalog {
    pub dimensions: Vec<UnitDimension>,
}

/// One conversion's answer.
#[derive(Serialize)]
pub struct UnitConversion {
    /// The converted quantity, exactly as computed.
    pub value: f64,
    /// The same quantity formatted for display (see `format_quantity`).
    pub display: String,
    /// The source spelling as it was sent, trimmed — echoed, never reinterpreted.
    pub from: String,
    /// The target spelling as it was sent, trimmed.
    pub to: String,
    /// `units::Dimension::key()` of the source unit.
    pub dimension: String,
    /// Reader-facing label of that dimension.
    pub dimension_label: String,
    /// True when the conversion crossed volume and mass through a specific gravity.
    pub bridged: bool,
}

/// The three density figures one specific gravity implies (the field keeps all three).
#[derive(Serialize)]
pub struct DensityReadings {
    pub specific_gravity: f64,
    /// `SG x 8.3454` — pounds per US gallon of water at 60 °F.
    pub pounds_per_gallon: f64,
    /// `141.5 / SG - 131.5` — API gravity, where water is 10.
    pub api_gravity: f64,
}

/// "volumetric flow" -> "Volumetric flow" — the label a picker shows for a dimension.
fn reader_label(dimension: Dimension) -> String {
    // Bound to a local first: `dimension.to_string().chars()` would borrow a temporary that is
    // dropped at the end of the statement, so the iterator could not outlive it.
    let label = dimension.to_string();
    let mut chars = label.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().chain(chars).collect(),
        None => String::new(),
    }
}

/// A `UnitOption` with the symbol fallback applied, so no picker row can render blank.
fn option(id: &str, symbol: &str, custom: bool) -> UnitOption {
    UnitOption {
        id: id.to_string(),
        symbol: if symbol.trim().is_empty() { id.to_string() } else { symbol.to_string() },
        custom,
    }
}

/// The entry for `dimension`, created on first use so dimensions keep catalogue order.
fn dimension_entry(dimensions: &mut Vec<UnitDimension>, dimension: Dimension) -> &mut UnitDimension {
    if let Some(index) = dimensions.iter().position(|entry| entry.id == dimension.key()) {
        return &mut dimensions[index];
    }
    dimensions.push(UnitDimension {
        id: dimension.key().to_string(),
        label: reader_label(dimension),
        base_symbol: dimension.base_symbol().to_string(),
        units: Vec::new(),
    });
    dimensions.last_mut().expect("the entry was just pushed")
}

/// The catalog for one overlay: the static table in its own order, then whatever was registered.
///
/// Built from `units::catalog()` rather than from a hand-written list, so a picker cannot offer a
/// unit the converter does not know, or miss one it does.
fn catalog_of(registry: &UnitRegistry) -> UnitCatalog {
    let mut dimensions: Vec<UnitDimension> = Vec::new();
    for def in units::catalog() {
        dimension_entry(&mut dimensions, def.dimension)
            .units
            .push(option(def.id, def.symbol, false));
    }
    for unit in registry.custom_units() {
        dimension_entry(&mut dimensions, unit.dimension)
            .units
            .push(option(&unit.id, &unit.symbol, true));
    }
    UnitCatalog { dimensions }
}

/// Formats a converted quantity for display: ten significant digits, trailing zeros trimmed, and
/// scientific notation at the extremes.
///
/// Ten digits is what a field figure has after one multiply and one divide; printing more shows the
/// noise `f64` carries, and printing fewer turns 158.987294928 litres into a barrel of "159".  The
/// extremes have to leave decimal notation altogether: a `ppb -> ratio` answer is 1e-9 and an
/// `eV -> kWh` one is 4.5e-26, neither of which reads as a run of zeros.
fn format_quantity(value: f64) -> String {
    if !value.is_finite() {
        return "—".to_string();
    }
    let magnitude = value.abs();
    if magnitude != 0.0 && !(1e-4..1e12).contains(&magnitude) {
        return format!("{value:.6e}");
    }
    let decimals = if magnitude == 0.0 {
        0
    } else {
        (9 - magnitude.log10().floor() as i32).clamp(0, 12) as usize
    };
    let text = format!("{value:.decimals$}");
    let trimmed = if text.contains('.') {
        text.trim_end_matches('0').trim_end_matches('.')
    } else {
        text.as_str()
    };
    // "-0" is what a negative value smaller than the displayed precision rounds to; the quantity is
    // zero, and the sign would be a fabricated fact.
    if trimmed.is_empty() || trimmed == "-0" {
        "0".to_string()
    } else {
        trimmed.to_string()
    }
}

/// Why a poisoned overlay is a refusal and not a panic: a previous holder panicked mid-call, so the
/// in-memory set may be half-updated.  Pretending it is fine would hide the fault (Rule 8).
fn registry_unavailable<E: std::fmt::Display>(err: E) -> String {
    log::error!("units: the registry lock is poisoned ({err})");
    "the unit registry is unavailable".to_string()
}

/// The one conversion implementation: same dimension, or volume <-> mass at a density.
///
/// Returns the converted quantity, the source dimension, and whether the bridge was used.  A
/// cross-dimension pair that is NOT volume-and-mass is the refusal `units.rs` already words, and a
/// volume-and-mass pair without a specific gravity says what is missing rather than assuming one.
fn convert_within(
    registry: &UnitRegistry,
    value: f64,
    from: &str,
    to: &str,
    specific_gravity: Option<f64>,
) -> Result<(f64, Dimension, bool), String> {
    let from_dimension = registry
        .dimension_of(from)
        .ok_or_else(|| format!("unknown unit \"{}\"", from.trim()))?;
    let to_dimension = registry
        .dimension_of(to)
        .ok_or_else(|| format!("unknown unit \"{}\"", to.trim()))?;

    if from_dimension == to_dimension {
        return Ok((registry.convert(value, from, to)?, from_dimension, false));
    }

    let crosses_density = matches!(
        (from_dimension, to_dimension),
        (Dimension::Volume, Dimension::Mass) | (Dimension::Mass, Dimension::Volume)
    );
    if !crosses_density {
        return Err(format!(
            "cannot convert {from_dimension} to {to_dimension}: different dimensions"
        ));
    }
    let Some(specific_gravity) = specific_gravity else {
        return Err(format!(
            "converting {from_dimension} to {to_dimension} needs a specific gravity"
        ));
    };

    // The bridge is composition, not new arithmetic: barrels and pounds are the two units the
    // density formulae are defined on, and `units.rs` owns both directions.
    let converted = if from_dimension == Dimension::Volume {
        let barrels = registry.convert(value, from, "bbl")?;
        let pounds = units::weight_pounds(barrels, specific_gravity)?;
        registry.convert(pounds, "lb", to)?
    } else {
        let pounds = registry.convert(value, from, "lb")?;
        let barrels = units::volume_barrels(pounds, specific_gravity)?;
        registry.convert(barrels, "bbl", to)?
    };
    Ok((converted, from_dimension, true))
}

/// Every dimension and unit a picker may offer, custom units included.
#[tauri::command]
pub fn get_unit_catalog(registry: State<'_, Mutex<UnitRegistry>>) -> Result<UnitCatalog, String> {
    let registry = registry.lock().map_err(registry_unavailable)?;
    Ok(catalog_of(&registry))
}

/// Converts `value` from one spelling to another.
///
/// `from` and `to` are whatever the catalogue or the overlay answers to, so a typed `gallons` or a
/// registered custom symbol both work.  `specificGravity` is only consulted when the two units are
/// volume and mass — see `convert_within`.
#[tauri::command(rename_all = "camelCase")]
pub fn convert_unit(
    registry: State<'_, Mutex<UnitRegistry>>,
    value: f64,
    from: String,
    to: String,
    specific_gravity: Option<f64>,
) -> Result<UnitConversion, String> {
    let registry = registry.lock().map_err(registry_unavailable)?;
    let (converted, dimension, bridged) =
        convert_within(&registry, value, &from, &to, specific_gravity)?;
    Ok(UnitConversion {
        value: converted,
        display: format_quantity(converted),
        from: from.trim().to_string(),
        to: to.trim().to_string(),
        dimension: dimension.key().to_string(),
        dimension_label: reader_label(dimension),
        bridged,
    })
}

/// The PPG and API gravity a specific gravity implies.
///
/// One figure in, the other two out: a technician reads a hydrometer in whichever of the three their
/// paperwork uses, and the relations between them are the field's, not the gauge's.
#[tauri::command(rename_all = "camelCase")]
pub fn density_readings(specific_gravity: f64) -> Result<DensityReadings, String> {
    Ok(DensityReadings {
        specific_gravity,
        pounds_per_gallon: units::ppg_from_sg(specific_gravity)?,
        api_gravity: units::api_from_sg(specific_gravity)?,
    })
}

/// Registers a custom unit: validate, persist, then make it visible.
///
/// The order is the guarantee.  The definition is validated against a COPY of the overlay (so a
/// refusal never reaches the disk, where it would come back at the next launch) and persisted
/// before the live overlay adopts it (so a failed write leaves the running application exactly as
/// it was).  The answer is the refreshed catalog, so the caller's pickers cannot go stale.
#[tauri::command(rename_all = "camelCase")]
pub async fn register_custom_unit(
    db: State<'_, Arc<Db>>,
    registry: State<'_, Mutex<UnitRegistry>>,
    id: String,
    symbol: String,
    dimension: String,
    factor: f64,
    offset: Option<f64>,
) -> Result<UnitCatalog, String> {
    let dimension = Dimension::from_key(&dimension)
        .ok_or_else(|| format!("unknown dimension \"{}\"", dimension.trim()))?;
    let definition =
        CustomUnit::affine(&id, dimension, factor, offset.unwrap_or(0.0)).with_symbol(&symbol);

    let db = Arc::clone(&db);
    let mut guard = registry.lock().map_err(registry_unavailable)?;

    let mut next = guard.clone();
    next.register(definition.clone())?;
    db.with_conn("register custom unit", |conn| {
        insert_custom_unit(conn, &definition)
    })?;
    *guard = next;
    log::info!(
        "units: registered the custom unit \"{}\" ({}, factor {})",
        definition.id,
        definition.dimension.key(),
        definition.factor
    );
    Ok(catalog_of(&guard))
}

/// Persists one definition.
///
/// Split out from the command so the tests exercise the exact statement — parameters bound, never
/// interpolated (Rule 11) — against the table the migration created.
fn insert_custom_unit(conn: &mut Connection, unit: &CustomUnit) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO custom_units (id, symbol, dimension, factor, offset) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![unit.id, unit.symbol, unit.dimension.key(), unit.factor, unit.offset],
    )?;
    Ok(())
}

/// Every stored definition, oldest first.
///
/// A row naming a dimension this build does not have is refused and NAMED: a unit nothing can be
/// converted within is not a unit, and loading it would put a dead row in every picker.
fn read_custom_units(conn: &mut Connection) -> rusqlite::Result<Vec<CustomUnit>> {
    let mut statement = conn.prepare(
        "SELECT id, symbol, dimension, factor, offset FROM custom_units ORDER BY created_at, id",
    )?;
    let rows = statement.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, f64>(3)?,
            row.get::<_, f64>(4)?,
        ))
    })?;
    let mut units = Vec::new();
    for row in rows {
        let (id, symbol, dimension, factor, offset) = row?;
        let Some(parsed) = Dimension::from_key(&dimension) else {
            log::warn!(
                "units: stored custom unit \"{id}\" names an unknown dimension \"{dimension}\""
            );
            continue;
        };
        units.push(CustomUnit::affine(&id, parsed, factor, offset).with_symbol(&symbol));
    }
    Ok(units)
}

/// Layers stored definitions over the static catalogue.
///
/// A row that no longer validates — a hand-edited factor, a name that now shadows a catalogue unit
/// — is refused and named rather than dropped in silence: an operator whose unit stops working
/// deserves the reason in the log, and admitting it would change what an existing spelling means.
fn overlay(stored: Vec<CustomUnit>) -> UnitRegistry {
    let mut registry = UnitRegistry::new();
    for unit in stored {
        let id = unit.id.clone();
        if let Err(reason) = registry.register(unit) {
            log::warn!("units: the stored custom unit \"{id}\" was refused ({reason})");
        }
    }
    registry
}

/// The overlay this installation starts with, read from `custom_units` (V002).
///
/// Not fatal on purpose: an unreadable table leaves the whole catalogue usable, so the caller
/// records the reason and runs with an empty overlay instead of refusing to start.
pub fn load_registry(db: &Db) -> Result<UnitRegistry, String> {
    let stored = db.with_conn("load custom units", read_custom_units)?;
    let registry = overlay(stored);
    if !registry.custom_units().is_empty() {
        log::info!(
            "units: {} custom unit(s) loaded from the database",
            registry.custom_units().len()
        );
    }
    Ok(registry)
}


#[cfg(test)]
mod tests {
    use super::*;

    /// The relative tolerance `units.rs` holds its own conversions to.
    fn close(actual: f64, expected: f64) -> bool {
        (actual - expected).abs() <= 1e-12 * actual.abs().max(expected.abs()).max(1.0)
    }

    /// A configured, migrated in-memory database: the same pragmas and the same V001/V002 files the
    /// application applies, so a test cannot pass against a schema the shipped build does not have.
    fn test_connection() -> Connection {
        let mut conn = Connection::open_in_memory().expect("in-memory database");
        crate::db::configure(&conn).expect("configuration");
        crate::db::apply_migrations(&mut conn).expect("migrations");
        conn
    }

    #[test]
    fn the_catalog_lists_every_dimension_and_every_unit() {
        let catalog = catalog_of(&UnitRegistry::new());

        assert_eq!(catalog.dimensions.len(), 16, "one entry per dimension");
        let total: usize = catalog.dimensions.iter().map(|entry| entry.units.len()).sum();
        assert_eq!(
            total,
            units::catalog().len(),
            "the picker must offer exactly the table the converter resolves"
        );

        for entry in &catalog.dimensions {
            assert!(!entry.units.is_empty(), "{} offers no units", entry.id);
            assert!(!entry.base_symbol.is_empty(), "{} has no base symbol", entry.id);
            assert!(
                Dimension::from_key(&entry.id).is_some(),
                "{} is not a Dimension key",
                entry.id
            );
            assert!(
                entry.label.chars().next().is_some_and(char::is_uppercase),
                "{}'s label must read as a label, not a key",
                entry.id
            );
            assert!(
                entry.units.iter().all(|unit| !unit.custom),
                "{} carries a custom unit the registry never registered",
                entry.id
            );
        }
    }

    #[test]
    fn a_custom_unit_joins_its_dimension_and_converts() {
        let mut registry = UnitRegistry::new();
        registry
            .register(
                CustomUnit::multiplicative("hogshead", Dimension::Volume, 238.0).with_symbol("hh"),
            )
            .expect("registration");

        let catalog = catalog_of(&registry);
        let volume = catalog
            .dimensions
            .iter()
            .find(|entry| entry.id == "volume")
            .expect("volume");
        let custom = volume.units.last().expect("the custom unit's row");
        assert!(custom.custom, "a registered unit must be flagged as custom");
        assert_eq!(custom.symbol, "hh");

        let total: usize = catalog.dimensions.iter().map(|entry| entry.units.len()).sum();
        assert_eq!(
            total,
            units::catalog().len() + 1,
            "the overlay added exactly one unit"
        );

        // Registered, listed, AND convertible — the three things a picker needs to agree.
        let (litres, dimension, bridged) = convert_within(&registry, 1.0, "HOGSHEAD", "L", None)
            .expect("the custom unit converts");
        assert!(close(litres, 238.0), "got {litres}");
        assert_eq!(dimension, Dimension::Volume);
        assert!(!bridged);
    }

    #[test]
    fn a_same_dimension_conversion_reports_its_dimension() {
        let registry = UnitRegistry::new();
        let (gallons, dimension, bridged) =
            convert_within(&registry, 1.0, "bbl", "gal", None).expect("conversion");
        assert_eq!(gallons, 42.0);
        assert_eq!(dimension, Dimension::Volume);
        assert!(!bridged);

        let err = convert_within(&registry, 1.0, "bbl", "wobble", None)
            .expect_err("an unknown spelling must be refused");
        assert!(
            err.contains("wobble"),
            "the refusal must name what was asked for: {err}"
        );
    }

    #[test]
    fn unrelated_dimensions_are_refused() {
        let err = convert_within(&UnitRegistry::new(), 1.0, "bbl", "h", None)
            .expect_err("a volume is not a time");
        assert!(err.contains("different dimensions"), "unexpected message: {err}");
    }

    #[test]
    fn volume_and_mass_are_bridged_only_at_a_stated_density() {
        let registry = UnitRegistry::new();

        // Without a density the request is refused — the number would otherwise be invented.
        let err = convert_within(&registry, 260.0, "bbl", "lb", None)
            .expect_err("a mass needs a density");
        assert!(err.contains("specific gravity"), "unexpected message: {err}");

        let (pounds, dimension, bridged) = convert_within(&registry, 260.0, "bbl", "lb", Some(1.25))
            .expect("bridged conversion");
        assert_eq!(dimension, Dimension::Volume);
        assert!(bridged, "the answer must say it was bridged");
        // 260 bbl x 42 gal/bbl x 1.25 x 8.3454 lb/gal — the field's own equation.
        assert!(close(pounds, 260.0 * 42.0 * 1.25 * 8.3454), "got {pounds}");

        // The bridge is reversible through the same two formulae, which is what one base unit buys.
        let (barrels, _, bridged_back) =
            convert_within(&registry, pounds, "lb", "bbl", Some(1.25)).expect("inverse");
        assert!(bridged_back);
        assert!(close(barrels, 260.0), "got {barrels}");

        // A zero density describes no liquid, so it is refused rather than divided by.
        assert!(
            convert_within(&registry, 1.0, "bbl", "lb", Some(0.0)).is_err(),
            "a non-positive specific gravity must be refused"
        );
    }

    #[test]
    fn density_readings_answer_the_field_convention() {
        let readings = density_readings(1.0).expect("water reads in all three");
        assert_eq!(
            readings.pounds_per_gallon, 8.3454,
            "the four-decimal field convention"
        );
        assert!(close(readings.api_gravity, 10.0), "water is API 10");

        assert!(density_readings(0.0).is_err(), "a zero specific gravity is refused");
        assert!(
            density_readings(f64::NAN).is_err(),
            "a non-finite specific gravity is refused"
        );
    }

    #[test]
    fn a_quantity_is_formatted_with_field_digits_and_exponents_at_the_extremes() {
        assert_eq!(format_quantity(42.0), "42");
        assert_eq!(format_quantity(0.0), "0");
        assert_eq!(format_quantity(158.987294928), "158.9872949");
        assert_eq!(format_quantity(0.001), "0.001");
        // Below the decimal range the answer has to stay readable: 1e-9 as a run of zeros is not.
        assert_eq!(format_quantity(1e-9), "1.000000e-9");
        assert_eq!(format_quantity(f64::NAN), "—");
        assert_eq!(format_quantity(f64::INFINITY), "—");
    }

    #[test]
    fn a_registered_unit_survives_a_database_round_trip() {
        let mut conn = test_connection();
        let definition =
            CustomUnit::multiplicative("hogshead", Dimension::Volume, 238.0).with_symbol("hh");
        insert_custom_unit(&mut conn, &definition).expect("insert");

        let stored = read_custom_units(&mut conn).expect("read back");
        assert_eq!(stored.len(), 1);
        assert_eq!(stored[0].id, "hogshead");
        assert_eq!(stored[0].symbol, "hh");
        assert_eq!(stored[0].factor, 238.0);
        assert_eq!(stored[0].dimension, Dimension::Volume);

        // What the next launch does with that row: layer it over the catalogue and convert.
        let registry = overlay(stored);
        assert_eq!(registry.custom_units().len(), 1);
        let (litres, _, _) =
            convert_within(&registry, 1.0, "hh", "L", None).expect("converts after a reload");
        assert!(close(litres, 238.0), "got {litres}");

        // The schema is the second guard behind the registry: one spelling, one row.
        assert!(
            insert_custom_unit(&mut conn, &definition).is_err(),
            "the primary key must refuse a duplicate spelling"
        );
        let impossible = CustomUnit::multiplicative("impossible", Dimension::Volume, 0.0);
        assert!(
            insert_custom_unit(&mut conn, &impossible).is_err(),
            "the CHECK must refuse a non-positive factor"
        );
    }

    #[test]
    fn a_stored_row_that_no_longer_validates_never_enters_the_overlay() {
        // A hand-edited row shadowing `gal` would silently change what an existing spelling means,
        // so the load path refuses it exactly as `register` would.
        let registry = overlay(vec![CustomUnit::multiplicative("gal", Dimension::Volume, 5.0)]);
        assert!(
            registry.custom_units().is_empty(),
            "a shadowing row must not be admitted"
        );
        assert_eq!(
            registry.convert(1.0, "gal", "L").ok(),
            Some(3.785_411_784),
            "the catalogue's gallon must be untouched"
        );
    }
}
