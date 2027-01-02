"use strict";
// Master Sync Studio "combine as they are": sheets keep their columns, values and number formats; same-named sheets are
// stacked; identical copies are taken once. Synthetic workbooks only.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), os = require("node:os"), E = require("exceljs");
const C = require("../../electron/workspace/sync/combine.cjs"), T = require("../../electron/workspace/sync/template.cjs"), P = require("../../electron/workspace/sync/publish.cjs"), { openStore } = require("../../electron/workspace/sync/store.cjs");
const open = []; test.after(async () => { for (const s of open) await s.close().catch(() => {}); });
const temp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lotlens-combine-")));
const later = (f, s = 2) => { const t = new Date(Date.now() + s * 1000); fs.utimesSync(f, t, t); };

/** Workbook A: a title row above the heading, a date, a long ID without format, a code with leading zeros, an error. */
async function bookA(file) {
  const wb = new E.Workbook(), ws = wb.addWorksheet("Batch A");
  ws.mergeCells("A1:F1"); ws.getCell("A1").value = "FIRST YEAR RESULT - BATCH A";
  ws.addRow(["Sr No", "Enrollment Number", "Student Name", "Start Date", "Phone", "Marks"]);
  ws.addRow([1, "DMCFSJU00001", "ASHA K", new Date(Date.UTC(2024, 7, 26)), 987654321012, 88]); ws.getCell("D3").numFmt = "dd-mm-yyyy";
  ws.addRow([2, "DMCFSJU00002", "RAVI P", new Date(Date.UTC(2024, 0, 5)), 912345678901, { formula: "1/0", result: { error: "#DIV/0!" } }]); ws.getCell("D4").numFmt = "dd-mm-yyyy";
  ws.addRow([]); // a blank row inside the data
  ws.addRow([3, "DMCFSJU00003", "  MEENA  ", null, null, 41.5]); ws.getCell("F6").numFmt = "0.00";
  const o = wb.addWorksheet("Notes"); o.addRow(["Code", "Remark"]); o.addRow(["007", "kept as text"]);
  const h = wb.addWorksheet("Lookup", { state: "hidden" }); h.addRow(["x"]); h.addRow([1]);
  await wb.xlsx.writeFile(file);
}
/** Workbook B: the same sheet with its columns in another order and one extra column. */
async function bookB(file) {
  const wb = new E.Workbook(), ws = wb.addWorksheet("BATCH A ");
  ws.addRow(["Student Name", "Sr No", "Enrollment Number", "Grade", "Marks"]);
  ws.addRow(["JOHN D", 4, "DMCFSJU00004", "A+", 91]);
  await wb.xlsx.writeFile(file);
}
async function sources() {
  const d = temp(), src = path.join(d, "src"); fs.mkdirSync(path.join(src, "sub"), { recursive: true });
  const a = path.join(src, "a.xlsx"), b = path.join(src, "sub", "b.xlsx"), copy = path.join(src, "a - Copy.xlsx");
  await bookA(a); await bookB(b); fs.copyFileSync(a, copy);
  return { d, src, a, b, copy, out: path.join(d, "out", "Combined_Master.xlsx") };
}
const project = (x) => Object.assign(T.combine("Results"), { sources: [{ path: x.src, recursive: true }], destination: x.out });
async function store(d) { const s = await openStore(path.join(d, "db", "sync.duckdb")); open.push(s); return s; }
async function read(file) { const wb = new E.Workbook(); await wb.xlsx.readFile(file); return wb; }
const rowsOf = (ws) => { const l = []; ws.eachRow({ includeEmpty: false }, (r) => l.push(r.values.slice(1))); return l; };

test("same-named sheets are stacked with their own columns", async () => {
  const x = await sources(), g = await C.gather(project(x));
  assert.equal(g.files.length, 3);
  const built = await C.combine(g.files), s = C.summarise(built);
  assert.deepEqual(built.sheets.map((z) => z.name), ["Batch A", "Notes"], "sheets are matched by name without case or spaces");
  assert.equal(s.duplicates.length, 1); assert.match(s.duplicates[0].note, /Same content as a\.xlsx/);
  const a = built.sheets[0];
  assert.deepEqual(a.cols.map((c) => c.title), ["Sr No", "Enrollment Number", "Student Name", "Start Date", "Phone", "Marks", "Grade"], "first workbook's order, new columns at the end");
  assert.equal(a.rows.length, 4, "the blank row and the title row are not copied");
  const src = built.sources.find((f) => f.file === x.a).sheets;
  assert.deepEqual(src.map((z) => [z.sheet, z.status]), [["Batch A", "combined"], ["Notes", "combined"], ["Lookup", "hidden"]]);
  assert.match(src[0].note, /Heading on row 2/);
});

test("the combined workbook keeps each cell's value and number format and has the house look", async () => {
  const x = await sources(), built = await C.combine((await C.gather(project(x))).files), srcRows = C.sourceRows(built.sources);
  const r = await P.publish({ destination: x.out, sheets: [...built.sheets.map((z) => ({ name: z.name, rows: z.rows })), { name: C.SOURCES, rows: srcRows }], writer: (f) => C.writeBook(f, built, C.SOURCES, srcRows) });
  assert.equal(r.version, 1);
  const wb = await read(x.out); assert.deepEqual(wb.worksheets.map((w) => w.name), ["Batch A", "Notes", "Source Files"]);
  const ws = wb.getWorksheet("Batch A");
  assert.deepEqual(rowsOf(ws)[0], ["Sr No", "Enrollment Number", "Student Name", "Start Date", "Phone", "Marks", "Grade"]);
  assert.equal(ws.getRow(1).getCell(1).font.bold, true); assert.equal(ws.views[0].state, "frozen"); assert.equal(ws.views[0].ySplit, 1); assert.ok(ws.autoFilter);
  const d = ws.getCell("D2"); assert.ok(d.value instanceof Date); assert.equal(d.numFmt, "dd-mm-yyyy", "the source's own date format"); assert.deepEqual([d.value.getUTCFullYear(), d.value.getUTCMonth(), d.value.getUTCDate()], [2024, 7, 26]);
  assert.equal(ws.getCell("E2").value, 987654321012); assert.equal(ws.getCell("E2").numFmt, "0", "long numbers never in E notation");
  assert.deepEqual(ws.getCell("F3").value, { error: "#DIV/0!" }, "an error stays the same error");
  assert.equal(ws.getCell("C4").value, "  MEENA  ", "text is not trimmed or re-cased"); assert.equal(ws.getCell("F4").value, 41.5); assert.equal(ws.getCell("F4").numFmt, "0.00");
  assert.equal(ws.getCell("A5").value, 4); assert.equal(ws.getCell("B5").value, "DMCFSJU00004"); assert.equal(ws.getCell("C5").value, "JOHN D"); assert.equal(ws.getCell("F5").value, 91); assert.equal(ws.getCell("G5").value, "A+");
  assert.equal(wb.getWorksheet("Notes").getCell("A2").value, "007");
  const sf = rowsOf(wb.getWorksheet("Source Files")); assert.deepEqual(sf[0], ["File", "Folder", "Sheet", "Combined into", "Rows", "From row", "To row", "Status", "Note"]);
  assert.ok(sf.some((z) => z[0] === "a - Copy.xlsx" && z[7] === "Duplicate, skipped")); assert.ok(sf.some((z) => z[0] === "b.xlsx" && z[2] === "BATCH A " && z[5] === 5 && z[6] === 5));
});

test("a combine project publishes, stays quiet when nothing changed and follows source changes", async () => {
  const x = await sources(), s = await store(x.d), p = project(x);
  assert.equal(p.kind, "combine"); assert.deepEqual(p.sheets, []);
  const c = C.createCombiner({ project: p, store: s });
  const r1 = await c.look(); assert.equal(r1.published.version, 1); assert.equal(r1.changed, 5); assert.match(r1.summary, /Combined 2 workbooks into 2 sheets with 5 rows; 1 identical copy skipped, version 1 saved/);
  const r2 = await c.look(); assert.equal(r2.published, null); assert.match(r2.summary, /No workbook changed/);
  fs.rmSync(x.copy); const wb = await read(x.b); wb.worksheets[0].addRow(["NEW ONE", 5, "DMCFSJU00005", "B", 70]); await wb.xlsx.writeFile(x.b); later(x.b);
  const r3 = await c.look(); assert.equal(r3.published.version, 2); assert.equal((await c.summary()).summary.counts["Batch A"], 5);
  // A fresh combiner on the same database remembers the last combination.
  assert.equal((await C.createCombiner({ project: p, store: s }).look()).published, null);
  const v = await s.all("select version, counts from versions order by version"); assert.deepEqual(v.map((z) => z.version), [1, 2]); assert.deepEqual(JSON.parse(v[1].counts), { "Batch A": 5, Notes: 1 });
});

test("a hand-edited combined workbook is kept and only replaced when asked", async () => {
  const x = await sources(), c = C.createCombiner({ project: project(x), store: await store(x.d) });
  await c.look(); fs.appendFileSync(x.out, "x");
  const w = await c.look({ full: true }); assert.equal(w.published.code, "MANUAL_EDIT"); assert.ok(fs.existsSync(w.published.manual));
  const f = await c.publish({ force: true }); assert.equal(f.version, 2);
});

test("no rows found means nothing is published", async () => {
  const d = temp(), src = path.join(d, "src"); fs.mkdirSync(src); const wb = new E.Workbook(); wb.addWorksheet("Empty"); await wb.xlsx.writeFile(path.join(src, "e.xlsx"));
  const out = path.join(d, "Combined_Master.xlsx"), c = C.createCombiner({ project: project({ src, out }), store: await store(d) });
  const r = await c.look(); assert.equal(r.published, null); assert.match(r.summary, /No rows were found/); assert.ok(!fs.existsSync(out)); assert.equal(c.state.status, "waiting");
});

test("the preview shows sheets, columns and first rows as Excel shows them, without writing", async () => {
  const x = await sources(), c = C.createCombiner({ project: project(x), store: await store(x.d) });
  const pv = await c.preview(); assert.equal(pv.files, 3); assert.equal(pv.total, 5); assert.ok(!fs.existsSync(x.out));
  const a = pv.sample.find((z) => z.name === "Batch A"); assert.equal(a.rows[0][3], "26-08-2024"); assert.equal(a.rows[0][4], "987654321012"); assert.equal(a.rows[1][5], "#DIV/0!");
});

test("removing the final workbook clears combined rows and the Source Files list", async () => {
  const d = temp(), src = path.join(d, "src"), out = path.join(d, "Combined_Master.xlsx");
  fs.mkdirSync(src);
  const file = path.join(src, "old.xlsx");
  await bookA(file);
  const c = C.createCombiner({ project: project({ src, out }), store: await store(d) });
  assert.ok((await c.look()).published.version);
  fs.unlinkSync(file);
  assert.ok((await c.look()).published.version);
  const wb = new E.Workbook();
  await wb.xlsx.readFile(out);
  assert.deepEqual(wb.worksheets.map((w) => w.name), ["Source Files"]);
  assert.equal(wb.worksheets[0].rowCount, 1);
});
