"use strict";
// Template projects through the workspace service, with the sync engine in its real process: the steps of an employee.
const { test, after } = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), os = require("node:os"), E = require("exceljs");
const { createService } = require("../../electron/workspace/service.cjs");
const open = []; after(() => open.forEach((s) => s.reset()));
const temp = (n) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lotlens-" + n + "-"))), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function make() {
  const nas = temp("nas"), ws = path.join(nas, "WILP USER 9", "DMCFS DataHub"), dir = temp("ud"); fs.mkdirSync(ws, { recursive: true }); fs.mkdirSync(path.join(nas, "WILP USER 1"), { recursive: true }); fs.writeFileSync(path.join(dir, "config.bin"), JSON.stringify({ nasRoot: nas, workspace: ws, restricted: ["WILP USER 1"] }));
  const user = { id: "E1", role: "HO", name: "Test Employee", device: "PC-1" }, picks = [], events = [], opened = [], s = createService({ dir, identity: async () => user, emit: (t, d) => events.push([t, d]), ui: { pick: async () => picks.shift() || [], confirm: async () => true, reveal: () => {}, open: async (p) => (opened.push(p), ""), syncSettle: 30 } }); open.push(s);
  return { s, nas, user, picks, events, opened, c: (op, a) => s.call(op, a) };
}
async function book(file, sheets) { const wb = new E.Workbook(); for (const [n, rows] of Object.entries(sheets)) { const ws = wb.addWorksheet(n); rows.forEach((r) => ws.addRow(r)); } await wb.xlsx.writeFile(file); }
const until = async (f, what) => { for (let i = 0; i < 400; i++) { const v = await f(); if (v) return v; await sleep(75); } throw Error("timed out: " + what); };
const HEAD = ["Enrollment Number", "Student Name", "Aadhaar Number", "Joining Date", "Qx Field"], SRC = ["Enrolment No", "Name", "Aadhar No", "Date of Joining", "Other"];
test("set up once, start, and new workbooks arrive by themselves", { timeout: 120000 }, async () => {
  const x = make(), { project: p } = await x.c("sync.project.create", { name: "Easy", template: "template" }); assert.equal(p.kind, "template"); assert.equal(p.active, false); assert.equal(p.destination, "", "no folders are made before the employee chooses");
  const input = temp("in"), out = temp("out"), t = path.join(temp("tpl"), "T.xlsx"); await book(t, { Template: [HEAD] }); await book(path.join(input, "a.xlsx"), { SD: [SRC, ["D1", "Asha", "012345678901", "2024-06-01", "k"]], ASD: [SRC, ["D2", "Ravi", "123", "2024-06-02", "k"]] });
  await assert.rejects(x.c("sync.template.load", { id: p.id, file: t }), { code: "NOT_AUTHORISED" }); x.picks.push([t]); const [f] = await x.c("sync.pick", { kind: "template" }); const got = await x.c("sync.template.load", { id: p.id, file: f });
  assert.deepEqual(got.project.sheets.map((s) => s.name), ["SD", "ASD"]); assert.deepEqual(got.project.sheets[0].columns.map((c) => c.name), HEAD); assert.deepEqual(got.project.sheets[0].columns.map((c) => c.type), ["alphanumeric", "text", "aadhaar", "date", "text"]);
  x.picks.push([input]); await x.c("sync.pick", { kind: "input" }); x.picks.push([out]); const picked = await x.c("sync.pick", { kind: "destination" }); assert.ok(picked.length);
  const cols = got.project.sheets.map((s) => ({ ...s, columns: s.columns.map((c) => (c.name === "Student Name" ? { ...c, case: "upper", by: "you" } : c)) })), dest = path.join(out, "Combined_Master.xlsx");
  let v = await x.c("sync.project.save", { project: { ...got.project, sheets: cols, sources: [{ path: input, recursive: true }], destination: dest, schedule: { mode: "live", minutes: 15, poll: 5 } } }); assert.equal((await x.c("sync.files", { id: p.id })).total, 1);
  // The template is read again: the employee's own rule stays.
  v = (await x.c("sync.template.load", { id: p.id, file: f })).project; assert.equal(v.sheets[0].columns[1].case, "upper");
  await assert.rejects(x.c("sync.project.save", { project: { ...v, sheets: v.sheets.map((s) => ({ ...s, columns: s.columns.map((c) => ({ ...c, type: "nope" })) })) } }), /data type/);
  await x.c("sync.project.save", { project: { ...v, active: true } }); await until(() => fs.existsSync(dest), "the first master"); const s = await until(async () => { const u = await x.c("sync.unified", { id: p.id }); return u.summary && u.status === "idle" && u; }, "summary");
  assert.deepEqual(s.summary.counts, { SD: 1, ASD: 1 }); assert.equal(s.summary.rows.invalid, 1); assert.equal(s.made, true);
  await book(path.join(input, "b.xlsx"), { ASD: [SRC, ["D3", "Meena", "012345678903", "2024-06-03", "k"]] }); await until(async () => (await x.c("sync.unified", { id: p.id })).summary.counts.ASD === 2, "live sync"); const wb = new E.Workbook(); await until(async () => { await wb.xlsx.readFile(dest); return wb.getWorksheet("ASD").rowCount === 3; }, "rows in the master"); assert.equal(wb.getWorksheet("ASD").getCell("B3").value, "MEENA");
  await x.c("sync.open", { id: p.id, what: "master" }); await x.c("sync.open", { id: p.id, what: "report" }); assert.deepEqual(x.opened, [dest, path.join(out, "Combined_Master Error Report.xlsx")]);
  const st = await x.c("sync.state"); assert.deepEqual(st.projects[0].counts.master, { SD: 1, ASD: 2 });
  // A second project must not write the same workbook.
  const two = (await x.c("sync.project.create", { name: "Two", template: "template" })).project; await assert.rejects(x.c("sync.project.save", { project: { ...two, destination: dest } }), /already saves/);
  // Decisions.
  await book(path.join(input, "c.xlsx"), { Sheet1: [SRC, ["D4", "Zoya", "012345678904", "2024-06-04", "k"]] }); const q = await until(async () => (await x.c("sync.unified", { id: p.id })).review.find((r) => r.what === "sheet"), "a question"); await x.c("sync.unify.decide", { id: p.id, what: "sheet", file: q.file, sheet: q.sheet, kind: "SD" }); await until(async () => (await x.c("sync.unified", { id: p.id })).summary.counts.SD === 2, "the decided sheet");
  await assert.rejects(x.c("sync.unify.decide", { id: p.id, what: "sheet", file: path.join(x.nas, "no.xlsx"), sheet: "a", kind: "SD" })); await assert.rejects(x.c("sync.unify.decide", { id: p.id, what: "column", source: "Other", column: "Nope" }), /not in the template/);
  await x.c("sync.unify.decide", { id: p.id, what: "column", source: "Other", column: "Qx Field" }); await until(async () => { await sleep(100); const w = new E.Workbook(); await w.xlsx.readFile(dest); return w.getWorksheet("SD").getCell("E2").value === "k"; }, "the decided column"); const pr = (await x.c("sync.project.get", { id: p.id })).project; assert.deepEqual(pr.memory.mappings.ASD, { Other: "Qx Field" });
  assert.deepEqual(await x.c("sync.ai.rules", { id: p.id }), { installed: false, open: 1, types: {} }); assert.equal((await x.c("sync.versions", { id: p.id }))[0].exists, true);
  x.user.role = "NOBODY"; for (const op of ["sync.unified", "sync.template.load", "sync.unify.decide", "sync.open", "sync.files", "sync.ai.rules", "sync.ai.match"]) await assert.rejects(x.c(op, { id: p.id }), { code: "PERMISSION_REQUIRED" }, op);
});
