---
name: template-harvest
description: 'Harvest hardening fixes and domain-neutral building blocks from a finished or mature Tauri app back into tauri-master-template. Use when porting, harvesting, back-porting or cherry-picking work from a donor app — "harvest this app into the template", "bring this back to the template", "what should we lift from this project", "de-domain this module", "post-project wrap-up" — four passes: inventory and diff, tier classification, de-domaining and boundary check, then gates, records and one checkpoint commit.'
---

# template-harvest

A finished application is the best test suite this template will ever get: every defect the donor
survived is a defect the template still ships. Harvesting takes back the **lessons** and the
**domain-neutral parts** — not the app. This skill runs four passes in order and refuses to skip the
last one, because an unverified harvest is a second template that happens to look newer.

Passes: **1 Inventory & diff** → **2 Classify** → **3 De-domain & boundary check** →
**4 Gates, residue scan, record, commit**.

## 0. When this fires, and what it is not

Fires when a donor app is finished or mature enough that its code has stopped moving and the template
should benefit from it. It is **not** a re-port: the honest output of one harvest is a handful of
files — often two hardening fixes and one unmounted component — never a directory tree. Rule 12 sets
the size; this skill sets the discipline.

The donor may live anywhere on disk. **Read it, never modify it.** Every write happens inside
`tauri-master-template`, and the donor's git history is not this repository's history.

## 1. Pass 1 — Inventory & diff

Walk the donor once and write down what it has that the template does not. One row per surface:

| Surface | Compare against | The question |
| --- | --- | --- |
| Rust modules (`src-tauri/src/*.rs`) | the module of the same responsibility, or none | does the template already own this derivation, and is the donor's version *better*? |
| SQLite migrations (`src-tauri/migrations/`) | the `MIGRATIONS` registry in `src-tauri/src/db.rs` | is this a schema the template should ship, or the donor's own domain? |
| UI primitives | `src/components/ui/` through its barrel | does the primitive already exist under another name (Rule 12: search by behaviour)? |
| Opt-in shells | `AppShell`, `NavRail`, `ContextDrawer`, `FormModal`, `AuthForm`, `ProfileAvatar`, `ProfileMenu`, `UnitConverterModal`, `SplashScreen`, `ProfileLoginModal` | a near-duplicate that should be an **extension**, not a fork |
| Settings panes | `src/components/settings/*` + `tabs.ts` | a pane for a concern the template lacks, with its tab vocabulary |
| Bridge doors & records | `src/ipc.ts`, `src/fileOps.ts`, `src/logging.ts`, `src/types.ts` | a new command with its `snake_case` mirror, or a raw `invoke` that must be re-homed |
| Scripts & gates | `scripts/` and the `package.json` entries | a check the template is missing (parity, residue, freshness) |
| Tests | `cargo test --lib -- --list`, the test modules | coverage the template's equivalent module lacks |

Cheap, honest evidence gathering — run these against the donor, not by memory:

```
cargo test --lib -- --list                 # what the donor actually covers
git grep -n "MIGRATIONS" src-tauri/src/db.rs
git grep -n "pub fn\|pub async fn" src-tauri/src/*.rs
```

Write the inventory out before classifying anything. A candidate that cannot be named against a row
in this table is not a candidate.

## 2. Pass 2 — Classify into three buckets

Every row from Pass 1 gets exactly one verdict. There is no fourth bucket and no "maybe later".

**Tier A — hardening.** A fix to something the template already owns: an edge case, an error path, a
validation the donor learned the hard way, a gate that would have caught it, a NULL that was becoming
a fabricated zero (Rule 8), a `Result` nobody read. It lands **in the existing file**, and the donor's
copy is discarded. If the template already has the module, a second implementation is not a harvest —
it is the copy `memory-bank/mistakes.md` warns about.

**Tier B — opt-in building block.** Domain-neutral, reusable, and reusable *as-is* by a fork working
on something else entirely. It ships **unmounted by default and registered**, so it is neither dead
code nor a default behaviour change: a UI surface joins `.cline/rules/ui-standards.md` §4d (or the
Rule 7 inventory when it is a primitive), a Rust engine joins the module map with its own tests, and
`src/App.tsx` is untouched. "Universal" is not a licence to mount — only a surface *every* fork needs
(the dashboard, the status bar) may mount itself, and then the decision says so in
`memory-bank/decisionLog.md`.

**Leave behind.** Everything else, and this list is longer than the two above by design:

- the donor's domain workflow, entities, report layouts, business rules and prose;
- any icon or media package (`lucide-react`, `@zxing/library`, `react-icons`, a webfont) — a glyph is
  a caller-supplied `ReactNode` here, and `NavRail` already falls back to its label's first character;
- a front-end filesystem, dialog or SQLite shortcut (Rules 1/2/11 — SQL exists in Rust only);
- a second logging backend, or a `console.*`-only error record (Rule 8);
- a new capability scope, a new dependency, or a design token that is not strictly required;
- a migration that belongs to the donor's own data model.

Say in the reply **why** each leave-behind was left, in one clause. A harvest with no leave-behinds is
a port with extra steps.

## 3. Pass 3 — De-domain & boundary check

Before a harvested file is allowed to stay, it is scrubbed. This is the pass that decides whether the
template still reads as a template.

- **Names, types and prose.** No donor product name, entity, field, acronym, hazard class, vessel,
  customer or report title. No comment explaining the donor's business rule — a doc comment explains
  *why the primitive exists*, in this template's vocabulary. The boundary is **function, not
  vocabulary**: copy that promises a form, a table or a workflow this template does not have is a false
  claim to the next reader. Three things are deliberately retained and must not be "cleaned" —
  `src/assets/offshore-vessels.jpeg`, the maritime design-DNA wording, and `Badge.tsx`'s comment that
  records why the donor's hazard-class variants were not ported (`memory-bank/decisionLog.md`,
  *[2026-12-07] Checkpoint: What Counts as Donor Residue*).
- **Identity is configuration.** A product name, version or bundle id comes from `src/appInfo.ts`; a
  hardcoded string is a defect (Rules 5 and 7).
- **The boundary holds.** File work is a Rust command behind `src/fileOps.ts`; IPC is `safeInvoke` /
  `safeListen`; logging is `src/logging.ts`; a record's mirror is `src/types.ts`, `snake_case`, added
  in the same change; a new table is a `V00N__*.sql` file **and** a `MIGRATIONS` entry (Rule 11 — two
  places, always). V001–V003 are frozen, and the donor's version numbers are renumbered, never reused.
- **Colour and shape come from the token sheet.** No inline `style`, no hex literal outside
  `src/styles/theme.css`, no new radius or shadow; a layout-only class in `src/App.css` is the only
  stylesheet change a shell may make.
- **Unmounted stays unmounted.** The shipped bundle is the proof, not the intention (§4).
- **Assets obey casing.** Lowercase, imported through the bundler, never a hand-written URL (Rule 5).

## 4. Pass 4 — Gates, residue scan, record, commit

### The gates

| The harvest touches | Run |
| --- | --- |
| Rust (module, command, migration) | `cargo check --all-targets` (zero warnings), then `cargo test --lib` — quote the count you measured; it must not shrink from the last row in `memory-bank/progress.md` |
| TypeScript / React | `npx tsc --noEmit` |
| a settings pane or the tab vocabulary | `npm run check:settings` — it reads `tabs.ts`, the Rust validator, the window routing and the pane barrel |
| the token sheet or the docs palette mirror | `npm run check:tokens` |
| anything that ships | `npm run build` |
| a window, a picked file, a painted surface | `npm run tauri:dev` — named as **owed** when it cannot be run; never a browser (Rule 6) |

### The donor-residue scan (measured, not assumed)

Each line must return nothing. A hit is either a leak to remove or a decision to record.

```
git grep -nE "lucide-react|@zxing|react-icons|heroicons|@tauri-apps/plugin-fs|tauri-plugin-sql" -- src src-tauri package.json src-tauri/Cargo.toml
git grep -nE "from \"node:fs\"|require\(\"fs\"\)" -- src
git grep -nE "\binvoke\(|\blisten\(" -- src ":!src/ipc.ts"
git grep -n "console\." -- src ":!src/logging.ts" ":!src/main.tsx"
git grep -nE "(execute|query)\(\s*&format!" -- src-tauri
git grep -ni "DONOR_PRODUCT_NAME" -- src src-tauri
```

The last line is the one that cannot be written down for you: substitute the donor's product name and
its two or three domain nouns (its entities, its industry, its report titles) before running it.

Unmounted means unmounted — check the built chunk, not only the source tree. A surface nothing mounts
is absent from `dist/assets/index-*.js` while the mounted doors are present, and that absence is the
measured proof it cost the shipped bundle nothing.

### The record, then the commit

1. `memory-bank/progress.md` — what landed, plus a *Verified Gates* row per command with its numbers,
   including a named **not run** item rather than an implied pass.
2. `memory-bank/decisionLog.md` — one entry per harvest, in the existing shape
   (`## [YYYY-MM-DD] Title`, `- **Decision:**` / `- **Rationale:**` / `- **Verification:**` /
   `- **Owed / skipped:**`). Append only; never rewrite an older entry.
3. The rule/doc surfaces the harvest changed — `ui-standards.md` §4d or the Rule 7 inventory,
   `tauri-standards.md`, `MASTER_GUARDRAILS.md` — and, when the harvest adds a skill or a rule, **all
   five registration surfaces** (`.cline/rules/agent-skills.md` §1b), cross-checked in both directions.
4. The pre-commit audit: `git status`, then `git add -A` and read `git diff --cached --name-only` to
   confirm nothing generated slipped in (`dist/`, `public/docs/`, `docs-site/build/`,
   `docs-site/.docusaurus/`, `src-tauri/target/`, `node_modules/`, `.dev/`), and that no donor path is
   referenced.
5. One conventional commit — `feat(<area>): …`, `fix(<area>): …`, `docs(rules): …` — with the evidence
   in the body and the not-done list explicit. The message is CRLF-stripped and verified on the raw
   object, and the hash is reported to the user rather than stored.
6. `git status` clean. A harvest that leaves the tree dirty is an unfinished harvest.

## Boundaries

- **Never modifies the donor.** Reading is the whole relationship; the donor may be somebody's
  production repository.
- **Never harvests a dependency, a capability scope or a secret.** A Tier B block that needs one is not
  domain-neutral yet.
- **Never mounts a harvested surface by default** without recording that decision, and never wires one
  into `src/App.tsx` to "prove it works" — `tsc` is the compile proof and the bundle audit is the cost
  proof.
- **Never edits a frozen migration, and never imports the donor's migration numbering.** A donor's V004
  is not this template's V004.
- **Never rewrites history** to make the harvest look tidy, and never fabricates a commit for work that
  was never committed separately.
- **Never reports a gate it did not run.** `cargo test --lib`, `cargo check --all-targets`,
  `npx tsc --noEmit`, `npm run check:settings`, `npm run check:tokens`, `npm run build` — quote what
  came back, and name the interactive half as owed (Rule 8).

## Procedure

1. **Inventory** the donor's Rust modules, migrations, primitives, shells, panes, bridge doors, scripts
   and tests against the template's counterparts.
2. **Classify** each row: Tier A hardening (fix the existing file), Tier B opt-in block (unmounted,
   registered), or leave behind (with the reason in one clause).
3. **De-domain** the survivors: names, types, prose, identity, boundaries, tokens, un-mountedness.
4. **Verify**: every gate, the residue scan, the bundle audit.
5. **Record and commit**: memory-bank entries, rule/doc surfaces, pre-commit audit, one conventional
   commit, clean tree.
