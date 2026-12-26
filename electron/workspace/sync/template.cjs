"use strict";
// Ready-made projects and the column layout of a template workbook. A template is only read, never changed.
const crypto = require("node:crypto"), path = require("node:path");
const D = require("./detect.cjs"), M = require("./map.cjs");
const fail = (m, code) => Object.assign(Error(m), { code });

function base(name) {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(), name: String(name || "New project").trim() || "New project", created: now, updated: now, active: true, kind: "master",
    sources: [], destination: "", template: "", sheets: [],
    programColumn: ["Program", "Course", "Programme", "Program Name", "Course Name"],
    mode: "upsert", duplicates: "flag", priority: [], invalid: "quarantine", deletion: "review",
    schedule: { mode: "live", minutes: 15, poll: 30 }, aadhaar: { verhoeff: false, zero: true },
    dates: { order: "DMY", min: "1950-01-01", max: "" }, memory: { sheets: {}, mappings: {} },
  };
}
const DATE = "dd/mm/yyyy";
/** The student columns shared by SD and ASD. */
function studentColumns() {
  const col = (name, type, more = {}) => ({ name, type, required: false, default: undefined, aliases: [], rules: [], format: "", width: 14, formula: "", ...more });
  return [
    col("Maxess Code", "text", { required: true, width: 16, aliases: ["Maxus Code", "Maxess ID", "Maxus ID", "Maxess No", "Student Code", "Candidate Code"], rules: [{ do: "case", to: "upper" }] }),
    col("Student Name", "text", { required: true, width: 28, aliases: ["Candidate Name", "Full Name", "Name", "Name of Student", "Name of Candidate", "Trainee Name"], rules: [{ do: "case", to: "title" }] }),
    col("Aadhaar Number", "aadhaar", { required: true, width: 16, format: "0", aliases: ["Aadhar No", "Aadhaar No", "Aadhar Number", "UID Number", "UID No", "Aadhaar Card No", "Aadhar"] }),
    col("Date of Birth", "date", { width: 13, format: DATE, aliases: ["DOB", "Birth Date", "D.O.B"], rules: [{ do: "range", min: "1950-01-01" }] }),
    col("Gender", "text", { width: 10, aliases: ["Sex"], rules: [{ do: "map", values: { m: "Male", f: "Female", male: "Male", female: "Female", o: "Other", other: "Other", t: "Other", transgender: "Other" } }, { do: "allowed", values: ["Male", "Female", "Other"] }] }),
    col("Mobile", "mobile", { width: 14, format: "@", aliases: ["Mobile No", "Mobile Number", "Phone", "Phone No", "Contact No", "Contact Number", "Student Mobile"] }),
    col("Email", "email", { width: 28, aliases: ["Email ID", "E-mail", "Mail ID", "Email Address"] }),
    col("Company", "text", { width: 26, aliases: ["Company Name", "Employer", "Organisation", "Organization", "Establishment"] }),
    col("Program", "text", { width: 26, aliases: ["Course", "Programme", "Program Name", "Course Name", "Qualification"] }),
    col("Enrollment Date", "date", { width: 14, format: DATE, aliases: ["Enrolment Date", "Date of Enrollment", "Date of Enrolment", "Registration Date", "Admission Date"], rules: [{ do: "cross", op: ">", other: "Date of Birth", message: "Enrollment Date must be after Date of Birth" }] }),
    col("Batch", "text", { width: 12, aliases: ["Batch No", "Batch Code", "Batch Name", "Cohort"] }),
  ].map((c) => { if (c.default === undefined) delete c.default; return c; });
}

/** sdAsd(name) → a complete project with the destinations SD and ASD. "Advanced Skill Diploma" contains "Skill Diploma": SD excludes "advanced". */
function sdAsd(name) {
  const p = base(name || "SD / ASD Master");
  p.sheets = [
    { name: "SD", match: { names: ["sd", "skill diploma", "skill diploma students", "sd students"], programs: ["skill diploma", "sd"], exclude: ["advanced", "advance", "adv", "asd"] }, columns: studentColumns(), key: ["Maxess Code"] },
    { name: "ASD", match: { names: ["asd", "advanced skill diploma", "advance skill diploma", "adv skill diploma", "adv sd", "advanced sd", "asd students"], programs: ["advanced skill diploma", "advance skill diploma", "adv skill diploma", "asd", "adv sd", "advanced sd"], exclude: [] }, columns: studentColumns(), key: ["Maxess Code"] },
  ];
  return p;
}
/** blank(name) → a project without destinations; the person adds them or imports a template workbook. */
function blank(name) { return base(name); }
/** combine(name) → a project that stacks the sheets of all source workbooks as they are (combine.cjs): no columns, keys or rules to set. */
function combine(name) { return { ...base(name), kind: "combine" }; }

function cellValue(v) { if (v === null || v === undefined) return null; if (v instanceof Date) return v; if (typeof v === "object") { if (v.richText) return v.richText.map((x) => x.text).join(""); if ("result" in v) return v.result ?? null; if (v.text) return String(v.text); return null; } return v; }
function typeOf(name, fmt) {
  const c = M.conceptOf(M.norm(name));
  if (c === "aadhaar") return "aadhaar"; if (c === "mobile") return "mobile"; if (c === "email") return "email";
  if (c === "dob" || c === "enrollmentDate" || c === "joinDate" || (fmt && /(^|[^\\"])[dy]{1,4}/i.test(fmt) && /[dmy]/i.test(fmt) && !/^[#0.,%]+$/.test(fmt))) return "date";
  if (fmt && /^[#0,]+$/.test(fmt) && fmt !== "0") return "integer"; if (fmt && /^[#0,]*\.[0#]+$/.test(fmt)) return "number";
  return "text";
}

/**
 * importTemplate(file) → Promise<{ sheets: [{ name, header, columns: [{ name, format, width, type }] }] }>
 * Reads a template workbook with exceljs (xlsx/xlsm only): the header row of each visible sheet, the number format of the first
 * data cell (else of the column) and the column widths. header is the 1-based header row.
 */
async function importTemplate(file) {
  const ext = path.extname(file).toLowerCase();
  if (![".xlsx", ".xlsm"].includes(ext)) throw fail("A template must be an .xlsx workbook. Open it in Excel and save it as .xlsx.", "UNREADABLE");
  const ExcelJS = require("exceljs"), wb = new ExcelJS.Workbook();
  try { await wb.xlsx.readFile(file); }
  catch (e) { if (e.code === "EBUSY" || e.code === "EPERM") throw fail("The template is open in another program. Close it and try again.", "LOCKED"); if (e.code === "ENOENT") throw fail("The template file was not found.", "MISSING"); throw fail(/password|encrypt|zip/i.test(e.message) ? "The template could not be read. It may have a password or be damaged." : "The template could not be read.", /password|encrypt/i.test(e.message) ? "PROTECTED" : "UNREADABLE"); }
  const sheets = [];
  wb.eachSheet((ws) => {
    if (ws.state && ws.state !== "visible") return;
    const rows = [], last = Math.min(ws.rowCount || 0, 40);
    for (let r = 1; r <= last; r++) { const row = ws.getRow(r), out = []; for (let c = 1; c <= Math.max(ws.columnCount || 0, row.cellCount || 0); c++) { const cell = row.getCell(c); out.push(cellValue(cell.isMerged && cell.master ? cell.master.value : cell.value)); } rows.push(out); }
    // A template often has headings and no data: a single text row is its header.
    let h = D.findHeader(rows); if (h.row < 0) { const r = rows.findIndex((x) => x.filter((v) => typeof v === "string" && v.trim()).length >= 1); if (r < 0) return; h = { row: r, names: rows[r].map((v) => (v === null ? "" : String(v).trim())) }; }
    const columns = [];
    h.names.forEach((name, i) => {
      if (!name || /^Column [A-Z]+$/.test(name)) return; const col = ws.getColumn(i + 1), below = ws.getRow(h.row + 2).getCell(i + 1);
      const format = (below && below.numFmt) || col.numFmt || (col.style && col.style.numFmt) || "";
      columns.push({ name: String(name).trim(), format, width: Math.round((col.width || 0) * 10) / 10, type: typeOf(name, format) });
    });
    if (columns.length) sheets.push({ name: ws.name, header: h.row + 1, columns });
  });
  if (!sheets.length) throw fail("No column headings were found in the template.", "UNREADABLE");
  return { sheets };
}

module.exports = { sdAsd, blank, combine, importTemplate, studentColumns };
