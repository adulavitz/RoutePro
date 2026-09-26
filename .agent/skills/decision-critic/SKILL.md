---
name: decision-critic
description: 'Self-critical review of the decisions made during the current work, with confidence ratings and a decision-log entry. Use when the user says "decisions", "decision-critic", "what are you unsure about" or "challenge your own choices", or before declaring a non-trivial task done.'
---

# decision-critic

Turn the work just done back onto the agent — and into a durable record.

## 1. Answer the question

While working on this, which important decisions or choices did you make that you are **not
confident** about?

Think about it deeply. Reason about every significant decision, and whether it had another
strong alternative that was not considered.

- **Do not** list decisions where the answer is already the best possible one. A list of
  everything is noise; the value is in the short list that is genuinely uncertain.
- Only list the decisions you are really unsure about.

## 2. Rate each one

One row per decision:

| Field | Content |
| --- | --- |
| Decision | What was chosen, in one clause |
| Alternative | The strongest option not taken |
| Confidence | `high` / `medium` / `low` |
| Reversible? | yes / no — and the cost of changing it later |
| Evidence | What was actually checked (a gate, a measurement, a document) versus assumed |

`low` confidence **and** not reversible is the only combination that must be resolved before
the task is declared done. Everything else can be recorded and left alone.

## 3. Record what matters

For every decision rated `low`, and every `medium` that is not reversible, append an entry to
`memory-bank/decisionLog.md` using the format already present in that file:

```markdown
## [YYYY-MM-DD] <short title>
- **Decision:** <what was chosen>
- **Rationale:** <why, and what was measured rather than assumed>
- **Alternative rejected:** <the option not taken, and why>
- **Verification:** <command run and its exit status, or "not yet run">
```

Rules for the log:

- **Never rewrite or delete an older entry.** A decision that changes gets a *new* entry that
  supersedes it — the history is the point.
- Never log a decision the user did not make or approve on their behalf.
- Do not record a verification you did not run; write `not yet run` instead.
- Keep it short: context, decision, consequence.

## 4. Report back

Answer in short, plain English. Be very concise. Lead with the uncertain decisions, then list
the log entries added. If nothing is genuinely uncertain, say so plainly rather than inventing
doubt to look thorough.

## Boundaries

- This skill surfaces and records doubt. It does **not** authorise a change: propose the
  alternative and let the user choose.
- It is not a substitute for the verification gates. A decision that a gate can settle should
  be settled by *running the gate*, not by rating confidence about it — an unmeasured `high` is
  not evidence (Rule 8: record the reason, not the optimism).
