// Excel report builder (ExcelJS). Builds the workbook in memory so it can be
// unit-tested by reading it back; the caller decides where to write it.

import path from "node:path";
import ExcelJS from "exceljs";
import { SOURCE, STATUS } from "../../shared/constants.mjs";
import { deriveBatch, pipelineStage, summarize } from "../../shared/validation.mjs";

/**
 * Guard against spreadsheet formula injection: text that a spreadsheet could
 * interpret as a formula gets a leading apostrophe. ExcelJS also stores JS
 * strings as plain strings (never formulas), so this is defence in depth for
 * when the data is later copied or exported to CSV.
 */
export function safeCell(value) {
  if (value === null || value === undefined) return null; // blank cell, never a placeholder
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const text = String(value);
  if (text === "") return null;
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

const STATUS_LABEL = {
  [STATUS.VERIFIED]: "VERIFIED",
  [STATUS.REVIEW_REQUIRED]: "REVIEW REQUIRED",
  [STATUS.FAILED]: "FAILED",
  [STATUS.DISCOVERED]: "NOT PROCESSED",
};

const SOURCE_LABEL = {
  [SOURCE.PDF_TEXT]: "Embedded PDF text",
  [SOURCE.OCR]: "OCR",
  [SOURCE.FILENAME]: "Filename candidate (unverified)",
  [SOURCE.MANUAL]: "Manual edit",
};

const METHOD_LABEL = { PDF_TEXT: "Embedded PDF text", OCR: "OCR", "PDF_TEXT+OCR": "Embedded text + OCR" };

/** One flat row per record (everything the sheets need). */
export function buildRows(records, derived = deriveBatch(records)) {
  return records.map((record, index) => {
    const verdict = derived.get(record.id);
    const f = record.fields ?? {};
    const rel = record.relativePath ?? "";
    const folder = path.dirname(rel.replace(/\\/g, "/"));
    return {
      serial: index + 1,
      originalName: record.originalName ?? "",
      relativePath: rel,
      folder: folder === "." ? "" : folder,
      studentName: f.studentName?.value ?? "",
      nameSource: SOURCE_LABEL[f.studentName?.source] ?? "",
      registerNumber: f.registerNumber?.value ?? "",
      registerSource: SOURCE_LABEL[f.registerNumber?.source] ?? "",
      courseName: f.courseName?.value ?? "",
      courseSource: SOURCE_LABEL[f.courseName?.source] ?? "",
      method: METHOD_LABEL[record.textMethod] ?? "",
      ocrConfidence: Number.isFinite(record.ocrConfidence) ? Math.round(record.ocrConfidence * 10) / 10 : null,
      stage: pipelineStage(record, verdict.status),
      status: STATUS_LABEL[verdict.status],
      remarks: verdict.status === STATUS.REVIEW_REQUIRED ? verdict.reasons.join(" ") : verdict.status === STATUS.VERIFIED && record.reviewed ? "Confirmed by operator." : "",
      errorDetails: record.error ? `${record.error.code ? `[${record.error.code}] ` : ""}${record.error.message ?? ""}` : "",
      rawStatus: verdict.status,
    };
  });
}

const COLUMNS = [
  { header: "Sr. No.", key: "serial", width: 8 },
  { header: "Original Filename", key: "originalName", width: 38 },
  { header: "Relative Path", key: "relativePath", width: 46 },
  { header: "Relative Folder", key: "folder", width: 30 },
  { header: "Student Name", key: "studentName", width: 32 },
  { header: "Name Source", key: "nameSource", width: 26 },
  { header: "Register Number", key: "registerNumber", width: 20 },
  { header: "Register Source", key: "registerSource", width: 22 },
  { header: "Course Name", key: "courseName", width: 56 },
  { header: "Course Source", key: "courseSource", width: 22 },
  { header: "Extraction Method", key: "method", width: 22 },
  { header: "OCR Confidence (%)", key: "ocrConfidence", width: 14 },
  { header: "Pipeline Stage", key: "stage", width: 18 },
  { header: "Validation Status", key: "status", width: 18 },
  { header: "Remarks", key: "remarks", width: 60 },
  { header: "Error Details", key: "errorDetails", width: 50 },
];

const FILLS = {
  VERIFIED: "FFEAF8EF",
  "REVIEW REQUIRED": "FFFFF7E6",
  FAILED: "FFFFF0EE",
  "NOT PROCESSED": "FFF1F3F7",
};

function styleHeader(sheet, lastColumn) {
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  const header = sheet.getRow(1);
  header.height = 26;
  header.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, name: "Arial", size: 10 };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF172033" } };
    cell.alignment = { vertical: "middle", wrapText: true };
  });
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: lastColumn } };
}

function addRecordSheet(workbook, name, rows) {
  const sheet = workbook.addWorksheet(name);
  sheet.columns = COLUMNS.map(({ header, key, width }) => ({ header, key, width }));
  rows.forEach((row, i) => {
    const added = sheet.addRow(
      Object.fromEntries(COLUMNS.map(({ key }) => [key, key === "serial" ? row.serial : safeCell(row[key])])),
    );
    added.alignment = { vertical: "top", wrapText: true };
    const statusCell = added.getCell("status");
    if (FILLS[row.status]) statusCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: FILLS[row.status] } };
    if (i === 0) added.height = undefined;
  });
  styleHeader(sheet, COLUMNS.length);
  return sheet;
}

/**
 * Build the workbook.
 * @param {object[]} records
 * @param {{inputPath?:string, outputPath?:string, now?:Date}} [meta]
 */
export function buildWorkbook(records, meta = {}) {
  const derived = deriveBatch(records);
  const rows = buildRows(records, derived);
  const counts = summarize(records, derived);
  const now = meta.now ?? new Date();

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "CertiScan Desktop";
  workbook.created = now;
  workbook.subject = "Certificate extraction report";

  // Summary
  const summary = workbook.addWorksheet("Summary");
  summary.columns = [
    { header: "Metric", key: "metric", width: 38 },
    { header: "Value", key: "value", width: 60 },
  ];
  const byMethod = (m) => records.filter((r) => r.textMethod === m).length;
  const summaryRows = [
    ["Report generated", now.toISOString()],
    ["Input folder", meta.inputPath ?? ""],
    ["Total PDFs", counts.total],
    ["Processed", counts.processed],
    ["Not yet processed", counts.pending],
    ["Verified", counts.verified],
    ["Review required", counts.reviewRequired],
    ["Failed", counts.failed],
    ["Read from embedded PDF text", byMethod("PDF_TEXT")],
    ["Read with OCR", byMethod("OCR") + byMethod("PDF_TEXT+OCR")],
    ["Records with manual edits", records.filter((r) => Object.values(r.fields ?? {}).some((f) => f?.source === SOURCE.MANUAL)).length],
    ["Names taken from filename only", records.filter((r) => r.fields?.studentName?.source === SOURCE.FILENAME).length],
    ["Note", "VERIFIED means all three fields passed validation with sufficient evidence. OCR success alone does not verify a record."],
  ];
  summaryRows.forEach(([metric, value]) => summary.addRow({ metric, value: typeof value === "number" ? value : safeCell(value) }));
  styleHeader(summary, 2);
  summary.autoFilter = undefined;
  summary.getColumn("value").alignment = { horizontal: "left", wrapText: true, vertical: "top" };

  addRecordSheet(workbook, "All Records", rows);
  addRecordSheet(workbook, "Verified Records", rows.filter((r) => r.rawStatus === STATUS.VERIFIED));
  addRecordSheet(workbook, "Review Required", rows.filter((r) => r.rawStatus === STATUS.REVIEW_REQUIRED));
  if (counts.failed > 0) addRecordSheet(workbook, "Failed Records", rows.filter((r) => r.rawStatus === STATUS.FAILED));

  return workbook;
}

/* ------------------------------------------------------------------ */
/* "Combined Clean Report": one sheet, verified records only            */
/* ------------------------------------------------------------------ */

/** Folder a record belongs to: its parent folder, or the input folder's own name for top-level files. */
export function folderNameOf(record, inputName = "") {
  const parts = String(record.relativePath ?? "").split(/[\\/]/).filter(Boolean);
  return parts.length > 1 ? parts[parts.length - 2] : inputName;
}

const CLEAN_COLUMNS = [
  { header: "Sr. No.", key: "serial", width: 10 },
  { header: "Folder Name", key: "folder", width: 43 },
  { header: "Student Name", key: "studentName", width: 32 },
  { header: "Register Number", key: "registerNumber", width: 20 },
  { header: "Course Name", key: "courseName", width: 48 },
  { header: "PDF File Name", key: "originalName", width: 34 },
];

/**
 * Clean report in the house layout (sheet "Combined Report"). Only VERIFIED
 * records are listed, so every row is safe to use as-is; the caller is told how
 * many were left out.
 * @returns {{workbook: ExcelJS.Workbook, included: number, excluded: number}}
 */
export function buildCleanWorkbook(records, meta = {}) {
  const derived = deriveBatch(records);
  const verified = records.filter((r) => derived.get(r.id).status === STATUS.VERIFIED);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "CertiScan Desktop";
  workbook.created = meta.now ?? new Date();
  const sheet = workbook.addWorksheet("Combined Report");
  sheet.columns = CLEAN_COLUMNS.map(({ header, key, width }) => ({ header, key, width }));

  const header = sheet.getRow(1);
  header.height = 30;
  header.eachCell((cell) => {
    cell.font = { name: "Aptos", size: 11, bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF172033" } };
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    cell.border = { bottom: { style: "medium", color: { argb: "FFF37B35" } } };
  });

  verified.forEach((record, index) => {
    const f = record.fields;
    const row = sheet.addRow({
      serial: index + 1,
      folder: safeCell(folderNameOf(record, meta.inputName)),
      studentName: safeCell(f.studentName.value),
      registerNumber: safeCell(f.registerNumber.value),
      courseName: safeCell(f.courseName.value),
      originalName: safeCell(record.originalName),
    });
    row.eachCell({ includeEmpty: true }, (cell, col) => {
      cell.font = { name: "Aptos", size: 10, color: { argb: "FF252B35" } };
      cell.alignment = { vertical: "top", wrapText: col !== 1, horizontal: col === 1 ? "center" : undefined };
      cell.border = { bottom: { style: "thin", color: { argb: "FFD9DEE7" } } };
      if (row.number % 2 === 0) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF4F5F7" } };
    });
  });

  sheet.views = [{ state: "frozen", ySplit: 1 }];
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: CLEAN_COLUMNS.length } };
  return { workbook, included: verified.length, excluded: records.length - verified.length };
}
