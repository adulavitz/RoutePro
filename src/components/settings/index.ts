/**
 * The Settings panes — one concern per file, reached through this barrel (the same shape as
 * `components/ui/index.ts`).
 *
 * The tab vocabulary lives in `./tabs` rather than here so the parity gate has one unambiguous file
 * to read and a pane can import a section name without importing the rail.  A pane takes its props
 * contract (`PaneProps`, in `./parts`) from there too — this barrel exports only what the surface
 * and its consumers actually use.
 */

export { DEFAULT_TAB, TAB_GROUPS, TAB_LABELS, TABS } from "./tabs";
export type { SettingsTab, TabGroup } from "./tabs";
export type { PaneProps, SettingsPatch } from "./parts";

export { AboutPane } from "./AboutPane";
export { AlertsPane } from "./AlertsPane";
export { AppearancePane } from "./AppearancePane";
export { SupportPane } from "./SupportPane";
export { ToolsPane } from "./ToolsPane";
export { TrayPane } from "./TrayPane";
export { VesselPane } from "./VesselPane";
