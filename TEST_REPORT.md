> Historical results for 8.1.1 and earlier. Use [UI_HANDOFF.md](UI_HANDOFF.md) for version 8.2.0.

# 6 Field Lot Lens 8.1.1 · Evaluation report

The suite uses the existing 8.1.0 source plus C++17 image and spreadsheet processing. The two WebAssembly components are included in the source and installers. The measurements below describe synthetic tests on a Debian 13 x64 virtual host with an AMD EPYC 9V74 processor, Node 24.24.0 and Electron 38.8.6. Performance on the target Intel i5 and 8 GB office laptop is unmeasured.

## Excel comparison with 8.1.0

Each cell shows **8.1.0 → 8.1.1**. Times are milliseconds. Read and validate includes reading, mapping, validation and duplicate detection. Write is the next operation in that process. RSS measures the process high-water mark through writing and excludes the desktop window and other processes.

| Rows | Read XLSX | Read and validate | Write register | Peak RSS (MiB) |
|---:|---:|---:|---:|---:|
| 1 | 246.8 → 30.0 | 248.7 → 32.1 | 34.0 → 128.1 | 73 → 60 |
| 100 | 291.1 → 45.4 | 303.6 → 53.4 | 114.0 → 114.6 | 89 → 66 |
| 1,000 | 435.6 → 82.2 | 551.9 → 118.1 | 346.2 → 172.3 | 110 → 79 |
| 10,000 | 1,449.3 → 532.4 | 1,792.1 → 926.4 | 3,331.0 → 566.0 | 289 → 229 |

The benchmark alternated the versions and used a fresh Node process for each of three trials per version and size. Each column reports its own median. The same generated file was used for both versions. Decoded inputs, re-opened register rows and summaries matched by digest across all trials. The test required the C++ reader for the updated path. These figures reflect all processing changes, including loading libraries on demand. The first single-row export took 94.1 ms longer because the new import no longer initializes the full Excel library. The 100-row write was effectively unchanged.

Run `npm run bench:cpp -- /path/to/LotLens_8.1.0` with the original 8.1.0 source and its dependencies available. See [the C++ notes](native/README.md) for setup.

## OCR and Excel correctness

Ten generated OJT forms ran once per version with alternating execution order, local Poppler and Tesseract 5.5.0. Total verification time dropped from **10.964 s to 4.428 s**. The comparison covered 80 fields, including blanks and a deliberately different course. Text from the PDF, OCR output, retry designation and status matched field by field. The workload used typeset forms. Handwriting accuracy, photos from phones and representative low-quality staff scans still need a separate trial.

A separate browser test processed synthetic text through the built C++ image worker and Tesseract. Pixel processing tests compared output and skew with the earlier code. Complete digital enrollment letters skipped OCR. Spreadsheet tests checked split UTF-8, shared strings, entities, zero-padded IDs, date systems, stale formulas, report style preservation, unsupported formats, duplicate handling, cancellation and worker cleanup.

## Desktop verification

- The production build, lint and strict desktop type check passed. The main test suite passed **228 tests** with **one skipped**. Counts were 51 core, 24 release and access, 117 existing tools, 11 payroll and 25 new acceleration checks. The skipped CertiScan test uses missing reference PDF files. The separate historical enrollment integration suite depends on private samples and was excluded.
- All ten applications opened and returned to the dashboard in headless Electron. The test exercised the built source and the Windows app archive on Linux. The 100-row payroll scenario used the desktop bridge and rendered one selected payslip. The mail test verified that the ready signal led to a signed-in workspace. Tests used synthetic accounts, local HTTPS responses, simulated file dialogs and an offline SIDH page. No mail was sent.
- Headless Electron process start to test dashboard measured 803 ms for the source and 874 ms for the packaged app archive. The simulated sign-in was included. A separate 10,000-row Chromium test with the real payroll worker reached review in 2.593 s. It mounted 17 rows, found the final trainee in 19 ms and painted an edit in 37 ms. These are individual observations. The test did not measure interactive login or startup on a physical Windows PC.
- A timing issue in Bulk Mail could leave the user at a second login screen. The shell now waits for the expected iframe and origin to signal readiness before handing it the existing session. The access policy and release checks are unchanged.

## Packaged payroll and installers

The packaged Linux runtime ran a separate copy of the application archive in Node mode. The 10,000-row job started the worker in 214 ms and reached the ready state in 1.437 s from test start. The combined PDF took 12.362 s with 267 MiB peak process RSS through that stage. The register took 660 ms. The PDF contained exactly 10,000 pages and the codes on pages 1, 100, 1,000 and 10,000 matched.

A separate run generated 10,000 individual PDFs in a 198,858,019-byte ZIP in 52.944 s with 337 MiB peak process RSS. All 10,000 entries passed CRC, filename sequence, uniqueness and PDF header and trailer checks. Four sample PDFs were parsed and checked for page count and trainee code. That run preceded the mail handoff fix. All 57 Electron and processing files compared between those Linux packages matched byte for byte. Package testing overlapped other build work, so use the controlled Excel comparison above for speed comparisons.

- Both Linux packages were extracted, and their app archives matched the tested Linux payload.
- The Windows NSIS installer contained a GUI x64 executable. The embedded archive passed integrity checks on 126 files. Both the executable and the app archive matched the unpacked build. A Linux Electron runtime exercised the Windows application archive, including its C++ reader with 10,000 rows and a separate 100-page PDF and register job.
- The evaluation installers are unsigned. No production signing credentials were available, no release was published and no staff computer or Supabase table was changed. Signing, installing, updating from a signed prior release, physical printing and uninstalling remain unverified on company hardware. The DEB maintainer address is a local placeholder. Check the release checklist below before rollout.
- Verify the Windows release from the dashboard on a test HO account only after signing through the existing process. Publishing an unsigned evaluation installer cannot complete the signed update workflow. Linux upgrades remain manual.

## SHA-256 checks for the evaluation downloads

- `LotLens-8.1.1-amd64.deb` — `902db718623a0858a3fbf95c78821244bbd9448d19fb8e19af3d185a3161c88f`
- `LotLens-8.1.1-x86_64.AppImage` — `6b6152dc4b124f05a4c4987ba6e65aa2603c7c3e5b368eff4b372bc66bdcae08`
- `LotLens_8.1.1_Windows_x64.zip` — `7924b99cd4ae3b3a6824972bb5a1ff6fdd045fc01bce787aa50b68bfabb68b7b`

---

# Historical baseline and audit checklist · 8.1.0

The remaining notes record the previous build. The measurements above supersede the earlier timings for this revision.


**Status — unsigned internal evaluation.** The Windows NSIS, Debian and AppImage packages were built and checked on a Linux host. Real desktop installation, interactive OS sign-in, Windows update delivery and physical printing remain to be verified on company equipment.

## Measured processing results

The fixture generator wrote a workbook, reopened it with the streaming reader, validated it and emitted a combined PDF. Times are wall-clock milliseconds for a single sequential run. Peak RSS is the resident high-water mark of the Node process through each stage, including earlier cases in that process. It excludes the Chromium renderer and other processes. Inputs use the same 45 columns and synthetic student records throughout.

| Rows | XLSX write | Read and validate | Combined PDF | Peak RSS |
|---:|---:|---:|---:|---:|
| 1 | 37 ms | 97 ms | 323 ms | 92 MiB |
| 100 | 157 ms | 150 ms | 281 ms | 120 MiB |
| 1,000 | 337 ms | 333 ms | 1,831 ms | 208 MiB |
| 10,000 | 4,602 ms | 4,484 ms | 16,970 ms | 378 MiB |

The test host was Debian 13 x64 on a virtualised AMD EPYC 9V74. It exposed 9 execution slots and about 9.7 GiB of memory. Runtime versions were Node 24.24.0 for source tests and Electron 38.8.6 with Node 22.22.0 for packaged worker checks. An Intel i5 office laptop with 8 GB RAM was unavailable. Compare the same fixtures on the actual machine before setting service targets.

### Final packaged payroll worker

The packaged Linux executable ran in Node mode with an isolated copy of the application archive. The 10,000-row run reached the ready state in 3.03 s, including worker startup. Writing the combined PDF took 21.96 s. Peak process RSS through PDF completion was 282 MiB. The Excel register took another 6.77 s. The combined file contained exactly 10,000 pages. The last page contained the expected code.

A separate test generated a 198,858,019-byte ZIP of 10,000 individually named PDFs in 81.02 s. Peak RSS through ZIP completion was 368 MiB. Every entry passed a CRC read, filename sequence and PDF header and trailer check. The PDFs for records 1, 100, 1,000 and 10,000 were also parsed and checked for page count and matching code. The remaining records were not visually inspected. These tests ran alongside packaging work, so timings vary.

The Windows application archive also ran under the Linux Electron runtime. It validated 100 records, emitted a 100-page PDF and wrote the register. This checks the contents of the Windows archive only.

### Startup and interface

| Check | Observed result |
|---|---|
| Process start to Electron ready, isolated headless runtime probe | 771, 325 and 250 ms over three launches |
| Built renderer to login form | 344 ms in the full workflow |
| Simulated login to dashboard | 213 ms |
| Browse to visible review table, including file read | 6.22 s |
| Rows mounted at once, 10,000 loaded | 17 at 1480 × 900 |
| Find the final trainee by code | 21 ms in the workflow, 36 ms in the separate interaction test |
| Inline correction to visible value | 47 ms in the isolated interaction test, 157 ms with concurrent tests |
| End-to-end combined export in the browser harness | 20.10 s |
| Longest reported renderer task | 84 ms |
| 50 ms timer sampling, 95th percentile and worst gap | 58 ms and 486 ms |

The readiness probe ends before window creation. It is not a measurement of native click-to-usable launch. Chromium tests used the production renderer, local authentication responses, a real payroll worker and simulated file and printer dialogs. A two-page print simulation produced two A4 pages. Navigation across all ten applications, favourites, list and grid modes, keyboard palette, motion preference, inline editing, preserved filters and scroll, one live preview, next and previous navigation, and fullscreen dismissal were checked. Screens were also captured at 1366 × 768 and 1920 × 1080. There was no usable desktop display in the build environment. The native window and printer driver still need a workstation test.

### Automated checks

**203 passed, 1 skipped.** The core suite passed 51 checks, release and access passed 24, existing tools passed 117 and payroll passed 11. The strict TypeScript desktop check and production build succeeded. The optional real CertiScan reference PDF test lacked its sample files. The separate historical integration suite also expects unavailable real enrolment letters. Neither test data nor a sign-in bypass was added to the installed app.

Payroll tests cover paise precision at four batch sizes, Indian amount wording, leading zeros, invalid dates and payments, formulas without results, duplicate groups after edits, multi-file merging, XLS, XLSX and CSV, masking, output grouping, recovery and cancellation. The calculation is total earned less total deductions. The app makes no inference about attendance-based pay. Source calculations matched the supplied worked example. The original statement and synthetic PDF both measure 595 × 841 points with 14 drawn rules or shapes. Windows uses Verdana if installed. The Linux sample uses Helvetica, which changes letter widths. The printed logo, upper-page placement and empty lower portion follow the reference. Exact visual identity across fonts or printer drivers is unverified.

## Installer review

- The Windows installer is a GUI NSIS executable containing the x64 desktop executable. The embedded 7z archive passed the integrity check for all 126 files. A trailing-data warning was reported when 7-Zip read the embedded archive within the installer wrapper. The extracted app executable and archive both matched the tested build byte for byte.
- The DEB and AppImage were extracted and their app archives matched the tested Linux payload. Both desktop entries specify Office, no terminal and the enabled sandbox. The portable launcher helper was exercised in a temporary user data directory.
- The upload lacked the root Electron and build directories. They were restored from the saved 8.0.0 source. The matching bulk Experience Letter worker and template were missing in both copies and were rebuilt. No original database or Supabase access tables were modified.
- Production signing credentials were unavailable. No release was published. Linux installation and upgrades remain managed by the system administrator. The Linux package uses a local placeholder maintainer address. Replace it with an approved support address for distribution.

## Performance checklist

- [x] Split the shell from payroll, checking, extraction and admin routes. Related document tools share the existing lazy Workbench chunk. Embedded tools load when opened. The bulk mail bundle still produces a size warning.
- [x] Run payroll file processing on one dedicated worker. Use streaming XLSX and CSV access, integer amounts, indexed identities, throttled progress and one visible preview. The XLS compatibility path is size-limited and uses an in-memory reader.
- [x] Update only the affected trainee and duplicate groups after editing. Preserve filters, selection and table scroll. Keep the virtualised rows free of entry animations.
- [x] Stream PDFs and the ZIP to disk, use exclusive final names and avoid 10,000 open file handles. Cache the printed logo within the worker. Limit each print submission to 50 pages.
- [x] Use SQLite WAL, prepared statements, transactional checkpoints and a per-user job history. Release worker and renderer subscriptions on workspace changes. Interrupted work requires the matching input and corrections.
- [ ] Repeat cold and warm starts and three consecutive 10,000-record cycles on Windows and Ubuntu office hardware. Record total process-tree RSS, disk usage, memory after leaving payroll and any input delay over 100 ms. Investigate the worst recorded timer gap with an OS trace.
- [ ] Exercise low disk space, a disconnected printer, cancellation during spool submission and restart recovery on the target OS. Confirm one-window relaunch and clean uninstall.
- [ ] Benchmark existing local OCR against representative scanned letters before replacing an engine. The existing selectable-text path and Tesseract workflows were retained. No unverified ONNX, DuckDB or Polars migration was introduced.

## Security and privacy review

- [x] The renderer runs with context isolation and sandboxing. Node integration is off. The main window rejects pop-up navigation. The new typed bridge limits named commands and validates the sender, record ranges, output mode, batch sizes, image inputs and printer options. Existing bridges retain their JavaScript implementations.
- [x] Payroll uses the existing active Lot Lens entitlement. Files are chosen through OS dialogs or dropped by the user. The payroll worker has no upload step. Authentication, updates, bulk mail and the SIDH portal retain their separate network behaviour.
- [x] The payroll table omits raw PAN and Aadhaar. The detail view and preview mask them. Full values remain in the process for generating documents. Job metadata stores counts, a local input fingerprint and unfinished indices. Generated completion reports avoid trainee names, PAN and Aadhaar. SQLite history holds up to 50 jobs and shows the latest 15.
- [x] User secrets, real payroll documents, the development environment file and private keys are excluded from the handoff. The installed client contains the public Supabase configuration required for sign-in.
- [ ] Confirm whether every HO account should handle payroll. No new payroll-specific authorisation role was inferred. Review real access and RLS under both allowed and denied accounts before enabling any production use.
- [ ] Protect destination folders, printers and backups with OS access controls. The PDFs, registers, error files and ZIPs may contain complete personal identifiers. Error workbooks should stay in the payroll team. Avoid shared or automatically synchronised folders.
- [ ] Review dependency advisories for the pinned Electron and older XLS compatibility reader. Use controlled input files, test any dependency upgrade against the supplied fixtures and complete an independent security review before distribution. No third-party security certification is implied.
- [ ] Use the approved signing workstation, verify the installer signature and metadata, then test upgrade, rollback and release permissions in a controlled environment. Do not upload these evaluation builds to the production release bucket.

