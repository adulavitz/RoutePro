#!/usr/bin/env node
/**
 * Symbol-pack demand audit — `scripts/chart-pipeline/audit-symbol-demand.mjs`.
 *
 * Before a single sprite is drawn, measure what the Gulf of America (LA/TX) chart data actually
 * demands.  This script reads the staged NOAA ENC cells with GDAL and produces three things:
 *
 *   1. **A layer / feature / attribute histogram** over every cell — how many features each S-57
 *      object class carries, and for the symbol-bearing classes, the attribute combinations
 *      (`BOYLAT BOYSHP × CATLAM × COLOUR`, `LIGHTS COLOUR × CATLIT`, `WRECKS CATWRK × WATLEV`, …).
 *   2. **A demand-mapped `symbol-manifest.json`** (`src/assets/symbols/`), where every candidate
 *      symbol carries `symbol_id`, `tier`, `pivot`, `tile_hit_count`, `status` (plus label, family,
 *      feature count and the S-57 mapping it was measured from).  A candidate with zero measured
 *      hits is recorded as `pruned_zero_hit`, an ice/polar candidate with zero hits as
 *      `pruned_out_of_region` — the rows are kept so a future re-audit can flip them.
 *   3. **An audit report JSON** (gitignored, under `tile-sandbox-eval/scratch/symbol-audit/`) with
 *      the full histograms and per-cell counts for evidence; the curated findings live in
 *      `tile-sandbox-eval/17-symbol-demand-audit.md`.
 *
 * **`tile_hit_count` is a measured quantity, not a guess.**  It is the number of distinct z14
 * Web-Mercator tiles (`reference_zoom`) whose grid cell intersects the bounding box of a feature
 * mapped to that symbol, across all sample cells (deduplicated).  A point feature counts its one
 * tile; an area/line symbol (a fairway, a pipeline) counts the tiles its extent touches.  z14 is
 * the archive's detail zoom (the same reference the tile probes use).
 *
 * **Every feature in a symbol-bearing layer must map to exactly one candidate.**  An unmapped
 * feature or an unknown symbol id fails the run (exit 1) rather than quietly under-counting demand.
 *
 * Sample cells (public-domain NOAA ENC, gitignored under `tile-sandbox-eval/scratch/enc/`):
 *   US5MSYBA  Mississippi River – New Orleans (harbour)
 *   US5HOUCH  Houston Ship Channel (harbour)
 *   US5CRPBB  Corpus Christi Ship Channel (harbour)
 *   US4TX1MK  Approaches to Galveston Bay (approach)
 *   US4TX1MM  Gulf of America – Sabine Bank to Heald Bank (offshore approach)
 *   US3LA1BC  Mississippi Canyon and Gulf of America (coastal/offshore)
 *   US3LA1CD  Approaches to Mississippi River and Gulf of America (coastal)
 *   US3TX1DC  Galveston Bay to Freeport and Gulf of America (coastal)
 *
 * Usage: `node scripts/chart-pipeline/audit-symbol-demand.mjs [--cells A,B] [--zoom 14] [--date YYYY-MM-DD]`
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  REPO_ROOT,
  cellExtent,
  cellUsageBand,
  findCellFile,
  gdalEnv,
  resolveGdal,
  run,
} from "./tools.mjs";
import { lonLatToTile } from "./validate-archive.mjs";

const SAMPLE_CELLS = [
  "US5MSYBA",
  "US5HOUCH",
  "US5CRPBB",
  "US4TX1MK",
  "US4TX1MM",
  "US3LA1BC",
  "US3LA1CD",
  "US3TX1DC",
];

const DEFAULT_ZOOM = 14;

/** S-57 object classes that carry a point/area/line symbol the chart pack would draw. */
const SYMBOL_LAYERS = [
  "BOYLAT", "BOYSAW", "BOYISD", "BOYCAR", "BOYICE", "BOYINB", "BOYSPP",
  "BCNLAT", "BCNSPP", "BCNSAW", "BCNISD", "BCNCAR",
  "LIGHTS", "WRECKS", "OBSTRN", "UWTROC", "OFSPLF",
  "PIPSOL", "PIPARE", "PIPOHD", "PILPNT", "FAIRWY", "ACHARE",
  "TSSBND", "TSSLPT", "TSEZNE", "RESARE", "MORFAC", "RTPBCN", "FOGSIG",
  "DAYMAR", "TOPMAR", "ICEARE", "SEAICE", "ICEBRG",
];

/** Per-layer attribute columns the histogram reports (order matters for the key). */
const HIST_ATTRS = {
  BOYLAT: ["BOYSHP", "CATLAM", "COLOUR"],
  BOYSAW: ["BOYSHP", "COLOUR", "COLPAT"],
  BOYISD: ["BOYSHP", "COLOUR", "COLPAT"],
  BOYCAR: ["BOYSHP", "CATCAM", "COLOUR"],
  BOYICE: ["BOYSHP", "COLOUR"],
  BOYINB: ["BOYSHP", "COLOUR"],
  BOYSPP: ["BOYSHP", "CATSPM", "COLOUR"],
  BCNLAT: ["BCNSHP", "CATLAM", "COLOUR"],
  BCNSPP: ["BCNSHP", "CATSPM", "COLOUR"],
  BCNSAW: ["BCNSHP", "COLOUR"],
  BCNISD: ["BCNSHP", "COLOUR"],
  BCNCAR: ["BCNSHP", "CATCAM", "COLOUR"],
  LIGHTS: ["COLOUR", "CATLIT", "LITCHR"],
  WRECKS: ["CATWRK", "WATLEV", "EXPSOU"],
  OBSTRN: ["CATOBS", "WATLEV", "EXPSOU"],
  UWTROC: ["WATLEV", "EXPSOU"],
  OFSPLF: ["CATOFP"],
  PIPSOL: ["CATPIP", "STATUS"],
  PIPARE: ["RESTRN"],
  PIPOHD: ["CATPIP"],
  PILPNT: ["CATPLE"],
  FAIRWY: ["RESTRN", "TRAFIC"],
  ACHARE: ["CATACH"],
  TSSBND: ["CATTSS"],
  TSSLPT: ["CATTSS"],
  TSEZNE: ["CATTSS"],
  RESARE: ["CATREA", "RESTRN"],
  MORFAC: ["CATMOR"],
  RTPBCN: ["CATRTB"],
  FOGSIG: ["CATFOG"],
  DAYMAR: ["CATCAM"],
  TOPMAR: ["TOPSHP"],
};

/**
 * One candidate symbol.  `tier` is the intended pack tier (1 primary navigation/safety, 2
 * secondary operational, 3 reserve); a zero-hit candidate is emitted as tier 3 + `pruned_*`.
 * Every point/area pivot is centre-anchored (`[0.5, 0.5]`, normalized from the sprite's top-left).
 */
function sym(symbol_id, label, family, tier, s57, outOfRegion = false) {
  return { symbol_id, label, family, tier, pivot: [0.5, 0.5], s57, outOfRegion };
}

const SYMBOL_CATALOGUE = [
  /* --- Region B lateral buoys (BOYLAT) — port green / starboard red --- */
  sym("buoy_lat_port_can", "Lateral buoy, port hand — green can", "lateral-buoy", 1, "BOYLAT CATLAM=1 BOYSHP=2 (Region B: green)"),
  sym("buoy_lat_port_pillar", "Lateral buoy, port hand — green pillar", "lateral-buoy", 1, "BOYLAT CATLAM=1 BOYSHP=4 (Region B: green)"),
  sym("buoy_lat_port_generic", "Lateral buoy, port hand — other shape", "lateral-buoy", 2, "BOYLAT CATLAM=1 (unmatched shape)"),
  sym("buoy_lat_starboard_conical", "Lateral buoy, starboard hand — red conical", "lateral-buoy", 1, "BOYLAT CATLAM=2 BOYSHP=1 (Region B: red)"),
  sym("buoy_lat_starboard_pillar", "Lateral buoy, starboard hand — red pillar", "lateral-buoy", 1, "BOYLAT CATLAM=2 BOYSHP=4 (Region B: red)"),
  sym("buoy_lat_starboard_generic", "Lateral buoy, starboard hand — other shape", "lateral-buoy", 2, "BOYLAT CATLAM=2 (unmatched shape)"),
  sym("buoy_pref_channel_starboard", "Preferred-channel buoy — to starboard", "lateral-buoy", 1, "BOYLAT CATLAM=3"),
  sym("buoy_pref_channel_port", "Preferred-channel buoy — to port", "lateral-buoy", 2, "BOYLAT CATLAM=4"),
  sym("buoy_lateral_unspecified", "Lateral buoy — unspecified category", "lateral-buoy", 2, "BOYLAT without CATLAM"),
  /* --- Region B lateral beacons (BCNLAT) --- */
  sym("beacon_lat_port_stake", "Lateral beacon, port hand — green stake/post", "lateral-beacon", 1, "BCNLAT CATLAM=1 BCNSHP=1 (Region B: green)"),
  sym("beacon_lat_port_pile", "Lateral beacon, port hand — green pile", "lateral-beacon", 1, "BCNLAT CATLAM=1 BCNSHP=5 (Region B: green)"),
  sym("beacon_lat_port_generic", "Lateral beacon, port hand — other shape", "lateral-beacon", 2, "BCNLAT CATLAM=1 (unmatched shape)"),
  sym("beacon_lat_starboard_stake", "Lateral beacon, starboard hand — red stake/post", "lateral-beacon", 1, "BCNLAT CATLAM=2 BCNSHP=1 (Region B: red)"),
  sym("beacon_lat_starboard_pile", "Lateral beacon, starboard hand — red pile", "lateral-beacon", 1, "BCNLAT CATLAM=2 BCNSHP=5 (Region B: red)"),
  sym("beacon_lat_starboard_lattice", "Lateral beacon, starboard hand — red lattice", "lateral-beacon", 1, "BCNLAT CATLAM=2 BCNSHP=4 (Region B: red)"),
  sym("beacon_lat_starboard_generic", "Lateral beacon, starboard hand — other shape", "lateral-beacon", 2, "BCNLAT CATLAM=2 (unmatched shape)"),
  sym("beacon_pref_channel_starboard", "Preferred-channel beacon — to starboard", "lateral-beacon", 2, "BCNLAT CATLAM=3"),
  sym("beacon_pref_channel_port", "Preferred-channel beacon — to port", "lateral-beacon", 2, "BCNLAT CATLAM=4"),
  sym("beacon_lateral_unspecified", "Lateral beacon — unspecified category", "lateral-beacon", 2, "BCNLAT without CATLAM"),
  /* --- Safe water / isolated danger / cardinal --- */
  sym("buoy_safe_water", "Safe-water buoy", "safe-water", 1, "BOYSAW"),
  sym("beacon_safe_water", "Safe-water beacon", "safe-water", 2, "BCNSAW"),
  sym("buoy_isolated_danger", "Isolated-danger buoy", "isolated-danger", 1, "BOYISD"),
  sym("beacon_isolated_danger", "Isolated-danger beacon", "isolated-danger", 2, "BCNISD"),
  sym("buoy_cardinal", "Cardinal buoy", "cardinal", 2, "BOYCAR"),
  sym("beacon_cardinal", "Cardinal beacon", "cardinal", 2, "BCNCAR"),
  /* --- Lights --- */
  sym("light_white", "Light — white", "light", 1, "LIGHTS COLOUR=1"),
  sym("light_red", "Light — red", "light", 1, "LIGHTS COLOUR=3"),
  sym("light_green", "Light — green", "light", 1, "LIGHTS COLOUR=4"),
  sym("light_yellow", "Light — yellow", "light", 1, "LIGHTS COLOUR=6"),
  sym("light_other", "Light — other colour", "light", 2, "LIGHTS other COLOUR"),
  /* --- Wrecks --- */
  sym("wreck_dangerous", "Wreck — dangerous", "wreck", 1, "WRECKS CATWRK=2"),
  sym("wreck_non_dangerous", "Wreck — non-dangerous", "wreck", 1, "WRECKS CATWRK=1"),
  sym("wreck_hull_showing", "Wreck — hull/superstructure showing", "wreck", 1, "WRECKS CATWRK=5"),
  sym("wreck_mast_showing", "Wreck — mast(s) showing", "wreck", 2, "WRECKS CATWRK=4"),
  sym("wreck_distributed_remains", "Wreck — distributed remains", "wreck", 2, "WRECKS CATWRK=3"),
  sym("wreck_unspecified", "Wreck — unspecified category", "wreck", 2, "WRECKS without CATWRK"),
  /* --- Obstructions --- */
  sym("obstruction_wellhead", "Obstruction — wellhead", "obstruction", 1, "OBSTRN CATOBS=2"),
  sym("obstruction_snag", "Obstruction — snag / stump", "obstruction", 2, "OBSTRN CATOBS=1"),
  sym("obstruction_fish_haven", "Obstruction — fish haven", "obstruction", 2, "OBSTRN CATOBS=5"),
  sym("obstruction_foul_area", "Obstruction — foul area / foul ground", "obstruction", 1, "OBSTRN CATOBS=6 or 7"),
  sym("obstruction_generic", "Obstruction — unspecified", "obstruction", 1, "OBSTRN without CATOBS"),
  sym("obstruction_diffuser", "Obstruction — diffuser", "obstruction", 2, "OBSTRN CATOBS=3"),
  sym("obstruction_crib", "Obstruction — crib", "obstruction", 2, "OBSTRN CATOBS=4"),
  sym("obstruction_ice_boom", "Obstruction — ice boom", "obstruction", 2, "OBSTRN CATOBS=8", true),
  sym("obstruction_ground_tackle", "Obstruction — ground tackle", "obstruction", 2, "OBSTRN CATOBS=9"),
  /* --- Offshore platforms --- */
  sym("platform_production", "Offshore platform — production platform", "platform", 1, "OFSPLF CATOFP=2"),
  sym("platform_generic", "Offshore platform — unspecified", "platform", 1, "OFSPLF without CATOFP"),
  sym("platform_rig", "Offshore platform — oil derrick / rig", "platform", 2, "OFSPLF CATOFP=1"),
  sym("platform_fpso", "Offshore platform — FPSO", "platform", 2, "OFSPLF CATOFP=8"),
  /* --- Pipelines --- */
  sym("pipeline_active", "Pipeline — submarine / on land (in use)", "pipeline", 1, "PIPSOL without STATUS=4"),
  sym("pipeline_disused", "Pipeline — submarine / on land (disused)", "pipeline", 1, "PIPSOL STATUS=4"),
  sym("pipeline_area", "Pipeline area", "pipeline", 1, "PIPARE"),
  sym("pipeline_overhead", "Pipeline — overhead", "pipeline", 1, "PIPOHD"),
  /* --- Fairways, anchorages, TSS --- */
  sym("safety_fairway", "Safety fairway", "fairway", 1, "FAIRWY"),
  sym("anchorage_area", "Anchorage area", "anchorage", 1, "ACHARE (not tanker)"),
  sym("anchorage_tanker", "Anchorage area — tanker", "anchorage", 2, "ACHARE CATACH=3"),
  sym("tss_lane", "Traffic separation lane / zone", "tss", 2, "TSSLPT or TSEZNE"),
  sym("tss_boundary", "Traffic separation scheme boundary", "tss", 2, "TSSBND"),
  /* --- Special purpose marks --- */
  sym("special_mark_leading", "Special mark — leading mark", "special-mark", 2, "BOYSPP/BCNSPP CATSPM=16"),
  sym("special_mark_anchorage", "Special mark — anchorage mark", "special-mark", 2, "BOYSPP/BCNSPP CATSPM=40"),
  sym("special_mark_pipeline", "Special mark — pipeline mark", "special-mark", 2, "BOYSPP/BCNSPP CATSPM=39"),
  sym("special_mark_general", "Special mark — general / warning / other", "special-mark", 2, "BOYSPP/BCNSPP other CATSPM"),
  /* --- Rocks --- */
  sym("rock_awash", "Underwater rock — awash", "rock", 2, "UWTROC WATLEV=5"),
  sym("rock_submerged", "Underwater rock — submerged", "rock", 2, "UWTROC WATLEV=3"),
  sym("rock_drying", "Underwater rock — drying / covers and uncovers", "rock", 2, "UWTROC other WATLEV"),
  /* --- Pilot, mooring, marks, signals, areas --- */
  sym("pilot_boarding", "Pilot boarding place", "pilot", 2, "PILPNT"),
  sym("mooring_dolphin", "Mooring / warping — dolphin", "mooring", 2, "MORFAC CATMOR=1"),
  sym("mooring_buoy", "Mooring / warping — mooring buoy", "mooring", 2, "MORFAC CATMOR=7"),
  sym("mooring_post", "Mooring / warping — post or pile", "mooring", 2, "MORFAC CATMOR=5"),
  sym("mooring_generic", "Mooring / warping — other", "mooring", 2, "MORFAC other CATMOR"),
  sym("daymark", "Daymark", "mark", 2, "DAYMAR"),
  sym("topmark", "Topmark", "mark", 2, "TOPMAR"),
  sym("racon", "Radar transponder beacon (RACON)", "signal", 2, "RTPBCN"),
  sym("fog_signal", "Fog signal", "signal", 2, "FOGSIG"),
  sym("safety_zone", "Offshore safety zone", "area", 2, "RESARE CATREA=1"),
  sym("restricted_area", "Restricted area", "area", 2, "RESARE other CATREA"),
  /* --- Ice / polar (out of region — expected zero hits) --- */
  sym("buoy_ice", "Ice buoy", "ice", 2, "BOYICE or BOYLAT BOYSHP=8", true),
  sym("buoy_installation", "Installation buoy", "special-mark", 2, "BOYINB"),
  sym("ice_area", "Ice area", "ice", 2, "ICEARE", true),
  sym("sea_ice", "Sea ice", "ice", 2, "SEAICE", true),
  sym("iceberg", "Iceberg area", "ice", 2, "ICEBRG", true),
];

/* ------------------------------------------------------------- value helpers -- */

/** An S-57 attribute as a list of non-empty strings (list-typed attributes arrive as arrays). */
function values(v) {
  if (Array.isArray(v)) return v.map((x) => String(x)).filter((x) => x !== "");
  if (v === undefined || v === null || v === "") return [];
  return [String(v)];
}
const one = (v, fallback = "") => values(v)[0] ?? fallback;
const has = (v, code) => values(v).includes(String(code));
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/**
 * The demand mapping: one S-57 feature → one candidate `symbol_id`.
 *
 * Region B ordering is the attribute's own: CATLAM 1 = port-hand (green here), 2 = starboard-hand
 * (red), 3 = preferred channel to starboard, 4 = preferred channel to port.  `BOYSHP=8` (ice buoy)
 * maps to the ice candidate even on a BOYLAT record; all ice classes are retained as pruned rows.
 */
function mapFeature(layer, p) {
  switch (layer) {
    case "BOYLAT": {
      const shape = num(p.BOYSHP);
      const cat = num(p.CATLAM);
      if (shape === 8) return "buoy_ice";
      if (cat === 3) return "buoy_pref_channel_starboard";
      if (cat === 4) return "buoy_pref_channel_port";
      if (cat === 1) {
        if (shape === 2) return "buoy_lat_port_can";
        if (shape === 4) return "buoy_lat_port_pillar";
        return "buoy_lat_port_generic";
      }
      if (cat === 2) {
        if (shape === 1) return "buoy_lat_starboard_conical";
        if (shape === 4) return "buoy_lat_starboard_pillar";
        return "buoy_lat_starboard_generic";
      }
      return "buoy_lateral_unspecified";
    }
    case "BOYSAW": return "buoy_safe_water";
    case "BOYISD": return "buoy_isolated_danger";
    case "BOYCAR": return "buoy_cardinal";
    case "BOYICE": return "buoy_ice";
    case "BOYINB": return "buoy_installation";
    case "BOYSPP":
    case "BCNSPP": {
      const cat = one(p.CATSPM);
      if (cat === "16") return "special_mark_leading";
      if (cat === "40") return "special_mark_anchorage";
      if (cat === "39") return "special_mark_pipeline";
      return "special_mark_general";
    }
    case "BCNLAT": {
      const shape = num(p.BCNSHP);
      const cat = num(p.CATLAM);
      if (cat === 3) return "beacon_pref_channel_starboard";
      if (cat === 4) return "beacon_pref_channel_port";
      if (cat === 1) {
        if (shape === 1) return "beacon_lat_port_stake";
        if (shape === 5) return "beacon_lat_port_pile";
        return "beacon_lat_port_generic";
      }
      if (cat === 2) {
        if (shape === 1) return "beacon_lat_starboard_stake";
        if (shape === 5) return "beacon_lat_starboard_pile";
        if (shape === 4) return "beacon_lat_starboard_lattice";
        return "beacon_lat_starboard_generic";
      }
      return "beacon_lateral_unspecified";
    }
    case "BCNSAW": return "beacon_safe_water";
    case "BCNISD": return "beacon_isolated_danger";
    case "BCNCAR": return "beacon_cardinal";
    case "LIGHTS": {
      const colour = one(p.COLOUR);
      if (colour === "1") return "light_white";
      if (colour === "3") return "light_red";
      if (colour === "4") return "light_green";
      if (colour === "6") return "light_yellow";
      return "light_other";
    }
    case "WRECKS": {
      const cat = num(p.CATWRK);
      if (cat === 2) return "wreck_dangerous";
      if (cat === 1) return "wreck_non_dangerous";
      if (cat === 5) return "wreck_hull_showing";
      if (cat === 4) return "wreck_mast_showing";
      if (cat === 3) return "wreck_distributed_remains";
      return "wreck_unspecified";
    }
    case "OBSTRN": {
      const cat = num(p.CATOBS);
      if (cat === 2) return "obstruction_wellhead";
      if (cat === 1) return "obstruction_snag";
      if (cat === 5) return "obstruction_fish_haven";
      if (cat === 6 || cat === 7) return "obstruction_foul_area";
      if (cat === 8) return "obstruction_ice_boom";
      if (cat === 3) return "obstruction_diffuser";
      if (cat === 4) return "obstruction_crib";
      if (cat === 9) return "obstruction_ground_tackle";
      return "obstruction_generic";
    }
    case "UWTROC": {
      const level = num(p.WATLEV);
      if (level === 5) return "rock_awash";
      if (level === 3) return "rock_submerged";
      return "rock_drying";
    }
    case "OFSPLF": {
      const cat = one(p.CATOFP);
      if (cat === "2") return "platform_production";
      if (cat === "1") return "platform_rig";
      if (cat === "8") return "platform_fpso";
      return "platform_generic";
    }
    case "PIPSOL": return has(p.STATUS, "4") ? "pipeline_disused" : "pipeline_active";
    case "PIPARE": return "pipeline_area";
    case "PIPOHD": return "pipeline_overhead";
    case "PILPNT": return "pilot_boarding";
    case "FAIRWY": return "safety_fairway";
    case "TSSBND": return "tss_boundary";
    case "TSSLPT":
    case "TSEZNE": return "tss_lane";
    case "ACHARE": return one(p.CATACH) === "3" ? "anchorage_tanker" : "anchorage_area";
    case "RESARE": return has(p.CATREA, "1") ? "safety_zone" : "restricted_area";
    case "MORFAC": {
      const cat = num(p.CATMOR);
      if (cat === 1) return "mooring_dolphin";
      if (cat === 7) return "mooring_buoy";
      if (cat === 5) return "mooring_post";
      return "mooring_generic";
    }
    case "RTPBCN": return "racon";
    case "FOGSIG": return "fog_signal";
    case "DAYMAR": return "daymark";
    case "TOPMAR": return "topmark";
    case "ICEARE": return "ice_area";
    case "SEAICE": return "sea_ice";
    case "ICEBRG": return "iceberg";
    default: return null;
  }
}

/* ------------------------------------------------------------- geometry + tiles -- */

/** Geographic bbox `[west, south, east, north]` of any GeoJSON geometry, or null when empty. */
function geometryBbox(geometry) {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  const visit = (coords) => {
    if (!Array.isArray(coords)) return;
    if (typeof coords[0] === "number") {
      const [lon, lat] = coords;
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) return;
      west = Math.min(west, lon);
      east = Math.max(east, lon);
      south = Math.min(south, lat);
      north = Math.max(north, lat);
      return;
    }
    for (const child of coords) visit(child);
  };
  if (geometry && geometry.coordinates) visit(geometry.coordinates);
  return Number.isFinite(west) ? [west, south, east, north] : null;
}

/**
 * The z-level Web-Mercator tiles a bbox touches.  Points answer their single tile; an area or line
 * answers every grid cell its extent intersects — the documented `tile_hit_count` definition.
 */
function tilesForBbox(bbox, zoom) {
  const [west, south, east, north] = bbox;
  const [minX, minY] = lonLatToTile(west, north, zoom);
  const [maxX, maxY] = lonLatToTile(east, south, zoom);
  const x0 = Math.min(minX, maxX);
  const x1 = Math.max(minX, maxX);
  const y0 = Math.min(minY, maxY);
  const y1 = Math.max(minY, maxY);
  const tiles = [];
  for (let x = x0; x <= x1; x += 1) {
    for (let y = y0; y <= y1; y += 1) tiles.push(`${x}/${y}`);
  }
  return tiles;
}

/* ------------------------------------------------------------------ GDAL reads -- */

/** Every layer name and feature count in one cell (`ogrinfo -so -al`). */
function cellLayers(gdal, file) {
  const info = run(gdal.ogrinfo, ["-so", "-al", file], { env: gdalEnv(gdal.root) });
  const text = `${info.stdout}${info.stderr}`;
  if (info.status !== 0 || !/Layer name:/.test(text)) {
    throw new Error(`ogrinfo -so -al failed for ${file}: ${text.slice(0, 300)}`);
  }
  const counts = {};
  for (const block of text.split(/^Layer name: /m).slice(1)) {
    const name = block.split("\n")[0].trim();
    counts[name] = Number((/Feature Count: (\d+)/.exec(block) ?? [])[1] ?? 0);
  }
  return counts;
}

/** One layer of one cell as parsed GeoJSON features, cached under `geoDir`. */
function loadLayerFeatures(gdal, geoDir, cell, file, layer) {
  const cached = path.join(geoDir, `${cell}-${layer}.jsonl`);
  if (fs.existsSync(cached)) {
    return fs
      .readFileSync(cached, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  }
  const result = run(gdal.ogr2ogr, ["-f", "GeoJSONSeq", cached, file, layer], {
    env: gdalEnv(gdal.root),
  });
  if (result.status !== 0 || !fs.existsSync(cached)) {
    // The layer is not in this cell — an honest absence, not a failure.
    if (fs.existsSync(cached)) fs.rmSync(cached, { force: true });
    return null;
  }
  return fs
    .readFileSync(cached, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

/** The histogram key for one feature: `ATTR=value|ATTR=value` over the layer's chosen columns. */
function attributeKey(layer, props) {
  const attrs = HIST_ATTRS[layer];
  if (!attrs || attrs.length === 0) return "(all)";
  return attrs.map((name) => `${name}=${values(props[name]).join("+") || "-"}`).join("|");
}

/* ----------------------------------------------------------------- CLI arguments -- */

function parseArgs(argv) {
  const args = {
    cells: SAMPLE_CELLS,
    zoom: DEFAULT_ZOOM,
    date: new Date().toISOString().slice(0, 10),
    scratch: path.join(REPO_ROOT, "tile-sandbox-eval", "scratch"),
    manifest: path.join(REPO_ROOT, "src", "assets", "symbols", "symbol-manifest.json"),
    report: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (key === "--cells") {
      args.cells = (argv[++i] ?? "").split(",").map((c) => c.trim()).filter(Boolean);
    } else if (key === "--zoom") args.zoom = Number(argv[++i]);
    else if (key === "--date") args.date = argv[++i];
    else if (key === "--scratch") args.scratch = path.resolve(argv[++i]);
    else if (key === "--manifest") args.manifest = path.resolve(argv[++i]);
    else if (key === "--report") args.report = path.resolve(argv[++i]);
    else if (key === "--help" || key === "-h") args.help = true;
    else throw new Error(`unknown argument: ${key}`);
  }
  if (!Number.isInteger(args.zoom) || args.zoom < 0 || args.zoom > 22) {
    throw new Error(`--zoom must be an integer 0..22 (got ${args.zoom})`);
  }
  if (!args.cells.length) throw new Error("--cells names no cells");
  if (!args.report) args.report = path.join(args.scratch, "symbol-audit", "audit-report.json");
  return args;
}

/* ------------------------------------------------------------------------ main -- */

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(
      "Usage: node scripts/chart-pipeline/audit-symbol-demand.mjs [--cells A,B] [--zoom 14] " +
        "[--date YYYY-MM-DD] [--scratch DIR] [--manifest FILE] [--report FILE]",
    );
    return;
  }

  const gdal = resolveGdal();
  const geoDir = path.join(args.scratch, "symbol-audit", "geo");
  fs.mkdirSync(geoDir, { recursive: true });

  const catalogueIds = new Set(SYMBOL_CATALOGUE.map((candidate) => candidate.symbol_id));
  const stats = new Map(
    SYMBOL_CATALOGUE.map((candidate) => [candidate.symbol_id, { featureCount: 0, tiles: new Set() }]),
  );
  const layerTotals = {};
  const layerCells = {};
  const layerByCell = {};
  const attributes = {};
  const sampleCells = [];
  const unmapped = [];
  let totalFeatures = 0;

  for (const cell of args.cells) {
    const file = findCellFile(args.scratch, cell);
    if (!file) {
      console.error(`Symbol audit FAILED — cell ${cell} is not staged under ${args.scratch}/enc/${cell}`);
      process.exit(1);
    }
    const counts = cellLayers(gdal, file);
    const usageBand = cellUsageBand(gdal, file);
    const extent = cellExtent(gdal, file);
    const cellFeatures = Object.values(counts).reduce((sum, n) => sum + n, 0);
    totalFeatures += cellFeatures;
    sampleCells.push({
      cell,
      usage_band: usageBand,
      extent,
      features: cellFeatures,
      layers: Object.keys(counts).length,
    });
    for (const [layer, count] of Object.entries(counts)) {
      layerTotals[layer] = (layerTotals[layer] ?? 0) + count;
      layerCells[layer] = (layerCells[layer] ?? 0) + 1;
      (layerByCell[layer] = layerByCell[layer] ?? {})[cell] = count;
    }
    for (const layer of SYMBOL_LAYERS) {
      if (!counts[layer]) continue; // absent in this cell — measured absence, zero demand
      const features = loadLayerFeatures(gdal, geoDir, cell, file, layer);
      if (features === null) continue;
      for (const feature of features) {
        const props = feature.properties ?? {};
        const key = attributeKey(layer, props);
        (attributes[layer] = attributes[layer] ?? {});
        attributes[layer][key] = (attributes[layer][key] ?? 0) + 1;
        const symbolId = mapFeature(layer, props);
        if (!symbolId || !catalogueIds.has(symbolId)) {
          unmapped.push({ cell, layer, symbol_id: symbolId, key });
          continue;
        }
        const stat = stats.get(symbolId);
        stat.featureCount += 1;
        const bbox = geometryBbox(feature.geometry);
        if (bbox) {
          for (const tile of tilesForBbox(bbox, args.zoom)) stat.tiles.add(tile);
        }
      }
    }
  }

  if (unmapped.length > 0) {
    console.error(
      `Symbol audit FAILED — ${unmapped.length} feature(s) in symbol-bearing layers did not map:`,
    );
    for (const entry of unmapped.slice(0, 20)) {
      console.error(`  ${entry.cell} ${entry.layer} (${entry.key}) → ${entry.symbol_id ?? "null"}`);
    }
    process.exit(1);
  }

  const symbols = SYMBOL_CATALOGUE.map((candidate) => {
    const stat = stats.get(candidate.symbol_id);
    const hits = stat.tiles.size;
    const core = hits > 0;
    if (core && candidate.outOfRegion) {
      console.warn(
        `warning: ${candidate.symbol_id} was marked out-of-region but has ${hits} tile hit(s) — keeping it core`,
      );
    }
    const status = core ? "core" : candidate.outOfRegion ? "pruned_out_of_region" : "pruned_zero_hit";
    return {
      symbol_id: candidate.symbol_id,
      tier: core ? candidate.tier : 3,
      pivot: candidate.pivot,
      tile_hit_count: hits,
      status,
      label: candidate.label,
      family: candidate.family,
      feature_count: stat.featureCount,
      s57: candidate.s57,
    };
  });

  const byStatus = { core: 0, pruned_zero_hit: 0, pruned_out_of_region: 0 };
  for (const symbol of symbols) byStatus[symbol.status] += 1;
  const coreTier1 = symbols.filter((s) => s.status === "core" && s.tier === 1).length;
  const coreTier2 = symbols.filter((s) => s.status === "core" && s.tier === 2).length;

  const manifest = {
    schema_version: 1,
    pack_id: "routepro-gulf-symbols",
    pack_version: 1,
    region: "Gulf of America — Louisiana / Texas coastal and offshore",
    reference_zoom: args.zoom,
    audit_date: args.date,
    tile_hit_method: `distinct z${args.zoom} Web Mercator tiles whose cell intersects a mapped feature's bounding box; a point feature counts its single tile`,
    sample_cells: sampleCells,
    tiers: {
      "1": "primary navigation & safety marks",
      "2": "secondary operational marks",
      "3": "reserve — pruned (zero hit or out of region)",
    },
    counts: {
      total: symbols.length,
      core: byStatus.core,
      core_tier_1: coreTier1,
      core_tier_2: coreTier2,
      pruned_zero_hit: byStatus.pruned_zero_hit,
      pruned_out_of_region: byStatus.pruned_out_of_region,
    },
    symbols,
  };
  fs.mkdirSync(path.dirname(args.manifest), { recursive: true });
  fs.writeFileSync(args.manifest, `${JSON.stringify(manifest, null, 2)}\n`);

  const report = {
    schema_version: 1,
    audit_date: args.date,
    reference_zoom: args.zoom,
    cells: sampleCells,
    layer_totals: layerTotals,
    layer_cell_counts: layerCells,
    layer_by_cell: layerByCell,
    attribute_histograms: attributes,
    symbol_demand: Object.fromEntries(
      SYMBOL_CATALOGUE.map((candidate) => [
        candidate.symbol_id,
        {
          feature_count: stats.get(candidate.symbol_id).featureCount,
          tile_hit_count: stats.get(candidate.symbol_id).tiles.size,
        },
      ]),
    ),
  };
  fs.mkdirSync(path.dirname(args.report), { recursive: true });
  fs.writeFileSync(args.report, `${JSON.stringify(report, null, 2)}\n`);

  const topLayers = Object.entries(layerTotals)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([layer, count]) => `${layer} ${count}`)
    .join(" · ");
  const topSymbols = symbols
    .filter((symbol) => symbol.status === "core")
    .sort((a, b) => b.tile_hit_count - a.tile_hit_count || b.feature_count - a.feature_count)
    .slice(0, 15)
    .map((symbol) => `${symbol.symbol_id} ${symbol.tile_hit_count} tiles/${symbol.feature_count} feat`)
    .join("\n    ");

  console.log(
    `Symbol demand audit — ${sampleCells.length} cells, ${totalFeatures} features, ` +
      `${Object.keys(layerTotals).length} S-57 layers`,
  );
  console.log(`  layers (top): ${topLayers}`);
  console.log(
    `  symbols: ${symbols.length} candidates — core ${byStatus.core} (tier 1 ${coreTier1}, tier 2 ${coreTier2}), ` +
      `pruned_zero_hit ${byStatus.pruned_zero_hit}, pruned_out_of_region ${byStatus.pruned_out_of_region}`,
  );
  if (byStatus.core < 30 || byStatus.core > 60) {
    console.warn(`  warning: core count ${byStatus.core} is outside the 30–60 target`);
  }
  console.log(`  top core symbols (z${args.zoom} tile hits):\n    ${topSymbols}`);
  console.log(`  manifest: ${path.relative(REPO_ROOT, args.manifest)}`);
  console.log(`  report:   ${path.relative(REPO_ROOT, args.report)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}






