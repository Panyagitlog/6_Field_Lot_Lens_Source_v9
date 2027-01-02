"use strict";
// Master Sync Studio, "combine as they are": every source sheet keeps its own columns. Sheets with the same name in
// different workbooks are stacked into one sheet of the master, their columns matched by heading; cell values and number
// formats are copied unchanged. The master gets the house look (styled, frozen, filtered heading row, column widths, long
// numbers never in E notation) and a "Source Files" sheet that tells where every row came from. Workbooks with exactly the
// same content are taken once. Source files are only read.
const fs = require("node:fs"), path = require("node:path");
const W = require("./watch.cjs"), P = require("./publish.cjs"), R = require("./read.cjs"), D = require("./detect.cjs");
const SOURCES = "Source Files", META = "combine";
// Excel error codes as SheetJS stores them, and their text.
const ERRORS = { 0: "#NULL!", 7: "#DIV/0!", 15: "#VALUE!", 23: "#REF!", 29: "#NAME?", 36: "#NUM!", 42: "#N/A" }, errorOf = (x) => x.w || ERRORS[x.v] || "#N/A";
const SOURCE_COLS = ["File", "Folder", "Sheet", "Combined into", "Rows", "From row", "To row", "Status", "Note"];
const empty = (x) => !x || x.v === null || x.v === undefined || (typeof x.v === "string" && !x.v.trim());
const norm = (v) => String(v ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const letter = (c) => { let s = ""; for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
const byPath = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
const filled = (row) => { let n = row?.length || 0; while (n && empty(row[n - 1])) n--; return n; };
const COPY = /(\s*-\s*copy(\s*\(\d+\))?|\s*\(\d+\)|^copy of\s+)/i, better = (a, b) => { const x = path.parse(a).name, y = path.parse(b).name; return (COPY.test(x) ? 1 : 0) - (COPY.test(y) ? 1 : 0) || x.length - y.length || byPath(a, b); };
const count = (n, one, many = one + "s") => n.toLocaleString("en-IN") + " " + (n === 1 ? one : many);

/**
 * layoutOf(sheet) → { at, cols: [{ title, key, width }] } | null. `at` is the heading row (data starts below it). The
 * heading is found by the same detector as the master mode; a title row above it is left out. A sheet without a
 * recognisable heading uses its first filled row. Two columns with the same heading are told apart in order ("#2").
 */
function layoutOf(sheet) {
  const cells = sheet.cells || [], h = D.findHeader(sheet.rows);
  let at = h.row;
  if (at < 0) { at = cells.findIndex((r) => filled(r) > 0); if (at < 0) return null; }
  // A two-row heading counts its upper row only when that row is not a single title spread over the columns.
  const upper = h.rows?.length === 2 ? h.rows[0] : -1, title = upper >= 0 && new Set((cells[upper] || []).filter((x) => !empty(x)).map((x) => norm(x.v))).size <= 1;
  let width = filled(cells[at]); for (let r = at + 1; r < cells.length; r++) width = Math.max(width, filled(cells[r]));
  const seen = new Map(), cols = [];
  for (let c = 0; c < width; c++) {
    let x = cells[at]?.[c];
    if (empty(x) && upper >= 0 && !title) x = cells[upper]?.[c];
    if (empty(x)) { const v = sheet.rows[at]?.[c]; if (v !== null && v !== undefined && String(v).trim()) x = { t: "s", v: String(v) }; } // a merged heading
    const name = empty(x) ? "" : String(x.v), base = norm(name) || "column " + letter(c).toLowerCase(), n = (seen.get(base) || 0) + 1; seen.set(base, n);
    cols.push({ title: name, key: n > 1 ? base + " #" + n : base, width: sheet.widths?.[c] || 0 });
  }
  return { at, cols };
}

/** The workbooks of the source folders, in a stable order. Folders that do not answer are listed, never treated as empty. */
async function gather(project) {
  const skip = W.ignorer(project), seen = new Set(), files = [], offline = [];
  for (const s of project.sources || []) {
    if (!(await W.reachable(s.path))) { offline.push(s.path); continue; }
    const listing = await W.list(s.path, s.recursive !== false, skip);
    offline.push(...listing.errors.map((e) => e.path));
    for (const f of listing.files) { const k = f.toLowerCase(); if (!seen.has(k)) { seen.add(k); files.push(f); } }
  }
  return { files: files.sort(byPath), offline };
}

/**
 * combine(files) → { sheets: [{ name, cols, rows: cell[][] }], sources: [{ file, name, status, note, sheets: [...] }] }.
 * Hidden and empty sheets are listed but not copied. A file whose content equals an earlier one is listed as a duplicate.
 */
async function combine(files, { progress = () => {} } = {}) {
  const out = new Map(), sources = [], hashes = new Map(), keeper = new Map();
  // Identical files: the one whose name looks least like a copy ("x - Copy (2).xlsx", "Copy of x.xlsx") is read.
  for (const file of files) { try { const h = await P.sha256(file), k = keeper.get(h); hashes.set(file, h); if (!k || better(file, k) < 0) keeper.set(h, file); } catch (e) { hashes.set(file, e); } }
  for (let i = 0; i < files.length; i++) {
    const file = files[i], entry = { file, name: path.basename(file), status: "combined", note: "", sheets: [] }, hash = hashes.get(file); sources.push(entry);
    progress(i + 1, files.length, file);
    if (hash instanceof Error) { entry.status = ["EBUSY", "EPERM", "EACCES"].includes(hash.code) ? "locked" : "unreadable"; entry.note = hash.code === "ENOENT" ? "This file no longer exists." : entry.status === "locked" ? "This workbook is open in another program or locked. It will be tried again." : "This file could not be opened."; continue; }
    if (keeper.get(hash) !== file) { entry.status = "duplicate"; entry.note = "Same content as " + path.basename(keeper.get(hash)) + ", so its rows were not added again."; continue; }
    let wb; try { wb = R.readWorkbook(file, { cells: true }); } catch (e) { entry.status = e.code === "LOCKED" ? "locked" : "unreadable"; entry.note = e.message; continue; }
    for (const sh of wb.sheets) {
      if (sh.hidden) { entry.sheets.push({ sheet: sh.name, status: "hidden", rows: 0, note: "Hidden sheet, not copied." }); continue; }
      const lay = layoutOf(sh); if (!lay) { entry.sheets.push({ sheet: sh.name, status: "empty", rows: 0, note: "No data." }); continue; }
      const k = norm(sh.name); let o = out.get(k);
      if (!o) out.set(k, (o = { name: sh.name, cols: [], index: new Map(), rows: [] }));
      const map = lay.cols.map((c) => {
        let j = o.index.get(c.key);
        if (j === undefined) { j = o.cols.length; o.index.set(c.key, j); o.cols.push({ ...c }); }
        else { if (!o.cols[j].title && c.title) o.cols[j].title = c.title; if (!o.cols[j].width && c.width) o.cols[j].width = c.width; }
        return j;
      });
      const from = o.rows.length;
      for (let r = lay.at + 1; r < sh.cells.length; r++) {
        const row = sh.cells[r] || []; if (!row.some((x) => !empty(x))) continue; // only completely blank rows are left out
        const to = []; for (let c = 0; c < row.length && c < map.length; c++) if (!empty(row[c])) to[map[c]] = row[c];
        o.rows.push(to);
      }
      const n = o.rows.length - from;
      entry.sheets.push({ sheet: sh.name, status: "combined", into: o.name, rows: n, first: n ? from + 2 : null, last: n ? o.rows.length + 1 : null, note: lay.at > 0 ? "Heading on row " + (lay.at + 1) + "; the title rows above it were left out." : "" });
    }
  }
  return { sheets: [...out.values()].map(({ name, cols, rows }) => ({ name, cols, rows })), sources };
}

/** The value as stored in the source. A formula gives its last calculated value; an error stays the same error. */
function value(x) {
  if (empty(x)) return null;
  if (x.t === "e") return { error: errorOf(x) };
  if (x.t === "d") return x.v instanceof Date ? x.v : new Date(x.v);
  if (x.t === "b") return !!x.v;
  return x.v;
}
/** The source's number format. A long whole number without a format gets "0", so an ID or Aadhaar never shows as 1.23E+11. */
function format(x) {
  if (empty(x)) return null;
  if (x.t === "n") return x.z && x.z !== "General" ? x.z : Number.isInteger(x.v) && Math.abs(x.v) >= 1e11 ? "0" : null;
  if (x.t === "d") return x.z && x.z !== "General" ? x.z : "dd/mm/yyyy";
  return x.z === "@" ? "@" : null;
}
/** The value as Excel would show it, for the preview and for column widths. */
function shown(x) {
  if (empty(x)) return "";
  if (x.t === "e") return errorOf(x);
  if (x.t === "n" && x.z && x.z !== "General") { try { return require("xlsx").SSF.format(x.z, x.v); } catch { return String(x.v); } }
  if (x.t === "d") { const d = x.v instanceof Date ? x.v : new Date(x.v); return Number.isNaN(+d) ? String(x.v) : String(d.getUTCDate()).padStart(2, "0") + "/" + String(d.getUTCMonth() + 1).padStart(2, "0") + "/" + d.getUTCFullYear(); }
  return String(x.v);
}
const widthOf = (c, rows, i) => { if (c.width) return Math.min(80, Math.max(4, c.width)); let w = c.title.length; for (let r = 0; r < rows.length && r < 300; r++) w = Math.max(w, shown(rows[r][i]).length); return Math.min(50, Math.max(8, w + 2)); };

/** The rows of the "Source Files" sheet. */
function sourceRows(sources) {
  const rows = [], FILE = { duplicate: "Duplicate, skipped", locked: "Locked, skipped", unreadable: "Could not be read" }, SHEET = { combined: "Combined", hidden: "Hidden, skipped", empty: "Empty" };
  for (const f of sources) {
    const at = [f.name, path.dirname(f.file)];
    if (!f.sheets.length) { rows.push([...at, null, null, 0, null, null, FILE[f.status] || "No sheet", f.note || null]); continue; }
    for (const s of f.sheets) rows.push([...at, s.sheet, s.into || null, s.rows, s.first, s.last, SHEET[s.status] || s.status, s.note || null]);
  }
  return rows;
}

/** Writes the combined workbook with the streaming writer: data sheets first, then the "Source Files" sheet. */
async function writeBook(file, built, sourceName, srcRows) {
  const E = require("exceljs"), wb = new E.stream.xlsx.WorkbookWriter({ filename: file, useStyles: true, useSharedStrings: false });
  const head = (ws, titles) => { const h = ws.addRow(titles.map((t) => t || null)); for (let i = 1; i <= titles.length; i++) h.getCell(i).style = P.HEAD; h.commit(); ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: Math.max(1, titles.length) } }; };
  for (const s of built.sheets) {
    const ws = wb.addWorksheet(s.name, { views: [{ state: "frozen", ySplit: 1 }] });
    ws.columns = s.cols.map((c, i) => ({ key: "c" + i, width: widthOf(c, s.rows, i) }));
    head(ws, s.cols.map((c) => c.title));
    for (const r of s.rows) {
      const row = ws.addRow(s.cols.map((_, i) => value(r[i])));
      for (let i = 0; i < s.cols.length; i++) { const f = format(r[i]); if (f) row.getCell(i + 1).numFmt = f; }
      row.commit();
    }
    ws.commit();
  }
  const ws = wb.addWorksheet(sourceName, { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = [30, 40, 22, 22, 9, 10, 10, 18, 60].map((width, i) => ({ key: "s" + i, width }));
  head(ws, SOURCE_COLS); for (const r of srcRows) ws.addRow(r).commit(); ws.commit();
  await wb.commit();
}

/** A short account of one combination, kept with the project and shown on the screen. */
function summarise(built, offline = []) {
  const counts = Object.fromEntries(built.sheets.map((s) => [s.name, s.rows.length])), total = Object.values(counts).reduce((a, b) => a + b, 0), by = (st) => built.sources.filter((f) => f.status === st);
  return {
    at: Date.now(), total, counts, offline,
    workbooks: built.sources.length, combined: by("combined").length,
    duplicates: by("duplicate").map((f) => ({ file: f.file, name: f.name, note: f.note })),
    problems: [...by("locked"), ...by("unreadable")].map((f) => ({ file: f.file, name: f.name, note: f.note })),
    sheets: built.sheets.map((s) => ({ name: s.name, rows: s.rows.length, columns: s.cols.map((c, i) => c.title || "Column " + letter(i)) })),
    sources: built.sources.slice(0, 500).map((f) => ({ name: f.name, file: f.file, status: f.status, note: f.note, sheets: f.sheets.slice(0, 200) })),
  };
}
const sentence = (s) => "Combined " + count(s.combined, "workbook") + " into " + count(s.sheets.length, "sheet") + " with " + count(s.total, "row") + (s.duplicates.length ? "; " + count(s.duplicates.length, "identical copy", "identical copies") + " skipped" : "") + (s.problems.length ? "; " + count(s.problems.length, "workbook") + " could not be read" : "");

/**
 * The run of a combine project, with the same face as the master pipeline: look, publish, pause, resume, state.
 * The master is rebuilt from all sources whenever a source changed; nothing is published when no row was found.
 */
function createCombiner({ project, store, emit = () => {}, who = () => "", io }) {
  let busy = null, paused = false, retry = null, loaded = false, sig = null;
  const state = { status: "idle", text: "", last: null, published: null, duration: 0, counts: {}, summary: null };
  const say = (type, text, extra = {}) => { state.text = text; emit(type, text, extra); };
  const later = (ms) => { clearTimeout(retry); retry = setTimeout(() => look().catch(() => {}), ms); retry.unref?.(); };
  const note = (t, action, detail = "") => t.run("insert into audit values ($1, $2, $3, $4)", [Date.now(), who() || "", action, detail]);
  const status = () => ({ status: paused ? "paused" : state.status, text: state.text, last: state.last, published: state.published });
  async function load() {
    if (loaded) return; loaded = true;
    const m = await store.one("select v from meta where k = $1", [META]).catch(() => null); let j = null; try { j = m ? JSON.parse(m.v) : null; } catch { /* Rebuilt at the next look. */ }
    if (j) { sig = j.sig || null; state.summary = j.summary || null; state.counts = j.summary?.counts || {}; }
    const v = await store.one("select version, ts from versions order by version desc limit 1"); if (v) state.published = { version: v.version, at: v.ts };
  }
  const remember = (s, summary) => store.write(async (t) => { await t.run("delete from meta where k = $1", [META]); await t.run("insert into meta values ($1, $2)", [META, JSON.stringify({ sig: s, summary })]); }).then(() => { sig = s; });
  async function prints(files) { const l = []; for (const f of files) { try { const p = await W.fingerprint(f); l.push([f, p.size, p.mtime, p.print]); } catch (e) { l.push([f, e.code || "error"]); } } return JSON.stringify([project.destination, project.backups || "", l]); }
  async function publishBuilt(built, summary, force) {
    const last = await store.one("select version, hash from versions order by version desc limit 1"), names = new Set(built.sheets.map((s) => s.name.toLowerCase()));
    let src = SOURCES; for (let i = 2; names.has(src.toLowerCase()); i++) src = SOURCES + " " + i;
    const srcRows = sourceRows(built.sources), sheets = [...built.sheets.map((s) => ({ name: s.name, rows: s.rows })), { name: src, rows: srcRows }];
    let r;
    try { r = await P.publish({ destination: project.destination, sheets, last, force, io, folder: project.backups || "", writer: (f) => writeBook(f, built, src, srcRows) }); }
    catch (e) {
      if (e.code === "LOCKED") { state.status = "waiting"; say("waiting", e.message); later(15000); return { waiting: true, error: e.message, code: e.code }; }
      if (e.code === "MANUAL_EDIT") { await store.write((t) => note(t, "Manual edit found", path.basename(e.manual))); state.status = "waiting"; say("waiting", e.message, { manual: e.manual }); return { waiting: true, manual: e.manual, error: e.message, code: e.code }; }
      state.status = "error"; say("error", e.message); throw e;
    }
    delete r.counts[src];
    await store.write(async (t) => { await t.run("insert into versions values ($1, $2, $3, $4, $5, $6, $7)", [r.version, Date.now(), r.file, r.backup, r.hash, r.size, JSON.stringify(r.counts)]); await note(t, "Published version " + r.version, sentence(summary)); });
    state.published = { version: r.version, at: Date.now() }; say("published", "Version " + r.version + " of " + path.basename(r.file) + " was saved.", { version: r.version });
    return r;
  }
  async function run({ full = false, force = false } = {}) {
    if (paused && !full && !force) return { paused: true, files: 0, changed: 0, results: [] };
    await load();
    const t0 = Date.now(), end = (o) => { state.duration = Date.now() - t0; state.last = { at: Date.now(), files: o.files, changed: o.changed, duration: state.duration }; if (state.status === "running") state.status = paused ? "paused" : "idle"; return { results: [], published: null, duration: state.duration, ...o }; };
    state.status = "running"; say("progress", "Looking for workbooks");
    try {
      if (!project.destination) { state.status = "waiting"; say("waiting", "Choose where to save the combined workbook."); return end({ files: 0, changed: 0, summary: "No destination is set." }); }
      const g = await gather(project);
      if (g.offline.length) { state.status = "waiting"; say("waiting", "A source folder is not reachable: " + g.offline.join(", ") + ". The combined workbook is not changed until it is back."); later(60000); return end({ files: 0, changed: 0, summary: "A source folder is not reachable, so nothing was changed." }); }
      const s = await prints(g.files), last = await store.one("select version, file from versions order by version desc limit 1");
      if (!full && !force && last && fs.existsSync(project.destination) && s === sig) return end({ files: 0, changed: 0, summary: "No workbook changed since the last update." });
      const built = await combine(g.files, { progress: (done, total, f) => say("progress", "Read " + path.basename(f), { done, total }) }), summary = summarise(built, g.offline);
      state.summary = summary; state.counts = summary.counts;
      const results = summary.problems.map((p) => ({ file: p.file, error: p.note }));
      // A previously published master must lose its last rows too. Never clear it on a read failure.
      const clearPrevious = last?.file === project.destination && project.sources?.length && !results.length;
      if (!summary.total && !clearPrevious) {
        await remember(results.length ? null : s, summary); state.status = "waiting";
        say("waiting", g.files.length ? "No rows were found in the source workbooks, so the combined workbook was not changed." : "No workbook was found in the source folders yet.");
        return end({ files: summary.combined, changed: 0, results, summary: g.files.length ? "No rows were found, so nothing was saved." : "No workbook was found in the source folders." });
      }
      say("changed", sentence(summary) + ".", { changed: summary.total });
      const pub = await publishBuilt(built, summary, force);
      // A locked master is tried again at once; a hand edit waits for a decision; a locked source is read again later.
      if (pub.code !== "LOCKED") await remember(results.length ? null : s, summary);
      if (results.length) later(W.backoff(2));
      return end({ files: summary.combined, changed: summary.total, results, published: pub, summary: sentence(summary) + (pub.version ? ", version " + pub.version + " saved" : pub.error ? ". " + pub.error : "") });
    } catch (e) { state.status = "error"; say("error", e.message); throw e; }
  }
  function look(opts = {}) { if (busy) return busy.then(() => look(opts)); busy = run(opts).finally(() => (busy = null)); return busy; }
  /** What the combined workbook would hold, without writing it: sheets, columns, row counts and the first rows. */
  async function preview({ n = 5 } = {}) {
    const g = await gather(project), built = await combine(g.files), summary = summarise(built, g.offline);
    return { ...summary, files: g.files.length, sample: built.sheets.map((s, k) => ({ name: s.name, columns: summary.sheets[k].columns, rows: s.rows.slice(0, n).map((r) => s.cols.map((_, i) => shown(r[i]))) })) };
  }
  return {
    kind: "combine", get project() { return project; }, set(p) { project = p; sig = null; }, state, store,
    look, preview, summary: async () => { await load(); return { ...status(), summary: state.summary }; },
    publish: (o = {}) => look({ full: true, force: !!o.force }).then((r) => r.published || { skipped: r.summary }),
    pause() { paused = true; state.status = "paused"; return state.status; }, resume() { paused = false; state.status = "idle"; return state.status; },
    get paused() { return paused; }, stop() { clearTimeout(retry); },
  };
}
module.exports = { createCombiner, combine, layoutOf, gather, writeBook, sourceRows, summarise, shown, value, format, SOURCES };
