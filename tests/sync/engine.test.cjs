"use strict";
// Master Sync Studio engine: store, watcher, pipeline and publisher in one process. Synthetic workbooks only.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), fsp = require("node:fs/promises"), path = require("node:path"), os = require("node:os"), X = require("xlsx"), E = require("exceljs");
const F = require("./fixtures.cjs"), T = require("../../electron/workspace/sync/template.cjs"), { openStore } = require("../../electron/workspace/sync/store.cjs"), { createPipeline } = require("../../electron/workspace/sync/pipeline.cjs"), P = require("../../electron/workspace/sync/publish.cjs"), W = require("../../electron/workspace/sync/watch.cjs");
const open = []; test.after(async () => { for (const s of open) await s.close().catch(() => {}); });
async function setup({ count = 3, rows = 12, io, project = {} } = {}) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lotlens-sync-"))), src = path.join(d, "src"), out = path.join(d, "out"); fs.mkdirSync(out, { recursive: true });
  const set = F.makeSet(src, count, rows), p = Object.assign(T.sdAsd("Test"), { sources: [{ path: src, recursive: true }], destination: path.join(out, "Combined_Master.xlsx") }, project), events = [];
  const db = path.join(d, "db", "sync.duckdb"), make = async () => { const store = await openStore(db); open.push(store); return createPipeline({ project: p, store, settle: 30, io, emit: (type, text, x) => events.push({ type, text, ...x }) }); };
  return { d, src, out, p, set, db, events, pipe: await make(), make };
}
async function book(file) { const wb = new E.Workbook(); await wb.xlsx.readFile(file); return wb; }
const codes = (ws) => { const out = []; ws.eachRow((r, i) => { if (i > 1) out.push(String(r.getCell(1).value)); }); return out; };
const touch = (f, edit) => { const wb = X.readFile(f, { cellNF: true, cellDates: false }); edit(wb); X.writeFile(wb, f); const t = new Date(Date.now() + 2000); fs.utimesSync(f, t, t); };
test("three company workbooks become one master with exactly SD and ASD", async () => {
  const x = await setup(), r = await x.pipe.look(); assert.equal(r.files, 3); assert.equal(r.published.version, 1);
  const wb = await book(x.p.destination); assert.deepEqual(wb.worksheets.map((w) => w.name), ["SD", "ASD"]);
  const dest = new Map(x.set.students.map((s) => [s.code, s])), sd = codes(wb.getWorksheet("SD")), asd = codes(wb.getWorksheet("ASD"));
  assert.ok(sd.length > 10 && asd.length > 10);
  for (const c of sd) assert.equal(dest.get(c).dest, "SD", c + " is an ASD student in SD"); for (const c of asd) assert.equal(dest.get(c).dest, "ASD", c + " is an SD student in ASD");
  const bad = x.set.students.filter((s) => s.aadhaarBad && !s.aadhaarOk).map((s) => s.code); assert.ok(bad.length >= 5); for (const c of bad) assert.ok(!sd.includes(c) && !asd.includes(c), c + " has an invalid Aadhaar but was published");
  const q = await x.pipe.store.all(`select count(*) n from raw where not ok`); assert.ok(q[0].n >= bad.length);
  const ws = wb.getWorksheet("SD"), head = ws.getRow(1).values, ai = head.indexOf("Aadhaar Number"), di = head.indexOf("Date of Birth"); let row = ws.getRow(2); for (let i = 2; row.getCell(ai).value === 0; i++) row = ws.getRow(i + 1); // Aadhaar 0 is allowed in this project.
  assert.equal(typeof row.getCell(ai).value, "number"); assert.equal(row.getCell(ai).numFmt, "0"); assert.equal(String(row.getCell(ai).value).length, 12);
  assert.ok(row.getCell(di).value instanceof Date); assert.equal(row.getCell(di).numFmt, "dd/mm/yyyy"); assert.equal(ws.views[0].state, "frozen"); assert.ok(ws.autoFilter);
  const s = dest.get(String(row.getCell(1).value)), d = row.getCell(di).value; assert.deepEqual([d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()], s.dob);
  const again = await x.pipe.look(); assert.equal(again.files, 0); assert.equal(again.published, null);
});
test("a changed source changes only its records and makes a new version", async () => {
  const x = await setup(), r1 = await x.pipe.look(), t = Date.now(), f = x.set.files[0].file;
  touch(f, (wb) => { const ws = wb.Sheets.SD; ws.B10 = { t: "s", v: "Changed Name" }; });
  const r2 = await x.pipe.look(); assert.equal(r2.files, 1); assert.equal(r2.changed, 1); assert.equal(r2.published.version, r1.published.version + 1);
  assert.equal((await x.pipe.store.one("select count(*) n from master where updated > $1", [t])).n, 1);
  assert.ok(fs.readdirSync(path.join(x.out, "Combined_Master Backups")).filter((n) => / v\d+ /.test(n)).length >= 2);
});
test("a deleted source waits for review and the master stays", async () => {
  const x = await setup(), r1 = await x.pipe.look(), before = (await x.pipe.store.one("select count(*) n from master")).n, hash = await P.sha256(x.p.destination);
  fs.rmSync(x.set.files[0].file); const r2 = await x.pipe.look(); assert.equal(r2.removed, 1);
  assert.equal((await x.pipe.store.one("select count(*) n from deletions where decision is null")).n, 1); assert.equal((await x.pipe.store.one("select count(*) n from master")).n, before);
  assert.equal((await x.pipe.store.one("select status from files where path = $1", [x.set.files[0].file])).status, "missing"); assert.equal(await P.sha256(x.p.destination), hash); assert.equal(r2.published, null); assert.equal(r1.published.version, 1);
});
test("an unreachable source folder is offline, never deleted", async () => {
  const x = await setup(), before = (await x.pipe.look(), (await x.pipe.store.one("select count(*) n from master")).n), away = x.src + "-away";
  fs.renameSync(x.src, away); const r = await x.pipe.look(); assert.equal(r.removed, 0); assert.equal(r.offline, 3); assert.equal(r.roots[0].online, false);
  assert.equal((await x.pipe.store.one("select count(*) n from deletions")).n, 0); assert.equal((await x.pipe.store.one("select count(*) n from master")).n, before); assert.equal((await x.pipe.store.one("select count(*) n from files where status = 'offline'")).n, 3);
  fs.renameSync(away, x.src); const back = await x.pipe.look(); assert.equal(back.files, 0); assert.equal((await x.pipe.store.one("select count(*) n from files where status = 'ok'")).n, 3);
});
test("a locked destination is queued and retried; the last good file stays", async () => {
  const io = { rename: async () => { throw Object.assign(Error("busy"), { code: "EBUSY" }); } }, x = await setup({ io }), r = await x.pipe.look();
  assert.equal(r.published.code, "LOCKED"); assert.ok(!fs.existsSync(x.p.destination)); assert.ok(x.events.some((e) => e.type === "waiting"));
  assert.equal((await x.pipe.store.one("select count(*) n from jobs where kind = 'publish'")).n, 1); assert.ok(!fs.readdirSync(x.out).some((n) => n.endsWith(".tmp")));
  io.rename = fsp.rename; const again = await x.pipe.look(); assert.equal(again.published.version, 1); assert.ok(fs.existsSync(x.p.destination)); assert.equal((await x.pipe.store.one("select count(*) n from jobs")).n, 0);
});
test("a hand-edited master is kept and the update waits for a decision", async () => {
  const x = await setup(); await x.pipe.look(); const wb = await book(x.p.destination); wb.getWorksheet("SD").getCell("B2").value = "Edited by hand"; await wb.xlsx.writeFile(x.p.destination); const edited = await P.sha256(x.p.destination);
  touch(x.set.files[0].file, (w) => { w.Sheets.SD.B10 = { t: "s", v: "Another Name" }; });
  const r = await x.pipe.look(); assert.equal(r.published.code, "MANUAL_EDIT"); assert.ok(fs.existsSync(r.published.manual)); assert.match(path.basename(r.published.manual), /manual edit/); assert.equal(await P.sha256(x.p.destination), edited);
  assert.equal((await x.pipe.store.one("select count(*) n from issues where rule = 'manual-edit'")).n, 1); assert.equal(await P.sha256(r.published.manual), edited);
  const f = await x.pipe.publish({ force: true }); assert.equal(f.version, 2); assert.ok(fs.existsSync(r.published.manual)); assert.notEqual(await P.sha256(x.p.destination), edited);
});
test("work queued before a crash is finished after a restart", async () => {
  const x = await setup(); await x.pipe.look(); const f = x.set.files[0].file; await x.pipe.store.close();
  touch(f, (wb) => { const n = wb.SheetNames[0]; wb.Sheets[n].B10 = { t: "s", v: "Crash Name" }; });
  // The crash happened after the new fingerprint was noted but before the import committed: only the job knows.
  const s = await openStore(x.db), fp = await W.fingerprint(f); await s.write(async (t) => { await t.run("update files set size = $2, mtime = $3, print = $4 where path = $1", [f, fp.size, fp.mtime, fp.print]); await t.run("insert into jobs values ('j1', 'import', $1, 'pending', 0, null)", [f]); }); await s.close();
  const pipe = await x.make(), r = await pipe.look(); assert.equal(r.files, 1); assert.ok(r.changed >= 1); assert.equal(r.published.version, 2); assert.equal((await pipe.store.one("select count(*) n from jobs")).n, 0);
  assert.ok((await pipe.store.all("select vals from master")).some((m) => m.vals.includes("Crash Name")));
});
test("Excel temporary files, the master and its backups are never read as sources", async () => {
  const x = await setup({ count: 1, project: {} }); x.p.destination = path.join(x.src, "Combined_Master.xlsx");
  fs.copyFileSync(x.set.files[0].file, path.join(x.src, "~$Company_1.xlsx")); fs.writeFileSync(path.join(x.src, "half.xlsx.tmp"), "x");
  await x.pipe.look(); await x.pipe.look(); const l = (await x.pipe.store.all("select name from files")).map((f) => f.name); assert.deepEqual(l, ["Company_1.xlsx"]);
  assert.ok(fs.existsSync(x.p.destination) && fs.existsSync(path.join(x.src, "Combined_Master Backups")));
});
test("a file that is still being written is read only when it is stable", async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "lotlens-sync-w-")), f = path.join(d, "a.xlsx"); fs.writeFileSync(f, "1");
  const grow = setInterval(() => fs.appendFileSync(f, "x"), 5); const r = await W.scan({ sources: [{ path: d }] }, new Map(), { settle: 60 }); clearInterval(grow);
  assert.deepEqual(r.waiting, [f]); assert.equal(r.changed.length, 0); const s = await W.scan({ sources: [{ path: d }] }, new Map(), { settle: 30 }); assert.equal(s.changed.length, 1);
});
test("Excel's row limit is a clear error", async () => {
  await assert.rejects(P.publish({ destination: path.join(os.tmpdir(), "never.xlsx"), sheets: [{ name: "SD", columns: [], rows: { length: P.LIMIT } }] }), { code: "TOO_MANY_ROWS", message: /Excel allows at most 10,48,575 rows/ });
});

test("Aadhaar numbers are encrypted in the project database and published in full", async () => {
  const S = require("../../electron/workspace/sync/secret.cjs"), x = await setup(); S.use(x.p.id, require("node:crypto").randomBytes(32).toString("hex"));
  try {
    await x.pipe.look(); const ws = (await book(x.p.destination)).getWorksheet("SD"), ai = ws.getRow(1).values.indexOf("Aadhaar Number"), real = [];
    ws.eachRow((r, i) => { const v = r.getCell(ai).value; if (i > 1 && typeof v === "number" && String(v).length === 12) real.push(String(v)); });
    assert.ok(real.length >= 5, "the master must hold the real numbers");
    const stored = (await x.pipe.store.all("select vals from master union all select vals from raw union all select diffs from conflicts")).map((r) => r.vals ?? r.diffs).join("\n");
    for (const a of real) assert.ok(!stored.includes(a), "Aadhaar " + a.slice(-4) + " is readable in the database");
    await x.pipe.store.close(); const disk = Buffer.concat([x.db, x.db + ".wal"].filter((p) => fs.existsSync(p)).map((p) => fs.readFileSync(p)));
    for (const a of real) assert.ok(!disk.includes(a), "Aadhaar " + a.slice(-4) + " is readable in the database file");
  } finally { S.use(x.p.id, ""); }
});
