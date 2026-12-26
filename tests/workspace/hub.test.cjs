"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const { temp, letter } = require("./helpers.cjs");
const { Hub, simhash, distance } = require("../../electron/workspace/hub-index.cjs"), { Access } = require("../../electron/workspace/access.cjs");
const put = (f, b) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b); return f; };
const setup = async () => {
  const nas = temp("nas"), ws = path.join(nas, "WILP USER 9", "DMCFS DataHub"); fs.mkdirSync(path.join(ws, "Backups"), { recursive: true }); const u = (...p) => path.join(nas, ...p);
  put(u("WILP USER 2", "Lot 12", "DMCFSJU90001.pdf"), await letter()); put(u("WILP USER 2", "copy.pdf"), fs.readFileSync(u("WILP USER 2", "Lot 12", "DMCFSJU90001.pdf"))); put(u("WILP USER 3", "DMCFSJU90002.pdf"), await letter({ id: "DMCFSJU90002", name: "MEERA OTHER SAMPLE" }));
  put(u("WILP USER 3", "नोंदी.txt"), "प्रशिक्षणार्थी यादी Maxess Code: MX20455"); put(u("WILP USER 3", "bad.pdf"), "%PDF-1.4 broken"); put(u("WILP USER 1", "secret.pdf"), await letter({ id: "DMCFSJU99999", name: "HIDDEN PERSON" })); put(path.join(ws, "Backups", "old.txt"), "backup text"); put(u("WILP USER 3", "~$lock.docx"), "x");
  const X = require("exceljs"), wb = new X.Workbook(); wb.addWorksheet("S").addRows([["Company", "Student", "Enrolment No"], ["Test Motors", "ARJUN", "DMCFSJU90001"], ["Plant 7", "", 445566]]); await wb.xlsx.writeFile(u("WILP USER 3", "master.xlsx"));
  const access = new Access({ nasRoot: nas, workspace: ws, restricted: ["WILP USER 1"] }), file = path.join(temp("db"), "index.db"); return { nas, u, ws, access, file, hub: new Hub({ file, access }) };
};
test("scan, search, identifiers, masking and restricted folders", async () => {
  const { nas, u, hub, access } = await setup(), s = await hub.scan(nas); assert.equal(s.state, "completed"); assert.equal(s.found, 6); assert.equal(s.failed, 1);
  const find = (q, o) => hub.search({ q, ...o }).items.map((i) => i.name);
  assert.deepEqual(find("90001").sort(), ["DMCFSJU90001.pdf", "copy.pdf", "master.xlsx"]); assert.equal(find("DMCFSJU90001")[0], "DMCFSJU90001.pdf"); assert.deepEqual(find("प्रशिक्षणार्थी"), ["नोंदी.txt"]); assert.deepEqual(find("mx20455"), ["नोंदी.txt"]); assert.deepEqual(find("meera"), ["DMCFSJU90002.pdf"]); assert.deepEqual(find("445566"), ["master.xlsx"]);
  assert.deepEqual(find("HIDDEN"), []); assert.deepEqual(find("99999"), []); assert.deepEqual(find("backup text"), []); assert.deepEqual(find('" OR * NEAR('), []); assert.deepEqual(find("2345"), [], "Aadhaar digits are not searchable"); assert.ok(!hub.db.prepare("SELECT body FROM fts").all().some((r) => /2345 6789/.test(r.body)));
  const d = hub.info(u("WILP USER 2", "copy.pdf")); assert.equal(d.category, "enrollment"); assert.equal(d.student, "ARJUN TEST SAMPLE"); assert.equal(d.company, "Test Motors"); assert.equal(d.date, "2026-03-05"); assert.deepEqual(find("", { category: "enrollment", type: "pdf" }).length, 3); assert.equal(hub.info(u("WILP USER 3", "master.xlsx")).category, "master");
  assert.equal(find("", { folder: u("WILP USER 3") }).length, 4); const p = hub.search({ limit: 2 }); assert.equal(p.items.length, 2); assert.equal(hub.search({ limit: 50, offset: p.next }).items.length, 4);
  access.configure({ ...access.config, restricted: ["WILP USER 1", "WILP USER 3"] }); assert.deepEqual(find("meera"), [], "permission is checked at query time"); assert.equal(hub.enforce(), 4); hub.close();
});
test("incremental scan: only changes are read, deletions follow, offline keeps everything", async () => {
  const { nas, u, hub } = await setup(); await hub.scan(nas); let s = await hub.scan(nas); assert.equal(s.changed, 0); assert.equal(s.indexed, 0);
  put(u("WILP USER 3", "new.txt"), "brand new words"); fs.rmSync(u("WILP USER 2", "copy.pdf")); fs.rmSync(u("WILP USER 2", "Lot 12"), { recursive: true }); s = await hub.scan(nas); assert.equal(s.changed, 1); assert.equal(s.removed, 2); assert.equal(hub.search({ q: "brand" }).items.length, 1);
  const n = hub.analytics().total.n; fs.renameSync(nas, nas + "-off"); await assert.rejects(hub.scan(nas), { code: "NAS_OFFLINE" }); assert.equal(hub.analytics().total.n, n); fs.renameSync(nas + "-off", nas);
  s = await hub.scan(nas, { stopped: () => true }); assert.equal(s.state, "stopped"); assert.equal(hub.analytics().total.n, n); hub.close();
});
test("duplicates: exact by SHA-256, similar only when identifiers agree; originals untouched", async () => {
  const { nas, u, hub } = await setup(); put(u("WILP USER 3", "same student.pdf"), await letter({ extra: ["Reprinted"] })); await hub.scan(nas); const r = await hub.duplicates(); assert.equal(r.exact.length, 1); assert.deepEqual(r.exact[0].items.map((i) => i.name).sort(), ["DMCFSJU90001.pdf", "copy.pdf"]); assert.ok(fs.existsSync(u("WILP USER 2", "copy.pdf")));
  assert.ok(!r.similar.some((g) => new Set(g.items.map((i) => i.ids[0]?.value)).size > 1), "different students are not similar"); const t = Array.from({ length: 200 }, (_, i) => "word" + (i % 71)).join(" "); assert.ok(distance(simhash(t), simhash(t + " extra")) <= 3); hub.close();
});
test("analytics, organise suggestions, integrity check and rebuild", async () => {
  const { nas, u, hub, file } = await setup(); await hub.scan(nas); const a = hub.analytics(); assert.equal(a.total.n, 6); assert.equal(a.attention[0].name, "bad.pdf"); assert.ok(a.categories.some((c) => c.category === "enrollment" && c.n === 3)); assert.ok(a.folders.some((f) => /WILP USER 3|wilp user 3/.test(f.folder)));
  const [x, y] = hub.suggest([u("WILP USER 2", "copy.pdf"), u("WILP USER 3", "bad.pdf")]); assert.equal(x.dest, path.join("Organized", "Enrollment letters", "Test Motors", "2026", "DMCFSJU90001_ARJUN TEST SAMPLE.pdf")); assert.equal(y.dest, "");
  assert.equal(hub.check().ok, true); hub.close(); fs.writeFileSync(file, Buffer.alloc(8192, 7)); assert.throws(() => new Hub({ file, access: hub.access })); Hub.rebuild(file); const again = new Hub({ file, access: hub.access }); assert.equal((await again.scan(nas)).found, 6); again.close();
});
