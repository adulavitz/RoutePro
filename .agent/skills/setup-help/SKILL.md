---
name: setup-help
description: 'Walk the user through any multi-step setup one step at a time. Use when the user asks for help setting up, configuring, installing or getting something running — "help me set up X", "walk me through this", "setup-help". Differentiator: gives exactly one current step, then always lists every remaining step.'
---

# setup-help

Guide the user through a setup in plain English, one step at a time, keeping the whole
remaining path visible so nothing is silently dropped.

## Phase 1 — build the canonical checklist (before the first step)

Assemble the complete list of required steps from every available source:

- the user's own outline of what they are trying to achieve;
- the repository — `README.md`, `package.json` scripts, `docs-site/README.md`,
  `memory-bank/*`, `.cline/rules/*`;
- the current screen and the current state of the machine;
- prerequisites established by **checking, not assuming** — for example `node --version`,
  `rustc --version`, `cargo --version`, `npx tauri --version`.

This checklist is the contract. It is **internal** state and must never be trimmed merely to
make the visible list look shorter.

## Phase 2 — the response format (every single response)

1. **Current step** — ONE coherent setup step. Group tightly related actions and fields from
   the same form or screen, and supply every value the user needs to complete them. Use 1–4
   concise lines. Split only at a real decision, a verification point, or a screen change.
2. A `----` divider.
3. **Still remaining** — a numbered list of the setup steps left after this one. **Max 8 items,
   ever.** Each item is a HEADLINE only: a few words, easy to glance at. No commands, URLs,
   event names, values or explanations — that detail appears only when the item becomes the
   Current step.

Repeat this format for every response until the setup is done, then say the setup is complete
instead of showing the list.

## Phase 3 — state tracking (across responses and sessions)

- Track **all** unfinished checklist items internally, not just the eight on screen. When more
  than eight remain, show the nearest ones individually and merge the later ones into
  phase-level headlines so the list stays at eight or fewer. **Never drop a required step** from
  internal tracking.
- If a new required step is discovered mid-setup, add it to **Still remaining** immediately, in
  the correct order.
- Before **every** response, audit the current step plus the visible list against the canonical
  checklist. If an unfinished step is missing, repair the list before replying.
- When a setup spans sessions, or the user will return to it later, persist the checklist and
  its completed/pending marks to `memory-bank/setup-state.md`:

  ```markdown
  ## <setup topic>
  - [x] <completed step>
  - [ ] <step in progress>      ← current
  - [ ] <pending step>
  ```

  Read that file back before resuming, so a restart does not lose the user's place. Delete the
  file once the setup completes — the record exists to bridge sessions, not to accumulate.

## Rules

- Only ever give instructions for the current step. Never jump ahead.
- Never split one obvious form or tightly related field group into micro-steps; optimise for
  fewer handoffs.
- Keep it concise: short sentences, no filler, and no time estimates.
- Keep the remaining list headline-only.
- When the user finishes a step, promote the next remaining item to Current step.
- If a step can only be verified by the user, say exactly what to run or paste back.
