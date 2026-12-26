"use strict";
// The DataLens process. It reads files, keeps the open tables in memory and calculates. It has no internet and writes only into the folder it is given.
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const { read, dna, fail } = require("./data-read.cjs"), E = require("./data-engine.cjs"), S = require("./data-steps.cjs"), A = require("./data-ask.cjs"), O = require("./data-out.cjs"), C = require("./data-columns.cjs"), M = require("./data-mean.cjs");
const open = new Map(), VIEWS = 3, KEEP = 5; let db, compared = null;
// Too large for the memory is an error with a clear text. Nothing of a table is ever written to the disk by the database.
async function base() { if (db) return db; const gb = os.totalmem() / 2 ** 30; return (db = await E.database({ memory: Math.round(Math.min(4096, Math.max(768, gb * 200))), threads: Math.max(1, Math.min(4, os.cpus().length - 1)) })); }
const brief = (t) => ({ id: t.id, sheet: t.sheet, hidden: t.hidden, title: t.title, header: t.header, range: t.range, rows: t.rows.length, names: t.names, blank: t.blank, totals: t.totals, repeated: t.repeated, notes: t.notes, formulas: t.formulas.map((i) => t.names[i]), print: t.print, keys: t.keys });
const file = (id) => { const f = open.get(id); if (!f) throw fail("This file is not open.", "NOT_OPEN"); open.delete(id); open.set(id, f); return f; };
/** The table after the cleaning steps, with the meanings that the employee chose. The last views stay in memory. */
async function view({ id, t, steps = [], opts = {} }) {
  const f = file(id), key = JSON.stringify([t, steps, opts]); let v = f.views.find((x) => x.key === key); if (v) { f.views = [v, ...f.views.filter((x) => x !== v)]; return v.table; }
  const src = f.dna.tables.find((x) => x.id === String(t)); if (!src) throw fail("This table does not exist in the file any more.", "INPUT");
  const learned = opts.learned || {}, first = steps.length ? src.names.map((n, i) => M.understand(n, src.rows.slice(0, 3000).map((r) => r[i]), { learned, fixed: opts.fixed?.[n] }).concept) : [], r = S.run({ ...src, concepts: first }, steps);
  const table = new E.Table(await base(), r.table, { ...opts, formats: steps.length ? {} : Object.fromEntries(Object.entries(src.formats).map(([c, x]) => [c - src.left, x])) }); await table.load(); table.notes = r.notes; table.source = src; table.label = path.basename(f.name);
  v = { key, table }; f.views.unshift(v); for (const o of f.views.splice(VIEWS)) await o.table.close(); return table;
}
async function values(t) { const out = {}; for (const c of await t.profile()) if (c.role === "category" && c.distinct <= 300 && !c.secret) out[c.name] = (await t.q(`select any_value(c${t.col(c.name).i}) from ${t.name} where c${t.col(c.name).i} is not null group by lower(c${t.col(c.name).i}) order by count(*) desc`)).map((x) => x[0]); return out; }
const cols = (t) => t.names.map((n, i) => ({ name: n, type: t.cols[i].role === "id" || t.cols[i].role === "serial" ? (t.rows.some((r) => typeof r[i] === "number") ? "" : "text") : t.cols[i].type === "date" ? "date" : "" }));
const OPS = {
  async open({ id, path: p, name, paste }) {
    if (open.has(id)) await OPS.close({ id }); while (open.size >= KEEP) await OPS.close({ id: open.keys().next().value });
    const sheets = paste !== undefined ? [{ name: "Pasted", rows: require("./data-read.cjs").split(paste, require("./data-read.cjs").best(paste)) }] : await read(p, await base()), d = dna(sheets); if (!d.tables.length) throw fail("No table with data was found in this file.");
    for (const s of sheets) s.rows = null; const st = p ? fs.statSync(p) : null; open.set(id, { name: name || path.basename(p || "Pasted data"), dna: d, views: [] }); return { tables: d.tables.map(brief), formulas: { total: d.formulas.total, found: d.formulas.found }, empty: d.empty, stamp: st ? [Math.round(st.mtimeMs), st.size] : null };
  },
  async close({ id }) { const f = open.get(id); open.delete(id); for (const v of f?.views || []) await v.table.close(); return true; },
  info: ({ id }) => { const f = file(id); return { tables: f.dna.tables.map(brief), formulas: { total: f.dna.formulas.total, found: f.dna.formulas.found }, empty: f.dna.empty }; },
  formulas: ({ id }) => file(id).dna.formulas,
  async overview(v) { const t = await view(v), profile = await t.profile(), p = await t.problems(); return { rows: t.rows.length, names: t.names, notes: t.notes, profile, problems: p.list, metrics: p.metrics, story: await t.story() }; },
  async rows(v) { return (await view(v)).page(v.sel || {}, v.at, v.n); },
  async column(v) { return (await view(v)).column(v.col); },
  async columns(v) { return C.columns(await view(v)); },
  async columnsFile({ to, ...v }) { await O.excel(to, C.sheets(await C.columns(await view(v)))); return true; },
  async gaps(v) { return (await view(v)).gaps(v.by); },
  async duplicates(v) { return (await view(v)).duplicates(v); },
  async chart(v) { return (await view(v)).chart(v.spec); },
  async suggest(v) { return (await view(v)).suggest(); },
  async question(v) { const t = await view(v), profile = await t.profile(), val = await values(t); return { plan: A.plan(v.question, profile, val), request: A.request(v.question, profile, val) }; },
  async planned(v) { return A.fromAi(v.answer, await (await view(v)).profile(), v.question); },
  /** Runs a plan. Every number comes from the table. */
  async answer(v) {
    const t = await view(v), p = v.plan, out = { plan: p, words: A.words(p), total: t.rows.length };
    if (p.kind === "duplicates") { const d = await t.duplicates({ cols: p.cols }); return { ...out, value: d.extra, note: d.groups + " groups", sel: { set: "dup:all" } }; }
    if (p.kind === "missing") { const r = (await t.profile()).filter((c) => c.missing).sort((a, b) => b.missing - a.missing).slice(0, 15); return { ...out, spec: { type: "bar", by: "Column", title: out.words }, data: { rows: r.map((c) => [c.name, c.missing, false]), groups: r.length, other: null }, still: true }; }
    if (p.kind === "rows") { const l = await t.page({ filters: p.filters }, 0, 1); return { ...out, value: l.total, sel: { filters: p.filters }, list: true }; }
    if (p.kind === "value") { const r = await t.chart({ type: "number", ...p }); return { ...out, value: r.value, sel: { filters: p.filters || [] } }; }
    const spec = { type: p.type, by: p.by, split: p.split, how: p.how, of: p.of, grain: p.grain, top: p.top, up: p.up, filters: p.filters, title: out.words }; return { ...out, spec, data: await t.chart(spec) };
  },
  async pairs({ a, b }) { const x = await view(a), y = await view(b), l = E.match(x, y), k = E.bestKey(x, y, l); return { pairs: l, key: k && { a: k.a, b: k.b, hit: k.hit }, a: x.names, b: y.names, rows: [x.rows.length, y.rows.length] }; },
  async compare({ a, b, how }) { const x = await view(a), y = await view(b), r = E.compare(x, y, how); compared = { x, y, r, id: Math.random().toString(36).slice(2) }; return { id: compared.id, same: r.same, changed: r.changed.length, onlyA: r.onlyA.length, onlyB: r.onlyB.length, repeated: r.repeated.length, nokey: r.nokey, by: r.by, near: r.hint.size, newCols: r.newCols, goneCols: r.goneCols, fields: r.fields.length }; },
  difference({ id, what, at = 0, n = 100, col }) {
    if (!compared || compared.id !== id) throw fail("This comparison is no longer open. Compare again.", "GONE"); const { x, y, r } = compared, L = r.label, cells = (t, i) => t.rows[i].map((v) => (v === null ? null : M.show(v)));
    if (what === "changed") { const l = col ? r.changed.filter((c) => c.d.some((d) => d.col === col)) : r.changed; return { total: l.length, rows: l.slice(at, at + n).map((c) => ({ key: L(x, c.i, 0), a: x.index[c.i], b: y.index[c.j], d: c.d })) }; }
    if (what === "repeated") return { total: r.repeated.length, rows: r.repeated.slice(at, at + n).map((q) => ({ ...q, a: q.a.slice(0, 20), b: q.b.slice(0, 20) })) };
    const A1 = what === "onlyA", t = A1 ? x : y, l = A1 ? r.onlyA : r.onlyB; return { total: l.length, names: t.names, rows: l.slice(at, at + n).map((i) => ({ row: t.index[i], v: cells(t, i), near: A1 && r.hint.has(i) ? { key: L(y, r.hint.get(i), 1), row: y.index[r.hint.get(i)] } : null })) };
  },
  async compareFile({ id, to, names }) {
    if (!compared || compared.id !== id) throw fail("This comparison is no longer open. Compare again.", "GONE"); const { x, y, r } = compared, c = (l) => l.map((name) => ({ name, type: "" }));
    await O.excel(to, [{ name: "Summary", columns: c(["What", "Records"]), rows: [["First file", names[0]], ["Second file", names[1]], ["Same in both", r.same], ["Changed", r.changed.length], ["Only in the first file", r.onlyA.length], ["Only in the second file", r.onlyB.length], ["Keys that repeat", r.repeated.length], ...r.by.map(([n, k]) => ["Changes in " + n, k])] },
      { name: "Changed", columns: c(["Key", "Row in first file", "Row in second file", "Column", "First file", "Second file"]), rows: r.changed.flatMap((q) => q.d.map((d) => [r.label(x, q.i, 0), x.index[q.i], y.index[q.j], d.col, d.from, d.to])) },
      { name: "Only in first file", columns: [{ name: "Row" }, ...cols(x), { name: "Similar key in second file" }], rows: r.onlyA.map((i) => [x.index[i], ...x.rows[i], r.hint.has(i) ? r.label(y, r.hint.get(i), 1) : null]) }, { name: "Only in second file", columns: [{ name: "Row" }, ...cols(y)], rows: r.onlyB.map((i) => [y.index[i], ...y.rows[i]]) },
      { name: "Keys that repeat", columns: c(["Key", "Rows in first file", "Rows in second file"]), rows: r.repeated.map((q) => [q.key, q.a.join(", "), q.b.join(", ")]) }]); return true;
  },
  async merge({ items, how, to }) { const l = []; for (const i of items) l.push(await view(i)); const m = E.merge(l, how); if (to) await O.excel(to, [{ name: "Merged", columns: m.names.map((name, i) => ({ name, type: m.rows.some((r) => r[i] instanceof Date) ? "date" : "" })), rows: m.rows }]); return { rows: m.rows.length, names: m.names, hit: m.hit, missed: m.missed, twice: m.twice, parts: m.parts, sample: m.rows.slice(0, 5).map((r) => r.map((v) => (v === null ? null : M.show(v)))) }; },
  async export({ to, format, sel, about = true, ...v }) {
    const t = await view(v); let list = null; if (sel) list = await t.pick(sel); const rows = list ? Array.from(list, (i) => t.rows[i]) : t.rows; if (format === "csv") await O.csv(to, { names: t.names, rows }); else if (format === "json") await O.json(to, { names: t.names, rows });
    else { const sheets = [{ name: list ? "Records" : t.source.sheet || "Data", columns: [...cols(t), ...(list && !t.made ? [{ name: "Row in the file" }] : [])], rows: list && !t.made ? rows.map((r, i) => [...r, t.index[list[i]]]) : rows }]; if (about) { if (t.notes.length) sheets.push({ name: "Steps", columns: ["Step", "Changed", "Rows after the step"].map((name) => ({ name })), rows: t.notes.map((n) => [n.title, n.error || n.changed, n.rows ?? null]) }); const p = await t.problems(); if (!list && p.list.length) sheets.push({ name: "Open problems", columns: ["Column", "Problem", "Rows", "First rows in the file"].map((name) => ({ name })), rows: p.list.map((q) => [q.col || "All", q.title, q.count, Array.from((t.sets.get(q.set) || []).slice(0, 25), (i) => t.index[i]).join(", ")]) }); } await O.excel(to, sheets); }
    return { rows: rows.length, notes: t.notes };
  },
  async report({ to, format, title, at, charts, ...v }) {
    const t = await view(v), p = await t.problems(), out = []; for (const spec of charts) { try { out.push({ spec, data: await t.chart(spec) }); } catch (e) { out.push({ spec, error: e.message }); } }
    if (format === "xlsx") { const table = (c) => (c.error ? [[c.error]] : c.spec.type === "number" ? [[c.data.value]] : c.spec.type === "histogram" ? c.data.rows : c.data.x ? c.data.x.map((x, i) => [x, ...c.data.series.map((s) => s.values[i]), c.data.totals[i]]) : [...c.data.rows.map((r) => r.slice(0, 2)), ...(c.data.other ? [[c.data.other[0] + " more groups", c.data.other[1]]] : [])]); await O.excel(to, [{ name: "Summary", columns: [{ name: "Measure" }, { name: "Value" }, { name: "How it is calculated" }], rows: [...out.filter((c) => c.spec.type === "number").map((c) => [c.spec.title, c.data?.value ?? c.error, null]), ...p.metrics.map((m) => [m.title + ", %", m.value, m.how]), ...(await t.story()).map((s) => ["What stands out", null, s.text])] }, ...out.filter((c) => c.spec.type !== "number").map((c) => ({ name: c.spec.title, columns: (c.error ? ["Problem"] : c.spec.type === "histogram" ? ["From", "To", "Records"] : c.data.x ? [c.spec.by, ...c.data.series.map((s) => s.name), "All"] : [c.spec.by, "Value"]).map((name) => ({ name })), rows: table(c) }))]); return true; }
    fs.writeFileSync(to, O.report({ title, file: t.label, sheet: t.source.sheet, rows: t.rows.length, story: await t.story(), metrics: p.metrics, problems: p.list, charts: out, at })); return true;
  },
};
process.on("message", async (m) => { try { process.send({ call: m.call, result: await OPS[m.op](m.args || {}) }); } catch (e) { process.send({ call: m.call, error: e.code && e.message && !/^ERR_|^E[A-Z]+$/.test(e.code) ? e.message : "The calculation failed. " + String(e.message).split("\n")[0].slice(0, 160), code: e.code || "ENGINE" }); } });
process.on("disconnect", () => process.exit());
