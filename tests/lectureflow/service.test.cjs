"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createLectureFlow } = require("../../electron/workspace/lectureflow.cjs");
const { Store } = require("../../electron/workspace/lf-db.cjs");
const { writeReports } = require("../../electron/workspace/lf-run.cjs");
const { mp4Info } = require("../../electron/workspace/lf-media.cjs");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lf-svc-"));
const video = path.join(tmp, "lecture.mp4");
fs.writeFileSync(video, "not really a video");
const out = path.join(tmp, "out");
const notes = [];
const lf = createLectureFlow({
  dir: tmp, protect: null, emit: () => {}, who: () => ({ id: "employee-1" }), current: async () => ({ id: "employee-1", role: "HO" }), can: () => true,
  audit: { write: (x) => notes.push(x) },
  ui: { confirm: async () => true, keepAwake() {}, link() {}, notify() {}, startup: () => null },
});
const op = (name, args = {}) => lf.ops[name][1](args);
/** A plain RGB PNG, so the PDF report gets real pictures. */
function png(w, h, [r, g, b]) {
  const zlib = require("node:zlib");
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const x of buf) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const t = Buffer.from(type), len = Buffer.alloc(4), sum = Buffer.alloc(4); len.writeUInt32BE(data.length); sum.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, sum]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set([r, g, b], y * (w * 3 + 1) + 1 + x * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
test.after(() => lf.close());

const form = (over = {}) => ({
  name: "WILP Automated Training Demo",
  config: { meet: { url: "https://meet.google.com/abc-defg-hij" }, output: { folder: out }, schedule: { mode: "recurring", startDate: "2027-03-01", endDate: "2027-03-14", startTime: "10:00", endTime: "10:10", tz: "Asia/Kolkata", days: [1, 3, 5], prepMinutes: 5 } },
  media: [{ path: video, duration: 600 }],
  ...over,
});

test("meeting platform must match the invitation link", async () => {
  const setup = form();
  for (const [provider, url] of [["zoom", "https://us02web.zoom.us/j/12345678901?pwd=abc"], ["meet", "https://meet.google.com/abc-defg-hij"]]) {
    setup.config.meet = { ...setup.config.meet, url, provider };
    assert.deepEqual(await op("lectureflow.check", { setup }), []);
    setup.config.meet.provider = provider === "zoom" ? "meet" : "zoom";
    assert.match((await op("lectureflow.check", { setup })).join(" "), /change the platform/);
  }
});
test("invalid setups are refused with every reason", async () => {
  await assert.rejects(async () => op("lectureflow.save", { setup: { name: "", config: { meet: { url: "https://zoom.us/j/1" } }, media: [] } }), (e) => /setup name/.test(e.message) && /Google Meet link/.test(e.message) && /output folder/.test(e.message) && /video/.test(e.message));
});
test("a valid setup is saved, scheduled and listed with its next lecture", async () => {
  const r = await op("lectureflow.save", { setup: form() });
  assert.match(r.id, /^S[0-9a-f]{12}$/);
  const list = await op("lectureflow.setups");
  assert.equal(list.length, 1);
  assert.equal(list[0].next.date, "2027-03-01");
  const s = await op("lectureflow.setup", { id: r.id });
  assert.equal(s.config.recording.limitMB, 1500); // default raised to 1.5 GB per hour for a sharp 1080p picture (500 MB looked soft)
  assert.equal(s.config.screenshots.intervalSec, 120);
});
test("schedule preview lists occurrences and overlap with another setup", async () => {
  const p = await op("lectureflow.preview", { schedule: { mode: "recurring", startDate: "2027-03-01", endDate: "2027-03-14", startTime: "10:05", endTime: "11:00", tz: "Asia/Kolkata", days: [1] } });
  assert.deepEqual(p.list.map((x) => x.date), ["2027-03-01", "2027-03-08"]);
  assert.equal(p.conflicts.length, 2);
});
test("state and overview are computed from stored records", async () => {
  const s = await op("lectureflow.state");
  assert.equal(s.overview.setups, 1);
  assert.equal(s.overview.upcoming, 6);
  assert.equal(s.live, null);
  assert.equal(s.google.connected, false);
});
test("meeting actions report that the desktop is needed outside Electron", async () => {
  assert.throws(() => op("lectureflow.browser", {}), /desktop application/);
});
test("reports: Excel, PDF, HTML, screenshot index, logs and evidence manifest from stored data", async () => {
  const store = new Store(path.join(tmp, "lectureflow", fs.readdirSync(path.join(tmp, "lectureflow"))[0], "lectureflow.db"));
  const setup = store.setups()[0];
  const folder = path.join(out, "LectureFlow", "Demo", "2027-03-01", "LF-TEST");
  for (const d of ["Recording", "Screenshots", "Reports", "Logs"]) fs.mkdirSync(path.join(folder, d), { recursive: true });
  const t0 = Date.parse("2027-03-01T04:30:00Z"), min = 60000;
  store.createSession({ id: "LF-TEST", setupId: setup.id, name: setup.name, start: t0, end: t0 + 10 * min, folder });
  store.updateSession("LF-TEST", { actualStart: t0, actualEnd: t0 + 10 * min, outcome: "COMPLETED", state: "COMPLETED", summary: { maxParticipants: 3 } });
  for (let i = 1; i <= 3; i++) {
    const f = path.join(folder, "Screenshots", "Screenshot_00" + i + ".png");
    fs.writeFileSync(f, png(160, 90, [20, 60 * i, 40]));
    store.addScreenshot({ sessionId: "LF-TEST", seq: i, at: t0 + (i - 1) * 2 * min, elapsed: (i - 1) * 2 * min, participants: 2, playback: (i - 1) * 120, path: f, size: fs.statSync(f).size, status: "captured", sha256: "x" });
  }
  store.addScreenshot({ sessionId: "LF-TEST", seq: 4, at: t0 + 6 * min, status: "failed", error: "The meeting view could not be drawn." });
  store.setParticipants("LF-TEST", "meet-api", [
    { key: "users/1", name: "Asha", verified: true, sessions: [{ join: t0, leave: t0 + 10 * min }] },
    { key: "users/2", name: "Ravi", verified: true, sessions: [{ join: t0 + 4 * min, leave: t0 + 6 * min }, { join: t0 + 7 * min, leave: t0 + 9 * min }] },
  ]);
  store.setRoster(setup.id, [{ studentId: "S1", name: "Asha" }, { studentId: "S2", name: "Meena" }]);
  const rid = store.addRecording({ sessionId: "LF-TEST", path: path.join(folder, "Recording", "Google_Meet_Recording.mp4"), started: t0 });
  store.updateRecording(rid, { ended: t0 + 10 * min, duration: 600, width: 1920, height: 1080, size: 80e6, videoOk: true, audioOk: true, status: "valid", detail: "test" });
  store.log("LF-TEST", "meeting", "Meeting connected", "success");
  const r = await writeReports({ store }, "LF-TEST");
  assert.deepEqual(r.map((x) => [x.kind, x.ok]), [["Excel", true], ["PDF", true], ["HTML", true], ["Screenshot index", true]], JSON.stringify(r));
  const ExcelJS = require("exceljs"), wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(r[0].path);
  assert.deepEqual(wb.worksheets.map((w) => w.name), ["Executive Summary", "Participant Attendance", "Participant Sessions", "Expected Student Roster", "Screenshot Evidence", "Activity Logs", "Recording Details"]);
  const att = wb.getWorksheet("Participant Attendance");
  assert.equal(att.getRow(2).getCell(3).value, "Asha");
  assert.equal(att.getRow(2).getCell(10).value, 1);
  assert.equal(att.getRow(3).getCell(10).value, 0.4); // Ravi: 4 of 10 minutes
  const roster = wb.getWorksheet("Expected Student Roster");
  assert.equal(roster.getRow(3).getCell(5).value, "Absent"); // Meena: official data complete, no match
  assert.equal(fs.readFileSync(r[1].path).subarray(0, 4).toString(), "%PDF");
  const html = fs.readFileSync(r[2].path, "utf8");
  assert.ok(html.includes("Verified from the Google Meet API.") && html.includes("Capture failed") && html.includes("../Screenshots/Screenshot_001.png"));
  const manifest = JSON.parse(fs.readFileSync(path.join(folder, "Evidence_Manifest.json"), "utf8"));
  assert.ok(manifest.files.some((f) => f.file === path.join("Screenshots", "Screenshot_001.png") && f.sha256.length === 64));
  assert.ok(fs.existsSync(path.join(folder, "Logs", "Activity_Log.json")) && fs.existsSync(path.join(folder, "Logs", "Error_Log.txt")));
  store.close();
});
test("MP4 header check refuses a file that is not a movie", () => {
  assert.equal(mp4Info(video).ok, false);
});
