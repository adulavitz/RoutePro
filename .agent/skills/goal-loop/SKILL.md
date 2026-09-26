---
name: goal-loop
description: 'Draft verifiable goal contracts and run persistent agent loops. Use for "goal loop", "Ralph loop", autonomous or batch run setup, "keep going until X passes", monitoring a long-running agent, or troubleshooting a loop that will not stop.'
---

# Goal Loop — architecting the outcome

`/goal` (the "Ralph loop") makes an agent persist through
`plan → act → test → review → iterate`. When a turn ends before the goal is met, the agent
auto-continues instead of waiting for input. The loop ends at its **stop condition**, a user
pause, or the token budget.

Two things it is not:

- It is **not** a budget command, a safety boundary, or "run forever".
- It is **not** a replacement for planning. A goal is a *contract enforced by verification* —
  without a verifiable stop condition there is nothing to enforce.

## Systemise the outcome before starting

An outcome is systematic when a third party could decide, mechanically, whether it was
reached. The stop condition is a command or a measurable state — never a feeling.

| Fits a goal loop | Does not fit |
| --- | --- |
| A migration with a passing test suite at the end | Exploratory work and spikes |
| Lifting coverage to a target number | "Improve this", "clean up the code" |
| Driving a failing gate to green (`tsc`, `cargo check`, `npm run build`) | Anything with no definition of done |
| Bug-repro-then-fix, deploy retry with backoff | Production credentials, destructive shared-infra work |

Establish a **working baseline first**. In this repository that means `npx tsc --noEmit`,
`npm run build` and `cargo check` all pass *before* the loop starts, so a later red is
attributable to the loop rather than to the tree it inherited.

## The 4-part contract (every goal needs all four)

1. **Objective** — one sentence, one concrete outcome.
2. **Constraints** — what must NOT change (public API, files, conventions, guardrails).
3. **Validation command** — the exact shell command that proves progress.
4. **Stop condition** — verifiable: "stop when X passes", OR "stop when the next change needs
   a human or product decision".

Also state what to read first, how to checkpoint, and where the progress log goes.

## The deliverable

When asked for a goal prompt, return **only** the contract body as a Markdown block, one item
per line, with **no** `/goal` prefix — the user adds that command in the composer.

```
**Objective:** <one-sentence objective>
**Read first:** <files / memory-bank/activeContext.md / issue>
**Constraints:** <what not to change; which guardrails apply; no new dependencies>
**Validate:** <checks during work + the final acceptance command>
**Checkpoints:** work in checkpoints; append one line per checkpoint to the progress log
**Stop when:** <verifiable condition>, OR when further changes require human/product input
```

### Worked example — bound to this repository's gates

```
**Objective:** Make the packaged documentation window render the current docs bundle.
**Read first:** memory-bank/activeContext.md, memory-bank/progress.md, docs-site/README.md
**Constraints:** no new dependencies; Watermelon UI only (Rule 7); no new capability scope; do
not add to app.windows (Rule 6)
**Validate:** during work `npx tsc --noEmit` and `cargo check`; final acceptance `npm run build`
then `npm run tauri build`
**Checkpoints:** after each gate, append one line to memory-bank/activeContext.md
**Stop when:** `npm run tauri build` exits 0 AND `dist/docs/user-help/verification/index.html`
exists, OR when a change needs a product decision
```

## Writing rules

- **One objective, one stop condition.** Not a backlog.
- **Forbid reward-hacking verbatim:** "Do not delete, skip, weaken or narrow tests to make the
  goal pass." A gate that was relaxed is not a gate.
- **Forbid scope creep:** "Do not refactor unrelated code. Do not add dependencies."
- Match checks to the change; do not demand the full suite after every edit.
- Give the agent a pause condition: "If <condition>, pause and ask before proceeding."
- **Never instruct the agent to write an ADR or a `memory-bank/decisionLog.md` entry it was not
  asked for.** Propose it instead — that log is the user's record, not the agent's.
- Respect the runtime's prompt-length limit; link long detail from
  `memory-bank/activeContext.md` rather than inlining it.
- Use exact paths, commands and issue numbers.

## Launching, monitoring, and drift

1. Identify the agent, interface and working directory.
2. Confirm the runtime's goal/loop support in its own current documentation — lifecycle states,
   budgets and pause semantics vary and are not transferable between runtimes.
3. Start the loop with the agreed contract and verify it is active.
4. Know the pause, stop and resume controls **before** an overnight run.

Every monitoring check ends with **one line to the user**: what the agent is doing and whether
it is on track.

- **Minor drift** — send a correction and confirm it landed.
- **Loose objective** — pause, inspect status, tighten the objective, resume.
- **Bad mess** — stop, review the diff, undo only what that run produced, rewrite the goal.
  Never `git reset --hard` or blanket-stash: other work may be in the tree.
- **Always review the diff before merging.** A loop that stopped is not a loop that succeeded.

## Pitfalls

- **No saved goal after a restart** — verify the runtime's persistence behaviour before assuming
  a server-side resume.
- **The loop will not start** — read the real error (flags, authentication, limits) instead of
  advising a version update.
- **A loop that never stops** — the stop condition is missing, or it tests the wrong thing.
