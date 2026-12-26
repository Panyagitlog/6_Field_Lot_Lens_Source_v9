"use strict";
const { test, after } = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const { temp, letter } = require("./helpers.cjs"), { createService } = require("../../electron/workspace/service.cjs");
const open = []; after(() => open.forEach((s) => s.reset()));
const put = (f, b) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b); return f; };
async function make(role = "HO", extra = {}) {
  const nas = temp("nas"), ws = path.join(nas, "WILP USER 9", "DMCFS DataHub"), dir = temp("ud"); fs.mkdirSync(path.dirname(ws), { recursive: true }); const u = (...p) => path.join(nas, ...p);
  put(u("WILP USER 2", "a.pdf"), await letter()); put(u("WILP USER 1", "secret.pdf"), await letter()); fs.writeFileSync(path.join(dir, "config.bin"), JSON.stringify({ nasRoot: nas, workspace: ws, restricted: ["WILP USER 1"], ...extra }));
  const user = { id: "E1", role, name: "Test Employee", device: "PC-1" }, asked = [], picks = [], events = [], opened = []; let yes = true;
  const s = createService({ dir, identity: async () => user, emit: (t, d) => events.push([t, d]), handoff: { checker: async (f) => f.length }, ui: { pick: async () => picks.shift() || [], confirm: async (x) => (asked.push(x), yes), open: async (p) => (opened.push(p), ""), reveal() {}, htmlPdf: async () => Buffer.from("%PDF-") } }); open.push(s);
  const wait = async (type) => { for (let i = 0; i < 400; i++) { const e = events.find((x) => x[0] === type); if (e) return events.splice(events.indexOf(e), 1)[0][1]; await new Promise((r) => setTimeout(r, 50)); } throw Error("no " + type); };
  return { s, u, ws, nas, user, asked, picks, events, opened, wait, dir, say: (v) => (yes = v), c: (op, a) => s.call(op, a) };
}
test("only listed operations run, with permissions checked in the backend", async () => {
  const x = await make("HO"); for (const op of ["constructor", "__proto__", "eval", "", null, 5]) await assert.rejects(x.c(op), { code: "UNKNOWN_OPERATION" }); await assert.rejects(x.c("page", []), { code: "INVALID_REQUEST" });
  for (const op of ["config.get", "config.set", "audit.query", "audit.export", "hub.purge", "hub.index.rebuild", "hub.rollback", "hub.verify"]) await assert.rejects(x.c(op, { id: "x" }), { code: "PERMISSION_REQUIRED" }, op);
  const b = await x.c("bootstrap"); assert.equal(b.permissions.audit, false); assert.ok(b.tools.length > 40); x.user.role = "NOBODY"; for (const op of ["studio.run", "compress.run", "hub.browse", "hub.search"]) await assert.rejects(x.c(op, {}), { code: "PERMISSION_REQUIRED" });
});
test("restricted and unauthorised paths are refused in every file operation", async () => {
  const x = await make("SUPER_ADMIN"), bad = x.u("WILP USER 1", "secret.pdf"), out = temp("o"), other = put(path.join(temp("other"), "z.pdf"), "x"); x.picks.push([out]); await x.c("output.pick");
  for (const [op, a] of [["page", { path: bad }], ["thumb", { path: bad }], ["open", { path: bad }], ["reveal", { path: bad }], ["fields", { path: bad }], ["hub.browse", { dir: x.u("WILP USER 1") }], ["hub.details", { path: bad }], ["hub.preview", { path: bad }], ["hub.scan", { root: x.u("WILP USER 1") }], ["studio.run", { tool: "rotate", files: [bad] }], ["compress.run", { files: [bad], options: { mode: "lossless" } }], ["hub.copy", { items: [{ path: bad, dest: "Workspace/x.pdf" }] }], ["hub.handoff", { paths: [bad], app: "checker" }], ["drop", { paths: [bad] }], ["hub.suggest", { paths: [bad] }]]) await assert.rejects(x.c(op, a), { code: "RESTRICTED" }, op);
  await assert.rejects(x.c("page", { path: other }), { code: "NOT_AUTHORISED" }); x.picks.push([other]); assert.equal((await x.c("pick", { kind: "pdf" })).length, 1);
  const root = (await x.c("hub.browse", { dir: x.nas })).items.map((i) => i.name); assert.ok(!root.includes("WILP USER 1")); assert.ok(root.includes("WILP USER 2"));
  x.picks.push([x.u("WILP USER 2")]); await assert.rejects(x.c("output.pick"), { code: "NAS_READ_ONLY" }); for (const op of ["hub.move", "hub.rename", "hub.remove", "hub.replace"]) await assert.rejects(x.c(op, { path: x.u("WILP USER 2", "a.pdf"), dest: path.join(x.ws, "Workspace", "a.pdf"), name: "b" }), { code: "OUTSIDE_WORKSPACE" }, op); assert.ok(fs.existsSync(x.u("WILP USER 2", "a.pdf")));
  const audit = (await x.c("audit.query", {})).rows; assert.ok(audit.some((r) => r.errorCode === "RESTRICTED" && r.employeeId === "E1"));
});
test("jobs: run, history, output reveal, cancel, retry, approval for quality reduction", async () => {
  const x = await make(), out = temp("o"), f = x.u("WILP USER 2", "a.pdf"); await assert.rejects(x.c("studio.run", { tool: "rotate", files: [f] }), { code: "OUTPUT_MISSING" }); x.picks.push([out]); await x.c("output.pick");
  await x.c("studio.run", { tool: "rotate", files: [f] }); const j = await x.wait("finished"); assert.equal(j.status, "done"); assert.ok(fs.existsSync(j.outputs[0])); await x.c("jobs.open", { id: j.id }); assert.equal(x.opened.length, 1);
  await assert.rejects(x.c("compress.run", { files: [f], options: { mode: "maximum" } }), { code: "APPROVAL_REQUIRED" }); await assert.rejects(x.c("studio.run", { tool: "rotate", files: [x.u("WILP USER 2", "a.xlsx")] }), /accepts PDF/);
  await x.c("studio.run", { tool: "extract", files: [f], params: { pages: "9" } }); const bad = await x.wait("finished"); assert.equal(bad.status, "failed"); assert.match(bad.error, /1 pages/); await x.c("jobs.retry", { id: bad.id }); assert.equal((await x.wait("finished")).status, "failed");
  for (let i = 0; i < 6; i++) await x.c("studio.run", { tool: "ocr", files: [f], params: { force: true } }); const l = await x.c("jobs.list"); await x.c("jobs.cancel", { id: l[0].id }); assert.equal((await x.c("jobs.get", { id: l[0].id })).status, "cancelled"); assert.equal(x.s.busy(), true); x.s.reset(); assert.equal(x.s.busy(), false); assert.ok(!fs.readdirSync(out).some((n) => n.endsWith(".part")));
  assert.ok((await x.c("activity.mine")).some((r) => r.action === "Rotate pages")); await assert.rejects(x.c("activity.note", { app: "nope", action: "x" }));
});
test("workflow resumes from the last finished step", async () => {
  const x = await make(), out = temp("o"); x.picks.push([out]); await x.c("output.pick"); await x.c("studio.workflow", { name: "W", files: [x.u("WILP USER 2", "a.pdf")], steps: [{ tool: "metadata" }, { tool: "extract", params: { pages: "9" } }] }); const j = await x.wait("finished"); assert.equal(j.status, "failed"); assert.equal(j.resumable, true); await x.c("jobs.retry", { id: j.id, resume: true }); const k = await x.wait("finished"); assert.equal(k.status, "failed"); assert.match(k.error, /Step 2/); await x.c("jobs.remove", { id: j.id });
  await assert.rejects(x.c("studio.workflow", { files: [x.u("WILP USER 2", "a.pdf")], steps: [{ tool: "sign" }] }), /cannot run in a workflow/);
});
test("DataHub: scan, search, organise by copy, rename, remove with confirmation, restore, roles", async () => {
  const x = await make(), f = x.u("WILP USER 2", "a.pdf"); await x.c("hub.scan", { root: x.nas }); assert.equal((await x.wait("scan-done")).ok, true); const r = await x.c("hub.search", { q: "90001" }); assert.equal(r.items.length, 1); const [g] = await x.c("hub.suggest", { paths: [f] });
  await x.c("hub.copy", { items: [{ path: f, dest: g.dest }] }); const j = await x.wait("finished"); assert.equal(j.status, "done", j.error); assert.ok(fs.existsSync(j.outputs[0])); assert.ok(fs.existsSync(f), "the original stays"); await assert.rejects(x.c("hub.copy", { items: [{ path: f, dest: "../../WILP USER 2/b.pdf" }] }).then(() => x.wait("finished")).then((k) => { if (k.status === "failed") throw Error(k.error); }), /workspace folders/);
  const p = path.join(path.dirname(j.outputs[0]), "new name.pdf"); await x.c("hub.rename", { path: j.outputs[0], name: "new name" }); assert.ok(fs.existsSync(p)); await assert.rejects(x.c("hub.rename", { path: p, name: "../x" }), { code: "NAME_INVALID" });
  x.say(false); assert.equal(await x.c("hub.remove", { path: p }), null); assert.ok(fs.existsSync(p)); x.say(true); const d = await x.c("hub.remove", { path: p }); assert.ok(!fs.existsSync(p)); await x.c("hub.restore", { id: d.id }); assert.ok(fs.existsSync(p));
  await assert.rejects(x.c("hub.restore", { id: d.id, asNew: false }), { code: "PERMISSION_REQUIRED" }); x.user.role = "SUPER_ADMIN"; const m = (await x.c("hub.operations", {})).find((o) => o.action === "move"); assert.ok(m); const n = x.asked.length; await x.c("hub.restore", { id: d.id, asNew: false }); assert.equal(x.asked.length, n + 1, "second confirmation in the desktop");
  assert.equal((await x.c("hub.recovery")).health.damaged.length, 0); assert.equal(await x.c("hub.handoff", { paths: [f], app: "checker" }), 1); await assert.rejects(x.c("open", { path: put(path.join(x.nas, "WILP USER 2", "run.bat"), "x") }), { code: "OPEN_BLOCKED" });
  await x.c("hub.duplicates"); const k = await x.wait("finished"); assert.equal(k.status, "done"); assert.ok(Array.isArray(await x.c("hub.groups", { id: k.id })));
});
test("policy: administrators only, validated, confirmed, survives restart, damaged file is restrictive", async () => {
  const x = await make("SUPER_ADMIN"); await assert.rejects(x.c("config.set", { patch: { workspace: x.nas } }), /own folder/); await assert.rejects(x.c("config.set", { patch: { restricted: ["../x"] } })); await assert.rejects(x.c("config.set", { patch: { tempDir: x.u("WILP USER 2") } }), /local drive/); await assert.rejects(x.c("config.set", { patch: { retentionDays: 5 } })); await assert.rejects(x.c("config.set", { patch: { evil: 1 } })); await assert.rejects(x.c("config.set", { patch: { workspace: x.u("WILP USER 1", "w") } }), /restricted/);
  x.say(false); assert.equal(await x.c("config.set", { patch: { restricted: [] } }), null); assert.deepEqual((await x.c("config.get")).restricted, ["WILP USER 1"]); x.say(true); await x.c("config.set", { patch: { retentionDays: 90, permissions: { HO: { studio: true, hubRead: false } } } }); x.user.role = "HO"; await assert.rejects(x.c("hub.search", {}), { code: "PERMISSION_REQUIRED" });
  const again = createService({ dir: x.dir, identity: async () => ({ id: "A", role: "SUPER_ADMIN" }), ui: {} }); open.push(again); assert.equal((await again.call("config.get")).retentionDays, 90); fs.writeFileSync(path.join(x.dir, "config.bin"), "garbage"); const safe = createService({ dir: x.dir, identity: async () => ({ id: "A", role: "SUPER_ADMIN" }), ui: {} }); open.push(safe); assert.deepEqual((await safe.call("config.get")).restricted, ["WILP USER 1"]);
});
test("audit export neutralises formulas and keeps UTF-8", async () => {
  const x = await make("SUPER_ADMIN"), out = temp("o"); x.picks.push([out]); await x.c("output.pick"); await x.c("activity.note", { app: "ojt", action: "=HYPERLINK() नमस्ते" }); const f = await x.c("audit.export", { format: "csv" }), t = fs.readFileSync(f, "utf8"); assert.ok(t.startsWith("\ufeff")); assert.match(t, /"'=HYPERLINK\(\) नमस्ते"/); assert.ok(fs.existsSync(await x.c("audit.export", { format: "xlsx" })));
  const h = await x.c("health"); assert.equal(h.checks.find((c) => c.id === "nas").state, "ok"); fs.renameSync(x.nas, x.nas + "-off"); assert.equal((await x.c("health")).checks.find((c) => c.id === "nas").state, "error"); fs.renameSync(x.nas + "-off", x.nas);
});
test("a new employee on the same desktop starts clean", async () => {
  const x = await make(), f = put(path.join(temp("mine"), "m.pdf"), await letter()); x.picks.push([f]); await x.c("pick", { kind: "pdf" }); await x.c("page", { path: f }); x.user.id = "E2"; await assert.rejects(x.c("page", { path: f }), { code: "NOT_AUTHORISED" }); assert.equal((await x.c("bootstrap")).jobs.length, 0);
});
test("many engines finishing together never lose a result", async () => {
  const sharp = require("sharp"), d = temp("many"), f = path.join(d, "p.png"), { tool } = require("./helpers.cjs"); await sharp({ create: { width: 300, height: 200, channels: 3, background: "#8ad" } }).png().toFile(f);
  const R = await Promise.all(Array.from({ length: 8 }, (_, i) => tool("img-resize", [f], { width: 50 + i }, temp("many-out")))); assert.deepEqual(R.map((r) => r.outputs.length), Array(8).fill(1));
});
