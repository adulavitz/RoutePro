/**
 * tabKeys.ts — the roving-tabindex key maths every tab strip in the setup drawer shares.
 *
 * One implementation for the Charts tab strip, the theme selector preview buttons, the
 * Vessel & Resources view strip and the Vessel sub-page strip: `ArrowRight` / `ArrowLeft` move and
 * wrap, `Home` / `End` jump to the ends, and any other key answers `null` so the caller leaves the
 * event alone.  A negative `current` (a state that names no entry) is refused rather than wrapped
 * into a bogus index.  Pure — no React, no DOM, no data access (Rules 1/2/11).
 */
export function nextTabIndex(key: string, current: number, count: number): number | null {
  if (current < 0 || count < 1) return null;
  if (key === "ArrowRight") return (current + 1) % count;
  if (key === "ArrowLeft") return (current - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}
