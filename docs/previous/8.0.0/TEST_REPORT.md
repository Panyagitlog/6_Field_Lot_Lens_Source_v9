# 6 Field Lot Lens 8.0.0 • Test report

## Scope and result

19 December 2026 • Linux x64 build host • Node 24.24.0 • Electron 38.8.6

The Windows x64 folder was assembled from the official Electron runtime and a fresh dependency installation. The runtime archive checksum was checked against the Electron package. The executable's product name and version were read back after branding. The desktop exercise loaded the packaged application archive (resources/app.asar) with Linux Electron. The Windows executable itself still needs testing on Windows.

| Check | Outcome |
| --- | --- |
| Clean npm ci, production build, Windows x64 folder packaging | Passed |
| Core unit and generated document tests | 51 passed |
| Authentication, release manager and update tests | 24 passed |
| OJT, CertiScan and integrated tools | 116 passed, 1 optional test skipped |
| Overall automated tests | 191 passed, 0 failed, 1 skipped |
| ESLint | Passed |
| OJT environment check | Tesseract 5.5.0, pdftoppm, pdftotext and original template found |

The skipped test requires an external set of CertiScan reference PDFs via CERTISCAN_SAMPLES. The separate legacy enrollment integration command also needs three private letters. They were unavailable and were excluded from the totals. This source package retains the supplied CertiScan parser test excerpts. Keep it internal.

## Desktop exercise

The test harness uses a temporary profile and generated records. It replaces remote login and portal responses, file dialogs and the single-instance lock for this test process only. All nine workspaces opened and returned to the dashboard.

| Application | Observation |
| --- | --- |
| Enrollment Lot Checker | Loaded a sample master and letter and returned one match. |
| Enrollment Data Extraction | Extracted all six fields and saved an Excel report. |
| Bulk Mail Distribution | Loaded enrollment letters, Jain certificates and stipend payslips under a simulated session. No message was sent. |
| Company-wise PDF Sorter | Previewed a company match, prepared a renamed copy and checked the output file. Separately, Ghostscript compressed two single-page test PDFs and both reopened with one page. |
| PDF Splitter | Opened and split a five-page document. A separate 100-page duplex test produced 50 ordered two-page files without modifying the source. |
| Experience Letter Generator | Generated a DOCX from the WILP template and converted it to a one-page PDF with LibreOffice. |
| On-the-Job Training | Generated and checked a sample merged document. One verified, zero pending review, zero failed. Saved an audit report. |
| Jain University CertiScan | Processed a digital PDF and a scanned sample. Confirmed the complete student name, registration number and course on the scan. Exported the report. |
| SIDH Checker | Simulated a batch search and verified one matched row and the result workbook. |

## Before staff deployment

1. Extract the complete Windows folder on a test PC. Use the organization's signing and review process where required. Verify HO access and Super Admin controls with the existing account mappings.
2. Confirm OJT readiness and test the locally installed Word or LibreOffice converter. Confirm Ghostscript discovery if using compression. Check real output formatting and OCR exceptions on approved test copies.
3. Confirm the SIDH layout and results with a permitted record. Verify the mail configuration using an authorized internal test recipient before enabling any bulk send.
4. Verify release metadata, signatures, update checks and installation in a controlled Windows environment. This build is unsigned. No live authentication, storage changes, messages, portal lookups, database migrations or release publication were performed.
5. Measure startup and batch time on the destination PC with the same input set used for the old version. Code changes include on-demand loading, reuse of OCR resources and background processing. No Windows speed benchmark is claimed.

## SHA-256 for this Windows folder

- 6 Field Lot Lens.exe — 1489003d0b2ad5a1d55cf6e868191f6262de435db013a300abe0031710b0d92b
- resources/app.asar — c7189eadd7949663e085803d44540409b8f56cadf4e48972a15fc3c35b985619
