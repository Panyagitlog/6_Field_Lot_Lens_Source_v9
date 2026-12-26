"use strict";
// Core of Master Sync Studio: reading, header detection, classification, mapping, rules, merge, templates.
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const X = require("xlsx");
const S = path.join(__dirname, "../../electron/workspace/sync");
const R = require(S + "/read.cjs"), D = require(S + "/detect.cjs"), M = require(S + "/map.cjs"), V = require(S + "/rules.cjs"), G = require(S + "/merge.cjs"), T = require(S + "/template.cjs");
const F = require("./fixtures.cjs");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sync-core-"));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const project = () => T.sdAsd("Test");
const write = (name, sheets, opts = {}) => { const wb = X.utils.book_new(); for (const [n, rows, extra] of sheets) { const ws = X.utils.aoa_to_sheet(rows); Object.assign(ws, extra || {}); X.utils.book_append_sheet(wb, ws, n); } const f = path.join(tmp, name); X.writeFile(wb, f, opts); return f; };
const HEAD = ["Maxess Code", "Student Name", "Aadhaar Number", "Date of Birth", "Gender", "Mobile", "Program"];
const row = (i, prog) => ["MX" + String(i).padStart(6, "0"), "Student " + i, F.aadhaarOf(F.rng(i + 7)), "05/03/2001", "Male", "9876543210", prog];
const rowsOf = (n, prog, from = 1) => Array.from({ length: n }, (_, i) => row(from + i, typeof prog === "function" ? prog(i) : prog));
const classifyRows = (name, rows, p = project(), extra = {}) => D.classify({ name, hidden: false, rows, merges: [], ...extra }, p, "Company.xlsx");

// ---------------- read ----------------
test("read: xlsx with dates, hidden sheet, merges filled", () => {
  const ws = X.utils.aoa_to_sheet([["Title", null, null], ["A", "B", "C"], [1, null, "x"]]); ws.B3 = { t: "n", v: F.serialOf(2001, 3, 5), z: "dd/mm/yyyy" }; ws["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 2 } }];
  const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, ws, "Data"); X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet([["h"]]), "Hidden"); wb.Workbook = { Sheets: [{ Hidden: 0 }, { Hidden: 1 }] };
  const f = path.join(tmp, "r1.xlsx"); X.writeFile(wb, f); const before = fs.readFileSync(f);
  const { sheets } = R.readWorkbook(f);
  assert.equal(sheets.length, 2); assert.equal(sheets[0].hidden, false); assert.equal(sheets[1].hidden, true);
  assert.deepEqual(sheets[0].rows[0], ["Title", "Title", "Title"]);
  assert.ok(sheets[0].rows[2][1] instanceof Date); assert.equal(sheets[0].rows[2][1].toISOString(), "2001-03-05T00:00:00.000Z");
  assert.equal(sheets[0].merges.length, 1);
  assert.ok(before.equals(fs.readFileSync(f)), "the source file is not changed");
});
test("read: every supported type (xls biff8, xlsb, xlsm, csv)", () => {
  for (const [ext, type] of [["xls", "biff8"], ["xlsb", "xlsb"], ["xlsm", "xlsm"]]) {
    const f = write("t." + ext, [["S", [["Name", "Code"], ["Ravi", 12]]]], { bookType: type });
    const s = R.readWorkbook(f).sheets[0]; assert.equal(s.rows[1][0], "Ravi", ext); assert.equal(s.rows[1][1], 12, ext);
  }
  const csv = path.join(tmp, "t.csv"); fs.writeFileSync(csv, "Aadhaar,DOB\n234567890124,05/03/2001\n");
  const s = R.readWorkbook(csv).sheets[0]; assert.equal(s.rows[1][0], "234567890124"); assert.equal(s.rows[1][1], "05/03/2001", "csv text is not guessed");
});
test("read: damaged, password-protected, missing, unsupported", () => {
  const bad = path.join(tmp, "bad.xlsx"); fs.writeFileSync(bad, "this is not a workbook");
  assert.throws(() => R.readWorkbook(bad), { code: "UNREADABLE" });
  const empty = path.join(tmp, "empty.xlsx"); fs.writeFileSync(empty, "");
  assert.throws(() => R.readWorkbook(empty), { code: "UNREADABLE" });
  const cfb = X.CFB.utils.cfb_new(); X.CFB.utils.cfb_add(cfb, "/EncryptionInfo", Buffer.alloc(64)); X.CFB.utils.cfb_add(cfb, "/EncryptedPackage", Buffer.alloc(64));
  const enc = path.join(tmp, "locked.xlsx"); fs.writeFileSync(enc, X.CFB.write(cfb, { type: "buffer" }));
  assert.throws(() => R.readWorkbook(enc), { code: "PROTECTED" });
  assert.throws(() => R.readWorkbook(path.join(tmp, "nope.xlsx")), { code: "MISSING" });
  assert.throws(() => R.readWorkbook(path.join(tmp, "a.pdf")), { code: "UNREADABLE" });
});
test("read: a locked file (EBUSY) is reported as LOCKED", () => {
  const orig = fs.readFileSync; fs.readFileSync = () => { throw Object.assign(Error("busy"), { code: "EBUSY" }); };
  const f = write("busy.xlsx", [["S", [["a"]]]]);
  try { assert.throws(() => R.readWorkbook(f), { code: "LOCKED" }); } finally { fs.readFileSync = orig; }
});

// ---------------- header ----------------
test("header: title rows, blank row, header on row 4 with merged two-row header", () => {
  const p = project(), c = F.makeCompany(tmp, "Named Co", { layout: "named", rows: 10, seed: 5 });
  const s = R.readWorkbook(c.file).sheets.find((x) => x.name === "Skill Diploma");
  const h = D.findHeader(s.rows, { vocab: D.vocabulary(p) });
  assert.deepEqual(h.rows, [3, 4]); assert.equal(h.row, 4);
  assert.ok(h.names.includes("Mobile No") && h.names.includes("Email ID") && h.names.includes("Maxus Code"), h.names.join());
  assert.ok(h.confidence > 0.5);
  const d = D.dataRows(s.rows, h); assert.equal(d.rows.length, 10); assert.equal(d.repeated.length, 1); assert.equal(d.totals.length, 1); assert.ok(d.blank >= 2);
});
test("header: two-row header where a group label spans columns", () => {
  const rows = [["Report"], [], ["Student", "Student", "Aadhaar", "Contact", "Contact"], ["Name", "Code", "No", "Mobile", "Email"], ["Ravi", "MX1", "234567890124", "9876543210", "r@x.in"], ["Asha", "MX2", "234567890125", "9876543211", "a@x.in"]];
  const h = D.findHeader(rows); assert.deepEqual(h.rows, [2, 3]);
  assert.deepEqual(h.names, ["Student Name", "Student Code", "Aadhaar No", "Mobile", "Email"]);
});
test("header: no header in a number-only sheet", () => { assert.equal(D.findHeader([[1, 2], [3, 4]]).row, -1); assert.equal(D.findHeader([]).row, -1); });

// ---------------- classify ----------------
test("classify: ASD is never classified as SD (names and program values)", () => {
  const p = project();
  for (const name of ["Advanced Skill Diploma", "ASD", "Adv SD", "ASD-2024", "Advance Skill Diploma", "ADVANCED SKILL DIPLOMA"]) {
    const c = classifyRows(name, [HEAD, ...rowsOf(5, "")], p); assert.notEqual(c.kind, "SD", name); assert.equal(c.kind, "ASD", name + ": " + c.reasons.join("; "));
  }
  for (const prog of ["Advanced Skill Diploma", "Advanced Skill Diploma - Mechanical", "Advance Skill Diploma", "ASD"]) assert.equal(D.progOf(prog, p), "ASD", prog);
  for (const prog of ["Skill Diploma", "SD", "Skill Diploma in Electrical"]) assert.equal(D.progOf(prog, p), "SD", prog);
  assert.equal(classifyRows("Data", [HEAD, ...rowsOf(8, "Advanced Skill Diploma")], p).kind, "ASD");
  assert.equal(classifyRows("Skill Diploma", [HEAD, ...rowsOf(8, "Skill Diploma")], p).kind, "SD");
});
test("classify: sheet name and program values that disagree → review", () => {
  const c = classifyRows("SD", [HEAD, ...rowsOf(8, "Advanced Skill Diploma")]); assert.equal(c.kind, "review"); assert.ok(c.reasons.some((r) => /says SD/.test(r)));
});
test("classify: mixed sheet and split", () => {
  const p = project(), rows = [HEAD, ...rowsOf(10, (i) => (i % 2 ? "ASD" : "Skill Diploma")), row(99, "Diploma in Cooking")];
  const c = classifyRows("Student Master", rows, p); assert.equal(c.kind, "mixed"); assert.equal(c.programIndex, 6);
  const s = D.split(rows, c.programIndex, p, c.data.rows);
  assert.equal(s.SD.length, 5); assert.equal(s.ASD.length, 5); assert.deepEqual(s.unknown, [11]);
  for (const i of s.SD) assert.equal(rows[i][6], "Skill Diploma");
  const s2 = D.split(rows, c.programIndex, p); assert.deepEqual(s2, s, "indexes found without classify");
});
test("classify: uncertain → review, never a guess", () => {
  const rows = [HEAD.slice(0, 6), ...rowsOf(6, "").map((r) => r.slice(0, 6))];
  const c = classifyRows("Sheet1", rows); assert.equal(c.kind, "review"); assert.equal(c.guess, null);
  const byFile = D.classify({ name: "Sheet1", rows, merges: [] }, project(), "D:/x/Company_ASD.xlsx"); assert.equal(byFile.kind, "review"); assert.equal(byFile.guess, "ASD");
  const unknownProg = classifyRows("Data", [HEAD, ...rowsOf(6, "Diploma in Cooking")]); assert.equal(unknownProg.kind, "review");
});
test("classify: only one relevant sheet → imported alone, nothing fabricated", () => {
  const c = F.makeCompany(tmp, "Single Co", { layout: "sheet1", rows: 9, seed: 3 }), p = project(), wb = R.readWorkbook(c.file);
  assert.equal(wb.sheets.length, 1); const k = D.classify(wb.sheets[0], p, c.file);
  assert.equal(k.kind, "SD"); assert.equal(k.data.rows.length, 9);
  const s = D.split(wb.sheets[0].rows, k.programIndex, p, k.data.rows); assert.equal(s.ASD.length, 0); assert.equal(s.SD.length, 9);
});
test("classify: summary, hidden list, empty and header-only sheets are irrelevant", () => {
  const set = F.makeCompany(tmp, "Split Co", { layout: "split", rows: 8, seed: 9 }), wb = R.readWorkbook(set.file), p = project();
  for (const s of wb.sheets) { const exp = set.sheets.find((x) => x.name === s.name).kind; assert.equal(D.classify(s, p, set.file).kind, exp, s.name); }
  assert.equal(classifyRows("Empty", []).kind, "irrelevant");
  assert.equal(classifyRows("Head", [HEAD]).kind, "irrelevant");
});
test("classify: approved decision in memory overrides", () => {
  const p = project(); p.memory.sheets["Company.xlsx|Sheet1"] = "ASD";
  const c = classifyRows("Sheet1", [HEAD, ...rowsOf(4, "Skill Diploma")], p); assert.equal(c.kind, "ASD"); assert.equal(c.confidence, 1);
  p.memory.sheets["Company.xlsx|Other"] = { kind: "irrelevant" }; assert.equal(classifyRows("Other", [HEAD, ...rowsOf(4, "SD")], p).kind, "irrelevant");
});
test("classify: whole synthetic set matches the expected kinds (incl. legacy .xls)", () => {
  const set = F.makeSet(path.join(tmp, "set"), 5, 10), p = project();
  assert.ok(set.files.some((f) => f.file.endsWith(".xls")));
  for (const f of set.files) for (const s of R.readWorkbook(f.file).sheets) assert.equal(D.classify(s, p, f.file).kind, f.sheets.find((x) => x.name === s.name).kind, f.name + " / " + s.name);
});
test("classify: generalised to other destinations", () => {
  const p = T.blank("Gen"); p.programColumn = ["Dept"];
  const cols = [{ name: "Emp Code", type: "text", aliases: [] }, { name: "Emp Name", type: "text", aliases: [] }, { name: "Dept", type: "text", aliases: [] }];
  p.sheets = [{ name: "Sales", match: { names: ["sales"], programs: ["sales"], exclude: [] }, columns: cols, key: ["Emp Code"] }, { name: "Ops", match: { names: ["ops", "operations"], programs: ["operations"], exclude: [] }, columns: cols, key: ["Emp Code"] }];
  const rows = [["Emp Code", "Emp Name", "Dept"], ["E1", "A", "Sales"], ["E2", "B", "Operations"], ["E3", "C", "Sales"]];
  const c = D.classify({ name: "Staff", rows }, p); assert.equal(c.kind, "mixed");
  assert.deepEqual(D.split(rows, c.programIndex, p, c.data.rows), { Sales: [1, 3], Ops: [2], unknown: [] });
});

// ---------------- map ----------------
const DEST = () => project().sheets[0].columns;
const by = (m) => Object.fromEntries(m.map((x) => [x.source, x]));
test("map: aliases, normalization and abbreviations", () => {
  const m = by(M.suggest(["Name of the Student", "AADHAR NO.", "D.O.B.", "Maxus  Code", "Mob. No", "E-mail", "Course Name", "Enrolment Dt"], [], DEST()));
  assert.equal(m["Name of the Student"].dest, "Student Name"); assert.equal(m["AADHAR NO."].dest, "Aadhaar Number"); assert.equal(m["D.O.B."].dest, "Date of Birth");
  assert.equal(m["Maxus  Code"].dest, "Maxess Code"); assert.equal(m["Mob. No"].dest, "Mobile"); assert.equal(m["E-mail"].dest, "Email"); assert.equal(m["Course Name"].dest, "Program");
  assert.equal(m["Enrolment Dt"].dest, "Enrollment Date");
  for (const k of ["AADHAR NO.", "D.O.B.", "E-mail"]) assert.equal(m[k].review, false);
});
test("map: Father Name, Mother Mobile, Date of Joining are never matched by similarity", () => {
  const m = by(M.suggest(["Father Name", "Mother Mobile", "Date of Joining", "Guardian Contact No", "Company Email"], [], DEST()));
  for (const k of Object.keys(m)) assert.equal(m[k].dest, null, k + " → " + m[k].dest);
  const both = by(M.suggest(["Father Name", "Student Name", "Mother Mobile", "Mobile"], [], DEST()));
  assert.equal(both["Student Name"].dest, "Student Name"); assert.equal(both["Father Name"].dest, null); assert.equal(both["Mobile"].dest, "Mobile"); assert.equal(both["Mother Mobile"].dest, null);
  assert.equal(by(M.suggest(["Student ID"], [], DEST()))["Student ID"].dest !== "Student Name", true);
});
test("map: one source per destination, best score wins", () => {
  const m = by(M.suggest(["Name", "Student Name"], [], DEST())); assert.equal(m["Student Name"].dest, "Student Name"); assert.equal(m["Name"].dest, null);
  const dests = M.suggest(["Mobile", "Phone", "Contact No"], [], DEST()).map((x) => x.dest).filter(Boolean); assert.deepEqual(dests, ["Mobile"]);
});
test("map: value evidence and fuzzy names (review below 0.85)", () => {
  const samples = Array.from({ length: 10 }, (_, i) => [F.aadhaarOf(F.rng(i + 1)), "x" + i + "@mail.com", "Ravi"]);
  const m = M.suggest(["Col1", "Col2", "Col3"], samples, DEST());
  assert.equal(m[0].dest, "Aadhaar Number"); assert.equal(m[0].review, true); assert.ok(m[0].confidence < 0.85);
  assert.equal(m[1].dest, "Email"); assert.equal(m[1].review, true);
  const fz = by(M.suggest(["Studnt Nam"], [], DEST()))["Studnt Nam"]; assert.equal(fz.dest, "Student Name"); assert.equal(fz.review, true);
  const wrong = M.suggest(["Date of Birth"], Array.from({ length: 10 }, (_, i) => ["a" + i + "@x.com"]), DEST()); assert.equal(wrong[0].dest, "Date of Birth"); assert.ok(wrong[0].confidence < 0.85, "values that do not fit lower the confidence");
});
test("map: approved mappings are reused, including 'leave unmapped'", () => {
  const m = by(M.suggest(["Stu Nm", "Name"], [], DEST(), { "Stu Nm": "Student Name", Name: null }));
  assert.equal(m["Stu Nm"].dest, "Student Name"); assert.equal(m["Stu Nm"].confidence, 1); assert.equal(m["Name"].dest, null);
  assert.equal(M.norm("D.O.B."), "date birth"); assert.equal(M.norm("Aadhar No."), "aadhaar no");
});

// ---------------- rules: Aadhaar ----------------
const AAD = { name: "Aadhaar Number", type: "aadhaar" };
const valid = F.aadhaarOf(F.rng(42));
test("aadhaar: every case", () => {
  const ok = (v, ctx) => V.applyColumn(v, AAD, ctx), err = (v, re, ctx) => { const r = ok(v, ctx); assert.equal(r.ok, false, String(v)); if (re) assert.match(r.issues[0].message, re); return r; };
  assert.equal(ok(valid).value, Number(valid)); assert.equal(ok(Number(valid)).value, Number(valid));
  assert.equal(ok(valid.slice(0, 4) + " " + valid.slice(4, 8) + " " + valid.slice(8)).value, Number(valid));
  assert.equal(ok(valid.slice(0, 4) + "-" + valid.slice(4, 8) + "-" + valid.slice(8)).value, Number(valid));
  assert.equal(ok("'" + valid).value, Number(valid));
  for (const b of [null, undefined, "", "   "]) { const r = err(b, /missing/); assert.equal(r.value, null, "blank never becomes 0"); }
  err("23456789012", /11 digits/); err("2345678901234", /13 digits/); err("ABCD12345678", /letters/); err("2345 6789 012X", /letters/);
  err(234567890123.5, /decimals/); err("234567890123.0", /decimals|dot/); err("2.34568E+11", /scientific/); err("2.34568e11", /scientific/);
  err("123456789012", /start with 0 or 1/); err("012345678901", /start/);
  assert.equal(ok("0").value, 0); assert.equal(ok(0).value, 0); err("0", /not allowed/, { aadhaar: { zero: false } });
  const w = valid.slice(0, 11) + ((+valid[11] + 1) % 10);
  assert.equal(ok(w).ok, true, "Verhoeff is off by default"); err(w, /Verhoeff/, { aadhaar: { verhoeff: true } }); assert.equal(ok(valid, { aadhaar: { verhoeff: true } }).ok, true);
  const big = ok(Number(valid)); assert.ok(Number.isSafeInteger(big.value) && String(big.value).length === 12, "stored as an exact number");
  assert.ok(!JSON.stringify(err("23456789012").issues).includes("23456789012"), "messages never contain the number");
});
test("verhoeff: known numbers", () => {
  assert.equal(V.verhoeff("2363"), true); assert.equal(V.verhoeff("2364"), false); assert.equal(V.verhoeffDigit("236"), 3);
  assert.equal(V.verhoeff("12340"), true); assert.equal(V.verhoeffDigit("1234"), 0);
  for (let i = 0; i < 200; i++) { const a = F.aadhaarOf(F.rng(i + 100)); assert.equal(V.verhoeff(a), true, a); for (let k = 0; k < 12; k++) { const t = a.slice(0, k) + ((+a[k] + 1) % 10) + a.slice(k + 1); assert.equal(V.verhoeff(t), false, "a single changed digit is caught"); } }
  assert.equal(V.verhoeff("12a4"), false);
});
test("mask", () => {
  assert.equal(V.mask("234567891234", "aadhaar"), "XXXX XXXX 1234"); assert.equal(V.mask(234567891234, "aadhaar"), "XXXX XXXX 1234"); assert.equal(V.mask("2345 6789 1234"), "XXXX XXXX 1234");
  assert.equal(V.mask("98765", "aadhaar"), "X8765"); assert.equal(V.mask(null), ""); assert.equal(V.mask("9876543210", "mobile"), "XXXXXX3210"); assert.equal(V.mask("ravi@x.in", "email"), "r***@x.in");
});

// ---------------- rules: dates ----------------
const iso = (v, o) => { const d = V.parseDate(v, o); return d && d.toISOString(); };
test("dates: every form, UTC midnight", () => {
  const E = "2001-03-05T00:00:00.000Z";
  for (const v of ["05/03/2001", "5-3-2001", "2001-03-05", "05.03.2001", "5 Mar 2001", "5-Mar-2001", "05 March 2001", "March 5 2001", "Mar 5, 2001", "5th March 2001", "2001/03/05", "20010305", "05/03/2001 00:00:00", "2001-03-05T10:20:00Z", "05/03/01"]) assert.equal(iso(v), E, v);
  assert.equal(iso(F.serialOf(2001, 3, 5)), E); assert.equal(iso(String(F.serialOf(2001, 3, 5))), E, "serial typed as text"); assert.equal(iso(F.serialOf(2001, 3, 5) + 0.75), E, "time is dropped");
  assert.equal(iso(new Date(Date.UTC(2001, 2, 5))), E); assert.equal(iso(new Date(2001, 2, 5)), E, "local midnight keeps its day");
  assert.equal(iso("03/05/2001", "MDY"), E); assert.equal(iso("05/03/2001", "DMY"), E); assert.equal(iso("25/03/2001", "MDY"), "2001-03-25T00:00:00.000Z", "a day over 12 is never a month");
  assert.equal(iso("03/25/2001", "DMY"), "2001-03-25T00:00:00.000Z");
});
test("dates: Excel 1900 system and its leap-year bug", () => {
  assert.equal(iso(1), "1900-01-01T00:00:00.000Z"); assert.equal(iso(59), "1900-02-28T00:00:00.000Z"); assert.equal(V.parseDate(60), null, "29 Feb 1900 never existed"); assert.equal(iso(61), "1900-03-01T00:00:00.000Z");
  assert.equal(iso(36951), "2001-03-01T00:00:00.000Z"); assert.equal(iso(45658), "2025-01-01T00:00:00.000Z"); assert.equal(V.parseDate(0), null); assert.equal(V.parseDate(-5), null);
});
test("dates: invalid values are errors", () => {
  for (const v of ["31/02/2001", "29/02/2001", "32/01/2001", "13/13/2001", "2001-02-30", "31 Feb 2001", "hello", "Marchy 5 2001", true]) assert.equal(V.parseDate(v), null, String(v));
  assert.equal(iso("29/02/2000"), "2000-02-29T00:00:00.000Z");
  const col = { name: "Date of Birth", type: "date" }, r = V.applyColumn("31/02/2001", col); assert.equal(r.ok, false); assert.match(r.issues[0].message, /does not exist/);
  const lim = V.applyColumn("01/01/1940", col, { dates: { order: "DMY", min: "1950-01-01" } }); assert.equal(lim.ok, false); assert.match(lim.issues[0].message, /before 01\/01\/1950/);
  assert.equal(V.applyColumn(null, { ...col, required: true }).ok, false); assert.equal(V.applyColumn(null, col).ok, true);
});

// ---------------- rules: other types and rules ----------------
test("rules: text, case, number, integer, email, mobile, bool", () => {
  const t = (v, c, ctx) => V.applyColumn(v, { name: "X", ...c }, ctx);
  assert.equal(t("  ravi   kumar ", { type: "text" }).value, "ravi kumar");
  assert.equal(t("ravi kumar", { type: "text", rules: [{ do: "case", to: "title" }] }).value, "Ravi Kumar");
  assert.equal(t("mx001", { type: "text", rules: [{ do: "case", to: "upper" }] }).value, "MX001"); assert.equal(t("ABC", { type: "text", rules: [{ do: "case", to: "lower" }] }).value, "abc");
  assert.equal(t("₹ 1,20,000", { type: "number" }).value, 120000); assert.equal(t("abc", { type: "number" }).ok, false);
  assert.equal(t("12", { type: "integer" }).value, 12); assert.equal(t(12.5, { type: "integer" }).ok, false);
  assert.equal(t(" Ravi@Mail.COM ", { type: "email" }).value, "ravi@mail.com"); assert.equal(t("ravi@", { type: "email" }).ok, false);
  for (const v of ["9876543210", 9876543210, "+91 98765 43210", "+919876543210", "919876543210", "09876543210", "98765-43210"]) assert.equal(t(v, { type: "mobile" }).value, "9876543210", String(v));
  for (const v of ["5876543210", "987654321", "98765432101", "+1 9876543210", "98765abc10"]) assert.equal(t(v, { type: "mobile" }).ok, false, String(v));
  assert.equal(t("Yes", { type: "bool" }).value, true); assert.equal(t("maybe", { type: "bool" }).ok, false);
});
test("rules: regex, allowed, map, range, length, required, default", () => {
  const t = (v, c) => V.applyColumn(v, { name: "X", type: "text", ...c });
  assert.equal(t("MX123456", { rules: [{ do: "regex", pattern: "^MX\\d{6}$" }] }).ok, true); assert.equal(t("AB1", { rules: [{ do: "regex", pattern: "^MX\\d{6}$" }] }).ok, false);
  assert.equal(t("male", { rules: [{ do: "allowed", values: ["Male", "Female"] }] }).value, "Male"); assert.equal(t("X", { rules: [{ do: "allowed", values: ["Male", "Female"] }] }).ok, false);
  const g = project().sheets[0].columns.find((c) => c.name === "Gender"); assert.equal(V.applyColumn("F", g).value, "Female"); assert.equal(V.applyColumn("m", g).value, "Male");
  assert.equal(V.applyColumn(5, { name: "N", type: "number", rules: [{ do: "range", min: 1, max: 4 }] }).ok, false); assert.equal(V.applyColumn(3, { name: "N", type: "number", rules: [{ do: "range", min: 1, max: 4 }] }).ok, true);
  assert.equal(V.applyColumn("01/01/1949", { name: "D", type: "date", rules: [{ do: "range", min: "1950-01-01" }] }).ok, false);
  assert.equal(t("ab", { rules: [{ do: "length", min: 3 }] }).ok, false); assert.equal(t("abcd", { rules: [{ do: "length", max: 3, severity: "warning" }] }).ok, true);
  assert.equal(t("", { rules: [{ do: "required" }] }).ok, false);
  const d = t(null, { default: "B1" }); assert.equal(d.value, "B1"); assert.equal(d.issues[0].severity, "warning");
  assert.equal(t(null, {}).value, null, "no default without an explicit one");
  assert.equal(V.applyColumn(null, { name: "A", type: "aadhaar", default: 0 }).value, null, "Aadhaar is never defaulted");
});
test("rules: cross-column, when, formula, full row", () => {
  const sheet = project().sheets[0];
  const raw = { "Maxess Code": "mx1", "Student Name": "ravi", "Aadhaar Number": valid, "Date of Birth": "05/03/2001", Gender: "M", Mobile: "9876543210", Email: "", Company: "A", Program: "SD", "Enrollment Date": "01/01/2000", Batch: "" };
  const r = V.row(raw, sheet); assert.equal(r.ok, false); assert.ok(r.issues.some((i) => i.column === "Enrollment Date" && i.rule === "cross"));
  assert.equal(r.record["Maxess Code"], "MX1"); assert.equal(r.record["Student Name"], "Ravi"); assert.ok(r.record["Date of Birth"] instanceof Date);
  assert.equal(V.row({ ...raw, "Enrollment Date": "01/06/2023" }, sheet).ok, true);
  const s2 = { columns: [{ name: "Program", type: "text" }, { name: "Batch", type: "text", rules: [{ do: "when", if: { column: "Program", op: "=", value: "ASD" }, then: { do: "required" } }] }, { name: "Age", type: "text", formula: "=DATEDIF([Date of Birth],TODAY(),\"y\")" }] };
  const v = V.validateRow({ Program: "asd", Batch: null }, s2); assert.equal(v.issues.length, 1); assert.equal(v.issues[0].column, "Batch"); assert.deepEqual(v.record.Age, { formula: s2.columns[2].formula });
  assert.equal(V.validateRow({ Program: "SD", Batch: null }, s2).issues.length, 0);
  const s3 = { columns: [{ name: "P", type: "text" }, { name: "Q", type: "text", rules: [{ do: "when", if: { column: "P", op: "in", values: ["a", "b"] }, then: [{ do: "allowed", values: ["x"] }] }] }] };
  assert.equal(V.validateRow({ P: "A", Q: "y" }, s3).issues.length, 1); assert.equal(V.validateRow({ P: "c", Q: "y" }, s3).issues.length, 0);
  const src = fs.readFileSync(path.join(S, "rules.cjs"), "utf8"); assert.ok(!/\beval\(|new Function/.test(src), "no eval");
});

// ---------------- merge ----------------
const L = (file, row, mtime = 0) => ({ file, sheet: "SD", row, mtime });
test("merge: keyOf normalizes and refuses blanks and a name-only key", () => {
  assert.equal(G.keyOf({ "Maxess Code": "  mx001 " }, ["Maxess Code"]), "mx001");
  assert.equal(G.keyOf({ A: "X", B: new Date(Date.UTC(2001, 2, 5)) }, ["A", "B"]), "x\u001f2001-03-05");
  assert.equal(G.keyOf({ A: "X", B: " " }, ["A", "B"]), null); assert.equal(G.keyOf({}, "A"), null);
  assert.throws(() => G.keyOf({ "Student Name": "Ravi" }, ["Student Name"]), { code: "KEY" });
  assert.throws(() => G.plan(new Map(), [], { key: ["Name"] }), { code: "KEY" });
  assert.equal(G.keyOf({ "Student Name": "Ravi", DOB: 1 }, ["Student Name", "DOB"]), "ravi\u001f1", "a name with another column is allowed");
});
test("merge: modes append / update / upsert / full, unchanged by hash", () => {
  const rec = (k, v) => ({ "Maxess Code": k, Mobile: v }), existing = new Map([["a", { record: rec("A", "1"), lineage: L("f1", 2) }], ["b", { record: rec("B", "2"), lineage: L("f1", 3) }], ["z", rec("Z", "9")]]);
  const inc = [{ key: "a", record: rec("A", "1"), lineage: L("f1", 2) }, { key: "b", record: rec("B", "22"), lineage: L("f1", 3) }, { key: "c", record: rec("C", "3"), lineage: L("f1", 4) }, { key: null, record: rec("", "4"), lineage: L("f1", 5) }];
  const up = G.plan(existing, inc, { mode: "upsert" });
  assert.deepEqual(up.unchanged, ["a"]); assert.deepEqual(up.upserts.map((u) => [u.key, u.action]), [["b", "update"], ["c", "insert"]]); assert.equal(up.missingKey.length, 1);
  assert.deepEqual(up.upserts[0].changes, [{ field: "Mobile", from: "2", to: "22" }]); assert.equal(up.upserts[1].lineage.row, 4, "lineage passes through"); assert.deepEqual(up.absent, []);
  assert.deepEqual(G.plan(existing, inc, { mode: "append" }).upserts.map((u) => u.key), ["c"]);
  assert.deepEqual(G.plan(existing, inc, { mode: "update" }).upserts.map((u) => u.key), ["b"]);
  assert.deepEqual(G.plan(existing, inc, { mode: "full" }).absent, ["z"]);
  assert.equal(G.hash({ a: 1, b: "x" }), G.hash({ b: "x", a: 1 })); assert.notEqual(G.hash({ a: 1 }), G.hash({ a: "1" })); assert.equal(G.hash({ a: 1, _row: 5 }), G.hash({ a: 1 }));
});
test("merge: duplicates within incoming — flag, first, latest, priority", () => {
  const a = { key: "k", record: { C: "K", Mobile: "1" }, lineage: L("D:/share/CompanyA.xlsx", 2, 100) }, b = { key: "k", record: { C: "K", Mobile: "2" }, lineage: L("D:/share/HO/CompanyB.xlsx", 9, 200) }, same = { key: "s", record: { C: "S" }, lineage: L("x", 1) };
  const flag = G.plan(new Map(), [a, b, same, { ...same, lineage: L("y", 1) }], { duplicates: "flag" });
  assert.equal(flag.duplicates.length, 2); assert.equal(flag.conflicts.length, 1); assert.deepEqual(flag.conflicts[0].fields.map((f) => f.field), ["Mobile"]); assert.equal(flag.conflicts[0].fields[0].values[1].lineage.row, 9);
  assert.deepEqual(flag.upserts.map((u) => u.key), ["s"], "a flagged conflict is not imported; identical copies are");
  assert.equal(G.plan(new Map(), [a, b], { duplicates: "first" }).upserts[0].record.Mobile, "1");
  assert.equal(G.plan(new Map(), [a, b], { duplicates: "latest" }).upserts[0].record.Mobile, "2");
  assert.equal(G.plan(new Map(), [a, b], { duplicates: "priority", priority: ["*/HO/*"] }).upserts[0].record.Mobile, "2");
  assert.equal(G.plan(new Map(), [a, b], { duplicates: "priority", priority: ["companya"] }).upserts[0].record.Mobile, "1");
  assert.equal(G.plan(new Map(), [{ ...a, record: { C: "k ", Mobile: "1" } }, a], { duplicates: "flag" }).conflicts.length, 0, "case and spaces are no conflict");
});
test("merge: a master from another file takes part in the duplicate check", () => {
  const existing = new Map([["k", { record: { C: "K", Mobile: "1" }, lineage: L("A.xlsx", 2) }]]), inc = [{ key: "k", record: { C: "K", Mobile: "2" }, lineage: L("B.xlsx", 5) }];
  const flag = G.plan(existing, inc, { duplicates: "flag" }); assert.equal(flag.conflicts.length, 1); assert.equal(flag.upserts.length, 0);
  assert.deepEqual(G.plan(existing, inc, { duplicates: "first" }).unchanged, ["k"]);
  assert.equal(G.plan(existing, [{ ...inc[0], lineage: L("A.xlsx", 2) }], { duplicates: "flag" }).upserts[0].action, "update", "the same file updates its own row");
});
test("merge: synthetic set with cross-file duplicates and a conflict", () => {
  const set = F.makeSet(path.join(tmp, "dups"), 3, 10), p = project(), inc = [];
  for (const f of set.files) for (const s of R.readWorkbook(f.file).sheets) {
    const c = D.classify(s, p, f.file); if (c.kind !== "SD" && c.kind !== "mixed") continue;
    const m = M.suggest(c.header.names, c.data.rows.slice(0, 200).map((i) => s.rows[i]), p.sheets[0].columns);
    for (const i of c.kind === "mixed" ? D.split(s.rows, c.programIndex, p, c.data.rows).SD : c.data.rows) { const raw = {}; for (const x of m) if (x.dest) raw[x.dest] = s.rows[i][x.index]; const r = V.row(raw, p.sheets[0], p); inc.push({ key: G.keyOf(r.record, p.sheets[0].key), record: r.record, lineage: { file: f.file, sheet: s.name, row: i + 1 } }); }
  }
  const plan = G.plan(new Map(), inc, { mode: "upsert", duplicates: "flag" });
  assert.equal(plan.duplicates.length, 2, JSON.stringify(plan.conflicts.map((c) => c.fields))); assert.equal(plan.conflicts.length, 1, JSON.stringify(plan.conflicts.map((c) => c.fields))); assert.deepEqual(plan.conflicts[0].fields.map((f) => f.field), ["Mobile"]);
});

// ---------------- validate every fixture row ----------------
test("fixtures: each damaged Aadhaar and date is caught, valid rows pass", () => {
  const c = F.makeCompany(tmp, "Check Co", { layout: "split", rows: 12, seed: 21 }), p = project(), s = R.readWorkbook(c.file).sheets[0], k = D.classify(s, p, c.file);
  const m = M.suggest(k.header.names, [], p.sheets[0].columns), col = (n) => m.find((x) => x.dest === n).index;
  const byCode = new Map(c.students.map((x) => [x.code, x]));
  for (const i of k.data.rows) {
    const st = byCode.get(s.rows[i][col("Maxess Code")]); assert.ok(st);
    assert.equal(V.applyColumn(s.rows[i][col("Aadhaar Number")], p.sheets[0].columns[2], p).ok, st.aadhaarOk, st.code + " aadhaar " + st.aadhaarBad);
    const dob = V.applyColumn(s.rows[i][col("Date of Birth")], p.sheets[0].columns[3], p); assert.equal(dob.ok, st.dobOk, st.code + " dob " + s.rows[i][col("Date of Birth")]);
    if (st.dobOk) assert.equal(dob.value.toISOString().slice(0, 10), st.dob.map((x, j) => String(x).padStart(j ? 2 : 4, "0")).join("-"));
  }
});

// ---------------- template ----------------
test("template: sdAsd and blank projects", () => {
  const p = T.sdAsd("Pune"); assert.equal(p.name, "Pune"); assert.deepEqual(p.sheets.map((s) => s.name), ["SD", "ASD"]);
  for (const s of p.sheets) { assert.deepEqual(s.key, ["Maxess Code"]); assert.equal(s.columns.find((c) => c.type === "aadhaar").format, "0"); assert.equal(s.columns.find((c) => c.name === "Date of Birth").format, "dd/mm/yyyy"); }
  assert.ok(p.sheets[0].match.exclude.includes("advanced")); assert.ok(p.memory && p.memory.sheets && p.memory.mappings); assert.equal(p.aadhaar.zero, true);
  assert.notEqual(T.sdAsd("a").id, T.sdAsd("a").id); assert.deepEqual(T.blank("B").sheets, []);
});
test("template: importTemplate reads headers, formats and widths with exceljs", async () => {
  const ExcelJS = require("exceljs"), wb = new ExcelJS.Workbook(), ws = wb.addWorksheet("SD"), f = path.join(tmp, "tpl.xlsx");
  ws.addRow(["Combined Master"]); ws.addRow([]); ws.addRow(["Maxess Code", "Student Name", "Aadhaar Number", "Date of Birth", "Fees"]);
  ws.getColumn(2).width = 30; ws.getColumn(3).numFmt = "0"; ws.getColumn(4).numFmt = "dd/mm/yyyy"; ws.getColumn(5).numFmt = "#,##0.00";
  ws.addRow(["MX1", "Ravi", 234567890124, new Date(Date.UTC(2001, 2, 5)), 10]);
  wb.addWorksheet("Hidden", { state: "hidden" }).addRow(["x", "y"]);
  await wb.xlsx.writeFile(f);
  const t = await T.importTemplate(f); assert.equal(t.sheets.length, 1); const s = t.sheets[0];
  assert.equal(s.name, "SD"); assert.equal(s.header, 3); assert.deepEqual(s.columns.map((c) => c.name), ["Maxess Code", "Student Name", "Aadhaar Number", "Date of Birth", "Fees"]);
  assert.equal(s.columns[1].width, 30); assert.equal(s.columns[2].format, "0"); assert.equal(s.columns[2].type, "aadhaar"); assert.equal(s.columns[3].type, "date"); assert.equal(s.columns[4].type, "number");
  await assert.rejects(T.importTemplate(path.join(tmp, "x.xls")), { code: "UNREADABLE" });
});

// ---------------- performance ----------------
test("performance: 20,000 rows classify and validate quickly", () => {
  const p = project(), rows = [HEAD, ...rowsOf(20000, (i) => (i % 2 ? "ASD" : "SD"))], t0 = Date.now();
  const c = classifyRows("Master", rows, p); assert.equal(c.kind, "mixed"); const s = D.split(rows, c.programIndex, p, c.data.rows); assert.equal(s.SD.length + s.ASD.length, 20000);
  const cols = p.sheets[0].columns; for (const i of c.data.rows) for (let k = 0; k < 6; k++) V.applyColumn(rows[i][k], cols.find((x) => x.name === HEAD[k]), p);
  assert.ok(Date.now() - t0 < 8000, "took " + (Date.now() - t0) + " ms");
});
