/**
 * VrmEblLayer — the DOM half of the Combined VRM/EBL tool: one floating LED readout panel per
 * instance and the active instance's three drag handles (anchor, range, bearing).
 *
 * The MapLibre overlay controller positions every `.vrm-ebl__panel` / `.vrm-ebl__handle` by writing
 * two CSS custom properties (`--vrm-ebl-x` / `-y`), writes the live LED digits into the
 * `data-vrm-readout` slots during a drag, and owns the pointer capture; this component only renders
 * approved primitives (`Card`, `Button`) with token-only classes from `App.css`, so no inline style
 * prop or raw colour lives here.  Handles are rendered for the active instance only; panels are
 * stacked upper-right by default and become draggable once the pointer leaves the header.
 */
import type { PointerEvent as ReactPointerEvent } from "react";

import type { DistanceUnit } from "../types";
import {
  vrmEblLabel,
  vrmEblReadout,
  type VrmEblHandleKind,
  type VrmEblInstance,
} from "../vrmEbl";
import type { VrmEblPointerStart } from "../vrmEblOverlay";
import { Button, Card } from "./ui";

export interface VrmEblLayerProps {
  readonly instances: readonly VrmEblInstance[];
  readonly activeId: string | null;
  readonly unit: DistanceUnit;
  readonly onFocus: (id: string) => void;
  readonly onClose: (id: string) => void;
  readonly onHandlePointerDown: (
    id: string,
    kind: VrmEblHandleKind,
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => void;
  readonly onPanelPointerDown: (
    id: string,
    event: ReactPointerEvent<HTMLDivElement>,
  ) => void;
}

const HANDLE_GLYPHS: Record<VrmEblHandleKind, string> = {
  anchor: "✥",
  range: "◌",
  bearing: "➤",
};

const HANDLE_LABELS: Record<VrmEblHandleKind, string> = {
  anchor: "anchor",
  range: "range ring",
  bearing: "bearing line",
};

export function VrmEblLayer({
  instances,
  activeId,
  unit,
  onFocus,
  onClose,
  onHandlePointerDown,
  onPanelPointerDown,
}: VrmEblLayerProps) {
  const active = instances.find((instance) => instance.id === activeId) ?? null;
  return (
    <>
      {active !== null ? (
        <div className="vrm-ebl__handles" role="group" aria-label={`${vrmEblLabel(active)} handles`}>
          {(["anchor", "range", "bearing"] as const).map((kind) => (
            <Button
              key={kind}
              variant="secondary"
              size="sm"
              radius="full"
              className={`vrm-ebl__handle vrm-ebl__handle--${kind}`}
              data-vrm-handle={`${active.id}:${kind}`}
              aria-label={`Move ${vrmEblLabel(active)} ${HANDLE_LABELS[kind]}`}
              title={`Move ${vrmEblLabel(active)} ${HANDLE_LABELS[kind]}`}
              onPointerDown={(event) => onHandlePointerDown(active.id, kind, event)}
            >
              <span className="ui-btn__glyph" aria-hidden="true">
                {HANDLE_GLYPHS[kind]}
              </span>
            </Button>
          ))}
        </div>
      ) : null}
      {instances.map((instance) => {
        const label = vrmEblLabel(instance);
        const readout = vrmEblReadout(instance, unit);
        const isActive = instance.id === activeId;
        return (
          <div
            key={instance.id}
            className="vrm-ebl__panel"
            data-vrm-panel={instance.id}
            data-active={isActive ? "true" : "false"}
            role="dialog"
            aria-label={`${label} readout`}
            tabIndex={-1}
            onFocus={() => onFocus(instance.id)}
            onPointerDown={() => onFocus(instance.id)}
          >
            <Card variant="plain" padding="sm" className="vrm-ebl__panel-card">
              <div
                className="vrm-ebl__panel-head"
                onPointerDown={(event) => onPanelPointerDown(instance.id, event)}
              >
                <span className="vrm-ebl__panel-title">{label}</span>
                <Button
                  variant="icon"
                  size="sm"
                  aria-label={`Close ${label}`}
                  title={`Close ${label}`}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation();
                    onClose(instance.id);
                  }}
                >
                  <span aria-hidden="true">✕</span>
                </Button>
              </div>
              <div className="vrm-ebl__readouts">
                <div className="vrm-ebl__field">
                  <span className="vrm-ebl__field-label">Range</span>
                  <span
                    className="vrm-ebl__led vrm-ebl__led--range"
                    data-vrm-readout={`${instance.id}:range`}
                  >
                    {readout.rangeText}
                  </span>
                </div>
                <div className="vrm-ebl__field">
                  <span className="vrm-ebl__field-label">Bearing</span>
                  <span
                    className="vrm-ebl__led vrm-ebl__led--bearing"
                    data-vrm-readout={`${instance.id}:bearing`}
                  >
                    {readout.bearingText}
                  </span>
                </div>
              </div>
            </Card>
          </div>
        );
      })}
    </>
  );
}

/** Narrowing helper for ChartView: a React pointer event is structurally a `VrmEblPointerStart`. */
export function pointerStart(event: ReactPointerEvent<HTMLElement>): VrmEblPointerStart {
  return event;
}
