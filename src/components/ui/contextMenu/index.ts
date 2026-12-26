/**
 * ContextMenu — the generic, table-driven right-click menu (Rule 7).
 *
 * Public surface of the template layer: import through the Watermelon UI barrel
 * (`src/components/ui/index.ts`), never deep.
 */
export type {
  ContextMenuContext,
  ContextMenuController,
  ContextMenuEditFacts,
  ContextMenuEditKind,
  ContextMenuItem,
  ContextMenuGroup,
  ContextMenuModifiers,
  ContextMenuOpenEvent,
  ContextMenuOpenRequest,
  ContextMenuPoint,
  ContextMenuRegistry,
  ContextMenuSize,
  ContextMenuTable,
  ResolvedContextMenu,
  ResolvedContextMenuEntry,
  ResolvedContextMenuGroup,
  ResolvedContextMenuItem,
} from "./types.ts";

export {
  DEFAULT_ITEM_PRIORITY,
  IMPLICIT_GROUP_PRIORITY,
  UNACTIONABLE_ITEM_REASON,
  createContextMenuRegistry,
} from "./registry.ts";

export { MENU_VIEWPORT_MARGIN, placeContextMenu, type ContextMenuPlacement } from "./geometry.ts";

export {
  firstEnabledIndex,
  lastEnabledIndex,
  resolveMenuKey,
  type MenuKeyAction,
  type MenuKeyState,
} from "./keyboard.ts";

export {
  KNOWN_INPUT_TYPES,
  SELECTION_CAPABLE_INPUT_TYPES,
  classifyEditTarget,
  describeEditFacts,
  isEditableElement,
  isSelectionCapableInputType,
  rangeWithinElement,
  type EditTargetClassification,
  type EditTargetDescriptor,
} from "./editTarget.ts";

export {
  DEFAULT_PROPERTIES_DISABLED_REASON,
  STANDARD_EDIT_GROUP_ID,
  STANDARD_EDIT_GROUP_PRIORITY,
  STANDARD_EDIT_TABLE_ID,
  STANDARD_INSPECT_GROUP_ID,
  STANDARD_INSPECT_GROUP_PRIORITY,
  propertiesItem,
  standardEditGroup,
  type EditCommand,
  type EditRunner,
  type PropertiesItemOptions,
  type StandardEditOptions,
} from "./standardGroups.ts";

export {
  EMPTY_EDIT_SNAPSHOT,
  captureEditSnapshot,
  runEditCommand,
  type EditOutcome,
  type EditSelectionSnapshot,
} from "./editActions.ts";

export { ContextMenuSurface, type ContextMenuSurfaceProps } from "./ContextMenuSurface.tsx";
export { ContextMenuProvider, type ContextMenuProviderProps } from "./ContextMenuProvider.tsx";
export {
  ContextMenuRuntimeContext,
  useContextMenu,
  useContextMenuState,
  type ContextMenuRuntime,
  type OpenContextMenu,
} from "./useContextMenu.ts";