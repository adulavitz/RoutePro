/**
 * About pane — the application's identity beside its build & storage detail.
 *
 * One of the panes under `src/components/settings/`, reached through the section barrel.
 */

import type { ReactNode } from "react";

import { APP_INFO } from "../../appInfo";
import offshoreVessels from "../../assets/offshore-vessels.jpeg";
import { formatFullEpochSecs, relativeTime } from "../../format";
import type { AppSettings } from "../../types";
import { Card, CardHeader } from "../ui";
import { DefRow } from "./parts";

/**
 * The top band is the split layout: ≈25% of the window's height, two equal columns. The left
 * column carries the dynamic `About <name>` heading, a one-line build/storage summary and the
 * version metadata; the right column carries `src/assets/offshore-vessels.jpeg`, imported
 * through Vite so the URL is fingerprinted and emitted **relative** for the packaged asset
 * protocol. Everything below the band is the build & storage detail, so the pane answers both
 * "what is this" and "where does it keep its state".
 *
 * Every identity string comes from `src/appInfo.ts` (build configuration) — this file holds no
 * product name, version or identifier literal, so the pane cannot drift from the shipped build.
 */
export function AboutPane({ settings }: { settings: AppSettings }) {
  // Version metadata — straight from configuration/package references.
  const versionRows: Array<[string, ReactNode]> = [
    ["Version", APP_INFO.version],
    ["Package", APP_INFO.packageName],
    ["Bundle ID", APP_INFO.identifier],
  ];

  const detailRows: Array<[string, ReactNode]> = [
    ["Shell", APP_INFO.shell],
    ["Persistence", "Rust-owned settings.json"],
    ["Settings file", "<app data dir>/settings.json"],
    ["Runtime", "Native webview — WebView2 on Windows, WebKit on macOS/Linux"],
    [
      "Last saved",
      settings.updated_epoch_secs > 0
        ? `${relativeTime(settings.updated_epoch_secs)} · ${formatFullEpochSecs(
            settings.updated_epoch_secs,
          )}`
        : "no save yet",
    ],
  ];

  return (
    <>
      {/* Top band: ≈25% of the window height, identity left / visual right. */}
      <div className="about__split">
        <div className="about__detail">
          <CardHeader
            title={`About ${APP_INFO.displayName}`}
            subtitle="Native Tauri build — the webview renders, the Rust backend owns every file and preference."
          />
          <div className="ui-stack ui-stack--tight">
            {versionRows.map(([label, value]) => (
              <DefRow key={label} label={label} value={value} />
            ))}
          </div>
        </div>
        <div className="about__visual">
          <img
            className="about__image"
            src={offshoreVessels}
            alt="Offshore support vessels under way at sea."
            decoding="async"
          />
        </div>
      </div>

      <Card variant="sunken" padding="md">
        <span className="ui-label">Build & storage</span>
        <div className="ui-stack ui-stack--tight about__rows">
          {detailRows.map(([label, value]) => (
            <DefRow key={label} label={label} value={value} />
          ))}
        </div>
      </Card>

      <p className="ui-hint">
        The name, version and bundle identifier above are read at build time from{" "}
        <code>tauri.conf.json</code> and <code>package.json</code> — the same fields the native
        window and the installer use, so this pane cannot drift from the shipped build.
      </p>
    </>
  );
}
