/**
 * Shared front-end types — a hand-kept mirror of `src-tauri/src/settings.rs`.
 *
 * `DEFAULT_SETTINGS` must stay identical to `AppSettings::default()` in Rust so the offline
 * preview (bridge absent) renders exactly what a first-run native backend would.
 */

export type Theme = "dark" | "light";

/** Every field the Settings window can change; timestamps are i64 epoch seconds (Rule 3). */
export interface AppSettings {
  theme: Theme;
  alerts_enabled: boolean;
  alert_provider_switch: boolean;
  alert_link_loss: boolean;
  alert_link_restore: boolean;
  tray_enabled: boolean;
  close_to_tray: boolean;
  start_minimized: boolean;
  launch_on_startup: boolean;
  /** Epoch seconds of the last successful save (Rule 3). */
  updated_epoch_secs: number;
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: "dark",
  alerts_enabled: true,
  alert_provider_switch: true,
  alert_link_loss: true,
  alert_link_restore: false,
  tray_enabled: true,
  close_to_tray: false,
  start_minimized: false,
  launch_on_startup: true,
  updated_epoch_secs: 0,
};

/**
 * Outcome of one guarded user action — a disk operation, a window request, a
 * support action.
 *
 * Shared rather than redeclared per module: every one of these can fail for a
 * reason the operator has to be told (`reason`), and none of them may report a
 * success it did not observe.  A caller renders `reason`, it never guesses one.
 */
export interface Attempt {
  ok: boolean;
  /** Why it did not complete.  Rendered to the operator; never a silent no-op. */
  reason?: string;
}

/**
 * A QR symbol the front end draws: a square view box and one SVG path covering every dark module.
 *
 * The geometry is composed in Rust (`src-tauri/src/qr.rs`, mirrored by `QrRender` there), so what is
 * drawn and what was encoded cannot disagree — a view never does coordinate arithmetic.
 */
export interface QrRender {
  /** Modules per side — the SVG `viewBox` is `0 0 size size`. */
  size: number;
  /** SVG path data; every dark module is a 1x1 rectangle merged into horizontal runs. */
  path: string;
}
