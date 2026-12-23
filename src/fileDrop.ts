/**
 * fileDrop.ts — the webview-wide OS drop channel, narrowed to one element's rectangle.
 *
 * `safeDragDrop` (`src/ipc.ts`) reports every drag event for the whole webview: an OS drop is
 * the only way the front end learns the absolute path the backend needs, and nothing in the event
 * says which part of the window the pointer was over.  A caller therefore hands this hook the
 * element that IS its drop zone (`zoneRef`), and a drop counts only when the pointer is inside
 * that rectangle.  The event position is scaled by `devicePixelRatio`: WebView2 reports device
 * pixels, `getBoundingClientRect` returns CSS pixels.
 *
 * Two surfaces share this hook — the catalog modal's specialty drop zone and the pipeline
 * dialog's specialty panel — so the coordinate maths and the subscribe/unsubscribe lifetime live
 * once (Rule 12).
 */
import { useEffect, useRef, useState, type RefObject } from "react";

import { safeDragDrop } from "./ipc";

/** What a caller renders from: the zone to attach, and whether a drag is hovering it. */
export interface FileDropZone {
  /** Attach to the element that accepts the drop (it also bounds the hover cue). */
  zoneRef: RefObject<HTMLDivElement | null>;
  /** True while a drag is over the zone — callers show a release hint. */
  dragActive: boolean;
}

export interface FileDropZoneOptions {
  /** Called with the first non-empty path of a drop that landed inside the zone. */
  onDrop: (path: string) => void;
  /** False refuses the drop (a stage is running): `onBlocked` runs instead of `onDrop`. */
  enabled: boolean;
  /** Optional honest cue for a refused drop. */
  onBlocked?: () => void;
}

export function useFileDropZone({ onDrop, enabled, onBlocked }: FileDropZoneOptions): FileDropZone {
  const zoneRef = useRef<HTMLDivElement | null>(null);
  const [dragActive, setDragActive] = useState(false);
  /** Latest callbacks for the once-subscribed listener — no resubscribe per render. */
  const live = useRef({ onDrop, enabled, onBlocked });
  useEffect(() => {
    live.current = { onDrop, enabled, onBlocked };
  });

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    const isInside = (position: { x: number; y: number } | undefined): boolean => {
      const zone = zoneRef.current;
      if (!zone || !position) return false;
      const rect = zone.getBoundingClientRect();
      const scale = window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
      const x = position.x / scale;
      const y = position.y / scale;
      return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
    };
    void safeDragDrop((event) => {
      if (disposed) return;
      if (event.type === "leave") {
        setDragActive(false);
        return;
      }
      if (event.type === "enter" || event.type === "over") {
        setDragActive(isInside(event.position));
        return;
      }
      setDragActive(false);
      if (!isInside(event.position)) return;
      const dropped = event.paths.find((entry) => entry.length > 0);
      if (!dropped) return;
      if (!live.current.enabled) {
        live.current.onBlocked?.();
        return;
      }
      live.current.onDrop(dropped);
    }).then((off) => {
      if (disposed) off();
      else unlisten = off;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  return { zoneRef, dragActive };
}
