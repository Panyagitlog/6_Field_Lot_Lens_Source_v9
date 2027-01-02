# Installing and using DMCFS - iGrow 9.9.10

These x64 builds are for evaluation. Use an authorised test computer and synthetic inputs first. Keep a backup of your current setup. Installing this revision reuses the existing 6 Field Lot Lens settings. Windows SmartScreen may still warn about a new or unrecognized app; changing its name does not remove that warning. Only a genuine, trusted publisher certificate and established app reputation can improve SmartScreen trust. The Windows archive contains SHA-256 checks for local integrity verification. The source package has separate [build instructions](README.md).

## SIDH Checker

Choose **SIDH Checker → Open portal → Focus mode**. Sign in to SIDH and open **Batch Details**. Press **Esc** to return to the file panel. On a narrow screen select **Show files** to reach the workbook and output controls. Choose **Auto-fit** after manual zooming.

If the site fails to load, use **Retry portal**. The external browser opens a separate session for checking site availability. Run candidate checks in the embedded session. Read [SIDH_FIX.md](SIDH_FIX.md) before your first live test.

## Exam Tracker

Choose **Exam Tracker** from Home or with Ctrl+K. It opens DMCFS Exam Tracker in its own window, with WhatsApp Web beside the exam dashboard. Import the result sheets once, create the exam from its Excel list, then add screenshots (ZIP, folder, live folder or WhatsApp downloads from a selected group). Screenshots are read on this computer without internet access.

The WhatsApp sign-in of Exam Tracker is separate from the WhatsApp Scheduler. Closing the window stops reading and the live folder; unread screenshots are read at the next opening. Signing out of Lot Lens closes it. Data is kept in the `exam-tracker` folder of the Lot Lens data folder, shown under About in Exam Tracker settings. To move data from the separate DMCFS Exam Tracker app, make a backup there and choose **Restore** here. Lists, screenshots and backups contain student names and phone numbers. Keep them private.

## Using the new interface

- Press Ctrl+K or Cmd+K to open an app, switch appearance or inspect session activity. Esc closes the current panel. Settings includes a reduced motion option.
- Open **Payroll Studio** from Home. In review, click the pencil to find fields, compare values and save corrections. A failed save leaves your draft in the editor for retry. Inline edits save on Enter or when focus leaves the field. Press Esc to discard an inline edit.
- Confirm the count before printing or writing PDFs. During an output job, inspect the graph with the mouse or arrow keys. After completion, replay controls affect only the graph. They never submit the job again.
- Check the destination or printer queue before retrying. Interrupted combined files may need to be rebuilt. The activity panel clears at sign-out. Use **Job history** in payroll for the saved job list.

## What to expect

The C++ image and Excel components are already included in the app. The source ZIP contains editable code and build instructions. Windows users can install the application from the Windows ZIP without installing Node, Zig or a development environment.

For the first check, try the **Examples** folder in the Windows ZIP. If building from source, run `npm run payroll:fixtures -- test-output` after installing the dependencies. The sample files contain synthetic records.

## Windows 10 and 11

Extract the Windows ZIP. Run `Enrolment-Letter-Verifier-Setup-9.9.10.exe` and choose the installation folder. The installer retains its established filename to stay compatible with release verification. Launch **DMCFS - iGrow** from the desktop or Start menu. SmartScreen warnings are controlled by Windows; do not disable or bypass them. Uninstall from Installed apps. User settings and exported files remain intact.

## Ubuntu and Debian

From the folder containing the DEB, run the following commands.

```sh
sudo apt install ./LotLens-9.9.10-amd64.deb
lotlens
```

The launcher appears under Office. Remove it with `sudo apt remove lotlens`. The DEB is the preferred option on a managed desktop.

For portable use, keep the AppImage in a trusted location and make it executable.

```sh
chmod +x LotLens-8.2.1-x86_64.AppImage
./LotLens-8.2.1-x86_64.AppImage
```

The AppImage includes its desktop entry and icon. AppImage integration depends on the desktop environment. The source includes an optional per-user launcher helper. From the source root, run `sh scripts/install-appimage.sh /absolute/path/to/LotLens-8.2.1-x86_64.AppImage`. The helper prints the installed paths. The AppImage needs compatible FUSE support and a permitted Chromium sandbox. Use the DEB if the desktop restricts portable applications. Do not disable the sandbox.

OJT recheck needs local Poppler and Tesseract. Optional PDF compression uses Ghostscript. Experience Letter PDF conversion needs Word on Windows or LibreOffice. On Debian-based systems a typical setup uses `sudo apt install poppler-utils tesseract-ocr tesseract-ocr-eng ghostscript libreoffice-writer`. Payroll generation runs independently of those tools.

## First payroll run

1. Sign in using an active Lot Lens account. The desktop uses the existing RTHC Supabase project and access rules. Payroll generation runs locally. The sign-in and access refresh need network access.
2. Open **Stipend Payslip Generator** from Home or with Ctrl+K. Try `Stipend_Test_10000.xlsx`. For production input use `Stipend_Template.xlsx`. Keep the two header rows and enter the first trainee on row 3 of **Payslip Data**.
3. Browse or drop one or more XLSX, XLS or CSV files. Select one sheet per file, then check the column assignments. Append another import to merge datasets. Import up to 10,000 records in total. Save identifiers as text. Leave an unused component name and both amounts empty. Enter a numeric zero for a genuine zero payment.
4. Check the duplicate and error counts. All rows sharing the issuer, trainee code and period are held for review. Correct the data in place or download the error report. Search with Ctrl+F. Click a name for the statement. Use ↑ and ↓ for the previous and next trainee, or use the on-screen controls.
5. The first sample has code **000001**. Its earned stipend components total **₹23,538**, deductions total **₹500** and net pay is **₹23,038**. Payable amounts are shown separately. The app performs no attendance-based proration or automatic deductions.
6. **Combined Excel** writes the full register with status and issues. Only valid rows receive computed totals. The **Print & export** screen supports one trainee, selected rows, a range, a batch or all valid records. The company grouping uses Client Name. Ranges follow the order of imported rows.
7. Test a single A4 portrait page before submitting a large print job. Confirm device, paper and copies. The default 250-record grouping gives 40 batches for 10,000 rows. Each batch is sent to the print service in groups of 50 pages or fewer. A spooler acceptance is not a physical delivery guarantee.
8. Review completion counts. **Pause**, **Resume**, **Cancel** and **Retry remaining** operate at safe processing boundaries. For recovery, load the same records, corrections and logo files in the same order and open Job history. A partially written combined PDF or ZIP has to be regenerated as one file. Check existing output and the printer queue before retrying after a crash.

## Privacy

Keep registers, error workbooks, statements and ZIP files in a restricted local folder. They can contain the full IDs entered in Excel. These files and printer queues are not encrypted by the app. The review preview masks PAN and Aadhaar. A company logo cell takes a registered filename. Select the PNG or JPEG through **Add logo** first. Leaving it blank uses the original DMCFS statement logo. No remote image is fetched.

## Interface

Choose the grid or list control above the launcher. Stars and recent tools persist per account. Ctrl+K searches across the applications, Ctrl+backslash toggles the sidebar and Ctrl+P prepares payroll printing. Esc dismisses dialogs. Settings includes theme and reduced motion preferences. Linux software updates are manual. Installed Windows HO clients can check for a newer approved signed version from the dashboard. The existing publisher and release checks still apply. The unsigned evaluation package cannot be used as a signed production release.
