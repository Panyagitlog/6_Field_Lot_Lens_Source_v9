"use strict";
// Template projects: an uploaded template gives the columns, the employee's rules check the values, and Combined_Master.xlsx
// has the sheets SD and ASD with coloured rows. Real workbooks on disk, synthetic data only.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), os = require("node:os"), crypto = require("node:crypto"), E = require("exceljs");
const C = require("../../electron/workspace/sync/columns.cjs"), L = require("../../electron/workspace/sync/layout.cjs"), T = require("../../electron/workspace/sync/template.cjs"), U = require("../../electron/workspace/sync/unify.cjs"), B = require("../../electron/workspace/sync/unify-book.cjs"), { openStore } = require("../../electron/workspace/sync/store.cjs");
const open = []; test.after(async () => { for (const s of open) await s.close().catch(() => {}); });
const temp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lotlens-unify-")));
const sha = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex"), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HEAD = ["Sr No", "Enrollment Number", "Student Name", "Company Name", "Aadhaar Number", "Mobile Number", "Date of Birth", "Program"];
/** A template with a title above the headings (row 3) and its own colours, widths and date format. */
async function template(file, head = HEAD) {
  const wb = new E.Workbook(), ws = wb.addWorksheet("Master"); ws.mergeCells(1, 1, 1, head.length); ws.getCell("A1").value = "STUDENT MASTER 2026"; ws.addRow([]);
  const h = ws.addRow(head); h.eachCell((c) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF123456" } }; c.font = { bold: true, color: { argb: "FFFFFFFF" } }; });
  ws.getColumn(3).width = 33; const d = head.indexOf("Date of Birth"); if (d >= 0) ws.getCell(4, d + 1).numFmt = "dd-mm-yyyy"; await wb.xlsx.writeFile(file);
}
/** sheets: { name: [head, ...rows] } */
async function book(file, sheets) { const wb = new E.Workbook(); for (const [n, rows] of Object.entries(sheets)) { const ws = wb.addWorksheet(n); rows.forEach((r) => ws.addRow(r)); } fs.mkdirSync(path.dirname(file), { recursive: true }); await wb.xlsx.writeFile(file); }
const SRC = ["Enrolment No", "Name of Student", "Company Name", "Aadhar No.", "Mobile No", "DOB"], aad = (n) => "0" + String(20000000000 + n);
const person = (n, o = {}) => { const r = { id: "DMC" + String(n).padStart(5, "0"), name: "Student " + n, company: "Acme Ltd", aadhaar: aad(n), mobile: "98" + String(10000000 + n), dob: "05/03/2001", ...o }; return [r.id, r.name, r.company, r.aadhaar, r.mobile, r.dob]; };
async function setup(change = () => {}, head) {
  const d = temp(), src = path.join(d, "in"), out = path.join(d, "out"), home = path.join(d, "home"); for (const f of [src, out, home]) fs.mkdirSync(f);
  const tpl = path.join(d, "template.xlsx"); await template(tpl, head); const t = await L.readTemplate(tpl), layout = await L.store(home, t);
  const project = { ...T.blank("P"), id: crypto.randomUUID(), name: "P", kind: "template", sources: [{ path: src, recursive: true }], destination: path.join(out, "Combined_Master.xlsx"), backups: "", layout, template: tpl, combos: [], checks: {}, wholeRow: true, dropCopies: false, memory: { mappings: {}, sheets: {} },
    sheets: T.sdAsd("x").sheets.map((s) => ({ name: s.name, match: s.match, key: [], columns: C.suggestAll(t.sheets[s.name].cols).map(C.clean) })) };
  change(project); const store = await openStore(path.join(d, "db", "sync.duckdb")); open.push(store); const events = [], u = U.createUnifier({ project, store, home, settle: 0, emit: (type, text, x) => events.push({ type, text, ...x }) });
  return { d, src, out, home, project, store, events, u, dest: project.destination, report: U.reportOf(project.destination), f: (n) => path.join(src, n) };
}
const load = async (f) => { const wb = new E.Workbook(); await wb.xlsx.readFile(f); return wb; };
const table = (ws, header = 3) => { const names = ws.getRow(header).values.slice(1), l = []; ws.eachRow((r, i) => { if (i > header) l.push(Object.assign(Object.fromEntries(names.map((n, k) => [n, r.getCell(k + 1).value])), { _fill: r.getCell(1).fill?.fgColor?.argb || "" })); }); return l; };
const tint = (k) => [B.COLOUR[k].row, B.COLOUR[k].cell];

test("two workbooks become one master in the look of the template; the inputs are not touched", { timeout: 60000 }, async () => {
  const x = await setup(); await book(x.f("a.xlsx"), { SD: [SRC, person(1), person(2)], ASD: [SRC, person(3)], Notes: [["Remember"], ["call them"]] }); await book(x.f("sub/b.xlsx"), { ASD: [[], ["Company list"], SRC, person(4), person(5)] });
  const before = [x.f("a.xlsx"), x.f("sub/b.xlsx")].map((f) => [sha(f), fs.statSync(f).mtimeMs]); const r = await x.u.look(); assert.equal(r.published.version, 1, JSON.stringify(r));
  const wb = await load(x.dest); assert.deepEqual(wb.worksheets.map((s) => s.name), ["SD", "ASD"]); const sd = wb.getWorksheet("SD");
  assert.deepEqual(sd.getRow(3).values.slice(1), HEAD); assert.equal(sd.getCell("A1").value, "STUDENT MASTER 2026"); assert.equal(sd.getCell("B3").fill.fgColor.argb, "FF123456"); assert.equal(sd.getColumn(3).width, 33);
  const rows = table(sd); assert.equal(rows.length, 2); assert.equal(table(wb.getWorksheet("ASD")).length, 3); assert.equal(rows[0]["Enrollment Number"], "DMC00001"); assert.deepEqual(rows.map((q) => q["Sr No"]), [1, 2]);
  assert.strictEqual(rows[0]["Aadhaar Number"], aad(1), "text, with its leading zero"); assert.ok(rows[0]["Date of Birth"] instanceof Date); assert.equal(rows[0]["Date of Birth"].toISOString().slice(0, 10), "2001-03-05"); assert.equal(sd.getCell("G4").numFmt, "dd-mm-yyyy");
  assert.ok(rows.every((q) => !q._fill), JSON.stringify(rows)); assert.deepEqual([x.f("a.xlsx"), x.f("sub/b.xlsx")].map((f) => [sha(f), fs.statSync(f).mtimeMs]), before);
  assert.deepEqual(fs.readdirSync(x.out).filter((f) => /\.xlsx$/.test(f)).sort(), ["Combined_Master Error Report.xlsx", "Combined_Master.xlsx"]);
  assert.equal(x.events.at(-1).type, "changed", "the screen is told that the work is over"); const seen = []; const quiet = x.u.look(); for (let i = 0; i < 20; i++) { seen.push(x.u.status().status); await sleep(2); } await quiet; assert.ok(seen.every((q) => q === "idle"), "a silent look never shows as running");
  const h = sha(x.dest), again = await x.u.look(); assert.equal(again.files, 0); assert.ok(again.published.unchanged); assert.equal(sha(x.dest), h, "nothing changed, so nothing was written");
});
test("colours, the report, and colours that go away once the workbook is corrected", { timeout: 60000 }, async () => {
  const x = await setup(); const bad = [person(1), person(2, { aadhaar: "12345" }), person(3, { name: "" }), person(4), person(4), person(5), person(5, { mobile: "9876500000", aadhaar: aad(5) }), person(6, { dob: "31/02/2001" }), person(7, { mobile: "12" }), person(8, { name: "", aadhaar: "9" })];
  await book(x.f("a.xlsx"), { SD: [SRC, ...bad] }); await x.u.look(); let rows = table((await load(x.dest)).getWorksheet("SD")); assert.equal(rows.length, bad.length, "problem rows stay in");
  const want = ["", "invalid", "missing", "duplicate", "duplicate", "conflict", "conflict", "invalid", "invalid", "invalid"]; rows.forEach((r, i) => (want[i] ? assert.ok(tint(want[i]).includes(r._fill), i + " " + want[i] + " " + r._fill) : assert.equal(r._fill, "")));
  assert.equal(rows[1]["Aadhaar Number"], "12345", "the typed value is kept"); assert.equal(rows[7]["Date of Birth"], "31/02/2001");
  const rep = await load(x.report); assert.deepEqual(rep.worksheets.map((s) => s.name), ["Summary", "Findings", "Not in the output", "Workbooks"]); const found = table(rep.getWorksheet("Findings"), 1), at = (n) => found.filter((f) => f["Source row"] === n).map((f) => f.Problem).sort();
  assert.deepEqual(at(11), ["Invalid Aadhaar number", "Missing mandatory value"], "overlapping findings are both listed"); assert.ok(at(7).includes("Conflicting record") && at(7).includes("Duplicate record"));
  assert.ok(!JSON.stringify(found).includes(aad(5)), "Aadhaar numbers are masked in the report");
  await sleep(20); await book(x.f("a.xlsx"), { SD: [SRC, person(1), person(2), person(3), person(4)] }); await x.u.look(); rows = table((await load(x.dest)).getWorksheet("SD")); assert.equal(rows.length, 4); assert.ok(rows.every((r) => !r._fill)); assert.equal(table((await load(x.report)).getWorksheet("Findings"), 1).length, 0);
});
test("switches turn colours off, combinations add checks, and copies are dropped only when asked", { timeout: 60000 }, async () => {
  const rows = [person(1), person(1), person(2, { aadhaar: "77" }), person(3, { company: "Zed", mobile: "9811111111" }), person(4, { company: "Zed", mobile: "9811111111" })];
  const off = await setup((p) => { p.checks = { duplicates: false, aadhaar: false }; }); await book(off.f("a.xlsx"), { SD: [SRC, ...rows] }); await off.u.look(); assert.ok(table((await load(off.dest)).getWorksheet("SD")).every((r) => !r._fill)); assert.equal((await off.u.summary()).summary.findings, 0);
  const on = await setup((p) => { p.combos = [["Company Name", "Mobile Number"]]; p.dropCopies = true; }); await book(on.f("a.xlsx"), { SD: [SRC, ...rows] }); await on.u.look(); const got = table((await load(on.dest)).getWorksheet("SD")); assert.equal(got.length, 4); assert.ok(tint("duplicate").includes(got[2]._fill) && tint("duplicate").includes(got[3]._fill)); assert.equal((await on.u.summary()).summary.removed, 1);
  assert.match(JSON.stringify(table((await load(on.report)).getWorksheet("Not in the output"), 1)), /Exact copy of a\.xlsx/);
});
test("incremental: new, changed, renamed, copied and removed workbooks, and rows are never imported twice", { timeout: 60000 }, async () => {
  const x = await setup(), ids = async () => table((await load(x.dest)).getWorksheet("SD")).map((r) => r["Enrollment Number"]); await book(x.f("a.xlsx"), { SD: [SRC, person(1)] }); await book(x.f("b.xlsx"), { SD: [SRC, person(2)] }); await x.u.look();
  await book(x.f("c.xlsx"), { SD: [SRC, person(3)] }); let r = await x.u.look(); assert.equal(r.files, 1, "only the new workbook is read"); assert.deepEqual(await ids(), ["DMC00001", "DMC00002", "DMC00003"]);
  await sleep(20); await book(x.f("b.xlsx"), { SD: [SRC, person(2), person(22)] }); r = await x.u.look(); assert.equal(r.files, 1); assert.deepEqual(await ids(), ["DMC00001", "DMC00002", "DMC00022", "DMC00003"]);
  fs.renameSync(x.f("a.xlsx"), x.f("z.xlsx")); r = await x.u.look(); assert.equal(r.renamed, 1); assert.deepEqual(await ids(), ["DMC00002", "DMC00022", "DMC00003", "DMC00001"]);
  fs.copyFileSync(x.f("z.xlsx"), x.f("z - Copy.xlsx")); await x.u.look(); assert.equal((await ids()).length, 4); const s = await x.u.summary(); assert.equal(s.summary.copies, 1); assert.equal(s.summary.workbooks.find((w) => w.status === "copy").name, "z - Copy.xlsx");
  fs.unlinkSync(x.f("c.xlsx")); r = await x.u.look(); assert.equal(r.removed, 1); assert.equal((await ids()).length, 3);
  for (const f of ["z.xlsx", "z - Copy.xlsx", "b.xlsx"]) fs.unlinkSync(x.f(f)); r = await x.u.look(); assert.equal(r.removed, 3); assert.deepEqual(await ids(), []); assert.equal((await x.u.summary()).summary.files, 0);
});
test("temporary, half-copied, protected and output files are never imported; a missing folder changes nothing", { timeout: 60000 }, async () => {
  const x = await setup((p) => { p.destination = path.join(p.sources[0].path, "Combined_Master.xlsx"); }); await book(x.f("a.xlsx"), { SD: [SRC, person(1)] });
  fs.writeFileSync(x.f("~$a.xlsx"), "lock"); fs.writeFileSync(x.f("half.xlsx"), fs.readFileSync(x.f("a.xlsx")).subarray(0, 900)); fs.writeFileSync(x.f("x.tmp"), "x"); fs.writeFileSync(x.f("empty.xlsx"), "");
  await x.u.look(); const s = await x.u.summary(); assert.equal(s.summary.total, 1); assert.ok(s.summary.problems.some((q) => q.name === "half.xlsx")); for (let i = 0; i < 2; i++) await x.u.look(); const z = (await x.u.summary()).summary; assert.equal(z.total, 1, "the master and the report in the input folder are left out"); assert.ok(!z.workbooks.some((w) => /Combined_Master/.test(w.name)));
  await sleep(20); await book(x.f("half.xlsx"), { ASD: [SRC, person(9)] }); await x.u.look(); assert.deepEqual((await x.u.summary()).summary.counts, { SD: 1, ASD: 1 });
  const y = await setup(); await book(y.f("a.xlsx"), { SD: [SRC, person(1)] }); await y.u.look(); const h = sha(y.dest); fs.renameSync(y.src, y.src + "-gone"); await y.u.look(); assert.match(y.u.status().text, /cannot be reached/); assert.equal(sha(y.dest), h);
});
test("a workbook that is locked later keeps its last rows", { timeout: 60000 }, async () => {
  const x = await setup(); await book(x.f("a.xlsx"), { SD: [SRC, person(1)] }); await x.u.look(); await sleep(20); fs.writeFileSync(x.f("a.xlsx"), "not a workbook at all, only text"); await x.u.look(); const s = await x.u.summary(); assert.equal(s.summary.counts.SD, 1); assert.equal(s.summary.problems.length, 1);
});
test("unclear sheets wait for a decision, and the decision is remembered", { timeout: 60000 }, async () => {
  const x = await setup(); await book(x.f("a.xlsx"), { SD: [SRC, person(1)] }); await book(x.f("list.xlsx"), { Sheet1: [SRC, person(2), person(3)] }); await x.u.look(); let s = await x.u.summary(); assert.equal(s.review.length, 1); assert.equal(s.review[0].what, "sheet"); assert.ok(x.events.some((e) => e.type === "review")); assert.equal(s.summary.counts.SD, 1);
  await x.u.decideSheet(x.f("list.xlsx"), "Sheet1", "ASD"); await x.u.look(); s = await x.u.summary(); assert.deepEqual(s.summary.counts, { SD: 1, ASD: 2 }); assert.equal(s.review.length, 0);
  await sleep(20); await book(x.f("list.xlsx"), { Sheet1: [SRC, person(2), person(3), person(4)] }); await x.u.look(); assert.equal((await x.u.summary()).summary.counts.ASD, 3);
  fs.renameSync(x.f("list.xlsx"), x.f("list 2.xlsx")); await x.u.look(); assert.equal((await x.u.summary()).summary.counts.ASD, 3, "the decision moves with the renamed workbook");
});
test("a program column splits rows, also when only a few are ASD; unknown programs are reported", { timeout: 60000 }, async () => {
  const x = await setup(), H = [...SRC, "Program"], l = Array.from({ length: 150 }, (_, i) => [...person(i + 1), "SD"]); l[70][6] = "ASD"; l[80][6] = "Something else";
  await book(x.f("all.xlsx"), { Students: [H, ...l] }); await x.u.look(); const s = await x.u.summary(); assert.deepEqual(s.summary.counts, { SD: 148, ASD: 1 }, JSON.stringify(s.review)); assert.equal(s.summary.unplaced, 1);
});
test("an approved column name is remembered for every workbook, and asked once", { timeout: 60000 }, async () => {
  const x = await setup(undefined, [...HEAD.slice(0, 7), "Zone Label"]); const H = [...SRC, "Territory Xq"]; await book(x.f("a.xlsx"), { SD: [H, [...person(1), "West"]] }); await book(x.f("b.xlsx"), { ASD: [H, [...person(2), "East"]] }); await x.u.look();
  assert.equal(table((await load(x.dest)).getWorksheet("SD"))[0]["Zone Label"], null); await x.u.hint("Territory Xq", "Zone Label"); const s = await x.u.summary(); const q = s.review.find((r) => r.source === "Territory Xq"); assert.ok(q?.ai); assert.equal(q.files.length, 2);
  x.project.memory.mappings = { SD: { "Territory Xq": "Zone Label" }, ASD: { "Territory Xq": "Zone Label" } }; x.u.set(x.project); await x.u.look(); const wb = await load(x.dest); assert.equal(table(wb.getWorksheet("SD"))[0]["Zone Label"], "West"); assert.equal(table(wb.getWorksheet("ASD"))[0]["Zone Label"], "East"); assert.equal((await x.u.summary()).review.length, 0);
});
test("a master edited by hand is copied aside once and replaced only on request; backups stay limited", { timeout: 60000 }, async () => {
  const x = await setup(); await book(x.f("a.xlsx"), { SD: [SRC, person(1)] }); await x.u.look(); const wb = await load(x.dest); wb.getWorksheet("SD").getCell("C4").value = "Typed by hand"; await wb.xlsx.writeFile(x.dest); const h = sha(x.dest);
  await book(x.f("b.xlsx"), { SD: [SRC, person(2)] }); for (let i = 0; i < 3; i++) await x.u.look(); assert.equal(sha(x.dest), h, "the edited file is kept"); assert.ok((await x.u.summary()).manual); const all = () => fs.readdirSync(x.out, { recursive: true }).map(String); assert.equal(all().filter((f) => /manual/i.test(f)).length, 1, all().join());
  await x.u.look({ force: true }); assert.equal(table((await load(x.dest)).getWorksheet("SD")).length, 2); assert.equal((await x.u.summary()).manual, "");
  for (let i = 3; i < 12; i++) { await book(x.f("b.xlsx"), { SD: [SRC, person(i)] }); await sleep(15); await x.u.look(); } assert.ok(all().filter((f) => /\.xlsx$/.test(f)).length <= 9, all().join());
});
test("changing a rule checks all rows again without new files", { timeout: 60000 }, async () => {
  const x = await setup(); await book(x.f("a.xlsx"), { SD: [SRC, person(1, { company: "  acme   ltd " })] }); await x.u.look(); assert.equal(table((await load(x.dest)).getWorksheet("SD"))[0]["Company Name"], "acme ltd");
  for (const s of x.project.sheets) Object.assign(s.columns.find((c) => c.name === "Company Name"), { case: "upper", min: 20 }); await x.u.look(); const [r] = table((await load(x.dest)).getWorksheet("SD")); assert.equal(r["Company Name"], "ACME LTD"); assert.ok(tint("invalid").includes(r._fill));
});
test("Aadhaar numbers are not readable in the project database", { timeout: 60000 }, async () => {
  const S = require("../../electron/workspace/sync/secret.cjs"), x = await setup(); S.use(x.project.id, crypto.randomBytes(32).toString("hex")); await book(x.f("a.xlsx"), { SD: [SRC, person(1)] }); await x.u.look();
  for (const t of ["raw", "review", "sheets", "meta", "audit"]) assert.ok(!JSON.stringify(await x.store.all("select * from " + t), (k, v) => (typeof v === "bigint" ? String(v) : v)).includes(aad(1).slice(1)), t); assert.equal(table((await load(x.dest)).getWorksheet("SD"))[0]["Aadhaar Number"], aad(1));
  const h = sha(x.dest); await x.store.write((t) => t.run("update raw set vals = replace(vals, 'e1:', 'e1:0')")); await assert.rejects(x.u.look({ force: true }), { code: "STORE_KEY" }); assert.equal(sha(x.dest), h, "never written with empty Aadhaar cells");
});
test("changing the date format rewrites the master with real dates and literal slashes", { timeout: 60000 }, async () => {
  const x = await setup(); await book(x.f("a.xlsx"), { SD: [SRC, person(1)] }); await x.u.look(); assert.equal((await load(x.dest)).getWorksheet("SD").getCell("G4").numFmt, "dd-mm-yyyy");
  x.u.set({ ...x.project, sheets: x.project.sheets.map((s) => ({ ...s, columns: s.columns.map((c) => (c.type === "date" ? { ...c, date: "DD/MM/YYYY" } : c)) })) }); await x.u.look();
  const c = (await load(x.dest)).getWorksheet("SD").getCell("G4"); // exceljs drops the backslashes when it reads, so the format is taken from the file by the other reader.
  assert.equal(require("xlsx").readFile(x.dest, { cellNF: true }).Sheets.SD.G4.z, "dd\\/mm\\/yyyy"); assert.ok(c.value instanceof Date); assert.equal(c.value.toISOString().slice(0, 10), "2001-03-05");
});
test("a date column that is narrow in the template is made wide enough for a date; other widths stay", { timeout: 60000 }, async () => {
  const x = await setup(), t = await L.readTemplate(x.project.template); for (const s of Object.values(t.sheets)) { s.widths[6] = 8; s.widths[7] = 8; } x.u.set({ ...x.project, layout: await L.store(x.home, t) });
  await book(x.f("a.xlsx"), { SD: [SRC, person(1)] }); await x.u.look(); const ws = (await load(x.dest)).getWorksheet("SD"); assert.equal(ws.getColumn(7).width, 13); assert.equal(ws.getColumn(8).width, 8);
});

test("replacement and deletion refresh both the template master and the report", async () => {
  const x = await setup(), file = x.f("old.xlsx");
  await book(file, { SD: [SRC, person(1), person(2)] });
  await x.u.look();
  await book(file, { ASD: [SRC, person(3)] });
  await x.u.look();
  const wb = await load(x.dest);
  assert.equal(table(wb.getWorksheet("SD")).length, 0);
  assert.deepEqual(table(wb.getWorksheet("ASD")).map(r => r["Enrollment Number"]), ["DMC00003"]);
  const report = async () => (await load(U.reportOf(x.dest))).getWorksheet("Workbooks");
  assert.equal((await report()).getCell("B2").value, "ASD");
  fs.unlinkSync(file);
  await x.u.look();
  assert.equal((await report()).rowCount, 1);
  assert.equal(table((await load(x.dest)).getWorksheet("ASD")).length, 0);
});

test("old demo rows are replaced by current course rows, pending rows and PDF text", async () => {
  const x = await setup(), old = x.f("demo.xlsx"), pdf = x.f("new.pdf");
  await book(old, { SD: [SRC, person(1)] });
  await x.u.look();
  fs.unlinkSync(old);
  await book(x.f("current.xlsx"), { Sheet1: [[...SRC, "students course name"],
    [...person(2), "Work Integrated Skill Diploma in Automotive Manufacturing"],
    [...person(3), "Work Integrated Advanced Skill Diploma in Automotive Manufacturing"]] });
  await book(x.f("unknown.xlsx"), { Sheet1: [SRC, person(4)] });
  const doc = await require("pdf-lib").PDFDocument.create();
  doc.addPage().drawText("Current evidence");
  fs.writeFileSync(pdf, await doc.save());
  await x.u.look();
  let wb = await load(x.dest);
  assert.deepEqual(table(wb.getWorksheet("SD")).map(r => r["Enrollment Number"]), ["DMC00002"]);
  assert.deepEqual(table(wb.getWorksheet("ASD")).map(r => r["Enrollment Number"]), ["DMC00003"]);
  assert.match(wb.getWorksheet("Pending").getCell("D2").text, /DMC00004/);
  assert.equal(wb.getWorksheet("Documents").getCell("A2").text, "new.pdf");
  await x.u.look();
  wb = await load(x.dest);
  assert.match(wb.getWorksheet("Documents").getCell("D2").text, /Current evidence/);
  fs.unlinkSync(pdf);
  fs.unlinkSync(x.f("current.xlsx"));
  await x.u.look();
  wb = await load(x.dest);
  assert.equal(wb.getWorksheet("Documents"), undefined);
  assert.equal(table(wb.getWorksheet("SD")).length, 0);
  assert.equal(table(wb.getWorksheet("ASD")).length, 0);
  assert.equal(wb.getWorksheet("Pending").rowCount, 2);
  x.u.stop();
});

test("Documents shows one colored row per current PDF, including multi-page files", async () => {
  const x = await setup(p => { p.documentColumn = HEAD[1]; });
  await book(x.f("batch.xlsx"), { SD: [SRC, person(1)], ASD: [SRC, person(2)] });
  for (const name of ["DMC00001.pdf", "OJT_dmc00002.pdf", "DMC000010.pdf"]) {
    const doc = await require("pdf-lib").PDFDocument.create();
    for (let i = 1; i <= 2; i++) doc.addPage().drawText(name + i);
    fs.writeFileSync(x.f(name), await doc.save());
  }
  await x.u.look();
  await x.u.look();
  const sheet = (await load(x.dest)).getWorksheet("Documents");
  assert.equal(sheet.rowCount, 4);
  for (let i = 2; i <= 4; i++) {
    const cell = sheet.getCell("A" + i);
    assert.equal(sheet.getCell("B" + i).value, 2);
    assert.ok(sheet.getCell("D" + i).text.includes(cell.text + "2"));
    assert.equal(cell.fill.fgColor.argb, cell.text === "DMC000010.pdf" ? "FFFFC7CE" : "FFC6EFCE");
    assert.equal(sheet.getCell("B" + i).fill?.fgColor, undefined);
  }
  fs.unlinkSync(x.f("DMC000010.pdf"));
  await x.u.look();
  const updated = (await load(x.dest)).getWorksheet("Documents");
  assert.equal(updated.rowCount, 3);
  assert.ok(!updated.getColumn(1).values.includes("DMC000010.pdf"));
  x.u.stop();
});

test("document checker colors only the selected cells and follows folder changes", async () => {
  const x = await setup(p => { p.documentColumn = HEAD[1]; });
  const folder = path.join(x.out, "Combined Documents");
  fs.mkdirSync(folder);
  const pdf = path.join(folder, "OJT_dmc00001.PDF");
  fs.writeFileSync(pdf, "filename only");
  fs.writeFileSync(path.join(folder, "DMC000020.pdf"), "longer ID");
  await book(x.f("batch.xlsx"), { SD: [SRC, person(1)], ASD: [SRC, person(2)] });
  await x.u.look();
  const color = (wb, sheet, cell = "B4") => wb.getWorksheet(sheet).getCell(cell).fill?.fgColor?.argb;
  let wb = await load(x.dest);
  assert.equal(color(wb, "SD"), "FFC6EFCE");
  assert.equal(color(wb, "ASD"), "FFFFC7CE");
  assert.notEqual(color(wb, "SD", "C4"), "FFC6EFCE");
  fs.renameSync(pdf, path.join(folder, "DMC00002.pdf"));
  await x.u.look();
  wb = await load(x.dest);
  assert.equal(color(wb, "SD"), "FFFFC7CE");
  assert.equal(color(wb, "ASD"), "FFC6EFCE");
  x.u.stop();
});

test("duplicate PDFs keep stable names and unrelated or edited files survive removal", async () => {
  const { collectDocuments } = require("../../electron/workspace/sync/documents.cjs");
  const root = temp(), documentFolder = path.join(root, "copies");
  fs.mkdirSync(documentFolder);
  const out = name => path.join(documentFolder, name);
  fs.writeFileSync(out("proof.pdf"), "unrelated");
  const files = ["one", "two"].map(dir => {
    fs.mkdirSync(path.join(root, dir));
    const file = path.join(root, dir, "proof.pdf");
    fs.writeFileSync(file, dir);
    return { path: file, print: dir };
  });
  const run = (list, prev) => collectDocuments({ sources: [{ path: root }], documentFolder }, list, prev, () => {});
  const first = await run(files);
  assert.equal(await run(files, first), first);
  assert.equal(fs.readFileSync(out("proof (3).pdf"), "utf8"), "two");
  fs.writeFileSync(out("proof (2).pdf"), "edited");
  await run([], first);
  assert.equal(fs.readFileSync(out("proof.pdf"), "utf8"), "unrelated");
  assert.equal(fs.readFileSync(out("proof (2).pdf"), "utf8"), "edited");
  assert.equal(fs.existsSync(out("proof (3).pdf")), false);
});

test("one folder preserves separate PDFs and drops deleted documents", async () => {
  const { PDFDocument } = require("pdf-lib");
  const x = await setup(p => { p.documentFolder = path.join(p.sources[0].path, "finished"); });
  const copies = () => fs.readdirSync(x.project.documentFolder).sort();
  for (const [name, width] of [["b.pdf", 320], ["a.pdf", 280]]) {
    const doc = await PDFDocument.create();
    doc.addPage([width, 500]).drawText("Evidence");
    fs.writeFileSync(x.f(name), await doc.save());
  }
  await book(x.f("batch.xlsx"), { SD: [SRC, person(1)] });
  await x.u.look();
  assert.deepEqual(copies(), ["a.pdf", "b.pdf"]);
  for (const name of copies()) assert.equal(sha(path.join(x.project.documentFolder, name)), sha(x.f(name)));
  const d = await x.u.summary();
  assert.equal(d.documentCount, 2);
  assert.equal(d.summary.workbooks.length, 1);
  assert.equal(d.summary.documentList.length, 2);
  fs.unlinkSync(x.f("a.pdf"));
  await x.u.look();
  assert.deepEqual(copies(), ["b.pdf"]);
  fs.unlinkSync(x.f("b.pdf"));
  await x.u.look();
  assert.deepEqual(copies(), []);
  assert.equal((await x.u.summary()).documentCount, 0);
  assert.equal((await x.u.summary()).summary.documents, 0);
  x.u.stop();
});

test("emergency stop cancels an active scan, blocks retries and permits resume", async () => {
  const x = await setup();
  await book(x.f("batch.xlsx"), { SD: [SRC, person(1)] });
  await x.u.look();
  const original = sha(x.dest);
  await book(x.f("new.xlsx"), { SD: [SRC, person(2)] });
  const run = x.u.look();
  x.u.pause();
  assert.equal((await run).paused, true);
  assert.equal((await x.u.look({ full: true, force: true })).paused, true);
  assert.equal(sha(x.dest), original);
  assert.equal(x.u.status().status, "paused");
  x.u.resume();
  await x.u.look();
  assert.equal((await x.u.summary()).summary.total, 2);
});
