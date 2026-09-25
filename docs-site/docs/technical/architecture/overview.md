---
sidebar_position: 1
title: Architecture overview
description: The layers, the IPC contract, and the file-handling surface.
---

# Architecture overview

## Layers

| Layer | Location | Owns |
| --- | --- | --- |
| Native host | `src-tauri/src/lib.rs` | The app lifecycle, the logger, the capability wiring, the command registry. |
| Domain modules | `src-tauri/src/*.rs` | Settings persistence, window lifecycle, diagnostics, file operations. |
| Guarded bridge | `src/ipc.ts` | The only place `@tauri-apps/api`'s `invoke` / `listen` are called. |
| Front end | `src/**` | Views, the component set, the design tokens. |

## Rule 1 — the front end never touches the disk

Every read, write, folder creation and file dialog is a Rust command. The front end
asks for an outcome; it never opens a handle.

The single sanctioned surface for disk work is:

- **Rust:** `src-tauri/src/file_ops.rs`
- **Front end:** `src/fileOps.ts`

```ts
import { readTextFile, saveTextFile, pickDirectory } from "./fileOps";

const folder = await pickDirectory();
if (folder.ok && folder.path) {
  await saveTextFile(folder.path, "report.log", reportText);
}
```

Adding a new disk operation means adding it **there**, not calling a plugin's IPC
command from a view. Two consequences follow from that, and both are intentional:

1. **No capability scope is added for file access.** The commands are called
   through the plugins' *Rust* APIs (`tauri_plugin_opener::open_path`,
   `app.dialog().file()…`), so the ACL is unchanged — the front end still only sees
   commands this application defined.
2. **Failures are describable.** Every operation returns an outcome carrying a
   reason, and the reason is shown or recorded; nothing is discarded silently.

## Rule 2 — one bridge

```ts
// yes
const settings = await safeInvoke<AppSettings>("get_settings", {}, DEFAULT_SETTINGS);

// never
import { invoke } from "@tauri-apps/api/core";
await invoke("get_settings");
```

`safeInvoke` / `safeListen` (`src/ipc.ts`) never throw and never return a rejected
promise. A missing bridge resolves a typed fallback, so a bridge-less preview
degrades into an offline banner instead of unmounting the React tree. Raw
`invoke()` outside a Tauri main frame fails with
`TypeError: Cannot read properties of undefined (reading 'invoke')`, which is a
fatal render error — that is the failure this rule exists to prevent.

## Rule 3 — timestamps

Every timestamp crossing the IPC boundary is an `i64` count of Unix epoch seconds,
produced by `get_current_epoch_secs()`. No ISO strings, no `SystemTime` structs in
serialized models. The front end formats epoch seconds for display and never
parses a date from a string.

## Commands in this template

| Command | Module | Purpose |
| --- | --- | --- |
| `get_settings` / `apply_settings` | `settings.rs` | Read and persist the preference record. |
| `open_settings_window` / `get_settings_nav_target` / `close_settings_window` | `settings_window.rs` | The independent Settings window. |
| `open_docs_window` / `close_docs_window` | `docs_window.rs` | The embedded documentation window. |
| `get_log_info` / `open_log_directory` / `open_diagnostics_mail` | `diagnostics.rs` | The support surface. |
| `get_runtime_origin` | `local_host.rs` | Which origin this build is actually running on, and on which port. |
| `read_text_file`, `save_text_file`, `open_path_with_default_app`, `pick_directory`, `create_file`, `create_folder`, `path_exists` | `file_ops.rs` | The disk surface. |
