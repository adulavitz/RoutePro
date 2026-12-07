// src-tauri/src/units.rs
// Exact unit conversion and fluid math: barrels, US gallons and litres; pounds and metric tons;
// specific gravity and pounds per gallon.
//
// This module is PURE ARITHMETIC — no I/O, no database, no IPC, no logging, and no dependency
// beyond `f64`.  A computation that cannot be performed returns a described `Err` for the caller to
// record (Rule 8); the module itself never panics and never fabricates a number.
//
// Three decisions are load-bearing:
//
//   * **One base unit per family is what makes a conversion reversible.**  Every volume conversion
//     goes `from -> litres -> to` and every weight conversion `from -> kilograms -> to`, so the
//     inverse is a DIVISION BY THE SAME CONSTANT rather than a second, separately typed pair that
//     could disagree with the first.  A same-unit conversion short-circuits, so the identity is
//     exact instead of a multiply-and-divide that merely rounds back.
//
//   * **The constants are exact definitions, except where the field convention is the point.**
//     `3.785_411_784` L/gal and `0.453_592_37` kg/lb are exact by definition (NIST; international
//     avoirdupois), and `LITRES_PER_BARREL` is DERIVED from the gallon rather than typed as the
//     rounded `158.9873` — a typed figure would make `bbl -> L` and `bbl -> gal -> L` disagree.
//     `8.3454` lb/gal is NOT an exact definition: it is the oilfield's specific-gravity convention
//     (a US gallon of water at 60 °F), it is what every tank gauge and load sheet assumes, and it is
//     deliberately kept at the four decimals the trade uses.  Do not "correct" it to 8.34, nor to a
//     laboratory density, without changing every figure derived from it.
//
//   * **A density that cannot describe a liquid is REFUSED, never rounded into a zero.**  A stored
//     density is nullable (nobody has measured it yet), and a caller that treats an absent density
//     as `0.0` would compute "nothing here" out of a missing measurement — the most dangerous answer
//     a quantity figure can give.  The SG-dependent functions therefore return `Result<f64, String>`
//     and name the offending value, the same refusal shape a lookup module uses.
//
//   * **The quantities are plain `f64`, and the two arguments of a fluid-math call are
//     positionally interchangeable.**  `weight_pounds(260.0, 1.25)` is right; `weight_pounds(1.25,
//     260.0)` compiles and answers with a confident, wrong mass.  Newtypes (`Barrels(f64)`,
//     `SpecificGravity(f64)`) are what would make that state unrepresentable, and they arrive with
//     the first real consumer rather than before it (Rule 12).  A plausible-RANGE check is
//     deliberately NOT used as a substitute: real liquids span roughly SG 0.6 to 2.5, so a range
//     test would refuse legitimate ones instead of catching a transposition.  Until then the
//     parameter names and the formula in each doc comment are the guard.
//
// The module-level `#![allow(dead_code)]` below is the condensed form of the convention
// `db.rs` and `local_host.rs` apply per item: this file ships AHEAD of its first consumer (a
// quantity read-out that offers a unit choice), and a function called only from this file's own
// tests does not satisfy the `dead_code` lint.  Remove the attribute — and then the per-item ones —
// as real call sites land.
#![allow(dead_code)]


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

/// A unit of volume.  `Barrels` is the oil barrel (42 US gallons) — never the wine or beer barrel.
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
#[allow(dead_code)]
pub enum WeightUnit {
    Pounds,
    MetricTons,
}

#[allow(dead_code)]
impl WeightUnit {
    /// Kilograms in one of this unit — the single base every weight conversion passes through.
    fn kilograms_per_unit(self) -> f64 {
        match self {
            Self::Pounds => KILOGRAMS_PER_POUND,
            Self::MetricTons => KILOGRAMS_PER_METRIC_TON,
        }
    }
}

/// Converts a volume between any two of the three supported units.
///
/// Both directions are served by this one implementation, so a caller cannot reach a "forward" and
/// a "reverse" formula that disagree with each other.
///
/// This conversion is TOTAL: any real number converts, a negative one included, because a scale
/// conversion faithfully carries whatever it is handed.  Validation belongs to the fluid-math
/// functions below, whose inputs come from operator entry and a nullable stored density — where a
/// bad value would become a fabricated quantity, not merely a wrong display.
///
/// Ships ahead of its first caller (a quantity read-out that offers a unit choice); see the module
/// header for why the `dead_code` allowance is deliberate.
pub fn convert_volume(value: f64, from: VolumeUnit, to: VolumeUnit) -> f64 {
    if from == to {
        return value;
    }
    value * from.litres_per_unit() / to.litres_per_unit()
}

/// Converts a mass between pounds and metric tons.  Total, for the reason [`convert_volume`] gives.
#[allow(dead_code)]
pub fn convert_weight(value: f64, from: WeightUnit, to: WeightUnit) -> f64 {
    if from == to {
        return value;
    }
    value * from.kilograms_per_unit() / to.kilograms_per_unit()
}

/// Pounds per US gallon for a specific gravity (`PPG = SG x 8.3454`).
#[allow(dead_code)]
pub fn ppg_from_sg(sg: f64) -> Result<f64, String> {
    Ok(positive(sg, "specific gravity")? * PPG_PER_SG)
}

/// The specific gravity a pounds-per-gallon reading implies (`SG = PPG / 8.3454`) — the direction a
/// technician reading a hydrometer actually needs.
#[allow(dead_code)]
pub fn sg_from_ppg(ppg: f64) -> Result<f64, String> {
    Ok(positive(ppg, "pounds per gallon")? / PPG_PER_SG)
}

/// The total mass in pounds of a volume of liquid at a given specific gravity:
/// `Volume (bbl) x 42 gal/bbl x SG x 8.3454 lb/gal`.
///
/// An empty tank honestly weighs nothing; a negative volume or an impossible density is refused
/// rather than returned as a number.
#[allow(dead_code)]
pub fn weight_pounds(volume_bbl: f64, sg: f64) -> Result<f64, String> {
    let volume = non_negative(volume_bbl, "volume in barrels")?;
    let sg = positive(sg, "specific gravity")?;
    Ok(volume * GALLONS_PER_BARREL * sg * PPG_PER_SG)
}

/// The volume in barrels that a given mass of liquid at a given specific gravity occupies — the
/// inverse of [`weight_pounds`], and the direction a load sheet asks the question in.
#[allow(dead_code)]
pub fn volume_barrels(weight_lb: f64, sg: f64) -> Result<f64, String> {
    let weight = non_negative(weight_lb, "weight in pounds")?;
    let sg = positive(sg, "specific gravity")?;
    Ok(weight / (GALLONS_PER_BARREL * sg * PPG_PER_SG))
}

/// A quantity that must be greater than zero to mean anything (a density, a weight per gallon).
///
/// `NaN` and infinity are refused with the value named: a non-finite density poisons every figure
/// derived from it, and does so silently.
#[allow(dead_code)]
fn positive(value: f64, what: &str) -> Result<f64, String> {
    if !value.is_finite() || value <= 0.0 {
        return Err(format!("{what} must be a positive number (got {value})"));
    }
    Ok(value)
}

/// A quantity that may honestly be zero (a volume, a weight) but never negative or non-finite.
#[allow(dead_code)]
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
}
