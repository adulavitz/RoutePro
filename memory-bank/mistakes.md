# Master Mistakes & Lessons Learned Log

*This is a consolidated master file carrying forward critical lessons, pitfalls, and guardrails across projects to prevent repeated engineering mistakes.*

## 1. IPC & Environment Resilience
- **Pitfall:** Calling raw Tauri `invoke()` outside of a native webview (e.g. standard browser fallback testing) crashes the React render tree with a fatal TypeError.
- **Solution:** Always wrap invocation logic in `safeInvoke` with fallback return values and graceful UI degradation alerts.

## 2. File System Boundary Violations
- **Pitfall:** Attempting to handle file drops, local storage reads, or direct disk writes via frontend JavaScript libraries.
- **Solution:** Enforce Rust-only file handling via `src-tauri/` commands. Frontend interacts purely through typed IPC contracts.

## 3. Timestamp Inconsistencies
- **Pitfall:** Mixing ISO strings and raw `SystemTime` objects across the Tauri JSON serialization boundary.
- **Solution:** Strictly enforce `i64` Unix epoch seconds for all record keeping and data models.

## 4. Asset Casing Collisions
- **Pitfall:** Mixed-case asset folders (`/Assets/Images/`) causing broken production builds or missing image lookups on Windows file systems.
- **Solution:** Maintain strictly lowercase naming conventions for all directories and static files under `public/`.

## 5. Multi-Window Layout (native windows, not overlays)
- **Pitfall:** Declaring a secondary window in `tauri.conf.json` (`app.windows`) makes it a **boot
  window**. Tauri builds every config entry in `app::setup` *before* the user's setup closure runs,
  so it is created on every launch, races the main window, and cannot be closed and reopened as a
  transient surface.
  **Solution:** Declare only `main` in the config and spawn the secondary window on demand from
  Rust (`WebviewWindowBuilder`) behind an IPC command.
- **Pitfall (blank white window, frozen frame):** creating or destroying a second webview from a
  **synchronous** `#[tauri::command]`. A sync command body runs on the Win32 UI thread inside the
  triggering webview's WebView2 IPC callback, so the nested UI-thread work never paints and the
  frame chrome stops responding.
  **Solution:** make every window-lifecycle command `async fn` so it runs on Tauri's Tokio runtime
  and the builder marshals window creation into the event loop.
- **Pitfall (deep-link lost):** emitting a navigation event to a webview that was just created —
  the page is still loading, so the listener does not exist yet.
  **Solution:** park the requested target in a `static Mutex` (`PENDING_TAB`), let the new window
  pull it once on mount, and only use an emitted event (`settings:nav`) for windows that are
  already open.
- **Pitfall (blank default-coloured window):** the native window paints before the bundle loads.
  **Solution:** keep a theme-aware first-paint palette inline in `index.html` (dark default plus an
  `html[data-theme="light"]` flip) and pass the persisted theme to
  `WebviewWindowBuilder::theme(...)` so the native frame matches too.

## 6. Multiple Vite Entries + Packaged Asset Paths
- **Pitfall:** adding a second HTML entry (`src/settings.html`) to `rollupOptions.input` for a
  second window. Vite emits it under the nested build path (`dist/src/settings.html`) while Tauri
  resolves the configured `url` at the dist root — the request 404s and the window is blank white.
  **Solution:** ship **one** HTML entry and route inside it (window label + URL marker). Reaching
  for a second entry is the wrong tool for the job.
- **Pitfall:** omitting `base: "./"`. Vite then emits absolute `/assets/...` URLs, which resolve
  against the asset-protocol root and 404 in the packaged app (blank screen in `tauri build` only —
  dev looks fine).
  **Solution:** always set `base: "./"` so assets are relative to the loaded document.

## 7. Prerendered Root Mismatches
- **Pitfall:** `createRoot(document.getElementById("settings-root"))` in an entry whose HTML only
  contains `<div id="root">`. React throws `Target container is not a DOM element`, the window
  paints nothing, and the app component is never mounted at all (so it silently reads as dead code).
  **Solution:** one entry, one mount id. Guard the lookup explicitly and report the missing
  container through the diagnostic overlay instead of letting React throw into an empty document.

## 8. Windows PowerShell Build-Check Pitfalls
- **Pitfall:** piping native build output with `2>&1` makes PowerShell wrap stderr lines as
  `RemoteException`s and return a bogus non-zero exit code even when the build succeeded.
  **Solution:** verify from the captured output text (cargo's `Finished target(s)` line, vite's
  `✓ built` line) rather than trusting the shell's exit code.

## 9. Vite 8 (rolldown/oxc) Minifier
- **Pitfall:** the scaffolded `vite.config.ts` carried `minify: !process.env.TAURI_ENV_DEBUG ?
  "esbuild" : false` from older Tauri templates. Under **Vite 8**, which transpiles/minifies with
  **oxc**, that option is deprecated and now requires a separately installed `esbuild` package, so
  `npm run build` dies with
  `Failed to load 'transformWithEsbuild'` / `Cannot find package 'esbuild'` — while `tsc` still
  passes, making it look like a config-unrelated failure.
  **Solution:** use the boolean form (`minify: !process.env.TAURI_ENV_DEBUG`) so the
  debug-vs-release intent is preserved on the new pipeline, or drop the option entirely (the
  reference project omits the whole `build` block). Never name a minifier that the bundler no
  longer ships.

## 10. External-Browser Verification Is the Wrong Tool
- **Pitfall:** trying to prove a Tauri window renders by launching headless Chrome/Edge against
  `dist/`. WebView2 is the rendering engine for this app, headless cold-start is slow enough to
  race tool timeouts, and `file://` cannot load the ES-module bundle at all (CORS/origin-null), so
  the check needs a hand-rolled static server just to be meaningful.
  **Solution:** verify window creation and rendering through Tauri itself — `npm run tauri dev`
  and the `[settings]` debug trace in the terminal. Automated gates stay at
  `tsc` / `vite build` / `cargo check` / `cargo build`; the visual confirmation is a `tauri dev`
  smoke test.
- **Formalised (2026-09-25):** this lesson is now a binding rule — **`MASTER_GUARDRAILS.md` Rule 6:
  Native Tauri Execution Only** (see also `.cline/rules/native-tauri-execution.md` and
  `.cline/rules/tauri-standards.md` Rule 6). It forbids searching for, referencing, or launching
  **any** external browser executable at any point in a session — not merely as a verification
  method — and binds all window creation, window management, IPC, and asset rendering exclusively
  to Tauri's built-in `WebviewWindow` API and the Rust backend, with multi-window surfaces spawned
  on demand at runtime rather than declared in `app.windows`.

## 11. Hand-authored CSS That Silently Nests (line-numbered appends inside an open block)
- **Pitfall:** growing a stylesheet with "insert at line N" edits while a declaration block is
  still open. A rule that reads `.ui-defrow__value {` with its declarations (and its `}`) displaced
  to the end of the section turns **every following rule into a nested rule**. The CSS still
  parses, the build still succeeds, `tsc` is unaffected, and the minifier faithfully emits
  `.ui-defrow__value .ui-btn{…}` — so buttons, inputs, badges, modals and toasts were only styled
  *inside* an About-pane definition row.
- **Why it hides:** every pattern-based check passes. A class-name sweep of the bundle still
  "finds" each `ui-*` class (that is how the previous session recorded "98 distinct `ui-*`
  selectors" — the count was inflated by mis-scoped selectors), `cargo check`/`tsc`/`vite build`
  are all green, and the page renders *something* rather than failing loudly.
- **Solution:**
  1. Never append CSS by computed line number. Append at the end of the file
     (`line_count + 1`) or, better, anchor an `old_text`/`new_text` replacement on a unique rule
     boundary so the edit cannot land inside a block.
  2. Validate structure after every stylesheet edit: braces balance, **no rule nested inside
     another rule**, no declaration outside a block, `@media` bodies contain only rules.
  3. Audit the **built** bundle for accidental descendant scoping. Every selector containing
     `" .ui-"` should be explainable (a genuine container → child relationship such as
     `.ui-toast-region .ui-toast`); a prefixed selector like `.ui-defrow__value .ui-btn{…}` or
     `.ui-toast-region .ui-badge{…}` is the signature of this bug.
  4. Treat a sudden stylesheet size *drop* after a cleanup as a clue that mis-scoped rules were
     being emitted before (here: 19.21 kB → 17.73 kB once the bogus prefixes were gone).
- **Detected:** 2026-09-25 while adding the switch variants — the bundle carried
  `.ui-defrow__value .ui-btn` and friends, and `ui.css` was found to hold three unclosed blocks
  (`.ui-defrow__value`, `.ui-toast-region`, `.ui-badge--success`), each swallowing the sections
  that followed it.

## 12. Packaged Static Sites (Docusaurus in a Tauri binary)
- **Pitfall `baseUrl` × `routeBasePath` doubling.** A docs site embedded under `/docs/` needs
  `baseUrl: '/docs/'` so its assets land in that namespace — but the docs plugin's `routeBasePath`
  *also* defaults to `'docs'`, so every route came out as `/docs/docs/user-help/…`. Nothing crashed:
  the build succeeded, the pages rendered, and only the broken-link gate (which was set to `'throw'`)
  caught it. **Fix:** `routeBasePath: '/'` so routes are `/docs/user-help/…` under the `/docs/`
  baseUrl.
- **Pitfall: opening `index.html` directly.** Loading `docs/index.html` in a Tauri window makes the
  pathname `/docs/index.html`, which matches no Docusaurus route — the window renders the site's own
  404 page. **Fix:** open `docs/` (trailing slash); Tauri's `get_asset` resolves the directory index
  while leaving the pathname at `/docs/`, and `trailingSlash: true` guarantees the
  `<route>/index.html` file exists for the fallback to find.
- **Pitfall: extension-less relative Markdown links.** `[x](./support/diagnostics)` is resolved
  against the *page URL*, not the file, so it produced
  `/docs/docs/user-help/getting-started/support/diagnostics/`. **Fix:** link with the extension
  (`./support/diagnostics.md`); Docusaurus then maps the file to its route. One more reason
  `onBrokenLinks: 'throw'` is the right setting — it converts a shipped 404 into a build failure.
- **Pitfall: a copied palette that quietly drifts.** The docs site keeps its own token sheet (a
  different bundler and base URL), so nothing enforces agreement. **Fix:**
  `scripts/check-token-parity.mjs`, wired into the docs build, compares declaration by declaration and
  fails on any difference — including extra or missing tokens.
- **Pitfall: assuming a docs toolchain install is quick.** `npm --prefix docs-site install` failed
  with `ECONNRESET` on the first attempt (1271 packages, ~47 minutes on retry with retry/timeout
  tuning). **Fix:** the build script installs on first use (so a fresh clone needs one command) and
  the failure mode is loud, but plan for a real wait rather than assuming a quick one.

## 13. "Free Port" Is Not a One-Address Question
- **Pitfall:** probing a free port on `127.0.0.1` only. While a dev server was serving
  `http://localhost:1420` (200 on `/docs/`), `Test-NetConnection 127.0.0.1 -Port 1420` reported **not
  listening** — because Vite's default host is `localhost`, which resolved to `::1`. A single-family
  probe therefore declares a port free that a new server cannot bind.
- **Fix:** check every loopback family (`127.0.0.1` **and** `::1`), and treat a family that cannot be
  bound at all (IPv6 disabled → `EADDRNOTAVAIL`/`EAFNOSUPPORT`) as *unsupported* rather than
  *occupied*, or a machine without IPv6 would report every port busy.
- **Related pitfall:** a bound-but-silent port and a free port are indistinguishable to a *connect*
  probe, which is why the allocator binds-and-releases (`EADDRINUSE` is the exact failure the dev
  server would hit) instead of connecting.
- **Why it hides:** the symptom is a port that "was free" yet fails to bind, or — worse — an
  application pointed at a port another process owns. Both look like a flaky machine rather than a
  logic error, which is why the rule now names the families explicitly.

## 14. Agent Skills: Silent Non-Loading
- **Pitfall: a frontmatter `name` that does not match the folder.** The Agent Skills format
  requires `name` to equal the parent folder name exactly. A mismatch does **not** error — the
  skill simply never loads, and the symptom is "the agent ignored my instructions", which reads
  like a model problem rather than a filename problem.
- **Pitfall: an unquoted `: ` inside `description`.** `description: Use when X: do Y` is parsed as
  a nested mapping by strict YAML parsers and fails, while lenient parsers accept it — so the same
  file works in one client and is invisible in another. Single-quote the whole value and double
  any inner apostrophe.
- **Pitfall: assuming that writing a skill makes it active.** A skill folder is **inert**: nothing
  reads it unless a context file names it. Perfectly good skill files can sit in a repository
  forever and never be consulted. **Fix:** an explicit activation table
  (`.cline/rules/agent-skills.md`) that is always in context, plus the rule that adding a skill is
  a two-file change — the folder *and* the table.
- **Pitfall: trusting an upstream repository's skill names over the requested path.** Upstream
  names its skill `decisions`; the required folder here was `decision-critic`. The spec couples the
  two, so the folder name (and therefore `name`) wins — rename the folder or the `name`, never
  leave them disagreeing.
- **Pitfall: treating `disable-model-invocation: true` as portable.** It is a client extension
  (Claude Code, VS Code/Copilot); Codex uses `agents/openai.yaml` instead. Copying a manual-only
  skill into a client that ignores the flag makes it *auto*-invocable — the opposite of the intent.
  Read the target client's documentation rather than assuming a frontmatter key travels.
- **Detected:** 2026-09-26 while adding the first skills to this template.

## 15. A 200 Is Not the Page You Asked For (Vite's SPA fallback under `/docs/`)
- **Pitfall:** `tauri dev` served the **dashboard** inside the Documentation window. The window
  asked the dev server for `/docs/user-help/`; Vite's public-directory middleware serves *files*,
  not directory indexes, so the request fell through to the SPA fallback, which rewrote it to `/`
  and answered with the application's own `index.html`. Status `200`, no console error, no log
  line — the docs window simply rendered a second copy of the app.
- **Why it hid for so long:** the earlier verification recorded "HTTP GET against the dev server
  returned **200** for `/docs/`… so the docs window resolves through the dev server too". A status
  code was taken as proof of content. Measured side by side on Vite 8.3.0, the same server returns
  1,722 bytes titled *Tauri Master Template* for `/docs/` and 12,036 bytes titled *Overview* for
  `/docs/index.html`: one of those is the application, the other is the site.
- **Why the packaged build was fine:** Tauri's `AppManager::get_asset` resolves `path` →
  `path.html` → `path/index.html` (`tauri-2.11.6/src/manager/mod.rs`), so only development had the
  gap — and a bug that exists in exactly one mode is the one that gets shipped unverified.
- **Fix:** `docsDevRoutes()` in `vite.config.ts` (serve-only) rewrites an extension-less
  `/docs/**` request to its `index.html` — or to `docs/404.html` when the bundle has no such
  route — before Vite's internal middlewares run. Only the request url changes, so the pathname
  Docusaurus's router reads stays `/docs/user-help/`.
- **General rule:** when a static bundle is embedded under a namespace, prove the served
  **document** (title/byte count), never the status code; and make the dev server resolve that
  namespace the way the packaged asset handler does.



## 16. Two Modules With One Basename
- **Pitfall:** shipping `src/vessel.ts` (the guarded IPC door) and `src/vessel.tsx` (the provider and
  hook) side by side.  TypeScript and Vite both resolve `./vessel` by trying `.ts` before `.tsx`, so
  every `import { VesselProvider } from "./vessel"` silently landed in the door file � which does not
  export it � and the provider was unreachable.  `tsc` reported it as `TS2305: has no exported
  member`, which reads like a forgotten export rather than a filename collision.
- **Fix:** one module per basename.  The door's only consumer was the provider, so they were folded
  into `src/vessel.tsx` (door + provider + hook + the headline helper) and the `.ts` sibling deleted.
- **Why it hides:** both files compile in isolation, the editor resolves the import to *a* real file,
  and the failure only appears where the missing name is used � three files away from the cause.
- **Detected:** 2026-12-07 while adding the vessel record.

## 17. GDAL `ogr2ogr` Traps in the ENC → PMTiles Pipeline

Three failures, each silent or misleading, hit while building
`scripts/chart-pipeline/convert-enc.mjs` (RoutePro tile sandbox, Phase 0):

- **Pitfall:** `ogr2ogr -append -select <fields>` is rejected outright —
  `ERROR 5: if -append is specified, -select cannot be used (use -fieldmap or -sql instead)`.
  **Fix:** the *first* contributing cell creates the layer with `-select` (fields + geometry), the
  later cells `-append` without it — in append mode fields are matched by name, so the other cells'
  ~40 S-57 attributes are ignored rather than added.
- **Pitfall:** the error's own suggestion (`-sql 'SELECT DRVAL1, DRVAL2, SCAMIN FROM DEPARE'`) drops
  the geometry column: the layer is written as `Geometry: None` and the PMTiles writer then fails
  with a bare **`ERROR 1: Invalid bounds`** — a message that names neither SQL nor geometry.
  (Both OGR SQL and the SQLite dialect behaved this way with an explicit field list.)
  **Fix:** no SQL pass at all; use the create-with-`-select` shape above.
- **Pitfall:** `ogr2ogr -f GPKG -nln layer2 tiles.gpkg cell.gpkg LAYER2` **deletes and recreates**
  `tiles.gpkg` unless `-update` is given — the second layer's create pass wiped the first layer's
  data and the run still exited 0, so the loss only showed up in the archive's layer list.
  **Fix:** `-update` on every call after the first (and *not* on the very first, where `-update`
  refuses because there is nothing to open yet).
- **Why it hides:** all three are shape-of-command issues, not data issues; the pipeline reported
  layer counts from the stage GeoPackage, so the only symptom of the third was a missing layer in
  `pmtiles show --metadata`.

## 18. An Unelevated Shell Cannot Install an MSI (winget blocks on UAC with no prompt)

- **Pitfall:** `winget install --id GISInternals.GDAL --silent --disable-interactivity` hung with an
  empty installer log for over two minutes and installed nothing: the package is a WiX **MSI**, the
  shell is not an administrator (`IsInRole(Administrator)` → `False`), and the elevation prompt was
  never visible to the session. A 30-second command timeout hid even the hang.
- **Fix:** use the same distribution's portable release zip
  (`release-1944-x64-gdal-3-12-1-mapserver-8-6-0.zip`) extracted under `.tools/gdal`, and let
  `scripts/chart-pipeline/tools.mjs` resolve GDAL from `PATH` **or** that directory and set
  `GDAL_DATA` / `GDAL_DRIVER_PATH` / `PROJ_LIB` from its layout (mirrors the distribution's
  `SDKShell.bat`; the apps sit in `bin/gdal/apps`, not `bin`).
- **Detected:** 2026-12-17, tile sandbox Phase 0.

## 19. MVT Layer Messages Put `features` Before the `keys`/`values` Tables

- **Pitfall:** decoding a Mapbox Vector Tile in a single pass over the layer message produced
  `{}` for every feature's properties. In the MVT protobuf, field 2 (`features`) precedes fields 3
  (`keys`) and 4 (`values`), so tags decoded inline index an empty table — and the tile still
  "decodes" with the right feature counts, which is what makes it look like the data has no
  attributes.
- **Fix:** collect `keys`, `values`, `extent`, `name` first, buffer the feature blobs, and decode
  the features in a second pass (`scripts/chart-pipeline/validate-archive.mjs`).
- **Detected:** 2026-12-17, tile sandbox Phase 1 (the sounding cross-check reported 0/0 samples
  while the tile reported 19 `soundg` features).

## 20. A UTF-8 BOM Makes a Hand-Restored `active.json` Unreadable With an Invisible Reason

- **Pitfall:** seeding `charts/active.json` from Windows PowerShell 5.1 (`Set-Content -Encoding utf8`,
  which writes a BOM) produced `active.json is not a valid pointer (expected value at line 1 column
  1)` and the app opened with **no** archive. The file looks perfectly valid in any editor, and the
  error names no cause.
- **Fix:** `chart_store::load_active` trims a leading `\u{feff}` before `serde_json::from_str`, and
  `a_pointer_with_a_utf8_bom_still_loads` covers it. The pointer is a file an operator may restore by
  hand, so a BOM is tolerated rather than diagnosed.
- **Detected:** 2026-12-17, tile sandbox Phase 3, while proving the tile path end to end.

## 21. A Dev CSP With `'unsafe-inline'` Hides a Production CSP That Breaks Another Window

- **Pitfall:** the packaged CSP shipped as `script-src 'self'`; the dev policy (`.dev/` overlay)
  carried `'unsafe-inline'` for the Vite React-refresh preamble. The embedded Docusaurus pages carry
  their own inline `<script>` (the `data-theme` initializer + the base-url banner — 2 in
  `dist/docs/index.html`, 1 in `404.html`), so the **docs window** only broke in a packaged build,
  and only visually (wrong theme) plus console CSP violations. Tauri 2 exposes one app-level CSP —
  there is no per-window policy to scope it to the app bundles.
- **Why it hides:** the dev policy is a different string from the shipped one, so the surface that
  breaks is invisible where the work happens, and a packaged smoke test that opens one window proves
  nothing about the others.
- **Fix:** `script-src 'self' 'unsafe-inline'` in `tauri.conf.json` with the measured reason written
  down (README §5 + `05-delegate-review.md` H1); `default-src 'self'`, `object-src 'none'`,
  `base-uri 'self'` and "no `http(s)` origin" unchanged. Rule of thumb: **whenever `devCsp` and `csp`
  differ, every window is a test target for the packaged policy.**
- **Detected:** 2026-12-17, `ocr delegate` review of the sandbox range.

## 22. GDAL's PMTiles Writer and Backdrop Tile Probes

Two silent surprises while building the Natural Earth backdrop (`scripts/chart-pipeline/build-backdrop.mjs`):

- **Pitfall: Antarctica breaks the Mercator reprojection.** `ne_110m_land.geojson` reaches the south
  pole (−90°), which EPSG:3857 cannot represent; reprojecting it directly leaves the tiler with
  out-of-domain coordinates. **Fix:** clip in WGS84 *before* the reprojection pass —
  `ogr2ogr … -clipsrc -180 -85.0511 180 85.0511` — matching what the projection can actually show.
- **Pitfall: the header's south bound is not −85.0511.** GDAL writes the clamped edge of its PMTiles
  header bounds as **−85** (not the Web Mercator constant), while the other three edges match the
  source extent to five decimals (`83.64513`). An equality check with a `1e-6` epsilon fails on a
  perfectly good archive. **Fix (measured, not guessed):** compare each edge with a **0.1°**
  tolerance against the Mercator-clamped source extent and state the measured pair in the gate output.
- **Pitfall: an "open ocean" probe tile can legitimately contain land.** Fiji is split across the
  antimeridian in Natural Earth, so a z2 tile touching `−180°` (and its z3 children) carries a
  genuine land sliver at lon −180…−179.8. A gate that calls that tile "ocean" fails on correct data.
  **Fix:** choose an ocean probe well away from ±180° (used: `lon −110°, lat −25°` at z3 → tile
  `3/1/4`, empty) and confirm interactively with `pmtiles tile` before encoding it in a test.
- **Environment note (not a repo defect):** a `tauri dev` session left running from a previous
  session watches `src-tauri/` and rebuilds on every edit, which holds Cargo's build-directory lock
  (`Blocking waiting for file lock on build directory`) and makes a separate `cargo check` look
  stuck. Check for a live `tauri.js dev` / `vite.js` process before blaming the toolchain.
- **Detected:** 2026-12-17, tile sandbox Phase 4.

## 23. Overlapping S-57 Cells Tiled Into One Archive Need Usage-Band Precedence

- **Pitfall:** `convert-enc.mjs` appended every supplied cell into the same layers. With a harbor
  cell (`US5CA1LC`, `DSID_INTU=5`) lying inside an approach cell (`US4CA1ER`, `DSID_INTU=4`), every
  shared feature was tiled twice — measured totals equalled the two cells' sum for every layer, and
  the harbor-footprint tiles carried 52 exact duplicate signatures (`lndare`, `uwtroc`, `depare`,
  `obstrn`, `lights` with conflicting `SCAMIN`). The archive still passed the original data gate,
  and the later-appended coarser approach cell was drawn over the harbor cell; translucent `depare`
  fills blended twice in the overlap rectangle.
- **Fix:** read each cell's usage band from its `DSID` layer (`DSID_INTU`) and clip lower-band cells
  with `ogr2ogr -clipsrc` to their extent minus every higher-band cell extent inside them; the gate
  now fails on duplicated signatures in the overlap footprint (and passed 15/15 after the rebuild).
- **Sub-trap (same phase):** a polygon-with-hole WKT is invalid when the hole shares an outer edge
  (the harbor extent's west edge equals the approach extent's west edge) — GDAL refused it with
  “clipsrc geometry is invalid”. Trace the axis-aligned difference into a valid ring instead.
- **Sub-trap (same phase):** the harbor cell holds two `LIGHTS` sector records at one position; the
  old four-field whitelist collapsed them to identical duplicate features. Keeping `SECTR1`/`SECTR2`
  in the whitelist keeps them distinct (and keeps the duplicate check strict rather than excluding
  `lights`).
- **Detected:** 2026-12-17, tile sandbox Phase 5 (multi-tile stitching verification).

## 24. A Running `tauri dev` App Blocks the Rust Gates (`os error 32`)

- **Pitfall:** `cargo check --all-targets` failed in the `tauri-master-template` build script with
  `The process cannot access the file because it is being used by another process. (os error 32)`
  right after `cargo:rerun-if-changed=resources\backdrop\land-110m.pmtiles`. A `tauri dev` session
  was live and its `cargo run` was compiling concurrently; the `tauri-build` script could not copy
  the resource the running app held.
- **Fix:** stop the whole dev tree before the Rust gates (`taskkill /PID <pid> /T /F` on the npm
  runner, or stop `tauri.js dev`, `vite`, `cargo run --no-default-features` and the app exe), then
  re-run `cargo check --all-targets` and `cargo test --lib`; run the `tauri:dev` smoke afterwards
  and stop it again. `cargo check` then finished with exit 0 and zero warnings.
- **Related:** §22 (a live dev session holds Cargo's build-directory lock) — the same environmental
  class with a different symptom (`os error 32` in a build script instead of the "blocking waiting
  for file lock" message). Also note: a live Vite HMR session can report a transient
  `ReferenceError` for a symbol whose import edit has not landed yet — the next reload recovers;
  judge the smoke by the controlled fresh session, not the mid-edit log tail.
- **Detected:** 2026-12-18, tile sandbox Phase 8.

## 25. React StrictMode + MapLibre: Double Init Is Dev-Only; setStyle Mid-Load Warns

- **Symptom:** `tauri:dev` logged `protocol routepro-tile:// registered` and `MapLibre map created` twice, and DevTools showed `Unable to perform style diff: Style is not done loading.. Rebuilding the style from scratch.`
- **Root cause 1 (intentional):** `src/main.tsx` mounts the app inside `<React.StrictMode>`; React 19 double-invokes mount effects in development (setup → cleanup → setup). The first map is removed (`map.remove()` in cleanup) and a second is created, so the lifecycle log appears twice in dev only. The protocol registration also logged twice because it ran unconditionally on every setup.
- **Root cause 2 (defect):** the style effect called `map.setStyle(...)` on its first run with the empty style the map had just been created with, and again as soon as `get_chart_status` resolved — often before the previous style had finished loading. MapLibre warns and rebuilds from scratch when `setStyle` lands mid-load.
- **Fix:** `registerChartProtocol` is idempotent and logs once per page load; the map-creation effect records the creation style in `appliedRef` so the style effect skips a redundant empty rebuild (including StrictMode's second mount); a real rebuild waits for `style.load` when `!map.isStyleLoaded()` and removes the listener if the effect re-runs. `map.setStyle(style, { diff: false })` is used on purpose: an inline diff succeeds once the old style is loaded but MapLibre does **not** emit `style.load` for it (`Map._updateDiff` -> `Style.setState`), so the symbol pack would wait forever; forcing the full `_updateStyle` path fires `style.load` (measured from `maplibre-gl.mjs` and the native smoke: 52 symbol images registered again). Root cause recorded in a comment at the map effect.
- **Detected:** 2026-12-19, chart-catalog follow-up.

## 26. A Per-Cell NOAA Coverage Defect Must Not Abort the Catalog Import

- **Pitfall:** the live `ENCProdCat.xml` contains cells whose `<cov>` vertices fall outside the world (first seen: `US1GLBCR`). Treating every Active cell's coverage as structural validation made the whole catalog refresh fail with `cell US1GLBCR has coverage outside the world` — one bad NOAA record blocked all 7,000+ cells.
- **Fix:** `chart_source_noaa.rs` treats missing, non-finite, empty or out-of-world coverage (and non-finite vertices) as a **per-cell skip**: the cell is counted in `skipped_no_coverage` and logged (`chart: NOAA cell <name> skipped — …`). Structural XML, header, name/URL/host and duplicate-cell errors stay all-or-nothing. A catalog with zero usable Active cells still refuses with a named reason.
- **Verified:** unit test with an out-of-range cell beside a valid cell (and a missing-`<cov>` cell beside a valid cell) → 1 entry, `skipped_no_coverage == 1`; `cargo test --lib` 176 passed / 0 failed / 2 ignored.
- **Detected:** 2026-12-19, live Check NOAA ENC catalog click-through.

## 27. Combobox Listbox Used the Translucent Modal Scrim as Its Surface

- **Pitfall:** `.ui-combobox__list` set `background: var(--surface-overlay)` — the token for the modal backdrop scrim (`rgba(…, 0.72)`), not a panel surface — so underlying controls bled through the dropdown. Its `z-index: 200` also sat in a plain container without lifting the focused field above siblings.
- **Fix:** the listbox now uses `--surface-raised` (opaque in Day/light and Dusk/Night/dark) with `z-index: 600`, and `.ui-combobox:focus-within` lifts the open field to `z-index: 500`. `check:catalog` asserts the solid token and rejects `--surface-overlay` in that block.
- **Related close bug:** committing an option on `mousedown` unmounted the list, and the trailing `click` could land on the input and re-open it. `suppressOpenRef` blocks that one follow-up open, and the next frame refocuses/selects the field.
- **Detected:** 2026-12-19, UI polish pass.

## 28. NOAA Bundle Root Carries More Than One Text File

- **Pitfall:** allowing only `ENC_ROOT/README.TXT` by exact filename broke the next real bundle (`US4LA1GK`) on `ENC_ROOT/USERAGREEMENT.TXT`; NOAA ships several root text files beside the cell folder.
- **Fix:** `extract_bundle` skips any regular `.txt` file at exact depth 2 under `ENC_ROOT/` (`ENC_ROOT/<filename>.txt`, case-insensitive extension) without extracting it; traversal/backslash/symlink/directory checks still apply and everything else is refused. Cell artifacts stay strictly inside `ENC_ROOT/<CELL>/` and `<CELL>.000` is still required.
- **Detected:** 2026-12-19, live NOAA bundle download for `US4LA1GK`.

## 30. An Argv Shell-Token Check Must Compare Whole Arguments, Not Substrings

- **Pitfall:** the conversion-argv unit test asserted `!arg.contains("/c")`; the script path
  `scripts/chart-pipeline/convert-enc.mjs` contains the substring `/c` (`scripts` + `/chart…`), so
  the guard failed on the very value it was protecting.
- **Fix:** the test checks whole-value shell switches (`eq_ignore_ascii_case("/c")`) and only
  substring-matches unambiguous tokens (`cmd.exe`, `powershell`, `&&`, `|`); the gate regex for
  `chart_convert.rs` matches `Command::new("cmd"|"powershell"|"sh"|"bash")`, `"/C"` and `-Command`
  case-sensitively for the same reason.
- **Related:** the receipt-gate test tampered the converted archive with different-length bytes,
  so the size check fired before the checksum check; the tamper now keeps the stated length so
  the SHA-256 comparison is the branch under test.
- **Detected:** 2026-12-19, `cargo test --lib` after wiring the conversion commands.

## 29. NOAA Bundle Root Also Carries the Exchange-Set CATALOG.031

- **Pitfall:** the depth-2 skip rule covered only `.txt` files; the next real bundle (`US4LA1GK`) failed on `ENC_ROOT/CATALOG.031` (the S-57 exchange-set catalog at the bundle root, distinct from the cell's own `ENC_ROOT/<CELL>/CATALOG.031`).
- **Fix:** `extract_bundle` skips regular depth-2 `ENC_ROOT/` files that are either `.txt` (case-insensitive) or `CATALOG.031` (case-insensitive), without extracting; cell `ENC_ROOT/<CELL>/CATALOG.031` is still extracted, and traversal, backslashes, symlinks, directories, depth-1 files and nested foreign roots stay refused.
- **Detected:** 2026-12-19, live NOAA bundle download for `US4LA1GK`.

## 31. A Second MapLibre Source Is Not Served Just Because It Is in the Style (and a Pre-Baked z0 Tile Is the Whole Cell)

Two measured root causes behind the 2026-12-22 report ("opening sector-ring explosion around
z0.6" + "2-tier MLT underlay not filling the viewport edges at z7.5"):

- **Pitfall (underlay invisible):** the plan, the `mlt-backdrop` source and its `mlt-backdrop-*`
  layers were all built correctly (the log even printed `MLT backdrop underlay 04438b57ad0bcfe2
  beneath 294b7ac8e0b71578`), yet no underlay tile ever rendered — `chart_api::routed_tile`
  served only the ACTIVE archive and the app-owned land backdrop, so every request naming the
  underlay's archive id was answered as a "tile in flight during the swap" (empty) and logged once
  as stale. **Fix:** the router now answers an INSTALLED archive by its id
  (`ChartStore::installed_tile` → `InstalledLookup::{Found,Empty,NotInstalled}`, `RoutedTile::
  Underlay`), reading through the bounded reader LRU (active promoted first, so an underlay read
  never evicts the foreground reader); an inventory row is the only thing that answers
  (`NotInstalled` = no row → the stale-swap branch; `Empty` = row present but the file vanished or
  the zoom is out of range, recorded at `debug` — never a per-tile `warn`, and `status()` keeps the
  one missing-file warning), and a zoom outside the archive's own range still answers empty rather
  than an error.
  The pre-existing "stale id" test was updated: an installed-but-inactive archive now answers its
  own tiles; a non-installed id is still the empty stale answer.
- **Pitfall (opening explosion):** the Gulf of America MLT cell (US2GOACC) has header
  `min_zoom 0`, `max_zoom 9`, `center_zoom 0` and a **z0 tile containing the whole cell** (20 KB of
  uncompressed features); `applyDisplayPlan` framed an explicit activation at
  `max(header min_zoom, center_zoom)` = z0, and only the two LABEL layers carried a zoom floor —
  `mlt-areas` / `mlt-lines` / `mlt-point-symbols` / `mlt-soundings` drew all ~16k point symbols and
  every line/sector at constant pixel size inside a few hundred pixels, repeated across world
  copies. **Fix:** an explicit activation now opens at the active coverage row's EFFECTIVE band
  floor (`ChartCoverage.min_zoom` — general 7, coastal 9, approach 11, harbour 13), the MLT detail
  floor (`mltDetailMinZoom`) is carried as `minzoom` on EVERY MLT layer, and the map is created
  with `renderWorldCopies: false`. The MVT (converted NOAA) charts already had this gate from
  their source `min_zoom = 9`.
- **Why it hid:** the underlay log line reported the SELECTION, not the tile delivery, and a
  single-line `a tile request named archive … while … is active` was easy to read as the swap
  noise it always was. The new trace (`[chart] MLT backdrop trace — active … view … → …;
  candidates: <id>[floor z9 > view z7.5], …`) plus `[chart] underlay archive <id> served its first
  tile over IPC` make both halves observable.
- **Detected:** 2026-12-22, operator report + `tauri-master-template.log` tail (the stale-id line
  named the underlay archive id) + `pmtiles show` on the installed cell.

## 32. A Behaviour Change Leaves the Prose That Described the Old Behaviour Behind

- **What happened:** after `depthLabelExpression` moved to whole floored units (canvas soundings
  never round, `round_soundings` reaches only the readouts), four comments still promised the old
  behaviour — the `chartPreset.ts` header ("whole-unit rounding", "rounded when asked"), the
  `ChartPreset.sounding` doc, the `mlt-soundings-label` comment ("rounded whole when `round` is on")
  and the S-57 `depcnt-label` / `soundg-label` "unit and rounding" notes.  A reader trusting the
  layer comment would believe the canvas honoured the rounding toggle.
- **Fix:** a review pass grepped the changed vocabulary (`rounding`, `rounded when`, `rounded
  whole`) across `src/` and rewrote each hit to the floored reality, and said which half still uses
  the flag.  An import-list insertion also had to be moved to the top of the `chartPreset` import
  block so `chartMltStyle.ts` matched `chartStyle.ts`.
- **Why it hid:** the gates assert behaviour (expressions, rendered paint, printed numbers), so
  every one of them was green while the comments lied.  Doc drift is only caught by reading the
  diff of the neighbours of a changed function — not by `tsc`, `check:view` or the build.
- **Detected:** 2026-12-25, pre-commit review of the polish-pass diff.
