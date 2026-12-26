const fs = require("node:fs/promises");
const path = require("node:path");
const Excel = require("exceljs");
const XLSX = require("xlsx");
const { PDFDocument, StandardFonts, rgb } = require("pdf-lib");
const headers = [
  "Student Trainee Full Name",
  "Skill Course Name",
  "Jain University Enrolment Number",
  "Department and Job Role of Student Trainee",
  "OJT Period",
  "Contact Number,mail ID and Address of Student Trainee",
  "Name and Address of the Industry/Company",
  "Reporting Supervisor/Manager",
];
const edges = [
  184.94, 222.26, 276.29, 319.85, 399.17, 438.43, 550.51, 668.74, 712.29,
];
let templateBytes;
const template = path.join(__dirname, "resources", "template.pdf");
const headerKey = (s) =>
  String(s ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/enrollment/g, "enrolment")
    .replace(/e-mail/g, "email")
    .replace(/[^a-z0-9]/g, "");
async function read(file, sheet) {
  const w = require("../../src/features/accelerate/table.js").readTable(XLSX,await fs.readFile(file),file, { type: "buffer" });
  const name = sheet || w.SheetNames[0];
  if (!w.Sheets[name]) throw Error("No worksheet found");
  const matrix = XLSX.utils.sheet_to_json(w.Sheets[name], {
    header: 1,
    raw: false,
    defval: "",
    blankrows: true,
  });
  let head = -1,
    map = [];
  for (let i = 0; i < Math.min(matrix.length, 20); i++) {
    const keys = matrix[i].map(headerKey);
    const m = headers.map((h) => keys.indexOf(headerKey(h)));
    if (m.filter((x) => x >= 0).length > map.filter((x) => x >= 0).length) {
      head = i;
      map = m;
    }
  }
  if (head < 0)
    throw Error(
      "No recognized OJT headers. Use the Excel template or check the worksheet.",
    );
  const keys = matrix[head].map(headerKey);
  for (const h of headers)
    if (keys.filter((k) => k === headerKey(h)).length > 1)
      throw Error("Duplicate header: " + h);
  const rows = [],
    seen = new Set();
  for (let i = head + 1; i < matrix.length; i++) {
    const values = map.map((n) => (n >= 0 ? String(matrix[i][n] ?? "") : ""));
    const warnings = [];
    if (values[2] && seen.has(values[2]))
      warnings.push("Duplicate enrolment number");
    if (values[2]) seen.add(values[2]);
    rows.push({
      row: i + 1,
      values,
      warnings,
      empty: !values.some((v) => v.trim()),
    });
  }
  return {
    sheets: w.SheetNames,
    sheet: name,
    missing: headers.filter((_, i) => map[i] < 0),
    rows,
  };
}
function wrap(text, font, size, width) {
  const out = [];
  for (const para of text.replace(/\r\n?/g, "\n").split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/)) {
      const next = line ? line + " " + word : word;
      if (font.widthOfTextAtSize(next, size) <= width) {
        line = next;
        continue;
      }
      if (line) out.push(line);
      line = "";
      for (const c of word) {
        if (font.widthOfTextAtSize(line + c, size) > width) {
          out.push(line);
          line = "";
        }
        line += c;
      }
    }
    out.push(line);
  }
  return out;
}
async function render(values, attempt = 0) {
  const doc = await PDFDocument.load(
    (templateBytes ??= await fs.readFile(template)),
  );
  const page = doc.getPage(0),
    regular = await doc.embedFont(StandardFonts.Helvetica),
    contact = await doc.embedFont(StandardFonts.CourierBold);
  for (let i = 0; i < 8; i++) {
    let font = i === 5 ? contact : regular;
    if (!values[i]) continue;
    let fit = false;
    for (let size = 12 - Math.min(attempt, 3) * 0.5; size >= 8; size -= 0.5) {
      let lines;
      try {
        lines = wrap(values[i], font, size, 329);
      } catch {
        throw Error("Unsupported characters in " + headers[i]);
      }
      const lh = size * 1.25;
      if (lines.length * lh > edges[i + 1] - edges[i] - 12) continue;
      for (let j = 0; j < lines.length; j++)
        page.drawText(lines[j], {
          x: 219,
          y: 792 - edges[i] - 7 - size - j * lh,
          size,
          font,
          color: rgb(0.08, 0.1, 0.14),
        });
      fit = true;
      break;
    }
    if (!fit && font === contact) {
      const lines = wrap(values[i], regular, 8, 329);
      if (lines.length * 10 <= edges[i + 1] - edges[i] - 12) {
        lines.forEach((line, j) =>
          page.drawText(line, {
            x: 219,
            y: 792 - edges[i] - 15 - j * 10,
            size: 8,
            font: regular,
            color: rgb(0.08, 0.1, 0.14),
          }),
        );
        fit = true;
      }
    }
    if (!fit) throw Error("Text overflow: " + headers[i]);
  }
  return Buffer.from(await doc.save());
}
function safe(s) {
  return s
    // eslint-disable-next-line no-control-regex -- Reject control characters in user data.
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .replace(/[. ]+$/g, "")
    .slice(0, 110);
}
async function saveUnique(dir, name, bytes) {
  for (let i = 0; ; i++) {
    const file = path.join(dir, name + (i ? "_" + i : "") + ".pdf");
    try {
      await fs.writeFile(file, bytes, { flag: "wx" });
      return path.basename(file);
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
    }
  }
}
function style(s) {
  s.views = [{ state: "frozen", ySplit: 1 }];
  s.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  s.getRow(1).fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF2458A6" },
  };
  s.columns.forEach((c) => {
    c.width = 32;
    c.alignment = { vertical: "top", wrapText: true };
  });
  s.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: s.columnCount },
  };
}
async function report(dir, results, missing, audit = []) {
  const w = new Excel.Workbook(),
    s = w.addWorksheet("Summary");
  s.addRow(["Metric", "Value"]);
  for (const status of ["Success", "Review", "Failed", "Skipped", "Cancelled"])
    s.addRow([status, results.filter((r) => r.status === status).length]);
  s.addRow(["Missing columns", missing.join("; ")]);
  style(s);
  for (const [name, rows] of [
    ["Detailed Report", results],
    [
      "Review Required",
      results.filter(
        (r) => ["Failed", "Review"].includes(r.status) || r.warnings.length,
      ),
    ],
    ["Data Validation", results.filter((r) => r.warnings.length || r.empty)],
  ]) {
    const t = w.addWorksheet(name);
    t.addRow([
      "Excel Row",
      ...headers,
      "Status",
      "Filename",
      "Warnings",
      "Error",
    ]);
    rows.forEach((r) =>
      t.addRow([
        r.row,
        ...r.values,
        r.status,
        r.filename || "",
        r.warnings.join("; "),
        r.error || "",
      ]),
    );
    style(t);
  }
  const a = w.addWorksheet("OCR Audit");
  a.addRow([
    "Excel Row",
    "Retry",
    "Field",
    "Excel Value",
    "OCR Value",
    "Embedded Text",
    "Status",
    "OCR Attempt / Evidence",
  ]);
  audit.forEach((f) =>
    a.addRow([
      f.row,
      f.attempt,
      headers[f.index],
      f.expected,
      f.ocr,
      f.embedded,
      f.status,
      f.ocrPass || "",
    ]),
  );
  style(a);
  const file = path.join(dir, "OJT_Final_Audit_" + Date.now() + ".xlsx");
  await fs.writeFile(file,await require("../services/excel-output.cjs").reportBuffer(w));
  return file;
}
async function excelTemplate(file) {
  const w = new Excel.Workbook(),
    s = w.addWorksheet("Students");
  s.addRow(headers);
  style(s);
  await fs.writeFile(file,await require("../services/excel-output.cjs").reportBuffer(w));
}
module.exports = {
  headers,
  read,
  render,
  safe,
  saveUnique,
  report,
  excelTemplate,
};
