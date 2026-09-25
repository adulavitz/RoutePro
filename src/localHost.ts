/**
 * localHost.ts — which origin this window is actually running on (Rule 9).
 *
 * The answer comes from Rust, which reads the *live* webview URL rather than a
 * configuration value, so it is evidence rather than a restatement: in a development
 * build this is how the dynamically allocated dev port (`scripts/tauri-dev.mjs` →
 * `build.devUrl`) can be seen to be the port the application actually reached.
 *
 * Nothing here binds a port.  A future auxiliary server must allocate one in Rust by
 * binding `("127.0.0.1", 0)` and hand it to the window builder (Rule 9); the template
 * itself needs no listening socket, because the embedded documentation is served by
 * Tauri's asset protocol.
 */
import { isTauriRuntime, safeInvokeDetailed } from "./ipc";
import { logError } from "./logging";

/** Mirror of `RuntimeOrigin` in `src-tauri/src/local_host.rs`. */
export interface RuntimeOrigin {
  /** Scheme + host + port the window loaded from, e.g. `http://localhost:1421`. */
  origin: string;
  /** The full loaded URL. */
  url: string;
  /** How the front end is being served. */
  kind: "dev-server" | "asset-protocol";
  /** Port in use, when the origin has one. */
  port: number | null;
  /** `build.devUrl` from configuration, for comparison with `origin`. */
  configured_dev_url: string | null;
  /** Dev server only: is something still listening on that port? */
  listening: boolean | null;
}

/** Reads the runtime origin; resolves `null` when the backend cannot answer. */
export async function loadRuntimeOrigin(): Promise<RuntimeOrigin | null> {
  if (!isTauriRuntime()) return null;
  const { value, failure } = await safeInvokeDetailed<RuntimeOrigin | null>(
    "get_runtime_origin",
    {},
    null,
  );
  if (failure) {
    logError(`[runtime] the runtime origin could not be read: ${failure}`);
    return null;
  }
  return value;
}

/**
 * One honest line describing where the front end is running from.
 *
 * A mismatched or dead dev port is called out in words, because that combination is
 * exactly the "window never loads" signature — and a reader of the Help pane is the
 * person trying to explain that failure.
 */
export function describeRuntimeOrigin(info: RuntimeOrigin | null): string {
  if (!info) return "unavailable";
  if (info.kind === "asset-protocol") {
    return `Packaged build — ${info.origin} (embedded assets, offline)`;
  }

  const parts = [`Development server — ${info.origin}`];
  parts.push(info.listening === false ? "nothing is listening on that port" : "listening");
  if (info.port !== null && info.configured_dev_url) {
    const configuredPort = Number.parseInt(
      info.configured_dev_url.replace(/^[^:]+:\/\/[^/:]+:?/, "").replace(/\D.*$/, ""),
      10,
    );
    if (Number.isInteger(configuredPort) && configuredPort !== info.port) {
      parts.push(`configured dev URL is ${info.configured_dev_url}`);
    }
  }
  return parts.join(" · ");
}
