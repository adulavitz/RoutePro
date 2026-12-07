import { APP_INFO } from "../appInfo";
import type { VesselInfo } from "../types";
import { vesselHeadline } from "../vessel";
import { Badge, Button, Card, Progress, Spinner } from "./ui";
import type { ReactNode } from "react";

/**
 * Opt-in splash gate — the first surface a learner sees, and the last place a stale build should be
 * able to hide.
 *
 * Shipped **unmounted** (like the shell skeletons): a fork renders it while its own start-up work is
 * in flight and calls `onReady` when it is done.  What it deliberately does not do is decide when the
 * application is ready — that would be a timer pretending to be a fact.
 *
 *   const { vessel } = useVessel();
 *   const [ready, setReady] = useState(false);
 *   return ready ? <Workspace /> : (
 *     <SplashScreen
 *       vessel={vessel}
 *       status="Loading workspaces…"
 *       progress={null}
 *       onReady={() => setReady(true)}
 *     />
 *   );
 *
 * Four contract points:
 *
 *  • **Identity is configuration.**  The title and version default to `APP_INFO`, which reads
 *    `tauri.conf.json` at build time — this component holds no product string of its own.
 *  • **Progress is honest.**  A number renders the measured `Progress`; `null` renders the
 *    indeterminate `Spinner`.  Neither is ever given a percentage nobody measured (Rule 8).
 *  • **The vessel is optional.**  When a record exists its name, IMO and flag are shown; when it does
 *    not, nothing is claimed and no blank row is drawn.
 *  • **`onReady` is required.**  A splash with no way out is a trap; the label is the caller's, the
 *    decision is the caller's.
 */
export interface SplashScreenProps {
  /** Defaults to the application name from build configuration. */
  title?: string;
  /** Defaults to the build version from build configuration. */
  version?: string;
  /** The stored vessel, or `null`/absent when none is recorded. */
  vessel?: VesselInfo | null;
  /** One line of copy describing what is happening now. */
  status?: string;
  /** `0..100` for a measured step; `null`/absent for work with no honest percentage. */
  progress?: number | null;
  /** Extra caller content under the status line — a build stamp, a note. */
  detail?: ReactNode;
  /** The continue button's label. */
  readyLabel?: string;
  /** Called when the operator continues (or the caller's start-up work completes). */
  onReady: () => void;
}

export function SplashScreen({
  title = APP_INFO.displayName,
  version = APP_INFO.version,
  vessel = null,
  status = "Starting…",
  progress = null,
  detail,
  readyLabel = "Continue",
  onReady,
}: SplashScreenProps) {
  const headline = vesselHeadline(vessel);

  return (
    <div className="splash" role="status" aria-live="polite">
      <Card className="splash__body" padding="lg">
        <div className="ui-cluster ui-cluster--center">
          <span className="hero__mark" aria-hidden="true">
            ⚓
          </span>
          <h1 className="ui-section-title ui-section-title--hero">{title}</h1>
          <Badge variant="neutral" pill>
            v{version}
          </Badge>
        </div>

        {headline ? (
          <div className="splash__vessel">
            <span className="ui-label">Vessel</span>
            <span className="ui-mono">{headline}</span>
            {vessel?.port_of_registry?.trim() ? (
              <span className="ui-hint">Port of registry: {vessel.port_of_registry.trim()}</span>
            ) : null}
          </div>
        ) : null}

        <div className="ui-stack ui-stack--tight">
          <span className="ui-hint">{status}</span>
          {progress === null ? (
            <Spinner label="Working" />
          ) : (
            <Progress value={progress} max={100} label="Starting" />
          )}
        </div>

        {detail}

        <Button variant="primary" radius="lg" onClick={onReady}>
          {readyLabel}
        </Button>
      </Card>
    </div>
  );
}

export default SplashScreen;
