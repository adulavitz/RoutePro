import type { SettingsTab } from "./settings";
import { Button } from "./ui";

/**
 * SetupWorkspaceSection.tsx — the wired **Workspace** section of `SetupDrawer`.
 *
 * The home the retired top header bar's actions moved into: Settings (in its own native window,
 * Rule 6), the Vessel record pane, Support, About and the embedded Documentation window.  The
 * section performs no data access and opens no window itself (Rules 1/2) — every button calls a
 * callback handed down from `App.tsx` through `ChartView`.
 */

export interface SetupWorkspaceActions {
  /** Opens — or re-focuses — the Settings window on the named section. */
  onOpenSettings: (tab: SettingsTab) => void;
  /** Opens the embedded documentation window. */
  onOpenDocs: () => void;
}

export function SetupWorkspaceSection({ onOpenSettings, onOpenDocs }: SetupWorkspaceActions) {
  return (
    <div className="ui-stack">
      <p className="ui-hint">
        Application surfaces open in their own native windows. The chart&apos;s display scheme and
        archive settings live in the other sections of this drawer.
      </p>
      <div className="ui-stack ui-stack--tight">
        <Button variant="secondary" radius="lg" block onClick={() => onOpenSettings("appearance")}>
          Settings…
        </Button>
        <Button variant="secondary" radius="lg" block onClick={() => onOpenSettings("vessel")}>
          Vessel settings…
        </Button>
        <Button variant="secondary" radius="lg" block onClick={() => onOpenSettings("support")}>
          Support…
        </Button>
        <Button variant="secondary" radius="lg" block onClick={() => onOpenSettings("about")}>
          About…
        </Button>
        <Button variant="secondary" radius="lg" block onClick={onOpenDocs}>
          Documentation…
        </Button>
      </div>
    </div>
  );
}

export default SetupWorkspaceSection;