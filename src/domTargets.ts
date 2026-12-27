/**
 * DOM target predicates shared by the chart overlays' pointer and keyboard handlers.
 *
 * A pointer press or key event that lands on a control belongs to that control: a drag, a tool
 * shortcut or a scratchpad header must never swallow it.  One implementation so the measurement
 * overlay, the VRM/EBL overlay and the polyline scratchpad agree on what "activatable" means.
 */
export function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest('input, textarea, select, [contenteditable="true"]') !== null
  );
}

export function isActivatableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest('button, a, input, textarea, select, summary, [contenteditable="true"]') !== null
  );
}
