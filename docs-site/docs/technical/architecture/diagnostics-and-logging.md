---
sidebar_position: 3
title: Diagnostics & logging
description: One logging subsystem, one destination, and why nothing is swallowed.
---

# Diagnostics & logging

## One subsystem, one file

| Layer | Writes through | Lands in |
| --- | --- | --- |
| Rust (`src-tauri/src/*.rs`) | `log::error!` / `warn!` / `info!` / `debug!` | the platform application log directory |
| React / the bundle | `logError` / `logWarn` / `logInfo` / `logDebug` in `src/logging.ts` | the same file, through the plugin's guarded bindings |
| Vite dev server / build | the bundler's own terminal output | stderr — it never ships |

The logger is initialised in `lib.rs` against `TargetKind::LogDir` with the
`UseLocal` timezone strategy, a bounded two-file rotation (`max_file_size` +
`RotationStrategy::KeepOne`) and `Debug` verbosity in dev / `Info` in release.

Rotating and keeping **one** previous file is deliberate: a crash usually lands
early in a session — in exactly the record a discard-on-rotate default throws away.

## Why the front end goes through a wrapper

The plugin's guest bindings are `invoke("plugin:log|log", …)` in disguise. Calling
`error("x")` directly means the call can reject — and a rejection raised from
inside `componentDidCatch` or `window.onerror` replaces the fault being reported
with the failure to report it. The helpers in `src/logging.ts`:

- check the bridge first, so a bridge-less preview is a no-op rather than a throw,
- never throw and never surface a rejected promise,
- always echo to DevTools, so a missing bridge loses the *file*, never the line.

## Every unhandled fault has a path to the file

| Fault | Route |
| --- | --- |
| React render / effect error | `ErrorBoundary.componentDidCatch` → `logError` with the JS stack **and** the component stack |
| Uncaught script error | `window.onerror` → `reportRuntimeFault` (`src/main.tsx`) |
| Unhandled promise rejection | `window.onunhandledrejection` → `reportRuntimeFault` |
| Failed React mount | the `try` around `createRoot` → `reportRuntimeFault` |
| Rust panic | the hook installed in `setup` — the release binary has no console |

The component stack matters more than it looks: it is the only record that says
*where in the tree* a render fault happened, and the window may be closed long
before anyone reads the report.

## Never swallow a failure

```rust
// defect: the reason is lost
let _ = fs::write(&path, contents);

// correct: the fallback is recorded
if let Err(err) = fs::write(&path, contents) {
    log::error!("settings file {} could not be written ({err})", path.display());
}
```

A `let _ = …` on a `Result` whose error path is a failure, or an `if let Ok(…)`
with no `else`, is a defect — an operator whose preference was silently dropped
sees a UI that reported success.

## The operator-facing surface

A log nobody can reach is not a support path. Settings → **Help** and the crash
card both report the log folder, the file count, the total size and the time of the
newest record, and offer copy, prefilled-mail and open-the-folder actions. The
report is composed in Rust (`diagnostics.rs`) and the OS actions run through the
opener plugin's **Rust** API — so no `opener:allow-open-url` permission and no URL
scope were added. A `mailto:` body is percent-encoded and capped: an unencoded `&`,
`#` or newline would truncate the message or inject headers.
