# Symbol-Pack Demand Audit — Gulf of America (LA/TX coastal focus)

**Date:** 2026-12-18 · **Script:** `scripts/chart-pipeline/audit-symbol-demand.mjs` · 
**Manifest:** `src/assets/symbols/symbol-manifest.json` (`routepro-gulf-symbols` v1) · **Gate:** `npm run check:symbols`

## 1. Purpose

Measure what the Louisiana / Texas Gulf chart data actually demands *before* a single sprite is drawn:
a layer / feature / attribute histogram over representative NOAA ENC cells, a demand-mapped symbol
manifest with measured `tile_hit_count`s, and an explicit prune list for zero-hit and out-of-region
glyphs (ice, polar, cardinal buoyage, unused variants). The target is a small original MapLibre
sprite atlas of ~30–60 core icons instead of importing the full IHO catalogue.

## 2. Sample cells

Eight public-domain NOAA ENC cells, downloaded from `https://charts.noaa.gov/ENCs/<CELL>.zip` and
extracted under the gitignored `tile-sandbox-eval/scratch/enc/<CELL>/` (the same provenance pattern as
Phase 0). They cover both states and all three relevant usage bands: harbour (5), approach (4) and
coastal/offshore (3), including the Mississippi Canyon offshore cell and the New Orleans / Houston /
Corpus Christi harbour channels.

## 3. Method

- **Reading.** GDAL 3.12.1 (`.tools/gdal`, S-57 driver): `ogrinfo -so -al` gives every layer and its
  feature count per cell; the 35 symbol-bearing S-57 classes are dumped per cell to gitignored
  GeoJSONSeq (`ogr2ogr -f GeoJSONSeq`) and parsed in Node. No network call is made by the script.
- **Layer/feature histogram.** Union feature counts across the 8 cells plus the number of cells
  in which each layer appears (82 S-57 layers present).
- **Attribute histogram.** Per symbol-bearing layer, the attribute columns that choose a symbol
  (`BOYLAT` BOYSHP × CATLAM × COLOUR; `BCNLAT` BCNSHP × CATLAM; `LIGHTS` COLOUR × CATLIT × LITCHR;
  `WRECKS` CATWRK × WATLEV; `OBSTRN` CATOBS × WATLEV; `OFSPLF` CATOFP; `PIPSOL` CATPIP × STATUS;
  `ACHARE` CATACH; `RESARE` CATREA; `MORFAC` CATMOR; `BOYSPP`/`BCNSPP` CATSPM, …).
- **Demand mapping.** Every feature in a symbol-bearing layer maps to exactly one candidate
  `symbol_id` (Region B ordering is the attribute's own: CATLAM 1 = port-hand → green, 2 =
  starboard-hand → red, 3 = preferred channel to starboard, 4 = preferred channel to port). An
  unmapped feature or unknown id fails the run — **0 unmapped** in this audit.
- **`tile_hit_count`.** Distinct z14 Web-Mercator tiles whose grid cell intersects the bounding box
  of a feature mapped to the symbol, deduplicated across all sample cells. A point feature counts its
  single tile; an area/line symbol (fairway, anchorage, pipeline) counts the tiles its extent touches.
- **Status / tiers.** `core` when `tile_hit_count > 0`; otherwise `pruned_zero_hit`, or
  `pruned_out_of_region` for ice/polar candidates (all zero-hit). Pruned rows stay in the manifest so
  a future re-audit can flip them. Tier 1 = primary navigation & safety, tier 2 = secondary
  operational, tier 3 = reserve (pruned). Pivot is `[0.5, 0.5]` (normalized centre anchor; point
  marks centred on the charted position, area/line pattern tiles centre-anchored).

## 4. Headline results

- **8 cells · 7,723 features · 82 S-57 layers.**
- **81 symbol candidates → 52 core icons** (tier 1: 30, tier 2: 22) — inside the 30–60 target;
  **24 pruned zero-hit** and **5 pruned out-of-region**.
- **Highest demand (z14 tiles / features):** `pipeline_active` 3,493 / 665 · `safety_fairway` 2,416 / 51 ·
  `pipeline_disused` 2,010 / 805 · `restricted_area` 971 / 7 · `anchorage_area` 418 / 16 ·
  `obstruction_generic` 280 / 381 · `platform_production` 131 / 154 · `wreck_dangerous` 91 / 114 ·
  `obstruction_wellhead` 65 / 66 · `obstruction_fish_haven` 57 / 30 · `platform_generic` 55 / 69.
- **Priority families measured.** Lateral marks: 54 buoys + 65 beacons, all pillar / stake / pile /
  conical / can shapes; lights: 213 (green 72, red 60, white 59, yellow 22);
  wrecks: 186 (dangerous 114, non-dangerous 35, hull showing 27, mast 8, remains 2);
  obstructions: 548 (wellhead 66, snag 58, fish haven 30, foul area 13, unspecified 381);
  offshore platforms: 223 (production 154, unspecified 69); pipelines: 1,470 (disused 805, active 665),
  plus 6 pipeline areas and 9 overhead lines; safety fairways: 51; anchorages: 16; TSS: 5.
- **Pruned.** Cardinal buoyage (`BOYCAR`, `BCNCAR`) and every ice/polar class (`BOYICE`, `ICEARE`,
  `SEAICE`, `ICEBRG`, `OBSTRN CATOBS=8`) measured **zero** hits — the LA/TX sample never calls them.
  Zero-hit in-family variants are also pruned and recorded (preferred-channel-to-port buoy/beacon,
  generic lateral fallbacks, safe-water/isolated-danger beacons, wreck without CATWRK, tanker
  anchorage, oil-rig / FPSO platform variants, drying rock, other-colour light, etc.).
- **Editorial note on CATSPM 53/55/56.** NOAA's cells use CATSPM codes 53 (private lighted buoys,
  white+orange), 55 (aquaculture farm marks) and 56 (artificial reef) that GDAL's S-57 expected-input
  table does not name; they are mapped to `special_mark_general` and the raw values remain in the
  attribute histogram.

## 5. Measured tables

### Sample cells

| Cell | Band | Extent (W, S, E, N) | Features | Layers |
| --- | --- | --- | ---: | ---: |
| `US5MSYBA` | 5 | -90.300, 29.925, -90.225, 30.000 | 579 | 42 |
| `US5HOUCH` | 5 | -94.950, 29.550, -94.875, 29.625 | 478 | 39 |
| `US5CRPBB` | 5 | -97.500, 27.750, -97.425, 27.825 | 613 | 43 |
| `US4TX1MK` | 4 | -94.800, 29.100, -94.500, 29.400 | 1259 | 66 |
| `US4TX1MM` | 4 | -94.200, 29.100, -93.900, 29.400 | 244 | 19 |
| `US3LA1BC` | 3 | -91.200, 27.600, -90.000, 28.800 | 1783 | 29 |
| `US3LA1CD` | 3 | -90.000, 28.800, -88.800, 30.000 | 2207 | 56 |
| `US3TX1DC` | 3 | -96.000, 28.800, -94.800, 30.000 | 560 | 40 |

### Layer histogram (union across the 8 cells, sorted by feature count)

| Layer | Features | Cells |
| --- | ---: | ---: |
| `PIPSOL` | 1470 | 7 |
| `COALNE` | 781 | 6 |
| `LNDARE` | 581 | 6 |
| `OBSTRN` | 548 | 8 |
| `DEPCNT` | 529 | 8 |
| `DEPARE` | 526 | 8 |
| `SLCONS` | 415 | 6 |
| `SBDARE` | 319 | 7 |
| `OFSPLF` | 223 | 5 |
| `LIGHTS` | 213 | 7 |
| `WRECKS` | 186 | 7 |
| `M_QUAL` | 176 | 8 |
| `LNDRGN` | 168 | 5 |
| `BUAARE` | 130 | 5 |
| `SOUNDG` | 130 | 8 |
| `MORFAC` | 125 | 6 |
| `SEAARE` | 98 | 8 |
| `DAYMAR` | 90 | 5 |
| `BCNLAT` | 65 | 4 |
| `RIVERS` | 63 | 4 |
| `BCNSPP` | 62 | 5 |
| `PILPNT` | 56 | 6 |
| `BOYLAT` | 54 | 5 |
| `BUISGL` | 51 | 3 |
| `FAIRWY` | 51 | 8 |
| `SILTNK` | 43 | 5 |
| `BOYSPP` | 39 | 4 |
| `DRGARE` | 39 | 4 |
| `DMPGRD` | 34 | 4 |
| `DYKCON` | 33 | 5 |
| `LAKARE` | 33 | 6 |
| `LNDMRK` | 29 | 5 |
| `BRIDGE` | 20 | 3 |
| `C_AGGR` | 20 | 4 |
| `CTNARE` | 20 | 5 |
| `NAVLNE` | 19 | 4 |
| `HRBFAC` | 17 | 2 |
| `RECTRC` | 17 | 4 |
| `UNSARE` | 17 | 3 |
| `ACHARE` | 16 | 4 |
| `MAGVAR` | 16 | 8 |
| `MARCUL` | 15 | 2 |
| `RESARE` | 14 | 5 |
| `TESARE` | 14 | 3 |
| `RETRFL` | 13 | 1 |
| `PIPOHD` | 9 | 1 |
| `ADMARE` | 8 | 4 |
| `DSID` | 8 | 8 |
| `M_COVR` | 8 | 8 |
| `M_NPUB` | 8 | 8 |
| `M_NSYS` | 8 | 8 |
| `CBLARE` | 7 | 3 |
| `CONZNE` | 7 | 5 |
| `COSARE` | 7 | 5 |
| `DISMAR` | 7 | 2 |
| `EXEZNE` | 7 | 5 |
| `PIPARE` | 6 | 3 |
| `SNDWAV` | 6 | 3 |
| `CANALS` | 5 | 2 |
| `FOGSIG` | 5 | 3 |
| `RTPBCN` | 4 | 2 |
| `TOPMAR` | 4 | 4 |
| `BOYSAW` | 3 | 3 |
| `GATCON` | 3 | 1 |
| `NEWOBJ` | 3 | 1 |
| `UWTROC` | 3 | 3 |
| `C_ASSO` | 2 | 1 |
| `TSSBND` | 2 | 1 |
| `TSSLPT` | 2 | 1 |
| `AIRARE` | 1 | 1 |
| `BOYISD` | 1 | 1 |
| `CBLOHD` | 1 | 1 |
| `CBLSUB` | 1 | 1 |
| `CGUSTA` | 1 | 1 |
| `CONVYR` | 1 | 1 |
| `CTSARE` | 1 | 1 |
| `DAMCON` | 1 | 1 |
| `PONTON` | 1 | 1 |
| `PRCARE` | 1 | 1 |
| `RDOSTA` | 1 | 1 |
| `SMCFAC` | 1 | 1 |
| `TSEZNE` | 1 | 1 |

### Core symbol demand (status `core`, tier 1 then tier 2)

| symbol_id | Family | Tier | Features | z14 tiles |
| --- | --- | ---: | ---: | ---: |
| `pipeline_active` | pipeline | 1 | 665 | 3493 |
| `safety_fairway` | fairway | 1 | 51 | 2416 |
| `pipeline_disused` | pipeline | 1 | 805 | 2010 |
| `anchorage_area` | anchorage | 1 | 16 | 418 |
| `obstruction_generic` | obstruction | 1 | 381 | 280 |
| `platform_production` | platform | 1 | 154 | 131 |
| `wreck_dangerous` | wreck | 1 | 114 | 91 |
| `obstruction_wellhead` | obstruction | 1 | 66 | 65 |
| `platform_generic` | platform | 1 | 69 | 55 |
| `light_red` | light | 1 | 60 | 48 |
| `light_green` | light | 1 | 72 | 41 |
| `light_white` | light | 1 | 59 | 41 |
| `wreck_non_dangerous` | wreck | 1 | 35 | 35 |
| `obstruction_foul_area` | obstruction | 1 | 13 | 33 |
| `wreck_hull_showing` | wreck | 1 | 27 | 26 |
| `beacon_lat_starboard_stake` | lateral-beacon | 1 | 38 | 24 |
| `buoy_lat_starboard_pillar` | lateral-buoy | 1 | 26 | 24 |
| `buoy_lat_port_pillar` | lateral-buoy | 1 | 20 | 18 |
| `light_yellow` | light | 1 | 22 | 18 |
| `beacon_lat_port_stake` | lateral-beacon | 1 | 22 | 17 |
| `pipeline_area` | pipeline | 1 | 6 | 7 |
| `pipeline_overhead` | pipeline | 1 | 9 | 4 |
| `beacon_lat_starboard_pile` | lateral-beacon | 1 | 3 | 3 |
| `buoy_lat_starboard_conical` | lateral-buoy | 1 | 4 | 3 |
| `buoy_safe_water` | safe-water | 1 | 3 | 3 |
| `buoy_lat_port_can` | lateral-buoy | 1 | 3 | 2 |
| `beacon_lat_port_pile` | lateral-beacon | 1 | 1 | 1 |
| `beacon_lat_starboard_lattice` | lateral-beacon | 1 | 1 | 1 |
| `buoy_isolated_danger` | isolated-danger | 1 | 1 | 1 |
| `buoy_pref_channel_starboard` | lateral-buoy | 1 | 1 | 1 |
| `restricted_area` | area | 2 | 7 | 971 |
| `obstruction_fish_haven` | obstruction | 2 | 30 | 57 |
| `safety_zone` | area | 2 | 7 | 55 |
| `tss_lane` | tss | 2 | 3 | 55 |
| `tss_boundary` | tss | 2 | 2 | 54 |
| `special_mark_general` | special-mark | 2 | 61 | 50 |
| `daymark` | mark | 2 | 90 | 44 |
| `obstruction_snag` | obstruction | 2 | 58 | 37 |
| `pilot_boarding` | pilot | 2 | 56 | 32 |
| `special_mark_leading` | special-mark | 2 | 30 | 19 |
| `mooring_dolphin` | mooring | 2 | 86 | 15 |
| `mooring_buoy` | mooring | 2 | 29 | 10 |
| `special_mark_anchorage` | special-mark | 2 | 8 | 7 |
| `wreck_mast_showing` | wreck | 2 | 8 | 6 |
| `fog_signal` | signal | 2 | 5 | 5 |
| `racon` | signal | 2 | 4 | 4 |
| `topmark` | mark | 2 | 4 | 4 |
| `mooring_post` | mooring | 2 | 10 | 2 |
| `rock_submerged` | rock | 2 | 2 | 2 |
| `special_mark_pipeline` | special-mark | 2 | 2 | 2 |
| `wreck_distributed_remains` | wreck | 2 | 2 | 2 |
| `rock_awash` | rock | 2 | 1 | 1 |

### Pruned candidates

| symbol_id | Status | S-57 source |
| --- | --- | --- |
| `buoy_lat_port_generic` | pruned_zero_hit | BOYLAT CATLAM=1 (unmatched shape) |
| `buoy_lat_starboard_generic` | pruned_zero_hit | BOYLAT CATLAM=2 (unmatched shape) |
| `buoy_pref_channel_port` | pruned_zero_hit | BOYLAT CATLAM=4 |
| `buoy_lateral_unspecified` | pruned_zero_hit | BOYLAT without CATLAM |
| `beacon_lat_port_generic` | pruned_zero_hit | BCNLAT CATLAM=1 (unmatched shape) |
| `beacon_lat_starboard_generic` | pruned_zero_hit | BCNLAT CATLAM=2 (unmatched shape) |
| `beacon_pref_channel_starboard` | pruned_zero_hit | BCNLAT CATLAM=3 |
| `beacon_pref_channel_port` | pruned_zero_hit | BCNLAT CATLAM=4 |
| `beacon_lateral_unspecified` | pruned_zero_hit | BCNLAT without CATLAM |
| `beacon_safe_water` | pruned_zero_hit | BCNSAW |
| `beacon_isolated_danger` | pruned_zero_hit | BCNISD |
| `buoy_cardinal` | pruned_zero_hit | BOYCAR |
| `beacon_cardinal` | pruned_zero_hit | BCNCAR |
| `light_other` | pruned_zero_hit | LIGHTS other COLOUR |
| `wreck_unspecified` | pruned_zero_hit | WRECKS without CATWRK |
| `obstruction_diffuser` | pruned_zero_hit | OBSTRN CATOBS=3 |
| `obstruction_crib` | pruned_zero_hit | OBSTRN CATOBS=4 |
| `obstruction_ice_boom` | pruned_out_of_region | OBSTRN CATOBS=8 |
| `obstruction_ground_tackle` | pruned_zero_hit | OBSTRN CATOBS=9 |
| `platform_rig` | pruned_zero_hit | OFSPLF CATOFP=1 |
| `platform_fpso` | pruned_zero_hit | OFSPLF CATOFP=8 |
| `anchorage_tanker` | pruned_zero_hit | ACHARE CATACH=3 |
| `rock_drying` | pruned_zero_hit | UWTROC other WATLEV |
| `mooring_generic` | pruned_zero_hit | MORFAC other CATMOR |
| `buoy_ice` | pruned_out_of_region | BOYICE or BOYLAT BOYSHP=8 |
| `buoy_installation` | pruned_zero_hit | BOYINB |
| `ice_area` | pruned_out_of_region | ICEARE |
| `sea_ice` | pruned_out_of_region | SEAICE |
| `iceberg` | pruned_out_of_region | ICEBRG |

### Attribute histograms (symbol-bearing layers, top combinations)

| Layer | Features | Top attribute combinations |
| --- | ---: | --- |
| `BOYLAT` | 54 | `BOYSHP=4|CATLAM=2|COLOUR=3` × 26; `BOYSHP=4|CATLAM=1|COLOUR=4` × 20; `BOYSHP=1|CATLAM=2|COLOUR=3` × 4; `BOYSHP=2|CATLAM=1|COLOUR=4` × 3 |
| `BOYSAW` | 3 | `BOYSHP=4|COLOUR=3+1|COLPAT=2` × 3 |
| `BOYISD` | 1 | `BOYSHP=4|COLOUR=2+3+2|COLPAT=1` × 1 |
| `BOYSPP` | 39 | `BOYSHP=4|CATSPM=53|COLOUR=1+11` × 12; `BOYSHP=4|CATSPM=27|COLOUR=6` × 9; `BOYSHP=4|CATSPM=40|COLOUR=6` × 4; `BOYSHP=4|CATSPM=55|COLOUR=6` × 4 |
| `BCNLAT` | 65 | `BCNSHP=1|CATLAM=2|COLOUR=3` × 38; `BCNSHP=1|CATLAM=1|COLOUR=4` × 22; `BCNSHP=5|CATLAM=2|COLOUR=3` × 3; `BCNSHP=5|CATLAM=1|COLOUR=4` × 1 |
| `BCNSPP` | 62 | `BCNSHP=4|CATSPM=16|COLOUR=-` × 15; `BCNSHP=1|CATSPM=27|COLOUR=-` × 15; `BCNSHP=4|CATSPM=16|COLOUR=4` × 11; `BCNSHP=1|CATSPM=52|COLOUR=-` × 9 |
| `LIGHTS` | 213 | `COLOUR=3|CATLIT=-|LITCHR=2` × 33; `COLOUR=4|CATLIT=-|LITCHR=2` × 32; `COLOUR=1|CATLIT=-|LITCHR=2` × 29; `COLOUR=6|CATLIT=-|LITCHR=2` × 22 |
| `WRECKS` | 186 | `CATWRK=2|WATLEV=3|EXPSOU=-` × 72; `CATWRK=1|WATLEV=3|EXPSOU=1` × 33; `CATWRK=5|WATLEV=2|EXPSOU=-` × 24; `CATWRK=2|WATLEV=3|EXPSOU=1` × 22 |
| `OBSTRN` | 548 | `CATOBS=-|WATLEV=3|EXPSOU=-` × 163; `CATOBS=-|WATLEV=3|EXPSOU=1` × 124; `CATOBS=-|WATLEV=3|EXPSOU=2` × 68; `CATOBS=1|WATLEV=3|EXPSOU=-` × 45 |
| `UWTROC` | 3 | `WATLEV=3|EXPSOU=1` × 2; `WATLEV=5|EXPSOU=2` × 1 |
| `OFSPLF` | 223 | `CATOFP=2` × 154; `CATOFP=-` × 69 |
| `PIPSOL` | 1470 | `CATPIP=-|STATUS=4` × 805; `CATPIP=6|STATUS=1` × 548; `CATPIP=-|STATUS=-` × 69; `CATPIP=6|STATUS=-` × 29 |
| `PIPARE` | 6 | `RESTRN=2+6+24` × 6 |
| `PIPOHD` | 9 | `CATPIP=-` × 9 |
| `PILPNT` | 56 | `CATPLE=3` × 43; `CATPLE=-` × 13 |
| `FAIRWY` | 51 | `RESTRN=-|TRAFIC=4` × 37; `RESTRN=21|TRAFIC=4` × 12; `RESTRN=-|TRAFIC=3` × 1; `RESTRN=20|TRAFIC=4` × 1 |
| `ACHARE` | 16 | `CATACH=-` × 13; `CATACH=1` × 3 |
| `TSSBND` | 2 | `CATTSS=1` × 2 |
| `TSSLPT` | 2 | `CATTSS=1` × 2 |
| `TSEZNE` | 1 | `CATTSS=1` × 1 |
| `RESARE` | 14 | `CATREA=-|RESTRN=1` × 3; `CATREA=1|RESTRN=8` × 3; `CATREA=1|RESTRN=8+27` × 3; `CATREA=-|RESTRN=8` × 1 |
| `MORFAC` | 125 | `CATMOR=1` × 86; `CATMOR=7` × 29; `CATMOR=5` × 10 |
| `RTPBCN` | 4 | `CATRTB=2` × 4 |
| `FOGSIG` | 5 | `CATFOG=10` × 5 |
| `DAYMAR` | 90 | `CATCAM=-` × 90 |
| `TOPMAR` | 4 | `TOPSHP=3` × 3; `TOPSHP=4` × 1 |

## 6. Design implications (before drawing sprites)

- **Build the 52 core icons in tier order.** Tier 1 (30) covers the priority families: Region B
  lateral buoys/beacons, safe water, isolated danger, lights, wrecks, obstructions, platforms,
  pipelines, safety fairways and anchorages. Tier 2 (22) covers special-purpose marks, rocks, pilot
  boarding, TSS, mooring, daymarks/topmarks, RACON, fog signals and safety/restricted areas.
- **Some "symbols" are area/line patterns, not point icons.** `safety_fairway`, `anchorage_area`,
  `pipeline_active`/`pipeline_disused`, `pipeline_area`, `pipeline_overhead`, `tss_*`, `safety_zone`
  and `restricted_area` are drawn by MapLibre as `fill-pattern` / `line-pattern` (or hatched line
  layers) — the manifest still records their demand so the atlas can include pattern tiles where
  the style needs them. Point marks use `[0.5, 0.5]` pivots.
- **Do not import the IHO catalogue.** Every icon the manifest marks `core` has measured demand; the
  29 pruned rows are the evidence for what was deliberately left out.
- **Next steps (separate tasks, not part of this audit):** author the original 1x/2x sprite atlas from
  the manifest, wire `sprite` (or `addImage`) into `chartStyle.ts` using the `CHART_STYLE_SLOTS`
  anchors, and extend the converter whitelist for the newly demanded layers (OFSPLF, PIPSOL/PIPARE/
  PIPOHD, FAIRWY, ACHARE, BOYSAW/BOYSPD, BCNSPP, etc.).

## 7. Reproduce

```text
node scripts/chart-pipeline/audit-symbol-demand.mjs --date 2026-12-18
npm run check:symbols
```

The full layer-by-cell counts, attribute histograms and per-symbol demand JSON are in the gitignored
`tile-sandbox-eval/scratch/symbol-audit/audit-report.json`; the generated geometry cache is under
`tile-sandbox-eval/scratch/symbol-audit/geo/`.
