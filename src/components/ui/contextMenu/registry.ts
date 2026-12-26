/**
 * ContextMenu registry — the pure, table-driven resolver (Rule 7).
 *
 * Tables are registered as data; `resolve(ctx)` evaluates every predicate ONCE, orders the result
 * and returns the render model (`ResolvedContextMenu`).  Nothing here touches the DOM, React or an
 * application module, so the whole ordering/filtering contract is unit-tested through
 * `npm run check:menu`.
 */
import type {
  ContextMenuContext,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuRegistry,
  ContextMenuTable,
  ResolvedContextMenu,
  ResolvedContextMenuEntry,
  ResolvedContextMenuGroup,
  ResolvedContextMenuItem,
} from "./types.ts";
import { STANDARD_INSPECT_GROUP_ID, STANDARD_INSPECT_GROUP_PRIORITY } from "./standardGroups.ts";

/** An item whose group was never declared lands here (fail-open, caught by the gate). */
export const IMPLICIT_GROUP_PRIORITY = 500;
export const DEFAULT_ITEM_PRIORITY = 100;

interface RegisteredItem<TData> {
  readonly item: ContextMenuItem<TData>;
  readonly seq: number;
}

interface TableRecord {
  readonly groupIds: ReadonlyArray<string>;
  readonly seqs: ReadonlyArray<number>;
}

interface GroupSlot {
  readonly priority: number;
  readonly order: number;
}

function byNumberThenOrder(a: GroupSlot, b: GroupSlot): number {
  return a.priority - b.priority || a.order - b.order;
}

function resolveText<TData>(
  value: string | ((ctx: ContextMenuContext<TData>) => string | undefined) | undefined,
  ctx: ContextMenuContext<TData>,
): string | undefined {
  if (value === undefined) return undefined;
  return typeof value === "function" ? value(ctx) : value;
}

function resolveItem<TData>(
  item: ContextMenuItem<TData>,
  ctx: ContextMenuContext<TData>,
): ResolvedContextMenuItem<TData> | null {
  if (item.when && !item.when(ctx)) return null;
  const disabled = item.disabled ? item.disabled(ctx) : false;
  const reason = disabled ? item.disabledReason?.(ctx) : undefined;
  const submenu = item.submenu
    ? [...item.submenu]
        .map((entry, index) => ({ entry, index }))
        .sort(
          (a, b) =>
            (a.entry.priority ?? DEFAULT_ITEM_PRIORITY) -
              (b.entry.priority ?? DEFAULT_ITEM_PRIORITY) || a.index - b.index,
        )
        .map(({ entry }) => resolveItem(entry, ctx))
        .filter((entry): entry is ResolvedContextMenuItem<TData> => entry !== null)
    : undefined;
  return {
    id: item.id,
    label: resolveText(item.label, ctx) ?? item.id,
    icon: item.icon,
    shortcut: resolveText(item.shortcut, ctx),
    tone: item.tone ?? "default",
    disabled,
    disabledReason: reason,
    submenu: submenu && submenu.length > 0 ? submenu : undefined,
    run: disabled ? undefined : item.execute,
  };
}

export function createContextMenuRegistry<TData>(
  options: { readonly baseline?: boolean } = {},
): ContextMenuRegistry<TData> {
  const groups = new Map<string, ContextMenuGroup<TData>>();
  const groupOwners = new Map<string, string>();
  const items: RegisteredItem<TData>[] = [];
  const tables = new Map<string, TableRecord>();
  let nextSeq = 0;

  if (options.baseline !== false) {
    // The reserved Properties section exists for every registry so an app's `propertiesItem`
    // lands at the bottom of the menu without declaring a section itself.
    groups.set(STANDARD_INSPECT_GROUP_ID, {
      id: STANDARD_INSPECT_GROUP_ID,
      priority: STANDARD_INSPECT_GROUP_PRIORITY,
    });
  }

  function unregister(tableId: string): void {
    const record = tables.get(tableId);
    if (!record) return;
    tables.delete(tableId);
    const seqs = new Set(record.seqs);
    for (let index = items.length - 1; index >= 0; index -= 1) {
      if (seqs.has(items[index].seq)) items.splice(index, 1);
    }
    for (const groupId of record.groupIds) {
      if (groupOwners.get(groupId) === tableId) {
        groupOwners.delete(groupId);
        groups.delete(groupId);
      }
    }
  }

  function register(table: ContextMenuTable<TData>): () => void {
    if (tables.has(table.id)) unregister(table.id);
    const groupIds: string[] = [];
    for (const group of table.groups ?? []) {
      groups.set(group.id, group);
      groupOwners.set(group.id, table.id);
      groupIds.push(group.id);
    }
    const seqs: number[] = [];
    for (const item of table.items) {
      const seq = nextSeq;
      nextSeq += 1;
      items.push({ item, seq });
      seqs.push(seq);
    }
    tables.set(table.id, { groupIds, seqs });
    return () => unregister(table.id);
  }

  function groupIds(): readonly string[] {
    const slots = new Map<string, GroupSlot>();
    let order = 0;
    for (const group of groups.values()) {
      slots.set(group.id, { priority: group.priority, order: order++ });
    }
    return [...slots.entries()]
      .sort((a, b) => byNumberThenOrder(a[1], b[1]) || a[0].localeCompare(b[0]))
      .map(([id]) => id);
  }

  function resolve(ctx: ContextMenuContext<TData>): ResolvedContextMenu<TData> {
    const slots = new Map<string, GroupSlot>();
    const allowed = new Set<string>();
    let order = 0;
    for (const group of groups.values()) {
      slots.set(group.id, { priority: group.priority, order: order++ });
      if (!group.when || group.when(ctx)) allowed.add(group.id);
    }

    const buckets = new Map<string, ResolvedContextMenuItem<TData>[]>();
    const sorted = [...items].sort(
      (a, b) =>
        (a.item.priority ?? DEFAULT_ITEM_PRIORITY) - (b.item.priority ?? DEFAULT_ITEM_PRIORITY) ||
        a.seq - b.seq,
    );
    for (const { item } of sorted) {
      const declared = slots.has(item.group);
      if (declared && !allowed.has(item.group)) continue;
      if (!declared) slots.set(item.group, { priority: IMPLICIT_GROUP_PRIORITY, order: order++ });
      const resolved = resolveItem(item, ctx);
      if (!resolved) continue;
      const bucket = buckets.get(item.group);
      if (bucket) bucket.push(resolved);
      else buckets.set(item.group, [resolved]);
    }

    const ordered = [...buckets.entries()]
      .filter(([, entries]) => entries.length > 0)
      .sort((a, b) => {
        const slotA = slots.get(a[0]);
        const slotB = slots.get(b[0]);
        const slotsCompare = slotA && slotB ? byNumberThenOrder(slotA, slotB) : 0;
        return slotsCompare || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
      })
      .map<ResolvedContextMenuGroup<TData>>(([id, entries]) => ({ id, items: entries }));

    const entries: ResolvedContextMenuEntry<TData>[] = [];
    ordered.forEach((group, groupIndex) => {
      group.items.forEach((item, itemIndex) => {
        entries.push({ groupIndex, itemIndex, item });
      });
    });

    return { groups: ordered, entries, openable: ordered.length > 0 };
  }

  return { register, unregister, resolve, groupIds };
}