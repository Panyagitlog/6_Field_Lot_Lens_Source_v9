# DataLens AI Studio: status of the first stage

The request text ended in section 14 ("Reusable transformation"). Later sections were not received.

## The 36 modules
| Module | State | What exists |
|---|---|---|
| Excel DNA | Done | Titles, one or two heading rows, totals, repeated headings, several tables on a sheet, hidden sheets, empty sheets |
| Column Intelligence | Done | 41 meanings, statistics, spread, trend, spellings |
| Automatic Column Mapping | Done | By meaning and heading; confirmed meanings are remembered |
| Duplicate Intelligence | Done | Complete, by columns, similar (Jaro-Winkler), groups marked as correct |
| Missing Data Intelligence | Done | Gaps, patterns, map, by group, required columns |
| Data Quality Doctor | Done | Problems with rows; four measures with their definition |
| Data Cleaner, Smart Data Repair | Done | 30 steps, one-click repair, undo |
| Formula Doctor | Done | Errors, links to other files, formulas that differ, typed numbers. Shows, does not repair |
| Smart Merge | Done | Below each other (2 to 5 files) and columns by key |
| Data Reconciliation, Missing Record Finder | Done for two files | Changed, missing, new, repeated, near keys, tolerance |
| Data Explorer | Done | Search, filter, sort, any number of rows on the screen |
| Pivot Intelligence, Dashboard Studio, Automatic Visualization | Done | Number, bars, stacked bars, line, spread, pivot table. No free layout |
| Ask Your Data | Done | Rules first, then the free AI on this computer |
| Report Studio | Done | PDF and Excel. No Word or PowerPoint |
| Excel Workspace | Partly | View, sort, correct cells in the copy. No full spreadsheet editor |
| Excel Detective | Partly | Problems, clashes, values far from the others. No cause analysis |
| Excel Time Machine | Partly | Compare two versions, undo of steps. No automatic versions |
| Relationship Intelligence | Partly | Common columns of two tables. No relationship diagram |
| Excel Memory | Partly | Confirmed meanings, saved steps, suggestion for similar files |
| Excel Autopilot | Partly | Saved steps for up to 500 files. No time plan |
| Data Privacy Doctor | Partly | Finds and hides private columns |
| Data Lineage | Partly | List of steps in every clean copy |
| Data Storyteller | Partly | Calculated sentences in overview and report |
| Activity Center, Settings | Shared | The existing activity page and permission settings |
| Excel Search | Not built | DataHub finds files by name and content |
| Formula Impact Simulator, Workflow Learner, Forecast Studio, Template Generator, Excel Watchdog, Document Reconciliation | Not built | |

Also not built: connection to databases on a server, batch opening of a folder outside Saved steps, favourites.

## Libraries
| Library | Licence | Decision |
|---|---|---|
| @duckdb/node-api 2.0.1-r.2 | MIT | Added. Calculations. Fixed version, no downloads of extensions. Adds 64 MB to the installation |
| xlsx, exceljs, @xmldom/xmldom | Apache-2.0, MIT, MIT | Already in the application. Used again |
| Univer 1.7.0 | Apache-2.0 | Chosen as the spreadsheet editor for a later stage |
| FortuneSheet 1.0.4 | MIT | Not chosen, fewer updates |
| HyperFormula 4.0.0 | GPL or paid | Not used because of the licence |
| ECharts, Graphic Walker, Perspective, Vega-Lite | Open | Not needed. The charts are small own SVG parts |
| YData, Splink, Dedupe, OpenRefine, Superset, Metabase | Open | Not used. They need Python, Java or a server on each computer |

## Measured
Test server (Linux, 4 cores), 100,000 rows with 10 columns, 12 MB: open 2.1 s, full check 1.4 s, next rows 0.1 s, search 0.06 s, three repairs with a new check 1.6 s, save as Excel 3.8 s, all columns with their matches (12 columns) 1.3 s, highest memory 877 MB. An i5-8350U was not measured and will be slower. The memory is free again 20 minutes after the last use. Two difficult questions with the free AI took about 13 s and 3 s each.

## Tests
- `tests/workspace/data.test.cjs`: 16 tests of the engine in its real process.
- `tests/desktop/data.cjs`: part 13 (17 checks in the real window, light and dark, contrast, no sideways scrolling), part 14 with the real AI.
- All other suites and desktop parts 1 to 12 were run again. `test:legacy` has 9 tests that need real letters which are not in the source. They failed before this change too.
- **Not tested:** a real Windows computer, real office files, a real shared drive.

## Security
- Permission `data`. Files are read only after they were chosen or are in an allowed folder. The manager folder stays closed.
- The list of files, steps and meanings is encrypted for each employee. The log holds the action and the file name, never content.
- Steps, charts and filters are checked against fixed lists in the main process. No free SQL. CSV output cannot start a formula.
- The clipboard is read only when **Paste cells** is pressed.

## Going back
Tag `pre-datalens` is the version before this application.
