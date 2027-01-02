"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const T = require("../../electron/workspace/lf-time.cjs");
const A = require("../../electron/workspace/lf-attendance.cjs");
const Q = require("../../electron/workspace/lf-quality.cjs");
const IST = "Asia/Kolkata";
const base = { tz: IST, startTime: "10:00", endTime: "11:00", prepMinutes: 5 };

test("one-time lecture becomes one occurrence at the right UTC instant", () => {
  const o = T.occurrences("s1", { ...base, mode: "once", startDate: "2027-01-04" });
  assert.equal(o.length, 1);
  assert.equal(o[0].id, "s1:2027-01-04");
  assert.equal(new Date(o[0].start).toISOString(), "2027-01-04T04:30:00.000Z"); // 10:00 IST = 04:30 UTC
  assert.equal(o[0].end - o[0].start, 3600000);
  assert.equal(o[0].prep, 300000);
});
test("recurring lecture keeps only selected weekdays and skips excluded dates", () => {
  const s = { ...base, mode: "recurring", startDate: "2027-01-04", endDate: "2027-01-17", days: [1, 3, 5], excluded: ["2027-01-06"] };
  assert.deepEqual(T.dates(s), ["2027-01-04", "2027-01-08", "2027-01-11", "2027-01-13", "2027-01-15"]);
});
test("daily schedule includes every day", () => {
  assert.equal(T.dates({ ...base, mode: "recurring", startDate: "2027-02-01", endDate: "2027-02-28", days: [0, 1, 2, 3, 4, 5, 6] }).length, 28);
});
test("custom dates are sorted, unique, and excluded dates removed", () => {
  assert.deepEqual(T.dates({ ...base, mode: "custom", dates: ["2027-03-10", "2027-03-02", "2027-03-10", "2027-03-05"], excluded: ["2027-03-05"] }), ["2027-03-02", "2027-03-10"]);
});
test("from option drops past occurrences", () => {
  const s = { ...base, mode: "recurring", startDate: "2027-01-04", endDate: "2027-01-08", days: [1, 2, 3, 4, 5] };
  const from = T.zoned("2027-01-06", "10:30", IST); // during the Wednesday lecture: it still counts
  assert.deepEqual(T.occurrences("s", s, { from }).map((o) => o.date), ["2027-01-06", "2027-01-07", "2027-01-08"]);
});
test("invalid schedules are refused with reasons", () => {
  assert.ok(T.check({ ...base, mode: "once", startDate: "2027-02-30" }).some((e) => /start date/.test(e)));
  assert.ok(T.check({ ...base, mode: "once", startDate: "2027-01-04", endTime: "09:00" }).some((e) => /after the start/.test(e)));
  assert.ok(T.check({ ...base, mode: "recurring", startDate: "2027-01-04", endDate: "2027-01-01", days: [1] }).some((e) => /before the start/.test(e)));
  assert.ok(T.check({ ...base, mode: "recurring", startDate: "2027-01-04", endDate: "2027-01-10", days: [] }).some((e) => /weekday/.test(e)));
  assert.ok(T.check({ ...base, tz: "Mars/Base", mode: "once", startDate: "2027-01-04" }).some((e) => /time zone/.test(e)));
  assert.deepEqual(T.occurrences("s", { ...base, mode: "once", startDate: "bad" }), []);
});
test("daylight saving zones resolve the wall-clock time", () => {
  // New York switches to summer time on 2027-03-14.
  const before = T.zoned("2027-03-13", "10:00", "America/New_York"), after = T.zoned("2027-03-15", "10:00", "America/New_York");
  assert.equal(new Date(before).toISOString(), "2027-03-13T15:00:00.000Z");
  assert.equal(new Date(after).toISOString(), "2027-03-15T14:00:00.000Z");
  assert.equal(T.dateIn(after, "America/New_York"), "2027-03-15");
  assert.equal(T.timeIn(after, "America/New_York"), "10:00:00");
});
test("overlapping lectures of different setups are reported, including preparation time", () => {
  const a = T.occurrences("a", { ...base, mode: "once", startDate: "2027-01-04" });
  const b = T.occurrences("b", { ...base, mode: "once", startDate: "2027-01-04", startTime: "11:02", endTime: "12:00" });
  const c = T.occurrences("c", { ...base, mode: "once", startDate: "2027-01-04", startTime: "11:10", endTime: "12:00" });
  assert.equal(T.conflicts(a, b).length, 1); // 11:02 minus 5 minutes preparation overlaps 11:00
  assert.equal(T.conflicts(a, c).length, 0);
});

const S = 1_000_000, E = S + 3_600_000, min = 60000;
test("single participant, full lecture, is present at 100%", () => {
  const [r] = A.compute([{ key: "u1", name: "A", verified: true, sessions: [{ join: S - 5 * min, leave: E + min }] }], { start: S, end: E });
  assert.equal(r.percent, 100);
  assert.equal(r.status, "Present");
  assert.equal(r.late, false);
  assert.equal(r.early, false);
});
test("two devices at once are not counted twice", () => {
  const [r] = A.compute([{ key: "u1", sessions: [{ join: S, leave: S + 40 * min }, { join: S + 10 * min, leave: S + 50 * min }] }], { start: S, end: E });
  assert.equal(r.duration, 50 * min);
  assert.equal(r.rejoins, 1);
});
test("late join, early leave and rejoin are classified", () => {
  const [r] = A.compute([{ key: "u1", sessions: [{ join: S + 15 * min, leave: S + 30 * min }, { join: S + 35 * min, leave: E - 20 * min }] }], { start: S, end: E, threshold: 75 });
  assert.equal(r.late, true);
  assert.equal(r.early, true);
  assert.equal(r.rejoins, 1);
  assert.equal(r.duration, 20 * min); // 15 min + 5 min
  assert.equal(r.status, "Partial");
  assert.equal(r.percent, 33.33);
});
test("an open session lasts until the end of the lecture", () => {
  const [r] = A.compute([{ key: "u1", sessions: [{ join: S + 30 * min }] }], { start: S, end: E });
  assert.equal(r.duration, 30 * min);
});
test("duplicate display names stay separate participants", () => {
  const rows = A.compute([{ key: "u1", name: "Ravi", sessions: [{ join: S, leave: E }] }, { key: "u2", name: "Ravi", sessions: [{ join: S, leave: S + 10 * min }] }], { start: S, end: E });
  assert.equal(rows.length, 2);
  const m = A.matchRoster(rows, [{ name: "Ravi" }], { complete: true });
  assert.equal(m.students[0].row, null); // ambiguous name: no automatic match
  assert.equal(m.students[0].status, "Absent");
  assert.equal(m.unmatched.length, 2);
});
test("roster matching: email verified, unique name needs review, absent only when complete", () => {
  const rows = A.compute([{ key: "u1", name: "Asha", email: "asha@x.in", sessions: [{ join: S, leave: E }] }, { key: "u2", name: "Meena", sessions: [{ join: S, leave: S + 20 * min }] }], { start: S, end: E });
  const roster = [{ name: "Asha K", email: "ASHA@x.in" }, { name: "Meena" }, { name: "Nobody" }];
  const done = A.matchRoster(rows, roster, { complete: true });
  assert.equal(done.students[0].method, "Email");
  assert.equal(done.students[1].method, "Name only, review needed");
  assert.equal(done.students[2].status, "Absent");
  const open = A.matchRoster(rows, roster, { complete: false });
  assert.match(open.students[2].status, /Unknown/);
  const manual = A.matchRoster(rows, roster, { complete: true, manual: [{ student: 2, participant: "u2" }] });
  assert.equal(manual.students[2].method, "Reviewed by operator");
});

test("500 MB per hour budget stays under the limit", () => {
  const b = Q.budget(500, 3600);
  assert.ok(Q.size(b.total, 3600) < 500e6);
  assert.ok(b.total > 1_000_000 && b.total < 1_100_000);
  assert.equal(b.audio, 96000);
});
test("4K plan with FFmpeg records a master and encodes to the limit, and warns about the Meet resolution", () => {
  const p = Q.plan({ resolution: "2160p", fps: 30, limitMB: 500, ffmpeg: true }, 3600);
  assert.equal(p.width, 3840);
  assert.ok(p.final && p.final.limitBytes === 500e6);
  assert.ok(p.live.video > p.final.video);
  assert.ok(p.expected < 500e6);
  assert.ok(p.notes.some((n) => /1080p at most/.test(n)));
});
test("the size limit is per hour: a 30-minute lecture gets half, a short test at least 1 MB", () => {
  assert.equal(Q.plan({ resolution: "1080p", fps: 30, limitMB: 500, ffmpeg: true }, 1800).final.limitBytes, 250e6);
  assert.equal(Q.plan({ resolution: "1080p", fps: 30, limitMB: 500, ffmpeg: true }, 5400).final.limitBytes, 750e6);
  assert.equal(Q.plan({ resolution: "1080p", fps: 30, limitMB: 500, ffmpeg: true }, 4).final.limitBytes, 1e6);
});
test("without FFmpeg the live recording is capped at the limit", () => {
  const p = Q.plan({ resolution: "1080p", fps: 30, limitMB: 500, ffmpeg: false }, 3600);
  assert.equal(p.final, null);
  assert.ok(Q.size(p.live.video + p.live.audio, 3600) < 500e6);
});
test("two-pass software encode and one-pass hardware encode arguments", () => {
  const two = Q.encodeArgs({ input: "in.mp4", output: "out.mp4", encoder: "libx265", video: 900000, audio: 96000, width: 1920, height: 1080, fps: 30, passlog: "C:\\t\\log" });
  assert.equal(two.length, 2);
  assert.ok(two[0].includes("-an") && two[1].includes("hvc1"));
  assert.ok(two[1].join(" ").includes("pass=2:stats=C\\:/t/log"));
  const one = Q.encodeArgs({ input: "in.mp4", output: "out.mp4", encoder: "hevc_qsv", video: 900000, audio: 96000, width: 1920, height: 1080, fps: 30 });
  assert.equal(one.length, 1);
  assert.ok(one[0].includes("-maxrate"));
});

test("Zoom preserves recurring invitations and separates invalid links from sign-in", () => {
  const { zoomWeb, _page } = require("../../electron/workspace/lf-meet.cjs");
  const invitation = "https://us05web.zoom.us/j/81234567890?pwd=a%2Bb%3D&omn=123";
  assert.equal(zoomWeb(invitation), invitation);
  assert.equal(zoomWeb("https://zoom.us.example.org/j/81234567890"), "");
  const read = (pathname, text, button = "Join") => require("node:vm").runInNewContext(
    "(" + _page.zoomState + ")(kit)", {
      location: { pathname },
      kit: { body: () => text, find: re => re.test(button) ? button : null, txt: x => x, inputs: () => [] },
    });
  assert.equal(read("/j/81234567890", "", "Join from your browser").state, "prejoin");
  assert.equal(read("/j/81234567890", "").state, "loading");
  assert.equal(read("/signin", "").state, "signin");
  const rejected = read("/wc/81234567890/join", "This meeting link is invalid (3,001)");
  assert.equal(rejected.state, "invalid");
  assert.equal(rejected.detail, "3001");
  assert.equal(read("/wc/81234567890/join", "Wrong passcode").detail, "passcode");
});
