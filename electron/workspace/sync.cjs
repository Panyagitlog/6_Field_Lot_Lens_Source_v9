"use strict";
// Permission-checked operations of Master Sync Studio. Source workbooks are only read. Projects are stored encrypted
// for each employee; the work itself runs in sync-worker.cjs. Aadhaar never leaves the worker unmasked.
const fs = require("node:fs"), fsp = require("node:fs/promises"), os = require("node:os"), path = require("node:path"), crypto = require("node:crypto");
const V = require("../validators.cjs"), { commit } = require("./commit.cjs"), { start } = require("./child.cjs"), { clean } = require("../modules/common.cjs");
const T = () => require("./sync/template.cjs"), { checkKey } = require("./sync/merge.cjs");
const fail = (m, code = "INPUT") => Object.assign(Error(m), { code });
const REST = 20 * 60000, TYPES = ["text", "number", "integer", "date", "aadhaar", "email", "mobile", "bool"], RULES = ["trim", "case", "regex", "allowed", "range", "length", "cross", "when", "formula", "map", "default", "required"];
const TEMPLATES = [{ id: "combine", title: "Combine as they are" }, { id: "sd-asd", title: "SD and ASD student master" }, { id: "blank", title: "Empty project" }, { id: "template", title: "Excel template" }];
const { destinationOf } = require("./sync/documents.cjs");
const C = require("./sync/columns.cjs"), { CHECKS } = require("./sync/unify-book.cjs"), { reportOf } = require("./sync/unify.cjs");
/** The sync process. Unlike other engines it stays while a project is live; it rests only when nothing is active. */
function createEngine({ worker, onEvent, onCrash, rest = REST, live = () => false }) {
  let p = null, seq = 0, timer; const wait = new Map();
  const nap = () => { clearTimeout(timer); timer = setTimeout(() => (wait.size || live() ? nap() : stop()), rest); timer.unref?.(); };
  function get() {
    if (p) return p; const mine = (p = worker());
    const gone = () => { if (p !== mine) return; p = null; for (const [k, w] of wait) { wait.delete(k); w.no(mine.closed ? fail("Stopped.", "CANCELLED") : fail("Master Sync Studio stopped unexpectedly. It is started again.", "ENGINE_CRASH")); } if (!mine.closed) onCrash?.(); };
    p.on("exit", gone); p.on("error", gone);
    p.on("message", (m) => { if (m?.event) return onEvent(m.event); const w = wait.get(m.call); wait.delete(m.call); if (w) m.error ? w.no(fail(m.error, m.code)) : w.ok(m.result); });
    return p;
  }
  function stop() { const q = p; if (!q) return; q.closed = true; p = null; if (q.connected) q.send({ call: -1, op: "shutdown" }, () => {}); const t = setTimeout(() => q.kill(), 3000); t.unref?.(); q.once("exit", () => clearTimeout(t)); }
  return { call(op, args) { const q = get(), id = ++seq; nap(); return new Promise((ok, no) => { wait.set(id, { ok, no }); q.send({ call: id, op, args }, (e) => { if (e && wait.delete(id)) no(fail("Master Sync Studio could not be started. Try again.", "ENGINE_CRASH")); }); }); }, stop, get running() { return !!p; } };
}
const str = (v, n, max = 200) => V.str(v ?? "", n, { max });
const strs = (v, n, max = 100, len = 200) => V.arr(v || [], n, max).map((x) => str(x, n, len));
const flat = (v, n) => { if (v === undefined || v === null) return undefined; if (!["string", "number", "boolean"].includes(typeof v)) throw fail(n + " must be text or a number."); return v; };
/** A rule is stored only with known fields; nested values are copied as plain JSON of limited size. */
function rule(r) {
  if (!V.isPlainObject(r)) throw fail("Invalid rule."); V.oneOf(r.do, "rule", RULES); const text = JSON.stringify(r);
  if (text.length > 20000) throw fail("This rule is too long."); if (r.do === "regex") { try { new RegExp(String(r.pattern || ""), String(r.flags || "").replace(/[^gimsu]/g, "")); } catch { throw fail("The pattern of a rule is not valid."); } }
  return JSON.parse(text);
}
function column(c) {
  if (!V.isPlainObject(c)) throw fail("Invalid column."); const name = str(c.name, "Column name", 120).trim(); if (!name) throw fail("Every column needs a name.");
  const o = { name, type: V.oneOf(c.type || "text", "column type", TYPES), required: c.required === true, aliases: strs(c.aliases, "aliases", 50, 120), rules: V.arr(c.rules || [], "rules", 50).map(rule), format: str(c.format, "format", 60), width: Math.max(0, Math.min(255, Number(c.width) || 0)), formula: str(c.formula, "formula", 2000) };
  const d = flat(c.default, "Default"); if (d !== undefined && d !== "") o.default = d; return o;
}
function sheet(s) {
  if (!V.isPlainObject(s)) throw fail("Invalid sheet."); const name = str(s.name, "Sheet name", 31).trim(); if (!name || /[\\/?*[\]:]/.test(name)) throw fail("A sheet name must be 1 to 31 characters without \\ / ? * [ ] :");
  const columns = V.arr(s.columns || [], "columns", 300).map(column); if (new Set(columns.map((c) => c.name.toLowerCase())).size !== columns.length) throw fail(`Two columns of ${name} have the same name.`);
  const key = strs([].concat(s.key || []), "key", 5, 120); if (!key.length) throw fail(`Choose the key column of ${name}, such as Maxess Code.`); for (const k of key) if (!columns.some((c) => c.name === k)) throw fail(`The key column ${k} is not a column of ${name}.`); checkKey(key);
  const m = V.isPlainObject(s.match) ? s.match : {}; return { name, match: { names: strs(m.names, "names"), programs: strs(m.programs, "programs"), exclude: strs(m.exclude, "exclude words") }, columns, key };
}
/** The parts of a template project that the other kinds do not have (sync/unify.cjs). */
function templated(p) {
  const sheets = V.arr(p.sheets || [], "sheets", 2).map((s) => { const name = V.oneOf(s?.name, "sheet", ["SD", "ASD"]), columns = V.arr(s.columns || [], "columns", 500).map(C.clean), m = V.isPlainObject(s.match) ? s.match : {}; if (!columns.length) throw fail("The template has no columns."); if (new Set(columns.map((c) => c.name)).size !== columns.length) throw fail("Two columns of the template have the same name."); return { name, match: { names: strs(m.names, "names"), programs: strs(m.programs, "programs"), exclude: strs(m.exclude, "exclude words") }, columns, key: [] }; });
  if (sheets.length === 1 || (sheets[0] && sheets[0].name === sheets[1].name)) throw fail("The project needs an SD and an ASD sheet.");
  const have = new Set(sheets.flatMap((s) => s.columns.map((c) => c.name))), combos = V.arr(p.combos || [], "column combinations", 20).map((g) => [...new Set(strs(g, "combination", 6, 250))]).filter((g) => g.length && g.every((n) => have.has(n)));
  return { sheets, layout: /^[0-9a-f]{16}$/.test(p.layout || "") ? p.layout : "", checks: Object.fromEntries(Object.keys(CHECKS).map((k) => [k, p.checks?.[k] !== false])), combos, wholeRow: p.wholeRow !== false, dropCopies: p.dropCopies === true };
}
const obj = (v, n, max = 5000) => { if (v === undefined) return {}; if (!V.isPlainObject(v)) throw fail("Invalid " + n + "."); const e = Object.entries(v); if (e.length > max) throw fail(n + " has too many entries."); return e; };
function createSync({ dir, protect, access, jobs, ui, audit, emit, who, output, workspace = () => "", ai = () => null }) {
  let aiJob = null; const asked = new Set();
  const sheetProposals = new Map();
  const uid = () => crypto.createHash("sha256").update(who().id).digest("hex").slice(0, 24), root = () => path.join(dir, "sync", uid()), key = (id) => { if (!/^[0-9a-f-]{36}$/.test(str(id, "project", 36))) throw fail("Invalid project."); return id; };
  const home = (id) => path.join(root(), key(id)), place = (id) => path.join(home(id), "project.bin"), read = async (f) => { const b = await fsp.readFile(f); return JSON.parse(protect ? protect.open(b) : b.toString("utf8")); };
  const chain = new Map();
  function write(f, v) { const text = JSON.stringify(v), go = async () => { await fsp.mkdir(path.dirname(f), { recursive: true }); const tmp = f + "." + crypto.randomUUID().slice(0, 8) + ".tmp"; await fsp.writeFile(tmp, protect ? protect.seal(text) : text, { mode: 0o600 }); await fsp.rename(tmp, f); }, p = (chain.get(f) || Promise.resolve()).then(go, go); chain.set(f, p); return p.finally(() => chain.get(f) === p && chain.delete(f)); }
  const get = async (id) => { await chain.get(place(id))?.catch(() => {}); return read(place(id)).catch(() => { throw fail("This project no longer exists.", "NOT_FOUND"); }); };
  async function all() { const l = (await fsp.readdir(root()).catch(() => [])).filter((x) => /^[0-9a-f-]{36}$/.test(x)); return (await Promise.all(l.map((x) => read(path.join(root(), x, "project.bin")).catch(() => null)))).filter(Boolean).sort((a, b) => String(b.updated).localeCompare(String(a.updated))); }
  let active = new Set();
  const engine = createEngine({ worker: ui.syncWorker || (() => start("sync-worker.cjs", { memory: Math.round(Math.min(4096, Math.max(1024, (os.totalmem() / 2 ** 30) * 256))) })), rest: ui.syncRest, live: () => active.size > 0,
    onEvent: (e) => { emit("sync", e); if (e.type === "review") assist(e.id).catch(() => {}); }, onCrash: () => setTimeout(() => wake().catch(() => {}), 3000).unref?.() });
  /** Each project's database has its own random key, sealed with the Windows protection of this account. Without that protection the database stays unencrypted, as other settings do. */
  const keys = new Map();
  const dbKey = (id) => { if (!protect) return Promise.resolve(""); if (!keys.has(id)) keys.set(id, (async () => { const f = path.join(home(id), "db.key"); try { return protect.open(await fsp.readFile(f)); } catch (e) { if (e.code !== "ENOENT") throw fail("The key of this project's database cannot be read on this account.", "STORE_KEY"); } const k = crypto.randomBytes(32).toString("hex"); await fsp.mkdir(home(id), { recursive: true }); await fsp.writeFile(f, protect.seal(k), { mode: 0o600, flag: "wx" }).catch(async (e) => { if (e.code !== "EEXIST") throw e; }); return protect.open(await fsp.readFile(f)); })().catch((e) => { keys.delete(id); throw e; })); return keys.get(id); };
  const W = async (op, p, extra = {}) => engine.call(op, { project: p, home: home(p.id), settle: ui.syncSettle, who: who()?.id || "", ...extra, dbKey: await dbKey(p.id) });
  /** A path of a stored project may be used again after a restart; restricted folders stay closed. A new path must already be allowed. */
  const again = (p, dirOk) => { try { return access.assertRead(p); } catch (e) { if (access.isRestricted(p) || e.code === "NAS_OFFLINE") throw e; dirOk ? access.grantDir(p) : access.grantFile(p); return access.assertRead(p); } };
  const writable = (d, known) => { try { return access.assertWrite(d); } catch (e) { if (!known || access.isRestricted(d) || e.code !== "NOT_AUTHORISED") throw e; access.grantDir(d); return access.assertWrite(d); } };
  /** Every field is checked; paths pass the access policy. Paths that were already in the stored project are trusted again. */
  function validate(p, old) {
    if (!V.isPlainObject(p)) throw fail("Invalid project."); const had = new Set(old ? [...old.sources.map((s) => s.path), old.destination, old.documentFolder, old.template, old.backups, old.reports].filter(Boolean) : []);
    const name = str(p.name, "Project name", 120).trim(); if (!name) throw fail("Write a name for the project.");
    const sources = V.arr(p.sources || [], "source folders", 50).map((s) => { const f = V.absPath(s?.path, "source folder"); had.has(f) ? again(f, true) : access.assertRead(f); return { path: f, recursive: s.recursive !== false }; });
    let destination = "";
    if (p.destination) { destination = V.absPath(p.destination, "destination"); if (path.extname(destination).toLowerCase() !== ".xlsx") throw fail("The master workbook must be an .xlsx file."); writable(path.dirname(destination), had.has(destination)); if (sources.some((s) => path.resolve(s.path) === path.resolve(destination))) throw fail("The master workbook cannot be a source."); }
    const opt = (v, n, w) => { if (!v) return ""; const f = V.absPath(v, n); if (w) writable(f, had.has(f)); else had.has(f) ? again(f, false) : access.assertRead(f); return f; };
    const own = p.kind === "template" ? templated(p) : null, template = own ? str(p.template, "template", 1000) : opt(p.template, "template"); if (template && !own && !/\.xls[xm]$/i.test(template)) throw fail("The template must be an .xlsx or .xlsm workbook.");
    const sheets = own ? own.sheets : V.arr(p.sheets || [], "sheets", 30).map(sheet); if (new Set(sheets.map((s) => s.name.toLowerCase())).size !== sheets.length) throw fail("Two destination sheets have the same name.");
    const sch = V.isPlainObject(p.schedule) ? p.schedule : {}, mem = V.isPlainObject(p.memory) ? p.memory : {};
    return {
      id: key(p.id), name, created: old?.created || new Date().toISOString(), updated: new Date().toISOString(), active: p.active !== false, kind: V.oneOf(p.kind || "master", "kind", ["master", "combine", "template"]),
      sources, destination, ...(own ? {
        documentFolder: opt(p.documentFolder, "document folder", true),
        documentColumn: sheets.some(s => s.columns.some(c => !c.serial && c.name === p.documentColumn)) ? p.documentColumn : "",
      } : {}), template, backups: opt(p.backups, "backups folder", true), reports: opt(p.reports, "reports folder", true), sheets,
      programColumn: strs(p.programColumn, "program columns", 20, 120), mode: V.oneOf(p.mode || "upsert", "mode", ["append", "update", "upsert", "full"]), duplicates: V.oneOf(p.duplicates || "flag", "duplicates", ["flag", "first", "latest", "priority"]), priority: strs(p.priority, "priority", 50, 400),
      invalid: V.oneOf(p.invalid || "quarantine", "invalid rows", ["quarantine", "block", "approve"]), deletion: V.oneOf(p.deletion || "review", "deletion", ["review", "remove", "keep"]),
      schedule: { mode: V.oneOf(sch.mode || "live", "schedule", ["live", "interval", "manual"]), minutes: Math.max(1, Math.min(1440, Math.round(Number(sch.minutes) || 15))), poll: Math.max(5, Math.min(3600, Math.round(Number(sch.poll) || 30))) },
      aadhaar: { verhoeff: p.aadhaar?.verhoeff === true, zero: p.aadhaar?.zero !== false }, dates: { order: V.oneOf(p.dates?.order || "DMY", "date order", ["DMY", "MDY", "YMD"]), min: str(p.dates?.min, "earliest date", 10), max: str(p.dates?.max, "latest date", 10) },
      memory: { sheets: Object.fromEntries(obj(mem.sheets, "sheet decisions").map(([k, v]) => [str(k, "sheet", 600), str(typeof v === "string" ? v : v?.kind, "kind", 60)])), mappings: Object.fromEntries(obj(mem.mappings, "column decisions", 50).map(([d, m]) => [str(d, "sheet", 31), Object.fromEntries(obj(m, "column decisions", 2000).map(([k, v]) => [str(k, "column", 250), v === null ? null : str(v, "column", 250)]))])) },
      ...(own || {}),
    };
  }
  /** Two template projects must not write the same workbook: each would undo the other. */
  async function alone(v) { if (v.kind === "template" && v.destination) { const o = (await all()).find((x) => x.id !== v.id && x.destination && (path.resolve(x.destination).toLowerCase() === path.resolve(v.destination).toLowerCase() || (x.kind === "template" && destinationOf(x).toLowerCase() === destinationOf(v).toLowerCase()))); if (o) throw fail(`The project "${o.name}" already saves its combined workbook in this folder. Choose another output folder.`); } return v; }
  async function save(p, old) { const v = await alone(validate(p, old)); await write(place(v.id), v); if (v.active) { active.add(v.id); await W("activate", v).catch(() => {}); } else { active.delete(v.id); await engine.call("deactivate", { id: v.id }).catch(() => {}); } emit("sync", { id: v.id, type: "changed", text: "", at: Date.now() }); return v; }
  const allowAll = (p) => { if (p.documentFolder) writable(p.documentFolder, true); for (const s of p.sources) try { again(s.path, true); } catch { /* Checked again when the project runs. */ } if (p.destination) try { writable(path.dirname(p.destination), true); } catch { /* Checked again when publishing. */ } };
  /** Starts the live projects after sign-in, and again after the process stopped unexpectedly. */
  async function wake() { const l = (await all()).filter((p) => p.active); active = new Set(l.map((p) => p.id)); for (const p of l) { allowAll(p); await W("activate", p).catch((e) => emit("sync", { id: p.id, type: "error", text: e.message })); } return l.length; }
  /** New projects live in the shared DataHub workspace when it answers; otherwise in the employee's output folder. */
  async function place0(name) {
    const sub = (b) => ({ base: b, sources: path.join(b, "Sources"), destination: path.join(b, "Combined_Master.xlsx"), backups: path.join(b, "Backups"), reports: path.join(b, "Reports") }), n = clean(name, 80) || "Project";
    const ws = workspace();
    if (ws && !access.away(ws)) { try { const b = path.join(ws, "Excel Sync", n); access.assertWrite(b); const d = sub(b); for (const f of [d.sources, d.backups, d.reports]) await fsp.mkdir(f, { recursive: true }); return { ...d, note: "" }; } catch { /* Offline or not allowed: the output folder is used. */ } }
    try { const b = path.join(output(), "Excel Sync", n), d = sub(b); access.assertWrite(b); for (const f of [d.sources, d.backups, d.reports]) await fsp.mkdir(f, { recursive: true }); access.grantDir(b); return { ...d, note: ws ? "The shared DataHub workspace is not reachable, so the project folders were made in your output folder. You can change them." : "No shared DataHub workspace is set, so the project folders were made in your output folder. You can change them." }; }
    catch { return { note: "Choose the source folders and the master workbook. The default folders could not be made." }; }
  }
  /** A choice for one source heading holds for both output sheets, so it is asked once. column null = not used. */
  const learn = (p, source, column) => { for (const s of p.sheets) if (column === null || s.columns.some((c) => c.name === column)) (p.memory.mappings[s.name] ||= {})[source] = column; };
  const isTemplate = async (id) => { const p = await loaded(id); if (p.kind !== "template") throw fail("This is not a template project."); return p; };
  async function withAi(fn) { if (aiJob) throw fail("The local AI is busy. Try again in a moment.", "AI_BUSY"); const c = (aiJob = new AbortController()), timer = setTimeout(() => c.abort(), 120000); try { return await fn(c.signal); } finally { clearTimeout(timer); if (aiJob === c) aiJob = null; } }
  /**
   * The local AI looks at headings that the name matcher is unsure about. When both choose the same template column, that
   * counts as sure and is remembered; anything else is only shown as a suggestion. Headings only, never cell values.
   */
  async function assist(id, again = false) {
    const mind = ai(), owner = who()?.id; if (!mind?.installed()) return { installed: false, matched: 0, hints: 0 };
    const p = await isTemplate(id), todo = []; for (const m of await W("doubts", p)) { const k = id + JSON.stringify([m.dest, m.columns.map((c) => [c.source, c.dest, c.review])]); if ((again || (!asked.has(k) && m.columns.some((c) => c.review))) && !todo.some((x) => x.k === k)) todo.push({ k, ...m }); }
    if (!todo.length) return { installed: true, matched: 0, hints: 0 };
    return withAi(async (signal) => {
      const sure = new Map(), hints = new Map();
      for (const m of todo.slice(0, 5)) { const columns = p.sheets.find((s) => s.name === m.dest).columns.filter((c) => !c.serial), l = await require("./sync/ai-map.cjs").propose({ ai: mind, mapping: m.columns, columns, memory: p.memory.mappings[m.dest] || {}, signal }); asked.add(m.k); for (const s of l) { const own = m.columns.find((c) => c.source === s.source); if (own?.review && own.dest === s.column) sure.set(s.source, s.column); else if (!own?.dest) hints.set(s.source, s.column); } }
      if (signal.aborted || who()?.id !== owner) throw fail("Stopped.", "CANCELLED");
      for (const [source, column] of hints) await W("hint", p, { source, column });
      if (sure.size) { const now = await isTemplate(id); for (const [s, c] of sure) learn(now, s, c); const v = await save(now, now); log("Local AI confirmed columns", "", "success", [...sure].map((x) => x.join(" = ")).join("; ").slice(0, 500)); W("run", v).catch(() => {}); } else if (hints.size) emit("sync", { id, type: "changed", text: "", at: Date.now() });
      return { installed: true, matched: sure.size, hints: hints.size };
    });
  }
  const loaded = async (id) => { const p = await get(id); allowAll(p); return p; };
  const dest = (p, d) => { const s = str(d, "sheet", 31); if (!p.sheets.some((x) => x.name === s)) throw fail("This destination sheet does not exist in the project."); return s; };
  const reportDir = (p) => { if (p.reports) { try { return writable(p.reports, true); } catch { /* Falls back to the output folder. */ } } return output(); };
  const temp = async (fn) => { const t = await fsp.mkdtemp(path.join(os.tmpdir(), "lotlens-sync-")); try { return await fn(t); } finally { await fsp.rm(t, { recursive: true, force: true }); } };
  const log = (action, file, result = "success", note) => audit.write({ app: "sync", action, ...(file ? { file } : {}), result, ...(note ? { note } : {}) });
  const ops = {
    "sync.state": async () => { const l = await all(); return { projects: await Promise.all(l.map(async (p) => { let s = { status: p.active ? "starting" : "off" }; if (p.active && engine.running) s = await W("status", p).catch((e) => ({ status: "error", text: e.message })); const c = s.counts; return { id: p.id, name: p.name, kind: p.kind || "master", active: p.active, status: s.status, text: s.text || "", last: s.last || null, counts: c && p.kind === "combine" ? { ...c.master } : c ? { ...c.master, review: c.review, invalid: c.invalid, conflicts: c.conflicts, duplicates: c.duplicates, deletions: c.deletions, master: c.master } : null, destination: p.destination }; })), templates: TEMPLATES }; },
    "sync.project.get": async ({ id }) => { const p = await loaded(id); return { project: p, status: p.active || engine.running ? await W("status", p).catch((e) => ({ status: "error", text: e.message })) : { status: "off" } }; },
    "sync.project.create": async ({ name, template = "sd-asd" }) => {
      const n = str(name, "Project name", 120).trim() || "New project", t = V.oneOf(template, "template", TEMPLATES.map((x) => x.id)), p = t === "sd-asd" ? T().sdAsd(n) : t === "combine" ? T().combine(n) : T().blank(n), d = t === "template" ? { note: "" } : await place0(n); if (t === "template") Object.assign(p, { kind: "template", schedule: { mode: "live", minutes: 15, poll: 30 } });
      if (d.base) { access.grantDir(d.base); Object.assign(p, { sources: [{ path: d.sources, recursive: true }], destination: d.destination, backups: d.backups, reports: d.reports }); }
      p.active = false; // Live only after the employee saved the finished settings.
      const v = validate(p, { sources: p.sources, destination: p.destination, backups: p.backups, reports: p.reports, template: "" }); await write(place(v.id), v); log("Create sync project", v.destination); emit("sync", { id: v.id, type: "changed", text: "", at: Date.now() }); return { project: v, note: d.note };
    },
    "sync.project.save": async ({ project }) => { const old = await get(key(project?.id)); return save(project, old); },
    "sync.project.remove": async ({ id }) => { const p = await get(id); if (!(await ui.confirm({ message: `Remove the project "${p.name}"?`, detail: "The source workbooks, the master workbook and its backups stay. The project settings and its history are removed.", action: "Remove" }))) return false; active.delete(p.id); await engine.call("close", { id: p.id }).catch(() => {}); await fsp.rm(home(p.id), { recursive: true, force: true }); log("Remove sync project", p.destination); emit("sync", { id: p.id, type: "changed", text: "", at: Date.now() }); return true; },
    "sync.schema.import": async ({ id, file }) => {
      const p = await loaded(id), f = access.assertRead(V.absPath(file, "template")); if (!/\.xls[xm]$/i.test(f)) throw fail("Choose an .xlsx or .xlsm template workbook."); const t = await T().importTemplate(f);
      p.template = f; for (const s of t.sheets) { const have = p.sheets.find((x) => x.name.toLowerCase() === s.name.toLowerCase()), cols = s.columns.map((c) => { const old = have?.columns.find((x) => x.name.toLowerCase() === c.name.toLowerCase()); return { ...(old || { required: false, aliases: [], rules: [] }), name: c.name, type: old?.type || c.type || "text", format: c.format || old?.format || "", width: c.width || old?.width || 0, formula: old?.formula || "" }; }); if (have) have.columns = cols; else p.sheets.push({ name: s.name.slice(0, 31), match: { names: [s.name.toLowerCase()], programs: [], exclude: [] }, columns: cols, key: [cols[0]?.name].filter(Boolean) }); }
      return validate(p, { ...p, template: f });
    },
    "sync.pick": async ({ kind }) => {
      const k = V.oneOf(kind, "kind", ["folder", "input", "workbook", "template", "destination", "documentFolder"]), pick = (o) => ui.pick({ kind: "sync", multiple: false, ...o });
      const check = (f) => { if (access.isRestricted(f)) throw access.refusal(f); return f; };
      if (k === "documentFolder") {
        const [d] = await pick({ title: "Choose a folder for separate PDF copies", folder: true, create: true });
        if (!d) return [];
        check(d); access.grantDir(d); access.assertWrite(d); return [d];
      }
      if (k === "folder") { const l = (await pick({ title: "Choose a folder with workbooks", folder: true, multiple: true })).map(check); l.forEach((f) => access.grantDir(f)); return l; }
      if (k === "input") { const [d] = await pick({ title: "Choose the folder with the Excel workbooks", folder: true }); if (!d) return []; check(d); access.grantDir(d); return [d]; }
      if (k === "template") { const [f] = await pick({ title: "Choose the Excel template", folder: false, name: "Excel workbooks", extensions: ["xlsx", "xlsm", "xls"] }); if (!f) return []; check(f); access.grantFile(f); return [f]; }
      if (k === "workbook") { const [f] = await pick({ title: "Choose a template workbook", folder: false, name: "Excel workbooks", extensions: ["xlsx", "xlsm"] }); if (!f) return []; check(f); access.grantFile(f); return [f]; }
      const [d] = await pick({ title: "Choose the folder for the master workbook", folder: true, create: true }); if (!d) return []; check(d); access.grantDir(d); access.assertWrite(d); return [path.join(d, "Combined_Master.xlsx")];
    },
    // ---- Template projects (sync/unify.cjs) ----
    /** Reads the headings and look of the template. Rules that the employee already changed stay with columns of the same name. */
    "sync.template.load": async ({ id, file }) => {
      const p = await isTemplate(id), f = access.assertRead(V.absPath(file, "template")), t = await W("template", p, { file: f }), match = T().sdAsd("x").sheets, kept = new Map(p.sheets.flatMap((s) => s.columns).filter((c) => c.by === "you" || c.by === "ai").map((c) => [c.name, c]));
      p.sheets = match.map((m) => ({ name: m.name, match: p.sheets.find((s) => s.name === m.name)?.match || m.match, key: [], columns: C.suggestAll(t.sheets[m.name].columns).map((c) => (kept.has(c.name) ? { ...kept.get(c.name), at: c.at, width: c.width, format: c.format } : c)) }));
      p.template = f; p.layout = t.layout; const v = await save(p, p); log("Template read", f); return { project: v, shared: t.shared, header: t.sheets.SD.header, sheet: t.sheets.SD.from };
    },
    /** Types for columns whose names the built-in rules do not know. Rules that were changed meanwhile are not touched. */
    "sync.ai.rules": async ({ id }) => {
      const p = await isTemplate(id), mind = ai(), all = [...new Map(p.sheets.flatMap((s) => s.columns).map((c) => [c.name, c])).values()], open = require("./sync/ai-rules.cjs").unsure(all).length; if (!open || !mind?.installed()) return { installed: !!mind?.installed(), open, types: {} };
      return { installed: true, open, types: await withAi((signal) => require("./sync/ai-rules.cjs").propose({ ai: mind, columns: all, signal })) };
    },
    "sync.files": async ({ id }) => W("files", await isTemplate(id)),
    "sync.unified": async ({ id }) => W("unified", await isTemplate(id)),
    "sync.ai.match": async ({ id }) => assist(id, true),
    "sync.unify.decide": async ({ id, what, file, sheet: s, kind, source, column: c }) => {
      const p = await isTemplate(id);
      if (V.oneOf(what, "decision", ["sheet", "column"]) === "sheet") { const f = V.absPath(file, "file"); if (!(await W("has", p, { file: f }))) throw fail("This workbook is no longer in the input folder.", "NOT_FOUND"); await W("decideSheet", p, { file: f, sheet: str(s, "sheet", 200), kind: V.oneOf(kind || "", "kind", ["", "SD", "ASD", "mixed", "irrelevant"]) }); W("run", p).catch(() => {}); return true; }
      const src = str(source, "column", 250), col = c === null || c === undefined || c === "" ? null : str(c, "column", 250); if (!src || (col !== null && !p.sheets.some((x) => x.columns.some((y) => y.name === col)))) throw fail("This column is not in the template.");
      learn(p, src, col); const v = await save(p, p); log("Column decision", "", "success", src + " = " + (col ?? "not used")); W("run", v).catch(() => {}); return true;
    },
    "sync.open": async ({ id, what }) => {
      const p = await isTemplate(id), w = V.oneOf(what, "file", ["master", "report", "document"]); allowAll(p); if (!p.destination) throw fail("Choose the output folder first.");
      if (w === "document") {
        const f = destinationOf(p);
        if (!fs.existsSync(f)) throw fail("The documents folder is not ready. Select Sync now.");
        const problem = await ui.open(access.assertRead(f));
        if (problem) throw fail("Could not open the documents folder: " + problem);
        return true;
      }
      const f = w === "master" ? p.destination : reportOf(p.destination); if (!fs.existsSync(f)) throw fail(w === "master" ? "The combined workbook has not been made yet. Select Sync now." : "There is no error report yet. Select Sync now."); const problem = await ui.open(access.assertRead(f)); if (problem) throw fail("Excel could not open the file: " + problem); return true;
    },
    "sync.scan": async ({ id }) => W("scan", await loaded(id)),
    // Combine projects: the last combination, and what the combined workbook would hold now (nothing is written).
    "sync.combined": async ({ id }) => W("combined", await loaded(id)),
    "sync.combine.preview": async ({ id }) => W("outline", await loaded(id)),
    "sync.sheet.decide": async ({ id, file, sheet: s, kind }) => {
      const p = await loaded(id), f = V.absPath(file, "file"), sh = str(s, "sheet", 200), k = kind === null || kind === "" ? "" : V.oneOf(kind, "kind", [...p.sheets.map((x) => x.name), "mixed", "irrelevant", "review"]);
      const ref = path.basename(f) + "|" + sh; if (k) p.memory.sheets[ref] = k; else delete p.memory.sheets[ref]; const v = await save(p, p); await W("reimport", v, { file: f }).catch(() => {}); log("Sheet decision", f, "success", sh + " = " + (k || "automatic")); return true;
    },
    "sync.ai.status": async () => { const mind = ai(); return { installed: !!mind?.installed(), model: mind?.model?.name || "" }; },
    "sync.ai.suggest": async ({ id, file, sheet: sh, dest: d }) => {
      const p = await loaded(id), dn = dest(p, d), f = V.absPath(file, "file"), name = str(sh, "sheet", 200);
      const mind = ai(); if (!mind?.installed()) throw fail("The local AI is not installed. Open AI Legal Agent to download the shared model.", "AI_NOT_READY");
      if (aiJob) throw fail("An AI mapping review is already running.", "AI_BUSY");
      if (p.kind === "combine") throw fail("AI mapping is for projects with a destination schema.");
      const controller = (aiJob = new AbortController()), timer = setTimeout(() => controller.abort(), 120000);
      try {
        // Read the selected source through the existing worker. Only column metadata enters the model.
        const scan = await W("scan", p, { file: f }), found = scan.files.find(x => x.path === f)?.sheets.find(x => x.name === name);
        const mapping = found?.mapping.find(x => x.dest === dn)?.columns;
        if (!mapping) throw fail("Scan and classify this sheet before using AI mapping.");
        if (controller.signal.aborted) throw fail("AI mapping cancelled.", "CANCELLED");
        const suggestions = await require("./sync/ai-map.cjs").propose({ ai: mind, mapping, columns: p.sheets.find(x => x.name === dn).columns, memory: p.memory.mappings[dn] || {}, signal: controller.signal });
        return { suggestions, model: mind.model?.name || "Local AI" };
      } finally { clearTimeout(timer); if (aiJob === controller) aiJob = null; }
    },
    "sync.ai.quality": async ({ id }) => {
      const p = await loaded(id), mind = ai();
      if (!mind?.installed()) throw fail("Install the shared local AI model via AI Legal Agent first.", "AI_NOT_READY");
      if (p.kind === "combine") throw fail("Quality review requires a validated master project.");
      if (aiJob) throw fail("An AI review is already running.", "AI_BUSY");
      const owner = who().id, controller = (aiJob = new AbortController()), timer = setTimeout(() => controller.abort(), 120000);
      try {
        const dashboard = await W("dashboard", p);
        const result = await require("./sync/ai-quality.cjs").propose({ ai: mind, dashboard, signal: controller.signal });
        if (controller.signal.aborted || who()?.id !== owner) throw fail("AI quality review cancelled.", "CANCELLED");
        return { ...result, model: mind.model?.name || "Local AI", at: Date.now() };
      } finally { clearTimeout(timer); if (aiJob === controller) aiJob = null; }
    },
    "sync.ai.classify": async ({ id, file, sheet: sh }) => {
      const p = await loaded(id), f = V.absPath(file, "file"), name = str(sh, "sheet", 200);
      const mind = ai(); if (!mind?.installed()) throw fail("Install the shared local AI model via AI Legal Agent first.", "AI_NOT_READY");
      if (aiJob) throw fail("An AI review is already running.", "AI_BUSY");
      if (p.kind === "combine") throw fail("AI classification requires a destination schema.");
      const owner = who().id, controller = (aiJob = new AbortController()), timer = setTimeout(() => controller.abort(), 120000);
      try {
        const scan = await W("scan", p, { file: f }), source = scan.files.find(x => x.path === f), found = source?.sheets.find(x => x.name === name);
        if (!found) throw fail("The source sheet could not be read. Scan the project again.");
        if (source.decisionAmbiguous) return { suggestion: null, reason: "More than one source workbook has this name. Rename the workbooks or resolve the classification manually." };
        const result = await require("./sync/ai-sheet.cjs").propose({ ai: mind, sheet: found, destinations: p.sheets, signal: controller.signal });
        if (controller.signal.aborted || who()?.id !== owner) throw fail("AI classification cancelled.", "CANCELLED");
        if (!result.suggestion) return result;
        const token = crypto.randomUUID(), now = Date.now();
        for (const [k, v] of sheetProposals) if (v.expires <= now || sheetProposals.size >= 50) sheetProposals.delete(k);
        sheetProposals.set(token, { owner, project: id, updated: p.updated, file: f, sheet: name, kind: result.suggestion.kind, size: source.size, mtime: source.mtime, expires: now + 5 * 60000 });
        return { ...result, token, model: mind.model?.name || "Local AI" };
      } finally { clearTimeout(timer); if (aiJob === controller) aiJob = null; }
    },
    "sync.ai.classify.approve": async ({ id, token: key }) => {
      const p = await loaded(id), token = str(key, "AI suggestion", 80), proposal = sheetProposals.get(token);
      if (!proposal || proposal.owner !== who().id || proposal.project !== id || proposal.expires <= Date.now() || proposal.updated !== p.updated) throw fail("This AI suggestion is no longer current. Request a new suggestion.");
      const scan = await W("scan", p, { file: proposal.file }), source = scan.files.find(x => x.path === proposal.file), found = source?.sheets.find(x => x.name === proposal.sheet);
      if (!require("./sync/ai-sheet.cjs").canApprove({ proposal, project: p, owner: who()?.id, source, sheet: found }) || sheetProposals.get(token) !== proposal) throw fail("The source or its classification changed. Request a new suggestion.");
      const latest = await get(id);
      if (latest.updated !== p.updated || who()?.id !== proposal.owner || sheetProposals.get(token) !== proposal) throw fail("The project changed. Request a new suggestion.");
      sheetProposals.delete(token);
      const ref = path.basename(proposal.file) + "|" + proposal.sheet;
      p.memory.sheets[ref] = proposal.kind;
      const v = await save(p, p);
      await W("reimport", v, { file: proposal.file }).catch(() => {});
      log("AI sheet suggestion approved", proposal.file, "success", proposal.sheet + " = " + proposal.kind);
      return { kind: proposal.kind };
    },
    "sync.mapping.decide": async ({ id, dest: d, source, column: c }) => {
      const p = await loaded(id), dn = dest(p, d), src = str(source, "column", 200), col = c === null || c === undefined ? null : str(c, "column", 120); if (col !== null && !p.sheets.find((x) => x.name === dn).columns.some((x) => x.name === col)) throw fail("This column does not exist in " + dn + ".");
      (p.memory.mappings[dn] ||= {})[src] = col; const v = await save(p, p); await W("reimport", v, { dest: dn, source: src }).catch(() => {}); log("Column decision", "", "success", dn + ": " + src + " = " + (col ?? "not used")); return true;
    },
    "sync.preview": async (a) => { const p = await loaded(a.id); return W("preview", p, { dest: dest(p, a.dest), at: V.intRange(a.at || 0, "place", 0, 2e7), n: V.intRange(a.n || 100, "rows", 1, 500), filter: V.oneOf(a.filter || "all", "filter", ["all", "valid", "invalid", "duplicates"]), search: str(a.search, "search", 200) }); },
    "sync.run": async ({ id, full }) => {
      const p = await loaded(id);
      const job = jobs.add({ app: "sync", title: p.name + (full === true ? ": full check" : ": update"), owner: who().id, retryable: true, run: async (ctx) => {
        ctx.progress({ stage: "Reading the source workbooks" }); const r = await W("run", p, { full: full === true }), pub = r.published;
        log(full === true ? "Full sync" : "Sync", p.destination, "success", r.summary || r.files + " files, " + r.changed + " records changed");
        return { summary: r.summary || r.files + " workbooks read, " + r.changed + " master records changed" + (pub?.version ? ", version " + pub.version + " saved" : pub?.waiting ? ". " + pub.error : ""), outputs: pub?.file ? [pub.file] : [], notes: r.results.filter((x) => x.error).map((x) => path.basename(x.file) + ": " + x.error) };
      } });
      return { job };
    },
    "sync.publish": async ({ id, force }) => { const p = await loaded(id); const r = await W("publish", p, { force: force === true }); log("Publish master", p.destination, r.version ? "success" : "info", r.version ? "Version " + r.version : r.error || r.skipped);
      // A hand-edited master: the copy is already saved; the screen offers "Keep a copy and publish" (force).
      if (r.code === "MANUAL_EDIT") throw Object.assign(fail(r.error, "edited"), { manual: r.manual }); if (r.code === "LOCKED") throw fail(r.error, "LOCKED"); return r; },
    "sync.pause": async ({ id }) => W("pause", await loaded(id)),
    "sync.resume": async ({ id }) => W("resume", await loaded(id)),
    "sync.dashboard": async ({ id }) => W("dashboard", await loaded(id)),
    "sync.issues": async (a) => W("issues", await loaded(a.id), { kind: V.oneOf(a.kind, "list", ["invalid", "duplicates", "conflicts", "deletions", "review"]), at: V.intRange(a.at || 0, "place", 0, 2e7), n: V.intRange(a.n || 100, "rows", 1, 500) }),
    "sync.issue.decide": async (a) => {
      const p = await loaded(a.id), action = V.oneOf(a.action, "action", ["approve", "quarantine", "ignore", "keep", "remove", "pick"]), issue = str(a.issue, "issue", 40);
      if (action === "remove" && !(await ui.confirm({ message: "Remove these records from the master workbook?", detail: "The source file is gone. Its records leave the master at the next update. Earlier versions stay in the backups folder.", action: "Remove" }))) return false;
      await W("decide", p, { issue, action, pick: a.pick === undefined ? undefined : V.intRange(a.pick, "choice", 0, 1000) }); log("Sync decision: " + action, "", "success"); return true;
    },
    "sync.lineage": async (a) => { const p = await loaded(a.id); return W("lineage", p, { dest: dest(p, a.dest), key: str(a.key, "record", 64) }); },
    "sync.versions": async ({ id }) => W("versions", await loaded(id)),
    "sync.rollback": async ({ id, version }) => {
      const p = await loaded(id), v = V.intRange(version, "version", 1, 1e7); writable(path.dirname(p.destination), true);
      if (!(await ui.confirm({ message: `Put version ${v} of the master workbook back?`, detail: "The current file is kept in the backups folder first. The next update writes the current data again.", action: "Restore" }))) return false;
      const r = await W("rollback", p, { version: v }); log("Rollback master", r.file, "success", "Version " + v); return { file: r.file };
    },
    "sync.audit": async (a) => W("audit", await loaded(a.id), { at: V.intRange(a.at || 0, "place", 0, 2e7), n: V.intRange(a.n || 100, "rows", 1, 500) }),
    "sync.report": async ({ id, kind }) => {
      const p = await loaded(id), k = V.oneOf(kind, "report", ["issues", "quality", "lineage"]), target = reportDir(p);
      return temp(async (t) => { const to = path.join(t, "report.xlsx"); await W("report", p, { kind: k, to }); const out = await commit(target, clean(p.name, 80) + " " + k + " report " + new Date().toISOString().slice(0, 10), ".xlsx", to); access.grantFile(out); log("Sync report", out); return { file: out }; });
    },
    "sync.reveal": async ({ id, file }) => { const p = await loaded(id), f = V.absPath(file, "file"); const inside = (d) => d && require("./access.cjs").inside(d, f), ok = f === p.destination || p.sources.some((s) => inside(s.path)) || [p.backups, p.reports, p.destination && path.dirname(p.destination)].some(inside) || (await W("has", p, { file: f })); if (!ok) throw fail("This file is not part of the project."); ui.reveal(access.assertRead(fs.existsSync(f) ? f : path.dirname(f))); return true; },
  };
  return { ops: Object.fromEntries(Object.entries(ops).map(([k, f]) => [k, ["sync", f]])), start: () => wake(), listen: () => wake().catch(() => 0), reset() { aiJob?.abort(); aiJob = null; sheetProposals.clear(); asked.clear(); active.clear(); engine.stop(); }, engine };
}
module.exports = { createSync, TEMPLATES };
