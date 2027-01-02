# Master Sync Studio — module contract

Internal app id: `sync`. Permission: `sync` (HO default true). Title: "Master Sync Studio". Colour: `aqua`.

Many workbooks → sheet classification → per-destination ETL → one workbook (one sheet per destination) → continuous sync.
SD/ASD is a **project template**, not a hard-coded limit: destinations are a list.

## Stack (decided)
- Reading: `xlsx` (SheetJS, already a dependency) for xls/xlsx/xlsm/xlsb/csv. Source files are opened read-only, never written.
- Store: `@duckdb/node-api` (already used by DataLens), one database file per project at `<userData>/workspace/sync/<uid>/<projectId>/sync.duckdb`. All writes go through one serial queue (single writer). Each file import is one transaction.
- Publishing: `exceljs` (already a dependency). Write to a temp file in the destination folder, verify it by reading it back, then rename over the target. Versioned backups.
- Engine runs in a child process (`electron/workspace/sync-worker.cjs`, started with `start()` from `child.cjs`), so heavy work never blocks the UI. The watcher and scheduler live in the worker.
- No network. No AI services. Deterministic matching only.

## File layout
```
electron/workspace/sync/read.cjs      (A) workbook → sheets of raw rows
electron/workspace/sync/detect.cjs    (A) header row, sheet classification, mixed split
electron/workspace/sync/map.cjs       (A) column mapping with confidence
electron/workspace/sync/rules.cjs     (A) transforms + validation (dates, Aadhaar/Verhoeff, …)
electron/workspace/sync/merge.cjs     (A) business keys, modes, duplicates, conflicts, lineage
electron/workspace/sync/template.cjs  (A) SD/ASD project template, schema import from a template workbook
electron/workspace/sync/store.cjs     (B) DuckDB schema, single-writer queue
electron/workspace/sync/watch.cjs     (B) fs.watch + polling, fingerprints, stability, NAS-offline guard
electron/workspace/sync/publish.cjs   (B) safe Combined_Master.xlsx writer, backups, rollback, manual-edit detection
electron/workspace/sync/pipeline.cjs  (B) incremental orchestration
electron/workspace/sync-worker.cjs    (B) child-process message API
electron/workspace/sync.cjs           (B) permission-checked service ops, project config storage
src/workspace/Sync.jsx, src/workspace/sync/*  (C) UI
tests/sync/*.test.cjs, tests/sync/fixtures.cjs (A,B) node:test suites + synthetic workbook generator
```

## Project configuration (stored encrypted per employee, like DataLens)
```js
{
  id, name, created, updated, active: true,
  sources: [{ path, recursive: true }],
  destination: "D:\\...\\Combined_Master.xlsx",
  template: "",                        // optional template workbook path (layout, widths, formats)
  sheets: [{                           // one per destination worksheet, order = workbook order
    name: "SD",
    match: { names: ["sd","skill diploma"], programs: ["skill diploma","sd"], exclude: ["advanced","asd"] },
    columns: [{ name, type: "text|number|integer|date|aadhaar|email|mobile|bool", required, default, aliases: [],
                rules: [{ do: "trim"|"case"|"regex"|"allowed"|"range"|"length"|"cross"|"when"|"formula", ... }],
                format: "", width: 0, formula: "" }],
    key: ["Maxess Code"],              // single or composite business key
  }],
  programColumn: ["Program","Course","Programme"], // used to split mixed sheets
  mode: "upsert",                      // append | update | upsert | full
  duplicates: "flag",                  // flag | first | latest | priority
  priority: [],                        // source path patterns, earlier wins (when duplicates = priority)
  invalid: "quarantine",               // quarantine | block | approve
  deletion: "review",                  // review | remove | keep
  schedule: { mode: "live", minutes: 15, poll: 30 }, // live | interval | manual; poll seconds for NAS
  aadhaar: { verhoeff: false, zero: true },
  dates: { order: "DMY", min: "1950-01-01", max: "" },
  memory: { sheets: {}, mappings: {} }  // approved decisions, reused on later imports
}
```

## Core interfaces (A provides, B consumes)
- `read.readWorkbook(file) → { sheets: [{ name, hidden, rows: any[][], merges: [{s:{r,c},e:{r,c}}] }] }`
  Cell values: string | number | boolean | Date | null. Dates come as JS Date when the cell is date-formatted, else raw numbers.
- `detect.findHeader(rows) → { row, names, confidence }`
- `detect.classify(sheet, project) → { kind: <dest name>|"mixed"|"irrelevant"|"review", confidence, reasons: [], header, programIndex }`
  (`project.memory.sheets["<file basename>|<sheet>"]` overrides.)
- `detect.split(rows, programIndex, project) → { [destName]: rowIndexes[], unknown: rowIndexes[] }`
- `map.suggest(sourceNames, sampleRows, destColumns, approved) → [{ source, index, dest|null, confidence (0..1), reason, review: bool }]`
  Never maps semantically different fields; review=true below the auto threshold (0.85).
- `rules.applyColumn(value, column, ctx) → { value, ok, issues: [{ rule, message, severity: "error"|"warning" }] }`
- `rules.validateRow(record, sheetSchema, ctx) → { record, issues }` (cross-column / conditional rules)
- `rules.verhoeff(digits) → bool`, `rules.parseDate(v, order) → Date|null`, `rules.mask(value, type) → string`
- `merge.keyOf(record, keyCols) → string|null`
- `merge.plan(existing: Map<key, master>, incoming: [{ key, record, lineage }], policy) → { upserts, conflicts, duplicates, unchanged }`
- `template.sdAsd(name) → project`, `template.importTemplate(file) → { sheets: [{ name, columns: [{ name, format, width }] }] }`

## Service ops (B provides, C consumes) — all `["sync", fn]`, via `ws("sync.x", args)`
| op | args | returns |
|---|---|---|
| sync.state | – | `{ projects: [{ id, name, active, status, last, counts }], templates: [{id,title}] }` |
| sync.project.get | {id} | `{ project, status }` |
| sync.project.create | {name, template:"combine"\|"sd-asd"\|"blank"} | project (`kind: "combine"` for the combine template, else `"master"`) |
| sync.combined | {id} (combine projects) | `{ status, text, last, published, summary: { total, combined, workbooks, counts, duplicates, problems, sheets: [{ name, rows, columns }] } }` |
| sync.combine.preview | {id} (combine projects) | summary + `{ files, sample: [{ name, columns, rows: [[shown text]] }] }`; nothing is written |
| sync.project.save | {project} | project (validated) |
| sync.project.remove | {id} | true (confirm dialog) |
| sync.schema.import | {id, file} | project with imported columns |
| sync.pick | {kind:"folder"\|"workbook"\|"destination"} | path(s) |
| sync.scan | {id} (master projects) | `{ files: [{ path, name, size, mtime, status, sheets: [{ name, hidden, kind, confidence, reasons, header, rows, mapping: [...] }] }] }` |
| sync.sheet.decide | {id, file, sheet, kind} | true |
| sync.mapping.decide | {id, dest, source, column\|null} | true |
| sync.preview | {id, dest, at, n, filter:"all"\|"valid"\|"invalid"\|"duplicates", search} | `{ columns, rows, total, issues }` (Aadhaar masked) |
| sync.run | {id, full?} | `{ job }` ; progress via events |
| sync.publish | {id, force?} | `{ file, version, counts }` |
| sync.pause / sync.resume | {id} | status |
| sync.dashboard | {id} | metrics (folders, workbooks, sheets, per-dest counts, valid, invalid, duplicates, missing, pending, last, duration, byCompany, byProgram, quality per column) |
| sync.issues | {id, kind:"invalid"\|"duplicates"\|"conflicts"\|"deletions"\|"review", at, n} | `{ rows, total }` |
| sync.issue.decide | {id, issue, action:"approve"\|"quarantine"\|"ignore"\|"keep"\|"remove"\|"pick", pick?} | true |
| sync.lineage | {id, dest, key} | `[{ file, sheet, row, at, values }]` |
| sync.versions | {id} | `[{ version, at, file, counts, size }]` |
| sync.rollback | {id, version} | `{ file }` (confirm dialog) |
| sync.audit | {id, at, n} | `{ rows, total }` |
| sync.report | {id, kind:"issues"\|"quality"\|"lineage"} | `{ file }` (separate xlsx in the output folder, never inside Combined_Master) |
| sync.reveal | {id, file} | true (shows the source file in Explorer) |

Events: `emit("sync", { id, type: "progress"|"changed"|"published"|"waiting"|"error", text, done, total })`.

## Rules that must hold
- SD rows never land in ASD and vice versa. Uncertain classification → "review", never a guess.
- Only one relevant sheet → import it; never fabricate rows for the other destination.
- Aadhaar: exactly 12 digits after removing spaces/hyphens; a single `0` allowed only when `aadhaar.zero`; blank/null → error, never converted to 0; letters/decimals/other lengths → error; written as a number with format `0` (no scientific notation); optional Verhoeff. Format checks do not prove ownership. Never log full Aadhaar: use `rules.mask`.
- Dates written as real Excel dates with format `dd/mm/yyyy`.
- Source workbooks are read-only. Ignore `~$*` temp files and the destination/backups/reports. Wait for size+mtime to be stable before reading. Retry locked files.
- A missing source while its folder/share is unreachable is "offline", never a deletion. Deletions default to review.
- Publish only after the import transaction commits. If the destination is locked, queue and retry. Keep the last good file. If the destination was edited by hand since the last publish (hash differs), do not overwrite silently: keep a copy and report.

## Changes by A
Additions only; nothing above was renamed.
- `read.readWorkbook` throws `{code}`: `LOCKED` (EBUSY/EPERM/EACCES, retry later), `PROTECTED` (password), `UNREADABLE` (damaged, empty, wrong type, too large), `MISSING` (ENOENT). Date-formatted cells become a Date at **UTC midnight** of the shown day (computed from the serial, not SheetJS cellDates, which uses the PC time zone). Merged cells are filled with the top-left value. csv is read as text.
- `detect.findHeader(rows, opts?)` also returns `rows` (all header row indexes, two for a merged two-row header); `row` is the last one. `opts.vocab` = Set of normalized known names (`detect.vocabulary(project)`).
- `detect.dataRows(rows, header) → { rows, repeated, totals, notes, blank }` (row indexes; repeated header rows, totals and one-cell notes left out).
- `detect.classify(sheet, project, file?)`: `file` (or `sheet.file`) gives the basename for the memory key. Extra result fields: `guess` (likely destination when `review`), `fit` ({dest: share of columns found}), `data` (= `dataRows`). Memory value may be a kind string or `{ kind }`.
- `detect.split(rows, programIndex, project, indexes?)`: `indexes` = data rows to split (default: found with findHeader/dataRows). `detect.progOf(value, project)`.
- `map.suggest(..., approved)`: `approved` is the flat `{ "<source name>": "<dest column>"|null }` of one destination, i.e. `project.memory.mappings[dest]`; null = leave unmapped.
- `rules.row(raw, sheet, ctx) → { record, issues: [{column, rule, message, severity}], ok }` = applyColumn on every column + validateRow. `ctx` = the project (uses `aadhaar`, `dates`). Formula columns come back as `{ formula: "<text>" }` (never evaluated). Also `rules.verhoeffDigit`, `rules.readDate(v, order) → {date}|{error}`.
- Aadhaar extra check: a 12-digit value starting with 0 or 1 is an error (Aadhaar never starts so, and a leading 0 would be lost as a number).
- Column rule shapes (`do`): `trim`, `case {to: upper|lower|title}`, `map {values: {from: to}}`, `regex {pattern, flags}`, `allowed {values}`, `range {min, max}`, `length {min, max}`, `required`, `default {value}`, `cross {op, other}`, `when {if: {column, op: =|!=|in|not in|empty|filled|contains|<|>..., value|values}, then: rule|rule[] (required, empty, set, cross, or any column rule)}`, `formula {formula}`. Any rule may carry `message` and `severity: "warning"`.
- `merge.plan` result also has `skipped` ([{key, reason}] for append/update), `missingKey` (items with a null key), `absent` (keys of `existing` not in incoming; mode `full` only). Upserts carry `action`, `changes`, `hash`. A master whose `lineage.file` differs from the incoming rows joins the duplicate check. A blank in one copy is not a conflict; identical copies are merged with blanks filled. `merge.hash(record)`, `merge.checkKey(keyCols)` (throws `{code:"KEY"}` for a name-only key; `keyOf` and `plan({key})` call it).
- `template.importTemplate(file)` is async (Promise), xlsx/xlsm only; result sheets also carry `header` (1-based row) and each column a guessed `type`. `template.studentColumns()`.
- `tests/sync/fixtures.cjs`: `makeCompany(dir, name, {layout: split|named|mixed|sheet1|legacy, rows, seed, invalid, reuse})`, `makeSet(dir, count, rowsPerSheet)`; each returns expected sheet kinds and per-student truth (`dest`, `sheet`, `aadhaarOk`, `aadhaarBad`, `dobOk`, `conflict`).

## Changes requested by C
Additions only; the UI already handles each one being absent (it shows the real error, or falls back as noted).
- **Placement**: the UI is an "Excel Sync" tab in DataHub Connect plus a "Data Collection" entry in Connect → Chats (not a separate launcher app). `boot.permissions.sync` gates both, so `access.cjs` HO defaults need `sync: true`. Notices for `published`/`error` events open `connect` with `{ tab: "sync", project, view: "live" }`.
- `sync.project.create` / `sync.project.save` / `sync.schema.import` may return either the project or `{ project, note }`; a `note` (e.g. "NAS unavailable, using the output folder") is shown in the wizard. Pre-filled `sources`/`destination` are shown with Change (sync.pick) and Open folder.
- `sync.reveal {id, file}` is also called with a **folder** (source folder) and with the **destination** path; please allow those. Version files and reports are opened with the host `reveal {path}`.
- `sync.pick` result: string, string[] or `{path}`[] all accepted.
- `sync.state.projects[].counts`: please include numeric `review`, `invalid`, `conflicts` (the Chats badge sums them) and per-destination totals (first 4 numeric entries are shown on cards). `status`: string or `{ state, text }`; known states: live, running/syncing, paused, waiting, offline, error, idle/ok, manual, draft.
- `sync.scan` sheets: add `decided: bool` (an approved memory decision); `header` may be a number (0-based row) or `{row}`.
- `sync.preview` rows (preferred shape): `{ row, key, v: [values in column order], status: "valid"|"invalid"|"duplicate", issues: [{ column, message, severity }] }`. Arrays of values or objects keyed by column name also work; top-level `issues: [{ row, column, message }]` is used when rows carry none. `key` enables the lineage drawer from the grid.
- `sync.dashboard` (preferred names): `folders, workbooks, sheets, pending, last, duration (ms), dests: {SD: n, ASD: n} , total, valid, invalid, duplicates, missing, byCompany: [[name, n]], byProgram: [[name, n]], quality: [{ sheet, column, valid (0..1 or %), issues }]`. Objects/arrays of `{name,count}` are accepted too.
- `sync.issues` rows: `{ id, dest, key, column, value (masked), message, file, sheet, row }`; conflicts also `options: [{ id, value, file }]` — `sync.issue.decide {action:"pick", pick: option.id}`. Other fields are shown as table columns automatically.
- `sync.publish` when the destination was edited by hand: please reject with `code: "edited"` (the UI then offers "Keep a copy and publish" = `force: true`).
- Events: optional `at` (ms); `progress` events do not refresh pages, all other types do.
- Column rule shapes follow "Changes by A" (`regex {pattern, flags, message}`, `cross {op, other, message}`, `when {if: {column, op, value}, then: {do: "required"|"empty"}}`, `case {to}`, `allowed {values}`, `range/length {min, max}`, `formula {formula}`, `severity`).

## Changes by B
Additions only; the op names and arguments above are unchanged.
- **Default folders** (user decision): `sync.project.create` places a new project in the shared DataHub workspace (`config.workspace`, default `Z:\WILP USER 9\DMCFS DataHub`): sources `<workspace>\Excel Sync\<name>\Sources` (recursive), destination `...\<name>\Combined_Master.xlsx`, backups `...\<name>\Backups`, reports `...\<name>\Reports`. The folders are made when the workspace answers and passes `access.assertWrite`. Without a workspace, or with the NAS offline, they are made under the employee's output folder (`<output>\Excel Sync\<name>`) and `note` says so. A new project starts with `active: false` and goes live when it is saved with `active: true`.
- Project fields added: `backups` and `reports` (absolute folders; optional). Without `backups`, versions go to `"<dest name> Backups"` next to the destination. The watcher ignores the destination, both folders, `~$*`, dot-files and `*.tmp|*.part|*.bak`.
- Return shapes (per C's requests): `sync.project.create → { project, note }`; `save` and `schema.import` return the project. `sync.state.projects[].counts = { <dest>: n…, review, invalid, conflicts, duplicates, deletions, master: {<dest>: n} }`. `sync.scan` sheets carry `decided`, and `header` is `{ row (1-based), names }`. `sync.preview` rows are `{ row (1-based source row), key, label, v: [...], status: valid|invalid|duplicate, issues: [{column, message, severity}], file, name, sheet }`. `key` is an opaque record id (md5 of the business key), which `sync.lineage {key}` accepts; `label` is the key for people with Aadhaar masked. `sync.issues` rows carry `key` (opaque), `record` (masked label), `value` (masked, invalid list) and for duplicates/conflicts `options: [{ id, value, file }]`. `sync.issue.decide {action:"pick", pick: option.id}`.
- `sync.dashboard` adds `last`, `total`, `dests`, `byCompany`/`byProgram` as `[[name, n]]` and `quality: [{ sheet, column, valid (0..1), filled, empty, issues }]`.
- `sync.publish` rejects with code `edited` when the master was changed by hand (the copy is already in the backups folder as `... manual edit <time>.xlsx`), and with code `LOCKED` when the master is open in another program (the publish stays queued and is retried every 15 s). Otherwise it returns `{ file, version, hash, size, backup, counts }`. A first publish over an existing workbook that this module did not write is treated like a hand edit (copy `... before sync <time>.xlsx`, then `edited`).
- `sync.issue.decide` on a manual-edit issue: `approve` publishes with force; `keep` marks it. `approve` and `quarantine` on a row issue are remembered by row hash, so they survive re-imports.
- `sync.reveal` accepts a source file, a source folder, the destination, and files in the backups and reports folders.
- Events carry `at` (ms). The `waiting` event of a hand edit carries `manual` (path of the saved copy).
- `sync.run` returns `{ job }` (a regular workspace job, `app: "sync"`). Its result summary names the version published.
- Formula columns: `column.formula` (or a `formula` rule) may use `{r}` / `{row}` for the Excel row number, e.g. `B{r}&" "&C{r}`.
- Store tables (DuckDB, schema version 1): `meta, files, sheets, raw, master, issues, duplicates, conflicts, deletions, jobs, versions, audit, decisions, review`. Timestamp columns are named `ts`.
- Packaging: `sync-worker.cjs` and `sync/` ship inside `electron/**/*` like `data-worker.cjs`. Only the DuckDB native module is unpacked, and it is already listed.

## Combine as they are (project `kind: "combine"`)

`electron/workspace/sync/combine.cjs` replaces the keyed pipeline for these projects (same face: `look`, `publish`,
`pause`, `resume`, `state`). Every source sheet keeps its own columns; sheets with the same name (case and spaces ignored)
are stacked, columns matched by heading, new headings added at the end. Cell values, errors and number formats are copied
unchanged (formulas give their cached value); title rows above the heading and completely blank rows are left out. Hidden
sheets are skipped. Files with identical content are taken once (the name that looks least like a copy wins). The
workbook gets the styled, frozen, filtered heading row, column widths from the source, format `0` on long whole numbers
without a format, and a last sheet "Source Files" (File, Folder, Sheet, Combined into, Rows, From row, To row, Status,
Note). Nothing is published when no row was found or a source folder is offline. The last combination is kept in the
project database (`meta` row `combine`).

## Excel template projects (project `kind: "template"`)
Files: `sync/layout.cjs` (reads and keeps the look of the template), `sync/columns.cjs` (rule suggestions and value checks, pure), `sync/ai-rules.cjs`
(types for unknown names), `sync/unify.cjs` (engine, same face as the other engines), `sync/unify-book.cjs` (duplicates, conflicts, colours, writer,
report), `src/workspace/sync/Unify.jsx` (setup and overview). The other two kinds are not changed.
- Project fields besides the common ones: `layout` (id of the stored template look), `checks` {duplicates, missing, aadhaar, date, mobile, invalid,
  conflicts, spaces}, `combos` (lists of column names), `wholeRow`, `dropCopies`. `sheets` is always SD and ASD with `key: []`.
  Column decisions are in `memory.mappings`; sheet decisions are in the project database, because they belong to one workbook.
- Ops: `sync.template.load {id, file}`, `sync.files {id}`, `sync.unified {id}`, `sync.unify.decide {id, what: "sheet"|"column", …}`,
  `sync.open {id, what: "master"|"report"}`, `sync.ai.rules {id}`, `sync.ai.match {id}`; `sync.pick` kinds `input` and `template`.
- Rows with problems stay in the output. Nothing is deleted unless `dropCopies` is on. An empty input folder or an unreachable one never empties the master.
- The AI receives headings only. A doubtful match is settled only when the AI and the name matcher agree; every other answer is a suggestion.
