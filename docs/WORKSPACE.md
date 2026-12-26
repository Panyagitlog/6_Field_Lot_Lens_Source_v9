# Enterprise workspace: status of this source build

Internal application IDs, sign-in, roles, release signing and the ten original engines are unchanged. The package version is still 8.2.2. Choose the next version when you prepare a release.

## Interface

| Part | Where |
|---|---|
| Colours, display type, artwork and motion | `src/workspace/workspace.css`, last section |
| Theme tokens | `src/studio/tokens.css` |
| Application icons and illustrations (PNG) | `public/art`, drawn by `scripts/make-art.mjs`. Run `npm run make:art` after editing it |
| Display typeface | `public/fonts/display.woff2`, Bricolage Grotesque, SIL Open Font License in the same folder |
| Shell, Home and search | `src/App.jsx`, `src/workspace/Home.jsx`, `src/components/AppFinder.jsx` |

The 16 applications are one list without categories, on Home and in the Applications menu. Administration stays separate and is visible to Super Admin only. Icon colours are decoration.

Results are saved in Documents\Lot Lens Output until another folder is chosen. If the NAS is not connected, applications keep working with local files, and access to the NAS stays closed until it answers.

If the internet connection drops, open work stays on screen while the app reconnects. Protected actions wait until the server confirms the account again. Motion stops when Windows or Settings asks for reduced motion.

## Feature status

"Tested" means an automated test passed on Linux. The engines were also run in the packaged application on Wine. Nothing in this table has been tested on a Windows PC or against the real NAS.

DataHub Connect has its own documents in `docs/connect`: `STATUS.md`, `EMPLOYEE_GUIDE.md`, `ADMIN_AND_NAS_GUIDE.md` and `ARCHITECTURE_AND_SECURITY.md`.

| Application | Status | Tests | Limits |
|---|---|---|---|
| Enrollment Verify, Enrollment Extract, Document Classifier, PDF Split, Letter Studio, Payroll Studio, Certificate Verify, OJT Studio | Original engines, new appearance | Original suites plus opening each one in the desktop | Certificate Verify and OJT Studio record only that they were opened in the audit log |
| Mail Studio | Original workflow, new appearance | Opens in the desktop. No real mail was sent | Needs your Supabase project. Only opening is recorded in the audit log |
| SIDH Checker | Light visual changes only | Simulated portal | The live portal was not used |
| Precision Compress | Complete | Engine, desktop and packaged tests | A target size is not possible for every file. Signed PDFs are skipped. Audio and video need FFmpeg |
| Document Studio | Complete for the tools it lists | Engine, desktop and packaged tests | Office conversion needs LibreOffice. No editing of existing PDF text, PDF/A, AI summaries, translation, AI background removal or remote signature requests |
| DataHub | Browse, search, duplicates, overview, organise by copy, Recovery Center | Sandbox NAS, with originals compared by SHA-256 and modified time | One scan at a time. The access policy is stored on each PC, so Windows and NAS permissions must still restrict USER 1. No handoff to OJT Studio or Mail Studio |
| Release Management, User Management, Device Management | Original functions in the new shell | Opening and role checks | Live administration needs your Supabase project |
| Master Sync Studio (DataHub Connect → Excel Sync) | New. Engine, service and screens built; see `docs/sync/README.md` | `npm run test:sync` (53 tests, synthetic workbooks, Windows). Not yet opened in the desktop by an employee | Only Aadhaar columns are encrypted at rest. NAS shares and more than 100 workbooks × 500 rows not measured |
| Audit Logs | Complete | Desktop tests | Records of all computers are collected only if the shared audit copy is turned on, on each computer |

## Not done

- Only an unsigned test installer has been built. It is not a release.
- No acceptance run on Windows, the production NAS, live SIDH, live mail or a real printer.
- No independent backup target has been tested. Do not treat Recovery Center as disaster recovery.
- No separate security audit or performance report has been written for the new workspace.

## Checks

```sh
npm run test:all
npm run test:workspace
npm run test:engines
npm run test:desktop
```

`npm run test:engines -- <path to the packaged executable>` runs the same engine tests inside a packaged application. OCR must be tested this way, because Electron behaves differently from Node.

WhatsApp Scheduler has its own guide: `docs/whatsapp/GUIDE.md`.

AI Legal Agent has its own guide: `docs/legal/GUIDE.md`.
