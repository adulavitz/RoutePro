# Rule: Native Tauri Execution Only

## The Mandate
This repository produces a **self-contained native desktop binary**. Tauri loads the front end into
the operating system's own webview runtime — **WebView2** on Windows, **WebKit** on macOS/Linux —
and never into an external, separately installed browser. Every agent session and every code edit
must stay strictly bound to native Tauri standards.

## 1. Never Seek or Launch an External Browser
- Do **not** search for, reference, spot-check, or attempt to locate any external browser
  executable: `chrome.exe`, `msedge.exe`, `firefox.exe`, `chromium`, `safari`, `brave`, or any
  other installed browser.
- Do **not** shell out to a browser, glob the filesystem or Windows registry for one, or install a
  browser-automation dependency (`puppeteer`, `playwright`, `selenium`, headless-shell variants).
- Do **not** build a "verification" or "screenshot" path around one. It is not a substitute for a
  Tauri smoke test and it produces no evidence about the shipped application.

## 2. The Runtime Is the OS Webview
- Windows: the app runs on the OS-supplied **WebView2** (Chromium/Edge) runtime.
- macOS/Linux: the app runs on **WebKit**.
- `window.__TAURI_INTERNALS__` only exists inside a Tauri webview. Outside it there is no IPC, no
  asset protocol, no capability/permission model — so bridge-absent behaviour must degrade
  gracefully through `safeInvoke` / `safeListen` (`src/ipc.ts`), never through a browser launch.

## 3. Windows, IPC, and Assets Are Tauri-Owned
- All window creation and management goes through Tauri's built-in `WebviewWindow` API —
  `WebviewWindowBuilder` in Rust, `app.get_webview_window` / the window and event APIs — plus the
  Rust backend in `src-tauri/`.
- All inter-process communication routes through Tauri commands and events via the guarded bridge
  in `src/ipc.ts`. Never call raw `invoke()` / `listen()` from `@tauri-apps/api`.
- All asset rendering is served by Tauri's asset protocol / bundler output. Keep `base: "./"` in
  `vite.config.ts` and a single HTML entry so packaged windows resolve assets correctly.

## 4. Runtime Window Spawning, Never Boot-Time Declarations
- Declare only the primary window (`main`) in `app.windows` in `tauri.conf.json`.
- Spawn every additional window **on demand at runtime** from an `async` Rust command that returns
  a `WebviewWindowBuilder`-created window.
- Rationale: Tauri builds every `config.app.windows` entry during `app::setup` *before* the user's
  setup closure runs, so a config-declared secondary window is created on every launch and races
  the main window's boot.
- Keep every window-lifecycle command `async fn` so creation/destruction is marshalled into the
  event loop rather than nested inside a webview IPC callback on the UI thread.
- Every runtime-created window label must be authorised in
  `src-tauri/capabilities/default.json` (`windows: [...]`), otherwise its IPC calls are denied.

## Enforcement Checklist (pre-flight for any window / rendering / verification work)
- [ ] No browser executable named, searched for, or launched anywhere in the change.
- [ ] No browser-automation or headless-browser dependency added.
- [ ] Window work uses `WebviewWindowBuilder` / `WebviewWindow` only, from `async` commands.
- [ ] No new entry added to `app.windows`; secondary windows are runtime-spawned and capability-authorised.
- [ ] IPC goes through `safeInvoke` / `safeListen`.
- [ ] Verification runs `npm run tauri dev` (interactive) and/or `npm run tauri build` (packaged);
      static gates are `npx tsc --noEmit`, `npm run build`, `cargo check`, `cargo build`.

## Related Records
- `MASTER_GUARDRAILS.md` Rule 6 (canonical statement).
- `.cline/rules/tauri-standards.md` Rule 6 (condensed standards form).
- `memory-bank/mistakes.md` §5 (multi-window pitfalls) and §10 (external-browser verification).
- `memory-bank/decisionLog.md` — `[2026-09-25] Native Tauri Execution Only`.
