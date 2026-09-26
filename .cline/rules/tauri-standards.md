# Tauri & Rust Engineering Rules

## Rule 1: File Operations
- Always use Rust backends (`src-tauri/`) for local file handling, persistence, and system-level commands.
- Never handle direct file system reads, writes, or heavy data parsing in the front end (TypeScript/React); the front end reaches local files exclusively through Tauri IPC commands (`invoke`).
- **Surface:** `src-tauri/src/file_ops.rs` (commands) + `src/fileOps.ts` (the only front-end import). Operations: `readTextFile`, `saveTextFile`, `createFile`, `createFolder`, `pathExists`, `openPath`, `pickDirectory`. Add to that pair; never call a plugin's IPC command from a view.
- **Paths are composed in Rust** — the front end supplies a directory plus a *single-component file name*, and Rust performs the join and rejects `..`, separators, reserved characters and trailing dots/spaces. Only absolute paths are accepted (a relative one resolves against the process working directory, which differs between dev, a shortcut and a packaged start).
- **No new capability scope:** dialogs and the shell go through the plugins' *Rust* APIs (`app.dialog()`, `tauri_plugin_opener::open_path`), so no `dialog:*`, `fs:*` or `opener:allow-open-*` permission is granted.
- **Create ≠ save:** `createFile` / `createFolder` refuse an existing target; a cancelled picker resolves `cancelled: true` (not an error, not an empty success).

## Rule 2: Tauri IPC Bridge Integrity
- Never call raw `invoke()` or `listen()` directly from `@tauri-apps/api`.
- All backend communication must route through guarded wrapper functions (`safeInvoke` / `safeListen` in `src/ipc.ts`).
- Bridge-absent environments must fail silently into typed fallbacks and display amber notice banners instead of crashing.

## Rule 3: Timestamp Standard
- Store all timestamps as `i64` Unix epoch seconds via backend utility functions (e.g., `get_current_epoch_secs()`).
- Do not use ISO string wrappers or raw `SystemTime` structs inside serialized JSON models.

## Rule 4: Frontend Error Resilience
- The root DOM element (`#root`) must never be wiped or replaced by global error handlers.
- Wrap all primary views and route containers in a React `ErrorBoundary` component. Global error handlers must only append text content to a dedicated diagnostic container (`#crash-overlay`) using safe methods (`textContent`, never `innerHTML`).

## Rule 5: Asset Integrity & Casing
- Enforce strict lowercase naming conventions for all public assets and folder structures (`public/assets/`, `src/assets/`) to prevent Windows directory casing collisions.
- Import assets through the bundler (`import vessel from "../assets/offshore-vessels.jpeg"`) rather than hand-writing a URL: a missing or mis-cased file then fails `npm run build`, and Vite emits a chunk-relative URL that resolves the same way in the dev server and in the packaged asset protocol. Reserve `public/` for files that must keep an exact, un-hashed path.
- **The embedded documentation is a public asset.** `docs-site/` is the Docusaurus source; `npm run docs:build` builds it and copies the output into `public/docs`, which Vite carries into `dist/docs` and Tauri embeds into the binary. `npm run build` runs that step first, so a packaged application always contains the current documentation — and it is opened offline through Tauri's asset protocol (`WebviewUrl::App("docs/")`), never through a server, a CDN or a browser (Rule 6).
- **The docs palette is a mirror, and a gate enforces it.** `docs-site/src/css/tokens.css` copies the tokens from `src/styles/theme.css`; `npm run check:tokens` fails the build if a name or value drifts, so the documentation cannot become a second visual language.

## Rule 6: Native Tauri Execution Only
- Never search for, reference, or attempt to locate/launch external browser executables (`chrome.exe`, `msedge.exe`, `firefox.exe`, `chromium`, `safari`, or any other installed browser).
- Tauri applications run entirely as self-contained native desktop binaries on the OS webview runtime: **WebView2** on Windows, **WebKit** on macOS/Linux. No external browser is ever part of the runtime.
- All window creation, window management, inter-process communication, and asset rendering must be handled exclusively through Tauri's built-in `WebviewWindow` API (`WebviewWindowBuilder`, `app.get_webview_window`) and the Rust backend (`src-tauri/`).
- Multi-window workflows must use runtime on-demand window spawning from an `async` Rust command — never boot-time static declarations in `app.windows`, which are built during `app::setup` and race the main window.
- Verification stays native: `npm run tauri dev` and `npm run tauri build`. Never stand up an external or headless browser as a rendering, smoke-test, or screenshot harness.

## Rule 7: Unified UI Component Standard
- Build every UI control (buttons, inputs, toggles, radios, modals, cards, badges, toasts, navigation) from the approved Watermelon UI set in `src/components/ui/`, imported through `src/components/ui/index.ts`.
- Style with the centralized design tokens in `src/styles/theme.css` only. That file is the sole place a raw colour, radius, spacing, shadow, motion or type literal may appear; `ui.css` and `App.css` reference variables exclusively.
- Never hand-roll a styled `<button>`, `<input>`, `<select>`, dialog, banner or card in a view, and never add an external component library or CSS framework. Missing a control? Add a variant to the set, then use it.
- Never introduce ad-hoc inline styles, off-palette colours (no default neon greens, no unapproved bright primaries) or mismatched radii — `--radius-sm` / `--radius-md` / `--radius-lg` / `--radius-full` are the only radii.
- Every new feature, module or view inherits the dark-mode maritime DNA: deep slate surfaces (`#0f172a` canvas, `#1e293b` cards), `#334155` borders, operational blues (`#0284c7` fill, `#38bdf8` accent text), rounded-rectangle card containers and the shared type scale. The light theme remaps the same token names.
- Approved inventory: `Button`, `Input`, `Switch` (+ `SwitchControl`), `Toggle` (+ `ToggleList`), `RadioGroup`, `Card` (+ `CardHeader` / `CardBody` / `CardFooter`), `Badge`, `Modal`, `Toast` (+ `ToastRegion` / `useToasts`) and the `ui-*` layout/typography primitives. Extending it means updating this rule, `.cline/rules/ui-standards.md` and the barrel doc comment together.
- Sole documented exception: the diagnostic fault overlay and the missing-`#root` fallback in `src/main.tsx` use literal values, because they must render when the stylesheet itself failed.
- Verification: `npx tsc --noEmit`, `npm run build`, `cargo check` as static gates; visual confirmation only through the native runtime (`npm run tauri dev` / `npm run tauri build`, Rule 6).

## Rule 8: Persistent Diagnostic Logging
- One logging subsystem, one destination: `tauri-plugin-log` with the `LogDir` target (the OS application log directory) and the `UseLocal` timezone strategy, initialised in `src-tauri/src/lib.rs`. Records survive the session; debug verbosity in dev, info in release.
- The front end never calls `@tauri-apps/plugin-log` directly (same reason as Rule 2): use `logError` / `logWarn` / `logInfo` / `logDebug` from `src/logging.ts`. They skip the file without a Tauri bridge, never throw, never reject, and always echo to DevTools.
- Never swallow a failing `Result` (`let _ = …`, `if let Ok(…)` with no `else`). Record the reason a fallback was used — an unreadable settings file and a failed write both leave a record.
- Every unhandled fault reaches the file: React render errors via `componentDidCatch` (stack + component stack), `window.onerror` / `onunhandledrejection` via `reportRuntimeFault` in `src/main.tsx`, Rust panics via the hook installed in `setup`.
- Ship an operator-facing support surface: Settings → Help and the crash card report the log folder, file count, size and newest-record time, with copy / prefilled-mail / open-folder actions. The report and the OS actions are composed in Rust (`src-tauri/src/diagnostics.rs`); the front end never reads a log file.
- Add no capability scope for diagnostics and log no secret, no unrequested path and no report body.
- Verification: `npx tsc --noEmit`, `npm run build`, `cargo check`, `cargo build`, then `npm run tauri dev` — the log file must exist at the path the Help pane prints. Never verify through an external browser (Rule 6).

## Rule 9: Dynamic Port Binding (No Hardcoded Ports)
- One allocator: `scripts/dev-port.mjs` `findFreePort(1420)` walks `1420…1429` and then takes an OS-assigned ephemeral port by binding `0`. No other file decides a port. (`1420` may appear only as that preferred-port constant and as `tauri.conf.json`'s dormant `devUrl` default.)
- One injector: `npm run tauri:dev` (`scripts/tauri-dev.mjs`) sets `TMT_DEV_PORT` for `beforeDevCommand` (so `vite.config.ts` binds it) **and** pins `build.devUrl` through `tauri dev --config .dev/tauri-dev-config.json`. Never edit `tauri.conf.json` to move the port.
- `strictPort` follows ownership: `true` for a launcher-supplied, proven-free port (fail loudly instead of hanging on a port Tauri still waits for); `false` for a bare `npm run dev` (an occupied 1420 must never hard-crash a dev session). HMR uses the dev server's own socket — no second port.
- Every window is opened with a relative `WebviewUrl::App` path; a port in a window builder is wrong in dev and meaningless when packaged.
- Auxiliary servers: bind `("127.0.0.1", 0)` in Rust, take the OS-assigned port, hand it to the `WebviewWindowBuilder`. This template ships no listening socket (the embedded docs use the asset protocol). Never add a fixed fallback port.
- Free-port probes cover `127.0.0.1` **and** `::1`: `localhost` commonly resolves to `::1` on Windows, so a single-family probe hands out ports that are already served (measured in this repository).
- Evidence, not assumption: `get_runtime_origin` reports the origin a window is really loaded from (live webview URL) and is rendered in Settings → Help; a development build probes the configured dev URL at start-up and records the outcome (Rule 8).
- Verification: `npx tsc --noEmit`, `npm run build`, `cargo check`, then `npm run tauri:dev` alongside a second instance — the new session must take the next free port and both must work. Never verify through an external browser (Rule 6).

## Rule 10: Agent Skills Standard (`.agent/skills/`)
- Reusable agent procedure lives in `.agent/skills/<skill-name>/SKILL.md`, one folder per concern, in the portable Agent Skills format (agentskills.io).
- Registered set: `goal-loop` (persist autonomously to a verifiable stop condition), `setup-help` (walk a multi-step setup one step at a time, remaining steps always visible), `decision-critic` (self-critical review of the decisions made, with confidence ratings and a decision-log entry).
- Recognition is explicit: the trigger table lives in `.cline/rules/agent-skills.md` and is always in context. Adding or renaming a skill is a two-file change (the folder **and** the table, plus this rule).
- Read the whole `SKILL.md` before producing the output it governs; follow a prescribed output shape literally. Load `references/` or `scripts/` only when the body says to.
- Format contract: frontmatter `name` matches the parent folder name exactly; `description` carries what + when + the user's trigger phrases and is single-quoted when it contains `: `; no `<`/`>` in frontmatter; relative forward-slash paths only; one concern per skill; no human-facing docs inside a skill folder.
- Skills sequence work around the guardrails and never override one: stop conditions are real gates (`npx tsc --noEmit`, `npm run build`, `cargo check`), multi-session setup state goes to `memory-bank/setup-state.md`, and decision entries use the existing `memory-bank/decisionLog.md` shape without rewriting history.
- No new dependency, no new capability scope, no bundled asset: the skills are Markdown and nothing under `.agent/skills/` reaches `dist/`.
- Verification: cross-check that every skill folder appears in the activation table and vice versa, and confirm `npx tsc --noEmit`, `npm run build`, `cargo check` are unaffected. Never verify through an external browser (Rule 6).

