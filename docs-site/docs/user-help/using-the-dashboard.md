---
sidebar_position: 3
title: Using the dashboard
description: The header actions, the hero panel, and how notices behave.
---

# Using the dashboard

## The header bar

| Control | What it does |
| --- | --- |
| ☀️ / 🌙 | Switches between the dark maritime theme and the light remap. The choice is persisted by the backend. |
| 📚 | Opens this documentation in its own native window, offline. |
| ⚙️ | Opens — or re-focuses — the Settings window. Support and diagnostics are a section inside it (rail → **Support**). |

The bar carries no separate support button: support is a section of Settings, so the
gear is the one way in and a second glyph would only re-open the same window.

## The hero panel

The hero panel is the workspace's empty state. It names the template and lists the
stack it was built from, and it carries the same **Open Application Settings**
action as the gear, so the first-run path does not depend on the operator finding
an icon in the header.

## Notices

Two kinds of notice exist, and they behave differently on purpose:

- **Persistent notices** are inline, at the top of the workspace. They stay until
  the condition behind them goes away — for example the amber *Offline preview*
  banner, which appears when the interface is running without its native backend.
- **Transient acknowledgements** appear in the corner for a few seconds to confirm
  an action that really happened, such as saving a preference. A *failure* is never
  transient: it stays on screen until you dismiss it, because a failure that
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
