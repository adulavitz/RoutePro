/**
 * legCallout.ts — the pure geometry of one route leg's **trackline callout**: the fletched arrow
 * that runs beside the leg plus the `Course 191°T` and `Dist 1.120 NM` labels that straddle it.
 *
 * Everything here is arithmetic on a bearing (and, for the anchor, on the map's own project /
 * unproject pair), so it is unit-testable without a map and the overlay only has to hand the
 * results to MapLibre:
 *
 *   • **`side`** — which side of the trackline carries the arrow and the `Course` label, with the
 *     `Dist` label on the other.  Mirrored across the vertical axis: a leg leaning west of
 *     north-south (`191°T`, `sin < 0`) puts the callout on the left (west), one leaning east
 *     (`179°T`) on the right.  A due-north or due-south leg (`sin === 0`) takes the right.
 *   • **`arrowRotationDeg`** — the arrow sprite points **east** at rest and MapLibre's
 *     `icon-rotate` turns clockwise, so a leg on bearing `b` needs `b − 90`.  The arrow therefore
 *     tracks the leg's true **travel** bearing: fletched tail at the origin, head at destination.
 *   • **`textRotationDeg`** — `text-rotate` also turns clockwise and 0 reads east, so the leg axis
 *     sits at `readable − 90`, where `readable` is the leg's bearing flipped into (−90, 90].  That
 *     keeps the label parallel to the trackline **and** upright: neither `Course` nor `Dist` ever
 *     prints upside down.
 *   • **Offsets** — the two labels sit on opposite sides of the line, the arrow in the `Course`
 *     column.  The sign in each element's own frame is derived here (see `legCalloutSpec`), so the
 *     layers only read `offset` off the feature.
 */
export type LegCalloutSide = "left" | "right";

/** Everything the overlay needs to draw one leg's callout. All angles are degrees. */
export interface LegCalloutSpec {
  /** Which side of the trackline the arrow and the `Course` label sit on. */
  readonly side: LegCalloutSide;
  /** `icon-rotate` for the arrow sprite — the travel bearing in the icon's east-pointing frame. */
  readonly arrowRotationDeg: number;
  /** `text-rotate` for both labels — the leg axis, flipped so the text reads upright. */
  readonly textRotationDeg: number;
  /** `text-offset` (ems of the label text size) for the `Course` label. */
  readonly courseOffset: readonly [number, number];
  /** `text-offset` (ems) for the `Dist` label — the other side of the trackline. */
  readonly distanceOffset: readonly [number, number];
  /** `icon-offset` (ems of the arrow sprite) — the `Course` column, in the icon's own frame. */
  readonly arrowOffset: readonly [number, number];
}

/** The callout label text size (px) — the base of `text-offset`'s em. */
export const LEG_CALLOUT_TEXT_SIZE = 12;
/** The arrow sprite's height (px) — the base of `icon-offset`'s em (its viewBox is 24 tall). */
export const LEG_CALLOUT_ARROW_SIZE = 24;
/** Perpendicular distance of the labels from the trackline, in label-text ems. */
export const LEG_CALLOUT_OFFSET_EM = 1.1;
/** The same distance in the arrow sprite's own ems, so arrow and `Course` label share a column. */
export const LEG_CALLOUT_ARROW_OFFSET_EM =
  (LEG_CALLOUT_OFFSET_EM * LEG_CALLOUT_TEXT_SIZE) / LEG_CALLOUT_ARROW_SIZE;
/** The viewport inset the anchor must stay inside — the central 80 % of the chart. */
export const LEG_CALLOUT_VIEWPORT_INSET = 0.1;
/** How far (px) an anchor may drift before the overlay re-pushes the source. */
export const LEG_CALLOUT_ANCHOR_DEADBAND_PX = 3;

/** A bearing in `[0, 360)`. */
export function normalizeBearing(bearingDeg: number): number {
  if (!Number.isFinite(bearingDeg)) return 0;
  return ((bearingDeg % 360) + 360) % 360;
}

/**
 * A bearing reduced to the axis a **label** can be read at: the leg's own axis, flipped 180° when
 * it lands in (90, 270] so the text never prints upside down.  The result sits in (−90, 90] and is
 * a drawing angle only — the course printed in the label is the leg's unmodified bearing.
 */
export function readableBearingDegrees(bearingDeg: number): number {
  const wrapped = normalizeBearing(bearingDeg);
  if (wrapped > 90 && wrapped <= 270) return wrapped - 180;
  return wrapped > 270 ? wrapped - 360 : wrapped;
}

/**
 * Which side of the trackline carries the arrow and the `Course` label.  Mirrored across the
 * vertical axis: a leg with a westward component (`sin < 0`) leans left, an eastward one right; a
 * leg straight up or down the meridian (`sin === 0`) takes the right.
 */
export function legCalloutSide(bearingDeg: number): LegCalloutSide {
  const radians = (normalizeBearing(bearingDeg) * Math.PI) / 180;
  return Math.sin(radians) < 0 ? "left" : "right";
}

/**
 * The `text-rotate` that puts a label along the leg axis `readable` degrees long, reading **upright**.
 *
 * MapLibre rotates clockwise and a rotation of 0 reads **east** (bearing 90), so text on a bearing
 * `ρ` needs `ρ − 90`; the readable axis always has a positive eastward component (that is what
 * "readable" means), so the result lands in `(−180, 0]` — text reading straight up is `−90`, text
 * reading east is `0`.  Nothing outside that band can print a callout upside down.
 */
export function textRotationDegFor(readableAxisDeg: number): number {
  return readableAxisDeg - 90;
}

/**
 * The whole callout for one leg.
 *
 * **Offset signs.** MapLibre rotates an element clockwise by its rotate value and lays its
 * `*-offset` out in that rotated frame, where **negative y is up** on the element's own axis:
 *
 *   • For the labels the frame is the leg axis at `textRotationDeg = readable − 90`, whose "up" is
 *     the readable **left** — and readable-left is always west for an upright (eastward-reading)
 *     angle.  So `side: "left"` (west) takes a **negative** text y and `side: "right"` a positive
 *     one; `Dist` takes the opposite sign.
 *   • The arrow's frame is 90° away from the labels' (it points along **travel**, not along the
 *     readable axis), so the same side takes the **opposite** sign there — that is what keeps the
 *     arrow in the `Course` column instead of on the other side of the line.
 */
export function legCalloutSpec(bearingDeg: number): LegCalloutSpec {
  const bearing = normalizeBearing(bearingDeg);
  const side = legCalloutSide(bearing);
  const readable = readableBearingDegrees(bearing);
  const textSign = side === "left" ? -1 : 1;
  return {
    side,
    arrowRotationDeg: normalizeBearing(bearing - 90),
    textRotationDeg: textRotationDegFor(readable),
    courseOffset: [0, textSign * LEG_CALLOUT_OFFSET_EM],
    distanceOffset: [0, -textSign * LEG_CALLOUT_OFFSET_EM],
    arrowOffset: [0, -textSign * LEG_CALLOUT_ARROW_OFFSET_EM],
  };
}

/** A map view as the anchor maths needs it: size plus the map's own project / unproject. */
export interface LegAnchorView {
  readonly width: number;
  readonly height: number;
  readonly project: (lat: number, lon: number) => readonly [number, number];
  readonly unproject: (x: number, y: number) => { readonly lat: number; readonly lon: number };
}

export interface LegAnchor {
  readonly lat: number;
  readonly lon: number;
}

function validAnchor(lat: number, lon: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  );
}

/**
 * Liang–Barsky: the `[t0, t1]` slice of the segment `(x0,y0)→(x1,y1)` inside the rectangle, or
 * `null` when the segment misses it entirely.
 */
function clipSegment(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): readonly [number, number] | null {
  let t0 = 0;
  let t1 = 1;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const edges: ReadonlyArray<readonly [number, number]> = [
    [-dx, x0 - minX],
    [dx, maxX - x0],
    [-dy, y0 - minY],
    [dy, maxY - y0],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return null;
      continue;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return null;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return null;
      if (r < t1) t1 = r;
    }
  }
  return [t0, t1];
}

/**
 * The **visible** midpoint of one leg: the midpoint of the part of the leg that lies inside the
 * chart's central `1 − 2·inset` band (80 % by default), or `null` when the leg is entirely outside
 * it.  Anchoring the callout here is what keeps it on screen while the operator pans: the callout
 * slides along the leg instead of vanishing with a geographic midpoint that scrolled away.
 */
export function visibleLegAnchor(
  from: LegAnchor,
  to: LegAnchor,
  view: LegAnchorView,
  inset: number = LEG_CALLOUT_VIEWPORT_INSET,
): LegAnchor | null {
  if (!validAnchor(from.lat, from.lon) || !validAnchor(to.lat, to.lon)) return null;
  if (!(view.width > 0) || !(view.height > 0)) return null;
  const [x0, y0] = view.project(from.lat, from.lon);
  const [x1, y1] = view.project(to.lat, to.lon);
  if (![x0, y0, x1, y1].every(Number.isFinite)) return null;
  const slice = clipSegment(
    x0,
    y0,
    x1,
    y1,
    view.width * inset,
    view.height * inset,
    view.width * (1 - inset),
    view.height * (1 - inset),
  );
  if (!slice) return null;
  const [t0, t1] = slice;
  if (t1 <= t0) return null;
  const mid = (t0 + t1) / 2;
  const anchor = view.unproject(x0 + (x1 - x0) * mid, y0 + (y1 - y0) * mid);
  return validAnchor(anchor.lat, anchor.lon) ? { lat: anchor.lat, lon: anchor.lon } : null;
}

/**
 * How far (px) one anchor moved to the next — the deadband test the overlay uses so a pan that
 * shifts a callout by a pixel or two does not re-push the whole GeoJSON source.
 */
export function legAnchorShiftPx(
  previous: LegAnchor,
  next: LegAnchor,
  project: LegAnchorView["project"],
): number {
  const [ax, ay] = project(previous.lat, previous.lon);
  const [bx, by] = project(next.lat, next.lon);
  if (![ax, ay, bx, by].every(Number.isFinite)) return Number.POSITIVE_INFINITY;
  return Math.hypot(bx - ax, by - ay);
}

/* ------------------------------------------------------- visibility & focus ---- */

/** How much of the callout a leg gets at the current zoom: the full one, or a direction chevron. */
export type LegCalloutKind = "full" | "compact";

/** Where the callout for one leg is heading to sit in the current view, in screen pixels. */
export interface LegCalloutCandidate {
  /** The leg's index in the route (0-based, = the index of its FROM waypoint). */
  readonly index: number;
  /** The leg's callout anchor, in screen pixels (the clipped visible midpoint). */
  readonly anchor: readonly [number, number];
  /** The leg's on-screen length in pixels — the whole leg from fix to fix. */
  readonly lengthPx: number;
}

export interface LegCalloutVisibilityInput {
  readonly zoom: number;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly candidates: ReadonlyArray<LegCalloutCandidate>;
  /**
   * The leg the operator is working on (`Show on chart`, the Route Check finding, the selected
   * leg).  `null` / absent lets the policy focus the leg closest to the viewport centre.
   */
  readonly focusedLegIndex?: number | null;
  /** Waypoint screen positions — a short hop whose anchor lands on one is dropped. */
  readonly waypoints?: ReadonlyArray<readonly [number, number]>;
}

export interface LegCalloutChoice {
  readonly index: number;
  readonly kind: LegCalloutKind;
  /** True for the focused leg (or, when none is set, the leg nearest the viewport centre). */
  readonly focused: boolean;
}

/** Below this zoom a leg callout is noise: only the trackline and the waypoint discs remain. */
export const LEG_CALLOUT_MIN_ZOOM = 13;
/** From this zoom a leg gets the full callout (arrow + `Course` + `Dist`), its length permitting. */
export const LEG_CALLOUT_FULL_MIN_ZOOM = 14.9;
/** A full callout needs at least this much leg on screen; a shorter leg is not worth three labels. */
export const LEG_CALLOUT_FULL_MIN_LENGTH_PX = 110;
/** The compact direction chevron only needs a leg long enough for an arrow to read as an arrow. */
export const LEG_CALLOUT_COMPACT_MIN_LENGTH_PX = 56;
/** At most this many full callouts at once — the cap keeps a dense route readable. */
export const LEG_CALLOUT_MAX_FULL = 4;
/** At most this many callouts of any kind at once. */
export const LEG_CALLOUT_MAX_TOTAL = 6;
/** Two anchors closer than this (px) collide: only the higher-priority one is kept. */
export const LEG_CALLOUT_ANCHOR_SEPARATION_PX = 140;
/** A hop shorter than this (px) is a harbour hop — it gives way to the waypoint discs it sits in. */
export const LEG_CALLOUT_SHORT_HOP_PX = 70;
/** A short hop whose anchor is this close (px) to a waypoint is dropped, not stacked on the disc. */
export const LEG_CALLOUT_WAYPOINT_CLEARANCE_PX = 26;

function distancePx(a: readonly [number, number], b: readonly [number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function insideViewport(
  point: readonly [number, number],
  viewport: { readonly width: number; readonly height: number },
): boolean {
  return (
    point[0] >= 0 && point[0] <= viewport.width && point[1] >= 0 && point[1] <= viewport.height
  );
}

/**
 * Which leg callouts the current view gets, and how much of each — the pure policy behind the
 * trackline callout (the overlay only projects and pushes what this answers).
 *
 * Three rules, in order of authority:
 *
 *   1. **Zoom band.**  Below {@link LEG_CALLOUT_MIN_ZOOM} nothing is drawn — a passage overview does
 *      not want per-leg labels.  Between that and {@link LEG_CALLOUT_FULL_MIN_ZOOM} a leg gets a
 *      **compact direction chevron** only; from the full band up it gets the whole callout (arrow +
 *      `Course` + `Dist`), and only when at least {@link LEG_CALLOUT_FULL_MIN_LENGTH_PX} of it is
 *      on screen.  A short leg in the full band falls back to the compact chevron rather than lose
 *      its direction altogether.
 *   2. **Focus first.**  The focused leg (`focusedLegIndex`, else the leg whose anchor is nearest
 *      the viewport centre) is admitted first and is exempt from the cap and the collision rules —
 *      the leg the operator is looking at always says which way it runs.
 *   3. **Restraint.**  A short hop (`< LEG_CALLOUT_SHORT_HOP_PX`) whose anchor sits on a waypoint
 *      disc is dropped, anchors closer than {@link LEG_CALLOUT_ANCHOR_SEPARATION_PX} collide (only
 *      the first by priority survives), and the total is capped at {@link LEG_CALLOUT_MAX_FULL}
 *      full callouts and {@link LEG_CALLOUT_MAX_TOTAL} overall.
 */
export function selectVisibleLegCallouts(input: LegCalloutVisibilityInput): LegCalloutChoice[] {
  const { zoom, viewport, candidates } = input;
  if (!Number.isFinite(zoom) || zoom < LEG_CALLOUT_MIN_ZOOM) return [];
  const inView = candidates.filter(
    (candidate) =>
      Number.isFinite(candidate.lengthPx) &&
      Number.isFinite(candidate.anchor[0]) &&
      Number.isFinite(candidate.anchor[1]) &&
      insideViewport(candidate.anchor, viewport),
  );
  if (inView.length === 0) return [];

  const centre: readonly [number, number] = [viewport.width / 2, viewport.height / 2];
  const askedIndex =
    input.focusedLegIndex !== null &&
    input.focusedLegIndex !== undefined &&
    inView.some((candidate) => candidate.index === input.focusedLegIndex)
      ? input.focusedLegIndex
      : null;
  const focusIndex = resolveFocusIndex(askedIndex, inView, centre);
  // Priority: the focused leg, then the longest leg on screen, then the lowest index — a total
  // order, so the same view always answers the same callouts.
  const ordered = [...inView].sort((a, b) => {
    if (a.index === focusIndex && b.index !== focusIndex) return -1;
    if (b.index === focusIndex && a.index !== focusIndex) return 1;
    if (b.lengthPx !== a.lengthPx) return b.lengthPx - a.lengthPx;
    return a.index - b.index;
  });

  const waypoints = input.waypoints ?? [];
  const accepted: LegCalloutChoice[] = [];
  const anchors: Array<readonly [number, number]> = [];
  let fullCount = 0;

  for (const candidate of ordered) {
    const isFocus = candidate.index === focusIndex;
    // Only the leg the **operator** asked for is exempt from the restraint rules; the automatic
    // nearest-the-centre focus still obeys them (it is a tie-break, not a request).
    const isRequested = askedIndex !== null && candidate.index === askedIndex;
    if (accepted.length >= LEG_CALLOUT_MAX_TOTAL && !isRequested) continue;
    const fullAllowed =
      zoom >= LEG_CALLOUT_FULL_MIN_ZOOM &&
      candidate.lengthPx >= LEG_CALLOUT_FULL_MIN_LENGTH_PX &&
      (isRequested || fullCount < LEG_CALLOUT_MAX_FULL);
    const compactAllowed = candidate.lengthPx >= LEG_CALLOUT_COMPACT_MIN_LENGTH_PX;
    if (!fullAllowed && !compactAllowed) continue;
    // A harbour hop sitting on a waypoint disc gives the space to the disc (the requested leg keeps
    // its arrow: it is the one the operator asked to see).
    if (
      !isRequested &&
      candidate.lengthPx < LEG_CALLOUT_SHORT_HOP_PX &&
      waypoints.some(
        (waypoint) => distancePx(waypoint, candidate.anchor) <= LEG_CALLOUT_WAYPOINT_CLEARANCE_PX,
      )
    ) {
      continue;
    }
    // Colliding anchors: the first accepted (higher priority) wins its patch of chart.
    if (
      !isRequested &&
      anchors.some(
        (anchor) => distancePx(anchor, candidate.anchor) < LEG_CALLOUT_ANCHOR_SEPARATION_PX,
      )
    ) {
      continue;
    }
    const kind: LegCalloutKind = fullAllowed ? "full" : "compact";
    if (kind === "full") fullCount += 1;
    accepted.push({ index: candidate.index, kind, focused: isFocus });
    anchors.push(candidate.anchor);
  }
  return accepted;
}

/**
 * The focused leg: the operator's request when it exists in this view, else the leg whose anchor is
 * nearest the viewport centre (a tie goes to the lower index, so the answer is deterministic).
 */
function resolveFocusIndex(
  requested: number | null,
  candidates: ReadonlyArray<LegCalloutCandidate>,
  centre: readonly [number, number],
): number | null {
  if (requested !== null) return requested;
  let best: LegCalloutCandidate | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    const distance = distancePx(candidate.anchor, centre);
    if (
      distance < bestDistance ||
      (distance === bestDistance && best !== null && candidate.index < best.index)
    ) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best === null ? null : best.index;
}