---
name: interface-design-and-review
description: 'Guidance and self-critique heuristics for designing intuitive, professional frontend interfaces. Use when creating, modifying, or reviewing React, HTML or Tauri UI/UX components, layouts, forms, modals or user workflows — "review this screen", "this form feels cluttered", "fix this dropdown", "clean up this modal".'
---

# Interface Design & Review Guidelines

Use this skill when designing, implementing, or reviewing UI components, user workflows, forms, or data entry interfaces. It enforces clean visual hierarchy, modal discipline, accessible keyboard focus management, and a mandatory self-critique step.

## Core Interface Principles

- **Modal vs. Workspace Segregation:** Main pages must remain clean overview registers or focal workspaces. Complex data entry forms, inline configuration additions, or sub-tasks must live inside dedicated popup modals or discrete sub-views that open, complete, and close. Never stack full form builders and data tables on top of each other on the same screen.
- **Controlled Dropdowns & Comboboxes:**
  - Dropdowns must respond cleanly to both mouse clicks and keyboard events (`Escape`, `Enter`, Arrow keys).
  - Pressing `Escape` must dismiss the dropdown popover cleanly without locking the input field or trapping focus.
  - Making a selection must leave the input in an editable state or provide a clear reset control without requiring manual text selection and deletion.
  - Include an explicit inline `[ + Add New... ]` action inside selection dropdowns when dynamic entity creation is supported.
- **Field Honesty & Autocomplete Safety:**
  - Standardize input labels to reflect real-world user mental models — name the quantity, not the collection ("multi-package factor" beats a vague "packages").
  - Disable native browser autocomplete (`autoComplete="off"`) on custom domain inputs to prevent incorrect field data leakage.
  - Use specific input types with clear helper text for numeric values, and state the unit and the multiplier in the hint.
- **Harmonious Color & Contrast:**
  - Enforce visual hierarchy through balanced contrast (e.g., subtle dark background canvas, elevated card surfaces, clear high-contrast active state indicators).
  - Use functional color accents sparingly (e.g., primary action blue, success teal, caution/warning amber, neutral borders).
- **Navigation & Submenu Tabs (no 4-border ECDIS chrome):**
  - Three surfaces only: a persistent left rail + expandable drawer for top-level modules and configuration; a context-sensitive, dismissible floating/dockable toolbar shown only when an active tool demands it (`×` / `Esc` to dismiss, dock toggle to park); a right-click context menu (reserved) for spatial, cursor-anchored actions such as inspecting the clicked chart tile/object.
  - A drawer carries at most 4–5 simulated tabs (`role="tablist"`); a further concern joins a tab behind a subtle section divider before a new tab is added.
  - Unselected tabs keep a subtle border/outline and a clear hover state; the selected tab is a high-contrast **teal** tile with **white** text — never the primary-action blue, which would read as a button or switch.

## Mandatory Self-Critique Step

After designing or refactoring any UI component, perform a brief self-critique evaluating the design against these 4 checks before declaring the code ready:

1. **Focus & Keyboard Navigation Check:** Does closing or escaping a popover/modal restore keyboard control cleanly without trapping focus?
2. **Visual Clutter & Layout Check:** Is the user forced to look at multiple unrelated tasks or tables simultaneously? (If yes, move sub-tasks into modals or tabbed containers).
3. **Field Ambiguity Check:** Are all labels, helper texts, and placeholder units 100% unambiguous to an end-user?
4. **Mouse Interaction & State Check:** Does selecting an option freeze or lock the input state unexpectedly?

## In this repository

This skill governs design and review; it never overrides a numbered guardrail, and every
recommendation below is delivered through the primitives that already exist.

- **Scope.** It fires on UI work — a view, layout, form, modal, popover or workflow. A backend task
  (Rust file handling, a migration, a query, a command) is not its work: stay dormant and keep the
  context tokens for the task at hand.
- **Controls and colour are Rule 7's.** Compose from `src/components/ui/` through its barrel; a
  control that does not exist gets a variant **in the set**, never a styled `<button>` in a view.
  Every colour, radius, spacing and shadow comes from `src/styles/theme.css` — an inline `style` or
  a hex literal is a defect however good it looks, and the light theme must still read.
- **"Use specific input types" resolves to the house convention.** Numeric entry is a controlled
  `Input` with `inputMode="numeric"` / `"decimal"`, `mono`, and a string draft, plus a hint naming
  the unit and the multiplier. The native stepper (`type="number"` with `step` / `min`) is used only
  where a spinner is genuinely wanted — never for a field whose value is parsed and validated in
  Rust anyway, because a controlled field that rewrites what the operator is typing is the failure
  this convention prevents.
- **The keyboard contract is partly built — verify what exists, never re-implement it, and never
  fake it.** `Modal` is implemented today: it moves focus in on open, restores it to the previously
  focused element on close, and closes on Escape only while `dismissible`. `Popover`, `Combobox`,
  `Checkbox`, `Textarea`, `Progress` and `Spinner` are approved vocabulary arriving with the shell
  port (Port Phase 3) — until a control is actually in `src/components/ui/`, a new disclosure is a
  `Modal` or a plain `Button` toggling in-tree content, **never** a hand-rolled floating panel with
  its own ad-hoc Escape handling. Check the barrel before assuming a primitive is absent.
- **Settings is a genuine native window, not a dialog** (Rule 6). A settings surface is therefore a
  pane inside that window, never a `Modal`; `Modal` is for in-window confirmations and sub-tasks. A
  pane-per-concern split is the approved structure — one concern per file behind a barrel, with the
  tab vocabulary in one place so the rail and the validator cannot disagree — so a settings surface
  never becomes one monolithic modal that grows a form, a table and a manager.
- **Navigation, drawer and tab selection are Rule 7 §8's.** The three-surface model, the top-level
  module tree (`Charts`, `Voyage Planning`, `Hydro & Met`, `Vessel & Resources`, `Help & Support`),
  the 4–5-tab drawer cap with a hairline divider before another tab, the teal `--tab-active-bg`
  selected tile (`--tab-active-fg` white copy, `--tab-border` unselected rim, `aria-selected` as the
  state hook) and the control ergonomics — state-titled `Toggle` rows for two-choice options,
  explanations behind `ⓘ`, actions separated from state, Chart Properties / metadata out of the
  drawer — are stated in `.cline/rules/ui-standards.md` §8 and measured by `npm run check:telemetry`.
  Never restyle a tab in a view: the tab is the curated `Button` with the `.ui-btn.setup-drawer__tab`
  face. The **segmented button** (`RadioGroup variant="segment"` — equal-width tiles, no radio
  circles, `--tab-border` rim, the orange `--segment-active-bg` selected state) and the **theme
  selector preview buttons** (`Day` / `Dusk` / `Night` faces below the four-tab strip, one
  `--scheme-<tone>-*` palette each — hover is a halo ring plus glow, selected is the active fill
  inside a ring of its own ink — behind a hairline and light padding) are the same standard's
  other two rows: never hand-roll a radio-dot row or a scheme swatch in a view.
- **Load `references/interface-review-checklist.md` before reviewing a dialog, popover or picker
  with a keyboard**, or when a field's label or unit is in question. It carries the per-check
  verification steps, the greps, and the pitfalls this tree has already been bitten by — focus theft
  on re-render, a list that closes on `click` before the press resolves, a draft that fights the
  operator's keyboard. Do not preload it for a change that has no dialog and no form.
- **Report the self-critique in the reply**, under the four check names above, with an honest
  verdict per check. It is a statement about code that was read, never a fabricated record; a
  genuinely architectural choice goes to `memory-bank/decisionLog.md` in its existing shape.
- **Gates are unchanged by a UI change:** `npx tsc --noEmit`, `npm run build` (`cargo check` when
  Rust moved), and visual confirmation only through `npm run tauri:dev` — never an external browser
  (Rule 6).
