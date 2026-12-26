"use strict";
// LectureFlow local database: SQLite through node:sqlite (built into the Node of Electron, no native module).
// Only metadata and file references are stored; videos, recordings and screenshots stay on disk.
// No Google credential is ever written here (see lf-google.cjs).
const fs = require("node:fs");
const path = require("node:path");
let sqlite;
const load = () => (sqlite ||= require("node:sqlite"));

const ACTIVE = ["PREPARING", "SYSTEM_CHECK", "BROWSER_INITIALIZING", "AUTHENTICATION_REQUIRED", "OPENING_MEETING", "WAITING_FOR_ADMISSION", "MEETING_CONNECTED", "PREPARING_PRESENTATION", "PRESENTATION_PERMISSION_REQUIRED", "BROADCASTING", "RECORDING", "RUNNING", "PAUSED", "RECONNECTING", "STOPPING", "FINALIZING_RECORDING", "GENERATING_REPORTS", "MANUAL_INTERVENTION_REQUIRED"];
const FINAL = ["COMPLETED", "PARTIALLY_COMPLETED", "FAILED", "CANCELLED", "MISSED", "ATTENDANCE_PENDING"];

// Each entry upgrades the schema by one version. Never edit a released entry: add a new one.
const MIGRATIONS = [
  `create table lecture_setups(id text primary key, name text not null, config text not null, enabled integer not null default 1, deleted integer not null default 0, created_at integer not null, updated_at integer not null);
   create table lecture_media(id integer primary key, setup_id text not null references lecture_setups(id) on delete cascade, position integer not null, path text not null, meta text not null default '{}', unique(setup_id, position));
   create table lecture_occurrences(id text primary key, setup_id text not null references lecture_setups(id) on delete cascade, date text not null, start_at integer not null, end_at integer not null, prep integer not null default 300000, status text not null default 'SCHEDULED', session_id text, note text, unique(setup_id, date));
   create index occ_time on lecture_occurrences(status, start_at);
   create table lecture_sessions(id text primary key, occurrence_id text references lecture_occurrences(id) on delete set null, setup_id text not null, name text not null, state text not null, outcome text, reason text, scheduled_start integer, scheduled_end integer, actual_start integer, actual_end integer, folder text, summary text not null default '{}', manual integer not null default 0, created_at integer not null);
   create index ses_time on lecture_sessions(created_at);
   create table session_states(id integer primary key, session_id text not null references lecture_sessions(id) on delete cascade, state text not null, at integer not null, note text);
   create table participant_records(id integer primary key, session_id text not null references lecture_sessions(id) on delete cascade, participant_key text not null, name text, email text, source text not null, verified integer not null default 0, unique(session_id, participant_key, source));
   create table participant_sessions(id integer primary key, participant_id integer not null references participant_records(id) on delete cascade, join_at integer not null, leave_at integer, source text not null);
   create table expected_students(id integer primary key, setup_id text not null references lecture_setups(id) on delete cascade, position integer not null, student_id text, enrollment text, name text, email text, company text, course text, batch text, department text);
   create table attendance_matches(id integer primary key, session_id text not null references lecture_sessions(id) on delete cascade, student_position integer not null, participant_key text not null, method text not null, reviewed integer not null default 1, unique(session_id, student_position));
   create table screenshots(id integer primary key, session_id text not null references lecture_sessions(id) on delete cascade, seq integer not null, at integer not null, elapsed integer, participants integer, playback real, path text, size integer, status text not null, sha256 text, error text, reason text, unique(session_id, seq));
   create table recordings(id integer primary key, session_id text not null references lecture_sessions(id) on delete cascade, part integer not null default 1, path text, kind text not null default 'live', started integer, ended integer, duration real, width integer, height integer, fps real, size integer, video_ok integer, audio_ok integer, status text not null, detail text);
   create table generated_reports(id integer primary key, session_id text not null references lecture_sessions(id) on delete cascade, kind text not null, path text, status text not null, at integer not null, error text);
   create table activity_logs(id integer primary key, session_id text, at integer not null, service text not null, event text not null, status text not null default 'info', code text, detail text, recovery text);
   create index log_ses on activity_logs(session_id, at);
   create table error_logs(id integer primary key, session_id text, at integer not null, service text not null, code text, message text not null, severity text not null, attempt integer, outcome text);
   create table application_settings(key text primary key, value text not null);
   create table execution_locks(occurrence_id text primary key, session_id text not null, owner text not null, at integer not null);
   create table pending_sync_jobs(id integer primary key, session_id text not null references lecture_sessions(id) on delete cascade, kind text not null, payload text not null default '{}', attempts integer not null default 0, next_at integer not null, status text not null default 'pending', error text, unique(session_id, kind));`,
];

const j = (s, d) => { try { return JSON.parse(s); } catch { return d; } };

class Store {
  constructor(file, { now = Date.now, owner = String(process.pid) } = {}) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.file = file;
    this.now = now;
    this.owner = owner;
    this.db = new (load().DatabaseSync)(file);
    this.db.exec("pragma journal_mode = wal; pragma foreign_keys = on; pragma busy_timeout = 5000; pragma synchronous = normal;");
    this.migrate();
    this.st = new Map();
  }
  q(sql) { let s = this.st.get(sql); if (!s) this.st.set(sql, (s = this.db.prepare(sql))); return s; }
  all(sql, ...a) { return this.q(sql).all(...a); }
  get(sql, ...a) { return this.q(sql).get(...a); }
  run(sql, ...a) { return this.q(sql).run(...a); }
  tx(fn) {
    this.db.exec("begin immediate");
    try { const r = fn(); this.db.exec("commit"); return r; } catch (e) { try { this.db.exec("rollback"); } catch { /* Already ended. */ } throw e; }
  }
  migrate() {
    const v = this.db.prepare("pragma user_version").get().user_version;
    if (v > MIGRATIONS.length) throw Object.assign(Error("The LectureFlow database was made by a newer version of this application."), { code: "DB_NEWER" });
    for (let i = v; i < MIGRATIONS.length; i++) this.tx(() => { this.db.exec(MIGRATIONS[i]); this.db.exec("pragma user_version = " + (i + 1)); });
  }
  version() { return this.db.prepare("pragma user_version").get().user_version; }
  health() { const r = this.db.prepare("pragma quick_check").get(); return Object.values(r)[0]; }
  close() { try { this.db.close(); } catch { /* Closed. */ } }
  /** A consistent copy once a day; the newest `keep` copies stay. */
  backup(dir, keep = 7) {
    fs.mkdirSync(dir, { recursive: true });
    const name = "lectureflow-" + new Date(this.now()).toISOString().slice(0, 10) + ".db", to = path.join(dir, name);
    if (fs.existsSync(to)) return to;
    this.db.exec("vacuum into '" + to.replace(/'/g, "''") + "'");
    const old = fs.readdirSync(dir).filter((f) => /^lectureflow-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort().reverse().slice(keep);
    for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
    return to;
  }

  // Setups
  setups() {
    return this.all("select * from lecture_setups where deleted = 0 order by name collate nocase").map((r) => this.setupRow(r));
  }
  setup(id) { const r = this.get("select * from lecture_setups where id = ? and deleted = 0", id); return r ? this.setupRow(r) : null; }
  setupRow(r) {
    return { id: r.id, name: r.name, enabled: !!r.enabled, config: j(r.config, {}), created: r.created_at, updated: r.updated_at,
      media: this.all("select path, meta from lecture_media where setup_id = ? order by position", r.id).map((m) => ({ path: m.path, ...j(m.meta, {}) })),
      roster: this.get("select count(*) n from expected_students where setup_id = ?", r.id).n };
  }
  saveSetup({ id, name, config, enabled = true, media = [] }) {
    const t = this.now();
    return this.tx(() => {
      if (this.get("select 1 from lecture_setups where id = ?", id)) this.run("update lecture_setups set name = ?, config = ?, enabled = ?, deleted = 0, updated_at = ? where id = ?", name, JSON.stringify(config), enabled ? 1 : 0, t, id);
      else this.run("insert into lecture_setups(id, name, config, enabled, created_at, updated_at) values (?,?,?,?,?,?)", id, name, JSON.stringify(config), enabled ? 1 : 0, t, t);
      this.run("delete from lecture_media where setup_id = ?", id);
      media.forEach((m, i) => { const { path: p, ...meta } = m; this.run("insert into lecture_media(setup_id, position, path, meta) values (?,?,?,?)", id, i, p, JSON.stringify(meta)); });
      return id;
    });
  }
  setEnabled(id, on) { this.run("update lecture_setups set enabled = ?, updated_at = ? where id = ?", on ? 1 : 0, this.now(), id); if (!on) this.cancelFuture(id, "Schedule disabled"); }
  /** The setup stays for history; its future lectures are cancelled. */
  deleteSetup(id) { this.tx(() => { this.run("update lecture_setups set deleted = 1, enabled = 0, updated_at = ? where id = ?", this.now(), id); }); this.cancelFuture(id, "Setup deleted"); }
  cancelFuture(id, note) { this.run("delete from lecture_occurrences where setup_id = ? and status = 'SCHEDULED' and session_id is null and start_at > ?", id, this.now()); void note; }

  // Occurrences
  /** Make the stored future lectures of a setup equal to `list`. Started or finished ones are never touched. */
  syncOccurrences(setupId, list) {
    const now = this.now();
    this.tx(() => {
      const keep = new Set(list.map((o) => o.id));
      for (const r of this.all("select id from lecture_occurrences where setup_id = ? and status = 'SCHEDULED' and session_id is null and end_at > ?", setupId, now)) if (!keep.has(r.id)) this.run("delete from lecture_occurrences where id = ?", r.id);
      for (const o of list) {
        const old = this.get("select status, session_id from lecture_occurrences where id = ?", o.id);
        if (!old) this.run("insert into lecture_occurrences(id, setup_id, date, start_at, end_at, prep) values (?,?,?,?,?,?)", o.id, setupId, o.date, o.start, o.end, o.prep);
        else if (old.status === "SCHEDULED" && !old.session_id) this.run("update lecture_occurrences set start_at = ?, end_at = ?, prep = ? where id = ?", o.start, o.end, o.prep, o.id);
      }
    });
  }
  occurrence(id) { return this.get("select o.*, s.name from lecture_occurrences o join lecture_setups s on s.id = o.setup_id where o.id = ?", id); }
  occurrences(from, to) {
    return this.all("select o.*, s.name from lecture_occurrences o join lecture_setups s on s.id = o.setup_id where o.end_at > ? and o.start_at < ? and s.deleted = 0 order by o.start_at", from, to);
  }
  /** Lectures whose preparation has begun and that are still scheduled. */
  due(now = this.now()) {
    return this.all("select o.*, s.name from lecture_occurrences o join lecture_setups s on s.id = o.setup_id where o.status = 'SCHEDULED' and s.enabled = 1 and s.deleted = 0 and o.start_at - o.prep <= ? order by o.start_at", now);
  }
  markOccurrence(id, status, note = null, sessionId = undefined) {
    if (sessionId === undefined) this.run("update lecture_occurrences set status = ?, note = ? where id = ?", status, note, id);
    else this.run("update lecture_occurrences set status = ?, note = ?, session_id = ? where id = ?", status, note, sessionId, id);
  }
  /** Claim a lecture for one session. Only one claim can exist for an occurrence, also across application instances. */
  lock(occurrenceId, sessionId) {
    try {
      return this.tx(() => {
        const o = this.get("select status from lecture_occurrences where id = ?", occurrenceId);
        if (!o || o.status !== "SCHEDULED") return false;
        this.run("insert into execution_locks(occurrence_id, session_id, owner, at) values (?,?,?,?)", occurrenceId, sessionId, this.owner, this.now());
        this.run("update lecture_occurrences set status = 'RUNNING', session_id = ? where id = ?", sessionId, occurrenceId);
        return true;
      });
    } catch (e) {
      if (/UNIQUE|constraint/i.test(e.message)) return false;
      throw e;
    }
  }
  unlock(occurrenceId) { this.run("delete from execution_locks where occurrence_id = ?", occurrenceId); }

  // Sessions
  createSession(s) {
    const t = this.now();
    this.tx(() => {
      this.run("insert into lecture_sessions(id, occurrence_id, setup_id, name, state, scheduled_start, scheduled_end, folder, manual, created_at) values (?,?,?,?,?,?,?,?,?,?)", s.id, s.occurrenceId || null, s.setupId, s.name, "PREPARING", s.start, s.end, s.folder || null, s.manual ? 1 : 0, t);
      this.run("insert into session_states(session_id, state, at, note) values (?,?,?,?)", s.id, "PREPARING", t, s.manual ? "Started by the operator" : "Started by the scheduler");
    });
    return s.id;
  }
  setState(id, state, note = null) {
    const t = this.now();
    this.tx(() => {
      this.run("update lecture_sessions set state = ? where id = ?", state, id);
      this.run("insert into session_states(session_id, state, at, note) values (?,?,?,?)", id, state, t, note);
    });
  }
  updateSession(id, patch) {
    const cols = { outcome: "outcome", reason: "reason", actualStart: "actual_start", actualEnd: "actual_end", folder: "folder", state: "state" };
    for (const [k, c] of Object.entries(cols)) if (k in patch) this.run("update lecture_sessions set " + c + " = ? where id = ?", patch[k], id);
    if (patch.summary) { const old = j(this.get("select summary from lecture_sessions where id = ?", id)?.summary, {}); this.run("update lecture_sessions set summary = ? where id = ?", JSON.stringify({ ...old, ...patch.summary }), id); }
  }
  session(id) { const r = this.get("select * from lecture_sessions where id = ?", id); return r && this.sessionRow(r); }
  sessionRow(r) {
    return { id: r.id, occurrenceId: r.occurrence_id, setupId: r.setup_id, name: r.name, state: r.state, outcome: r.outcome, reason: r.reason, scheduledStart: r.scheduled_start, scheduledEnd: r.scheduled_end, actualStart: r.actual_start, actualEnd: r.actual_end, folder: r.folder, manual: !!r.manual, created: r.created_at, summary: j(r.summary, {}),
      screenshots: this.get("select count(*) n from screenshots where session_id = ? and status = 'captured'", r.id).n };
  }
  states(id) { return this.all("select state, at, note from session_states where session_id = ? order by id", id); }
  history({ from = 0, to = 8.64e15, q = "", outcome = "", limit = 500 } = {}) {
    const like = "%" + q.replace(/[%_]/g, "") + "%";
    return this.all("select * from lecture_sessions where created_at between ? and ? and (? = '' or name like ? or summary like ?) and (? = '' or coalesce(outcome, state) = ?) order by created_at desc limit ?", from, to, q, like, like, outcome, outcome, limit).map((r) => this.sessionRow(r));
  }
  /** After a crash or a closed application: sessions left in an active state. */
  unfinished() { return this.all("select * from lecture_sessions where state in (" + ACTIVE.map(() => "?").join(",") + ")", ...ACTIVE).map((r) => this.sessionRow(r)); }
  releaseStaleLocks() { this.run("delete from execution_locks where session_id not in (select id from lecture_sessions where state in (" + ACTIVE.map(() => "?").join(",") + "))", ...ACTIVE); }

  // Logs
  log(sessionId, service, event, status = "info", o = {}) {
    this.run("insert into activity_logs(session_id, at, service, event, status, code, detail, recovery) values (?,?,?,?,?,?,?,?)", sessionId || null, this.now(), service, event, status, o.code || null, o.detail || null, o.recovery || null);
  }
  error(sessionId, service, message, o = {}) {
    this.run("insert into error_logs(session_id, at, service, code, message, severity, attempt, outcome) values (?,?,?,?,?,?,?,?)", sessionId || null, this.now(), service, o.code || null, message, o.severity || "error", o.attempt ?? null, o.outcome || null);
  }
  logs({ sessionId = null, limit = 500, service = "", status = "" } = {}) {
    return this.all("select * from activity_logs where (? is null or session_id = ?) and (? = '' or service = ?) and (? = '' or status = ?) order by id desc limit ?", sessionId, sessionId, service, service, status, status, limit);
  }
  errors(sessionId) { return this.all("select * from error_logs where session_id = ? order by id", sessionId); }

  // Evidence
  addScreenshot(x) {
    this.run("insert into screenshots(session_id, seq, at, elapsed, participants, playback, path, size, status, sha256, error, reason) values (?,?,?,?,?,?,?,?,?,?,?,?)", x.sessionId, x.seq, x.at, x.elapsed ?? null, x.participants ?? null, x.playback ?? null, x.path || null, x.size ?? null, x.status, x.sha256 || null, x.error || null, x.reason || null);
  }
  screenshots(sessionId) { return this.all("select * from screenshots where session_id = ? order by seq", sessionId); }
  allScreenshots(limit = 2000) { return this.all("select sc.*, s.name from screenshots sc join lecture_sessions s on s.id = sc.session_id order by sc.at desc limit ?", limit); }
  addRecording(x) {
    return Number(this.run("insert into recordings(session_id, part, path, kind, started, status) values (?,?,?,?,?,?)", x.sessionId, x.part || 1, x.path, x.kind || "live", x.started, x.status || "recording").lastInsertRowid);
  }
  updateRecording(id, x) {
    const cols = { path: "path", ended: "ended", duration: "duration", width: "width", height: "height", fps: "fps", size: "size", videoOk: "video_ok", audioOk: "audio_ok", status: "status", detail: "detail" };
    for (const [k, c] of Object.entries(cols)) if (k in x) this.run("update recordings set " + c + " = ? where id = ?", typeof x[k] === "boolean" ? (x[k] ? 1 : 0) : x[k], id);
  }
  recordings(sessionId = null) { return this.all("select r.*, s.name, s.scheduled_start from recordings r join lecture_sessions s on s.id = r.session_id where (? is null or r.session_id = ?) order by r.started desc", sessionId, sessionId); }
  recording(id) { return this.get("select * from recordings where id = ?", id); }

  // Attendance
  /** Replace all participants of one source for a session (the source delivers a full picture each time). */
  setParticipants(sessionId, source, list) {
    this.tx(() => {
      this.run("delete from participant_records where session_id = ? and source = ?", sessionId, source);
      for (const p of list) {
        const id = this.run("insert into participant_records(session_id, participant_key, name, email, source, verified) values (?,?,?,?,?,?)", sessionId, p.key, p.name || null, p.email || null, source, p.verified ? 1 : 0).lastInsertRowid;
        for (const s of p.sessions || []) this.run("insert into participant_sessions(participant_id, join_at, leave_at, source) values (?,?,?,?)", id, s.join, s.leave ?? null, source);
      }
    });
  }
  participants(sessionId, source = null) {
    return this.all("select * from participant_records where session_id = ? and (? is null or source = ?) order by name collate nocase", sessionId, source, source).map((p) => ({ key: p.participant_key, name: p.name, email: p.email, source: p.source, verified: !!p.verified, sessions: this.all("select join_at, leave_at from participant_sessions where participant_id = ? order by join_at", p.id).map((s) => ({ join: s.join_at, leave: s.leave_at })) }));
  }
  setRoster(setupId, rows) {
    this.tx(() => {
      this.run("delete from expected_students where setup_id = ?", setupId);
      rows.forEach((r, i) => this.run("insert into expected_students(setup_id, position, student_id, enrollment, name, email, company, course, batch, department) values (?,?,?,?,?,?,?,?,?,?)", setupId, i, r.studentId || null, r.enrollment || null, r.name || null, r.email || null, r.company || null, r.course || null, r.batch || null, r.department || null));
    });
  }
  roster(setupId) { return this.all("select * from expected_students where setup_id = ? order by position", setupId).map((r) => ({ studentId: r.student_id, enrollment: r.enrollment, name: r.name, email: r.email, company: r.company, course: r.course, batch: r.batch, department: r.department })); }
  setMatch(sessionId, student, participant) {
    if (participant == null) this.run("delete from attendance_matches where session_id = ? and student_position = ?", sessionId, student);
    else this.run("insert into attendance_matches(session_id, student_position, participant_key, method) values (?,?,?,'manual') on conflict(session_id, student_position) do update set participant_key = excluded.participant_key", sessionId, student, participant);
  }
  matches(sessionId) { return this.all("select student_position student, participant_key participant from attendance_matches where session_id = ?", sessionId); }

  // Reports and pending work
  addReport(sessionId, kind, p, status, error = null) { this.run("insert into generated_reports(session_id, kind, path, status, at, error) values (?,?,?,?,?,?)", sessionId, kind, p || null, status, this.now(), error); }
  reports(sessionId = null, limit = 500) { return this.all("select g.*, s.name from generated_reports g join lecture_sessions s on s.id = g.session_id where (? is null or g.session_id = ?) order by g.id desc limit ?", sessionId, sessionId, limit); }
  addJob(sessionId, kind, payload, nextAt) { this.run("insert into pending_sync_jobs(session_id, kind, payload, next_at) values (?,?,?,?) on conflict(session_id, kind) do update set payload = excluded.payload, next_at = excluded.next_at, status = 'pending', error = null", sessionId, kind, JSON.stringify(payload || {}), nextAt); }
  dueJobs(now = this.now()) { return this.all("select * from pending_sync_jobs where status = 'pending' and next_at <= ? order by next_at", now).map((r) => ({ ...r, payload: j(r.payload, {}) })); }
  updateJob(id, patch) { for (const [k, v] of Object.entries(patch)) if (["attempts", "next_at", "status", "error"].includes(k)) this.run("update pending_sync_jobs set " + k + " = ? where id = ?", v, id); }
  jobs(sessionId) { return this.all("select * from pending_sync_jobs where session_id = ?", sessionId); }

  // Settings (no secrets)
  setting(key, fallback = null) { const r = this.get("select value from application_settings where key = ?", key); return r ? j(r.value, fallback) : fallback; }
  setSetting(key, value) { this.run("insert into application_settings(key, value) values (?,?) on conflict(key) do update set value = excluded.value", key, JSON.stringify(value)); }

  /** Dashboard figures, all counted from stored records. */
  overview(now = this.now(), dayStart = now, dayEnd = now) {
    const one = (sql, ...a) => Object.values(this.get(sql, ...a))[0] || 0;
    return {
      setups: one("select count(*) from lecture_setups where deleted = 0"),
      activeSetups: one("select count(*) from lecture_setups where deleted = 0 and enabled = 1"),
      today: one("select count(*) from lecture_occurrences o join lecture_setups s on s.id = o.setup_id where s.deleted = 0 and o.start_at >= ? and o.start_at < ?", dayStart, dayEnd),
      upcoming: one("select count(*) from lecture_occurrences o join lecture_setups s on s.id = o.setup_id where s.deleted = 0 and s.enabled = 1 and o.status = 'SCHEDULED' and o.start_at > ?", now),
      running: one("select count(*) from lecture_sessions where state in (" + ACTIVE.map(() => "?").join(",") + ")", ...ACTIVE),
      completed: one("select count(*) from lecture_sessions where outcome = 'COMPLETED'"),
      failed: one("select count(*) from lecture_sessions where outcome = 'FAILED'"),
      partial: one("select count(*) from lecture_sessions where outcome = 'PARTIALLY_COMPLETED'"),
      pending: one("select count(*) from lecture_sessions where outcome = 'ATTENDANCE_PENDING'"),
      missed: one("select count(*) from lecture_occurrences where status = 'MISSED'"),
      hours: one("select coalesce(sum(actual_end - actual_start), 0) from lecture_sessions where actual_start is not null and actual_end is not null") / 3600000,
      attendance: one("select count(*) from participant_records"),
      recordingBytes: one("select coalesce(sum(size), 0) from recordings where status in ('valid', 'partial')"),
      screenshots: one("select count(*) from screenshots where status = 'captured'"),
      monthly: this.all("select strftime('%Y-%m', created_at / 1000, 'unixepoch', 'localtime') month, sum(outcome = 'COMPLETED') completed, sum(outcome = 'PARTIALLY_COMPLETED' or outcome = 'ATTENDANCE_PENDING') partial, sum(outcome = 'FAILED') failed from lecture_sessions where created_at > ? group by month order by month", now - 365 * 86400000),
      trend: this.all("select s.id, s.name, s.actual_start at, (select count(distinct participant_key) from participant_records p where p.session_id = s.id) participants from lecture_sessions s where s.actual_start is not null order by s.actual_start desc limit 20").reverse(),
    };
  }
}
module.exports = { Store, ACTIVE, FINAL, MIGRATIONS };
