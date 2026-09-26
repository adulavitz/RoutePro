# Decision Log

## [2026-09-24] Master Template Architecture
- **Decision:** Adopt a strict Rust-first backend policy for all file handling and disk persistence, forbidding frontend direct file system manipulation.
- **Rationale:** Ensures cross-platform stability, eliminates security/permissions drift across webview boundaries, and keeps heavy processing off the main UI thread.
- **Decision:** Implement guarded `safeInvoke` and `safeListen` wrappers.
- **Rationale:** Prevents fatal unmounting crashes when running or testing components outside of a native Tauri webview.

## [2026-09-25] Settings as an Independent Native Window
- **Decision:** Settings is a **runtime-spawned native window**, never a window declared in
  `app.windows`.
- **Rationale:** Tauri builds every `config.app.windows` entry during `app::setup` *before* the
  user's setup closure, so a config-declared Settings window is created at boot: it appears on
  every launch and races the main window's own boot. Spawning it from an `async` command instead
  means it exists only when asked for, and window creation is marshalled through the event loop.
- **Decision:** Every window-lifecycle command (`open_settings_window`,
  `get_settings_nav_target`, `close_settings_window`, `apply_settings`) is `async fn`.
- **Rationale:** A synchronous command runs on the Win32 UI thread *inside the triggering
  webview's WebView2 IPC callback*; creating or destroying a second webview controller there is
  nested UI-thread work that presents as a white, never-painted window with frozen frame chrome.
- **Decision:** **One HTML entry** (`index.html`) for both windows; routing happens in
  `src/main.tsx` on the window label **and** a `?view=settings` query marker, with `#settings`
  accepted for browser previews.
- **Rationale:** A second Vite entry (`settings.html`) is emitted under a nested build path while
  Tauri resolves it at the dist root, which 404s and blanks the window. Two independent routing
  keys mean a future refactor of either one cannot silently regress to a blank page.
- **Decision:** `base: "./"` in `vite.config.ts`.
- **Rationale:** Absolute `/assets/...` URLs point at the asset-protocol root and 404 in the
  packaged webview — the documented "packaged blank screen".
- **Decision:** Settings persistence lives in Rust at `<app data dir>/settings.json`, resolved via
  `app.path().app_data_dir()`. **Deviation from the reference project**, which derives the same
  location from a `dirs-next`-based ledger path.
- **Rationale:** This template has no ledger module; Tauri's own path resolver needs **zero extra
  crates** and already keys the directory off the bundle identifier.
- **Decision:** The `tray` tab persists its preferences even though the tray module does not exist
  yet, and the pane says so in plain text.
- **Rationale:** An honest, non-functional-until-wired control beats a silently inert one, and
  the shape of the record will not change when the tray module lands.
- **Decision:** The capability lists both window labels: `windows: ["main", "settings"]`.
- **Rationale:** A runtime-created window whose label is absent from a capability is not
  authorised for any command; the Settings window would load but every IPC call from it would be
  denied.

## [2026-09-25] Native Tauri Execution Only (codified)
- **Decision:** Formalise a strict architectural rule — **`MASTER_GUARDRAILS.md` Rule 6: Native
  Tauri Execution Only** — and mirror it in `.cline/rules/tauri-standards.md` (Rule 6) plus a
  dedicated `.cline/rules/native-tauri-execution.md` rule file.
- **Content:** (1) never search for, reference, or attempt to locate/launch an external browser
  executable (`chrome.exe`, `msedge.exe`, `firefox.exe`, `chromium`, `safari`, …); (2) Tauri runs
  entirely as a self-contained native desktop binary on the OS webview runtime — WebView2 on
  Windows, WebKit on macOS/Linux; (3) all window creation, window management, IPC, and asset
  rendering are handled exclusively through Tauri's built-in `WebviewWindow` API and the Rust
  backend; (4) multi-window workflows use runtime on-demand window spawning, never boot-time static
  declarations.
- **Rationale:** Sub-points 2–4 were already enforced by code and recorded as lessons, but they were
  not stated as a single binding rule, so an agent session could still reach for an external browser
  to "verify" a window. An external browser is a different runtime — no
  `window.__TAURI_INTERNALS__`, no IPC, no asset protocol, no capability model — so it yields no
  valid evidence and its `file://` origin cannot even load the ES-module bundle. Making the rule
  explicit and discoverable keeps every future session bound to native Tauri behaviour
  (`npm run tauri dev` / `npm run tauri build` for live proof; `tsc` / `vite build` / `cargo check`
  / `cargo build` as static gates).

## [2026-09-25] Unified UI Component Standard — Watermelon UI (Rule 7)
- **Decision:** Formalise **`MASTER_GUARDRAILS.md` Rule 7: Unified UI Component Standard** —
  mirrored in `.cline/rules/tauri-standards.md` (Rule 7) and carried in full by the new
  `.cline/rules/ui-standards.md` — binding every UI element to the curated **Watermelon UI**
  component set in `src/components/ui/` or to the centralized design tokens in
  `src/styles/theme.css`.
- **Content:** (1) curated component library only — no hand-rolled styled `<button>` /
  `<input>` / `<select>` / dialog / card in a view; (2) no ad-hoc styling — no random inline
  styles, no external component library, no conflicting palette (default neon greens, unapproved
  bright primaries, mismatched radii); (3) consistency first — every new feature inherits the
  dark-mode maritime DNA (deep slate surfaces, operational blues, rounded-rectangle card
  containers, shared type scale); (4) documented in `decisionLog.md`, `activeContext.md` and
  `progress.md`.
- **Decision:** Split the stylesheet by responsibility instead of keeping one file per app:
  `src/styles/theme.css` (tokens + base layer — the **only** file allowed to contain raw colour,
  radius, spacing, shadow, motion or type literals), `src/components/ui/ui.css` (the curated
  components) and `src/App.css` (layout and composition only).
- **Rationale:** `App.css` previously mixed visual identity with page layout, so any view could
  quietly out-style the system. With the tokens in their own, first-imported sheet a re-skin is
  one file, and the import order in `src/main.tsx` (`theme.css` → `ui.css` → `App.css`) encodes
  the dependency order: tokens, components, then layout.
- **Decision:** Retarget the palette to the maritime token set — canvas `#0f172a`, card
  `#1e293b`, sunken `#0b1220`, raised `#273549`, border `#334155` (`#475569` strong), accent fill
  `#0284c7`, accent text `#38bdf8`, ink on accent `#04121f`.
- **Decision:** **Eliminate `--ok` (`#2fcf7a` / `#14713c`) entirely** and replace the "ok" slot
  with `--success: #2dd4bf` (seafoam teal) plus a `--success-soft` tint.
- **Rationale:** the old neon green was the one hue in the old sheet that belonged to no part of
  the maritime palette, and Rule 7 forbids default greens outright. Seafoam teal sits beside the
  cyan/sky accents already in use, so a success chip reads as part of the design language instead
  of as an alarm.
- **Decision:** Deliver the set as typed wrappers plus a small CSS vocabulary: `Button`, `Input`,
  `Toggle`, `RadioGroup`, `Card` (+ `CardHeader` / `CardBody` / `CardFooter`), `Badge`, `Modal`,
  `Toast` / `ToastRegion` / `useToasts`, and the `ui-*` layout/typography primitives
  (`ui-stack`, `ui-cluster`, `ui-field`, `ui-label`, `ui-hint`, `ui-defrow`, `ui-scroll`, …).
  Barrels at `src/components/ui/index.ts`; class joins go through `cx`.
- **Deviation from the requested list:** `Radio.tsx` (`RadioGroup`) was added beyond the named
  components because the Appearance pane's theme picker was an ad-hoc `.radio-row`, and a curated
  single-choice control is the only Rule 7-compliant way to replace it. The inventory in Rule 7
  and `ui-standards.md` lists it.
- **Decision:** Replace the ad-hoc `.notice-banner` / `.error-banner` markup with the `Toast`
  component — inline `Toast` for persistent notices (offline preview, save failure) and
  `ToastRegion` + `useToasts` for transient confirmations (dashboard theme change).
- **Rationale:** two banner classes with hand-written ARIA roles were exactly the drift Rule 7
  targets; a single surface keeps the tint, radius, icon and live-region semantics
  (`role="alert"` for `danger`, `role="status"` otherwise) identical everywhere.
- **Decision:** Ship `Modal` implemented but unmounted in this template.
- **Rationale:** Settings is a genuine independent native window (Rule 6), so there is no in-window
  dialog to host; the component is the approved way for a downstream view to add one, and its
  usage example lives in the JSDoc plus `ui-standards.md` §4.
- **Decision:** Document a single inline-style exception — the runtime fault overlay and the
  missing-`#root` fallback in `src/main.tsx`.
- **Rationale:** those paths must still render when the fault being reported *is* a failed
  asset/CSS load, so they cannot depend on the token sheet resolving. The literals mirror the dark
  tokens by hand and are called out in Rule 7 rather than left as an undocumented escape hatch.
- **Refactor scope:** `src/App.tsx`, `src/components/MainHeader.tsx`,
  `src/components/SettingsModal.tsx`, `src/SettingsWindow.tsx` and
  `src/components/ErrorBoundary.tsx` — every raw styled control replaced (hero panel, header
  glyphs, tab rail, preference switches, theme picker, window frame, notices, crash card), and
  `index.html`'s first-paint palette re-synced to `--surface-canvas` / `--text`.
- **Verification:** `npx tsc --noEmit` → **EXIT 0**; `npm run build` → **EXIT 0** (47 modules,
  `index-*.css` 17.78 kB, `index-*.js` 257.54 kB, relative `./assets/...` URLs);
  `cargo check --quiet` → **EXIT 0**. Built-stylesheet sweep: zero legacy selectors (`.btn`,
  `.icon-btn`, `.notice-banner`, `.error-banner`, `.topbar`, `.toggle-row`, `.settings-tab`,
  `.crash-*`, `--ok`), zero neon greens, all required token values present, 98 distinct `ui-*`
  selectors. **This sweep was insufficient and its `ui-*` count was inflated** — see the
  correction in the switch-variants entry below.

## [2026-09-25] Switch variants — "Switch 10" theme control + "Switch 12" stacked toggle lists
- **Decision:** Split the switch into one control plus two presentations instead of duplicating
  styling: **`SwitchControl`** (the hidden `role="switch"` checkbox + track + thumb, deliberately
  rendering *no* labelling element) is composed by **`Switch`** (its own `<label>` — the
  standalone "Switch 10" shape) and by **`Toggle`** (a list row whose copy names the switch — the
  "Switch 12" shape). All three share one `.ui-switch__*` rule set in `ui.css`, so the visual
  switch exists exactly once and cannot drift between the standalone control and the list rows.
- **Decision:** The Appearance theme picker is now the standalone `Switch` (`checked` = light
  theme) with `onIcon="☀"` / `offIcon="☾"` crossfading inside the thumb, plus a `Badge` that
  spells the active mode out in words. `RadioGroup` is consequently no longer mounted by any view;
  it stays in the approved inventory for 2–4 option sets.
- **Rationale:** a binary preference is a switch, not a two-item radio group, and the radio row
  was the last ad-hoc control left in the Settings surface. The binding is unchanged: `onChange`
  still emits `{ theme }` into the existing patch pipeline, which merges onto the latest known
  record and routes through `apply_settings`, so Rust stays the source of truth and the
  offline-preview / error paths are untouched.
- **Decision:** Multi-item groups (Alerts, Tray & Startup) are wrapped in the new **`ToggleList`**
  container: compact rows (9 px / 12 px padding, copy left, switch right), hairline separators
  between rows, whole-row hover, and the group surface + `role="group"`/`aria-label` supplied by
  the container rather than by each row.
- **Rationale:** the previous rows put the switch on the left with a full-width border under every
  item, so a four-item group read as four separate blocks and consumed noticeably more height.
  "Switch 12" is both more compact and more legible (labels align, switches form a column), and
  any future settings group inherits it by wrapping its rows in `ToggleList`.
- **Visual spec (tokens only):** 44×26 track, 20 px thumb at a 2 px inset (20 px travel, content
  42 px − 20 px thumb − 2 px inset); off = `--surface-sunken` track with a `--surface-raised`
  thumb; on = `linear-gradient(135deg, var(--accent), var(--accent-hover))` with an
  `--accent-hover` border and a `0 0 0 3px var(--accent-soft)` halo, the thumb in `--accent-ink`
  carrying an `--accent-bright` glyph; focus uses `--accent-ring`; all transitions are
  `--transition-base`.
- **Defect found and fixed while verifying this change:** three unterminated blocks in
  `src/components/ui/ui.css` (`.ui-defrow__value`, `.ui-toast-region` and `.ui-badge--success`,
  all left over from line-numbered inserts in the previous session) had silently nested every
  following rule. The built bundle was therefore emitting `.ui-defrow__value .ui-btn{…}`,
  `.ui-toast-region .ui-badge{…}` and so on — buttons, inputs, badges, modals and toasts were only
  styled *inside* those ancestors. All rules are now authored flat, the sheet dropped 19.21 kB →
  17.73 kB, and the bundle carries **zero** descendant-scoped component selectors. Guardrail
  recorded in `memory-bank/mistakes.md` §11.
- **Verification:** `npx tsc --noEmit` → **EXIT 0**; `npm run build` → **EXIT 0** (48 modules,
  `index-*.css` 17.73 kB, `index-*.js` 257.85 kB, relative `./assets/...` URLs);
  `cargo check --quiet` → **EXIT 0**. Structure validator over `theme.css` / `ui.css` / `App.css`:
  no rule nested inside another rule, no dangling declaration, balanced braces, single `@media`
  intact. Bundle audit: 163 rules, 103 distinct `ui-*` classes,
  `.ui-switch__input:checked~.ui-switch__track` present, the stale `.ui-toggle__input/__track/
  __thumb` control selectors gone, token-only gradient confirmed, no raw colour literal outside
  `theme.css`.
- **Correction to the previous entry:** its "98 distinct `ui-*` selectors" figure was inflated by
  exactly this nesting defect — each mis-scoped selector still matched the `ui-*` pattern, and no
  assertion in that sweep compared selector *shape*. Pattern-sweeping the bundle for class names
  is not evidence that the CSS applies where it is meant to.

## [2026-09-25] About pane — config-derived identity, split layout, bundled visual
- **Decision:** `src/appInfo.ts` (new) is the single front-end source of application identity.
  `APP_INFO.displayName` comes from `tauri.conf.json → app.windows[0].title` (falling back to
  `productName`), `version` from that same configuration (falling back to `package.json`),
  `packageName` from `package.json`, `identifier` from the configuration, and `shell` is composed
  from the declared dependency lines in `package.json` (`^2` → `2`, `~6.0.3` → `6.0.3`).
- **Rationale:** the About pane hardcoded `"tauri-master-template"`, `"0.1.0"` and
  `"Tauri v2 · React 19 · TypeScript"` — three strings that would silently rot the moment the
  product is renamed, the version bumps or a dependency moves. The heading is now
  `About <name>` and every metadata row traces to a build-configuration field, so the pane cannot
  drift from the shipped build.
- **Decision:** identity is resolved at **build time only** — deliberately no
  `plugin:app|name` / `|version` IPC.
- **Rationale:** the pane must render identically in the main webview, in the runtime-spawned
  Settings window and in a bridge-less preview; a runtime read would add a capability surface (and
  a Rule 2 question) purely for a label. **Recorded trade-off:** importing `tauri.conf.json`
  inlines that configuration into the front-end bundle, so it must never hold a secret — it
  currently contains only build paths, window geometry and bundle identity.
- **Decision:** the About pane's top band is a two-column split at ≈25 % of the window height
  (`min-height: 25vh`, `1fr 1fr`): identity on the left (`CardHeader` "About <name>" plus the
  Version / Package / Bundle ID rows), the `offshore-vessels.jpeg` visual on the right; the build &
  storage detail (Shell, Persistence, Settings file, Runtime, Last saved) sits below in a
  `Card variant="sunken"`.
- **Rationale:** the pane used to open straight into a flat list of label/value rows with no
  hierarchy. The band gives it a face — what this build is, and what it looks like — while keeping
  the operational detail one glance away. `justify-content: center` centres the copy optically
  inside the band, and `align-items: stretch` + `object-fit: cover` lets the image fill whatever
  height the band takes; at ≤720 px the band stacks and the image keeps a 16/9 floor.
- **Asset handling:** `src/assets/offshore-vessels.jpg` was renamed to **`offshore-vessels.jpeg`**
  (the filename the request references) and is **imported through Vite**
  (`import offshoreVessels from "../assets/offshore-vessels.jpeg"`) rather than referenced by a
  hand-written URL.
- **Rationale:** an import turns a missing or mis-cased file into a **build failure** instead of a
  broken `<img>` inside the shipped binary, and Vite emits a chunk-relative URL
  (`new URL("offshore-vessels-Dw1F09V2.jpeg", import.meta.url)`) that resolves to the very same
  `dist/assets/` directory the dev server and the packaged asset protocol both serve. Rule 5 was
  extended accordingly: it now covers `src/assets/` and requires bundler-imported assets, with
  `public/` reserved for files that must keep an exact un-hashed path.
- **Naming:** the request's `--wm-radius-md` / `--wm-radius-lg` map to this sheet's `--radius-md` /
  `--radius-lg`. No `--wm-*` aliases were added — a second name for the same token is exactly the
  drift Rule 7 forbids. The media frame uses `--radius-lg`, `--border` and `--surface-sunken`.
- **Verification:** `npx tsc --noEmit` → **EXIT 0**; `npm run build` → **EXIT 0** (52 modules,
  `offshore-vessels-Dw1F09V2.jpeg` 219.79 kB emitted alongside the hashed CSS/JS, CSS 18.29 kB,
  JS 260.43 kB, `dist/index.html` still relative); `cargo check --quiet` → **EXIT 0**.
  Asset-resolution audit: the URL is emitted chunk-relative, resolution was simulated for both
  `http://tauri.localhost/` and `tauri://localhost/` chunk bases (both land on
  `…/assets/offshore-vessels-Dw1F09V2.jpeg`), that file exists on disk, and the bundle contains
  **zero** absolute `/assets/` references. Configuration audit: window title, product/package name,
  bundle identifier, version and the dependency lines are all present in the bundle (the `shell`
  string is composed at runtime from the inlined JSON). CSS audit: `.about__*` rules present with
  `min-height:25vh` and `border-radius:var(--radius-lg)`, zero raw colours in the About rules, and
  the structure validator reports all three sheets clean.
- **Not yet run:** the interactive `npm run tauri dev` pass — the packaged-asset verification here is
  static (existence + URL-shape + path mapping), not a rendered frame.

## [2026-09-25] Persistent Diagnostic Logging (Rule 8)
- **Decision:** Adopt `tauri-plugin-log` as the single logging subsystem, configured with
  `TargetKind::LogDir` (plus `Stdout`) and `TimezoneStrategy::UseLocal`, and formalise it as
  **`MASTER_GUARDRAILS.md` Rule 8** — mirrored in `.cline/rules/tauri-standards.md` Rule 8 and in
  the dedicated `.cline/rules/diagnostic-logging.md`.
- **Rationale:** the template had a front-end fault overlay and console lines — enough to see a
  fault while the window is open, useless the moment it closes. The release binary ships with
  `windows_subsystem = "windows"`, i.e. **no console at all**, so a support request needs a record
  carrying a timestamp, a build identity and a stack.
- **Decision:** Keep `Stdout` beside `LogDir`, with `max_file_size = 2 MB` and
  `RotationStrategy::KeepOne`.
- **Rationale:** dev keeps the live terminal trace it always had; the rotated file is *kept* rather
  than discarded because a crash usually lands early in a session — precisely the record the
  drop-file default throws away. Two files bound the disk cost.
- **Decision:** Verbosity is `log::LevelFilter::Debug` in dev / `Info` in release.
- **Rationale:** the smoke test's DevTools echo and the Rust debug lines are what make a dev log
  useful; a shipped log stays readable and small. **Recorded compile-time surprise:**
  `Builder::level` converts *from* `log::LevelFilter`, not from the crate's own `LogLevel`, and
  `max_file_size` takes `u128` (not `usize`) — both found by `cargo check`, not by the docs.
- **Decision:** The front end reaches the log through a new guarded module (`src/logging.ts`:
  `logError` / `logWarn` / `logInfo` / `logDebug`), never through `@tauri-apps/plugin-log`'s exports
  directly.
- **Rationale:** the plugin's guest binding is `invoke("plugin:log|log", …)` in disguise, so calling
  it from `componentDidCatch` or `window.onerror` would reject exactly where a front end can least
  afford a rejection — the fault being reported would be replaced by the failure to report it.
  Re-implementing the command on top of `safeInvoke` was **rejected**: it would hard-code a private
  wire format (a numeric level plus the plugin's message stringification) into this repository and
  break silently on a plugin upgrade. **Recorded deviation:** this is the one place the front end
  calls a plugin binding rather than `safeInvoke`; the wrapper delivers the guarantee Rule 2 exists
  for — never throws, never surfaces a rejected promise, and skips the file entirely without a
  bridge.
- **Decision:** A new Rust diagnostics module (`src-tauri/src/diagnostics.rs`) owns three commands —
  `get_log_info`, `open_log_directory`, `open_diagnostics_mail` — and the log directory is resolved
  in `setup` into `AppState` via `app.path().app_log_dir()`.
- **Rationale:** Rule 1 — the front end must not read a log file, and the report must not be built
  from a path the front end guessed at. `app_log_dir()` is the *same* directory `TargetKind::LogDir`
  resolves to, so Settings → Help prints the real location instead of a plausible one.
- **Decision:** The two OS actions run through the opener plugin's **Rust** API
  (`tauri_plugin_opener::open_path` / `open_url`), not its IPC commands.
- **Rationale:** the IPC commands are scope-gated, so a `mailto:` target would have needed a widened
  URL scope plus an `opener:allow-open-url` entry. The Rust API needs no permission, so the entire
  capability change is one line: `"log:default"`.
- **Decision:** The `mailto:` body is percent-encoded in Rust and its tail capped at 1 200 chars; the
  full report goes to the clipboard instead.
- **Rationale:** some mail clients truncate long URLs, and an unencoded `&`, `#` or bare newline
  would cut the body short or inject extra headers. The complete record stays on disk one click away
  through *Open log folder*. The report itself is composed in Rust from a bounded read (last 48 kB,
  80 lines) — a log file may be megabytes and the operator needs the tail.
- **Decision:** The support recipient is `option_env!("TMT_SUPPORT_EMAIL")`, empty by default.
- **Rationale:** this repository is a *template*; a hardcoded address would route every downstream
  product's diagnostics to a stranger's inbox. Empty opens the mail client with a blank *To:* that
  the operator fills in.
- **Decision:** The Rust panic hook is installed from `setup` (after the logger starts) and records
  through `log::error!` before deferring to the previous hook.
- **Rationale:** a panic is the only fault the front end can never observe, and the release binary
  has no console to print it to. Deferring keeps the developer's own panic output unchanged.
- **Decision:** `settings.rs` no longer discards its `Result`s — an unreadable or corrupt settings
  file, a failed directory create and a failed write each leave a record.
- **Rationale:** the previous revision used `let _ = …` on every write, so a full disk or a
  permission change silently dropped the preference and the UI still reported success. Recording the
  failure is the entire point of Rule 8.
- **Decision:** The support surface is Settings → Help (log folder, file count, size, newest-record
  time, plus copy / email / open-folder) and the crash card (copy / email beside Reload).
- **Rationale:** a log nobody can reach is not a support path, and the crash card is where a report
  is most obviously wanted. The Help pane also restates fresh-state honestly ("no record yet",
  "unavailable") instead of showing a fabricated zero.
- **Decision:** Add `formatBytes()` to `src/format.ts`, and give `.ui-defrow__value`
  `min-width: 0; overflow-wrap: anywhere` in `ui.css`.
- **Rationale:** an absolute Windows log path is a long unbroken monospace string; without the wrap
  it pushed its own label out of the row and clipped at the card edge. Both declarations are
  layout-only, live in the component set (Rule 7), and every pane's path rows benefit.
- **Verification:** `npx tsc --noEmit` → **EXIT 0**; `npm run build` → **EXIT 0** (55 modules, CSS
  18.32 kB, JS 267.47 kB, `dist/index.html` still relative); `cargo check` → **EXIT 0**, zero
  warnings. Bundle audit: `plugin:log|log` is present (so the guarded wrapper really routes to the
  plugin), all three diagnostics commands are present, `.ui-defrow__value{…overflow-wrap:anywhere}`
  is emitted, exactly one descendant-scoped `.ui-` selector exists (`.ui-toast-region .ui-toast` —
  the documented container→child pair), and all three stylesheets are brace-balanced with no nested
  rules. Two type errors were caught and fixed by the gate itself: `context` is a **reserved member
  of React's `Component`** (renamed to `faultContext`), and `composeDiagnosticsText` needed
  `context ?? ""` before `.map(…)` to stay inside `strict`.
- **Not yet run:** the interactive `npm run tauri dev` pass. That is what actually proves the file
  appears at the path the Help pane prints and that the mail/folder actions open the right targets;
  the static gates prove the wiring, not the file.

## [2026-09-25] Embedded Docusaurus Documentation Subsystem
- **Decision:** Ship product documentation as a **separate Docusaurus build target** in
  `docs-site/`, compiled into the application binary and opened in its own runtime-spawned
  `WebviewWindow` (`docs`). No server, no browser, no network.
- **Decision:** Two documentation paths — **User Help** (`docs/user-help/**`) and **Technical
  Documentation** (`docs/technical/**`) — as two `autogenerated` sidebars over **one** docs-plugin
  instance.
- **Rationale (one instance):** the multi-instance form of `@docusaurus/plugin-content-docs` has a
  documented caveat (a non-default instance is not reachable from the `useDocsVersion`-style theme
  hooks) and buys nothing here, because the two paths need separate navigation, not separate version
  namespaces. `sidebars.ts` maps each folder to its own sidebar, so a dropped-in Markdown file
  appears in that path immediately.
- **Decision:** `baseUrl: '/docs/'` **and** `routeBasePath: '/'`, with `trailingSlash: true` and
  `onBrokenLinks: 'throw'`.
- **Rationale:** the site shares its origin with the application, so its assets must be namespaced
  under `/docs/` — while the *route* base must not double that prefix. The first build proved why
  this matters: with the plugin's default `routeBasePath: 'docs'` every route came out as
  `/docs/docs/user-help/…` and the broken-link gate failed the build. Routes are now
  `/docs/user-help/…` and `/docs/technical/…`, exactly what the navbar, footer and landing page link.
- **Decision:** the window is opened at `WebviewUrl::App("docs/")` — **with** the trailing slash.
- **Rationale:** Tauri 2.11's `AppManager::get_asset` strips a trailing `/` and resolves `path` →
  `path.html` → `path/index.html` → root `index.html`, so `docs/` serves `dist/docs/index.html`
  **while the browser pathname stays `/docs/`** — exactly the route Docusaurus's client router
  expects. Opening `docs/index.html` directly would change the pathname and render the site's own 404
  page. That reasoning is written down in the site itself (Technical → Guides → *Embedding this
  documentation*) so nobody "simplifies" it back.
- **Decision:** the build is wired through `scripts/docs-build.mjs` (toolchain check → token-parity
  gate → `docusaurus build` → wipe-and-copy into `public/docs`), **`npm run build` runs it first**,
  and `predev` performs a cheap mtime freshness check.
- **Rationale:** `public/docs` → `dist/docs` → embedded assets is the only path that makes the
  documentation part of the product, and putting it inside `npm run build` means Tauri's
  `beforeBuildCommand` cannot produce a bundle without it. The freshness check exists because the
  docs window loads from the dev server's `public/` directory in development, so the bundle must
  exist before that server starts.
- **Decision:** the site keeps its own copy of the maritime tokens
  (`docs-site/src/css/tokens.css`) rather than importing `src/styles/theme.css`, and
  `scripts/check-token-parity.mjs` fails the build on any drift.
- **Rationale:** two different build systems (webpack vs Vite) with different base URLs; importing
  across the boundary would drag the application's element defaults into a site whose chrome belongs
  to Infima. A copy is only safe if drift is impossible, so the gate turns it into a named failure.
- **Decision:** the docs site is offline by construction — no Algolia search, no analytics, no
  sitemap, no CDN fonts; its only assets are local files under `static/img/`.
- **Rationale:** the machines this product targets frequently have no network, and a documentation
  page that needs one is not documentation.
- **Decision:** `docs` joins the capability's `windows` list; no permission is added, because the
  Docusaurus page makes no IPC calls at all.
- **Decision:** no `get_docs_nav_target` / pending-route handshake, unlike Settings (`PENDING_TAB`).
- **Rationale:** the Settings page is *our* bundle and can pull a deep-link target on mount; the docs
  window's page is a foreign static bundle that cannot. A new window is therefore **built** with its
  route, and an already-open one is **navigated** by `open_docs_window` through Tauri's own
  `navigate` API. A command nobody can call was drafted and deleted in the same pass — an inert API
  is worse than a missing one.
- **Verification:** `npm run check:tokens` → EXIT 0 (82 declarations, 2 token blocks);
  `docusaurus build` → `[SUCCESS] Generated static files in "build"` under `onBrokenLinks: 'throw'`
  (so every navbar, footer, in-doc and landing-page link resolves); `npm run build` → EXIT 0 with
  `[docs] bundled 38 file(s), 0.85 MB → public/docs`, 58 modules,
  `dist/assets/index-*.js` 271.14 kB + CSS 18.32 kB; `dist/docs/**` contains `index.html`,
  `user-help/index.html`, `user-help/getting-started/index.html`,
  `technical/guides/dynamic-port-binding/index.html` and `img/logo.svg`; the built
  `dist/docs/index.html` references **absolute** `/docs/assets/...` URLs (the namespace the packaged
  asset protocol needs); an HTTP GET against the dev server returned 200 for `/docs/`,
  `/docs/user-help/` and a docs asset — the dev-mode half of the same resolution.
- **Not yet run:** `npm run tauri dev` with the Documentation window open (the interactive pass), and
  `npm run tauri build` for the embedded-asset regression.

## [2026-09-25] Centralized Rust File-Handling Utility (Rule 2 surface)
- **Decision:** One disk surface — `src-tauri/src/file_ops.rs` (commands) with `src/fileOps.ts` as
  the only front-end import. Operations: `read_text_file`, `save_text_file`, `create_file`,
  `create_folder`, `path_exists`, `open_path_with_default_app`, `pick_directory`.
- **Rationale:** Rule 2 already forbade file handling in the front end, but it named no surface, so a
  view could legitimately have reached for a plugin command. One named pair makes the rule
  auditable: a sweep for `plugin-fs` / `plugin-dialog` / `plugin-opener` outside those two files is
  now a complete check.
- **Decision:** paths are composed in Rust. `saveTextFile(directory, fileName, contents)` takes a
  folder and a *single-component name*; Rust joins them and rejects separators, `..`, reserved
  characters, control characters and a trailing dot/space (which Windows would silently drop). Only
  absolute paths are accepted for the rest.
- **Rationale:** `directory + "/" + name` in TypeScript would put path semantics, platform rules and
  a traversal risk in the layer that cannot test them. The same concatenation that works in dev can
  write next to the wrong working directory in a packaged launch — which is how "saved successfully"
  produces a file nobody can find.
- **Decision:** the native folder picker comes from `tauri-plugin-dialog`'s **Rust** API
  (`app.dialog().file().blocking_pick_folder()` on a `spawn_blocking` task), not its IPC commands.
- **Rationale:** the IPC form is scope-gated by the capability, so using it would add a dialog
  permission (and a filesystem scope) for operations this module already brokers. The grant list did
  not grow: `core:default`, `opener:default`, `log:default`. Same reasoning as the diagnostics OS
  actions.
- **Decision:** `create_file` / `create_folder` **refuse an existing target**; `save_text_file` is the
  explicit overwrite path. A cancelled picker resolves `{ ok: true, cancelled: true }`.
- **Rationale:** a "create" that silently overwrites is data loss wearing a friendly name, and
  conflating "the operator changed their mind" with "the operation failed" trains people to ignore
  the banner that matters.
- **Decision:** `read_text_file` caps what it returns (4 MiB by default) and reports the file's real
  size when it refuses; the wrapper returns the *reason* via the new `safeInvokeDetailed` rather than
  only a fallback.
- **Rationale:** a webview is not a text editor — a 300 MB file would be marshalled across IPC,
  parsed and held in memory. And `safeInvoke`'s "never throws" contract means a fallback value alone
  cannot distinguish "the command answered with nothing" from "the command failed".
- **Decision:** the docs window is deliberately **not** part of `fileOps.ts` (a window concern, not a
  disk one), and `open_log_directory` stays in `diagnostics.rs` rather than becoming pick-then-open on
  the front end.
- **Rationale:** the log-folder action owns a precondition (create the folder when the logger has not
  written yet) that belongs next to the log; sequencing two generic primitives from a view would move
  that knowledge into the layer that cannot enforce it.
- **Decision:** `safeInvokeDetailed` lives in `src/ipc.ts` and `diagnostics.ts` delegates to it (its
  private `invokeOrFail` is deleted); `SupportAttempt` is now an alias of the shared `Attempt` in
  `src/types.ts`.
- **Rationale:** the "value plus why it fell back" pattern was about to exist twice; the guarded
  bridge is where it belongs, and one shared `Attempt` makes every guarded action report the same two
  fields.
- **Front-end usage (so the surface is not speculative):** Settings → Help gained *Export report to
  file…* — a native folder picker plus a write of the Rust-composed report as
  `diagnostics-<newest record epoch>.log`, named after the record it contains instead of reading a
  clock on the front end (Rule 3).
- **Verification:** `npx tsc --noEmit` → EXIT 0; `cargo check` → EXIT 0, **zero warnings**;
  `npm run build` → EXIT 0 with the commands a mounted view calls present in the shipped bundle
  (`save_text_file`, `pick_directory`, `open_docs_window`, `get_runtime_origin`). The wrappers no view
  calls yet (`readTextFile`, `createFile`, `createFolder`, `pathExists`, `openPath`,
  `closeDocsWindow`) are tree-shaken out of the chunk by design and hold the same status as the
  unmounted `Modal` / `Input` / `RadioGroup` components: typed, exported, documented API for
  downstream views, with the Rust commands registered and reachable.
- **Not yet run:** the folder picker and the export write in a live window (the interactive pass) —
  the static gates prove the wiring, not the dialog.

## [2026-09-25] Dynamic Port Binding (Rule 9)
- **Decision:** formalise **Rule 9 — Dynamic Port Binding (No Hardcoded Ports)**: a port is allocated
  once, by the component that needs it, and injected into every other party. Carried by
  `MASTER_GUARDRAILS.md` Rule 9, `.cline/rules/tauri-standards.md` Rule 9 and the new
  `.cline/rules/dynamic-port-binding.md`.
- **Rationale:** three literals described one decision (`vite.config.ts` `server.port: 1420` and
  `server.hmr.port: 1421`, plus `tauri.conf.json` `build.devUrl`). When they disagreed the application
  did not fail — it **hung**: Vite moved to the next free port, Tauri kept waiting on 1420, and the
  window never painted. A hang is the worst failure shape to diagnose, so the agreement has to be
  mechanical rather than hoped for.
- **Decision:** `scripts/dev-port.mjs` owns the decision — `findFreePort(1420)` walks `1420…1429`,
  then binds port `0` and takes the OS-assigned ephemeral port. `scripts/tauri-dev.mjs`
  (`npm run tauri:dev`) injects it into both consumers: `TMT_DEV_PORT` (inherited by
  `beforeDevCommand` → `vite.config.ts` binds it) and a generated overlay
  (`.dev/tauri-dev-config.json`) passed as `tauri dev --config`, which pins `build.devUrl`.
- **Rationale:** `build.devUrl` is read before anything starts while Vite decides its own port, so
  the only way to keep them equal is for one party to allocate and both to be told. `tauri.conf.json`
  keeps `1420` purely as the dormant default for a plain `tauri dev`; the launcher overrides it
  rather than editing it, so the tracked config never carries a live port decision.
- **Decision:** `strictPort` follows ownership — `true` when the launcher supplied a proven-free port,
  `false` for a bare `npm run dev`. The pinned HMR port (`1421`) is deleted; HMR rides the dev
  server's own socket.
- **Rationale:** with a launcher-supplied port a bind failure is a genuine race, and a silent move
  would leave Tauri waiting (a hang); without one nothing else is waiting, so an occupied 1420 must
  never hard-crash a dev session. Deleting `1421` removed a second, independently collidable bind.
- **Decision:** the resolver probes **`127.0.0.1` and `::1`**, treating a family that cannot be bound
  as *unsupported* rather than *occupied*.
- **Rationale (measured, not theoretical):** while a dev server was serving `http://localhost:1420`,
  a probe on `127.0.0.1:1420` reported the port free. `localhost` is not an address, and on Windows it
  commonly resolves to `::1`, so a single-family probe would have handed out a port that was already
  served. Recorded in `memory-bank/mistakes.md` §13.
- **Decision:** `src-tauri/src/local_host.rs` reports reality instead of repeating configuration:
  `get_runtime_origin` reads the **live webview URL** of the calling window (rendered as a *Runtime
  origin* row in Settings → Help), and a development build probes the configured dev URL once at
  start-up, recording `dev server reachable at host:port` or `nothing is listening on host:port — the
  window will not load`.
- **Rationale:** the blank-window signature belongs in the log file (Rule 8) rather than in
  someone's memory, and the allocated port belongs on screen where an operator can read it.
- **Decision:** no auxiliary server was added, and no speculative `reserve_local_port` command either.
- **Rationale:** the embedded documentation is served by Tauri's asset protocol, which is what makes
  it work offline, so the request's "if you spawn auxiliary servers" clause has no subject in this
  template. Rather than ship an inert port helper, the bind-`0` rule is written down (Rule 9
  Restriction 4, with the six-line snippet) for whichever feature first needs a loopback listener.
- **Verification:** `npx tsc --noEmit` → EXIT 0; `cargo check` → EXIT 0, zero warnings
  (`tauri-plugin-dialog 2.7.3` compiled); `npm run build` → EXIT 0;
  `findFreePort(1420)` → `{port: 1420, ephemeral: false}` while 1420 was demonstrably in use earlier
  in the session, and `ephemeralPort()` → 65230 (an OS-assigned port) — both proof that the fallback
  path works; `writeDevConfig` → `{"build":{"devUrl":"http://localhost:1499"}}`;
  `TMT_DEV_PORT=1499 npm run dev` ran `predev` (docs freshness check → "bundle is up to date") and
  Vite bound **1499**, answering 200 on `/` and `/docs/`; the port was free again after the server was
  killed (clean teardown).
- **Not yet run:** `npm run tauri:dev` in a real session while a second instance holds a port —
  specifically that two live windows coexist and that Settings → Help prints the allocated port. That
  is the interactive half; the static and scripted halves are green.



## [2026-09-26] Agent Skills Activation (Rule 10)
- **Decision:** Adopt the portable **Agent Skills** format (agentskills.io) for reusable agent
  procedure, rooted at `.agent/skills/<skill-name>/SKILL.md`, and ship three skills:
  `goal-loop` (persist autonomously to a verifiable stop condition), `setup-help` (walk a
  multi-step setup one step at a time, every remaining step always visible) and
  `decision-critic` (self-critical review of the decisions made, with confidence ratings and a
  decision-log entry).
- **Rationale:** this repository already mandates durable procedure for *humans* (numbered
  guardrails, the memory bank) but had no mechanism for reusable *agent* procedure that loads only
  when it is relevant. Skills are progressively disclosed — `name` + `description` are always in
  context and the body loads on match — so a workflow can be packaged without being paid for in
  every session. The folder format is an open standard, so the files stay portable to other
  clients.
- **Decision:** Activation is **explicit, never assumed.** `.cline/rules/agent-skills.md` carries
  the trigger table and is always in the agent's context; `MASTER_GUARDRAILS.md` Rule 10 is the
  canonical statement and `.cline/rules/tauri-standards.md` Rule 10 the condensed form. Adding,
  renaming or removing a skill is a **two-file change**: the folder *and* the table.
- **Rationale:** a skill folder is **inert** — nothing reads it unless a context file names it.
  The upstream files could have been copied in byte-perfect and been completely unread, which is
  indistinguishable from having no skills at all.
- **Decision (upstream correspondence, verified against the live repository):** `goal-loop` and
  `setup-help` are adapted from `davidondrej/skills`
  (`skills/agent-orchestration/goal-loop/` and `skills/ops-and-setup/setup-help/`). The third
  requested skill is `decision-critic`, adapted from upstream
  `skills/thinking-and-docs/decisions/`. The folder was named as requested, so the frontmatter
  `name` is `decision-critic` — the spec requires the two to agree exactly.
- **Deliberate deviations from upstream:** (1) upstream `decisions` is manual-only
  (`disable-model-invocation: true`) and is a single prompt; this template needs it as a workflow
  gate with automated decision logging, so the skill is model-invocable, adds explicit confidence
  ratings and writes to `memory-bank/decisionLog.md` in that file's existing format. (2)
  `goal-loop`'s stop conditions name this repository's real gates (`npx tsc --noEmit`,
  `npm run build`, `cargo check`, `npm run tauri build`) instead of generic ones. (3) `setup-help`
  persists multi-session state to `memory-bank/setup-state.md` rather than holding it only in
  context.
- **Decision:** no new dependency, no capability scope, no build step. The skills are Markdown and
  nothing under `.agent/skills/` is compiled, bundled or shipped in `dist/`.
- **Alternatives rejected:** (a) authoring under `.claude/skills/` — the clients this repository
  actually runs read `.cline/rules/`, and `.agent/skills/` was the requested path; (b) copying the
  upstream files verbatim — they reference other runtimes' tooling and would have been silently
  unread; (c) a single `AGENTS.md`-style mega-document — it loads in every session, which is the
  opposite of progressive disclosure; (d) registering the skills only in `README.md` — a
  human-facing file is not in the agent's context.
- **Verification:** `npx tsc --noEmit` → EXIT 0; `npm run check:tokens` → EXIT 0
  (`Token parity OK — 82 declarations across 2 token block(s) match.`); `npm run build` → EXIT 0,
  with the dropped-in probe page present at every stage of the chain at an identical byte count
  (17,516 bytes at `docs-site/build/user-help/verification/index.html`,
  `public/docs/user-help/verification/index.html` and `dist/docs/user-help/verification/index.html`).
  `npm run tauri build` → recorded in `memory-bank/progress.md` under the 2026-09-26 gates.
- **Not yet run:** the visual confirmation that the packaged documentation window *paints* the new
  page. A rendered window cannot be asserted from a terminal, and Rule 6 forbids standing up an
  external browser to fake the evidence — the operator step is written down in `progress.md`
  instead.

