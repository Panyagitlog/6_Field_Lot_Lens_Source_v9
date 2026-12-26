"use strict";
const path = require("node:path"),
  fs = require("node:fs/promises");

function clean(value, max = 115) {
  let s = String(value ?? "")
    .normalize("NFKC")
    // eslint-disable-next-line no-control-regex -- Reject control characters in user data.
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, "_")
    .trim()
    .slice(0, max)
    .replace(/[ .]+$/g, "");
  if (!s || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(s)) s = "_" + s;
  return s;
}
async function folder(root, segment) {
  const d = path.join(root, clean(segment, 95));
  await fs.mkdir(d, { recursive: true });
  const stat = await fs.lstat(d);
  if (
    stat.isSymbolicLink() ||
    !stat.isDirectory() ||
    path.dirname(await fs.realpath(d)) !== (await fs.realpath(root))
  )
    throw Error("Choose a real output directory without links.");
  return d;
}
async function unique(dir, stem, ext, bytes, skip = false) {
  for (let i = 0; i < 10000; i++) {
    const dest = path.join(
      dir,
      clean(stem, 155) + (i ? " (" + (i + 1) + ")" : "") + "." + ext,
    );
    try {
      if (typeof bytes === "string") await fs.copyFile(bytes, dest, 1);
      else await fs.writeFile(dest, bytes, { flag: "wx" });
      return dest;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      if (skip) return null;
    }
  }
  throw Error("Too many files with the same name.");
}
function sheet(file) {
  const XLSX = require("xlsx");
  const book = require("../../src/features/accelerate/table.js").readTable(XLSX,require("node:fs").readFileSync(file),file, { type:"buffer", cellText: true, cellDates: false });
  const ws = book.Sheets[book.SheetNames[0]];
  if (!ws || !ws["!ref"]) throw Error("The first worksheet is empty.");
  const end = XLSX.utils.decode_range(ws["!ref"]).e;
  if (end.r > 200000 || end.c > 512)
    throw Error("Reduce the workbook to its data rows and columns.");
  const [headers, ...rows] = XLSX.utils.sheet_to_json(ws, {
    header: 1,
    raw: false,
    defval: "",
    blankrows: false,
  });
  if (!headers || !rows.length)
    throw Error("Add a header and at least one data row on the first sheet.");
  return {
    headers: headers.map((h, i) => String(h).trim() || "Column " + (i + 1)),
    rows,
  };
}
const norm = (s) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
const aliases = {
  code: [
    "enrollment number",
    "enrolment number",
    "enrollment no",
    "enrolment no",
    "registration no",
    "registration number",
    "enrollment code",
    "enrolment code",
    "register number",
    "reg no",
    "student code",
    "roll no",
    "roll number",
    "student id",
    "code",
    "id",
    "enrollment",
    "enrolment",
  ],
  company: [
    "company name",
    "company",
    "employer",
    "organisation",
    "organization",
    "firm",
    "institute",
    "institution",
  ],
  mobile: [
    "mobile no",
    "mobile number",
    "mobile",
    "contact no",
    "phone number",
    "phone",
    "contact",
  ],
  name: ["name", "student name", "candidate name", "full name"],
};
function columns(headers) {
  return Object.fromEntries(
    Object.entries(aliases).map(([key, words]) => {
      const names = headers.map(norm),
        labels = words.map(norm);
      let idx = labels.map((v) => names.indexOf(v)).find((i) => i >= 0);
      if (idx == null)
        idx = names.findIndex((n) =>
          labels.some((v) => v.length >= 5 && n.includes(v)),
        );
      return [key, idx];
    }),
  );
}
async function workbook(headers, rows, title = "Report") {
  const ExcelJS = require("exceljs");
  const book = new ExcelJS.Workbook(),
    ws = book.addWorksheet(title, { views: [{ state: "frozen", ySplit: 1 }] });
  ws.addRow(headers);
  ws.addRows(rows);
  ws.getRow(1).height = 22;
  ws.getRow(1).eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFAAFFAA" } };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF0B1729" },
    };
  });
  ws.columns.forEach((col, i) => {
    col.width = Math.min(
      60,
      Math.max(
        16,
        ...[headers, ...rows.slice(0, 60)].map(
          (r) => String(r[i] ?? "").length + 3,
        ),
      ),
    );
  });
  const status = headers.indexOf("Status");
  if (status >= 0)
    for (let i = 0; i < rows.length; i++) {
      const cell = ws.getCell(i + 2, status + 1);
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: {
          argb: /^(MATCH|COMPLETED)$/.test(cell.value)
            ? "FFCCF4DC"
            : /ERROR|FAILED|MISMATCH/.test(cell.value)
              ? "FFFADBD8"
              : "FFFFF2CD",
        },
      };
    }
  ws.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: headers.length },
  };
  return Buffer.from(await require("../services/excel-output.cjs").reportBuffer(book));
}
module.exports = { clean, folder, unique, sheet, columns, workbook, norm };
