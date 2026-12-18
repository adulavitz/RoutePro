# Rule: Relational Data & Migrations (Rust-Owned SQLite)

> **Status in this template.** The rule is **implemented**. `src-tauri/src/db.rs` owns the
> connection, `configure()`, the migration runner and the single `MIGRATIONS` registry, and
> `src-tauri/migrations/V001__initial_schema.sql` is a **placeholder**: it creates one generic
> example table, and the runner creates the `schema_migrations` ledger before any migration runs.
> **V002 ships `custom_units`** — the opt-in converter's durable unit overlay — **V003 ships
> `vessel_info`** (one row: the identity this installation works on), **V004 ships `chart_archives`**
> (the installed-archive inventory and the single `is_active` flag; the sandbox's pre-V004
> `active.json` pointer is migrated once and never written again) and **V005 ships `chart_catalog` /
> `chart_catalog_entries`** (the imported chart catalog — an offer list, replaced wholesale on
> import). `rusqlite` (with `bundled`) is a dependency. A fork's first schema is **V006** — never by
> editing V001–V005 — and builds every real table to the contract below.

## The Mandate
This product keeps **two kinds of state, in two places, on purpose**:

| State | Lives in | Owned by | Why there |
| --- | --- | --- | --- |
| **Records** — the rows the application exists to manage | **SQLite** at `<local app data>/<bundle identifier>/<app>.db` | Rust (`src-tauri/src/db.rs` plus the feature modules) | they are queried, joined, counted and audited, and they must survive a crash mid-write |
| **Preferences** — theme, tray/startup flags, a handful of scalars | `<app data dir>/settings.json` | Rust (`src-tauri/src/settings.rs`) | a dozen scalars, read once at boot, edited by a human |

Nothing relational lives in JSON, and nothing preference-shaped lives in SQLite. A feature that
needs both asks each store for its own half; it never merges them into a third file. The database and
any file library beside it live under `app_local_data_dir()` — **local, never roaming**, because a
WAL-mode file inside a synchronised profile is a corruption recipe — while the small, per-user
`settings.json` stays in the roaming app-data directory.

## 1. The front end never touches the database
- SQL exists in Rust only. The webview receives **records** over the guarded bridge: never a
  connection string, never a statement, never a table name, never a raw path.
- `tauri-plugin-sql` is deliberately **not** a dependency. Its JS API
  (`Database.load("sqlite:…").execute(…)`) would put SQL in the webview — the exact boundary Rules
  1/2 exist to hold. Its migration feature is not worth a front-end SQL surface.
- Reads are typed rows returned by the owning Rust module; writes are commands that validate their
  input and answer with the record they actually stored.
- The front-end mirror of every record is `src/types.ts`, **snake_case field for field**, with the
  Rust struct named in the doc comment. A field added in Rust is added there in the same change.
- A query that fails returns a **failure reason**, never an empty list. "No records yet" and "the
  database could not be reached" are different statements, and only one of them is safe to show a
  user (Rule 8).

## 2. Migrations are versioned SQL, embedded and contiguous
- One file per version in `src-tauri/migrations/`, named `V<nnn>__<description>.sql`.
- The registry (`MIGRATIONS` in `src-tauri/src/db.rs`) is the **only** list of migrations, and each
  file is embedded with `include_str!`. A packaged application therefore applies its own schema
  with no external resource to lose — and adding a migration is a **two-place change**: the `.sql`
  file *and* the registry entry. A file left out of the registry is invisible; the contiguity check
  is what turns that into a startup error instead of a half-built database.
- `PRAGMA user_version` is the gate; `schema_migrations` (version, name, applied_epoch_secs) is the
  audit trail, written **in the same transaction** as the change it records.
- Each migration runs inside one `BEGIN IMMEDIATE`. SQLite's DDL is transactional, so a failure
  leaves the previous version intact rather than half-migrated.
- Versions must be contiguous from 1. A gap fails startup.
- A database whose `user_version` is **newer** than this build is refused: guessing at a future
  schema is how a data set gets silently misread.
- **V001 is frozen.** It has been applied byte-for-byte to every database that exists, so a change
  belongs in a new version, never in an edit to an old one.
- **The template's V001 is a placeholder, not a domain table.** It creates `schema_migrations` and
  one deliberately empty example table, so the two-place pattern is demonstrated by a file a fork
  can delete. It must not be replaced in place once a real schema is needed — the template's own
  V002 (`custom_units`, the unit converter's overlay) and V003 (`vessel_info`, the singleton vessel
  record) are exactly that, and a fork's first schema is V004.

## 3. Connection configuration is code, not a script
Every connection is configured by one function (`configure()` in `src-tauri/src/db.rs`), which the
tests call too — a test that opened a bare connection would pass while the shipped build ran without
foreign-key enforcement:

| Pragma | Value | Why |
| --- | --- | --- |
| `foreign_keys` | `ON` | **per connection, not persisted, and a no-op inside a transaction.** A migration file cannot set it, so without this every `ON DELETE CASCADE` in the schema is decorative |
| `busy_timeout` | 5 s | a second instance must fail with a reason instead of hanging the UI |
| `journal_mode` | `WAL` | readers never block the single writer; the journal survives a kill |
| `synchronous` | `NORMAL` | WAL already guarantees consistency; `FULL` doubles the fsync cost for a durability a desktop application does not need |

`journal_mode` **returns a row**, so it is read with `query_row` — `pragma_update` on a
## 4. Time is `i64` epoch seconds, everywhere
Rule 3 governs this store as much as the bridge: a timestamp column is `INTEGER` written with
`unixepoch()`, or — where a legacy column arrived as `TIMESTAMP` TEXT — projected on read with
`COALESCE(CAST(strftime('%s', <column>) AS INTEGER), 0)`, so the bridge carries `i64`. A date string
never crosses IPC, and a NULL never becomes a fabricated zero. Values coming back from the database
are read back rather than assumed: an import reports the `created_at` SQLite actually stored.

## 5. Paths: relative in the database, absolute never over the bridge
A stored file reference is **relative to its library root**, `/`-separated, so the library can be
moved, restored or backed up as a unit. The root is resolved in Rust from `app_local_data_dir()` and
never leaves the process. An "open the document" command takes an **id**, not a path: the webview
cannot name a file it wants opened. Every resolve re-validates the stored value twice — lexically
(`file_ops::safe_relative_path` rejects absolute paths, `..`, drive prefixes and backslashes) and
against the filesystem (`canonicalize` + `starts_with(root)`), so a hand-edited or restored row
cannot turn a command into "open any file on this machine".

## 6. Every multi-step write is compensable
The reference shape for a row plus a file, and the order is the design:

```
validate the source  →  copy into <library>/.staging (OUTSIDE the db lock, same volume)
                     →  BEGIN IMMEDIATE, INSERT the row, learn its id
                     →  atomic fs::rename into its permanent name (no partial file is ever visible)
                     →  UPDATE the stored relative path, COMMIT
```

A failure after the insert rolls the row back **and** deletes the file that frame created; a failure
before it deletes the staged copy. Staging leftovers from a hard kill are swept at startup, each
removal recorded. **The rule for any future writer: either the row and the file agree, or neither
exists** — and a refusal names its reason rather than leaving the user with an unexplained empty
list.

## 7. The support surface is part of the data layer
`get_storage_info` reports the database path, the schema version and the row counts, all measured
(rows read, files walked). A user can see where the product keeps their data without being trusted to
guess it, and the counts are never reconciled by assumption.

## Enforcement Checklist (pre-flight for any data, migration or persistence change)
- [ ] No SQL anywhere outside `src-tauri/src/`; no `tauri-plugin-sql`, `sqlx` or `rusqlite` import
      in the front end.
- [ ] No new statement without input validation (parameters always bound, never interpolated) and a
      typed struct for its output.
- [ ] A new table or column arrives as a new `V00N__*.sql` **and** a registry entry; V001 untouched.
- [ ] Every timestamp crossing IPC is `i64` epoch seconds.
- [ ] Every path stored in the database is relative, `/`-separated and re-validated on use.
- [ ] Every multi-step write has an explicit undo for each step it completed.
- [ ] Every new branch is recorded (Rule 8); no discarded `Result`, and no benign-looking
      `let _ =` that hides a failure.
- [ ] Verification: `cargo check`, `cargo test --lib`, `npx tsc --noEmit`, `npm run build`, then
      `npm run tauri:dev` — the log must show the migration line, the database path and the schema
      version, and a second launch must apply nothing. Never verify through an external browser
      (Rule 6).

## Related Records
- `MASTER_GUARDRAILS.md` Rule 11 (canonical statement).
- `.cline/rules/tauri-standards.md` Rule 11 (condensed standards form).
- `.cline/rules/tauri-standards.md` Rules 1–3 (file handling, IPC bridge, timestamp standard).
- `.cline/rules/diagnostic-logging.md` (Rule 8 — why every refusal and undo branch is recorded).
- `.cline/rules/lazy-senior-dev.md` (Rule 12 — the reuse ladder that comes before a new statement).
- `memory-bank/decisionLog.md` — `[2026-12-06] VCN Reusable-Module Port (Rules 11–12, skills, shell)`.

