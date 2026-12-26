"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const { temp } = require("./helpers.cjs"), { Scheduler, fill } = require("../../electron/workspace/wa-engine.cjs"), { createWhatsApp } = require("../../electron/workspace/whatsapp.cjs");
const T = (d, h, m = 0) => new Date(2026, 11, d, h, m).getTime(); // 21 December 2026 is a Monday
const ALL = [0, 1, 2, 3, 4, 5, 6];
function make(o = {}) {
  const x = { now: T(21, 8), sent: [], logs: [], notes: [], file: o.file || path.join(temp("wa"), "a.bin"), online: true, reply: () => "sent" };
  x.driver = { ready: async () => { if (x.down) throw Error(x.down); }, send: async (g, t) => { x.sent.push([g, t]); return x.reply(g); } };
  x.open = () => (x.s = new Scheduler({ file: x.file, driver: x.driver, clock: () => x.now, gap: 1, log: (r) => x.logs.push(r), notify: (n) => x.notes.push(n), allowed: async () => { if (!x.online) throw Error("offline"); }, ...o }));
  x.to = async (t) => { x.now = t; await x.s.tick(); await x.s.work(); };
  x.open(); x.s.agree(); return x;
}
const daily = { name: "Reminder", text: "Good morning", groups: ["A", "B"], time: "09:00", days: ALL };
const states = (r) => r.groups.map((g) => g.state).join();

test("a daily message goes out once a day at its time, to every chosen group", async () => {
  const x = make(); x.s.put(daily); assert.equal(x.s.view().messages[0].next, T(21, 9));
  await x.to(T(21, 8, 59)); assert.equal(x.sent.length, 0);
  await x.to(T(21, 9)); await x.to(T(21, 9) + 5000); await x.to(T(21, 9, 10)); assert.deepEqual(x.sent, [["A", "Good morning"], ["B", "Good morning"]]);
  await x.to(T(22, 9)); assert.equal(x.sent.length, 4); assert.equal(states(x.s.data.runs[0]), "sent,sent"); assert.equal(x.s.view().messages[0].next, T(23, 9));
});
test("weekdays, one date, date text and switching off", async () => {
  const x = make(); const a = x.s.put({ ...daily, text: "{day} {date}", groups: ["W"], days: [2] }); x.s.put({ ...daily, groups: ["O"], date: "2026-12-23" });
  await x.to(T(21, 9)); assert.equal(x.sent.length, 0); await x.to(T(22, 9)); assert.deepEqual(x.sent, [["W", "Tuesday 22/12/2026"]]);
  await x.to(T(23, 9)); await x.to(T(24, 9)); assert.equal(x.sent.length, 2); assert.equal(x.s.view().messages.find((m) => m.date).on, false);
  x.s.toggle(a, false); await x.to(T(29, 9)); assert.equal(x.sent.length, 2); assert.equal(x.s.active(), false); assert.equal(fill("a", new Date()), "a");
});
test("a late start sends within the delay, otherwise lists the message as missed and offers it by hand", async () => {
  const x = make(); x.s.put(daily); x.s.close(); x.now = T(21, 9, 10); x.open(); await x.to(x.now); assert.equal(x.sent.length, 2);
  x.s.close(); x.now = T(22, 11); x.open(); await x.to(x.now); await x.to(x.now); assert.equal(x.sent.length, 2); assert.equal(x.s.data.runs.length, 2); assert.equal(x.s.data.runs[0].kind, "missed"); assert.match(x.notes.at(-1).title, /missed/);
  x.s.start("", { retry: x.s.data.runs[0].id }); await x.s.work(); assert.equal(x.sent.length, 4);
});
test("saving or editing after the time never sends for the past", async () => {
  const x = make(); x.now = T(21, 10); const id = x.s.put(daily); await x.to(T(21, 10, 1)); assert.equal(x.sent.length, 0); assert.equal(x.s.view().messages[0].next, T(22, 9));
  await x.to(T(22, 9)); x.now = T(22, 9, 1); x.s.put({ ...daily, id, text: "Changed" }); await x.to(T(22, 9, 2)); assert.equal(x.sent.length, 2);
});
test("without internet or a valid account nothing is sent; it goes out when the connection returns in time", async () => {
  const x = make(); x.s.put(daily); x.online = false; await x.to(T(21, 9)); assert.equal(x.sent.length, 0); x.online = true; await x.to(T(21, 9, 5)); assert.equal(x.sent.length, 2);
});
test("a crash while sending repeats nothing", async () => {
  const x = make(); x.s.put({ ...daily, groups: ["A", "B", "C"] }); let hang; x.reply = (g) => (g === "B" ? new Promise((r) => (hang = r)) : "sent");
  x.now = T(21, 9); await x.s.tick(); while (!hang) await new Promise((r) => setTimeout(r, 2));
  const copy = path.join(temp("wa"), "b.bin"); fs.copyFileSync(x.file, copy); // the disk at the moment of the crash
  const y = make({ file: copy }); y.now = T(21, 9, 1); await y.to(y.now); assert.equal(y.sent.length, 0); assert.equal(states(y.s.data.runs[0]), "sent,unsure,failed");
  x.s.close(); const saved = JSON.parse(fs.readFileSync(x.file)); assert.equal(states(saved.runs[0]), "sent,unsure,failed"); hang("sent"); await new Promise((r) => setTimeout(r, 10)); assert.deepEqual(JSON.parse(fs.readFileSync(x.file)), saved); assert.equal(x.sent.length, 2);
});
test("retry covers only groups that surely got nothing; unclear groups are never repeated", async () => {
  const x = make(); x.s.put({ ...daily, groups: ["A", "B", "C"] }); x.reply = (g) => { if (g === "B") throw Error("No chat"); return g === "C" ? "unsure" : "sent"; };
  await x.to(T(21, 9)); assert.equal(states(x.s.data.runs[0]), "sent,failed,unsure"); x.reply = () => "sent"; x.sent.length = 0; x.s.start("", { retry: x.s.data.runs[0].id }); await x.s.work(); assert.deepEqual(x.sent.map((s) => s[0]), ["B"]);
});
test("a broken page or a missing link stops the whole run with the reason; stop works between groups", async () => {
  const x = make(); x.s.put(daily); x.reply = () => { throw Object.assign(Error("Changed page"), { fatal: true }); }; await x.to(T(21, 9)); assert.equal(x.sent.length, 1); assert.ok(x.s.data.runs[0].groups.every((g) => g.note === "Changed page"));
  x.down = "Not linked"; await x.to(T(22, 9)); assert.equal(x.sent.length, 1); assert.equal(x.s.data.runs[0].groups[1].note, "Not linked"); assert.match(x.notes.at(-1).title, /attention/);
  x.down = ""; x.reply = () => (x.s.stop(), "sent"); await x.to(T(23, 9)); assert.equal(states(x.s.data.runs[0]), "sent,failed");
});
test("wrong input is refused, and nothing can be planned before the notice is accepted", () => {
  const x = make(), no = (o, re) => assert.throws(() => x.s.put({ ...daily, ...o }), re);
  no({ text: " " }, /Write/); no({ groups: [] }, /group/); no({ time: "25:00" }, /time/); no({ days: [] }, /day/); no({ date: "2026-12-01" }, /passed/); no({ groups: Array.from({ length: 101 }, (_, i) => "g" + i) }, /100/); no({ id: "gone" }, /deleted/);
  const y = make(); y.s.data.agreed = 0; assert.throws(() => y.s.put(daily), /notice/); const id = y.s.put({ text: "Draft", groups: ["A"] }); assert.throws(() => y.s.start(id), /notice/);
});
test("an unreadable file is kept, not overwritten", () => { const file = path.join(temp("wa"), "c.bin"); fs.writeFileSync(file, "broken"); const x = make({ file }); assert.equal(x.s.view().damaged, true); assert.equal(fs.readdirSync(path.dirname(file)).filter((f) => /unreadable/.test(f)).length, 1); });
test("each employee has own messages, text is sealed on disk, and the audit log holds no message text", async () => {
  const dir = temp("wa"), log = []; let me = { id: "one", role: "HO" }; const protect = { seal: (t) => Buffer.from(t).map((b) => b ^ 90), open: (b) => Buffer.from(b).map((x) => x ^ 90).toString() };
  const w = createWhatsApp({ dir, protect, audit: { write: (r) => log.push(r) }, emit() {}, who: () => me, current: async () => me, can: () => true, ui: { confirm: async () => true, whatsapp: () => ({ state: () => "ready", ready: async () => {}, send: async () => "sent", close() {} }) } }), call = (op, a = {}) => w.ops["whatsapp." + op][1](a);
  assert.ok(Object.values(w.ops).every(([p]) => p === "whatsapp")); call("agree"); const id = call("save", { name: "Greeting", text: "Private words", groups: ["A"] }); await call("send", { id }); while (w.busy()) await new Promise((r) => setTimeout(r, 5));
  assert.equal(log.at(-1).count, 1); assert.doesNotMatch(JSON.stringify(log), /Private words/); for (const f of fs.readdirSync(path.join(dir, "whatsapp"))) assert.doesNotMatch(fs.readFileSync(path.join(dir, "whatsapp", f), "latin1"), /Private words/);
  me = { id: "two", role: "HO" }; assert.equal(call("state").messages.length, 0); me = { id: "one", role: "HO" }; assert.equal(call("state").messages.length, 1); w.close();
});
test("bulk list: numbers, headers, duplicates; every person gets their own text; no unfilled column leaves", async () => {
  const { phone, readPeople } = require("../../electron/workspace/wa-people.cjs"), X = require("xlsx");
  for (const [a, b] of [[9800000001, "919800000001"], ["098000 00001", "919800000001"], ["+91-98000-00001", "919800000001"], ["919800000001", "919800000001"], ["+1 202 555 0100", "12025550100"], ["1234567890", ""], ["+91 123", ""], ["98000abc", ""], ["9800000001 / 9800000002", ""], ["", ""]]) assert.equal(phone(a), b, String(a));
  const file = path.join(temp("wa"), "l.xlsx"), write = (rows) => { const b = X.utils.book_new(); X.utils.book_append_sheet(b, X.utils.aoa_to_sheet(rows)); fs.writeFileSync(file, X.write(b, { type: "buffer", bookType: "xlsx" })); };
  write([["Batch list"], [], ["Company", "Name", "Mobile No"], ["Motors", "Arjun Test", 9800000001], ["", "Kavita Test", 9800000002], ["Motors", "Bad", 5]]); const l = readPeople(file); assert.deepEqual(l.people.map((p) => [p.name, p.phone]), [["Arjun Test", "919800000001"], ["Kavita Test", "919800000002"]]); assert.deepEqual(l.skipped, [{ row: 6, why: "The mobile number is not valid" }]);
  write([["Name"], ["A"]]); assert.throws(() => readPeople(file), /Mobile/); write([["Mobile"], ...Array.from({ length: 201 }, (_, i) => [9800000000 + i])]); assert.throws(() => readPeople(file), /200/);
  const x = make(), m = { name: "B", text: "Dear {name}, {day}", people: l.people }; assert.throws(() => x.s.put({ ...m, text: "{Company}" }), /Kavita Test/); assert.throws(() => x.s.put({ ...m, text: "{Roll}" }), /no value/); assert.throws(() => x.s.put({ ...m, time: "09:00", days: ALL }), /once/);
  const id = x.s.put({ ...m, time: "09:00", date: "2026-12-21" }); x.reply = (n) => { if (n === "Kavita Test") throw Error("no"); return "sent"; }; await x.to(T(21, 9)); assert.deepEqual(x.sent.map((s) => s[1]), ["Dear Arjun Test, Monday", "Dear Kavita Test, Monday"]);
  x.sent.length = 0; x.reply = () => "sent"; x.s.start("", { retry: x.s.data.runs[0].id }); await x.s.work(); assert.deepEqual(x.sent, [["Kavita Test", "Dear Kavita Test, Monday"]]); assert.ok(id);
});
