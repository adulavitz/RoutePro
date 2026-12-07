/**
 * Presentational parts shared by every Settings pane.
 *
 * `PaneHead` is the heading pair, `DefRow` is the label/value row the Support and About panes both
 * render.  Rule 7: both are built from `components/ui` and the `ui-*` layout classes — the split
 * adds no markup language of its own.
 */

import type { ReactNode } from "react";

import type { AppSettings } from "../../types";
import { CardHeader } from "../ui";

/**
 * A partial update to the settings record.
 *
 * `Partial<AppSettings>` and NOT a deep partial: `AppSettings` is a flat record of scalars, so
 * "the whole group is the unit" needs no nesting rule — and a field added in Rust is one field
 * here, or TypeScript says so.
 */
export type SettingsPatch = Partial<AppSettings>;

/**
 * Props shared by every pane.  `onChange` takes a `SettingsPatch`, so the merge rule is the type a
 * pane is handed rather than a comment it has to remember.
 */
export interface PaneProps {
  settings: AppSettings;
  onChange: (patch: SettingsPatch) => void;
  saving: boolean;
}

/** Heading pair for a pane — the same `CardHeader` the rest of the product uses. */
export function PaneHead({ title, subtitle }: { title: string; subtitle: string }) {
  return <CardHeader title={title} subtitle={subtitle} />;
}

/** One `ui-defrow` label/value pair — the metadata presentation Support and About both use. */
export function DefRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="ui-defrow">
      <span className="ui-defrow__label">{label}</span>
      <span className="ui-defrow__value">{value}</span>
    </div>
  );
}
