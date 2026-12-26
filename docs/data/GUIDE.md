# DataLens AI Studio: guide

DataLens opens a file with data, explains it, finds problems and makes a clean copy. **The file itself is never changed.** Everything runs on this computer.

## Start
1. Open **DataLens AI Studio** from the start page.
2. Select **Open a file**, drop a file on the page, or copy cells in Excel and select **Paste cells**.
3. If the workbook has more than one table, choose it at **Table**.

It opens Excel (xlsx, xls, xlsb, xlsm without macros), ODS, CSV, TSV, TXT, JSON, XML, Parquet and SQLite, up to 300 MB.

## The views of a file
| View | Use |
|---|---|
| Overview | Quality in four numbers with their definition, what stands out, how the sheet was read |
| Data | Search, filter, sort, correct a cell with a double-click |
| Columns, All columns | Every column in one table: filled, missing, different values, duplicate rows, formats, formula, totals, problems. Every number opens its rows. Below it: columns with the same values, columns calculated from others, columns that belong together, and the rows that do not fit. Save as Excel |
| Columns, One column | Meaning, statistics, spread, spellings. Confirm a meaning once and the next files use it |
| Problems | Each problem with its rows and, where it is safe, a **Fix** button. Missing data and formulas |
| Duplicates | Complete copies, the same number, or similar names. Mark groups that are correct |
| Clean | 30 cleaning steps, in order. Remove a step at any time. Save steps for other files |
| Charts | Suggested charts, own charts, pivot table, filter for all charts, PDF or Excel report |
| Ask | A question in English, or simple Hindi and Marathi words |

Most numbers can be selected to see the records behind them.

## Several files
- **Compare files**: changed, missing, new and repeated records, with the old and the new value.
- **Merge files**: lists below each other (headings with the same meaning go together), or columns from a second file.
- **Saved steps**: clean up to 500 files in the same way. Each file gets its own copy. A file that does not fit is named and left alone.

## Good to know
- A saved copy contains the chosen table, a list of the steps and the open problems. **It does not contain the colours, formulas, charts, macros or other sheets of the original.** Keep the original.
- Formula problems are shown. Correct them in Excel.
- Similar names can be two people. DataLens never removes similar records by itself.
- A question is turned into a calculation, and the words of the calculation are shown above the answer. Difficult questions use the free AI if it was downloaded in AI Legal Agent. The AI gets the question, the column names and values of ordinary group columns, not the rows and not private values. It can misunderstand, so read the words above the answer.
