import { MODE_LABELS, type AppMode } from "../modes";
import { useStatusState } from "../status";
import { Badge, cx } from "./ui";

/**
 * The persistent, low-profile application status bar.
 *
 * A pinned footer at the bottom of the window column (`.app__statusbar`, `src/App.css`), divided
 * into three slots:
 *
 *   • **left**   — reserved for environment flags (offline preview, a backend that has not
 *                  answered), rendered as `Badge`s.
 *   • **centre** — the dynamic primary status.  A single colour-carrying dot (teal ready, pulsing
 *                  blue active, amber warning, red error) plus the message, so the copy can stay
 *                  low-profile while the state still reads at a glance.  A determinate progress
 *                  adds a monospace counter once the backend reports one.
 *   • **right**  — auxiliary stats and the active mode readout (plain telemetry text, never a
 *                  `Badge`: the mode is read-only state, not an alert — ui-standards §7).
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
 * reserved left flags or the right-hand mode badge.  The dot is decorative (`aria-hidden`), and the
 * pulse honours `prefers-reduced-motion` (see `App.css`).
 */
interface AppStatusBarProps {
  /** The active operational pillar, shown as a right-column badge. */
  mode: AppMode;
}

export function AppStatusBar({ mode }: AppStatusBarProps) {
  const { left, center, right } = useStatusState();
  const isAlert = center.tone === "error";

  return (
    <footer className="app__statusbar" aria-label="Application status">
      <div className="app__statusbar__left">
        {left.map((flag) => (
          <Badge key={flag.id} variant={flag.variant}>
            {flag.label}
          </Badge>
        ))}
      </div>

      {/* The live region is the centre column alone, so a status change is announced without
          re-reading the reserved left flags or the mode badge on the right.  `error` escalates the
          live region to assertive, matching `Toast`. */}
      <div
        className="app__statusbar__center"
        role={isAlert ? "alert" : "status"}
        aria-live={isAlert ? "assertive" : "polite"}
        aria-atomic="true"
      >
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
      </div>

      <div className="app__statusbar__right">
        {right.map((stat) => (
          <span key={stat.id} className="app__statusbar__stat">
            <span className="app__statusbar__stat-label">{stat.label}</span>
            <span className="app__statusbar__stat-value">{stat.value}</span>
          </span>
        ))}
        {/* The active mode is read-only telemetry, not an alert state: plain text in a fixed
            slot, so `Badge` stays reserved for faults and warnings (ui-standards §7). */}
        <span className="app__statusbar__mode">{MODE_LABELS[mode]}</span>
      </div>
    </footer>
  );
}

export default AppStatusBar;