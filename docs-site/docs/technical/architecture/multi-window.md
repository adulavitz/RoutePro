---
sidebar_position: 2
title: Multi-window runtime
description: Why secondary windows are spawned at runtime, and the traps around it.
---

# Multi-window runtime

## Only one window is declared

`tauri.conf.json` declares exactly one window (`main`). Every other surface —
Settings, the documentation window — is created **at runtime** by an `async` Rust
command that returns a `WebviewWindowBuilder`-created window.

Why this is not a style preference:

1. **A config-declared window is a boot window.** Tauri builds every entry in
   `config.app.windows` inside `app::setup`, *before* the user's setup closure runs.
   A secondary window declared there therefore appears on every launch, races the
   main window's boot, and cannot be closed and reopened as a transient surface.
2. **A runtime window must be authorised.** A label absent from
   `src-tauri/capabilities/default.json` (`windows: [...]`) loads, but every IPC
   call it makes is denied. The capability lists `main`, `settings` and `docs`.
3. **Window lifecycle commands must be `async`.** A synchronous command body runs on
   the Win32 UI thread *inside the triggering webview's WebView2 IPC callback*.
   Creating or destroying a second webview controller from there is nested
   UI-thread work: the window presents white, never paints, and its frame chrome
   stops responding.

## One bundle, three windows

There is one HTML entry (`index.html`) and one bundle. `src/main.tsx` routes on two
independent keys:

- the **window label** Tauri assigned (`main`, `settings`, `docs`), and
- the **URL marker** the Rust spawner appends (`?view=settings`).

Two independent keys mean a refactor of either one cannot silently regress into a
blank window. A second Vite entry (`settings.html`) was removed for the same
reason: Vite emits it under a nested build path while Tauri resolves the configured
URL at the dist root, so the request 404s and the window is blank.

## No window knows a port

Every window is opened with a **relative** URL:

```rust
WebviewWindowBuilder::new(&app, SETTINGS_WINDOW,
    WebviewUrl::App("index.html?view=settings".into()))
```

Tauri resolves an `App` URL by joining it onto the base URL of the current runtime
— the dev server in a development build, the asset protocol
(`tauri://localhost`) in a packaged one. Hardcoding a port here would be wrong in
two ways: it would break the moment the dev server is given a different port, and
it would be meaningless in a packaged build where no server exists at all. See
**[Embedding this documentation](../guides/embedding-documentation.md)** for the asset
resolution rules that make relative URLs predictable.

## Deep links to a window that is still loading

Emitting an event to a webview that was just created loses the event: the page is
still loading, so no listener exists yet. The pattern used here (`settings_window.rs`)
is:

1. Park the requested target in a `static Mutex` (`PENDING_TAB`).
2. Let the new window pull it once on mount (`get_settings_nav_target`).
3. Use an emitted event (`settings:nav`) only for a window that is already open.

Unknown targets are normalised to a default, so a bad caller can never point a
window at a section that does not exist.
