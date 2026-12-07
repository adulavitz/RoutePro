/**
 * Alerts — which events are allowed to produce an audible cue.
 *
 * One concern, one file: extracted from the settings surface when it was split into panes.  The
 * group is one framed `ToggleList`, so every row reads alike and the master switch visibly owns
 * the four cues beneath it (each is disabled while the master is off).
 */

import { Toggle, ToggleList } from "../ui";
import { PaneHead, type PaneProps } from "./parts";

export function AlertsPane({ settings, onChange, saving }: PaneProps) {
  return (
    <>
      <PaneHead
        title="Alerts"
        subtitle="Which events are allowed to produce an audible cue."
      />
      {/* "Switch 12" — one framed stack of compact rows for the whole group. */}
      <ToggleList label="Audible alert cues">
        <Toggle
          title="Audible alerts"
          description="Master switch for every audible cue."
          checked={settings.alerts_enabled}
          disabled={saving}
          onChange={(next) => onChange({ alerts_enabled: next })}
        />
        <Toggle
          title="Provider switch"
          description="Play a cue when the active source changes."
          checked={settings.alert_provider_switch}
          disabled={!settings.alerts_enabled || saving}
          onChange={(next) => onChange({ alert_provider_switch: next })}
        />
        <Toggle
          title="Link loss"
          description="Play a cue when the link-drop threshold is crossed."
          checked={settings.alert_link_loss}
          disabled={!settings.alerts_enabled || saving}
          onChange={(next) => onChange({ alert_link_loss: next })}
        />
        <Toggle
          title="Link restored"
          description="Play a cue when connectivity returns after a link loss."
          checked={settings.alert_link_restore}
          disabled={!settings.alerts_enabled || saving}
          onChange={(next) => onChange({ alert_link_restore: next })}
        />
      </ToggleList>
    </>
  );
}
