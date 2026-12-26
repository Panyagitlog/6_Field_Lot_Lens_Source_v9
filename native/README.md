# C++ components for Lot Lens 8.1.1

The C++ source is built for freestanding wasm32. The two compiled payloads total 17,212 bytes before Base64 encoding. The Vite renderer and Electron workers use these local modules without installing an OS-specific extension. The desktop, workflow logic, cloud access checks and validation remain in their existing languages.

## Build or regenerate

For a normal build use the instructions in the root README. For a change to either C++ file, install Zig 0.14.1 on the build machine and make `zig` available on PATH. Alternatively set `ZIG` to the absolute path of that executable. Run the following from the project root.

```sh
npm run cpp:build
npm run test:all
npm run build
node tests/accelerate/browser.cjs
```

The browser test requires Playwright Chromium or the environment variable `LL_TEST_CHROME`. Keep both source files and generated `src/features/accelerate/*.wasm.js` files together. The generator embeds the source SHA-256 in the first line of the respective file. The generated payloads have no remote imports. The image engine imports math functions only.

## Data paths

| Work | Implementation | Compatibility |
|---|---|---|
| Scanned enrollment pages, extraction, sorter and CertiScan | `image.cpp` handles grayscale, contrast, deskew estimation, thresholding and certificate cleanup. The browser transfers the pixel array to a dedicated worker. | The original canvas stays available if a worker or input fails. Tesseract continues to identify characters. |
| OJT field checks | `batch-ocr.cjs` renders the field strip with Poppler. C++ packages the crops into lossless TIFF pages for at most two local Tesseract jobs per verification pass. | Independent embedded text comparisons are retained. A missing page separator or unsupported format triggers per-field processing. Uncertain fields receive a targeted retry. |
| Stipend import | `stream-xml.cjs` streams sheet data to `sheet.cpp`. Shared strings, styles, relationship data and the normalized review rows stay in memory within the import limits. | Complex inputs are re-read from the beginning. Oversized, malformed or macro-bearing payroll archives can be rejected. |
| Other XLSX tables | `table.js` uses SheetJS metadata and C++ cell parsing. | Complex workbooks, unsupported date formats and other formats use the regular reader. Non-payroll readers can still load a whole workbook. |
| Excel export | C++ writes escaped row XML in batches. ExcelJS or SheetJS handles the workbook structure, styles and compression. | The general report writer retains the library path for rich cells or unsupported features. Test the pinned ExcelJS adapters after any library upgrade. |

No OCR or workbook operation was introduced into the PDF Splitter. A single active sheet job is allowed through the desktop spreadsheet service. Closing the app terminates that job. Local processing does not send payroll records to a server. The existing mail module uses its hosted delivery service when a user initiates sending.

## Reproduce a comparison

Use separate extracted source trees with installed dependencies. Run `npm run bench:cpp -- /path/to/LotLens_8.1.0`. Set `LL_BENCH_TRIALS` to an odd integer to change the default of three runs per version and workbook size. The benchmark generates synthetic records and compares summaries, decoded input and output rows. The OJT comparison needs local Poppler, Tesseract and English language data. Without a reference directory the script compares the same revision using its compatibility setting.

For diagnosis, setting `LOTLENS_COMPAT=1` on the Node process selects the older spreadsheet and OJT paths. This switch does not turn off browser image preparation. Use a synthetic fixture when reporting a problem. Do not share real payroll registers or authentication settings.
