# Master Sync Studio — benchmarks

Measured with `node scripts/bench-sync.mjs` on 2026-12-25.

Machine: Intel(R) Core(TM) i5-8350U CPU @ 1.70GHz, 8 logical processors, 15.9 GB RAM, Windows_NT 10.0.26300, Node v22.23.5.

What runs: the real engine in one process (store, watcher scan, pipeline, publisher; the same code the sync worker hosts). Workbooks come from
`tests/sync/fixtures.cjs` `makeSet` (layouts in turn: split SD/ASD sheets, merged two-row headers, mixed sheet split by program, Sheet1 only,
legacy .xls; about one row in six carries a deliberate error, and some students repeat across files). "Full sync" is the first look: listing,
fingerprinting, reading, classifying, mapping, validating, storing in DuckDB, recalculating the master and publishing Combined_Master.xlsx
(written, read back and verified, renamed, backed up). "Incremental" changes one cell in one workbook and runs the next look. Both include
the 1 second stability wait (size and time must not change across two checks). Peak RSS is the whole process.

| Workbooks | Rows per sheet | Source rows read | Master records | Full sync | Rows/s (full) | Incremental (1 file changed) | Records changed | Peak RSS |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 10 | 100 | 1,806 | 1,740 | 4.1 s | 441 | 1.5 s | 1 | 176 MB |
| 50 | 250 | 22,532 | 22,200 | 16.5 s | 1,369 | 3.7 s | 1 | 345 MB |
| 100 | 500 | 90,066 | 89,400 | 50.7 s | 1,777 | 10.9 s | 1 | 842 MB |

Not measured: more than 100 workbooks or more than 500 rows per sheet (about 100,000 source rows), NAS shares (all files were on the local
SSD; a network share adds listing and reading time), and the separate worker process overhead (one IPC message per call).

## Excel template projects (`node scripts/bench-unify.mjs`)
40 workbooks with 1,00,000 rows and 10 columns on the local SSD, one process: first run 12.6 s, nothing changed 1.6 s, one workbook changed 5.4 s,
peak memory 542 MB. NAS shares were not measured.
