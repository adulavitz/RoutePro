# Rule: Dynamic Port Binding (No Hardcoded Ports)

## The Mandate
A port is **allocated once, by the component that needs it, and injected into every
other party**. No file in this repository may contain a port literal that is
load-bearing at runtime, and no window may be built from a hardcoded origin. A
"harmless default" port is a defect: it is duplicated knowledge, and duplicated
knowledge drifts into exactly the failure this rule exists to prevent.

## 1. What the rule replaced
Three literals used to describe one decision:

| Where | Literal | Consequence when it was wrong |
| --- | --- | --- |
| `vite.config.ts` | `server.port: 1420`, `strictPort: true` | A lingering dev server made `npm run dev` die on start-up |
| `vite.config.ts` | `server.hmr.port: 1421` | A second, separately collidable bind |
| `tauri.conf.json` | `build.devUrl: http://localhost:1420` | Tauri waited on a port Vite had silently left — a window that never paints |

The worst of those is the third: the two sides disagreed *silently*, and a hang was
mistaken for a slow build.

## 2. Development: single-owner allocation

```
scripts/dev-port.mjs        findFreePort(1420) → 1420…1429, then an OS-assigned port (listen(0))
        │
        ├─ scripts/tauri-dev.mjs   sets TMT_DEV_PORT, writes the `build.devUrl` overlay
        │        │
        │        ├─ `tauri dev --config .dev/tauri-dev-config.json`  → runtime pointed at the port
        │        └─ `npm run dev` (beforeDevCommand, inherits the env) → vite.config.ts binds it
        │
        └─ vite.config.ts          reads TMT_DEV_PORT (or probes for a free port itself)
```

`npm run tauri:dev` is the collision-proof entry point: it may be started while
another instance is already running, and it takes the next free port instead of
fighting for 1420. `tauri.conf.json` keeps `1420` purely as the default for a plain
`tauri dev`, which is why the launcher overrides it rather than editing it.

## 3. The strictness contract
`strictPort` follows ownership, and the reason is that the two failure modes are not
equally bad:

- **Launcher-supplied port → `strictPort: true`.** The port was proven free a moment
  earlier, so a bind failure is a genuine race. Failing loudly beats Vite moving on:
  a moved port means Tauri is still waiting on the old one, which presents as a hang
  rather than an error.
- **Bare `npm run dev` → `strictPort: false`.** No second party is waiting on a
  specific port, so an occupied 1420 must never hard-crash a dev session. Vite
  auto-increments and the developer gets a working server.

## 4. Proof in the running application
- `get_runtime_origin` (`src-tauri/src/local_host.rs`) reports the origin the calling
  window is *actually* loaded from — read from the live webview URL, not from
  configuration — plus whether that port is still answering. It is shown in
  Settings → Help, so the allocated port is visible to an operator, not only to a
  terminal.
- The backend probes the configured dev URL once at start-up in a development build
  and records the outcome: `dev server reachable at 127.0.0.1:1421` or `nothing is
  listening on 127.0.0.1:1420 — the window will not load`. That line is the
  difference between a diagnosable fault and a white window.

## 5. Windows are port-agnostic
Every window is opened with a **relative** URL:

```rust
WebviewWindowBuilder::new(&app, SETTINGS_WINDOW, WebviewUrl::App("index.html?view=settings".into()))
WebviewWindowBuilder::new(&app, DOCS_WINDOW, WebviewUrl::App("docs/".into()))
```

Tauri resolves an `App` URL against the current runtime's base — the dev server in
development, the asset protocol (`tauri://localhost`) when packaged. A port in a
window builder would be wrong in dev (the port is allocated) and meaningless in a
packaged build (no server exists).

## 6. Auxiliary servers (none today)
This template ships **no** listening socket: the embedded documentation is served by
Tauri's asset protocol, which is why it works offline. If a feature ever needs a
loopback server (a file preview, a local report viewer), it must allocate its port
the same way:

```rust
// Bind port 0 and let the OS assign an ephemeral port that is free right now.
let listener = std::net::TcpListener::bind(("127.0.0.1", 0))?;
let port = listener.local_addr()?.port();   // → hand this to the WebviewWindowBuilder
```

Never add a "just in case" fixed port: it reintroduces the whole class of bug.

## 7. Probe every loopback family (measured, not theoretical)
`localhost` is not an address. On Windows it routinely resolves to `::1`, so a probe
that only tests `127.0.0.1` reports a port as free while a server is serving it.
This was observed in this repository: `http://localhost:1420` answered `200` while
`127.0.0.1:1420` refused the connection. Port checks in `scripts/dev-port.mjs`
therefore test `127.0.0.1` **and** `::1`, and treat a family that cannot be bound at
all (IPv6 disabled) as *unsupported* rather than *occupied*.

## Enforcement Checklist (pre-flight for anything that binds or reaches a port)
- [ ] No `1420`, `1421` or any other port literal that is load-bearing at runtime.
      The only allowed occurrences are `tauri.conf.json`'s `devUrl` default and the
      preferred-port constant in `scripts/dev-port.mjs`.
- [ ] Any new listener binds `("127.0.0.1", 0)` and receives its port from the
      allocator — never from configuration.
- [ ] The allocated port is injected into every consumer (Vite via `TMT_DEV_PORT`,
      Tauri via the merged `build.devUrl`), not assumed by it.
- [ ] Window builders use relative `WebviewUrl::App` paths only.
- [ ] Free-port checks cover `127.0.0.1` and `::1`.
- [ ] Verification: `npx tsc --noEmit`, `npm run build`, `cargo check`, and an actual
      `npm run tauri:dev` alongside a second instance.

## Related Records
- `MASTER_GUARDRAILS.md` Rule 9 (canonical statement).
- `.cline/rules/tauri-standards.md` Rule 9 (condensed standards form).
- `.cline/rules/native-tauri-execution.md` (Rule 6 — the native runtime these ports serve).
- `.cline/rules/diagnostic-logging.md` (Rule 8 — why the dev-port probe is recorded).
- `memory-bank/mistakes.md` §13 (the loopback-family trap).
- `memory-bank/decisionLog.md` — `[2026-09-25] Dynamic Port Binding (Rule 9)`.
