# 6 Field Lot Lens 8.2.0

DMC Finishing School Pvt. Ltd. • Desktop interface handoff • 21 December 2026

This evaluation build keeps ten tools in the existing Electron window. The redesign concentrates on the shell, sign-in, enrollment workflows and payroll. The C++17 WebAssembly image and worksheet processing introduced in 8.1.1 is unchanged.

## Before and after

| Area | Previous experience | New experience |
| --- | --- | --- |
| Navigation | Card catalogue, nested enrollment headers and separate account controls | One profile in the top bar, application and command search, quick access, a favourite list, recent tools and a payroll shortcut |
| Appearance | Orange shell, different palettes inside older workspaces | Obsidian and light themes, glass on overlays, cyan actions, emerald status, indigo category icons, the original DMCFS orange mark |
| Payroll | Edit individual cells and submit form changes | A searchable row editor, field undo, masked before and after comparison, unsaved edit guard and retry without losing the draft |
| Processing | Completion counts and linear progress | A live SVG chart, keyboard inspection, elapsed time, per-session activity, remaining-row details and guarded retry |
| Small windows | Fixed sidebar and wide tables | Navigation drawer, compact records and a two-line totals panel. Documents have bounded lists for faster scrolling |
| Recovery | Some operations required restarting the workflow | Contextual retries for opening payroll, selecting a file, reading a row, saving, previewing, reading the printer list and document tool actions |

## How to operate

Use Ctrl+K or Cmd+K for tools and commands. Press Esc to close a panel. Ctrl+backslash toggles navigation. Ctrl+F selects the search box in review. In the A4 preview, use the up and down arrows to move through records. Ctrl+P opens the print setup when records are ready. Settings includes a switch to reduce motion. The shell also honors the operating system preference.

Select the pencil for a full change review. Enter saves an inline edit and Esc discards it. Leaving an inline field also saves it. The full editor keeps the patch in memory until approval. Saving sends only changed fields to the existing validation service. PAN and Aadhaar stay masked in comparisons. Output files can contain full identifiers and belong in restricted storage.

The live chart plots the worker's reported rows per second, not estimated values. It retains up to 120 samples in memory. Use the pointer, Left, Right, Home and End to inspect samples. Pause, Resume and Cancel control the job. Replay runs at 2, 4 or 8 recorded samples per second and changes only chart playback. There is no new processing rate argument in IPC. A single-sample job has no replay. Restarting an interrupted combined PDF rebuilds the unsaved file. Check the printer queue and previously written files before another submission.

Activity retains at most 24 recent events for the signed-in workspace. It copies bounded counts, tool names and timestamps. Names of trainees, raw progress messages, identifiers, local paths and workbook cells stay out of the activity feed. The existing persistent job history remains separate.

## Where the implementation lives

| Source | Changes |
| --- | --- |
| `src/studio/tokens.css`, `tailwind.config.cjs` | Semantic theme variables and Tailwind aliases, font stacks, radii and easing. Legacy orange tokens remain for compatibility. |
| `src/studio/workspace.css`, `surfaces.css`, `responsive.css` | Navigation, grid, glass overlays, shared controls, payroll, reduced motion and responsive breakpoints |
| `src/studio/Studio.jsx`, `LedgerArt.jsx` | Drawers, session activity, empty states, render boundary, embedded keyboard handling and inline vector illustration |
| `src/studio/Throughput.jsx`, `Corrections.jsx` | Interactive SVG, replay and the correction inspector |
| `src/main.jsx`, `src/App.jsx`, `src/auth/AuthGate.jsx`, `src/components/AppFinder.jsx` | Shared appearance, workspace layout, account placement, search and sign-in presentation |
| `src/modules/Applications.jsx`, `src/modules/Tools.jsx` | Catalogue, guided workflow and safe retries for file pickers, previews and guarded writes |
| `src/Checker.jsx`, `src/pages/ExtractionPage.jsx` | Header integration, tabs, queue activity, masked Aadhaar display and virtualized files and results |
| `src/payroll/Import.jsx`, `Review.jsx`, `Export.jsx`, `Payslips.jsx` | Import guidance, sticky filters, busy states, scoped reviews and confirmation dialogs |
| `modules/certi/src/suite.css`, `public/ojt/style.css`, `web-apps/bulk-mail-distribution/src/dark-mode.css` | Local embedded styling, focus and motion. The hosted SIDH page is outside the suite theme. |
| `electron/main.cjs`, `electron/validators.cjs` | Native launch colours, desktop minimum of 820 × 600 and first-run appearance. Existing IPC message shapes are unchanged. |
| `web-apps/bulk-mail-distribution/vite.config.js` | Isolates cleanup to the generated mail output folder to avoid accumulating older script and stylesheet copies. |
| `package.json`, `package-lock.json`, `scripts/install-appimage.sh` | Version 8.2.0. No new runtime dependencies. |

### Core theme values

| Token | Dark | Light |
| --- | --- | --- |
| Canvas | #070B14 | #F5F8FC |
| Sidebar | #0A101C | #FBFDFF |
| Panel | #101725 | #FFFFFF |
| Raised surface | #192337 | #EDF2F9 |
| Border | #253146 | #DCE4EF |
| Text | #F2F6FF | #111C32 |
| Secondary | #A1B0C7 | #4E607A |
| Accent | #5BE4F9 | #006B86 |
| Primary button | #55E2F8 | #006D88 |
| Button text | #06212C | #FFFFFF |
| Success | #54E1B3 | #087657 |
| Warning | #FFC17C | #914E03 |
| Error | #FF91A4 | #B42545 |
| Information | #95B6FF | #295AB6 |

Inter and Segoe UI are the primary faces. JetBrains Mono and tabular figures keep codes and measurements aligned. The spring easing is cubic-bezier(.2,.9,.23,1.07). The control radius is 9 px and the card radius is 15 px.

## Contracts and boundaries

The release service, Supabase client and queries, schema, auth callbacks, role checks, signing validation, preload, payroll rules, PDF renderer, C++ source and worker protocols were retained. The enrollment account controls use React portals to move their existing sign-out handlers into the shared header. There was no production login, email submission, storage upload, Supabase migration or user rollout.

Controls are scoped to what each module supports. Live job controls and graph replay are available in payroll. The enrollment checker keeps its existing pause and retry flow. Other embedded tools retain their own task-specific progress and review screens. Universal five-state coverage has not been demonstrated for every dialog, hosted page or administrative view.

## Verification

The production build, ESLint and the strict desktop TypeScript check passed. The renderer is predominantly JSX and was exercised through production builds and interaction tests. The TypeScript project covers the Electron entries. The test suite passed 228 tests and skipped one real-document CertiScan check because its reference PDFs were unavailable. Keyboard chart interaction and palette contrast were checked separately.

| Check | Evidence on the Linux test host |
| --- | --- |
| Cold process to test dashboard | 1,253 ms for the source run and 904 ms for a packaged app archive run. Both include simulated authentication. These single runs are not comparative benchmarks. |
| 10,000 synthetic records | 2,641 ms from Browse through review, 17 mounted payroll rows, 20 ms for a search by code |
| Edit and scroll | 39 ms from Enter to a visible change in the additional keyboard test. Editing a scrolled row retained the scroll position. |
| Event loop | 50 ms probe interval, 52 ms at the 95th percentile, 231 ms largest gap including automated screen capture. No claim of sustained 60 fps. |
| Combined export | 11,247 ms in the worker completion report. Reopened 10,000 pages and checked the first and last codes. The walkthrough was a separate recorded run. |
| Print | Two simulated printed pages were captured and checked. No physical printer was used. |
| Other large lists | The extraction picker mounted ten initial items from 10,000 synthetic filenames and scrolled to the last item. This measures the UI list, not OCR of 10,000 PDFs. |
| Interaction | Keyboard search, list and grid switching, no results, empty favourites, reduced motion, drawer dismissal, failed save and retry, printer retry, pause, resume, cancel, remaining-row retry, chart scrub and replay, clear confirmation |
| Layout | Dashboard at 1280, 1366, 1480 and 1920 px. Narrow checks at 390 × 844 in Chromium covered launch, import, navigation and review. This is a desktop application. |
| Contrast | 46 foreground and background pairs per theme, minimum 6.12 to 1 in dark and 4.91 to 1 in light. This checks solid token pairs. Composited surfaces, images and assistive technology need separate review. |
| Packaging | Extracted DEB and AppImage archives matched the Linux build. The Windows NSIS archive passed its 126-file integrity check. Extracted executable and application archive matched the Windows build. The packaged worker read the 10,000-row fixture. |

The source and Windows application archive were exercised using headless Linux Electron. All ten modules opened and returned to the dashboard. The first packaged run timed out at the OJT step during concurrent recording. The test previously clicked after a fixed delay. It now waits for the workbook to enable Start and for the destination to match. The unchanged packaged application subsequently completed generation, verification and audit export. No application timeout was increased.

### Final package recheck

The rebuilt Windows application archive passed the ten-tool navigation test in headless Linux Electron. During concurrent packaging the CertiScan check had tested for the workbook after 600 ms. The file arrived later. The check now waits up to 15 seconds for a parseable workbook and verifies it contains data rows. This change affects the test only. The offline SIDH test page still emits the content security warning described below.

The rebuilt Linux worker read the 10,000-row synthetic workbook in 1.187 seconds, wrote the combined PDF in 14.393 seconds and exported the register in 0.903 seconds in one run. Its process reported a high-water RSS of 269 MiB at PDF completion. The PDF was opened separately to verify all 10,000 pages and the first and last trainee codes. These figures exclude the desktop UI and do not predict memory use on an office laptop.

### Build reproducibility

The old build copied its previous Bulk Mail snapshot back into the output. A clean-source comparison exposed eleven unused assets consuming 3,567,010 bytes before packaging. The mail build now empties only its own generated output directory. Two consecutive production builds produced the same 251 files with identical content hashes across dist and out. Each retained file matched the previous build. The evaluation packages were rebuilt without the stale files. The desktop timing measurements above are from the first evaluation build.

### Repeatable checks

Restore the private configuration described in README.md and install the pinned dependencies. The renderer checks use a Playwright Chromium executable. Set LL_TEST_CHROME if the browser is installed at a custom path.

```sh
npm run build
npm run lint
npm run test:all
node tests/desktop/contrast.cjs
npm run payroll:fixtures -- test-output
node tests/payroll/renderer.cjs test-output --routes
node tests/payroll/renderer.cjs test-output --interactions
node tests/payroll/renderer.cjs test-output --studio
node tests/payroll/renderer.cjs test-output
npm run test:desktop
```

Use synthetic files in an empty test folder. The offline harness supplies a test user, mocked devices and sample documents. The payroll worker processes actual workbooks and writes local PDFs.

### Before distributing to staff

- Sign the Windows release on the authorised release machine. Test an upgrade from the currently deployed version in a separate environment. Keep the production release bucket unchanged until approval.
- Install and uninstall on actual Windows and Linux desktops. Check the intended 8 GB office laptop, graphics acceleration, high DPI and keyboard-only access. This revision has no new full-desktop peak RAM measurement.
- Verify real SuperAdmin and HO access, the live SIDH portal, mail permissions and physical printing with an approved test account. The SIDH offline fixture emitted an Electron content security warning for the test page. Recheck the live page separately. The suite CSP and permission handlers were unchanged.
- Supply the reference PDFs for CertiScan. Recheck glass overlays and older embedded tools with real long labels and local monitor settings. Bulk Mail remains separately loaded and produces a Vite chunk size warning.
- Preserve the private environment configuration outside this archive. The original template, previous build history, security review and earlier processing benchmarks are documented in TEST_REPORT.md.
