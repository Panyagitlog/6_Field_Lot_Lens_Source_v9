# MasterSync AI (Excel Sync)

Combines many company master workbooks into one `Combined_Master.xlsx` with one sheet per destination (SD and ASD in the
built-in template) and keeps it up to date while files change in a local or NAS folder.

Where: **MasterSync AI** on Home, **DataHub Connect → MasterSync AI** tab, or **Chats → Data Collection** (above Team). Permission: `sync` (Head Office by default,
Settings → policy). Ctrl+K lists projects.

## Quick start: Excel template project (New project)
Everything is on one page, and it is needed only once. The page saves itself.
1. **Select the input folder.** With subfolders enabled, MasterSync uses only the Excel Combined and PDF Combined subfolders it finds directly inside the selected folder. If neither exists, it uses Output. Without these folders it scans normally. PDF files are not imported. They are only read, never changed.
2. **Upload the Excel template.** Its headings, their order, their row, widths, colours and number formats are used.
3. **Review the column rules.** Types and checks are suggested from the column names. Change anything that is not right.
4. **Select the output folder.** `Combined_Master.xlsx` is saved there with the sheets SD and ASD.
5. **Start Sync.** Afterwards new, changed, renamed and removed workbooks are handled by themselves.

| Row colour | Meaning |
|---|---|
| Yellow | Duplicate: the whole row, the unique ID, or a chosen combination of columns repeats in the same sheet |
| Red | Invalid data: Aadhaar number, date, mobile number or another value that breaks a rule |
| Orange | A mandatory value is missing |
| Purple | The same unique ID has different details in another row |

- A row has one colour (red, then orange, purple, yellow). `Combined_Master Error Report.xlsx` beside it lists **every** finding with its
  workbook, sheet and row, and everything that is not in the output. Correct the input workbook and the colour goes away.
- **Questions for you** appear only when the program is not sure whether a sheet is SD or ASD, or which column a heading belongs to. Answers are
  remembered. Rows wait only when the unsure column is mandatory or part of a duplicate check.
- If the combined workbook is open in Excel, close it; the update follows by itself. If it was changed by hand, a copy is kept and *Update now* replaces it.
- Extra settings (duplicate options, words for SD and ASD, project name, backup folder) are under **Advanced Settings**.
- **Other project types** on the empty setup page opens the earlier wizard (keyed master, combine as they are), described below.

## User guide: other project types
1. **New project** → name, template "SD / ASD". Folders are created in the DataHub workspace:
   `Z:\WILP USER 9\DMCFS DataHub\Excel Sync\<project>\Sources`, `Combined_Master.xlsx`, `Backups`, `Reports`.
   Without the NAS the employee's output folder is used, and the wizard says so.
2. **Sources** – keep the default or add folders (subfolders are scanned). Source workbooks are only read, never changed.
3. **Destination** – optional template workbook to copy columns, widths and number formats.
4. **Columns and rules** – order, type, required, aliases, Excel format; per-column rules. Aadhaar: 12 digits, optional single `0`,
   optional Verhoeff check. Dates: DD/MM/YYYY written as real Excel dates.
5. **Keys and policies** – business key (default Maxess Code), mode (append / update / upsert / full), duplicates, invalid rows
   (quarantine / block / approve), deletions (review by default).
6. **Schedule** – live (watch + poll), interval, or manual. **Preview**, then save and start.
7. Day to day: **Workbooks** (approve sheet types), **Mapping** (approve uncertain columns), **Data** (SD/ASD tabs), **Live monitor**
   (Sync now Ctrl+R, Full rescan Ctrl+Shift+R, Publish Ctrl+Shift+P), **Exceptions** (invalid, duplicates, conflicts, deletions,
   needs review; Open source; lineage), **History** (versions, roll back, audit).

Uncertain sheets and columns are never guessed: they wait in *Needs review*. A sheet whose key or a required column is uncertain is
not imported until decided. Decisions are remembered for later imports.

## Architecture
See [CONTRACT.md](CONTRACT.md) for interfaces and ops. Renderer (`src/workspace/Sync.jsx`, `src/workspace/sync/`) → `ws("sync.*")` →
`electron/workspace/sync.cjs` (permission, path access, encrypted project settings) → child process `sync-worker.cjs` (watcher,
scheduler) → `sync/pipeline.cjs` → read (SheetJS) → detect → map → rules → merge → `sync/store.cjs` (DuckDB, one file per project,
single writer, one transaction per source file) → `sync/publish.cjs` (ExcelJS, temp file, read-back check, atomic rename, backups).

## Safety and recovery
- Publish only after the import commits. A locked master is retried; the last good file stays. A hand-edited master is copied to
  Backups and publishing waits for a decision. Roll back restores any of the last 20 versions.
- A missing source on an unreachable share is *offline*, never a deletion. Deletions wait for review by default.
- Interrupted imports and publishes resume from the persisted job table after a restart.
- `~$` temp files, half-copied files (size/time must be stable), the master, Backups and Reports are ignored.

## Security
- Aadhaar values are encrypted with AES-256-GCM before they are stored in the project database
  (`electron/workspace/sync/secret.cjs`). Each project has a random key sealed with Windows account protection (`db.key`).
  Everything returned to the screen, reports and the audit log shows Aadhaar masked (`XXXX XXXX 1234`). Format checks do not prove
  that an Aadhaar number belongs to the student.
- The import pipeline remains deterministic and local. Optional AI-assisted mapping runs through the existing on-device model (install it via AI Legal Agent on Windows). It sends only source headings and destination schema metadata, never workbook cells, to that local model. AI results are filtered against known destination IDs, previous decisions, semantic exclusions and one-to-one mappings. In Workbooks, optional AI sheet review checks unresolved sheets using sheet titles, headings and aggregate rule evidence. Conflicting, mixed, unknown-program or indistinguishable schemas remain in manual review. A suggested destination requires an explicit approval; stale suggestions are rejected if the source or project changes. The overview also offers an on-demand local AI quality advisor which prioritizes measured issue counts without sharing row data or making changes. No cloud AI service is used. They are advisory: each must be explicitly approved, after which normal mapping, rules and publishing apply. No model is needed for normal sync.

## Limitations
- Template projects: duplicates and conflicts are found within SD and within ASD, not between them. Pictures, formulas, drop-down lists and conditional
  formats of the template are not copied. The whole master is written again when something changed. A template that only the fallback reader can open
  (some files from other programs) gives its columns and widths but not its colours. The last five versions are kept.
- The local AI needs about 4 GB of free memory. Without it everything works; unknown column names are then set to Text and unsure headings are asked.
- Other student fields (names, mobile, dates) are stored unencrypted in the local database under the employee's profile; only
  Aadhaar columns are encrypted. Whole-file DuckDB encryption needs its 52 MB `httpfs` extension for secure writes and was not
  bundled. If an Aadhaar column is chosen as the business key, the key column itself is stored in plain text.
- Every publish rewrites the whole master workbook, which dominates the incremental time at large sizes.
- Reading is concurrent but single-threaded (SheetJS is synchronous).
- Header detection looks at the first 30 rows. `.xls` templates are not imported (save as `.xlsx`). Pivot tables and macros in
  sources are ignored; the master contains values, formats and simple formula columns only.
- The first publish over an existing workbook that this module did not write is treated as a hand edit and waits for Publish anyway.
- Measured performance: [BENCHMARKS.md](BENCHMARKS.md). More than 100 workbooks × 500 rows and NAS shares were not measured.

## Tests
`npm run test:sync` (core rules, engine with synthetic workbooks, service ops with the real worker, template projects in `unify*.test.cjs` and `columns.test.cjs`). In the real application:
`electron tests/desktop/workspace.cjs --part 16` (after `npm run build`; part 17 asks the real AI, `LOTLENS_MODEL` = its folder).
Speed: `node scripts/bench-sync.mjs`, `node scripts/bench-unify.mjs [workbooks] [rows]`.
