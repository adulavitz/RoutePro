# Interface Review Checklist

Loaded by `.agent/skills/interface-design-and-review/SKILL.md` when a dialog, popover, picker, form
or screen is being designed or reviewed. Every check below ends in something observable in the code
or in `npm run tauri:dev`; a check that could not be verified is reported as owed, never as passed.

Two surfaces in this template exist today and one arrives with the shell port — read the status
column before verifying a control that may not be in the barrel yet.

| Surface | Status in this template |
| --- | --- |
| `Modal` (`src/components/ui/Modal.tsx`) | present, mounted by the crash card |
| `Input` / `Switch` / `Toggle` / `RadioGroup` / `Card` / `Badge` / `Toast` | present |
| `Popover`, `Combobox`, `Checkbox`, `Textarea`, `Progress`, `Spinner` | approved vocabulary, **arrives with Port Phase 3** |

## 1. Focus & keyboard navigation

What "clean" looks like:

| Surface | Focus in | Focus out | Escape |
| --- | --- | --- | --- |
| `Modal` | on open, into the dialog (an `autoFocus` field inside keeps it) | restored to the element focused before it opened | closes only while `dismissible` |
| `Popover` *(when present)* | panel takes focus unless `triggerMode="hover"` (hover must not steal focus, or `onBlur` closes the tooltip it just opened) | back to the trigger | closes and returns focus |
| `Combobox` *(when present)* | the field itself; Arrow/Home/End move an active option via `aria-activedescendant` | `Tab` closes the list; focus continues normally | closes the LIST and `stopPropagation`s, so a dialog behind it stays open |

Verify:

1. Tab into the surface, press `Escape`, then press `Tab` again — the next stop must be the element
   after the trigger, not the top of the page.
2. Open a nested dialog (a confirmation above a form) and confirm the parent passes `inert` while the
   top one is open; Tab must not reach the layer behind.
3. Select a value in a picker and immediately type — the field must accept the keystroke.

Pitfalls already recorded here, and what they teach:

- **Focus theft on re-render.** A focus effect that depends on a handler's *identity* re-runs on
  every keystroke: it restores focus outside and pulls it back, so a text field accepts exactly one
  character and backspace does nothing. `Modal` reads `onClose` and `dismissible` through refs and
  depends on `open` alone — a new dialog keeps that shape, and never re-runs the handoff because a
  *sibling* opened (`memory-bank/mistakes.md`, the "one character" entry).
- **Nested labels.** A control that brings its own `<label>` must not be nested inside another
  labelling element — compose `SwitchControl` when the row supplies the label.
- **A popover that closes on `click`.** By the time `click` fires the field may already have lost
  focus and closed the list, swallowing the choice. A filtered picker commits on `mousedown` with
  `preventDefault` for exactly this reason (this is what `Combobox` does when it lands).
- **Escape must be claimed once.** A disclosure inside a dialog stops propagation on Escape, or one
  keystroke dismisses both layers and the operator loses the form they were filling in.

## 2. Visual clutter & layout

Ask: can the operator answer "what am I doing here" without scanning a second, unrelated table?

- **A page is a register or a workspace; a task is a dialog.** In this template Settings is a
  genuine native window (Rule 6), so a settings surface is a **pane** in that window and never a
  `Modal`; `Modal` is for in-window confirmations and sub-tasks. A settings surface is one concern
  per file behind a barrel, with the tab vocabulary in one place so the rail and the deep-link
  validator cannot disagree.
- Two form builders side by side, a data table underneath a form builder, or a form inline in a
  register are the smells. Move the sub-task into a `Modal`, or split the page into tabs/toggles.
- Inside a dialog, keep one column of related fields and put the actions in `footer`; a dialog with
  a table *and* a form *and* a manager is two dialogs.
- Every list needs its honest empty and failure state ("no records yet" vs "the backend could not be
  reached" — never a blank surface, never a fabricated zero).

## 3. Field ambiguity

- **Label the real-world quantity.** Name what is measured, not the container it arrives in; a label
  plus a hint that names the unit beats a clever label alone.
- **Hints carry the multiplier and the unit**, in the operator's words, including a worked example.
- **`autoComplete="off"` on every domain field** (a code, a name, a location, a tag, a unit). Keep the
  browser's semantics only for credentials: `current-password` on a stored secret, `new-password` on
  one being set.
- **Numeric entry:** `inputMode="numeric"` / `"decimal"` + `mono` + a string draft, with the range
  stated where a range exists. `step`/`min` belong on a `type="number"` field; do not mix a spinner
  into a field whose value is parsed and validated in Rust anyway.
- **Invalid state is visible and announced:** `invalid` (danger border + `aria-invalid`) plus the
  reason in `hint` or a `Toast` — never a silent refusal.
- **A placeholder is not a label.** Use `label`; a placeholder that vanishes on the first keystroke
  must never be the only description of what belongs in the field.

## 4. Mouse interaction & state

- Selecting an option leaves the control usable: the draft text stays editable, and the clear path
  is a control (a reset action), never "select-all then Delete".
- **`[ + Add New... ]` is an explicit action, not a side effect of typing.** A typed-but-unknown
  value raises an inline confirmation naming the value — *Unrecognized value "…". Would you like to
  add this to your saved list?* — with **Add & use** / **Cancel**, and nothing is stored until it is
  confirmed. A typed-but-unknown value is never silently persisted.
- **Keep the draft apart from the committed value.** One state for what is typed, one for what is
  stored; an effect on the committed value re-seeds the draft (a dialog re-seed, a basis change)
  without fighting the keyboard. Key a rename buffer by the stable identity, not the edited text, or
  the field loses focus on every character.
- Busy work shows its own state (`Saving…`, a disabled action, an indeterminate activity mark for
  work with no honest percentage) and a refusal shows its reason inline — a control that looks dead
  is a defect.
- A destructive action is a `Modal` confirmation naming what is destroyed, with the destructive
  button not first in the row.

## 5. Colour & contrast

- Tokens only, from `src/styles/theme.css`: `--surface-canvas` behind `--surface-card`, sunken wells
  for inputs, `--accent` for the primary action and the selected state, `--success` seafoam (never a
  neon green), `--warning` amber, `--danger` for a destructive or failed state.
- Accent is for the ONE primary action in a view. Two primaries side by side is the common
  regression; demote one to `secondary`.
- Never branch on the theme in a component; the light theme is a remap of the same token names.
  `npm run check:tokens` guards the documentation's copy of the palette.

## 6. Reporting the critique

Close with the four named checks and a one-line verdict each — what was verified and how (read the
code, or observed in `npm run tauri:dev`). If a check could not be run, say so and name the risk;
that is the same honesty Rule 8 asks of the log. Then the gates: `npx tsc --noEmit`,
`npm run build`, `cargo check` when Rust moved, and `npm run tauri:dev` for the visual pass — never
an external or headless browser (Rule 6).
