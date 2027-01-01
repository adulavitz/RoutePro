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



## What Works — Rust Backend Utilities (2026-12-06, Port Phase 2)
- [x] **Rust-owned SQLite (Rule 11 implemented)** (`src-tauri/src/db.rs`): one connection behind a
      `Mutex`; `configure()` sets `foreign_keys = ON` (per connection — a migration file cannot),
      `busy_timeout 5 s`, `journal_mode = WAL`, `synchronous = NORMAL`; the migration runner creates
      `schema_migrations`, refuses a non-contiguous registry, refuses a database from a **newer**
      build, applies one `BEGIN IMMEDIATE` per version and stamps `user_version` inside the same
      transaction. `rusqlite` with `bundled` (no system library, no DLL to ship).
- [x] **Frozen V001 placeholder** (`src-tauri/migrations/V001__initial_schema.sql`): one generic
      `example_records` table (`created_at INTEGER DEFAULT (unixepoch())`, Rule 3) plus its index. The
      audit ledger is created by the runner, so no migration file declares it. A fork replaces the
      placeholder in V002, never by editing V001.
- [x] **`get_storage_info`** registered: database path, data root, schema version, row count and file
      bytes — all measured, never assumed.
- [x] **PDF classification** (`src-tauri/src/pdf_classify.rs` -> `classify_pdf`): text-based /
      scanned / image-based / mixed, per-page `scan_pages` map, OCR recommendation and reader-facing
      notices. `pdf-inspector` with `default-features = false` (no PDFium, no ONNX, no downloader).
- [x] **QR encoder** (`src-tauri/src/qr.rs` -> `render_qr`, `src/qr.ts`): dependency-free byte-mode
      encoder, ECC level M, versions 1–4 (62 bytes), returning one SVG path. Every symbol is read
      back by an independently written reader in the tests.
- [x] **Exact unit + fluid math** (`src-tauri/src/units.rs`): one base unit per family so a conversion
      is reversible, derived litre/barrel constants, and a density that cannot describe a liquid is
      refused rather than rounded into a zero.
- [x] **`lan_address()`** (`src-tauri/src/local_host.rs`): the machine's routable IPv4 via the routing
      table — no dependency, no packet sent, `None` when there is no route.
- [x] **File-ops parity** (`src-tauri/src/file_ops.rs`, `src/fileOps.ts`): `ensure_directory`
      (idempotent precondition; the deliberate counterpart to the refusing `create_folder`),
      `pick_file`, `pub(crate) safe_relative_path` (the lexical half of a containment check), plus the
      `Scratch` test harness. Create-is-not-save semantics preserved.
- [x] **38 Rust unit tests** (`cargo test --lib`): migration apply / idempotency / newer-schema
      refusal / foreign-key enforcement / epoch projection / staging sweep / durable write, file-name
      and relative-path validation, PDF classification (text, scanned, non-PDF), the whole QR
      mathematics, and unit-conversion reversibility.

## Verified Gates (2026-12-06, Port Phase 2 — Rust backend utilities)
- `cargo check --all-targets` -> EXIT 0, **zero** warnings and zero errors (the eight `dead_code`
  warnings the first pass raised were resolved: `classify_pdf` makes the classifier reachable, and
  `units.rs` carries one documented module-level `#![allow(dead_code)]`).
- `cargo test --lib` -> **38 passed, 0 failed**, 0 ignored, in 0.11 s.
- `npx tsc --noEmit` -> EXIT 0.
- `npm run build` -> EXIT 0; token parity OK (82 declarations); docs `[SUCCESS]`, 40 files / 0.88 MB
  into `public/docs`; Vite 58 modules -> `index-nucmIZMX.css` 18.32 kB, `index-BmaUb3jw.js` 271.14 kB.
- `npm run tauri:dev` — **first launch** (no database file present): the log records
  `db: ...\tauri-master-template.db ready (journal_mode=wal)`, then
  `db: applied V001__initial_schema.sql (schema version 1)`, then
  `db: schema version 1 at ...\tauri-master-template.db | data root: ...\com.adula.tauri-master-template`,
  and the dashboard window boots. `tauri-master-template.db` plus `-shm`/`-wal` sidecars appear.
- `npm run tauri:dev` — **second launch** (after a force-kill, so the WAL was recovered from disk):
  `applied V001__initial_schema.sql` still appears **exactly once** in the log, `schema version 1`
  appears a second time, and the window boots — the migration is a genuine no-op on restart.
- **Not run:** no front-end view consumes `classify_pdf`, `render_qr` or `get_storage_info` yet, so
  the shipped bundle is unchanged (they are typed, exported and registered, and tree-shaken out until
  a view calls them). `units.rs` likewise has no caller yet. Port Phase 3 (UI shell) is untouched.


## What Works — Front-End Shell & Components (2026-12-06, Port Phase 3)
- [x] **UI inventory completed** (`src/components/ui/`, barrel in `index.ts`): `Textarea`,
      `Checkbox` (+ `boxed` tile), `Combobox` (real `role="combobox"` + `aria-activedescendant`),
      `Popover` (in-tree, Escape claimed in the capture phase), `Progress` (native `<progress>`),
      `Spinner` (`role="status"`, reduced-motion stops the spin), `Button.current`
      (`aria-current="page"`), `Input.help`, `Modal.inert` + `sm`/`md`/`lg`, `Badge.glow`. `Badge`
      carries the five status variants only — no domain chip family. `FieldHeader` is internal.
- [x] **Four new tokens, dark and light** (`--glow`, `--shadow-inset-accent`, `--statusbar-height`,
      `--statusbar-pulse-timing`), mirrored into `docs-site/src/css/tokens.css` so a **build gate**
      enforces the palette (90 declarations, 2 token blocks).
- [x] **Settings is five panes, not a modal** (`src/components/settings/`): `tabs.ts` (vocabulary),
      `parts.tsx` (`PaneProps`/`SettingsPatch`/`PaneHead`/`DefRow`), `AppearancePane`, `AlertsPane`,
      `TrayPane`, `SupportPane`, `AboutPane`, barrel. `SettingsWindow.tsx` is the surface only (grouped
      rail + one-line routing table); **`SettingsModal.tsx` is deleted**. Sections:
      appearance · alerts · tray · support · about.
- [x] **`npm run check:settings`** (`scripts/check-settings-parity.mjs`) reads `tabs.ts`, the Rust
      `TABS`/`DEFAULT_TAB`, `SettingsWindow.tsx`'s routing table and the pane barrel, and is first in
      `npm run build`. Tamper-tested: it fails on drift.
- [x] **Status bar + status contract** (`src/status.tsx`, `src/components/AppStatusBar.tsx`): two
      contexts (state for the reader, stable actions for writers), three slots, live region scoped to
      the centre, offline-preview flag and theme stat published from `src/App.tsx`.
- [x] **Shell pieces**: `SlideDownDrawer` (in-flow `0fr → 1fr`, shipped unmounted — no form to host
      yet), `modes.ts` (two-mode skeleton, no icon dependency), `MainHeader` with an `actions` slot.
- [x] **`format.ts` / `ipc.ts`**: `splitList`, `formatEpochDate`, `epochSecsFromDateInput` (the only
      place a date string becomes a timestamp) and `safeDragDrop`.

## Verified Gates (2026-12-06, Port Phase 3 — front-end shell)
- `npx tsc --noEmit` -> EXIT 0 (after fixing one real defect: a helper append in `format.ts` had
  dropped `formatBytes`' closing brace).
- `npm run check:settings` -> "5 sections agree across tabs.ts, settings_window.rs,
  SettingsWindow.tsx and the pane barrel (default: appearance)". Tamper test: `"support"` → `"help"`
  in the Rust array made it fail with the drift printed; restored, it passes.
- `npm run check:tokens` -> EXIT 0 — 90 declarations across 2 token blocks.
- `cargo check --all-targets` -> EXIT 0, zero warnings.
- `npm run build` -> EXIT 0, parity gate first; docs 40 files / 0.88 MB; **76 modules** (was 58);
  stylesheet **18,328 → 26,725 B**, JS **271,143 → 272,752 B**; 0 error markers.
- Bundle grep: every new selector is present in the shipped CSS (`.ui-checkbox` ×24,
  `.ui-popover` ×9, `.ui-combobox` ×8, `.ui-progress` ×9, `.ui-spinner` ×8, `.ui-textarea`,
  `.ui-badge--glow`, `.app__statusbar` ×16, `.slide-down-drawer` ×8, `.settings-window__rail` ×3).
- `npm run tauri:dev` -> boots with `db: schema version 1 at …`, `dev server reachable at
  localhost:1420` and `dashboard window booted`; **zero** ERROR/panic/uncaught records, which is what
  proves `App → StatusProvider → Dashboard → AppStatusBar → MainHeader` rendered rather than being
  caught by the `ErrorBoundary`.

### Operator step still outstanding (interactive)
- Click the gear and confirm the **Settings window** paints: the grouped rail (Appearance / Alerts ·
  Setup: Tray & Startup · Support: Support, About), a pane that scrolls independently, the Saved/
  Defaults badge, and the same panes after switching the theme to Light (the four new tokens are
  remapped there).
- While there: Support → *Copy diagnostics* acknowledges with a toast, and the status bar's dot
  turns teal once the window is in its ready state.

## Verified Gates (2026-12-07, Docs-window routing in dev + header cleanup)
- **Root cause, measured.** `tauri dev` answered `/docs/user-help/` with the application's own
  `index.html` (Vite's SPA fallback, because the public-directory middleware has no directory
  index), so the Documentation window rendered a second dashboard — status 200, no error anywhere.
  Side by side on the same server: `/docs/` → 1,722 B *Tauri Master Template*,
  `/docs/index.html` → 12,036 B *Overview*. The packaged build was always correct: Tauri resolves
  `path` → `path.html` → `path/index.html` (`tauri-2.11.6/src/manager/mod.rs:384`).
- **Fix:** `docsDevRoutes()` in `vite.config.ts` (`apply: "serve"`) rewrites an extension-less
  `/docs/**` request to its `index.html`, or to `docs/404.html` when the route does not exist,
  before Vite's internal middlewares run. The pathname Docusaurus reads is unchanged.
- **Header:** the *Support & diagnostics* icon button is gone (`MainHeader` no longer takes
  `onOpenHelp`); support remains Settings → rail → Support, and the shipped bundle carries no
  `Support & diagnostics` string (grep of `dist/assets/*.js` → 0).
- `npx tsc --noEmit` -> EXIT 0.
- `npm run check:settings` -> "Settings parity OK — 5 sections agree across tabs.ts,
  settings_window.rs, SettingsWindow.tsx and the pane barrel (default: appearance)."
- `npm run check:tokens` -> EXIT 0 — "Token parity OK — 90 declarations across 2 token block(s)".
- `cargo check --all-targets` -> EXIT 0 (dev profile finished in 28.76 s, no warnings).
- `npm run build` -> EXIT 0: parity gate → `docusaurus build` (`[SUCCESS]`, 40 files / 0.88 MB
  bundled into `public/docs`) → `tsc` → Vite **76 modules**, `dist/index.html` 1.47 kB.
- **Dev-server probe (the URL the docs window actually requests), after the fix:**
  `/` → 200 / 1,723 B app · `/docs/` → 200 / 12,036 B *Overview* · `/docs/user-help/` → 200 /
  14,138 B *User Help* · `/docs/technical/` → 200 / 16,281 B *Technical Documentation* ·
  `/docs/user-help/getting-started/` → 200 / 16,687 B · `/docs/does-not-exist/` → 200 / 8,010 B
  (`docs/404.html`, never the app) · `/docs/assets/css/styles.*.css` → 200 / 77,597 B ·
  `/docs/img/logo.svg` → 200 / 970 B.
- **`npm run tauri:dev` (native, Rule 6):** allocated 1420, Vite bound 1420, log shows
  `dev server reachable at localhost:1420` and `dashboard window booted — http://localhost:1420/`,
  with **zero** ERROR/panic/fault records in the session's tail.
- **Session note (measured):** editing `vite.config.ts` mid-session restarts Vite, which re-bound on
  1421 while the running app stayed pinned to 1420 (every request to 1420 then failed). Kill and
  restart `npm run tauri:dev` after a dev-config edit; the probe above was re-run against a clean
  session, which is why the port and the banner agree.
- **Still owed (operator, not automatable):** click 📚 in the dashboard header and confirm the
  documentation window paints the Docusaurus landing page (sidebar switch, second click re-focuses).
  `npm run tauri build` was not re-run; the packaged resolver is unchanged and was read from source.

## Checkpoint (2026-12-07 — Phases 1–3 + docs dev routing + header cleanup)
- **Interactively verified by the operator** (reported in this session): the header carries only
  ☀️/🌙 · 📚 · ⚙️, and 📚 opens the Docusaurus window instead of a second dashboard. Recorded as
  operator-confirmed; the agent's own evidence is the wire-level probe in the section above, because
  a native click cannot be automated here (Rule 6 — no browser harness).
- **Pre-commit audit.** `git status --porcelain -uall` → **73** entries: 39 modified/deleted tracked
  files + 34 untracked files (untracked directories expanded). **No generated path appears**:
  `dist/`, `public/docs/`, `docs-site/build/`, `docs-site/.docusaurus/`, `src-tauri/target/`,
  `node_modules/`, `.dev/`, `*.log` and `*.db` are all covered by `.gitignore` and all are absent
  from the status output.
- **Donor-residue scan** (`vessel|SDS|chemical|IMDG|manifest|lucide|zxing|Sentinel|VCN|hazard|
  marine|maritime|shipyard` over `src/`, `src-tauri/src/`, `scripts/`, `docs-site/`, `package.json`,
  `Cargo.toml`) — **two real leftovers found and removed**:
  `SlideDownDrawer`'s prop doc (*"Phase 1 mounts the SDS ingestion form here"* → *"The form / content
  the drawer hosts"*) and `docs-site/docs/user-help/index.md` (*"a workstation on a vessel or in a
  shipyard"* → *"a workstation that is nowhere near a reliable network"*).
- **Deliberately retained, not leakage:** `src/assets/offshore-vessels.jpeg` (Phase F asset, imported
  by the About pane and referenced by `App.css`), the "maritime" design-DNA wording (Rule 7,
  `Button`, `ErrorBoundary`, `using-the-dashboard.md`), and `Badge`'s comment recording **why** the
  donor's hazard-class variants were not ported.
- **Dependency surfaces clean:** `package.json` carries no `lucide-react`, no `@zxing/library`, no
  chart/map library; `Cargo.toml` carries `tauri-plugin-{opener,dialog,log}`, `rusqlite`, `log`,
  `pdf-inspector` and `lopdf` (dev-only, for the PDF tests).
- Gates re-run **after** those two fixes: `npx tsc --noEmit` → EXIT 0 · `npm run check:settings` →
  "5 sections agree…" · `npm run check:tokens` → 90 declarations · `npm run build` → EXIT 0
  (`[SUCCESS] Generated static files`, 40 files / 0.88 MB bundled, 76 modules, `dist/index.html`
  1.47 kB) · `cargo check --all-targets` → EXIT 0, no warnings (21.32 s) · `cargo test --lib` →
  **38 passed, 0 failed** (the count matches the previously recorded 38 — no test disappeared).
- Not run: `npm run tauri build`. The packaged path is untouched by this pass, so the only packaged
  risk is the one already recorded above (unchanged resolver, unverified bundled asset tree).

## What Works — Optional Shell Skeletons & Generic Form Patterns (2026-12-07)
- [x] **Seven opt-in skeletons in `src/components/`, mounted by nobody.** The dashboard is untouched
      (`src/App.tsx` unchanged), so default startup, the Settings window and the docs window are all
      byte-identical; a fork wires them with one `<AppShell rail={…} aside={…}>` wrapper.
      - `AppShell` — the three-slot flex row, and the `position: relative` the drawer's edge grip
        anchors to (a grip in an unpositioned parent pins to the wrong edge — that is the whole
        reason the wrapper exists).
      - `NavRail` — collapsible sidebar: 56 px icon column, expansion as an **overlay** (the open
        surface leaves the flow, so the canvas never reflows), one button set for both states,
        `aria-current="page"` via `Button.current`, collapse-on-select, native `title` as the
        collapsed tooltip. **No icon dependency**: `icon` is a caller `ReactNode` and the fallback is
        the label's first character.
      - `ContextDrawer` — right-side slide-over: in-flow flex child at width 0, `aria-hidden` **and**
        `visibility: hidden` while closed (the second keeps its controls out of the tab order), edge
        grip as a **sibling** with `aria-expanded`/`aria-controls`, maximise/restore, and a reading
        width that is internal state **released on close** and gated on `open` — the donor's
        "workspace never springs back" defect removed by construction, not by a provider invariant.
      - `FormModal` — the create/edit dialog shape the donor re-implemented four times: a real
        `<form>` (Enter submits), ghost-Cancel/primary-Submit footer, `busy` swapping the submit
        label, **one** danger `Toast`, and the dialog staying open on a refusal.
      - `AuthForm` — identifier + secret, one primary action, and the secret cleared from state on
        submit whichever way the attempt went (a rejected secret must not sit in state).
      - `ProfileAvatar` / `ProfileMenu` — the initials-or-picture disc (`contain`, never `cover`) and
        a `Popover` account menu whose actions are the caller's list.
- [x] **A token-only stylesheet section** (`src/App.css`, ~240 lines): every colour, shadow, radius,
      spacing and type value is a token; the only literals are the structural widths that *define*
      the slots (56/224 px rail, 420/720 px panel, 72 px grip, 12 px grip tab, 24 px divider) — the
      same latitude `.crash-screen__stack` already takes with a `max-height`. No new token, so
      `check:tokens` is untouched. z-order stays inside the existing scale: drawer 500 < grip 600 ≪
      modal 8000 < toast 8500.
- [x] **Rule surfaces updated in the same change**: `MASTER_GUARDRAILS.md` Rule 7 gained the "opt-in
      shell skeletons are not part of the inventory" bullet, `.cline/rules/ui-standards.md` §1 gained
      the new `App.css` class families and **§4d** documents all seven with a wiring snippet, and
      `AGENTS.md`'s "Where things already live" table gained one row. `src/components/ui/index.ts` is
      deliberately **unchanged** — none of this is a `ui/` primitive.

## Verified Gates (2026-12-07, optional shell skeletons)
- `npx tsc --noEmit` → **EXIT 0** (the seven new modules type-check clean under `strict` +
  `noUnusedLocals`).
- `npm run check:settings` → "Settings parity OK — 5 sections agree across tabs.ts,
  settings_window.rs, SettingsWindow.tsx and the pane barrel (default: appearance)."
- `npm run check:tokens` → "Token parity OK — 90 declarations across 2 token block(s) match."
  (unchanged: the new stylesheet section adds no token).
- `npm run build` → **EXIT 0**: parity gate → `docusaurus build` (`[SUCCESS]`, 40 files / 0.88 MB
  into `public/docs`) → `tsc` → Vite **76 modules** — *the same count as before this change*, which
  is the measured proof the skeletons are tree-shaken out and the shipped dashboard is unaffected;
  `dist/assets/index-*.css` **29.53 kB** (was 26.73 kB) and `index-*.js` 272.59 kB;
  `dist/index.html` still 1.47 kB with relative `./assets/...` URLs.
- `cargo check --all-targets` → **EXIT 0**, no warnings (the backend is untouched; this re-validates
  `tauri.conf.json` and the capability).
- `cargo test --lib` → **38 passed**, 0 failed, 0 ignored (the count is unchanged — no test lost).
- **Stylesheet structure audit** (`theme.css`, `ui.css`, `App.css`; the `mistakes.md` §11 check —
  brace balance plus "no rule authored inside another rule", with at-rule and `@keyframes` nesting
  understood): all three **clean**. `App.css` is now 683 lines and its two `@media` bodies are intact.
  *(The first run of the check flagged every legitimate rule inside an `@media` — the validator, not
  the sheet, was wrong; it now tracks at-rule nesting.)*
- **Built-bundle selector audit** (`dist/assets/index-*.css`): all **13** new class names present
  (`.nav-rail`, `.nav-rail__inner--open`, `.nav-rail__divider`, `.nav-rail__toggle`, `.app-shell`,
  `.app-shell__main`, `.context-drawer`, `--open`, `--max`, `.context-grip`, `.avatar__disc`,
  `--image`, `.avatar__image`), and exactly **two** descendant-scoped `.ui-` selectors — the two
  documented container→child pairs (`.ui-toast-region .ui-toast`,
  `.settings-window__rail .ui-btn--active`) — plus the one intentional
  `.nav-rail__inner--open .nav-rail__divider`. No accidental nesting.
- **Dependency / boundary audit:** `package.json` unchanged (no `lucide-react`, no
  `@zxing/library`, no chart/map library); the seven new files import nothing but `react` and
  `./ui` — no `invoke(`, no plugin binding, no SQL, no filesystem call.
- **Not run:** `npm run tauri dev` — the skeletons have no mount to render, so a visual pass has
  nothing to show until a fork (or a future route) mounts them. That is the honest status of a
  skeleton, and it is why `tsc` is the compile proof here rather than a screenshot.

## What Works — Unit Conversion Registry (2026-12-07)
- [x] **One static catalogue of 186 units across sixteen dimensions** (`src-tauri/src/units.rs`):
      volume (23), mass (15), length (18), area (13), pressure (18), affine temperature (4), speed
      (7), volumetric flow (15), mass flow (9), energy (15), power (9), force (10), time (9), angle
      (7), ratio (6) and mass concentration (8). `catalog()` lists them; `find_unit()` resolves a
      spelling; `convert()` remains the conversion.
- [x] **One affine form serves every dimension** — `base = value * factor + offset`, so temperature
      (°C/°F/K/°R) needs no second code path, and an identity request short-circuits on the
      identifier so it cannot round.
- [x] **Exact definitions, derived composites:** psi = lb·g₀/in², hp = 550 ft·lbf/s, PS = 75 kgf·m/s,
      ft³ = 0.3048³, acre = 4840 yd², °F's offset = 273.15 − 32·5/9, angles from `f64::consts::PI` —
      all `const` arithmetic, never typed decimals, so `a -> b` and `a -> base -> b` cannot disagree.
      `PPG_PER_SG = 8.3454` stays the four-decimal field convention beside the exact `lb/gal` row.
- [x] **Alias resolution:** case-insensitive over ids, symbols and plurals, with spaces/underscores/
      hyphens stripped (`fl oz` = `fl_oz` = `floz`, `sq ft` = `sqft`, `µm` = `um`) — and an EXACT
      spelling tried first, so `kN` (force) is not `kn` (speed) and `ML` (megalitre) is not `mL`.
- [x] **A cross-dimension request is refused with both dimensions named.** `%`/`ppm`/`ppb` is its own
      dimensionless family, so `ppm -> mg/L` — true only for a known density — is refused rather
      than answered.
- [x] **`UnitRegistry` / `CustomUnit`:** a per-caller overlay for multiplicative or affine units.
      Registration refuses a blank name, a non-positive or non-finite factor, a non-finite offset,
      and any spelling that already resolves in the overlay or the catalogue. Two registries may
      hold the same name with different factors; the static catalogue never grows at runtime.
- [x] **API gravity** (`api_from_sg` / `sg_from_api`) beside SG and PPG, guarding the mathematical
      floor (`API + 131.5 > 0`, an infinite density) instead of a plausible range.
- [x] **37 tests in `units.rs`** (from 10): every dimension's identity and reversibility over every
      pair, per-dimension exact-factor checks, temperature anchors and round-trips, alias resolution,
      the two case-only pairs, unknown-unit and cross-dimension refusals, non-finite quantities, the
      custom-unit lifecycle (register / convert / affine / shadow / invalid) and the density guards
      extended to API gravity.
- [x] **No new surface outside the module:** no crate, no IPC command, no `src/types.ts` mirror, no
      capability scope, no SQL string. The five pre-existing functions are byte-identical.

## Verified Gates (2026-12-07, unit conversion registry)
- `cargo test --lib` → **65 passed, 0 failed, 0 ignored** (38 → 65; the 37 in `units.rs` are 10
  preserved + 27 new).
- `cargo check --all-targets` → **EXIT 0, zero warnings** (the module-level `#![allow(dead_code)]`
  still covers a surface no view calls yet).
- `npx tsc --noEmit` → **EXIT 0**.
- `npm run check:settings` → "Settings parity OK — 5 sections agree across tabs.ts,
  settings_window.rs, SettingsWindow.tsx and the pane barrel (default: appearance)."
- `npm run check:tokens` → **EXIT 0** — "Token parity OK — 90 declarations across 2 token block(s)".
- `npm run build` → **EXIT 0**: parity gate → `docusaurus build` (`[SUCCESS]`, 40 files / 0.88 MB
  into `public/docs`) → `tsc` → Vite **76 modules** (unchanged — this change touches no front-end
  file), `dist/assets/index-*.css` 29.53 kB, `index-*.js` 272.59 kB, `dist/index.html` 1.47 kB with
  relative `./assets/...` URLs.
- **Catalogue audit (measured, not asserted):** 186 `unit(` rows in the table; the test suite asserts
  the count is inside `180..=220`, that every id is unique, that every factor is positive and finite,
  that every offset is finite, and that **every name of every unit resolves back to that unit** —
  which is the invariant that makes the case-insensitive pass safe.
- **Not run:** `npm run tauri dev` — a pure-arithmetic module has no runtime surface to observe, and
  no view consumes it yet. Named as owed rather than claimed (Rule 8).

## What Works — Unit Converter IPC Surface + Opt-In Modal (2026-12-07)
- [x] **`units.rs` stayed pure.** The five original functions and everything the previous pass added are
      untouched; the module gained three pure helpers and nothing else:
      `Dimension::key()` / `Dimension::from_key()` (a machine key for a stored row, distinct from the
      display label), `Dimension::base_symbol()` (the pivot a custom unit's factor is defined against)
      and `UnitRegistry::dimension_of()` (the decision the converter needs *before* it converts).
- [x] **The wire layer is its own module** (`src-tauri/src/units_api.rs`): `UnitCatalog` /
      `UnitDimension` / `UnitOption`, `UnitConversion`, `DensityReadings`, and four commands —
      `get_unit_catalog`, `convert_unit`, `density_readings`, `register_custom_unit`. `units.rs` keeps
      its "no I/O, no database, no IPC, no logging" header true, so its math is still testable without a
      Tauri runtime.
- [x] **Volume ↔ mass is bridged only at a stated density.** `convert_within` reads both dimensions; the
      same dimension goes through `UnitRegistry::convert`, a volume-and-a-mass pair composes
      `weight_pounds` / `volume_barrels` (no constant retyped, `bridged: true` in the answer), and that
      pair **without** a specific gravity is refused with the sentence that says so. Every other
      cross-dimension request is `units.rs`'s own refusal.
- [x] **Custom units are durable (Rule 11).** `V002__custom_units.sql` (+ its `MIGRATIONS` entry — the
      two-place change) creates `custom_units` with a PRIMARY KEY on the spelling, a `CHECK (factor > 0)`
      and an `INTEGER … unixepoch()` stamp. Registration validates against a **copy** of the overlay,
      persists, then adopts the copy; a stored row that no longer validates (a hand-edited factor, a
      name that now shadows `gal`) is refused **and named** at startup instead of quietly vanishing.
- [x] **One digit policy, in Rust.** `format_quantity` keeps ten significant digits, trims zeros and
      switches to exponent form below 1e-4 / at 1e12 — so `ppb -> ratio` (1e-9) and `eV -> kWh` stay
      readable, and the view never rounds.
- [x] **`src/units.ts`** is the guarded door (Rules 1/2): four wrappers over `safeInvokeDetailed`, each
      returning `failure` so a refusal is rendered rather than swallowed. The record mirrors live in
      `src/types.ts`, snake_case field for field.
- [x] **`src/components/UnitConverterModal.tsx`, unmounted.** `Modal` + `Combobox` / `Input` / `Button` /
      `Card` / `Badge` / `Spinner` / `Toast`, dimension filter, value + from/swap/to, a result with
      **Copy result** feedback (1.8 s, timer cancelled on unmount, clipboard refusal shown), the
      SG → PPG/API bridge, and an inline `aria-expanded` custom-unit form. **Zero** new CSS rule, token,
      icon package or dependency; `src/App.tsx` is untouched, and the shipped bundle carries
      **no** `convert_unit` / `register_custom_unit` / `UnitConverter` string.

## Verified Gates (2026-12-07, unit converter IPC + modal)
- `cargo test --lib` → **77 passed, 0 failed, 0 ignored, 0 filtered** (65 → 77: three in `units.rs`, nine
  in `units_api.rs`), finished in 1.33 s.
- `cargo check --all-targets` → **EXIT 0, zero warnings**, after `cargo clean -p tauri-master-template`
  forced a genuine recompile (8.81 s) — so the clean result is not a cached one.
- `npx tsc --noEmit` → **EXIT 0** (the modal compiles under `strict` + `noUnusedLocals`; every state
  slot is read by the render).
- `npm run check:settings` → "Settings parity OK — 5 sections agree across tabs.ts, settings_window.rs,
  SettingsWindow.tsx and the pane barrel (default: appearance)."
- `npm run check:tokens` → **EXIT 0** — "Token parity OK — 90 declarations across 2 token block(s)";
  unchanged, because this change adds no token.
- `npm run build` → **EXIT 0**: parity gates → `docusaurus build` (`[SUCCESS]`, 40 files / 0.88 MB into
  `public/docs`) → `tsc` → Vite **76 modules**, `dist/assets/index-*.css` **29.53 kB**,
  `index-*.js` **272.59 kB** (byte-identical to the previous gate), `offshore-vessels-*.jpeg` 219.79 kB,
  `dist/index.html` 1.47 kB with relative `./assets/...` URLs.
- **Tree-shaking, measured:** a grep of `dist/assets/index-*.js` for `convert_unit`,
  `register_custom_unit` and `UnitConverter` returns **nothing** (the single `copied` hit belongs to the
  Settings Support pane), so the unmounted converter contributes no shipped byte — only its Rust commands
  are in the binary, registered in `generate_handler!`.
- **The new tests, specifically:** catalog grouping (16 dimensions; the unit total equals
  `catalog().len()`), a custom unit joining its dimension and converting, a same-dimension conversion plus
  an unknown-spelling refusal that names the spelling, an unrelated cross-dimension refusal, the bridge
  (refused without SG; 260 bbl × 42 × 1.25 × 8.3454 lb; reversible; zero SG refused), the density
  readings (water = 8.3454 PPG / API 10; zero and NaN refused), the formatter, a **V002 round-trip**
  through an in-memory `configure()`d + migrated connection (including the PRIMARY KEY and the `CHECK`
  refusing a zero factor), and a stored row shadowing `gal` never entering the overlay. In `units.rs`: the
  key round-trip over all sixteen dimensions, every `base_symbol` resolving to its own dimension at
  factor 1.0 / offset 0.0, and `dimension_of` for catalogue, custom and unknown.
- **Not run — owed (Rule 6/8):** `npm run tauri dev`. The modal is unmounted by design, so the native
  pass has no surface to paint until a fork wires it; the migration and the four commands will first be
  exercised by that fork's run (the log shows the `db:` schema-version line, and the custom-unit load
  line only once a unit exists). `npm run tauri build` was not re-run either.




## What Works — Vessel Record, Splash Gate, Session Skeleton & PDF Report Helper (2026-12-07)
- [x] **The vessel is a record, not a preference** (`src-tauri/migrations/V003__vessel_info.sql` +
      its `MIGRATIONS` entry — the two-place change Rule 11 requires). One row, `CHECK (id = 1)`, a
      `length(trim(name)) > 0` CHECK behind the Rust refusal, every optional column `NOT NULL DEFAULT
      ''` so "not recorded" is the empty string and never a NULL the bridge has to interpret, and
      `updated_epoch_secs INTEGER … unixepoch()` (Rule 3). V001 and V002 untouched.
- [x] **`src-tauri/src/vessel.rs`** owns the record: `VesselInfo` (`Serialize` + `Deserialize`),
      `normalized()` (trim, blank name refused with a sentence, every field bounded and the refusal
      naming the field), `stamped()` (the clock is read in Rust), an `ON CONFLICT(id) DO UPDATE`
      singleton write, and a read-back so `save_vessel_info` answers with the row that is stored.
      `get_vessel_info` returns `Option` — a fresh installation is an absence, not an empty vessel —
      and `save_vessel_info` broadcasts `vessel:changed`.
- [x] **`src/vessel.tsx` is one module**: the guarded door (`loadVesselInfo` / `saveVesselInfo` over
      `safeInvokeDetailed`, failures logged), `VesselProvider`, `useVessel()` (throws outside the
      provider, like `useStatusActions`) and `vesselHeadline()` (the name · IMO · flag line, with an
      unrecorded part left out). It folds `vessel:changed` in, so a save in one window reaches every
      other surface. Record types mirror in `src/types.ts` snake_case field for field.
- [x] **Settings → Vessel is the sixth pane** (Setup group): required name, IMO / call sign / flag /
      port / owner-operator / type, and a `Textarea` for notes — **its first mount in the template**.
      The form adopts the stored record only while it is untouched (a reload cannot erase a keystroke)
      and a refusal keeps the values on screen with Rust's own sentence. A read that **failed** is a
      `danger` Toast with its reason — never "no vessel recorded yet" — and while the read is in flight
      the record row says it is reading. `npm run check:settings` passes across all four surfaces
      (tabs.ts ↔ `settings_window.rs` ↔ `SettingsWindow.tsx` ↔ the pane barrel) at **6 sections**.
- [x] **Portrait & landscape report layout, generated in Rust** (`src-tauri/src/report.rs`, pure: no
      Tauri state, no database, no filesystem, no log). A4 both ways, header (title, subtitle,
      metadata rows) on page one, body paragraphs word-wrapped and paginated, footer text left and
      `Page N of M` right on **every** page, PDF-string escaping, and two named shortcuts (0.5 em
      average glyph width; non-ASCII → `?`) because the template embeds no font.
- [x] **One command writes it** (`src-tauri/src/report_api.rs`): reads the vessel itself and prepends
      its non-empty rows (`Vessel`, `IMO number`, `Call sign`, `Flag`, …), skipping any label the
      caller already supplied; a vessel read that fails is recorded and the report still goes out.
      Writes `<local data dir>/reports/report-<epoch>.pdf`, with `-2`, `-3` … rather than overwriting,
      and answers `{ path, bytes, pages, orientation }`. `src/reports.ts` is the guarded door; **no
      report UI ships**.
- [x] **`SplashScreen.tsx`, unmounted** — `APP_INFO` title/version, the vessel headline when a record
      exists, a status line, a measured `Progress` or an indeterminate `Spinner`, and a **required**
      `onReady`. It times nothing: readiness is the caller's fact.
- [x] **`ProfileLoginModal.tsx`, unmounted** — `AuthForm` while signed out, the signed-in
      `ProfileMenu` chip + a display-name field, `onLogin` / `onLogout` / `onUpdateProfile`, and
      `dismissible={false}` by default while signed out. No role, roster, policy or storage of its own;
      the secret is still cleared by `AuthForm`.
- [x] **Zero new CSS vocabulary beyond one layout section**: `.splash`, `.splash__body`,
      `.splash__vessel` in `App.css`, tokens only, no new token (so `check:tokens` is unchanged at 90).

## Verified Gates (2026-12-07, vessel / splash / session / report helper)
- `cargo test --lib` → **92 passed, 0 failed, 0 ignored** (77 → 92: **6** in `vessel.rs`, **5** in
  `report.rs`, **4** in `report_api.rs`), finished in 0.83 s. One test failed on its first run and
  was a *wrong expectation*, not a defect: the caller's own metadata label is echoed with its own
  casing (`vessel: Caller supplied`), which is the designed behaviour.
- `cargo check --all-targets` → **EXIT 0, zero warnings** (16.63 s — a genuine recompile, not a cache
  hit). One real defect was caught here and fixed: `Db::with_conn` hands out `&mut Connection`, so
  `load_vessel_info` reborrows it in a closure instead of passing the `fn(&Connection)` item.
- `npx tsc --noEmit` → **EXIT 0**. Three real defects were caught here and fixed: `./vessel` resolved
  to `vessel.ts` instead of `vessel.tsx` (a basename collision — the provider was unreachable), and
  `Progress` requires `max`.
- `npm run check:settings` → "Settings parity OK — **6** sections agree across tabs.ts,
  settings_window.rs, SettingsWindow.tsx and the pane barrel (default: appearance)."
- `npm run check:tokens` → "Token parity OK — 90 declarations across 2 token block(s) match."
  (unchanged: this change adds no token).
- `npm run build` → **EXIT 0** (re-run on the final tree): parity gate → `docusaurus build`
  (`[SUCCESS]`, 40 files / 0.88 MB into `public/docs`) → `tsc` → Vite **78 modules** (was 76),
  `dist/assets/index-*.css` **29.92 kB** (was 29.53), `index-*.js` **278.55 kB** (was 272.59),
  `dist/index.html` 1.47 kB.
- **Tree-shaking, measured** (grep of `dist/assets/index-*.js`): `get_vessel_info`,
  `save_vessel_info` and `vessel:changed` are **present** — the mounted pane really ships its door —
  while `generate_report_pdf`, `SplashScreen` and `ProfileLoginModal` are **absent**, along with the
  Rust-side phrase `reports folder`. The two unmounted surfaces and the report door contribute no
  shipped byte; their Rust commands are registered in `generate_handler!` all the same.
- **Stylesheet structure** (`memory-bank/mistakes.md` §11 check on `src/App.css`): braces balanced
  (depth 0 at EOF, 715 lines) and **zero** rules authored inside another rule. Built-sheet audit: the
  31 selectors containing two `.ui-` class names are the pre-existing compound (` .ui-btn--ghost.ui-btn--active`),
  sibling (`~`) and `:has()` pairs plus the documented container→child ones — **no** new
  prefixed-ancestor selector of the defect's shape, and `.splash` / `.splash__body` / `.splash__vessel`
  are all emitted.
- **Not run — owed (Rule 6/8):** `npm run tauri:dev` and `npm run tauri build`. The splash, the
  session dialog and the report door are unmounted by design, so no window paints them until a fork
  wires them; the Vessel pane's own rendered frame and the `reports/` folder appearing under
  `%LOCALAPPDATA%\com.adula.tauri-master-template\reports\` are the interactive half. The Rust test
  proves the write and that the bytes parse back through `lopdf` — not that a window painted.


## What Works — Post-Project Harvest Skill (2026-12-07)

`.agent/skills/template-harvest/` is the **ninth** registered skill. It turns "the donor app is
finished, what should the template keep?" into a procedure rather than a mood, in four passes:

1. **Inventory & diff** — one row per surface (Rust modules, `src-tauri/migrations/` + the `MIGRATIONS`
   registry, `src/components/ui/` primitives, the opt-in shells, settings panes + `tabs.ts`, bridge
   doors and `src/types.ts` mirrors, `scripts/`, tests) with the question that decides it.
2. **Classify** — **Tier A hardening** (an edge case, an error path, a validation, a gate: it lands in
   the file the template already owns, never as a parallel copy), **Tier B opt-in block** (domain
   neutral, ships **unmounted** and registered in `ui-standards.md` §4d or the Rule 7 inventory), or
   **leave behind** (the donor's domain workflow, any icon/media package, front-end `fs`/SQL, a second
   logging backend, a capability scope, a dependency, a token nobody needs).
3. **De-domain & boundary check** — names, types, prose and identity (`src/appInfo.ts`), the Rust
   boundary (Rules 1/2/11), the two-place migration rule with V001–V003 frozen, token-only colour,
   un-mountedness, asset casing. The boundary is **function, not vocabulary**, and the three
   deliberately-retained "residue" items from `[2026-12-07] Checkpoint: What Counts as Donor Residue`
   are named so a later pass does not clean them.
4. **Gates, residue scan, record, commit** — the real commands, a `git grep` residue scan that must
   return nothing, the bundle audit that proves an unmounted surface cost nothing, the memory-bank
   entries, every rule/doc surface the harvest touched, the pre-commit audit and one conventional
   commit.

There is **no pre-commit hook framework** in this repository (no `.husky/`, no hook file), so the
audit is a documented checklist of commands inside the skill rather than an installed gate — stated
here so nobody assumes a hook will catch it.

Registration: `.cline/rules/agent-skills.md` (count + row + a §3 compose bullet), `MASTER_GUARDRAILS.md`
Rule 10 (count, table row, "nine rows, nine folders"), `.cline/rules/tauri-standards.md` Rule 10
(`Registered set (nine)`), `.agent/skills/README.md` (index row + the "written for this repository"
sentence), the root `README.md` (`Nine skills ship today` + row), and one routing row in `AGENTS.md`
(*Where things already live*) — a pointer, not a sixth enumeration.

## Verified Gates (2026-12-07, template-harvest skill)

- Skill-set cross-check (Rule 10's own verification): **9 folders ↔ 9 activation rows**, "folders
  missing from table: none", "table rows with no folder: none", and every frontmatter `name` equals its
  folder name (nine of nine `OK`).
- `cargo test --lib` → **92 passed, 0 failed, 0 ignored, 0 measured** (0.67 s) — unchanged, as expected:
  the change is Markdown.
- `cargo check --all-targets` → **EXIT 0, zero warnings**.
- `npx tsc --noEmit` → **EXIT 0**.
- `npm run check:settings` → "Settings parity OK — **6** sections agree across tabs.ts,
  settings_window.rs, SettingsWindow.tsx and the pane barrel (default: appearance)."
- `npm run check:tokens` → "Token parity OK — **90** declarations across 2 token block(s) match."
- `npm run build` → **EXIT 0**: parity gate → `docusaurus build` (`[SUCCESS]`, 40 files / 0.88 MB into
  `public/docs`) → `tsc` → Vite **78 modules**, `dist/assets/index-*.css` **29.92 kB**,
  `index-*.js` **278.55 kB**, `dist/index.html` 1.47 kB — **byte-identical to the previous checkpoint**,
  which is the measured proof that a skill ships nothing into `dist/`.
- Audit: `git status` showed the nine intended paths only (six modified rule/doc files, the three
  memory-bank files in this pass, and the new `.agent/skills/template-harvest/` folder); no generated
  path (`dist/`, `public/docs/`, `docs-site/build/`, `docs-site/.docusaurus/`, `src-tauri/target/`,
  `node_modules/`, `.dev/`) appeared in the staged set.
- **Not run — owed (Rule 6/8):** `npm run tauri:dev` and `npm run tauri build`. No window renders a
  Markdown skill, so there is no interactive half to observe, and Rule 6 forbids a browser harness.

## What Works — Tile Manager Sandbox Phase 0 (2026-12-17)

- [x] **Execution checklist** `tile-sandbox-eval/TODO.md`: Phases 0–3 plus the per-phase close-out
      loop, updated with exact gate output as each phase runs.
- [x] **Toolchain resolved without elevation.** `winget install GISInternals.GDAL` is a WiX MSI and
      this shell is not an administrator — it blocked on UAC with an empty installer log and installed
      nothing (killed after ~2 minutes). Replaced with the same distribution's portable release zip
      (`release-1944-x64-gdal-3-12-1-mapserver-8-6-0.zip`, 61,700,158 bytes) in `.tools/gdal`
      (**GDAL 3.12.1 "Chicoutimi"**) plus the `pmtiles` CLI 1.31.2 in `.tools/pmtiles`. Both
      directories are gitignored.
- [x] **`scripts/chart-pipeline/tools.mjs`** — one place that resolves `ogr2ogr`/`ogrinfo` (PATH or
      `.tools/gdal`), builds the GDAL environment from the distribution's own layout (`GDAL_DATA`,
      `GDAL_DRIVER_PATH`, `PROJ_LIB`; the apps live in `bin/gdal/apps`, not `bin`), resolves
      `pmtiles`, and parses the `GDAL X.Y.Z` banner. The version floor is **>= 3.11**, because the
      GeoPackage→PMTiles writer crash (OSGeo/gdal#10199) was fixed there.
- [x] **`scripts/chart-pipeline/check-tools.mjs`** — 6 checks: Node >= 20, GDAL floor, PMTiles
      `Create()`, S-57 driver, S-57 CSV resolution, `pmtiles` CLI.
- [x] **`scripts/chart-pipeline/convert-enc.mjs`** — S-57 → GeoPackage (`SPLIT_MULTIPOINT=ON`,
      `ADD_SOUNDG_DEPTH=ON`) → whitelist pass (14 S-57 classes, explicit attributes) → one
      `-f PMTiles -t_srs EPSG:3857` run with per-layer zoom staggering through the driver's `CONF`
      creation option, a clip-warning scan of the whole GDAL log, and a run summary. Three GDAL
      command-shape traps were found and fixed while exercising it (see `memory-bank/mistakes.md` §17).
- [x] **Dependencies:** `pmtiles 0.28.1` (`default-features = false`; dev-only `write` feature),
      `maplibre-gl@6.22.0`. No tokio on the normal path (`cargo tree -e normal -p pmtiles`).
- [x] **ENC pair staged** (gitignored inputs): `US5CA1LC` (harbor) + `US4CA1ER` (approach), both
      Santa Barbara Island, CA; the harbor cell lies entirely inside the approach cell. Neither
      carries `.001`/`.002` updates.
- [x] **Gate-scoped Rule 11 exception recorded** in `decisionLog.md`: the pointer stays in
      `active.json`; `V004__chart_archives.sql` is the first post-gate commit on a PASS.

## Verified Gates (2026-12-17, tile sandbox Phase 0)

- `node scripts/chart-pipeline/check-tools.mjs` → **exit 0**, 6/6:
  `node >= 20 (v24.13.0)` · `GDAL 3.12.1 "Chicoutimi" (portable)` · `PMTiles driver supports Create()`
  · `S-57 driver present` · `S-57 CSVs resolve (s57objectclasses.csv)` · `pmtiles 1.31.2`.
- `node scripts/chart-pipeline/convert-enc.mjs --cells US5CA1LC,US4CA1ER …` → **exit 0**:
  8 layers tiled (`depare` 138, `lndare` 35, `depcnt` 155, `lights` 4, `bcnsp` 2, `uwtroc` 83,
  `obstrn` 4, `soundg` 1527 features), 6 whitelisted layers absent and named
  (`TSSBND, TSSLPT, BOYLAT, BOYSAW, BCNLAT, WRECKS`), **zero** `MAX_SIZE`/`MAX_FEATURES` notices,
  archive 759,777 bytes. `pmtiles verify` → exit 0; `pmtiles show --header-json` → `tile_type: mvt`,
  `tile_compression: gzip`, `minzoom 9`, `maxzoom 15`, bounds `[-119.1, 33.3, -118.8, 33.6]`.
- `npx tsc --noEmit` → exit 0 · `npm run check:settings` → OK, 6 sections agree ·
  `cargo check --all-targets` → exit 0, zero warnings.
- **Not run — owed:** `ocr review` (no configured LLM provider on this machine:
  `provider "OpenRouter" is set but not configured in providers section`); `ocr review --preview`,
  `ocr delegate preview` and `ocr delegate rule` ran instead, and the phase diff was self-reviewed
  against the delegated JS/TS rule set (two findings fixed: a nested ternary in `check-tools.mjs`,
  an empty `-select` list in `convert-enc.mjs`). `npm run build`, `npm run tauri:dev` and
  `npm run tauri build` were not run in this phase (no front-end or Rust source changed).

## What Works — Tile Manager Sandbox Phase 1 (2026-12-17)

- [x] **S-57 → PMTiles data gate PASSED.** `US5CA1LC` (harbour, `DSID_INTU=5`) + `US4CA1ER`
      (approach, `DSID_INTU=4`) tiled into `scratch/pmtiles/santa-barbara.pmtiles` — **759,777
      bytes**, 8 layers, 1,948 stage features, 6 whitelisted classes absent and named.
- [x] **Cell provenance measured, not assumed.** `DSID` read with `ogrinfo`: editions 1/0,
      `ISDT` 20260122 / 20260701, `STED` 3.1, `PRED` 2.0, `AGEN` 550 (NOAA). Neither cell carries
      `M_SDAT`/`M_VDAT` (only `M_COVR`, `M_NPUB`, `M_NSYS`, `M_QUAL`), so the sounding datum is not
      recoverable from these cells; depths are metres by S-57 encoding, corroborated by
      `SOUNDG.DEPTH` 1.8–253.1 m and `DEPARE.DRVAL1` 0–182.8 m.
- [x] **`scripts/chart-pipeline/validate-archive.mjs`** — the data gate: `pmtiles verify`, header
      (`tile_type` mvt, compression ∈ {none, gzip}, bounds inside the cells), metadata
      (`vector_layers`, `soundg.fields ∋ DEPTH`, zoom staggering), a dependency-free MVT decoder over
      a decoded mid-zoom tile, five soundings compared against the **source S-57 cells** by position
      and depth, and the cell-seam containment check.
- [x] **Sounding fidelity proven exactly:** 5/5 sampled soundings at z13 matched the source cells
      (DEPTH 399.4 / 562.6 / 741.8 / 844.8 / 1012.2 m, exact), positions within 0.4–0.6 m (MVT
      extent quantisation).
- [x] **No clipping:** zero `MAX_SIZE`/`MAX_FEATURES` notices in the GDAL log; centre tile sizes
      25,592 B (z9) → 301 B (z15), two orders of magnitude below the 500 KB ceiling.

## Verified Gates (2026-12-17, tile sandbox Phase 1)

- `node scripts/chart-pipeline/check-tools.mjs` → **6/6, exit 0**.
- `node scripts/chart-pipeline/convert-enc.mjs --cells US5CA1LC,US4CA1ER …` → **exit 0**,
  archive 759,777 bytes, clip scan clean.
- `node scripts/chart-pipeline/validate-archive.mjs --archive … --cells US5CA1LC,US4CA1ER` →
  **exit 0**, `Archive data gate PASSED` (verify · header · bounds · seam · metadata · decode ·
  5/5 soundings).
- `pmtiles show` → spec v3, `clustered: true`, addressed tiles 1334 / entries 1266 / contents 1120,
  internal + tile compression gzip.
- `npx tsc --noEmit` → exit 0 · `npm run check:settings` → OK (6 sections).
- **Not run — owed:** `ocr review` again failed with
  `provider "OpenRouter" is set but not configured in providers section` (same as Phase 0); the new
  script was self-reviewed against the delegated rule set (findings: `require()` inside an ESM module,
  a one-pass MVT decode that read an empty key/value table, and five unused imports — all fixed, the
  gate re-run green after each). `cargo check`/`npm run build`/`tauri:dev` not re-run (no Rust or
  front-end source changed in this phase).

## What Works — Tile Manager Sandbox Phase 2 (2026-12-17)

- [x] **`src-tauri/src/chart.rs`** — pure PMTiles reader (no Tauri, no filesystem policy). Open-time
      validation covers magic, v3, `tile_type == Mvt`, compression ∈ {none, gzip}, bounds
      sanity, zoom range ≤ 22, `vector_layers` non-empty, and a real centre-tile read+decompress.
      Refusals name the reason: brotli/zstd tiles, MLT (`TileType::Mlt`), an archive with no layers,
      a file that is not a PMTiles archive. `tile(z,x,y) -> TileLookup::{Found, Missing}` with
      identity decompression asserted (a payload still starting `1f 8b` is refused).
      `archive_id` is content-derived (FNV-1a over length + first 64 KiB + title) so a swap changes
      the cache key.
- [x] **`src-tauri/src/chart_store.rs`** — `<app_local_data>/charts/` with `active.json`,
      versioned `chart-<archive_id>.pmtiles`, `.staging` and `.obsolete` swept by the existing
      `db::sweep_staging`, durable copies through `db::write_durably`/`db::flush_to_disk` (both
      `#[allow(dead_code)]` attributes removed — real callers now), `RwLock<Option<Arc<ChartArchive>>>`
      snapshot-before-I/O, orphan sweep once an archive opens, a partial copy removed on failure.
- [x] **`src-tauri/src/chart_api.rs`** — `get_chart_status`, `activate_chart_archive` (path validated
      by `file_ops::absolute_path`, fed by the existing `pickFile`), `read_chart_tile` →
      `tauri::ipc::Response`, `chart:changed` broadcast, heavy work in `spawn_blocking`. No
      capability change (`capabilities/default.json` untouched).
- [x] **Front end mirrors and door** — `src/types.ts` (`ChartBounds`, `ChartArchiveInfo`,
      `ChartStatus`, `EMPTY_CHART_STATUS`) and `src/chart.ts` (`getChartStatus`,
      `activateChartArchive`, `readChartTile` which throws on failure so a tile error can be raised,
      `onChartChanged`).

## Verified Gates (2026-12-17, tile sandbox Phase 2)

- `cargo test --lib` → **110 passed, 0 failed** (was 92): 10 `chart::tests` + 8 `chart_store::tests`.
- `cargo check --all-targets` → exit 0, zero warnings.
- `npx tsc --noEmit` → exit 0 · `npm run check:settings` → OK (6 sections) ·
  `npm run build` → exit 0, 78 modules, `dist/assets/index-CVgMBdJF.js` 278.57 kB.
- **Not run — owed:** `ocr review` (same provider error:
  `provider "OpenRouter" is set but not configured in providers section`); the new Rust and
  TypeScript were self-reviewed against the delegated rule set. `npm run tauri:dev` not run — no
  surface mounts the chart yet (Phase 3).

## What Works — Tile Manager Sandbox Phase 3 (2026-12-17)

- [x] **MapLibre v6 wired as the package actually is** (`maplibre-gl@6.22.0`): named `Map` and
      `setWorkerUrl`, worker handed over from `maplibre-gl/dist/maplibre-gl-worker.mjs?url` at module
      scope (Vite emits `dist/assets/maplibre-gl-worker-Cz3vIE41.mjs`, 524.62 kB); `addProtocol` read
      off the runtime namespace because `dist/maplibre-gl.d.ts` does not declare it;
      `ChartStyle = Exclude<NonNullable<MapOptions["style"]>, string>` because `StyleSpecification` is
      unexported. `maplibre-gl.css` is imported as the dependency's own stylesheet.
- [x] **`routepro-tile://` protocol over IPC** (`src/chartProtocol.ts`): tiles at
      `routepro-tile://{archive_id}/{z}/{x}/{y}` (archive id = cache key), glyph ranges at
      `routepro-tile://glyphs/{fontstack}/{range}.pbf`; a tile error is thrown so MapLibre raises it, a
      missing tile is a zero-length buffer, and a glyph range this build does not hold is zero-length
      too.
- [x] **Glyphs embedded** — `src-tauri/src/chart_glyphs.rs` + `read_chart_glyphs`, Noto Sans Regular
      U+0000–U+00FF (76,580 bytes, SIL OFL 1.1) in `src-tauri/assets/glyphs/`; 4 unit tests cover the
      held range, an unheld range, malformed ranges and an unknown font stack.
- [x] **Token-driven style** (`src/chartStyle.ts`): tokens via `getComputedStyle`, layers filtered by
      `archive.vector_layers`, rebuilt on theme change and archive swap; a missing token is logged and
      painted `transparent`.
- [x] **`ChartView.tsx`** replaces the template hero card in `App.tsx`: install/swap via the existing
      `pickFile`, archive facts as `Badge`s, the datum stated only when recorded, the protocol gap and
      every map error as `Toast`s; `chart-view__*` layout classes added to `App.css` and named in
      `.cline/rules/ui-standards.md` §1.
- [x] **Strict CSP** in `tauri.conf.json` (no `http(s)` origin; `connect-src ipc:
      http://ipc.localhost`; `worker-src 'self' blob:`), with the dev policy built from the allocated
      port by `scripts/dev-port.mjs::devCspFor` and injected through the `.dev/` overlay.
- [x] **Live proof, dev and packaged** — `npm run tauri:dev` and the built
      `target/release/tauri-master-template.exe` (10,534,400 bytes, MSI + NSIS bundles produced) both
      logged: protocol registered → `MapLibre map created` → `style built for archive
      3a94bee41069ec66` → `served its first tile over IPC — z9/87/205, 1279 byte(s)`, with no map error
      and no CSP violation. The packaged run is from `http://tauri.localhost/`, which is where the v6
      worker-URL failure would appear.
- [x] **`active.json` BOM finding fixed** (mistakes §20): a pointer written with a UTF-8 BOM was
      refused with an invisible reason; `load_active` now trims it, with a test.

## Verified Gates (2026-12-17, tile sandbox Phase 3)

- `npx tsc --noEmit` → exit 0 · `npm run check:tokens` → OK (90 declarations) ·
  `npm run check:settings` → OK (6 sections) · `npm run build` → exit 0 (`built in 609ms`;
  worker asset emitted).
- `cargo check --all-targets` → exit 0, zero warnings · `cargo test --lib` → **115 passed, 0 failed,
  1 ignored** · `RP_CHART_ARCHIVE=… cargo test --lib -- --ignored sandbox_archive` → **1 passed**
  against the real 759,777-byte archive.
- `npm run tauri build` → **exit 0**, `target/release/tauri-master-template.exe` 10,534,400 bytes,
  MSI + NSIS bundles in `src-tauri/target/release/bundle/`.
- **Not run — owed:** `ocr review` (same provider error:
  `provider "OpenRouter" is set but not configured in providers section`); the visual paint, hand
  pan/zoom, a **swap while panning**, the DevTools network panel and the packaged run with the network
  adapter **disabled** remain operator checks (Rule 6 — no browser harness).

## Delegate Review — `ocr delegate` pass over `cd5c397..2f6b486` (2026-12-17)

- [x] **Scope resolved without an LLM:** `ocr delegate preview --from cd5c397 --to 2f6b486` → 22
      reviewable / 34 total files (`mode: range`, `merge_base: cd5c397`); `ocr delegate rule` over
      those files → 6 rule groups (default · package.json · JS/TS · Cargo.toml · Rust · json).
      Full report: `tile-sandbox-eval/05-delegate-review.md`.
- [x] **H1 (High, fixed):** the packaged CSP `script-src 'self'` blocked the embedded Docusaurus
      pages' inline scripts (`dist/docs/index.html` has 2, `404.html` 1 — the `data-theme`
      initializer and the base-url banner). Tauri 2 has only an app-level CSP, so the docs window
      could not be given its own policy. `script-src 'self' 'unsafe-inline'` now; no `http(s)`
      origin, `object-src 'none'`, `base-uri 'self'` unchanged.
- [x] **M1 (Medium, fixed):** a theme toggle re-centred the map (`jumpTo` ran on every
      `[status, theme]` change). `shownArchiveRef` now gates `jumpTo` on an archive change only.
- [x] **M3 (Medium, fixed):** a corrupt `chart-<id>.pmtiles` made that archive un-activatable for
      ever. `activate` now validates the existing file and replaces it when it fails; new test
      `a_corrupt_archived_file_is_replaced_by_a_fresh_copy`.
- [x] **L1–L4, L8 (Low, fixed):** README `.000` column (267,997 / 286,345 — the old figures were the
      zips), `archive_identity` prefix read (`take(..).read_to_end`), `findCellFile` moved into
      `scripts/chart-pipeline/tools.mjs`, redundant `.gitignore` scratch globs removed, NOAA credit
      added to the chart note.
- [x] **L5–L7, L9, L10 and the nits: accepted and recorded** in the review report (offline-preview
      empty buffer, single-instance orphan sweep, double style rebuild, the `addProtocol` cast,
      the `db:` log prefix).
- [x] **Gate re-run after the fixes:** `check-tools` 6/6 · `validate-archive` PASSED · `convert-enc`
      759,777 bytes (identical) · `tsc` 0 · `check:tokens` OK · `check:settings` OK · `npm run build`
      exit 0 · `cargo check --all-targets` exit 0 · `cargo test --lib` **116 passed, 1 ignored** ·
      `RP_CHART_ARCHIVE=… --ignored sandbox_archive` 1 passed.
- [ ] **Owed — M2:** the glyph round-trip is still unexercised live (the app opens at z9, symbol
      layers start at z11/z14); an operator has to zoom to z14. `npm run tauri build` was not re-run
      after the CSP change, and the docs window has not been opened since.

## What Works — Offline Land Backdrop, Zoom-Out Fallback & Coverage Outlines (2026-12-17)

- [x] **Low-zoom backdrop archive** (`src-tauri/resources/backdrop/land-110m.pmtiles`): Natural Earth
      1:110m land polygons (public domain, 127 features), **97,571 bytes**, MVT/gzip, z0–4, layer
      `land`, header bounds `[-180, -85, 180, 83.64513]`; built by
      `scripts/chart-pipeline/build-backdrop.mjs` (clip to ±85.0511° before reprojection, CONF layer
      config, clip scan, `pmtiles verify`, 400,000-byte budget) and gated by
      `scripts/chart-pipeline/validate-backdrop.mjs` (**11/11** checks). Shipped as a Tauri resource
      (`bundle.resources`) — the executable does not grow.
- [x] **Shared pipeline helper:** `scanClipNotices` in `tools.mjs` used by both `convert-enc.mjs` and
      `build-backdrop.mjs`; `validate-archive.mjs` exports `lonLatToTile`, `runBinary`, `cellExtent`
      for the backdrop gate; the converter re-run unchanged (8 layers, 1,948 features).
- [x] **Rust backdrop module** (`src-tauri/src/chart_backdrop.rs`): `BACKDROP_RESOURCE`,
      `ChartBackdrop::load` over `ChartArchive::open`, info/reason/snapshot, once-only first-tile log;
      a missing or corrupt resource is a recorded reason, never fatal; 4 tests.
- [x] **Routing + status** (`chart_api.rs`, `chart_store.rs`, `lib.rs`): `read_chart_tile` resolves
      active chart archive → backdrop → stale/no-archive; out-of-range backdrop zoom answers empty;
      `ChartStatus` gained `backdrop`, `backdrop_reason`, `coverage`; `installed_coverage()` reads
      every installed `chart-*.pmtiles` header (corrupt skipped with a logged reason); 8 tests.
- [x] **Fallback + outlines UI** (`chartStyle.ts`, `ChartView.tsx`, `types.ts`, `App.css`): unified
      `buildChartStyle(chart, backdrop, coverage)`; `backdrop-land` fill and two coverage line layers
      from `coverageFeatureCollection`; live `CoverageState` (`in`/`below-scale`/`outside`) with a
      warning `Badge`, inline `Toast`, click-only **Return to chart** `Button`; tokens only.
- [x] **Unchanged on purpose:** `src/chartProtocol.ts`, `src/chart.ts`, `capabilities/default.json`,
      `Cargo.toml`, `package.json`, `V004__chart_archives.sql`, the `MIGRATIONS` registry.

## Verified Gates (2026-12-17, Phase 4 — backdrop, zoom-out fallback, coverage outlines)
- `node scripts/chart-pipeline/check-tools.mjs` → 6/6, exit 0.
- `build-backdrop.mjs --land …` → 127 features, clip scan clean, 97,571 bytes, `pmtiles verify` OK,
  size gate `97,571 <= 400,000`.
- `validate-backdrop.mjs --archive … --source …` → **Backdrop data gate PASSED** (11/11: verify,
  MVT/gzip/z0–4, world bounds, `land` only, z0 127 features, z2 land 9, z3 ocean empty, bounds vs
  Mercator-clamped source extent, size budget).
- `convert-enc.mjs` → 8 layers, 1,948 features, clip scan clean; `validate-archive.mjs` → PASSED.
- `npx tsc --noEmit` → exit 0 · `npm run check:tokens` → 90 declarations match ·
  `npm run check:settings` → 6 sections agree · `npm run build` → exit 0, **85 modules** (+7).
- `cargo check --all-targets` → exit 0, zero warnings · `cargo test --lib` → **128 passed, 0 failed,
  1 ignored** (was 116; +4 chart_backdrop, +6 chart_api, +2 chart_store).
- `npm run tauri:dev` → `chart backdrop: ready — 1b9892eaf8d0e014 "land-110m" (97571 bytes, z0-4)`,
  `chart backdrop: served its first tile over IPC — z4/2/6, 267 byte(s)`; active archive served
  `z9/87/205`; **zero** ERROR/WARN/map-error/failed lines; `db: schema version 3`.
- Dev resource resolution proven: `src-tauri/target/debug/resources/backdrop/land-110m.pmtiles`
  (97,571 bytes) copied beside the binary.
- `npm run tauri build` → Finished 2 bundles (msi 6,017,024 B · nsis 4,357,494 B · exe 10,555,904 B);
  `target/release/resources/backdrop/land-110m.pmtiles` (97,571 B) beside the exe; packaged binary run:
  `chart backdrop: ready — 1b9892eaf8d0e014 "land-110m" (97571 bytes, z0-4)`, `dashboard window
  booted — http://tauri.localhost/`, backdrop `z4/2/6` and chart archive `z9/86/205` served.
- **Not run / not checked:** the interactive visual pass (Rule 6) — paint, zoom-out by hand, Return
  to chart, theme toggle out of coverage (M1 regression), no-archive backdrop, glyph check at z14
  (still owed from M2), packaged binary with the network adapter disabled.
- **Delegate review (`06-backdrop-delegate-review.md`):** `ocr delegate preview` over
  `96c6ee3..6615bd0` → 14 reviewable / 20 total files; 4 rule groups; two Low findings fixed
  (redundant `zoom` listener on `ChartView`; dead background-filter branch in `chartStyle.ts`);
  `tsc` / `check:tokens` / `check:settings` / `npm run build` (85 modules) re-run green;
  `ocr review` failed with the recorded OpenRouter provider error.

## What Works — Tile Manager Sandbox Phase 5 (2026-12-17)

- **Multi-tile stitching verified before the fix** — harbor-cell coverage `9/9` z13 tiles
  (69,812 B, 1,810 features) and `25/25` z14 tiles (82,440 B, 1,929 features); GDAL PMTiles
  `EXTENT=4096` / `BUFFER=80` measured from `ogrinfo --format PMTiles`; decoded geometry spans
  `x[-80, 4176] y[-80, 4176]` (buffered edges, no hard clipping), and adjacent tile pairs share
  buffered point features across both axes.
- **Overlap defect found and fixed** — the archive tiled both cells in full (every layer total =
  the two cells' sum) and carried 52 exact duplicate signatures in the harbor-footprint tiles
  (coarser approach appended after, so drawn over the harbor cell; translucent `depare`
  double-blended). `convert-enc.mjs` now reads each cell's `DSID_INTU` usage band from its `DSID`
  layer via `ogrinfo` and clips a lower-band cell with `ogr2ogr -clipsrc` to the traced extent
  difference of its higher-band cells (the hole shares the west edge, so the boundary is traced on
  the extent grid into a valid single-ring WKT); partial/same-band overlap and overlapping holes
  are refused with a reason. `LIGHTS` keeps `SECTR1`/`SECTR2` so the two sector records at one
  position stay distinct after the whitelist.
- **Rebuilt archive** (scratch, gitignored) — **650,910 bytes**, **1,642 features**, 8 layers
  (depare 76 + 31 = 107, lndare 24, depcnt 75 + 49 = 124, lights 2, bcnsp 1, uwtroc 61, obstrn 2,
  soundg 832 + 489 = 1,321); clip scan clean; id `f9ad96db76ef5473`, title preserved via
  `--name "Santa Barbara Island (S-57 ENC)"`.
- **Gate additions** (`validate-archive.mjs`, 15/15 checks pass; pre-fix archive failed only the
  overlap check with 52 duplicates): adjacent-tile coverage at z13/z14, buffered geometry,
  shared buffered point features across both seams (horizontal 92, vertical 67), zero duplicated
  cell features over the harbor cell (34 tiles). `tools.mjs` now owns `cellExtent` (shared by the
  archive gate, backdrop gate and converter) and `cellUsageBand`; `validate-backdrop.mjs`
  imports `cellExtent` from `tools.mjs`.
- **Rust tests** — new unit test `chart::tests::adjacent_tiles_are_served_independently` and new
  opt-in ignored gate `chart::tests::sandbox_archive_serves_every_tile_over_the_harbour_cell`
  (z13 9 tiles, z14 25 tiles through `ChartArchive::tile`).
- **Live native check** — rebuilt archive installed in the local charts folder
  (`chart-f9ad96db76ef5473.pmtiles`); `npm run tauri:dev` logged active archive
  `f9ad96db76ef5473 "Santa Barbara Island (S-57 ENC)" (650910 bytes, z9-15)`, protocol registered,
  map created, style built, first chart tile `z9/87/205` (1,283 bytes), backdrop `z4/2/6`
  (267 bytes); 26 new log lines, **0** ERROR/WARN/map-error/failed/CSP/external URL lines; `db:
  schema version 3`.
- **Proposal only** — `tile-sandbox-eval/07-chart-archive-selection-proposal.md` compares region,
  state/sector, catalog/cell-code and hybrid selection, records that the store currently retires
  the previous archive on swap (selection needs retention first), and recommends a staged hybrid;
  no selection UI and no `V004__chart_archives.sql` were implemented. Symbol/label finding recorded:
  `depcnt-label` default point placement can anchor per tile-segment copy; `symbol-placement:
  "line"` is the candidate follow-up after the visual check.

## Verified Gates (2026-12-17, Tile Manager Sandbox Phase 5)

- `check-tools.mjs` → 6/6, exit 0 · `validate-backdrop.mjs` → PASSED (11/11 checks).
- `convert-enc.mjs --cells US5CA1LC,US4CA1ER --name "Santa Barbara Island (S-57 ENC)"` → 8 layers,
  1,642 features, clip scan clean, archive 650,910 bytes; `validate-archive.mjs` → PASSED (15/15).
- `npx tsc --noEmit` → exit 0 · `npm run check:tokens` → 90 declarations match ·
  `npm run check:settings` → 6 sections agree · `npm run build` → 85 modules, built in 872 ms.
- `cargo check --all-targets` → exit 0, zero warnings · `cargo test --lib` → **129 passed, 0
  failed, 2 ignored** (was 128 passed, 1 ignored); `RP_CHART_ARCHIVE=… cargo test --lib
  -- --ignored sandbox_archive` → 2 passed.
- **Not run / not checked:** interactive visual pass (Rule 6) — z13/z14 tile-seam paint
  (translucent fill overdraw risk), harbor-footprint single-cell rendering and scale transition,
  `depcnt`/`soundg` labels at z14 (M2 glyph round-trip), live pan across tiles, DevTools network
  panel, packaged binary with the adapter disabled; `npm run tauri build` not re-run (no app
  runtime, CSP, resource or front-end change).
- **Delegate review (`08-stitching-delegate-review.md`):** `ocr delegate preview --commit 520e636`
  → 5 reviewable / 11 total files; 2 rule groups (JS/TS · Rust); `ocr review` failed with the
  recorded OpenRouter provider error. Two Low findings fixed: **D1** dead `extentRing` helper removed
  from `convert-enc.mjs`; **D2** `differenceWkt` now throws when a traced ring does not close. The
  converter re-run with the fixes produced a byte-identical archive (SHA-256 `E9646A44…ABF8F`) and
  `validate-archive` stayed PASSED 15/15; the full suite was re-run green (`tsc` 0, `check:tokens`
  90, `check:settings` 6, `npm run build` 85 modules, `cargo check --all-targets` 0 warnings,
  `cargo test --lib` 129 passed / 2 ignored, ignored gate 2 passed).

## What Works — Tile Manager Sandbox Phase 6 (2026-12-17)

- **Audit (both themes, token-derived ratios):** light-theme `lndare` fill was nearly the sea
  colour (~1.01 contrast); light-theme `lights` had an invisible ring because `accent` equals
  `accent-bright`; `depcnt` used `border` (low contrast on the light sea); labels were 10px with
  1px halos; `obstrn` had no rim. `depare` used 4 tiers at 0.34/0.24/0.14/0.08.
- **Refinements in `src/chartStyle.ts` only (no raw hex, `theme.css` untouched):**
  - `depare`: 5 tiers on one hue at 0.32 / 0.24 / 0.16 / 0.10 / 0.06 for `DRVAL1` 5 / 10 / 30 / 100
    — monotonic luminance, shallow-vs-deep contrast 1.78 dark / 1.49 light, adjacent 1.21/1.20/
    1.13/1.08 dark and 1.13/1.13/1.09/1.06 light; lower 0.32 ceiling softens the doubled-alpha
    buffer band at tile seams.
  - `lndare`: fill `border`, outline `border-strong` (1.72 dark / 1.36 light fill, 2.36 / 2.34
    outline vs sea); `backdrop-land`: fill `border` at 0.42, soft `border` outline.
  - `depcnt`: `text-dim`, zoom 0.6→1.0 px, 0.7 opacity, dash 3-2; `depcnt-label`: 11px `text`, sea
    halo 1.5. `soundg`: dot opacity 0.9; `soundg-label`: 11px `text`, sea halo 1.5.
  - `uwtroc`/`obstrn`: danger dots 2.6/2.8 at 0.95 opacity with 0.8 sea rim; `bcnsp`: 1.0 sea rim;
    `lights`: operational accent fill with `text` ring (visible in both themes) at radius 3.2.
  - Coverage outlines: inactive `border-strong` dashed 6-4 at 0.9; active `accent` solid 2.0.
- **Purity / M1 preserved:** `buildChartStyle` is still pure over its arguments; `ChartView.tsx`
  untouched, so theme toggles repaint without moving the viewport.
- **Scope boundary held:** no chart modes, settings, drawers, layer toggles, Rust files,
  `chartProtocol.ts`, `chart.ts`, archive or `V004` changes.

## Verified Gates (2026-12-17, Tile Manager Sandbox Phase 6)

- `npx tsc --noEmit` → exit 0 · `npm run check:tokens` → 90 declarations across 2 token blocks match
  · `npm run check:settings` → 6 sections agree · `npm run build` → 85 modules, built in 625 ms
  (`dist/assets/index-B3slMz7s.js` 1,377.97 kB; CSS unchanged 102.23 kB).
- `npm run tauri:dev` smoke → `style built for archive f9ad96db76ef5473`, MapLibre map created,
  chart tile `z9/87/205` (1,283 bytes), backdrop `z4/2/6` (267 bytes), 26 new log lines with
  **0** ERROR/WARN/map-error/failed/CSP/external-URL lines; `db: schema version 3`.
- **Not run / not checked:** interactive visual pass (Rule 6) — dark and light themes side-by-side
  over the Santa Barbara harbor + approach boundary, z13–14 seam overdraw on `depare`/`depcnt`,
  z14+ sounding labels and glyph round-trip (M2), hazard/navaid hierarchy over contours, active
  coverage outline vs backdrop land, packaged binary with adapter off; `npm run tauri build` not
  re-run (front-end style only).
- **Delegate review (`09-style-delegate-review.md`):** `ocr delegate preview --commit 0ef88a8`
  → 1 reviewable / 5 total files (`src/chartStyle.ts`); 1 rule group (JS/TS); `ocr review` failed
  with the recorded OpenRouter provider error. One Low finding fixed: **S1** the non-obvious token
  rationale (`--border` as land fill because `--surface-raised` nearly matches the light sea; one
  depth hue so opacity steps stay monotonic) now sits in the module header. Gates re-run green
  (`tsc` 0, `check:tokens` 90, `check:settings` 6, `npm run build` 85 modules in 705 ms, built JS
  asset hash unchanged); the `tauri:dev` smoke result stands.

## What Works — Tile Manager Sandbox Phase 7 (2026-12-18)

- **S-52 Day / Dusk / Night palette, token-owned (Route A).** `src/styles/theme.css` gained 16
  `--chart-*` tokens — the day scheme in `:root`, dusk and night in `[data-chart-scheme="dusk"]`
  and `[data-chart-scheme="night"]` — mirrored identically into `docs-site/src/css/tokens.css`
  (`check:tokens` 90 → **130 declarations across 4 token blocks**). The 12 scheme values are quoted
  from tile57's `colortables.json` (generated from the S-101 `colorProfile.xml`); the night rim is
  `CHWHT` `#364147` (a measured 2.00:1 on the black sea) where `CSTLN` night was 1.50:1.
- **`src/chartPalette.ts` (new, pure — no DOM, no MapLibre, no colour literal):** `ColorScheme`,
  `CHART_TOKEN_ROLES` (role → `--chart-*`), `ChartPalette`, `ChartDisplay` + `DEFAULT_CHART_DISPLAY`
  (day, Full), `BRIGHTNESS_PRESETS` (Full / 80% / 60%), `brightnessRange` / `clampBrightness` /
  `withScheme` (night's dimmer is the no-op `{1,1}`), `dim`, `ensureContrast`, `resolvePalette`,
  `haloFor`, `contrastRatio`, `relativeLuminance`.
- **The dimmer is brilliance only, with measured floors.** At Full `resolvePalette` returns the
  scheme table untouched; below it the sea and the chart roles are multiplied and held to
  `min(floor, the contrast the table already measures)` — text 7, rim/landEdge 2, hazard/navaid/
  light 1.5, land 1.15, contour 1.25, depth tiers 1.04 and shallow ≥ mid ≥ deep. The ink is never
  multiplied and its halo is the end that contrasts more with it. No saturation shift on chart
  symbology — S-52 colours are specified values (`tile57/src/style/mariner.zig`).
- **`depare` is now the opaque S-52 tier step** (`DRVAL1` → `DEPVS` / `DEPMS` / `DEPMD` / `DEPDW`,
  the deepest tier = the sea's own value). Opaque fills end the doubled-alpha band on buffered
  adjacent-tile edges the old translucent ramp left, and stop the night tiers vanishing into a
  black sea.
- **Paint-only scheme/dimmer path.** `src/chartStyle.ts` gained `applyChartScheme`,
  `readChartPalette` and `applyStylePaint` (`setPaintProperty` per layer, guarded by
  `map.getLayer`); `buildChartStyle(chart, backdrop, coverage, palette)` takes the resolved palette.
  `ChartView.tsx` keeps `setStyle` strictly in the `[status, scheme]` effect, and a second effect
  applies the dimmer (and any scheme the rebuild already covered) as paint-only updates, coalesced
  to one `requestAnimationFrame` and deferred through `map.once("idle", …)` while `!isStyleLoaded()`.
- **Chart scheme decoupled from the UI theme.** `ChartView` takes no props; a light/dark toggle no
  longer rebuilds the chart style or touches the map, and the `applyTheme` ordering workaround is
  gone from the chart path. `shownArchiveRef` / `jumpTo` are unchanged — M1 still holds.
- **Controls (Rule 7, no new primitive):** two `RadioGroup`s on the chart surface — Day / Dusk /
  Night, and Full / 80% / 60% (disabled at night with an honest note). `ui-standards.md` §4 moved
  `RadioGroup` out of the unmounted list.
- **New gate:** `scripts/check-chart-palette.mjs` (`npm run check:palette`) reads `theme.css` and
  checks table completeness / parsing / leftovers, Full-is-identity, depth-tier ordering, text
  ≥ 4.5:1, every dimmer preset and the floor, night's no-op range, preset clamping and the halo
  polarity. The CSS block parser was extracted to `scripts/css-blocks.mjs` and
  `check-token-parity.mjs` now imports it (one parser, two gates).

## Verified Gates (2026-12-18, Tile Manager Sandbox Phase 7)

- `npx tsc --noEmit` → exit 0 · `npm run check:tokens` → 130 declarations across 4 blocks ·
  `npm run check:settings` → 6 sections agree · `npm run check:palette` → OK, 3 schemes
  (day text 17.04:1 · rim 5.71 · hazard 2.84 · navaid 1.13; dusk 16.72 / 5.02 / 3.00 / 5.81;
  night 10.23 / 2.00 / 1.25 / 1.59) · `npm run build` → 86 modules, built in 2.04 s
  (`index-B578iWY1.js` 1,383.08 kB; CSS 102.23 → 103.30 kB), docs bundle 40 files 0.88 MB.
- Native smoke (`npm run tauri:dev`): `[chart] MapLibre map created`, `protocol routepro-tile://
  registered`, `style built for archive f9ad96db76ef5473 (day)`, `view centred on archive
  f9ad96db76ef5473` once, tile `z9/87/205` (1,283 B), backdrop `z4/2/6` (267 B); 26 new log lines
  with **0** ERROR/WARN/map-error/failed/CSP/external lines.
- **Owed (Rule 6 — no input automation here):** click through Day → Dusk → Night and the dimmer
  presets for one `[chart] palette applied scheme=… brightness=…` line per change and no repeated
  `view centred` line; visual pass (Day/Dusk/Night side-by-side at z9/z13/z14, hazard and navaid
  rim legibility at night, dimmer minimum on each scheme); packaged `npm run tauri build`.
- **Scope:** no `src-tauri/`, `V004`, `capabilities/default.json`, `chartProtocol.ts`, `chart.ts`
  or `AppSettings` change; no new dependency, capability or primitive.
- **Delegate review (`10-chart-palette-delegate-review.md`):** `ocr delegate preview --commit
  9963b94` → 11 reviewable / 15 total files; 3 rule groups (JS/TS, CSS/default, `package.json`);
  `ocr review` failed with the recorded OpenRouter provider error. Two findings fixed in the
  follow-up commit — **P1** a ref write during render (now a `useLayoutEffect` sync), **P2**
  unexplained type casts in `applyStylePaint` / `readChartPalette`. Gates re-run green (`tsc` 0,
  `check:palette` OK, `check:tokens` 130/4, vite build 86 modules, `index-BSguaPc6.js`
  1,383.11 kB, CSS 103.30 kB unchanged).

## What Works — Instrument Panel & Telemetry (2026-12-18, Phase 8)

- **Conventions codified (`ui-standards.md` §7 + Rule 7).** Four rules for the chart surface, the
  status bar and any future live readout — telemetry vs. alert badges, zero-reflow readouts,
  floating HUD discipline, scheme-safe chrome — mirrored into `MASTER_GUARDRAILS.md` Rule 7 and
  `.cline/rules/tauri-standards.md` Rule 7, with two checklist items and the `Badge` inventory row
  narrowed to "actionable states, faults and warnings only".
- **Facts row is telemetry, not pills.** `ChartView.tsx` renders title / archive ID / zoom range /
  compression as plain text with hairline `--border` dividers and a teal 7 px LED soundings lamp
  (`aria-hidden`); the five read-only `Badge`s are gone and the three warning `Badge`s (below
  scale, outside coverage, no archive) stay beside their *Return to chart* action.
  `AppStatusBar.tsx` demoted the mode readout to plain text (`app__statusbar__mode`); `Badge` is
  left with the offline-preview warning flag only.
- **Zero-reflow readouts.** `font-variant-numeric: tabular-nums` + fixed `ch` slots on the
  status-bar counter (10ch), stat value (min 5ch), mode readout (min 10ch), the fact values and
  every HUD slot (lat 9ch / lon 10ch / zoom 4ch / scale 13ch).
- **Floating cursor HUD.** A `.chart-hud` capsule inside the new `.chart-view__map-frame` wrapper —
  a **sibling** of the MapLibre container so React never reconciles into MapLibre's DOM —
  `pointer-events: none`, inset `--space-3`, `aria-hidden="true"`, rAF-coalesced `mousemove` /
  `mouseout` / `move` listeners writing `textContent` through four refs (no React state per pointer
  event; cleanup cancels the rAF). Chrome reads `--chart-sea` / `--chart-text` / `--chart-rim` so
  Day / Dusk / Night keep their measured contrast floors; scheme-following only (the dimmer
  repaints the map layers, not the HUD).
- **`src/chartTelemetry.ts` (new, pure — no DOM, no MapLibre, no logging):** `formatLatitude` /
  `formatLongitude` (DD°MM.M′N|S / DDD°MM.M′E|W, fixed 9 / 10 chars, carry-safe rounding),
  `formatZoom` (4 chars), `metresPerPixel`, `scaleDenominator` (96 dpi CSS reference),
  `formatScale` (two-significant-figure `1:N`, monotonic with zoom), `TELEMETRY_PLACEHOLDER` `—`.
- **New gate:** `scripts/check-chart-telemetry.mjs` (`npm run check:telemetry`) — fixed-width
  formatting invariants, placeholder-not-zero, CSS mechanics (`pointer-events: none`, tabular
  slots, `--chart-*` chrome, no raw colour literal), and the Badge-for-warnings rule in
  `ChartView.tsx` / `AppStatusBar.tsx`.

## Verified Gates (2026-12-18, Instrument Panel & Telemetry / Phase 8)

- `npx tsc --noEmit` → exit 0 · `npm run check:tokens` → 130 declarations across 4 blocks ·
  `npm run check:palette` → OK (3 schemes) · `npm run check:settings` → 6 sections agree ·
  `npm run check:telemetry` → "Chart telemetry OK — lat 33°17.4′N · lon 118°16.2′W · zoom 09.0 ·
  scale 1:970,000; HUD pointer-events:none + tabular-nums + ch slots + --chart-* chrome; Badge
  reserved for warnings." · CSS structure check: `theme.css`, `ui.css`, `App.css` clean.
- `npm run build` → exit 0: 87 modules transformed, built in 796 ms; `index-CVAWTUyN.css`
  105.30 kB (+2.00 kB), `index-D3EMSQXr.js` 1,386.60 kB; docs bundle 40 files / 0.88 MB.
- `cargo check --all-targets` → exit 0, **0 warnings** (2.96 s) · `cargo test --lib` → **129
  passed; 0 failed; 2 ignored** (matches the last recorded 129 / 2).
- Native smoke (`npm run tauri:dev`, fresh controlled session started after stopping the running
  dev tree to clear the `tauri-build` resource lock): 26 new log lines — settings loaded, dev
  server reachable at `localhost:1420`, db schema v3, archive `f9ad96db76ef5473` active,
  `dashboard window booted`, `[chart] MapLibre map created`, `view centred` once, `style built …
  (day)`, chart tile `z9/87/205` (1,283 B), backdrop `z4/2/6` (267 B); **0** ERROR/WARN/map-error/
  failed/CSP/external lines.
- **Owed (Rule 6 — no input automation here):** operator visual pass — facts row plain text +
  dividers + soundings lamp, cursor capsule bottom-left updating lat/lon and zoom/scale, click-
  through over the map, capsule re-theming Day/Dusk/Night, status-bar long-value stability;
  packaged `npm run tauri build` not re-run (no Rust change).
- **Scope:** no `src-tauri/`, `V004`, `capabilities/default.json`, `chartProtocol.ts`, `chart.ts`,
  `src/types.ts` or `AppSettings` change; no new dependency, capability, token or UI primitive.
- **Delegate review (`11-chart-telemetry-delegate-review.md`):** `ocr delegate preview` (workspace)
  → 6 reviewable / 9 total files, 3 rule groups (package.json, CSS/default, JS/TS); `ocr review`
  failed with the recorded OpenRouter provider error. One Low finding fixed — **P1** the rAF
  assertion was satisfied by the pre-existing dimmer effect, now anchored on
  `hudFrame = requestAnimationFrame(`; gates re-run green (`tsc` 0, `check:telemetry` OK).

## What Works — HUD Layout & Nautical Scale Bar (2026-12-18, Phase 8.1)

- **Dedicated HUD surface token (Route A).** `--chart-hud-surface` joins the `--chart-*` table:
  day `#ffffff` in `:root`, dusk `#0f1b21` and night `#0e1519` in the scheme blocks, mirrored into
  `docs-site/src/css/tokens.css` (`check:tokens` 130 → **133 declarations across 4 blocks**).
  `.chart-hud` reads it as its ground (ink `--chart-text`, hairline `--chart-rim`), so Day is a
  crisp white plate and Dusk/Night are dark low-glare plates; measured ink 21.00 / 13.94 / 8.98:1
  and rim 7.04 / 4.19 / 1.76:1 on the surface. Registered in `CHART_TOKEN_ROLES` + `CHROME_ROLES`
  (`src/chartPalette.ts`) — `check:palette` reports **13 scheme roles + 4 fixed tokens**, and the
  dimmer leaves the HUD at full calibration.
- **Capsule centered, slots reordered.** `.chart-hud` is centered along the bottom of
  `.chart-view__map-frame` (`inset-inline-start: 50%; transform: translateX(-50%)`, bottom inset
  `--space-3`) and reads **Zoom | Lat | Lon | Scale** — cursor pair in the middle, camera readouts
  flanking it — with `tabular-nums`, the fixed `ch` slots, `pointer-events: none` and
  `aria-hidden` unchanged.
- **Nautical scale bar.** `ChartView` mounts MapLibre v6's own `ScaleControl` at `bottom-left` with
  `unit: "nautical"` (default `maxWidth: 100`); `App.css` styles
  `.chart-view__map .maplibregl-ctrl.maplibregl-ctrl-scale` from the same three HUD tokens (1px
  `--chart-rim` bracket, `--chart-hud-surface` ground, `--chart-text` ink, `--space-3` inset,
  `pointer-events: none`), leaving the control's inline width untouched because the bar length is
  the scale.
- **Gate extended.** `scripts/check-chart-telemetry.mjs` asserts the centered HUD declarations, the
  `--chart-hud-surface` ground, the scale-bar token rule + no raw colour, the Zoom | Lat | Lon |
  Scale markup order and the `ScaleControl({ unit: "nautical" })` / `"bottom-left"` mount.

## Verified Gates (2026-12-18, HUD Layout & Nautical Scale Bar / Phase 8.1)

- `npx tsc --noEmit` → exit 0 · `npm run check:tokens` → **133 declarations across 4 token blocks** ·
  `npm run check:palette` → OK (3 schemes, 13 scheme roles + 4 fixed tokens, 3 dimmer presets,
  1.04 tier floor) · `npm run check:telemetry` → OK (centered HUD + `--chart-hud-surface` chrome +
  nautical ScaleControl) · CSS structure check: `theme.css`, `ui.css`, `App.css` brace-balanced,
  no nested rules outside keyframes · built-bundle audit: scale selector + 3 `--chart-hud-surface`
  declarations present, no mis-scoped `.ui-` selectors, `.chart-hud` lowered to
  `:not(:lang(RTL)){left:50%}` + `transform:translate(-50%)`.
- `npm run build` → exit 0: settings parity 6 sections; docs `[SUCCESS]`, 40 files / 0.88 MB
  bundled; 87 modules, 586 ms; `index-DVGEEBhb.css` 105.81 kB (+0.51 kB), `index-BSmFWbni.js`
  1,388.31 kB.
- Native smoke (`npm run tauri:dev`, fresh controlled session after stopping the stale
  `npm run tauri dev` tree that held the debug binary — mistakes §24): 26 new log lines — settings
  loaded, dev server reachable at `localhost:1420`, db schema v3, archive `f9ad96db76ef5473`
  active, `dashboard window booted`, `[chart] MapLibre map created`, `view centred` once, `style
  built … (day)`, chart tile `z9/87/205` (1,283 B), backdrop `z4/2/6` (267 B); **0**
  ERROR/WARN/map-error/failed/CSP/external lines.
- **Owed (Rule 6 — no input automation here):** operator visual pass — centered capsule + slot
  order, Day/Dusk/Night capsule + scale bar re-theming, scale-bar width tracking zoom, scale bar
  not blocking map drags, narrow-width overlap check (~410 px capsule vs bottom-left scale bar
  below ~650 px, accepted for this commit); packaged `npm run tauri build` not re-run (no Rust
  change).
- **Scope:** one new `--chart-*` token (+ docs mirror + palette role); no `src-tauri/`, migration,
  capability, dependency or UI primitive change.

## What Works — Left Floating Setup Drawer (2026-12-18, Phase 9)

- **One drawer vocabulary, extended.** `ContextDrawer` gained `side` (`left` mirrors the hairline
  and the grip tab), `placement` (`flow` default; `overlay` floats inside the positioned parent),
  `width` (`panel` 420/720 · `rail` 56 · `rail-expanded` 224 · `section` 320, all gated on `--open`),
  `header` override, `onBack` / `backLabel` leading chevron and `showMaximize`.
- **`SetupDrawer.tsx` (new) mounted on the chart surface.** `ChartView` renders it inside
  `.chart-view__map-frame` as a sibling of the MapLibre container — an overlay that never resizes
  the canvas. Three states `closed → rail (icons | expanded) → section` via a pure reducer;
  `returnRailMode` preserves whichever rail state opened the section, so the top chevron returns
  there. `ChartDisplay` stays local to `ChartView`.
- **Pointer-capture handle.** Left-edge `<button>` (12 × 72 px tab, 24 px+ hit area, rounded toward
  the map) with `setPointerCapture`; movement under the 8 px threshold is a click (`closed ↔ rail`),
  a longer drag opens right / closes left, and a suppress flag stops the browser's follow-up click
  from toggling twice. Hover raises `--border-strong`, `:focus-visible` adds `--accent-bright` over
  the global outline, tooltip = native `title`.
- **Esc ladder & focus restoration.** The Escape listener exists only while open and claims Escape
  alone (`section → rail → closed`, skips `defaultPrevented`); closing from inside the panel returns
  focus to the handle, opening a section focuses the back chevron, stepping back focuses the rail
  entry the section came from.
- **Six honest stub sections.** Display, Depths, Text & Symbols, Charts, Vessel Setup and WRT
  Settings render one `ui-hint` sentence each — no fake controls, no data access (Rule 8).
- **Gate/records.** `ui-standards.md` §1/§4d and `MASTER_GUARDRAILS.md` Rule 7 updated; delegate
  review `tile-sandbox-eval/12-setup-drawer-delegate-review.md` (nested ternaries fixed).

## Verified Gates (2026-12-18, Left Floating Setup Drawer / Phase 9)

- `npx tsc --noEmit` → exit 0 · `npm run check:tokens` → **133 declarations across 4 token blocks
  (unchanged)** · `npm run check:palette` → OK (3 schemes, 13 scheme roles + 4 fixed tokens, 3
  dimmer presets, 1.04 tier floor) · `npm run check:settings` → 6 sections agree ·
  `npm run check:telemetry` → OK unchanged · CSS structure check: `theme.css`, `ui.css`, `App.css`
  brace-balanced, no unexpected nesting outside keyframes · bundle audit: all 10 new selectors
  emitted, 20 new rules carry no raw colour, no mis-scoped `.ui-` selectors, shipped JS carries the
  handle/back/stub strings.
- `npm run build` → exit 0: settings parity 6; docs `[SUCCESS]`, 40 files / 0.88 MB; **89 modules**
  (was 87), 588 ms; `index-CQAYLiEe.css` **107.77 kB** (+1.96 kB), `index-D597bM5d.js`
  **1,395.70 kB** (+7.39 kB).
- Native smoke (`npm run tauri:dev`, fresh controlled session after stopping the operator's live dev
  tree — mistakes §24): **26 new log lines** (1,165 → 1,191) — settings loaded, dev server reachable
  at `localhost:1420`, db schema v3, archive `f9ad96db76ef5473` active, `dashboard window booted`,
  `[chart] MapLibre map created`, `view centred` once, `style built … (day)`, chart tile
  `z9/87/205` (1,283 B), backdrop `z4/2/6` (267 B); **0** ERROR/WARN/map-error/failed/CSP/external
  lines. Dev tree stopped afterwards.
- Delegate review: `ocr delegate preview` → 4 reviewable / 4 total (+526/−29); `ocr delegate rule`
  → 2 groups (CSS / TS); `ocr review --audience agent` failed with the recorded OpenRouter config
  error. One host finding fixed (two nested ternaries → if/else chain + `drawerWidthFor`); gates
  re-run green after the fix.
- **Owed (Rule 6 — no input automation here):** operator visual/interaction pass — handle click vs
  drag, hover/focus states, tooltip, rail icons ↔ expanded, section open/back/close, Esc ladder,
  focus restoration, Day/Dusk/Night legibility, and overlap of the open overlay with the
  bottom-left scale bar / centered HUD capsule at narrow widths; packaged `npm run tauri build`
  not re-run (no Rust change).
- **Scope:** no `src-tauri/`, migration, capability, `AppSettings`, dependency or token change.


## What Works — Display Setup Section & Adaptive Scale Ruler (2026-12-18, Phase 10)

- **Display section wired.** New `src/components/SetupDisplaySection.tsx` renders the Day / Dusk /
  Night `RadioGroup` and the brightness `Slider`; `SetupDrawer` now takes `display` +
  `onDisplayChange` props from `ChartView`, which keeps `ChartDisplay` state, the scheme-owned
  `setStyle` and the paint-only rAF dimmer untouched (M1 preserved). The old on-screen
  `.chart-view__controls` row and its Night note are gone; the top facts/actions bar and the data
  note stay in normal flow (full-bleed canvas extents are the next phase).
- **Brightness slider with a safe floor.** `BRIGHTNESS_PRESETS` / `BrightnessPreset` removed;
  `chartPalette.ts` exports `BRIGHTNESS_STEP` (0.05) plus `BRIGHTNESS_PERCENT_MIN/MAX/STEP`
  (35 / 100 / 5) derived from `BRIGHTNESS_MIN` / `BRIGHTNESS_MAX`. The slider is 35–100% in 5%
  steps; `withScheme` is the single clamp, so the chart never dims to black. Night is the no-op
  `{1,1}` range: the slider is disabled at 100% with the note "Night is already the dimmest S-52
  palette — brightness is held at 100%."
- **New `Slider` UI primitive (Rule 7 §5).** `src/components/ui/Slider.tsx` — native
  `<input type="range">` inside the shared `ui-field` / `FieldHeader` chrome, fixed `tabular-nums`
  readout (`4ch`, `aria-hidden`), `aria-valuetext`, `ui-slider*` styles in `ui.css` (tokens only;
  track 6 px border-box so the 16 px thumb sits centred at `margin-block-start: -5px`), exported
  from the barrel. Inventories updated in `MASTER_GUARDRAILS.md` Rule 7, `tauri-standards.md`
  Rule 7, `ui-standards.md` §4 (+ mounted-from-the-start note) and `decisionLog.md`.
- **Full-brightness bailout (`Alt+Shift+B`).** `ChartView` window `keydown` ignores
  `defaultPrevented` / repeats, requires `altKey && shiftKey && !ctrlKey && !metaKey` and
  `event.code === "KeyB"`, records `[chart] brightness bailout — restored 100% from N%` and sets
  `withScheme(scheme, BRIGHTNESS_MAX)`. Only `display` changes, so the paint-only effect applies it;
  no `setStyle`, no `jumpTo`, no MapLibre pan/zoom key collision. Documented in the Display hint.
- **Rail legibility.** `.setup-drawer__entry` min-block-size 40 px, `.setup-drawer__glyph`
  `var(--text-lg)`, `.setup-drawer__label` `var(--text-sm)` — 56 px icon column intact.
- **Adaptive nautical ruler (replaces `ScaleControl`).** `chartTelemetry.ts` gained
  `METRES_PER_NAUTICAL_MILE` (1852), `nauticalMilesPerPixel`, `formatNauticalMiles`,
  `nauticalScaleBar` (1-2-5 × 10ⁿ, `null` when unstateable or under `CHART_SCALE_MIN_WIDTH_PX`
  48), `CHART_SCALE_MAX_SPAN_RATIO` (0.4) and `CHART_SCALE_SEGMENTS` (4). `ChartView` renders
  `.chart-scale` as a sibling of the MapLibre container (`aria-hidden`, label + 4
  `.chart-scale__seg` spans), measures the span between its left edge and the centered `.chart-hud`
  capsule with a `ResizeObserver` on `.chart-view__map-frame` (plus `move` for pan/zoom), caps at
  40% of the frame, writes `style.inlineSize` + label text imperatively in an rAF, and hides via
  `data-empty`. `App.css` `.chart-scale*` uses `--chart-hud-surface` / `--chart-text` /
  `--chart-rim` only, `pointer-events: none`, alternating `:nth-child(even)` rim segments with rim
  tick dividers; the old `.maplibregl-ctrl-scale` override was removed.
- **Gates updated.** `check-chart-palette.mjs` checks the 35–100% step-5 grid and reports
  `35–100% dimmer (step 5%)`; `check-chart-telemetry.mjs` checks the nautical helpers,
  `.chart-scale*` CSS, no `ScaleControl`, `ResizeObserver`, 4 segments, `aria-hidden`,
  `SetupDrawer` props, no `chart-view__controls`, bailout wiring and `Alt+Shift+B` in
  `SetupDisplaySection`.
- **Rules/docs:** `ui-standards.md` §1/§4/§4d/§7.3/§7.4, `MASTER_GUARDRAILS.md` Rule 7,
  `tauri-standards.md` Rule 7, `tile-sandbox-eval/TODO.md` Phase 10,
  `tile-sandbox-eval/13-display-scale-delegate-review.md`.
- **Owed (Rule 6 — no input automation here):** visual/interaction pass — slider floor at 35%
  (never black), Night disabled slider + note, `Alt+Shift+B` with the map focused (no recentre),
  rail glyph/label legibility, ruler tracking zoom/pan, hiding in narrow frames, Day/Dusk/Night
  re-theming, no overlap with the centered HUD capsule; packaged `npm run tauri build` not re-run.
- **Scope:** no `src-tauri/`, migration, capability, `AppSettings`, dependency or token change
  (`check:tokens` stays 133/4); `ChartDisplay` stays in `ChartView`.


## Verified Gates (2026-12-18, Display Setup Section & Adaptive Scale Ruler / Phase 10)

- `npx tsc --noEmit` → exit 0 · `npm run check:tokens` → 133 declarations across 4 token blocks
  (unchanged) · `npm run check:palette` → OK (3 schemes, 13 scheme roles + 4 fixed tokens,
  **35–100% dimmer (step 5%)**, 1.04 tier floor) · `npm run check:settings` → 6 sections agree ·
  `npm run check:telemetry` → OK (ruler 10 nm, adaptive ResizeObserver) · CSS brace depth 0 for
  `theme.css` / `ui.css` / `App.css` · bundle audit: all new `.chart-scale*` / `.ui-slider*` /
  `.setup-drawer__glyph` selectors emitted, `.chart-view__controls` and the maplibre scale override
  gone, no raw colour in the new blocks, no mis-scoped `.ui-` selectors, JS carries `Alt+Shift+B`.
- `npm run build` → exit 0: settings parity 6; docs `[SUCCESS]`, 40 files / 0.88 MB; **91 modules**
  (was 89), 638 ms; `index-Cn01TGTf.css` **109.87 kB** (+2.10 kB), `index-CkcX5I4C.js`
  **1,396.88 kB** (+1.18 kB).
- Native smoke (`npm run tauri:dev`, fresh controlled session after stopping the operator's live dev
  tree — mistakes §24): **26 new log lines** (1,385 → 1,411) — `dashboard window booted —
  http://localhost:1420/`, `[chart] MapLibre map created`, `view centred on archive
  f9ad96db76ef5473` once, `style built … (day)`, backdrop `z4/2/6` (267 B), chart `z9/87/205`
  (1,283 B); **0** ERROR/WARN/map-error/failed/CSP/external. Controlled tree stopped afterwards.
- Delegate review: `ocr delegate preview` → 11 reviewable / 14 total (+774/−174); `ocr delegate rule`
  → 2 groups (JS/TS · CSS/default); `ocr review --audience agent` failed with the recorded
  OpenRouter config error. Host finding **P1** fixed (slider track 6 px so the thumb offset is
  centred under `border-box`) with gates re-run green; report
  `tile-sandbox-eval/13-display-scale-delegate-review.md`.


## What Works — Full-Bleed Chart, Frameless Ruler & Chart Status Strip (2026-12-18, Phase 11)

- [x] **Full-bleed chart extents.** `.app { height: 100% }`, `.workspace` loses its centring/padding,
  `.chart-view` is a `flex: 1 1 auto` column, `.chart-view__map-frame` is `position: relative; flex:
  1 1 auto; min-block-size: 0`, and `.chart-view__map` is `position: absolute; inset: 0` with no
  border, radius or `clamp()` height. The in-flow `.chart-view__bar` and `.chart-view__note` are
  retired; the chart's notices overlay the frame (`.chart-view__notices`, top-right, shrink-to-fit,
  `z-index: 100` below the drawer's 500), so an appearing warning never resizes the canvas.

## Verified Gates (2026-12-18, Phase 12 — Chrome consolidation & theme integration)
- `npx tsc --noEmit` → **exit 0** (after the host-review fixes: nested ternary removed, error posts
  via `postMessage`, `openSettings` failure uses a persistent danger `Toast`).
- `npm run check:tokens` → **exit 0** — `Token parity OK — 133 declarations across 4 token block(s) match.`
  (no token change).
- `npm run check:palette` → **exit 0** — `Chart palette OK — 3 schemes, 13 scheme roles + 4 fixed
  tokens, 35–100% dimmer (step 5%), 1.04 tier floor; themeForScheme day→light, dusk/night→dark
  mirrored in settings.rs.`
- `npm run check:settings` → **exit 0** — `Settings parity OK — 6 sections agree across tabs.ts,
  settings_window.rs, SettingsWindow.tsx and the pane barrel (default: appearance).`
- `npm run check:telemetry` → **exit 0** — retired header (`app__topbar`) gone; persisted display +
  derived UI theme; `SetupDrawer` Workspace section wired; readouts retired.
- `npm run build` → **exit 0**: docs `[SUCCESS]` + `[docs] bundled 40 file(s), 0.88 MB → public/docs`;
  **91 modules**; `index-CWamiG8a.css` **109.14 kB**; `index-w7nybucD.js` **1,400.01 kB**.
- CSS structure validator: theme depth 1, ui/App depth 2 (the documented `@media`/keyframes), braces
  balanced. Bundle audit: `.app__topbar` / `.app__title` / `.chart-view__bar` / `.chart-view__note` /
  `.app__statusbar__mode` absent; no mis-scoped `.ui-` selectors; `MainHeader` absent from the JS
  chunk; `Vessel settings`, `Documentation`, `Workspace`, `chart_scheme` present.
- `cargo check --all-targets` → **exit 0**, zero warnings (live dev tree stopped first — mistakes §24).
- `cargo test --lib` → **134 passed, 0 failed, 2 ignored** (129 → 134: five new `settings.rs` tests —
  legacy JSON defaults, unknown scheme fallback, brightness clamp/NaN, Night lock + dark theme,
  `theme_for_scheme` mapping).
- `npm run tauri:dev` (controlled fresh session, tree stopped afterwards): **25 new log lines**
  (2,055 → 2,080) — settings start line, `dev server reachable at localhost:1420`, schema version 3,
  chart store ready ("an archive is active"), `dashboard window booted`, protocol registered,
  `[chart] MapLibre map created` (StrictMode dev double-run), `[chart] view centred on archive
  f9ad96db76ef5473`, `[chart] style built for archive f9ad96db76ef5473 (day)`, first chart and
  backdrop tiles over IPC. **0** ERROR/WARN/map-error/failed/CSP/external; no leftover processes.
- Not run: `npm run tauri build` (packaged regression still owed); no migration, capability,
  dependency or token change.
- `ocr review --audience agent` failed with the recorded OpenRouter config error; delegate review 15
  written (`tile-sandbox-eval/15-chrome-consolidation-delegate-review.md`), P1/P2/P3 fixed and gates
  re-run green.

- [x] **Frameless nautical ruler.** `.chart-scale` has no plate, border, radius or padding — just
  `--chart-text` ink, `pointer-events: none`, `aria-hidden`, and the alternating `--chart-rim` /
  `--chart-hud-surface` tick segments. The label is bold (`--weight-semibold`, 600) with a
  scheme-scoped halo (`--chart-halo-light` Day; `--chart-halo-dark` under `[data-chart-scheme="dusk"]`
  / `"night"`). No new token (`check:tokens` 133/4).
- [x] **Status bar → chart telemetry strip.** `Ready.`, the right-side `Theme` stat and the
  `Workspace` mode readout are gone. The left slot carries warning `Badge` flags (offline preview +
  chart: no archive / below scale / outside coverage); the right strip carries the steady chart
  telemetry (title · ID · zoom range · tile compression · soundings lamp) as plain text with
  hairline `app__statusbar__divider`s and `tabular-nums` slots. Live Zoom/Lat/Lon/Scale stay on the
  `.chart-hud` capsule (Option 1).
- [x] **Status contract.** `StatusState = { left, center: StatusMessage | null, chart: { flags,
  stats } }`; `right` removed, `postChart` added (unconditional slice replace), `postIdle` narrowed
  to `left`/`center` with a nullable-centre guard, `resetToIdle` clears to `null`. `StatusStat` gained
  `lamp?: boolean`.
- [x] **Pure composition.** `chartTelemetry.ts`: `ChartCoverageState`, `coverageNotice` (moved from
  `ChartView`), `chartStatusTelemetry(archive, coverage)` — warning flags typed `variant: "warning"`,
  stats in fixed order (`chart-title | chart-id | chart-zoom | chart-tiles | chart-soundings`), no
  stats when no archive, no fabricated values.
- [x] **Archive actions → Charts section.** New `SetupChartsSection.tsx` (record rows, coverage
  sentence, `Return to chart` + `Install` / `Swap chart archive…`); `SetupDrawer` takes
  `chart: SetupChartArchive` and routes `charts` (stub removed; four stubs remain).
- [x] **Gate updated.** `check-chart-telemetry.mjs`: chart-status telemetry composition checks,
  frameless ruler (negative plate/border/radius + bold label + light/dark halo), full-bleed map
  (`absolute` / `inset: 0` / no border-radius / no `clamp(`), retired selectors absent, status-bar
  divider/lamp slots, `ChartView` no `Badge` + `postChart`, `AppStatusBar` flags/stats/no mode,
  `App` no `Ready.`/Theme, `SetupDrawer` → `SetupChartsSection` wiring.
- [x] **Rules/docs:** `ui-standards.md` §1/§4d/§7, `MASTER_GUARDRAILS.md` Rule 7,
  `tauri-standards.md` Rule 7, `modes.ts` comment, `memory-bank/` records, `tile-sandbox-eval/TODO.md`.
- [x] **Gates:** `npx tsc --noEmit` 0 · `check:tokens` **133/4** · `check:palette` OK (13 scheme roles
  + 4 fixed) · `check:settings` 6 · `check:telemetry` OK · CSS structure clean · bundle audit clean ·
  `npm run build` **91 modules** (`index-B-wjq3yp.css` 109.55 kB; `index-B_tVXisU.js` 1,398.86 kB;
  docs 40 files / 0.88 MB) · `cargo check --all-targets` exit 0 · `tauri:dev` controlled smoke:
  **26 new log lines** (1,727 → 1,753), 0 ERROR/WARN.
- [ ] Operator-owed (Rule 6 — no input automation here): visual/interaction pass — edge-to-edge
  canvas with no rounded cutout, bold frameless ruler legible Day/Dusk/Night and clearing the centred
  HUD capsule + left-edge grip, Charts section install/swap/return actions, status strip content +
  warning badges (below-scale / outside / none), no reflow while panning/zooming, narrow-window
  truncation, `Alt+Shift+B` with the map focused (no recentre).
- [ ] Not run: `npm run tauri build`; no `src-tauri/`, migration, capability, `AppSettings`,
  dependency or token change; no live readouts in the strip (priority/eviction deferred).


## Verified Gates (2026-12-18, Full-Bleed Chart, Frameless Ruler & Chart Status Strip / Phase 11)

- `npx tsc --noEmit` → exit 0 · `npm run check:tokens` → "Token parity OK — 133 declarations across 4
  token block(s) match." (unchanged) · `npm run check:palette` → OK (3 schemes, 13 scheme roles + 4
  fixed tokens, 35–100% dimmer, 1.04 tier floor) · `npm run check:settings` → 6 sections agree
  (default: appearance) · `npm run check:telemetry` → OK (ruler 10 nm; frameless adaptive
  ResizeObserver ruler (bold label, scheme halo); full-bleed map; status strip chart telemetry
  (flags as Badges, stats as plain text + dividers); "Ready." / mode / Theme readouts retired).
- CSS structure: `theme.css` maxDepth 1, `ui.css`/`App.css` maxDepth 2 (only `@media`/keyframes
  bodies), braces balanced. Built-bundle audit (`index-B-wjq3yp.css`): `.chart-view__bar`,
  `.chart-view__note`, `.chart-view__facts`, `.chart-view__divider`, `.chart-view__lamp`,
  `.app__statusbar__mode` all absent; `.chart-scale{…}` carries no background/border;
  `.chart-scale__label` `font-weight:var(--weight-semibold)` + `text-shadow:0 1px 2px
  var(--chart-halo-light)`; `[data-chart-scheme=dusk|night] .chart-scale__label` →
  `var(--chart-halo-dark)`; `.chart-view__map{…position:absolute;top:0;bottom:0;left:0;right:0…}`;
  `.chart-view__map-frame{flex:auto;min-block-size:0;position:relative}`; the 10 descendant `.ui-`
  selectors are the pre-existing genuine container→child pairs (switch input/checked, toast-region,
  checkbox hover/boxed, combobox option, spinner size, settings rail active) — none new from App.css
  nesting.
- `npm run build` → exit 0: settings parity 6 → token parity 133/4 → docs `[SUCCESS]`, 40 files /
  0.88 MB → `tsc` → Vite **91 modules**, 1.52 s (`index-B-wjq3yp.css` 109.55 kB; `index-B_tVXisU.js`
  1,398.86 kB; maplibre worker 524.62 kB; docs 40 files / 0.88 MB).
- `cargo check --all-targets` → exit 0 (Rust untouched; run after stopping the live dev tree —
  mistakes §24).
- Native smoke (`npm run tauri:dev`, fresh controlled session after stopping the live dev tree):
  **26 new log lines** (1,727 → 1,753) — `dashboard window booted — http://localhost:1420/`,
  `[chart] MapLibre map created`, `view centred on archive f9ad96db76ef5473` once, `style built …
  (day)`, chart `z9/87/205` (1,283 B), backdrop `z4/2/6` (267 B); **0** ERROR/WARN/map-error/failed/
  CSP/external. Controlled tree stopped afterwards.


## Phase 11 follow-up — map container cascade fix + delegate review (2026-12-18)

- **Regression:** after Phase 11 the chart canvas was blank. Measured cause: `maplibre-gl.css`
  (imported in `ChartView.tsx`, bundled **after** `App.css`) declares
  `.maplibregl-map { position: relative }`, which tied on specificity with our
  `.chart-view__map { position: absolute; inset: 0 }` and won on order — the map container stayed
  in flow over its absolutely-positioned canvas and measured **900×0**. The HUD, frameless ruler,
  notices and drawer are siblings, so they rendered; the drawer's rail/section path was verified
  working in the same webview (handle hit-test, 56×621 rail, 320×621 section, `z=500`).
- **Fix:** `.chart-view__map-frame > .chart-view__map { position: absolute; inset: 0 }` (0,2,0,
  order-independent), `.chart-view__map { overflow: hidden; background: var(--surface-sunken) }`,
  gate updated to assert the compound selector + `inset: 0`. Measured after:
  `frame=900x621 map=900x621 canvas=1125x776 mapPos=absolute mapH=621.2px`, tiles `z9/87/205`
  1,283 B + backdrop `z4/2/6` 267 B.
- **Delegate review 14** (`ocr delegate preview` 10 reviewable / 17 total, +987/−341;
  `ocr delegate rule` two groups; `ocr review --audience agent` → recorded OpenRouter config error):
  P1 cascade fix, P2 derived Charts rows (`Type` = `tile_type`, `Soundings` = `present
  (SOUNDG.DEPTH)` / `none recorded`), P3 `status.tsx` docs; accepted-with-reason items recorded.
  Report `tile-sandbox-eval/14-full-bleed-delegate-review.md`.
- **Gates re-run green after the fixes:** `tsc` 0 · `check:tokens` 133/4 · `check:palette` OK ·
  `check:settings` 6 · `check:telemetry` OK · CSS structure + bundle audit clean · `npm run build`
  91 modules (`index-CuCpoKtQ.css` 109.59 kB; `index-CCCJ7Iba.js` 1,398.86 kB) ·
  `cargo check --all-targets` exit 0 · `tauri:dev` smoke 26 new lines (1,893 → 1,919), 0
  ERROR/WARN, controlled tree stopped.
- **Owed (Rule 6):** operator visual pass — chart now paints edge to edge at 900×621 (canvas
  1125×776 at DPR 1.25); framed ruler/HUD/drawer over the live tiles; `npm run tauri build` not
  re-run.

## Phase 13 — Light-Mode Grip Contrast + Catalog-First Chart Management v1 (2026-12-18)

- **13A:** `.ui-btn.context-grip` strengthened in place from tokens (`--surface-card`,
  `--border-strong`, `--shadow-raised`; hover `--accent`) — no `[data-theme]` branch; border
  1.20:1 → 2.08:1 on the Day sea; `check:telemetry` asserts it.
- **13B:** V004 `chart_archives` (inventory + single active flag via partial unique index; legacy
  `active.json` migrated once and never written) and V005 `chart_catalog` / `chart_catalog_entries`;
  new Rust modules `chart_manifest` (validation + `KNOWN_KINDS`), `chart_inventory` (SQL),
  `chart_catalog` (filters + dry-run plan), `chart_acquire` (containment, SHA-256/size, stage),
  `chart_catalog_api` (five commands); `chart_store` rewritten around the DB inventory, multi-install
  retention and one-transaction install+rename; `sha2 = "0.11"`. Front end: `src/chart.ts` guarded
  door (5 functions), `ChartCatalogModal.tsx` (`Modal lg`: filters, multi-select, Review → dry-run,
  installed list with `Use`), Charts section buttons (`Chart catalog…`, `Install chart archive
  file…`), `chart_stale_after_days` preference in Appearance; `CHART_STYLE_SLOTS` +
  `CHART_STYLE_SLOT_ORDER` in `chartStyle.ts`; new gate `scripts/check-chart-catalog.mjs`
  (`npm run check:catalog`).
- **Gates:** `tsc` 0 · `check:tokens` 133/4 · `check:palette` OK · `check:settings` 6 ·
  `check:telemetry` OK · `check:catalog` OK · CSS depth 1/2/2 balanced · bundle audit (92 modules;
  CSS 110.17 kB; JS 1,419.79 kB) · `cargo check --all-targets` 0 warnings · `cargo test --lib`
  **157 passed, 0 failed, 2 ignored** · `tauri:dev` controlled smoke **27 new lines (2,129 → 2,156)**:
  V004/V005 applied (schema 5), legacy pointer migrated, archive active, tiles served, 0 ERROR/WARN.
- **Delegate review 16:** 28 reviewable / 31 total; 4 host fixes (dead re-export, non-atomic catalog
  read, stale comment, numeric parse); report
  `tile-sandbox-eval/16-chart-catalog-delegate-review.md`.
- **Owed (Rule 6):** operator visual/interaction pass — grip contrast on Day/Dusk/Night, catalog
  modal (filters, multi-select, review summary, install, Use), `npm run tauri build` not re-run.
- **Deferred (named):** remote manifest `url` fetch (reserved schema value, refused); uninstall /
  remove installed archive; text-search filter; cell-code field.

## Symbol-pack demand audit — Gulf of America (LA/TX) (2026-12-18)

- **Audit:** `scripts/chart-pipeline/audit-symbol-demand.mjs` over 8 staged NOAA ENC cells
  (`US5MSYBA`, `US5HOUCH`, `US5CRPBB`, `US4TX1MK`, `US4TX1MM`, `US3LA1BC`, `US3LA1CD`, `US3TX1DC`)
  — **7,723 features, 82 S-57 layers**; layer/feature histogram + attribute histograms for 35
  symbol-bearing classes; 0 unmapped features.
- **Manifest:** `src/assets/symbols/symbol-manifest.json` (`routepro-gulf-symbols` v1,
  schema_version 1, z14 tile hits) — **81 candidates: 52 core icons** (tier 1: 30, tier 2: 22),
  24 `pruned_zero_hit`, 5 `pruned_out_of_region` (ice/polar; cardinal buoyage measured zero).
  Required fields `symbol_id`, `tier`, `pivot`, `tile_hit_count`, `status` + label/family/
  feature_count/s57.
- **Gate:** `npm run check:symbols` (`scripts/check-symbol-manifest.mjs`) — OK.
- **Evidence:** `tile-sandbox-eval/17-symbol-demand-audit.md`, `tile-sandbox-eval/README.md` §11,
  gitignored `tile-sandbox-eval/scratch/symbol-audit/audit-report.json`.
- **Not done (named):** sprites not drawn; no converter whitelist change; no `chartStyle.ts` sprite
  wiring.

## Symbol sprite pack — Tier 1 + converter whitelist (2026-12-18)

- **Sprites (30/30 tier 1):** `src/assets/symbols/svg/<symbol_id>.svg` — original 24×24 SVGs
  (lateral buoys/beacons, safe-water, isolated-danger, four light colours, three wrecks, three
  obstructions, two platforms, four pipeline symbols, fairway, anchorage); palette tokens only
  (`--chart-*` roles + the `--chart-halo` pseudo-token → `haloFor(palette)`), no literal colour.
  `src/assets/symbols/sprite-manifest.json` locks `view_box`, `pixel_size: 24`, `pixel_ratio: 2`,
  `tint: chart-palette`, `counts` and per-sprite tier/pivot.
- **Colour roles:** `--chart-symbol-port`, `--chart-symbol-starboard`, `--chart-symbol-special`,
  `--chart-area` added to the day/dusk/night blocks of `theme.css`, mirrored in
  `docs-site/src/css/tokens.css`, registered in `CHART_TOKEN_ROLES`, dimmed in `resolvePalette`,
  floored at 1.5:1 in `CONTRAST_FLOORS` and `check:palette`'s `FLOORED`.
- **Runtime atlas:** `src/chartSymbols.ts` — Vite `?raw` glob of the SVG sources, token fill from
  the resolved `ChartPalette`, 2D-canvas raster at 48 px, `map.addImage(id, imageData, {pixelRatio:
  2})`; removes-then-adds on refresh, waits for `style.load`, palette-fingerprint keyed; failure is
  `logError`-recorded. `ChartView` calls it after each `setStyle` (`refresh: true`) and from the
  paint/dimmer path.
- **Style:** `chartStyle.ts` — `routeAreaLayers(palette)` (pipeline active/disused/overhead lines,
  pipeline-area/fairway/anchorage fill+outline in `palette.area`) and `symbolMarkLayers()` (30
  `chartSymbolLayer` specs, one per authored sprite, numeric-code filters; `icon-anchor: "center"`,
  `icon-allow-overlap`/`icon-ignore-placement`); the `lights` and `obstrn` circle marks gained
  filters so they only cover codes without a sprite; labels moved above the symbol layers.
- **Converter:** `scripts/chart-pipeline/convert-enc.mjs` WHITELIST 14 → 30 layers (TSEZNE, FAIRWY,
  ACHARE, RESARE, PIPARE, PIPSOL, PIPOHD, BOYISD, BOYSPP, OFSPLF, MORFAC, PILPNT, DAYMAR, TOPMAR,
  RTPBCN, FOGSIG) with the audit's attributes; `layerFields` now returns field types + geometry
  column; `projectionFor` projects list-typed (`String(JSON)`) attributes through the SQLite
  dialect (`CAST(json_extract(attr,'$[0]') AS INTEGER) AS attr`, `-mapFieldType String=Integer`)
  because the GeoPackage driver stores S-57 list codes as JSON strings.
- **Gate:** `npm run check:symbols` extended — sprite manifest shape/pack agreement, core-only
  sprites, tier/pivot parity, `svg/<id>.svg` file existence, orphan-SVG check, tier-1 completeness
  (hard fail), SVG `viewBox` + palette-only tokens + no colour literals, `chartStyle.ts`
  `icon:` ↔ sprite parity + `icon-anchor: center`, and manifest↔converter layer/attribute coverage
  (plus `["get", attr]` lookups ⊆ whitelist attributes). Tier-1 summary line reports
  `sprites 30 (tier 1 30/30, tier 2 0/22 — owed); 30 symbol layer(s), 30 converter layer(s)`.
- **Gates:** `npx tsc --noEmit` 0 · `check:tokens` **145/4** · `check:palette` OK (17 scheme roles +
  4 fixed) · `check:settings` 6 · `check:telemetry` OK · `check:catalog` OK · `check:symbols` OK ·
  `npm run build` **123 modules** (CSS 110.51 kB, JS 1,450.41 kB; docs 40 files / 0.89 MB) ·
  `cargo check --all-targets` exit 0 · `cargo test --lib` **157 passed, 0 failed, 2 ignored**.
- **Pipeline smoke (scratch):** `convert-enc.mjs --cells US5HOUCH,US4TX1MK` → 27 layers tiled
  (all new ones present), 0 clip notices, archive 795,873 B; decoded z13 tile carries numeric codes
  (`pipsol STATUS:4`, `fairwy RESTRN:21 TRAFIC:4`). `--cells US5CA1LC,US4CA1ER` → 10 layers,
  `validate-archive.mjs` **PASSED** (exit 0). (The LA/TX pair fails validate-archive's *fixture*
  check "harbour cell lies inside approach cell" — the two cells do not overlap; not a data fault.)
- **Native smoke:** `npm run tauri:dev` (a stale dev tree from 10:00 held `os error 32` and was
  stopped first) → **24 new log lines (2,192 → 2,216)**, including `[chart] 30 symbol image(s)
  registered at 24px ×2`, `style built for archive f9ad96db76ef5473 (day)`, tiles served; 0
  ERROR/WARN/map-error; tree stopped.
- **Owed (Rule 6):** operator visual pass of the glyphs in the webview (the installed archive
  predates the whitelist extension, so the new symbol layers have no features until an archive
  built by the extended converter is installed); Tier-2 sprites (22) + their style layers; the
  `ocr delegate` review report; `npm run tauri build` not re-run.


## Verified Gates (2026-12-19, Phase 14 Tier 2 — 52/52 sprites)
- `npm run check:symbols` → `Symbol manifest OK — pack routepro-gulf-symbols v1, 81 candidates:
  core 52 (tier 1 30, tier 2 22), pruned_zero_hit 24, pruned_out_of_region 5; 8 sample cell(s),
  z14 tile hits; sprites 52 (tier 1 30/30, tier 2 22/22); 57 symbol layer(s), 30 converter
  layer(s).`
- `npm run check:tokens` → 145 declarations / 4 blocks; `check:palette` OK (17 scheme + 4 fixed);
  `check:settings` 6; `check:telemetry` OK; `check:catalog` OK; `npx tsc --noEmit` exit 0.
- `npm run build` → exit 0; 145 modules; `index-DbXEwMse.css` 110.51 kB; `index-BRW6cqvO.js`
  1,472.35 kB; docs built (40 files / 0.89 MB).
- `cargo check --all-targets` → exit 0, zero warnings; `cargo test --lib` → **167 passed, 0 failed,
  2 ignored** (includes NOAA parser, source vocabulary, date/URL helpers, V006 migration,
  multi-source catalog, revision update-detection tests).
- `convert-enc.mjs` (8 LA/TX cells) → **30 layers, 9,017 features, 8,283,333 bytes**, 0 clip
  warnings. `validate-archive.mjs` → **Archive data gate PASSED** (5/5 soundings matched; zero
  duplicated features over US5HOUCH; 34 tiles over the harbour cell). Santa Barbara pair
  re-validated → **PASSED**.
- `npm run tauri:dev` controlled smoke → 45 log lines incl. `applied V006__chart_catalog_sources.sql
  (schema version 6)`, `52 symbol image(s) registered at 24px ×2`, 0 ERROR/WARN; tree stopped.
- Not run: `npm run tauri build`; operator visual pass (Rule 6); `ocr review --audience agent`
  failed with `provider "OpenRouter" is set but not configured in providers`.


## Verified Gates (2026-12-19, Phase 15 C2 — multi-source catalog & NOAA ENC adapter)
- `npx tsc --noEmit` exit 0; `npm run check:catalog` OK (V004/V005/V006, SOURCE_KINDS +
  PAYLOAD_FORMS mirrors, 6 catalog commands, reqwest only in `chart_download.rs`, CSP unchanged);
  `check:tokens` 145/4; `check:palette` OK; `check:settings` 6; `check:telemetry` OK;
  `check:symbols` 52/52.
- `npm run build` → exit 0; 145 modules; CSS 110.51 kB; JS 1,472.35 kB; docs 40 files / 0.89 MB.
- `cargo check --all-targets` → exit 0 zero warnings; `cargo test --lib` → **167 passed, 0 failed,
  2 ignored** (new: `chart_source` vocabulary/URL/date tests, `chart_source_noaa` parser matrix,
  revision update-state test, V005→V006 migration test, multi-source catalog round-trip).
- `npm run tauri:dev` controlled smoke → 45 log lines incl. `applied V006__chart_catalog_sources.sql
  (schema version 6)` and `52 symbol image(s) registered at 24px ×2`, 0 ERROR/WARN; tree stopped.
- Not run/owed: live **Check NOAA ENC catalog…** refresh in the native window (no input automation;
  live catalog structure measured 10.5 MB / 7,238 cells / 7,114 Active / 124 Cancelled); `npm run
  tauri build`; LLM delegate review (`ocr review` failed: OpenRouter provider not configured).


## Verified Gates (2026-12-19, Phase 15 C3 — downloader, progress/ETA/cancel, overwrite, receipt)
- `npx tsc --noEmit` exit 0; `npm run check:catalog` OK (7 commands; `reqwest` only in
  `chart_download.rs`; CSP unchanged; `Progress` bound to measured `total_bytes`; no timer;
  overwrite/pending fields; receipt flags); `check:tokens` 145/4; `check:palette` OK;
  `check:settings` 6; `check:telemetry` OK; `check:symbols` 52/52.
- `npm run build` → exit 0; 145 modules; CSS 110.67 kB; JS 1,476.90 kB; docs 40 files / 0.89 MB.
- `cargo check --all-targets` → exit 0 zero warnings; `cargo test --lib` → **175 passed, 0 failed,
  2 ignored** (new: ETA honesty, job registry cancel, progress DTO, entry-key safety, safe zip
  extraction incl. traversal/wrong-cell refusal, conversion receipt validation + hash mismatch,
  NOAA overwrite plan, receipt-gated NOAA install + overwrite, multi-source plan expectations).
- Converter receipt smoke: `convert-enc.mjs --bundle tile-sandbox-eval/scratch/enc/US5HOUCH
  --entry-id noaa-enc:US5HOUCH --revision 6.0 --out …/converted-smoke/noaa-enc_US5HOUCH_0156e25b.pmtiles
  --receipt-out …json` → 16 layers, 925 features, 155,101 bytes, 0 clip warnings; receipt
  `schema_version 1`, sha `b9f68a1b…`, bytes 155101, cells [US5HOUCH].
- `npm run tauri:dev` controlled smoke → 44 log lines: `schema version 6`,
  `52 symbol image(s) registered at 24px ×2`, dashboard booted, style built, first tiles served,
  0 ERROR/WARN; tree stopped.
- Not run/owed: interactive Check NOAA ENC catalog / Review → Install / Cancel click-through (no
  input automation); operator visual pass; `npm run tauri build`; docs-site update.


## Verified Gates (2026-12-19, catalog source merge + StrictMode/style-load fix)
- `npx tsc --noEmit` exit 0; `npm run check:catalog` OK (7 commands; `reqwest` only in
  `chart_download.rs`; CSP unchanged; merged adapter source list asserted via `SOURCE_ADAPTERS` /
  `registered_sources` / refreshable-source render); `check:tokens` 145/4; `check:palette` OK;
  `check:settings` 6; `check:telemetry` OK; `check:symbols` 52/52.
- `cargo check --all-targets` exit 0 zero warnings; `cargo test --lib` **175 passed, 0 failed,
  2 ignored** (the catalog view tests now assert `noaa-enc` is present and `refreshable` with 0
  entries both with no catalog and with only a local-file catalog row).
- `tauri:dev` smoke after the fix: 43 log lines — `protocol routepro-tile:// registered` once
  (idempotent), `MapLibre map created` twice (React StrictMode dev double mount, first map removed
  by cleanup), `style built for archive … (day)` once, `52 symbol image(s) registered at 24px ×2`,
  0 ERROR/WARN. The style effect skips the redundant empty rebuild, defers rebuilds until the
  current style is loaded, and uses `setStyle(..., { diff: false })` because an inline diff does not
  emit `style.load` (MapLibre source measured); the mid-load style-diff warning path is avoided.
  Recorded in `mistakes.md` §25.

## Verified Gates (2026-12-19, NOAA coverage defect is a per-cell skip)
- Live click-through failed on `cell US1GLBCR has coverage outside the world`; fixed by counting
  and logging per-cell coverage defects (`skipped_no_coverage`) while keeping structural XML /
  header / host failures all-or-nothing.
- `cargo check --all-targets` exit 0 zero warnings; `cargo test --lib` **176 passed, 0 failed,
  2 ignored**; `npm run check:catalog` OK.

## Verified Gates (2026-12-19, Combobox polish + NOAA README allowlist + install feedback)
- `npx tsc --noEmit` exit 0; `npm run check:catalog` OK (combobox opaque `--surface-raised` /
  no `--surface-overlay`, Combobox close-path assertions, `onArchivesChanged={syncChartStatus}`);
  `check:tokens` 145/4; `check:palette` OK; `cargo check --all-targets` exit 0 zero warnings;
  `cargo test --lib` **177 passed, 0 failed, 2 ignored** (NOAA bundle `ENC_ROOT/README.TXT`
  accepted beside `ENC_ROOT/<CELL>/…`; wrong root/traversal/oversize refused).

## Verified Gates (2026-12-19, NOAA bundle-root .txt skip rule)
- Live `US4LA1GK` download failed on `ENC_ROOT/USERAGREEMENT.TXT`; `extract_bundle` now skips
  depth-2 `ENC_ROOT/*.txt` files (not extracted) while refusing nested/other/non-txt roots and
  traversal/backslash/symlink/directory entries.
- `cargo check --all-targets` exit 0 zero warnings; `cargo test --lib` **177 passed, 0 failed,
  2 ignored**; `npm run check:catalog` OK.

## Verified Gates (2026-12-19, NOAA bundle-root CATALOG.031 skip)
- Live `US4LA1GK` download failed on `ENC_ROOT/CATALOG.031`; `extract_bundle` now skips
  depth-2 `ENC_ROOT/*.txt` and `ENC_ROOT/CATALOG.031` (case-insensitive) without extracting while
  keeping cell extraction strict and refusing nested/other roots, depth-1 files, `foo.exe`,
  traversal, backslashes, symlinks and directories.
- `cargo check --all-targets` exit 0 zero warnings; `cargo test --lib` **177 passed, 0 failed,
  2 ignored**; `npm run check:catalog` OK.

## Verified Gates (2026-12-19, backend-driven ENC conversion + live log modal)
- `chart_convert.rs`: pure `conversion_args` (explicit argv, no shell), Node/script resolution,
  streamed stdout/stderr, `CancelFlag` polling, exit status, `verify_converted` receipt gate;
  `convert_chart_bundles` / `cancel_chart_conversion` registered in `lib.rs` and routed through
  `src/chart.ts` (`convertChartBundles`, `cancelChartConversion`, `onChartConversionProgress`)
  emitting job-scoped `chart:conversion-progress`.
- `ChartConversionModal` (Progress bound to finished-entry counts, rolling log, Cancel, exact
  summary, **Install converted** gated on verified + no failures) opened from the pending
  conversion card / per-row Convert… in `ChartCatalogModal` (catalog `Modal` passes `inert`);
  `onInstalled` reloads the catalog and calls `onArchivesChanged`; `chart_conversion_auto`
  (default `false`) in `AppSettings`, `src/types.ts`, Settings → Appearance, `App` → `ChartView`
  → `ChartCatalogModal`.
- `npx tsc --noEmit` exit 0; `npm run check:catalog` OK (9 commands, conversion runner/modal
  contract, no shell, no polling, `.chart-conversion__log`); `npm run check:telemetry` OK;
  `check:tokens` 145/4; `check:palette` OK; `check:settings` 6; `check:symbols` 52/52;
  `cargo check --all-targets` exit 0 zero warnings; `cargo test --lib` **182 passed, 0 failed,
  2 ignored**.


## Verified Gates (2026-12-19, viewport-driven chart auto-switching — Step 1)
- `src/chartViewSwitch.ts`: pure `pickChartForView` (zoom band filter, centre containment, smallest
  extent = highest scale, active-first tie-break, viewport-overlap fallback) with helper exports
  `boundsContainCenter`, `boundsIntersect`, `zoomFitsArchive`, `boundsArea`, `boundsOverlapArea`.
- `ChartView.tsx`: 350 ms debounced `moveend`/`zoomend` evaluator → `activateInstalledChart`;
  `autoSwitchTargetRef` keeps the camera on auto-switch and dedupes requests; `programmaticMoveRef`
  ignores the `moveend` from the explicit-activation `jumpTo` and `returnToChart`'s `fitBounds`.
- `scripts/check-chart-view.mjs` (`npm run check:view`): 19 unit checks + wiring assertions.
- `npx tsc --noEmit` exit 0; `npm run check:catalog` OK; `npm run check:view` OK;
  `check:telemetry` OK; `check:tokens` 145/4; `check:palette` OK; `check:settings` 6;
  `check:symbols` 52/52; `cargo check --all-targets` exit 0 zero warnings; `cargo test --lib`
  **182 passed, 0 failed, 2 ignored**.

## Verified Gates (2026-12-20, Phase 0 — catalog Installed clarity + single stale definition)
- `chart_catalog.rs`: pure `stale_state(age_days, threshold_days)` (age only; `0` disables, `None`
  never stale, strict `>` boundary) beside `install_state_for`; `stale: bool` published on
  `ChartCatalogEntryInfo`; `build_view` uses the helper for `stale_only`; new test
  `stale_state_is_age_only_and_bounded` (None / threshold 0 / negative / boundary `==` / `>` /
  future date) plus `stale` assertions in the view-filter test.
- `chart_store.rs`: `ChartCoverage` carries `catalog_entry_id` + `source_revision` copied from the
  inventory row in `status()`; the catalog-install test asserts the entry join and the empty local
  revision.
- `src/types.ts` mirrors both fields and `stale: boolean`; `ChartCatalogModal.tsx` renders the Rust
  `stale` fact (no TS predicate), the bold `.chart-catalog__installed` scan cue, the demoted
  `Bundle downloaded` note, distinct Stale / Update available copy, and Installed-archives facts
  (`installedFacts` / `installedCatalogEntry`) with honest not-stated text for direct-file installs
  and out-of-view entries.  `src/App.css` adds `.chart-catalog__installed` (tokens only);
  `.cline/rules/ui-standards.md` §1 names the cue.
- `scripts/check-chart-catalog.mjs` §4b locks the single stale definition, the mirrors, the class
  tokens and the copy.
- Gates: `cargo test --lib` **187 passed, 0 failed, 2 ignored** (isolated `CARGO_TARGET_DIR`; the
  running dev app holds `src-tauri/target` — os error 32); `npx tsc --noEmit` 0; `npm run
  check:catalog` OK; `npm run check:telemetry` OK; `npm run check:view` OK (19 unit checks);
  `npm run build` OK; `git diff --check` clean.  Owed (Rule 6): operator visual pass of the catalog
  dialog in Day and Dusk/Night.

## Verified Gates (2026-12-20, commit `5451ca1` — catalog polish: combobox, installed cue, contrast)
- **Combobox (`src/components/ui/Combobox.tsx`):** the list anchors its active row on the current
  selection (`initialActiveIndex`) so Enter re-commits what the field shows instead of the
  "Any state" row 0; Enter with the list closed commits a typed value naming an option exactly
  (`optionForTypedText`); options commit on `click` with `mousedown` only preventing focus loss,
  so `suppressOpenRef` + `requestAnimationFrame` are gone and select / Escape / outside-click close
  synchronously; post-commit text selection runs in a `useLayoutEffect` keyed on a commit counter.
- **Installed cue:** `.chart-catalog__installed` moved into the catalog row head, right-aligned
  (`flex: 0 0 auto; margin-inline-start: auto; text-align: right; white-space: nowrap`) with
  existing tokens only (`--weight-bold`, `--accent-bright`).
- **Small-text contrast:** `--text-dim` / `--text-faint` raised in both themes (dark
  `#cbd5e1` / `#94a3b8`, light `#334155` / `#475569`), mirrored in `docs-site/src/css/tokens.css`;
  measured muted tiers now ≥ 4.5:1 on card, sunken and canvas in both themes (dark faint 3.07 →
  5.71 on card; light faint 4.76 → 7.58 on card, 4.34 → 6.92 on canvas).
- **Gates:** `git diff --check` clean; `npx tsc --noEmit` 0; `check:catalog` OK; `check:telemetry`
  OK; `check:view` OK (19); `check:tokens` OK (145/4); `check:palette` OK; `npm run build` OK.
  Review: `ocr review` still fails on OpenRouter config; `ocr delegate preview` (6/6 files) +
  rule pass applied manually.

## Verified Gates (2026-12-20, commit `ed30c96` — Phase 2 Sense/Decide/Apply + `vector_layer_zoom`)
- **Per-layer zoom metadata:** `ChartLayerZoom { id, min_zoom, max_zoom }` + `vector_layer_zoom`
  on `ChartMetadata` and `ChartArchiveInfo` (`src-tauri/src/chart.rs`); `parse_metadata` reads
  `vector_layers[].minzoom/maxzoom` as JSON numbers (clamped to `MAX_SUPPORTED_ZOOM`, `min <= max`,
  `log::warn!` on a malformed band); `ChartArchive::open` falls back to the archive header range,
  never 0.  Mirror in `src/types.ts` (Rule 11); `check-chart-telemetry` fixture extended.
  New test `per_layer_zoom_comes_from_metadata_and_falls_back_to_the_header`.
- **Extraction (behaviour-preserving, single active source):** `src/chartViewState.ts` (Sense),
  `src/chartDisplayPlan.ts` (Decide + Diff, `SwitchDecision`, structural `planKey`, `pending/
  programmatic/pinned/disabled` guards folded, `layerBands` from `vector_layer_zoom`),
  `src/chartDisplayApply.ts` (Apply: `readViewSnapshot`, `readAppliedDisplay`,
  `applyDisplayPlan`); `ChartView.tsx` delegates; `chartViewSwitch.ts` tie-break uses code-unit
  `compareArchiveId` (no `localeCompare`).
- **Gate:** `scripts/check-chart-display.mjs` (`npm run check:display`, **178 checks**): Sense
  clamping/antimeridian/coverage, plan determinism/idempotency, diff minimal-op, switch precedence,
  I1–I10 invariants, purity + wiring; `check:view` / `check:catalog` updated for moved wiring.
- **Gates:** `cargo test --lib` **188 passed, 0 failed, 2 ignored**; `npx tsc --noEmit` 0;
  `check:display` 178; `check:view` 19; `check:catalog` OK; `check:telemetry` OK; `check:palette`
  OK; `check:symbols` 52/52; `check:tokens` 145/4; `npm run build` OK; `git diff --check` clean.

## Verified Gates (2026-12-20, commit `7734aa0` — Session Scale Lock + metadata-driven zoom bands)
- **Scale Lock:** `DisplayIntent` carries `scaleLockEnabled` / `lockedArchiveId` /
  `lockedZoomBand`; `zoomBandFor(archive)` derives the band from `layerBands` (metadata
  `vector_layer_zoom`, clamped, header fallback); `scaleLockViolationFor` reports `below`/`above`
  without touching the camera; `chartPlanNotices` appends the warning `chart-scale-lock`
  ("Outside scale lock", "pan and zoom stay free"); `decideSwitch` emits `blockedBy: "scale-lock"`
  after `pinned` and before `auto-switch-disabled` (suppresses viewport auto-switch only).
  `ChartView` owns session `scaleLock` state + `toggleScaleLock`, re-locks on explicit archive
  change, derives the violation on `move` (state changes only on band crossing).  Charts section
  carries a `Toggle` with plain-text steady copy (no `Badge`).
- **Gate:** `check:display` **228 checks** (scale-lock boundary/violation/notice copy/order,
  precedence, planKey exclusion, metadata-driven floor/lock band, camera never clamped);
  `check:telemetry` requires the toggle copy.
- **Gates:** `cargo test --lib` 188 passed / 0 failed / 2 ignored (isolated `CARGO_TARGET_DIR`);
  `npx tsc --noEmit` 0; `check:display` OK (228); `check:view` OK (19); `check:catalog` OK;
  `check:telemetry` OK; `npm run build` OK; `git diff --check` clean.
- **Owed (Rule 6):** operator visual/interaction pass of the Scale lock toggle and the
  out-of-scale warning in Day/Dusk/Night (`npm run tauri:dev`).

## Verified Gates (2026-12-20, commit `f1775f4` — conversion watchdog, tree teardown, dual progress)
- **Runner (`src-tauri/src/chart_convert.rs`):** per-cell `elapsed_secs` / `idle_secs` on
  `ChartConversionProgress` (mirrored in `src/types.ts`), 1 s `heartbeat` events (no UI timers),
  one non-fatal `stall` warning after 60 s (`STALL_IDLE`) without stdout/stderr, optional
  `TMT_CONVERT_TIMEOUT_SECS` safety timeout (disabled by default; structured `timeout` event +
  failure), `terminate_child` (Windows `taskkill /PID <pid> /T /F` by explicit argv, then
  kill/reap) and `cleanup_job_staging` sweeping only that job's `.staging/convert-<job>-*` on
  cancel/timeout.  New tests: watchdog boundaries, timeout override parsing, timing fields,
  staging sweep.
- **UI (`chartPipeline.ts` + `ChartPipelineModal.tsx`):** pure `pipelineBatchIds`,
  `pipelineBatchProgress` (completed + failed + cancelled / total), `formatElapsedSeconds`,
  `pipelinePhaseLabel`, `activePipelineCue`; measured `Progress` Batch bar, Active chart card
  (title, phase, elapsed, quiet/heartbeat cue), non-fatal `Converter quiet` warning,
  `cancelledRef` separated from `failedRef`, dismissal locked only while `working`.
- **Gate:** `check:catalog` requires measured `Progress` (no fabricated ETA/percent, no polling),
  watchdog/teardown needles and 21 planner/copy checks.
- **Gates:** `cargo test --lib` **192 passed, 0 failed, 2 ignored**; `npx tsc --noEmit` 0;
  `check:display` 228; `check:view` 19; `check:catalog` OK; `check:telemetry` OK; `npm run build`
  OK; `git diff --check` clean.
- **Live verification (operator run):** the quiet-converter warning surfaced for `US1GLBCF` at
  **5:32 elapsed** while the converter stalled — non-fatal, Cancel stayed available.
- **Deferred:** band-1 overview cells (`US1GLBCF` / companion Gulf cell) peg `ogr2ogr.exe` at
  ~80% CPU with high swap pressure — investigate separately (standalone `convert-enc.mjs` timing
  probe, staging growth, optional batch exclusion); no converter changes made.

## Verified Gates (2026-12-20, commit `3f470ad` — 4-reader LRU cache and MapLibre tile budget)
- **`ChartStore` (`src-tauri/src/chart_store.rs`):** `OPEN_READER_CAPACITY = 4`; `OpenReaderLru`
  with hit promotion, capacity-4 eviction (logged) and invalidation; `readers: RwLock<ReaderState
  { active_id, readers }>`; `cached_reader` checks the on-disk file size before trusting a cached
  handle (vanished/resized file invalidates it); `commit_staged` invalidates the superseded and
  reloaded ids before reopening/publishing a reinstall.  Six new tests: hit promotion,
  capacity-4 eviction order, invalidate/reload, store-level 4-reader bound + cache hit reuse,
  vanished-file invalidation, reinstall replacement.
- **MapLibre budget (`src/components/ChartView.tsx`):** `MAX_TILE_CACHE_SIZE = 512`,
  `MAX_TILE_CACHE_ZOOM_LEVELS = 4` applied as `maxTileCacheSize`, `maxTileCacheZoomLevels` and
  `cancelPendingTileRequestsWhileZooming: true` on the map instance; pinned by `check:display`.
- **Gates:** `cargo test --lib` **198 passed, 0 failed, 2 ignored** (isolated `CARGO_TARGET_DIR`);
  `npx tsc --noEmit` 0; `check:display` OK (228); `check:view` OK (19); `check:catalog` OK;
  `check:telemetry` OK; `check:palette` OK; `check:symbols` 52/52; `check:tokens` 145/4;
  `npm run build` OK; `git diff --check` clean.
- **Live smoke after restart (operator):** smooth scale switching and greater detail revealed
  when zooming over overlapping charts at different scales.

## Verified Gates (2026-12-21, Slice 1 — MLT chart store: `chart.rs` tile type, V009 band, OpenWaters adapter, band policy)

- **New modules:** `src-tauri/src/chart_band.rs` (pure band → zoom policy: `BAND_POLICY`, `normalise_band`,
  `rule_for`, `priority_for`, `band_name_from_number`, `effective_min_zoom`, `offer_zoom_range`;
  6 tests) and `src-tauri/src/chart_openwaters.rs` (the OpenWaters STAC chain parser, URL
  allowlist, checksum/size gates, `payload_rel_path`, `acquire_payload`, `resolve_cached_payload`;
  10 tests). Both registered in `lib.rs`.
- **V009** (`src-tauri/migrations/V009__chart_store_band.sql`): `ALTER TABLE chart_archives ADD
  COLUMN band TEXT NOT NULL DEFAULT ''` + its `MIGRATIONS` entry in `db.rs` (two-place change;
  V001–V008 untouched).
- **`chart.rs`:** `TileType::Mlt` accepted beside `Mvt`; `tile_type` derived from the header
  (`"mvt"` / `"mlt"`), `content_type` from `TileType::content_type()`; a one-time warning when
  metadata says `format: "pbf"` on an MLT archive; `has_soundings` true for a `soundings` layer;
  `ChartArchiveInfo.band` read from `coverage.band` (1…6). The old "MLT is refused" test is
  replaced by "MLT opens / an unknown tile type is still refused".
- **`chart_download.rs`:** `enforce_url(hosts, url)`, `fetch_text_capped_for(hosts, url, max, accept)`,
  `download_to_file_for(hosts, …)`; the NOAA `enforce_noaa_url` / `fetch_text_capped` /
  `download_to_file` wrappers kept with their own host guard; User-Agent
  `routepro-tile-sandbox/<ver> (<contact>)` from `TMT_HTTP_CONTACT` → `TMT_SUPPORT_EMAIL` →
  `https://github.com/adulavitz/routepro`; non-2xx failures quote a bounded, single-line body
  prefix. 3 tests.
- **`chart_source.rs` / `chart_manifest.rs`:** `SOURCE_KINDS` → `["local-file", "noaa-enc",
  "openwaters-enc", "url"]` (mirrored in `src/types.ts`), `OpenWatersAdapter` registered in
  `SOURCE_ADAPTERS` (refresh + download capabilities).
- **`chart_store.rs` / `chart_inventory.rs`:** `refresh_catalog_source("openwaters-enc")` arm;
  `band` threaded through `ArchiveRow` / `StagedInstall` / `ChartCoverage`, with the catalog
  entry's title preferred over the archive's embedded name; `status()` publishes `band`,
  `band_priority` and the effective `min_zoom`. The existing catalog end-to-end test now asserts
  the catalog title, `band = "harbour"`, `band_priority = 4` and the floor clamped to the archive
  ceiling.
- **`src/types.ts` / `src/chartViewSwitch.ts`:** `ChartArchiveInfo.band`, `ChartCoverage.{band,
  band_priority}` (snake_case mirrors), `ChartSourceId`; `pickChartForView` ranks by
  `band_priority` before extents (`null` ranks below every band).
- **Gates:** `cargo test --lib` **234 passed, 0 failed, 2 ignored**; `cargo check --all-targets`
  **0 warnings**; `npx tsc --noEmit` 0; `check:catalog` OK (V009 registered,
  `chart_openwaters.rs` in the no-network-crate scan, band mirrors pinned); `check:display` OK
  (228); `check:telemetry` OK; `check:view` OK (**25** unit checks, was 19); `npm run build` OK
  (docs 40 files / 0.89 MB, Vite 566 ms); `git diff --check` clean.
- **Owed:** `npm run tauri:dev` smoke — refresh the OpenWaters catalog, install `US3LA1CD`
  (coastal, 865,319 B) and `US4LA1EO` (approach, 1,092,737 B), confirm the log shows V009 applied
  (schema 9) and the tiles served. **Slice 2 is required before an MLT archive paints anything:**
  `chartStyle.ts` filters to S-57 acronym source-layers and emits no `encoding: "mlt"`, so an
  installed MLT archive opens (`tile_type: "mlt"`) but its style has zero layers.
- **Deferred (named):** `ChartArchiveInfo.band` feeding `zoomBandFor` (scale lock stays 0…max for
  MLT archives until Rust publishes a band zoom pair); a `nominal_scale` column; an "install the
  best cell per band for this view" action; `reqwest` gzip for the 6.3 MB `items.json`.

## Verified Gates (2026-12-21, Slice 2 — MLT style adapter, `pick_areas` exclusion, click-to-inspect)

- **Root cause of "coverage outlines only" (measured):** the OpenWaters cells *were* activating —
  the log has four `style built for archive <mlt-id>` lines and **zero** `served its first tile`
  lines for them. `chartStyle.ts` filtered the S-57 acronym layers (`depare`, `soundg` …) against
  `archive.vector_layers`, which for an MLT archive is `areas / area_patterns / lines /
  point_symbols / soundings / text / pick_areas` → an empty layer list, and MapLibre never fetches a
  source no layer references. Second, by design: the band floor (approach 12, harbour 14) makes
  `zoomFitsArchive` false below that zoom, so auto-switch keeps the previous MVT chart while manual
  `Use` still activates the cell.
- **New `src/chartMltStyle.ts`:** `vectorSourceEncoding(archive)` (`{encoding:"mlt"}` iff
  `tile_type === "mlt"`, else `{}`), `MLT_SOURCE_LAYERS`, `MLT_EXCLUDED_SOURCE_LAYERS`
  (`pick_areas`), `MLT_DEFERRED_SOURCE_LAYERS` (`text`, `pick_areas`), `MLT_LAND_CLASSES`,
  `mltChartLayers(archive, palette)` — `areas` (land/water by `class`), `area_patterns`, `lines`,
  `point_symbols`, `soundings`; fills → lines → points; palette roles only.
- **`src/chartStyle.ts`:** the `chart` and backdrop sources spread `vectorSourceEncoding(...)`; the
  MLT archive takes `mltChartLayers` instead of the filtered S-57 group; attribution reads
  `OpenWaters NOAA ENC (MLT)`. No literal `encoding: "mlt"` in the file (gate-pinned).
- **New `src/chartInspect.ts`:** chart source only, `pick_areas` dropped, dedupe on
  (source-layer, class, geometry), defensive `s57` JSON parse, `MAX_INSPECT_ROWS = 40`, `inspectAt`
  reports dropped hits + point + zoom.
- **New `src/components/ChartFeatureInspector.tsx`** (`Card`/`Button`/`ui-*`, `role="region"`,
  `Esc` + focus restore, plain-text facts, no `Badge`) mounted in `ChartView` as a sibling of the
  MapLibre container; `map.on("click")` / `map.off("click")` (click only — no pointermove query),
  cleared when the active archive changes. `.chart-inspect*` layout block added to `App.css`
  (depth 0, token-only).
- **`ChartCatalogModal.tsx`:** the ENC cell id (`US4LA1FK`) is plain metadata text in the entry line.
- **Gates:** `npx tsc --noEmit` 0; `check:view` **72** unit checks (was 25); `check:display` 228;
  `check:telemetry`, `check:catalog`, `check:palette`, `check:tokens` 145/4, `check:symbols` OK;
  `npm run build` exit 0 (151 modules); `git diff --check` clean.
- **Not re-run:** `cargo test --lib` / `cargo check --all-targets` — `tauri dev` (PID 26720) holds
  the build directory (measured: the command blocks on the file lock) and no `.rs` file changed in
  this slice; Slice 1's 234 passed / 0 failed / 2 ignored / 0 warnings stands.
- **Owed:** `tauri:dev` visual smoke — activate a cell, click a feature, zoom across bands, confirm
  an MVT chart renders unchanged.

## Verified Gates (2026-12-21, Slice 2 polish + open code review)

- **Display title:** the status bar read `Chart chartplotter` because `status.active` is the open
  file's `ChartArchiveInfo` (metadata `name`).  `chart_store::display_title` now makes the inventory
  title (catalog title stored at install) win in `status()`, `activate_installed_inner` and
  `commit_staged`; `ChartInstalledEntry` and the install log follow.  Store test asserts
  `status.active.title == "Chart a"` and the reactivate answers the same title.
- **Band grace:** `chart_band::BAND_FLOOR_GRACE = 1` — pre-baked floors become coastal 9, approach
  11, harbour 13 (general 7, overview 4, berthing 15); declared floors untouched
  (`header_min != 0` early return intact).  `offer_zoom_range` carries the same grace;
  `check:view` band fixtures updated (coastal 9–11, approach 11–13, harbour 13–16) and the boundary
  zooms z11/z13 assert the higher band priority wins.
- **Review fix (bug):** `conversion_state` / `plan_install` treated every remote non-S57 entry as
  conversion-pending → OpenWaters cells showed `conversion pending`, `install_count: 0` in the
  dry-run summary and a convert hint that cannot complete.  Conversion is now required only for
  `payload_form == "s57-enc-zip"`; new `chart_catalog` test covers plan + view.
- **Review fix:** bounded error-body read (`BODY_READ_LIMIT_BYTES` 4 KiB, `read_error_body`);
  removed unused `chartInspect::droppedInspectHits`.
- **Gates:** `cargo test --lib` **236 passed, 0 failed, 2 ignored**; `cargo check --all-targets`
  **0 warnings**; `npx tsc --noEmit` 0; `check:catalog` OK; `check:display` 228; `check:telemetry`
  OK; `check:view` **75** checks; `npm run build` exit 0 (154 modules, CSS 112.09 kB, JS 1,526.22 kB);
  `git diff --check` clean.  (The live `tauri dev` session was stopped first — it held the build-dir
  lock and `cargo check` failed with `os error 32`; restart it for the visual pass.)

## Verified Gates (2026-12-21, Slice 3 — measured color_token map, width/dash, embedded-glyph text)

- **Measured** over the 3 installed MLT cells (audit script in the spike; 64,502 features, 3,151
  tiles, 0 failures): 13 `color_token` values, 1 halo token (CHWHT), `dash` = string solid/dashed,
  `width_px` 0.907–6.047, `font_size_px` 10/12, `halo_width` 1, `depth` always numeric, and
  **0 code points > U+00FF** in 1,614 labels — the embedded Noto Sans 0–255 covers every label.
- **New `src/chartColorTokens.ts`:** measured token → `--chart-*` role table (13 measured + 4 named
  by the token sheet), `CHART_HALO_TOKEN_ROLES`, `roleForColorToken` / `reportedRoleForColorToken`
  (one-shot warn via an injected sink), `reportUnknownColorTokens`, `layerFallbackRole`,
  `tokenColorPairs`, `lineDashFor`, `clampLineWidth`.  No hex, no logging import (gate-loadable).
- **New `src/chartFonts.ts`:** `CHART_FONT_STACK` (one definition; `chartStyle.ts` re-exports it).
- **`src/chartMltStyle.ts`:** `mlt-areas` (opaque, `match` on `color_token`), `mlt-area-patterns`,
  `mlt-lines-solid` / `mlt-lines-dashed` (dash split; data-driven clamped `width_px`),
  `mlt-point-symbols`, `mlt-soundings` + `mlt-soundings-label` (numeric-depth filter),
  `mlt-text` (`["get","text"]`, `font_size_px`, token colour, `halo_color_token` halo).
- **`ChartView`:** reports unknown tokens once per token from the click path (`logWarn`).
- **`chart_glyphs.rs`:** one-shot `log::warn!` on the first unheld glyph range (still empty bytes);
  new test pins the record.
- **Gates:** `cargo test --lib` **237 passed, 0 failed, 2 ignored**; `cargo check --all-targets`
  **0 warnings**; `npx tsc --noEmit` 0; `check:palette`, `check:tokens` 145/4, `check:symbols`,
  `check:telemetry`, `check:catalog` OK; `check:view` **125** checks; `check:display` 228;
  `npm run build` exit 0 (156 modules, JS 1,527.95 kB); `git diff --check` clean.
- **Owed:** `tauri:dev` visual pass (Day / Dusk / Night, brightness paint-only, labels, one-shot
  glyph log).  Restart the dev session — it was stopped to release the build-dir lock.

## Verified Gates (2026-12-21, Slice 3 polish — chart text layout, brightness paint latch)

- **Text layout (`mlt-text`):** measured `halign` (center/left/right), `valign` (middle/bottom/top)
  and `loff` (6 strings) → `textAnchorExpression` + `textOffsetExpression` (bounded
  `parseLabelOffset`, 5 em clamp, `[0,0]` default); `text-line-height: 1.1`, `text-padding: 2`,
  declutter on (`allow-overlap`/`ignore-placement` false) with the soundings-label layer kept
  earlier in the stack so SOUNDG numerals win collisions.
- **Brightness paint:** rAF latch in `ChartView` (`paintFrameRef` + `paintRef`/`statusRef`/
  `displayRef`) — one `planFor` + `applyDisplayPlan` per frame, deps `[display.brightness,
  display.scheme]`, pending frame cancelled on teardown, `idle` deferral latched, `Alt+Shift+B`
  bailout untouched.
- **Review pass:** clean — intended untracked set only, no dead refs, IPC mirrors aligned, V001–V008
  untouched, no DB/RwLock inversion, trust boundaries (host allowlist, redirects, bounded body
  read, size+SHA-256, safe relative paths, guarded bundle dirs) intact.
- **Gates:** `cargo test --lib` **237 passed, 0 failed, 2 ignored**; `cargo check --all-targets`
  **0 warnings**; `npx tsc --noEmit` 0; `check:palette`, `check:tokens` 145/4, `check:symbols`,
  `check:telemetry`, `check:catalog` OK; `check:view` **152** checks; `check:display` 228;
  `npm run build` exit 0 (156 modules, JS 1,529.01 kB); `git diff --check` clean.
- **Committed:** one conventional commit on `feat/chart-store-mlt-adapter` covering Slices 1–3.
- **Follow-up `4b7aacb` (label zoom guard):** a pre-baked archive bakes generalised labels into
  its low-zoom tiles (US5FOCCA carries one "Devils Island" text feature at z0–z11) while its
  header says `min_zoom = 0`, and `mlt-text` had no `minzoom` — fixed by giving both MLT label
  layers an explicit floor from the active archive's `ChartCoverage.min_zoom` (fallback 11).
- **Tomorrow:** visual re-check of LIGHTS text spacing + brightness-slider feel in `tauri:dev`, then
  the Tile57 `symbol_name` sprite pack / `point_symbols.scale` / `area_patterns.pattern_name`
  slice, payload-cache cleanup on overwrite, and the directly-picked MLT title fallback.

## Verified Gates (2026-12-21, Slice 4 — point_symbols → the existing sprite atlas, BCNSTK02/daymark fix)

- **Measured (variant audit, 3 installed GoM MLT cells):** 22 of the 28 sprite-family
  `symbol_name` values resolve EVERY feature of that name to one sprite through the S-57 attributes
  tile57 puts in the `s57` JSON string (mirroring the MVT `symbolMarkLayers` rules); six are mixed
  inside one name and keep the neutral dot (LIGHTS13, WRECKS01, MORFAC03, OBSTRN01, BCNSPP21,
  BCNSTK02); `point_symbols.scale` is a constant (0.0283 on all 16,585 features) and is **not** a
  size.
- **`src/chartMltSymbols.ts`** (new, pure): `MLT_SYMBOL_SPRITES` (22 → existing core sprite ids),
  `MLT_SUPPRESSED_SYMBOLS`, `splitSymbolNames` (comma-joined `SAFCON01,SAFCON68`),
  `spriteForPointSymbol`, `isSuppressedPointSymbol`, `mappedSymbolNames`,
  `circleExcludedSymbolNames`, and the `icon-image` match / icon filter / circle filter
  expressions (fallback = a registered sprite, never `""`).
- **`mlt-point-symbols` is two layers:** the circle (neutral placeholder, filter = `!in(mapped ∪
  suppressed)`) and `mlt-point-symbols-icons` (symbol, `icon-image` = the match, MVT `icon-*`
  conventions, no `minzoom` — a mark, not a label).
- **"Yellow square over Light 38/40" fix (measured at Timbalier–Terrebonne Bay):** five records at
  one coordinate — DAYTRI21/01 → `daymark`, LIGHTS11 → `light_red`, BCNLAT21 → beacon stake, and
  the unmapped **BCNSTK02** → a yellow placeholder circle.  Fixes: `BCNSTK02` suppressed (0 of 100
  aid clusters lose their only mark — 76 keep a mapped sprite, 24 a companion dot), the placeholder
  circle recoloured from `--chart-navaid` (CHYLW) to neutral `contour` and shrunk (1.4–2.4 px),
  and `daymark.svg` recoloured from `--chart-navaid` to chart ink `--chart-text` (Chart No. 1 draws
  daymarks in black; tile57's `DAYSQR` is green/port, `DAYTRI` red/starboard).
- **S-52 / Chart No. 1 sprite audit (follow-ups, not fixed):** `daymark` shape is square for both
  DAYSQR and DAYTRI (author `daymark_port_square` green + `daymark_starboard_triangle` red);
  `topmark`, `pilot_boarding`, `racon`, `fog_signal`, `mooring_dolphin`/`mooring_post` still use
  the CHYLW `--chart-navaid` yellow where Chart No. 1 expects black/magenta; light sprites are
  8-point stars (S-52 flare art pending); `buoy_isolated_danger` is red-only.
- **Gates:** `cargo test --lib` **237 passed, 0 failed, 2 ignored**; `cargo check --all-targets`
  **0 warnings**; `npx tsc --noEmit` 0; `check:palette`, `check:tokens` 145/4, `check:symbols`,
  `check:telemetry`, `check:catalog` OK; `check:view` **215** checks; `check:display` 228;
  `npm run build` exit 0 (157 modules, JS 1,531.07 kB); `git diff --check` clean.
- **Next (operator):** restart `npm run tauri:dev` and run the **Louisiana coastal batch install**
  to check multi-chart seam / scale stitching (adjacent + nested cells across bands, the band
  priority resolver and the label zoom guards together).

## Verified Gates (2026-12-22, 2-tier MLT backdrop underlay + live batch progress)

- **Part 1 — root cause of the frozen meter:** `syncBatch()` ran only at stage settle (after
  `installChartCatalogEntries` / `convertChartBundles` resolved).  The listeners logged every
  `downloading` / `install` / `done` line and updated the Active-chart card, but the outcome sets
  the meter reads were untouched until the job's summary arrived.
- **Part 1 — emitter:** `chart_store.rs` emits one terminal `chart:download-progress` phase per
  chart — `downloaded` (bundle on disk, after `upsert_bundle`), `skipped`, `pending_conversion`,
  `cancelled`, `failed` (blocked plan entries, missing source row, `install_one_entry` refusal) —
  `done` already existed after commit; `chart:conversion-progress` already emitted
  `done`/`failed`/`timed_out`/`cancelled` per entry.
- **Part 1 — modal:** `ChartPipelineModal` settles `progressCompletedRef` (the current stage's
  completed set, seeded at each stage start from `alreadyDownloadedIds` / `verifiedConvertedRef` /
  `completedRef`) and the session `completedRef`/`failedRef`/`timedOutRef`/`cancelledRef` live from
  those phases; the outcome still re-applies the same ids authoritatively.  `completedRef` remains
  the INSTALLED set (install targets + purge), never polluted by conversion `done`.
  `pipelineBatchSummary(batch, stage)` renders the concise line (e.g. `12 of 331 installed (2
  failed)`); the `Progress` label keeps the four-field summary.  Log lines + active-chart samples
  are committed once per `requestAnimationFrame` (`flushPending`, `dropPendingCommit` on teardown)
  so `Elapsed` ticks every heartbeat without a render per stdout line.
- **Part 2 — tier + selection:** `ChartCoverage.tile_type` measured from each archive header
  (`chart::read_tile_type`, `tile_type_label` shared with `ChartArchive::open`; mirrored in
  `src/types.ts`); new pure `src/chartMltBackdrop.ts` (`pickMltBackdrop`, `usableMltCoverageRow`,
  `boundsFinite`, `boundsContainBounds`, `activeFillsViewport`) — MLT active only, only when the
  active cell does not fill the viewport, coarser candidates (lower `band_priority` or lower
  `max_zoom`), `min_zoom <= zoom`, intersecting the view, deterministic ranking.
- **Part 2 — style/render:** `mltChartLayers` gained `sourceId` / `idPrefix` / `underlay` +
  `MLT_BACKDROP_SOURCE_ID` (`mlt-backdrop`), `MLT_BACKDROP_LAYER_PREFIX` (`mlt-backdrop-`),
  `MLT_DRAWN_SOURCE_LAYERS`, `MLT_UNDERLAY_OPACITY`; `buildChartStyle` takes the plan's
  `mltBackdropArchiveId` and paints the underlay in the chart-base slot before the active layers;
  the plan/sources/planKey/diff/read-back carry it; `ChartView` re-plans it on a debounced
  `moveend`/`zoomend` trigger counter (timer + listeners torn down).  Click-to-inspect keeps
  `source === "chart"` only; MVT rendering and `point_symbols.scale` untouched.
- **Gates:** `cargo test --lib` **238 passed, 0 failed, 2 ignored** (240 tests; +1
  `read_tile_type`); `cargo check --all-targets` **0 warnings** (fresh `cargo clean -p` check);
  `npx tsc --noEmit` 0; `check:palette` OK; `check:tokens` **145/4**; `check:symbols` 52/52 (57
  symbol layers, 30 converter layers); `check:telemetry` OK; `check:view` **229** checks;
  `check:display` **253**; `check:catalog` OK (41 planner/copy checks); `check:settings` 6;
  `npm run build` exit 0 — 158 modules, CSS 112.09 kB, JS 1,536.69 kB, docs 40 files / 0.89 MB;
  `git diff --check` clean.
- **Not run:** `npm run tauri:dev` visual pass (owed: underlay legibility/muting in Day/Dusk/Night,
  the extra style rebuild ~350 ms after an activation jump, nested-cell edge-to-edge coverage) and
  `npm run tauri build`.


## Verified Gates (2026-12-22, sector-ring fix + MLT underlay tile routing + zoom buttons)

- **Debugged — opening "sector ring" explosion (around z0.6):** measured on the installed Gulf of
  America cell (`294b7ac8e0b71578`, band general): header `min_zoom 0 / max_zoom 9 / center_zoom 0`,
  a z0 tile containing the whole cell (log: `answered a centre tile at z0 (0/0), 20130 bytes`),
  `applyDisplayPlan` jumping to `max(0, 0)` = z0, only the two label layers carrying a zoom floor,
  and MapLibre's default `renderWorldCopies: true` repeating the chart.  Fixes: every MLT layer
  carries the detail floor (`minzoom`), opening zoom = the active coverage row's effective band
  floor, `renderWorldCopies: false`.
- **Debugged — 2-tier MLT underlay not filling edges at z7.5:** the plan/style picked the overview
  cell correctly (`MLT backdrop underlay 04438b57ad0bcfe2 beneath 294b7ac8e0b71578`), but
  `routed_tile` answered every underlay tile with the empty stale-swap branch (`a tile request
  named archive 04438b57ad0bcfe2 while 294b7ac8e0b71578 is active`).  Fix: an INSTALLED archive
  now answers by its id (`installed_tile` / `InstalledLookup` / `RoutedTile::Underlay`, LRU-backed
  with the active reader promoted first); out-of-range zoom → Empty; non-installed → stale empty.
- **Trace:** `decideMltBackdrop` + `describeMltBackdrop` (bounded 8-row candidate verdicts,
  `floor z9 > view z7.5` rejection reasons, non-MLT count); `ChartView` logs the trace at Debug per
  settle and on/off-with-reason at Info on change; `applyDisplayPlan` logs the underlay band/range
  and the built style's source order, layer count and underlay id.
- **Zoom buttons:** bottom-right circular `+` / `−` (`Button` `radius="full"` + `ui-btn__glyph`,
  `chart-zoom` cluster styled from `--chart-*` tokens with the `chart-zoom--transparent` modifier,
  inspector-aware offset, `zoomBy` → `map.zoomTo`), visibility = new persisted
  `chart_zoom_controls` (Rust default `true`, TS mirror, Appearance → Map controls toggle,
  `zoomControls` prop).
- **Gates:** `cargo test --lib` **241 passed, 0 failed, 2 ignored** (243 tests; +3 incl. the vanished
  installed archive vs unknown id split); `cargo check --all-targets` **0 warnings** (a live
  `tauri dev` tree was stopped first — mistake §24); `npx tsc --noEmit` 0; `check:palette` OK;
  `check:tokens` **145/4**; `check:symbols` 52/52; `check:telemetry` OK; `check:view` **234** checks;
  `check:display` **259**; `check:catalog` OK; `check:settings` 6; `npm run build` exit 0 — 158
  modules, CSS 113.43 kB, JS 1,540.88 kB, docs 40 files / 0.89 MB; `git diff --check` clean.
- **Review fix (self-review):** `installed_tile` makes `NotInstalled` (no inventory row) and `Empty`
  (row present, file vanished / zoom out of range) exact — a vanished installed archive no longer
  falls into the stale-swap branch with a misleading log and a per-tile `warn` (the missing-file
  record is `debug`; `status()` keeps the warning); `mltChartLayers` doc names the per-layer detail
  floor; `underlay_logged` docs say once-per-session; `ui-standards.md` §7.4 names the `chart-zoom*`
  chrome roles.
- **Not run:** `npm run tauri:dev` visual pass (restart the stopped session: check the opening zoom
  lands on the band floor, the underlay fills the viewport edges at z7.5 and traces in the log, the
  zoom buttons in Day/Dusk/Night and with the inspector open) and `npm run tauri build`.

## What Works & Verified Gates — Mariner status bar + units/rounding settings (Phase B, 2026-12-22)

- [x] **Status strip re-cut (datum + sounding units).** `chartStatusTelemetry(archive, coverage,
  sounding)` (`src/chartTelemetry.ts`) now posts `chart-title | chart-datum | chart-zoom |
  chart-soundings`: the archive ID and `gzip` compression readouts are retired; the datum is
  `archive.sounding_datum` or `DATUM_NOT_RECORDED` (`"not recorded"`) and never a guessed datum;
  the soundings stat carries the operator's depth unit (`m` / `ft`) beside the lamp and is still
  absent for an archive with no soundings.  `ChartView` derives the `SoundingDisplay` once
  (`useMemo`) from the new `unitsDepth` / `roundSoundings` props and re-posts on a change.
- [x] **Units in `AppSettings` (no SQLite migration).** `units_distance` (`nm` | `km`),
  `units_depth` (`m` | `ft`), `units_speed` (`kt` | `kmh`), `round_soundings` (bool) and the
  reserved `meteorology_units` placeholder — Rust `AppSettings` (container `#[serde(default)]`,
  `DISTANCE_UNITS` / `DEPTH_UNITS` / `SPEED_UNITS` validation falling back to nm / m / kt,
  `METEOROLOGY_UNITS_PLACEHOLDER` carried through) mirrored field for field in `src/types.ts`
  (`DistanceUnit` / `DepthUnit` / `SpeedUnit`, `DEFAULT_SETTINGS`).  Settings → Appearance gained a
  `Display units` field (three `RadioGroup`s) and a `Round soundings` `Toggle`.
- [x] **Sounding readouts, one formatter.** `formatSoundingDepth` (`METRES_PER_FOOT = 0.3048` exact;
  metres as stated, feet one decimal, `round` → whole units, non-finite → `—`) and
  `formatInspectFact` over the depth keys (`depth`, `drval1`, `drval2`, `valdco`, any case; every
  other fact untouched) drive the click-to-inspect panel through a new `sounding` prop.
- [x] **Limit recorded, not hidden.** The chart's own sounding labels stay in the archive's unit
  (metres): the MLT/MVT `text-field` expressions are pinned by `check:view` and the style-plan
  rebuild path by `check:display`; the Appearance hint and `ui-standards.md` §7.1 say so.
- **Gates:** `cargo test --lib` **244 passed / 0 failed / 2 ignored** (246 tests; +3 settings
  tests: legacy defaults, unknown identifiers fall back, round-trip + partial record);
  `cargo check --all-targets` 0 warnings (the operator's running `tauri dev` tree was stopped first
  — mistake §24); `npx tsc --noEmit` 0; `check:view` **242** unit checks (+8 sounding-fact checks);
  `check:display` **259**; `check:telemetry` OK; `check:catalog`, `check:palette`, `check:tokens`
  145/4, `check:symbols`, `check:settings` 6 OK; `npm run build` exit 0 — 158 modules, CSS
  113.43 kB, JS 1,543.31 kB, docs 40 files / 0.89 MB; `git diff --check` clean.
- **Review:** `ocr review` unavailable (OpenRouter provider not configured) → `ocr delegate
  preview` / `delegate rule` + self-review over the delegated TS + Rust rules; 4 findings fixed
  (hoisted unit branch, datum `.trim()`, merged import, real depth-key assertion); report
  `tile-sandbox-eval/21-phase-b-status-bar-units-review.md`.
- **Not run:** `npm run tauri:dev` visual pass (the new strip and the Appearance units controls in
  Day/Dusk/Night) and `npm run tauri build`.

## What Works & Verified Gates — S-52 display presets: category, depth shading, contours (Phase C, 2026-12-22)

- [x] **Preset module** `src/chartPreset.ts` (pure, in `check:display`'s `pureFiles`):
  display categories `display_base` | `display_standard` | `display_other` (Base always drawn),
  depth shading 2 | 4, contour thresholds shallow / safety / deep in metres (0–500 m, shallow ≤
  safety ≤ deep enforced; non-finite → default), the layer-category table
  (`CHART_LAYER_DISPLAY_CATEGORIES` — every MVT + MLT id, Base fail-open for an unregistered id,
  `Object.prototype.hasOwnProperty.call` guarded), `depthShadeStep`, `safetyContourRange` (± 0.05 m),
  `stylePresetFromSettings`, `stylePresetKey`.  Naming parity with tile57's `tile57_mariner`.
- [x] **Settings** (no SQLite migration): Rust `display_category`, `depth_shades`, `shallow_contour`,
  `safety_contour`, `deep_contour` with vocabularies, clamps and `#[serde(default)]` + 3 new tests;
  `src/types.ts` mirror (`DisplayCategory`, `DepthShades`, `DEFAULT_SETTINGS`).
- [x] **Style wiring**: `buildChartStyle(..., preset)` — MVT `depare` via `depthShadeStep(DRVAL1)`,
  new `depcnt-safety` line at the safety threshold, MLT `mlt-depare-depth` (DEPARE-only fill over
  tile57 `drval1`, `to-number` with 0 m fallback) and `mlt-lines-safety` (DEPCNT `valdco` ± tol),
  chart-base category filter (prefix-stripped `mlt-backdrop-` tier; context layers untouched).
- [x] **Plan**: `DisplayInput.stylePreset?` → normalised `DisplayPlan.stylePreset` → `planKey` suffix
  (preset change = `reconcile` rebuild; brightness stays paint-only); `applyDisplayPlan` passes it to
  both style builds.
- [x] **UI**: Display section gains the category `RadioGroup`; the **Depths** section is wired
  (`SetupDepthsSection.tsx` — shading radios, three contour drafts committing on blur/Enter, the
  `Soundings in feet` quick toggle on `units_depth`), stub removed.  No new CSS / token / dependency.
- [x] **Phase B units audit** (report `tile-sandbox-eval/22-phase-c-preset-review.md`): `units_depth`
  + `round_soundings` drive chart readouts (strip unit, inspector depths); `units_distance` /
  `units_speed` are Settings-only preferences with no reader yet; `meteorology_units` stays a
  non-interactive placeholder.
- **Gates:** `cargo test --lib` **247 passed / 0 failed / 2 ignored** (249 tests; +3);
  `cargo check --all-targets` **0 warnings** (the operator's `tauri dev` tree was stopped first —
  mistake §24); `npx tsc --noEmit` 0; `check:view` **263**; `check:display` **266**; `check:palette`
  OK; `check:tokens` **145/4**; `check:symbols` OK; `check:telemetry` OK; `check:catalog` OK;
  `check:settings` 6; `npm run build` exit 0 — 160 modules, CSS 113.43 kB (unchanged), JS
  1,552.83 kB, docs 40 files / 0.89 MB; `git diff --check` clean.
- **Review (2 rounds):** `ocr review` unavailable (OpenRouter provider not configured) → `ocr
  delegate preview` / `delegate rule` + self-review; report
  `tile-sandbox-eval/22-phase-c-preset-review.md`.  Round 2 (pre-commit): fixed the `null` / `""`
  contour coercion (`toFiniteNumber` → default, never a fabricated 0 m), 6 stale comments, and
  documented the MLT category-granularity limit — Base still draws MLT pipeline linework / marks
  and Standard draws `SEGMENT …` light-sector text because tile57's `lines` / `point_symbols` /
  `text` source-layers each mix every class in one style layer (Phase D follow-up).
- **Not run:** `npm run tauri:dev` visual pass (depth shading Day/Dusk/Night on MLT + MVT, the
  safety-contour highlight, the category switch, the Depths controls) and `npm run tauri build`.

## What Works & Verified Gates — Phase D Slice 1: canvas sounding units + overlap-aware chart scaling (2026-12-22)

- [x] **Canvas sounding and contour numerals follow the operator's unit.** `units_depth` +
  `round_soundings` now live in the S-52 preset (`ChartPreset.sounding`, default `{ m, false }`),
  `stylePresetKey` carries them (a change → `reconcile` rebuild) and `depthLabelExpression`
  converts `mlt-soundings-label`, MVT `soundg-label` and `depcnt-label`: metres as encoded or
  rounded; feet through the exact `METRES_PER_FOOT` 0.3048 with one decimal via
  `round(x × 10) / 10` (the style-spec `round` has no decimal argument).  `usableDepthFilter`
  admits a numeric attribute or numeric string and skips a missing/null/non-numeric depth (the
  `-1` sentinel) — never prints `null` or a fabricated 0.  `ChartView` reads `stylePreset.sounding`
  for the strip and inspector (one unit everywhere); the `roundSoundings` prop is gone.
- [x] **LOOP seam (rule 2b).** `pickChartForView` admits an MLT neighbour whose own bounds cover
  `>= SUBSTANTIAL_VIEWPORT_SHARE` (1/3) of the viewport into the centre-containing pool; band
  priority → smallest extent → active decides.  MVT neighbours never take over (no underlay for
  the gap).  `pickMltBackdrop` inspected — viewport-scored, no centre input; the post-switch plan
  puts the coarse cell under the finer one (`chart` + `mlt-backdrop`, two MLT sources) and stays.
- [x] **Deferred to later Phase D commits:** class-level Base/Standard MLT filters and `SEGMENT *`
  suppression; the mariner toggles (boundary symbolization, simplified/paper-chart point symbols,
  `show_full_sector_lines`, `text_names`/`show_light_descriptions`/`text_other`, `show_overscale`,
  Pipelines & Cables); the Oil & Gas lease-block overlay + Weather view mode.
- **Gates:** `cargo test --lib` **247 passed / 0 failed / 2 ignored**; `cargo check --all-targets`
  **0 warnings** (dev tree stopped first — mistake §24); `npx tsc --noEmit` 0; `check:view`
  **284**; `check:display` **294**; `check:telemetry` OK; `check:palette` OK; `check:tokens`
  **145/4**; `check:symbols` OK; `check:catalog` OK; `check:settings` 6; `npm run build` exit 0 —
  160 modules, CSS 113.43 kB, JS 1,553.59 kB, docs 40 files / 0.89 MB; `git diff --check` clean.
- **Review:** `ocr review` unavailable (OpenRouter provider not configured) → `ocr delegate
  preview` (10 files, +441 / −37) + `ocr delegate rule` + self-review; 4 fixes (MapLibre type import
  out of the pure preset module, six stale "labels stay in the archive's unit" claims, two module
  headers + rule surfaces, four MVT wiring needles); report
  `tile-sandbox-eval/23-phase-d-slice1-review.md`.
- **Not run:** `npm run tauri:dev` visual pass (feet soundings on MLT + MVT, the unit-toggle
  rebuild, a LOOP-seam pan) and `npm run tauri build`.

## What Works & Verified Gates — Phase D Slice 2: MLT class-level display categories + SEGMENT suppression (2026-12-22)

- [x] **Measured class inventory** (331 installed MLT archives; 24 decoded across every band, 5,637
  features via `@maplibre/mlt` + `pmtiles tile`): `lines` 33 classes, `point_symbols` 41, `text`
  26, `areas` 9, `soundings` 3, `area_patterns` 4 — histograms in
  `tile-sandbox-eval/24-phase-d-slice2-review.md`.  **Correction:** the `SEGMENT <digits>` noise is
  class `PIPSOL` (pipeline-segment legends, 171/171, `^SEGMENT \d+$`), not light-sector text.
- [x] **Class-level Base filter** (`src/chartPreset.ts` + `src/chartMltStyle.ts`):
  `MLT_BASE_HIDDEN_CLASSES` (measured PIPSOL/PIPARE/CBLSUB/CBLOHD, FAIRWY/ACHARE/TSSBND/TSSLPT/
  PILBOP/MIPARE/CTNARE/TESARE/COSARE/EXEZNE/CONZNE/ADMARE/DMPGRD/UNSARE/MORFAC, M_NPUB/M_QUAL/
  M_NSYS/MAGVAR/MARCUL/RDOSTA/RDOCAL/SILTNK/CURENT/LNDRGN/BUISGL) + `classHiddenFilter` (negated
  membership, **fail-open** for unknown/missing class).  Wrapped with `["all", filter, hidden]` on
  `mlt-lines-solid/dashed` and `mlt-point-symbols(-icons)` in `display_base` only; Standard/Other
  draw every class; the `mlt-backdrop-*` tier mirrors through the shared builder.
- [x] **`SEGMENT <n>` suppression:** `segmentLegendFilter()` (`index-of` prefix, `to-string`
  wrapper) on `mlt-text` in every preset — navaid descriptions, place names and pipeline names
  keep their labels.
- [x] **planKey / reconcile untouched** (category already in `stylePresetKey`), MVT isolation and
  `CHART_INSPECT_SOURCE = "chart"` untouched, no Rust / migration / dependency / CSS change.
- **Gates:** `cargo test --lib` **247 passed / 0 failed / 2 ignored**; `cargo check --all-targets`
  **0 warnings** (dev tree stopped first — mistake §24); `npx tsc --noEmit` 0; `check:view` **338**;
  `check:display` **294**; `check:telemetry` OK; `check:palette` OK; `check:tokens` **145/4**;
  `check:symbols` OK; `check:catalog` OK; `check:settings` 6; `npm run build` exit 0 — 160 modules,
  CSS 113.43 kB, JS 1,554.06 kB, docs 40 files / 0.89 MB; `git diff --check` clean.
- **Review:** `ocr review` unavailable (OpenRouter provider not configured) → `ocr delegate
  preview` (3 files, +197 / −4) + `ocr delegate rule` + self-review; 3 fixes (unmeasured `TSEZNE`
  removed, two sloppy gate assertions rewritten, stale docs fixed); report
  `tile-sandbox-eval/24-phase-d-slice2-review.md`.
- **Not run:** `npm run tauri:dev` visual pass (Base vs Standard on an MLT cell, no `SEGMENT *`
  labels) and `npm run tauri build`.

## What Works & Verified Gates — Phase D Slice 3: mariner toggles, pipeline/cable switches, boundary style, overscale notice (2026-12-22)

- [x] **Measured first** (90 MLT archives, 9,164 features): `bnd` is a boolean boundary flag on the
  route/area boundary classes (FAIRWY, CTNARE, PIPARE, DMPGRD, CBLARE, RESARE, ACHARE, PILBOP,
  SLCONS, ADMARE, WRECKS); `ls_style` is a line-style id (not sectors); `display_category` 0/1/2 is
  unmappable (not used); `text` values per class ground the three text groups; `lines` LIGHTS = 2.
- [x] **Settings** (no SQLite migration): nine persisted fields (`show_pipelines`, `show_cables`,
  `show_full_sector_lines`, `text_names`, `show_light_descriptions`, `text_other`, `show_overscale`,
  `boundary_style`, `point_symbol_style`) with `#[serde(default)]`, vocabularies validated, 3 new
  Rust tests (`cargo test --lib` 250).
- [x] **Preset**: `ChartPreset.toggles` (`ChartToggles` / `DEFAULT_CHART_TOGGLES` /
  `normalizeChartToggles`), `stylePresetFromSettings` mapping, `stylePresetKey` suffix (every toggle
  → `reconcile`), `stylePresetSettingsPatch` (one 16-field patch for `changeStylePreset`).
- [x] **Pipelines / Cables**: separate switches over `PIPSOL`/`PIPARE` and `CBLSUB`/`CBLOHD`, hidden
  by paint opacity (`hiddenClassOpacity` → `line-opacity` / `circle-opacity` / `icon-opacity`), so
  the feature stays a click-to-inspect target; `SEGMENT <n>` stays suppressed; `mlt-backdrop-*`
  mirrors.
- [x] **Text groups**: `mlt-text` = `["all", segmentLegendFilter(), …hide-lists]` per off switch over
  `MLT_TEXT_NAME_CLASSES` / `MLT_TEXT_LIGHT_CLASSES` / `MLT_TEXT_OTHER_CLASSES`; unmeasured classes
  fail open.
- [x] **Boundary style**: `symbolized` → `lines-boundary` (measured `bnd == 1`, dash-dot
  `MLT_BOUNDARY_DASH`), out of the solid/dashed pair; registered `display_base`; `plain` default
  leaves the layer group unchanged.  `show_full_sector_lines` / `point_symbol_style` are persisted
  documented no-ops (gate asserts byte-identical layers).
- [x] **Overscale notice**: `ChartView` `overscale = zoom > active.max_zoom`, `chartPlanNotices`
  warning `chart-overscale` gated by `show_overscale`, rendered as the top-right warning `Toast`
  (clear of inspector/HUD), auto-hides.
- [x] **Drawer UI**: `SetupTextSymbolsSection` (new) wires Text & Symbols; `SetupChartsSection` adds
  Show pipelines / Show cables / Full light-sector lines; five wired sections, no stubs; no new
  top-level section, no inline style.
- **Gates:** `cargo test --lib` **250 passed / 0 failed / 2 ignored**; `cargo check --all-targets`
  **0 warnings** (dev tree stopped first — mistake §24); `npx tsc --noEmit` 0; `check:view` **355**;
  `check:display` **306**; `check:telemetry` OK; `check:palette` OK; `check:tokens` **145/4**;
  `check:symbols` OK; `check:catalog` OK; `check:settings` 6; `npm run build` exit 0 — 161 modules,
  CSS 113.43 kB, JS 1,560.93 kB, docs 40 files / 0.89 MB; `git diff --check` clean.
- **Review:** `ocr review` unavailable (OpenRouter not configured) → `ocr delegate preview`
  (13 files, +1021 / −63) + `ocr delegate rule` + self-review; 4 fixes; report
  `tile-sandbox-eval/25-phase-d-slice3-review.md`.
- **Not run:** `npm run tauri:dev` visual pass (pipelines/cables off, text groups, boundary style,
  overscale notice, the new drawer controls) and `npm run tauri build`.

## What Works & Verified Gates — Phase D Slice A: Chart Features section + safety-fairway highlight (2026-12-23)

- [x] **Settings (no SQLite migration):** `highlight_safety_fairways` and `allow_base_utilities`,
  both `false` by default, on the container `#[serde(default)]` — an older `settings.json` still
  loads with both off.  Constants `HIGHLIGHT_SAFETY_FAIRWAYS_DEFAULT` /
  `ALLOW_BASE_UTILITIES_DEFAULT`; **2 new Rust tests** (`cargo test --lib` 250 → 252) pin the legacy
  default and a true/false round-trip.  Mirrored in `src/types.ts` (`AppSettings` +
  `DEFAULT_SETTINGS`).
- [x] **Preset:** `ChartToggles` gains `highlightSafetyFairways` / `allowBaseUtilities`;
  `stylePresetFromSettings` maps `highlight_safety_fairways` / `allow_base_utilities`;
  `stylePresetKey` carries both bits (a flip is a `reconcile` rebuild — `check:display` asserts it);
  `stylePresetSettingsPatch` is now an **18-field** patch and `App.tsx`'s
  `stylePresetFromSettings({…})` call maps all 18 (a new `check:view` round-trip guard fails on an
  unmapped patch key).
- [x] **Safety-fairway highlight:** measured first — 14 installed MLT archives, 14 decoded tiles,
  365 `lines` features: `FAIRWY` 7 lines + 2 text, `TSSLPT` / `TSSBND` / `TSEZNE` / `DWRTPT` 0 in
  the sample (the Base hide-list pass measured `TSSLPT`/`TSSBND`; `TSEZNE`/`DWRTPT` are the S-57
  TSS-zone and deep-water-route-part classes named by the task).  `MLT_FAIRWAY_CLASSES` = those
  five; `MLT_FAIRWAY_HIGHLIGHT_DASH = [4, 2]`; `mlt-lines-fairway` sits after `lines-dashed` and
  before `lines-boundary` / `lines-safety`, filter `["in", class, literal]`, paint
  `palette.fairwayHighlight` (new role), width `10 → 2.4 / 14 → 4`, opacity 0.95 (0.55 underlay).
  It is **not** `baseClassFiltered` — an explicit emphasis draws in Base too.  Registered
  `display_base`; the `mlt-backdrop-*` tier mirrors it.
- [x] **Palette:** new `--chart-fairway-highlight` role (`#940f94` day / `#8a1c8a` dusk / `#5a145a`
  night) + docs mirror; `CONTRAST_FLOORS.fairwayHighlight = 1.5`, in the dimmer loop and the gate's
  `FLOORED`.  Measured against each sea: day 6.19:1, dusk 2.61:1, night 1.68:1 (dusk at the 35 %
  floor 1.51 ≥ 1.5); `--chart-area` night is 1.16:1, which is why the role is its own token and
  not an alias.  No neon.
- [x] **Base utilities override:** `baseClassHideList(toggles)` returns `MLT_BASE_HIDDEN_CLASSES`
  untouched by default and drops exactly the four utility classes (`PIPSOL`/`PIPARE`/`CBLSUB`/
  `CBLOHD`) when `allow_base_utilities` is on; `buildChartStyle` additionally admits the converted-
  NOAA `pipeline-*` layers in Base (`isUtilityChartLayer`, prefix rule).  The pipeline / cable
  switches still gate paint, so "inspect in Base" and "hide by switch" compose; Standard and Other
  keep byte-identical layers.
- [x] **Drawer UI:** new `SetupChartFeaturesSection` (three labelled `ToggleList` groups — *Safety
  fairways*, *Cables and pipelines* (cables, pipelines, allow Base utilities), *Light sectors*),
  mounted by `SetupDrawer` as the sixth wired section `chart-features` between Text & Symbols and
  Charts; `SetupChartsSection` keeps the archive record, the scale lock and the actions and its
  `preset` / `onPresetChange` props are gone.  Curated set only — no new CSS, no token, no inline
  style.  Prose surfaces updated: `AGENTS.md` chart-preset row, `.cline/rules/ui-standards.md` §4d
  (five → six sections), `.cline/rules/tauri-standards.md` Rule 7.
- **Gates:** `cargo test --lib` **252 passed / 0 failed / 2 ignored**; `cargo check --all-targets`
  **0 warnings** (the operator's `tauri dev` tree — PID 59976 + cargo/tauri-cli/npm/vite nodes —
  stopped first, mistake §24); `npx tsc --noEmit` 0; `check:view` **366** (was 355);
  `check:display` **308** (was 306); `check:telemetry` OK (Chart Features section wiring + negative
  assertion on Charts); `check:palette` OK (18 scheme roles + 4 fixed); `check:tokens` **148/4**;
  `check:symbols` OK; `check:catalog` OK; `check:settings` 6; `npm run build` exit 0 — 162 modules,
  CSS 113.53 kB, JS 1,563.47 kB, docs 40 files / 0.89 MB; `git diff --check` clean.
- **Review:** `ocr review` unavailable (OpenRouter not configured) → `ocr delegate preview`
  (15 files, +573 / −87) + `ocr delegate rule` + manual pass; **1 blocking finding** — `App.tsx`
  never mapped the two new settings (a toggle that saves and does nothing; `tsc` blind to it) —
  fixed and covered by a new `check:view` round-trip gate.  Report
  `tile-sandbox-eval/26-phase-d-slice-a-review.md`.
- **Not run:** `npm run tauri:dev` visual pass (the Chart Features section, the highlight on a
  fairway cell, legibility in Dusk/Night) and `npm run tauri build`.  The converted-NOAA tier gets
  the Base admission but no fairway highlight layer (separate style layers, no `class` attribute).

## What Works & Verified Gates — Phase D Slice B: remaining chart-feature toggles, important text group, Tides/Currents stubs (2026-12-23)

- [x] **Settings (no SQLite migration):** `show_maritime_boundaries`, `show_restricted_areas`,
  `show_cautionary_notes`, `show_seabed_features`, `show_data_accuracy_notes`, `text_important`
  (all `true`) and `show_tide_stations`, `show_current_stations` (`false`), `tide_current_source`
  (`none`), on the container `#[serde(default)]`; `TIDE_CURRENT_SOURCES` = `none` | `local-file`
  validated in `normalized()` with a `none` fallback; **2 new Rust tests** (`cargo test --lib`
  252 → 254).  Mirrored in `src/types.ts` (`TideCurrentSource`, `TIDE_CURRENT_SOURCES`, 9 fields +
  defaults).
- [x] **Preset:** `ChartToggles` gains six booleans (defaults true), `StylePresetSettings` six keys,
  `stylePresetSettingsPatch` **24** fields, `stylePresetKey` **15** bits (every switch a `reconcile`
  rebuild — `check:display` asserts each), and `App.tsx`'s `stylePresetFromSettings({…})` memo maps
  all 24 (the `check:view` round-trip gate).
- [x] **Measured first** (40 archives / 40 tiles: 226 areas, 652 lines, 538 points, 140 text):
  `M_NPUB` 123 (the commonest point mark), `CTNARE` 30/25, `RESARE` 8/10, `M_QUAL` 62/10,
  `ADMARE` 2, `TESARE` 2/2, `COSARE` 3/10, `EXEZNE` 2/10, `CONZNE` 2/6, `DMPGRD` 8/2, `CTSARE` 5 + 2
  text, `M_SDAT` 2, `WEDKLP` 2/1, `MARCUL` 1; `SBDARE` 17 text ("mud", "sand"); `MIPARE` / `SILTNK`
  0 here (90-archive pass); `M_ACCY` / `M_SREL` never observed → not listed.
- [x] **Style wiring:** `MLT_MARITIME_BOUNDARY_CLASSES` (`ADMARE`/`TESARE`/`COSARE`/`EXEZNE`/
  `CONZNE`), `MLT_RESTRICTED_AREA_CLASSES` (`RESARE`/`CTNARE`/`DMPGRD`/`CTSARE`/`MIPARE`),
  `MLT_CAUTIONARY_NOTE_CLASSES` (`M_NPUB`), `MLT_SEABED_FEATURE_CLASSES` (`SBDARE`/`WEDKLP`/
  `MARCUL`/`SILTNK`), `MLT_DATA_ACCURACY_CLASSES` (`M_QUAL`/`M_SDAT`) + `featureHiddenClasses`
  → a fail-open `classHiddenFilter` on `lines` (solid/dashed), the symbolized `lines-boundary` and
  both `point_symbols` layers, **in every category**, composed inside the Base class hide-list;
  empty by default so the default layer group is byte-identical; `mlt-backdrop-*` mirrors (same
  builder, same ids).  `mlt-areas`, `mlt-depare-depth`, `mlt-lines-fairway`, `mlt-lines-safety`
  untouched; `CHART_INSPECT_SOURCE = "chart"` and MVT isolation preserved.
- [x] **Text:** `MLT_TEXT_IMPORTANT_CLASSES` (`CTNARE`/`MIPARE`/`DMPGRD`/`CTSARE`/`EXEZNE`/`CONZNE`/
  `TESARE`/`COSARE`/`M_NPUB`) = the fourth group, pairwise disjoint from names / light / other (gate
  over every pair), `SEGMENT <digits>` still suppressed in every mode.
- [x] **Tides / Currents stubs:** the three fields stay **outside** `ChartPreset` (they change no
  style) and travel `App.tsx` → `ChartView` → `SetupDrawer` as a `SetupTidesCurrents` object (the
  `depthUnit` / `SetupWorkspaceActions` pattern); new seventh drawer section `tides-currents`
  (*Tides & Currents*) with the `none — no tide or current data source is configured` source row,
  the two stub switches and "no tide or current data source is configured" copy; the save
  acknowledgement says the chart is unchanged.
- [x] **Drawer UI:** Chart Features is five labelled `ToggleList` groups (safety fairways; maritime
  limits and regulatory areas; cautionary notes, seabed and data quality; cables and pipelines;
  light sectors) with a hint that the switches gate the drawn marks while the text is governed by
  the Text & Symbols groups; Text & Symbols gains **Important text** as its first of four groups.
  Curated set only — no new CSS, no token, no inline style, no dependency.
- **Gates:** `cargo test --lib` **254 passed / 0 failed / 2 ignored**; `cargo check --all-targets`
  **0 warnings** (the operator's `tauri dev` tree — PID 51464 + cargo/tauri-cli/npm/vite nodes —
  stopped first, mistake §24); `npx tsc --noEmit` 0; `check:view` **376** (was 366);
  `check:display` **314** (was 308); `check:telemetry` OK (five Chart Features groups, four text
  groups, the Tides & Currents section and the `tides` prop); `check:palette` OK; `check:tokens`
  **148/4**; `check:symbols` OK; `check:catalog` OK; `check:settings` 6; `npm run build` exit 0 —
  163 modules, CSS 113.53 kB, JS 1,569.96 kB, docs 40 files / 0.89 MB; `git diff --check` clean.
- **Review:** `ocr review` unavailable → `ocr delegate preview` (13 files, +874 / −38) +
  `ocr delegate rule` + manual pass; 0 code fixes, 3 prose surfaces updated (`AGENTS.md`,
  `ui-standards.md` §4d, `tauri-standards.md` Rule 7).  Report
  `tile-sandbox-eval/27-phase-d-slice-b-review.md`.
- **Not run:** `npm run tauri:dev` visual pass (the new groups, the Important text switch, the Tides
  & Currents stub section, `Show restricted areas` off in Standard) and `npm run tauri build`.  The
  tide / current switches are persisted only — no layer, no feed, nothing to verify until one exists.

## What Works & Verified Gates — Phase D Slice C: units schema expansion (placeholders first) & drawer density polish (2026-12-23)

- [x] **Units schema (no SQLite migration):** ten reserved `AppSettings` fields on the container
  `#[serde(default)]` — `units_height` (m·ft), `units_wind_speed` (kt·mps·kmh), `units_temperature`
  (c·f), `units_pressure` (hpa·inhg), `units_fuel` (l·gal), `position_format` (ddm·dd·dms — ddm
  first, the HUD's own format), `date_format` (iso·locale), `time_format` (24h·12h), `bearing_mode`
  (true·magnetic), `sailing_calc` (rhumb·great_circle); one `normalize_choice` helper (unknown →
  first entry) now shared by the three pre-existing unit checks; `meteorology_units` kept as the
  documented legacy free-text slot.  **3 new Rust tests** (`cargo test --lib` 254 → 257): legacy
  defaults, bogus-value fallbacks + every valid identifier preserved, full non-default round-trip.
  Mirrored in `src/types.ts` (10 unions, 10 fields + defaults, `UnitPlaceholderSettings`).
- [x] **Single Units surface:** eighth drawer section `units` (`SetupUnitsSection`) — the four
  active chart units first (`Distance`, `Depth and soundings`, `Speed` radios + compact
  `Round soundings`), then the ten placeholders as read-only `ui-defrow` rows reading
  `<value> · Reserved / not yet wired`.  Unit controls removed from Settings → Appearance (pointer
  hint left) and the Depths section (no *Soundings in feet*); `units_depth` stays the preset's
  sounding unit, written through `changeDepthUnit`.  Props: one `units: SetupUnits` object
  (App → ChartView → SetupDrawer); `unitsDepth` / `onDepthUnitChange` deleted.
- [x] **Drawer density:** `Toggle` gains an `info` slot rendered as a **sibling** of its `<label>`
  inside a `.ui-toggle-row` wrapper (never nested — a button in a label fires with the switch);
  `SetupInfoPopover` mounts the curated `Popover` for the first time (`ⓘ`, `triggerMode="hover"`,
  opens on hover *or* keyboard focus, Escape closes and returns focus); every drawer toggle row is
  title-only with its class list in the popover.  Component-sheet rules (no new token):
  `.ui-popover` `min(280px, 82vw)` (the drawer is 320 px and clips), `.ui-toggle-list`
  `overflow: visible` with `:first-child` / `:last-child` row corner rounding, `.ui-toggle__info`.
  Chart Features hint now says the switches gate **geometry only** and names `Other text` /
  `text_other` for the `mud` / `sand` / `clay` seabed labels.
- [x] **Gates moved with the code:** `check:telemetry` adds the Units-section needles + wiring, a
  negative check that `AppearancePane` / `SetupDepthsSection` carry no unit control, a negative
  check that no drawer toggle row keeps an inline `description`, the `geometry only` / `text_other`
  hint assertions, and a Rust↔TS vocabulary mirror for all 13 unit vocabularies + 10 placeholder
  defaults.  `check:settings` still 6 sections.
- **Gates:** `cargo test --lib` **257 passed / 0 failed / 2 ignored**; `cargo check --all-targets`
  **0 warnings** (dev tree PID 48280 stopped first, mistake §24); `npx tsc --noEmit` 0; `check:view`
  **376**; `check:display` **314**; `check:telemetry` OK; `check:palette` OK; `check:tokens`
  **148/4** (unchanged); `check:symbols` OK; `check:catalog` OK; `check:settings` 6; `npm run build`
  exit 0 — 165 modules, CSS 113.95 kB, JS 1,575.40 kB, docs 40 files / 0.89 MB; `git diff --check`
  clean.
- **Review:** `ocr review` unavailable → `ocr delegate preview` (16 files, +978 / −233) +
  `ocr delegate rule` + manual pass; no further code fix was needed after the gates (two design
  catches were made while implementing: the 340 px panel could not fit the 320 px drawer, and the
  trigger cannot nest in the label); 4 prose surfaces brought back in step (`MASTER_GUARDRAILS.md`
  Rule 7 was stale since Slices A/B).  Report `tile-sandbox-eval/28-phase-d-slice-c-review.md`.
- **Not run:** `npm run tauri:dev` visual pass (compact rows + `ⓘ` panels inside the drawer on
  hover and focus, the new Units section, the trimmed Appearance pane) and `npm run tauri build`.
  The ten placeholders are persisted only — no reader, no formatter, no readout until one lands.

## What Works & Verified Gates — Phase D Slice D: specialty chart overlay seam for BOEM and USACE (2026-12-23)

- [x] **Overlay adapter seam** (`src/chartOverlays.ts`, new, pure): `CHART_OVERLAY_ADAPTERS` —
  `boem_blocks` (kind `boem-blocks`) and `usace_survey` (kind `usace-survey`), each with label,
  detail, `overlay-vectors` slot, `overlay-<id>` source id, `overlay-<id>-` layer prefix,
  source-layer, palette roles (`area` / `light`) and `installable: false`; `overlayAdapter`,
  `OVERLAY_INSPECT_SOURCES`, `isOverlaySourceId`, `OVERLAY_FILL_OPACITY = 0.18`,
  `OverlayVisibility` + `overlayVisibilityFromSettings`, `resolveOverlays(coverage, visibility)`
  → `not-installed` | `hidden` | `visible` (lowest `archive_id` wins), `activeOverlays`,
  `ChartOverlayLayer`, `ChartOverlayControls`.
- [x] **Rust (no SQLite migration):** `chart_manifest.rs` `KNOWN_KINDS` 4 → 6 with `boem-blocks`
  and `usace-survey` reserved (`INSTALLABLE_KINDS` stays `["s57-pmtiles"]`, `installability`
  refuses with the kind named) + 1 test; `settings.rs` `show_boem_blocks` / `show_usace_survey`
  (default true) + `time_zone` (`local` | `utc`, `local` first) with `TIME_ZONES`, `normalized()`
  and the existing tests extended, + 1 overlay-visibility test → `cargo test --lib` 257 → **259**.
- [x] **Style:** `overlaySourceAndLayers` + `buildChartStyle(chart, backdrop, coverage, palette,
  mltBackdropArchiveId, preset, overlays = [])` — one namespaced vector source per overlay (tiles
  by archive id through the existing `installed_tile` protocol, the archive's
  `min_zoom`/`max_zoom`/`bounds`, `vectorSourceEncoding({ tile_type })`), a translucent fill
  (`0.18`) + outline pushed to the `overlay-vectors` slot **after** the coverage outlines and
  outside `chart-base`; draws with or without a chart archive; chart order, MVT/MLT tiers and the
  2-tier underlay untouched.
- [x] **Plan / Apply:** `DisplayInput.overlays` → `DisplayPlan.overlays` (sorted by adapter id),
  `sources` order chart → mlt-backdrop → backdrop → chart-coverage → `overlay-<id>`, plan key
  carries `<id>:<archive_id>` (install/show = `reconcile`, hide = unchanged plan), Apply passes
  `plan.overlays` to both `buildChartStyle` calls; `appliedFromPlan` sourceIds include the overlay
  sources.
- [x] **Inspection:** `isInspectableFeature` admits `CHART_INSPECT_SOURCE` (`"chart"`) **or** an
  `OVERLAY_INSPECT_SOURCES` id; `mlt-backdrop` / `backdrop` / `chart-coverage` / an unregistered
  `overlay-*` stay refused; `pick_areas` exclusion unchanged; rows carry the overlay's own
  source-layer and properties.
- [x] **UI / plumbing:** `SetupChartsSection` **Overlays** group (`overlayRows`): a disabled
  `… — not installed` row with an `ⓘ` `SetupInfoPopover` until an archive of its kind is installed,
  otherwise a `Show …` visibility switch; `ChartView` resolves against `status.coverage`, threads
  the rows through `chart={{…}}` and keys the style effect on `overlayKey`; `App.tsx`
  `changeOverlayVisibility` persists `show_boem_blocks` / `show_usace_survey` and says no overlay
  archive is installed.
- [x] **Units polish:** `time_zone` placeholder row (`Time zone — Local time · Reserved / not yet
  wired`) and the control-shape direction (a unit is a labelled vocabulary → `RadioGroup`; the one
  boolean → `Toggle`) recorded in the Units section doc; "ten → eleven" placeholder wording fixed
  across the rules and comments.
- **Gates:** `cargo test --lib` **259 passed / 0 failed / 2 ignored**; `cargo check --all-targets`
  **0 warnings** (dev tree PID 63884 stopped first, mistake §24); `npx tsc --noEmit` 0; `check:view`
  **388** (was 376, overlay seam section); `check:display` **318** (was 314, overlay plan/sources/
  reconcile); `check:telemetry` OK (overlay seam wiring, `time_zone` mirror, overlay visibility
  fields); `check:palette` OK; `check:tokens` **148/4**; `check:symbols` OK; `check:catalog` OK
  (`KNOWN_KINDS` ↔ `ChartKind`, 6 kinds); `check:settings` 6; `npm run build` exit 0 — 166 modules,
  CSS 113.95 kB, JS 1,579.59 kB, docs 40 files / 0.89 MB; `git diff --check` clean.
- **Review:** `ocr review` unavailable → `ocr delegate preview` (16 files, +875 / −42) +
  `ocr delegate rule` + manual pass; 2 gate-caught wiring fixes recorded (single-line `ChartKind`
  union for the catalog mirror regex; the plan push count, apply call shape and effect deps
  extended); 4 prose surfaces updated.  Report `tile-sandbox-eval/29-phase-d-slice-d-review.md`.
- **Not run:** `npm run tauri:dev` visual pass (the Overlays group in the Charts section) and
  `npm run tauri build`.  No overlay archive can be installed in this build, so the drawn overlay
  path is verified by the pure gates and fixture plans, not by a painted frame.

## What Works & Verified Gates — Phase D Slice E1: reader headroom & pure multi-cell selector (2026-12-23)

- [x] **Reader headroom (Rust, no SQLite migration):** `src-tauri/src/chart_store.rs`
  `OPEN_READER_CAPACITY` 4 → **8** — the active chart, the 2-tier MLT underlay and the up-to-four
  same-band composited cells share one reader each; the 8-slot ceiling still bounds memory
  (≈ +131 KB private commit per handle).  Header comment + constant doc updated.  The three
  constant-coupled LRU tests now assert against the constant: `lru_capacity_evicts_in_access_order`
  (renamed from `lru_capacity_four_evicts_in_access_order`) asserts `8` and walks
  `OPEN_READER_CAPACITY + 2` archives; `lru_hit_promotion_protects_the_used_reader_from_eviction`
  and `store_keeps_at_most_the_capacity_and_evicts_the_oldest` (renamed) build
  `OPEN_READER_CAPACITY + 1` fixtures.  `cargo test --lib` **259 passed / 0 failed / 2 ignored**.
- [x] **Compositing selector** (`src/chartComposite.ts`, new, pure — no MapLibre, DOM, clock,
  logging, timers or `localeCompare`): `MAX_COMPOSITED_CELLS = 4`, `COMPOSITE_KEEP_MARGIN = 0.15`,
  `COMPOSITE_ZOOM_DEADBAND = 0.25`, `COMPOSITED_CELL_SOURCE_PREFIX = "mlt-cell-"`,
  `COMPOSITE_TRACE_LIMIT = 8`, `compositedCellSourceId(id)` → `mlt-cell-<id>`,
  `compositedCellLayerPrefix(id)` → `mlt-cell-<id>-`, `CompositeInput` (`active`, `archives`, `view`,
  optional `current`), `CompositeDecision` (`cells`, `reason`, `candidates`, `nonMltRows`),
  `selectCompositedCells`, `describeCompositedCells`.
- [x] **The rule:** anchors on the active archive's `band_priority`; MVT rows counted in
  `nonMltRows` and never composited; the active archive is never a candidate; `usableMltCoverageRow`
  + `min_zoom <= zoom` to enter; **positive** viewport overlap to enter; sticky slots for cells in
  `current` that still qualify and intersect the viewport padded by `COMPOSITE_KEEP_MARGIN`; zoom
  deadband `min_zoom - COMPOSITE_ZOOM_DEADBAND` for a seated cell; ranking overlap → extent →
  archive id; cap 4; seated cells emitted in canonical rank order; trace bounded to 8 with eligible
  rows first and per-row measured verdicts (`floor z11 > view z10.5`, `not the same band (band
  coastal, priority 2)`, `outside the view`, `eligible (not seated — 4-cell cap)`, `eligible (kept
  within the zoom deadband: …)`).  Unwired: no source, layer, plan key or `ChartView` edit.
- [x] **Gate (`scripts/check-chart-display.mjs`):** import block, purity `pureFiles` entry, header
  item 6, report line; 24 new checks (constants, id helpers, rank order, active-excluded, MVT
  exclusion + `nonMltRows`, cap verdict, measured rejection verdicts, inventory-order determinism,
  anchor refusals — null active / MVT active / unrecorded band / unreadable viewport / NaN zoom,
  floor gate + both deadband directions, sticky seats + dropped beyond the padded view + cap still
  holds, extent tie-break, archive-id tie-break, bounded trace, describe line).
- [x] **Deliberately deferred:** `MAX_TILE_CACHE_SIZE` / `MAX_TILE_CACHE_ZOOM_LEVELS` stay 512 / 4
  (`check:display` pins the literals).  They are raised in E3 together with the gate update, when
  the composited sources actually exist.
- **Gates:** `cargo test --lib` **259 passed / 0 failed / 2 ignored**; `cargo check --all-targets`
  **0 warnings** (dev tree PID 65340 stopped first, mistake §24); `npx tsc --noEmit` 0; `check:view`
  **388**; `check:display` **342** (was 318); `check:telemetry` OK; `check:palette` OK; `check:tokens`
  **148/4**; `check:symbols` OK; `check:catalog` OK; `check:settings` 6; `npm run build` exit 0 —
  166 modules, CSS 113.95 kB, JS 1,579.59 kB (bundle unchanged — nothing imports the selector yet);
  `git diff --check` clean.
- **Review:** self-review (no `ocr` run — provider not configured); one gate-caught test fix
  recorded (the `cell-beyond` verdict assertion assumed the bounded trace still listed a far
  rejection — it does not, by design, exactly like `chartMltBackdrop.boundTrace`).  Report
  `tile-sandbox-eval/30-phase-d-slice-e1-review.md`.
- **Not run:** `npm run tauri:dev` visual pass and `npm run tauri build` — the feature is not wired
  to the map until E2, so no frame changes in this slice.  Still owed from Slice D: the Overlays
  group visual pass and `npm run tauri build`.

## What Works & Verified Gates — Phase D Slice E2: viewport-scoped same-band cell compositing wired (2026-12-23)

- [x] **Plan** (`chartDisplayPlan.ts`): `DisplayInput.compositedCellIds` (previous set → sticky
  slots + zoom deadband) → `DisplayPlan.compositedCellIds` (rank order); `plan.sources` = chart →
  `mlt-cell-<id>` per cell → mlt-backdrop → backdrop → chart-coverage → overlay-<id>; the ids join
  `planKey`; a membership change is an `archive` rebuild; `AppliedDisplay.compositedCellIds`.
- [x] **Apply** (`chartDisplayApply.ts`): `readAppliedDisplay` measures the live `mlt-cell-*`
  sources (archive id from the tile URL, source key as fallback; sorted) and empties the plan key on
  drift; `appliedFromPlan` copies; both `buildChartStyle` calls carry `plan.compositedCellIds`; the
  `style built` line logs `…, underlay X, cells a,b,c`.
- [x] **Style** (`chartStyle.ts`, `chartMltStyle.ts`): `compositedCellSourceAndLayers` — one vector
  source (`mlt-cell-<id>`, tiles by archive id, the row's bounds/zoom range, `vectorSourceEncoding`)
  and one MLT group (`mlt-cell-<id>-*`, same tier, nothing muted, detail floor = the row's band
  floor) per cell; `transposeMltLayersByRole` assembles the same-band tier **role-major** (active
  cell first, then cells in plan order); `mltCanonicalLayerId` routes the S-52 category filter
  through canonical `mlt-<role>` ids for every tier — **fixing the underlay tier's latent
  category defect** (`mlt-backdrop-` stripped to `areas`/`text` → unregistered → Base);
  `mlt-backdrop` stays beneath, `overlay-vectors` last, MVT path untouched (`chart.tile_type ===
  "mlt"` gates the cell loop).
- [x] **Inspect** (`chartInspect.ts`, `ChartView.tsx`): `isInspectableFeature` admits `mlt-cell-*`
  (the underlay, the backdrop, the coverage outline and an unregistered `overlay-*` stay refused);
  `inspectRows(features, maxRows, rankOf?)` and `inspectAt(..., rankOf?)` sort by source rank
  before the dedupe; `compositedInspectRank(compositedCellIds)` = chart → cells in plan order →
  overlays → everything else; the click handler ranks with the applied cells.
- [x] **View** (`ChartView.tsx`): the existing debounced settle runs `selectCompositedCells` beside
  `decideMltBackdrop` (one `logDebug` trace each, one shared trigger, order-insensitive
  `sameCellIds` comparison), `displayInput` passes the applied cells as the sticky slots.
- [x] **Gates:** `check:display` — `appliedOf` carries the cells, I7 `expectedSources` includes
  `mlt-cell-*` (and one-source-per-cell), `pushCount` 5 → 6, plan-level checks (rank order, sources
  slice, coverage last, sticky hand-off, planKey, archive rebuild, no-op re-plan), apply/plan
  needles; `check:view` — `buildChartStyle` call shape with `plan.compositedCellIds`,
  `mltCanonicalLayerId` matrix, underlay category answers Base/Standard correctly, role-major
  transpose fixture (every fill before the first line, ids unique, nothing dropped), style/plan/view
  needles, rank-aware inspect fixtures (admission matrix, rank order, dedupe tie winner, cell-only
  click).
- **Gates:** `cargo test --lib` **259 passed / 0 failed / 2 ignored**; `cargo check --all-targets`
  **0 warnings** (dev tree PID 53688 stopped first, mistake §24); `npx tsc --noEmit` 0; `check:view`
  **414** (was 388); `check:display` **359** (was 342); `check:telemetry` OK; `check:palette` OK;
  `check:tokens` **148/4**; `check:symbols` OK; `check:catalog` OK; `check:settings` 6;
  `npm run build` exit 0 — 166 modules, CSS 113.95 kB, JS 1,586.26 kB; `git diff --check` clean.
- **Live (`npm run tauri:dev` restarted, 80 new log lines):** `composited cells
  94efb70348f19c82 (was none)` then `composited cells f04c40fe…,94efb703…,feb8d6a1…,3a0e414e… (was
  none)`; `style built for archive … — sources backdrop,mlt-backdrop,chart,mlt-cell-…×4,
  chart-coverage, layers 70, underlay …`; after an auto-switch the previously active cell became a
  composited one (`mlt-cell-c3171ecc…`); **0 errors, 0 map errors, 0 `evicted open reader`**.
- **Review:** self-review pass (report `tile-sandbox-eval/31-phase-d-slice-e2-review.md`); one
  latent defect found and fixed (underlay display-category filtering).
- **Owed:** the interactive LOOP / Mississippi Delta seam pan (operator gesture) and
  `npm run tauri build`; `MAX_TILE_CACHE_SIZE` / `MAX_TILE_CACHE_ZOOM_LEVELS` raise stays an E3
  item (no eviction evidence yet).

## What Works & Verified Gates — Setup modal cleanup + Units menu finish (2026-12-23)

- [x] **Settings window → app-level preferences only.**  `AppearancePane.tsx` rewritten as a
  pointer pane: props `{ theme }` only (no `onChange` / `saving`), a `DefRow` "Application theme"
  (was a `Badge`), and pointers to the drawer's **Display** (scheme, brightness, category, zoom
  buttons), **Charts** (archives, catalog, staleness, ENC conversion) and **Units** sections;
  `SettingsWindow.tsx` renders `<AppearancePane theme={theme} />` and passes it no zoom-controls
  preference.
- [x] **Evicted controls found a drawer home.**  `SetupDisplaySection` — `Show zoom buttons`
  (`Toggle` + `SetupInfoPopover`, `zoomControls` / `onZoomControlsChange` props threaded through
  `SetupDrawer` and `ChartView`); `SetupChartsSection` — `CatalogPreferences` sub-component with
  the `Catalog staleness (days)` numeric draft (digits only, commits on blur / Enter, a typo
  restores the persisted value) and the `Convert downloaded bundles automatically` `Toggle`
  (`staleAfterDays` / `conversionAuto` + writers, both branches of the section); `App.tsx` gained
  `changeZoomControls`, `changeCatalogStaleAfterDays`, `changeAutoConvert` (each its own
  acknowledgement, no-op when unchanged).
- [x] **Charts copy fix:** the "one archive is drawn at a time … not stitched" note now describes
  the active archive + composited same-band neighbours (E2 changed the behaviour, not the note
  until now).
- [x] **Units section finish:** `units_distance` / `units_depth` / `units_speed` are compact
  `Toggle` rows (`Distance in kilometres`, `Depth and soundings in feet`, `Speed in kilometres per
  hour`; off = the other identifier; both names in the `info` popover), `Round soundings` stays a
  `Toggle`; the 3+ option rule (`Combobox` select when one is presented) is recorded in the
  section doc; reserved rows print `US Format` / `ISO`, `AM/PM (12h)` / `24-hour`,
  `System (local)` / `UTC`.  Identifiers, vocabularies and defaults unchanged — no migration, the
  Rust↔TS mirror checks untouched.
- [x] **Gates:** `check:telemetry` — Units needles (toggle titles, printed labels, no `RadioGroup`,
  no inline `description` on a `Toggle`, the `Combobox` rule recorded), Display zoom-switch and
  Charts staleness/conversion needles + compact-row checks, the AppearancePane negative list
  extended to every evicted chart control with pointer positives; `check:catalog` — the staleness
  / conversion / zoom assertions moved from Appearance to Charts / Display plus App and ChartView
  wiring, the old `SettingsWindow` zoom assertion inverted; `check:settings` 6 (unchanged).
- [x] **Rules / docs:** `ui-standards` §4c (app-level-only bullet) + §4d (Display / Charts / Units
  rows, Switch note), `MASTER_GUARDRAILS` Rule 7, `tauri-standards` Rule 7, `AGENTS.md`
  preferences row, `docs-site/docs/user-help/getting-started.md` §3.
- **Gates:** `cargo test --lib` **259 passed / 0 failed / 2 ignored**; `cargo check --all-targets`
  **0 warnings** (dev tree stopped first, mistake §24); `npx tsc --noEmit` 0; `check:view` **414**;
  `check:display` **359**; `check:telemetry` OK; `check:palette` OK; `check:tokens` **148/4**;
  `check:symbols` OK; `check:catalog` OK; `check:settings` 6; `npm run build` exit 0 — 166 modules,
  CSS 113.95 kB, JS 1,587.27 kB (docs rebuilt); `git diff --check` clean.
- **Owed:** the visual pass in the restarted dev tree (Settings → Appearance; drawer → Display /
  Charts / Units) and `npm run tauri build`.

## What Works & Verified Gates — Eleven reserved units controls wired (2026-12-23)

- [x] **`SetupUnitsSection.tsx`:** the eleven read-only `ui-defrow` rows replaced by interactive
  controls under the heading **Saved for future readouts** — nine `Toggle` rows
  (`Height in feet`, `Temperature in Fahrenheit`, `Pressure in inches of mercury`,
  `Fuel volume in gallons`, `US date format`, `12-hour AM/PM time`, `Display time in UTC`,
  `Magnetic bearings`, `Great-circle sailing`) with both options in the `ⓘ` popover, and two
  `Combobox` selects (`Wind speed` kt/mps/kmh, `Position format` ddm/dd/dms) with the popover on
  the label; one note states the eleven are saved in settings and nothing consumes them yet.
  Typed `ReservedToggle` / `ReservedSelect` tables (`checked` / `value` / `patch` closures);
  selects keep a filter draft and write only on commit; unknown ids fall back to the first entry.
- [x] **Writer:** `SetupUnits.onReservedChange(patch: Partial<UnitPlaceholderSettings>)`, threaded
  App → ChartView → SetupDrawer (`units` object) → section; `App.tsx` `changeReservedUnit` is a
  one-key patch through `saveSettings` (no-op when unchanged, "Saved — no readout consumes this
  preference yet.").  No schema change, no migration, identifiers/defaults/vocabularies untouched.
- [x] **Gate (`check:telemetry`):** heading, both tables, nine toggle titles, two select labels,
  `Combobox`, wiring needles (`checked={row.checked(reserved)}`, `row.patch(...)`,
  `selectedValue={saved}`, `onReservedChange: (patch: …) => void`), App writer; negatives — no
  `RadioGroup`, no inline `description` on a `Toggle`, no `ui-defrow`; Rust↔TS mirror checks
  unchanged and green.
- [x] **Rules / docs:** `ui-standards` §4d Units row, `MASTER_GUARDRAILS` Rule 7,
  `tauri-standards` Rule 7, `AGENTS.md` Preferences row, `settings.rs` vocabulary comment,
  `types.ts` `UnitPlaceholderSettings` + vocabulary comment, `SetupDrawer.tsx` doc.
- **Gates:** `cargo test --lib` **259 passed / 0 failed / 2 ignored**; `cargo check --all-targets`
  **0 warnings** (dev tree stopped first, mistake §24); `npx tsc --noEmit` 0; `check:view` **414**;
  `check:display` **359**; `check:telemetry` OK; `check:palette` OK; `check:tokens` **148/4**;
  `check:symbols` OK; `check:catalog` OK; `check:settings` 6; `npm run build` exit 0 — 166 modules,
  CSS 113.95 kB, JS 1,589.25 kB; `git diff --check` clean.
- **Owed:** the visual pass in the restarted dev tree (flip a Units switch, confirm the toast and
  persistence across a restart) and `npm run tauri build`.

## What Works & Verified Gates — Units toggle rows show the active value (2026-12-23)

- [x] **`Toggle` `state` slot** (`src/components/ui/Toggle.tsx`): optional `state?: ReactNode`
  rendered inside `ui-toggle__title` as `ui-toggle__state`, with `ui-toggle__state--on` while
  checked — one label click target, no extra control.
- [x] **`ui.css`:** `.ui-toggle__state` `var(--text-faint)` off / `var(--accent-bright)` on
  (existing tokens, no `theme.css` change, no new token; `white-space: nowrap`, tokenised margin).
- [x] **`SetupUnitsSection.tsx`:** all twelve binary rows retitled `<Setting>` + `state`
  parenthetical — `Distance (nm|km)`, `Depth & soundings (m|ft)`, `Speed (kt|km/h)` (via
  `SPEED_STATE_TEXT`), `Height (m|ft)`, `Temperature (°C|°F)`, `Pressure (hPa|inHg)`,
  `Fuel volume (L|gal)`, `Date format (ISO|US)`, `Time format (24h|AM/PM)`, `Time zone
  (Local|UTC)`, `Bearings (True|Magnetic)`, `Sailing (Rhumb line|Great circle)`; `Round
  soundings` a plain toggle; the two `Combobox` selects unchanged; identifiers/defaults/mirrors
  untouched.
- [x] **Gate (`check:telemetry`):** Units needles rewritten to the setting+state shape, printed
  value names, `row.names[value] ?? value`, `Toggle` state slot and the two-token state rule
  (no raw colour); `RadioGroup` absence and compact-row checks kept.
- [x] **Rules:** `ui-standards` §4 `Toggle` inventory row (adds `state`) + §4d Units row.
- **Gates:** `cargo test --lib` **259 passed / 0 failed / 2 ignored**; `cargo check --all-targets`
  **0 warnings** (dev tree stopped first, mistake §24); `npx tsc --noEmit` 0; `check:view` **414**;
  `check:display` **359**; `check:telemetry` OK; `check:palette` OK; `check:tokens` **148/4**;
  `check:symbols` OK; `check:catalog` OK; `check:settings` 6; `npm run build` exit 0 — 166 modules,
  CSS 114.14 kB, JS 1,589.69 kB; `git diff --check` clean.
- **Owed:** the visual pass in the restarted dev tree (toggle a Units row, watch the parenthetical
  flip value + colour) and `npm run tauri build`.

## What Works & Verified Gates — BOEM / USACE overlay archives installable (2026-12-23)

- [x] **Rust admission** (`chart_manifest.rs`): `INSTALLABLE_KINDS` = `["s57-pmtiles",
  "boem-blocks", "usace-survey"]` (`KNOWN_KINDS` stays 6; `raster-tiles` / `bathymetry` / `radar`
  still refused with the kind named), `OVERLAY_KINDS` + `is_overlay_kind`; the manifest test now
  asserts the overlay kinds are installable, marked as overlays, and that the refusal for a
  reserved tier names the installable set (no SQLite migration).
- [x] **Store** (`chart_store.rs`): `commit_staged` never activates an overlay (`!overlay && …`,
  plus an info log); `activate_installed_inner` refuses an overlay archive naming its kind; new
  test `an_overlay_archive_installs_from_the_catalog_and_is_never_the_active_chart`
  (`cargo test --lib` 259 → **260**).
- [x] **TS seam:** `chartOverlays.ts` both adapters `installable: true` + `isOverlayArchiveKind`;
  `chartDisplayPlan.ts` filters overlay kinds out of the viewport switch candidates (auto-switch
  never proposes an overlay); Charts-section overlay popover/hint and App visibility toasts
  rewired to the honest "install one through the catalog / file picker" copy; `settings.rs` /
  `types.ts` comments updated.
- [x] **Overlay rendering & inspect unchanged:** `resolveOverlays` maps an installed
  `boem-blocks` / `usace-survey` row to `visible` / `hidden`; `overlay-<id>` stays in
  `overlay-vectors` above `chart-base`; `isInspectableFeature` / rank-aware `inspectRows` keep
  overlay rows below the active chart and the composited cells.
- [x] **Gates:** `check:view` (installable true + helper + kind checks), `check:display` (+2
  checks: resolve transitions, overlay row never a switch candidate), `check:telemetry` (overlay
  copy needles + negatives for `installable: false` and "installs S-57 chart archives only"),
  `check:catalog` (`INSTALLABLE_KINDS`, `OVERLAY_KINDS` / `is_overlay_kind`, the store activation
  guard and the store test).
- [x] **Rules:** `MASTER_GUARDRAILS` Rule 7, `tauri-standards` Rule 7, `AGENTS.md` overlay rows.
- **Gates:** `cargo test --lib` **260 passed / 0 failed / 2 ignored**; `cargo check --all-targets`
  **0 warnings** (dev tree stopped first, mistake §24); `npx tsc --noEmit` 0; `check:view` **414**;
  `check:display` **361**; `check:telemetry` OK; `check:palette` OK; `check:tokens` **148/4**;
  `check:symbols` OK; `check:catalog` OK; `check:settings` 6; `npm run build` exit 0 — 166 modules,
  CSS 114.14 kB, JS 1,589.89 kB; `git diff --check` clean.
- **Owed:** a live GOA BSEE import/install (no overlay archive or manifest on this machine — craft
  a manifest entry with `"kind":"boem-blocks"` and a local pmtiles payload) and
  `npm run tauri build`.

- [x] **Staged specialty overlay ingest — BOEM / USACE (Slice 1, 2026-12-23).**  New
      `src-tauri/src/chart_specialty.rs`: `classify_overlay_kind` (metadata `overlay_kind` / `kind`
      + measured `vector_layers` `boem_blocks` / `usace_survey`; refusals `bake-required`,
      `kind-mismatch`, `ambiguous`, `unrecognised`), `sniff_specialty` (read-only), `ingest_specialty`
      (stage `.staging/convert-specialty-*` → verify with `ChartArchive::open` + archive-id equality +
      adapter `sourceLayer` → `ChartStore::commit_specialty` → v1 receipt
      `charts/specialty/<archive_id>.json`).  Store: `commit_specialty` single-flight,
      `is_overlay_kind` asserted, `is_active: false`, same-kind supersede (`delete_archive_tx`) +
      `.obsolete` retirement, `already_installed` no-write short-circuit.  `chart.rs` `read_metadata`.
      Commands 12 → 14 (`sniff_specialty_archive`, `ingest_specialty_archive`; `CHART_EVENT` on a
      non-refused ingest).  TS: `SpecialtySniff` / `SpecialtyIngestOutcome`, `sniffSpecialtyArchive`
      / `ingestSpecialtyArchive`, `SpecialtyIngestPanel.tsx` mounted in `ChartPipelineModal`
      (`safeDragDrop` rect-gated + `pickFile`, `Combobox` kind `auto` / `boem-blocks` /
      `usace-survey`, `Spinner`, `Toast`, `disabled={working}`, `onLog={append}`,
      `onInstalled={onInstalled}`).  Charts overlay copy points at Chart catalog… → Chart pipeline.
- [x] **Gates:** `check:catalog` (12 → 14 commands, §3c specialty block: ingest API, refusal codes,
      no SQL, `OVERLAY_SOURCE_LAYERS` ↔ `chartOverlays.ts` mirror, store guard, tests, panel wiring +
      forbidden list, modal mount), `check:telemetry` (new copy needle), `AGENTS.md` specialty row,
      `ui-standards` §4d `Spinner` paragraph.
- **Gates:** `cargo test --lib` **266 passed / 0 failed / 2 ignored**; `cargo check --all-targets`
      **0 warnings** (dev tree stopped first, mistake §24); `npx tsc --noEmit` 0; `check:view` OK;
      `check:display` OK; `check:telemetry` OK; `check:palette` OK; `check:tokens` **148/4**;
      `check:symbols` OK; `check:catalog` OK; `check:settings` 6; `npm run build` exit 0 — 166 modules,
      CSS 114.14 kB, JS 1,600.28 kB; `git diff --check` clean.
- **Owed:** a live drop / pick of a real BOEM or USACE `.pmtiles`; Slice 2 (bake/convert from
      GeoJSON / GeoPackage / Shapefile); `npm run tauri build`.

- [x] **Specialty overlay drop zone on the catalog modal (2026-12-23).**  New `src/fileDrop.ts`
      (`useFileDropZone` — the rect-gated `safeDragDrop` hook, `devicePixelRatio` scaled), used by
      both `ChartCatalogModal.tsx` and `SpecialtyIngestPanel.tsx`.  `ChartCatalogModal.tsx`: compact
      "Specialty overlay archives (BOEM / USACE)" card near the top, **Choose overlay archive…**
      (`pickFile`, `.pmtiles`) + drop zone → `openSpecialtyPipeline(path)` (`setPipelineEntries([])`,
      `pipelineSeed`, `pipelineOpen`), zone disabled while `busy || pipelineOpen`, seed cleared in
      `closePipeline`.  `ChartPipelineModal.tsx`: specialty mode via `specialtySeed` — session effect
      and `autoConvert` refuse, `working = !specialty && phase === "working"`, `SPECIALTY_HINT`,
      stage chrome hidden, single Close, title "Chart pipeline — specialty overlay".
      `SpecialtyIngestPanel.tsx`: `seed` prop + `SpecialtyIngestSeed`, `normalizeKindChoice`,
      once-only seed sniff.  Copy: `SetupChartsSection.tsx` points at the catalog drop zone.
- [x] **Gates:** `check:catalog` (`src/fileDrop.ts` block, panel/seed needles, specialty-mode
      invariants, catalog-modal entry-point block), `AGENTS.md` specialty row, `ui-standards` §4d.
- **Gates:** `npx tsc --noEmit` 0; `check:view` OK; `check:display` OK; `check:telemetry` OK;
      `check:palette` OK; `check:tokens` **148/4**; `check:symbols` OK; `check:catalog` OK;
      `check:settings` 6; `npm run build` exit 0 — 166 modules, CSS 114.14 kB, JS 1,602.54 kB;
      `git diff --check` clean.  No Rust change in this slice (Cargo green at `12101a5`).
- **Owed:** the live drop/pick pass on the catalog modal, a real BOEM / USACE archive,
      `npm run tauri build`.

- [x] **Chart role separation — Pass 2 + pan/zoom flash fixes (2026-12-23, on top of Pass 1 `b550463`).**
      R2 role guards (`decideSwitch`, `pickChartForView`, `selectCompositedCells`, `decideMltBackdrop`,
      `coverageFeatureCollection` / `buildChartStyle` / `planDisplay.coverageArchiveIds`,
      `resolveOverlays` role+kind); R5 `overlay_inspect` (Rust/TS/settings mirror, toggle,
      `includeOverlays` default off, `overlayControlsRef`); R6 adapter `minZoom` / `labelField` /
      `labelMinZoom` / `labelRole`, `minzoom` + opacity ramps, `symbol` label layer,
      `overlayLayerIds` / `overlayLabelLayerId`; Fix A/B/C + M1 (mid-load `getStyle()` undefined is
      not drift; unchanged status not re-set; tier bump held in flight and re-bumped on failure);
      M2/L1–L5/N1–N3 review fixes; scaffolding stripped, `readAppliedDisplay inconsistent` trace kept.
- **Gates:** `cargo test --lib` 268 / 0 / 2; `cargo check --all-targets` 0 warnings; `tsc` 0;
      `npm run build` exit 0 (166 modules, CSS 114.14 kB, JS 1,608.03 kB); `check:catalog` /
      `check:display` / `check:view` / `check:telemetry` / `check:palette` / `check:tokens` 148/4 /
      `check:symbols` / `check:settings` OK; `git diff --check` clean.
- **Owed:** live `tauri:dev` seam check (overlays hidden, pan across a band/cell seam; inspect
      toggle) and `npm run tauri build`.

- [x] **UI / light-theme contrast polish (2026-12-25).**  `SpecialtyIngestPanel.tsx`: heading
      `Specialty overlay archives (BOEM / USACE) - DROP ZONE` (catalog modal heading unchanged —
      `check:catalog` needles it).  `App.css`: shared `chart-catalog__dropzone` (+ `--active`) —
      dashed `--border-strong` rim over the sunken well, accent rim + `--surface-raised` on hover,
      `--accent-soft` + `--accent-ring` halo while a drag hovers it; applied on the `Card` in both
      `ChartCatalogModal.tsx` and `SpecialtyIngestPanel.tsx`.  `theme.css` light remap one step
      deeper on surfaces/borders only (canvas #e8eef4, sunken #eef2f7, raised #e2e9f1, glow #d8e1ec,
      border #a9b8ca, border-strong #7b8ca1, border-subtle rgba(100,116,139,0.5)); mirrored in
      `docs-site/src/css/tokens.css` and `index.html`'s first-paint canvas.  Measured: border vs
      white 1.48 → 2.02:1, border-strong 2.56 → 3.44:1, text-faint on sunken 6.74:1, accent-bright
      on raised 4.85:1, text on canvas 15.27:1; dark tokens untouched.
- **Gates:** `npx tsc --noEmit` 0; `npm run build` exit 0 (169 modules, CSS 114.63 kB, JS
      1,608.23 kB); `check:tokens` 148/4, `check:palette`, `check:telemetry`, `check:catalog`,
      `check:view`, `check:display`, `check:symbols`, `check:settings` OK; `git diff --check` clean.
- **Owed:** live light-theme look of the drop zone (idle / hover / drag-active) in
      `npm run tauri:dev`, plus `npm run tauri build`.


- [x] **Stale "Conversion pending" fix + drop-zone callout tint + secondary-button contrast (2026-12-25).**
      Root cause: `isDownloadedPendingConversion` (`ChartCatalogModal.tsx`) tested
      `conversion_state !== "ready"` against the three-value vocabulary
      (`not-required` | `pending` | `ready`); every downloaded pre-baked OpenWaters bundle read as
      pending even when installed.  Live store measured: 7114 entries (all `openwaters-enc` /
      `pmtiles`), 331 installed archives, 331 current bundles, no `converted/` inbox — old predicate
      331, new predicate (`conversion_state === "pending"` && `install_state !== "installed"`) 0.
      Rust already correct (`not-required`); no crate change.  `conversionLabel()` words the
      vocabulary for the reviewed row; `openPipeline` re-reads the catalog as the dialog opens.
      Tokens: `--surface-dropzone` / `--surface-dropzone-active` (light `#fff3d3` / `#ffe6ad`),
      `--control-secondary-bg` / `--control-secondary-border` / `--control-secondary-ink`
      (light `#dce6f1` / `#4a6b8c` / `#10263c`) — mirrored in `docs-site/src/css/tokens.css`;
      `.chart-catalog__dropzone` sits on the callout token, `.ui-btn--secondary` on the control
      tokens (rim vs white card 2.02 → 5.57:1; hover accent ink 4.70:1).  `--surface-sunken`
      unchanged for wells.  `check:catalog` gained the predicate + drop-zone token guards.
- **Gates:** `npx tsc --noEmit` 0; `npm run build` exit 0 (CSS 114.97 kB, JS 1,608.34 kB);
      `check:tokens` 158/4, `check:palette`, `check:telemetry`, `check:catalog`, `check:view`
      (418), `check:display` (369), `check:symbols`, `check:settings` OK; `cargo test --lib`
      268 passed / 0 failed / 2 ignored.
- **Owed:** live light-mode look of the drop zone states and secondary buttons in
      `npm run tauri:dev`; `npm run tauri build`.

- [x] **Bare chart labels (zero-halo test), catalog DROP ZONE heading, light small-text contrast (2026-12-25).**
      `chartPalette.ts`: `CHART_TEXT_HALO_WIDTH = 0` + `CHART_TEXT_HALO_ENABLED`; both builders gate
      the halo paint on it — `chartMltStyle.ts` (`mlt-text` measured `halo_color_token` /
      `halo_width`, `mlt-soundings-label` 1.5), `chartStyle.ts` (S-57 `depcnt-label` / `soundg-label`
      1.5, overlay label 1.2).  Colour stays per-mode via `haloFor(palette)` when re-enabled.
      `check-chart-view.mjs`: bare-ink runtime assertions + `CHART_TEXT_HALO_ENABLED` wiring +
      unconditional-halo regex guards (418 → 423); `check:palette` unchanged.  `ChartCatalogModal.tsx`
      heading → `Specialty overlay archives (BOEM / USACE) - DROP ZONE` with the `check:catalog`
      needle updated.  Light `--text-faint` #475569 → #3f4c5e (theme.css + docs tokens mirror):
      white 7.58 → 8.73:1, sunken 6.74 → 7.76:1, dropzone 7.90:1, active 7.14:1; `--text-dim` stays
      #334155 (10.35:1).
- **Gates:** `npx tsc --noEmit` 0; `npm run build` exit 0 (CSS 114.97 kB, JS 1,608.02 kB);
      `check:tokens` 158/4, `check:palette`, `check:view` 423, `check:catalog`, `check:telemetry`,
      `check:display` 369, `check:symbols`, `check:settings` OK; Node probe shows the MLT text paints
      carry `text-color` only.
- **Owed:** live `tauri:dev` look at bare labels over Day / Dusk / Night water — decides the halo
      step-back (`CHART_TEXT_HALO_WIDTH` one-line change) — and `npm run tauri build`.

- [x] **Conservative floored sounding labels + darker light hint tier (2026-12-25).**
      `chartPreset.ts` `depthLabelExpression`: `["to-string", ["floor", value-in-unit]]` — metres
      floor the chart value, feet floor the exact 0.3048 conversion; reaches MLT
      `mlt-soundings-label`, S-57 `soundg-label` and the contour `depcnt-label` (one builder).
      `round_soundings` no longer changes the canvas (both modes whole floored) but still governs
      the `formatSoundingDepth` readouts and the preset key.  Guards unchanged and now evaluated:
      `usableDepthFilter` admits numeric / numeric-string >= 0; missing, null, non-numeric and
      negative (drying) values are excluded before `floor`; 0.4 m still prints "0"; "19.9" parses.
      `CHART_TEXT_HALO_WIDTH = 0` intact.  `check-chart-view.mjs`: floored m/ft expression
      assertions, rounding-flag no-op on canvas, readout assertion, and a small style-spec
      evaluator checking printed numbers + the admission matrix (423 → 429 checks).
      Light `--text-faint` #3f4c5e → **#2d3748** (theme.css + docs tokens mirror): white 8.73 →
      11.99:1, sunken 7.76 → 10.66:1, canvas 10.26:1, raised 9.80:1, dropzone 10.85:1, active
      9.80:1, secondary fill 9.50:1.  Flagged: hints now sit a step darker than `--text-dim`
      #334155 (10.35:1); restore with `--text-faint: #3a4658` or `--text-dim: #283444`.
      Sweep: no hex literals in ui.css/App.css/views, status bar + `.ui-hint` read
      `var(--text-faint)`, no `#3f4c5e` left in src or dist.
- **Gates:** `npx tsc --noEmit` 0; `npm run build` exit 0 (CSS 114.97 kB, JS 1,607.91 kB);
      `check:tokens` 158/4, `check:palette`, `check:view` 429, `check:catalog`, `check:telemetry`,
      `check:display` 369, `check:symbols`, `check:settings` OK; runtime probe shows
      `["to-string",["floor",…]]` in m and ft with zero halo keys.
- **Owed:** `npm run tauri:dev` look at floored numerals (a 0.4 m shoal printing "0", the 0.3 m
      feet boundary) and `npm run tauri build`.

- [x] **Sounding placement dots gated off (2026-12-25).**  `chartPreset.ts`:
      `CHART_SOUNDING_DOTS_ENABLED = false` — no sounding circle emitted.  `chartMltStyle.ts`:
      `mlt-soundings` circle behind the flag; `chartStyle.ts`: S-57 `soundg` circle behind the
      flag (conditional spread).  Labels untouched: floored `depthLabelExpression`,
      `CHART_TEXT_HALO_WIDTH = 0`, `MLT_SOUNDINGS_LABEL_MIN_ZOOM`; category-table entries
      (`mlt-soundings`, `soundg`) kept so the flag flips back cleanly.  SOUNDG inspection still
      answers — the label layer draws the `soundings` / `soundg` source-layer and `chartInspect`
      filters on source / source-layer.  `check-chart-view.mjs` (429 → 432 checks): MLT layer count
      11 → 10 (foreground + underlay), id order without `mlt-soundings`, circle-vs-symbol proof on
      the soundings source-layer, flag assertions (false + both builders read it), S-57
      conditional-shape guard, floor assertions narrowed to the label.
- **Gates:** `npx tsc --noEmit` 0; `npm run build` exit 0 (CSS 114.97 kB, JS 1,607.52 kB);
      `check:tokens` 158/4, `check:palette`, `check:view` 432, `check:catalog`, `check:telemetry`,
      `check:display` 369, `check:symbols`, `check:settings` OK; `git diff --check` clean; runtime
      probe: 10 MLT layers, no `mlt-soundings`, label on `soundings` at minzoom 12, floored field,
      zero halo keys.
- **Owed:** `npm run tauri:dev` look at bare numerals (no dot anchor) and a click on a numeral
      returning the SOUNDG row; `npm run tauri build`.

- [x] **Pre-commit review + checkpoint (2026-12-25).**  Reviewed the whole polish-pass diff
      (drop-zone/heading/contrast, stale conversion-pending predicate, zero-halo switch, floored
      soundings, sounding-dots switch, gate updates): no regression or dead code found; three
      stale-comment/import-order items fixed — `chartPreset.ts` header + `ChartPreset.sounding`
      doc, `chartMltStyle.ts` `mlt-soundings-label` comment, `chartStyle.ts` `depcnt-label` /
      `soundg-label` comments (all still described "unit and rounding" on the canvas) — recorded as
      `memory-bank/mistakes.md` §32.  `src-tauri/Cargo.toml` carries a pre-existing, content-free
      change (line endings only, excluded from this commit).
- **Open items at this checkpoint:** `npm run tauri:dev` — look at bare sounding numerals over
      shoal water with no dot anchor and confirm a click on a numeral returns the SOUNDG row, plus
      the light-mode pass on the drop zone / secondary buttons; `npm run tauri build`; the
      light-mode ink ladder note (`--text-faint` #2d3748 now sits a step darker than `--text-dim`
      #334155 — restore with `--text-faint: #3a4658` or `--text-dim: #283444`); a decision on
      `CHART_TEXT_HALO_WIDTH` (0) and `CHART_SOUNDING_DOTS_ENABLED` (false) after that live look.
- **Gates at this checkpoint:** `npx tsc --noEmit` 0; `npm run build` exit 0 (CSS 114.97 kB, JS
      1,607.5 kB); `check:tokens` 158/4, `check:palette`, `check:view` 432, `check:catalog`,
      `check:telemetry`, `check:display` 369, `check:symbols`, `check:settings` OK; `git diff
      --check` clean; `cargo test --lib` 268 passed / 0 failed / 2 ignored (run on the soundings
      pass — no Rust change since).
- **Not run:** `npm run tauri:dev`, `npm run tauri build`, `cargo check --all-targets` (no crate
      edit in these passes).

- [x] **Pan/zoom flare fix: gated flash trace, in-place tier ops, tier hysteresis (2026-12-25).**
      Root cause: `diffDisplayPlan` folded any composited-cell / underlay change into
      `archiveChanged` → `applyDisplayPlan` → `map.setStyle(style, { diff: false })` (full style
      teardown, tile caches dropped, full-window repaint); `decideMltBackdrop` had no hysteresis
      (hard edges at the active cell bounds and band floor); `decideSwitch` switched on a
      same-band seam crossing (backend activation + rebuild for an identical scene).
      New: `src/chartFlashTrace.ts` (`CHART_FLASH_TRACE_ENABLED = false` — no listener when off;
      `style.load` = rebuild marker; `styledata`/`sourcedata`/`error`/`idle`/`moveend`/`zoomend`
      traced with `+ms` and a plan-key FNV-1a hash), wired in the map-creation effect.
      `DisplayPlan`/`AppliedDisplay` gain `structureKey`; `diffDisplayPlan` gains `compositeOnly` /
      `underlayOnly`; `applyCompositeCellsInPlace` / `applyUnderlayInPlace` add/remove sources and
      layers in place (no `setStyle`, no sprite refresh, no camera move); `chartSameBandTier` /
      `chartUnderlayTier` are the one derivation shared with `buildChartStyle`;
      `planLayerInsertions` (pure, `chartMltStyle.ts`) keeps the role-major order byte-identical
      (gated equivalence test).  Hysteresis: `MLT_BACKDROP_KEEP_MARGIN` 0.15 /
      `MLT_BACKDROP_ZOOM_DEADBAND` 0.25 with `current`, covering-challenger displacement,
      padded-fill hold; `paddedBounds` shared from `chartViewSwitch.ts`; same-band switch keep
      while the active covers `SUBSTANTIAL_VIEWPORT_SHARE`.
- **Gates:** `check:display` 369 → 385, `check:view` 432 → 436; `npx tsc --noEmit` 0;
      `npm run build` exit 0 (CSS 114.97 kB, JS 1,612.64 kB); `check:tokens` 158/4,
      `check:palette`, `check:catalog`, `check:telemetry`, `check:symbols`, `check:settings` OK;
      `git diff --check` clean.
- **Owed:** live `tauri:dev` sweep with `CHART_FLASH_TRACE_ENABLED = true` (five sweeps: inside a
      cell, across a same-band seam, across a cell floor, across the active cell edge, across a
      band floor) to confirm 0 `style.load` during camera-only movement; `npm run tauri build`.
      Follow-up: pinned ping-pong underlay swap (currently hysteresis-only; an underlay archive
      swap is one rebuild).

- [x] **Open Code Review (`ocr`) pass on the pan/zoom tier work (2026-12-25).**  `ocr` v1.13.2 is
      installed but has no LLM endpoint configured, so delegation mode ran: `ocr delegate preview`
      (11 reviewable files; `src-tauri/Cargo.toml` excluded, `memory-bank/*.md` unsupported ext)
      + `ocr delegate rule` (one system TS/JS rule group) and a manual review against it.  Fixed:
      nested ternaries in `chartMltBackdrop.ts` (verdict + reason → if/else), the filled-active
      displacement edge case (held incumbent no longer displaced while `fillsStrict`), the hardcoded
      `"mlt-backdrop"` literal in `chartDisplayPlan.ts` (now `MLT_BACKDROP_SOURCE_ID`), up to three
      `map.getStyle()` serialisations per settle in `applyCompositeCellsInPlace` (now at most two),
      and the "incumbenting" comment typo in `chartViewSwitch.ts`.  Noise left alone: the still-used
      `ChartBounds` type import, single (wrapped) ternaries, the existing spec `as` casts, `_event`
      params in the gated trace; no `var` / loose equality / `any` / inline style / console / eval /
      secrets in the added lines.
- **Gates after the fixes:** `npx tsc --noEmit` 0; `npm run build` exit 0 (CSS 114.97 kB, JS
      1,612.67 kB); `check:tokens` 158/4, `check:palette`, `check:view` 436, `check:display` 385,
      `check:catalog`, `check:telemetry`, `check:symbols`, `check:settings` OK; `git diff --check`
      clean.
- **Owed (unchanged):** live `tauri:dev` sweep with `CHART_FLASH_TRACE_ENABLED = true`;
      `npm run tauri build`.

## What Works — Navigation & Drawer Layout Standard (2026-12-25)
- [x] **One navigation rail, five top-level modules** (`SetupDrawer.tsx`): `Charts` (default,
      first), `Voyage Planning`, `Hydro & Met`, `Vessel & Resources`, `Help & Support`. An
      unwired module opens `SetupPlaceholderSection` (honest "Not built yet") instead of a blank
      panel; `Hydro & Met` mounts the Tides & Currents stub, `Vessel & Resources` the single
      Units surface, `Help & Support` the workspace actions.
- [x] **Charts drawer tab cap** — four simulated tabs (`Display`, `Depths & Bathymetry`,
      `Features & Symbols`, `Catalog & Overlays`) as a real `role="tablist"` (roving tabindex,
      Arrow/Home/End, `aria-labelledby` tabpanel); the cap is 4–5 and a further concern joins a
      tab behind the hairline `setup-drawer__divider` before another tab is added.
- [x] **Control ergonomics** — two-choice options are state-titled `Toggle` rows (`Depth shading
      (4 shades)`, `Boundary style (Symbolized)`, `Point symbol style (Paper chart)`), never
      radios; explanations sit in the `ⓘ` popovers / `help` disclosures; `Catalog & Overlays`
      puts actions first, then state, with chart properties on demand behind the active-chart
      row's `ⓘ` (`archiveRecord`). Surfaces 2 (tool toolbar) and 3 (right-click context menu)
      are documented as reserved / not built.
- **Verified gates (2026-12-25):** `tsc --noEmit` 0; `check:telemetry` (module-tree / tab-cap /
  routing / ergonomics / actions-first order / record-in-disclosure assertions) OK; `check:view`
  436; `check:display` 385; `check:catalog`; `check:palette`; `check:symbols`; `check:settings`
  6; `check:tokens` 158/4; `npm run build` exit 0.
- **Not run (owed):** live `npm run tauri:dev` visual pass (rail tree, four tabs, state-titled
  toggles) and `npm run tauri build`; no Rust change, so `cargo test --lib` was not re-run.

## What Works — Teal Submenu Tab Standard & Drawer Polish (2026-12-25)
- [x] **Submenu / segmented tab standard** (`ui-standards.md` §8): unselected tabs keep the
      `--tab-border` rim and a raised hover; the selected tab (`aria-selected="true"`) is the TEAL
      `--tab-active-bg` tile with `--tab-active-fg` white text — never `--accent`; the `active`
      prop is not passed to the tab `Button`; `text-wrap: balance` keeps the 2×2 grid tidy at 320 px.
- [x] **Tab tokens** in `theme.css` (`:root` + `[data-theme="light"]`) mirrored into
      `docs-site/src/css/tokens.css`: `--tab-active-bg #0e8177`, `--tab-active-fg #ffffff`,
      `--tab-border #62768c` (dark) / `#7b8ca1` (light) — white-on-teal 4.75:1, tile 3.08:1 / 4.75:1
      on the card, rim 3.13:1 / 3.44:1.
- [x] **Units explanation behind `ⓘ`**: the paragraph between `Round soundings` and "Saved for
      future readouts" is now the `Units` group-label `SetupInfoPopover`; the saved-in-settings
      note stays.
- **Verified gates (2026-12-25):** `tsc --noEmit` 0; `check:tokens` 164/4; `check:telemetry` (tab
  tokens, teal hue, three contrast pairs, token-only tab rules, no `[data-theme]` branch, no
  `active={selected}`, units `ⓘ`) OK; `check:palette`; `check:view` 436; `check:display` 385;
  `check:catalog`; `check:settings` 6; `check:symbols`; `npm run build` exit 0.
- **Not run (owed):** live `npm run tauri:dev` visual pass (tab labels at 320 px, teal tile in
  Day/Dusk/Night) and `npm run tauri build`.

## Review Pass & Checkpoint — Navigation Standard (2026-12-25)
- **ocr delegate review** (`ocr delegate preview --format json` + `ocr delegate rule --format json`):
  23 changed files — 11 reviewable code/CSS files (rule groups: default CSS +
  `**/*.{ts,js,tsx,jsx,mjs,cjs,mts,cts}`) and 12 `.md` files excluded as `unsupported_ext`
  (hand-reviewed for factual accuracy).
- **Fixed:** 2 High (nested ternaries in `SetupDrawer` → `nextTabIndex` / `drawerKicker` helpers),
  1 Medium (`findIndex === -1` guard in the tab key maths), 2 Low (gate slice guard in
  `check-chart-telemetry.mjs`; *Return to chart* conditionality in `using-the-dashboard.md`).
- **Gates after the fixes:** `tsc --noEmit` 0; `check:tokens` 164/4; `check:telemetry` OK;
  `check:view` 436; `check:display` 385; `check:catalog`; `check:palette`; `check:symbols`;
  `check:settings` 6; `npm run build` exit 0; `git diff --check` clean.
- **Checkpoint commit:** staged all reviewed changes except `src-tauri/Cargo.toml` (no content diff).
  **Not run:** `npm run tauri:dev` visual pass, `npm run tauri build`.

## What Works — Segmented Buttons, Theme Preview Buttons & Disclosure (2026-12-26)
- [x] **Segmented multi-choice buttons** (`RadioGroup variant="segment"`, the `segment` shape of
      the one radio control): equal-width tiles (`grid-auto-columns: minmax(0, 1fr)`), **no radio
      circles**, the `--tab-border` rim + raised hover unselected, the orange `--segment-active-bg`
      / `--segment-active-fg` selected state, `caption` + `help` (`ⓘ`) header row.  Mounted by the
      Display tab for the S-52 **display category** (`Base` / `Standard` / `Other`); the native
      radio input stays in the DOM for arrow-key traversal.  `ui.css` carries
      `.ui-radio-group--segment` / `.ui-radio--segment` (token-only).
- [x] **Theme selector preview buttons** (`Day` / `Dusk` / `Night`) moved out of the Display tab:
      a `radiogroup` of `Button`s mounted by `SetupDrawer` **directly below the four-tab Charts
      strip** behind a hairline and light padding (`.setup-drawer__scheme-bar`), each wearing
      `.setup-drawer__scheme-button--<tone>` and its own palette — Day light face / grey rim /
      bold green selected ink, Dusk dark slate / blue rim / bold white, Night dark charcoal /
      charcoal rim / bold white.  Roving tabindex through the shared `nextTabIndex`; the group's
      explanation is its `ⓘ` popover.
- [x] **17 new tokens per theme block** (`--segment-active-bg #c94f08`, `--segment-active-fg
      #ffffff`, and the five `--scheme-<tone>-*` faces for day / dusk / night) mirrored into
      `docs-site/src/css/tokens.css`; only the three unselected rims remap per UI theme.
      Measured: white-on-orange 4.56:1 and the tile 3.21:1 (dark card) / 4.56:1 (light);
      rims 5.71 / 6.83 / 4.25:1 on the dark card and 4.76 / 5.93 / 10.35:1 on the light.
- [x] **Disclosure fold-in** — both remaining Display-tab prose paragraphs are gone; the scheme
      and display-category explanations live in their groups' `SetupInfoPopover` `ⓘ` disclosures.
- **Verified gates (2026-12-26):** `tsc --noEmit` 0; `check:tokens` 198/4; `check:telemetry`
  (orange pair + hue, segmented + preview token-only rules, all `--scheme-*` pairs and rims, the
  scheme bar's placement below the tab strip, the scheme picker's absence from
  `SetupDisplaySection`) OK; `check:view` 436; `check:display` 385; `check:palette`;
  `check:catalog`; `check:symbols`; `check:settings` 6; `npm run build` exit 0 (CSS 119.58 kB, JS
  1,616.72 kB); `git diff --check` clean.
- **Not run (owed):** live `npm run tauri:dev` visual pass (the three preview faces, the orange
  segment, the scheme bar below the tabs) and `npm run tauri build`; no Rust change, so
  `cargo test --lib` was not re-run.

## What Works — Scheme Preview Hover Halo & Settled Selected Frame (2026-12-26, uncommitted)
- [x] **Hover cue = ring + glow**: `--scheme-<tone>-halo` (hex ring) and `--scheme-<tone>-glow`
      (rgba glow), per tone, in both theme blocks — `box-shadow: 0 0 0 2px var(--scheme-halo),
      0 0 12px 2px var(--scheme-glow)` on the hover rule.  The dark Dusk / Night tiles now hover
      with a halo brighter than their rim (Dusk `#38bdf8`, Night `#cbd5e1` in the dark block);
      Day keeps its halo-first grey ring with no fill change.
- [x] **Selected = settled**: the active fill inside a 2 px ring of its own ink (`border-color` +
      `inset 0 0 0 1px var(--scheme-active-fg)`), bold copy, no glow — legible in Day (green frame),
      Dusk and Night (white frames) where the fills alone are only 1.16:1 / 1.28:1 on the card.
- [x] **Tokens**: 6 new declarations per block, mirrored into `docs-site/src/css/tokens.css`;
      `check:tokens` 198/4 → 210/4.  `check:telemetry` gained the halo/glow declarations, the
      halo-vs-card and halo-vs-dark-face contrasts, the seven-alias tone mapping and the
      "neither hover nor selected may reference `--scheme-rim`" rules (tamper-tested).
- **Verified gates (2026-12-26):** `tsc --noEmit` 0; `check:tokens` 210/4; `check:telemetry` OK;
  `npm run build` exit 0; `git diff --check` clean.
- **Not run (owed):** live `npm run tauri:dev` visual pass and `npm run tauri build`; not committed
  (no checkpoint requested).

## What Works — Day Preview Baseline & the Theme-Switching Special Case (2026-12-26)
- [x] **Day tile baseline harmonized with the unselected Charts tabs**: `--scheme-day-rim` is now
      that theme's `--tab-border` (`#62768c` dark 3.13:1 on the card, `#7b8ca1` light 3.44:1) and the
      resting face is a quiet light `#dbe4ee` (16.34:1 from black, ink `#475569` 5.90:1) instead of
      the near-white `#f1f5f9`.  The resting rule no longer adds a second ring, so a preview at rest
      is a crisp 1 px rim like an unselected tab.  Dusk / Night frames and hover halos unchanged.
- [x] **Special-case rule documented** (`ui-standards.md` §3/§7/§8 + checklist, `MASTER_GUARDRAILS.md`
      Rule 7, `tauri-standards.md` Rule 7, `memory-bank/decisionLog.md`): selecting Dusk or Night
      switches the whole application theme, so a preview's settled frame is only seen inside its own
      theme; the unselected dark tiles in Day mode telegraph their target theme and there is no
      separate selected-in-Day state.
- [x] **Gate**: Day-rim grey check → `--scheme-day-rim === --tab-border` equality; Day face 12…17.5:1
      quiet-light band; resting rule must carry no `box-shadow`.  Tamper-tested both directions.
- **Verified gates (2026-12-26):** `tsc --noEmit` 0; `check:tokens` 210/4; `check:telemetry` OK;
  `npm run build` exit 0; `git diff --check` clean.
- **Not run (owed):** live `npm run tauri:dev` visual pass and `npm run tauri build`.

## What Works — Day-Mode Dusk / Night Preview Tiles Rest Like the Unselected Tabs (2026-12-26)
- [x] **Day mode (light block) only**: `--scheme-dusk-surface` / `--scheme-night-surface` =
      `--surface-card` (`#ffffff`); `-ink` = `--text-dim` (`#334155`); `-halo` = `-rim`
      (`#0369a1` / `#334155`) with matching glows.  Rims were already dark-blue / charcoal.
- [x] **Untouched**: the dark block (Dusk `#1a2637`, Night `#18212f` faces; `#cbd5e1` / `#94a3b8`
      inks; `#38bdf8` / `#cbd5e1` halos), the selected frames (`-active-bg` `#24344c` / `#0b1220`,
      white ink), the Day selected green frame, and `src/App.css` (no rule change).
- [x] **Gate**: Night dark-charcoal assertion scoped to `:root` (thresholds/message unchanged);
      light block gains `surface = --surface-card`, `ink = --text-dim`, `halo = -rim` for dusk /
      night.  Three-way tamper test passed; tokens 210/4 (value-only edits, mirrored in
      `docs-site/src/css/tokens.css`).
- [x] **Docs**: `ui-standards.md` §8 Day mode bullet + special-case cross-reference + token
      contract; one-sentence accuracy mirrors in `MASTER_GUARDRAILS.md` Rule 7 and
      `tauri-standards.md` Rule 7.
- **Verified gates (2026-12-26):** `tsc --noEmit` 0; `check:tokens` 210/4; `check:telemetry` OK;
  `npm run build` exit 0; `git diff --check` clean.
- **Not run (owed):** live `npm run tauri:dev` visual pass and `npm run tauri build`.

## What Works — Generic Table-Driven Context Menu (2026-12-26)
- [x] **Template core** `src/components/ui/contextMenu/` (11 modules): `types`, pure `registry`
      (`register` / `unregister` / `resolve`), `geometry` (`placeContextMenu` flip / shift / clamp),
      `keyboard` (`resolveMenuKey` — skip disabled, wrap, Home/End, Enter/Space, one submenu level),
      `editTarget` (pure classifier + DOM facts), `standardGroups` (baseline Edit table +
      `propertiesItem` in the reserved `inspect` group), `editActions` (DOM half, opt-in),
      `ContextMenuSurface` (role=menu/menuitem/separator, aria-activedescendant, aria-disabled),
      `useContextMenu` (controller, dismissal, focus restoration), `ContextMenuProvider` (window
      host: document `contextmenu`, native deferral on editable targets, never swallows an empty
      menu), `index` barrel.  Zero imports from `src/chart*` / `src/contextMenu` (gate-enforced).
- [x] **CSS** `.ui-context-menu*` appended to `ui.css` (token-only, no new token, `z-index: 8600`,
      coordinates as `--context-menu-x/-y`, submenu fixed-position sibling of the scroll list).
- [x] **RoutePro adapter** `src/contextMenu/*` + `src/chartContextMenu.ts`: tables (`chart.view`
      200, `chart.clipboard` 300, `inspect.properties` 900), the `data-context-menu-owner` policy
      and `AppContextMenu` mounted in `App.tsx` and `SettingsWindow.tsx`.
- [x] **ChartView**: single `readInspectResult` helper (`queryRenderedFeatures` count stays 1),
      `map.on("contextmenu")` + mousedown rotate guard (> 4 px) + `map.once("move", close)`,
      `data-context-menu-owner` on the map container, `chartMenuActionsRef` (zoom, return-to-chart,
      open catalog, show properties, notify).
- [x] **Gate** `npm run check:menu` (327 checks) added to `package.json`; Rule 7 mirrors updated
      (`MASTER_GUARDRAILS.md`, `tauri-standards.md`, `ui-standards.md` §4/§8/checklist, `AGENTS.md`,
      barrel doc comment).
- **Verified gates (2026-12-26):** `tsc --noEmit` 0; `check:menu` 327; `check:tokens` 210/4;
  `check:telemetry` OK; `check:view` 436; `check:display` 385; `check:palette` / `check:catalog` /
  `check:settings` OK; `npm run build` exit 0 (CSS 122.12 kB, JS 1,639.43 kB); `git diff --check`
  clean.
- **Live evidence (running `npm run tauri dev` window, WebView2):** the persistent log carries two
  `[context-menu] open: 3 group(s), 7 item(s)` records — the chart right-click opened the shared
  menu (`chart.view` 4 + `chart.clipboard` 2 + `inspect.properties` 1, the Edit group empty and
  dropped on a canvas hit) — with no `[context-menu]` warning/error records and no runtime fault.
- **Release compile:** `cargo build --release` **exit 0** (release exe 11.1 MB).  The first
  `npm run tauri build` attempt died inside `rustc` with `0xc0000409` / STATUS_STACK_BUFFER_OVERRUN
  while compiling the third-party `rayon` crate — a transient compiler crash, not a diagnostic; the
  retry compiled it cleanly.  The MSI/NSIS installer bundling step of `npm run tauri build` is
  still **owed**.
- **Not run (owed):** the interactive `npm run tauri:dev` visual checklist (corner clamping,
  right-drag rotate, Escape / outside / blur / resize / scroll dismissal, keyboard skip-disabled,
  Properties on a charted feature, native menu inside an input, Day / Dusk / Night faces, real
  clipboard paste).

## What Works — Context Menu Review Fixes + Reset Rotation & Pitch (2026-12-26)
- [x] **Opt-in Edit path (H1, H2, M4, M8, M9):** `<input>` allow-list
      (`SELECTION_CAPABLE_INPUT_TYPES` / `KNOWN_INPUT_TYPES` / `isSelectionCapableInputType`),
      `rangeWithinElement` ownership in `describeEditFacts` + `captureEditSnapshot` +
      `deleteSelection` + `insertTextFallback`; `insertTextFallback` returns `boolean` (honest paste
      failure); `restoreSelection` re-run after the clipboard await; `fieldSelection` guards
      `selectionStart/End`; `addRange` try/catch; live-selection-first Copy.
- [x] **Registry / surface / host:** unactionable rows disabled (`UNACTIONABLE_ITEM_REASON`);
      duplicate item ids deduped (first wins); surface rows keyed by index + `Map<id, index>`;
      `.catch(logError)` on the edit-runner and clipboard chains; `SettingsWindow` `onEditFailed`.
- [x] **Focus / MapLibre / interaction:** body / documentElement not treated as previous focus;
      surface claims Escape submenu-first (capture only outside the surface); Tab closes without
      preventDefault; `onMouseDown` scoped to `[role="menuitem"]`; selection accepted by either
      endpoint or `containsNode`; `rightDown` timestamped (+ mousemove drag flag, 1500 ms TTL);
      `move`-close skipped while `isMoving()` / `isRotating()` and detached on close; `archiveId`
      guards `showProperties`.
- [x] **`chart.reset-view`** ("Reset rotation & pitch", `chart.view` priority 35, shown only when
      `|bearing| > 0.5 || |pitch| > 0.5`) → `map.easeTo({ bearing: 0, pitch: 0, duration: 250 })`.
- [x] **Gate:** `check:menu` 327 → **373** (side-effect / dynamic import scan, `style={{` on all core
      files, unactionable / dup-id / input-type unit checks, toast z-index, new needles).
- **Verified gates (2026-12-26):** `tsc --noEmit` 0; `check:menu` 373; `check:tokens` 210/4;
  `check:telemetry` OK; `check:view` 436; `check:display` 385; `check:palette` / `check:catalog` /
  `check:settings` OK; `npm run build` exit 0; `git diff --check` clean.
- **Not run (owed):** live `npm run tauri:dev` visual checklist and `npm run tauri build`.
## What Works — Vessel Record in the Drawer's Vessel & Resources Module (2026-12-26)

- [x] **Schema V010** (`src-tauri/migrations/V010__vessel_technical_fields.sql` + the `MIGRATIONS`
      entry in `db.rs`): 17 `ALTER TABLE vessel_info ADD COLUMN`s — `mmsi`, `main_engine_type`,
      `fuel_grade`, `generator_type`, `ops_mode` as `TEXT NOT NULL DEFAULT ''`; `gross_tonnage`,
      `net_tonnage`, `gross_registered_tonnage`, `deadweight_tonnage`, `length_overall_m`,
      `length_between_perpendiculars_m`, `breadth_m`, `deep_draft_m`, `height_m`,
      `daily_generator_consumption_l`, `block_coefficient`,
      `block_coefficient_reference_draft_m` as nullable `REAL`.  V001–V009 untouched; existing rows
      keep their data and gain `''` / NULL.
- [x] **`src-tauri/src/vessel.rs`**: `VesselInfo` extended (derives `PartialEq`, no `Eq` — the
      measurements are `f64`), `normalized()` trims + bounds the 12 text fields and the notes and
      refuses a non-finite / negative / over-limit measurement or a Cb outside (0, 1], the UPSERT
      and SELECT carry all 26 columns.  Three new tests: `v010_migrates_a_v009_vessel_row_forward`
      (in `db.rs`), `an_unrecorded_measurement_stays_unrecorded_in_the_row`,
      `impossible_measurements_are_refused_and_name_the_field`.
- [x] **`src/types.ts`**: `VesselInfo` / `EMPTY_VESSEL_INFO` mirror the 17 fields (`number | null`
      for a measurement, `null` = "not recorded").
- [x] **`src/components/SetupVesselSection.tsx`** (new): the Vessel view — a top row of navigation
      buttons (`role="tablist"`, `aria-label="Vessel sections"`, roving tabindex, the curated
      `Button` wearing `.setup-drawer__tab`, the teal `--tab-active-bg` / `--tab-active-fg` selected
      tile via `aria-selected`, never `active`) over three sub-pages — **Identity & Compliance**
      (name, IMO number, call sign, flag, port of registry, owner / operator, vessel type, MMSI,
      GT, NT, GRT, DWT, notes), **Dimensions & Clearance** (LOA, LBP, breadth, deep draft, height +
      the derived-air-draft / voyage-plan-drafts note) and **Propulsion & Hydrostatics** (main
      engine, fuel grade, generators, daily generator consumption, activity mode, Cb, Cb reference
      draft + the deferred ME fuel-burn / Excel hydrostatic note).  Every field is a 1/3–2/3
      `.setup-drawer__field` row; the row's `ⓘ` is a `SetupInfoPopover` at the trailing edge.  Save
      cluster + inline `Toast` + the "Last saved …" line; the record arrives through `useVessel()`
      and the form never adopts a reload while edited.
- [x] **`src/components/SetupDrawer.tsx`**: `RESOURCE_TABS` (`vessel-record` | `units`),
      `resourceTab` in the reducer + `SET_RESOURCE_TAB`, `resourceButtonId`, `RESOURCE_PANEL_ID`,
      `handleResourceKeys`, a `VesselProvider` around the module, `<SetupVesselSection />` /
      `<SetupUnitsSection {...units} />` per view, and an honest `drawerKicker` (the Charts tab, the
      Vessel & Resources view, else nothing — no more "Chart setup" over a non-chart module).
- [x] **`src/components/SetupVesselSection.tsx` CSS**: `.setup-drawer__field`
      (`grid-template-columns: minmax(0, 1fr) minmax(0, 2fr)`, `gap: var(--space-2)`,
      `align-items: center`) in `App.css` — tokens only, no new token.
- [x] **`src/components/tabKeys.ts`** (new): `nextTabIndex` extracted from `SetupDrawer` so the four
      tab strips share one roving-tabindex helper.
- [x] **`src/components/settings/VesselPane.tsx`**: the pointer pane — read-only `DefRow`s (vessel,
      IMO number, MMSI, last saved) + a paragraph pointing at **Vessel & Resources → Vessel**; no
      `Input`, no `Textarea`, no `onChange`, no `save(`.  `SettingsWindow.tsx` subtitle updated;
      `src/vessel.tsx`'s misuse message now names `SetupDrawer`.
- [x] **Gate (`check:telemetry`)**: new block for the Vessel & Resources strip + `SetupVesselSection`
      (needles, the sub-page labels, `aria-selected` only, no `RadioGroup`, the field grid decls,
      the pointer pane's negatives, the Rust↔TS mirror of all 17 fields and the registered V010);
      tamper-tested (a renamed `data-vessel-page` fails, restored passes).
- **Verified gates (2026-12-26):** `cargo test --lib` **271 passed / 0 failed / 2 ignored** (one
  earlier full run had `chart_convert::tests::timeout_terminates_…` fail under parallel load — it
  passes alone and on the re-run; it times a staging-growth quiet bound); `cargo check --all-targets`
  zero warnings; `npx tsc --noEmit` 0; `check:tokens` 210/4; `check:settings` 6 sections;
  `check:telemetry` OK; `check:menu` 608; `check:view` 436; `check:display` 385; `check:palette` /
  `check:catalog` / `check:symbols` OK; `npm run build` exit 0 (CSS 122,243 B, JS 1,651,622 B);
  `git diff --check` clean.
- **Not run (owed):** the live `npm run tauri:dev` visual pass — the Vessel & Resources strip, the
  three sub-pages, the teal selected tile, the 1/3–2/3 rows and the `ⓘ` panel inside the 320 px
  drawer, plus a save round-trip against a real database — and `npm run tauri build`.
## What Works — Vessel & Resources Drawer Polish (2026-12-26, on `64a9d63`)

- [x] **Child-level sub-page tabs** (`SetupVesselSection.tsx` + `App.css`): the child strip is
      `.setup-drawer__subtabs` (own grid, `margin/padding-block-start: var(--space-2)`,
      `border-top: 1px solid var(--border-subtle)`), its buttons wear
      `.setup-drawer__tab setup-drawer__subtab`, and the **selected child** is the recessed
      `--surface-sunken` tile with `--tab-border` rim, `--accent-bright` semibold copy and
      `inset 0 -2px 0 0 var(--accent-bright)` — visibly different from the parent's filled teal tile,
      tokens only, no `[data-theme]` branch.
- [x] **Docked handle** (`SetupDrawer.tsx` + `App.css`): the `⋮` handle gains
      `.setup-drawer__handle--w-rail` / `-rail-expanded` / `-section` (`left: 56 / 224 / 320px`,
      mirroring the open widths) while the drawer is open, with `left` in its transition list;
      `drawerWidth` is computed once and shared by the panel and the handle.  Click / drag behaviour
      is unchanged and the closed handle still sits on the map's left edge.
- [x] **Draft in the provider** (`src/vessel.tsx`, `src/types.ts`, `SetupVesselSection.tsx`):
      `VesselDraft` (`form` + `texts` + `dirty`) with `updateDraft` / `resetDraft`;
      `VESSEL_MEASUREMENT_FIELDS` / `VesselMeasurementField` live in `types.ts`; a clean draft
      follows the stored record, a dirty one is untouched by a reload, a successful save re-seeds it
      from the stored row, and a **Discard** button resets it.  The section holds no draft state, so
      a `Vessel` ↔ `Units` switch keeps every keystroke and the "Unsaved changes." hint.
- [x] **Gate** (`check:telemetry`): subtab strip + selected-child declarations, token-only and
      no-theme-branch checks, `--accent-bright` on `--surface-sunken` ≥ 4.5:1 in both theme blocks,
      the three handle offsets + the hoisted `drawerWidth`, the provider draft API and a negative
      that the section declares no `useState<VesselInfo>` / `useState<Record<…>>`.  Tamper-tested
      (a changed hairline and a raw hex both fail; restored passes).
- **Verified gates (2026-12-26):** `npx tsc --noEmit` 0; `check:tokens` 210/4; `check:settings` 6
  sections; `check:telemetry` OK; `check:menu` 608; `check:view` 436; `check:display` 385;
  `check:palette` / `check:catalog` / `check:symbols` OK; `npm run build` exit 0 (CSS 122,982 B,
  JS 1,652,102 B); `git diff --check` clean.  No Rust change — `cargo test --lib` stands at
  271 passed / 0 failed / 2 ignored from `64a9d63`.
- **Not run (owed):** the live `npm run tauri:dev` visual pass (hairline + recessed selected child,
  the docked handle in rail / expanded / module states, a Vessel → Units → Vessel draft round-trip,
  Discard) and `npm run tauri build`.

## What Works — Measurement Tools Slice 1 (2026-12-26)

- [x] **Pure measurement module** (`src/chartMeasure.ts`): spherical haversine
      (`EARTH_MEAN_RADIUS_M = 6371008.8`), initial TRUE bearing (`wrapBearingDeg`,
      `formatBearingTrue` rounding-before-wrap → `000.0°T`), `units_distance` formatting
      (`formatMeasureDistance`, fixed 3 decimals nm/km reusing `METRES_PER_NAUTICAL_MILE`), leg and
      cumulative totals, deterministic `buildMeasurement`, the pure reducer (`start` / `pointer` /
      `click` / `finish` / `cancel` / `clear`; idle → armed → previewing; R&B auto-finish;
      polyline append + finish; 0.5 m duplicate-click guard; cancel ladder; clear exits to idle),
      `draftReadout` / `measurementTagText` / `labelAnchor` (last-leg midpoint), the GeoJSON
      FeatureCollection builder and `MEASUREMENT_SOURCE_ID = "routepro-measure"`.
- [x] **MapLibre overlay adapter** (`src/chartMeasureOverlay.ts`): one source + five layers painted
      from existing tokens (`--chart-text`, `haloFor` casing, `--chart-hud-surface`; zero new
      tokens), idempotent install, `style.load` re-install with fresh palette + data re-push,
      rAF-coalesced preview/tag updates, tag projection + frame clamping via CSS custom properties,
      `maplibregl-crosshair`, `doubleClickZoom` disabled while a tool is active, 300 ms finish
      guard, left-drag pan suppression, `Escape` ladder with `.ui-modal-backdrop` /
      `.ui-context-menu` / `.ui-popover` / `.context-drawer--open` precedence and `defaultPrevented`
      respect, `Enter` finishes a polyline.
- [x] **Tools submenu** (`src/contextMenu/chartMenu.ts`, `src/chartContextMenu.ts`): `tools` group
      (350) with the one-level `Measurement` submenu — `Range & Bearing Line`, `Polyline Measure`,
      `Clear measurement` (disabled with `No measurement to clear.` until a draft or completed row
      exists); `ChartMenuData.measure` + `ChartMenuActions.startMeasure` / `clearMeasurements`.
- [x] **ChartView + CSS** (`src/components/ChartView.tsx`, `src/App.css`): overlay controller
      created beside the map (disposed before `map.remove`), `onClick` skips inspection via
      `isConsumingClicks()`, `chart-measure` tag layer (live draft tag + completed tags),
      `.chart-measure*` rules reuse the HUD token trio, `pointer-events: none`, tabular-nums, fixed
      `ch` slots, hidden until positioned.
- [x] **Display-plan isolation** (`src/chartDisplayApply.ts`): `readAppliedDisplay` filters
      `MEASUREMENT_SOURCE_ID` out of the measured `sourceIds`; the plan and its source list are
      untouched.
- [x] **Gates**: `check:telemetry` (math / reducer / GeoJSON / purity / CSS / wiring),
      `check:menu` (group parser + submenu needles + ChartView wiring, 635 checks),
      `check:display` (`chartMeasure.ts` purity + `MEASUREMENT_SOURCE_ID`).
- **Verified gates (2026-12-26):** `npx tsc --noEmit` 0; `check:tokens` 210/4; `check:settings` 6
  sections; `check:telemetry` OK; `check:menu` 635; `check:view` 436; `check:display` 385;
  `check:palette` / `check:catalog` / `check:symbols` OK; `npm run build` exit 0 (190 modules,
  CSS 124.26 kB, JS 1,666.16 kB); `git diff --check` clean.  No Rust change — `cargo test --lib`
  stands at 271 passed / 0 failed / 2 ignored.
- **Not run (owed):** live `npm run tauri:dev` visual pass (Day / Dusk / Night measurement palette,
  crosshair, double-click zoom suppression, Escape precedence over drawer / modal / menu, pan and
  right-drag) and `npm run tauri build`.

## What Works — Combined VRM/EBL (Slice 2) + Slice 1 Review Fixes (2026-12-26)

- [x] **Pure VRM/EBL module** (`src/vrmEbl.ts`): `destinationPoint` (spherical, mean radius),
      `ringVertices` (72 segments closed), range/bearing/anchor handle points, `VrmEblState` +
      deterministic ids/ordinals, arm/disarm/create/update/focus/close/clear, newest-first
      `enforceVrmEblMaxCount`, readouts through `formatMeasureDistance` / `formatBearingTrue`,
      GeoJSON FeatureCollection, `isToolOverlaySourceId` (`routepro-measure` + `routepro-vrm-ebl`).
- [x] **Session provider** (`src/vrmEblProvider.tsx`) mounted in `App.tsx` with
      `settings.vrm_ebl_max_count`; synchronous `stateRef` commits, cap eviction logged once
      (newest first), no persistence.
- [x] **MapLibre overlay** (`src/vrmEblOverlay.ts`): `routepro-vrm-ebl` source + four token-only
      layers (casing/ring dashed/bearing solid/anchor), active-instance paint expression,
      `style.load` reinstall + data re-push, `readAppliedDisplay` exclusion via
      `isToolOverlaySourceId`, pointer-capture drags via DOM handles/panel headers + `map.unproject`
      (single `queryRenderedFeatures` preserved), rAF live drag render, 500 ms placement guard,
      Escape ladder (drag → placement → focused panel → map focus).
- [x] **Shared pointer chrome** (`src/chartPointerChrome.ts`): owner-set per map for
      `.maplibregl-crosshair` and `isEnabled()`-guarded `doubleClickZoom` restore, used by the
      measurement and VRM/EBL overlays (fixes cross-tool hand-over).
- [x] **Panels, handles, pills** (`VrmEblLayer.tsx`, `VrmEblPills.tsx`, `App.css`): upper-right
      stacked/draggable/clamped LED panels, active-instance handles, `--success` / `--text-faint`
      LED states; left status-bar pills `VRM/EBL <n>` with `aria-pressed` click-to-focus; closing
      a panel removes overlay + panel + pill in one provider transaction.
- [x] **Settings** (`AppSettings.vrm_ebl_max_count`, `ToolsPane.tsx`, 7th `Tools` section in TS +
      Rust `TABS`): Combobox 1–8, clamp 1..=8, default 2, legacy-JSON + clamp Rust tests; no SQLite
      migration.
- [x] **Slice 1 review fixes**: `detail > 1` + 500 ms guard, pointer-scale duplicate tolerance,
      antimeridian-safe `labelAnchor` copy, `.chart-inspect` Escape precedence, shared/guarded
      double-click zoom, measurement hits filtered before `inspectAt`, `isToolOverlaySourceId`
      behaviour test in `check:display`.
- [x] **Pre-commit Open Code review fixes**: shared pointer-chrome ownership, 12ch range/LED slots
      for max ranges, panel focus on pointer-down + canvas tabindex fallback for Escape focus.
- **Verified gates (2026-12-26):** `npx tsc --noEmit` 0; `check:tokens` 210/4; `check:settings` 7
  sections; `check:telemetry` OK; `check:menu` 666; `check:view` 436; `check:display` 394;
  `check:palette` / `check:catalog` / `check:symbols` OK; `cargo test --lib` 273 passed / 0 failed /
  2 ignored; `cargo check --all-targets` exit 0, 0 warnings; `npm run build` exit 0 (197 modules,
  CSS 127.23 kB, JS 1,686.37 kB); `git diff --check` clean. `src-tauri/Cargo.toml` untouched and
  excluded from the commit.
- **Not run (owed):** live `npm run tauri:dev` visual pass (VRM/EBL handles, panel drag/clamp, pill
  focus/close, cap eviction, Day/Dusk/Night, Escape ladder, Slice 1 review fixes) and
  `npm run tauri build`.

## Fix — VRM/EBL Focus-Loss Layer Disappearance (2026-12-26, on `1797d7b`)

- [x] **Root cause:** `installLayers()` gated on `map.isStyleLoaded()`, which MapLibre reports false
      while any source/tile is loading (and inside `style.load`), so `style.load` reinstalls and
      focus-refresh `setData` quietly returned without re-creating `routepro-vrm-ebl` layers/data —
      the DOM handles/panel (provider state) stayed visible while the ring/bearing lines vanished.
      A partial re-add could also place the casing above the line and occlude it.
- [x] **Fix (`src/vrmEblOverlay.ts`):** `styleReady` flag + one lazy `map.getStyle()` probe; whole
      four-layer group re-created in order when any layer is missing; `dataPending` + `idle` retry;
      window `focus` repair and `blur` drag cancel; empty-FeatureCollection guard while instances
      exist; boolean-coerced active expressions with safe 0.55/0.7 fallbacks.
- [x] **Authoritative snapshot (`src/vrmEblProvider.tsx`, `src/components/ChartView.tsx`):**
      provider exposes synchronous `getState()` (ref) and `ChartView` passes it to the overlay and
      context menu instead of the post-render ref, so focus/create/clear transitions cannot emit a
      stale or empty snapshot.
- [x] **Regression gate (`check:telemetry`):** focus-flip feature integrity (same count/kinds/
      geometry, only `active` flips; null focus keeps all features) and source assertions (no
      `map.isStyleLoaded()` gate, group reinstall, idle/focus/blur repair, empty guard, boolean
      expressions, provider getter wiring).
- **Verified gates (2026-12-26):** `npx tsc --noEmit` 0; `check:tokens` 210/4; `check:settings` 7;
  `check:telemetry` OK; `check:menu` 666; `check:view` 436; `check:display` 394; `check:palette` /
  `check:catalog` / `check:symbols` OK; `cargo test --lib` 273 passed / 0 failed / 2 ignored;
  `cargo check --all-targets` 0 warnings; `npm run build` exit 0 (197 modules, CSS 127.23 kB, JS
  1,687.18 kB); `git diff --check` clean. `src-tauri/Cargo.toml` untouched.
- **Not run (owed):** live `npm run tauri:dev` confirmation of the focus-loss scenario and
  `npm run tauri build`.

## Feature — Tooltip & Disabled-Reason Readability (2026-12-26, on `66027ff`)

- [x] **Rule promoted to a global standard (`ui-standards.md` §6 "Tooltip & disabled-reason
      readability (global)", `MASTER_GUARDRAILS.md` Rule 7, `tauri-standards.md` Rule 7, checklist
      item):** a tooltip or disabled reason is a support channel and is never dimmed.
- [x] **Audit:** no bespoke `Tooltip` primitive exists — tooltips are native `title` attributes
      (`Button`, `Badge`, `Modal`, `Toast`, `ContextDrawer`, `SetupDrawer` handle/rail, zoom
      buttons, VRM/EBL handles + pills, `Popover` trigger, the context menu's disabled rows) plus
      the hover `Popover` (`SetupInfoPopover`); no `role="tooltip"` / `.ui-tooltip`, no `filter:`
      rule in `src/`. Disabled dimming lives in `ui.css` only (`opacity: 0.55` on eight disabled
      rules + the context-menu `[aria-disabled="true"]` colour-only rule).
- [x] **Leak fixed (`ui.css`):** `.ui-toggle-row:has(.ui-switch__input:disabled)` dimmed the whole
      row, and `SetupChartsSection`'s disabled `— not installed` overlay row hosts its `ⓘ`
      `SetupInfoPopover` in the sibling `ui-toggle__info` slot, so the popover plate/ink were
      multiplied by 0.55. The dim is now scoped to
      `.ui-toggle-row:has(.ui-switch__input:disabled) .ui-toggle`; the row keeps `cursor: default`
      and the hover suppression. `.ui-popover` declares its token plate and ink and pins
      `opacity: 1` / `filter: none` (zero new token, no raw colour).
- [x] **Tooltip-safe disabled shape:** `.ui-btn:disabled, .ui-btn[aria-disabled="true"]` share
      `opacity: 0.55` + `cursor: default`; every `Button` `:hover` guard (5 in `ui.css`, 7 in
      `App.css` — incl. `.chart-zoom__btn` / `.app__statusbar__tool-pill`) also excludes
      `[aria-disabled="true"]`; `NavRail` disables entries with `aria-disabled` + `title` (its
      collapsed-state tooltip) and `choose()` early-returns; the context menu's disabled reasons
      (`Tools → Clear measurement`, `Combined VRM/EBL`, `Clear VRM/EBL`, `Properties`) keep
      `aria-disabled` + `title` and dim ink with `color` only.
- [x] **Gates:** `check:telemetry` §4 walks every top-level rule of `ui.css` / `App.css` (dimmed
      tooltip carrier, disabled dim on a tooltip-host wrapper, leaf/label-only dim targets,
      label-scoped toggle dim, `.ui-popover` / `.ui-popover__title` declarations, `Toggle` `info`
      outside `<label>`, the disabled `SetupInfoPopover` row, `NavRail` shape, `Button` hover
      guards); `check:menu` pins the disabled-reason `title` needles and the colour-only row rule
      (**674** checks, was 666). Tamper-tested five ways.
- [x] **Pre-commit Open Code review:** no issue in the dim scoping / focus / hover isolation; the
      one gap found — the hover-guard assertion matched `.ui-btn` selectors only, missing
      `.chart-zoom__btn` and `.app__statusbar__tool-pill` — was fixed by broadening the pattern to
      those three Button classes and re-tamper-tested.
- **Verified gates (2026-12-26):** `npx tsc --noEmit` 0; `check:tokens` 210/4; `check:settings` 7;
  `check:telemetry` OK; `check:menu` 674; `check:view` 436; `check:display` 394; `check:palette` /
  `check:catalog` / `check:symbols` OK; `npm run build` exit 0 (197 modules, CSS 127.67 kB, JS
  1,687.18 kB); `git diff --check` clean. No Rust change; `src-tauri/Cargo.toml` untouched and
  excluded from the commit.
- **Not run (owed):** live `npm run tauri:dev` visual pass (disabled `— not installed` row's `ⓘ`
  popover at full strength, context-menu disabled reasons, `aria-disabled` `Button` styling in
  Day/Dusk/Night) and `npm run tauri build`.

## Feature — Measurement & VRM/EBL UX Tweaks (2026-12-27)

- [x] **VRM/EBL close:** the close Button stops `pointerdown`/`click` propagation and
      `beginPanelDrag` ignores activatable targets (shared `src/domTargets.ts` predicate), so the
      header drag never captures and swallows the close; overlay ring/bearing/anchor, panel,
      handles and status-bar pill clear through the one provider state. `Clear VRM/EBL` is kept
      and per-instance `Close VRM/EBL <n>` rows are generated from `VrmEblMenuState.instances`
      (`closeVrmEbl(id)`, cap-bounded) so closing one of two leaves the other intact.
- [x] **Measurement tag `×`:** reducer `remove` action + overlay `remove(id)`; completed tags
      render a compact `Button` close (`pointer-events: auto` on the button only, pointer
      propagation stopped) while the live draft tag stays `aria-hidden` + `pointer-events: none`.
- [x] **Polyline finish controls:** `Enter` when >= 1 leg (>= 2-vertex guard), `Tools ->
      Measurement -> Finish polyline` (disabled with reason unless `measure.canFinish`), and a
      scratchpad `Finish` action; shared `completePolyline()` commit path.
- [x] **Polyline scratchpad:** `MeasureScratchpad.tsx` — draggable/clamped floating dialog
      (pointer capture, `ResizeObserver`, `onLostPointerCapture`), token-only `.measure-scratchpad*`
      CSS, `S1`/`S2` rows with Bearing + Range (`tabular-nums`), Total (`—` when empty), `×` close,
      `Copy for Excel` TSV (header + rows + Total, clipboard refusal notified); opened by Polyline
      Measure, shows the draft while previewing then the latest completed polyline; pure
      `polylineLegLabel` / `polylineScratchpadRows` / `polylineScratchpadTsv`; `MeasureSummary`
      gains `canFinish` + `draft`.
- [x] **Open Code review:** `ocr review` had no LLM endpoint; ran the `ocr delegate` workspace spec
      (12 files) and folded in shared target-predicate extraction, `onLostPointerCapture` drag
      reset, placeholder Total, plus `setScratchpadOpen(false)` on `armVrmEbl`.
- **Verified gates (2026-12-27):** `npx tsc --noEmit` 0; `check:tokens` 210/4; `check:settings` 7;
  `check:telemetry` OK; `check:menu` 687; `check:view` 436; `check:display` 394; `check:palette` /
  `check:catalog` / `check:symbols` OK; `npm run build` exit 0 (CSS 130,449 B, JS 1,694,238 B);
  `git diff --check` clean. No Rust change; `src-tauri/Cargo.toml` untouched and excluded from the
  commit.
- **Not run (owed):** live `npm run tauri:dev` visual pass (VRM/EBL close + per-instance close,
  completed-tag `×`, Enter / Finish polyline, scratchpad drag/clamp/TSV copy, Day/Dusk/Night) and
  `npm run tauri build`.

## Fix — Polyline Scratchpad `×` Closes and Removes Its Polyline (2026-12-27)

- [x] **Close path:** `ChartView.closeScratchpad` now removes the scratchpad's associated polyline
      through the same overlay `remove(...)` path the completed tag `×` uses — `remove(null)` for
      the active draft (previewing → armed, keeping completed measurements and the tool) or
      `remove(scratchpadPolylineId)` for the last-completed polyline — then clears the completed
      reference and closes the modal.
- [x] **Reducer/overlay:** `MeasureAction` `remove` id is `string | null` (`null` clears the active
      draft); `MeasureOverlay.remove(id: string | null)` resets `leftDown` and logs
      `[measure] removed active draft` or `removed measurement <id>`.
- [x] **No lingering reference:** `scratchpadPolylineId` is explicit ChartView state, set by a
      layout effect when a polyline finishes while the scratchpad is open, cleared when the
      measurement leaves the summary and on `startMeasure` / `clearMeasurements` / `armVrmEbl` /
      close; the scratchpad no longer falls back to an older completed polyline after dismissal.
- [x] **Unchanged:** `Copy for Excel` (TSV) and `Finish` behaviour; close labels now read
      `Close polyline scratchpad and remove polyline` / `Close and remove polyline`.
- [x] **Gates updated:** `check:telemetry` adds `remove(null)` reducer tests and overlay / ChartView
      / scratchpad wiring needles; `check:menu` pins the scratchpad close path.
- **Verified gates (2026-12-27):** `npx tsc --noEmit` 0; `check:tokens` 210/4; `check:settings` 7;
  `check:telemetry` OK; `check:menu` 690; `check:view` 436; `check:display` 394; `check:palette` /
  `check:catalog` / `check:symbols` OK; `npm run build` exit 0 (CSS 130,449 B, JS 1,694,828 B);
  `git diff --check` clean. No Rust change; `src-tauri/Cargo.toml` untouched and excluded from the
  commit.
- **Not run (owed):** live `npm run tauri:dev` pass (scratchpad `×` during a draft clears the draft
  and closes; after finish removes the completed polyline while other measurements stay; reopening
  does not resurrect it; Copy/Finish unchanged) and `npm run tauri build`.

## What Works — Voyage Plan Milestone 1: V011 schema + voyage contract + pure leg module (2026-12-27)

- [x] **Schema `V011__voyage_plan.sql`** (`voyages` + `voyage_waypoints`): `CHECK`s repeat the Rust
      rules (blank name, status `draft|active|archived`, lat/lon range, speed `(0, 60]` kn,
      non-negative clearance), `UNIQUE (voyage_id, seq_order)` index, `ON DELETE CASCADE` on
      `voyage_id`, i64 epoch timestamps (0 = ETD unplanned); `vessel_id` reserved nullable with no
      FK; **no derived columns** (course / distance / cumulative / elapsed / ETA are computed on
      the fly and never stored).
- [x] **`src-tauri/src/voyage.rs`** (registered in `db.rs` V011 + `lib.rs` `mod voyage;` and six
      handlers): typed structs and six commands — `voyage_list`, `voyage_get` (null = absent),
      `voyage_create`, `voyage_update`, `voyage_delete` (false = already gone),
      `voyage_waypoints_replace` (`voyageId` camelCase arg; one BEGIN IMMEDIATE transaction;
      `seq_order` assigned from array position; previous list restored on any failure) — each
      answering with the rows read back; `normalized()` trust boundary; 16 unit tests.
- [x] **`src/voyage.ts`** (pure, listed in `check:display`'s `pureFiles`): `voyageLegs` reusing
      `chartMeasure.ts`'s haversine/bearing (nm, cumulative, speed override precedence, ETA),
      `formatVoyageCourse` / `formatVoyageDistance` / `formatVoyageElapsed` (null -> placeholder),
      `validateVoyageDraft` / `validateVoyageWaypoints` (Rust-parity bounds), and
      `voyageFeatureCollection` for the `routepro-voyage` source. Coincident waypoints guard:
      `courseDeg: null` (never NaN); off-sphere / unknown speed / unplanned ETD -> nulls, no
      partial totals. Record mirrors in `src/types.ts`; `isToolOverlaySourceId` now covers the
      third tool-overlay source (`routepro-voyage`).
- [ ] **Deferred (next schema slice or V011 addendum, before Route Setup/Editor UI):** voyage-level
      calc-method/symbol defaults, IANA time zones, per-leg override reset.
- [ ] **Owed:** live `npm run tauri:dev` pass (V011 migration line once, then no-op) and
      `npm run tauri build`.

### Verified Gates (2026-12-27, Voyage Plan Milestone 1)
- `cargo test --lib` → **289 passed / 0 failed / 2 ignored** (was 273 — 16 new voyage tests).
- `cargo check --all-targets` → exit 0, 0 warnings.
- `npx tsc --noEmit` → exit 0; `npm run build` → exit 0; `git diff --check` → clean.
- `npm run check:voyage` → Voyage gate OK — **146 checks** (leg maths agreement with
  `chartMeasure`, NaN guard, validation parity, V011 + command registration needles, field-name
  mirror parity, `routepro-voyage` overlay boundary).
- `npm run check:tokens` → 210/4; `check:settings` → 7; `check:telemetry` OK; `check:display` →
  394; `check:view` → 436; `check:menu` → 692; `check:palette` / `check:catalog` /
  `check:symbols` OK.
- `src-tauri/Cargo.toml` untouched and excluded from the commit.

## What Works — Startup Chart Render Fix + V012 Voyage Defaults (2026-12-27)

- [x] **Startup render fix:** `ChartView.tsx` style effect + paint effect and
      `chartSymbols.waitForStyle()` probe `map.getStyle()` instead of `map.isStyleLoaded()`
      (`isStyleLoaded()` is false while any tile loads — even after `style.load` — so a deferred
      rebuild/paint/registration could wait for a `style.load` that never comes; the startup blank
      chart until a scheme change).  `check:telemetry` guards the regression (no `isStyleLoaded` in
      either file; the `getStyle()` gates present).
- [x] **V012 schema:** `V012__voyage_plan_defaults.sql` — `default_calc_method`
      (`mercator|great_circle|composite_gc`, CHECK), `default_wp_symbol`, `departure_tz`,
      `arrival_tz`, nullable `fore/aft/mean/lightest_draft_m` (0–100 m CHECK, NULL = not recorded).
      Registered in `db.rs` (v12) + forward-migration test; `voyage.rs` structs/validation/SQL;
      `types.ts` (`VoyageCalcMethod`, 8 fields on `Voyage`/`VoyageDraft`); `voyage.ts` constants +
      `validateVoyageDraft`; `check:voyage` 187 checks.
- [ ] **Owed:** live `npm run tauri:dev` pass (chart renders at startup with no scheme change;
  `schema version 12` logged once) and `npm run tauri build`.

### Verified Gates (2026-12-27, commit 1)
- `cargo test --lib` → **293 passed / 0 failed / 2 ignored** (was 289); `cargo check --all-targets`
  exit 0.
- `npx tsc --noEmit` 0; `npm run build` exit 0; `git diff --check` clean.
- `check:voyage` 187; `check:telemetry` OK; `check:tokens` 210/4; `check:settings` 7;
  `check:display` 394; `check:view` 436; `check:menu` 692; `check:palette` / `check:catalog` /
  `check:symbols` OK.
- `src-tauri/Cargo.toml` untouched and excluded from the commit.

## What Works — Voyage Plan M2: Route Editor, `routepro-voyage` Overlay, Calc Method, Override Reset (2026-12-27)

- [x] **Pure maths + reset (`src/voyage.ts`):** `resolveCalcMethod` / `rhumbLineLeg` (Mercator
      rhumb-line distance + constant course), `voyageLegs(..., calcMethod?)` honouring the voyage's
      `default_calc_method` (`composite_gc` = great-circle maths, documented shortcut),
      `resetWaypointOverrides` (selected rows or `"all"`, four override fields to null, order and
      other fields preserved), `waypointHasOverride`, `waypointInputFromRecord`;
      `chartMeasure.ts` untouched.
- [x] **Door + provider:** `src/voyageApi.ts` (guarded `safeInvokeDetailed` door, camelCase
      `voyageId`), `src/voyageProvider.tsx` (`VoyageProvider` in `App.tsx`: list, selected detail,
      waypoint draft, reset/save/discard, validate before replace, adopt stored rows).
- [x] **Overlay:** `src/voyageOverlay.ts` — `routepro-voyage` source + `voyage-line-casing` /
      `voyage-line` / `voyage-vertex` token-only layers, `styleReady` + `map.getStyle()` probe,
      `style.load` reinstall + `idle` retry; `ChartView` creates/refreshes/disposes it and filters
      tool-overlay hits through `isToolOverlaySourceId` (no `MEASUREMENT_SOURCE_ID` in the view).
- [x] **UI:** `src/components/SetupVoyageSection.tsx` mounted by `SetupDrawer` for
      `voyage-planning` (voyage list + create, per-leg derived course/distance/elapsed + total/ETA,
      add/remove waypoint, row + route override reset, Save/Discard with `aria-disabled` reasons).
- [ ] **Owed:** live `npm run tauri:dev` pass (create → add waypoints → overlay draws → reset →
      save round-trip; startup chart render) and `npm run tauri build`.

### Verified Gates (2026-12-27, commit 2)
- `npx tsc --noEmit` 0; `npm run build` exit 0; `git diff --check` clean.
- `check:voyage` **256**; `check:telemetry` OK; `check:tokens` 210/4; `check:settings` 7;
  `check:display` 394; `check:view` 436; `check:menu` 700; `check:palette` / `check:catalog` /
  `check:symbols` OK.
- Rust unchanged: `cargo test --lib` 293 passed / 0 failed / 2 ignored stands.
- `src-tauri/Cargo.toml` untouched and excluded from the commit.

### Routes & Voyages — Commit 1 (V013 schema, route.rs, reworked voyage.rs, pure route.ts)
- [x] `V013__routes_and_voyages.sql` + registry + forward-migration test (V012 voyage → route).
- [x] `src-tauri/src/route.rs`: shared validators, route CRUD + duplicate + atomic waypoint
      replace, `route_fingerprint` + 6 tests (golden vector included).
- [x] `src-tauri/src/voyage.rs` reworked as the dossier: create/update/delete/acknowledge +
      `close_voyage` (PDF bake + SHA-256 + archive) with 4 tests; `lib.rs` registrations.
- [x] `src/route.ts` (pure gates + fingerprint + symbols + leg maths), `src/voyage.ts` dossier +
      re-exports, `src/types.ts` mirrors, `routeApi.ts` / `voyageApi.ts`, `routeProvider.tsx` /
      `voyageProvider.tsx` mounted in `App.tsx`, `SetupVoyageSection` re-pointed at routes.
- [x] `check:voyage` extended to **365** checks (V013 pins, golden fingerprint, gates, wiring).
- [ ] **Owed:** live `npm run tauri:dev` pass and `npm run tauri build`.
- [ ] **Commit 2:** 4-tab drawer split (Routes / Route Details / Voyages / Voyage Details under
      `Routes & Voyages`), `WaypointPropertiesModal`, `check:menu` / `check:telemetry` pins.

### Routes & Voyages — Commit 2 (4-tab drawer, WaypointPropertiesModal, gate pins)
- [x] `SetupRoutesSection`, `SetupRouteDetailsSection`, `SetupVoyagesSection`,
      `SetupVoyageDetailsSection`; `SetupVoyageSection.tsx` deleted.
- [x] `SetupDrawer`: module `routes-voyages` (`Routes & Voyages`) with ROUTES_TABS + roving keys.
- [x] `WaypointPropertiesModal` wired from ChartView click + context-menu Properties
      (`waypointSeqOrder` from the single `matches` array; `showWaypointProperties`).
- [x] Gates: `check:voyage` **404**, `check:telemetry` OK, `check:menu` **718**.
- [ ] **Owed:** live `npm run tauri:dev` pass and `npm run tauri build`.

### Routes & Voyages workflow (V014–V015: guard, fork, copy-then-close, stale scan, reverse, stop seam)
- [x] `V014__voyage_supersession.sql` + `V015__waypoint_stops.sql` registered in `db.rs` with
      forward-migration tests (`v014_…`, `v015_…`).
- [x] Rust: `route_voyage_usage`, two-branch delete refusal, `route_create_with_waypoints`,
      `voyage_fork_route`, `voyage_copy`, `voyage_stale_ack`, `voyage_open_audit_pdf`; shared
      `validate_waypoint_list` / `write_waypoints_in`; fingerprint `v1`/`v2`.
- [x] Front end: `activeRouteId` / `activeVoyageId` / `routeRevision`, `requestSelect` +
      `RouteSwitchGuard`, `SharedRouteSaveModal`, stale-scan card, archived `Toggle`, gated
      New-voyage form + `onOpenRoutes`, Copy voyage, Reverse route, waypoint stop/hold fields.
- [x] Gates: `check:voyage` **541**, `check:telemetry` OK, `check:menu` **722**, `check:display`
      394 (`src/route.ts` in `pureFiles`), `cargo test --lib` **294**, `npm run build` exit 0.
- [ ] **Owed:** live `npm run tauri:dev` pass (V012→V013→V014→V015 migration lines, 4-tab drawer,
      guard + shared-route prompt, stale card, Copy voyage PDF + superseded row, Reverse route,
      waypoint stop/hold) and `npm run tauri build`.


### Route-Build workflow, compact property sheets, 3-tab drawer (V016)
- [x] Mojibake decoded back to UTF-8 in the route/voyage sources and `ui.css`.
- [x] `V016__waypoint_symbol_and_brm_notes.sql` (`route_waypoints.symbol` + five voyage BRM notes)
      registered with a forward-migration test; `audit_spec` bakes the BRM notes.
- [x] Route-Build mode in `RouteProvider` (`routeBuildMode`, add / insert / remove / update
      waypoint), the **Route Builder Active** banner, the context-menu `route` group, vertex drag
      and double-click in `ChartView` (single rendered-feature query preserved).
- [x] 3-tab drawer; `RoutePropertiesModal`, `VoyagePropertiesModal` (4 tabs), compact
      `WaypointPropertiesModal`, `WaypointCard`; `SetupVoyageDetailsSection` deleted.
- [x] Gates: `check:voyage` **638**, `check:telemetry` OK, `check:menu` **743**, `check:display`
      394, `check:view` 436, `check:tokens` 210/4, `check:settings` 7, `cargo test --lib` **295**,
      `npm run build` exit 0.
- [ ] **Owed:** live `npm run tauri:dev` pass (Route-Build add/insert/delete/drag, banner, the
      three sheets, double-click from chart / card / row, V016 migration) and `npm run tauri build`.

### Immediate waypoint persistence (V016, 2026-12-27)
- [x] `RouteProvider.commitWaypoints` / `commitWaypoint` + the `waypointsEqual` no-op guard: add,
      insert, delete, drag drop, card edit, sheet Apply and Save all write immediately.
- [x] The shared-route prompt is raised by the commit path (`pendingSharedSave`) with one host
      (`SharedRouteSaveHost` in `ChartView`); the Route Details tab is geometry only.
- [x] `nearestUpstreamIndex` preselection on Insert, `uniqueRouteName` disambiguation of the
      `Route_MMDDYY` prefill, `mercator` + `wp_circle` defaults, archived-voyage **Open PDF**.
- [x] A vertex drag needs 5 px (`VERTEX_DRAG_THRESHOLD_PX`) before it moves or commits.
- [x] Gates: `check:voyage` **671**, `check:telemetry` OK, `check:menu` **745**, `check:display`
      394, `check:view` 436, `check:tokens` 210/4, `check:settings` 7, `cargo test --lib` **295**,
      `npm run build` exit 0.
- [ ] **Owed:** live `npm run tauri:dev` pass (one write per edit, the shared prompt from the
      chart, the 5 px drag threshold, the Insert preselect) and `npm run tauri build`.
- [ ] **Owed tomorrow — workflow items (not fixed in this checkpoint):**
      - Re-entering **Route Builder** on an existing route: the context-menu `route` group, the
        vertex drag / double-click and the "right-click the chart in Route-Builder mode" hint all
        hinge on `routeBuildMode`, which only a *new* route arms.
      - Click a `WaypointCard` (or a Routes row) to centre the chart on that waypoint.
      - Layout polish: `WaypointCard`, `WaypointPropertiesModal`, the `Routes` tab.
- [ ] **Owed tomorrow — review notes (leftover controls / edges, flagged 2026-12-27):**
      - `SetupRouteDetailsSection` still carries **recovery-only** controls: **Save waypoints** and
        **Discard** are disabled in the happy path now that every edit commits (`dirty` is only true
        after a failed write or while the shared prompt is up), the manual DDM **Add waypoint** row
        is secondary to the chart click, and `Reverse route`'s reason "Save or discard your waypoint
        changes first" is only reachable after a failure.
      - `resolveSharedSave` clears `pendingSharedSave` **before** awaiting the write: a failed
        *Update shared route* closes the prompt, and the reason reaches only `route.error` — which
        renders in the drawer's Routes tabs and `RoutePropertiesModal`, **not** in `ChartView` where
        `SharedRouteSaveHost` lives.
      - A vertex drag whose `mouseup` lands outside the canvas never runs `onVertexMouseUp` (MapLibre
        binds `mouseup` to the canvas container), so `dragPan` stays disabled until the next press.
      - Live `npm run tauri:dev` pass and `npm run tauri build` (see the line above).

### Routes tab + route cards redesign (2026-12-28)
- [x] Routes tab header: `Routes` title + **Create New Route** action on the right (the cramped
      name-filter + wrapped `New route` row is retired); full-width **Hide templates** row;
      **Date filter** (`All` / `Last month` / `Last 3 months` / `Last 6 months` + one entry per
      route year and the current year) and **Sort** (`Date (newest)` / `Date (oldest)` /
      `Name (A–Z)`) as `Combobox` dropdowns in a 2-column `.route-toolbar`.
- [x] New `RouteCard.tsx` (`.route-tile*`): bold truncating name + optional `Template` hint, a
      2-column fact band (`N Waypoints` + `12.4 NM` tabular · `Last edited` + `27 December 2026`),
      and the link-style action row **Properties · Edit · Duplicate · Delete** with tooltips; a card
      click selects, a double-click opens `RoutePropertiesModal`; **Edit** selects through the guard
      (`requestSelect(id, then)`), arms `startRouteBuild(id)` once the selection lands, and the
      drawer switches to Route Details via the new `onOpenRouteDetails` prop.
- [x] `RouteSummary.total_distance_nm` (Rust): `list_routes_in` measures every route's total in one
      grouped pass over `route_waypoints`, in the route's own geometry (rhumb for `mercator`,
      haversine for `great_circle` / `composite_gc`); `None` under two waypoints or off-sphere —
      never a fabricated zero.  Mirrored in `src/types.ts`.
- [x] Pure helpers in `src/route.ts`: `routeDateFilterOptions`, `routeMatchesDateFilter`,
      `sortRouteSummaries`, `ROUTE_DATE_FILTERS`, `ROUTE_SORTS`, `formatRouteDistanceShort`;
      `formatEpochDateLong` in `src/format.ts`.
- [x] The Routes & Voyages tab strip stays on one row (`.setup-drawer__tabs--three`).
- [x] Gates: `cargo check --all-targets` 0 warnings, `cargo test --lib` **297** (+2), `tsc` 0,
      `check:voyage` **724**, `check:telemetry` OK, `check:menu` **747**, `check:display` 394,
      `check:view` 436, `check:tokens` 210/4, `check:settings` 7, `check:palette` / `check:catalog` /
      `check:symbols` OK, `npm run build` 0, `git diff --check` 0.  `Cargo.toml` untouched/unstaged.
- [ ] **Owed:** live `npm run tauri:dev` visual pass of the new Routes tab (card at the 320 px
      drawer width, the single-row 3-tab strip, the two dropdowns, Edit → Route Details + banner)
      and `npm run tauri build`.

### Routes tab tweaks (2026-12-28)
- [x] `.route-tile__actions` lost its top divider; `.route-toolbar` gains
      `margin-block-start: var(--space-3)` (clear of the Hide-templates card).
- [x] New-route dialog **Create from template**: `Toggle` row ("Blank route" / "Template copy") +
      template `Combobox` (name + measured waypoint count) or the "No route templates saved yet."
      notice; **Create & build** disabled with a reason for a missing name / missing template /
      unpicked template.  Backed by `RouteProvider.createFromTemplate(templateId, name)` →
      `loadRoute` + `createRoute_with_waypoints` with `is_template: false` (one transaction; no new
      migration).
- [x] `RouteCard` template marker is now an `<abbr title="Route template">T</abbr>` chip in
      `--segment-active-bg` / `--segment-active-fg` (white-on-orange 4.56:1; chip on
      `--surface-sunken` 4.11:1 dark / 4.06:1 light); `RoutePropertiesModal` toggle reads
      **Save as route template**.
- [x] Gates: `cargo test --lib` **297**, `tsc` 0, `check:voyage` **736**, `check:telemetry` OK,
      `check:menu` 747, `check:display` 394, `check:view` 436, `check:tokens` 210/4,
      `check:settings` 7, `check:palette` / `check:catalog` / `check:symbols` OK, `npm run build` 0,
      `git diff --check` 0.  `Cargo.toml` untouched/unstaged.
- [ ] **Owed:** live `npm run tauri:dev` pass (Create from template end-to-end, T badge, spacing)
      and `npm run tauri build`.

### Waypoint precision, draggable sheet, route defaults, read-only card, warm tan light theme (2026-12-28)
- [x] DDM to 0.001′: `formatAngle` → `33°17.417′N` / `118°16.200′W` (HUD lat/lon slots 11ch / 12ch);
      new `formatLatitudeDdm` / `formatLongitudeDdm` → the card's `29-07.600'N` / `090-13.010'W`;
      the parser accepts the hyphen form; `WaypointPropertiesModal` keeps the stored double for an
      untouched coordinate (only edited text is re-parsed).
- [x] `Modal` gained `draggable` (header drag handle, pointer capture, viewport clamp, offset as
      CSS custom properties, reset on open, re-clamp on resize, `user-select: none` mid-drag);
      `WaypointPropertiesModal` passes `draggable`.
- [x] Route build defaults: `RouteBuildDefaults` (`DEFAULT_ROUTE_BUILD_DEFAULTS`: 10 kn, 0.5/0.5 nm
      XTD, 0.1 nm radius, `wp_circle`), `routeBuildDefaultsText` / `parseRouteBuildDefaults` /
      `waypointFromBuildDefaults`; provider `routeDefaults` + `setRouteDefaults` (session state);
      `addWaypoint` / `insertWaypoint` stamp the defaults; the New-route dialog embeds
      `RouteDefaultsFields` and remembers the accepted values; Route Details' hamburger menu
      (`Popover`) opens `RouteDefaultsModal` ("Route Defaults…").
- [x] `WaypointCard` is read-only (mockup): blue `WPT NN` `Button` (pan chart via
      `ChartView.focusWaypoint` → `map.easeTo`), name, 2-col Lat/Lon · Speed/Time, Cse/Dist footer,
      tabular figures; double-click opens the sheet; `ChartView` → `SetupDrawer` →
      `SetupRouteDetailsSection` `onFocusWaypoint` bridge.
- [x] Light theme surfaces → warm light tan (`--surface-canvas #efe8dc`, `--surface-card #fdfaf4`,
      `--surface-sunken #f3ede3`, `--surface-raised #ece3d4`, `--control-secondary-bg #eae0cf`, light
      `--scheme-dusk/night-surface #fdfaf4`), mirrored in `docs-site/src/css/tokens.css`.
- [x] Gates: `cargo test --lib` **297**, `tsc` 0, `check:voyage` **804**, `check:telemetry` OK,
      `check:menu` **751**, `check:display` 394, `check:view` 436, `check:tokens` 210/4,
      `check:settings` 7, `check:palette` / `check:catalog` / `check:symbols` OK, `npm run build` 0,
      `git diff --check` 0.  `Cargo.toml` untouched/unstaged.
- [ ] **Owed:** live `npm run tauri:dev` pass (0.001′ DDM, drag the sheet, Route Defaults from the
      hamburger, the read-only card + pan badge, the warm light theme) and `npm run tauri build`.

### Route Details polish, chart labels, template picker, warmer tan (2026-12-28)
- [x] `WaypointCard`: `Dist X.XXX NM` is bold like `Cse`; the non-bold facts (`Lat`/`Lon`,
      `Speed`, leg time) are `--text` at `--weight-medium` so they stay crisp on the tan card.
- [x] Route Details title card: `Route: <name>` (wrapping) beside a 40 px primary hamburger
      (`Popover`), a compact vertical `Total Dist:` / `Total Time:` / `Waypoints:` block, and a
      double-click on the card opening `RoutePropertiesModal` (hamburger / menu presses ignored).
- [x] Stuck `set a planned speed (kn)`: root cause — `RoutePropertiesModal` only edits the ACTIVE
      route, so opening Properties on a non-active card spun forever with Save disabled and the
      speed never persisted; the sheet now selects the route it was opened for, and
      `createFromTemplate` fills a template's missing `planned_speed_kn` / `default_wp_symbol` from
      the operator's defaults.
- [x] Chart waypoint labels: new `voyage-label` symbol layer (`Wpt NN - Name`, dark ink on a
      `--chart-wpt-label` light-yellow halo); `waypointLabel` + `routeFeatureCollection` label
      property; roles `wptLabel` / `wptLabelInk` (scheme-independent chrome, never dimmed) in
      `chartPalette.ts`, `theme.css` `:root`, docs mirror and the palette gate's fixed-role list.
- [x] Routes tab: **Create New Route** is a `primary` blue button; the template picker is a
      `RadioGroup` list of `is_template` routes (name + waypoint count) with the no-templates
      notice; **Create & build** now also switches the drawer to Route Details (Route Builder).
- [x] Light theme deepened: `--surface-canvas #e4d8c1`, `--surface-card #f8f0e0`,
      `--surface-sunken #efe5d0`, `--surface-raised #ece1cb`, `--control-secondary-bg #ecdfc8`,
      `--surface-dropzone #fbe9bd` / `#f7dfa0`, light preview surfaces `#f8f0e0`; measured on the
      card: border-strong 3.03:1, tab-active 4.19:1, segment 4.02:1, accent-bright on the well
      4.74:1, raised 1.14:1 off the card.
- [x] Gates: `cargo test --lib` **297**, `tsc` 0, `check:voyage` **834**, `check:telemetry` OK,
      `check:menu` **751**, `check:display` 394, `check:view` 436, `check:tokens` **212/4**,
      `check:settings` 7, `check:palette` / `check:catalog` / `check:symbols` OK, `npm run build` 0,
      `git diff --check` 0.  `Cargo.toml` untouched/unstaged.
- [ ] **Owed:** live `npm run tauri:dev` pass (title card + hamburger, the card typography, the
      template list, the chart labels, the deeper tan) and `npm run tauri build`.

### Final polish: #DEE2E1 card surface, ghost hamburger, bold route + leg labels, segmented start (2026-12-28)
- [x] Light surfaces: `--surface-card #dee2e1` (card explicitly on `.ui-card`, `.waypoint-card`,
      `.route-tile`), canvas `#c9d0cf`, sunken `#e9edec`, raised `#f0f3f2`, **new `--surface-field
      #f7f9f8`** for `.ui-input` (Input / Textarea / Combobox fields — never on the card surface),
      secondary `#cdd4d3`, `--tab-border` / `--scheme-day-rim` `#6d7f95` (3.14:1 on the card),
      preview surfaces `#dee2e1`; dark `:root` gains `--surface-field #0b1220`; docs mirror
      mirrored (`check:tokens` 214/4).
- [x] Route Details hamburger: ghost `Popover` trigger (no blue box), 32 px hit target, `--text-hero`
      glyph, subtle raised hover.
- [x] Chart overlay: active route line 4.4 px (casing 8.5); new `voyage-leg-label` symbol layer
      (`symbol-placement: "line"`, rotated with the leg) printing `Cse: 220` over
      `Dist: 2.323 nm` (`legChartLabel`), features `kind: "leg"` from `routeFeatureCollection`,
      `getCalcMethod` through `routeCalcMethodRef`.
- [x] New-route dialog: segmented **Blank route | From template** switch (`RadioGroup
      variant="segment"`), template list / no-templates notice under `From template`, and a
      **Save as template** `Toggle` in the blank view (`is_template: saveAsTemplate`).
- [x] Gates: `cargo test --lib` **297**, `tsc` 0, `check:voyage` **849**, `check:telemetry` OK,
      `check:menu` **751**, `check:display` 394, `check:view` 436, `check:tokens` **214/4**,
      `check:settings` 7, `check:palette` / `check:catalog` / `check:symbols` OK, `npm run build` 0,
      `git diff --check` 0.  `Cargo.toml` untouched/unstaged.
- [ ] **Owed:** live `npm run tauri:dev` pass (the #dee2e1 cards + field surfaces, ghost hamburger,
      bold route line + leg labels, segmented start switch) and `npm run tauri build`.

### UI fixes: template toggle layout, drawer canvas, 2 px active rims (2026-12-28)
- [x] `RoutePropertiesModal` template toggle: title **Route template** with the note as a
      `description` inside the label column (no `info` sibling crowding the switch) — nothing
      overlaps or overflows.
- [x] New **`--surface-drawer`** token (light `#f3f5f4`, dark `#1e293b` = unchanged) painted on
      `.context-drawer` so the drawer / menu canvas is lighter than the `#dee2e1` cards
      (`.route-tile`, `.waypoint-card`, `.ui-card`); fields stay on `--surface-field`; docs mirror
      updated (`check:tokens` 216/4).
- [x] Heavy active rims: `.route-tile[data-active="true"]` and `.waypoint-card[data-focused="true"]`
      at `2px solid var(--accent)`; `SetupRouteDetailsSection` tracks `focusedWaypoint` (set by a
      card click, the `WPT NN` pan badge and the properties open; cleared on route change / a stale
      index), `WaypointCard` gained `focused` + `onSelect`.
- [x] Gates: `cargo test --lib` **297**, `tsc` 0, `check:voyage` **856**, `check:telemetry` OK,
      `check:menu` **751**, `check:display` 394, `check:view` 436, `check:tokens` **216/4**,
      `check:settings` 7, `check:palette` / `check:catalog` / `check:symbols` OK, `npm run build` 0,
      `git diff --check` 0.  `Cargo.toml` untouched/unstaged.
- [ ] **Owed:** live `npm run tauri:dev` pass (drawer canvas vs card separation, the 2 px active
      rims, the Route template toggle layout) and `npm run tauri build`.

### Surface hierarchy: section frames on `--surface-field`, entity cards on `--surface-card` (2026-12-28)
- [x] New `.ui-card.route-frame` rule in `App.css` (`background: var(--surface-field)`, light
      `#f7f9f8` / dark `#0b1220`) applied to the **two outer rounded section frames**: the Routes
      tab's Routes list wrapper and the Route Details tab's **Waypoints** wrapper.  The entity cards
      inside stay on `--surface-card` (`#dee2e1` light) — `.route-tile`, `.waypoint-card` — and so
      does the **`Route: <name>`** title card (it is an entity card, not a frame).  Three levels in
      the light theme: drawer canvas `--surface-drawer` `#f3f5f4` → frame `--surface-field`
      `#f7f9f8` → entity card `#dee2e1`.
- [x] Gate pins: `check:telemetry` pins `.ui-card.route-frame { background: var(--surface-field); }`;
      `check:voyage` pins `className="route-frame"` in both `SetupRoutesSection.tsx` and
      `SetupRouteDetailsSection.tsx` (858 checks).
- [x] Code-review fixes on the 33-path tree: `RouteCard`'s `notOnButton` helper renamed `onButton`
      (it returns `true` when the click IS on a button — the old name inverted the reading); the
      internal `isWaypointSymbol` type guard in `route.ts` lost an unused `export`; no dead exports
      found among the new `route.ts` / `chartTelemetry.ts` / `format.ts` helpers (every one is
      consumed by a component or a gate); no raw colour literal in the added CSS; `App.css` comment
      reworded hex-free (`check:catalog` scans from `.chart-catalog__head` to EOF and a `#dee2e1`
      mention in a comment fails it).

### Owed (outstanding work after the Routes & Voyages polish checkpoint)
- [ ] **Live verification:** `npm run tauri:dev` visual pass — drawer canvas vs section frame vs
      entity-card separation, the 2 px active/focus rims, the Route template toggle layout, the
      segmented Blank route | From template switch, the chart leg `Cse:` / `Dist:` labels — and
      `npm run tauri build`.
- [ ] **Help-doc coverage for Save as template / From template:** `docs-site/docs` has no Routes &
      Voyages page at all — the New-route **From template** switch, the **Route template** toggle
      on the properties sheet and the `T` marker on a route card are undocumented in the embedded
      documentation.  Needs a Routes help page (or a section on the existing voyage docs) with the
      template workflow, the DDM 0.001′ readout and the Route Defaults sheet.

### Route Details `☰` menu — Phase 1 (2026-12-29)
- [x] Menu entries (`SetupRouteDetailsSection.tsx`): **Route Defaults…** (kept first) → **Edit
      Route** (guarded `requestSelect` → `startRouteBuild`, disabled while already armed) → **Route
      Properties…** → **Fit Route on Chart** (`onFitRoute`) → **Reverse Route** (the one `onReverse`
      handler) → **Duplicate / Save Copy** (`route.duplicate`) → **Create Voyage from Route**
      (`voyageGateForRoute` + `uniqueRouteName` + `blankVoyageDraft` → `voyage.create`, then
      `onOpenVoyages`); a `setup-drawer__divider` and a **Not built yet** group for **Print Route
      Report**, **Export (.gpx, .kml, .csv)**, **Route Check** (`aria-disabled="true"` + per-entry
      `title`; no logic yet, by design).
- [x] `ChartView.fitRouteBounds()` → `SetupDrawer.onFitRoute` → Route Details (draft waypoint
      min/max, `map.fitBounds` padding 48, active archive `maxZoom`, no-op under one waypoint).
- [x] Pure helpers: `voyageGateForRoute` (`src/route.ts`, also used by `SetupVoyagesSection`) and
      `blankVoyageDraft` (`src/voyage.ts`, also used by the New-voyage form).
- [x] `Popover` gained controlled `open` / `onOpenChange`; the menu closes itself on every entry.
      `ui-standards.md` §4 and `MASTER_GUARDRAILS.md` Rule 7 rows updated.
- [x] Gate pins: `check:voyage` **897** (menu labels, placeholder count, `aria-disabled`, one
      `onReverse` definition, `fitRouteBounds` / `onFitRoute` / `onOpenVoyages` wiring, the
      controlled-`Popover` dismissal + focus-return contract, `voyageGateForRoute` +
      `blankVoyageDraft` unit checks); `check:menu` **751** unchanged.
- [x] Review fixes: `Popover` returns a lost focus (`activeElement === body`) to its trigger when a
      menu entry closes the panel (click mode only; unchanged Escape path); `fitRouteBounds`'s
      ±180 longitude shortcut carries a `// shortcut:` comment.  No dead code / unused export /
      unused harness import found.
- [x] Gates: `cargo check --all-targets` 0 warnings, `cargo test --lib` **297**, `tsc` 0,
      `npm run build` 0, `check:telemetry` OK, `check:display` 394, `check:view` 436, `check:tokens`
      **216/4**, `check:settings` 7, `check:palette` / `check:catalog` / `check:symbols` OK,
      `git diff --check` 0.  `Cargo.toml` untouched/unstaged.
- [ ] **Owed:** live `npm run tauri:dev` pass (menu entries, route fit, panel dismissal) and
      `npm run tauri build`; the three reserved actions are still not built.

### Route Report & print preview — Phase 2 (2026-12-29)
- [x] `src/routeReport.ts` (pure, in `check:display`'s sweep): `buildRouteReport` →
      title/subtitle/meta/rows/totals/route notes/overview; variants `summary` (Portrait:
      `Wpt No & Name | Lat/Lon | Cse/Dist | Spd/Leg Time`) and `detailed` (Landscape: + `XTD P /
      XTD S | Turn Radius / Symbol | Accum Dist | BRM notes`); `Accum Dist` from `routeLegs`'
      `cumulativeNm`; `formatRouteClearance` added to `src/route.ts` for XTD / turn radius.
- [x] `routeOverviewGeometry` (pure): equirectangular fit into 640×360, north up, centred,
      deterministic path; single/coincident fixes centred; invalid coordinates skipped.
- [x] `RouteReportOverview.tsx` (`<svg role="img">`, `chartSnapshotUrl` seam, "not for
      navigation" caption) and `RouteReportModal.tsx` (segmented variant selector, `Include Chart
      Overview` toggle, the sheet as preview, `Print` → `window.print()`).
- [x] Print sheet in `App.css`: `report-*` layout on the new `--print-*` tokens (declared once in
      `:root`, docs mirror updated), two named `@page` sheets selected by `data-orientation`,
      `break-inside: avoid` rows, tabular figures, reserved voyage-notes slot, `@media print` block.
- [x] Menu: **Print Route Report** is a real action (opens the modal); **Export** / **Route Check**
      remain placeholders (two, not three).
- [x] Gate pins: `check:voyage` **941** (report rows, variants, accum dist, BRM cell, overview
      geometry, modal + overview component wiring); `check:telemetry` (print tokens, contrast
      floors, `@page`, `page:` mapping, print block, token-only); `check:display` purity sweep;
      `check:menu` **757** (three new `.tsx` files in the banned-API walk).
- [x] Gates: `cargo check --all-targets` 0 warnings, `cargo test --lib` **297**, `tsc` 0,
      `npm run build` 0, `check:telemetry` OK, `check:view` 436, `check:tokens` **220/4**,
      `check:settings` 7, `check:palette` / `check:catalog` / `check:symbols` OK, `git diff --check`
      0.  `Cargo.toml` untouched/unstaged.
- [ ] **Owed:** live `npm run tauri:dev` print pass (the `@media print` chain and the `@page`
      sheets are unverified on paper) and `npm run tauri build`; no chart snapshot capture; the
      voyage-notes slot is reserved only; Export / Route Check still placeholders.

### Blank WebView2 print fixed — body-level portal clone (2026-12-29)
- [x] Fault: `window.print()` printed a blank page in WebView2 (the sheet sat inside the modal's
      fixed, scrolling panel and the print block used `body * { visibility: hidden }`).
- [x] `RouteReportSheet.tsx` extracted as the one document component; `RouteReportModal` renders it
      in the dialog (preview unchanged) **and** through `createPortal(…, document.body)` inside
      `.report-print-portal` while open (hidden on screen).
- [x] `App.css` print block rewritten: `html, body { height: auto; overflow: visible; }`,
      `#root { display: none; }`, `.report-print-portal { display: block; position: static;
      overflow: visible; }`; `@page report-portrait` / `report-landscape`, `break-before: page` and
      `break-inside: avoid` kept; `body *` visibility trick and `.report-print-host` removed.
- [x] Pins: `check:telemetry` (portal `display: none`, `#root` hide, portal show, no
      `visibility: hidden` in the print block) and `check:voyage` **948** (sheet pins moved to
      `RouteReportSheet.tsx`, `createPortal` / `report-print-portal` / `document.body` on the modal,
      no second inline `report-sheet`).
- [x] Gates: `tsc` 0, `npm run build` 0, `check:menu` **759**, `check:telemetry` OK,
      `check:tokens` **220/4**, `git diff --check` 0.  `Cargo.toml` untouched/unstaged.
- [ ] **Owed:** live `npm run tauri:dev` print pass (nothing was printed in this session) and
      `npm run tauri build`.

### Route Report polish pass (2026-12-29)
- [x] Header: `"N waypoints · …"` subtitle dropped; vessel identity line (`useVessel` →
      `vesselHeadline` → `model.vessel`), nothing printed when unset; `model.generated` is the
      footer stamp; meta grid's duplicate `Generated` row removed.
- [x] Running title: waypoint table `<thead>` opens with a title row (`scope="colgroup"`,
      `colSpan`) repeated per printed page; column widths moved to `<colgroup><col>`.
- [x] `@page` portrait `14mm 12mm 18mm` / landscape `12mm 10mm 16mm` + `@bottom-right`
      `"Page " counter(page) " of " counter(pages)` margin box; "Headers and footers" helper note in
      the modal.
- [x] Footer: `<hr.report-foot__rule>` + `.report-foot__bar` — stamp left, `Generated by
      <APP_INFO.displayName> ver. <APP_INFO.version>` centred, page indicator right.
- [x] Degrees: `formatRouteCourseDegrees` (`168° T`); positions via `formatLatitude` /
      `formatLongitude` (`29°07.600′N`).  **Accum Dist** added to Summary, right-aligned with
      `tabular-nums` in both variants.
- [x] Toggles row split into two equal halves (`Include Chart Overview` + `Alternate row shading`,
      both default on) with `--print-zebra` zebra shading and `print-color-adjust: exact`.
- [x] Overview guard: SVG `max-block-size: 84mm`, notes slot `72px` → the overview page fits one
      sheet in both orientations.
- [x] Gate pins: `check:voyage` **970**, `check:telemetry` (zebra token + contrast, 84 mm cap,
      72 px slot, `col[data-col]` widths, accum alignment, running title, footer bar, `@page`
      margins + `@bottom-right`, `print-color-adjust`); `check:menu` **759** unchanged.
- [x] Gates: `tsc` 0, `npm run build` 0, `check:tokens` **221/4**, `check:display` 394,
      `check:view` 436, `check:settings` 7, `check:palette` / `check:catalog` / `check:symbols` OK,
      `git diff --check` 0.  `Cargo.toml` untouched/unstaged.
- [ ] **Owed:** live `npm run tauri:dev` print pass (running-title repetition, one-sheet overview
      fit, zebra tint) and `npm run tauri build`.

### `VesselProvider` lifted to the app root (Route Report crash, 2026-12-29)
- [x] Fault: `useVessel must be called inside <VesselProvider>` on opening Print Route Report — the
      provider was mounted only around the `vessel-resources` module body in `SetupDrawer`.
- [x] `<VesselProvider>` now mounts once in `src/App.tsx` (inside `VrmEblProvider`, around
      `RouteProvider` / `VoyageProvider`); the drawer wrapper + import removed.
- [x] `useVessel` throw message → `src/App.tsx`; `vessel.tsx` / `SetupDrawer` / `SetupVesselSection`
      comments updated to the root mount.
- [x] `check:telemetry` pins: drawer must NOT mount `<VesselProvider>`; `App.tsx` must import and
      wrap it beside the other providers.
- [x] Gates: `tsc` 0, `npm run build` 0, `check:voyage` **970**, `check:menu` **759**,
      `check:telemetry` OK, `check:tokens` **221/4**, `git diff --check` 0.  `Cargo.toml`
      untouched/unstaged.
- [ ] **Owed:** live `npm run tauri:dev` pass and `npm run tauri build`.

### Noted for later (not touched in the vessel-provider fix)
- [ ] **`read_chart_glyphs` asks for `Open Sans Regular,Arial Unicode MS Regular`** —
      `src/voyageOverlay.ts` layers `voyage-leg-label` / `voyage-label` set no `text-font`, so
      MapLibre requests its default stack while `src-tauri/src/chart_glyphs.rs` serves
      `Noto Sans Regular` only (`CHART_FONT_STACK`), which logs a glyph failure and leaves the
      label without glyphs.  Follow-up: add `"text-font": [CHART_FONT_STACK]` to both layouts
      (every text layer in `chartStyle.ts` / `chartMltStyle.ts` already pins it).

### Product renamed to RoutePro + Phase 2 code-review fixes (2026-12-29)
- [x] `src-tauri/tauri.conf.json`: `productName` → `RoutePro`, main window `title` → `RoutePro`;
      `index.html` `<title>` → `RoutePro` (print-dialog header/footer).  `APP_INFO.displayName` is
      now `RoutePro` → report footer `Generated by RoutePro ver. 0.1.0`.
- [x] Kept: identifier `com.adula.tauri-master-template`, log stem `tauri-master-template.log`,
      `package.json` npm name, template-level docs.  `src-tauri/Cargo.toml` untouched (Tauri v2
      uses cargo's binary unless `mainBinaryName` is set).
- [x] `diagnostics.md`: "named after the product" → "the application's log stem".
- [x] Review fixes: compound running-title selector (specificity) + compound pin;
      `-webkit-print-color-adjust: exact` beside the unprefixed property (both pinned); dead
      `routeReport.ts` exports dropped; module header doc corrected; overview caption conditional.
- [x] Gates: `cargo check --all-targets` 0 warnings, `cargo test --lib` **297**, `tsc` 0,
      `npm run build` 0, `check:voyage` **970**, `check:menu` **759**, `check:telemetry` OK,
      `check:tokens` **221/4**, `check:display` 394, `check:view` 436, `check:settings` 7,
      `check:palette` / `check:catalog` / `check:symbols` OK, `git diff --check` 0.
- [ ] **Owed:** `npm run tauri:dev` and `npm run tauri build`.

## What Works — Route Export Phase 3a (2026-12-29)
- [x] **One shared export dialog** (`src/components/RouteExportModal.tsx`) — opened from the Route
      Details `☰` menu's **Export (.gpx, .kml, .csv)** (the item left the reserved list; **Route
      Check** is the one placeholder left).  Format picker = segmented `RadioGroup` (CSV enabled;
      GPX / KML rendered disabled with `— soon` labels and an `ⓘ` note that promises KML's optional
      "Open in Google Earth" prompt); CSV options = one `ToggleList`: **Scope** (`Toggle`, state
      slot = `Summary (Spreadsheet)` / `Detailed (Corridor & BRM)`), **Formula-ready numeric
      columns** (default on), **UTF-8 BOM** (default on).  Export is `aria-disabled` + `title` while
      there is no route, no waypoints or a write in flight; success prints the written path, row
      and byte counts; a refusal is a danger `Toast`; a cancelled save dialog reports nothing.
- [x] **Pure export model** (`src/routeExport.ts`, added to `check:display`'s pure-file sweep):
      `ROUTE_EXPORT_FORMATS`, `ROUTE_EXPORT_SCOPES`, `routeExportScopeLabel`,
      `RouteCsvExportRow` / `RouteCsvExportSpec` (snake_case mirrors of the Rust structs),
      `buildRouteCsvExport` — display strings from `buildRouteReport` (one formatter for the sheet
      and the spreadsheet), numbers from `routeLegs` (`accum_dist_nm` = `cumulativeNm`,
      `leg_minutes` = `elapsedHours × 60`), a blank waypoint name written as an empty cell.
- [x] **Guarded door** (`src/routeExportApi.ts`): `exportRouteCsv`, `detectGoogleEarth`,
      `openInGoogleEarth` through `safeInvokeDetailed`; `RouteExportOutcome` mirrored in
      `src/types.ts`.
- [x] **Rust CSV writer** (`src-tauri/src/route_export.rs`): `export_route_csv` with the native
      save dialog through the dialog plugin's Rust API on a blocking task (`Ok(None)` = cancelled),
      RFC-4180 quoting/escaping, a text-only CSV-injection guard, fixed-decimal numeric columns
      (missing → empty cell), optional `UTF8_BOM`, sanitised suggested file name, `.csv` forced on
      an extension-less choice, `RouteExportOutcome { path, bytes, rows }`, **12 unit tests**.
- [x] **Google Earth seam** (`src-tauri/src/google_earth.rs`): pure `probe_google_earth` + platform
      probes (Windows `ProgramFiles` / `ProgramFiles(x86)` → `Google\Google Earth Pro\client\
      googleearth.exe`, then `PATH`; Linux `google-earth-pro` / `google-earth` on `PATH`),
      `detect_google_earth`, and the opt-in `open_in_google_earth` (`validate_document`: absolute,
      real file, `.kml` / `.kmz`; `Command::new(exe).arg(doc)` — no shell, no interpolation),
      **5 unit tests**.  Both registered in `lib.rs`; commands unmounted until Phase 3c.
- [x] Gates: `cargo check --all-targets` 0 warnings, `cargo test --lib` **314**, `tsc` 0,
      `npm run build` 0, `check:voyage` **1047**, `check:menu` 765, `check:telemetry` OK,
      `check:tokens` **221/4**, `check:display` 394, `check:view` 436, `check:settings` 7,
      `check:palette` / `check:catalog` / `check:symbols` OK, `git diff --check` 0.
      `src-tauri/Cargo.toml` untouched and unstaged.
- [ ] **Owed:** `npm run tauri:dev` (the dialog, the native save dialog, the CSV opened in Excel)
      and `npm run tauri build`; GPX / KML writers (3b / 3c) and Route Check.

## What Works — Route Export Phase 3b (2026-12-29)
- [x] **Rust GPX writer** (`src-tauri/src/route_export_gpx.rs` → `export_route_gpx`): a GPX 1.1
      document composed **before** the save dialog (so an unusable spec refuses without asking for
      a file name), one `<wpt>` placemark **and** an ordered `<rtept>` per waypoint, `<metadata>` /
      `<rte>` named after the route, `<cmt>` for the BRM line, `creator` from `APP_INFO`; text and
      attribute escaping with the C0 control characters dropped; empty values omitted; coordinate
      and creator refusals that name the reason; written through the shared plumbing.
      **9 unit tests.**
- [x] **Shared export plumbing** (`route_export.rs`): `save_export_path` (the `blocking_save_file`
      flow + `ensure_extension`), `write_export_at` (the one writer + log + outcome),
      `suggested_file_name(route_name, extension)`, and `pub(crate)` `numeric_field` /
      `DECIMALS_COORD` — one dialog, one naming rule, one 6-decimal coordinate rule for every
      format.
- [x] **Front end**: `GPX (.gpx)` enabled in the format picker (KML stays `— soon` and disabled);
      `buildRouteGpxExport` + `RouteGpxWaypoint` / `RouteGpxExportSpec`; `exportRouteGpx` on the
      same guarded door and outcome; `RouteExportModal` is format-aware (Export GPX button, GPX
      description instead of the CSV options); `waypointBrmLine` exported from `routeReport.ts` so
      the printed BRM cell and the GPX `<cmt>` are one line.
- [x] Gates: `cargo check --all-targets` 0 warnings, `cargo test --lib` **323**, `tsc` 0,
      `npm run build` 0, `check:voyage` **1079**, `check:menu` 765, `check:telemetry` OK,
      `check:display` 394, `check:view` 436, `check:tokens` **221/4**, `check:settings` 7,
      `check:palette` / `check:catalog` / `check:symbols` OK, `git diff --check` 0.
      `src-tauri/Cargo.toml` untouched and unstaged.
- [ ] **Owed:** `npm run tauri:dev` (GPX path, save dialog, the written file) and
      `npm run tauri build`; KML (3c) and Route Check.

## What Works — Route Export Phase 3c (2026-12-29)
- [x] **Rust KML writer** (`src-tauri/src/route_export_kml.rs` → `export_route_kml`): KML 2.2 with a
      `Waypoints` folder of `<Placemark>`/`<Point>` pins and a `Route` folder holding a tessellated
      `<LineString>` (only when the route has ≥ 2 waypoints); `lon,lat` coordinates built once as a
      `(lon, lat)` tuple; no altitude; a plain-text `<description>` balloon of `Label: value` lines
      (Position, Course, Distance, Speed, BRM) where a missing fact prints no line; refused
      coordinates before the save dialog; **9 unit tests**.
- [x] **Shared XML helpers** (`route_export.rs`): `pub(crate) xml_text` and `pub(crate) coordinate`
      now serve both GPX and KML; `numeric_field` / `DECIMALS_COORD` private again.
- [x] **Front end**: `KML (.kml)` enabled (all three formats ship); `buildRouteKmlExport` +
      `RouteKmlWaypoint` / `RouteKmlExportSpec`; `exportRouteKml`; `RouteExportModal` shows an
      opt-in **Open in Google Earth** button after a KML export only when `detectGoogleEarth()`
      finds an installation (`openInGoogleEarth(outcome.path)` on click — never automatic); the `☰`
      menu tooltip reads "CSV, GPX or KML".
- [x] Gates: `cargo check --all-targets` 0 warnings, `cargo test --lib` **332**, `tsc` 0,
      `npm run build` 0, `check:voyage` **1120**, `check:menu` 765, `check:telemetry` OK,
      `check:display` 394, `check:view` 436, `check:tokens` **221/4**, `check:settings` 7,
      `check:palette` / `check:catalog` / `check:symbols` OK, `git diff --check` 0.
      `src-tauri/Cargo.toml` untouched and unstaged.
- [ ] **Owed:** `npm run tauri:dev` (KML path, the Google Earth offer with and without an
      installation, the launched window) and `npm run tauri build`; Route Check.

## What Works — Route Export Phase 3 review (Alibaba Open Code Review, 2026-12-29)
- [x] **Duplicate helpers collapsed:** `exportRouteLegs` + `incomingLeg` in `src/routeExport.ts`
      (the leg plan and the first-waypoint rule were written three times, once per format).
- [x] **Honest failure titles:** the modal's refusal is `{ title, reason }` — "Export failed" for a
      write refusal, "Google Earth could not be opened" for a launch refusal; the success toast
      says `waypoint(s)` for every format.
- [x] **Rule 8 gaps closed:** `google_earth::validate_document` now records both refusals (not a
      file / not a `.kml` or `.kmz` document) before returning them.
- [x] **Visibility + docs:** `suggested_file_name` is `pub(crate)` as its doc already claimed (gate
      pin updated); the stale docs across `route_export.rs`, `route_export_kml.rs`, `types.ts`,
      `routeReport.ts`, `RouteExportModal.tsx` and the drawer comment now name all three formats.
- [x] Gates: `cargo check --all-targets` 0 warnings, `cargo test --lib` **332**, `tsc` 0,
      `npm run build` 0, `check:voyage` **1123**, `check:menu` 765, `check:telemetry` OK,
      `check:display` 394, `check:view` 436, `check:tokens` **221/4**, `check:settings` 7,
      `check:palette` / `check:catalog` / `check:symbols` OK, `git diff --check` 0.
      `src-tauri/Cargo.toml` untouched and unstaged.
- [ ] **Owed:** `npm run tauri:dev` and `npm run tauri build` (the dialog, the native save dialogs
      and the Google Earth launch are unverified on screen).

## What Works — Route Check, Phase 4a (2026-12-30)
- [x] **V017 / SQLite** (`V017__route_check.sql` + `MIGRATIONS` entry + forward test):
      `route_check_settings` singleton (min UKC 0.6 m, default XTD 0.5 nm, CHECK bands),
      `route_check_scans` (snapshot + criteria + phase), `route_check_acks` (PK route+finding_key,
      note ≤ 500) with cascade on route delete.
- [x] **Pure rule engine** (`route_check_rules.rs`): 17 rule codes, severity `critical|warning|info`,
      keys `v1:1:<code>:<subject>`, turn-angle north-wrap, `R·tan(Δ/2)` tangent fit, target-waypoint
      XTD/speed binding, deterministic order; 13 unit tests.
- [x] **Persistence + IPC** (`route_check.rs`): 6 commands — get / run / ack / unack / get_settings /
      save_settings; snapshot replace + stale-ack prune in one `BEGIN IMMEDIATE`; criteria recorded from
      the vessel draft, settings and the S-52 safety contour; ack key refusal + note bound; 8 tests.
- [x] **Front end**: `types.ts` mirrors, pure `routeCheck.ts` (in `check:display` pureFiles), guarded
      `routeCheckApi.ts`, `SetupRouteCheckSection.tsx` (Check tab, auto-rescan, inline Acknowledge,
      Hide acknowledged / Show info, Show on chart), `SetupDrawer` 4-tab strip (`--four`),
      `SetupRouteDetailsSection` ☰ Route Check live (placeholder list removed).
- [x] Gates: `cargo check --all-targets` 0 warnings, `cargo test --lib` **355**, `tsc` 0,
      `npm run build` 0, `check:voyage` **1288**, `check:telemetry` OK, `check:display` 394,
      `check:view` 436, `check:tokens` **221/4**, `check:menu` 765, `check:settings` 7,
      `check:palette` / `check:catalog` / `check:symbols` OK, `git diff --check` 0.
      `src-tauri/Cargo.toml` untouched and unstaged.
- [ ] **Owed:** `npm run tauri:dev` visual pass and `npm run tauri build`; Slice 4b (chart-backed
      depth/hazard scan — MVT first, MLT decode gap recorded).

## What Works — Route Check, Phase 4b (2026-12-30)
- [x] **MVT decoder** (`mvt.rs`, dependency-free — `Cargo.toml` untouched): varints + zigzag, protobuf
      wire skip, keys/values collected BEFORE the buffered features decode (wire-order trap), MoveTo /
      LineTo / ClosePath with rings + parts preserved, numeric + numeric-string attributes, hard caps
      (64 layers, 20 000 features/layer, 65 536 keys/values, 50 000 points, 4 096-byte strings); 6 tests.
- [x] **Corridor scanner** (`route_check_chart.rs`): one `ChartStore::snapshot()` through `ArchiveTiles`
      (no tile route, no SQL); `LegPlane` corridor rectangle + turn disk at the leg's target, Liang–Barsky
      edge clip, centreline samples, even-odd rings, antimeridian wrap; 14 codes (depth-below-keel
      critical/warning, safety-contour-breach, corridor-over-land, obstruction/wreck/restricted/utility
      in-corridor, leg-outside-chart, chart-no-archive/format-unsupported/no-soundings/datum-unrecorded,
      vessel-draft-unset, scan-truncated); budgets 256 tiles / 250 nm / 150 legs / 5 000 features per tile
      / 60 findings; MLT refused honestly; 11 tests.
- [x] **Persistence + staleness + IPC** (`route_check.rs`, **V018** `chart_stale`): `chart_fingerprint`,
      4a rescan keeps/drops 4b findings + prunes acks in one transaction, `load_route_check` hides a
      mismatched screen and refuses its ack keys, `route_check_run_chart` (7th command, `spawn_blocking`),
      `RouteCheckScanView` + `archive_id` / `chart_scan_stale` / `chart_scan_fingerprint`; 5 tests (real
      fixture PMTiles archive through `ChartStore`).
- [x] **V018 forward migration** (`V018__route_check_chart_stale.sql` + registry + `v018_adds_chart_stale_to_a_v017_database`):
      V017 restored to its frozen Phase 4a form (it had been edited in place for `chart_stale`, which left the
      already-migrated dev database at user_version 17 without the column — `no such column: chart_stale`); the
      column now arrives as `ALTER TABLE route_check_scans ADD COLUMN chart_stale INTEGER NOT NULL DEFAULT 0;`,
      and the test proves a V017 database both lacks the column and upgrades cleanly through `apply_migrations`.
- [x] **Front end**: `types.ts` mirrors, `routeCheck.ts` code labels (17 + 14) + `formatCheckMetric`
      (unit-aware depth via `formatSoundingDepth`) + honest chart-empty status line, `routeCheckApi.ts`
      `runRouteCheckChart`, `SetupRouteCheckSection` `Run Chart Scan` / `Spinner` / stale `Toast` / code
      labels / `sounding` prop, `SetupDrawer` passes the unit + rounding.
- [x] Gates: `cargo check --all-targets` 0 warnings, `cargo test --lib` **378**, `tsc` 0,
      `npm run build` 0, `check:voyage` **1450**, `check:telemetry` OK, `check:display` 394,
      `check:view` 436, `check:tokens` **221/4**, `check:menu` 771, `check:settings` 7,
      `check:palette` / `check:catalog` / `check:symbols` OK, `git diff --check` 0.
      `src-tauri/Cargo.toml` and `capabilities/default.json` untouched and unstaged.
- [ ] **Owed:** `npm run tauri:dev` (Run Chart Scan on a real converted archive, stale notice after a
      waypoint edit, ft depth metrics, chart-finding ack) and `npm run tauri build`; MLT depth decoding
      stays an explicit gap (`chart-format-unsupported`).

## What Works — Route Check categories (V019) & RRB "Copy previous values" (2026-12-30)
- [x] **Check categories (Rust)** (`route_check_rules.rs`): `RouteCheckCategories` (six bools) with
      `mask()`, `any_chart()`, `disabled_labels()`, `CATEGORY_LABELS`; `CheckCategory` / `code_category` /
      `code_enabled` (24 category codes, 7 always-on scope codes); `RouteCheckInput.categories`; one
      `drafts.retain` gate; 2 new tests.
- [x] **Chart scanner gating** (`route_check_chart.rs`): `ChartScanInput.categories`,
      `layer_category` / `layer_enabled` per MVT layer, `scan_zoom(info, categories)`, no legs/tiles when
      no chart category is on, category-gated `emit_leg_findings`, final `retain`; 1 new test.
- [x] **V019 + persistence** (`V019__route_check_categories.sql`, `db.rs` registry + forward test):
      `check_*` flags on `route_check_settings`; `RouteCheckSettings.categories`;
      `route_check_save_settings(minUkcM, defaultXtdNm, categories)`; `unchecked_note`
      ("Not checked: …") recorded in every scan's notes; `chart_fingerprint` 8th part `categories.mask()`
      with `current_chart_fingerprint` reading live settings; 1 new persistence test.
- [x] **Front end**: `types.ts` mirrors, `routeCheck.ts` `ROUTE_CHECK_CATEGORY_OPTIONS` /
      `DEFAULT_ROUTE_CHECK_CATEGORIES` / `isNotCheckedNote` / `notCheckedNoteBody`, `routeCheckApi.ts`
      save with categories, `SetupRouteCheckSection` Check categories card + "Not checked" warning Toasts.
- [x] **RRB Copy previous values**: `route.ts` `waypointCopyingPrevious`; `routeProvider.tsx`
      `copyPreviousValues` / `setCopyPreviousValues` (default off) in `addWaypoint` / `insertWaypoint`;
      `SetupRouteDetailsSection` toggle with `ⓘ` explanation.
- [x] Gates: `cargo check --all-targets` 0 warnings, `cargo test --lib` **383**, `tsc` 0,
      `npm run build` 0, `check:voyage` **1522**, `check:telemetry` OK, `check:display` 394,
      `check:view` 436, `check:tokens` **221/4**, `check:menu` 771, `check:settings` 7,
      `check:palette` / `check:catalog` / `check:symbols` OK, `git diff --check` 0.
      `src-tauri/Cargo.toml` and `capabilities/default.json` untouched and unstaged.
- [ ] **Owed:** `npm run tauri:dev` (category toggles + Not checked toasts + stale after a toggle; Copy
      previous values on/off in Route-Builder) and `npm run tauri build`.

## What Works — Route Check Phase 4b: Rust MLT decoder + shared chart-feature contract (2026-12-30)
- [x] **Shared contract** (`chart_feature.rs`): `ChartFeature`, `ChartValue`, `ChartGeometry`,
      `ChartLayer`, `DecodedTile`, `DecodeGap`/`DecodeGapKind`, `ChartFormat`; `s57` JSON parsed once
      into the property map (top-level wins, numeric strings accepted, malformed bag non-fatal).
      `mvt.rs` keeps its wire types and exposes `decode_chart_tile` into the contract.
- [x] **MLT decoder** (`mlt.rs`, no new dependency): block framing, embedded metadata, columnar
      property streams, varint/FastPFOR, delta/componentwise delta/RLE/Morton, dictionary/plain
      strings, flat + Morton + const geometry and const numeric columns. Caps 64 blocks / 20 000
      features / 50 000 points / 4 096-byte strings / 16 MiB tile; checked arithmetic, no production
      unwrap; empty `0x00` tile handled; zero-length block refused; layer failure becomes a gap,
      not a partial table. Corpus probe of 331 installed archives: no FSST, no GPU/tessellated
      geometry; both stay explicit gaps.
- [x] **Scanner role resolver** (`route_check_chart.rs`): MVT layer roles and MLT class+geometry
      roles feed one evaluator. MLT depth roles (`soundings`/`depth`, `areas`/`DEPARE`/`drval1`,
      `lines`/`DEPCNT`/`valdco`), polygon-only `LNDARE`, `OBSTRN`/`UWTROC`/`WRECKS` with `VALSOU`
      from `s57`, restricted family and utility family including `CBLARE`; per-role category gating;
      MLT scan zoom uses the usage-band floor / style fallback 11.
- [x] **Fingerprint + honesty** (`route_check.rs` + scanner): 9th fingerprint part `mvt`/`mlt-d1`,
      `active_chart_format` plumbing, conditional `chart-format-unsupported` (only unknown format or
      MLT format-level failure with no decoded tile), partial gaps -> `scan-truncated`, MLT band /
      generalisation notes.
- [x] **Tests:** synthetic MLT encoder and point-layer decoder tests; MLT scanner depth + class/role
      test; MLT format-failure test; fingerprint format assertion. `cargo test --lib` **387** passed /
      0 failed / 2 ignored.
- [x] **Gates:** `cargo check --all-targets` 0 warnings · `npx tsc --noEmit` 0 · `npm run build` 0 ·
      `check:voyage` 1548 · `check:tokens` 221/4 · `check:settings` 7 · `check:palette` /
      `check:catalog` / `check:symbols` / `check:telemetry` / `check:view` / `check:display` /
      `check:menu` OK · `git diff --check` clean. `Cargo.toml` and `capabilities/default.json`
      untouched.
- [ ] **Owed:** live `npm run tauri:dev` chart scan against a real installed MLT archive and
      `npm run tauri build`; FSST/GPU decode stays an explicit gap.

## What Works — Route Check Phase 4 polish & review (2026-12-30)
- [x] **Toggle label wrap:** `ui.css` `.ui-toggle__title` wraps as a flex row and
      `.ui-toggle__state` no longer forces `nowrap`; the 320 px `Hide acknowledged` / `Show info`
      rows wrap without entering the switch thumb.
- [x] **MLT feature-class formatting:** `chart_feature::text_entry` preserves the attribute key;
      numeric codes render `OBSTRN (CATOBS 5)` / `RESARE (CATREA 23)` instead of `Class: 1`, and
      legacy numeric stored metrics render `S-57 code 1` through `formatCheckMetric`. Non-numeric
      class labels (`Obstruction`) are unchanged.
- [x] **Stale-state review fixes:** route switch clears prior state; independent chart-sequence
      guard; settings save rescans the current route; ack/unack discard results after a route switch.
- [x] **Review scope:** all 27 Phase 4 files checked for SQL/transaction safety (V017–V019,
      `write_scan_tx`), error context, production guardrails (no `.unwrap()`, `let _ =`, silent
      `if let Ok(`) and stale state; no high/medium backend findings remained.
- [x] **Gates:** `cargo check --all-targets` 0 warnings · `cargo test --lib` **387** · `tsc` 0 ·
      `npm run build` 0 · `git diff --check` 0 · all ten `check:*` scripts OK (`check:voyage` 1548,
      `check:telemetry`, `check:view` 436, `check:display` 394, `check:menu` 771, `check:tokens`
      221/4, `check:settings` 7, `check:palette`, `check:catalog`, `check:symbols`).
- [ ] **Owed:** live `npm run tauri:dev` MLT chart scan and `npm run tauri build`.

## What Works — Route Check Phase 4 OCR review fixes (2026-12-30)
- [x] **Fingerprint freshness:** `route_check.rs` `recomputed_chart_fingerprint` reads current
      route/settings/vessel draft/rule version; UKC, XTD, draft, category and rule-version changes
      invalidate a stored chart screen at load/ack time.  DB read errors propagate.
- [x] **Atomic persistence:** `write_scan_in_tx` + `BEGIN IMMEDIATE` in both run paths; current
      fingerprint revalidation rejects stale concurrent publication; production
      `.expect("matched above")` removed.
- [x] **Antimeridian containment:** `route_check_chart.rs` `point_in_rings` unwraps each ring;
      regression test covers a polygon crossing ±180°.
- [x] **Decoder bounds:** MLT/MVT varint tenth-byte guard; MLT Morton shift checked conversion;
      MLT boolean-RLE truncation refusal; short numeric columns become `MalformedLayer`; FastPFOR
      arithmetic capped/checked; tests added for varint/RLE and short numeric columns.
- [x] **Frontend polish:** previous failure toast cleared on rescan / route removal
      (`SetupRouteCheckSection.tsx`).
- [x] **Gates:** `cargo check --all-targets` 0 warnings · `cargo test --lib` **391** passed / 0
      failed / 2 ignored · `tsc` 0 · `npm run build` 0 · `git diff --check` 0 · all ten `check:*`
      scripts OK (`check:voyage` **1553**, `check:telemetry`, `check:view` 436, `check:display`
      394, `check:menu` 771, `check:tokens` 221/4, `check:settings` 7, `check:palette`,
      `check:catalog`, `check:symbols`).
- [x] **OCR scope:** `ocr review` LLM mode unavailable (no LLM endpoint); OCR delegate preview/rule
      ran over 25 reviewable files; host-agent review applied the fixes above.
- [ ] **Owed:** live `npm run tauri:dev` MLT chart scan and `npm run tauri build`; `cargo fmt --check`
      pre-existing `voyage.rs` formatting diffs were intentionally not touched.

## Verified Gates (2026-12-31, four live-test fixes)

### What Works — Route Check live-test fixes
- [x] **Finding cards** (`SetupRouteCheckSection.tsx`): the Findings section is the lighter
      `route-frame` `Card` and every finding is its own `Card variant="surface" padding="sm"` inside
      the labelled `<article>` — the Routes / Waypoints card pattern, so severity, metadata and the
      `Show on chart` / `Acknowledge` actions read as one delineated record.
- [x] **Leg labels on the chart** (`src/route.ts`, `src/voyageOverlay.ts`): `legChartLabel` prints
      `Cse: NNN` / `· · ·` / `Dist: X.XXX nm`; the label layer is 13 px, `text-line-height: 1.35`,
      bare ink (halo gated on `CHART_TEXT_HALO_ENABLED`) and carries `CHART_FONT_STACK`.  A new
      `leg-arrow` point per leg (`bearingDegrees`, mid-leg position) is drawn by `voyage-leg-arrow`
      (`>` at `text-rotate = bearing − 90`, `text-rotation-alignment: map`,
      `text-keep-upright: false`) so the chevron points along the leg whatever the chart rotation and
      is never flipped by line-label uprighting.
- [x] **One depth unit on the canvas** (`src/chartPreset.ts`, `src/chartMltStyle.ts`):
      `depthTextLabelExpression` converts a `<number>m` MLT `text` label (`6.9m`, `11.8m`) to whole
      floored feet when `units_depth` is `ft` and otherwise passes the label through; in metres it is
      the raw `["get","text"]`, so the default style is unchanged.  `mlt-soundings-label`,
      `soundg-label` and `depcnt-label` keep `depthLabelExpression`.
- [x] **Measured chart coverage** (`src-tauri/src/route_check_chart.rs`): `leg-outside-chart` is
      emitted after the tile read from `corridor_required_tiles` (unpadded corridor box) against the
      tiles the archive answered at the scan zoom; the declared bounds are the fallback only when no
      tile was read.  `corridor_bounds` takes the pad as a parameter so the 0.01° tile-read pad can
      never decide coverage.  New metrics `tiles_required` / `tiles_missing`; a corridor whose tiles
      were never read is titled "was not screened — its corridor tile(s) were not read".
- [x] **`point_symbols` findings are findable:** every position-scoped 4b finding carries a
      `charted_position` metric (5-decimal N/S E/W, `position_text`); `focusWaypoint` eases to at
      least `FOCUS_TARGET_ZOOM` (14, capped at the archive `max_zoom`) and rings the fix through the
      voyage overlay (`voyage-focus`, `circle-opacity: 0` + stroked rim).
- [x] **Gates:** `cargo check --all-targets` 0 warnings · `cargo test --lib` **391** passed / 0 failed
      / 2 ignored · `npx tsc --noEmit` 0 · `npm run build` 0 · `git diff --check` clean · all ten
      `check:*` scripts OK (`check:voyage` **1586**, `check:view` **440**, `check:display` 394,
      `check:menu` 771, `check:tokens` 221/4, `check:settings` 7, `check:palette`, `check:catalog`,
      `check:symbols`, `check:telemetry`).  `src-tauri/Cargo.toml` and
      `src-tauri/capabilities/default.json` untouched and unstaged.
- [ ] **Owed:** live `npm run tauri:dev` pass (finding cards, leg label + chevron, ft-only canvas,
      Show on chart ring at z14) and `npm run tauri build`.

## Verified Gates (2026-12-31, live-test polish pass 2)

### What Works — Route Check polish, sticky tabs, leg label, coverage diagnostics
- [x] **Honest review rollup** (`routeCheckStatusLine`): an `info`-only scan prints
      `Reviewed — no critical or warning finding; N advisory note(s) only.`; the
      "every critical and warning finding is acknowledged" sentence requires at least one
      critical/warning finding.  Deselecting a route closes any open acknowledgement disclosure.
- [x] **Severity chips**: `Badge` status variants are solid (hue fill + hue rim + `--accent-ink`),
      and `findingBadgeVariant` returns `danger` / `warning` / `info` — Info is a chip, not bare
      text.
- [x] **Finding-card actions**: `Show on chart` / `Acknowledge` / `Un-acknowledge` wear
      `.ui-btn.route-check__action` (accent rim + accent ink + hover plate); a finding with no
      charted position says so.
- [x] **Sticky drawer tabs**: `.setup-drawer__tabs` is `position: sticky; top: 0` inside the
      drawer's `.ui-scroll` body, full-bleed across the padding with an opaque ground.
- [x] **One leg label + chevron**: point features (`leg-label` at 50 %, `leg-arrow` at 72 %),
      `legChartLabel` → `196°T · 0.352 nm`, chevron rotated by bearing with uprighting off; no
      `symbol-spacing` repetition left.
- [x] **Focus halo**: `voyage-focus-halo` (wide `hudSurface` ring) under `voyage-focus` (narrow
      `text` ring), layered below the leg marks and the waypoint disc.
- [x] **Coverage diagnostics**: scan notes carry the coverage tally at the scan zoom plus the
      archive's declared bounds; the MVT note names the scan zoom; `leg-outside-chart` carries
      `scan_zoom`; role-matched features without coordinates are counted and named.  Thresholds
      unchanged.
- [x] **Gates:** `cargo check --all-targets` 0 warnings · `cargo test --lib` **391** passed / 0
      failed / 2 ignored · `tsc` 0 · `npm run build` 0 · `git diff --check` 0 · all ten `check:*`
      scripts OK (`check:voyage` **1599**, `check:view` **440**, `check:display` 394, `check:menu`
      771, `check:tokens` 221/4, `check:settings` 7, `check:palette`, `check:catalog`,
      `check:symbols`, `check:telemetry`).
- [ ] **Owed:** live `npm run tauri:dev` pass (severity chips, sticky tabs, single leg label +
      chevron, focus halo, coverage note) and `npm run tauri build`; a magnetic-variation source
      for a `°M` suffix.

## Verified Gates (2026-12-31, live-test polish pass 3)

### What Works — sticky seam, leg chevron ink, findings filter clarity
- [x] **Sticky tab strip seam** (`App.css`): `.setup-drawer__tabs` cancels the scroll box's top
      padding (`margin-block-start: calc(-1 * var(--space-3))` + matching `padding-block-start`), so
      its opaque ground starts at the scrollport edge — nothing peeks in the band under the drawer
      header; resting layout unchanged.
- [x] **Leg chevron renders** (`voyageOverlay.ts`): `voyage-leg-arrow` now paints in `palette.text`
      with `haloFor(palette)` at 1.8 px, size 17.  Probed the embedded glyph PBF
      (`noto-sans-regular-0-255.pbf`, 223 glyphs) — `>` U+003E is present, and
      `text-allow-overlap` / `text-ignore-placement` were already on, so the cause was the ink
      (`hudSurface` = white on the day sea, near-black on the dusk/night sea).
- [x] **Label orientation** (`route.ts`, `voyageOverlay.ts`): `text-rotate` on the point label is
      the upright bearing with no 90° offset (the shader rotates the glyph quad by
      `segment_angle`); `uprightBearingDegrees` now normalises into (−90, 90]; the label carries
      `text-offset: [0, -1.25]` so it lies beside the leg instead of over the chevron.
- [x] **Findings filter clarity** (`SetupRouteCheckSection.tsx`): the empty state names the reason
      (`all 13 findings are hidden by the filters: 13 info advisories (Show info is off)`) with
      `Show 13 info advisories` / `Show N acknowledged` quick actions, and a partially filtered list
      prints `Showing X of Y findings — Z hidden: …`.
- [x] **Gates:** `cargo check --all-targets` 0 warnings · `cargo test --lib` **391** passed / 0
      failed / 2 ignored · `tsc` 0 · `npm run build` 0 · `git diff --check` 0 · all ten `check:*`
      scripts OK (`check:voyage` **1616**, `check:view` **440**, `check:display` 394, `check:menu`
      771, `check:tokens` 221/4, `check:settings` 7, `check:palette`, `check:catalog`,
      `check:symbols`, `check:telemetry`).
- [ ] **Owed:** live `npm run tauri:dev` confirmation of the chevron halo, the label offset side
      and the sticky seam; `npm run tauri build`.

## Verified Gates (2026-12-31, datum audit + chevron / sticky-seam verification)

### Measured — sounding datum
- [x] **Metadata (all 331 installed archives, PMTiles v3 JSON parsed):** keys are `name`, `format`,
      `vector_layers[].{id,fields}` (`fields` always empty), `scamin[]`,
      `coverage.{v,name,date,cscl,band,bbox,cov1,cov2}`, `light_reach.{bbox,range_m}` — **no datum
      key**, none nested, none custom.  `chart.rs::parse_metadata` maps only `sounding_datum` /
      `vertical_datum`, so the app correctly reports `not recorded`.
- [x] **Tiles (`@maplibre/mlt` decode):** `M_SDAT` meta features on `point_symbols` carry the datum
      (`s57.INFORM = "Mean Low Gulf (MLG)"`, `VERDAT = "24"`); 1,131 features in 60 sampled
      archives, 81/331 archives in their first tile, 47 distinct payloads.  `M_SDAT` is also hidden
      as data-accuracy noise (`MLT_DATA_ACCURACY_CLASSES`).
- [x] **Proposal (not implemented):** Tier A1 pipeline writes `sounding_datum`/`vertical_datum` into
      the PMTiles metadata (the app already reads them); Tier A2 reads `M_SDAT` from the centre tile
      already probed by `ChartArchive::open`; Tier B (only when the archive records none) is an
      operator annotation keyed by archive id, labelled `operator-stated, not in the archive`,
      never pre-filled with MLLW.  Recorded in `decisionLog.md`.

### Verified — leg chevron & sticky seam
- [x] `voyageLayers(palette)` validated against `@maplibre/maplibre-gl-style-spec` 27.5.0: all 8
      layers valid, order == `VOYAGE_LAYER_IDS`, `voyage-leg-arrow`'s filter matches the emitted
      `leg-arrow` feature, coordinates from `legPointAt(0.72)`, `>` present in the glyph PBF.
- [x] Readability fix: chevron `text-size: 20` + `text-halo-width: 2.6` so its plate cuts the 4.4 px
      line and 8.5 px casing it sat inside; `text-offset: [0, -1.25]` keeps the label off the line.
- [x] Self-verifying log records added: `[voyage] layers installed: …` and
      `[voyage] pushed N feature(s): route=…, leg-arrow=…`.
- [x] Sticky strip geometry from the built CSS: body padding 12 px, strip
      `margin-block-start: -12px` → box top at 0 px from the scrollport, `padding-block-start: 20px`
      → first tab row 20 px down, at rest and while stuck.
- [x] **Gates:** `cargo check --all-targets` 0 warnings · `cargo test --lib` **391** passed / 0
      failed / 2 ignored · `tsc` 0 · `npm run build` 0 · `git diff --check` 0 · all ten `check:*`
      scripts OK (`check:voyage` **1618**, `check:view` 440, `check:display` 394, `check:menu` 771,
      `check:tokens` 221/4, `check:settings` 7, `check:palette`, `check:catalog`, `check:symbols`,
      `check:telemetry`).
- [ ] **Owed:** live `npm run tauri:dev` confirmation of the chevron plate on the painted canvas and
      of the sticky seam; `npm run tauri build`; the datum tiers await an operator decision.

## Pass 4 — Sounding-datum capture (A1 + A2 + A3 + V020 scaffolding) + leg-aligned label (2026-12-31)

- [x] **A1 build time:** `convert-enc.mjs` reads the cells' `DSID_SDAT` / `DSID_VDAT`
      (`tools.mjs::cellDatumCodes`) and patches `sounding_datum: "SDAT n"` / `vertical_datum: "VDAT n"`
      into the finished PMTiles through the new `scripts/chart-pipeline/pmtiles-metadata.mjs`
      (GDAL 3.12.1 offers no extra-metadata dsco — `ogrinfo --format PMTiles`, measured).  Disagreeing
      cells write nothing and print the reason.
- [x] **A2 read time:** `chart.rs::datum_from_tile` reads `M_SDAT` (`s57.INFORM` / `VERDAT`) from the
      centre tile the open probe already fetched → provenance `tile`.
- [x] **A3 overlap inheritance:** `ChartStore::resolved_info` / `inherited_datum` (band then `cscl`
      ranking, ≤ 4 neighbours opened outside the reader LRU), `datum_conflict` + sources on
      disagreement; unit tests for the ranking, the conflict and the operator-note tier.
- [x] **V020 scaffolding:** `chart_archive_notes` (keyed by `archive_id`, empty, never pre-filled) +
      `chart_inventory::read_archive_note`; migration test `v020_adds_the_archive_note_contract_to_a_v019_database`.
- [x] **Honest surfaces:** status-bar datum stat (`datumLabel`, warning tint, `datum_notice` tooltip),
      Route Check note (`.route-check__datum-note`), tier-worded `chart-datum-unrecorded` with
      `datum` / `datum_provenance` / `datum_conflict` metrics.
- [x] **Fingerprint:** tenth part `<datum>~<provenance>` (`ChartIdentity`, `datum_token`), so a new or
      lost neighbour or a changed note marks a stored chart screen stale.
- [x] **Leg-aligned label:** `voyage-leg-label` back to the leg's true bearing (0…360), `text-keep-upright:
      false`, 1.25 em perpendicular offset; `uprightBearingDegrees` deleted.
- [x] **Gates (this pass):** `cargo test --lib` **395** · `check:voyage` **1695** · `check:telemetry`
      (incl. the datum provenance pins) · `check:display` 394 · `check:view` 440 · `check:menu` 771 ·
      `check:tokens` 221/4 · `check:settings` 7 · palette / catalog / symbols OK · `pmtiles-metadata.mjs`
      self-test OK against a real 591 KB archive copy.
- [ ] **Owed:** live `npm run tauri dev` (inferred-datum tint + tooltip on a real chart, leg-aligned
      label on the canvas, sticky seam); `npm run tauri build`; the Tier B note editor; a real GDAL
      conversion (no S-57 cell or `GDAL_DATA` on this machine, so `DSID_SDAT` field names are
      unverified — a wrong name degrades to "no datum written", never a wrong value).

## Pass 5 — screenshot fixes: chevron image, readable label, sticky seam, datum trace (2026-12-31)

- [x] **Chevron is an image.** `voyage-leg-arrow` paints `icon-image: voyage-leg-arrow-chevron`
      (`legArrowSvg` → `rasterizeSymbolSvg` → `map.addImage`, per palette, re-registered on
      `style.load`), with `icon-rotate: ["get","bearingDegrees"]`, `icon-rotation-alignment: "map"`,
      `icon-allow-overlap` + `icon-ignore-placement`.  Measured: the `>` glyph bitmap is present and
      valid (18×18, 142 levels); `text-rotate`/`icon-rotate` are data-driven in the installed spec;
      the new layers validate with `validateStyleMin` (0 errors).
- [x] **Logs:** `[voyage] layers installed: … leg chevron image present|pending`,
      `[voyage] leg chevron image … registered (<ink>|<halo>)`, plus the existing per-kind
      `[voyage] pushed N feature(s): … leg-arrow=N`.
- [x] **Label readable:** `readableBearingDegrees` flips (90, 270] by 180° (result in (−90, 90]); the
      `°T` text and the chevron keep the true bearing; `text-offset: [0, -1.25]` kept.
- [x] **Sticky seam:** `.setup-drawer__tabs::before` opaque `--surface-drawer` band above the strip
      (`block-size: calc(var(--space-3) + var(--space-2))`), verified present in the built CSS.
- [x] **Datum trace:** `chart: datum — <id> provenance "<p>", centre-tile M_SDAT features <n>,
      <m> overlapping installed neighbour(s): <ids>`, once per process per archive+provenance;
      `TileDatum.msdat_features` → `ChartArchive::probe_datum_hits()`.
- [x] **Gates:** `cargo check --all-targets` 0 warnings · `cargo test --lib` **395** · `tsc` 0 ·
      `npm run build` 0 · `git diff --check` clean · `check:voyage` **1704** · all other `check:*` OK.
- [ ] **Owed:** live `npm run tauri dev` confirmation of the chevron, the flipped label, the seam,
      and the `chart: datum —` line for the Belle Pass archive.

## Pass 6 — trackline leg callout to the refined mockup (2026-12-31)

- [x] **`src/legCallout.ts` (pure):** `legCalloutSpec(bearing)` → `side` (mirrored across the vertical
      axis), `arrowRotationDeg` (true travel bearing in the sprite's east frame), `textRotationDeg`
      (readable leg axis, in (−180, 0]), and the three offsets (Course/Dist opposite sides; arrow in
      the Course column with the opposite sign in the icon frame).  `visibleLegAnchor` (Liang–Barsky
      clip to the central 80 %), `legAnchorShiftPx` (deadband), `routeLegAnchors` (per-leg anchors).
- [x] **`src/route.ts`:** `leg-course` / `leg-distance` / `leg-arrow` features on the visible anchor
      (fallback: geographic midpoint), `legCourseLabel` (`Course 191°T`) and `legDistanceLabel`
      (`Dist 1.120 NM`); `legChartLabel` removed.
- [x] **`src/voyageOverlay.ts`:** registered fletched-arrow sprite (`legArrowSvg`, 240 × 24, notch
      tail + pointed head, halo pass, transparent middle gap), `icon-offset`/`text-offset` from the
      feature, HUD-plate label halos, `moveend` + rAF + 3 px deadband re-anchoring; `moveend`
      listener removed on `dispose`.
- [x] **`src/chartSymbols.ts`:** `rasterizeSymbolSvg(source, width, height)` for the non-square sprite.
- [x] **Gate (`check:voyage` 1735):** 191°, 179°, 0°, 90°, 180°, 270° spec table; 360-bearing
      readability + rotation-range sweeps; clip/inset/deadband anchor cases; explicit-anchor placement;
      layer/id/order pins.  `validateStyleMin` on the three layers: 0 errors.  `tsc` 0 · `build` 0 ·
      `git diff --check` clean.
- [ ] **Owed:** live `npm run tauri dev` — the callout painted (sprite weight, gap width,
      `icon-offset` unit calibration against the Course column).

## Pass 7 — callout visibility & focus policy, overlay coalescing, unhaloed sprite (2026-12-31)

- [x] **`selectVisibleLegCallouts` (pure, `src/legCallout.ts`):** zoom bands (`< z13` none, `z13–14.9`
      compact chevrons, `≥ 14.9` full when the leg is ≥ 110 px), focus (requested leg, else nearest
      viewport centre), restraint (short-hop culling near waypoints, 140 px anchor separation, 4 full
      / 6 total caps, focused-first ordering) with every constant exported.
- [x] **`routeLegViews` + `calloutModes` (`src/route.ts`):** per-leg `{index, anchor, anchorPx,
      lengthPx}`; `leg-course`/`leg-distance` only for `full`, compact arrow with `offset [0,0]` and
      `compact: true`, `null` emits nothing (absent = full).
- [x] **`src/voyageOverlay.ts`:** `planCallouts()` (views + policy + focus from the `focus` fix) and
      `onViewChange()` coalescing `move` / `zoom` / `moveend` into one rAF with the 3 px deadband and
      a selection-signature check; `icon-size: ["case", ["get","compact"], 0.55, 1]`.
- [x] **Unhaloed polish:** `legArrowSvg(ink)` (no halo pass, 1.8 px shaft, 5 px half-head); Course /
      Dist carry `text-color` only; gate pins assert no `text-halo` in the callout layers and no
      `halo` in the sprite generator.
- [x] **Gates:** `check:voyage` **1763** (zoom-out suppression, mid/full bands, short-leg and
      harbour-hop culling, collision, caps, Belle Pass focused retention, centre fallback, compact /
      null builder gating) · `tsc` 0 · `npm run build` 0 · `git diff --check` clean · other `check:*`
      OK · `validateStyleMin` 0 errors on the three callout layers.
- [ ] **Owed:** live `npm run tauri dev` — the compact chevron and the unhaloed labels on the canvas.

## Pass 8 — Alibaba Open Code Review of the working tree, fixes, gates, checkpoint (2026-12-31)

**Review run.** `ocr` (OpenCodeReview CLI) is installed; `ocr delegate preview` listed 31 reviewable
files for the workspace diff (5,119 insertions / 488 deletions). The review was run in
**delegation mode** (`ocr delegate rule <files>` for the `**/*.{ts,tsx,mjs}` , `**/*.rs` and
`**/*.sql` rule groups) and the rules applied by hand — the CLI's own LLM path was not used
(`ocr review` needs a configured provider). Rules honoured: no nested ternaries, no `var`, no
loose `==` in JS, no `any`, no inline styles, no `unwrap`/`expect` on production paths, locks not
held across I/O, additive-only migrations.

- [x] **Nested ternary (medium, TS rule)** — `chartTelemetry.ts::datumLabel` used a nested ternary
      for the provenance suffix → rewritten as an if / else chain; the `check:voyage` pins moved to
      the plain string literals (`" (operator-stated)"`, `" (inferred; neighbours disagree)"`,
      `" (inferred)"`, `let suffix = " (inferred)";`).
- [x] **Disposed-map race (medium)** — `voyageOverlay.ts::ensureArrowImage` could resolve its SVG
      raster promise after `dispose()` and call `map.removeImage` / `addImage` on a removed map.
      Added a `disposed` flag checked in the `.then` / `.catch`, guarded `refresh()` / `setFocus()`,
      and `onViewChange()` now bails on a disposed overlay with a matching `clearTimeout` fallback
      when rAF is absent.
- [x] **Neighbour-probe cost (medium, Rust)** — `ChartStore::inherited_datum` opened up to four
      neighbouring archives (metadata + centre tile + MLT decode each) on every `status()`.  Added a
      bounded `datum_memo: Mutex<HashMap<String, (String, Option<InheritedDatum>)>>` keyed by archive
      id + the neighbour id set (archive ids are content-derived, so an install/removal or a replaced
      file misses the memo on its own), with poison-tolerant access and `InheritedDatum: Clone`.
      `overlapping_neighbours` stays the only inventory read; the reader LRU is still not touched.
- [x] **Non-atomic archive patch (medium, pipeline)** — `pmtiles-metadata.mjs` wrote the patched
      archive in place; it now writes `<path>.patching` beside it and `renameSync`s over the original,
      and the self-test removes its temp directory.
- [x] **Stale name in a doc comment** — `route.ts` `RouteLegView` referenced `selectedCallouts`;
      corrected to `selectVisibleLegCallouts`.
- [x] **`core.autocrlf` line endings (measured)** — `core.autocrlf=true` is set globally with no
      `.gitattributes`; `git ls-files --eol` reported `memory-bank/decisionLog.md` as `w/mixed` after
      the PowerShell-appended entries. Rewritten to uniform LF (6,412 CRLF pairs removed; the index
      was already LF, so the staged diff is insertions only). Eight *untouched* files in the tree are
      still `w/mixed` (`V018__route_check_chart_stale.sql`, `RoutePropertiesModal.tsx`,
      `SetupRoutesSection.tsx`, `SetupTextSymbolsSection.tsx`, `VoyagePropertiesModal.tsx`,
      `WaypointCard.tsx`, `WaypointPropertiesModal.tsx`, `src/voyageApi.ts`) — left alone on purpose
      (not part of this change). Every staged file's index blob is LF.
- [x] **Gates (re-run after the fixes)** — `npx tsc --noEmit` 0 · `npm run check:settings` OK ·
      `npm run build` OK (927 ms) · `cargo check --all-targets` 0 warnings · `cargo test --lib`
      **395** passed / 0 failed / 2 ignored · `git diff --check` clean · `check:voyage` **1764**
      (was 1763 before the review's extra pin) · `check:telemetry`, `check:view` 440, `check:display`
      394, `check:menu` 773, `check:tokens` 221/4, `check:palette`, `check:catalog`, `check:symbols`
      all OK · `node scripts/chart-pipeline/pmtiles-metadata.mjs <installed archive>` self-test OK
      after the atomic-write change.
- [x] **Checkpoint** — one commit on the working tree (`git add -A`, staged list verified free of
      `dist/`, `public/docs/`, `src-tauri/target/`, `node_modules/`; CRLF stripped from the message
      file; `git cat-file commit HEAD` verified LF-only).

**Not run (owed) — named, not implied:**
- `npm run tauri:dev` — the callout on a painted canvas at open-water zoom (z13–z14.9 compact
  band, ≥ z14.9 full callouts, the focused-leg retention over a real multi-leg route, the `datum`
  trace line for the Belle Pass archive) is still unmeasured.
- `npm run tauri build` — the packaged binary was not built in this pass.
- **A1 end to end** — no real S-57 cell / `GDAL_DATA` on this machine, so `convert-enc.mjs` writing
  `sounding_datum` / `vertical_datum` from `DSID` has never been executed against a cell; a wrong
  DSID field name degrades to "no datum written" and prints the reason.
- **Tier B editor** — `chart_archive_notes` (V020) has no editing UI; an operator note can only be
  written by SQL, and `manual` sits *after* `inferred` in the approved precedence.
- `ocr review` (the CLI's own LLM pass) was not used — delegation mode only; no provider configured.
