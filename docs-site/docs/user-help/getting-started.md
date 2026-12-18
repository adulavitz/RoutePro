---
sidebar_position: 2
title: Getting started
description: First run, the two windows, and where state is kept.
---

# Getting started

## 1. Open the application

Launching the application opens the **dashboard** — the workspace window with the
header bar and the hero panel. The dashboard is the only window that exists at
start-up.

## 2. Two windows, two jobs

| Window | What it is for |
| --- | --- |
| **Dashboard** | The workspace itself: the full-bleed chart surface, the slide-out setup drawer (Display, Charts and Workspace actions), and the status bar. |
| **Settings** | A separate native window that opens **on demand** — it is not part of the dashboard. |
| **Documentation** | This site, in its own window, loaded from assets inside the application. |

The Settings window is a real operating-system window: it has its own taskbar
entry, it can be dragged beyond the dashboard's edges, and closing it never closes
the dashboard. Clicking the gear a second time brings the existing window forward
instead of opening a duplicate.

## 3. Change the display scheme and theme

The slide-out setup drawer (open the handle on the left edge of the chart) → **Display**
carries the Day / Dusk / Night chart scheme and the brightness slider. Settings →
**Appearance** carries the same scheme. The scheme also sets the application theme —
Day uses the light theme, Dusk and Night use the dark theme — and the choice is written
straight through to the Rust backend, which stores it and broadcasts the change to every
window, so the dashboard and the Settings window can never disagree and the native window
frame is re-tinted too.

## 4. Where your preferences live

Preferences are stored by the backend in the platform's application-data
directory, in a file named `settings.json`, with an epoch-second timestamp of the
last successful save. Nothing is stored in the browser's local storage as a source
of truth; the app-data file is authoritative.

- **Windows:** `%APPDATA%` for the installation's bundle identifier
- **macOS:** `~/Library/Application Support/<bundle identifier>`
- **Linux:** `~/.local/share/<bundle identifier>`

Settings → **About** prints the bundle identifier for the build you are running,
which is the folder name under those paths.

## 5. If something looks wrong

Open Settings → **Help**. The *Diagnostics & support* card names the log folder,
counts the log files, shows the size and the time of the newest record, and offers
the three ways to get that record to a human: copy it, mail it, or open the folder.
See **[Reading the log files](./support/diagnostics.md)**.
