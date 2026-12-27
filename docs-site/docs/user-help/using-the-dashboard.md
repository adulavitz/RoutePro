---
sidebar_position: 3
title: Using the dashboard
description: The setup drawer actions, the chart surface, and how notices behave.
---

# Using the dashboard

## The setup drawer

There is no top header bar: the chart runs edge to edge and the slide-out setup drawer on
the chart's left edge is the one navigation surface. Open it with the handle on the chart's
left edge; its rail carries the top-level modules:

| Module | What it holds |
| --- | --- |
| **Charts** | The chart itself, in four tabs: **Display**, **Depths & Bathymetry**, **Features & Symbols** and **Catalog & Overlays**. |
| **Voyage Planning** | Reserved — no route, waypoint or passage tools are built yet. |
| **Hydro & Met** | The tide and current station switches. No tide or current data source is configured, so nothing is drawn. |
| **Vessel & Resources** | Two views: **Vessel** (the vessel record on three sub-pages — Identity & Compliance, Dimensions & Clearance, Propulsion & Hydrostatics) and **Units** (distance, depth, speed, sounding rounding and the saved-for-later formats). |
| **Help & Support** | Opens the Settings window, Vessel settings, Support, About or this documentation in their own native windows. |

Inside **Charts**, the four tabs are:

| Tab | What it holds |
| --- | --- |
| **Display** | The brightness slider, the display category (the segmented Base / Standard / Other buttons) and the map's zoom-buttons switch. The Day / Dusk / Night theme preview buttons sit just above the tabs, so the chart scheme — which also sets the application theme — stays visible whichever tab is open. |
| **Depths & Bathymetry** | The depth shading and the shallow / safety / deep contour thresholds. |
| **Features & Symbols** | The chart text groups, the boundary and point-symbol style, and the feature switches (safety fairways, maritime boundaries, restricted areas, cautionary notes, seabed features, data accuracy notes, cables, pipelines, light sectors). |
| **Catalog & Overlays** | The archive actions first (*Chart catalog…*, *Install chart archive file…*, and *Return to chart* when the view is off the chart), then the active chart — its full properties behind the row's ⓘ button — the scale lock, the catalog staleness threshold, automatic ENC conversion and the overlay switches. |

Every row states the value in effect beside its label, and each ⓘ button explains the row
without turning the drawer into a page of prose.

Support and diagnostics are a section inside Settings (rail → **Support**), so the
Help & Support module opens that one door rather than a second support surface.

## The chart surface

The chart fills the workspace: the map canvas, the adaptive nautical ruler (bottom-left),
the cursor HUD capsule (bottom-centre — Zoom, Lat, Lon, Scale) and the chart notices
(top-right). The status bar under it carries the warning flags and the steady chart
telemetry.

## Notices

Two kinds of notice exist, and they behave differently on purpose:

- **Persistent notices** are the status bar's warning flags and message — for example the
  amber *Offline preview* state, which appears when the interface is running without its
  native backend.
- **Transient acknowledgements** appear in the corner for a few seconds to confirm
  an action that really happened, such as saving a preference. A *failure* is never
  transient: it stays on screen until it is resolved, because a failure that
  disappears on its own is a failure nobody can act on.

## Saving preferences

Every control in Settings saves immediately — there is no Save button to forget.
The status chip in the Settings header tells you the state at a glance:

| Chip | Meaning |
| --- | --- |
| **Defaults** | Nothing has been saved yet; built-in defaults are in effect. |
| **Saving…** | A write is in flight. Controls are disabled until it lands. |
| **Saved** | The backend confirmed the write. The footer shows when, and in which timezone. |

If a write fails, a red notice names the reason instead of silently discarding the
change.
