# Agent Skills

Curated, portable **Agent Skills** for this repository. Each skill is a folder holding a
`SKILL.md` (YAML frontmatter + Markdown instructions) plus optional `scripts/`,
`references/` and `assets/` subfolders, which the agent loads only when it needs them.

The layout follows the open **Agent Skills** standard (agentskills.io), so these folders are
portable to any client that reads `SKILL.md`. The three skills here are adapted from
[davidondrej/skills](https://github.com/davidondrej/skills) and re-bound to this template's
numbered guardrails.

## The skills

| Skill | Folder | Fires when |
| --- | --- | --- |
| `goal-loop` | `goal-loop/` | Work must persist autonomously to a **verifiable stop condition** ("keep going until the build is green"), or a running loop needs monitoring, pausing, tightening or debugging. |
| `setup-help` | `setup-help/` | The user asks to be walked through a setup, install, configuration or environment bring-up — one step at a time, with every remaining step visible. |
| `decision-critic` | `decision-critic/` | Before declaring a non-trivial task done, or whenever the user asks to see or challenge the decisions that were made. |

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
Recognition is wired in two places, and **both must be updated when a skill is added or
renamed**:

1. `.cline/rules/agent-skills.md` — the rule file the agent always has in context, carrying the
   trigger table.
2. `MASTER_GUARDRAILS.md` Rule 10 — the canonical statement of the standard.

## Adding a skill

1. Create `.agent/skills/<skill-name>/SKILL.md` to the format contract above. Name it after
   **one** concern; resist bundling.
2. Register it in the activation table of `.cline/rules/agent-skills.md` and in
   `MASTER_GUARDRAILS.md` Rule 10.
3. Record the addition in `memory-bank/decisionLog.md`.
4. Keep the body small and free of time-sensitive statements ("as of Q4 2024…"); push
   rarely-needed detail into `references/`.
