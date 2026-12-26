/**
 * ContextMenu — the generic, app-agnostic vocabulary of the table-driven right-click menu (Rule 7).
 *
 * Nothing in this folder imports React, the DOM or any application module: the whole directory is
 * the template layer a fork copies verbatim.  The application supplies its own `TData` payload and
 * its own tables; the core evaluates predicates, orders the result and renders it.
 *
 * DECLARED shapes (`ContextMenuItem` / `ContextMenuGroup` / `ContextMenuTable`) carry predicates
 * and handlers; RESOLVED shapes carry only strings, booleans and handlers, so the renderer never
 * evaluates an application predicate.
 */

/** Viewport point the click landed at (clientX / clientY). */
export interface ContextMenuPoint {
  readonly x: number;
  readonly y: number;
}

export interface ContextMenuSize {
  readonly width: number;
  readonly height: number;
}

export interface ContextMenuModifiers {
  readonly shift: boolean;
  readonly ctrl: boolean;
  readonly alt: boolean;
  readonly meta: boolean;
}

/** What the right-clicked DOM target is, from the baseline edit contract's point of view. */
export type ContextMenuEditKind = "editable" | "text-selection" | "none";

/** Edit facts computed ONCE at open time (never re-read per render). */
export interface ContextMenuEditFacts {
  readonly kind: ContextMenuEditKind;
  readonly hasSelection: boolean;
  readonly selectionLength: number;
  /** Editable and neither disabled nor read-only. */
  readonly canEdit: boolean;
  /** Whether the target can accept a paste (an editable, writable target). */
  readonly canPaste: boolean;
  /** The DOM node the menu opened on — focus restore + edit command target. Never rendered. */
  readonly element: Element | null;
}

/** What every predicate and command receives. `TData` is the application payload. */
export interface ContextMenuContext<TData> {
  readonly anchor: ContextMenuPoint;
  readonly edit: ContextMenuEditFacts;
  readonly modifiers: ContextMenuModifiers;
  readonly data: TData;
}

/**
 * One declared command.
 *
 * `when(ctx) === false`    → the row is ABSENT.
 * `disabled(ctx) === true` → the row is PRESENT, `aria-disabled`, carrying `disabledReason`.
 */
export interface ContextMenuItem<TData> {
  readonly id: string;
  readonly label: string | ((ctx: ContextMenuContext<TData>) => string);
  /** Caller-supplied glyph key; the core carries no icon dependency. */
  readonly icon?: string;
  /** Display-only shortcut hint ("Ctrl+C") — never bound by the core. */
  readonly shortcut?: string | ((ctx: ContextMenuContext<TData>) => string | undefined);
  /** The section key this item renders under. */
  readonly group: string;
  /** Ascending order within the group; default 100; ties keep declaration order. */
  readonly priority?: number;
  readonly when?: (ctx: ContextMenuContext<TData>) => boolean;
  readonly disabled?: (ctx: ContextMenuContext<TData>) => boolean;
  readonly disabledReason?: (ctx: ContextMenuContext<TData>) => string | undefined;
  readonly tone?: "default" | "danger";
  readonly execute?: (ctx: ContextMenuContext<TData>) => void | Promise<void>;
  readonly submenu?: ReadonlyArray<ContextMenuItem<TData>>;
}

/** A section declaration: ordering, and an optional section-wide gate. */
export interface ContextMenuGroup<TData> {
  readonly id: string;
  readonly priority: number;
  readonly when?: (ctx: ContextMenuContext<TData>) => boolean;
}

/** One registered table — the unit of register / unregister. */
export interface ContextMenuTable<TData> {
  readonly id: string;
  readonly groups?: ReadonlyArray<ContextMenuGroup<TData>>;
  readonly items: ReadonlyArray<ContextMenuItem<TData>>;
}

/** What the renderer consumes: no predicates, no application knowledge. */
export interface ResolvedContextMenuItem<TData> {
  readonly id: string;
  readonly label: string;
  readonly icon?: string;
  readonly shortcut?: string;
  readonly tone: "default" | "danger";
  readonly disabled: boolean;
  readonly disabledReason?: string;
  readonly submenu?: ReadonlyArray<ResolvedContextMenuItem<TData>>;
  readonly run?: (ctx: ContextMenuContext<TData>) => void | Promise<void>;
}

export interface ResolvedContextMenuGroup<TData> {
  readonly id: string;
  readonly items: ReadonlyArray<ResolvedContextMenuItem<TData>>;
}

/** One top-level item's address in the flat keyboard order. */
export interface ResolvedContextMenuEntry<TData> {
  readonly groupIndex: number;
  readonly itemIndex: number;
  readonly item: ResolvedContextMenuItem<TData>;
}

export interface ResolvedContextMenu<TData> {
  readonly groups: ReadonlyArray<ResolvedContextMenuGroup<TData>>;
  readonly entries: ReadonlyArray<ResolvedContextMenuEntry<TData>>;
  /** False ⇒ nothing survived; the caller must not suppress the native menu. */
  readonly openable: boolean;
}

/** The registry API — the only mutable core object. */
export interface ContextMenuRegistry<TData> {
  /** Adds (or replaces, by table id) a table; the returned function unregisters it. */
  register(table: ContextMenuTable<TData>): () => void;
  unregister(tableId: string): void;
  /** Pure: evaluates every `when`, sorts groups/items, resolves labels, flags and handlers. */
  resolve(ctx: ContextMenuContext<TData>): ResolvedContextMenu<TData>;
  /** Registered group ids in priority order — for gates and diagnostics. */
  groupIds(): readonly string[];
}

/** One open request: from the DOM host, or from a surface with its own pointer source. */
export interface ContextMenuOpenRequest<TData> {
  readonly point: ContextMenuPoint;
  readonly element: Element | null;
  readonly data: TData;
  readonly modifiers?: ContextMenuModifiers;
}

export interface ContextMenuController<TData> {
  /** Opens at a viewport point; `false` when nothing resolved (the native menu may show). */
  open(request: ContextMenuOpenRequest<TData>): boolean;
  close(): void;
  readonly isOpen: boolean;
}

/** A raw DOM right-click handed to the adapter's `contextFor`. */
export interface ContextMenuOpenEvent {
  readonly point: ContextMenuPoint;
  readonly target: Element | null;
  readonly modifiers: ContextMenuModifiers;
}
