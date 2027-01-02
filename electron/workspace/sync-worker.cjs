"use strict";
// The Master Sync Studio process. It keeps the project databases, watches the source folders and publishes the master
// workbooks, so heavy reading never blocks the window. It keeps running while the window is minimised. No internet.
const fs = require("node:fs"), path = require("node:path");
const { openStore, list, memory } = require("./sync/store.cjs"), W = require("./sync/watch.cjs"), P = require("./sync/publish.cjs"), { createPipeline, revive, shown, showKey, pool } = require("./sync/pipeline.cjs"), { createCombiner } = require("./sync/combine.cjs"), { createUnifier, own } = require("./sync/unify.cjs");
const fail = (m, code = "INPUT") => Object.assign(Error(m), { code });
const open = new Map(); // id → { pipe, store, watcher, timer, project, home }
const send = (m) => { if (process.connected) process.send(m, () => {}); };
const tell = (id) => (type, text, extra = {}) => send({ event: { id, type, text, at: Date.now(), ...extra } });
const ref = (k) => (k ? require("node:crypto").createHash("md5").update(k).digest("hex") : null); // Same as DuckDB md5(): a record id that does not show the key.
const json = (s, d = null) => { try { return JSON.parse(s); } catch { return d; } };
/** The project's database and pipeline, opened once. A changed project replaces the settings without closing anything. */
async function get({ project, home, settle, who, dbKey }) {
  if (!project?.id) throw fail("The project is missing.");
  let o = open.get(project.id);
  require("./sync/secret.cjs").use(project.id, dbKey || "");
  // A combine project stacks the source sheets as they are (sync/combine.cjs), a template project fills an uploaded template
  // and colours problems (sync/unify.cjs); the others build the keyed master.
  const make = () => ({ combine: createCombiner, template: createUnifier }[project.kind] || createPipeline)({ project, store: o.store, home, settle: settle ?? 1000, emit: tell(project.id), who: () => o.who });
  if (!o) { const store = await openStore(path.join(home, "sync.duckdb"), { memory: memory() }); o = { store, project, home, who: who || "" }; o.pipe = make(); open.set(project.id, o); }
  else if (o.project.updated !== project.updated || JSON.stringify(o.project) !== JSON.stringify(project)) {
    const kind = (p) => p.kind || "master";
    if (kind(o.project) !== kind(project)) { o.pipe.stop(); o.project = project; o.pipe = make(); } else { o.project = project; o.pipe.set(project); }
    if (o.armed) arm(o);
  }
  if (who) o.who = who; return o;
}
/** Live: change notifications plus polling. Interval: every few minutes. Manual: only when asked. */
function arm(o) {
  disarm(o); const s = o.project.schedule || {}; o.armed = true; if (!o.project.active) return;
  if (s.mode === "live") o.watcher = W.createWatcher({ project: o.project, look: () => o.pipe.look(), onError: (e) => tell(o.project.id)("error", e.message) }).start();
  else if (s.mode === "interval") { o.timer = setInterval(() => o.pipe.look().catch(() => {}), Math.max(1, Number(s.minutes) || 15) * 60000); }
}
function disarm(o) { o.watcher?.stop(); clearInterval(o.timer); o.watcher = null; o.timer = null; o.armed = false; }
async function close(id) { const o = open.get(id); if (!o) return; open.delete(id); disarm(o); o.pipe.stop(); await o.store.close(); }
const sheetOf = (o, dest) => { const s = o.project.sheets.find((x) => x.name === dest); if (!s) throw fail("This destination sheet does not exist in the project."); return s; };
const page = (a) => ({ at: Math.max(0, a.at | 0), n: Math.min(500, Math.max(1, a.n | 0 || 100)) });
const day = (t) => (t ? new Date(t).toISOString() : null);
/** Counts the dashboard and the project list show. */
async function counts(o) {
  if (o.pipe.kind === "combine") { const c = (await o.pipe.summary()).summary; return { master: c ? { Sheets: c.sheets.length, Rows: c.total } : {}, valid: c?.total || 0, invalid: 0, duplicates: c?.duplicates.length || 0, conflicts: 0, review: 0, deletions: 0, files: c?.workbooks || 0, missing: 0, offline: c?.offline.length || 0 }; }
  if (o.pipe.kind === "template") { const c = (await o.pipe.summary()).summary; return { master: { SD: c?.counts.SD || 0, ASD: c?.counts.ASD || 0 }, valid: c?.clean || 0, invalid: (c?.rows.invalid || 0) + (c?.rows.missing || 0), duplicates: c?.rows.duplicate || 0, conflicts: c?.rows.conflict || 0, review: c?.review || 0, deletions: 0, files: c?.files || 0, missing: 0, offline: 0 }; }
  const s = o.store, one = async (q, p) => (await s.one(q, p))?.n || 0;
  const master = await s.all("select dest, count(*) n from master where status in ('valid','approved') group by dest");
  return { master: Object.fromEntries(master.map((r) => [r.dest, r.n])), valid: await one("select count(*) n from raw where ok"), invalid: await one("select count(*) n from raw where not ok"), duplicates: await one("select count(*) n from duplicates where decision is null"), conflicts: await one("select count(*) n from conflicts where decision is null"), review: await one("select count(*) n from review"), deletions: await one("select count(*) n from deletions where decision is null"), files: await one("select count(*) n from files where status <> 'missing'"), missing: await one("select count(*) n from files where status = 'missing'"), offline: await one("select count(*) n from files where status = 'offline'"), locked: await one("select count(*) n from files where status in ('locked','unreadable')") };
}
const status = (o) => ({ status: o.pipe.paused ? "paused" : o.pipe.state.status, text: o.pipe.state.text, last: o.pipe.state.last, published: o.pipe.state.published, schedule: o.project.schedule?.mode || "manual" });
/** The values of a stored row for the screen: Aadhaar masked, dates dd/mm/yyyy. */
const cells = (vals, ds) => { const r = revive(vals, ds); return ds.columns.map((c) => shown(r[c.name], c)); };
const destKey = (o, ref) => o.store.one("select dest, key from master where md5(key) = $1 union all select dest, key from raw where md5(key) = $1 limit 1", [ref]);
async function recomputeAndPublish(o, fn) { await o.store.write(async (t) => { const keys = await fn(t); if (keys) { await o.pipe.recompute(t, keys); await t.run("insert into jobs select gen_random_uuid()::varchar, 'publish', '', 'pending', $1, null where not exists (select 1 from jobs where kind = 'publish')", [Date.now()]); } }); return o.pipe.look().catch(() => null); }
const unified = async (a) => { const o = await get(a); if (o.pipe.kind !== "template") throw fail("This is not a template project."); return o; };
const OPS = {
  // A template project without live synchronisation runs only when the employee asks.
  async activate(a) { const o = await get(a); arm(o); if (!(o.pipe.kind === "template" && o.project.schedule?.mode === "manual")) o.pipe.look().catch(() => {}); return status(o); },
  async deactivate({ id }) { await close(id); return true; },
  async close({ id }) { await close(id); return true; },
  async status(a) { const o = await get(a); return { ...status(o), counts: await counts(o) }; },
  async run(a) { const o = await get(a); return o.pipe.look({ full: !!a.full }); },
  /** Combine projects: the last combination (sheets, columns, rows, skipped copies) and a dry run of the next one. */
  async combined(a) { const o = await get(a); if (o.pipe.kind !== "combine") throw fail("This project builds a keyed master workbook."); return o.pipe.summary(); },
  async outline(a) { const o = await get(a); if (o.pipe.kind !== "combine") throw fail("This project builds a keyed master workbook."); return o.pipe.preview({ n: 5 }); },
  /** Template projects: read an uploaded template and keep its look; the screen's summary; decisions; questions for the local AI. */
  async template(a) { const L = require("./sync/layout.cjs"), t = await L.readTemplate(a.file); return { layout: await L.store(a.home, t), shared: t.shared, sheets: Object.fromEntries(Object.entries(t.sheets).map(([k, s]) => [k, { from: s.name, header: s.header, columns: s.cols.map(({ name, at, width, format }) => ({ name, at, width, format })) }])) }; },
  async unified(a) { return (await unified(a)).pipe.summary(); },
  async decideSheet(a) { return (await unified(a)).pipe.decideSheet(a.file, a.sheet, a.kind); },
  async doubts(a) { return (await unified(a)).pipe.doubts(); },
  async hint(a) { return (await unified(a)).pipe.hint(a.source, a.column); },
  /** The Excel files of the input folder, without opening them. */
  async files(a) {
    const p = a.project, skip = W.ignorer(p, own(p)), out = { files: [], offline: [], unreadable: 0 };
    for (const s of p.sources || []) { if (!(await W.reachable(s.path))) { out.offline.push(s.path); continue; } const l = await W.list(s.path, s.recursive !== false, skip, undefined, true); out.files.push(...l.files); out.unreadable += l.errors.length; }
    return { total: out.files.length, names: out.files.slice(0, 5).map((f) => path.basename(f)), offline: out.offline, unreadable: out.unreadable };
  },
  async publish(a) { const o = await get(a); const r = await o.pipe.publish({ force: !!a.force }); return r; },
  async pause(a) { const o = await get(a); o.pipe.pause(); o.watcher?.pause(); return status(o); },
  async resume(a) { const o = await get(a); o.pipe.resume(); o.watcher?.resume(); o.pipe.look().catch(() => {}); return status(o); },
  /** What would be imported, without importing: each workbook with its sheets, kinds and column matches. */
  async scan(a) {
    const o = await get(a), p = o.project, D = require("./sync/detect.cjs"), M = require("./sync/map.cjs"), R = require("./sync/read.cjs"), skip = W.ignorer(p), files = [];
    for (const s of p.sources || []) { if (!(await W.reachable(s.path))) { files.push({ path: s.path, name: path.basename(s.path), status: "offline", sheets: [] }); continue; } files.push(...(await W.list(s.path, s.recursive !== false, skip)).files.map((f) => ({ path: f }))); }
    const known = new Map((await o.store.all("select path, status, error from files")).map((f) => [f.path, f]));
    if (a.file) {
      const selected = files.filter(f => f.path === a.file), base = path.basename(a.file).toLowerCase();
      const sameName = new Set(files.filter(f => !f.status && path.basename(f.path).toLowerCase() === base).map(f => f.path));
      selected.forEach(f => { f.decisionAmbiguous = sameName.size > 1; });
      files.splice(0, files.length, ...selected);
    }
    await pool(files.filter((f) => !f.status).slice(0, 500), 2, async (f) => {
      const st = fs.statSync(f.path, { throwIfNoEntry: false }); Object.assign(f, { name: path.basename(f.path), size: st?.size || 0, mtime: st?.mtimeMs || 0, status: known.get(f.path)?.status || "new", sheets: [] });
      try { for (const sh of R.readWorkbook(f.path).sheets) { const c = D.classify(sh, p, f.path), rows = c.data?.rows || [], dests = c.kind === "mixed" ? p.sheets : p.sheets.filter((d) => d.name === (c.kind === "review" ? c.guess : c.kind)); f.sheets.push({ name: sh.name, hidden: !!sh.hidden, decided: !!p.memory?.sheets?.[path.basename(f.path) + "|" + sh.name], kind: c.kind, confidence: c.confidence, reasons: c.reasons, fit: c.fit, evidence: c.evidence, header: c.header?.row >= 0 ? { row: c.header.row + 1, names: c.header.names } : null, rows: rows.length, mapping: c.header?.row >= 0 ? dests.map((d) => ({ dest: d.name, columns: M.suggest(c.header.names, rows.slice(0, 200).map((i) => sh.rows[i]), d.columns, p.memory?.mappings?.[d.name] || {}) })) : [] }); } }
      catch (e) { f.status = e.code === "LOCKED" ? "locked" : "unreadable"; f.error = e.message; }
    });
    return { files };
  },
  /** After a decision about a sheet or a column, only the files concerned are read again. */
  async reimport(a) {
    const o = await get(a); let l = a.file ? [a.file] : (await o.store.all("select distinct file from review where dest = $1 and (source = $2 or $2 = '')", [a.dest || "", a.source || ""])).map((r) => r.file);
    if (a.dest && !a.file) l = [...new Set([...l, ...(await o.store.all("select distinct file from sheets where mapping like $1", ["%" + a.source + "%"])).map((r) => r.file)])];
    if (l.length) await o.store.write((t) => t.append("jobs", [["id"], ["kind"], ["args"], ["status"], ["at", "d"], ["error"]], l.map((f) => ({ id: require("node:crypto").randomUUID(), kind: "import", args: f, status: "pending", at: Date.now(), error: null }))));
    o.pipe.look().catch(() => {}); return l.length;
  },
  async preview(a) {
    const o = await get(a), ds = sheetOf(o, a.dest), { at, n } = page(a), s = String(a.search || "").trim().toLowerCase().slice(0, 200);
    const base = { all: "select key, vals, status, file, sheet, row from master where dest = $1 union all select key, vals, 'invalid', file, sheet, row from raw where dest = $1 and not ok", valid: "select key, vals, status, file, sheet, row from master where dest = $1 and status in ('valid','approved')", invalid: "select key, vals, 'invalid' status, file, sheet, row from raw where dest = $1 and not ok", duplicates: "select key, vals, 'duplicate' status, file, sheet, row from raw where dest = $1 and key in (select key from duplicates where dest = $1 and decision is null)" }[a.filter || "all"];
    if (!base) throw fail("Unknown list.");
    const where = s ? " where contains(lower(vals), $2)" : "", p = s ? [a.dest, s] : [a.dest];
    const total = (await o.store.one(`select count(*) n from (${base})${where}`, p)).n, rows = await o.store.all(`select md5(coalesce(key,'')) ref, * from (${base})${where} order by file, sheet, row limit ${n} offset ${at}`, p);
    const iss = rows.length ? await o.store.all(`select file, sheet, row, col, rule, message, severity from issues where dest = $1 and (file || '|' || sheet || '|' || row) in (${list(rows.map((r) => r.file + "|" + r.sheet + "|" + r.row))})`, [a.dest]) : [];
    const own = (r) => iss.filter((i) => i.file === r.file && i.sheet === r.sheet && i.row === r.row).map((i) => ({ column: i.col, message: i.message, severity: i.severity }));
    return { columns: ds.columns.map((c) => ({ name: c.name, type: c.type })), total, rows: rows.map((r) => ({ row: r.row, key: r.key ? r.ref : null, label: showKey(r.key, ds), v: cells(r.vals, ds), status: r.status === "approved" ? "valid" : r.status, issues: own(r), file: r.file, name: path.basename(r.file), sheet: r.sheet })), issues: iss.map((i) => ({ row: i.row, column: i.col, message: i.message, severity: i.severity, file: i.file, sheet: i.sheet })) };
  },
  async dashboard(a) {
    const o = await get(a), s = o.store, c = await counts(o), M = require("./sync/map.cjs");
    const files = await s.all("select path, status from files"), sheets = await s.all("select kind, count(*) n from sheets group by kind"), by = {}, quality = {}, programs = {};
    for (const ds of o.project.sheets) {
      const col = ds.columns.find((x) => M.destConcept(x) === "company"), q = (name) => `json_extract_string(vals, '$."${name.replace(/["'\\]/g, "")}"')`;
      if (col) for (const r of await s.all(`select ${q(col.name)} v, count(*) n from master where dest = $1 and status in ('valid','approved') group by 1 order by n desc limit 50`, [ds.name])) by[r.v || "(blank)"] = (by[r.v || "(blank)"] || 0) + r.n;
      programs[ds.name] = c.master[ds.name] || 0;
      const total = c.master[ds.name] || 0, errs = new Map((await s.all("select col, count(*) n from issues where dest = $1 group by col", [ds.name])).map((r) => [r.col, r.n]));
      quality[ds.name] = total ? (await s.all(`select ${ds.columns.filter((x) => !x.formula).map((x, i) => `count(*) filter (where coalesce(${q(x.name)}, '') <> '') c${i}`).join(", ") || "0 c0"} from master where dest = $1 and status in ('valid','approved')`, [ds.name]).then(([r]) => ds.columns.filter((x) => !x.formula).map((x, i) => ({ column: x.name, filled: r["c" + i], empty: total - r["c" + i], issues: errs.get(x.name) || 0 })))) : ds.columns.map((x) => ({ column: x.name, filled: 0, empty: 0, issues: errs.get(x.name) || 0 }));
    }
    const last = o.pipe.state.last?.at || (await s.one("select max(ts) n from versions")).n || null, total = Object.values(c.master).reduce((a, b) => a + b, 0), pairs = (m) => Object.entries(m).sort((a, b) => b[1] - a[1]);
    return { ...status(o), last, total, dests: c.master, counts: c, folders: new Set(files.map((f) => path.dirname(f.path))).size, workbooks: files.filter((f) => f.status !== "missing").length, sheets: Object.fromEntries(sheets.map((r) => [r.kind, r.n])), perDest: c.master, valid: c.valid, invalid: c.invalid, duplicates: c.duplicates, missing: c.missing, pending: c.review + c.deletions + c.conflicts, duration: o.pipe.state.duration, byCompany: pairs(by), byProgram: pairs(programs), quality: Object.entries(quality).flatMap(([sheet, l]) => l.map((q) => ({ sheet, column: q.column, valid: q.filled + q.empty ? Math.round((q.filled / (q.filled + q.empty)) * 1000) / 1000 : 0, filled: q.filled, empty: q.empty, issues: q.issues }))), versions: (await s.one("select count(*) n from versions")).n };
  },
  async issues(a) {
    const o = await get(a), s = o.store, { at, n } = page(a), sh = (d) => o.project.sheets.find((x) => x.name === d), lim = ` limit ${n} offset ${at}`;
    const mask = (dest, field, v) => { const c = sh(dest)?.columns.find((x) => x.name === field); return shown(v, c || null); };
    if (a.kind === "invalid") { const q = "from issues where (severity = 'error' or rule = 'manual-edit') and coalesce(decision, '') not in ('ignore', 'kept')"; const l = await s.all("select i.*, r.vals from (select * " + q + ") i left join raw r on r.file = i.file and r.sheet = i.sheet and r.row = i.row and r.dest = i.dest order by i.rule = 'manual-edit' desc, i.file, i.sheet, i.row" + lim);
      return { total: (await s.one("select count(*) n " + q)).n, rows: l.map((i) => ({ id: i.id, dest: i.dest, key: ref(i.key), record: showKey(i.key, sh(i.dest)), value: i.vals && i.col ? mask(i.dest, i.col, require("./sync/secret.cjs").open(json(i.vals, {})[i.col])) : null, file: i.file, name: path.basename(i.file || ""), sheet: i.sheet, row: i.row, column: i.col, rule: i.rule, message: i.message, severity: i.severity, decision: i.decision })) }; }
    if (a.kind === "duplicates") return { total: (await s.one("select count(*) n from duplicates where decision is null")).n, rows: (await s.all("select * from duplicates where decision is null order by dest, key" + lim)).map((d) => ({ id: d.id, dest: d.dest, record: showKey(d.key, sh(d.dest)), key: ref(d.key), rows: json(d.rows, []).map((r) => ({ ...r, name: path.basename(r.file || "") })), options: json(d.rows, []).map((r, i) => ({ id: i, value: path.basename(r.file || "") + ", " + r.sheet + ", row " + r.row, file: r.file })) })) };
    if (a.kind === "conflicts") return { total: (await s.one("select count(*) n from conflicts where decision is null")).n, rows: (await s.all("select * from conflicts where decision is null order by dest, key" + lim)).map((d) => ({ id: d.id, dest: d.dest, key: ref(d.key), record: showKey(d.key, sh(d.dest)), options: (json(d.diffs, [])[0]?.values || []).map((v, i) => ({ id: i, value: json(d.diffs, []).map((f) => f.field + ": " + (mask(d.dest, f.field, require("./sync/secret.cjs").open(f.values[i]?.value)) ?? "")).join(", "), file: v.file })), fields: json(d.diffs, []).map((f) => ({ field: f.field, values: f.values.map((v) => ({ ...v, value: mask(d.dest, f.field, require("./sync/secret.cjs").open(v.value)), name: path.basename(v.file || "") })) })) })) };
    if (a.kind === "deletions") return { total: (await s.one("select count(*) n from deletions where decision is null")).n, rows: (await s.all("select * from deletions where decision is null order by ts" + lim)).map((d) => ({ id: d.id, file: d.path, name: path.basename(d.path), records: json(d.keys, []).length, at: d.ts })) };
    if (a.kind === "review") return { total: (await s.one("select count(*) n from review")).n, rows: (await s.all("select * from review order by file, sheet" + lim)).map((r) => ({ id: r.id, file: r.file, name: path.basename(r.file), sheet: r.sheet, dest: r.dest, source: r.source, what: r.what, ...json(r.detail, {}) })) };
    throw fail("Unknown list.");
  },
  /** One decision about an issue, a duplicate, a conflict or a deletion. Data changes go through the single writer. */
  async decide(a) {
    const o = await get(a), s = o.store, id = String(a.issue || ""), who = a.who || "", now = Date.now(), act = a.action;
    const dec = (t, kind, ref, value) => t.run("delete from decisions where kind = $1 and ref = $2", [kind, ref]).then(() => t.run("insert into decisions values ($1, $2, $3, $4, $5)", [kind, ref, value, who, now]));
    const audit = (t, what) => t.run("insert into audit values ($1, $2, $3, $4)", [now, who, what, ""]);
    const is = await s.one("select * from issues where id = $1", [id]);
    if (is) {
      if (is.rule === "manual-edit") { await s.write((t) => t.run("update issues set decision = $2 where id = $1", [id, act === "approve" ? "approve" : "kept"])); if (act === "approve") await o.pipe.publish({ force: true }); return true; }
      if (act === "ignore") { await s.write(async (t) => { await t.run("update issues set decision = 'ignore' where id = $1", [id]); await audit(t, "Issue ignored"); }); return true; }
      if (!["approve", "quarantine"].includes(act)) throw fail("This action does not fit this issue.");
      await recomputeAndPublish(o, async (t) => {
        const [r] = await t.all("select * from raw where file = $1 and sheet = $2 and row = $3 and dest = $4", [is.file, is.sheet, is.row, is.dest]); if (!r) return null;
        await dec(t, "row", r.hash, act); await t.run("update raw set ok = $5, approved = $6 where file = $1 and sheet = $2 and row = $3 and dest = $4", [is.file, is.sheet, is.row, is.dest, act === "approve", act === "approve"]);
        await t.run("update issues set decision = $4 where file = $1 and sheet = $2 and row = $3", [is.file, is.sheet, is.row, act]); await audit(t, act === "approve" ? "Row approved" : "Row quarantined");
        return r.key ? new Map([[r.dest, new Set([r.key])]]) : null;
      });
      return true;
    }
    for (const tb of ["duplicates", "conflicts"]) {
      const d = await s.one(`select * from ${tb} where id = $1`, [id]); if (!d) continue;
      if (act === "pick") {
        const l = tb === "duplicates" ? json(d.rows, []) : json(d.diffs, [])[0]?.values || [], c = l[a.pick | 0]; if (!c || !c.file) throw fail("Choose one of the rows.");
        await recomputeAndPublish(o, async (t) => { await dec(t, "pick", d.dest + "\u001f" + d.key, c.file + "|" + c.sheet + "|" + c.row); await t.run(`update duplicates set decision = 'pick' where dest = $1 and key = $2`, [d.dest, d.key]); await t.run(`update conflicts set decision = 'pick' where dest = $1 and key = $2`, [d.dest, d.key]); await audit(t, "Duplicate resolved"); return new Map([[d.dest, new Set([d.key])]]); });
      } else await s.write(async (t) => { await t.run(`update ${tb} set decision = $2 where id = $1`, [id, act]); await audit(t, "Duplicate marked " + act); });
      return true;
    }
    const del = await s.one("select * from deletions where id = $1", [id]);
    if (del) {
      if (act === "remove") await recomputeAndPublish(o, async (t) => { await o.pipe.applyDeletion(t, del); await t.run("update deletions set decision = 'removed' where id = $1", [id]); await audit(t, "Deletion approved: " + path.basename(del.path)); return null; });
      else await s.write(async (t) => { await t.run("update deletions set decision = 'kept' where id = $1", [id]); await audit(t, "Deletion refused: " + path.basename(del.path)); });
      return true;
    }
    throw fail("This item no longer exists. The list was updated.", "NOT_FOUND");
  },
  async lineage(a) {
    const o = await get(a), ds = sheetOf(o, a.dest), k = await destKey(o, String(a.key || "")); if (!k) return [];
    return (await o.store.all("select file, sheet, row, ts, vals, ok from raw where dest = $1 and key = $2 order by ts desc, file, row", [a.dest, k.key])).map((r) => ({ file: r.file, name: path.basename(r.file), sheet: r.sheet, row: r.row, at: r.ts, ok: r.ok, values: Object.fromEntries(ds.columns.filter((c) => !c.formula).map((c) => [c.name, cells(r.vals, ds)[ds.columns.indexOf(c)]])) }));
  },
  async versions(a) { const o = await get(a); return (await o.store.all("select * from versions order by version desc")).map((v) => ({ version: v.version, at: v.ts, file: v.file, backup: v.backup, counts: json(v.counts, {}), size: v.size, exists: !!v.backup && fs.existsSync(v.backup) })); },
  async rollback(a) {
    const o = await get(a), v = await o.store.one("select * from versions where version = $1", [a.version | 0]); if (!v) throw fail("This version does not exist.", "NOT_FOUND");
    const r = await P.restore({ destination: o.project.destination, backup: v.backup, folder: o.project.backups || "" }), top = (await o.store.one("select max(version) m from versions")).m || 0;
    await o.store.write(async (t) => { await t.run("insert into versions values ($1, $2, $3, $4, $5, $6, $7)", [top + 1, Date.now(), r.file, v.backup, r.hash, r.size, v.counts]); await t.run("insert into audit values ($1, $2, $3, $4)", [Date.now(), a.who || "", "Rolled back to version " + v.version, path.basename(v.backup)]); });
    o.pipe.state.published = { version: top + 1, at: Date.now() }; return { file: r.file, version: top + 1, saved: r.saved };
  },
  async audit(a) { const o = await get(a), { at, n } = page(a); return { total: (await o.store.one("select count(*) n from audit")).n, rows: (await o.store.all(`select ts as "at", who, action, detail from audit order by ts desc limit ${n} offset ${at}`)) }; },
  /** A separate workbook with issues, quality or lineage. Aadhaar never appears in full. */
  async report(a) {
    const o = await get(a), s = o.store, sh = (d) => o.project.sheets.find((x) => x.name === d); let sheets;
    if (a.kind === "issues") sheets = [{ name: "Issues", columns: ["Destination", "Key", "File", "Sheet", "Row", "Column", "Rule", "Message", "Severity", "Decision"], rows: (await s.all("select * from issues order by file, sheet, row")).map((i) => [i.dest, showKey(i.key, sh(i.dest)), i.file, i.sheet, i.row, i.col, i.rule, i.message, i.severity, i.decision]) }, { name: "Review", columns: ["File", "Sheet", "Destination", "Column", "What", "Detail"], rows: (await s.all("select * from review")).map((r) => [r.file, r.sheet, r.dest, r.source, r.what, r.detail]) }, { name: "Deletions", columns: ["File", "Records", "Decision"], rows: (await s.all("select * from deletions")).map((d) => [d.path, json(d.keys, []).length, d.decision || "pending"]) }];
    else if (a.kind === "quality") { const d = await OPS.dashboard(a); sheets = [{ name: "Summary", columns: ["Measure", "Value"], rows: [["Workbooks", d.workbooks], ["Valid rows", d.valid], ["Rows with errors", d.invalid], ["Duplicates", d.duplicates], ["Missing files", d.missing], ["Waiting for review", d.pending], ...Object.entries(d.perDest).map(([k, v]) => ["Records in " + k, v])] }, { name: "Quality", columns: ["Destination", "Column", "Filled", "Empty", "Issues"], rows: d.quality.map((q) => [q.sheet, q.column, q.filled, q.empty, q.issues]) }, { name: "Companies", columns: ["Company", "Records"], rows: d.byCompany }]; }
    else if (a.kind === "lineage") sheets = [{ name: "Lineage", columns: ["Destination", "Key", "Status", "File", "Sheet", "Row", "Updated"], rows: (await s.all("select * from master order by dest, file, sheet, row")).map((m) => [m.dest, showKey(m.key, sh(m.dest)), m.status, m.file, m.sheet, m.row, day(m.updated)]) }];
    else throw fail("Unknown report.");
    for (const x of sheets) if (x.rows.length > P.LIMIT - 1) x.rows.length = P.LIMIT - 1;
    await P.report(a.to, sheets); return { rows: sheets.reduce((n, x) => n + x.rows.length, 0) };
  },
  async has(a) { const o = await get(a); return !!(await o.store.one("select 1 x from files where path = $1", [a.file])); },
  async shutdown() { for (const id of [...open.keys()]) await close(id); return true; },
};
process.on("message", async (m) => {
  if (!m || !m.call) return;
  try { if (!Object.hasOwn(OPS, m.op)) throw fail("Unknown operation."); send({ call: m.call, result: await OPS[m.op](m.args || {}) }); }
  catch (e) { send({ call: m.call, error: e.code && e.message && !/^ERR_|^E[A-Z]+$/.test(e.code) ? e.message : "Master Sync Studio could not finish this step. " + String(e.message).split("\n")[0].slice(0, 160), code: e.code || "ENGINE" }); }
});
process.on("disconnect", () => OPS.shutdown().finally(() => process.exit()));
module.exports = { OPS };
