/**
 * ChartFeatureInspector — the read-only panel a click on the chart opens.
 *
 * Rule 7 / `ui-standards.md` §7: this is telemetry, not an alert.  Every value is plain text with
 * hairline dividers (`ui-defrow`), no `Badge` — a colour token or a sounding depth is a fact, and
 * a pill would make it look actionable.  Composed from `Card` / `Button` and the `ui-*` layout
 * primitives only; the `chart-inspect` class is layout geometry (App.css).
 *
 * The panel is a sibling of the MapLibre container, so React never reconciles against MapLibre's
 * own DOM.  It is a `region` (not a modal dialog): the operator may keep panning while it is
 * open.  `Esc` closes it and focus returns to whatever held it before the click — the map.
 */
import { useEffect, useRef } from "react";

import { formatInspectFact, type ChartInspectRow } from "../chartInspect";
import { formatLatitude, formatLongitude, type SoundingDisplay } from "../chartTelemetry";
import { Button, Card, CardBody, CardHeader } from "./ui";

export interface ChartFeatureInspectorProps {
  rows: ChartInspectRow[];
  /** Hits the filters removed (backdrop/coverage source, `pick_areas`, duplicates). */
  dropped: number;
  point: { longitude: number; latitude: number };
  zoom: number;
  /** The operator's sounding readout unit and rounding — depth facts are rendered through it. */
  sounding: SoundingDisplay;
  onClose: () => void;
}

/** One feature: its layer and class as a heading, then its facts. */
function InspectFeatureCard({
  row,
  sounding,
}: {
  row: ChartInspectRow;
  sounding: SoundingDisplay;
}) {
  const heading = row.class_name ? `${row.source_layer} · ${row.class_name}` : row.source_layer;
  return (
    <article className="ui-stack ui-stack--tight chart-inspect__row" aria-label={heading}>
      <p className="ui-mono chart-inspect__heading">{heading}</p>
      {row.properties.map((fact) => {
        const shown = formatInspectFact(fact, sounding);
        return (
          <div className="ui-defrow" key={`p-${shown.key}`}>
            <span className="ui-defrow__label">{shown.key}</span>
            <span className="ui-defrow__value">{shown.value}</span>
          </div>
        );
      })}
      {row.s57.length > 0 && (
        // Uncontrolled on purpose: an `open` prop would re-collapse a row the operator expanded
        // the moment the view re-renders (a status event, a scheme change).
        <details className="chart-inspect__more">
          <summary>S-57 attributes ({row.s57.length})</summary>
          <div className="ui-stack ui-stack--tight">
            {row.s57.map((fact) => {
              const shown = formatInspectFact(fact, sounding);
              return (
                <div className="ui-defrow" key={`s-${shown.key}`}>
                  <span className="ui-defrow__label">{shown.key}</span>
                  <span className="ui-defrow__value">{shown.value}</span>
                </div>
              );
            })}
          </div>
        </details>
      )}
    </article>
  );
}

export function ChartFeatureInspector({
  rows,
  dropped,
  point,
  zoom,
  sounding,
  onClose,
}: ChartFeatureInspectorProps) {
  const panelRef = useRef<HTMLElement | null>(null);
  // Kept in a ref so the focus/Escape effect runs once per open, not on every parent render —
  // re-running it would yank focus back into the panel while the operator is reading.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panelRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      onCloseRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (previous && previous.isConnected) previous.focus();
    };
  }, []);

  const place = `${formatLatitude(point.latitude)} · ${formatLongitude(point.longitude)} · z${zoom.toFixed(1)}`;
  const summary =
    rows.length === 0
      ? "No chart feature at this point"
      : `${rows.length} chart feature${rows.length === 1 ? "" : "s"} · ${dropped} hit${dropped === 1 ? "" : "s"} filtered`;

  return (
    <section
      className="chart-inspect"
      role="region"
      aria-label="Chart features at the clicked point"
      tabIndex={-1}
      ref={panelRef}
    >
      <Card variant="surface" padding="sm">
        <CardHeader
          headingLevel={3}
          title="Chart features"
          subtitle={`${place} · ${summary}`}
          actions={
            <Button
              variant="ghost"
              size="sm"
              aria-label="Close the chart feature inspector"
              onClick={onClose}
            >
              Close
            </Button>
          }
        />
        <CardBody>
          <div className="ui-scroll chart-inspect__body">
            {rows.length === 0 ? (
              <p className="ui-hint">
                Click a charted area, line, aid to navigation or sounding to read its attributes.
              </p>
            ) : (
              rows.map((row, index) => (
                <InspectFeatureCard
                  key={`${row.source_layer}-${row.class_name}-${index}`}
                  row={row}
                  sounding={sounding}
                />
              ))
            )}
          </div>
        </CardBody>
      </Card>
    </section>
  );
}

export default ChartFeatureInspector;
