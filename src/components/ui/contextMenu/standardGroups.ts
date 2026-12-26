/**
 * ContextMenu standard groups — the baseline Edit contract and the reserved Properties section.
 *
 * The Edit table is app-agnostic and always available: `standardEditGroup` builds Cut / Copy /
 * Paste / Delete from `ctx.edit` facts (the matrix in `ui-standards` §8), and the executor is
 * INJECTED (`EditRunner`) so this module stays pure and the DOM lives in `editActions.ts`.
 *
 * `propertiesItem` is the reserved bottom section: the application supplies eligibility and the
 * action, so "Properties" has one label, one section and one disabled-reason default everywhere.
 */
import type {
  ContextMenuContext,
  ContextMenuEditFacts,
  ContextMenuItem,
  ContextMenuTable,
} from "./types.ts";

export type EditCommand = "cut" | "copy" | "paste" | "delete";
export type EditRunner = (facts: ContextMenuEditFacts, command: EditCommand) => void | Promise<void>;

export const STANDARD_EDIT_TABLE_ID = "standard-edit";
export const STANDARD_EDIT_GROUP_ID = "edit";
export const STANDARD_EDIT_GROUP_PRIORITY = 100;
export const STANDARD_INSPECT_GROUP_ID = "inspect";
export const STANDARD_INSPECT_GROUP_PRIORITY = 900;
export const DEFAULT_PROPERTIES_DISABLED_REASON = "No properties for this selection";

export interface StandardEditOptions {
  /** Executes one edit command against the target the facts describe. */
  readonly runEdit: EditRunner;
  /** When true an editable target never offers the edit rows (the native menu owns it). */
  readonly deferEditable?: boolean;
  /** Shortcut-hint modifier label ("Ctrl" / "Cmd"); display-only. */
  readonly modKey?: string;
}

function editableRow<TData>(ctx: ContextMenuContext<TData>, defer: boolean): boolean {
  return ctx.edit.kind === "editable" && !defer;
}

export function standardEditGroup<TData>(
  options: StandardEditOptions,
): ContextMenuTable<TData> {
  const defer = options.deferEditable === true;
  const mod = options.modKey ?? "Ctrl";
  const make = (
    command: EditCommand,
    label: string,
    shortcut: string,
    when: (ctx: ContextMenuContext<TData>) => boolean,
    disabled: (ctx: ContextMenuContext<TData>) => boolean,
    reason: (ctx: ContextMenuContext<TData>) => string,
    priority: number,
  ): ContextMenuItem<TData> => ({
    id: `edit.${command}`,
    group: STANDARD_EDIT_GROUP_ID,
    priority,
    label,
    shortcut,
    when,
    disabled,
    disabledReason: (ctx) => (disabled(ctx) ? reason(ctx) : undefined),
    execute: (ctx) => options.runEdit(ctx.edit, command),
  });

  const readOnlyReason = (ctx: ContextMenuContext<TData>): string =>
    ctx.edit.canEdit ? "Select text first." : "This field cannot be edited.";

  return {
    id: STANDARD_EDIT_TABLE_ID,
    groups: [
      {
        id: STANDARD_EDIT_GROUP_ID,
        priority: STANDARD_EDIT_GROUP_PRIORITY,
        // The whole section disappears when no edit target of ours is under the pointer.
        when: (ctx) =>
          editableRow(ctx, defer) ||
          (ctx.edit.kind === "text-selection" && ctx.edit.hasSelection),
      },
    ],
    items: [
      make(
        "cut",
        "Cut",
        `${mod}+X`,
        (ctx) => editableRow(ctx, defer),
        (ctx) => !ctx.edit.canEdit || !ctx.edit.hasSelection,
        readOnlyReason,
        10,
      ),
      make(
        "copy",
        "Copy",
        `${mod}+C`,
        (ctx) =>
          editableRow(ctx, defer) ||
          (ctx.edit.kind === "text-selection" && ctx.edit.hasSelection),
        (ctx) => ctx.edit.kind === "editable" && !ctx.edit.hasSelection,
        () => "Select text to copy.",
        20,
      ),
      make(
        "paste",
        "Paste",
        `${mod}+V`,
        (ctx) => editableRow(ctx, defer),
        (ctx) => !ctx.edit.canPaste,
        () => "This field is read-only.",
        30,
      ),
      make(
        "delete",
        "Delete",
        "Del",
        (ctx) => editableRow(ctx, defer),
        (ctx) => !ctx.edit.canEdit || !ctx.edit.hasSelection,
        readOnlyReason,
        40,
      ),
    ],
  };
}

export interface PropertiesItemOptions<TData> {
  readonly id?: string;
  readonly label?: string;
  /** Whether the right-clicked target has properties to show. */
  readonly eligible: (ctx: ContextMenuContext<TData>) => boolean;
  readonly run: (ctx: ContextMenuContext<TData>) => void | Promise<void>;
  /** Shown while `!eligible`; defaults to `DEFAULT_PROPERTIES_DISABLED_REASON`. */
  readonly disabledReason?: string;
  readonly priority?: number;
  /** Optional tighter scope (e.g. only on the chart surface). */
  readonly when?: (ctx: ContextMenuContext<TData>) => boolean;
}

export function propertiesItem<TData>(
  options: PropertiesItemOptions<TData>,
): ContextMenuItem<TData> {
  const reason = options.disabledReason ?? DEFAULT_PROPERTIES_DISABLED_REASON;
  return {
    id: options.id ?? "inspect.properties",
    group: STANDARD_INSPECT_GROUP_ID,
    priority: options.priority ?? 100,
    label: options.label ?? "Properties",
    when: options.when,
    disabled: (ctx) => !options.eligible(ctx),
    disabledReason: (ctx) => (options.eligible(ctx) ? undefined : reason),
    execute: options.run,
  };
}