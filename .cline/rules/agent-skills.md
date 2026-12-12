# Rule: Agent Skills Activation

## The Mandate
`.agent/skills/` holds this repository's curated **Agent Skills** — the open agentskills.io
format, one folder per skill containing a `SKILL.md`. A skill folder is **inert**: nothing reads
it unless a rule names it. This rule is the activation surface. Adding, renaming or removing a
skill means editing the table below in the same change; a skill that is not in the table is not
part of the workflow.

**The registered set is ten skills.** A folder outside this table is dead weight; a row without a
folder is a promise the agent cannot keep.

## 1. Recognize (this table is always in context)

| Skill | Read this file | Activate when |
| --- | --- | --- |
| `goal-loop` | `.agent/skills/goal-loop/SKILL.md` | Work must persist autonomously to a **verifiable stop condition** ("keep going until `<gate>` passes"), or an existing loop needs monitoring, pausing, tightening or debugging. |
| `setup-help` | `.agent/skills/setup-help/SKILL.md` | The user asks to be walked through a setup, install, configuration or environment bring-up — "help me set up …", "walk me through this". |
| `decision-critic` | `.agent/skills/decision-critic/SKILL.md` | Before declaring a non-trivial task complete, when the user says "decisions" / "what are you unsure about" / "challenge your choices", or when a choice was made on assumption rather than measurement. |
| `milestone-checkpoint` | `.agent/skills/milestone-checkpoint/SKILL.md` | A verified piece of work is ready to close — "commit this", "checkpoint", "milestone", "wrap up", "stage and commit" — a phase has finished with its gates green, **or a code-review pass (static, delegated or self-review) has just been verified: fire the mandatory post-review checkpoint prompt before closing**. |
| `anti-thrashing-guardrail` | `.agent/skills/anti-thrashing-guardrail/SKILL.md` | The agent is circling — restating that it "has the full picture", re-planning an accepted task, answering a direct choice without deciding, or acknowledging work instead of executing it. Consult **before** multi-step planning or execution. |
| `modular-architecture-enforcer` | `.agent/skills/modular-architecture-enforcer/SKILL.md` | Adding a feature, refactoring, creating or extracting a module — "keep it modular", "apply clean architecture", "avoid coupling", "make it portable": one responsibility per file, contract-explicit DTOs, no hidden state or disk re-reads. |
| `code-simplification` | `.agent/skills/code-simplification/SKILL.md` | Reviewing or refactoring toward the simplest solution that still meets the requirement — "simplify this", "reduce complexity", "clean this up", "remove the abstraction" — or a solution has grown more complex than the problem it solves. |
| `interface-design-and-review` | `.agent/skills/interface-design-and-review/SKILL.md` | Designing, modifying or reviewing a UI surface — a view, layout, form, modal, popover or workflow: "review this screen", "this form feels cluttered", "fix this dropdown", "clean up this modal". Modal-vs-workspace separation, the keyboard/focus contract, field honesty and token-only colour, closed by a four-check self-critique. **Dormant** for backend Rust, file handling, SQL and migrations. |
| `template-harvest` | `.agent/skills/template-harvest/SKILL.md` | Work from a **finished or mature donor app** has to come back into this template — "harvest this app into the template", "bring this back to the template", "what should we lift from this project", "de-domain this module", "post-project wrap-up". Four passes: inventory and diff, Tier A hardening versus Tier B opt-in block (unmounted by default) versus leave behind, de-domaining and boundary check, then gates, donor-residue scan, memory-bank record and one checkpoint commit. |

| `technical-documentation` | `.agent/skills/technical-documentation/SKILL.md` | Writing, auditing, rewriting or updating **human-facing documentation** — a README, a User Help page, a Technical page, a guide, or a docs-set-wide style pass: "audit our docs", "review this README", "write a getting-started guide", "these docs are confusing". **Confirm the target audience and the document type with the user before writing; ask when either is unstated.** Google's Developer Documentation Style Guide in severity order, reported in its fixed `Documentation Audit:` block. **Dormant** for code comments, UI copy, memory-bank entries, `.cline/rules`, `AGENTS.md` / `MASTER_GUARDRAILS.md`, and anything under `.agent/skills/`. |

## 1b. Registration surfaces (all five move together)

A skill is registered in exactly these places, and a change to the set updates **all** of them (plus
this table, which is the first reader):

1. `.agent/skills/<name>/SKILL.md` — the folder itself, to the format contract in §4.
2. `.cline/rules/agent-skills.md` — **this file**: the activation table, always in context.
3. `MASTER_GUARDRAILS.md` Rule 10 — the canonical statement, including the **count**.
4. `.cline/rules/tauri-standards.md` Rule 10 — the condensed standards form, which names the set.
5. `.agent/skills/README.md` — the human-facing index and authoring contract.

`README.md` (*Agent skills* section) repeats the set for a reader outside the agent's context, and
`AGENTS.md` deliberately **points at** these surfaces instead of enumerating them — a sixth list is a
sixth thing to drift.

## 2. Apply (read the body before acting)

- Read the **whole** `SKILL.md` before producing output the skill governs. The `description`
  answers *should this fire*; the body answers *how*.
- Follow a prescribed output shape **literally**: `setup-help`'s *Current step* / `----` /
  *Still remaining* block, `goal-loop`'s four-part contract block, `decision-critic`'s
  `## [YYYY-MM-DD] Title` + `- **Decision:**` log-entry form, `milestone-checkpoint`'s
  conventional subject followed by an evidence body and its memory-bank entries, and
  `interface-design-and-review`'s four named self-critique checks (each with a verdict, never a
  blanket "looks good").
- `technical-documentation` is never applied to a documentation pass whose **audience and document
  type** have not been confirmed: ask first, then read `references/audit-checklist.md` before auditing,
  and report in the fixed `Documentation Audit:` block.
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
- `milestone-checkpoint` commits only a tree whose gates are **green**, and it names the record
  before it names the commit: `memory-bank/progress.md` and `memory-bank/decisionLog.md` are updated
  first, and the hash is reported to the user rather than stored — the memory bank keeps
  measurements, not coordinates. It never force-pushes, never amends a commit someone may already
  hold, and never fabricates a commit split for phases that were never committed separately.
- `anti-thrashing-guardrail` fires **before** multi-step planning and execution begins, and its four
  rules are non-negotiable: **one-pass planning**; **binary decision** (a direct choice gets a
  definitive `Yes` / `No` / exact option, immediately followed by the code or steps); **execution
  over perfection**; and the **loop-break trigger** (on catching a repeat of "I have the complete
  picture…" / "let me finalize the plan" without an action, halt, state the single next atomic
  action, and execute it). It never overrides a numbered guardrail — it removes the *delay* in
  applying one.
- `modular-architecture-enforcer` decides *where* surviving code lives: one responsibility per
  module, an explicit struct/DTO across every boundary (Rust → bridge → `src/types.ts`), and no
  hidden state or disk re-read inside a component.
- `interface-design-and-review` builds or reviews a UI surface from the primitives that already
  exist — `src/components/ui/` through its barrel and the tokens in `src/styles/theme.css` (Rule 7) —
  verifies the focus/keyboard contract the set already implements instead of re-implementing it, and
  reports each of its four checks honestly: a check that was not run is named as owed, never claimed.
  It is dormant on backend work.
- `template-harvest` decides *what may cross* from a donor app: a Tier A fix lands in the existing
  module (Rules 11–12 — never a parallel copy, never an edited V001–V003), a Tier B block arrives
  unmounted and registered in the surface that documents it (Rule 7 / `ui-standards.md` §4d), and
  everything else is named as left behind. Its gates are the real commands, and its residue scan
  (`lucide-react`, `@zxing/library`, front-end `fs`/SQL, raw `invoke`, interpolated SQL) is measured
  before the commit, not assumed.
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
- `AGENTS.md` (the portable adapter — points here rather than repeating the set).
- `.cline/rules/memory-bank-protocol.md` (the durable surface these skills write to).
- `.cline/rules/lazy-senior-dev.md` (Rule 12 — the "before you write" counterpart:
  `anti-thrashing-guardrail` governs *when*, this governs *whether*).
