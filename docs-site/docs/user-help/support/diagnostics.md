---
title: Reading the log files
description: Where the application records what it did, and how to send that record to support.
---

# Reading the log files

Every window of this application — the dashboard, Settings, and the crash card —
writes to **one** log file in the operating system's application log directory.
The record survives the session, so a fault that has long since scrolled off the
screen is still recoverable.

## Where it is

| Platform | Folder |
| --- | --- |
| Windows | `%LOCALAPPDATA%\<bundle identifier>\logs` |
| macOS | `~/Library/Logs/<bundle identifier>` |
| Linux | `~/.local/share/<bundle identifier>/logs` |

The file name is the application's log stem (for example `tauri-master-template.log`). When
it grows past its size limit it rotates and **one** previous file is kept, so a
crash that landed early in the previous session is still on disk.

Settings → **Help** prints the exact folder for your installation — trust that path
over the table above, because it also accounts for a portable or redirected
installation.

## Sending it to support

The *Diagnostics & support* card in Settings → **Help** offers three actions:

1. **Copy diagnostics** — puts the full report on the clipboard, ready to paste.
2. **Email diagnostics** — opens your mail client with the report pre-filled. The
   message body carries the build identity, the file list and the newest records;
   the complete file stays on disk.
3. **Open log folder** — opens the folder in your file manager.

The crash card, which appears if the interface itself fails, carries the same copy
and mail actions — a fault is exactly the moment a report is worth sending.

## What is recorded

- The build identity and both storage locations, written once at start-up.
- Window opens, settings saves, and support actions.
- Every unhandled error: what happened, where in the interface it happened (the
  component stack), and the line that threw.

## What is *not* recorded

Credentials, file contents you did not ask to share, and the body of a report are
never written to the log. If you would rather not send a path that names your
machine, edit the message before sending it — the report is plain text.
