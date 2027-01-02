"use strict";
// Template projects: the look of the uploaded Excel template. Everything down to the heading row is kept cell by cell
// (titles, merged cells, colours, row heights), plus the width and format of each column. The result is stored with the
// project, so the template file may be moved or deleted afterwards. The template is only read.
const fs = require("node:fs"), fsp = require("node:fs/promises"), path = require("node:path"), crypto = require("node:crypto"), v8 = require("node:v8");
const D = require("./detect.cjs"), { readWorkbook } = require("./read.cjs");
const SCAN = 40, fail = (m, code = "UNREADABLE") => Object.assign(Error(m), { code });
const DESTS = ["SD", "ASD"];
const textOf = (v) => { if (v === null || v === undefined) return null; if (v instanceof Date || typeof v !== "object") return v; if (v.richText) return v.richText.map((x) => x.text).join(""); if ("result" in v) return v.result ?? null; if (v.text !== undefined) return textOf(v.text); return null; };

/** The heading rows and the columns of one sheet. grid: values of the first rows. null when there is no heading. */
function headings(grid) {
  let h = D.findHeader(grid);
  // Headings without any data below: the first row with text is the heading, unless a fuller text row follows it (a title above).
  if (h.row < 0) {
    const n = grid.map((r) => (r || []).filter((v) => typeof v === "string" && v.trim()).length), most = Math.max(0, ...n), r = n.findIndex((x) => x && x === most); if (r < 0) return null;
    h = { row: r, rows: [r], names: grid[r].map((v) => (v === null || v === undefined ? "" : String(v).replace(/\s+/g, " ").trim())) };
  }
  // findHeader numbers repeated headings ("Name (2)"), so every column keeps a name of its own.
  const cols = []; h.names.forEach((name, i) => { if (name && !(/^Column [A-Z]+$/.test(name) && !String(grid[h.row]?.[i] ?? "").trim())) cols.push({ name, at: i + 1 }); });
  return cols.length ? { row: h.row, cols } : null;
}
function fromExcelJs(wb) {
  const out = [];
  wb.eachSheet((ws) => {
    if (ws.state && ws.state !== "visible") return;
    const rows = Math.min(ws.rowCount || 0, SCAN), width = Math.min(ws.columnCount || 0, 1000), grid = [];
    for (let r = 1; r <= rows; r++) { const row = ws.getRow(r), l = []; for (let c = 1; c <= width; c++) { const x = row.getCell(c); l.push(textOf(x.isMerged && x.master ? x.master.value : x.value)); } grid.push(l); }
    const h = headings(grid); if (!h) return;
    const top = []; for (let r = 1; r <= h.row + 1; r++) { const row = ws.getRow(r), cells = []; for (let c = 1; c <= width; c++) { const x = row.getCell(c), v = x.isMerged && x.master !== x ? null : textOf(x.value); if (v !== null || Object.keys(x.style || {}).length) cells.push({ c, v, style: structuredClone(x.style || {}) }); } top.push({ height: row.height || 0, cells }); }
    const merges = (ws.model.merges || []).filter((m) => { const e = /(\d+)$/.exec(m); return e && +e[1] <= h.row + 1; });
    const cols = h.cols.map((c) => { const col = ws.getColumn(c.at), below = ws.getRow(h.row + 2).getCell(c.at), style = structuredClone(below.style && Object.keys(below.style).length ? below.style : col.style || {}); return { ...c, width: Math.round((col.width || 0) * 10) / 10, hidden: !!col.hidden, format: style.numFmt || "", style }; });
    const widths = []; for (let c = 1; c <= width; c++) widths.push(ws.getColumn(c).width || 0);
    out.push({ name: ws.name, header: h.row + 1, top, merges, cols, widths });
  });
  return out;
}
/** Some programs write workbooks that exceljs cannot open; the other reader still gives headings, widths and number formats. */
function fromSheetJs(file) {
  const X = require("xlsx"), out = [];
  for (const s of readWorkbook(file, { cells: true }).sheets) {
    if (s.hidden) continue; const h = headings(s.rows.slice(0, SCAN)); if (!h) continue;
    const top = s.cells.slice(0, h.row + 1).map((r) => ({ height: 0, cells: r.flatMap((x, c) => (x && x.t !== "e" ? [{ c: c + 1, v: x.v, style: x.z && x.z !== "General" ? { numFmt: x.z } : {} }] : [])) }));
    out.push({ name: s.name, header: h.row + 1, top, merges: s.merges.filter((m) => m.e.r <= h.row).map((m) => X.utils.encode_range(m)), cols: h.cols.map((c) => { const f = s.cells[h.row + 1]?.[c.at - 1]?.z || "", format = f === "General" ? "" : f; return { ...c, width: s.widths[c.at - 1] || 0, hidden: false, format, style: format ? { numFmt: format } : {} }; }), widths: s.widths, bare: true });
  }
  return out;
}
/**
 * readTemplate(file) → { sheets: { SD: sheet, ASD: sheet }, shared }. A template with an SD and an ASD sheet gives each
 * its own layout; otherwise its first sheet with headings is used for both.
 */
async function readTemplate(file) {
  if (!/\.xls[xm]?$/i.test(file)) throw fail("Choose an Excel workbook (.xlsx, .xlsm or .xls) as the template.");
  let list = null, why = null;
  if (!/\.xls$/i.test(file)) try { const E = require("exceljs"), wb = new E.Workbook(); await wb.xlsx.readFile(file); list = fromExcelJs(wb); } catch (e) { why = e; }
  if (!list || !list.length) try { list = fromSheetJs(file); } catch (e) { if (e.code === "LOCKED") throw fail("The template is open in another program. Close it and try again.", "LOCKED"); if (e.code === "MISSING") throw fail("The template file was not found.", "MISSING"); if (e.code === "PROTECTED") throw fail("The template has a password. Remove the password in Excel, then choose it again.", "PROTECTED"); throw fail("The template could not be read. Open it in Excel, save it as .xlsx and choose it again.", why?.code || "UNREADABLE"); }
  if (!list.length) throw fail("No column headings were found in the template. Write the headings in one row, save the template and choose it again.");
  const { named } = D, project = { sheets: require("./template.cjs").sdAsd("x").sheets }, own = {};
  for (const s of list) { const d = named(s.name, project, "names").dest; if (d && !own[d]) own[d] = s; }
  const two = own.SD && own.ASD, first = own.SD || own.ASD || list[0];
  return { shared: !two, sheets: Object.fromEntries(DESTS.map((d) => [d, two ? own[d] : first])) };
}
const fileOf = (home, id) => path.join(home, "template-" + id + ".bin");
/** Keeps the layout beside the project and returns its id. The same template always gets the same id. */
async function store(home, layout) {
  const b = v8.serialize(layout), id = crypto.createHash("sha256").update(JSON.stringify(layout)).digest("hex").slice(0, 16), f = fileOf(home, id);
  await fsp.mkdir(home, { recursive: true }); if (!fs.existsSync(f)) { const tmp = f + "." + crypto.randomUUID().slice(0, 8) + ".tmp"; await fsp.writeFile(tmp, b, { mode: 0o600 }); await fsp.rename(tmp, f); }
  return id;
}
async function load(home, id) { if (!home || !/^[0-9a-f]{16}$/.test(id || "")) return null; try { return v8.deserialize(await fsp.readFile(fileOf(home, id))); } catch { return null; } }
module.exports = { readTemplate, store, load, headings, DESTS };
