/**
 * chartMltSymbols.ts — the tile57 `symbol_name` vocabulary mapped onto RoutePro's sprite atlas.
 *
 * **Measured, not recalled.**  Over the three installed GoM MLT cells (16,585 `point_symbols`
 * features, 63 `symbol_name` values) and cross-checked against the S-57 attribute rules the MVT
 * chart already uses (`chartStyle.symbolMarkLayers`): tile57 ships no sprite ids of its own — it
 * ships `<S57_CLASS><variant>` names (`BCNLAT21`, `DAYSQR01`, `LIGHTS12` …) whose variant is
 * decided by the `s57` attribute bag (`CATLAM`, `BCNSHP`, `BOYSHP`, `COLOUR`, `CATWRK`, `CATOBS`,
 * `CATSPM`, `CATMOR`, `CATOFP`) — a JSON **string**, which a MapLibre expression cannot read.
 *
 * Two consequences shape this table:
 *
 *   • **Only a 1:1 `symbol_name` is mapped.**  For 22 names the measured attribute values resolve
 *     every feature of that name to the SAME sprite, so the name alone is a sufficient key.  The
 *     other six are mixed inside one name — LIGHTS13 white 16 / yellow 8, WRECKS01 hull 28 /
 *     dangerous 17, MORFAC03 dolphin 32 / unclassified 73, OBSTRN01 snag 17 / generic 59,
 *     BCNSPP21 general 40 / pipeline 4, BCNSTK02 two classes (BCNLAT + BCNSPP) — and five of them
 *     stay on the neutral dot: a wrong hazard icon is worse than a neutral dot.  `BCNSTK02` is
 *     the exception — see the next bullet.
 *   • **The anchors and the duplicate stake-beacon are never drawn.**  `LNDARE01` (8,656) and
 *     `INFORM01` (3,836) are tile57's generic land-area anchor and "(i)" information glyph — 75 %
 *     of all point features; they get neither a sprite nor a dot.  `BCNSTK02` joins them: it is
 *     tile57's generic stake-beacon record, emitted beside the specific symbol (`BCNLAT21/22` …) at
 *     the same coordinate, so its placeholder dot only ever sat on top of a sprite — measured, 0
 *     of 100 aid clusters lose their only mark when it is suppressed.
 *
 * `symbol_name` is not always one id: `SAFCON01,SAFCON68` and `SAFCON03,SAFCON66` are comma-joined
 * pairs (measured on DEPCNT, both unmapped).  No key of the table contains a comma (gate-pinned);
 * `splitSymbolNames` is the helper a future joined mapping goes through.
 *
 * Pure: no logging, no style import, so a gate script can load it in plain Node.
 */

/**
 * The 22 measured `symbol_name` values whose S-57 variant resolves every feature of that name to
 * one sprite (the attribute evidence is on each line).  Sprite ids are the registered core sprites
 * (`src/assets/symbols/sprite-manifest.json`) — the same atlas the MVT layers use.
 */
export const MLT_SYMBOL_SPRITES: Readonly<Record<string, string>> = {
  // Lateral beacons: CATLAM 2 (starboard) / 1 (port) × BCNSHP 5 (pile) or 1 (stake).
  BCNGEN10: "beacon_lat_starboard_pile", // CATLAM 2, BCNSHP 5
  BCNGEN11: "beacon_lat_port_pile", // CATLAM 1, BCNSHP 5
  BCNLAT15: "beacon_lat_starboard_pile", // CATLAM 2, BCNSHP 5
  BCNLAT16: "beacon_lat_port_pile", // CATLAM 1, BCNSHP 5
  BCNLAT21: "beacon_lat_starboard_stake", // CATLAM 2, BCNSHP 1
  BCNLAT22: "beacon_lat_port_stake", // CATLAM 1, BCNSHP 1
  // Special-purpose marks: CATSPM 27 / 39 → the MVT rule's default special mark.
  BCNGEN01: "special_mark_general", // class BCNSPP, CATSPM 27/39
  BCNSPP13: "special_mark_general", // CATSPM 27/39
  BOYSPP11: "special_mark_general", // class NEWOBJ, no CATSPM
  // Lateral buoys: CATLAM 1 (port) × BOYSHP 2 (can).
  BOYCAN11: "buoy_lat_port_can", // CATLAM 1, BOYSHP 2
  BOYLAT23: "buoy_lat_port_can", // CATLAM 1, BOYSHP 2
  // Daymarks: the atlas has one daymark sprite (square and triangle share it).
  DAYSQR01: "daymark",
  DAYSQR21: "daymark",
  DAYTRI01: "daymark",
  DAYTRI21: "daymark",
  // Lights: COLOUR 3 red / 4 green.
  LIGHTS11: "light_red", // COLOUR 3
  LIGHTS12: "light_green", // COLOUR 4
  // Obstructions: WATLEV 4 → generic (no CATOBS); CATOBS 2 → wellhead.
  OBSTRN03: "obstruction_generic", // no CATOBS
  OBSTRN11: "obstruction_wellhead", // CATOBS 2
  // Platform: no CATOFP → the generic platform.
  OFSPLF01: "platform_generic",
  // Pilot boarding point: no variant.
  PILPNT02: "pilot_boarding",
  // Wreck: CATWRK 2 → dangerous.
  WRECKS05: "wreck_dangerous", // CATWRK 2
};

/** Anchors, not marks, and duplicate companion records: never drawn by the dot layer. */
export const MLT_SUPPRESSED_SYMBOLS: ReadonlyArray<string> = [
  // Anchors: tile57's generic land-area anchor and the "(i)" information glyph (75 % of points).
  "LNDARE01",
  "INFORM01",
  // The generic stake-beacon record: emitted BESIDE the specific symbol (BCNLAT21/22 …) at the
  // same coordinate, where the specific one already draws a sprite (76 of 100 clusters; the other
  // 24 keep a companion dot).  Suppressing it removes a yellow placeholder circle that sat on top
  // of the light/daymark sprites — measured: 0 clusters lose their only mark.
  "BCNSTK02",
];

/** The sprite a `match` expression falls back to; the layer filter makes it unreachable. */
export const MLT_SYMBOL_ICON_DEFAULT = "special_mark_general";

/**
 * Splits a `symbol_name` into its ids.  A single id answers a one-element list; a comma-joined
 * value (`"SAFCON01,SAFCON68"`) answers both parts, trimmed; an empty or non-string value answers
 * `[]`.
 */
export function splitSymbolNames(raw: unknown): string[] {
  if (typeof raw !== "string") return [];
  return raw
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

/**
 * The sprite for a `symbol_name`, or `null` when there is none.  A comma-joined value resolves
 * through its first MAPPED part (`"WRECKS05,SAFCON68"` → the wreck sprite); an unmapped, suppressed
 * or non-string value answers `null` — the caller draws the circle for an unmapped mark and
 * nothing for a suppressed anchor (`isSuppressedPointSymbol`).
 */
export function spriteForPointSymbol(raw: unknown): string | null {
  for (const name of splitSymbolNames(raw)) {
    const sprite = MLT_SYMBOL_SPRITES[name];
    if (sprite) return sprite;
  }
  return null;
}

/** Whether a `symbol_name` is one of the anchors that must never be drawn. */
export function isSuppressedPointSymbol(raw: unknown): boolean {
  return splitSymbolNames(raw).some((name) => MLT_SUPPRESSED_SYMBOLS.includes(name));
}

/** The symbol_names the icon layer accepts: exactly the mapped table keys. */
export function mappedSymbolNames(): string[] {
  return Object.keys(MLT_SYMBOL_SPRITES);
}

/** The symbol_names the circle layer must skip: everything mapped OR suppressed. */
export function circleExcludedSymbolNames(): string[] {
  return [...new Set([...Object.keys(MLT_SYMBOL_SPRITES), ...MLT_SUPPRESSED_SYMBOLS])].sort();
}

/**
 * The `icon-image` expression for the MLT point-symbol icon layer: a `match` on `symbol_name`
 * over the measured table.  The default is a registered sprite, never an empty string — a
 * hypothetical miss draws a mark instead of a "missing image" warning (the layer filter is the
 * real guard).
 */
export function pointSymbolIconExpression(): unknown {
  const spec: unknown[] = ["match", ["get", "symbol_name"]];
  for (const [name, sprite] of Object.entries(MLT_SYMBOL_SPRITES)) spec.push(name, sprite);
  spec.push(MLT_SYMBOL_ICON_DEFAULT);
  return spec;
}

/** The icon layer's filter: only a `symbol_name` in the mapped table draws a sprite. */
export function pointSymbolIconFilter(): unknown {
  return ["in", ["get", "symbol_name"], ["literal", mappedSymbolNames()]];
}

/**
 * The circle layer's filter: a dot for every point mark that has no sprite and is not suppressed
 * — the five mixed names and every unmapped class keep the neutral mark they had before.
 */
export function pointSymbolCircleFilter(): unknown {
  return ["!", ["in", ["get", "symbol_name"], ["literal", circleExcludedSymbolNames()]]];
}
