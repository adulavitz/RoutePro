# Agent Skills

Curated, portable **Agent Skills** for this repository. Each skill is a folder holding a
`SKILL.md` (YAML frontmatter + Markdown instructions) plus optional `scripts/`,
`references/` and `assets/` subfolders, which the agent loads only when it needs them.

The layout follows the open **Agent Skills** standard (agentskills.io), so these folders are
portable to any client that reads `SKILL.md`. `goal-loop`, `setup-help` and `decision-critic` are
adapted from [davidondrej/skills](https://github.com/davidondrej/skills) and re-bound to this
template's numbered guardrails; `code-simplification` is adapted from
[sammcj/agentic-coding](https://github.com/sammcj/agentic-coding). `milestone-checkpoint`,
`anti-thrashing-guardrail`, `modular-architecture-enforcer`, `interface-design-and-review` and
`template-harvest` were written for this repository's own workflow (checkpoint practice, execution
timing, module boundaries, UI review and the harvest pass that brings a finished donor app's hardening
and domain-neutral blocks back here) and bound to its gates and records. `technical-documentation` is
**vendored** from [wondelai/skills](https://github.com/wondelai/skills) (MIT) — an adaptation of
Google's Developer Documentation Style Guide and Technical Writing courses, CC BY 4.0 — with its seven
`references/` files kept byte-identical to upstream and one repository-owned `## Local binding` section
appended, so an upstream upgrade is a file swap.

## The skills

| Skill | Folder | Fires when |
| --- | --- | --- |
| `goal-loop` | `goal-loop/` | Work must persist autonomously to a **verifiable stop condition** ("keep going until the build is green"), or a running loop needs monitoring, pausing, tightening or debugging. |
| `setup-help` | `setup-help/` | The user asks to be walked through a setup, install, configuration or environment bring-up — one step at a time, with every remaining step visible. |
| `decision-critic` | `decision-critic/` | Before declaring a non-trivial task done, or whenever the user asks to see or challenge the decisions that were made. |
| `milestone-checkpoint` | `milestone-checkpoint/` | A verified milestone is ready to close — "commit this", "checkpoint", "wrap up", "stage and commit" — after the gates are green and the memory-bank entries are written; also fired by the mandatory post-review prompt once a review pass is verified. |
| `anti-thrashing-guardrail` | `anti-thrashing-guardrail/` | The agent is circling — restating that it "has the full picture", re-planning an accepted task, or acknowledging work instead of executing it. Consulted **before** multi-step planning: plan once, decide definitively, break the loop by naming the next atomic action. |
| `modular-architecture-enforcer` | `modular-architecture-enforcer/` | Adding a feature, refactoring, or creating/extracting a module — one responsibility per file, explicit DTOs across boundaries, no hidden state or disk re-reads, modules that stay portable. |
| `code-simplification` | `code-simplification/` | Reviewing or refactoring toward the simplest solution that still meets the requirement — "simplify this", "reduce complexity", "clean this up", "remove the abstraction" — without dropping a requirement or a guardrail. |
| `interface-design-and-review` | `interface-design-and-review/` | Designing, modifying or reviewing a UI surface — a view, layout, form, modal, popover or workflow ("review this screen", "this form feels cluttered", "fix this dropdown"): modal-vs-workspace separation, the keyboard/focus contract, field honesty and token-only colour, closed by a four-check self-critique. Dormant for backend Rust, file handling, SQL and migrations. |
| `technical-documentation` | `technical-documentation/` | Writing, auditing, rewriting or updating **human-facing documentation** — a README, a User Help page, a Technical page, a guide, or a docs-set-wide style pass ("audit our docs", "review this README", "these docs are confusing"): confirm the reader and the document type first, verify every command, label and path against the code, then apply Google's Developer Documentation Style Guide in severity order (structure → voice → words) and report the fixed `Documentation Audit:` block. **Dormant** for code comments, UI copy, memory-bank entries and anything under `.cline/` or `.agent/skills/`. |
| `template-harvest` | `template-harvest/` | Work from a finished or mature donor app has to come back into this template — "harvest this app into the template", "what should we lift from this project", "de-domain this module", "post-project wrap-up": inventory and diff, Tier A hardening versus Tier B opt-in block (unmounted by default) versus leave behind, de-domaining and boundary check, then the gates, the donor-residue scan, the memory-bank record and one checkpoint commit. |

`interface-design-and-review` ships one reference, loaded only when the body says so:
`references/interface-review-checklist.md` — the per-check verification steps, the greps, and the
pitfalls this tree has already been bitten by.

`technical-documentation` ships seven, and the body names the moment for each:
`references/document-types.md` (choosing or restructuring a doc type), `references/audit-checklist.md`
(**before** any audit or rewrite — the rule IDs cited in findings live there),
`references/procedures-and-code.md`, `references/structure-and-formatting.md`,
`references/voice-and-words.md`, `references/api-reference.md` and `references/release-notes.md`.

## Format contract (do not break these)

- Frontmatter `name` is lowercase, hyphenated, 1–64 characters, and **exactly matches the
  parent folder name**. A mismatch silently prevents the skill from loading.
- `description` states **what** the skill does **and when** to use it, including the phrases a
  user would actually say. Single-quote the whole value when it contains `: ` — an unquoted
  colon-space is parsed as a nested mapping by strict YAML parsers.
- No `<` or `>` in frontmatter values (they can inject into a system prompt).
- Relative paths only, forward slashes regardless of platform.
- Skills are snapshotted at session start: editing one requires a new session to take effect.

## How these are applied automatically

A skill folder is inert on its own — nothing reads it unless the agent is told it exists.
Registration spans **five surfaces**, and **every one of them is updated in the same change**:

1. The skill folder — `.agent/skills/<name>/SKILL.md`, to the format contract above.
2. `.cline/rules/agent-skills.md` — the rule file the agent always has in context, carrying the
   trigger table.
3. `MASTER_GUARDRAILS.md` Rule 10 — the canonical statement: the registered set and its **count**.
4. `.cline/rules/tauri-standards.md` Rule 10 — the condensed standards form, which names the set.
5. This file — the human-readable index and authoring contract.

The root `README.md` repeats the set for a reader who arrived from outside the agent's context, and
`AGENTS.md` deliberately **points at** these surfaces instead of enumerating them. Neither is a
registration surface: a sixth list is a sixth thing to drift. The count is stated in three places
(Rule 10 twice, and here), so adding a skill is a five-file edit, not a two-file one — the earlier
"two-file change" wording is exactly how a skill ended up present as a folder while several files
agreed it did not exist.

## Adding a skill

1. Create `.agent/skills/<skill-name>/SKILL.md` to the format contract above. Name it after
   **one** concern; resist bundling.
2. Register it in all five surfaces listed above — the activation table first, since that is the one
   the agent always has in context — and update the count wherever a surface states one.
3. Give the body *this* workspace's gates and records: the real commands (`npx tsc --noEmit`,
   `npm run build`, `npm run check:tokens`, `cargo check`, `npm run tauri:dev`) and the real
   memory-bank paths. A generic body fires at the right moment and then does the wrong thing.
4. Record the addition in `memory-bank/decisionLog.md`.
5. Keep the body small and free of time-sensitive statements ("as of Q4 2024…"); push
   rarely-needed detail into `references/`.
6. Cross-check before committing: the folders under `.agent/skills/` and each of the five surfaces
   must agree, in both directions — an unregistered folder is inert, an unbacked row is a promise
   the agent cannot keep.
