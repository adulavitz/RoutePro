// src-tauri/src/units.rs
// Exact unit conversion and fluid math: one catalogue of physical units across sixteen dimensions,
// plus a runtime registry for units an application brings with it.
//
// This module is PURE ARITHMETIC — no I/O, no database, no IPC, no logging, and no dependency
// beyond `f64`.  A computation that cannot be performed returns a described `Err` for the caller to
// record (Rule 8); the module itself never panics and never fabricates a number.
//
// Five decisions are load-bearing:
//
//   * **One base unit per dimension is what makes a conversion reversible.**  Every conversion goes
//     `from -> base -> to`, so the inverse is a DIVISION BY THE SAME FACTOR rather than a second,
//     separately typed pair that could disagree with the first.  A same-unit conversion
//     short-circuits on the identifier, so the identity is exact instead of a multiply-and-divide
//     that merely rounds back.
//
//   * **The constants are exact definitions, except where the field convention is the point.**
//     `3.785_411_784` L/gal and `0.453_592_37` kg/lb are exact by definition (NIST; international
//     avoirdupois), and every composite factor — psi, horsepower, the cubic foot, the acre, the
//     °F offset — is DERIVED from those figures by `const` arithmetic rather than typed as a
//     rounded decimal, because a typed figure makes `a -> b` and `a -> base -> b` disagree.
//     `8.3454` lb/gal is the deliberate exception: it is NOT an exact definition, it is the
//     specific-gravity convention every tank gauge and load sheet assumes (a US gallon of water at
//     60 °F), and it is kept at the four decimals the trade uses.  Do not "correct" it to 8.34,
//     nor to the exact `lb/gal` catalogue entry, without changing every figure derived from it.
//
//   * **A density that cannot describe a liquid is REFUSED, never rounded into a zero.**  A stored
//     density is nullable (nobody has measured it yet), and a caller that treats an absent density
//     as `0.0` would compute "nothing here" out of a missing measurement — the most dangerous
//     answer a quantity figure can give.  The SG-, PPG- and API-dependent functions therefore
//     return `Result<f64, String>` and name the offending value.
//
//   * **Dimension is a type-level fact, and a cross-dimension request is refused.**  `%` and `mg/L`
//     are deliberately different dimensions: a ratio is dimensionless and a mass concentration is
//     kg/m³, so `ppm -> mg/L` holds only for a known density, which is exactly the assumption this
//     module will not make silently.  The refusal names both dimensions.
//
//   * **Lookup is case-insensitive, but an exact spelling wins first.**  `kN` and `kn` are a
//     kilonewton and a knot; `mL` and `ML` are a millilitre and a megalitre.  A resolver that
//     folded case alone would answer one of each pair with a factor a thousand — or a
//     quadrillion — times wrong.  So: exact match, then the case/separator-insensitive pass, then
//     a refusal that names what was asked for.
//
// The quantities are plain `f64`, and the two arguments of a fluid-math call are positionally
// interchangeable: `weight_pounds(260.0, 1.25)` is right; `weight_pounds(1.25, 260.0)` compiles and
// answers with a confident, wrong mass.  Newtypes (`Barrels(f64)`, `SpecificGravity(f64)`) are what
// would make that state unrepresentable, and they arrive with the first real consumer rather than
// before it (Rule 12).  A plausible-RANGE check is deliberately NOT used as a substitute: real
// liquids span roughly SG 0.6 to 2.5, so a range test would refuse legitimate ones instead of
// catching a transposition.  Until then the parameter names and the formula in each doc comment are
// the guard.
//
// The module-level `#![allow(dead_code)]` below is the condensed form of the convention `db.rs`
// and `local_host.rs` apply per item: part of this file still ships ahead of its caller, and an
// item called only from this file's own tests does not satisfy the `dead_code` lint.  The IPC
// surface in `units_api.rs` now consumes `catalog`, `find_unit`, `convert`, `UnitRegistry` and the
// SG/PPG/API helpers; the legacy typed pair (`VolumeUnit`/`WeightUnit`) and `weight_pounds` /
// `volume_barrels` are reachable from `units_api`'s density bridge but keep their allowance until a
// view calls them directly.  Remove the attribute — and then the per-item ones — as call sites land.
#![allow(dead_code)]

use std::fmt;

/// Litres in one US liquid gallon — exact, by definition (NIST).
const LITRES_PER_GALLON: f64 = 3.785_411_784;

/// US gallons in one oil barrel — exact, by definition.
const GALLONS_PER_BARREL: f64 = 42.0;

/// Litres in one barrel, DERIVED from the two exact constants above (158.987294928).
///
/// Deliberately not the rounded `158.9873` the trade prints: a barrel converted to litres and back
/// through gallons has to return the value it started with.
const LITRES_PER_BARREL: f64 = GALLONS_PER_BARREL * LITRES_PER_GALLON;

/// Kilograms in one international avoirdupois pound — exact, by definition.
const KILOGRAMS_PER_POUND: f64 = 0.453_592_37;

/// Kilograms in one metric ton (tonne) — exact.  NOT the US short ton (907.18474 kg), which is
/// 2000 lb: a mass reported in the wrong ton is off by nearly 10 %.
const KILOGRAMS_PER_METRIC_TON: f64 = 1000.0;

/// Pounds per US gallon of water at 60 °F — the field convention (see the header).
const PPG_PER_SG: f64 = 8.3454;

/// Standard gravity, m/s² — exact by definition, and the bridge between a mass and a force.
const STANDARD_GRAVITY: f64 = 9.806_65;

/// Metres in one inch — exact, by definition.
const METRES_PER_INCH: f64 = 0.025_4;

/// Metres in one foot — exact, by definition (12 in).
const METRES_PER_FOOT: f64 = 0.304_8;

/// Metres in one yard — exact, by definition.
const METRES_PER_YARD: f64 = 0.914_4;

/// Metres in one international statute mile — exact, by definition (5280 ft).
const METRES_PER_MILE: f64 = 1609.344;

/// Metres in one nautical mile — exact, by definition (the minute of latitude).
const METRES_PER_NAUTICAL_MILE: f64 = 1852.0;

const SECONDS_PER_MINUTE: f64 = 60.0;
const SECONDS_PER_HOUR: f64 = 3600.0;
const SECONDS_PER_DAY: f64 = 86_400.0;

/// Days in the Julian year this catalogue calls "a year" (365.25) — the only year definition that
/// needs no calendar, and the one engineering and astronomy use.
const DAYS_PER_JULIAN_YEAR: f64 = 365.25;

/// Square metres in one acre — exact, by definition (4840 square yards).
const SQUARE_METRES_PER_ACRE: f64 = 4840.0 * METRES_PER_YARD * METRES_PER_YARD;

/// Square feet in one acre — exact, by definition.
const SQUARE_FEET_PER_ACRE: f64 = 43_560.0;

/// Litres in one cubic metre — exact, by definition.
const LITRES_PER_CUBIC_METRE: f64 = 1000.0;

/// Cubic metres in one cubic foot — DERIVED from the exact foot.
const CUBIC_METRES_PER_CUBIC_FOOT: f64 = METRES_PER_FOOT * METRES_PER_FOOT * METRES_PER_FOOT;

/// Cubic metres in one US gallon — DERIVED from the exact gallon.
const CUBIC_METRES_PER_US_GALLON: f64 = LITRES_PER_GALLON / LITRES_PER_CUBIC_METRE;

/// Litres in one cubic foot — DERIVED (28.316846592).
const LITRES_PER_CUBIC_FOOT: f64 = LITRES_PER_CUBIC_METRE * CUBIC_METRES_PER_CUBIC_FOOT;

/// Litres in one acre-foot — DERIVED from the exact acre and cubic foot.
const LITRES_PER_ACRE_FOOT: f64 = SQUARE_FEET_PER_ACRE * LITRES_PER_CUBIC_FOOT;

/// Newtons in one pound-force — DERIVED from the exact pound and standard gravity.
const NEWTONS_PER_POUND_FORCE: f64 = KILOGRAMS_PER_POUND * STANDARD_GRAVITY;

/// Pascals in one psi — DERIVED (a pound-force over a square inch).
const PASCALS_PER_PSI: f64 = NEWTONS_PER_POUND_FORCE / (METRES_PER_INCH * METRES_PER_INCH);

/// Pascals in one standard atmosphere — exact, by definition.
const PASCALS_PER_ATMOSPHERE: f64 = 101_325.0;

/// Pascals in one torr — exact: a 760th of a standard atmosphere.
///
/// NOT the ISO conventional millimetre of mercury (133.322387415 Pa), which is a separate entry in
/// the catalogue: the two differ in the fifth decimal, and a pressure recorded to four decimals on
/// a result sheet can tell them apart.
const PASCALS_PER_TORR: f64 = PASCALS_PER_ATMOSPHERE / 760.0;

/// Joules in one foot-pound-force — DERIVED from the exact foot and pound-force.
const JOULES_PER_FOOT_POUND_FORCE: f64 = METRES_PER_FOOT * NEWTONS_PER_POUND_FORCE;

/// Watts in one mechanical horsepower — DERIVED (550 ft·lbf per second).
const WATTS_PER_MECHANICAL_HORSEPOWER: f64 = 550.0 * JOULES_PER_FOOT_POUND_FORCE;

/// Watts in one metric horsepower (PS, cheval-vapeur) — DERIVED (75 kgf·m per second).
const WATTS_PER_METRIC_HORSEPOWER: f64 = 75.0 * STANDARD_GRAVITY;

/// Joules in one international-table BTU — exact, by definition.
const JOULES_PER_BTU: f64 = 1055.055_852_62;

/// Joules in one watt-hour — DERIVED.
const JOULES_PER_WATT_HOUR: f64 = SECONDS_PER_HOUR;

/// Kelvin per Fahrenheit degree — exact: the two scales differ only in size, by 5/9.
const KELVIN_PER_FAHRENHEIT_DEGREE: f64 = 5.0 / 9.0;

/// Kelvin at zero Fahrenheit — DERIVED from the -459.67 °F anchor (255.372222…).
const KELVIN_AT_ZERO_FAHRENHEIT: f64 = 273.15 - 32.0 * KELVIN_PER_FAHRENHEIT_DEGREE;

const RADIANS_PER_DEGREE: f64 = std::f64::consts::PI / 180.0;
const RADIANS_PER_GRADIAN: f64 = std::f64::consts::PI / 200.0;
const RADIANS_PER_ARCMINUTE: f64 = std::f64::consts::PI / 10_800.0;
const RADIANS_PER_ARCSECOND: f64 = std::f64::consts::PI / 648_000.0;

/// API gravity of water: `141.5 / 1.0 - 131.5`.
const API_PER_SG_NUMERATOR: f64 = 141.5;
/// The fixed offset in the API-gravity definition.
const API_GRAVITY_OFFSET: f64 = 131.5;

/// A physical dimension.  Units convert only within one, and the base unit listed in each doc
/// comment is the single pivot every conversion of that dimension passes through.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Dimension {
    /// Base: litre.
    Volume,
    /// Base: kilogram.
    Mass,
    /// Base: metre.
    Length,
    /// Base: square metre.
    Area,
    /// Base: pascal.
    Pressure,
    /// Base: kelvin.  The only AFFINE dimension — an offset as well as a factor.
    Temperature,
    /// Base: metre per second.
    Speed,
    /// Base: litre per second.
    VolumetricFlow,
    /// Base: kilogram per second.
    MassFlow,
    /// Base: joule.
    Energy,
    /// Base: watt.
    Power,
    /// Base: newton.
    Force,
    /// Base: second.
    Time,
    /// Base: radian.
    Angle,
    /// Base: the dimensionless one (a plain ratio).
    Ratio,
    /// Base: kilogram per cubic metre (= g/L).  Deliberately NOT [`Dimension::Ratio`]: see the
    /// module header.
    MassConcentration,
}

impl fmt::Display for Dimension {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let label = match self {
            Self::Volume => "volume",
            Self::Mass => "mass",
            Self::Length => "length",
            Self::Area => "area",
            Self::Pressure => "pressure",
            Self::Temperature => "temperature",
            Self::Speed => "speed",
            Self::VolumetricFlow => "volumetric flow",
            Self::MassFlow => "mass flow",
            Self::Energy => "energy",
            Self::Power => "power",
            Self::Force => "force",
            Self::Time => "time",
            Self::Angle => "angle",
            Self::Ratio => "ratio",
            Self::MassConcentration => "mass concentration",
        };
        f.write_str(label)
    }
}

impl Dimension {
    /// Stable machine key — what a stored row, a JSON record and a picker's `value` carry.
    ///
    /// Deliberately NOT [`Display`]: a display label is wording ("volumetric flow") that may be
    /// reworded, while a key is an identity a database row relies on.  Two spellings of one
    /// dimension in two vocabularies is exactly the drift this pairs away.
    pub fn key(self) -> &'static str {
        match self {
            Self::Volume => "volume",
            Self::Mass => "mass",
            Self::Length => "length",
            Self::Area => "area",
            Self::Pressure => "pressure",
            Self::Temperature => "temperature",
            Self::Speed => "speed",
            Self::VolumetricFlow => "volumetric_flow",
            Self::MassFlow => "mass_flow",
            Self::Energy => "energy",
            Self::Power => "power",
            Self::Force => "force",
            Self::Time => "time",
            Self::Angle => "angle",
            Self::Ratio => "ratio",
            Self::MassConcentration => "mass_concentration",
        }
    }

    /// The dimension a [`Dimension::key`] names, or `None` for a key this build does not know.
    ///
    /// `None` rather than a default: a stored row naming a dimension that no longer exists must be
    /// refused, not silently reinterpreted as volume.
    pub fn from_key(key: &str) -> Option<Self> {
        Some(match key.trim() {
            "volume" => Self::Volume,
            "mass" => Self::Mass,
            "length" => Self::Length,
            "area" => Self::Area,
            "pressure" => Self::Pressure,
            "temperature" => Self::Temperature,
            "speed" => Self::Speed,
            "volumetric_flow" => Self::VolumetricFlow,
            "mass_flow" => Self::MassFlow,
            "energy" => Self::Energy,
            "power" => Self::Power,
            "force" => Self::Force,
            "time" => Self::Time,
            "angle" => Self::Angle,
            "ratio" => Self::Ratio,
            "mass_concentration" => Self::MassConcentration,
            _ => return None,
        })
    }

    /// The printed form of this dimension's base unit — the pivot every conversion of the
    /// dimension passes through.
    ///
    /// A caller defining a custom unit needs it ("the factor is how many litres is one of yours"),
    /// and a test holds the list against the catalogue: each symbol must resolve back to this same
    /// dimension with `factor == 1.0` and `offset == 0.0`, so these doc comments cannot drift from
    /// the table below.
    pub fn base_symbol(self) -> &'static str {
        match self {
            Self::Volume => "L",
            Self::Mass => "kg",
            Self::Length => "m",
            Self::Area => "m²",
            Self::Pressure => "Pa",
            Self::Temperature => "K",
            Self::Speed => "m/s",
            Self::VolumetricFlow => "L/s",
            Self::MassFlow => "kg/s",
            Self::Energy => "J",
            Self::Power => "W",
            Self::Force => "N",
            Self::Time => "s",
            Self::Angle => "rad",
            Self::Ratio => "ratio",
            Self::MassConcentration => "kg/m³",
        }
    }
}

/// The variants in scope for the catalogue rows below, so a row reads `Volume` rather than
/// `Dimension::Volume` on every line.  A table this long has to stay scannable.
use Dimension::*;

/// One catalogue entry: a unit's identity plus the affine pair that maps it onto its dimension's
/// base unit.
///
/// `base = value * factor + offset`.  `offset` is `0.0` for every multiplicative unit — it is only
/// non-zero where a scale has a different zero (temperature, and any custom gauge pressure a caller
/// registers), which is why one struct serves all sixteen dimensions.
#[derive(Debug, Clone, Copy)]
pub struct UnitDef {
    /// Stable identifier, lowercase, used as the canonical answer from [`find_unit`].
    pub id: &'static str,
    /// How the unit is printed.  Not required to be unique in case — `kN` and `kn` are different
    /// units and are told apart by the exact-match pass in [`find_unit`].
    pub symbol: &'static str,
    /// Extra spellings: plurals, words, and the separator-free forms (`floz`, `sqft`, `kg/m3`).
    /// Matched case-insensitively; the lookup also strips spaces, underscores and hyphens.
    pub aliases: &'static [&'static str],
    /// The one dimension this unit may be converted within.
    pub dimension: Dimension,
    /// Multiplier onto the dimension's base unit.
    pub factor: f64,
    /// Added after the multiply — `0.0` for every unit whose zero is the base unit's zero.
    pub offset: f64,
}

/// The compact literal a catalogue row is written with.
const fn unit(
    id: &'static str,
    symbol: &'static str,
    aliases: &'static [&'static str],
    dimension: Dimension,
    factor: f64,
    offset: f64,
) -> UnitDef {
    UnitDef { id, symbol, aliases, dimension, factor, offset }
}

impl UnitDef {
    /// Every spelling that reaches this unit, symbol and aliases included.  Empty strings are
    /// dropped so a unit with no printed symbol (the dimensionless base) claims no blank name.
    fn names(&self) -> impl Iterator<Item = &str> + '_ {
        std::iter::once(self.id)
            .chain(std::iter::once(self.symbol))
            .chain(self.aliases.iter().copied())
            .filter(|name| !name.is_empty())
    }
}

/// Litres in one imperial gallon — exact, by definition (4.54609 dm³).
const LITRES_PER_IMPERIAL_GALLON: f64 = 4.546_09;

/// Litres in one cubic inch — DERIVED (0.016387064).
const LITRES_PER_CUBIC_INCH: f64 =
    METRES_PER_INCH * METRES_PER_INCH * METRES_PER_INCH * LITRES_PER_CUBIC_METRE;

/// Litres in one cubic yard — DERIVED (764.554857984).
const LITRES_PER_CUBIC_YARD: f64 =
    METRES_PER_YARD * METRES_PER_YARD * METRES_PER_YARD * LITRES_PER_CUBIC_METRE;

/// Every unit spelling the catalogue answers to.
///
/// A slice rather than a fixed-size array, so a row can be added without recounting; `static`
/// rather than `const`, so [`find_unit`] can hand out a `&'static UnitDef` a caller may hold.
/// One row per line: the whole table has to be scannable against the published definitions, and a
/// row that wraps is a row that hides.
static UNITS: &[UnitDef] = &[
    // ---- Volume (base: litre) ----
    unit("l", "L", &["litre", "litres", "liter", "liters"], Volume, 1.0, 0.0),
    unit("ml", "mL", &["millilitre", "millilitres", "milliliter", "milliliters", "cc"], Volume, 0.001, 0.0),
    unit("ul", "µL", &["microlitre", "microlitres", "microliter", "microliters"], Volume, 0.000_001, 0.0),
    unit("m3", "m³", &["cubicmetre", "cubicmetres", "cubicmeter", "cubicmeters", "cum"], Volume, LITRES_PER_CUBIC_METRE, 0.0),
    unit("cm3", "cm³", &["cubiccentimetre", "cubiccentimetres", "cubiccentimeter", "cubiccentimeters"], Volume, 0.001, 0.0),
    unit("mm3", "mm³", &["cubicmillimetre", "cubicmillimetres", "cubicmillimeter", "cubicmillimeters"], Volume, 0.000_001, 0.0),
    unit("in3", "in³", &["cubicinch", "cubicinches", "cuin"], Volume, LITRES_PER_CUBIC_INCH, 0.0),
    unit("ft3", "ft³", &["cubicfoot", "cubicfeet", "cuft"], Volume, LITRES_PER_CUBIC_FOOT, 0.0),
    unit("yd3", "yd³", &["cubicyard", "cubicyards", "cuyd"], Volume, LITRES_PER_CUBIC_YARD, 0.0),
    unit("usgal", "US gal", &["gal", "gals", "gallon", "gallons", "usgallon", "usgallons"], Volume, LITRES_PER_GALLON, 0.0),
    unit("usqt", "US qt", &["qt", "qts", "quart", "quarts", "usquart", "usquarts"], Volume, LITRES_PER_GALLON / 4.0, 0.0),
    unit("uspt", "US pt", &["pt", "pts", "pint", "pints", "uspint", "uspints"], Volume, LITRES_PER_GALLON / 8.0, 0.0),
    unit("uscup", "US cup", &["cup", "cups", "uscups"], Volume, LITRES_PER_GALLON / 16.0, 0.0),
    unit("usfloz", "US fl oz", &["floz", "fl oz", "fluidounce", "fluidounces", "usfloz"], Volume, LITRES_PER_GALLON / 128.0, 0.0),
    unit("ustbsp", "US tbsp", &["tbsp", "tablespoon", "tablespoons"], Volume, LITRES_PER_GALLON / 256.0, 0.0),
    unit("ustsp", "US tsp", &["tsp", "teaspoon", "teaspoons"], Volume, LITRES_PER_GALLON / 768.0, 0.0),
    unit("bbl", "bbl", &["barrel", "barrels", "oilbarrel", "oilbarrels"], Volume, LITRES_PER_BARREL, 0.0),
    unit("impgal", "imp gal", &["impgal", "impgallons", "ukgallon", "ukgallons", "imperialgallon", "imperialgallons"], Volume, LITRES_PER_IMPERIAL_GALLON, 0.0),
    unit("impqt", "imp qt", &["impqt", "impquarts", "ukquart", "ukquarts"], Volume, LITRES_PER_IMPERIAL_GALLON / 4.0, 0.0),
    unit("imppt", "imp pt", &["imppt", "imppints", "ukpint", "ukpints"], Volume, LITRES_PER_IMPERIAL_GALLON / 8.0, 0.0),
    unit("impfloz", "imp fl oz", &["impfloz", "impfl oz", "imperialfluidounce"], Volume, LITRES_PER_IMPERIAL_GALLON / 160.0, 0.0),
    unit("megaliter", "ML", &["megalitre", "megalitres", "megaliter", "megaliters"], Volume, 1_000_000.0, 0.0),
    unit("acreft", "acre·ft", &["acreft", "acrefoot", "acrefeet", "acre foot"], Volume, LITRES_PER_ACRE_FOOT, 0.0),

    // ---- Mass (base: kilogram) ----
    unit("kg", "kg", &["kilogram", "kilograms", "kilo", "kilos"], Mass, 1.0, 0.0),
    unit("g", "g", &["gram", "grams"], Mass, 0.001, 0.0),
    unit("mg", "mg", &["milligram", "milligrams"], Mass, 0.000_001, 0.0),
    unit("ug", "µg", &["microgram", "micrograms", "mcg"], Mass, 0.000_000_001, 0.0),
    unit("t", "t", &["tonne", "tonnes", "metricton", "metrictons", "mt"], Mass, KILOGRAMS_PER_METRIC_TON, 0.0),
    unit("shortton", "short ton", &["ton", "tons", "shorttons", "uston", "ustons"], Mass, KILOGRAMS_PER_POUND * 2_000.0, 0.0),
    unit("longton", "long ton", &["longtons", "imperialton", "imperialtons", "ukton", "uktons"], Mass, KILOGRAMS_PER_POUND * 2_240.0, 0.0),
    unit("lb", "lb", &["lbs", "pound", "pounds"], Mass, KILOGRAMS_PER_POUND, 0.0),
    unit("oz", "oz", &["ounce", "ounces"], Mass, KILOGRAMS_PER_POUND / 16.0, 0.0),
    unit("grain", "gr", &["grain", "grains"], Mass, KILOGRAMS_PER_POUND / 7000.0, 0.0),
    unit("stone", "st", &["stone", "stones"], Mass, KILOGRAMS_PER_POUND * 14.0, 0.0),
    unit("cwt", "cwt", &["hundredweight", "hundredweights", "shorthundredweight"], Mass, KILOGRAMS_PER_POUND * 100.0, 0.0),
    unit("ukcwt", "UK cwt", &["longhundredweight", "longhundredweights", "ukcwt"], Mass, KILOGRAMS_PER_POUND * 112.0, 0.0),
    unit("slug", "slug", &["slugs"], Mass, NEWTONS_PER_POUND_FORCE / METRES_PER_FOOT, 0.0),
    unit("carat", "ct", &["carat", "carats"], Mass, 0.000_2, 0.0),

    // ---- Length (base: metre) ----
    unit("m", "m", &["metre", "metres", "meter", "meters"], Length, 1.0, 0.0),
    unit("km", "km", &["kilometre", "kilometres", "kilometer", "kilometers"], Length, 1000.0, 0.0),
    unit("dm", "dm", &["decimetre", "decimetres", "decimeter", "decimeters"], Length, 0.1, 0.0),
    unit("cm", "cm", &["centimetre", "centimetres", "centimeter", "centimeters"], Length, 0.01, 0.0),
    unit("mm", "mm", &["millimetre", "millimetres", "millimeter", "millimeters"], Length, 0.001, 0.0),
    unit("um", "µm", &["micrometre", "micrometres", "micrometer", "micrometers", "micron", "microns"], Length, 0.000_001, 0.0),
    unit("nm", "nm", &["nanometre", "nanometres", "nanometer", "nanometers"], Length, 0.000_000_001, 0.0),
    unit("in", "in", &["inch", "inches"], Length, METRES_PER_INCH, 0.0),
    unit("ft", "ft", &["foot", "feet"], Length, METRES_PER_FOOT, 0.0),
    unit("yd", "yd", &["yard", "yards"], Length, METRES_PER_YARD, 0.0),
    unit("mi", "mi", &["mile", "miles", "statutemile", "statutemiles"], Length, METRES_PER_MILE, 0.0),
    unit("nmi", "nmi", &["nauticalmile", "nauticalmiles", "seamile", "seamiles"], Length, METRES_PER_NAUTICAL_MILE, 0.0),
    unit("fathom", "fathom", &["fathoms", "ftm"], Length, METRES_PER_YARD * 2.0, 0.0),
    unit("furlong", "furlong", &["furlongs"], Length, METRES_PER_YARD * 220.0, 0.0),
    unit("chain", "chain", &["chains"], Length, METRES_PER_YARD * 22.0, 0.0),
    unit("rod", "rod", &["rods", "perch", "perches", "pole", "poles"], Length, METRES_PER_YARD * 5.5, 0.0),
    unit("mil", "mil", &["thou", "mils"], Length, METRES_PER_INCH / 1000.0, 0.0),
    unit("angstrom", "Å", &["angstrom", "angstroms"], Length, 0.000_000_000_1, 0.0),

    // ---- Area (base: square metre) ----
    unit("m2", "m²", &["sqm", "squaremetre", "squaremetres", "squaremeter", "squaremeters"], Area, 1.0, 0.0),
    unit("km2", "km²", &["sqkm", "squarekilometre", "squarekilometres", "squarekilometer"], Area, 1_000_000.0, 0.0),
    unit("cm2", "cm²", &["sqcm", "squarecentimetre", "squarecentimetres", "squarecentimeter"], Area, 0.000_1, 0.0),
    unit("mm2", "mm²", &["sqmm", "squaremillimetre", "squaremillimetres", "squaremillimeter"], Area, 0.000_001, 0.0),
    unit("ha", "ha", &["hectare", "hectares"], Area, 10_000.0, 0.0),
    unit("are", "are", &["ares"], Area, 100.0, 0.0),
    unit("acre", "acre", &["acres", "ac"], Area, SQUARE_METRES_PER_ACRE, 0.0),
    unit("in2", "in²", &["sqin", "squareinch", "squareinches"], Area, METRES_PER_INCH * METRES_PER_INCH, 0.0),
    unit("ft2", "ft²", &["sqft", "squarefoot", "squarefeet"], Area, METRES_PER_FOOT * METRES_PER_FOOT, 0.0),
    unit("yd2", "yd²", &["sqyd", "squareyard", "squareyards"], Area, METRES_PER_YARD * METRES_PER_YARD, 0.0),
    unit("mi2", "mi²", &["sqmi", "squaremile", "squaremiles"], Area, METRES_PER_MILE * METRES_PER_MILE, 0.0),
    unit("nmi2", "nmi²", &["sqnmi", "squarenauticalmile", "squarenauticalmiles"], Area, METRES_PER_NAUTICAL_MILE * METRES_PER_NAUTICAL_MILE, 0.0),
    unit("barn", "barn", &["barns"], Area, 1e-28, 0.0),

    // ---- Pressure (base: pascal) ----
    unit("pa", "Pa", &["pascal", "pascals"], Pressure, 1.0, 0.0),
    unit("hpa", "hPa", &["hectopascal", "hectopascals"], Pressure, 100.0, 0.0),
    unit("kpa", "kPa", &["kilopascal", "kilopascals"], Pressure, 1000.0, 0.0),
    unit("mpa", "MPa", &["megapascal", "megapascals"], Pressure, 1_000_000.0, 0.0),
    unit("gpa", "GPa", &["gigapascal", "gigapascals"], Pressure, 1_000_000_000.0, 0.0),
    unit("bar", "bar", &["bars"], Pressure, 100_000.0, 0.0),
    unit("mbar", "mbar", &["millibar", "millibars", "mb"], Pressure, 100.0, 0.0),
    unit("psi", "psi", &["poundpersquareinch", "poundspersquareinch"], Pressure, PASCALS_PER_PSI, 0.0),
    unit("psf", "psf", &["poundpersquarefoot", "poundspersquarefoot"], Pressure, PASCALS_PER_PSI / 144.0, 0.0),
    unit("atm", "atm", &["atmosphere", "atmospheres", "standardatmosphere"], Pressure, PASCALS_PER_ATMOSPHERE, 0.0),
    unit("at", "at", &["technicalatmosphere", "kgfcm2", "kilogramforcepersquarecentimetre"], Pressure, 98_066.5, 0.0),
    unit("torr", "torr", &["torrs"], Pressure, PASCALS_PER_TORR, 0.0),
    // The ISO conventional millimetre of mercury (0 °C) — not the torr; see PASCALS_PER_TORR.
    unit("mmhg", "mmHg", &["millimetreofmercury", "millimeterofmercury"], Pressure, 133.322_387_415, 0.0),
    unit("inhg", "inHg", &["inchofmercury", "inchesofmercury"], Pressure, 3386.389, 0.0),
    unit("inh2o", "inH2O", &["inchofwater", "inchesofwater"], Pressure, 249.088_91, 0.0),
    unit("fth2o", "ftH2O", &["footofwater", "feetofwater"], Pressure, 2989.066_92, 0.0),
    unit("mmh2o", "mmH2O", &["millimetreofwater", "millimeterofwater"], Pressure, 9.806_65, 0.0),
    unit("cmh2o", "cmH2O", &["centimetreofwater", "centimeterofwater"], Pressure, 98.066_5, 0.0),

    // ---- Temperature (base: kelvin — the one affine dimension) ----
    unit("k", "K", &["kelvin", "kelvins"], Temperature, 1.0, 0.0),
    unit("degc", "°C", &["celsius", "degc", "centigrade"], Temperature, 1.0, 273.15),
    unit("degf", "°F", &["fahrenheit", "degf"], Temperature, KELVIN_PER_FAHRENHEIT_DEGREE, KELVIN_AT_ZERO_FAHRENHEIT),
    unit("degr", "°R", &["rankine", "degr"], Temperature, KELVIN_PER_FAHRENHEIT_DEGREE, 0.0),

    // ---- Speed (base: metre per second) ----
    unit("mps", "m/s", &["metrepersecond", "metrespersecond", "meterspersecond"], Speed, 1.0, 0.0),
    unit("kmh", "km/h", &["kph", "kilometreperhour", "kilometresperhour", "kilometerperhour"], Speed, 1000.0 / SECONDS_PER_HOUR, 0.0),
    unit("mph", "mph", &["mileperhour", "milesperhour"], Speed, METRES_PER_MILE / SECONDS_PER_HOUR, 0.0),
    // `kn` is the knot.  `kN` is the kilonewton further down, and the exact-match pass keeps them apart.
    unit("knot", "kn", &["knot", "knots", "kt"], Speed, METRES_PER_NAUTICAL_MILE / SECONDS_PER_HOUR, 0.0),
    unit("fps", "ft/s", &["footpersecond", "feetpersecond"], Speed, METRES_PER_FOOT, 0.0),
    unit("fpm", "ft/min", &["footperminute", "feetperminute"], Speed, METRES_PER_FOOT / SECONDS_PER_MINUTE, 0.0),
    unit("ips", "in/s", &["inchpersecond", "inchespersecond"], Speed, METRES_PER_INCH, 0.0),

    // ---- Volumetric flow (base: litre per second) ----
    unit("lps", "L/s", &["litrepersecond", "litrespersecond", "literspersecond"], VolumetricFlow, 1.0, 0.0),
    unit("lpm", "L/min", &["litreperminute", "litresperminute", "litersperminute"], VolumetricFlow, 1.0 / SECONDS_PER_MINUTE, 0.0),
    unit("lph", "L/h", &["litreperhour", "litresperhour", "litersperhour"], VolumetricFlow, 1.0 / SECONDS_PER_HOUR, 0.0),
    unit("m3s", "m³/s", &["cubicmetrepersecond", "cubicmetrespersecond"], VolumetricFlow, LITRES_PER_CUBIC_METRE, 0.0),
    unit("m3h", "m³/h", &["cubicmetreperhour", "cubicmetresperhour", "cumh"], VolumetricFlow, LITRES_PER_CUBIC_METRE / SECONDS_PER_HOUR, 0.0),
    unit("m3d", "m³/d", &["cubicmetreperday", "cubicmetresperday"], VolumetricFlow, LITRES_PER_CUBIC_METRE / SECONDS_PER_DAY, 0.0),
    unit("gpm", "gpm", &["gallonperminute", "gallonsperminute", "usgpm"], VolumetricFlow, LITRES_PER_GALLON / SECONDS_PER_MINUTE, 0.0),
    unit("gph", "gph", &["gallonperhour", "gallonsperhour"], VolumetricFlow, LITRES_PER_GALLON / SECONDS_PER_HOUR, 0.0),
    unit("gps", "gps", &["gallonpersecond", "gallonspersecond"], VolumetricFlow, LITRES_PER_GALLON, 0.0),
    unit("gpd", "gpd", &["gallonperday", "gallonsperday"], VolumetricFlow, LITRES_PER_GALLON / SECONDS_PER_DAY, 0.0),
    unit("bblh", "bbl/h", &["barrelperhour", "barrelsperhour"], VolumetricFlow, LITRES_PER_BARREL / SECONDS_PER_HOUR, 0.0),
    unit("bbld", "bbl/d", &["barrelperday", "barrelsperday", "bpd"], VolumetricFlow, LITRES_PER_BARREL / SECONDS_PER_DAY, 0.0),
    unit("cfm", "cfm", &["cubicfootperminute", "cubicfeetperminute"], VolumetricFlow, LITRES_PER_CUBIC_FOOT / SECONDS_PER_MINUTE, 0.0),
    unit("cfs", "cfs", &["cubicfootpersecond", "cubicfeetpersecond"], VolumetricFlow, LITRES_PER_CUBIC_FOOT, 0.0),
    unit("igpm", "imp gpm", &["imperialgallonperminute", "imperialgallonsperminute", "igpm"], VolumetricFlow, LITRES_PER_IMPERIAL_GALLON / SECONDS_PER_MINUTE, 0.0),

    // ---- Mass flow (base: kilogram per second) ----
    unit("kgs", "kg/s", &["kilogrampersecond", "kilogramspersecond"], MassFlow, 1.0, 0.0),
    unit("kgh", "kg/h", &["kilogramperhour", "kilogramsperhour"], MassFlow, 1.0 / SECONDS_PER_HOUR, 0.0),
    unit("gs", "g/s", &["grampersecond", "gramspersecond"], MassFlow, 0.001, 0.0),
    unit("th", "t/h", &["tonneperhour", "tonnesperhour", "metrictonsperhour"], MassFlow, KILOGRAMS_PER_METRIC_TON / SECONDS_PER_HOUR, 0.0),
    unit("td", "t/d", &["tonneperday", "tonnesperday"], MassFlow, KILOGRAMS_PER_METRIC_TON / SECONDS_PER_DAY, 0.0),
    unit("lbh", "lb/h", &["poundperhour", "poundsperhour"], MassFlow, KILOGRAMS_PER_POUND / SECONDS_PER_HOUR, 0.0),
    unit("lbps", "lb/s", &["poundpersecond", "poundspersecond"], MassFlow, KILOGRAMS_PER_POUND, 0.0),
    unit("lbd", "lb/d", &["poundperday", "poundsperday"], MassFlow, KILOGRAMS_PER_POUND / SECONDS_PER_DAY, 0.0),
    unit("stonh", "short ton/h", &["shorttonperhour", "shorttonsperhour"], MassFlow, KILOGRAMS_PER_POUND * 2_000.0 / SECONDS_PER_HOUR, 0.0),

    // ---- Energy (base: joule) ----
    unit("j", "J", &["joule", "joules"], Energy, 1.0, 0.0),
    unit("kj", "kJ", &["kilojoule", "kilojoules"], Energy, 1000.0, 0.0),
    unit("mj", "MJ", &["megajoule", "megajoules"], Energy, 1_000_000.0, 0.0),
    unit("gj", "GJ", &["gigajoule", "gigajoules"], Energy, 1_000_000_000.0, 0.0),
    unit("wh", "Wh", &["watthour", "watthours"], Energy, JOULES_PER_WATT_HOUR, 0.0),
    unit("kwh", "kWh", &["kilowatthour", "kilowatthours"], Energy, 1000.0 * JOULES_PER_WATT_HOUR, 0.0),
    unit("mwh", "MWh", &["megawatthour", "megawatthours"], Energy, 1_000_000.0 * JOULES_PER_WATT_HOUR, 0.0),
    unit("btu", "BTU", &["btus", "britishthermalunit", "britishthermalunits"], Energy, JOULES_PER_BTU, 0.0),
    unit("mmbtu", "MMBTU", &["millionbtu", "millionbtus"], Energy, 1_000_000.0 * JOULES_PER_BTU, 0.0),
    // The 4.184 J calorie — the definition nutrition tables and school physics use. The older
    // 4.1868 J (International Table) figure is deliberately NOT carried under the same name: two
    // numbers behind one spelling is exactly the drift this table exists to prevent.
    unit("cal", "cal", &["calorie", "calories"], Energy, 4.184, 0.0),
    unit("kcal", "kcal", &["kilocalorie", "kilocalories", "foodcalorie", "foodcalories"], Energy, 4184.0, 0.0),
    unit("ftlbf", "ft·lbf", &["footpound", "footpounds", "footpoundforce", "ftlb"], Energy, JOULES_PER_FOOT_POUND_FORCE, 0.0),
    unit("erg", "erg", &["ergs"], Energy, 1e-7, 0.0),
    unit("ev", "eV", &["electronvolt", "electronvolts"], Energy, 1.602_176_634e-19, 0.0),
    unit("therm", "therm", &["therms", "ustherm", "ustherms"], Energy, 105_480_400.0, 0.0),

    // ---- Power (base: watt) ----
    unit("w", "W", &["watt", "watts"], Power, 1.0, 0.0),
    unit("kw", "kW", &["kilowatt", "kilowatts"], Power, 1000.0, 0.0),
    unit("mw", "MW", &["megawatt", "megawatts"], Power, 1_000_000.0, 0.0),
    unit("gw", "GW", &["gigawatt", "gigawatts"], Power, 1_000_000_000.0, 0.0),
    unit("hp", "hp", &["horsepower", "mechanicalhorsepower"], Power, WATTS_PER_MECHANICAL_HORSEPOWER, 0.0),
    unit("hpmetric", "PS", &["metrichorsepower", "hpmetric", "chevalvapeur", "cv"], Power, WATTS_PER_METRIC_HORSEPOWER, 0.0),
    unit("btuh", "BTU/h", &["btuperhour", "btusperhour"], Power, JOULES_PER_BTU / SECONDS_PER_HOUR, 0.0),
    unit("tonrefrig", "ton of refrigeration", &["tonofrefrigeration", "tonrefrigeration", "tr"], Power, 12_000.0 * JOULES_PER_BTU / SECONDS_PER_HOUR, 0.0),
    unit("kcalh", "kcal/h", &["kilocalorieperhour", "kilocaloriesperhour"], Power, 4184.0 / SECONDS_PER_HOUR, 0.0),

    // ---- Force (base: newton) ----
    unit("n", "N", &["newton", "newtons"], Force, 1.0, 0.0),
    // `kN` is the kilonewton; `kn` is the knot (speed).  The exact-match pass keeps them apart, and a
    // caller who mixes the two receives a cross-dimension refusal rather than a wrong number.
    unit("kilonewton", "kN", &["kilonewton", "kilonewtons"], Force, 1000.0, 0.0),
    unit("dyn", "dyn", &["dyne", "dynes"], Force, 1e-5, 0.0),
    unit("lbf", "lbf", &["poundforce", "poundsforce"], Force, NEWTONS_PER_POUND_FORCE, 0.0),
    unit("kgf", "kgf", &["kilogramforce", "kilopond", "kp"], Force, STANDARD_GRAVITY, 0.0),
    unit("gf", "gf", &["gramforce"], Force, STANDARD_GRAVITY / 1000.0, 0.0),
    unit("ozf", "ozf", &["ounceforce"], Force, NEWTONS_PER_POUND_FORCE / 16.0, 0.0),
    unit("tf", "tf", &["tonneforce", "metrictonforce"], Force, STANDARD_GRAVITY * 1000.0, 0.0),
    unit("pdl", "pdl", &["poundal", "poundals"], Force, KILOGRAMS_PER_POUND * METRES_PER_FOOT, 0.0),
    unit("kip", "kip", &["kips", "kilopoundforce"], Force, NEWTONS_PER_POUND_FORCE * 1000.0, 0.0),

    // ---- Time (base: second) ----
    unit("s", "s", &["sec", "secs", "second", "seconds"], Time, 1.0, 0.0),
    unit("ms", "ms", &["millisecond", "milliseconds"], Time, 0.001, 0.0),
    unit("us", "µs", &["microsecond", "microseconds"], Time, 0.000_001, 0.0),
    unit("ns", "ns", &["nanosecond", "nanoseconds"], Time, 1e-9, 0.0),
    unit("min", "min", &["mins", "minute", "minutes"], Time, SECONDS_PER_MINUTE, 0.0),
    unit("h", "h", &["hr", "hrs", "hour", "hours"], Time, SECONDS_PER_HOUR, 0.0),
    unit("day", "day", &["d", "days"], Time, SECONDS_PER_DAY, 0.0),
    unit("week", "week", &["weeks", "wk", "wks"], Time, 7.0 * SECONDS_PER_DAY, 0.0),
    unit("year", "yr", &["year", "years", "annum", "julianyear"], Time, DAYS_PER_JULIAN_YEAR * SECONDS_PER_DAY, 0.0),

    // ---- Angle (base: radian) ----
    unit("rad", "rad", &["radian", "radians"], Angle, 1.0, 0.0),
    unit("deg", "deg", &["degree", "degrees"], Angle, RADIANS_PER_DEGREE, 0.0),
    unit("grad", "grad", &["gradian", "gradians", "gon", "gons"], Angle, RADIANS_PER_GRADIAN, 0.0),
    unit("arcmin", "arcmin", &["arcminute", "arcminutes"], Angle, RADIANS_PER_ARCMINUTE, 0.0),
    unit("arcsec", "arcsec", &["arcsecond", "arcseconds"], Angle, RADIANS_PER_ARCSECOND, 0.0),
    unit("rev", "rev", &["revolution", "revolutions", "turn", "turns"], Angle, 2.0 * std::f64::consts::PI, 0.0),
    unit("mrad", "mrad", &["milliradian", "milliradians"], Angle, 0.001, 0.0),

    // ---- Ratio (base: the dimensionless one) ----
    unit("ratio", "ratio", &["fraction", "unity", "one", "dimensionless"], Ratio, 1.0, 0.0),
    unit("pct", "%", &["percent", "percentage", "pct"], Ratio, 0.01, 0.0),
    unit("permille", "‰", &["permille", "perthousand"], Ratio, 0.001, 0.0),
    unit("ppm", "ppm", &["partspermillion"], Ratio, 0.000_001, 0.0),
    unit("ppb", "ppb", &["partsperbillion"], Ratio, 1e-9, 0.0),
    // `ppt` is parts per TRILLION here; the per-thousand ratio is `permille`, which says so.
    unit("ppt", "ppt", &["partspertrillion"], Ratio, 1e-12, 0.0),

    // ---- Mass concentration (base: kilogram per cubic metre = g/L) ----
    unit("kgm3", "kg/m³", &["kilogrampercubicmetre", "kilogrampercubicmeter"], MassConcentration, 1.0, 0.0),
    unit("gl", "g/L", &["gramperlitre", "gramperliter"], MassConcentration, 1.0, 0.0),
    unit("mgl", "mg/L", &["milligramperlitre", "milligramperliter"], MassConcentration, 0.001, 0.0),
    unit("ugl", "µg/L", &["microgramperlitre", "microgramperliter"], MassConcentration, 0.000_001, 0.0),
    unit("gcm3", "g/cm³", &["grampercubiccentimetre", "grampercubiccentimeter"], MassConcentration, 1000.0, 0.0),
    unit("kgl", "kg/L", &["kilogramperlitre", "kilogramperliter"], MassConcentration, 1000.0, 0.0),
    unit("lbft3", "lb/ft³", &["poundpercubicfoot", "poundpercubicfeet"], MassConcentration, KILOGRAMS_PER_POUND / CUBIC_METRES_PER_CUBIC_FOOT, 0.0),
    // The exact pound per US gallon (119.826427…).  NOT `PPG_PER_SG` (8.3454), which is the
    // four-decimal field convention for water — see the header.
    unit("lbgal", "lb/gal", &["poundpergallon", "poundspergallon", "ppg"], MassConcentration, KILOGRAMS_PER_POUND / CUBIC_METRES_PER_US_GALLON, 0.0),
];

/// Every unit this build knows, in table order.
///
/// A caller that wants to *list* or group units (a picker, a settings screen) reads this; a caller
/// that wants one converted calls [`convert`], which resolves the same table.
pub fn catalog() -> &'static [UnitDef] {
    UNITS
}

/// Folds a spelling down to the form the case-insensitive pass compares: trimmed, lowercased, the
/// two micro signs unified, and the separators a person types but a table row should not have to
/// repeat (space, underscore, hyphen) removed.
///
/// `fl oz`, `fl_oz` and `floz` therefore all reach the same row, and so do `sq ft` and `sqft`.
fn normalize(name: &str) -> String {
    let mut folded = String::with_capacity(name.len());
    for ch in name.trim().chars() {
        match ch {
            'µ' | 'μ' => folded.push('u'),
            ' ' | '_' | '-' => {}
            _ => folded.extend(ch.to_lowercase()),
        }
    }
    folded
}

/// True when one of `names` folds to the already-normalised `needle`.
fn names_match<'a, I>(names: I, needle: &str) -> bool
where
    I: IntoIterator<Item = &'a str>,
{
    names.into_iter().any(|name| normalize(name) == needle)
}

/// The catalogue entry a spelling names, or `None`.
///
/// An EXACT spelling is tried first and the case-insensitive pass second, because `kN`/`kn` and
/// `mL`/`ML` are different units of different magnitudes — see the module header.  An empty or
/// blank spelling matches nothing.
pub fn find_unit(name: &str) -> Option<&'static UnitDef> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Some(found) = UNITS.iter().find(|unit| unit.names().any(|known| known == trimmed)) {
        return Some(found);
    }
    let needle = normalize(trimmed);
    if needle.is_empty() {
        return None;
    }
    UNITS.iter().find(|unit| names_match(unit.names(), &needle))
}

/// The minimum a conversion needs: an identity for the identity short-circuit, the dimension to
/// compare, and the affine pair.  Borrowed from either a catalogue entry or a custom unit, so one
/// implementation serves both.
#[derive(Debug, Clone, Copy)]
struct Scale<'a> {
    id: &'a str,
    dimension: Dimension,
    factor: f64,
    offset: f64,
}

impl<'a> From<&'a UnitDef> for Scale<'a> {
    fn from(def: &'a UnitDef) -> Self {
        Self { id: def.id, dimension: def.dimension, factor: def.factor, offset: def.offset }
    }
}

impl<'a> From<&'a CustomUnit> for Scale<'a> {
    fn from(unit: &'a CustomUnit) -> Self {
        Self {
            id: unit.id.as_str(),
            dimension: unit.dimension,
            factor: unit.factor,
            offset: unit.offset,
        }
    }
}

/// The refusal every unresolved spelling produces, naming what was asked for.
fn unknown_unit(name: &str) -> String {
    format!("unknown unit \"{}\"", name.trim())
}

/// The one conversion implementation: validate, compare dimensions, then `from -> base -> to`.
///
/// A same-unit request short-circuits, so a temperature asked for in its own scale comes back
/// untouched instead of through an affine round trip that would round it.  A non-finite quantity is
/// refused because this already returns a `Result` the caller inspects: answering `Ok(NaN)` would
/// hand a poisoned number to a caller that only checked for `Err`.
fn apply(value: f64, from: Scale<'_>, to: Scale<'_>) -> Result<f64, String> {
    if !value.is_finite() {
        return Err(format!("quantity must be a finite number (got {value})"));
    }
    if from.dimension != to.dimension {
        return Err(format!(
            "cannot convert {} ({}) to {} ({}): different dimensions",
            from.id, from.dimension, to.id, to.dimension
        ));
    }
    if from.id == to.id {
        return Ok(value);
    }
    let base = value * from.factor + from.offset;
    Ok((base - to.offset) / to.factor)
}

/// Converts `value` between two catalogued units.
///
/// `from` and `to` are any spelling the catalogue answers to — `gal`, `US gal`, `gallons`, `usgal`
/// and `GALS` all name the same row.  Three things are refused, each with a reason: a spelling
/// nothing matches, two units of different dimensions, and a non-finite quantity.
pub fn convert(value: f64, from: &str, to: &str) -> Result<f64, String> {
    let from_scale = find_unit(from).map(Scale::from).ok_or_else(|| unknown_unit(from))?;
    let to_scale = find_unit(to).map(Scale::from).ok_or_else(|| unknown_unit(to))?;
    apply(value, from_scale, to_scale)
}

/// A unit an application brings with it — read from its own configuration, from a database row, or
/// simply built in code — and layered over the static catalogue by a [`UnitRegistry`].
///
/// The fields are plain data on purpose: this is a DTO a caller assembles and hands over, not a
/// builder hierarchy.  [`CustomUnit::multiplicative`] and [`CustomUnit::affine`] cover the two
/// shapes a real unit takes; `with_symbol` / `with_aliases` name it the way a catalogue row is named.
#[derive(Debug, Clone)]
pub struct CustomUnit {
    /// The name the unit is referred to by; it must be unique once folded.
    pub id: String,
    /// Printed form.  May be empty, in which case it claims no spelling.
    pub symbol: String,
    /// Extra spellings, matched exactly as a catalogue alias is.
    pub aliases: Vec<String>,
    /// The one dimension it may be converted within.
    pub dimension: Dimension,
    /// Multiplier onto the dimension's base unit — positive and finite, or the registration fails.
    pub factor: f64,
    /// Added after the multiply; `0.0` for a multiplicative unit.
    pub offset: f64,
}

impl CustomUnit {
    /// A multiplicative unit: `base = value * factor`.
    pub fn multiplicative(id: &str, dimension: Dimension, factor: f64) -> Self {
        Self {
            id: id.to_string(),
            symbol: String::new(),
            aliases: Vec::new(),
            dimension,
            factor,
            offset: 0.0,
        }
    }

    /// An affine unit — a scale whose zero is not the base unit's zero, such as a gauge pressure:
    /// `base = value * factor + offset`.
    pub fn affine(id: &str, dimension: Dimension, factor: f64, offset: f64) -> Self {
        Self {
            id: id.to_string(),
            symbol: String::new(),
            aliases: Vec::new(),
            dimension,
            factor,
            offset,
        }
    }

    /// Sets the printed symbol.
    pub fn with_symbol(mut self, symbol: &str) -> Self {
        self.symbol = symbol.to_string();
        self
    }

    /// Appends extra spellings.
    pub fn with_aliases(mut self, aliases: &[&str]) -> Self {
        self.aliases.extend(aliases.iter().map(|alias| alias.to_string()));
        self
    }

    fn names(&self) -> impl Iterator<Item = &str> + '_ {
        std::iter::once(self.id.as_str())
            .chain(std::iter::once(self.symbol.as_str()))
            .chain(self.aliases.iter().map(String::as_str))
            .filter(|name| !name.is_empty())
    }
}

/// The static catalogue plus whatever the caller registered on top of it.
///
/// A registry is plain data — no I/O and no global state — so it is built per caller.  An application
/// that loads units from its own configuration therefore keeps them out of the shared catalogue and
/// out of every other caller's namespace, and two registries may hold different overlays in the same
/// process.
///
/// Registration refuses anything that would make two units answer to one spelling: shadowing a
/// catalogue unit (`gal`, `ton`, `bbl`) would silently change what an existing string means.
#[derive(Debug, Default, Clone)]
pub struct UnitRegistry {
    custom: Vec<CustomUnit>,
}

impl UnitRegistry {
    /// An empty overlay: with no custom units, every conversion behaves exactly like [`convert`].
    pub fn new() -> Self {
        Self { custom: Vec::new() }
    }

    /// The units registered so far, in registration order.
    pub fn custom_units(&self) -> &[CustomUnit] {
        &self.custom
    }

    /// The dimension a spelling names — overlay first, then the catalogue — or `None`.
    ///
    /// A caller that must decide *before* converting (a volume-and-a-mass need a density, two
    /// volumes do not) cannot read that off [`UnitRegistry::convert`], which only reports the
    /// mismatch after the fact.
    pub fn dimension_of(&self, name: &str) -> Option<Dimension> {
        self.lookup(name).map(|scale| scale.dimension)
    }

    /// The unit a spelling names — custom units first, then the catalogue.
    ///
    /// A custom unit cannot shadow a catalogue row, so this order decides which table is searched
    /// first, never which unit wins.
    fn lookup(&self, name: &str) -> Option<Scale<'_>> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return None;
        }
        if let Some(found) = self.custom.iter().find(|unit| unit.names().any(|known| known == trimmed))
        {
            return Some(Scale::from(found));
        }
        let needle = normalize(trimmed);
        if needle.is_empty() {
            return None;
        }
        if let Some(found) = self.custom.iter().find(|unit| names_match(unit.names(), &needle)) {
            return Some(Scale::from(found));
        }
        find_unit(trimmed).map(Scale::from)
    }

    /// Converts within the overlay plus the catalogue, refusing exactly what [`convert`] refuses.
    pub fn convert(&self, value: f64, from: &str, to: &str) -> Result<f64, String> {
        let from_scale = self.lookup(from).ok_or_else(|| unknown_unit(from))?;
        let to_scale = self.lookup(to).ok_or_else(|| unknown_unit(to))?;
        apply(value, from_scale, to_scale)
    }

    /// Registers a custom unit, refusing a definition that could not convert honestly.
    ///
    /// Refused, each with a reason naming the offending value: a blank name, a factor that is not
    /// positive and finite, a non-finite offset, and any spelling that already names a different unit
    /// in the overlay or in the catalogue.
    pub fn register(&mut self, unit: CustomUnit) -> Result<(), String> {
        if normalize(&unit.id).is_empty() {
            return Err("a custom unit needs a non-empty name".to_string());
        }
        if !unit.factor.is_finite() || unit.factor <= 0.0 {
            return Err(format!(
                "custom unit \"{}\" needs a positive finite scale factor (got {})",
                unit.id, unit.factor
            ));
        }
        if !unit.offset.is_finite() {
            return Err(format!(
                "custom unit \"{}\" needs a finite offset (got {})",
                unit.id, unit.offset
            ));
        }
        // Collected first so the borrow of `unit` ends before it is stored.
        let names: Vec<String> = unit.names().map(|name| name.trim().to_string()).collect();
        for name in &names {
            if let Some(existing) = self.lookup(name) {
                return Err(format!(
                    "cannot register \"{}\": \"{}\" already names {} ({})",
                    unit.id, name, existing.id, existing.dimension
                ));
            }
        }
        self.custom.push(unit);
        Ok(())
    }
}

/// A unit of volume.  `Barrels` is the oil barrel (42 US gallons) — never the wine or beer barrel.
///
/// Kept beside [`convert`] because it is the shape this module shipped with, and a caller that
/// already holds one of these should not have to start carrying strings.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VolumeUnit {
    Barrels,
    Gallons,
    Litres,
}

impl VolumeUnit {
    /// Litres in one of this unit — the single base every volume conversion passes through.
    fn litres_per_unit(self) -> f64 {
        match self {
            Self::Barrels => LITRES_PER_BARREL,
            Self::Gallons => LITRES_PER_GALLON,
            Self::Litres => 1.0,
        }
    }
}

/// A unit of mass.  `MetricTons` is the tonne (1000 kg), not the US short ton.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WeightUnit {
    Pounds,
    MetricTons,
}

impl WeightUnit {
    /// Kilograms in one of this unit — the single base every weight conversion passes through.
    fn kilograms_per_unit(self) -> f64 {
        match self {
            Self::Pounds => KILOGRAMS_PER_POUND,
            Self::MetricTons => KILOGRAMS_PER_METRIC_TON,
        }
    }
}

/// Converts a volume between any two of the three units [`VolumeUnit`] names.
///
/// Both directions are served by this one implementation, so a caller cannot reach a "forward" and
/// a "reverse" formula that disagree with each other.
///
/// This conversion is TOTAL: any real number converts, a negative one included, because a scale
/// conversion faithfully carries whatever it is handed.  Validation belongs to the fluid-math
/// functions below, whose inputs come from operator entry and a nullable stored density — where a
/// bad value would become a fabricated quantity, not merely a wrong display.  [`convert`] is the
/// catalogue-wide equivalent, and it does refuse a non-finite quantity.
pub fn convert_volume(value: f64, from: VolumeUnit, to: VolumeUnit) -> f64 {
    if from == to {
        return value;
    }
    value * from.litres_per_unit() / to.litres_per_unit()
}

/// Converts a mass between pounds and metric tons.  Total, for the reason [`convert_volume`] gives.
pub fn convert_weight(value: f64, from: WeightUnit, to: WeightUnit) -> f64 {
    if from == to {
        return value;
    }
    value * from.kilograms_per_unit() / to.kilograms_per_unit()
}

/// Pounds per US gallon for a specific gravity (`PPG = SG x 8.3454`).
pub fn ppg_from_sg(sg: f64) -> Result<f64, String> {
    Ok(positive(sg, "specific gravity")? * PPG_PER_SG)
}

/// The specific gravity a pounds-per-gallon reading implies (`SG = PPG / 8.3454`) — the direction a
/// technician reading a hydrometer actually needs.
pub fn sg_from_ppg(ppg: f64) -> Result<f64, String> {
    Ok(positive(ppg, "pounds per gallon")? / PPG_PER_SG)
}

/// The API gravity a specific gravity implies (`API = 141.5 / SG - 131.5`).
///
/// Water is API 10, so a liquid lighter than water reads above 10 and a denser one below.
pub fn api_from_sg(sg: f64) -> Result<f64, String> {
    Ok(API_PER_SG_NUMERATOR / positive(sg, "specific gravity")? - API_GRAVITY_OFFSET)
}

/// The specific gravity an API gravity implies (`SG = 141.5 / (API + 131.5)`).
///
/// The scale needs an infinite density at exactly -131.5, so that denominator is what is guarded: a
/// value at or below it is refused rather than divided into an infinity, which would poison every
/// figure derived from it.  No plausible-range test is applied — see the module header.
pub fn sg_from_api(api_degrees: f64) -> Result<f64, String> {
    if !api_degrees.is_finite() {
        return Err(format!("API gravity must be a finite number (got {api_degrees})"));
    }
    let denominator = api_degrees + API_GRAVITY_OFFSET;
    if denominator <= 0.0 {
        return Err(format!(
            "API gravity must be greater than -{API_GRAVITY_OFFSET} (got {api_degrees})"
        ));
    }
    Ok(API_PER_SG_NUMERATOR / denominator)
}

/// The total mass in pounds of a volume of liquid at a given specific gravity:
/// `Volume (bbl) x 42 gal/bbl x SG x 8.3454 lb/gal`.
///
/// An empty tank honestly weighs nothing; a negative volume or an impossible density is refused
/// rather than returned as a number.
pub fn weight_pounds(volume_bbl: f64, sg: f64) -> Result<f64, String> {
    let volume = non_negative(volume_bbl, "volume in barrels")?;
    let sg = positive(sg, "specific gravity")?;
    Ok(volume * GALLONS_PER_BARREL * sg * PPG_PER_SG)
}

/// The volume in barrels that a given mass of liquid at a given specific gravity occupies — the
/// inverse of [`weight_pounds`], and the direction a load sheet asks the question in.
pub fn volume_barrels(weight_lb: f64, sg: f64) -> Result<f64, String> {
    let weight = non_negative(weight_lb, "weight in pounds")?;
    let sg = positive(sg, "specific gravity")?;
    Ok(weight / (GALLONS_PER_BARREL * sg * PPG_PER_SG))
}

/// A quantity that must be greater than zero to mean anything (a density, a weight per gallon).
///
/// `NaN` and infinity are refused with the value named: a non-finite density poisons every figure
/// derived from it, and does so silently.
fn positive(value: f64, what: &str) -> Result<f64, String> {
    if !value.is_finite() || value <= 0.0 {
        return Err(format!("{what} must be a positive number (got {value})"));
    }
    Ok(value)
}

/// A quantity that may honestly be zero (a volume, a weight) but never negative or non-finite.
fn non_negative(value: f64, what: &str) -> Result<f64, String> {
    if !value.is_finite() || value < 0.0 {
        return Err(format!("{what} must be zero or more (got {value})"));
    }
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Relative comparison for a value that has been through a multiply and a divide.
    ///
    /// `f64` is not required to return bit-identical values through an arbitrary conversion, so the
    /// contract these tests hold the module to is "within 1e-12 relative" — far tighter than any
    /// scale in the field, and loose enough that a legitimate rounding is not a failure.  A wrong
    /// constant misses by many orders of magnitude more than this.
    fn close(actual: f64, expected: f64) -> bool {
        (actual - expected).abs() <= 1e-12 * actual.abs().max(expected.abs()).max(1.0)
    }

    /// Converts and unwraps, reporting the module's own refusal rather than a generic panic.
    fn converted(value: f64, from: &str, to: &str) -> f64 {
        convert(value, from, to).unwrap_or_else(|err| panic!("{from} -> {to}: {err}"))
    }

    /// Every unit of one dimension, so a test can walk a whole family instead of naming rows.
    fn units_of(dimension: Dimension) -> Vec<&'static UnitDef> {
        catalog().iter().filter(|unit| unit.dimension == dimension).collect()
    }

    const EVERY_DIMENSION: [Dimension; 16] = [
        Dimension::Volume,
        Dimension::Mass,
        Dimension::Length,
        Dimension::Area,
        Dimension::Pressure,
        Dimension::Temperature,
        Dimension::Speed,
        Dimension::VolumetricFlow,
        Dimension::MassFlow,
        Dimension::Energy,
        Dimension::Power,
        Dimension::Force,
        Dimension::Time,
        Dimension::Angle,
        Dimension::Ratio,
        Dimension::MassConcentration,
    ];

    #[test]
    fn every_dimension_round_trips_through_its_machine_key() {
        // A stored row and a JSON record carry the KEY, so a key that does not come back as the
        // variant it came from would silently re-label a dataset.
        for dimension in EVERY_DIMENSION {
            assert_eq!(
                Dimension::from_key(dimension.key()),
                Some(dimension),
                "{dimension} did not round-trip through its key"
            );
            assert!(
                !dimension.key().contains(' '),
                "{dimension}'s key must be a machine key, not a display label"
            );
        }
        assert_eq!(Dimension::from_key(" volume "), Some(Dimension::Volume), "the key is trimmed");
        assert_eq!(Dimension::from_key("volumetric flow"), None, "a display label is not a key");
        assert_eq!(Dimension::from_key(""), None);
    }

    #[test]
    fn every_base_symbol_names_this_dimensions_pivot_unit() {
        // The doc comments on `Dimension` state a base unit per dimension, and a custom unit's
        // factor is defined against it.  Holding the list against the catalogue is what keeps the
        // comments from becoming a second, divergent vocabulary.
        for dimension in EVERY_DIMENSION {
            let symbol = dimension.base_symbol();
            let found = find_unit(symbol)
                .unwrap_or_else(|| panic!("{dimension}'s base symbol {symbol:?} is not a unit"));
            assert_eq!(found.dimension, dimension, "{symbol} is not a {dimension} unit");
            assert_eq!(found.factor, 1.0, "{symbol} must convert one-to-one onto the base unit");
            assert_eq!(found.offset, 0.0, "{symbol} must share the base unit's zero");
        }
    }

    #[test]
    fn the_registry_reports_the_dimension_behind_any_spelling() {
        let mut registry = UnitRegistry::new();
        // Catalogue row, by an alias and by its symbol.
        assert_eq!(registry.dimension_of("gallons"), Some(Dimension::Volume));
        assert_eq!(registry.dimension_of("lb"), Some(Dimension::Mass));
        assert_eq!(registry.dimension_of("nonsense"), None);
        assert_eq!(registry.dimension_of("   "), None);

        // A custom unit answers too — that is what lets the converter decide, before converting,
        // whether a density has to be supplied.
        registry
            .register(CustomUnit::multiplicative("hogshead", Dimension::Volume, 238.0))
            .expect("registration");
        assert_eq!(registry.dimension_of("HOGSHEAD"), Some(Dimension::Volume));
    }

    #[test]
    fn a_barrel_is_forty_two_gallons_and_the_defined_number_of_litres() {
        // 42 US gallons IS the definition of an oil barrel, so this direction is exact.
        assert_eq!(
            convert_volume(1.0, VolumeUnit::Barrels, VolumeUnit::Gallons),
            42.0
        );

        // The litre figure is DERIVED from the NIST gallon (42 x 3.785411784 = 158.987294928) and
        // never typed as 158.9873 — a typed constant would make `bbl -> L` and `bbl -> gal -> L`
        // disagree with each other, which is the whole point of one base unit.
        let litres = convert_volume(1.0, VolumeUnit::Barrels, VolumeUnit::Litres);
        assert!(close(litres, 158.987_294_928), "1 bbl = {litres} L");

        // The four-decimal figure the trade prints is honoured as a checked claim, not as a
        // constant.
        assert!(
            (litres - 158.9873).abs() < 1e-4,
            "1 bbl is not the published 158.9873 L: {litres}"
        );
    }

    #[test]
    fn a_gallon_is_the_defined_number_of_litres() {
        assert_eq!(
            convert_volume(1.0, VolumeUnit::Gallons, VolumeUnit::Litres),
            3.785_411_784
        );
        // The reverse direction is a division by that same constant, not a second typed pair.
        assert!(close(
            convert_volume(3.785_411_784, VolumeUnit::Litres, VolumeUnit::Gallons),
            1.0
        ));
    }

    #[test]
    fn volume_conversions_are_reversible() {
        let units = [VolumeUnit::Barrels, VolumeUnit::Gallons, VolumeUnit::Litres];
        for from in units {
            for to in units {
                if from == to {
                    // The identity is exact by construction, not a multiply-and-divide that merely
                    // happens to round back to where it started.
                    assert_eq!(convert_volume(1234.5678, from, to), 1234.5678);
                    continue;
                }
                for value in [1.0, 7.0, 260.0, 1234.5678] {
                    let back = convert_volume(convert_volume(value, from, to), to, from);
                    assert!(
                        close(back, value),
                        "{from:?} -> {to:?} -> {from:?} turned {value} into {back}"
                    );
                }
            }
        }
    }

    #[test]
    fn a_pound_is_the_defined_fraction_of_a_metric_ton() {
        // Exact by definition: the international avoirdupois pound over the tonne.
        assert!(close(
            convert_weight(1.0, WeightUnit::Pounds, WeightUnit::MetricTons),
            0.000_453_592_37
        ));
        assert!(close(
            convert_weight(1.0, WeightUnit::MetricTons, WeightUnit::Pounds),
            2204.622_621_848_776
        ));

        // A US short ton is NOT a metric ton: 2000 lb is 0.90718474 t, not 1 t.  Reporting a mass in
        // the wrong ton is off by nearly 10 %, which is why the two are never conflated here.
        assert!(close(
            convert_weight(2000.0, WeightUnit::Pounds, WeightUnit::MetricTons),
            0.907_184_74
        ));
    }

    #[test]
    fn weight_conversions_are_reversible() {
        let units = [WeightUnit::Pounds, WeightUnit::MetricTons];
        for from in units {
            for to in units {
                if from == to {
                    assert_eq!(convert_weight(500.0, from, to), 500.0);
                    continue;
                }
                for value in [1.0, 2000.0, 113_914.71] {
                    let back = convert_weight(convert_weight(value, from, to), to, from);
                    assert!(
                        close(back, value),
                        "{from:?} -> {to:?} -> {from:?} turned {value} into {back}"
                    );
                }
            }
        }
    }

    #[test]
    fn ppg_is_sg_times_the_field_constant() {
        assert!(close(ppg_from_sg(1.0).expect("water"), 8.3454));
        assert!(close(ppg_from_sg(1.25).expect("a heavy brine"), 10.43175));
        assert!(close(ppg_from_sg(0.8).expect("a light solvent"), 6.67632));

        // The direction a hydrometer reading needs.
        assert!(close(sg_from_ppg(8.3454).expect("water"), 1.0));
        assert!(close(sg_from_ppg(10.43175).expect("a heavy brine"), 1.25));

        // The two are inverses, so a reading converted and converted back is the reading.
        for sg in [0.8, 1.0, 1.25, 1.5] {
            let reading = ppg_from_sg(sg).expect("a valid density");
            let back = sg_from_ppg(reading).expect("a valid reading");
            assert!(close(back, sg), "SG {sg} came back as {back}");
        }
    }

    #[test]
    fn api_gravity_and_specific_gravity_are_inverses() {
        // Water is API 10 by definition of the scale, so this anchor has to hold exactly.
        assert!(close(api_from_sg(1.0).expect("water"), 10.0));
        assert!(close(sg_from_api(10.0).expect("water"), 1.0));

        // A heavier liquid reads below 10, a lighter one above it — the sign the field relies on.
        assert!(api_from_sg(1.25).expect("a heavy brine") < 10.0);
        assert!(api_from_sg(0.8).expect("a light solvent") > 10.0);

        for sg in [0.7, 0.8, 1.0, 1.076, 1.25, 1.5] {
            let api = api_from_sg(sg).expect("a valid density");
            let back = sg_from_api(api).expect("a valid API gravity");
            assert!(close(back, sg), "SG {sg} came back as {back}");
        }
    }

    #[test]
    fn two_hundred_and_sixty_barrels_of_sg_1_25_weigh_the_expected_mass() {
        // 260 bbl x 42 gal/bbl = 10,920 gal; x 1.25 x 8.3454 lb/gal = 113,914.71 lb.
        let pounds = weight_pounds(260.0, 1.25).expect("a valid density");
        assert!(close(pounds, 113_914.71), "260 bbl at SG 1.25 weighed {pounds} lb");

        // 113,914.71 lb x 0.45359237 kg/lb = 51,670.84 kg = 51.67084 t.
        let tons = convert_weight(pounds, WeightUnit::Pounds, WeightUnit::MetricTons);
        assert!(close(tons, 51.670_843_286_762_7), "in metric tons: {tons}");
    }

    #[test]
    fn the_weight_and_volume_formulas_are_inverses() {
        // The pair a load sheet uses: a dip gives barrels, the paperwork gives pounds, and the two
        // have to agree in both directions or a tank reads as over- or under-filled.
        let pounds = weight_pounds(260.0, 1.25).expect("a valid density");
        let back = volume_barrels(pounds, 1.25).expect("a valid density");
        assert!(close(back, 260.0), "260 bbl came back as {back} bbl");
    }

    #[test]
    fn a_multi_tank_rollup_sums_each_tanks_own_density() {
        // Two tanks, two different liquids: 260 bbl of SG 1.25 and 120 bbl of SG 0.85.
        //
        // This test earns its place because it FAILS if anyone "simplifies" a roll-up to a single
        // averaged density.  Mass is linear in specific gravity, so only a mean weighted by VOLUME
        // reproduces the total — and the obvious unweighted mean of the two densities does not.
        let heavy = weight_pounds(260.0, 1.25).expect("a valid density");
        let light = weight_pounds(120.0, 0.85).expect("a valid density");
        let total = heavy + light;

        assert!(close(total, 149_666.403_6), "the roll-up weighed {total} lb");
        assert!(close(
            convert_weight(total, WeightUnit::Pounds, WeightUnit::MetricTons),
            67.887_538_718_300_53
        ));
    }

    #[test]
    fn a_density_that_cannot_describe_a_liquid_is_refused() {
        // Rule 8 / Rule 12: an absent or impossible density must never become "nothing stored".
        for impossible in [0.0, -1.25, f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            for refusal in [
                weight_pounds(260.0, impossible),
                volume_barrels(1000.0, impossible),
                ppg_from_sg(impossible),
                sg_from_ppg(impossible),
                api_from_sg(impossible),
            ] {
                let err = refusal.expect_err("an impossible density must be refused");
                assert!(
                    err.contains("positive number"),
                    "the refusal must say why: {err}"
                );
            }
        }

        // A negative volume or weight is refused...
        assert!(weight_pounds(-1.0, 1.25).is_err());
        assert!(volume_barrels(-1.0, 1.25).is_err());

        // ...while an EMPTY tank is a real measurement, and honestly weighs nothing.
        assert_eq!(weight_pounds(0.0, 1.25).expect("an empty tank"), 0.0);
        assert_eq!(volume_barrels(0.0, 1.25).expect("nothing to carry"), 0.0);
    }

    #[test]
    fn an_api_gravity_that_cannot_describe_a_liquid_is_refused() {
        // The scale's floor is where the density would be infinite, and the guard sits on the
        // denominator rather than on a plausible range.
        for impossible in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            let err = sg_from_api(impossible).expect_err("a non-finite API gravity must be refused");
            assert!(err.contains("finite number"), "the refusal must say why: {err}");
        }
        for at_or_below_zero_density in [-131.5, -131.6, -500.0] {
            let err = sg_from_api(at_or_below_zero_density)
                .expect_err("an API gravity past the floor must be refused");
            assert!(err.contains("greater than -131.5"), "the refusal must say why: {err}");
        }

        // Just above the floor is a real (if absurd) density, and it is answered rather than refused.
        assert!(sg_from_api(-131.4).expect("a density, however large").is_finite());
    }

    #[test]
    fn the_catalogue_covers_every_dimension_with_a_plausible_number_of_units() {
        assert!(
            (180..=220).contains(&catalog().len()),
            "the catalogue carries {} units, outside the 180..=220 band",
            catalog().len()
        );

        for dimension in EVERY_DIMENSION {
            assert!(!units_of(dimension).is_empty(), "{dimension} has no units");
        }

        // Every id is unique: an id is what a refusal names and what a caller stores.
        let mut ids: Vec<&str> = catalog().iter().map(|unit| unit.id).collect();
        ids.sort_unstable();
        let mut unique = ids.clone();
        unique.dedup();
        assert_eq!(ids, unique, "two catalogue units share an id");

        // Every factor and offset is a real number, and every factor is positive — a zero factor
        // would divide a conversion into an infinity.
        for unit in catalog() {
            assert!(
                unit.factor.is_finite() && unit.factor > 0.0,
                "{} has an impossible scale factor: {}",
                unit.id,
                unit.factor
            );
            assert!(unit.offset.is_finite(), "{} has an impossible offset", unit.id);
        }
    }

    #[test]
    fn every_name_reaches_exactly_the_unit_that_claims_it() {
        // The invariant that makes a case-insensitive resolver safe: no two units may answer to one
        // spelling.  If two did, the earlier row would silently win and the later row's own name
        // would resolve to a different unit — which is exactly what this asserts cannot happen.
        for unit in catalog() {
            assert_eq!(
                find_unit(unit.id).map(|found| found.id),
                Some(unit.id),
                "{} does not resolve to itself",
                unit.id
            );
            for name in unit.names() {
                let found = find_unit(name)
                    .unwrap_or_else(|| panic!("{name} (a name of {}) resolves to nothing", unit.id));
                assert_eq!(
                    found.id, unit.id,
                    "{name} resolves to {} instead of {}",
                    found.id, unit.id
                );
            }
        }
    }

    #[test]
    fn every_unit_is_its_own_identity_across_the_whole_catalogue() {
        // An identity conversion is a short-circuit, so it must return the value untouched — not a
        // multiply-and-divide that merely happens to round back.
        for unit in catalog() {
            assert_eq!(
                converted(1234.5678, unit.id, unit.id),
                1234.5678,
                "{} is not its own identity",
                unit.id
            );
        }
    }

    #[test]
    fn every_pair_within_a_dimension_round_trips() {
        for dimension in EVERY_DIMENSION {
            let units = units_of(dimension);
            for from in &units {
                for to in &units {
                    if from.id == to.id {
                        continue;
                    }
                    for value in [1.0, 7.5, 260.0] {
                        let there = converted(value, from.id, to.id);
                        let back = converted(there, to.id, from.id);
                        assert!(
                            close(back, value),
                            "{} -> {} -> {} turned {value} into {back}",
                            from.id,
                            to.id,
                            from.id
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn volume_factors_match_their_definitions() {
        assert!(close(converted(1.0, "gal", "l"), LITRES_PER_GALLON));
        assert!(close(converted(1.0, "bbl", "gal"), 42.0));
        assert!(close(converted(1.0, "bbl", "l"), 158.987_294_928));
        assert!(close(converted(1.0, "m³", "l"), 1000.0));
        assert!(close(converted(1.0, "ft³", "l"), 28.316_846_592));
        assert!(close(converted(1.0, "in³", "cm³"), 16.387_064));
        assert!(close(converted(1.0, "imp gal", "l"), 4.546_09));
        assert!(close(converted(1.0, "acre·ft", "l"), 1_233_481.837_547_52));
        // The US sub-units are exact fractions OF the gallon, so these ratios are whole numbers.
        assert!(close(converted(1.0, "gal", "qt"), 4.0));
        assert!(close(converted(1.0, "cup", "fl oz"), 8.0));
        assert!(close(converted(1.0, "tbsp", "tsp"), 3.0));
        // And `ML` really is a megalitre, not the `mL` the case-insensitive pass would have found.
        assert!(close(converted(1.0, "ML", "m³"), 1000.0));
    }

    #[test]
    fn mass_factors_match_their_definitions() {
        assert_eq!(converted(1.0, "lb", "kg"), KILOGRAMS_PER_POUND);
        assert!(close(converted(1.0, "oz", "g"), 28.349_523_125));
        assert!(close(converted(1.0, "short ton", "kg"), 907.184_74));
        assert!(close(converted(1.0, "long ton", "kg"), 1016.046_908_8));
        assert!(close(converted(1.0, "t", "kg"), 1000.0));
        assert!(close(converted(1.0, "stone", "lb"), 14.0));
        assert!(close(converted(1.0, "grain", "mg"), 64.798_91));
        assert!(close(converted(1.0, "slug", "kg"), 14.593_902_937_206_3));
        assert!(close(converted(1.0, "carat", "mg"), 200.0));
        assert!(close(converted(1.0, "cwt", "lb"), 100.0));
        // A short ton and a long ton are different units; conflating them loses 2 %.
        assert!(converted(1.0, "short ton", "lb") < converted(1.0, "long ton", "lb"));
    }

    #[test]
    fn length_and_area_factors_match_their_definitions() {
        assert!(close(converted(1.0, "in", "cm"), 2.54));
        assert!(close(converted(1.0, "ft", "m"), 0.304_8));
        assert!(close(converted(1.0, "mi", "km"), 1.609_344));
        assert!(close(converted(1.0, "nmi", "m"), 1852.0));
        assert!(close(converted(1.0, "fathom", "ft"), 6.0));
        assert!(close(converted(1.0, "furlong", "m"), 201.168));
        assert!(close(converted(1.0, "mil", "in"), 0.001));
        assert!(close(converted(1.0, "Å", "m"), 1e-10));

        // An acre is 4840 square yards by definition, which is where every other area follows from.
        assert!(close(converted(1.0, "acre", "yd²"), 4840.0));
        assert!(close(converted(1.0, "acre", "m²"), 4046.856_422_4));
        assert!(close(converted(1.0, "ha", "m²"), 10_000.0));
        assert!(close(converted(1.0, "ft²", "in²"), 144.0));
        assert!(close(converted(1.0, "mi²", "acre"), 640.0));
    }

    #[test]
    fn pressure_factors_match_their_definitions() {
        assert_eq!(converted(1.0, "atm", "pa"), PASCALS_PER_ATMOSPHERE);
        assert_eq!(converted(1.0, "bar", "pa"), 100_000.0);
        assert!(close(converted(1.0, "psi", "pa"), 6894.757_293_168_361));
        assert!(close(converted(1.0, "psi", "psf"), 144.0));
        assert!(close(converted(1.0, "atm", "torr"), 760.0));
        assert!(close(converted(1.0, "mbar", "hPa"), 1.0));
        assert!(close(converted(1.0, "mmH2O", "pa"), 9.806_65));
        assert!(close(converted(1.0, "ftH2O", "inH2O"), 12.0));
        assert!(close(converted(1.0, "inHg", "pa"), 3386.389));
        assert!(close(converted(1.0, "at", "pa"), 98_066.5));

        // A torr is NOT the conventional millimetre of mercury: the two differ in the fifth
        // decimal, and a lab sheet that records four of them can tell them apart.
        let gap = converted(1.0, "mmHg", "torr");
        assert!(gap > 1.0 && !close(gap, 1.0), "mmHg and torr must differ, got {gap}");
    }

    #[test]
    fn temperature_is_affine_and_its_anchors_hold() {
        assert!(close(converted(0.0, "°C", "°F"), 32.0));
        assert!(close(converted(100.0, "°C", "°F"), 212.0));
        assert!(close(converted(-40.0, "°C", "°F"), -40.0));
        assert!(close(converted(0.0, "°C", "K"), 273.15));
        assert!(close(converted(273.15, "K", "°C"), 0.0));
        assert!(close(converted(0.0, "K", "°R"), 0.0));
        assert!(close(converted(-459.67, "°F", "K"), 0.0));
        // Fahrenheit and Rankine differ only in their zero, so a step of one degree is one degree.
        assert!(close(converted(100.0, "°F", "°R"), 559.67));
        assert!(close(converted(1.0, "°C", "°R"), 493.47));

        // Absolute zero is a measurement, and so is -40 °C: neither may be refused as "negative".
        assert!(close(converted(-273.15, "°C", "K"), 0.0));
        for value in [-40.0, 0.0, 21.5, 100.0] {
            for from in ["°C", "°F", "K", "°R"] {
                for to in ["°C", "°F", "K", "°R"] {
                    let back = converted(converted(value, from, to), to, from);
                    assert!(close(back, value), "{value} {from} -> {to} -> {from} = {back}");
                }
            }
        }
    }

    #[test]
    fn speed_and_flow_factors_match_their_definitions() {
        assert!(close(converted(1.0, "knot", "km/h"), 1.852));
        assert!(close(converted(1.0, "mph", "km/h"), 1.609_344));
        assert!(close(converted(1.0, "m/s", "km/h"), 3.6));
        assert!(close(converted(1.0, "ft/s", "m/s"), METRES_PER_FOOT));
        assert!(close(converted(1.0, "ft/s", "ft/min"), 60.0));

        assert!(close(converted(1.0, "gpm", "l/min"), LITRES_PER_GALLON));
        assert!(close(converted(1.0, "m³/h", "l/s"), 1.0 / 3.6));
        assert!(close(converted(1.0, "cfm", "l/s"), 0.471_947_443_2));
        assert!(close(converted(1.0, "cfs", "cfm"), 60.0));
        assert!(close(converted(1.0, "gpm", "gpd"), 1440.0));
        assert!(close(converted(1.0, "bbl/d", "gpd"), 42.0));

        assert!(close(converted(1.0, "t/h", "kg/h"), 1000.0));
        assert!(close(converted(1.0, "lb/s", "lb/h"), 3600.0));
        assert!(close(converted(1.0, "kg/s", "kg/h"), 3600.0));
        assert!(close(converted(1.0, "t/h", "t/d"), 24.0));

        // `kN` is a force; `kn` is the speed above.  Mixing them is a REFUSAL, not a wrong number.
        assert!(convert(1.0, "kN", "km/h").is_err());
    }

    #[test]
    fn energy_and_power_factors_match_their_definitions() {
        assert_eq!(converted(1.0, "kWh", "j"), 3_600_000.0);
        assert_eq!(converted(1.0, "btu", "j"), JOULES_PER_BTU);
        assert_eq!(converted(1.0, "hp", "w"), WATTS_PER_MECHANICAL_HORSEPOWER);
        assert_eq!(converted(1.0, "PS", "w"), WATTS_PER_METRIC_HORSEPOWER);
        assert!(close(converted(1.0, "cal", "j"), 4.184));
        assert!(close(converted(1.0, "kcal", "cal"), 1000.0));
        assert!(close(converted(1.0, "ft·lbf", "j"), 1.355_817_948_331_400_4));
        assert!(close(converted(1.0, "ton of refrigeration", "btu/h"), 12_000.0));
        assert!(close(converted(1.0, "MMBTU", "btu"), 1_000_000.0));
        assert_eq!(converted(1.0, "therm", "j"), 105_480_400.0);

        // An hourly rate of one BTU is the same number of watts that one BTU is watt-hours of
        // energy: the rate row and the energy row have to agree, not merely each look plausible.
        assert!(close(converted(1.0, "btu/h", "w"), converted(1.0, "btu", "wh")));
        assert!(close(converted(1.0, "kcal/h", "w"), converted(1.0, "kcal", "wh")));
        // A mechanical horsepower is the larger unit, so more metric horsepower go into one.
        assert!(converted(1.0, "hp", "PS") > 1.0);
    }

    #[test]
    fn force_factors_match_their_definitions() {
        assert_eq!(converted(1.0, "lbf", "n"), NEWTONS_PER_POUND_FORCE);
        assert_eq!(converted(1.0, "kgf", "n"), STANDARD_GRAVITY);
        assert!(close(converted(1.0, "kip", "lbf"), 1000.0));
        assert!(close(converted(1.0, "tf", "kgf"), 1000.0));
        assert!(close(converted(1.0, "dyn", "n"), 1e-5));
        assert!(close(converted(1.0, "ozf", "lbf"), 1.0 / 16.0));
        // A poundal is the force that gives one pound one foot per second squared.
        assert!(close(converted(1.0, "pdl", "n"), 0.138_254_954_376));
    }

    #[test]
    fn time_and_angle_factors_match_their_definitions() {
        assert!(close(converted(1.0, "h", "min"), 60.0));
        assert!(close(converted(1.0, "day", "h"), 24.0));
        assert!(close(converted(1.0, "week", "day"), 7.0));
        assert!(close(converted(1.0, "year", "day"), DAYS_PER_JULIAN_YEAR));
        assert!(close(converted(1.0, "year", "s"), 31_557_600.0));
        assert!(close(converted(1.0, "rev", "deg"), 360.0));
        assert!(close(converted(180.0, "deg", "rad"), std::f64::consts::PI));
        assert!(close(converted(1.0, "deg", "arcmin"), 60.0));
        assert!(close(converted(1.0, "arcmin", "arcsec"), 60.0));
        assert!(close(converted(1.0, "grad", "deg"), 0.9));
    }

    #[test]
    fn ratio_and_concentration_factors_match_their_definitions() {
        assert!(close(converted(1.0, "%", "ppm"), 10_000.0));
        assert!(close(converted(1.0, "ppm", "ppb"), 1000.0));
        assert!(close(converted(1.0, "ppb", "ppt"), 1000.0));
        assert!(close(converted(100.0, "%", "ratio"), 1.0));

        assert!(close(converted(1.0, "g/L", "mg/L"), 1000.0));
        assert!(close(converted(1.0, "g/cm³", "kg/m³"), 1000.0));
        // lb/ft³ and lb/gal are a pound over a volume — checked by composing the volume rows rather
        // than by typing a decimal nobody can verify by eye.
        assert!(close(
            converted(1.0, "lb/gal", "kg/m³"),
            converted(1.0, "lb", "kg") / converted(1.0, "gal", "m³")
        ));
        assert!(close(
            converted(1.0, "lb/ft³", "kg/m³"),
            converted(1.0, "lb", "kg") / converted(1.0, "ft³", "m³")
        ));

        // Water at 1 kg/L is this many lb/gal — and the field's `PPG_PER_SG` is its four-decimal
        // rounding, not a second definition of the same quantity.
        let water_ppg = converted(1.0, "kg/L", "lb/gal");
        assert!((water_ppg - PPG_PER_SG).abs() < 0.001, "water reads {water_ppg} lb/gal");
        assert!(water_ppg > PPG_PER_SG, "the exact figure rounds down to the field constant");
    }

    #[test]
    fn a_spelling_resolves_through_case_separators_and_plurals() {
        for spelling in ["gal", "gals", "GAL", "Gals", "gallon", "GALLONS", "us_gal", "US gal", "usgal"] {
            assert!(
                close(converted(1.0, spelling, "l"), LITRES_PER_GALLON),
                "{spelling} did not resolve to the US gallon"
            );
        }
        for spelling in ["lb", "lbs", "LB", "pound", "POUNDS"] {
            assert!(
                close(converted(1.0, spelling, "kg"), KILOGRAMS_PER_POUND),
                "{spelling} did not resolve to the pound"
            );
        }
        for spelling in ["bbl", "barrels", "BBL", "Barrel"] {
            assert!(
                close(converted(1.0, spelling, "l"), LITRES_PER_BARREL),
                "{spelling} did not resolve to the barrel"
            );
        }
        for spelling in ["°C", "celsius", "degc", "Centigrade"] {
            assert_eq!(converted(0.0, spelling, "K"), 273.15, "{spelling}");
        }
        for spelling in ["µm", "um", "micron", "Micrometres"] {
            assert!(
                close(converted(1.0, spelling, "m"), 0.000_001),
                "{spelling} did not resolve to the micrometre"
            );
        }
        for spelling in ["fl oz", "floz", "fl_oz", "FL OZ"] {
            assert!(
                close(converted(1.0, spelling, "l"), LITRES_PER_GALLON / 128.0),
                "{spelling} did not resolve to the US fluid ounce"
            );
        }
        for spelling in ["sq ft", "sqft", "ft²"] {
            assert!(
                close(converted(1.0, spelling, "m²"), 0.092_903_04),
                "{spelling} did not resolve to the square foot"
            );
        }
    }

    #[test]
    fn two_units_differing_only_in_case_stay_apart() {
        // `mL` is a millilitre and `ML` a megalitre.  A resolver that folded case only would answer
        // one of them a thousand million times wrong, which is why the exact pass comes first.
        assert!(close(converted(1.0, "mL", "l"), 0.001));
        assert!(close(converted(1.0, "ML", "l"), 1_000_000.0));

        // `kn` is a knot (a speed) and `kN` a kilonewton (a force).
        assert_eq!(find_unit("kn").map(|unit| unit.id), Some("knot"));
        assert_eq!(find_unit("kN").map(|unit| unit.id), Some("kilonewton"));

        // The case-insensitive fallback still answers a spelling nobody typed exactly, with the
        // first row that claims it.
        assert_eq!(find_unit("kn").map(|unit| unit.dimension), Some(Dimension::Speed));
        assert_eq!(find_unit("KN").map(|unit| unit.dimension), Some(Dimension::Speed));
    }

    #[test]
    fn an_unknown_unit_is_refused_and_named() {
        for nonsense in ["", "   ", "furlongs per fortnight", "smoot", "°"] {
            let err = convert(1.0, nonsense, "m").expect_err("an unknown unit must be refused");
            assert!(err.contains("unknown unit"), "{nonsense:?}: {err}");
            let err = convert(1.0, "m", nonsense).expect_err("an unknown unit must be refused");
            assert!(err.contains("unknown unit"), "{nonsense:?}: {err}");
        }
        assert!(find_unit("smoot").is_none());
        assert!(find_unit("").is_none());
    }

    #[test]
    fn a_cross_dimension_conversion_is_refused_with_both_dimensions() {
        for (from, to) in [("gal", "lb"), ("kg", "m"), ("bar", "degC"), ("L/min", "L")] {
            let err = convert(1.0, from, to).expect_err("a cross-dimension request must be refused");
            assert!(err.contains("different dimensions"), "{from} -> {to}: {err}");
        }

        // The two that matter most: a ratio is dimensionless and a mass concentration is kg/m³, so
        // `ppm -> mg/L` would need a density this module refuses to assume.
        assert!(convert(1.0, "ppm", "mg/L").is_err());
        assert!(convert(1.0, "mg/L", "%").is_err());
        // And a rate is not a quantity, however alike the two names look.
        assert!(convert(1.0, "kWh", "kW").is_err());
        assert!(convert(1.0, "m³/h", "m³").is_err());
    }

    #[test]
    fn a_non_finite_quantity_is_refused_rather_than_propagated() {
        for impossible in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            let err =
                convert(impossible, "gal", "l").expect_err("a non-finite quantity must be refused");
            assert!(err.contains("finite number"), "{err}");
        }

        // The legacy pair stays total, as documented — that is the difference between the two APIs.
        assert!(!convert_volume(f64::NAN, VolumeUnit::Gallons, VolumeUnit::Litres).is_finite());

        // A negative quantity is NOT a fault: sub-zero temperatures and negative deltas are real.
        assert!(close(converted(-40.0, "°C", "°F"), -40.0));
        assert!(converted(-500.0, "gal", "l") < 0.0);
    }

    #[test]
    fn an_empty_registry_converts_exactly_like_the_catalogue() {
        let registry = UnitRegistry::new();
        assert!(registry.custom_units().is_empty());

        for (value, from, to) in [(1.0, "gal", "l"), (260.0, "bbl", "m³"), (0.0, "°C", "°F")] {
            assert_eq!(
                registry.convert(value, from, to).expect("a catalogued conversion"),
                converted(value, from, to),
                "the overlay changed a catalogued conversion"
            );
        }
    }

    #[test]
    fn a_custom_unit_registers_and_converts_alongside_the_catalogue() {
        let mut registry = UnitRegistry::new();
        // A 200-litre drum, spelled the way a caller's own configuration would spell it.
        registry
            .register(
                CustomUnit::multiplicative("drum", Dimension::Volume, 200.0)
                    .with_symbol("drum")
                    .with_aliases(&["drums"]),
            )
            .expect("a valid custom unit");

        assert_eq!(registry.custom_units().len(), 1);
        // Custom -> catalogued, catalogued -> custom, and by the caller's own plural.
        assert!(close(registry.convert(1.0, "drum", "l").expect("drum"), 200.0));
        assert!(close(
            registry.convert(1.0, "gal", "drum").expect("drum"),
            LITRES_PER_GALLON / 200.0
        ));
        assert!(close(registry.convert(2.0, "drums", "l").expect("drums"), 400.0));
        // The registry's spelling pass is the catalogue's: case and separators do not matter.
        assert!(close(registry.convert(1.0, "DRUM", "l").expect("DRUM"), 200.0));

        // The shared catalogue is untouched by the overlay, and vice versa.
        assert!(find_unit("drum").is_none());
        // A cross-dimension request is refused here exactly as it is there.
        assert!(registry.convert(1.0, "drum", "kg").is_err());
        // An unknown spelling is refused too.
        assert!(registry.convert(1.0, "keg", "l").is_err());
    }

    #[test]
    fn a_custom_affine_unit_converts_and_round_trips() {
        let mut registry = UnitRegistry::new();
        // A gauge pressure: one bar above the atmosphere is 202,650 Pa absolute.
        registry
            .register(CustomUnit::affine(
                "barg",
                Dimension::Pressure,
                100_000.0,
                PASCALS_PER_ATMOSPHERE,
            ))
            .expect("a valid affine custom unit");

        assert!(close(
            registry.convert(1.0, "barg", "pa").expect("barg"),
            PASCALS_PER_ATMOSPHERE + 100_000.0
        ));
        assert!(close(registry.convert(0.0, "barg", "atm").expect("barg"), 1.0));
        assert!(close(registry.convert(1.0, "atm", "barg").expect("barg"), 0.0));

        // An affine unit round-trips through a catalogued one, which is the property a gauge needs.
        let there = registry.convert(2.5, "barg", "psi").expect("barg");
        let back = registry.convert(there, "psi", "barg").expect("psi");
        assert!(close(back, 2.5), "2.5 barg came back as {back}");
    }

    #[test]
    fn a_custom_unit_may_not_shadow_a_catalogue_row_or_another_custom_unit() {
        let mut registry = UnitRegistry::new();

        // A "gallon" that meant something else would silently change what an existing string means.
        let err = registry
            .register(CustomUnit::multiplicative("gallon", Dimension::Volume, 4.0))
            .expect_err("shadowing a catalogued name must be refused");
        assert!(err.contains("already names"), "{err}");

        // The same for a case variant, for a catalogue ALIAS, and for a printed symbol.
        assert!(registry.register(CustomUnit::multiplicative("GAL", Dimension::Volume, 4.0)).is_err());
        assert!(registry.register(CustomUnit::multiplicative("gals", Dimension::Volume, 4.0)).is_err());
        assert!(registry
            .register(CustomUnit::multiplicative("something", Dimension::Volume, 1.0).with_symbol("bbl"))
            .is_err());

        registry
            .register(
                CustomUnit::multiplicative("drum", Dimension::Volume, 200.0).with_aliases(&["drums"]),
            )
            .expect("a fresh name");

        // A second custom unit may not take a spelling the first one holds.
        let err = registry
            .register(CustomUnit::multiplicative("drums", Dimension::Volume, 200.0))
            .expect_err("a duplicate custom name must be refused");
        assert!(err.contains("already names"), "{err}");
        assert_eq!(registry.custom_units().len(), 1);
    }

    #[test]
    fn an_impossible_custom_definition_is_refused() {
        let mut registry = UnitRegistry::new();

        for factor in [0.0, -1.0, f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            let err = registry
                .register(CustomUnit::multiplicative("broken", Dimension::Volume, factor))
                .expect_err("an impossible scale factor must be refused");
            assert!(err.contains("positive finite scale factor"), "{err}");
        }
        for offset in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            let err = registry
                .register(CustomUnit::affine("broken", Dimension::Pressure, 1.0, offset))
                .expect_err("an impossible offset must be refused");
            assert!(err.contains("finite offset"), "{err}");
        }
        let err = registry
            .register(CustomUnit::multiplicative("   ", Dimension::Volume, 1.0))
            .expect_err("a blank name must be refused");
        assert!(err.contains("non-empty name"), "{err}");

        // Not one of those refusals may have left a unit behind.
        assert!(registry.custom_units().is_empty());
    }

    #[test]
    fn a_registry_is_per_caller_so_two_overlays_do_not_collide() {
        let mut first = UnitRegistry::new();
        let mut second = UnitRegistry::new();

        // The SAME name with different factors in two independent registries: this is what a
        // per-caller overlay is for, and why the catalogue itself never grows at runtime.
        first
            .register(CustomUnit::multiplicative("crate", Dimension::Volume, 50.0))
            .expect("the first caller's crate");
        second
            .register(CustomUnit::multiplicative("crate", Dimension::Volume, 25.0))
            .expect("the second caller's crate");

        assert!(close(first.convert(1.0, "crate", "l").expect("crate"), 50.0));
        assert!(close(second.convert(1.0, "crate", "l").expect("crate"), 25.0));
        assert!(find_unit("crate").is_none());
    }
}
