/**
 * RouteReportOverview.tsx — the fitted track overview on the Route Report's overview page.
 *
 * One `<svg>` drawn from the pure `routeOverviewGeometry`: a deterministic vector sketch, north
 * up, aspect preserved, every waypoint numbered — no chart capture, no tiles and no MapLibre in the
 * print path, so the sheet always has a fitted picture.  `chartSnapshotUrl` is the seam for a
 * captured chart image: when one is supplied it is drawn **behind** the track as an `<image>`
 * (this build captures none — MapLibre's WebGL buffer is not preserved — so the vector sketch is
 * what prints).  Every colour is a print token, never a literal (Rule 7), so the sketch prints in
 * ink on paper whatever UI theme is on screen.
 */
import type { RouteOverviewGeometry } from "../routeReport";

export interface RouteReportOverviewProps {
  readonly geometry: RouteOverviewGeometry;
  /** A captured chart image to sit behind the track, or `null` for the vector-only sketch. */
  readonly chartSnapshotUrl?: string | null;
}

export function RouteReportOverview({ geometry, chartSnapshotUrl = null }: RouteReportOverviewProps) {
  const count = geometry.points.length;
  return (
    <figure className="report-overview">
      {count === 0 ? (
        <p className="report-overview__empty">
          No plottable fix — this route has no waypoint with a valid position yet.
        </p>
      ) : (
        <svg
          className="report-overview__svg"
          viewBox={`0 0 ${geometry.width} ${geometry.height}`}
          role="img"
          aria-label={`Track overview — ${count} waypoint${count === 1 ? "" : "s"}, north up`}
          preserveAspectRatio="xMidYMid meet"
        >
          {chartSnapshotUrl ? (
            <image
              className="report-overview__snapshot"
              href={chartSnapshotUrl}
              x={0}
              y={0}
              width={geometry.width}
              height={geometry.height}
              preserveAspectRatio="xMidYMid slice"
            />
          ) : null}
          <rect
            className="report-overview__frame"
            x={0.5}
            y={0.5}
            width={geometry.width - 1}
            height={geometry.height - 1}
          />
          {geometry.track === "" ? null : (
            <path className="report-overview__track" d={geometry.track} />
          )}
          {geometry.points.map((point, index) => (
            <g key={index} className="report-overview__point">
              <circle cx={point.x} cy={point.y} r={4} />
              <text className="report-overview__label" x={point.x + 8} y={point.y - 6}>
                {point.seqLabel}
              </text>
              {point.name === "" ? null : <title>{point.name}</title>}
            </g>
          ))}
        </svg>
      )}
      <figcaption className="report-overview__caption">
        Track overview — {count} waypoint{count === 1 ? "" : "s"}, north up,{" "}
        {chartSnapshotUrl ? "over the chart snapshot" : "vector sketch"}; not for navigation.
      </figcaption>
    </figure>
  );
}

export default RouteReportOverview;
