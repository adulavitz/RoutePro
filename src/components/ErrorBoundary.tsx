import { Component, type ErrorInfo, type ReactNode } from "react";
import { copyDiagnostics, emailDiagnostics } from "../diagnostics";
import { isTauriRuntime } from "../ipc";
import { describeThrowable, logError } from "../logging";
import { Button, Card, CardHeader } from "./ui";

/**
 * Root error boundary — the last line of defence against a blank window.
 *
 * React 19 unmounts the entire root when a render/effect error escapes without a boundary,
 * which leaves `#root` empty; with the dark body background that presents exactly as a "blank
 * dark-blue window".  The boundary keeps the fault inside the tree: the operator sees a themed
 * card with the message, the stack and a Reload button instead of an empty viewport, and the
 * native window stays responsive.
 *
 * Rule 7: the fallback is built from the same Watermelon UI components as the rest of the
 * product — `Card` (danger variant), `CardHeader` and `Button` — so even the failure path
 * inherits the maritime design DNA.
 *
 * Rule 8: `componentDidCatch` is the *only* place a React render error becomes observable, so it
 * flushes the JavaScript stack **plus the React component stack** to the persistent log file
 * before the fallback card renders.  A window the operator has already closed is then still
 * diagnosable from the log, which a console line can never provide.  The card itself also carries
 * the two support actions (copy the report, open a prefilled mail), because a fault is the moment
 * a report is worth sending.
 *
 * Deliberately a class component — `getDerivedStateFromError` / `componentDidCatch` exist only
 * on classes; there is no hook equivalent.
 */
export interface ErrorBoundaryProps {
  children: ReactNode;
  /** Shown in the on-screen heading and the DevTools line, e.g. "Dashboard" / "Settings". */
  label?: string;
}

/** Acknowledgement shown under the crash card's support buttons. */
interface SupportStatus {
  ok: boolean;
  message: string;
}

interface ErrorBoundaryState {
  error: Error | null;
  /** Outcome of the last support action; `null` until one runs. */
  support: SupportStatus | null;
  /** True while a support action is in flight, so the buttons cannot double-fire. */
  supportBusy: boolean;
}

class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null, support: null, supportBusy: false };

  /** Resolved once: the native bridge is present for this whole session or it is not. */
  private readonly online = isTauriRuntime();

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    // A new fault invalidates the previous acknowledgement.
    return { error, support: null };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Keep the diagnostic in DevTools; the rendered card below stays mounted and readable.
    console.error(
      `[render] ${this.label} tree error:`,
      error,
      info.componentStack,
    );
    // Rule 8: the same fault goes to the persistent log file, with the component stack folded in
    // — it is the only record that says *where* in the tree the failure happened.
    logError(
      `[render] ${this.label} tree error: ${error.stack || error.message}` +
        (info.componentStack ? `\nComponent stack:${info.componentStack}` : ""),
    );
  }

  /** Heading label for this boundary; also the window that carries the report. */
  private get label(): string {
    return this.props.label ?? "Tauri Master Template";
  }

  /** What the operator saw, travelling with the report so support does not have to guess. */
  private get faultContext(): string {
    const { error } = this.state;
    return `Unhandled render error in the ${this.label} window:\n${error?.stack || error?.message || "unknown error"}`;
  }

  /** Runs a support action, then reports the outcome under the buttons. */
  private async runSupport(action: "copy" | "mail"): Promise<void> {
    this.setState({ supportBusy: true });
    try {
      const attempt =
        action === "copy"
          ? await copyDiagnostics(this.faultContext)
          : await emailDiagnostics(this.faultContext);
      this.setState({
        supportBusy: false,
        support: {
          ok: attempt.ok,
          message: attempt.ok
            ? action === "copy"
              ? "Diagnostics copied — paste them into your support request."
              : "Your mail client opened with the report pre-filled."
            : attempt.reason ?? "The action did not complete.",
        },
      });
    } catch (err: unknown) {
      // The helpers are documented not to throw.  If one ever does, it must still be visible
      // rather than swallowed by the boundary that is already handling a fault.
      this.setState({
        supportBusy: false,
        support: { ok: false, message: describeThrowable(err) },
      });
    }
  }

  render(): ReactNode {
    const { error, support, supportBusy } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="crash-screen" role="alert">
        <Card className="crash-screen__card ui-stack" variant="danger" padding="lg">
          <CardHeader
            headingLevel={1}
            titleClassName="ui-text--danger"
            title={`${this.label} hit an unexpected error`}
            subtitle="The window is still alive — the fault is isolated to the interface tree. Reload to rebuild it; the Rust backend is unaffected."
          />
          <pre className="crash-screen__stack">{error.stack || error.message}</pre>
          <div className="ui-cluster ui-cluster--wrap">
            <Button variant="primary" onClick={() => window.location.reload()}>
              Reload
            </Button>
            <Button
              variant="secondary"
              disabled={supportBusy}
              onClick={() => void this.runSupport("copy")}
            >
              Copy diagnostics
            </Button>
            <Button
              variant="secondary"
              disabled={supportBusy || !this.online}
              onClick={() => void this.runSupport("mail")}
            >
              Email diagnostics
            </Button>
          </div>
          {/* Persistent acknowledgement: a support action that fails must say so, not blink out. */}
          {support ? (
            <p className={support.ok ? "ui-hint" : "ui-text--danger"}>{support.message}</p>
          ) : null}
          <p className="ui-hint">
            This fault was written to the application log file, with the React component stack
            attached. {this.online
              ? "Use the buttons above to send it, or Settings → Help to open the log folder."
              : "The Tauri backend is not connected, so only the clipboard is available."}
          </p>
        </Card>
      </div>
    );
  }
}

export { ErrorBoundary };
export default ErrorBoundary;
