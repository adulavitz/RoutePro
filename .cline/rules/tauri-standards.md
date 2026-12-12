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
- Approved inventory: `Button`, `Input`, `Textarea`, `Combobox`, `Switch` (+ `SwitchControl`), `Toggle` (+ `ToggleList`), `RadioGroup`, `Checkbox` (+ `boxed`), `Card` (+ `CardHeader` / `CardBody` / `CardFooter`), `Badge` (+ `glow`), `Modal` (+ `inert`, `sm`/`md`/`lg`), `Popover`, `Progress`, `Spinner`, `Toast` (+ `ToastRegion` / `useToasts`) and the `ui-*` layout/typography primitives. `FieldHeader` is internal (the shared label/help row) and deliberately not exported.
- A hierarchical picker is deliberately **not** in the set: it needs an icon dependency this template does not carry.
- Extending the inventory means updating this rule, `.cline/rules/ui-standards.md` and the barrel doc comment together — in the same change that adds the component.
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
- Registered set (ten): `goal-loop` (persist autonomously to a verifiable stop condition), `setup-help` (walk a multi-step setup one step at a time, remaining steps always visible), `decision-critic` (self-critical review of the decisions made, with confidence ratings and a decision-log entry), `milestone-checkpoint` (close verified work with one honest commit plus its memory-bank record), `anti-thrashing-guardrail` (plan once, decide definitively, execute — and break the loop by naming the next atomic action), `modular-architecture-enforcer` (one responsibility per module, explicit contracts, no hidden state), `code-simplification` (review/refactor toward the simplest solution that still meets the requirement), `interface-design-and-review` (UI surfaces: modal-vs-workspace, keyboard/focus, field honesty, token-only colour, closed by a four-check self-critique) and `template-harvest` (harvest a finished donor app: inventory and diff, Tier A hardening versus Tier B opt-in block versus leave behind, de-domain and boundary check, then gates, residue scan, record and checkpoint), and `technical-documentation` (human-facing documentation: the reader and the document type named up front, every command and label verified against the code, Google's Developer Documentation Style Guide applied in severity order, and the fixed audit report; dormant for agent-only surfaces).
- Recognition is explicit: the trigger table lives in `.cline/rules/agent-skills.md` and is always in context, and the set is named in exactly five places — the folder, that table, `MASTER_GUARDRAILS.md` Rule 10, this rule, and `.agent/skills/README.md`. Adding or renaming a skill means updating all of them (plus the count) in the same change.
- Read the whole `SKILL.md` before producing the output it governs; follow a prescribed output shape literally. Load `references/` or `scripts/` only when the body says to.
- Format contract: frontmatter `name` matches the parent folder name exactly; `description` carries what + when + the user's trigger phrases and is single-quoted when it contains `: `; no `<`/`>` in frontmatter; relative forward-slash paths only; one concern per skill; no human-facing docs inside a skill folder.
- Skills sequence work around the guardrails and never override one: stop conditions are real gates (`npx tsc --noEmit`, `npm run build`, `cargo check`), multi-session setup state goes to `memory-bank/setup-state.md`, and decision entries use the existing `memory-bank/decisionLog.md` shape without rewriting history.
- No new dependency, no new capability scope, no bundled asset: the skills are Markdown and nothing under `.agent/skills/` reaches `dist/`.
- Verification: cross-check that every skill folder appears in the activation table and vice versa, and confirm `npx tsc --noEmit`, `npm run build`, `cargo check` are unaffected. Never verify through an external browser (Rule 6).

## Rule 11: Relational Data & Migrations (Rust-Owned SQLite)
- Two stores, on purpose: **records in SQLite** (`<local app data>/<bundle identifier>/<app>.db`) and **preferences in `settings.json`** (`<app data dir>`). Nothing relational in JSON; nothing preference-shaped in SQLite. Local, never roaming — a WAL-mode file in a synced profile is a corruption recipe.
- **Implemented (Port Phase 2).** `src-tauri/src/db.rs` owns the connection, `configure()`, the migration runner and the single `MIGRATIONS` registry; `src-tauri/migrations/V001__initial_schema.sql` is a **placeholder** (one generic example table, and the runner creates the `schema_migrations` ledger), with `rusqlite` (`bundled`) as the dependency. **V002 ships `custom_units`** (the unit converter's durable overlay) and **V003 ships `vessel_info`** (the singleton vessel record, read by the report header). A fork replaces the placeholder in **V004**; V001–V003 are never edited. The full statement is `.cline/rules/persistence-and-data.md`.
- SQL exists in Rust only — no `tauri-plugin-sql`, no `sqlx`, no `rusqlite` in the front end; the webview receives records, never statements, table names or absolute paths.
- Migrations are versioned SQL in `src-tauri/migrations/`, embedded via `include_str!` and listed in exactly one `MIGRATIONS` registry — a two-place change per migration, contiguous from 1, one `BEGIN IMMEDIATE` each. `PRAGMA user_version` gates, `schema_migrations` audits (same transaction), and a database from a **newer** build is refused. **V001 is frozen**; the template's V001 is a placeholder a fork may delete, V002 and V003 are the template's own consumers of the pattern (`custom_units`, `vessel_info`), and a fork's first schema is V004.
- Connection configuration is code shared with the tests: `foreign_keys = ON`, `busy_timeout = 5 s`, `journal_mode = WAL`, `synchronous = NORMAL`. `foreign_keys` is per connection, not persisted, and a **no-op inside a transaction**, so a migration file cannot set it; `journal_mode` returns a row and is read with `query_row`.
- Timestamps crossing IPC are `i64` epoch seconds (Rule 3). Paths stored in the database are **relative** (`/`-separated) and re-validated on use, lexically and by canonical containment. Every multi-step write is compensable: either the row and the file agree, or neither exists.
- A query that could not be answered returns **why** — "no records yet" and "the database could not be reached" are different sentences, and only one of them is safe to show a user (Rule 8).
- Verification: `cargo check`, `cargo test --lib` (migration apply/idempotency/newer-schema refusal/foreign-key enforcement/epoch projection), `npx tsc --noEmit`, `npm run build`, then `npm run tauri:dev` — the log must show the migration line, the database path and the schema version, and a second launch must apply nothing. Never verify through an external browser (Rule 6).

## Rule 12: Lazy Senior Dev — Reuse Before Write
- The best code is the code never written. Before adding a file, helper, component, type, command or script, search this tree for the primitive that already does the job. Take the first option that fully works: skip it → existing codebase → platform/stdlib → installed dependency → one clear line → the minimum code that works. The full statement is `.cline/rules/lazy-senior-dev.md`.
- Deletion beats addition. No unrequested abstraction, wrapper, option, config, boilerplate or "for later" code; keep values in the form the boundary already gives them; remove the replaced path in the same diff. The shortest working diff wins once the full scope is known — a one-liner that needs decoding is not short. Comment only the *why* the code cannot show, never what the next line does.
- Lazy about the solution, never about the change: finish every caller, the `src/types.ts` mirror, a migration file **and** its `MIGRATIONS` registry entry, parity gates, tests and fixtures the change reaches — and name what it could break for users (data destroyed or exposed, callers that stop working). A bug fix greps every caller and fixes the root cause once in shared code; moved or merged code keeps its validation. Never reuse by copying (`memory-bank/mistakes.md`).
- New non-trivial logic leaves one small test or assert-based self-check; trivial changes need none. A deliberate shortcut is marked `// shortcut: <the limit>, <when to upgrade>`.
- Never cut: trust-boundary validation, error handling that prevents data loss, security (capability scopes, no secret in a log), accessibility, honest failure reasons, native-runtime verification (Rule 6), or anything the user asked for.
- End every non-trivial reply with one or two lines: what was skipped or not checked, and the risk the user must know.
- This rule fires before code is written; `code-simplification` (review/refactor), `anti-thrashing-guardrail` (timing) and `modular-architecture-enforcer` (where surviving code lives) compose with it and override no numbered rule.
- Verification: `npx tsc --noEmit`, `npm run build`, `cargo check`, `cargo test --lib` (the crate carries 65 tests: the migration contract, file ops, PDF classification, the QR encoder, and the unit catalogue with its custom-unit registry); behaviour ships only after `npm run tauri:dev`. Never verify through an external browser (Rule 6).

