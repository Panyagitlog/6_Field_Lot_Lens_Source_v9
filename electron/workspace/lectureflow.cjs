"use strict";
// LectureFlow – Google Meet Automation Studio: permission-checked operations and the background scheduler.
// The scheduler runs in the main process while the employee is signed in, whichever page is open.
// Each employee has their own database, Google connection and meeting browser session on this computer.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const V = require("../validators.cjs");
const T = require("./lf-time.cjs");
const Q = require("./lf-quality.cjs");
const { Store } = require("./lf-db.cjs");
const { createGoogle } = require("./lf-google.cjs");
const { Run, readiness, withDefaults, DEFAULTS, writeReports, fetchAttendance, model, copyVerified } = require("./lf-run.cjs");
const { meetUrl, platform } = require("./lf-meet.cjs");
const fail = (message, code = "INPUT") => Object.assign(Error(message), { code });
const VIDEO = ["mp4", "m4v", "mov", "mkv", "webm", "avi"];
const HORIZON = 400; // days of future lectures kept in the database

function createLectureFlow({ dir, protect, audit, ui, emit, who, current, can, read = (p) => p, chosen = read }) {
  let st = null, owner = "", drivers = null, google = null, timer = null, runner = null, lastTick = 0, lastSync = 0, dirty = true, recovered = false, lastBackup = "";
  const off = () => { throw fail("LectureFlow needs the desktop application.", "UNAVAILABLE"); };
  const told = new Set(); // lectures already reported as waiting for the account check
  const changed = () => emit("lectureflow", {});
  const notice = (n) => { emit("lectureflow-notice", n); ui.notify?.({ title: n.title, body: n.body, open: () => emit("lectureflow-open", { tab: "live" }) }); };
  function engine() {
    const w = who();
    if (st && owner === w.id) return st;
    close();
    owner = w.id;
    const key = crypto.createHash("sha256").update(w.id).digest("hex").slice(0, 24), home = path.join(dir, "lectureflow", key);
    st = new Store(path.join(home, "lectureflow.db"));
    google = createGoogle({ file: path.join(home, "google.bin"), protect, openExternal: (u) => ui.link(u) });
    const d = ui.lectureflow?.({ changed, log: (m) => runner?.log("browser", m), devices: () => (runner ? { ...runner.devices } : { mic: false, camera: false }) });
    // Without the desktop (tests): reading works, any meeting action reports that the desktop is needed.
    const safe = { state: () => ({ state: "closed" }), shown: () => false, full: () => false, close() {}, hold() {} };
    drivers = d || { meet: new Proxy(safe, { get: (t, k) => (k in t ? t[k] : off) }), presentation: { alive: () => false, close() {} }, recorder: { active: () => false }, probe: async () => ({ error: "Desktop only" }), signedIn: async () => false, tools: () => ({}), thumb: () => "", player: off };
    drivers.staging = path.join(home, "staging");
    timer = setInterval(() => tick().catch((e) => console.error("[LectureFlow]", e)), 5000);
    tick().catch(() => {});
    return st;
  }
  const ctx = () => ({
    store: st, google, meet: drivers.meet, presentation: drivers.presentation, recorder: drivers.recorder, probe: drivers.probe, signedIn: drivers.signedIn, staging: drivers.staging,
    tools: () => drivers.tools(st.setting("ffmpegFolder", "")),
    emit: changed,
    keepAwake: (on) => ui.keepAwake?.(on, "lectureflow"),
    notify: notice,
    done: (run, r) => {
      audit.write({ app: "lectureflow", action: "Lecture " + r.outcome.toLowerCase().replace(/_/g, " "), operationId: run.id, result: r.outcome === "COMPLETED" || r.outcome === "ATTENDANCE_PENDING" ? "success" : "failed", note: run.setup.name + (r.reason ? ": " + r.reason : "") });
      emit("lectureflow-done", { session: run.id });
      const title = { COMPLETED: "Lecture completed successfully", ATTENDANCE_PENDING: "Lecture completed – attendance pending", PARTIALLY_COMPLETED: "Lecture partially completed", FAILED: "Lecture failed", CANCELLED: "Lecture cancelled" }[r.outcome];
      ui.notify?.({ title: "LectureFlow: " + title, body: run.setup.name + (r.reason ? " – " + r.reason : ""), open: () => emit("lectureflow-open", { tab: "history", session: run.id }) });
    },
  });

  /** Keep stored occurrences equal to the schedules, start due lectures, retry pending work. */
  async function tick() {
    if (!st) return;
    const now = Date.now();
    if (lastTick && now - lastTick > 60000) st.log(null, "scheduler", "The clock jumped by " + Math.round((now - lastTick) / 1000) + " s (sleep, resume or a clock change). Schedules were checked again.", "warning");
    lastTick = now;
    if (!recovered) { recovered = true; await recover(); }
    if (dirty || now - lastSync > 10 * 60000) { sync(); dirty = false; lastSync = now; }
    const day = new Date().toISOString().slice(0, 10);
    if (lastBackup !== day) { lastBackup = day; try { st.backup(path.join(path.dirname(st.file), "backup")); } catch (e) { st.log(null, "database", "Daily backup failed", "warning", { detail: e.message }); } }
    for (const o of st.due(now)) {
      const setup = st.setup(o.setup_id);
      if (!setup) continue;
      const c = withDefaults(setup.config);
      if (now >= o.end_at) { missed(o, "The lecture time passed while the application was not running, the computer was off or asleep, or nobody was signed in."); continue; }
      if (runner) { if (now >= o.start_at && runner.occ?.id !== o.id) missed(o, "Another lecture (“" + runner.setup.name + "”) was running at this time."); continue; }
      if (now - o.start_at > c.recovery.lateLimitMin * 60000 && c.recovery.missed === "skip") { missed(o, "The start was " + Math.round((now - o.start_at) / 60000) + " minutes late; the setup says to skip late lectures."); continue; }
      // The account is checked with the server before anything starts: a removed account or role never runs a lecture.
      // Offline the check fails and the lecture waits; it starts as soon as the account is confirmed, until its end time.
      const was = owner;
      let u = null;
      try { u = await current("lectureflow.state"); } catch (e) { if (e.code !== "OFFLINE") { close(); return; } }
      if (!st || owner !== was) return;
      if (!u) { if (!told.has(o.id)) { told.add(o.id); st.log(null, "scheduler", "“" + o.name + "” waits: the account could not be confirmed (offline).", "warning"); } continue; }
      if (u.id !== owner || !can(u.role)) { close(); return; }
      start(setup, { id: o.id, start: o.start_at, end: o.end_at, prep: o.prep }, false);
    }
    for (const j of st.dueJobs(now)) await job(j).catch((e) => st.updateJob(j.id, { error: e.message, next_at: now + 15 * 60000 }));
    const plan = st.setting("keepAwakePlanned", false) && st.occurrences(now, now + 24 * 3600000).some((o) => o.status === "SCHEDULED");
    ui.keepAwake?.(!!plan, "lectureflow-plan");
  }
  function sync() {
    const from = Date.now() - 86400000;
    for (const s of st.setups()) {
      const c = withDefaults(s.config);
      st.syncOccurrences(s.id, s.enabled && T.check(c.schedule).length === 0 ? T.occurrences(s.id, c.schedule, { from, limit: HORIZON }).filter((o) => o.start < Date.now() + HORIZON * 86400000) : []);
    }
  }
  function missed(o, why) {
    st.markOccurrence(o.id, "MISSED", why);
    st.log(null, "scheduler", "Missed: " + o.name + " (" + o.date + ") – " + why, "error");
    audit.write({ app: "lectureflow", action: "Lecture missed", operationId: o.id, result: "failed", note: o.name + ": " + why });
    notice({ title: "LectureFlow: lecture missed", body: o.name + " (" + o.date + "): " + why });
    changed();
  }
  function start(setup, occ, manual) {
    const r = new Run(ctx(), { setup, occurrence: manual ? null : occ, manual, start: occ.start, end: occ.end });
    if (!manual && !st.lock(occ.id, r.id)) return null;
    runner = r;
    changed();
    r.run().catch((e) => console.error("[LectureFlow]", e)).finally(() => { if (runner === r) runner = null; changed(); });
    return r;
  }
  /** Sessions left active by a crash, a restart or a power cut. Their evidence is kept and reported. */
  async function recover() {
    st.releaseStaleLocks();
    for (const s of st.unfinished()) {
      const reason = "The application closed during the lecture (crash, restart, shutdown or power cut). Evidence written until then is kept.";
      st.updateSession(s.id, { outcome: s.actualStart ? "PARTIALLY_COMPLETED" : "FAILED", state: s.actualStart ? "PARTIALLY_COMPLETED" : "FAILED", reason, actualEnd: s.actualEnd || null });
      st.setState(s.id, s.actualStart ? "PARTIALLY_COMPLETED" : "FAILED", reason);
      if (s.occurrenceId) { st.markOccurrence(s.occurrenceId, "PARTIALLY_COMPLETED", reason); st.unlock(s.occurrenceId); }
      st.log(s.id, "recovery", reason, "error");
      if (s.folder && fs.existsSync(s.folder)) await writeReports(ctx(), s.id).catch(() => {});
    }
  }
  async function job(j) {
    const c = ctx(), s = st.session(j.session_id);
    if (!s) return st.updateJob(j.id, { status: "dropped" });
    const tries = j.attempts + 1;
    if (j.kind === "attendance") {
      const setup = st.get("select * from lecture_setups where id = ?", s.setupId);
      const r = await fetchAttendance(c, st.setupRow(setup), s.id, s.actualStart, s.actualEnd, (m, status) => st.log(s.id, "attendance", m, status));
      if (r.complete) {
        st.updateJob(j.id, { status: "done", attempts: tries });
        await writeReports(c, s.id);
        if (s.outcome === "ATTENDANCE_PENDING") { st.updateSession(s.id, { outcome: "COMPLETED", state: "COMPLETED" }); st.setState(s.id, "COMPLETED", "Official attendance received"); notice({ title: "LectureFlow: attendance received", body: s.name + ": the reports were updated with verified attendance." }); }
      } else if (!r.retry || tries >= 8) {
        st.updateJob(j.id, { status: "failed", attempts: tries, error: r.status });
        await writeReports(c, s.id);
        if (s.outcome === "ATTENDANCE_PENDING") { const why = "Official attendance was not available after " + tries + " attempts: " + r.status; st.updateSession(s.id, { outcome: "PARTIALLY_COMPLETED", state: "PARTIALLY_COMPLETED", reason: why }); st.setState(s.id, "PARTIALLY_COMPLETED", why); }
      } else st.updateJob(j.id, { attempts: tries, next_at: Date.now() + Math.min(240, 10 * 2 ** tries) * 60000, error: r.status });
    } else if (j.kind === "sync") {
      try {
        await copyVerified(j.payload.from, j.payload.to);
        fs.rmSync(j.payload.from, { recursive: true, force: true });
        st.updateSession(s.id, { folder: j.payload.to });
        st.updateJob(j.id, { status: "done", attempts: tries });
        st.log(s.id, "sync", "Session copied to the network folder", "success");
      } catch (e) {
        try { if (fs.existsSync(j.payload.to) && fs.existsSync(j.payload.from)) fs.rmSync(j.payload.to, { recursive: true, force: true }); } catch { /* Next try. */ }
        st.updateJob(j.id, { attempts: tries, next_at: Date.now() + Math.min(240, 15 * 2 ** tries) * 60000, error: e.message, status: tries >= 20 ? "failed" : "pending" });
      }
    }
    changed();
  }
  function close() {
    clearInterval(timer);
    timer = null;
    if (runner) runner.stop("operator", "Signed out");
    try { drivers?.meet?.close?.(); drivers?.presentation?.close?.(); } catch { /* Gone. */ }
    st?.close();
    st = null; owner = ""; drivers = null; google = null; recovered = false; dirty = true;
    ui.keepAwake?.(false, "lectureflow-plan");
  }

  // Input checks
  const id = (x, n = "id") => V.str(x, n, { max: 80, allowEmpty: false });
  const str = (v, n, max = 300) => V.str(v ?? "", n, { max });
  const num = (v, n, lo, hi) => V.intRange(Math.round(Number(v)), n, lo, hi);
  const bool = (v) => v === true;
  const oneOf = (v, n, list) => V.oneOf(v, n, list);
  /** Check a setup from the form and return the stored form. Invalid configurations are refused with all reasons. */
  function checkSetup(raw) {
    if (!V.isPlainObject(raw)) throw fail("Invalid setup.");
    const c = withDefaults(raw.config || {}), e = [];
    const name = str(raw.name, "Lecture setup name", 120).trim();
    if (!name) e.push("Enter a lecture setup name.");
    const cfg = {
      info: Object.fromEntries(Object.keys(DEFAULTS.info).map((k) => [k, str(c.info[k], k, k === "description" ? 2000 : 200)])),
      meet: { url: str(c.meet.url, "Meeting link", 2048).trim(), role: oneOf(c.meet.role, "role", ["host", "participant"]), mic: bool(c.meet.mic), camera: bool(c.meet.camera), admit: oneOf(c.meet.admit, "admission", ["manual", "auto"]), end: oneOf(c.meet.end, "end", ["leave", "end-all"]), name: str(c.meet.name ?? "LectureFlow", "Display name", 60).trim() || "LectureFlow", passcode: str(c.meet.passcode ?? "", "Passcode", 40).trim(), muteAll: bool(c.meet.muteAll), camerasOff: bool(c.meet.camerasOff) },
      output: { folder: c.output.folder ? V.absPath(c.output.folder, "Output folder") : "", subfolders: c.output.subfolders !== false, localFirst: bool(c.output.localFirst), recordingName: str(c.output.recordingName, "Recording name", 80) || "Google_Meet_Recording", screenshotName: str(c.output.screenshotName, "Screenshot name", 80) || "Screenshot_{n}_{time}", reportName: str(c.output.reportName, "Report name", 80) || "{lecture}_{date}" },
      schedule: { mode: oneOf(c.schedule.mode, "mode", ["once", "recurring", "custom"]), startDate: str(c.schedule.startDate, "Start date", 10), endDate: str(c.schedule.endDate, "End date", 10), startTime: str(c.schedule.startTime, "Start time", 5), endTime: str(c.schedule.endTime, "End time", 5), tz: str(c.schedule.tz, "Time zone", 60) || "Asia/Kolkata", days: V.arr(c.schedule.days || [], "days", 7).map(Number), dates: V.arr(c.schedule.dates || [], "dates", 1000).map(String), excluded: V.arr(c.schedule.excluded || [], "excluded", 1000).map(String), prepMinutes: num(c.schedule.prepMinutes ?? 5, "Preparation time", 0, 60) },
      recording: { enabled: bool(c.recording.enabled), resolution: oneOf(c.recording.resolution, "resolution", Object.keys(Q.RES)), fps: num(c.recording.fps, "Frame rate", 5, 60), limitMB: num(c.recording.limitMB, "Size limit", 0, 100000), bitrateKbps: num(c.recording.bitrateKbps || 0, "Bitrate", 0, 100000), codec: oneOf(c.recording.codec, "codec", ["hevc", "h264"]), segmentMin: num(c.recording.segmentMin || 0, "Segment length", 0, 600), meetAudio: c.recording.meetAudio !== false, lectureAudio: c.recording.lectureAudio !== false, micAudio: c.recording.micAudio === true, micNoise: oneOf(c.recording.micNoise || "standard", "noise cancelling", ["off", "standard", "strong"]), micDevice: str(c.recording.micDevice || "", "microphone", 300), deleteMaster: c.recording.deleteMaster !== false },
      screenshots: { enabled: bool(c.screenshots.enabled), intervalSec: num(c.screenshots.intervalSec, "Screenshot interval", 15, 3600), atStart: bool(c.screenshots.atStart), atEnd: bool(c.screenshots.atEnd), afterReconnect: bool(c.screenshots.afterReconnect), format: oneOf(c.screenshots.format, "format", ["png", "jpeg"]), quality: num(c.screenshots.quality, "Quality", 40, 100) },
      attendance: { enabled: bool(c.attendance.enabled), threshold: num(c.attendance.threshold, "Attendance threshold", 1, 100), graceMin: num(c.attendance.graceMin, "Late joining grace", 0, 240), earlyMin: num(c.attendance.earlyMin, "Early leaving threshold", 0, 240), api: bool(c.attendance.api), observe: bool(c.attendance.observe), idColumn: str(c.attendance.idColumn, "column", 200), nameColumn: str(c.attendance.nameColumn, "column", 200) },
      completion: { stopAt: oneOf(c.completion.stopAt, "stop", ["scheduled", "video"]), afterVideo: oneOf(c.completion.afterVideo, "after video", ["closing", "end", "wait"]), openingSec: num(c.completion.openingSec, "Opening slide", 0, 600), closingSlide: bool(c.completion.closingSlide), leave: bool(c.completion.leave), endForAll: bool(c.completion.endForAll), reports: bool(c.completion.reports), popup: bool(c.completion.popup), notify: bool(c.completion.notify), autoNext: c.completion.autoNext !== false },
      recovery: { retries: num(c.recovery.retries, "Retries", 0, 10), retryIntervalSec: num(c.recovery.retryIntervalSec, "Retry interval", 5, 600), missed: oneOf(c.recovery.missed, "missed", ["join-late", "skip"]), lateLimitMin: num(c.recovery.lateLimitMin, "Late limit", 0, 240), network: "retry", playback: "resume", recording: oneOf(c.recovery.recording, "recording", ["restart", "continue"]) },
      presentation: { openingTitle: str(c.presentation.openingTitle, "Opening title", 200), openingText: str(c.presentation.openingText, "Opening text", 500), closingTitle: str(c.presentation.closingTitle, "Closing title", 200), closingText: str(c.presentation.closingText, "Closing text", 500), badge: c.presentation.badge !== false, showWindow: c.presentation.showWindow !== false },
    };
    const detected = platform(cfg.meet.url);
    if (!detected || (c.meet.provider && c.meet.provider !== detected)) {
      e.push(c.meet.provider === "zoom" ? "Enter a Zoom invitation link including the meeting ID, or change the platform." : c.meet.provider === "meet" ? "Enter a Google Meet link like https://meet.google.com/abc-defg-hij, or change the platform." : "Enter a Google Meet link or a Zoom invitation link.");
    }
    if (!cfg.output.folder) e.push("Choose an output folder.");
    e.push(...T.check(cfg.schedule));
    if (cfg.meet.end === "end-all" || cfg.completion.endForAll) { cfg.completion.endForAll = cfg.meet.role === "host"; if (cfg.meet.role !== "host") e.push("Only a host can end the meeting for everyone."); }
    const media = V.arr(raw.media || [], "videos", 50).map((m) => ({ path: V.absPath(m.path, "Video"), duration: Number(m.duration) || 0, width: Number(m.width) || 0, height: Number(m.height) || 0, size: Number(m.size) || 0, audio: m.audio === true ? true : m.audio === false ? false : null, playable: m.playable === true }));
    if (!media.length) e.push("Choose at least one lecture video.");
    for (const m of media) if (!VIDEO.includes(path.extname(m.path).slice(1).toLowerCase())) e.push(path.basename(m.path) + " is not a supported video type.");
    const roster = raw.roster === undefined ? undefined : V.arr(raw.roster, "roster", 20000).map((r) => Object.fromEntries(["studentId", "enrollment", "name", "email", "company", "course", "batch", "department"].map((k) => [k, str(r[k], k, 200)])));
    return { problems: e, setup: { id: raw.id ? id(raw.id) : "S" + crypto.randomBytes(6).toString("hex"), name, enabled: raw.enabled !== false, config: cfg, media }, roster };
  }
  const outputDirs = () => new Set(st.all("select folder from lecture_sessions where folder is not null").map((r) => path.resolve(r.folder)));
  /** Open or show only files inside LectureFlow session folders or chosen output folders. */
  function allowed(p) {
    const f = path.resolve(V.absPath(p, "path"));
    const roots = [...outputDirs(), ...st.setups().map((s) => s.config.output?.folder).filter(Boolean).map((x) => path.resolve(x)), path.resolve(drivers.staging)];
    if (!roots.some((r) => f === r || f.startsWith(r + path.sep))) throw fail("This file is not part of LectureFlow.", "PERMISSION");
    return f;
  }
  /** A video of one of this employee's setups, or a file granted in this session. */
  const own = (p) => (st.setups().some((s) => s.media.some((m) => path.resolve(m.path) === path.resolve(p))) ? p : read(p));
  const preview = (s, limit = 60) => {
    const occ = T.occurrences("preview", s, { from: Date.now() - 60000, limit });
    return { problems: T.check(s), count: T.check(s).length ? 0 : T.dates(s).length, list: occ.map((o) => ({ date: o.date, start: o.start, end: o.end, weekday: T.weekday(o.date) })) };
  };
  const conflictsOf = (setupId, s) => {
    const mine = T.occurrences(setupId, s, { from: Date.now(), limit: HORIZON });
    const others = st.occurrences(Date.now(), Date.now() + HORIZON * 86400000).filter((o) => o.setup_id !== setupId && o.status === "SCHEDULED").map((o) => ({ id: o.id, setupId: o.setup_id, name: o.name, date: o.date, start: o.start_at, end: o.end_at, prep: o.prep }));
    return T.conflicts(mine, others).map(([a, b]) => ({ date: a.date, start: a.start, name: b.name, otherStart: b.start, otherEnd: b.end })).slice(0, 50);
  };
  const tzDay = (tz) => { const d = T.dateIn(Date.now(), tz); return [T.zoned(d, "00:00", tz), T.zoned(T.addDays(d, 1), "00:00", tz)]; };
  async function state() {
    engine();
    const tz = st.setting("timezone", "Asia/Kolkata"), [a, b] = tzDay(tz);
    const next = st.occurrences(Date.now(), Date.now() + 60 * 86400000).filter((o) => o.status === "SCHEDULED").slice(0, 12);
    return {
      live: runner ? runner.view() : null,
      encode: runner?.encodeProgress ?? null,
      overview: st.overview(Date.now(), a, b),
      today: st.occurrences(a, b).map(occView),
      next: next.map(occView),
      recent: st.history({ limit: 8 }),
      reports: st.reports(null, 8),
      google: google.status(),
      meet: drivers.meet.state(), zoomLecture: platform(runner?.c.meet.url) === "zoom",
      signedIn: await drivers.signedIn().catch(() => false),
      meetShown: !!drivers.meet.shown?.(),
      meetFull: !!drivers.meet.full?.(),
      settings: { timezone: tz, keepAwakePlanned: st.setting("keepAwakePlanned", false), ffmpegFolder: st.setting("ffmpegFolder", ""), startup: ui.startup?.() ?? null, retentionDays: st.setting("retentionDays", 0) },
      tools: (() => { const t = ctx().tools(); return { ffmpeg: !!t.ffmpeg, ffprobe: !!t.ffprobe, version: t.version || "" }; })(),
      storage: (() => { try { const f = st.setups().find((s) => s.config.output?.folder)?.config.output.folder; if (!f || !fs.existsSync(f)) return null; const x = fs.statfsSync(f); return { folder: f, free: x.bavail * x.bsize, total: x.blocks * x.bsize }; } catch { return null; } })(),
    };
  }
  const occView = (o) => ({ id: o.id, setupId: o.setup_id, name: o.name, date: o.date, start: o.start_at, end: o.end_at, status: o.status, note: o.note, session: o.session_id });
  async function thumbs(list, width = 320) { return Promise.all(list.map(async (x) => ({ ...x, thumb: x.status === "captured" && x.path && fs.existsSync(x.path) ? await drivers.thumb(x.path, width) : "" }))); }
  function readRoster(file) {
    const XLSX = require("xlsx");
    const wb = XLSX.read(fs.readFileSync(file), { type: "buffer" });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(ws, { defval: "", raw: false }).slice(0, 20000);
    const columns = Object.keys(rows[0] || {});
    const find = (re) => columns.find((c) => re.test(c)) || "";
    const mapping = { studentId: find(/student.?id|^id$|roll|usn/i), enrollment: find(/enrol?ment|registration|reg.?no/i), name: find(/name/i), email: find(/e-?mail/i), company: find(/company|organi[sz]ation|employer/i), course: find(/course|program/i), batch: find(/batch/i), department: find(/department|dept/i) };
    return { file: path.basename(file), columns, mapping, rows: rows.map((r) => Object.fromEntries(columns.map((c) => [c, String(r[c]).slice(0, 200)]))) };
  }
  async function diagnostics(only) {
    engine();
    const c = ctx(), t = c.tools(), out = [];
    const add = (id, name, state, detail, fix = "") => out.push({ id, name, state, detail, fix });
    const want = (k) => !only || only === k;
    if (want("electron")) add("electron", "Electron and Chromium", "passed", "Electron " + process.versions.electron + ", Chromium " + process.versions.chrome + ", Node " + process.versions.node + ".");
    if (want("browser")) { const s = drivers.meet.state(); add("browser", "Embedded Google Meet browser", s.state === "unsupported" ? "failed" : drivers.meet.open === off ? "failed" : "passed", s.state === "unsupported" ? "Google refused sign-in inside the embedded browser." : "WebContentsView with session persist:lectureflow-google-meet. Current page: " + s.state + ".", s.state === "unsupported" ? "Google may block embedded sign-in. See the known limitations document." : ""); }
    if (want("account")) { const ok = await c.signedIn().catch(() => false); add("account", "Google session in the meeting browser", ok ? "passed" : "manual", ok ? "A Google sign-in is stored." : "Not signed in.", "Live Studio → Open meeting browser → sign in."); }
    if (want("api")) { const g = google.status(); if (!g.connected) add("api", "Google Meet API", "warning", g.configured ? "OAuth client entered; no account connected." : "No OAuth client is configured.", "LectureFlow → Settings → Google account."); else { try { await google.records("spaces/none", Date.now()); add("api", "Google Meet API", "passed", "Connected as " + (g.account || "the account") + "; the API answered."); } catch (e) { add("api", "Google Meet API", e.code === "GOOGLE_NOT_FOUND" || /invalid|filter/i.test(e.message) ? "passed" : "failed", e.code === "GOOGLE_NOT_FOUND" ? "The API answered." : e.message); } } }
    if (want("ffmpeg")) add("ffmpeg", "FFmpeg", t.ffmpeg ? "passed" : "warning", t.ffmpeg ? t.version + " – encoders: " + (require("./lf-media.cjs").workingEncoders(t).join(", ") || "none usable") : "Not found in PATH" + (st.setting("ffmpegFolder", "") ? " or in " + st.setting("ffmpegFolder", "") : "") + ".", t.ffmpeg ? "" : "Install FFmpeg (for example winget install Gyan.FFmpeg) or choose its folder in Settings. Needed for the size-limited final file.");
    if (want("ffprobe")) add("ffprobe", "FFprobe", t.ffprobe ? "passed" : "warning", t.ffprobe || "Not found. Recordings are still checked by reading the MP4 header and by playing them in Chromium.");
    if (want("db")) { const h = st.health(); add("db", "SQLite database", h === "ok" ? "passed" : "failed", "Schema version " + st.version() + ", integrity: " + h + ", file " + st.file + "."); }
    if (want("scheduler")) add("scheduler", "Scheduler", timer && Date.now() - lastTick < 20000 ? "passed" : "failed", "Last check " + Math.round((Date.now() - lastTick) / 1000) + " s ago; " + st.overview().upcoming + " upcoming lectures.");
    if (want("output")) for (const s of st.setups()) { const f = s.config.output?.folder; if (!f) continue; try { fs.mkdirSync(f, { recursive: true }); const p = path.join(f, ".lf-diag-" + process.pid); fs.writeFileSync(p, "x"); fs.rmSync(p); const x = fs.statfsSync(f); add("output:" + s.id, "Output folder of " + s.name, x.bavail * x.bsize > 2e9 ? "passed" : "warning", f + " – " + (x.bavail * x.bsize / 1e9).toFixed(1) + " GB free" + (/^\\\\/.test(f) ? " (network path)" : "") + "."); } catch (e) { add("output:" + s.id, "Output folder of " + s.name, "failed", f + ": " + e.message, "Reconnect the drive or choose another folder."); } }
    if (want("resources")) { const free = os.freemem() / 1e9; add("resources", "Processor and memory", free > 1.5 ? "passed" : "warning", os.cpus()[0]?.model + ", " + os.cpus().length + " threads; " + free.toFixed(1) + " of " + (os.totalmem() / 1e9).toFixed(1) + " GB free."); }
    if (want("capture")) add("capture", "Presentation and recording capture", "manual", "Presenting uses the lecture window as a shared tab (picture and sound); recording captures the meeting view. Participant-side reception can only be confirmed with a second device in a real meeting.", "Run the end-to-end test in the user guide with a second device.");
    return out;
  }
  const S = (x) => st.session(id(x, "session"));

  const ops = {
    "lectureflow.state": state,
    /** For the indicator in the main bar: cheap, called on every change. */
    "lectureflow.live": () => (engine(), runner ? { id: runner.id, name: runner.setup.name, state: runner.state, start: runner.start, end: runner.end, recording: !!runner.rec } : null),
    "lectureflow.calendar": ({ from, to }) => { engine(); const a = Number(from), b = Number(to); if (!(b > a) || b - a > 120 * 86400000) throw fail("Wrong date range."); return st.occurrences(a, b).map(occView); },
    "lectureflow.setups": () => (engine(), st.setups().map((s) => ({ ...s, next: st.occurrences(Date.now(), Date.now() + HORIZON * 86400000).find((o) => o.setup_id === s.id && o.status === "SCHEDULED") || null }))),
    "lectureflow.setup": ({ id: x }) => { engine(); const s = st.setup(id(x)); if (!s) throw fail("This setup no longer exists.", "NOT_FOUND"); return { ...s, config: withDefaults(s.config), roster: st.roster(s.id) }; },
    "lectureflow.defaults": () => ({ ...DEFAULTS, schedule: { ...DEFAULTS.schedule, startDate: T.dateIn(Date.now(), "Asia/Kolkata"), endDate: T.addDays(T.dateIn(Date.now(), "Asia/Kolkata"), 30) } }),
    "lectureflow.preview": ({ schedule, id: x }) => { engine(); const c = withDefaults({ schedule }).schedule; return { ...preview(c), conflicts: T.check(c).length ? [] : conflictsOf(x || "new", c) }; },
    "lectureflow.save": ({ setup, schedule: on }) => {
      engine();
      const { problems, setup: s, roster } = checkSetup(setup);
      if (problems.length) throw fail(problems.join(" "), "INVALID_SETUP");
      if (st.setup(s.id) && runner?.setup.id === s.id) throw fail("This lecture is running. Edit it after it ends.", "BUSY");
      st.saveSetup({ ...s, enabled: on === undefined ? s.enabled : on === true });
      if (roster) st.setRoster(s.id, roster);
      dirty = true;
      sync();
      audit.write({ app: "lectureflow", action: "Save lecture setup", operationId: s.id, result: "success", note: s.name });
      changed();
      return { id: s.id, conflicts: conflictsOf(s.id, s.config.schedule) };
    },
    "lectureflow.check": ({ setup }) => { engine(); return checkSetup(setup).problems; },
    "lectureflow.toggle": ({ id: x, on }) => { engine(); st.setEnabled(id(x), on === true); dirty = true; sync(); changed(); },
    "lectureflow.duplicate": ({ id: x }) => { engine(); const s = st.setup(id(x)); if (!s) throw fail("Not found.", "NOT_FOUND"); const n = "S" + crypto.randomBytes(6).toString("hex"); st.saveSetup({ ...s, id: n, name: (s.name + " (copy)").slice(0, 120), enabled: false }); st.setRoster(n, st.roster(s.id)); changed(); return n; },
    "lectureflow.delete": async ({ id: x }) => { engine(); const s = st.setup(id(x)); if (!s) return; if (runner?.setup.id === s.id) throw fail("This lecture is running.", "BUSY"); if (!(await ui.confirm({ message: "Delete “" + s.name + "”?", detail: "Its future lectures are cancelled. Past sessions, recordings and reports stay.", action: "Delete" }))) return; st.deleteSetup(s.id); audit.write({ app: "lectureflow", action: "Delete lecture setup", operationId: s.id, result: "success", note: s.name }); changed(); },
    "lectureflow.test": async ({ setup }) => { engine(); const { setup: s } = checkSetup(setup); const others = conflictsOf(s.id, s.config.schedule); return readiness(ctx(), s, { deep: true, others }); },
    "lectureflow.cancelOccurrence": ({ id: x }) => { engine(); const o = st.occurrence(id(x, "occurrence")); if (o?.status === "SCHEDULED") { st.markOccurrence(o.id, "CANCELLED", "Cancelled by the operator"); changed(); } },
    "lectureflow.runNow": async ({ id: x }) => {
      engine();
      if (runner) throw fail("A lecture is already running: “" + runner.setup.name + "”.", "BUSY");
      const s = st.setup(id(x));
      if (!s) throw fail("Not found.", "NOT_FOUND");
      const { problems } = checkSetup({ ...s, roster: undefined });
      if (problems.length) throw fail(problems.join(" "), "INVALID_SETUP");
      const c = withDefaults(s.config), len = T.zoned("2000-01-01", c.schedule.endTime, "UTC") - T.zoned("2000-01-01", c.schedule.startTime, "UTC");
      if (!(await ui.confirm({ message: "Run “" + s.name + "” now?", detail: "LectureFlow joins " + c.meet.url + ", presents the lecture video for " + Math.round(len / 60000) + " minutes, records and takes screenshots. Participants see the recording notice on the opening slide.", action: "Run now" }))) return null;
      const now = Date.now();
      start(s, { id: "manual", start: now, end: now + len, prep: 0 }, true);
      audit.write({ app: "lectureflow", action: "Run lecture now", operationId: runner?.id, result: "success", note: s.name });
      return runner?.id;
    },
    "lectureflow.control": async ({ action }) => {
      engine();
      const a = oneOf(action, "action", ["pause", "resume", "restart", "screenshot", "attendance", "show", "stop", "emergency", "recStop", "recStart", "mic", "camera", "muteAll", "camerasOff"]);
      if (!runner) throw fail("No lecture is running.", "IDLE");
      if (a === "stop" && !(await ui.confirm({ message: "Stop the lecture now?", detail: "Presenting and recording stop, the meeting is left and reports are generated. The session is marked as partially completed.", action: "Stop lecture" }))) return;
      if (a === "recStop" && !(await ui.confirm({ message: "Stop the recording?", detail: "The lecture, presenting and screenshots go on. The recording so far is saved and checked; you can start a new recording later.", action: "Stop recording" }))) return;
      if (a === "emergency" && !(await ui.confirm({ message: "Emergency stop?", detail: "Everything stops at once, without the closing slide. Evidence recorded so far is kept.", action: "Emergency stop" }))) return;
      await runner.control(a);
      audit.write({ app: "lectureflow", action: "Lecture control: " + a, operationId: runner?.id, result: "success" });
    },
    /** Sound of the running recording: { source: meet|lecture|mic, gain 0–2 } or { noise: off|standard|strong }; without arguments only the levels. */
    "lectureflow.audio": async ({ source, gain, noise } = {}) => {
      engine();
      if (!runner) return { gains: {}, levels: {}, mic: false, noise: "standard", idle: true };
      const o = {};
      if (source !== undefined) { o.source = oneOf(source, "source", ["meet", "lecture", "mic"]); o.gain = Math.max(0, Math.min(2, Number(gain))); if (!Number.isFinite(o.gain)) throw fail("Wrong volume.", "INPUT"); }
      if (noise !== undefined) o.noise = oneOf(noise, "noise cancelling", ["off", "standard", "strong"]);
      return runner.audio(o);
    },
    "lectureflow.browser": ({ url, show = true } = {}) => { engine(); const u = url ? str(url, "url", 2048) : runner?.c.meet.url || "https://meet.google.com/"; drivers.meet.open(u, show === true); },
    "lectureflow.view": ({ show, rect, full, nav } = {}) => {
      engine();
      if (rect !== undefined) { const n = (k) => { const v = Number(rect?.[k]); if (!Number.isFinite(v) || v < 0 || v > 20000) throw fail("Wrong place."); return Math.round(v); }; drivers.meet.place(rect ? { x: n("x"), y: n("y"), width: n("width"), height: n("height") } : null); }
      if (show === true) drivers.meet.show(); else if (show === false) drivers.meet.hide();
      if (full !== undefined) drivers.meet.fullscreen(full === true);
      if (nav) drivers.meet.nav(oneOf(nav, "nav", ["back", "forward", "reload", "zoomIn", "zoomOut", "zoomReset"]));
    },
    /** Google sign-in in the meeting view; afterwards Google continues to the meeting link. */
    "lectureflow.signIn": ({ url, provider } = {}) => { engine(); if (provider === "zoom") { if (drivers.meet.state().state === "incall") throw fail("Leave the current meeting before switching accounts."); drivers.meet.zoomSignIn(); return; } const u = url ? str(url, "url", 2048) : runner?.c.meet.url || ""; drivers.meet.signIn(meetUrl(u) ? u : undefined); },
    "lectureflow.signOut": async () => { engine(); if (runner) throw fail("A lecture is running.", "BUSY"); if (await ui.confirm({ message: "Sign the meeting browser out of Google?", detail: "Scheduled lectures need the Google sign-in again before they can join.", action: "Sign out" })) await drivers.meet.signOut(); },
    "lectureflow.pickVideos": async () => {
      engine();
      const list = await ui.pick({ title: "Choose lecture videos", multiple: true, kind: "media", name: "Videos", extensions: VIDEO });
      return Promise.all(list.map((f) => info(chosen(V.absPath(f, "video")))));
    },
    "lectureflow.videoInfo": async ({ paths }) => { engine(); return Promise.all(V.arr(paths, "paths", 50).map((f) => { const p = V.absPath(f, "video"); if (!VIDEO.includes(path.extname(p).slice(1).toLowerCase())) throw fail(path.basename(p) + " is not a supported video type."); return info(own(p)); })); },
    /** Watch a chosen lecture video in a player window of this application. */
    "lectureflow.previewVideo": ({ path: p }) => { engine(); const f = own(V.absPath(p, "video")); if (!VIDEO.includes(path.extname(f).slice(1).toLowerCase())) throw fail("Not a supported video type."); drivers.player(f); },
    "lectureflow.convert": async ({ path: p }) => {
      engine();
      const f = read(V.absPath(p, "video")), t = ctx().tools();
      if (!t.ffmpeg) throw fail("FFmpeg is needed to convert videos. Install it or choose its folder in LectureFlow settings.", "NO_FFMPEG");
      const out = f.replace(/\.[^.]+$/, "") + "_LectureFlow.mp4";
      if (fs.existsSync(out)) throw fail("A converted file already exists: " + out);
      if (!(await ui.confirm({ message: "Convert “" + path.basename(f) + "” to MP4?", detail: "A new file is written next to it:\n" + out + "\nThe original is not changed.", action: "Convert" }))) return null;
      require("./lf-media.cjs").findTools(st.setting("ffmpegFolder", ""));
      await require("./lf-media.cjs").runFfmpeg(["-hide_banner", "-nostdin", "-n", "-i", f, "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", out]);
      return info(out);
    },
    "lectureflow.pickFolder": async () => { const [d] = await ui.pick({ title: "Choose the output folder", folder: true, create: true, kind: "output" }); return d ? testFolder(d) : null; },
    "lectureflow.testFolder": ({ folder }) => testFolder(V.absPath(folder, "folder")),
    "lectureflow.roster": async () => { const [f] = await ui.pick({ title: "Choose the expected student list", kind: "list", name: "Excel or CSV lists", extensions: ["xlsx", "xls", "csv"] }); return f ? readRoster(chosen(V.absPath(f, "list"))) : null; },
    "lectureflow.history": (f = {}) => { engine(); return st.history({ from: Number(f.from) || 0, to: Number(f.to) || 8.64e15, q: str(f.q, "search", 100), outcome: f.outcome ? oneOf(f.outcome, "status", ["COMPLETED", "PARTIALLY_COMPLETED", "FAILED", "CANCELLED", "ATTENDANCE_PENDING", "MISSED"]) : "", limit: 1000 }); },
    "lectureflow.session": async ({ id: x }) => {
      engine();
      const s = S(x);
      if (!s) throw fail("Unknown session.", "NOT_FOUND");
      const m = model(ctx(), s.id);
      return { session: s, states: st.states(s.id), logs: st.logs({ sessionId: s.id, limit: 2000 }), errors: st.errors(s.id), screenshots: await thumbs(st.screenshots(s.id), 240), recordings: st.recordings(s.id), reports: st.reports(s.id), jobs: st.jobs(s.id), attendance: m.attendance, roster: m.roster, tz: m.tz };
    },
    "lectureflow.match": ({ id: x, student, participant }) => { engine(); const s = S(x); st.setMatch(s.id, num(student, "student", 0, 20000), participant == null ? null : str(participant, "participant", 300)); },
    "lectureflow.retryReports": async ({ id: x }) => { engine(); const s = S(x); const r = await writeReports(ctx(), s.id, (m, status) => st.log(s.id, "reports", m, status)); changed(); return r; },
    "lectureflow.retryAttendance": async ({ id: x }) => { engine(); const s = S(x); if (!s.actualStart) throw fail("This lecture never started."); st.addJob(s.id, "attendance", {}, Date.now()); await tick(); return st.jobs(s.id); },
    "lectureflow.export": async ({ ids }) => {
      engine();
      const list = V.arr(ids, "sessions", 1000).map((x) => S(x)).filter(Boolean);
      const [d] = await ui.pick({ title: "Choose a folder for the export", folder: true, create: true, kind: "output" });
      if (!d) return null;
      const ExcelJS = require("exceljs"), wb = new ExcelJS.Workbook(), ws = wb.addWorksheet("Lecture History");
      ws.columns = [["Lecture", 30], ["Date", 12], ["Scheduled start", 20], ["Actual start", 20], ["Actual end", 20], ["Duration (min)", 12], ["Max participants", 12], ["Screenshots", 10], ["Status", 22], ["Reason", 50], ["Folder", 60]].map(([header, width]) => ({ header, width }));
      ws.getRow(1).font = { bold: true };
      const iso = (t) => (t ? new Date(t).toLocaleString("en-IN") : "");
      for (const s of list) ws.addRow([s.name, s.scheduledStart ? new Date(s.scheduledStart).toISOString().slice(0, 10) : "", iso(s.scheduledStart), iso(s.actualStart), iso(s.actualEnd), s.actualStart && s.actualEnd ? Math.round((s.actualEnd - s.actualStart) / 60000) : "", s.summary.maxParticipants ?? "", s.screenshots, s.outcome || s.state, s.reason || "", s.folder || ""]);
      const f = path.join(d, "LectureFlow_History_" + new Date().toISOString().slice(0, 10) + "_" + crypto.randomBytes(2).toString("hex") + ".xlsx");
      await wb.xlsx.writeFile(f);
      return f;
    },
    "lectureflow.recordings": () => { engine(); return st.recordings().map((r) => ({ ...r, exists: !!r.path && fs.existsSync(r.path) })); },
    "lectureflow.play": ({ id: x }) => { engine(); const r = st.recording(num(x, "recording", 1, 1e12)); if (!r?.path || !fs.existsSync(r.path)) throw fail("The recording file is missing."); drivers.player(allowed(r.path)); },
    "lectureflow.compress": async ({ id: x, limitMB = 500, resolution = "1080p", codec = "hevc" }) => {
      engine();
      const r = st.recording(num(x, "recording", 1, 1e12)), t = ctx().tools();
      if (!r?.path || !fs.existsSync(r.path)) throw fail("The recording file is missing.");
      if (!t.ffmpeg) throw fail("FFmpeg is needed for compression.", "NO_FFMPEG");
      const lim = num(limitMB, "Size limit", 10, 100000), res = oneOf(resolution, "resolution", Object.keys(Q.RES)), cd = oneOf(codec, "codec", ["hevc", "h264"]);
      const out = r.path.replace(/\.(mp4|webm)$/i, "") + "_" + res + "_" + lim + "MBph.mp4";
      if (fs.existsSync(out)) throw fail("This compressed copy already exists.");
      if (!(await ui.confirm({ message: "Make a compressed copy?", detail: "Target: under " + lim + " MB per hour at " + res + " (" + cd.toUpperCase() + ").\nThe original recording is kept. Encoding can take a long time on this processor.", action: "Compress" }))) return null;
      const dur = r.duration || 3600, plan = Q.plan({ resolution: res, fps: Math.round(r.fps || 30), limitMB: lim, ffmpeg: true }, dur);
      const M = require("./lf-media.cjs");
      M.findTools(st.setting("ffmpegFolder", ""));
      const done = await M.fitSize({ input: r.path, output: out, plan, seconds: dur, codec: cd });
      const nid = st.addRecording({ sessionId: r.session_id, part: r.part, path: out, kind: "compressed", started: r.started });
      st.updateRecording(nid, { ended: r.ended, size: done.size, duration: r.duration, width: plan.width, height: plan.height, status: "valid", videoOk: true, audioOk: !!r.audio_ok, detail: "Compressed copy (" + done.encoder + "). Original kept." });
      changed();
      return out;
    },
    "lectureflow.deleteRecording": async ({ id: x }) => {
      engine();
      const r = st.recording(num(x, "recording", 1, 1e12));
      if (!r) return;
      if (!(await ui.confirm({ message: "Delete this recording file?", detail: r.path + "\nThis cannot be undone. Reports keep its details.", action: "Delete" }))) return;
      if (r.path && fs.existsSync(r.path)) fs.rmSync(allowed(r.path));
      st.updateRecording(r.id, { status: "deleted", detail: "Deleted by the operator on " + new Date().toLocaleString("en-IN") });
      audit.write({ app: "lectureflow", action: "Delete recording", operationId: String(r.id), result: "success", note: path.basename(r.path || "") });
      changed();
    },
    "lectureflow.screenshots": async ({ session } = {}) => { engine(); return thumbs(session ? st.screenshots(S(session).id) : st.allScreenshots(400), 240); },
    "lectureflow.screenshot": async ({ id: x }) => { engine(); const r = st.get("select * from screenshots where id = ?", num(x, "screenshot", 1, 1e12)); if (!r?.path || !fs.existsSync(r.path)) throw fail("The screenshot file is missing."); return drivers.thumb(allowed(r.path), 0); },
    "lectureflow.screenshotsPdf": async ({ session, ids }) => {
      engine();
      const s = S(session), want = new Set(V.arr(ids || [], "ids", 5000).map(Number));
      const shots = st.screenshots(s.id).filter((x) => x.status === "captured" && (!want.size || want.has(x.id)) && fs.existsSync(x.path));
      if (!shots.length) throw fail("No screenshots to put in the PDF.");
      const f = path.join(s.folder, "Reports", "Screenshots_" + crypto.randomBytes(2).toString("hex") + ".pdf");
      await new Promise((ok, no) => { const PDF = require("pdfkit"), doc = new PDF({ size: "A4", layout: "landscape", margin: 30 }), w = fs.createWriteStream(f); w.on("finish", ok); w.on("error", no); doc.pipe(w); shots.forEach((x, i) => { if (i) doc.addPage(); doc.fontSize(11).text(s.name + " · Screenshot " + x.seq + " · " + new Date(x.at).toLocaleString("en-IN") + (x.participants != null ? " · " + x.participants + " participants" : ""), 30, 20); doc.image(x.path, 30, 42, { fit: [doc.page.width - 60, doc.page.height - 80] }); }); doc.end(); });
      return f;
    },
    "lectureflow.exportScreenshots": async ({ ids }) => {
      engine();
      const list = V.arr(ids, "ids", 5000).map((x) => st.get("select * from screenshots where id = ?", Number(x))).filter((x) => x?.path && fs.existsSync(x.path));
      const [d] = await ui.pick({ title: "Choose a folder for the screenshots", folder: true, create: true, kind: "output" });
      if (!d) return 0;
      for (const x of list) fs.copyFileSync(allowed(x.path), path.join(d, path.basename(x.path)), fs.constants.COPYFILE_EXCL);
      return list.length;
    },
    "lectureflow.reports": () => (engine(), st.reports(null, 1000).map((r) => ({ ...r, exists: !!r.path && fs.existsSync(r.path) }))),
    "lectureflow.logs": (f = {}) => (engine(), st.logs({ limit: 2000, service: str(f.service, "service", 40), status: str(f.status, "status", 20) })),
    "lectureflow.open": ({ path: p, reveal }) => { engine(); const f = allowed(p); if (!fs.existsSync(f)) throw fail("The file or folder is missing."); reveal ? ui.reveal(f) : ui.open(f); },
    "lectureflow.settings": ({ timezone, keepAwakePlanned, ffmpegFolder, startup, retentionDays } = {}) => {
      engine();
      if (timezone !== undefined) { if (!T.validZone(timezone)) throw fail("Unknown time zone."); st.setSetting("timezone", timezone); }
      if (keepAwakePlanned !== undefined) st.setSetting("keepAwakePlanned", keepAwakePlanned === true);
      if (ffmpegFolder !== undefined) st.setSetting("ffmpegFolder", ffmpegFolder ? V.absPath(ffmpegFolder, "FFmpeg folder") : "");
      if (retentionDays !== undefined) st.setSetting("retentionDays", num(retentionDays, "Retention", 0, 3650));
      if (startup !== undefined) ui.startup?.(startup === true);
      changed();
    },
    "lectureflow.pickFfmpeg": async () => { engine(); const [d] = await ui.pick({ title: "Choose the folder that contains ffmpeg.exe", folder: true, kind: "output" }); if (!d) return null; if (!fs.existsSync(path.join(d, process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg"))) throw fail("ffmpeg.exe is not in this folder."); st.setSetting("ffmpegFolder", d); changed(); return d; },
    "lectureflow.googleConfigure": ({ clientId, clientSecret }) => { engine(); google.configure({ clientId: str(clientId, "Client ID", 200).trim(), clientSecret: str(clientSecret, "Client secret", 200).trim() }); changed(); return google.status(); },
    "lectureflow.googleConnect": async () => { engine(); const r = await google.connect(); audit.write({ app: "lectureflow", action: "Connect Google account", result: "success" }); changed(); return r; },
    "lectureflow.googleDisconnect": async () => { engine(); if (await ui.confirm({ message: "Disconnect the Google account?", detail: "Official attendance cannot be read until it is connected again.", action: "Disconnect" })) { await google.disconnect(); audit.write({ app: "lectureflow", action: "Disconnect Google account", result: "success" }); changed(); } },
    "lectureflow.googleTest": async ({ url }) => { engine(); const u = url || st.setups()[0]?.config.meet?.url; if (!meetUrl(u)) throw fail("Enter a Google Meet link to test."); const s = await google.space(require("./lf-meet.cjs").meetCode(u)); return { ok: true, space: s.name, uri: s.meetingUri, code: s.meetingCode }; },
    "lectureflow.diagnostics": ({ only } = {}) => diagnostics(only ? str(only, "test", 40) : null),
    "lectureflow.exportDiagnostics": async () => {
      const list = await diagnostics(null);
      const [d] = await ui.pick({ title: "Choose a folder for the diagnostics", folder: true, create: true, kind: "output" });
      if (!d) return null;
      const f = path.join(d, "LectureFlow_Diagnostics_" + new Date().toISOString().replace(/[:.]/g, "-") + ".json");
      fs.writeFileSync(f, JSON.stringify({ generated: new Date().toISOString(), app: "LectureFlow", electron: process.versions.electron, chrome: process.versions.chrome, os: os.type() + " " + os.release(), checks: list, recentErrors: st.all("select at, service, code, message, severity from error_logs order by id desc limit 100") }, null, 2));
      return f;
    },
  };
  async function info(f) {
    const size = fs.statSync(f).size;
    const p = await drivers.probe(f);
    return { path: f, name: path.basename(f), size, duration: p.duration || 0, width: p.width || 0, height: p.height || 0, audio: p.error ? null : !!p.audio, playable: !p.error, error: p.error || "" };
  }
  function testFolder(d) {
    fs.mkdirSync(d, { recursive: true });
    const probe = path.join(d, ".lectureflow-write-test-" + process.pid);
    let writable = true, error = "";
    try { fs.writeFileSync(probe, "ok"); fs.rmSync(probe); } catch (e) { writable = false; error = e.message; }
    let free = 0;
    try { const x = fs.statfsSync(d); free = x.bavail * x.bsize; } catch { /* Unknown. */ }
    return { folder: d, writable, error, free, network: /^\\\\/.test(d) };
  }
  return {
    ops: Object.fromEntries(Object.entries(ops).map(([k, f]) => [k, ["lectureflow", f]])),
    listen: () => { engine(); },
    resume: () => { if (st) { st.log(null, "scheduler", "The computer resumed from sleep. Schedules were checked again."); tick().catch(() => {}); } },
    close,
    busy: () => !!runner,
    planned: () => !!st && st.occurrences(Date.now(), Date.now() + 7 * 86400000).some((o) => o.status === "SCHEDULED"),
    live: () => (runner ? { name: runner.setup.name, state: runner.state, end: runner.end } : null),
    stop: () => runner?.stop("operator", "The application was closed"),
  };
}
module.exports = { createLectureFlow };
