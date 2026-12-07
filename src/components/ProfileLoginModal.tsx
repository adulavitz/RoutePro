import { useEffect, useState } from "react";

import { AuthForm, type AuthCredentials } from "./AuthForm";
import type { AvatarView } from "./ProfileAvatar";
import { ProfileMenu } from "./ProfileMenu";
import { Button, Input, Modal } from "./ui";

/**
 * Opt-in session dialog — "who is signed in", and the two things that change it.
 *
 * Shipped **unmounted** (like the shell skeletons): a fork opens it from an avatar, a menu entry or a
 * start-up gate.  It composes the three pieces that already exist rather than restating them —
 * `AuthForm` for the credential pair, `ProfileMenu` for the signed-in chip (avatar trigger plus the
 * actions the modal derives), and the `Modal` for the surface — and adds nothing of its own.
 *
 * The contract is the same one `AuthForm` keeps, one level up:
 *
 *  • **No domain roles, no roster, no policy.**  `session` is whatever the caller's bridge said; a
 *    `detail` line is free text ("Night shift", "Engineering"), never a role this file invented.
 *  • **No storage, no verification, no direct bridge call.**  `onLogin` / `onLogout` /
 *    `onUpdateProfile` are the only outcomes, so who may sign in — and where that is decided — stays
 *    behind Rules 1/2, and no view writes a database.
 *  • **A refusal keeps the form.**  `error` is the caller's sentence, the secret was already cleared
 *    by `AuthForm`, and the dialog stays open until the caller closes it.
 *
 * A signed-out dialog is `dismissible={false}` by default: a gate that dismisses itself is a gate
 * that opens itself.  Signed in, it closes like any other dialog.
 */

/** Who is signed in, as the caller's backend describes them. */
export interface SessionView {
  displayName: string;
  /** A free-text descriptor — never a hardcoded role. */
  detail?: string;
  /** The resolved avatar, or `null` for the initials fallback. */
  avatar?: AvatarView | null;
}

/** What the signed-in form can change.  Persistence is the caller's business. */
export interface ProfileUpdate {
  display_name?: string;
  detail?: string;
}

export interface ProfileLoginModalProps {
  open: boolean;
  onClose: () => void;
  /** `null` while signed out — which is what selects the credential form. */
  session: SessionView | null;
  onLogin: (credentials: AuthCredentials) => void;
  onLogout: () => void;
  onUpdateProfile: (update: ProfileUpdate) => void;
  /** The attempt is in flight: both forms are disabled and the submit label changes. */
  busy?: boolean;
  /** The refusal to show, verbatim. */
  error?: string | null;
  onDismissError?: () => void;
  /** Dialog heading; defaults to "Profile & sign in". */
  title?: string;
  /** Defaults to "signed in" — see the note above about gates that dismiss themselves. */
  dismissible?: boolean;
}

export function ProfileLoginModal({
  open,
  onClose,
  session,
  onLogin,
  onLogout,
  onUpdateProfile,
  busy = false,
  error = null,
  onDismissError,
  title = "Profile & sign in",
  dismissible,
}: ProfileLoginModalProps) {
  const [draftName, setDraftName] = useState(session?.displayName ?? "");

  // Reset the editable name each time the dialog opens (and when the caller reports a new one, e.g.
  // after a save).  While the dialog stays open and the session does not change, typing is safe.
  useEffect(() => {
    if (open) setDraftName(session?.displayName ?? "");
  }, [open, session?.displayName]);

  const canSaveName =
    !busy &&
    draftName.trim().length > 0 &&
    draftName.trim() !== (session?.displayName ?? "").trim();

  return (
    <Modal
      open={open}
      title={title}
      size="sm"
      onClose={onClose}
      dismissible={dismissible ?? session !== null}
    >
      {session === null ? (
        <AuthForm
          busy={busy}
          error={error}
          errorTitle="Sign-in refused"
          onDismissError={onDismissError}
          onSubmit={onLogin}
          autoFocus
          footer={
            <p className="ui-hint">
              Credentials are verified behind the guarded bridge — this dialog never compares, hashes
              or stores a secret.
            </p>
          }
        />
      ) : (
        <div className="ui-stack">
          <div className="ui-cluster">
            <ProfileMenu
              name={session.displayName}
              detail={session.detail ?? "No further detail recorded."}
              avatar={session.avatar ?? null}
              size="lg"
              actions={[{ id: "sign-out", label: "Sign out", onSelect: onLogout }]}
            />
            <span className="ui-hint">
              Signed in. Use the avatar for the account actions the caller supplies.
            </span>
          </div>

          <Input
            label="Display name"
            hint="What other surfaces show for this session."
            value={draftName}
            disabled={busy}
            onChange={(event) => setDraftName(event.target.value)}
          />

          <Button
            variant="primary"
            disabled={!canSaveName}
            onClick={() => onUpdateProfile({ display_name: draftName.trim() })}
          >
            {busy ? "Saving…" : "Save profile"}
          </Button>
        </div>
      )}
    </Modal>
  );
}

export default ProfileLoginModal;
