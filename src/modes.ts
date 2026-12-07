/**
 * The application's operational modes — the vocabulary behind the status bar's mode badge, and the
 * skeleton a fork grows a navigation rail from.
 *
 * Deliberately TWO modes with no icons.  This template ships one real surface (the workspace) plus
 * a second pillar a fork fills in, and it carries no icon dependency (Rule 12): a mode is a label a
 * rail renders and a header switches on, so a mode with no artwork still works.  A fork that wants
 * glyphs adds them **here**, beside the label, so the rail, the header and the status badge continue
 * to read one list instead of three.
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

/** Human label per mode — shown by the status bar today, by a rail once one lands. */
export const MODE_LABELS: Record<AppMode, string> = {
  workspace: "Workspace",
  reference: "Reference",
};
