// src-tauri/src/chart_feature.rs
// The one chart-feature contract the Phase 4b scanner evaluates, whichever decoder produced it.
//
// MVT (`mvt.rs`) and MLT (`mlt.rs`) are different wire formats with different vocabularies:
// converted-NOAA MVT tiles are layer-per-S-57-class (`soundg`, `depare`, `depcnt` …) while
// pre-baked MLT tiles carry coarse layers (`soundings`, `areas`, `lines`, `point_symbols`) and
// put the S-57 class in a `class` property.  Everything downstream — corridor geometry, depth
// aggregation, hazard keys and the finding rules — must not care which wire format it came from.
// This module is that shared shape; it owns no decoding and no corridor logic.
//
// Two details are load-bearing:
//
//   * **Attributes may be top-level or inside the `s57` JSON string.**  MLT carries `class`,
//     `depth`, `drval1` and `valdco` as top-level fields while `VALSOU`, `CATOBS`, `CATREA` and
//     friends live in `s57` as string-valued JSON attributes.  `ChartFeature::new` parses `s57`
//     once and merges it under the top-level values, so a scanner lookup never has to know which
//     side a key came from and a top-level number always wins over its string twin.
//   * **Missing or non-finite is `None`, never zero.**  The numeric accessor accepts a finite
//     number or a trimmed numeric string and refuses `NaN`, infinities, bools and text.  The
//     finding rules already turn an absent `VALSOU` into an honest "not recorded" critical for
//     hazards; a fabricated zero here would silently clear a hazard instead.
//
// `DecodeGap` is the honesty seam for MLT.  A decoder that meets an unsupported encoding or a
// damaged layer records a gap and returns no features from that layer — it never returns a
// partial feature table that would read like empty water.

use std::collections::BTreeMap;

/// The MLT decoder generation recorded in the chart fingerprint.  Bump this when the decoder's
/// supported wire surface or its interpretation of a field changes: an old stored MLT chart screen
/// must go stale instead of being kept beside a newer decoder's finding set.
pub(crate) const MLT_DECODER_VERSION: &str = "1";

/// One attribute value — the numeric variants are collapsed to `f64`, which is exact for a chart
/// depth and every attribute this scanner reads.
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum ChartValue {
    String(String),
    Number(f64),
    Bool(bool),
}

impl ChartValue {
    /// A numeric reading of the value: a finite number, or a numeric string trimmed — anything
    /// else (`NaN`, text, a bool) is `None`, never a fabricated zero.
    pub(crate) fn as_f64(&self) -> Option<f64> {
        match self {
            ChartValue::Number(value) => value.is_finite().then_some(*value),
            ChartValue::String(text) => text
                .trim()
                .parse::<f64>()
                .ok()
                .filter(|value| value.is_finite()),
            ChartValue::Bool(_) => None,
        }
    }

    /// The value as display text when it is a string; numbers and bools are not text lookups.
    pub(crate) fn as_text(&self) -> Option<&str> {
        match self {
            ChartValue::String(text) => Some(text),
            ChartValue::Number(_) | ChartValue::Bool(_) => None,
        }
    }
}

/// One feature's geometry in tile coordinates (integer pixels against the layer's `extent`).
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum ChartGeometry {
    /// Every point of the feature (a multi-point included).
    Points(Vec<(i32, i32)>),
    /// One entry per part — a multi-part line stays multi-part.
    Lines(Vec<Vec<(i32, i32)>>),
    /// Every ring of the feature, in order; each ring's closing point is implicit, never repeated.
    Polygons(Vec<Vec<(i32, i32)>>),
    /// A feature the decoder could not classify or that carried no coordinates.
    Empty,
}

/// One decoded feature in the shared contract.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct ChartFeature {
    pub source_layer: String,
    /// The MLT top-level `class`, normalized/trimmed uppercase when present.  MVT usually leaves
    /// this `None`; its role comes from `source_layer`.
    pub class: Option<String>,
    /// Top-level properties plus parsed `s57` attributes, with top-level precedence.
    pub properties: BTreeMap<String, ChartValue>,
    pub geometry: ChartGeometry,
}
impl ChartFeature {
    /// Builds a feature and folds a valid `s57` JSON string into its property map.
    ///
    /// Malformed `s57` text is deliberately not fatal: the top-level fields remain usable and the
    /// raw bag stays in `properties["s57"]` so a later diagnosis can see it.  The rules still treat
    /// an unavailable `VALSOU` as "not recorded" rather than a zero depth.
    pub(crate) fn new(
        source_layer: String,
        class: Option<String>,
        mut properties: BTreeMap<String, ChartValue>,
        geometry: ChartGeometry,
    ) -> Self {
        let raw_s57 = properties
            .iter()
            .find(|(key, _)| key.eq_ignore_ascii_case("s57"))
            .and_then(|(_, value)| value.as_text().map(|text| text.to_string()));
        if let Some(raw) = raw_s57 {
            match serde_json::from_str::<serde_json::Value>(&raw) {
                Ok(serde_json::Value::Object(map)) => {
                    for (key, value) in map {
                        let converted = match value {
                            serde_json::Value::String(text) => Some(ChartValue::String(text)),
                            serde_json::Value::Number(number) => number
                                .as_f64()
                                .filter(|value| value.is_finite())
                                .map(ChartValue::Number),
                            serde_json::Value::Bool(flag) => Some(ChartValue::Bool(flag)),
                            _ => None,
                        };
                        if let Some(converted) = converted {
                            // Top-level fields win: only insert when no key matches
                            // case-insensitively.
                            let exists = properties
                                .keys()
                                .any(|existing| existing.eq_ignore_ascii_case(&key));
                            if !exists {
                                properties.insert(key, converted);
                            }
                        }
                    }
                }
                Ok(_) => {}
                Err(_) => {
                    // Keep the raw bag in `properties["s57"]`; do not throw it away.
                }
            }
        }
        let class = class
            .map(|value| value.trim().to_ascii_uppercase())
            .filter(|value| !value.is_empty());
        Self {
            source_layer,
            class,
            properties,
            geometry,
        }
    }

    /// The first property among `names` (case-insensitive) that reads as a finite number.
    pub(crate) fn numeric(&self, names: &[&str]) -> Option<f64> {
        for name in names {
            for (key, value) in &self.properties {
                if key.eq_ignore_ascii_case(name) {
                    if let Some(number) = value.as_f64() {
                        return Some(number);
                    }
                }
            }
        }
        None
    }

    /// The first property among `names` as `(key, value)` — the key lets the scanner label a
    /// numeric S-57 classification (e.g. `CATOBS 5`) instead of printing a bare `1`.
    pub(crate) fn text_entry(&self, names: &[&str]) -> Option<(String, String)> {
        for name in names {
            for (key, value) in &self.properties {
                if key.eq_ignore_ascii_case(name) {
                    if let Some(text) = value.as_text() {
                        let trimmed = text.trim();
                        if !trimmed.is_empty() {
                            return Some((key.clone(), trimmed.to_string()));
                        }
                    }
                }
            }
        }
        None
    }

    /// The feature's class as a compact key segment (uppercase, separators replaced so a synthetic
    /// key stays readable).
    pub(crate) fn class_key(&self) -> String {
        self.class
            .clone()
            .unwrap_or_else(|| "unknown".to_string())
            .replace(['/', ':', '@'], "_")
    }
}

/// One decoded layer: its name, coordinate extent and features.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct ChartLayer {
    pub name: String,
    pub extent: u32,
    pub features: Vec<ChartFeature>,
}

/// Which wire format a tile came from.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ChartFormat {
    Mvt,
    Mlt,
}

impl ChartFormat {
    /// The archive header's `tile_type` reduced to the two formats the scanner decodes.
    pub(crate) fn from_tile_type(tile_type: &str) -> Option<Self> {
        match tile_type.trim().to_ascii_lowercase().as_str() {
            "mvt" => Some(ChartFormat::Mvt),
            "mlt" => Some(ChartFormat::Mlt),
            _ => None,
        }
    }

    /// The token recorded in the chart fingerprint.  MLT carries its decoder generation so a
    /// decoder change invalidates a stored MLT screen without changing the rule-set version.
    pub(crate) fn fingerprint_token(self) -> String {
        match self {
            ChartFormat::Mvt => "mvt".to_string(),
            ChartFormat::Mlt => format!("mlt-d{MLT_DECODER_VERSION}"),
        }
    }
}

/// Why a decoded tile is incomplete.  Gap kinds are kept distinct so the scanner can say what was
/// not screened rather than collapsing every gap into "decode failed".
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum DecodeGapKind {
    UnsupportedEncoding,
    UnsupportedGeometry,
    UnsupportedBlock,
    MissingRequiredColumn,
    Cap,
    MalformedLayer,
}

impl DecodeGapKind {
    pub(crate) fn label(self) -> &'static str {
        match self {
            DecodeGapKind::UnsupportedEncoding => "unsupported encoding",
            DecodeGapKind::UnsupportedGeometry => "unsupported geometry",
            DecodeGapKind::UnsupportedBlock => "unsupported block",
            DecodeGapKind::MissingRequiredColumn => "missing required column",
            DecodeGapKind::Cap => "decoder cap",
            DecodeGapKind::MalformedLayer => "malformed layer",
        }
    }
}

/// One layer/feature (or tile-level block) the decoder could not include honestly.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct DecodeGap {
    pub layer: String,
    pub kind: DecodeGapKind,
    pub reason: String,
}

impl DecodeGap {
    pub(crate) fn new(
        layer: impl Into<String>,
        kind: DecodeGapKind,
        reason: impl Into<String>,
    ) -> Self {
        Self {
            layer: layer.into(),
            kind,
            reason: reason.into(),
        }
    }
}

/// One decoded tile — every layer that decoded completely, plus the gaps left behind.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct DecodedTile {
    pub format: ChartFormat,
    pub layers: Vec<ChartLayer>,
    pub gaps: Vec<DecodeGap>,
}

impl DecodedTile {
    pub(crate) fn empty(format: ChartFormat) -> Self {
        Self {
            format,
            layers: Vec::new(),
            gaps: Vec::new(),
        }
    }

    #[cfg(test)]
    pub(crate) fn layer(&self, name: &str) -> Option<&ChartLayer> {
        self.layers.iter().find(|layer| layer.name == name)
    }
}

