"use strict";
// DataHub Connect engine with several clients on one isolated folder. Names are fictional.
const { test, after } = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto"), { fork } = require("node:child_process");
const { temp } = require("./helpers.cjs"), { Connect, readQuery, hashFile } = require("../../electron/workspace/connect-engine.cjs");
const open = []; after(() => open.forEach((c) => { try { c.db.close(); } catch { /* closed by the test */ } }));
const nas = () => { const d = path.join(temp("cnas"), "DMCFS DataHub"); fs.mkdirSync(d); return path.join(d, "Connect"); };
function client(root, id, o = {}) {
  const dir = o.dir || temp("cl"), events = [];
  const c = new Connect({ root, db: path.join(dir, "c.db"), key: o.key || Buffer.alloc(32, 7), deviceKey: o.device || "pc-" + id, cache: path.join(dir, "files"), me: { id, name: o.name || "Employee " + id, role: o.role || "HO", device: "PC-" + id, ip: "10.0.0.1", version: "8.2.2" }, emit: (t, d) => events.push([t, d]), clock: o.clock, limits: o.limits });
  c.dir = dir; c.events = events; open.push(c); return c;
}
const settle = async (...cs) => { for (let i = 0; i < 3; i++) for (const c of cs) await c.sync({ full: true }); };
const texts = async (c, conv = "team") => (await c.messages({ conv, limit: 200 })).messages.map((m) => m.text);
const notices = (c) => c.events.filter(([t]) => t === "notice").map(([, d]) => d);
const files = (d, re) => fs.readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && re.test(e.name)).map((e) => path.join(e.parentPath, e.name));

test("messages, replies, edits, reactions, pins and removal reach every client; history is never rewritten", async () => {
  const root = nas(), a = client(root, "A"), b = client(root, "B"); await settle(a, b);
  const id = a.send({ conv: "team", text: "Hello नमस्ते" }); await settle(a, b); assert.deepEqual(await texts(b), ["Hello नमस्ते"]);
  const all = files(path.join(root, "Conversations"), /^\d{9}\.json$/), before = all.map((f) => fs.readFileSync(f, "utf8"));
  b.send({ conv: "team", text: "Reply", reply: id }); b.act({ id, type: "react", emoji: "👍", on: true }); a.act({ id, type: "edit", text: "Hello again" }); a.act({ id, type: "pin", on: true }); await settle(a, b);
  const v = await b.messages({ conv: "team" }), m = v.messages[0]; assert.equal(m.text, "Hello again"); assert.ok(m.edited); assert.deepEqual(m.reactions, { "👍": ["B"] }); assert.equal(v.quotes[id].text, "Hello again"); assert.equal(b.pinned("team").length, 1);
  assert.throws(() => b.act({ id, type: "edit", text: "x" }), { code: "PERMISSION_REQUIRED" }); assert.throws(() => b.act({ id, type: "remove" }), { code: "PERMISSION_REQUIRED" });
  a.act({ id, type: "remove" }); await settle(a, b); const r = (await b.messages({ conv: "team" })).messages[0]; assert.equal(r.removed, true); assert.equal(r.text, ""); assert.equal(r.removedBy, "Employee A");
  assert.deepEqual(all.map((f) => fs.readFileSync(f, "utf8")), before);
});
test("published, received and read are separate and come from real receipts", async () => {
  const root = nas(), a = client(root, "A"), b = client(root, "B"); await settle(a, b); const id = a.send({ conv: "team", text: "One" });
  assert.equal((await a.messages({ conv: "team" })).messages[0].state, "queued"); await a.sync(); assert.equal((await a.messages({ conv: "team" })).messages[0].state, "published");
  await settle(b); await settle(b); assert.equal((await a.messages({ conv: "team" })).messages[0].state, "received"); assert.equal(b.state().conversations.find((c) => c.id === "team").unread, 1);
  b.seen({ conv: "team" }); await settle(b); const m = (await a.messages({ conv: "team" })).messages[0]; assert.equal(m.state, "read"); assert.deepEqual(a.info(id).people.map((p) => [p.id, p.read]), [["B", true]]);
  b.seen({ conv: "team", from: id }); assert.equal(b.state().conversations.find((c) => c.id === "team").unread, 1);
});
test("concurrent processes publish without loss, duplicates or damage, and agree on the order", async () => {
  const root = nas(), N = 6, EACH = 60, code = path.join(temp("w"), "w.cjs");
  fs.writeFileSync(code, `const {Connect}=require(${JSON.stringify(require.resolve("../../electron/workspace/connect-engine.cjs"))});const [,,root,id,n,db]=process.argv;const c=new Connect({root,db,key:Buffer.alloc(32,1),deviceKey:"d"+id,cache:db+"f",me:{id,name:"E"+id,role:"HO",device:"P"+id}});(async()=>{await c.sync({full:true});for(let i=0;i<n;i++){c.send({conv:"team",text:id+":"+i});if(i%5===0)await c.sync();}
    const t=Date.now();const count=()=>c.one("SELECT COUNT(*) n FROM ev WHERE type='msg' AND ok=1").n;while(count()<${N * EACH}&&Date.now()-t<60000){await c.sync({full:true});await new Promise(r=>setTimeout(r,50));}
    const order=c.all("SELECT id FROM ev WHERE type='msg' ORDER BY lam,id").map(r=>r.id).join();process.send({n:count(),h:require("crypto").createHash("sha256").update(order).digest("hex"),gaps:c.one("SELECT COUNT(*) n FROM gap").n});process.exit(0)})().catch(e=>{console.error(e);process.exit(1)});`);
  const got = await Promise.all(Array.from({ length: N }, (_, i) => new Promise((ok, no) => { const p = fork(code, [root, String(i), String(EACH), path.join(temp("db"), "c.db")]); p.on("message", ok); p.on("exit", (c) => c && no(Error("exit " + c))); })));
  assert.deepEqual(got.map((g) => g.n), Array(N).fill(N * EACH)); assert.equal(new Set(got.map((g) => g.h)).size, 1); assert.deepEqual(got.map((g) => g.gaps), Array(N).fill(0));
  const list = files(path.join(root, "Conversations"), /^\d{9}\.json$/).map((f) => JSON.parse(fs.readFileSync(f, "utf8"))); assert.equal(new Set(list.map((e) => e.id)).size, N * EACH); assert.equal(files(path.join(root, "Staging"), /./).length, 0);
});
test("a crash before or after publication never loses or repeats a message", async () => {
  for (const at of ["staged", "published"]) {
    const root = nas(), dir = temp("cr"), a = client(root, "A", { dir }); await a.sync(); a.crash = (s) => { if (s === at) throw Object.assign(Error("crash"), { code: "SIMULATED" }); };
    const id = a.send({ conv: "team", text: "Important" }); await assert.rejects(a.sync()); a.db.close();
    const again = client(root, "A", { dir }); await settle(again); const m = (await again.messages({ conv: "team" })).messages; assert.deepEqual(m.map((x) => [x.id, x.state]), [[id, "published"]], at);
    const b = client(root, "B"); await settle(b); assert.deepEqual(await texts(b), ["Important"], at);
  }
});
test("offline: messages wait on this computer, the share is never recreated, and everything is sent later", async () => {
  const root = nas(), up = path.dirname(root), a = client(root, "A"), b = client(root, "B"); await settle(a, b);
  fs.renameSync(up, up + "-off"); await a.sync(); assert.equal(a.online, false); a.send({ conv: "team", text: "Written offline" }); await a.sync(); assert.equal(fs.existsSync(up), false); assert.equal(a.state().waiting, 1);
  await assert.rejects(a.attach({ path: __filename }), { code: "NAS_OFFLINE" }); const dir = a.dir; a.db.close(); const c = client(root, "A", { dir }); await c.sync(); assert.equal(c.state().waiting, 1, "kept after a restart");
  fs.renameSync(up + "-off", up); await settle(c, b); assert.equal(c.state().online, true); assert.deepEqual(await texts(b), ["Written offline"]); assert.equal(c.state().waiting, 0);
});
test("a new computer or a lost local store continues the same history without conflict", async () => {
  const root = nas(), a = client(root, "A"); await a.sync(); for (const t of ["1", "2", "3"]) a.send({ conv: "team", text: t }); await settle(a); a.db.close();
  const b = client(root, "A", { device: "pc-A" }); b.send({ conv: "team", text: "4" }); await settle(b); assert.deepEqual(await texts(b), ["1", "2", "3", "4"]);
  const other = client(root, "A", { device: "laptop" }); await settle(other); other.send({ conv: "team", text: "5" }); await settle(other, b); assert.deepEqual(await texts(b), ["1", "2", "3", "4", "5"]);
});
test("damaged, missing, altered, duplicated and forged events are contained and reported", async () => {
  const root = nas(), a = client(root, "A"), b = client(root, "B"); await settle(a, b); for (let i = 1; i <= 6; i++) a.send({ conv: "team", text: "m" + i }); await settle(a);
  const f = files(path.join(root, "Conversations", "team", "events", a.stream), /json$/).sort();
  fs.writeFileSync(f[1], "{broken"); fs.rmSync(f[2]); const e = JSON.parse(fs.readFileSync(f[3], "utf8")); e.body.text = "changed"; fs.writeFileSync(f[3], JSON.stringify(e));
  for (let i = 0; i < 25; i++) await b.sync({ full: true }); assert.deepEqual(await texts(b), ["m1", "m5", "m6"]); const h = await b.health(); assert.deepEqual(h.gaps.map((g) => [g.seq, g.reason]).sort(), [[2, "damaged"], [3, "missing"], [4, "damaged"]]);
  // B writes into A's stream directory under A's name: the number is taken or the owner does not match.
  const s = b.stream, forged = { v: 1, id: crypto.randomUUID(), conv: "team", log: "events", stream: s, seq: 1, lam: 99, type: "msg", user: "A", name: "Employee A", role: "SUPER_ADMIN", device: "x", at: Date.now(), prev: "", body: { text: "forged" } }; forged.hash = crypto.createHash("sha256").update(JSON.stringify(forged)).digest("hex");
  const d = b.slot("team", "events", s, 1); fs.mkdirSync(path.dirname(d), { recursive: true }); fs.writeFileSync(d, JSON.stringify(forged)); b.heads["team/events"] = 1; await b.beat(); await b.ring(); await settle(a); assert.ok(!(await texts(a)).includes("forged"));
});
test("missing events are restored exactly from any computer that read them", async () => {
  const root = nas(), a = client(root, "A"), b = client(root, "B"); await settle(a, b); for (let i = 0; i < 5; i++) a.send({ conv: "team", text: "r" + i }); await settle(a, b);
  const f = files(path.join(root, "Conversations", "team", "events", a.stream), /json$/).sort(), was = fs.readFileSync(f[2], "utf8"); fs.rmSync(f[2]); const r = await b.verify({ repair: true }); assert.equal(r.missing, 1); assert.equal(r.restored, 1); assert.equal(fs.readFileSync(f[2], "utf8"), was);
  const to = temp("bk"), k = await b.backup({ dest: to }); assert.equal(k.failed.length, 0); assert.equal(k.copied, 5); assert.equal((await b.backup({ dest: to })).same, 5);
});
test("groups: only members read them, and a removed member loses the local copy", async () => {
  const root = nas(), a = client(root, "A"), b = client(root, "B"), c = client(root, "C"); await settle(a, b, c); const g = a.create({ name: "HR Team", members: ["B"] }); await settle(a, b, c); a.send({ conv: g, text: "Private to HR" }); await settle(a, b, c);
  assert.deepEqual(await texts(b, g), ["Private to HR"]); assert.ok(!c.state().conversations.some((x) => x.id === g)); await assert.rejects(c.messages({ conv: g }), { code: "NOT_AUTHORISED" }); assert.throws(() => c.send({ conv: g, text: "x" }), { code: "NOT_AUTHORISED" }); assert.equal(c.one("SELECT COUNT(*) n FROM ev WHERE conv=? AND log='events'", g).n, 0); assert.equal(c.search({ q: "private" }).messages.length, 0);
  // A client that ignores the rules: its event is stored on the NAS but nobody accepts it.
  c.queue(g, "msg", { text: "intruder", files: [], mentions: [] }); c.flush = async function () { for (const row of this.all("SELECT * FROM outbox")) { const { e } = await this.write(row.conv, row.log, this.parse(row)); this.heads[row.conv + "/" + row.log] = e.seq; this.headsDirty = true; this.run("DELETE FROM outbox"); } }; await settle(c, a, b); assert.deepEqual(await texts(a, g), ["Private to HR"]);
  c.queue(g, "member", { add: [{ id: "C", name: "C" }] }); await settle(c, a, b); assert.equal(a.details(g).members.length, 2, "a non-member cannot add itself");
  assert.throws(() => b.change({ conv: g, add: ["C"] }), { code: "PERMISSION_REQUIRED" }); assert.throws(() => a.change({ conv: g, remove: ["A"] }), { code: "LAST_ADMIN" });
  a.change({ conv: g, remove: ["B"] }); await settle(a, b); assert.ok(!b.state().conversations.some((x) => x.id === g)); assert.equal(b.one("SELECT COUNT(*) n FROM ev WHERE conv=? AND log='events'", g).n, 0);
  a.change({ conv: g, add: ["B"] }); await settle(a, b); assert.deepEqual(await texts(b, g), ["Private to HR"]);
});
test("announcements: only a Super Admin publishes, and acknowledgement needs the employee", async () => {
  const root = nas(), s = client(root, "S", { role: "SUPER_ADMIN" }), b = client(root, "B"); await settle(s, b); assert.throws(() => b.send({ conv: "announcements", text: "x" }), { code: "PERMISSION_REQUIRED" }); assert.throws(() => b.create({ name: "N", kind: "announce" }), { code: "PERMISSION_REQUIRED" });
  const id = s.send({ conv: "announcements", title: "Holiday", text: "Office closed", important: true }); await settle(s, b); b.seen({ conv: "announcements" }); await settle(b, s); assert.equal(s.info(id).people[0].ack, 0); b.act({ id, type: "ack" }); await settle(b, s); assert.ok(s.info(id).people[0].ack > 0); assert.equal(notices(b)[0].kind, "announcement");
});
test("clock errors: the NAS clock is used and the order does not depend on computers' clocks", async () => {
  const root = nas(), a = client(root, "A", { clock: () => Date.now() - 3 * 3600000 }), b = client(root, "B"); await settle(a, b); assert.ok(Math.abs(a.offset - 3 * 3600000) < 5000); a.send({ conv: "team", text: "first" }); await settle(a, b); b.send({ conv: "team", text: "second" }); await settle(b, a); assert.deepEqual(await texts(a), ["first", "second"]); const at = (await b.messages({ conv: "team" })).messages[0].at; assert.ok(Math.abs(at - Date.now()) < 60000);
  assert.ok(b.people().every((p) => p.state === "available")); let t = Date.now(); const later = client(root, "C", { clock: () => t }); await later.sync({ full: true }); later.offset = 0; t += 10 * 60000; assert.equal(later.people().find((p) => p.id === "B").state, "offline", "an old heartbeat is not shown as online");
});
test("files: verified copies stored once, versions, references, changes, cancellation and blocked types", async () => {
  const root = nas(), a = client(root, "A"), b = client(root, "B"); await settle(a, b); const d = temp("src"), f = path.join(d, "Report é.bin"); fs.writeFileSync(f, crypto.randomBytes(5 * 1048576)); const h = await hashFile(f);
  const x = await a.attach({ path: f }), y = await a.attach({ path: f, name: "Same content.bin" }); assert.equal(x.sha, h); assert.equal(files(path.join(root, "Attachments"), /./).length, 1); const m = a.send({ conv: "team", text: "", files: [x, y] }); await settle(a, b);
  const got = await b.fetch({ message: m, file: x.id }); assert.equal(await hashFile(got), h); assert.equal(path.basename(got), "Report é.bin"); await assert.rejects(b.fetch({ message: m, file: crypto.randomUUID() }), { code: "NOT_FOUND" });
  fs.writeFileSync(f, "v2"); const v = await a.attach({ path: f, versionOf: x.id }); a.send({ conv: "team", text: "Corrected", files: [v] }); await settle(a, b); assert.equal(b.files()[0].versions, 2);
  const ref = await a.attach({ path: f, mode: "ref" }), r = a.send({ conv: "team", text: "ref", files: [ref] }); await settle(a, b); assert.equal((await b.inspect({ message: r, file: ref.id })).status, "available"); fs.writeFileSync(f, "v3 is longer"); assert.equal((await b.inspect({ message: r, file: ref.id })).status, "changed"); b.checked = null; await assert.rejects(b.fetch({ message: r, file: ref.id }), { code: "FILE_CHANGED" }); fs.rmSync(f); assert.equal((await b.inspect({ message: r, file: ref.id })).status, "missing");
  const stored = files(path.join(root, "Attachments"), new RegExp(h))[0], bytes = fs.readFileSync(stored); bytes[99] ^= 1; fs.writeFileSync(stored, bytes); const c = client(root, "C"); await settle(c); await assert.rejects(c.fetch({ message: m, file: x.id }), { code: "INTEGRITY_FAILED" }); assert.equal(files(c.cache, /./).length, 0); assert.deepEqual((await c.verify()).filesDamaged.length, 1);
  await assert.rejects(a.attach({ path: __filename, name: "tool.exe" }), { code: "FILE_BLOCKED" }); await assert.rejects(client(root, "D", { limits: { fileBytes: 10 } }).attach({ path: __filename }), { code: "TOO_LARGE" });
  const big = path.join(d, "big.bin"); fs.writeFileSync(big, Buffer.alloc(60 * 1048576, 5)); const p = a.attach({ path: big }); p.catch(() => {}); await new Promise((ok) => setTimeout(ok, 15)); a.cancelMove(a.moves().find((t) => t.name === "big.bin").id); await assert.rejects(p, { code: "CANCELLED" }); assert.equal(files(path.join(root, "Staging"), /./).length, 0); assert.equal(files(path.join(root, "Attachments"), /./).length, 2);
});
test("tasks and reviews: rights, status history, reminders and real reviewer identity", async () => {
  const root = nas(), a = client(root, "A"), b = client(root, "B"), c = client(root, "C"); await settle(a, b, c); const today = new Date(); const due = today.getFullYear() + "-" + String(today.getMonth() + 1).padStart(2, "0") + "-" + String(today.getDate()).padStart(2, "0");
  const id = a.addTask({ conv: "team", title: "Check lot 12", assignee: "B", due }); await settle(a, b, c); assert.equal(notices(b).at(-1).kind, "task"); assert.throws(() => c.setTask({ id, status: "done" }), { code: "PERMISSION_REQUIRED" }); b.remind(); b.remind(); assert.equal(notices(b).filter((n) => n.kind === "due").length, 1);
  b.setTask({ id, status: "progress" }); b.setTask({ id, status: "done" }); await settle(b, a); const t = a.task(id); assert.equal(t.status, "done"); assert.ok(t.done); assert.equal(t.notes.length, 2); assert.equal(a.tasks().length, 1);
  c.queue("team", "task.set", { status: "cancelled" }, id); await settle(c, a); assert.equal(a.task(id).status, "done", "a change without the right to make it is ignored");
  const f = path.join(temp("rv"), "Letter.pdf"); fs.writeFileSync(f, "x"); const r = a.addTask({ conv: "team", title: "Approve letter", assignee: "B", kind: "review", file: await a.attach({ path: f }) }); await settle(a, b); assert.throws(() => a.setTask({ id: r, decision: "approved" }), { code: "PERMISSION_REQUIRED" }); assert.throws(() => b.setTask({ id: r, decision: "rejected" }), { code: "INPUT" }); b.setTask({ id: r, decision: "approved" }); await settle(b, a); const d = a.task(r).decisions[0]; assert.equal(d.user, "B"); assert.equal(d.sha, a.task(r).file.sha); assert.equal(notices(a).at(-1).kind, "decision");
  assert.equal(a.search({ q: "Find the latest approved report" }).tasks.length, 1); assert.equal(a.search({ q: "approved letter" }).tasks.length, 1);
});
test("search understands plain phrases, and the local store holds no readable text", async () => {
  const root = nas(), a = client(root, "A", { name: "Asha Patil" }), b = client(root, "B"); await settle(a, b); a.send({ conv: "team", text: "Enrollment letters for lot nineteen are ready" }); const f = path.join(temp("s"), "Lot 19.xlsx"); fs.writeFileSync(f, "x"); a.send({ conv: "team", text: "", files: [await a.attach({ path: f })] }); await settle(a, b);
  assert.equal(b.search({ q: "enrollment" }).messages.length, 1); assert.equal(b.search({ q: "Find Excel files shared today" }).files.length, 1); assert.equal(b.search({ q: "excel files shared yesterday" }).files.length, 0); assert.equal(b.search({ q: "files from asha" }).files.length, 1); assert.deepEqual(readQuery("find pdf files shared last month", [], Date.now()).labels, ["Last month", "PDF"]);
  b.db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); const raw = fs.readdirSync(b.dir).filter((x) => x.startsWith("c.db")).map((x) => fs.readFileSync(path.join(b.dir, x)).toString("latin1")).join(""); assert.ok(!/nineteen|Asha|Lot 19/.test(raw));
  const none = new Connect({ root, db: path.join(b.dir, "plain.db"), deviceKey: "z", cache: b.dir, me: { id: "Z", name: "Z", role: "HO", device: "z" } }); open.push(none); assert.equal(fs.existsSync(path.join(b.dir, "plain.db")), false, "nothing is kept on disk without a protected key");
});
test("mute, do not disturb and quiet history", async () => {
  const root = nas(), a = client(root, "A"), b = client(root, "B"); await settle(a); a.send({ conv: "team", text: "old" }); await settle(a); await new Promise((ok) => setTimeout(ok, 5)); const late = client(root, "L"); await settle(late); assert.equal(late.state().conversations[0].unread, 0); assert.equal(notices(late).length, 0);
  await settle(b); b.pref({ conv: "team", mute: true }); a.send({ conv: "team", text: "x" }); await settle(a, b); assert.equal(notices(b).at(-1).quiet, true); a.send({ conv: "team", text: "you", mentions: ["B"] }); await settle(a, b); assert.equal(notices(b).at(-1).quiet, false); await b.setStatus("dnd"); a.send({ conv: "team", text: "you", mentions: ["B"] }); await settle(a, b); assert.equal(notices(b).at(-1).quiet, true); assert.equal(a.people().find((p) => p.id === "B").state, "dnd");
});
