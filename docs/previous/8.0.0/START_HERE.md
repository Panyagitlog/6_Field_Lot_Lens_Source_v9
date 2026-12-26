# 6 Field Lot Lens 8.0.0

**DMC Finishing School Pvt. Ltd. • Internal Windows x64 test build**

## Start the application

1. Use **Extract All** to unpack the Windows ZIP into a fresh folder on a local drive. Keep the EXE, DLLs, locales and resources together.
2. Close any running version of Lot Lens. Open **6 Field Lot Lens.exe** from the extracted folder. This is an unsigned test build. If company policy requires a trusted publisher, use your signed build process before installing on staff computers.
3. Sign in with an existing Lot Lens account. Search by name or press Ctrl+K. Use **Applications** to return to the dashboard after finishing a batch.
4. Start with copies of sample documents and a separate output folder. Review the report and any flagged rows before distributing documents.

This package contains the Electron runtime. Running the Windows folder does not require npm, Python, a virtual environment or the original standalone EXEs. The source ZIP has separate build instructions in README.md.

## Which dependencies are needed?

| Workflow | What to prepare |
| --- | --- |
| Enrollment Lot Checker | Excel or CSV master and PDF letters. English OCR is bundled. |
| Enrollment Data Extraction | Searchable or scanned letters. The extracted workbook may contain full identifiers. Store it in an authorized folder. |
| Bulk Mail Distribution | Existing Supabase session, mail operator permissions, storage and sending services. Sending a batch is a real external action. |
| Company-wise PDF Sorter | Excel enrollment and company columns. Put the enrollment code at the beginning of each PDF filename, followed by an optional underscore and name. Ghostscript is needed only if compression is enabled. |
| PDF Splitter | Choose one or more PDFs. Use **2 pages per file** for duplex scans. One oversized page cannot be split by size, so the app flags it. |
| Jain University CertiScan | Separate input and output folders. Keep the second OCR pass on for scans. Review the results before exporting copies. |
| On-the-Job Training | Use the Excel template in the app. Tesseract with English data and Poppler are required for full OCR checks. Use the optional **Setup-OJT-OCR.cmd** if they are missing. |
| Experience Letter Generator | The original WILP DOCX template is included. Install desktop Microsoft Word or LibreOffice for PDF conversion. A DOCX can still be produced without either. |
| SIDH Checker | An authorized SIDH portal account and an Excel file with name and mobile number. Open the portal, sign in, select Batch Details and show the mobile search control. Only start a check for authorized records. |

The optional OCR setup uses Windows Package Manager, may require installation permissions and adds the discovered tool directories to the current user's PATH. Close the app before setup, then reopen it and check **OJT → OCR readiness**. If PowerShell scripts are restricted, ask IT to install Tesseract and Poppler. Ghostscript can be installed separately in its standard Windows location or on PATH.

## Output and review

- The sorter previews filenames before creating copies. A conflicting Excel assignment goes to unmatched review. A PDF identity conflict detected during renaming goes to review. Existing filenames are skipped or numbered according to the selected option.
- OJT replaces page 1 and retains the handwritten pages. Signature or seal indicators only show likely marks. Keep manual review files separate from cleared records.
- SIDH uses the original 85% name similarity threshold. Uncertain results are errors for review. Its progress CSV contains row numbers, statuses and candidate IDs. The final workbook includes names and mobile numbers. Closing the portal clears its temporary browser session.
- Company labels can be added, edited and removed locally. The WILP letter preview shows the text. The saved document uses the original letterhead and layout.
- Save CertiScan reports before leaving the workspace. Always check codes, names and dates against the originals.

No live mail, SIDH lookup, Supabase migration or release publication was performed during integration.
