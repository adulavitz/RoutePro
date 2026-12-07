import { useId, type FormEvent, type ReactNode } from "react";
import { Button, Modal, Toast, type ModalSize } from "./ui";

/**
 * Opt-in modal-form skeleton — the shape a create/edit dialog takes.
 *
 * Shipped **unmounted**; it exists because the same six decisions were re-made by every form dialog
 * in the reference product, and getting one of them wrong is how two dialogs end up disagreeing:
 *
 *  1. The dialog is the approved `Modal` (Rule 7) — never a hand-rolled backdrop.
 *  2. Fields live in a real `<form>`, so Enter submits and a screen reader sees a form, not a div.
 *  3. The footer is `Cancel` (ghost) then the submit (primary) — one primary action per surface.
 *  4. `busy` disables both buttons and swaps the submit's label, so a double submit cannot fire.
 *  5. A refusal is ONE danger `Toast` inside the dialog, and **the dialog stays open** — closing on
 *     failure is what teaches an operator to believe "saved" means saved.
 *  6. The submit button lives in the footer but belongs to the form through `form={id}`, which is
 *     what keeps the footer outside the `<form>` element without losing implicit submission.
 *
 * The caller owns `busy` and `failure`: this component renders the state, it does not invent it.
 * An action that cannot complete must say so (Rule 8), and only the caller knows whether it did.
 *
 *   <FormModal
 *     open={open}
 *     title={editing ? "Edit record" : "New record"}
 *     busy={busy}
 *     failure={failure}
 *     onSubmit={submit}
 *     onClose={() => setOpen(false)}
 *   >
 *     <Input label="Name" … />
 *     <Checkbox label="Active" … />
 *   </FormModal>
 */

export interface FormModalProps {
  open: boolean;
  title: ReactNode;
  /** The fields; compose them from the `ui/` primitives. */
  children: ReactNode;
  /** Called on submit (button or Enter) while not busy — run the async work, then clear `busy`. */
  onSubmit: () => void;
  onClose: () => void;
  submitLabel?: string;
  /** The submit label while busy. */
  busyLabel?: string;
  busy?: boolean;
  cancelLabel?: string;
  /** A refusal to show inside the dialog.  The dialog stays open while it is set. */
  failure?: string | null;
  failureTitle?: string;
  /** Set false for a dialog that must be answered. */
  dismissible?: boolean;
  size?: ModalSize;
}

export function FormModal({
  open,
  title,
  children,
  onSubmit,
  onClose,
  submitLabel = "Save",
  busyLabel = "Saving…",
  busy = false,
  cancelLabel = "Cancel",
  failure = null,
  failureTitle = "Not saved",
  dismissible = true,
  size = "md",
}: FormModalProps) {
  // Ties the footer's submit button to the form element in the body.
  const formId = useId();

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (!busy) onSubmit();
  }

  return (
    <Modal
      open={open}
      title={title}
      size={size}
      dismissible={dismissible}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {cancelLabel}
          </Button>
          <Button variant="primary" type="submit" form={formId} disabled={busy}>
            {busy ? busyLabel : submitLabel}
          </Button>
        </>
      }
    >
      <form id={formId} className="ui-stack" onSubmit={handleSubmit}>
        {failure ? (
          <Toast variant="danger" title={failureTitle}>
            {failure}
          </Toast>
        ) : null}
        {children}
      </form>
    </Modal>
  );
}

export default FormModal;
