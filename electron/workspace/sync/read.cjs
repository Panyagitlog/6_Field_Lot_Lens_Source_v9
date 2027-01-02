"use strict";
// Reads one workbook into plain rows. The source file is only read (one readFileSync), never written; macros never run.
// Dates: a date-formatted cell becomes a JS Date at UTC midnight of the shown day (time kept as a fraction of the day),
// worked out from the Excel serial here instead of SheetJS cellDates, because cellDates uses the PC's time zone and can shift the day.
const fs = require("node:fs"), path = require("node:path");
const TYPES = ["xls", "xlsx", "xlsm", "xlsb", "csv"], MAX = 300 * 1048576, CELLS = 40e6;
const fail = (m, code) => Object.assign(Error(m), { code });
const ZIP = (b) => b[0] === 0x50 && b[1] === 0x4b, CFB = (b) => b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0;
const ERRORS = { 0: "#NULL!", 7: "#DIV/0!", 15: "#VALUE!", 23: "#REF!", 29: "#NAME?", 36: "#NUM!", 42: "#N/A" };
const blank = (v) => v === null || v === undefined || (typeof v === "string" && !v.trim());

/** An Excel serial of the 1900 system as a UTC Date. Serials below 61 sit before Excel's invented 29 Feb 1900. */
function serialDate(v, date1904) {
  const s = v + (date1904 ? 1462 : 0); if (!(s >= 1 && s < 2958466)) return null;
  return new Date(Math.round((s + (s < 61 ? 1 : 0) - 25569) * 86400) * 1000);
}

function load(file) {
  const ext = path.extname(file).slice(1).toLowerCase();
  if (!TYPES.includes(ext)) throw fail("This file type is not supported. Use xls, xlsx, xlsm, xlsb or csv.", "UNREADABLE");
  let buf;
  try { const st = fs.statSync(file); if (st.size > MAX) throw fail("This file is larger than 300 MB. Split it into smaller files.", "UNREADABLE"); buf = fs.readFileSync(file); }
  catch (e) {
    if (e.code === "UNREADABLE") throw e;
    if (e.code === "EBUSY" || e.code === "EPERM" || e.code === "EACCES") throw fail("This workbook is open in another program or locked. It will be tried again.", "LOCKED");
    if (e.code === "ENOENT") throw fail("This file no longer exists.", "MISSING");
    throw fail("This file could not be opened: " + (e.code || e.message), "UNREADABLE");
  }
  if (!buf.length) throw fail("This file is empty.", "UNREADABLE");
  return { ext, buf };
}

/** Checks the first bytes, so a damaged or renamed file is not silently read as text. */
function guard(ext, buf) {
  if (ext === "csv") return;
  if (CFB(buf)) { const t = buf.toString("latin1"); if (/E\0n\0c\0r\0y\0p\0t\0i\0o\0n\0I\0n\0f\0o/.test(t) || /E\0n\0c\0r\0y\0p\0t\0e\0d\0P\0a\0c\0k\0a\0g\0e/.test(t)) throw fail("This workbook has a password. Remove the password in Excel, then save it again.", "PROTECTED"); return; }
  if (ZIP(buf)) return;
  // Some systems save HTML or XML with an .xls name; SheetJS reads those. Anything else is damaged.
  if (ext === "xls" && /^\s*<|^\uFEFF?\s*</.test(buf.slice(0, 512).toString("utf8"))) return;
  throw fail("This file is damaged or is not really a " + ext.toUpperCase() + " workbook.", "UNREADABLE");
}

/**
 * readWorkbook(file) → { sheets: [{ name, hidden, rows: any[][], merges: [{s:{r,c},e:{r,c}}] }] }
 * Cell values: string | number | boolean | Date | null. Merged cells are filled with the top-left value across their span,
 * so a merged header names every column under it. csv is read as text (no guessing of numbers or dates).
 * opts.shown: a formula error is given as its text ("#N/A") instead of null, and a cell formatted as a percentage as "85%".
 * opts.cells: each sheet also gets `cells` (the cells exactly as stored: { t, v, z, w }, no merge filling, no date
 * conversion) and `widths` (column widths in characters), so a workbook can be copied without changing any value.
 */
function readWorkbook(file, opts = {}) {
  const { ext, buf } = load(file); guard(ext, buf);
  const X = require("xlsx"); let w;
  try { w = X.read(buf, { type: "buffer", dense: true, cellNF: true, cellDates: false, cellFormula: false, cellHTML: false, cellText: false, cellStyles: !!opts.cells, bookVBA: false, raw: ext === "csv", codepage: 65001 }); }
  catch (e) {
    if (/password|encrypt/i.test(e.message)) throw fail("This workbook has a password. Remove the password in Excel, then save it again.", "PROTECTED");
    throw fail("This workbook could not be read. It may be damaged or of another type than its name says.", "UNREADABLE");
  }
  if (!w || !w.SheetNames || !w.SheetNames.length) throw fail("No sheets were found in this workbook.", "UNREADABLE");
  const d1904 = !!w.Workbook?.WBProps?.date1904, dates = new Map(), sheets = []; let cells = 0;
  const isDate = (z) => { let x = dates.get(z); if (x === undefined) dates.set(z, (x = typeof z === "string" && z !== "General" && X.SSF.is_date(z))); return x; };
  w.SheetNames.forEach((name, i) => {
    const s = w.Sheets[name] || {}, src = s["!data"] || s, rows = [], raw = opts.cells ? [] : null;
    for (const key of Object.keys(src)) {
      const r = +key; if (!Number.isInteger(r) || r < 0) continue; const from = src[r]; if (!from) continue; const to = [], keep = raw ? (raw[r] = []) : null;
      for (let c = 0; c < from.length; c++) {
        const x = from[c]; if (!x || x.v === undefined || x.v === null) continue;
        if (++cells > CELLS) throw fail("This workbook is too large for one computer. Split it into smaller files.", "UNREADABLE");
        if (keep && !(typeof x.v === "string" && !x.v.trim())) keep[c] = { t: x.t, v: x.v, z: x.z, w: x.t === "e" ? x.w : undefined };
        let v = x.v;
        if (x.t === "e") v = opts.shown ? x.w || ERRORS[x.v] || "#N/A" : null; // a formula error is no value
        else if (x.t === "d") v = v instanceof Date ? v : new Date(v);
        else if (x.t === "n") { if (isDate(x.z)) v = serialDate(v, d1904) || v; else if (opts.shown && typeof x.z === "string" && x.z.includes("%")) v = Number((v * 100).toPrecision(15)) + "%"; else if (/^0{2,}$/.test(x.z || "") && Number.isInteger(v)) v = String(v).padStart(x.z.length, "0"); }
        else if (typeof v === "string" && !v.trim()) v = null;
        if (v !== null) to[c] = v;
      }
      for (let c = 0; c < to.length; c++) if (to[c] === undefined) to[c] = null;
      rows[r] = to;
    }
    for (let r = 0; r < rows.length; r++) if (!rows[r]) rows[r] = [];
    const merges = (s["!merges"] || []).map((m) => ({ s: { r: m.s.r, c: m.s.c }, e: { r: m.e.r, c: m.e.c } }));
    for (const m of merges) {
      if ((m.e.r - m.s.r + 1) * (m.e.c - m.s.c + 1) > 5000) continue; // a huge merged block is decoration, not data
      const v = rows[m.s.r]?.[m.s.c]; if (blank(v)) continue;
      for (let r = m.s.r; r <= m.e.r; r++) { const row = rows[r] || (rows[r] = []); for (let c = m.s.c; c <= m.e.c; c++) if (blank(row[c])) row[c] = v; }
    }
    for (const row of rows) for (let c = 0; c < row.length; c++) if (row[c] === undefined) row[c] = null;
    const out = { name, hidden: !!w.Workbook?.Sheets?.[i]?.Hidden, rows, merges };
    if (raw) { for (let r = 0; r < rows.length; r++) if (!raw[r]) raw[r] = []; out.cells = raw; out.widths = (s["!cols"] || []).map((c) => (c && !c.hidden ? c.wch || (c.wpx ? c.wpx / 7 : 0) || 0 : 0)); }
    sheets.push(out);
  });
  return { sheets };
}

module.exports = { readWorkbook, serialDate, TYPES };
