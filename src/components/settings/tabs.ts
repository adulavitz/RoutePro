/**
 * The Settings section vocabulary — one list, several consumers.
 *
 * `scripts/check-settings-parity.mjs` parses this file and `src-tauri/src/settings_window.rs`, then
 * compares both with what `src/SettingsWindow.tsx` actually renders: the rail, the deep-link
 * validator and the Rust normaliser cannot drift apart, because a disagreement fails the build.
 * Keep the declaration shape (`const TABS: SettingsTab[] = [...]`) as it is — the gate matches on
 * it, and it is the one file the gate reads for the TS side.
 */

/**
 * Sections mirrored by `TABS` in `src-tauri/src/settings_window.rs` — a deep-link target that is
 * not in this list is normalized to "appearance" on the Rust side before it reaches the UI.
 */
export type SettingsTab =
  | "appearance"
  | "alerts"
  | "vessel"
  | "tools"
  | "tray"
  | "support"
  | "about";

/** Ordered exactly like the Rust `TABS` constant so the rail never disagrees with validation. */
export const TABS: SettingsTab[] = [
  "appearance",
  "alerts",
  "vessel",
  "tools",
  "tray",
  "support",
  "about",
];

/**
 * A named group of rail entries.
 *
 * The rail is GROUPED rather than reordered: what a user decides every day (how the application
 * looks, what it is allowed to sound like) sits above a catch-all "Setup" group, and the two
 * read-only surfaces — support and identity — sit apart at the end.  The order inside each group is
 * the `TABS` order, so the two can never disagree about what exists.
 */
export interface TabGroup {
  /** `null` for the ungrouped leading section — the group heading is then not rendered. */
  label: string | null;
  tabs: readonly SettingsTab[];
}

/** The rail's geometry — every section in `TABS` exactly once. */
export const TAB_GROUPS: readonly TabGroup[] = [
  { label: null, tabs: ["appearance", "alerts"] },
  { label: "Setup", tabs: ["vessel", "tools", "tray"] },
  { label: "Support", tabs: ["support", "about"] },
];

/**
 * Section the window lands on when nothing else is asked for — mirrors `DEFAULT_TAB` in
 * `src-tauri/src/settings_window.rs`.
 *
 * The single TS source for it: both the deep-link fallback and `SettingsWindow`'s initial state
 * read this, so the two cannot drift from each other or from Rust (the parity gate compares it).
 */
export const DEFAULT_TAB: SettingsTab = "appearance";

/**
 * Rail label per section.  Typed as `Record<SettingsTab, string>` rather than a lookup, so a
 * section added without a label is a compile error instead of a blank rail entry.
 */
export const TAB_LABELS: Record<SettingsTab, string> = {
  appearance: "Appearance",
  alerts: "Alerts",
  vessel: "Vessel",
  tools: "Tools",
  tray: "Tray & Startup",
  support: "Support",
  about: "About",
};
