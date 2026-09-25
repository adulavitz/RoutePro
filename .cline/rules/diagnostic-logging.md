# Rule: Persistent Diagnostic Logging

## The Mandate
Every layer of this product records through **one** logging subsystem into **one** destination: the
OS application log directory. Rust owns the logger, the front end writes into the same file through
a guarded bridge, and the product ships a surface that lets an operator hand the record to a human
without ever opening a terminal.

A failure that leaves no record is not "handled gracefully" — it is undiagnosed. `eprintln!`, an
unrecorded `console.*` call, or a second logging backend used as the primary channel is a defect,
even when the behaviour looks right.

## 1. Layer Map

| Layer | Writes through | Lands in |
| --- | --- | --- |
| Rust (`src-tauri/src/*.rs`) | `log::error!` / `warn!` / `info!` / `debug!` | the `LogDir` file `tauri-master-template.log` |
| React / Vite bundle | `logError` / `logWarn` / `logInfo` / `logDebug` in `src/logging.ts` | the same file, via `@tauri-apps/plugin-log` |
| Vite dev server / build | the bundler's own terminal output | stderr — nothing to configure; it never ships |

### Logger configuration (Rust, `src-tauri/src/lib.rs`)
- `TargetKind::LogDir { file_name: Some(LOG_FILE_STEM) }` — the platform log directory:
  `%LOCALAPPDATA%\<bundle identifier>\logs` on Windows, `~/Library/Logs/<identifier>` on macOS,
  `~/.local/share/<identifier>/logs` on Linux.
- `TargetKind::Stdout` — kept alongside it so `tauri dev` shows the live trace it always had.
- `TimezoneStrategy::UseLocal` — a record is read by the operator in the machine's own timezone.
- `max_file_size` + `RotationStrategy::KeepOne` — a bounded two-file set (2 × 2 MB) that still keeps
  the *previous* file. A crash usually lands early in a session, i.e. in exactly the record the
  drop-file default throws away.
- `level`: `Debug` in a dev build, `Info` in release.

## 2. The Guarded Front Door (`src/logging.ts`)
Rule 2 keeps raw `invoke()` out of the application; the plugin's guest bindings are the same hazard
in disguise (`error("x")` is `__TAURI_INTERNALS__.invoke("plugin:log|log", …)`), and a rejection
raised from inside `componentDidCatch` or `window.onerror` would replace the fault being reported
with the failure to report it. Therefore:

- Call `logError` / `logWarn` / `logInfo` / `logDebug`. **Never** import `error`, `warn`, `info`,
  `debug` or `trace` from `@tauri-apps/plugin-log` in a view or component.
- The helpers check `isTauriRuntime()` first, never throw, never surface a rejected promise, and
  always echo to DevTools — so a bridge-less preview loses the file, never the line.
- `describeThrowable(value)` is the shared way to turn a thrown value into one line: `Error.stack`
  first (it carries the frame), then a coercion that itself cannot throw.

## 3. Never Swallow a Failure
- `let _ = …` on a `Result` whose error path is a *failure* (not a benign idempotent race) must be
  replaced by a `match`/`if let Err` that records why.
- `if let Ok(…)` with no `else` hides the error branch entirely; name it.
- A UI action that cannot complete must say so. An acknowledgement is driven by the real outcome
  (`SupportAttempt`), never assumed from "the handler returned".

## 4. Every Unhandled Fault Has a Path to the File

| Fault | Route |
| --- | --- |
| React render / effect error | `ErrorBoundary.componentDidCatch` → `logError` with the JS stack **and** `info.componentStack` |
| Uncaught script error | `window.addEventListener("error", …)` → `reportRuntimeFault` (`src/main.tsx`) |
| Unhandled promise rejection | `window.addEventListener("unhandledrejection", …)` → `reportRuntimeFault` |
| Failed React mount | the `try` around `createRoot` → `reportRuntimeFault` |
| Rust panic | the hook installed in `setup` — the release binary has no console at all |

The component stack matters: it is the only record that says *where* in the tree a render fault
happened, and the window may be closed (and the console gone) long before anyone reads the report.

## 5. The Operator-Facing Surface
A log nobody can reach is not a support path. Ship both:

- **Settings → Help** — the log folder, the file count and total size, the timestamp of the newest
  record, and three actions: *Copy diagnostics* (clipboard), *Email diagnostics* (prefilled mail),
  *Open log folder*.
- **The crash card** — the same copy/mail actions, because a fault is exactly when a report is
  worth sending.

Contracts:
- The report is composed in **Rust** (`src/diagnostics.rs`); the front end never reads a log file
  (Rule 1). It asks over the guarded bridge (`src/diagnostics.ts` → `safeInvoke`).
- The OS actions (`open_path`, `open_url`) run through the opener plugin's **Rust** API, so no
  `opener:allow-open-url` permission and no URL scope are added. Only `"log:default"` joins the
  capability.
- A `mailto:` body is percent-encoded (an unencoded `&`, `#` or newline would truncate the message
  or inject headers) and the tail is capped — some clients truncate long URLs. The full file stays
  on disk, one click away.
- The recipient is `TMT_SUPPORT_EMAIL` at build time (empty by default, so a template fork cannot
  route a stranger's diagnostics to somebody else's inbox).
- Never log a credential, a path the operator did not ask to share, or a report body.
- Fresh fields are honest: "no record yet", "unavailable" — never a fabricated zero.

## Enforcement Checklist (pre-flight for any logging or error-handling change)
- [ ] No direct import of `@tauri-apps/plugin-log` outside `src/logging.ts`.
- [ ] No new logging dependency, and no `console.*`-only record on an error path.
- [ ] Every discarded `Result` either records its reason or is provably benign.
- [ ] New faults route to `logError` (or the existing `reportRuntimeFault`) with enough context to
      reconstruct the session: what happened, where, and which build.
- [ ] No new capability scope for diagnostics; no secret in a record.
- [ ] `npx tsc --noEmit`, `npm run build`, `cargo check` pass, and `npm run tauri dev` shows the
      backend records in the terminal **and** leaves a file at the path the Help pane prints.

## Related Records
- `MASTER_GUARDRAILS.md` Rule 8 (canonical statement).
- `.cline/rules/tauri-standards.md` Rule 8 (condensed standards form).
- `.cline/rules/native-tauri-execution.md` (Rule 6 — the native runtime the log lives inside).
- `.cline/rules/memory-bank-protocol.md` (why a fix must be written down, not just applied).
- `memory-bank/decisionLog.md` — `[2026-09-25] Persistent Diagnostic Logging (Rule 8)`.
- `memory-bank/progress.md` — verified gates for the logging subsystem.
