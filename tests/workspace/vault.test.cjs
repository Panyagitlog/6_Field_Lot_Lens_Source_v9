"use strict";
// Backup, journal, access and audit rules on a disposable folder that stands in for the NAS.
const { test } = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const { temp } = require("./helpers.cjs");
const { Vault, sha256 } = require("../../electron/workspace/vault.cjs"), { Access } = require("../../electron/workspace/access.cjs"), { Audit } = require("../../electron/workspace/audit.cjs");
const read = (f) => fs.readFileSync(f, "utf8");
const fresh = async (o = {}) => { const nas = temp("nas"), root = path.join(nas, "WILP USER 9", "DMCFS DataHub"); fs.mkdirSync(path.dirname(root), { recursive: true }); const v = await new Vault({ root, who: () => ({ id: "E1", name: "Test Employee", device: "PC-1" }), ...o }).init(); v.nas = nas; return v; };
const src = (t = "original") => { const f = path.join(temp(), "a.txt"); fs.writeFileSync(f, t); return f; };

test("access: NAS sources are read-only, restricted folders are closed to everyone, escapes fail", () => {
  const nas = temp("nas"), ws = path.join(nas, "WILP USER 9", "DMCFS DataHub"), local = temp("local"), outside = temp("outside");
  for (const d of ["WILP USER 1", "WILP USER 10", "WILP USER 2"]) { fs.mkdirSync(path.join(nas, d)); fs.writeFileSync(path.join(nas, d, "f.pdf"), "x"); } fs.mkdirSync(ws, { recursive: true }); fs.writeFileSync(path.join(outside, "s.txt"), "x");
  const a = new Access({ nasRoot: nas, workspace: ws, restricted: ["WILP USER 1"], localRoots: [local] }), denied = (f, code) => assert.throws(f, { code });
  a.assertRead(path.join(nas, "WILP USER 10", "f.pdf")); a.assertRead(path.join(nas, "WILP USER 2", "f.pdf"));
  denied(() => a.assertRead(path.join(nas, "WILP USER 1", "f.pdf")), "RESTRICTED"); denied(() => a.assertRead(path.join(nas, "WILP USER 2", "..", "WILP USER 1", "f.pdf")), "RESTRICTED");
  a.grantFile(path.join(nas, "WILP USER 1", "f.pdf")); denied(() => a.assertRead(path.join(nas, "WILP USER 1", "f.pdf")), "RESTRICTED"); a.grantDir(path.join(nas, "WILP USER 1")); denied(() => a.assertWrite(path.join(nas, "WILP USER 1", "n")), "RESTRICTED");
  denied(() => a.assertWrite(path.join(nas, "WILP USER 2", "new.pdf")), "NAS_READ_ONLY"); a.grantDir(path.join(nas, "WILP USER 2")); denied(() => a.assertWrite(path.join(nas, "WILP USER 2", "new.pdf")), "NAS_READ_ONLY"); denied(() => a.assertWrite(path.join(ws, "..", "x.pdf")), "NAS_READ_ONLY");
  a.assertWrite(path.join(ws, "Workspace", "x.pdf")); a.assertWrite(path.join(local, "x.pdf")); denied(() => a.assertRead(path.join(outside, "s.txt")), "NOT_AUTHORISED"); denied(() => a.assertWrite(path.join(outside, "s.txt")), "NOT_AUTHORISED");
  for (const bad of ["", "relative/x", "/a\0b", null, {}]) assert.throws(() => a.assertRead(bad));
  assert.equal(a.can("HO", "restore"), false); assert.equal(a.can("HO", "hubRead"), true); assert.equal(a.can("SUPER_ADMIN", "restore"), true); assert.equal(a.can("GUEST", "hubRead"), false); assert.throws(() => a.assertCan("HO", "audit"), { code: "PERMISSION_REQUIRED" });
});
test("create, replace, move, remove keep verified backups; restore and rollback work", async () => {
  const v = await fresh(), f = v.at("Workspace", "नोंद a.txt"), s = src("one");
  const c = await v.create(s, f); assert.equal(read(f), "one"); assert.equal(read(s), "one"); assert.equal(c.status, "completed"); assert.equal(c.employeeId, "E1"); assert.equal(c.device, "PC-1");
  await v.create(s, f); assert.ok(fs.existsSync(v.at("Workspace", "नोंद a (2).txt")), "existing names are kept");
  const r = await v.replace(f, Buffer.from("two"), { expectedHash: await sha256(f) }); assert.equal(read(f), "two"); assert.equal(read(v.at(r.backup)), "one"); assert.equal(r.originalHash, r.backupHash); assert.match(r.backup, /^Backups.\d{4}.\d\d.\d\d./);
  await assert.rejects(v.replace(f, Buffer.from("x"), { expectedHash: "0" }), { code: "VERSION_CONFLICT" }); assert.equal(read(f), "two");
  const n = await v.restore(r.id); assert.equal(read(f), "two"); assert.equal(read(v.at(n.target)), "one"); await v.restore(r.id, { asNew: false }); assert.equal(read(f), "one");
  const m = await v.move(f, v.at("Organized", "b.txt")); assert.ok(!fs.existsSync(f)); assert.equal(read(v.at("Organized", "b.txt")), "one"); await v.rollback(m.id); assert.equal(read(f), "one"); assert.ok(!fs.existsSync(v.at("Organized", "b.txt"))); await assert.rejects(v.rollback(m.id), { code: "ALREADY_ROLLED_BACK" });
  const d = await v.remove(f); assert.ok(!fs.existsSync(f)); await v.rollback(d.id); assert.equal(read(f), "one");
  const e = await v.replace(f, Buffer.from("three")); await v.replace(f, Buffer.from("someone else")); await assert.rejects(v.rollback(e.id), { code: "VERSION_CONFLICT" }); assert.equal(read(f), "someone else");
  assert.ok((await v.versions(f)).length >= 6); assert.equal((await v.health({ verify: true })).damaged.length, 0);
});
test("a failed or mismatching backup cancels the change", async () => {
  const v = await fresh(), f = v.at("Workspace", "a.txt"); await v.create(src("keep"), f);
  v.faults = { backup: true }; for (const op of [() => v.replace(f, Buffer.from("x")), () => v.remove(f), () => v.move(f, v.at("Organized", "a.txt"))]) await assert.rejects(op()); assert.equal(read(f), "keep"); v.faults = {};
  const real = fs.promises.copyFile; fs.promises.copyFile = async (a, b, m) => { await real(a, b, m); if (b.includes("Backups")) fs.appendFileSync(b, "!"); };
  try { await assert.rejects(v.replace(f, Buffer.from("x")), { code: "BACKUP_MISMATCH" }); } finally { fs.promises.copyFile = real; } assert.equal(read(f), "keep"); assert.ok((await v.operations()).filter((o) => o.status === "failed").length >= 4);
});
test("a damaged backup is detected and never restored", async () => {
  const v = await fresh(), f = v.at("Workspace", "a.txt"); await v.create(src("1"), f); const r = await v.replace(f, Buffer.from("2")); fs.appendFileSync(v.at(r.backup), "x");
  await assert.rejects(v.restore(r.id), { code: "BACKUP_MISMATCH" }); await assert.rejects(v.rollback(r.id), { code: "BACKUP_MISMATCH" }); assert.equal((await v.health({ verify: true })).damaged[0].id, r.id); assert.equal(read(f), "2");
});
test("crash at every step is reported as incomplete and can be rolled back without data loss", async () => {
  for (const step of ["backup", "stage", "staged", "published"]) for (const kind of ["replace", "move", "create"]) {
    if (kind === "create" && step === "backup") continue;
    const v = await fresh({ faults: {} }), f = v.at("Workspace", "a.txt"), g = v.at("Organized", "g.txt"); v.graceMs = -1; await v.create(src("safe"), f); v.faults = { [step]: "crash" };
    const err = await (kind === "replace" ? v.replace(f, Buffer.from("new")) : kind === "move" ? v.move(f, g) : v.create(src("n"), g)).catch((e) => e); v.faults = {}; assert.ok(err.operationId, step + kind);
    const again = new Vault({ root: v.root }); again.graceMs = -1; const inc = await again.incomplete(); assert.deepEqual(inc.map((o) => o.id), [err.operationId], step + kind);
    await again.rollback(err.operationId); assert.equal(read(f), "safe", step + kind); assert.ok(!fs.existsSync(g), step + kind); assert.equal((await again.incomplete()).length, 0); assert.ok(!fs.readdirSync(v.at("Workspace")).some((x) => x.endsWith(".part")));
  }
});
test("two employees: one change wins, the other is refused, nothing is lost", async () => {
  const v = await fresh(), f = v.at("Workspace", "a.txt"); await v.create(src("0"), f); const w = new Vault({ root: v.root, who: () => ({ id: "E2" }) }), h = await sha256(f);
  const r = await Promise.allSettled([v.replace(f, Buffer.from("A"), { expectedHash: h }), w.replace(f, Buffer.from("B"), { expectedHash: h })]); assert.equal(r.filter((x) => x.status === "fulfilled").length, 1); assert.match(r.find((x) => x.status === "rejected").reason.code, /FILE_LOCKED|VERSION_CONFLICT/);
  const many = await Promise.all(Array.from({ length: 10 }, () => v.create(src("same"), v.at("Workspace", "n.txt")).catch((e) => e))); const names = new Set(many.filter((x) => x.target).map((x) => x.target)); assert.equal(names.size, many.filter((x) => x.target).length, "no overwrite");
  const lock = await v.lock(f), dir = v.at("Transaction-Journals", "locks"); await assert.rejects(w.remove(f), { code: "FILE_LOCKED" }); for (const n of fs.readdirSync(dir)) fs.utimesSync(path.join(dir, n), new Date(0), new Date(0)); await w.replace(f, Buffer.from("taken over")); await lock();
});
test("the workspace boundary: outside paths, protected folders, links, long and Unicode names", async () => {
  const v = await fresh(); const s = src(); for (const p of [path.join(v.nas, "x.txt"), v.at("Backups", "x.txt"), v.at("Transaction-Journals", "x.json"), v.at("Workspace", "..", "..", "x.txt"), v.at("Workspace"), v.at("x.txt")]) await assert.rejects(v.create(s, p), /workspace/i, p);
  const deep = v.at("Workspace", ...Array(12).fill("लांब नाव folder"), "फाइल नाम.txt"); await v.create(s, deep); assert.equal(read(deep), "original"); await assert.rejects(v.operation("../../etc"), { code: "OPERATION_UNKNOWN" });
});
test("NAS offline, low disk space and retention", async () => {
  const v = await fresh(), f = v.at("Workspace", "a.txt"); await v.create(src("1"), f); for (const t of ["2", "3"]) await v.replace(f, Buffer.from(t));
  await assert.rejects(v.purge(1), { code: "RETENTION" }); assert.equal((await v.purge(30)).removed, 0); for (const o of await v.operations()) await v.record(o, { startedAt: "2020-01-01T00:00:00.000Z" }); assert.equal((await v.purge(30)).removed, 1); assert.equal((await v.health({ verify: true })).backups, 1);
  const sf = fs.promises.statfs; fs.promises.statfs = async () => ({ bavail: 1, bsize: 1 }); try { await assert.rejects(v.replace(f, Buffer.from("x")), { code: "DISK_FULL" }); } finally { fs.promises.statfs = sf; } assert.equal(read(f), "3");
  fs.renameSync(v.nas, v.nas + "-off"); await assert.rejects(v.online(), { code: "NAS_OFFLINE" }); await assert.rejects(v.replace(f, Buffer.from("x"))); assert.ok(!fs.existsSync(v.nas), "an offline share is never recreated locally"); fs.renameSync(v.nas + "-off", v.nas); assert.equal(read(f), "3");
});
test("audit: hash chain, filters, no secrets, shared copy failure is visible", () => {
  const dir = temp("audit"); let share = path.join(temp("nas"), "a", "PC-1"); const a = new Audit({ dir, identity: () => ({ id: "E1", name: "Test", role: "HO", device: "PC" }), shared: () => share });
  a.write({ app: "datahub", action: "Copy", file: "Aadhaar 2345 6789 0124.pdf", result: "success", note: "password=hunter2 eyJhbGci.eyJzdWIi.abc" }); a.write({ app: "studio", action: "Merge", result: "failed", errorCode: "PDF_INVALID" });
  const raw = read(a.file()); assert.ok(!/2345|hunter2|eyJ/.test(raw)); assert.equal(read(path.join(share, path.basename(a.file()))), raw); assert.equal(a.query({ app: "studio" }).length, 1); assert.equal(a.query({ result: "success", q: "copy" }).length, 1); assert.equal(a.query({ from: "2999-01-01" }).length, 0);
  assert.equal(a.verify().ok, true); const again = new Audit({ dir, identity: () => ({}) }); again.write({ app: "x", action: "y" }); assert.equal(again.verify().ok, true); fs.writeFileSync(a.file(), read(a.file()).replace("Merge", "Split")); assert.equal(a.verify().ok, false);
  share = path.join(src(), "not-a-dir"); a.write({ app: "x", action: "z" }); assert.ok(a.sharedError);
});
test("operations in the same second are listed newest first, and the newest backup survives retention", async () => {
  const v = await fresh(), f = v.at("Workspace", "a.txt"), ids = [(await v.create(src("0"), f)).id];
  for (let i = 1; i <= 12; i++) ids.push((await v.replace(f, Buffer.from(String(i)))).id);
  assert.deepEqual((await v.operations()).map((o) => o.id), [...ids].reverse()); assert.deepEqual((await v.operations({ limit: 3 })).map((o) => o.id), ids.slice(-3).reverse());
  for (const [i, o] of (await v.operations()).entries()) await v.record(o, { startedAt: new Date(Date.UTC(2020, 0, 1) - i).toISOString() }); await v.purge(30); const kept = (await v.operations()).filter((o) => o.backup); assert.deepEqual(kept.map((o) => o.id), [ids.at(-1)]);
});
test("a disconnected NAS never blocks local files and stays closed", async () => {
  const d = temp(), f = path.join(d, "a.pdf"); fs.writeFileSync(f, "x"); const gone = path.join(temp("nas"), "gone"), a = new Access({ nasRoot: gone, workspace: path.join(gone, "ws"), restricted: ["WILP USER 1"] }); a.grantFile(f); await a.probe();
  const real = fs.realpathSync, native = real.native; let touched = 0; fs.realpathSync = Object.assign((p, ...r) => { if (String(p).startsWith(gone)) touched++; return real(p, ...r); }, { native: (p, ...r) => { if (String(p).startsWith(gone)) touched++; return native(p, ...r); } });
  try { a.assertRead(f); assert.throws(() => a.assertRead(path.join(gone, "b.pdf")), { code: "NAS_OFFLINE" }); assert.throws(() => a.assertRead(path.join(gone, "WILP USER 1", "b.pdf")), { code: "RESTRICTED" }); assert.throws(() => a.assertWrite(path.join(gone, "ws", "b.pdf")), { code: "NAS_OFFLINE" }); assert.equal(touched, 0); } finally { fs.realpathSync = real; }
  fs.mkdirSync(path.join(gone, "ws"), { recursive: true }); fs.writeFileSync(path.join(gone, "b.pdf"), "x"); await a.probe(); a.assertRead(path.join(gone, "b.pdf")); a.assertWrite(path.join(gone, "ws", "b.pdf"));
});
test("audit: the NAS copy is complete after late activation, lost connection, cut line and reinstallation, and still shows edits", () => {
  const dir = temp("audit"), share = path.join(temp("share"), "PC"), on = { v: "" };
  const make = (d) => new Audit({ dir: d, identity: () => ({ name: "A" }), shared: () => on.v });
  const a = make(dir), name = path.basename(a.file()), nas = path.join(share, name), rows = () => fs.readFileSync(nas, "utf8").split("\n").filter(Boolean);
  const look = () => new Audit({ dir: share, identity: () => null }).verify({ restarts: true });
  a.write({ action: "one" }); a.write({ action: "two" });
  on.v = share; a.write({ action: "three" }); assert.equal(rows().length, 3); assert.ok(look().ok);
  on.v = ""; a.write({ action: "four" }); on.v = share;
  const b = make(dir); b.write({ action: "five" }); assert.equal(rows().length, 5); assert.ok(look().ok);
  fs.appendFileSync(nas, '{"at":"2026'); const c = make(dir); c.write({ action: "six" }); assert.equal(rows().length, 7); assert.ok(look().ok, "cut line");
  make(temp("audit2")).write({ action: "after reinstall" }); assert.ok(look().ok, "new chain");
  fs.writeFileSync(nas, fs.readFileSync(nas, "utf8").replace('"two"', '"tow"')); assert.equal(look().ok, false);
});
// The Windows runtime on the build machine cannot create links, and Windows needs a right for file links. Those runs say "skipped".
const able = (type) => { const d = temp("probe"), l = path.join(d, "l"); try { fs.writeFileSync(path.join(d, "f"), "x"); fs.symlinkSync(type === "file" ? path.join(d, "f") : d, l, type); return fs.lstatSync(l).isSymbolicLink(); } catch { return false; } };
const noDir = able("junction") ? false : "this system cannot create folder links", noFile = able("file") ? false : "this system cannot create file links";
test("folder links and junctions never lead out of the allowed folders", { skip: noDir }, async () => {
  const nas = temp("nas"), ws = path.join(nas, "WILP USER 9", "DMCFS DataHub"), local = temp("local"), outside = temp("outside"), denied = (f, code) => assert.throws(f, { code });
  for (const d of ["WILP USER 1", "WILP USER 2"]) { fs.mkdirSync(path.join(nas, d)); fs.writeFileSync(path.join(nas, d, "f.pdf"), "x"); } fs.mkdirSync(ws, { recursive: true }); fs.writeFileSync(path.join(outside, "s.txt"), "x");
  const a = new Access({ nasRoot: nas, workspace: ws, restricted: ["WILP USER 1"], localRoots: [local] });
  // Links: into a restricted folder, out of the allowed roots, and dangling.
  fs.symlinkSync(path.join(nas, "WILP USER 1"), path.join(nas, "WILP USER 2", "link"), "junction"); denied(() => a.assertRead(path.join(nas, "WILP USER 2", "link", "f.pdf")), "RESTRICTED");
  fs.symlinkSync(outside, path.join(local, "out"), "junction"); denied(() => a.assertRead(path.join(local, "out", "s.txt")), "NOT_AUTHORISED"); denied(() => a.assertWrite(path.join(local, "out", "n.txt")), "NOT_AUTHORISED");
  fs.symlinkSync(path.join(nas, "WILP USER 2"), path.join(local, "nas"), "junction"); denied(() => a.assertWrite(path.join(local, "nas", "n.txt")), "NAS_READ_ONLY"); fs.symlinkSync(path.join(outside, "gone"), path.join(local, "dang"), "junction"); assert.throws(() => a.assertRead(path.join(local, "dang")));
  const v = await fresh(), s = src();
  const o = temp("o"); fs.symlinkSync(o, v.at("Workspace", "ln"), "junction"); await assert.rejects(v.create(s, v.at("Workspace", "ln", "x.txt"))); assert.deepEqual(fs.readdirSync(o), []);
});
test("a file link in the workspace is never replaced through", { skip: noFile }, async () => {
  const v = await fresh(), s = src();
  fs.symlinkSync(s, v.at("Workspace", "l.txt")); await assert.rejects(v.replace(v.at("Workspace", "l.txt"), Buffer.from("x"))); assert.equal(read(s), "original");
});
