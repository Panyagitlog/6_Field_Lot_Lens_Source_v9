import test from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { buildWorkbook, safeCell } from "../electron/lib/excelReport.mjs";
import { field, record } from "./helpers.mjs";

async function roundTrip(records) {
  const wb = buildWorkbook(records, { inputPath: "/in", now: new Date("2026-10-24T00:00:00Z") });
  const buf = await wb.xlsx.writeBuffer();
  const back = new ExcelJS.Workbook();
  await back.xlsx.load(buf);
  return back;
}
const rowsOf = (ws) => {
  const header = ws.getRow(1).values.slice(1);
  return ws.getSheetValues().slice(2).filter(Boolean).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i + 1] ?? null])));
};

function sample() {
  const ok = record({ id: "b1/KIRAN_PARDESHI_24JCSV.pdf" });
  const review = record({ id: "b1/X_Y.pdf", originalName: "X_Y.pdf" });
  review.fields.registerNumber = field("", "OCR", { state: "missing" });
  review.fields.studentName = field("", "FILENAME", { state: "ambiguous" });
  const failed = record({ id: "b2/BAD.pdf", error: { code: "CORRUPT", message: "not a pdf" }, fields: undefined });
  failed.fields = record().fields;
  const pending = record({ id: "b2/NEW.pdf", processed: false });
  return [ok, review, failed, pending];
}

test("workbook has Summary, All, Verified, Review Required and Failed sheets with correct rows", async () => {
  const wb = await roundTrip(sample());
  assert.deepEqual(wb.worksheets.map((w) => w.name), ["Summary", "All Records", "Verified Records", "Review Required", "Failed Records"]);
  assert.equal(rowsOf(wb.getWorksheet("All Records")).length, 4);
  assert.equal(rowsOf(wb.getWorksheet("Verified Records")).length, 1);
  assert.equal(rowsOf(wb.getWorksheet("Review Required")).length, 1);
  assert.equal(rowsOf(wb.getWorksheet("Failed Records")).length, 1);
  const summary = Object.fromEntries(wb.getWorksheet("Summary").getSheetValues().slice(2).filter(Boolean).map((r) => [r[1], r[2]]));
  assert.equal(summary["Total PDFs"], 4);
  assert.equal(summary["Verified"], 1);
  assert.equal(summary["Failed"], 1);
  assert.equal(summary["Not yet processed"], 1);
});

test("data integrity: values, relative path, sources, error details; blanks stay blank (no placeholders)", async () => {
  const wb = await roundTrip(sample());
  const all = rowsOf(wb.getWorksheet("All Records"));
  const ok = all.find((r) => r["Original Filename"] === "KIRAN_PARDESHI_24JCSV.pdf");
  assert.equal(ok["Register Number"], "24JCSV124802");
  assert.equal(ok["Student Name"], "KIRAN PARDESHI");
  assert.equal(ok["Relative Path"], "b1/KIRAN_PARDESHI_24JCSV.pdf");
  assert.equal(ok["Relative Folder"], "b1");
  assert.equal(ok["Validation Status"], "VERIFIED");
  assert.equal(ok["Name Source"], "OCR");
  const review = all.find((r) => r["Original Filename"] === "X_Y.pdf");
  assert.equal(review["Register Number"], null);
  assert.equal(review["Name Source"], "Filename candidate (unverified)");
  assert.equal(review["Validation Status"], "REVIEW REQUIRED");
  assert.match(review["Remarks"], /missing/i);
  const failed = all.find((r) => r["Original Filename"] === "BAD.pdf");
  assert.match(failed["Error Details"], /CORRUPT.*not a pdf/);
  assert.equal(all.find((r) => r["Original Filename"] === "NEW.pdf")["Validation Status"], "NOT PROCESSED");
  assert.ok(!JSON.stringify(all).includes("000000"));
});

test("frozen header row and autofilter are set", async () => {
  const wb = await roundTrip(sample());
  const ws = wb.getWorksheet("All Records");
  assert.equal(ws.views[0].state, "frozen");
  assert.ok(ws.autoFilter);
});

test("formula-injection: dangerous leading characters are neutralised", async () => {
  assert.equal(safeCell("=HYPERLINK(\"x\")"), "'=HYPERLINK(\"x\")");
  assert.equal(safeCell("+1+1"), "'+1+1");
  assert.equal(safeCell("@SUM(A1)"), "'@SUM(A1)");
  assert.equal(safeCell("-2"), "'-2");
  assert.equal(safeCell("NORMAL"), "NORMAL");
  assert.equal(safeCell(""), null);
  const r = record({ id: "f/=cmd.pdf", originalName: "=cmd.pdf" });
  r.fields.courseName = field("=1+1");
  const wb = await roundTrip([r]);
  const row = rowsOf(wb.getWorksheet("All Records"))[0];
  assert.equal(row["Original Filename"], "'=cmd.pdf");
  assert.equal(row["Course Name"], "'=1+1");
});

test("no Failed sheet when nothing failed", async () => {
  const wb = await roundTrip([record()]);
  assert.equal(wb.getWorksheet("Failed Records"), undefined);
});

/* ---- clean "Combined Report" layout ---- */
import { buildCleanWorkbook, folderNameOf } from "../electron/lib/excelReport.mjs";

test("clean report: exact house layout, verified rows only, original PDF file name kept", async () => {
  const a = record({ id: "MAHINDRA AND MAHINDRA KANDIWALI/Image_001_pages_0001-0002.pdf", originalName: "Image_001_pages_0001-0002.pdf" });
  a.fields.studentName = field("PANKAJ RAKHE");
  a.fields.registerNumber = field("25JCSV105249");
  a.fields.courseName = field("SKILL CERTIFICATE IN AUTOMOTIVE MANUFACTURING");
  const b = record({ id: "MAHINDRA AND MAHINDRA KANDIWALI/Image_001_pages_0003-0004.pdf", originalName: "Image_001_pages_0003-0004.pdf" });
  b.fields.studentName = field("PRERNA NIKHADE");
  b.fields.registerNumber = field("25JCSV105317");
  b.fields.courseName = field("SKILL CERTIFICATE IN AUTOMOTIVE MANUFACTURING");
  const review = record({ id: "MAHINDRA AND MAHINDRA KANDIWALI/Image_001_pages_0005-0006.pdf", originalName: "Image_001_pages_0005-0006.pdf" });
  review.fields.registerNumber = field("", "OCR", { state: "missing" });

  const { workbook, included, excluded } = buildCleanWorkbook([a, review, b], { inputName: "IN" });
  assert.equal(included, 2);
  assert.equal(excluded, 1);
  const back = new ExcelJS.Workbook();
  await back.xlsx.load(await workbook.xlsx.writeBuffer());
  assert.deepEqual(back.worksheets.map((w) => w.name), ["Combined Report"]);
  const ws = back.getWorksheet("Combined Report");
  assert.deepEqual(ws.getRow(1).values.slice(1), ["Sr. No.", "Folder Name", "Student Name", "Register Number", "Course Name", "PDF File Name"]);
  assert.deepEqual(ws.getRow(2).values.slice(1), [1, "MAHINDRA AND MAHINDRA KANDIWALI", "PANKAJ RAKHE", "25JCSV105249", "SKILL CERTIFICATE IN AUTOMOTIVE MANUFACTURING", "Image_001_pages_0001-0002.pdf"]);
  assert.equal(ws.getRow(3).getCell(1).value, 2, "serial numbers are consecutive");
  assert.equal(ws.rowCount, 3);
  assert.equal(ws.views[0].state, "frozen");
  assert.ok(ws.autoFilter);
  assert.equal(ws.getRow(1).getCell(1).fill.fgColor.argb, "FF172033");
  assert.equal(ws.getRow(1).getCell(1).border.bottom.color.argb, "FFF37B35");
  assert.equal(ws.getColumn(2).width, 43);
});

test("folderNameOf: parent folder, or the input folder name for top-level files", () => {
  assert.equal(folderNameOf({ relativePath: "A/B/x.pdf" }, "IN"), "B");
  assert.equal(folderNameOf({ relativePath: "x.pdf" }, "IN"), "IN");
});
