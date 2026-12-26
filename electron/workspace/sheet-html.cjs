"use strict";
// A spreadsheet as a printable HTML page: one table per sheet, header row repeated on every printed page.
// Chromium prints it (register.cjs htmlPdf), so Hindi and Marathi are shaped correctly and long text wraps.
const fs = require("node:fs");
const SHEETS = ["xlsx", "xls", "xlsm", "ods", "csv"];
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const NUMBER = /^[-+]?[\d,]*\.?\d+%?$/;
function sheetHtml(file) {
  const X = require("xlsx");
  const wb = X.read(fs.readFileSync(file), { type: "buffer", cellDates: true, dense: true });
  const parts = [];
  for (const name of wb.SheetNames) {
    const rows = X.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: false, defval: "", blankrows: false }).slice(0, 20000);
    // Columns that are empty everywhere at the right end are left out.
    let cols = rows.reduce((n, r) => Math.max(n, r.length), 0);
    while (cols > 0 && rows.every((r) => !String(r[cols - 1] ?? "").trim())) cols--;
    if (!rows.length || !cols) continue;
    // Short values stay on one line; only long text wraps, at spaces. Numbers are right-aligned.
    const cell = (tag, v) => { const t = String(v ?? "").trim(); return "<" + tag + (NUMBER.test(t) ? ' class="n"' : t.length > 28 ? ' class="w"' : "") + ">" + esc(t) + "</" + tag + ">"; };
    const line = (tag, r) => "<tr>" + Array.from({ length: cols }, (_, c) => cell(tag, r[c])).join("") + "</tr>";
    // Wide sheets get a smaller font so that every column fits across the page.
    const size = cols > 24 ? "s3" : cols > 16 ? "s2" : "";
    parts.push("<section class=\"" + size + "\"><h1>" + esc(name) + "</h1><table><thead>" + line("th", rows[0]) + "</thead><tbody>" + rows.slice(1).map((r) => line("td", r)).join("") + "</tbody></table></section>");
  }
  if (!parts.length) throw Object.assign(Error("This spreadsheet has no data to convert."), { code: "EMPTY" });
  return "<!doctype html><html><head><meta charset=\"utf-8\"><style>" +
    "@page{size:A4 landscape;margin:10mm}body{margin:0;font:8pt 'Segoe UI','Nirmala UI','Mangal',Arial,sans-serif;color:#141a1f}" +
    "h1{font-size:11pt;margin:0 0 6px}section{break-after:page}section:last-child{break-after:auto}" +
    "table{border-collapse:collapse;width:100%}th,td{border:.5pt solid #c6d0d6;padding:2px 4px;text-align:left;vertical-align:top;white-space:nowrap}" +
    "th{background:#eaf2f5;font-weight:600;white-space:normal;overflow-wrap:break-word}.w{white-space:normal;overflow-wrap:break-word;min-width:28mm}" +
    "thead{display:table-header-group}tr{break-inside:avoid}.n{text-align:right}.s2{font-size:6.5pt}.s3{font-size:5.5pt}.s2 td,.s3 td,.s2 th,.s3 th{padding:1px 3px}" +
    "</style></head><body>" + parts.join("") + "</body></html>";
}
module.exports = { sheetHtml, SHEETS };
