# Rule: Agent Skills Activation

## The Mandate
`.agent/skills/` holds this repository's curated **Agent Skills** — the open agentskills.io
format, one folder per skill containing a `SKILL.md`. A skill folder is **inert**: nothing reads
it unless a rule names it. This rule is the activation surface. Adding, renaming or removing a
skill means editing the table below in the same change; a skill that is not in the table is not
part of the workflow.

## 1. Recognize (this table is always in context)

| Skill | Read this file | Activate when |
| --- | --- | --- |
| `goal-loop` | `.agent/skills/goal-loop/SKILL.md` | Work must persist autonomously to a **verifiable stop condition** ("keep going until `<gate>` passes"), or an existing loop needs monitoring, pausing, tightening or debugging. |
| `setup-help` | `.agent/skills/setup-help/SKILL.md` | The user asks to be walked through a setup, install, configuration or environment bring-up — "help me set up …", "walk me through this". |
| `decision-critic` | `.agent/skills/decision-critic/SKILL.md` | Before declaring a non-trivial task complete, when the user says "decisions" / "what are you unsure about" / "challenge your choices", or when a choice was made on assumption rather than measurement. |

## 2. Apply (read the body before acting)

- Read the **whole** `SKILL.md` before producing output the skill governs. The `description`
  answers *should this fire*; the body answers *how*.
- Follow a prescribed output shape **literally**: `setup-help`'s *Current step* / `----` /
  *Still remaining* block, `goal-loop`'s four-part contract block, `decision-critic`'s
  `## [YYYY-MM-DD] Title` + `- **Decision:**` log-entry form.
- Load `references/` or run `scripts/` only when the body says to — never preload them.
- Skills snapshot at session start. If you edit one, say so: the change lands in a new session.

## 3. Compose with the numbered guardrails (never override one)

- `goal-loop` stop conditions are expressed as **real gates** — `npx tsc --noEmit`,
  `npm run build`, `cargo check`, `npm run tauri build` — never as a feeling.
- `setup-help` persists multi-session setup state to `memory-bank/setup-state.md` (the same
  durable surface the memory-bank protocol uses) and deletes it when the setup completes.
- `decision-critic` writes in the **existing** `memory-bank/decisionLog.md` shape, never rewrites
  an older entry, never logs a decision the user did not make, and never records a verification it
  did not run (Rule 8: record the reason, not the optimism).
- No skill adds a dependency, a capability scope, or a bundled asset. Nothing under
  `.agent/skills/` reaches `dist/`.

## 4. Format contract (do not break)

- Frontmatter `name` is lowercase, hyphenated, 1–64 characters, and **exactly matches the parent
  folder name** — a mismatch fails to load, and it fails silently.
- `description` carries *what* + *when* + the trigger phrases a user would actually say.
  Single-quote the whole value when it contains `: ` — an unquoted colon-space is a nested mapping
  to a strict YAML parser.
- No `<` or `>` in frontmatter values. Relative forward-slash paths only. One concern per skill.
  No human-facing docs inside a skill folder.

## Related Records
- `MASTER_GUARDRAILS.md` Rule 10 (canonical statement).
- `.cline/rules/tauri-standards.md` Rule 10 (condensed standards form).
- `.agent/skills/README.md` (the index and the authoring contract).
- `.cline/rules/memory-bank-protocol.md` (the durable surface these skills write to).
