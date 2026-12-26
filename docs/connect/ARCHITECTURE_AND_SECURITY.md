# DataHub Connect: architecture and security review

## Parts

| Part | File |
|---|---|
| Engine: events, synchronisation, files, search, tasks | `electron/workspace/connect-engine.cjs` |
| Separate process that runs the engine | `electron/workspace/connect-worker.cjs` |
| Permission-checked operations, reports, observations | `electron/workspace/connect.cjs` |
| Files saved by the original applications in this session | `electron/results.cjs` |
| Screens | `src/workspace/Connect.jsx`, `src/workspace/connect/` |

The screens call `window.workspace.call`. Each call checks the session and the right in the main process.

## Storage on the NAS

| Folder in `Connect` | Content |
|---|---|
| `Conversations\<id>\events` and `access` | One file per event, in a separate series for each employee and computer |
| `Conversations\<id>\receipts` | What each computer received and read |
| `Presence`, `Signals` | Status of each computer and a small file that announces news |
| `Attachments` | Shared copies, stored once by SHA-256 |
| `Staging` | Unfinished files |

There is no database on the NAS. Each computer writes only its own series, so two computers never write to the same event file.

- An event is written to `Staging`, flushed, and then published under a name that must not exist yet.
- Events have a number, an order value and the hash of the previous event. Gaps and changes are detected.
- Edits, reactions and removals are new events. Published events are never rewritten.
- A message is first saved in the local queue. The same event ID is never accepted twice.
- Each computer has its own encrypted SQLite database, which can be rebuilt from the NAS.

A check for news reads one small folder every two seconds. A full comparison runs about every 30 seconds.

## Security review

| Risk | Result |
|---|---|
| Path traversal, links, junctions | Every path goes through the existing access policy. Conversation and file names are IDs from a fixed pattern. Link tests pass on Linux, but were skipped on the Windows test runtime because it cannot create links |
| Reading Connect through another tool | `Connect` is closed for DataHub, indexing, opening and picking files |
| Reading a group without being a member | Refused in the engine for messages, files, search, tasks and reports |
| Reading the NAS folder directly | **Open risk.** Message files are readable for anyone with NAS rights to the folder |
| False sender | **Open risk.** Events are checked for shape, order and owner of the series, but not signed by a server. A person with write rights and technical knowledge could forge a series |
| Changed or deleted events | Detected by hash and number. Another computer that has the event can restore it |
| Harmful files | Programs and scripts cannot be shared. Previews do not run macros or scripts. There is no virus scan, so keep Windows security on |
| Session | Text and reading continue for up to 60 minutes without internet. A refused or expired account closes Connect |
| Sensitive data in logs | No message text, passwords or tokens. Aadhaar numbers are masked |
| Microphone | Allowed for audio only, in the main window |
| External services | None. Supabase is used for sign-in and roles only |

## Dependencies

No package was added. Connect uses what the application already had: Electron with its built-in SQLite, React, lucide icons, and the existing PDF, Excel and ZIP engines. The new pictures are drawn by `scripts/make-art.mjs`.
