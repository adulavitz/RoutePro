/**
 * ContextMenu edit-target classification (the baseline Edit contract).
 *
 * `classifyEditTarget` is pure (a descriptor in, the facts out) so every row of the baseline
 * matrix is unit-tested without a DOM; `describeEditFacts` is the thin DOM adapter the host calls
 * once at open time.  Nothing here reads a file, a command or a capability.
 */
import type { ContextMenuEditFacts, ContextMenuEditKind } from "./types.ts";

/** Input types with no text selection model — never an editable target. */
export const NON_TEXT_INPUT_TYPES: ReadonlyArray<string> = [
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
];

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
  const type = (descriptor.inputType ?? "text").toLowerCase();
  const editable =
    tag === "TEXTAREA" ||
    (tag === "INPUT" && !NON_TEXT_INPUT_TYPES.includes(type)) ||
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
      const liveLength = descriptor.isContentEditable
        ? (selection ? selection.toString().length : 0)
        : (descriptor.selectionLength ?? 0);
      return { ...classifyEditTarget({ ...descriptor, selectionLength: liveLength }), element };
    }
    const anchor = selection?.anchorNode ?? null;
    const inside = anchor !== null && (element === anchor || element.contains(anchor));
    const staticLength =
      inside && selection && !selection.isCollapsed ? selection.toString().length : 0;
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