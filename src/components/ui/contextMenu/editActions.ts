/**
 * ContextMenu edit actions — the DOM half of the baseline Edit contract.
 *
 * Only reached when an adapter opts into replacing the WebView's native menu on editable targets
 * (`nativeOnEditable: false`, decision D1).  The default defers to the native menu, which is the
 * only path that guarantees paste, IME and the undo stack in WebView2/WebKit.
 *
 * Every command returns an honest outcome — a refused clipboard read is reported, never swallowed
 * (Rule 8).  Nothing here reads a file or calls a command (Rules 1/2).
 */
import type { ContextMenuEditFacts } from "./types.ts";
import type { EditCommand } from "./standardGroups.ts";

export interface EditOutcome {
  readonly ok: boolean;
  readonly reason?: string;
}

/** The selection the menu interrupted, captured BEFORE the menu took focus. */
export interface EditSelectionSnapshot {
  readonly selectionStart: number | null;
  readonly selectionEnd: number | null;
  readonly range: Range | null;
}

export const EMPTY_EDIT_SNAPSHOT: EditSelectionSnapshot = {
  selectionStart: null,
  selectionEnd: null,
  range: null,
};

function failure(reason: string): EditOutcome {
  return { ok: false, reason };
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function currentRange(): Range | null {
  const selection = typeof window === "undefined" ? null : window.getSelection();
  if (!selection || selection.rangeCount === 0) return null;
  return selection.getRangeAt(0).cloneRange();
}

export function captureEditSnapshot(facts: ContextMenuEditFacts): EditSelectionSnapshot {
  const element = facts.element;
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    try {
      return { selectionStart: element.selectionStart, selectionEnd: element.selectionEnd, range: null };
    } catch {
      return EMPTY_EDIT_SNAPSHOT;
    }
  }
  if (facts.kind === "editable" || facts.kind === "text-selection") {
    return { selectionStart: null, selectionEnd: null, range: currentRange() };
  }
  return EMPTY_EDIT_SNAPSHOT;
}

function restoreSelection(facts: ContextMenuEditFacts, snapshot: EditSelectionSnapshot): void {
  const element = facts.element;
  if (element instanceof HTMLElement && document.activeElement !== element) {
    element.focus({ preventScroll: true });
  }
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    const start = snapshot.selectionStart ?? element.selectionStart ?? 0;
    const end = snapshot.selectionEnd ?? element.selectionEnd ?? start;
    try {
      element.setSelectionRange(start, end);
    } catch {
      // Input types without a selection model — the command below reports honestly instead.
    }
    return;
  }
  if (snapshot.range) {
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(snapshot.range);
  }
}

function selectedTextOf(element: Element | null): string {
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    try {
      const start = element.selectionStart ?? 0;
      const end = element.selectionEnd ?? start;
      return element.value.slice(start, end);
    } catch {
      return "";
    }
  }
  return window.getSelection()?.toString() ?? "";
}

function runExec(command: "cut" | "copy" | "delete" | "insertText", value?: string): boolean {
  try {
    return document.execCommand(command, false, value);
  } catch {
    return false;
  }
}

function replaceFieldRange(field: HTMLInputElement | HTMLTextAreaElement, text: string): void {
  const prototype =
    field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
  const start = field.selectionStart ?? field.value.length;
  const end = field.selectionEnd ?? start;
  const next = `${field.value.slice(0, start)}${text}${field.value.slice(end)}`;
  if (setter) setter.call(field, next);
  else field.value = next;
  const caret = start + text.length;
  try {
    field.setSelectionRange(caret, caret);
  } catch {
    // Non-text input — no caret to restore.
  }
  // The native setter bypasses React's value tracker; the input event is what makes the field honest.
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

function deleteSelection(facts: ContextMenuEditFacts, snapshot: EditSelectionSnapshot): boolean {
  const element = facts.element;
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    if ((element.selectionStart ?? 0) === (element.selectionEnd ?? 0)) return false;
    replaceFieldRange(element, "");
    return true;
  }
  if (element instanceof HTMLElement && element.isContentEditable) {
    if (!snapshot.range || snapshot.range.collapsed) return false;
    snapshot.range.deleteContents();
    element.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  }
  return false;
}

function insertTextFallback(element: HTMLElement, text: string, snapshot: EditSelectionSnapshot): void {
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    replaceFieldRange(element, text);
    return;
  }
  if (!snapshot.range) return;
  snapshot.range.deleteContents();
  const node = document.createTextNode(text);
  snapshot.range.insertNode(node);
  snapshot.range.setStartAfter(node);
  snapshot.range.collapse(true);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(snapshot.range);
  element.dispatchEvent(new Event("input", { bubbles: true }));
}

async function writeClipboard(text: string): Promise<EditOutcome> {
  try {
    await navigator.clipboard.writeText(text);
    return { ok: true };
  } catch (err) {
    return failure(`The clipboard refused the copy (${message(err)}).`);
  }
}

async function readClipboard(): Promise<{ text: string | null; reason?: string }> {
  try {
    return { text: await navigator.clipboard.readText() };
  } catch (err) {
    return {
      text: null,
      reason: `The clipboard could not be read (${message(err)}). Press Ctrl+V to paste.`,
    };
  }
}

export async function runEditCommand(
  facts: ContextMenuEditFacts,
  command: EditCommand,
  snapshot: EditSelectionSnapshot = EMPTY_EDIT_SNAPSHOT,
): Promise<EditOutcome> {
  const element = facts.element;
  try {
    switch (command) {
      case "copy": {
        restoreSelection(facts, snapshot);
        if (facts.kind === "editable" && runExec("copy")) return { ok: true };
        const selected = selectedTextOf(element);
        if (selected.length === 0) return failure("Nothing is selected to copy.");
        return await writeClipboard(selected);
      }
      case "cut": {
        if (facts.kind !== "editable" || !(element instanceof HTMLElement)) {
          return failure("Cut needs an editable field.");
        }
        restoreSelection(facts, snapshot);
        const selected = selectedTextOf(element);
        if (runExec("cut")) return { ok: true };
        if (selected.length === 0) return failure("Select text to cut.");
        const copied = await writeClipboard(selected);
        if (!copied.ok) return copied;
        return deleteSelection(facts, snapshot) ? { ok: true } : failure("The selection could not be removed.");
      }
      case "delete": {
        if (facts.kind !== "editable" || !(element instanceof HTMLElement)) {
          return failure("Delete needs an editable field.");
        }
        restoreSelection(facts, snapshot);
        if (runExec("delete")) return { ok: true };
        return deleteSelection(facts, snapshot) ? { ok: true } : failure("The selection could not be removed.");
      }
      case "paste": {
        if (facts.kind !== "editable" || !(element instanceof HTMLElement)) {
          return failure("Paste needs an editable field.");
        }
        restoreSelection(facts, snapshot);
        const clipboard = await readClipboard();
        if (clipboard.text === null) {
          return failure(clipboard.reason ?? "The clipboard could not be read.");
        }
        if (!runExec("insertText", clipboard.text)) {
          insertTextFallback(element, clipboard.text, snapshot);
        }
        return { ok: true };
      }
      default:
        return failure("Unknown edit command.");
    }
  } catch (err) {
    return failure(`The edit command failed (${message(err)}).`);
  }
}
