import { Fragment } from "react";

import { useStatusState } from "../status";
import { Badge, cx } from "./ui";
import { VrmEblPills } from "./VrmEblPills";

/**
 * The persistent, low-profile application status bar — the chart's telemetry strip.
 *
 * A pinned footer at the bottom of the window column (`.app__statusbar`, `src/App.css`), divided
 * into three slots:
 *
 *   • **left**   — environment and chart **warning/fault** flags (offline preview, no archive,
 *                  below chart scale, outside coverage), rendered as `Badge`s.
 *   • **centre** — the transient primary message.  A single colour-carrying dot (seamless idle —
 *                  nothing is shown until a surface actually posts a step) plus the message, and a
 *                  monospace counter once the backend reports a determinate progress.  There is no
 *                  permanent "Ready." indicator: an idle bar says nothing rather than narrating
 *                  that nothing is happening.
 *   • **right**  — the **chart telemetry strip**: steady read-only chart facts (archive title,
 *                  sounding datum — `not recorded` when the cell states none — zoom range and the
 *                  sounding unit beside the soundings lamp) as plain text with hairline dividers,
 *                  tabular digits and fixed slots (ui-standards §7).  Read-only telemetry never
 *                  wears `Badge`; the live cursor/camera readouts stay on the map's HUD capsule,
 *                  which is rAF-coalesced for pointer rate.
 *
 * Rule 7: this is application chrome built from an approved primitive (`Badge`) plus token-styled
 * spans; every class lives in `App.css` and references design tokens only — there is no raw colour
 * here and no inline style.  It reads its state through `useStatusState()` (the reader hook); the
 * writers consume the separate, stable actions context and so never re-render when the message
 * changes.
 *
 * Accessibility: the live region is scoped to the **centre column only** (`role="status"` /
 * `aria-live="polite"`, escalated to `role="alert"` / `assertive` for an `error` tone — the same
 * contract `Toast` keeps).  Scoping it means a status change announces just the message, never the
 * flags or the chart strip, and the strip updates are not announced at all.  The dot and the
 * soundings lamp are decorative (`aria-hidden`), and the pulse honours `prefers-reduced-motion`.
 */

export function AppStatusBar() {
  const { left, center, chart } = useStatusState();
  const isAlert = center?.tone === "error";

  return (
    <footer className="app__statusbar" aria-label="Application status">
      <div className="app__statusbar__left">
        {/* Live VRM/EBL tool pills lead the left slot; warning/fault Badges follow. */}
        <VrmEblPills />
        {[...left, ...chart.flags].map((flag) => (
          <Badge key={flag.id} variant={flag.variant}>
            {flag.label}
          </Badge>
        ))}
      </div>

      {/* The live region is the centre column alone, so a status change is announced without
          re-reading the left flags or the chart strip.  `error` escalates the live region to
          assertive, matching `Toast`.  The container stays mounted (a live region has to exist
          before content arrives to be announced); the content is absent while idle. */}
      <div
        className="app__statusbar__center"
        role={isAlert ? "alert" : "status"}
        aria-live={isAlert ? "assertive" : "polite"}
        aria-atomic="true"
      >
        {center ? (
          <>
            <span
              className={cx("app__statusbar__dot", `app__statusbar__dot--${center.tone}`)}
              aria-hidden="true"
            />
            <span className="app__statusbar__message">{center.text}</span>
            {center.progress?.kind === "determinate" ? (
              <span className="app__statusbar__counter">
                {center.progress.current} of {center.progress.total}
              </span>
            ) : null}
          </>
        ) : null}
      </div>

      <div className="app__statusbar__right">
        {chart.stats.map((stat, index) => (
          <Fragment key={stat.id}>
            {index > 0 ? <span className="app__statusbar__divider" aria-hidden="true" /> : null}
            {/* The `title` is the datum's provenance sentence when the chart did not state its own
                datum — read-only telemetry, so a tooltip, never a Badge (ui-standards §7). */}
            <span
              className={cx("app__statusbar__stat", stat.alert && "app__statusbar__stat--alert")}
              title={stat.hint || undefined}
            >
              {stat.lamp ? <span className="app__statusbar__lamp" aria-hidden="true" /> : null}
              <span className="app__statusbar__stat-label">{stat.label}</span>
              {stat.value ? <span className="app__statusbar__stat-value">{stat.value}</span> : null}
            </span>
          </Fragment>
        ))}
      </div>
    </footer>
  );
}

export default AppStatusBar;