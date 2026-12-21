// src-tauri/src/chart_band.rs
// The usage band → zoom policy: which scale band a chart belongs to, the zoom range an offer of
// that band is made in, and the priority that resolves a stack of overlapping bands.
//
// Pure on purpose — no Tauri, no SQL, no filesystem — so the whole policy matrix runs under
// `cargo test --lib`.
//
// Why a compiled table and not the archive metadata: every pre-baked NOAA ENC archive declares
// `min_zoom = 0` (measured: three Gulf of Mexico cells, all `min_zoom 0`), so the header cannot
// say where a chart stops being the right chart. The zoom bands in the catalog's documentation are
// guidance, not header data. The policy therefore lives here — one table, one owner — and the
// inventory stores only the band a chart was installed as (V009).
//
// The one rule that keeps existing installs unchanged: `effective_min_zoom` only ever raises a
// floor the archive did NOT state (`min_zoom == 0`). An archive that already declares a floor
// (converted NOAA charts start at 9) keeps it exactly. A pre-baked archive gets the band's floor
// minus a one-zoom grace, so the band engages at the view that shows the cell with a margin.

/// One band's rule: the zoom range an offer of that band is made in, and its priority
/// (`0` = coarsest).  The band names match `chart_source_noaa::scale_band_for`, including its
/// British `harbour` spelling — one vocabulary for the catalog facets and the policy alike.
pub struct BandRule {
    pub band: &'static str,
    pub min_zoom: u8,
    pub max_zoom: u8,
    pub priority: u8,
}

/// The complete policy, coarsest first.  A band absent from this table has no rule and is never
/// matched by guesswork.
pub const BAND_POLICY: [BandRule; 6] = [
    BandRule { band: "overview", min_zoom: 5, max_zoom: 8, priority: 0 },
    BandRule { band: "general", min_zoom: 8, max_zoom: 10, priority: 1 },
    BandRule { band: "coastal", min_zoom: 10, max_zoom: 12, priority: 2 },
    BandRule { band: "approach", min_zoom: 12, max_zoom: 14, priority: 3 },
    BandRule { band: "harbour", min_zoom: 14, max_zoom: 16, priority: 4 },
    BandRule { band: "berthing", min_zoom: 16, max_zoom: 18, priority: 5 },
];

/// Highest zoom the policy names — the ceiling an offer of an unknown band is made up to.
pub const BAND_ZOOM_CEILING: u8 = 18;

/// How many zoom steps below a band's nominal floor a pre-baked chart still engages.
///
/// A whole-cell view of an approach cell lands at about z11–12 on a 1200 px canvas, so a hard
/// floor of 12 lets the chart engage only when it fills the screen edge to edge.  One step of
/// grace lets the band take over at the view that shows the cell with a margin.  It is applied
/// ONLY to an archive that stated no floor of its own (`header_min == 0`) — a converted NOAA
/// chart keeps its declared floor exactly.
pub const BAND_FLOOR_GRACE: u8 = 1;

/// Normalises a band name to the policy vocabulary: trimmed, lowercase, and the American `harbor`
/// spelling folded onto the `harbour` the NOAA adapter already stores.  An unrecognised value
/// becomes `""` (no band recorded) rather than a guess.
pub fn normalise_band(raw: &str) -> String {
    let lowered = raw.trim().to_ascii_lowercase();
    let folded = match lowered.as_str() {
        "harbor" => "harbour",
        other => other,
    };
    if rule_for(folded).is_some() {
        folded.to_string()
    } else {
        String::new()
    }
}

/// The rule for a band, when the policy names it.
pub fn rule_for(band: &str) -> Option<&'static BandRule> {
    BAND_POLICY.iter().find(|rule| rule.band == band)
}

/// The priority of a band (`0` coarsest … `5` finest), when the policy names it.
pub fn priority_for(band: &str) -> Option<u8> {
    rule_for(band).map(|rule| rule.priority)
}

/// The NOAA usage band number (1 overview … 6 berthing) as its name, or `""` for a number the
/// policy does not name.  Mirrors `scale_band_for` in `chart_source_noaa`.
pub fn band_name_from_number(number: u8) -> &'static str {
    match number {
        1 => "overview",
        2 => "general",
        3 => "coastal",
        4 => "approach",
        5 => "harbour",
        6 => "berthing",
        _ => "",
    }
}

/// The zoom floor a chart of `band` is offered from, applied to an archive that stated no floor.
///
/// A header floor other than `0` is a real, measured floor and is returned untouched — the policy
/// never narrows a range an archive declared.  A floor of `0` is "no floor stated", which is every
/// pre-baked archive; the policy then raises it to the band's `min_zoom` less
/// [`BAND_FLOOR_GRACE`], never above the archive's own ceiling (a band whose nominal floor sits
/// above the archive's max would otherwise make the archive unselectable at every zoom).
pub fn effective_min_zoom(band: &str, header_min: u8, header_max: u8) -> u8 {
    if header_min != 0 {
        return header_min;
    }
    match rule_for(band) {
        Some(rule) => rule
            .min_zoom
            .saturating_sub(BAND_FLOOR_GRACE)
            .min(header_max),
        None => header_min,
    }
}

/// The zoom range an offer of `band` is made in; an unnamed band is offered over the whole range
/// rather than a fabricated one.  The floor carries the same grace the installed chart does, so
/// the catalog line and the coverage row the operator reads agree.
pub fn offer_zoom_range(band: &str) -> (u8, u8) {
    match rule_for(band) {
        Some(rule) => (
            rule.min_zoom.saturating_sub(BAND_FLOOR_GRACE),
            rule.max_zoom,
        ),
        None => (0, BAND_ZOOM_CEILING),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn both_harbour_spellings_normalise_to_the_one_vocabulary() {
        assert_eq!(normalise_band("harbor"), "harbour");
        assert_eq!(normalise_band("HARBOR"), "harbour");
        assert_eq!(normalise_band("  Harbour  "), "harbour");
        assert_eq!(normalise_band("coastal"), "coastal");
    }

    #[test]
    fn an_unrecognised_band_is_empty_never_a_guess() {
        assert_eq!(normalise_band(""), "");
        assert_eq!(normalise_band("berth"), "");
        assert_eq!(normalise_band("s57-pmtiles"), "");
        assert!(rule_for("").is_none());
        assert!(priority_for("nope").is_none());
    }

    #[test]
    fn the_policy_names_every_band_once_in_priority_order() {
        let mut previous: Option<u8> = None;
        for (index, rule) in BAND_POLICY.iter().enumerate() {
            assert_eq!(rule.priority as usize, index, "priority follows the table order");
            assert!(rule.min_zoom <= rule.max_zoom, "{} has an inverted range", rule.band);
            assert!(rule.max_zoom <= BAND_ZOOM_CEILING);
            if let Some(previous) = previous {
                assert!(rule.min_zoom >= previous, "{} must not go coarser", rule.band);
            }
            previous = Some(rule.min_zoom);
            assert_eq!(rule_for(rule.band).map(|found| found.priority), Some(rule.priority));
        }
        assert_eq!(priority_for("overview"), Some(0));
        assert_eq!(priority_for("berthing"), Some(5));
    }

    #[test]
    fn the_band_number_map_matches_the_noaa_cell_name_letters() {
        assert_eq!(band_name_from_number(1), "overview");
        assert_eq!(band_name_from_number(3), "coastal");
        assert_eq!(band_name_from_number(5), "harbour");
        assert_eq!(band_name_from_number(6), "berthing");
        assert_eq!(band_name_from_number(0), "");
        assert_eq!(band_name_from_number(7), "");
    }

    #[test]
    fn the_policy_only_ever_raises_a_floor_the_archive_did_not_state() {
        // A pre-baked archive declares 0 and gets the band's floor, one zoom of grace included.
        assert_eq!(effective_min_zoom("coastal", 0, 11), 9);
        assert_eq!(effective_min_zoom("approach", 0, 13), 11);
        assert_eq!(effective_min_zoom("harbour", 0, 16), 13);
        // A band whose nominal floor exceeds the archive's own ceiling never exceeds it.
        assert_eq!(effective_min_zoom("coastal", 0, 9), 9);
        // An archive that declared a floor keeps it untouched (converted NOAA charts start at 9).
        assert_eq!(effective_min_zoom("coastal", 9, 15), 9);
        assert_eq!(effective_min_zoom("harbour", 9, 15), 9);
        assert_eq!(effective_min_zoom("approach", 12, 14), 12);
        // No band: nothing is invented.
        assert_eq!(effective_min_zoom("", 0, 11), 0);
    }

    #[test]
    fn the_grace_is_exactly_one_zoom_and_never_reaches_a_declared_floor() {
        assert_eq!(BAND_FLOOR_GRACE, 1);
        for rule in BAND_POLICY.iter() {
            let graced = effective_min_zoom(rule.band, 0, BAND_ZOOM_CEILING);
            assert_eq!(
                graced,
                rule.min_zoom - BAND_FLOOR_GRACE,
                "{} floor must be its nominal min_zoom minus the grace",
                rule.band
            );
            // A declared floor is returned untouched, grace or no grace.
            assert_eq!(effective_min_zoom(rule.band, 9, 15), 9);
        }
    }

    #[test]
    fn an_offer_of_an_unknown_band_covers_the_whole_range() {
        assert_eq!(offer_zoom_range("coastal"), (9, 12));
        assert_eq!(offer_zoom_range("harbour"), (13, 16));
        assert_eq!(offer_zoom_range(""), (0, BAND_ZOOM_CEILING));
    }
}
