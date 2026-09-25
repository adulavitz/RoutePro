---
sidebar_position: 2
title: Dynamic port binding
description: No hardcoded ports — how the dev server, the dev URL and any future auxiliary server agree on one.
---

# Dynamic port binding

A hardcoded port is duplicated knowledge, and duplicated knowledge drifts. In this
project a port literal used to appear in three places at once:
`vite.config.ts` (`server.port: 1420`, `strictPort: true`), `server.hmr.port: 1421`
and `tauri.conf.json` (`build.devUrl`). The failure mode when the first is occupied
was not a clean error — Vite moved to the next port, Tauri kept waiting on 1420,
and the operator saw a window that never loaded.

## The rule

**Nothing in this repository may contain a port literal that is load-bearing at
runtime.** A port is allocated once, by the component that needs it, and injected
into every other party.

## Development: one owner, injected into both sides

| Step | Who | What |
| --- | --- | --- |
| 1 | `scripts/dev-port.mjs` | `findFreePort(1420)`: probe `1420…1429`, then take an OS-assigned ephemeral port (`listen(0)`). |
| 2 | `scripts/tauri-dev.mjs` | Sets `TMT_DEV_PORT`, then spawns `tauri dev --config '{"build":{"devUrl":"http://localhost:<port>"}}'`. |
| 3 | `vite.config.ts` | Reads `TMT_DEV_PORT` and binds exactly that port. |
| 4 | Tauri's `beforeDevCommand` | Inherits the environment, so `npm run dev` sees the same port. |

`npm run tauri:dev` is therefore the collision-proof way to start the native app:
it can be launched while another instance is already running, and it will take the
next free port instead of fighting for 1420.

`strictPort` follows the ownership: **true** when the launcher supplied a port that
was proven free a moment earlier (a bind failure is then a real race, and a loud
failure beats a silent hang), **false** for a bare `npm run dev`, where Vite is free
to auto-increment because no second party is waiting on a specific port.

## Proof in the running app

`get_runtime_origin` (`src-tauri/src/local_host.rs`) reports the origin the process
is actually running on — the dev URL and its port in a development build, the asset
protocol in a packaged one. It is printed in Settings → **Help**, so the allocated
port is visible to the operator rather than only to the terminal.

In a development build the backend also probes that port once at start-up (a plain
`TcpStream::connect_timeout`, no HTTP client) and records the outcome:

```
INFO  dev server reachable at 127.0.0.1:1421
WARN  nothing is listening on 127.0.0.1:1420 — the window will not load
```

That line is what turns today's silent white window into a diagnosable one: it names
the port the runtime expected and says whether anything answered.

## Any future auxiliary server

The documentation window does **not** need a server — it is served by Tauri's asset
protocol, which is why it works with no network at all. If a future feature does
need a loopback server (a file preview, a local report viewer), it must follow the
same discipline:

```rust
// Bind to port 0 and let the OS assign an ephemeral port that is free right now.
let listener = std::net::TcpListener::bind(("127.0.0.1", 0))?;
let port = listener.local_addr()?.port();
// Hand `port` to the window URL you build — never to a literal in the config.
```

Binding `0` is the operating system's own allocator: it cannot collide with
anything already listening, including another copy of this application. The port is
then passed to the `WebviewWindowBuilder` that will display it, exactly as the dev
port above is passed to `devUrl`.

:::warning Do not add a fixed port fallback
A "just in case" default port reintroduces the whole class of bug the rule exists to
remove. Allocate, inject, and let the value die with the process.
:::
