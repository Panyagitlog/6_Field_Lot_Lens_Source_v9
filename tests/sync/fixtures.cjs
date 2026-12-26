"use strict";
// Synthetic company masters for the sync tests. Deterministic (seeded), so every run builds the same workbooks.
// makeCompany(dir, name, opts) → { file, name, layout, sheets: [{ name, kind, hidden }], students: [...] }
// makeSet(dir, count, rowsPerSheet) → { files: [company...], students: [...] }
const fs = require("node:fs"), path = require("node:path");
const X = require("xlsx");
const { verhoeffDigit } = require("../../electron/workspace/sync/rules.cjs");

function rng(seed) { let a = seed >>> 0 || 1; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const seedOf = (s) => { let h = 2166136261; for (const ch of String(s)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; };
const FIRST = ["Aarav", "Vivaan", "Aditya", "Vihaan", "Arjun", "Sai", "Reyansh", "Ayaan", "Krishna", "Ishaan", "Ananya", "Diya", "Priya", "Kavya", "Sneha", "Pooja", "Riya", "Meera", "Neha", "Sakshi", "Rahul", "Rohit", "Amit", "Suresh", "Kiran"];
const LAST = ["Sharma", "Patil", "Deshmukh", "Kulkarni", "Joshi", "Pawar", "Shinde", "Jadhav", "More", "Gaikwad", "Verma", "Singh", "Yadav", "Gupta", "Nair", "Reddy"];
const SD_P = ["Skill Diploma", "SD", "Skill Diploma - Mechanical", "Skill Diploma in Electrical"], ASD_P = ["Advanced Skill Diploma", "ASD", "Advanced Skill Diploma - Mechanical", "Advance Skill Diploma"];
const serialOf = (y, m, d) => (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 864e5;
const pad = (n, w) => String(n).padStart(w, "0");
let SEQ = 0;

/** A valid Aadhaar-like number: 12 digits, first 2-9, correct Verhoeff check digit. Not a real person's number. */
function aadhaarOf(r) { let s = String(2 + Math.floor(r() * 8)); for (let i = 0; i < 10; i++) s += Math.floor(r() * 10); return s + verhoeffDigit(s); }
function student(r, dest, company) {
  const f = FIRST[Math.floor(r() * FIRST.length)], l = LAST[Math.floor(r() * LAST.length)], y = 1996 + Math.floor(r() * 10), m = 1 + Math.floor(r() * 12), d = 1 + Math.floor(r() * 28);
  return { code: "MX" + pad(++SEQ, 6), name: f + " " + l, father: FIRST[Math.floor(r() * FIRST.length)] + " " + l, aadhaar: aadhaarOf(r), dob: [y, m, d], gender: r() < 0.5 ? "Male" : "F",
    mobile: String(6 + Math.floor(r() * 4)) + pad(Math.floor(r() * 1e9), 9), email: (f + "." + l + SEQ).toLowerCase() + "@example.com", company, dest,
    program: (dest === "SD" ? SD_P : ASD_P)[Math.floor(r() * 4)], enrol: [2022 + Math.floor(r() * 3), 1 + Math.floor(r() * 12), 1 + Math.floor(r() * 28)], batch: "B" + (1 + Math.floor(r() * 9)), aadhaarOk: true, dobOk: true };
}

// Damaged values, one per row position, so the tests know exactly what to expect.
const BAD_AADHAAR = [["blank", null], ["11 digits", "23456789012"], ["letters", "ABCD12345678"], ["decimals", 234567890123.5], ["scientific", "2.34568E+11"], ["zero", "0"]];
function aadhaarCell(s, i, bad) {
  if (bad && i < BAD_AADHAAR.length) { const [why, v] = BAD_AADHAAR[i]; s.aadhaarBad = why; s.aadhaarOk = why === "zero"; return v === null ? null : typeof v === "number" ? { t: "n", v } : { t: "s", v }; }
  return i % 3 === 0 ? { t: "s", v: s.aadhaar.replace(/(\d{4})(?=\d)/g, "$1 ") } : { t: "n", v: Number(s.aadhaar), z: "0" };
}
function dateCell(s, i, bad, key = "dob") {
  const [y, m, d] = s[key], k = (i + (bad ? 0 : 1)) % 8;
  if (bad && key === "dob" && i === 7) { s.dobOk = false; s.dobBad = "31/02"; return { t: "s", v: "31/02/" + y }; }
  switch (k) {
    case 0: return { t: "n", v: serialOf(y, m, d), z: "dd/mm/yyyy" };
    case 1: return { t: "n", v: serialOf(y, m, d) };
    case 2: return { t: "s", v: pad(d, 2) + "/" + pad(m, 2) + "/" + y };
    case 3: return { t: "s", v: d + "-" + m + "-" + y };
    case 4: return { t: "s", v: y + "-" + pad(m, 2) + "-" + pad(d, 2) };
    case 5: return { t: "s", v: d + " " + ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1] + " " + y };
    case 6: return { t: "s", v: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][m - 1] + " " + d + " " + y };
    default: return { t: "s", v: pad(d, 2) + "." + pad(m, 2) + "." + y };
  }
}

const COLS = {
  standard: [["Maxess Code", "code"], ["Student Name", "name"], ["Aadhaar Number", "aadhaar"], ["Date of Birth", "dob"], ["Gender", "gender"], ["Mobile", "mobile"], ["Email", "email"], ["Company", "company"], ["Program", "program"], ["Enrollment Date", "enrol"], ["Batch", "batch"]],
  alias: [["Maxus Code", "code"], ["Candidate Name", "name"], ["Father Name", "father"], ["Aadhar No", "aadhaar"], ["D.O.B", "dob"], ["Sex", "gender"], ["Mobile No", "mobile"], ["Email ID", "email"], ["Course", "program"], ["Date of Enrolment", "enrol"], ["Batch No", "batch"]],
  mixed: [["Sr No", "serial"], ["Full Name", "name"], ["Maxess ID", "code"], ["Programme", "program"], ["UID Number", "aadhaar"], ["Birth Date", "dob"], ["Phone", "mobile"], ["Mother Mobile", "mother"], ["Mail ID", "email"], ["Employer", "company"], ["Registration Date", "enrol"], ["Cohort", "batch"], ["Date of Joining", "join"]],
};
function value(s, key, i, bad, r) {
  switch (key) {
    case "aadhaar": return aadhaarCell(s, i, bad);
    case "dob": return dateCell(s, i, bad, "dob");
    case "enrol": return dateCell(s, i + 3, false, "enrol");
    case "join": return { t: "n", v: serialOf(s.enrol[0], s.enrol[1], s.enrol[2]) + 5, z: "dd/mm/yyyy" };
    case "serial": return { t: "n", v: i + 1 };
    case "mother": return { t: "s", v: "9" + pad(Math.floor(r() * 1e9), 9) };
    case "mobile": return i % 4 === 1 ? { t: "s", v: "+91 " + s.mobile } : { t: "n", v: Number(s.mobile) };
    default: { const v = s[key]; return v === null || v === undefined ? null : { t: typeof v === "number" ? "n" : "s", v }; }
  }
}

/** A worksheet from cell rows (null = empty cell), with merges. */
function sheet(rows, merges = []) {
  const ws = {}; let w = 0;
  rows.forEach((row, r) => (row || []).forEach((c, k) => { if (c === null || c === undefined) return; const cell = typeof c === "object" ? c : { t: typeof c === "number" ? "n" : "s", v: c }; ws[X.utils.encode_cell({ r, c: k })] = cell; w = Math.max(w, k + 1); }));
  ws["!ref"] = X.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(0, rows.length - 1), c: Math.max(0, w - 1) } });
  if (merges.length) ws["!merges"] = merges; return ws;
}
function table(students, cols, start, bad, r, opts = {}) {
  const rows = [];
  students.forEach((s, i) => {
    if (opts.blankEvery && i && i % opts.blankEvery === 0) rows.push([]);
    if (opts.repeatEvery && i && i % opts.repeatEvery === 0) rows.push(opts.header);
    rows.push(cols.map(([, key]) => value(s, key, i, bad, r)));
  });
  return rows;
}

/**
 * makeCompany(dir, name, opts) → { file, name, layout, sheets: [{ name, kind, hidden }], students }
 * opts: { layout: "split"|"named"|"mixed"|"sheet1"|"legacy", rows: 12, seed, invalid: true, reuse: [students to repeat (duplicates across files)] }
 * students[i]: { code, name, aadhaar, dest: "SD"|"ASD", sheet, aadhaarOk, aadhaarBad, dobOk, dobBad, ... }
 */
function makeCompany(dir, name, opts = {}) {
  const layout = opts.layout || "split", n = opts.rows || 12, r = rng(opts.seed ?? seedOf(name + layout)), bad = opts.invalid !== false, company = name + " Pvt Ltd";
  fs.mkdirSync(dir, { recursive: true });
  const make = (dest, k) => Array.from({ length: k }, () => student(r, dest, company));
  const sd = make("SD", n), asd = make("ASD", n), wb = X.utils.book_new(), sheets = [], put = (title, ws, kind, list, hidden = false) => { X.utils.book_append_sheet(wb, ws, title); sheets.push({ name: title, kind, hidden }); for (const s of list) s.sheet = title; };
  for (const s of opts.reuse || []) { const copy = { ...s, company: s.company }; (s.dest === "SD" ? sd : asd).push(copy); }
  const head = (cols) => cols.map(([h]) => h);
  if (layout === "split" || layout === "legacy") {
    const cols = COLS.standard, names = layout === "legacy" ? ["SD Students", "ASD Students"] : ["SD", "ASD"];
    put(names[0], sheet([head(cols), ...table(sd, cols, 1, bad, r)]), "SD", sd);
    put(names[1], sheet([head(cols), ...table(asd, cols, 1, false, r, { blankEvery: 5 })]), "ASD", asd);
    if (layout === "split") {
      put("Summary", sheet([["Program", "Count of Students"], ["Skill Diploma", sd.length], ["Advanced Skill Diploma", asd.length], ["Grand Total", sd.length + asd.length]]), "irrelevant", []);
      put("Lists", sheet([["Gender", "Batch"], ["Male", "B1"], ["Female", "B2"], ["Other", "B3"]]), "irrelevant", [], true);
    }
  } else if (layout === "named") {
    const cols = COLS.alias, top = cols.map(([h]) => (h === "Mobile No" || h === "Email ID" ? "Contact Details" : h)), merges = [{ s: { r: 0, c: 0 }, e: { r: 0, c: cols.length - 1 } }, { s: { r: 1, c: 0 }, e: { r: 1, c: 5 } }];
    cols.forEach(([h], c) => { if (h !== "Mobile No" && h !== "Email ID") merges.push({ s: { r: 3, c }, e: { r: 4, c } }); });
    const ci = cols.findIndex(([h]) => h === "Mobile No"); merges.push({ s: { r: 3, c: ci }, e: { r: 3, c: ci + 1 } });
    // Only the top-left cell of a merge carries a value, as Excel saves it.
    const up = top.map((h, c) => (c === ci + 1 ? null : h)), low = cols.map(([h]) => (h === "Mobile No" || h === "Email ID" ? h : null));
    const build = (list, b) => sheet([[company + " - Student List"], ["As on 31-03-2025"], [], up, low, ...table(list, cols, 5, b, r, { repeatEvery: 6, header: up, blankEvery: 4 }), [], ["Total", list.length]], merges);
    put("Skill Diploma", build(sd, bad), "SD", sd);
    put("Advanced Skill Diploma", build(asd, false), "ASD", asd);
  } else if (layout === "mixed") {
    const cols = COLS.mixed, all = []; sd.forEach((s, i) => { all.push(s); if (asd[i]) all.push(asd[i]); });
    put("Student Master", sheet([["Student Master " + company], [], head(cols), ...table(all, cols, 3, bad, r)]), "mixed", all);
    put("Sheet2", sheet([]), "irrelevant", []);
  } else if (layout === "sheet1") {
    const cols = COLS.standard; asd.length = 0;
    put("Sheet1", sheet([head(cols), ...table(sd, cols, 1, bad, r)]), "SD", sd);
  } else throw Error("Unknown layout " + layout);
  const ext = layout === "legacy" ? ".xls" : ".xlsx", file = path.join(dir, name.replace(/[^\w-]+/g, "_") + ext);
  X.writeFile(wb, file, { bookType: layout === "legacy" ? "biff8" : "xlsx" });
  const students = [...sd, ...asd].map((s) => ({ ...s, file }));
  return { file, name, layout, sheets, students };
}

/** makeSet(dir, count, rowsPerSheet) → { files, students }: every layout in turn (one legacy .xls among them) and students repeated across files. */
function makeSet(dir, count = 5, rowsPerSheet = 12) {
  const layouts = ["split", "named", "mixed", "sheet1", "legacy"], files = [];
  for (let i = 0; i < count; i++) {
    const prev = files[i - 1], reuse = [];
    // Every third company repeats two students of the one before: once identical, once with another mobile (a conflict).
    if (prev && i % 3 === 2) { const l = prev.students.filter((s) => s.aadhaarOk && !s.aadhaarBad && s.dobOk && s.dest === "SD").slice(0, 2); if (l[0]) reuse.push({ ...l[0] }); if (l[1]) reuse.push({ ...l[1], mobile: "9" + pad(i, 9), conflict: true }); }
    files.push(makeCompany(dir, "Company " + (i + 1), { layout: layouts[i % layouts.length], rows: rowsPerSheet, seed: 1000 + i, reuse }));
  }
  return { files, students: files.flatMap((f) => f.students) };
}

module.exports = { makeCompany, makeSet, aadhaarOf, serialOf, rng, BAD_AADHAAR };
