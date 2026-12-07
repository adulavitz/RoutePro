import type { ReactNode } from "react";
import { Button, Popover } from "./ui";
import { ProfileAvatar, type AvatarView } from "./ProfileAvatar";

/**
 * Opt-in profile-menu skeleton — the account surface anchored to an avatar.
 *
 * Shipped **unmounted**.  It is the domain-neutral remainder of a full profile dialog: who is signed
 * in, and what they can do from here.  The trigger is the avatar, the panel is an anchored
 * disclosure (the approved `Popover`), and the actions are the caller's list — this component knows
 * nothing about rosters, preferences or storage.
 *
 *   <ProfileMenu
 *     name={profile.full_name}
 *     detail={`${profile.role} · ${profile.company_org}`}
 *     avatar={{ initials: profile.initials, source: profile.avatar_url }}
 *     actions={[
 *       { id: "profile", label: "Profile & avatar…", onSelect: openProfile },
 *       { id: "sign-out", label: "Sign out", onSelect: signOut },
 *     ]}
 *   />
 *
 * Slot it into `NavRail`'s `footer`, or anywhere a shell foot has room.  The avatar is `aria-hidden`
 * inside the trigger, so the button's accessible name comes from `triggerLabel` — "Account — <name>"
 * — rather than from three initials.
 */

/** One account action.  `id` is the stable key; `label` is what the operator reads. */
export interface ProfileMenuAction {
  id: string;
  label: string;
  onSelect: () => void;
  disabled?: boolean;
}

export interface ProfileMenuProps {
  /** The signed-in operator's display name.  Also the panel's heading. */
  name: string;
  /** A one-line descriptor — a role, an organisation, a station. */
  detail?: ReactNode;
  /** The resolved avatar, or `null` for the initials fallback. */
  avatar?: AvatarView | null;
  /** What the operator can do from here.  Empty renders an honest "nothing wired yet" line. */
  actions?: ReadonlyArray<ProfileMenuAction>;
  /** The trigger disc's size — the rail's 26 px default, or the 40 px header form. */
  size?: "sm" | "lg";
}

export function ProfileMenu({
  name,
  detail,
  avatar,
  actions = [],
  size = "sm",
}: ProfileMenuProps) {
  return (
    <Popover
      align="end"
      title={name}
      triggerLabel={`Account — ${name}`}
      trigger={<ProfileAvatar avatar={avatar} fallbackName={name} size={size} />}
    >
      <div className="ui-stack ui-stack--tight">
        {detail ? <p className="ui-hint">{detail}</p> : null}

        {actions.map((action) => (
          <Button
            key={action.id}
            variant="ghost"
            align="start"
            block
            disabled={action.disabled}
            onClick={action.onSelect}
          >
            {action.label}
          </Button>
        ))}

        {actions.length === 0 ? (
          <p className="ui-hint">
            No account actions are wired yet — add them to this menu's <code>actions</code> list.
          </p>
        ) : null}
      </div>
    </Popover>
  );
}

export default ProfileMenu;
