# Master Engineering Guardrails

## Rule 1: Tauri & IPC Bridge Integrity
- **The Mandate:** Never call raw `invoke()` or `listen()` directly from `@tauri-apps/api`. All backend communication must route through guarded wrapper functions (`safeInvoke` / `safeListen` in `src/ipc.ts`).
- **Why:** Tauri v2 expects `window.__TAURI_INTERNALS__.invoke` to be present. Calling it outside a native webview throws a fatal TypeError that unmounts the React tree. Bridge-absent environments must fail silently into typed fallbacks and display amber notice banners.

## Rule 2: Rust-First File & System Operations
- **The Mandate:** Always use Rust backends (`src-tauri/`) for local file handling, persistence, and system commands.
- **Restriction:** Do not handle direct file system reads/writes or heavy data parsing in the front end (TypeScript/React); the front end reaches local files exclusively through Tauri IPC commands.
- **One surface, named:** every disk operation goes through `src-tauri/src/file_ops.rs` and is reached from the front end only through `src/fileOps.ts` (`readTextFile`, `saveTextFile`, `createFile`, `createFolder`, `pathExists`, `openPath`, `pickDirectory`). Adding an operation means adding it there — never calling a plugin's IPC command from a view.
- **Paths are composed in Rust.** The front end supplies a folder and a *file name*; the join, the traversal rejection and the reserved-character validation happen where the filesystem is, so a caller cannot smuggle a `../` through a "file name". Only absolute paths are accepted, because a relative one resolves against the process working directory — which differs between `tauri dev`, a shortcut launch and a packaged start.
- **No capability scope for disk access.** The OS dialogs and the shell are reached through the plugins' *Rust* APIs (`app.dialog()`, `tauri_plugin_opener::open_path`), so `capabilities/default.json` gains no `dialog:*`, no `fs:*` and no `opener:allow-open-*` entry; the front end still sees only commands this application defines.
- **Create is not save.** `createFile` / `createFolder` refuse an existing target — a "create" that silently overwrites is data loss with a friendly name — while `saveTextFile` is the explicit overwrite path. A cancel returns `cancelled: true`, never a failure and never a success with an empty path.

## Rule 3: Timestamp & Data Standard
- **The Mandate:** Store all timestamps as `i64` Unix epoch seconds via backend utility functions (e.g., `get_current_epoch_secs()`).
- **Restriction:** Do not use ISO string wrappers or raw `SystemTime` structs inside serialized JSON models.

## Rule 4: Frontend Rendering & Error Resilience
- **The Mandate:** The root DOM element (`#root`) must never be wiped or replaced by global error handlers. Wrap all primary views and route containers in a React `ErrorBoundary` component. Global error handlers must only append text content to a dedicated diagnostic container (`#crash-overlay`) using safe methods (`textContent`, never `innerHTML`).

## Rule 5: Asset Integrity & Casing
- **The Mandate:** Enforce strict lowercase naming conventions for all public assets and folder structures (`public/assets/`, `./assets/`). This prevents Windows directory casing collisions with Vite's build output and Tauri's case-sensitive embedded resource lookup.
- **Applies to imported assets too:** anything under `src/assets/` is emitted as `dist/assets/<name>-<hash>.<ext>` and embedded by Tauri, so its filename must be lowercase as well (an uppercase character survives the hash and becomes a case-sensitive miss in the packaged lookup).
- **Reference assets through the bundler, not by hand:** import them (`import vessel from "../assets/offshore-vessels.jpeg"`) so a missing or mis-cased file fails `npm run build` instead of shipping a broken `<img>`. Vite then emits a chunk-relative URL (`new URL("<name>-<hash>.<ext>", import.meta.url)` with `base: "./"`) that resolves identically against the dev server and against the packaged asset protocol. Reserve `public/` for files that must keep an exact, un-hashed path.

## Rule 6: Native Tauri Execution Only
- **The Mandate:** This application is a **self-contained native desktop binary**. Tauri renders the
  front end inside the operating system's own webview runtime — **WebView2** on Windows (which
  supplies the Chromium engine and is part of the OS), **WebKit** on macOS/Linux — and never inside
  an external, separately installed browser.
- **Restriction 1 — No external browser executables.** Never search for, reference, or attempt to
  locate or launch an external browser executable (`chrome.exe`, `msedge.exe`, `firefox.exe`,
  `chromium`, `safari`, `brave`, or any other installed browser). Do not shell out to one, do not
  glob the filesystem or registry for one, and do not build a verification path around one.
- **Restriction 2 — Windows and IPC are Tauri-owned.** All window creation, window management,
  inter-process communication, and asset rendering must be handled **exclusively** through Tauri's
  built-in `WebviewWindow` API (`WebviewWindowBuilder`, `app.get_webview_window`, the window and
  event APIs) and the Rust backend in `src-tauri/`. The front end reaches them only through the
  guarded bridge in `src/ipc.ts` (Rule 1).
- **Restriction 3 — Runtime window spawning only.** Multi-window workflows must spawn windows
  **on demand at runtime** from an `async` Rust command returning a `WebviewWindowBuilder`-created
  window; never declare secondary surfaces in `app.windows` in `tauri.conf.json`. Tauri builds every
  config-declared window during `app::setup` *before* the user's setup closure runs, so a static
  declaration appears on every launch and races the main window's boot.
- **Why:** An external browser is a fundamentally different runtime — no
  `window.__TAURI_INTERNALS__`, no IPC, no asset protocol, no capability/permission model, no OS
  webview integration. Any behaviour observed there is therefore not evidence about the shipped
  application. `file://` cannot even load the ES-module bundle (origin-null / CORS), so such a
  harness needs a hand-rolled static server just to render anything at all.
- **Enforcement / verification path:** prove behaviour through Tauri itself — `npm run tauri dev`
  for interactive confirmation (watch the `[settings]` debug trace) and `npm run tauri build` for
  packaged asset-path regressions. Static gates remain `npx tsc --noEmit`, `npm run build`,
  `cargo check`, and `cargo build`. There is **no** external-browser gate in this repository.

## Rule 7: Unified UI Component Standard (Watermelon UI)
- **The Mandate:** Every UI control — inputs, buttons, toggles, radios, modals, cards, badges,
  toasts and navigation elements — is built from the approved **Watermelon UI** component set in
  `src/components/ui/` (imported through the barrel `src/components/ui/index.ts`) or is styled
  **strictly** with the centralized CSS design tokens in `src/styles/theme.css`, consumed by
  `src/components/ui/ui.css` and the layout layer `src/App.css`.
- **Restriction 1 — Curated component library only.** Do not hand-roll a styled `<button>`,
  `<input>`, `<select>`, dialog, banner or card inside a view. If a control does not exist yet,
  add a variant to the component set first and then use it. Views compose components; they never
  restate styling.
- **Restriction 2 — No ad-hoc styling.** Never introduce random inline `style` attributes,
  unapproved external component libraries or CSS frameworks, or a conflicting colour palette:
  no default neon greens, no bright primary colours outside the token palette, no mismatched
  border radii (`--radius-sm` / `--radius-md` / `--radius-lg` / `--radius-full` are the only
  radii), and no per-view shadows, spacings or font sizes.
- **Restriction 3 — One file owns raw values.** `src/styles/theme.css` is the **only** file
  permitted to contain a raw colour, radius, spacing, shadow, motion or type-scale literal.
  `src/components/ui/ui.css` and `src/App.css` reference variables exclusively — `App.css`
  carries layout and composition, never visual identity.
- **Restriction 4 — Consistency first.** Every new feature, module or view inherits the
  established dark-mode maritime design DNA: deep slate surfaces (`#0f172a` canvas, `#1e293b`
  cards), clean `#334155` borders, operational blues (`#0284c7` fill, `#38bdf8` accent text),
  rounded-rectangle card containers and the shared typography scale. The light theme is a
  remap of the *same token names*, never a second palette.
- **Approved inventory:** `Button`, `Input`, `Switch` (+ `SwitchControl`), `Toggle` (+
  `ToggleList`, the stacked-list container), `RadioGroup`, `Card` (+ `CardHeader` /
  `CardBody` / `CardFooter`), `Badge`, `Modal`, `Toast` (+ `ToastRegion` / `useToasts`), plus the
  `ui-*` layout and typography primitives in `ui.css` (`ui-stack`, `ui-cluster`, `ui-field`,
  `ui-label`, `ui-hint`, `ui-defrow`, `ui-scroll`). Adding to this list is an architecture
  change: update this rule, `.cline/rules/ui-standards.md` and the barrel doc comment in the
  same change.
- **Single documented exception:** the runtime fault overlay and the missing-`#root` fallback in
  `src/main.tsx` write literal colours and geometry inline. They must render when the fault being
  reported *is* a failed asset/CSS load, so they cannot depend on the token sheet resolving.
  Nothing else in the application declares a raw style value.
- **Why:** an unconstrained front end drifts — one view's neon-green success chip, another's
  4 px vs 8 px radius, a third's bespoke `<div class="panel">` — and every drift multiplies the
  cost of the next change and makes the two native windows look like different products. A
  single curated component set plus one token sheet means a theme change is one file, a new
  screen composes instead of inventing, and the failure path (crash card, offline notice) is
  visually indistinguishable from the happy path's design language.
- **Enforcement / verification path:** static gates `npx tsc --noEmit`, `npm run build`,
  `cargo check`, `cargo build`; visual confirmation through the native runtime only —
  `npm run tauri dev` (interactive) / `npm run tauri build` (packaged), per Rule 6.
  A stale/legacy class sweep of the built stylesheet (`dist/assets/index-*.css`) is the cheap
  mechanical check that no view reverted to ad-hoc styling.
- **Stylesheet structure check (required for any CSS change):** brace balance, no rule nested
  inside another rule, no declaration outside a block, and no accidental descendant scoping in the
  built bundle (a selector like `.ui-defrow__value .ui-btn{…}` means a rule was authored inside an
  unterminated block — see `memory-bank/mistakes.md` §11). Pattern sweeps for class names do **not**
  catch this: they still "find" every `ui-*` class in a mis-scoped bundle.

## Rule 8: Persistent Diagnostic Logging
- **The Mandate:** Every layer of this product records through **one** logging subsystem to **one**
  destination. The Rust backend initialises `tauri-plugin-log` against the `LogDir` target (the OS
  application log directory) with the `UseLocal` timezone strategy, and the front end writes to the
  *same* file through the guarded bridge in `src/logging.ts`. No layer treats `eprintln!`, an
  unrecorded `console.*` call or a second logging backend as its primary channel.
- **Restriction 1 — One guarded front door.** The front end never calls
  `@tauri-apps/plugin-log`'s entry points directly, exactly as it never calls raw `invoke()`
  (Rule 1). Use `logError` / `logWarn` / `logInfo` / `logDebug` from `src/logging.ts`: they skip the
  file when no Tauri bridge is present, never throw, never surface a rejected promise, and always
  echo to DevTools — so a bridge-less preview loses the file, never the line.
- **Restriction 2 — Record failures; never swallow them.** A `let _ = …` that discards a `Result`,
  or an `if let Ok(…)` with no `else`, is a defect whenever the discarded path is a failure. Every
  read/write in `src-tauri/src/settings.rs` records the reason it fell back or gave up, instead of
  reporting success to an operator whose change was lost.
- **Restriction 3 — The record must outlive the console.** Every unhandled fault has a path to the
  file: React render errors flush the JavaScript stack **and** the React component stack from
  `componentDidCatch`; `window.onerror` / `onunhandledrejection` route through
  `reportRuntimeFault` in `src/main.tsx`; a Rust panic is captured by the hook installed in
  `setup` — the release binary ships with `windows_subsystem = "windows"` and therefore has no
  console to fall back on.
- **Restriction 4 — The operator must be able to reach it.** A diagnostic surface is part of the
  product, not just a file on disk: Settings → Help reports the log folder, the file count and
  size and the timestamp of the newest record, and offers copy-to-clipboard, a prefilled mail and
  open-the-folder; the crash card carries the same two report actions. The report **and** all three
  actions are composed in Rust (`src-tauri/src/diagnostics.rs`, Rule 1) — the front end never reads
  a log file itself.
- **Restriction 5 — No secret, and no widened scope.** Diagnostics are granted no new capability
  scope: the OS actions run through the opener plugin's *Rust* API, so no `opener:allow-open-url`
  entry and no URL scope were added. Never log a credential, never log a path the operator did not
  ask to share, and never log a report body (the `mailto:` URL embeds it).
- **Why:** A support request that says "it broke" is unanswerable. What separates a bug fixed in
  one exchange from a week of guesswork is whether the fault left a record carrying a timestamp, a
  build identity and a stack — and whether the operator has a one-click way to send it. Recording
  is also the cheapest way to surface the *silent* failure mode: a settings write that has been
  discarded for a month is invisible until something counts it.
- **Enforcement / verification path:** static gates `npx tsc --noEmit`, `npm run build`,
  `cargo check`, `cargo build`; then `npm run tauri dev` for the live confirmation — the terminal
  shows the backend records and the file appears at exactly the path Settings → Help prints. Never
  verify logging through an external browser (Rule 6): outside the native runtime there is no log
  file and no bridge, only a console line.

## Rule 9: Dynamic Port Binding (No Hardcoded Ports)
- **The Mandate:** A port is **allocated once, by the component that needs it, and injected into
  every other party**. No file may contain a port literal that is load-bearing at runtime, and no
  window may be opened from a hardcoded origin. Three literals used to describe one decision
  (`vite.config.ts`'s `server.port: 1420` and `server.hmr.port: 1421`, plus `tauri.conf.json`'s
  `build.devUrl`), and when they disagreed the application did not fail — it **hung**, with the
  runtime waiting on a port the dev server had silently left.
- **Restriction 1 — Single-owner allocation.** `scripts/dev-port.mjs` decides dev ports:
  `findFreePort(1420)` tries `1420…1429`, then takes an OS-assigned ephemeral port by binding `0`.
  `scripts/tauri-dev.mjs` (the sanctioned `npm run tauri:dev`) injects the result into **both**
  consumers — `TMT_DEV_PORT` is inherited by `beforeDevCommand` so `vite.config.ts` binds it, and a
  generated overlay pins `build.devUrl` via `tauri dev --config`. Nothing else decides a port.
- **Restriction 2 — Strictness follows ownership.** `strictPort: true` when the launcher supplied a
  proven-free port (a bind failure there is a real race, and a loud failure beats a silent hang);
  `strictPort: false` for a bare `npm run dev`, so an occupied 1420 can never hard-crash a dev
  session. The former second port for HMR is gone: HMR rides the dev server's own socket.
- **Restriction 3 — Windows are port-agnostic.** Every surface is opened with a relative
  `WebviewUrl::App` path (`index.html?view=settings`, `docs/`); Tauri resolves it against the dev
  server or the asset protocol as appropriate. A port in a window builder is wrong in dev and
  meaningless when packaged.
- **Restriction 4 — Auxiliary servers bind port 0.** This template ships no listening socket (the
  embedded documentation is served by the asset protocol, which is what makes it work offline). Any
  future loopback server must `TcpListener::bind(("127.0.0.1", 0))`, take the OS-assigned port and
  hand it to the window builder. Never add a "just in case" fixed port.
- **Restriction 5 — Probe every loopback family.** `localhost` is not an address: on Windows it
  commonly resolves to `::1`, and this repository measured `http://localhost:1420` answering while
  `127.0.0.1:1420` refused. Free-port checks therefore cover `127.0.0.1` **and** `::1`, treating a
  family that cannot be bound as *unsupported* rather than *occupied*.
- **Restriction 6 — Prove the port in the running app.** `get_runtime_origin`
  (`src-tauri/src/local_host.rs`) reports the origin the calling window is actually loaded from —
  read from the live webview URL, not from configuration — plus whether that port still answers; it
  is shown in Settings → Help. A development build also probes the configured dev URL once at
  start-up and records the outcome (Rule 8), so a dead dev port becomes `nothing is listening on
  127.0.0.1:1420` in the log instead of an unexplained white window.
- **Why:** a silently mismatched port is the most expensive kind of bug in a Tauri project — the
  build succeeds, the terminal looks calm, and the window simply never paints. One allocator plus
  two explicit injections makes the agreement mechanical, and failing loudly where the port was
  *proven free* keeps a genuine race from masquerading as "still compiling".
- **Enforcement / verification path:** `npx tsc --noEmit`, `npm run build`, `cargo check`; then
  `npm run tauri:dev` while a second instance is running (the new session must take the next free
  port and both must work). Never verify through an external browser (Rule 6).


## Rule 10: Agent Skills Standard (`.agent/skills/`)
- **The Mandate:** Reusable agent procedure lives in `.agent/skills/<skill-name>/SKILL.md` — one
  folder per concern, in the portable **Agent Skills** format (agentskills.io) — and every skill
  in that tree is **registered** so the agent actually applies it. A skill folder is inert: no
  client reads it unless a rule names it. This template therefore ships three skills and one
  activation surface, and the two are updated together.
- **The registered set.**
  | Skill | Path | Applied when |
  | --- | --- | --- |
  | `goal-loop` | `.agent/skills/goal-loop/SKILL.md` | The work must persist autonomously to a **verifiable stop condition**, or a running loop needs monitoring, pausing, tightening or debugging. |
  | `setup-help` | `.agent/skills/setup-help/SKILL.md` | The user wants a setup, install, configuration or environment bring-up walked through step by step. |
  | `decision-critic` | `.agent/skills/decision-critic/SKILL.md` | Before declaring a non-trivial task done, or when the user asks to see or challenge the decisions made. |
- **Restriction 1 — Recognition is explicit, never assumed.** The activation table lives in
  `.cline/rules/agent-skills.md`, which is always in the agent's context. Adding, renaming or
  removing a skill is a **two-file change**: the skill folder *and* that table (plus this rule,
  which is the canonical statement). A skill that is not in the table is not part of the workflow.
- **Restriction 2 — Read the body before producing the output it governs.** The frontmatter
  `description` answers "should this fire?"; the body answers "how". Where a body prescribes a
  shape — `setup-help`'s *Current step* / `----` / *Still remaining* block, `goal-loop`'s four-part
  contract, `decision-critic`'s log-entry form — that shape is followed literally.
  `references/` and `scripts/` load only when the body says so; never preloaded.
- **Restriction 3 — The format contract holds.** Frontmatter `name` is lowercase, hyphenated and
  **exactly matches the parent folder name** (a mismatch fails to load, silently). The
  `description` carries *what* + *when* + the phrases a user would actually say, and the whole
  value is single-quoted when it contains `: ` — an unquoted colon-space is a nested mapping to a
  strict YAML parser. No `<` or `>` in frontmatter (system-prompt injection). Relative
  forward-slash paths only. One concern per skill. No human-facing docs inside a skill folder.
- **Restriction 4 — Skills sequence work around the guardrails; they never override one.** A
  `goal-loop` stop condition is expressed as a real gate (`npx tsc --noEmit`, `npm run build`,
  `cargo check`, `npm run tauri build`), not as a feeling. `setup-help` persists multi-session
  setup state to `memory-bank/setup-state.md`, the same durable surface the memory-bank protocol
  already uses, and deletes it when the setup completes. `decision-critic` writes in the
  **existing** `memory-bank/decisionLog.md` shape (`## [YYYY-MM-DD] Title` + `- **Decision:**` /
  `- **Rationale:**`), never rewrites an older entry, and never records a verification it did not
  run (Rule 8).
- **Restriction 5 — No new dependency, no new capability, no script execution by default.** The
  skills are Markdown. Activating one adds no package, no capability scope and no build step, and
  nothing in `.agent/skills/` is bundled into `dist/` or the binary.
- **Restriction 6 — Adaptations are recorded, not smuggled.** A skill imported from an upstream
  repository is re-bound to this template's gates *in the file*, and any deliberate divergence
  from upstream (e.g. `goal-loop`'s stop conditions naming this repo's commands) is stated in the
  skill body and in `memory-bank/decisionLog.md`.
- **Why:** an unregistered skill is indistinguishable from no skill — the wording, the format and
  the trigger conditions all exist already, but nothing tells the agent to look. Making
  registration explicit also makes the set auditable: three rows, three folders, one table, and a
  reviewer can see in one place which procedures the agent will apply without being asked.
- **Enforcement / verification path:** the folder name matches the frontmatter `name` for each
  skill; every skill in `.agent/skills/` appears in the activation table and vice versa (a
  count-and-name cross-check, not a spot-check); `npx tsc --noEmit`, `npm run build` and
  `cargo check` are unaffected because nothing here is compiled. Never verify through an external
  browser (Rule 6).

