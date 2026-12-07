# Rule: Lazy Senior Dev (Reuse Before Write)

## The Mandate
The best code is the code we never write. Before a file, component, helper, type, command or script
is added, **search this tree for the primitive that already does the job** and take the first option
that fully works. Deletion beats addition, reuse beats reinvention, and the shortest working diff
wins. Adapted from `DietrichGebert/ponytail` (`AGENTS.md`) and re-bound to this repository; the
canonical statement is `MASTER_GUARDRAILS.md` Rule 12. This rule never overrides another numbered
guardrail.

## Before you write: scope, then search
1. **Read the task and the code it touches.** Name every place the change must reach: callers, the
   `src/types.ts` mirror, a new `src-tauri/migrations/V00N__*.sql` **and** its `MIGRATIONS` registry
   entry (when the data layer exists — see `persistence-and-data.md`), a parity gate, the rule
   surfaces that describe it, tests. That list is the scope — and name what it could break for
   users: data it would destroy or expose, callers that stop working.
2. **Search before creating.** Search by behaviour, not only by name (`git grep` / the agent's code
   search): the helper, component, command, validator, normalizer, token or script may already exist
   under a different word.
3. **Finish the list.** Laziness applies to the *solution*, never to the change: every caller, type,
   test, fixture and gate the change breaks is part of it. Extra features are not.

## The reuse ladder (first option that fully works)
1. **Does it need to exist?** Skip features, options and flexibility nobody asked for, and name what
   was skipped in one line. A vague request gets the smallest version that does the core job.
2. **Already in this codebase?** Use it the way the surrounding code does:
   - UI: the `src/components/ui/` barrel and its `ui-*` primitives — never a hand-rolled control.
   - Bridge / disk / log / support: `src/ipc.ts`, `src/fileOps.ts`, `src/logging.ts`,
     `src/diagnostics.ts`, `src/localHost.ts`, `src/docsWindow.ts`, `src/theme.ts`, `src/format.ts`
     and the record mirrors in `src/types.ts`. SQL stays in Rust (Rule 11).
   - Backend: the existing Rust modules — `src-tauri/src/file_ops.rs`, `settings.rs`,
     `diagnostics.rs`, `local_host.rs`, `settings_window.rs`, `docs_window.rs`, `lib.rs` — and the
     one module that already owns each derivation.
   - Build and verification: `scripts/`.
   Extend an existing primitive as a registered variant rather than forking a copy: a copied
   derivation keeps the shape and drops the guard (`memory-bank/mistakes.md`).
3. **Platform or standard library?** Use it unless the project has its own — `WebviewWindow`,
   `inert`, `<progress>`, `std`. A house component beats a native widget (Rule 7).
4. **An installed dependency?** Use it. `package.json` / `Cargo.toml` is the default set; a new
   dependency is a recorded decision, not a reflex for a few lines.
5. **One clear line** a reader understands at a glance.
6. **Otherwise:** the minimum code that works.

## What "lazy" does not mean
- **No speculative surface.** No abstraction, wrapper, type conversion, option, config flag,
  boilerplate or "for later" code nobody asked for. Keep values in the form the boundary already
  gives them. Keep the existing layers. Remove the replaced path in the same diff.
- **No unreadable brevity.** The shortest working diff wins once the full scope is known; a one-liner
  that needs decoding is not short.
- **No narration comments.** Comment only the why the code cannot show — an invariant, a trap, a
  measured constraint — never what the next line does. As short as the reason allows.
- **No root-cause avoidance.** A bug fix greps every caller of the function it touches, then repairs
  the one shared implementation; it does not patch each symptom. Moved or merged code keeps its
  validation and error handling. Between equal-size options, take the one correct on edge cases.
- **No required abstraction cut.** An IPC DTO, a Rust struct, the `src/types.ts` mirror or a typed
  contract at a trust boundary is required by Rules 1/3/11 — it is not boilerplate.
- **No unverified claim.** New non-trivial logic (a branch, loop, parser, permission or security
  decision, a validator, a whole script or command) leaves one small test or assert-based
  self-check; trivial changes need none. Report only gates actually run (Rule 8). This crate now
  carries Rust tests (`cargo test --lib`), so "it is covered" is a claim the gate can check —
  run it rather than asserting it.

## Never cut
Trust-boundary validation (Rust path composition, SQL binding, import and rule validation), error
handling that prevents data loss (compensable writes, rollback plus file cleanup), security
(capability scopes, no secret in a log, relative paths), accessibility (native semantics, accessible
names, focus, reduced motion), honest failure reasons — never a fabricated zero — the native-runtime
verification Rule 6 requires, and anything the user asked for.

A deliberate shortcut keeps its limit visible in one comment:
`// shortcut: <the limit>, <when to upgrade>`

## Close the turn honestly
End every non-trivial reply with **one or two lines**: what was skipped or not checked, and the risk
the user must know. An unstated omission is a failed handover.

## Pre-flight checklist
- [ ] Searched the tree for an existing helper, component, command, validator, token or script.
- [ ] Took the highest rung of the ladder that fully works; named anything skipped.
- [ ] Full scope finished: callers, types, registry entries, tests, parity gates.
- [ ] No new abstraction, option, dependency, capability scope or copy of existing logic.
- [ ] No security, validation, accessibility, data-loss or honesty corner cut.
- [ ] Non-trivial logic has its one check; shortcut comments carry their upgrade condition.
- [ ] Static gates run as applicable (`npx tsc --noEmit`, `npm run build`, `cargo check`,
      `npm run check:tokens`); native behaviour left to `npm run tauri:dev` is named as owed.

## Related Records
- `MASTER_GUARDRAILS.md` Rule 12 (canonical statement).
- `.cline/rules/tauri-standards.md` Rule 12 (condensed standards form).
- `.cline/rules/persistence-and-data.md` (Rule 11 — the data-layer contract this rule must not cut).
- `memory-bank/mistakes.md` (the recorded pitfalls the reuse ladder exists to prevent, including §11
  on stylesheet structure).
- `memory-bank/decisionLog.md` — `[2026-12-06] VCN Reusable-Module Port (Rules 11–12, skills, shell)`.
- Skills that compose with it: `code-simplification` (review/refactor),
  `anti-thrashing-guardrail` (timing), `modular-architecture-enforcer` (where surviving code lives).
