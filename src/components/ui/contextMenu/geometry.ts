/**
 * ContextMenu geometry — pure viewport clamping for a menu anchored at a pointer.
 *
 * Prefers opening down-right of the anchor; flips to the left / upward when the menu would cross
 * the viewport edge, and clamps to `margin` when a flip overshoots (including a menu larger than
 * the viewport, which the surface then scrolls internally).  No DOM, no React — unit-tested
 * through `npm run check:menu`.
 */
import type { ContextMenuPoint, ContextMenuSize } from "./types.ts";

/** Inset from every viewport edge (`--space-2`, 8 px). */
export const MENU_VIEWPORT_MARGIN = 8;

export interface ContextMenuPlacement {
  readonly x: number;
  readonly y: number;
  readonly flippedX: boolean;
  readonly flippedY: boolean;
}

function finite(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

function placeAxis(
  anchor: number,
  extent: number,
  viewportExtent: number,
  margin: number,
): { readonly position: number; readonly flipped: boolean } {
  const max = Math.max(margin, viewportExtent - extent - margin);
  let position = anchor;
  let flipped = false;
  if (position + extent + margin > viewportExtent) {
    position = anchor - extent;
    flipped = true;
  }
  if (position < margin) position = margin;
  if (position > max) position = max;
  return { position: Math.round(position), flipped };
}

export function placeContextMenu(
  anchor: ContextMenuPoint,
  size: ContextMenuSize,
  viewport: ContextMenuSize,
  margin: number = MENU_VIEWPORT_MARGIN,
): ContextMenuPlacement {
  const gap = Number.isFinite(margin) && margin >= 0 ? margin : MENU_VIEWPORT_MARGIN;
  const horizontal = placeAxis(
    finite(anchor.x),
    Math.max(0, finite(size.width)),
    Math.max(0, finite(viewport.width)),
    gap,
  );
  const vertical = placeAxis(
    finite(anchor.y),
    Math.max(0, finite(size.height)),
    Math.max(0, finite(viewport.height)),
    gap,
  );
  return {
    x: horizontal.position,
    y: vertical.position,
    flippedX: horizontal.flipped,
    flippedY: vertical.flipped,
  };
}