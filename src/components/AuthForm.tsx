import { useState, type FormEvent, type ReactNode } from "react";
import { Button, Input, Toast } from "./ui";

/**
 * Opt-in credential-form skeleton — "unlock this workspace" without the roster.
 *
 * Shipped **unmounted**.  It is the domain-neutral half of a startup gate: an identifier, a secret,
 * one primary action, and a failure that is *stated* rather than implied.  What it deliberately does
 * not do is decide who is allowed in — verification belongs behind the guarded bridge (Rules 1/2),
 * so the caller's `onSubmit` is the only thing that knows a secret is correct.
 *
 *   <AuthForm
 *     identifierLabel="Operator"
 *     secretLabel="PIN"
 *     submitLabel="Unlock workspace"
 *     busy={busy}
 *     error={error}
 *     onSubmit={(credentials) => void signIn(credentials)}
 *   />
 *
 * Three contract points, all ported from the reference gate because each one was a defect first:
 *
 *  • **The secret is cleared from state on submit, whichever way the attempt went.**  A rejected
 *    secret has no business sitting in a component's state while the error is on screen.
 *  • **Nothing here compares, hashes or caches it** — the value crosses the boundary once and the
 *    caller reports the outcome through `error`.
 *  • **No "continue anyway".**  When the gate cannot verify, it says so; a bypass would be a lock
 *    that unlocks itself.
 *
 * Wrap it in the approved `Modal` (`dismissible={false}`) for a startup gate, or render it in a
 * panel.  This component renders no surface of its own, which is what keeps it usable in both.
 */

/** What a credential form produces.  Never persisted, never logged. */
export interface AuthCredentials {
  identifier: string;
  secret: string;
}

export interface AuthFormProps {
  identifierLabel?: string;
  identifierHint?: string;
  /** Native autocomplete token — e.g. `"username"`. */
  identifierAutoComplete?: string;
  secretLabel?: string;
  secretHint?: string;
  /** Native autocomplete token — e.g. `"current-password"` or `"new-password"`. */
  secretAutoComplete?: string;
  submitLabel?: string;
  /** The submit label while busy. */
  busyLabel?: string;
  busy?: boolean;
  /** The refusal to show.  Cleared by the caller through `onDismissError`. */
  error?: string | null;
  errorTitle?: string;
  onDismissError?: () => void;
  onSubmit: (credentials: AuthCredentials) => void;
  /** Secondary actions (switch to "create an account", a recovery note). */
  footer?: ReactNode;
  autoFocus?: boolean;
}

export function AuthForm({
  identifierLabel = "Account",
  identifierHint,
  identifierAutoComplete = "username",
  secretLabel = "Secret",
  secretHint,
  secretAutoComplete = "current-password",
  submitLabel = "Sign in",
  busyLabel = "Working…",
  busy = false,
  error = null,
  errorTitle = "Sign-in refused",
  onDismissError,
  onSubmit,
  footer,
  autoFocus = false,
}: AuthFormProps) {
  const [identifier, setIdentifier] = useState("");
  const [secret, setSecret] = useState("");

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (busy) return;
    // Captured first, then cleared: the caller gets the value it needs, and no rejected secret is
    // left behind in state while the refusal is on screen.
    const attempt = { identifier, secret };
    setSecret("");
    onSubmit(attempt);
  }

  return (
    <form className="ui-stack" onSubmit={handleSubmit}>
      {error ? (
        <Toast variant="danger" title={errorTitle} onDismiss={onDismissError}>
          {error}
        </Toast>
      ) : null}

      <Input
        label={identifierLabel}
        hint={identifierHint}
        autoComplete={identifierAutoComplete}
        value={identifier}
        disabled={busy}
        autoFocus={autoFocus}
        onChange={(event) => setIdentifier(event.target.value)}
      />

      <Input
        label={secretLabel}
        hint={secretHint}
        type="password"
        autoComplete={secretAutoComplete}
        value={secret}
        disabled={busy}
        onChange={(event) => setSecret(event.target.value)}
      />

      <Button variant="primary" type="submit" block radius="lg" disabled={busy}>
        {busy ? busyLabel : submitLabel}
      </Button>

      {footer}
    </form>
  );
}

export default AuthForm;
