"use strict";
// Master Sync Studio: writes Combined_Master.xlsx without ever leaving a broken file. The new workbook is written to a
// temporary file beside the target, read back and checked, and only then renamed over the target. Each version is kept
// in "<name> Backups". A target that was edited by hand since the last publish is copied aside before anything happens.
const fs = require("node:fs"), fsp = require("node:fs/promises"), path = require("node:path"), crypto = require("node:crypto");
const { backups } = require("./watch.cjs");
const LIMIT = 1048576, KEEP = 20;
const fail = (m, code) => Object.assign(Error(m), { code });
const two = (n) => String(n).padStart(2, "0");
const stamp = (d = new Date()) => d.getFullYear() + "-" + two(d.getMonth() + 1) + "-" + two(d.getDate()) + " " + two(d.getHours()) + two(d.getMinutes()) + two(d.getSeconds());
async function sha256(f) { const h = crypto.createHash("sha256"); for await (const c of fs.createReadStream(f)) h.update(c); return h.digest("hex"); }
/** A stored day ("2026-03-05" or a Date) as midnight UTC, which Excel shows as that day in every time zone. The reader gives dates at UTC midnight. */
function day(v) {
  if (v === null || v === undefined || v === "") return null;
  if (v instanceof Date) return Number.isNaN(+v) ? null : new Date(Date.UTC(v.getUTCFullYear(), v.getUTCMonth(), v.getUTCDate()));
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v)); return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
}
/** The value as Excel should store it for the column type. Aadhaar is a number with format "0", never in E notation. */
function cell(v, type) {
  if (v === null || v === undefined || v === "") return null;
  if (type === "date") return day(v) ?? String(v);
  if (type === "aadhaar") { const d = String(v).replace(/[\s-]/g, ""); return /^\d{1,15}$/.test(d) ? Number(d) : String(v); }
  if (type === "number" || type === "integer") { const n = typeof v === "number" ? v : Number(String(v).replace(/,/g, "")); return Number.isFinite(n) ? n : String(v); }
  if (type === "bool") return typeof v === "boolean" ? v : /^(true|yes|y|1)$/i.test(String(v));
  return typeof v === "string" ? v : String(v);
}
const FORMAT = { date: "dd/mm/yyyy", aadhaar: "0", integer: "0", mobile: "0" };
/** Layout from the template workbook: widths and styles of the header and the first data row, by column name. */
async function layout(template) {
  if (!template) return {};
  const E = require("exceljs"), wb = new E.Workbook(); await wb.xlsx.readFile(template); const out = {};
  wb.eachSheet((ws) => { const cols = {}; ws.getRow(1).eachCell((c, i) => { const n = String(c.text || "").trim(); if (!n) return; const d = ws.getRow(2).getCell(i); cols[n.toLowerCase()] = { width: ws.getColumn(i).width, head: structuredClone(c.style || {}), data: d.value === null || d.value === undefined ? { numFmt: d.numFmt } : structuredClone(d.style || {}) }; }); out[ws.name.toLowerCase()] = cols; });
  return out;
}
const HEAD = { font: { bold: true, color: { argb: "FF1F2937" } }, fill: { type: "pattern", pattern: "solid", fgColor: { argb: "FFDDF4F2" } }, alignment: { vertical: "middle" }, border: { bottom: { style: "thin", color: { argb: "FF9CA3AF" } } } };
/** Writes the sheets with the streaming writer, so a large master does not need the whole workbook in memory. */
async function write(file, sheets, look = {}) {
  const E = require("exceljs"), wb = new E.stream.xlsx.WorkbookWriter({ filename: file, useStyles: true, useSharedStrings: false });
  for (const s of sheets) {
    const t = look[s.name.toLowerCase()] || {}, cols = s.columns, ws = wb.addWorksheet(s.name, { views: [{ state: "frozen", ySplit: 1 }] });
    ws.columns = cols.map((c, i) => { const x = t[c.name.toLowerCase()], fmt = c.format || x?.data?.numFmt || FORMAT[c.type]; return { key: "c" + i, width: c.width || x?.width || Math.min(40, Math.max(10, c.name.length + 4)), style: { ...(x?.data || {}), ...(fmt ? { numFmt: fmt } : {}) } }; });
    const h = ws.addRow(cols.map((c) => c.name)); cols.forEach((c, i) => { h.getCell(i + 1).style = t[c.name.toLowerCase()]?.head || HEAD; }); h.commit();
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: Math.max(1, cols.length) } };
    let r = 1;
    for (const rec of s.rows) {
      r++; const f = (x) => ({ formula: String(x).replace(/^=/, "").replace(/\{r(ow)?\}/g, r) }), v = (c) => rec[c.name];
      const row = ws.addRow(cols.map((c) => (c.formula ? f(c.formula) : v(c) && typeof v(c) === "object" && v(c).formula ? f(v(c).formula) : cell(v(c), c.type))));
      row.commit();
    }
    ws.commit();
  }
  await wb.commit();
}
/** Reads the written file back: the sheet names in order and the number of rows in each. */
function verify(file, sheets) {
  const X = require("xlsx"), wb = X.readFile(file, { cellFormula: false, cellHTML: false, cellText: false, sheetStubs: false });
  const names = wb.SheetNames; if (names.join("\n") !== sheets.map((s) => s.name).join("\n")) throw fail("The new workbook did not contain the expected sheets. The last good file was kept.", "VERIFY_FAILED");
  for (const s of sheets) { const ref = wb.Sheets[s.name]["!ref"], rows = ref ? X.utils.decode_range(ref).e.r + 1 : 0; if (rows !== s.rows.length + 1) throw fail(`The sheet ${s.name} has ${rows - 1} rows instead of ${s.rows.length}. The last good file was kept.`, "VERIFY_FAILED"); }
}
const locked = (e) => ["EBUSY", "EPERM", "EACCES"].includes(e?.code);
/** Version backups are pruned to the newest `keep`; copies of hand edits are never removed automatically. */
async function prune(dir, base, keep) {
  const re = new RegExp("^" + base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + " v(\\d+) "), l = (await fsp.readdir(dir).catch(() => [])).map((n) => [n, re.exec(n)]).filter((x) => x[1]).sort((a, b) => b[1][1] - a[1][1]);
  for (const [n] of l.slice(keep)) await fsp.rm(path.join(dir, n), { force: true }).catch(() => {});
}
/**
 * Publishes. `last` is { version, hash } of the previous publish. Throws code LOCKED (retry later, nothing changed),
 * MANUAL_EDIT (hand-edited copy saved, waiting for a decision) or TOO_MANY_ROWS.
 * `writer(file)` replaces the typed writer (combine mode copies cells as they are); `sheets` then only gives each sheet's
 * name and rows, which the check after writing compares with the file. `check(file)` replaces that check.
 */
async function publish({ destination, sheets, last = null, force = false, template = "", keep = KEEP, io = fsp, folder = "", writer = null, check = null, limit = LIMIT }) {
  for (const s of sheets) if (s.rows.length + 1 > limit) throw fail(`The sheet ${s.name} would have ${s.rows.length.toLocaleString("en-IN")} rows. Excel allows at most ${(LIMIT - 1).toLocaleString("en-IN")} rows below the header. Split this destination into more sheets.`, "TOO_MANY_ROWS");
  const dir = path.dirname(destination), base = path.parse(destination).name, safe = backups(destination, folder); await fsp.mkdir(safe, { recursive: true });
  let manual = null;
  const now = fs.existsSync(destination) ? await sha256(destination).catch((e) => { if (locked(e)) throw fail("The master workbook is open in another program. It will be updated when it is closed.", "LOCKED"); throw e; }) : null;
  if (now && now !== last?.hash) {
    manual = path.join(safe, base + (last?.hash ? " manual edit " : " before sync ") + stamp() + ".xlsx");
    if (!fs.existsSync(manual)) await fsp.copyFile(destination, manual);
    if (!force) throw Object.assign(fail(last?.hash ? "The master workbook was changed by hand since the last update. A copy of the edited file was saved in the backups folder. Choose whether to update it anyway." : "A workbook with this name already exists. A copy was saved in the backups folder. Choose whether to replace it.", "MANUAL_EDIT"), { manual, hash: now });
  }
  const tmp = path.join(dir, "." + base + "." + crypto.randomUUID().slice(0, 8) + ".tmp");
  try {
    if (writer) await writer(tmp); else await write(tmp, sheets, await layout(template));
    if (check) await check(tmp); else verify(tmp, sheets);
    const hash = await sha256(tmp), size = (await fsp.stat(tmp)).size, version = (last?.version || 0) + 1;
    try { await io.rename(tmp, destination); } catch (e) { if (locked(e)) throw fail("The master workbook is open in another program. It will be updated when it is closed. The last good file was kept.", "LOCKED"); throw e; }
    const backup = path.join(safe, base + " v" + version + " " + stamp() + ".xlsx");
    await require("./native-copy.cjs")([[destination, backup]]).catch(() => {});
    await prune(safe, base, keep);
    return { file: destination, version, hash, size, backup, manual, counts: Object.fromEntries(sheets.map((s) => [s.name, s.rows.length])) };
  } finally { await fsp.rm(tmp, { force: true }).catch(() => {}); }
}
/** Puts a backup back in the same safe way: copy beside the target, check its hash, rename over the target. */
async function restore({ destination, backup, io = fsp, folder = "" }) {
  if (!fs.existsSync(backup)) throw fail("This version is no longer in the backups folder.", "NOT_FOUND");
  const tmp = path.join(path.dirname(destination), "." + path.parse(destination).name + "." + crypto.randomUUID().slice(0, 8) + ".tmp");
  try {
    await fsp.copyFile(backup, tmp); const hash = await sha256(tmp); if (hash !== (await sha256(backup))) throw fail("The copy failed its integrity check. Nothing was changed.", "INTEGRITY_FAILED");
    const now = fs.existsSync(destination) ? path.join(backups(destination, folder), path.parse(destination).name + " before rollback " + stamp() + ".xlsx") : null; if (now) await fsp.copyFile(destination, now);
    try { await io.rename(tmp, destination); } catch (e) { if (locked(e)) throw fail("The master workbook is open in another program. Close it and try again.", "LOCKED"); throw e; }
    return { file: destination, hash, size: (await fsp.stat(destination)).size, saved: now };
  } finally { await fsp.rm(tmp, { force: true }).catch(() => {}); }
}
/** A separate report workbook (issues, quality, lineage). Never part of the master. */
async function report(file, sheets) {
  await write(file, sheets.map((s) => ({ name: s.name.slice(0, 31), columns: s.columns.map((c) => (typeof c === "string" ? { name: c, type: "text" } : c)), rows: s.rows.map((r) => (Array.isArray(r) ? Object.fromEntries(s.columns.map((c, i) => [typeof c === "string" ? c : c.name, r[i]])) : r)) })));
  return file;
}
module.exports = { publish, restore, report, write, verify, sha256, cell, day, LIMIT, stamp, HEAD };
