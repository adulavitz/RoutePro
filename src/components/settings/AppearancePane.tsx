/**
 * Appearance — the application-level note that the chrome theme follows the chart display scheme,
 * and the pointer to where the chart's own controls live.
 *
 * The chart-operational controls this pane used to carry — the Day / Dusk / Night scheme, the
 * catalog staleness threshold, the automatic ENC conversion switch and the zoom-buttons visibility
 * — now live in the chart's **setup drawer** (Display carries the scheme, brightness, display
 * category and zoom buttons; Charts carries catalog staleness, conversion and the archive
 * actions): the drawer is the single source of truth for chart operations, and this window keeps
 * the application-level preferences only (alerts, the vessel record, tray & startup).
 *
 * Nothing here edits anything, so there is no `onChange` and no `saving` state: the theme is a
 * read-only fact derived in Rust from the persisted chart scheme (`theme_for_scheme`).  It is a
 * `DefRow`, not a `Badge` — a read-only fact never wears alert chrome (`ui-standards.md` §7).
 */

import type { Theme } from "../../types";
import { DefRow, PaneHead } from "./parts";

export function AppearancePane({ theme }: { theme: Theme }) {
  return (
    <>
      <PaneHead
        title="Appearance"
        subtitle="The application theme follows the chart's display scheme; the chart's own controls live in the setup drawer."
      />
      <DefRow
        label="Application theme"
        value={
          theme === "light"
            ? "Light chrome — the Day chart scheme"
            : "Dark chrome — the Dusk or Night chart scheme"
        }
      />
      <p className="ui-hint">
        Chart display — the Day / Dusk / Night colour scheme (which also sets this theme), the
        brightness dimmer, the S-52 display category and the map&apos;s zoom buttons — is set in
        the chart&apos;s setup drawer, in its <strong>Display</strong> section.
      </p>
      <p className="ui-hint">
        Chart archives, the chart catalog, the catalog staleness threshold and automatic ENC
        conversion are in the drawer&apos;s <strong>Charts</strong> section; distance, depth, speed
        and sounding units are in <strong>Units</strong>. This window carries the application-level
        preferences only — alerts, the vessel record and tray behaviour.
      </p>
    </>
  );
}
