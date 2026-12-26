# 6 Field Lot Lens 8.2.3

DMC Finishing School Pvt. Ltd. • Windows x64 and Linux x86-64 • Internal evaluation build

Begin with [START_HERE.md](START_HERE.md). The [8.2.0 interface handoff](UI_HANDOFF.md) covers the new controls, architecture, test results and evaluation limits. The [historical test report](TEST_REPORT.md) retains the earlier C++ benchmarks and release checklist. The original 8.0.0 notes are preserved under [docs/previous](docs/previous/8.0.0). They describe an older configuration.

## Enterprise workspace

The sidebar is replaced by a top bar, an illustrated Home screen and Ctrl+K search. Precision Compress, Document Studio and DataHub are new. Read [docs/WORKSPACE.md](docs/WORKSPACE.md) for the design files, the status of every application and what has not been tested.

## SIDH Checker in 8.2.1

Open [SIDH_FIX.md](SIDH_FIX.md) for the resizing fix, shortcuts, retry controls and verification limits. The checker still uses your normal SIDH session inside the application. Authentication, release administration and the other nine workflows retain their 8.2.0 behaviour.

## What changed in 8.2.0

The desktop now has a shared dark and light workspace, a command palette, activity inspection and a more compact verification layout. Payroll adds a correction comparison, progress chart, playback, guarded cancellation and targeted retry. The source includes implementation tests and the original native processing code. Build with your existing project configuration.

## Processing changes inherited from 8.1.1

This release moves the most expensive image processing and tabular Excel loops to C++17 compiled to WebAssembly. The desktop stays in one Electron window. Both operating systems use the same two compiled modules. The source archive contains the C++ files and their compiled equivalents. Office PCs need no compiler.

- The enrollment, extraction, sorting and certificate workflows use a local image worker for scan preparation. Tesseract still recognizes text. OJT now renders the form column once per pass, sends the field crops in groups and retains the original checks and retries.
- Standard XLSX rows use the new parser and writer. Legacy XLS, CSV and workbooks requiring additional Excel features keep the established readers. The original validation logic and integer paise calculations still apply.
- Master workbook reads, OJT input and several report exports run in a disposable spreadsheet worker. Bulk Mail now signals when it is ready for the existing desktop session, which prevents a second login prompt caused by load order.
- See [C++ build and troubleshooting](native/README.md) and the [performance comparison](TEST_REPORT.md). The source ZIP omits Electron, downloaded dependencies, private settings and runtime data. Its size does not describe the installed application.

## The integrated platform

This revision extends the existing Electron desktop suite. It uses the uploaded renderer and business modules, with the missing root Electron and build trees recovered from the saved 8.0.0 source. The bulk Experience Letter worker and blank workbook were reconstructed against the supplied UI and regression tests. The desktop now registers payroll in the existing catalog and Workbench. No Supabase migrations or cloud changes are needed for the payroll module.

All applications share one desktop window. The existing standalone checks and tools retain their domain-specific controls. The suite shell, catalog, settings and payroll module share the new theme. SIDH uses an embedded portal view. CertiScan, OJT and bulk mail keep their existing embedded workflows. The RTHC mark is used for the suite and native icons. The statement uses the original form's printed logo.

| Application | Integration |
|---|---|
| Enrollment Verify | Six-field comparison, OCR and existing reports |
| Enrollment Extract | Searchable PDFs and the existing local OCR fallback |
| Mail Studio | Bulk personalised letters with validation, live delivery and bounce report. Server setup: docs/MAIL_STUDIO_SETUP.md |
| Document Classifier | Existing matching and optional compression |
| PDF Split | Batch or custom page rules |
| Certificate Verify | Existing certificate extraction and review |
| OJT Studio | OJT generation, merge and recheck |
| Letter Studio | Individual and combined workbook input |
| SIDH Checker | Embedded portal with tab and zoom controls |
| Payroll Studio | Excel import, review, local PDF and print jobs |

## Project map

| Area | Start here |
|---|---|
| Launcher, theme, user state, window controls | `src/App.jsx`, `src/modules/Applications.jsx` and `src/components/AppFinder.jsx` |
| Colours, type and motion | `src/styles/enterprise.css`, `src/styles/motion.css`, `tailwind.config.cjs` and `src/payroll/pay.css` |
| Electron bootstrap and IPC | `electron/main.ts`, `electron/main.cjs`, `electron/preload.ts`, `electron/preload.cjs` |
| Access and updates | `electron/services/cloud.cjs`, `electron/services/release-security.cjs` and `src/auth` |
| Payroll interface | `src/payroll/Payslips.jsx`, `Import.jsx`, `Review.jsx` and `Export.jsx` |
| Validation and output | `electron/payroll/rules.cjs`, `excel.cjs`, `layout.cjs`, `register.cjs`, `worker.cjs` and `jobs.cjs` |
| Native code and adapters | `native/image.cpp`, `native/sheet.cpp`, `src/features/accelerate`, `electron/ojt/batch-ocr.cjs` and `electron/payroll/stream-xml.cjs` |
| Desktop build | `electron.vite.config.mjs`, `vite.config.js`, `electron-builder.yml` and `scripts/check-archive.cjs` |

## Publish a release

Set the new version in `package.json` and `package-lock.json`, update `docs/RELEASE_NOTES.md`, then push a tag with the same version, such as `v8.2.3`. GitHub builds the Windows installer, the DEB and the AppImage, installs and starts them, and publishes them only if every check passes. Push to a `release/` branch first to build and check without publishing. See `.github/workflows/release.yml`.

## Build from source

1. Extract to a writable source directory. Use Node 22.14+ or Node 24 with npm. The automated checks here ran under Node 24.24.0. Use Windows for signed NSIS releases and Linux for Linux packages.
2. Restore the original private `.env` next to `package.json`. The archive includes only `.env.example`. Use the existing public project URL, publishable client key, release verification key, certificate thumbprint and approved reset URL where configured. Never place a service role key, password or private signing material in a Vite variable.
3. Run the following from the project root.

```sh
npm ci
npm run test:all
npm run build
npm start
```

`npm start` installs packages and builds only when something changed, and stops with a message if `.env` is missing. `node scripts/start.mjs --rebuild` forces a build. Use `npm run dev` during development. `npm run icons` recreates the ICO and Linux sizes from the local RTHC logo. `npm run doctor` checks the OJT programs. The renderer uses Vite and the Electron main and preload entries use electron-vite. The build copies OCR, PDF.js and bulk mail resources into generated directories.

| Task | Command |
|---|---|
| C++ unit and integration tests | `npm run test:cpp` |
| Build new portable binaries after C++ edits | `npm run cpp:build` with Zig 0.14.1 |
| Compare to the previous extracted source | `npm run bench:cpp -- /path/to/LotLens_8.1.0` |
| Verify the production OCR worker | `node tests/accelerate/browser.cjs` after building with Playwright Chromium available |
| Windows x64 test installer | `npm run dist:win` |
| Linux x64 DEB and AppImage | `npm run dist:linux` |
| Approved signed Windows release | `Build-Update.cmd` on the authorised Windows signing workstation |
| Create fresh test data and baseline measurements | `npm run payroll:fixtures -- test-output` |
| Check desktop on a machine with a graphical session | `npm run test:desktop` |
| Browser test prerequisites | `npx playwright install chromium` |
| Test ten routes with local test responses | `node tests/payroll/renderer.cjs test-output --routes` |
| Test filters, edits, keyboard and layouts | `node tests/payroll/renderer.cjs test-output --interactions` |
| Capture workflow and run the full bulk test | `node tests/payroll/renderer.cjs test-output` |

Run the fixture command before the browser tests. Use a new test directory. Its files are synthetic and may be recreated. The browser test can also use a local Chromium executable via `LL_TEST_CHROME`. For a Linux packaged worker test after a build, run the following.

```sh
ELECTRON_RUN_AS_NODE=1 release/linux-unpacked/lotlens tests/payroll/packaged.cjs release/linux-unpacked/resources/app.asar test-output Stipend_Test_10000.xlsx
ELECTRON_RUN_AS_NODE=1 release/linux-unpacked/lotlens tests/payroll/packaged.cjs release/linux-unpacked/resources/app.asar test-output Stipend_Test_10000.xlsx zip
```

Build output is under `release`. The optional scripts `brand-folder.cjs` and `nsis-linux-test.cjs` are for unsigned cross-build QA only. The Windows production release flow retains the original app ID, installer basename, certificate checks and signed metadata. Do not publish an unsigned evaluation installer in Release Admin. Keep the existing signing keys outside the project. Linux upgrades use the DEB package or replacement AppImage.

## Design

See [docs/WORKSPACE.md](docs/WORKSPACE.md). Update `public/brand/dmcfs-mark.png` and run the icon task before changing the desktop branding.
