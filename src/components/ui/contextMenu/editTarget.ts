/**
 * ContextMenu edit-target classification (the baseline Edit contract).
 *
 * `classifyEditTarget` is pure (a descriptor in, the facts out) so every row of the baseline
 * matrix is unit-tested without a DOM; `describeEditFacts` is the thin DOM adapter the host calls
 * once at open time.  Nothing here reads a file, a command or a capability.
 */
import type { ContextMenuEditFacts, ContextMenuEditKind } from "./types.ts";

/**
 * `input[type]` values whose text selection model exists — the allow-list.  An `<input>` outside
 * this set (and known to the standard) has no text target at all: its `selectionStart` throws, so
 * the edit commands must never be offered for it.
 */
export const SELECTION_CAPABLE_INPUT_TYPES: ReadonlyArray<string> = [
  "text",
  "search",
  "url",
  "tel",
  "password",
];

/** Every `input[type]` the HTML standard defines; an unrecognised value falls back to `text`. */
export const KNOWN_INPUT_TYPES: ReadonlyArray<string> = [
  "button",
  "checkbox",
  "color",
  "date",
  "datetime-local",
  "email",
  "file",
  "hidden",
  "image",
  "month",
  "number",
  "password",
  "radio",
  "range",
  "reset",
  "search",
  "submit",
  "tel",
  "text",
  "time",
  "url",
  "week",
];

/** Whether an `<input>` of this type carries a text selection model (missing / unknown → yes). */
export function isSelectionCapableInputType(inputType: string | undefined): boolean {
  const type = (inputType ?? "").trim().toLowerCase();
  if (type === "" || SELECTION_CAPABLE_INPUT_TYPES.includes(type)) return true;
  return !KNOWN_INPUT_TYPES.includes(type);
}

export interface EditTargetDescriptor {
  readonly tagName: string;
  readonly inputType?: string;
  readonly isContentEditable?: boolean;
  readonly disabled?: boolean;
  readonly readOnly?: boolean;
  readonly selectionLength?: number;
  readonly hasTextSelection?: boolean;
}

export interface EditTargetClassification {
  readonly kind: ContextMenuEditKind;
  readonly hasSelection: boolean;
  readonly selectionLength: number;
  readonly canEdit: boolean;
  readonly canPaste: boolean;
}

export function classifyEditTarget(descriptor: EditTargetDescriptor): EditTargetClassification {
  const tag = (descriptor.tagName ?? "").toUpperCase();
  const editable =
    tag === "TEXTAREA" ||
    (tag === "INPUT" && isSelectionCapableInputType(descriptor.inputType)) ||
    descriptor.isContentEditable === true;
  const canEdit = editable && descriptor.disabled !== true && descriptor.readOnly !== true;
  const rawLength = Math.max(0, Math.trunc(descriptor.selectionLength ?? 0));
  if (editable) {
    return {
      kind: "editable",
      hasSelection: rawLength > 0,
      selectionLength: rawLength,
      canEdit,
      canPaste: canEdit,
    };
  }
  const hasStatic = descriptor.hasTextSelection === true && rawLength > 0;
  return {
    kind: hasStatic ? "text-selection" : "none",
    hasSelection: hasStatic,
    selectionLength: hasStatic ? rawLength : 0,
    canEdit: false,
    canPaste: false,
  };
}

function readWindowSelection(): Selection | null {
  if (typeof window === "undefined") return null;
  return window.getSelection();
}

/** The live selection's first range, or null when there is none (never throws). */
function rangeOf(selection: Selection): Range | null {
  try {
    return selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
  } catch {
    return null;
  }
}

/**
 * Selection ownership: a range belongs to `element` only when its common ancestor lives inside
 * it.  A selection elsewhere in the document must never be treated as this field's selection.
 */
export function rangeWithinElement(element: Element, range: Range | null): boolean {
  if (!range) return false;
  const container = range.commonAncestorContainer;
  return container === element || element.contains(container);
}

/**
 * Whether the window selection touches `element`: either endpoint inside it, or any part of the
 * range contained by it — a multi-element selection right-clicked on its focus end still counts.
 */
function selectionTouchesElement(element: Element | null, selection: Selection | null): boolean {
  if (!selection || selection.isCollapsed) return false;
  if (element === null) return true;
  const anchor = selection.anchorNode;
  const focus = selection.focusNode;
  if (anchor !== null && (anchor === element || element.contains(anchor))) return true;
  if (focus !== null && (focus === element || element.contains(focus))) return true;
  try {
    return selection.containsNode(element, true);
  } catch {
    return false;
  }
}

function describeElement(element: Element): EditTargetDescriptor {
  const tag = element.tagName;
  const html = element as HTMLElement;
  const input = element as HTMLInputElement;
  let selectionLength = 0;
  if (tag === "INPUT" || tag === "TEXTAREA") {
    try {
      const start = input.selectionStart ?? 0;
      const end = input.selectionEnd ?? 0;
      selectionLength = Math.abs(end - start);
    } catch {
      // Input types without a text selection model throw on `selectionStart` — treat as no selection.
      selectionLength = 0;
    }
  }
  return {
    tagName: tag,
    inputType: tag === "INPUT" ? input.type : undefined,
    isContentEditable: html.isContentEditable === true,
    disabled: "disabled" in html ? Boolean((html as { disabled?: boolean }).disabled) : false,
    readOnly: "readOnly" in html ? Boolean((html as { readOnly?: boolean }).readOnly) : false,
    selectionLength,
  };
}

export function isEditableElement(element: Element | null): boolean {
  if (!element) return false;
  return classifyEditTarget(describeElement(element)).kind === "editable";
}

/**
 * The edit facts for one right-click.  Computed ONCE at open time and carried on the context, so
 * no predicate re-reads the DOM.
 */
export function describeEditFacts(
  element: Element | null,
  selection: Selection | null = readWindowSelection(),
): ContextMenuEditFacts {
  if (element) {
    const descriptor = describeElement(element);
    if (classifyEditTarget(descriptor).kind === "editable") {
      // A contenteditable host counts the live selection ONLY when it lives inside the host — a
      // selection elsewhere in the document must never offer Cut / Delete against this field.
      const liveLength = descriptor.isContentEditable
        ? selection &&
          !selection.isCollapsed &&
          rangeWithinElement(element, rangeOf(selection))
          ? selection.toString().length
          : 0
        : (descriptor.selectionLength ?? 0);
      return { ...classifyEditTarget({ ...descriptor, selectionLength: liveLength }), element };
    }
    const staticLength =
      selection && selectionTouchesElement(element, selection) ? selection.toString().length : 0;
    return {
      ...classifyEditTarget({
        ...descriptor,
        hasTextSelection: staticLength > 0,
        selectionLength: staticLength,
      }),
      element,
    };
  }
  const length = selection && !selection.isCollapsed ? selection.toString().length : 0;
  return {
    ...classifyEditTarget({
      tagName: "BODY",
      hasTextSelection: length > 0,
      selectionLength: length,
    }),
    element: null,
  };
}