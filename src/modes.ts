/**
 * The application's operational modes — the vocabulary a fork's navigation rail and header switch
 * on, and the skeleton a fork grows a rail from.
 *
 * Deliberately TWO modes with no icons.  This template ships one real surface (the workspace) plus
 * a second pillar a fork fills in, and it carries no icon dependency (Rule 12): a mode is a label a
 * rail renders and a header switches on, so a mode with no artwork still works.  A fork that wants
 * glyphs adds them **here**, beside the label, so the rail and the header continue to read one list
 * instead of two.
 *
 * The status bar no longer shows the mode (its strip is the chart telemetry, `ui-standards.md`
 * §7) — the vocabulary stays for the rail a fork mounts.
 *
 * The `Record<AppMode, string>` type is the guard: adding a mode without a label is a compile error
 * rather than a blank rail entry.
 */

/** The modes.  `workspace` is the default surface. */
export type AppMode = "workspace" | "reference";

/** Ordered as a rail would render it. */
export const APP_MODES: AppMode[] = ["workspace", "reference"];

/** The mode the application opens on. */
export const DEFAULT_MODE: AppMode = "workspace";

/** Human label per mode — read by a rail and the header once a fork mounts one. */
export const MODE_LABELS: Record<AppMode, string> = {
  workspace: "Workspace",
  reference: "Reference",
};
