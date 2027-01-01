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

## [2026-12-06] VCN Reusable-Module Port — Phase 1 (Rules 11–12, skills, guardrail refresh)
- **Decision:** port the application-agnostic *governance* layer of `vessel-chemical-navigator`
  into this template — nothing else in this phase. Eleven files changed and two created, all of them
  Markdown; **no `src-tauri/src/` and no `src/` runtime file was touched**. The donor audit produced
  a three-way classification (port as-is / port after stripping / do not port); that matrix and its
  evidence are the record of the read-only pass that preceded this one.
- **Decision (D1 — relational data):** adopt **Rule 11 (Relational Data & Migrations)** as a
  *contract* with a **generic** V001 placeholder, and record honestly that the module does not exist
  yet. Far more reusable than any single table: the migration registry, the `configure()` pragma set
  (`foreign_keys` is per-connection and a no-op inside a transaction — the trap the rule exists for),
  the `user_version` + `schema_migrations` pair, the newer-schema refusal and the compensable-write
  order are all application-independent. Excluded: the donor's database file name, its 13
  project-specific migrations and every product/SDS/location/manifest/ERAD table name. `rusqlite`
  was **not** added to `Cargo.toml` — a dependency no `src/` file names is a dependency that rots.
- **Decision (D2 — documents):** the only document capability this phase references is a generic
  **PDF classification** utility (is this text-based, scanned, image-based or mixed, and which pages
  need OCR). The donor's layout-and-field extraction pipeline is **excluded**, and so is its PDFium
  air-gap caveat: the layout crate's build script auto-downloads PDFium unless a vendored copy is
  pre-seeded, and the packaged binary must ship the library — a cost with no template-wide
  justification.
- **Decision (D3 — no icon dependency):** the ported rules require **neither `lucide-react` nor
  `@zxing/library`**. (The donor declares `@zxing/library` and never imports it.) Consequence: a
  hierarchical `TreeSelect` is **deliberately outside** the approved UI set — two chevrons are not
  worth an icon library — and `ui-standards.md` §4b says so, so a later author does not re-litigate
  it by accident.
- **Decision (D4 — no LAN/TLS):** the donor's LAN service, self-signed-certificate TLS and companion
  web app are **excluded** from the template's rules. `.cline/rules/dynamic-port-binding.md` was
  therefore left **untouched**: its donor §6 exception ("the LAN service is the one listening
  socket") is only true there, and importing it would teach the template to expect a socket it does
  not open. `.cline/rules/diagnostic-logging.md` was likewise untouched — its diff against the donor
  is four bytes (the log file name).
- **Decision (D5 — no operator identity):** profiles, PIN hashing, avatars and their bundled icon
  set are excluded. They are reusable, but they drag in three crates and an asset set, and nothing in
  the template needs them yet.
- **Decision (D6 — settings as panes):** record the modular settings structure — one concern per pane
  behind a barrel, the tab vocabulary in one file that the rail, the Rust deep-link validator and the
  window's own `TABS` must agree with, and shared `PaneHead`/`DefRow` parts — in **both**
  `MASTER_GUARDRAILS.md` Rule 7 and `.cline/rules/ui-standards.md` §4c, so a monolithic settings modal
  becomes a rule violation rather than a matter of taste. The template keeps its current
  single-window implementation until Phase 3.
- **Decision (D7 — the skills index filename):** `.agent/skills/README.md` stays the index — the
  donor renamed it `SKILLS_GUIDE.md`, and adopting that name would break this repository's existing
  pointers for no gain. What was adopted is the *content*: the exact registration surfaces, because
  this template's own `README.md` said "two-file change" while `milestone-checkpoint` already existed
  as a folder and the activation table did not mention it — the precise failure the donor's guide
  documents. The set is now named in **five** surfaces (folder · `.cline/rules/agent-skills.md` ·
  `MASTER_GUARDRAILS.md` Rule 10 · `.cline/rules/tauri-standards.md` Rule 10 ·
  `.agent/skills/README.md`), and `AGENTS.md` plus the root `README.md` deliberately **point at**
  them instead of enumerating: a sixth list is a sixth thing to drift.
- **Decision (D8 — no history import):** `memory-bank/*.md` was **not** copied. Those files are the
  donor's project history (811 KB of decision log) and importing them would fabricate a past this
  repository did not have. Only the *protocol* travels, and `.cline/rules/memory-bank-protocol.md`
  was already identical. This entry plus the refreshed `activeContext.md` bullets are the record.
- **Decision — the skill set goes from three to eight.** `anti-thrashing-guardrail` and
  `modular-architecture-enforcer` were copied **as-is** (both application-agnostic);
  `code-simplification` and `interface-design-and-review` (with its `references/` checklist) were
  adapted to this workspace's modules and gates; `milestone-checkpoint` replaced an 18-line stub with
  the full protocol (post-review prompt, gate table, record-before-commit, commit hygiene,
  boundaries). `goal-loop`, `setup-help` and `decision-critic` are unchanged.
- **Decision — the UI inventory is split into "present" and "reserved".** A rule that lists a
  component the barrel does not export is a promise nobody can keep; a rule that omits approved
  vocabulary invites duplication. `ui-standards.md` §4b therefore specifies `Textarea`, `Checkbox`,
  `Combobox`, `Popover`, `Progress`, `Spinner` and the internal `FieldHeader` as **approved but not
  yet present**, with the contract that matters for each (native `<progress>`, `role="combobox"` +
  `aria-activedescendant`, an in-tree popover with no portal, commit on `mousedown`), and says that
  the commit adding one moves its row into §4.
- **Why:** the donor's value to this template is not its domain — it is the *rules that were paid for
  in defects*: per-connection `foreign_keys`, an embedded migration registry with a frozen V001, a
  compensable two-store write, a reuse ladder, a checkpoint that will not commit a red tree, and an
  index whose count is stated where it is enforced. Copying those costs Markdown and nothing else;
  rediscovering them costs the same defects again.
- **Alternatives rejected:** (a) copying the donor's `SKILLS_GUIDE.md` byte-for-byte — it names six
  registration places this repository does not have, so it would have been wrong on arrival;
  (b) importing the donor's `ui-standards.md` wholesale — 36 `--imdg-*` tokens, a `TreeSelect` that
  needs icons and nine mount tables for views that do not exist here; (c) writing Rule 11 only once
  `db.rs` exists — then the first feature to need a store would invent a shape, which is the whole
  problem the rule prevents; (d) declaring Rule 11's module as present, or shipping an inert
  `rusqlite` dependency — both are statements about code that is not there; (e) a sixth skill list
  in `AGENTS.md` — one more thing to drift, in the file most likely to be read alone.
- **Verification (run this session):** `npx tsc --noEmit` → EXIT 0. `npm run build` → completed with
  no error markers: the docs step reported `[SUCCESS] Generated static files in "build"` and
  `[docs] bundled 40 file(s), 0.88 MB → public/docs`, and Vite emitted
  `dist/assets/index-nucmIZMX.css` 18,328 B and `dist/assets/index-BmaUb3jw.js` 271,143 B from 58
  transformed modules. `cargo check --all-targets` → EXIT 0 with **0** `warning:`/`error` diagnostic
  lines. Skill cross-check: 8 folders under `.agent/skills/`, each frontmatter `name` matching its
  folder exactly; the activation table carries 8 data rows; all five surfaces name all 8 skills and
  none is missing. A domain-leak sweep over every ported file found **no** occurrences of SDS / CAS /
  GHS / IMDG / hazard / manifest / lucide / zxing / project name.
- **Not yet run / not done:** Phases 2 and 3 (Rust utilities and the front-end shell) — deliberately
  out of scope here; `cargo test` (the crate still has no tests, so `cargo test --lib` was not a
  meaningful gate); `npm run tauri:dev` — every change in this phase is Markdown, so there is no
  runtime behaviour to observe, and Rule 6 forbids inventing evidence for one.
- **Owed:** Phase 2 must add the first `#[cfg(test)]` blocks with the data layer, or Rule 11's own
  verification line (migration apply / idempotency / newer-schema refusal / foreign-key enforcement /
  epoch projection) stays unproven.



## [2026-12-06] VCN Reusable-Module Port — Phase 2 (Rust backend utilities)
- **Decision:** port the application-agnostic **Rust** half of the donor into this template, and
  nothing above the backend. Five files are new (`db.rs`, `pdf_classify.rs`, `qr.rs`, `units.rs`,
  `migrations/V001__initial_schema.sql`) plus `src/qr.ts`; six are modified (`lib.rs`,
  `local_host.rs`, `file_ops.rs`, `Cargo.toml`, `src/fileOps.ts`, `src/types.ts`). **No `src/` view
  was touched**, so the shipped bundle is byte-identical to Phase 1's.
- **Decision (D1 — `db.rs` + migrations):** port the generic core and leave every domain table
  behind: `Db` (one connection behind a `Mutex`), `configure()` (foreign keys per connection, 5 s
  busy timeout, WAL, `synchronous = NORMAL`), the migration runner (`BEGIN IMMEDIATE` per version,
  `user_version` gate, `schema_migrations` audit written in the same transaction, contiguity check,
  newer-schema refusal), `sweep_staging`, `write_durably`/`flush_to_disk`, and `get_storage_info`.
  Stripped: the donor's database file name, its `SDS_*`/`PROFILE_*` directories,
  `library_root`/`media_root`, its 13 migrations and its 13-table schema assertion.
- **Decision — `schema_migrations` is created by the runner, not declared in V001.** The request
  described V001 as "schema_migrations + one placeholder table"; the ledger exists from V001 onward
  exactly as asked, but only one file may define it. Two definitions of one table is the drift
  Rule 11 exists to prevent, so the migration carries a comment naming the runner as the owner and a
  test asserts the ledger exists after `apply_migrations`.
- **Decision — V001's placeholder is one generic table plus its index** (`example_records`,
  `created_at INTEGER NOT NULL DEFAULT (unixepoch())`). It demonstrates the shape (epoch seconds per
  Rule 3, NOT NULL, an index a fork's first list query would want) while staying a file a fork
  deletes in V002 rather than edits.
- **Decision (D2 — PDF):** port the classifier only. `pdf-inspector` with `default-features = false`
  answers a question a text extractor cannot (is this a scan, and which pages?), and adds no PDFium
  binary, no ONNX runtime and no network downloader. PDF *text* extraction, image extraction and the
  layout pre-pass are excluded — they pull several crates and, for the layout pre-pass, an air-gap
  caveat (PDFium must be vendored at build time and shipped beside the executable).
- **Decision — the classifier gained one command (`classify_pdf`) it did not have in the donor.**
  There, `classify` was called by the extraction pipeline; here it would have had no caller at all.
  Rather than blanket-allow a dead-code warning, the module got the minimal honest door: a registered
  command that validates its path with the same `file_ops::absolute_path` rule and runs on the
  blocking pool. `absolute_path` therefore became `pub(crate)` — one definition with two entry
  points, instead of a second copy in the new module.
- **Decision (D3 — no icon/QR crates):** `qr.rs` was copied and **re-worded**, not rewritten: the
  encoder and all twelve of its tests are byte-identical, and only four places changed to remove
  donor-specific framing (the module header, the `render_qr` doc line, and the two failure
  sentences, which now say "payload" instead of "access link"). No QR crate was added; the argument
  that `cargo test --lib` is the only way this repository can verify the arithmetic still holds.
- **Decision — `units.rs` carries one module-level `#![allow(dead_code)]`, deliberately.** The module
  genuinely ships ahead of its first consumer (a quantity read-out with a unit choice), and the
  donor's convention was a per-item attribute on nearly every item; condensing that to one documented
  inner attribute keeps the intent visible and states the removal condition. `db.rs`, `local_host.rs`
  and `file_ops.rs` use **per-item** attributes for the same reason, each naming the call site that
  would retire it — `lan_address`, `safe_relative_path`, `write_durably`, `flush_to_disk`.
- **Decision (D4 — no LAN/TLS/companion):** `lan_service.rs`, `network.rs`, `pairing.rs` and
  `lan_tls.rs` are **not** ported, and `capabilities/default.json` is untouched. Only `lan_address()`
  came across, because it is the standard-library fact `local_host` already owned the right to
  answer — one function, no dependency, no socket.
- **Decision — file-ops parity merges, never replaces.** `ensure_directory` (with its synchronous
  `ensure_dir`, so a test needs no webview), `pick_file`, `pub(crate) safe_relative_path` and the
  `Scratch` harness joined the existing file. The template's `create_file`/`create_folder`
  refuse-an-existing-target semantics are unchanged, and `ensure_directory` stays distinct from them:
  "was this folder new?" and "does it exist now?" are different questions, and collapsing them would
  hide the surprise `create_folder` exists to report.
- **Decision — `lopdf 0.45` is a dev-dependency, not a dependency.** The classifier's positive-path
  tests must *write* a real PDF. `pdf-inspector` already pins that exact version, so naming it under
  `[dev-dependencies]` adds no crate to the graph, while a hand-assembled xref table would be a
  fixture that silently stops being a valid PDF — and then a green test proves nothing.
- **Why:** these are the modules whose value is independent of the donor's domain — a migration
  contract that has already paid for itself in defects (per-connection `foreign_keys`, a frozen V001,
  a loud newer-schema refusal), a classifier that turns "no text came back" into a measured fact, a
  QR encoder with no dependency, exact unit maths that refuses an impossible density, and one path
  validator instead of three. Every one of them is now covered by a gate the repository already runs.
- **Alternatives rejected:** (a) shipping `rusqlite` with no caller — the dependency now has a module,
  a command and eight tests behind it; (b) declaring `schema_migrations` in both the runner and
  V001 — two owners, guaranteed to drift; (c) `#[allow(dead_code)]` across `pdf_classify` — it hides
  the real defect, that nothing could reach the code; (d) hand-written PDF fixtures — a fixture that
  is not really a PDF; (e) copying `qr.rs` verbatim including its "vessel-LAN access link" prose — D4
  keeps LAN concepts out of the template; (f) merging `ensure_directory` into `create_folder` — it
  would delete the "create is not save" distinction Rule 2 exists to keep.
- **Verification (run this session, after the final code edit):** `cargo check --all-targets` →
  EXIT 0 with **zero** warnings and zero errors. `cargo test --lib` → **38 passed, 0 failed**, in
  0.11 s (migration apply / idempotency / newer-schema refusal / foreign-key enforcement / epoch
  projection / staging sweep / durable write; file-name and relative-path validation; PDF
  classification for text, scanned and non-PDF inputs; the whole QR mathematics; unit-conversion
  reversibility). `npx tsc --noEmit` → EXIT 0. `npm run build` → EXIT 0 (token parity OK, 82
  declarations; docs 40 files / 0.88 MB into `public/docs`; 58 modules → css 18.32 kB, js 271.14 kB).
  `npm run tauri:dev`, **first launch with no database file present** → the log records
  `db: ...\tauri-master-template.db ready (journal_mode=wal)`,
  `db: applied V001__initial_schema.sql (schema version 1)` and
  `db: schema version 1 at ...\tauri-master-template.db | data root: ...`; the `.db` plus its
  `-shm`/`-wal` sidecars appear, and the dashboard window boots. **Second launch** (after a
  force-kill, so the WAL had to be recovered from disk) → `applied V001__initial_schema.sql` appears
  **exactly once** in the log, `schema version 1` appears again, and the window boots: the migration
  is a genuine no-op on restart.
- **Not done / owed:** Port Phase 3 (UI shell: the reserved `Textarea`/`Checkbox`/`Combobox`/
  `Popover`/`Progress`/`Spinner` set, the settings pane split; `TreeSelect` stays excluded). No
  front-end view calls `classify_pdf`, `render_qr` or `get_storage_info` yet, and `units.rs` has no
  caller — all are registered, typed and tested, and tree-shaken out of the bundle until a view uses
  them. PDF text extraction, image extraction and the layout pre-pass remain deliberately unported.


## [2026-12-06] VCN Reusable-Module Port — Phase 3 (front-end shell & components)
- **Decision:** port the application-agnostic **UI half** of the donor, and restructure the settings
  surface while doing it. Fourteen files created, ten modified, one **deleted**
  (`src/components/SettingsModal.tsx`). No Rust logic changed except the section vocabulary.
- **Decision (D3 — no icon dependency, so no tree picker):** `lucide-react` and `@zxing/library` are
  **not** dependencies and nothing imports them. `TreeSelect.tsx` + `tree.ts` were therefore **not**
  ported — a hierarchical picker needs two chevron glyphs, and an icon library for two glyphs is a
  dependency this template does not carry. It is recorded as *deliberately absent* in
  `.cline/rules/ui-standards.md` §4b, so the next author does not re-litigate it by accident.
  `LeftNavRail` was skipped for the same reason: its five glyphs are the whole component.
- **Decision (D4 / D5 — no LAN and no identity UI):** nothing from the LAN service, TLS, pairing or
  profile/avatar surfaces was ported, and no profile surface exists. `lan_address()` stays a
  Rust-side fact with no UI.
- **Decision (D6 — the settings split is now the implemented structure):** `SettingsModal.tsx` is
  **deleted**, not deprecated. `src/components/settings/` holds `tabs.ts` (the vocabulary),
  `parts.tsx` (`PaneProps`, `SettingsPatch`, `PaneHead`, `DefRow`) and one file per section —
  `AppearancePane`, `AlertsPane`, `TrayPane`, `SupportPane`, `AboutPane` — behind an `index.ts`
  barrel. `SettingsWindow.tsx` is now the **surface only**: a grouped rail, a one-line routing table
  and the window chrome. The `help` section became **`support`** (it *is* the logging/support
  surface); a stale `help` deep link falls back to `appearance` through the Rust normaliser, which is
  the honest answer for a target this build no longer has.
- **Decision — a parity gate was added rather than a promise.** `scripts/check-settings-parity.mjs`
  (`npm run check:settings`, and first in `npm run build`) reads **four** artefacts — `tabs.ts`
  (`TABS`, `DEFAULT_TAB`, `TAB_LABELS`), the Rust `TABS`/`DEFAULT_TAB` in `settings_window.rs`, the
  `case "<tab>"` routing table in `SettingsWindow.tsx`, and the pane exports in the barrel — and
  fails on any disagreement. It was **tamper-tested**: flipping `"support"` → `"help"` in the Rust
  array made the gate fail with the drift printed; restoring it passed.
- **Decision — the eight new tokens became four, deliberately.** The donor's only non-domain token
  additions were nine: `--glow`, `--shadow-inset-accent`, `--dropzone-glow{,-strong}`,
  `--dropzone-pulse-timing`, `--statusbar-height`, `--statusbar-pulse-timing`, `--print-paper`,
  `--print-ink`. Four are consumed by surfaces this template actually ships — `--glow` (Badge halo),
  `--shadow-inset-accent` (the active rail entry), `--statusbar-height` and
  `--statusbar-pulse-timing` (the footer bar). The other five describe a file dropzone and a printed
  sign sheet, neither of which exists here; adding them would be five dead declarations, which Rule
  12 forbids. Both token blocks (dark **and** light) carry the four, and
  `docs-site/src/css/tokens.css` mirrors them — `npm run check:tokens` reports **90 declarations
  across 2 blocks**.
- **Decision — the new primitives are ported byte-for-byte, then de-domained.** `Checkbox`,
  `Textarea`, `Progress`, `Spinner`, `FieldHeader`, `Popover`, `Combobox`, `Input` (the `help` slot),
  `Modal` (`inert` + `sm`/`md`/`lg`), `Button` (the `current` navigation state) and `Toggle` are the
  donor's files with **only doc-comment edits**: four named a domain (a pictogram picker, a Safety
  Data Sheet paste, an "AI extraction modal", a hazard-class reference popover) and one cited a
  table that does not exist in this crate. The behaviour — `role="combobox"` with
  `aria-activedescendant`, Escape claimed by the panel in the capture phase, commit on `mousedown`,
  a native `<progress>`, one documented focus-handoff effect per dialog — is untouched.
- **Decision — `Badge` was rewritten, not copied.** The donor's `class1`…`class9` hazard variants
  read a domain token family this template does not have. The template's `Badge` keeps the five
  status variants plus `glow`, and its doc comment states why a domain vocabulary is absent and what
  a fork does to add one (§5 of `ui-standards.md`).
- **Decision — `ui.css` grew by section, not by file.** The 50 rule blocks the seven new primitives
  need were extracted from the donor's stylesheet (comment-stripped, top-level-block parsed) and
  appended under one banner; nothing else of the donor's 39 KB came across. The sheet went 925 →
  1,263 lines and its braces balance 186/186. `src/App.css` gained the pane layout, the status bar
  (with `--statusbar-height`/`--statusbar-pulse-timing` and a `prefers-reduced-motion` block) and the
  slide-down drawer, and lost the `settings-modal__*` classes the deleted modal used.
- **Decision — the shell pieces are the jurisdiction-agnostic ones only.** Ported: `status.tsx` (two
  contexts on purpose — state for the reader, stable actions for writers), `AppStatusBar` (three
  slots, live region scoped to the centre only), `SlideDownDrawer` (in-flow `0fr → 1fr` collapse),
  `modes.ts` as a **two-mode skeleton** with no icons, and `MainHeader` with one **`actions` slot**
  instead of one prop per future feature. `RightContextDrawer`/`contextDrawer` and the donor's
  per-mode header logic were not ported.
- **Decision — `AppStatusBar` is mounted; `SlideDownDrawer` is not.** The bar earns its mount
  immediately: it publishes the offline-preview state as a flag and the theme as a stat, and
  `App.tsx` gained a thin `App` wrapper owning `StatusProvider` around a now-inner `Dashboard` (that
  wrapper is the only reason the provider exists — `useStatusActions` throws rather than degrading
  into a bar that never updates). The drawer has **no form to host yet**, so mounting it with
  invented content would be the speculative surface Rule 12 forbids: it ships typed, exported and
  documented, the same status `Modal` has held since Phase 1.
- **Decision — `format.ts` and `ipc.ts` took the two additions that are genuinely reusable.**
  `splitList`, `formatEpochDate` and `epochSecsFromDateInput` (the only place a date string becomes a
  timestamp, because Rule 3 says one must never cross IPC), and `safeDragDrop` (a dropped OS file's
  path arrives on the webview channel, so a view must not import `@tauri-apps/api/webview` itself).
- **Why:** the donor's UI value is not its domain screens — it is the primitives whose contracts were
  paid for in accessibility defects (a combobox that dismisses without trapping focus, a dialog that
  does not steal focus on re-render, a progress bar that cannot be handed a fabricated number) and
  the settings structure that keeps five concerns out of one file. Those are cheap to copy and
  expensive to rediscover.
- **Alternatives rejected:** (a) keeping `SettingsModal.tsx` beside the panes — two surfaces for one
  window, which is exactly what the parity gate's routing check now forbids; (b) adding
  `lucide-react` for `TreeSelect` and the nav rail — two glyphs are not worth a dependency, and D3
  says so; (c) porting all nine donor tokens — five would be dead declarations for surfaces this
  template does not have; (d) copying `ui.css` wholesale — 12 KB of rules for mounts that do not
  exist here; (e) mounting `SlideDownDrawer` with a placeholder form — invented content in a shipped
  surface; (f) editing the four settings artefacts by hand with no gate — that is the drift the gate
  catches, and the tamper test proves it does.
- **Verification (run this session, after the final edit):** `npx tsc --noEmit` → EXIT 0.
  `npm run check:settings` → "5 sections agree across tabs.ts, settings_window.rs,
  SettingsWindow.tsx and the pane barrel (default: appearance)", and a deliberate `"support"` →
  `"help"` tamper made it fail loudly before the file was restored. `npm run check:tokens` → EXIT 0,
  90 declarations across 2 token blocks. `cargo check --all-targets` → EXIT 0, zero warnings.
  `npm run build` → EXIT 0 with the parity gate first in the chain; **76 modules** transformed (was
  58), stylesheet **18,328 → 26,725 bytes**, JS **271,143 → 272,752 bytes**; 0 error markers. The
  built bundle was then grepped for the new selectors and carries every one of them
  (`.ui-checkbox` ×24, `.ui-popover` ×9, `.ui-combobox` ×8, `.ui-progress` ×9, `.ui-spinner` ×8,
  `.ui-textarea`, `.ui-badge--glow`, `.app__statusbar` ×16, `.slide-down-drawer` ×8,
  `.settings-window__rail` ×3). `npm run tauri:dev` → the window boots with
  `db: schema version 1 at …`, `dev server reachable at localhost:1420` and
  `dashboard window booted`, and **zero** ERROR/panic/uncaught records among the lines it wrote —
  which is what proves the mounted tree (`App` → `StatusProvider` → `Dashboard` → `AppStatusBar` →
  `MainHeader`) rendered rather than being caught by the `ErrorBoundary`.
- **Not done / owed:** the **Settings window's first paint is not visually verified** — it mounts
  only when the gear is clicked, this session has no input automation, and Rule 6 forbids standing up
  a browser to fake the evidence. What *is* proven: its types compile, its four routing artefacts
  agree, and every pane's imports resolve into the built bundle. The visual pass (rail grouping,
  pane scrolling, the new tokens under the light theme) is an operator step recorded in
  `progress.md`. `SlideDownDrawer` is unmounted by design; `TreeSelect` remains excluded.

## [2026-12-07] Docs-Window Routing in Dev & Header Decoupling
- **Symptom:** clicking 📚 in `tauri dev` opened a *second dashboard*, not Docusaurus — and the
  packaged build was fine, so the fault lived in one mode only.
- **Cause (measured, not inferred):** the window asks the dev server for `/docs/user-help/`
  (`WebviewUrl::App` → `Url::join(devUrl)`, `tauri-2.11.6/src/manager/webview.rs:444`). Vite's
  public-directory middleware serves *files*, not directory indexes, so the request fell through to
  the SPA fallback and was answered with the application's own `index.html` — a **200 whose body is
  the app**. Same server, side by side: `/docs/` → 1,722 B *Tauri Master Template*;
  `/docs/index.html` → 12,036 B *Overview | Tauri Master Template*.
- **Decision:** resolve the `/docs/` namespace in development with a serve-only Vite middleware,
  `docsDevRoutes()` in `vite.config.ts`, that mirrors the packaged resolver.
- **Rationale:** Tauri's `AppManager::get_asset` already tries `path` → `path.html` →
  `path/index.html` (`tauri-2.11.6/src/manager/mod.rs:384`), which is why every built-mode deep link
  worked. The dev server is the only party that disagreed, so it is the party that gets fixed; the
  window URL, the Rust command and the Docusaurus build stay exactly as they were. Only the request
  url is rewritten, so the pathname Docusaurus's router reads is still `/docs/user-help/` — the
  property the trailing-slash rule exists to preserve.
- **A route the bundle does not have** resolves to `docs/404.html` in dev, so a typo can never show
  the application inside the documentation window (packaged mode falls back to the embedded root
  `index.html`, which is the same failure mode; the Rust `TOPICS` whitelist bounds it today).
- **Alternatives rejected:** (a) `WebviewUrl::App("docs/index.html")` — changes the pathname, so
  Docusaurus renders its own 404 page (already documented in the embedding guide); (b) a Rust-side
  redirect — the URL was right, the *answer* was wrong; (c) rendering nothing at `/docs/` in the app
  — treats the symptom and would still not serve the site.
- **Decision:** the header's *Support & diagnostics* glyph is removed. Support is a **section of the
  Settings window** (rail → Support), so the gear is the single door; `MainHeader` lost its
  `onOpenHelp` prop and `src/App.tsx` lost the `openSettings("support")` wiring. Nothing became
  unreachable — the pane, its tab id and the parity gate are untouched.
- **Verification (run this session, after the final edit):** `npx tsc --noEmit` → EXIT 0;
  `npm run check:settings` → "5 sections agree…"; `npm run check:tokens` → EXIT 0, 90 declarations;
  `cargo check --all-targets` → EXIT 0; `npm run build` → EXIT 0 (docs 40 files / 0.88 MB,
  **76 modules**). Against the live `tauri:dev` server on its allocated port: `/` → 1,723 B app,
  `/docs/` → 12,036 B *Overview*, `/docs/user-help/` → 14,138 B *User Help*, `/docs/technical/` →
  16,281 B *Technical Documentation*, docs CSS/SVG assets 200, and a missing route → `docs/404.html`
  (8,010 B) rather than the app. The app's own log shows `dev server reachable at localhost:1420`,
  `dashboard window booted — http://localhost:1420/` and **zero** ERROR/panic/fault records; the
  shipped JS contains no `Support & diagnostics` string.
- **Observed, not caused by this change:** editing `vite.config.ts` while a dev session is running
  restarts Vite, which re-binds (the session measured landing on 1421 while Tauri stayed pinned to
  the 1420 it allocated). Restart `npm run tauri:dev` after a config edit; never test against the
  half-restarted server.
- **Not done / owed:** the interactive click-through (📚 paints Docusaurus; a second click
  re-focuses the window) is an operator step — this session has no input automation and Rule 6
  forbids a browser harness. `npm run tauri build` was not re-run; nothing in the packaged path
  changed, and its resolver order was read from the crate source rather than assumed.

## [2026-12-07] Checkpoint: What Counts as Donor Residue
- **Decision:** two references from the source project were removed in this pass — `SlideDownDrawer`'s
  prop doc (*"Phase 1 mounts the SDS ingestion form here"*, a Safety Data Sheet form that exists in
  the donor and not here) and a sentence in `docs-site/docs/user-help/index.md` (*"the normal
  condition for a workstation on a vessel or in a shipyard"*), rewritten as *"a workstation that is
  nowhere near a reliable network"*.
- **Rationale:** the boundary is *function*, not vocabulary. Copy that promises a form, a table or a
  workflow this template does not have is a false claim to the next reader; product prose that names
  the donor's industry narrows a general template. Neither was worth keeping as "just a comment".
- **Decision:** three things that *look* like residue are deliberately retained and named here so a
  later pass does not "clean" them: `src/assets/offshore-vessels.jpeg` (a real Phase F asset,
  imported by the About pane and referenced from `App.css`), the **maritime design DNA** wording
  (Rule 7, `Button`, `ErrorBoundary`, the dashboard docs — it is this template's visual identity),
  and `Badge.tsx`'s comment that records why the donor's hazard-class variants were **not** ported
  (that comment is the exclusion's only audit trail).
- **Decision:** one commit for the whole set (Phases 1–3 + the docs dev-routing fix + the header
  cleanup). The phases were never committed separately — their intermediate trees do not exist — so
  the body says so instead of inventing tidy per-phase history.
- **Verification (run this session, after the fixes):** `npx tsc --noEmit` EXIT 0 ·
  `npm run check:settings` "5 sections agree…" · `npm run check:tokens` 90 declarations ·
  `npm run build` EXIT 0 (docusaurus `[SUCCESS]`, 40 files / 0.88 MB, 76 modules) ·
  `cargo check --all-targets` EXIT 0, no warnings (21.32 s) · `cargo test --lib` **38 passed,
  0 failed** · audit: 73 status entries, zero generated paths, no donor dependency in
  `package.json`/`Cargo.toml`.
- **Operator-confirmed:** the interactive pass (clean header, 📚 opens Docusaurus) was reported by
  the operator, not measured here — recorded as such in `activeContext.md` and `progress.md`.
- **Not done:** `npm run tauri build` (packaged regression) was not re-run.

## [2026-12-07] Optional Shell Skeletons & Generic Form Patterns (Rule 12)

- **Decision:** the reference product's navigation rail, right-side context drawer and its
  modal-form / auth / profile shapes are ported as **seven unmounted skeletons** in
  `src/components/` — `AppShell`, `NavRail`, `ContextDrawer`, `FormModal`, `AuthForm`,
  `ProfileAvatar`, `ProfileMenu` — and are **not** wired into the dashboard.
- **Rationale:** the shape was the part worth keeping, and it is where the defects live: a push-based
  rail reflowing the canvas, a drawer whose width outlived it, a grip hidden inside the panel it
  controlled, a modal closing on a refusal, a secret left in state after a rejection. Shipping them
  unmounted gives a fork a proven starting point with zero risk to this template's default startup —
  `src/App.tsx` is untouched and the built chunk stays at **76 modules**.
- **Decision:** they live in `src/components/`, not `src/components/ui/`, and
  `src/components/ui/index.ts` is unchanged.
- **Rationale:** Rule 7's inventory is what a *view* builds from. A shell surface is a layout — the
  status `SlideDownDrawer` and `AppStatusBar` already hold — so adding it to the barrel would claim
  a primitive no view composes directly.
- **Decision:** no `DrawerProvider` / `useContextDrawer`. `open` is a controlled prop; `maximized` is
  the drawer's own state, released when `open` falls and gated on `open` in the class list.
- **Rationale:** the donor needed a context because its triggers sit deep in a product tree, and its
  provider owns an invariant ("a closed drawer has no reading width") that holds only because two
  callbacks remember to clear it. In a template that is a hook a fork must mount and an invariant it
  must not break. With `open` controlled and the width internal, the bad state is unrepresentable
  rather than merely documented. **Recorded trade-off:** a fork that wants "open the drawer from
  anywhere" lifts that state itself — one `useState` in the view that already owns the selection.
- **Decision:** no icon dependency. `NavRailEntry.icon` is a caller-supplied `ReactNode` and the
  collapsed fallback is the label's first character; the toggle is `»`/`«`, the drawer's width
  toggle `⇔`, the grip `⋮`.
- **Rationale:** `lucide-react` is exactly the dependency this template refuses (Rule 12; the same
  reasoning that excluded `TreeSelect`), and a plain glyph matches the chrome the header already
  uses. A rail with no artwork still reads, and a fork with real icons passes them in without
  touching the component.
- **Decision:** `FormModal` renders a real `<form>`, and its footer submit button belongs to that
  form through `form={id}` (from `useId`), while `busy` and `failure` stay owned by the caller.
- **Rationale:** the donor's four form dialogs each re-decided the same six things, and one of them
  — closing on a refusal — is how an operator learns to distrust a "saved" message. The `<form>`
  gives Enter-to-submit and real form semantics for free; `form={id}` keeps the footer outside the
  element without losing implicit submission. The state stays with the caller because only it knows
  whether the write succeeded (Rule 8).
- **Decision:** `AuthForm` clears the secret from state on submit, whichever way the attempt went,
  and never compares, hashes or caches it.
- **Rationale:** a rejected secret has no business sitting in state while the refusal is on screen,
  and verification belongs behind the guarded bridge (Rules 1/2). There is no "continue anyway" path:
  a bypass on a lock is not a fallback.
- **Decision:** one token-only `App.css` section, and **no new token**.
- **Rationale:** the structural widths (56/224 px rail, 420/720 px panel, 72 px grip, 12 px tab,
  24 px divider) are layout geometry — the latitude `.crash-screen__stack` already takes with a
  `max-height` — so four new tokens would have meant a docs-mirror edit and a parity-gate dependency
  for values nothing else reads. Every colour, shadow, radius, spacing and type value is a token, and
  z-order stays inside the existing scale (drawer 500 < grip 600 ≪ modal 8000 < toast 8500).
- **Deliberately left behind:** `AvatarProfile` (profile media store, icon registry, native picker),
  `StartupAuth`'s roster/PIN/Rust verification, the manifest and setup CRUD dialogs, `SetupTable`,
  the SDS/reference drawer viewers and the CAMEO/PubChem launcher — domain or disk logic, none of it
  a shape this template has a use for. `SlideDownDrawer` stays unmounted and undisturbed.
- **Verification:** `npx tsc --noEmit` EXIT 0 · `npm run check:settings` "5 sections agree…" ·
  `npm run check:tokens` 90 declarations · `npm run build` EXIT 0 (docusaurus `[SUCCESS]`, 40 files /
  0.88 MB, **76 modules** — unchanged, i.e. the skeletons are tree-shaken; CSS 26.73 → 29.53 kB) ·
  `cargo check --all-targets` EXIT 0, no warnings · `cargo test --lib` **38 passed, 0 failed** ·
  stylesheet structure clean on all three sheets · the built bundle carries all 13 new class names
  and only the two documented descendant-scoped `.ui-` pairs.
- **Not done:** `npm run tauri dev` — nothing mounts these yet, so a visual pass has nothing to show.
  Recorded as owed rather than claimed (Rule 8).

## [2026-12-07] Unit Conversion Registry (`units.rs`, Rule 12)
- **Decision:** grow `src-tauri/src/units.rs` from five hand-written units to a static catalogue of
  **186 units across sixteen dimensions**, plus a `UnitRegistry` overlay that lets a caller register
  multiplicative or affine units at runtime. The module stays pure arithmetic — no I/O, no IPC, no
  logging, no new crate.
- **Decision:** one base unit per dimension, expressed in a single AFFINE form
  (`base = value * factor + offset`). One `apply()` therefore serves mass, pressure *and*
  temperature, and an identity request short-circuits on the identifier so it is exact rather than a
  multiply-and-divide that rounds back.
- **Rationale:** the previous design had one multiply per family and no offset at all, so a
  temperature could not be added without a second, parallel conversion path — exactly the second
  formula that drifts from the first.
- **Decision:** `Dimension` is a type-level fact, and `Ratio` (`%`, `ppm`, `ppb`) is a **different
  dimension** from `MassConcentration` (kg/m³, `mg/L`, `lb/gal`).
- **Rationale:** `ppm -> mg/L` is only true for a known density. Folding the two into one family
  would let a caller convert between them without ever supplying that density — the silent
  assumption this module exists to refuse.
- **Decision:** keep `PPG_PER_SG = 8.3454` as the four-decimal *field convention*, and add the exact
  `lb/gal` row (119.8264… kg/m³) to the concentration catalogue as a separate figure, with a comment
  on each saying they are not the same number and must not be "reconciled".
- **Rationale:** every tank gauge and load sheet assumes 8.3454; the exact conversion is what a
  unit converter owes. Silently unifying them would move every derived quantity in a load sheet.
- **Decision:** lookup is **exact spelling first, case/separator-insensitive second**.
- **Rationale:** `kN`/`kn` (kilonewton/knot) and `mL`/`ML` (millilitre/megalitre) are different
  units of different magnitudes. A resolver that folded case only would answer one of each pair a
  thousand — or a quadrillion — times wrong, and would do it silently. The fallback still serves
  `GALS`, `fl oz`, `sq_ft`, `µm` and `Micrometres`.
- **Consequence, accepted:** the catalogue does not carry both members of a pair that *only* differ
  in case and have no distinguishing word (`mW`/`MW`): a case-insensitive resolver cannot serve
  both honestly, so the one a caller is likelier to type keeps the spelling.
- **Decision:** `convert()` refuses a non-finite quantity (it already returns a `Result` the caller
  inspects — `Ok(NaN)` is the poison Rule 8 forbids), while the legacy `convert_volume` /
  `convert_weight` pair stays TOTAL and byte-identical to its previous implementation.
- **Rationale:** the existing bit-exact assertions (`bbl -> gal == 42.0`, `gal -> L == 3.785411784`)
  are the regression fence for the constants; rewriting them through the generic path would have
  risked them for no gain.
- **Decision:** custom units are a **Rust-only overlay** (`UnitRegistry` + `CustomUnit`), with **no
  IPC command, no `src/types.ts` mirror, no capability scope and no SQLite write path**.
- **Rationale:** no front-end consumer exists yet (Rule 12: no speculative surface). A fork that
  wants one adds the command over this type. A registry is plain data, so two callers may hold
  different overlays — including the same name with different factors — without colliding.
- **Registration refuses**, each with a reason naming the offending value: a blank name, a factor
  that is not positive and finite, a non-finite offset, and **any spelling that already resolves**
  in the overlay or the catalogue. Shadowing `gal`, `ton` or `bbl` would change what an existing
  string means, which is worse than a missing unit.
- **Decision:** add API gravity beside SG and PPG (`API = 141.5/SG - 131.5`, and its inverse),
  guarding the **denominator** (`API + 131.5 > 0`) rather than a plausible range.
- **Rationale:** the same reason the module already declines a range test on SG — a range refuses
  legitimate liquids and still misses a transposition. The floor is a mathematical fact (an infinite
  density), which is the only boundary worth enforcing.
- **Rejected:** newtype wrappers (`Barrels(f64)`, `SpecificGravity(f64)`) — still no consumer to
  justify them; a global mutable registry — two overlays must not collide; typed decimal factors
  where an exact definition exists — every composite (psi, hp, ft³, the acre, °F's offset) is
  DERIVED by `const` arithmetic so `a -> b` and `a -> base -> b` cannot disagree.
- **Verification:** `cargo test --lib` **65 passed, 0 failed** (37 of them in `units.rs`, up from 10)
  · `cargo check --all-targets` EXIT 0, **zero warnings** · `npx tsc --noEmit` EXIT 0 ·
  `npm run check:settings` "5 sections agree…" · `npm run check:tokens` 90 declarations ·
  `npm run build` EXIT 0, **76 modules** (unchanged — no front-end file was touched).
- **Owed / skipped:** nothing calls `convert()` or `UnitRegistry` from a view yet, so no IPC command
  and no TypeScript mirror exist; `npm run tauri dev` has no surface to observe for a pure-arithmetic
  change, and is recorded as owed rather than claimed.

## [2026-12-07] Unit Converter IPC Surface & Opt-In Modal

- **Decision:** the four commands live in a new `src-tauri/src/units_api.rs`, and `units.rs` keeps its
  "no I/O, no database, no IPC, no logging" contract. `units.rs` gained only three pure helpers —
  `Dimension::key()` / `from_key()`, `Dimension::base_symbol()`, `UnitRegistry::dimension_of()`.
- **Rationale:** the module's purity is why its math is testable without a runtime, and why a fork can
  reuse it in a report generator. Adding `#[tauri::command]`, serde and a `State` handle to it would have
  spent that property for nothing; the wire layer is a separate concern with a separate set of failure
  modes (a poisoned lock, a refused lock, a failed insert).
- **Decision:** custom units are **durable** (migration `V002__custom_units.sql`, the registry loaded once
  at startup and written through), not an in-memory-only overlay.
- **Rationale:** a converter whose custom units vanish on restart teaches an operator not to trust it, and
  the template already ships the machinery (migrated SQLite, `Db::with_conn` logging, a single-row
  INSERT). The write order is the guarantee: validate on a **copy** of the overlay → persist → adopt the
  copy, so a refusal never reaches the disk and a failed write leaves the running application unchanged.
- **Decision:** a stored row that no longer validates is **refused and named** at startup rather than
  loaded or silently skipped. A hand-edited `gal` shadowing the catalogue is the dangerous case: admitting
  it would change what an existing spelling means everywhere.
- **Decision:** volume ↔ mass is bridged **only** when a specific gravity is supplied, and the bridge
  composes `weight_pounds` / `volume_barrels` instead of re-deriving the field convention.
- **Rationale:** `PPG_PER_SG = 8.3454` is the one figure that must not be retyped (the module header says
  so), and "a mass from a volume with no density" is exactly the fabricated quantity Rule 8 forbids. The
  refusal names the missing input; every other cross-dimension pair keeps `units.rs`'s own refusal.
- **Decision:** the displayed quantity is formatted in **Rust** (`format_quantity`: ten significant
  digits, trailing zeros trimmed, exponent form outside 1e-4…1e12) and the DTO carries both `value` and
  `display`.
- **Rationale:** one digit policy. A view that rounded would disagree with the module whose tests are the
  gate, and the extremes (`ppb -> ratio` = 1e-9, `eV -> kWh` ≈ 4.5e-26) cannot be written in fixed
  decimals at all. `display` is unit-tested rather than eyeballed.
- **Decision:** the surface is `src/components/UnitConverterModal.tsx`, **unmounted**, and its
  custom-unit form is an inline `aria-expanded` disclosure.
- **Rationale:** the same rule the shell skeletons follow — the dashboard's startup is unchanged and a
  fork opts in with one piece of state and one `MainHeader` `actions` entry (snippet in the component's
  doc comment and `ui-standards.md` §4d). A stacked `Modal` would add a second Escape target and a second
  focus trap for a six-field form.
- **Rejected:** `tauri-plugin-sql` or any SQL in `src/` (Rule 11); a query against `custom_units` on every
  conversion (the overlay is small and immutable between writes — a query per keystroke is latency for
  nothing); newtype wrappers (`Barrels`, `SpecificGravity`) — still no consumer that transposes them;
  comma-joined alias storage (no alias is collected yet, and a "for later" column is speculative
  surface); an icon package for ⇄ / ＋ / ✓.
- **Verification:** `cargo test --lib` **77 passed, 0 failed** (65 → 77; 37 in `units.rs`, 9 in
  `units_api.rs`) · `cargo check --all-targets` EXIT 0, **zero warnings** after a forced
  `cargo clean -p` recompile · `npx tsc --noEmit` EXIT 0 · `npm run check:settings` "5 sections agree…" ·
  `npm run check:tokens` 90 declarations · `npm run build` EXIT 0, **76 modules**, CSS 29.53 kB, JS
  272.59 kB (byte-identical to the previous gate) — and `convert_unit` / `register_custom_unit` /
  `UnitConverter` are **absent** from the shipped bundle, which is the measurement that the unmounted
  surface ships no byte.
- **Owed / skipped:** `npm run tauri dev` (the modal is unmounted, so there is no native surface to
  paint yet — the V002 migration and the commands will first be exercised by a fork's run, and that is
  recorded rather than claimed); `npm run tauri build`. Deliberately not built: alias entry in the
  custom-unit form (a persisted unit carries `id` + `symbol`, two spellings), and deriving a factor from
  another unit instead of typing one (affine pairs make that ambiguous, and a typed factor plus
  `base_symbol` in the hint is honest).




## [2026-12-07] Vessel Record, Session Skeleton, Splash Gate & PDF Report Helper
- **Decision:** The vessel is a SQLite **record** — one singleton row in `vessel_info`
  (`id INTEGER PRIMARY KEY CHECK (id = 1)`), shipped as migration **V003** with its `MIGRATIONS`
  entry. It is not a field group in `settings.json`.
- **Rationale:** Rule 11 splits records from preferences. A vessel is printed on every report header,
  is referenced by future documents and is read by name; a preference is a handful of scalars read
  once at boot. The singleton is enforced by the schema rather than by convention, so two "current"
  vessels cannot exist and no report has to choose between them — and `V001`/`V002` were not touched.
- **Decision:** `src-tauri/src/vessel.rs` owns it: `VesselInfo` (`Serialize` + `Deserialize`),
  `normalized()` (trim, blank name refused with a sentence, every field bounded), `stamped()` (the
  clock is read in Rust — Rule 3), an `ON CONFLICT(id) DO UPDATE` singleton write, and a read-back so
  `save_vessel_info` answers with the row that is actually stored. The save broadcasts
  `vessel:changed` so another window cannot keep a stale copy.
- **Decision:** Front-end state is `VesselProvider` / `useVessel()` plus the guarded door and a
  `vesselHeadline()` formatter, in **one** module (`src/vessel.tsx`), mounted on the Settings → Vessel
  route.
- **Rationale:** one load per subtree and one source of truth across windows (the `settings:changed`
  contract). The door was folded into the provider module because it had exactly one consumer, and
  two modules sharing a basename is a resolution trap (`vessel.ts` wins over `vessel.tsx`, so every
  import silently landed in the wrong file — `memory-bank/mistakes.md` §16).
- **Decision:** Settings gains a sixth pane (`vessel`) in the `Setup` rail group;
  `npm run check:settings` still enforces the four-surface agreement (vocabulary ↔ Rust validator ↔
  routing table ↔ pane barrel), now over 6 sections. The pane surfaces a **failed** read as a
  `danger` Toast with its reason and says "reading the record…" while the read is in flight, so a
  database that cannot be reached is never rendered as "no vessel recorded yet" (Rule 8).
- **Decision:** Reports are two Rust modules, mirroring `units.rs`/`units_api.rs`:
  `src-tauri/src/report.rs` is the pure layout engine (spec in, PDF bytes out — portrait or landscape
  A4, header on page one, body word-wrapped and paginated, `Page N of M` on every page) and
  `src-tauri/src/report_api.rs` is the single `generate_report_pdf` command. `src/reports.ts` is the
  guarded door. **No report UI ships.**
- **Rationale:** the pure split is what makes the layout testable without a Tauri runtime; no report
  UI because the request was a *helper*, and a screen would have decided an orientation control, a
  file workflow and a content model nobody asked for. The door is typed, exported and registered —
  the same status the converter held before its modal.
- **Decision:** `lopdf` moved from `[dev-dependencies]` to `[dependencies]`.
- **Rationale:** it is already in the graph (`pdf-inspector` pins this exact version), so the binary
  gains no crate; a hand-assembled xref table is the fixture class that silently stops being a valid
  PDF, and the tests read the output back through the same crate.
- **Decision:** Rust writes the file to `<local data dir>/reports/report-<epoch>.pdf`, with a `-2`,
  `-3` … suffix rather than overwriting an existing one. No path or name crosses the bridge.
- **Rationale:** the strongest form of Rule 11's path rule — there is no caller-supplied path to
  validate at all. Two reports in one second is plausible (a double click) and must not destroy the
  first, which the operator may already have sent.
- **Decision:** The vessel joins the report header **in Rust**, from the row the database holds; an
  empty field is omitted, and a caller-supplied row with the same label wins.
- **Rationale:** a caller's copy can be stale, and a report outlives the screen it came from.
  Printing a blank `IMO number:` line is worse than omitting it; printing one label twice is worse
  than either.
- **Decision:** `src/components/SplashScreen.tsx` (unmounted) takes `onReady` as a **required**
  callback and shows `APP_INFO` identity, the vessel headline when a record exists, and either a
  measured `Progress` or an indeterminate `Spinner`.
- **Rationale:** a splash with no way out is a trap. It times nothing and never invents a percentage
  (Rule 8) — readiness is the caller's fact, not a guess this component makes.
- **Decision:** `src/components/ProfileLoginModal.tsx` (unmounted) composes the existing `AuthForm`,
  `ProfileAvatar` and `ProfileMenu`, takes `onLogin` / `onLogout` / `onUpdateProfile`, and defaults
  to `dismissible={false}` while signed out.
- **Rationale:** verification and storage stay behind the guarded bridge (Rules 1/2) — this dialog
  knows no role, no roster and no policy, and writes nothing. A gate that dismisses itself opens
  itself.
- **Decision:** One token-only `App.css` section (`.splash`, `.splash__body`, `.splash__vessel`).
- **Rationale:** a start-up gate must cover the canvas and centre its card; nothing that existed did
  that, and `App.css` is the file allowed to own layout geometry. No new token, so the palette gate
  is untouched.
- **Verification:** `cargo test --lib` → **92 passed, 0 failed, 0 ignored** (77 → 92: 6 in
  `vessel.rs`, 5 in `report.rs`, 4 in `report_api.rs`). `cargo check --all-targets` → **EXIT 0, zero
  warnings** (16.63 s, a real recompile). `npx tsc --noEmit` → **EXIT 0**. `npm run check:settings` →
  "6 sections agree…". `npm run check:tokens` → 90 declarations (unchanged: no new token).
  `npm run build` → **EXIT 0**, docs `[SUCCESS]` (40 files / 0.88 MB), **78 modules**, `index-*.css`
  **29.92 kB**, `index-*.js` **278.55 kB**, `dist/index.html` 1.47 kB.
  Bundle audit: `get_vessel_info`, `save_vessel_info` and `vessel:changed` are **present** (the
  mounted pane's door ships), while `generate_report_pdf`, `SplashScreen` and `ProfileLoginModal` are
  **absent** — the measured proof that the unmounted surfaces cost the shipped bundle nothing.
  Stylesheet structure: `App.css` braces balanced (depth 0 at EOF, 715 lines), **zero** rules authored
  inside another rule; the built sheet's multi-`.ui-` selectors are the pre-existing compound /
  sibling / `:has()` pairs and the documented container→child ones — **no** new prefixed ancestor
  selector of the `memory-bank/mistakes.md` §11 shape.
- **Owed / skipped:** `npm run tauri:dev` (the splash, the session dialog and the report door are
  unmounted by design, so no window paints them until a fork wires them; the pane's own rendered frame
  and the `reports/` folder landing are the interactive half — the Rust test proves the write and a
  parsable PDF, not a painted window). Deliberately not built: a report UI (see above), a
  vessel clear/delete command (nothing asked for one, and the empty string is already "not
  recorded"), and a running header on continuation pages (page one only, recorded rather than
  half-implemented).


## [2026-12-07] Post-Project Harvest Skill (`template-harvest`, Rule 10)

- **Decision:** harvesting a finished donor app is a **registered skill** (`.agent/skills/template-harvest/`),
  not an ad-hoc pass each time: four ordered passes — inventory and diff, classification into Tier A
  hardening / Tier B opt-in block / leave behind, de-domaining and boundary check, then gates, residue
  scan, record and checkpoint.
- **Rationale:** this repository has already been through the exercise twice (the VCN port phases and
  the shell-skeleton pass), and both times the same two judgements decided the outcome: *does the
  template already own this?* and *is this a fix or a new building block?* Written down, the second
  pass costs less than the first, and a donor that arrives mid-flight cannot drag its domain in.
- **Decision:** **Tier A lands in the existing file.** A donor's improved validation, error path or
  edge case is merged into the module this template already owns; the donor's copy is discarded. A
  second implementation of a derivation the template already has is the copy `mistakes.md` warns
  about, not a harvest.
- **Rationale:** two copies of one derivation keep the shape and drop the guard — the failure mode this
  tree has already recorded. A fix belongs where the template's callers already point.
- **Decision:** **Tier B ships unmounted and registered**, never mounted "to prove it works" — `tsc` is
  the compile proof and the bundle audit is the cost proof (`dist/assets/index-*.js` carries no string
  from an unmounted surface, measured in the previous checkpoint). Registration means
  `ui-standards.md` §4d or the Rule 7 inventory, so an unmounted block is neither dead code nor an
  unrecorded default-behaviour change.
- **Rationale:** the template's value is a default startup that does not surprise a fork, plus a set of
  proven shapes it can adopt deliberately. Mounting on the donor's behalf breaks the first; leaving
  them undocumented breaks the second.
- **Decision:** **leave behind is a first-class verdict**, named with its reason in one clause — the
  donor's domain workflow, any icon or media package (`lucide-react`, `@zxing/library`), a front-end
  `fs`/SQL/dialog shortcut, a second logging backend, a new capability scope, a dependency, a token
  nobody needs.
- **Rationale:** a harvest that carries everything is a port with extra steps, and every item on that
  list has already been refused once in this tree (Rule 5/7/8/11/12 and the *Donor Residue*
  checkpoint, which also names three items that must **not** be "cleaned").
- **Decision:** the skill states the **pre-commit audit as commands**, because this repository has no
  hook framework (no `.husky/`, no `pre-commit` file). Naming it a checklist is honest; implying an
  installed gate would be a fabricated safety net.
- **Verification (run this session):** `cargo test --lib` **92 passed, 0 failed, 0 ignored** (0.67 s) ·
  `cargo check --all-targets` **EXIT 0, zero warnings** · `npx tsc --noEmit` **EXIT 0** ·
  `npm run check:settings` "6 sections agree…" · `npm run check:tokens` 90 declarations ·
  `npm run build` **EXIT 0** (docs `[SUCCESS]`, 40 files / 0.88 MB, **78 modules**, `index-*.css`
  29.92 kB, `index-*.js` 278.55 kB — byte-identical to the last checkpoint). Skill-set cross-check:
  9 folders ↔ 9 activation rows, no folder unregistered, no row unbacked, all nine frontmatter names
  matching their folder.
- **Registered in:** the folder, `.cline/rules/agent-skills.md` (count + row + compose bullet),
  `MASTER_GUARDRAILS.md` Rule 10 (count, row, "nine rows, nine folders"), `.cline/rules/tauri-standards.md`
  Rule 10 (`Registered set (nine)`), `.agent/skills/README.md` — plus the root `README.md` table
  (`Nine skills ship today`) and one routing row in `AGENTS.md`, which stays a pointer rather than a
  sixth enumeration.
- **Tier A in the same change:** `milestone-checkpoint`'s gate table carried "38 tests today", stale
  since the crate grew to 92. Replaced with a drift-proof instruction ("quote the count you measured;
  it must not shrink from the last row in `memory-bank/progress.md`"), so the surface cannot rot again.
- **Owed / skipped:** `npm run tauri:dev` and `npm run tauri build` not run — no window renders a
  Markdown skill, and Rule 6 forbids a browser harness. Deliberately not added: a `scripts/` helper for
  the residue scan (the greps live in the skill body; a script is a build-surface decision nobody
  asked for, Rule 12) and a pre-commit hook framework (that is a dependency decision).

## [2026-12-17] Tile Manager Sandbox — Phase 0 (toolchain, dependencies, gate-scoped `active.json`)

- **Decision:** Execute the RoutePro tile sandbox as four verifiable phases with a live checklist in
  `tile-sandbox-eval/TODO.md`, an `ocr` review and one Milestone Checkpoint commit per phase.
- **Rationale:** the sandbox is a kill-gate — its first step must be able to fail with zero
  application code written, and a phase that cannot show its gates has not finished.
- **Decision (Rule 11 exception, gate-scoped):** the active chart-archive pointer lives in
  `active.json` under `<app_local_data>/charts/`, **not** in a SQLite migration, for the duration of
  the PoC. No `V004__chart_archives.sql` is written until the gate passes.
- **Rationale:** migrations in this repository are append-only and V001 is frozen because every
  existing database has applied them. If the gate fails, a committed V004 is permanent residue — a
  tombstone that renumbers the real first schema, or a history rewrite that breaks the very rule the
  migration would be honouring. State that may die with the gate must not touch the append-only
  ledger.
- **Exit plan:** on a PASS, the first post-gate commit is `V004__chart_archives.sql` plus its
  `MIGRATIONS` registry entry and the schema test, migrating the pointer off `active.json`; on a
  FAIL the pointer file is deleted and nothing else changes.
- **Decision:** `pmtiles = { version = "0.28", default-features = false }`, with
  `features = ["write"], default-features = false` as a **dev-dependency**; `maplibre-gl@6.22.0` as a
  front-end dependency.
- **Rationale (measured):** the crate's default set is `["file-async-tokio", "iter"]`;
  `cargo tree -e normal -p pmtiles` resolves to `bytes, fast_hilbert, flate2, integer-encoding,
  thiserror` — **no tokio** on a sync desktop path. `write` adds only `twox-hash` and
  `cargo tree -i twox-hash` shows it only under `[dev-dependencies]`. gzip is core; `brotli`/`zstd`
  stay off (an archive using either is refused at open with a reason).
- **Decision:** GDAL comes from the GISInternals **portable release zip** in `.tools/gdal`, resolved
  by `scripts/chart-pipeline/tools.mjs`, not from `winget install GISInternals.GDAL`.
- **Rationale:** the winget package is a WiX MSI and this session is unelevated — the install blocked
  on UAC with an empty log and installed nothing. The zip needs no administrator rights. Floor
  asserted at **>= 3.11** (not 3.8): the PMTiles writer exists since 3.8, but the
  GeoPackage -> PMTiles crash (OSGeo/gdal#10199) was fixed in 3.11.0, and a GPKG is exactly what this
  pipeline tiles from.
- **Decision:** the gate archive is built from `US5CA1LC` (harbor, usage band 5) + `US4CA1ER`
  (approach, band 4), both Santa Barbara Island, CA. The harbor cell lies **entirely inside** the
  approach cell's extent — that overlap is the seam check. Neither cell carries `.001`/`.002`
  updates (read from the extracted directories).
- **Rationale:** the pair was chosen from the NOAA catalogue by extent, not by name: an earlier
  candidate pair (San Clemente Island harbor + San Francisco approach) did not overlap at all.
- **Decision:** per-layer zoom staggering is expressed through the PMTiles driver's `CONF` creation
  option (JSON map of source layer -> `{target_name, minzoom, maxzoom}`) rather than repeated `-lco`.
- **Rationale:** `-lco` applies to every layer of one `ogr2ogr` run; `CONF` is the documented way to
  give layers different zoom ranges in a single pass (verified against the GDAL PMTiles driver docs).
- **Measured toolchain fact (Phase 3 input):** `maplibre-gl@6.22.0` exports `Map`, `setWorkerUrl` and
  `addProtocol` (`Ln as addProtocol`) from `dist/maplibre-gl.mjs`, and ships
  `dist/maplibre-gl-worker.mjs`, but `dist/maplibre-gl.d.ts` has **no** `addProtocol` member — only
  the `Map` instance method. Phase 3 therefore calls the typed `map.addProtocol(...)` after the map
  is constructed with a source-less style, before the tile source is set.
- **Owed / skipped:** `ocr review` could not run — this machine has no configured LLM provider:
  `Error: resolve LLM endpoint: resolve OCR config file: provider "OpenRouter" is set but not
  configured in providers section`. What did run: `ocr review --preview` (file selection) and
  `ocr delegate preview` / `ocr delegate rule` (reviewable file set + the resolved JS/TS rule set),
  against which the phase diff was self-reviewed.

## [2026-12-17] Tile Manager Sandbox — Phase 1 (data gate PASSED)

- **Decision:** the data gate is an executable script (`scripts/chart-pipeline/validate-archive.mjs`),
  not a checklist: `pmtiles verify`, header, metadata, a decoded mid-zoom tile, five soundings
  compared with the **source S-57 cells**, and the cell-seam containment check all run together and
  fail together.
- **Rationale:** a tiler that drops every sounding still writes a valid PMTiles file, so the archive
  itself reports success. Comparing against the pipeline's own GeoPackage would only prove the
  pipeline agrees with itself, which is why the cross-check reads the original `.000` through
  `ogrinfo`.
- **Decision:** the MVT decoder inside the gate is hand-written (protobuf varints + the geometry
  command stream) rather than a dependency.
- **Rationale:** it needs no package to install and no network, so the gate runs on the toolchain
  `check-tools.mjs` already verified. One trap found while writing it is recorded in
  `memory-bank/mistakes.md` §19 (an MVT layer lists `features` before its `keys`/`values` tables).
- **Measured:** archive 759,777 bytes · 8 layers · `clustered: true` · gzip tiles · centre tile sizes
  25,592 B (z9) → 301 B (z15) · zero `MAX_SIZE`/`MAX_FEATURES` notices · 5/5 soundings exact against
  the source cells (positions within 0.4–0.6 m) · `US5CA1LC` lies inside `US4CA1ER`.
- **Measured (provenance):** `DSID_INTU` 5 (harbour) on `US5CA1LC`, 4 (approach) on `US4CA1ER`;
  neither cell carries `M_SDAT`/`M_VDAT`, so the sounding datum cannot be reported from these cells —
  the DTO will say "not recorded in the cell", never a guessed datum (Rule 8).
- **Owed / skipped:** `ocr review` still unavailable (same provider error as Phase 0); the new
  script was self-reviewed against the delegated rule set and the gate re-run green.

## [2026-12-17] Tile Manager Sandbox — Phase 2 (Rust reader, atomic swap, unit tests)

- **Decision:** split the backend three ways — `chart.rs` (format, pure), `chart_store.rs` (the
  swap and the pointer, testable over a temp directory), `chart_api.rs` (three Tauri commands).
- **Rationale:** the validation matrix and the swap invariants are the risky parts, and both are
  reachable from `cargo test` only if they do not depend on Tauri state. The command layer then has
  almost nothing left to get wrong.
- **Decision:** the archive identity is **content-derived** (FNV-1a over file length + first 64 KiB +
  title), not a timestamp.
- **Rationale:** the tile URL is `routepro-tile://{archive_id}/{z}/{x}/{y}` and that is the cache key
  — a swap must produce a different URL for different content, and the same URL for the same content.
- **Decision:** `Missing` is answered as a zero-length `Response`; a failure (no archive, corrupt
  read, out-of-range zoom) is an error; a tile naming a **stale** `archive_id` is answered as an
  empty tile with one log line per swap.
- **Rationale:** MapLibre renders an empty ArrayBuffer silently but raises a tile error on a
  rejection; a tile that was in flight during a swap is expected, not a fault, and throwing would turn
  one swap into an error storm.
- **Decision:** the store reuses `db::sweep_staging`, `db::write_durably` and `db::flush_to_disk`
  (the `#[allow(dead_code)]` guards removed), with `.staging/` and `.obsolete/` as the two swept
  directories.
- **Rationale:** the durable-write pair was written for exactly this compensable-write order and
  already documents the Windows `FlushFileBuffers` trap; a second copy would have re-learned it.
- **Measured:** `cargo test --lib` 110 passed (92 before), `cargo check --all-targets` zero
  warnings, `npx tsc --noEmit` exit 0, `npm run build` 78 modules.
- **Owed / skipped:** `ocr review` still unavailable; `npm run tauri:dev` not run (no surface mounts
  the chart yet).

## [2026-12-17] Tile Manager Sandbox — Phase 3 (offline MapLibre v6 view, CSP, sign-off)

- **Decision:** `setWorkerUrl(workerUrl)` from `maplibre-gl/dist/maplibre-gl-worker.mjs?url` at module
  scope, and `addProtocol` read off the module namespace rather than imported by name.
- **Rationale (measured against the installed 6.22.0):** the runtime bundle exports `addProtocol`
  (`Ln as addProtocol`) but `dist/maplibre-gl.d.ts` does not declare it outside
  `WorkerGlobalScopeInterface`, so a named import does not compile; `StyleSpecification` is likewise
  unexported, so the style is typed as `Exclude<NonNullable<MapOptions["style"]>, string>`. Vite emits
  the worker as `dist/assets/maplibre-gl-worker-Cz3vIE41.mjs`, which is the `?url` form the v6
  migration guide requires and the 6.13 fix covers.
- **Decision:** the tile URL carries `archive_id` (`routepro-tile://{archive_id}/{z}/{x}/{y}`), the
  glyph URL is `routepro-tile://glyphs/{fontstack}/{range}.pbf`, and both are served by ONE protocol
  handler over IPC.
- **Rationale:** MapLibre caches per URL, so the content-derived id is the cache key a swap needs; a
  second custom URI scheme would be another thing to authorise and to get wrong.
- **Decision:** a glyph range this build does not hold answers **zero-length**, not an error; an
  unknown font stack or a malformed range is refused.
- **Rationale:** one uncommon character in a name must not become a tile-error storm with an amber
  banner; a bad range means the style is wrong, which is worth failing loudly.
- **Decision:** glyphs are embedded (`Noto Sans Regular` U+0000–U+00FF, 76,580 bytes, SIL OFL 1.1,
  fetched at setup time and committed) — no fontnik build step, no runtime file or network.
- **Decision:** CSP in `tauri.conf.json` for the packaged build; the dev policy is built by
  `scripts/dev-port.mjs::devCspFor(port)` and injected through the `.dev/` overlay, never literal in
  the tracked config (Rule 9).
- **Measured (live, `npm run tauri:dev`):** `protocol routepro-tile:// registered` → `MapLibre map
  created` → `style built for archive 3a94bee41069ec66` → `served its first tile over IPC — z9/87/205,
  1279 byte(s)`, with no map error and no CSP violation in the log. `cargo test --lib` 115 passed
  (1 ignored); the ignored gate passed against the real archive via `RP_CHART_ARCHIVE`.
- **Decision:** the dashboard's template hero card is replaced by `ChartView`; `chart-view__*` layout
  classes added to `App.css` and named in `.cline/rules/ui-standards.md` §1; `maplibre-gl.css` is
  imported as a dependency's own stylesheet (all rules scoped to `.maplibregl-*`).
- **Owed / skipped:** `ocr review` still unavailable (no configured provider); the visual paint, hand
  pan/zoom, a swap during panning, the DevTools network panel and the packaged run with the adapter
  disabled are interactive operator checks (Rule 6 forbids a browser harness).

## [2026-12-17] Tile Manager Sandbox — delegate-mode review and the fixes it earned

- **Decision:** run the post-PoC review as an Alibaba **delegate-mode** pass (`ocr delegate preview` /
  `ocr delegate rule`, no LLM), with the host agent applying the resolved rule bodies to the diff.
- **Rationale:** `ocr review` cannot run on this machine (no provider configured), and the delegate
  commands still resolve the exact reviewable file set and rule groups — so the review is scoped by
  the tool and judged by the agent, not improvised. Artifact: `tile-sandbox-eval/05-delegate-review.md`.
- **Decision (H1):** packaged CSP `script-src` becomes `'self' 'unsafe-inline'`.
- **Rationale:** the embedded Docusaurus pages carry inline scripts (`data-theme` bootstrap + the
  base-url banner), and Tauri 2 has one app-level CSP — no per-window policy. The `'unsafe-inline'`
  is recorded with its cause; `default-src 'self'`, `object-src 'none'`, `base-uri 'self'` and the
  "no `http(s)` origin" rule are untouched. See `memory-bank/mistakes.md` §21.
- **Decision (M1):** `ChartView` re-centres only when the archive id changes (`shownArchiveRef`), not
  on a theme change.
- **Rationale:** a theme toggle repaints the same tiles; resetting the view there throws away the
  operator's pan.
- **Decision (M3):** `activate` validates an existing `chart-<id>.pmtiles` before reusing it and
  replaces it when it no longer opens, with `a_corrupt_archived_file_is_replaced_by_a_fresh_copy`.
- **Rationale:** the archive id is content-derived, so a corrupt file under that name can only be
  damage — failing on it forever turned one bad byte into a permanently un-installable archive.
- **Decision (L1–L4, L8):** fix rather than accept — README `.000` figures, `archive_identity`
  prefix read (`take(..).read_to_end`), one shared `findCellFile` in `tools.mjs`, no redundant
  `.gitignore` globs, NOAA credit in the chart note.
- **Accepted, recorded in the report:** L5 empty buffer without a bridge (offline preview), L6 orphan
  sweep assumes one instance, L7 double style rebuild on a swap, L9 the `addProtocol` cast + no abort
  handling, L10 the `db:` log prefix.
- **Owed:** M2 — the glyph path is still unexercised live (no symbol layer below z11, opened at z9);
  `npm run tauri build` not re-run after the CSP change; docs window not re-opened.

## [2026-12-17] Tile Manager Sandbox — Phase 4 (offline land backdrop, zoom-out fallback, coverage outlines)

- **Decision:** the low-zoom backdrop is a committed Natural Earth 1:110m `land` PMTiles
  (`src-tauri/resources/backdrop/land-110m.pmtiles`, 97,571 bytes, z0–4, layer `land`) shipped as a
  Tauri **resource** (`bundle.resources`), built by `scripts/chart-pipeline/build-backdrop.mjs` and
  gated by `validate-backdrop.mjs` (11 checks, 400,000-byte budget).
- **Rationale:** the executable does not grow, and serving the backdrop as one more archive id on
  `routepro-tile://{archive_id}/{z}/{x}/{y}` leaves `src/chartProtocol.ts` and `src/chart.ts`
  unchanged. Embedding via `include_bytes!` would have forced a `PmTilesReader<Bytes>` backend
  through `ChartArchive`.
- **Decision:** `src-tauri/src/chart_backdrop.rs` owns the backdrop; `chart_store.rs` never sees it.
  It lives beside the binary, outside the charts directory, so swap/retire/orphan sweeps cannot
  touch it. `chart_api::read_chart_tile` resolves active chart archive → backdrop → stale/no-archive,
  and a zoom outside the backdrop range answers empty (never an error banner).
- **Decision:** coverage rows come from each installed `chart-*.pmtiles` archive's **header bounds**
  (`ChartStore::installed_coverage`, exposed on `ChartStatus.coverage`) — the same numbers the style
  uses as the chart source's `bounds`, so outline and MapLibre tile-clipping align by construction.
  Directory iteration was rejected: `PmTilesReader::entries()` is behind the `iter` feature and
  pulls async crates into this sync binary.
- **Decision:** `ChartView` derives `CoverageState` (`in` / `below-scale` / `outside`) from live
  `move` events (pan + zoom), re-rendering only on a change; the fallback notice is a `Badge` +
  inline `Toast` and return-to-chart is a click-only `Button` (`fitBounds`), so the M1 theme-toggle
  rule holds.
- **Decision:** `V004__chart_archives.sql` is still not created — the gate-scoped `active.json`
  exception continues; when V004 lands, `installed_coverage` only changes its row source, not the
  DTO, the status shape or the front end.
- **Verification:** `check-tools` 6/6 · `build-backdrop` 97,571 bytes ≤ 400,000 · `validate-backdrop`
  PASSED (11 checks) · `validate-archive` PASSED · `tsc` 0 · `check:tokens` OK · `check:settings`
  OK · `npm run build` 85 modules · `cargo check --all-targets` exit 0 zero warnings ·
  `cargo test --lib` **128 passed, 0 failed, 1 ignored** (was 116) · `npm run tauri:dev` log:
  backdrop ready + first tile over IPC (z4/2/6), zero ERROR/WARN · `npm run tauri build` Finished 2
  bundles and the packaged binary logged backdrop ready + tiles served (`http://tauri.localhost/`).
- **Owed:** interactive visual checks (Rule 6) — paint, zoom-out by hand, Return to chart, theme
  toggle out of coverage (M1), no-archive backdrop, packaged binary with adapter down; the
  `ocr delegate` pass runs after the checkpoint commit.

## [2026-12-17] Tile Manager Sandbox — Phase 4 delegate review and its fixes

- **Decision:** run the Phase 4 close-out review as an `ocr delegate` pass over `96c6ee3..6615bd0`
  (14 reviewable / 20 total files, 4 rule groups: JS/TS · default · Rust · JSON); `ocr review` still
  fails with the unconfigured OpenRouter provider and is recorded verbatim. Report:
  `tile-sandbox-eval/06-backdrop-delegate-review.md`.
- **Findings fixed:** **L1** — `ChartView` subscribed to `move` and `zoom`; MapLibre's `move` already
  fires during zooming (and after `jumpTo`/`fitBounds`), so one listener remains. **L2** — a dead
  `background` filter branch left in `chartStyle.ts` was removed (`"source-layer" in layer` narrows
  the union on its own).
- **Accepted, recorded in the report:** per-status `installed_coverage` opens (small N, off the UI
  thread), the double `snapshot()` in a tile read (an `Arc` clone, no I/O), the backdrop painting
  beneath chart layers, axis-aligned coverage rectangles (no archive crosses ±180°), `reason_text()`
  cloning one short sentence.
- **Verification:** `tsc` 0 · `check:tokens` 90 · `check:settings` 6 · `npm run build` 85 modules;
  Rust, pipeline scripts and configuration unchanged, so the Phase 4 commit's gates stand
  (`cargo test --lib` 128, `validate-backdrop` 11/11, `npm run tauri build` 2 bundles + packaged run).
- **Owed:** interactive visual checks (Rule 6) — paint, zoom-out by hand, Return to chart, M1
  regression, no-archive backdrop, glyph round-trip at z14 (M2), packaged run with adapter off.

## [2026-12-17] Tile Manager Sandbox — Phase 5 (multi-tile stitching verification & overlap precedence)

- **Decision:** where S-57 ENC cells overlap, the **higher usage band owns the overlap**
  (`DSID_INTU`, read from each cell's `DSID` layer via `ogrinfo`: harbor `US5CA1LC` = 5, approach
  `US4CA1ER` = 4). `convert-enc.mjs` clips a lower-band cell with `ogr2ogr -clipsrc` to the extent
  difference of higher-band cells inside it, instead of tiling both cells into the same layers.
- **Rationale:** measured on the pre-fix archive — every layer total equalled the two cells' sum
  (depare 138, lndare 35, depcnt 155, soundg 1,527, uwtroc 83, obstrn 4, lights 4, bcnsp 2) and 52
  exact duplicate feature signatures sat in the harbor-footprint tiles; the approach cell (appended
  second) drew coarser features over the harbor cell and translucent `depare` fills blended twice.
  The mask WKT is traced on the extent grid (valid single-ring outline) because a polygon-with-hole
  is invalid when the hole shares the outer edge (the harbor extent's west edge equals the approach
  extent's west edge) and GDAL refuses it. Partial overlap, same-band overlap and overlapping higher
  holes are refused with a named reason.
- **Decision:** `LIGHTS` keeps `SECTR1`/`SECTR2` in the attribute whitelist. The harbor cell carries
  two sector records of one light at the identical position; after the old four-field projection
  they became identical duplicates and tripped the new gate's duplicate check. Keeping the sector
  bounds preserves real chart data and keeps the check strict.
- **Decision:** multi-tile stitching is measured in both layers — `validate-archive.mjs` decodes
  every tile over the harbor cell at z13/z14 and checks coverage, buffered geometry past the tile
  extent, shared buffered point features across both axes, and zero duplicated features in the
  overlap (pre-fix archive failed only that last check: 52 duplicates); `chart.rs` adds a unit test
  for independent adjacent tiles and an opt-in ignored real-archive gate over z13 (9 tiles) / z14
  (25 tiles). `cellExtent` moved to `tools.mjs` and `cellUsageBand` was added, so the converter,
  archive gate and backdrop gate share one measurement.
- **Decision:** no blind style change for `depcnt-label`; the default point placement on clipped
  contour line copies is recorded as a finding (`symbol-placement: "line"` is the candidate
  follow-up), pending the native visual check.
- **Decision:** the chart/archive selection mechanism is a **proposal only** (`07-chart-archive-
  selection-proposal.md`): region, state/sector, catalog/cell-code and hybrid options compared;
  recommendation is a staged hybrid catalog + map-outline selection. No selection UI and no
  `V004__chart_archives.sql`. The proposal records the store prerequisite: `chart_store` currently
  retires the previous archive on swap, so multi-archive selection needs retention first.
- **Verification:** `check-tools` 6/6 · `validate-backdrop` 11/11 · rebuilt archive 650,910 bytes,
  1,642 features, clip scan clean, `validate-archive` PASSED 15/15 · `tsc` 0 · `check:tokens` 90 ·
  `check:settings` 6 · `npm run build` 85 modules (872 ms) · `cargo check --all-targets` exit 0 zero
  warnings · `cargo test --lib` **129 passed, 0 failed, 2 ignored** · ignored sandbox gate **2
  passed** · `npm run tauri:dev`: active archive `f9ad96db76ef5473` (650,910 bytes, z9-15), chart
  tile `z9/87/205` (1,283 bytes), backdrop `z4/2/6` (267 bytes), 26 new log lines with zero
  ERROR/WARN/map-error/failed/CSP/external URL lines, `db: schema version 3`.
- **Owed:** `ocr delegate` pass over the Phase 5 change and its fixes; milestone checkpoint;
  interactive visual checks (Rule 6) — tile-seam paint at z13/z14, overlap single-cell rendering
  and harbor-boundary scale transition, labels/glyphs at z14 (M2), live pan across tiles, DevTools
  network panel, packaged binary with adapter off; `npm run tauri build` not re-run.

## [2026-12-17] Tile Manager Sandbox — Phase 5 delegate review and its fixes

- **Decision:** run the Phase 5 close-out review as an `ocr delegate` pass over commit `520e636`
  (5 reviewable / 11 total files; 2 rule groups: JS/TS · Rust); `ocr review` failed with the same
  unconfigured OpenRouter provider error and is recorded verbatim in
  `tile-sandbox-eval/08-stitching-delegate-review.md`.
- **Findings fixed:** **D1** (Dead Code) `extentRing` was left unused in `convert-enc.mjs` after
  `differenceWkt` replaced the polygon-with-hole WKT — removed. **D2** (Error Handling) the
  `differenceWkt` ring trace could push an unclosed ring when the trace hit its guard or a missing
  edge — it now throws `the extent difference boundary did not close`.
- **Accepted, recorded in the report:** axis-aligned rectangle difference with named refusals for
  partial/same-band/overlapping-hole cases, 34 extra gate tile reads, `LIGHTS` whitelist gain of
  `SECTR1`/`SECTR2`, exact duplicate signatures with no tolerance, text-parsed `DSID_INTU`, the
  hardcoded harbor extent in the opt-in ignored sandbox test, `expect`/`panic` in test code only,
  and the local charts pointer seeded for the live dev check.
- **Verification:** converter re-run after fixes produced a byte-identical archive (SHA-256
  `E9646A44A7CD6E856A74DEA3EC4870E87BF75932809200E709C5607CB06ABF8F`, 650,910 bytes);
  `validate-archive` PASSED 15/15; `check-tools` 6/6; `validate-backdrop` 11/11; `tsc` 0;
  `check:tokens` 90; `check:settings` 6; `npm run build` 85 modules (659 ms); `cargo check
  --all-targets` exit 0 zero warnings; `cargo test --lib` 129 passed, 0 failed, 2 ignored; ignored
  sandbox gate 2 passed.
- **Owed:** interactive visual checks unchanged from the Phase 5 entry; no `V004` and no selection
  UI added.

## [2026-12-17] Tile Manager Sandbox — Phase 6 (nautical colour & contrast refinement)

- **Decision:** keep the existing token sheet and both themes untouched; refine only
  `src/chartStyle.ts` using existing tokens through `token(...)`. No chart mode/settings/drawer/
  layer-toggle UI, no Rust/protocol/bridge/archive edit, no `V004`.
- **Audit findings that drove the changes:** light-theme `lndare` fill (`surface-raised`) was
  almost the same value as the sea; light-theme `lights` ring was invisible because `accent` and
  `accent-bright` coincide in the light palette; `depcnt` used `border` (faint on the light sea);
  labels were 10px with 1px halos; `obstrn` had no rim.
- **Decision (depth progression):** five `DRVAL1` tiers on one hue (`accent-bright`) at 0.32 /
  0.24 / 0.16 / 0.10 / 0.06 (thresholds 5 / 10 / 30 / 100). One hue keeps luminance monotonic in
  both themes (measured shallow-vs-deep contrast 1.78 dark / 1.49 light; adjacent 1.21/1.20/1.13/
  1.08 dark, 1.13/1.13/1.09/1.06 light); the 0.32 ceiling is lower than the previous 0.34 step so
  the doubled-alpha buffer band on adjacent tile edges is softer. A two-colour step at 30 was
  measured and rejected (dark 10–30m vs 30–100m came out at 1.00 contrast — hue shift only).
- **Decision (land / outlines):** `lndare` fill `border` + `border-strong` outline; backdrop land
  `border` at 0.42 + soft `border` outline; active coverage outline `accent` solid 2.0, inactive
  `border-strong` dashed 6-4 at 0.9. Active outline is operational blue, separate from the cyan
  water/sounding family, grey contours and muted backdrop land.
- **Decision (labels / symbols):** `depcnt` and `soundg` labels 11px `text` with sea halo 1.5;
  contours `text-dim`, zoom 0.6→1.0 px, 0.7 opacity; `uwtroc`/`obstrn` danger dots with a 0.8 sea
  rim; `bcnsp` 1.0 rim; `lights` accent fill with a `text` ring so the rim reads in both themes.
- **Purity / M1:** `buildChartStyle` remains pure over its arguments; `ChartView.tsx` untouched, so
  the no-recentre-on-theme fix is preserved.
- **Verification:** `tsc` 0 · `check:tokens` 90 (theme.css unchanged) · `check:settings` 6 ·
  `npm run build` 85 modules in 625 ms (`index-B3slMz7s.js` 1,377.97 kB; CSS 102.23 kB unchanged) ·
  `npm run tauri:dev` smoke: style built for archive `f9ad96db76ef5473`, chart tile `z9/87/205`
  (1,283 B), backdrop `z4/2/6` (267 B), 26 new log lines with 0 ERROR/WARN/map-error/failed/CSP/
  external lines, `db: schema version 3`.
- **Owed:** interactive side-by-side dark/light visual pass over the harbor + approach boundary,
  z13–14 seam overdraw check, z14+ sounding-label readability/M2 glyph round-trip, hazard/navaid
  hierarchy, coverage outline vs backdrop land, packaged binary; `npm run tauri build` not re-run;
  `ocr delegate` pass over this phase and its fixes.

## [2026-12-17] Tile Manager Sandbox — Phase 6 delegate review and its fix

- **Decision:** run the Phase 6 close-out review as an `ocr delegate` pass over commit `0ef88a8`
  (1 reviewable / 5 total file: `src/chartStyle.ts`; 1 rule group: JS/TS); `ocr review` failed with
  the recorded unconfigured OpenRouter provider error, saved in
  `tile-sandbox-eval/09-style-delegate-review.md`.
- **Finding fixed:** **S1** (Low, maintainability) — the module header now records why land uses
  `--border` (light `--surface-raised` is almost the sea colour) and why `depare` stays on one hue
  (monotonic opacity steps in both themes).
- **Accepted, recorded in the report:** `--border` as a land fill, numeric opacity/stroke stops,
  repeated token reads in the two builders, regular-weight 11px labels (single embedded glyph PBF),
  unchanged `depcnt-label` point placement for this pass, `lights` `text` ring, active outline
  `accent` at 2px.
- **Verification:** comment-only fix; `tsc` 0 · `check:tokens` 90 · `check:settings` 6 ·
  `npm run build` 85 modules in 705 ms with the built JS asset hash unchanged
  (`index-B3slMz7s.js` 1,377.97 kB; CSS 102.23 kB), so the Phase 6 `tauri:dev` smoke result stands.
- **Owed:** interactive visual checks unchanged from the Phase 6 entry; no `V004`, mode UI or
  Rust/protocol/archive change.

## [2026-12-18] Tile Manager Sandbox — Phase 7: S-52 Day / Dusk / Night palette and night-vision dimmer

- **Decision (storage, Route A):** the chart palette lives in `src/styles/theme.css` as `--chart-*`
  — the day scheme in `:root`, dusk/night in `[data-chart-scheme="dusk"|"night"]` — mirrored into
  `docs-site/src/css/tokens.css`, so Rule 7's "one file owns the raw values" stays intact and
  `src/chartPalette.ts` holds no colour literal (types, clamping and the dimmer maths only).
- **Provenance (the IHO question, recorded):** the twelve scheme values are quoted from
  `beetlebugorg/tile57` `bindings/js/assets/colortables.json`, which tile57 generates from the S-101
  Portrayal Catalogue's `ColorProfiles/colorProfile.xml` (`tile57/docs/docs/zig/style.md`). The
  catalogue is © IHO and declares no licence — chartplotter's README states both projects
  redistribute the compiled result as "an accepted position". Only a 12-role subset is quoted, as
  standard colour definitions. Two values are ours, measured, not quoted: the night rim is `CHWHT`
  `#364147` (2.00:1 on the black sea where `CSTLN` `#252d31` is 1.50:1), and `--chart-text` at
  dusk/night uses chartplotter's bright neutrals (`#dde7ec` / `#aab7bf`, `s52-style.mjs`
  `textColor`) because S-52's own dusk/night inks are near-black on a near-black sea.
- **Decision (decouple):** the chart is a *display scheme*, not the UI theme. `ChartView` takes no
  props; `[status, scheme]` owns `setStyle`; a light/dark toggle no longer rebuilds the chart style
  and the `applyTheme` ordering workaround is gone from the chart path. Default `day` — both donors
  default to day (`chart-canvas.mjs` `this._active = "day"`, `mariner.zig` `scheme = .day`).
- **Decision (depare):** opaque S-52 tiers stepped on `DRVAL1` (`DEPVS` < 5, `DEPMS` < 10, `DEPMD`
  < 30, `DEPDW` ≥ 30 — the sea's own colour) replace the single-hue 0.32→0.06 opacity ramp. The
  ramp is unreadable once the dusk/night sea is `#000`, and the opaque fills also remove the
  doubled-alpha band on buffered adjacent-tile edges.
- **Decision (dimmer):** brilliance only (`dim`, gamma space, `k ∈ [0.35, 1]`, the arithmetic
  `filter: brightness(k)` applies); no saturation shift on chart symbology — S-52 colours are
  specified values (`tile57/src/style/mariner.zig` "not a host-side alpha"). Floors are a ceiling on
  dimming: `min(floor, the contrast the table already measures)` — text 7, rim/landEdge 2,
  hazard/navaid/light 1.5, land 1.15, contour 1.25, depth tiers 1.04 (shallow ≥ mid ≥ deep). The
  ink is never multiplied and its halo is the end that contrasts more with it. Night's range is
  `{1,1}` with the control disabled and an honest note (the night table already sits at 1.04–1.6:1
  on black). The precedent for brightness+saturation is chartplotter's `osmRasterPaint`, which
  applies it to the raster underlay only.
- **Decision (controls):** two `RadioGroup`s on the chart surface — Day/Dusk/Night and Full/80%/60%
  (Rule 7; no `Slider` primitive added). `ui-standards.md` §4 now lists `RadioGroup` as mounted.
- **Decision (paint-only):** scheme and dimmer changes never call `setStyle` — `applyStylePaint`
  pushes `setPaintProperty` per layer (guarded by `map.getLayer`), rAF-coalesced and deferred while
  `!isStyleLoaded()` (chartplotter's `setScheme` / `_engineRestyle` pattern). `setStyle` stays in
  the `[status, scheme]` effect; `shownArchiveRef` / `jumpTo` unchanged (M1 holds).
- **Verification:** `tsc` 0 · `check:tokens` 130 across 4 blocks · `check:settings` 6 ·
  `check:palette` OK (day/dusk/night text 17.04/16.72/10.23:1, rim 5.71/5.02/2.00:1, hazard
  2.84/3.00/1.25:1) · `npm run build` 86 modules, CSS 103.30 kB · `npm run tauri:dev` smoke 26 new
  lines, `style built for archive f9ad96db76ef5473 (day)`, `view centred` once, 0 ERROR/WARN/
  map-error/CSP/external. The new gate caught two real bugs before the commit: the ink restore loop
  overwrote the re-contrasted text, and a 0.5-luminance halo threshold put a light halo under the
  night ink (now decided by contrast).
- **Owed:** the interactive cycle (Day → Dusk → Night, dimmer presets) to see `[chart] palette
  applied` per change; visual pass at z9/z13/z14 (hazard/navaid rim at night, dimmer minimum);
  packaged `npm run tauri build`; `ocr delegate` pass over this phase.
- **Scope:** no `src-tauri/`, `V004`, `capabilities/default.json`, `chartProtocol.ts`, `chart.ts` or
  `AppSettings` change; no new dependency, capability or primitive.

## [2026-12-18] Tile Manager Sandbox — Phase 7 delegate review and its fixes

- **Decision:** run the Phase 7 close-out review as an `ocr delegate` pass over commit `9963b94`
  (11 reviewable / 15 total files; 3 rule groups: JS/TS, CSS/default, `package.json`); `ocr review`
  failed with the recorded unconfigured-OpenRouter error, saved in
  `tile-sandbox-eval/10-chart-palette-delegate-review.md`.
- **Findings fixed in the follow-up commit:** **P1** (React Best Practices) — `ChartView.tsx` wrote
  `displayRef.current = display` during render; the sync moved into a `useLayoutEffect`, which still
  runs before the passive effects. **P2** (Code Quality) — the `as never` casts in `applyStylePaint`
  and the partial fill in `readChartPalette` carried no reason; both now do.
- **Accepted, recorded in the report:** `applyStylePaint` re-setting unchanged paint properties
  (the builder is the single source), the `:root` day block, the gate's `#000000`/`#ffffff` test
  endpoints, the `min(floor, table contrast)` rule, night's Full clamp, the dusk/night text
  neutrals, the shared CSS parser.
- **Verification:** `tsc` 0 · `check:palette` OK · `check:tokens` 130/4 · `check:settings` 6 ·
  vite build 86 modules in 590 ms (`index-BSguaPc6.js` 1,383.11 kB; CSS 103.30 kB unchanged); the
  `tauri:dev` smoke result from `9963b94` stands.
- **Owed:** the interactive click-through and visual checks from the Phase 7 entry; no `V004`,
  Rust, capabilities or `AppSettings` change; `npm run tauri build` not re-run.

## [2026-12-18] Instrument-Panel & Telemetry Conventions (Rule 7 §7)

- **Decision (rule):** codify the four instrument-panel conventions as `ui-standards.md` §7, with a
  condensed bullet in `MASTER_GUARDRAILS.md` Rule 7 and `.cline/rules/tauri-standards.md` Rule 7,
  and a new mechanical gate `scripts/check-chart-telemetry.mjs` (`npm run check:telemetry`).
- **Decision (telemetry vs. badges):** `ChartView`'s facts row (title, archive ID, zoom range,
  compression) is now plain text with hairline `--border` dividers; `soundings` is text + a 7 px
  teal LED lamp (`aria-hidden`). `Badge` remains only for the three warning states (below scale,
  outside coverage, no archive) and the offline-preview left flag; the status bar's mode readout is
  plain text (`app__statusbar__mode`). User call: keep telemetry in `App.css` (`chart-view__*`,
  `chart-hud*`) rather than a new `ui.css` primitive until a third surface needs it.
- **Decision (zero-reflow):** `font-variant-numeric: tabular-nums` + fixed `ch` slots on
  `.app__statusbar__counter` (10ch), `.app__statusbar__stat-value` (min 5ch),
  `.app__statusbar__mode` (min 10ch), `.chart-view__fact-value`, and every HUD slot (lat 9ch,
  lon 10ch, zoom 4ch, scale 13ch).
- **Decision (cursor HUD):** new pure `src/chartTelemetry.ts` — `formatLatitude` / `formatLongitude`
  (DD°MM.M′N|S / DDD°MM.M′E|W, fixed 9 / 10 chars, carry-safe rounding), `formatZoom` (4 chars),
  `metresPerPixel`, `scaleDenominator` (96 dpi reference), `formatScale` (2-sig-fig `1:N`,
  monotonic); placeholder `—` for non-finite / out-of-range, never a fabricated zero. `ChartView`
  adds a `.chart-hud` capsule as a **sibling** of the MapLibre container (React never reconciles
  into MapLibre's DOM), `pointer-events: none`, `aria-hidden="true"`, inset `--space-3`, updated by
  one rAF (`mousemove` / `mouseout` / `move`) writing `textContent` through four refs — no React
  state per pointer event.
- **Decision (scheme-safe chrome):** the HUD reads the scheme-switched `--chart-*` tokens
  (`--chart-sea` ground, `--chart-text` ink, `--chart-rim` hairline) so Day / Dusk / Night keep
  their measured contrast floors; it is scheme-following only — the chart dimmer repaints the map
  layers and leaves the HUD at full calibration by user decision.
- **Verification:** `tsc` 0 · `check:tokens` 130/4 · `check:palette` OK · `check:settings` 6 ·
  `check:telemetry` OK · `npm run build` 87 modules, 796 ms (`index-D3EMSQXr.js` 1,386.60 kB; CSS
  105.30 kB) · `cargo check --all-targets` 0 with zero warnings · `cargo test --lib` 129 passed,
  0 failed, 2 ignored (unchanged) · `tauri:dev` smoke 26 new lines, 0 ERROR/WARN/map-error/failed/
  CSP/external. Delegate review: `ocr delegate preview` (workspace) → 6 reviewable / 9 total,
  3 rule groups; report `tile-sandbox-eval/11-chart-telemetry-delegate-review.md`; one Low finding
  fixed (the rAF assertion was satisfied by the pre-existing dimmer effect → anchored on
  `hudFrame = requestAnimationFrame(`).
- **Owed:** operator visual pass (facts row / capsule over the map / Day–Dusk–Night capsule
  legibility / status-bar long-value stability); packaged `npm run tauri build` not re-run.
- **Scope:** no `src-tauri/`, `V004`, `capabilities/default.json`, `chartProtocol.ts`, `chart.ts`,
  `src/types.ts` or `AppSettings` change; no new dependency, capability, token or UI primitive.

## [2026-12-18] Tile Manager Sandbox — Phase 8.1: HUD centering, `--chart-hud-surface` and the nautical scale bar

- **Decision (HUD token, Route A):** the cursor capsule no longer borrows `--chart-sea` as its
  ground. One new scheme-varying token, `--chart-hud-surface`, joins the `--chart-*` table in
  `src/styles/theme.css` (`:root` day `#ffffff`; `[data-chart-scheme="dusk"]` `#0f1b21`;
  `[data-chart-scheme="night"]` `#0e1519`) and is mirrored into `docs-site/src/css/tokens.css`
  (`check:tokens` 130 → **133 declarations across 4 blocks**). Ink and hairline stay `--chart-text`
  and `--chart-rim`. Measured with the palette maths: ink 21.00 / 13.94 / 8.98:1 and rim 7.04 /
  4.19 / 1.76:1 against the surface in day / dusk / night (ink clears the same 7:1 text floor the
  dimmer enforces; the surface sits 1.23 / 1.20 / 1.14:1 off the sea). Opaque white for Day was
  chosen over a translucent plate so ink contrast cannot vary with the chart feature beneath it.
- **Decision (registry):** `hudSurface: "--chart-hud-surface"` joins `CHART_TOKEN_ROLES` in
  `src/chartPalette.ts` (so `check:palette` requires it in every scheme block and forbids an
  unregistered `--chart-*` token — now **13 scheme roles + 4 fixed tokens**) and `CHROME_ROLES`
  (explicit: the dimmer multiplies map symbology only and leaves HUD chrome at full calibration).
  It is not painted into the style; CSS reads it under `[data-chart-scheme]`, so Day/Dusk/Night
  re-themes the capsule and scale bar with no React state change.
- **Decision (layout):** `.chart-hud` is centered along the bottom of `.chart-view__map-frame` —
  `inset-inline-start: 50%; transform: translateX(-50%)` (logical spelling of `left: 50%`; Vite's
  CSS lowering emits `left:50%` for LTR and `right:50%` for RTL plus `transform:translate(-50%)`),
  keeping `inset-block-end: var(--space-3)`, `pointer-events: none`, `aria-hidden`, `tabular-nums`
  and the fixed `ch` slots. Slots reordered **Zoom | Lat | Lon | Scale** so the cursor pair sits in
  the middle flanked by the camera readouts.
- **Decision (scale bar):** MapLibre v6.22.0 exports `ScaleControl` (`ScaleControlOptions = {
  maxWidth?: number; unit?: "imperial" | "metric" | "nautical" }`, default `maxWidth: 100`, default
  position `bottom-left`). `ChartView` mounts `new ScaleControl({ unit: "nautical" })` at
  `"bottom-left"` once in the map-creation effect (`map.remove()` removes it). It builds
  `.maplibregl-ctrl.maplibregl-ctrl-scale` and writes `style.width` inline (the bar length *is* the
  scale — width deliberately not set in CSS). Styled in `App.css` from the same HUD tokens with the
  three-class selector `.chart-view__map .maplibregl-ctrl.maplibregl-ctrl-scale`, which outranks
  MapLibre's `.maplibregl-ctrl-bottom-left .maplibregl-ctrl` margin rule (0,2,0) regardless of
  which stylesheet the bundler emits last; 1px `--chart-rim` bracket, `--chart-hud-surface` ground,
  `--chart-text` ink, mono `--text-xs`, `--space-3` bottom-left margin aligned to the capsule, and
  `pointer-events: none` so the read-only ruler never swallows a map drag.
- **Gate:** `scripts/check-chart-telemetry.mjs` now asserts the centered HUD declarations, the
  `--chart-hud-surface` ground, the scale-bar rule's three tokens + `pointer-events: none` + no raw
  colour literal, the Zoom | Lat | Lon | Scale markup order, and the `ScaleControl` nautical /
  bottom-left mount.
- **Verification:** `tsc` 0 · `check:tokens` 133/4 · `check:palette` OK (3 schemes, 13 scheme
  roles + 4 fixed) · `check:telemetry` OK · CSS structure clean (theme/ui/App flat; keyframe blocks
  only) · bundle audit: `.chart-view__map .maplibregl-ctrl.maplibregl-ctrl-scale` and three
  `--chart-hud-surface` declarations present, no mis-scoped `.ui-` selectors, no raw colour in
  `.chart-hud` · `npm run build` 87 modules, 586 ms (`index-DVGEEBhb.css` 105.81 kB;
  `index-BSmFWbni.js` 1,388.31 kB) · `npm run tauri:dev` smoke (fresh controlled session after
  stopping the stale dev tree): 26 new log lines, 0 ERROR/WARN/map-error/failed/CSP/external.
- **Owed:** operator visual pass — centered capsule + slot order, Day/Dusk/Night capsule and scale
  bar re-theming, scale-bar ruler width tracking zoom, scale bar drag-through; narrow-width overlap
  between the centered capsule (~410 px) and the bottom-left scale bar below roughly 650 px is
  accepted for this polish commit and flagged. Packaged `npm run tauri build` not re-run.
- **Scope:** one new `--chart-*` token (+ docs mirror + role entry); no `src-tauri/`, migration,
  capability, dependency or UI primitive change.

## [2026-12-18] Tile Manager Sandbox — Phase 9: Left floating setup drawer

- **Decision (one drawer vocabulary, not a second drawer):** `ContextDrawer` gained presentational
  variants — `side` (`left` mirrors the hairline and the grip tab), `placement` (`flow` in-flow flex
  child, the default; `overlay` positions absolutely inside the nearest positioned ancestor),
  `width` (`panel` 420/720, `rail` 56, `rail-expanded` 224, `section` 320 — every width gated on
  `--open` like `--max`, so a closed panel never holds a column), `onBack` / `backLabel` (leading
  chevron in the default header), `showMaximize`, and `header` (`null` hides the row, a node
  replaces it). `SetupDrawer.tsx` (new) composes it for the chart: the 3-state machine, edge handle,
  Esc ladder and stubs live there; the panel markup, ARIA contract and CSS geometry stay in the one
  drawer. Mounted in `ChartView` inside `.chart-view__map-frame` as a sibling of the MapLibre
  container, so it overlays the chart and never resizes the canvas; `ChartDisplay` stays local to
  `ChartView`.
- **Decision (three states):** `closed` → `rail` (`icons` | `expanded`) → `section`, a pure reducer
  in `SetupDrawer.tsx`. Entering a section stores `returnRailMode = railMode`; the top chevron (and
  Escape from a section) returns to rail in `returnRailMode`. Closing clears the section and keeps
  the rail mode; reopening from closed restores the last rail mode.
- **Decision (pointer-capture handle):** the left-edge `<button>` (the §4d grip mirror — 12 × 72 px,
  24 px+ hit target, rounded toward the map) captures the pointer on `pointerdown`, treats movement
  under the **8 px** threshold as a click (`closed ↔ rail`), and on release beyond it opens right
  (`closed → rail expanded`; `rail/icons → expanded`) or closes left. A drag sets a suppress flag
  so the browser's follow-up `click` cannot toggle twice; keyboard Enter/Space uses the same click
  path. `touch-action: none; user-select: none` on the handle. Hover raises the border to
  `--border-strong`; `:focus-visible` adds `--accent-bright` on top of the global outline; the
  tooltip is the native `title` ("Open chart setup" / "Close chart setup").
- **Decision (Escape + focus):** the window `keydown` listener exists only while the drawer is open
  and reacts to Escape alone (`!event.defaultPrevented`), so a closed drawer and MapLibre's arrow /
  +/− pan-zoom keys are untouched. Escape steps back one level (`section → rail → closed`). Closing
  while focus is inside `#setup-drawer` returns focus to the handle; opening a section focuses its
  first control (the back chevron); stepping back focuses the rail entry the section came from.
  Focus targets are stable ids + `event.currentTarget` (`Button` has no `forwardRef`), never a ref
  prop, and no DOM query runs during render.
- **Decision (sections are honest stubs):** Display, Depths, Text & Symbols, Charts, Vessel Setup
  and WRT Settings render a heading + one honest `ui-hint` sentence — no fake switches, inputs or
  data access (Rule 8); `ChartDisplay` remains in `ChartView` until a section is wired.
- **Scope:** no `src-tauri/`, migration, capability, `AppSettings`, dependency or token change
  (`check:tokens` stays 133/4); `check:palette` 13 scheme roles + 4 fixed; `check:settings` 6;
  `check:telemetry` unchanged; the mounted drawer raises the bundle from 87 to **89 modules**.
- **Verification:** `tsc` 0 · `check:tokens` 133/4 · `check:palette` OK · `check:settings` 6 ·
  `check:telemetry` OK · CSS structure clean; bundle audit: all 10 new selectors emitted, 20 new
  rules with no raw colour, no mis-scoped `.ui-` selectors · `npm run build` 89 modules, 588 ms
  (`index-CQAYLiEe.css` 107.77 kB; `index-D597bM5d.js` 1,395.70 kB; docs 40 files / 0.88 MB) ·
  `tauri:dev` smoke (fresh controlled session after stopping the operator's live dev tree): 26 new
  log lines, 0 ERROR/WARN/map-error/failed/CSP/external · `ocr delegate preview` 4 reviewable /
  4 total (+526/−29), `ocr delegate rule` 2 groups (CSS / TS), `ocr review --audience agent` failed
  with the recorded OpenRouter config error; report
  `tile-sandbox-eval/12-setup-drawer-delegate-review.md` (one host finding fixed: two nested
  ternaries replaced by an if/else chain and a `drawerWidthFor` helper).
- **Owed:** operator visual/interaction pass (Rule 6) — handle click vs drag, hover/focus, tooltip,
  rail icons ↔ expanded, section open/back/close, Esc ladder, focus restoration, Day/Dusk/Night
  legibility, and overlap of the open overlay with the bottom-left scale bar / centered HUD capsule
  at narrow widths; packaged `npm run tauri build` not re-run.


## [2026-12-18] Tile Manager Sandbox — Phase 10: Display section + adaptive nautical ruler

- **Decision (Display wired, state stays in ChartView):** `SetupDrawer` now receives
  `display` + `onDisplayChange` from `ChartView`; a new `SetupDisplaySection.tsx` renders the Day /
  Dusk / Night `RadioGroup` and the brightness `Slider`. `ChartDisplay` remains owned by `ChartView`
  so the scheme-owned `setStyle` and the paint-only dimmer effect are untouched — the controls
  cannot move the camera (M1). The old on-screen `.chart-view__controls` row was removed; the top
  facts/actions bar and the data note stay in normal flow until the full-bleed phase.
- **Decision (slider floor, no presets):** `BRIGHTNESS_PRESETS` / `BrightnessPreset` were removed
  (replaced path — Rule 12). `chartPalette.ts` exports `BRIGHTNESS_STEP = 0.05` and derived
  `BRIGHTNESS_PERCENT_MIN/MAX/STEP` (35 / 100 / 5). The dimmer's floor is 35% — the chart never
  dims to black — and `withScheme` remains the single clamp. Night is the no-op `{1,1}` range: the
  slider is disabled at 100% with an honest note. `check-chart-palette.mjs` now tests the whole
  step-5 grid instead of presets.
- **Decision (new `Slider` primitive, Rule 7 §5):** `src/components/ui/Slider.tsx` is a native
  `<input type="range">` inside `ui-field`/`FieldHeader` chrome with a fixed `tabular-nums` readout
  (`aria-hidden`), `aria-valuetext`, disabled state and caller-owned `min`/`max`/`step`. Styled by
  `.ui-slider*` rules in `ui.css` from tokens only (track 6 px border-box, 16 px accent thumb,
  accent-ring focus halo). Exported from the barrel; registered in `MASTER_GUARDRAILS.md` Rule 7,
  `tauri-standards.md` Rule 7 and `ui-standards.md` §4 in the same change.
- **Decision (`Alt+Shift+B` full-brightness bailout):** a window `keydown` listener in `ChartView`
  ignores `defaultPrevented` / repeats, requires `altKey && shiftKey && !ctrlKey && !metaKey` and
  `event.code === "KeyB"`, logs `[chart] brightness bailout — restored 100% from N%` and sets
  `withScheme(scheme, BRIGHTNESS_MAX)`. It avoids MapLibre's arrow / +/− pan-zoom keys, cleans up on
  unmount, and only moves `display` (paint-only effect; no `setStyle`, no `jumpTo`). Documented in
  the Display section hint beside the slider.
- **Decision (adaptive nautical ruler, replacing `ScaleControl`):** MapLibre's nautical
  `ScaleControl` was removed (import, mount and `.maplibregl-ctrl-scale` override). `chartTelemetry.ts`
  gained `METRES_PER_NAUTICAL_MILE = 1852`, `nauticalMilesPerPixel`, `formatNauticalMiles`,
  `nauticalScaleBar` (1-2-5 × 10ⁿ, `null` when unstateable or under `CHART_SCALE_MIN_WIDTH_PX = 48`),
  `CHART_SCALE_MAX_SPAN_RATIO = 0.4` and `CHART_SCALE_SEGMENTS = 4`. `ChartView` renders `.chart-scale`
  as a sibling of the MapLibre container (`aria-hidden`, label + four `.chart-scale__seg` spans),
  measures the span between its left edge and the centered `.chart-hud` capsule with a
  `ResizeObserver` on `.chart-view__map-frame` (plus the map's `move` event for pan/zoom), caps at
  40% of the frame, and writes the bar's `style.inlineSize` plus label `textContent` imperatively in
  a rAF — the accepted inline-style exception for a dynamic bar length (the bar length IS the
  scale, the same latitude MapLibre's control took; recorded in `ui-standards.md` §7.3). When no
  readable bar fits, `data-empty="true"` hides the ruler rather than showing a stub. CSS reads
  `--chart-hud-surface` / `--chart-text` / `--chart-rim` only, alternating `:nth-child(even)` rim
  segments with rim tick dividers, `pointer-events: none`.
- **Decision (rail legibility):** `.setup-drawer__entry` min-block-size 40 px,
  `.setup-drawer__glyph` `var(--text-lg)`, `.setup-drawer__label` `var(--text-sm)` within the 56 px
  rail; no token added.
- **Verification:** `tsc` 0 · `check:tokens` 133/4 · `check:palette` OK (3 schemes, 13 scheme roles
  + 4 fixed tokens, 35–100% dimmer step 5%, 1.04 tier floor) · `check:settings` 6 ·
  `check:telemetry` OK (ruler 10 nm, adaptive ResizeObserver) · CSS brace depth 0 · bundle audit
  clean · `npm run build` 91 modules, 638 ms (`index-Cn01TGTf.css` 109.87 kB;
  `index-CkcX5I4C.js` 1,396.88 kB; docs 40 files / 0.88 MB) · `tauri:dev` smoke: 26 new log lines
  (1,385 → 1,411), 0 ERROR/WARN/map-error/failed/CSP/external, controlled tree stopped afterwards ·
  `ocr delegate preview` 11 reviewable / 14 total, `ocr delegate rule` 2 groups, `ocr review` failed
  with the recorded OpenRouter config error, report
  `tile-sandbox-eval/13-display-scale-delegate-review.md` (P1 slider track/thumb geometry fixed,
  gates re-run green).
- **Scope:** no `src-tauri/`, migration, capability, `AppSettings`, dependency or token change;
  `ChartDisplay` stays in `ChartView`; full-bleed canvas extents deferred to the next phase.
- **Owed:** operator visual/interaction pass (Rule 6) — slider floor 35% never black, Night disabled
  + note, `Alt+Shift+B` with the map focused, rail glyph/label legibility, ruler tracking zoom/pan
  and hiding in narrow frames, Day/Dusk/Night re-theming, no HUD overlap; packaged
  `npm run tauri build` not re-run.

## [2026-12-18] Tile Manager Sandbox — Phase 11: Full-bleed chart, frameless ruler & chart status strip

- **Decision (full-bleed extents, no card cutout):** `.app` is `height: 100%` (html/body/#root are
  100%), `.workspace` drops its centring and `--space-6` padding, `.chart-view` is a `flex: 1 1 auto`
  column with `min-height: 0`, `.chart-view__map-frame` is `position: relative; flex: 1 1 auto;
  min-block-size: 0` (no `overflow: hidden` — the left-edge grip sits on the frame edge), and
  `.chart-view__map` is `position: absolute; inset: 0` with no border, radius or `clamp()` height.
  MapLibre keeps tracking the container through its own ResizeObserver (`trackResize`). The in-flow
  `.chart-view__bar` and `.chart-view__note` are retired; the chart's `Toast` notices overlay the
  frame (`.chart-view__notices`, top-right, shrink-to-fit, `z-index: 100` below the drawer's 500)
  so an appearing warning never resizes the canvas.
- **Decision (frameless nautical ruler):** `.chart-scale` loses its padding, border, radius and
  `--chart-hud-surface` plate; it keeps `--chart-text` ink, `pointer-events: none`, `aria-hidden`
  and the alternating `--chart-rim` / `--chart-hud-surface` tick segments. The distance label is
  bold (`--weight-semibold` = 600) with a scheme-scoped `text-shadow` halo — `--chart-halo-light`
  in Day, `--chart-halo-dark` under `[data-chart-scheme="dusk"]` / `"night"` — so no new token is
  introduced (`check:tokens` stays 133/4).
- **Decision (status bar → chart telemetry strip; Option 1):** the bar shows the chart's **steady**
  telemetry — title · ID · zoom range · tile compression · soundings lamp — as plain text with
  hairline `app__statusbar__divider`s and `tabular-nums` slots, with the warning states (no archive
  / below scale / outside coverage) as `Badge` flags in the left slot. The live Zoom/Lat/Lon/Scale
  readouts stay on the rAF-coalesced HUD capsule (chosen over mirroring them into the strip: no
  second per-frame feed, no duplicated numbers). `Ready.`, the right-side `Theme` stat and the
  `Workspace` mode readout are removed.
- **Decision (status contract):** `StatusState` becomes `{ left, center: StatusMessage | null,

## [2026-12-18] Chrome Consolidation & Setup Audit (Phase 12)
- **Decision:** Retire and delete the top header bar — `MainHeader.tsx` gone, `.app__topbar` /
  `.app__title` / `.app__title-mark` removed from `App.css`, `.app` is `.workspace` + `AppStatusBar`
  only. Its Settings / Documentation / Support / About shortcuts move into a new wired **Workspace**
  section of `SetupDrawer` (`SetupWorkspaceSection.tsx`), reached through explicit props
  (`App.tsx → ChartView → SetupDrawer`: `workspace: { onOpenSettings, onOpenDocs }`) — no context,
  no icon dependency, no data access in the section.
- **Decision (persisted display — Option B):** `AppSettings` gains `chart_scheme`
  (`"day" | "dusk" | "night"`, default `"day"`) and `chart_brightness` (`f64`, default `1.0`).
  Container `#[serde(default)]` already existed, so a legacy `settings.json` deserializes with the
  defaults; `normalized()` rejects an unknown scheme, maps a non-finite brightness to 1.0, clamps to
  `BRIGHTNESS_MIN = 0.35` / `BRIGHTNESS_MAX = 1.0`, locks Night at 1.0, and **derives `theme`** via
  `theme_for_scheme` (day → light, dusk/night → dark). Five new Rust tests
  (`cargo test --lib` **129 → 134**). `src/types.ts` mirrors the fields and
  `DEFAULT_SETTINGS` is Day/Full/light, matching `AppSettings::default()`.
- **Decision (theme integration):** `themeForScheme` in `src/chartPalette.ts` is the one mapping,
  mirrored by Rust `theme_for_scheme`; `App.tsx` owns `ChartDisplay` (persisted), applies
  `applyTheme`, flips the chrome optimistically in the same frame as the chart repaint, and persists
  scheme/brightness through `apply_settings` with a 200 ms trailing debounce for the slider (local
  change applies immediately, one persisted record per settled value, the authoritative reply is
  adopted and may re-clamp). `ChartView` takes `display`, `onDisplayChange`, `onOpenSettings`,
  `onOpenDocs`; its `Alt+Shift+B` bailout calls the prop callback; paint-only/M1 discipline and the
  35% floor + Night lock are unchanged. Dashboard default UI theme is now **light** (Day).
- **Decision:** Settings → Appearance selects the Day/Dusk/Night chart scheme through `RadioGroup`
  (it writes `chart_scheme`; Rust derives `theme` and clamps brightness). The old dark/light switch
  would have been overwritten by the derived `theme`, so it was retired; the standalone `Switch`
  (`SwitchControl` still composes `Toggle`) is documented as unmounted.
- **Decision (Setup audit):** no `SetupModal` exists in this repository or its history — the only
  archived modal is the deleted `SettingsModal.tsx` (superseded by the native Settings panes; left
  archived). The drawer vocabulary becomes **three wired sections** (Display, Charts, Workspace) and
  **two honest stubs** (Depths, Text & Symbols); Vessel Setup is folded into Workspace → Settings →
  Vessel (the record lives in V003); WRT Settings is trimmed (separate testbed).
- **Decision (notices):** the page-level notice stack is retired with the header. Settings failures
  post to the status-bar centre via `postMessage` (unconditional — `postIdle` would skip while a
  surface holds an `active` step), offline preview stays the existing flag + centre message, and
  `openSettings` failures push a persistent danger `Toast` (same contract as `openDocs`).
- **Decision (gates):** `check-chart-telemetry.mjs` asserts the retired header selectors are absent,
  `App.tsx` derives the theme via `themeForScheme` and passes the display state + callbacks to
  `ChartView`, `ChartView` no longer owns display state, and the Workspace section is wired with the
  trimmed WRT / Vessel entries absent. `check-chart-palette.mjs` asserts the `themeForScheme` ↔
  Rust `theme_for_scheme` pair, the clamp constants and the `types.ts` mirror.
- **Delegate review (15):** `ocr delegate preview` → 17 reviewable / 24 total (+614/−310);
  `ocr delegate rule` → two groups (JS/TS · CSS/default); `ocr review --audience agent` failed with
  the recorded environment error (`provider "OpenRouter" is set but not configured in providers
  section`). Host pass fixed P1 nested ternary in the status effect, P1 error hidden by `active`
  tone (now `postMessage`), P2 un-dismissible settings error (now a persistent danger Toast), P3
  dangling documentation references. Accepted-with-reason: StrictMode's dev double-mount log lines
  and the 200 ms trailing persist window on the slider. Report:
  `tile-sandbox-eval/15-chrome-consolidation-delegate-review.md`.
- **Verification:** `tsc` 0 · `check:tokens` 133/4 · `check:palette` OK (13 + 4, theme mirror) ·
  `check:settings` 6 · `check:telemetry` OK · CSS depth 1/2/2 braces balanced · bundle audit clean
  (retired selectors absent, no mis-scoped `.ui-`, `MainHeader` absent from JS) · `npm run build`
  91 modules (`index-CWamiG8a.css` 109.14 kB; `index-w7nybucD.js` 1,400.01 kB; docs 40 files /
  0.88 MB) · `cargo check --all-targets` exit 0, zero warnings · `cargo test --lib` **134 passed,
  0 failed, 2 ignored** · `tauri:dev` controlled smoke **25 new lines (2,055 → 2,080)**, 0
  ERROR/WARN/map-error/failed/CSP/external, controlled tree stopped.

  chart: { flags, stats } }` — `right` removed, `center` nullable (idle = no indicator), and a new
  stable `postChart(telemetry)` action replaces the chart slice unconditionally (not gated on the
  centre tone). A dedicated slice was required because the shell's offline flag and the chart's
  telemetry are two writers — React runs child effects before parent effects, so a shared
  `left`/`right` slot loses the chart's mount-time values to `App`'s effect.
- **Decision (pure composition, gateable):** `chartTelemetry.ts` gained `ChartCoverageState`,
  `coverageNotice` (moved from `ChartView`), and `chartStatusTelemetry(archive, coverage)` returning
  `{ flags: variant: "warning"[], stats: [{ id, label, value, lamp? }] }` in a fixed order
  (`chart-title | chart-id | chart-zoom | chart-tiles | chart-soundings`). `StatusStat` gained
  `lamp?: boolean` for the soundings LED.
- **Decision (archive actions → Charts section):** new `SetupChartsSection.tsx` (mirrors
  `SetupDisplaySection`) renders the archive record rows (Chart / ID / Zoom / Tiles / Data /
  Soundings / Datum / Layers / Palette / Source), the coverage sentence, and the two actions
  (`Return to chart` when coverage is not `in`, `Install` / `Swap chart archive…`). `SetupDrawer`
  takes a `chart: SetupChartArchive` prop and routes the `charts` section (stub removed — four
  stubs remain). `ChartView` still owns `display` and the archive state (M1 untouched).
- **Verification:** `tsc` 0 · `check:tokens` 133/4 · `check:palette` OK (13 scheme roles + 4 fixed)
  · `check:settings` 6 · `check:telemetry` OK · CSS structure depth ≤ 2 (only `@media`/keyframes
  bodies) · bundle audit: retired selectors absent, `.chart-scale` frameless, `.chart-view__map`
  absolute inset 0, dusk/night halo rules emitted, no accidental `.ui-` scoping · `npm run build`
  91 modules (`index-B-wjq3yp.css` 109.55 kB; `index-B_tVXisU.js` 1,398.86 kB; docs 40 files /
  0.88 MB) · `cargo check --all-targets` exit 0 · `tauri:dev` controlled smoke: 26 new log lines
  (1,727 → 1,753), 0 ERROR/WARN/map-error/failed/CSP/external, controlled tree stopped afterwards.
- **Scope:** no `src-tauri/`, migration, capability, `AppSettings`, dependency or token change; no
  live readouts in the strip (priority/eviction deferred); `modes.ts` kept as a fork skeleton with
  a corrected comment.
- **Owed:** operator visual/interaction pass (Rule 6) — edge-to-edge canvas, frameless bold ruler
  legible in Day/Dusk/Night and clearing the HUD/grip, Charts section actions, strip + warning
  badges, no reflow while panning/zooming, narrow-window truncation, `Alt+Shift+B` unaffected;
  packaged `npm run tauri build` not re-run.

## [2026-12-18] Phase 11 visual regression — map container cascade fix + delegate review (14)

- **Decision (cascade-independent map box):** the map container's full-bleed positioning lives on
  `.chart-view__map-frame > .chart-view__map { position: absolute; inset: 0 }` (specificity 0,2,0)
  rather than on `.chart-view__map` alone (0,1,0). `maplibre-gl.css` is imported inside
  `ChartView.tsx` and therefore emitted **after** `App.css` in the bundle; its
  `.maplibregl-map { position: relative }` tied on specificity and won on order, so the container
  stayed in flow over its absolutely-positioned canvas and measured **900×0** — the blank chart in
  the Phase 11 screenshot. `.chart-view__map` keeps `overflow: hidden; background: var(--surface-sunken)`;
  `check-chart-telemetry.mjs` now asserts the compound selector + `inset: 0` and that the single
  class carries no border/radius/`clamp(`. The alternative (`.chart-view__map.maplibregl-map`) would
  have coupled our sheet to a vendor class; the child selector is vendor-agnostic and order-free.
- **Measured, not assumed (Rule 6 native runtime):** temporary in-app diagnostics posted through
  the guarded log bridge (removed before commit) showed before: `frame=900x621 map=900x0
  mapPos=relative mapH=0px`; after: `map=900x621 canvas=1125x776 mapPos=absolute mapH=621.2px`, the
  handle hit-test returning the handle button, drawer rail `56×621`, Charts section `320×621`
  (body rows present), back → rail, Display section `320×621`, map unchanged after the transitions,
  tiles served `z9/87/205` (1,283 B) + backdrop `z4/2/6` (267 B). So the drawer's open/rail/section
  path was sound; the blank canvas was the regression (and the drawer's "not visibly opening"
  reported alongside it is recorded as a symptom of that blank state in report 14).
- **Decision (honest Charts rows):** the carried-over `Data: NOAA ENC (S-57)` and
  `Soundings: metres on SOUNDG.DEPTH` strings were replaced with derived rows — `Type` from
  `archive.tile_type`, `Soundings` = `present (SOUNDG.DEPTH)` / `none recorded` — because the DTO
  records neither a producer nor a sounding unit (delegate P2).
- **Delegate review (14):** `ocr delegate preview` → 10 reviewable / 17 total (+987/−341);
  `ocr delegate rule` → two groups (JS/TS · CSS/default); `ocr review --audience agent` failed with
  the recorded environment error (`provider "OpenRouter" is set but not configured in providers
  section`). Host pass fixed P1 (cascade), P2 (hardcoded claims), P3 (stale `status.tsx` docs);
  accepted-with-reason: `modes.ts` kept as the fork's rail vocabulary (tree-shaken), the drawer
  observation, the pre-existing `chartStyle` attribution string (out of scope), the literal
  `z-index: 100` / `min(420px, …)` on `.chart-view__notices`, StrictMode's double-mount cleanup.
  Report: `tile-sandbox-eval/14-full-bleed-delegate-review.md`.
- **Verification:** `tsc` 0 · `check:tokens` 133/4 · `check:palette` OK (13 + 4) · `check:settings`
  6 · `check:telemetry` OK · CSS structure depth 1/2/2 with braces balanced · bundle audit: compound
  map selector (0,2,0) emitted at 35145 before `.maplibregl-map` (0,1,0) at 37940, retired selectors
  absent, 10 pre-existing descendant `.ui-` pairs · `npm run build` 91 modules
  (`index-CuCpoKtQ.css` 109.59 kB; `index-CCCJ7Iba.js` 1,398.86 kB) · `cargo check --all-targets`
  exit 0 · `tauri:dev` controlled smoke 26 new lines (1,893 → 1,919), 0 ERROR/WARN, theme `light`,
  controlled tree stopped.
- **Commit:** Phase 11 had never been committed separately, so the fix and the phase ship as one
  commit (no fabricated split — `milestone-checkpoint`).

## [2026-12-18] Phase 13 — Light-Mode Grip Contrast + Catalog-First Chart Management v1

- **Decision (13A — grip contrast):** `.ui-btn.context-grip` strengthened in place from existing
  tokens — `background: var(--surface-card)`, `border-color: var(--border-strong)`,
  `box-shadow: var(--shadow-raised)`, hover `var(--accent)` — with no `[data-theme]` branch (the
  light remap does the work). Measured: border 1.20:1 → 2.08:1 against the Day sea `#c9edff`;
  dark canvas/black 1.72/2.03 → 2.36/2.77. `check:telemetry` asserts the declarations and forbids a
  raw colour or a theme branch on the grip.
- **Decision (data model):** **V004** ships `chart_archives` (installed inventory + partial unique
  indexes `chart_archives_one_active` and `chart_archives_one_per_entry`) — the exit for the
  sandbox's gate-scoped `active.json` exception (migrated once, kept as a backup, never written
  again); **V005** ships `chart_catalog` + `chart_catalog_entries`. `kind` is a Rust vocabulary
  (`KNOWN_KINDS`, TS `ChartKind` union, gate agrees) with NO SQL `CHECK`, so adding a kind needs no
  table rebuild. Timestamps are `catalog_issued_epoch_secs` / `installed_epoch_secs` (0 = not
  recorded); age is computed in Rust. Staleness is `chart_stale_after_days` in `AppSettings`
  (0 disables, clamp 0..=3650, default 180).
- **Decision (v1 transport is local):** manifest `source_kind: "local-file"` is the only installable
  source; `"url"` is accepted in the schema as reserved and refused at preview/install with a named
  reason. No HTTP/TLS dependency, no CSP change, no webview fetch (gate forbids `fetch` /
  `XMLHttpRequest` in `src` and `reqwest|ureq|TcpStream` in the new Rust modules). `sha2 = "0.11"`
  added (already in the lockfile via `lopdf`) for SHA-256 verification.
- **Decision (install pipeline):** stage copy → verify size + SHA-256 (absent checksum recorded as
  unverified) → `ChartArchive::open` on the staged copy → one `BEGIN IMMEDIATE` transaction (delete
  previous entry row / clear active / upsert row) + `fs::rename` → commit → retire superseded file.
  `insert_archive_tx` uses `ON CONFLICT(archive_id)` — NOT `INSERT OR REPLACE`, which a test caught
  would silently DELETE a conflicting active row instead of refusing. Multi-install retention:
  activation flips `is_active` only; the orphan sweep compares against every inventory file name.
  Picker installs (`activate_chart_archive`) share the pipeline and activate; catalog installs
  activate only the first entry when no archive is active.
- **Decision (UI):** `ChartCatalogModal` (`Modal size="lg"`, backdrop z-index 8000 > drawer 500)
  opened from `SetupDrawer` → Charts; filters (Region / Scale band `Combobox`, Install status
  `RadioGroup`, "In current map view" capture, "Stale only"), multi-select + "Select all shown",
  explicit Review → dry-run summary, installed list with `Use`. Facts are plain text; `Badge` only
  for `Stale` / `Update available` / `Not installable`; `Spinner` never `Progress`; no timer.
  `Modal` / `Checkbox` / `Combobox` / `Spinner` leave the unmounted list; Settings → Appearance
  edits the staleness threshold.
- **Decision (reservations):** `CHART_STYLE_SLOTS` + `CHART_STYLE_SLOT_ORDER` in `chartStyle.ts`
  (`underlay-raster`, `chart-base`, `overlay-radar`, `overlay-vectors`); `buildChartStyle` composes
  its layer groups through the slot order with no behaviour change.
- **Delegate review (16):** `ocr delegate preview` → 28 reviewable / 31 total (+4807/−553);
  `ocr delegate rule` → 3 groups (package.json · JS/TS · Rust/CSS/SQL); `ocr review --audience
  agent` failed with the recorded OpenRouter provider error. Host pass fixed P2 dead re-export in
  `chart.ts`, P2 non-atomic catalog read (now one deferred read transaction), P3 stale
  `SetupChartsSection` header comment, P3 trailing-garbage numeric parse in the staleness field.
  Report: `tile-sandbox-eval/16-chart-catalog-delegate-review.md`.
- **Verification:** `tsc` 0 · `check:tokens` 133/4 · `check:palette` OK · `check:settings` 6 ·
  `check:telemetry` OK · `check:catalog` OK · CSS depth 1/2/2 balanced · bundle audit (92 modules,
  CSS 110.17 kB, JS 1,419.79 kB; grip tokens + `chart-catalog__*` selectors emitted; no mis-scoped
  `.ui-`; 5 commands present) · `cargo check --all-targets` 0 warnings · `cargo test --lib`
  **157 passed, 0 failed, 2 ignored** (was 134) · `tauri:dev` controlled smoke **27 new log lines
  (2,129 → 2,156)**: V004/V005 applied (schema 5), legacy `active.json` migrated, active archive
  loaded, tiles served, 0 ERROR/WARN; tree stopped.

## [2026-12-18] Symbol-Pack Demand Audit — Gulf of America (LA/TX)

- **Decision (measure before drawing):** before any sprite is authored, measure the chart's real
  symbol demand.  Eight public-domain NOAA ENC cells were staged (gitignored under
  `tile-sandbox-eval/scratch/enc/`): `US5MSYBA`, `US5HOUCH`, `US5CRPBB` (harbour, band 5),
  `US4TX1MK`, `US4TX1MM` (approach, band 4), `US3LA1BC`, `US3LA1CD`, `US3TX1DC` (coastal/offshore,
  band 3).  New `scripts/chart-pipeline/audit-symbol-demand.mjs` reads them with GDAL 3.12.1
  (`ogrinfo -so -al` per cell; 35 symbol-bearing S-57 classes dumped as GeoJSONSeq and parsed in
  Node): **8 cells · 7,723 features · 82 S-57 layers**.
- **Decision (manifest contract):** `src/assets/symbols/symbol-manifest.json` — `schema_version: 1`,
  `pack_id: routepro-gulf-symbols`, `pack_version: 1`, `reference_zoom: 14`, sample-cell provenance
  (cell, usage band, extent, feature/layer counts), and one row per candidate with the required
  fields `symbol_id`, `tier`, `pivot`, `tile_hit_count`, `status` plus `label`, `family`,
  `feature_count`, `s57`.  Tier 1 = primary navigation/safety, tier 2 = secondary operational,
  tier 3 = reserve (pruned).  Pivot is `[0.5, 0.5]` (normalized centre anchor).  `tile_hit_count`
  is the distinct z14 Web-Mercator tiles whose cell intersects a mapped feature's bounding box
  (point features count their single tile), deduplicated across cells — the method is written into
  the manifest (`tile_hit_method`).  Every feature in a symbol-bearing layer maps to exactly one
  candidate; unmapped ⇒ audit exits 1 (this run: **0 unmapped**).
- **Decision (pruning):** `status` is `core` when `tile_hit_count > 0`, else `pruned_zero_hit` or
  `pruned_out_of_region` for ice/polar candidates.  Pruned rows stay in the manifest so a re-audit
  can flip them; the full IHO catalogue is not imported.  Result: **81 candidates → 52 core icons**
  (tier 1: 30, tier 2: 22 — inside the 30–60 target), 24 `pruned_zero_hit`, 5 `pruned_out_of_region`.
  Cardinal buoyage (`BOYCAR`, `BCNCAR`) and ice/polar (`BOYICE`, `ICEARE`, `SEAICE`, `ICEBRG`,
  `OBSTRN CATOBS=8`) measured zero; zero-hit in-family variants (preferred-channel-to-port
  buoy/beacon, generic lateral fallbacks, safe-water/isolated-danger beacons, wreck without CATWRK,
  tanker anchorage, rig/FPSO, drying rock, other-colour light, diffuser/crib/ground-tackle, mooring
  generic) are recorded as pruned.  Highest demand by z14 tiles: `pipeline_active` 3,493 / 665,
  `safety_fairway` 2,416 / 51, `pipeline_disused` 2,010 / 805, `restricted_area` 971 / 7,
  `anchorage_area` 418 / 16, `obstruction_generic` 280 / 381, `platform_production` 131 / 154,
  `wreck_dangerous` 91 / 114, `obstruction_wellhead` 65 / 66.  NOAA uses undocumented CATSPM codes
  53/55/56 (private lighted buoys, aquaculture marks, artificial reef); mapped to
  `special_mark_general` and kept raw in the attribute histogram.
- **Decision (gate):** `npm run check:symbols` (`scripts/check-symbol-manifest.mjs`) validates the
  manifest shape, unique snake_case ids, pivot bounds, status ⇔ hit/tier consistency, the `counts`
  block, and the 30–60 core-icon target.
- **Evidence:** `tile-sandbox-eval/17-symbol-demand-audit.md`; `tile-sandbox-eval/README.md` §11;
  gitignored `tile-sandbox-eval/scratch/symbol-audit/audit-report.json` (full per-cell/attribute
  histograms).  No Tauri, Rust, UI or style code changed — sprite drawing, converter whitelist
  extension and `chartStyle.ts` sprite wiring are named next steps.

## [2026-12-18] Symbol Sprite Pack Tier 1 — Runtime Atlas, Chart Symbol Roles & Converter Whitelist

- **Decision (sprite delivery):** sprites are authored **original SVG sources** (24×24, one per
  `symbol_id` in `src/assets/symbols/svg/`) and **rasterized in-process** by the new
  `src/chartSymbols.ts` (Vite `?raw` glob → token fill → 2D canvas at 48 px → `map.addImage(id,
  imageData, { pixelRatio: 2 })`), re-registered after every `setStyle` (removes-then-adds; waits for
  `style.load`) and keyed by a palette fingerprint.  Rejected: a static PNG sheet over a new protocol
  route — it would need a rasterizer dependency (no SVG rasterizer exists in the tree) and a Rust
  command, and a baked sheet cannot follow the Day/Dusk/Night dimmer.
- **Decision (colour source):** every SVG names `--chart-*` roles only plus the `--chart-halo`
  pseudo-token (resolved through `haloFor(palette)`), so the sprite is painted from the same
  resolved `ChartPalette` as the style layers — one palette, no drift; no literal colour in any SVG
  (the gate fails one).  Four roles added (`--chart-symbol-port` S-52 buoyage green,
  `--chart-symbol-starboard` CHRED, `--chart-symbol-special` CHYLW, `--chart-area` S-52 magenta) in
  the day/dusk/night theme blocks + docs mirror, dimmed by `resolvePalette` and floored at 1.5:1.
- **Decision (style):** `chartStyle.ts` gains `routeAreaLayers(palette)` (pipeline active/disused/
  overhead, pipeline area, fairway, anchorage) and `symbolMarkLayers()` — one `chartSymbolLayer` per
  authored sprite (30), filtered on the S-57 code the audit mapped, `icon-anchor: "center"` (the
  `[0.5, 0.5]` pivot), `icon-allow-overlap` + `icon-ignore-placement` so a charted aid is never
  collided away.  Pruned codes keep the existing circle mark (its filter now excludes the codes a
  sprite covers) — no layer invents an icon for a zero-hit combination.
- **Decision (converter normalisation):** S-57 code attributes are list-typed and GDAL's
  GeoPackage driver stores them as JSON strings (`COLOUR = [ "1" ]`), which a MapLibre expression
  cannot compare.  `projectionFor()` therefore projects any layer whose selected attributes contain
  a `String(JSON)` field through the SQLite dialect: `CAST(json_extract(attr,'$[0]') AS INTEGER) AS
  attr`, with `-mapFieldType String=Integer` so a NULL-first column stays an Integer in every cell
  (the dialect otherwise infers String and an append fails on type disagreement).  Measured across
  the staged LA/TX cells — list attributes are String(JSON), CATLAM/BOYSHP/BCNSHP/CATWRK/CATOBS/
  CATMOR/TOPSHP/CATRTB/CATTSS/CATPLE/SCAMIN are Integer.  Absent codes stay NULL (never a
  fabricated 0).
- **Decision (whitelist alignment):** WHITELIST 14 → 30 layers (adds TSEZNE, FAIRWY, ACHARE, RESARE,
  PIPARE, PIPSOL, PIPOHD, BOYISD, BOYSPP, OFSPLF, MORFAC, PILPNT, DAYMAR, TOPMAR, RTPBCN, FOGSIG)
  with the audit's attributes; z10 for route/area context, z11 for point marks (z9 base/z13
  soundings unchanged).
- **Decision (gate):** `check:symbols` now also enforces sprite-manifest parity (core-only, tier/
  pivot/file agreement, orphan SVGs), tier-1 completeness (hard fail; tier-2 owed is counted and
  reported), SVG palette-only tokens + no colour literals, `chartStyle.ts` `icon:` ↔ sprite parity
  and `icon-anchor: center`, and manifest↔converter layer/attribute coverage.
- **Measured:** converter smoke LA/TX (`US5HOUCH,US4TX1MK`): 27 layers tiled, 0 clip notices,
  795,873 B, decoded `pipsol STATUS:4`, `fairwy RESTRN:21 TRAFIC:4`; Santa Barbara re-convert
  (`US5CA1LC,US4CA1ER`) → `validate-archive.mjs` PASSED.  `tauri:dev` controlled smoke: 24 new log
  lines including `30 symbol image(s) registered at 24px ×2`, 0 ERROR/WARN (a stale dev tree from
  10:00 held `os error 32` and was stopped first).
- **Next (named):** Tier-2 sprites (22) + remaining families (special marks, rocks, TSS, safety/
  restricted areas, daymark, topmark, racon, fog signal, pilot, mooring, wreck mast/remains,
  obstruction snag/fish haven) and their style layers → 52/52; `ocr delegate` review report; operator
  visual pass; `npm run tauri build`.


## [2026-12-19] Tier-2 Symbol Pack (52/52) and Multi-Cell Archive Validator
- **Decision:** Finish the authored sprite pack at **52/52** by drawing the 22 Tier-2 SVG symbols
  (`src/assets/symbols/svg/*.svg`, 24×24, `--chart-*` tokens + `--chart-halo` only), adding them to
  `sprite-manifest.json` (`total 52`, `tier_1 30`, `tier_2 22`) and giving each an S-57-filtered
  symbol layer in `chartStyle.ts` (27 new layers — `boyspp` + `bcnsp` pairs for the four special
  marks, `tsslpt`/`tsezne` for the lane, CATWRK/CATOBS/WATLEV/CATMOR/CATREA filters; 57 symbol
  layers total). The base circles now exclude symbolised codes (`uwtroc` WATLEV 3/5, `obstrn`
  CATOBS 1/2/5/6/7) and the `bcnsp` circle is removed because the general special-mark sprite
  covers every remaining code.
- **Decision:** `npm run check:symbols` now requires a sprite for **every** core symbol (tier 1 and
  tier 2) and reports `sprites 52 (tier 1 30/30, tier 2 22/22)`; the converter whitelist needed no
  change because its coverage loop already checked all 52 core rows.
- **Decision:** Extend `validate-archive.mjs` for multi-cell archives without weakening checks: the
  seam check finds the **tightest containing pair** (a harbour cell inside an approach cell) instead
  of comparing the smallest and largest cells globally, and the mid-zoom tile probe tries the
  metadata centre plus **every source cell centre** (the bounding-box centre of eight Gulf cells is
  open water). The Santa Barbara pair still PASSES unchanged.
- **Decision:** Build the LA/TX scratch archive from the eight staged cells as the Tier-2 smoke:
  `chart-la-tx.pmtiles` — 30 layers, 9,017 features, 8,283,333 bytes, 0 clip warnings; the archive
  gate PASSED (5/5 soundings, zero duplicate overlap signatures over US5HOUCH).
- **Verification:** `npx tsc --noEmit` exit 0; `check:tokens` 145/4; `check:palette` OK (17+4);
  `check:settings` 6; `check:telemetry` OK; `check:symbols` OK 52/52 (57 layers); `check:catalog`
  OK; `npm run build` exit 0 (145 modules, CSS 110.51 kB, JS 1,472.35 kB); `cargo check
  --all-targets` exit 0 zero warnings; `cargo test --lib` 167 passed / 0 failed / 2 ignored;
  `tauri:dev` smoke 45 log lines incl. `52 symbol image(s) registered at 24px ×2`, V006 applied
  (schema version 6), 0 ERROR/WARN; `ocr review --audience agent` failed with the recorded
  OpenRouter provider error; self-review clean. Not run: `npm run tauri build`; operator visual
  pass owed.


## [2026-12-19] Multi-Source Chart Catalog, NOAA ENC Adapter and V006
- **Decision:** V006 rebuilds the catalog as multi-source — `chart_catalog_sources` (one meta row
  per adapter), `chart_catalog_entries` keyed `(source_id, entry_id)` with US state codes,
  adapter `source_revision`, update date, status and `payload_form`, `chart_archives.source_revision`
  and `chart_bundles` — and migrates V005 rows to `source_id = 'local-file'` / `pmtiles` so
  installed archives keep joining on `catalog_entry_id`. V004/V005 are untouched (Rule 11).
- **Decision:** Adapter seam in `chart_source.rs` (`ChartSourceAdapter`, `SOURCE_ADAPTERS`,
  capabilities, `source_support`, NOAA host allowlist, strict date/URL helpers) with `local-file`
  and `noaa-enc` registered; `kind` stays the chart-content vocabulary (`s57-pmtiles`) and
  `payload_form` (`pmtiles` | `s57-enc-zip`) is the orthogonal container vocabulary.
- **Decision:** `chart_source_noaa.rs` parses `ENCProdCat.xml` (legacy `EncProductCatalog`, measured
  10.5 MB / 7,238 cells) purely with `quick-xml`: Active cells only (Cancelled skipped + counted),
  bounds from `<cov>` vertices, region codes + state codes + revision `edtn.updn`, band from the
  cell-name third character, `zipfile_size` as the stated source size, and **no fabricated
  checksum** (NOAA publishes none). The zip URL must be https on a NOAA host and exactly
  `/ENCs/<name>.zip`. One bad Active record refuses the whole import.
- **Decision:** `chart_download.rs` is the single network module (`reqwest` 0.13 blocking +
  `native-tls`, limited redirects, allowlist checked before and on the final URL, hard response
  ceiling). The webview stays offline: **no CSP change** (`connect-src ipc: http://ipc.localhost`),
  and `check:catalog` fails if an https origin is opened or `reqwest` appears outside
  `chart_download.rs`.
- **Decision:** `refresh_chart_catalog_source(source_id)` is the only trigger for a catalog fetch —
  explicit, one-shot, in `spawn_blocking`, replacing only that source's rows in one transaction.
  No timer, no background loop. `source_supported`/`source_reason` let the UI state honestly that
  NOAA payload download is not enabled in this checkpoint.
- **Verification:** `npx tsc --noEmit` exit 0; `check:catalog` OK; `check:symbols` 52/52;
  `cargo check --all-targets` exit 0 zero warnings; `cargo test --lib` **167 passed, 0 failed,
  2 ignored**; `npm run build` exit 0 (145 modules, CSS 110.51 kB, JS 1,472.35 kB); `tauri:dev`
  smoke 45 lines incl. V006 applied (schema 6) and 52 symbol images, 0 ERROR/WARN. Not verified
  live: the **Check NOAA ENC catalog…** click-through (no input automation); recorded as owed.


## [2026-12-19] NOAA Downloader, Progress/ETA/Cancel, Overwrite Semantics and Conversion Receipt
- **Decision:** Payload acquisition streams in `chart_download.rs` (`download_to_file`: 64 KiB
  chunks, SHA-256 while writing, catalog-stated size vs `Content-Length` and received bytes, refusal
  of an oversize body, partial-file removal on failure/cancel). `EtaState` is a pure EWMA that
  returns `eta_seconds: None` until two throughput samples span ≥1 s; unknown totals keep
  `total_bytes`/`bytes_remaining`/`eta_seconds` null. `CancelFlag` + `ChartJobs` registry (validated
  ids, duplicate refusal, reuse after finish) back `cancel_chart_install`.
- **Decision:** `chart:download-progress` carries `bytes_downloaded`, `total_bytes`,
  `bytes_remaining`, `eta_seconds`, `bytes_per_second`, `phase`, `entry_id`, index/count and
  `job_id`; the modal binds the native `<Progress>` only inside the measured
  `phase === "download" && total !== null && total > 0` branch, shows `Spinner` + bytes otherwise,
  formats ETA with `formatEtaSeconds` (`null` → "estimating…"), and disables Close/dismiss while a
  job runs.
- **Decision:** `acquire_enc_bundle` downloads to `.staging`, verifies, extracts safely (`zip` crate
  `deflate`; only `ENC_ROOT/<CELL>/…`, rejects traversal/backslash/symlink/oversize), then replaces
  `sources/noaa/<CELL>/<revision>/` with the extracted bundle + `bundle.zip` and records
  `chart_bundles`. `resolve_converted_archive` reads `<charts>/converted/<entry_key>.{json,pmtiles}`,
  validates the receipt (`schema_version 1`, entry, cell, revision, archive sha/bytes) and re-hashes
  the archive. Missing receipt → `pending_conversion`, never a fake install.
- **Decision:** Selecting any installable row is install-or-overwrite: the dry-run reports
  `overwrites` with `reason` (`update` | `reinstall`), `download_count`, `conversion_pending`;
  `already_installed` is retired. The install reuses `commit_staged` (one `BEGIN IMMEDIATE`
  transaction, row + rename, superseded file retired after commit, failure leaves the existing
  archive intact) and records `source_revision` + `overwrote`.
- **Decision:** Conversion stays out of the binary (no `std::process::Command` in chart modules —
  gate). `convert-enc.mjs` accepts `--bundle <extracted dir>` (`findCellFileIn`),
  `--entry-id`, `--revision`, `--receipt-out` and writes the receipt JSON (sha256 + bytes + cells).
  CSP stays IPC-only; `reqwest` lives only in `chart_download.rs`; `check:catalog` enforces all of
  it (7 commands, progress fields, Progress guard, overwrite/pending fields, receipt flags, zip
  dep).
- **Verification:** `npx tsc --noEmit` exit 0; `check:catalog` OK; `check:tokens` 145/4;
  `check:palette` OK; `check:settings` 6; `check:telemetry` OK; `check:symbols` 52/52; `npm run
  build` exit 0 (145 modules, CSS 110.67 kB, JS 1,476.90 kB); `cargo check --all-targets` exit 0
  zero warnings; `cargo test --lib` **175 passed, 0 failed, 2 ignored**; converter receipt smoke on
  the staged US5HOUCH bundle → 16 layers, 925 features, 155,101 bytes + valid receipt; `tauri:dev`
  controlled smoke 44 log lines (schema version 6, 52 symbol images), 0 ERROR/WARN. Not verified
  live: click-through of NOAA refresh / Download / Cancel (no input automation); `npm run tauri
  build`; docs-site update.


## [2026-12-19] Catalog Source Merge And Map Init/Style-Load Fix
- **Decision:** `chart_catalog::build_view` merges every registered adapter from `SOURCE_ADAPTERS`
  into `view.sources` (adapter order, then any stored rows with unknown adapters), so
  `noaa-enc` is listed with `refreshable: true` and `entry_count: 0` before its first catalog
  fetch — an unfetched source is never hidden behind the absence of a `chart_catalog_sources` row.
  The modal's header renders `Check {display_name} catalog…` from that merged list and labels an
  unfetched source "not fetched yet".
- **Decision:** Root-caused the duplicate `routepro-tile://` / `MapLibre map created` log lines as
  React StrictMode's dev-only double-invoked mount effects (last map is removed by cleanup); made
  `registerChartProtocol` idempotent (one log line). Fixed the real defect behind the MapLibre
  style-diff warning: the style effect now skips the redundant empty rebuild (creation style is
  recorded in `appliedRef`) and defers any real `setStyle` until `style.load` when the current
  style is still loading, removing the listener if the effect re-runs.
- **Verification:** `npx tsc --noEmit` exit 0; `npm run check:catalog` OK (includes SOURCE_ADAPTERS /
  registered_sources / refreshable-source render checks); `cargo check --all-targets` exit 0 zero
  warnings; `cargo test --lib` see progress record; check:tokens 145/4; check:palette OK;
  check:settings 6; check:telemetry OK; check:symbols 52/52.
- **Recorded pitfall:** `memory-bank/mistakes.md` §25.

## [2026-12-19] NOAA ENC Coverage Defects Are Per-Cell Skips
- **Decision:** `chart_source_noaa::parse_catalog` no longer aborts the import when an Active cell's
  `<cov>` polygon is missing, non-finite, empty or outside the world (live catalog cell
  `US1GLBCR`); the cell is logged and counted in `skipped_no_coverage`, and the rest of the catalog
  imports. XML/header/host/name/URL/duplicate errors remain all-or-nothing, and a catalog with no
  usable Active cells still refuses with a named reason.
- **Rationale:** one malformed coverage record in NOAA's public feed must not block every other
  cell; the operator sees how many cells were skipped in the refresh log and the UI metadata stays
  honest (no clamped/invented bounds).
- **Verification:** `cargo test --lib` 176 passed / 0 failed / 2 ignored (out-of-range + missing-cov
  cells beside a valid cell); `cargo check --all-targets` exit 0 zero warnings;
  `npm run check:catalog` OK. Recorded in `mistakes.md` §26.

## [2026-12-19] Combobox Polish, NOAA Bundle README Allowlist & Install Feedback Sync
- **Decision:** `.ui-combobox__list` uses the opaque `--surface-raised` token (Day light / Dusk and
  Night dark) with `z-index: 600`, and `.ui-combobox:focus-within` lifts the open field to 500;
  `--surface-overlay` (the modal scrim) is never a listbox surface. `Combobox` suppresses the
  trailing click that re-opened the list after a pointer commit, restores focus/selection to the
  field in the next frame, supports hover-synced active options, and keeps Escape/outside-click
  closing.
- **Decision:** `extract_bundle` allowlists exactly `ENC_ROOT/README.TXT` (case-insensitive,
  normalized file path, no `..`/`.`/backslash/symlink, 64 KiB cap) beside the cell artifacts, which
  stay strictly inside `ENC_ROOT/<CELL>/`; all other roots and traversal attempts are refused.
- **Decision:** `ChartCatalogModal` only shows the success notice and clears selection/plan when
  `installed.length > 0`; a zero-install run posts an explicit warning (failed/cancelled/pending/
  skipped counts), keeps selection/plan on failure or cancel for retry, and clears only the plan
  when a bundle downloaded (pending conversion). A successful install or activation calls
  `onArchivesChanged`, which makes `ChartView` re-read `getChartStatus()` so installed archives and
  the active chart stay in sync.
- **Verification:** `npx tsc --noEmit` exit 0; `npm run check:catalog` OK (incl. Combobox surface
  and close-path checks); `check:tokens` 145/4; `check:palette` OK; `cargo check --all-targets`
  exit 0 zero warnings; `cargo test --lib` **177 passed, 0 failed, 2 ignored** (new README allowlist
  + traversal/oversize test). Recorded in `mistakes.md` §27.

## [2026-12-19] NOAA Bundle-Root .txt Files Are Skipped, Not Allowlisted by Name
- **Decision:** `extract_bundle` replaces the exact `ENC_ROOT/README.TXT` allowlist with a rule:
  regular files at exact depth 2 under `ENC_ROOT/` with a case-insensitive `.txt` extension are
  logged at debug and skipped without extraction; traversal, backslashes, symlinks, directories,
  nested/other root files and non-`.txt` root files remain refused. Cell extraction stays strictly
  `ENC_ROOT/<CELL>/…` and `<CELL>.000` is still required.
- **Verification:** `cargo check --all-targets` exit 0 zero warnings; `cargo test --lib` **177
  passed, 0 failed, 2 ignored** (README.TXT + USERAGREEMENT.TXT skipped, nested/`foo.exe`/root/
  traversal refused); `npm run check:catalog` OK. Recorded in `mistakes.md` §28.

## [2026-12-19] NOAA Bundle-Root Skip Rule Includes CATALOG.031
- **Decision:** `extract_bundle` broadens the depth-2 bundle-root metadata skip rule from `.txt`
  only to `.txt` (case-insensitive) or `CATALOG.031` (case-insensitive).  Root metadata files are
  logged and skipped without extraction; `ENC_ROOT/<CELL>/CATALOG.031` still extracts, and
  traversal/backslash/symlink/directory/depth-1/nested-foreign-root entries remain refused.
- **Verification:** `cargo check --all-targets` exit 0 zero warnings; `cargo test --lib` **177
  passed, 0 failed, 2 ignored** (README.TXT, USERAGREEMENT.TXT and CATALOG.031 skipped at the
  bundle root; nested/root/foo.exe/traversal refused); `npm run check:catalog` OK. Recorded in
  `mistakes.md` §29.

## [2026-12-19] Backend-Driven ENC Conversion with a Live Log Modal
- **Decision:** `chart_convert.rs` orchestrates the existing pipeline converter
  (`scripts/chart-pipeline/convert-enc.mjs`) as a Node child process with an explicit argv (script,
  `--cells`, `--bundle`, `--out`, `--name`, `--entry-id`, `--revision`, `--receipt-out`,
  `--scratch`) — never a shell — and is the only `chart*.rs` file the gate lets construct a
  `Command`.  The converter script still owns all conversion arithmetic (Rule 12).
- **Decision:** Two job-scoped commands — `convert_chart_bundles(entryIds, jobId)` and
  `cancel_chart_conversion(jobId)` — share the download `ChartJobs` registry (`CancelFlag`), and
  emit `chart:conversion-progress` events (`starting`/`stdout`/`stderr`/`exit`/`receipt`/`done`/
  `failed`/`cancelled`, with `job_id` on every record) from a `spawn_blocking` task.
- **Decision:** The receipt gate is the only success path: `run_conversion` clears any previous
  converted artifact, then `verify_converted` → `chart_acquire::resolve_converted_archive` must
  match the requested entry, cell, revision and archive SHA-256/size before `Converted` is
  reported; `install_chart_catalog_entries` still re-validates the receipt + `.pmtiles` when
  installing, so "Install converted" cannot bypass it.
- **Decision:** `chart_conversion_auto` in `AppSettings` (default `false` — manual, visible log
  during bring-up) is mirrored in `src/types.ts` and toggled in Settings → Appearance; when on,
  the catalog modal opens the conversion dialog right after a bundle download.
- **Decision:** `ChartConversionModal` (a stacked `Modal`; the catalog passes `inert`) renders a
  `Progress` bound to finished-entry counts (measured), the rolling stdout/stderr log, Cancel,
  the exact converted/failed/cancelled summary, and enables **Install converted** only when the
  outcome has verified entries and no failure/cancellation, then calls `onInstalled` so
  `ChartCatalogModal` reloads and `ChartView` re-reads its chart status.
- **Verification:** `npx tsc --noEmit` exit 0; `npm run check:catalog` OK (9 commands, conversion
  runner contract, no shell, modal wiring, no polling, style class); `check:telemetry` OK;
  `check:tokens` 145/4; `check:palette` OK; `check:settings` 6; `check:symbols` 52/52;
  `cargo check --all-targets` exit 0 zero warnings; `cargo test --lib` **182 passed, 0 failed,
  2 ignored** (job-scoped event/cancel test, explicit-argv test, receipt-gate test, target test,
  settings default test).  Recorded in `mistakes.md` §30.


## [2026-12-19] Viewport-Driven Chart Auto-Switching (Step 1, Single Active Archive)
- **Decision:** the MapLibre model stays single-active-archive (one source, one style); the view
  never loads two archives at once.  `src/chartViewSwitch.ts` adds the pure decision
  `pickChartForView(archives, center, zoom, viewport)`:
  - a candidate must fit the zoom band (`zoom >= min_zoom && zoom <= max_zoom`);
  - archives that **contain the centre** win over archives that merely intersect the viewport;
  - among covering archives the **smallest extent** (cos-latitude-weighted area = highest scale)
    wins; equal areas keep the currently active archive, then the archive id (deterministic, no
    oscillation);
  - only when nothing covers the centre does the viewport fallback apply, and it picks the archive
    covering the **largest share of the viewport** (a small chart clipping a corner must not take
    over the screen).
- **Decision:** `ChartView` subscribes `moveend` + `zoomend` with a 350 ms debounce and, when the
  pick differs from the active archive, calls the same guarded `activateInstalledChart` the
  catalog's `Use` uses — the backend remains the single owner of the active archive.
- **Decision:** two guard refs stop it fighting the operator: `programmaticMoveRef` is set before
  the `jumpTo` of an explicit activation and before `returnToChart`'s `fitBounds`, and the
  evaluator consumes it to ignore exactly that one `moveend`; `autoSwitchTargetRef` holds the
  in-flight target so no second request stacks, makes the style effect keep the operator's camera
  when the switch lands (an auto-switch does not yank the view to the archive centre — manual `Use`
  still frames the chart), and is cleared on any archive change or failure so a missed broadcast
  cannot disable the feature.
- **Decision:** `scripts/check-chart-view.mjs` (`npm run check:view`) imports the TS module through
  Node type stripping and asserts the unit cases (single match, out-of-bounds, zoom mismatch,
  overlapping-band tie-break, viewport fallback, empty list) plus the `ChartView` wiring;
  `check:catalog` also requires the module import and the debounced listeners.
- **Verification:** `npx tsc --noEmit` exit 0; `npm run check:catalog` OK; `npm run check:view` OK
  (19 unit checks); `check:telemetry` OK; `check:tokens` 145/4; `check:palette` OK;
  `check:settings` 6; `check:symbols` 52/52; `cargo check --all-targets` exit 0 zero warnings;
  `cargo test --lib` **182 passed, 0 failed, 2 ignored**.

## [2026-12-20] Catalog Installed Clarity + Single Stale Definition (Phase 0, Sense→Decide→Apply)

- **Standing priority (recorded, no code impact):** this chart stack is a **display backdrop for a
  voyage-planning module**.  Proper visual/graphical display takes precedence over interactive
  features (object inspection, popovers, click-through) whenever the two compete; no later phase may
  trade chart display fidelity for an interaction affordance.
- **Decision (one staleness definition):** `chart_catalog.rs` owns `stale_state(age_days,
  threshold_days)` — age-only (catalog issue date older than the threshold), `0` disables, `None`
  never stale, strict `>` boundary — beside `install_state_for` (checksum/revision drift →
  `update-available`).  `build_view` uses it for `stale_only` and publishes `stale: bool` on
  `ChartCatalogEntryInfo` (mirrored in `src/types.ts`); the TypeScript `isEntryStale` predicate was
  removed so the UI renders the Rust fact instead of a second definition.
- **Decision (installed-row linkage):** `ChartCoverage` gains `catalog_entry_id` and
  `source_revision` (both already on `chart_archives`, `V006`); `status()` copies them from the
  inventory row.  The Installed archives list joins `catalog_entry_id` to the current catalog view
  for `age_days` / `stale` / `install_state`; a direct file install (`catalog_entry_id == ""`) says
  "installed from a file — no catalog entry, so no catalog age or update check", and a linked entry
  outside the current (possibly filtered) view says the age/update check is not stated — never a
  fabricated staleness.
- **Decision (scan cue + copy):** `Installed` is a bold accent-text cue (`chart-catalog__installed`,
  `--weight-bold` + `--accent-bright`, token-only; dark blue in the light theme) with the install
  date, shown for any entry with an installed archive (`installed_archive_id != null`, so an
  installed chart with an update still reads as installed).  `Bundle downloaded` is demoted off the
  scan line once an installed archive exists.  Copy separates the two warnings: `Stale` = catalog
  issue date older than N days (age only, not a newer-edition check); `Update available` = published
  checksum or revision differs from the installed archive.
- **Gate:** `scripts/check-chart-catalog.mjs` §4b asserts the single `stale_state` definition (and
  the absence of the old inline comparison), the `ChartCoverage`/`ChartCatalogEntryInfo` mirrors,
  the `chart-catalog__installed` class tokens, the removed TS predicate, and the copy needles.
- **Verification:** `cargo test --lib` **187 passed, 0 failed, 2 ignored** (including
  `stale_state_is_age_only_and_bounded`; run with an isolated `CARGO_TARGET_DIR` because the running
  dev app holds `src-tauri/target` — os error 32; the temp target dir was removed); `npx tsc
  --noEmit` exit 0; `npm run check:catalog` OK; `npm run check:telemetry` OK; `npm run check:view`
  OK (19 unit checks); `npm run build` OK; `git diff --check` clean.  Owed (Rule 6): interactive
  visual pass of the catalog dialog in Day and Dusk/Night — no browser harness was used.

## [2026-12-20] Phase 1 Read-Only Spike — Multi-Source Measurements and Constraints

- **Decision (evidence before architecture):** the Phase 1 spike ran read-only against the installed
  LA archives — A = US4LA1FB approach (`chart-b9ec5248d9fbcf8b.pmtiles`, 394,310 B, bounds
  −93.6…−93.3), B = US5LCHEA harbour nested inside A (`chart-66820e6e3c5363d6.pmtiles`, 27,688 B),
  C = US4LA1FC adjacent across the −93.3 edge (351,390 B).  No app change was made; the probe and
  spike scripts ran from `%TEMP%` and the temp target dir was removed.
- **Measured — reader memory:** `cargo`-linked `PmTilesReader` probe (private commit, median of 5
  fresh processes): baseline 638,976 B; **four readers concurrently +131,072 B**; two readers
  (A + B) +86,016 B; an 8.28 MB / 44,012-entry scratch archive +249,856 B; 40 extra tile reads
  after open added nothing (`NoCache`: root directory + header + `File` handle resident, leaf dirs
  read per lookup and freed).  Planning number: ≤ 0.25 MB per open reader.
- **Measured — style + duplication:** `@maplibre/maplibre-gl-style-spec` `validateStyleMin`:
  two-source style with **source-scoped layer ids** (`chart:<id>:<layer>`) → 0 errors; reusing the
  current `chartStyle.ts` layer ids across sources → **6 duplicate-layer-id errors** (depare,
  fairway, lights, soundg, boylat-port-can, soundg-label) — source-scoped ids are mandatory before
  multi-source rendering.  Overlap pair: exact duplicate signatures 1 (z13) / 9 (z14) / 45 (z15,
  mostly `depare`, ≈ 14–16% of signatures) but thematic overdraw is larger (+89% tile bytes at
  z15 over the overlap, ~245 vs 137 sounding marks) and nested archives double-request every
  overlap tile.  Adjacent pair: **0 cross-archive duplicate signatures** at z13–z15, only seam
  tiles (9/17/33) requested twice.
- **Decision (recommendations carried forward):** max open-reader **LRU = 4** (active + ≤2 peers +
  headroom; measured +131 KB), optional MapLibre `maxTileCacheSize: 512`,
  `maxTileCacheZoomLevels: 4`, `cancelPendingTileRequestsWhileZooming: true`; **do not enable
  multi-source for nested/overlapping archives** — fix nesting at conversion time by grouping cells
  into one archive (existing `precedenceMask` clip) or add per-cell footprints to metadata for
  Decide suppression; adjacency is safe to render together.
- **Verification:** all numbers measured in the read-only spike; no repo files changed; working
  tree clean.  Layer-level drift read-back and the multi-source step remain owed (see Phase 2 seam
  below).

## [2026-12-20] Phase 2 Architectural Seam — Sense / Decide / Apply Extraction

- **Decision (seam):** `chartViewState.ts` (Sense, pure), `chartDisplayPlan.ts` (Decide + Diff,
  pure) and `chartDisplayApply.ts` (Apply, thin side-effect layer) replace the inline logic in
  `ChartView.tsx`; the map's style mutations live only in `applyDisplayPlan`/`readAppliedDisplay`
  and the pure modules import no MapLibre value, DOM, clock, logging, timers or `localeCompare`.
- **Decision (planKey is structural only):** archive / backdrop / sorted coverage ids / scheme /
  metadata-driven layer bands — never brightness (paint-only), timestamps, reason strings, notices
  or the switch/scale-lock intent.  `diffDisplayPlan` maps archive/backdrop/coverage → `archive`,
  scheme → `scheme`, key/source drift → `reconcile`, brightness alone → `paintOnly`.
- **Decision (tie-break determinism):** `chartViewSwitch.ts` tie-break uses code-unit
  `compareArchiveId` instead of `localeCompare` — locale-dependent ordering is not deterministic
  across hosts.
- **Decision (metadata-driven floors):** `vector_layer_zoom` from `chart.rs` (metadata
  `minzoom`/`maxzoom`, clamped to the archive range, header fallback, never 0) feeds `layerBands`
  and `zoomBandFor` — no hardcoded 11/14 floors in the plan.
- **Still owed (non-blocking review notes):** (1) `readAppliedDisplay` measures source ids, the
  chart/backdrop archive ids and the coverage archive ids, **not individual layer ids** — a
  manually mutated layer without a source change is not detected as drift; layer-level drift
  read-back is deferred to the multi-source phase; (2) `planFor` / `displayInput` are component
  closures deliberately excluded from the effects' dependency lists (the existing `ChartView`
  pattern) — revisit when the effects move into a hook/module.
- **Verification:** `cargo test --lib` 188 passed / 0 failed / 2 ignored; `npx tsc --noEmit` 0;
  `check:display` 178; `check:view` 19; `check:catalog`/`check:telemetry`/`check:palette`/
  `check:symbols`/`check:tokens` OK; `npm run build` OK; `git diff --check` clean.

## [2026-12-20] Scale Lock Semantics (Session-Scoped, Non-Clamping, Display-First)

- **Decision:** Scale Lock is **session-scoped** state held by `ChartView` and expressed through
  `DisplayIntent` (`scaleLockEnabled` / `lockedArchiveId` / `lockedZoomBand`); it is deliberately
  **not persisted** in `AppSettings` (Rule 11 preferences stay for durable settings) and never
  clamps, nudges or intercepts the camera — pan, zoom, overzoom and underzoom stay free.  A
  `Toggle` in the Charts section turns it on/off; its steady copy states the band and "pan and zoom
  stay free" as plain text (no `Badge` for steady facts).
- **Decision:** the lock band comes from `zoomBandFor(archive)` — the envelope of the
  metadata-driven `layerBands` (`vector_layer_zoom`, clamped to the archive range, header
  fallback), never a hardcoded pair.  An explicit `Use`/install re-locks to the newly displayed
  chart's band; no chart (or no band) releases/refuses the lock honestly.
- **Decision:** `planDisplay` reports an out-of-band view through `scaleLockViolationFor` →
  `chart-scale-lock` **warning** notice (`Outside scale lock`, "…pan and zoom stay free" /
  "the chart is overzoomed past zN"; the live zoom value is omitted so panning outside the band
  does not re-render per frame).  `decideSwitch` returns `blockedBy: "scale-lock"` with precedence
  programmatic move → `pinned` → `scale-lock` → `auto-switch-disabled` → `in-flight`: the lock
  suppresses only the viewport auto-switch while on, never the operator's own camera moves.
- **Verification:** `check:display` **228 checks** (boundary inclusivity, below/above violation,
  notice copy/order, precedence, planKey exclusion, metadata-driven lock band, no view mutation,
  camera never clamped); `check:telemetry` requires the toggle copy; `cargo test --lib` 188
  passed / 0 failed / 2 ignored; `npx tsc --noEmit` 0; `check:view` 19; `check:catalog` OK;
  `npm run build` OK; `git diff --check` clean.  Owed (Rule 6): operator visual/interaction pass
  of the toggle and warning in `npm run tauri:dev`.

## [2026-12-20] Conversion Watchdog, Tree Teardown and Dual Progress (commit `f1775f4`)

- **Decision (heartbeat, not polling):** the modal never polls (`check:catalog` forbids
  `setInterval`/`setTimeout`).  `chart_convert.rs` emits a 1 s `heartbeat` event with per-cell
  `elapsed_secs` and `idle_secs` (from `cell_started: Instant` and `last_output: Instant`, the
  latter reset on every stdout/stderr line), mirrored on `ChartConversionProgress` in
  `src/types.ts`; the UI's active-chart elapsed/quiet cue is driven by those events.
- **Decision (non-fatal stall warning):** `STALL_IDLE = 60 s`; a pure
  `watchdog_action(elapsed, idle, stall_reported, timeout)` returns one `stall` warning per idle
  streak (output clears the streak) — the warning is logged as `[stall] …` and shown as a
  dismissible `Converter quiet` Toast; Cancel stays active throughout.  **Live verification
  (operator run):** the warning surfaced for `US1GLBCF` at **5:32 elapsed** while the converter
  was quiet — non-fatal, Cancel remained available.
- **Decision (optional safety timeout):** disabled by default; enabled only by a positive
  `TMT_CONVERT_TIMEOUT_SECS` (`parse_timeout_override` pure, malformed values warn and stay
  off).  On expiry: `timeout` event with a structured reason, process-tree teardown, `failed`
  event and `ConversionRunResult::Failed(reason)` — the batch never hangs the modal.
- **Decision (clean teardown):** `terminate_child` ends the converter **process tree** on Windows
  with `taskkill /PID <pid> /T /F` by explicit argv (never a shell), then kill/reap; cancellation
  and timeout sweep every `.staging/convert-<job>-*` folder for that run
  (`cleanup_job_staging`) without touching another job's staging — all removals recorded.
- **Decision (dual progress UI):** `chartPipeline.ts` owns the pure maths —
  `pipelineBatchIds`, `pipelineBatchProgress` (completed + failed + cancelled over the batch
  total, deduped), `formatElapsedSeconds`, `pipelinePhaseLabel`, `activePipelineCue`;
  `ChartPipelineModal` renders the approved `Progress` bar (measured counts only; the gate
  forbids fabricated ETA/percent) and an Active chart card (title, phase, elapsed, quiet/heartbeat
  cue).  `cancelledRef` is separate from `failedRef` so cancellation counts honestly; dismissal
  is locked only while `working` (unlocked on completion, error/retry and cancellation).
- **Verification:** `cargo test --lib` 192 passed / 0 failed / 2 ignored; `npx tsc --noEmit` 0;
  `check:display` 228; `check:view` 19; `check:catalog` OK (21 planner/copy checks);
  `check:telemetry` OK; `npm run build` OK; `git diff --check` clean.

## [2026-12-20] 4-Reader LRU Cache and MapLibre Tile Budget (commit `3f470ad`)

- **Decision (bounded open readers):** `ChartStore` keeps at most `OPEN_READER_CAPACITY = 4` open
  `PmTilesReader` handles (the Phase 1 spike budget: four readers ≈ +131 KB private commit).
  `OpenReaderLru` orders `entries[0]` as LRU → end as MRU; `get` promotes a hit; `insert`
  replaces an existing id and evicts the LRU entry on capacity pressure (logged); an evicted
  handle closes with its last in-flight `Arc` clone (snapshots, not locks).  The single
  `readers: RwLock<ReaderState { active_id, readers }>` holds the active id and the cache, so the
  active archive is one of the four slots.
- **Decision (no stale handles):** activation reuses the cached reader only after
  `cached_reader` verifies the on-disk file still exists and matches its recorded byte size (a
  vanished/resized file invalidates the handle and forces a reopen); `commit_staged` invalidates
  both the superseded archive id and the id being reloaded before reopening/publishing, so an
  overwrite/reinstall can never serve a stale `PmTilesReader`; `invalidate_reader` clears
  `active_id` when it named the invalidated reader.
- **Decision (MapLibre cache budget):** the map instance applies `maxTileCacheSize: 512`,
  `maxTileCacheZoomLevels: 4` and `cancelPendingTileRequestsWhileZooming: true` via
  `ChartView` constants (`MAX_TILE_CACHE_SIZE`, `MAX_TILE_CACHE_ZOOM_LEVELS`) — rationale: two
  sources × ~20 visible tiles × 4 zoom levels ≈ 160 live tiles, 512 leaves pan headroom and drops
  queued stale-zoom requests.  No style/paint/apply path changes and no multi-source composition;
  `check:display` pins the budget constants and options.
- **Verification:** `cargo test --lib` **198 passed / 0 failed / 2 ignored** (six new tests: hit
  promotion, capacity-4 eviction order, invalidate/reload, store-level 4-reader bound + cache-hit
  reuse, vanished-file invalidation, reinstall replacement); `npx tsc --noEmit` 0;
  `check:display` 228; `check:view` 19; `check:catalog` OK; `check:telemetry` OK; `check:palette`
  OK; `check:symbols` 52/52; `check:tokens` 145/4; `npm run build` OK; `git diff --check` clean.
- **Live smoke after restart (operator):** smooth scale switching and greater detail revealed
  when zooming over overlapping charts at different scales.

## [2026-12-20] Deferred — Band-1 Overview Cell CPU Pressure

- **Observation:** converting band-1 overview cells (`US1GLBCF` / companion Gulf cell) pegs
  `ogr2ogr.exe` at ~80% CPU with high swap pressure; the conversion is slow but the watchdog
  surfaces the quiet state rather than hanging the modal (see `f1775f4`, `US1GLBCF` at 5:32).
- **Decision (defer):** not fixed in this checkpoint; no `convert-enc.mjs` algorithm changes.
  Investigate separately with a standalone `convert-enc.mjs` timing probe, a staging-growth
  check, and an optional batch exclusion for band-1 overview cells.
- **Verification:** recorded from the operator live run; the via-pipeline watchdog behaviour is
  covered by the `f1775f4` gates, the CPU/swap cost itself is unmeasured in this repo (owed).

## [2026-12-21] Slice 1 — MLT chart store: header tile type, V009 band, OpenWaters adapter, band policy

- **Decision:** `chart.rs` accepts `TileType::Mlt` (0x06) alongside `TileType::Mvt`; `tile_type`
  is derived from the archive **header** (`"mvt"` / `"mlt"`), never from metadata — the pre-baked
  OpenWaters archives declare `format: "pbf"` while the header says MLT, and the mismatch is
  logged once (the header wins). `has_soundings` is also true for a `soundings` layer (the
  tile57 source-layer name; NOAA-en converted archives keep `soundg.DEPTH`).
- **Rationale:** every OpenWaters `.pmtiles` was refused at open ("serves MVT only"); MapLibre
  6.22 decodes MLT when the vector source states `encoding: "mlt"`, so the backend must admit the
  archive before the front end can name the encoding. `pmtiles 0.28.1` already carries
  `TileType::Mlt` and its `application/vnd.maplibre-vector-tile` content type — no crate change.
- **Decision:** **V009** (`V009__chart_store_band.sql`) adds `chart_archives.band TEXT NOT NULL
  DEFAULT ''` (registered in `MIGRATIONS` in the same change; V001–V008 untouched). The band
  policy itself is a Rust `const` (`chart_band::BAND_POLICY`: overview 5–8 … berthing 16–18, with
  priority 0…5), **not** a SQLite table.
- **Rationale:** the catalog is replaced wholesale on every refresh, so the installed chart keeps
  its own copy of the band; the policy is six rows of S-52-derived guidance that is never user
  data, and a seeded-but-never-written table would be a second place to look for something that is
  code. A fork that needs per-install tuning adds V010 with the table and swaps one lookup.
- **Decision:** `chart_band::effective_min_zoom` raises a header floor **only when the header
  stated none** (`if header_min != 0 { return header_min; }`), and never above the archive's own
  ceiling; `normalise_band` folds the OpenWaters `harbor` onto the NOAA `harbour` spelling.
- **Rationale:** every pre-baked archive declares `min_zoom = 0`, so without a floor all bands fit
  every zoom and the coarsest chart can win; a converted NOAA archive already declares 9 and must
  keep its exact behaviour. One vocabulary keeps the catalog facets and the policy in step.
- **Decision:** new `openwaters-enc` adapter (`chart_openwaters.rs` + `OpenWatersAdapter` in
  `SOURCE_ADAPTERS`, `SOURCE_KINDS` 3 → 4) reads the STAC chain
  `catalog.json → links[rel=child] → collection → links[rel=items] → items.json`, refuses any URL
  off `tiles.openwaters.io` (links, payload hrefs and redirects), requires a 64-hex
  `file:checksum` and a non-zero `file:size` (a cell failing either is skipped and counted), and
  caches the verified payload at `sources/openwaters/<cell>/<revision>/<cell>.pmtiles` — the
  exact five-component shape `chart_pipeline::guarded_bundle_dir` accepts.
- **Rationale:** the payload is a finished, immutable `.pmtiles`, so the existing
  acquire → verify → stage → commit path installs it with **no** conversion boundary and **no** new
  IPC command, capability or table. The remote `items.json` is untrusted input; the host allowlist
  and the checksum requirement are what make it safe to follow. No new schema: the existing
  `chart_bundles` row is the provenance record for the cached payload.
- **Decision:** `chart_download.rs` is parameterised (`enforce_url(hosts, …)`,
  `fetch_text_capped_for(…, accept)`, `download_to_file_for(…)`); the NOAA wrappers stay verbatim.
  The User-Agent is `routepro-tile-sandbox/<ver> (<contact>)` with the contact resolved from
  `TMT_HTTP_CONTACT`, else `TMT_SUPPORT_EMAIL`, else `https://github.com/adulavitz/routepro`; a
  non-2xx failure quotes up to 200 characters of the response body on one line.
- **Rationale:** `tiles.openwaters.io` answers `HTTP 403 browser_user_agent_without_browser_headers`
  without a project-identifying agent, and a bare "HTTP 403" hides the server's own reason. The
  fallback keeps a personal address out of the binary while still satisfying the host.
- **Decision:** the inventory prefers the **catalog entry's title** over the archive's embedded
  name, and `ChartCoverage` publishes `band`, `band_priority` (from the policy) and the effective
  `min_zoom`; `pickChartForView` ranks by `band_priority` before comparing extents (`null` ranks
  below every band, so unbanded archives keep the old ordering).
- **Rationale:** every OpenWaters archive calls itself `"chartplotter"`; and with `min_zoom = 0`
  the extent-only tie-break let a harbour cell win at coastal zooms. The policy is owned by Rust
  and mirrored as one number — no second band table in TypeScript.
- **Verification:** `cargo test --lib` **234 passed, 0 failed, 2 ignored** (20 new tests: 6 band
  policy, 10 OpenWaters catalog/URL/path, the MLT-archive open + the replaced refusal test, 3
  download/UA/host); `cargo check --all-targets` **0 warnings**; `npx tsc --noEmit` 0;
  `check:catalog` OK (V009 registered, `chart_openwaters.rs` under the no-network-crate scan, band
  mirrors pinned); `check:display` OK (228); `check:telemetry` OK; `check:view` OK (**25** unit
  checks, up from 19 — band priority); `npm run build` OK (9.6 s); `git diff --check` clean.
  Owed: `npm run tauri:dev` smoke on `US3LA1CD` / `US4LA1EO`, and Slice 2 (`encoding: "mlt"` and
  the MLT layer group — an MLT archive still renders an empty style until then).

## [2026-12-21] Slice 2 — MLT style adapter, `pick_areas` exclusion, click-to-inspect

- **Diagnosis first (measured, not assumed).** The 3 installed OpenWaters cells were NOT blocked:
  the log shows `style built for archive ce8ebfcff713f2be (day)` four times and **zero**
  `served its first tile` lines for those archive ids. `chartStyle.ts::chartSourceAndLayers`
  builds S-57 acronym layers (`depare`, `soundg`, `lights` …) and filters them against
  `archive.vector_layers`; an MLT archive carries `areas / area_patterns / lines / point_symbols /
  soundings / text / pick_areas`, so the filtered list was **empty** — and MapLibre never loads a
  source no layer references. Hence coverage outlines and tile borders only. Second, by design:
  `effective_min_zoom` raises an MLT archive's `0` floor to its band's floor (approach 12,
  harbour 14), so at z9–z11 `zoomFitsArchive` is false and auto-switch keeps the MVT chart;
  manual `Use` still activates it (that path has no zoom gate), which is how the 10:49:31
  `auto-switched to archive ce8ebfcff713f2be` line happened. Neither is an activation bug.
- **Decision:** `chartMltStyle.mltChartLayers(archive, palette)` is a separate layer group chosen by
  `archive.tile_type === "mlt"`, filtered by `archive.vector_layers`: `areas` (land vs water by
  `class`), `area_patterns`, `lines`, `point_symbols`, `soundings`; **`pick_areas` is never drawn**
  (a hit-target duplicate of `areas`) and **`text` is deferred** to the glyph slice. Paint order is
  every fill, then linework, then points. Colour comes from the existing `ChartPalette` roles only.
- **Rationale:** the tile57 source-layer vocabulary is not the S-57 acronym one; a second layer
  group is the smallest honest change and leaves the converted-NOAA path untouched (Rule 12).
- **Decision:** `chartMltStyle.vectorSourceEncoding(archive)` returns `{ encoding: "mlt" }` for an
  MLT archive and `{}` otherwise; `chartStyle.ts` spreads it onto the `chart` **and** backdrop
  sources, and never contains a literal `encoding: "mlt"` (pinned by `check:view`).
- **Rationale:** the encoding is a property of the archive's header (`tile_type`), not of the
  build: a global `encoding` would blank the MVT backdrop and every converted NOAA chart. MapLibre
  6.22 decodes MLT only with it set; the `routepro-tile://` protocol — like pmtiles — carries no
  encoding in its TileJSON.
- **Decision:** `src/chartInspect.ts` is the pure click→rows helper: chart source only,
  `INSPECT_EXCLUDED_SOURCE_LAYERS = ["pick_areas"]`, dedupe on (source-layer, class, geometry),
  `s57` parsed defensively (a JSON **string**; an unparsable bag is kept verbatim, never thrown),
  capped at `MAX_INSPECT_ROWS = 40`, and `inspectAt` reports the dropped-hit count. `ChartView`
  queries on **click only** (`map.on("click")`, `map.off("click")` in the effect cleanup — no
  pointermove query, so the HUD rAF path stays the only per-pointer work).
- **Rationale:** the spike measured `pick_areas` duplicating `areas` on every click; dedupe and a
  cap keep the panel readable at low zoom, and quoting the dropped count keeps the filter honest
  (Rule 8) rather than silently hiding hits. The click result is cleared when the active archive
  changes (a swap makes the rows stale) and kept across scheme/brightness changes.
- **Decision:** `ChartFeatureInspector.tsx` composes `Card` / `CardHeader` / `CardBody` / `Button`
  and the `ui-defrow` / `ui-scroll` / `ui-hint` / `ui-mono` primitives; read-only facts are plain
  text with hairline dividers (no `Badge` — `ui-standards.md` §7); it is a `region`, not a modal,
  so the operator keeps panning; `Esc` closes it and focus returns to the previously focused
  element. It is a sibling of the MapLibre container (`.chart-inspect`, bottom-right, z-index 120),
  layout geometry only, every value a token. `pick_areas`/`text` are not in the panel.
- **Rationale:** an inspector is telemetry output for a map gesture, not a form; a modal would
  block the map and a popover needs a trigger control that does not exist. Native `<details>`
  carries the S-57 bag without adding a component.
- **Decision:** the catalog list now shows the ENC cell id as plain metadata text
  (`cellIdLabel(entry.entry_id)` — `openwaters-enc:US4LA1FK` → `US4LA1FK`).
- **Rationale:** with three bands of one cell family installed the region/title alone does not
  identify a cell; the id is already in the record, so no schema or IPC change.
- **Deferred (named):** `text` symbol rendering (Slice 3, embedded Noto Sans 0–255), the
  `color_token` → `--chart-*` role table (Slice 3), per-layer `minzoom` staggering inside the MLT
  group, the Tile57 JSON style knobs (deliberately NOT in SQLite — any future style variant is a
  preset feeding the one `mltChartLayers` builder), and `zoomBandFor` reading a band zoom pair.
- **Verification:** `npx tsc --noEmit` 0; `check:view` **72** unit checks (was 25 — MLT encoding,
  layer group, order, exclusion, dedupe, s57 parse, cap, click-only wiring); `check:display` 228;
  `check:telemetry`, `check:catalog`, `check:palette`, `check:tokens` (145/4), `check:symbols` OK;
  `npm run build` exit 0 (15 s, 151 modules); `git diff --check` clean; App.css brace-balanced with
  the new block at depth 0. **`cargo test --lib` / `cargo check --all-targets` were not re-run** —
  `tauri dev` (PID 26720) holds the build directory (measured: the command blocks on the file lock
  and was killed at 25 s) and **no `.rs` file changed in this slice**; Slice 1's last measurement
  stands at 234 passed / 0 failed / 2 ignored and 0 warnings.
  Owed: the `tauri:dev` visual smoke (MLT activates and paints, click shows rows without
  `pick_areas`, bands take turns on zoom, an MVT chart is unchanged).

## [2026-12-21] Slice 2 polish + open code review (display title, band grace, conversion state)

- **Symptom:** the status bar read `Chart chartplotter` for an installed OpenWaters cell.  **Cause:**
  the strip is fed by `chartStatusTelemetry(status.active, …)`, and `status.active` is the
  `ChartArchiveInfo` of the open file, whose `title` is the archive's own metadata `name` — every
  pre-baked archive calls itself `"chartplotter"`.  The catalog title was already stored in
  `chart_archives.title` (Slice 1) but only `ChartCoverage.title` carried it.
- **Decision:** `chart_store::display_title(row_title, info)` — the inventory row's title wins when
  it records one — applied in `status()` (the active record) and in `activate_installed_inner` /
  `commit_staged` (the records the activate commands return), so the status bar, the drawer, the
  map's accessible name and the install log all agree.  `ChartArchiveInfo.title` documents the rule;
  the archive's own metadata name is still what `ChartArchive::open` reports.
- **Rationale:** one rule in the one place that owns the inventory, instead of a TS join in every
  consumer.  A directly picked file has no catalog title and keeps the file's own name (honest).
- **Decision:** `chart_band::BAND_FLOOR_GRACE = 1`: `effective_min_zoom` and `offer_zoom_range`
  subtract one zoom from a band's `min_zoom`, **only** in the `header_min == 0` branch that already
  existed.  Approach 11–13, harbour 13–16, coastal 9–11, berthing 15–18, general 7–10,
  overview 4–8.
- **Rationale:** a whole-cell view of an approach cell lands at z11–12 on a 1200 px canvas, so a
  hard floor of 12 engaged the chart only when it filled the screen edge to edge; one step lets the
  band take over with a margin.  `if header_min != 0 { return header_min; }` is untouched — every
  converted NOAA chart keeps its declared floor exactly (pinned by
  `the_grace_is_exactly_one_zoom_and_never_reaches_a_declared_floor`).  Where two bands overlap by
  the grace zoom, the higher band priority wins (`pickChartForView`), so a more detailed band takes
  the boundary — checked at z11 and z13 in `check:view`.  `offer_zoom_range` carries the same grace
  so the catalog line and the coverage row agree.
- **Review fix — conversion state (real bug).** `chart_catalog::build_view` derived
  `conversion_state` from `is_remote` alone and `plan_install` from `is_remote || receipt`, so every
  OpenWaters cell (remote, `payload_form = "pmtiles"`) reported **`conversion_state: "pending"`**,
  the dry-run summary counted `install_count: 0` + one `conversion_pending` entry, and the modal
  offered a conversion hint that can never complete.  The install itself worked because
  `install_catalog_entries` does not gate on the pending list — the summary the operator reads
  before clicking Install was wrong.  Fix: conversion is required only for
  `payload_form == "s57-enc-zip"`; new test
  `an_openwaters_pmtiles_entry_downloads_and_installs_with_no_conversion_step` pins plan + view.
- **Review fix — unbounded error body (real, low).** `chart_download` read a failing response with
  `response.text()`, so a hostile or misconfigured server could turn an HTTP error into an
  unbounded allocation; `read_error_body` now caps the read at `BODY_READ_LIMIT_BYTES` (4 KiB) and
  records a read failure instead of swallowing it.
- **Review fix — dead code.** `chartInspect::droppedInspectHits` had no caller (`inspectAt` carries
  the count); removed.
- **Reviewed and left as-is:** no `noaa-enc` special-casing in the catalog view/plan paths (only in
  tests); `chart_convert::conversion_target` already refuses a non-S57 entry with a named reason;
  `chart_bundles` reuse for the cached payload passes `guarded_bundle_dir`; Windows locking order in
  `commit_staged` (invalidate reader → rename inside the transaction → retire after commit) is the
  reviewed-safe sequence and is covered by the reinstall test; V001–V008 untouched.
- **Follow-ups (not fixed, named):** the payload cache under `sources/openwaters/<cell>/<oldrev>/`
  is only reclaimed by the pipeline flush, not on an overwrite; a directly picked MLT file still
  shows the archive's own `"chartplotter"` name (catalog installs are unaffected — `coverage.name`
  could become the fallback title); the `format "pbf"` warning repeats once per open.
- **Verification:** `cargo test --lib` **236 passed, 0 failed, 2 ignored**; `cargo check
  --all-targets` **0 warnings**; `npx tsc --noEmit` 0; `check:view` **75** checks; `check:display`
  228; `check:telemetry` / `check:catalog` OK; `npm run build` exit 0 (154 modules);
  `git diff --check` clean.  Note: the live `tauri dev` session was stopped to release the build-dir
  lock (`os error 32` on `tauri.conf.json`/resources) and must be restarted for the visual pass.

## [2026-12-21] Slice 3 — measured color_token map, width/dash, embedded-glyph text and soundings

- **Measured first** (read-only audit over the installed OpenWaters MLT archives `11e3ea2269e704ed`
  US4LA1FL, `311f5f6571999838` US4LA1FK, `ce8ebfcff713f2be` US5FOCCA — 64,502 features, 3,151 tiles,
  0 decode failures): 13 distinct `color_token` values (lines CSTLN/CHBLK/LANDF/CHGRD/CHMGD/DEPCN/
  TRFCD/CHGRF; areas LANDA/DEPVS/DEPIT/CHBRN/DEPMS; text CHBLK/CHMGD), one `halo_color_token`
  (CHWHT, text), `dash` a **string** (`"solid"` 22,768 / `"dashed"` 9,210), `width_px` a number
  0.907–6.047, `font_size_px` 10/12, `halo_width` 1, `depth` a number on all 1,290 soundings, and
  **0 text labels with a code point > U+00FF** (1,614 labels).  `point_symbols`, `soundings` and
  `area_patterns` carry no `color_token` at all.
- **Decision:** `src/chartColorTokens.ts` maps every measured token to the palette role `theme.css`
  already names for it (`--chart-water` DEPVS, `--chart-water-mid` DEPMS, `--chart-land` LANDA,
  `--chart-land-edge` CSTLN, `--chart-contour` DEPCN, `--chart-text` CHBLK …) plus the four roles
  the token sheet names that this sample did not use (CHRED/CHYLW/CHGRN/MARBL).  `lineDashFor`,
  `clampLineWidth`, `layerFallbackRole`, `tokenColorPairs`.  **No raw hex anywhere** — the tokens
  resolve to `--chart-*` roles only.
- **Decision:** the layers paint `["match", ["get","color_token"], …tokens…, palette[fallback]]`, the
  default being the layer-type role, so an unmeasured token still paints; the click-to-inspect path
  (the only place a token is actually observed) reports an unknown token once through an INJECTED
  `logWarn` (`reportUnknownColorTokens`) — `chartColorTokens` stays import-free so the gate script
  can load it in plain Node.
- **Decision:** `lines` is split into `mlt-lines-solid` / `mlt-lines-dashed` on `dash`
  (`line-dasharray` is a data-CONSTANT paint property) and both carry a data-driven, clamped
  `width_px`; `areas` is one opaque layer coloured by token (S-52 fills are specified values — an
  alpha would blend them into unnamed colours); `text` renders `["get","text"]` with
  `font_size_px`, a `color_token` colour and a `halo_color_token` halo (`halo_width` clamped);
  `soundings` keeps its dot and adds `["to-string",["get","depth"]]` behind
  `["==",["typeof",["get","depth"]],"number"]` so a missing/null depth prints nothing; `pick_areas`
  is still never drawn.
- **Decision:** the font stack name moved to `src/chartFonts.ts` (`CHART_FONT_STACK`), re-exported
  by `chartStyle.ts`; both styles import it and the gate-loaded modules stay free of `logging`
  (which pulls `./ipc`, unloadable in plain Node).  `mltChartStyle`'s runtime imports are
  extension-qualified (`.ts`) per the `chartDisplayPlan.ts` convention.
- **Decision:** `chart_glyphs.rs::glyphs` records the FIRST unheld range with one `log::warn!`
  (`OUT_OF_RANGE_LOGGED` AtomicBool) and still answers empty bytes — the measured labels are all
  inside U+0000–U+00FF, so a future blank label has a record instead of silence (Rule 8).
- **Rationale:** the spike proved the tokens exist but published no style schema; the installed
  cells are the only honest source.  Mapping onto existing roles keeps Rule 7 (one token sheet, no
  second palette) and the Dusk/Night remap comes free.  Tile57 JSON knobs stay out of SQLite —
  `mltChartLayers` is the single builder any future preset would feed.
- **Verification:** `cargo test --lib` **237 passed, 0 failed, 2 ignored**; `cargo check
  --all-targets` **0 warnings**; `npx tsc --noEmit` 0; `check:view` **125** checks (token table,
  expressions, dash split, width clamp, one-shot warn); `check:display` 228; `check:telemetry`,
  `check:catalog`, `check:palette`, `check:tokens` 145/4, `check:symbols` OK; `npm run build` exit
  0 (156 modules, JS 1,527.95 kB); `git diff --check` clean.  (The live `tauri dev` session was
  stopped again to release the build-dir lock — restart for the visual pass.)
- **Follow-ups:** `halign`/`valign` → `text-anchor` mapping on `text`; `symbol_name` (63 distinct
  tile57 ids) has no sprite pack — point symbols stay circles; `point_symbols.scale` unused;
  `area_patterns.pattern_name` not rendered as a pattern.

## [2026-12-21] Slice 3 polish — chart text layout, brightness paint latch, review pass

- **Measured text layout** (same audit, extended): `halign` string — center 858 / left 476 / right
  280; `valign` string — middle 1,051 / bottom 496 / top 67; `loff` string, 6 distinct values
  (`-1,1`, `1,1`, `2,0`, `0,-1`, `1,0`, `0,1`); `font_weight` "bold" 140; `tgrp` number, 7
  distinct.  Both `text-anchor` and `text-offset` are **data-driven** in MapLibre 6.22.
- **Decision:** `chartMltStyle` gains `textAnchorFor` + `textAnchorExpression` (a two-level `match`
  on `valign` then `halign` → the eight compass anchors, default `"center"`),
  `parseLabelOffset` (exactly two finite numbers, clamped to `MLT_LABEL_OFFSET_BOUND` 5 em, else
  `[0, 0]`) + `textOffsetExpression` (a `match` over the six measured `loff` strings → `["literal",
  [x, y]]`, default `[0, 0]`), and `mlt-text` gets `text-line-height: 1.1`, `text-padding: 2`,
  `text-allow-overlap: false`, `text-ignore-placement: false`.
- **Rationale:** the previous layer had no anchor/offset and forced every label to draw — multi-line
  aid names (LIGHTS, BRIDGE) collapsed into one block over the sounding numerals.  Declutter now
  owns placement and `mlt-soundings-label` sits EARLIER in the stack, so a SOUNDG numeral is placed
  first and wins the collision.
- **Decision:** the brightness paint effect in `ChartView` is a rAF LATCH (`paintFrameRef`), not a
  per-change effect: the first change of a frame schedules one `requestAnimationFrame`, further
  changes in the same frame see the latch, and the frame reads `displayRef.current` /
  `statusRef.current` — one `planFor` + `applyDisplayPlan` per frame instead of one synchronous
  plan+diff per change plus one in the frame.  Deps are `[display.brightness, display.scheme]`; the
  pending frame is cancelled in the map teardown; the `idle` deferral stays latched
  (`paintIdleRef`); `Alt+Shift+B` is untouched (gate-pinned).
- **Rationale:** a slider drag fires a change per pointer move and the old effect cancelled and
  re-scheduled its frame on every one, so the paint could starve until the pointer stopped; the
  synchronous `planFor` in the effect body was the "unnecessary derived recomputation".
- **Review pass (31 files):** no stray artifacts (untracked set is the 8 intended new sources);
  no dead references (`MLT_LAND_CLASSES`, `MLT_DEFERRED_SOURCE_LAYERS`, `droppedInspectHits` are
  gone); IPC mirrors aligned (`band: String` ↔ `band: string`, `band_priority: Option<u8>` ↔
  `number | null`, `tile_type`, `ChartSourceId`); V001–V008 untouched; no lock inversion between
  the DB mutex and the reader RwLock (`status()` lists rows then snapshots; `commit_staged` takes
  the reader lock only after the transaction); the bounded error-body read, host allowlist, size +
  SHA-256 verification and `safe_relative_path`/`guarded_bundle_dir` checks all hold.
- **Verification:** `cargo test --lib` **237 passed, 0 failed, 2 ignored**; `cargo check
  --all-targets` **0 warnings**; `npx tsc --noEmit` 0; `check:view` **152** checks (was 125);
  `check:display` 228; `check:palette`, `check:tokens` 145/4, `check:symbols`, `check:telemetry`,
  `check:catalog` OK; `npm run build` exit 0 (156 modules, JS 1,529.01 kB); `git diff --check` clean.
  The dev session was stopped for the Cargo gates — restart it for the visual pass.
- **Tomorrow (starting goal):** visual re-check in `tauri:dev` of LIGHTS text spacing (anchor /
  offset / declutter) and the brightness-slider feel, then the next visual-fidelity slice:
  Tile57 `symbol_name` sprite pack (63 ids) · `point_symbols.scale` · `area_patterns.pattern_name`
  · payload-cache cleanup on overwrite (`sources/openwaters/<cell>/<oldrev>/`) · directly-picked
  MLT title fallback (`coverage.name` as the display title when the catalog has none).

## [2026-12-21] Slice 4 — point_symbols onto the existing sprite atlas (and the yellow-square fix)

- **Measured first:** `point_symbols` carries `<S57_CLASS><variant>` `symbol_name` values (63) whose
  variant lives in the `s57` **JSON string** (`CATLAM`, `BCNSHP`, `BOYSHP`, `COLOUR`, `CATWRK`,
  `CATOBS`, `CATSPM`, `CATMOR`, `CATOFP`) — a MapLibre expression cannot read it.  Joining each
  name's measured attribute values against the existing MVT `symbolMarkLayers` rules (with a
  missing-attribute bucket) gives **22 names → one sprite for every feature** (794 features) and
  **six names mixed inside one id** (394) that stay on the neutral dot.  `point_symbols.scale` is a
  constant (0.0283 on all 16,585 features), never a size.
- **Decision:** `chartMltSymbols.ts` (pure, gate-loadable) owns the table, `splitSymbolNames`
  (comma-joined `SAFCON01,SAFCON68`), `spriteForPointSymbol`, the suppressed list and the three
  expressions.  `mlt-point-symbols` becomes the circle (dot for unmapped) plus
  `mlt-point-symbols-icons` (symbol layer, `icon-image` = `match`, MVT `icon-*` conventions, no
  `minzoom` — a mark, not a label).
- **Rationale:** the variant cannot be read at render time, so only a 1:1 name is a sound key; a
  wrong hazard icon is worse than a neutral dot, and the sprites are already registered by
  `applyChartSymbolImages` (no new asset, no dependency).
- **Decision (yellow square over "Light 38 / 40"):** measured five co-located records — DAYTRI21/01
  (`daymark`), LIGHTS11 (`light_red`), BCNLAT21 (beacon stake) and the unmapped **BCNSTK02** (yellow
  placeholder circle).  `BCNSTK02` joins `MLT_SUPPRESSED_SYMBOLS` (measured: 0 of 100 aid clusters
  lose their only mark; 76 keep a mapped sprite, 24 a companion dot), the placeholder circle becomes
  neutral `contour` at 1.4–2.4 px (never the CHYLW `navaid` yellow), and `daymark.svg` is recoloured
  from `--chart-navaid` to chart ink `--chart-text` (Chart No. 1 draws daymarks in black; tile57's
  `DAYSQR` is green/port and `DAYTRI` red/starboard).
- **Audit (follow-ups, named):** `daymark` shape is square for both DAYSQR and DAYTRI (author
  `daymark_port_square` green / `daymark_starboard_triangle` red); `topmark`, `pilot_boarding`,
  `racon`, `fog_signal`, `mooring_dolphin`/`mooring_post` still use CHYLW where Chart No. 1 expects
  black/magenta; light sprites are 8-point stars; `buoy_isolated_danger` is red-only.
- **Verification:** `cargo test --lib` 237 passed / 0 failed / 2 ignored; `cargo check --all-targets`
  0 warnings; `npx tsc --noEmit` 0; `check:view` 215 checks; `check:display` 228; `check:palette`,
  `check:tokens` 145/4, `check:symbols`, `check:telemetry`, `check:catalog` OK; `npm run build` exit
  0 (157 modules); `git diff --check` clean.  Review pass fixed three stale comments (the six→five
  mixed names and the BCNSTK02 suppression) so the docs match the code.

## [2026-12-22] 2-Tier MLT Backdrop Underlay + Live Batch Progress

- **Decision (Part 1 — traced root cause):** the batch meter stayed at `0 of 331` until completion
  because `syncBatch()` ran only after `installChartCatalogEntries` / `convertChartBundles`
  resolved: the progress listeners logged every `downloading` / `install` / `done` line and updated
  the Active-chart card, but never touched the outcome sets the meter reads.
- **Decision (emitter):** `chart_store.rs` now emits one terminal `chart:download-progress` phase
  per chart (`downloaded` once the bundle has landed, `skipped`, `pending_conversion`, `cancelled`,
  `failed` — `done` already existed after commit), so a live meter can settle each chart the moment
  it finishes; `chart:conversion-progress` already carried `done`/`failed`/`timed_out`/`cancelled`.
  The phase strings are mirrored in `chartPipeline.pipelinePhaseLabel` and gate-pinned on both sides.
- **Decision (state):** `ChartPipelineModal` folds those phases into `progressCompletedRef` (the
  CURRENT stage's completed set, seeded at each stage start — `alreadyDownloadedIds`,
  `verifiedConvertedRef`, `completedRef`) kept apart from `completedRef`, which stays the INSTALLED
  set the install-target and purge logic read (a converted-but-not-installed chart must never be
  treated as installed).  `PipelineBatchProgress` keeps its fields; new
  `pipelineBatchSummary(batch, stage)` renders the concise line
  `X of Y installed (Z failed[, W timed out, V cancelled])` with the stage's own verb.
- **Decision (frame discipline):** converter stdout/stderr lines and active-chart samples are
  buffered and committed by ONE `requestAnimationFrame` latch (`flushPending`; `dropPendingCommit`
  cancels it on session start/close), so `Elapsed` still ticks every heartbeat without a render per
  line (and a 500-line log re-map) starving paint frames.  `setTimeout`/`setInterval` stay absent
  from the modal (gate-enforced).
- **Decision (Part 2 — tier measurement):** `ChartCoverage` gained `tile_type`
  (`"mlt"` | `"mvt"` | reserved content type, empty when unreadable), read from each archive's
  PMTiles header via `chart::read_tile_type` / `tile_type_label` (shared with `ChartArchive::open`)
  — measured, never derived from the catalog or the file name; no migration (V001–V009 untouched).
- **Decision (selection):** new pure `src/chartMltBackdrop.ts` (`pickMltBackdrop`): only beneath an
  MLT active archive, only when the active cell does not fill the viewport (viewport not contained
  in the active bounds, or zoom below the active `ChartCoverage.min_zoom` floor), candidates are
  measured MLT rows that are coarser (lower `band_priority`, or lower `max_zoom` when either band is
  unrecorded), draw at the current zoom (`min_zoom <= zoom` — MapLibre requests no tile below a
  source `minzoom`), and intersect the view; ranking: covers the viewport → overlap → finest coarser
  tier → smallest extent → archive id.  NaN/inverted bounds or zoom ranges and an unreadable
  viewport answer `null`.
- **Decision (style/render):** `mltChartLayers` takes `sourceId` / `idPrefix` / `underlay`; the
  backdrop is source `mlt-backdrop` with layers `mlt-backdrop-*` (mirror of the 9-id foreground
  group), `minzoom`/`maxzoom`/`bounds` from the coverage row, `encoding` via `vectorSourceEncoding`,
  label zoom guards active (text = row floor; soundings clamped to `max(12, floor) ≤ max_zoom`),
  opacities muted (`MLT_UNDERLAY_OPACITY`).  The underlay paints in the chart-base slot BEFORE the
  active layers; `planDisplay` lists it (`chart → mlt-backdrop → backdrop → chart-coverage`), the
  planKey and `diffDisplayPlan` carry it (archive rebuild), `readAppliedDisplay` measures it, and
  `applyDisplayPlan` logs the selection on change.  The view-derived selection reaches the style
  effect through a debounced `moveend`/`zoomend` trigger counter in `ChartView` (own timer, torn
  down; a counter so a flipped-back id cannot stall a later rebuild).  MVT rendering
  (`tile_type !== "mlt"`), click-to-inspect (`source === "chart"` only) and `point_symbols.scale`
  are untouched.
- **Rationale:** the live 331-cell run needed progress while the job streams, and a nested cell
  needed edge-to-edge coverage beneath it without giving up the single active archive (status,
  inspector, auto-switch).
- **Verification:** `cargo test --lib` **238 passed / 0 failed / 2 ignored** (240 tests; +1
  `read_tile_type`); `cargo check --all-targets` **0 warnings**; `npx tsc --noEmit` 0; `check:view`
  **229** checks; `check:display` **253**; `check:catalog` (41 planner/copy checks); `check:palette`,
  `check:tokens` 145/4, `check:symbols`, `check:telemetry`, `check:settings` OK; `npm run build`
  exit 0 (158 modules, CSS 112.09 kB, JS 1,536.69 kB); `git diff --check` clean.  Not run:
  `npm run tauri:dev` visual pass (owed — underlay appearance/legibility, the extra rebuild after
  the activation jump, `npm run tauri build`).


## [2026-12-22] Sector-Ring Opening Fix, MLT Underlay Tile Routing, Bottom-Right Zoom Buttons

- **Root cause (opening "sector ring" explosion, seen around z0.6 — measured):** the active Gulf of
  America MLT cell (US2GOACC) states `min_zoom 0`, `max_zoom 9`, `center_zoom 0` in its header and
  serves a **z0 tile holding the whole cell** (20 KB of features); `applyDisplayPlan` framed an
  explicit activation at `max(header min_zoom, center_zoom)` = z0 and only the two LABEL layers
  carried a zoom floor, so `mlt-areas` / `mlt-lines` / `mlt-point-symbols` / `mlt-soundings` drew
  ~16k marks and every line/sector at constant pixel size in a few hundred pixels, repeated across
  world copies (MapLibre's default `renderWorldCopies: true`).
- **Root cause (2-tier underlay not filling edges at z7.5 — measured):** the plan / style were
  right (`[chart] MLT backdrop underlay 04438b57ad0bcfe2 beneath 294b7ac8e0b71578`), but
  `chart_api::routed_tile` served only the ACTIVE archive and the app-owned land backdrop — the
  underlay's archive id hit the "tile in flight during the swap" branch and was answered EMPTY
  (`a tile request named archive 04438b57ad0bcfe2 while 294b7ac8e0b71578 is active`).
- **Decision (tile routing):** `routed_tile` now answers an INSTALLED archive by its id —
  `ChartStore::installed_tile` → `InstalledLookup::{Found,Empty,NotInstalled}`, `RoutedTile::
  Underlay { archive_id, bytes }`, served through the bounded reader LRU with the active handle
  promoted first (an underlay read never evicts the foreground reader); only an inventory row with
  a file on disk answers (the webview can never name an id the backend did not publish), a zoom
  outside the archive's own range answers `Empty` (never an error banner), a read failure is `Err`
  (Rule 8), and a non-installed id keeps the empty stale-swap answer.  `note_underlay_tile_served`
  logs the first underlay tile once per session.
- **Decision (low-zoom guards):** `mltChartLayers` applies the detail floor (`mltDetailMinZoom`,
  renamed from `mltLabelMinZoom`; `MLT_DETAIL_MIN_ZOOM_DEFAULT` renamed from
  `MLT_LABEL_MIN_ZOOM_DEFAULT`) as `minzoom` on EVERY layer (fills, patterns, both line layers,
  point-symbol dots + icons, soundings dots) and the soundings floor on the soundings pair —
  below the archive's effective band floor the MLT chart draws nothing (the coarser tier or the
  shipped land backdrop shows instead, the same gate MVT charts get from their source `min_zoom
  9`).  `ChartView` creates the map with `renderWorldCopies: false`.
- **Decision (opening zoom):** an explicit activation frames the archive at
  `max(active coverage row min_zoom, center_zoom)` — the EFFECTIVE band floor (general 7, coastal
  9, approach 11, harbour 13), never the pre-baked header's 0; the log line names the band floor.
- **Decision (decision trace):** `chartMltBackdrop.decideMltBackdrop` is the single derivation
  (`pickMltBackdrop` wraps it): it returns the chosen archive, a sentence reason, a bounded
  (`MLT_BACKDROP_TRACE_LIMIT = 8`, eligible first) per-candidate verdict list (`eligible`,
  `floor z9 > view z7.5`, `not coarser (band …, max z…)`, `outside the view`, `bounds/zoom not
  finite`) and the non-MLT row count; `describeMltBackdrop` renders one trace line.  `ChartView`
  logs it at Debug per camera settle and logs `on/off (was …) — <reason>` at Info on change;
  `applyDisplayPlan` logs the underlay row's band/range and the built style's source order +
  layer count + underlay id, so `planDisplay` / `diffDisplayPlan` / `mlt-backdrop` ordering is
  verifiable from the log file.
- **Decision (zoom buttons):** bottom-right circular `+` / `−` buttons in `ChartView`: two
  approved `Button`s (`variant="secondary" size="lg" radius="full"` — `ButtonRadius` gained
  `full` → `.ui-btn--radius-full`) inside a `chart-zoom` cluster (App.css, `--chart-*` chrome
  tokens: `--chart-hud-surface` plate, `--chart-rim` hairline, `--chart-text` ink, `--shadow-raised`;
  `.chart-zoom--transparent` drops the plate for bare glyphs), glyphs centred via `.ui-btn__glyph`,
  inset `--space-3` clear of the status bar / HUD / ruler and stepping aside by the shared
  `--chart-inspect-width` while the inspector is open; `zoomBy(±1)` → `map.zoomTo(z ± 1, { duration:
  180 })` as an operator gesture (not a programmatic move, so auto-switch + underlay re-plan
  evaluate normally).  Visibility is the new persisted `chart_zoom_controls` (Rust `AppSettings`
  default `true` + `src/types.ts` mirror + Appearance → "Map controls" toggle + `zoomControls`
  prop on `ChartView`), ready for a future menu.
- **Rule surfaces:** `MASTER_GUARDRAILS.md` Rule 7, `.cline/rules/ui-standards.md` (§1, §4, §7 incl.
  §7.4 scheme-safe chrome) and `.cline/rules/tauri-standards.md` Rule 7 record `radius="full"`,
  `ui-btn__glyph` and `chart-zoom*`.
- **Review fix (self-review of the diff):** `installed_tile` now makes the three outcomes exact —
  no inventory row → `NotInstalled` (the stale-swap branch); a row whose file vanished → `Empty`
  (previously it fell through to the stale-swap line with a misleading "tile in flight during the
  swap" log and a per-tile `warn`); the missing-file record in `installed_archive` is
  `log::debug` (the `status()` path keeps the one `warn` per status read).  Test
  `a_vanished_installed_archive_answers_empty_while_an_unknown_id_is_not_installed` pins the split.
  Also: `underlay_logged` / `note_underlay_tile_served` docs say once-per-session; `mltChartLayers`
  doc states the per-layer detail floor.  Verified for MVT: `effective_min_zoom` never lowers a
  declared header floor (converted NOAA keeps coverage min 9 = header min → the opening zoom is
  unchanged), `chartSourceAndLayers`' MVT branch ignores `detailMinZoom`, and `renderWorldCopies:
  false` is a deliberate map-wide change (a cell is bounded; ±360° copies were noise).
- **Verification:** `cargo test --lib` **241 passed / 0 failed / 2 ignored** (243 tests; +3:
  installed underlay tile outside its range, vanished installed archive vs unknown id, legacy
  settings show the zoom buttons); `cargo check --all-targets` 0 warnings; `npx tsc --noEmit` 0;
  `check:view` **234** checks; `check:display` **259**; `check:catalog` OK; `check:telemetry` OK;
  `check:palette` OK; `check:tokens` 145/4; `check:symbols` OK; `check:settings` 6;
  `npm run build` exit 0 (158 modules, CSS 113.43 kB, JS 1,540.88 kB); `git diff --check` clean.
  The operator's running `tauri dev` session was stopped for the Cargo gates (mistake §24) and
  must be restarted for the visual pass.  Not run: `npm run tauri:dev` visual pass (opening at the
  band floor, underlay edges at z7.5, zoom-button styling in Day/Dusk/Night), `npm run tauri build`.

## [2026-12-22] Phase B — Mariner Status Bar (Datum & Sounding Units) + Units / Rounding Settings

- **Decision (status strip content):** the chart telemetry strip's `chart-id` (archive ID) and
  `chart-tiles` (`gzip` tile compression) readouts are **retired** and replaced by two facts a
  mariner reads at a glance: `chart-datum` — the active archive's `sounding_datum`, or
  `DATUM_NOT_RECORDED` (`"not recorded"`) when the cell states none, never a guessed datum — and
  the `chart-soundings` stat now carrying the **operator's depth unit** (`m` / `ft`) beside the
  soundings lamp (still absent for an archive with no soundings).  New fixed strip order:
  `chart-title | chart-datum | chart-zoom | chart-soundings`; `chartStatusTelemetry(archive,
  coverage, sounding)` takes the `SoundingDisplay` as a required third argument so no caller can
  compose the strip without stating the unit.  `check:telemetry` asserts the order, both retired
  ids' absence, the datum fallback and the `ft` follow-through.
- **Decision (units in `AppSettings`, no migrations):** five preference fields, mirrored field for
  field between `src-tauri/src/settings.rs` and `src/types.ts`: `units_distance` (`nm` | `km`),
  `units_depth` (`m` | `ft`), `units_speed` (`kt` | `kmh`), `round_soundings` (bool) and
  `meteorology_units` (a reserved **placeholder** — no vocabulary, nothing validates or reads it).
  Rust keeps the vocabularies as `DISTANCE_UNITS` / `DEPTH_UNITS` / `SPEED_UNITS` /
  `METEOROLOGY_UNITS_PLACEHOLDER`, `normalized()` falls an unknown identifier back to the first
  entry (nm / m / kt), and `#[serde(default)]` gives an older `settings.json` the defaults.  Three
  Rust tests pin it (`legacy_settings_get_the_default_mariner_units`,
  `unknown_unit_identifiers_fall_back_to_the_chart_convention`,
  `mariner_units_round_trip_and_survive_an_older_record`); the four readout fields are controlled
  in Settings → Appearance (`Display units` RadioGroups + a `Round soundings` Toggle).  These are
  preferences in `settings.json` — no SQLite migration and no new table (Rule 11 untouched).
- **Decision (sounding readouts, one formatter):** `formatSoundingDepth(metres, display)` in
  `src/chartTelemetry.ts` (`METRES_PER_FOOT = 0.3048` exact; metres printed as the chart stated
  them, feet trimmed to one decimal, `round` → whole display units; non-finite → the placeholder).
  `formatInspectFact(fact, sounding)` in `src/chartInspect.ts` renders the four depth keys
  (`depth`, `drval1`, `drval2`, `valdco`, case-insensitive) through it and leaves every other fact
  untouched; `ChartFeatureInspector` composes that over its property and `s57` facts, so a unit or
  rounding change re-renders the same click from the raw row (no re-query, no hidden state).
  `ChartView` derives the `SoundingDisplay` once (`useMemo`) from `unitsDepth` + `roundSoundings`
  and hands it to the telemetry effect and the inspector.
- **Deliberately not converted (measured limit):** the chart's own sounding labels stay as the
  archive encoded them — S-57 / the MLT and MVT layers print chart metres, and their `text-field`
  expressions are pinned by `check:view` (`["to-string", ["get", "depth"]]`) and by the style-plan
  rebuild path in `check:display`.  The strip therefore states the unit the **readouts** speak, and
  the Appearance hint says so.  Converting the map numerals is a style-expression + plan-key change
  (a rebuild on unit change) — left for a phase that owns the MVT/MLT style contract.
- **Rule surface:** `.cline/rules/ui-standards.md` §7.1 records the new strip content, the shared
  sounding formatter and the tile-label limit; `AppStatusBar`'s doc comment matches it.
- **Verification:** `cargo test --lib` **244 passed / 0 failed / 2 ignored** (246 tests; +3);
  `cargo check --all-targets` 0 warnings; `npx tsc --noEmit` 0; `check:view` **242** unit checks
  (+8: depth keys, metres/feet/rounding conversions, non-depth and non-numeric facts untouched);
  `check:display` **259**; `check:telemetry` OK (sounding formatter samples `12 m` / `40 ft`,
  strip order, datum fallback, `ft` follow-through, inspector + memo wiring); `check:catalog`,
  `check:palette`, `check:tokens` 145/4, `check:symbols`, `check:settings` 6 OK; `npm run build`
  exit 0 (158 modules, docs 40 files / 0.89 MB, CSS 113.43 kB, JS 1,543.31 kB); `git diff --check`
  clean.  `ocr review` was unavailable (OpenRouter provider not configured), so the review ran via
  `ocr delegate preview` / `delegate rule` (12 reviewable files, +616 / −54) with a self-review
  over the delegated TS + Rust rules — 4 findings fixed (duplicate unit branch, untrimmed datum,
  double import, tautological gate assertion) — report
  `tile-sandbox-eval/21-phase-b-status-bar-units-review.md`.  The operator's running `tauri dev`
  session was stopped for the Cargo gates (mistake §24) and must be restarted for the visual
  pass.  Not run: `npm run tauri:dev` visual pass (the new strip and the Appearance units controls
  in Day/Dusk/Night), `npm run tauri build`.

## [2026-12-22] Phase C — S-52 Display Presets (Category / Depth Shading / Contours) + Units UI Audit

- **Decision (preset module):** new pure `src/chartPreset.ts` (type-only imports; no DOM, no
  MapLibre value import, no logging — added to `check:display`'s `pureFiles`) owns the S-52 mariner
  preset: `DISPLAY_CATEGORIES` (`display_base` | `display_standard` | `display_other`, default
  Other = today's look), `DEPTH_SHADE_MODES` (2 | 4, default 4), `DEPTH_CONTOUR_LIMITS` (0–500 m),
  `DEFAULT_DEPTH_CONTOURS` (5 / 10 / 30 m — the `depare` step the chart shipped with),
  `normalizeDepthContours` / `normalizeChartPreset` / `stylePresetFromSettings` / `stylePresetKey`,
  `CHART_LAYER_DISPLAY_CATEGORIES` (every MVT + MLT layer id → its category; Base always drawn),
  `layerDisplayCategory` / `layerVisibleInCategory`, `depthShadeStep` (four shades step all three
  contours; two step the shallow contour alone) and `safetyContourRange` (± 0.05 m).  The module is
  named `chartPreset` (not `chartStyle*`) because `chartDisplayPlan.ts` is forbidden from reaching
  `chartStyle` by `check:display`.  Naming parity with tile57's `tile57_mariner` struct
  (beetlebug.org/tile57/c-api/style/) — reference only, no schema or dependency.
- **Decision (style wiring):** `buildChartStyle(…, mltBackdropArchiveId, preset)` (default
  `DEFAULT_CHART_PRESET`) applies the preset: the MVT `depare` fill is `depthShadeStep` over
  `DRVAL1`, a new `depcnt-safety` line highlights the charted contour at the safety threshold, the
  MLT group gets `mlt-depare-depth` (a fill over `areas` filtered to `class == "DEPARE"`, stepped
  on tile57's `drval1` via `to-number`, 0 m fallback = conservative shallowest tint) and
  `mlt-lines-safety` (DEPCNT lines at the safety threshold, `valdco` −1 fallback), and the
  chart-base slot is filtered by category after both tiers are pushed (the `mlt-backdrop-` prefix
  is stripped first; background, land backdrop and coverage outlines are context and never
  filtered).  An unregistered layer id is treated as Base (fail-open) and `check:view` sweeps every
  `id:` literal in `chartStyle.ts` + the built MLT group and asserts registration.
- **Decision (plan / rebuild):** `DisplayInput.stylePreset?` (optional → default),
  `DisplayPlan.stylePreset` (normalised, carried so Apply never re-derives it), `planKeyFor` gains a
  `stylePresetKey` suffix — so a category / shading / contour change is a `reconcile` style rebuild
  and brightness stays paint-only.  `applyDisplayPlan` passes `plan.stylePreset` into both
  `buildChartStyle` calls; `ChartView` takes `stylePreset` / `onStylePresetChange` /
  `onDepthUnitChange` and adds `stylePreset` to the style effect's dependency list; `App.tsx`
  memoises the preset from the five settings fields and persists a change through
  `saveSettings(patch, message?)`.
- **Decision (settings, no migration):** `AppSettings` gains `display_category`, `depth_shades`
  (2 | 4), `shallow_contour`, `safety_contour`, `deep_contour` (f64 metres) — Rust vocabularies +
  defaults, unknown values fall back, thresholds clamp into 0–500 m and shallow ≤ safety ≤ deep is
  enforced by raising the later threshold; `#[serde(default)]` covers older records; 3 new tests
  (`legacy_settings_get_the_default_s52_preset`,
  `an_unknown_display_category_or_shade_count_falls_back_to_the_default`,
  `contour_thresholds_clamp_and_keep_shallow_safety_deep_order`).  Preferences stay in
  `settings.json` — no SQLite migration (Rule 11 untouched).
- **Decision (UI + Phase B audit):** the `SetupDrawer` **Display** section gains the display
  category `RadioGroup` (`SetupDisplaySection` now takes `preset` / `onPresetChange`); the
  **Depths** section is wired (`SetupDepthsSection.tsx`, stub removed): depth-shading `RadioGroup`
  (2 / 4), three contour `Input`s as controlled drafts committing on blur/Enter (a typo restores
  the persisted value; the equal-value branch canonicalises the text), and a `Soundings in feet`
  `Toggle` quick toggle writing the same persisted `units_depth`.  The audit found `units_depth` /
  `round_soundings` affect chart readouts (strip unit, inspector depths) while `units_distance` /
  `units_speed` are surfaced only in Settings → Appearance (no reader yet) and `meteorology_units`
  stays a non-interactive placeholder (no vocabulary, no reader, no UI).  No new CSS, token,
  dependency or capability scope.
- **Rule surface:** `MASTER_GUARDRAILS.md` Rule 7, `.cline/rules/tauri-standards.md` Rule 7 and
  `.cline/rules/ui-standards.md` §4d (four wired sections, the new props) + `AGENTS.md` table row.
- **Review:** `ocr review` unavailable (OpenRouter provider not configured) → `ocr delegate preview`
  (15 reviewable files, +1180 / −53) + `ocr delegate rule` + self-review; 3 findings fixed
  (prototype-chain lookup guarded with `hasOwnProperty.call` — `Object.hasOwn` is outside the TS lib
  target; contour-draft canonicalisation; the `chartPreset` naming for the plan purity rule);
  report `tile-sandbox-eval/22-phase-c-preset-review.md`.
- **Verification:** `cargo test --lib` **247 passed / 0 failed / 2 ignored** (249 tests; +3);
  `cargo check --all-targets` 0 warnings (the operator's `tauri dev` tree was stopped first —
  mistake §24); `npx tsc --noEmit` 0; `check:view` **261** (+19: depth step / 2 shades / custom +
  inverted contours / normalisation / safety filter / category visibility / category-table
  registration / style wiring); `check:display` **266** (+7: default preset, absent-preset key,
  category/shades/contour key changes, reconcile rebuild, unknown-field stability); `check:palette`
  OK; `check:tokens` 145/4; `check:symbols` OK; `check:telemetry` OK (+ display-category and
  Depths-section wiring checks); `check:catalog` OK; `check:settings` 6; `npm run build` exit 0
  (160 modules, docs 40 files / 0.89 MB, CSS 113.43 kB — unchanged, JS 1,552.83 kB); `git diff
  --check` clean.  Not run: `npm run tauri:dev` visual pass (restart the stopped session: depth
  shading in Day/Dusk/Night on MLT + MVT, the safety-contour highlight, the category switch, the
  Depths controls) and `npm run tauri build`.

## [2026-12-22] Phase C pre-commit review (round 2) — category granularity limit, contour coercion, stale docs

- **Finding (documented limit, not patched — Phase D):** `display_category` filtering is per style
  layer.  Converted-NOAA (MVT) charts have one layer per S-57 class, so Base hides `pipsol` /
  `pipohd` / `pipare` / `fairwy` / `achare` / `tsslpt` / `tsezne` / `tssbnd` / `resare` / `morfac`
  exactly.  MLT charts carry tile57's coarse source-layers — `lines`, `point_symbols` and `text`
  each mix every class inside ONE style layer — so Base still draws pipeline/cable linework in
  `mlt-lines-*` and the neutral dots of `mlt-point-symbols`, and Standard still draws light-sector
  `SEGMENT …` text through `mlt-text`.  Fixing it needs class-level filters built from the measured
  MLT `class` vocabulary (never guessed) plus the S-52 text groups (`text_names` /
  `show_light_descriptions` / `text_other`); recorded in the `chartPreset.ts` category-table doc,
  the review report and the Phase D hand-off.
- **Fix (contour coercion):** `clampContour` read a stored value with `Number(value)`, and
  `Number(null)` / `Number("")` are `0` — a null or blank contour became a fabricated 0 m threshold
  instead of its default.  New `toFiniteNumber` helper (number passes, non-blank numeric string
  parses, anything else → `NaN` → default); two `check:view` assertions added (`check:view` 263).
- **Fix (stale comments, 6):** `SetupDrawer.tsx` module header ("two remaining sections (Depths,
  Text & Symbols)" → four wired sections + the Text & Symbols stub); `chartDisplayPlan.ts` I6 and
  the `planKey` field doc (now name the S-52 preset); `ChartView.tsx` style-effect comment (a
  preset change arrives via `reconcile`); `MltLayerOptions` doc and `chartSourceAndLayers` doc
  (name `preset`); `ui-standards.md` §7 gate description (Display, **Depths**, Charts, Workspace).
- **Verified in this round:** `chartPreset.ts` purity (type-only imports; `check:display`
  `pureFiles`) and `chartDisplayPlan.ts` importing `chartPreset` (never `chartStyle`); contour
  bounds `0 <= shallow <= safety <= deep <= 500` in both normalisers; prototype-safe
  `layerDisplayCategory`; the category filter touching the chart-base slot only (`background`,
  `backdrop-land`, `chart-coverage-outline*` are context; the `mlt-backdrop-*` tier **is**
  filtered through its prefix-stripped id); `AppSettings` container `#[serde(default)]` with all
  five new fields in `Default`; `meteorology_units` still a placeholder with no reader and no UI;
  `src-tauri/migrations/` untouched (no SQLite change).
- **Review tooling:** `ocr review` still unavailable (OpenRouter not configured) → `ocr delegate
  preview` (15 reviewable files, +1423 / −54) + `ocr delegate rule` + self-review; report
  `tile-sandbox-eval/22-phase-c-preset-review.md` (Review round 2 section).  The operator's
  restarted `tauri dev` tree (exe PID 54704 + node/cargo children) was stopped for the Cargo
  gates (mistake §24).
- **Verification:** `cargo test --lib` **247 passed / 0 failed / 2 ignored**; `cargo check
  --all-targets` 0 warnings; `npx tsc --noEmit` 0; `check:view` **263**; `check:display` **266**;
  `check:palette` OK; `check:tokens` 145/4; `check:symbols` OK; `check:telemetry` OK;
  `check:catalog` OK; `check:settings` 6; `npm run build` exit 0 (160 modules, CSS 113.43 kB, JS
  1,552.83 kB); `git diff --check` clean.  Not run: `npm run tauri:dev` visual pass (restart the
  stopped session) and `npm run tauri build`.

## [2026-12-22] Phase D Slice 1 — canvas sounding unit conversion + overlap-aware chart scaling (LOOP seam)

- **Decision (sounding in the preset):** `units_depth` + `round_soundings` now travel inside the
  S-52 preset (`ChartPreset.sounding: SoundingDisplay`, default `{ m, false }` from
  `DEFAULT_SOUNDING_DISPLAY`; `normalizeSoundingDisplay` validates the unit, a non-boolean round
  answers false).  `stylePresetFromSettings` reads both fields, `stylePresetKey` appends
  `m|ft[-rounded]` so a unit/rounding change is a `reconcile` style rebuild (never paint-only), and
  `ChartView` reads `stylePreset.sounding` for the strip + inspector — `roundSoundings` prop and its
  `useMemo<SoundingDisplay>` are gone (one source for canvas, strip and inspector).
- **Decision (canvas numerals):** `depthLabelExpression(preset, valueExpr)` in `chartPreset.ts`
  builds the `text-field`: metres as encoded (`["to-string", v]`) or rounded (`["round", v]`); feet
  through the exact `METRES_PER_FOOT` (0.3048) with one decimal trimmed by
  `["/", ["round", ["*", ["/", v, 0.3048], 10]], 10]` — the installed style-spec's `round` takes no
  decimal-places argument (`round: [NumberType, [NumberType]]` in
  `@maplibre/maplibre-gl-style-spec`), so the decimal is arithmetic.  `usableDepthFilter(expr)` is
  `[">=", ["to-number", expr, -1], 0]`: a numeric attribute **or** a numeric string passes, a
  missing / null / non-numeric one answers the `-1` sentinel and is skipped (never prints `null`
  or a fabricated 0).  Wired into `mlt-soundings-label` (replacing the `typeof == number` filter),
  MVT `soundg-label` and `depcnt-label` (the contour label converts too); the MLT underlay tier
  inherits it through the shared builder.
- **Decision (LOOP seam, rule 2b):** `pickChartForView` adds an MLT candidate whose own bounds cover
  at least `SUBSTANTIAL_VIEWPORT_SHARE` (1/3) of the viewport to the centre-containing pool — the
  band-priority → smallest-extent → active tie-break then decides (a finer band wins; a same-band
  tie keeps the active archive).  `viewportCoverageShare` (0..1, capped) is the measure.  **MLT
  only**: an MVT switch has no underlay for the gap a finer cell leaves, so an MVT neighbour never
  takes over.  No ping-pong: after the switch the centre cell is still in the pool and still loses
  on band.  `pickMltBackdrop` was inspected — it takes no centre input (viewport containment /
  overlap / priority / extent / id) and already picks the coarse cell with the finer neighbour as
  `coarserThan(active)`; the post-switch plan fills the viewport as the 2-tier underlay and stays at
  `chart` + `mlt-backdrop` (two MLT sources, sources list ≤ 4).
- **Decision (deferred, as instructed):** class-level Base/Standard MLT filters + `SEGMENT *`
  suppression, the mariner toggles (boundary symbolization, simplified/paper-chart point symbols,
  `show_full_sector_lines`, `text_names` / `show_light_descriptions` / `text_other`,
  `show_overscale`, Pipelines & Cables) and the Oil & Gas lease-block overlay stay for later Phase D
  commits; nothing of them is half-wired here.
- **Review (ocr review unavailable — OpenRouter not configured; delegate preview 10 files, +441 /
  −37 + delegate rule + self-review):** fixed `chartPreset.ts` importing `type { FilterSpecification }
  from "maplibre-gl"` (check:display forbids even a type import; `usableDepthFilter` returns
  `unknown`, call sites cast), six stale "labels stay in the archive's unit" claims (ui-standards
  §7.1, chartTelemetry module note, types.ts doc, SetupDepthsSection header + toggle description,
  AppearancePane hint), two module headers (`chartPreset` four rules, `chartMltStyle` sounding
  label) and the rule surfaces (MASTER_GUARDRAILS Rule 7, tauri-standards Rule 7, AGENTS.md row);
  four MVT wiring needles added to `check:view`.  Report
  `tile-sandbox-eval/23-phase-d-slice1-review.md`.
- **Verification:** `cargo test --lib` **247 passed / 0 failed / 2 ignored**; `cargo check
  --all-targets` 0 warnings (operator's `tauri dev` tree stopped first — mistake §24);
  `npx tsc --noEmit` 0; `check:view` **284**; `check:display` **294**; `check:telemetry` OK;
  `check:palette` OK; `check:tokens` 145/4; `check:symbols` OK; `check:catalog` OK;
  `check:settings` 6; `npm run build` exit 0 (160 modules, CSS 113.43 kB, JS 1,553.59 kB);
  `git diff --check` clean.  Not run: `npm run tauri:dev` visual pass (restart the stopped session:
  feet soundings/contours on MLT + MVT, the unit toggle rebuild, a LOOP-seam pan) and
  `npm run tauri build`.

## [2026-12-22] Phase D Slice 2 — MLT class-level display categories + SEGMENT legend suppression

- **Measured first (not recalled):** 331 installed MLT archives (DB `chart_archives` + the PMTiles
  header `tile_type`); a throwaway gitignored script decoded **24 archives across every band**
  (overview 1, general 2, coastal 6, approach 6, harbour 9) at two centre tiles each with
  `@maplibre/mlt` `decodeTile` over `pmtiles tile` output — **5,637 features**, plus an earlier
  9-archive pass.  `lines` 33 classes (PIPSOL 242, COALNE 416, M_QUAL 94, DEPCNT 91, CTNARE 49,
  FAIRWY 42, ADMARE 36, CBLOHD 8, CBLSUB 5, …), `point_symbols` 41 (LNDARE 282, OBSTRN 136,
  M_NPUB 84, DEPCNT 64, WRECKS 60, CTNARE 44, DAYMAR 40, M_QUAL 38, BCNLAT 36, LIGHTS 28,
  MAGVAR 23, …), `text` 26 (PIPSOL 171, SBDARE 63, BCNLAT 36, LIGHTS 28, …), `areas` 9,
  `soundings` 3, `area_patterns` 4 — full histograms in
  `tile-sandbox-eval/24-phase-d-slice2-review.md`.
- **Correction to the Phase C note:** the `SEGMENT …` noise is **not** light-sector text — all
  171 `SEGMENT <digits>` labels are `text` features of class **PIPSOL** (pipeline-segment
  legends), `^SEGMENT \d+$` 171/171, no other text contains "SEGMENT"; the light descriptions
  (`Fl W 4s5.8m5M` …) are class LIGHTS and unaffected.
- **Decision (class filter, hide-list):** `MLT_BASE_HIDDEN_CLASSES` in `chartPreset.ts` — the
  measured non-essential classes: utilities (PIPSOL, PIPARE, CBLSUB, CBLOHD), routeing / area
  boundaries (FAIRWY, ACHARE, TSSBND, TSSLPT, PILBOP, MIPARE, CTNARE, TESARE, COSARE, EXEZNE,
  CONZNE, ADMARE, DMPGRD, UNSARE, MORFAC) and metadata / non-essential marks (M_NPUB, M_QUAL,
  M_NSYS, MAGVAR, MARCUL, RDOSTA, RDOCAL, SILTNK, CURENT, LNDRGN, BUISGL).  `classHiddenFilter`
  is `["!", ["in", ["get","class"], ["literal", […]]]]` → **fail-open**: a missing or unmeasured
  class stays visible.  `mltChartLayers` wraps the `mlt-lines-solid/dashed` dash filters and the
  `mlt-point-symbols(-icons)` symbol filters with `["all", filter, classHidden]` **only in
  `display_base`**; Standard and Other pass through untouched, so pipelines, TSS and area marks
  come back exactly where the MVT layers put them.  The `mlt-backdrop-*` tier is the same builder
  and mirrors it.  `areas` / `soundings` / `depare-depth` / `lines-safety` are untouched (Base
  essentials; the safety layer is already DEPCNT-only).
- **Decision (SEGMENT suppression):** `MLT_SEGMENT_LABEL_PREFIX = "SEGMENT "` and
  `segmentLegendFilter()` (`["!", ["==", ["index-of", prefix, ["to-string", ["get","text"]]], 0]]`)
  on `mlt-text` — `index-of` returns 0 only for a prefix match (verified string semantics in the
  installed style-spec; no `upcase` exists, the match is case-sensitive as measured), `to-string`
  keeps a missing `text` from throwing.  Applied in every preset the text layer is drawn in;
  navaid descriptions, place names and pipeline names keep their labels.
- **No planKey / reconcile change:** the display category was already in `stylePresetKey`, so a
  Base ⇄ Standard switch is a `reconcile` rebuild; `check:display` 294 unchanged.  MVT isolation
  untouched (`CHART_INSPECT_SOURCE = "chart"`, the inspect tests still reject the `mlt-backdrop`
  hits).
- **Review (ocr review unavailable — OpenRouter not configured; delegate preview 3 files +197/−4
  + delegate rule + self-review):** removed `TSEZNE` (in the list but never measured); rewrote two
  sloppy gate assertions (bracket suffix / `Array.includes` reference equality) to structural
  comparisons; fixed the stale docs (`chartPreset` category-table note, `chartMltStyle`
  `mltChartLayers` doc, MASTER_GUARDRAILS Rule 7, tauri-standards Rule 7, AGENTS.md row).  Report
  `tile-sandbox-eval/24-phase-d-slice2-review.md`.
- **Verification:** `cargo test --lib` **247 passed / 0 failed / 2 ignored**; `cargo check
  --all-targets` 0 warnings (operator's `tauri dev` tree stopped first — mistake §24);
  `npx tsc --noEmit` 0; `check:view` **338** (+54: hide-list integrity, filter shapes, Base vs
  Standard, text filter, backdrop mirror); `check:display` 294; `check:telemetry` OK;
  `check:palette` OK; `check:tokens` 145/4; `check:symbols` OK; `check:catalog` OK;
  `check:settings` 6; `npm run build` exit 0 (160 modules, CSS 113.43 kB, JS 1,554.06 kB);
  `git diff --check` clean.  Not run: `npm run tauri:dev` visual pass (Base vs Standard on an MLT
  cell — pipelines/marks gone in Base, back in Standard; no `SEGMENT *` labels; MVT unchanged) and
  `npm run tauri build`.

## [2026-12-22] Phase D Slice 3 — mariner display toggles, separate pipeline/cable switches, boundary style, overscale notice

- **Measured first (90 archives, 9,164 features):** `lines` now shows 45 classes and the attributes
  `bnd` (a boolean boundary flag on FAIRWY 84/80, CTNARE 71/68, PIPARE 50/47, DMPGRD 35/33,
  CBLARE 12/12, RESARE, ACHARE, PILBOP, SLCONS, ADMARE, WRECKS), `ls_style` (a line-style id, not
  light sectors), `ls_arc0`, `display_category` (0/1/2 — **not** used: COALNE=0 but DEPCNT=2,
  PIPSOL=2, WRECKS=2, so the code is unmappable), `display_priority`, `band`, `cell`, `scamin`,
  `masked`.  `text` per-class values ground the three groups — LIGHTS `Fl G 2.5s` / `Fl R 6s`;
  SEAARE/BCNLAT/BCNSPP/BOYLAT/OFSPLF/RIVERS/LNDRGN/LNDARE/BUAARE/LAKARE/CANALS/FAIRWY/ACHARE/
  PILBOP/RESARE/ADMARE/OBSTRN/BRIDGE/RDOCAL/BERTHS are names; SBDARE `mud`/`sand`, DRGARE `11.8m`,
  MAGVAR `0.85`, CBLOHD `clr 41.4`, PIPSOL `SEGMENT <n>` are other text; RECTRC is mixed (`347 deg`
  / `GIWW`) and stays in no group (fail-open).  `lines` class LIGHTS = 2/9,164 (baked sector arcs).
- **Settings (no SQLite migration):** nine `AppSettings` fields — `show_pipelines` (true),
  `show_cables` (true), `show_full_sector_lines` (false), `text_names` (true),
  `show_light_descriptions` (true), `text_other` (true), `show_overscale` (true), `boundary_style`
  (`plain`|`symbolized`, default `plain`), `point_symbol_style` (`simplified`|`paper_chart`, default
  `simplified`) — container `#[serde(default)]`, vocabularies validated in `normalized()`, 3 tests
  (`legacy_settings_get_the_default_mariner_toggles`,
  `unknown_boundary_or_point_symbol_styles_fall_back_to_the_default`,
  `mariner_toggles_round_trip_and_keep_their_booleans`).
- **Preset:** `ChartPreset.toggles: ChartToggles` (+ `DEFAULT_CHART_TOGGLES`,
  `normalizeChartToggles`); `stylePresetFromSettings` maps the 9 fields (`boolOr`); `stylePresetKey`
  appends `/bits/boundaryStyle/pointSymbolStyle`; `stylePresetSettingsPatch` is the single 16-field
  patch `App.changeStylePreset` writes.  The default preset key string gained the suffix but every
  fixture still plans the same default key (`check:display` 306).
- **Pipelines / Cables:** separate switches over the measured classes (`PIPSOL`/`PIPARE`,
  `CBLSUB`/`CBLOHD`) gated by **paint opacity** (`hiddenClassOpacity` → `case` on
  `line-opacity` / `circle-opacity` / `icon-opacity`), not a filter, so the feature stays rendered
  and the inspector still reads its `s57` bag; `SEGMENT <n>` stays suppressed; the mlt-backdrop
  tier mirrors with its muted opacity; the default paint stays a plain number.  `CBLARE` (cable
  area) is measured but left under the category rules.
- **Text groups:** `mlt-text` = `["all", segmentLegendFilter(), …group hide-lists]` per off switch
  (`MLT_TEXT_NAME_CLASSES`, `MLT_TEXT_LIGHT_CLASSES`, `MLT_TEXT_OTHER_CLASSES`); all on →
  `segmentLegendFilter()` alone; unmeasured classes stay visible.
- **Boundary style:** `symbolized` adds `lines-boundary` (measured `bnd == 1`, dash-dot
  `MLT_BOUNDARY_DASH = [6,2,1,2]`) between `lines-dashed` and `lines-safety` and excludes `bnd == 1`
  from solid/dashed; registered `display_base` with its siblings (the Base class hide-list still
  filters the boundary classes — review fix, was `display_standard` and would have dropped CBLARE).
  `show_full_sector_lines` and `point_symbol_style` are persisted **documented no-ops** (baked arcs;
  one sprite set) — `check:view` asserts the layer group is byte-identical.
- **Overscale notice:** `ChartView` derives `overscale = zoom > active.max_zoom` in the existing
  `move` effect (flip-only state); `chartPlanNotices` gains `overscale?: boolean` → warning notice
  `chart-overscale` ("Zoomed past this chart's native scale (z<max_zoom>) — detail beyond it is
  interpolated, not charted."), gated by `stylePreset.toggles.overscale`, rendered as the existing
  warning `Toast` in the top-right `chart-view__notices` stack (clear of the bottom-right inspector
  and bottom-centre HUD); I8 notice order extended.
- **Drawer UI:** `SetupTextSymbolsSection` wires the Text & Symbols section (text groups, boundary
  style, point symbol style with the no-op note); `SetupChartsSection` gains a `ToggleList` with
  **Show pipelines**, **Show cables**, **Full light-sector lines**; all five sections are wired —
  the `stub` field and its fallback branch are deleted.  No new top-level section, no inline style.
- **Review (ocr review unavailable — OpenRouter not configured; delegate preview 13 files
  +1021/−63 + delegate rule + self-review):** 4 fixes — `mlt-lines-boundary` → `display_base`,
  explicit `workspace` branch restored in SetupDrawer (gate), the text-group gate clause count,
  stale docs (`chartPlanNotices` / `SetupDrawer` headers, `ui-standards.md` §4d,
  MASTER_GUARDRAILS Rule 7, tauri-standards Rule 7, AGENTS.md row).  Report
  `tile-sandbox-eval/25-phase-d-slice3-review.md`.
- **Verification:** `cargo test --lib` **250 passed / 0 failed / 2 ignored** (+3);
  `cargo check --all-targets` 0 warnings (operator's `tauri dev` tree stopped first — mistake §24);
  `npx tsc --noEmit` 0; `check:view` **355** (+17); `check:display` **306** (+12);
  `check:telemetry` OK (+ text-symbols and chart-layer toggle checks); `check:palette` OK;
  `check:tokens` 145/4; `check:symbols` OK; `check:catalog` OK; `check:settings` 6; `npm run build`
  exit 0 (161 modules, CSS 113.43 kB, JS 1,560.93 kB); `git diff --check` clean.  Not run:
  `npm run tauri:dev` visual pass (pipelines/cables off, text groups, boundary style, overscale
  notice, the two new drawer controls) and `npm run tauri build`.

## [2026-12-23] Phase D Slice A — Chart Features section & safety-fairway highlight

- **Decision:** the two new toggles are **persisted, opt-in booleans** on `AppSettings` —
  `highlight_safety_fairways` and `allow_base_utilities`, both `false` — riding the struct's
  existing container `#[serde(default)]`.  No SQLite migration (they are preferences, Rule 11) and
  no `normalized()` branch (a bool has no invalid value), only two tests: a legacy
  `{"theme":"dark"}` loads with both off, and a true/false round-trip survives serialize → parse →
  normalise.
- **Decision:** pick **`allow_base_utilities`** (the field the task offered as an alternative to an
  explicit `show_pipelines` / `show_cables` override) rather than giving the two switches a third
  display state.
  - **Rationale:** the Base class hide-list (`MLT_BASE_HIDDEN_CLASSES`) is a *filter*, so a
    pipeline or cable in Display Base is not rendered at all and therefore cannot be clicked —
    while `show_pipelines` / `show_cables` already work in Standard and Other by **paint opacity**
    (the feature stays a click target).  One boolean that removes the four utility classes from
    the hide-list fixes the Base half without touching the opacity mechanism, and the two switches
    keep deciding what is painted, so the two mechanisms compose instead of overlapping.
  - **Scope:** `baseClassHideList(toggles)` is the single place the list is narrowed (default →
    the measurement table untouched, order preserved); `buildChartStyle`'s category filter admits
    the converted-NOAA `pipeline-*` layers in Base through `isUtilityChartLayer` (the converter
    whitelist carries pipelines only, so there is no cable branch to invent).
- **Decision:** the highlight is **its own palette role** (`fairwayHighlight` →
  `--chart-fairway-highlight`, `#940f94` / `#8a1c8a` / `#5a145a`) rather than a reuse of
  `--chart-area`, with `CONTRAST_FLOORS.fairwayHighlight = 1.5`, in the dimmer loop and the
  palette gate's `FLOORED` list.
  - **Rationale (measured):** `--chart-area` is 1.16:1 against the black night sea — an alias would
    ship a highlight that is invisible at night.  The new role measures 6.19:1 (day), 2.61:1
    (dusk), 1.68:1 (night), holds its 1.5 floor at the dusk dimmer's 35 % floor (1.51:1) and is
    never neon; the day value is deeper than the area fill it is drawn over.
- **Decision:** `mlt-lines-fairway` is **not** wrapped in the Base class hide-list — it draws in
  every display category when `highlight_safety_fairways` is on.
  - **Rationale:** `FAIRWY`, `TSSLPT` and `TSSBND` are in `MLT_BASE_HIDDEN_CLASSES`, so a filtered
    highlight would silently do nothing in Base — exactly where an operator asks for it.  It is an
    explicit emphasis, registered `display_base` with its siblings (`mlt-lines-boundary`,
    `mlt-lines-safety`), ordered after `lines-dashed` and before the boundary and safety-contour
    layers, and mirrored by the `mlt-backdrop-*` tier (same builder, muted line opacity).
- **Decision (measured class list):** `MLT_FAIRWAY_CLASSES` is `FAIRWY`, `TSSLPT`, `TSSBND`,
  `TSEZNE`, `DWRTPT`.  A 14-archive / 14-tile / 365-feature probe found `FAIRWY` on 7 lines and 2
  text features and **zero** of the other four; `TSSLPT`/`TSSBND` come from the earlier 90-archive
  pass that built the Base hide-list, and `TSEZNE` (TSS zone) / `DWRTPT` (deep-water route part) are
  named by the task.  The filter is a membership test over `class`, so a class a chart does not
  carry draws nothing — recorded rather than invented.
- **Decision:** a **sixth drawer section** — `SetupChartFeaturesSection` in the `chart-features`
  slot between Text & Symbols and Charts — owns the chart-content switches (safety fairways;
  cables and pipelines + the Base utility override; light sectors), and `SetupChartsSection` keeps
  only the archive record, the scale lock and its actions.
  - **Rationale:** an archive record and "what the chart draws" are two concerns; the Charts pane
    had grown to both.  The new section composes the curated set only (`Toggle` rows inside three
    labelled `ToggleList`s, `ui-stack` / `ui-hint`), adds no CSS and no token, and `check:telemetry`
    asserts the wiring plus a **negative** assertion that the Charts section no longer carries the
    toggles.
- **Review finding (blocking, fixed):** `App.tsx`'s `stylePresetFromSettings({…})` call enumerates
  the settings explicitly and every key is optional, so the two new fields would have been
  persisted and silently ignored — a switch that saves and does nothing, invisible to `tsc`.
  Fixed, and `check:view` now asserts that every key of `stylePresetSettingsPatch` appears in that
  call (a gate that fails before the fix).
- **Verification:** `cargo test --lib` **252 passed / 0 failed / 2 ignored**; `cargo check
  --all-targets` 0 warnings (operator's `tauri dev` tree stopped first — mistake §24);
  `npx tsc --noEmit` 0; `check:view` **366**; `check:display` **308**; `check:telemetry` OK;
  `check:palette` OK; `check:tokens` 148/4; `check:symbols` OK; `check:catalog` OK; `check:settings`
  6; `npm run build` exit 0 (162 modules, CSS 113.53 kB, JS 1,563.47 kB); `git diff --check` clean.
  Not run: `npm run tauri:dev` visual pass (the new section, the highlight in Day/Dusk/Night) and
  `npm run tauri build`.  Report `tile-sandbox-eval/26-phase-d-slice-a-review.md`.

## [2026-12-23] Phase D Slice B — remaining chart-feature toggles, important text group, tide / current stubs

- **Decision:** nine persisted `AppSettings` fields on the container `#[serde(default)]`, no SQLite
  migration: `show_maritime_boundaries`, `show_restricted_areas`, `show_cautionary_notes`,
  `show_seabed_features`, `show_data_accuracy_notes`, `text_important` (all **true** — the chart
  drew them before the switches existed) and `show_tide_stations`, `show_current_stations` (**false**)
  + `tide_current_source` (`none`).  `normalized()` validates the tide source against
  `TIDE_CURRENT_SOURCES` (`none` | `local-file`).
- **Decision:** the five feature switches are **fail-open class hide-lists** on the geometry layers
  (`lines` solid/dashed, the symbolized `lines-boundary`, both `point_symbols` layers), in every
  display category, composed inside the Base class hide-list — not paint opacity like the pipeline /
  cable switches.
  - **Rationale:** a hidden boundary, note or quality mark is not a feature the operator inspects by
    clicking it (the reason pipelines use opacity), and a filter keeps the layer count and the
    `mlt-backdrop-*` mirror unchanged.  `featureHiddenClasses(toggles)` is empty when every switch
    is on, so the default filters and the default layer group stay byte-identical (gate).
  - **Scope:** the measured `areas` source-layer carries none of these families (226 features:
    DEPARE / LNDARE / LAKARE / CANALS / DRGARE / RIVERS / BUISGL / BUAARE / OBSTRN), so `mlt-areas`
    is untouched; `mlt-lines-fairway` (explicit emphasis) and `mlt-lines-safety` (DEPCNT) stay
    unfiltered.
- **Decision (measured class lists, 40 archives / 40 tiles — 226 areas, 652 lines, 538 points, 140
  text):** `MLT_MARITIME_BOUNDARY_CLASSES` = `ADMARE`/`TESARE`/`COSARE`/`EXEZNE`/`CONZNE`;
  `MLT_RESTRICTED_AREA_CLASSES` = `RESARE`/`CTNARE`/`DMPGRD`/`CTSARE`/`MIPARE`;
  `MLT_CAUTIONARY_NOTE_CLASSES` = `M_NPUB` (123 marks — the commonest point symbol in the corpus);
  `MLT_SEABED_FEATURE_CLASSES` = `SBDARE`/`WEDKLP`/`MARCUL`/`SILTNK`;
  `MLT_DATA_ACCURACY_CLASSES` = `M_QUAL`/`M_SDAT`.  `MIPARE` and `SILTNK` decoded 0 here (both in
  the earlier 90-archive Base hide-list); `M_ACCY` / `M_SREL` were never observed and are
  deliberately left unlisted rather than guessed into a hide-list.
- **Decision:** **`text_important` is a fourth, pairwise-disjoint text group**
  (`MLT_TEXT_IMPORTANT_CLASSES` = `CTNARE`/`MIPARE`/`DMPGRD`/`CTSARE`/`EXEZNE`/`CONZNE`/`TESARE`/
  `COSARE`/`M_NPUB`), not an extension of "other".
  - **Rationale:** the measured labels are regulatory / caution / limit text ("Gulfmex Number 2
    Lightering Zone"), which a mariner switches separately from seabed nature and dredged-area
    values.  `RESARE` ("Mississippi River Regulated Navigation Area") and `ADMARE` ("Edgard") stay
    in the **names** group because every value sampled for them is a place / area name — a class
    belongs to exactly one group, so the four switches never contradict each other (gate over every
    pair).  Geometry switches do not hide text: the Text & Symbols hint and the Chart Features hint
    both say the text is governed by its own groups (the same split the pipeline switches have).
- **Decision:** the tide / current fields stay **outside** `ChartPreset`, and a **seventh drawer
  section** (*Tides & Currents*) presents them as honest stubs.
  - **Rationale:** a preset field would enter `stylePresetKey` and rebuild the whole style for a
    switch that draws nothing; the `depthUnit` route (`App.tsx` → `ChartView` → `SetupDrawer`, as a
    `SetupTidesCurrents` object like `SetupWorkspaceActions`) keeps them out of the style identity.
    `tide_current_source` renders as a read-only `ui-defrow` (`none — no tide or current data
    source is configured`) rather than a picker, because offering `local-file` while no reader
    exists would be a control that does nothing; each switch's description says it persists for a
    future local feed and the save acknowledgement says the chart is unchanged.
- **Verification:** `cargo test --lib` **254 passed / 0 failed / 2 ignored**; `cargo check
  --all-targets` 0 warnings (operator's `tauri dev` tree stopped first — mistake §24);
  `npx tsc --noEmit` 0; `check:view` **376**; `check:display` **314**; `check:telemetry` OK;
  `check:palette` OK; `check:tokens` 148/4; `check:symbols` OK; `check:catalog` OK; `check:settings`
  6; `npm run build` exit 0 (163 modules, CSS 113.53 kB, JS 1,569.96 kB); `git diff --check` clean.
  Not run: `npm run tauri:dev` visual pass and `npm run tauri build`.  Report
  `tile-sandbox-eval/27-phase-d-slice-b-review.md`.

## [2026-12-23] Phase D Slice C — units schema expansion (placeholders first) & drawer density polish

- **Decision:** ten reserved unit / navigation preferences enter `AppSettings` now, with a typed
  default and a vocabulary each, while **nothing reads them**: `units_height` (`m`/`ft`),
  `units_wind_speed` (`kt`/`mps`/`kmh`), `units_temperature` (`c`/`f`), `units_pressure`
  (`hpa`/`inhg`), `units_fuel` (`l`/`gal`), `position_format` (`ddm`/`dd`/`dms`), `date_format`
  (`iso`/`locale`), `time_format` (`24h`/`12h`), `bearing_mode` (`true`/`magnetic`), `sailing_calc`
  (`rhumb`/`great_circle`).
  - **Rationale (placeholders first):** the record is the contract a future weather panel, route
    calculator or position formatter will read; landing the slot and its vocabulary now means the
    reader arrives as one change instead of a schema migration (there is no SQLite migration here
    — these are preferences, Rule 11).  `position_format` defaults to `ddm` because the cursor HUD
    already prints `33°17.4′N`, so the default reproduces today's readout the day a formatter lands.
  - One fallback rule: `normalize_choice(&mut value, &VOCAB)` answers the vocabulary's first entry
    for an unknown or empty identifier; the three pre-existing unit checks were folded onto it so
    every unit / format / mode field in the record shares one rule.
  - `meteorology_units` stays as the **legacy free-text slot** (no vocabulary, no reader, carried
    through untouched) and is documented as superseded by the three typed meteorology fields — an
    existing `settings.json` still parses.
- **Decision:** the drawer gains an eighth section, **Units**, and it is the **single** place units
  are set; the unit controls leave Settings → Appearance (a pointer hint stays) and the Depths
  section loses *Soundings in feet*.
  - **Rationale:** three surfaces edited the same fields (Appearance pane, Depths quick toggle, and
    a second path via the S-52 preset).  One section shows the four active chart units first and
    then the ten placeholders as **read-only** `ui-defrow` rows labelled "Reserved / not yet wired"
    — no picker for a field nothing reads (the `tide_current_source` precedent) and no readout
    anybody would mistake for a measurement.  `units_depth` remains the preset's sounding unit, so
    one write still drives the canvas labels, the status strip and the inspector.
  - `check:telemetry` fails if `AppearancePane` or `SetupDepthsSection` regains a unit control, and
    mirrors all 13 vocabularies Rust ↔ TypeScript.
- **Decision:** a drawer `Toggle` may carry an `info` slot rendered as a **sibling** of its
  `<label>` (inside a new `.ui-toggle-row` wrapper), and the verbose class-list copy moves into a
  `Popover` (`SetupInfoPopover`, `triggerMode="hover"`, `ⓘ`, `triggerLabel="About <title>"`).
  - **Rationale:** a button nested in a `<label>` is activated together with the labelled control,
    so the trigger cannot live inside the row's label; the wrapper owns the separator and the hover
    fill instead.  Hover mode opens on pointer-hover **and** keyboard focus and closes on leave,
    blur or Escape, which is the accessible click/focus behaviour the density change needed.  This
    is `Popover`'s first mount, so `ui-standards.md` §4 moves it out of the unmounted list.
  - **Geometry, measured:** the drawer section is 320 px wide and `overflow: hidden`;
    `.ui-toggle-list` was `overflow: hidden` and `.ui-popover` was 340 px, so the panel could not
    fit.  `.ui-popover` is now `min(280px, 82vw)` and `.ui-toggle-list` is `overflow: visible` with
    `:first-child` / `:last-child` row corner rounding — component-sheet rules only, **no new
    token** (`check:tokens` stays 148/4).
  - The Chart Features hint now says the switches gate **geometry only** while the `mud` / `sand` /
    `clay` seabed labels stay under Text & Symbols (`text_other`); the gate asserts the words.
- **Verification:** `cargo test --lib` **257 passed / 0 failed / 2 ignored**; `cargo check
  --all-targets` 0 warnings (operator's `tauri dev` tree stopped first — mistake §24);
  `npx tsc --noEmit` 0; `check:view` 376; `check:display` 314; `check:telemetry` OK;
  `check:palette` OK; `check:tokens` 148/4; `check:symbols` OK; `check:catalog` OK; `check:settings`
  6; `npm run build` exit 0 (165 modules, CSS 113.95 kB, JS 1,575.40 kB); `git diff --check` clean.
  Not run: `npm run tauri:dev` visual pass and `npm run tauri build`.  Report
  `tile-sandbox-eval/28-phase-d-slice-c-review.md`.

## [2026-12-23] Phase D Slice D — specialty chart overlay seam (BOEM lease blocks, USACE survey)

- **Decision:** specialty overlays are **separate installed archives** behind one adapter registry
  (`src/chartOverlays.ts`), not chart layers and not catalog sources.
  - **Shape:** `CHART_OVERLAY_ADAPTERS` names `boem_blocks` (`boem-blocks`) and `usace_survey`
    (`usace-survey`), each with the `overlay-vectors` slot, a namespaced `overlay-<id>` source id
    and `overlay-<id>-` layer prefix, the source-layer its tiles carry, the palette roles its two
    layers read (the scheme-calibrated `area` / `light` roles), and `installable: false`.
  - **Rationale:** the chart keeps its single active S-57 archive and its layer order
    (`CHART_INSPECT_SOURCE` stays `"chart"`, the MVT / MLT tiers and the 2-tier underlay are
    untouched); an overlay sits in the `overlay-vectors` slot **outside** `chart-base`, so the
    display-category filter and the chart layer table never see it, and its source id can never
    collide with `chart` / `mlt-backdrop` / `backdrop` / `chart-coverage`.
- **Decision:** `KNOWN_KINDS` gains `boem-blocks` and `usace-survey` as **reserved** kinds (no SQLite
  migration — `kind` is a text vocabulary in the inventory, Rule 11), `INSTALLABLE_KINDS` unchanged.
  - **Rationale:** a catalog entry may name the kind and an installed archive of it is what the
    adapter claims; `installability` refuses with the kind in the reason, so the seam is the whole
    contract a future installer plugs into.  **No second installer UI is built** — the adapter
    resolves against the inventory and reports `not-installed` until such an archive exists.
- **Decision:** the tile protocol needs no change — an overlay source addresses
  `routepro-tile://<archive_id>/{z}/{x}/{y}`, which `installed_tile` already answers for any
  installed archive by id.
- **Decision:** `buildChartStyle(..., overlays)` adds a vector source per overlay (the archive's
  own zoom range / bounds and its `tile_type` through `vectorSourceEncoding`, so an MLT overlay
  declares its encoding and an MVT one stays silent) plus a translucent fill
  (`OVERLAY_FILL_OPACITY = 0.18`) and an outline, pushed to `overlay-vectors` **after** the
  coverage outlines.  An overlay draws whether or not a chart archive is active.
- **Decision:** the plan owns the overlay identity — `DisplayPlan.overlays` (sorted by adapter id),
  sources after `chart-coverage`, and a plan key of `<id>:<archive_id>` — so installing or showing
  an overlay is a `reconcile` rebuild and hiding it leaves the plan byte-identical; Apply builds
  the style from `plan.overlays` and never re-derives.
- **Decision:** click-to-inspect admits the overlay's own source beside the chart's
  (`isInspectableFeature`: `CHART_INSPECT_SOURCE` **or** `OVERLAY_INSPECT_SOURCES`), and nothing
  else — the underlay, the backdrop, the coverage outline and an unregistered `overlay-*` stay out.
  The overlay rows carry the overlay's own source-layer, so the existing panel needs no change.
- **Decision:** visibility is a persisted preference (`show_boem_blocks` / `show_usace_survey`,
  default true) mapped by `overlayVisibilityFromSettings`; the acknowledgement states that no
  overlay archive is installed.  An adapter with no archive resolves `not-installed` whatever the
  switch says — the switch is a preference, not an installation.
- **Decision (units polish, item 3, kept small):** add the `time_zone` placeholder
  (`local` | `utc`, `local` first — every timestamp prints local time) and record the
  **control-shape direction** in the Units section doc: a unit is a labelled vocabulary → a
  `RadioGroup` (a `Combobox` only if a vocabulary grows past a handful of entries), while the one
  boolean (`round_soundings`) is a `Toggle`.
- **Verification:** `cargo test --lib` **259 passed / 0 failed / 2 ignored**; `cargo check
  --all-targets` 0 warnings (operator's `tauri dev` tree stopped first — mistake §24);
  `npx tsc --noEmit` 0; `check:view` 388; `check:display` 318; `check:telemetry` OK;
  `check:palette` OK; `check:tokens` 148/4; `check:symbols` OK; `check:catalog` OK; `check:settings`
  6; `npm run build` exit 0 (166 modules, CSS 113.95 kB, JS 1,579.59 kB); `git diff --check` clean.
  Not run: `npm run tauri:dev` visual pass and `npm run tauri build`; no overlay archive can be
  installed in this build, so the drawn path is gate-verified, not painted.  Report
  `tile-sandbox-eval/29-phase-d-slice-d-review.md`.

## [2026-12-23] Reader Headroom & Viewport-Scoped Multi-Cell Selector (Phase D Slice E1)

- **Decision:** `OPEN_READER_CAPACITY` 4 → **8** in `src-tauri/src/chart_store.rs`.  The Phase 1
  spike budget of four was sized for one active archive plus one underlay; a composited same-band
  set is the active chart + up to four cells + the coarser underlay, so four slots would evict on
  every tile of a full set.  The 8-slot ceiling still bounds memory (≈ +131 KB private commit per
  handle, measured) and the three constant-coupled LRU tests now assert against the constant
  (`lru_capacity_evicts_in_access_order` asserts `8`, `store_keeps_at_most_the_capacity_and_evicts_the_oldest`
  walks `OPEN_READER_CAPACITY + 1` activations).
  - **Rationale:** the last operator session (`tauri-master-template.log`, 2026-12-23) logged **77
    `evicted open reader`** lines with only two archives in play — the reader LRU was already the
    first thing a composited set would thrash.  **No SQLite migration**: nothing new is persisted.
- **Decision:** the compositing rule is a **pure module** (`src/chartComposite.ts`) mirroring
  `chartMltBackdrop.ts`, not a branch in `ChartView` or `buildChartStyle`.
  - **Rationale:** the rule is unit-testable through `npm run check:display` (added to its
    `pureFiles` list) and the plan/style wiring of E2 reads one decision rather than re-deriving it.
- **Decision:** **same-band only, anchored on the active archive's `band_priority`**; cross-band
  stays the single `mlt-backdrop` tier.  MVT rows are counted, never composited; an unrecorded band
  (`band_priority === null`) composites nothing.
  - **Rationale (measured on the installed corpus: 341 archives, 331 MLT, 10 unbanded MVT):**
    same-band cells are **disjoint** (0 overlapping pairs in any banded group) and clip features
    **exactly at the cell edge** (a decoded z12 seam between US4LA1FI and US4LA1FJ carried 0
    duplicate signatures in 1,873 features), so compositing them adds information and needs no
    merge/dedup path.  Cross-band cells are different generalisations of the same coast (`oscl`
    90,000 coastal vs 22,500 approach, 0 duplicate signatures), so compositing two bands would only
    double-draw.  The ten MVT archives do overlap each other — they stay out entirely.
- **Decision:** the **zoom deadband is a floor-band hysteresis** (`min_zoom <= zoom` to enter,
  `zoom >= min_zoom - COMPOSITE_ZOOM_DEADBAND` to stay), not a caller-supplied previous zoom.
  - **Rationale:** stateless and deterministic, and it targets the real thrash source: the band
    policy's one-zoom `BAND_FLOOR_GRACE` makes two bands eligible across one zoom step, so a hover
    at the floor would otherwise re-select on every settle.
- **Decision:** **sticky slots** inside the viewport padded by `COMPOSITE_KEEP_MARGIN = 0.15` of
  its own span; entering a seat also needs a **positive overlap area** (a cell merely touching the
  edge adds no pixel).  Ranking: view overlap → smaller extent → archive id; cap
  `MAX_COMPOSITED_CELLS = 4`; seated cells are always emitted in rank order.
  - **Rationale:** four cells cover 0.90–1.00 of the frame at the nominal band zooms (60 sampled
    views); the residual at the one-zoom grace edges stays the coarser underlay's job.  Sticky
    slots keep a pan along a seam from rebuilding the style.
- **Decision (deferred, deliberate):** `MAX_TILE_CACHE_SIZE` / `MAX_TILE_CACHE_ZOOM_LEVELS` are
  **untouched** in E1.  They are pinned by `check:display` and nothing in this slice adds a source,
  so raising them here would be a speculative change with no consumer; the raise lands in E3 with
  the same gate literals when the composited sources are actually wired.
- **Verification:** `cargo test --lib` **259 passed / 0 failed / 2 ignored**; `cargo check
  --all-targets` 0 warnings (operator's `tauri dev` tree stopped first — mistake §24); `npx tsc
  --noEmit` 0; `check:display` **342** (was 318 — 24 compositing assertions); `check:view` 388;
  `check:telemetry` / `check:palette` / `check:symbols` / `check:catalog` OK; `check:tokens` 148/4;
  `check:settings` 6; `npm run build` exit 0 — 166 modules, CSS 113.95 kB, JS 1,579.59 kB (bundle
  unchanged: nothing imports the selector yet); `git diff --check` clean.
  Report `tile-sandbox-eval/30-phase-d-slice-e1-review.md`.
- **Not run:** `npm run tauri:dev` visual pass and `npm run tauri build`; the compositing feature is
  not wired to the map until E2, so no frame changes in this slice.

## [2026-12-23] Viewport-Scoped Same-Band Cell Compositing Wired (Phase D Slice E2)

- **Decision:** the composited set is **display-only state carried by the plan**, exactly like the
  underlay: `DisplayPlan.compositedCellIds` (rank order) enters `planKey`, `diffDisplayPlan`
  (membership change → `archive` rebuild) and `AppliedDisplay` (measured back from the live
  `mlt-cell-*` sources, tile URL first, source key as the fallback).  `plan.sources` order is
  `chart → mlt-cell-<id> → mlt-backdrop → backdrop → chart-coverage → overlay-<id>`.
  - **Rationale:** one owner for the structure (Decide), one place that measures it (Apply) —
    a drifted or hand-edited style comes back as a `reconcile`, and the active archive stays the
    only active one for status, the strip and auto-switch.
- **Decision:** the same-band tier is assembled **role-major** by a pure helper
  (`chartMltStyle.transposeMltLayersByRole`): for each role, the active cell's layer then each
  composited cell's in plan order.
  - **Rationale (measured):** same-band cells clip their features exactly at their own edge, so a
    contiguous per-cell stack leaves one cell's fill able to paint over a neighbour's linework on
    the one-pixel seam they share.  Role-major makes the seam order-independent and drops or
    duplicates nothing (gated).
- **Decision (fixes a latent defect):** the display-category filter resolves every tier through the
  canonical `mlt-<role>` id (`mltCanonicalLayerId`) instead of stripping `mlt-backdrop-` off the
  id.  The old strip produced `areas` / `text` / `area-patterns`, which are **not** in the category
  table (unregistered → Base), so the underlay tier silently ignored the display category — its
  `mlt-backdrop-text` drew in Base and its `mlt-backdrop-area-patterns` drew in Standard.  Now the
  underlay, the active chart and every composited cell answer the same keys.
- **Decision:** click-to-inspect admits `mlt-cell-*` beside `chart` and the overlays (the underlay
  and everything else still refused), and takes an optional `rankOf`
  (`compositedInspectRank`: chart → composited cells in plan order → overlays) applied as a stable
  sort **before** the dedupe.
  - **Rationale:** `queryRenderedFeatures` returns hits in layer paint order, which role-major
    interleaving shuffles; the rank makes the winner the finest chart actually drawn and leaves the
    no-rank call byte-identical (existing tests unchanged).
- **Decision:** `ChartView` runs the selector inside the existing debounced settle beside
  `decideMltBackdrop` (one `logDebug` trace each, one shared trigger, one rebuild at most per
  camera rest), passing the applied cells back as the sticky slots.  The applied/next comparison is
  order-insensitive (`sameCellIds`) because the measured read-back sorts its ids while the plan
  keeps rank order.
- **Decision (deferred, deliberate):** `MAX_TILE_CACHE_SIZE` / `MAX_TILE_CACHE_ZOOM_LEVELS` stay
  512 / 4 in this slice.  The live pass with four composited cells logged **0 reader evictions**
  and no map error, so raising the MapLibre cache budget is not yet evidenced; it stays an E3 item
  with its `check:display` literals.
- **Verification:** `cargo test --lib` **259 passed / 0 failed / 2 ignored**; `cargo check
  --all-targets` 0 warnings (dev tree stopped first — mistake §24); `npx tsc --noEmit` 0;
  `check:view` **414** (was 388); `check:display` **359** (was 342); `check:telemetry` /
  `check:palette` / `check:symbols` / `check:catalog` OK; `check:tokens` 148/4; `check:settings` 6;
  `npm run build` exit 0 — 166 modules, CSS 113.95 kB, JS 1,586.26 kB; `git diff --check` clean.
  Live `npm run tauri:dev` (restarted after the gates): style built —
  `sources backdrop,mlt-backdrop,chart,mlt-cell-f04c40fe…,mlt-cell-94efb703…,mlt-cell-feb8d6a1…,mlt-cell-3a0e414e…,chart-coverage,
  layers 70`, 80 new log lines, 0 errors, 0 map errors, **0 `evicted open reader`**.
  Report `tile-sandbox-eval/31-phase-d-slice-e2-review.md`.
- **Not verified:** the interactive LOOP / Mississippi Delta seam pan (the operator's gesture) and
  `npm run tauri build`; still owed from Slice D: the Overlays group visual pass.

## [2026-12-23] Setup Modal Cleanup & Units Menu Finish

- **Decision:** the Settings window carries **app-level preferences only** (alerts, the vessel
  record, tray & startup).  Its four remaining chart-operational controls were evicted:
  `chart_zoom_controls` → the drawer's **Display** section, `chart_stale_after_days` and
  `chart_conversion_auto` → the drawer's **Charts** section (`CatalogPreferences`), and the Day /
  Dusk / Night `RadioGroup` was dropped outright (the drawer's Display section already owns it and
  the scheme also sets the UI theme).  `AppearancePane` keeps `theme` as a read-only `DefRow`
  (never a `Badge` — Rule 7 §7) and two pointer paragraphs.
  - **Rationale:** one owner for every chart operation (the drawer) instead of two surfaces that
    can disagree; `check:telemetry` and `check:catalog` now fail if a chart control reappears in
    Appearance, and the Settings window no longer receives the zoom-controls preference at all.
- **Decision:** the moved controls keep their persisted fields and their writers
  (`App.tsx` `changeZoomControls` / `changeCatalogStaleAfterDays` / `changeAutoConvert`, threaded
  `ChartView` → `SetupDrawer` → section) — **no settings field renamed, no migration**, the
  Rust↔TS mirror checks untouched.
- **Decision (Units control shape):** a **two-option** unit is a compact `Toggle` row (`Distance in
  kilometres`, `Depth and soundings in feet`, `Speed in kilometres per hour`; the off state is the
  other identifier, both names in the `info` popover); `round_soundings` stays a `Toggle`; a
  vocabulary of **three or more** options is a `Combobox` select when one is presented — never a
  radio row and never a toggle.  The rule is recorded in the section doc and the rules; the
  reserved placeholders stay **read-only rows** (no picker that nothing reads).
  - **Rationale:** the drawer's own density convention ("Switch 12" rows) — four large radio
    blocks were the only radios left in the drawer and read heavier than their neighbours; the
    gate now asserts no `RadioGroup` in the Units section.
- **Decision:** the reserved rows print the stored identifier in words — `date_format` **US Format**
  / **ISO**, `time_format` **AM/PM (12h)** / **24-hour**, `time_zone` **System (local)** / **UTC**.
  The **identifiers, vocabularies and defaults are unchanged** (`iso`, `locale`; `24h`, `12h`;
  `local`, `utc`), so `DEFAULT_SETTINGS` and the Rust↔TS mirror stay byte-identical.
  - **Rationale:** the task asked the schema and rows to "reflect" those labels; renaming the
    identifiers would normalise saved records to a different default (Rust `normalize_choice`
    falls back to the first entry), so only the printed names moved.  Recorded as the deliberate
    reading.
- **Copy fix (surfaced by E2):** the Charts section still said "one archive is drawn at a time —
  adjacent installed archives are not stitched"; it now says the active archive owns status /
  auto-switch / inspect and same-band neighbours are composited beside it.
- **Verification:** `cargo test --lib` **259 passed / 0 failed / 2 ignored**; `cargo check
  --all-targets` 0 warnings (dev tree stopped first — mistake §24); `npx tsc --noEmit` 0;
  `check:view` 414; `check:display` 359; `check:telemetry` OK; `check:palette` OK; `check:tokens`
  148/4; `check:symbols` OK; `check:catalog` OK; `check:settings` 6; `npm run build` exit 0 — 166
  modules, CSS 113.95 kB, JS 1,587.27 kB; `git diff --check` clean.
  Report `tile-sandbox-eval/32-settings-cleanup-units-review.md`.
- **Not verified:** the visual pass in the dev tree (Settings → Appearance pointer pane; drawer →
  Display zoom switch / Charts preferences / Units toggles) and `npm run tauri build`.

## [2026-12-23] Eleven Saved-for-Future-Readouts Units Wired to Settings

- **Decision:** the eleven previously read-only preferences are now **interactive controls** in
  the drawer's Units section: nine compact `Toggle` rows (`units_height`, `units_temperature`,
  `units_pressure`, `units_fuel`, `date_format`, `time_format`, `time_zone`, `bearing_mode`,
  `sailing_calc`) and two `Combobox` selects (`units_wind_speed`, `position_format` — the
  three-option vocabularies), under the heading **"Saved for future readouts"** with one note that
  they are saved in settings and nothing consumes them yet.
  - **Rationale:** the controls were persisted and validated but read-only; wiring them lets an
    operator set them now and keeps the UI honest with the note and the heading (no readout is
    implied).  The 3+ option rule from the previous slice is now realised: those two are
    `Combobox` selects, never radios or toggles.
- **Decision:** **one writer** — `SetupUnits.onReservedChange(patch: Partial<UnitPlaceholderSettings>)`
  threaded App → ChartView → SetupDrawer (`units` object) → section; `App.tsx` `changeReservedUnit`
  is a one-key patch through `saveSettings`, no-op on an unchanged value, acknowledging "Saved — no
  readout consumes this preference yet."  No settings field renamed, no schema change, no
  migration; vocabularies, identifiers, defaults and the Rust↔TS mirror checks are untouched.
- **Decision:** typed `ReservedToggle` / `ReservedSelect` tables carry `checked` / `value` /
  `patch` closures per row instead of a computed key — every identifier is checked by tsc, no
  `as` cast; a select's `patch` falls back to the vocabulary's first entry on an unknown string,
  mirroring Rust's `normalize_choice`.
  - **Rationale:** a computed key over the field union widens to `string` in TypeScript; closures
    keep the union types and the fallback explicit.
- **Decision:** a select keeps a local **filter draft** (the `UnitConverterModal` pattern) that
  re-seeds from the saved value, and writes **only on commit** (`onSelect`) — typing filters the
  list, a half-typed fragment never saves settings.
- **Gate (`check:telemetry`):** the Units block now demands the new heading, both tables, the nine
  toggle titles, both select labels, `Combobox`, the wiring needles and the App writer, and asserts
  **no** `RadioGroup`, no inline `description` on a `Toggle`, and **no** `ui-defrow` left; the
  Rust↔TS vocabulary mirror checks are unchanged.  Rules/docs updated (`ui-standards` §4d,
  `MASTER_GUARDRAILS` Rule 7, `tauri-standards` Rule 7, `AGENTS.md`, the `settings.rs` /
  `types.ts` / `SetupDrawer.tsx` comments) — no "Reserved / not yet wired" string survives outside
  the evaluation record.
- **Verification:** `cargo test --lib` **259 passed / 0 failed / 2 ignored**; `cargo check
  --all-targets` 0 warnings (dev tree stopped first — mistake §24); `npx tsc --noEmit` 0;
  `check:view` 414; `check:display` 359; `check:telemetry` OK; `check:palette` OK; `check:tokens`
  148/4; `check:symbols` OK; `check:catalog` OK; `check:settings` 6; `npm run build` exit 0 — 166
  modules, CSS 113.95 kB, JS 1,589.25 kB; `git diff --check` clean.
  Report `tile-sandbox-eval/33-reserved-units-controls-review.md`.
- **Not verified:** the visual pass in the restarted dev tree (flip a Units switch, confirm the
  toast and that the value survives a restart) and `npm run tauri build`.

## [2026-12-23] Units Toggle Rows Show the Active Value

- **Decision:** every binary unit toggle is titled with the **setting** and shows the **value in
  effect** in a new optional `Toggle` `state` slot — `Distance (nm)` / `Distance (km)`,
  `Depth & soundings (m)` / `(ft)`, `Speed (kt)` / `(km/h)`, `Height (m)` / `(ft)`, `Temperature
  (°C)` / `(°F)`, `Pressure (hPa)` / `(inHg)`, `Fuel volume (L)` / `(gal)`, `Date format (ISO)` /
  `(US)`, `Time format (24h)` / `(AM/PM)`, `Time zone (Local)` / `(UTC)`, `Bearings (True)` /
  `(Magnetic)`, `Sailing (Rhumb line)` / `(Great circle)`; `Round soundings` stays a plain
  `Toggle`.  The parenthetical is the *display* text (`km/h`, `°C`, `US`), never the stored
  identifier (`kmh`, `f`, `locale`) — `SPEED_STATE_TEXT` and each row's `names` map hold the
  operator-facing form.
  - **Rationale:** the row said what flipping the switch *would* do ("Distance in kilometres");
    the operator wants to read what is active without opening the popover, and the old title went
    stale the moment the value changed.
- **Decision:** the accent/muted colour is a `ui-toggle__state` class flipped by the switch's own
  `checked` state (`ui-toggle__state--on`): `var(--text-faint)` off, `var(--accent-bright)` on —
  the switch's "on" colour as readable text on a dark surface.  **No new token**, no `theme.css`
  edit (`check:tokens` stays 148/4); the `Toggle` primitive gains one optional `state?: ReactNode`
  prop rendered inside `ui-toggle__title` (a sibling of the switch, so the label stays one click
  target).
- **Decision:** identifiers, defaults, vocabularies and the Rust↔TS mirrors are **unchanged** —
  this is presentation only (no `settings.rs` edit, no migration).  The two `Combobox` selects
  (`units_wind_speed`, `position_format`) already print their label and are untouched.
- **Gate (`check:telemetry`):** the Units block now demands `title="Distance"` + `activeState`
  call sites, the nine `label: "…"` rows, the printed value names, `row.names[value] ?? value`,
  the `Toggle` `state` slot and the two-token `.ui-toggle__state` rule (plus a no-raw-colour
  assertion over that rule slice); `RadioGroup`-absence and compact-row checks kept.
- **Verification:** `cargo test --lib` **259 passed / 0 failed / 2 ignored**; `cargo check
  --all-targets` 0 warnings (dev tree stopped first — mistake §24); `npx tsc --noEmit` 0;
  `check:view` 414; `check:display` 359; `check:telemetry` OK; `check:palette` OK; `check:tokens`
  148/4; `check:symbols` OK; `check:catalog` OK; `check:settings` 6; `npm run build` exit 0 — 166
  modules, CSS 114.14 kB, JS 1,589.69 kB; `git diff --check` clean.
  Report `tile-sandbox-eval/34-units-active-state-labels-review.md`.
- **Not verified:** the visual pass (toggle a row, watch the parenthetical flip value and colour)
  and `npm run tauri build`.

## [2026-12-23] BOEM / USACE Overlay Archives Installable Through the Ordinary Flow

- **Decision:** `INSTALLABLE_KINDS` grows from `["s57-pmtiles"]` to
  `["s57-pmtiles", "boem-blocks", "usace-survey"]`; `KNOWN_KINDS` stays at 6 and the display tiers
  (`raster-tiles`, `bathymetry`, `radar`) stay catalog-only — `installability()`'s logic is
  unchanged, so their refusal still names the kind and the installable set.
- **Decision:** a new `OVERLAY_KINDS` + `is_overlay_kind(kind)` marks the two overlay kinds, and
  the store enforces "never the active chart" in two places: `commit_staged` computes
  `activated = !overlay && (force_active || previous_was_active || active_now.is_none())` (so an
  overlay install never flips the active pointer — not even on an empty inventory) and
  `activate_installed_inner` refuses an overlay archive with a reason naming its kind.  The
  TS mirror `isOverlayArchiveKind(kind)` filters overlay kinds out of `chartDisplayPlan`'s
  viewport-switch candidates.
  - **Rationale:** an overlay archive is drawn above the chart by the adapter seam; letting it
    hold `is_active` would make the view, the status strip, click-to-inspect and auto-switch
    follow a BOEM/USACE archive as if it were the chart.  Both guards keep the invariant the
    overlay seam was built on.
- **Decision:** **no second installer UI.**  The catalogue / `Install chart archive file…` flow
  installs an overlay archive once its entry carries the overlay kind (`kind_installable` follows
  `installability`, `plan_install` accepts it).  A file picked outside a catalog still records the
  default chart kind — the kind travels on the catalog entry; recorded in `chartOverlays.ts`.
- **Copy that changed with the behaviour:** the Charts-section overlay popover/hint ("add one
  through Chart catalog… or Install chart archive file…"), the App visibility toasts ("applies
  whenever a boem-blocks archive is installed"), `settings.rs` / `types.ts` comments and the rule
  surfaces (`MASTER_GUARDRAILS` Rule 7, `tauri-standards` Rule 7, `AGENTS.md`) no longer claim the
  build installs S-57 charts only or refuses the overlay kinds.
- **Verification:** `cargo test --lib` **260 passed / 0 failed / 2 ignored** (the new store test
  `an_overlay_archive_installs_from_the_catalog_and_is_never_the_active_chart` covers catalog
  view → plan → install on an empty inventory → refused activation → a chart beside it becomes
  active); `cargo check --all-targets` 0 warnings (dev tree stopped first — mistake §24);
  `npx tsc --noEmit` 0; `check:view` 414; `check:display` **361** (359 → +2: resolveOverlays
  transitions + overlay row never a switch candidate); `check:telemetry` OK; `check:palette` OK;
  `check:tokens` 148/4; `check:symbols` OK; `check:catalog` OK; `check:settings` 6;
  `npm run build` exit 0 — 166 modules, CSS 114.14 kB, JS 1,589.89 kB; `git diff --check` clean.
  Report `tile-sandbox-eval/35-overlay-installer-hook-review.md`.
- **Not verified:** a live GOA BSEE install — no overlay archive or manifest exists on this
  machine, so the end-to-end proof is the store test plus the gates.

## [2026-12-23] Staged Specialty Overlay Ingest (BOEM / USACE, Slice 1)
- **Decision:** specialty overlay archives enter the store through one Rust-owned staged ingest
  (`src-tauri/src/chart_specialty.rs`: `sniff_specialty` / `ingest_specialty`, commands
  `sniff_specialty_archive` / `ingest_specialty_archive`) — sniff → stage → verify → commit → receipt —
  for **baked `.pmtiles` pass-through only**.  GeoJSON / GeoPackage / Shapefile are refused with
  `bake-required`; no converter, no GDAL, no external CLI is invoked in this slice.
- **Decision:** the kind is classified from the archive itself (`classify_overlay_kind`: metadata
  `overlay_kind` / `kind` and the measured `vector_layers` carrying `boem_blocks` / `usace_survey`),
  and an explicit operator choice (`auto` default in the UI) is a **check, not a claim** — a
  contradiction is `kind-mismatch`, two kinds is `ambiguous`, neither is `unrecognised`.
- **Decision:** storage is the existing flat layout — `charts/chart-<archive_id>.pmtiles` plus the
  provenance receipt `charts/specialty/<archive_id>.json` (schema v1).  **No SQLite migration**: the
  inventory row is the truth, the receipt is provenance whose write failure is recorded without
  rolling the install back (`receipt_written: false`).
- **Decision:** same-kind semantics — one overlay archive per kind (`resolveOverlays` keeps one).  A
  new archive of an installed kind supersedes the previous row **in the same transaction** as the
  commit (`delete_archive_tx`) and its file is retired into `.obsolete` afterwards; identical bytes
  for an installed id answer `already-installed` with no write.  `is_active` is never touched
  (`force_active = false`, `is_overlay_kind` asserted in `ChartStore::commit_specialty`).
- **Decision:** a hash proves bytes, not meaning — `source_sha256` (sniff + staged-copy comparison),
  `output_sha256` (the copy actually served) sit beside the **structural** gate that runs before the
  commit: `ChartArchive::open`, archive-id equality, the adapter `sourceLayer` present in
  `vector_layers`.
- **Decision:** the UI is a panel inside the existing pipeline dialog (`SpecialtyIngestPanel.tsx` in
  `ChartPipelineModal`), not a second installer — `safeDragDrop` (rect-gated, `devicePixelRatio`
  scaled) plus `pickFile`, `Combobox` kind, `Spinner` / `Toast`, `ui-defrow` facts, `onLog` into the
  rolling log, `disabled={working}`.  All file I/O stays in Rust (Rules 1/2/11).
- **Rationale:** specialty overlays are regional context layers, not chart cells.  A staged,
  verified, inactive commit keeps the active-chart invariant and the overlay seam intact, and the
  pass-through boundary keeps a conversion toolchain out of the binary until Slice 2 proves it is
  needed.
- **Verification:** `cargo test --lib` **266 passed / 0 failed / 2 ignored** (6 new
  `chart_specialty` tests: classification matrix, sniffer hashing, refusal/zero-writes, happy-path
  inactive install + receipt, duplicate `already-installed`, same-kind replace); `cargo check
  --all-targets` 0 warnings (dev tree stopped first — mistake §24); `npx tsc --noEmit` 0;
  `check:view` / `check:display` / `check:telemetry` / `check:palette` / `check:symbols` /
  `check:catalog` OK (commands 12 → 14, new §3c block); `check:tokens` 148/4; `check:settings` 6;
  `npm run build` exit 0 — 166 modules, CSS 114.14 kB, JS 1,600.28 kB; `git diff --check` clean.
  Report `tile-sandbox-eval/36-specialty-ingest-slice1-review.md`.
- **Not verified:** a live drop / pick of a real BOEM or USACE `.pmtiles` — no such archive exists
  on this machine, so the proof is the six tests plus the gates; `npm run tauri build` still owed.

## [2026-12-23] Specialty Drop Zone on the Catalog Modal (Entry Point)
- **Decision:** the specialty overlay ingest is entered from `ChartCatalogModal` — a compact
  `Card variant="sunken"` drop zone (plus `pickFile`) near the top — not only from inside the
  pipeline dialog.  A drop or pick calls `openSpecialtyPipeline(path)`, which opens
  `ChartPipelineModal` in **specialty mode** with `specialtySeed = { path, kind: null }` and an
  empty `entries` list; the panel, the rolling `role="log"` and `onInstalled` → `pipelineFinished`
  run in the one dialog.
- **Decision:** the Download → Convert → Install state machine is not touched and never starts in
  specialty mode — the session effect returns early, `autoConvert` refuses, `working` is false and
  the stage chrome is hidden (Close only).  `entries: []` is the signal no ENC entry is selected.
- **Decision:** one drop hook — `src/fileDrop.ts` `useFileDropZone` wraps `safeDragDrop` and accepts
  a drop only inside the caller's rectangle (position ÷ `devicePixelRatio`); the catalog modal and
  the specialty panel both use it, so the maths is not copied (Rule 12).
- **Rationale:** a specialty archive is not a catalog selection; making the operator pick a chart
  entry (or hunt inside an ENC run) to install an overlay was the wrong door.  The catalog modal is
  where archives are managed, so it is where a dropped archive should be recognised.
- **Verification:** `npx tsc --noEmit` 0; `check:view` / `check:display` / `check:telemetry` /
  `check:palette` / `check:symbols` / `check:catalog` OK (new `fileDrop` block, specialty-mode
  invariants, catalog entry-point pins); `check:tokens` 148/4; `check:settings` 6; `npm run build`
  exit 0 — 166 modules, CSS 114.14 kB, JS 1,602.54 kB; `git diff --check` clean.  No Rust file
  changed, so `cargo test --lib` / `cargo check --all-targets` were not re-run (green at `12101a5`:
  266 passed / 0 failed / 2 ignored, 0 warnings).  Report
  `tile-sandbox-eval/37-specialty-drop-zone-catalog-review.md`.
- **Not verified:** the live drop / pick pass on the catalog modal and `npm run tauri build`.

## [2026-12-23] Chart Role Separation (Pass 2), Pan/Zoom Flash Fixes and Overlay Labels
- **Decision:** every viewport selector keys off `ChartCoverage.role === "overlay"` (derived in Rust
  from `kind`, never stored) — `decideSwitch`, `pickChartForView`, `selectCompositedCells`,
  `decideMltBackdrop`, and the chart-coverage source/plan ids; `resolveOverlays` additionally
  requires the adapter kind.  Overlay archives are never outlined as chart coverage.
- **Decision:** click-to-inspect defaults to the chart only; `overlay_inspect` (persisted, default
  `false`, `#[serde(default)]`, no migration) opts an installed overlay's features into the rows,
  ranked after the chart rows.  The toggle lives in the Charts overlay group.
- **Decision:** overlay layers carry `minzoom` (adapter `minZoom`), an opacity ramp into
  `OVERLAY_RAMP_FULL_ZOOM`, and a collision-aware `symbol` label layer where the adapter declares a
  `labelField` (`ac_label` for BOEM, `null` for USACE) — `overlayLayerIds` / `overlayLabelLayerId`
  are the one id source the builder and the visibility switch share.
- **Decision:** an absent style (`map.getStyle()` is `undefined` while MapLibre `!_loaded`) is "not
  measurable", not an empty structure: `readAppliedDisplay` returns the tracked identity (Fix A).
  An unchanged status refresh does not call `setStatus` (Fix B), the tier bump is held while an
  auto-switch is in flight (Fix C) and re-bumped when the switch did not land (M1).
- **Decision:** the rebuild trace is `logDebug` and never prints the structural planKey (it embeds
  every installed coverage archive id); only the `readAppliedDisplay inconsistent` drift trace stays.
- **Rationale:** after `b550463` a pan/zoom with hidden overlays flashed once per real rebuild and
  twice when a mid-load effect re-run read an empty style as drift — a false reconcile.  The fixes
  remove the false rebuild without changing the intended one-rebuild-per-archive/cell change.
- **Verification:** `cargo test --lib` 268 / 0 / 2; `cargo check --all-targets` 0 warnings;
  `tsc` 0; `npm run build` exit 0; `check:catalog` / `check:display` / `check:view` /
  `check:telemetry` / `check:palette` / `check:tokens` / `check:symbols` / `check:settings` OK;
  `git diff --check` clean.  Report `tile-sandbox-eval/38-chart-role-pass2-flash-review.md`.
- **Not verified:** live `tauri:dev` seam check and `npm run tauri build`.

## [2026-12-25] UI / Light-Theme Contrast Polish Pass

- **Decision:** the specialty drop target is one shared `App.css` class family,
  `chart-catalog__dropzone` (+ `--active`), on the existing `Card variant="sunken"` in both
  `ChartCatalogModal.tsx` and `SpecialtyIngestPanel.tsx` — dashed `--border-strong` rim over the
  sunken well, accent rim + `--surface-raised` on hover, accent rim + `--accent-soft` + the
  `--accent-ring` halo under `--active` while `dragActive` / `specialtyDragActive` is true.  Tokens
  only (the catalog gate fails any raw colour past `.chart-catalog__head`); no new token, no inline
  style, no new component.
- **Decision:** the pipeline overlay section's heading reads
  `Specialty overlay archives (BOEM / USACE) - DROP ZONE`.  The catalog modal heading is unchanged —
  `check:catalog` needles it by exact string, and the two surfaces are separate entry points.
- **Decision:** the light remap moved one step deeper on surfaces and borders only, no text token
  touched: `--surface-canvas` #f1f5f9 → #e8eef4, `--surface-sunken` #f8fafc → #eef2f7,
  `--surface-raised` #eef2f7 → #e2e9f1, `--surface-canvas-glow` #e2e8f0 → #d8e1ec, `--border`
  #cbd5e1 → #a9b8ca, `--border-strong` #94a3b8 → #7b8ca1, `--border-subtle`
  rgba(148, 163, 184, 0.6) → rgba(100, 116, 139, 0.5).  Mirrored into `docs-site/src/css/tokens.css`
  (the parity mirror) and `index.html`'s first-paint canvas.
- **Measured (Node WCAG 2.x relative luminance):** `--border` against the white card 1.48:1 →
  2.02:1; `--border-strong` against white 2.56:1 → 3.44:1 (clears the 3:1 non-text floor);
  `--text-faint` on the new sunken well 6.74:1; `--accent-bright` on the new raised surface 4.85:1;
  `--text` on the new canvas 15.27:1.  Dark tokens untouched, so the dark Chart catalog keeps its
  measured contrast.
- **Rationale:** on desktop light mode the white card sat on near-white canvas behind a 1.48:1 rim
  with a #f8fafc well that was indistinguishable from the card, and the drop zone had no visual
  target state at all.
- **Verification:** `npx tsc --noEmit` 0; `npm run build` exit 0 (169 modules, CSS 114.63 kB, JS
  1,608.23 kB); `check:tokens` 148/4, `check:palette`, `check:telemetry`, `check:catalog`,
  `check:view`, `check:display`, `check:symbols`, `check:settings` all OK; built CSS carries the
  three dropzone rules flat (no descendant-scoped component selector); `git diff --check` clean.
- **Not verified:** live light-theme pass over the catalog modal and the pipeline specialty dialog in
  `npm run tauri:dev` — the rendered look of the new rim / hover / drag states is owed there.


## [2026-12-25] Drop-Zone Callout, Secondary-Button Contrast and the Stale Conversion-Pending Count

- **Decision (bug — root cause):** `isDownloadedPendingConversion` in `ChartCatalogModal.tsx` read
  `conversion_state !== "ready"`, a negative test against a **three-value** vocabulary
  (`"not-required" | "pending" | "ready"`).  A pre-baked OpenWaters `.pmtiles` entry reports
  `"not-required"`, so every downloaded pre-baked bundle counted as pending — installed or not.
  It now reads `conversion_state === "pending"` and `install_state !== "installed"`.  Measured on
  the live store (`%LOCALAPPDATA%\com.adula.tauri-master-template`): 7114 catalog entries, **all**
  `openwaters-enc` / `pmtiles`, 331 installed archives, 331 current bundles, **no `converted/`
  inbox at all** → the old predicate counted **331** (the banner's exact number, and the
  `Conversion pending` badge on installed rows such as *Acadiana Navigation Channel*); the new one
  counts **0**.  Rust was never wrong: `chart_catalog.rs` has reported `conversion_state:
  "not-required"` for non-S57 payloads since the Phase-13 review fix (asserted by the OpenWaters
  view test) — this was the leftover front-end half of that fix.
- **Decision (state):** `conversionLabel(state)` renders the three-value vocabulary in the
  operator's words (`converted` / `conversion pending` / `conversion not required`) for the
  reviewed-selection line, replacing the old binary `=== "ready" ? … : "conversion pending"`.
  `openPipeline` now also re-reads the catalog, so the rows behind the pipeline dialog and the
  pending count are current as a run opens (the modal already re-read on `open`, filter change and
  `closePipeline`).
- **Decision (drop-zone callout):** three new theme tokens, mirrored in
  `docs-site/src/css/tokens.css` — `--surface-dropzone` / `--surface-dropzone-active` (dark:
  `rgba(251, 191, 36, 0.06)` / `0.15`; light: `#fff3d3` / `#ffe6ad`).  `--surface-sunken`
  (`#eef2f7`) stays untouched for inputs, list boxes and filter controls; `.chart-catalog__dropzone`
  sits on the callout token, hover lifts only the rim to `--accent`, `--active` steps the tint and
  adds the solid accent rim + `--accent-ring` halo.  Measured (light): text-faint 6.86:1,
  text-dim 9.37:1, `--accent-bright` 5.37:1 resting / 4.85:1 active, rim 5.37:1.
- **Decision (secondary buttons):** new control tokens `--control-secondary-bg` /
  `--control-secondary-border` / `--control-secondary-ink` consumed by `.ui-btn--secondary`
  (dark mirrors the old look exactly: `#273549` / `#334155` / `#e2e8f0`; light:
  `#dce6f1` / `#4a6b8c` / `#10263c`).  One token change lifts every secondary/action button —
  *Choose overlay archive…*, *Convert downloaded bundle…*, *Check NOAA ENC catalog…*,
  *Import manifest…*, *Chart catalog…*, the Setup-drawer workspace buttons.  Measured (light):
  rim vs white card **2.02:1 → 5.57:1**, ink 12.19:1, hover `--accent-bright` 4.70:1 (above the
  4.5 floor).  Chart zoom buttons are unaffected — `.chart-zoom .chart-zoom__btn` outranks the
  variant with `--chart-*` chrome tokens.
- **Gates added (`scripts/check-chart-catalog.mjs`):** the corrected predicate needles
  (`entry.conversion_state === "pending"`, `entry.install_state !== "installed"`), a forbidden
  `conversion_state !== "ready"` check, and the drop-zone token wiring
  (`.chart-catalog__dropzone` on `var(--surface-dropzone)`, `--active` on
  `var(--surface-dropzone-active)`).
- **Verification:** `npx tsc --noEmit` 0; `npm run build` exit 0 (CSS 114.97 kB, JS 1,608.34 kB);
  `check:tokens` **158/4**, `check:palette`, `check:telemetry`, `check:catalog`, `check:view`,
  `check:display`, `check:symbols`, `check:settings` OK; `cargo test --lib` 268 passed / 0 failed /
  2 ignored (exit 0, no Rust change needed); SQL against the live store proves 331 → 0.
- **Not verified:** the rendered light-mode look of the drop zone (idle / hover / drag-active) and
  the secondary buttons in `npm run tauri:dev`, and `npm run tauri build`.

## [2026-12-25] Bare Chart Labels (Zero-Halo Test), Catalog Drop-Zone Heading and Light-Mode Small Text

- **Decision (halo switch):** the chart label halo is one exported switch in `chartPalette.ts` —
  `CHART_TEXT_HALO_WIDTH = 0` and its derived `CHART_TEXT_HALO_ENABLED` — read by both style
  builders.  At 0 the `text-halo-color` / `text-halo-width` paint is omitted outright (bare ink,
  not a width-0 halo) on all four text layers: `mlt-text` (measured `halo_color_token` /
  `halo_width`), `mlt-soundings-label`, the converted S-57 `depcnt-label` / `soundg-label`, and the
  specialty overlay label layer.  Re-enabling is one number: the halo colour stays per-mode through
  `haloFor(palette)` (light under Day's dark ink, dark under the Dusk / Night light ink) at each
  layer's calibrated width (MLT measured 0.5–2, S-57 depth labels 1.5, overlay labels 1.2).
- **Decision (tests):** `scripts/check-chart-view.mjs` now asserts the switch is 0 (418 → **423**
  checks): `mlt-text` and `mlt-soundings-label` carry no `text-halo-*` paint at runtime, both style
  modules read `CHART_TEXT_HALO_ENABLED`, and three regex guards fail an unconditional halo paint
  reintroduced into `chartStyle.ts` / `chartMltStyle.ts`.  `scripts/check-chart-palette.mjs` needed
  no change: it asserts `haloFor()` polarity and the halo token roles, which are still true and
  still required on the re-enable path.
- **Decision (heading):** the catalog modal's specialty heading now reads
  `Specialty overlay archives (BOEM / USACE) - DROP ZONE` (both drop zones share the string), and
  the `check:catalog` needle was moved to the new exact text.
- **Decision (small text):** light `--text-faint` (the ~11 px hint / metadata tier the modal's
  small copy reads) moved #475569 → **#3f4c5e**, a dark charcoal deliberately off pure #000;
  mirrored in `docs-site/src/css/tokens.css`.  Measured: white card 7.58:1 → 8.73:1, sunken well
  6.74:1 → 7.76:1, canvas 7.47:1, raised 7.13:1, drop-zone tint 7.90:1, active step 7.14:1.  Still
  a tier below `--text-dim` (#334155, 10.35:1 on white), which keeps the three-step ink hierarchy.
- **Verification:** `npx tsc --noEmit` 0; `npm run build` exit 0 (CSS 114.97 kB, JS 1,608.02 kB);
  `check:tokens` **158/4**, `check:palette`, `check:view` **423**, `check:catalog`, `check:telemetry`,
  `check:display` 369, `check:symbols`, `check:settings` OK; runtime probe through Node type
  stripping: `CHART_TEXT_HALO_WIDTH === 0`, `mlt-text` / `mlt-soundings-label` paint keys are
  `["text-color"]` only; built CSS carries `--text-faint:#3f4c5e` in the light block.
- **Not verified:** the rendered look of bare labels over Day / Dusk / Night water and land
  (`npm run tauri:dev`) — that inspection is the purpose of this pass, and it decides whether the
  switch goes back to a positive width or a per-mode step-down.

## [2026-12-25] Conservative Floored Soundings and a Darker Light-Mode Hint Tier

- **Decision (sounding labels):** `depthLabelExpression` (the one builder both chart tiers use) is
  now `["to-string", ["floor", <value in the operator's unit>]]` — whole units, never a decimal,
  never rounded up.  Metres floor the chart value; feet floor the exact `0.3048` conversion, so
  the conservative direction holds in both units (19.9 m → `19`; 19.9 m in feet → `65`; 6.1 m →
  `20 ft`, not 21).  Reached by every sounding/contour label: MLT `mlt-soundings-label`, S-57
  `soundg-label`, and the contour `depcnt-label` (same builder — no forked derivation).
  `CHART_TEXT_HALO_WIDTH = 0` is untouched; the labels still paint bare ink.
- **Decision (round_soundings):** the flag no longer changes the canvas — both modes are whole
  floored units — and it still governs the numeric readouts (`formatSoundingDepth`: "19.9 m" vs
  "20 m") and still rides in `stylePresetKey`.  Stated in the builder's doc comment rather than
  left implicit.
- **Decision (guards, verified by evaluation):** `usableDepthFilter` is unchanged — numeric or
  numeric-string attributes `>= 0` are admitted, a missing/null/non-numeric attribute answers the
  `DEPTH_VALUE_MISSING` (-1) sentinel, and a negative drying height is excluded *before* `floor`
  so it can never print a "-1" or a "0" label.  A very shallow usable depth still prints (0.4 m →
  "0"), and a numeric string ("19.9") still parses and floors.
- **Tests (`scripts/check-chart-view.mjs`, 423 → 429 checks):** the four-combination JSON
  assertions were replaced by the floored m/ft expressions, an assertion that the rounding flag
  does not alter the canvas expression, a readout assertion for `formatSoundingDepth`, and a small
  style-spec evaluator (`to-number`/`get`/`floor`/`round`/`/`/`*`/`to-string`/`>=`) that checks the
  numbers the canvas actually prints (19.9 → "19", feet → "65" and "20", "19.9" → "19", 0.4 → "0")
  plus the admission matrix (null, missing, "abc", -0.4 excluded; 19.9, "19.3", 0 admitted).
- **Decision (light small text):** `[data-theme="light"]` `--text-faint` stepped again,
  #3f4c5e → **#2d3748** (the darker of the two suggested charcoals), mirrored in
  `docs-site/src/css/tokens.css`.  Measured: white card 8.73:1 → 11.99:1, sunken well 7.76:1 →
  10.66:1, canvas 10.26:1, raised 9.80:1, drop-zone tint 10.85:1, active step 9.80:1,
  secondary-button fill 9.50:1.  **Flagged:** this puts the hint tier (11.99:1 on white) a step
  darker than `--text-dim` (#334155, 10.35:1), i.e. the light ink ladder is now text 17.85:1 >
  faint 11.99:1 > dim 10.35:1.  Restoring the old order is one line either way — raise faint to
  #3a4658 or step dim to #283444 — recorded in the theme.css comment; no gate depends on it.
- **Sweep:** no hex colour literal exists in `ui.css`, `App.css` or any view outside `theme.css`
  (the documented `main.tsx` exception aside), the status-bar counters/labels and `.ui-hint` all
  read `var(--text-faint)`, and no `#3f4c5e` remains in `src/` (only the token-history comment) or
  in the built bundle.
- **Verification:** `npx tsc --noEmit` 0; `npm run build` exit 0 (CSS 114.97 kB, JS 1,607.91 kB);
  `check:tokens` **158/4**, `check:palette`, `check:view` **429**, `check:catalog`,
  `check:telemetry`, `check:display` 369, `check:symbols`, `check:settings` OK; runtime probe: MLT
  label expression is `["to-string",["floor",…]]` in m and ft with zero halo paint keys; built CSS
  light block carries `--text-faint:#2d3748`.
- **Not verified:** the rendered sounding numerals on the canvas in `npm run tauri:dev` (a floored
  "0" over a 0.4 m shoal and the 0.3 m feet boundary are the cases to eyeball), and
  `npm run tauri build`.

## [2026-12-25] Sounding Placement Dots Gated Off (Label Is the Mark)

- **Decision:** one exported switch, `CHART_SOUNDING_DOTS_ENABLED = false` in `chartPreset.ts`,
  read by both style builders.  At `false` **no sounding circle is emitted at all** — the MLT
  `mlt-soundings` layer and the S-57 `soundg` layer are skipped, so the floored depth numeral is
  the mark.  `true` restores the dot (MLT `--chart-text`, S-57 `--chart-water`, the same 1.2–2 px
  zoom ramp, 0.9 opacity / `MLT_UNDERLAY_OPACITY.point` on the underlay tier).
- **Kept intact:** `depthLabelExpression` floors to whole units (`CHART_TEXT_HALO_WIDTH = 0`
  untouched — the label still paints bare ink), `MLT_SOUNDINGS_LABEL_MIN_ZOOM` still guards the
  label, and the category-table entries (`mlt-soundings`, `soundg`) stay registered so flipping the
  switch back is one constant and no gate churn.
- **Inspection stays whole:** click-to-inspect queries `queryRenderedFeatures(point)` with no layer
  filter and `chartInspect` filters on source / source-layer, so SOUNDG (and OBSTRN / WRECKS)
  features keep answering from the label layer, which still draws the `soundings` / `soundg`
  source-layer.  `MLT_DRAWN_SOURCE_LAYERS` is unchanged; the depth readouts, `usableDepthFilter`
  and the S-52 preset are untouched.
- **Gates (`scripts/check-chart-view.mjs`, 429 → 432 checks):** foreground and underlay MLT layer
  counts 11 → 10, the exact id order without `mlt-soundings`, a new assertion that no circle layer
  paints the `soundings` source-layer while `mlt-soundings-label` stays a symbol on it (the
  inspect-ability proof), `CHART_SOUNDING_DOTS_ENABLED === false`, a both-builders-read-the-flag
  check, a source-shape guard that the S-57 `id: "soundg"` circle sits inside the
  `...(CHART_SOUNDING_DOTS_ENABLED` conditional, the soundings floor assertions narrowed to the
  label, and `coastalFloors` asserting `mlt-soundings` is absent.
- **Verification:** `npx tsc --noEmit` 0; `npm run build` exit 0 (CSS 114.97 kB, JS 1,607.52 kB);
  `check:tokens` **158/4**, `check:palette`, `check:view` **432**, `check:catalog`,
  `check:telemetry`, `check:display` 369, `check:symbols`, `check:settings` OK; runtime probe:
  `mltChartLayers` emits 10 layers, no `mlt-soundings`, `mlt-soundings-label` a symbol on
  `soundings` at minzoom 12 with the floored `["to-string",["floor",…]]` field and zero halo keys;
  `git diff --check` clean.
- **Not verified:** the rendered chart in `npm run tauri:dev` — the bare numerals over shoal water
  with no dot anchor, and a click on a numeral returning the SOUNDG row — and
  `npm run tauri build`.

## [2026-12-25] Pan/Zoom Flashes: Gated Flash Trace, In-Place Tier Ops and Tier Hysteresis

- **Root cause (measured by reading the apply path).** A camera settle that changed only the
  view-derived tiers — the composited same-band cell set, or the MLT underlay turning on/off —
  reached `diffDisplayPlan`'s `archiveChanged` branch and `applyDisplayPlan`'s
  `map.setStyle(style, { diff: false })`: every source and layer recreated, each source's tile cache
  dropped, sprites re-registered, and the canvas repainted from the `background` layer up — a
  **full-window** flash.  On top of that `decideMltBackdrop` had no hysteresis at all (re-ranked
  every settle, hard edges at the active cell's bounds and at a band floor) and `decideSwitch`
  switched the active archive on a **same-band** seam crossing — a backend activation plus a
  rebuild for a scene the composited tier already drew identically.
- **Decision (instrument first).** `src/chartFlashTrace.ts`: `CHART_FLASH_TRACE_ENABLED = false`
  (shipped off — no listener registered when false) + `attachChartFlashTrace(map, getIdentity)`,
  wired in the map-creation effect.  `style.load` is the full-rebuild marker (counted), `styledata`
  / `sourcedata` / `error` / `idle` / `moveend` / `zoomend` are traced with `+ms` since attach,
  time since the last rebuild, counters, and a short FNV-1a hash of the plan key plus its tier
  fields (never the key itself — it embeds every installed archive id).
- **Decision (incremental tier ops, no `setStyle`).** `DisplayPlan`/`AppliedDisplay` carry a
  `structureKey` (the plan key without the two view-derived tiers).  `diffDisplayPlan` adds
  `compositeOnly` (cells moved) and `underlayOnly` (underlay presence on/off) when the structure and
  the non-tier sources agree; a preset/overlay/scheme/active/backdrop/coverage change still rebuilds,
  and an underlay **archive swap** still rebuilds with reason `archive`.  `applyDisplayPlan`
  dispatches to `applyCompositeCellsInPlace` / `applyUnderlayInPlace` (add/remove sources and
  layers in place; no `setStyle`, no tile cache dropped, no sprite refresh, no camera touch).  Both
  reuse one derivation with the style builder: `chartSameBandTier` (`buildChartStyle` pushes its
  `layers`; the apply uses its `cells`) and `chartUnderlayTier`; `planLayerInsertions` (pure, in
  `chartMltStyle.ts` beside `transposeMltLayersByRole`) places insertions so an incremental add
  reproduces the from-scratch role-major layer order.
- **Decision (hysteresis).** `decideMltBackdrop` takes `current` (the applied underlay) and holds
  the incumbent under `MLT_BACKDROP_KEEP_MARGIN = 0.15` / `MLT_BACKDROP_ZOOM_DEADBAND = 0.25`
  (mirroring the compositing tier; `paddedBounds` moved into the pure `chartViewSwitch.ts` and is
  shared with `chartComposite`); a challenger displaces it only when it covers the viewport and the
  incumbent does not; a held incumbent keeps the underlay on until the *padded* viewport fits inside
  the active cell.  `decideSwitch` keeps the active archive when the candidate is a same-band MLT
  sibling (equal non-null `band_priority`) and the active still covers
  `SUBSTANTIAL_VIEWPORT_SHARE` of the viewport — the switch waits until the view has really left
  the cell.
- **Not done in this pass (recorded follow-up):** the underlay **archive swap** is hysteresis-only,
  not ping-pong pinned (`mlt-backdrop` + `mlt-backdrop-2` with `readAppliedDisplay` normalisation);
  it stays a single rebuild when a genuinely better coarser archive takes over.
- **Gates.** `check:display` 369 → **385**: `appliedOf` carries `structureKey`; underlay
  off/on is `underlayOnly` and an archive swap is `archive`; cells off/on is `compositeOnly`;
  `structureKey` stability/moves; underlay hysteresis (deadband hold, covering-incumbent hold,
  covering-challenger displacement); same-band switch hysteresis keep/switch; needles updated for
  the new guard and diff fields.  `check:view` 432 → **436**: `pickChartForView` import shape +
  hysteresis helpers; both in-place ops exist and call no `setStyle`; the trace is gated and uses
  `logDebug` only; ChartView wires the trace and the underlay incumbent; `planLayerInsertions`
  equivalence (one cell, two cells, no-op) through the real `transposeMltLayersByRole`.
- **Verification:** `npx tsc --noEmit` 0; `npm run build` exit 0 (CSS 114.97 kB, JS 1,612.64 kB);
  `check:tokens` 158/4, `check:palette`, `check:view` 436, `check:display` 385, `check:catalog`,
  `check:telemetry`, `check:symbols`, `check:settings` OK; `git diff --check` clean.
- **Not verified (owed):** the live `npm run tauri:dev` sweep with `CHART_FLASH_TRACE_ENABLED = true`
  (pan inside a cell; pan across a same-band seam; zoom across a cell floor; pan across the active
  cell edge; zoom across a band floor) to confirm `style.load` count is 0 during camera-only
  movement and read the `sourcedata`/`idle` timings; and `npm run tauri build`.

## [2026-12-25] Open Code Review Pass (ocr delegate) on the Pan/Zoom Tier Work

- **Tooling:** `ocr` (open-code-review v1.13.2) is installed but has **no LLM endpoint** configured
  (no `OCR_LLM_*` / `ANTHROPIC_*` triplet, no `~/.opencodereview/config.json`), so `ocr review`
  cannot start.  Delegation mode was used instead: `ocr delegate preview` (11 reviewable files —
  `src-tauri/Cargo.toml` excluded by pattern, `memory-bank/*.md` excluded as unsupported ext) and
  `ocr delegate rule` for the resolved rule set (typos/dead code/duplication/hardcoding/no `var`/
  strict equality/no `any`/null checks/no nested ternaries/hooks/effect cleanup/inline styles/
  async error handling/security), then the review was performed here against those rules.
- **Findings (valid, fixed):**
  - **Nested ternaries** (rule violation) in `chartMltBackdrop.ts` — the incumbent verdict and the
    decision `reason` were ternary-inside-ternary; rewritten as `if`/`else` chains.
  - **Edge-case exception** in `decideMltBackdrop`: when the active cell strictly filled the
    viewport and the incumbent was held only through the padded straddle, a challenger that covered
    the viewport could still *displace* the held incumbent — the exact edge flip the hold exists to
    prevent.  The incumbent preference now also holds while `fillsStrict`.
  - **Hardcoded source id** in `chartDisplayPlan.ts` (`"mlt-backdrop"` literal in `coreSources`) —
    now the exported `MLT_BACKDROP_SOURCE_ID` from `chartMltStyle.ts` (one source of truth).
  - **Repeated full-style serialisation** in `applyCompositeCellsInPlace`: `map.getStyle()` (which
    serialises the whole style) was called up to three times per settle; now at most twice (a
    second read only when a removal actually happened).
  - **Typo** in a `chartViewSwitch.ts` comment ("incumbenting" → "incumbent").
- **Noise / checked and left alone:** `import type { ChartBounds }` in `chartComposite.ts` is still
  used (`compareCandidates`); the two remaining wrapped ternaries (`incumbentRow`, `chartSameBandTier`
  `layers`) are single ternaries; the `as` casts in the apply path are the existing style/source
  spec narrowing (`SourceSpecification` / `LayerSpecification`) the builder already relies on; the
  `_event` parameters in the trace are intentionally unused; no `var`, no loose equality, no `any`,
  no inline style, no console, no eval/innerHTML, no secrets in the added lines.
- **Verification after the fixes:** `npx tsc --noEmit` 0; `npm run build` exit 0 (CSS 114.97 kB,
  JS 1,612.67 kB); `check:tokens` 158/4, `check:palette`, `check:view` 436, `check:display` 385,
  `check:catalog`, `check:telemetry`, `check:symbols`, `check:settings` OK; `git diff --check` clean.
- **Not verified (owed, unchanged):** live `npm run tauri:dev` sweep with
  `CHART_FLASH_TRACE_ENABLED = true`; `npm run tauri build`.

## [2026-12-25] Navigation & Drawer Layout Standard (Module Rail, Charts Tab Cap, Control Ergonomics)

- **Decision:** The chart's setup drawer is the application's one navigation surface (surface 1 of
  a three-surface model). Its rail carries the **top-level module tree** — `Charts` (default and
  first), `Voyage Planning`, `Hydro & Met`, `Vessel & Resources`, `Help & Support` — and every
  module that is not built yet opens `SetupPlaceholderSection` (an honest "Not built yet" panel)
  rather than a blank drawer or an invented control. `Hydro & Met` mounts the existing
  `SetupTidesCurrentsSection` stub, `Vessel & Resources` mounts the single `SetupUnitsSection`
  surface, `Help & Support` mounts the workspace actions and `Voyage Planning` is the placeholder.
- **Decision:** `Charts` opens a **simulated tab strip capped at 4–5 tabs** — `Display`,
  `Depths & Bathymetry`, `Features & Symbols`, `Catalog & Overlays` — built as a real
  `role="tablist"` (roving tabindex, `ArrowLeft` / `ArrowRight` / `Home` / `End`,
  `aria-labelledby` panel). `Features & Symbols` merges the two former sections
  (`SetupTextSymbolsSection` above `SetupChartFeaturesSection`) behind the hairline
  `setup-drawer__divider`; a further concern joins a tab behind that divider before another tab
  is added.
- **Rationale:** Eight flat rail entries made the drawer hard to scan and left no room for the
  modules the product is heading toward; a module tree plus a four-tab Charts drawer gives each
  concern a predictable home without adding 4-border ECDIS chrome.
- **Decision (surfaces 2 & 3):** the context-sensitive tool toolbar and the right-click context
  menu (the reserved home for chart properties) are documented but **not built** — no active chart
  tool exists, and the archive's property record moved from static definition rows into the
  active-chart row's `ⓘ` disclosure (`archiveRecord`) as the on-demand interim.
- **Decision (control ergonomics):** two-choice options are state-titled `Toggle` rows —
  `Depth shading (4 shades)`, `Boundary style (Symbolized)`, `Point symbol style (Paper chart)` —
  never radio rows; explanations live in the row's `ⓘ` `SetupInfoPopover` or the field's `help`
  disclosure; `Catalog & Overlays` puts the three archive actions at the top and the state below a
  divider.
- **Verification:** `tsc` 0; `check:telemetry` (new module-tree / tab-cap / routing / ergonomics
  assertions), `check:view` 436, `check:display` 385, `check:catalog`, `check:palette`,
  `check:symbols`, `check:settings`, `check:tokens` 158/4 OK; `npm run build` exit 0.
  **Not verified:** live `npm run tauri:dev` visual pass, `npm run tauri build`.

## [2026-12-25] Navigation Polish: Teal Submenu Tabs, Tab Tokens and Units Disclosure

- **Decision (submenu tab standard):** a submenu / segmented tab is the curated `Button`
  (`variant="ghost"`, `role="tab"`) wearing the `.ui-btn.setup-drawer__tab` face in `App.css`. An
  unselected tab keeps a subtle `--tab-border` rim (≥ 3:1 on the card) and a clear hover
  (`--surface-raised` fill, `--border-strong` rim, `--text` ink); the selected tab
  (`aria-selected="true"`) is a high-contrast **teal** tile — `--tab-active-bg: #0e8177`, white
  `--tab-active-fg: #ffffff` — never `--accent`, which belongs to the toggle switches and primary
  buttons (a blue tab would read as one of them). The `active` prop is deliberately not passed:
  `ui-btn--active` (the blue ghost state) would outrank the tab rule; `aria-selected` is both the
  semantics and the styling hook. `text-wrap: balance` keeps a fallback two-line wrap tidy in the
  2×2 grid at the 320 px reading width.
- **Decision (tokens):** `--tab-active-bg`, `--tab-active-fg` and `--tab-border` join
  `src/styles/theme.css` in the dark `:root` and the `[data-theme="light"]` remap (mirrored into
  `docs-site/src/css/tokens.css`; `check:tokens` 164 declarations / 4 blocks), so Day / Dusk / Night
  reach the same measured pair through the theme. Measured: white on `#0e8177` 4.75:1 (AA for the
  11 px label); tile on the dark card 3.08:1, on the light card 4.75:1; unselected rim 3.13:1
  (`#62768c`) on dark, 3.44:1 (`#7b8ca1`) on light. `check:telemetry` asserts the tokens, the teal
  hue, those three contrast pairs, the three tab rules reading tokens only, no `[data-theme]`
  branch and no `active={selected}` in the drawer.
- **Decision (units explanation):** the inline paragraph between `Round soundings` and "Saved for
  future readouts" folded into a `Units` group-label `ⓘ` disclosure (`SetupUnitsSection`), so the
  module reads as a label, titles and value states; the "saved in settings, nothing consumes them
  yet" note stays.
- **Rules / skills:** `ui-standards.md` gains **§8 Navigation & Drawer Layout Standard** (three
  surfaces — no 4-border ECDIS chrome; the five-module tree; the 4–5-tab cap with a hairline
  divider; the submenu tab standard; control ergonomics — toggles for two-choice options, `ⓘ`
  explanations, actions separate from state, Chart Properties out of the drawer), the token-table
  rows and the enforcement-checklist items. The same rules are condensed into `MASTER_GUARDRAILS`
  Rule 7 and `tauri-standards` Rule 7 and mirrored into `.agent/skills/interface-design-and-review`
  (core principles + repository section — the skill snapshot means it lands in a new session).
- **Verification:** `tsc` 0; `check:tokens` 164/4; `check:telemetry`; `check:palette`;
  `check:view` 436; `check:display` 385; `check:catalog`; `check:settings`; `check:symbols`;
  `npm run build` exit 0 (bundle carries the `--tab-*` tokens and the tab rules).
  **Not verified:** live `npm run tauri:dev` visual pass (tab wrap at 320 px, teal contrast in
  WebView2 Day/Dusk/Night) and `npm run tauri build`.

## [2026-12-25] Checkpoint: Navigation & Drawer Standard — ocr delegate Review Pass

- **Decision:** the navigation/drawer change set was reviewed with Alibaba Open Code Review in
  delegate mode (`ocr delegate preview --format json`, `ocr delegate rule --format json`): 23
  changed files — 11 reviewable code/CSS files under the resolved rule groups (CSS: correctness /
  security / performance / maintainability / tests; JS/TS: typos, dead code, duplicates, no `var`,
  strict equality, no `any`, **no nested ternaries**, React hooks / inline components / inline
  styles, XSS / injection) and 12 `.md` files excluded by the tool as `unsupported_ext` and
  reviewed by hand. `src-tauri/Cargo.toml` carries no content diff (line-ending stat noise only)
  and was left out of the staged set.
- **Findings fixed (High):** two nested ternaries the resolved rule bans — `SetupDrawer.handleTabKeys`
  (`step` / `next` chains) and the JSX `kicker` expression — rewritten as the pure module-scope
  helpers `nextTabIndex(key, current, count): number | null` and
  `drawerKicker(module, tab): string | undefined` (`if` returns; a single ternary remains for the
  header subtitle).
- **Findings fixed (Medium / Low):** `nextTabIndex` refuses a negative current index
  (`current < 0 || count < 1`) instead of doing modular arithmetic on `-1`;
  `check-chart-telemetry.mjs` guards a missing `export function SetupChartsSection(` before slicing
  (previously `slice(-1)`); user-help `using-the-dashboard.md` now says *Return to chart* appears
  "when the view is off the chart".
- **Findings kept (documented):** `SETUP_MODULES.summary` stays for all five modules — a
  documented module table, not an unread variable (two entries render as placeholder copy);
  `chartsTabBody` is still computed before the module branch (element objects only, gate-anchored
  name); `archiveRecord` keeps its pre-existing single ternary for the sounding datum.
- **Verification (re-run after the fixes):** `tsc --noEmit` 0; `check:tokens` 164/4;
  `check:telemetry`; `check:view` 436; `check:display` 385; `check:catalog`; `check:palette`;
  `check:symbols`; `check:settings` 6; `npm run build` exit 0; `git diff --check` clean; a
  nested-ternary scan of every added code line returns only single (split) ternaries.
  **Not run:** `npm run tauri:dev` visual pass and `npm run tauri build` (no Rust change, so
  `cargo test --lib` was not re-run).

## [2026-12-26] Drawer Polish: Segmented Buttons, Theme Preview Buttons and Disclosure

- **Decision (segmented buttons):** a three-or-more-option choice inside the drawer is the
  **`segment` shape of the one radio control** (`RadioGroup variant="segment"`), not a new
  component: the native radio input stays in the DOM (visually hidden, still focusable) so
  arrow-key traversal and `radiogroup` semantics come free, while the visual is equal-width,
  evenly distributed tiles (`grid-auto-columns: minmax(0, 1fr)`) with **no radio circle** — the
  `--tab-border` rim and a raised hover unselected, and an **orange** `--segment-active-bg` fill
  with `--segment-active-fg` white copy selected.
- **Rationale:** the Display tab's `Base / Standard / Other` row was radio dots on a sunken pill
  strip — the shape §8 had just ruled out for a drawer choice. Splitting the control into two
  presentations (the same rule the switch follows, "one control, two shapes") avoids a second
  radio primitive, and keeping the native input means no hand-rolled keyboard contract.  The
  selected state is **orange, never `--accent` and never the tab teal**, so a segmented choice can
  never be read as a toggle switch, a primary button or a submenu tab.
- **Measured constraint (why the value is what it is):** the orange has to satisfy two pairs at
  once — white copy on the tile ≥ 4.5:1 *and* the tile on the dark `--surface-card` (#1e293b)
  ≥ 3:1.  That window is narrow (luminance 0.165–0.183): #c2410c clears the label (5.18:1) but
  fails the tile (2.82:1), #ea580c clears the tile but fails the label (3.56:1).  `#c94f08` is the
  measured balance: white-on-orange **4.56:1**, tile **3.21:1** on the dark card and **4.56:1** on
  the light card, so one value serves both theme blocks.
- **Decision (theme selector preview buttons):** `Day / Dusk / Night` is no longer a `RadioGroup`
  inside the Display tab.  It is a `radiogroup` of the curated `Button` (`variant="ghost"`,
  `role="radio"`, `aria-checked`, roving tabindex through the shared `nextTabIndex`, `ArrowLeft` /
  `ArrowRight` / `Home` / `End`) mounted by `SetupDrawer` **directly below the four-tab Charts
  strip**, behind a hairline and light padding (`.setup-drawer__scheme-bar`), each wearing the
  `.setup-drawer__scheme-button--<tone>` face in `App.css`.
- **Rationale:** the scheme also sets the application theme, so it must stay visible whichever
  Charts tab is open — inside the Display tab it vanished the moment the operator opened Depths,
  Features or Catalog.  The face is scheme knowledge (five tokens per tone), so it lives in the
  drawer and `App.css`, not in the component sheet — the same split the tab face already uses.
  Each button wears its own palette as a **preview**: Day a light surface with a grey outline/halo
  and bold green selected ink, Dusk a dark slate surface with a blue outline/halo and bold white
  selected ink, Night a dark charcoal surface with a charcoal outline/halo and bold white selected
  ink.
- **Decision (tokens):** 17 new declarations per theme block, mirrored into
  `docs-site/src/css/tokens.css` — `--segment-active-bg` / `--segment-active-fg` and the five
  `--scheme-<tone>-*` faces (`surface` / `rim` / `ink` / `active-bg` / `active-fg`) for each of
  `day` / `dusk` / `night`.  The faces, inks and fills depict the chart palettes and hold across
  both UI themes; **only the three unselected rims remap** so each outline keeps ≥ 3:1 against the
  drawer card (Day #94a3b8 5.71:1 dark / #64748b 4.76:1 light, Dusk #38bdf8 6.83:1 / #0369a1
  5.93:1, Night #7b8ca1 4.25:1 / #334155 10.35:1).  Dark #64748b was rejected for the Night rim:
  3.07:1 is a margin too thin to defend.
- **Decision (`ⓘ` fold-in):** the two remaining prose paragraphs in the Display tab — "The scheme
  also sets the application theme…" and "Base is always drawn: … The chart rebuilds when the
  category changes." — are gone; each lives in the owning group's `SetupInfoPopover`
  (`title="Chart colour scheme"` beside the preview bar, `title="Display category"` on the
  segmented row's `caption` row).  `RadioGroup` gained `caption` / `help` for exactly this,
  rendered as a `ui-cluster` above the group so a segmented row reads as a titled control.

- **Scope:** no Rust change, no migration, no `AppSettings` field, no dependency, no capability
  scope.  `src-tauri/Cargo.toml` was already modified in the working tree and was left untouched
  (not staged).
- **Gates the mechanism now enforces (`check:telemetry`):** `--segment-active-bg` /
  `--segment-active-fg` in both theme blocks, a clear orange hue, neither equal to `--accent` nor
  to `--tab-active-bg`, label ≥ 4.5:1, tile ≥ 3:1; the `.ui-radio-group--segment` /
  `.ui-radio--segment` rules (grid `minmax(0, 1fr)`, `--tab-border` rim, raised hover, orange
  selected fill + label, token-only, and `Radio.tsx`'s `variant` / `caption` / `help` plus the
  no-mark conditional); every `--scheme-<tone>-*` token in both blocks with its rim ≥ 3:1 on the
  card, unselected ink ≥ 4.5:1 on its face, selected ink ≥ 4.5:1 on its fill, the Day-green /
  Dusk-blue / Day-grey hues and the Day-light / Night-dark faces; the token-only
  `.setup-drawer__scheme-bar` / `.setup-drawer__scheme` / `.ui-btn.setup-drawer__scheme-button*`
  rules with no `[data-theme]` branch; and the drawer's **placement** — the scheme bar sits after
  the tab strip and before the tab panel — with the scheme picker removed from
  `SetupDisplaySection`.
- **Verification:** `npx tsc --noEmit` 0; `npm run check:tokens` 198/4 (was 164/4 — 17 new tokens ×
  2 blocks); `npm run check:telemetry` OK; `check:view` 436; `check:display` 385; `check:palette`;
  `check:catalog`; `check:symbols`; `check:settings` 6; `npm run build` exit 0 (CSS 119.58 kB, JS
  1,616.72 kB — the new rules land in the bundle); `git diff --check` clean; the three authored
  sheets brace-balanced with no rule nested outside an at-rule wrapper.
  **Not run:** live `npm run tauri:dev` visual pass (the three faces in Day/Dusk/Night, the orange
  segment, the scheme bar below the tabs) and `npm run tauri build`; no Rust change, so
  `cargo test --lib` was not re-run.

## [2026-12-26] Scheme Preview Hover Halo and Settled Selected Frame

- **Decision (hover):** the theme selector preview buttons' hover cue is a **ring plus a soft glow**
  driven by two new per-tone tokens — `--scheme-<tone>-halo` (solid ring, 6-digit hex) and
  `--scheme-<tone>-glow` (rgba, alpha strictly between 0 and 1):
  `box-shadow: 0 0 0 2px var(--scheme-halo), 0 0 12px 2px var(--scheme-glow)`.  It replaces the
  previous `0 0 0 3px var(--scheme-rim)` halo.
- **Rationale:** a ring in the rim colour disappeared into the dark Dusk / Night fills — Night's rim
  is a slate chosen to separate from the drawer card, not to be a hover cue.  The hover now picks a
  halo that is *brighter than the rim* on the dark tiles (Dusk `#38bdf8`, Night `#cbd5e1` in the
  dark block) and keeps Day's halo-first feel: Day hovers with the same grey ring it rests in
  (`#94a3b8` dark / `#64748b` light) plus a grey glow, and **never** changes its face fill, so the
  preview still shows the real palette.
- **Measured (why these values):** halo against the drawer card — dark: Day `#94a3b8` 5.71:1, Dusk
  `#38bdf8` 6.83:1, Night `#cbd5e1` 9.85:1; light: Day `#64748b` 4.76:1, Dusk `#0284c7` 4.10:1,
  Night `#64748b` 4.76:1.  Halo against its **own** face on the dark tiles — dark: Dusk 7.12:1,
  Night 10.90:1; light: Dusk 3.73:1, Night 3.40:1 — which is the invariant that makes "visible on
  the dark fill" a measured fact rather than a claim.  `#38bdf8` was rejected as the light-theme
  Dusk halo (2.14:1 on the white card); `#475569` was rejected as the light-theme Night halo
  (2.14:1 against its own dark face).
- **Decision (selected):** `aria-checked="true"` is the **settled** state: the scheme's
  `--scheme-active-bg` fill inside a **2 px ring of its own ink** — `border-color:
  var(--scheme-active-fg)` plus `box-shadow: inset 0 0 0 1px var(--scheme-active-fg)` — bold copy,
  **no glow**.  Hover and selected are therefore different cues: a hovering neighbour glows, the
  chosen one is framed.
- **Rationale:** the previous selected rule was `box-shadow: none` with the ink as a 1 px border,
  which on the dark Dusk / Night fills read as a slightly different dark rectangle — the fill
  itself is only 1.16:1 (Dusk `#24344c`) and 1.28:1 (Night `#0b1220`) against the drawer card.  The
  2 px ink frame is the edge in every theme: Day green `#166534` on the light shade (6.34:1 on the
  fill, 7.13:1 on the white card), Dusk and Night white on their dark fills (12.57:1 / 18.72:1).
- **Tokens:** six new declarations per theme block (halo + glow for each of day / dusk / night),
  mirrored into `docs-site/src/css/tokens.css`; `check:tokens` 198/4 → **210/4**.  The five face
  tokens, their contrast pairs, the rims and the Day-light / Night-dark / Day-green / Dusk-blue /
  Day-grey hues are unchanged.
- **Gate (`check:telemetry`):** every `--scheme-<tone>-halo` (hex) and `--scheme-<tone>-glow`
  (rgba with 0 < alpha < 1) declared in both blocks; halo ≥ 3:1 on the card and, for the dark Dusk /
  Night tiles, ≥ 3:1 on their own face; the tone classes must map all seven aliases; the hover rule
  must declare the exact ring + glow shadow and must not reference `--scheme-rim`; the selected rule
  must declare the inset ink ring and must not reference `--scheme-rim`.  Tamper-tested: forcing
  `--scheme-night-halo` to `#334155` fails with `1.41:1 on --surface-card` and `1.56:1 on
  --scheme-night-surface`; restoring it returns the gate to OK.
- **Docs:** `ui-standards.md` §3 token table, §7 gate paragraph, §8 preview standard (hover vs.
  selected bullet) and the enforcement checklist; `MASTER_GUARDRAILS.md` Rule 7;
  `tauri-standards.md` Rule 7; the `interface-design-and-review` skill.
- **Verification:** `npx tsc --noEmit` 0; `npm run check:tokens` **210/4**; `npm run check:telemetry`
  OK; `npm run build` exit 0 (CSS 119.58 → **120.21 kB** — the hover/selected rules and six token
  pairs land in the bundle; `box-shadow:0 0 0 2px var(--scheme-halo), 0 0 12px 2px var(--scheme-glow)`
  and `box-shadow:inset 0 0 0 1px var(--scheme-active-fg)` confirmed in `dist/assets/index-*.css`);
  `git diff --check` clean.  **Not run:** live `npm run tauri:dev`
  visual pass (hover glow on the dark tiles, the settled frame) and `npm run tauri build`; no Rust
  change, so `cargo test --lib` was not re-run.  `src-tauri/Cargo.toml` left untouched and
  uncommitted (this polish is not committed — the operator did not ask for a checkpoint).

## [2026-12-26] Scheme Preview Day Baseline and the Theme-Switching Special Case

- **Decision (Day baseline):** the unselected `Day` preview tile now rests like an unselected Charts
  tab — `--scheme-day-rim` is that theme's `--tab-border` (`#62768c` dark, 3.13:1 on the card;
  `#7b8ca1` light, 3.44:1 on white) and the resting face is a **quiet light** `#dbe4ee` (16.34:1 from
  black; ink `#475569` 5.90:1 on it; the slate rim is 3.64:1 against the face) instead of the
  near-white `#f1f5f9`.  Dusk and Night keep the dark selected frames and hover halos exactly as
  verified in WebView2.
- **Rationale:** in Dusk / Night mode the Day tile was the brightest block in the drawer — a
  near-white swatch edged in `#94a3b8`, louder than the selected dark tile and off the visual weight
  of the tabs directly above it.  Resting it in the tabs' own rim on a toned-down light face makes
  the row read as one strip; the Day hover halo (`#94a3b8` dark / `#64748b` light) is still brighter
  than the new rim, so the hover cue is unchanged in kind.
- **Decision (rest = crisp 1 px rim):** the resting rule's extra `box-shadow: 0 0 0 1px
  var(--scheme-rim)` is **removed** — a preview at rest is its face inside a 1 px rim, the same weight
  as an unselected tab.  Hover adds the ring + glow, selected adds the ink frame (both unchanged).
- **Supersedes:** the previous entry's Day rim values (`#94a3b8` / `#64748b`) and its "hovers with the
  same grey ring it rests in" phrasing; its hover halo values, the selected frame and the Dusk /
  Night tokens are unchanged.
- **Decision (documented special case — `ui-standards.md` §8, mirrored in `MASTER_GUARDRAILS.md`
  Rule 7 and `tauri-standards.md` Rule 7):** theme-switching preview controls are a special case.
  Selecting `Dusk` or `Night` switches the entire application theme at once, so a preview button's
  settled frame (`aria-checked="true"` — fill + ink frame) is only ever *seen* inside its own theme:
  the Day tile in Day mode, the dark one in Dusk / Night mode.  In Day mode the unselected `Dusk` /
  `Night` buttons exist to **telegraph their target theme** — dark surface, blue / charcoal rim,
  hover halo/glow — and there is deliberately no separate "selected-in-Day" state to design, style or
  gate.  The rule is written down so a later pass does not "fix" the missing dark selected frame by
  inventing a second selected treatment.
- **Gate (`check:telemetry`):** the Day-rim grey-hue check is replaced by an **equality** check —
  `--scheme-day-rim` must equal that block's `--tab-border`; the Day face must sit in a 12…17.5:1
  "quiet light" band from black (light, not a near-white glare); the resting button rule must carry
  no `box-shadow`.  Tamper-tested: forcing the Day rim back to `#94a3b8` fails with "must equal
  --tab-border (#62768c)", and forcing the face back to `#f1f5f9` fails with "19.17:1 from black —
  … not a near-white glare"; restoring returns the gate to OK.  The halo, rim, ink and selected-frame
  contrast checks are unchanged and green.
- **Verification:** `npx tsc --noEmit` 0; `npm run check:tokens` **210/4**; `npm run check:telemetry`
  OK; `npm run build` exit 0 (CSS 120.21 → **120.17 kB** — the dropped rest ring and the Day face/rim
  values; `--scheme-day-surface:#dbe4ee`, `--scheme-day-rim:#62768c` / `#7b8ca1` and a rest rule with
  no `box-shadow` confirmed in `dist/assets/index-*.css`); `git diff --check` clean.  **Not run:** live
  `npm run tauri:dev` visual pass (Day rest rim + face, the three faces in both themes) and
  `npm run tauri build`; no Rust change, so `cargo test --lib` was not re-run.
  `src-tauri/Cargo.toml` left untouched and excluded from the checkpoint commit.

## [2026-12-26] Day-Mode Dusk / Night Preview Tiles Rest Like the Unselected Tabs

- **Decision (Day mode only — the light block):** the two **unselected** dark-scheme preview tiles
  now rest exactly like the unselected `Charts` tabs: `--scheme-dusk-surface` / `--scheme-night-surface`
  = `--surface-card` (`#ffffff`), `--scheme-dusk-ink` / `--scheme-night-ink` = `--text-dim`
  (`#334155`), and their hover halos *match* their rims (`--scheme-dusk-halo: #0369a1` =
  `--scheme-dusk-rim`; `--scheme-night-halo: #334155` = `--scheme-night-rim`) with glows of the same
  hue (`rgba(3,105,161,.5)` / `rgba(51,65,85,.5)`).  The rims were already the required dark-blue /
  charcoal (`#0369a1` / `#334155`).
- **Rationale:** in Day mode (the light theme) the old dark slate / dark charcoal tiles were the only
  dark blocks in a white drawer, out of step with the unselected tabs directly above them.  Resting
  them on the card with the tabs' ink and only a coloured rim keeps the two dark themes legible as
  their target while the row reads as one strip.  Contrast, light block: ink `#334155` on `#ffffff`
  10.35:1; Dusk rim / halo `#0369a1` 5.93:1 on the card (and vs its own light face); Night rim /
  halo `#334155` 10.35:1; Day unchanged (`#dbe4ee` face, `--tab-border` rim, 16.34:1 from black).
- **What is deliberately untouched:** the entire **dark block** (Dusk `#1a2637` / Night `#18212f`
  faces, their `#cbd5e1` / `#94a3b8` inks, the brighter `#38bdf8` / `#cbd5e1` halos and glows), the
  **selected frames** (`-active-bg` / `-active-fg`: `#24344c` / `#0b1220` with white ink) in both
  blocks, the Day selected green frame, `App.css` (no rule changed — the faces already read the
  tokens), and every Dusk / Night telemetry assertion in its dark-block form.
- **Gate (`check:telemetry`, Day-mode additions only):** the Night dark-charcoal face assertion is
  scoped to `:root` (same thresholds, same message — the dark block still enforces it, tamper-tested
  with `--scheme-night-surface: #ffffff` in `:root`); the light block gains the Day-mode
  equalities — `--scheme-{dusk,night}-surface` = `--surface-card`, `-ink` = `--text-dim`, `-halo` =
  `-rim`.  A three-rule tamper test confirms each fires (`#1a2637` surface → "must be the drawer
  card's own light surface", `#94a3b8` ink → "must be --text-dim", `#0284c7` halo → "must match
  --scheme-dusk-rim"); restoring returns the gate to OK.
- **Tokens:** value-only edits in `src/styles/theme.css` and its mirror
  `docs-site/src/css/tokens.css` — `check:tokens` stays **210/4**, no token added or removed.
- **Docs:** `.cline/rules/ui-standards.md` §8 (new **Day mode** bullet, special-case cross-reference,
  token-contract sentence); one sentence mirrored in `MASTER_GUARDRAILS.md` Rule 7 and
  `tauri-standards.md` Rule 7 so they no longer imply the dark faces render in both themes.
- **Verification:** `npx tsc --noEmit` 0; `npm run check:tokens` **210/4**; `npm run check:telemetry`
  OK; `npm run build` exit 0; `git diff --check` clean.  **Not run:** live `npm run tauri:dev` visual
  pass (Day mode row: white Dusk / Night tiles with blue / charcoal rims, hover halos) and
  `npm run tauri build`; no Rust change, so `cargo test --lib` was not re-run.  `src-tauri/Cargo.toml`
  left untouched and excluded from the checkpoint commit.

## [2026-12-26] Generic Table-Driven Context Menu
- **Decision:** Build the right-click menu as a **generic, table-driven template layer**
  (`src/components/ui/contextMenu/`) with an application **adapter** (RoutePro: `src/contextMenu/*`
  + `src/chartContextMenu.ts`).  The core is a pure registry (`register` / `unregister` / `resolve`)
  that orders groups and items by priority, evaluates every `when` / `disabled` predicate once at
  open time and hands the renderer a resolved model (strings + booleans + handlers) — no
  app-specific conditional lives in `ContextMenuSurface`.
- **Decision:** Baseline safety contract for replacing the WebView menu: the provider registers the
  standard **Edit** table (Cut / Copy / Paste / Delete) for every window; `when === false` hides a
  row and `disabled` explains it.  **Editable targets keep the WebView's native menu by default**
  (`nativeOnEditable`, decision D1 = A) because `document.execCommand("paste")` is blocked in
  Chromium and `navigator.clipboard.readText()` needs a permission Tauri does not grant; the opt-in
  replacement path runs through `editActions.ts` with an honest failure reason.  A right-click that
  resolves to no rows never calls `preventDefault`.
- **Decision:** `Properties` is the reserved bottom section (`inspect`, priority 900):
  `propertiesItem({ eligible, run, disabledReason })` — visible-but-disabled on an empty canvas with
  the reason ("No feature under the pointer", D2), enabled when the hit has rows → the existing
  `ChartFeatureInspector` is the Properties surface today (the ui-standards §8 reservation is now
  fulfilled).
- **Decision:** Scoped interception (D3 = i): the chart owns its pointer source — `ChartView` opens
  the shared menu from MapLibre's `contextmenu` event (MapLibre already suppresses the native menu
  on the canvas and supplies `point` / `lngLat`), the container is marked
  `data-context-menu-owner` and the document host skips that subtree; outside the chart only a
  static text selection opens the menu (baseline Copy) and everything else keeps the native menu.
- **Decision:** One submenu level in the core (D4), no new tokens (D5), no `AppSettings` field (D6),
  provider mounted in `App.tsx` and `SettingsWindow.tsx` (D7).
- **Mechanics:** pure `geometry.ts` (flip / shift / clamp to an 8 px margin), `keyboard.ts`
  (`resolveMenuKey`: arrows skip disabled and wrap, Home/End, Enter/Space, ArrowRight/ArrowLeft,
  Escape/Tab), `editTarget.ts` (classifier unit-tested from a descriptor), `useContextMenu.ts`
  (Escape claimed in the capture phase, outside press, blur, resize, scroll; focus restored to the
  previous element or the opening element), `ContextMenuSurface.tsx` (`role="menu"` with
  `aria-activedescendant`, `role="menuitem"` + `aria-disabled`, `role="separator"`; coordinates
  written as `--context-menu-x/-y` custom properties — no inline `style`; the submenu is a
  fixed-position sibling of the scrolling list so `overflow-y: auto` cannot clip it).  CSS:
  `.ui-context-menu*` in `ui.css`, tokens only, `z-index: 8600` above the modal backdrop (8000).
- **ChartView wiring:** one shared `readInspectResult` helper keeps a **single**
  `queryRenderedFeatures` call for click + right-click (`check:view` counts it); a right-button drag
  (> 4 px) is a rotate, not a menu; `map.once("move", close)` dismisses on pan/zoom.
- **Gate (`npm run check:menu`, `scripts/check-context-menu.mjs`, 327 checks):** unit matrix
  (registry ordering/filtering/unregister, geometry, keyboard, classifier, Edit matrix, Properties),
  core isolation (imports + forbidden identifiers), ARIA/wiring needles, token-only CSS + balanced
  braces + measured contrast in both theme blocks + z-index vs modal, RoutePro table hygiene and the
  ChartView / App / SettingsWindow wiring.
- **Rules/docs:** `MASTER_GUARDRAILS.md` Rule 7, `.cline/rules/tauri-standards.md` Rule 7,
  `.cline/rules/ui-standards.md` §4 inventory row + template-layer paragraph + §8 surface 3
  (Mounted) + ergonomics + checklist, `AGENTS.md` row, barrel doc comment.
- **Verification:** `npx tsc --noEmit` 0; `check:menu` 327; `check:tokens` 210/4; `check:telemetry`
  OK; `check:view` 436; `check:display` 385; `check:palette` / `check:catalog` / `check:settings`
  OK; `npm run build` exit 0; `git diff --check` clean; `cargo build --release` exit 0 (release exe
  11.1 MB).  The running `npm run tauri dev` window logged two `[context-menu] open: 3 group(s),
  7 item(s)` records — the chart right-click opening the shared menu in WebView2 with no
  `[context-menu]` warnings or faults.  The first `npm run tauri build` attempt crashed inside
  `rustc` (`0xc0000409` on the third-party `rayon` crate — transient); its installer-bundling step
  remains owed.
- **Not run:** the interactive `npm run tauri:dev` visual checklist (corner clamping, right-drag
  rotate, dismissal gestures, keyboard skip-disabled, Properties on a charted feature, native menu
  inside inputs, Day / Dusk / Night faces, real clipboard paste) — owed to the operator.

## [2026-12-26] Context Menu Review Fixes + Reset Rotation & Pitch
- **Context:** an Open Code review pass on `54af865` found no blockers; this checkpoint applies the
  High/Medium/Low findings and adds one view command.
- **Opt-in Edit path hardening (H1, H2, M4, M8, M9):** `editTarget.ts` classifies `<input>` types by
  an ALLOW-LIST (`SELECTION_CAPABLE_INPUT_TYPES` — text / search / url / tel / password; missing or
  unknown falls back to text, `KNOWN_INPUT_TYPES` lists the standard set) instead of a deny-list,
  exports `rangeWithinElement`, and counts a contenteditable selection only when the range's common
  ancestor is inside the host (a foreign selection can no longer enable Cut / Delete).
  `editActions.ts` re-asserts ownership before `deleteContents()` and in `insertTextFallback`, which
  now returns `boolean` (paste reports honest failure instead of `{ ok: true }` when nothing was
  inserted), re-runs `restoreSelection` after `await readClipboard()`, guards `selectionStart/End`
  reads through `fieldSelection`, wraps `addRange` in try/catch, and prefers the LIVE selection for
  a `text-selection` Copy (the snapshot is only a fallback).
- **Registry / surface / host invariants (M1, M2, M3, L8, L9):** `resolveItem` resolves an item with
  neither `execute` nor a non-empty submenu as DISABLED (`UNACTIONABLE_ITEM_REASON`) so a click can
  never be a silent no-op; `register` dedupes item ids (first registration wins) so two rows cannot
  share a React key / `aria-activedescendant`; `ContextMenuSurface` keys rows by index with
  `Map<id, index>` lookups; the edit-runner and clipboard `notify` chains carry `.catch(logError)`;
  `SettingsWindow` wires `onEditFailed={(reason) => setError(reason)}`.
- **Focus, MapLibre & interaction (M5, M6, M7, L1–L5):** `document.body` / `documentElement` count
  as "no previous focus" so close falls back to the opening element (the map canvas);
  `useContextMenu` capture Escape only when focus is OUTSIDE the surface, and the surface handles
  Escape submenu-first (then the menu) while Tab closes without `preventDefault`; `onMouseDown`
  preventDefault is scoped to `[role="menuitem"]` (the list scrollbar stays draggable);
  `contextFor` / `describeEditFacts` accept a selection touching either endpoint or intersecting the
  target (`containsNode`); `ChartView` timestamps `rightDown` (+ a `mousemove` drag flag,
  `RIGHT_CLICK_GUARD_TTL_MS = 1500`) so an abandoned drag cannot suppress the next right-click; the
  `move`-to-close listener is skipped while `map.isMoving() || map.isRotating()` (MapLibre 6 has no
  `isEasing`) and detached on close; `ChartMenuData` carries `archiveId`, `bearing`, `pitch` and
  `showProperties` ignores a stale archive; `chartMenuDataFromHit` spreads `kind` last.
- **New command:** `chart.reset-view` — "Reset rotation & pitch" in `chart.view` (priority 35),
  `when: data.kind === "chart" && (|bearing| > 0.5 || |pitch| > 0.5)`, executing
  `ChartMenuActions.resetView()` → `map.easeTo({ bearing: 0, pitch: 0, duration: 250 })`.
- **Gate (`check:menu`, 327 → 373 checks):** the isolation scan also matches side-effect and dynamic
  imports; `style={{` scanned across every core file; unactionable / duplicate-id unit checks;
  input-type allow-list checks; z-index asserted above `.ui-toast-region` as well as the modal
  backdrop; new surface / hook / chartMenu / ChartView / contextFor needles (incl. `chart.reset-view`).
- **Verification:** `tsc --noEmit` 0; `check:menu` 373; `check:tokens` 210/4; `check:telemetry` OK;
  `check:view` 436; `check:display` 385; `check:palette` / `check:catalog` / `check:settings` OK;
  `npm run build` exit 0; `git diff --check` clean.  No Rust change; `src-tauri/Cargo.toml` left
  untouched and excluded from the commit.
- **Not re-run:** live `npm run tauri:dev` checklist and `npm run tauri build` (both remain owed
  from the previous checkpoint).
## [2026-12-26] Vessel Record Moved to the Drawer's Vessel & Resources Module (V010)

- **Decision:** The vessel record is edited in the chart's **setup drawer**, in **Vessel & Resources
  → Vessel** (`src/components/SetupVesselSection.tsx`), not in the Settings window.  The module
  gains a two-view strip (`Vessel` | `Units` — `RESOURCE_TABS` + the `SET_RESOURCE_TAB` reducer
  action) in the Charts tabs' `.ui-btn.setup-drawer__tab` pattern, and the Vessel view is three
  **sub-pages** — Identity & Compliance, Dimensions & Clearance, Propulsion & Hydrostatics —
  selected by a top row of navigation buttons wearing that same face: the selected tile is the teal
  `--tab-active-bg` fill with `--tab-active-fg` copy driven by `aria-selected` (never `active`),
  both tokens already declared in the dark `:root` and the light remap and mirrored in
  `docs-site/src/css/tokens.css` — **zero new tokens, zero hex literals** (`check:tokens` 210/4
  unchanged).
- **Decision:** A 1/3–2/3 `.setup-drawer__field` grid (label left, curated `Input` + `ⓘ` right)
  keeps a 320 px drawer readable; the `ⓘ` (`SetupInfoPopover`) anchors at the row's trailing edge so
  its 280 px panel stays inside the drawer instead of clipping.  `nextTabIndex` moved out of
  `SetupDrawer` into `src/components/tabKeys.ts` so the Charts tabs, the scheme previews, the
  module strip and the Vessel sub-pages share one roving-tabindex implementation (no third copy).
- **Decision:** Schema **V010** — `src-tauri/migrations/V010__vessel_technical_fields.sql`,
  registered as version 10 in `db.rs` `MIGRATIONS` (a two-place change; V001–V009 untouched): 17
  `ALTER TABLE vessel_info ADD COLUMN`s — text `NOT NULL DEFAULT ''` (`mmsi`, `main_engine_type`,
  `fuel_grade`, `generator_type`, `ops_mode`) and nullable `REAL` measurements (GT, NT, GRT, DWT,
  LOA, LBP, breadth, deep draft, height, daily generator consumption, block coefficient, its
  reference draft).  Existing rows stay valid: `''` is "not recorded" (V003's convention) and a
  measurement is NULL — never a fabricated zero (Rule 11).
- **Decision:** The measurements are `Option<f64>` in `vessel.rs` and `number | null` in
  `src/types.ts` (field-for-field mirror, `check:telemetry` asserts both sides).  `normalized()`
  bounds every field — text ≤ 120 chars, notes ≤ 4 000, tonnage ≤ 2 000 000 t, dimension ≤ 1 000 m,
  daily fuel ≤ 1 000 000 L, Cb in (0, 1] — and the form applies the same rule first
  (`parseMeasurement`, blank ⇒ `null`) so an impossible value is refused in place and its page is
  opened; a refusal from Rust still keeps the form and prints its sentence.
- **Decision:** Air draft is **derived** (`height − lightest draft`) and the lightest / fore / aft /
  mean drafts belong to a voyage plan, so neither is a field here — the Dimensions page says so.
  Main-engine fuel-burn tables and Excel hydrostatic-table ingestion are **deferred** and named as
  such on the Propulsion page rather than shown as empty controls.
- **Decision:** `VesselProvider` wraps the Vessel & Resources module inside `SetupDrawer` (one
  `get_vessel_info` read when the module opens, `vessel:changed` folded in); `SetupVesselSection`
  reads and saves through `useVessel()` and issues no IPC itself (Rules 1/2/11).
  **Settings → Setup → Vessel** (`src/components/settings/VesselPane.tsx`) is now a read-only
  summary (vessel, IMO number, MMSI, last saved — `DefRow`s, never a `Badge`) that points at the
  drawer; the six Settings sections and the `check:settings` parity are untouched.
- **Rationale:** One record, one editor — the vessel's operational data belongs beside the chart the
  operator is working on, and the drawer already carries the chart's display, archive and unit
  controls.  Keeping the Settings pane as a pointer preserves the six-section Settings window and
  every deep-link while removing the second, divergent editor.  `Option<f64>` is the honest shape
  for "not recorded": a `0` draft would be indistinguishable from an unrecorded one and would feed a
  future squat calculation silently.
- **Verification:** `cargo test --lib` **271 passed / 0 failed / 2 ignored** (+3: the V009→V010
  forward migration keeping an existing row, `None` staying `None`, the measurement refusals);
  `cargo check --all-targets` 0 warnings; `npx tsc --noEmit` 0; `check:tokens` 210/4;
  `check:settings` 6 sections; `check:telemetry` OK (new block: the two-view strip, the three
  sub-pages, the field set, the 1/3–2/3 grid, the pointer pane, the Rust↔TS mirror and the
  registered V010 — tamper-tested); `check:menu` 608; `check:view` 436; `check:display` 385;
  `check:palette` / `check:catalog` / `check:symbols` OK; `npm run build` exit 0 (CSS 122,243 B,
  JS 1,651,622 B); `git diff --check` clean.  Docs/rules moved with it: `ui-standards` §4d + §8,
  `MASTER_GUARDRAILS` Rule 7, `tauri-standards` Rule 7, `AGENTS.md`, `README.md`, user-help
  `getting-started.md` / `using-the-dashboard.md`.  `src-tauri/Cargo.toml` left untouched and
  excluded from the commit.
- **Not re-run:** the live `npm run tauri:dev` visual pass (the three sub-pages, the teal selected
  tile, the 1/3–2/3 rows, the `ⓘ` panel inside the 320 px drawer) and `npm run tauri build` — both
  remain owed.
## [2026-12-26] Vessel & Resources Drawer Polish (Child Tabs, Docked Handle, Provider Draft)

- **Decision (visual hierarchy):** the Vessel view's three sub-pages sit at a **child level** of the
  drawer's tab hierarchy.  The strip is `.setup-drawer__subtabs` — its own two-column grid with
  `margin-block-start` / `padding-block-start: var(--space-2)` and `border-top: 1px solid
  var(--border-subtle)` — set apart from the module's own `Vessel` | `Units` strip, and the selected
  child wears `.setup-drawer__subtab`: a **recessed** `--surface-sunken` tile in the same
  `--tab-border` rim, `--accent-bright` semibold copy and `inset 0 -2px 0 0 var(--accent-bright)`
  bottom accent — deliberately **not** the parent's filled teal `--tab-active-bg` tile.  No new
  token and no hex literal: `--accent-bright` on `--surface-sunken` measures 8.66:1 (dark) / 5.28:1
  (light), and the rim keeps its measured 3.13:1 / 3.44:1 edge on the card.
- **Decision (handle overlap):** while the drawer is **open** the `⋮` handle docks to the panel's
  outer edge — `.setup-drawer__handle--w-rail` / `-rail-expanded` / `-section` set `left: 56px /
  224px / 320px`, mirroring `.context-drawer--open.context-drawer--w-*`, with `left` sharing the
  panel's `--transition-base`.  `SetupDrawer` computes the width once (`const drawerWidth =
  drawerWidthFor(state.level, state.railMode)`) and hands it to both the panel and the handle's
  modifier.  The tab is the same control in both states — a click toggles, a left drag closes — and
  closed it still sits on the map's left edge, so drag/dock behaviour is unchanged.
- **Decision (draft persistence):** the unsaved draft moved from `SetupVesselSection`'s local state
  into `VesselProvider`: `VesselDraft` = `{ form: VesselInfo; texts: Record<VesselMeasurementField,
  string>; dirty: boolean }` with `updateDraft(patch)` and `resetDraft()`.  The record's measurement
  field list moved to `src/types.ts` (`VESSEL_MEASUREMENT_FIELDS` / `VesselMeasurementField`) so the
  provider (which seeds the text boxes) and the editor (which parses them) share one list.  A clean
  draft follows the stored record (first read + `vessel:changed`), a dirty one is left alone, a
  successful `save` re-seeds the draft from the row Rust stored, and a **Discard** action in the save
  cluster resets it — the draft now outlives a `Vessel` ↔ `Units` switch, so there must be a visible
  way to abandon it.  The "Unsaved changes." hint reads `draft.dirty`.
- **Rationale:** the two strips were visually indistinguishable, so the module tabs and the
  sub-pages read as one flat row of six tiles; the level-specific fill plus the hairline restores
  the hierarchy without inventing a third tab colour.  The handle is vertically centred and 12 px
  wide at `left: 0` — inside the drawer body's 12 px padding lane, flush against the label column —
  so it crossed the Vessel rows' `CB` / `CB REF. DRAFT (M)` labels and the Units heading; docking it
  to the panel's outer edge fixes that in every drawer state (rail icons, rail expanded, module)
  without removing a control the operator uses to close the drawer.  Lifting the draft into the
  provider is the only fix that keeps a half-typed measurement: the module swaps `Vessel` for
  `Units` *inside* the provider, which unmounts the section, so section-local state died with it.
- **Verification:** `npx tsc --noEmit` 0; `check:tokens` 210/4; `check:settings` 6 sections;
  `check:telemetry` OK (new assertions: the subtab strip's hairline/spacing/grid, the selected
  child's four declarations + token-only + no `[data-theme]` branch, `--accent-bright` on
  `--surface-sunken` ≥ 4.5:1 in both theme blocks, the three handle offsets + the hoisted
  `drawerWidth`, the provider's draft API, and negatives that the section holds no draft state —
  tamper-tested both ways); `check:menu` 608; `check:view` 436; `check:display` 385;
  `check:palette` / `check:catalog` / `check:symbols` OK; `npm run build` exit 0 (CSS 122,982 B,
  JS 1,652,102 B); `git diff --check` clean.  Rules moved with it: `ui-standards` §4d + §8 (a new
  **Child-Level Sub-Page Standard**), `MASTER_GUARDRAILS` Rule 7, `tauri-standards` Rule 7.  No Rust
  change (`cargo test --lib` stays 271 passed / 0 failed / 2 ignored from `64a9d63`);
  `src-tauri/Cargo.toml` untouched and excluded from the commit.
- **Not re-run:** the live `npm run tauri:dev` visual pass (the hairline and recessed selected child,
  the docked handle in rail / expanded / module states, a Vessel → Units → Vessel draft round-trip
  and a Discard) and `npm run tauri build` — both remain owed.

## [2026-12-26] Measurement Tools (Slice 1) — Tools Submenu, Range & Bearing Line and Polyline

- **Decision (pure vs adapter split):** `src/chartMeasure.ts` holds every number and the state
  machine (spherical haversine on the mean Earth radius 6 371 008.8 m, initial TRUE bearing wrapped
  and formatted `000.0°T` with rounding before the wrap, `units_distance` nm/km readouts at fixed
  3 decimals, deterministic `m-N` ids, the idle → armed → previewing reducer with R&B auto-finish,
  polyline append/finish, 0.5 m duplicate-click guard, cancel ladder and clear, the readout strings,
  `labelAnchor` = last-leg midpoint, and the GeoJSON FeatureCollection).  `src/chartMeasureOverlay.ts`
  is the only measurement file that imports MapLibre: it installs the `routepro-measure` source and
  five layers imperatively, paints them from existing tokens, and owns all pointer/keyboard
  listeners.  Four new tokens were avoided on purpose: `--chart-text` ink, `haloFor(palette)` as the
  wide casing (white in Day, dark in Dusk/Night) and `--chart-hud-surface` for the vertex discs —
  the same measured trio the HUD capsule already ships.
- **Decision (overlay outside the display plan):** a measurement is chart-surface chrome, not S-52
  content.  Keeping it out of `buildChartStyle`/`DisplayPlan` means no style rebuild per click, the
  brightness dimmer never touches the measurement layers, and `readAppliedDisplay` filters
  `MEASUREMENT_SOURCE_ID` out of its measured source list — otherwise every read would look like
  permanent drift and trigger a false `reconcile` rebuild.  `style.load` re-installs the layers with
  the fresh scheme palette and re-pushes the current GeoJSON, because `setStyle` wipes every
  imperatively added source and layer; the layer specs are only rebuilt when a layer is missing, so
  a pointer frame does not re-read 22 CSS tokens.
- **Decision (interaction):** one-level `Measurement` submenu under the new `tools` group (350) —
  the first real consumer of the core's submenu machinery, with zero core changes.  A finished tool
  stays armed for repeat measurements with a 300 ms trailing-click guard; `Escape` steps previewing
  → armed → idle and is claimed only when no modal, menu, popover or open setup drawer owns it;
  `Enter` finishes a polyline; `doubleClickZoom` is disabled while any tool is active; the crosshair
  is MapLibre's own `maplibregl-crosshair` class; left drag pans without dropping a vertex; right
  drag still rotates and the right-click menu stays available; click-to-inspect pauses while a tool
  consumes clicks and resumes on idle; `Clear measurement` empties the draft and every completed
  measurement and exits to idle.  Completed measurements are session-only (no persistence).
- **Rationale:** the Range & Bearing and Polyline tools need per-click geometry updates at pointer
  rate; routing them through the display plan would rebuild the style and drop the tile cache on
  every vertex.  An imperative GeoJSON overlay with a one-line exclusion in `readAppliedDisplay`
  gives the same click-to-measure feel as the HUD while keeping the plan's invariants and the single
  `queryRenderedFeatures` call in `ChartView.tsx` intact.
- **Verification:** `npx tsc --noEmit` 0; `check:tokens` 210/4; `check:settings` 6 sections;
  `check:telemetry` OK (geodesic, bearing wrap, formatting, reducer matrix, GeoJSON, purity, CSS
  token-only/slots/visibility, overlay and ChartView wiring); `check:menu` 635 (tools group + submenu
  needles, single query preserved); `check:view` 436; `check:display` 385 (`chartMeasure.ts` added
  to the pure set, `MEASUREMENT_SOURCE_ID` exclusion pinned); `check:palette` / `check:catalog` /
  `check:symbols` OK; `npm run build` exit 0 (190 modules, CSS 124.26 kB, JS 1,666.16 kB);
  `git diff --check` clean.  No Rust change (`cargo test --lib` stays 271 passed / 0 failed /
  2 ignored); `src-tauri/Cargo.toml` untouched and excluded from the commit.
- **Not re-run:** the live `npm run tauri:dev` visual pass (Day / Dusk / Night measurement palette,
  crosshair, double-click zoom suppression, Escape precedence over drawer / modal / menu, pan and
  right-drag) and `npm run tauri build` — both remain owed.

## [2026-12-26] Combined VRM/EBL (Slice 2) + Slice 1 Review Fixes

- **Decision (reuse the tool-overlay seam):** `src/vrmEbl.ts` is pure (spherical `destinationPoint`,
  72-point ring, handle points, state/reducer helpers, newest-first cap eviction, readouts,
  GeoJSON, `isToolOverlaySourceId`). `src/vrmEblProvider.tsx` owns session state (single active
  instance, stable non-reused ordinals, mutually exclusive placement modes, synchronous `stateRef`
  commits) and is mounted in `App.tsx` with `settings.vrm_ebl_max_count`. `src/vrmEblOverlay.ts`
  is the MapLibre adapter: `routepro-vrm-ebl` source + four layers painted from `--chart-text` /
  `haloFor(palette)` / `--chart-hud-surface`, active emphasis via a feature property paint
  expression, `style.load` reinstall with fresh palette + data, `readAppliedDisplay` exclusion via
  `isToolOverlaySourceId`. DOM handles and draggable panels use pointer capture + `map.unproject`
  so `ChartView.tsx` keeps exactly one `queryRenderedFeatures` call; drag frames render through one
  rAF and commit to the provider once on pointer-up.
- **Decision (caps, ordinals and lifecycle):** `AppSettings.vrm_ebl_max_count` (default 2, clamped
  1..=8, JSON only, no SQLite migration) lives in a new 7th `Tools` Settings pane (`Combobox` 1–8);
  lowering the cap evicts newest-first and logs the closed labels once. Creating at the cap is
  refused by disabling `Tools → Combined VRM/EBL` with `VRM/EBL limit reached (N) — raise it in
  Settings.`; `Clear VRM/EBL` empties every instance, panel, handle and pill. A new instance uses
  `1.000 nm` / `000.0°T`; panels default to the upper-right, stack without overlapping, are
  draggable/clamped and are session-only (positions never persisted). Pills `VRM/EBL <n>` live in
  the status bar's left slot before warning Badges: `--success` LED when active/focused,
  `--text-faint` when inactive, `aria-pressed` and click-to-focus; closing a panel removes its
  pill and overlay in the same transaction.
- **Decision (Escape and pointer chrome):** Escape precedence is drag cancel → placement disarm →
  focused panel returns focus to the map canvas → existing measurement ladder; a shared
  `src/chartPointerChrome.ts` owns the crosshair class and `isEnabled()`-guarded doubleClickZoom
  per map via an owner set so switching between measurement and VRM/EBL placement cannot drop the
  crosshair or re-enable a zoom handler the other tool still needs. Placement modes are mutually
  exclusive; finished measurements and VRM/EBL instances coexist.
- **Review fixes folded in:** R&B `detail > 1` clicks ignored + guard raised to 500 ms (covers the
  platform double-click window), pointer-scale duplicate-click tolerance (pure epsilon lowered to
  0.01 m), antimeridian-safe `midpointLngLat`/`labelAnchor` with copy return + unit tests,
  `.chart-inspect` added to the Escape stop-list, measurement-source hits filtered before
  `inspectAt`, `isToolOverlaySourceId` behaviour test in `check:display`. The pre-commit Open Code
  review of this working tree additionally found and fixed: cross-adapter pointer-chrome ownership
  (shared module), range slots widened to 12ch for maximum ranges, and panel pointer-down focus +
  canvas tabindex fallback so Escape really returns focus to the map.
- **Verification:** `npx tsc --noEmit` 0; `check:tokens` 210/4; `check:settings` 7 sections;
  `check:telemetry` OK; `check:menu` 666; `check:view` 436; `check:display` 394; `check:palette` /
  `check:catalog` / `check:symbols` OK; `cargo test --lib` **273 passed / 0 failed / 2 ignored**;
  `cargo check --all-targets` exit 0, 0 warnings; `npm run build` exit 0 (197 modules, CSS 127.23 kB,
  JS 1,686.37 kB); `git diff --check` clean. `src-tauri/Cargo.toml` untouched and excluded from the
  commit.
- **Not re-run:** live `npm run tauri:dev` visual pass (VRM/EBL handles, panel drag/clamp, pill
  focus/close, cap eviction, Day/Dusk/Night, Escape ladder, Slice 1 review fixes) and
  `npm run tauri build` — both remain owed.

## [2026-12-26] VRM/EBL Focus-Loss Fix — Layer Reinstall Gate and Authoritative Snapshot

- **Root cause:** `vrmEblOverlay.installLayers()` returned early when `map.isStyleLoaded()` was
  false. MapLibre's `Map.isStyleLoaded()` delegates to `Style.loaded()`, which also requires every
  tile manager (and in-view tiles) to be loaded; it is false during `style.load` and while chart
  tiles load. So after a style rebuild (or a focus-refresh window) the `routepro-vrm-ebl` source
  and four layers were never re-created and `setData` was skipped, while the provider-driven DOM
  panels/handles stayed visible. A partial layer re-add would also put the 6 px casing halo above
  the line and hide it.
- **Decision:** the overlay now tracks `styleReady` (set by `style.load`, with a one-time
  `map.getStyle()` probe if the listener attached after the initial load) and never consults
  `map.isStyleLoaded()`. If any of the four layers is missing, all existing VRM/EBL layers are
  removed and the group is re-created in paint order from the current palette. A deferred install
  sets `dataPending`; map `idle` retries it, window `focus` re-renders the overlay, and window
  `blur` cancels any in-flight drag so no live patch is left behind. `pushData` refuses an empty
  FeatureCollection while provider instances exist.
- **Decision:** `VrmEblProvider` now publishes a synchronous `getState()` (its ref) and `ChartView`
  passes that to the overlay controller and context menu instead of the post-render state ref — a
  focus/create/clear transition cannot hand the controller a stale or empty snapshot between React
  commits. The active opacity expressions use `["boolean", ["get", "active"], false]` with visible
  fallbacks (0.95/0.55 line, 1/0.7 anchor).
- **Verification:** `check:telemetry` gains the focus-flip feature-integrity unit checks (same
  count/kinds/geometry, only `active` flips; cleared focus keeps all features) and source
  regressions (no `map.isStyleLoaded()`, whole-group reinstall, idle/focus/blur repair, empty
  guard, boolean expressions, provider getter wiring). `npx tsc --noEmit` 0; `check:tokens` 210/4;
  `check:settings` 7; `check:telemetry` OK; `check:menu` 666; `check:view` 436; `check:display` 394;
  `check:palette` / `check:catalog` / `check:symbols` OK; `cargo test --lib` 273 passed / 0 failed /
  2 ignored; `cargo check --all-targets` 0 warnings; `npm run build` exit 0 (197 modules, CSS
  127.23 kB, JS 1,687.18 kB); `git diff --check` clean. `src-tauri/Cargo.toml` untouched.
- **Not re-run:** live `npm run tauri:dev` confirmation of the focus-loss scenario and
  `npm run tauri build` — both remain owed.

## [2026-12-26] Tooltip & Disabled-Reason Readability (Rule 7 Global Rule)

- **Audit (measured, not assumed):** the product has no bespoke tooltip component — tooltips are
  native `title` attributes (`Button`, `Badge`, `Popover` trigger, drawer handle, zoom buttons,
  VRM/EBL handles/pills, the context menu's disabled rows) and the rich tooltip is the curated
  `Popover` (`triggerMode="hover"`, mounted as `SetupInfoPopover`). `src/` carries **no**
  `role="tooltip"`, `.ui-tooltip` or `filter:` rule. Disabled-state CSS in `ui.css`:
  `.ui-btn:disabled`, `.ui-input:disabled`, `.ui-switch:has(…)`, `.ui-toggle-row:has(…)`,
  `.ui-radio:has(…)`, `.ui-radio--segment:has(…)`, `.ui-slider__input:disabled`,
  `.ui-checkbox:has(…)` (all `opacity: 0.55`), plus
  `.ui-context-menu__item[aria-disabled="true"]` (`color: var(--text-faint)` only). `App.css` has
  no dimming rule.
- **Leak found and fixed:** `.ui-toggle-row:has(.ui-switch__input:disabled) { opacity: 0.55 }` dimmed
  the whole row — and `SetupChartsSection`'s `— not installed` overlay rows are a **disabled** row
  whose `ⓘ` tooltip (`SetupInfoPopover`) lives in the sibling `ui-toggle__info` slot inside that row,
  so the popover plate and ink were multiplied by 0.55 (and an ancestor `opacity` cannot be undone
  from a child). The dim is now scoped to `.ui-toggle-row:has(.ui-switch__input:disabled) .ui-toggle`;
  the row itself keeps only `cursor: default` + the hover suppression, and `Toggle` renders `info`
  outside its `<label>`.
- **Decision (tooltip surface):** `.ui-popover` declares its plate and ink from tokens and pins
  itself opaque/unfiltered — `color: var(--text)`, `background: var(--surface-card)`,
  `opacity: 1`, `filter: none`; `.ui-popover__title` keeps `color: var(--text)`. Zero new tokens,
  no raw colour literal.
- **Decision (disabled reason shape):** a disabled control that owes the operator a reason keeps
  `aria-disabled="true"` + `title` (hoverable, focusable) — never the native `disabled` attribute,
  which swallows the platform tooltip. The context menu's disabled rows (`Tools → Clear measurement`,
  `Combined VRM/EBL`, `Clear VRM/EBL`, `Properties`; `title={item/subItem.disabled ? disabledReason :
  undefined}`) dim ink through `color` only and declare no `opacity`/`filter`/`pointer-events`/
  `visibility`. The `Button` sheet gains `.ui-btn[aria-disabled="true"]` with the same `opacity: 0.55`
  + `cursor: default`, every `Button` `:hover` guard (5 in `ui.css`, 7 in `App.css` — including
  `.chart-zoom__btn` and `.app__statusbar__tool-pill`, whose selectors do not name `.ui-btn`) now
  also excludes `[aria-disabled="true"]`, and `NavRail` (whose `title` **is** the collapsed-state
  tooltip) moves from `disabled={entry.disabled}` to `aria-disabled={entry.disabled || undefined}`
  with a `choose()` guard.
- **Guard:** `check:telemetry` walks every top-level rule of `ui.css` / `App.css` and pins: no
  tooltip carrier (`.ui-popover*`, `.ui-context-menu*`, `.ui-toggle__info`) carries an `opacity`
  other than `1` or a `filter` other than `none`; a disabled dim rule targets a leaf control or the
  toggle row's own `.ui-toggle` label (never a tooltip-host wrapper); the row rule carries no
  `opacity` while the label rule carries `opacity: 0.55` + `cursor: default`; `.ui-popover` /
  `.ui-popover__title` declarations; `Toggle`'s `info`-outside-`<label>` shape; the disabled
  `SetupInfoPopover` row still exists in `overlayRows`; `NavRail`'s `aria-disabled` + `title`; every
  `Button` hover guard — the pattern matches `.ui-btn*`, `.chart-zoom__btn` and
  `.app__statusbar__tool-pill`, so the two `App.css` Button classes that do not name `.ui-btn` are
  covered too — excludes `[aria-disabled="true"]`. `check:menu` pins the disabled-reason `title`
  wiring on top-level and submenu rows and the colour-only `[aria-disabled="true"]` row.
  Tamper-tested five ways (row opacity, popover opacity, dropped hover exclusion on `.ui-btn--ghost`
  and on `.chart-zoom__btn`, NavRail native `disabled`) — each fails with the named message.
- **Docs:** `ui-standards.md` §6 new "Tooltip & disabled-reason readability (global)" subsection +
  checklist item; `MASTER_GUARDRAILS.md` Rule 7 bullet; `tauri-standards.md` Rule 7 mirror.
- **Not re-run:** live `npm run tauri:dev` visual pass of the disabled `— not installed` row's `ⓘ`
  popover, the context-menu disabled reasons and the `aria-disabled` `Button` styling in Day / Dusk /
  Night, and `npm run tauri build` — both remain owed.

## [2026-12-27] Measurement & VRM/EBL UX Tweaks (Close, Tag Dismiss, Finish, Scratchpad)

- **Decision (VRM/EBL close):** the close control lives inside the draggable header, so it stops
  `pointerdown`/`click` propagation and `beginPanelDrag` refuses any activatable target
  (`isActivatableTarget`). The drag therefore never captures the pointer the click needs, and
  closing an instance clears the panel, handles, overlay features and status pill through the
  single provider state. `Clear VRM/EBL` stays; per-instance rows `Close VRM/EBL <ordinal>` are
  generated up to `VRM_EBL_MAX_COUNT_MAX` and read `VrmEblMenuState.instances`, so closing one of
  two leaves the other intact.
- **Decision (tag dismiss):** the pure reducer gains `remove`; the overlay exposes `remove(id)`;
  completed tags mount a compact `Button` `×` with `pointer-events: auto` while the tag layer, tag
  and live draft stay click-through (`pointer-events: none`, draft `aria-hidden`), and the click
  stops propagation so placement never sees it.
- **Decision (finish):** one `completePolyline()` commit path serves `Enter` (only once >= 2
  vertices = >= 1 leg), the `Finish polyline` context-menu row (`measure.canFinish`) and the
  scratchpad `Finish`; `Escape` remains cancel / step-back.
- **Decision (scratchpad):** a new `MeasureScratchpad` floating dialog opens with `Polyline
  Measure`; it logs committed legs as `S1`, `S2`, … with Bearing and Range (`tabular-nums`), shows
  the total (`—` when empty), exports TSV (header + leg rows + Total) for Excel with a
  clipboard-refusal notification, closes with `×`, and drags via pointer capture clamped to the map
  frame with `onLostPointerCapture` resetting a stuck drag. After a finish it shows the most
  recent completed polyline so the export still works; it hides on idle. Pure helpers in
  `chartMeasure.ts` (`polylineLegLabel`, `polylineScratchpadRows`, `polylineScratchpadTsv`) are
  gate-tested.
- **Decision (shared target predicate):** `src/domTargets.ts` owns `isEditableTarget` /
  `isActivatableTarget`; the measurement overlay, VRM/EBL overlay and scratchpad import them so a
  control press is never swallowed.
- **Verification:** `npx tsc --noEmit` 0; `check:tokens` 210/4; `check:settings` 7;
  `check:telemetry` OK (new pure / row / TSV / remove / summary tests, CSS and wiring checks);
  `check:menu` 687; `check:view` 436; `check:display` 394; `check:palette` / `check:catalog` /
  `check:symbols` OK; `npm run build` exit 0 (CSS 130,449 B, JS 1,694,238 B); `git diff --check`
  clean. `ocr review` had no LLM endpoint; the `ocr delegate` workspace spec (12 files) was
  reviewed against the resolved rules and the valid items folded in. No Rust change;
  `src-tauri/Cargo.toml` untouched and excluded from the commit.
- **Not re-run:** live `npm run tauri:dev` visual pass (VRM/EBL close + per-instance close, tag
  `×`, Enter / Finish, scratchpad drag/clamp/TSV copy, Day/Dusk/Night) and `npm run tauri build` —
  both remain owed.

## [2026-12-27] Polyline Scratchpad `×` Closes and Removes the Associated Polyline

- **Decision (close semantics):** the scratchpad `×` now removes the polyline it is associated with
  and closes the modal, matching the measurement tag `×` and VRM/EBL `×`. `ChartView.closeScratchpad`
  calls the same overlay `remove(...)` path: `remove(null)` clears the active draft (previewing →
  armed, completing no measurement and keeping the tool), otherwise `remove(scratchpadPolylineId)`
  removes the last-completed polyline; then it clears the reference and sets `scratchpadOpen(false)`.
- **Decision (shared removal action):** `MeasureAction`'s `remove` id widened to `string | null`;
  the reducer clears the active draft for `null` (no-op when not previewing) and filters completed
  rows for a string. `MeasureOverlay.remove(id: string | null)` resets `leftDown` and logs the
  matching reason (`removed active draft` / `removed measurement <id>`).
- **Decision (explicit scratchpad reference):** `ChartView` tracks `scratchpadPolylineId` as state
  rather than deriving the last completed polyline. A layout effect associates a newly finished
  polyline while the scratchpad is open (same paint, no flicker); the reference is cleared when the
  measurement leaves the summary and on `startMeasure` / `clearMeasurements` / `armVrmEbl` / close,
  so an older completed polyline can never linger after dismissal. `Copy for Excel` and `Finish`
  are unchanged.
- **Verification:** `npx tsc --noEmit` 0; `check:tokens` 210/4; `check:settings` 7;
  `check:telemetry` OK (new `remove(null)` reducer tests + overlay / ChartView / scratchpad wiring
  needles); `check:menu` 690; `check:view` 436; `check:display` 394; `check:palette` /
  `check:catalog` / `check:symbols` OK; `npm run build` exit 0 (CSS 130,449 B, JS 1,694,828 B);
  `git diff --check` clean. No Rust change; `src-tauri/Cargo.toml` untouched and excluded from the
  commit.
- **Not re-run:** live `npm run tauri:dev` pass (scratchpad `×` during a draft clears the draft and
  closes; after finish removes the completed polyline while other measurements stay; reopening does
  not resurrect it; Copy/Finish unchanged) and `npm run tauri build` — both remain owed.

## [2026-12-27] Voyage Plan Milestone 1: V011 Schema, Voyage Contract and the Pure Leg Module

- **Decision (schema):** `V011__voyage_plan.sql` adds `voyages` (name, nullable reserved
  `vessel_id` with no FK, ports, `planned_etd_epoch_secs` where 0 = ETD not planned,
  `planned_speed_kn`, `status` in `draft|active|archived`, notes, `created_epoch_secs` /
  `updated_epoch_secs`) and `voyage_waypoints` (`voyage_id REFERENCES voyages(id) ON DELETE
  CASCADE`, `seq_order`, lat/lon, optional `leg_speed_kn` / `turn_radius_nm` / `xtd_port_nm` /
  `xtd_stbd_nm`, `chart_ref`, notes) with `UNIQUE (voyage_id, seq_order)` as a unique index. The
  CHECKs repeat the Rust rules (blank name, status vocabulary, lat/lon range, speed band
  `(0, 60]` kn, non-negative clearance). **No derived columns exist** — true course, leg distance,
  cumulative distance, elapsed time and ETA are computed on the fly and never stored.
- **Decision (Rust contract):** new `src-tauri/src/voyage.rs` — `Voyage`, `VoyageDraft`,
  `VoyageSummary`, `VoyageWaypoint`, `VoyageWaypointInput`, `VoyageDetail` (snake_case JSON keys,
  `Option` -> `null`) behind six commands registered in `lib.rs`: `voyage_list`, `voyage_get`
  (null = no such voyage), `voyage_create`, `voyage_update` (stamps `updated`, keeps `created`;
  unknown id named in the refusal), `voyage_delete` (false = id already gone) and
  `voyage_waypoints_replace(voyageId, waypoints)` (`rename_all = "camelCase"`). The replace runs
  in one `BEGIN IMMEDIATE` transaction: confirm the voyage, DELETE its rows, INSERT the new list
  with `seq_order` assigned from array position (the client never sends an order), bump the
  voyage's `updated_epoch_secs`, read back — a failure halfway restores the previous list. Every
  write answers with the rows read back; `normalized()` is the trust boundary (bounded text,
  status vocabulary, ETD <= 4_102_444_800 so a millisecond epoch is refused, speed in `(0, 60]`).
- **Decision (TS boundary):** pure `src/voyage.ts` (`VOYAGE_SOURCE_ID = "routepro-voyage"`):
  `voyageLegs` reuses `chartMeasure.ts`'s `haversineMetres` / `initialTrueBearingDeg` (one
  distance, one course), assigns nm, cumulative sums and ETA = ETD + cumulative hours, and guards
  the NaN sources — a coincident pair yields `courseDeg: null` (never the bearing helper's NaN),
  an off-sphere fix makes the leg uncomputable (`null` distance, no partial totals), an unknown
  speed or an unplanned ETD answers `null` (no partial sums). `formatVoyageCourse` /
  `formatVoyageDistance` / `formatVoyageElapsed` turn every null into the shared placeholder;
  `validateVoyageDraft` / `validateVoyageWaypoints` mirror the Rust bounds; `voyageFeatureCollection`
  builds the `routepro-voyage` LineString + waypoint Points (off-sphere fixes omitted).
  Record mirrors live in `src/types.ts` (Rule 11); `isToolOverlaySourceId` gains the third
  tool-overlay source.
- **Deferred to the next schema slice (or a V011 addendum) before Route Setup / Editor UI:**
  voyage-level calc-method/symbol defaults, IANA time zones, and per-leg override reset are
  deliberately NOT in V011 — they have to land (as a new migration or a V011 addendum) before the
  Route Setup / Editor UI is built on top of this contract.
- **Verification:** `cargo test --lib` 289 passed / 0 failed / 2 ignored (was 273 — 16 voyage
  tests: round-trip, null preservation, update stamps, list order + measured counts, seq_order
  from array position, atomic reorder, rollback on a failing insert, cascade delete, schema CHECK
  guards, no-derived-columns pragma sweep, validation refusals, Db-level CRUD path);
  `cargo check --all-targets` exit 0, 0 warnings; `npx tsc --noEmit` 0; `npm run check:voyage`
  Voyage gate OK — 146 checks; `check:tokens` 210/4; `check:settings` 7; `check:telemetry` OK;
  `check:display` 394; `check:view` 436; `check:menu` 692; `check:palette` / `check:catalog` /
  `check:symbols` OK; `npm run build` exit 0; `git diff --check` clean.
  `src-tauri/Cargo.toml` untouched and excluded from the commit.
- **Not run (owed):** live `npm run tauri:dev` pass (first launch logs
  `db: applied V011__voyage_plan.sql (schema version 11)`, second launch applies nothing) and
  `npm run tauri build`.

## [2026-12-27] Startup Chart Render Fix (getStyle Probe) + V012 Voyage Defaults

- **Root cause (startup blank chart):** the ChartView style effect deferred a rebuild with
  `if (map.isStyleLoaded()) apply(); else map.once("style.load", apply);`.  Measured in the
  installed maplibre-gl 6.22 bundle: `isStyleLoaded()` is `Style.loaded()` — `_loaded` AND no
  pending `_updatedSources` AND every tile manager loaded AND the image manager loaded — so it
  stays false while any source/tile loads, INCLUDING after `style.load` has already fired (once
  per style).  A rebuild that landed in that window registered a `style.load` listener no future
  event would call; the chart style never landed until a dep change (a colour-scheme switch) re-ran
  the effect when the map was idle.  This is the same lesson the VRM/EBL overlay recorded
  (2026-12-26) — the chart's own deferrals were still on the old predicate.
- **Decision (fix):** the ChartView style effect now gates on `map.getStyle()` (`serialize()`
  answers undefined only between `setStyle` and that style's `style.load`; MapLibre's own
  `_updateStyle` still defers a mid-load `setStyle` safely), the paint effect's rAF gate probes
  `map.getStyle()` too, and `chartSymbols.waitForStyle()` probes `map.getStyle()` instead of
  `isStyleLoaded() === true`.  `check:telemetry` gains a regression guard: `isStyleLoaded` must not
  appear (comments stripped) in `ChartView.tsx` / `chartSymbols.ts`, the `if (map.getStyle())
  apply();` gate and the paint gate must be present.
- **Decision (V012):** `V012__voyage_plan_defaults.sql` adds the voyage-level defaults deferred
  from V011 — `default_calc_method` (`mercator | great_circle | composite_gc`, CHECK, default
  `mercator`), `default_wp_symbol`, `departure_tz`, `arrival_tz` (IANA shape, `''` = not stated)
  and four nullable expected drafts (`fore/aft/mean/lightest_draft_m`, 0–100 m CHECK, NULL = "not
  recorded", never a fabricated zero).  Rust `Voyage`/`VoyageDraft`, `normalized()` (an empty
  method normalises to `mercator`), SQL columns/insert/update and the TS mirrors
  (`types.ts`, `validateVoyageDraft`) updated; `check:voyage` pins the V012 SQL, the parity of the
  8 new fields and the validation refusals.  The calc method is consumed by the leg maths in M2.
- **Verification:** `cargo test --lib` 293 passed / 0 failed / 2 ignored (was 289 — V012 round-trip,
  refusals, schema guard and the v011→v012 forward migration); `cargo check --all-targets` exit 0,
  0 warnings; `npx tsc --noEmit` 0; `check:voyage` 187 checks; `check:telemetry` OK;
  `check:tokens` 210/4; `check:settings` 7; `check:display` 394; `check:view` 436; `check:menu`
  692; `check:palette` / `check:catalog` / `check:symbols` OK; `npm run build` exit 0;
  `git diff --check` clean.  `src-tauri/Cargo.toml` untouched and excluded from the commit.
- **Not run (owed):** live `npm run tauri:dev` pass confirming the chart renders at startup without
  a scheme change and that V012 applies once (`schema version 12`), plus `npm run tauri build`.

## [2026-12-27] Voyage Plan M2: Route Editor, `routepro-voyage` Overlay, Calc Method and Override Reset

- **Decision (calc method + reset, pure):** `src/voyage.ts` gains `resolveCalcMethod`,
  `rhumbLineLeg` (Mercator rhumb-line distance `R·√(Δφ² + q²·Δλ²)` and `atan2(Δλ, Δψ)` course),
  the `voyageLegs` `calcMethod` argument + `default_calc_method` support (`composite_gc` currently
  uses the great-circle leg maths — documented `shortcut:`), `resetWaypointOverrides(waypoints,
  rows | "all")` (clears only `leg_speed_kn` / `turn_radius_nm` / `xtd_port_nm` / `xtd_stbd_nm`,
  same order, other fields and unselected rows untouched), `waypointHasOverride` and
  `waypointInputFromRecord`.  `chartMeasure.ts` untouched (the rhumb maths lives in voyage.ts).
- **Decision (guarded door + session state):** new `src/voyageApi.ts` (`safeInvokeDetailed`;
  `voyage_list` / `voyage_get` / `voyage_create` / `voyage_update` / `voyage_delete` /
  `voyage_waypoints_replace` with camelCase `voyageId`) and `src/voyageProvider.tsx`
  (`VoyageProvider` mounted in `App.tsx` beside `VrmEblProvider`): voyages list, selected detail
  and the waypoint draft (index = order), `resetOverrides` through the pure helper, `save` =
  validate → replace → adopt the stored rows, `discard` re-seeds from the stored detail.
- **Decision (overlay):** new `src/voyageOverlay.ts` — `routepro-voyage` source + three token-only
  layers (`voyage-line-casing`, `voyage-line` dashed, `voyage-vertex`) from the palette roles,
  `styleReady` + `map.getStyle()` probe (never `isStyleLoaded()`), `style.load` reinstall + `idle`
  retry, `setData(voyageFeatureCollection(...))`; created beside the map in `ChartView`, refreshed
  on `voyage.waypoints`, disposed with the map.  `ChartView` now filters tool-overlay hits through
  `isToolOverlaySourceId(feature.source)` (one boundary for measure / VRM-EBL / voyage) — no
  `MEASUREMENT_SOURCE_ID` in the view any more.  `isToolOverlaySourceId` itself unchanged.
- **Decision (UI):** new `src/components/SetupVoyageSection.tsx` mounted by `SetupDrawer` for the
  `voyage-planning` module (the placeholder is gone there; `SetupPlaceholderSection` stays for
  Hydro & Met's half): voyage list + create card + selected-voyage editor showing derived course /
  distance / elapsed per leg and the total/ETA (`voyageLegs` with the voyage's stored method),
  add/remove waypoint, per-row and route-wide override reset, Save (disabled via `aria-disabled` +
  title when clean or invalid) and Discard; approved primitives only, no data access in the view.
- **Verification:** `cargo test --lib` 293 passed / 0 failed / 2 ignored (unchanged — no Rust
  change in this commit); `npx tsc --noEmit` 0; `check:voyage` **256** checks (reset, rhumb/course
  maths, composite shortcut, api/provider/overlay/section/drawer/App/ChartView wiring,
  `chartMeasure.ts` untouched); `check:telemetry` OK (voyage-planning branch + `isToolOverlaySourceId`
  filter needles updated); `check:tokens` 210/4; `check:settings` 7; `check:display` 394;
  `check:view` 436; `check:menu` 700; `check:palette` / `check:catalog` / `check:symbols` OK;
  `npm run build` exit 0; `git diff --check` clean.  `src-tauri/Cargo.toml` untouched and excluded
  from the commit.
- **Not run (owed):** live `npm run tauri:dev` pass (voyage create → add waypoints → overlay
  draws → reset overrides → save round-trip; startup chart render check) and `npm run tauri build`.

## [2026-12-27] Routes & Voyages Split — V013 (Commit 1)
- **Decision (schema):** `V013__routes_and_voyages.sql` separates the reusable planning product
  (`routes` + `route_waypoints` — per-waypoint `radius_circle`, unique `(route_id, seq_order)`,
  cascade FK) from the operational dossier (`voyages`: `route_id` FK `ON DELETE RESTRICT`,
  `route_fingerprint`, ETD/ETA, time zones, nullable drafts, notes, `audit_pdf_relative_path` /
  `_bytes` / `_sha256`, `closed_epoch_secs`).  Existing V011/V012 rows become ROUTES (same ids;
  waypoints keep ids + order); the old tables are dropped and the dossier table starts empty — no
  voyage rows are invented from routes.
- **Decision (Rust):** new `src-tauri/src/route.rs` owns the shared validators and bounds
  (`pub(crate)`, imported by `voyage.rs`), the route CRUD (`route_list/get/create/update/delete/
  duplicate/waypoints_replace`), the FNV-1a `route_fingerprint`, and refuses a delete while a
  voyage still uses the route.  `voyage.rs` is the dossier: create (fingerprint stamped from the
  route), update (re-baselines; archived is frozen), `voyage_acknowledge_route`, and `close_voyage`
  — renders the audit PDF through `report.rs`, writes it under `<data_root>/voyages/<route_id>/`,
  records relative path/bytes/SHA-256 + close stamp and archives the row; the file is removed again
  if the row update fails (compensable write).
- **Decision (pure):** new `src/route.ts` is the shared pure core — `routeSetupIssues`,
  `routeReadiness`, `routeVoyageGate`, `routeFingerprint` (same canonical text + FNV-1a over UTF-8
  as Rust, pinned to the one golden vector `b6ae79dd` by the Rust test AND `check:voyage`),
  `WAYPOINT_SYMBOLS` (four text glyphs), the leg maths and validation, the overlay builder.
  `src/voyage.ts` keeps the dossier draft validation plus re-exports of the earlier names.
- **Decision (providers):** `src/routeProvider.tsx` owns route list/detail/waypoint draft;
  `src/voyageProvider.tsx` owns the dossiers (`routeChanged` from the two fingerprints,
  `acknowledge`, `close`); both mounted in `App.tsx`; `ChartView` reads the draft via `useRoute()`.
- **Verification:** `cargo test --lib` 285 passed / 0 failed / 2 ignored; `cargo check --all-targets`
  exit 0; `npx tsc --noEmit` 0; `check:voyage` 365; `check:display` 394; `check:telemetry` OK;
  `check:tokens` 210/4; `check:menu` 706; `check:catalog` / `check:view` 436 / `check:palette` /
  `check:settings` 7 OK; `npm run build` exit 0; `git diff --check` clean. `src-tauri/Cargo.toml`
  untouched and excluded from the commit.
- **Not run (owed):** live `npm run tauri:dev` pass (V012→V013 on an existing DB, route → waypoints
  → overlay → save, voyage create → acknowledge → close PDF) and `npm run tauri build`.

## [2026-12-27] Routes & Voyages — 4-Tab Drawer, Waypoint Properties Modal, Gate Pins (Commit 2)
- **Decision (drawer):** the `Voyage Planning` module is renamed `Routes & Voyages` (id
  `routes-voyages`) and opens four simulated tabs under the Charts tab cap — `Routes`
  (`SetupRoutesSection`: list, duplicate, delete, create), `Route Details`
  (`SetupRouteDetailsSection`: defaults editor with Combobox selects, the `routeReadiness` verdict
  and the ordered waypoint editor with `routeLegs` figures, override resets, Save/Discard) and
  `Voyages` (`SetupVoyagesSection`: dossier list + the `routeVoyageGate` route-first New voyage
  form, templates refused as a source) and `Voyage Details` (`SetupVoyageDetailsSection`: the
  passage dossier, the non-blocking route-changed notice with Accept changes, Close voyage and
  the audit snapshot record).  `SetupVoyageSection.tsx` is deleted; the new strip is a real
  `role="tablist"` with roving tabindex (`handleRoutesTabKeys`, `SET_ROUTES_TAB`).
- **Decision (modal):** new `src/components/WaypointPropertiesModal.tsx` — the shared editor for
  one waypoint (name, lat/lon, leg speed, turn radius, XTD port/stbd, radius circle, chart ref,
  notes), validated with `validateRouteWaypoints` and applied to the provider's draft.
  `ChartView` opens it from BOTH gestures using the SINGLE `matches` array: a click on a
  `routepro-voyage` waypoint feature (`kind === "waypoint"`, `seqOrder` = draft index) and the
  context menu's `Properties` command when `waypointSeqOrder !== null`
  (`chartContextMenu` payload + `CHART_PROPERTIES` branch → `actions.showWaypointProperties`).
- **Verification:** `npx tsc --noEmit` 0; `check:voyage` **404**; `check:telemetry` OK (module tree
  + ROUTES_TABS pins); `check:menu` **718** (waypointSeqOrder / showWaypointProperties pins);
  `check:display` 394; `check:tokens` 210/4; `check:catalog` / `check:view` 436 /
  `check:palette` / `check:settings` 7 OK; `npm run build` exit 0; `cargo check --all-targets` 0;
  `cargo test --lib` 285 / 0 failed / 2 ignored (no Rust change in this commit).
  `src-tauri/Cargo.toml` untouched and excluded from the commit.
- **Not run (owed):** live `npm run tauri:dev` pass (4-tab drawer, waypoint click + right-click
  Properties modal, route → voyage → close PDF round-trip, V012→V013 migration) and
  `npm run tauri build`.

## [2026-12-27] Routes & Voyages Workflow: Guarded Switching, Shared-Route Fork, Copy-then-Close, Stale Scan, Reverse Route, Stop Seam (V014–V015)
- **Decision:** **one active route** (`activeRouteId`) and **one active voyage** (`activeVoyageId`,
  session-only — no `AppSettings` field).  Selecting a voyage switches the active route FIRST
  through `RouteProvider.requestSelect(id, then)` with the voyage selection as the continuation, so
  the `routepro-voyage` overlay, `Route Details` and the route-changed notice all describe the same
  passage.  `VoyageProvider` calls `useRoute()` (hence `RouteProvider` stays the outer provider) and
  re-reads the voyage detail whenever `routeRevision` moves.
- **Decision:** the **dirty-draft switch guard lives once, in `RouteProvider`** (`pendingSwitch`,
  `saveAndSwitch`, `discardAndSwitch`, `cancelSwitch`); `RouteSwitchGuard` is only its face,
  mounted beside the Routes & Voyages tab panel so it is up on all four tabs.  `select` stays
  unguarded for switches after a committed write (create / duplicate / fork / reverse).  Known
  limit recorded in the provider: the Route Details header form is section-local, so only the
  waypoint draft is guarded.
- **Decision:** saving edits to a route that **2+ open voyages** reference prompts (measured by
  `route_voyage_usage`, never a cached count): **Update shared route** or **Save as new route &
  bind here** (fork + re-point one voyage in one Rust transaction, fingerprint re-baselined so a
  deliberate fork raises no notice).  `open_count <= 1` saves in place and relies on the
  non-blocking notice.  Archived voyages stay frozen; the fork forces `is_template: false`.
- **Decision:** the `ON DELETE RESTRICT` refusal names both branches — `used by N open voyage(s)
  and M archived voyage(s)` — and says what the operator can do; the schema constraint stays the
  backstop.
- **Decision:** **Copy Voyage** persists the copy first (unplanned: ETD/ETA `0`, status `draft`,
  fingerprint re-baselined), stamps `superseded_by_voyage_id` on the original in the same
  transaction, and only then closes/archives the original — so the baked audit PDF names its
  successor and a validation failure strands nothing.  A close failure after the insert reports
  both facts and leaves the copy as a real row.
- **Decision:** the **stale scan is pure** (`voyageStaleness` / `staleVoyages` /
  `isUnstartedDraft` in `src/voyage.ts`, the clock passed in by the tab).  Stale = ETD + 24 h or
  untouched 30 d, `archived` never, suppressed while `stale_ack_epoch_secs >= triggerEpochSecs`.
  `Keep Open` stamps `stale_ack_epoch_secs` and deliberately leaves `updated_epoch_secs` alone (it
  is not an edit).  `Discard Draft` is offered only for an unstarted draft and asks in a `Modal`.
- **Decision:** **Reverse Route is a duplicate**, never an in-place flip, built from the stored
  waypoints with the draft clean (`route_create_with_waypoints`).  **Option A leg mapping**:
  waypoint fields (`name`, `lat/lon`, `turn_radius_nm`, `radius_circle`, `chart_ref`, `notes`,
  `stop_kind`, `hold_hours`) stay with their waypoint; leg fields (`leg_speed_kn`, `xtd_port_nm`,
  `xtd_stbd_nm`) move with the leg and port↔starboard swap; the original first row's leg fields are
  dropped.  `swapPassagePorts` is the port seam — routes carry no port labels at V013, so nothing
  pretends a swap happened.
- **Decision:** **V015 stop seam**: `stop_kind` vocabulary (`'' | waypoint | pilot | anchorage |
  port | canal`) + `hold_hours` (0–720).  ETA maths: a hold at the waypoint a leg sails from
  delays its departure; the destination's hold is recorded on the leg but is not passage time; zero
  holds reproduce the V013 numbers exactly.  The **fingerprint is versioned**: `v1` text (golden
  `b6ae79dd`) while no waypoint carries a stop or hold, `v2` (golden `344688ed`) the moment one
  does — the moment the passage's maths changes.
- **Decision:** `voyage_open_audit_pdf` takes a voyage **id**, reads the stored relative path,
  re-validates it lexically (`file_ops::safe_relative_path`) and checks canonical containment in
  the data root before calling the opener plugin's Rust API — no new capability scope.
- **Verification:** `cargo check --all-targets` 0; `cargo test --lib` **294** passed / 0 failed /
  2 ignored; `npx tsc --noEmit` 0; `check:voyage` **541**; `check:telemetry` OK; `check:menu`
  **722**; `check:display` 394 (`src/route.ts` now in `pureFiles`); `check:tokens` 210/4;
  `check:view` 436; `check:settings` 7; `check:palette` / `check:catalog` / `check:symbols` OK;
  `npm run build` exit 0; `git diff --check` clean.  `src-tauri/Cargo.toml` untouched and unstaged.
- **Not run (owed):** live `npm run tauri:dev` pass (V012→V013→V014→V015 migration, guard, shared
  route prompt, stale card, Copy voyage PDF, Reverse route, stop/hold) and `npm run tauri build`.


## [2026-12-27] Route-Build Workflow, Compact Property Sheets, 3-Tab Drawer and UTF-8 Repair (V016)
- **Decision:** UTF-8 mojibake was repaired at the source (one shared decoder for CP1252-misread
  UTF-8 sequences) across the route/voyage sources and `ui.css`; no gate pattern can catch a
  corrupted glyph, so the fix is recorded here and the scan is `node`-based, not visual.
- **Decision:** **one click from "new" to building**. `New route` prompts for a name prefilled
  `Route_MMDDYY`, creates the route, selects it and arms `routeBuildMode` (held as `buildRouteId`,
  so the mode follows the active route rather than needing an exit on every switch).  The banner is
  top-centre (`pointer-events: none` plate, only the Close button takes the pointer) and the
  context menu's `route` group (priority 250, gated on `routeBuild.active`) carries Add / Insert /
  Delete Waypoint and Exit Route Builder.
- **Decision:** **mouse-first waypoint editing on the chart** uses MapLibre's layer-scoped events
  (`mousedown` / `mousemove` / `mouseleave` on `voyage-vertex`), never a second
  `queryRenderedFeatures` call: MapLibre resolves the vertex itself, the drag maps the pointer with
  `map.unproject` into `updateWaypoint`, and a double-click is caught by a CAPTURE listener on the
  map container (which runs before MapLibre's canvas listeners) so the sheet opens instead of the
  double-click zoom.  The click that ends a drag is suppressed.
- **Decision:** the **waypoint sequence is immutable**.  It is the array position, rendered as a
  fixed `WPT N` label on the card and in the sheet; order changes by insert / remove / reverse,
  never by typing a number.  Coordinates are typed and displayed as **DDM**
  (`parseLatitudeDdm` / `parseLongitudeDdm` in `chartTelemetry.ts`, accepting the `formatLatitude`
  / `formatLongitude` output plus decimal degrees); an unparsable value reverts rather than
  guessing a position.
- **Decision:** the drawer carries **three** tabs (Routes / Route Details / Voyages).  The dossier
  moved into `VoyagePropertiesModal` — a segmented-tab sheet (Passage · Drafts & UKC · BRM · Audit)
  so it stays compact instead of a tall scroll; an archived voyage is read-only throughout.
  `RoutePropertiesModal` owns the route defaults and hands a shared-route save to
  `SharedRouteSaveModal`; `WaypointPropertiesModal` is a 2-column sheet with the incoming-leg strip.
- **Decision (schema, V016):** `route_waypoints.symbol` is a per-waypoint glyph and is
  **excluded from the fingerprint** (display-only, like notes); the voyage's BRM narrative
  (`squat_ukc_notes`, `pilotage_notes`, `weather_notes`, `tides_currents_notes`,
  `vts_contingency_notes`) is free text bounded at `MAX_NOTES_CHARS` and is baked into the audit
  PDF body.
- **Verification:** `cargo check --all-targets` 0; `cargo test --lib` **295** passed / 0 failed /
  2 ignored; `npx tsc --noEmit` 0; `check:voyage` **638**; `check:telemetry` OK; `check:menu`
  **743**; `check:display` 394; `check:view` 436; `check:tokens` 210/4; `check:settings` 7;
  `check:palette` / `check:catalog` / `check:symbols` OK; `npm run build` exit 0;
  `git diff --check` clean.  `src-tauri/Cargo.toml` untouched and unstaged.
- **Not run (owed):** live `npm run tauri:dev` pass (Route-Build add/insert/delete/drag, the banner,
  the three sheets, double-click from chart / card / row, V016 migration line) and
  `npm run tauri build`.

## [2026-12-27] Immediate Waypoint Persistence (Route-Build writes on every edit)

- **Decision:** every waypoint edit commits to SQLite **immediately** — add, insert, delete, a
  vertex drag's drop, a `WaypointCard` blur / Enter, the properties sheet's Apply and the explicit
  Save all funnel through `RouteProvider.commitWaypoints(next?)` / `commitWaypoint(index, patch)`
  → `writeWaypoints(id, list)` (`replaceRouteWaypoints` plus a `loadRoute` re-read, so the route's
  `updated_epoch_secs` is the store's stamp).  `updateWaypoint` stays a **live draft patch**: a
  drag paints on every pointer move and nothing is written until the release.
- **Drag threshold:** a press on a vertex only becomes a drag after **5 px**
  (`VERTEX_DRAG_THRESHOLD_PX`, the 4–6 px band).  Below it the press is still a click (nothing
  moves, nothing is written on release, the click handler is not suppressed); above it the vertex
  paints live and the mouseup commits.
- **No-op guard:** `waypointsEqual` (`src/route.ts`) short-circuits an identical draft, so a blur
  on an untouched field costs no round-trip and a clean draft answers Save with the stored rows.
- **The shared-route prompt has one host.** `pendingSharedSave` (`{ openCount }`) is raised by
  `commitWaypoints` when `route_voyage_usage.open_count >= 2`; `SharedRouteSaveHost` (mounted once
  in `ChartView`) renders `SharedRouteSaveModal` — Update shared route → `resolveSharedSave`,
  Save as new route & bind here → `forkRouteForVoyage` + `clearSharedSave`, Cancel →
  `cancelSharedSave` (the draft re-seeds from the stored rows).  `SetupRouteDetailsSection`
  therefore lost its own `loadRouteVoyageUsage` / `forkRouteForVoyage` / prompt state and is
  geometry only, and `saveAndSwitch` treats a pending prompt as "the prompt took over" (its
  pending switch is dropped so dialogs never stack).
- **Route-Build ergonomics:** `nearestUpstreamIndex(waypoints, lat, lon)` (pure, equirectangular
  segment distance) preselects the upstream waypoint of the nearest leg in the "Insert waypoint
  after:" prompt; a new route prefills `Route_MMDDYY` through `uniqueRouteName` (` (2)`, ` (3)` …
  against the current list) and is created with `mercator` + `wp_circle`; an archived voyage row
  carries an **Open PDF** action; setup defaults never gate plotting — only **Create Voyage**
  reads `routeReadiness`.
- **Removed (Rule 12):** `RouteProvider.setWaypoints` and `resetOverrides`, superseded by the
  commit path (the sheet's Reset overrides now commits
  `resetWaypointOverrides(waypoints, [index])`).
- **Verification:** `cargo check --all-targets` 0; `cargo test --lib` **295** passed / 0 failed /
  2 ignored; `npx tsc --noEmit` 0; `check:voyage` **671**; `check:telemetry` OK; `check:menu`
  **745**; `check:display` 394; `check:view` 436; `check:tokens` 210/4; `check:settings` 7;
  `npm run build` exit 0; mojibake scan 0 hits; `git diff --check` clean.
- **Not run (owed):** live `npm run tauri:dev` pass (one write per edit, the shared-route prompt
  from the chart, the 5 px drag threshold, the Insert preselect) and `npm run tauri build`.

## [2026-12-27] Checkpoint review — V014–V016 routes & voyages working tree

- **Decision:** the 42-path working tree is committed as **one** checkpoint (V014–V016, Route-Build
  mode, immediate waypoint persistence, 3-tab drawer + property sheets).  Earlier phases in this
  tree were never committed separately, so no intermediate commits were invented.
- **Decision:** `src-tauri/Cargo.toml` stays untouched and unstaged — `git diff --exit-code` on it
  returned 0 (empty content diff; the only output is the LF/CRLF working-copy warning).
- **Reviewed (the code, not only the gates):** `ChartView`'s vertex block — one `commitWaypoints()`
  call site on the drag path (after `mouseup`), the 5 px `VERTEX_DRAG_THRESHOLD_PX` gate before any
  `updateWaypoint`, `suppressClickAfterDrag` set only from `dragMoved`, and the container
  capture-phase `dblclick` listener removed with the same handler identity and `true` in cleanup.
  `SharedRouteSaveHost` — a Fork failure keeps the prompt open with its reason, Cancel →
  `cancelSharedSave` (draft re-seeds from the stored rows), Update → `resolveSharedSave`.
- **Left as notes, not fixed (no scope creep):** the recovery-only controls in
  `SetupRouteDetailsSection` (**Save waypoints**, **Discard**, the manual DDM **Add waypoint** row)
  now that every edit commits; a failed *Update shared route* closes the prompt and its reason only
  reaches `route.error`, which `ChartView` does not render; a drag whose `mouseup` lands outside the
  canvas leaves `dragPan` disabled.  All three, plus the tomorrow workflow items (re-entering Route
  Builder on an existing route, click-card-to-pan, the `WaypointCard` / `WaypointPropertiesModal` /
  `Routes` tab polish), are recorded in `progress.md` and `activeContext.md`.
- **Verification:** `git diff --check` 0 · `cargo check --all-targets` 0 warnings ·
  `cargo test --lib` **295** passed / 0 failed / 2 ignored · `npx tsc --noEmit` 0 ·
  `npm run build` exit 0 · `check:voyage` **671** · `check:menu` **745** · `check:telemetry` OK ·
  `check:display` 394 · `check:view` 436 · `check:tokens` 210/4 · `check:settings` 7 ·
  `check:palette` / `check:catalog` / `check:symbols` OK.  No secrets, no scratch files and no
  generated artifact among the changed paths.
- **Not run (owed):** `npm run tauri:dev` and `npm run tauri build`.

## [2026-12-28] Routes tab redesign — compact route cards, date filter/sort, Rust-measured distance

- **Decision:** the Routes tab is a **card list**, not a toolbar: the `Routes` card header carries
  **Create New Route** (a ghost action on the right), a full-width `ToggleList` row holds
  **Hide templates**, and the **Date filter** + **Sort** dropdowns are `Combobox` selects
  (Rule 7 §8: a list vocabulary is a `Combobox`, never a radio-dot row) side by side in a 2-column
  `.route-toolbar`.  The old name-filter `Input` + wrapped `New route` button row is gone.
- **Decision:** one new presentational component — `RouteCard.tsx` — owns the tile: bold truncating
  name (a real `Button`, so the keyboard can select), optional `Template` hint, a 2-column fact band
  (`N Waypoints` + `12.4 NM` · `Last edited` + `27 December 2026`) and the link-style
  **Properties · Edit · Duplicate · Delete** row with `title` tooltips.  The tile's own click selects
  (guarded on `closest("button")`), a double-click opens `RoutePropertiesModal`; the caller owns
  every provider call, so the card has no `useRoute()` and no `Badge` (facts are plain text, §7).
- **Decision:** **Edit** is the one-click build path: `requestSelect(id, () => startRouteBuild(id))`
  (guard-safe — a dirty draft still asks, and a cancelled switch never leaves a dangling build id)
  plus a new `onOpenRouteDetails` prop from `SetupDrawer` that sets the routes tab to
  `route-details`.  A click on the already-active route is a no-op, so a double-click stays a sheet
  open rather than a second read.
- **Decision (data seam):** the card distance is **Rust-measured**:
  `RouteSummary.total_distance_nm: Option<f64>`, filled by `list_routes_in` in one grouped pass over
  `route_waypoints`, in the route's own geometry (rhumb-line for `mercator`, haversine otherwise —
  the same split `routeLegs` makes); `None` under two waypoints or an off-sphere fix, never a
  fabricated zero.  The `src/types.ts` mirror carries the field; two Rust tests pin the geometry
  (meridian ≈ 60.04 nm, rhumb > great-circle on a parallel, `composite_gc` == `great_circle`) and
  the list query (two fixes measured, one / zero → `None`).
- **Decision:** the pure derivations live in `src/route.ts` (`routeDateFilterOptions`,
  `routeMatchesDateFilter`, `sortRouteSummaries`, `ROUTE_DATE_FILTERS`, `ROUTE_SORTS`,
  `formatRouteDistanceShort`) with rolling windows in **days** (30 / 91 / 182, stated) and a
  code-unit name sort (the module's purity sweep bans `localeCompare`); `formatEpochDateLong` in
  `src/format.ts` prints the fixed `en-GB` long date.
- **Decision:** the Routes & Voyages strip stays on one row through a `.setup-drawer__tabs--three`
  modifier rather than changing the base 2-column grid the Charts strip relies on.
- **Verification:** `cargo check --all-targets` 0 warnings; `cargo test --lib` **297** passed / 0
  failed / 2 ignored; `npx tsc --noEmit` 0; `check:voyage` **724**; `check:telemetry` OK;
  `check:menu` **747**; `check:display` 394; `check:view` 436; `check:tokens` 210/4;
  `check:settings` 7; `check:palette` / `check:catalog` / `check:symbols` OK; `npm run build` exit 0;
  `git diff --check` 0.  `src-tauri/Cargo.toml` untouched and unstaged.
- **Not run (owed):** the live `npm run tauri:dev` visual pass of the new Routes tab and
  `npm run tauri build`.

## [2026-12-28] Routes tab tweaks — Create from Template, T badge, spacing

- **Decision (template copy):** the New-route dialog offers **Create from template** as a `Toggle`
  row beside the name (the drawer's two-choice shape), showing the template `Combobox` (name +
  measured waypoint count) when templates exist and the plain notice "No route templates saved
  yet." when none does.  `Create & build` stays `aria-disabled` with a reason for a missing name,
  no templates, or no pick.
- **Decision (seam):** `RouteProvider.createFromTemplate(templateId, name)` reads the template
  (`loadRoute`), builds a `RouteDraft` from the template's defaults with the entered name and
  `is_template: false`, and calls `create_route_with_waypoints` — one `BEGIN IMMEDIATE`
  transaction (Rule 11 §6), no new migration and no new Rust command; then `refresh` +
  `requestSelect(newId)` + revision bump, and the dialog arms `startRouteBuild(newId)` as the
  blank-route path already did.
- **Decision (marker):** the card's template marker is an `<abbr title="Route template">T</abbr>`
  chip in the tile's top-right corner wearing `--segment-active-bg` / `--segment-active-fg` — the
  orange pair already measured for the segmented buttons (white copy 4.56:1; chip on
  `--surface-sunken` 4.11:1 dark / 4.06:1 light) — so no new token and no raw colour; the
  `RoutePropertiesModal` toggle is now titled **Save as route template**.
- **Decision (layout):** the action row loses its top divider (the tile's gap separates it) and
  `.route-toolbar` gains `margin-block-start: var(--space-3)` to sit clear of the Hide-templates
  card.
- **Verification:** `cargo check --all-targets` 0 warnings; `cargo test --lib` **297** passed / 0
  failed / 2 ignored; `npx tsc --noEmit` 0; `check:voyage` **736**; `check:telemetry` OK;
  `check:menu` 747; `check:display` 394; `check:view` 436; `check:tokens` 210/4; `check:settings` 7;
  `check:palette` / `check:catalog` / `check:symbols` OK; `npm run build` exit 0;
  `git diff --check` 0.  `src-tauri/Cargo.toml` untouched and unstaged.
- **Not run (owed):** live `npm run tauri:dev` pass (Create from template end-to-end, the T badge,
  the spacing) and `npm run tauri build`.

## [2026-12-28] Waypoint precision, draggable sheet, route defaults, read-only card, warm light tan

- **Decision (DDM precision):** the shared DDM rounder works in **thousandths of a minute** —
  `formatLatitude` / `formatLongitude` print `33°17.417′N` / `118°16.200′W` (HUD lat / lon slots
  widened to 11ch / 12ch), and new `formatLatitudeDdm` / `formatLongitudeDdm` print the mockup's
  compact form `29-07.600'N` / `090-13.010'W` with the same rounding (carry at 59.9995′).  The
  parser accepts the hyphen separator.  `WaypointPropertiesModal` compares the coordinate text
  with the rendering of the stored value and, when it still matches, applies the stored double —
  an untouched coordinate is never re-rounded (~2 m) by an Apply.
- **Decision (draggable dialogs):** `Modal` grew an opt-in `draggable` prop rather than a one-off
  in the waypoint sheet: pointer capture on the header (a press on a button stays a click),
  a viewport clamp with an 8 px margin, the offset published as `--ui-modal-drag-x` /
  `--ui-modal-drag-y` custom properties (never an inline `style`), reset on open and re-clamped on
  window resize.  `WaypointPropertiesModal` passes `draggable`.
- **Decision (route defaults):** `RouteBuildDefaults` (`DEFAULT_ROUTE_BUILD_DEFAULTS`: 10 kn, 0.5
  nm XTD each side, 0.1 nm turn radius, `wp_circle`) lives in **provider state** (session — the
  built-ins on launch, not `settings.json`), named so it never collides with the readiness-gate
  `RouteDefaults`.  `waypointFromBuildDefaults` stamps them on every waypoint `addWaypoint` /
  `insertWaypoint` creates; the New-route dialog embeds `RouteDefaultsFields`, applies the accepted
  values to the new route's `planned_speed_kn` / `default_wp_symbol` and remembers them; Route
  Details' hamburger menu (`Popover`) opens `RouteDefaultsModal` — **Route Defaults…**.
- **Decision (read-only card):** `WaypointCard` carries no inputs.  The blue `WPT NN` badge is a
  `primary` `Button` (`title="Pan chart to waypoint"`) that eases the map onto the fix through a
  new `ChartView.focusWaypoint` → `onFocusWaypoint` prop threaded via `SetupDrawer`; the card
  prints Lat/Lon (compact DDM), `Speed 9.5 Kts` + `0 h 37 m`, and `Cse 051 T` + `Dist 3.212 NM`
  through four new pure formatters (`formatRouteSpeedCard`, `formatRouteLegTime`,
  `formatRouteCourseCard`, `formatRouteDistanceCard`); a double-click opens the sheet.
- **Decision (light theme):** the light surfaces moved off the cool blue-slate to a **warm light
  tan** ramp — `--surface-canvas #efe8dc`, `--surface-card #fdfaf4`, `--surface-sunken #f3ede3`,
  `--surface-raised #ece3d4`, `--control-secondary-bg #eae0cf`, and the Day-mode preview surfaces
  `--scheme-dusk/night-surface #fdfaf4` (the gate pins them equal to `--surface-card`).  Every
  measured pair still clears its floor (card: border-strong 3.30:1, tab-active 4.56:1, segment
  4.38:1; accent-bright on the well 5.10:1).  Values live in `theme.css` and `docs-site` mirror.
- **Verification:** `cargo check --all-targets` 0 warnings; `cargo test --lib` **297** passed / 0
  failed / 2 ignored; `npx tsc --noEmit` 0; `check:voyage` **804**; `check:telemetry` OK;
  `check:menu` **751**; `check:display` 394; `check:view` 436; `check:tokens` 210/4;
  `check:settings` 7; `check:palette` / `check:catalog` / `check:symbols` OK; `npm run build` exit 0;
  `git diff --check` 0.  `src-tauri/Cargo.toml` untouched and unstaged.
- **Not run (owed):** live `npm run tauri:dev` pass (0.001′ DDM, the drag, Route Defaults, the
  read-only card + pan badge, the warm light theme) and `npm run tauri build`.

## [2026-12-28] Route Details polish, chart waypoint labels, template picker, warmer tan

- **Decision (stuck planned-speed warning):** the root cause was not the readiness helper —
  `RoutePropertiesModal` only ever edits the provider's **active** route (`detail` is null for any
  other id), so opening Properties from a non-selected Routes card showed an endless
  "Reading the route" spinner with **Save route** disabled and the edited speed was never written.
  The sheet now selects the route it was opened for (`route.requestSelect(routeId)` when the detail
  is not already there); once the detail lands the form seeds and Save persists, so the readiness
  warning clears.  `createFromTemplate` also fills a template's missing `planned_speed_kn` /
  `default_wp_symbol` from the operator's defaults, so a template copy never opens with the nag.
- **Decision (title card):** `Route: <name>` wrapping in the card heading, the `☰` hamburger as a
  **primary** `Button` at a 40 px hit target (compound `.route-title__menu .ui-btn` rule),
  a vertical `Total Dist:` / `Total Time:` / `Waypoints:` block, and a double-click on the card
  that opens `RoutePropertiesModal` for the active route (presses on a button or the open menu
  dialog are ignored).
- **Decision (chart labels):** the route overlay gains a `voyage-label` symbol layer drawing
  `Wpt 02 - Bollinger QR` from a feature `label` (`waypointLabel`, 1-based padded sequence; a
  nameless fix prints just `Wpt 02`) — dark ink on a thick light-yellow halo.  The colours are two
  new scheme-independent **chrome** roles (`wptLabel` / `wptLabelInk` → `--chart-wpt-label` /
  `--chart-wpt-label-ink`, `:root` + docs mirror) listed in `CHROME_ROLES` so the dimmer never
  touches them, and in the palette gate's fixed-role list so dusk / night need no override.
- **Decision (template picker):** the New-route dialog's template choice is a `RadioGroup` **list**
  (name + measured waypoint count) — a native radio group that cannot be clipped by the modal
  body the way an absolutely-positioned Combobox list could; the no-templates notice names how to
  make one.  A successful create (blank or template copy) also switches the drawer to Route
  Details, so "Create & build" really opens Route Builder.
- **Decision (typography & surfaces):** `Dist` is bold like `Cse`; the other card facts and the
  route-stat values use the primary ink (`--text`) at `--weight-medium`.  The light surface ramp
  deepened to parchment — canvas `#e4d8c1`, card `#f8f0e0`, sunken `#efe5d0`, raised `#ece1cb`
  (1.14:1 off the card), secondary `#ecdfc8`, drop zone `#fbe9bd` / `#f7dfa0`, Day-mode preview
  surfaces `#f8f0e0` — every measured floor still clears (card: border-strong / tab-border 3.03:1,
  tab-active 4.19:1, segment 4.02:1, accent-bright on the well 4.74:1).
- **Verification:** `cargo check --all-targets` 0 warnings; `cargo test --lib` **297** passed / 0
  failed / 2 ignored; `npx tsc --noEmit` 0; `check:voyage` **834**; `check:telemetry` OK;
  `check:menu` **751**; `check:display` 394; `check:view` 436; `check:tokens` **212/4**;
  `check:settings` 7; `check:palette` / `check:catalog` / `check:symbols` OK; `npm run build` exit 0;
  `git diff --check` 0.  `src-tauri/Cargo.toml` untouched and unstaged.
- **Not run (owed):** live `npm run tauri:dev` pass (title card + hamburger, card typography, the
  template list, the chart labels, the deeper tan) and `npm run tauri build`.

## [2026-12-28] Final polish — #DEE2E1 card surface, ghost hamburger, bold route + leg labels, segmented start

- **Decision (surfaces):** the light card is **`#dee2e1`** as asked, with the rest of the ramp
  rebuilt around it so every measured floor holds: canvas `#c9d0cf` (card 1.20:1 off it), sunken
  `#e9edec` (accent-bright 5.03:1, segment 3.86:1), raised `#f0f3f2` (1.17:1 off the card, clears
  the menu gate's 1.1 floor), secondary `#cdd4d3`, preview surfaces `#dee2e1`.  `#dee2e1` is
  darker than the old parchment, so `--tab-border` / `--scheme-day-rim` moved to `#6d7f95` to keep
  the unselected rim at 3.14:1 on the card (it was 3.03:1 before).  A new **`--surface-field`**
  token (`#f7f9f8` light, `#0b1220` dark — the dark input look is unchanged) backs `.ui-input`, so
  Input, Textarea and Combobox fields never sit on the card surface.  `--surface-card` is now
  explicitly on `.ui-card`, `.waypoint-card` and `.route-tile` (the Routes-tab tile moved off
  `--surface-sunken`).
- **Decision (hamburger):** `triggerVariant="ghost"` — no blue box; the ghost `Button` gives the
  subtle `--surface-raised` hover plate, sized 32 px square with the `--text-hero` glyph (the
  largest type token ≈ 22 px; a literal 24–28 px would be off the type scale).
- **Decision (chart leg labels):** `routeFeatureCollection` now also emits one `kind: "leg"`
  LineString per leg carrying `legChartLabel(course, dist)` — `Cse: 220` (whole degrees, 3-digit
  padded) over `Dist: 2.323 nm` (`formatRouteDistance`).  `voyage-leg-label` places that text on
  the line (`symbol-placement: "line"`, `text-rotation-alignment: map`), chart ink on the matching
  halo.  The route line is bolder (4.4 px, casing 8.5).  The geometry follows the active route's
  `default_calc_method`, threaded to the overlay through `routeCalcMethodRef` (and re-pushed when
  it changes).
- **Decision (new-route start):** a `RadioGroup variant="segment"` — **Blank route | From
  template** — replaces the toggle + `Template copy` sub-label; the template list / notice shows
  under `From template`, and the blank view carries a **Save as template** `Toggle` that creates
  the new route as a template directly (`is_template: saveAsTemplate`).
- **Verification:** `cargo check --all-targets` 0 warnings; `cargo test --lib` **297** passed / 0
  failed / 2 ignored; `npx tsc --noEmit` 0; `check:voyage` **849**; `check:telemetry` OK;
  `check:menu` **751**; `check:display` 394; `check:view` 436; `check:tokens` **214/4**;
  `check:settings` 7; `check:palette` / `check:catalog` / `check:symbols` OK; `npm run build` exit 0;
  `git diff --check` 0.  `src-tauri/Cargo.toml` untouched and unstaged.
- **Not run (owed):** live `npm run tauri:dev` pass (the #dee2e1 cards + field surfaces, the ghost
  hamburger, the bold route line + leg labels, the segmented start switch) and `npm run tauri build`.

## [2026-12-28] Surface hierarchy — section frame on `--surface-field`, entity cards on `--surface-card`

- **Decision (frame vs card):** the outer rounded `.ui-card` wrapping the **Routes** list and the
  **Waypoints** list shared `--surface-card` with the entity cards inside it (`#dee2e1` light), so
  frame and card blended.  A new `App.css` modifier `.ui-card.route-frame` paints those two
  frames `var(--surface-field)` (`#f7f9f8` light, `#0b1220` dark) — the same lighter surface the
  text fields use — while `.route-tile`, `.waypoint-card` and the `Route: <name>` title card stay
  on `--surface-card`.  Light-theme ladder: drawer canvas `--surface-drawer` `#f3f5f4` → section
  frame `--surface-field` `#f7f9f8` → entity card `#dee2e1`.  No new token; the frame class is
  layout + one token, applied via `Card className` in `SetupRoutesSection.tsx` and
  `SetupRouteDetailsSection.tsx`.
- **Note (`check:catalog` trap):** that gate slices `App.css` from `.chart-catalog__head` to EOF and
  fails on any `#hex`/`rgb(` — **including inside a comment**.  Route-section rules live after the
  catalog section, so their comments must not quote a hex value.
- **Review fixes:** `RouteCard`'s helper was named `notOnButton` while returning "the click landed
  on a button" (inverted reading) → renamed `onButton`; `isWaypointSymbol` in `route.ts` is only
  used inside the module → `export` dropped; dead-export scan over the new `route.ts` /
  `chartTelemetry.ts` / `format.ts` helpers found every one consumed; no raw colour literal in the
  added CSS.
- **Verification:** `cargo check --all-targets` 0 warnings; `cargo test --lib` **297** passed / 0
  failed / 2 ignored; `npx tsc --noEmit` 0; `npm run build` exit 0; `check:voyage` **858**;
  `check:menu` **751**; `check:telemetry` OK; `check:display` 394; `check:view` 436;
  `check:tokens` **216/4**; `check:settings` 7; `check:palette` / `check:catalog` / `check:symbols`
  OK; `git diff --check` 0.  `src-tauri/Cargo.toml` untouched and unstaged.
- **Not run (owed):** live `npm run tauri:dev` pass (frame vs card separation on screen) and
  `npm run tauri build`; Help-doc coverage for the **Save as template** / **From template**
  workflow (no Routes & Voyages page exists in `docs-site/docs` yet).

## [2026-12-28] UI fixes — template toggle layout, drawer canvas token, 2 px active rims

- **Decision (toggle collision):** the `RoutePropertiesModal` template toggle's long title plus a
  sentence-length `info` sibling squeezed the label column and wrapped the title under the switch.
  It is now `title="Route template"` with the note as the `description` — the `Toggle` renders that
  inside `.ui-toggle__text` (`flex: 1 1 auto; min-width: 0; flex-direction: column`), and the switch
  (`flex: 0 0 auto`) keeps its slot; the `info` slot is gone.
- **Decision (drawer canvas):** the open drawer is a `ContextDrawer`, whose background was
  `--surface-card` — the same `#dee2e1` as the cards. A new **`--surface-drawer`** token
  (`#f3f5f4` light, `#1e293b` dark — the dark look is unchanged) now paints `.context-drawer`, so
  the `#dee2e1` tiles / waypoint cards / route cards pop against the lighter canvas; text fields
  stay on `--surface-field`. Added to both theme blocks and the docs mirror.
- **Decision (active rims):** the selected route tile and the focused waypoint card carry the same
  heavy `2px solid var(--accent)` rim (`.route-tile[data-active="true"]`,
  `.waypoint-card[data-focused="true"]`). `SetupRouteDetailsSection` owns `focusedWaypoint` — set
  by a card click, the `WPT NN` pan badge and the properties open, cleared when the active route
  changes, and ignored once the index outruns the draft. The card keeps its double-click and the
  badge keeps its own click (`closest("button")` guard).
- **Verification:** `cargo check --all-targets` 0 warnings; `cargo test --lib` **297** passed / 0
  failed / 2 ignored; `npx tsc --noEmit` 0; `check:voyage` **856**; `check:telemetry` OK;
  `check:menu` **751**; `check:display` 394; `check:view` 436; `check:tokens` **216/4**;
  `check:settings` 7; `check:palette` / `check:catalog` / `check:symbols` OK; `npm run build` exit 0;
  `git diff --check` 0.  `src-tauri/Cargo.toml` untouched and unstaged.
- **Not run (owed):** live `npm run tauri:dev` pass (drawer canvas vs card separation, the 2 px
  active rims, the Route template toggle layout) and `npm run tauri build`.

## [2026-12-29] Route Details `☰` menu — Phase 1 (route actions + reserved entries)

- **Decision (menu structure):** the Route Details title card's `☰` menu now carries the route's
  actions in one panel — **Route Defaults…** first (unchanged), **Edit Route**, **Route
  Properties…**, **Fit Route on Chart**, **Reverse Route**, **Duplicate / Save Copy**, **Create
  Voyage from Route** — then a `setup-drawer__divider` and a **Not built yet** group naming
  **Print Route Report**, **Export (.gpx, .kml, .csv)** and **Route Check**.  The three reserved
  entries are `Button`s with `aria-disabled="true"` and a per-entry `title` reason (never native
  `disabled`, which swallows the tooltip); no report / export / route-check logic exists yet, by
  design.  Each entry keeps one shared prop set (`MENU_ITEM`) so the panel reads as one control.
- **Decision (Edit Route):** it reuses the Routes tab card's guard path — `route.requestSelect(id,
  () => route.startRouteBuild(id))` — rather than calling `startRouteBuild` directly, so a dirty
  draft still asks first.  It is disabled while `routeBuildMode` is already armed on the route.
- **Decision (Fit Route on Chart):** `ChartView.fitRouteBounds()` computes the min/max of the
  draft `route.waypoints` and calls `map.fitBounds` (padding 48, `maxZoom` = the active archive's so
  a short route cannot zoom past its detail limit); it is a no-op under one waypoint.  Like
  `focusWaypoint` it is an operator gesture (no `programmaticMoveRef`), so the viewport's
  auto-switch evaluates the move normally.  Threaded as `onFitRoute`: ChartView → `SetupDrawer` →
  `SetupRouteDetailsSection`.
- **Decision (Create Voyage from Route):** the item asks the SAME gate the Voyages tab prints —
  a new pure `voyageGateForRoute(route, waypoints)` in `src/route.ts` (template refusal first, then
  `routeVoyageGate` over the readiness verdict) that `SetupVoyagesSection` now also calls, so the
  disabled `title` and the tab's refusal sentence cannot drift.  A template route is therefore
  disabled with the sentence `"<name>" is a template route — pick a working route`.  The voyage is
  created through `blankVoyageDraft(routeId, name)` (new pure helper in `src/voyage.ts`, shared with
  the Voyages tab's New-voyage form) named after the route and disambiguated with the existing
  `uniqueRouteName` helper; after `voyage.create` succeeds the drawer switches to the Voyages tab
  (`onOpenVoyages` from `SetupDrawer`).
- **Decision (dismissal):** `Popover` gained optional `open` / `onOpenChange` (controlled form —
  the callback is read through a ref so the document listeners never capture a stale one).  A menu
  entry's click is inside the anchor, so the outside-press listener could never close the panel;
  Route Details now holds `menuOpen` and closes it in every entry's handler.  Backward compatible:
  an uncontrolled caller is unchanged.  Documented in `ui-standards.md` §4 and Rule 7.
- **De-duplication (Rule 12):** the inline **Reverse route** button and the menu's **Reverse Route**
  share `reverseTitle` / `reverseBlocked`, so disabling a dirty draft prints one sentence.
- **Review fixes (self-review of the 13 paths):** (1) **focus return on dismissal** — closing the
  panel from an entry unmounted the focused `<button>`, dropping focus to `<body>` while Escape put
  it back on the trigger; `Popover` now returns a genuinely lost focus (`activeElement === body`) to
  the trigger in click mode only (hover tooltips never take focus, and a focus the operator already
  moved elsewhere is left alone).  (2) **antimeridian named, not hidden** — `fitRouteBounds`'s
  min/max longitude fits the long way round for a route crossing ±180, now carried as a
  `// shortcut:` comment with its upgrade condition.  Nothing else found: no dead code (both new
  pure helpers are consumed twice each), no unused export, no unused harness import.
- **Verification:** `cargo check --all-targets` 0 warnings; `cargo test --lib` **297** passed / 0
  failed / 2 ignored; `npx tsc --noEmit` 0; `npm run build` exit 0; `check:voyage` **897**;
  `check:menu` **751**; `check:telemetry` OK; `check:display` 394; `check:view` 436;
  `check:tokens` **216/4**; `check:settings` 7; `check:palette` / `check:catalog` / `check:symbols`
  OK; `git diff --check` 0.  `src-tauri/Cargo.toml` untouched and unstaged.
- **Not run (owed):** live `npm run tauri:dev` pass (the menu entries, the route fit, the panel
  dismissal) and `npm run tauri build`; Report / Export / Route Check logic and the Routes &
  Voyages help page remain open.

## [2026-12-29] Route Report & print preview — Phase 2 (V017)

- **Decision (one pure model):** `src/routeReport.ts` builds the entire print model —
  `buildRouteReport({ route, waypoints, variant, generatedEpochSecs })` — so the preview and the
  printed sheet render the same strings and cannot disagree.  It reuses the drawer's formatters
  (`formatRouteCourseCard`, `formatRouteDistanceCard`, `formatRouteSpeedCard`, `formatRouteLegTime`,
  `formatLatitudeDdm` / `formatLongitudeDdm`, `waypointSymbolGlyph`), adds one shared clearance
  formatter (`formatRouteClearance`, two decimals in nm — XTD and turn radius had no print form),
  and reads `Accum Dist` from `routeLegs`' own `cumulativeNm` rather than summing a second time.
  The module is pure and was added to `check:display`'s pure-file sweep; the clock is read once in
  the modal (`generatedEpochSecs`), never inside the model.
- **Decision (two variants, one row shape):** `summary` (Portrait) prints the four waypoint pairs
  `Wpt No & Name | Lat/Lon | Cse/Dist | Spd/Leg Time`; `detailed` (Landscape) adds
  `XTD P / XTD S | Turn Radius / Symbol | Accum Dist | BRM notes`.  The column table drives both the
  `<th>` labels and the per-cell builder, so a new column is one entry plus one switch case.  The
  first waypoint has no incoming leg, so its leg cells print the shared placeholder (`—`) — the same
  rule the waypoint card follows; a BRM cell with nothing recorded prints `—` too.
- **Decision (overview = deterministic vector, snapshot seam):** no chart snapshot exists in this
  build (MapLibre's WebGL buffer is not preserved, so `toDataURL` would need
  `preserveDrawingBuffer`), so the overview is pure geometry — `routeOverviewGeometry` projects the
  waypoints equirectangularly (longitude scaled by cos(mean lat)) into a 640×360 box, north up,
  aspect preserved, centred; single/coincident fixes land dead centre.  `RouteReportOverview`
  renders it as one `<svg role="img">` with `chartSnapshotUrl` as the seam a captured image will
  land in.  Alternative rejected: capturing the canvas now — unverifiable without a live print and
  a blank-image risk.
- **Decision (pagination = CSS Paged Media):** `@page report-portrait` / `@page report-landscape`
  selected by the sheet's `data-orientation` via `page:`, a real `<table>` (repeating `thead`,
  `break-inside: avoid` rows, `tabular-nums`), the overview page on its own sheet
  (`break-before: page`), and a `@media print` block that hides `body *` with `visibility`, hides
  the modal chrome and neutralises the fixed panel so the sheet flows.  `Print` calls the webview's
  own print dialog — no browser, no PDF library (Rule 6).  Alternative rejected: extending the Rust
  `report.rs` PDF engine — it lays out paragraphs only, and the phase asked for a print preview.
- **Decision (print tokens):** `--print-paper` / `--print-ink` / `--print-ink-dim` /
  `--print-rule` are declared once in `:root` and never remapped in `[data-theme="light"]`, so the
  preview (and paper) is black on white in every theme; the docs mirror got the same four
  declarations (`check:tokens` 216 → 220/4).  `check:telemetry` now pins the tokens (ink ≥ 15:1,
  dim ink ≥ 7:1 on paper), the two `@page` rules, the `page:` mapping, `break-inside: avoid`, the
  tabular figures, the notes slot's fixed 96 px and the print block — and that the report rules read
  no raw colour literal.
- **Decision (reserved voyage-notes slot):** a fixed 96 px dashed block inside the overview page
  with its own copy ("nothing fills this slot yet") — the structure is settled, and because it is
  the last block of that page it cannot re-paginate the waypoint table when it is wired.
- **Menu:** `Print Route Report` moved out of the reserved group into the real actions (Route
  Details → `setReportOpen` → `RouteReportModal`); **Export (.gpx, .kml, .csv)** and **Route Check**
  stay `aria-disabled` placeholders (check:voyage now pins two, not three).
- **Verification:** `cargo check --all-targets` 0 warnings; `cargo test --lib` **297** passed / 0
  failed / 2 ignored; `npx tsc --noEmit` 0; `npm run build` exit 0; `check:voyage` **941**;
  `check:menu` **757** (three new `.tsx` files joined the banned-API sweep); `check:telemetry` OK;
  `check:display` 394 (purity sweep now includes `routeReport.ts`); `check:view` 436;
  `check:tokens` **220/4**; `check:settings` 7; `check:palette` / `check:catalog` / `check:symbols`
  OK; `git diff --check` 0.  `src-tauri/Cargo.toml` untouched and unstaged.
- **Not run (owed):** live `npm run tauri:dev` print pass — the `visibility`-based print chain and
  the two named `@page` sheets are unverified on paper — and `npm run tauri build`; no chart
  snapshot capture exists (the `chartSnapshotUrl` seam is unwired by design); the voyage-notes slot
  is reserved only.

## [2026-12-29] Blank WebView2 print — the printed document moves to a body-level portal clone

- **Fault:** `window.print()` from `RouteReportModal` produced a **blank page** in WebView2.  The
  sheet lived inside the dialog — a `position: fixed`, `overflow-y: auto` modal panel — and the
  print block hid the rest of the app with `body * { visibility: hidden }` and re-showed the sheet
  subtree.  A fixed, scrolling panel is not a printable document: WebView2 resolved the fixed
  containing block against one page and printed nothing of it.
- **Decision (portal clone):** while the dialog is open the same sheet is portalled to
  `document.body` inside `.report-print-portal` (hidden on screen with `display: none`), so the
  printed document is a plain static block outside `#root`.  `#root` is hidden with
  `#root { display: none }` under `@media print` and the portal is shown
  (`display: block; position: static; overflow: visible`); `html, body` get `height: auto` and
  `overflow: visible` so a multi-page sheet can run past one viewport (the token sheet sets
  `html, body, #root { height: 100% }`).  The `body * { visibility: hidden }` trick and the
  `.report-print-host` wrapper are gone.
- **Decision (one document, two mounts):** the sheet moved into its own `RouteReportSheet.tsx`
  (`model` + `includeOverview` + `chartSnapshotUrl`), rendered by the dialog as the WYSIWYG preview
  and by the portal as the print path.  One component, one model — the preview and the page cannot
  disagree, and the preview is unchanged (same classes, same props, no wrapper).  The portal is
  removed the moment the dialog closes (`open && model !== null`).
- **Kept:** the two named `@page` sheets (`report-portrait` / `report-landscape`) selected by
  `data-orientation`, `break-before: page` between the overview and the table, and
  `break-inside: avoid` on `.report-row` / the header / the footer / the overview / the notes slot.
- **Gate pins:** `check:telemetry` now asserts the portal is `display: none` on screen, that the
  print block contains `#root { display: none }` and the portal's `display: block` / `position:
  static` / `overflow: visible`, and that **no** `visibility: hidden` remains in the print block
  (the regression).  `check:voyage` moved the sheet pins to `RouteReportSheet.tsx`
  (`RouteReportOverview`, `data-orientation`, `report-notes-slot`, `report-table report-table--`,
  `cellContent(`), pins `createPortal` / `report-print-portal` / `document.body` on the modal, and
  fails a second inline `className="report-sheet"` in the modal.
- **Verification:** `npx tsc --noEmit` 0; `npm run build` exit 0; `check:voyage` **948**;
  `check:menu` **759** (the new `RouteReportSheet.tsx` joined the banned-API walk); `check:telemetry`
  OK; `check:tokens` **220/4**; `git diff --check` 0.  `src-tauri/Cargo.toml` untouched/unstaged.
- **Not run (owed):** the live `npm run tauri:dev` print pass — the fix is written from the
  WebView2 behaviour, not from a printed page in this session — and `npm run tauri build`.

## [2026-12-29] Route Report polish — vessel header, running title, footer bar, degrees, zebra, overview cap

- **Header:** the `"N waypoints · Mercator (rhumb line)"` subtitle is gone.  The hero now prints the
  **vessel identity line** beneath the title (`vesselHeadline(vessel.vessel)` from `RouteReportModal`
  → `RouteReportInput.vessel` → `model.vessel`), and an unset vessel record prints **no** line
  rather than an invented one.  `RouteReportModel.subtitle` was replaced by `vessel` + `generated`
  (the footer stamp, `formatFullEpochSecs`); the meta grid lost its duplicate `Generated` row.
- **Repeating title:** the waypoint table's `<thead>` opens with a **running title** row
  (`th.report-table__running-title`, `scope="colgroup"`, `colSpan = columns.length`).  A table head
  row is what a print engine repeats on every page the table spans — the only mechanism that works
  in WebView2/Chromium (margin-box `content: element()` and `running()` are unsupported) — so the
  title follows every page while the hero and the voyage-notes slot still print once.  Consequence:
  with `table-layout: fixed` the **column widths moved from `th[data-col]` to `<colgroup><col>`**,
  because a fixed table reads its first row and that row is now one spanning cell.
- **`@page` margins + note:** portrait `14mm 12mm 18mm`, landscape `12mm 10mm 16mm` (a deeper foot
  for the page indicator); both `@page` sheets carry an `@bottom-right` margin box with
  `"Page " counter(page) " of " counter(pages)` — shipped intact in the bundle and printed only
  where the engine implements margin boxes.  `RouteReportModal` adds a one-line helper note telling
  the operator to choose A4 and turn off the dialog's "Headers and footers" if a title/URL bleeds in.
- **Footer:** `.report-foot` is a column now — totals row, route notes, an explicit
  `<hr className="report-foot__rule" />`, then a three-column bar: date/time stamp left,
  `Generated by <APP_INFO.displayName> ver. <APP_INFO.version>` centred (product + version from the
  build metadata, never a literal — it reads `Tauri Master Template ver. 0.1.0` because that is
  what `tauri.conf.json` configures), page indicator on the right where supported.
- **Degrees:** a new shared formatter `formatRouteCourseDegrees` in `src/route.ts` prints `168° T`
  (whole degree, degree sign, space, T) and the report's position cells now use `formatLatitude` /
  `formatLongitude` (`29°07.600′N`) instead of the hyphen DDM, so every degree readout carries `°`.
- **Accum Dist:** added to the **Summary** variant too (5 columns: the four pairs + `Accum Dist`)
  and right-aligned with `tabular-nums` in both variants (`.report-table td[data-col="accum"]`),
  still `routeLegs`' own `cumulativeNm` (3 decimals via `formatRouteDistanceCard`).
- **Toggles row:** the controls are one row in equal halves — **Include Chart Overview** and
  **Alternate row shading** (`Toggle`, both default **on**) inside `report-controls__row` (2-col
  grid; the seam gets the hairline instead of a stacked divider).  Shading is
  `.report-sheet[data-alt-rows="true"] .report-row:nth-child(even) { background: var(--print-zebra); }`
  with a new `--print-zebra` token (declared once in `:root`, docs mirror updated,
  `check:tokens` 220 → 221/4) and `print-color-adjust: exact` in the print block so the tint prints.
- **Overview pagination guard:** `.report-overview__svg` caps at `max-block-size: 84mm` (a
  full-width 16:9 box is ~156 mm tall on A4 landscape and pushed the first waypoint rows onto page 2)
  and the notes slot shrank `96px → 72px`, so the overview page (hero + overview + notes) fits one
  sheet in both orientations.
- **Gate pins:** `check:voyage` **970** (degree formatter + `°` course/positions, 5-column summary,
  vessel/generated model fields, colgroup + running title + zebra + footer bar + `APP_INFO` pins);
  `check:telemetry` (zebra token + ink-on-zebra ≥ 15:1, 84 mm cap, 72 px slot, `col[data-col]`
  widths, right-aligned accum, running title, footer rule/bar, both `@page` margins, the
  `@bottom-right` page indicator, `print-color-adjust: exact`); `check:menu` unchanged (no new
  `.tsx` files this pass).
- **Verification:** `npx tsc --noEmit` 0; `npm run build` exit 0 (the built CSS keeps the
  `@bottom-right` box and `counter(page)`); `check:voyage` **970**; `check:menu` **759**;
  `check:telemetry` OK; `check:tokens` **221/4**; `check:display` 394; `check:view` 436;
  `check:settings` 7; `check:palette` / `check:catalog` / `check:symbols` OK; `git diff --check` 0.
  `src-tauri/Cargo.toml` untouched/unstaged.
- **Not run (owed):** the live `npm run tauri:dev` print pass (the running-title repetition, the
  one-sheet overview fit and the zebra tint are unverified on paper) and `npm run tauri build`.

## [2026-12-29] VesselProvider lifted to the app root — Route Report header crash fixed

- **Fault:** opening **Print Route Report** threw `useVessel must be called inside <VesselProvider>`.
  `VesselProvider` was mounted only around the `vessel-resources` module body inside `SetupDrawer`,
  and `RouteReportModal` (rendered by `SetupRouteDetailsSection` in the `routes-voyages` module) is
  a sibling branch — outside that provider.
- **Decision (lift, don't thread):** `<VesselProvider>` now mounts at the dashboard root in
  `src/App.tsx`, inside `<VrmEblProvider>` around `<RouteProvider>` / `<VoyageProvider>` — the
  existing provider pattern (`SettingsWindow.tsx` already mounts its own for its separate webview)
  — and the drawer's module-scoped wrapper is gone.  The alternative
  (passing `vessel` down as a prop and reading the record "where the provider is mounted") cannot
  work without the same move: the only place the record was readable is inside the vessel branch,
  which cannot hand a prop to a sibling module's branch.  Consequence: the record is read once at
  application boot (one `get_vessel_info` IPC plus the `vessel:changed` listener) instead of when
  the Vessel module first opens; the draft still outlives the module.
- **Docs/strings updated with the move:** `useVessel`'s throw message now points at `src/App.tsx`;
  `vessel.tsx` ("One load per app"), `SetupDrawer`'s module comment and `SetupVesselSection`'s
  data-access comment say the provider lives at the root.
- **Gate pins (`check:telemetry`):** the `SetupDrawer.tsx` needle list lost `<VesselProvider>`; the
  gate now **fails** if the drawer mounts one again, and pins `import { VesselProvider } from
  "./vessel"`, `<VesselProvider>` / `</VesselProvider>` beside `<RouteProvider>` / `<VoyageProvider>`
  in `App.tsx`.
- **Noted, not fixed (unrelated):** the log line `read_chart_glyphs … Open Sans Regular,Arial
  Unicode MS Regular` — `voyageOverlay.ts`'s two symbol layers (`voyage-leg-label`, `voyage-label`)
  set no `text-font`, so MapLibre asks for its default `Open Sans Regular,Arial Unicode MS Regular`
  stack while `chart_glyphs.rs` serves `Noto Sans Regular` only (`CHART_FONT_STACK`); every other
  text layer in `chartStyle.ts` / `chartMltStyle.ts` pins the stack.  Left as a recorded follow-up
  (add `"text-font": [CHART_FONT_STACK]` to those two layouts) — out of scope for this fix.
- **Verification:** `npx tsc --noEmit` 0; `npm run build` exit 0; `check:voyage` **970**;
  `check:menu` **759**; `check:telemetry` OK; `check:tokens` **221/4**; `git diff --check` 0.
  `src-tauri/Cargo.toml` untouched/unstaged.
- **Not run (owed):** the live `npm run tauri:dev` pass — the crash is diagnosed from the provider
  tree and fixed by structure, but opening the dialog in the running webview is still to be seen —
  and `npm run tauri build`.

## [2026-12-29] Product renamed to RoutePro + Phase 2 code-review fixes

- **Rename (product identity only):** `src-tauri/tauri.conf.json` `productName` `tauri-master-template`
  → **`RoutePro`** and the main window `title` `Tauri Master Template` → **`RoutePro`**;
  `index.html` `<title>` → `RoutePro` (the webview document title — what a print dialog's own
  header/footer shows when the operator leaves "Headers and footers" on).  `APP_INFO.displayName`
  prefers the window title, so the report footer now prints `Generated by RoutePro ver. 0.1.0`.
- **Deliberately kept:** the **bundle identifier** `com.adula.tauri-master-template` — it keys
  `app_local_data_dir` (the SQLite database + chart library) and the log directory, so changing it
  would orphan every installed operator's data; the **log stem** `LOG_FILE_STEM`
  (`tauri-master-template.log`), referenced by the logging rule, the docs and the memory bank;
  `package.json`'s npm name (not user-facing) and the template-level docs (`AGENTS.md`, rules,
  `docs-site` site title) which describe the template, not the product.
- **`src-tauri/Cargo.toml` untouched:** the crate stays `tauri-master-template`, so cargo still
  emits `tauri-master-template.exe`.  Tauri v2's `mainBinaryName` schema note says the CLI uses
  cargo's output binary by default and only renames it when `mainBinaryName` is set — so the
  product rename does not break the binary resolution, while bundle artefacts take `productName`.
  (If the exe itself should read `RoutePro.exe`, set `mainBinaryName: "RoutePro"` — one line, no
  Cargo edit; not done because it renames the on-disk binary for existing shortcuts.)
- **Docs accuracy fix:** `docs-site/docs/user-help/support/diagnostics.md` said "The file is named
  after the product (for example `tauri-master-template.log`)" — the stem is independent of the
  product name, so it now reads "the application's log stem".
- **Review fixes (Phase 2, all measured):**
  1. **Running-title CSS bug** — `.report-table th` (specificity 0,1,1) outranked
     `.report-table__running-title` (0,1,0), so the repeating title row would have printed
     uppercase, at the small header size and with the 2 px ink rule.  Selector is now the compound
     `.report-table th.report-table__running-title` and `check:telemetry` pins it **with** the
     element so a bare-class regression fails the gate.
  2. **`-webkit-print-color-adjust: exact`** added beside the unprefixed `print-color-adjust` (a
     WebView2 whose Chromium predates the unprefixed property would drop the zebra tint); pinned.
  3. **Dead exports dropped** in `routeReport.ts`: `RouteReportOrientation`, `RouteReportColumn`,
     `RouteReportField`, `RouteReportInput`, `RouteOverviewPoint`, `RouteOverviewBounds`,
     `ROUTE_OVERVIEW_PADDING` — none imported anywhere.  Still exported: everything a consumer or a
     gate imports (`RouteReportVariant`, `RouteReportColumnId`, `RouteReportRow`,
     `RouteReportModel`, `ROUTE_REPORT_VARIANTS`, `routeReportSpec`, `buildRouteReport`,
     `ROUTE_OVERVIEW_WIDTH` / `_HEIGHT`, `RouteOverviewGeometry`, `routeOverviewGeometry`).
  4. **Doc drift** — the module header still described `summary` as four columns; corrected for the
     Accum Dist column.
  5. **Overview caption honesty** — it said "vector sketch" even when a chart snapshot is supplied;
     now "over the chart snapshot" when `chartSnapshotUrl` is present, "vector sketch" otherwise.
- **Verification:** `cargo check --all-targets` 0 warnings; `cargo test --lib` **297** passed / 0
  failed / 2 ignored; `npx tsc --noEmit` 0; `npm run build` exit 0; `check:voyage` **970**;
  `check:menu` **759**; `check:telemetry` OK; `check:tokens` **221/4**; `check:display` 394;
  `check:view` 436; `check:settings` 7; `check:palette` / `check:catalog` / `check:symbols` OK;
  `git diff --check` 0.  The built `dist/assets/index-*.css` keeps `@page`, `@bottom-right`,
  `-webkit-print-color-adjust` and the compound running-title selector.  `src-tauri/Cargo.toml`
  untouched and unstaged.
- **Not run (owed):** `npm run tauri:dev` (print pass + the rename on screen) and
  `npm run tauri build` (bundle artefact names now carry `RoutePro`).

## [2026-12-29] Route Export — Phase 3a (shared export modal + Rust CSV writer + Google Earth seam)

- **Decision:** One shared export dialog (`src/components/RouteExportModal.tsx`) opens from the
  Route Details `☰` menu's **Export (.gpx, .kml, .csv)**, and the CSV is **sequenced, escaped and
  written in Rust** (`src-tauri/src/route_export.rs` → `export_route_csv`), never in the webview.
- **Rationale:** Rule 1 — the webview hands over a typed spec, never CSV text or a path. The
  native save dialog is the dialog plugin's *Rust* API (`blocking_save_file`, on a blocking task),
  so no `dialog:*` permission joins the capability.
- **Decision:** the spec keeps the **display strings** the print model already formats
  (`buildRouteReport`, one formatter for the sheet and the spreadsheet) **plus the raw numbers**;
  **Rust formats the numeric columns** at fixed decimals (`lat_deg` / `lon_deg` 6, distances 3 —
  the same 3 `cumulativeNm` sums into and the card prints — course / speed / minutes 1, clearance
  2).
- **Rationale:** a spreadsheet formula needs a bare number, and one place must decide its shape.
  A missing leg value prints an **empty cell** (never a fabricated `0`), and a measured zero still
  prints `0.000`.
- **Decision:** CSV-injection guard — a **text** cell beginning `=`, `+`, `-`, `@`, tab or CR gets a
  leading apostrophe. The guard is applied to text cells only, so a negative longitude stays a
  number.
- **Rationale:** a waypoint name is data, never a command; applying the guard to numeric cells
  would break every western longitude.
- **Decision:** UTF-8 BOM is an option, **default on**; the save dialog's suggested name is
  sanitised in Rust (`suggested_file_name`: safe characters, `.csv`, reserved device names
  prefixed), and a chosen name with no extension gets `.csv`.
- **Decision:** GPX and KML are listed in the picker as **disabled** options whose label carries
  `— soon` and whose `ⓘ` note names the later phase (KML's note promises the optional "Open in
  Google Earth" prompt).
- **Decision:** the Google Earth seam (`src-tauri/src/google_earth.rs`) is a **probe** plus an
  **opt-in launch**: `detect_google_earth` checks `%ProgramFiles%` / `%ProgramFiles(x86)%`
  `\Google\Google Earth Pro\client\googleearth.exe` and then `PATH` on Windows, `google-earth-pro`
  / `google-earth` on `PATH` on Linux; `open_in_google_earth` validates the document (absolute, a
  real file, `.kml` / `.kmz`) and spawns `Command::new(executable).arg(document)` — no shell, no
  interpolation. Nothing launches on its own; the door (`src/routeExportApi.ts` →
  `detectGoogleEarth` / `openInGoogleEarth`) is exported and unmounted until Phase 3c.
- **Verification:** `cargo check --all-targets` 0 warnings; `cargo test --lib` **314** passed / 0
  failed / 2 ignored (was 297 — 12 CSV tests + 5 Google Earth tests); `npx tsc --noEmit` 0;
  `npm run build` exit 0; `check:voyage` **1047**; `check:menu` 765; `check:telemetry` OK;
  `check:tokens` **221/4**; `check:display` 394 (`src/routeExport.ts` joined the pure-file sweep);
  `check:view` 436; `check:settings` 7; `check:palette` / `check:catalog` / `check:symbols` OK;
  `git diff --check` 0. The built bundle carries `export_route_csv`, `Export Route`,
  `Formula-ready numeric columns` and `UTF-8 BOM`; `detect_google_earth` /
  `open_in_google_earth` are **absent** (tree-shaken — nothing mounts them this phase).
  `src-tauri/Cargo.toml` untouched and unstaged.
- **Not run (owed):** `npm run tauri:dev` (the dialog, the native save dialog, the written CSV in
  Excel) and `npm run tauri build`. Route Check is the one reserved menu entry left.

## [2026-12-29] Route Export — Phase 3b (`.gpx` on the shared export flow)

- **Decision:** the GPX writer is a **sibling module** (`src-tauri/src/route_export_gpx.rs`) and the
  plumbing stays in `route_export.rs`: the save dialog (`save_export_path`), the suggested file name
  (`suggested_file_name(route_name, extension)`), the extension rule (`ensure_extension`) and the
  writer (`write_export_at`) are shared, so a second format cannot grow a second dialog or a second
  naming rule; `numeric_field` / `DECIMALS_COORD` are `pub(crate)` so GPX prints `lat` / `lon` with
  the same 6 decimals the CSV numeric columns use.
- **Decision:** a waypoint is written **twice on purpose** — a `<wpt>` placemark and an `<rtept>`
  inside one `<rte>`, both in the route's own order. The route name names `<metadata>` and `<rte>`,
  the BRM line is the `<cmt>`, and `creator` is the build identity from `APP_INFO` (never a typed
  string in Rust).
- **Decision:** the document is **composed before the save dialog opens**, and composition can
  refuse: an empty `creator` (GPX 1.1 requires the attribute) and a coordinate that is not a place
  (`waypoint 2 has no usable latitude (read 91)`) both answer before the operator is asked for a
  file name.
- **Decision:** **an empty value is omitted, never written empty** — no `<name></name>`, no empty
  `<cmt>` — and text is escaped on node text *and* attributes with the C0 control characters XML 1.0
  cannot carry dropped (tab / LF / CR stay).
- **Decision:** **no `<sym>`.** The waypoint symbol ids (`wp_circle` …) are RoutePro's vocabulary;
  mapping them onto GPX's free-text symbol names is a decision nobody has made, and a guessed name
  would be a fabricated fact in a file a GPS unit reads.
- **Decision:** the front end reuses `waypointBrmLine` (newly exported from `routeReport.ts`) for
  the `<cmt>` — the printed BRM cell and the GPX comment are one implementation; the printed sheet
  keeps its `—` placeholder, the GPX writer omits the element.
- **Verification:** `cargo check --all-targets` 0 warnings; `cargo test --lib` **323** passed / 0
  failed / 2 ignored (was 314 — 9 GPX tests); `npx tsc --noEmit` 0; `npm run build` exit 0;
  `check:voyage` **1079**; `check:menu` 765; `check:telemetry` OK; `check:display` 394;
  `check:view` 436; `check:tokens` **221/4**; `check:settings` 7; `check:palette` /
  `check:catalog` / `check:symbols` OK; `git diff --check` 0.  The built bundle carries
  `export_route_gpx`, `GPX (.gpx)` and `Export GPX`.  `src-tauri/Cargo.toml` untouched and unstaged.
- **Not run (owed):** `npm run tauri:dev` (pick GPX, the save dialog, the resulting file) and
  `npm run tauri build`; KML (3c) and its Google Earth prompt.

## [2026-12-29] Route Export — Phase 3c (`.kml` + the opt-in Google Earth prompt)

- **Decision:** KML is a third sibling writer (`src-tauri/src/route_export_kml.rs`) on the shared
  plumbing (`save_export_path`, `suggested_file_name(name, "kml")`, `write_export_at`), and the two
  XML helpers moved into `route_export.rs` as `pub(crate)` — `xml_text` (one escaper) and
  `coordinate` (one 6-decimal, range-checked, waypoint-naming rule) — so GPX and KML cannot drift
  apart. `numeric_field` / `DECIMALS_COORD` went back to private: both XML writers go through
  `coordinate`.
- **Decision:** the document is KML 2.2 with **two `<Folder>`s** — `Waypoints` (a `<Placemark>` +
  `<Point>` per waypoint) and `Route` (one `<Placemark>` with a tessellated `<LineString>`), the
  Route folder only when there are **≥ 2 waypoints** (a track needs two points).
- **Decision:** **`lon,lat`**, built once as a `(lon, lat)` tuple in `compose_kml`; **no altitude**
  (KML's optional third value would be an invented 0 — a waypoint records no height).
- **Decision:** the balloon is **plain text, one `Label: value` line per fact the caller supplies**
  (Position, Course, Distance, Speed, BRM) — a fact the record does not carry prints **no line**,
  never `Distance: —`; the spec's facts are `Option<String>`, not a placeholder sentinel.
- **Decision:** after a successful KML export the dialog calls `detectGoogleEarth()` and shows an
  **Open in Google Earth** button only when an installation was found; the click calls
  `openInGoogleEarth(outcome.path)`. **Nothing auto-launches** — the gate pins the one
  `await openInGoogleEarth(` call inside `onOpenInGoogleEarth`.
- **Verification:** `cargo check --all-targets` 0 warnings; `cargo test --lib` **332** passed / 0
  failed / 2 ignored (was 323 — 9 KML tests); `npx tsc --noEmit` 0; `npm run build` exit 0;
  `check:voyage` **1120**; `check:menu` 765; `check:telemetry` OK; `check:display` 394;
  `check:view` 436; `check:tokens` **221/4**; `check:settings` 7; `check:palette` /
  `check:catalog` / `check:symbols` OK; `git diff --check` 0.  The built bundle carries
  `export_route_kml`, `KML (.kml)`, `Export KML`, `Open in Google Earth`, `detect_google_earth`
  and `open_in_google_earth` (the seam is mounted now).  `src-tauri/Cargo.toml` untouched and
  unstaged.
- **Not run (owed):** `npm run tauri:dev` (export KML; the Google Earth offer with and without an
  installation; the launched window) and `npm run tauri build`.  Route Check is the one reserved
  `☰` menu entry left.

## [2026-12-29] Route Export — Phase 3 review fixes (Alibaba Open Code Review)

- **Decision (duplication):** `routeExport.ts` repeated the leg-plan construction
  (`routeLegs(route, waypoints.map((row, index) => ({ ...row, seq_order: index })))`) and the
  "leg INTO waypoint N" lookup in all three builders — extracted `exportRouteLegs` and `incomingLeg`
  so the sequence stamping and the first-waypoint rule exist once.
- **Decision (UX honesty):** the dialog's refusal toast always read "Export failed"; a Google Earth
  launch refusal is not an export failure, so `failure` is now `{ title, reason }` —
  "Export failed" for a write refusal and "Google Earth could not be opened" for a launch refusal.
  The success toast says `waypoint(s)` for every format (it said `row(s)`, CSV language, on a KML
  outcome).
- **Decision (Rule 8):** `google_earth::validate_document` refused "not a file" and "not a .kml or
  .kmz document" without a log record; both refusals now `log::warn!` before they are returned.
- **Decision (visibility):** `suggested_file_name` was declared `pub` while its doc said
  `pub(crate)` — now `pub(crate)`, matching every other shared helper in the module; the gate pin
  follows it.
- **Decision (docs):** stale statements corrected rather than left to mislead the next reader —
  `route_export.rs` header (GPX only → GPX + KML, escaper and coordinate rule named),
  `RouteExportOutcome` ("written CSV" → "written file"), KML `route_name` ("`<LineString>` name" →
  route `<Placemark>` name), `types.ts` mirror (CSV/GPX → CSV/GPX/KML), `waypointBrmLine` (GPX →
  GPX and KML), the modal's "only CSV is enabled" comment, `RouteExportFormatOption`'s "soon"
  suffix wording and the drawer's export-modal comment.
- **Reviewed, no change:** CSV/GPX/KML escaping and coordinate range checks (one `xml_text`, one
  `coordinate`, refusal before the save dialog in both XML writers, CSV infallible by design);
  `google_earth` launch path (`Command::new(exe).arg(doc)`, no shell, probe-only until the
  operator clicks); cancel path (a `null` outcome with no failure reports nothing); the triplicated
  `Scratch` test harness (the house pattern — `file_ops.rs`, `report_api.rs`, `db.rs` each carry
  one).
- **Verification:** `cargo check --all-targets` 0 warnings; `cargo test --lib` **332** passed / 0
  failed / 2 ignored; `npx tsc --noEmit` 0; `npm run build` exit 0; `check:voyage` **1123**;
  `check:menu` 765; `check:telemetry` OK; `check:display` 394; `check:view` 436;
  `check:tokens` **221/4**; `check:settings` 7; `check:palette` / `check:catalog` /
  `check:symbols` OK; `git diff --check` 0.  `src-tauri/Cargo.toml` untouched and unstaged.
- **Not run (owed):** `npm run tauri:dev` and `npm run tauri build` — the export dialog, the native
  save dialogs and the Google Earth launch remain unverified on screen.

## [2026-12-30] Route Check, Phase 4a — Geometry & Voyage-Parameter Check (V017)
- **Decision:** the 4a rule engine lives in Rust (`route_check_rules.rs`, pure) and reuses `route.rs`'s leg
  geometry (`great_circle_nm`, `rhumb_line_nm`, `total_distance_nm`, new `leg_course_deg`, all
  `pub(crate)`) — one geometry model for the route cards, the list total and the check; a parity vector is
  pinned in `cargo test --lib` and `check:voyage`.
- **Decision:** finding keys are `v1:<RULE_SET_VERSION>:<code>:<subject>` with subjects `route`, `wp:<i>`
  (0-based seq order) and `leg:<k>` (0-based, the leg FROM waypoint `k`).  Leg fields (`leg_speed_kn`,
  `xtd_port_nm`, `xtd_stbd_nm`) are read from the TARGET waypoint, confirming the repository convention;
  `RULE_SET_VERSION` in the key invalidates old acks when a rule's meaning changes, while a criteria value
  change keeps the key (same place, refreshed numbers).
- **Decision:** the scan snapshot and the ack prune share one `BEGIN IMMEDIATE` (`write_scan_tx`): a resolved
  finding's acknowledgement is deleted in the same transaction that removes the finding, so a returning hazard
  is a fresh, unacknowledged finding; `counts.cleared_acks` reports the pruned count.  `route_check_ack`
  refuses a key not in the current scan and bounds the trimmed note at 500 characters (never logged).
- **Decision:** every scan records its criteria (`draft_m` from the vessel record or NULL, `min_ukc_m`,
  `safety_contour_m`, `default_xtd_nm`, `calc_method`, `rule_set_version`) and carries the honest scope note
  that chart-backed screening is Phase 4b; `phase` is `geometry` today.
- **Decision:** the results surface is a 4th drawer tab **`Check`** (section heading **Route Check**) on a
  `.setup-drawer__tabs--four` strip; the ☰ **Route Check** entry is live (`onOpenRouteCheck`) and
  `PLACEHOLDER_ITEMS` is removed.  The 4a scan auto-runs on `activeRouteId` / `routeRevision` /
  `safetyContourM` / vessel-record stamp; `Hide acknowledged` and `Show info` default off; Acknowledge is an
  inline `aria-expanded` disclosure; `Show on chart` reuses `onFocusWaypoint`.
- **Deviation named:** the plan named 7 commands including `route_check_run_chart`; that command is Slice 4b's
  and is deliberately not stubbed, so 4a registers 6 (`get`, `run`, `ack`, `unack`, `get_settings`,
  `save_settings`).
- **Verification:** `cargo check --all-targets` 0 warnings; `cargo test --lib` **355** passed / 0 failed /
  2 ignored; `npx tsc --noEmit` 0; `npm run build` exit 0; `check:voyage` **1288**; `check:telemetry` OK;
  `check:display` 394; `check:view` 436; `check:tokens` **221/4**; `check:menu` 765; `check:settings` 7;
  `check:palette` / `check:catalog` / `check:symbols` OK; `git diff --check` 0.  `src-tauri/Cargo.toml`
  untouched and unstaged.
- **Not run (owed):** `npm run tauri:dev` (the Check tab in the running webview) and `npm run tauri build`.

## [2026-12-30] Route Check, Phase 4b — Chart-Backed Depth / Sounding & Hazard Screening
- **Decision:** the MVT decoder is written in-tree (`src-tauri/src/mvt.rs`, dependency-free — `Cargo.toml`
  untouched) rather than pulling a protobuf/MVT crate: it reads exactly what the screen needs (layer
  name/extent, feature properties, command geometry with rings/parts preserved) with hard caps that refuse
  with a reason.  Features are decoded in a SECOND pass after the layer's `keys`/`values` tables are
  collected — the MVT wire order puts `features` first (`mistakes.md` §19).
- **Decision:** the corridor is one leg rectangle in a local plane (`LegPlane`: equirectangular nm around the
  FROM fix, cross-track port-positive) with the turn-radius disk at the leg's TARGET `(length, 0)` — so the
  edge clip (Liang–Barsky), the disk test, the centreline samples (polygon containment) and the inverse
  `fix()` mapping all work in the same space, and the antimeridian is handled by the wrapped delta plus two
  longitude ranges for tile enumeration.  The screen reads ONE `ChartStore::snapshot()` (never
  `installed_tile` / `routed_tile`), evaluates at the highest declared scanned-layer `min_zoom` clamped to the
  archive range, and has hard budgets (256 tiles, 250 nm, 150 legs, 5 000 features/tile, 60 findings) that
  emit `scan-truncated` naming what was not screened.
- **Decision:** 4b findings are aggregate-per-leg for depth (`depth-below-keel` critical below the draft /
  warning below draft + UKC, `safety-contour-breach`, `corridor-over-land`, `leg-outside-chart`) and
  per-feature for hazards (`obstruction/wreck/restricted-area/utility-in-corridor`), every key carrying the
  archive id (`leg:<k>@<archive_id>`, plus `:<layer>:<lat5>,<lon5>` for a feature).  MLT archives are refused
  honestly (`chart-format-unsupported`, zero tiles read, zero depth findings); a missing archive, soundings
  layer, datum or draft is a named finding — never a silent pass, and never "clear".
- **Decision:** `chart_fingerprint` (`v<rule_set>|<route_fingerprint>|<archive_id>|<draft>|<min_ukc>|<safety>|<xtd>`)
  governs staleness: a 4a rescan KEEPS the stored 4b findings (and their acks) only while it matches, otherwise
  drops them, prunes their acks in the same `BEGIN IMMEDIATE` and sets the V018 `chart_stale` flag (see the
  correction entry below — it was first (wrongly) added by editing V017 in place); `load_route_check`
  hides a mismatched screen virtually and refuses acknowledging its keys.  `route_check_run_chart` is the 7th
  command and runs inside `spawn_blocking`.
- **Decision:** depth readings cross IPC as bare metre text under `*_m` labels and are converted in the WebView
  by `formatCheckMetric` through the shared `formatSoundingDepth` — the Route Check depth and the chart's own
  sounding readout cannot disagree, and the unit lives in one formatter.
- **Verification:** `cargo check --all-targets` 0 warnings; `cargo test --lib` **377** passed / 0 failed /
  2 ignored (+22: 6 MVT decoder, 11 corridor scanner, 5 persistence/staleness, the last through a real
  PMTiles fixture archive opened by `ChartStore`); `npx tsc --noEmit` 0; `npm run build` exit 0;
  `check:voyage` **1449**; `check:telemetry` OK; `check:display` 394; `check:view` 436; `check:tokens` 221/4;
  `check:menu` 771; `check:settings` 7; `check:palette` / `check:catalog` / `check:symbols` OK;
  `git diff --check` 0.  `src-tauri/Cargo.toml` and `capabilities/default.json` untouched and unstaged.
- **Not run (owed):** `npm run tauri:dev` (Run Chart Scan against a real converted archive, the stale notice
  after a waypoint edit, depth metrics in ft, acknowledging a chart finding) and `npm run tauri build`.

## [2026-12-30] Correction — `chart_stale` ships as V018 (V017 restored to its frozen Phase 4a form)
- **Defect:** Phase 4a had already run `V017__route_check.sql` in the local dev database (user_version 17,
  no `chart_stale` column). Phase 4b edited V017 in place to add `chart_stale`, so that database stayed at
  version 17 without the column and every load/write failed with `no such column: chart_stale`.
- **Decision:** V017 is restored byte-for-byte to its Phase 4a definition and `chart_stale` arrives as a new
  migration `V018__route_check_chart_stale.sql`:
  `ALTER TABLE route_check_scans ADD COLUMN chart_stale INTEGER NOT NULL DEFAULT 0;` — registered in
  `db.rs` `MIGRATIONS` (two-place change), so an existing V017 database upgrades in place on next launch
  and existing scan rows read `0` (a 4a-only snapshot has no chart screen to be stale).
- **Test:** `db.rs::v018_adds_chart_stale_to_a_v017_database` — applies V0001–V017, seeds a route and a scan
  row, asserts the column is missing (`no such column: chart_stale`), runs the real `apply_migrations`,
  then asserts user_version = registry length, the row survived with `chart_stale = 0`, the column is
  `INTEGER NOT NULL DEFAULT 0`, and the flag is writable.
- **Gate:** `check:voyage` §14 now pins that V017 carries no `chart_stale`, that V018 carries the exact
  `ALTER TABLE`, and that `db.rs` registers V018 and its forward test.
- **Verification:** `cargo check --all-targets` 0 warnings; `cargo test --lib` **378** passed / 0 failed /
  2 ignored; `npx tsc --noEmit` 0; `npm run build` exit 0; `check:voyage` **1450**; `git diff --check` 0.
  `src-tauri/Cargo.toml` and `capabilities/default.json` untouched and unstaged.
- **Not run (owed):** the native `npm run tauri:dev` start against the already-migrated dev database (the
  exact path that raised the error) and `npm run tauri build`.

## [2026-12-30] Route Check category toggles (V019) and Route-Builder "Copy previous values"
- **Decision:** the six check categories (`geometry`, `speeds`, `xtd`, `depths`, `hazards`, `restrictions`)
  live as one `RouteCheckCategories` record: persisted on the `route_check_settings` singleton via **V019**
  (`check_*` INTEGER NOT NULL DEFAULT 1 CHECK IN (0,1) — V017/V018 stay frozen), carried on
  `RouteCheckInput` / `ChartScanInput`, and mapped from rule codes in ONE place
  (`code_category` / `code_enabled`): 24 category-owned codes, 7 always-on scope codes
  (`chart-no-archive`, `chart-format-unsupported`, `chart-no-soundings`, `chart-datum-unrecorded`,
  `vessel-draft-unset`, `leg-outside-chart`, `scan-truncated`).  Skipping happens in Rust: one
  `drafts.retain` in `evaluate_geometry`, per-layer `layer_enabled` (disabled layers are never read and
  `scan_zoom` ignores them), no legs/tiles at all when no chart category is on, plus a final
  `findings.retain` safety net in the scanner.
- **Decision:** a disabled category is ALWAYS named in the scan `notes` —
  `"Not checked: <labels> — switched off in the Route Check category toggles."` (4a-only, kept-chart and
  chart scans alike) — and the panel renders each such note as a warning `Toast` titled **Not checked**,
  so a clean scan can never imply an unchecked category was cleared.
- **Decision:** the enabled mask is the 8th part of `chart_fingerprint`
  (`v<rule_set>|<route_fp>|<archive_id>|<draft>|<ukc>|<safety>|<xtd>|<mask>`), and
  `current_chart_fingerprint` reads the current settings row — toggling a category makes a stored chart
  screen stale immediately (hidden at load, dropped + acks pruned by the next 4a rescan).
- **Decision:** "Copy previous values" is Route-Build session state (`copyPreviousValues`, default off)
  read through a ref by `addWaypoint` / `insertWaypoint`: `waypointCopyingPrevious` copies the previous
  waypoint's `leg_speed_kn`, `turn_radius_nm`, `xtd_port_nm` and `xtd_stbd_nm` verbatim (nulls stay null
  → the leg inherits the route default) and keeps the build defaults for everything else; with no
  previous waypoint (first waypoint) or the switch off it is exactly `waypointFromBuildDefaults`.  The
  toggle sits in the Route Details Waypoints card (`New waypoint values`), explanation behind `ⓘ`.
- **Verification:** `cargo check --all-targets` 0 warnings; `cargo test --lib` **383** passed / 0 failed /
  2 ignored (+5: 2 rules, 1 scanner, 1 persistence, 1 V019 forward migration); `npx tsc --noEmit` 0;
  `npm run build` exit 0; `check:voyage` **1522** (was 1450); `check:telemetry` OK; `check:display` 394;
  `check:view` 436; `check:tokens` 221/4; `check:menu` 771; `check:settings` 7; `check:palette` /
  `check:catalog` / `check:symbols` OK; `git diff --check` 0.  `src-tauri/Cargo.toml` and
  `capabilities/default.json` untouched and unstaged.
- **Not run (owed):** `npm run tauri:dev` (toggle a category → Not checked toast + stale chart notice;
  Copy previous values on/off while adding waypoints) and `npm run tauri build`.

## [2026-12-30] Route Check Phase 4b — Rust MLT Decoder & Shared Chart-Feature Contract
- **Decision:** Phase 4b evaluates one internal `ChartFeature`/`DecodedTile` contract
  (`chart_feature.rs`) for both decoders. MVT keeps its wire types and adds `decode_chart_tile`;
  MLT decodes directly into the contract. Geometry is normalized to points/lines/polygons and
  attributes merge top-level fields with the MLT `s57` JSON string (top-level wins; numeric strings
  accepted; missing/non-finite stays `None`).
- **Decision:** `mlt.rs` is a dependency-free pure-Rust decoder over the measured MLT wire surface:
  block framing + embedded metadata, columnar feature streams, varint/FastPFOR physical decoding,
  delta/componentwise-delta/RLE/Morton logical decoding, dictionary/plain strings, flat/Morton/const
  geometry and const numeric vectors. The installed corpus probe (331 archives) found no FSST and no
  GPU/tessellated geometry; both are explicit `DecodeGap` refusals. Caps mirror `mvt.rs`; malformed
  layers become gaps, a zero-length block is refused, and a tile with no tag-1 layer is a format
  refusal. No new Cargo dependency or capability.
- **Decision:** MLT role mapping is class-driven, not layer-driven: `soundings`/`areas`/`lines`/
  `point_symbols` resolve classes into the same depth/land/obstruction/wreck/restricted/utility roles
  as the MVT layer names. Land requires a polygon `LNDARE`; point anchors are ignored. `CBLARE` is
  included in the utility family. Per-role category gating replaces whole-layer gating for MLT; MLT
  scan zoom uses `chart_band::effective_min_zoom` (style floor 11 when unrecorded), never header
  `min_zoom = 0`.
- **Decision:** `chart_fingerprint` gains a ninth part `mvt` / `mlt-d1` (`MLT_DECODER_VERSION = 1`)
  without bumping `RULE_SET_VERSION`; pre-change 8-part chart rows therefore go stale naturally.
  `chart-format-unsupported` is retained only for unknown tile types or an MLT archive whose tiles
  yield a format-level refusal and no decoded tile; partial gaps become `scan-truncated`. Notes carry
  the MLT pre-baked/generalisation caveat and the decoder generation.
- **Verification:** `cargo check --all-targets` 0 warnings; `cargo test --lib` **387** passed / 0
  failed / 2 ignored; `npx tsc --noEmit` 0; `npm run build` exit 0; `check:voyage` **1548**;
  `check:tokens` 221/4; `check:settings` 7; `check:palette`, `check:catalog`, `check:symbols`,
  `check:telemetry`, `check:view`, `check:display`, `check:menu` OK; `git diff --check` clean.
- **Not run (owed):** `npm run tauri:dev` chart scan against a real installed MLT archive and
  `npm run tauri build`; FSST/GPU decode remains an explicit gap.

## [2026-12-30] Route Check Phase 4 Polish & Review — MLT Class Labels, Toggle Wrap, Stale-State Guards
- **Decision:** numeric S-57 classification values are never printed bare (`Class: 1`) and never
  mapped to an invented S-57 name. `chart_feature::text_entry` keeps the attribute key, the scanner
  formats a numeric code as `OBSTRN (CATOBS 5)` (top-level class encloses its attribute) while
  non-numeric labels stay unchanged (`Obstruction`); legacy stored bare-numeric metrics render as
  `S-57 code 1` in `formatCheckMetric`.  No new name table, no false S-57 semantics.
- **Decision:** the `Toggle` title/state row is a wrapping flex row in `ui.css` (`min-width: 0`,
  `overflow-wrap: anywhere`, state no longer `nowrap`), so `Hide acknowledged` / `Show info` wrap
  cleanly at the 320 px drawer width without sliding under the switch thumb; no view-local CSS
  override and no new class.
- **Decision:** the review fixed stale-state hazards in `SetupRouteCheckSection`: switching routes
  clears the previous route's state before the new scan, the chart-busy flag has its own sequence
  guard so an old chart scan cannot clear a newer one, settings saves rescan the route now in view,
  and ack/unack results are ignored after a route switch.  No SQL/transaction or error-context
  defect was found in V017–V019 or the scanner; the production files have no `.unwrap()`, no `let _ =`
  and no silent `if let Ok(`.
- **Verification:** `cargo check --all-targets` 0 warnings; `cargo test --lib` **387** passed / 0
  failed / 2 ignored; `npx tsc --noEmit` 0; `npm run build` exit 0; `git diff --check` clean;
  `check:voyage` **1548**; `check:telemetry`, `check:view`, `check:display`, `check:tokens` (221/4),
  `check:palette`, `check:catalog`, `check:symbols`, `check:menu`, `check:settings` OK.
  `src-tauri/Cargo.toml` and `src-tauri/capabilities/default.json` untouched and unstaged.
- **Owed:** live `npm run tauri:dev` MLT chart scan and `npm run tauri build`.

## [2026-12-30] Route Check Phase 4 OCR Review — Fingerprint Freshness, Atomic Scans & MLT Bounds
- **Decision:** `current_chart_fingerprint` recomputes the 9-part fingerprint from the CURRENT route,
  settings (min UKC, default XTD, category mask), vessel draft and `RULE_SET_VERSION`, not the
  stored snapshot's criteria.  Only the safety contour still comes from the stored screen because
  the command supplies it and SQLite does not persist the current chart preset.  UKC, XTD, draft,
  category and rule-version changes now mark a stored chart screen stale at load/ack time; DB read
  errors propagate with context instead of becoming an empty stale fingerprint.
- **Decision:** route-check persistence is read-modify-write inside one `BEGIN IMMEDIATE`
  transaction (`write_scan_in_tx`); both `run_route_check` and `run_chart_check` revalidate the
  current fingerprint at write time and refuse to publish a result if the route, criteria, vessel
  draft, archive or decode format changed while the operation ran.  This closes the concurrent
  chart-scan/4a-rescan overwrite race and removes the production `.expect("matched above")`.
- **Decision:** `point_in_rings` unwraps each ring around its first vertex and normalizes the
  sample longitude to the same reference, so a polygon crossing ±180° is one contiguous ring and
  cannot cause missed land/restricted/depth-area hazards on antimeridian corridors.
- **Decision:** MLT/MVT varints reject a non-canonical tenth byte; MLT Morton coordinate shifts use
  checked `i64`/`i32` conversion; MLT boolean RLE rejects truncated presence streams; MLT
  non-nullable numeric columns shorter than the feature count are malformed layers; FastPFOR
  payload/byte-container arithmetic is saturating/checked.  All failures become explicit
  `DecodeGap`/errors rather than zero-filled or silently shortened feature data.
- **Decision:** `SetupRouteCheckSection` clears a previous failure toast on rescan/route removal,
  preserving the earlier sequence/route guards.
- **Verification:** `cargo check --all-targets` 0 warnings; `cargo test --lib` **391** passed / 0
  failed / 2 ignored; `npx tsc --noEmit` 0; `npm run build` exit 0; `git diff --check` clean; all
  ten `check:*` scripts pass (`check:voyage` **1553**).  `src-tauri/Cargo.toml` and
  `src-tauri/capabilities/default.json` untouched and unstaged.
- **Not done (owed):** live `npm run tauri:dev` MLT chart scan and `npm run tauri build`;
  Alibaba OCR LLM mode could not run because no endpoint is configured (delegate mode used);
  `cargo fmt --check` still reports pre-existing unrelated `voyage.rs` formatting diffs.


## [2026-12-31] Four Live-Test Findings — Finding Cards, Leg Labels, Charted-Text Units, Measured Coverage
- **Decision:** `leg-outside-chart` is decided from the tiles the archive actually holds at the scan
  zoom (`corridor_required_tiles` against the tiles `source.tile` answered), not from the declared
  bounds rectangle; the bounds stay the fallback for a scan that read no tile at all.  The 0.01°
  (≈ 0.6 nm) tile-read pad no longer takes part in any coverage decision.
- **Rationale:** the pad plus a metadata rectangle turned a route running along a chart's edge into
  a "part of leg lies outside" warning, and an edge tile carries data past the declared bounds.
  The finding now carries `tiles_required` / `tiles_missing`, and a title that never claims the
  archive lacks a tile nobody opened (`… was not screened — its corridor tile(s) were not read`).
- **Decision:** every position-scoped 4b finding carries a `charted_position` metric (5-decimal
  N/S E/W), and `Show on chart` eases to at least `FOCUS_TARGET_ZOOM` (14, capped at the archive's
  `max_zoom`) and rings the fix through the voyage overlay (`voyage-focus`, `circle-opacity: 0`
  with a stroked rim — the circle fragment shader mixes fill and stroke independently).
- **Decision:** charted depth text — the MLT `text` labels the cells bake in (`6.9m`, `11.8m`) —
  is converted by `depthTextLabelExpression` only when `units_depth` is `ft`; in metres the
  expression stays the raw `["get","text"]`, so the default style is byte-identical.
- **Decision:** the leg label is 13 px bare ink with a dotted rule between `Cse` and `Dist`, and the
  leg bearing is a separate `leg-arrow` point rotated by its own bearing (`text-keep-upright:
  false`) because MapLibre flips a `symbol-placement: line` label to stay readable.  Every voyage
  symbol layer now carries `CHART_FONT_STACK` (a layer without `text-font` asks for a glyph stack
  the endpoint does not serve).
- **Decision:** each finding renders as its own `Card` (`padding="sm"`) inside the lighter
  `route-frame` section, so severity, metadata and actions read as one delineated record — the
  Routes / Waypoints card pattern.
- **Verification:** `cargo check --all-targets` 0 warnings; `cargo test --lib` **391** passed / 0
  failed / 2 ignored; `npx tsc --noEmit` 0; `npm run build` exit 0; `git diff --check` clean; all
  ten `check:*` scripts pass (`check:voyage` **1586**, `check:view` **440**).
  `src-tauri/Cargo.toml` and `src-tauri/capabilities/default.json` untouched and unstaged.
- **Not done (owed):** live `npm run tauri:dev` pass over the four fixes (finding cards, leg label
  and chevron, ft-only canvas, Show on chart ring at z14) and `npm run tauri build`.

## [2026-12-31] Live-Test Polish Pass 2 — Severity Chips, Sticky Tabs, One Leg Label, Coverage Diagnostics
- **Decision:** `routeCheckStatusLine` no longer borrows the acknowledgement sentence for a scan
  that has nothing to acknowledge: a scan with **no critical or warning finding** prints
  `Reviewed — no critical or warning finding; N advisory note(s) only.`, and
  `Reviewed — every critical and warning finding is acknowledged.` is reached only when at least one
  critical/warning finding exists and every one of them carries an acknowledgement.
- **Rationale:** the panel re-runs the check on mount/re-entry and keeps the stored acknowledgements,
  so an `info`-only scan printed an "all acknowledged" rollup for a review that never happened.
  The acknowledgement join is per `(route_id, finding_key)`, is only applied to keys present in the
  snapshot, and is pruned in the same transaction as the write — and the panel now also closes an
  open acknowledgement disclosure when the route is deselected (a finding key carries no route id).
- **Decision:** every `Badge` status variant is a **solid** chip (hue fill + hue rim + `--accent-ink`
  ink) instead of a 14 % tint, and the Route Check **Info** severity is a badge too
  (`findingBadgeVariant` → `danger` / `warning` / `info`), so critical / warning / info stand apart
  at a glance in both themes.
- **Decision:** finding-card actions (`Show on chart`, `Acknowledge`, `Un-acknowledge`) wear
  `.ui-btn.route-check__action` — ghost `Button` + accent rim + `--accent-bright` ink, hover plate
  `--accent-soft`; a finding with no charted position says so instead of hiding the action.
- **Decision:** drawer tab strips (`.setup-drawer__tabs`) are `position: sticky; top: 0` inside
  `.context-drawer__body.ui-scroll`, bled across the body padding with a negative inline margin,
  opaque `--surface-drawer` ground, `z-index: 1` — the tabs stay visible while a module scrolls.
- **Decision:** one leg label per leg, as a **point** feature at 50 % of the leg
  (`leg-label`, carrying `label` + a pre-computed upright `labelBearingDegrees`), with the chevron
  on a second point at 72 % (`leg-arrow`, `text-keep-upright: false`, `text-rotate: bearing − 90`).
  A `symbol-placement: line` label repeated every `symbol-spacing` px (the duplicates the operator
  saw) and MapLibre's line uprighting owned the flip, so the label's rotation is computed in
  `src/route.ts` instead.
- **Decision:** `legChartLabel` prints `196°T · 0.352 nm` — one line, `°` + course type + ` · ` +
  distance.  The type is `T` because the number IS a true course: no magnetic-variation source is
  wired (the chart's `MAGVAR` is a text label), so `°M` would misstate the number beside it; an
  unknown course prints the placeholder with no type suffix.
- **Decision:** the focus ring is a **haloed** pair (`voyage-focus-halo` wide `hudSurface` stroke +
  `voyage-focus` narrow `text` stroke) so a `point_symbols` finding is findable over any chart
  ground.
- **Decision (diagnostics before thresholds):** the scan now notes the coverage facts behind a
  `leg-outside-chart` finding — `Coverage at z<zoom> (archive z…–z…, band): N corridor tile(s)
  needed, M not held by the archive, K leg(s) affected. Declared bounds: lat …, lon ….` — the MVT
  note carries the scan zoom, `leg-outside-chart` findings carry a `scan_zoom` metric, and
  role-matched features with no coordinates are counted (`ScanState.unlocated`) and named in the
  notes instead of being skipped in silence.  Screening thresholds are unchanged.
- **Verification:** `cargo check --all-targets` 0 warnings; `cargo test --lib` **391** passed / 0
  failed / 2 ignored; `npx tsc --noEmit` 0; `npm run build` exit 0; `git diff --check` clean; all
  ten `check:*` scripts pass (`check:voyage` **1599**, `check:view` **440**, `check:display` 394,
  `check:menu` 771, `check:tokens` 221/4, `check:settings` 7, `check:palette`, `check:catalog`,
  `check:symbols`, `check:telemetry`).  `src-tauri/Cargo.toml` and
  `src-tauri/capabilities/default.json` untouched and unstaged.
- **Not done (owed):** live `npm run tauri:dev` pass over the five fixes (severity chips, sticky
  tabs, one leg label + chevron, the focus halo, the coverage note) and `npm run tauri build`;
  `°M` awaits a magnetic-variation source.

## [2026-12-31] Live-Test Polish Pass 3 — Sticky Seam, Leg Chevron Ink, Filter Clarity
- **Decision:** the sticky drawer tab strip cancels the scroll box's top padding
  (`margin-block-start: calc(-1 * var(--space-3))` + `padding-block-start: calc(var(--space-2) +
  var(--space-3))`), so its opaque `--surface-drawer` ground starts at the scrollport edge and the
  padding band under the drawer header can no longer show scrolled content.  Resting geometry is
  unchanged (the extra padding replaces the padding it cancels).
- **Decision:** `voyage-leg-arrow` paints in `palette.text` (the scheme's chart ink) with
  `haloFor(palette)` at 1.8 px, at `text-size: 17`.
- **Rationale:** the arrow *was* being drawn — `>` (U+003E) is present in the embedded
  `noto-sans-regular-0-255.pbf` (223 glyphs, probed), `text-allow-overlap` / `text-ignore-placement`
  are both on, and the layer sits at a fixed 72 % of the leg.  It was invisible because the ink was
  `palette.hudSurface`: `#ffffff` in Day over the `#c9edff` day sea, and `#0f1b21` / `#0e1519` in
  Dusk / Night over black water.  Chart ink + halo is what the label already uses.
- **Decision:** the leg label takes `text-offset: [0, -1.25]`, so it lies beside its own baseline
  instead of on the route line — the symbol vertex shader lays `a_offset` out in the rotated label
  frame (`rotation_matrix` from `segment_angle + symbol_rotation`), which also proves `text-rotate`
  on a point symbol is a plain angle: 0° is horizontal, +bearing aligns the baseline with the leg,
  and no 90° correction belongs on the label (only the east-pointing `>` glyph needs `bearing − 90`).
- **Decision:** `uprightBearingDegrees` normalises into (−90, 90] (`359 → −1`, not `359`), so no
  label rotation leaves that range.
- **Decision:** the findings list states what the filters hide and offers the filter that reveals
  it — `No finding is shown — all 13 findings are hidden by the filters: 13 info advisories (Show
  info is off).` plus `Show 13 info advisories` / `Show N acknowledged` buttons, and a
  `Showing X of Y findings — Z hidden: …` line while a list is partially filtered.
- **Rationale:** an `info`-only scan is the normal re-entry case, and with `Show info` off the list
  was empty with only a one-line hint — 13 findings looked lost.  `visibleFindings` was correct
  (13 info advisories, none critical/warning); the panel never said so.
- **Verification:** `cargo check --all-targets` 0 warnings; `cargo test --lib` **391** passed / 0
  failed / 2 ignored; `npx tsc --noEmit` 0; `npm run build` exit 0; `git diff --check` clean; all
  ten `check:*` scripts pass (`check:voyage` **1616**, `check:view` **440**, `check:display` 394,
  `check:menu` 771, `check:tokens` 221/4, `check:settings` 7, `check:palette`, `check:catalog`,
  `check:symbols`, `check:telemetry`).  `src-tauri/Cargo.toml` and
  `src-tauri/capabilities/default.json` untouched and unstaged.
- **Not done (owed):** live `npm run tauri:dev` confirmation of the chevron halo, the label offset
  side and the sticky seam; `npm run tauri build`.

## [2026-12-31] Sounding-Datum Audit (measured) + Leg-Chevron & Sticky-Seam Verification
- **Measured — metadata has no datum.** All **331** installed archives under
  `%LOCALAPPDATA%\com.adula.tauri-master-template\charts` are MLT (PMTiles header `tileType = 6`).
  Parsing every archive's PMTiles v3 metadata JSON yields exactly six top-level keys: `name`,
  `format`, `vector_layers` (each entry `id` + an **empty** `fields` object), `scamin[]`,
  `coverage{v,name,date,cscl,band,bbox,cov1[],cov2[]}`, `light_reach{bbox,range_m}`.  No
  `sounding_datum`, no `vertical_datum`, and no nested/custom key naming a datum anywhere.
  `chart.rs::parse_metadata` maps only those two names, so `ChartArchiveInfo.sounding_datum` is
  empty → status bar `Datum: not recorded` and Route Check `chart-datum-unrecorded` (the live log's
  single `info` finding on route 4).
- **Measured — the datum IS in the archive, in the tiles.** Decoding tile payloads with
  `@maplibre/mlt` (the decoder MapLibre itself ships): `M_SDAT` meta features live on the
  `point_symbols` layer with `s57: {"INFORM":"Mean Low Gulf (MLG)","VERDAT":"24","SORDAT":…}` —
  1,131 `M_SDAT` features across 60 sampled archives, 81 of 331 archives carry one in their first
  tile, 47 distinct payloads.  `M_SDAT` is also in `MLT_DATA_ACCURACY_CLASSES`, i.e. the app hides
  the one feature that states the datum.
- **Proposed (not implemented — awaiting an operator decision):**
  - **Tier A1 (build time, preferred):** `scripts/chart-pipeline/convert-enc.mjs` already reads the
    source cell's `DSID` layer for the usage band; add the cell's datum (`DSID_VDAT` / `M_SDAT`
    `INFORM`) to the PMTiles metadata as `sounding_datum` / `vertical_datum` — `chart.rs` already
    reads both keys, so the app shows the archive's own datum with **no app-code change**.
  - **Tier A2 (read time, for the archives already installed):** `ChartArchive::open`'s
    `probe_centre` already reads a centre tile; decode it with the existing `mlt.rs` decoder and
    take the first `M_SDAT` `INFORM` / `VERDAT`.  Provenance recorded as *from the archive tile*.
  - **Tier B (operator annotation, only when the archive records none, always marked manual):** a
    `V020` table `chart_archive_notes(archive_id PK, sounding_datum, vertical_datum, note,
    updated_epoch_secs)`; edited from Charts → Catalog & Overlays with a `Combobox` of standard
    terms (MLLW / MLW / MHHW / MHW / LAT …, free text allowed); keyed by **archive id**, never by
    title; empty by default — **never pre-filled with MLLW**; rendered as
    `MLLW (operator-stated, not in the archive)` in the status bar and in the Route Check notes,
    with `chart-datum-unrecorded` downgraded to an explicit "operator-stated" advisory rather than
    removed, and the stated datum carried in the chart fingerprint so a stored screen cannot outlive
    a changed annotation.
- **Verified — `voyage-leg-arrow` paints; it was camouflaged.** Validating the 8 layers from
  `voyageLayers(palette)` against `@maplibre/maplibre-gl-style-spec` **27.5.0**
  (`validateStyleMin`): all 8 valid, order == `VOYAGE_LAYER_IDS`, the arrow's filter
  `["==", ["get","kind"], "leg-arrow"]` matches the emitted feature, the feature carries real
  coordinates (`legPointAt` at 72 %), `>` (U+003E) is in the embedded glyph range, and the live log
  contains no `[voyage] layer install deferred` / `could not update` records.  The chevron sat at
  72 % of the leg — inside the 4.4 px dashed line and its 8.5 px casing — with a 17 px glyph and a
  1.8 px halo, so it read as absent.  Now `text-size: 20` with a 2.6 px halo (the plate cuts the
  line), plus two debug records that make the next live run self-verifying:
  `[voyage] layers installed: …` and `[voyage] pushed N feature(s): route=1, … leg-arrow=1 …`.
- **Verified — sticky strip offset.** Built CSS carries `.context-drawer__body{padding:var(--space-3)}`
  (12 px) and `.setup-drawer__tabs{… margin-block-start:calc(-1 * var(--space-3));
  padding-block-start:calc(var(--space-2) + var(--space-3)); position:sticky; top:0}`: the strip's
  border box starts at **0 px** from the scrollport top (`-12 + 12`), the first tab row sits **20 px**
  down (`8 + 12`), identical at rest and when stuck — so no band exists above the strip for scrolled
  content.  The rail variant's `padding: var(--space-2)` applies only at 56 px, where no tab strip
  is rendered.

## [2026-12-31] Sounding-Datum Capture Tiers (A1 + A2 + A3 + V020 scaffolding) & Leg-Aligned Label
- **Decision:** The sounding datum is resolved by **precedence `archive` (cell metadata) → `tile` (the
  archive's own `M_SDAT` feature) → `inferred` (an overlapping installed chart) → `manual` (V020
  operator note) → `none`**, and every published `ChartArchiveInfo` carries
  `datum_provenance` / `datum_conflict` / `datum_notice` (plus `cscl` from `coverage.cscl`).
- **Rationale:** 331 installed MLT archives record **no** datum in their metadata (measured), while
  their tiles do state it (`M_SDAT` `s57.INFORM` / `VERDAT`).  The tiers recover a real datum without
  ever guessing one: the archive's own statement always wins, a neighbour is only a labelled
  inference, and the operator's note is the last resort — a statement about a chart that says
  nothing itself, never an override of something recorded.
- **Decision (A1, build time):** `scripts/chart-pipeline/convert-enc.mjs` reads the cells'
  `DSID_SDAT` / `DSID_VDAT` codes (`cellDatumCodes` in `tools.mjs`, reported as `SDAT n` / `VDAT n` —
  never a translated name this repo cannot verify) and writes them into the tileset metadata with
  `scripts/chart-pipeline/pmtiles-metadata.mjs`.  GDAL 3.12.1's PMTiles writer offers no option for
  extra metadata keys (`ogrinfo --format PMTiles`, measured), so the finished archive is patched:
  the metadata section is re-encoded with the header's own `internal_compression` and only the two
  header offsets after it (`leaf_dirs_offset`, `tile_data_offset`) move — directory entries stay
  valid because run offsets are relative to `tile_data_offset`.  Cells that disagree write **no**
  datum, and the script prints why.
- **Decision (A2, read time):** `ChartArchive::open` reuses the centre tile `probe_centre` already
  fetches, decodes it with `mlt.rs` and takes the first `M_SDAT` feature's `INFORM` (statement) and
  `VERDAT` (raw code) when the metadata states none → provenance `tile`.
- **Decision (A3, inheritance + conflict):** `ChartStore::resolved_info` opens up to four overlapping
  installed archives (declared header bounds intersect, ranked by usage-band distance then `cscl`
  distance, opened **outside** the reader LRU so a datum lookup never promotes/evicts tile handles),
  compares datums on a normalised key (case, parentheses, whitespace) and answers `inferred` with the
  source ids.  Neighbours that disagree set `datum_conflict` and are named in the notice — the value
  is never presented as the only candidate.
- **Decision (Tier B scaffolding):** `V020__chart_archive_notes.sql` creates `chart_archive_notes`
  keyed by `archive_id`, empty by default (no seeded row, no default datum), with
  `chart_inventory::read_archive_note` as the read contract; the editing surface is deliberately not
  wired yet, and the table is consulted only after `inferred`.
- **Decision (honesty + fingerprint):** the status bar and the Route Check note show a warning tint
  and the `datum_notice` tooltip whenever the cell did not report the datum (`datumLabel`,
  `.app__statusbar__stat--alert`, `isDatumProvenanceNote`, `.route-check__datum-note`); the datum note
  The scan reads the **resolved** datum (`ChartScanInput.datum`, never `TileSource::info()`), keeps the
  `chart-datum-unrecorded` code but re-words it per tier (`inferred` / `operator-stated` /
  `overlapping charts disagree`) and records `datum` / `datum_provenance` / `datum_conflict` metrics.
  The chart fingerprint gained a tenth part — `<datum>~<provenance>` through `ChartIdentity` — so a new
  neighbour, a lost neighbour or a changed note marks a stored chart screen stale on its own.
- **Decision (leg label):** `voyage-leg-label` rotates to the leg's **true bearing** again (0…360,
  unclamped, `text-keep-upright: false`) — the orientation the operator asked for after the upright
  clamp — keeping the 1.25 em perpendicular `text-offset` that clears the dashed line and the
  chevron; `uprightBearingDegrees` is gone.
- **Measured:** `pmtiles-metadata.mjs` self-test on a copy of an installed 591 KB archive — metadata
  patched, tile bytes and directory bytes identical, header offsets consistent.

## [2026-12-31] Open Code Review of the voyage/datum work — fixes and the checkpoint

- **Decision:** The review was run with the installed `ocr` (OpenCodeReview) CLI in **delegation
  mode** — `ocr delegate preview` (31 reviewable files) and `ocr delegate rule <files>` for the
  `**/*.{ts,tsx,mjs}`, `**/*.rs` and `**/*.sql` rule groups — with the rules applied by the agent,
  not the CLI's own LLM pass (no provider configured).
- **Rationale:** `ocr review` needs credentials this machine does not carry; the delegation mode is
  the tool's own answer for "host agent reviews the diff against the same rule set", and it names
  the rule groups rather than leaving the criteria implicit.
- **Decision:** `datum_memo` on `ChartStore` (archive id + neighbour id set → A3 outcome) so a
  `status()` no longer re-opens up to four neighbouring archives for the same answer.
- **Rationale:** A3 is the only tier that reads other archives' files, and `status()` runs on every
  chart event; archive ids are content-derived, so an install, a removal or a replaced file misses
  the memo without any invalidation call, and the memo is bounded by the archive count.
- **Alternative rejected:** putting neighbour readers into the open-reader LRU — that is what the
  previous pass removed, because a datum lookup must not promote or evict the handles that serve
  tiles.
- **Decision:** `voyageOverlay.ts` carries a `disposed` flag (checked by the async sprite
  registration, by `refresh()` / `setFocus()` and inside the coalesced view frame) and cancels the
  pending frame with `cancelAnimationFrame` or `clearTimeout` depending on which scheduler ran.
- **Rationale:** the SVG raster promise can settle after `dispose()`; calling `addImage` on a removed
  map throws, and the fallback timer's handle is not an rAF id.
- **Decision:** the pipeline's metadata patch writes `<path>.patching` and renames it over the
  archive (atomic on the same volume), and its self-test removes the temp directory it created.
- **Rationale:** a crash mid-write previously left a half-patched archive at the final name.
- **Decision:** `memory-bank/decisionLog.md` was normalised to uniform LF; the other eight `w/mixed`
  files in the tree were left alone.
- **Rationale:** `core.autocrlf=true` (global, no `.gitattributes`) makes git store LF in the index
  either way, so a mixed working copy only muddies diffs — but rewriting files this change never
  touched would put unrelated churn in the commit.
- **Alternative rejected:** adding a `.gitattributes` to pin `text=auto` — a repo-wide policy change
  that would renormalise on other machines and is not what this task asked for.
- **Verification:** `npx tsc --noEmit` 0 · `npm run check:settings` OK · `npm run build` OK ·
  `cargo check --all-targets` 0 warnings · `cargo test --lib` 395 passed / 0 failed / 2 ignored ·
  `git diff --check` clean · `check:voyage` 1764 · other `check:*` OK · `pmtiles-metadata.mjs`
  self-test OK. Not run: `npm run tauri:dev` (open-water zoom), `npm run tauri build`, an A1 S-57 /
  GDAL conversion, the Tier B editor, and `ocr review` itself.

