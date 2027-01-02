"use strict";
// LectureFlow in the real application (part 15): every section renders in both themes, a setup is created through the
// form, scheduled, tested and shown in the calendar. No connection to Google is made; the meeting itself is covered by
// tests/desktop/lectureflow-media.cjs and the manual end-to-end test in docs/lectureflow.
const assert = require("node:assert/strict"), path = require("node:path"), fs = require("node:fs"), { spawnSync } = require("node:child_process");
module.exports = async (h) => {
  const { js, until, press, type, has, shot, fits, theme, app_, sel, check, picks, delay, weak, out } = h;
  const state = () => js('window.workspace.call("lectureflow.state").then(r=>r.ok?r.data:Promise.reject(Error(r.error)))');
  const SECTIONS = [["Overview", "Overview"], ["Lecture Setups", "Lecture Setups"], ["Calendar", "Calendar"], ["Live Studio", "No lecture is running"], ["Lecture History", "Lecture History"], ["Attendance Intelligence", "Attendance Intelligence"], ["Recordings", "Recordings"], ["Screenshot Evidence", "Screenshot Evidence"], ["Reports", "Reports"], ["Activity Logs", "Activity Logs"], ["Settings", "Google account for attendance"], ["System Diagnostics", "System Diagnostics"]];
  const nav = (label) => press(label, ".lf-nav");
  // A real short lecture video when FFmpeg is installed; otherwise a placeholder file (it is then reported as not playable).
  const video = path.join(out, "WILP_Sample_Lecture.mp4");
  const ff = require("../../electron/workspace/lf-media.cjs").findTools("");
  if (ff.ffmpeg) spawnSync(ff.ffmpeg, ["-hide_banner", "-y", "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30:duration=6", "-f", "lavfi", "-i", "sine=frequency=440:duration=6", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", video], { windowsHide: true });
  if (!fs.existsSync(video)) fs.writeFileSync(video, "placeholder");

  await check("LectureFlow: opens on the Overview with figures from stored records", async () => {
    await app_("lectureflow"); await has("Google Meet & Zoom Automation Studio"); await has("Lecture Setups"); await has("Nothing scheduled");
    const s = await state(); assert.equal(s.overview.setups, 0); assert.equal(s.live, null); await shot("90-lf-overview");
  });
  await check("LectureFlow: all twelve sections render", async () => {
    for (const [label, text] of SECTIONS) { await nav(label); await has(text); }
    await nav("Live Studio"); await has("Open meeting browser"); await shot("91-lf-live-empty");
  });
  await check("LectureFlow: the setup form refuses an incomplete setup and lists the reasons", async () => {
    await nav("Lecture Setups"); await press("New lecture setup", ".lf-head"); await has("New lecture setup");
    await until(sel(".lf-problems"), "reasons shown"); await has("Enter a lecture setup name"); await has("Choose at least one lecture video");
    assert.equal(await js('[...document.querySelectorAll(".lf-form-head button")].find(b=>b.innerText.includes("Save and schedule")).disabled'), true);
  });
  await check("LectureFlow: a complete setup is saved and scheduled", async () => {
    await type('.lf-form input[placeholder="WILP Automated Training Demo"]', "WILP Automated Training Demo");
    await type('.lf-form input[placeholder="https://meet.google.com/abc-defg-hij"]', "https://meet.google.com/abc-defg-hij");
    await type('.lf-form input[placeholder="D:\\\\Lectures"]', out);
    picks.push([video]); await press("Select video files"); await until('document.querySelectorAll(".lf-form tbody tr").length===1', "video listed");
    if (ff.ffmpeg) await has("Plays");
    await until("!" + sel(".lf-problems"), "no reasons left", 15000); await shot("92-lf-form");
    await press("Save and schedule", ".lf-form-head"); await until('window.workspace.call("lectureflow.state").then(r=>r.data.overview.setups===1&&r.data.overview.upcoming>0)', "scheduled");
    await has("WILP Automated Training Demo"); await shot("93-lf-setups");
  });
  await check("LectureFlow: the readiness test shows a checklist", async () => {
    await press("Test setup", ".lf-cards"); await until(sel(".lf-checks li"), "checklist", 60000); await has("Google Meet link"); await has("Output folder"); await shot("94-lf-readiness");
  });
  await check("LectureFlow: the calendar shows the scheduled lectures", async () => {
    await nav("Calendar"); await until('document.querySelectorAll(".lf-cal span").length>0', "occurrences in the calendar"); await shot("95-lf-calendar");
  });
  await check("LectureFlow: diagnostics never claim readiness without a check", async () => {
    await nav("System Diagnostics"); await until(sel(".lf-checks li"), "diagnostics", 60000); await has("SQLite database"); await has("Scheduler");
    assert.equal(await js('[...document.querySelectorAll(".lf-checks li")].find(l=>l.innerText.includes("Presentation and recording capture")).querySelector("em").innerText'), "Manual action"); await shot("96-lf-diagnostics");
  });
  await check("LectureFlow: both themes, narrow window, contrast", async () => {
    for (const t of ["Dark", "Light"]) { await theme(t); for (const [label] of [SECTIONS[0], SECTIONS[1], SECTIONS[3], SECTIONS[10]]) { await nav(label); await delay(400); assert.deepEqual(await weak(), [], t + " " + label); await fits(label); } await shot("97-lf-" + t.toLowerCase()); }
  });
};
