"use strict";
// Master Sync Studio through the workspace service, with the sync engine in its real process. Synthetic data only.
const { test, after } = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), os = require("node:os"), E = require("exceljs");
const F = require("./fixtures.cjs"), { createService } = require("../../electron/workspace/service.cjs");
const open = []; after(() => open.forEach((s) => s.reset()));
const temp = (n) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lotlens-" + n + "-")));
function make(role = "HO") {
  const nas = temp("nas"), ws = path.join(nas, "WILP USER 9", "DMCFS DataHub"), dir = temp("ud"); fs.mkdirSync(ws, { recursive: true }); fs.mkdirSync(path.join(nas, "WILP USER 1"), { recursive: true });
  fs.writeFileSync(path.join(dir, "config.bin"), JSON.stringify({ nasRoot: nas, workspace: ws, restricted: ["WILP USER 1"] }));
  const user = { id: "E1", role, name: "Test Employee", device: "PC-1" }, asked = [], picks = [], events = [], revealed = []; let yes = true;
  const s = createService({ dir, identity: async () => user, emit: (t, d) => events.push([t, d]), ui: { pick: async () => picks.shift() || [], confirm: async (x) => (asked.push(x), yes), reveal: (p) => revealed.push(p), open: async () => "", syncSettle: 30 } }); open.push(s);
  const wait = async (type, ok = () => true) => { for (let i = 0; i < 1200; i++) { const e = events.find((x) => x[0] === type && ok(x[1])); if (e) return events.splice(events.indexOf(e), 1)[0][1]; await new Promise((r) => setTimeout(r, 50)); } throw Error("no " + type); };
  return { s, nas, ws, dir, user, asked, picks, events, revealed, wait, say: (v) => (yes = v), c: (op, a) => s.call(op, a) };
}
const AADHAAR = /\b[2-9]\d{11}\b|\b[2-9]\d{3} \d{4} \d{4}\b/;
test("permissions: Master Sync Studio needs the sync permission, and HO has it by default", async () => {
  const x = make("HO"); const b = await x.c("bootstrap"); assert.equal(b.permissions.sync, true); assert.ok((await x.c("sync.state")).templates.length);
  x.user.role = "NOBODY"; for (const op of ["sync.state", "sync.project.create", "sync.run", "sync.publish", "sync.preview", "sync.rollback"]) await assert.rejects(x.c(op, { id: "x" }), { code: "PERMISSION_REQUIRED" }, op);
});
test("the whole flow: create in the workspace, scan, run, preview masked, decide, publish, versions, rollback, report, remove", { timeout: 240000 }, async () => {
  const x = make(), made = await x.c("sync.project.create", { name: "Batch 2026", template: "sd-asd" }), p = made.project, base = path.join(x.ws, "Excel Sync", "Batch 2026");
  assert.equal(made.note, ""); assert.equal(p.destination, path.join(base, "Combined_Master.xlsx")); assert.equal(p.sources[0].path, path.join(base, "Sources")); for (const f of ["Sources", "Backups", "Reports"]) assert.ok(fs.existsSync(path.join(base, f)), f);
  const set = F.makeSet(p.sources[0].path, 3, 12);
  // Paths are checked: a restricted folder is refused, a picked folder is allowed.
  await assert.rejects(x.c("sync.project.save", { project: { ...p, sources: [{ path: path.join(x.nas, "WILP USER 1") }] } }), { code: "RESTRICTED" });
  const extra = temp("pick"); await assert.rejects(x.c("sync.project.save", { project: { ...p, sources: [...p.sources, { path: extra }] } }), { code: "NOT_AUTHORISED" }); x.picks.push([extra]); assert.deepEqual(await x.c("sync.pick", { kind: "folder" }), [extra]);
  await assert.rejects(x.c("sync.project.save", { project: { ...p, sheets: [{ ...p.sheets[0], key: ["Student Name"] }] } }), { code: "KEY" });
  const tpl = path.join(base, "Sources", "..", "template.xlsx"), twb = new E.Workbook(), tws = twb.addWorksheet("SD"); tws.addRow(["Maxess Code", "Student Name", "Aadhaar Number", "Date of Birth"]); tws.getColumn(1).width = 22; await twb.xlsx.writeFile(tpl);
  const imp = await x.c("sync.schema.import", { id: p.id, file: path.resolve(tpl) }); assert.equal(imp.sheets.find((s) => s.name === "SD").columns[0].width, 22);
  const saved = await x.c("sync.project.save", { project: { ...p, active: true, schedule: { mode: "manual", minutes: 15, poll: 30 } } }); assert.equal(saved.active, true);
  const scan = await x.c("sync.scan", { id: p.id }); assert.equal(scan.files.length, 3); assert.ok(scan.files.every((f) => f.sheets.length)); assert.ok(scan.files.flatMap((f) => f.sheets).some((s) => s.kind === "mixed"));
  const { job } = await x.c("sync.run", { id: p.id }); assert.ok(job.id); const done = await x.wait("finished", (j) => j.id === job.id); assert.equal(done.status, "done", done.error); assert.ok(fs.existsSync(p.destination));
  assert.ok(x.events.some(([t, e]) => t === "sync" && e.id === p.id && e.type === "published"));
  const st = await x.c("sync.state"); assert.ok(st.projects[0].counts.SD > 0); for (const k of ["review", "invalid", "conflicts"]) assert.equal(typeof st.projects[0].counts[k], "number");
  const pv = await x.c("sync.preview", { id: p.id, dest: "SD", filter: "all", n: 200 }); assert.ok(pv.total > 10); assert.ok(!AADHAAR.test(JSON.stringify(pv)), "Aadhaar must be masked"); assert.match(JSON.stringify(pv.rows), /XXXX XXXX \d{4}/); assert.ok(Array.isArray(pv.rows[0].v) && pv.rows[0].row && pv.rows[0].key);
  const inv = await x.c("sync.preview", { id: p.id, dest: "SD", filter: "invalid" }); assert.ok(inv.total >= 5); assert.ok(inv.issues.length);
  const dash = await x.c("sync.dashboard", { id: p.id }); assert.equal(dash.workbooks, 3); assert.ok(dash.invalid >= 5); assert.ok(dash.quality.some((q) => q.sheet === "SD")); assert.ok(dash.byCompany.length); assert.ok(dash.dests.SD > 0);
  const issues = await x.c("sync.issues", { id: p.id, kind: "invalid" }); assert.ok(issues.total >= 5); assert.ok(!AADHAAR.test(JSON.stringify(issues)));
  for (const k of ["duplicates", "conflicts", "deletions", "review"]) assert.ok(typeof (await x.c("sync.issues", { id: p.id, kind: k })).total === "number", k);
  const conflict = (await x.c("sync.issues", { id: p.id, kind: "conflicts" })).rows[0]; assert.ok(conflict, "makeSet repeats a student with another mobile"); assert.equal(conflict.options.length, 2);
  const before = (await x.c("sync.versions", { id: p.id })).length;
  await x.c("sync.issue.decide", { id: p.id, issue: conflict.id, action: "pick", pick: conflict.options[0].id }); assert.equal((await x.c("sync.issues", { id: p.id, kind: "conflicts" })).total, 0);
  const lin = await x.c("sync.lineage", { id: p.id, dest: "SD", key: pv.rows[0].key }); assert.ok(lin.length >= 1); assert.ok(!AADHAAR.test(JSON.stringify(lin)));
  const row = inv.rows.find((r) => r.key); const approve = issues.rows.find((i) => i.file === row.file && i.row === row.row);
  if (approve) { await x.c("sync.issue.decide", { id: p.id, issue: approve.id, action: "approve" }); assert.ok((await x.c("sync.preview", { id: p.id, dest: "SD", filter: "invalid" })).total < inv.total); }
  await x.c("sync.sheet.decide", { id: p.id, file: set.files[0].file, sheet: "Summary", kind: "irrelevant" }); assert.equal((await x.c("sync.project.get", { id: p.id })).project.memory.sheets["Company_1.xlsx|Summary"], "irrelevant");
  await x.c("sync.mapping.decide", { id: p.id, dest: "SD", source: "Father Name", column: null }); await assert.rejects(x.c("sync.mapping.decide", { id: p.id, dest: "SD", source: "X", column: "Nope" }), /does not exist/);
  const pub = await x.c("sync.publish", { id: p.id, force: true }); assert.ok(pub.version > 1);
  const wb = new E.Workbook(); await wb.xlsx.readFile(p.destination); wb.getWorksheet("SD").getCell("B2").value = "Hand edit"; await wb.xlsx.writeFile(p.destination);
  await assert.rejects(x.c("sync.publish", { id: p.id }), { code: "edited" }); assert.ok((await x.c("sync.publish", { id: p.id, force: true })).version > pub.version);
  const versions = await x.c("sync.versions", { id: p.id }); assert.ok(versions.length > before); assert.ok(versions.every((v) => v.exists));
  x.say(false); assert.equal(await x.c("sync.rollback", { id: p.id, version: 1 }), false); x.say(true);
  const rb = await x.c("sync.rollback", { id: p.id, version: 1 }); assert.equal(rb.file, p.destination); assert.equal((await x.c("sync.versions", { id: p.id })).length, versions.length + 1);
  assert.ok(fs.readdirSync(path.join(base, "Backups")).some((n) => /before rollback/.test(n)));
  await x.c("sync.pause", { id: p.id }); assert.equal((await x.c("sync.project.get", { id: p.id })).status.status, "paused"); await x.c("sync.resume", { id: p.id });
  for (const kind of ["issues", "quality", "lineage"]) { const r = await x.c("sync.report", { id: p.id, kind }); assert.ok(r.file.startsWith(path.join(base, "Reports")), r.file); assert.notEqual(r.file, p.destination); }
  const rep = await new E.Workbook().xlsx.readFile((await x.c("sync.report", { id: p.id, kind: "issues" })).file); assert.ok(!AADHAAR.test(JSON.stringify(rep.getWorksheet("Issues").getSheetValues())));
  const au = await x.c("sync.audit", { id: p.id }); assert.ok(au.rows.some((r) => /Published version/.test(r.action))); assert.ok(!AADHAAR.test(JSON.stringify(au)));
  await x.c("sync.reveal", { id: p.id, file: set.files[0].file }); await x.c("sync.reveal", { id: p.id, file: p.sources[0].path }); await x.c("sync.reveal", { id: p.id, file: p.destination }); assert.equal(x.revealed.length, 3); await assert.rejects(x.c("sync.reveal", { id: p.id, file: path.join(x.nas, "other.xlsx") }), /not part of the project/);
  x.say(false); assert.equal(await x.c("sync.project.remove", { id: p.id }), false); x.say(true); assert.equal(await x.c("sync.project.remove", { id: p.id }), true);
  assert.equal((await x.c("sync.state")).projects.length, 0); assert.ok(fs.existsSync(p.destination), "the master workbook stays");
});
test("without a reachable workspace a new project falls back with a note", async () => {
  const x = make(), docs = temp("docs"); fs.rmSync(x.ws, { recursive: true, force: true }); fs.writeFileSync(path.join(x.dir, "config.bin"), JSON.stringify({ nasRoot: x.nas, workspace: "", localRoots: [docs] }));
  const s = createService({ dir: x.dir, identity: async () => x.user, ui: { documents: docs, pick: async () => [], confirm: async () => true, reveal() {} } }); open.push(s);
  const { project: p, note } = await s.call("sync.project.create", { name: "Local", template: "blank" }); assert.match(note, /output folder/); assert.ok(p.destination.startsWith(docs));
});
