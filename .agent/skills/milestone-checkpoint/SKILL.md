---
name: milestone-checkpoint
description: Execute a clean milestone git commit with descriptive conventional commit messages and append documentation sync logs. Use when completing a development task step or major module.
---

# Milestone Checkpoint & Documentation Sync

Automates clean repository checkpointing and change documentation right when a logical task step or schema module is fully verified.

## When to Use
- After completing a database schema migration script.
- After implementing a core React/Tauri component or backend module.
- When reaching any verifiable development milestone.

## Procedure
1. **Review Changed Files:** Inspect modified and new files to confirm correctness and completeness.
2. **Stage & Commit:** Run a Git commit using conventional commit format (e.g., `feat: add normalized SQLite schema for dual-path locations`).
3. **Log Milestone:** Append a short status update to the project log or changelog noting files touched and architectural decisions made.
