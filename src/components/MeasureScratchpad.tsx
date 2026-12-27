/**
 * MeasureScratchpad — the floating polyline scratchpad modal.
 *
 * Logs one row per committed leg (`S1`, `S2`, …) with its bearing and range in fixed `tabular-nums`
 * columns, the running total at the bottom, a `Finish` action for the active polyline draft and a
 * `Copy for Excel` TSV export (header + one row per leg + Total row).  It is a sibling of the
 * MapLibre container, rendered only from approved primitives (`Card`, `Button`), draggable from its
 * header and clamped inside `.chart-view__map-frame`.  Position is written imperatively as two CSS
 * custom properties (`--measure-scratchpad-x` / `-y`) in the same discipline as the VRM/EBL panels —
 * no inline style prop exists in JSX and no raw colour literal lives in CSS.
 */
import {
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";

import {
  formatMeasureDistance,
  polylineScratchpadRows,
  polylineScratchpadTsv,
  type MeasureLeg,
} from "../chartMeasure";
import { TELEMETRY_PLACEHOLDER } from "../chartTelemetry";
import { isActivatableTarget } from "../domTargets";
import { describeThrowable, logDebug, logWarn } from "../logging";
import type { DistanceUnit } from "../types";
import { Button, Card } from "./ui";

/** Fallback inset when the frame does not expose `--space-2` (it always does in the app). */
const SCRATCHPAD_MARGIN_PX = 8;

function cssPx(element: Element, property: string): number {
  const raw = getComputedStyle(element).getPropertyValue(property);
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) && value >= 0 ? value : SCRATCHPAD_MARGIN_PX;
}

export interface MeasureScratchpadProps {
  /** The committed legs of the polyline being logged (draft legs or the last completed polyline). */
  readonly legs: readonly MeasureLeg[];
  readonly totalMetres: number;
  readonly unit: DistanceUnit;
  /** True when a polyline draft has at least one leg and `Finish` can commit it. */
  readonly canFinish: boolean;
  /** The chart frame the modal clamps to (ChartView's map-frame ref). */
  readonly frameRef: RefObject<HTMLDivElement | null>;
  readonly onFinish: () => void;
  /** Closes the scratchpad and removes its associated polyline (ChartView's closeScratchpad). */
  readonly onClose: () => void;
  /** Honest acknowledgement when a clipboard write is refused (a status message). */
  readonly onNotify: (reason: string) => void;
}

interface ScratchpadDrag {
  readonly pointerId: number;
  readonly startClientX: number;
  readonly startClientY: number;
  readonly startX: number;
  readonly startY: number;
}

export function MeasureScratchpad({
  legs,
  totalMetres,
  unit,
  canFinish,
  frameRef,
  onFinish,
  onClose,
  onNotify,
}: MeasureScratchpadProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<ScratchpadDrag | null>(null);
  const posRef = useRef<{ x: number; y: number } | null>(null);
  const [copiedTsv, setCopiedTsv] = useState<string | null>(null);

  const rows = polylineScratchpadRows(legs, unit);
  const tsv = polylineScratchpadTsv(legs, totalMetres, unit);
  const canCopy = rows.length > 0;
  const totalText = canCopy ? formatMeasureDistance(totalMetres, unit) : TELEMETRY_PLACEHOLDER;

  function applyPosition(x: number, y: number): void {
    const root = rootRef.current;
    if (!root) return;
    root.style.setProperty("--measure-scratchpad-x", `${Math.round(x)}px`);
    root.style.setProperty("--measure-scratchpad-y", `${Math.round(y)}px`);
    root.dataset.positioned = "true";
  }

  function placeAt(x: number, y: number): void {
    const root = rootRef.current;
    const frame = frameRef.current;
    if (!root || !frame) return;
    const frameRect = frame.getBoundingClientRect();
    const margin = cssPx(frame, "--space-2");
    const maxX = Math.max(margin, frameRect.width - root.offsetWidth - margin);
    const maxY = Math.max(margin, frameRect.height - root.offsetHeight - margin);
    const clamped = {
      x: Math.min(maxX, Math.max(margin, x)),
      y: Math.min(maxY, Math.max(margin, y)),
    };
    posRef.current = clamped;
    applyPosition(clamped.x, clamped.y);
  }

  // The modal mounts when the polyline tool starts: place it at the frame's upper-left inset and
  // keep it clamped as the frame resizes or the row list grows (a leg added near the bottom edge
  // would otherwise push the actions out of the frame).
  useLayoutEffect(() => {
    const root = rootRef.current;
    const frame = frameRef.current;
    if (!root || !frame) return undefined;
    const margin = cssPx(frame, "--space-2");
    placeAt(margin, margin);
    const observer = new ResizeObserver(() => {
      const current = posRef.current;
      if (current) placeAt(current.x, current.y);
    });
    observer.observe(frame);
    observer.observe(root);
    return () => observer.disconnect();
    // Empty deps on purpose: refs are stable and the effect owns the first placement only.
  }, []);

  function handleHeadPointerDown(event: ReactPointerEvent<HTMLDivElement>): void {
    if (event.button !== 0 || dragRef.current !== null) return;
    if (isActivatableTarget(event.target)) return;
    const current = posRef.current;
    if (!current) return;
    event.preventDefault();
    event.stopPropagation();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch (err: unknown) {
      logDebug(`[measure] scratchpad pointer capture unavailable: ${describeThrowable(err)}`);
    }
    dragRef.current = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startX: current.x,
      startY: current.y,
    };
  }

  function handleHeadPointerMove(event: ReactPointerEvent<HTMLDivElement>): void {
    const drag = dragRef.current;
    if (!drag || event.pointerId !== drag.pointerId) return;
    placeAt(
      drag.startX + (event.clientX - drag.startClientX),
      drag.startY + (event.clientY - drag.startClientY),
    );
  }

  function handleHeadPointerEnd(event: ReactPointerEvent<HTMLDivElement>): void {
    const drag = dragRef.current;
    if (!drag || event.pointerId !== drag.pointerId) return;
    dragRef.current = null;
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch (err: unknown) {
      logDebug(`[measure] scratchpad pointer release skipped: ${describeThrowable(err)}`);
    }
  }

  /** A capture lost without a pointerup (window blur, OS gesture) must not leave a stuck drag. */
  function handleHeadLostCapture(event: ReactPointerEvent<HTMLDivElement>): void {
    if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null;
  }

  async function copyForExcel(): Promise<void> {
    if (!canCopy) return;
    try {
      await navigator.clipboard.writeText(tsv);
      setCopiedTsv(tsv);
    } catch (err: unknown) {
      const reason = `The clipboard refused the copy (${describeThrowable(err)}).`;
      logWarn(`[measure] ${reason}`);
      onNotify(reason);
    }
  }

  return (
    <div
      className="measure-scratchpad"
      ref={rootRef}
      role="dialog"
      aria-label="Polyline scratchpad"
      data-measure-scratchpad="true"
    >
      <Card variant="plain" padding="sm" className="measure-scratchpad__card">
        <div
          className="measure-scratchpad__head"
          onPointerDown={handleHeadPointerDown}
          onPointerMove={handleHeadPointerMove}
          onPointerUp={handleHeadPointerEnd}
          onPointerCancel={handleHeadPointerEnd}
          onLostPointerCapture={handleHeadLostCapture}
        >
          <span className="measure-scratchpad__title">Polyline scratchpad</span>
          <Button
            variant="icon"
            size="sm"
            aria-label="Close polyline scratchpad and remove polyline"
            title="Close and remove polyline"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={onClose}
          >
            <span aria-hidden="true">×</span>
          </Button>
        </div>
        <div className="measure-scratchpad__rows">
          {rows.length === 0 ? (
            <p className="measure-scratchpad__empty">
              No legs yet — click the chart to place the first point.
            </p>
          ) : (
            <>
              <div
                className="measure-scratchpad__row measure-scratchpad__row--head"
                aria-hidden="true"
              >
                <span>Leg</span>
                <span>Bearing</span>
                <span>Range</span>
              </div>
              {rows.map((row) => (
                <div className="measure-scratchpad__row" key={row.label}>
                  <span className="measure-scratchpad__leg">{row.label}</span>
                  <span className="measure-scratchpad__bearing">{row.bearingText}</span>
                  <span className="measure-scratchpad__range">{row.rangeText}</span>
                </div>
              ))}
            </>
          )}
        </div>
        <div className="measure-scratchpad__total">
          <span className="measure-scratchpad__total-label">Total</span>
          <span className="measure-scratchpad__total-value">{totalText}</span>
        </div>
        <div className="measure-scratchpad__actions">
          <Button
            variant="secondary"
            size="sm"
            aria-disabled={canCopy ? undefined : true}
            title={canCopy ? "Copy the legs as TSV for Excel" : "No legs to copy yet."}
            onClick={() => {
              if (canCopy) void copyForExcel();
            }}
          >
            {canCopy && copiedTsv === tsv ? "Copied" : "Copy for Excel"}
          </Button>
          <Button
            variant="primary"
            size="sm"
            aria-disabled={canFinish ? undefined : true}
            title={canFinish ? "Finish the polyline" : "Place at least two points to finish."}
            onClick={() => {
              if (canFinish) onFinish();
            }}
          >
            Finish
          </Button>
        </div>
      </Card>
    </div>
  );
}

export default MeasureScratchpad;
