# Project Progress: Tauri Master Template

## What Works
- [x] Base Tauri v2 + React + TypeScript scaffolding initialized.
- [x] Cline automated engineering rules configured in `.cline/rules/`.
- [x] Consolidated master mistakes and lessons log established.
- [x] **Guardrail codified — Native Tauri Execution Only** (`MASTER_GUARDRAILS.md` Rule 6,
      `.cline/rules/tauri-standards.md` Rule 6, `.cline/rules/native-tauri-execution.md`): no
      external browser executables are ever searched for, referenced, or launched; rendering is
      bound to WebView2/WebKit; window creation, IPC, and asset handling run exclusively through
      Tauri's `WebviewWindow` API and the Rust backend; multi-window surfaces are runtime-spawned
      (never `app.windows`), with verification through `tauri dev` / `tauri build` only.
- [x] **Guardrail codified — Persistent Diagnostic Logging** (`MASTER_GUARDRAILS.md` Rule 8,
      `.cline/rules/tauri-standards.md` Rule 8, `.cline/rules/diagnostic-logging.md`): one logging
      subsystem to one destination (the OS application log directory, `LogDir` + `UseLocal`), the
      front end writes through the guarded bridge in `src/logging.ts` only, no failing `Result` is
      swallowed, every unhandled fault (React render, `window.onerror`, unhandled rejection, failed
      mount, Rust panic) has a route into the file, and the product ships the support surface that
      lets an operator send it.
- [x] **Independent native Settings window** (`src-tauri/src/settings_window.rs`): spawned on
      demand by `open_settings_window` via `WebviewWindowBuilder`, 800×600 (min 660×460), centred,
      decorated, shadowed, own taskbar entry, **no parent**, native chrome themed from the
      persisted record. Idempotent re-focus + `settings:nav` re-target; `PENDING_TAB` absorbs the
      deep-link race; `close_settings_window` closes it idempotently.
- [x] **Single-entry two-window routing** (`src/main.tsx`): the window label (`settings`) and the
      `?view=settings` URL marker both select `SettingsWindow`, with `#settings` accepted for
      plain-browser preview. `base: "./"` keeps packaged asset URLs relative.
- [x] **Rust-owned persistence** (`src-tauri/src/settings.rs`): `AppSettings` in
      `<app data dir>/settings.json`, i64 `updated_epoch_secs`, range/identifier validation, and
      `apply_settings` broadcasting `settings:changed` so the dashboard cannot drift.
- [x] **Resilience layer**: guarded `safeInvoke` / `safeListen` (`src/ipc.ts`), labelled
      `ErrorBoundary`, append-only `#runtime-fault-overlay`, `#root` mount guard, amber offline
      banner when the Tauri bridge is absent.
- [x] Theme tokens (`src/App.css`) with a `[data-theme="light"]` override set and a theme-aware
      inline first-paint palette in `index.html`.
- [x] **Guardrail codified — Unified UI Component Standard** (`MASTER_GUARDRAILS.md` Rule 7,
      `.cline/rules/tauri-standards.md` Rule 7, `.cline/rules/ui-standards.md`): a curated
      component set in `src/components/ui/` and one centralized token sheet in
      `src/styles/theme.css` are the only legitimate sources of UI; no ad-hoc styling, no
      external component library, no off-palette colours, no mismatched radii.
- [x] **Centralized maritime token sheet** (`src/styles/theme.css`): canvases (`#0f172a`
      background, `#1e293b` cards, `#0b1220` wells, `#273549` raised), clean borders
      (`#334155` / `#475569` strong), operational blues (`#0284c7` fill, `#38bdf8` accent text,
      `#04121f` ink), status hues (`#f87171` danger, `#fbbf24` warning, `#2dd4bf` seafoam
      success — **the old neon `--ok` `#2fcf7a` is gone**), radius/spacing/elevation/motion
      scales, the type scale, and a light theme that remaps the same token names. Base layer
      (box-sizing, body, headings, code, `:focus-visible`, selection) lives here too, and it is
      the only file in the repo that contains a raw style literal.
- [x] **Watermelon UI component base** (`src/components/ui/`): `Button` (primary / secondary /
      ghost / icon, sm·md·lg, radius md·lg, `active`, `block`, `align`), `Input` (label / hint /
      invalid / sizes / mono), `Toggle` (switch with title + description), `RadioGroup`,
      `Card` (+ `CardHeader` / `CardBody` / `CardFooter`, variants surface·sunken·raised·plain·
      danger), `Badge` (neutral·info·success·warning·danger, pill, uppercase), `Modal` (Escape +
      backdrop dismissal, focus handoff, in-tree rendering so `#root` is never touched), `Toast`
      (+ `ToastRegion`, `useToasts` with owned auto-dismiss timers and a 3-item cap), `cx`, and
      the `ui-*` layout/typography primitives — all styled from tokens in `ui.css` and exported
      through `index.ts`.
- [x] **Styled views refactored onto the component set**: `App.tsx` (hero `Card` + `Badge` stack
      chips + primary `Button` + inline `Toast` notices + `ToastRegion`), `MainHeader.tsx`
      (`Button` icon variants), `SettingsModal.tsx` (ghost-`Button` tab rail, `CardHeader` pane
      heads, `ui-hint` / `ui-defrow` text, and — after Phase E — the standalone `Switch` theme
      control plus `ToggleList` groups), `SettingsWindow.tsx` (`Card` body + footer, `Badge`
      persistence status, `Button` actions, inline `Toast` notices), `ErrorBoundary.tsx` (danger
      `Card` + `CardHeader` + `Button`). Zero raw styled controls and zero ad-hoc banner/panel
      classes remain.
- [x] **Switch variants ("Switch 10" / "Switch 12")**: `Switch.tsx` (new) holds `SwitchControl`
      — the hidden `role="switch"` checkbox + track + thumb, with no labelling element — composed
      by `Switch` (own `<label>`; accent-gradient track, glide-animated thumb, crossfading
      `onIcon`/`offIcon` glyphs and an accent halo) and by `Toggle` (a list row). `ToggleList`
      frames a group of rows with a sunken surface, hairline separators and `role="group"`. The
      Appearance theme picker is the standalone switch (on = light, ☀/☾ glyph, `Badge` readout),
      and the Alerts / Tray groups are stacked lists; the `RadioGroup` is no longer mounted.
      All switch styling lives in one `.ui-switch__*` rule set sourced from tokens.
- [x] **Config-derived identity** (`src/appInfo.ts`): the product name (native window title with a
      `productName` fallback), version, bundle identifier and the declared UI stack are read at
      build time from `tauri.conf.json` + `package.json` — no view hardcodes a product string, and
      no IPC is needed so the values resolve identically in both windows and in a bridge-less
      preview.
- [x] **About pane (Settings → About) rebuilt**: a two-column band at ≈25 % of the window height —
      `About <name>` heading + one-line build/storage summary + Version / Package / Bundle ID on the
      left, the imported `src/assets/offshore-vessels.jpeg` on the right inside a `--radius-lg`
      frame with a `--border` hairline (`object-fit: cover`) — and the build & storage detail
      (Shell, Persistence, Settings file, Runtime, Last saved) in a sunken `Card` below. Stacks to
      one column at ≤720 px.
- [x] **Asset pipeline**: `src/assets/offshore-vessels.jpg` renamed to `offshore-vessels.jpeg` and
      imported through Vite, so a missing/mis-cased file fails `npm run build`; the emitted URL is
      chunk-relative (`new URL("offshore-vessels-<hash>.jpeg", import.meta.url)`) and resolves to
      the same `dist/assets/` the dev server and the packaged asset protocol serve. Rule 5 extended
      to `src/assets/` + bundler imports.
- [x] **Stylesheet structure repaired and a structural gate added**: three unterminated blocks in
      `ui.css` (`.ui-defrow__value`, `.ui-toast-region`, `.ui-badge--success`) had nested every
      following rule, so the built bundle emitted mis-scoped selectors
      (`.ui-defrow__value .ui-btn{…}`, `.ui-toast-region .ui-badge{…}`) — buttons, inputs, badges,
      modals and toasts were only styled inside those ancestors. Rules are flat again
      (19.21 kB → 17.73 kB, zero descendant-scoped component selectors), and the check that catches
      it — brace balance + "no rule nested inside a rule" + built-bundle selector-shape audit — is
      recorded in `memory-bank/mistakes.md` §11.

## What's Left to Build
- [ ] Tray module (persisted preferences exist; the icon, close-to-tray and the OS login entry do
      not).
- [ ] Notifications / alert delivery behind the `alerts` tab switches.
- [ ] Rust backend file-handling helper structure (`src-tauri/`, Rule 1).
- [ ] Interactive smoke test through Tauri itself — `npm run tauri dev`, watching the `[settings]`
      debug trace for `window built` / `re-focusing existing window` / `close requested (not
      prevented)` (see `activeContext.md`).
- [ ] **Visual confirmation of the Watermelon UI base in the native webview** — the static gates
      (tsc / vite build / cargo check) prove the component set compiles and bundles, but nobody has
      yet *seen* the "Switch 10" theme control and its ☀/☾ crossfade, the "Switch 12" stacked lists,
      the `Badge` chips or the corner `ToastRegion` inside WebView2. Needs the same `npm run tauri
      dev` pass — and it is the first real check that the repaired (previously mis-scoped) CSS lands
      on buttons, inputs, badges, the modal and toasts.
- [ ] `Input`, `Modal` and `RadioGroup` are shipped but no view mounts them (the template has no
      free-text field, no in-window dialog — Settings is a native window — and the theme picker is
      now a switch). They are the approved way to add each, documented in
      `.cline/rules/ui-standards.md`; a downstream view should give them their first real exercise.
- [ ] Re-check every other authored stylesheet for the §11 nesting class of defect if any file is
      ever grown by line-numbered edits again — `theme.css`, `ui.css` and `App.css` are clean as of
      the switch-variant change, but the check is cheap and the failure mode is silent.

## Verified Gates (2026-09-25, About pane / config-derived identity)
- `npx tsc --noEmit` → **EXIT 0**; `npm run build` → **EXIT 0**, **52** modules,
  `dist/assets/offshore-vessels-Dw1F09V2.jpeg` (219.79 kB) emitted next to the hashed
  `index-*.css` (18.29 kB) and `index-*.js` (260.43 kB); `dist/index.html` still references
  **relative** `./assets/...` URLs; `cargo check --quiet` → **EXIT 0**.
- **Asset resolution (webview + native):** the bundle references the image as
  `new URL("offshore-vessels-Dw1F09V2.jpeg", import.meta.url).href`; resolving that against the
  packaged chunk URL gives `http://tauri.localhost/assets/offshore-vessels-Dw1F09V2.jpeg`
  (Windows WebView2) and `tauri://localhost/assets/offshore-vessels-Dw1F09V2.jpeg` (WebKit), and
  that file exists at `dist/assets/` — i.e. the path the asset protocol serves. In dev the module
  URL is served from `src/assets/`. The bundle contains **zero** absolute `/assets/` references.
- **Configuration inlining:** `Tauri Master Template` (window title), `tauri-master-template`
  (product/package name), `com.adula.tauri-master-template` (bundle identifier), `0.1.0`
  (version) and the dependency lines used to compose `Shell` are all present in the emitted
  bundle. Image source: valid JPEG (`FF D8 FF E0`), 1107×617, 1.79 aspect.
- **CSS audit:** `.about__split` / `.about__detail` / `.about__visual` / `.about__image` /
  `.about__rows` emitted, `min-height:25vh` present, the media frame uses
  `border-radius:var(--radius-lg)` + `1px solid var(--border)`, zero raw colour literals in the
  About rules, and the structure validator reports `theme.css`, `ui.css` and `App.css` clean.
- Not yet run: the interactive `tauri dev` pass that renders the About band (see
  `activeContext.md`); the packaged-asset evidence above is static (existence + URL shape + path
  mapping), not a painted frame.

## Verified Gates (2026-09-25, switch variants + stylesheet structure repair)
- `npx tsc --noEmit` → **EXIT 0**; `npm run build` → **EXIT 0**, **48** modules,
  `dist/assets/index-*.css` **17.73 kB** + `index-*.js` 257.85 kB, `dist/index.html` still
  referencing **relative** `./assets/...` URLs; `cargo check --quiet` → **EXIT 0**.
- Structure validator over all three authored sheets (`theme.css`, `ui.css`, `App.css`): no rule
  nested inside another rule, no dangling declaration, no selector outside a block, braces balanced,
  the single `@media` body intact. **This is the check that exposed the defect below.**
- Bundle audit (`dist/assets/index-*.css`): **163** rules, **103** distinct `ui-*` classes,
  `.ui-switch__input:checked~.ui-switch__track` present, `.ui-toggle-list` / `.ui-toggle+.ui-toggle`
  present, the stale `.ui-toggle__input` / `__track` / `__thumb` control selectors **absent**, the
  on-state gradient confirmed token-only
  (`linear-gradient(135deg, var(--accent), var(--accent-hover))`), **zero** descendant-scoped
  component selectors, **zero** raw colour literals outside `theme.css`, **zero** unresolved `var()`
  references.
- **Defect repaired (and the previous gate block corrected):** three unterminated blocks in
  `ui.css` had nested every following rule, so the previous revision's bundle was emitting
  `.ui-defrow__value .ui-btn{…}`, `.ui-toast-region .ui-badge{…}` etc. The earlier block's
  "98 distinct `ui-*` selectors" was inflated by those mis-scoped selectors and is superseded by
  this block's numbers. Sheet size fell 19.21 kB → 17.73 kB once the bogus prefixes were gone.
  Guardrail: `memory-bank/mistakes.md` §11 + the Rule 7 structure check.
- Not yet run: the interactive `tauri dev` visual pass (the first real confirmation that the
  previously mis-scoped rules — buttons, inputs, badges, modal, toasts — now land correctly).

## Verified Gates (2026-09-25, Watermelon UI system / Rule 7)
- `npx tsc --noEmit` → **EXIT 0** (zero type errors across the new component set, the refactored
  views and the `App.css` → `theme.css` split).
- `npm run build` → **EXIT 0**, 47 modules, `dist/assets/index-*.css` 17.78 kB +
  `index-*.js` 257.54 kB; `dist/index.html` still references **relative** `./assets/...` URLs.
- `cargo check --quiet` → **EXIT 0** (backend untouched by this change, so this also re-confirms
  `tauri.conf.json` / capability validity).
- Built-stylesheet sweep (`dist/assets/index-*.css`): **zero** legacy selectors
  (`.btn`, `.icon-btn`, `.notice-banner`, `.error-banner`, `.topbar`, `.toggle-row`,
  `.settings-tab`, `.settings-pane`, `.crash-card`, `.crash-stack`, `--ok`), **zero** neon greens,
  all required maritime values present (`#0f172a`, `#1e293b`, `#334155`, `#0284c7`, `#38bdf8`,
  `--radius-md:8px`, `--radius-lg:12px`, `[data-theme=light]`), and **98** distinct `ui-*`
  selectors emitted.
- Source sweep: no `className="…"` reference to any removed class remains in `src/`.
- Not yet run: the interactive `tauri dev` visual pass over the new components (see
  `activeContext.md`).

## Verified Gates (2026-09-25, after the two-window alignment)
- `npx tsc --noEmit` → **EXIT 0**.
- `npm run build` → **EXIT 0**, 35 modules, `dist/assets/index-*.css` (6.46 kB) +
  `index-*.js` (252.91 kB); `dist/index.html` references **relative** `./assets/...` URLs.
- `cargo check --quiet` → **EXIT 0**, zero warnings (this also means `tauri-build` validated
  `tauri.conf.json` and `capabilities/default.json`).
- `cargo build --quiet` → **EXIT 0** in 26.8 s, zero warnings, 13 MB debug binary linked.
- Contract cross-check: `SETTINGS_WINDOW` / `SETTINGS_VIEW_URL` / `NAV_EVENT` / `SETTINGS_EVENT` /
  `TABS` / `MAIN_WINDOW` all agree between Rust and TypeScript; `tauri.conf.json` declares only
  `["main"]` while the capability authorises `["main", "settings"]`.
- Stale-reference sweep (no `settings.html`, `settings-main`, `settings-root`, `isSettingsOpen`,
  `card-bg` outside the comments that document their removal) → clean.
- Not yet run: the interactive `tauri dev` smoke test and the packaged bundle (`tauri build`).

## Verified Gates (2026-09-25, Persistent Diagnostic Logging / Rule 8)
- `npx tsc --noEmit` → **EXIT 0** (the new `src/logging.ts`, `src/diagnostics.ts` and the reworked
  `ErrorBoundary` / `SettingsModal` / `main.tsx` type-check clean under `strict` + `noUnusedLocals`).
  Two real defects were caught here and fixed: `context` is a reserved member of React's `Component`
  (the crash-card getter is now `faultContext`), and `composeDiagnosticsText` needed an explicit
  `context ?? ""` before `.map(…)`.
- `npm run build` → **EXIT 0**, 55 modules, `dist/assets/index-*.js` 267.47 kB +
  `index-*.css` 18.32 kB (+ the 219.79 kB `offshore-vessels.jpeg`); `dist/index.html` still
  references **relative** `./assets/...` URLs.
- `cargo check` → **EXIT 0**, **zero** warnings (so `tauri-build` re-validated `tauri.conf.json` and
  the capability now carrying `"log:default"`; `tauri-plugin-log` 2.9.2 pulled in `fern` + `time`).
  Two compile-time surprises were resolved from the compiler, not the docs: `Builder::level` converts
  from `log::LevelFilter` (not the crate's `LogLevel`) and `max_file_size` takes `u128`.
- Bundle audit (`dist/assets/index-*.js`): `plugin:log|log` **present** — proof the guarded wrapper
  really routes through the official binding — and all three diagnostics commands
  (`get_log_info`, `open_log_directory`, `open_diagnostics_mail`) present.
- Built-stylesheet audit (`dist/assets/index-*.css`): `.ui-defrow__value{…overflow-wrap:anywhere}`
  emitted, and **exactly one** descendant-scoped `.ui-` selector
  (`.ui-toast-region .ui-toast`, the documented container→child pair) — no accidental nesting.
- Stylesheet structure check: `theme.css`, `ui.css` and `App.css` all brace-balanced, no negative
  depth, no rule nested inside another rule (the sole `@media` body in `App.css` is intact).
- Capability delta: `"log:default"` added; **no** `opener:allow-open-url` and **no** URL scope, since
  both OS actions go through the opener plugin's Rust API.
- **`cargo build` (the final bin link) returned EXIT 101 with exactly one diagnostic — an
  environmental one, not a code one:** `error: failed to remove file …target\debug\tauri-master-template.exe`,
  with the exe reporting `EBUSY` on open-for-write. A compiled instance of this template was running
  for the whole session (`tauri-master-template` PID 1928, started 09:06:54, i.e. **before** this
  change landed), and Windows will not let the linker replace the image file of a live process.
  `cargo build --lib` returned **EXIT 0 / zero warnings**, which is where all of this change lives.
  Close the running window before the next `cargo build` / `tauri dev`.
- Rule 8 source sweeps: `@tauri-apps/plugin-log` is imported in **exactly one** file
  (`src/logging.ts`); no file outside `src/ipc.ts` imports `@tauri-apps/api/core` or `/event`; the
  guarded bridge (`logError` / `logWarn` / `logInfo` / `logDebug`) is used from
  `ErrorBoundary.tsx`, `main.tsx` and `logging.ts` itself.
- Not yet run: the interactive `tauri dev` pass — the static gates prove the wiring, not the file.
  The two things only it can show are (a) a real `tauri-master-template.log` at the path Settings →
  Help prints, with the startup line at the top, and (b) the mail client / file manager opening on
  the right targets.

## What Works — Embedded Documentation, File Ops and Dynamic Ports (2026-09-25)
- [x] **Embedded Docusaurus subsystem** (`docs-site/`): Docusaurus 3.10 with two documentation paths
      (User Help / Technical) as two `autogenerated` sidebars over one docs instance, a custom React
      landing page, and a maritime token mirror whose parity is enforced by a build gate.
- [x] **Offline packaging** (`WebviewUrl::App("docs/")` → `dist/docs/**` → embedded assets): no
      server, no CDN, no analytics, no external fonts. The trailing `/` keeps the pathname at the
      route Docusaurus's router expects.
- [x] **Documentation window** (`src-tauri/src/docs_window.rs`, `src/docsWindow.ts`, header 📚):
      runtime-spawned, themed from the persisted record, re-focusing and re-targeting an open window
      through Tauri's own `navigate` API; capability window list now `main`, `settings`, `docs`.
- [x] **Centralized disk surface** (`src-tauri/src/file_ops.rs` + `src/fileOps.ts`): path composition
      and validation in Rust, native folder picker via the dialog plugin's Rust API, `create` refusing
      an existing target, cancellation distinct from failure, and **no** new capability permission.
- [x] **Diagnostics export** (Settings → Help → *Export report to file…*): the first real consumer of
      the disk surface, naming the file after the newest record's epoch stamp (Rule 3).
- [x] **Dynamic port binding** (Rule 9): `scripts/dev-port.mjs` allocates (preferred-first across
      `127.0.0.1` and `::1`, then an OS-assigned ephemeral port), `scripts/tauri-dev.mjs` injects the
      result into Vite (`TMT_DEV_PORT`) and Tauri (`--config` overlay pinning `build.devUrl`), and
      `vite.config.ts` binds it with `strictPort` only when the launcher supplied it.
- [x] **Port evidence in the product** (`src-tauri/src/local_host.rs`): `get_runtime_origin` reads the
      live webview URL (Settings → Help → *Runtime origin*), and a development build records a
      start-up probe of the configured dev URL.

- [x] **Guardrail codified — Agent Skills Standard** (`MASTER_GUARDRAILS.md` Rule 10,
      `.cline/rules/tauri-standards.md` Rule 10, `.cline/rules/agent-skills.md`): reusable agent
      procedure lives in `.agent/skills/<skill-name>/SKILL.md` in the portable Agent Skills format,
      and activation is **explicit** — a skill that is not in the activation table is not part of
      the workflow.
- [x] **Three Agent Skills shipped** (`.agent/skills/`, adapted from `davidondrej/skills` and
      re-bound to this template's gates): `goal-loop` (stop conditions expressed as the real gates),
      `setup-help` (*Current step* / `----` / *Still remaining*, with multi-session state persisted
      to `memory-bank/setup-state.md`), `decision-critic` (confidence ratings plus entries appended
      to `memory-bank/decisionLog.md` in that file's existing format).
- [x] **Documentation probe page** (`docs-site/docs/user-help/verification.md`): a dropped-in
      Markdown page that appears through the autogenerated sidebar and proves the
      Markdown → Docusaurus → `public/docs` → `dist/docs` → binary chain end to end.

## Verified Gates (2026-09-25, Documentation / File Ops / Dynamic Ports)
- `npx tsc --noEmit` → **EXIT 0** (new `src/fileOps.ts`, `src/docsWindow.ts`, `src/localHost.ts`,
  `safeInvokeDetailed` in `src/ipc.ts`, `Attempt` in `src/types.ts`, the reworked `diagnostics.ts`,
  `App.tsx`, `MainHeader.tsx` and the Help pane all clean under `strict` + `noUnusedLocals`).
- `npm run check:tokens` → **EXIT 0**: `Token parity OK — 82 declarations across 2 token block(s)
  match.` (dark `:root` + light remap; the first run correctly failed on the application's base-layer
  blocks and the script was narrowed to the *token* blocks, which is the palette contract).
- `npm run build` → **EXIT 0**: parity gate → `docusaurus build` (`[SUCCESS] Generated static files
  in "build"` with `onBrokenLinks: 'throw'`) → `[docs] bundled 38 file(s), 0.85 MB → public/docs` →
  `tsc` → Vite (58 modules, `dist/assets/index-*.js` 271.14 kB + `index-*.css` 18.32 kB +
  `offshore-vessels-*.jpeg` 219.79 kB), `dist/index.html` still relative.
- `cargo check` → **EXIT 0**, **zero warnings**, with `tauri-plugin-dialog 2.7.3` compiled
  (`tauri-plugin-fs` only arrived as its transitive dependency).
- Docs-bundle audit: `dist/docs/index.html`, `dist/docs/user-help/index.html`,
  `dist/docs/user-help/getting-started/index.html`,
  `dist/docs/technical/guides/dynamic-port-binding/index.html` and `dist/docs/img/logo.svg` all exist;
  the HTML references **absolute** `/docs/assets/...` URLs (`/docs/img/favicon.svg`,
  `/docs/assets/css/styles.913ee44d.css`, `/docs/assets/js/runtime~main.*.js`), which is the namespace
  the packaged asset protocol resolves.
- Dev-mode resolution: an HTTP GET against the Vite dev server returned **200** for `/docs/`,
  `/docs/user-help/` and a docs asset — so the docs window resolves through the dev server too (Vite's
  public middleware serves the directory index).
- Registry/bundle audit: the shipped chunk carries every command a mounted view calls
  (`save_text_file`, `pick_directory`, `open_docs_window`, `get_runtime_origin`, plus the existing
  `get_settings`, `open_diagnostics_mail`). Wrappers with no caller yet are tree-shaken by design.
- Port tooling, measured: `isPortFree(1499)` → `true`; `writeDevConfig(…, 1499)` →
  `{"build":{"devUrl":"http://localhost:1499"}}`; `TMT_DEV_PORT=1499 npm run dev` ran the `predev`
  docs check (`bundle is up to date`) and Vite bound **1499** (`http://localhost:1499/` → 200,
  `/docs/` → 200); after the server was killed the port was free again. `ephemeralPort()` returned
  65230. The IPv6 gap was found here and fixed (see `mistakes.md` §13): a dev server was serving
  `localhost:1420` while `127.0.0.1:1420` refused.
- Capability delta for this pass: **one entry** — `docs` added to the window list. No `dialog:*`, no
  `fs:*`, no `opener:allow-open-*`.
- Not yet run: the interactive `npm run tauri:dev` pass (docs window, native folder picker, two
  coexisting sessions), and `npm run tauri build` for the packaged embedded-asset regression.
  **Superseded by the 2026-09-26 gates below for the packaged half; the interactive dev pass is
  still outstanding.**

## Verified Gates (2026-09-26, Agent Skills / Documentation Probe / Packaged Build)
- `npx tsc --noEmit` → **EXIT 0** — no TypeScript surface changed (the skills are Markdown).
- `npm run check:tokens` → **EXIT 0**: `Token parity OK — 82 declarations across 2 token block(s) match.`
- `npm run build` → **EXIT 0**: token-parity gate → `docusaurus build` → bundle copy → `tsc` → Vite
  (58 modules; `dist/assets/index-*.js` 271.14 kB + `index-*.css` 18.32 kB +
  `offshore-vessels-*.jpeg` 219.79 kB; `dist/index.html` 1.47 kB).
- **Documentation probe, end to end (static evidence).** A dropped-in Markdown page
  (`docs-site/docs/user-help/verification.md`) reached every stage of the chain at an identical
  byte count — **17,516 bytes** at `docs-site/build/user-help/verification/index.html`,
  `public/docs/user-help/verification/index.html` and `dist/docs/user-help/verification/index.html`.
  The `autogenerated` sidebar picked it up with **no** `sidebars.ts` edit, and `onBrokenLinks:
  'throw'` accepted the new link added from `docs-site/docs/user-help/index.md` — which also proves
  that every link in the bundle resolves.
- `npm run tauri build` → **EXIT 0**. Artifacts: `src-tauri/target/release/tauri-master-template.exe`
  **5.22 MB** (the front end, `dist/docs/**` included, is embedded in this binary),
  `bundle/msi/tauri-master-template_0.1.0_x64_en-US.msi` **2.74 MB** and
  `bundle/nsis/tauri-master-template_0.1.0_x64-setup.exe` **2.01 MB**.
- **Packaged smoke test (the strongest available evidence).** The release binary was launched from
  `target/release`: it started, opened its main window (`Tauri Master Template`) and exited cleanly.
  Its records landed in `%LOCALAPPDATA%\com.adula.tauri-master-template\logs\tauri-master-template.log`
  (Rule 8) — the start-up line (`tauri-master-template 0.1.0 starting - settings: … | logs: …`)
  followed by `dashboard window booted — http://tauri.localhost/`. The **asset-protocol origin** in
  that record is the proof that the packaged build served the embedded front end itself: no dev
  server was running and the development-only `dev server reachable at …` probe is absent.
- **Skill format cross-check.** Folder name matches frontmatter `name` for all three skills
  (`goal-loop`, `setup-help`, `decision-critic`); every skill folder appears in the activation table
  in `.cline/rules/agent-skills.md` and vice versa. `description` values containing `: ` are
  single-quoted, per the strict-YAML requirement recorded in `mistakes.md` §14.
- **Capability delta for this pass: none.** No new dependency, no new permission, no new window, no
  new command — Rule 10's Restriction 5 (a skill is Markdown) holds.
- **Not verifiable from a terminal: that the packaged documentation window *paints* the new page.**
  The build exit status, the embedded bundle, the page's presence at every stage and the packaged
  app's boot record are all checked above; a rendered window cannot be asserted from a shell, and
  Rule 6 forbids substituting an external browser for that evidence. Earlier sessions did record
  `docs: window opened at docs/user-help/ (label docs)` followed by a docs-window boot at that
  route, so the window-opening path itself is proven — the remaining step is visual.

### Operator step still outstanding (interactive)
- Launch the packaged binary (or `npm run tauri:dev`), open the documentation window (📖), and
  confirm **User Help → Verifying the bundled documentation** renders and its links resolve.
- In the same pass: Settings → Help diagnostics card (log folder, one log file, non-zero size) and
  the Settings / dashboard window smoke test from the 2026-09-25 list.


