/**
 * chartPointerChrome.ts — shared pointer-chrome ownership for the chart's task overlays.
 *
 * The measurement tools and the Combined VRM/EBL tool both show the MapLibre crosshair and suspend
 * double-click zoom while they are active.  They can hand over within one gesture (choosing
 * Measure while VRM/EBL placement is armed, or the reverse), so each adapter cannot own the canvas
 * state alone: an owner set per map keeps the crosshair while ANY owner is active, and restores
 * double-click zoom only when the LAST owner leaves — and only when this helper was the one that
 * disabled an enabled handler (an externally disabled handler stays disabled).
 */
import type { Map as MapLibreMap } from "maplibre-gl";
import { describeThrowable, logDebug } from "./logging";

export type PointerChromeOwner = "measure" | "vrm-ebl";

interface ChromeState {
  readonly owners: Set<PointerChromeOwner>;
  disabledZoom: boolean;
}

const STATES = new WeakMap<MapLibreMap, ChromeState>();

function stateFor(map: MapLibreMap): ChromeState {
  const existing = STATES.get(map);
  if (existing) return existing;
  const created: ChromeState = { owners: new Set(), disabledZoom: false };
  STATES.set(map, created);
  return created;
}

/** Marks an overlay active: shows the crosshair and suspends double-click zoom (once). */
export function acquireMapChrome(map: MapLibreMap, owner: PointerChromeOwner): void {
  const state = stateFor(map);
  if (state.owners.has(owner)) return;
  state.owners.add(owner);
  map.getContainer().classList.add("maplibregl-crosshair");
  if (!state.disabledZoom && map.doubleClickZoom.isEnabled()) {
    map.doubleClickZoom.disable();
    state.disabledZoom = true;
  }
}

/** Releases one owner; the canvas is restored only when the last owner leaves. */
export function releaseMapChrome(map: MapLibreMap, owner: PointerChromeOwner): void {
  const state = STATES.get(map);
  if (!state || !state.owners.delete(owner)) return;
  if (state.owners.size > 0) return;
  try {
    map.getContainer().classList.remove("maplibregl-crosshair");
    if (state.disabledZoom) {
      map.doubleClickZoom.enable();
      state.disabledZoom = false;
    }
  } catch (err: unknown) {
    // A map mid-teardown has no interactive handlers left to restore; the record explains why.
    logDebug(`[chart] pointer chrome release skipped: ${describeThrowable(err)}`);
  }
  STATES.delete(map);
}
