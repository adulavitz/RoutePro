---
sidebar_position: 1
sidebar_label: Overview
title: Technical Documentation
description: How the product is built, and the rules an extension has to respect.
---

# Technical Documentation

This path is for anyone extending the template. It documents the architecture as
it actually is, including the parts that are deliberately constrained.

## Runtime shape

The application is **one native desktop binary**:

- **Rust** (`src-tauri/`) owns every file, every preference, every window and every
  operating-system action.
- **React + TypeScript** (the `src/` bundle) owns the interface. It reaches the
  backend exclusively through a guarded IPC bridge.
- The interface renders inside the **operating system's own webview** — WebView2 on
  Windows, WebKit on macOS and Linux. No browser is ever installed, launched or
  bundled, and no external server is involved at any point.

## In this path

- **[Architecture overview](./architecture/overview.md)** — the layers, the IPC
  contract, and the file-handling surface.
- **[Multi-window runtime](./architecture/multi-window.md)** — why secondary windows
  are spawned at runtime, and the traps that come with doing it any other way.
- **[Diagnostics & logging](./architecture/diagnostics-and-logging.md)** — the one
  logging subsystem, and why every failure has to leave a record.
- **[Embedding this documentation](./guides/embedding-documentation.md)** — how the
  site you are reading is built into the binary.
- **[Dynamic port binding](./guides/dynamic-port-binding.md)** — why no component in
  this repository may own a hardcoded port, and how a port is allocated instead.

## The guardrail mindset

Every non-obvious decision in this repository exists because the alternative
failed loudly in a real session: a second HTML entry that 404s in the packaged
webview, a config-declared second window that races the first, a synchronous
command that freezes the UI thread, `let _ = …` that hides a lost write. The
documentation records *why* rather than only *what*, because the "why" is what
stops the same mistake from being reintroduced.
