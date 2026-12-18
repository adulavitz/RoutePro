---
sidebar_position: 3
title: Using the dashboard
description: The setup drawer actions, the chart surface, and how notices behave.
---

# Using the dashboard

## The setup drawer

There is no top header bar: the chart runs edge to edge and the slide-out setup drawer on
the chart's left edge carries the workspace actions.

| Control | What it does |
| --- | --- |
| **Display** | Day / Dusk / Night chart scheme (which also sets the application theme) and the brightness slider. |
| **Charts** | The active archive record, *Swap chart archive…* and *Return to chart*. |
| **Workspace** | Opens the Settings window, Vessel settings, Support, About or this documentation in their own native windows. |

Support and diagnostics are a section inside Settings (rail → **Support**), so the
Workspace section opens that one door rather than a second support surface.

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
