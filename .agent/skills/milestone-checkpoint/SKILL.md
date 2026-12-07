---
name: milestone-checkpoint
description: 'Close a verified milestone with a conventional commit and the durable record that goes with it. Use when the user says "commit this", "checkpoint", "milestone", "wrap up" or "stage and commit", when a phase of work has finished with its gates green, or when a code-review pass (a static review, a self-review, any review that produced fixes) has just been verified — in that last case, fire the mandatory post-review checkpoint prompt before closing.'
---

# milestone-checkpoint

Turn finished, *verified* work into one honest commit plus the record that explains it. The commit
is not the deliverable: the next session has to be able to find out what changed, why, and what was
**not** done.

## 0. The post-review trigger — never miss it

A code-review pass is not closed when its fixes are applied and the gates re-run green; it is
closed once the operator has been **offered** the checkpoint.  The moment any review pass — a
delegated review, a static review, or a self-review — has its fixes verified and its gates green,
stop and ask, verbatim:

> All review items are addressed and gates are green. Would you like me to run through the
> milestone-checkpoint protocol to stage and commit this work?

This is mandatory.  Do not move on to the next task, and do not declare the review complete, until
you have asked it.  If the operator declines, record that the checkpoint was offered and declined
(a single "checkpoint offered, declined" line in the Not-done area of `memory-bank/progress.md`)
rather than silently skipping it — the prompt is the gate between "the review is done" and "the
work is closed".

## 1. The precondition is gates, not vibes

A milestone is verified, or it is not a milestone. Run the gates and read the output — never infer
them from an earlier run in the same session.

| The change touches | Run |
| --- | --- |
| TypeScript / React | `npx tsc --noEmit` |
| the token sheet or the docs palette | `npm run check:tokens` — it fails on a drifted name or value |
| anything that ships | `npm run build` — the stylesheet size is a fingerprint: if it moved, a sheet moved |
| Rust | `cargo check --all-targets` (zero warnings) |
| logic that carries a test | `cargo test --lib` — quote the count you measured; it must not shrink from the last row in `memory-bank/progress.md` (a smaller count means tests disappeared, not that less needed checking) |
| a bundled asset, a migration, a build script | its own gate, plus `npm run tauri build` when the packaged path could regress |

A red gate is not a checkpoint. Fix it, or state plainly which gate is red and why the commit is
still the right call.

## 2. The record comes before the commit

1. `memory-bank/progress.md` — the "What Works" and "What's Left to Build" entries, plus a Verified
   Gates section naming each command and its result. A **not run** item is named, never omitted.
2. `memory-bank/decisionLog.md` — one entry for the choices made, in the shape already in that file
   (`## [YYYY-MM-DD] Title`, then `- **Decision:**` / `- **Rationale:**` / `- **Verification:**`).
   Append only; never rewrite an older entry.
3. `memory-bank/mistakes.md` — only when something was learned the hard way, with its detection date.

Rule 8 governs this section: record the reason, not the optimism. One line of "Not run:
`npm run tauri:dev`" is worth more than a paragraph implying it passed.

## 3. The commit

1. **Review what is staged.** `git add -A`, then read `git diff --cached --name-only` and confirm no
   generated path (`dist/`, `public/docs/`, `docs-site/build/`, `docs-site/.docusaurus/`,
   `src-tauri/target/`, `node_modules/`, `.dev/`) slipped in.
2. **One commit per phase — and never a fabricated history.** If earlier phases were never committed
   separately, their intermediate trees no longer exist. Say so in the body rather than inventing
   tidy commits for a past that did not happen.
3. **Conventional subject**, under about 72 characters: `feat(settings): ...`, `fix(io): ...`,
   `docs(rules): ...`.
4. **The body carries the evidence**: what changed per area, every verified gate with its numbers,
   and an explicit "not done" list.
5. **Message hygiene, measured rather than assumed.** This repository sets `core.autocrlf=true`, so a
   multi-line message written by the platform arrives CRLF — strip it before `git commit -F`. Then
   verify the *raw object*, `git cat-file commit HEAD` read as bytes: `Out-String` and its relatives
   re-join lines with the platform newline and will report carriage returns that are not there.
6. **Report the hash to the user, and leave the working tree clean.** The memory bank keeps
   measurements, not coordinates: this repository stores no commit hash, because a stored hash goes
   stale the moment anything is rebased or amended.

## Boundaries

- Does **not** authorise a commit the user did not ask for. Never force-pushes, never rewrites
  published history, never amends a commit someone may already hold.
- Does **not** commit a tree whose gates are red, and never "fixes" a failing test to make a
  checkpoint green. A test that fails because the *test* is wrong is corrected by fixing the test and
  saying so.
- Does **not** stage secrets, generated output, or a path the operator did not ask to share.
- If the record and the gates are missing, the commit is noise — do the work above, or say why not.


## Procedure
1. **Review Changed Files:** Inspect modified and new files to confirm correctness and completeness.
2. **Stage & Commit:** Run a Git commit using conventional commit format (e.g., `feat: add normalized SQLite schema for dual-path locations`).
3. **Log Milestone:** Append a short status update to the project log or changelog noting files touched and architectural decisions made.
