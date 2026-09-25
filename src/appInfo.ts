/**
 * Application identity — the single front-end source of truth for the "who am I"
 * strings (Rule 7: a view never hardcodes a product name, version or identifier).
 *
 * Everything below is read from **build configuration**, never typed by hand:
 *   • `package.json`                 — the npm package name and the declared
 *                                      dependency lines that make up the UI stack
 *   • `../src-tauri/tauri.conf.json` — product name, version, bundle identifier
 *                                      and the native window title
 *
 * `tauri.conf.json` is authoritative for the *shipped* application: it is what
 * Tauri compiles into the bundle metadata and where the native window title
 * comes from, so its version/identifier win over the package's own values if the
 * two ever drift. The npm package name is kept separately because it is the
 * front-end reference, not the product name.
 *
 * Deliberately build-time. The About pane must render identically in the native
 * webview, in the runtime-spawned Settings window, and in a bridge-less preview,
 * so this module issues no IPC — reading the same values at runtime would mean
 * calling `plugin:app|name` / `|version` through the guarded bridge, i.e. a new
 * capability surface for a label (see `memory-bank/decisionLog.md`).
 *
 * Trade-off, recorded: importing `tauri.conf.json` inlines that configuration
 * into the front-end bundle, so it must never hold a secret. It currently
 * contains only build paths, the window geometry and the bundle identity.
 */
import packageJson from "../package.json";
import tauriConf from "../src-tauri/tauri.conf.json";

/** Drops an npm range operator for display: `^19.1.0` → `19.1.0`, `~6.0.3` → `6.0.3`. */
function declaredVersion(versionRange: string): string {
  return versionRange.replace(/^[^\d]*/, "");
}

/**
 * Native window title from `app.windows` — the human-readable product name, and
 * the same string the OS shows on the taskbar. Falls back to `productName` if the
 * config ever lists no windows (which would also mean the app cannot start).
 */
function configuredDisplayName(): string {
  const windows = tauriConf.app.windows;
  const windowTitle = windows.length > 0 ? windows[0].title : "";
  return windowTitle || tauriConf.productName;
}

export interface AppInfo {
  /** Human-readable product name (native window title / `productName`). */
  displayName: string;
  /** npm package name (`package.json`). */
  packageName: string;
  /** Shipped version (`tauri.conf.json`, falling back to `package.json`). */
  version: string;
  /**
   * Bundle identifier — also what keys the app-data directory that holds
   * `settings.json`, so it explains where this app's state lives.
   */
  identifier: string;
  /** Declared UI stack, straight from the dependency lines in `package.json`. */
  shell: string;
}

export const APP_INFO: AppInfo = {
  displayName: configuredDisplayName(),
  packageName: packageJson.name,
  version: tauriConf.version || packageJson.version,
  identifier: tauriConf.identifier,
  shell: [
    `Tauri ${declaredVersion(packageJson.dependencies["@tauri-apps/api"])}`,
    `React ${declaredVersion(packageJson.dependencies.react)}`,
    `TypeScript ${declaredVersion(packageJson.devDependencies.typescript)}`,
  ].join(" · "),
};

export default APP_INFO;
