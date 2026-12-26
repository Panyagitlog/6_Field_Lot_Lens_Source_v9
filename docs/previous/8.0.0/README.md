# 6 Field Lot Lens • integrated source 8.0.0

Developed by Pranav Phalke | Software Engineer – AI & Automation

Read START_HERE.md for the nine workflows. The application retains the existing Windows app ID, Lot Lens access checks, release-manager roles and signed installer naming convention. The six new workspaces share the existing HO and SUPER_ADMIN access boundary. SIDH portal authentication stays separate.

## Run on Windows

Extract the source into a new folder and install Node.js 22 LTS or 24 LTS. Double-click **Start-Lot-Lens.cmd**. On first start it runs npm ci, builds local assets and opens Electron in the same command window. Internet is needed for the initial dependencies and application sign-in.

Equivalent PowerShell commands, run from the source root, follow.

```powershell
npm.cmd ci
npm.cmd start
```

The source includes the four public client settings from the supplied Lot Lens configuration. Private signing keys, secret service credentials, personal SIDH login files and old logs are excluded. Keep the supplied .env in the project root and out of Git. No database deployment is needed solely to add the six local tools. Existing user mappings and online services are still required.

## Verification

| Command | Scope |
| --- | --- |
| npm.cmd test | Core units, generated sample output, permissions, release tests, OJT, CertiScan and integrated processing tests |
| npm.cmd run test:desktop | Build and run the nine-workspace Electron regression with local simulated network responses, fake records and temporary folders |
| npm.cmd run lint | JavaScript and JSX checks |
| npm.cmd run doctor | Native OJT tool discovery |
| npm.cmd run repair:ocr | Optional Windows setup of missing OJT tools using WinGet |
| npm.cmd run pack:win | Rebuild the unsigned Windows x64 folder under release/win-unpacked |
| npm.cmd run test:legacy | Original enrollment integration tests requiring the three private PDFs in tests/fixtures/real |

The test harness under tests/desktop is excluded from release packages. It simulates login and the portal only inside its temporary test process. It also substitutes the Electron single-instance lock and file dialogs. Observed results and fixture-dependent checks are documented in TEST_REPORT.md.

## How the integration works

- src/modules/Applications.jsx defines the searchable dashboard, theme and navigation. The checker, extraction page and new workspaces load on demand.
- electron/modules/register.cjs validates desktop callers and access. Native dialogs supply file selections. Batch work runs in a worker thread and reports progress through the restricted preload bridge.
- The four former Python desktop interfaces were ported to JavaScript. They use a common workbook reader and writer, filename handling and output protection. The sorter uses the enrollment parser and bundled OCR, and Ghostscript optionally compresses copies. The splitter uses pdf-lib. The letter generator updates the original DOCX runs and converts a temporary copy with Word or LibreOffice.
- SIDH opens an isolated WebContentsView inside the main window. The supported portal host is www.skillindiadigital.gov.in and the tool expects the view-batch-details workflow, Search by Mobile No, APPLY and a refreshed result table. Confirm the current site layout with a permitted test record. It does not expose a Chrome debugging port.
- modules/certi contains the certificate parser, validation, report and rename logic. It shares PDF.js, Tesseract.js, English OCR data and ExcelJS with the suite. The crop now checks for a continuous border and preserves narrow text margins.
- public/ojt and electron/ojt contain the training workflow, template, OCR and merge workers. Its native Poppler and Tesseract checks are retained for field-level and handwritten-page review. The contact block has a more legible font for OCR.
- The supplied 7.0.3 ZIP lacked electron and build. Their base was recovered from the saved Mint EXE Release v4 source and adapted for the newer interface, including separate signed metadata selection, staging and bundled reports. The missing OJT desktop engine and PDF template came from the saved OJT 4.2 final source. Its public interface matched the new upload.
- The npm lockfile was regenerated after integrity and peer dependency errors in the supplied file. The source ZIP omits node_modules, previous output, brand duplicates and generated renderer assets. npm run build regenerates the worker assets and Bulk Mail from source.

## Controlled Windows release

The folder build is for testing. For an authorized signed installer use **Build-Update.cmd** on the designated Windows signing PC with the existing release key, matching publisher certificate and Supabase configuration. Verify that the version is newer than the latest published release. Stop if prompted to replace a configured signing identity unexpectedly. Select the resulting installer and matching .release.json in Release Manager. No update was published as part of this delivery.

Earlier release notes and limitations under docs/previous describe historical builds. Use the current START_HERE.md and TEST_REPORT.md for version 8.0.0.
