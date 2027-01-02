"use strict";
// Template projects: every row of the SD and ASD sheets in the input folder goes into Combined_Master.xlsx, in the columns
// of the uploaded template and checked by the employee's column rules. Rows with a problem stay in and are coloured.
// Changed workbooks are read again one by one; their rows are kept in the project database. Duplicates, conflicts and
// colours are worked out again from all rows at every synchronisation, so a corrected problem loses its colour.
// Input workbooks are only read. Checking and writing: unify-book.cjs.
const path = require("node:path"), crypto = require("node:crypto"), fs = require("node:fs"), fsp = require("node:fs/promises");
const W = require("./watch.cjs"), P = require("./publish.cjs"), R = require("./read.cjs"), D = require("./detect.cjs"), M = require("./map.cjs"), C = require("./columns.cjs"), L = require("./layout.cjs"), S = require("./secret.cjs"), B = require("./unify-book.cjs"), { COLS } = require("./store.cjs");
const DESTS = L.DESTS, READERS = 2, META = "unify", KEEP = 5, { checksOf, count } = B;
const uid = () => crypto.randomUUID(), sha = (s) => crypto.createHash("sha1").update(s).digest("hex"), pause = () => new Promise((r) => setImmediate(r));
const byPath = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
const norm = (v) => String(v ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const reportOf = (destination) => path.join(path.dirname(destination), path.parse(destination).name + " Error Report.xlsx");
/** Files that this engine writes beside the master and that must never be read as input. */
const { destinationOf, collectDocuments } = require("./documents.cjs");
const own = (project) => (project.destination ? [reportOf(project.destination), destinationOf(project)] : []);

// ---------- Which sheet is SD, which is ASD ----------
/** Names both destinations ("SD & ASD list"), so it says nothing about one row. */
function both(textValue, project) {
  let t = " " + norm(textValue) + " ", asd = false;
  const words = (name) => { const m = project.sheets.find((s) => s.name === name)?.match || {}; return [...(m.names || []), ...(m.programs || [])].map(norm).filter(Boolean).sort((a, b) => b.length - a.length); };
  for (const w of words("ASD")) while (t.includes(" " + w + " ")) { asd = true; t = t.replace(" " + w + " ", "  "); }
  return asd && words("SD").some((w) => t.includes(" " + w + " "));
}
/**
 * place(sheet, file, project, decided) → { kind: "SD"|"ASD"|"mixed"|"irrelevant"|"review", reason, header, data, programIndex, main }
 * Program values in the rows count most, then the sheet name, then the file name. Contradictions always go to a person.
 */
function place(sh, file, project, decided) {
  const c = D.classify(sh, { ...project, memory: {} }, file), rows = c.data?.rows || [], out = (kind, reason, main = null) => ({ kind, reason, header: c.header, data: rows, programIndex: c.programIndex, main });
  if (c.header.row < 0 || !rows.length) return out("irrelevant", c.header.row < 0 ? "No column headings were found" : "There are headings but no rows");
  const say = (name) => { const b = both(name, project); return { b, dest: b ? null : D.named(name, project, "names").dest }; }, sheetSays = say(sh.name), fileSays = say(path.parse(file).name);
  if (decided) return out(decided, "Chosen by you", sheetSays.dest);
  if (sh.hidden) return out("irrelevant", "Hidden sheet");
  const most = Math.max(0, ...project.sheets.map((s) => Math.round((c.fit?.[s.name] || 0) * s.columns.length))), enough = Math.min(2, ...project.sheets.map((s) => s.columns.length));
  if (most < enough) return sheetSays.dest ? out("review", "The sheet is named " + sheetSays.dest + ", but its columns do not match the template") : out("irrelevant", "Its columns do not match the template");
  const counts = c.evidence?.programCounts || {}, found = Object.keys(counts).filter((k) => counts[k] > 0), known = c.evidence?.known || 0, unknown = c.evidence?.unknown || 0;
  if (c.kind === "irrelevant" && !sheetSays.dest && !sheetSays.b && !found.length) return out("irrelevant", c.reasons.at(-1) || "Not student data");
  if (found.length > 1) return out("mixed", "The program column has SD and ASD rows", sheetSays.dest);
  if (found.length === 1) {
    if (sheetSays.dest && sheetSays.dest !== found[0]) return out("review", `The sheet is named ${sheetSays.dest}, but its program column says ${found[0]}`);
    if (!sheetSays.dest && unknown > (known + unknown) * 0.2) return out("review", "Many program values are not known");
    return out(found[0], "The program column says " + found[0], found[0]);
  }
  if (sheetSays.b) return out("review", "The sheet name mentions both SD and ASD");
  if (sheetSays.dest) return fileSays.dest && fileSays.dest !== sheetSays.dest ? out("review", `The sheet is named ${sheetSays.dest}, but the file is named ${fileSays.dest}`) : out(sheetSays.dest, "The sheet name says " + sheetSays.dest);
  if (fileSays.b) return out("review", "The file name mentions both SD and ASD");
  if (fileSays.dest) return out(fileSays.dest, "The file name says " + fileSays.dest);
  return out("review", "Nothing tells whether these rows are SD or ASD");
}

// ---------- One workbook → checked rows ----------
/** A value for the store: dates become { d }, because JSON has no dates. */
const pack = (v) => (v instanceof Date ? { d: v.toISOString().slice(0, 10) } : v);
/**
 * transform(file, project, decided) → { sheets, raw, review, heads }. decided: Map "<sheet>" → kind chosen by a person.
 * A doubtful column that is mandatory or part of a check for duplicates holds the sheet back; any other doubtful column
 * is left empty and listed, and the rows are used. raw rows with dest "?" have no place in the output (vals.why says it).
 */
async function readDocument(file, project, indexOnly, signal) {
  const E = require("../engines.cjs"), raw = [], at = Date.now();
  const add = (page, method, text) => {
    const v = [path.basename(file), page, method, text, file];
    raw.push({ file, sheet: "PDF", row: page, dest: "Documents", key: null,
      vals: JSON.stringify({ data: S.seal(project.id, v) }), hash: sha(JSON.stringify(v)), ok: true, approved: false, at });
  };
  if (indexOnly) add(0, "Reading queued", "");
  else {
    let doc;
    try {
      doc = await E.openPdf(await fsp.readFile(file));
      for (let n = 1; n <= doc.numPages; n++) {
        signal.throwIfAborted();
        const page = await doc.getPage(n);
        let text = (await E.pageLines(page)).map(l => l.text).join("\n").trim(), method = "PDF text";
        if (!text) {
          const { canvas } = await E.renderPage(doc, n, { width: 1500 });
          signal.throwIfAborted();
          text = (await (await E.ocr("eng")).recognize(canvas.toBuffer("image/png"), {}, { text: true })).data.text.trim();
          method = text ? "OCR ? verify" : "No text found";
        }
        page.cleanup();
        for (let i = 0; i < Math.max(1, text.length); i += 30000) add(n, method, text.slice(i, i + 30000));
      }
    } catch (e) {
      signal.throwIfAborted();
      add(raw.length + 1, "Read failed", String(e.message).slice(0, 1000));
    } finally { await doc?.destroy(); }
  }
  return { raw, heads: [], review: [], sheets: [{ file, sheet: "PDF", kind: "PDF", confidence: 1, header: 0,
    decided: false, reasons: indexOnly ? "Reading queued" : "See Documents", rows: raw.length, mapping: "[]", hidden: false }] };
}

async function transform(file, project, decided = new Map()) {
  const wb = R.readWorkbook(file, { shown: true }), out = { sheets: [], raw: [], review: [], heads: [] }, now = Date.now(), checks = checksOf(project), combo = new Set((project.combos || []).flat());
  const ask = (sheet, dest, source, what, detail) => out.review.push({ id: uid(), file, sheet, dest, source, what, detail: JSON.stringify(detail), at: now });
  const put = (sheet, r, dest, vals, hash = "", ok = false) => out.raw.push({ file, sheet, row: r + 1, dest, key: null, vals: JSON.stringify(vals), hash, ok, approved: false, at: now });
  for (const sh of wb.sheets) {
    await pause();
    const c = place(sh, file, project, decided.get(sh.name)), names = c.header.names, map = [];
    const info = { file, sheet: sh.name, kind: c.kind, confidence: 1, header: c.header.row, decided: decided.has(sh.name), reasons: c.reason, rows: 0, mapping: "[]", hidden: !!sh.hidden }; out.sheets.push(info);
    if (c.kind === "irrelevant") continue;
    out.heads.push(...names);
    const pending = (idx) => {
      for (const r of idx) {
        const data = [path.basename(file), sh.name, r + 1, ...sh.rows[r].map((x, k) => x == null || x === "" ? "" : (names[k] || "Column " + (k + 1)) + ": " + x)];
        put(sh.name, r, "Pending", { data: S.seal(project.id, data) }, sha(JSON.stringify([file, data])));
      }
    };
    const hold = (reason) => { pending(c.data); info.kind = "review"; info.reasons = reason; info.rows = c.data.length; ask(sh.name, "", "", "sheet", { reason, rows: c.data.length }); };
    if (c.kind === "review") { hold(c.reason); continue; }
    if (c.kind === "mixed" && c.programIndex < 0) { hold("There is no program column that tells SD and ASD rows apart"); continue; }
    const parts = { SD: [], ASD: [] };
    if (c.kind === "mixed") {
      const s = D.split(sh.rows, c.programIndex, project, c.data), seen = new Map(), dual = (r) => { const v = String(sh.rows[r][c.programIndex] ?? ""); if (!seen.has(v)) seen.set(v, both(v, project)); return seen.get(v); };
      for (const d of DESTS) for (const r of s[d] || []) (dual(r) ? s.unknown : parts[d]).push(r);
      for (const r of s.unknown.sort((a, b) => a - b)) {
        if (c.main && !dual(r)) { parts[c.main].push(r); continue; }
        const p = String(sh.rows[r][c.programIndex] ?? "").trim().slice(0, 100); put(sh.name, r, "?", { why: p ? "The program \"" + p + "\" is not clearly SD or ASD" : "The program is empty, so the row is neither SD nor ASD" });
      }
    } else parts[c.kind] = c.data;
    for (const ds of project.sheets) {
      const idx = parts[ds.name].sort((a, b) => a - b); if (!idx.length) continue;
      const cols = ds.columns, sug = M.suggest(names, idx.slice(0, 200).map((r) => sh.rows[r]), cols.filter((x) => !x.serial), project.memory?.mappings?.[ds.name] || {});
      map.push({ dest: ds.name, columns: sug });
      const doubt = sug.filter((m) => m.dest && m.review), at = new Map(sug.filter((m) => m.dest && !m.review).map((m) => [m.dest, m.index]));
      const vital = doubt.filter((m) => { const x = cols.find((y) => y.name === m.dest); return x.required || x.unique || x.duplicate || combo.has(x.name); });
      for (const m of doubt) ask(sh.name, ds.name, m.source, "column", { suggest: m.dest, confidence: m.confidence, reason: m.reason, held: vital.includes(m) });
      if (vital.length) { pending(idx); ask(sh.name, ds.name, "", "held", { rows: idx.length }); continue; }
      const from = cols.map((col) => (at.has(col.name) ? at.get(col.name) : -1)), secret = cols.map((col, k) => (S.sensitive(col) ? k : -1)).filter((k) => k >= 0);
      for (const r of idx) {
        const src = sh.rows[r], v = [], i = [];
        if (from.every((k) => k < 0 || C.blank(src[k]))) { put(sh.name, r, "?", { why: "The row has no value for any column of the template" }); continue; }
        cols.forEach((col, k) => { if (col.serial) return v.push(null); const x = C.check(from[k] < 0 ? null : src[from[k]], col, { spaces: checks.spaces }); v.push(pack(x.value)); for (const z of x.issues) i.push([k, z.kind, z.message]); });
        const hash = sha(JSON.stringify([v, i])); for (const k of secret) v[k] = S.seal(project.id, v[k]);
        put(sh.name, r, ds.name, { v, i }, hash, !i.length); info.rows++;
      }
    }
    info.mapping = JSON.stringify(map);
  }
  return out;
}

// ---------- The project ----------
const COPY = /(\s*-\s*copy(\s*\(\d+\))?|\s*\(\d+\)|^copy of\s+)/i, better = (a, b) => (COPY.test(path.parse(a).name) ? 1 : 0) - (COPY.test(path.parse(b).name) ? 1 : 0) || path.basename(a).length - path.basename(b).length || byPath(a, b);
const SHEET = { SD: "SD", ASD: "ASD", mixed: "SD and ASD", irrelevant: "Not used", review: "Waiting" }, BUSY = ["EBUSY", "EPERM", "EACCES"];
/** The same face as the other engines: look, publish, pause, resume, state, set, stop. */
function createUnifier({ project, store, emit = () => {}, who = () => "", io = fsp, settle = 1000, home = "" }) {
  let controller = new AbortController();
  const checkpoint = () => controller.signal.throwIfAborted();
  let busy = null, paused = false, retry = null, saved = null, layout = null, layoutId = null, spoke = false, held = false;
  const state = { status: "idle", text: "", last: null, published: null, duration: 0, summary: null };
  /** "running" is shown only while there is work: a silent look must not leave the screen on "Syncing". */
  const progress = (text, extra = {}) => { checkpoint(); spoke = true; state.status = "running"; emit("progress", text, extra); };
  const later = (ms) => { clearTimeout(retry); retry = setTimeout(() => look().catch(() => {}), ms); retry.unref?.(); };
  const note = (t, action, detail = "") => t.run("insert into audit values ($1, $2, $3, $4)", [Date.now(), who() || "", action, String(detail).slice(0, 2000)]);
  /** Something is needed from the employee or from Windows. The same message is announced once, not at every look. */
  const wait = (text, extra = {}) => { const news = state.text !== text; state.status = "waiting"; held = true; state.text = text; if (news || spoke) emit("waiting", text, extra); };
  async function ready() {
    if (saved) return;
    await store.write((t) => t.run("create table if not exists unify_files (path varchar, sig varchar, heads varchar)"));
    const m = await store.one("select v from meta where k = $1", [META]); let j = {}; try { j = m ? JSON.parse(m.v) : {}; } catch { /* Made again at the next look. */ }
    state.summary = j.summary || null; const v = await store.one("select version, ts from versions order by version desc limit 1"); if (v) state.published = { version: v.version, at: v.ts };
    saved = j;
  }
  const remember = (patch) => { saved = { ...saved, ...patch }; const v = JSON.stringify(saved); return store.write(async (t) => { await t.run("delete from meta where k = $1", [META]); await t.run("insert into meta values ($1, $2)", [META, v]); }); };
  /** What the stored rows of a file depend on besides the file: the rules, and the decisions about its own headings. */
  const rules = () => sha(JSON.stringify([2, project.sheets, project.programColumn, project.combos || [], checksOf(project).spaces]));
  const sigOf = (cfg, heads) => { const l = new Set(heads), m = project.memory?.mappings || {}; return sha(cfg + JSON.stringify(Object.keys(m).sort().map((d) => [d, Object.entries(m[d]).filter(([k]) => l.has(k)).sort()]))); };
  async function template() {
    if (layout && layoutId === project.layout) return layout;
    const l = await L.load(home, project.layout); if (!l) throw Object.assign(Error("The Excel template of this project is missing. Upload the template again in the settings."), { code: "INPUT" });
    layoutId = project.layout; return (layout = l);
  }
  async function decisions(file) { return new Map((await store.all("select ref, value from decisions where kind = 'sheet' and starts_with(ref, $1)", [file + "|"])).map((d) => [d.ref.slice(file.length + 1), d.value])); }
  const forget = async (t, p) => { for (const tb of ["raw", "review", "sheets"]) await t.run(`delete from ${tb} where file = $1`, [p]); await t.run("delete from unify_files where path = $1", [p]); await t.run("delete from files where path = $1", [p]); };
  const putFile = (t, f, status, error, tries) => t.run("insert into files values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9, $10)", [f.path, f.root, path.basename(f.path), f.size, f.mtime, f.print, status, error, Date.now(), tries]);
  async function importFile(f, cfg, indexOnly = false) {
    let out;
    try { out = /\.pdf$/i.test(f.path) ? await readDocument(f.path, project, indexOnly, controller.signal) : await transform(f.path, project, await decisions(f.path)); }
    catch (e) {
      if (!["LOCKED", "MISSING", "PROTECTED", "UNREADABLE"].includes(e.code)) throw e;
      const status = e.code === "LOCKED" ? "locked" : "unreadable"; // The rows of the last good reading stay until the file can be read again.
      await store.write(async (t) => { const [o] = await t.all("select tries from files where path = $1", [f.path]); await t.run("delete from files where path = $1", [f.path]); await putFile(t, f, status, e.message, (o?.tries || 0) + 1); });
      return { file: f.path, status, error: e.message };
    }
    checkpoint();
    await store.write(async (t) => { await forget(t, f.path); for (const k of ["raw", "review", "sheets"]) await t.append(k, COLS[k], out[k]); await t.run("insert into unify_files values ($1, $2, $3)", [f.path, indexOnly ? "queued" : sigOf(cfg, out.heads), JSON.stringify([...new Set(out.heads)])]); await putFile(t, f, "ok", null, 0); });
    return { file: f.path, rows: out.raw.length };
  }
  /** The known files in order, and which of them are identical copies of another (copy → the one that is used). */
  async function inventory() {
    const files = (await store.all("select path, print, size, status, error from files")).sort((a, b) => byPath(a.path, b.path)), keeper = new Map(), copies = new Map();
    // The print covers the first and last megabyte: all of a small file, and a zip lists the checksums of its parts at the end.
    const sure = files.filter((f) => !/\.pdf$/i.test(f.path) && f.print && f.status === "ok" && (f.size <= 2 * 1048576 || /\.xls[xmb]$/i.test(f.path)));
    for (const f of sure) { const k = keeper.get(f.print); if (!k || better(f.path, k) < 0) keeper.set(f.print, f.path); }
    for (const f of sure) if (keeper.get(f.print) !== f.path) copies.set(f.path, keeper.get(f.print));
    return { files, copies };
  }
  /** What waits for a person. The same doubtful heading in many workbooks is one question. */
  async function review(copies) {
    copies ||= (await inventory()).copies;
    const out = [], cols = new Map(), memory = Object.values(project.memory?.mappings || {});
    for (const r of await store.all("select * from review where what <> 'held' order by file, sheet")) {
      if (copies.has(r.file)) continue; const d = JSON.parse(r.detail), at = { file: r.file, name: path.basename(r.file), sheet: r.sheet };
      if (r.what === "sheet") { out.push({ what: "sheet", ...at, reason: d.reason, rows: d.rows || 0 }); continue; }
      let c = cols.get(r.source); if (!c) cols.set(r.source, (c = { what: "column", source: r.source, suggest: d.suggest, confidence: d.confidence, reason: d.reason, held: false, files: [] }));
      if (d.held && !c.held) Object.assign(c, { held: true, suggest: d.suggest, reason: d.reason }); if (!c.files.some((f) => f.file === r.file && f.sheet === r.sheet)) c.files.push(at);
    }
    // Headings that matched nothing, for which the local AI found a free template column. A hint only: nothing waits for it.
    for (const h of await store.all("select ref, value from decisions where kind = 'hint'")) {
      if (cols.has(h.ref) || memory.some((m) => h.ref in m) || !project.sheets.some((s) => s.columns.some((c) => c.name === h.value))) continue;
      const f = await store.all("select path from unify_files where contains(heads, $1)", [JSON.stringify(h.ref)]);
      if (f.length) cols.set(h.ref, { what: "column", source: h.ref, suggest: h.value, confidence: 0, reason: "Suggested by the local AI", held: false, ai: true, files: f.map((x) => ({ file: x.path, name: path.basename(x.path), sheet: "" })) });
    }
    return [...out, ...[...cols.values()].sort((a, b) => b.held - a.held)];
  }
  /** Everything the output needs, from the stored rows. */
  async function build() {
    const lay = await template(), { files, copies } = await inventory(), order = new Map(files.map((f, i) => [f.path, i])), rv = await review(copies), tabs = await store.all("select * from sheets");
    const sheets = [], left = [], tally = { invalid: 0, missing: 0, conflict: 0, duplicate: 0 }, kinds = {}, row = (f, sheet, n, why) => left.push([path.basename(f), sheet, n, why, path.dirname(f)]); let findings = 0, clean = 0, removed = 0, unplaced = 0;
    for (const ds of project.sheets) {
      const l = [];
      for (const r of await store.all("select file, sheet, row, vals, hash from raw where dest = $1", [ds.name])) { if (copies.has(r.file) || !order.has(r.file)) continue; const { v, i } = JSON.parse(r.vals); for (let k = 0; k < v.length; k++) if (S.sealed(v[k])) { v[k] = S.open(v[k]); if (v[k] === null) throw Object.assign(Error("The protected Aadhaar numbers of this project cannot be opened with this Windows account. The combined workbook was kept as it was."), { code: "STORE_KEY" }); } l.push({ v, i, file: r.file, sheet: r.sheet, row: r.row, hash: r.hash }); }
      l.sort((a, b) => order.get(a.file) - order.get(b.file) || (a.sheet === b.sheet ? a.row - b.row : byPath(a.sheet, b.sheet))); await pause();
      const x = B.judge(l, ds.columns, project, lay.sheets[ds.name].header); sheets.push({ name: ds.name, columns: ds.columns, rows: x.rows }); await pause();
      for (const r of x.rows) { if (!r.fill) clean++; findings += r.notes.length; for (const n of r.notes) kinds[n.what] = (kinds[n.what] || 0) + 1; for (const k of new Set(r.notes.map((n) => n.kind))) tally[k]++; }
      for (const r of x.removed) { removed++; row(r.file, r.sheet, r.row, "Exact copy of " + path.basename(r.copyOf.file) + ", " + r.copyOf.sheet + ", row " + r.copyOf.row); }
    }
    for (const r of await store.all("select file, sheet, row, vals from raw where dest = '?' order by file, sheet, row")) if (!copies.has(r.file) && order.has(r.file)) { unplaced++; row(r.file, r.sheet, r.row, JSON.parse(r.vals).why); }
    for (const [f, k] of copies) row(f, "", null, "Same content as " + path.basename(k));
    const problems = files.filter((f) => f.status !== "ok"); for (const f of problems) row(f.path, "", null, f.error);
    for (const v of rv) { if (v.what === "sheet") row(v.file, v.sheet, null, "Waiting for your decision: " + v.reason); else if (v.held) for (const q of v.files) row(q.file, q.sheet, null, "Waiting for your decision about the column \"" + v.source + "\""); }
    const held = new Set(rv.filter((v) => v.held).flatMap((v) => v.files.map((q) => q.file + "|" + q.sheet))), list = [], books = [], mine = new Map(); for (const s of tabs) (mine.get(s.file) || mine.set(s.file, []).get(s.file)).push(s);
    for (const f of files) {
      const tab = mine.get(f.path) || [], copy = copies.get(f.path);
      list.push({ file: f.path, name: path.basename(f.path), status: copy ? "copy" : f.status, note: copy ? "Same content as " + path.basename(copy) : f.error || "", sheets: tab.map((s) => ({ name: s.sheet, kind: s.kind, rows: s.rows, why: s.reasons, decided: s.decided, held: held.has(f.path + "|" + s.sheet) })) });
      for (const s of tab) { const l = JSON.parse(s.mapping || "[]").flatMap((m) => m.columns), used = new Set(l.filter((c) => c.dest && !c.review).map((c) => c.source)); books.push([path.basename(f.path), s.sheet, copy ? "Copy, not used" : SHEET[s.kind] || s.kind, s.rows, s.reasons, [...new Set(l.map((c) => c.source))].filter((n) => !used.has(n)).join(", "), path.dirname(f.path)]); }
    }
    const counts = Object.fromEntries(sheets.map((s) => [s.name, s.rows.length])), used = files.filter((f) => !copies.has(f.path) && (mine.get(f.path) || []).some((s) => s.rows > 0 && ["SD", "ASD", "mixed"].includes(s.kind))).length;
    const extras = { Pending: [], Documents: [] };
    // Start from the current inventory, not the OCR page/chunk history.
    const current = new Map(files.filter(f => /\.pdf$/i.test(f.path)).map(f => [
      f.path, { pages: 0, methods: new Set(), text: "" },
    ]));
    for (const r of await store.all("select file, dest, vals, hash from raw where dest in ('Pending','Documents') order by file, sheet, row, rowid")) {
      if (!order.has(r.file) || (r.dest === "Pending" && copies.has(r.file))) continue;
      const v = S.open(JSON.parse(r.vals).data);
      if (!v) throw Object.assign(Error("Cannot open protected document data."), { code: "STORE_KEY" });
      if (r.dest === "Pending") { extras.Pending.push({ v, hash: r.hash }); continue; }
      const doc = current.get(r.file);
      if (!doc) continue;
      const [, page, method, text] = v;
      doc.methods.add(method);
      if (method === "Read failed") continue;
      if (text && doc.text.length < 30000)
        doc.text = (doc.text + (doc.text && page !== doc.pages ? "\n" : "") + text).slice(0, 30000);
      doc.pages = Math.max(doc.pages, page);
    }
    for (const [file, doc] of current) {
      const method = doc.methods.has("Read failed") ? "Read failed" : [...doc.methods].join(", ") || "Not read";
      const v = [path.basename(file), doc.pages || null, method, doc.text, file];
      extras.Documents.push({ v, hash: sha(JSON.stringify(v)) });
    }
    const queued = extras.Documents.filter(r => r.v[2] === "Reading queued").length, failed = extras.Documents.filter(r => r.v[2] === "Read failed").length;
    const pending = extras.Pending.length, documents = files.filter(f => /\.pdf$/i.test(f.path)).length;
    if (pending) {
      const width = extras.Pending.reduce((n, r) => Math.max(n, r.v.length), 3);
      sheets.push({ name: "Pending", extra: true, rows: extras.Pending, columns: Array.from({length: width}, (_, i) => ({ name: ["Workbook", "Sheet", "Row"][i] || "Field " + (i - 2), width: 32 })) });
    }
    if (extras.Documents.length) sheets.push({ name: "Documents", extra: true, rows: extras.Documents,
      columns: ["PDF file", "Pages", "Read method", "Text preview (first 30,000 characters)", "Source path"].map((name,i) => ({ name, width: [40,10,24,90,60][i] })) });
    return { sheets, left, books, lay, summary: { pending, documents, queued, failed, at: Date.now(), files: files.length, used, copies: copies.size, counts, total: Object.values(counts).reduce((a, b) => a + b, 0), rows: tally, kinds, findings, clean, unplaced, removed, review: rv.length, problems: problems.map((f) => ({ file: f.path, name: path.basename(f.path), note: f.error })), workbooks: list.filter(f => !/\.pdf$/i.test(f.name)).slice(0, 1000), documentList: list.filter(f => /\.pdf$/i.test(f.name)).slice(0, 1000) } };
  }
  const sentence = (s) => count(s.used, "workbook") + " combined: " + DESTS.map((d) => count(s.counts[d] || 0, d + " row")).join(", ") + (s.total - s.clean ? "; " + count(s.total - s.clean, "row") + " highlighted" : "; no problems found") + (s.review ? "; " + count(s.review, "item") + " waiting for you" : "");
  /** Writes the master and the error report, each only when its content changed. */
  function filenameKeys(name) {
    const stem = name.replace(/\.pdf$/i, "").trim().toLowerCase();
    return [stem, ...(stem.match(/[\p{L}\p{M}\p{N}]+/gu) || [])];
  }
  let completedConfig = null, reportRetry = false;
  async function output(force, settled, documentKeys) {
    checkpoint();
    const b = await build(), s = b.summary, to = project.destination, name = path.basename(to), had = saved.review || 0; state.summary = s; await remember({ summary: s, review: s.review });
    if (s.review && s.review !== had) emit("review", count(s.review, "item") + " waiting for your decision", { n: s.review });
    if (!s.total && !s.pending && !s.documents && !(settled && saved.removalPending && state.published && !s.review && !s.problems.length && !s.unplaced)) { wait(s.review ? count(s.review, "item") + " must be decided before the combined workbook can be made." : s.files ? "No SD or ASD rows were found in the input folder, so the combined workbook was not changed." : "There are no Excel workbooks in the input folder yet."); return { skipped: state.text }; }
    // The first number goes up when the same rows must be written differently, so that existing masters are made again.
    const h = crypto.createHash("sha1").update(JSON.stringify([3, to, project.layout, b.sheets.map((x) => x.columns)])); for (const x of b.sheets) for (const r of x.rows) h.update(x.name + r.hash + (r.fill || "") + JSON.stringify(r.marks));
    if (documentKeys) {
      h.update(JSON.stringify(["documentColumn-v2", project.documentColumn]));
      const studentKeys = new Set();
      for (const sheet of b.sheets.filter(s => !s.extra)) {
        const k = sheet.columns.findIndex(c => c.name === project.documentColumn && !c.serial);
        if (k < 0) continue;
        sheet.documentIndex = k;
        for (const row of sheet.rows) {
          const value = row.v[k];
          const key = String(value?.d ?? value ?? "").trim().toLowerCase();
          row.documentFound = !!key && documentKeys.has(key);
          if (key) studentKeys.add(key);
          h.update(row.documentFound ? "1" : "0");
        }
      }
      for (const row of b.sheets.find(s => s.name === "Documents")?.rows || []) {
        row.documentFound = filenameKeys(row.v[0]).some(key => studentKeys.has(key));
        h.update(row.documentFound ? "1" : "0");
      }
    }
    const sig = h.digest("hex"), sheets = B.reportSheets(b), rsig = sha(JSON.stringify([to, sheets])); let pub = null;
    if (force || saved.sig !== sig || !fs.existsSync(to)) {
      // A hand-edited master that was already copied aside waits for the decision; it is not copied again at every look.
      if (!force && saved.manual && fs.existsSync(to) && (await P.sha256(to).catch(() => "")) === saved.manual.hash) { wait(saved.manual.text, { manual: saved.manual.file }); return { waiting: true, manual: saved.manual.file, error: saved.manual.text, code: "MANUAL_EDIT" }; }
      progress("Writing " + name); const last = await store.one("select version, hash, file from versions order by version desc limit 1");
      try { pub = await P.publish({ destination: to, sheets: b.sheets, last: last && { version: last.version, hash: last.file === to ? last.hash : null }, force, io: { rename: (...args) => { checkpoint(); return io.rename(...args); } }, keep: KEEP, folder: project.backups || "", limit: P.LIMIT - Math.max(...DESTS.map((d) => b.lay.sheets[d].header)) + 1, writer: (f) => B.writeBook(f, b.sheets, b.lay), check: (f) => B.verify(f, b.sheets, b.lay) }); }
      catch (e) {
        if (e.code === "LOCKED") { wait(name + " is open in Excel. Close it and it will be updated automatically."); later(15000); return { waiting: true, error: state.text, code: e.code }; }
        if (e.code === "MANUAL_EDIT") { await remember({ manual: { hash: e.hash, file: e.manual, text: e.message } }); await store.write((t) => note(t, "Manual edit found", path.basename(e.manual))); wait(e.message, { manual: e.manual }); return { waiting: true, manual: e.manual, error: e.message, code: e.code }; }
        throw e;
      }
      await store.write(async (t) => { await t.run("insert into versions values ($1, $2, $3, $4, $5, $6, $7)", [pub.version, Date.now(), pub.file, pub.backup, pub.hash, pub.size, JSON.stringify(pub.counts)]); await note(t, "Published version " + pub.version, sentence(s)); });
      state.published = { version: pub.version, at: Date.now() }; await remember({ sig, manual: null });
    }
    // The error report is one file that is replaced each time. While it is open in Excel it is tried again later.
    const rep = reportOf(to);
    reportRetry = false;
    if (saved.report !== rsig || !fs.existsSync(rep)) {
      const tmp = path.join(path.dirname(rep), "." + uid().slice(0, 8) + ".tmp");
      try { checkpoint(); await P.report(tmp, sheets); checkpoint(); await io.rename(tmp, rep); await remember({ report: rsig }); } catch (e) { if (!BUSY.includes(e.code)) throw e; reportRetry = true; later(30000); } finally { await fsp.rm(tmp, { force: true }).catch(() => {}); }
    }
    state.text = sentence(s) + "." + (s.pending ? " See Pending for " + count(s.pending, "row") + "." : "") + (s.documents ? " See Documents for PDF data." : ""); if (pub) { spoke = true; emit("published", state.text, { version: pub.version }); }
    return pub || { file: to, unchanged: true };
  }
  async function run({ full = false, force = false } = {}) {
    if (paused) return { paused: true, summary: "Sync stopped", files: 0, changed: 0, results: [] };
    controller = new AbortController();
    await ready(); const t0 = Date.now(), was = state.status; spoke = false; held = false;
    const end = (o) => { state.duration = Date.now() - t0; state.last = { at: Date.now(), files: o.files, changed: o.changed, duration: state.duration }; if (!held) state.status = paused ? "paused" : "idle"; if (state.status === "idle" && (spoke || was === "waiting" || was === "error")) emit("changed", state.text); return { results: [], published: null, duration: state.duration, summary: state.text, ...o }; };
    try {
      if (!project.sources?.length || !project.destination || !project.sheets?.length) { wait("Finish the setup: input folder, Excel template and output folder."); return end({ files: 0, changed: 0 }); }
      const cfg = rules(), known = new Map((await store.all("select * from files")).map((f) => [f.path, f])), sigs = new Map((await store.all("select * from unify_files")).map((f) => [f.path, f]));
      if (project.destination && project.sources.some(s => W.under(destinationOf(project), s.path)))
        throw Error("Choose a documents folder that does not contain the input folder.");
      const diff = await W.scan(project, full ? new Map([...known].map(([p, f]) => [p, { ...f, size: -1, print: "" }])) : known, { settle, extra: own(project), masterInput: true, documents: true }), off = diff.roots.filter((r) => !r.online).map((r) => r.path);
      checkpoint();
      if (off.length) { wait("The input folder cannot be reached: " + off.join(", ") + ". The combined workbook stays as it is until the folder is back."); later(60000); return end({ files: 0, changed: 0 }); }
      // A subfolder that cannot be listed hides its files; they are not gone.
      const gone = diff.removed.filter((p) => !diff.unreadable.some((e) => W.under(e.path, p)));
      const replaced = diff.changed.some((f) => known.has(f.path));
      if ((gone.length || replaced || diff.renamed.length) && !saved.removalPending) await remember({ removalPending: true });
      let config = JSON.stringify(project);
      const previousConfig = completedConfig;
      completedConfig = null;
      const todo = new Map(diff.changed.map((c) => [c.path, c])), moved = new Set(diff.renamed.map((r) => r.from));
      for (const p of diff.back) { const s = await fsp.stat(p).catch(() => null); if (s) await store.write((t) => t.run("update files set size = $2, mtime = $3 where path = $1", [p, s.size, Math.round(s.mtimeMs)])); } // Saved again without a change.
      for (const r of diff.renamed) { await store.write(async (t) => { await t.run("update decisions set ref = $2 || substr(ref, $3) where kind = 'sheet' and starts_with(ref, $1)", [r.from + "|", r.path + "|", r.from.length + 2]); await forget(t, r.from); await note(t, "Workbook renamed", path.basename(r.from) + " → " + path.basename(r.path)); }); todo.set(r.path, r); }
      const removedPaths = new Set(gone);
      if (gone.length) await store.write(async (t) => {
        for (const p of gone) { await forget(t, p); await note(t, "Workbook removed", path.basename(p)); }
      });
      let queued = 0;
      for (const f of known.values()) {
        checkpoint();
        if (todo.has(f.path) || moved.has(f.path) || removedPaths.has(f.path)) continue; const s = sigs.get(f.path);
        if (f.status === "locked" ? Date.now() - f.seen < W.backoff(f.tries) : f.status !== "ok" || (s && s.sig === sigOf(cfg, JSON.parse(s.heads)))) continue;
        if (s?.sig === "queued" && (diff.changed.length || gone.length || ++queued > 3)) continue;
        try { todo.set(f.path, { path: f.path, root: f.root, ...(await W.fingerprint(f.path)) }); } catch { later(W.backoff(f.tries || 1)); }
      }
      const list = [...todo.values()], results = []; let i = 0, done = 0; if (list.length) progress("Reading " + count(list.length, "file"), { done: 0, total: list.length });
      const readers = await Promise.allSettled(Array.from({ length: Math.min(READERS, list.length) }, async () => { while (i < list.length) { checkpoint(); const f = list[i++]; results.push(await importFile(f, cfg, /\.pdf$/i.test(f.path) && sigs.get(f.path)?.sig !== "queued" && !full)); progress("Read " + path.basename(f.path), { done: ++done, total: list.length }); } }));
      checkpoint();
      const failedReader = readers.find(r => r.status === "rejected");
      if (failedReader) throw failedReader.reason;
      const queue = await store.all("select path from unify_files where sig = 'queued' order by path");
      if (queue.length && !paused) later(1000);
      if (results.some((r) => r.status === "locked") || [...known.values()].some((f) => f.status === "locked" && !todo.has(f.path))) later(W.backoff(1)); if (diff.waiting.length) later(Math.max(2000, settle * 2));
      if (!diff.waiting.length && !diff.unreadable.length) {
        const pdfs = (await store.all("select path, print, size, mtime from files")).filter(f => /\.pdf$/i.test(f.path)).sort((a,b) => byPath(a.path,b.path));
        try {
          const document = await collectDocuments(project, pdfs, saved.document, progress, controller.signal);
          if (document !== saved.document || saved.documentError) await remember({ document, documentError: "" });
        } catch (e) {
          checkpoint();
          const message = "Documents folder not updated: " + e.message;
          if (message !== saved.documentError) { await remember({ documentError: message }); emit("error", message); }
          if (BUSY.includes(e.code)) later(15000);
        }
      }
      // A clean repeat scan needs no row decryption, validation or workbook assembly.
      let documentKeys;
      if (project.documentColumn) {
        const entries = await fsp.readdir(destinationOf(project), { withFileTypes: true }).catch(e => {
          if (e.code === "ENOENT" && !saved.documentError) return [];
          throw e;
        });
        documentKeys = new Set();
        for (const file of entries) {
          if (!file.isFile() || !/\.pdf$/i.test(file.name)) continue;
          for (const key of filenameKeys(file.name)) documentKeys.add(key);
        }
        config += sha(JSON.stringify([...documentKeys].sort()));
      }
      const unchanged = previousConfig === config;
      const skip = unchanged && !force && !full && !list.length && !gone.length && !diff.renamed.length &&
        !diff.waiting.length && !diff.unreadable.length && !saved.removalPending &&
        fs.existsSync(project.destination) && fs.existsSync(reportOf(project.destination));
      const published = skip ? { file: project.destination, unchanged: true } : await output(force, !diff.waiting.length && !diff.unreadable.length, documentKeys);
      if (!held && (published.version || published.unchanged)) {
        if (saved.removalPending && !reportRetry) await remember({ removalPending: false });
        if ((state.summary.total || state.summary.pending || state.summary.documents) && !diff.waiting.length && !diff.unreadable.length && !state.summary.problems.length &&
            saved.report && !reportRetry) completedConfig = config;
        if (skip) state.text = sentence(state.summary) + ".";
      }
      return end({ files: list.length, changed: list.length + gone.length, results, removed: gone.length, renamed: diff.renamed.length, waiting: diff.waiting, published });
    } catch (e) {
      if (controller.signal.aborted) {
        completedConfig = null;
        state.text = "Sync stopped. Select Resume sync to continue.";
        return end({ paused: true, files: 0, changed: 0 });
      }
      state.status = "error"; state.text = e.message; emit("error", e.message); throw e; }
  }
  function look(o = {}) { if (busy) return busy.then(() => look(o), () => look(o)); busy = run(o).finally(() => (busy = null)); return busy; }
  const status = () => ({ status: paused ? "paused" : state.status, text: state.text, last: state.last, published: state.published });
  return {
    kind: "template", get project() { return project; }, set(p) { project = p; }, state, store, look, status,
    async summary() { await ready(); const rep = project.destination ? reportOf(project.destination) : "";
      const documentPath = project.destination ? destinationOf(project) : "";
      const documentReady = !!documentPath && fs.existsSync(documentPath);
      const documentCount = documentReady && saved.document?.target === documentPath ? saved.document.entries?.length || 0 : 0;
      return { ...status(), documentPath, documentReady, documentCount, documentError: saved.documentError || "", summary: state.summary, review: await review(), manual: saved.manual?.text || "", made: !!project.destination && fs.existsSync(project.destination), report: rep && fs.existsSync(rep) ? rep : "" }; },
    publish: (o = {}) => look({ force: !!o.force }).then((r) => r.published || { skipped: r.summary }),
    /** A person's choice for one sheet; "" goes back to automatic. The file is read again at the next look. */
    async decideSheet(file, sheet, kind) { await ready(); const ref = file + "|" + sheet; await store.write(async (t) => { await t.run("delete from decisions where kind = 'sheet' and ref = $1", [ref]); if (kind) await t.run("insert into decisions values ('sheet', $1, $2, $3, $4)", [ref, kind, who() || "", Date.now()]); await t.run("update unify_files set sig = '' where path = $1", [file]); await note(t, "Sheet decided", path.basename(file) + ", " + sheet + ": " + (kind || "automatic")); }); return true; },
    /** A suggestion of the local AI for a heading that matched nothing. */
    async hint(source, column) { completedConfig = null; await ready(); await store.write(async (t) => { await t.run("delete from decisions where kind = 'hint' and ref = $1", [source]); if (column) await t.run("insert into decisions values ('hint', $1, $2, 'AI', $3)", [source, column, Date.now()]); }); return true; },
    /** Column matches with open questions, for the local AI: headings only, no values. */
    async doubts() { await ready(); const out = []; for (const s of await store.all("select mapping from sheets where mapping <> '[]'")) for (const m of JSON.parse(s.mapping)) { const ds = project.sheets.find((x) => x.name === m.dest), full = new Set(m.columns.filter((c) => c.dest && !c.review).map((c) => c.dest)); if (ds?.columns.some((c) => !c.serial && !full.has(c.name)) && m.columns.some((c) => c.review || !c.dest)) out.push(m); } return out; },
    pause() {
      paused = true;
      clearTimeout(retry);
      controller.abort();
      state.status = "paused";
      state.text = "Sync stopped. Select Resume sync to continue.";
      emit("changed", state.text);
      return "paused";
    }, resume() { paused = false; state.status = "idle"; return "idle"; },
    get paused() { return paused; }, stop() { clearTimeout(retry); },
  };
}
module.exports = { createUnifier, transform, place, both, reportOf, own };
