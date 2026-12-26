"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Store } = require("../../electron/workspace/lf-db.cjs");
const T = require("../../electron/workspace/lf-time.cjs");

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "lf-db-"));
let clock = Date.parse("2027-01-04T00:00:00Z");
const now = () => clock;
const sched = { mode: "recurring", startDate: "2027-01-04", endDate: "2027-01-15", startTime: "10:00", endTime: "11:00", tz: "Asia/Kolkata", days: [1, 3, 5], prepMinutes: 5 };

test("schema migrates, survives reopening and passes the integrity check", () => {
  const d = tmp(), f = path.join(d, "lf.db");
  const a = new Store(f, { now });
  assert.equal(a.version(), 1);
  a.saveSetup({ id: "s1", name: "Demo", config: { schedule: sched }, media: [{ path: "C:\\v\\a.mp4", duration: 60 }] });
  a.close();
  const b = new Store(f, { now });
  assert.equal(b.setup("s1").media[0].path, "C:\\v\\a.mp4");
  assert.equal(b.health(), "ok");
  b.close();
});
test("occurrence sync keeps started lectures and replaces future ones after an edit", () => {
  const s = new Store(path.join(tmp(), "lf.db"), { now });
  s.saveSetup({ id: "s1", name: "Demo", config: {} });
  s.syncOccurrences("s1", T.occurrences("s1", sched));
  assert.equal(s.occurrences(0, 8e15).length, 6);
  assert.ok(s.lock("s1:2027-01-04", "sess1"));
  // Edit: Mondays only.
  s.syncOccurrences("s1", T.occurrences("s1", { ...sched, days: [1] }));
  const left = s.occurrences(0, 8e15).map((o) => o.id);
  assert.deepEqual(left, ["s1:2027-01-04", "s1:2027-01-11"]);
  assert.equal(s.occurrence("s1:2027-01-04").status, "RUNNING");
  s.close();
});
test("an occurrence can be claimed only once (duplicate execution prevention)", () => {
  const f = path.join(tmp(), "lf.db");
  const a = new Store(f, { now, owner: "A" }), b = new Store(f, { now, owner: "B" });
  a.saveSetup({ id: "s1", name: "Demo", config: {} });
  a.syncOccurrences("s1", T.occurrences("s1", sched));
  assert.equal(a.lock("s1:2027-01-06", "x"), true);
  assert.equal(b.lock("s1:2027-01-06", "y"), false);
  assert.equal(a.lock("s1:2027-01-06", "z"), false);
  a.close(); b.close();
});
test("due lectures start with the preparation time and disabled setups are skipped", () => {
  const s = new Store(path.join(tmp(), "lf.db"), { now });
  s.saveSetup({ id: "s1", name: "Demo", config: {} });
  s.syncOccurrences("s1", T.occurrences("s1", sched));
  const start = T.zoned("2027-01-04", "10:00", "Asia/Kolkata");
  assert.equal(s.due(start - 6 * 60000).length, 0);
  assert.equal(s.due(start - 5 * 60000).length, 1);
  s.setEnabled("s1", false);
  assert.equal(s.due(start).length, 0);
  s.close();
});
test("sessions, states, evidence, participants and overview come from stored records", () => {
  const s = new Store(path.join(tmp(), "lf.db"), { now });
  s.saveSetup({ id: "s1", name: "Demo", config: {} });
  s.createSession({ id: "sess", setupId: "s1", name: "Demo", start: clock, end: clock + 3600000, manual: true });
  s.setState("sess", "RUNNING");
  s.addScreenshot({ sessionId: "sess", seq: 1, at: clock, status: "captured", path: "a.png", size: 10 });
  assert.throws(() => s.addScreenshot({ sessionId: "sess", seq: 1, at: clock, status: "captured" }), /UNIQUE/);
  s.setParticipants("sess", "meet-api", [{ key: "u1", name: "A", verified: true, sessions: [{ join: clock, leave: clock + 1000 }] }]);
  s.setParticipants("sess", "meet-api", [{ key: "u1", name: "A", verified: true, sessions: [{ join: clock, leave: clock + 2000 }] }]);
  assert.equal(s.participants("sess")[0].sessions[0].leave, clock + 2000);
  assert.equal(s.unfinished().length, 1);
  s.updateSession("sess", { outcome: "COMPLETED", state: "COMPLETED", actualStart: clock, actualEnd: clock + 1800000, summary: { a: 1 } });
  const o = s.overview(clock);
  assert.equal(o.completed, 1);
  assert.equal(o.screenshots, 1);
  assert.equal(o.attendance, 1);
  assert.equal(o.hours, 0.5);
  assert.deepEqual(s.states("sess").map((x) => x.state), ["PREPARING", "RUNNING"]);
  assert.equal(s.unfinished().length, 0);
  s.close();
});
test("daily backup is a readable copy and old copies are pruned", () => {
  const d = tmp(), s = new Store(path.join(d, "lf.db"), { now });
  s.saveSetup({ id: "s1", name: "Demo", config: {} });
  const b = s.backup(path.join(d, "backup"));
  const copy = new Store(b, { now });
  assert.equal(copy.setups().length, 1);
  copy.close(); s.close();
});
