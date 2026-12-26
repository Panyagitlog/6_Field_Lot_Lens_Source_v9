import { test } from "node:test";
import assert from "node:assert/strict";
import Excel from "exceljs";
import XLSX from "xlsx";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {
  sheetCodec,
  sheetStream,
  FullReader,
} from "../../src/features/accelerate/sheet.js";
import { mailBytes } from "../../src/features/accelerate/mailWorkbook.js";
import { readTable } from "../../src/features/accelerate/table.js";
import outputs from "../../electron/services/excel-output.cjs";
import payroll from "../../electron/payroll/excel.cjs";
import rules from "../../electron/payroll/rules.cjs";

async function temporary(t) {
  const folder = await mkdtemp(path.join(os.tmpdir(), "lotlens-sheet-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  return path.join(folder, "data.xlsx");
}
async function reference(fn) {
  const old = process.env.LOTLENS_COMPAT;
  try {
    process.env.LOTLENS_COMPAT = "1";
    return await fn();
  } finally {
    if (old === undefined) delete process.env.LOTLENS_COMPAT;
    else process.env.LOTLENS_COMPAT = old;
  }
}
test("Excel reader streams split UTF-8 and entities, preserving row and column addresses", () => {
  const data = Buffer.from(
    '<worksheet xmlns="x"><sheetData><row r="2"><c r="AB2" t="inlineStr"><is><t>शिक्षण &amp; AI</t></is></c></row><row r="4"><c r="D4" s="15"><v>20.025</v></c></row></sheetData></worksheet>',
  );
  const codec = sheetCodec();
  for (const size of [1, 5, 17, 43, 65536]) {
    const got = [];
    const p = sheetStream(codec, (...t) => got.push(t));
    for (let i = 0; i < data.length; i += size)
      p.push(data.subarray(i, i + size));
    p.finish();
    assert.deepEqual(got, [
      [2, 0, 0, 0, ""],
      [2, 28, 1, 0, "शिक्षण & AI"],
      [4, 0, 0, 0, ""],
      [4, 4, 2, 15, "20.025"],
    ]);
  }
});
test("Truncated or ambiguous rows never produce a partial fast result", () => {
  const codec = sheetCodec();
  for (const xml of [
    '<row r="1"><c r="A2"><v>1</v></c></row>',
    '<row r="1"><c r="A1"><v>12 invalid</v></c></row>',
    '<row r="1"><c r="A1"><f>A3</f></c></row>',
    '<row r="1"/><row r="1"/>',
    '<row r="3"><c r="XFE3"/></row>',
  ]) {
    assert.throws(() => codec.scan(Buffer.from(xml), () => {}), FullReader);
  }
  const p = sheetStream(codec, () => {});
  p.push(Buffer.from('<worksheet xmlns="x"><sheetData><row r="1">'));
  assert.throws(() => p.finish(), FullReader);
});
for (const system of [false, true])
  test(
    "Shared strings, Unicode, padded codes and Excel dates, 1904=" + system,
    async (t) => {
      const file = await temporary(t);
      const w = new Excel.Workbook();
      w.properties.date1904 = system;
      const s = w.addWorksheet("पुणे & Nashik");
      s.addRow(["Trainee Code", "Trainee Name", "Period From", "Stipend"]);
      s.addRow([13, 'नमस्कार & "ABC"', new Date("2026-12-20T00:00:00Z"), 12.35]);
      s.getCell("A2").numFmt = "000000";
      s.getCell("C2").numFmt = "dd/mm/yyyy";
      await w.xlsx.writeFile(file);
      let route;
      const read = await payroll.readBook(file, (r) => (route = r));
      assert.equal(route, "cpp");
      assert.deepEqual(read.sheets[0].rows[0].v, [
        "000013",
        'नमस्कार & "ABC"',
        "2026-12-20",
        "12.35",
      ]);
      assert.deepEqual(read, await reference(() => payroll.readBook(file)));
    },
  );
test("Formula, rich text and stale cell handling revert the complete workbook to the original parser", async (t) => {
  const file = await temporary(t);
  const w = new Excel.Workbook();
  const a = w.addWorksheet("OK"),
    b = w.addWorksheet("Complex");
  a.addRow(["Trainee Code", "Trainee Name"]);
  a.addRow(["000009", "Demo"]);
  b.addRow(["Trainee Code", "Stipend"]);
  b.addRow(["000001", { formula: "A2+1" }]);
  b.addRow(["000003", { formula: "1+2", result: 3 }]);
  await w.xlsx.writeFile(file);
  let route;
  const result = await payroll.readBook(file, (r) => (route = r));
  assert.equal(route, "compat");
  assert.equal(result.sheets.length, 2);
  assert.deepEqual(result, await reference(() => payroll.readBook(file)));
  assert.equal(
    result.sheets.find((s) => s.name === "Complex").rows[0].v[1],
    "#NO_RESULT",
  );
  const data = await readFile(file);
  const tbook = readTable(
    XLSX,
    data,
    file,
    { type: "buffer" },
    (r) => (route = r),
  );
  assert.equal(route, "compat");
  assert.equal(tbook.Sheets.Complex.B3.v, 3);
});
test("C++ register preserves status, Excel styles, literal text, errors, totals and guide", async (t) => {
  const file = await temporary(t);
  const raw = Array.from({ length: 156 }, (_, i) => ({
    ...rules.sample(i),
    client: "=1+2",
    site: "Pune & <Demo> ₹",
    source: "Demo.xlsx",
    row: i + 3,
  }));
  raw[3].e1a = "broken";
  const records = rules.validate(raw);
  const paths = [];
  await payroll.writeBook(file, records);
  const result = await payroll.readBook(file, (r) => paths.push(r));
  const one = new Excel.Workbook(),
    two = new Excel.Workbook();
  await one.xlsx.readFile(file);
  await reference(() => payroll.writeBook(file, records));
  await two.xlsx.readFile(file);
  assert.deepEqual(paths, ["cpp"]);
  assert.deepEqual(result, await reference(() => payroll.readBook(file)));
  assert.equal(one.worksheets.length, 2);
  assert.equal(one.worksheets[0].getCell("C3").type, Excel.ValueType.String);
  for (const [k, ws] of one.worksheets.entries()) {
    const ref = two.worksheets[k];
    assert.deepEqual(ws.getSheetValues(), ref.getSheetValues());
    assert.deepEqual(ws.autoFilter, ref.autoFilter);
    assert.deepEqual(ws.views, ref.views);
    for (const j of [1, 2, 3, 4, 6, 120].filter((x) => x <= ws.rowCount)) {
      assert.equal(ws.getRow(j).height, ref.getRow(j).height);
      for (let i = 1; i <= ref.columnCount; i++)
        assert.deepEqual(
          ws.getRow(j).getCell(i).style,
          ref.getRow(j).getCell(i).style,
        );
    }
  }
});
test("Report writer handles text, dates, merged and styled rows with a fallback for formulas", async () => {
  const w = new Excel.Workbook(),
    s = w.addWorksheet("Normal");
  s.addRow(["Number", "Code", "Description", "Flag", "Date"]);
  s.addRow([
    1,
    "00017",
    "भारत & =SUM(1,2)",
    false,
    new Date("2026-10-02T00:00:00.000Z"),
  ]);
  s.getCell("B2").numFmt = "@";
  s.getCell("A1").font = { bold: true };
  s.mergeCells("A3:C3");
  s.getCell("A3").value = "Total";
  let route;
  const dest = new Excel.Workbook();
  await dest.xlsx.load(await outputs.reportBuffer(w, (r) => (route = r)));
  assert.equal(route, "cpp");
  assert.deepEqual(dest.worksheets[0].getSheetValues(), s.getSheetValues());
  assert.equal(dest.worksheets[0].getCell("B2").numFmt, "@");
  assert.equal(dest.worksheets[0].getCell("A1").font.bold, true);
  s.getCell("A4").value = { formula: "1+2", result: 3 };
  await dest.xlsx.load(await outputs.reportBuffer(w, (r) => (route = r)));
  assert.equal(route, "compat");
  assert.equal(dest.worksheets[0].getCell("A4").result, 3);
});
test("Bulk Mail table round trip preserves special characters, leading zeros and duplicate identifiers", () => {
  const w = XLSX.utils.book_new();
  const rows = [
    ["Code", "Student Name", "Status"],
    ["0001", "=1+1", "FAILED"],
    ["0001", 'ABC & $& "पुणे"', "HELD"],
  ];
  XLSX.utils.book_append_sheet(w, XLSX.utils.aoa_to_sheet(rows), "Main");
  XLSX.utils.book_append_sheet(
    w,
    XLSX.utils.aoa_to_sheet(rows.slice(0, 1)),
    "Empty",
  );
  let route;
  const bytes = mailBytes(XLSX, w);
  const b = readTable(
    XLSX,
    bytes,
    "out.xlsx",
    { type: "array" },
    (r) => (route = r),
  );
  assert.equal(route, "cpp");
  assert.deepEqual(
    XLSX.utils.sheet_to_json(b.Sheets.Main, { header: 1 }),
    rows,
  );
  assert.deepEqual(
    XLSX.utils.sheet_to_json(XLSX.read(bytes, { type: "array" }).Sheets.Main, {
      header: 1,
    }),
    rows,
  );
});
test("Common Excel imports keep displayed values and original coordinates", async (t) => {
  const file = await temporary(t);
  const w = new Excel.Workbook(),
    s = w.addWorksheet("Data");
  s.addRow(["Name", "Code", "Sum", "Flag"]);
  s.addRow(["Student A", 3, 0.29, true]);
  s.getCell("B2").numFmt = "000000";
  s.getCell("D5").value = "महाराष्ट्र";
  await w.xlsx.writeFile(file);
  for (const dense of [true, false]) {
    let route;
    const options = { type: "buffer", dense, cellNF: true };
    const data = await readFile(file);
    const b = readTable(XLSX, data, file, options, (r) => (route = r));
    const ref = XLSX.read(data, options);
    assert.equal(route, "cpp");
    assert.equal(
      XLSX.utils.sheet_to_csv(b.Sheets.Data),
      XLSX.utils.sheet_to_csv(ref.Sheets.Data),
    );
  }
});
