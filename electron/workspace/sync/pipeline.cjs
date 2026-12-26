"use strict";
// Master Sync Studio: the incremental run for one project. Changed workbooks are read and checked outside the database,
// then each file is written in one transaction together with the master records it affects. Only the keys that a file
// contributed before or contributes now are recalculated. The master workbook is published after the commit.
const path = require("node:path"), crypto = require("node:crypto");
const W = require("./watch.cjs"), P = require("./publish.cjs"), { COLS, list } = require("./store.cjs");
const A = () => ({ read: require("./read.cjs"), detect: require("./detect.cjs"), map: require("./map.cjs"), rules: require("./rules.cjs"), merge: require("./merge.cjs") });
const uid = () => crypto.randomUUID(), S = require("./secret.cjs");
const blank = (v) => v === null || v === undefined || (typeof v === "string" && !v.trim());
const READERS = 3, SAMPLE = 200, DEL = [["id"], ["path"], ["keys"], ["decision"], ["at", "d"]], JOB = [["id"], ["kind"], ["args"], ["status"], ["at", "d"], ["error"]];
/** JSON keeps dates as "yyyy-mm-dd…"; date columns become Dates again so hashes and comparisons match the import. */
function revive(vals, sheet) { const r = S.openRecord(typeof vals === "string" ? JSON.parse(vals) : { ...vals }); for (const c of sheet.columns) if (c.type === "date" && typeof r[c.name] === "string" && /^\d{4}-\d{2}-\d{2}/.test(r[c.name])) r[c.name] = new Date(r[c.name]); return r; }
const dmy = (d) => String(d.getUTCDate()).padStart(2, "0") + "/" + String(d.getUTCMonth() + 1).padStart(2, "0") + "/" + d.getUTCFullYear();
/** Values a renderer may see: Aadhaar masked, dates as dd/mm/yyyy. */
function shown(v, col) {
  if (blank(v)) return null;
  if (col?.type === "aadhaar") return A().rules.mask(v, "aadhaar");
  if (v && typeof v === "object" && v.formula) return "=" + v.formula;
  if (v instanceof Date || (col?.type === "date" && /^\d{4}-\d{2}-\d{2}/.test(v))) { const d = P.day(v); if (d) return dmy(d); }
  return v;
}
/** A key as people read it; Aadhaar parts are masked. */
function showKey(key, sheet) { if (!key) return ""; const cols = [].concat(sheet?.key || []); return key.split("\u001f").map((p, i) => { const c = sheet?.columns.find((x) => x.name === cols[i]); return c?.type === "aadhaar" ? A().rules.mask(p, "aadhaar") : p; }).join(" | "); }
/** Runs `fn` over the list with at most `n` at a time. */
async function pool(items, n, fn) { let i = 0; await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; await fn(items[k], k); } })); }
const pause = () => new Promise((r) => setImmediate(r));
const lin = (l) => l.file + "|" + l.sheet + "|" + l.row;
/**
 * Reads one workbook and turns it into rows per destination. Nothing is written here.
 * Returns { sheets, raw, issues, review } for the store; uncertain sheets and columns are listed for review and not imported.
 */
async function transform(file, project, { approvals = new Set(), held = new Set() } = {}) {
  const { read, detect, map, rules, merge } = A(), wb = read.readWorkbook(file), base = path.basename(file), now = Date.now();
  const out = { sheets: [], raw: [], issues: [], review: [] }, byName = new Map(project.sheets.map((s) => [s.name, s]));
  const ctx = { aadhaar: project.aadhaar || {}, dates: project.dates || {} };
  const ask = (sheet, dest, source, what, detail) => out.review.push({ id: uid(), file, sheet, dest, source, what, detail: JSON.stringify(detail), at: now });
  for (const sh of wb.sheets) {
    await pause();
    const memo = project.memory?.sheets?.[base + "|" + sh.name], c = detect.classify(sh, project, file) || {}, header = c.header && Array.isArray(c.header.names) ? c.header : detect.findHeader(sh.rows);
    const kind = c.kind || "review";
    const info = { file, sheet: sh.name, kind, confidence: memo ? 1 : c.confidence ?? 0, header: header?.row ?? -1, decided: !!memo, reasons: JSON.stringify(c.reasons || []), rows: Math.max(0, sh.rows.length - (header?.row ?? 0) - 1), mapping: "[]", hidden: !!sh.hidden };
    out.sheets.push(info);
    if (kind === "irrelevant") continue;
    if (kind === "review" || !header || header.row < 0) { ask(sh.name, "", "", "sheet", { reasons: c.reasons || [], confidence: c.confidence ?? 0 }); continue; }
    // Which destination each data row belongs to. A mixed sheet is split by its program column.
    const data = c.data?.rows || detect.dataRows(sh.rows, header).rows; // Repeated headings, totals and notes are left out.
    let parts;
    if (kind === "mixed") {
      const s = detect.split(sh.rows, c.programIndex, project, data) || {}, keep = new Set(data);
      parts = Object.fromEntries(Object.entries(s).filter(([k]) => k !== "unknown").map(([k, l]) => [k, l.filter((r) => keep.has(r))]));
      for (const r of s.unknown || []) if (keep.has(r)) out.issues.push({ id: uid(), dest: "", key: "", file, sheet: sh.name, row: r + 1, col: project.programColumn?.[0] || "Program", rule: "program", message: "The program of this row could not be recognised, so it was not imported", severity: "error", decision: null, at: now });
    } else if (byName.has(kind)) parts = { [kind]: data };
    else { ask(sh.name, kind, "", "sheet", { reasons: ["The destination " + kind + " is not part of this project"] }); continue; }
    const maps = [];
    for (const [dest, idx] of Object.entries(parts)) {
      const ds = byName.get(dest); if (!ds || !idx.length) continue;
      const sug = map.suggest(header.names, idx.slice(0, SAMPLE).map((r) => sh.rows[r]), ds.columns, project.memory?.mappings?.[dest] || {}); maps.push({ dest, columns: sug });
      const pending = sug.filter((m) => m.review && m.dest), use = sug.filter((m) => m.dest && !m.review), keys = [].concat(ds.key || []);
      for (const m of pending) ask(sh.name, dest, m.source, "column", { suggest: m.dest, confidence: m.confidence, reason: m.reason });
      // A doubtful key or required column would make every row wrong, so the whole sheet waits for a decision.
      const must = new Set([...keys, ...ds.columns.filter((x) => x.required).map((x) => x.name)]);
      if (pending.some((m) => must.has(m.dest)) || keys.some((k) => !use.some((m) => m.dest === k))) { ask(sh.name, dest, "", "sheet", { reasons: ["The key or a required column of " + dest + " could not be matched with certainty"] }); continue; }
      for (const r of idx) {
        const src = sh.rows[r] || [], given = {}; for (const m of use) given[m.dest] = src[m.index] ?? null;
        const res = rules.row(given, ds, ctx), rec = {}; for (const col of ds.columns) if (!col.formula) rec[col.name] = res.record[col.name] ?? null;
        let key = null, issues = res.issues;
        try { key = merge.keyOf(rec, ds.key); } catch (e) { issues = [...issues, { column: keys[0] || "", rule: "key", message: e.message, severity: "error" }]; }
        if (key === null && !issues.some((i) => i.rule === "key")) issues = [...issues, { column: keys.join(", "), rule: "key", message: "The key (" + keys.join(", ") + ") is empty, so the row cannot be matched", severity: "error" }];
        const hash = merge.hash(rec), approved = approvals.has(hash), ok = (approved || !issues.some((i) => i.severity === "error")) && !held.has(hash);
        out.raw.push({ file, sheet: sh.name, row: r + 1, dest, key, vals: JSON.stringify(S.sealRecord(project.id, rec, ds)), hash, ok, approved, at: now });
        for (const i of issues) out.issues.push({ id: uid(), dest, key, file, sheet: sh.name, row: r + 1, col: i.column || "", rule: i.rule, message: i.message, severity: i.severity, decision: approved ? "approve" : held.has(hash) ? "quarantine" : null, at: now });
      }
    }
    info.mapping = JSON.stringify(maps);
  }
  return out;
}
const groupBy = (l, f) => { const m = new Map(); for (const x of l) { const k = f(x); m.has(k) ? m.get(k).push(x) : m.set(k, [x]); } return [...m]; };
const keysOf = (rows) => { const m = new Map(); for (const r of rows) if (r.key) (m.get(r.dest) || m.set(r.dest, new Set()).get(r.dest)).add(r.key); return m; };
const joinKeys = (a, b) => { for (const [d, s] of b) { const x = a.get(d) || a.set(d, new Set()).get(d); for (const k of s) x.add(k); } return a; };
/**
 * The pipeline of one project. `project` may be replaced with set(). `io` replaces file calls in tests.
 * emit(type, text, extra) reports progress; state is what the dashboard shows.
 */
function createPipeline({ project, store, emit = () => {}, io, settle = 1000, who = () => "" }) {
  let paused = false, retry = null, busy = null;
  const state = { status: "idle", text: "", last: null, published: null, duration: 0 };
  const sheetOf = (dest) => project.sheets.find((s) => s.name === dest);
  const say = (type, text, extra = {}) => { state.text = text; emit(type, text, extra); };
  const note = (t, action, detail = "") => t.run("insert into audit values ($1, $2, $3, $4)", [Date.now(), who(), action, String(detail).slice(0, 2000)]);
  const later = (ms) => { clearTimeout(retry); retry = setTimeout(() => look().catch(() => {}), ms); retry.unref?.(); };
  async function known() { const m = new Map(); for (const f of await store.all("select * from files")) m.set(f.path, f); return m; }
  const queuePublish = async (t) => { if (!(await t.all("select 1 from jobs where kind = 'publish'")).length) await t.run("insert into jobs values ($1, 'publish', '', 'pending', $2, null)", [uid(), Date.now()]); };
  /** Recalculates the master records of these keys from every source row that has them. Runs inside the transaction. */
  async function recompute(t, keys, { removedFile = null } = {}) {
    const { merge } = A(); let changed = 0; const now = Date.now(), picks = new Map((await t.all("select ref, value from decisions where kind = 'pick'")).map((d) => [d.ref, d.value]));
    for (const [dest, set] of keys) {
      const ds = sheetOf(dest); if (!ds || !set.size) continue; const ks = [...set];
      for (let at = 0; at < ks.length; at += 5000) {
        const q = list(ks.slice(at, at + 5000));
        const rows = await t.all(`select * from raw where dest = $1 and ok and key in (${q}) order by file, sheet, row`, [dest]), old = await t.all(`select * from master where dest = $1 and key in (${q})`, [dest]);
        const existing = new Map(old.map((m) => [m.key, { record: revive(m.vals, ds), hash: m.hash, lineage: { file: m.file, sheet: m.sheet, row: m.row } }]));
        const mt = new Map((await t.all(`select path, mtime from files where path in (${list([...new Set(rows.map((r) => r.file))])})`)).map((f) => [f.path, f.mtime]));
        let incoming = rows.map((r) => ({ key: r.key, record: revive(r.vals, ds), lineage: { file: r.file, sheet: r.sheet, row: r.row, mtime: mt.get(r.file) || 0 }, approved: r.approved }));
        // An employee's choice between duplicates wins while that row still exists.
        const all = new Set(incoming.map((i) => i.key + "\u001e" + lin(i.lineage)));
        incoming = incoming.filter((i) => { const p = picks.get(dest + "\u001f" + i.key); return !p || !all.has(i.key + "\u001e" + p) || p === lin(i.lineage); });
        const plan = merge.plan(existing, incoming, { mode: project.mode === "full" ? "upsert" : project.mode, duplicates: project.duplicates, priority: project.priority });
        await t.run(`delete from duplicates where dest = $1 and key in (${q}) and decision is null`, [dest]); await t.run(`delete from conflicts where dest = $1 and key in (${q}) and decision is null`, [dest]);
        const open = (tb) => t.all(`select key from ${tb} where dest = $1 and key in (${q}) and decision is not null`, [dest]).then((l) => new Set(l.map((x) => x.key)));
        const dd = await open("duplicates"), cd = await open("conflicts");
        await t.append("duplicates", COLS.duplicates, plan.duplicates.filter((d) => !dd.has(d.key)).map((d) => ({ id: uid(), dest, key: d.key, rows: JSON.stringify(d.items.map((i) => ({ file: i.lineage?.file, sheet: i.lineage?.sheet, row: i.lineage?.row, existing: i.existing }))), decision: null, at: now })));
        await t.append("conflicts", COLS.conflicts, plan.conflicts.filter((c) => !cd.has(c.key)).map((c) => ({ id: uid(), dest, key: c.key, diffs: JSON.stringify(c.fields.map((f) => ({ field: f.field, values: f.values.map((v) => ({ value: S.sensitive(ds.columns.find((x) => x.name === f.field)) ? S.seal(project.id, v.value) : v.value, file: v.lineage?.file, sheet: v.lineage?.sheet, row: v.lineage?.row })) }))), decision: null, at: now })));
        if (plan.upserts.length) {
          const appr = new Set(incoming.filter((i) => i.approved).map((i) => lin(i.lineage)));
          await t.run(`delete from master where dest = $1 and key in (${list(plan.upserts.map((u) => u.key))})`, [dest]);
          await t.append("master", COLS.master, plan.upserts.map((u) => ({ dest, key: u.key, vals: JSON.stringify(S.sealRecord(project.id, u.record, ds)), hash: u.hash, status: appr.has(lin(u.lineage)) ? "approved" : "valid", file: u.lineage.file, sheet: u.lineage.sheet, row: u.lineage.row, updated: now })));
          changed += plan.upserts.length;
        }
        // Keys that no source has any more: the deletion setting decides; "review" keeps the record and asks.
        const have = new Set(incoming.map((i) => i.key)), gone = old.filter((m) => !have.has(m.key));
        if (gone.length) {
          if (project.deletion === "remove") { await t.run(`delete from master where dest = $1 and key in (${list(gone.map((m) => m.key))})`, [dest]); changed += gone.length; }
          else if (project.deletion !== "keep") await t.append("deletions", DEL, groupBy(gone, (m) => removedFile || m.file).map(([f, l]) => ({ id: uid(), path: f, keys: JSON.stringify(l.map((m) => dest + "\u001f" + m.key)), decision: null, at: now })));
        }
      }
    }
    return changed;
  }
  /** One file: read and check, then one transaction for its rows, its issues and the master keys it touches. */
  async function importFile(f, ctx) {
    let out;
    try { out = await transform(f.path, project, ctx); }
    catch (e) {
      const status = e.code === "LOCKED" ? "locked" : e.code === "MISSING" ? "missing" : "unreadable";
      await store.write(async (t) => { const [o] = await t.all("select tries from files where path = $1", [f.path]); await t.run("delete from files where path = $1", [f.path]); await t.run("insert into files values ($1, $2, $3, $4, $5, $6, $7, $8, $9, null, $10)", [f.path, f.root, path.basename(f.path), f.size, f.mtime, status === "locked" ? null : f.print, status, e.message, Date.now(), (o?.tries || 0) + 1]); await t.run("delete from jobs where kind = 'import' and args = $1", [f.path]); });
      return { file: f.path, error: e.message, status, changed: 0 };
    }
    const changed = await store.write(async (t) => {
      const before = keysOf(await t.all("select distinct dest, key from raw where file = $1", [f.path]));
      for (const tb of ["raw", "issues", "review", "sheets"]) await t.run(`delete from ${tb} where file = $1`, [f.path]);
      await t.append("raw", COLS.raw, out.raw); await t.append("issues", COLS.issues, out.issues); await t.append("review", COLS.review, out.review); await t.append("sheets", COLS.sheets, out.sheets);
      await t.run("delete from files where path = $1", [f.path]); await t.run("insert into files values ($1, $2, $3, $4, $5, $6, 'ok', null, $7, $7, 0)", [f.path, f.root, path.basename(f.path), f.size, f.mtime, f.print, Date.now()]);
      const n = await recompute(t, joinKeys(before, keysOf(out.raw)));
      await t.run("delete from jobs where kind = 'import' and args = $1", [f.path]); if (n) await queuePublish(t);
      return n;
    });
    return { file: f.path, rows: out.raw.length, invalid: out.raw.filter((r) => !r.ok).length, review: out.review.length, changed };
  }
  /** A file that disappeared while its folder is reachable. "review" asks first and changes nothing. */
  async function removed(p) {
    await store.write(async (t) => {
      const keys = keysOf(await t.all("select distinct dest, key from raw where file = $1", [p]));
      await t.run("update files set status = 'missing', seen = $2 where path = $1", [p, Date.now()]); await note(t, "Source missing", path.basename(p));
      if (project.deletion === "remove") { for (const tb of ["raw", "issues", "review", "sheets"]) await t.run(`delete from ${tb} where file = $1`, [p]); if (await recompute(t, keys, { removedFile: p })) await queuePublish(t); }
      else if (project.deletion !== "keep" && [...keys.values()].some((s) => s.size)) await t.append("deletions", DEL, [{ id: uid(), path: p, keys: JSON.stringify([...keys].flatMap(([d, s]) => [...s].map((k) => d + "\u001f" + k))), decision: null, at: Date.now() }]);
    });
  }
  /** Approved removal of a deleted source or of keys: the rows go and the keys no source has any more leave the master. */
  async function applyDeletion(t, d) {
    const keys = new Map(); for (const k of JSON.parse(d.keys || "[]")) { const [dest, ...rest] = k.split("\u001f"); (keys.get(dest) || keys.set(dest, new Set()).get(dest)).add(rest.join("\u001f")); }
    const [f] = await t.all("select status from files where path = $1", [d.path]);
    if (f && f.status !== "ok") for (const tb of ["raw", "issues", "review", "sheets"]) await t.run(`delete from ${tb} where file = $1`, [d.path]);
    for (const [dest, s] of keys) await t.run(`delete from master where dest = $1 and key in (${list([...s])}) and key not in (select key from raw where dest = $1 and ok and key is not null)`, [dest]);
    await recompute(t, keys); await queuePublish(t);
  }
  /** Publishes when the import committed, the validation setting allows it and something changed. */
  async function publish({ force = false } = {}) {
    if (!project.destination) return { skipped: "No destination is set." };
    if (project.invalid === "block") { const b = await store.one("select count(*) n from raw where not ok and not coalesce(approved, false)"); if (b.n) { state.status = "waiting"; say("waiting", b.n + " rows have errors. Correct or approve them before the master is updated."); return { blocked: b.n }; } }
    const last = await store.one("select version, hash from versions order by version desc limit 1"), sheets = [];
    for (const ds of project.sheets) { const rows = await store.all("select vals from master where dest = $1 and status in ('valid','approved') order by file, sheet, row", [ds.name]); sheets.push({ name: ds.name, columns: ds.columns, rows: rows.map((r) => revive(r.vals, ds)) }); }
    let r;
    try { r = await P.publish({ destination: project.destination, sheets, last, force, template: project.template || "", io, folder: project.backups || "" }); }
    catch (e) {
      if (e.code === "LOCKED") { await store.write(queuePublish); state.status = "waiting"; say("waiting", e.message); later(15000); return { waiting: true, error: e.message, code: e.code }; }
      if (e.code === "MANUAL_EDIT") {
        await store.write(async (t) => { await queuePublish(t); await t.run("delete from issues where rule = 'manual-edit' and decision is null"); await t.append("issues", COLS.issues, [{ id: uid(), dest: "", key: "", file: e.manual, sheet: "", row: 0, col: "", rule: "manual-edit", message: e.message, severity: "warning", decision: null, at: Date.now() }]); await note(t, "Manual edit found", path.basename(e.manual)); });
        state.status = "waiting"; say("waiting", e.message, { manual: e.manual }); return { waiting: true, manual: e.manual, error: e.message, code: e.code };
      }
      state.status = "error"; say("error", e.message); throw e;
    }
    await store.write(async (t) => { await t.run("insert into versions values ($1, $2, $3, $4, $5, $6, $7)", [r.version, Date.now(), r.file, r.backup, r.hash, r.size, JSON.stringify(r.counts)]); await t.run("delete from jobs where kind = 'publish'"); await t.run("update issues set decision = 'kept' where rule = 'manual-edit' and decision is null"); await note(t, "Published version " + r.version, Object.entries(r.counts).map(([k, v]) => k + ": " + v).join(", ")); });
    state.published = { version: r.version, at: Date.now() }; if (state.status === "waiting") state.status = "idle"; say("published", "Version " + r.version + " of " + path.basename(r.file) + " was saved.", { version: r.version });
    return r;
  }
  /** One look at the sources and everything that follows from it. Looks never overlap. */
  function look(opts = {}) { if (busy) return busy.then(() => look(opts)); busy = run(opts).finally(() => (busy = null)); return busy; }
  async function run({ full = false, force = false } = {}) {
    if (paused && !full) return { paused: true };
    const t0 = Date.now(), k = await known(); state.status = "running";
    try {
      const diff = await W.scan(project, full ? new Map([...k].map(([p, f]) => [p, { ...f, size: -1, print: f.status === "missing" ? f.print : "" }])) : k, { settle });
      const want = new Map(diff.changed.map((c) => [c.path, c])), rootOf = (p) => k.get(p)?.root || project.sources.find((s) => W.under(s.path, p))?.path || path.dirname(p);
      // Work that was queued before a crash or a restart is done first.
      for (const j of await store.all("select args from jobs where kind = 'import'")) if (!want.has(j.args)) { try { want.set(j.args, { path: j.args, root: rootOf(j.args), ...(await W.fingerprint(j.args)) }); } catch { await store.write((t) => t.run("delete from jobs where kind = 'import' and args = $1", [j.args])); } }
      // Locked files are tried again after a growing pause.
      for (const f of k.values()) if (f.status === "locked" && !want.has(f.path) && Date.now() - f.seen >= W.backoff(f.tries)) { try { want.set(f.path, { path: f.path, root: f.root, ...(await W.fingerprint(f.path)) }); } catch { /* Unreadable now: found again at the next look. */ } }
      if (diff.offline.length) await store.write(async (t) => { await t.run(`update files set status = 'offline', seen = $1 where path in (${list(diff.offline)})`, [Date.now()]); await note(t, "Source folder offline", diff.roots.filter((r) => !r.online).map((r) => r.path).join(", ")); });
      if (diff.roots.some((r) => !r.online)) say("progress", "A source folder is not reachable. Its files are kept as they are until it is back.");
      if (diff.back.length) await store.write((t) => t.run(`update files set status = 'ok' where path in (${list(diff.back)}) and status in ('offline','missing')`));
      for (const r of diff.renamed) await store.write(async (t) => { for (const tb of ["raw", "issues", "review", "sheets", "master"]) await t.run(`update ${tb} set file = $2 where file = $1`, [r.from, r.path]); await t.run("update files set path = $2, name = $3, root = $4, status = 'ok' where path = $1", [r.from, r.path, path.basename(r.path), r.root]); await note(t, "Source renamed", path.basename(r.from) + " → " + path.basename(r.path)); });
      for (const p of diff.removed) await removed(p);
      const todo = [...want.values()];
      if (todo.length) await store.write(async (t) => { await t.run(`delete from jobs where kind = 'import' and args in (${list(todo.map((f) => f.path))})`); await t.append("jobs", JOB, todo.map((f) => ({ id: uid(), kind: "import", args: f.path, status: "pending", at: Date.now(), error: null }))); });
      const dec = await store.all("select ref, value from decisions where kind = 'row'"), ctx = { approvals: new Set(dec.filter((d) => d.value === "approve").map((d) => d.ref)), held: new Set(dec.filter((d) => d.value === "quarantine").map((d) => d.ref)) };
      let done = 0, changed = 0; const results = [];
      // Reading runs a few files at a time; every write still goes through the single writer of the store.
      await pool(todo, READERS, async (f) => { const r = await importFile(f, ctx); results.push(r); changed += r.changed || 0; done++; say("progress", "Read " + path.basename(f.path), { done, total: todo.length }); });
      if (results.some((r) => r.status === "locked")) later(W.backoff(1));
      if (changed || diff.removed.length || diff.renamed.length) say("changed", changed + " master records changed.", { changed });
      const pend = await store.one("select count(*) n from jobs where kind = 'publish'"); let pub = null;
      if (pend.n || force) pub = await publish({ force });
      state.duration = Date.now() - t0; state.last = { at: Date.now(), files: todo.length, changed, duration: state.duration }; if (state.status === "running") state.status = paused ? "paused" : "idle";
      if (diff.waiting.length) later(Math.max(2000, settle * 2));
      return { files: todo.length, results, changed, removed: diff.removed.length, renamed: diff.renamed.length, offline: diff.offline.length, waiting: diff.waiting, published: pub, duration: state.duration, folders: diff.folders, roots: diff.roots };
    } catch (e) { state.status = "error"; say("error", e.message); throw e; }
  }
  return {
    get project() { return project; }, set(p) { project = p; }, state, store,
    look, publish: (o) => (busy ? busy.then(() => publish(o)) : publish(o)), recompute, applyDeletion, sheetOf, note,
    pause() { paused = true; state.status = "paused"; return state.status; }, resume() { paused = false; state.status = "idle"; return state.status; },
    get paused() { return paused; },
    stop() { clearTimeout(retry); },
  };
}
module.exports = { createPipeline, transform, revive, shown, showKey, pool, keysOf };
