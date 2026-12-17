# Chart / Archive Selection Mechanism — Design Proposal

**Status:** proposal only — no selection UI and no `V004__chart_archives.sql` were implemented in
Phase 5. Written 2026-12-17 after the multi-tile stitching verification.

## 1. Current baseline (measured)

- **Available metadata today:** PMTiles header (bounds, centre, min/max zoom, compression, addressed
  tiles, clustered), metadata (`name`, `description`, `vector_layers`, `tilestats`), file information
  (`file_name`, `bytes`), and the content-derived `archive_id`.
- **What the front end already receives:** `ChartArchiveInfo` and `ChartCoverage` in
  `src/types.ts` (`archive_id`, `title`, `bounds`, `min_zoom`, `max_zoom`, `is_active`), a
  `ChartStatus.coverage` list, and the map's coverage-outline layers built from it.
- **What is missing today:** the cell codes exist only as free text inside the archive
  `description` (`"… (S-57 ENC: US5CA1LC, US4CA1ER)"`); there is no structured `cells`, `region`,
  `state`/`sector` or `catalog_number` field, and `ChartArchiveInfo` does not carry one.
- **Store prerequisite — important:** `chart_store.rs` currently **retires the previous archive on
  swap** (`activate` moves it to `.obsolete` and startup sweeps orphans), so in practice only one
  installed archive persists. A selection mechanism among installed archives requires retaining
  multiple immutable `chart-<archive_id>.pmtiles` files and making activation a pointer change;
  otherwise the list has at most one row. The future `chart_archives` table with `is_active` is the
  natural home for that state.
- **Constraints:** offline/shipboard, all metadata local, SQL only in Rust (Rule 11), UI only from
  the Watermelon component set and tokens (Rule 7), no new capability scope or dependency.

## 2. Option 1 — By Region (maritime region / ocean basin / coast / custom bounding box)

**Metadata source now:** the archive header `bounds` gives a spatial extent; there is **no region
name** in the archive unless the pipeline writes one (a structured `region` metadata field) or a
static region table maps bboxes/polygons. `TileStats` does not help. A "click an area/outline"
filter can work purely from the existing coverage bounds.
**Mapping to `V004__chart_archives.sql`:** add `region` (text or JSON tag) and keep numeric bounds
columns; a region filter is a column match or a spatial query in Rust. The selected row shape stays
`ChartCoverage`.

**Trade-offs**
- *Offline / shipboard speed:* all local; bbox/region intersection is trivial and fast. A curated
  region list is static; a custom bbox needs interactive state (draw, save, clear) and more UI.
- *Clarity with multiple archives:* good for broad discovery ("California coast", "West Coast");
  weak for nested/overlapping cells (harbor and approach both match the same region); boundaries
  are ambiguous near the edge of a region.
- *UI simplicity:* medium. Region list or map-outline selection is simple; a custom bounding-box
  workflow is the expensive part and is rarely needed for the first cut.

## 3. Option 2 — By State / Coastal Sector

**Metadata source now:** no structured field. A NOAA ENC cell code carries a region/state-like
segment (e.g. `US4CA1ER`), but deriving state/sector from it needs a validated mapping, not a guess
(Rule 8); the only current location is the free-text description. The pipeline's per-cell
`DSID` layer already provides `DSID_INTU` (usage band), `DSID_DSNM` and title; state/sector would
need to be added from a catalogue mapping or explicit pipeline metadata.
**Mapping to `V004`:** `chart_archives.cells` (JSON/text list), `state` / `sector` columns
(indexed); selection is a facet match. The same DTO can expose them once.

**Trade-offs**
- *Offline / shipboard speed:* instant; tiny vocabulary; no geometry.
- *Clarity with multiple archives:* familiar for US operators; poor outside the US or for an
  archive that spans states/sectors; nested harbor + approach cells share a sector, so it cannot
  disambiguate scale on its own.
- *UI simplicity:* high — one facet/dropdown (`Combobox`/`RadioGroup`) or chips.

## 4. Option 3 — By Catalog Number / Archive ID / Cell Code

**Metadata source now:** `archive_id` is a content-derived hash — a stable cache key, opaque to a
human, and it changes when the archive is rebuilt, so it must not be offered as a user choice;
`file_name` is operator-chosen (stem); cell codes are in free-text `description`. A structured
`cells` array (and optional `catalog_number`) must be added at pipeline time and read in Rust.
**Mapping to `V004`:** `archive_id` as PK, `cells` JSON/text, optional `catalog_number`, indexed
prefix search; the exact-match query is straightforward SQL in Rust.

**Trade-offs**
- *Offline / shipboard speed:* fastest exact lookup, keyboard-first, no geometry; avoids the
  per-status cost of re-opening every installed archive once rows are persisted or cached.
- *Clarity with multiple archives:* best when the operator already knows the chart/cell number or
  catalog number; worst for discovery ("what covers Santa Barbara Island?"); an archive ID is a
  support/debug value, never a menu label.
- *UI simplicity:* high — one search `Combobox`/`Input`; honest "no archive matches" message needed.

## 5. Option 4 — Hybrid / Combined

**Shape:** one **Installed archives catalog** (panel/drawer) listing every installed archive with
title, cell code(s)/catalog number when available, zoom range, bytes and an active `Badge`; a single
search/filter box matching title, file name, cell code/catalog number and region/state tags; facet
chips/dropdowns when those tags exist; and the existing map coverage outlines as a spatial selector
that selects the matching catalog row. The list is the keyboard-accessible source of truth; an
explicit **Activate** action changes the active archive (a map click alone never silently swaps).

**Metadata source now:**
- Use `ChartStatus.coverage` (already measured from each installed archive's header) for the list.
- Add structured pipeline metadata for the fields today's header lacks: `cells` (from `--cells`),
  optional `region`, `state`/`sector`, `catalog_number`; `ChartArchive::open` reads them into
  `ChartArchiveInfo` / `ChartCoverage`, mirrored in `src/types.ts`.
- Do not parse free-text `description`; if the structured fields are absent the UI says so honestly
  rather than guessing.

**Mapping to `V004`:** `chart_archives` rows carry `archive_id`, `file_name`, `title`, `bytes`,
bounds, `min_zoom`, `max_zoom`, `cells`, optional `region`/`state`/`catalog_number`,
`installed_epoch_secs`, `is_active`. `installed_coverage()` (or a list command) reads rows in Rust
instead of opening every file per status; the catalog component keeps the same DTO shape, so the
front end does not change when the row source moves from headers to SQL.

**Trade-offs**
- *Offline / shipboard speed:* all local; instant for tens of archives; header scan per status is
  O(N) today (already noted in the Phase 4 review) and is removed by the `V004` row source or a
  small in-memory cache. No network, no geocoder.
- *Clarity with multiple archives:* best — title/cell/zoom/active metadata plus map context;
  nested harbor/approach cells are distinguishable by zoom range and outline.
- *UI simplicity:* medium-high — one catalog surface + one search + map selection; it avoids four
  separate navigation models. It needs one new Rust command to activate an installed archive by
  `archive_id` (never by path) and the store-retention change noted in §1.

## 6. Recommendation

**Adopt Option 4, staged, after multi-tile stitching is confirmed:**

1. **Store retention first** (or with `V004`): activation flips `is_active`; installed
   `chart-<id>.pmtiles` stay until an explicit remove; no implicit retire on swap.
2. **Stage 1 — catalog list + search:** a Watermelon-only catalog over `ChartStatus.coverage` with
   title/cells/zoom/active `Badge` and a single search field; activate an installed archive by
   `archive_id` through a new Rust command (path validation not involved; SQL stays in Rust).
3. **Stage 2 — map outline selection:** reuse the existing `chart-coverage` GeoJSON source; clicking
   an outline selects the catalog row (a wider invisible hit layer or query tolerance may be needed
   for thin outlines); activation remains the explicit button.
4. **Stage 3 — `V004`:** migration + `MIGRATIONS` entry + schema test; structured rows become the
   queryable source for region/state/cells/catalog filters; UI unchanged.

### Self-critique of the proposed surface (interface-design-and-review)

1. **Focus & Keyboard Navigation Check:** design intent is a list first with a real `Combobox`/
   `Input` and `Button`; Escape returns to the filter, selection never traps focus. *Verdict: planned,
   not implemented — no code yet, so not claimed as verified.*
2. **Visual Clutter & Layout Check:** one catalog + one filter + one explicit action; region/state
   chips appear only when metadata exists; no form/table/manager stack on one pane. *Verdict: design
   passes on paper; visual confirmation is owed when built.*
3. **Field Ambiguity Check:** labels name what is filtered ("Title, cell code, region"); archive ID
   is shown as metadata, never as a searchable primary name; absent tags are stated as "not
   recorded" rather than guessed. *Verdict: planned; verify copy against real archives.*
4. **Mouse Interaction & State Check:** clicking a map outline selects a row without changing the
   active archive; only the explicit Activate button swaps, and the active row keeps its state.
   *Verdict: planned; requires the native interactive check when implemented.*

## 7. Deliberately left out of this proposal

- No selection UI component, no `activate_installed_chart` command, no store-retention change and
  no `V004` migration are implemented in Phase 5.
- No external geocoder, place-name database or network lookup — shipboard/offline first.
- No region polygon dataset; a curated region tag/mapping is a later data decision.

