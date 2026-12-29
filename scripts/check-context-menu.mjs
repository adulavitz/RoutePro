/**
 * Context menu gate — the generic table-driven right-click menu (Rule 7 §8).
 *
 * Sections:
 *   1. Pure unit checks — registry ordering/filtering, viewport placement, the keyboard model, the
 *      edit-target classifier, the baseline Edit matrix and the reserved Properties item.
 *   2. Core isolation + ARIA/wiring needles (no application knowledge inside the template layer).
 *   3. CSS contract — braces balanced, token-only colours, measured contrast in both theme blocks,
 *      and the stacking order against the modal backdrop.
 *   4. RoutePro adapter — every item's `group` is declared, and the chart wiring keeps a single
 *      `queryRenderedFeatures` call.
 *
 * Run directly: `npm run check:menu`.  The pure TS modules are imported through Node's type
 * stripping, exactly as `check-chart-display.mjs` does.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { matchingBrace, parseBlocks, stripComments } from "./css-blocks.mjs";
import { contrastRatio } from "../src/chartPalette.ts";

import {
  UNACTIONABLE_ITEM_REASON,
  createContextMenuRegistry,
} from "../src/components/ui/contextMenu/registry.ts";
import { MENU_VIEWPORT_MARGIN, placeContextMenu } from "../src/components/ui/contextMenu/geometry.ts";
import {
  firstEnabledIndex,
  lastEnabledIndex,
  resolveMenuKey,
} from "../src/components/ui/contextMenu/keyboard.ts";
import { classifyEditTarget } from "../src/components/ui/contextMenu/editTarget.ts";
import {
  DEFAULT_PROPERTIES_DISABLED_REASON,
  STANDARD_EDIT_GROUP_ID,
  STANDARD_EDIT_GROUP_PRIORITY,
  STANDARD_INSPECT_GROUP_ID,
  STANDARD_INSPECT_GROUP_PRIORITY,
  propertiesItem,
  standardEditGroup,
} from "../src/components/ui/contextMenu/standardGroups.ts";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

let checks = 0;
const problems = [];
function expect(condition, message) {
  checks += 1;
  if (!condition) problems.push(message);
}

/* 1 — pure unit checks ------------------------------------------------------- */

const point = { x: 0, y: 0 };
const noModifiers = { shift: false, ctrl: false, alt: false, meta: false };
const editFacts = (overrides = {}) => ({
  kind: "none",
  hasSelection: false,
  selectionLength: 0,
  canEdit: false,
  canPaste: false,
  element: null,
  ...overrides,
});
const ctxOf = (edit = editFacts(), data = null) => ({
  anchor: point,
  edit: editFacts(edit),
  modifiers: noModifiers,
  data,
});
const idsOf = (resolved) => resolved.entries.map((entry) => entry.item.id);

/* 1a — registry ordering, filtering, disabled/reason, unregister ------------ */

{
  const registry = createContextMenuRegistry({ baseline: false });
  registry.register({
    id: "t1",
    groups: [
      { id: "later", priority: 200 },
      { id: "first", priority: 100 },
    ],
    items: [
      { id: "b", group: "later", priority: 20, label: "B" },
      { id: "a", group: "later", priority: 10, label: "A" },
      { id: "c", group: "first", priority: 10, label: "C" },
    ],
  });
  const resolved = registry.resolve(ctxOf());
  expect(
    resolved.groups.map((group) => group.id).join(",") === "first,later",
    "groups render in ascending priority order",
  );
  expect(idsOf(resolved).join(",") === "c,a,b", "items sort by priority inside their group");
  expect(resolved.openable === true, "a menu with items is openable");

  const gated = createContextMenuRegistry({ baseline: false });
  gated.register({
    id: "t2",
    groups: [{ id: "g", priority: 100, when: (ctx) => ctx.data !== "off" }],
    items: [
      { id: "kept", group: "g", label: "Kept", when: (ctx) => ctx.data !== "hide" },
      { id: "off", group: "g", label: "Off", disabled: () => true, disabledReason: () => "why not" },
    ],
  });
  expect(gated.resolve(ctxOf(undefined, "off")).openable === false, "a group `when` hides its section");
  expect(!idsOf(gated.resolve(ctxOf(undefined, "hide"))).includes("kept"), "an item `when` hides that row");
  const disabledRow = gated.resolve(ctxOf(undefined, "on")).entries.find((e) => e.item.id === "off");
  expect(disabledRow?.item.disabled === true, "`disabled` marks the row disabled");
  expect(disabledRow?.item.disabledReason === "why not", "`disabledReason` survives resolution");
  expect(disabledRow?.item.run === undefined, "a disabled row carries no handler");

  const withAction = createContextMenuRegistry({ baseline: false });
  let ran = 0;
  withAction.register({
    id: "t3",
    groups: [{ id: "g", priority: 100 }],
    items: [
      {
        id: "go",
        group: "g",
        label: "Go",
        execute: () => {
          ran += 1;
        },
      },
    ],
  });
  const go = withAction.resolve(ctxOf()).entries[0].item;
  go.run?.(ctxOf());
  expect(ran === 1, "an enabled row's resolved handler runs");

  const removable = createContextMenuRegistry({ baseline: false });
  const off = removable.register({
    id: "gone",
    groups: [{ id: "only", priority: 100 }],
    items: [{ id: "x", group: "only", label: "X" }],
  });
  expect(removable.resolve(ctxOf()).openable === true, "a registered table resolves before unregister");
  off();
  expect(removable.resolve(ctxOf()).openable === false, "unregister removes the table's items and group");
  removable.register({
    id: "dup",
    groups: [{ id: "g", priority: 100 }],
    items: [{ id: "one", group: "g", label: "One" }],
  });
  removable.register({
    id: "dup",
    groups: [{ id: "g", priority: 100 }],
    items: [{ id: "two", group: "g", label: "Two" }],
  });
  expect(idsOf(removable.resolve(ctxOf())).join(",") === "two", "re-registering a table id replaces it");
}

/* 1a′ — unactionable rows + duplicate ids ------------------------------------- */

{
  const registry = createContextMenuRegistry({ baseline: false });
  registry.register({
    id: "inert",
    groups: [{ id: "g", priority: 100 }],
    items: [
      { id: "noop", group: "g", label: "Noop" },
      {
        id: "parent",
        group: "g",
        label: "Parent",
        submenu: [{ id: "child", group: "g", label: "Child", execute: () => {} }],
      },
      { id: "go", group: "g", label: "Go", execute: () => {} },
    ],
  });
  const rows = registry.resolve(ctxOf());
  const noop = rows.entries.find((entry) => entry.item.id === "noop")?.item;
  expect(noop?.disabled === true, "an item with neither execute nor a submenu resolves disabled");
  expect(noop?.disabledReason === UNACTIONABLE_ITEM_REASON, "the unactionable row explains why");
  expect(noop?.run === undefined, "an unactionable row carries no handler");
  expect(rows.entries.find((entry) => entry.item.id === "parent")?.item.disabled === false, "a submenu-only parent stays enabled");
  expect(rows.entries.find((entry) => entry.item.id === "go")?.item.disabled === false, "a row with execute stays enabled");

  const deduped = createContextMenuRegistry({ baseline: false });
  deduped.register({
    id: "first",
    groups: [{ id: "g", priority: 100 }],
    items: [{ id: "shared", group: "g", label: "First", execute: () => {} }],
  });
  deduped.register({
    id: "second",
    groups: [{ id: "g", priority: 100 }],
    items: [
      { id: "shared", group: "g", label: "Second", execute: () => {} },
      { id: "other", group: "g", label: "Other", execute: () => {} },
    ],
  });
  const resolved = deduped.resolve(ctxOf());
  const ids = idsOf(resolved);
  expect(ids.filter((id) => id === "shared").length === 1, "a duplicate item id registers once (first wins)");
  expect(new Set(ids).size === ids.length, "resolved item ids are unique");
  expect(resolved.entries.find((entry) => entry.item.id === "shared")?.item.label === "First", "the first registration of an id wins");
}

/* 1b — labels, shortcuts, submenu, implicit groups -------------------------- */

{
  const registry = createContextMenuRegistry({ baseline: false });
  registry.register({
    id: "t",
    groups: [{ id: "g", priority: 100 }],
    items: [
      {
        id: "parent",
        group: "g",
        label: (ctx) => `Row ${String(ctx.data)}`,
        shortcut: () => "Ctrl+R",
        submenu: [
          { id: "sub-b", group: "g", priority: 20, label: "B", when: () => false },
          { id: "sub-a", group: "g", priority: 10, label: "A", disabled: () => true },
        ],
      },
      { id: "implicit", group: "nowhere", label: "Implicit" },
    ],
  });
  const resolved = registry.resolve(ctxOf(undefined, 7));
  const parent = resolved.entries.find((entry) => entry.item.id === "parent").item;
  expect(parent.label === "Row 7", "a function label resolves against the context");
  expect(parent.shortcut === "Ctrl+R", "a function shortcut resolves against the context");
  expect(
    parent.submenu?.map((entry) => entry.id).join(",") === "sub-a",
    "submenu items filter and order, and `when:false` rows drop out",
  );
  expect(parent.submenu?.[0].disabled === true, "submenu rows carry their disabled flag");
  expect(
    resolved.groups.map((group) => group.id).join(",") === "g,nowhere",
    "a declared group sorts ahead of an undeclared one (implicit priority 500)",
  );
}

/* 1c — viewport placement ----------------------------------------------------- */

{
  const viewport = { width: 1000, height: 800 };
  const size = { width: 200, height: 150 };
  const centre = placeContextMenu({ x: 100, y: 100 }, size, viewport);
  expect(
    centre.x === 100 && centre.y === 100 && !centre.flippedX && !centre.flippedY,
    "a menu that fits opens down-right of the anchor",
  );
  const rightEdge = placeContextMenu({ x: 900, y: 100 }, size, viewport);
  expect(
    rightEdge.x === 700 && rightEdge.flippedX === true,
    "a menu crossing the right edge flips to the anchor's left",
  );
  const bottomEdge = placeContextMenu({ x: 100, y: 700 }, size, viewport);
  expect(
    bottomEdge.y === 550 && bottomEdge.flippedY === true,
    "a menu crossing the bottom edge flips above the anchor",
  );
  const corner = placeContextMenu({ x: 900, y: 700 }, size, viewport);
  expect(corner.x === 700 && corner.y === 550 && corner.flippedX && corner.flippedY, "both edges flip together");
  const narrow = placeContextMenu({ x: 200, y: 10 }, size, { width: 210, height: 800 });
  expect(narrow.x === MENU_VIEWPORT_MARGIN && narrow.flippedX === true, "a flip that overshoots clamps to the margin");
  const oversized = placeContextMenu({ x: 40, y: 40 }, { width: 300, height: 900 }, { width: 150, height: 200 });
  expect(
    oversized.x === MENU_VIEWPORT_MARGIN && oversized.y === MENU_VIEWPORT_MARGIN,
    "a menu larger than the viewport clamps to the top-left margin",
  );
  const broken = placeContextMenu({ x: Number.NaN, y: Number.NaN }, size, viewport);
  expect(
    broken.x === MENU_VIEWPORT_MARGIN && broken.y === MENU_VIEWPORT_MARGIN,
    "a non-finite anchor falls back to the margin instead of NaN coordinates",
  );
  const custom = placeContextMenu({ x: 980, y: 10 }, { width: 100, height: 40 }, viewport, 16);
  expect(custom.x === 880 && custom.flippedX === true, "a custom margin still flips to the anchor's left (980 − 100)");
  const customClamp = placeContextMenu({ x: 990, y: 10 }, { width: 100, height: 40 }, viewport, 16);
  expect(customClamp.x === 884, "a custom margin clamps a flipped position to viewport − width − margin (1000 − 100 − 16)");
}

/* 1d — keyboard model --------------------------------------------------------- */

{
  const state = (disabled, current, extra = {}) => ({
    disabled,
    current,
    hasSubmenu: false,
    submenuOpen: false,
    ...extra,
  });
  const flags = [false, true, false];
  expect(resolveMenuKey("ArrowDown", state(flags, 0)).index === 2, "ArrowDown skips a disabled row");
  expect(resolveMenuKey("ArrowUp", state(flags, 0)).index === 2, "ArrowUp wraps and skips a disabled row");
  expect(resolveMenuKey("ArrowDown", state(flags, -1)).index === 0, "ArrowDown from no active row starts at the first enabled");
  expect(resolveMenuKey("ArrowDown", state([true, false], -1)).index === 1, "ArrowDown from -1 skips a leading disabled row");
  expect(resolveMenuKey("Home", state(flags, 2)).index === 0, "Home jumps to the first enabled row");
  expect(resolveMenuKey("End", state(flags, 0)).index === 2, "End jumps to the last enabled row");
  expect(firstEnabledIndex(flags) === 0 && lastEnabledIndex(flags) === 2, "first/last enabled index helpers agree");
  expect(resolveMenuKey("Enter", state(flags, 1)) === null, "Enter on a disabled row does nothing");
  expect(resolveMenuKey("Enter", state(flags, 0))?.type === "activate", "Enter activates an enabled row");
  expect(resolveMenuKey(" ", state(flags, 2))?.type === "activate", "Space activates an enabled row");
  expect(resolveMenuKey("Escape", state(flags, 0))?.type === "close", "Escape closes the menu");
  expect(resolveMenuKey("ArrowRight", state(flags, 0)) === null, "ArrowRight is inert without a submenu");
  expect(
    resolveMenuKey("ArrowRight", state(flags, 0, { hasSubmenu: true }))?.type === "open-submenu",
    "ArrowRight opens the active row's submenu",
  );
  expect(resolveMenuKey("ArrowLeft", state(flags, 0)) === null, "ArrowLeft is inert with no submenu open");
  expect(
    resolveMenuKey("ArrowLeft", state(flags, 0, { submenuOpen: true }))?.type === "close-submenu",
    "ArrowLeft closes an open submenu",
  );
  expect(resolveMenuKey("Tab", state(flags, 0))?.type === "close", "Tab closes the menu");
  expect(resolveMenuKey("ArrowDown", state([true, true], -1)) === null, "all-disabled navigation is a no-op");
  expect(resolveMenuKey("Escape", state([true], -1))?.type === "close", "Escape closes even when nothing is enabled");
  expect(resolveMenuKey("x", state(flags, 0)) === null, "an unhandled key is ignored");
}

/* 1e — edit-target classifier -------------------------------------------------- */

{
  const inputText = classifyEditTarget({ tagName: "INPUT", inputType: "text", selectionLength: 3 });
  expect(
    inputText.kind === "editable" && inputText.hasSelection && inputText.canEdit && inputText.canPaste,
    "a text input with a selection is editable and can paste",
  );
  const caret = classifyEditTarget({ tagName: "INPUT", selectionLength: 0 });
  expect(caret.kind === "editable" && !caret.hasSelection, "a caret-only input is editable without a selection");
  const checkbox = classifyEditTarget({ tagName: "INPUT", inputType: "checkbox", hasTextSelection: true, selectionLength: 2 });
  expect(checkbox.kind === "text-selection", "a non-text input is never editable, but a selection still copies");
  const readOnly = classifyEditTarget({ tagName: "TEXTAREA", readOnly: true, selectionLength: 2 });
  expect(
    readOnly.kind === "editable" && readOnly.hasSelection && !readOnly.canEdit && !readOnly.canPaste,
    "a read-only textarea offers Copy only",
  );
  const disabled = classifyEditTarget({ tagName: "TEXTAREA", disabled: true, selectionLength: 2 });
  expect(disabled.kind === "editable" && !disabled.canEdit && !disabled.canPaste, "a disabled textarea cannot be edited");
  const richText = classifyEditTarget({ tagName: "DIV", isContentEditable: true, selectionLength: 4 });
  expect(richText.kind === "editable" && richText.hasSelection && richText.canEdit, "a contenteditable host is editable");
  const staticText = classifyEditTarget({ tagName: "DIV", hasTextSelection: true, selectionLength: 5 });
  expect(
    staticText.kind === "text-selection" && staticText.hasSelection && !staticText.canEdit && !staticText.canPaste,
    "selected static text is a copy-only target",
  );
  expect(classifyEditTarget({ tagName: "DIV" }).kind === "none", "an element with no selection has no edit target");
  expect(
    classifyEditTarget({ tagName: "DIV", hasTextSelection: true, selectionLength: 0 }).kind === "none",
    "a zero-length selection is not a text selection",
  );
  const numberInput = classifyEditTarget({ tagName: "INPUT", inputType: "number", selectionLength: 2 });
  expect(
    numberInput.kind === "none" && !numberInput.canPaste,
    "an input type with no selection model (number) is not an editable target",
  );
  expect(classifyEditTarget({ tagName: "INPUT", inputType: "email" }).kind === "none", "email inputs are not editable targets");
  expect(classifyEditTarget({ tagName: "INPUT", inputType: "password" }).kind === "editable", "password inputs are editable targets");
  expect(classifyEditTarget({ tagName: "INPUT", inputType: "frobnicate" }).kind === "editable", "an unknown input type falls back to text");
  expect(classifyEditTarget({ tagName: "INPUT" }).kind === "editable", "a missing input type defaults to text");
}

/* 1f — the baseline Edit matrix (standardEditGroup) ---------------------------- */

{
  const runEdit = () => {};
  const rowsFor = (edit, options = {}) => {
    const registry = createContextMenuRegistry({ baseline: false });
    registry.register(standardEditGroup({ runEdit, ...options }));
    const resolved = registry.resolve(ctxOf(edit));
    return {
      resolved,
      ids: idsOf(resolved),
      row: (id) => resolved.entries.find((entry) => entry.item.id === id)?.item,
    };
  };
  const writable = { kind: "editable", hasSelection: true, selectionLength: 3, canEdit: true, canPaste: true };
  const selected = rowsFor(writable);
  expect(selected.ids.join(",") === "edit.cut,edit.copy,edit.paste,edit.delete", "an editable selection offers Cut/Copy/Paste/Delete in order");
  expect(selected.resolved.entries.every((entry) => !entry.item.disabled), "all four rows are enabled on a writable selection");
  expect(selected.row("edit.cut")?.shortcut === "Ctrl+X", "the shortcut hint is printed on the row");

  const caret = rowsFor({ kind: "editable", canEdit: true, canPaste: true });
  expect(caret.row("edit.cut")?.disabledReason === "Select text first.", "Cut is disabled with a reason without a selection");
  expect(caret.row("edit.copy")?.disabledReason === "Select text to copy.", "Copy explains why it cannot copy without a selection");
  expect(caret.row("edit.paste")?.disabled === false, "Paste is enabled in a writable field with a caret");
  expect(caret.row("edit.delete")?.disabled === true, "Delete is disabled without a selection");

  const readOnly = rowsFor({ kind: "editable", hasSelection: true, selectionLength: 2, canEdit: false, canPaste: false });
  expect(readOnly.row("edit.cut")?.disabledReason === "This field cannot be edited.", "Cut names the read-only field as the reason");
  expect(readOnly.row("edit.copy")?.disabled !== true, "Copy still works in a read-only field");
  expect(readOnly.row("edit.paste")?.disabledReason === "This field is read-only.", "Paste names the read-only field as the reason");
  expect(readOnly.row("edit.delete")?.disabled === true, "Delete is disabled in a read-only field");

  const staticText = rowsFor({ kind: "text-selection", hasSelection: true, selectionLength: 4 });
  expect(staticText.ids.join(",") === "edit.copy" && staticText.row("edit.copy")?.disabled === false, "selected static text offers Copy only");

  expect(rowsFor({ kind: "none" }).resolved.openable === false, "a canvas/object target drops the whole edit section");
  expect(rowsFor(writable, { deferEditable: true }).resolved.openable === false, "deferEditable hides the edit rows from editable targets");
  const deferredStatic = rowsFor({ kind: "text-selection", hasSelection: true, selectionLength: 4 }, { deferEditable: true });
  expect(deferredStatic.row("edit.copy")?.disabled === false, "deferEditable leaves static text Copy available");
  expect(rowsFor({ kind: "editable", canEdit: true, canPaste: true }, { modKey: "Cmd" }).row("edit.copy")?.shortcut === "Cmd+C", "the modifier label is configurable");

  const calls = [];
  const recording = createContextMenuRegistry({ baseline: false });
  recording.register(
    standardEditGroup({
      runEdit: (facts, command) => {
        calls.push(`${facts.kind}:${command}`);
      },
    }),
  );
  for (const entry of recording.resolve(ctxOf(writable)).entries) entry.item.run?.(ctxOf(writable));
  expect(calls.join(",") === "editable:cut,editable:copy,editable:paste,editable:delete", "each edit row runs its own command against the facts");
  expect(STANDARD_EDIT_GROUP_ID === "edit" && STANDARD_EDIT_GROUP_PRIORITY === 100, "the Edit group id/priority are the documented constants");
}

/* 1g — reserved Properties section + baseline group ---------------------------- */

{
  const registry = createContextMenuRegistry();
  expect(registry.groupIds().includes(STANDARD_INSPECT_GROUP_ID), "a default registry reserves the inspect section");
  expect(createContextMenuRegistry({ baseline: false }).groupIds().length === 0, "baseline:false reserves nothing");
  let opened = 0;
  registry.register({
    id: "props",
    items: [
      propertiesItem({
        eligible: (ctx) => ctx.data === "feature",
        run: () => {
          opened += 1;
        },
      }),
      { id: "chart.zoom", group: "chart", label: "Zoom in" },
    ],
  });
  const empty = registry.resolve(ctxOf(undefined, "canvas"));
  const propsEmpty = empty.entries.find((entry) => entry.item.id === "inspect.properties").item;
  expect(propsEmpty.disabled === true, "Properties is present-but-disabled when nothing is eligible (D2)");
  expect(propsEmpty.disabledReason === DEFAULT_PROPERTIES_DISABLED_REASON, "the disabled reason uses the shared default");
  expect(empty.groups[empty.groups.length - 1].id === STANDARD_INSPECT_GROUP_ID, "the inspect section renders last");
  const eligible = registry.resolve(ctxOf(undefined, "feature")).entries.find((entry) => entry.item.id === "inspect.properties").item;
  expect(eligible.disabled === false && !!eligible.run, "an eligible target enables Properties with a handler");
  eligible.run?.(ctxOf(undefined, "feature"));
  expect(opened === 1, "the Properties handler runs when enabled");
  const custom = propertiesItem({ eligible: () => false, run: () => {}, id: "x.props", label: "Object properties", disabledReason: "Nothing selected" });
  expect(custom.id === "x.props" && custom.label === "Object properties" && custom.group === STANDARD_INSPECT_GROUP_ID, "propertiesItem allows id/label overrides and stays in the inspect group");
  expect(STANDARD_INSPECT_GROUP_PRIORITY === 900, "the inspect section priority is the documented constant");
}

/* 2 — core isolation + ARIA/wiring needles ------------------------------------ */

{
  const read = (relative) => fs.readFileSync(path.join(REPO_ROOT, relative), "utf8");
  const coreDir = path.join(REPO_ROOT, "src", "components", "ui", "contextMenu");
  const coreFiles = fs.readdirSync(coreDir).filter((name) => /\.(ts|tsx)$/.test(name));
  expect(coreFiles.length >= 11, `the core folder holds every module (found ${coreFiles.length})`);
  const ALLOWED = [/^react$/, /^\.\/[A-Za-z0-9_.-]+$/, /^\.\.\/cx$/, /^\.\.\/\.\.\/\.\.\/logging$/];
  const FORBIDDEN = ["ChartView", "chartInspect", "RouteProMenuData", "src/chart", "AppContextMenu"];
  for (const name of coreFiles) {
    const source = read(`src/components/ui/contextMenu/${name}`);
    const specifiers = [
      ...source.matchAll(/from\s+"([^"]+)"/g),
      ...source.matchAll(/import\s+"([^"]+)"/g),
      ...source.matchAll(/import\(\s*"([^"]+)"\s*\)/g),
    ].map((match) => match[1]);
    for (const specifier of specifiers) {
      expect(
        ALLOWED.some((rule) => rule.test(specifier)),
        `${name}: import "${specifier}" escapes the template layer`,
      );
    }
    for (const needle of FORBIDDEN) {
      expect(!source.includes(needle), `${name}: must not reference ${needle} (no app knowledge in the core)`);
    }
    expect(
      !source.includes("style={{"),
      `${name}: carries no inline style prop (coordinates travel as CSS custom properties)`,
    );
  }

  const surface = read("src/components/ui/contextMenu/ContextMenuSurface.tsx");
  for (const needle of [
    'role="menu"',
    'role="menuitem"',
    'role="separator"',
    "aria-disabled",
    "aria-activedescendant",
    "aria-haspopup",
    "aria-expanded",
    "getBoundingClientRect",
    "placeContextMenu",
    "preventDefault",
    "ui-context-menu",
    'closest(\'[role="menuitem"]\')',
    'event.key === "Tab"',
    "closeSubmenu()",
    "title={item.disabled ? item.disabledReason : undefined}",
    "title={subItem.disabled ? subItem.disabledReason : undefined}",
  ]) {
    expect(surface.includes(needle), `ContextMenuSurface.tsx must provide ${needle}`);
  }

  const hook = read("src/components/ui/contextMenu/useContextMenu.ts");
  for (const needle of ['"Escape"', '"keydown"', '"mousedown"', '"scroll"', '"blur"', '"resize"', "preventScroll", ".focus(", "document.body", "document.documentElement"]) {
    expect(hook.includes(needle), `useContextMenu.ts must provide ${needle}`);
  }

  const provider = read("src/components/ui/contextMenu/ContextMenuProvider.tsx");
  for (const needle of ["standardEditGroup", "isEditableElement", 'addEventListener("contextmenu"', "event.preventDefault()", "runEditCommand"]) {
    expect(provider.includes(needle), `ContextMenuProvider.tsx must provide ${needle}`);
  }

  const keyboard = read("src/components/ui/contextMenu/keyboard.ts");
  for (const needle of ['"ArrowUp"', '"ArrowDown"', '"Home"', '"End"', '"ArrowRight"', '"ArrowLeft"', '"Enter"', '"Escape"']) {
    expect(keyboard.includes(needle), `keyboard.ts must handle ${needle}`);
  }
}

/* 3 — CSS contract: token-only rules, balanced braces, contrast, stacking ----- */

{
  const read = (relative) => fs.readFileSync(path.join(REPO_ROOT, relative), "utf8");
  const uiCss = stripComments(read("src/components/ui/ui.css"));
  // Walk the top-level blocks the same way `parseBlocks` does, so a rule authored inside another
  // rule (mistakes.md §11) surfaces here instead of in a broken bundled stylesheet.
  const menuRules = [];
  let cursor = 0;
  let balanced = true;
  while (cursor < uiCss.length) {
    const open = uiCss.indexOf("{", cursor);
    if (open === -1) break;
    const selector = uiCss.slice(cursor, open).trim();
    const close = matchingBrace(uiCss, open);
    if (close === -1) {
      balanced = false;
      break;
    }
    if (selector.includes("ui-context-menu")) {
      menuRules.push({ selector, body: uiCss.slice(open + 1, close) });
    }
    cursor = close + 1;
  }
  expect(balanced, "ui.css braces are balanced");
  expect(menuRules.length >= 12, `ui.css declares the context-menu rules (found ${menuRules.length})`);
  for (const rule of menuRules) {
    expect(!rule.body.includes("{"), `ui.css: no rule nested inside "${rule.selector}"`);
    expect(rule.selector.startsWith(".ui-context-menu"), `ui.css: "${rule.selector}" is not a context-menu rule`);
    expect(!/#[0-9a-fA-F]{3,8}\b/.test(rule.body), `ui.css: "${rule.selector}" uses a raw hex colour`);
    expect(!/\b(?:rgba?|hsla?)\(/.test(rule.body), `ui.css: "${rule.selector}" uses a raw rgb/hsl colour`);
  }
  // A disabled row dims its INK only and stays hoverable, so the native `title` reason the surface
  // attaches to it (e.g. Tools → Clear measurement / Combined VRM/EBL) stays readable at full
  // strength — the global tooltip rule (Rule 7; `check:telemetry` scans every sheet for dimmed
  // tooltip surfaces and wrapper-level disabled opacity).
  const disabledItemRule = menuRules.find(
    (rule) => rule.selector === '.ui-context-menu__item[aria-disabled="true"]',
  );
  expect(!!disabledItemRule, "ui.css declares the disabled context-menu row rule");
  expect(
    disabledItemRule?.body.includes("color: var(--text-faint);"),
    "the disabled menu row dims its ink through `color` only",
  );
  for (const forbidden of ["opacity", "filter", "pointer-events", "visibility"]) {
    expect(
      !(disabledItemRule?.body ?? "").includes(forbidden),
      `the disabled menu row must not declare ${forbidden} — its title reason stays readable and hoverable`,
    );
  }
  const rootRule = menuRules.find((rule) => rule.selector === ".ui-context-menu");
  expect(!!rootRule, "ui.css declares .ui-context-menu");
  for (const needle of ["position: fixed", "z-index: 8600", "left: var(--context-menu-x", "top: var(--context-menu-y"]) {
    expect(rootRule?.body.includes(needle), `ui.css: .ui-context-menu must carry ${needle}`);
  }
  const surfaceRule = menuRules.find(
    (rule) => rule.selector.includes("__submenu") && rule.body.includes("var(--surface-card)"),
  );
  expect(!!surfaceRule, "ui.css: the menu surface rule reads --surface-card");
  for (const needle of ["var(--shadow-overlay)", "var(--radius-md)", "var(--border-strong)", "var(--text)"]) {
    expect(surfaceRule?.body.includes(needle), `ui.css: the menu surface must read ${needle}`);
  }

  // The menu must paint above the modal backdrop (measured, not assumed).
  const zIndexOf = (text) => {
    const match = /z-index:\s*(\d+)/.exec(text ?? "");
    return match ? Number(match[1]) : NaN;
  };
  const backdropIndex = zIndexOf(/\.ui-modal-backdrop\s*\{/.exec(uiCss) ? uiCss.slice(uiCss.indexOf(".ui-modal-backdrop")) : "");
  const toastIndex = zIndexOf(/\.ui-toast-region\s*\{/.exec(uiCss) ? uiCss.slice(uiCss.indexOf(".ui-toast-region")) : "");
  expect(
    zIndexOf(rootRule?.body ?? "") > backdropIndex,
    "ui.css: the context menu z-index sits above the modal backdrop",
  );
  expect(
    zIndexOf(rootRule?.body ?? "") > toastIndex,
    "ui.css: the context menu z-index sits above the toast region",
  );

  // Contrast in both theme blocks (tokens only — the same names are remapped in the light block).
  const theme = parseBlocks(read("src/styles/theme.css"), "theme.css");
  const pairs = [
    ["--text", "--surface-card", 4.5, "label ink on the menu surface"],
    ["--danger", "--surface-card", 4.5, "danger ink on the menu surface"],
    ["--text-faint", "--surface-card", 3, "disabled ink stays readable"],
    ["--surface-raised", "--surface-card", 1.1, "the hover fill is distinguishable"],
    ["--border-strong", "--surface-card", 1.5, "the menu rim is visible"],
  ];
  for (const [label, block] of [
    ["dark", theme.get(":root")],
    ["light", theme.get("[data-theme=light]")],
  ]) {
    expect(!!block, `theme.css: the ${label} block exists`);
    for (const [foreground, background, floor, meaning] of pairs) {
      const a = block?.get(foreground);
      const b = block?.get(background);
      const ratio = a && b ? contrastRatio(a, b) : 0;
      expect(
        ratio >= floor,
        `theme.css ${label}: ${foreground} on ${background} is ${ratio.toFixed(2)}:1 (${meaning} needs ≥ ${floor})`,
      );
    }
  }
}

/* 4 — RoutePro adapter: table hygiene + chart wiring --------------------------- */

{
  const read = (relative) => fs.readFileSync(path.join(REPO_ROOT, relative), "utf8");
  const { copyFeatureText, copyPositionText } = await import("../src/chartContextMenu.ts");
  expect(
    copyPositionText(32.99999, -118.2704) === "32°59.999′N 118°16.224′W",
    "copyPositionText prints the fixed-width 0.001′ position pair",
  );
  const sample = copyFeatureText([
    { source_layer: "areas", class_name: "DEPARE", geometry: "Polygon", properties: [{ key: "drval1", value: "5" }], s57: [] },
    { source_layer: "soundings", class_name: "", geometry: "Point", properties: [], s57: [] },
  ]);
  expect(
    sample.includes("areas · DEPARE") && sample.includes("drval1: 5") && sample.includes("soundings"),
    "copyFeatureText writes one block per feature with its facts",
  );

  const table = read("src/contextMenu/chartMenu.ts");
  for (const needle of [
    "ROUTE_PRO_CONTEXT_MENU_TABLE",
    "chart.zoom-in",
    "chart.zoom-out",
    "chart.return-to-chart",
    "chart.reset-view",
    "Reset rotation & pitch",
    "Math.abs(data.bearing) > 0.5 || Math.abs(data.pitch) > 0.5",
    "actions.resetView()",
    "data.archiveId",
    "chart.open-catalog",
    "chart.copy-position",
    "chart.copy-feature",
    "propertiesItem<RouteProMenuData>",
    'disabledReason: "No feature under the pointer"',
    // V013 — Properties over a route waypoint opens the Waypoint Properties modal instead of the
    // prose (`waypointSeqOrder` comes from ChartView's single `matches` array and is the draft index).
    "data.waypointSeqOrder !== null",
    "showWaypointProperties(data.waypointSeqOrder)",
    "(data?.waypointSeqOrder ?? null) !== null",
    'id: "chart.view"',
    'id: "chart.clipboard"',
    'id: "tools"',
    'id: "tools.measure"',
    'label: "Measurement"',
    "submenu:",
    '"Range & Bearing Line"',
    '"Polyline Measure"',
    '"Finish polyline"',
    '"Clear measurement"',
    'disabledReason: () => "No measurement to clear."',
    'startMeasure("range_bearing")',
    'startMeasure("polyline")',
    "finishMeasure()",
    "clearMeasurements()",
    'id: "tools.vrm-ebl"',
    'label: "Combined VRM/EBL"',
    'label: "Clear VRM/EBL"',
    "armVrmEbl()",
    "clearVrmEbl()",
    "VRM_EBL_CLOSE_ITEMS",
    "Close VRM/EBL ${instance.ordinal}",
    "closeVrmEbl(instance.id)",
    "VRM/EBL limit reached",
    '"No VRM/EBL overlay to clear."',
    // V016 — the Route-Build group: present only while building, on the route overlay's gestures.
    'id: "route.add-waypoint"',
    'id: "route.insert-waypoint"',
    'id: "route.delete-waypoint"',
    'id: "route.exit-builder"',
    'label: "Add Waypoint"',
    'label: "Insert Waypoint…"',
    'label: "Delete Waypoint"',
    'label: "Exit Route Builder"',
    "routeBuild.active === true",
    "actions.addWaypointAt(",
    "actions.insertWaypointPrompt(",
    "actions.deleteWaypoint(",
    "actions.exitRouteBuild()",
  ]) {
    expect(table.includes(needle), `src/contextMenu/chartMenu.ts must provide ${needle}`);
  }
  const declaredGroups = new Set([
    ...[...table.matchAll(/id: "(chart\.[a-z]+)"/g)].map((m) => m[1]),
    ...[...table.matchAll(/\{\s*id: "([a-z][a-z.]*)",\s*priority:/g)].map((m) => m[1]),
  ]);
  const itemGroups = [...table.matchAll(/group: "([a-z.]+)"/g)].map((m) => m[1]);
  for (const group of itemGroups) {
    expect(
      declaredGroups.has(group) || group === STANDARD_INSPECT_GROUP_ID,
      `chartMenu.ts: item group "${group}" is neither declared nor the reserved inspect section`,
    );
  }

  const policy = read("src/contextMenu/contextFor.ts");
  for (const needle of ["CONTEXT_MENU_OWNER_ATTRIBUTE", "data-context-menu-owner", "isCollapsed", "focusNode", "containsNode", '{ kind: "selection" }']) {
    expect(policy.includes(needle), `src/contextMenu/contextFor.ts must provide ${needle}`);
  }

  const chartView = read("src/components/ChartView.tsx");
  for (const needle of [
    'map.on("contextmenu", onContextMenu)',
    'map.off("contextmenu", onContextMenu)',
    'map.on("mousedown", onMapMouseDown)',
    'map.on("mousemove", onMapMouseMove)',
    'map.off("mousemove", onMapMouseMove)',
    "data-context-menu-owner",
    "readInspectResult",
    "map.getCanvas()",
    "closeOnMove",
    "map.isMoving()",
    "mapIsRotating(",
    'typeof probe === "function"',
    "RIGHT_CLICK_DRAG_TOLERANCE_PX",
    "RIGHT_CLICK_GUARD_TTL_MS",
    "bearing: map.getBearing()",
    "pitch: map.getPitch()",
    "archiveId: statusRef.current.active",
    "useContextMenu<RouteProMenuData>",
    "chartMenuDataFromHit(",
    // V013 — the waypoint hit travels both ways through the one payload: the chart view reads it
    // from the single `matches` array and the adapter passes the seq order to the modal action.
    "waypointSeqOrder",
    "createMeasureOverlay(",
    "measureOverlayRef",
    "chart-measure",
    "startMeasure: (tool)",
    "finishMeasure: () =>",
    "clearMeasurements",
    "isConsumingClicks()",
    "measurementTagText(",
    "measureOverlayRef.current?.remove(null)",
    "measureOverlayRef.current?.remove(scratchpadPolylineId)",
    "onClose={closeScratchpad}",
    "measure: measureOverlayRef.current?.getSummary() ?? EMPTY_MEASURE_SUMMARY",
    "createVrmEblOverlay(",
    "vrm-ebl",
    "armVrmEbl: () =>",
    "clearVrmEbl: () =>",
    "closeVrmEbl: (id) =>",
    "vrmEblMenuState(",
    "beginHandleDrag(",
    "beginPanelDrag(",
    "VrmEblLayer",
  ]) {
    expect(chartView.includes(needle), `ChartView.tsx must wire the context menu (${needle})`);
  }
  // Runtime-safety regression guard: the context-menu path may only call camera-state methods the
  // shipped MapLibre build actually carries (`isMoving` / `isRotating`). `isFacing` and `isEasing`
  // are absent from the bundle (measured in node_modules/maplibre-gl/dist/maplibre-gl.mjs) and one
  // of them crashed `onContextMenu` at runtime — neither may creep back into any source file.
  const walk = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)],
    );
  for (const file of walk(path.join(REPO_ROOT, "src")).filter((name) => /\.(ts|tsx)$/.test(name))) {
    const source = fs.readFileSync(file, "utf8");
    for (const banned of ["isFacing", "isEasing"]) {
      expect(
        !source.includes(banned),
        `${path.relative(REPO_ROOT, file)} must not reference ${banned} (absent from the MapLibre build)`,
      );
    }
  }
  const queries = chartView.split("queryRenderedFeatures").length - 1;
  expect(queries === 1, `ChartView.tsx keeps a single queryRenderedFeatures call (found ${queries})`);
  expect(read("src/App.tsx").includes("<AppContextMenu"), "App.tsx mounts the context-menu provider");
  expect(read("src/SettingsWindow.tsx").includes("<AppContextMenu"), "SettingsWindow.tsx mounts the context-menu provider");
}

/* report ------------------------------------------------------------------------ */

if (problems.length > 0) {
  console.error("Context menu gate FAILED:");
  for (const problem of problems) console.error(`  • ${problem}`);
  process.exit(1);
}
console.log(`Context menu gate OK — ${checks} unit checks passed.`);
