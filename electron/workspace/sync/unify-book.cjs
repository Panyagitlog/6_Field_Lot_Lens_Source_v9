"use strict";
// Template projects: finds duplicates and conflicts among all rows, gives each row its colour, writes the combined workbook
// in the look of the template, and lays out the error report. No files are read here except the new workbook, to check it.
const path = require("node:path"), P = require("./publish.cjs"), C = require("./columns.cjs"), { mask } = require("./rules.cjs");
const count = (n, one, many = one + "s") => n.toLocaleString("en-IN") + " " + (n === 1 ? one : many);
/** The switches of a project. A check that is off neither colours nor reports. */
const CHECKS = { duplicates: true, missing: true, aadhaar: true, date: true, mobile: true, invalid: true, conflicts: true, spaces: true };
const checksOf = (p) => ({ ...CHECKS, ...(p.checks || {}) });
/** row: the colour of the whole row; cell: the stronger colour of the cell that has the problem. */
const COLOUR = { invalid: { row: "FFFFC7CE", cell: "FFFF7C80", name: "Red" }, missing: { row: "FFFFE0B2", cell: "FFFFA726", name: "Orange" }, conflict: { row: "FFE1D5F0", cell: "FFB79AD9", name: "Purple" }, duplicate: { row: "FFFFF59D", cell: "FFFFDD33", name: "Yellow" } };
/** A row with several findings gets the colour of the first of these; the error report lists them all. */
const ORDER = ["invalid", "missing", "conflict", "duplicate"], groupOf = (kind) => (kind === "missing" ? "missing" : "invalid");
/** Stored dates are { d: "yyyy-mm-dd" }; everything else is stored as it is. */
const cell = (v) => (v === null || v === undefined ? null : typeof v === "object" && !(v instanceof Date) ? new Date(v.d + "T00:00:00Z") : v);
/** A value for comparing: capitals and extra spaces do not make two values different. */
const same = (v) => (v === null || v === undefined || v === "" ? "" : v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === "object" ? v.d : typeof v === "number" ? String(v) : C.squash(String(v)).toLowerCase());

/**
 * judge(rows, columns, project, headerRow) gives each row { at, fill, marks: { column index: finding }, notes: [{ kind, what, col, cols, message }] }.
 * rows: [{ v, i, file, sheet, row }] in output order. Returns { rows, removed }; exact copies are removed only when project.dropCopies is on.
 */
function judge(rows, columns, project, headerRow = 1) {
  const on = checksOf(project), names = columns.map((c) => c.name), data = columns.flatMap((c, k) => (c.serial ? [] : [k])), identity = columns.flatMap((c, k) => (c.unique && !c.serial ? [k] : [])), removed = [];
  const where = (r) => "row " + r.at + " (" + path.basename(r.file) + ", " + r.sheet + ", row " + r.row + ")", more = (l) => (l.length > 2 ? " and " + count(l.length - 2, "other row") : ""), label = (ks, by) => ks.map((k) => names[k]).join(by);
  const whole = (r) => data.map((k) => same(r.v[k])).join("\u001f"), keyBy = (ks) => (r) => { const p = ks.map((k) => same(r.v[k])); return p.includes("") ? null : p.join("\u001f"); };
  if (project.dropCopies === true) { const seen = new Map(); rows = rows.filter((r) => { const k = whole(r), f = seen.get(k); if (!f) { seen.set(k, r); return true; } r.copyOf = f; removed.push(r); return false; }); }
  rows.forEach((r, i) => { r.at = headerRow + 1 + i; r.marks = {}; r.notes = []; });
  for (const r of rows) for (const [k, what, message] of r.i) { if (!on[what]) continue; const kind = groupOf(what); r.notes.push({ kind, what, col: k, message }); if (r.marks[k] !== "invalid") r.marks[k] = kind; }
  const groups = (keyOf) => { const m = new Map(); for (const r of rows) { const k = keyOf(r); if (k === null) continue; const l = m.get(k); if (l) l.push(r); else m.set(k, [r]); } return [...m.values()].filter((l) => l.length > 1); };
  const mark = (r, kind, message, ks) => { r.notes.push({ kind, what: kind, col: ks.length === 1 ? ks[0] : -1, cols: ks, message }); for (const k of ks) r.marks[k] ||= kind; };
  if (on.duplicates) {
    if (project.wholeRow !== false) for (const l of groups(whole)) for (const r of l) mark(r, "duplicate", "The whole row is the same as " + where(l[0] === r ? l[1] : l[0]) + more(l), []);
    const sets = new Map(), add = (ks) => { if (ks.length && ks.every((k) => k >= 0)) sets.set([...ks].sort((a, b) => a - b).join(), ks); };
    add(identity); columns.forEach((c, k) => { if (c.duplicate && !c.serial) add([k]); }); for (const g of project.combos || []) add(g.map((n) => names.indexOf(n)));
    for (const ks of sets.values()) for (const l of groups(keyBy(ks))) for (const r of l) mark(r, "duplicate", "Same " + label(ks, " + ") + " as " + where(l[0] === r ? l[1] : l[0]) + more(l), ks);
  }
  // The same student with different details. An empty value in one of the rows is not a contradiction.
  if (on.conflicts && identity.length) for (const l of groups(keyBy(identity))) {
    // For each column the first row and the first row that differs from it: one of the two contradicts any other row.
    const pair = new Map(); for (const k of data) { if (identity.includes(k)) continue; const a = l.find((r) => same(r.v[k])), b = a && l.find((r) => same(r.v[k]) && same(r.v[k]) !== same(a.v[k])); if (b) pair.set(k, [a, b]); }
    if (pair.size) for (const r of l) { const ks = [...pair.keys()].filter((k) => same(r.v[k])); if (!ks.length) continue; const o = pair.get(ks[0]).find((x) => same(x.v[ks[0]]) !== same(r.v[ks[0]])); mark(r, "conflict", "Another row with the same " + label(identity, " + ") + " has a different " + label(ks, ", ") + ": see " + where(o), ks); }
  }
  for (const r of rows) r.fill = ORDER.find((k) => r.notes.some((n) => n.kind === k)) || null;
  return { rows, removed };
}

const pause = () => new Promise((r) => setImmediate(r)), solid = (argb) => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
/** Writes the sheets in the look of the template (layout.cjs): its rows down to the headings, column positions, widths and formats. */
async function writeBook(file, sheets, layout) {
  const E = require("exceljs"), wb = new E.stream.xlsx.WorkbookWriter({ filename: file, useStyles: true, useSharedStrings: false, zip: { zlib: { level: 1 } } });
  for (const s of sheets) {
    if (s.extra) {
      const ws = wb.addWorksheet(s.name, { views: [{ state: "frozen", ySplit: 1 }] });
      ws.columns = s.columns.map((c) => ({ width: c.width || 24 }));
      const header = ws.addRow(s.columns.map(c => c.name));
      header.eachCell(c => { c.style = P.HEAD; });
      header.commit();
      ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: s.columns.length } };
      for (const r of s.rows) {
        const row = ws.addRow(r.v);
        if (s.name === "Documents" && r.documentFound !== undefined)
          row.getCell(1).fill = solid(r.documentFound ? "FFC6EFCE" : "FFFFC7CE");
        row.commit();
      }
      ws.commit();
      continue;
    }
    const t = layout.sheets[s.name], cols = s.columns.map((c) => t.cols.find((x) => x.name === c.name) || {}), at = s.columns.map((c, k) => cols[k].at || c.at), last = Math.max(...at);
    const ws = wb.addWorksheet(s.name, { views: [{ state: "frozen", ySplit: t.header }] });
    // A date in a column that is too narrow is shown as ########, so date columns get at least the width of a date.
    const least = (k) => (k >= 0 && s.columns[k].type === "date" ? 13 : 0);
    ws.columns = Array.from({ length: Math.max(last, t.widths.length) }, (_, i) => { const k = at.indexOf(i + 1); return { key: "c" + i, width: Math.max(least(k), t.widths[i] || (k >= 0 ? Math.min(45, Math.max(12, s.columns[k].name.length + 4)) : 9)), hidden: k >= 0 && !!cols[k].hidden }; });
    for (const r of t.top) { const row = ws.addRow([]); if (r.height) row.height = r.height; for (const x of r.cells) { const y = row.getCell(x.c); y.value = x.v; y.style = t.bare && row.number === t.header ? P.HEAD : x.style; } }
    for (const m of t.merges) ws.mergeCells(m); ws.getRow(t.header).commit();
    ws.autoFilter = { from: { row: t.header, column: Math.min(...at) }, to: { row: t.header, column: last } };
    // One style object per column and colour: the writer keeps each style once, however many rows use it.
    const styles = s.columns.map((c, k) => { const b = { ...(cols[k].style || {}) }, f = C.formatOf(c); delete b.numFmt; if (f) b.numFmt = f; const o = { "": b }; for (const [n, x] of Object.entries(COLOUR)) { o[n] = { ...b, fill: solid(x.row) }; o[n + "!"] = { ...b, fill: solid(x.cell) }; } return o; });
    const kDoc = s.documentIndex;
    const docStyles = kDoc == null ? null : ["FFFFC7CE", "FFC6EFCE"].map(color => ({ ...styles[kDoc][""], fill: solid(color) }));
    let n = 0;
    for (const r of s.rows) {
      const row = ws.addRow([]); n++;
      for (let k = 0; k < at.length; k++) { const y = row.getCell(at[k]), v = s.columns[k].serial ? n : cell(r.v[k]); if (v !== null) y.value = v; y.style = styles[k][r.fill ? (r.marks[k] ? r.marks[k] + "!" : r.fill) : ""]; }
      if (docStyles) row.getCell(at[kDoc]).style = docStyles[Number(r.documentFound)];
      row.commit(); if (n % 5000 === 0) await pause();
    }
    ws.commit();
  }
  await wb.commit();
}
/** Checks the written file without loading it: the sheet names in order, and each sheet whole, with every row down to the last. */
async function verify(file, sheets, layout) {
  const bad = () => Object.assign(Error("The new workbook did not pass its check. The last good file was kept."), { code: "VERIFY_FAILED" }), got = {};
  await new Promise((ok, no) => require("yauzl").open(file, { lazyEntries: true }, (e, z) => {
    if (e) return no(bad()); z.on("error", () => no(bad())); z.on("end", ok); z.readEntry();
    z.on("entry", (en) => {
      const m = /^xl\/(?:worksheets\/sheet(\d+)|workbook)\.xml$/.exec(en.fileName); if (!m) return z.readEntry(); const head = m[1] ? (layout.sheets[sheets[m[1] - 1]?.name]?.header ?? 1) : 0;
      z.openReadStream(en, (er, st) => {
        if (er) return no(bad()); let rows = 0, last = 0, tail = "", all = ""; st.setEncoding("utf8"); st.on("error", () => no(bad()));
        st.on("data", (d) => { if (!m[1]) { all += d; return; } const t = tail + d; for (const x of t.matchAll(/<row r="(\d+)"/g)) if (x.index + x[0].length > tail.length) { last = +x[1]; if (last > head) rows++; } tail = t.slice(-24); });
        st.on("end", () => { got[m[1] || "book"] = m[1] ? { rows, last, whole: tail.includes("</worksheet>") } : all; z.readEntry(); });
      });
    });
  }));
  if ([...String(got.book).matchAll(/<sheet [^>]*?name="([^"]*)"/g)].map((m) => m[1]).join("|") !== sheets.map((s) => s.name).join("|")) throw bad();
  sheets.forEach((s, i) => { const g = got[i + 1], h = s.extra ? 1 : layout.sheets[s.name].header; if (!g?.whole || g.rows !== s.rows.length || g.last !== h + s.rows.length) throw bad(); });
}

const TOP = 200000, LABEL = { missing: "Missing mandatory value", aadhaar: "Invalid Aadhaar number", date: "Incorrect date", mobile: "Invalid mobile number", invalid: "Invalid value", duplicate: "Duplicate record", conflict: "Conflicting record" };
/** What the error report shows of a value. Aadhaar numbers are never written in full outside the master. */
const shown = (v, c) => (v === null || v === undefined || v === "" ? "" : c?.type === "aadhaar" ? mask(v, "aadhaar") : C.plain(cell(v)));
const table = (l) => l.map(([name, width, type = "text"]) => ({ name, width, type }));
/** The sheets of the error report. Every finding is its own line, also when a row has several. */
function reportSheets({ sheets, left, books, summary: s }) {
  const found = [];
  for (const x of sheets) if (!x.extra) for (const r of x.rows) for (const n of r.notes) { if (found.length >= TOP) break; found.push([x.name, r.at, LABEL[n.what], COLOUR[n.kind].name, n.cols ? n.cols.map((k) => x.columns[k].name).join(" + ") || "Whole row" : x.columns[n.col].name, n.col >= 0 ? shown(r.v[n.col], x.columns[n.col]) : "", n.message, path.basename(r.file), r.sheet, r.row, path.dirname(r.file)]); }
  const lines = [["Input workbooks used", s.used], ["Rows in SD", s.counts.SD], ["Rows in ASD", s.counts.ASD], ["Rows with invalid data (red)", s.rows.invalid], ["Rows with missing mandatory data (orange)", s.rows.missing], ["Conflicting rows (purple)", s.rows.conflict], ["Duplicate rows (yellow)", s.rows.duplicate], ["All findings", s.findings], ["Rows not placed in SD or ASD", s.unplaced], ["Exact copies left out", s.removed], ["Items waiting for your decision", s.review]];
  if (s.documents) lines.push(["PDF documents", s.documents]);
  if (s.pending) lines.push(["Rows on Pending sheet", s.pending]);
  if (s.findings > TOP) lines.push(["Findings listed in this report (the first ones)", TOP]); if (left.length > TOP) lines.push(["Items listed under Not in the output (the first ones)", TOP]);
  return [
    { name: "Summary", columns: table([["Measure", 48], ["Value", 14, "number"]]), rows: lines },
    { name: "Findings", columns: table([["Output sheet", 12], ["Output row", 11, "number"], ["Problem", 26], ["Colour", 10], ["Column", 26], ["Value", 24], ["Details", 80], ["Source file", 34], ["Source sheet", 18], ["Source row", 11, "number"], ["Source folder", 50]]), rows: found },
    { name: "Not in the output", columns: table([["Source file", 34], ["Source sheet", 18], ["Source row", 11, "number"], ["Reason", 80], ["Source folder", 50]]), rows: left.slice(0, TOP) },
    { name: "Workbooks", columns: table([["Source file", 34], ["Source sheet", 18], ["Used as", 14], ["Rows", 9, "number"], ["Why", 60], ["Columns not used", 60], ["Source folder", 50]]), rows: books },
  ];
}
module.exports = { judge, writeBook, verify, reportSheets, checksOf, count, cell, COLOUR, CHECKS };
