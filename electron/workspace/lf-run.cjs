"use strict";
// LectureFlow: one lecture session from preparation to reports, as an explicit state machine.
// Independent services (meeting, playback, presentation, recording, screenshots, attendance, end time, resources)
// run side by side; a failing non-critical service is logged and retried without ending the lecture.
// The outcome is decided from verified outputs only: reaching the end time is not "completed".
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const dns = require("node:dns").promises;
const T = require("./lf-time.cjs");
const A = require("./lf-attendance.cjs");
const Q = require("./lf-quality.cjs");
const R = require("./lf-reports.cjs");
const M = require("./lf-media.cjs");
const { meetingUrl, meetCode, platform } = require("./lf-meet.cjs");

const STATES = ["SCHEDULED", "PREPARING", "SYSTEM_CHECK", "BROWSER_INITIALIZING", "AUTHENTICATION_REQUIRED", "OPENING_MEETING", "WAITING_FOR_ADMISSION", "MEETING_CONNECTED", "PREPARING_PRESENTATION", "PRESENTATION_PERMISSION_REQUIRED", "BROADCASTING", "RECORDING", "RUNNING", "PAUSED", "RECONNECTING", "STOPPING", "FINALIZING_RECORDING", "ATTENDANCE_PENDING", "GENERATING_REPORTS", "COMPLETED", "PARTIALLY_COMPLETED", "FAILED", "CANCELLED", "MISSED", "MANUAL_INTERVENTION_REQUIRED"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** A Windows-safe name: no reserved characters or names, no trailing dots or spaces. */
// eslint-disable-next-line no-control-regex -- Windows forbids the control characters 0-31 in file names.
const clean = (s, max = 80) => { let n = String(s || "Lecture").normalize("NFKC").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").replace(/\s+/g, "_").replace(/[. ]+$/, "").slice(0, max) || "Lecture"; if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(n)) n = "_" + n; return n; };

/** Default configuration of a new setup. Every field is shown in the setup form. */
const DEFAULTS = {
  info: { description: "", organization: "DMCFS Pvt. Ltd.", company: "", course: "", subject: "", trainer: "", category: "", reference: "" },
  meet: { url: "", role: "host", mic: false, camera: false, admit: "manual", end: "leave", name: "LectureFlow", passcode: "", muteAll: false, camerasOff: false },
  output: { folder: "", subfolders: true, localFirst: false, recordingName: "Google_Meet_Recording", screenshotName: "Screenshot_{n}_{time}", reportName: "{lecture}_{date}" },
  schedule: { mode: "recurring", startDate: "", endDate: "", startTime: "10:00", endTime: "11:00", tz: "Asia/Kolkata", days: [1, 2, 3, 4, 5], dates: [], excluded: [], prepMinutes: 5 },
  recording: { enabled: true, resolution: "1080p", fps: 30, limitMB: 1500, bitrateKbps: 0, codec: "hevc", segmentMin: 0, meetAudio: true, lectureAudio: true, micAudio: false, micNoise: "standard", micDevice: "", deleteMaster: true },
  screenshots: { enabled: true, intervalSec: 120, atStart: true, atEnd: true, afterReconnect: true, format: "png", quality: 90 },
  attendance: { enabled: true, threshold: 75, graceMin: 10, earlyMin: 10, api: true, observe: true, idColumn: "", nameColumn: "" },
  completion: { stopAt: "scheduled", afterVideo: "closing", openingSec: 10, closingSlide: true, leave: true, endForAll: false, reports: true, popup: true, notify: true, autoNext: true },
  recovery: { retries: 3, retryIntervalSec: 30, missed: "join-late", lateLimitMin: 15, network: "retry", playback: "resume", recording: "restart" },
  presentation: { openingTitle: "", openingText: "The lecture will begin shortly.", closingTitle: "Thank you", closingText: "This lecture has ended.", badge: true, showWindow: true },
};
const merge = (base, x) => { const o = { ...base }; for (const [k, v] of Object.entries(x || {})) o[k] = v && typeof v === "object" && !Array.isArray(v) && base[k] && typeof base[k] === "object" ? merge(base[k], v) : v; return o; };
const withDefaults = (c) => merge(DEFAULTS, c);

/**
 * Checks before a lecture. Each: { id, name, state: passed|warning|failed|manual, detail, fix, critical }.
 * deep: also open the videos (slower), used by "Test setup" and the scheduler.
 */
async function readiness(d, setup, { deep = true, others = [] } = {}) {
  const c = withDefaults(setup.config), out = [];
  const add = (id, name, state, detail = "", fix = "", critical = false) => out.push({ id, name, state, detail, fix, critical: critical && state === "failed" });
  const kind = platform(c.meet.url), site = kind === "zoom" ? "app.zoom.us" : "meet.google.com";
  try { await Promise.race([dns.lookup(site), sleep(5000).then(() => { throw Error("timeout"); })]); add("net", "Internet connection", "passed", site + " can be reached."); }
  catch { add("net", "Internet connection", "failed", site + " could not be reached.", "Check the network or proxy, then try again.", true); }
  add("url", "Meeting link", kind ? "passed" : "failed", kind ? (kind === "zoom" ? "Zoom meeting " : "Google Meet ") + meetCode(c.meet.url) : "The link must look like https://meet.google.com/abc-defg-hij or https://zoom.us/j/123456789.", "Correct the link in the setup.", true);
  if (kind === "zoom") add("account", "Zoom web client", "manual", "Zoom uses the LectureFlow browser session.", "Open Live Studio ? Sign in to Zoom with the host account.");
  else { const signed = await d.signedIn().catch(() => false); add("account", "Google account in the meeting browser", signed ? "passed" : "manual", signed ? "A Google session is stored for the meeting browser." : "No Google sign-in is stored for the meeting browser.", "Open Live Studio → Open meeting browser and sign in to the host account once."); }
  add("browser", "Embedded browser", "passed", "Chromium " + process.versions.chrome + " in a WebContentsView (session " + "persist:lectureflow-google-meet" + ").");
  add("perm", "Meeting permissions", "passed", "Presenting is answered with the lecture window only." + (c.meet.mic || c.meet.camera ? " Microphone/camera: " + [c.meet.mic && "microphone", c.meet.camera && "camera"].filter(Boolean).join(", ") + "." : " Microphone and camera stay off."));
  if (!setup.media.length) add("video", "Lecture video", "failed", "No video is chosen.", "Choose at least one video in the setup.", true);
  let total = 0;
  for (const [i, m] of setup.media.entries()) {
    const label = "Video " + (i + 1) + ": " + path.basename(m.path);
    try { await fsp.access(m.path, fs.constants.R_OK); } catch { add("video" + i, label, "failed", "The file is missing or cannot be read.", "Choose the file again.", true); continue; }
    if (!deep) { add("video" + i, label, "passed", "The file exists."); total += m.duration || 0; continue; }
    const p = await d.probe(m.path);
    if (p.error) add("video" + i, label, "failed", p.error, "Convert the file to MP4 (H.264/AAC) in the setup.", true);
    else { total += p.duration; add("video" + i, label, p.audio === false ? "warning" : "passed", R.dur(p.duration * 1000) + ", " + p.width + "×" + p.height + (p.audio === false ? ", no sound track found" : ", with sound"), p.audio === false ? "Participants will hear nothing from this file." : ""); }
  }
  const length = (T.zoned("2000-01-01", c.schedule.endTime, "UTC") - T.zoned("2000-01-01", c.schedule.startTime, "UTC")) / 1000;
  if (total && length && total > length + 5) add("length", "Video length", "warning", "The videos last " + R.dur(total * 1000) + ", longer than the lecture (" + R.dur(length * 1000) + ").", "Playback stops at the scheduled end unless the setup ends after the video.");
  else if (total && length && total < length - 60) add("length", "Video length", "passed", "The videos end " + R.dur((length - total) * 1000) + " before the scheduled end; then: " + { closing: "closing slide until the end", end: "the lecture ends", wait: "the meeting stays open" }[c.completion.afterVideo] + ".");
  const folder = c.output.folder;
  if (!folder) add("out", "Output folder", "failed", "No output folder is chosen.", "Choose an output folder.", true);
  else {
    try {
      fs.mkdirSync(folder, { recursive: true });
      const probe = path.join(folder, ".lectureflow-write-test-" + process.pid);
      fs.writeFileSync(probe, "ok");
      fs.rmSync(probe);
      add("out", "Output folder", "passed", folder + " can be written.");
      const st = fs.statfsSync(folder), free = st.bavail * st.bsize;
      const plan = Q.plan({ ...c.recording, ffmpeg: !!d.tools().ffmpeg }, length || 3600), need = (plan.final ? (plan.live.video + plan.live.audio) * (length || 3600) / 8 : plan.expected) + 300e6;
      add("disk", "Disk space", free > need ? "passed" : free > need / 3 ? "warning" : "failed", (free / 1e9).toFixed(1) + " GB free; about " + (need / 1e9).toFixed(1) + " GB needed for this lecture.", "Free space or choose another folder.", true);
    } catch (e) { add("out", "Output folder", "failed", e.message, "Choose a folder you can write to, or reconnect the network drive.", true); }
  }
  if (c.recording.enabled) {
    const t = d.tools();
    const plan = Q.plan({ ...c.recording, ffmpeg: !!t.ffmpeg }, length || 3600);
    add("rec", "Recording engine", t.ffmpeg ? "passed" : "warning", "Live recorder: Chromium MediaRecorder. " + (t.ffmpeg ? "FFmpeg: " + t.version + (c.recording.limitMB ? ". The final file is encoded to under " + c.recording.limitMB + " MB per hour." : "") : "FFmpeg not found: recording works, without the final size encode and with fewer checks."), plan.notes.join(" "));
  }
  add("shot", "Screenshot engine", c.screenshots.enabled ? "passed" : "warning", c.screenshots.enabled ? "Every " + c.screenshots.intervalSec + " s from the meeting view." : "Screenshots are off.");
  const g = d.google.status();
  add("api", "Attendance (Google Meet API)", !c.attendance.enabled ? "warning" : g.connected ? "passed" : "warning", !c.attendance.enabled ? "Attendance is off." : g.connected ? "Connected as " + (g.account || "the Google account") + "." : "No Google account is connected: only the participant count seen in the meeting page is recorded, marked as observed.", g.connected ? "" : "Connect the host account in LectureFlow → Settings.");
  if (others.length) add("conflict", "Schedule conflicts", "warning", others.length + " overlapping lecture(s): " + [...new Set(others.map((o) => o.name))].slice(0, 3).join(", ") + ".", "Only one lecture runs at a time. Change one of the schedules.");
  else add("conflict", "Schedule conflicts", "passed", "No overlapping lecture.");
  const freeMem = os.freemem() / 1e9;
  add("res", "Memory", freeMem > 1.5 ? "passed" : "warning", freeMem.toFixed(1) + " GB free of " + (os.totalmem() / 1e9).toFixed(1) + " GB, " + os.cpus().length + " processor threads.", freeMem > 1.5 ? "" : "Close other programs before the lecture.");
  return out;
}

class Run {
  /**
   * d: { store, meet, presentation, recorder, probe, google, tools, notify, emit, keepAwake, staging, userFolder }
   * job: { setup, occurrence: { id, start, end, prep } | null, manual, start, end }
   */
  constructor(d, job) {
    this.d = d;
    this.setup = job.setup;
    this.c = withDefaults(job.setup.config);
    this.provider = platform(this.c.meet.url) === "zoom" ? "Zoom" : "Google Meet";
    this.occ = job.occurrence || null;
    this.manual = !!job.manual;
    this.start = job.start;
    this.end = job.end;
    this.tz = this.c.schedule.tz;
    this.id = "LF-" + T.dateIn(Date.now(), this.tz).replace(/-/g, "") + "-" + T.timeIn(Date.now(), this.tz).replace(/:/g, "") + "-" + crypto.randomBytes(3).toString("hex").toUpperCase();
    this.state = "PREPARING";
    this.flags = { connected: false, presented: false, played: false, stalls: 0, reconnects: 0, presentTries: 0, maxCount: null, count: null };
    this.timers = [];
    this.shots = { seq: 0, last: 0, next: 0, failed: 0 };
    this.observed = new Map(); this.audioSet = { gains: { meet: 1, lecture: 1, mic: 1 }, noise: "" };
    this.events = [];
    this.stopReason = null;
    this.stopped = new Promise((r) => (this.stopNow = r));
    this.userPaused = false;
    this.rec = null;
    this.recDone = []; // Recordings stopped by the operator during the lecture: their checks run in the background.
    this.recCount = 0;
    this.devices = { mic: !!this.c.meet.mic, camera: !!this.c.meet.camera };
    this.playback = { index: 0, time: 0, lastMove: Date.now() };
  }
  joinOptions() { return { ...this.devices, name: this.c.meet.name || "LectureFlow", passcode: this.c.meet.passcode || "" }; }
  view() {
    return { id: this.id, setupId: this.setup.id, name: this.setup.name, state: this.state, start: this.start, end: this.end, actualStart: this.actualStart || null, folder: this.folder, flags: this.flags, recording: this.rec ? { started: this.rec.started, file: this.rec.file, mime: this.rec.info?.mime, width: this.rec.info?.width, height: this.rec.info?.height, size: this.recSize || 0 } : null, recordings: this.recCount, devices: this.devices, platform: platform(this.c.meet.url), shots: { count: this.shots.seq - this.shots.failed, failed: this.shots.failed, next: this.shots.next, last: this.shots.lastFile || "" }, playback: this.playbackView || null, meet: this.d.meet.state(), events: this.events.slice(-80), observed: [...this.observed.values()].filter((o) => o.open).map((o) => o.name), presentationWindow: this.d.presentation.alive() };
  }
  log(service, event, status = "info", o = {}) {
    const e = { at: Date.now(), service, event, status, ...o };
    this.events.push(e);
    if (this.events.length > 400) this.events.shift();
    try { this.d.store.log(this.id, service, event, status, o); if (status === "error") this.d.store.error(this.id, service, o.detail || event, { code: o.code, severity: o.severity || "error", attempt: o.attempt, outcome: o.recovery }); } catch { /* The log never stops a lecture. */ }
    this.d.emit();
  }
  set(state, note = null) {
    if (!STATES.includes(state)) throw Error("Unknown state " + state);
    if (state === this.state) return;
    this.state = state;
    try { this.d.store.setState(this.id, state, note); } catch { /* Kept in memory. */ }
    this.log("state", "State: " + state.replace(/_/g, " ").toLowerCase() + (note ? " – " + note : ""), "info");
  }
  later(fn, ms) { const t = setTimeout(() => { this.timers = this.timers.filter((x) => x !== t); fn(); }, Math.max(0, ms)); this.timers.push(t); return t; }
  every(fn, ms) { const t = setInterval(fn, ms); this.timers.push(t); return t; }
  /** Ask the session to stop. reason: scheduled|video|operator|emergency|meeting|error */
  stop(reason, detail = "") { if (!this.stopReason) { this.stopReason = { reason, detail }; this.stopNow(); } }
  alive() { return !this.stopReason; }

  folders() {
    const root = this.c.output.folder;
    const date = T.dateIn(this.start, this.tz);
    const rel = this.c.output.subfolders ? path.join("LectureFlow", clean(this.setup.name), date, this.id) : path.join("LectureFlow", this.id);
    // A network folder is written at the end; during the lecture everything is written locally.
    this.remote = this.c.output.localFirst || /^\\\\/.test(root) ? path.join(root, rel) : null;
    this.folder = this.remote ? path.join(this.d.staging, this.id) : path.join(root, rel);
    if (fs.existsSync(this.folder)) throw Error("The session folder already exists.");
    for (const s of ["Recording", "Screenshots", "Reports", "Logs"]) fs.mkdirSync(path.join(this.folder, s), { recursive: true });
    this.final = this.remote || this.folder;
  }
  async run() {
    try {
      this.folders();
      this.d.store.createSession({ id: this.id, occurrenceId: this.occ?.id, setupId: this.setup.id, name: this.setup.name, start: this.start, end: this.end, folder: this.final, manual: this.manual });
      if (this.occ) this.d.store.markOccurrence(this.occ.id, "RUNNING", null, this.id);
      this.log("scheduler", this.manual ? "Lecture started by the operator" : "Scheduler triggered the lecture", "info");
      this.d.keepAwake(true);
      this.meta();
      await this.flow();
    } catch (e) {
      this.log("session", "Lecture stopped by an error", "error", { detail: e.message, code: e.code });
      this.stop("error", e.message);
    }
    await this.finish();
  }
  async flow() {
    this.set("SYSTEM_CHECK");
    const checks = await readiness(this.d, this.setup, { deep: true });
    this.checks = checks;
    for (const k of checks) if (k.state !== "passed") this.log("readiness", k.name + ": " + k.detail, k.state === "failed" ? "error" : "warning", { recovery: k.fix });
    const bad = checks.filter((k) => k.critical);
    if (bad.length) { this.fatalReason = bad.map((k) => k.name + ": " + k.detail).join(" "); throw Object.assign(Error(this.fatalReason), { code: "READINESS" }); }
    this.set("BROWSER_INITIALIZING");
    this.d.meet.open(this.c.meet.url, false);
    this.log("browser", "Meeting browser initialized");
    await this.connect();
    if (!this.alive()) return;
    this.services();
    await this.presentation();
    if (!this.alive()) return;
    // Join early, play on time.
    const wait = this.start - Date.now();
    if (wait > 0) { this.log("playback", "Waiting for the scheduled start at " + T.timeIn(this.start, this.tz)); await Promise.race([sleep(wait), this.stopped]); }
    if (!this.alive()) return;
    this.actualStart = Date.now();
    this.d.store.updateSession(this.id, { actualStart: this.actualStart });
    if (this.c.recording.enabled) await this.startRecording();
    this.screenshotsStart();
    await Promise.race([sleep(Math.max(0, this.c.completion.openingSec * 1000 - (Date.now() - (this.openedAt || 0)))), this.stopped]);
    if (!this.alive()) return;
    await this.play(0, 0);
    this.set(this.flags.presented ? "RUNNING" : "MANUAL_INTERVENTION_REQUIRED", this.flags.presented ? null : "Presenting has not started in the meeting.");
    this.later(() => this.stop("scheduled"), this.end - Date.now());
    await this.stopped;
  }
  /** Join the meeting, waiting for people where Google requires it. */
  async connect() {
    const c = this.c, deadline = this.end;
    let told = "", tries = 0, joinedAt = 0;
    while (this.alive() && Date.now() < deadline) {
      const s = await this.d.meet.waitFor((x) => x.state !== "loading" && x.state !== "closed", 20000, 1000) || this.d.meet.state();
      if (s.state === "incall") break;
      if (s.state === "signin" || s.state === "unsupported") {
        const zoom = platform(c.meet.url) === "zoom";
        this.set("AUTHENTICATION_REQUIRED", zoom ? "Sign in to Zoom in Live Studio, then return to the meeting." : s.state === "unsupported" ? "Google refused sign-in inside the embedded browser." : "Sign-in to Google is needed.");
        if (told !== s.state) { told = s.state; this.d.notify({ title: "LectureFlow: sign-in needed", body: zoom ? "Sign in to Zoom in Live Studio, then return to the meeting." : s.state === "unsupported" ? "Google does not allow signing in inside this application. See LectureFlow → System Diagnostics." : "Open Live Studio and sign in to the host Google account for “" + this.setup.name + "”.", urgent: true }); }
        await Promise.race([sleep(5000), this.stopped]);
        continue;
      }
      if (s.state === "prejoin") {
        if (Date.now() - joinedAt < 15000) { await sleep(2000); continue; }
        this.set("OPENING_MEETING");
        try { const r = await this.d.meet.join(this.joinOptions()); joinedAt = Date.now(); this.log("meeting", "Pressed “" + r.pressed + "” in the meeting page"); }
        catch (e) { this.log("meeting", "Joining failed", "warning", { detail: e.message }); await sleep(3000); }
        continue;
      }
      if (s.state === "waiting") {
        this.set("WAITING_FOR_ADMISSION", "Waiting for the host to admit this account.");
        if (told !== "waiting") { told = "waiting"; this.d.notify({ title: "LectureFlow: waiting to be admitted", body: "“" + this.setup.name + "” is waiting for the meeting host to admit the account.", urgent: true }); }
        await Promise.race([sleep(3000), this.stopped]);
        continue;
      }
      if (s.state === "denied" || s.state === "invalid") {
        const signed = this.provider === "Google Meet" && await this.d.signedIn().catch(() => false);
        // Refused because nobody is signed in: the meeting view shows Google's sign-in, and the lecture waits for it.
        if (s.state === "denied" && !signed && platform(c.meet.url) === "meet") {
          this.set("AUTHENTICATION_REQUIRED", "Google Meet refused a browser without Google sign-in.");
          if (told !== "denied") { told = "denied"; this.d.notify({ title: "LectureFlow: sign-in needed", body: "Open Live Studio and sign in to Google for “" + this.setup.name + "”. The lecture continues after sign-in.", urgent: true }); }
          await Promise.race([sleep(5000), this.stopped]);
          continue;
        }
        const reason = s.state === "invalid"
          ? (this.provider === "Zoom" ? (s.detail === "passcode" ? "Zoom rejected the meeting ID or meeting passcode. Check the invitation." : "Zoom rejected the meeting link" + (s.detail === "3001" ? " (3001)" : "") + ". In Lecture Setups, paste the full current Zoom invitation and select Test meeting connection.") : "Google Meet says the meeting code is not valid.")
          : this.provider + " did not allow this account to join: " + (s.detail || "request refused") + ". Ask the host to invite or admit this account.";
        this.d.notify({ title: "LectureFlow: meeting refused", body: this.setup.name + ": " + reason, urgent: true });
        throw Object.assign(Error(reason), { code: "MEET_DENIED" });
      }
      if (s.state === "offline" || s.state === "crashed" || s.state === "ended" || s.state === "other" || s.state === "loading") {
        if (++tries > c.recovery.retries) throw Object.assign(Error("The meeting page could not be opened (" + s.state + ")."), { code: "MEET_UNREACHABLE" });
        this.set("RECONNECTING", "Meeting page: " + s.state);
        this.log("meeting", "Meeting page " + s.state + ", retry " + tries + " of " + c.recovery.retries, "warning", { recovery: "Reload the meeting page" });
        await Promise.race([sleep(Math.min(120000, c.recovery.retryIntervalSec * 1000 * 2 ** (tries - 1))), this.stopped]);
        if (s.state === "crashed" || s.state === "closed") this.d.meet.open(c.meet.url, false); else this.d.meet.nav("reload");
      }
    }
    if (!this.alive()) return;
    if (this.d.meet.state().state !== "incall") throw Object.assign(Error("The meeting was not joined before the scheduled end."), { code: "MEET_NOT_JOINED" });
    this.flags.connected = true;
    this.connectedAt = Date.now();
    this.d.meet.stage(Q.RES[this.c.recording.resolution] ? { width: Q.RES[this.c.recording.resolution][0], height: Q.RES[this.c.recording.resolution][1] } : null);
    this.d.meet.hold(true);
    this.set("MEETING_CONNECTED");
    this.log("meeting", "Meeting connected", "success");
    await this.applyDevices("after joining").catch(() => {});
    if (c.meet.muteAll) await this.host("muteAll").catch(() => {});
    if (c.meet.camerasOff) await this.host("camerasOff").catch(() => {});
    if (this.c.attendance.observe) this.d.meet.openPeople().then((r) => r.ok && this.log("attendance", "Opened the People panel to observe participants")).catch(() => {});
  }
  async presentation() {
    this.set("PREPARING_PRESENTATION");
    const p = this.d.presentation, c = this.c;
    await p.open({ show: c.presentation.showWindow });
    await p.load(this.setup.media, {
      autoNext: c.completion.autoNext,
      badge: c.presentation.badge ? "Prerecorded lecture · This session is recorded · Attendance is collected" : "",
      opening: { title: c.presentation.openingTitle || this.setup.name, text: c.presentation.openingText, notice: "This is a prerecorded lecture. The session is recorded and attendance is collected." },
      closing: { title: c.presentation.closingTitle, text: c.presentation.closingText, notice: "Recording and attendance collection end now." },
    });
    await p.slide("opening");
    this.openedAt = Date.now();
    this.log("presentation", "Presentation window ready with the opening slide and the recording notice");
    await this.present();
  }
  /** Start presenting in Meet and verify it from the page. */
  async present() {
    const c = this.c;
    for (let i = 1; i <= c.recovery.retries && this.alive(); i++) {
      this.flags.presentTries++;
      try { await this.d.meet.present(); } catch (e) { this.log("presentation", "Present button: " + e.message, "warning"); }
      const ok = await this.d.meet.waitFor((s) => s.state === "incall" && s.presenting, 20000, 1000);
      if (ok) { this.flags.presented = true; this.set("BROADCASTING"); this.log("presentation", this.provider + " reports that the lecture window is being presented", "success"); return true; }
      this.set("PRESENTATION_PERMISSION_REQUIRED", this.provider + " did not start presenting (attempt " + i + ").");
      if (i === 1) this.d.notify({ title: "LectureFlow: presenting did not start", body: "Open Live Studio for “" + this.setup.name + "”. The host may need to allow presenting for this account.", urgent: true });
      await Promise.race([sleep(c.recovery.retryIntervalSec * 1000), this.stopped]);
    }
    this.log("presentation", "Presenting could not be started. Participants do not see the lecture.", "error", { recovery: "Press Present now in Live Studio; LectureFlow answers the request with the lecture window." });
    return false;
  }
  async play(index, at) {
    const r = await this.d.presentation.play(index, at).catch((e) => ({ error: e.message }));
    if (r.error) { this.log("playback", "Video " + (index + 1) + " did not start: " + r.error, "error", { recovery: "Retry from the last position" }); return false; }
    this.flags.played = true;
    this.playback = { index, time: at, lastMove: Date.now() };
    this.log("playback", "Video " + (index + 1) + " playback started" + (at ? " at " + R.dur(at * 1000) : ""), "success");
    return true;
  }
  /** Concurrent monitors. Each catches its own errors. */
  services() {
    let busy = false;
    this.every(async () => { if (busy || !this.alive()) return; busy = true; try { await this.watchMeeting(); await this.watchPlayback(); } catch (e) { this.log("monitor", "Monitor error", "warning", { detail: e.message }); } finally { busy = false; } }, 3000);
    if (this.c.attendance.enabled && this.c.attendance.observe) this.every(() => this.observe().catch(() => {}), 20000);
    this.every(() => this.resources(), 30000);
    // The end time is also checked here, so a changed clock or a sleep cannot skip it.
    this.every(() => { if (Date.now() >= this.end && this.alive() && this.actualStart) this.stop("scheduled"); }, 5000);
  }
  async watchMeeting() {
    const m = this.d.meet, s = this.d.meet.state();
    if (s.count != null) { this.flags.count = s.count; this.flags.maxCount = Math.max(this.flags.maxCount || 0, s.count); }
    if (s.state === "incall") {
      if (this.c.meet.admit === "auto" && s.asking) m.admit().then((r) => r.ok && this.log("meeting", "Admitted waiting participants (setting: admit automatically)")).catch(() => {});
      if (this.lost) { this.log("meeting", "Meeting connection restored after " + R.dur(Date.now() - this.lost), "success"); this.lost = 0; if (this.c.screenshots.afterReconnect) this.shoot("after reconnection"); if (!["RUNNING", "PAUSED"].includes(this.state)) this.set(this.userPaused ? "PAUSED" : "RUNNING"); }
      if (this.flags.presented && !s.presenting && this.actualStart) {
        this.log("presentation", "Presenting stopped in the meeting", "warning", { recovery: "Present again" });
        this.flags.presented = false;
        if (await this.present()) this.set(this.userPaused ? "PAUSED" : "RUNNING");
      }
      return;
    }
    if (!this.lost) { this.lost = Date.now(); this.flags.reconnects++; this.set("RECONNECTING", "Meeting state: " + s.state); this.log("meeting", "Meeting connection interrupted (" + s.state + ")", "warning"); }
    if (s.state === "denied" || s.state === "invalid") return this.stop("meeting", this.provider + " removed or refused the account.");
    if (Date.now() - (this.lastFix || 0) < this.c.recovery.retryIntervalSec * 1000) return;
    this.lastFix = Date.now();
    if (this.flags.reconnects > this.c.recovery.retries * 3) return this.stop("meeting", "The meeting connection could not be restored.");
    if (s.state === "prejoin") { this.log("meeting", "Rejoining the meeting", "info", { recovery: "Join" }); await m.join(this.joinOptions()).catch(() => {}); }
    else if (s.state === "crashed" || s.state === "closed") { this.log("meeting", "Reopening the meeting page", "info", { recovery: "Reopen" }); m.open(this.c.meet.url, false); }
    else if (s.state === "offline" || s.state === "ended") { this.log("meeting", "Reloading the meeting page", "info", { recovery: "Reload" }); m.nav("reload"); }
  }
  async watchPlayback() {
    if (!this.flags.played || this.ended) return;
    const p = this.d.presentation;
    if (!p.alive()) {
      this.log("playback", "The presentation window closed", "error", { recovery: "Reopen and resume at " + R.dur(this.playback.time * 1000) });
      await this.presentationRestore();
      return;
    }
    const st = await p.status().catch(() => null);
    if (!st) return;
    this.playbackView = st;
    if (st.state === "finished") return this.videoDone();
    if (st.state === "error") { this.log("playback", "Playback error: " + st.error, "error"); return this.resumePlayback(); }
    if (this.userPaused || st.paused) return;
    if (st.index !== this.playback.index) { this.log("playback", "Video " + (st.index + 1) + " of " + st.count + " started", "success"); this.playback = { index: st.index, time: st.time, lastMove: Date.now() }; return; }
    if (st.time > this.playback.time + 0.2) { this.playback.time = st.time; this.playback.lastMove = Date.now(); if (this.stallAt) { this.log("playback", "Playback recovered after " + R.dur(Date.now() - this.stallAt), "success"); this.stallAt = 0; } return; }
    if (Date.now() - this.playback.lastMove > 15000) { if (!this.stallAt) this.stallAt = this.playback.lastMove; this.flags.stalls++; this.log("playback", "Playback stalled at " + R.dur(st.time * 1000), "warning", { recovery: "Resume from the last position" }); await this.resumePlayback(); }
  }
  async resumePlayback() {
    if (this.flags.stalls > this.c.recovery.retries * 3) { if (!this.toldStall) { this.toldStall = true; this.d.notify({ title: "LectureFlow: playback problem", body: "The lecture video of “" + this.setup.name + "” keeps stopping.", urgent: true }); } return; }
    this.playback.lastMove = Date.now();
    await this.play(this.playback.index, Math.max(0, this.playback.time - 1));
  }
  async presentationRestore() {
    try { await this.presentation(); await this.play(this.playback.index, this.playback.time); } catch (e) { this.log("playback", "Presentation could not be restored", "error", { detail: e.message }); }
  }
  async videoDone() {
    if (this.ended) return;
    this.ended = Date.now();
    this.log("playback", "All lecture videos finished", "success");
    const after = this.c.completion.afterVideo;
    if (after === "end" || this.c.completion.stopAt === "video") return this.stop("video");
    if (after === "closing" && this.c.completion.closingSlide) await this.d.presentation.slide("closing").catch(() => {});
    this.log("playback", after === "closing" ? "Closing slide shown until the scheduled end" : "Waiting in the meeting until the scheduled end");
  }
  resources() {
    try {
      const free = os.freemem() / os.totalmem();
      const cpu = require("electron").app.getAppMetrics().reduce((n, m) => n + (m.cpu?.percentCPUUsage || 0), 0) / os.cpus().length;
      this.resourceView = { freeMemory: os.freemem(), cpu: Math.round(cpu) };
      if (free < 0.08) this.log("resources", "Memory is almost full (" + Math.round(free * 100) + "% free)", "warning", { recovery: "Close other programs" });
      if (cpu > 90) this.log("resources", "Processor use of this application is " + Math.round(cpu) + "%", "warning");
      const st = fs.statfsSync(this.folder), bytes = st.bavail * st.bsize;
      if (bytes < 1e9) this.log("resources", "Only " + (bytes / 1e9).toFixed(2) + " GB disk space left", bytes < 2e8 ? "error" : "warning", { recovery: "Free disk space now" });
      if (this.rec) { try { this.recSize = fs.statSync(this.rec.file).size; } catch { /* Not written yet. */ } }
    } catch { /* Figures are informative only. */ }
  }
  async observe() {
    if (!this.flags.connected || !this.alive()) return;
    let r = await this.d.meet.people().catch(() => null);
    // Presenting, the chat or a dialog can close the People panel: open it again and read once more.
    if (r && !r.open) { await this.d.meet.openPeople().catch(() => {}); await sleep(1500); r = await this.d.meet.people().catch(() => null); }
    if (!r || !r.open) { if (!this.flags.peopleWarned) { this.flags.peopleWarned = true; this.log("attendance", "The participant list could not be read. Open People in the meeting so attendance is observed.", "warning"); } return; }
    const now = Date.now(), seen = new Set(r.names);
    for (const n of r.names) { const o = this.observed.get(n); if (!o) { this.observed.set(n, { name: n, open: true, sessions: [{ join: now, leave: null }] }); this.log("attendance", "Participant visible: " + n); } else if (!o.open) { o.open = true; o.sessions.push({ join: now, leave: null }); this.log("attendance", "Participant visible again: " + n); } }
    for (const o of this.observed.values()) if (o.open && !seen.has(o.name)) { o.open = false; o.sessions[o.sessions.length - 1].leave = now; this.log("attendance", "Participant no longer visible: " + o.name); }
    this.flags.maxCount = Math.max(this.flags.maxCount || 0, r.names.length);
    // Saved at every reading, so attendance is shown during the lecture and kept after a crash or an emergency end.
    if (this.observed.size) this.d.store.setParticipants(this.id, "observed", [...this.observed.values()].map((o) => ({ key: "observed:" + o.name, name: o.name, verified: false, sessions: o.sessions })));
  }

  // Recording
  async startRecording() {
    const c = this.c.recording, t = this.d.tools();
    const seconds = Math.max(60, (this.end - Date.now()) / 1000);
    const plan = Q.plan({ ...c, ffmpeg: !!t.ffmpeg }, seconds);
    for (const n of plan.notes) this.log("recording", n, "warning");
    const name = clean(this.c.output.recordingName || "Google_Meet_Recording") + (this.recCount ? "_" + (this.recCount + 1) : "");
    const file = path.join(this.folder, "Recording", name + (plan.final ? "_master" : "") + ".mp4");
    try {
      if (!c.meetAudio && !c.lectureAudio) this.log("recording", "Sound is off for the recording in the setup", "warning");
      const info = await this.d.recorder.start({
        file, plan, segmentMin: c.segmentMin, mic: c.micAudio ? { device: c.micDevice || "", noise: this.audioSet.noise || c.micNoise || "standard" } : null, gains: this.audioSet.gains, meetFrame: (this.d.meet.stage({ width: plan.width, height: plan.height }), this.d.meet.frame()), lectureFrame: c.lectureAudio ? this.d.presentation.frame() : null,
        event: (e) => { if (e.type === "error" || e.type === "warning") this.log("recording", e.message, e.type === "error" ? "error" : "warning"); else if (e.type === "segment-start" && e.seg > 1) this.log("recording", "Recording part " + e.seg + " started"); },
      });
      this.rec = { started: Date.now(), file: file.replace(/\.mp4$/, info.ext), plan, info, name };
      this.recCount++;
      if (!this.flags.played) this.set("RECORDING");
      this.log("recording", "Recording started: " + info.width + "×" + info.height + " (meeting drawn at " + info.source + "), " + info.mime + ", sound sources: " + info.audioSources + (info.lectureAudio ? " (meeting and lecture)" : info.meetAudio ? " (meeting)" : ""), "success");
    } catch (e) {
      this.log("recording", "Recording did not start: " + e.message, "error", { recovery: "The lecture continues without recording" });
    }
  }
  /** Sound of the recording while it runs: volume per source, microphone noise cancelling, and the levels for the meters. */
  async audio({ source, gain, noise } = {}) {
    if (source != null) { this.audioSet.gains[source] = gain; if (this.rec) await this.d.recorder.gain(source, gain); this.log("recording", "Volume of " + { meet: "the meeting", lecture: "the lecture", mic: "the microphone" }[source] + " set to " + Math.round(gain * 100) + "%"); }
    if (noise != null) { this.audioSet.noise = noise; if (this.rec) await this.d.recorder.noise(noise); this.log("recording", "Microphone noise cancelling: " + noise); }
    return this.audioState();
  }
  async audioState() { return { gains: this.audioSet.gains, noise: this.audioSet.noise || this.c.recording.micNoise || "standard", mic: !!this.c.recording.micAudio, levels: this.rec ? await this.d.recorder.levels() : {} }; }
  async stopRecording(final = true) {
    if (!this.rec) return [];
    if (final) this.set("FINALIZING_RECORDING");
    const segs = await this.d.recorder.stop();
    this.log("recording", "Recording stopped (" + segs.length + " file" + (segs.length === 1 ? "" : "s") + ")");
    return segs;
  }
  /** Check a recording as a viewer would. Returns status valid|partial|failed with details. */
  async validate(file, expectSec) {
    const out = { size: 0, duration: 0, width: 0, height: 0, fps: 0, videoOk: false, audioOk: false, status: "failed", detail: "" };
    try { out.size = fs.statSync(file).size; } catch { out.detail = "The file does not exist."; return out; }
    if (!out.size) { out.detail = "The file is empty."; return out; }
    const notes = [];
    if (/\.mp4$/i.test(file)) { try { const b = M.mp4Info(file); if (!b.ok) notes.push(b.error); else { out.videoOk = b.video; out.audioOk = b.audio; const v = b.tracks.find((t) => t.kind === "vide"); if (v) { out.width = v.width; out.height = v.height; } if (b.duration) out.duration = b.duration; } } catch (e) { notes.push("Header check: " + e.message); } }
    const pf = M.ffprobe(file, this.d.tools());
    if (pf?.ok) { out.duration = pf.duration || out.duration; out.videoOk = pf.video; out.audioOk = pf.audio; out.width = pf.width; out.height = pf.height; out.fps = pf.fps; notes.push("FFprobe: " + pf.codec + "/" + (pf.audioCodec || "no sound")); } else if (pf) notes.push(pf.error);
    const ch = await this.d.probe(file);
    if (ch.error) notes.push("Playback check: " + ch.error);
    else { out.duration = out.duration || ch.duration; out.width = out.width || ch.width; out.height = out.height || ch.height; if (!/\.mp4$/i.test(file) && !pf?.ok) { out.videoOk = ch.width > 0 && ch.decoded > 0; out.audioOk = !!ch.audio; } notes.push("Plays in Chromium" + (ch.decoded ? " (" + ch.decoded + " frames decoded)" : "")); }
    const playable = !ch.error;
    const reasonable = !expectSec || out.duration >= expectSec * 0.9;
    out.status = playable && out.videoOk && out.audioOk && reasonable ? "valid" : playable && out.videoOk ? "partial" : "failed";
    if (!out.audioOk) notes.push("No sound track.");
    if (!reasonable) notes.push("Shorter than expected (" + R.dur(out.duration * 1000) + " of " + R.dur(expectSec * 1000) + ").");
    out.detail = notes.join(" ");
    return out;
  }
  async finalizeRecording(segs, rec = this.rec) {
    const results = [];
    for (const s of segs) {
      const id = this.d.store.addRecording({ sessionId: this.id, part: s.seg, path: s.path, kind: "live", started: s.started });
      const v = await this.validate(s.path, segs.length === 1 ? (s.ended - s.started) / 1000 : 0);
      this.d.store.updateRecording(id, { ended: s.ended, ...v });
      this.log("recording", "Recording part " + s.seg + ": " + v.status + " – " + v.detail, v.status === "valid" ? "success" : v.status === "partial" ? "warning" : "error");
      results.push({ id, ...s, ...v });
    }
    // The size-limited final file, from the master, when FFmpeg is present. The master stays until the result is checked.
    const plan = rec?.plan;
    if (plan?.final && results.length === 1 && results[0].status !== "failed") {
      const master = results[0], out = path.join(this.folder, "Recording", rec.name + ".mp4");
      this.log("recording", "Encoding the final file to under " + this.c.recording.limitMB + " MB per hour (" + plan.width + "×" + plan.height + ")");
      try {
        const r = await M.fitSize({ input: master.path, output: out, plan, seconds: master.duration || (master.ended - master.started) / 1000, codec: this.c.recording.codec, progress: (p) => { this.encodeProgress = p; this.d.emit(); } });
        const id = this.d.store.addRecording({ sessionId: this.id, part: 1, path: out, kind: "final", started: master.started });
        const v = await this.validate(out, master.duration * 0.98);
        this.d.store.updateRecording(id, { ended: master.ended, ...v, detail: v.detail + " Encoder: " + r.encoder + ", " + Math.round(r.video / 1000) + " kbit/s." });
        this.log("recording", "Final recording: " + (v.size / 1e6).toFixed(1) + " MB, " + v.status, v.status === "valid" ? "success" : "warning");
        results.push({ id, kind: "final", path: out, ...v });
        if (v.status === "valid" && this.c.recording.deleteMaster) { fs.rmSync(master.path, { force: true }); this.d.store.updateRecording(master.id, { status: "replaced", detail: "Removed after the final file was verified (setting)." }); this.log("recording", "High-quality master removed after the final file was verified (setting)"); }
      } catch (e) { this.log("recording", "Final encode failed: " + e.message, "error", { recovery: "The master recording is kept" }); }
    }
    return results;
  }

  // Screenshots
  screenshotsStart() {
    const c = this.c.screenshots;
    if (!c.enabled) return;
    if (c.atStart) this.shoot("lecture start");
    const step = Math.max(15, c.intervalSec) * 1000, t0 = this.actualStart;
    // Times are computed from the start, so delays do not add up.
    const next = (k) => { const at = t0 + k * step; this.shots.next = at; this.later(() => { if (!this.alive()) return; this.shoot("interval"); next(k + 1); }, at - Date.now()); };
    next(1);
  }
  async shoot(reason) {
    if (this.shooting) return;
    this.shooting = true;
    const c = this.c.screenshots, seq = ++this.shots.seq, at = Date.now();
    try {
      let img = null, err = "";
      const jpgWanted = c.format === "jpeg";
      // While recording, the picture comes from the recorder's newest frame (whole meeting, full size). Photographing the
      // page during a capture returns only its top-left part on scaled displays.
      let ready = null;
      if (this.rec && this.d.recorder.snap) { ready = await this.d.recorder.snap(jpgWanted ? "jpeg" : "png", c.quality).catch(() => null); if (ready) img = true; }
      for (let i = 0; i < 3 && !img; i++) { try { img = await this.d.meet.capture(); } catch (e) { err = e.message; } if (!img) await sleep(2000); }
      const st = this.playbackView;
      const base = { sessionId: this.id, seq, at, elapsed: this.actualStart ? at - this.actualStart : 0, participants: this.flags.count ?? (this.observed.size ? [...this.observed.values()].filter((o) => o.open).length : null), playback: st ? st.time : null, reason };
      if (!img) { this.shots.failed++; this.d.store.addScreenshot({ ...base, status: "failed", error: err || "The meeting view could not be drawn." }); this.log("screenshot", "Screenshot " + seq + " failed", "warning", { detail: err, recovery: "Next screenshot as planned" }); return; }
      const jpg = c.format === "jpeg";
      const buf = ready ? ready.buffer : jpg ? img.toJPEG(Math.max(40, Math.min(100, c.quality))) : img.toPNG();
      const name = (this.c.output.screenshotName || "Screenshot_{n}_{time}").replace("{n}", String(seq).padStart(3, "0")).replace("{time}", T.timeIn(at, this.tz).replace(/:/g, "-"));
      const file = path.join(this.folder, "Screenshots", clean(name, 120) + (jpg ? ".jpg" : ".png"));
      await fsp.writeFile(file, buf, { flag: "wx" });
      this.shots.last = at;
      this.shots.lastFile = file;
      this.d.store.addScreenshot({ ...base, path: file, size: buf.length, status: "captured", sha256: crypto.createHash("sha256").update(buf).digest("hex") });
      this.log("screenshot", "Screenshot " + seq + " captured (" + reason + ")", "success");
    } catch (e) { this.shots.failed++; this.log("screenshot", "Screenshot " + seq + " failed", "warning", { detail: e.message }); }
    finally { this.shooting = false; }
  }

  // Operator controls
  async control(action) {
    const p = this.d.presentation;
    // Presenting and playback controls only make sense inside the meeting. Before that the lecture is still connecting.
    const need = (ok, why) => { if (!ok) throw Object.assign(Error(why), { code: "NOT_READY" }); };
    if (action === "restart") need(this.flags.connected && this.alive(), "LectureFlow has not joined the meeting yet (" + this.state.replace(/_/g, " ").toLowerCase() + "). Presenting starts by itself once the meeting is joined.");
    if (["pause", "resume"].includes(action)) need(this.flags.played && this.alive(), "The lecture video has not started yet.");
    if (action === "pause") { this.userPaused = true; await p.pause(); this.set("PAUSED", "Paused by the operator"); }
    else if (action === "resume") { this.userPaused = false; await p.resume(); this.playback.lastMove = Date.now(); this.set("RUNNING", "Resumed by the operator"); }
    else if (action === "restart") { this.log("presentation", "Presentation restarted by the operator"); this.flags.presented = false; await this.present(); }
    else if (action === "screenshot") await this.shoot("manual request");
    else if (action === "attendance") await this.observe();
    else if (action === "show") p.show();
    else if (action === "recStop") {
      need(!!this.rec, "No recording is running.");
      const rec = this.rec, segs = await this.stopRecording(false);
      this.rec = null;
      this.log("recording", "Recording stopped by the operator; the lecture continues", "info");
      this.recDone.push(this.finalizeRecording(segs, rec).catch((e) => { this.log("recording", "Recording check failed: " + e.message, "error"); return []; }));
    }
    else if (action === "recStart") { need(!this.rec && this.alive() && this.flags.connected, this.rec ? "A recording is already running." : "Recording can start once the meeting is joined."); await this.startRecording(); }
    else if (action === "mic" || action === "camera") { this.devices = { ...this.devices, [action]: !this.devices[action] }; await this.applyDevices("by the operator"); }
    else if (action === "muteAll" || action === "camerasOff") await this.host(action);
    else if (action === "stop") this.stop("operator");
    else if (action === "emergency") this.stop("emergency");
  }
  /** Set this account's microphone and camera in the meeting as wanted, and report what the page shows. */
  async applyDevices(why) {
    if (!this.flags.connected) return;
    const r = await this.d.meet.devices(this.devices);
    const say = (k, n) => (r[k] == null ? n + " control not found" : n + " " + (r[k] ? "on" : "off"));
    const ok = r.mic === this.devices.mic && r.camera === this.devices.camera;
    this.log("meeting", "Microphone and camera " + why + ": " + say("mic", "microphone") + ", " + say("camera", "camera") + (r.audioJoined ? " (computer audio joined)" : ""), ok ? "success" : "warning");
    return r;
  }
  /** Host controls for all participants. They need host or co-host rights; the result is read back from the page. */
  async host(action) {
    if (!this.flags.connected) throw Object.assign(Error("The meeting is not joined yet."), { code: "NOT_READY" });
    const r = await this.d.meet[action]();
    const what = action === "muteAll" ? "Mute all participants" : "Turn off participants' cameras";
    this.log("meeting", what + (r.ok ? (r.locked ? ": participants may no longer turn their cameras on" : ": done") : ": " + r.error), r.ok ? "success" : "warning");
    if (!r.ok) throw Object.assign(Error(r.error), { code: "HOST_CONTROL" });
    return r;
  }

  // End of the lecture
  async finish() {
    for (const t of this.timers) { clearTimeout(t); clearInterval(t); }
    this.timers = [];
    const why = this.stopReason || { reason: "error" };
    const connected = this.flags.connected;
    if (connected || this.actualStart) this.set("STOPPING", { scheduled: "Scheduled end time", video: "The lecture video finished", operator: "Stopped by the operator", emergency: "Emergency stop", meeting: why.detail, error: why.detail }[why.reason]);
    this.actualEnd = Date.now();
    const p = this.d.presentation;
    if (connected && why.reason !== "emergency") {
      await p.stop().catch(() => {});
      if (this.c.completion.closingSlide) { await p.slide("closing").catch(() => {}); await sleep(5000); }
    }
    // Final screenshot, unless the interval just took one.
    if (connected && this.c.screenshots.enabled && this.c.screenshots.atEnd) { if (Date.now() - this.shots.last > 20000) await this.shoot("lecture end"); else this.log("screenshot", "End screenshot skipped: the interval screenshot was taken seconds ago"); }
    if (connected && this.c.attendance.observe) await this.observe().catch(() => {});
    for (const o of this.observed.values()) if (o.open) { o.open = false; o.sessions[o.sessions.length - 1].leave = this.actualEnd; }
    if (this.observed.size) this.d.store.setParticipants(this.id, "observed", [...this.observed.values()].map((o) => ({ key: "observed:" + o.name, name: o.name, verified: false, sessions: o.sessions })));
    if (connected) { await this.d.meet.stopPresenting().catch(() => {}); this.log("presentation", "Presenting stopped"); }
    const segs = await this.stopRecording().catch((e) => { this.log("recording", "Stopping the recording failed: " + e.message, "error"); return []; });
    const emergency = why.reason === "emergency";
    // Emergency end closes everything: the meeting is always left, whatever the setup says.
    if (connected && (this.c.completion.leave || emergency)) {
      const all = this.c.completion.endForAll && this.c.meet.role === "host";
      const r = await this.d.meet.leave(all).catch((e) => ({ error: e.message }));
      this.log("meeting", r.error ? "Leaving the meeting failed: " + r.error : all && r.ended ? "Ended the meeting for everyone (setting)" : "Left the meeting", r.error ? "warning" : "info");
    }
    this.d.meet.hold(false);
    p.close();
    if (emergency) { try { this.d.meet.close(); this.log("meeting", "Meeting browser closed (emergency end)"); } catch { /* already closed */ } }
    this.d.store.updateSession(this.id, { actualEnd: this.actualEnd, actualStart: this.actualStart || null });
    const earlier = (await Promise.all(this.recDone)).flat();
    const recs = [...earlier, ...(await this.finalizeRecording(segs).catch((e) => { this.log("recording", "Recording check failed: " + e.message, "error"); return []; }))];
    // Attendance from Google, which may only publish it some minutes after the meeting.
    let att = { available: false, complete: false, status: "Attendance tracking is off." };
    if (this.c.attendance.enabled && this.actualStart) {
      att = await fetchAttendance(this.d, this.setup, this.id, this.actualStart, this.actualEnd, (m, s, o) => this.log("attendance", m, s, o));
      if (!att.complete && att.retry) { this.d.store.addJob(this.id, "attendance", { tries: 0 }, Date.now() + 10 * 60000); this.log("attendance", "Attendance pending: retrying in 10 minutes", "warning"); }
    }
    this.set("GENERATING_REPORTS");
    const reports = await writeReports(this.d, this.id, (m, s, o) => this.log("reports", m, s, o)).catch((e) => { this.log("reports", "Reports failed: " + e.message, "error"); return []; });
    // Outcome from verified outputs.
    const need = [];
    if (!connected) need.push(this.fatalReason || why.detail || "The meeting was not joined.");
    else {
      if (this.setup.media.length && !this.presentedOnce()) need.push("Presenting in the meeting was not confirmed.");
      if (this.setup.media.length && !this.flags.played) need.push("The lecture video did not play.");
      if (this.c.recording.enabled && !recs.some((r) => r.status === "valid")) need.push(recs.length ? "The recording did not pass the checks." : "No recording was made.");
      if (this.c.screenshots.enabled && this.shots.seq - this.shots.failed < 1) need.push("No screenshot was captured.");
      if (this.c.completion.reports && !reports.every((r) => r.ok)) need.push("Not all reports were generated.");
    }
    let outcome;
    // Stopped early by a person: the lecture did not run its full time, whatever else worked.
    if (why.reason === "operator" || why.reason === "emergency") outcome = connected ? "PARTIALLY_COMPLETED" : "CANCELLED";
    else if (!connected) outcome = "FAILED";
    else if (need.length) outcome = "PARTIALLY_COMPLETED";
    else if (this.c.attendance.enabled && this.c.attendance.api && !att.complete && att.retry) outcome = "ATTENDANCE_PENDING";
    else outcome = "COMPLETED";
    if (why.reason === "operator" || why.reason === "emergency") need.unshift(why.reason === "emergency" ? "Emergency stop by the operator." : "Stopped early by the operator.");
    const reason = need.join(" ");
    await this.transfer();
    this.d.store.updateSession(this.id, { outcome, state: outcome, reason, folder: this.final, summary: { presented: this.presentedOnce(), played: this.flags.played, reconnects: this.flags.reconnects, stalls: this.flags.stalls, maxParticipants: this.flags.maxCount, attendance: att.status, recordings: recs.map((r) => ({ path: r.path, status: r.status, size: r.size, duration: r.duration })), screenshots: this.shots.seq - this.shots.failed, failedScreenshots: this.shots.failed, reports: reports.map((r) => ({ kind: r.kind, ok: r.ok, path: r.path })) } });
    this.d.store.setState(this.id, outcome, reason || null);
    this.state = outcome;
    if (this.occ) { this.d.store.markOccurrence(this.occ.id, outcome === "ATTENDANCE_PENDING" ? "COMPLETED" : outcome, reason || null); this.d.store.unlock(this.occ.id); }
    this.meta();
    this.log("session", { COMPLETED: "Lecture completed", ATTENDANCE_PENDING: "Lecture completed, attendance pending", PARTIALLY_COMPLETED: "Lecture partially completed", FAILED: "Lecture failed", CANCELLED: "Lecture cancelled" }[outcome] + (reason ? ": " + reason : ""), outcome === "COMPLETED" || outcome === "ATTENDANCE_PENDING" ? "success" : "error");
    this.d.keepAwake(false);
    this.d.done(this, { outcome, reason });
  }
  presentedOnce() { return this.flags.presented || this.events.some((e) => e.service === "presentation" && /reports that the lecture window is being presented/.test(e.event)); }
  meta() {
    try {
      const m = { application: "LectureFlow – Google Meet Automation Studio", organization: "DMCFS Pvt. Ltd.", sessionId: this.id, lecture: this.setup.name, setupId: this.setup.id, occurrenceId: this.occ?.id || null, timeZone: this.tz, scheduledStart: new Date(this.start).toISOString(), scheduledEnd: new Date(this.end).toISOString(), actualStart: this.actualStart ? new Date(this.actualStart).toISOString() : null, actualEnd: this.actualEnd ? new Date(this.actualEnd).toISOString() : null, state: this.state, meeting: meetCode(this.c.meet.url), checks: this.checks || [], settings: { recording: this.c.recording, screenshots: this.c.screenshots, attendance: this.c.attendance, completion: this.c.completion } };
      fs.writeFileSync(path.join(this.folder, "Session_Metadata.json"), JSON.stringify(m, null, 2));
    } catch { /* The folder may be gone; the database keeps the facts. */ }
  }
  /** Copy a locally written session to the network folder. The local copy is kept until every file is verified. */
  async transfer() {
    if (!this.remote) return;
    try {
      await copyVerified(this.folder, this.remote);
      fs.rmSync(this.folder, { recursive: true, force: true });
      this.log("sync", "Session copied to " + this.remote, "success");
    } catch (e) {
      this.final = this.folder;
      this.d.store.addJob(this.id, "sync", { from: this.folder, to: this.remote, tries: 0 }, Date.now() + 15 * 60000);
      this.log("sync", "Copy to the network folder failed; the local copy is kept and the copy is retried", "warning", { detail: e.message, recovery: "Retry in 15 minutes" });
    }
  }
}
/** Copy a folder; each file is compared by size and SHA-256 before the source may be removed. */
async function copyVerified(from, to) {
  if (fs.existsSync(to)) throw Error("The destination already exists: " + to);
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isDirectory()) { await copyVerified(a, b); continue; }
    await fsp.copyFile(a, b, fs.constants.COPYFILE_EXCL);
    if (fs.statSync(a).size !== fs.statSync(b).size || (await M.sha256(a)) !== (await M.sha256(b))) throw Error("Verification failed for " + e.name);
  }
}
/** Attendance from the Google Meet API for the lecture period. Writes the participants to the database. */
async function fetchAttendance(d, setup, sessionId, start, end, log) {
  const c = withDefaults(setup.config);
  if (!c.attendance.api) return { available: false, complete: false, status: "Official attendance is off in the setup; only observed data is shown." };
  if (platform(c.meet.url) !== "meet") return { available: false, complete: false, status: "Official attendance comes from the Google Meet API and is not available for Zoom; the participants observed in the meeting page are shown." };
  if (!d.google.status().connected) return { available: false, complete: false, status: "No Google account is connected. Only the participant count observed in the meeting page is available." };
  try {
    const space = await d.google.space(meetCode(c.meet.url));
    const recs = await d.google.records(space.name, start - 6 * 3600000);
    const rec = recs.find((r) => Date.parse(r.startTime) <= end && (!r.endTime || Date.parse(r.endTime) >= start));
    if (!rec) { log("No conference record yet for this meeting", "warning"); return { available: false, complete: false, retry: true, status: "Pending: Google has not published the meeting record yet." }; }
    const list = await d.google.attendance(rec.name);
    d.store.setParticipants(sessionId, "meet-api", list);
    const ended = !!rec.endTime;
    log("Google Meet API: " + list.length + " participants" + (ended ? "" : " (meeting still open in Google; data may grow)"), "success");
    return { available: true, complete: ended, retry: !ended, status: ended ? "Verified from the Google Meet API." : "Partial: the meeting record is still open in Google." };
  } catch (e) {
    log("Attendance from Google failed: " + e.message, "warning", { code: e.code });
    const retry = !["GOOGLE_DENIED", "GOOGLE_NOT_CONNECTED", "GOOGLE_EXPIRED", "GOOGLE_NOT_FOUND"].includes(e.code);
    return { available: false, complete: false, retry, status: (retry ? "Pending: " : "Unavailable: ") + e.message };
  }
}
/** Assemble the report data of a session from the database. */
function model(d, sessionId) {
  const s = d.store.session(sessionId);
  if (!s) throw Error("Unknown session.");
  // A deleted setup still describes its past lectures.
  const row = d.store.get("select * from lecture_setups where id = ?", s.setupId), setup = row ? d.store.setupRow(row) : null;
  const c = withDefaults(setup?.config || {});
  const api = d.store.participants(sessionId, "meet-api"), obs = d.store.participants(sessionId, "observed");
  const jobs = d.store.jobs(sessionId).filter((j) => j.kind === "attendance" && j.status === "pending");
  const start = s.actualStart || s.scheduledStart, end = s.actualEnd || s.scheduledEnd;
  const source = api.length ? api : obs.map((p) => ({ ...p, source: "Observed in the meeting page" }));
  const rows = start && end ? A.compute(source.map((p) => ({ ...p, source: p.source === "meet-api" ? "Google Meet API" : p.source })), { start, end, threshold: c.attendance.threshold, graceMin: c.attendance.graceMin, earlyMin: c.attendance.earlyMin }) : [];
  const complete = !!api.length && !jobs.length;
  const status = api.length ? (complete ? "Verified from the Google Meet API." : "Partial: Google may still add data; retrieval is retried.") : obs.length ? "Observed only: names seen in the People panel of the meeting page. Not verified; short visits can be missing." + (jobs.length ? " Official data is pending." : "") : jobs.length ? "Pending: official attendance is not yet available from Google." : "Not available: no attendance source delivered data.";
  const roster = setup ? d.store.roster(setup.id) : [];
  return {
    tz: c.schedule.tz, generatedAt: Date.now(),
    setup: { name: s.name, meetUrl: c.meet.url, trainer: c.info.trainer, course: c.info.course, company: c.info.company, organization: c.info.organization, subject: c.info.subject },
    session: s,
    attendance: { rows, available: rows.length > 0, complete, status, threshold: c.attendance.threshold },
    roster: roster.length ? A.matchRoster(rows, roster, { complete, manual: d.store.matches(sessionId) }) : null,
    maxConcurrent: s.summary.maxParticipants ?? null,
    screenshots: d.store.screenshots(sessionId), logs: d.store.logs({ sessionId, limit: 5000 }).reverse(), recordings: d.store.recordings(sessionId),
  };
}
/** Write all reports of a session (also used to regenerate them later). Returns [{ kind, ok, path }]. */
async function writeReports(d, sessionId, log = () => {}) {
  const m = model(d, sessionId), s = m.session;
  const dir = path.join(s.folder && fs.existsSync(s.folder) ? s.folder : d.store.get("select folder from lecture_sessions where id = ?", sessionId).folder);
  const reports = path.join(dir, "Reports"), logs = path.join(dir, "Logs");
  fs.mkdirSync(reports, { recursive: true });
  fs.mkdirSync(logs, { recursive: true });
  const day = T.dateIn(s.actualStart || s.scheduledStart || Date.now(), m.tz);
  const base = clean(s.name, 60) + "_" + day;
  const out = [];
  const one = async (kind, file, fn) => {
    try { await fn(file); const size = fs.statSync(file).size; if (!size) throw Error("empty file"); d.store.addReport(sessionId, kind, file, "generated"); out.push({ kind, ok: true, path: file }); log(kind + " report generated", "success"); }
    catch (e) { d.store.addReport(sessionId, kind, file, "failed", e.message); out.push({ kind, ok: false, path: file, error: e.message }); log(kind + " report failed: " + e.message, "error"); }
  };
  await one("Excel", path.join(reports, base + "_Attendance_Report.xlsx"), (f) => R.excel(m, f));
  await one("PDF", path.join(reports, "Lecture_Summary.pdf"), (f) => R.pdf(m, f));
  await one("HTML", path.join(reports, "Lecture_Report.html"), (f) => R.htmlReport(m, f));
  await one("Screenshot index", path.join(reports, "Screenshot_Index.xlsx"), (f) => R.shotIndex(m, f));
  fs.writeFileSync(path.join(logs, "Activity_Log.json"), JSON.stringify(m.logs.map((l) => ({ at: new Date(l.at).toISOString(), service: l.service, event: l.event, status: l.status, code: l.code, detail: l.detail, recovery: l.recovery })), null, 2));
  fs.writeFileSync(path.join(logs, "Error_Log.txt"), d.store.errors(sessionId).map((e) => new Date(e.at).toISOString() + " [" + e.severity + "] " + e.service + (e.code ? " " + e.code : "") + ": " + e.message + (e.outcome ? " → " + e.outcome : "")).join("\r\n") || "No errors were recorded.\r\n");
  // Evidence manifest: every file with its size and SHA-256, to show later that nothing was changed.
  const files = [];
  const walk = async (p) => { for (const e of fs.readdirSync(p, { withFileTypes: true })) { const f = path.join(p, e.name); if (e.isDirectory()) await walk(f); else if (e.name !== "Evidence_Manifest.json") files.push({ file: path.relative(dir, f), size: fs.statSync(f).size, sha256: await M.sha256(f) }); } };
  await walk(dir);
  fs.writeFileSync(path.join(dir, "Evidence_Manifest.json"), JSON.stringify({ session: sessionId, generated: new Date().toISOString(), algorithm: "SHA-256", files }, null, 2));
  return out;
}
module.exports = { Run, readiness, withDefaults, DEFAULTS, STATES, clean, fetchAttendance, writeReports, model, copyVerified };
